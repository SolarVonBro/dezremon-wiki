// Pinia store managing both service-wide custom emojis (serviceEmojis) and the open world's custom emojis
// (worlds/{wid}/emojis), plus resolved Twemoji/custom display info, recent emojis, and skin tone preference.
import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import {
  deleteCustomEmoji, fetchCustomEmojiBlob, renameCustomEmoji, syncCustomEmojis, uploadCustomEmoji,
  type EmojiSyncHandle,
} from '@/data/emojis'
import { buildCustomEmojiKey, parseEmojiKey, SERVICE_EMOJI_LIMIT, WORLD_EMOJI_LIMIT } from '@/data/emojiPure'
import { lookupStandardEmoji, SKIN_TONES, twemojiUrlFromHex } from '@/data/emojiCatalog'
import { preloadTwemojiSprite } from '@/data/twemojiSprite'
import type { EmojiCropTransform } from '@/data/emojiCrop'
import type { CustomEmoji } from '@/model/types'

const RECENT_KEY = 'dw.recentEmojis.v1'
const TONE_KEY = 'dw.emojiSkinTone.v1'
const MAX_RECENT = 24

function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!parseEmojiKey(x)).slice(0, MAX_RECENT) : []
  } catch { return [] }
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
  const recent = ref<string[]>(readRecent())
  const skinTone = ref<string>(readTone())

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
    const next = [key, ...recent.value.filter((k) => k !== key)].slice(0, MAX_RECENT)
    recent.value = next
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)) } catch { /* private mode */ }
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
    ensureServiceLoaded, openWorld, closeWorld, stopService, resolve, rememberRecent, setSkinTone,
    addEmoji, renameEmoji, removeEmoji,
  }
})
