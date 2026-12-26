// Pinia store managing both service-wide custom emojis (serviceEmojis) and the open world's custom emojis
// (worlds/{wid}/emojis), plus resolved Twemoji/custom display info, recent emojis, and skin tone preference.
import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import { doc, updateDoc } from 'firebase/firestore'
import { auth, db } from '@/firebase'
import { cache } from '@/data/cache'
import {
  deleteCustomEmoji, fetchCustomEmojiBlob, renameCustomEmoji, syncCustomEmojis, uploadCustomEmoji,
  type EmojiSyncHandle,
} from '@/data/emojis'
import {
  buildCustomEmojiKey, parseEmojiKey, pushRecentEmoji, SERVICE_EMOJI_LIMIT, WORLD_EMOJI_LIMIT,
} from '@/data/emojiPure'
import { lookupStandardEmoji, SKIN_TONES, twemojiUrlFromHex } from '@/data/emojiCatalog'
import { preloadTwemojiSprite } from '@/data/twemojiSprite'
import type { EmojiCropTransform } from '@/data/emojiCrop'
import type { CustomEmoji } from '@/model/types'

const RECENT_KEY = 'dw.recentEmojis.v1'
const RECENT_AT_KEY = 'dw.recentEmojisAt.v1'
const RECENT_IDB_KEY = '__prefs__/recentEmojis'
const TONE_KEY = 'dw.emojiSkinTone.v1'
const MAX_RECENT = 24

function sanitizeRecentList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const x of raw) {
    if (typeof x !== 'string' || seen.has(x) || !parseEmojiKey(x)) continue
    seen.add(x)
    out.push(x)
    if (out.length >= MAX_RECENT) break
  }
  return out
}

function readRecent(): { list: string[]; at: number } {
  try {
    const list = sanitizeRecentList(JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'))
    const at = Number(localStorage.getItem(RECENT_AT_KEY) || 0) || 0
    return { list, at }
  } catch { return { list: [], at: 0 } }
}

function writeRecentLocal(list: string[], at: number) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list))
    localStorage.setItem(RECENT_AT_KEY, String(at))
  } catch { /* quota exceeded or private mode — IndexedDB mirror still persists */ }
}

function readTone(): string {
  try {
    const v = localStorage.getItem(TONE_KEY) || ''
    return SKIN_TONES.some((t) => t.id === v) ? v : ''
  } catch { return '' }
}

export interface ResolvedEmoji {
  key: string
  kind: 'unicode' | 'world' | 'service'
  src: string | null
  /** Unicode character fallback (standard) or short text fallback (custom). */
  fallback: string
  /** Display name (Russian title for standard, shortcode for custom). */
  title: string
  /** Shortcode without colons (e.g. `fire`, `catjam`). */
  shortcode: string
  animated: boolean
  missing: boolean
}

export const useEmojis = defineStore('emojis', () => {
  const serviceMap = shallowRef(new Map<string, CustomEmoji>())
  const worldMap = shallowRef(new Map<string, CustomEmoji>())
  const activeWid = ref<string | null>(null)
  /** Map of custom emoji reaction key (`w_<id>` / `s_<id>`) -> blob object URL. */
  const urls = shallowRef(new Map<string, string>())
  const initialRecent = readRecent()
  const recent = ref<string[]>(initialRecent.list)
  let recentAt = initialRecent.at
  const skinTone = ref<string>(readTone())
  let remoteSaveTimer: ReturnType<typeof setTimeout> | null = null

  // Hydrate from IndexedDB mirror in case localStorage was cleared or hit quota
  void cache.getMeta<{ list?: unknown; at?: unknown }>(RECENT_IDB_KEY).then((saved) => {
    if (!saved) return
    const list = sanitizeRecentList(saved.list)
    const at = Number(saved.at) || 0
    if (!list.length) return
    if (at > recentAt || (!recent.value.length && list.length)) {
      recent.value = list
      recentAt = Math.max(recentAt, at)
      writeRecentLocal(list, recentAt)
    }
  }).catch(() => {})

  // Keep recent emojis and skin tone in sync across open browser tabs
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (ev) => {
      if (ev.key === RECENT_KEY || ev.key === RECENT_AT_KEY) {
        const next = readRecent()
        if (next.at >= recentAt || next.list.join(',') !== recent.value.join(',')) {
          recent.value = next.list
          recentAt = Math.max(recentAt, next.at)
        }
      } else if (ev.key === TONE_KEY) {
        skinTone.value = readTone()
      }
    })
  }

  let serviceSync: EmojiSyncHandle | null = null
  let serviceStarted = false
  let worldSync: EmojiSyncHandle | null = null
  let worldToken = 0
  const blobFetching = new Set<string>()

  function setBlobUrl(key: string, blob: Blob) {
    const next = new Map(urls.value)
    const prev = next.get(key)
    if (prev) URL.revokeObjectURL(prev)
    next.set(key, URL.createObjectURL(blob))
    urls.value = next
  }

  function dropBlobUrls(keys: string[]) {
    if (!keys.length) return
    const next = new Map(urls.value)
    let changed = false
    for (const k of keys) {
      const prev = next.get(k)
      if (prev) { URL.revokeObjectURL(prev); next.delete(k); changed = true }
    }
    if (changed) urls.value = next
  }

  function applyPatch(
    scope: 'world' | 'service',
    wid: string | undefined,
    upserts: Array<{ meta: CustomEmoji; blob?: Blob }>,
    removals: string[],
    fullReset: boolean,
  ) {
    const targetRef = scope === 'world' ? worldMap : serviceMap
    const next = fullReset ? new Map<string, CustomEmoji>() : new Map(targetRef.value)
    const dropKeys: string[] = []
    if (fullReset) {
      const keep = new Set(upserts.map((u) => u.meta.id))
      for (const oldId of targetRef.value.keys()) {
        if (!keep.has(oldId)) dropKeys.push(buildCustomEmojiKey(scope, oldId))
      }
    }
    for (const id of removals) {
      next.delete(id)
      dropKeys.push(buildCustomEmojiKey(scope, id))
    }
    const nextUrls = new Map(urls.value)
    let urlChanged = false
    for (const { meta, blob } of upserts) {
      if (meta.deleted) {
        next.delete(meta.id)
        dropKeys.push(buildCustomEmojiKey(scope, meta.id))
        continue
      }
      next.set(meta.id, meta)
      const k = buildCustomEmojiKey(scope, meta.id)
      if (blob) {
        const prev = nextUrls.get(k)
        if (prev) URL.revokeObjectURL(prev)
        nextUrls.set(k, URL.createObjectURL(blob))
        urlChanged = true
      } else if (!nextUrls.has(k) && !blobFetching.has(k)) {
        // Hydrate missing blob lazily if IndexedDB images store was purged
        blobFetching.add(k)
        void fetchCustomEmojiBlob(scope, meta.id, wid).then((b) => {
          if (b) setBlobUrl(k, b)
        }).finally(() => blobFetching.delete(k))
      }
    }
    for (const k of dropKeys) {
      const prev = nextUrls.get(k)
      if (prev) { URL.revokeObjectURL(prev); nextUrls.delete(k); urlChanged = true }
    }
    targetRef.value = next
    if (urlChanged) urls.value = nextUrls
  }

  function ensureServiceLoaded() {
    if (serviceStarted) return
    serviceStarted = true
    void syncCustomEmojis(
      'service',
      undefined,
      (ups, rem, full) => applyPatch('service', undefined, ups, rem, full),
      (e) => console.warn('serviceEmojis sync error', e),
    ).then((h) => { serviceSync = h })
  }

  function openWorld(wid: string) {
    ensureServiceLoaded()
    preloadTwemojiSprite()
    if (activeWid.value === wid && worldSync) return
    closeWorld()
    activeWid.value = wid
    const token = ++worldToken
    void syncCustomEmojis(
      'world',
      wid,
      (ups, rem, full) => {
        if (token !== worldToken) return
        applyPatch('world', wid, ups, rem, full)
      },
      (e) => console.warn('world emojis sync error', e),
    ).then((h) => {
      if (token !== worldToken) { h.stop(); return }
      worldSync = h
    })
  }

  function closeWorld() {
    worldToken++
    worldSync?.stop()
    worldSync = null
    if (worldMap.value.size) {
      dropBlobUrls([...worldMap.value.keys()].map((id) => buildCustomEmojiKey('world', id)))
      worldMap.value = new Map()
    }
    activeWid.value = null
  }

  function stopService() {
    serviceSync?.stop()
    serviceSync = null
    serviceStarted = false
  }

  const serviceEmojis = computed(() =>
    [...serviceMap.value.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru')),
  )
  const worldEmojis = computed(() =>
    [...worldMap.value.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru')),
  )

  function resolve(key: string): ResolvedEmoji {
    const parsed = parseEmojiKey(key)
    if (!parsed) {
      return { key, kind: 'unicode', src: null, fallback: '❔', title: key, shortcode: key, animated: false, missing: true }
    }
    if (parsed.kind === 'unicode') {
      const info = lookupStandardEmoji(key)
      return {
        key,
        kind: 'unicode',
        src: twemojiUrlFromHex(parsed.id),
        fallback: info?.char || '❔',
        title: info?.title || info?.char || parsed.id,
        shortcode: info?.slug || parsed.id,
        animated: false,
        missing: false,
      }
    }
    const meta = parsed.kind === 'world' ? worldMap.value.get(parsed.id) : serviceMap.value.get(parsed.id)
    const src = urls.value.get(key) ?? null
    if (!meta) {
      return {
        key,
        kind: parsed.kind,
        src,
        fallback: '❖',
        title: parsed.kind === 'world' ? 'Удалённый эмодзи мира' : 'Удалённый эмодзи сервиса',
        shortcode: 'deleted_emoji',
        animated: false,
        missing: true,
      }
    }
    return {
      key,
      kind: parsed.kind,
      src,
      fallback: `:${meta.name}:`,
      title: `:${meta.name}:`,
      shortcode: meta.name,
      animated: meta.animated,
      missing: false,
    }
  }

  function rememberRecent(key: string) {
    if (!parseEmojiKey(key)) return
    const next = pushRecentEmoji(recent.value, key, MAX_RECENT)
    const at = Math.max(Date.now(), recentAt + 1)
    recent.value = next
    recentAt = at
    writeRecentLocal(next, at)
    void cache.setMeta(RECENT_IDB_KEY, { list: next, at })
    const uid = auth.currentUser?.uid
    if (uid) {
      if (remoteSaveTimer) clearTimeout(remoteSaveTimer)
      remoteSaveTimer = setTimeout(() => {
        remoteSaveTimer = null
        if (auth.currentUser?.uid !== uid) return
        void updateDoc(doc(db, 'users', uid), { recentEmojis: recent.value, recentEmojisAt: recentAt }).catch(() => {})
      }, 1500)
    }
  }

  /** Merges account-synced recent emojis read from users/{uid} without discarding newer local clicks. */
  function hydrateRemoteRecent(remoteList: unknown, remoteAtRaw: unknown) {
    const list = sanitizeRecentList(remoteList)
    if (!list.length) return
    const remoteAt = Number(remoteAtRaw) || 0
    if (remoteAt > recentAt || !recent.value.length) {
      const merged = sanitizeRecentList([...list, ...recent.value])
      recent.value = merged
      recentAt = Math.max(recentAt, remoteAt || Date.now())
      writeRecentLocal(merged, recentAt)
      void cache.setMeta(RECENT_IDB_KEY, { list: merged, at: recentAt })
    }
  }

  function setSkinTone(toneId: string) {
    const valid = SKIN_TONES.some((t) => t.id === toneId) ? toneId : ''
    skinTone.value = valid
    try { localStorage.setItem(TONE_KEY, valid) } catch { /* private mode */ }
  }

  async function addEmoji(opts: { scope: 'world' | 'service'; wid?: string; name: string; file: Blob; crop?: EmojiCropTransform | null; uid: string; userName: string }) {
    const existing = opts.scope === 'world' ? worldEmojis.value : serviceEmojis.value
    const limit = opts.scope === 'world' ? WORLD_EMOJI_LIMIT : SERVICE_EMOJI_LIMIT
    if (existing.length >= limit) {
      throw new Error(`Достигнут лимит кастомных эмодзи (${limit} шт.). Удалите лишние, чтобы добавить новые.`)
    }
    const { meta, blob } = await uploadCustomEmoji(opts)
    const targetRef = opts.scope === 'world' ? worldMap : serviceMap
    const next = new Map(targetRef.value)
    next.set(meta.id, meta)
    targetRef.value = next
    setBlobUrl(buildCustomEmojiKey(opts.scope, meta.id), blob)
    return meta
  }

  async function renameEmoji(opts: { scope: 'world' | 'service'; wid?: string; id: string; name: string }) {
    const nextName = await renameCustomEmoji(opts)
    const targetRef = opts.scope === 'world' ? worldMap : serviceMap
    const prev = targetRef.value.get(opts.id)
    if (prev) {
      const next = new Map(targetRef.value)
      next.set(opts.id, { ...prev, name: nextName, updatedAt: Date.now() })
      targetRef.value = next
    }
    return nextName
  }

  async function removeEmoji(opts: { scope: 'world' | 'service'; wid?: string; id: string }) {
    await deleteCustomEmoji(opts)
    const targetRef = opts.scope === 'world' ? worldMap : serviceMap
    const next = new Map(targetRef.value)
    next.delete(opts.id)
    targetRef.value = next
    dropBlobUrls([buildCustomEmojiKey(opts.scope, opts.id)])
  }

  return {
    serviceMap, worldMap, serviceEmojis, worldEmojis, activeWid, urls, recent, skinTone,
    ensureServiceLoaded, openWorld, closeWorld, stopService, resolve, rememberRecent, hydrateRemoteRecent, setSkinTone,
    addEmoji, renameEmoji, removeEmoji,
  }
})
