// Atomic Firestore mutations for Discord-style emoji reactions on entities, posts, and comments,
// plus a lightweight shared optimistic overlay so clicks in HoverReactBar or ReactionBar respond in 0 ms.
import { reactive } from 'vue'
import { arrayRemove, deleteField, runTransaction, updateDoc } from 'firebase/firestore'
import { db } from '@/firebase'
import { docRef } from './access'
import { computeReactionToggle, LEGACY_HEART_KEY, mergeCommentReactions, parseEmojiKey } from './emojiPure'
import { now } from './util'
import type { ReactionsMap } from '@/model/types'

export type ReactionTargetKind = 'entity' | 'post' | 'comment'

/** Shared optimistic overlay: `${kind}:${targetId}` -> `{ [emojiKey]: { uid, present } }`. */
export const optimisticReactions = reactive<Record<string, Record<string, { uid: string; present: boolean }>>>({})

export function reactionTargetKey(kind: ReactionTargetKind, id: string): string {
  return `${kind}:${id}`
}

/** Merges server `reactions` with any in-flight local optimistic toggles for instant 0 ms UI feedback. */
export function applyOptimisticReactions(
  kind: ReactionTargetKind,
  targetId: string,
  base: ReactionsMap,
): ReactionsMap {
  const overlay = optimisticReactions[reactionTargetKey(kind, targetId)]
  if (!overlay) return base
  const keys = Object.keys(overlay)
  if (!keys.length) return base
  const out: ReactionsMap = {}
  for (const [k, list] of Object.entries(base)) out[k] = [...list]
  for (const k of keys) {
    const { uid, present } = overlay[k]
    const cur = out[k] ?? []
    if (present) {
      if (!cur.includes(uid)) out[k] = [...cur, uid]
    } else {
      const next = cur.filter((u) => u !== uid)
      if (next.length) out[k] = next
      else delete out[k]
    }
  }
  return out
}

function setOptimistic(kind: ReactionTargetKind, targetId: string, key: string, uid: string, present: boolean) {
  const tk = reactionTargetKey(kind, targetId)
  if (!optimisticReactions[tk]) optimisticReactions[tk] = {}
  optimisticReactions[tk][key] = { uid, present }
}

function clearOptimistic(kind: ReactionTargetKind, targetId: string, key: string) {
  const tk = reactionTargetKey(kind, targetId)
  const bucket = optimisticReactions[tk]
  if (!bucket) return
  delete bucket[key]
  if (!Object.keys(bucket).length) delete optimisticReactions[tk]
}

function targetRef(wid: string, kind: ReactionTargetKind, id: string) {
  if (kind === 'entity') return docRef(wid, 'entities', id)
  if (kind === 'post') return docRef(wid, 'posts', id)
  return docRef(wid, 'comments', id)
}

/**
 * Toggles the current member's reaction `key` on an entity, post, or comment with instant optimistic UI.
 * Returns `'add'` or `'remove'`.
 */
export async function toggleReaction(
  wid: string,
  kind: ReactionTargetKind,
  targetId: string,
  key: string,
  uid: string,
  currentReactions?: ReactionsMap | null,
): Promise<'add' | 'remove'> {
  if (!parseEmojiKey(key)) throw new Error('Некорректный эмодзи')
  if (!uid) throw new Error('Нужно войти в аккаунт')

  // Instant optimistic feedback before Firestore round-trip
  if (currentReactions !== undefined) {
    const merged = applyOptimisticReactions(kind, targetId, currentReactions ?? {})
    const plan = computeReactionToggle(merged, key, uid)
    setOptimistic(kind, targetId, key, uid, plan.action === 'add')
  }

  const ref = targetRef(wid, kind, targetId)
  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref)
      if (!snap.exists()) throw new Error('Запись не найдена')
      const data = snap.data() as { reactions?: ReactionsMap; likes?: string[] }
      const rawReactions = (data.reactions ?? {}) as ReactionsMap

      if (kind === 'comment' && key === LEGACY_HEART_KEY) {
        const legacyLikes = Array.isArray(data.likes) ? data.likes : []
        const hasLegacy = legacyLikes.includes(uid)
        const inMap = Array.isArray(rawReactions[key]) && rawReactions[key].includes(uid)
        if (hasLegacy && !inMap) {
          tx.update(ref, { likes: arrayRemove(uid) })
          return 'remove'
        }
        if (hasLegacy && inMap) {
          const plan = computeReactionToggle(rawReactions, key, uid)
          tx.update(ref, {
            likes: arrayRemove(uid),
            [`reactions.${key}`]: plan.nextUids.length ? plan.nextUids : deleteField(),
            lastReactionKey: key,
          })
          return 'remove'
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
        return plan.action
      }

      const plan = computeReactionToggle(rawReactions, key, uid)
      const patch: Record<string, any> = {
        [`reactions.${key}`]: plan.nextUids.length ? plan.nextUids : deleteField(),
        lastReactionKey: key,
      }
      if (kind === 'entity') {
        const t = now()
        patch.reactedAt = t
        patch.updatedAt = t
      }
      tx.update(ref, patch)
      return plan.action
    })
  } finally {
    // Give the live snapshot a micro-beat to deliver the committed state before dropping optimistic overlay
    setTimeout(() => clearOptimistic(kind, targetId, key), 120)
  }
}

/** Master moderation: removes an entire emoji reaction (all users) from a target. */
export async function clearReactionEmoji(
  wid: string,
  kind: ReactionTargetKind,
  targetId: string,
  key: string,
): Promise<void> {
  if (!parseEmojiKey(key)) return
  const ref = targetRef(wid, kind, targetId)
  const patch: Record<string, any> = {
    [`reactions.${key}`]: deleteField(),
    lastReactionKey: key,
  }
  if (kind === 'comment' && key === LEGACY_HEART_KEY) patch.likes = []
  if (kind === 'entity') {
    const t = now()
    patch.reactedAt = t
    patch.updatedAt = t
  }
  await updateDoc(ref, patch)
}

/** Master moderation: removes one specific member's reaction on `key`. */
export async function removeUserReaction(
  wid: string,
  kind: ReactionTargetKind,
  targetId: string,
  key: string,
  targetUid: string,
): Promise<void> {
  if (!parseEmojiKey(key) || !targetUid) return
  const ref = targetRef(wid, kind, targetId)
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists()) return
    const data = snap.data() as { reactions?: ReactionsMap; likes?: string[] }
    const rawReactions = (data.reactions ?? {}) as ReactionsMap
    const nextList = (rawReactions[key] ?? []).filter((u) => u !== targetUid)
    const patch: Record<string, any> = {
      [`reactions.${key}`]: nextList.length ? nextList : deleteField(),
      lastReactionKey: key,
    }
    if (kind === 'comment' && key === LEGACY_HEART_KEY && Array.isArray(data.likes) && data.likes.includes(targetUid)) {
      patch.likes = arrayRemove(targetUid)
    }
    if (kind === 'entity') {
      const t = now()
      patch.reactedAt = t
      patch.updatedAt = t
    }
    tx.update(ref, patch)
  })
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
