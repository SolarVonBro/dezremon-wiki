// Zero-dependency Firebase Auth & Firestore REST API client for Foundry VTT.
// Works on any Foundry host (Electron, localhost, LAN, VPS, Forge) without Firebase SDK bundling.

import {
  EXCLUDED_ENTITY_TYPES,
  FIREBASE_CONFIG,
  extFromMime,
  isEntityTypeAllowed,
} from './constants.mjs'

const FS_BASE = `https://firestore.googleapis.com/v1/projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents`

// ---------- Firestore REST value decoder ----------

export function decodeFsValue(v) {
  if (!v || typeof v !== 'object') return null
  if ('nullValue' in v) return null
  if ('booleanValue' in v) return Boolean(v.booleanValue)
  if ('integerValue' in v) return Number(v.integerValue)
  if ('doubleValue' in v) return Number(v.doubleValue)
  if ('stringValue' in v) return String(v.stringValue)
  if ('timestampValue' in v) return Date.parse(v.timestampValue) || 0
  if ('bytesValue' in v) return String(v.bytesValue) // base64 string
  if ('arrayValue' in v) {
    const vals = v.arrayValue?.values
    return Array.isArray(vals) ? vals.map(decodeFsValue) : []
  }
  if ('mapValue' in v) {
    return decodeFsFields(v.mapValue?.fields)
  }
  if ('geoPointValue' in v) return v.geoPointValue
  if ('referenceValue' in v) return v.referenceValue
  return null
}

export function decodeFsFields(fields) {
  const out = {}
  if (!fields || typeof fields !== 'object') return out
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFsValue(v)
  }
  return out
}

export function docIdFromName(name) {
  const s = String(name || '')
  const idx = s.lastIndexOf('/')
  return idx >= 0 ? s.slice(idx + 1) : s
}

export function base64ToUint8Array(b64) {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

// ---------- Firebase Auth REST ----------

export async function signInWithEmailPassword(email, password) {
  const res = await fetchWithTimeout(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(FIREBASE_CONFIG.apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim(), password, returnSecureToken: true }),
    },
    20_000,
  )
  const j = await res.json().catch(() => null)
  if (!res.ok || !j?.idToken) {
    const code = j?.error?.message || `HTTP ${res.status}`
    throw new Error(humanizeAuthError(code))
  }
  return {
    idToken: j.idToken,
    refreshToken: j.refreshToken,
    uid: j.localId,
    email: j.email || email.trim(),
    expiresAt: Date.now() + (Number(j.expiresIn) || 3600) * 1000 - 60_000,
  }
}

export async function exchangeRefreshToken(refreshToken) {
  const params = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken.trim(),
  })
  const res = await fetchWithTimeout(
    `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(FIREBASE_CONFIG.apiKey)}`,
    {
      method: 'POST',
      body: params,
    },
    20_000,
  )
  const j = await res.json().catch(() => null)
  if (!res.ok || !j?.id_token) {
    const code = j?.error?.message || `HTTP ${res.status}`
    throw new Error(humanizeAuthError(code))
  }
  return {
    idToken: j.id_token,
    refreshToken: j.refresh_token || refreshToken.trim(),
    uid: j.user_id,
    expiresAt: Date.now() + (Number(j.expires_in) || 3600) * 1000 - 60_000,
  }
}

function humanizeAuthError(code) {
  const c = String(code || '')
  if (/INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD|EMAIL_NOT_FOUND/i.test(c)) {
    return 'Неверный email или пароль от Вики.'
  }
  if (/TOKEN_EXPIRED|INVALID_REFRESH_TOKEN|USER_DISABLED|USER_NOT_FOUND/i.test(c)) {
    return 'Ключ подключения устарел или недействителен. Скопируйте свежий ключ в настройках мира на сайте.'
  }
  if (/TOO_MANY_ATTEMPTS/i.test(c)) {
    return 'Слишком много попыток входа. Попробуйте через пару минут.'
  }
  return `Ошибка авторизации Firebase: ${c}`
}

// ---------- Firestore REST helpers ----------

async function fetchWithTimeout(url, init = {}, timeoutMs = 30_000) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(new Error(`Таймаут запроса к Firebase (${Math.round(timeoutMs / 1000)}с)`)), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: ctrl.signal })
  } finally {
    clearTimeout(timer)
  }
}

async function fsFetch(path, { idToken = '', method = 'GET', body } = {}) {
  const headers = {}
  if (idToken) headers.Authorization = `Bearer ${idToken}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetchWithTimeout(`${FS_BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (res.status === 404) return null
  const j = await res.json().catch(() => null)
  if (!res.ok) {
    const msg = j?.error?.message || j?.[0]?.error?.message || `HTTP ${res.status}`
    if (res.status === 403 || /PERMISSION_DENIED/i.test(msg)) {
      throw new Error('Нет доступа к миру (PERMISSION_DENIED). Проверьте ключ подключения или права участника мира.')
    }
    throw new Error(`Firestore: ${msg}`)
  }
  return j
}

export async function fsGetDoc(docPath, idToken = '') {
  const raw = await fsFetch(`/${docPath}`, { idToken })
  if (!raw || !raw.fields) return null
  return { id: docIdFromName(raw.name), ...decodeFsFields(raw.fields) }
}

/** Full paginated list of a subcollection under worlds/{wid}/{collection} (for masters/admins). */
export async function fsListCollection(wid, collName, idToken = '') {
  const out = new Map()
  let pageToken = ''
  do {
    const q = new URLSearchParams({ pageSize: '300' })
    if (pageToken) q.set('pageToken', pageToken)
    const res = await fsFetch(`/worlds/${encodeURIComponent(wid)}/${encodeURIComponent(collName)}?${q.toString()}`, { idToken })
    const docs = res?.documents ?? []
    for (const d of docs) {
      const id = docIdFromName(d.name)
      out.set(id, { id, ...decodeFsFields(d.fields) })
    }
    pageToken = res?.nextPageToken || ''
  } while (pageToken)
  return out
}

/** Role-aware structuredQuery reader for non-masters (players & public guests). */
async function fsQueryBranch(wid, collName, whereFilter, idToken = '') {
  const rows = await fsFetch(`/worlds/${encodeURIComponent(wid)}:runQuery`, {
    idToken,
    method: 'POST',
    body: {
      structuredQuery: {
        from: [{ collectionId: collName }],
        where: whereFilter,
      },
    },
  })
  const out = new Map()
  for (const item of Array.isArray(rows) ? rows : []) {
    if (!item?.document) continue
    const id = docIdFromName(item.document.name)
    out.set(id, { id, ...decodeFsFields(item.document.fields) })
  }
  return out
}

export async function fsReadWorldCollection(wid, collName, { idToken = '', uid = '', isMaster = false, isMember = false }) {
  if (isMaster) return fsListCollection(wid, collName, idToken)
  const merged = new Map()
  const branches = isMember && uid
    ? [
        {
          fieldFilter: {
            field: { fieldPath: 'visibility' },
            op: 'IN',
            value: { arrayValue: { values: [{ stringValue: 'public' }, { stringValue: 'members' }] } },
          },
        },
        {
          fieldFilter: {
            field: { fieldPath: 'allowedUids' },
            op: 'ARRAY_CONTAINS',
            value: { stringValue: uid },
          },
        },
        {
          fieldFilter: {
            field: { fieldPath: 'createdBy' },
            op: 'EQUAL',
            value: { stringValue: uid },
          },
        },
      ]
    : [
        {
          fieldFilter: {
            field: { fieldPath: 'visibility' },
            op: 'EQUAL',
            value: { stringValue: 'public' },
          },
        },
      ]

  const results = await Promise.all(branches.map((f) => fsQueryBranch(wid, collName, f, idToken).catch(() => new Map())))
  for (const map of results) {
    for (const [id, doc] of map) merged.set(id, doc)
  }
  return merged
}

/** Downloads and reassembles binary image chunks from worlds/{wid}/imageChunks/{id}_{n}. */
export async function downloadWorldImageBlob(wid, imageMeta, idToken = '') {
  const count = Math.max(1, Number(imageMeta.chunkCount) || 1)
  const parts = []
  let total = 0
  for (let i = 0; i < count; i++) {
    const chunkDoc = await fsGetDoc(`worlds/${encodeURIComponent(wid)}/imageChunks/${encodeURIComponent(`${imageMeta.id}_${i}`)}`, idToken)
    if (!chunkDoc?.data) throw new Error(`Не хватает части ${i} изображения ${imageMeta.id}`)
    const bytes = base64ToUint8Array(chunkDoc.data)
    parts.push(bytes)
    total += bytes.length
  }
  const merged = new Uint8Array(total)
  let off = 0
  for (const p of parts) {
    merged.set(p, off)
    off += p.length
  }
  const mime = imageMeta.mime || 'image/webp'
  return { blob: new Blob([merged], { type: mime }), mime, ext: extFromMime(mime) }
}

/** Collects every imageId actually referenced by the included entities & their content. */
export function collectReferencedImageIds(entities, textsById, rows) {
  const ids = new Set()
  const scanHtml = (html) => {
    if (!html || typeof html !== 'string') return
    html.replace(/data-image-id\s*=\s*["']([^"']+)["']/gi, (_, id) => {
      if (id) ids.add(id)
      return ''
    })
  }
  for (const e of entities) {
    if (e.imageId) ids.add(e.imageId)
    if (e.headerImageId) ids.add(e.headerImageId)
    if (e.fields?.mapImageId) ids.add(e.fields.mapImageId)
    scanHtml(textsById[e.id])
  }
  for (const p of rows.posts || []) scanHtml(p.html)
  for (const q of rows.questElements || []) scanHtml(q.html)
  for (const er of rows.timelineEras || []) scanHtml(er.html)
  for (const el of rows.timelineElements || []) scanHtml(el.html)
  for (const m of rows.mapMarkers || []) scanHtml(m.html)
  for (const l of rows.mapLayers || []) { if (l.imageId) ids.add(l.imageId) }
  return [...ids]
}

/**
 * Full world sync pull from Firestore REST API.
 * Strictly filters out disabled types and EXCLUDED_ENTITY_TYPES (attribute_template, calendar, tag, dice_roll).
 * Reads `tag` documents ONLY as lightweight metadata (name + color) for search filtering & pills.
 */
export async function pullWorldFromFirestore({
  worldId,
  idToken = '',
  uid = '',
  siteUrl = FIREBASE_CONFIG.defaultSiteUrl,
  onProgress = () => {},
}) {
  onProgress('Подключение к миру…', 2, 100)
  const worldDoc = await fsGetDoc(`worlds/${encodeURIComponent(worldId)}`, idToken)
  if (!worldDoc) {
    throw new Error(`Мир «${worldId}» не найден или у вас нет доступа к нему.`)
  }

  let role = null
  if (uid && FIREBASE_CONFIG.serviceAdminUids.includes(uid)) {
    role = 'owner'
  } else if (uid) {
    const memberDoc = await fsGetDoc(`worlds/${encodeURIComponent(worldId)}/members/${encodeURIComponent(uid)}`, idToken).catch(() => null)
    role = memberDoc?.role || null
  }
  const isMaster = role === 'owner' || role === 'master'
  const isMember = Boolean(role)
  const ctx = { idToken, uid, isMaster, isMember }

  const disabledTypes = Array.isArray(worldDoc.settings?.disabledTypes) ? worldDoc.settings.disabledTypes : []
  const customTypes = Array.isArray(worldDoc.settings?.customTypes) ? worldDoc.settings.customTypes : []

  const collections = [
    'entities',
    'bodies',
    ...(isMaster ? ['secrets'] : []),
    'posts',
    'relations',
    'orgMembers',
    'inventory',
    'entityAbilities',
    'questElements',
    'timelineEras',
    'timelineElements',
    'mapLayers',
    'mapMarkers',
    'messages',
    'images',
  ]

  const raw = {}
  for (let i = 0; i < collections.length; i++) {
    const name = collections[i]
    onProgress(`Загрузка ${name}…`, Math.round(5 + (i / collections.length) * 45), 100)
    try {
      raw[name] = await fsReadWorldCollection(worldId, name, ctx)
    } catch {
      raw[name] = new Map()
    }
  }

  // Extract tag metadata ONLY for filtering & badges; tags are NEVER included as entities!
  const tagsById = {}
  const entities = []
  for (const e of raw.entities.values()) {
    if (e.deleted) continue
    if (e.type === 'tag') {
      tagsById[e.id] = {
        id: e.id,
        name: String(e.name || 'Тег'),
        colour: String(e.fields?.colour || ''),
        visibility: e.visibility || 'members',
      }
      continue
    }
    if (EXCLUDED_ENTITY_TYPES.has(e.type)) continue
    if (!isEntityTypeAllowed(e.type, disabledTypes)) continue
    entities.push({
      id: e.id,
      type: e.type,
      name: String(e.name || 'Без названия'),
      kind: String(e.kind || ''),
      parentId: e.parentId || null,
      imageId: e.imageId || null,
      headerImageId: e.headerImageId || null,
      tagIds: Array.isArray(e.tagIds) ? e.tagIds : [],
      aliases: Array.isArray(e.aliases) ? e.aliases : [],
      fields: e.fields && typeof e.fields === 'object' ? e.fields : {},
      attributes: Array.isArray(e.attributes) ? e.attributes : [],
      links: Array.isArray(e.links) ? e.links : [],
      excerpt: String(e.excerpt || ''),
      tooltip: String(e.tooltip || ''),
      mentions: Array.isArray(e.mentions) ? e.mentions : [],
      visibility: e.visibility || 'members',
      hasSecrets: Boolean(e.hasSecrets),
      isTemplate: Boolean(e.isTemplate),
      updatedAt: Number(e.updatedAt) || 0,
      createdAt: Number(e.createdAt) || 0,
    })
  }

  const allowedIds = new Set(entities.map((e) => e.id))

  // Build readable bodies + master secrets separately
  const bodiesById = {}
  const secretsById = {}
  const fullHtmlById = {}
  for (const e of entities) {
    const bodyHtml = String(raw.bodies?.get(e.id)?.html || '')
    bodiesById[e.id] = bodyHtml
    const sec = isMaster ? raw.secrets?.get(e.id) : null
    if (sec) {
      secretsById[e.id] = {
        html: String(sec.html || ''),
        attributes: Array.isArray(sec.attributes) ? sec.attributes : [],
        gmNotes: String(sec.gmNotes || ''),
      }
      fullHtmlById[e.id] = String(sec.html || bodyHtml)
    } else {
      fullHtmlById[e.id] = bodyHtml
    }
  }

  const aliveValues = (map, filterFn) =>
    [...(map?.values() || [])].filter((x) => !x.deleted && filterFn(x))

  const rows = {
    posts: aliveValues(raw.posts, (x) => allowedIds.has(x.entityId)),
    relations: aliveValues(raw.relations, (x) => allowedIds.has(x.sourceId) && allowedIds.has(x.targetId)),
    orgMembers: aliveValues(raw.orgMembers, (x) => allowedIds.has(x.organisationId) || allowedIds.has(x.characterId)),
    inventory: aliveValues(raw.inventory, (x) => allowedIds.has(x.ownerId)),
    entityAbilities: aliveValues(raw.entityAbilities, (x) => allowedIds.has(x.entityId)),
    questElements: aliveValues(raw.questElements, (x) => allowedIds.has(x.questId)),
    timelineEras: aliveValues(raw.timelineEras, (x) => allowedIds.has(x.timelineId)),
    timelineElements: aliveValues(raw.timelineElements, (x) => allowedIds.has(x.timelineId)),
    mapLayers: aliveValues(raw.mapLayers, (x) => allowedIds.has(x.mapId)),
    mapMarkers: aliveValues(raw.mapMarkers, (x) => allowedIds.has(x.mapId)),
    messages: aliveValues(raw.messages, (x) => allowedIds.has(x.conversationId)),
  }

  // Admin-only PF2e NPC Studio records (firestore.rules enforces `allow read: if isAdmin()`).
  // Regular masters and players never receive pf2eNpcs or pf2eNpcsAccess.
  let pf2eNpcsAccess = false
  let pf2eNpcs = []
  if (isMaster && uid && FIREBASE_CONFIG.serviceAdminUids.includes(uid)) {
    onProgress('Загрузка PF2e NPC…', 50, 100)
    try {
      const npcMap = await fsListCollection(worldId, 'pf2eNpcs', idToken)
      pf2eNpcsAccess = true
      pf2eNpcs = [...npcMap.values()].sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
    } catch {
      pf2eNpcsAccess = false
      pf2eNpcs = []
    }
  }

  // Filter image metadata to referenced, non-deleted images (including admin PF2e NPC portraits & tokens)
  const refImgIdSet = new Set(collectReferencedImageIds(entities, fullHtmlById, rows))
  for (const n of pf2eNpcs) {
    if (n?.portraitImageId) refImgIdSet.add(n.portraitImageId)
    if (n?.tokenImageId) refImgIdSet.add(n.tokenImageId)
  }
  const refImgIds = [...refImgIdSet]
  const imageMetas = {}
  for (const id of refImgIds) {
    const m = raw.images?.get(id)
    if (m && !m.deleted) {
      imageMetas[id] = {
        id: m.id,
        name: String(m.name || id),
        mime: String(m.mime || 'image/webp'),
        width: Number(m.width) || 0,
        height: Number(m.height) || 0,
        chunkCount: Math.max(1, Number(m.chunkCount) || 1),
        thumb: String(m.thumb || ''),
        visibility: m.visibility || 'members',
      }
    }
  }

  return {
    schemaVersion: 1,
    world: {
      id: worldId,
      name: String(worldDoc.name || 'Мир'),
      description: String(worldDoc.description || ''),
      isPublic: Boolean(worldDoc.isPublic),
      disabledTypes,
      customTypes,
    },
    siteUrl: siteUrl || FIREBASE_CONFIG.defaultSiteUrl,
    syncedAt: Date.now(),
    syncedAsMaster: isMaster,
    tagsById,
    entities,
    bodiesById,
    secretsById,
    rows,
    imageMetas,
    imagePaths: {}, // imageId -> relative Foundry static URL (for player-visible images)
    pf2eNpcsAccess,
    pf2eNpcs,
  }
}
