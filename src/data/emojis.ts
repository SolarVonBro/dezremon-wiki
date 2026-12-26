// Custom emoji processing, Firestore CRUD, and IndexedDB-cached delta sync for both:
//   - worlds/{wid}/emojis/{id}  (per-world custom emojis, up to 100)
//   - serviceEmojis/{id}        (service-wide custom emojis managed by admins, up to 200)
// Each custom emoji is <= 256 KB and fits in a single Firestore document as raw Bytes (0 chunk overhead).
import {
  Bytes, collection, deleteField, doc, getDoc, onSnapshot, query, setDoc, updateDoc, where,
  type Unsubscribe,
} from 'firebase/firestore'
import DOMPurify from 'dompurify'
import { db } from '@/firebase'
import { cache } from './cache'
import { deltaSince, SYNC_FULL_EVERY_MS } from './syncPolicy'
import {
  EMOJI_MAX_BYTES, EMOJI_MAX_INPUT_BYTES, EMOJI_STATIC_SIZE,
  isAnimatedGif, isAnimatedWebp, validateEmojiName,
} from './emojiPure'
import { now, randomId } from './util'
import type { CustomEmoji } from '@/model/types'

const EMOJI_SYNC_VERSION = 1
const SERVICE_CACHE_SCOPE = '__service__'

interface EmojiSyncMeta {
  v: number
  since: number
  fullAt: number
  count: number
}

export interface ProcessedEmoji {
  blob: Blob
  bytes: Uint8Array
  mime: string
  animated: boolean
  width: number
  height: number
  size: number
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((res, rej) =>
    canvas.toBlob((b) => (b ? res(b) : rej(new Error('Не удалось закодировать изображение'))), type, quality),
  )
}

function renderFitted(bitmap: ImageBitmap, maxSide: number): HTMLCanvasElement {
  const k = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const w = Math.max(1, Math.round(bitmap.width * k))
  const h = Math.max(1, Math.round(bitmap.height * k))
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')!
  ctx.clearRect(0, 0, w, h)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, 0, 0, w, h)
  return c
}

function probeImageDimensions(blob: Blob): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => { URL.revokeObjectURL(url); resolve({ width: img.naturalWidth || 0, height: img.naturalHeight || 0 }) }
    img.onerror = () => { URL.revokeObjectURL(url); resolve({ width: 0, height: 0 }) }
    img.src = url
  })
}

/**
 * Validates and prepares a user-uploaded file as a custom emoji (<= 256 KB):
 * - Animated GIF / animated WebP: preserved verbatim with animation if <= 256 KB.
 * - SVG: sanitized with DOMPurify, must be <= 256 KB.
 * - Static PNG / JPG / WebP / single-frame GIF: resized to max 128x128 preserving aspect ratio & transparency.
 */
export async function processEmojiFile(file: Blob): Promise<ProcessedEmoji> {
  if (file.size > EMOJI_MAX_INPUT_BYTES) {
    throw new Error('Файл слишком большой (максимум 8 МБ до сжатия).')
  }
  const type = (file.type || '').toLowerCase()
  const rawBytes = new Uint8Array(await file.arrayBuffer())

  // SVG vector emoji
  if (type === 'image/svg+xml') {
    const text = new TextDecoder().decode(rawBytes)
    const cleanSvg = DOMPurify.sanitize(text, { USE_PROFILES: { svg: true, svgFilters: true } })
    const bytes = new TextEncoder().encode(cleanSvg)
    if (bytes.length > EMOJI_MAX_BYTES) {
      throw new Error(`SVG-эмодзи слишком большой (${Math.ceil(bytes.length / 1024)} КБ, лимит 256 КБ).`)
    }
    const blob = new Blob([bytes], { type: 'image/svg+xml' })
    return { blob, bytes, mime: 'image/svg+xml', animated: false, width: 128, height: 128, size: bytes.length }
  }

  // Animated GIF or Animated WebP: keep original animation bytes (Discord-style 256 KB cap)
  const animGif = type === 'image/gif' && isAnimatedGif(rawBytes)
  const animWebp = type === 'image/webp' && isAnimatedWebp(rawBytes)
  if (animGif || animWebp) {
    if (rawBytes.length > EMOJI_MAX_BYTES) {
      const kb = Math.ceil(rawBytes.length / 1024)
      throw new Error(`Анимированный эмодзи весит ${kb} КБ — максимум 256 КБ (уменьшите размер до 128×128 или сократите число кадров).`)
    }
    const mime = animGif ? 'image/gif' : 'image/webp'
    const blob = new Blob([rawBytes], { type: mime })
    const dims = await probeImageDimensions(blob)
    return { blob, bytes: rawBytes, mime, animated: true, width: dims.width, height: dims.height, size: rawBytes.length }
  }

  // Static raster image -> crisp <= 128x128 WebP with alpha transparency
  const bitmap = await createImageBitmap(file)
  try {
    let side = EMOJI_STATIC_SIZE
    let quality = 0.86
    let canvas = renderFitted(bitmap, side)
    let blob = await canvasToBlob(canvas, 'image/webp', quality)
    let mime = 'image/webp'
    let width = canvas.width
    let height = canvas.height

    while (blob.size > EMOJI_MAX_BYTES && side > 48) {
      quality = Math.max(0.55, quality - 0.1)
      side = Math.round(side * 0.8)
      canvas = renderFitted(bitmap, side)
      blob = await canvasToBlob(canvas, 'image/webp', quality)
      width = canvas.width
      height = canvas.height
    }

    // If original PNG/WebP is already <= 128x128 and smaller than re-encoded WebP, keep original
    if (
      (type === 'image/png' || type === 'image/webp')
      && Math.max(bitmap.width, bitmap.height) <= EMOJI_STATIC_SIZE
      && rawBytes.length < blob.size
      && rawBytes.length <= EMOJI_MAX_BYTES
    ) {
      const origBlob = new Blob([rawBytes], { type })
      return { blob: origBlob, bytes: rawBytes, mime: type, animated: false, width: bitmap.width, height: bitmap.height, size: rawBytes.length }
    }

    const bytes = new Uint8Array(await blob.arrayBuffer())
    if (bytes.length > EMOJI_MAX_BYTES) {
      throw new Error('Не удалось сжать эмодзи до 256 КБ.')
    }
    return { blob, bytes, mime, animated: false, width, height, size: bytes.length }
  } finally {
    bitmap.close()
  }
}

// ---------- Firestore CRUD ----------

function extractBytes(raw: unknown): Uint8Array | null {
  if (!raw) return null
  if (raw instanceof Uint8Array) return raw
  if (typeof (raw as Bytes).toUint8Array === 'function') return (raw as Bytes).toUint8Array()
  return null
}

function stripDataField(raw: Record<string, any>, id: string, scope: 'world' | 'service'): CustomEmoji {
  return {
    id,
    scope,
    name: String(raw.name ?? ''),
    mime: String(raw.mime ?? 'image/webp'),
    animated: Boolean(raw.animated),
    width: Number(raw.width) || 0,
    height: Number(raw.height) || 0,
    size: Number(raw.size) || 0,
    createdBy: String(raw.createdBy ?? ''),
    createdByName: typeof raw.createdByName === 'string' ? raw.createdByName : undefined,
    createdAt: Number(raw.createdAt) || 0,
    updatedAt: Number(raw.updatedAt) || 0,
    deleted: Boolean(raw.deleted),
  }
}

function cacheScopeFor(scope: 'world' | 'service', wid?: string): string {
  return scope === 'world' ? wid! : SERVICE_CACHE_SCOPE
}

export function emojiBlobCacheKey(id: string): string {
  return `emoji_${id}`
}

export async function uploadCustomEmoji(opts: {
  scope: 'world' | 'service'
  wid?: string
  name: string
  file: Blob
  uid: string
  userName: string
}): Promise<{ meta: CustomEmoji; blob: Blob }> {
  const v = validateEmojiName(opts.name)
  if (!v.ok) throw new Error(v.error)
  if (opts.scope === 'world' && !opts.wid) throw new Error('Мир не выбран')

  const processed = await processEmojiFile(opts.file)
  const id = randomId(12)
  const t = now()
  const ref = opts.scope === 'world'
    ? doc(db, 'worlds', opts.wid!, 'emojis', id)
    : doc(db, 'serviceEmojis', id)

  const record = {
    id,
    scope: opts.scope,
    name: v.name,
    mime: processed.mime,
    animated: processed.animated,
    width: processed.width,
    height: processed.height,
    size: processed.size,
    data: Bytes.fromUint8Array(processed.bytes),
    createdBy: opts.uid,
    createdByName: opts.userName || 'Участник',
    createdAt: t,
    updatedAt: t,
    deleted: false,
  }
  await setDoc(ref, record)

  const cScope = cacheScopeFor(opts.scope, opts.wid)
  await cache.putImage(cScope, emojiBlobCacheKey(id), processed.blob)
  const meta = stripDataField(record, id, opts.scope)
  return { meta, blob: processed.blob }
}

export async function renameCustomEmoji(opts: {
  scope: 'world' | 'service'
  wid?: string
  id: string
  name: string
}): Promise<string> {
  const v = validateEmojiName(opts.name)
  if (!v.ok) throw new Error(v.error)
  const ref = opts.scope === 'world'
    ? doc(db, 'worlds', opts.wid!, 'emojis', opts.id)
    : doc(db, 'serviceEmojis', opts.id)
  await updateDoc(ref, { name: v.name, updatedAt: now() })
  return v.name
}

/**
 * Soft-deletes a custom emoji and wipes its binary `data` field immediately (reclaiming ~99% storage)
 * while letting delta-syncing clients notice the deletion on their next visit with 0 full resyncs.
 */
export async function deleteCustomEmoji(opts: {
  scope: 'world' | 'service'
  wid?: string
  id: string
}): Promise<void> {
  const ref = opts.scope === 'world'
    ? doc(db, 'worlds', opts.wid!, 'emojis', opts.id)
    : doc(db, 'serviceEmojis', opts.id)
  await updateDoc(ref, { deleted: true, data: deleteField(), size: 0, updatedAt: now() })
}

/** Fallback single-doc fetch if a cached emoji metadata entry lost its local IndexedDB blob. */
export async function fetchCustomEmojiBlob(scope: 'world' | 'service', id: string, wid?: string): Promise<Blob | null> {
  const cScope = cacheScopeFor(scope, wid)
  const cached = await cache.getImage(cScope, emojiBlobCacheKey(id))
  if (cached) return cached
  const ref = scope === 'world'
    ? doc(db, 'worlds', wid!, 'emojis', id)
    : doc(db, 'serviceEmojis', id)
  const snap = await getDoc(ref).catch(() => null)
  if (!snap?.exists()) return null
  const raw = snap.data()
  if (raw.deleted) return null
  const bytes = extractBytes(raw.data)
  if (!bytes) return null
  const blob = new Blob([bytes as BlobPart], { type: String(raw.mime || 'image/webp') })
  await cache.putImage(cScope, emojiBlobCacheKey(id), blob)
  return blob
}

// ---------- Delta-synced live watcher (IndexedDB cached) ----------

export interface EmojiSyncHandle {
  stop(): void
}

/**
 * Delta-syncs custom emojis (`worlds/{wid}/emojis` or `serviceEmojis`) into IndexedDB + live listener.
 * First visit downloads all custom emojis once; subsequent visits only fetch docs changed since `updatedAt`.
 */
export async function syncCustomEmojis(
  scope: 'world' | 'service',
  wid: string | undefined,
  onChange: (upserts: Array<{ meta: CustomEmoji; blob?: Blob }>, removals: string[], fullReset: boolean) => void,
  onError: (e: unknown) => void = () => {},
): Promise<EmojiSyncHandle> {
  const cScope = cacheScopeFor(scope, wid)
  const metaKey = `${cScope}/sync/emojis`
  const [meta, cached] = await Promise.all([
    cache.getMeta<EmojiSyncMeta>(metaKey),
    cache.loadColl<CustomEmoji>(cScope, 'emojis'),
  ])

  const nowMs = Date.now()
  const needsFull = !meta
    || meta.v !== EMOJI_SYNC_VERSION
    || typeof meta.fullAt !== 'number'
    || nowMs < meta.fullAt
    || nowMs - meta.fullAt > SYNC_FULL_EVERY_MS
    || (meta.count > 0 && cached.length < meta.count)

  // Hydrate blobs for cached emojis right away so UI renders instantly with 0 Firestore reads
  const activeCached = cached.filter((e) => !e.deleted)
  if (!needsFull && activeCached.length) {
    const hydrated = await Promise.all(
      activeCached.map(async (e) => ({ meta: e, blob: await cache.getImage(cScope, emojiBlobCacheKey(e.id)) })),
    )
    onChange(hydrated, [], true)
  } else if (!needsFull) {
    onChange([], [], true)
  }

  const collRef = scope === 'world' ? collection(db, 'worlds', wid!, 'emojis') : collection(db, 'serviceEmojis')
  const q = needsFull ? query(collRef) : query(collRef, where('updatedAt', '>', deltaSince(meta?.since, nowMs)))

  const known = new Set(cached.map((d) => d.id))
  const initialCachedIds = new Set(known)
  let maxSeen = needsFull ? 0 : (typeof meta?.since === 'number' && Number.isFinite(meta.since) ? meta.since : 0)
  let fullAtMs = needsFull ? nowMs : meta!.fullAt
  let first = true
  let stopped = false

  const unsub: Unsubscribe = onSnapshot(q, { includeMetadataChanges: false }, (snap) => {
    if (stopped) return
    const upserts: Array<{ meta: CustomEmoji; blob?: Blob }> = []
    const toStore: CustomEmoji[] = []
    const removals: string[] = []
    const fullIds = new Set<string>()
    const blobWrites: Array<Promise<void>> = []

    for (const ch of snap.docChanges()) {
      const id = ch.doc.id
      if (ch.type === 'removed') {
        known.delete(id)
        removals.push(id)
        continue
      }
      const raw = ch.doc.data()
      const m = stripDataField(raw, id, scope)
      if (typeof m.updatedAt === 'number' && Number.isFinite(m.updatedAt) && m.updatedAt > maxSeen && !ch.doc.metadata.hasPendingWrites) {
        maxSeen = m.updatedAt
      }
      if (first && needsFull) fullIds.add(id)

      if (m.deleted) {
        known.delete(id)
        removals.push(id)
        continue
      }
      known.add(id)
      toStore.push(m)
      const bytes = extractBytes(raw.data)
      if (bytes) {
        const blob = new Blob([bytes as BlobPart], { type: m.mime || 'image/webp' })
        blobWrites.push(cache.putImage(cScope, emojiBlobCacheKey(id), blob))
        upserts.push({ meta: m, blob })
      } else {
        upserts.push({ meta: m })
      }
    }

    const wasFirst = first
    first = false
    if (wasFirst && needsFull && !snap.metadata.fromCache) {
      for (const oldId of initialCachedIds) {
        if (!fullIds.has(oldId)) {
          known.delete(oldId)
          removals.push(oldId)
        }
      }
      fullAtMs = Date.now()
    }

    const nextMeta = !snap.metadata.fromCache && !snap.metadata.hasPendingWrites
      ? ({ v: EMOJI_SYNC_VERSION, since: maxSeen, fullAt: fullAtMs, count: known.size } satisfies EmojiSyncMeta)
      : undefined

    void Promise.all(blobWrites).then(() =>
      cache.commitSync(cScope, 'emojis', toStore, removals, nextMeta ? metaKey : undefined, nextMeta),
    )

    // For upserts that didn't carry bytes in this snapshot (e.g. rename), attach existing cached blob
    void Promise.all(upserts.map(async (u) => {
      if (u.blob) return u
      const blob = await cache.getImage(cScope, emojiBlobCacheKey(u.meta.id))
      return blob ? { ...u, blob } : u
    })).then((ready) => {
      if (!stopped) onChange(ready, removals, wasFirst && needsFull)
    })
  }, onError)

  return {
    stop() {
      stopped = true
      unsub()
    },
  }
}
