// Campaign join applications: campaigns/{cid}/applications/{uid}.
// Signed-in users apply to listed games with open recruitment; GMs (or world masters) accept
// (adding the player to the campaign — and, when accepted by a world master, to the world too — in one batch)
// or reject (status → rejected).
import {
  arrayUnion, collection, collectionGroup, deleteDoc, doc, getDoc, getDocs, onSnapshot, query, setDoc, updateDoc, where, writeBatch, type Unsubscribe,
} from 'firebase/firestore'
import { db } from '@/firebase'
import { now } from './util'
import type { Campaign, CampaignApplication, CampaignParticipant, CampaignRole, Member } from '@/model/types'

export interface ApplicantUser {
  uid: string
  displayName: string | null
  email: string | null
  photoURL: string | null
}

const appRef = (cid: string, uid: string) => doc(db, 'campaigns', cid, 'applications', uid)

export async function sendCampaignApplication(
  campaign: Pick<Campaign, 'id' | 'name' | 'worldId' | 'worldName'>,
  user: ApplicantUser,
  message: string,
): Promise<CampaignApplication> {
  const t = now()
  const app: CampaignApplication = {
    uid: user.uid,
    displayName: user.displayName || user.email || 'Без имени',
    email: user.email ?? '',
    photoURL: user.photoURL ?? null,
    message: message.trim().slice(0, 1000),
    campaignName: campaign.name || 'Игра',
    worldId: campaign.worldId ?? null,
    worldName: campaign.worldName || '',
    status: 'pending',
    createdAt: t,
    updatedAt: t,
  }
  try {
    await setDoc(appRef(campaign.id, user.uid), app)
    return app
  } catch (e: any) {
    if (e?.code === 'permission-denied') {
      throw new Error('Не удалось отправить заявку: набор закрыт, вы уже участвуете или доступ к миру игры для вас закрыт')
    }
    throw e
  }
}

export const cancelCampaignApplication = (cid: string, uid: string) => deleteDoc(appRef(cid, uid))

/** All applications sent by the current user (Игры → Заявки & catalog status badges). */
export async function myCampaignApplications(uid: string): Promise<Array<CampaignApplication & { cid: string }>> {
  const s = await getDocs(query(collectionGroup(db, 'applications'), where('uid', '==', uid)))
  return s.docs
    .filter((d) => d.ref.parent.parent?.parent.id === 'campaigns')
    .map((d) => ({ ...(d.data() as CampaignApplication), cid: d.ref.parent.parent!.id }))
    .sort((a, b) => b.createdAt - a.createdAt)
}

/** Pending applications for one campaign (for GMs / world masters). */
export async function pendingCampaignApplications(cid: string): Promise<CampaignApplication[]> {
  const s = await getDocs(query(collection(db, 'campaigns', cid, 'applications'), where('status', '==', 'pending')))
  return s.docs.map((d) => d.data() as CampaignApplication).sort((a, b) => b.createdAt - a.createdAt)
}

/** Live list of applications for one campaign (CampaignMembersAdmin & WorldCampaignView). */
export function watchCampaignApplications(cid: string, cb: (rows: CampaignApplication[]) => void): Unsubscribe {
  return onSnapshot(
    collection(db, 'campaigns', cid, 'applications'),
    (s) => cb(s.docs.map((d) => d.data() as CampaignApplication).sort((a, b) => b.createdAt - a.createdAt)),
    () => cb([]),
  )
}

/**
 * Accepts an application: creates the participant doc, adds the user to campaign.memberUids (and gmUids if gm),
 * deletes the application, and — if the campaign has a world and the caller is a master of that world and the
 * applicant is not a member yet — also adds them to worlds/{wid}/members/{uid} in the exact same atomic batch.
 */
export async function acceptCampaignApplication(
  campaign: Pick<Campaign, 'id' | 'worldId'>,
  app: CampaignApplication,
  role: CampaignRole = 'player',
  approverUid?: string | null,
): Promise<{ worldAdded: boolean }> {
  const t = now()
  let worldAdded = false
  const b = writeBatch(db)

  if (campaign.worldId && approverUid) {
    const [callerMem, targetMem] = await Promise.all([
      getDoc(doc(db, 'worlds', campaign.worldId, 'members', approverUid)).catch(() => null),
      getDoc(doc(db, 'worlds', campaign.worldId, 'members', app.uid)).catch(() => null),
    ])
    const callerRole = callerMem?.exists() ? (callerMem.data() as Member).role : null
    const callerCanAddToWorld = callerRole === 'owner' || callerRole === 'master'
    if (callerCanAddToWorld && !targetMem?.exists()) {
      const worldRole = role === 'gm' && callerRole === 'owner' ? 'master' : 'player'
      const m: Member = {
        uid: app.uid,
        role: worldRole,
        displayName: app.displayName || 'Игрок',
        email: app.email ?? '',
        photoURL: app.photoURL ?? null,
        joinedAt: t,
        favorites: [],
        viaCampaignId: campaign.id,
      }
      b.set(doc(db, 'worlds', campaign.worldId, 'members', app.uid), m)
      worldAdded = true
    }
  }

  const part: CampaignParticipant = {
    uid: app.uid,
    role,
    displayName: app.displayName || 'Без имени',
    photoURL: app.photoURL ?? null,
    characterId: null,
    characterName: '',
    joinedAt: t,
  }
  b.set(doc(db, 'campaigns', campaign.id, 'participants', app.uid), part)
  b.update(doc(db, 'campaigns', campaign.id), {
    memberUids: arrayUnion(app.uid),
    ...(role === 'gm' ? { gmUids: arrayUnion(app.uid) } : {}),
    updatedAt: t,
  })
  b.delete(appRef(campaign.id, app.uid))
  await b.commit()
  return { worldAdded }
}

export async function rejectCampaignApplication(cid: string, uid: string, decidedBy: string) {
  await updateDoc(appRef(cid, uid), {
    status: 'rejected',
    decidedBy,
    decidedAt: now(),
    updatedAt: now(),
  })
}
