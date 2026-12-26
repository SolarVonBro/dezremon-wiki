#!/usr/bin/env node
// Scheduled & full-service Firestore + Auth backup of Delve / Dezremon Wiki (see README.md).
//
// Daily incremental backup (GitHub Actions):
//   FIREBASE_SA='...' node backup.mjs --out ../backups --platform ../platform
//
// Full single-file migration snapshot (all worlds + platform + news images + secrets + Firebase Auth):
//   FIREBASE_SA='...' node backup.mjs --full --zip ../delve-full-backup.zip
//
// Layout:
//   1. Worlds (backups/<id>/): SAME layout as the in-app backup ZIP (src/data/backup/format.ts):
//        manifest.json, world.json, data/<collection>.json (every subcollection + users of the members),
//        images/<imageId>.<ext> rebuilt from imageChunks.
//   2. Platform (platform/, when --platform / --dir / --full is set and --world is not):
//        manifest.json,
//        users/users.json + users/<uid>/<subcollection>.json (statSets, pf2eCharacters, …),
//        campaigns/<cid>/campaign.json + data/<subcollection>.json (participants, sessions, invites, applications),
//        rooms/<rid>/room.json + data/<subcollection>.json (tracks, playlists, messages; skips ephemeral listeners),
//        data/<topLevel>.json (profiles, service, serviceBans, serviceNews, serviceImages, …),
//        service-images/<imageId>.<ext> rebuilt from serviceImageChunks,
//        secrets/serviceSecrets.json (when --include-secrets / --full),
//        auth/users.json + optional auth/hash-config.json (when --include-auth / --full).
// Files are only rewritten when their content changes and image chunks are only downloaded for images
// that are new (images are immutable), so daily runs produce small git diffs and few Firestore reads.
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { zipBackupRoot } from './zip-backup.mjs'

export const BACKUP_FORMAT = 'dezremon-wiki-backup'
export const BACKUP_VERSION = 1
export const PLATFORM_BACKUP_FORMAT = 'dezremon-platform-backup'
export const PLATFORM_BACKUP_VERSION = 1
export const AUTH_BACKUP_FORMAT = 'delve-auth-backup'
export const AUTH_BACKUP_VERSION = 1
export const IMAGE_CHUNK = 900_000

const MIME_EXT = {
  'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/gif': 'gif',
  'image/svg+xml': 'svg', 'image/avif': 'avif', 'image/bmp': 'bmp', 'image/x-icon': 'ico',
}
const SKIP_WORLD_COLLECTIONS = new Set(['imageChunks'])
const SKIP_ROOM_SUBCOLLECTIONS = new Set(['listeners'])
const HANDLED_TOP_COLLECTIONS = new Set(['worlds', 'users', 'campaigns', 'rooms', 'usage', 'serviceSecrets', 'serviceImageChunks'])
const DEFAULT_FLAT_TOP_COLLECTIONS = ['profiles', 'service', 'serviceBans', 'serviceNews', 'serviceImages', 'serviceEmojis']

// ---------------------------------------------------------------- encoding (same rules as format.ts)

function isPlainObject(v) {
  if (v === null || typeof v !== 'object') return false
  const p = Object.getPrototypeOf(v)
  return p === Object.prototype || p === null
}

/** Firestore (admin SDK) value → JSON-safe value with { __fs: … } tags for special types. */
export function encodeValue(v) {
  if (v === null || v === undefined) return null
  if (typeof v !== 'object') return typeof v === 'number' && !Number.isFinite(v) ? null : v
  if (Array.isArray(v)) return v.map(encodeValue)
  if (v instanceof Uint8Array) return { __fs: 'bytes', base64: Buffer.from(v).toString('base64') }
  if (typeof v.toBase64 === 'function' && typeof v.toUint8Array === 'function') return { __fs: 'bytes', base64: v.toBase64() }
  if (typeof v.toMillis === 'function' && typeof v.seconds === 'number' && typeof v.nanoseconds === 'number') {
    return { __fs: 'timestamp', seconds: v.seconds, nanoseconds: v.nanoseconds }
  }
  if (typeof v.latitude === 'number' && typeof v.longitude === 'number' && typeof v.isEqual === 'function') {
    return { __fs: 'geopoint', latitude: v.latitude, longitude: v.longitude }
  }
  if (typeof v.path === 'string' && typeof v.id === 'string' && 'firestore' in v) return { __fs: 'ref', path: v.path }
  if (v instanceof Date) return { __fs: 'timestamp', seconds: Math.floor(v.getTime() / 1000), nanoseconds: (v.getTime() % 1000) * 1e6 }
  const out = {}
  for (const k of Object.keys(v)) if (v[k] !== undefined) out[k] = encodeValue(v[k])
  return out
}

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys)
  if (!isPlainObject(v)) return v
  const out = {}
  for (const k of Object.keys(v).sort()) out[k] = sortKeys(v[k])
  return out
}

export function stableStringify(v, indent) {
  return JSON.stringify(sortKeys(v), null, indent)
}

export const extFromMime = (mime) => MIME_EXT[String(mime ?? '').toLowerCase()] ?? 'bin'
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')

/**
 * Parses Firebase Auth SCRYPT password hash parameters from either:
 *   - JSON object/string (with base64_signer_key / signerKey / key, base64_salt_separator / saltSeparator, rounds, mem_cost / memoryCost)
 *   - Raw proto-text copied straight from Firebase Console → Authentication → Users → ⋮ → Password hash parameters:
 *       hash_config { algorithm: SCRYPT, base64_signer_key: "...", base64_salt_separator: "...", rounds: 8, mem_cost: 14, }
 */
export function parseAuthHashConfig(input) {
  if (!input) return null
  let obj = null
  if (typeof input === 'object' && !Buffer.isBuffer(input)) {
    obj = input
  } else {
    const text = String(input).trim()
    if (!text) return null
    if (text.startsWith('{')) {
      try { obj = JSON.parse(text) } catch { /* try proto-text fallback below */ }
    }
    if (!obj) {
      const str = (key) => {
        const m = text.match(new RegExp(`\\b${key}\\s*[:=]\\s*(?:["']([^"']+)["']|([^\\s,}\\r\\n]+))`))
        return m ? (m[1] ?? m[2] ?? '') : ''
      }
      const num = (key) => {
        const m = text.match(new RegExp(`\\b${key}\\s*[:=]\\s*(\\d+)`))
        return m ? Number(m[1]) : NaN
      }
      const algMatch = text.match(/\balgorithm\s*[:=]\s*["']?([A-Za-z0-9_]+)["']?/)
      obj = {
        algorithm: algMatch ? algMatch[1] : 'SCRYPT',
        base64_signer_key: str('base64_signer_key') || str('signerKey') || str('key'),
        base64_salt_separator: str('base64_salt_separator') || str('saltSeparator'),
        rounds: num('rounds'),
        mem_cost: Number.isFinite(num('mem_cost')) ? num('mem_cost') : num('memoryCost'),
      }
    }
  }
  const algorithm = String(obj.algorithm || 'SCRYPT').toUpperCase()
  const key = String(obj.base64_signer_key ?? obj.signerKey ?? obj.key ?? '').trim()
  const saltSeparator = String(obj.base64_salt_separator ?? obj.saltSeparator ?? '').trim()
  const rounds = Number(obj.rounds)
  const memCost = Number(obj.mem_cost ?? obj.memoryCost)
  if (algorithm !== 'SCRYPT') {
    throw new Error(`Неподдерживаемый алгоритм хэширования Firebase Auth: ${algorithm} (ожидается SCRYPT).`)
  }
  if (!key || !saltSeparator || !Number.isInteger(rounds) || rounds <= 0 || !Number.isInteger(memCost) || memCost <= 0) {
    throw new Error('Некорректный конфиг хэширования паролей Firebase Auth: нужны base64_signer_key, base64_salt_separator, rounds и mem_cost.')
  }
  return {
    algorithm: 'SCRYPT',
    base64_signer_key: key,
    base64_salt_separator: saltSeparator,
    rounds,
    mem_cost: memCost,
  }
}

// ---------------------------------------------------------------- files

async function readOrNull(file) {
  try { return await readFile(file) } catch { return null }
}

/** Writes only when the bytes differ. Returns true if the file changed. */
async function writeIfChanged(file, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
  const old = await readOrNull(file)
  if (old && old.equals(buf)) return false
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, buf)
  return true
}

async function listFiles(dir) {
  try { return (await readdir(dir, { withFileTypes: true })).filter((d) => d.isFile()).map((d) => d.name) } catch { return [] }
}

async function listDirs(dir) {
  try { return (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name) } catch { return [] }
}

async function dumpSubcollections(docRef, outDir, skip = new Set()) {
  const colls = (await docRef.listCollections()).filter((c) => !skip.has(c.id)).sort((a, b) => a.id.localeCompare(b.id))
  let reads = 0
  let changed = 0
  const counts = {}
  const keepJson = new Set()
  for (const c of colls) {
    const snap = await c.get()
    reads += Math.max(1, snap.size)
    const docs = {}
    for (const d of snap.docs) docs[d.id] = encodeValue(d.data())
    counts[c.id] = snap.size
    keepJson.add(`${c.id}.json`)
    if (await writeIfChanged(path.join(outDir, `${c.id}.json`), stableStringify({ collection: c.id, count: snap.size, docs }, 1) + '\n')) {
      changed++
    }
  }
  for (const f of await listFiles(outDir)) {
    if (f.endsWith('.json') && !keepJson.has(f)) { await rm(path.join(outDir, f)); changed++ }
  }
  return { reads, changed, counts }
}

/** Shared incremental binary image dumper for both world images and serviceImages. */
async function dumpChunkedImages({ db, images, chunkDocPath, rootDir, subdir, prevFilesMap, label }) {
  const imageFiles = []
  const keepImages = new Set()
  let reads = 0
  let changed = 0
  let fetched = 0
  const warnings = []

  for (const meta of images.filter((m) => !m.deleted).sort((a, b) => a.id.localeCompare(b.id))) {
    const rel = `${subdir}/${meta.id}.${extFromMime(meta.mime)}`
    const abs = path.join(rootDir, rel)
    keepImages.add(path.basename(rel))
    const st = await stat(abs).catch(() => null)
    const prev = prevFilesMap.get(meta.id)
    if (st && st.size === Number(meta.size)) {
      const hash = prev && prev.path === rel && prev.size === st.size && prev.sha256 ? prev.sha256 : sha256(await readFile(abs))
      imageFiles.push({ id: meta.id, path: rel, mime: meta.mime, size: st.size, sha256: hash })
      continue
    }
    const n = Math.max(1, Number(meta.chunkCount) || 1)
    const refs = Array.from({ length: n }, (_, i) => db.doc(chunkDocPath(meta.id, i)))
    const snaps = await db.getAll(...refs)
    reads += n
    if (snaps.some((s) => !s.exists)) {
      warnings.push(`${label}: изображение ${meta.id} повреждено (нет части), пропущено`)
      continue
    }
    const buf = Buffer.concat(snaps.map((s) => Buffer.from(s.get('data'))))
    const hash = sha256(buf)
    const old = st ? await readOrNull(abs) : null
    if (!old || sha256(old) !== hash) {
      await mkdir(path.dirname(abs), { recursive: true })
      await writeFile(abs, buf)
      changed++
    }
    fetched++
    imageFiles.push({ id: meta.id, path: rel, mime: meta.mime, size: buf.length, sha256: hash })
  }
  for (const f of await listFiles(path.join(rootDir, subdir))) {
    if (!keepImages.has(f)) { await rm(path.join(rootDir, subdir, f)); changed++ }
  }
  return { imageFiles, reads, changed, fetched, warnings }
}

/** Exports all Firebase Auth users via Admin SDK into deterministic plain JSON records. */
export async function exportAuthUsers(auth) {
  const users = []
  let pageToken
  do {
    const res = await auth.listUsers(1000, pageToken)
    for (const u of res.users ?? []) {
      const rec = {
        uid: u.uid,
        ...(u.email ? { email: u.email } : {}),
        emailVerified: Boolean(u.emailVerified),
        ...(u.displayName ? { displayName: u.displayName } : {}),
        ...(u.phoneNumber ? { phoneNumber: u.phoneNumber } : {}),
        ...(u.photoURL ? { photoURL: u.photoURL } : {}),
        disabled: Boolean(u.disabled),
        ...(u.passwordHash ? { passwordHash: String(u.passwordHash) } : {}),
        ...(u.passwordSalt ? { passwordSalt: String(u.passwordSalt) } : {}),
        ...(u.customClaims && Object.keys(u.customClaims).length ? { customClaims: u.customClaims } : {}),
        metadata: {
          ...(u.metadata?.creationTime ? { creationTime: u.metadata.creationTime } : {}),
          ...(u.metadata?.lastSignInTime ? { lastSignInTime: u.metadata.lastSignInTime } : {}),
        },
        providerData: (u.providerData ?? []).map((p) => ({
          uid: p.uid,
          providerId: p.providerId,
          ...(p.displayName ? { displayName: p.displayName } : {}),
          ...(p.email ? { email: p.email } : {}),
          ...(p.photoURL ? { photoURL: p.photoURL } : {}),
          ...(p.phoneNumber ? { phoneNumber: p.phoneNumber } : {}),
        })),
      }
      users.push(rec)
    }
    pageToken = res.pageToken
  } while (pageToken)
  users.sort((a, b) => a.uid.localeCompare(b.uid))
  const passwordUsers = users.filter((u) => Boolean(u.passwordHash)).length
  return { users, passwordUsers }
}

// ---------------------------------------------------------------- backup of one world

/**
 * @param db   firebase-admin Firestore (or anything with collection/doc/getAll/listCollections)
 * @param worldSnap  DocumentSnapshot of worlds/{id}
 * @param users  Map uid → user doc data (users collection)
 * @param outRoot  backups folder
 */
export async function backupWorld(db, worldSnap, users, outRoot, log = console.log) {
  const wid = worldSnap.id
  const dir = path.join(outRoot, wid)
  const stats = { reads: 0, changed: 0, imagesFetched: 0, warnings: [] }
  const mark = (changed) => { if (changed) stats.changed++ }
  const worldData = worldSnap.data() ?? {}

  // ---- every subcollection ----
  const colls = (await worldSnap.ref.listCollections()).filter((c) => !SKIP_WORLD_COLLECTIONS.has(c.id)).sort((a, b) => a.id.localeCompare(b.id))
  const counts = {}
  const keepJson = new Set()
  let images = []
  let memberIds = []
  for (const c of colls) {
    const snap = await c.get()
    stats.reads += Math.max(1, snap.size)
    const docs = {}
    for (const d of snap.docs) docs[d.id] = encodeValue(d.data())
    counts[c.id] = snap.size
    if (c.id === 'images') images = snap.docs.map((d) => ({ ...d.data(), id: d.id }))
    if (c.id === 'members') memberIds = snap.docs.map((d) => d.id)
    keepJson.add(`${c.id}.json`)
    mark(await writeIfChanged(path.join(dir, 'data', `${c.id}.json`), stableStringify({ collection: c.id, count: snap.size, docs }, 1) + '\n'))
  }

  // ---- profiles of the members (users/{uid}) ----
  const userDocs = {}
  for (const uid of memberIds.sort()) if (users.has(uid)) userDocs[uid] = encodeValue(users.get(uid))
  counts.users = Object.keys(userDocs).length
  keepJson.add('users.json')
  mark(await writeIfChanged(path.join(dir, 'data', 'users.json'), stableStringify({ collection: 'users', count: counts.users, docs: userDocs }, 1) + '\n'))

  for (const f of await listFiles(path.join(dir, 'data'))) {
    if (f.endsWith('.json') && !keepJson.has(f)) { await rm(path.join(dir, 'data', f)); stats.changed++ }
  }

  mark(await writeIfChanged(path.join(dir, 'world.json'), stableStringify({ id: wid, data: encodeValue(worldData) }, 1) + '\n'))

  // ---- images (immutable: chunks are only downloaded for new/changed files) ----
  const prevManifest = JSON.parse((await readOrNull(path.join(dir, 'manifest.json')))?.toString('utf8') || 'null')
  const prevFiles = new Map((prevManifest?.images?.files ?? []).map((f) => [f.id, f]))
  const imgDump = await dumpChunkedImages({
    db,
    images,
    chunkDocPath: (id, i) => `worlds/${wid}/imageChunks/${id}_${i}`,
    rootDir: dir,
    subdir: 'images',
    prevFilesMap: prevFiles,
    label: wid,
  })
  stats.reads += imgDump.reads
  stats.changed += imgDump.changed
  stats.imagesFetched = imgDump.fetched
  stats.warnings.push(...imgDump.warnings)
  const imageFiles = imgDump.imageFiles

  // ---- manifest: only rewritten when something changed, so an idle day produces no commit ----
  const t = Date.now()
  const manifest = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date(t).toISOString(),
    exportedAtMs: t,
    generator: 'backup-runner',
    scope: 'full',
    exportedBy: null,
    world: { id: wid, name: String(worldData.name ?? '') },
    counts,
    images: { count: imageFiles.length, bytes: imageFiles.reduce((s, f) => s + f.size, 0), files: imageFiles },
    html: false,
  }
  const comparable = (m) => (m ? stableStringify({ ...m, exportedAt: null, exportedAtMs: null }) : '')
  if (stats.changed || comparable(prevManifest) !== comparable(manifest)) {
    await writeIfChanged(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n')
    stats.changed++
  }
  log(`  ${wid} «${manifest.world.name}»: документов ${Object.values(counts).reduce((s, x) => s + x, 0)}, изображений ${imageFiles.length} (скачано ${stats.imagesFetched}), изменённых файлов ${stats.changed}, чтений ${stats.reads}`)
  return stats
}

// ---------------------------------------------------------------- backup of platform-level collections

/**
 * Backs up everything outside worlds/{wid}:
 *   - users/{uid} + all user subcollections (statSets, pf2eCharacters, …)
 *   - campaigns/{cid} + subcollections (participants, sessions, invites, applications, …)
 *   - rooms/{rid} + subcollections (tracks, playlists, messages; skips ephemeral listeners)
 *   - flat top-level collections (profiles, service, serviceBans, serviceNews, serviceImages, …)
 *   - service-images/<id>.<ext> rebuilt from serviceImageChunks
 *   - optional secrets/serviceSecrets.json (when opts.includeSecrets)
 *   - optional auth/users.json + auth/hash-config.json (when opts.auth)
 */
export async function backupPlatform(db, usersSnap, platformRoot, log = console.log, opts = {}) {
  const { auth = null, includeSecrets = false, authHashConfig = null } = opts
  const stats = { reads: 0, changed: 0, serviceImagesFetched: 0, authUsers: 0, passwordUsers: 0, warnings: [] }
  const mark = (changed) => { if (changed) stats.changed++ }
  await mkdir(platformRoot, { recursive: true })

  // ---- users + user subcollections (statSets, pf2eCharacters, …) ----
  const allUsers = {}
  const userSubCounts = {}
  for (const d of usersSnap.docs) {
    allUsers[d.id] = encodeValue(d.data())
    const sub = await dumpSubcollections(d.ref, path.join(platformRoot, 'users', d.id))
    stats.reads += sub.reads
    stats.changed += sub.changed
    for (const [k, n] of Object.entries(sub.counts)) userSubCounts[k] = (userSubCounts[k] ?? 0) + n
  }
  mark(await writeIfChanged(
    path.join(platformRoot, 'users', 'users.json'),
    stableStringify({ collection: 'users', count: usersSnap.size, docs: allUsers }, 1) + '\n',
  ))

  // ---- campaigns + subcollections ----
  const campsSnap = await db.collection('campaigns').get()
  stats.reads += Math.max(1, campsSnap.size)
  const campSubCounts = {}
  const campIds = new Set()
  for (const d of campsSnap.docs) {
    campIds.add(d.id)
    const dir = path.join(platformRoot, 'campaigns', d.id)
    mark(await writeIfChanged(path.join(dir, 'campaign.json'), stableStringify({ id: d.id, data: encodeValue(d.data()) }, 1) + '\n'))
    const sub = await dumpSubcollections(d.ref, path.join(dir, 'data'))
    stats.reads += sub.reads
    stats.changed += sub.changed
    for (const [k, n] of Object.entries(sub.counts)) campSubCounts[k] = (campSubCounts[k] ?? 0) + n
  }
  for (const oldId of await listDirs(path.join(platformRoot, 'campaigns'))) {
    if (!campIds.has(oldId)) log(`  campaign ${oldId}: игры больше нет в Firestore — старая копия оставлена как есть`)
  }

  // ---- rooms + subcollections (skipping ephemeral listeners) ----
  const roomsSnap = await db.collection('rooms').get()
  stats.reads += Math.max(1, roomsSnap.size)
  const roomSubCounts = {}
  const roomIds = new Set()
  for (const d of roomsSnap.docs) {
    roomIds.add(d.id)
    const dir = path.join(platformRoot, 'rooms', d.id)
    mark(await writeIfChanged(path.join(dir, 'room.json'), stableStringify({ id: d.id, data: encodeValue(d.data()) }, 1) + '\n'))
    const sub = await dumpSubcollections(d.ref, path.join(dir, 'data'), SKIP_ROOM_SUBCOLLECTIONS)
    stats.reads += sub.reads
    stats.changed += sub.changed
    for (const [k, n] of Object.entries(sub.counts)) roomSubCounts[k] = (roomSubCounts[k] ?? 0) + n
  }
  for (const oldId of await listDirs(path.join(platformRoot, 'rooms'))) {
    if (!roomIds.has(oldId)) log(`  room ${oldId}: комнаты больше нет в Firestore — старая копия оставлена как есть`)
  }

  // ---- flat top-level collections (profiles, service, serviceBans, serviceNews, serviceImages, …) ----
  const discoveredTop = typeof db.listCollections === 'function'
    ? (await db.listCollections()).map((c) => c.id).filter((id) => !HANDLED_TOP_COLLECTIONS.has(id))
    : []
  const flatNames = [...new Set([...DEFAULT_FLAT_TOP_COLLECTIONS, ...discoveredTop])].sort()
  const flatCounts = {}
  const keepFlat = new Set()
  let serviceImages = []
  for (const name of flatNames) {
    const snap = await db.collection(name).get()
    stats.reads += Math.max(1, snap.size)
    const docs = {}
    for (const d of snap.docs) docs[d.id] = encodeValue(d.data())
    if (name === 'serviceImages') serviceImages = snap.docs.map((d) => ({ ...d.data(), id: d.id }))
    flatCounts[name] = snap.size
    keepFlat.add(`${name}.json`)
    mark(await writeIfChanged(
      path.join(platformRoot, 'data', `${name}.json`),
      stableStringify({ collection: name, count: snap.size, docs }, 1) + '\n',
    ))
  }
  for (const f of await listFiles(path.join(platformRoot, 'data'))) {
    if (f.endsWith('.json') && !keepFlat.has(f)) { await rm(path.join(platformRoot, 'data', f)); stats.changed++ }
  }

  // ---- serviceImages binary files rebuilt from serviceImageChunks ----
  const prevManifest = JSON.parse((await readOrNull(path.join(platformRoot, 'manifest.json')))?.toString('utf8') || 'null')
  const prevSvcFiles = new Map((prevManifest?.serviceImages?.files ?? []).map((f) => [f.id, f]))
  const svcImgDump = await dumpChunkedImages({
    db,
    images: serviceImages,
    chunkDocPath: (id, i) => `serviceImageChunks/${id}_${i}`,
    rootDir: platformRoot,
    subdir: 'service-images',
    prevFilesMap: prevSvcFiles,
    label: 'serviceImages',
  })
  stats.reads += svcImgDump.reads
  stats.changed += svcImgDump.changed
  stats.serviceImagesFetched = svcImgDump.fetched
  stats.warnings.push(...svcImgDump.warnings)

  // ---- optional serviceSecrets (Telegram bot token, default AI prompt) ----
  let secretsCount = null
  if (includeSecrets) {
    const secSnap = await db.collection('serviceSecrets').get()
    stats.reads += Math.max(1, secSnap.size)
    const docs = {}
    for (const d of secSnap.docs) docs[d.id] = encodeValue(d.data())
    secretsCount = secSnap.size
    mark(await writeIfChanged(
      path.join(platformRoot, 'secrets', 'serviceSecrets.json'),
      stableStringify({ collection: 'serviceSecrets', count: secSnap.size, docs }, 1) + '\n',
    ))
  }

  // ---- optional Firebase Auth users (+ optional SCRYPT hash config) ----
  let authMeta = null
  if (auth) {
    const { users: authUsers, passwordUsers } = await exportAuthUsers(auth)
    stats.authUsers = authUsers.length
    stats.passwordUsers = passwordUsers
    mark(await writeIfChanged(
      path.join(platformRoot, 'auth', 'users.json'),
      stableStringify({ format: AUTH_BACKUP_FORMAT, version: AUTH_BACKUP_VERSION, count: authUsers.length, passwordUsers, users: authUsers }, 1) + '\n',
    ))
    let hasHashConfig = false
    if (authHashConfig) {
      const normalized = parseAuthHashConfig(authHashConfig)
      if (normalized) {
        hasHashConfig = true
        mark(await writeIfChanged(
          path.join(platformRoot, 'auth', 'hash-config.json'),
          stableStringify(normalized, 1) + '\n',
        ))
      }
    } else if (await readOrNull(path.join(platformRoot, 'auth', 'hash-config.json'))) {
      hasHashConfig = true
    }
    authMeta = { count: authUsers.length, passwordUsers, hasHashConfig }
  }

  // ---- platform manifest (only rewritten when something changed) ----
  const t = Date.now()
  const manifest = {
    format: PLATFORM_BACKUP_FORMAT,
    version: PLATFORM_BACKUP_VERSION,
    exportedAt: new Date(t).toISOString(),
    exportedAtMs: t,
    generator: 'backup-runner',
    counts: {
      users: usersSnap.size,
      userSubcollections: userSubCounts,
      campaigns: campsSnap.size,
      campaignSubcollections: campSubCounts,
      rooms: roomsSnap.size,
      roomSubcollections: roomSubCounts,
      topLevel: flatCounts,
      ...(secretsCount !== null ? { secrets: secretsCount } : {}),
    },
    serviceImages: {
      count: svcImgDump.imageFiles.length,
      bytes: svcImgDump.imageFiles.reduce((s, f) => s + f.size, 0),
      files: svcImgDump.imageFiles,
    },
    ...(authMeta ? { auth: authMeta } : {}),
  }
  const comparable = (m) => (m ? stableStringify({ ...m, exportedAt: null, exportedAtMs: null }) : '')
  if (stats.changed || comparable(prevManifest) !== comparable(manifest)) {
    await writeIfChanged(path.join(platformRoot, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n')
    stats.changed++
  }
  const extraParts = []
  if (svcImgDump.imageFiles.length) extraParts.push(`картинок новостей ${svcImgDump.imageFiles.length} (скачано ${svcImgDump.fetched})`)
  if (secretsCount !== null) extraParts.push(`секретов ${secretsCount}`)
  if (authMeta) extraParts.push(`Auth-аккаунтов ${authMeta.count} (с паролем ${authMeta.passwordUsers})`)
  log(`  Платформа: пользователей ${usersSnap.size} (подколлекции: ${JSON.stringify(userSubCounts)}), игр ${campsSnap.size}, комнат ${roomsSnap.size}${extraParts.length ? `, ${extraParts.join(', ')}` : ''}, изменённых файлов ${stats.changed}, чтений ${stats.reads}`)
  return stats
}

/** Backs up all worlds (or `onlyWorld`) and optionally platform-level collections + Auth. */
export async function runBackup(
  db,
  { out, platformOut = null, onlyWorld = null, auth = null, includeSecrets = false, authHashConfig = null, log = console.log } = {},
) {
  let reads = 0
  const usersSnap = await db.collection('users').get()
  reads += Math.max(1, usersSnap.size)
  const users = new Map(usersSnap.docs.map((d) => [d.id, d.data()]))
  let worlds
  if (onlyWorld) {
    const s = await db.doc(`worlds/${onlyWorld}`).get()
    reads++
    if (!s.exists) throw new Error(`Мир ${onlyWorld} не найден`)
    worlds = [s]
  } else {
    const s = await db.collection('worlds').get()
    reads += Math.max(1, s.size)
    worlds = s.docs
  }
  log(`Миров: ${worlds.length}, профилей пользователей: ${users.size}`)
  const warnings = []
  let changed = 0
  let authUsers = 0
  let passwordUsers = 0
  for (const w of worlds) {
    const st = await backupWorld(db, w, users, out, log)
    reads += st.reads
    changed += st.changed
    warnings.push(...st.warnings)
  }
  if (!onlyWorld) {
    const known = new Set(worlds.map((w) => w.id))
    const dirs = await readdir(out, { withFileTypes: true }).catch(() => [])
    for (const d of dirs) if (d.isDirectory() && !known.has(d.name) && !d.name.startsWith('.')) {
      log(`  ${d.name}: мира больше нет в Firestore — старая копия оставлена как есть`)
    }
    if (platformOut) {
      const pst = await backupPlatform(db, usersSnap, platformOut, log, { auth, includeSecrets, authHashConfig })
      reads += pst.reads
      changed += pst.changed
      authUsers = pst.authUsers
      passwordUsers = pst.passwordUsers
      warnings.push(...pst.warnings)
    }
  }
  for (const w of warnings) log(`ВНИМАНИЕ: ${w}`)
  log(`Готово: изменённых файлов ${changed}, чтений Firestore ~${reads} (бесплатный лимит — 50 000 в сутки)`)
  return { reads, changed, warnings, authUsers, passwordUsers }
}

// ---------------------------------------------------------------- CLI

function parseArgs(argv) {
  const args = {
    dir: null,
    out: process.env.BACKUP_DIR || null,
    platform: process.env.PLATFORM_BACKUP_DIR || null,
    world: null,
    full: false,
    includeAuth: process.env.BACKUP_INCLUDE_AUTH === '1',
    includeSecrets: process.env.BACKUP_INCLUDE_SECRETS === '1',
    authHashConfigPath: null,
    zip: null,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dir') args.dir = argv[++i]
    else if (a === '--out') args.out = argv[++i]
    else if (a === '--platform') args.platform = argv[++i]
    else if (a === '--world') args.world = argv[++i]
    else if (a === '--full') { args.full = true; args.includeAuth = true; args.includeSecrets = true }
    else if (a === '--include-auth') args.includeAuth = true
    else if (a === '--include-secrets') args.includeSecrets = true
    else if (a === '--auth-hash-config') args.authHashConfigPath = argv[++i]
    else if (a === '--zip') args.zip = argv[++i]
    else if (a === '--help' || a === '-h') {
      console.log(`Использование:
  node backup.mjs --out ../backups --platform ../platform [--include-auth] [--include-secrets]
  node backup.mjs --full --dir ../delve-backup [--auth-hash-config hash.txt] [--zip ../delve-backup.zip]
  node backup.mjs --full --zip ../delve-backup.zip
  node backup.mjs --out ../backups --world <worldId>

Флаги:
  --full                      полный миграционный снимок (миры + платформа + картинки новостей + секреты + Firebase Auth)
  --dir <папка>               общая папка для backups/ и platform/
  --out <папка>               папка миров (по умолчанию backups)
  --platform <папка>          папка платформенных коллекций
  --world <worldId>           выгрузить только один мир
  --include-auth              выгрузить пользователей Firebase Auth (сохраняет UID при переезде)
  --include-secrets           выгрузить serviceSecrets (токен Telegram-бота и настройки агента)
  --auth-hash-config <файл>   параметры SCRYPT из Firebase Console (для переноса паролей email+password)
  --zip <файл.zip>            упаковать весь бэкап в один переносимый ZIP-архив`)
      process.exit(0)
    }
  }
  return args
}

function readServiceAccount() {
  const raw = (process.env.FIREBASE_SA ?? '').trim()
  if (!raw) throw new Error('Не задана переменная окружения FIREBASE_SA (JSON ключа сервисного аккаунта).')
  const text = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')
  try { return JSON.parse(text) } catch { throw new Error('FIREBASE_SA не является корректным JSON ключа сервисного аккаунта.') }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const sa = readServiceAccount()
  const { initializeApp, cert } = await import('firebase-admin/app')
  const { getFirestore } = await import('firebase-admin/firestore')
  initializeApp({ credential: cert(sa), projectId: sa.project_id })
  const db = getFirestore()
  const auth = args.includeAuth && !args.world ? (await import('firebase-admin/auth')).getAuth() : null

  let authHashConfig = null
  if (args.authHashConfigPath) {
    authHashConfig = await readFile(path.resolve(args.authHashConfigPath), 'utf8')
  } else if ((process.env.FIREBASE_AUTH_HASH_CONFIG ?? '').trim()) {
    authHashConfig = process.env.FIREBASE_AUTH_HASH_CONFIG
  }

  let tempRoot = null
  let rootForZip = null
  let out
  let platformOut = null
  if (args.dir) {
    rootForZip = path.resolve(args.dir)
    out = path.join(rootForZip, 'backups')
    platformOut = args.world ? null : path.join(rootForZip, 'platform')
  } else if (args.zip && !args.out && !args.platform) {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), 'delve-full-backup-'))
    rootForZip = tempRoot
    out = path.join(tempRoot, 'backups')
    platformOut = args.world ? null : path.join(tempRoot, 'platform')
  } else {
    out = path.resolve(args.out || (args.full ? '../full-backup/backups' : 'backups'))
    platformOut = args.world ? null : (args.platform ? path.resolve(args.platform) : (args.full ? path.resolve('../full-backup/platform') : null))
    if (args.zip && platformOut && path.dirname(out) === path.dirname(platformOut)) {
      rootForZip = path.dirname(out)
    }
  }

  try {
    console.log(`Проект ${sa.project_id}, папка миров ${out}${platformOut ? `, платформа ${platformOut}` : ''}${auth ? ', +Firebase Auth' : ''}${args.includeSecrets ? ', +serviceSecrets' : ''}`)
    await mkdir(out, { recursive: true })
    const res = await runBackup(db, {
      out,
      platformOut,
      onlyWorld: args.world,
      auth,
      includeSecrets: args.includeSecrets,
      authHashConfig,
    })

    if (auth && res.passwordUsers > 0 && !authHashConfig) {
      console.log(`\nПОДСКАЗКА: найдено ${res.passwordUsers} аккаунт(ов) с паролем (email/password).`)
      console.log('Чтобы перенести их БЕЗ сброса пароля, сохраните параметры SCRYPT из Firebase Console:')
      console.log('  Authentication → Users → ⋮ → Password hash parameters')
      console.log('и передайте файл через --auth-hash-config <файл> при бэкапе или при восстановлении.')
    }

    if (args.zip) {
      if (!rootForZip) {
        throw new Error('Для --zip папки --out и --platform должны лежать рядом (или используйте --dir <папка> / --full --zip <файл.zip>).')
      }
      const zipped = zipBackupRoot(rootForZip, args.zip)
      console.log(`\nЕдиный архив создан: ${zipped.out} (${zipped.entries} файлов).`)
      console.log('Храните архив в надёжном приватном месте: в нём есть секреты миров и данные аккаунтов.')
    }
  } finally {
    if (tempRoot) await rm(tempRoot, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((e) => { console.error(e?.stack ?? e); process.exit(1) })
}
