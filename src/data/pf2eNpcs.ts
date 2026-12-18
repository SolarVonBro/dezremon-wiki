// Admin-only Firestore persistence for Pathfinder 2e NPC Studio (`worlds/{wid}/pf2eNpcs/{id}`)
// and bidirectional linking with regular Wiki `character` entities (visibility = 'master' by default).
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  setDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore'
import { db } from '@/firebase'
import { coll, docRef, type Access } from './access'
import { uploadImage } from './images'
import { mentionIds } from './html'
import { clean, excerptOf, htmlToText, now } from './util'
import type { CustomType, Entity } from '@/model/types'
import { customTypeDef, typeDef } from '@/model/entityTypes'
import { createDefaultPf2eNpc, normalizePf2eNpc, type Pf2eNpc } from '@/model/pf2eNpc'

const npcColl = (wid: string) => collection(db, 'worlds', wid, 'pf2eNpcs')
const npcDoc = (wid: string, id: string) => doc(db, 'worlds', wid, 'pf2eNpcs', id)

export function watchWorldPf2eNpcs(wid: string, cb: (rows: Pf2eNpc[]) => void, onError?: (err: unknown) => void): Unsubscribe {
  return onSnapshot(
    npcColl(wid),
    (snap) => {
      const list = snap.docs
        .map((d) => normalizePf2eNpc({ ...(d.data() as Partial<Pf2eNpc>), id: d.id, worldId: wid }))
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
      cb(list)
    },
    (err) => {
      console.error('[pf2eNpcs] watch failed:', err)
      onError?.(err)
      cb([])
    },
  )
}

export async function getPf2eNpc(wid: string, id: string): Promise<Pf2eNpc | null> {
  const snap = await getDoc(npcDoc(wid, id))
  if (!snap.exists()) return null
  return normalizePf2eNpc({ ...(snap.data() as Partial<Pf2eNpc>), id: snap.id, worldId: wid })
}

/** Finds a PF2e NPC linked to a specific character entity id (admin-only). */
export async function findPf2eNpcByEntityId(wid: string, entityId: string): Promise<Pf2eNpc | null> {
  const snap = await getDocs(query(npcColl(wid), where('entityId', '==', entityId)))
  if (snap.empty) return null
  const d = snap.docs[0]
  return normalizePf2eNpc({ ...(d.data() as Partial<Pf2eNpc>), id: d.id, worldId: wid })
}

export async function savePf2eNpc(wid: string, npc: Pf2eNpc, uid: string): Promise<Pf2eNpc> {
  const t = now()
  const next: Pf2eNpc = {
    ...npc,
    worldId: wid,
    updatedAt: t,
    updatedBy: uid,
    createdAt: npc.createdAt || t,
    createdBy: npc.createdBy || uid,
  }
  await setDoc(npcDoc(wid, next.id), clean(next))
  return next
}

export async function deletePf2eNpc(wid: string, id: string): Promise<void> {
  await deleteDoc(npcDoc(wid, id))
}

const EXCLUDED_CONTEXT_TYPES = new Set(['attribute_template', 'dice_roll', 'tag', 'calendar'])

/** Lists all active, lore-relevant entities of a world (for the AI Agent context multi-select). */
export async function listWorldContextEntities(wid: string): Promise<Entity[]> {
  const snap = await getDocs(coll(wid, 'entities'))
  return snap.docs
    .map((d) => ({ ...(d.data() as Entity), id: d.id }))
    .filter((e) => !e.deleted && !e.isTemplate && !EXCLUDED_CONTEXT_TYPES.has(e.type))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
}

/** Lists active `character` entities of a world (for linking an existing character to a PF2e NPC statblock). */
export async function listWorldCharacters(wid: string): Promise<Entity[]> {
  const snap = await getDocs(query(coll(wid, 'entities'), where('type', '==', 'character')))
  return snap.docs
    .map((d) => ({ ...(d.data() as Entity), id: d.id }))
    .filter((e) => !e.deleted && !e.isTemplate)
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
}

/** Finds the world's auto-maintained NPC tag id (`fields.charType === 'npc'`), if present. */
async function findWorldNpcTagId(wid: string): Promise<string | null> {
  const snap = await getDocs(query(coll(wid, 'entities'), where('type', '==', 'tag')))
  for (const d of snap.docs) {
    const data = d.data() as Partial<Entity>
    if (!data.deleted && !data.isTemplate && data.fields?.charType === 'npc') return d.id
  }
  return null
}

function plainToHtml(text: string): string {
  const trimmed = (text || '').trim()
  if (!trimmed) return ''
  if (/<[a-z][\s\S]*>/i.test(trimmed)) return trimmed
  return trimmed
    .split(/\n{2,}/)
    .map((p) => `<p>${p.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>')}</p>`)
    .join('')
}

/** Converts rich wiki HTML into readable multi-paragraph plain text for NPC notes. */
export function wikiHtmlToPlainNotes(html: string): string {
  if (!html || !html.trim()) return ''
  if (typeof DOMParser === 'undefined') {
    return html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h[1-6])>/gi, '\n\n').replace(/<[^>]+>/g, '').replace(/\n{3,}/g, '\n\n').trim()
  }
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  doc.querySelectorAll('style,script').forEach((n) => n.remove())
  const blocks: string[] = []
  const walkBlock = (el: Element) => {
    const tag = el.tagName.toLowerCase()
    if (['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote'].includes(tag)) {
      const clone = el.cloneNode(true) as Element
      clone.querySelectorAll('br').forEach((b) => b.replaceWith('\n'))
      const t = (clone.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n /g, '\n').trim()
      if (t) blocks.push(tag === 'li' ? `• ${t}` : t)
      return
    }
    if (el.children.length) {
      Array.from(el.children).forEach(walkBlock)
    } else {
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim()
      if (t) blocks.push(t)
    }
  }
  Array.from(doc.body.children).forEach(walkBlock)
  if (!blocks.length) return htmlToText(html)
  return blocks.join('\n\n').trim()
}

function extractSecretBlocksText(secretHtml: string): string {
  if (!secretHtml || !secretHtml.includes('data-secret')) return ''
  if (typeof DOMParser === 'undefined') return ''
  const doc = new DOMParser().parseFromString(`<body>${secretHtml}</body>`, 'text/html')
  const parts: string[] = []
  doc.querySelectorAll('[data-secret]').forEach((el) => {
    const t = wikiHtmlToPlainNotes(el.innerHTML)
    if (t) parts.push(t)
  })
  return parts.join('\n\n').trim()
}

export interface CharacterWikiSnapshot {
  name: string
  blurb: string
  portraitImageId: string | null
  publicNotes: string
  privateNotes: string
}

export interface CharacterAgentContext extends CharacterWikiSnapshot {
  aliases: string[]
  age: string
  sex: string
  pronouns: string
  isDead: boolean
  location: string
  races: string[]
  families: string[]
  organisations: Array<{ name: string; role: string }>
  appearance: Array<{ key: string; value: string }>
  personality: Array<{ key: string; value: string }>
  tags: string[]
  attributes: Array<{ name: string; value: string; isPrivate?: boolean }>
}

async function resolveEntityNames(wid: string, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((x) => typeof x === 'string' && x.trim()))]
  const out = new Map<string, string>()
  if (!unique.length) return out
  const snaps = await Promise.all(unique.map((id) => getDoc(docRef(wid, 'entities', id)).catch(() => null)))
  snaps.forEach((s, i) => {
    if (s?.exists()) {
      const name = String(s.data()?.name || '').trim()
      if (name) out.set(unique[i], name)
    }
  })
  return out
}

/** Reads rich Wiki context of a linked character (fields, race, family, orgs, tags, attributes, body, secrets) for the AI agent. */
export async function readCharacterAgentContext(wid: string, entityId: string): Promise<CharacterAgentContext | null> {
  const [eSnap, bSnap, sSnap, orgSnap] = await Promise.all([
    getDoc(docRef(wid, 'entities', entityId)).catch(() => null),
    getDoc(docRef(wid, 'bodies', entityId)).catch(() => null),
    getDoc(docRef(wid, 'secrets', entityId)).catch(() => null),
    getDocs(query(coll(wid, 'orgMembers'), where('characterId', '==', entityId))).catch(() => null),
  ])
  if (!eSnap?.exists()) return null
  const ent = eSnap.data() as Partial<Entity>
  const f = (ent.fields && typeof ent.fields === 'object' ? ent.fields : {}) as Record<string, any>

  const refIds: string[] = []
  if (typeof f.locationId === 'string') refIds.push(f.locationId)
  if (Array.isArray(f.raceIds)) refIds.push(...f.raceIds)
  if (Array.isArray(f.familyIds)) refIds.push(...f.familyIds)
  if (Array.isArray(ent.tagIds)) refIds.push(...ent.tagIds)
  const orgRows = (orgSnap?.docs ?? []).map((d) => d.data() as { organisationId?: string; role?: string; deleted?: boolean }).filter((r) => !r.deleted && r.organisationId)
  for (const r of orgRows) if (r.organisationId) refIds.push(r.organisationId)

  const names = await resolveEntityNames(wid, refIds)

  const bodyHtml = bSnap?.exists() ? String(bSnap.data()?.html ?? '') : ''
  const secData = sSnap?.exists() ? sSnap.data() : null
  const gmNotes = typeof secData?.gmNotes === 'string' ? secData.gmNotes.trim() : ''
  const secretBlocks = typeof secData?.html === 'string' ? extractSecretBlocksText(secData.html) : ''
  const privateNotes = [gmNotes, secretBlocks].filter(Boolean).join('\n\n')

  const pairs = (v: unknown): Array<{ key: string; value: string }> =>
    Array.isArray(v)
      ? v.filter((x) => x && (x.key || x.value)).map((x) => ({ key: String(x.key || '').trim(), value: String(x.value || '').trim() }))
      : []

  const pubAttrs = Array.isArray(ent.attributes)
    ? ent.attributes.filter((a) => a && a.kind !== 'section' && a.value).map((a) => ({ name: a.name, value: String(a.value) }))
    : []
  const secAttrs = Array.isArray(secData?.attributes)
    ? secData.attributes.filter((a: any) => a && a.kind !== 'section' && a.value).map((a: any) => ({ name: String(a.name || ''), value: String(a.value), isPrivate: true }))
    : []

  const title = typeof f.title === 'string' ? f.title.trim() : ''
  const tooltip = typeof ent.tooltip === 'string' ? ent.tooltip.trim() : ''

  return {
    name: (ent.name || '').trim() || 'Новый NPC',
    blurb: title || tooltip,
    portraitImageId: ent.imageId ?? null,
    publicNotes: wikiHtmlToPlainNotes(bodyHtml),
    privateNotes,
    aliases: Array.isArray(ent.aliases) ? ent.aliases.filter(Boolean) : [],
    age: typeof f.age === 'string' ? f.age.trim() : '',
    sex: typeof f.sex === 'string' ? f.sex.trim() : '',
    pronouns: typeof f.pronouns === 'string' ? f.pronouns.trim() : '',
    isDead: Boolean(f.isDead),
    location: typeof f.locationId === 'string' ? (names.get(f.locationId) ?? '') : '',
    races: Array.isArray(f.raceIds) ? f.raceIds.map((id: string) => names.get(id)).filter((x): x is string => Boolean(x)) : [],
    families: Array.isArray(f.familyIds) ? f.familyIds.map((id: string) => names.get(id)).filter((x): x is string => Boolean(x)) : [],
    organisations: orgRows
      .map((r) => ({ name: names.get(r.organisationId!) ?? '', role: String(r.role || '').trim() }))
      .filter((o) => o.name),
    appearance: pairs(f.appearance),
    personality: pairs(f.personality),
    tags: Array.isArray(ent.tagIds) ? ent.tagIds.map((id: string) => names.get(id)).filter((x): x is string => Boolean(x)) : [],
    attributes: [...pubAttrs, ...secAttrs],
  }
}

export interface WikiEntityAgentContext {
  id: string
  name: string
  type: string
  typeLabel: string
  kind: string
  aliases: string[]
  tooltip: string
  parentName: string
  facts: Array<{ label: string; value: string }>
  attributes: Array<{ name: string; value: string; isPrivate?: boolean }>
  publicNotes: string
  privateNotes: string
}

/**
 * Reads full Wiki context (facts, linked refs, attributes, article text, GM secrets)
 * for any arbitrary set of world entities selected by the master in the AI Agent panel.
 */
export async function readEntitiesAgentContext(
  wid: string,
  entityIds: string[],
  customTypes: CustomType[] = [],
): Promise<WikiEntityAgentContext[]> {
  const uniqueIds = [...new Set(entityIds.filter((x) => typeof x === 'string' && x.trim()))].slice(0, 12)
  if (!wid || !uniqueIds.length) return []

  const customMap = new Map(customTypes.map((c) => [c.key, customTypeDef(c)]))
  const getDef = (key: string) => customMap.get(key) ?? typeDef(key)

  // Fetch entities, bodies, and secrets in parallel
  const rawDocs = await Promise.all(
    uniqueIds.map(async (id) => {
      const [eSnap, bSnap, sSnap] = await Promise.all([
        getDoc(docRef(wid, 'entities', id)).catch(() => null),
        getDoc(docRef(wid, 'bodies', id)).catch(() => null),
        getDoc(docRef(wid, 'secrets', id)).catch(() => null),
      ])
      if (!eSnap?.exists()) return null
      const ent = { ...(eSnap.data() as Entity), id: eSnap.id }
      if (ent.deleted) return null
      const bodyHtml = bSnap?.exists() ? String(bSnap.data()?.html ?? '') : ''
      const secData = sSnap?.exists() ? sSnap.data() : null
      return { ent, bodyHtml, secData }
    }),
  )

  const alive = rawDocs.filter((x): x is NonNullable<typeof x> => Boolean(x))
  if (!alive.length) return []

  // Collect all referenced entity IDs across parentId + type field definitions + tags
  const refIds: string[] = []
  for (const { ent } of alive) {
    if (ent.parentId) refIds.push(ent.parentId)
    if (Array.isArray(ent.tagIds)) refIds.push(...ent.tagIds)
    const f = (ent.fields && typeof ent.fields === 'object' ? ent.fields : {}) as Record<string, any>
    const def = getDef(ent.type)
    for (const fd of def.fields) {
      if (fd.kind === 'entity' && typeof f[fd.key] === 'string' && f[fd.key]) refIds.push(f[fd.key])
      else if (fd.kind === 'entities' && Array.isArray(f[fd.key])) {
        for (const id of f[fd.key]) if (typeof id === 'string' && id) refIds.push(id)
      }
    }
  }
  const names = await resolveEntityNames(wid, refIds)

  return alive.map(({ ent, bodyHtml, secData }) => {
    const def = getDef(ent.type)
    const f = (ent.fields && typeof ent.fields === 'object' ? ent.fields : {}) as Record<string, any>
    const facts: Array<{ label: string; value: string }> = []

    for (const fd of def.fields) {
      const val = f[fd.key]
      if (val === undefined || val === null || val === '' || val === false) continue
      if (fd.kind === 'bool') {
        facts.push({ label: fd.label, value: 'Да' })
      } else if (fd.kind === 'entity' && typeof val === 'string') {
        const n = names.get(val)
        if (n) facts.push({ label: fd.label, value: n })
      } else if (fd.kind === 'entities' && Array.isArray(val)) {
        const list = val.map((id) => names.get(String(id))).filter(Boolean)
        if (list.length) facts.push({ label: fd.label, value: list.join(', ') })
      } else if (fd.kind === 'pairs' && Array.isArray(val)) {
        const pairs = val
          .filter((p) => p && (p.key || p.value))
          .map((p) => `${String(p.key || '').trim()}: ${String(p.value || '').trim()}`)
        if (pairs.length) facts.push({ label: fd.label, value: pairs.join('; ') })
      } else if (fd.kind !== 'color' && fd.kind !== 'url') {
        const s = String(val).trim()
        if (s) facts.push({ label: fd.label, value: s })
      }
    }

    if (Array.isArray(ent.tagIds) && ent.tagIds.length) {
      const tags = ent.tagIds.map((id) => names.get(id)).filter(Boolean)
      if (tags.length) facts.push({ label: 'Теги', value: tags.join(', ') })
    }

    const pubAttrs = Array.isArray(ent.attributes)
      ? ent.attributes.filter((a) => a && a.kind !== 'section' && a.value).map((a) => ({ name: a.name, value: String(a.value) }))
      : []
    const secAttrs = Array.isArray(secData?.attributes)
      ? secData.attributes.filter((a: any) => a && a.kind !== 'section' && a.value).map((a: any) => ({ name: String(a.name || ''), value: String(a.value), isPrivate: true }))
      : []

    const gmNotes = typeof secData?.gmNotes === 'string' ? secData.gmNotes.trim() : ''
    const secretBlocks = typeof secData?.html === 'string' ? extractSecretBlocksText(secData.html) : ''
    const privateNotes = [gmNotes, secretBlocks].filter(Boolean).join('\n\n')

    return {
      id: ent.id,
      name: (ent.name || '').trim(),
      type: ent.type,
      typeLabel: def.label,
      kind: String(ent.kind || '').trim(),
      aliases: Array.isArray(ent.aliases) ? ent.aliases.filter(Boolean) : [],
      tooltip: String(ent.tooltip || '').trim(),
      parentName: ent.parentId ? (names.get(ent.parentId) ?? '') : '',
      facts,
      attributes: [...pubAttrs, ...secAttrs],
      publicNotes: wikiHtmlToPlainNotes(bodyHtml),
      privateNotes,
    }
  })
}

/** Reads an existing world character's portrait, title, public body, and GM secrets/notes. */
export async function readCharacterWikiData(wid: string, entityId: string, fallbackEntity?: Partial<Entity>): Promise<CharacterWikiSnapshot> {
  const [eSnap, bSnap, sSnap] = await Promise.all([
    fallbackEntity ? Promise.resolve(null) : getDoc(docRef(wid, 'entities', entityId)).catch(() => null),
    getDoc(docRef(wid, 'bodies', entityId)).catch(() => null),
    getDoc(docRef(wid, 'secrets', entityId)).catch(() => null),
  ])
  const ent = (fallbackEntity ?? (eSnap?.exists() ? (eSnap.data() as Partial<Entity>) : {})) as Partial<Entity>
  const bodyHtml = bSnap?.exists() ? String(bSnap.data()?.html ?? '') : ''
  const secData = sSnap?.exists() ? sSnap.data() : null
  const gmNotes = typeof secData?.gmNotes === 'string' ? secData.gmNotes.trim() : ''
  const secretBlocks = typeof secData?.html === 'string' ? extractSecretBlocksText(secData.html) : ''
  const privateNotes = [gmNotes, secretBlocks].filter(Boolean).join('\n\n')
  const title = typeof ent.fields?.title === 'string' ? ent.fields.title.trim() : ''
  const tooltip = typeof ent.tooltip === 'string' ? ent.tooltip.trim() : ''
  return {
    name: (ent.name || '').trim() || 'Новый NPC',
    blurb: title || tooltip,
    portraitImageId: ent.imageId ?? null,
    publicNotes: wikiHtmlToPlainNotes(bodyHtml),
    privateNotes,
  }
}

/**
 * Finds an existing PF2e NPC linked to the given world character or creates one
 * pre-populated with the character's portrait, title/blurb, public description, and GM notes.
 */
export async function openOrCreateNpcForCharacter(wid: string, uid: string, entity: Entity): Promise<{ npc: Pf2eNpc; created: boolean }> {
  const existing = await findPf2eNpcByEntityId(wid, entity.id)
  if (existing) {
    // Backfill empty portrait/notes if the character has them now
    const needsArt = !existing.portraitImageId && !!entity.imageId
    const needsLore = !existing.publicNotes.trim() && !existing.privateNotes.trim()
    if (needsArt || needsLore) {
      const snap = await readCharacterWikiData(wid, entity.id, entity)
      const patched: Pf2eNpc = {
        ...existing,
        portraitImageId: existing.portraitImageId || snap.portraitImageId,
        blurb: existing.blurb || snap.blurb,
        publicNotes: existing.publicNotes || snap.publicNotes,
        privateNotes: existing.privateNotes || snap.privateNotes,
      }
      const saved = await savePf2eNpc(wid, patched, uid)
      return { npc: saved, created: false }
    }
    return { npc: existing, created: false }
  }

  const snap = await readCharacterWikiData(wid, entity.id, entity)
  const created = await createPf2eNpcWithCharacter({
    wid,
    uid,
    name: snap.name,
    level: 1,
    existingEntityId: entity.id,
    initialPatch: {
      blurb: snap.blurb,
      portraitImageId: snap.portraitImageId,
      publicNotes: snap.publicNotes,
      privateNotes: snap.privateNotes,
    },
  })
  return { npc: created, created: true }
}

/**
 * Creates a brand-new PF2e NPC record AND simultaneously creates a linked regular `character` entity
 * in the selected world with default visibility `master` (GM-only) and `kind: 'NPC'`.
 */
export async function createPf2eNpcWithCharacter(opts: {
  wid: string
  uid: string
  name?: string
  level?: number
  existingEntityId?: string | null
  initialPatch?: Partial<Pf2eNpc>
}): Promise<Pf2eNpc> {
  const t = now()
  const npcId = doc(npcColl(opts.wid)).id
  let entityId = opts.existingEntityId ?? null
  let wikiSnap: CharacterWikiSnapshot | null = null

  if (entityId) {
    wikiSnap = await readCharacterWikiData(opts.wid, entityId).catch(() => null)
  }

  const base = createDefaultPf2eNpc({
    id: npcId,
    worldId: opts.wid,
    uid: opts.uid,
    name: opts.name?.trim() || wikiSnap?.name || 'Новый NPC',
    level: opts.level,
    entityId,
  })
  const npc = normalizePf2eNpc({
    ...base,
    ...(wikiSnap ? {
      blurb: wikiSnap.blurb,
      portraitImageId: wikiSnap.portraitImageId,
      publicNotes: wikiSnap.publicNotes,
      privateNotes: wikiSnap.privateNotes,
    } : {}),
    ...(opts.initialPatch || {}),
    id: npcId,
    worldId: opts.wid,
    portraitImageId: opts.initialPatch?.portraitImageId ?? wikiSnap?.portraitImageId ?? null,
    createdAt: t,
    updatedAt: t,
    createdBy: opts.uid,
    updatedBy: opts.uid,
  })

  const batch = writeBatch(db)

  if (!entityId) {
    entityId = doc(coll(opts.wid, 'entities')).id
    npc.entityId = entityId
    const npcTagId = await findWorldNpcTagId(opts.wid).catch(() => null)
    const bodyText = npc.publicNotes.trim() || npc.blurb.trim()
    const bodyHtml = plainToHtml(bodyText)
    const hasSecrets = Boolean(npc.privateNotes.trim())
    const fields: Record<string, any> = {}

    const entity: Entity = {
      id: entityId,
      type: 'character',
      name: npc.name.trim() || 'Новый NPC',
      kind: 'NPC',
      parentId: null,
      imageId: npc.portraitImageId,
      headerImageId: null,
      backgroundImageId: null,
      tagIds: npcTagId ? [npcTagId] : [],
      aliases: npc.nameEn ? [npc.nameEn] : [],
      attributes: [],
      links: [],
      mentions: mentionIds(bodyHtml),
      excerpt: excerptOf(bodyHtml),
      tooltip: npc.blurb.trim().slice(0, 140) || '',
      bodyRev: bodyHtml || hasSecrets ? 1 : 0,
      hasSecrets,
      isTemplate: false,
      fields,
      visibility: 'master',
      allowedUids: [],
      editorUids: [],
      deleted: false,
      deletedAt: null,
      createdAt: t,
      updatedAt: t,
      createdBy: opts.uid,
      updatedBy: opts.uid,
    }

    batch.set(docRef(opts.wid, 'entities', entityId), clean(entity))
    batch.set(docRef(opts.wid, 'bodies', entityId), {
      html: bodyHtml,
      rev: entity.bodyRev,
      visibility: 'master',
      allowedUids: [],
      createdBy: opts.uid,
      updatedAt: t,
      updatedBy: opts.uid,
    })
    if (hasSecrets) {
      batch.set(docRef(opts.wid, 'secrets', entityId), {
        html: bodyHtml,
        attributes: [],
        gmNotes: npc.privateNotes,
        rev: entity.bodyRev,
        updatedAt: t,
        updatedBy: opts.uid,
      })
    }
  }

  batch.set(npcDoc(opts.wid, npc.id), clean(npc))
  await batch.commit()
  return npc
}

/**
 * Syncs core metadata (name, blurb/title, portrait image, public/private notes) from the PF2e NPC
 * into its linked `character` entity, preserving the character's existing visibility and other wiki fields.
 */
export async function syncNpcToLinkedCharacter(
  wid: string,
  uid: string,
  npc: Pf2eNpc,
  opts: { syncNotes?: boolean | 'ifEmpty' } = {},
): Promise<boolean> {
  if (!npc.entityId) return false
  const eRef = docRef(wid, 'entities', npc.entityId)
  const snap = await getDoc(eRef).catch(() => null)
  if (!snap?.exists()) return false
  const prev = snap.data() as Entity
  const t = now()
  const patch: Record<string, any> = {
    name: npc.name.trim() || prev.name,
    imageId: npc.portraitImageId ?? prev.imageId ?? null,
    updatedAt: t,
    updatedBy: uid,
  }
  if (npc.blurb.trim() && !prev.tooltip) patch.tooltip = npc.blurb.trim().slice(0, 140)

  const bodyText = npc.publicNotes.trim() || npc.blurb.trim()
  const shouldWriteBody =
    opts.syncNotes === true
    || (opts.syncNotes === 'ifEmpty' && !prev.excerpt?.trim() && (!prev.bodyRev || prev.bodyRev === 0) && Boolean(bodyText))
  const shouldWriteSecrets =
    (opts.syncNotes === true || (opts.syncNotes === 'ifEmpty' && !prev.hasSecrets)) && Boolean(npc.privateNotes.trim())

  const batch = writeBatch(db)
  if (shouldWriteBody) {
    const bodyHtml = plainToHtml(bodyText)
    const nextRev = (prev.bodyRev ?? 0) + 1
    patch.excerpt = excerptOf(bodyHtml)
    patch.mentions = mentionIds(bodyHtml)
    patch.bodyRev = nextRev
    batch.set(
      docRef(wid, 'bodies', npc.entityId),
      {
        html: bodyHtml,
        rev: nextRev,
        visibility: prev.visibility,
        allowedUids: prev.allowedUids ?? [],
        createdBy: prev.createdBy,
        updatedAt: t,
        updatedBy: uid,
      },
      { merge: true },
    )
  }
  if (shouldWriteSecrets) {
    patch.hasSecrets = true
    batch.set(
      docRef(wid, 'secrets', npc.entityId),
      {
        gmNotes: npc.privateNotes.trim(),
        rev: patch.bodyRev ?? prev.bodyRev ?? 1,
        updatedAt: t,
        updatedBy: uid,
      },
      { merge: true },
    )
  }
  batch.update(eRef, clean(patch))
  await batch.commit()
  return true
}

/** Uploads a portrait or token image into the world's `images` collection with `master` visibility by default. */
export async function uploadNpcImage(
  wid: string,
  uid: string,
  file: Blob,
  kind: 'portrait' | 'token',
  npcName: string,
): Promise<string> {
  const access: Access = { wid, uid, role: 'owner' }
  const folder = kind === 'token' ? 'pf2e-tokens' : 'pf2e-portraits'
  const meta = await uploadImage(access, file, {
    name: `${npcName || 'NPC'} (${kind === 'token' ? 'токен' : 'портрет'})`,
    folder,
    visibility: 'master',
    allowedUids: [],
  })
  return meta.id
}
