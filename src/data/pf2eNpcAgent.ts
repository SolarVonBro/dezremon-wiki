// Client-side BYOK AI Agent engine for Pathfinder 2e NPC Studio (admin-only).
// Supports:
//   - Google Gemini native REST API (gemini-4-neon, gemini-4-hydrogen, gemini-4-carbon, gemini-2.5-pro, ...)
//   - OpenRouter (OpenAI-compatible /chat/completions, works without VPN)
//   - Any custom OpenAI-compatible proxy URL (e.g. Cloudflare Worker / self-hosted gateway)
// Runs a real multi-turn tool-calling loop over the local PF2e 6.12.4 datasets.
import { doc, getDoc, setDoc } from 'firebase/firestore'
import { db } from '@/firebase'
import type { Pf2eNpc } from '@/model/pf2eNpc'
import type { CustomType } from '@/model/types'
import { ensureNpcGlossary, ensureNpcMeta, ensureNpcReferences } from './pf2eNpcCatalog'
import { ensurePf2eItems, ensurePf2eSpells } from './pf2eCatalog'
import { imageBlob } from './images'
import {
  readCharacterAgentContext,
  readEntitiesAgentContext,
  type CharacterAgentContext,
  type WikiEntityAgentContext,
} from './pf2eNpcs'
import { loadCustomFoundrySnapshot } from './pf2eNpcFoundry'
import {
  DEFAULT_PF2E_NPC_SYSTEM_PROMPT,
  PF2E_AGENT_TOOL_DEFS,
  executeAgentTool,
  extractAgentJson,
  reconcileAgentNpcOutput,
  type AgentDatasets,
  type AgentItemRecord,
  type AgentReconcileResult,
  type AgentSpellRecord,
} from './pf2eNpcAgentPrompt'

export type AgentProvider = 'gemini' | 'openrouter' | 'custom'
export type ThinkingPreset = 'auto' | 'low' | 'medium' | 'high'
export type AgentRunMode = 'create' | 'edit'

export interface AgentConfig {
  provider: AgentProvider
  apiKey: string
  model: string
  customBaseUrl: string
  thinkingLevel: ThinkingPreset
  temperature: number
  maxToolRounds: number
}

export interface AgentStepLog {
  id: string
  kind: 'info' | 'tool' | 'result' | 'warn'
  title: string
  detail?: string
  at: number
}

export interface AgentUsageStats {
  inputTokens: number
  outputTokens: number
  rounds: number
  toolCalls: number
  durationMs: number
}

export interface AgentRunResult extends AgentReconcileResult {
  usage: AgentUsageStats
  steps: AgentStepLog[]
}

export const PROVIDER_MODEL_PRESETS: Record<AgentProvider, Array<{ id: string; label: string }>> = {
  gemini: [
    { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (есть Free Tier)' },
    { id: 'gemini-4-neon', label: 'Gemini 4 Neon (нужен Billing)' },
    { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon (нужен Billing)' },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite' },
  ],
  openrouter: [
    { id: 'google/gemini-4-neon', label: 'google/gemini-4-neon' },
    { id: 'google/gemini-4-hydrogen', label: 'google/gemini-4-hydrogen' },
    { id: 'anthropic/claude-sonnet-4.6', label: 'anthropic/claude-sonnet-4.6' },
    { id: 'openai/gpt-5-mini', label: 'openai/gpt-5-mini' },
  ],
  custom: [
    { id: 'gemini-4-neon', label: 'gemini-4-neon' },
    { id: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen' },
  ],
}

export const DEFAULT_AGENT_CONFIG: AgentConfig = {
  provider: 'gemini',
  apiKey: '',
  model: 'gemini-4-neon',
  customBaseUrl: '',
  thinkingLevel: 'auto',
  temperature: 0.45,
  maxToolRounds: 8,
}

const CONFIG_KEY = 'dw.pf2eNpcAgent.config.v1'
const PROMPT_KEY = 'dw.pf2eNpcAgent.systemPrompt.v1'

export function loadAgentConfig(): AgentConfig {
  try {
    const raw = JSON.parse(localStorage.getItem(CONFIG_KEY) || 'null')
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_AGENT_CONFIG }
    return {
      ...DEFAULT_AGENT_CONFIG,
      ...raw,
      provider: ['gemini', 'openrouter', 'custom'].includes(raw.provider) ? raw.provider : 'gemini',
      thinkingLevel: ['auto', 'low', 'medium', 'high'].includes(raw.thinkingLevel) ? raw.thinkingLevel : 'auto',
      temperature: typeof raw.temperature === 'number' && Number.isFinite(raw.temperature) ? Math.max(0, Math.min(1.5, raw.temperature)) : 0.45,
      maxToolRounds: typeof raw.maxToolRounds === 'number' && Number.isFinite(raw.maxToolRounds) ? Math.max(2, Math.min(12, Math.round(raw.maxToolRounds))) : 8,
    }
  } catch {
    return { ...DEFAULT_AGENT_CONFIG }
  }
}

export function saveAgentConfig(cfg: AgentConfig): void {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg))
  } catch { /* ignore private mode */ }
}

/** Loads custom default system prompt (prefers Firestore admin-only serviceSecrets, falls back to localStorage/default). */
export async function loadDefaultSystemPrompt(): Promise<string> {
  let local = ''
  try { local = localStorage.getItem(PROMPT_KEY) || '' } catch { /* ignore */ }
  try {
    const snap = await getDoc(doc(db, 'serviceSecrets', 'pf2eNpcAgent'))
    if (snap.exists()) {
      const p = snap.data()?.defaultSystemPrompt
      if (typeof p === 'string' && p.trim()) {
        try { localStorage.setItem(PROMPT_KEY, p) } catch { /* ignore */ }
        return p
      }
    }
  } catch { /* fallback to local */ }
  return local.trim() ? local : DEFAULT_PF2E_NPC_SYSTEM_PROMPT
}

export async function saveDefaultSystemPrompt(prompt: string): Promise<void> {
  const clean = prompt.trim() || DEFAULT_PF2E_NPC_SYSTEM_PROMPT
  try { localStorage.setItem(PROMPT_KEY, clean) } catch { /* ignore */ }
  await setDoc(doc(db, 'serviceSecrets', 'pf2eNpcAgent'), { defaultSystemPrompt: clean, updatedAt: Date.now() }, { merge: true })
}

export function resolveOpenAiEndpoint(cfg: AgentConfig): string {
  if (cfg.provider === 'openrouter') return 'https://openrouter.ai/api/v1/chat/completions'
  const base = (cfg.customBaseUrl || '').trim().replace(/\/+$/, '')
  if (!base) throw new Error('Укажите базовый URL вашего прокси-сервера')
  if (/\/chat\/completions$/i.test(base)) return base
  return `${base}/chat/completions`
}

export function resolveGeminiEndpoint(cfg: AgentConfig): string {
  const model = (cfg.model || '').trim()
  if (!model) throw new Error('Укажите ID модели (например, gemini-4-neon)')
  const base = (cfg.customBaseUrl || '').trim().replace(/\/+$/, '') || 'https://generativelanguage.googleapis.com'
  const cleanModel = model.replace(/^models\//, '')
  return `${base}/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`
}

export function formatAgentApiError(status: number, rawBody: string, provider: AgentProvider): string {
  let msg = rawBody
  try {
    const j = JSON.parse(rawBody)
    msg = j?.error?.message || j?.message || rawBody
  } catch { /* plain text */ }
  const low = String(msg).toLowerCase()
  if (low.includes('user location is not supported') || (status === 403 && provider === 'gemini')) {
    return `Google Gemini API вернул 403 (региональное ограничение: "${msg}"). Используйте VPN, выберите провайдера OpenRouter или укажите URL своего прокси.`
  }
  if (status === 401 || low.includes('api key not valid') || low.includes('invalid api key') || low.includes('unauthorized')) {
    return `Неверный API-ключ (${status}): ${msg}`
  }
  if (status === 404 || low.includes('is not found') || low.includes('not_found')) {
    return `Модель не найдена (${status}): ${msg}. Проверьте ID модели (для Gemini API: gemini-4-neon; для OpenRouter: google/gemini-4-neon).`
  }
  if (status === 429 || low.includes('quota') || low.includes('rate limit') || low.includes('credit')) {
    if (low.includes('limit: 0') && low.includes('free')) {
      return `У этой модели нет бесплатного тарифа Free Tier (limit: 0). Переключитесь на gemini-4-hydrogen (бесплатно), привяжите Billing в Google AI Studio или используйте OpenRouter.`
    }
    return `Превышен лимит или нет средств на балансе (${status}): ${String(msg).slice(0, 320)}`
  }
  return `Ошибка API (${status}): ${String(msg).slice(0, 320)}`
}

async function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(t)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function isRetryableApiError(status: number, rawBody: string): { retryable: boolean; delayHintMs?: number } {
  if ([500, 502, 503, 504].includes(status)) return { retryable: true }
  if (status === 429) {
    const low = rawBody.toLowerCase()
    // Never retry permanent Free Tier limit: 0
    if (low.includes('limit: 0') || low.includes('per day') || low.includes('credit')) return { retryable: false }
    // Parse Google's "Please retry in 12.4s" if short enough
    const m = rawBody.match(/retry in\s+(\d+(?:\.\d+)?)s/i)
    const secs = m ? Number(m[1]) : 0
    if (secs > 0 && secs <= 25) return { retryable: true, delayHintMs: Math.ceil(secs * 1000) + 500 }
    if (!m) return { retryable: true, delayHintMs: 5000 }
  }
  return { retryable: false }
}

async function fetchJsonWithRetry(opts: {
  url: string
  init: RequestInit
  timeoutMs: number
  provider: AgentProvider
  signal?: AbortSignal
  pushStep?: (kind: AgentStepLog['kind'], title: string, detail?: string) => void
}): Promise<{ ok: boolean; status: number; text: string }> {
  const delays = [3000, 7000, 14000]
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    const res = await fetchWithTimeout(opts.url, opts.init, opts.timeoutMs, opts.signal)
    const text = await res.text()
    if (res.ok) return { ok: true, status: res.status, text }
    const check = isRetryableApiError(res.status, text)
    if (!check.retryable || attempt === delays.length) {
      return { ok: false, status: res.status, text }
    }
    const waitMs = check.delayHintMs ?? delays[attempt]
    opts.pushStep?.(
      'warn',
      `Временная перегрузка API (${res.status}) — повтор ${attempt + 1}/${delays.length} через ${Math.round(waitMs / 1000)} с…`,
    )
    await sleepWithSignal(waitMs, opts.signal)
  }
  return { ok: false, status: 503, text: 'Service Unavailable' }
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number, externalSignal?: AbortSignal): Promise<Response> {
  const ctrl = new AbortController()
  const onExternalAbort = () => ctrl.abort()
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true })
  const timer = setTimeout(() => ctrl.abort(new Error(`Таймаут ожидания ответа (${Math.round(timeoutMs / 1000)} с). Проверьте VPN/прокси или попробуйте снова.`)), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: ctrl.signal })
  } catch (e: any) {
    if (externalSignal?.aborted) throw e
    if (ctrl.signal.aborted) {
      const reason = ctrl.signal.reason
      throw reason instanceof Error ? reason : new Error(`Превышено время ожидания ответа (${Math.round(timeoutMs / 1000)} с)`)
    }
    throw new Error(`Сетевая ошибка при обращении к API: ${e?.message ?? e}. Проверьте интернет, VPN или URL прокси.`)
  } finally {
    clearTimeout(timer)
    externalSignal?.removeEventListener('abort', onExternalAbort)
  }
}

/** Lists available model IDs from Gemini API (quick diagnostic, ~200ms). */
export async function listProviderModels(cfg: AgentConfig, signal?: AbortSignal): Promise<string[]> {
  const key = cfg.apiKey.trim()
  if (!key) throw new Error('Введите API-ключ')
  if (cfg.provider === 'gemini') {
    const base = (cfg.customBaseUrl || '').trim().replace(/\/+$/, '') || 'https://generativelanguage.googleapis.com'
    const res = await fetchWithTimeout(`${base}/v1beta/models?pageSize=100`, {
      method: 'GET',
      headers: { 'x-goog-api-key': key },
    }, 15000, signal)
    const text = await res.text()
    if (!res.ok) throw new Error(formatAgentApiError(res.status, text, 'gemini'))
    const j = JSON.parse(text)
    const rows: any[] = Array.isArray(j?.models) ? j.models : []
    return rows
      .filter((m) => Array.isArray(m?.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter(Boolean)
  }
  const url = cfg.provider === 'openrouter'
    ? 'https://openrouter.ai/api/v1/models'
    : `${(cfg.customBaseUrl || '').trim().replace(/\/+$/, '').replace(/\/chat\/completions$/i, '')}/models`
  const res = await fetchWithTimeout(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${key}` },
  }, 15000, signal)
  const text = await res.text()
  if (!res.ok) throw new Error(formatAgentApiError(res.status, text, cfg.provider))
  const j = JSON.parse(text)
  return (Array.isArray(j?.data) ? j.data : []).map((m: any) => String(m?.id || '')).filter(Boolean).slice(0, 80)
}

export interface AgentImageAttachment {
  mimeType: string
  base64: string
}

/** Scales an image Blob/File down to a compact JPEG (<= 768px) for fast multimodal vision input. */
export async function blobToVisionAttachment(blob: Blob | null | undefined): Promise<AgentImageAttachment | null> {
  if (!blob) return null
  if (typeof createImageBitmap === 'function' && typeof document !== 'undefined') {
    try {
      const bmp = await createImageBitmap(blob)
      const maxSide = 768
      const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height))
      const w = Math.max(1, Math.round(bmp.width * k))
      const h = Math.max(1, Math.round(bmp.height * k))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#181614'
      ctx.fillRect(0, 0, w, h)
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(bmp, 0, 0, w, h)
      bmp.close()
      const dataUrl = canvas.toDataURL('image/jpeg', 0.82)
      const base64 = dataUrl.split(',')[1] || ''
      if (base64) return { mimeType: 'image/jpeg', base64 }
    } catch { /* fall back to raw blob */ }
  }
  const buf = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i])
  return { mimeType: blob.type || 'image/jpeg', base64: btoa(bin) }
}

/** Loads a world portrait/token image and scales it down to a compact JPEG (<= 768px) for fast multimodal vision input. */
export async function loadPortraitForVision(wid: string, uid: string, imageId: string): Promise<AgentImageAttachment | null> {
  if (!wid || !imageId) return null
  const blob = await imageBlob({ wid, uid, role: 'owner' }, imageId).catch(() => null)
  return blobToVisionAttachment(blob)
}

function formatExistingContextBlock(npc: Pf2eNpc, wikiCtx: CharacterAgentContext | null): string {
  const lines: string[] = []
  const name = wikiCtx?.name || npc.name
  if (name && name !== 'Новый NPC') lines.push(`Имя: ${name}`)
  if (wikiCtx?.aliases.length) lines.push(`Другие имена / прозвища: ${wikiCtx.aliases.join(', ')}`)
  const blurb = npc.blurb?.trim() || wikiCtx?.blurb || ''
  if (blurb) lines.push(`Титул / роль: ${blurb}`)
  if (npc.level !== undefined) lines.push(`Текущий уровень в редакторе: ${npc.level}`)
  if (npc.traits.length) lines.push(`Текущие признаки в редакторе: ${npc.traits.join(', ')}`)
  if (wikiCtx) {
    if (wikiCtx.races.length) lines.push(`Раса (из Вики): ${wikiCtx.races.join(', ')}`)
    const demo = [wikiCtx.sex, wikiCtx.age ? `возраст: ${wikiCtx.age}` : '', wikiCtx.pronouns].filter(Boolean)
    if (demo.length) lines.push(`Демография: ${demo.join(', ')}`)
    if (wikiCtx.isDead) lines.push(`Статус в Вики: мёртв(а)`)
    if (wikiCtx.location) lines.push(`Местонахождение: ${wikiCtx.location}`)
    if (wikiCtx.families.length) lines.push(`Семья / род: ${wikiCtx.families.join(', ')}`)
    if (wikiCtx.organisations.length) {
      lines.push(`Организации: ${wikiCtx.organisations.map((o) => (o.role ? `${o.name} (${o.role})` : o.name)).join('; ')}`)
    }
    if (wikiCtx.tags.length) lines.push(`Теги Вики: ${wikiCtx.tags.join(', ')}`)
    if (wikiCtx.appearance.length) {
      lines.push(`Внешность: ${wikiCtx.appearance.map((p) => `${p.key}: ${p.value}`).join('; ')}`)
    }
    if (wikiCtx.personality.length) {
      lines.push(`Личность / характер: ${wikiCtx.personality.map((p) => `${p.key}: ${p.value}`).join('; ')}`)
    }
    if (wikiCtx.attributes.length) {
      lines.push(`Доп. атрибуты Вики: ${wikiCtx.attributes.map((a) => `${a.name}${a.isPrivate ? ' [ГМ]' : ''}: ${a.value}`).join('; ')}`)
    }
  }
  const pubLore = npc.publicNotes?.trim() || wikiCtx?.publicNotes || ''
  if (pubLore) lines.push(`Публичное описание / биография:\n${pubLore.slice(0, 2200)}`)
  const gmLore = npc.privateNotes?.trim() || wikiCtx?.privateNotes || ''
  if (gmLore) lines.push(`Заметки и секреты Мастера:\n${gmLore.slice(0, 1800)}`)
  return lines.join('\n')
}

function formatContextEntitiesBlock(items: WikiEntityAgentContext[]): string {
  if (!items.length) return ''
  // Keep total context budget reasonable even when many lore entities are attached
  const perBodyCap = items.length <= 3 ? 2200 : items.length <= 6 ? 1300 : 850
  const perSecretCap = items.length <= 3 ? 1400 : 750
  return items
    .map((e, i) => {
      const lines: string[] = []
      const kindPart = e.kind ? ` — ${e.kind}` : ''
      lines.push(`### ${i + 1}. ${e.name} [${e.typeLabel}${kindPart}]`)
      if (e.aliases.length) lines.push(`Псевдонимы: ${e.aliases.join(', ')}`)
      if (e.tooltip) lines.push(`Кратко: ${e.tooltip}`)
      if (e.parentName) lines.push(`Входит в / родитель: ${e.parentName}`)
      for (const f of e.facts) lines.push(`${f.label}: ${f.value}`)
      if (e.attributes.length) {
        lines.push(`Атрибуты: ${e.attributes.map((a) => `${a.name}${a.isPrivate ? ' [ГМ]' : ''}: ${a.value}`).join('; ')}`)
      }
      if (e.publicNotes) lines.push(`Описание:\n${e.publicNotes.slice(0, perBodyCap)}`)
      if (e.privateNotes) lines.push(`Секреты Мастера:\n${e.privateNotes.slice(0, perSecretCap)}`)
      return lines.join('\n')
    })
    .join('\n\n')
}

export function buildUserPromptMessage(opts: {
  mode: AgentRunMode
  userPrompt: string
  generatePublicNotes?: boolean
  currentNpc: Pf2eNpc
  includeExistingData?: boolean
  wikiContext?: CharacterAgentContext | null
  contextEntities?: WikiEntityAgentContext[]
  hasPortraitImage?: boolean
}): string {
  const parts: string[] = []
  if (opts.mode === 'create') {
    parts.push(`РЕЖИМ: Создание статблока NPC Pathfinder 2e с нуля.`)
    parts.push(`ЗАПРОС МАСТЕРА:\n${opts.userPrompt.trim()}`)
    if (opts.includeExistingData) {
      const ctxBlock = formatExistingContextBlock(opts.currentNpc, opts.wikiContext ?? null)
      if (ctxBlock) {
        parts.push(
          `УЖЕ ИМЕЮЩИЕСЯ ДАННЫЕ ОБ ЭТОМ ПЕРСОНАЖЕ (ОБЯЗАТЕЛЬНО УЧТИ ИХ — имя, расу, роль, лор, организации, внешность и секреты):\n${ctxBlock}`,
        )
      }
    }
  } else {
    parts.push(`РЕЖИМ: Редактирование существующего NPC Pathfinder 2e. Сохрани неизменённые части, обнови только то, что просит Мастер (и приведи затронутые числа к балансу GM Core, если изменился уровень или роль).`)
    parts.push(`ЗАПРОС НА ПРАВКУ:\n${opts.userPrompt.trim()}`)
    if (opts.includeExistingData && opts.wikiContext) {
      const ctxBlock = formatExistingContextBlock(opts.currentNpc, opts.wikiContext)
      if (ctxBlock) parts.push(`ДАННЫЕ ПЕРСОНАЖА ИЗ ВИКИ МИРА:\n${ctxBlock}`)
    }
    const snapshot = {
      name: opts.currentNpc.name,
      nameEn: opts.currentNpc.nameEn,
      blurb: opts.currentNpc.blurb,
      level: opts.currentNpc.level,
      size: opts.currentNpc.size,
      rarity: opts.currentNpc.rarity,
      traits: opts.currentNpc.traits,
      attributes: opts.currentNpc.attributes,
      perception: opts.currentNpc.perception,
      languages: opts.currentNpc.languages,
      skills: opts.currentNpc.skills,
      lores: opts.currentNpc.lores,
      ac: opts.currentNpc.ac,
      hp: opts.currentNpc.hp,
      saves: opts.currentNpc.saves,
      immunities: opts.currentNpc.immunities,
      resistances: opts.currentNpc.resistances,
      weaknesses: opts.currentNpc.weaknesses,
      speed: opts.currentNpc.speed,
      strikes: opts.currentNpc.strikes,
      abilities: opts.currentNpc.abilities,
      spellcasting: opts.currentNpc.spellcasting,
      equipment: opts.currentNpc.equipment,
      publicNotes: opts.currentNpc.publicNotes,
      privateNotes: opts.currentNpc.privateNotes,
    }
    parts.push(`ТЕКУЩИЙ NPC (JSON):\n\`\`\`json\n${JSON.stringify(snapshot, null, 2)}\n\`\`\``)
  }
  if (opts.contextEntities?.length) {
    const loreBlock = formatContextEntitiesBlock(opts.contextEntities)
    if (loreBlock) {
      parts.push(
        `СПРАВОЧНЫЙ КОНТЕКСТ ИЗ ВИКИ СЕТТИНГА (сущности, выбранные Мастером — используй их лор, культуру, фракции, расы, локации, термины и секреты при создании/правке NPC):\n${loreBlock}`,
      )
    }
  }
  if (opts.hasPortraitImage) {
    parts.push(
      `ВИЗУАЛЬНЫЙ АРТ NPC ПРИКРЕПЛЁН К ЭТОМУ СООБЩЕНИЮ. Внимательно изучи изображение перед подбором механик: обрати внимание на доспехи, щит, оружие, магические атрибуты, расу, телосложение, одежду и атмосферу — и отрази это в КБ, ударах, снаряжении, способностях, признаках и описании!`,
    )
  }
  if (opts.generatePublicNotes) {
    parts.push(
      `ПУБЛИЧНОЕ ОПИСАНИЕ (publicNotes): Мастер ВКЛЮЧИЛ генерацию публичного описания — напиши выразительную внешность, манеру поведения и общеизвестные факты об NPC в поле "publicNotes" (для статьи персонажа в Вики).`,
    )
  } else {
    parts.push(
      `ПУБЛИЧНОЕ ОПИСАНИЕ (publicNotes): НЕ генерируй и НЕ перезаписывай поле "publicNotes" — оставь его пустой строкой "" (а при редактировании существующего NPC верни его прежнее значение без изменений). Тактику боя, мотивацию и секреты пиши только в "privateNotes".`,
    )
  }
  parts.push('Напомню: сначала вызови нужные инструменты параллельно (get_gm_core_tables, search_reference_npcs, search_pf2e_glossary, search_pf2e_conditions_effects и т. д.), затем верни один валидный JSON { "summary": "...", "npc": { ... } }. Для каждой ауры обязательно задай рабочий эффект (aura.effectUuid или aura.effectName + aura.effectRules), а для стоек/дебаффов/ядов — rules или customEffect!')
  return parts.join('\n\n')
}

export async function loadAllAgentDatasets(): Promise<AgentDatasets> {
  const [meta, baseGlossary, references, baseSpells, baseItems] = await Promise.all([
    ensureNpcMeta(),
    ensureNpcGlossary(),
    ensureNpcReferences(),
    ensurePf2eSpells(),
    ensurePf2eItems(),
  ])

  const customSnap = loadCustomFoundrySnapshot()
  if (!customSnap) {
    return { meta, glossary: baseGlossary, references, spells: baseSpells, items: baseItems }
  }

  const seenAb = new Set(baseGlossary.abilities.map((a) => a.uuid))
  const extraAbilities = (customSnap.abilities || [])
    .filter((a) => a?.uuid && !seenAb.has(a.uuid))
    .map((a) => ({ ...a, source: 'custom' as const }))

  const seenEff = new Set(baseGlossary.effects.map((e) => e.uuid))
  const extraEffects = (customSnap.effects || []).filter((e) => e?.uuid && !seenEff.has(e.uuid))

  const spells: AgentSpellRecord[] = [
    ...baseSpells,
    ...(customSnap.spells || []).map((s) => ({
      id: s.id,
      uuid: s.uuid,
      slug: s.slug,
      en: s.nameEn || s.nameRu,
      ru: s.nameRu || s.nameEn,
      rank: Number(s.rank) || 0,
      traditions: (Array.isArray(s.traditions) ? s.traditions : []) as AgentSpellRecord['traditions'],
      traits: Array.isArray(s.traits) ? s.traits : [],
    })),
  ]

  const items: AgentItemRecord[] = [
    ...baseItems,
    ...(customSnap.equipment || []).map((it) => ({
      id: it.id,
      uuid: it.uuid,
      slug: it.slug,
      en: it.nameEn || it.nameRu,
      ru: it.nameRu || it.nameEn,
      type: (it.itemType || 'equipment') as AgentItemRecord['type'],
      level: Number(it.level) || 0,
      traits: Array.isArray(it.traits) ? it.traits : [],
    })),
  ]

  const c = customSnap.counts || {
    abilities: extraAbilities.length,
    spells: customSnap.spells?.length || 0,
    equipment: customSnap.equipment?.length || 0,
    effects: extraEffects.length,
  }
  const customPackSummary = `Паков: ${customSnap.packs?.length || 0} (спос. +${c.abilities}, закл. +${c.spells}, предм. +${c.equipment}, эфф. +${c.effects})`

  return {
    meta,
    glossary: {
      ...baseGlossary,
      abilities: [...baseGlossary.abilities, ...extraAbilities],
      effects: [...baseGlossary.effects, ...extraEffects],
    },
    references,
    spells,
    items,
    customPackSummary,
  }
}

/** Quick connectivity check for the configured provider, API key, and model (with 25s timeout & cancel support). */
export async function testAgentConnection(cfg: AgentConfig, signal?: AbortSignal): Promise<{ ok: boolean; reply: string; latencyMs: number }> {
  const key = cfg.apiKey.trim()
  if (!key) throw new Error('Введите API-ключ')
  const t0 = Date.now()

  if (cfg.provider === 'gemini') {
    const url = resolveGeminiEndpoint(cfg)
    const makeBody = (withLowThinking: boolean) => JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'Ответь одним словом: OK' }] }],
      generationConfig: {
        maxOutputTokens: 256,
        temperature: 0,
        ...(withLowThinking ? { thinkingConfig: { thinkingLevel: 'LOW' } } : {}),
      },
    })
    let res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: makeBody(true),
    }, 25000, signal)
    let text = await res.text()
    if (!res.ok && res.status === 400 && /thinking/i.test(text)) {
      res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: makeBody(false),
      }, 25000, signal)
      text = await res.text()
    }
    if (!res.ok) throw new Error(formatAgentApiError(res.status, text, 'gemini'))
    const j = JSON.parse(text)
    const out = (j?.candidates?.[0]?.content?.parts || [])
      .filter((p: any) => !p.thought && typeof p.text === 'string')
      .map((p: any) => p.text)
      .join('')
      .trim()
    return { ok: true, reply: out || 'OK', latencyMs: Date.now() - t0 }
  }

  const url = resolveOpenAiEndpoint(cfg)
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${key}`,
  }
  if (cfg.provider === 'openrouter') {
    headers['HTTP-Referer'] = typeof window !== 'undefined' ? window.location.origin : 'https://dezremon-wiki'
    headers['X-Title'] = 'Dezremon Wiki PF2e NPC Studio'
  }
  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: cfg.model.trim(),
      messages: [{ role: 'user', content: 'Ответь одним словом: OK' }],
      max_tokens: 128,
      temperature: 0,
    }),
  }, 25000, signal)
  const text = await res.text()
  if (!res.ok) throw new Error(formatAgentApiError(res.status, text, cfg.provider))
  const j = JSON.parse(text)
  const out = String(j?.choices?.[0]?.message?.content || 'OK').trim()
  return { ok: true, reply: out, latencyMs: Date.now() - t0 }
}

/** Runs the full multi-step PF2e NPC AI agent loop with live tool calls, optional vision art, and Wiki context. */
export async function runPf2eNpcAgent(opts: {
  config: AgentConfig
  systemPrompt: string
  userPrompt: string
  generatePublicNotes?: boolean
  mode: AgentRunMode
  currentNpc: Pf2eNpc
  uid?: string
  includeArt?: boolean
  includeExistingData?: boolean
  contextEntityIds?: string[]
  worldCustomTypes?: CustomType[]
  attachedImageFile?: Blob | null
  datasets?: AgentDatasets
  signal?: AbortSignal
  onStep?: (step: AgentStepLog) => void
}): Promise<AgentRunResult> {
  const cfg = opts.config
  if (!cfg.apiKey.trim()) throw new Error('Не указан API-ключ в настройках ИИ-агента')
  if (!cfg.model.trim()) throw new Error('Не указана модель в настройках ИИ-агента')
  if (!opts.userPrompt.trim()) throw new Error('Опишите, какого NPC нужно создать или как его изменить')

  const startedAt = Date.now()
  const steps: AgentStepLog[] = []
  let seq = 0
  const pushStep = (kind: AgentStepLog['kind'], title: string, detail?: string) => {
    const s: AgentStepLog = { id: `st_${++seq}`, kind, title, detail, at: Date.now() }
    steps.push(s)
    opts.onStep?.(s)
  }

  pushStep('info', 'Загрузка базы PF2e 6.12.4 (таблицы GM Core, глоссарий, NPC Core, заклинания, предметы)…')
  const datasets = opts.datasets ?? (await loadAllAgentDatasets())
  if (datasets.customPackSummary) {
    pushStep('info', 'Подключён слепок кастомных паков Foundry (UUID)', datasets.customPackSummary)
  }

  // Load linked Wiki character context & portrait art if enabled
  let wikiContext: CharacterAgentContext | null = null
  const wantContext = opts.includeExistingData !== false
  if (wantContext && opts.currentNpc.entityId && opts.currentNpc.worldId) {
    wikiContext = await readCharacterAgentContext(opts.currentNpc.worldId, opts.currentNpc.entityId).catch(() => null)
    if (wikiContext) {
      const factSummary = [
        wikiContext.races.length ? `раса: ${wikiContext.races.join(', ')}` : '',
        wikiContext.organisations.length ? `орг.: ${wikiContext.organisations.length}` : '',
        wikiContext.publicNotes ? 'описание' : '',
        wikiContext.privateNotes ? 'секреты ГМ' : '',
      ].filter(Boolean).join(', ')
      pushStep('info', `Подгружены данные персонажа «${wikiContext.name}» из Вики`, factSummary || undefined)
    }
  }

  // Load extra setting entities chosen by the master in the context multi-select
  let contextEntities: WikiEntityAgentContext[] = []
  if (opts.contextEntityIds?.length && opts.currentNpc.worldId) {
    contextEntities = await readEntitiesAgentContext(
      opts.currentNpc.worldId,
      opts.contextEntityIds,
      opts.worldCustomTypes ?? [],
    ).catch(() => [])
    if (contextEntities.length) {
      pushStep(
        'info',
        `Подгружен контекст сеттинга из Вики (${contextEntities.length})`,
        contextEntities.map((e) => `${e.name} [${e.typeLabel}]`).join(', '),
      )
    }
  }

  let portraitImage: AgentImageAttachment | null = null
  if (opts.attachedImageFile) {
    portraitImage = await blobToVisionAttachment(opts.attachedImageFile)
    if (portraitImage) {
      pushStep('info', 'Приложенный арт подготовлен для анализа моделью (зрение)', `${Math.round((portraitImage.base64.length * 3) / 4 / 1024)} КБ JPEG`)
    }
  } else {
    const artId = opts.currentNpc.portraitImageId || opts.currentNpc.tokenImageId || wikiContext?.portraitImageId || null
    if (opts.includeArt !== false && artId && opts.currentNpc.worldId) {
      portraitImage = await loadPortraitForVision(opts.currentNpc.worldId, opts.uid || opts.currentNpc.createdBy || '', artId)
      if (portraitImage) {
        pushStep('info', 'Арт NPC подготовлен и прикреплён к запросу (анализ изображения)', `${Math.round((portraitImage.base64.length * 3) / 4 / 1024)} КБ JPEG`)
      }
    }
  }

  const systemPrompt = (opts.systemPrompt || DEFAULT_PF2E_NPC_SYSTEM_PROMPT).trim()
  const allowPublicNotes = Boolean(opts.generatePublicNotes)
  const userMessage = buildUserPromptMessage({
    mode: opts.mode,
    userPrompt: opts.userPrompt,
    generatePublicNotes: allowPublicNotes,
    currentNpc: opts.currentNpc,
    includeExistingData: wantContext,
    wikiContext,
    contextEntities,
    hasPortraitImage: Boolean(portraitImage),
  })

  const usage: AgentUsageStats = { inputTokens: 0, outputTokens: 0, rounds: 0, toolCalls: 0, durationMs: 0 }

  let rawFinalText = ''
  if (cfg.provider === 'gemini') {
    rawFinalText = await runGeminiLoop({ cfg, systemPrompt, userMessage, portraitImage, datasets, usage, pushStep, signal: opts.signal })
  } else {
    rawFinalText = await runOpenAiLoop({ cfg, systemPrompt, userMessage, portraitImage, datasets, usage, pushStep, signal: opts.signal })
  }

  pushStep('info', 'Проверка JSON, баланса GM Core и официальных UUID Foundry PF2e…')
  const parsed = extractAgentJson(rawFinalText)
  const reconciled = reconcileAgentNpcOutput(parsed, opts.currentNpc, datasets, {
    prompt: opts.userPrompt.trim(),
    model: cfg.model.trim(),
    generatePublicNotes: allowPublicNotes,
  })

  usage.durationMs = Date.now() - startedAt
  pushStep(
    'result',
    `Готово: ${reconciled.npc.name} (ур. ${reconciled.npc.level})`,
    `Офиц. UUID: ${reconciled.reusedUuidsCount}, уникальных способностей: ${reconciled.customAbilitiesCount}, время: ${(usage.durationMs / 1000).toFixed(1)} с`,
  )
  for (const w of reconciled.warnings) pushStep('warn', w)

  return { ...reconciled, usage, steps }
}

function summarizeToolArgs(args: Record<string, unknown>): string {
  const entries = Object.entries(args || {}).filter(([, v]) => v !== undefined && v !== null && v !== '')
  return entries.map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ')
}

function summarizeToolResult(name: string, res: Record<string, unknown>): string {
  if (name === 'get_gm_core_tables') return `таблицы для ур. ${res.level}`
  if (typeof res.count === 'number') return `найдено: ${res.count}`
  if (Array.isArray(res.conditions)) return `состояний: ${res.conditions.length}`
  return 'ok'
}

// ---------- Native Google Gemini API Tool Loop ----------
async function runGeminiLoop(ctx: {
  cfg: AgentConfig
  systemPrompt: string
  userMessage: string
  portraitImage?: AgentImageAttachment | null
  datasets: AgentDatasets
  usage: AgentUsageStats
  pushStep: (kind: AgentStepLog['kind'], title: string, detail?: string) => void
  signal?: AbortSignal
}): Promise<string> {
  const { cfg, systemPrompt, userMessage, portraitImage, datasets, usage, pushStep, signal } = ctx
  const url = resolveGeminiEndpoint(cfg)
  const initialParts: any[] = [{ text: userMessage }]
  if (portraitImage) {
    initialParts.push({ inlineData: { mimeType: portraitImage.mimeType, data: portraitImage.base64 } })
  }
  const contents: Array<{ role: 'user' | 'model'; parts: any[] }> = [{ role: 'user', parts: initialParts }]
  let allowThinkingConfig = cfg.thinkingLevel !== 'auto'
  const maxRounds = cfg.maxToolRounds

  async function callGemini(includeTools: boolean): Promise<any> {
    const genConfig: Record<string, unknown> = {
      temperature: cfg.temperature,
      maxOutputTokens: 16384,
    }
    if (allowThinkingConfig && cfg.thinkingLevel !== 'auto') {
      genConfig.thinkingConfig = { thinkingLevel: cfg.thinkingLevel.toUpperCase() }
    }
    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: genConfig,
    }
    if (includeTools) {
      body.tools = [{ functionDeclarations: PF2E_AGENT_TOOL_DEFS }]
    }
    const res = await fetchJsonWithRetry({
      url,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey.trim() },
        body: JSON.stringify(body),
      },
      timeoutMs: 120000,
      provider: 'gemini',
      signal,
      pushStep,
    })
    const txt = res.text
    if (!res.ok) {
      if (res.status === 400 && allowThinkingConfig && /thinking/i.test(txt)) {
        allowThinkingConfig = false
        return callGemini(includeTools)
      }
      throw new Error(formatAgentApiError(res.status, txt, 'gemini'))
    }
    return JSON.parse(txt)
  }

  let finalText = ''
  for (let round = 1; round <= maxRounds + 1; round++) {
    const includeTools = round <= maxRounds
    usage.rounds++
    pushStep('info', `Запрос к ${cfg.model} (шаг ${round}${includeTools ? '' : ' — финализация'})…`)
    const resp = await callGemini(includeTools)
    if (resp?.usageMetadata) {
      usage.inputTokens += Number(resp.usageMetadata.promptTokenCount) || 0
      usage.outputTokens += (Number(resp.usageMetadata.candidatesTokenCount) || 0) + (Number(resp.usageMetadata.thoughtsTokenCount) || 0)
    }

    const candidate = resp?.candidates?.[0]
    const content = candidate?.content
    const parts: any[] = Array.isArray(content?.parts) ? content.parts : []
    const fnCalls = parts.filter((p) => p?.functionCall)

    if (fnCalls.length && includeTools) {
      // Preserve raw model content verbatim (keeps any thoughtSignature intact!)
      contents.push(content)
      const responseParts: any[] = []
      for (const p of fnCalls) {
        const fc = p.functionCall
        const fnName = String(fc.name || '')
        const fnArgs = (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>
        usage.toolCalls++
        const result = executeAgentTool(fnName, fnArgs, datasets)
        pushStep('tool', `${fnName}(${summarizeToolArgs(fnArgs)})`, summarizeToolResult(fnName, result))
        responseParts.push({
          functionResponse: {
            name: fnName,
            ...(fc.id ? { id: fc.id } : {}),
            response: result,
          },
        })
      }
      contents.push({ role: 'user', parts: responseParts })
      if (round === maxRounds) {
        contents.push({ role: 'user', parts: [{ text: 'Ты собрал достаточно данных. Теперь верни финальный валидный JSON { "summary": "...", "npc": { ... } } без дополнительных вызовов инструментов.' }] })
      }
      continue
    }

    finalText = parts
      .filter((p) => !p?.thought && typeof p?.text === 'string')
      .map((p) => p.text)
      .join('\n')
      .trim()

    if (finalText) {
      try {
        extractAgentJson(finalText)
        return finalText
      } catch (e: any) {
        if (round <= maxRounds) {
          contents.push(content || { role: 'model', parts: [{ text: finalText }] })
          contents.push({
            role: 'user',
            parts: [{ text: `Ответ не удалось разобрать как JSON (${e?.message}). Верни ТОЛЬКО один валидный JSON-объект { "summary": "...", "npc": { ... } }.` }],
          })
          continue
        }
      }
    }
    break
  }

  return finalText
}

// ---------- OpenRouter / Custom OpenAI-compatible Tool Loop ----------
async function runOpenAiLoop(ctx: {
  cfg: AgentConfig
  systemPrompt: string
  userMessage: string
  portraitImage?: AgentImageAttachment | null
  datasets: AgentDatasets
  usage: AgentUsageStats
  pushStep: (kind: AgentStepLog['kind'], title: string, detail?: string) => void
  signal?: AbortSignal
}): Promise<string> {
  const { cfg, systemPrompt, userMessage, portraitImage, datasets, usage, pushStep, signal } = ctx
  const url = resolveOpenAiEndpoint(cfg)
  const tools = PF2E_AGENT_TOOL_DEFS.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }))
  const userContent: any = portraitImage
    ? [
        { type: 'text', text: userMessage },
        { type: 'image_url', image_url: { url: `data:${portraitImage.mimeType};base64,${portraitImage.base64}` } },
      ]
    : userMessage
  const messages: any[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userContent },
  ]
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${cfg.apiKey.trim()}`,
  }
  if (cfg.provider === 'openrouter') {
    headers['HTTP-Referer'] = typeof window !== 'undefined' ? window.location.origin : 'https://dezremon-wiki'
    headers['X-Title'] = 'Dezremon Wiki PF2e NPC Studio'
  }

  const maxRounds = cfg.maxToolRounds
  let finalText = ''

  for (let round = 1; round <= maxRounds + 1; round++) {
    const includeTools = round <= maxRounds
    usage.rounds++
    pushStep('info', `Запрос к ${cfg.model} (шаг ${round}${includeTools ? '' : ' — финализация'})…`)

    const body: Record<string, unknown> = {
      model: cfg.model.trim(),
      messages,
      temperature: cfg.temperature,
      max_tokens: 16384,
    }
    if (includeTools) {
      body.tools = tools
      body.tool_choice = 'auto'
    }
    if (cfg.provider === 'openrouter' && cfg.thinkingLevel !== 'auto') {
      body.reasoning = { effort: cfg.thinkingLevel }
    }

    const res = await fetchJsonWithRetry({
      url,
      init: { method: 'POST', headers, body: JSON.stringify(body) },
      timeoutMs: 120000,
      provider: cfg.provider,
      signal,
      pushStep,
    })
    const txt = res.text
    if (!res.ok) throw new Error(formatAgentApiError(res.status, txt, cfg.provider))
    const resp = JSON.parse(txt)

    if (resp?.usage) {
      usage.inputTokens += Number(resp.usage.prompt_tokens) || 0
      usage.outputTokens += Number(resp.usage.completion_tokens) || 0
    }

    const msg = resp?.choices?.[0]?.message
    const toolCalls = Array.isArray(msg?.tool_calls) ? msg.tool_calls : []

    if (toolCalls.length && includeTools) {
      messages.push(msg)
      for (const tc of toolCalls) {
        const fnName = String(tc?.function?.name || '')
        let fnArgs: Record<string, unknown> = {}
        try { fnArgs = JSON.parse(tc?.function?.arguments || '{}') } catch { fnArgs = {} }
        usage.toolCalls++
        const result = executeAgentTool(fnName, fnArgs, datasets)
        pushStep('tool', `${fnName}(${summarizeToolArgs(fnArgs)})`, summarizeToolResult(fnName, result))
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(result),
        })
      }
      if (round === maxRounds) {
        messages.push({
          role: 'user',
          content: 'Ты собрал достаточно данных. Теперь верни финальный валидный JSON { "summary": "...", "npc": { ... } } без дополнительных вызовов инструментов.',
        })
      }
      continue
    }

    finalText = typeof msg?.content === 'string' ? msg.content.trim() : ''
    if (finalText) {
      try {
        extractAgentJson(finalText)
        return finalText
      } catch (e: any) {
        if (round <= maxRounds) {
          messages.push(msg || { role: 'assistant', content: finalText })
          messages.push({
            role: 'user',
            content: `Ответ не удалось разобрать как JSON (${e?.message}). Верни ТОЛЬКО один валидный JSON-объект { "summary": "...", "npc": { ... } }.`,
          })
          continue
        }
      }
    }
    break
  }

  return finalText
}
