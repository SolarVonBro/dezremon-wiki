// Pure helpers for custom emojis and Discord-style reactions (no Firebase/DOM imports — Node-testable).
import type { ReactionsMap, WorldReactionSettings, WorldSettings } from '@/model/types'

export const EMOJI_MAX_BYTES = 256 * 1024 // 256 KiB (matches Discord's custom emoji limit)
export const EMOJI_MAX_INPUT_BYTES = 8 * 1024 * 1024 // 8 MiB raw input before resizing static images
export const EMOJI_STATIC_SIZE = 128 // 128x128 WebP with alpha (crisp on 2x-3x Retina displays)
export const WORLD_EMOJI_LIMIT = 100
export const SERVICE_EMOJI_LIMIT = 200
export const MAX_REACTIONS_PER_TARGET = 20
export const LEGACY_HEART_KEY = 'u_2764'

export const DEFAULT_WORLD_REACTION_SETTINGS: WorldReactionSettings = {
  enabled: true,
  onEntities: true,
  showInLists: true,
  onPosts: true,
  onComments: true,
  allowedEntityTypes: [],
  allowCustomEmojis: true,
  allowServiceEmojis: true,
  playersCanAddEmojis: false,
}

/** Normalizes partial world reaction settings, inheriting legacy `settings.playersCanAddEmojis` when present. */
export function normalizeWorldReactionSettings(settings?: Partial<WorldSettings> | null): WorldReactionSettings {
  const raw = settings?.reactions
  const legacyPlayers = Boolean(settings?.playersCanAddEmojis)
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_WORLD_REACTION_SETTINGS, playersCanAddEmojis: legacyPlayers }
  }
  return {
    enabled: raw.enabled !== false,
    onEntities: raw.onEntities !== false,
    showInLists: raw.showInLists !== false,
    onPosts: raw.onPosts !== false,
    onComments: raw.onComments !== false,
    allowedEntityTypes: Array.isArray(raw.allowedEntityTypes)
      ? [...new Set(raw.allowedEntityTypes.filter((x): x is string => typeof x === 'string' && x.length > 0))]
      : [],
    allowCustomEmojis: raw.allowCustomEmojis !== false,
    allowServiceEmojis: raw.allowServiceEmojis !== false,
    playersCanAddEmojis: raw.playersCanAddEmojis !== undefined ? Boolean(raw.playersCanAddEmojis) : legacyPlayers,
  }
}

export type ReactionSurface = 'entity' | 'list' | 'post' | 'comment'

/** Checks whether reactions are enabled on a given surface and entity type under the world's owner policy. */
export function isReactionAllowedByWorld(
  cfg: WorldReactionSettings,
  surface: ReactionSurface,
  entityType?: string | null,
): boolean {
  if (!cfg.enabled) return false
  if (surface === 'entity' && !cfg.onEntities) return false
  if (surface === 'list' && (!cfg.onEntities || !cfg.showInLists)) return false
  if (surface === 'post' && !cfg.onPosts) return false
  if (surface === 'comment' && !cfg.onComments) return false
  if (cfg.allowedEntityTypes.length > 0 && entityType && !cfg.allowedEntityTypes.includes(entityType)) {
    return false
  }
  return true
}

/** Checks whether an emoji key is permitted by the world's custom/service emoji policy. */
export function isEmojiKeyAllowedByWorld(cfg: WorldReactionSettings, key: string): boolean {
  const parsed = parseEmojiKey(key)
  if (!parsed) return false
  if (parsed.kind === 'unicode') return true
  if (!cfg.allowCustomEmojis) return false
  if (parsed.kind === 'service' && !cfg.allowServiceEmojis) return false
  return true
}

/** Prepends `key` to recent list (deduplicated, capped to `max`). */
export function pushRecentEmoji(current: readonly string[], key: string, max = 24): string[] {
  if (!parseEmojiKey(key)) return [...current]
  return [key, ...current.filter((k) => k !== key)].slice(0, max)
}

/** Selects up to `count` valid quick-react keys: user's most recent emojis first, filled from defaults. */
export function buildQuickReactionKeys(
  recent: readonly string[],
  defaults: readonly string[],
  count: number,
  isAllowed: (key: string) => boolean,
): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const push = (k: string) => {
    if (out.length >= count || seen.has(k) || !parseEmojiKey(k) || !isAllowed(k)) return
    seen.add(k)
    out.push(k)
  }
  for (const k of recent) push(k)
  for (const k of defaults) push(k)
  return out
}

export interface ParsedEmojiKey {
  kind: 'unicode' | 'world' | 'service'
  id: string
}

export function buildCustomEmojiKey(scope: 'world' | 'service', id: string): string {
  return `${scope === 'world' ? 'w' : 's'}_${id}`
}

export function parseEmojiKey(key: string): ParsedEmojiKey | null {
  if (typeof key !== 'string' || key.length < 3 || key.length > 64) return null
  if (key.startsWith('u_')) {
    const hex = key.slice(2).toLowerCase()
    if (!/^[0-9a-f]+(?:-[0-9a-f]+)*$/.test(hex)) return null
    return { kind: 'unicode', id: hex }
  }
  if (key.startsWith('w_')) {
    const id = key.slice(2)
    if (!/^[A-Za-z0-9_-]{2,60}$/.test(id)) return null
    return { kind: 'world', id }
  }
  if (key.startsWith('s_')) {
    const id = key.slice(2)
    if (!/^[A-Za-z0-9_-]{2,60}$/.test(id)) return null
    return { kind: 'service', id }
  }
  return null
}

/**
 * Normalizes a custom emoji shortcode (2..32 chars, lowercase Latin/Cyrillic letters, digits, `_`, `-`).
 * Strips surrounding colons and converts whitespace to underscores.
 */
export function normalizeEmojiName(raw: string): string {
  return raw
    .trim()
    .replace(/^:+|:+$/g, '')
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-zа-яё0-9_-]/g, '')
    .replace(/_+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 32)
}

export function validateEmojiName(raw: string): { ok: true; name: string } | { ok: false; error: string } {
  const name = normalizeEmojiName(raw)
  if (name.length < 2) {
    return { ok: false, error: 'Название должно содержать минимум 2 символа (буквы, цифры, _ или -).' }
  }
  return { ok: true, name }
}

/**
 * Detects whether a GIF buffer contains more than 1 frame by counting Graphic Control Extensions / image descriptors.
 * Uses pure binary parsing so it works in both browsers and Node without Canvas/ImageDecoder.
 */
export function isAnimatedGif(bytes: Uint8Array): boolean {
  if (bytes.length < 14) return false
  // Header: 'GIF87a' or 'GIF89a'
  if (bytes[0] !== 0x47 || bytes[1] !== 0x49 || bytes[2] !== 0x46 || bytes[3] !== 0x38) return false
  const packed = bytes[10]
  let pos = 13
  // Skip Global Color Table if present (bit 7 of packed)
  if (packed & 0x80) {
    const gctSize = 3 * (1 << ((packed & 0x07) + 1))
    pos += gctSize
  }
  let frames = 0
  while (pos < bytes.length) {
    const b = bytes[pos++]
    if (b === 0x3b) break // Trailer
    if (b === 0x2c) {
      // Image Descriptor (9 bytes + optional Local Color Table + LZW min code size + sub-blocks)
      frames++
      if (frames >= 2) return true
      if (pos + 9 > bytes.length) break
      const lctPacked = bytes[pos + 8]
      pos += 9
      if (lctPacked & 0x80) pos += 3 * (1 << ((lctPacked & 0x07) + 1))
      if (pos >= bytes.length) break
      pos++ // LZW minimum code size
      while (pos < bytes.length) {
        const subLen = bytes[pos++]
        if (subLen === 0) break
        pos += subLen
      }
    } else if (b === 0x21) {
      // Extension block
      if (pos >= bytes.length) break
      pos++ // Extension label
      while (pos < bytes.length) {
        const subLen = bytes[pos++]
        if (subLen === 0) break
        pos += subLen
      }
    } else {
      break
    }
  }
  return frames >= 2
}

/** Detects whether a WebP buffer is animated (RIFF/WEBP with VP8X animation flag or ANIM chunk). */
export function isAnimatedWebp(bytes: Uint8Array): boolean {
  if (bytes.length < 21) return false
  // 'RIFF' .... 'WEBP'
  if (
    bytes[0] !== 0x52 || bytes[1] !== 0x49 || bytes[2] !== 0x46 || bytes[3] !== 0x46 ||
    bytes[8] !== 0x57 || bytes[9] !== 0x45 || bytes[10] !== 0x42 || bytes[11] !== 0x50
  ) return false
  let pos = 12
  while (pos + 8 <= bytes.length) {
    const fourcc = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3])
    const size = bytes[pos + 4] | (bytes[pos + 5] << 8) | (bytes[pos + 6] << 16) | ((bytes[pos + 7] << 24) >>> 0)
    const dataStart = pos + 8
    if (fourcc === 'VP8X' && dataStart < bytes.length) {
      // Bit 1 (0x02) of flags byte indicates Animation
      if ((bytes[dataStart] & 0x02) !== 0) return true
    }
    if (fourcc === 'ANIM') return true
    const padded = size + (size & 1)
    if (padded < 0 || dataStart + padded <= pos) break
    pos = dataStart + padded
  }
  return false
}

/**
 * Merges a comment's `reactions` map with its legacy `likes` array (mapped to ❤️ `u_2764`)
 * without mutating either input.
 */
export function mergeCommentReactions(reactions?: ReactionsMap | null, legacyLikes?: string[] | null): ReactionsMap {
  const out: ReactionsMap = {}
  if (reactions && typeof reactions === 'object') {
    for (const [k, list] of Object.entries(reactions)) {
      if (!Array.isArray(list)) continue
      const uniq = [...new Set(list.filter((x): x is string => typeof x === 'string' && x.length > 0))]
      if (uniq.length) out[k] = uniq
    }
  }
  if (Array.isArray(legacyLikes) && legacyLikes.length) {
    const merged = [...new Set([...(out[LEGACY_HEART_KEY] ?? []), ...legacyLikes.filter((x): x is string => typeof x === 'string' && x.length > 0)])]
    if (merged.length) out[LEGACY_HEART_KEY] = merged
  }
  return out
}

export interface ReactionPillData {
  key: string
  uids: string[]
  count: number
}

/** Returns non-empty reaction pills ordered by popularity (highest count first, then stable key order). */
export function sortedReactionEntries(reactions?: ReactionsMap | null): ReactionPillData[] {
  if (!reactions || typeof reactions !== 'object') return []
  const list: ReactionPillData[] = []
  for (const [key, raw] of Object.entries(reactions)) {
    if (!Array.isArray(raw) || !raw.length || !parseEmojiKey(key)) continue
    const uids = [...new Set(raw.filter((x): x is string => typeof x === 'string' && x.length > 0))]
    if (uids.length) list.push({ key, uids, count: uids.length })
  }
  return list.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
}

export interface ReactionTogglePlan {
  action: 'add' | 'remove'
  key: string
  nextUids: string[]
  /** Full updated map (with empty keys omitted). */
  nextMap: ReactionsMap
}

/**
 * Pure transition for toggling `uid`'s reaction on `key`.
 * Enforces the distinct emoji cap (`maxDistinct`, default 20) when adding a brand-new emoji key.
 */
export function computeReactionToggle(
  current: ReactionsMap | null | undefined,
  key: string,
  uid: string,
  maxDistinct = MAX_REACTIONS_PER_TARGET,
): ReactionTogglePlan {
  if (!parseEmojiKey(key)) throw new Error('Некорректный код эмодзи')
  if (!uid) throw new Error('Нужно войти в аккаунт')

  const nextMap: ReactionsMap = {}
  if (current && typeof current === 'object') {
    for (const [k, arr] of Object.entries(current)) {
      if (!Array.isArray(arr)) continue
      const uniq = [...new Set(arr.filter((x): x is string => typeof x === 'string' && x.length > 0))]
      if (uniq.length) nextMap[k] = uniq
    }
  }

  const prevList = nextMap[key] ?? []
  const hasMine = prevList.includes(uid)
  if (hasMine) {
    const nextUids = prevList.filter((u) => u !== uid)
    if (nextUids.length) nextMap[key] = nextUids
    else delete nextMap[key]
    return { action: 'remove', key, nextUids, nextMap }
  }

  if (!prevList.length && Object.keys(nextMap).length >= maxDistinct) {
    throw new Error(`Достигнут лимит реакций: не больше ${maxDistinct} разных эмодзи.`)
  }
  const nextUids = [...prevList, uid]
  nextMap[key] = nextUids
  return { action: 'add', key, nextUids, nextMap }
}

export interface OptimisticReactionEntry {
  /** Member UID toggled, or '*' when a master clears an entire emoji key. */
  uid: string
  present: boolean
  /** Monotonic token so a stale timeout/error from an earlier click never clears a newer click. */
  seq: number
  /** False while the Firestore transaction is still in flight; true once committed. */
  committed: boolean
}

export type OptimisticReactionBucket = Record<string, OptimisticReactionEntry>

/** Applies in-flight and freshly-committed optimistic entries on top of a Firestore reactions map. */
export function applyOptimisticReactionMap(
  base: ReactionsMap,
  bucket?: OptimisticReactionBucket | null,
): ReactionsMap {
  if (!bucket) return base
  const keys = Object.keys(bucket)
  if (!keys.length) return base
  const out: ReactionsMap = {}
  for (const [k, list] of Object.entries(base)) out[k] = [...list]
  for (const k of keys) {
    const entry = bucket[k]
    if (!entry) continue
    if (entry.uid === '*' && !entry.present) {
      delete out[k]
      continue
    }
    const cur = out[k] ?? []
    if (entry.present) {
      if (!cur.includes(entry.uid)) out[k] = [...cur, entry.uid]
    } else {
      const next = cur.filter((u) => u !== entry.uid)
      if (next.length) out[k] = next
      else delete out[k]
    }
  }
  return out
}

/**
 * Drops committed optimistic entries once the live Firestore map (`base`) matches them.
 * Never drops in-flight (`committed === false`) entries or entries whose server snapshot has not arrived yet.
 * Returns the list of reconciled keys.
 */
export function reconcileOptimisticBucket(
  bucket: OptimisticReactionBucket | null | undefined,
  base: ReactionsMap,
): string[] {
  if (!bucket) return []
  const dropped: string[] = []
  for (const [key, entry] of Object.entries(bucket)) {
    if (!entry || !entry.committed) continue
    const list = base[key] ?? []
    const matches = entry.uid === '*'
      ? (!entry.present && list.length === 0)
      : (list.includes(entry.uid) === entry.present)
    if (matches) {
      delete bucket[key]
      dropped.push(key)
    }
  }
  return dropped
}
