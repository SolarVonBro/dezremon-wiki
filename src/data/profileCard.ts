// The public card of an account (profiles/{uid}): name, photo and since — never the e-mail. Kept apart from the
// user's page loader so the session store can publish it without importing the world store.
import { doc, getDoc, setDoc } from 'firebase/firestore'
import { db } from '@/firebase'
import type { PublicProfile } from '@/model/types'

const KEY = 'dw.profile.'

/** Writes the public card when the name or photo changed since the last time (no read, at most one write). */
/** `photo`: the picture to publish (the user's own one, or the sign-in provider's photo when left out). */
export async function publishProfile(u: { uid: string; displayName: string | null; photoURL: string | null; metadata?: { creationTime?: string } }, photo?: string | null) {
  const p: PublicProfile = {
    uid: u.uid, displayName: (u.displayName || 'Без имени').slice(0, 100), photoURL: photo !== undefined ? photo : u.photoURL ?? null,
    since: Date.parse(u.metadata?.creationTime ?? '') || Date.now(), updatedAt: Date.now(),
  }
  const sig = `${p.displayName}|${(p.photoURL ?? '').length}:${(p.photoURL ?? '').slice(-40)}|${p.since}`
  try { if (localStorage.getItem(KEY + u.uid) === sig) return } catch { /* private mode: write anyway */ }
  await setDoc(doc(db, 'profiles', u.uid), p)
  try { localStorage.setItem(KEY + u.uid, sig) } catch { /* private mode */ }
}

const profileCache = new Map<string, PublicProfile | null>()

export async function readProfile(uid: string): Promise<PublicProfile | null> {
  if (profileCache.has(uid)) return profileCache.get(uid) ?? null
  const s = await getDoc(doc(db, 'profiles', uid)).catch(() => null)
  const p = s?.exists() ? (s.data() as PublicProfile) : null
  profileCache.set(uid, p)
  return p
}

/** Batch-reads public profile cards for catalog owners/GMs (deduplicated and memoized per session). */
export async function readProfiles(uids: string[]): Promise<Record<string, PublicProfile>> {
  const unique = [...new Set(uids.filter(Boolean))]
  const out: Record<string, PublicProfile> = {}
  await Promise.all(unique.map(async (u) => {
    const p = await readProfile(u)
    if (p) out[u] = p
  }))
  return out
}
