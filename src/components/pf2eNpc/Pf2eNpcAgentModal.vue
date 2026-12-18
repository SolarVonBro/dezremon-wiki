<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { Pf2eNpc } from '@/model/pf2eNpc'
import {
  PROVIDER_MODEL_PRESETS,
  listProviderModels,
  loadAgentConfig,
  loadDefaultSystemPrompt,
  runPf2eNpcAgent,
  saveAgentConfig,
  saveDefaultSystemPrompt,
  testAgentConnection,
  type AgentConfig,
  type AgentProvider,
  type AgentRunMode,
  type AgentRunResult,
  type AgentStepLog,
} from '@/data/pf2eNpcAgent'
import { DEFAULT_PF2E_NPC_SYSTEM_PROMPT } from '@/data/pf2eNpcAgentPrompt'
import { signedMod } from '@/data/pf2eNpcCatalog'
import {
  clearCustomFoundrySnapshot,
  loadCustomFoundrySnapshot,
  saveCustomFoundrySnapshot,
  type CustomFoundryPackSnapshot,
} from '@/data/pf2eNpcFoundry'
import Pf2eNpcWorldImg from './Pf2eNpcWorldImg.vue'
import Icon from '@/components/common/Icon.vue'
import { toast } from '@/components/common/toast'

const props = defineProps<{
  open: boolean
  npc: Pf2eNpc
  uid: string
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'apply', nextNpc: Pf2eNpc, summary: string): void
  (e: 'createNew', nextNpc: Pf2eNpc, summary: string, carryArt: boolean): void
}>()

type ModalTab = 'run' | 'prompt' | 'settings'
const tab = ref<ModalTab>('run')

const config = ref<AgentConfig>(loadAgentConfig())
const showKey = ref(false)
const testing = ref(false)
const testResult = ref<{ ok: boolean; text: string } | null>(null)
const loadingModels = ref(false)
const discoveredModels = ref<string[]>([])
const customPacks = ref<CustomFoundryPackSnapshot | null>(loadCustomFoundrySnapshot())
let testAbort: AbortController | null = null

const defaultPrompt = ref(DEFAULT_PF2E_NPC_SYSTEM_PROMPT)
const savingPrompt = ref(false)
const promptLoaded = ref(false)

const mode = ref<AgentRunMode>('create')
const userPrompt = ref('')
const extraInstruction = ref('')
const showExtra = ref(false)
const includeArt = ref(true)
const includeExistingData = ref(true)
const lastRunMode = ref<AgentRunMode>('create')

const running = ref(false)
const steps = ref<AgentStepLog[]>([])
const runError = ref<string | null>(null)
const result = ref<AgentRunResult | null>(null)
let abortCtrl: AbortController | null = null

const isFreshNpc = computed(
  () => props.npc.strikes.length === 0 && props.npc.abilities.length === 0 && props.npc.spellcasting.length === 0,
)
const artImageId = computed(() => props.npc.portraitImageId || props.npc.tokenImageId || null)
const hasExistingData = computed(
  () => Boolean(props.npc.entityId || props.npc.blurb?.trim() || props.npc.publicNotes?.trim() || props.npc.privateNotes?.trim()),
)

const QUICK_EXAMPLES = [
  'Сделай капитана рыцарей 1-го уровня со щитом и длинным мечом, опытного командира стражи',
  'Сделай культиста-отравителя 3-го уровня с кинжалами, скрытностью и простым ядом',
  'Сделай боевого мага-пироманта 5-го уровня (аркана) с огненными заклинаниями',
  'Сделай босса-рыцаря смерти 8-го уровня с аурой страха, тяжёлым клинком и тактикой',
]

watch(
  () => props.open,
  async (v) => {
    if (!v) return
    config.value = loadAgentConfig()
    customPacks.value = loadCustomFoundrySnapshot()
    mode.value = isFreshNpc.value ? 'create' : 'edit'
    includeArt.value = Boolean(artImageId.value)
    includeExistingData.value = hasExistingData.value
    runError.value = null
    if (!promptLoaded.value) {
      defaultPrompt.value = await loadDefaultSystemPrompt()
      promptLoaded.value = true
    }
    if (!config.value.apiKey.trim()) {
      tab.value = 'settings'
    } else {
      tab.value = 'run'
    }
  },
)

onBeforeUnmount(() => {
  abortCtrl?.abort()
  testAbort?.abort()
})

function onChangeProvider(p: AgentProvider) {
  config.value.provider = p
  const presets = PROVIDER_MODEL_PRESETS[p]
  if (presets.length && !presets.some((x) => x.id === config.value.model)) {
    config.value.model = presets[0].id
  }
  saveAgentConfig(config.value)
  testResult.value = null
}

function onConfigChange() {
  saveAgentConfig(config.value)
  testResult.value = null
}

async function onUploadCustomPacks(ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const text = await file.text()
    const parsed = JSON.parse(text)
    const saved = saveCustomFoundrySnapshot(parsed)
    customPacks.value = saved
    const c = saved.counts
    toast.success(`Слепок паков Foundry загружен (паков: ${saved.packs.length} — спос.: ${c.abilities}, закл.: ${c.spells}, предм.: ${c.equipment}, эфф.: ${c.effects})`)
  } catch (e: any) {
    toast.error(e?.message ?? 'Не удалось прочитать файл слепка паков Foundry')
  }
}

function onClearCustomPacks() {
  clearCustomFoundrySnapshot()
  customPacks.value = null
  toast.info('Слепок кастомных паков Foundry удалён')
}

async function onTestConnection() {
  saveAgentConfig(config.value)
  testAbort?.abort()
  testAbort = new AbortController()
  testing.value = true
  testResult.value = null
  try {
    const res = await testAgentConnection(config.value, testAbort.signal)
    testResult.value = { ok: true, text: `Подключение успешно (${res.latencyMs} мс): «${res.reply}»` }
  } catch (e: any) {
    if (e?.name === 'AbortError') {
      testResult.value = { ok: false, text: 'Проверка отменена.' }
    } else {
      testResult.value = { ok: false, text: e?.message ?? String(e) }
    }
  } finally {
    testing.value = false
    testAbort = null
  }
}

function onCancelTest() {
  testAbort?.abort()
}

async function onFetchModels() {
  saveAgentConfig(config.value)
  loadingModels.value = true
  testResult.value = null
  try {
    const list = await listProviderModels(config.value)
    discoveredModels.value = list
    if (!list.length) testResult.value = { ok: false, text: 'Список моделей пуст.' }
    else testResult.value = { ok: true, text: `Найдено доступных моделей: ${list.length}. Нажмите на любую ниже, чтобы выбрать.` }
  } catch (e: any) {
    testResult.value = { ok: false, text: e?.message ?? String(e) }
  } finally {
    loadingModels.value = false
  }
}

async function onSavePrompt() {
  savingPrompt.value = true
  try {
    await saveDefaultSystemPrompt(defaultPrompt.value)
    toast.success('Дефолтная инструкция агента сохранена')
  } catch (e: any) {
    toast.error('Не удалось сохранить в облако (сохранено локально): ' + (e?.message ?? e))
  } finally {
    savingPrompt.value = false
  }
}

function onResetPrompt() {
  if (!confirm('Сбросить системную инструкцию к стандартному шаблону PF2e Remaster?')) return
  defaultPrompt.value = DEFAULT_PF2E_NPC_SYSTEM_PROMPT
  void saveDefaultSystemPrompt(defaultPrompt.value).catch(() => {})
  toast.info('Инструкция сброшена к стандартной')
}

async function onRun() {
  if (!config.value.apiKey.trim()) {
    tab.value = 'settings'
    toast.error('Сначала укажите API-ключ в настройках')
    return
  }
  if (!userPrompt.value.trim()) {
    toast.error('Введите запрос для агента')
    return
  }
  saveAgentConfig(config.value)
  running.value = true
  runError.value = null
  result.value = null
  steps.value = []
  lastRunMode.value = mode.value
  abortCtrl = new AbortController()
  try {
    const res = await runPf2eNpcAgent({
      config: config.value,
      systemPrompt: defaultPrompt.value,
      userPrompt: userPrompt.value,
      extraInstruction: extraInstruction.value,
      mode: mode.value,
      currentNpc: props.npc,
      uid: props.uid,
      includeArt: includeArt.value && Boolean(artImageId.value),
      includeExistingData: includeExistingData.value,
      signal: abortCtrl.signal,
      onStep: (st) => {
        steps.value = [...steps.value, st]
      },
    })
    result.value = res
  } catch (e: any) {
    if (e?.name === 'AbortError') {
      runError.value = 'Запрос отменён пользователем.'
    } else {
      runError.value = e?.message ?? String(e)
    }
  } finally {
    running.value = false
    abortCtrl = null
  }
}

function onCancel() {
  abortCtrl?.abort()
}

function onApply() {
  if (!result.value) return
  emit('apply', result.value.npc, result.value.summary)
  emit('close')
}

function onCreateNew() {
  if (!result.value) return
  emit('createNew', result.value.npc, result.value.summary, lastRunMode.value === 'edit')
  emit('close')
}

const providerLabel = computed(() =>
  config.value.provider === 'gemini'
    ? 'Gemini API'
    : config.value.provider === 'openrouter'
      ? 'OpenRouter'
      : 'Свой прокси',
)
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="ag-backdrop" @click.self="!running && emit('close')">
      <div class="ag-modal" role="dialog" aria-label="ИИ-агент создания NPC PF2e">
        <div class="ag-head">
          <div class="row gap-sm wrap">
            <span class="ag-logo"><Icon name="sparkles" :size="16" /></span>
            <strong>ИИ-агент NPC Pathfinder 2e</strong>
            <span class="badge">{{ providerLabel }} · {{ config.model || 'модель не задана' }}</span>
          </div>
          <div class="row gap-xs">
            <div class="ag-tabs">
              <button type="button" class="ag-tab" :class="{ active: tab === 'run' }" @click="tab = 'run'">
                <Icon name="wand2" :size="14" /> Запрос
              </button>
              <button type="button" class="ag-tab" :class="{ active: tab === 'prompt' }" @click="tab = 'prompt'">
                <Icon name="file-text" :size="14" /> Инструкция
              </button>
              <button type="button" class="ag-tab" :class="{ active: tab === 'settings' }" @click="tab = 'settings'">
                <Icon name="settings" :size="14" /> API
                <span v-if="!config.apiKey.trim()" class="dot-warn" title="Не задан API-ключ" />
              </button>
            </div>
            <button type="button" class="btn btn-sm" :disabled="running" @click="emit('close')"><Icon name="x" :size="15" /></button>
          </div>
        </div>

        <!-- TAB 1: RUN AGENT -->
        <div v-if="tab === 'run'" class="ag-body stack">
          <div v-if="!config.apiKey.trim()" class="warn-banner row gap-sm wrap">
            <Icon name="key-round" :size="16" />
            <span class="grow small">API-ключ ещё не настроен. Укажите ключ Gemini API, OpenRouter или своего прокси — он сохранится только локально в вашем браузере.</span>
            <button type="button" class="btn btn-primary btn-sm" @click="tab = 'settings'">Настроить API</button>
          </div>

          <div class="row gap-sm wrap">
            <div class="seg">
              <button type="button" class="seg-btn" :class="{ active: mode === 'create' }" :disabled="running" @click="mode = 'create'">
                <Icon name="sparkles" :size="13" /> Создать с нуля
              </button>
              <button type="button" class="seg-btn" :class="{ active: mode === 'edit' }" :disabled="running" @click="mode = 'edit'">
                <Icon name="pencil" :size="13" /> Редактировать «{{ npc.name }}» (ур. {{ npc.level }})
              </button>
            </div>
            <span class="muted small">Агент сам вызовет таблицы GM Core, глоссарий PF2e 6.12.4 и эталоны NPC Core.</span>
          </div>

          <div v-if="artImageId || hasExistingData" class="ctx-bar">
            <div v-if="artImageId" class="ctx-thumb">
              <Pf2eNpcWorldImg :wid="npc.worldId" :uid="uid" :image-id="artImageId" variant="thumb" :alt="npc.name" />
            </div>
            <div class="ctx-checks">
              <label v-if="artImageId" class="check small">
                <input v-model="includeArt" type="checkbox" :disabled="running" />
                <span>Анализировать арт «{{ npc.name }}» (зрение: броня, оружие, внешность)</span>
              </label>
              <label v-if="hasExistingData" class="check small">
                <input v-model="includeExistingData" type="checkbox" :disabled="running" />
                <span>Учитывать данные «{{ npc.name }}» и Вики (раса, организации, описание, секреты ГМ)</span>
              </label>
            </div>
          </div>

          <div v-if="mode === 'create'" class="examples-row">
            <span class="muted small">Примеры:</span>
            <button
              v-for="(ex, i) in QUICK_EXAMPLES"
              :key="i"
              type="button"
              class="ex-chip"
              :disabled="running"
              @click="userPrompt = ex"
            >
              {{ ex.slice(0, 44) }}…
            </button>
          </div>

          <label class="field">
            <span class="lbl">
              {{ mode === 'create' ? 'Опишите NPC (уровень, роль, стиль боя, особенности, лор)' : 'Что нужно изменить в текущем NPC?' }}
            </span>
            <textarea
              v-model="userPrompt"
              class="input"
              rows="4"
              :disabled="running"
              :placeholder="mode === 'create' ? 'Например: Сделай капитана рыцарей 1-го уровня — защитник города со щитом и длинным мечом' : 'Например: Подними уровень до 3, замени щит на алебарду и добавь тактическую команду союзникам'"
              @keydown.ctrl.enter.prevent="onRun"
            />
          </label>

          <div>
            <button type="button" class="btn btn-sm" @click="showExtra = !showExtra">
              <Icon :name="showExtra ? 'chevron-down' : 'chevron-right'" :size="14" />
              Дополнительная инструкция только для этого запроса
              <span v-if="extraInstruction.trim()" class="badge">задана</span>
            </button>
            <textarea
              v-if="showExtra"
              v-model="extraInstruction"
              class="input"
              style="margin-top: 6px"
              rows="3"
              :disabled="running"
              placeholder="Разовые ограничения или пожелания поверх базовой инструкции (например: это босс для 4 игроков 2-го уровня; не давай магию; сделай упор на социальные навыки)…"
            />
          </div>

          <div class="row gap-sm wrap">
            <button type="button" class="btn btn-primary" :disabled="running || !userPrompt.trim()" @click="onRun">
              <Icon :name="running ? 'refresh-cw' : 'sparkles'" :size="15" :class="{ spin: running }" />
              {{ running ? 'Агент собирает NPC…' : mode === 'create' ? 'Создать NPC с помощью ИИ' : 'Применить правки через ИИ' }}
            </button>
            <button v-if="running" type="button" class="btn btn-danger-soft" @click="onCancel">
              <Icon name="x" :size="14" /> Остановить
            </button>
            <span class="muted small">Ctrl + Enter — запуск</span>
          </div>

          <!-- Error -->
          <div v-if="runError" class="err-box">
            <Icon name="triangle-alert" :size="16" />
            <span>{{ runError }}</span>
          </div>

          <!-- Live tool-calling progress log -->
          <div v-if="steps.length" class="steps-box">
            <div class="small" style="font-weight: 700; margin-bottom: 6px; color: var(--text-muted)">Ход работы агента ({{ steps.length }})</div>
            <div class="steps-list">
              <div v-for="s in steps" :key="s.id" class="step-row" :class="'step-' + s.kind">
                <Icon
                  :name="s.kind === 'tool' ? 'search' : s.kind === 'result' ? 'circle-check' : s.kind === 'warn' ? 'triangle-alert' : 'activity'"
                  :size="13"
                />
                <span class="step-title">{{ s.title }}</span>
                <span v-if="s.detail" class="muted small">{{ s.detail }}</span>
              </div>
            </div>
          </div>

          <!-- Preview result card -->
          <div v-if="result" class="res-card stack-xs">
            <div class="row gap-sm wrap">
              <b class="grow" style="font-size: 16px">{{ result.npc.name }} — Существо {{ result.npc.level }}</b>
              <span class="badge">Офиц. UUID: {{ result.reusedUuidsCount }}</span>
              <span class="badge">Уникальных спос.: {{ result.customAbilitiesCount }}</span>
              <span v-if="result.usage.inputTokens || result.usage.outputTokens" class="badge">
                Токены: {{ result.usage.inputTokens.toLocaleString('ru-RU') }} → {{ result.usage.outputTokens.toLocaleString('ru-RU') }}
              </span>
            </div>

            <p class="res-summary">{{ result.summary }}</p>

            <div class="res-stats small">
              <b>КБ</b> {{ result.npc.ac.value }}<span v-if="result.npc.ac.details"> ({{ result.npc.ac.details }})</span> ·
              <b>ХП</b> {{ result.npc.hp.max }} ·
              <b>СпБ</b> {{ signedMod(result.npc.saves.fortitude.value) }}/{{ signedMod(result.npc.saves.reflex.value) }}/{{ signedMod(result.npc.saves.will.value) }} ·
              <b>Воспр.</b> {{ signedMod(result.npc.perception.mod) }}
            </div>

            <div v-if="result.npc.strikes.length" class="small">
              <b>Удары:</b>
              {{ result.npc.strikes.map((s) => `${s.name} ${signedMod(s.bonus)} (${s.damageRolls.map((d) => d.damage).join('+')})`).join('; ') }}
            </div>

            <div v-if="result.npc.abilities.length" class="small">
              <b>Способности ({{ result.npc.abilities.length }}):</b>
              {{ result.npc.abilities.map((a) => `${a.name}${a.compendiumUuid ? ' [UUID]' : ''}`).join(', ') }}
            </div>

            <div v-if="result.npc.equipment.length" class="small">
              <b>Снаряжение:</b>
              {{ result.npc.equipment.map((e) => `${e.name}${e.compendiumUuid ? ' [UUID]' : ''}`).join(', ') }}
            </div>

            <div class="row gap-sm wrap" style="margin-top: 6px">
              <template v-if="lastRunMode === 'create' && !isFreshNpc">
                <button type="button" class="btn btn-primary" @click="onCreateNew">
                  <Icon name="user-plus" :size="15" /> Создать как нового NPC в мире
                </button>
                <button type="button" class="btn" @click="onApply">
                  <Icon name="check" :size="15" /> Заменить текущего («{{ npc.name }}»)
                </button>
              </template>
              <template v-else-if="lastRunMode === 'create'">
                <button type="button" class="btn btn-primary" @click="onApply">
                  <Icon name="check" :size="15" /> Применить к текущему («{{ npc.name }}»)
                </button>
                <button type="button" class="btn" @click="onCreateNew">
                  <Icon name="user-plus" :size="15" /> Создать как отдельного нового NPC
                </button>
              </template>
              <template v-else>
                <button type="button" class="btn btn-primary" @click="onApply">
                  <Icon name="check" :size="15" /> Применить правки к «{{ npc.name }}»
                </button>
                <button type="button" class="btn" @click="onCreateNew">
                  <Icon name="copy" :size="15" /> Сохранить как копию (нового NPC)
                </button>
              </template>
              <button type="button" class="btn btn-ghost" @click="result = null">Отклонить</button>
            </div>
          </div>
        </div>

        <!-- TAB 2: EDIT DEFAULT SYSTEM PROMPT -->
        <div v-else-if="tab === 'prompt'" class="ag-body stack">
          <p class="muted small" style="margin: 0">
            Эта системная инструкция отправляется агенту при каждом запросе (поверх неё можно дописать разовую инструкцию на вкладке «Запрос»).
            Она хранится в админ-настройках сервиса и синхронизируется между вашими устройствами.
          </p>
          <textarea v-model="defaultPrompt" class="input" style="font-family: monospace; font-size: 12.5px; line-height: 1.45; min-height: 360px" rows="18" />
          <div class="row gap-sm wrap">
            <button type="button" class="btn btn-primary" :disabled="savingPrompt" @click="onSavePrompt">
              <Icon name="save" :size="14" /> {{ savingPrompt ? 'Сохранение…' : 'Сохранить шаблон инструкции' }}
            </button>
            <button type="button" class="btn" @click="onResetPrompt">
              <Icon name="rotate-ccw" :size="14" /> Сбросить к стандартной PF2e Remaster
            </button>
          </div>
        </div>

        <!-- TAB 3: API & MODEL SETTINGS -->
        <div v-else class="ag-body stack">
          <div class="info-banner small">
            <Icon name="lock" :size="15" />
            <span>API-ключ сохраняется <b>только локально в вашем браузере</b> (`localStorage`) и никогда не записывается в Firebase и не виден другим пользователям.</span>
          </div>

          <div class="field">
            <span class="lbl">Провайдер API</span>
            <div class="seg">
              <button type="button" class="seg-btn" :class="{ active: config.provider === 'gemini' }" @click="onChangeProvider('gemini')">
                Google Gemini API
              </button>
              <button type="button" class="seg-btn" :class="{ active: config.provider === 'openrouter' }" @click="onChangeProvider('openrouter')">
                OpenRouter (без VPN)
              </button>
              <button type="button" class="seg-btn" :class="{ active: config.provider === 'custom' }" @click="onChangeProvider('custom')">
                Свой прокси (OpenAI API)
              </button>
            </div>
          </div>

          <div class="grid-2">
            <label class="field">
              <span class="lbl">Модель</span>
              <input v-model="config.model" class="input" placeholder="gemini-4-neon" @change="onConfigChange" />
              <div class="presets-row">
                <button
                  v-for="p in PROVIDER_MODEL_PRESETS[config.provider]"
                  :key="p.id"
                  type="button"
                  class="ex-chip"
                  @click="config.model = p.id; onConfigChange()"
                >
                  {{ p.id }}
                </button>
              </div>
            </label>

            <label class="field">
              <span class="lbl">API-ключ</span>
              <div class="row gap-xs">
                <input
                  v-model="config.apiKey"
                  :type="showKey ? 'text' : 'password'"
                  class="input grow"
                  :placeholder="config.provider === 'gemini' ? 'AIza…' : 'sk-or-v1-…'"
                  autocomplete="off"
                  @change="onConfigChange"
                />
                <button type="button" class="btn btn-sm" @click="showKey = !showKey">
                  <Icon :name="showKey ? 'eye-off' : 'eye'" :size="14" />
                </button>
              </div>
              <span class="muted small">
                <template v-if="config.provider === 'gemini'">Ключ из Google AI Studio (для gemini-4-neon нужен привязанный биллинг).</template>
                <template v-else-if="config.provider === 'openrouter'">Ключ из openrouter.ai/keys (работает напрямую из РФ без VPN).</template>
                <template v-else>Bearer-ключ для вашего прокси / Cloudflare Worker.</template>
              </span>
            </label>
          </div>

          <label v-if="config.provider === 'custom' || config.provider === 'gemini'" class="field">
            <span class="lbl">
              {{ config.provider === 'custom' ? 'Базовый URL OpenAI-совместимого прокси (обязательно)' : 'Свой прокси-URL для Gemini API (опционально, пусто = напрямую Google)' }}
            </span>
            <input
              v-model="config.customBaseUrl"
              class="input"
              :placeholder="config.provider === 'custom' ? 'https://my-proxy.workers.dev/v1' : 'https://generativelanguage.googleapis.com'"
              @change="onConfigChange"
            />
          </label>

          <div class="grid-3">
            <label class="field">
              <span class="lbl">Уровень размышлений (Thinking)</span>
              <select v-model="config.thinkingLevel" class="input" @change="onConfigChange">
                <option value="auto">Авто (по умолчанию модели)</option>
                <option value="low">Low (быстрее / дешевле)</option>
                <option value="medium">Medium (баланс)</option>
                <option value="high">High (глубокий анализ)</option>
              </select>
            </label>
            <label class="field">
              <span class="lbl">Температура ({{ config.temperature }})</span>
              <input v-model.number="config.temperature" type="number" min="0" max="1.2" step="0.05" class="input" @change="onConfigChange" />
            </label>
            <label class="field">
              <span class="lbl">Макс. шагов инструментов</span>
              <input v-model.number="config.maxToolRounds" type="number" min="2" max="12" class="input" @change="onConfigChange" />
            </label>
          </div>

          <div class="row gap-sm wrap">
            <button type="button" class="btn btn-primary" :disabled="testing || !config.apiKey.trim()" @click="onTestConnection">
              <Icon :name="testing ? 'refresh-cw' : 'wifi'" :size="14" :class="{ spin: testing }" />
              {{ testing ? 'Проверка (до 25 с)…' : 'Проверить подключение' }}
            </button>
            <button v-if="testing" type="button" class="btn btn-danger-soft" @click="onCancelTest">
              <Icon name="x" :size="14" /> Отменить
            </button>
            <button type="button" class="btn" :disabled="loadingModels || !config.apiKey.trim()" @click="onFetchModels">
              <Icon name="list" :size="14" /> {{ loadingModels ? 'Загрузка…' : 'Список моделей ключа' }}
            </button>
            <button type="button" class="btn" @click="tab = 'run'">Перейти к запросу</button>
          </div>

          <div v-if="discoveredModels.length" class="presets-row" style="max-height: 110px; overflow-y: auto; padding: 6px; border: 1px solid var(--border); border-radius: 8px">
            <button
              v-for="mid in discoveredModels"
              :key="mid"
              type="button"
              class="ex-chip"
              @click="config.model = mid; onConfigChange()"
            >
              {{ mid }}
            </button>
          </div>

          <div v-if="testResult" class="test-box" :class="testResult.ok ? 'ok' : 'fail'">
            <Icon :name="testResult.ok ? 'circle-check' : 'triangle-alert'" :size="15" />
            <span>{{ testResult.text }}</span>
          </div>

          <div class="packs-card stack-xs">
            <div class="row gap-sm wrap">
              <strong class="small grow"><Icon name="database" :size="14" style="vertical-align: -2px; margin-right: 4px" />Кастомные паки Foundry (хоумбрю UUID)</strong>
              <label class="btn btn-sm" style="cursor: pointer">
                <Icon name="upload" :size="13" /> Загрузить слепок (.json)
                <input type="file" accept=".json,application/json" style="display: none" @change="onUploadCustomPacks" />
              </label>
              <button v-if="customPacks" type="button" class="btn btn-sm btn-danger-soft" @click="onClearCustomPacks">
                <Icon name="trash2" :size="13" /> Очистить
              </button>
            </div>
            <p v-if="!customPacks" class="muted small" style="margin: 0">
              Официальные UUID PF2e 6.12.4 уже встроены. Чтобы агент знал и ваши личные/модульные паки Foundry (например, <code>dezremon-materialy-test</code>), откройте в Foundry <b>Вики → NPC PF2e → «Слепок паков (JSON)»</b> и загрузите файл сюда.
            </p>
            <div v-else class="small">
              <div>
                Подключено паков: <b>{{ customPacks.packs.length }}</b> ·
                спос.: <b>{{ customPacks.counts.abilities }}</b>, закл.: <b>{{ customPacks.counts.spells }}</b>,
                снаряж.: <b>{{ customPacks.counts.equipment }}</b>, эфф.: <b>{{ customPacks.counts.effects }}</b>
                <span v-if="customPacks.worldTitle" class="muted"> (мир «{{ customPacks.worldTitle }}»)</span>
              </div>
              <div v-if="customPacks.packs.length" class="muted" style="margin-top: 2px">
                {{ customPacks.packs.map((p) => p.label).slice(0, 8).join(', ') }}<template v-if="customPacks.packs.length > 8"> и ещё {{ customPacks.packs.length - 8 }}</template>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.ag-backdrop {
  position: fixed; inset: 0; z-index: 920;
  background: rgba(8, 10, 14, 0.76);
  display: flex; align-items: center; justify-content: center;
  padding: 16px;
}
.ag-modal {
  width: min(920px, 100%);
  max-height: 90vh;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.6);
  display: flex; flex-direction: column; overflow: hidden;
}
.ag-modal :deep(.gap-xs) { gap: 6px; }
.ag-head {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding: 10px 14px; border-bottom: 1px solid var(--border);
  background: var(--surface-2);
}
.ag-logo {
  width: 28px; height: 28px; border-radius: 8px;
  display: inline-flex; align-items: center; justify-content: center;
  background: linear-gradient(135deg, var(--accent), color-mix(in srgb, var(--info) 70%, var(--accent)));
  color: var(--accent-fg);
}
.ag-tabs { display: flex; gap: 4px; }
.ag-tab {
  position: relative; display: inline-flex; align-items: center; gap: 5px;
  padding: 5px 10px; border-radius: 7px; border: 1px solid var(--border);
  background: var(--surface); color: var(--text); font-size: 12.5px; cursor: pointer;
}
.ag-tab.active {
  background: color-mix(in srgb, var(--accent) 20%, var(--surface));
  border-color: var(--accent); color: var(--accent); font-weight: 700;
}
.dot-warn { width: 7px; height: 7px; border-radius: 50%; background: #f59e0b; }
.ag-body { flex: 1; min-height: 0; overflow-y: auto; padding: 14px 16px 18px; }
.seg { display: inline-flex; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--surface-2); }
.seg-btn {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 6px 11px; border: none; background: transparent; color: var(--text-muted);
  font-size: 12.5px; cursor: pointer;
}
.seg-btn.active { background: var(--accent); color: var(--accent-fg); font-weight: 700; }
.examples-row, .presets-row { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin-top: 4px; }
.ctx-bar {
  display: flex; align-items: center; gap: 10px;
  padding: 8px 10px; border-radius: 9px;
  background: var(--surface-2); border: 1px solid var(--border);
}
.ctx-thumb {
  width: 40px; height: 48px; border-radius: 6px; overflow: hidden; flex-shrink: 0;
  border: 1px solid var(--border); background: var(--surface);
}
.ctx-thumb img { width: 100%; height: 100%; object-fit: cover; }
.ctx-checks { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.ex-chip {
  padding: 3px 8px; border-radius: 99px; font-size: 11.5px;
  border: 1px solid var(--border); background: var(--surface-2); color: var(--text); cursor: pointer;
}
.ex-chip:hover { border-color: var(--accent); color: var(--accent); }
.warn-banner, .info-banner {
  display: flex; align-items: center; gap: 8px;
  padding: 9px 12px; border-radius: 9px;
  background: rgba(245, 158, 11, 0.12); border: 1px solid rgba(245, 158, 11, 0.45);
}
.info-banner { background: var(--surface-2); border-color: var(--border); }
.err-box {
  display: flex; align-items: flex-start; gap: 8px;
  padding: 10px 12px; border-radius: 9px; font-size: 13px;
  background: rgba(239, 68, 68, 0.12); border: 1px solid rgba(239, 68, 68, 0.45); color: #fca5a5;
}
.steps-box {
  padding: 10px 12px; border-radius: 9px;
  background: var(--surface-2); border: 1px solid var(--border);
  max-height: 200px; overflow-y: auto;
}
.steps-list { display: flex; flex-direction: column; gap: 4px; }
.step-row { display: flex; align-items: baseline; gap: 6px; font-size: 12.5px; flex-wrap: wrap; }
.step-tool { color: var(--accent); }
.step-result { color: #36c97d; font-weight: 600; }
.step-warn { color: #f5b942; }
.step-title { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
.res-card {
  padding: 12px 14px; border-radius: 10px;
  background: color-mix(in srgb, #2ca96a 8%, var(--surface-2));
  border: 1px solid color-mix(in srgb, #2ca96a 45%, var(--border));
}
.res-summary { margin: 2px 0 4px; font-size: 13.5px; line-height: 1.48; }
.res-stats { padding: 6px 9px; border-radius: 6px; background: var(--surface); border: 1px solid var(--border); }
.test-box { display: flex; align-items: center; gap: 8px; padding: 9px 12px; border-radius: 8px; font-size: 13px; }
.test-box.ok { background: rgba(44, 169, 106, 0.14); border: 1px solid rgba(44, 169, 106, 0.45); color: #4ade80; }
.test-box.fail { background: rgba(239, 68, 68, 0.12); border: 1px solid rgba(239, 68, 68, 0.45); color: #fca5a5; }
.packs-card {
  padding: 10px 12px;
  border-radius: 9px;
  background: var(--surface-2);
  border: 1px solid var(--border);
}
.field { display: flex; flex-direction: column; gap: 4px; }
.lbl { font-size: 12px; font-weight: 600; color: var(--text-muted); }
.grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.stack-xs { display: flex; flex-direction: column; gap: 6px; }
.btn-danger-soft { color: #f87171; border-color: rgba(239, 68, 68, 0.35); }
@media (max-width: 720px) {
  .grid-2, .grid-3 { grid-template-columns: 1fr; }
}
</style>
