// Executes a parsed room/playlist import into Firestore with live reads, transactional append-only merges,
// server-side deduplication, and optional YouTube metadata enrichment.
import { collection, doc, getDocs, runTransaction, serverTimestamp, setDoc } from 'firebase/firestore'
import { db } from '@/firebase'
import { createPlaylist, DEFAULT_PLAYLIST_ID, makeItem } from '@/data/rooms'
import {
  chunkItemsForFirestore, filterNewImportItems, normalizeRoomListName,
  type DedupeScope, type ParsedImportItem, type ParsedImportLayer, type ParsedImportPlaylist,
} from '@/data/roomImport'
import { now, randomId } from '@/data/util'
import { fetchTitles, fetchVideoInfoBatch } from '@/components/rooms/youtube'
import type { QueueItem, RoomPlaylist, RoomTrack } from '@/model/types'

export interface TransferUser {
  uid: string
  displayName: string | null
  email: string | null
  photoURL: string | null
}

export interface RoomImportOptions {
  /** Snapshot of existing playlists (live Firestore playlists are always re-fetched before writing). */
  existingPlaylists: RoomPlaylist[]
  /** Snapshot of existing tracks (live Firestore tracks are always re-fetched before writing). */
  existingTracks: RoomTrack[]
  /** Merge into an existing playlist/layer when names match (case-insensitive); false = create new copies. */
  mergeByName: boolean
  /**
   * Duplicate-skipping scope:
   * - 'playlist': skip tracks already in the target playlist (and duplicates within the same imported playlist)
   * - 'room': skip tracks already present in ANY playlist of the room
   * - 'none': keep all tracks
   */
  dedupeScope: DedupeScope
  /** Fetch missing titles and durations from YouTube (Data API when apiKey is set, oEmbed fallback for titles). */
  fetchMeta: boolean
  /** Replace the sole empty default «Основной» playlist with the first imported playlist (verified transactionally). */
  replaceEmptyDefault?: boolean
  apiKey?: string
  onProgress?: (label: string) => void
}

export interface RoomImportResult {
  createdPlaylists: number
  mergedPlaylists: number
  addedTracks: number
  skippedDuplicates: number
  createdLayers: number
  mergedLayers: number
  firstPlaylistId: string | null
  warnings: string[]
}

const SAFE_DOC_BYTES = 820_000

function toQueueItem(src: ParsedImportItem, user: TransferUser, meta?: { title?: string; duration?: number }): QueueItem {
  const title = src.title || meta?.title || ''
  const duration = src.duration || meta?.duration || 0
  const item = makeItem(src.videoId, title, duration, user)
  if (typeof src.start === 'number' && src.start > 0) item.start = src.start
  if (typeof src.end === 'number' && src.end !== 0) item.end = src.end
  if (typeof src.rate === 'number' && src.rate >= 0.25 && src.rate <= 2 && src.rate !== 1) item.rate = src.rate
  return item
}

function fitAppendedItems(before: QueueItem[], incoming: QueueItem[], maxBytes = SAFE_DOC_BYTES): { fits: QueueItem[]; overflow: QueueItem[] } {
  if (!incoming.length) return { fits: [], overflow: [] }
  const enc = new TextEncoder()
  const baseBytes = enc.encode(JSON.stringify(before)).length
  const fullBytes = enc.encode(JSON.stringify([...before, ...incoming])).length
  if (fullBytes <= maxBytes) return { fits: incoming, overflow: [] }

  const fits: QueueItem[] = []
  const overflow: QueueItem[] = []
  let curBytes = baseBytes
  for (const it of incoming) {
    const b = enc.encode(JSON.stringify(it)).length + 1
    if (!overflow.length && curBytes + b <= maxBytes) {
      fits.push(it)
      curBytes += b
    } else {
      overflow.push(it)
    }
  }
  return { fits, overflow }
}

/**
 * Transactionally appends only new items to an existing playlist on the server.
 * Existing items are NEVER modified, reordered, or deleted; deduplication runs against the live server items.
 */
async function appendToPlaylistSafe(
  rid: string,
  pid: string,
  incoming: QueueItem[],
  dedupe: boolean,
  extraBlockedIds: ReadonlySet<string>,
): Promise<{ added: number; skippedDupes: number; overflow: QueueItem[]; addedVideoIds: string[] }> {
  const ref = doc(db, 'rooms', rid, 'playlists', pid)
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists()) throw new Error('Плейлист удалён')
    const before = Array.isArray(snap.data().items) ? (snap.data().items as QueueItem[]) : []

    const blocked = new Set<string>(extraBlockedIds)
    if (dedupe) {
      for (const x of before) blocked.add(x.videoId)
    }
    const { toAdd, skippedDupes } = filterNewImportItems(incoming, blocked, dedupe)
    if (!toAdd.length) {
      return { added: 0, skippedDupes, overflow: [], addedVideoIds: [] }
    }

    const { fits, overflow } = fitAppendedItems(before, toAdd)
    if (fits.length) {
      tx.update(ref, { items: [...before, ...fits], updatedAt: now() })
    }
    return {
      added: fits.length,
      skippedDupes,
      overflow,
      addedVideoIds: fits.map((x) => x.videoId),
    }
  })
}

/**
 * Transactionally reuses `playlists/main` ONLY if it is still empty (or missing) on the server.
 * If another user/tab added even 1 track to it, refuses to overwrite and returns false.
 */
async function tryReuseEmptyDefaultPlaylist(
  rid: string,
  user: TransferUser,
  name: string,
  items: QueueItem[],
): Promise<boolean> {
  const ref = doc(db, 'rooms', rid, 'playlists', DEFAULT_PLAYLIST_ID)
  const userName = user.displayName || user.email || 'Слушатель'
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref)
    if (snap.exists()) {
      const existingItems = Array.isArray(snap.data().items) ? snap.data().items : []
      if (existingItems.length > 0) return false
    }
    const t = now()
    tx.set(ref, {
      name,
      items,
      order: 0,
      createdBy: user.uid,
      createdByName: userName,
      createdAt: t,
      updatedAt: t,
    })
    return true
  })
}

/**
 * Transactionally appends only new items to an existing layer track's queue without touching existing tracks or playback.
 */
async function appendToLayerSafe(
  rid: string,
  tid: string,
  uid: string,
  incoming: QueueItem[],
  dedupe: boolean,
): Promise<{ added: number; skippedDupes: number }> {
  const ref = doc(db, 'rooms', rid, 'tracks', tid)
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists()) throw new Error('Дорожка удалена')
    const before = Array.isArray(snap.data().queue) ? (snap.data().queue as QueueItem[]) : []
    const existingIds = new Set(before.map((x) => x.videoId))
    const { toAdd, skippedDupes } = filterNewImportItems(incoming, existingIds, dedupe)
    if (!toAdd.length) return { added: 0, skippedDupes }
    const { fits } = fitAppendedItems(before, toAdd)
    if (!fits.length) return { added: 0, skippedDupes }
    tx.update(ref, {
      queue: [...before, ...fits],
      updatedAt: now(),
      updatedBy: uid,
    })
    return { added: fits.length, skippedDupes }
  })
}

async function fetchLiveRoomState(
  rid: string,
  fallbackPlaylists: RoomPlaylist[],
  fallbackTracks: RoomTrack[],
): Promise<{ playlists: RoomPlaylist[]; tracks: RoomTrack[] }> {
  try {
    const [plSnap, trSnap] = await Promise.all([
      getDocs(collection(db, 'rooms', rid, 'playlists')),
      getDocs(collection(db, 'rooms', rid, 'tracks')),
    ])
    const playlists = plSnap.docs
      .map((d) => ({
        name: '', items: [], order: 0, createdBy: '', createdByName: '', createdAt: 0, updatedAt: 0,
        ...d.data(),
        id: d.id,
      }) as RoomPlaylist)
      .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
    const tracks = trSnap.docs.map((d) => ({
      name: '', kind: 'layer', order: 0, queue: [], current: null, playing: false, position: 0, at: 0,
      volume: 100, loop: 'all', shuffle: false, rev: 0, updatedAt: 0, updatedBy: '',
      ...d.data(),
      id: d.id,
    }) as RoomTrack)
    return { playlists, tracks }
  } catch {
    return { playlists: fallbackPlaylists, tracks: fallbackTracks }
  }
}

/** Imports selected playlists (and optional extra layers) into a music room without overwriting or duplicating existing tracks. */
export async function importIntoRoom(
  rid: string,
  user: TransferUser,
  selectedPlaylists: ParsedImportPlaylist[],
  selectedLayers: ParsedImportLayer[],
  opts: RoomImportOptions,
): Promise<RoomImportResult> {
  const warnings: string[] = []
  const metaMap = new Map<string, { title?: string; duration?: number }>()
  const dedupeOn = opts.dedupeScope !== 'none'

  opts.onProgress?.('Проверяю существующие плейлисты комнаты…')
  const live = await fetchLiveRoomState(rid, opts.existingPlaylists, opts.existingTracks)

  if (opts.fetchMeta) {
    const allItems = [
      ...selectedPlaylists.flatMap((p) => p.items),
      ...selectedLayers.flatMap((l) => l.items),
    ]
    const needMetaIds = [...new Set(allItems.filter((it) => !it.title || !it.duration).map((it) => it.videoId))]
    const needTitleIds = [...new Set(allItems.filter((it) => !it.title).map((it) => it.videoId))]

    if (opts.apiKey && needMetaIds.length) {
      opts.onProgress?.(`Загружаю метаданные YouTube: 0 / ${needMetaIds.length}…`)
      try {
        const fetched = await fetchVideoInfoBatch(needMetaIds, opts.apiKey, (done, total) => {
          opts.onProgress?.(`Загружаю метаданные YouTube: ${done} / ${total}…`)
        })
        for (const [id, info] of fetched) metaMap.set(id, info)
      } catch (e: any) {
        warnings.push(`YouTube API не ответил (${e?.message ?? 'ошибка'}) — треки добавлены без автозаполнения длительности.`)
      }
    } else if (needTitleIds.length) {
      const cap = needTitleIds.slice(0, 120)
      if (needTitleIds.length > cap.length) {
        warnings.push(`Без ключа YouTube API названия подтянуты только для первых ${cap.length} треков без заголовка.`)
      }
      opts.onProgress?.(`Загружаю названия (${cap.length})…`)
      const titles = await fetchTitles(cap).catch(() => new Map<string, string>())
      for (const [id, title] of titles) {
        if (title) metaMap.set(id, { title })
      }
    }
  }

  // Re-index live playlists and all existing videoIds across the room
  const existingByName = new Map<string, RoomPlaylist>()
  const roomVideoIds = new Set<string>()
  for (const p of live.playlists) {
    const key = normalizeRoomListName(p.name)
    if (!existingByName.has(key)) existingByName.set(key, p)
    for (const it of p.items) roomVideoIds.add(it.videoId)
  }

  // Can we repurpose the room's sole empty default «Основной» playlist for the first imported playlist?
  // (Double-checked transactionally on the server before writing, so a non-empty playlist can NEVER be overwritten.)
  let canReuseDefault =
    opts.replaceEmptyDefault !== false
    && selectedPlaylists.length > 0
    && live.playlists.length === 1
    && live.playlists[0].id === DEFAULT_PLAYLIST_ID
    && live.playlists[0].items.length === 0

  let nextOrder = live.playlists.reduce((m, p) => Math.max(m, p.order + 1), live.playlists.length)
  if (canReuseDefault) nextOrder = 1

  let createdPlaylists = 0
  let mergedPlaylists = 0
  let addedTracks = 0
  let skippedDuplicates = 0
  let createdLayers = 0
  let mergedLayers = 0
  let firstPlaylistId: string | null = null

  for (let i = 0; i < selectedPlaylists.length; i++) {
    const src = selectedPlaylists[i]
    opts.onProgress?.(`Импортирую плейлист ${i + 1} / ${selectedPlaylists.length}: «${src.name}»…`)

    const normKey = normalizeRoomListName(src.name)
    const match = opts.mergeByName ? existingByName.get(normKey) : undefined
    // Don't treat the empty default «Основной» as a merge target if we're going to reuse it directly.
    const existingTarget = match && !(canReuseDefault && match.id === DEFAULT_PLAYLIST_ID) ? match : undefined

    const allQueueItems = src.items.map((it) => toQueueItem(it, user, metaMap.get(it.videoId)))

    if (existingTarget) {
      const extraBlocked = opts.dedupeScope === 'room' ? roomVideoIds : new Set<string>()
      const res = await appendToPlaylistSafe(rid, existingTarget.id, allQueueItems, dedupeOn, extraBlocked)
      skippedDuplicates += res.skippedDupes
      addedTracks += res.added
      for (const vid of res.addedVideoIds) roomVideoIds.add(vid)

      if (res.overflow.length) {
        const overflowChunks = chunkItemsForFirestore(res.overflow)
        for (let c = 0; c < overflowChunks.length; c++) {
          const partName = `${src.name} (часть ${c + 2})`
          await createPlaylist(rid, user, partName, overflowChunks[c], nextOrder++)
          for (const it of overflowChunks[c]) roomVideoIds.add(it.videoId)
          createdPlaylists++
          addedTracks += overflowChunks[c].length
        }
        warnings.push(`Плейлист «${src.name}» достиг лимита размера Firestore — дополнительные треки вынесены в отдельный плейлист.`)
      }

      if (res.added > 0 || res.overflow.length > 0) mergedPlaylists++
      if (!firstPlaylistId) firstPlaylistId = existingTarget.id
      continue
    }

    // Creating a new playlist: apply dedupe (within this playlist, or across the whole room if dedupeScope === 'room')
    const baseBlocked = opts.dedupeScope === 'room' ? roomVideoIds : new Set<string>()
    const { toAdd, skippedDupes } = filterNewImportItems(allQueueItems, baseBlocked, dedupeOn)
    skippedDuplicates += skippedDupes

    // If every single track in a non-empty source playlist was skipped as a room duplicate, don't create an empty shell.
    if (src.items.length > 0 && toAdd.length === 0) continue

    const chunks = chunkItemsForFirestore(toAdd)
    if (chunks.length > 1) {
      warnings.push(`Плейлист «${src.name}» разбит на ${chunks.length} частей из-за ограничения размера документа Firestore.`)
    }

    for (let c = 0; c < chunks.length; c++) {
      const partName = chunks.length > 1 ? `${src.name} (часть ${c + 1})` : src.name
      const partItems = chunks[c]
      let createdPid: string | null = null

      if (canReuseDefault) {
        canReuseDefault = false
        const reused = await tryReuseEmptyDefaultPlaylist(rid, user, partName, partItems)
        if (reused) createdPid = DEFAULT_PLAYLIST_ID
      }

      if (!createdPid) {
        createdPid = await createPlaylist(rid, user, partName, partItems, nextOrder++)
      }

      for (const it of partItems) roomVideoIds.add(it.videoId)
      if (!firstPlaylistId) firstPlaylistId = createdPid
      createdPlaylists++
      addedTracks += partItems.length

      // Register newly created playlist so a second playlist with the exact same name in the same file merges cleanly
      if (opts.mergeByName && c === 0 && !existingByName.has(normKey)) {
        existingByName.set(normKey, {
          id: createdPid,
          name: partName,
          items: partItems,
          order: 0,
          createdBy: user.uid,
          createdByName: user.displayName || user.email || 'Слушатель',
          createdAt: now(),
          updatedAt: now(),
        })
      }
    }
  }

  // Import optional extra layers (e.g. from Dezremon Wiki room export), merging by name without overwriting existing queues
  const existingLayersByName = new Map<string, RoomTrack>()
  for (const t of live.tracks) {
    if (t.kind === 'main') continue
    const k = normalizeRoomListName(t.name)
    if (!existingLayersByName.has(k)) existingLayersByName.set(k, t)
  }

  let nextLayerOrder = live.tracks
    .filter((t) => t.kind !== 'main')
    .reduce((m, t) => Math.max(m, t.order + 1), 1)

  for (let i = 0; i < selectedLayers.length; i++) {
    const layer = selectedLayers[i]
    opts.onProgress?.(`Импортирую дорожку ${i + 1} / ${selectedLayers.length}: «${layer.name}»…`)
    const queueItems = layer.items.map((it) => toQueueItem(it, user, metaMap.get(it.videoId)))
    const normKey = normalizeRoomListName(layer.name)
    const existingLayer = opts.mergeByName ? existingLayersByName.get(normKey) : undefined

    if (existingLayer) {
      const res = await appendToLayerSafe(rid, existingLayer.id, user.uid, queueItems, dedupeOn)
      skippedDuplicates += res.skippedDupes
      addedTracks += res.added
      if (res.added > 0) mergedLayers++
      continue
    }

    const { toAdd, skippedDupes } = filterNewImportItems(queueItems, new Set<string>(), dedupeOn)
    skippedDuplicates += skippedDupes
    const safeQueue = chunkItemsForFirestore(toAdd)[0] ?? []
    const tid = randomId(10)
    await setDoc(doc(db, 'rooms', rid, 'tracks', tid), {
      name: layer.name,
      kind: 'layer',
      order: nextLayerOrder++,
      queue: safeQueue,
      current: safeQueue[0]?.id ?? null,
      playlistId: null,
      playing: false,
      position: 0,
      at: serverTimestamp(),
      volume: layer.volume,
      loop: layer.loop,
      shuffle: layer.shuffle,
      autoNext: true,
      rev: 0,
      updatedAt: now(),
      updatedBy: user.uid,
    })
    createdLayers++
    addedTracks += safeQueue.length
    if (opts.mergeByName && !existingLayersByName.has(normKey)) {
      existingLayersByName.set(normKey, {
        id: tid, name: layer.name, kind: 'layer', order: nextLayerOrder - 1,
        queue: safeQueue, current: safeQueue[0]?.id ?? null, playing: false, position: 0, at: 0,
        volume: layer.volume, loop: layer.loop, shuffle: layer.shuffle, rev: 0, updatedAt: now(), updatedBy: user.uid,
      })
    }
  }

  return {
    createdPlaylists,
    mergedPlaylists,
    addedTracks,
    skippedDuplicates,
    createdLayers,
    mergedLayers,
    firstPlaylistId,
    warnings,
  }
}
