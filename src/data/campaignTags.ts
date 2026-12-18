// Every campaign has a tag in its world: a tag article with fields.campaignId = the campaign's id, named «⚔ name».
// The crossed swords set campaign tags apart wherever a tag name is shown (chips, lists, pickers, search) without
// brackets or quotes around the name; older worlds marked campaign tags by quotes («"Вторая Лавина"»).
import type { Campaign, Entity } from '@/model/types'

export const CAMPAIGN_MARK = '⚔'

export const campaignTagName = (campaignName: string) => `${CAMPAIGN_MARK} ${campaignName.trim()}`

/** Deterministic Firestore doc ID for newly created campaign tags (prevents duplicates across tabs/races). */
export const campaignTagIdFor = (campaignId: string) => `tag-camp-${campaignId}`

const QUOTED = /^\s*["«„“”'](.+?)["»“”']\s*$/

/** An older campaign tag: the whole name in quotes. */
export const isQuotedName = (name: string) => QUOTED.test(name)

/** The campaign's name inside a tag name: without the mark and without quotes. */
export function plainCampaignName(tagName: string): string {
  let n = tagName.trim()
  if (n.startsWith(CAMPAIGN_MARK)) n = n.slice(CAMPAIGN_MARK.length).trim()
  const m = n.match(QUOTED)
  return (m ? m[1] : n).trim()
}

export const isCampaignTag = (e: Entity | null | undefined): boolean => !!e && e.type === 'tag' && typeof e.fields?.campaignId === 'string' && !!e.fields.campaignId

/** Muted colours for new campaign tags (picked by the name, so the same campaign keeps its colour). */
const PALETTE = ['#b5654a', '#6a7fc1', '#4f9d69', '#a07cc5', '#c4a35a', '#4f9aa8', '#c1708a', '#8c8c5a']
export function campaignTagColour(name: string): string {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return PALETTE[h % PALETTE.length]
}

export interface CampaignTagMergePlan {
  campaignId: string
  keep: Entity
  remove: Entity[]
  updateCampaignTagId: boolean
  entityPatches: Array<{ entityId: string; tagIds: string[] }>
}

export interface CampaignTagReconcilePlan {
  merges: CampaignTagMergePlan[]
  /** Campaigns that have NO tag at all in Firestore (neither live nor in trash) and need one created or linked. */
  missingTagCampaignIds: string[]
}

/**
 * Pure reconciliation planner for campaign tags:
 *  - Detects duplicate live tags belonging to the same campaign (by `fields.campaignId === c.id` or `t.id === c.tagId`).
 *  - Picks the canonical tag to keep (most referenced articles first, then has content/image, then oldest `createdAt`,
 *    then matching `c.tagId`) and plans safe `tagIds` migration for any entities carrying a duplicate tag ID.
 *  - Marks a campaign as missing a tag ONLY when Firestore has zero tags for it (live OR in trash).
 */
export function planCampaignTagReconcile(
  campaigns: Array<Pick<Campaign, 'id' | 'name' | 'tagId' | 'status'>>,
  allTags: Entity[],
  allEntities: Array<Pick<Entity, 'id' | 'type' | 'tagIds' | 'deleted'>>,
): CampaignTagReconcilePlan {
  const usage = new Map<string, number>()
  const liveEntities = allEntities.filter((e) => !e.deleted)
  for (const e of liveEntities) {
    for (const tid of e.tagIds ?? []) usage.set(tid, (usage.get(tid) ?? 0) + 1)
  }

  const merges: CampaignTagMergePlan[] = []
  const missingTagCampaignIds: string[] = []

  for (const c of campaigns) {
    const ownedAll = allTags.filter(
      (t) => t.type === 'tag' && !t.isTemplate && (t.fields?.campaignId === c.id || (!!c.tagId && t.id === c.tagId)),
    )
    if (!ownedAll.length) {
      missingTagCampaignIds.push(c.id)
      continue
    }
    const ownedLive = ownedAll.filter((t) => !t.deleted)
    if (ownedLive.length <= 1) continue

    const ranked = [...ownedLive].sort((a, b) => {
      const ua = usage.get(a.id) ?? 0
      const ub = usage.get(b.id) ?? 0
      if (ub !== ua) return ub - ua
      const ca = (a.bodyRev > 0 ? 2 : 0) + (a.imageId ? 1 : 0)
      const cb = (b.bodyRev > 0 ? 2 : 0) + (b.imageId ? 1 : 0)
      if (cb !== ca) return cb - ca
      const ta = a.createdAt || Number.MAX_SAFE_INTEGER
      const tb = b.createdAt || Number.MAX_SAFE_INTEGER
      if (ta !== tb) return ta - tb
      if (a.id === c.tagId && b.id !== c.tagId) return -1
      if (b.id === c.tagId && a.id !== c.tagId) return 1
      return a.id.localeCompare(b.id)
    })

    const keep = ranked[0]
    const remove = ranked.slice(1)
    const removeIds = new Set(remove.map((r) => r.id))

    const entityPatches: Array<{ entityId: string; tagIds: string[] }> = []
    for (const e of liveEntities) {
      if (removeIds.has(e.id) || !e.tagIds?.some((tid) => removeIds.has(tid))) continue
      const next = [...new Set(e.tagIds.map((tid) => (removeIds.has(tid) ? keep.id : tid)))]
      entityPatches.push({ entityId: e.id, tagIds: next })
    }

    merges.push({
      campaignId: c.id,
      keep,
      remove,
      updateCampaignTagId: c.tagId !== keep.id,
      entityPatches,
    })
  }

  return { merges, missingTagCampaignIds }
}
