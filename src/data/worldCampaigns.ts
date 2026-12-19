// The world's side of campaigns: the campaigns of the open world (followed while a world is open: all of them for
// its masters, the user's own for players) and everything that ties a campaign to the world — its tag (created with
// the campaign, renamed with it, set free when it is deleted), its music room (created with it, owned by its creator)
// and the one-time sorting out of older data (tags in quotes become campaigns, campaigns without a tag get one).
import { ref } from 'vue'
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore'
import { db } from '@/firebase'
import { useWorld } from '@/stores/world'
import { characterIdsOf } from './access'
import { addParticipants, createCampaign, deleteCampaign, newCampaignId, normalizeCampaign, updateCampaign, watchWorldCampaigns } from './campaigns'
import { campaignTagColour, campaignTagIdFor, campaignTagName, isCampaignTag, isQuotedName, plainCampaignName, planCampaignTagReconcile } from './campaignTags'
import { plural } from './util'
import { createRoom, updateRoom } from './rooms'
import { ensureImageAccess, uploadImage } from './images'
import type { ImageCrop } from './crop'
import type { Campaign, CampaignFormat, CampaignStatus, Entity } from '@/model/types'

type UserLike = { uid: string; displayName: string | null; email: string | null; photoURL: string | null }

/** Campaigns of the open world the user may see (sorted by name). */
export const worldCampaigns = ref<Campaign[]>([])
let stop: (() => void) | null = null
let following = ''
export function followWorldCampaigns(wid: string | null, uid: string | null, all: boolean) {
  const key = wid && uid ? `${wid}|${uid}|${all}` : ''
  if (key === following) return
  following = key
  stop?.(); stop = null
  worldCampaigns.value = []
  if (wid && uid) stop = watchWorldCampaigns(wid, uid, (rows) => { worldCampaigns.value = rows }, all)
}

/** The campaign whose tag this is (among the campaigns the user sees). */
export const campaignOfTag = (tagId: string) => worldCampaigns.value.find((c) => c.tagId === tagId) ?? null

function tagVisibility() {
  const world = useWorld()
  return { visibility: world.world?.isPublic ? 'public' as const : 'members' as const, allowedUids: [] }
}

/**
 * The campaign's music room: same name, owned by whoever created the campaign, open to the campaign's members.
 * A failure here does not undo the campaign (the room can be made later on its «Комнаты» tab).
 */
async function createCampaignRoom(user: UserLike, cid: string, name: string): Promise<string | null> {
  try {
    const rid = await createRoom(user, { name, campaignId: cid, campaignName: name, access: 'campaign', controlMode: 'hosts' })
    await updateCampaign(cid, { roomId: rid })
    return rid
  } catch (e) {
    console.warn('campaign room', e)
    return null
  }
}

/** A master creates a campaign in the open world; its tag «⚔ name» appears in the world and its music room opens. */
export async function createWorldCampaign(
  user: UserLike,
  data: {
    name: string
    description: string
    status: CampaignStatus
    schedule: string
    cover: string | null
    format: CampaignFormat | null
    intro: Array<{ name: string; value: string }>
    isListed?: boolean
    recruiting?: boolean
    maxPlayers?: number | null
    system?: string
    genres?: string[]
    contact?: string
  },
): Promise<string> {
  const world = useWorld()
  if (!world.wid || !world.world) throw new Error('Мир не открыт')
  const cid = newCampaignId()
  const tagId = await world.createEntity('tag', campaignTagName(data.name), {
    id: campaignTagIdFor(cid),
    tagIds: [],
    fields: { colour: campaignTagColour(data.name), campaignId: cid, campaignStatus: data.status },
    ...tagVisibility(),
  })
  await createCampaign(user, { ...data, worldId: world.wid, worldName: world.world.name, tagId }, cid)
  await createCampaignRoom(user, cid, data.name)
  return cid
}

/**
 * The game's name or status changed: its tag follows (the tag keeps a copy of the status in fields.campaignStatus —
 * members who are not in the game cannot read the game itself, yet their lists order games by status), and so does
 * its music room while it still has the old name.
 */
export async function syncCampaignTag(c: Campaign, change: { name?: string; status?: CampaignStatus }) {
  const world = useWorld()
  const tag = c.tagId ? world.getAny(c.tagId) : null
  if (tag && !tag.deleted && world.wid === c.worldId) {
    await world.updateEntity(tag.id, {
      ...(change.name !== undefined ? { name: campaignTagName(change.name) } : {}),
      ...(change.status ? { fields: { ...tag.fields, campaignStatus: change.status } } : {}),
    }).catch(() => {})
  }
  const name = change.name
  if (name !== undefined && c.roomId) {
    // only the room's owner and hosts may rename it; anyone else leaves it as it is
    const r = await getDoc(doc(db, 'rooms', c.roomId)).catch(() => null)
    if (r?.exists()) await updateRoom(c.roomId, r.data().name === c.name ? { name, campaignName: name } : { campaignName: name }).catch(() => {})
  }
}

/**
 * A game's cover or page background: a new file goes to the world's gallery (folder «Игры»), a picture of the gallery
 * is used as it is; either becomes visible to all members (the game's players are members of the world). The cover
 * also keeps a small copy for lists that do not read the world. null removes it. Returns the image id.
 */
export async function setCampaignImage(cid: string, which: 'cover' | 'background', pick: { file?: File | null; imageId?: string | null; crop?: ImageCrop | null } | null): Promise<string | null> {
  const world = useWorld()
  if (!pick) {
    await updateCampaign(cid, which === 'cover' ? { coverImageId: null, coverCrop: null, cover: null } : { backgroundImageId: null, backgroundCrop: null })
    return null
  }
  const vis = { visibility: 'members' as const, allowedUids: [] }
  let id = pick.imageId ?? null
  let thumb: string | null = null
  if (pick.file) {
    const meta = await uploadImage(world.access, pick.file, { folder: 'Игры', ...vis })
    id = meta.id
    thumb = meta.thumb
  } else if (id) {
    await ensureImageAccess(world.access, [id], vis)
    const s = await getDoc(doc(db, 'worlds', world.wid!, 'images', id)).catch(() => null)
    thumb = (s?.data()?.thumb as string | undefined) ?? null
  }
  if (!id) return null
  const crop = pick.crop ?? null
  await updateCampaign(cid, which === 'cover' ? { coverImageId: id, cover: thumb, coverCrop: crop } : { backgroundImageId: id, backgroundCrop: crop })
  return id
}

/** Deletes a campaign; its tag stays in the world as an ordinary tag (articles keep it). */
export async function deleteWorldCampaign(c: Campaign) {
  const world = useWorld()
  await deleteCampaign(c.id)
  const tag = c.tagId ? world.getAny(c.tagId) : null
  if (tag && world.wid === c.worldId) {
    const fields = { ...tag.fields }
    delete fields.campaignId
    await world.updateEntity(tag.id, { name: plainCampaignName(tag.name), fields })
  }
}

/** Members of the world who play characters carrying this tag, with those characters. */
function playersOfTag(tagId: string) {
  const world = useWorld()
  const out: Array<{ uid: string; displayName: string; photoURL: string | null; characters: string[] }> = []
  for (const m of world.members) {
    const chars = characterIdsOf(m).filter((id) => world.getAny(id)?.tagIds?.includes(tagId))
    if (chars.length) out.push({ uid: m.uid, displayName: m.displayName, photoURL: m.photoURL, characters: chars })
  }
  return out
}

const checkedWorlds = new Set<string>()
const inFlightChecks = new Map<string, Promise<string>>()

/**
 * Once per session for the world's owner (authoritative Firestore check, never trusting partial/guest caches):
 *  - Cleans up duplicate campaign tags (e.g. an older `members` tag + a mistakenly created `public` copy), migrating
 *    any article tagIds onto the canonical tag before removing the empty duplicate.
 *  - Converts legacy quoted tags («"Вторая Лавина"») into campaigns only when no campaign with that name exists yet.
 *  - Creates missing campaign tags with a deterministic ID (`tag-camp-<cid>`) only when Firestore has zero tags for
 *    that campaign (including in Trash).
 */
export async function ensureCampaignTags(user: UserLike): Promise<string> {
  const world = useWorld()
  const w = world.wid
  if (!w || !world.world || world.world.ownerId !== user.uid || !world.isOwner || world.preview || world.status !== 'ready') return ''
  if (checkedWorlds.has(w)) return ''
  const existing = inFlightChecks.get(w)
  if (existing) return existing

  const worldName = world.world.name
  const run = (async () => {
    try {
      // Read both campaigns and ALL tags (including members/master/deleted) directly from Firestore so a partial,
      // guest-filtered, or mid-resync `world.entities` cache can NEVER trigger duplicate tag creation.
      const [campSnap, tagSnap] = await Promise.all([
        getDocs(query(collection(db, 'campaigns'), where('worldId', '==', w))),
        getDocs(query(collection(db, 'worlds', w, 'entities'), where('type', '==', 'tag'))),
      ])
      if (world.wid !== w || !world.isOwner) return ''

      const camps = campSnap.docs.map((d) => normalizeCampaign(d.id, d.data()))
      const serverTags: Entity[] = tagSnap.docs.map((d) => ({
        kind: '', parentId: null, imageId: null, headerImageId: null, tagIds: [], aliases: [], fields: {}, attributes: [],
        links: [], excerpt: '', tooltip: '', mentions: [], editorUids: [], allowedUids: [], hasSecrets: false, bodyRev: 0,
        isTemplate: false, deleted: false, deletedAt: null, ...(d.data() as Partial<Entity>), id: d.id,
      }) as Entity)
      // Wait if local entity sync hasn't populated while Firestore clearly has tags (e.g. during restartSync)
      if (world.entities.size === 0 && serverTags.some((t) => !t.deleted)) return ''

      let newCampaigns = 0, newTags = 0, dedupedTags = 0
      const liveTags = () => serverTags.filter((e) => !e.isTemplate && !e.deleted)

      const link = async (t: Entity, c: Pick<Campaign, 'id' | 'name' | 'tagId' | 'status'>) => {
        const nextName = campaignTagName(c.name)
        const nextFields = { ...t.fields, campaignId: c.id, campaignStatus: c.status }
        await world.updateEntity(t.id, { name: nextName, fields: nextFields })
        t.name = nextName
        t.fields = nextFields
        if (c.tagId !== t.id) {
          await updateCampaign(c.id, { tagId: t.id })
          c.tagId = t.id
        }
      }

      // 1) Deduplicate any campaign that currently has 2+ live tags (e.g. members + public copies)
      const plan = planCampaignTagReconcile(camps, serverTags, [...world.entities.values()])
      for (const m of plan.merges) {
        if (!world.getAny(m.keep.id)) continue
        const c = camps.find((x) => x.id === m.campaignId)
        if (m.entityPatches.length) {
          const patchById = new Map(m.entityPatches.map((p) => [p.entityId, p.tagIds]))
          await world.bulkUpdateEntities(
            m.entityPatches.map((p) => p.entityId),
            (e) => {
              const next = patchById.get(e.id)
              return next ? { tagIds: next } : null
            },
          )
        }
        if (c && (m.updateCampaignTagId || m.keep.fields?.campaignId !== c.id || m.keep.fields?.campaignStatus !== c.status)) {
          await link(m.keep, c)
        }
        for (const dup of m.remove) {
          if (world.campaignTagPref.tagId === dup.id) world.campaignTagPref.tagId = m.keep.id
          if (!dup.bodyRev && !dup.imageId) await world.purgeEntity(dup.id)
          else await world.deleteEntity(dup.id)
          dup.deleted = true
          dedupedTags++
        }
      }

      // 2) Legacy «"Вторая Лавина"» → campaign (skip if a campaign with that name already exists!)
      for (const t of liveTags()) {
        if (isCampaignTag(t) || !isQuotedName(t.name)) continue
        const name = plainCampaignName(t.name)
        if (!name) continue
        const existingCamp = camps.find((x) => x.name.trim().toLowerCase() === name.toLowerCase())
        if (existingCamp) {
          // Only link if that campaign doesn't already have a tag in Firestore
          const hasTag = serverTags.some((st) => st.fields?.campaignId === existingCamp.id || (!!existingCamp.tagId && st.id === existingCamp.tagId))
          if (!hasTag) await link(t, existingCamp)
          continue
        }
        const cid = `${w}_${t.id}`
        const had = await getDoc(doc(db, 'campaigns', cid)).then((s) => s.exists()).catch(() => false)
        if (!had) {
          await createCampaign(user, { name, description: '', worldId: w, worldName, status: 'active', schedule: '', cover: null, tagId: t.id }, cid)
          await addParticipants(cid, playersOfTag(t.id).filter((p) => p.uid !== user.uid))
          await createCampaignRoom(user, cid, name)
          newCampaigns++
        }
        const created = { id: cid, name, tagId: t.id, status: 'active' as CampaignStatus }
        camps.push(normalizeCampaign(cid, created))
        await link(t, created)
      }

      // 3) Campaigns with no tag anywhere in Firestore (neither live nor in trash) get one with a deterministic ID
      const missingSet = new Set(planCampaignTagReconcile(camps, serverTags, []).missingTagCampaignIds)
      for (const c of camps) {
        const liveMatch = liveTags().find((t) => t.fields?.campaignId === c.id || (!!c.tagId && t.id === c.tagId))
        if (liveMatch) {
          if (c.tagId !== liveMatch.id) await updateCampaign(c.id, { tagId: liveMatch.id })
          if (liveMatch.fields?.campaignStatus !== c.status || liveMatch.fields?.campaignId !== c.id) {
            await world.updateEntity(liveMatch.id, { fields: { ...liveMatch.fields, campaignId: c.id, campaignStatus: c.status } })
          }
          continue
        }
        // If a tag exists in Trash for this campaign, do NOT recreate it
        if (!missingSet.has(c.id)) continue

        const same = liveTags().find((t) => !isCampaignTag(t) && plainCampaignName(t.name).toLowerCase() === c.name.trim().toLowerCase())
        if (same) { await link(same, c); continue }

        const tagId = await world.createEntity('tag', campaignTagName(c.name), {
          id: campaignTagIdFor(c.id),
          tagIds: [],
          fields: { colour: campaignTagColour(c.name), campaignId: c.id, campaignStatus: c.status },
          ...tagVisibility(),
        })
        await updateCampaign(c.id, { tagId })
        newTags++
      }

      checkedWorlds.add(w)
      const parts = []
      if (dedupedTags) parts.push(`удалено дублей тегов игр: ${dedupedTags}`)
      if (newCampaigns) parts.push(`создано ${newCampaigns} ${plural(newCampaigns, 'игра', 'игры', 'игр')}`)
      if (newTags) parts.push(`создано ${newTags} ${plural(newTags, 'тег', 'тега', 'тегов')} для игр`)
      return parts.length ? parts.join(', ').replace(/^./, (ch) => ch.toUpperCase()) : ''
    } finally {
      inFlightChecks.delete(w)
    }
  })()

  inFlightChecks.set(w, run)
  return run
}
