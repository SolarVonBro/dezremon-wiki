// Local IndexedDB storage (for GM full dataset + master-only images) and
// Foundry FilePicker static cache (for player-safe public-data.json + player-visible images).

import {
  CACHE_DIR_ROOT,
  FIREBASE_CONFIG,
  MODULE_ID,
  SOCKET_NAME,
  extFromMime,
  parseConnectionKey,
  parseWorldId,
} from './constants.mjs'
import {
  downloadWorldImageBlob,
  exchangeRefreshToken,
  pullWorldFromFirestore,
} from './firebase-rest.mjs'
import { stripSecretBlocks } from './html-cleaner.mjs'
import { buildPlayerSafeDataset, isPlayerVisibleRow } from './renderer.mjs'

const IDB_NAME = 'dezremon-wiki-sync-db'
const IDB_VER = 1

let dbPromise = null
const blobUrlCache = new Map() // `${worldId}/${imageId}` -> objectURL

function withTimeout(promise, ms, label) {
  let timer = null
  return Promise.race([
    promise.finally(() => { if (timer) clearTimeout(timer) }),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Таймаут (${Math.round(ms / 1000)}с): ${label}`)), ms)
    }),
  ])
}

function resetDbHandle() {
  dbPromise = null
}

function openDb() {
  if (dbPromise) return dbPromise
  dbPromise = withTimeout(
    new Promise((resolve, reject) => {
      const req = indexedDB.open(IDB_NAME, IDB_VER)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains('datasets')) db.createObjectStore('datasets')
        if (!db.objectStoreNames.contains('images')) db.createObjectStore('images')
      }
      req.onblocked = () => {
        resetDbHandle()
        reject(new Error('IndexedDB заблокирован другой вкладкой Foundry.'))
      }
      req.onsuccess = () => {
        const db = req.result
        db.onversionchange = () => { try { db.close() } catch { /* ignore */ }; resetDbHandle() }
        db.onclose = () => resetDbHandle()
        resolve(db)
      }
      req.onerror = () => {
        resetDbHandle()
        reject(req.error || new Error('Ошибка открытия IndexedDB'))
      }
    }),
    10_000,
    'открытие IndexedDB',
  ).catch((err) => {
    resetDbHandle()
    throw err
  })
  return dbPromise
}

async function idbGet(store, key) {
  const db = await openDb()
  return withTimeout(
    new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(store, 'readonly')
        const req = tx.objectStore(store).get(key)
        req.onsuccess = () => resolve(req.result ?? null)
        req.onerror = () => reject(req.error || new Error('Ошибка чтения IndexedDB'))
        tx.onabort = () => reject(tx.error || new Error('Чтение IndexedDB прервано'))
      } catch (err) {
        resetDbHandle()
        reject(err)
      }
    }),
    10_000,
    `чтение IndexedDB (${store})`,
  )
}

async function idbPut(store, key, val) {
  const db = await openDb()
  return withTimeout(
    new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(store, 'readwrite')
        const req = tx.objectStore(store).put(val, key)
        req.onerror = () => reject(req.error || new Error('Ошибка записи IndexedDB'))
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error || new Error('Ошибка транзакции IndexedDB'))
        tx.onabort = () => reject(tx.error || new Error('Транзакция IndexedDB прервана (возможно, нехватка места или блокировка)'))
      } catch (err) {
        resetDbHandle()
        reject(err)
      }
    }),
    15_000,
    `запись IndexedDB (${store})`,
  )
}

export async function clearLocalCache() {
  for (const u of blobUrlCache.values()) {
    try { URL.revokeObjectURL(u) } catch { /* ignore */ }
  }
  blobUrlCache.clear()
  const db = await openDb()
  await withTimeout(
    new Promise((resolve, reject) => {
      const tx = db.transaction(['datasets', 'images'], 'readwrite')
      tx.objectStore('datasets').clear()
      tx.objectStore('images').clear()
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error || new Error('Очистка IndexedDB прервана'))
    }),
    10_000,
    'очистка IndexedDB',
  )
}

export async function saveGmDataset(worldId, dataset) {
  try {
    await idbPut('datasets', `gm:${worldId}`, dataset)
  } catch (err) {
    // Retry once after resetting a potentially stale/closed IDB handle
    resetDbHandle()
    await idbPut('datasets', `gm:${worldId}`, dataset).catch((err2) => {
      console.warn(`[${MODULE_ID}] saveGmDataset failed after retry:`, err2 || err)
      throw err2 || err
    })
  }
}

export async function loadGmDataset(worldId) {
  if (!worldId) return null
  return idbGet('datasets', `gm:${worldId}`).catch(() => null)
}

export async function saveLocalImageBlob(worldId, imageId, blob) {
  const k = `${worldId}/${imageId}`
  await idbPut('images', k, blob)
  if (!blobUrlCache.has(k)) {
    blobUrlCache.set(k, URL.createObjectURL(blob))
  }
  return blobUrlCache.get(k)
}

export async function getLocalImageBlob(worldId, imageId) {
  return idbGet('images', `${worldId}/${imageId}`).catch(() => null)
}

export async function getLocalImageUrl(worldId, imageId) {
  const k = `${worldId}/${imageId}`
  if (blobUrlCache.has(k)) return blobUrlCache.get(k)
  const blob = await getLocalImageBlob(worldId, imageId)
  if (!blob) return null
  const url = URL.createObjectURL(blob)
  blobUrlCache.set(k, url)
  return url
}

// ---------- Foundry FilePicker helpers ----------

function fpClass() {
  const v13 = typeof foundry !== 'undefined' ? foundry?.applications?.apps?.FilePicker?.implementation : null
  if (v13) return v13
  if (typeof FilePicker !== 'undefined') return FilePicker
  throw new Error('Foundry FilePicker недоступен.')
}

async function ensureFoundryDir(relPath) {
  const FP = fpClass()
  const parts = relPath.split('/').filter(Boolean)
  let acc = ''
  for (const part of parts) {
    acc = acc ? `${acc}/${part}` : part
    try {
      await FP.createDirectory('data', acc)
    } catch (err) {
      const msg = String(err?.message || err || '')
      if (!/EEXIST|already exists|существует/i.test(msg)) {
        // Ignore if directory already exists and browse succeeds
        const check = await FP.browse('data', acc).catch(() => null)
        if (!check) throw err
      }
    }
  }
}

async function browseExistingImages(imagesDir) {
  const FP = fpClass()
  const existing = new Map() // imageId -> relative path
  try {
    const res = await FP.browse('data', imagesDir)
    for (const filePath of res?.files || []) {
      const base = filePath.split('/').pop() || ''
      const dot = base.lastIndexOf('.')
      if (dot > 0) existing.set(base.slice(0, dot), filePath)
    }
  } catch {
    // Directory may not exist yet
  }
  return existing
}

async function uploadToFoundry(dir, filename, blobOrString, mime = 'application/octet-stream') {
  const FP = fpClass()
  const file = blobOrString instanceof Blob
    ? new File([blobOrString], filename, { type: blobOrString.type || mime })
    : new File([blobOrString], filename, { type: mime })
  const res = await withTimeout(
    FP.upload('data', dir, file, {}, { notify: false }),
    30_000,
    `загрузка файла ${filename} в Foundry`,
  )
  return res?.path || `${dir}/${filename}`
}

async function mapPool(items, concurrency, fn) {
  let idx = 0
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++
      await fn(items[i], i)
    }
  })
  await Promise.all(workers)
}

// ---------- In-memory runtime state ----------

const state = {
  dataset: null,
  loadedWorldId: '',
  loadedSyncedAt: 0,
  loadingPromise: null,
  /** In-memory auth session for GM (never persisted in world settings). */
  auth: null,
}

export function getSyncMeta() {
  try {
    return game.settings.get(MODULE_ID, 'syncMeta') || {}
  } catch {
    return {}
  }
}

export function getRevealedIds() {
  const meta = getSyncMeta()
  return Array.isArray(meta.revealedIds) ? meta.revealedIds : []
}

export function getActiveDataset() {
  return state.dataset
}

export function getGmCredentials() {
  const rawKey = String(game.settings.get(MODULE_ID, 'connectionKey') || '').trim()
  const parsed = rawKey ? parseConnectionKey(rawKey) : null
  const manualWorldId = parseWorldId(game.settings.get(MODULE_ID, 'worldId') || '')
  const manualRefresh = String(game.settings.get(MODULE_ID, 'refreshToken') || '').trim()
  const siteUrl = parsed?.siteUrl || String(game.settings.get(MODULE_ID, 'siteUrl') || FIREBASE_CONFIG.defaultSiteUrl)
  return {
    worldId: parsed?.worldId || manualWorldId,
    refreshToken: parsed?.refreshToken || manualRefresh,
    siteUrl,
  }
}

async function getFreshAuth(refreshToken) {
  if (!refreshToken) return { idToken: '', uid: '' }
  if (state.auth && state.auth.refreshToken === refreshToken && Date.now() < state.auth.expiresAt) {
    return state.auth
  }
  const fresh = await exchangeRefreshToken(refreshToken)
  state.auth = fresh
  return fresh
}

/** Loads the cached dataset appropriate for the current user (GM gets full IndexedDB copy; players get public-data.json). */
export async function loadDataset({ forceReload = false } = {}) {
  const meta = getSyncMeta()
  const isGM = Boolean(game.user?.isGM)

  if (!forceReload && state.dataset && state.loadedWorldId === (meta.worldId || '') && state.loadedSyncedAt === (meta.syncedAt || 0)) {
    return state.dataset
  }
  if (state.loadingPromise && !forceReload) return state.loadingPromise

  state.loadingPromise = (async () => {
    try {
      if (isGM) {
        const creds = getGmCredentials()
        const wid = meta.worldId || creds.worldId
        if (wid) {
          const gmData = await loadGmDataset(wid)
          if (gmData) {
            state.dataset = gmData
            state.loadedWorldId = wid
            state.loadedSyncedAt = gmData.syncedAt || meta.syncedAt || 0
            return gmData
          }
        }
      }
      if (meta.publicDataPath) {
        const url = `${meta.publicDataPath}?v=${encodeURIComponent(meta.syncedAt || Date.now())}`
        const res = await fetch(url, { cache: 'no-store' })
        if (res.ok) {
          const pubData = await res.json()
          state.dataset = pubData
          state.loadedWorldId = meta.worldId || pubData?.world?.id || ''
          state.loadedSyncedAt = meta.syncedAt || pubData?.syncedAt || 0
          return pubData
        }
      }
      state.dataset = null
      return null
    } finally {
      state.loadingPromise = null
    }
  })()

  return state.loadingPromise
}

/**
 * Full GM sync from Dezremon Wiki -> IndexedDB + Foundry Data static cache.
 * Downloads only images not already present locally/on disk.
 */
export async function syncWorldFromWiki({ onProgress = () => {} } = {}) {
  if (!game.user?.isGM) throw new Error('Синхронизация доступна только Мастеру (GM).')
  const { worldId, refreshToken, siteUrl } = getGmCredentials()
  if (!worldId) {
    throw new Error('Не указан мир для синхронизации. Откройте настройки подключения и вставьте ключ из Вики или ID мира.')
  }

  onProgress('Авторизация…', 1, 100)
  const { idToken, uid } = await getFreshAuth(refreshToken)

  const dataset = await pullWorldFromFirestore({
    worldId,
    idToken,
    uid,
    siteUrl,
    onProgress,
  })

  // Prepare Foundry Data folders for player-visible images + public-data.json
  const worldDir = `${CACHE_DIR_ROOT}/${worldId}`
  const imagesDir = `${worldDir}/images`
  onProgress('Подготовка кэша Foundry…', 52, 100)
  await ensureFoundryDir(imagesDir)

  const existingDiskImages = await browseExistingImages(imagesDir)
  const revealed = new Set(getRevealedIds())

  // Determine which images belong to revealed entities (excluding secret blocks)
  const revealedImgIds = new Set()
  for (const e of dataset.entities) {
    if (!revealed.has(e.id)) continue
    if (e.imageId) revealedImgIds.add(e.imageId)
    if (e.headerImageId) revealedImgIds.add(e.headerImageId)
    if (e.fields?.mapImageId) revealedImgIds.add(e.fields.mapImageId)
    const cleanHtml = stripSecretBlocks(dataset.bodiesById?.[e.id] || '')
    cleanHtml.replace(/data-image-id\s*=\s*["']([^"']+)["']/gi, (_, id) => { if (id) revealedImgIds.add(id); return '' })
  }

  const metas = Object.values(dataset.imageMetas)
  let doneImgs = 0
  await mapPool(metas, 4, async (m) => {
    const shouldBePublic = isPlayerVisibleRow(m) || revealedImgIds.has(m.id)
    try {
      if (shouldBePublic) {
        if (existingDiskImages.has(m.id)) {
          dataset.imagePaths[m.id] = existingDiskImages.get(m.id)
        } else {
          // Check local GM IDB first before hitting Firestore chunks
          let blob = await getLocalImageBlob(worldId, m.id)
          if (!blob) {
            const dl = await downloadWorldImageBlob(worldId, m, idToken)
            blob = dl.blob
          }
          const filename = `${m.id}.${extFromMime(m.mime || blob.type)}`
          const uploadedPath = await uploadToFoundry(imagesDir, filename, blob, m.mime || 'image/webp')
          dataset.imagePaths[m.id] = uploadedPath
        }
      } else {
        // Master-only image: keep strictly in GM's private IndexedDB (never exposed in public Foundry Data/)
        const local = await getLocalImageBlob(worldId, m.id)
        if (!local) {
          const dl = await downloadWorldImageBlob(worldId, m, idToken)
          await saveLocalImageBlob(worldId, m.id, dl.blob)
        }
      }
    } catch (err) {
      console.warn(`[${MODULE_ID}] Failed to cache image ${m.id}:`, err)
    }
    doneImgs++
    onProgress(`Изображения: ${doneImgs} / ${metas.length}`, Math.round(55 + (doneImgs / Math.max(1, metas.length)) * 35), 100)
  })

  // Strip redundant base64 thumbs for images already stored on Foundry disk — shrinks GM IndexedDB payload ~10x
  for (const id of Object.keys(dataset.imagePaths || {})) {
    if (dataset.imageMetas?.[id]?.thumb) {
      dataset.imageMetas[id].thumb = ''
    }
  }

  // Save GM full dataset in private IndexedDB (non-fatal if browser IDB is temporarily locked)
  onProgress('Сохранение локального кэша…', 92, 100)
  try {
    await saveGmDataset(worldId, dataset)
  } catch (err) {
    console.warn(`[${MODULE_ID}] Local IndexedDB cache save skipped:`, err)
    ui?.notifications?.warn?.(`Локальный кэш IndexedDB не обновился (${err?.message || err}), данные оставлены в памяти до перезагрузки.`)
  }

  // Build & upload strictly player-safe JSON snapshot
  onProgress('Запись public-data.json…', 95, 100)
  const publicDataset = buildPlayerSafeDataset(dataset, { revealedIds: [...revealed] })
  const publicDataPath = await uploadToFoundry(
    worldDir,
    'public-data.json',
    JSON.stringify(publicDataset),
    'application/json',
  )

  onProgress('Обновление настроек мира…', 98, 100)
  const nextMeta = {
    worldId: dataset.world.id,
    worldName: dataset.world.name,
    syncedAt: dataset.syncedAt,
    publicDataPath,
    entityCount: dataset.entities.length,
    publicEntityCount: publicDataset.entities.length,
    siteUrl: dataset.siteUrl,
    revealedIds: [...revealed],
  }
  await withTimeout(game.settings.set(MODULE_ID, 'syncMeta', nextMeta), 15_000, 'сохранение syncMeta')

  state.dataset = dataset
  state.loadedWorldId = dataset.world.id
  state.loadedSyncedAt = dataset.syncedAt

  // Notify connected clients to refresh their cached public-data.json
  game.socket?.emit(SOCKET_NAME, { action: 'synced', syncedAt: dataset.syncedAt })
  onProgress('Готово!', 100, 100)
  return dataset
}

/**
 * Ensures images used in a specific entity's player-safe copy are uploaded to Foundry Data/
 * (used right before GM clicks "Показать игрокам" or toggles "Открыть для игроков" on a master-only entity).
 */
export async function ensureEntityImagesPublic(dataset, entityId) {
  if (!game.user?.isGM || !dataset?.world?.id) return
  const e = (dataset.entities || []).find((x) => x.id === entityId)
  if (!e) return
  const worldId = dataset.world.id
  const imagesDir = `${CACHE_DIR_ROOT}/${worldId}/images`

  const needed = new Set()
  if (e.imageId) needed.add(e.imageId)
  if (e.headerImageId) needed.add(e.headerImageId)
  if (e.fields?.mapImageId) needed.add(e.fields.mapImageId)
  const cleanHtml = stripSecretBlocks(dataset.bodiesById?.[e.id] || '')
  cleanHtml.replace(/data-image-id\s*=\s*["']([^"']+)["']/gi, (_, id) => { if (id) needed.add(id); return '' })

  const missing = [...needed].filter((id) => !dataset.imagePaths?.[id])
  if (!missing.length) return

  await ensureFoundryDir(imagesDir)
  let changed = false
  for (const imgId of missing) {
    const meta = dataset.imageMetas?.[imgId]
    let blob = await getLocalImageBlob(worldId, imgId)
    if (!blob && meta) {
      try {
        const { refreshToken } = getGmCredentials()
        const { idToken } = await getFreshAuth(refreshToken)
        const dl = await downloadWorldImageBlob(worldId, meta, idToken)
        blob = dl.blob
      } catch { /* ignore */ }
    }
    if (!blob) continue
    const ext = extFromMime(meta?.mime || blob.type)
    const path = await uploadToFoundry(imagesDir, `${imgId}.${ext}`, blob, meta?.mime || blob.type || 'image/webp')
    dataset.imagePaths[imgId] = path
    changed = true
  }
  if (changed) {
    await saveGmDataset(worldId, dataset)
  }
}

/**
 * Ensures a single image (including master-only NPC portraits & tokens) is uploaded to Foundry Data
 * so `Actor.img` and `prototypeToken.texture.src` render reliably for everyone in Foundry scenes.
 */
export async function ensureImageUploadedToFoundry(dataset, imageId) {
  if (!game.user?.isGM || !dataset?.world?.id || !imageId) return ''
  if (dataset.imagePaths?.[imageId]) return dataset.imagePaths[imageId]
  const worldId = dataset.world.id
  const artDir = `${CACHE_DIR_ROOT}/${worldId}/npc-art`
  await ensureFoundryDir(artDir)
  const existing = await browseExistingImages(artDir)
  if (existing.has(imageId)) return existing.get(imageId)

  const meta = dataset.imageMetas?.[imageId]
  let blob = await getLocalImageBlob(worldId, imageId)
  if (!blob && meta) {
    try {
      const { refreshToken } = getGmCredentials()
      const { idToken } = await getFreshAuth(refreshToken)
      const dl = await downloadWorldImageBlob(worldId, meta, idToken)
      blob = dl.blob
      await saveLocalImageBlob(worldId, imageId, blob)
    } catch { /* ignore */ }
  }
  if (!blob) return ''
  const ext = extFromMime(meta?.mime || blob.type)
  return uploadToFoundry(artDir, `${imageId}.${ext}`, blob, meta?.mime || blob.type || 'image/webp')
}

/** Toggles whether a master-only entity is visible to players in Foundry's Wiki Browser and republishes public-data.json. */
export async function toggleEntityRevealed(entityId) {
  if (!game.user?.isGM) return false
  const dataset = await loadDataset()
  if (!dataset) return false

  const meta = getSyncMeta()
  const set = new Set(Array.isArray(meta.revealedIds) ? meta.revealedIds : [])
  const nowRevealed = !set.has(entityId)
  if (nowRevealed) {
    set.add(entityId)
    await ensureEntityImagesPublic(dataset, entityId)
  } else {
    set.delete(entityId)
  }

  const revealedIds = [...set]
  const worldDir = `${CACHE_DIR_ROOT}/${dataset.world.id}`
  await ensureFoundryDir(worldDir)
  const publicDataset = buildPlayerSafeDataset(dataset, { revealedIds })
  const syncedAt = Date.now()
  const publicDataPath = await uploadToFoundry(
    worldDir,
    'public-data.json',
    JSON.stringify(publicDataset),
    'application/json',
  )

  await game.settings.set(MODULE_ID, 'syncMeta', {
    ...meta,
    syncedAt,
    publicDataPath,
    publicEntityCount: publicDataset.entities.length,
    revealedIds,
  })
  state.loadedSyncedAt = syncedAt
  game.socket?.emit(SOCKET_NAME, { action: 'synced', syncedAt })
  return nowRevealed
}
