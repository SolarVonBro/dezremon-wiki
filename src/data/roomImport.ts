// Pure import/export helpers for music rooms + Watch2Gether (w2g.tv) exporter script generator.
// Kept free of Firebase/DOM runtime dependencies so it can be unit-tested directly in Node.
import { parseYouTube } from '../components/rooms/youtube'
import type { LoopMode, RoomPlaylist, RoomTrack } from '../model/types'

export const ROOM_EXPORT_FORMAT = 'dezremon-room-export' as const
export const ROOM_EXPORT_VERSION = 1 as const

export interface RoomExportItem {
  videoId?: string
  url?: string
  title?: string
  duration?: number
  start?: number
  end?: number
  rate?: number
  thumb?: string
}

export interface RoomExportPlaylist {
  name: string
  items: RoomExportItem[]
}

export interface RoomExportLayer {
  name: string
  volume?: number
  loop?: LoopMode
  shuffle?: boolean
  items: RoomExportItem[]
}

export interface RoomExportData {
  format: typeof ROOM_EXPORT_FORMAT
  version: typeof ROOM_EXPORT_VERSION
  source?: 'dezremon' | 'w2g' | 'other'
  exportedAt: string
  roomName?: string
  playlists: RoomExportPlaylist[]
  layers?: RoomExportLayer[]
}

export interface ParsedImportItem {
  videoId: string
  title: string
  duration: number
  start?: number
  end?: number
  rate?: number
}

export interface ParsedSkippedItem {
  playlist: string
  title: string
  url: string
  reason: string
}

export interface ParsedImportPlaylist {
  name: string
  items: ParsedImportItem[]
  skipped: ParsedSkippedItem[]
}

export interface ParsedImportLayer {
  name: string
  volume: number
  loop: LoopMode
  shuffle: boolean
  items: ParsedImportItem[]
  skipped: ParsedSkippedItem[]
}

export interface ParsedRoomImport {
  source: string
  roomName: string
  playlists: ParsedImportPlaylist[]
  layers: ParsedImportLayer[]
  totalItems: number
  totalSkipped: number
}

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/
const YT_THUMB_RE = /(?:i\d?\.ytimg\.com|img\.youtube\.com)\/vi(?:_webp)?\/([A-Za-z0-9_-]{11})\//i
const URL_IN_TEXT_RE = /https?:\/\/[^\s"'<>()]+/gi

/** Checks whether a string looks like a bare URL rather than a human-readable track title. */
export function isUrlLikeTitle(s: string): boolean {
  const t = s.trim()
  if (!t) return true
  return /^https?:\/\/\S+$/i.test(t) || /^(?:www\.)?(?:youtube\.com|youtu\.be|music\.youtube\.com)\/\S+$/i.test(t)
}

/** Extracts a YouTube 11-char videoId from a videoId, URL, or YouTube thumbnail URL. */
export function extractYouTubeVideoId(candidate?: unknown, thumb?: unknown): string | null {
  if (typeof candidate === 'string') {
    const trimmed = candidate.trim()
    if (trimmed) {
      if (YT_ID_RE.test(trimmed)) return trimmed
      const parsed = parseYouTube(trimmed)
      if (parsed?.videoId) return parsed.videoId
    }
  }
  if (typeof thumb === 'string') {
    const m = thumb.match(YT_THUMB_RE)
    if (m?.[1]) return m[1]
  }
  return null
}

/** Parses seconds from a number or string like "90", "1:30", "01:02:03". */
export function parseSeconds(v: unknown): number | undefined {
  if (typeof v === 'number') {
    return Number.isFinite(v) && v !== 0 ? Math.trunc(v) : undefined
  }
  if (typeof v === 'string') {
    const s = v.trim()
    if (!s) return undefined
    if (/^-?\d+(?:\.\d+)?$/.test(s)) {
      const n = Math.trunc(Number(s))
      return n !== 0 ? n : undefined
    }
    if (/^\d{1,2}(?::\d{1,2}){1,2}$/.test(s)) {
      const parts = s.split(':').map((x) => parseInt(x, 10))
      let sec = 0
      for (const p of parts) sec = sec * 60 + p
      return sec > 0 ? sec : undefined
    }
  }
  return undefined
}

function sanitizeRate(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  if (!Number.isFinite(n) || n < 0.25 || n > 2 || Math.abs(n - 1) < 0.001) return undefined
  return Math.round(n * 100) / 100
}

function sanitizeLoop(v: unknown): LoopMode {
  return v === 'off' || v === 'one' || v === 'all' ? v : 'one'
}

function sanitizeVolume(v: unknown, fallback = 60): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : fallback
}

function cleanPlaylistName(name: unknown, fallback: string): string {
  const s = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : ''
  // Strip W2G queue marker suffix if copied from DOM option text
  const cleaned = s.replace(/\s*\[>>\]\s*$/, '').trim()
  return cleaned.slice(0, 100) || fallback
}

function parseRawItem(
  raw: unknown,
  playlistName: string,
): { item?: ParsedImportItem; skipped?: ParsedSkippedItem } {
  if (typeof raw === 'string') {
    const s = raw.trim()
    if (!s) return {}
    const videoId = extractYouTubeVideoId(s)
    if (videoId) return { item: { videoId, title: '', duration: 0 } }
    if (/^https?:\/\//i.test(s)) {
      return { skipped: { playlist: playlistName, title: '', url: s, reason: 'Поддерживается только YouTube' } }
    }
    return {}
  }

  if (!raw || typeof raw !== 'object') return {}
  const obj = raw as Record<string, unknown>

  const urlStr = [obj.url, obj.link, obj.href, obj.src, obj.videoUrl]
    .find((x): x is string => typeof x === 'string' && x.trim().length > 0)?.trim() ?? ''
  const idStr = [obj.videoId, obj.video_id, obj.ytId, obj.youtubeId]
    .find((x): x is string => typeof x === 'string' && x.trim().length > 0)?.trim() ?? ''
  const thumbStr = [obj.thumb, obj.thumbnail, obj.image]
    .find((x): x is string => typeof x === 'string' && x.trim().length > 0)?.trim() ?? ''

  // Note: W2G items have an internal numeric/string `id` (database item id), NOT a YouTube id,
  // so only check `obj.id` if it matches a strict 11-char YT id and there is no url.
  const fallbackId = !urlStr && typeof obj.id === 'string' && YT_ID_RE.test(obj.id.trim()) ? obj.id.trim() : ''

  const videoId = extractYouTubeVideoId(idStr || urlStr || fallbackId, thumbStr)
  const rawTitle = [obj.title, obj.name, obj.label]
    .find((x): x is string => typeof x === 'string' && x.trim().length > 0)?.trim() ?? ''

  if (!videoId) {
    if (urlStr || rawTitle) {
      return {
        skipped: {
          playlist: playlistName,
          title: rawTitle,
          url: urlStr || '(нет ссылки)',
          reason: urlStr ? 'Поддерживается только YouTube' : 'Не найдена ссылка YouTube',
        },
      }
    }
    return {}
  }

  const title = isUrlLikeTitle(rawTitle) ? '' : rawTitle.slice(0, 200)
  const rawDur = parseSeconds(obj.duration ?? obj.length ?? obj.dur)
  const duration = rawDur && rawDur > 0 ? rawDur : 0
  const rawStart = parseSeconds(obj.start ?? obj.startTime ?? obj.item_start ?? obj.offset)
  const start = rawStart && rawStart > 0 ? rawStart : undefined
  const end = parseSeconds(obj.end ?? obj.endTime)
  const rate = sanitizeRate(obj.rate ?? obj.speed ?? obj.playbackRate)

  const item: ParsedImportItem = { videoId, title, duration }
  if (start !== undefined) item.start = start
  if (end !== undefined) item.end = end
  if (rate !== undefined) item.rate = rate
  return { item }
}

function parseRawItemList(rawList: unknown[], playlistName: string): { items: ParsedImportItem[]; skipped: ParsedSkippedItem[] } {
  const items: ParsedImportItem[] = []
  const skipped: ParsedSkippedItem[] = []
  for (const raw of rawList) {
    const res = parseRawItem(raw, playlistName)
    if (res.item) items.push(res.item)
    else if (res.skipped) skipped.push(res.skipped)
  }
  return { items, skipped }
}

function looksLikeItemArray(arr: unknown[]): boolean {
  if (!arr.length) return false
  return arr.some((x) => {
    if (typeof x === 'string') return true
    if (!x || typeof x !== 'object') return false
    const o = x as Record<string, unknown>
    return typeof o.url === 'string' || typeof o.videoId === 'string' || typeof o.video_id === 'string' || typeof o.link === 'string' || typeof o.href === 'string'
  })
}

function extractPlaylistArrayItems(obj: Record<string, unknown>): unknown[] | null {
  for (const key of ['items', 'tracks', 'videos', 'playlist_items', 'entries', 'songs', 'list']) {
    if (Array.isArray(obj[key])) return obj[key] as unknown[]
  }
  return null
}

function parseJsonImport(parsed: unknown, fallbackName: string): ParsedRoomImport {
  let source = 'JSON'
  let roomName = ''
  const playlists: ParsedImportPlaylist[] = []
  const layers: ParsedImportLayer[] = []

  const addPl = (name: unknown, rawItems: unknown[], idx: number) => {
    const cleanName = cleanPlaylistName(name, `Плейлист ${idx + 1}`)
    const { items, skipped } = parseRawItemList(rawItems, cleanName)
    playlists.push({ name: cleanName, items, skipped })
  }

  if (Array.isArray(parsed)) {
    if (looksLikeItemArray(parsed)) {
      addPl(fallbackName, parsed, 0)
    } else {
      parsed.forEach((entry, idx) => {
        if (!entry || typeof entry !== 'object') return
        const o = entry as Record<string, unknown>
        const rawItems = extractPlaylistArrayItems(o)
        if (rawItems) addPl(o.name ?? o.title ?? o.label, rawItems, idx)
      })
    }
  } else if (parsed && typeof parsed === 'object') {
    const root = parsed as Record<string, unknown>
    if (root.format === ROOM_EXPORT_FORMAT) {
      source = root.source === 'w2g' ? 'Watch2Gether' : (root.source === 'dezremon' || root.source === 'delve') ? 'Delve' : 'JSON'
    } else if (root.source === 'w2g' || root.source === 'watch2gether') {
      source = 'Watch2Gether'
    }
    if (typeof root.roomName === 'string') roomName = root.roomName.trim().slice(0, 80)
    else if (typeof root.room_name === 'string') roomName = root.room_name.trim().slice(0, 80)
    else if (typeof root.persistent_name === 'string') roomName = root.persistent_name.trim().slice(0, 80)

    // Case 1: { playlists: [...] } or { lists: [...] }
    const plContainer = root.playlists ?? root.lists
    if (Array.isArray(plContainer)) {
      plContainer.forEach((entry, idx) => {
        if (!entry || typeof entry !== 'object') return
        const o = entry as Record<string, unknown>
        const rawItems = extractPlaylistArrayItems(o) ?? []
        addPl(o.name ?? o.title ?? o.label, rawItems, idx)
      })
    } else if (plContainer && typeof plContainer === 'object') {
      // Case 2: dictionary { "Боевка": [...], "Таверна": [...] } (e.g. Watch2Gether Helper backup)
      let idx = 0
      for (const [k, v] of Object.entries(plContainer as Record<string, unknown>)) {
        if (Array.isArray(v)) addPl(k, v, idx++)
        else if (v && typeof v === 'object') {
          const rawItems = extractPlaylistArrayItems(v as Record<string, unknown>)
          if (rawItems) addPl((v as Record<string, unknown>).name ?? (v as Record<string, unknown>).title ?? k, rawItems, idx++)
        }
      }
    } else {
      // Case 3: single playlist object { name, items: [...] }
      const single = extractPlaylistArrayItems(root)
      if (single) {
        addPl(root.name ?? root.title ?? fallbackName, single, 0)
      } else {
        // Case 4: top-level dictionary of playlistName -> items[]
        let idx = 0
        for (const [k, v] of Object.entries(root)) {
          if (Array.isArray(v) && looksLikeItemArray(v)) addPl(k, v, idx++)
        }
      }
    }

    // Extra layers (from Dezremon Wiki room export)
    if (Array.isArray(root.layers)) {
      root.layers.forEach((entry, idx) => {
        if (!entry || typeof entry !== 'object') return
        const o = entry as Record<string, unknown>
        const name = cleanPlaylistName(o.name ?? o.title, `Дорожка ${idx + 1}`)
        const rawItems = extractPlaylistArrayItems(o) ?? []
        const { items, skipped } = parseRawItemList(rawItems, `Дорожка «${name}»`)
        layers.push({
          name,
          volume: sanitizeVolume(o.volume, 60),
          loop: sanitizeLoop(o.loop),
          shuffle: Boolean(o.shuffle),
          items,
          skipped,
        })
      })
    }
  }

  return finalizeParsed(source, roomName, playlists, layers)
}

function parseM3uImport(text: string, fallbackName: string): ParsedRoomImport {
  let plName = fallbackName
  let pendingTitle = ''
  let pendingDur = 0
  const items: ParsedImportItem[] = []
  const skipped: ParsedSkippedItem[] = []

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    if (line.startsWith('#PLAYLIST:')) {
      plName = cleanPlaylistName(line.slice(10), fallbackName)
      continue
    }
    if (line.startsWith('#EXTINF:')) {
      const m = line.match(/^#EXTINF:\s*(-?\d+(?:\.\d+)?)\s*,(.*)$/)
      if (m) {
        const d = Math.trunc(Number(m[1]))
        pendingDur = d > 0 ? d : 0
        pendingTitle = m[2].trim()
      }
      continue
    }
    if (line.startsWith('#')) continue
    const videoId = extractYouTubeVideoId(line)
    if (videoId) {
      items.push({ videoId, title: isUrlLikeTitle(pendingTitle) ? '' : pendingTitle.slice(0, 200), duration: pendingDur })
    } else if (/^https?:\/\//i.test(line)) {
      skipped.push({ playlist: plName, title: pendingTitle, url: line, reason: 'Поддерживается только YouTube' })
    }
    pendingTitle = ''
    pendingDur = 0
  }

  return finalizeParsed('M3U', '', [{ name: plName, items, skipped }], [])
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function parseHtmlImport(text: string, fallbackName: string): ParsedRoomImport {
  const titleMatch = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  const docTitle = titleMatch ? decodeHtmlEntities(titleMatch[1]) : ''
  const playlists: ParsedImportPlaylist[] = []
  let current: ParsedImportPlaylist = { name: cleanPlaylistName(docTitle, fallbackName), items: [], skipped: [] }

  // Walk headings (h1-h3) and anchors (<a href="...">...</a>) in document order
  const tokenRe = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>|<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
  let m: RegExpExecArray | null
  while ((m = tokenRe.exec(text)) !== null) {
    if (m[1] !== undefined) {
      const heading = decodeHtmlEntities(m[1])
      if (heading) {
        if (current.items.length || current.skipped.length) {
          playlists.push(current)
          current = { name: cleanPlaylistName(heading, fallbackName), items: [], skipped: [] }
        } else {
          current.name = cleanPlaylistName(heading, fallbackName)
        }
      }
    } else if (m[2] !== undefined) {
      const href = decodeHtmlEntities(m[2])
      const label = decodeHtmlEntities(m[3] ?? '')
      const videoId = extractYouTubeVideoId(href)
      if (videoId) {
        current.items.push({ videoId, title: isUrlLikeTitle(label) ? '' : label.slice(0, 200), duration: 0 })
      } else if (/^https?:\/\//i.test(href) && !/w2g\.tv|watch2gether\.com/i.test(href)) {
        current.skipped.push({ playlist: current.name, title: label, url: href, reason: 'Поддерживается только YouTube' })
      }
    }
  }
  if (current.items.length || current.skipped.length) playlists.push(current)
  return finalizeParsed('HTML', docTitle.slice(0, 80), playlists, [])
}

function parsePlainTextImport(text: string, fallbackName: string): ParsedRoomImport {
  const playlists: ParsedImportPlaylist[] = []
  let current: ParsedImportPlaylist = { name: fallbackName, items: [], skipped: [] }

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue

    // Section heading: "## Боевка", "# Таверна", or "[Таверна]"
    const headMatch = line.match(/^#{1,3}\s+(.+)$/) || line.match(/^\[([^\]]{1,80})\]$/)
    if (headMatch && !URL_IN_TEXT_RE.test(headMatch[1])) {
      const name = cleanPlaylistName(headMatch[1], fallbackName)
      if (current.items.length || current.skipped.length) {
        playlists.push(current)
        current = { name, items: [], skipped: [] }
      } else {
        current.name = name
      }
      continue
    }

    URL_IN_TEXT_RE.lastIndex = 0
    const urls = line.match(URL_IN_TEXT_RE)
    if (urls?.length) {
      for (const u of urls) {
        const cleanUrl = u.replace(/[),.;]+$/, '')
        const videoId = extractYouTubeVideoId(cleanUrl)
        // Extract optional title around URL (e.g. "Title | https://..." or "https://... | Title")
        let rest = line.replace(u, '').replace(/^[\s\-–—|:•*\d.)]+|[\s\-–—|]+$/g, '').trim()
        if (urls.length > 1) rest = ''
        if (videoId) {
          current.items.push({ videoId, title: isUrlLikeTitle(rest) ? '' : rest.slice(0, 200), duration: 0 })
        } else {
          current.skipped.push({ playlist: current.name, title: rest, url: cleanUrl, reason: 'Поддерживается только YouTube' })
        }
      }
    } else if (YT_ID_RE.test(line)) {
      current.items.push({ videoId: line, title: '', duration: 0 })
    }
  }

  if (current.items.length || current.skipped.length) playlists.push(current)
  return finalizeParsed('Список ссылок', '', playlists, [])
}

function finalizeParsed(
  source: string,
  roomName: string,
  playlists: ParsedImportPlaylist[],
  layers: ParsedImportLayer[],
): ParsedRoomImport {
  const totalItems = playlists.reduce((s, p) => s + p.items.length, 0) + layers.reduce((s, l) => s + l.items.length, 0)
  const totalSkipped = playlists.reduce((s, p) => s + p.skipped.length, 0) + layers.reduce((s, l) => s + l.skipped.length, 0)
  return { source, roomName, playlists, layers, totalItems, totalSkipped }
}

/**
 * Parses room/playlist import text in any supported format:
 * - dezremon-room-export JSON (from our W2G exporter or Dezremon Wiki room export)
 * - Watch2Gether Helper / generic JSON (object map, playlist array, or raw playlist_items array)
 * - M3U / M3U8 playlist files
 * - HTML bookmark/playlist pages
 * - Plain text list of YouTube URLs (optionally grouped with `## Playlist Name` headings)
 */
export function parseRoomImport(raw: string, fallbackPlaylistName = 'Импортированный'): ParsedRoomImport {
  const text = raw.replace(/^\uFEFF/, '').trim()
  if (!text) return finalizeParsed('', '', [], [])

  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text)
      return parseJsonImport(parsed, fallbackPlaylistName)
    } catch {
      // Fall through to text/HTML parsing if malformed JSON
    }
  }

  if (/^#EXTM3U\b/i.test(text) || /^#EXTINF:/m.test(text)) {
    return parseM3uImport(text, fallbackPlaylistName)
  }

  if (/<a\b[^>]*href=/i.test(text)) {
    return parseHtmlImport(text, fallbackPlaylistName)
  }

  return parsePlainTextImport(text, fallbackPlaylistName)
}

/** Builds a portable JSON export for a room (all playlists + extra layers) or a single playlist. */
export function buildRoomExport(
  roomName: string,
  playlists: RoomPlaylist[],
  tracks: RoomTrack[] = [],
): RoomExportData {
  const mapItems = (list: RoomPlaylist['items']): RoomExportItem[] =>
    list.map((it) => {
      const out: RoomExportItem = {
        videoId: it.videoId,
        url: `https://www.youtube.com/watch?v=${it.videoId}`,
        title: it.title,
      }
      if (it.duration > 0) out.duration = it.duration
      if (it.start && it.start > 0) out.start = it.start
      if (typeof it.end === 'number' && it.end !== 0) out.end = it.end
      if (typeof it.rate === 'number' && it.rate !== 1) out.rate = it.rate
      return out
    })

  const layerTracks = tracks.filter((t) => t.kind !== 'main')
  const layers: RoomExportLayer[] = layerTracks.map((t) => ({
    name: t.name,
    volume: t.volume,
    loop: t.loop,
    shuffle: t.shuffle,
    items: mapItems(t.queue),
  }))

  return {
    format: ROOM_EXPORT_FORMAT,
    version: ROOM_EXPORT_VERSION,
    source: 'dezremon',
    exportedAt: new Date().toISOString(),
    roomName,
    playlists: playlists.map((p) => ({ name: p.name, items: mapItems(p.items) })),
    ...(layers.length ? { layers } : {}),
  }
}

/** Splits an array of items into chunks that each fit safely under Firestore's 1 MiB document limit. */
export function chunkItemsForFirestore<T>(items: T[], maxBytes = 820_000): T[][] {
  if (!items.length) return [[]]
  const enc = new TextEncoder()
  const totalBytes = enc.encode(JSON.stringify(items)).length
  if (totalBytes <= maxBytes) return [items]

  const chunks: T[][] = []
  let cur: T[] = []
  let curBytes = 2
  for (const it of items) {
    const b = enc.encode(JSON.stringify(it)).length + 1
    if (cur.length && curBytes + b > maxBytes) {
      chunks.push(cur)
      cur = []
      curBytes = 2
    }
    cur.push(it)
    curBytes += b
  }
  if (cur.length) chunks.push(cur)
  return chunks
}

export type DedupeScope = 'playlist' | 'room' | 'none'

/** Case-insensitive normalized playlist/layer name for safe merge matching. */
export function normalizeRoomListName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru')
}

/**
 * Pure append-only merge filter: returns only incoming items that should be appended to `existingItems`.
 * Never modifies, reorders, or removes any existing item.
 */
export function filterNewImportItems<T extends { videoId: string }>(
  incoming: T[],
  existingVideoIds: ReadonlySet<string>,
  dedupe: boolean,
): { toAdd: T[]; skippedDupes: number } {
  if (!dedupe) return { toAdd: [...incoming], skippedDupes: 0 }
  const seen = new Set(existingVideoIds)
  const toAdd: T[] = []
  let skippedDupes = 0
  for (const it of incoming) {
    if (seen.has(it.videoId)) {
      skippedDupes++
      continue
    }
    seen.add(it.videoId)
    toAdd.push(it)
  }
  return { toAdd, skippedDupes }
}

export interface PlaylistPreviewStats {
  name: string
  existsInRoom: boolean
  willMerge: boolean
  totalIncoming: number
  newCount: number
  duplicateCount: number
  otherPlaylistDupes: number
}

/** Computes exact per-playlist preview counts (new vs duplicates) before touching Firestore. */
export function computeImportPreview(
  incomingPlaylists: ParsedImportPlaylist[],
  existingPlaylists: Array<Pick<RoomPlaylist, 'id' | 'name' | 'items'>>,
  opts: { mergeByName: boolean; dedupeScope: DedupeScope; defaultPlaylistId?: string },
): {
  rows: PlaylistPreviewStats[]
  totalNew: number
  totalDuplicates: number
  crossPlaylistDuplicates: number
} {
  const defaultId = opts.defaultPlaylistId ?? 'main'
  const onlyEmptyDefault =
    existingPlaylists.length === 1
    && existingPlaylists[0].id === defaultId
    && existingPlaylists[0].items.length === 0

  const existingByName = new Map<string, Set<string>>()
  const roomVideoIds = new Set<string>()
  if (!onlyEmptyDefault) {
    for (const p of existingPlaylists) {
      const k = normalizeRoomListName(p.name)
      let set = existingByName.get(k)
      if (!set) { set = new Set<string>(); existingByName.set(k, set) }
      for (const it of p.items) {
        set.add(it.videoId)
        roomVideoIds.add(it.videoId)
      }
    }
  }

  // Track videoIds added by earlier playlists in the same import batch (for room-wide or same-name merges)
  const batchRoomIds = new Set(roomVideoIds)
  const batchByName = new Map<string, Set<string>>()
  for (const [k, s] of existingByName) batchByName.set(k, new Set(s))

  const rows: PlaylistPreviewStats[] = []
  let totalNew = 0
  let totalDuplicates = 0
  let crossPlaylistDuplicates = 0

  for (const pl of incomingPlaylists) {
    const k = normalizeRoomListName(pl.name)
    const existsInRoom = existingByName.has(k)
    const willMerge = opts.mergeByName && existsInRoom
    const targetExistingIds = opts.mergeByName ? (batchByName.get(k) ?? new Set<string>()) : new Set<string>()

    let baseSet: Set<string>
    if (opts.dedupeScope === 'room') baseSet = batchRoomIds
    else if (opts.dedupeScope === 'playlist') baseSet = targetExistingIds
    else baseSet = new Set<string>()

    const { toAdd, skippedDupes } = filterNewImportItems(pl.items, baseSet, opts.dedupeScope !== 'none')

    // Count how many of the kept items already exist in OTHER playlists of the room (useful hint in UI)
    let otherPlaylistDupes = 0
    if (opts.dedupeScope === 'playlist' && roomVideoIds.size) {
      const seenOther = new Set<string>()
      for (const it of toAdd) {
        if (roomVideoIds.has(it.videoId) && !targetExistingIds.has(it.videoId) && !seenOther.has(it.videoId)) {
          seenOther.add(it.videoId)
          otherPlaylistDupes++
        }
      }
    }

    // Update running batch sets for subsequent playlists
    let nameSet = batchByName.get(k)
    if (!nameSet) { nameSet = new Set<string>(); batchByName.set(k, nameSet) }
    for (const it of toAdd) {
      batchRoomIds.add(it.videoId)
      if (opts.mergeByName) nameSet.add(it.videoId)
    }

    rows.push({
      name: pl.name,
      existsInRoom,
      willMerge,
      totalIncoming: pl.items.length,
      newCount: toAdd.length,
      duplicateCount: skippedDupes,
      otherPlaylistDupes,
    })
    totalNew += toAdd.length
    totalDuplicates += skippedDupes
    crossPlaylistDuplicates += otherPlaylistDupes
  }

  return { rows, totalNew, totalDuplicates, crossPlaylistDuplicates }
}

/**
 * Self-contained browser script to run on an open Watch2Gether (w2g.tv) room tab.
 * Uses the user's existing W2G browser session (credentials: 'include') to read:
 *   1. Room streamkey & name (from Performance entries, DOM, or /join_room)
 *   2. All playlists in the room (from /rooms/{streamkey}/sync_state + DOM <select> fallback)
 *   3. Every playlist's items (from /streams/{streamkey}/playlists/{key}/playlist_items)
 * Downloads a `dezremon-room-export` JSON file and also copies it to the clipboard.
 *
 * NOTE: Written without single-line `//` comments so it can be safely flattened into a bookmarklet URI.
 */
export const W2G_EXPORT_SCRIPT = `(async function(){
  if(!/(^|\\.)(w2g\\.tv|watch2gether\\.com)$/i.test(location.hostname)){
    alert('Откройте сначала вкладку с комнатой на w2g.tv и запустите этот скрипт там.');
    return;
  }
  var API='https://w2g-api.w2g.tv';
  var oldBox=document.getElementById('dw-w2g-export-box');
  if(oldBox)oldBox.remove();
  var box=document.createElement('div');
  box.id='dw-w2g-export-box';
  box.style.cssText='position:fixed;top:16px;right:16px;z-index:2147483647;max-width:360px;background:#1c1915;color:#ebe3d3;border:1px solid #d4ad4a;border-radius:10px;padding:12px 14px;font:13.5px/1.45 system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.55)';
  var msg=document.createElement('div');
  var closeBtn=document.createElement('button');
  closeBtn.textContent='Закрыть';
  closeBtn.style.cssText='margin-top:8px;padding:4px 10px;border-radius:6px;border:1px solid #4d4437;background:#2e2922;color:#ebe3d3;cursor:pointer;font-size:12px;display:none';
  closeBtn.onclick=function(){box.remove();};
  box.appendChild(msg);
  box.appendChild(closeBtn);
  document.body.appendChild(box);
  function status(t,done){msg.textContent=t;if(done)closeBtn.style.display='inline-block';}
  function getJson(u){
    return fetch(u,{credentials:'include',cache:'no-cache'}).then(function(r){
      if(!r.ok)throw new Error('HTTP '+r.status);
      return r.json();
    });
  }
  function postJson(u,body){
    return fetch(u,{method:'POST',credentials:'include',headers:{'Accept':'application/json','Content-Type':'application/json'},body:JSON.stringify(body||{})}).then(function(r){
      if(!r.ok)throw new Error('HTTP '+r.status);
      return r.json();
    });
  }
  function readDomPlaylists(){
    var out=[];
    var sel=document.querySelector('.w2g-playlists select.w2g-select, .w2g-playlists select');
    if(sel){
      var opts=sel.querySelectorAll('option');
      for(var i=0;i<opts.length;i++){
        var k=(opts[i].value||'').trim();
        var t=(opts[i].textContent||'').replace(/\\s*\\[>>\\]\\s*$/,'').trim();
        if(k&&k!=='Title')out.push({key:k,title:t||('Плейлист '+(out.length+1))});
      }
    }
    return out;
  }
  function readDomRoomName(){
    var els=document.querySelectorAll('[data-w2g*="room_name"],[data-w2g*="persistent_name"]');
    for(var i=0;i<els.length;i++){
      var t=(els[i].textContent||'').trim();
      if(t&&t!=='Temporary Room')return t;
    }
    return '';
  }
  try{
    status('Определяю комнату Watch2Gether…');
    var streamkey='';
    var bbakey='';
    var roomName=readDomRoomName();
    try{
      var entries=performance.getEntriesByType('resource')||[];
      for(var i=entries.length-1;i>=0;i--){
        var n=entries[i].name||'';
        var m1=n.match(/w2g-api\\.w2g\\.tv\\/rooms\\/([^/?#]+)\\/sync_state(?:\\?([^#]*))?/i);
        if(m1){
          streamkey=m1[1];
          if(m1[2]){var q=new URLSearchParams(m1[2]);if(q.get('bbakey'))bbakey=q.get('bbakey');}
          break;
        }
        var m2=n.match(/w2g-api\\.w2g\\.tv\\/(?:streams|rooms)\\/([^/?#]+)\\/playlists\\//i);
        if(m2&&!streamkey)streamkey=m2[1];
      }
    }catch(e){}
    if(!streamkey){
      var sp=new URLSearchParams(location.search);
      var ak=sp.get('access_key');
      var pathM=location.pathname.match(/\\/rooms\\/([^/?#]+)/i);
      var rawR=sp.get('room_id')||sp.get('r')||(pathM?pathM[1]:'');
      var roomParam=rawR?rawR.split('-').pop():'default';
      var joinBody=ak?{access_key:ak}:{};
      var joined=await postJson(API+'/rooms/'+encodeURIComponent(roomParam)+'/join_room',joinBody);
      if(joined&&joined.streamkey){
        streamkey=joined.streamkey;
        if(joined.bbakey)bbakey=joined.bbakey;
        if(joined.persistent_name&&!roomName)roomName=joined.persistent_name;
      }
    }
    if(!streamkey)throw new Error('Не удалось найти ID комнаты (streamkey). Убедитесь, что комната полностью загрузилась.');
    status('Читаю список плейлистов…');
    var lists=[];
    var seenKeys={};
    function pushList(key,title){
      if(!key||seenKeys[key])return;
      seenKeys[key]=1;
      lists.push({key:String(key),title:String(title||'').trim()||('Плейлист '+(lists.length+1))});
    }
    try{
      var syncUrl=API+'/rooms/'+encodeURIComponent(streamkey)+'/sync_state'+(bbakey?'?bbakey='+encodeURIComponent(bbakey):'');
      var sync=await getJson(syncUrl);
      var st=sync&&Array.isArray(sync.state)?sync.state:[];
      for(var s=0;s<st.length;s++){
        if(st[s][0]==='playlists'){
          var rawPl=st[s][1];
          var arr=Array.isArray(rawPl)?rawPl:[rawPl];
          for(var a=0;a<arr.length;a++){
            var plObj=arr[a]&&arr[a].payload;
            if(plObj&&Array.isArray(plObj.lists)){
              for(var p=0;p<plObj.lists.length;p++){
                var pl=plObj.lists[p];
                if(pl&&pl.key)pushList(pl.key,pl.title);
              }
            }
          }
        }
      }
    }catch(e){}
    var domLists=readDomPlaylists();
    for(var d=0;d<domLists.length;d++)pushList(domLists[d].key,domLists[d].title);
    var outPlaylists=[];
    var totalTracks=0;
    if(lists.length){
      for(var idx=0;idx<lists.length;idx++){
        var cur=lists[idx];
        status('Выгружаю плейлист '+(idx+1)+' / '+lists.length+': '+cur.title+'…');
        var rawItems=[];
        try{
          var res=await getJson(API+'/streams/'+encodeURIComponent(streamkey)+'/playlists/'+encodeURIComponent(cur.key)+'/playlist_items');
          if(Array.isArray(res))rawItems=res;
        }catch(e){}
        var mapped=[];
        for(var j=0;j<rawItems.length;j++){
          var it=rawItems[j];
          if(!it)continue;
          var rec={url:it.url||'',title:it.title||''};
          if(it.thumb)rec.thumb=it.thumb;
          if(typeof it.start==='number'&&it.start>0)rec.start=it.start;
          mapped.push(rec);
        }
        totalTracks+=mapped.length;
        outPlaylists.push({name:cur.title,items:mapped});
        if(idx<lists.length-1)await new Promise(function(r){setTimeout(r,80);});
      }
    }else{
      var domAnchors=document.querySelectorAll('.w2g-playlists a[href]');
      var fallbackItems=[];
      for(var k=0;k<domAnchors.length;k++){
        var href=domAnchors[k].getAttribute('href')||'';
        if(/^https?:\\/\\//i.test(href)){
          fallbackItems.push({url:href,title:(domAnchors[k].textContent||'').trim()});
        }
      }
      totalTracks=fallbackItems.length;
      if(fallbackItems.length)outPlaylists.push({name:'Основной',items:fallbackItems});
    }
    if(!outPlaylists.length)throw new Error('Плейлисты не найдены. Откройте вкладку Playlists в комнате и попробуйте снова.');
    var payload={
      format:'dezremon-room-export',
      version:1,
      source:'w2g',
      exportedAt:new Date().toISOString(),
      roomName:roomName||undefined,
      playlists:outPlaylists
    };
    var json=JSON.stringify(payload,null,2);
    var safeName=(roomName||'w2g-room').replace(/[\\\\/:*?"<>|]+/g,'_').trim()||'w2g-room';
    var blob=new Blob([json],{type:'application/json'});
    var url=URL.createObjectURL(blob);
    var link=document.createElement('a');
    link.href=url;
    link.download=safeName+'-w2g.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function(){URL.revokeObjectURL(url);},10000);
    var copied=false;
    try{await navigator.clipboard.writeText(json);copied=true;}catch(e){}
    status('Готово! Выгружено плейлистов: '+outPlaylists.length+', треков: '+totalTracks+'. Файл «'+safeName+'-w2g.json» скачан'+(copied?' и скопирован в буфер обмена':'')+'.',true);
  }catch(err){
    status('Ошибка выгрузки: '+(err&&err.message?err.message:String(err)),true);
  }
})();`

/** One-line `javascript:...` URL for dragging onto the browser's bookmarks bar. */
export const W2G_BOOKMARKLET_HREF =
  'javascript:' + encodeURIComponent(W2G_EXPORT_SCRIPT.replace(/\s*\n\s*/g, ''))
