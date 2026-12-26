// Atomic Firestore mutations for Discord-style emoji reactions on entities, posts, and comments.
// Uses runTransaction so concurrent reactions from multiple users never clobber each other,
// and always sets `lastReactionKey` so Firestore security rules can verify single-key non-master updates.
import { arrayRemove, deleteField, runTransaction, updateDoc } from 'firebase/firestore'
import { db } from '@/firebase'
import { docRef } from './access'
import { computeReactionToggle, LEGACY_HEART_KEY, mergeCommentReactions, parseEmojiKey } from './emojiPure'
import { now } from './util'
import type { ReactionsMap } from '@/model/types'

export type ReactionTargetKind = 'entity' | 'post' | 'comment'

function targetRef(wid: string, kind: ReactionTargetKind, id: string) {
  if (kind === 'entity') return docRef(wid, 'entities', id)
  if (kind === 'post') return docRef(wid, 'posts', id)
  return docRef(wid, 'comments', id)
}

/**
 * Toggles the current member's reaction `key` on an entity, post, or comment.
 * Returns `'add'` or `'remove'`.
 */
export async function toggleReaction(
  wid: string,
  kind: ReactionTargetKind,
  targetId: string,
  key: string,
  uid: string,
): Promise<'add' | 'remove'> {
  if (!parseEmojiKey(key)) throw new Error('Некорректный эмодзи')
  if (!uid) throw new Error('Нужно войти в аккаунт')
  const ref = targetRef(wid, kind, targetId)

  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists()) throw new Error('Запись не найдена')
    const data = snap.data() as { reactions?: ReactionsMap; likes?: string[] }
    const rawReactions = (data.reactions ?? {}) as ReactionsMap

    // Comments carry legacy `likes[]` mapped to ❤️ (u_2764): un-reacting removes from both seamlessly.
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
      // Otherwise validate distinct count against merged view (so legacy ❤️ counts toward the 20 cap)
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
      // Entities sync via `updatedAt` delta: bump it alongside `reactedAt` so readers see updates
      // without mistaking a reaction for an article text edit.
      const t = now()
      patch.reactedAt = t
      patch.updatedAt = t
    }
    tx.update(ref, patch)
    return plan.action
  })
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
