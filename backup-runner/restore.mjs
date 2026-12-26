#!/usr/bin/env node
// Full-service Firestore + Firebase Auth restore for Delve / Dezremon Wiki.
// Restores an entire service backup (folder or single .zip created by backup.mjs) onto a new Firebase project,
// preserving original document IDs, user UIDs, worlds, images, campaigns, rooms, tools data, news & secrets.
//
// Usage:
//   FIREBASE_SA='...' node restore.mjs --from ../delve-full-backup.zip --dry-run
//   FIREBASE_SA='...' node restore.mjs --from ../delve-full-backup.zip --confirm-project <NEW_PROJECT_ID>
//   FIREBASE_SA='...' node restore.mjs --from .. --confirm-project <NEW_PROJECT_ID> --state ./restore.state.json
//
// Spark free-tier safe:
//   - Respects Firestore batch op (350) and byte (3.5 MiB) limits for 900 KB imageChunks.
//   - Automatically persists a checkpoint (--state) after every committed batch.
//   - If --max-writes is reached or Firestore returns RESOURCE_EXHAUSTED (20k writes/day limit),
//     re-running the exact same command skips already-written documents with 0 extra reads/writes.
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { BACKUP_FORMAT, IMAGE_CHUNK, parseAuthHashConfig } from './backup.mjs'
import { extractZip } from './zip-backup.mjs'

const VALID_PARTS = new Set(['auth', 'worlds', 'users', 'campaigns', 'rooms', 'top', 'secrets'])
/** Files in backups/<wid>/data/ that are NOT Firestore subcollections of worlds/{wid}. */
const SKIP_WORLD_DATA_FILES = new Set(['users', 'imageChunks'])

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
const chunkCountOf = (size) => Math.max(1, Math.ceil(size / IMAGE_CHUNK))

// ---------------------------------------------------------------- Firestore value decoding

/** Decodes `{ __fs: "timestamp" | "bytes" | "geopoint" | "ref" }` tags back into Admin SDK Firestore values. */
export function decodeValue(v, f) {
  if (v === null || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.map((x) => decodeValue(x, f))
  if (typeof v.__fs === 'string') {
    switch (v.__fs) {
      case 'timestamp': return f.timestamp(Number(v.seconds) || 0, Number(v.nanoseconds) || 0)
      case 'bytes': return f.bytes(String(v.base64 ?? ''))
      case 'geopoint': return f.geopoint(Number(v.latitude) || 0, Number(v.longitude) || 0)
      case 'ref': return f.ref(String(v.path ?? ''))
    }
  }
  const out = {}
  for (const k of Object.keys(v)) out[k] = decodeValue(v[k], f)
  return out
}

function estimateBytes(v) {
  if (v === null || v === undefined) return 8
  if (typeof v === 'string') return Buffer.byteLength(v, 'utf8') + 8
  if (typeof v === 'number' || typeof v === 'boolean') return 8
  if (Buffer.isBuffer(v) || v instanceof Uint8Array) return v.byteLength + 16
  if (Array.isArray(v)) return v.reduce((s, x) => s + estimateBytes(x), 16)
  if (typeof v === 'object') {
    let n = 32
    for (const [k, x] of Object.entries(v)) n += k.length + estimateBytes(x)
    return n
  }
  return 16
}

function docsOfCollectionJson(json) {
  if (!json) return {}
  if (Array.isArray(json)) {
    const out = {}
    for (const d of json) if (d && typeof d === 'object' && d.id != null) out[String(d.id)] = d
    return out
  }
  if (json.docs && typeof json.docs === 'object') {
    return Array.isArray(json.docs) ? docsOfCollectionJson(json.docs) : json.docs
  }
  return {}
}

// ---------------------------------------------------------------- Firebase Auth helpers

/**
 * Converts exported auth user JSON records into Firebase Admin SDK `importUsers` records.
 * - Filters out `providerId: 'password'` from `providerData` (Firebase rejects it inside providerData).
 * - Only attaches `passwordHash` & `passwordSalt` Buffers when `hasHashConfig` is true.
 */
export function buildAuthImportRecords(users, hasHashConfig) {
  let strippedPasswords = 0
  const records = users.map((u) => {
    const rec = {
      uid: String(u.uid),
      emailVerified: Boolean(u.emailVerified),
      disabled: Boolean(u.disabled),
    }
    if (u.email) rec.email = String(u.email)
    if (u.displayName) rec.displayName = String(u.displayName)
    if (u.phoneNumber) rec.phoneNumber = String(u.phoneNumber)
    if (u.photoURL) rec.photoURL = String(u.photoURL)
    if (u.customClaims && typeof u.customClaims === 'object' && Object.keys(u.customClaims).length) {
      rec.customClaims = u.customClaims
    }
    if (u.metadata && (u.metadata.creationTime || u.metadata.lastSignInTime)) {
      rec.metadata = {
        ...(u.metadata.creationTime ? { creationTime: String(u.metadata.creationTime) } : {}),
        ...(u.metadata.lastSignInTime ? { lastSignInTime: String(u.metadata.lastSignInTime) } : {}),
      }
    }
    const federated = (Array.isArray(u.providerData) ? u.providerData : [])
      .filter((p) => p && p.providerId && p.providerId !== 'password' && p.providerId !== 'phone' && p.uid)
      .map((p) => ({
        uid: String(p.uid),
        providerId: String(p.providerId),
        ...(p.displayName ? { displayName: String(p.displayName) } : {}),
        ...(p.email ? { email: String(p.email) } : {}),
        ...(p.photoURL ? { photoURL: String(p.photoURL) } : {}),
        ...(p.phoneNumber ? { phoneNumber: String(p.phoneNumber) } : {}),
      }))
    if (federated.length) rec.providerData = federated

    if (u.passwordHash && u.passwordSalt) {
      if (hasHashConfig) {
        rec.passwordHash = Buffer.from(String(u.passwordHash), 'base64')
        rec.passwordSalt = Buffer.from(String(u.passwordSalt), 'base64')
      } else {
        strippedPasswords++
      }
    }
    return rec
  })
  return { records, strippedPasswords }
}

function buildImportOptions(hashConfig) {
  if (!hashConfig) return undefined
  return {
    hash: {
      algorithm: 'SCRYPT',
      key: Buffer.from(hashConfig.base64_signer_key, 'base64'),
      saltSeparator: Buffer.from(hashConfig.base64_salt_separator, 'base64'),
      rounds: hashConfig.rounds,
      memoryCost: hashConfig.mem_cost,
    },
  }
}

// ---------------------------------------------------------------- filesystem & source layout

async function readJsonOrNull(file) {
  try { return JSON.parse(await readFile(file, 'utf8')) } catch { return null }
}

async function listDirs(dir) {
  try {
    return (await readdir(dir, { withFileTypes: true }))
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .map((d) => d.name)
      .sort()
  } catch { return [] }
}

async function listFiles(dir) {
  try {
    return (await readdir(dir, { withFileTypes: true }))
      .filter((d) => d.isFile())
      .map((d) => d.name)
      .sort()
  } catch { return [] }
}

async function mapImageFiles(baseDir, subdir, manifestFiles = []) {
  const byId = new Map()
  for (const f of await listFiles(path.join(baseDir, subdir))) {
    const dot = f.lastIndexOf('.')
    const id = dot > 0 ? f.slice(0, dot) : f
    byId.set(id, { abs: path.join(baseDir, subdir, f), expectedSha256: null, expectedSize: null })
  }
  for (const m of manifestFiles ?? []) {
    if (!m?.id || !m?.path) continue
    const abs = path.join(baseDir, m.path)
    if (existsSync(abs)) {
      byId.set(m.id, { abs, expectedSha256: m.sha256 ?? null, expectedSize: typeof m.size === 'number' ? m.size : null })
    }
  }
  return byId
}

/**
 * Resolves `--from` (directory or .zip archive) into `{ worldsDir, platformDir, singleWorldDir, cleanup }`.
 * Handles single wrapper directory inside ZIP archives transparently.
 */
async function resolveSource({ from = null, worldsDir = null, platformDir = null }) {
  let tempDir = null
  let root = from ? path.resolve(from) : null

  if (root) {
    const st = await stat(root).catch(() => null)
    if (!st) throw new Error(`Источник бэкапа не найден: ${root}`)
    if (st.isFile()) {
      if (!root.toLowerCase().endsWith('.zip')) {
        throw new Error(`Ожидалась папка или .zip архив, получено: ${root}`)
      }
      tempDir = await mkdtemp(path.join(os.tmpdir(), 'delve-restore-'))
      extractZip(root, tempDir)
      root = tempDir
      // Unwrap a single top-level directory inside the archive if present
      if (!existsSync(path.join(root, 'backups')) && !existsSync(path.join(root, 'platform')) && !existsSync(path.join(root, 'manifest.json'))) {
        const subdirs = await listDirs(root)
        if (subdirs.length === 1) {
          const candidate = path.join(root, subdirs[0])
          if (existsSync(path.join(candidate, 'backups')) || existsSync(path.join(candidate, 'platform')) || existsSync(path.join(candidate, 'manifest.json'))) {
            root = candidate
          }
        }
      }
    }
  }

  let resolvedWorldsDir = worldsDir ? path.resolve(worldsDir) : null
  let resolvedPlatformDir = platformDir ? path.resolve(platformDir) : null
  let singleWorldDir = null

  if (root) {
    const rootManifest = await readJsonOrNull(path.join(root, 'manifest.json'))
    if (rootManifest?.format === BACKUP_FORMAT) {
      singleWorldDir = root
    } else {
      if (!resolvedWorldsDir && existsSync(path.join(root, 'backups'))) resolvedWorldsDir = path.join(root, 'backups')
      if (!resolvedPlatformDir && existsSync(path.join(root, 'platform'))) resolvedPlatformDir = path.join(root, 'platform')
    }
  }

  if (!singleWorldDir && !resolvedWorldsDir && !resolvedPlatformDir) {
    if (tempDir) await rm(tempDir, { recursive: true, force: true })
    throw new Error(`В источнике ${from ?? '(не задан)'} не найдено ни backups/, ни platform/, ни manifest.json мира.`)
  }

  return {
    worldsDir: resolvedWorldsDir,
    platformDir: resolvedPlatformDir,
    singleWorldDir,
    async cleanup() {
      if (tempDir) await rm(tempDir, { recursive: true, force: true })
    },
  }
}

// ---------------------------------------------------------------- Checkpoint & BatchWriter

export class QuotaPauseError extends Error {
  constructor(reason, message, stats) {
    super(message)
    this.name = 'QuotaPauseError'
    this.reason = reason // 'quota' | 'max-writes'
    this.stats = stats
  }
}

function isQuotaError(e) {
  const code = e?.code
  const msg = String(e?.message ?? '')
  return code === 8 || code === 'resource-exhausted' || /RESOURCE_EXHAUSTED|quota/i.test(msg)
}

function isTransientError(e) {
  const code = e?.code
  const msg = String(e?.message ?? '')
  return code === 4 || code === 10 || code === 13 || code === 14
    || /UNAVAILABLE|DEADLINE_EXCEEDED|ABORTED|INTERNAL|ECONNRESET|ETIMEDOUT/i.test(msg)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

class Checkpoint {
  constructor(filePath, projectId) {
    this.filePath = filePath ? path.resolve(filePath) : null
    this.projectId = projectId || null
    this.done = new Set()
    this.dirty = false
  }

  async load() {
    if (!this.filePath || !existsSync(this.filePath)) return
    const raw = await readJsonOrNull(this.filePath)
    if (!raw || typeof raw !== 'object') return
    if (this.projectId && raw.projectId && raw.projectId !== this.projectId) {
      throw new Error(`Файл состояния ${this.filePath} создан для другого проекта (${raw.projectId}), а текущий проект — ${this.projectId}. Укажите другой --state или удалите файл.`)
    }
    for (const k of raw.completed ?? []) this.done.add(String(k))
  }

  has(key) { return this.done.has(key) }

  markAll(keys) {
    for (const k of keys) this.done.add(k)
    this.dirty = true
  }

  async save() {
    if (!this.filePath || !this.dirty) return
    await mkdir(path.dirname(this.filePath), { recursive: true })
    const payload = JSON.stringify({
      version: 1,
      projectId: this.projectId,
      updatedAt: new Date().toISOString(),
      completedCount: this.done.size,
      completed: [...this.done],
    })
    const tmp = `${this.filePath}.tmp`
    await writeFile(tmp, payload, 'utf8')
    try { await rename(tmp, this.filePath) } catch { await writeFile(this.filePath, payload, 'utf8'); await rm(tmp, { force: true }).catch(() => {}) }
    this.dirty = false
  }
}

class AdminBatchWriter {
  constructor(db, { checkpoint, maxOps = 350, maxBytes = 3_500_000, maxWrites = 0, onProgress = null } = {}) {
    this.db = db
    this.checkpoint = checkpoint
    this.maxOps = maxOps
    this.maxBytes = maxBytes
    this.maxWrites = maxWrites
    this.onProgress = onProgress
    this.batch = db.batch()
    this.pendingKeys = []
    this.pendingBytes = 0
    this.writes = 0
    this.skipped = 0
    this.lastReported = 0
  }

  async set(docPath, data, approxBytes = null) {
    if (this.checkpoint?.has(docPath)) {
      this.skipped++
      return false
    }
    if (this.maxWrites > 0 && this.writes + this.pendingKeys.length >= this.maxWrites) {
      await this.flush()
      throw new QuotaPauseError(
        'max-writes',
        `Достигнут лимит --max-writes (${this.maxWrites}). Прогресс сохранён в чекпоинте — перезапустите ту же команду для продолжения.`,
        { writes: this.writes, skipped: this.skipped },
      )
    }
    const bytes = approxBytes ?? estimateBytes(data)
    if (this.pendingKeys.length > 0 && (this.pendingKeys.length >= this.maxOps || this.pendingBytes + bytes > this.maxBytes)) {
      await this.flush()
    }
    this.batch.set(this.db.doc(docPath), data)
    this.pendingKeys.push(docPath)
    this.pendingBytes += bytes
    if (this.pendingKeys.length >= this.maxOps || this.pendingBytes >= this.maxBytes) {
      await this.flush()
    }
    return true
  }

  async flush() {
    if (!this.pendingKeys.length) return
    const batch = this.batch
    const keys = this.pendingKeys
    this.batch = this.db.batch()
    this.pendingKeys = []
    this.pendingBytes = 0

    let attempt = 0
    while (true) {
      try {
        await batch.commit()
        break
      } catch (e) {
        if (isQuotaError(e)) {
          await this.checkpoint?.save()
          throw new QuotaPauseError(
            'quota',
            'Превышен дневной лимит записей Firestore (Spark: 20 000 записей/сутки). Прогресс сохранён в чекпоинте — продолжите завтра той же командой (или включите Blaze).',
            { writes: this.writes, skipped: this.skipped },
          )
        }
        attempt++
        if (!isTransientError(e) || attempt > 4) throw e
        await sleep(500 * attempt * attempt)
      }
    }

    this.writes += keys.length
    this.checkpoint?.markAll(keys)
    await this.checkpoint?.save()
    if (this.onProgress && this.writes - this.lastReported >= 500) {
      this.lastReported = this.writes
      this.onProgress(this.writes, this.skipped)
    }
  }
}

// ---------------------------------------------------------------- Backup inspection / planning

async function loadWorldPlan(worldDir) {
  const manifest = await readJsonOrNull(path.join(worldDir, 'manifest.json'))
  const worldJson = await readJsonOrNull(path.join(worldDir, 'world.json'))
  if (!worldJson) throw new Error(`В папке мира ${worldDir} отсутствует world.json`)
  const wid = String(worldJson.id ?? manifest?.world?.id ?? path.basename(worldDir))
  const worldData = worldJson.data ?? {}
  const dataFiles = (await listFiles(path.join(worldDir, 'data'))).filter((f) => f.endsWith('.json'))
  const subcollections = []
  let docsCount = 1 // worlds/{wid}
  let imageChunksCount = 0
  let imageFilesCount = 0
  const warnings = []

  const imageMap = await mapImageFiles(worldDir, 'images', manifest?.images?.files)

  for (const file of dataFiles) {
    const name = file.slice(0, -5)
    if (SKIP_WORLD_DATA_FILES.has(name)) continue
    const json = await readJsonOrNull(path.join(worldDir, 'data', file))
    const docs = docsOfCollectionJson(json)
    const count = Object.keys(docs).length
    docsCount += count
    subcollections.push({ name, file: path.join(worldDir, 'data', file), count })
    if (name === 'images') {
      for (const [id, meta] of Object.entries(docs)) {
        if (meta?.deleted) continue
        const info = imageMap.get(id)
        if (!info) {
          warnings.push(`Мир ${wid}: нет файла изображения ${id} — восстановятся только метаданные.`)
          continue
        }
        const buf = await readFile(info.abs)
        if (info.expectedSha256 && sha256(buf) !== info.expectedSha256) {
          warnings.push(`Мир ${wid}: несовпадение SHA-256 для изображения ${id}.`)
        }
        imageFilesCount++
        imageChunksCount += chunkCountOf(buf.length)
      }
    }
  }

  return {
    wid,
    name: String(worldData.name ?? manifest?.world?.name ?? wid),
    dir: worldDir,
    worldData,
    subcollections,
    imageMap,
    docsCount,
    imageFilesCount,
    imageChunksCount,
    estimatedWrites: docsCount + imageChunksCount,
    warnings,
  }
}

async function loadPlatformPlan(platformDir, parts) {
  const manifest = await readJsonOrNull(path.join(platformDir, 'manifest.json'))
  const plan = {
    dir: platformDir,
    auth: null,
    usersCount: 0,
    userSubDocs: 0,
    campaignsCount: 0,
    campaignSubDocs: 0,
    roomsCount: 0,
    roomSubDocs: 0,
    topLevel: [],
    serviceImageMap: new Map(),
    serviceImagesCount: 0,
    serviceImageChunksCount: 0,
    secretsCount: 0,
    estimatedWrites: 0,
    warnings: [],
  }

  if (parts.has('auth')) {
    const authJson = await readJsonOrNull(path.join(platformDir, 'auth', 'users.json'))
    if (authJson && Array.isArray(authJson.users)) {
      const embeddedHash = await readJsonOrNull(path.join(platformDir, 'auth', 'hash-config.json'))
      plan.auth = {
        users: authJson.users,
        count: authJson.users.length,
        passwordUsers: authJson.users.filter((u) => Boolean(u.passwordHash)).length,
        embeddedHashConfig: embeddedHash,
      }
    }
  }

  if (parts.has('users')) {
    const usersJson = await readJsonOrNull(path.join(platformDir, 'users', 'users.json'))
    const userDocs = docsOfCollectionJson(usersJson)
    plan.usersCount = Object.keys(userDocs).length
    plan.estimatedWrites += plan.usersCount
    for (const uid of await listDirs(path.join(platformDir, 'users'))) {
      for (const f of (await listFiles(path.join(platformDir, 'users', uid))).filter((x) => x.endsWith('.json'))) {
        const docs = docsOfCollectionJson(await readJsonOrNull(path.join(platformDir, 'users', uid, f)))
        const n = Object.keys(docs).length
        plan.userSubDocs += n
        plan.estimatedWrites += n
      }
    }
  }

  if (parts.has('campaigns')) {
    for (const cid of await listDirs(path.join(platformDir, 'campaigns'))) {
      const campJson = await readJsonOrNull(path.join(platformDir, 'campaigns', cid, 'campaign.json'))
      if (!campJson) continue
      plan.campaignsCount++
      plan.estimatedWrites++
      for (const f of (await listFiles(path.join(platformDir, 'campaigns', cid, 'data'))).filter((x) => x.endsWith('.json'))) {
        const docs = docsOfCollectionJson(await readJsonOrNull(path.join(platformDir, 'campaigns', cid, 'data', f)))
        const n = Object.keys(docs).length
        plan.campaignSubDocs += n
        plan.estimatedWrites += n
      }
    }
  }

  if (parts.has('rooms')) {
    for (const rid of await listDirs(path.join(platformDir, 'rooms'))) {
      const roomJson = await readJsonOrNull(path.join(platformDir, 'rooms', rid, 'room.json'))
      if (!roomJson) continue
      plan.roomsCount++
      plan.estimatedWrites++
      for (const f of (await listFiles(path.join(platformDir, 'rooms', rid, 'data'))).filter((x) => x.endsWith('.json'))) {
        const docs = docsOfCollectionJson(await readJsonOrNull(path.join(platformDir, 'rooms', rid, 'data', f)))
        const n = Object.keys(docs).length
        plan.roomSubDocs += n
        plan.estimatedWrites += n
      }
    }
  }

  if (parts.has('top')) {
    plan.serviceImageMap = await mapImageFiles(platformDir, 'service-images', manifest?.serviceImages?.files)
    for (const f of (await listFiles(path.join(platformDir, 'data'))).filter((x) => x.endsWith('.json'))) {
      const name = f.slice(0, -5)
      if (name === 'serviceImageChunks') continue
      const docs = docsOfCollectionJson(await readJsonOrNull(path.join(platformDir, 'data', f)))
      const count = Object.keys(docs).length
      plan.topLevel.push({ name, file: path.join(platformDir, 'data', f), count })
      plan.estimatedWrites += count
      if (name === 'serviceImages') {
        for (const [id, meta] of Object.entries(docs)) {
          if (meta?.deleted) continue
          const info = plan.serviceImageMap.get(id)
          if (!info) {
            plan.warnings.push(`serviceImages: нет файла изображения ${id} — восстановятся только метаданные.`)
            continue
          }
          const buf = await readFile(info.abs)
          if (info.expectedSha256 && sha256(buf) !== info.expectedSha256) {
            plan.warnings.push(`serviceImages: несовпадение SHA-256 для изображения ${id}.`)
          }
          plan.serviceImagesCount++
          plan.serviceImageChunksCount += chunkCountOf(buf.length)
        }
      }
    }
    plan.estimatedWrites += plan.serviceImageChunksCount
  }

  if (parts.has('secrets')) {
    const secFile = path.join(platformDir, 'secrets', 'serviceSecrets.json')
    const secJson = await readJsonOrNull(secFile)
    if (secJson) {
      const count = Object.keys(docsOfCollectionJson(secJson)).length
      plan.secretsCount = count
      plan.estimatedWrites += count
    }
  }

  return plan
}

// ---------------------------------------------------------------- Main restore engine

/**
 * Restores a full-service backup (folder or .zip) into Firestore & Firebase Auth.
 *
 * @param db   firebase-admin Firestore (or mock with .doc() and .batch())
 * @param auth firebase-admin Auth (or mock with .importUsers()), optional when not restoring auth
 * @param opts {
 *   from?, worldsDir?, platformDir?, onlyWorld?, only?, dryRun?,
 *   stateFile?, projectId?, maxWrites?, authHashConfig?, decodeFactories?, log?
 * }
 */
export async function runRestore(db, auth, opts = {}) {
  const {
    from = null,
    worldsDir = null,
    platformDir = null,
    onlyWorld = null,
    only = null,
    dryRun = false,
    stateFile = null,
    projectId = null,
    maxWrites = 0,
    authHashConfig = null,
    decodeFactories = null,
    log = console.log,
  } = opts

  const parts = only
    ? new Set(only)
    : (onlyWorld ? new Set(['worlds']) : new Set(VALID_PARTS))
  for (const p of parts) {
    if (!VALID_PARTS.has(p)) throw new Error(`Неизвестная секция в --only: ${p}. Допустимые: ${[...VALID_PARTS].join(', ')}`)
  }

  const src = await resolveSource({ from, worldsDir, platformDir })
  const warnings = []

  try {
    // ---- Build full pre-flight plan ----
    const worldPlans = []
    if (parts.has('worlds')) {
      if (src.singleWorldDir) {
        const wp = await loadWorldPlan(src.singleWorldDir)
        if (!onlyWorld || wp.wid === onlyWorld) worldPlans.push(wp)
      } else if (src.worldsDir) {
        const wids = onlyWorld ? [onlyWorld] : await listDirs(src.worldsDir)
        for (const wid of wids) {
          const wdir = path.join(src.worldsDir, wid)
          if (!existsSync(path.join(wdir, 'world.json'))) {
            if (onlyWorld) throw new Error(`Мир ${onlyWorld} не найден в ${src.worldsDir}`)
            continue
          }
          worldPlans.push(await loadWorldPlan(wdir))
        }
      }
    }
    for (const wp of worldPlans) warnings.push(...wp.warnings)

    const platformPlan = src.platformDir ? await loadPlatformPlan(src.platformDir, parts) : null
    if (platformPlan) warnings.push(...platformPlan.warnings)

    const totalFirestoreWrites = worldPlans.reduce((s, w) => s + w.estimatedWrites, 0) + (platformPlan?.estimatedWrites ?? 0)
    const authCount = platformPlan?.auth?.count ?? 0
    const passwordUsers = platformPlan?.auth?.passwordUsers ?? 0

    // Resolve SCRYPT hash config (CLI/env overrides embedded file in backup)
    const resolvedHashConfig = authHashConfig
      ? parseAuthHashConfig(authHashConfig)
      : (platformPlan?.auth?.embeddedHashConfig ? parseAuthHashConfig(platformPlan.auth.embeddedHashConfig) : null)

    log(`План восстановления${dryRun ? ' (DRY-RUN — ничего не записывается)' : ''}:`)
    log(`  Миров: ${worldPlans.length} (записей Firestore: ~${worldPlans.reduce((s, w) => s + w.estimatedWrites, 0)})`)
    for (const w of worldPlans) {
      log(`    • ${w.wid} «${w.name}»: ${w.docsCount} док. + ${w.imageFilesCount} картинок (${w.imageChunksCount} чанков)`)
    }
    if (platformPlan) {
      log(`  Платформа (записей Firestore: ~${platformPlan.estimatedWrites}):`)
      if (platformPlan.auth) {
        log(`    • Firebase Auth: ${authCount} аккаунт(ов), из них с паролем: ${passwordUsers}${resolvedHashConfig ? ' (SCRYPT-конфиг найден — пароли сохранятся)' : (passwordUsers ? ' (БЕЗ SCRYPT-конфига — пароли потребуют сброса, UID сохранятся)' : '')}`)
      }
      log(`    • Пользователи: ${platformPlan.usersCount} + ${platformPlan.userSubDocs} поддокументов (statSets, pf2eCharacters…)`)
      log(`    • Игры (campaigns): ${platformPlan.campaignsCount} + ${platformPlan.campaignSubDocs} поддокументов`)
      log(`    • Комнаты (rooms): ${platformPlan.roomsCount} + ${platformPlan.roomSubDocs} поддокументов`)
      log(`    • Верхнеуровневые коллекции: ${platformPlan.topLevel.map((x) => `${x.name}(${x.count})`).join(', ') || 'нет'}`)
      if (platformPlan.serviceImagesCount) {
        log(`    • Картинки новостей (serviceImageChunks): ${platformPlan.serviceImagesCount} файлов (${platformPlan.serviceImageChunksCount} чанков)`)
      }
      if (platformPlan.secretsCount) {
        log(`    • Секреты сервиса (serviceSecrets): ${platformPlan.secretsCount} док.`)
      }
    }
    log(`  Итого записей Firestore: ~${totalFirestoreWrites}${totalFirestoreWrites > 18_000 ? ' (ВНИМАНИЕ: больше дневного лимита Spark 20 000 — используйте --state для продолжения на следующий день или временно включите Blaze)' : ''}`)
    for (const w of warnings) log(`  ВНИМАНИЕ: ${w}`)

    const summary = {
      dryRun,
      paused: false,
      pauseReason: null,
      worlds: worldPlans.length,
      authImported: 0,
      authSkipped: 0,
      authErrors: [],
      strippedPasswords: 0,
      estimatedWrites: totalFirestoreWrites,
      writes: 0,
      skipped: 0,
      warnings,
    }
    if (dryRun) return summary

    const checkpoint = new Checkpoint(stateFile, projectId)
    await checkpoint.load()
    if (checkpoint.done.size) {
      log(`Загружен чекпоинт (${checkpoint.done.size} уже выполненных операций будут пропущены).`)
    }

    // ---- Step 1: Firebase Auth ----
    if (platformPlan?.auth && platformPlan.auth.count > 0) {
      if (!auth) {
        warnings.push('В бэкапе есть Firebase Auth (platform/auth/users.json), но auth-клиент не передан — импорт аккаунтов пропущен.')
      } else {
        const pendingUsers = platformPlan.auth.users.filter((u) => !checkpoint.has(`auth:${u.uid}`))
        summary.authSkipped = platformPlan.auth.users.length - pendingUsers.length
        if (pendingUsers.length) {
          const { records, strippedPasswords } = buildAuthImportRecords(pendingUsers, Boolean(resolvedHashConfig))
          summary.strippedPasswords = strippedPasswords
          if (strippedPasswords > 0) {
            const msg = `${strippedPasswords} аккаунт(ов) с паролем импортируются без хэшей паролей (не задан --auth-hash-config). Их UID и все права сохранятся, но для входа по почте им нужно будет один раз нажать «Забыли пароль».`
            warnings.push(msg)
            log(`  ВНИМАНИЕ: ${msg}`)
          }
          const importOpts = buildImportOptions(resolvedHashConfig)
          for (let i = 0; i < records.length; i += 500) {
            const slice = records.slice(i, i + 500)
            const res = await auth.importUsers(slice, importOpts)
            const failedIdx = new Set()
            for (const err of res.errors ?? []) {
              failedIdx.add(err.index)
              const bad = slice[err.index]
              const text = `Auth uid=${bad?.uid} (${bad?.email ?? 'без email'}): ${err.error?.message ?? err.error}`
              summary.authErrors.push(text)
              warnings.push(text)
              log(`  ОШИБКА AUTH: ${text}`)
            }
            const okKeys = []
            slice.forEach((rec, idx) => {
              if (!failedIdx.has(idx)) {
                summary.authImported++
                okKeys.push(`auth:${rec.uid}`)
              }
            })
            checkpoint.markAll(okKeys)
            await checkpoint.save()
          }
          log(`Firebase Auth: импортировано ${summary.authImported}, пропущено (чекпоинт) ${summary.authSkipped}, ошибок ${summary.authErrors.length}.`)
        } else {
          log(`Firebase Auth: все ${summary.authSkipped} аккаунтов уже отмечены в чекпоинте.`)
        }
      }
    }

    // ---- Step 2: Firestore ----
    const factories = decodeFactories ?? await defaultAdminFactories(db)
    const decode = (v) => decodeValue(v, factories)
    const writer = new AdminBatchWriter(db, {
      checkpoint,
      maxWrites,
      onProgress: (w, s) => log(`  … записано ${w} из ~${totalFirestoreWrites}${s ? ` (пропущено ${s})` : ''}`),
    })

    try {
      // 2a. Worlds + subcollections + world imageChunks
      for (const wp of worldPlans) {
        log(`Восстановление мира ${wp.wid} «${wp.name}»…`)
        const worldOwnerId = String(wp.worldData.ownerId ?? '')
        await writer.set(`worlds/${wp.wid}`, decode(wp.worldData))

        for (const sub of wp.subcollections) {
          const docs = docsOfCollectionJson(await readJsonOrNull(sub.file))
          if (sub.name === 'images') {
            for (const [id, rawMeta] of Object.entries(docs)) {
              const meta = { ...rawMeta }
              const info = !meta.deleted ? wp.imageMap.get(id) : null
              let buf = null
              if (info) {
                buf = await readFile(info.abs)
                meta.size = buf.length
                meta.chunkCount = chunkCountOf(buf.length)
              }
              await writer.set(`worlds/${wp.wid}/images/${id}`, decode(meta))
              if (buf) {
                const nChunks = meta.chunkCount
                const vis = {
                  visibility: meta.visibility ?? 'members',
                  allowedUids: Array.isArray(meta.allowedUids) ? meta.allowedUids : [],
                  createdBy: meta.createdBy ?? worldOwnerId,
                }
                const updatedAt = Number(meta.updatedAt) || Number(meta.createdAt) || Date.now()
                for (let n = 0; n < nChunks; n++) {
                  const part = Buffer.from(buf.subarray(n * IMAGE_CHUNK, (n + 1) * IMAGE_CHUNK))
                  const bytesVal = factories.rawBytes ? factories.rawBytes(part) : factories.bytes(part.toString('base64'))
                  await writer.set(
                    `worlds/${wp.wid}/imageChunks/${id}_${n}`,
                    { imageId: id, n, data: bytesVal, ...vis, updatedAt },
                    part.length + 1024,
                  )
                }
              }
            }
            continue
          }

          for (const [id, rawDoc] of Object.entries(docs)) {
            await writer.set(`worlds/${wp.wid}/${sub.name}/${id}`, decode(rawDoc))
          }
        }
      }

      // 2b. Platform collections
      if (platformPlan) {
        if (parts.has('users')) {
          const usersJson = await readJsonOrNull(path.join(platformPlan.dir, 'users', 'users.json'))
          const userDocs = docsOfCollectionJson(usersJson)
          for (const [uid, rawDoc] of Object.entries(userDocs)) {
            await writer.set(`users/${uid}`, decode(rawDoc))
          }
          for (const uid of await listDirs(path.join(platformPlan.dir, 'users'))) {
            for (const f of (await listFiles(path.join(platformPlan.dir, 'users', uid))).filter((x) => x.endsWith('.json'))) {
              const collName = f.slice(0, -5)
              const docs = docsOfCollectionJson(await readJsonOrNull(path.join(platformPlan.dir, 'users', uid, f)))
              for (const [id, rawDoc] of Object.entries(docs)) {
                await writer.set(`users/${uid}/${collName}/${id}`, decode(rawDoc))
              }
            }
          }
        }

        if (parts.has('campaigns')) {
          for (const cid of await listDirs(path.join(platformPlan.dir, 'campaigns'))) {
            const campJson = await readJsonOrNull(path.join(platformPlan.dir, 'campaigns', cid, 'campaign.json'))
            if (!campJson) continue
            const id = String(campJson.id ?? cid)
            await writer.set(`campaigns/${id}`, decode(campJson.data ?? {}))
            for (const f of (await listFiles(path.join(platformPlan.dir, 'campaigns', cid, 'data'))).filter((x) => x.endsWith('.json'))) {
              const collName = f.slice(0, -5)
              const docs = docsOfCollectionJson(await readJsonOrNull(path.join(platformPlan.dir, 'campaigns', cid, 'data', f)))
              for (const [docId, rawDoc] of Object.entries(docs)) {
                await writer.set(`campaigns/${id}/${collName}/${docId}`, decode(rawDoc))
              }
            }
          }
        }

        if (parts.has('rooms')) {
          for (const rid of await listDirs(path.join(platformPlan.dir, 'rooms'))) {
            const roomJson = await readJsonOrNull(path.join(platformPlan.dir, 'rooms', rid, 'room.json'))
            if (!roomJson) continue
            const id = String(roomJson.id ?? rid)
            await writer.set(`rooms/${id}`, decode(roomJson.data ?? {}))
            for (const f of (await listFiles(path.join(platformPlan.dir, 'rooms', rid, 'data'))).filter((x) => x.endsWith('.json'))) {
              const collName = f.slice(0, -5)
              const docs = docsOfCollectionJson(await readJsonOrNull(path.join(platformPlan.dir, 'rooms', rid, 'data', f)))
              for (const [docId, rawDoc] of Object.entries(docs)) {
                await writer.set(`rooms/${id}/${collName}/${docId}`, decode(rawDoc))
              }
            }
          }
        }

        if (parts.has('top')) {
          for (const entry of platformPlan.topLevel) {
            const docs = docsOfCollectionJson(await readJsonOrNull(entry.file))
            if (entry.name === 'serviceImages') {
              for (const [id, rawMeta] of Object.entries(docs)) {
                const meta = { ...rawMeta }
                const info = !meta.deleted ? platformPlan.serviceImageMap.get(id) : null
                let buf = null
                if (info) {
                  buf = await readFile(info.abs)
                  meta.size = buf.length
                  meta.chunkCount = chunkCountOf(buf.length)
                }
                await writer.set(`serviceImages/${id}`, decode(meta))
                if (buf) {
                  const nChunks = meta.chunkCount
                  const createdBy = String(meta.createdBy ?? '')
                  const createdAt = Number(meta.createdAt) || Date.now()
                  for (let n = 0; n < nChunks; n++) {
                    const part = Buffer.from(buf.subarray(n * IMAGE_CHUNK, (n + 1) * IMAGE_CHUNK))
                    const bytesVal = factories.rawBytes ? factories.rawBytes(part) : factories.bytes(part.toString('base64'))
                    await writer.set(
                      `serviceImageChunks/${id}_${n}`,
                      { imageId: id, n, data: bytesVal, createdBy, createdAt },
                      part.length + 1024,
                    )
                  }
                }
              }
              continue
            }

            for (const [id, rawDoc] of Object.entries(docs)) {
              await writer.set(`${entry.name}/${id}`, decode(rawDoc))
            }
          }
        }

        if (parts.has('secrets') && platformPlan.secretsCount > 0) {
          const secJson = await readJsonOrNull(path.join(platformPlan.dir, 'secrets', 'serviceSecrets.json'))
          for (const [id, rawDoc] of Object.entries(docsOfCollectionJson(secJson))) {
            await writer.set(`serviceSecrets/${id}`, decode(rawDoc))
          }
        }
      }

      await writer.flush()
    } catch (e) {
      if (e instanceof QuotaPauseError) {
        summary.paused = true
        summary.pauseReason = e.reason
        summary.writes = writer.writes
        summary.skipped = writer.skipped
        warnings.push(e.message)
        log(`\nПАУЗА: ${e.message}`)
        log(`Записано в этом запуске: ${writer.writes}, пропущено из чекпоинта: ${writer.skipped}.`)
        return summary
      }
      throw e
    }

    summary.writes = writer.writes
    summary.skipped = writer.skipped
    log(`\nВосстановление завершено! Записано документов Firestore: ${writer.writes}${writer.skipped ? ` (пропущено из чекпоинта: ${writer.skipped})` : ''}.`)
    return summary
  } finally {
    await src.cleanup()
  }
}

async function defaultAdminFactories(db) {
  const { Timestamp, GeoPoint } = await import('firebase-admin/firestore')
  return {
    timestamp: (s, ns) => new Timestamp(s, ns),
    bytes: (b64) => Buffer.from(b64, 'base64'),
    rawBytes: (buf) => buf,
    geopoint: (lat, lng) => new GeoPoint(lat, lng),
    ref: (p) => db.doc(p),
  }
}

// ---------------------------------------------------------------- CLI

function parseArgs(argv) {
  const args = {
    from: null,
    worldsDir: null,
    platformDir: null,
    world: null,
    only: null,
    dryRun: false,
    confirmProject: null,
    state: null,
    maxWrites: 0,
    authHashConfigPath: null,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--from') args.from = argv[++i]
    else if (a === '--worlds-dir') args.worldsDir = argv[++i]
    else if (a === '--platform-dir') args.platformDir = argv[++i]
    else if (a === '--world') args.world = argv[++i]
    else if (a === '--only') args.only = argv[++i].split(',').map((s) => s.trim()).filter(Boolean)
    else if (a === '--dry-run') args.dryRun = true
    else if (a === '--confirm-project') args.confirmProject = argv[++i]
    else if (a === '--state') args.state = argv[++i]
    else if (a === '--max-writes') args.maxWrites = Math.max(0, Number(argv[++i]) || 0)
    else if (a === '--auth-hash-config') args.authHashConfigPath = argv[++i]
    else if (a === '--help' || a === '-h') {
      console.log(`Использование:
  node restore.mjs --from <папка или .zip> --dry-run
  node restore.mjs --from <папка или .zip> --confirm-project <NEW_PROJECT_ID> [опции]

Опции:
  --from <путь>               папка с backups/ и platform/, папка одного мира или единый .zip архив
  --worlds-dir <папка>        явный путь к папке backups/ (если лежит отдельно)
  --platform-dir <папка>      явный путь к папке platform/ (если лежит отдельно)
  --confirm-project <id>      обязательное подтверждение project_id целевого Firebase-проекта (защита от ошибки)
  --dry-run                   проверить архив, SHA-256 картинок и объём записей БЕЗ изменений в Firebase
  --state <файл.json>         чекпоинт прогресса (позволяет продолжить на следующий день при лимите Spark 20k/день)
  --max-writes <N>            остановиться после N записей Firestore (удобно с --state, напр. 18000)
  --auth-hash-config <файл>   параметры SCRYPT из старого Firebase Console (для переноса паролей email+password)
  --only <список>             восстановить только части: auth,worlds,users,campaigns,rooms,top,secrets
  --world <worldId>           восстановить только один указанный мир`)
      process.exit(0)
    }
  }
  return args
}

function readServiceAccount() {
  const raw = (process.env.FIREBASE_SA ?? '').trim()
  if (!raw) throw new Error('Не задана переменная окружения FIREBASE_SA (JSON ключа сервисного аккаунта НОВОГО проекта).')
  const text = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')
  try { return JSON.parse(text) } catch { throw new Error('FIREBASE_SA не является корректным JSON ключа сервисного аккаунта.') }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args.from && !args.worldsDir && !args.platformDir) {
    args.from = '..'
  }
  let authHashConfig = null
  if (args.authHashConfigPath) {
    authHashConfig = await readFile(path.resolve(args.authHashConfigPath), 'utf8')
  } else if ((process.env.FIREBASE_AUTH_HASH_CONFIG ?? '').trim()) {
    authHashConfig = process.env.FIREBASE_AUTH_HASH_CONFIG
  }

  if (args.dryRun) {
    const res = await runRestore(null, null, {
      from: args.from,
      worldsDir: args.worldsDir,
      platformDir: args.platformDir,
      onlyWorld: args.world,
      only: args.only,
      dryRun: true,
      authHashConfig,
    })
    console.log(`\nПроверка завершена (dry-run). Предупреждений: ${res.warnings.length}.`)
    return
  }

  const sa = readServiceAccount()
  if (!args.confirmProject || args.confirmProject !== sa.project_id) {
    throw new Error(
      `Для защиты от случайной перезаписи укажите точное имя целевого проекта:\n` +
      `  --confirm-project ${sa.project_id}`,
    )
  }

  const { initializeApp, cert } = await import('firebase-admin/app')
  const { getFirestore } = await import('firebase-admin/firestore')
  const { getAuth } = await import('firebase-admin/auth')
  initializeApp({ credential: cert(sa), projectId: sa.project_id })
  const db = getFirestore()
  const auth = getAuth()

  const stateFile = args.state || `.restore-state-${sa.project_id}.json`
  console.log(`Целевой проект Firebase: ${sa.project_id} (чекпоинт: ${stateFile})`)
  const res = await runRestore(db, auth, {
    from: args.from,
    worldsDir: args.worldsDir,
    platformDir: args.platformDir,
    onlyWorld: args.world,
    only: args.only,
    dryRun: false,
    stateFile,
    projectId: sa.project_id,
    maxWrites: args.maxWrites,
    authHashConfig,
  })

  if (res.paused) {
    console.log(`\nЧтобы продолжить с места остановки, выполните ту же команду ещё раз (файл чекпоинта: ${stateFile}).`)
    process.exitCode = 2
    return
  }

  console.log(`
Чеклист переключения сайта Delve на проект «${sa.project_id}»:
  1. Firebase Console → Authentication → Settings → Authorized domains: добавить домен сайта (напр. solarvonbro.github.io)
     и включить провайдеры входа Google + Email/Password.
  2. Обновить .firebaserc → "default": "${sa.project_id}" и развернуть правила/индексы:
     firebase login && npm run deploy:rules
  3. Обновить src/firebaseConfig.ts (конфиг Web App нового проекта).
  4. Если используется Foundry VTT: обновить apiKey и projectId в foundry-module/dezremon-wiki-sync/scripts/constants.mjs
     и выполнить npm run pack:foundry (мастерам нужно будет скопировать новый ключ подключения).
  5. Если сменился UID админа: обновить firestore.rules (isAdmin), src/data/admin.ts и constants.mjs.
  6. Собрать и запушить в main (npm run build && git push) + обновить секрет FIREBASE_SA в репозитории автобэкапов.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((e) => { console.error(e?.stack ?? e); process.exit(1) })
}
