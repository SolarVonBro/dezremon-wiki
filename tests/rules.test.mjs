// Security rules tests against the Firestore emulator.
// Run: npm run emulators (in another terminal), then: node tests/rules.test.mjs
import { readFileSync } from 'node:fs'
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing'
import {
  doc, setDoc, getDoc, updateDoc, writeBatch, collection, query, where, getDocs, collectionGroup, deleteDoc, onSnapshot,
} from 'firebase/firestore'

const env = await initializeTestEnvironment({
  projectId: 'demo-dezremon',
  firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8080 },
})
await env.clearFirestore()

let passed = 0, failed = 0
async function t(name, fn) {
  try { await fn(); passed++; console.log('  ✓', name) } catch (e) { failed++; console.log('  ✗', name, '\n     ', e?.message?.split('\n')[0]) }
}

const owner = env.authenticatedContext('owner', { email: 'o@x.ru' }).firestore()
const player = env.authenticatedContext('player', { email: 'p@x.ru' }).firestore()
const player2 = env.authenticatedContext('player2').firestore()
const stranger = env.authenticatedContext('stranger').firestore()
const guest = env.unauthenticatedContext().firestore()
const now = Date.now()
const V = (visibility, extra = {}) => ({ visibility, allowedUids: [], createdBy: 'owner', createdAt: now, updatedAt: now, updatedBy: 'owner', ...extra })
const settings = { disabledTypes: [], customTypes: [], playerCreateTypes: ['journal', 'note'], playersCanPost: true, defaultVisibility: 'members', dashboardPins: [], mainCalendarId: null, accent: null }

console.log('worlds & membership')
await t('owner creates world + owner member in one batch', async () => {
  for (const [id, isPublic] of [['w1', false], ['w2', true]]) {
    const b = writeBatch(owner)
    b.set(doc(owner, 'worlds', id), { name: id, description: '', ownerId: 'owner', isPublic, imageId: null, headerImageId: null, aclVersion: 0, settings, createdAt: now, updatedAt: now })
    b.set(doc(owner, 'worlds', id, 'members', 'owner'), { uid: 'owner', role: 'owner', displayName: 'O', email: '', photoURL: null, joinedAt: now })
    await assertSucceeds(b.commit())
  }
})
await t('stranger cannot claim ownership of a foreign world', () => assertFails(setDoc(doc(stranger, 'worlds', 'w1', 'members', 'stranger'), { uid: 'stranger', role: 'owner' })))
await t('stranger cannot read a closed world', () => assertFails(getDoc(doc(stranger, 'worlds', 'w1'))))
await t('guest can read a public world and list public worlds only', async () => {
  await assertSucceeds(getDoc(doc(guest, 'worlds', 'w2')))
  const pub = await assertSucceeds(getDocs(query(collection(guest, 'worlds'), where('isPublic', '==', true))))
  if (pub.size !== 1 || pub.docs[0].id !== 'w2') throw new Error('expected only w2, got ' + pub.size)
  await assertFails(getDocs(collection(guest, 'worlds')))
  await assertFails(getDocs(collection(stranger, 'worlds')))
})
await t('master creates invites', async () => {
  await assertSucceeds(setDoc(doc(owner, 'worlds', 'w1', 'invites', 'inv1'), { code: 'inv1', role: 'player', createdBy: 'owner', createdAt: now, expiresAt: now + 86400000, note: '', worldName: 'w1' }))
  await assertSucceeds(setDoc(doc(owner, 'worlds', 'w1', 'invites', 'old'), { code: 'old', role: 'player', createdBy: 'owner', createdAt: now, expiresAt: now - 1000, note: '' }))
})
await t('player cannot join without invite', () => assertFails(setDoc(doc(player, 'worlds', 'w1', 'members', 'player'), { uid: 'player', role: 'player', inviteCode: 'nope' })))
await t('player cannot use a player invite to become master', () => assertFails(setDoc(doc(player, 'worlds', 'w1', 'members', 'player'), { uid: 'player', role: 'master', inviteCode: 'inv1' })))
await t('player cannot use an expired invite', () => assertFails(setDoc(doc(player, 'worlds', 'w1', 'members', 'player'), { uid: 'player', role: 'player', inviteCode: 'old' })))
await t('player can read the invite and join', async () => {
  await assertSucceeds(getDoc(doc(player, 'worlds', 'w1', 'invites', 'inv1')))
  await assertSucceeds(setDoc(doc(player, 'worlds', 'w1', 'members', 'player'), { uid: 'player', role: 'player', inviteCode: 'inv1', displayName: 'P', email: '', photoURL: null, joinedAt: now }))
  await assertSucceeds(setDoc(doc(player2, 'worlds', 'w1', 'members', 'player2'), { uid: 'player2', role: 'player', inviteCode: 'inv1', displayName: 'P2', email: '', photoURL: null, joinedAt: now }))
})
await t('player cannot promote himself', () => assertFails(updateDoc(doc(player, 'worlds', 'w1', 'members', 'player'), { role: 'master' })))
await t('player cannot list invites', () => assertFails(getDocs(collection(player, 'worlds', 'w1', 'invites'))))
await t('"my worlds" collection-group query works', async () => {
  const s = await assertSucceeds(getDocs(query(collectionGroup(player, 'members'), where('uid', '==', 'player'))))
  if (s.size !== 1) throw new Error('expected 1, got ' + s.size)
})

console.log('entities & visibility')
const base = { type: 'character', kind: '', parentId: null, tagIds: [], fields: {}, attributes: [], editorUids: [], hasSecrets: false, deleted: false }
await t('master writes entities of every visibility (+ bodies, secrets)', async () => {
  const b = writeBatch(owner)
  b.set(doc(owner, 'worlds', 'w1', 'entities', 'pub'), { ...base, name: 'Pub', ...V('public') })
  b.set(doc(owner, 'worlds', 'w1', 'entities', 'mem'), { ...base, name: 'Mem', ...V('members') })
  b.set(doc(owner, 'worlds', 'w1', 'entities', 'gm'), { ...base, name: 'Gm', hasSecrets: true, ...V('master') })
  b.set(doc(owner, 'worlds', 'w1', 'entities', 'cus'), { ...base, name: 'Cus', ...V('custom', { allowedUids: ['player'] }) })
  b.set(doc(owner, 'worlds', 'w1', 'bodies', 'mem'), { html: '<p>x</p>', rev: 1, ...V('members') })
  b.set(doc(owner, 'worlds', 'w1', 'bodies', 'gm'), { html: '<p>gm</p>', rev: 1, ...V('master') })
  b.set(doc(owner, 'worlds', 'w1', 'secrets', 'gm'), { html: '<div data-secret>s</div>', attributes: [], gmNotes: '', rev: 1 })
  for (const id of ['p2', 'm2']) b.set(doc(owner, 'worlds', 'w2', 'entities', id), { ...base, name: id, ...V(id === 'p2' ? 'public' : 'members') })
  await assertSucceeds(b.commit())
})
const ents = (db, w = 'w1') => collection(db, 'worlds', w, 'entities')
await t('player: visibility in [public, members] query', async () => {
  const s = await assertSucceeds(getDocs(query(ents(player), where('visibility', 'in', ['public', 'members']), where('updatedAt', '>', 0))))
  if (s.size !== 2) throw new Error('expected 2, got ' + s.size)
})
await t('player: allowedUids query returns the shared entity', async () => {
  const s = await assertSucceeds(getDocs(query(ents(player), where('allowedUids', 'array-contains', 'player'), where('updatedAt', '>', 0))))
  if (s.size !== 1) throw new Error('expected 1, got ' + s.size)
})
await t('player: createdBy query', () => assertSucceeds(getDocs(query(ents(player), where('createdBy', '==', 'player'), where('updatedAt', '>', 0)))))
await t('player: unconstrained query is rejected', () => assertFails(getDocs(query(ents(player), where('updatedAt', '>', 0)))))
await t('player cannot read master-only entity', () => assertFails(getDoc(doc(player, 'worlds', 'w1', 'entities', 'gm'))))
await t('player2 cannot read entity shared only with player', () => assertFails(getDoc(doc(player2, 'worlds', 'w1', 'entities', 'cus'))))
await t('player reads members body, not master body, never secrets', async () => {
  await assertSucceeds(getDoc(doc(player, 'worlds', 'w1', 'bodies', 'mem')))
  await assertFails(getDoc(doc(player, 'worlds', 'w1', 'bodies', 'gm')))
  await assertFails(getDoc(doc(player, 'worlds', 'w1', 'secrets', 'gm')))
})
await t('guest: closed world entities are hidden', () => assertFails(getDocs(query(ents(guest), where('visibility', '==', 'public'), where('updatedAt', '>', 0)))))
await t('guest: public world, public entities only', async () => {
  const s = await assertSucceeds(getDocs(query(ents(guest, 'w2'), where('visibility', '==', 'public'), where('updatedAt', '>', 0))))
  if (s.size !== 1) throw new Error('expected 1, got ' + s.size)
  await assertFails(getDoc(doc(guest, 'worlds', 'w2', 'entities', 'm2')))
})

console.log('player writes')
const pv = (visibility) => ({ visibility, allowedUids: [], createdBy: 'player', createdAt: now, updatedAt: now, updatedBy: 'player' })
await t('player creates an allowed type (journal) + body', async () => {
  const b = writeBatch(player)
  b.set(doc(player, 'worlds', 'w1', 'entities', 'j1'), { ...base, type: 'journal', name: 'Дневник', ...pv('members') })
  b.set(doc(player, 'worlds', 'w1', 'bodies', 'j1'), { html: '<p>день 1</p>', rev: 1, ...pv('members') })
  await assertSucceeds(b.commit())
})
await t('player cannot create a character', () => assertFails(setDoc(doc(player, 'worlds', 'w1', 'entities', 'c1'), { ...base, type: 'character', name: 'X', ...pv('members') })))
await t('player cannot publish to guests', () => assertFails(setDoc(doc(player, 'worlds', 'w1', 'entities', 'j2'), { ...base, type: 'journal', name: 'X', ...pv('public') })))
await t('player edits own entity', () => assertSucceeds(updateDoc(doc(player, 'worlds', 'w1', 'entities', 'j1'), { name: 'Дневник 2', updatedAt: now + 1 })))
await t('player cannot grant editors', () => assertFails(updateDoc(doc(player, 'worlds', 'w1', 'entities', 'j1'), { editorUids: ['player2'] })))
await t('player cannot edit master entity', () => assertFails(updateDoc(doc(player, 'worlds', 'w1', 'entities', 'mem'), { name: 'hack' })))
await t('after master grants editing, player can edit it and its body', async () => {
  await assertSucceeds(updateDoc(doc(owner, 'worlds', 'w1', 'entities', 'mem'), { editorUids: ['player'] }))
  await assertSucceeds(updateDoc(doc(player, 'worlds', 'w1', 'entities', 'mem'), { name: 'Mem!', updatedAt: now + 2 }))
  await assertSucceeds(setDoc(doc(player, 'worlds', 'w1', 'bodies', 'mem'), { html: '<p>y</p>', rev: 2, ...V('members') }))
})
await t('player cannot edit an entity with master secrets', () => assertFails(updateDoc(doc(player, 'worlds', 'w1', 'entities', 'gm'), { name: 'x' })))
await t('player adds own post when posts are open', () => assertSucceeds(setDoc(doc(player, 'worlds', 'w1', 'posts', 'post1'), { entityId: 'pub', title: 'Заметка', html: '', order: 1, ...pv('members') })))
await t('player cannot edit master post', async () => {
  await assertSucceeds(setDoc(doc(owner, 'worlds', 'w1', 'posts', 'post2'), { entityId: 'pub', title: 'M', html: '', order: 2, ...V('members') }))
  await assertFails(updateDoc(doc(player, 'worlds', 'w1', 'posts', 'post2'), { title: 'hack' }))
})
await t('player cannot add inventory to a foreign entity', () => assertFails(setDoc(doc(player, 'worlds', 'w1', 'inventory', 'i1'), { ownerId: 'pub', name: 'x', amount: 1, ...pv('members') })))
await t('player adds inventory to an entity he edits', () => assertSucceeds(setDoc(doc(player, 'worlds', 'w1', 'inventory', 'i2'), { ownerId: 'j1', name: 'x', amount: 1, ...pv('members') })))
await t('player relation from own entity', () => assertSucceeds(setDoc(doc(player, 'worlds', 'w1', 'relations', 'r1'), { sourceId: 'j1', targetId: 'pub', label: 'про', ...pv('members') })))
await t('player uploads image (members) but not public', async () => {
  await assertSucceeds(setDoc(doc(player, 'worlds', 'w1', 'images', 'img1'), { name: 'a', ...pv('members') }))
  await assertFails(setDoc(doc(player, 'worlds', 'w1', 'images', 'img2'), { name: 'a', ...pv('public') }))
})
await t('player cannot read secret revisions of others', async () => {
  await assertSucceeds(setDoc(doc(owner, 'worlds', 'w1', 'revisions', 'rv1'), { entityId: 'gm', html: 's', createdBy: 'owner', createdAt: now }))
  await assertFails(getDoc(doc(player, 'worlds', 'w1', 'revisions', 'rv1')))
})
console.log('comments')
const cm = (id, entityId, by, vis, extra = {}) => ({
  id, entityId, parentId: null, replyToUid: null, replyToName: '', text: 'привет', authorName: by, authorPhoto: null, likes: [], editedAt: null,
  removed: false, visibility: vis, allowedUids: [], createdBy: by, updatedBy: by, createdAt: now, updatedAt: now, ...extra,
})
const cref = (db, id) => doc(db, 'worlds', 'w1', 'comments', id)
await t('player comments an article he reads, with its counter in one batch', async () => {
  const b = writeBatch(player)
  b.set(cref(player, 'k1'), cm('k1', 'pub', 'player', 'public'))
  b.update(doc(player, 'worlds', 'w1', 'entities', 'pub'), { commentCount: 1, commentedAt: now + 5, updatedAt: now + 5 })
  await assertSucceeds(b.commit())
})
await t('the counter does not open other fields of the article', () => assertFails(updateDoc(doc(player, 'worlds', 'w1', 'entities', 'pub'), { commentCount: 2, name: 'hack' })))
await t('a comment mirrors the article\'s visibility', () => assertFails(setDoc(cref(player, 'k0'), cm('k0', 'mem', 'player', 'public'))))
await t('no comments on articles one cannot read', async () => {
  await assertFails(setDoc(cref(player, 'k0'), cm('k0', 'gm', 'player', 'master')))
  await assertFails(setDoc(cref(player2, 'k0'), cm('k0', 'cus', 'player2', 'custom')))
  await assertFails(setDoc(cref(player, 'k0'), cm('k0', 'nope', 'player', 'members')))
})
await t('a new comment has no likes and is not removed; not in someone else\'s name', async () => {
  await assertFails(setDoc(cref(player, 'k0'), cm('k0', 'pub', 'player', 'public', { likes: ['player2'] })))
  await assertFails(setDoc(cref(player, 'k0'), cm('k0', 'pub', 'player2', 'public')))
})
await t('another member reads it, may not edit it, likes only with his own uid', async () => {
  await assertSucceeds(getDoc(cref(player2, 'k1')))
  await assertFails(updateDoc(cref(player2, 'k1'), { text: 'hack' }))
  await assertSucceeds(updateDoc(cref(player2, 'k1'), { likes: ['player2'] }))
  await assertFails(updateDoc(cref(player2, 'k1'), { likes: ['player2', 'owner'] }))
})
await t('the author edits the text, not the likes or the author', async () => {
  await assertSucceeds(updateDoc(cref(player, 'k1'), { text: 'исправлено', editedAt: now + 6, updatedAt: now + 6 }))
  await assertFails(updateDoc(cref(player, 'k1'), { likes: ['a', 'b'] }))
  await assertFails(updateDoc(cref(player, 'k1'), { createdBy: 'player2' }))
})
await t('deleting: not someone else\'s; the author and masters may', async () => {
  await assertSucceeds(setDoc(cref(player2, 'k2'), cm('k2', 'pub', 'player2', 'public')))
  await assertFails(deleteDoc(cref(player, 'k2')))
  await assertSucceeds(deleteDoc(cref(owner, 'k2')))
  await assertSucceeds(setDoc(cref(player2, 'k3'), cm('k3', 'pub', 'player2', 'public')))
  await assertSucceeds(deleteDoc(cref(player2, 'k3')))
})
await t('a «deleted» placeholder goes with the last reply, by whoever wrote it', async () => {
  await assertSucceeds(setDoc(cref(player2, 'k4'), cm('k4', 'pub', 'player2', 'public')))
  await assertSucceeds(updateDoc(cref(player2, 'k4'), { text: '', removed: true, updatedAt: now + 7, updatedBy: 'player2' }))
  await assertSucceeds(deleteDoc(cref(player, 'k4')))
})
await t('whoever edits the article carries its comments to a new visibility', async () => {
  await assertSucceeds(setDoc(cref(owner, 'k5'), cm('k5', 'mem', 'owner', 'members')))
  await assertFails(updateDoc(cref(player2, 'k5'), { visibility: 'custom', allowedUids: ['player2'] }))
  await assertSucceeds(updateDoc(cref(player, 'k5'), { visibility: 'custom', allowedUids: ['player', 'owner'] }))
  await assertFails(getDoc(cref(player2, 'k5')))
})
await t('player queries comments of one article like other rows', async () => {
  const s = await assertSucceeds(getDocs(query(collection(player, 'worlds', 'w1', 'comments'), where('entityId', '==', 'pub'), where('visibility', 'in', ['public', 'members']))))
  if (s.size !== 1) throw new Error('expected 1, got ' + s.size)
  await assertFails(getDocs(query(collection(player2, 'worlds', 'w1', 'comments'), where('entityId', '==', 'mem'))))
})
await t('guests do not read comments of a closed world', () => assertFails(getDoc(cref(guest, 'k1'))))

console.log('public profiles')
const card = (uid, extra = {}) => ({ uid, displayName: 'Имя', photoURL: null, since: now, updatedAt: now, ...extra })
await t('the user writes his own card, nobody else\'s, without extra fields', async () => {
  await assertSucceeds(setDoc(doc(player, 'profiles', 'player'), card('player')))
  await assertFails(setDoc(doc(player2, 'profiles', 'player'), card('player')))
  await assertFails(setDoc(doc(player, 'profiles', 'player'), card('player', { email: 'p@x.ru' })))
})
await t('anyone reads a card by uid, nobody lists them', async () => {
  await assertSucceeds(getDoc(doc(guest, 'profiles', 'player')))
  await assertFails(getDocs(collection(guest, 'profiles')))
  await assertFails(getDocs(collection(player2, 'profiles')))
})

await t('player cannot delete entities', () => assertFails(deleteDoc(doc(player, 'worlds', 'w1', 'entities', 'j1'))))
await t('owner removes a player; player loses access', async () => {
  await assertSucceeds(deleteDoc(doc(owner, 'worlds', 'w1', 'members', 'player2')))
  await assertFails(getDoc(doc(player2, 'worlds', 'w1', 'entities', 'mem')))
})
await t('stranger cannot touch world settings', () => assertFails(updateDoc(doc(stranger, 'worlds', 'w1'), { isPublic: true })))
await t('player cannot change world settings', () => assertFails(updateDoc(doc(player, 'worlds', 'w1'), { isPublic: true })))

console.log('members admin')
await t('master edits a player\'s character link', () => assertSucceeds(updateDoc(doc(owner, 'worlds', 'w1', 'members', 'player'), { characterId: 'pub' })))
await t('player edits own profile fields', () => assertSucceeds(updateDoc(doc(player, 'worlds', 'w1', 'members', 'player'), { displayName: 'Соня', lastSeenAt: now })))
await t('player cannot grant himself extra create rights', () => assertFails(updateDoc(doc(player, 'worlds', 'w1', 'members', 'player'), { createTypes: ['character'] })))
await t('per-member create rights: master grants characters, player creates one', async () => {
  await assertSucceeds(updateDoc(doc(owner, 'worlds', 'w1', 'members', 'player'), { createTypes: ['character'] }))
  await assertSucceeds(setDoc(doc(player, 'worlds', 'w1', 'entities', 'pc1'), { ...base, type: 'character', name: 'Мой герой', ...pv('members') }))
})
await t('banned user cannot rejoin with a valid invite', async () => {
  await assertSucceeds(setDoc(doc(owner, 'worlds', 'w1', 'bans', 'player2'), { uid: 'player2', at: now }))
  await assertFails(setDoc(doc(player2, 'worlds', 'w1', 'members', 'player2'), { uid: 'player2', role: 'player', inviteCode: 'inv1' }))
})
await t('player cannot read the ban list', () => assertFails(getDoc(doc(player, 'worlds', 'w1', 'bans', 'player2'))))
await t('player cannot take ownership', async () => {
  const b = writeBatch(player)
  b.update(doc(player, 'worlds', 'w1'), { ownerId: 'player' })
  b.update(doc(player, 'worlds', 'w1', 'members', 'player'), { role: 'owner' })
  await assertFails(b.commit())
})
await t('owner transfers ownership in one batch', async () => {
  await assertSucceeds(updateDoc(doc(owner, 'worlds', 'w1', 'members', 'player'), { role: 'master' }))
  const b = writeBatch(owner)
  b.update(doc(owner, 'worlds', 'w1'), { ownerId: 'player' })
  b.update(doc(owner, 'worlds', 'w1', 'members', 'player'), { role: 'owner' })
  b.update(doc(owner, 'worlds', 'w1', 'members', 'owner'), { role: 'master' })
  await assertSucceeds(b.commit())
})
await t('former owner (now master) cannot change roles; new owner can', async () => {
  await assertSucceeds(setDoc(doc(owner, 'worlds', 'w1', 'invites', 'inv3'), { code: 'inv3', role: 'player', createdBy: 'owner', createdAt: now, expiresAt: null, note: '' }))
  await assertSucceeds(setDoc(doc(stranger, 'worlds', 'w1', 'members', 'stranger'), { uid: 'stranger', role: 'player', inviteCode: 'inv3', displayName: 'S', email: '', photoURL: null, joinedAt: now }))
  await assertFails(updateDoc(doc(owner, 'worlds', 'w1', 'members', 'stranger'), { role: 'master' }))
  await assertSucceeds(updateDoc(doc(player, 'worlds', 'w1', 'members', 'stranger'), { role: 'master' }))
})
await t('master removes a player, not another master', async () => {
  await assertSucceeds(updateDoc(doc(player, 'worlds', 'w1', 'members', 'stranger'), { role: 'player' }))
  await assertFails(deleteDoc(doc(stranger, 'worlds', 'w1', 'members', 'owner')))
  await assertSucceeds(deleteDoc(doc(owner, 'worlds', 'w1', 'members', 'stranger')))
})
await t('owner deletes the world, then his own membership', async () => {
  await assertFails(deleteDoc(doc(player, 'worlds', 'w1', 'members', 'player')))
  await assertSucceeds(deleteDoc(doc(player, 'worlds', 'w1')))
  await assertSucceeds(deleteDoc(doc(player, 'worlds', 'w1', 'members', 'player')))
})

console.log('join requests')
const visitor = env.authenticatedContext('visitor', { email: 'v@x.ru' }).firestore()
const req = (u, extra = {}) => ({ uid: u, displayName: u, email: '', photoURL: null, message: 'Пустите', fromPath: '/e/x', status: 'pending', createdAt: now, updatedAt: now, ...extra })
await t('visitor sends a join request to a public world', () => assertSucceeds(setDoc(doc(visitor, 'worlds', 'w2', 'joinRequests', 'visitor'), req('visitor'))))
await t('visitor cannot file a request for someone else', () => assertFails(setDoc(doc(visitor, 'worlds', 'w2', 'joinRequests', 'player'), req('player'))))
await t('visitor cannot self-approve', () => assertFails(updateDoc(doc(visitor, 'worlds', 'w2', 'joinRequests', 'visitor'), { status: 'approved' })))
await t('visitor reads own request (also via collection group)', async () => {
  await assertSucceeds(getDoc(doc(visitor, 'worlds', 'w2', 'joinRequests', 'visitor')))
  await assertSucceeds(getDocs(query(collectionGroup(visitor, 'joinRequests'), where('uid', '==', 'visitor'))))
})
await t('members cannot file requests; other users cannot read them', async () => {
  await assertFails(setDoc(doc(owner, 'worlds', 'w2', 'joinRequests', 'owner'), req('owner')))
  await assertFails(getDoc(doc(stranger, 'worlds', 'w2', 'joinRequests', 'visitor')))
})
await t('master cannot add a user without a request', () => assertFails(setDoc(doc(owner, 'worlds', 'w2', 'members', 'stranger'), { uid: 'stranger', role: 'player', displayName: 'S', email: '', photoURL: null, joinedAt: now })))
await t('owner accepts the request (member + delete request in one batch)', async () => {
  await assertSucceeds(getDocs(collection(owner, 'worlds', 'w2', 'joinRequests')))
  const b = writeBatch(owner)
  b.set(doc(owner, 'worlds', 'w2', 'members', 'visitor'), { uid: 'visitor', role: 'player', displayName: 'visitor', email: '', photoURL: null, joinedAt: now })
  b.delete(doc(owner, 'worlds', 'w2', 'joinRequests', 'visitor'))
  await assertSucceeds(b.commit())
  await assertSucceeds(getDoc(doc(visitor, 'worlds', 'w2', 'entities', 'm2')))
})
await t('banned users cannot request', async () => {
  await assertSucceeds(setDoc(doc(owner, 'worlds', 'w2', 'bans', 'stranger'), { uid: 'stranger', at: now }))
  await assertFails(setDoc(doc(stranger, 'worlds', 'w2', 'joinRequests', 'stranger'), req('stranger')))
})
await t('master rejects; requester sees status and may withdraw', async () => {
  await assertSucceeds(setDoc(doc(player2, 'worlds', 'w2', 'joinRequests', 'player2'), req('player2')))
  await assertSucceeds(updateDoc(doc(owner, 'worlds', 'w2', 'joinRequests', 'player2'), { status: 'rejected', decidedBy: 'owner' }))
  await assertFails(updateDoc(doc(player2, 'worlds', 'w2', 'joinRequests', 'player2'), { status: 'pending' }))
  await assertSucceeds(deleteDoc(doc(player2, 'worlds', 'w2', 'joinRequests', 'player2')))
})

console.log('project storage meter')
await t('owner publishes the world size; any signed-in user reads the totals', async () => {
  await assertSucceeds(setDoc(doc(owner, 'usage', 'w1'), { bytes: 1000, docs: 10, at: now }))
  await assertSucceeds(getDocs(collection(stranger, 'usage')))
})
await t('players, strangers and guests cannot write sizes; no extra fields', async () => {
  await assertFails(setDoc(doc(player, 'usage', 'w1'), { bytes: 1, docs: 1, at: now }))
  await assertFails(setDoc(doc(stranger, 'usage', 'w1'), { bytes: 1, docs: 1, at: now }))
  await assertFails(setDoc(doc(owner, 'usage', 'w1'), { bytes: 1, docs: 1, at: now, name: 'leak' }))
  await assertFails(getDocs(collection(env.unauthenticatedContext().firestore(), 'usage')))
})
await t('a new world gets its usage doc in the creation batch', async () => {
  const b = writeBatch(stranger)
  b.set(doc(stranger, 'worlds', 'wNew'), { name: 'N', ownerId: 'stranger', isPublic: false, aclVersion: 0, settings: {}, createdAt: now, updatedAt: now })
  b.set(doc(stranger, 'worlds', 'wNew', 'members', 'stranger'), { uid: 'stranger', role: 'owner', displayName: 'S', email: '', photoURL: null, joinedAt: now })
  b.set(doc(stranger, 'usage', 'wNew'), { bytes: 0, docs: 0, at: 0 })
  await assertSucceeds(b.commit())
  await assertFails(setDoc(doc(owner, 'usage', 'wNew'), { bytes: 5, docs: 1, at: now }))
})

// ======================= service administrator =======================
const ADMIN = 'TRLvfuNmFtR9TByopvMl8yIG1jG2'
const admin = env.authenticatedContext(ADMIN, { email: 'admin@x.ru' }).firestore()
const banned = env.authenticatedContext('banned').firestore()

console.log('service admin')
await t('setup: owner creates a closed world wA with a master-only article', async () => {
  const b = writeBatch(owner)
  b.set(doc(owner, 'worlds', 'wA'), { name: 'wA', description: '', ownerId: 'owner', isPublic: false, imageId: null, headerImageId: null, aclVersion: 0, settings, createdAt: now, updatedAt: now })
  b.set(doc(owner, 'worlds', 'wA', 'members', 'owner'), { uid: 'owner', role: 'owner', displayName: 'O', email: '', photoURL: null, joinedAt: now })
  b.set(doc(owner, 'usage', 'wA'), { bytes: 0, docs: 0, at: 0 })
  await assertSucceeds(b.commit())
  await assertSucceeds(setDoc(doc(owner, 'worlds', 'wA', 'entities', 'secret'), V('master', { type: 'note', name: 'S' })))
})
await t('users write their own profile; strangers cannot read or list it', async () => {
  await assertSucceeds(setDoc(doc(owner, 'users', 'owner'), { uid: 'owner', displayName: 'O', email: 'o@x.ru', photoURL: null, lastSeen: now }))
  await assertFails(getDoc(doc(stranger, 'users', 'owner')))
  await assertFails(getDocs(collection(stranger, 'users')))
})
await t('admin lists users and worlds, reads a closed world with its secrets and members', async () => {
  await assertSucceeds(getDocs(collection(admin, 'users')))
  await assertSucceeds(getDocs(collection(admin, 'worlds')))
  await assertSucceeds(getDoc(doc(admin, 'worlds', 'wA')))
  await assertSucceeds(getDocs(collection(admin, 'worlds', 'wA', 'members')))
  await assertSucceeds(getDocs(collection(admin, 'worlds', 'wA', 'entities')))
  await assertSucceeds(getDocs(collectionGroup(admin, 'members')))
})
await t('nobody else lists worlds or all memberships', async () => {
  await assertFails(getDocs(collection(owner, 'worlds')))
  await assertFails(getDocs(collectionGroup(owner, 'members')))
})
await t('admin edits a foreign world', () => assertSucceeds(updateDoc(doc(admin, 'worlds', 'wA'), { description: 'checked by admin' })))
await t('admin writes a usage row', () => assertSucceeds(setDoc(doc(admin, 'usage', 'wA'), { bytes: 1, docs: 1, at: now })))
await t('service config: everyone signed in reads, only admin writes', async () => {
  await assertSucceeds(setDoc(doc(admin, 'service', 'config'), { youtubeApiKey: 'k' }))
  await assertSucceeds(getDoc(doc(stranger, 'service', 'config')))
  await assertFails(setDoc(doc(owner, 'service', 'config'), { youtubeApiKey: 'x' }))
})
await t('only admin bans; the banned user sees his ban', async () => {
  await assertFails(setDoc(doc(owner, 'serviceBans', 'banned'), { uid: 'banned', reason: '', createdAt: now, createdBy: 'owner' }))
  await assertSucceeds(setDoc(doc(admin, 'serviceBans', 'banned'), { uid: 'banned', reason: 'spam', createdAt: now, createdBy: ADMIN }))
  await assertSucceeds(getDoc(doc(banned, 'serviceBans', 'banned')))
  await assertFails(getDoc(doc(stranger, 'serviceBans', 'banned')))
})
await t('a banned user cannot create worlds, campaigns or rooms', async () => {
  const b = writeBatch(banned)
  b.set(doc(banned, 'worlds', 'wBan'), { name: 'B', ownerId: 'banned', isPublic: false, aclVersion: 0, settings: {}, createdAt: now, updatedAt: now })
  b.set(doc(banned, 'worlds', 'wBan', 'members', 'banned'), { uid: 'banned', role: 'owner', displayName: 'B', email: '', photoURL: null, joinedAt: now })
  await assertFails(b.commit())
  await assertFails(setDoc(doc(banned, 'rooms', 'rBan'), room('banned')))
})

// ======================= campaigns =======================
const camp = (ownerUid, extra = {}) => ({ name: 'C', description: '', cover: null, worldId: 'wA', worldName: 'wA', ownerId: ownerUid, gmUids: [ownerUid], memberUids: [ownerUid], status: 'active', schedule: '', nextSessionAt: null, createdAt: now, updatedAt: now, ...extra })
const part = (u, role, extra = {}) => ({ uid: u, role, displayName: u, photoURL: null, characterId: null, characterName: '', joinedAt: now, ...extra })
async function join(ctx, u, cid, code, role = 'player') {
  const b = writeBatch(ctx)
  b.set(doc(ctx, 'campaigns', cid, 'participants', u), part(u, role, { inviteCode: code }))
  const c = (await getDoc(doc(owner, 'campaigns', cid))).data()
  b.update(doc(ctx, 'campaigns', cid), { memberUids: [...c.memberUids, u], gmUids: role === 'gm' ? [...c.gmUids, u] : c.gmUids, updatedAt: now })
  return b.commit()
}

console.log('campaigns')
await t('a world master creates a campaign bound to his world (campaign + own participant in one batch)', async () => {
  for (const id of ['c1', 'c2']) {
    const b = writeBatch(owner)
    b.set(doc(owner, 'campaigns', id), camp('owner'))
    b.set(doc(owner, 'campaigns', id, 'participants', 'owner'), part('owner', 'gm'))
    await assertSucceeds(b.commit())
  }
})
await t('nobody binds a campaign to a world he does not run', async () => {
  const b = writeBatch(player)
  b.set(doc(player, 'campaigns', 'cBad'), camp('player'))
  b.set(doc(player, 'campaigns', 'cBad', 'participants', 'player'), part('player', 'gm'))
  await assertFails(b.commit())
})
await t('a campaign is always played in a world', async () => {
  const b = writeBatch(stranger)
  b.set(doc(stranger, 'campaigns', 'cFree'), camp('stranger', { worldId: null, worldName: '' }))
  b.set(doc(stranger, 'campaigns', 'cFree', 'participants', 'stranger'), part('stranger', 'gm'))
  await assertFails(b.commit())
})
await t('strangers cannot read a campaign; "my campaigns" query works', async () => {
  await assertFails(getDoc(doc(stranger, 'campaigns', 'c1')))
  await assertFails(getDocs(collection(stranger, 'campaigns')))
  const s = await assertSucceeds(getDocs(query(collection(owner, 'campaigns'), where('memberUids', 'array-contains', 'owner'))))
  if (s.size !== 2) throw new Error('expected 2, got ' + s.size)
})
await t('GM creates invites; a player joins by invite', async () => {
  await assertSucceeds(setDoc(doc(owner, 'campaigns', 'c1', 'invites', 'ci1'), { code: 'ci1', role: 'player', createdBy: 'owner', createdAt: now, expiresAt: null, campaignName: 'C', worldId: 'wA', worldInviteCode: null }))
  await assertSucceeds(setDoc(doc(owner, 'campaigns', 'c2', 'invites', 'ci2'), { code: 'ci2', role: 'player', createdBy: 'owner', createdAt: now, expiresAt: null, campaignName: 'C', worldId: 'wA', worldInviteCode: null }))
  await assertSucceeds(getDoc(doc(stranger, 'campaigns', 'c1', 'invites', 'ci1')))
  await assertSucceeds(join(stranger, 'stranger', 'c1', 'ci1'))
  await assertSucceeds(getDoc(doc(stranger, 'campaigns', 'c1')))
  await assertSucceeds(getDocs(collection(stranger, 'campaigns', 'c1', 'participants')))
  await assertSucceeds(join(player, 'player', 'c2', 'ci2'))
})
await t('a player invite does not make a GM; no joining without a participant doc', async () => {
  await assertFails(join(player2, 'player2', 'c1', 'ci1', 'gm'))
  await assertFails(updateDoc(doc(player2, 'campaigns', 'c1'), { memberUids: ['owner', 'stranger', 'player2'], updatedAt: now }))
  await assertFails(join(player2, 'player2', 'c1', 'nope'))
})
await t('players edit their character, not their role or the campaign', async () => {
  await assertSucceeds(updateDoc(doc(stranger, 'campaigns', 'c1', 'participants', 'stranger'), { characterName: 'Аэлин' }))
  await assertFails(updateDoc(doc(stranger, 'campaigns', 'c1', 'participants', 'stranger'), { role: 'gm' }))
  await assertFails(updateDoc(doc(stranger, 'campaigns', 'c1'), { name: 'Мой кампейн' }))
})
await t('GM writes sessions; players read them', async () => {
  await assertSucceeds(setDoc(doc(owner, 'campaigns', 'c1', 'sessions', 's1'), { number: 1, title: 'Начало', date: now, status: 'done', html: '<p>x</p>', createdBy: 'owner', createdAt: now, updatedAt: now }))
  await assertSucceeds(getDocs(collection(stranger, 'campaigns', 'c1', 'sessions')))
  await assertFails(setDoc(doc(stranger, 'campaigns', 'c1', 'sessions', 's2'), { number: 2, title: 'x' }))
})
await t('GM promotes a player to GM (participant role + gmUids)', async () => {
  const b = writeBatch(owner)
  b.update(doc(owner, 'campaigns', 'c2', 'participants', 'player'), { role: 'gm' })
  b.update(doc(owner, 'campaigns', 'c2'), { gmUids: ['owner', 'player'], updatedAt: now })
  await assertSucceeds(b.commit())
})
await t('GMs cannot take the campaign from its owner', async () => {
  await assertFails(updateDoc(doc(player, 'campaigns', 'c2'), { ownerId: 'player' }))
  await assertFails(updateDoc(doc(player, 'campaigns', 'c2'), { gmUids: ['player'] }))
})
const master2 = env.authenticatedContext('m2').firestore()
const p3 = env.authenticatedContext('p3').firestore()
await env.withSecurityRulesDisabled(async (ctx) => {
  for (const [u, role] of [['m2', 'master'], ['p3', 'player']]) await setDoc(doc(ctx.firestore(), 'worlds', 'wA', 'members', u), { uid: u, role, displayName: u, email: '', photoURL: null, joinedAt: now })
})
await t('the world masters see every campaign of their world', async () => {
  await assertSucceeds(getDoc(doc(master2, 'campaigns', 'c2')))
  const s = await assertSucceeds(getDocs(query(collection(master2, 'campaigns'), where('worldId', '==', 'wA'))))
  if (s.size !== 2) throw new Error('expected 2, got ' + s.size)
  await assertSucceeds(getDocs(collection(master2, 'campaigns', 'c2', 'participants')))
  await assertSucceeds(getDocs(collection(master2, 'campaigns', 'c1', 'sessions')))
  await assertFails(getDocs(query(collection(p3, 'campaigns'), where('worldId', '==', 'wA'))))
})
await t('a world master adds a member of the world to a campaign (participant + memberUids)', async () => {
  const c = (await getDoc(doc(owner, 'campaigns', 'c2'))).data()
  const b = writeBatch(master2)
  b.set(doc(master2, 'campaigns', 'c2', 'participants', 'p3'), part('p3', 'player'))
  b.update(doc(master2, 'campaigns', 'c2'), { memberUids: [...c.memberUids, 'p3'], updatedAt: now })
  await assertSucceeds(b.commit())
  await assertSucceeds(getDoc(doc(p3, 'campaigns', 'c2')))
})
await t('only members of the world are added that way', async () => {
  const c = (await getDoc(doc(owner, 'campaigns', 'c2'))).data()
  const b = writeBatch(master2)
  b.set(doc(master2, 'campaigns', 'c2', 'participants', 'player2'), part('player2', 'player'))
  b.update(doc(master2, 'campaigns', 'c2'), { memberUids: [...c.memberUids, 'player2'], updatedAt: now })
  await assertFails(b.commit())
})
await t('a participant names the characters he plays now, only his own', async () => {
  await assertSucceeds(updateDoc(doc(p3, 'campaigns', 'c2'), { 'characters.p3': ['hero'], updatedAt: now }))
  await assertFails(updateDoc(doc(p3, 'campaigns', 'c2'), { 'characters.player': ['x'], updatedAt: now }))
  await assertFails(updateDoc(doc(p3, 'campaigns', 'c2'), { 'characters.p3': ['hero2'], name: 'hack' }))
})
await t('a world master edits a campaign of the world but cannot move it to another world', async () => {
  await assertSucceeds(updateDoc(doc(master2, 'campaigns', 'c2'), { name: 'C2', tagId: 'tag1', updatedAt: now }))
  await assertFails(updateDoc(doc(master2, 'campaigns', 'c2'), { worldId: 'w1' }))
  await assertSucceeds(setDoc(doc(master2, 'campaigns', 'c2', 'sessions', 's9'), { number: 9, title: 'x', createdBy: 'm2', createdAt: now, updatedAt: now }))
})
await t('world players do not see campaigns they are not in', () => assertFails(getDoc(doc(p3, 'campaigns', 'c1'))))

console.log('public campaigns catalog & applications')
await t('listed campaigns are readable/listable by guests & strangers, while sessions & participants stay private', async () => {
  await assertSucceeds(updateDoc(doc(owner, 'campaigns', 'c2'), { isListed: true, recruiting: true, updatedAt: now }))
  await assertSucceeds(getDoc(doc(guest, 'campaigns', 'c2')))
  const listed = await assertSucceeds(getDocs(query(collection(guest, 'campaigns'), where('isListed', '==', true))))
  if (listed.size !== 1 || listed.docs[0].id !== 'c2') throw new Error('expected only c2, got ' + listed.size)
  await assertFails(getDoc(doc(guest, 'campaigns', 'c1')))
  await assertFails(getDocs(collection(guest, 'campaigns')))
  await assertFails(getDocs(collection(guest, 'campaigns', 'c2', 'sessions')))
  await assertFails(getDocs(collection(guest, 'campaigns', 'c2', 'participants')))
  await assertFails(getDocs(collection(player2, 'campaigns', 'c2', 'sessions')))
})
await t('signed-in non-member applies to a listed recruiting campaign; cannot apply to private campaign', async () => {
  const app = { uid: 'player2', displayName: 'P2', email: '', photoURL: null, message: 'Хочу играть!', campaignName: 'C2', worldId: 'wA', worldName: 'wA', status: 'pending', createdAt: now, updatedAt: now }
  await assertFails(setDoc(doc(player2, 'campaigns', 'c1', 'applications', 'player2'), app))
  await assertSucceeds(setDoc(doc(player2, 'campaigns', 'c2', 'applications', 'player2'), app))
  const mine = await assertSucceeds(getDocs(query(collectionGroup(player2, 'applications'), where('uid', '==', 'player2'))))
  if (mine.size !== 1) throw new Error('expected 1 application, got ' + mine.size)
  await assertFails(getDoc(doc(stranger, 'campaigns', 'c2', 'applications', 'player2')))
})
await t('world master accepts a campaign application (adds to world + campaign in one batch)', async () => {
  const c = (await getDoc(doc(owner, 'campaigns', 'c2'))).data()
  const b = writeBatch(owner)
  b.set(doc(owner, 'worlds', 'wA', 'members', 'player2'), { uid: 'player2', role: 'player', displayName: 'P2', email: '', photoURL: null, joinedAt: now, favorites: [], viaCampaignId: 'c2' })
  b.set(doc(owner, 'campaigns', 'c2', 'participants', 'player2'), part('player2', 'player'))
  b.update(doc(owner, 'campaigns', 'c2'), { memberUids: [...c.memberUids, 'player2'], updatedAt: now })
  b.delete(doc(owner, 'campaigns', 'c2', 'applications', 'player2'))
  await assertSucceeds(b.commit())
  await assertSucceeds(getDoc(doc(player2, 'worlds', 'wA', 'members', 'player2')))
  await assertSucceeds(getDocs(collection(player2, 'campaigns', 'c2', 'participants')))
})

// ======================= music rooms =======================
function room(ownerUid, extra = {}) {
  return { name: 'R', ownerId: ownerUid, ownerName: ownerUid, hostUids: [], memberUids: [ownerUid], campaignId: null, campaignName: '', access: 'link', controlMode: 'hosts', createdAt: now, updatedAt: now, lastActiveAt: now, ...extra }
}
const track = (extra = {}) => ({ name: 'Музыка', kind: 'main', order: 0, queue: [], current: null, playing: false, position: 0, at: now, volume: 100, loop: 'all', shuffle: false, rev: 0, updatedAt: now, updatedBy: 'owner', ...extra })

console.log('music rooms')
await t('anyone signed in creates a room with its main track in one batch; a link room opens for anyone signed in', async () => {
  const b = writeBatch(owner)
  b.set(doc(owner, 'rooms', 'rLink'), room('owner'))
  b.set(doc(owner, 'rooms', 'rLink', 'tracks', 'main'), track({ queue: [{ id: 'q1', videoId: 'a' }, { id: 'q2', videoId: 'b' }], current: 'q1' }))
  await assertSucceeds(b.commit())
  await assertSucceeds(getDoc(doc(player2, 'rooms', 'rLink')))
  await assertFails(getDoc(doc(guest, 'rooms', 'rLink')))
})
await t('a listener adds himself to the room, not anybody else; cannot rename it', async () => {
  await assertSucceeds(updateDoc(doc(player2, 'rooms', 'rLink'), { memberUids: ['owner', 'player2'], lastActiveAt: now }))
  await assertFails(updateDoc(doc(stranger, 'rooms', 'rLink'), { memberUids: ['owner', 'player2', 'stranger', 'player'] }))
  await assertFails(updateDoc(doc(player2, 'rooms', 'rLink'), { name: 'Моя' }))
  const s = await assertSucceeds(getDocs(query(collection(player2, 'rooms'), where('memberUids', 'array-contains', 'player2'))))
  if (s.size !== 1) throw new Error('expected 1, got ' + s.size)
})
await t('hosts-only control: a listener cannot pause or seek, but may advance to the next item or stop when autoNext is off', async () => {
  await assertFails(updateDoc(doc(player2, 'rooms', 'rLink', 'tracks', 'main'), { playing: true, position: 30, at: now, rev: 1 }))
  await assertFails(updateDoc(doc(player2, 'rooms', 'rLink', 'tracks', 'main'), { current: 'q1', position: 0, at: now, playing: false, rev: 1, updatedAt: now, updatedBy: 'player2' }))
  await assertSucceeds(updateDoc(doc(player2, 'rooms', 'rLink', 'tracks', 'main'), { current: 'q2', position: 0, at: now, playing: true, rev: 1, updatedAt: now, updatedBy: 'player2' }))
  await assertSucceeds(updateDoc(doc(owner, 'rooms', 'rLink', 'tracks', 'main'), { autoNext: false }))
  await assertSucceeds(updateDoc(doc(player2, 'rooms', 'rLink', 'tracks', 'main'), { current: 'q2', position: 0, at: now, playing: false, rev: 2, updatedAt: now, updatedBy: 'player2' }))
  await assertFails(setDoc(doc(player2, 'rooms', 'rLink', 'tracks', 'rain'), track({ kind: 'layer' })))
})
await t('"everyone" mode: listeners control and add layers', async () => {
  await assertSucceeds(updateDoc(doc(owner, 'rooms', 'rLink'), { controlMode: 'everyone' }))
  await assertSucceeds(updateDoc(doc(player2, 'rooms', 'rLink', 'tracks', 'main'), { playing: false, position: 12, at: now, rev: 2 }))
  await assertSucceeds(setDoc(doc(player2, 'rooms', 'rLink', 'tracks', 'rain'), track({ kind: 'layer', name: 'Дождь' })))
})
await t('saved playlists: listeners read them; in hosts mode only hosts write', async () => {
  const pl = { name: 'Бой', items: [{ id: 'i1', videoId: 'a', title: 'A', duration: 0, addedBy: 'owner', addedByName: 'O' }], order: 0, createdBy: 'owner', createdByName: 'O', createdAt: now, updatedAt: now }
  await assertSucceeds(updateDoc(doc(owner, 'rooms', 'rLink'), { controlMode: 'hosts' }))
  await assertSucceeds(setDoc(doc(owner, 'rooms', 'rLink', 'playlists', 'p1'), pl))
  await assertSucceeds(getDocs(collection(player2, 'rooms', 'rLink', 'playlists')))
  await assertFails(setDoc(doc(player2, 'rooms', 'rLink', 'playlists', 'p2'), { ...pl, createdBy: 'player2' }))
  await assertFails(updateDoc(doc(player2, 'rooms', 'rLink', 'playlists', 'p1'), { name: 'Мой' }))
  await assertFails(getDocs(collection(stranger, 'rooms', 'rCampX', 'playlists')))
  await assertSucceeds(updateDoc(doc(owner, 'rooms', 'rLink'), { controlMode: 'everyone' }))
  await assertSucceeds(updateDoc(doc(player2, 'rooms', 'rLink', 'playlists', 'p1'), { name: 'Бой 2' }))
})
await t('presence and chat: own listener doc only; messages signed by the author', async () => {
  await assertSucceeds(setDoc(doc(player2, 'rooms', 'rLink', 'listeners', 'player2'), { uid: 'player2', displayName: 'P2', photoURL: null, at: now, joinedAt: now }))
  await assertFails(setDoc(doc(player2, 'rooms', 'rLink', 'listeners', 'owner'), { uid: 'owner', displayName: 'O', photoURL: null, at: now, joinedAt: now }))
  await assertSucceeds(setDoc(doc(player2, 'rooms', 'rLink', 'messages', 'm1'), { uid: 'player2', name: 'P2', text: 'привет', at: now }))
  await assertFails(setDoc(doc(player2, 'rooms', 'rLink', 'messages', 'm2'), { uid: 'owner', name: 'O', text: 'фейк', at: now }))
  await assertFails(getDocs(collection(guest, 'rooms', 'rLink', 'messages')))
})
await t('a campaign room is only for the campaign members', async () => {
  await assertSucceeds(setDoc(doc(owner, 'rooms', 'rCamp'), room('owner', { campaignId: 'c1', campaignName: 'C', access: 'campaign' })))
  await assertSucceeds(getDoc(doc(stranger, 'rooms', 'rCamp')))   // joined c1 above
  await assertFails(getDoc(doc(player2, 'rooms', 'rCamp')))
  await assertFails(getDocs(collection(player2, 'rooms', 'rCamp', 'tracks')))
})
await t('campaign members list the rooms of their campaign', async () => {
  const s = await assertSucceeds(getDocs(query(collection(stranger, 'rooms'), where('campaignId', '==', 'c1'))))
  if (s.size !== 1) throw new Error('expected 1, got ' + s.size)
  await assertFails(getDocs(query(collection(player2, 'rooms'), where('campaignId', '==', 'c1'))))
})
await t('nobody binds a room to a campaign he is not in', async () => {
  await assertFails(setDoc(doc(player2, 'rooms', 'rBad'), room('player2', { campaignId: 'c1', access: 'campaign' })))
  await assertFails(updateDoc(doc(player2, 'rooms', 'rLink'), { campaignId: 'c1' }))
})
await t('admin lists all rooms and campaigns', async () => {
  await assertSucceeds(getDocs(collection(admin, 'rooms')))
  await assertSucceeds(getDocs(collection(admin, 'campaigns')))
  await assertSucceeds(getDocs(collection(admin, 'rooms', 'rCamp', 'tracks')))
})
await t('the owner deletes his room (subcollections first)', async () => {
  for (const [c, id] of [['tracks', 'main'], ['tracks', 'rain'], ['playlists', 'p1'], ['listeners', 'player2'], ['messages', 'm1']]) await assertSucceeds(deleteDoc(doc(owner, 'rooms', 'rLink', c, id)))
  await assertFails(deleteDoc(doc(player2, 'rooms', 'rLink')))
  await assertSucceeds(deleteDoc(doc(owner, 'rooms', 'rLink')))
})
await t('a player leaves a campaign: participant doc + memberUids in one batch', async () => {
  const b = writeBatch(stranger)
  b.delete(doc(stranger, 'campaigns', 'c1', 'participants', 'stranger'))
  b.update(doc(stranger, 'campaigns', 'c1'), { memberUids: ['owner'], gmUids: ['owner'], updatedAt: now })
  await assertSucceeds(b.commit())
  await assertFails(getDoc(doc(stranger, 'campaigns', 'c1')))
  await assertFails(getDoc(doc(stranger, 'rooms', 'rCamp')))
})
await t('the owner deletes his campaign; a world master who is neither cannot; admin can', async () => {
  await assertSucceeds(deleteDoc(doc(owner, 'campaigns', 'c1', 'sessions', 's1')))
  await assertSucceeds(deleteDoc(doc(owner, 'campaigns', 'c1')))
  await assertFails(deleteDoc(doc(master2, 'campaigns', 'c2')))
  await assertSucceeds(deleteDoc(doc(admin, 'campaigns', 'c2')))
})

console.log('character orgMembers from character sidebar')
const p4 = env.authenticatedContext('p4').firestore()
await env.withSecurityRulesDisabled(async (ctx) => {
  const f = ctx.firestore()
  await setDoc(doc(f, 'worlds', 'wA', 'members', 'p4'), { uid: 'p4', role: 'player', displayName: 'p4', email: '', photoURL: null, joinedAt: now })
  await setDoc(doc(f, 'worlds', 'wA', 'entities', 'org1'), V('members', { type: 'organisation', name: 'Орден', createdBy: 'owner' }))
  await setDoc(doc(f, 'worlds', 'wA', 'entities', 'charP3'), V('members', { type: 'character', name: 'Герой P3', createdBy: 'p3' }))
  await setDoc(doc(f, 'worlds', 'wA', 'entities', 'charOther'), V('members', { type: 'character', name: 'Чужой', createdBy: 'owner' }))
})
await t('player editing own character adds, updates and deletes orgMembers for a master-owned organisation', async () => {
  const row = { id: 'om1', organisationId: 'org1', characterId: 'charP3', role: 'Адепт', status: 'active', isPinned: false, order: 0, visibility: 'members', allowedUids: [], createdBy: 'p3', updatedBy: 'p3', createdAt: now, updatedAt: now }
  await assertSucceeds(setDoc(doc(p3, 'worlds', 'wA', 'orgMembers', 'om1'), row))
  await assertSucceeds(updateDoc(doc(p3, 'worlds', 'wA', 'orgMembers', 'om1'), { role: 'Магистр', status: 'inactive' }))
  // cannot reassign the row to another character the player cannot edit
  await assertFails(updateDoc(doc(p3, 'worlds', 'wA', 'orgMembers', 'om1'), { characterId: 'charOther' }))
  await assertSucceeds(deleteDoc(doc(p3, 'worlds', 'wA', 'orgMembers', 'om1')))
})
await t('player editing own character can also update/remove an orgMembers row created by master; other players cannot', async () => {
  const row = { id: 'om2', organisationId: 'org1', characterId: 'charP3', role: 'Ученик', status: 'active', isPinned: false, order: 0, visibility: 'members', allowedUids: [], createdBy: 'owner', updatedBy: 'owner', createdAt: now, updatedAt: now }
  await assertSucceeds(setDoc(doc(owner, 'worlds', 'wA', 'orgMembers', 'om2'), row))
  await assertFails(updateDoc(doc(p4, 'worlds', 'wA', 'orgMembers', 'om2'), { role: 'Взлом' }))
  await assertFails(deleteDoc(doc(p4, 'worlds', 'wA', 'orgMembers', 'om2')))
  await assertFails(setDoc(doc(p4, 'worlds', 'wA', 'orgMembers', 'omBad'), { ...row, id: 'omBad', createdBy: 'p4', updatedBy: 'p4' }))
  await assertSucceeds(updateDoc(doc(p3, 'worlds', 'wA', 'orgMembers', 'om2'), { role: 'Рыцарь' }))
  await assertSucceeds(deleteDoc(doc(p3, 'worlds', 'wA', 'orgMembers', 'om2')))
})

console.log('user tools (statSets & pf2eCharacters)')
await t('user manages own statSets and pf2eCharacters (get, list, onSnapshot, write); others cannot; admin can read/delete', async () => {
  const sDoc = doc(player, 'users', 'player', 'statSets', 's1')
  const cDoc = doc(player, 'users', 'player', 'pf2eCharacters', 'c1')
  const cColl = collection(player, 'users', 'player', 'pf2eCharacters')
  const sColl = collection(player, 'users', 'player', 'statSets')
  // Empty collection list works before any docs exist
  await assertSucceeds(getDocs(cColl))
  await assertSucceeds(getDocs(sColl))
  await assertSucceeds(setDoc(sDoc, { id: 's1', created: now, updated: now, data: { name: 'Броски' } }))
  await assertSucceeds(updateDoc(sDoc, { updated: now + 1 }))
  await assertSucceeds(getDoc(sDoc))
  await assertSucceeds(getDocs(sColl))
  await assertSucceeds(setDoc(cDoc, { id: 'c1', name: 'Лиара', level: 5, createdAt: now, updatedAt: now }))
  await assertSucceeds(updateDoc(cDoc, { level: 6 }))
  await assertSucceeds(getDoc(cDoc))
  const listSnap = await assertSucceeds(getDocs(cColl))
  if (listSnap.size !== 1) throw new Error('expected 1 char, got ' + listSnap.size)
  // Live onSnapshot listener works
  await new Promise((res, rej) => {
    const unsub = onSnapshot(cColl, (snap) => { unsub(); if (snap.size === 1) res(); else rej(new Error('bad size')) }, (err) => { unsub(); rej(err) })
  })
  // Admin listing & creating own characters works
  const adminUid = 'TRLvfuNmFtR9TByopvMl8yIG1jG2'
  await assertSucceeds(getDocs(collection(admin, 'users', adminUid, 'pf2eCharacters')))
  await assertSucceeds(setDoc(doc(admin, 'users', adminUid, 'pf2eCharacters', 'ac1'), { id: 'ac1', name: 'AdminChar', level: 1, createdAt: now, updatedAt: now }))
  await assertSucceeds(getDocs(collection(admin, 'users', adminUid, 'pf2eCharacters')))
  await assertSucceeds(deleteDoc(doc(admin, 'users', adminUid, 'pf2eCharacters', 'ac1')))
  // Others cannot read/list/write
  await assertFails(getDoc(doc(stranger, 'users', 'player', 'statSets', 's1')))
  await assertFails(getDocs(collection(stranger, 'users', 'player', 'statSets')))
  await assertFails(setDoc(doc(stranger, 'users', 'player', 'statSets', 's2'), { id: 's2' }))
  await assertFails(getDoc(doc(stranger, 'users', 'player', 'pf2eCharacters', 'c1')))
  await assertFails(getDocs(collection(stranger, 'users', 'player', 'pf2eCharacters')))
  await assertFails(updateDoc(doc(stranger, 'users', 'player', 'pf2eCharacters', 'c1'), { name: 'Hack' }))
  await assertFails(getDoc(doc(guest, 'users', 'player', 'pf2eCharacters', 'c1')))
  // Admin reads/deletes player's character
  await assertSucceeds(getDoc(doc(admin, 'users', 'player', 'pf2eCharacters', 'c1')))
  await assertSucceeds(getDocs(collection(admin, 'users', 'player', 'pf2eCharacters')))
  await assertSucceeds(deleteDoc(sDoc))
  await assertSucceeds(deleteDoc(cDoc))
})

await env.cleanup()
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
