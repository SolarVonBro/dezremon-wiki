// Telegram Bot API helpers for mirroring news strictly into ONE specific forum topic of a supergroup.
// Uses FormData POST without custom headers (CORS simple request -> no OPTIONS preflight -> works directly from GitHub Pages).
import type { NewsPost, TelegramNewsConfig } from '../model/types'

/**
 * Parses a Telegram message/topic URL into `{ chatId, topicId }`:
 * - Private supergroup: `https://t.me/c/1234567890/42/155`, `https://t.me/c/1234567890/42`,
 *   or `https://t.me/c/1234567890/155?thread=42` -> `{ chatId: '-1001234567890', topicId: 42 }`
 * - Public supergroup: `https://t.me/mygroup/42/155`, `https://t.me/mygroup/42`,
 *   or `https://t.me/mygroup/155?thread=42` -> `{ chatId: '@mygroup', topicId: 42 }`
 */
export function parseTelegramTopicLink(input: string): { chatId: string; topicId: number | null; note?: string } | null {
  const s = input.trim()
  if (!s) return null
  let u: URL
  try {
    u = new URL(s.startsWith('http') ? s : 'https://' + s)
  } catch {
    return null
  }
  const host = u.hostname.replace(/^www\./, '').toLowerCase()
  const qThread = Number(u.searchParams.get('thread') || u.searchParams.get('topic') || 0)
  const queryTopic = Number.isInteger(qThread) && qThread > 0 ? qThread : null

  if (host === 'web.telegram.org') {
    // Web A/K hash like #-1001234567890 or #-1001234567890_42
    const hm = u.hash.match(/#(-100\d+)(?:_(\d+))?/)
    if (hm) {
      const tid = hm[2] ? Number(hm[2]) : queryTopic
      return { chatId: hm[1], topicId: tid && tid > 0 ? tid : null }
    }
    return null
  }

  if (host !== 't.me' && host !== 'telegram.me' && host !== 'telegram.dog') return null
  const parts = u.pathname.split('/').filter(Boolean)
  if (!parts.length) return null

  if (parts[0] === 'c' && parts.length >= 2 && /^\d+$/.test(parts[1])) {
    const chatId = `-100${parts[1]}`
    if (queryTopic) return { chatId, topicId: queryTopic }
    if (parts.length >= 4 && /^\d+$/.test(parts[2])) {
      return { chatId, topicId: Number(parts[2]) }
    }
    if (parts.length === 3 && /^\d+$/.test(parts[2])) {
      return {
        chatId,
        topicId: Number(parts[2]),
        note: 'Убедитесь, что это ссылка на сам топик (а не сообщение в General — для General ID топика равен 1).',
      }
    }
    return { chatId, topicId: null }
  }

  // Public group: t.me/<username>/<topicId>/<msgId>
  if (/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(parts[0]) && !['s', 'joinchat', 'addstickers', 'proxy'].includes(parts[0].toLowerCase())) {
    const chatId = `@${parts[0]}`
    if (queryTopic) return { chatId, topicId: queryTopic }
    if (parts.length >= 3 && /^\d+$/.test(parts[1])) {
      return { chatId, topicId: Number(parts[1]) }
    }
    if (parts.length === 2 && /^\d+$/.test(parts[1])) {
      return {
        chatId,
        topicId: Number(parts[1]),
        note: 'Убедитесь, что это ID топика, а не номер сообщения в общей ветке.',
      }
    }
    return { chatId, topicId: null }
  }
  return null
}

function escapeTg(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeAttr(s: string): string {
  return escapeTg(s).replace(/"/g, '&quot;')
}

function decodeBasicEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
}

/**
 * Converts TipTap HTML into clean Telegram Bot API HTML (`parse_mode=HTML`).
 * Pure tokenizer (no DOM required) so it is safe and testable in both Node and browsers.
 */
export function htmlToTelegramHtml(html: string): string {
  if (!html) return ''
  // Strip script/style/iframe contents completely
  const cleaned = html
    .replace(/<(script|style|iframe)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')

  const tokenRe = /<(\/?)([a-zA-Z0-9]+)([^>]*)>|([^<]+)/g
  const openStack: string[] = []
  let out = ''
  let inPre = false
  let inLi = false

  const closeTag = (tag: string) => {
    const idx = openStack.lastIndexOf(tag)
    if (idx < 0) return
    while (openStack.length > idx) {
      const top = openStack.pop()!
      out += `</${top}>`
    }
  }
  const closeInlineAll = () => {
    while (openStack.length) out += `</${openStack.pop()!}>`
  }

  let m: RegExpExecArray | null
  while ((m = tokenRe.exec(cleaned)) !== null) {
    if (m[4] !== undefined) {
      const rawText = decodeBasicEntities(m[4])
      const text = inPre ? rawText : rawText.replace(/[ \t\r\n]+/g, ' ')
      if (!inPre && !text.trim() && (!out || out.endsWith('\n') || out.endsWith(' '))) continue
      out += escapeTg(text)
      continue
    }

    const isClosing = m[1] === '/'
    const tag = m[2].toLowerCase()
    const attrs = m[3] ?? ''

    if (!isClosing) {
      if (tag === 'br') { out += '\n'; continue }
      if (tag === 'hr') { closeInlineAll(); out += '\n──────────\n'; continue }
      if (/^h[1-6]$/.test(tag)) {
        closeInlineAll()
        if (out && !out.endsWith('\n\n')) out += out.endsWith('\n') ? '\n' : '\n\n'
        out += '<b>'
        openStack.push('b')
        continue
      }
      if (tag === 'p' || tag === 'div' || tag === 'section') {
        if (out && !out.endsWith('\n') && !out.endsWith('• ')) out += '\n'
        continue
      }
      if (tag === 'ul' || tag === 'ol') {
        if (out && !out.endsWith('\n')) out += '\n'
        continue
      }
      if (tag === 'li') {
        closeInlineAll()
        inLi = true
        if (out && !out.endsWith('\n')) out += '\n'
        out += '• '
        continue
      }
      if (tag === 'blockquote') {
        closeInlineAll()
        if (out && !out.endsWith('\n')) out += '\n'
        out += '<blockquote>'
        openStack.push('blockquote')
        continue
      }
      if (tag === 'pre') {
        closeInlineAll()
        if (out && !out.endsWith('\n')) out += '\n'
        out += '<pre>'
        openStack.push('pre')
        inPre = true
        continue
      }
      if (tag === 'strong' || tag === 'b') { if (!openStack.includes('b')) { out += '<b>'; openStack.push('b') } continue }
      if (tag === 'em' || tag === 'i') { if (!openStack.includes('i')) { out += '<i>'; openStack.push('i') } continue }
      if (tag === 'u') { if (!openStack.includes('u')) { out += '<u>'; openStack.push('u') } continue }
      if (tag === 's' || tag === 'del' || tag === 'strike') { if (!openStack.includes('s')) { out += '<s>'; openStack.push('s') } continue }
      if (tag === 'code' && !inPre) { if (!openStack.includes('code')) { out += '<code>'; openStack.push('code') } continue }
      if (tag === 'a') {
        const hm = attrs.match(/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i)
        const href = hm ? decodeBasicEntities(hm[1] ?? hm[2] ?? '').trim() : ''
        if (/^https?:\/\//i.test(href) && !openStack.includes('a')) {
          out += `<a href="${escapeAttr(href)}">`
          openStack.push('a')
        }
        continue
      }
    } else {
      if (/^h[1-6]$/.test(tag)) { closeTag('b'); out += '\n'; continue }
      if (tag === 'p' || tag === 'div' || tag === 'section') {
        if (out && !out.endsWith('\n')) out += '\n'
        if (tag === 'p' && !inLi && !out.endsWith('\n\n')) out += '\n'
        continue
      }
      if (tag === 'ul' || tag === 'ol') { inLi = false; if (out && !out.endsWith('\n\n')) out += '\n'; continue }
      if (tag === 'li') { closeInlineAll(); inLi = false; if (out && !out.endsWith('\n')) out += '\n'; continue }
      if (tag === 'blockquote') { closeTag('blockquote'); out += '\n'; continue }
      if (tag === 'pre') { closeTag('pre'); inPre = false; out += '\n'; continue }
      if (tag === 'strong' || tag === 'b') { closeTag('b'); continue }
      if (tag === 'em' || tag === 'i') { closeTag('i'); continue }
      if (tag === 'u') { closeTag('u'); continue }
      if (tag === 's' || tag === 'del' || tag === 'strike') { closeTag('s'); continue }
      if (tag === 'code' && !inPre) { closeTag('code'); continue }
      if (tag === 'a') { closeTag('a'); continue }
    }
  }
  closeInlineAll()
  return out
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function plainTextFromHtml(html: string): string {
  if (!html) return ''
  return decodeBasicEntities(
    html
      .replace(/<(script|style|iframe)[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<\/?(?:p|div|li|h[1-6]|br|blockquote|section|article|tr|td|th)[^>]*>/gi, ' ')
      .replace(/<[^>]+>/g, ''),
  ).replace(/\s+/g, ' ').trim()
}

/**
 * Returns true when `summary` is a custom lead/intro written by the author rather than an
 * automatic excerpt generated from the start of `html` (avoids duplicating the first paragraph).
 */
export function isDistinctNewsSummary(summary: string | null | undefined, html: string | null | undefined): boolean {
  const sum = (summary ?? '').replace(/\s+/g, ' ').trim()
  if (!sum) return false
  const plain = plainTextFromHtml(html ?? '')
  if (!plain) return true
  const core = sum.replace(/…$/, '').trim()
  if (!core) return false
  return !plain.toLowerCase().startsWith(core.toLowerCase())
}

export function formatNewsForTelegram(
  post: Pick<NewsPost, 'title' | 'summary' | 'html' | 'versions'>,
  siteUrl?: string,
): { fullHtml: string; shortCaptionHtml: string; continuationHtml: string } {
  const headerParts = [`<b>${escapeTg(post.title.trim())}</b>`]
  if (post.versions?.length) {
    const vText = post.versions.map((v) => `v${v.replace(/^v/i, '')}`).join(', ')
    headerParts.push(`<i>Версия: ${escapeTg(vText)}</i>`)
  }
  const header = headerParts.join('\n')
  const rawSummary = (post.summary ?? '').trim()
  const lead = isDistinctNewsSummary(rawSummary, post.html) ? escapeTg(rawSummary) : ''
  const body = htmlToTelegramHtml(post.html)
  const footer = siteUrl ? `<a href="${escapeAttr(siteUrl)}">Читать на сайте →</a>` : ''

  const fullHtml = [header, lead, body, footer].filter(Boolean).join('\n\n')
  const continuationHtml = [body, footer].filter(Boolean).join('\n\n')

  const shortBody = rawSummary ? `\n\n${escapeTg(rawSummary.slice(0, 600))}` : ''
  const shortCaptionHtml = `${header}${shortBody}`.slice(0, 1000)

  return { fullHtml, shortCaptionHtml, continuationHtml }
}

/** Splits a long Telegram HTML text safely along newline boundaries (<= maxLen chars per chunk). */
export function splitTelegramText(text: string, maxLen = 3900): string[] {
  if (text.length <= maxLen) return [text]
  const chunks: string[] = []
  let rest = text
  while (rest.length > maxLen) {
    let cut = rest.lastIndexOf('\n\n', maxLen)
    if (cut < maxLen * 0.4) cut = rest.lastIndexOf('\n', maxLen)
    if (cut < maxLen * 0.4) cut = maxLen
    chunks.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) chunks.push(rest)
  return chunks
}

export function validateTelegramConfig(cfg: TelegramNewsConfig): string | null {
  if (!cfg.botToken?.trim()) return 'Укажите токен Telegram-бота (от @BotFather).'
  const chat = cfg.chatId?.trim() ?? ''
  if (!chat) return 'Укажите ID супергруппы Telegram (например, -1001234567890 или @groupname).'
  if (!/^(-\d+|@[A-Za-z][A-Za-z0-9_]{3,31})$/.test(chat)) {
    return 'ID группы должен начинаться с «-100…» (для супергруппы) или «@username» (для публичной группы).'
  }
  if (typeof cfg.topicId !== 'number' || !Number.isInteger(cfg.topicId) || cfg.topicId <= 0) {
    return 'Укажите числовой ID конкретного топика группы (message_thread_id > 0).'
  }
  return null
}

/** Converts any browser image Blob (including WebP) to JPEG for maximum compatibility with Telegram sendPhoto. */
async function blobToJpeg(blob: Blob, maxSide = 1600): Promise<Blob> {
  if (blob.type === 'image/jpeg' && blob.size <= 4_000_000) return blob
  const bitmap = await createImageBitmap(blob)
  try {
    const k = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    const w = Math.max(1, Math.round(bitmap.width * k))
    const h = Math.max(1, Math.round(bitmap.height * k))
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, w, h)
    ctx.drawImage(bitmap, 0, 0, w, h)
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', 0.88))
  } finally {
    bitmap.close()
  }
}

function humanizeTelegramError(description: string): string {
  const d = description.trim()
  if (/chat not found/i.test(d)) {
    return 'Telegram: чат не найден (chat not found). Проверьте, что: 1) именно этот бот добавлен в нужную группу, 2) ID группы указан верно (для приватной супергруппы начинается с -100…), 3) используйте кнопку «Найти группу и топик» в настройках Telegram.'
  }
  if (/message thread not found/i.test(d)) {
    return 'Telegram: топик не найден (message thread not found). Проверьте ID топика (message_thread_id) и что в группе включены «Темы».'
  }
  if (/not enough rights|have no rights|need administrator|can't send/i.test(d)) {
    return `Telegram: у бота нет прав писать в этот топик (${d}). Выдайте боту права администратора (или право отправки сообщений) в группе.`
  }
  if (/bot was kicked|bot is not a member/i.test(d)) {
    return `Telegram: бот не состоит в этой группе (${d}). Добавьте бота в группу заново.`
  }
  if (/unauthorized/i.test(d)) {
    return 'Telegram: неверный токен бота (Unauthorized). Проверьте токен от @BotFather.'
  }
  if (/webhook is active/i.test(d)) {
    return 'Telegram: у этого бота активен webhook, поэтому getUpdates заблокирован. Используйте нового бота или сбросьте webhook (deleteWebhook).'
  }
  return `Telegram: ${d}`
}

function appendTopicId(fd: FormData, topicId: number | null) {
  // Telegram Bot API routes messages to the General topic (id=1) ONLY when message_thread_id is omitted;
  // passing message_thread_id=1 explicitly returns "Bad Request: message thread not found".
  if (topicId && topicId > 1) fd.append('message_thread_id', String(topicId))
}

export function cleanBotToken(token: string): string {
  return token.trim().replace(/^bot(?=\d+:)/i, '')
}

async function tgPost(token: string, method: string, body?: FormData | URLSearchParams): Promise<any> {
  const clean = cleanBotToken(token)
  // No custom headers -> browser sends CORS simple POST (no OPTIONS preflight, which api.telegram.org rejects with 501).
  // Never send an empty FormData: Telegram rejects 0-part multipart/form-data with a bare HTTP 400.
  const hasBody = body instanceof FormData ? ![...body.keys()].length ? false : true : Boolean(body)
  const url = `https://api.telegram.org/bot${encodeURIComponent(clean).replace(/%3A/gi, ':')}/${method}`
  const res = await fetch(url, hasBody ? { method: 'POST', body } : { method: 'POST' })
  const j = await res.json().catch(() => null)
  if (!res.ok || !j?.ok) {
    throw new Error(j?.description ? humanizeTelegramError(String(j.description)) : `Telegram HTTP ${res.status}`)
  }
  return j.result
}

export interface DiscoveredTelegramTopic {
  chatId: string
  chatTitle: string
  chatType: string
  isForum: boolean
  topicId: number | null
  topicName: string
  sampleText: string
  at: number
}

/** Extracts unique group + topic targets from raw Telegram `getUpdates` results (newest first). */
export function extractTelegramTopicsFromUpdates(updates: any[]): DiscoveredTelegramTopic[] {
  const byKey = new Map<string, DiscoveredTelegramTopic>()
  for (const u of updates ?? []) {
    const msg = u?.message ?? u?.edited_message ?? u?.channel_post
    const chat = msg?.chat ?? u?.my_chat_member?.chat
    if (!chat || (chat.type !== 'supergroup' && chat.type !== 'group')) continue

    const chatId = String(chat.id)
    const chatTitle = String(chat.title || chat.username || chatId)
    const isForum = Boolean(chat.is_forum || msg?.is_topic_message || typeof msg?.message_thread_id === 'number')
    const rawTid = typeof msg?.message_thread_id === 'number' && msg.message_thread_id > 0
      ? msg.message_thread_id
      : (isForum && msg ? 1 : null)
    const topicName = String(
      msg?.forum_topic_created?.name
      ?? msg?.reply_to_message?.forum_topic_created?.name
      ?? (rawTid === 1 ? 'General' : ''),
    ).trim()
    const sampleText = String(msg?.text ?? msg?.caption ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)
    const at = Number(msg?.date ?? u?.my_chat_member?.date ?? 0) * 1000

    const key = `${chatId}:${rawTid ?? 'none'}`
    const prev = byKey.get(key)
    if (!prev || at >= prev.at) {
      byKey.set(key, {
        chatId,
        chatTitle,
        chatType: String(chat.type),
        isForum: isForum || Boolean(prev?.isForum),
        topicId: rawTid,
        topicName: topicName || prev?.topicName || '',
        sampleText: sampleText || prev?.sampleText || '',
        at: Math.max(at, prev?.at ?? 0),
      })
    } else if (topicName && !prev.topicName) {
      prev.topicName = topicName
    }
  }
  return [...byKey.values()].sort((a, b) => Number(b.topicId !== null) - Number(a.topicId !== null) || b.at - a.at)
}

/** Calls Telegram `getMe` + `getUpdates` so the admin can verify the bot and pick a group & topic in 1 click. */
export async function discoverTelegramTopics(botToken: string): Promise<{
  botUsername: string
  botName: string
  topics: DiscoveredTelegramTopic[]
}> {
  if (!cleanBotToken(botToken)) throw new Error('Сначала вставьте токен бота от @BotFather.')
  const me = await tgPost(botToken, 'getMe')
  const params = new URLSearchParams({
    limit: '100',
    allowed_updates: JSON.stringify(['message', 'edited_message', 'my_chat_member']),
  })
  const updates = await tgPost(botToken, 'getUpdates', params)
  return {
    botUsername: String(me?.username ?? ''),
    botName: String(me?.first_name ?? ''),
    topics: extractTelegramTopicsFromUpdates(Array.isArray(updates) ? updates : []),
  }
}

/** Sends a short test message strictly into the configured group + topic. */
export async function testTelegramTopic(cfg: TelegramNewsConfig): Promise<{ messageId: number }> {
  const err = validateTelegramConfig(cfg)
  if (err) throw new Error(err)
  const fd = new FormData()
  fd.append('chat_id', cfg.chatId.trim())
  appendTopicId(fd, cfg.topicId)
  fd.append('parse_mode', 'HTML')
  fd.append('text', `✅ <b>Проверка связи</b>\nПубликация новостей с сайта настроена для топика <code>#${cfg.topicId}</code>${cfg.topicLabel ? ` (${escapeTg(cfg.topicLabel)})` : ''}.`)
  const r = await tgPost(cfg.botToken, 'sendMessage', fd)
  return { messageId: Number(r?.message_id) || 0 }
}

/** Publishes a news post strictly into the configured Telegram group topic (`chat_id` + `message_thread_id`). */
export async function sendNewsToTelegram(
  cfg: TelegramNewsConfig,
  post: Pick<NewsPost, 'title' | 'summary' | 'html' | 'versions'>,
  opts: { siteUrl?: string; coverBlob?: Blob | null } = {},
): Promise<{ messageId: number }> {
  const err = validateTelegramConfig(cfg)
  if (err) throw new Error(err)

  const { fullHtml, shortCaptionHtml, continuationHtml } = formatNewsForTelegram(post, cfg.includeSiteLink ? opts.siteUrl : undefined)
  let firstMsgId = 0
  let textToSend = fullHtml

  if (opts.coverBlob) {
    const jpeg = await blobToJpeg(opts.coverBlob).catch(() => opts.coverBlob!)
    if (fullHtml.length <= 1000) {
      const fd = new FormData()
      fd.append('chat_id', cfg.chatId.trim())
      appendTopicId(fd, cfg.topicId)
      fd.append('photo', jpeg, 'cover.jpg')
      fd.append('parse_mode', 'HTML')
      fd.append('caption', fullHtml)
      const r = await tgPost(cfg.botToken, 'sendPhoto', fd)
      return { messageId: Number(r?.message_id) || 0 }
    }
    // Photo with header + summary caption first, then remaining body + link in the exact same topic
    const pfd = new FormData()
    pfd.append('chat_id', cfg.chatId.trim())
    appendTopicId(pfd, cfg.topicId)
    pfd.append('photo', jpeg, 'cover.jpg')
    pfd.append('parse_mode', 'HTML')
    pfd.append('caption', shortCaptionHtml)
    const pr = await tgPost(cfg.botToken, 'sendPhoto', pfd)
    firstMsgId = Number(pr?.message_id) || 0
    textToSend = continuationHtml
  }

  // Send full/continuation message (split safely if > 3900 chars)
  if (!textToSend) return { messageId: firstMsgId }
  const chunks = splitTelegramText(textToSend, 3900)
  for (const chunk of chunks) {
    const fd = new FormData()
    fd.append('chat_id', cfg.chatId.trim())
    appendTopicId(fd, cfg.topicId)
    fd.append('parse_mode', 'HTML')
    fd.append('disable_web_page_preview', 'true')
    fd.append('text', chunk)
    const r = await tgPost(cfg.botToken, 'sendMessage', fd)
    if (!firstMsgId) firstMsgId = Number(r?.message_id) || 0
  }

  return { messageId: firstMsgId }
}
