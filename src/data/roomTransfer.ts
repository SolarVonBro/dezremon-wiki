// Executes a parsed room/playlist import into Firestore (with optional YouTube metadata enrichment).
import { doc, serverTimestamp, setDoc } from 'firebase/firestore'
import { db } from '@/firebase'
import { addToPlaylist, createPlaylist, DEFAULT_PLAYLIST_ID, makeItem } from '@/data/rooms'
import { chunkItemsForFirestore, type ParsedImportItem, type ParsedImportLayer, type ParsedImportPlaylist } from '@/data/roomImport'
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
  /** Existing playlists in the room (used for name matching, ordering, and empty-default detection). */
  existingPlaylists: RoomPlaylist[]
  /** Existing tracks in the room (used for live playlist updates and layer ordering). */
  existingTracks: RoomTrack[]
  /** Merge into an existing playlist when names match (case-insensitive); false = always create a new playlist. */
  mergeByName: boolean
  /** Skip items whose videoId already exists in the destination playlist (or earlier in the same import batch). */
  dedupe: boolean
  /** Fetch missing titles and durations from YouTube (Data API when apiKey is set, oEmbed fallback for titles). */
  fetchMeta: boolean
  /** Replace the sole empty default «Основной» playlist with the first imported playlist instead of leaving it empty. */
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
  firstPlaylistId: string | null
  warnings: string[]
}

const normName = (s: string) => s.trim().toLocaleLowerCase('ru')

function toQueueItem(src: ParsedImportItem, user: TransferUser, meta?: { title?: string; duration?: number }): QueueItem {
  const title = src.title || meta?.title || ''
  const duration = src.duration || meta?.duration || 0
  const item = makeItem(src.videoId, title, duration, user)
  if (typeof src.start === 'number' && src.start > 0) item.start = src.start
  if (typeof src.end === 'number' && src.end !== 0) item.end = src.end
  if (typeof src.rate === 'number' && src.rate >= 0.25 && src.rate <= 2 && src.rate !== 1) item.rate = src.rate
  return item
}

function dedupeItems(items: ParsedImportItem[], existingIds: Set<string>): { kept: ParsedImportItem[]; dupes: number } {
  const seen = new Set(existingIds)
  const kept: ParsedImportItem[] = []
  let dupes = 0
  for (const it of items) {
    if (seen.has(it.videoId)) {
      dupes++
      continue
    }
    seen.add(it.videoId)
    kept.push(it)
  }
  return { kept, dupes }
}

/** Imports selected playlists (and optional extra layers) into a music room. */
export async function importIntoRoom(
  rid: string,
  user: TransferUser,
  selectedPlaylists: ParsedImportPlaylist[],
  selectedLayers: ParsedImportLayer[],
  opts: RoomImportOptions,
): Promise<RoomImportResult> {
  const warnings: string[] = []
  const metaMap = new Map<string, { title?: string; duration?: number }>()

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

  const existingByName = new Map<string, RoomPlaylist>()
  const itemsByPid = new Map<string, QueueItem[]>()
  for (const p of opts.existingPlaylists) {
    const key = normName(p.name)
    if (!existingByName.has(key)) existingByName.set(key, p)
    itemsByPid.set(p.id, [...p.items])
  }

  // Can we repurpose the room's sole empty default «Основной» playlist for the first imported playlist?
  let canReuseDefault =
    opts.replaceEmptyDefault !== false
    && selectedPlaylists.length > 0
    && opts.existingPlaylists.length === 1
    && opts.existingPlaylists[0].id === DEFAULT_PLAYLIST_ID
    && opts.existingPlaylists[0].items.length === 0

  let nextOrder = opts.existingPlaylists.reduce((m, p) => Math.max(m, p.order + 1), opts.existingPlaylists.length)
  if (canReuseDefault) nextOrder = 1

  let createdPlaylists = 0
  let mergedPlaylists = 0
  let addedTracks = 0
  let skippedDuplicates = 0
  let createdLayers = 0
  let firstPlaylistId: string | null = null
  const userName = user.displayName || user.email || 'Слушатель'

  for (let i = 0; i < selectedPlaylists.length; i++) {
    const src = selectedPlaylists[i]
    opts.onProgress?.(`Импортирую плейлист ${i + 1} / ${selectedPlaylists.length}: «${src.name}»…`)

    const match = opts.mergeByName ? existingByName.get(normName(src.name)) : undefined
    // Don't treat the empty default «Основной» as a merge target if we're going to reuse it directly.
    const existingTarget = match && !(canReuseDefault && match.id === DEFAULT_PLAYLIST_ID) ? match : undefined
    const curTargetItems = existingTarget ? (itemsByPid.get(existingTarget.id) ?? existingTarget.items) : []

    const existingIds = opts.dedupe && existingTarget
      ? new Set(curTargetItems.map((x) => x.videoId))
      : new Set<string>()
    const { kept, dupes } = opts.dedupe ? dedupeItems(src.items, existingIds) : { kept: src.items, dupes: 0 }
    skippedDuplicates += dupes

    const queueItems = kept.map((it) => toQueueItem(it, user, metaMap.get(it.videoId)))

    if (existingTarget) {
      if (queueItems.length) {
        const combined = [...curTargetItems, ...queueItems]
        const chunks = chunkItemsForFirestore(combined)
        if (chunks.length === 1) {
          const playingTracks = opts.existingTracks.filter((t) => t.playlistId === existingTarget.id).map((t) => t.id)
          await addToPlaylist(rid, existingTarget.id, user.uid, queueItems, playingTracks)
          itemsByPid.set(existingTarget.id, combined)
        } else {
          // Existing playlist would exceed Firestore 1 MiB limit: create overflow part(s)
          const overflowChunks = chunkItemsForFirestore(queueItems)
          for (let c = 0; c < overflowChunks.length; c++) {
            const partName = `${src.name} (часть ${c + 2})`
            await createPlaylist(rid, user, partName, overflowChunks[c], nextOrder++)
            createdPlaylists++
          }
          warnings.push(`Плейлист «${src.name}» превысил лимит размера Firestore — новые треки вынесены в отдельный плейлист.`)
        }
        addedTracks += queueItems.length
      }
      mergedPlaylists++
      if (!firstPlaylistId) firstPlaylistId = existingTarget.id
      continue
    }

    const chunks = chunkItemsForFirestore(queueItems)
    if (chunks.length > 1) {
      warnings.push(`Плейлист «${src.name}» разбит на ${chunks.length} частей из-за ограничения размера документа Firestore.`)
    }

    for (let c = 0; c < chunks.length; c++) {
      const partName = chunks.length > 1 ? `${src.name} (часть ${c + 1})` : src.name
      const partItems = chunks[c]

      if (canReuseDefault) {
        canReuseDefault = false
        const t = now()
        await setDoc(doc(db, 'rooms', rid, 'playlists', DEFAULT_PLAYLIST_ID), {
          name: partName,
          items: partItems,
          order: 0,
          createdBy: user.uid,
          createdByName: userName,
          createdAt: t,
          updatedAt: t,
        })
        if (!firstPlaylistId) firstPlaylistId = DEFAULT_PLAYLIST_ID
        createdPlaylists++
        addedTracks += partItems.length
      } else {
        const pid = await createPlaylist(rid, user, partName, partItems, nextOrder++)
        if (!firstPlaylistId) firstPlaylistId = pid
        createdPlaylists++
        addedTracks += partItems.length
      }
    }
  }

  // Import optional extra layers (e.g. from Dezremon Wiki room export)
  let nextLayerOrder = opts.existingTracks
    .filter((t) => t.kind !== 'main')
    .reduce((m, t) => Math.max(m, t.order + 1), 1)

  for (let i = 0; i < selectedLayers.length; i++) {
    const layer = selectedLayers[i]
    opts.onProgress?.(`Импортирую дорожку ${i + 1} / ${selectedLayers.length}: «${layer.name}»…`)
    const { kept, dupes } = opts.dedupe ? dedupeItems(layer.items, new Set()) : { kept: layer.items, dupes: 0 }
    skippedDuplicates += dupes
    const queue = kept.map((it) => toQueueItem(it, user, metaMap.get(it.videoId)))
    const safeQueue = chunkItemsForFirestore(queue)[0] ?? []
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
  }

  return {
    createdPlaylists,
    mergedPlaylists,
    addedTracks,
    skippedDuplicates,
    createdLayers,
    firstPlaylistId,
    warnings,
  }
}
