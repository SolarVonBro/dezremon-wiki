// Automated tests for backup-runner (backup.mjs, restore.mjs, zip-backup.mjs):
//   - Worlds + platform collections + serviceImages/serviceImageChunks + serviceSecrets + Firebase Auth
//   - Single-file portable ZIP pack & extract (with CRC-32 & path-traversal protection)
//   - Full end-to-end round-trip backup -> ZIP -> restore onto empty target project (multi-chunk images,
//     special Firestore types Timestamp/Bytes/GeoPoint/Ref, Auth with & without SCRYPT hash config)
//   - Resumable checkpoint restore across Spark daily write quota pauses
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { IMAGE_CHUNK, parseAuthHashConfig, runBackup } from '../backup-runner/backup.mjs'
import { QuotaPauseError, buildAuthImportRecords, runRestore } from '../backup-runner/restore.mjs'
import { extractZip, writeZip, zipBackupRoot, zipWorldFolder } from '../backup-runner/zip-backup.mjs'
import { NON_CONTENT_COLLECTIONS } from '../src/data/backup/format.ts'

// Lightweight duck-typed Firestore special types (matching firebase-admin/firestore interfaces)
class MockTimestamp {
  constructor(seconds, nanoseconds = 0) { this.seconds = seconds; this.nanoseconds = nanoseconds }
  toMillis() { return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6) }
}
class MockGeoPoint {
  constructor(latitude, longitude) { this.latitude = latitude; this.longitude = longitude }
  isEqual(other) { return other && other.latitude === this.latitude && other.longitude === this.longitude }
}

/**
 * In-memory mock of firebase-admin Firestore supporting reads, listCollections, getAll, and batch().set().
 * Stores documents inside a nested `{ [coll]: { [id]: { data, sub } } }` tree.
 */
function createMockDb(initialTree = {}, { failAfterWrites = 0 } = {}) {
  const tree = structuredCloneTree(initialTree)
  let totalWrites = 0
  let batchCommits = 0

  function getNode(p, create = false) {
    const parts = p.split('/')
    let curMap = tree
    let node = null
    for (let i = 0; i < parts.length; i += 2) {
      const coll = parts[i]
      const id = parts[i + 1]
      if (!curMap[coll]) {
        if (!create) return undefined
        curMap[coll] = {}
      }
      if (!curMap[coll][id]) {
        if (!create) return undefined
        curMap[coll][id] = { data: {}, sub: {} }
      }
      node = curMap[coll][id]
      if (i + 2 < parts.length) {
        if (!node.sub) {
          if (!create) return undefined
          node.sub = {}
        }
        curMap = node.sub
      }
    }
    return node
  }

  function makeDocRef(p) {
    const parts = p.split('/')
    const ref = {
      id: parts.at(-1),
      path: p,
      firestore: db,
      async get() {
        const node = getNode(p, false)
        return {
          id: parts.at(-1),
          exists: node !== undefined,
          data: () => node?.data ?? {},
          get: (k) => node?.data?.[k],
          ref,
        }
      },
      async listCollections() {
        const node = getNode(p, false)
        const subs = node?.sub ?? {}
        return Object.keys(subs).map((name) => makeCollRef(`${p}/${name}`))
      },
    }
    return ref
  }

  function makeCollRef(p) {
    const parts = p.split('/')
    return {
      id: parts.at(-1),
      path: p,
      async get() {
        let map
        if (parts.length === 1) {
          map = tree[parts[0]] ?? {}
        } else {
          const parent = getNode(parts.slice(0, -1).join('/'), false)
          map = parent?.sub?.[parts.at(-1)] ?? {}
        }
        const docs = Object.entries(map).map(([id, node]) => {
          const ref = makeDocRef(`${p}/${id}`)
          return { id, exists: true, data: () => node.data ?? {}, get: (k) => node.data?.[k], ref }
        })
        return { size: docs.length, docs }
      },
    }
  }

  const db = {
    tree,
    get stats() { return { totalWrites, batchCommits } },
    collection: (name) => makeCollRef(name),
    doc: (p) => makeDocRef(p),
    async getAll(...refs) { return Promise.all(refs.map((r) => r.get())) },
    async listCollections() { return Object.keys(tree).map((name) => makeCollRef(name)) },
    batch() {
      const ops = []
      return {
        set(ref, data) { ops.push({ path: ref.path, data }) },
        async commit() {
          if (failAfterWrites > 0 && totalWrites + ops.length > failAfterWrites) {
            const err = new Error('8 RESOURCE_EXHAUSTED: Quota exceeded')
            err.code = 8
            throw err
          }
          for (const op of ops) {
            const node = getNode(op.path, true)
            node.data = op.data
          }
          totalWrites += ops.length
          batchCommits++
        },
      }
    },
  }
  return db
}

function structuredCloneTree(obj) {
  if (obj === null || typeof obj !== 'object') return obj
  if (Buffer.isBuffer(obj)) return Buffer.from(obj)
  if (obj instanceof Uint8Array) return Buffer.from(obj)
  if (obj instanceof MockTimestamp) return new MockTimestamp(obj.seconds, obj.nanoseconds)
  if (obj instanceof MockGeoPoint) return new MockGeoPoint(obj.latitude, obj.longitude)
  if (Array.isArray(obj)) return obj.map(structuredCloneTree)
  const out = {}
  for (const [k, v] of Object.entries(obj)) out[k] = structuredCloneTree(v)
  return out
}

function createMockAuth(initialUsers = []) {
  const users = new Map(initialUsers.map((u) => [u.uid, u]))
  const importCalls = []
  return {
    users,
    importCalls,
    async listUsers(limit = 1000, pageToken) {
      const all = [...users.values()]
      const start = pageToken ? Number(pageToken) : 0
      const slice = all.slice(start, start + limit)
      const next = start + limit < all.length ? String(start + limit) : undefined
      return { users: slice, pageToken: next }
    },
    async importUsers(records, options) {
      importCalls.push({ records, options })
      for (const r of records) users.set(r.uid, r)
      return { successCount: records.length, failureCount: 0, errors: [] }
    },
  }
}

function mockFactories(db) {
  return {
    timestamp: (s, ns) => new MockTimestamp(s, ns),
    bytes: (b64) => Buffer.from(b64, 'base64'),
    rawBytes: (buf) => Buffer.from(buf),
    geopoint: (lat, lng) => new MockGeoPoint(lat, lng),
    ref: (p) => db.doc(p),
  }
}

let passed = 0
let failed = 0
async function test(name, fn) {
  try {
    await fn()
    passed++
    console.log('  ✓', name)
  } catch (e) {
    failed++
    console.error('  ✗', name, '\n     ', e?.stack ?? e)
  }
}

// Multi-chunk world image (> 900 KB = 2 chunks), service news image, and custom emojis
const bigWorldImg = Buffer.alloc(IMAGE_CHUNK + 4096)
for (let i = 0; i < bigWorldImg.length; i++) bigWorldImg[i] = (i * 31 + 7) & 0xff
const smallNewsImg = Buffer.from([0x52, 0x49, 0x46, 0x46, 0xaa, 0xbb, 0xcc, 0xdd, 0xee])
const worldEmojiBytes = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x10, 0x20, 0x30, 0x40])
const serviceEmojiBytes = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00])
const refTargetDb = createMockDb({})

const sourceDb = createMockDb({
  worlds: {
    w1: {
      data: {
        name: 'Дезремон',
        ownerId: 'u1',
        isPublic: true,
        createdTs: new MockTimestamp(1700000000, 500000000),
        pin: new MockGeoPoint(55.75, 37.61),
      },
      sub: {
        entities: {
          e1: {
            data: {
              name: 'Азар',
              visibility: 'public',
              backgroundImageId: 'img1',
              rawPayload: Buffer.from([1, 2, 3, 4]),
              originRef: refTargetDb.doc('worlds/w1/entities/e1'),
              reactions: { u_1f525: ['u1', 'u2'], w_em1: ['u1'] },
            },
          },
        },
        emojis: {
          em1: {
            data: {
              id: 'em1', scope: 'world', name: 'дракон', mime: 'image/webp', animated: false,
              width: 128, height: 128, size: worldEmojiBytes.length, data: worldEmojiBytes,
              createdBy: 'u1', createdAt: 1700001500, updatedAt: 1700001500, deleted: false,
            },
          },
        },
        secrets: { e1: { data: { html: '<p>Тайна мастера</p>', gmNotes: 'Босс' } } },
        comments: { c1: { data: { text: 'Привет', likes: ['u1'] } } },
        joinRequests: { u2: { data: { uid: 'u2', status: 'pending' } } },
        bans: { u9: { data: { uid: 'u9', reason: 'Спам' } } },
        pf2eNpcs: { npc1: { data: { name: 'Дракон', level: 12 } } },
        members: { u1: { data: { uid: 'u1', role: 'owner', displayName: 'Админ' } } },
        images: {
          img1: {
            data: {
              id: 'img1',
              mime: 'image/webp',
              size: bigWorldImg.length,
              chunkCount: 2,
              visibility: 'public',
              allowedUids: [],
              createdBy: 'u1',
              updatedAt: 1700001000,
            },
          },
        },
        imageChunks: {
          img1_0: { data: { imageId: 'img1', n: 0, data: bigWorldImg.subarray(0, IMAGE_CHUNK) } },
          img1_1: { data: { imageId: 'img1', n: 1, data: bigWorldImg.subarray(IMAGE_CHUNK) } },
        },
      },
    },
  },
  users: {
    u1: {
      data: { uid: 'u1', displayName: 'Админ', email: 'admin@example.com' },
      sub: {
        statSets: { s1: { data: { name: 'Маг', scores: [15, 14, 13, 12, 10, 8] } } },
        pf2eCharacters: { p1: { data: { name: 'Диармад', level: 5 } } },
      },
    },
    u2: { data: { uid: 'u2', displayName: 'Игрок без мира', email: 'player@example.com' } },
  },
  campaigns: {
    camp1: {
      data: { name: 'Тёмные тропы', worldId: 'w1', ownerId: 'u1', memberUids: ['u1'] },
      sub: {
        participants: { u1: { data: { uid: 'u1', role: 'gm' } } },
        sessions: { ses1: { data: { number: 1, title: 'Сессия 1' } } },
        invites: { inv1: { data: { code: 'inv1', role: 'player' } } },
        applications: { u2: { data: { uid: 'u2', status: 'pending' } } },
      },
    },
  },
  rooms: {
    room1: {
      data: { name: 'Таверна', ownerId: 'u1', memberUids: ['u1'] },
      sub: {
        tracks: { main: { data: { name: 'Музыка', queue: [] } } },
        playlists: { pl1: { data: { name: 'Бой', items: [] } } },
        messages: { m1: { data: { text: 'Добро пожаловать' } } },
        listeners: { u1: { data: { uid: 'u1', at: 123 } } },
      },
    },
  },
  profiles: { u1: { data: { uid: 'u1', displayName: 'Админ' } } },
  service: { config: { data: { youtubeApiKey: 'test-key' } } },
  serviceBans: { u9: { data: { uid: 'u9', reason: 'Бан' } } },
  serviceNews: { n1: { data: { title: 'Релиз 1.11', coverImageId: 'svc_cover1', published: true } } },
  serviceImages: {
    svc_cover1: {
      data: {
        id: 'svc_cover1',
        mime: 'image/webp',
        size: smallNewsImg.length,
        chunkCount: 1,
        createdBy: 'u1',
        createdAt: 1700002000,
      },
    },
  },
  serviceImageChunks: {
    svc_cover1_0: { data: { imageId: 'svc_cover1', n: 0, data: smallNewsImg, createdBy: 'u1', createdAt: 1700002000 } },
  },
  serviceEmojis: {
    sem1: {
      data: {
        id: 'sem1', scope: 'service', name: 'catjam', mime: 'image/gif', animated: true,
        width: 128, height: 128, size: serviceEmojiBytes.length, data: serviceEmojiBytes,
        createdBy: 'u1', createdAt: 1700002500, updatedAt: 1700002500, deleted: false,
      },
    },
  },
  serviceSecrets: {
    telegram: { data: { botToken: '123456:SECRET_TOKEN', chatId: '-1001234', topicId: 42 } },
  },
  usage: { w1: { data: { bytes: 100 } } },
})

const sourceAuth = createMockAuth([
  {
    uid: 'u1',
    email: 'admin@example.com',
    emailVerified: true,
    displayName: 'Админ',
    disabled: false,
    metadata: { creationTime: 'Sat, 21 Nov 2026 05:00:00 GMT' },
    providerData: [{ uid: 'google-sub-1', providerId: 'google.com', email: 'admin@example.com', displayName: 'Админ' }],
  },
  {
    uid: 'u2',
    email: 'player@example.com',
    emailVerified: false,
    displayName: 'Игрок',
    disabled: false,
    passwordHash: Buffer.from('fake-hash-bytes').toString('base64'),
    passwordSalt: Buffer.from('fake-salt').toString('base64'),
    metadata: { creationTime: 'Sun, 22 Nov 2026 10:00:00 GMT' },
    providerData: [{ uid: 'player@example.com', providerId: 'password', email: 'player@example.com' }],
  },
])

const CONSOLE_HASH_TEXT = `
hash_config {
  algorithm: SCRYPT,
  base64_signer_key: "c2lnbmVyLWtleS10ZXN0",
  base64_salt_separator: "Bw==",
  rounds: 8,
  mem_cost: 14,
}
`

const tmp = await mkdtemp(path.join(os.tmpdir(), 'dezremon-backup-test-'))
const backupRoot = path.join(tmp, 'full-snap')
const out = path.join(backupRoot, 'backups')
const platformOut = path.join(backupRoot, 'platform')
const archivePath = path.join(tmp, 'delve-full-backup.zip')

try {
  await test('NON_CONTENT_COLLECTIONS excludes bans and joinRequests so browser restoreWorld never fails', () => {
    assert.equal(NON_CONTENT_COLLECTIONS.has('bans'), true)
    assert.equal(NON_CONTENT_COLLECTIONS.has('joinRequests'), true)
  })

  await test('parseAuthHashConfig parses both Firebase Console proto-text (quoted & unquoted) and JSON', () => {
    const fromProto = parseAuthHashConfig(CONSOLE_HASH_TEXT)
    assert.deepEqual(fromProto, {
      algorithm: 'SCRYPT',
      base64_signer_key: 'c2lnbmVyLWtleS10ZXN0',
      base64_salt_separator: 'Bw==',
      rounds: 8,
      mem_cost: 14,
    })
    const fromUnquoted = parseAuthHashConfig(`
hash_config {
  algorithm: SCRYPT,
  base64_signer_key: c2lnbmVyLWtleS10ZXN0,
  base64_salt_separator: Bw==,
  rounds: 8,
  mem_cost: 14,
}`)
    assert.deepEqual(fromUnquoted, fromProto)
    const fromJson = parseAuthHashConfig(JSON.stringify({
      signerKey: 'c2lnbmVyLWtleS10ZXN0',
      saltSeparator: 'Bw==',
      rounds: 8,
      memoryCost: 14,
    }))
    assert.deepEqual(fromJson, fromProto)
    assert.throws(() => parseAuthHashConfig('{"algorithm":"BCRYPT"}'))
  })

  await test('runBackup dumps worlds, multi-chunk images, serviceImages, serviceSecrets, and Firebase Auth', async () => {
    const r1 = await runBackup(sourceDb, {
      out,
      platformOut,
      auth: sourceAuth,
      includeSecrets: true,
      authHashConfig: CONSOLE_HASH_TEXT,
      log: () => {},
    })
    assert.ok(r1.changed > 0)
    assert.equal(r1.warnings.length, 0)
    assert.equal(r1.authUsers, 2)
    assert.equal(r1.passwordUsers, 1)

    const wManifest = JSON.parse(await readFile(path.join(out, 'w1', 'manifest.json'), 'utf8'))
    assert.equal(wManifest.world.name, 'Дезремон')
    assert.equal(wManifest.counts.entities, 1)
    assert.equal(wManifest.counts.secrets, 1)
    assert.equal(wManifest.counts.pf2eNpcs, 1)
    assert.equal(wManifest.images.count, 1)
    const savedWorldImg = await readFile(path.join(out, 'w1', 'images', 'img1.webp'))
    assert.equal(savedWorldImg.equals(bigWorldImg), true)

    const pManifest = JSON.parse(await readFile(path.join(platformOut, 'manifest.json'), 'utf8'))
    assert.equal(pManifest.counts.users, 2)
    assert.equal(pManifest.counts.userSubcollections.statSets, 1)
    assert.equal(pManifest.counts.userSubcollections.pf2eCharacters, 1)
    assert.equal(pManifest.counts.campaigns, 1)
    assert.equal(pManifest.counts.campaignSubcollections.applications, 1)
    assert.equal(pManifest.counts.rooms, 1)
    assert.equal(pManifest.counts.roomSubcollections.listeners, undefined)
    assert.equal(pManifest.counts.topLevel.serviceNews, 1)
    assert.equal(pManifest.counts.topLevel.serviceImages, 1)
    assert.equal(pManifest.counts.topLevel.usage, undefined)
    assert.equal(pManifest.counts.secrets, 1)
    assert.equal(pManifest.serviceImages.count, 1)
    assert.deepEqual(pManifest.auth, { count: 2, passwordUsers: 1, hasHashConfig: true })

    const savedNewsImg = await readFile(path.join(platformOut, 'service-images', 'svc_cover1.webp'))
    assert.equal(savedNewsImg.equals(smallNewsImg), true)
    const savedSecrets = JSON.parse(await readFile(path.join(platformOut, 'secrets', 'serviceSecrets.json'), 'utf8'))
    assert.equal(savedSecrets.docs.telegram.botToken, '123456:SECRET_TOKEN')
  })

  await test('second identical runBackup is 100% idempotent (0 changed files, 0 image re-downloads)', async () => {
    const r2 = await runBackup(sourceDb, {
      out,
      platformOut,
      auth: sourceAuth,
      includeSecrets: true,
      authHashConfig: CONSOLE_HASH_TEXT,
      log: () => {},
    })
    assert.equal(r2.changed, 0)
    assert.equal(r2.warnings.length, 0)
  })

  await test('zipBackupRoot packs full service backup into one ZIP and extractZip verifies CRC & rejects traversal', async () => {
    const z = zipBackupRoot(backupRoot, archivePath)
    assert.equal(z.kind, 'full')
    assert.ok(z.entries >= 20)

    const singleZip = zipWorldFolder(path.join(out, 'w1'), path.join(tmp, 'world-only.zip'))
    assert.equal(singleZip.kind, 'world')
    assert.equal(singleZip.world, 'Дезремон')

    // Verify extractZip rejects path-traversal entry
    const badZip = path.join(tmp, 'evil.zip')
    const dummyFile = path.join(tmp, 'dummy.txt')
    await writeFile(dummyFile, 'hi')
    writeZip(badZip, [{ rel: '../escape.txt', abs: dummyFile }])
    assert.throws(() => extractZip(badZip, path.join(tmp, 'evil-out')), /Небезопасный путь/)
  })

  await test('full round-trip restore from single ZIP reconstructs ALL Firestore data, chunks, types & Auth UIDs', async () => {
    const targetDb = createMockDb({})
    const targetAuth = createMockAuth([])

    // Dry-run first: touches nothing
    const dry = await runRestore(targetDb, targetAuth, { from: archivePath, dryRun: true, log: () => {} })
    assert.equal(dry.dryRun, true)
    assert.equal(dry.warnings.length, 0)
    assert.equal(targetDb.stats.totalWrites, 0)
    assert.equal(targetAuth.users.size, 0)

    // Real full restore from the single ZIP archive
    const res = await runRestore(targetDb, targetAuth, {
      from: archivePath,
      projectId: 'new-delve-project',
      decodeFactories: mockFactories(targetDb),
      log: () => {},
    })
    assert.equal(res.paused, false)
    assert.equal(res.warnings.length, 0)
    assert.equal(res.authImported, 2)
    assert.equal(res.strippedPasswords, 0)
    assert.equal(res.writes, dry.estimatedWrites)

    // Auth users imported with exact UIDs, Google provider kept, 'password' stripped from providerData, SCRYPT passed
    assert.equal(targetAuth.users.size, 2)
    assert.equal(targetAuth.importCalls.length, 1)
    assert.equal(targetAuth.importCalls[0].options.hash.algorithm, 'SCRYPT')
    assert.equal(targetAuth.importCalls[0].options.hash.rounds, 8)
    const u1Auth = targetAuth.users.get('u1')
    assert.equal(u1Auth.providerData[0].providerId, 'google.com')
    const u2Auth = targetAuth.users.get('u2')
    assert.equal(u2Auth.providerData, undefined) // 'password' must NOT be in providerData
    assert.equal(Buffer.isBuffer(u2Auth.passwordHash), true)
    assert.equal(Buffer.isBuffer(u2Auth.passwordSalt), true)

    // World document + special Firestore types (Timestamp, GeoPoint, Bytes, DocumentReference)
    const w1 = targetDb.tree.worlds.w1
    assert.equal(w1.data.name, 'Дезремон')
    assert.equal(w1.data.createdTs.seconds, 1700000000)
    assert.equal(w1.data.pin.latitude, 55.75)
    assert.equal(w1.sub.entities.e1.data.rawPayload.equals(Buffer.from([1, 2, 3, 4])), true)
    assert.equal(w1.sub.entities.e1.data.originRef.path, 'worlds/w1/entities/e1')

    // Critical check: worlds/w1/users subcollection MUST NOT be created from data/users.json
    assert.equal(w1.sub.users, undefined)

    // Secrets, members, bans, joinRequests, pf2eNpcs, custom emojis & reactions all restored
    assert.equal(w1.sub.secrets.e1.data.gmNotes, 'Босс')
    assert.equal(w1.sub.members.u1.data.role, 'owner')
    assert.equal(w1.sub.bans.u9.data.reason, 'Спам')
    assert.equal(w1.sub.joinRequests.u2.data.status, 'pending')
    assert.equal(w1.sub.pf2eNpcs.npc1.data.level, 12)
    assert.deepEqual(w1.sub.entities.e1.data.reactions, { u_1f525: ['u1', 'u2'], w_em1: ['u1'] })
    assert.equal(w1.sub.emojis.em1.data.name, 'дракон')
    assert.equal(w1.sub.emojis.em1.data.data.equals(worldEmojiBytes), true)

    // Multi-chunk world image rebuilt identically (2 chunks -> exact bytes!)
    const rebuiltWorldImg = Buffer.concat([w1.sub.imageChunks.img1_0.data.data, w1.sub.imageChunks.img1_1.data.data])
    assert.equal(rebuiltWorldImg.equals(bigWorldImg), true)
    assert.equal(w1.sub.imageChunks.img1_0.data.visibility, 'public')
    assert.equal(w1.sub.imageChunks.img1_0.data.createdBy, 'u1')

    // Platform collections: users + subcollections, campaigns + applications, rooms, top-level, serviceImageChunks, secrets
    assert.equal(targetDb.tree.users.u1.sub.statSets.s1.data.name, 'Маг')
    assert.equal(targetDb.tree.users.u1.sub.pf2eCharacters.p1.data.name, 'Диармад')
    assert.equal(targetDb.tree.campaigns.camp1.sub.applications.u2.data.status, 'pending')
    assert.equal(targetDb.tree.rooms.room1.sub.playlists.pl1.data.name, 'Бой')
    assert.equal(targetDb.tree.rooms.room1.sub.listeners, undefined)
    assert.equal(targetDb.tree.profiles.u1.data.displayName, 'Админ')
    assert.equal(targetDb.tree.service.config.data.youtubeApiKey, 'test-key')
    assert.equal(targetDb.tree.serviceBans.u9.data.reason, 'Бан')
    assert.equal(targetDb.tree.serviceNews.n1.data.title, 'Релиз 1.11')
    assert.equal(targetDb.tree.serviceImageChunks.svc_cover1_0.data.data.equals(smallNewsImg), true)
    assert.equal(targetDb.tree.serviceEmojis.sem1.data.name, 'catjam')
    assert.equal(targetDb.tree.serviceEmojis.sem1.data.animated, true)
    assert.equal(targetDb.tree.serviceEmojis.sem1.data.data.equals(serviceEmojiBytes), true)
    assert.equal(targetDb.tree.serviceSecrets.telegram.data.botToken, '123456:SECRET_TOKEN')
  })

  await test('buildAuthImportRecords gracefully strips password hashes when SCRYPT config is absent', () => {
    const { records, strippedPasswords } = buildAuthImportRecords([...sourceAuth.users.values()], false)
    assert.equal(strippedPasswords, 1)
    assert.equal(records.find((r) => r.uid === 'u2').passwordHash, undefined)
    assert.equal(records.find((r) => r.uid === 'u2').email, 'player@example.com')
    assert.equal(records.find((r) => r.uid === 'u1').providerData[0].providerId, 'google.com')
  })

  await test('checkpoint resume cleanly continues after hitting Spark write quota / --max-writes', async () => {
    const stateFile = path.join(tmp, 'resume-state.json')
    const targetDb = createMockDb({})
    const targetAuth = createMockAuth([])

    // Pass 1: pause cleanly after 10 writes
    const p1 = await runRestore(targetDb, targetAuth, {
      from: archivePath,
      stateFile,
      projectId: 'spark-target',
      maxWrites: 10,
      decodeFactories: mockFactories(targetDb),
      log: () => {},
    })
    assert.equal(p1.paused, true)
    assert.equal(p1.pauseReason, 'max-writes')
    assert.equal(p1.writes, 10)
    assert.equal(p1.authImported, 2)

    // Pass 2: resume from checkpoint -> skips auth & first 10 docs, finishes the rest with 0 duplicate writes
    const p2 = await runRestore(targetDb, targetAuth, {
      from: archivePath,
      stateFile,
      projectId: 'spark-target',
      decodeFactories: mockFactories(targetDb),
      log: () => {},
    })
    assert.equal(p2.paused, false)
    assert.equal(p2.authImported, 0)
    assert.equal(p2.authSkipped, 2)
    assert.equal(p2.skipped, 10)
    assert.equal(p1.writes + p2.writes, p2.estimatedWrites)
    assert.equal(targetDb.stats.totalWrites, p2.estimatedWrites)
    assert.equal(targetDb.tree.serviceSecrets.telegram.data.botToken, '123456:SECRET_TOKEN')

    // Wrong projectId with existing checkpoint must refuse to run
    await assert.rejects(
      () => runRestore(targetDb, targetAuth, { from: archivePath, stateFile, projectId: 'other-project', decodeFactories: mockFactories(targetDb), log: () => {} }),
      /для другого проекта/,
    )
  })

  await test('RESOURCE_EXHAUSTED mid-restore saves checkpoint and returns paused status', async () => {
    const stateFile = path.join(tmp, 'quota-state.json')
    const quotaDb = createMockDb({}, { failAfterWrites: 5 })
    const targetAuth = createMockAuth([])
    const r = await runRestore(quotaDb, targetAuth, {
      from: archivePath,
      stateFile,
      projectId: 'quota-proj',
      decodeFactories: mockFactories(quotaDb),
      log: () => {},
    })
    assert.equal(r.paused, true)
    assert.equal(r.pauseReason, 'quota')
    assert.ok(r.warnings.some((w) => /20 000/.test(w)))
    // QuotaPauseError is exported and constructible
    assert.equal(new QuotaPauseError('quota', 'test', {}).reason, 'quota')
  })
} finally {
  await rm(tmp, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
