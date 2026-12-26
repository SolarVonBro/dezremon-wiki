// Atomic Firestore mutations for Discord-style emoji reactions on entities, posts, and comments,
// with a seq-guarded optimistic overlay that stays active until the committed snapshot arrives
// (preventing removed/added reactions from briefly snapping back when onSnapshot lags behind runTransaction).
import { reactive } from 'vue'
import { arrayRemove, deleteField, runTransaction, updateDoc } from 'firebase/firestore'
import { db } from '@/firebase'
import { docRef } from './access'
import {
  applyOptimisticReactionMap, computeReactionToggle, LEGACY_HEART_KEY, mergeCommentReactions,
  parseEmojiKey, reconcileOptimisticBucket, type OptimisticReactionBucket,
} from './emojiPure'
import { now } from './util'
import type { ReactionsMap } from '@/model/types'

export type ReactionTargetKind = 'entity' | 'post' | 'comment'

export interface ReactionCommitResult {
  action: 'add' | 'remove'
  nextMap: ReactionsMap
  reactedAt?: number
  updatedAt?: number
}

const OPTIMISTIC_SAFETY_TTL_MS = 8000

/** Shared optimistic overlay: `${kind}:${targetId}` -> `{ [emojiKey]: OptimisticReactionEntry }`. */
export const optimisticReactions = reactive<Record<string, OptimisticReactionBucket>>({})

/** Shared in-flight lock across HoverReactBar and ReactionBar for the same `(kind, targetId, key)`. */
const inflightOps = new Set<string>()
let nextSeq = 1

export function reactionTargetKey(kind: ReactionTargetKind, id: string): string {
  return `${kind}:${id}`
}

function opKey(kind: ReactionTargetKind, targetId: string, key: string): string {
  return `${kind}:${targetId}:${key}`
}

export function isReactionInFlight(kind: ReactionTargetKind, targetId: string, key: string): boolean {
  return inflightOps.has(opKey(kind, targetId, key))
}

/** Merges server `reactions` with any in-flight or freshly-committed local optimistic toggles. */
export function applyOptimisticReactions(
  kind: ReactionTargetKind,
  targetId: string,
  base: ReactionsMap,
): ReactionsMap {
  return applyOptimisticReactionMap(base, optimisticReactions[reactionTargetKey(kind, targetId)])
}

/** Drops committed optimistic entries once the live Firestore `base` map reflects them. */
export function reconcileOptimisticReactions(
  kind: ReactionTargetKind,
  targetId: string,
  base: ReactionsMap,
): void {
  const tk = reactionTargetKey(kind, targetId)
  const bucket = optimisticReactions[tk]
  if (!bucket) return
  reconcileOptimisticBucket(bucket, base)
  if (!Object.keys(bucket).length) delete optimisticReactions[tk]
}

function setOptimistic(kind: ReactionTargetKind, targetId: string, key: string, uid: string, present: boolean): number {
  const tk = reactionTargetKey(kind, targetId)
  if (!optimisticReactions[tk]) optimisticReactions[tk] = {}
  const seq = nextSeq++
  optimisticReactions[tk][key] = { uid, present, seq, committed: false }
  return seq
}

function markOptimisticCommitted(
  kind: ReactionTargetKind,
  targetId: string,
  key: string,
  seq: number,
  uid: string,
  present: boolean,
) {
  const tk = reactionTargetKey(kind, targetId)
  const bucket = optimisticReactions[tk]
  if (!bucket || bucket[key]?.seq !== seq) return
  bucket[key] = { uid, present, seq, committed: true }
  // Safety expiry only if the host unmounts before the live snapshot arrives
  setTimeout(() => {
    const cur = optimisticReactions[tk]
    if (!cur || cur[key]?.seq !== seq || !cur[key]?.committed) return
    delete cur[key]
    if (!Object.keys(cur).length) delete optimisticReactions[tk]
  }, OPTIMISTIC_SAFETY_TTL_MS)
}

function rollbackOptimistic(kind: ReactionTargetKind, targetId: string, key: string, seq: number) {
  const tk = reactionTargetKey(kind, targetId)
  const bucket = optimisticReactions[tk]
  if (!bucket || bucket[key]?.seq !== seq) return
  delete bucket[key]
  if (!Object.keys(bucket).length) delete optimisticReactions[tk]
}

function targetRef(wid: string, kind: ReactionTargetKind, id: string) {
  if (kind === 'entity') return docRef(wid, 'entities', id)
  if (kind === 'post') return docRef(wid, 'posts', id)
  return docRef(wid, 'comments', id)
}

function nextUpdatedAt(prevRaw: unknown): number {
  const prev = typeof prevRaw === 'number' && Number.isFinite(prevRaw) ? prevRaw : 0
  return Math.max(now(), prev + 1)
}

/**
 * Toggles the current member's reaction `key` on an entity, post, or comment with instant optimistic UI.
 * Returns `{ action, nextMap, reactedAt, updatedAt }` with the exact state committed in Firestore.
 */
export async function toggleReaction(
  wid: string,
  kind: ReactionTargetKind,
  targetId: string,
  key: string,
  uid: string,
  currentReactions?: ReactionsMap | null,
): Promise<ReactionCommitResult | null> {
  if (!parseEmojiKey(key)) throw new Error('Некорректный эмодзи')
  if (!uid) throw new Error('Нужно войти в аккаунт')

  const lock = opKey(kind, targetId, key)
  if (inflightOps.has(lock)) return null
  inflightOps.add(lock)

  // Instant optimistic feedback before Firestore round-trip
  let seq = 0
  if (currentReactions !== undefined) {
    const merged = applyOptimisticReactions(kind, targetId, currentReactions ?? {})
    const plan = computeReactionToggle(merged, key, uid)
    seq = setOptimistic(kind, targetId, key, uid, plan.action === 'add')
  }

  const ref = targetRef(wid, kind, targetId)
  try {
    const result = await runTransaction(db, async (tx): Promise<ReactionCommitResult> => {
      const snap = await tx.get(ref)
      if (!snap.exists()) throw new Error('Запись не найдена')
      const data = snap.data() as { reactions?: ReactionsMap; likes?: string[]; updatedAt?: number }
      const rawReactions = (data.reactions ?? {}) as ReactionsMap

      if (kind === 'comment' && key === LEGACY_HEART_KEY) {
        const legacyLikes = Array.isArray(data.likes) ? data.likes : []
        const hasLegacy = legacyLikes.includes(uid)
        const inMap = Array.isArray(rawReactions[key]) && rawReactions[key].includes(uid)
        if (hasLegacy && !inMap) {
          tx.update(ref, { likes: arrayRemove(uid) })
          const nextMap = mergeCommentReactions(rawReactions, legacyLikes.filter((u) => u !== uid))
          return { action: 'remove', nextMap }
        }
        if (hasLegacy && inMap) {
          const plan = computeReactionToggle(rawReactions, key, uid)
          tx.update(ref, {
            likes: arrayRemove(uid),
            [`reactions.${key}`]: plan.nextUids.length ? plan.nextUids : deleteField(),
            lastReactionKey: key,
          })
          const nextMap = mergeCommentReactions(plan.nextMap, legacyLikes.filter((u) => u !== uid))
          return { action: 'remove', nextMap }
        }
        const merged = mergeCommentReactions(rawReactions, legacyLikes)
        const plan = computeReactionToggle(merged, key, uid)
        const nextUidsInMap = plan.action === 'add'
          ? [...new Set([...(rawReactions[key] ?? []), uid])]
          : (rawReactions[key] ?? []).filter((u) => u !== uid)
        tx.update(ref, {
          [`reactions.${key}`]: nextUidsInMap.length ? nextUidsInMap : deleteField(),
          lastReactionKey: key,
        })
        return { action: plan.action, nextMap: plan.nextMap }
      }

      const plan = computeReactionToggle(rawReactions, key, uid)
      const patch: Record<string, any> = {
        [`reactions.${key}`]: plan.nextUids.length ? plan.nextUids : deleteField(),
        lastReactionKey: key,
      }
      let reactedAt: number | undefined
      let updatedAt: number | undefined
      if (kind === 'entity') {
        const t = nextUpdatedAt(data.updatedAt)
        patch.reactedAt = t
        patch.updatedAt = t
        reactedAt = t
        updatedAt = t
      }
      tx.update(ref, patch)
      return { action: plan.action, nextMap: plan.nextMap, reactedAt, updatedAt }
    })

    if (seq) markOptimisticCommitted(kind, targetId, key, seq, uid, result.action === 'add')
    return result
  } catch (err) {
    if (seq) rollbackOptimistic(kind, targetId, key, seq)
    throw err
  } finally {
    inflightOps.delete(lock)
  }
}

/** Master moderation: removes an entire emoji reaction (all users) from a target. */
export async function clearReactionEmoji(
  wid: string,
  kind: ReactionTargetKind,
  targetId: string,
  key: string,
): Promise<{ nextMap: ReactionsMap; reactedAt?: number; updatedAt?: number } | null> {
  if (!parseEmojiKey(key)) return null
  const lock = opKey(kind, targetId, key)
  if (inflightOps.has(lock)) return null
  inflightOps.add(lock)
  const seq = setOptimistic(kind, targetId, key, '*', false)
  const ref = targetRef(wid, kind, targetId)
  try {
    const result = await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref)
      if (!snap.exists()) return { nextMap: {} as ReactionsMap }
      const data = snap.data() as { reactions?: ReactionsMap; likes?: string[]; updatedAt?: number }
      const nextMap: ReactionsMap = {}
      for (const [k, arr] of Object.entries(data.reactions ?? {})) {
        if (k !== key && Array.isArray(arr) && arr.length) nextMap[k] = [...arr]
      }
      const patch: Record<string, any> = {
        [`reactions.${key}`]: deleteField(),
        lastReactionKey: key,
      }
      if (kind === 'comment' && key === LEGACY_HEART_KEY) patch.likes = []
      let reactedAt: number | undefined
      let updatedAt: number | undefined
      if (kind === 'entity') {
        const t = nextUpdatedAt(data.updatedAt)
        patch.reactedAt = t
        patch.updatedAt = t
        reactedAt = t
        updatedAt = t
      }
      tx.update(ref, patch)
      return { nextMap, reactedAt, updatedAt }
    })
    markOptimisticCommitted(kind, targetId, key, seq, '*', false)
    return result
  } catch (err) {
    rollbackOptimistic(kind, targetId, key, seq)
    throw err
  } finally {
    inflightOps.delete(lock)
  }
}

/** Master moderation: removes one specific member's reaction on `key`. */
export async function removeUserReaction(
  wid: string,
  kind: ReactionTargetKind,
  targetId: string,
  key: string,
  targetUid: string,
): Promise<{ nextMap: ReactionsMap; reactedAt?: number; updatedAt?: number } | null> {
  if (!parseEmojiKey(key) || !targetUid) return null
  const lock = opKey(kind, targetId, `${key}:${targetUid}`)
  if (inflightOps.has(lock)) return null
  inflightOps.add(lock)
  const seq = setOptimistic(kind, targetId, key, targetUid, false)
  const ref = targetRef(wid, kind, targetId)
  try {
    const result = await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref)
      if (!snap.exists()) return { nextMap: {} as ReactionsMap }
      const data = snap.data() as { reactions?: ReactionsMap; likes?: string[]; updatedAt?: number }
      const rawReactions = (data.reactions ?? {}) as ReactionsMap
      const nextList = (rawReactions[key] ?? []).filter((u) => u !== targetUid)
      const nextMap: ReactionsMap = {}
      for (const [k, arr] of Object.entries(rawReactions)) {
        if (k === key) {
          if (nextList.length) nextMap[k] = nextList
        } else if (Array.isArray(arr) && arr.length) {
          nextMap[k] = [...arr]
        }
      }
      const patch: Record<string, any> = {
        [`reactions.${key}`]: nextList.length ? nextList : deleteField(),
        lastReactionKey: key,
      }
      if (kind === 'comment' && key === LEGACY_HEART_KEY && Array.isArray(data.likes) && data.likes.includes(targetUid)) {
        patch.likes = arrayRemove(targetUid)
      }
      let reactedAt: number | undefined
      let updatedAt: number | undefined
      if (kind === 'entity') {
        const t = nextUpdatedAt(data.updatedAt)
        patch.reactedAt = t
        patch.updatedAt = t
        reactedAt = t
        updatedAt = t
      }
      tx.update(ref, patch)
      return { nextMap, reactedAt, updatedAt }
    })
    markOptimisticCommitted(kind, targetId, key, seq, targetUid, false)
    return result
  } catch (err) {
    rollbackOptimistic(kind, targetId, key, seq)
    throw err
  } finally {
    inflightOps.delete(lock)
  }
}

/** Master moderation: removes ALL reactions from a target. */
export async function clearAllReactions(
  wid: string,
  kind: ReactionTargetKind,
  targetId: string,
): Promise<void> {
  const ref = targetRef(wid, kind, targetId)
  const patch: Record<string, any> = {
    reactions: deleteField(),
    lastReactionKey: deleteField(),
  }
  if (kind === 'comment') patch.likes = []
  if (kind === 'entity') {
    const t = now()
    patch.reactedAt = t
    patch.updatedAt = t
  }
  await updateDoc(ref, patch)
}
