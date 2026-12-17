// Service-wide news (serviceNews) and admin-only Telegram config (serviceSecrets/telegram).
import { collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, where } from 'firebase/firestore'
import { db } from '@/firebase'
import { deleteServiceImage, imageIdsInHtml, isServiceImageId } from './images'
import { clean, excerptOf, now, randomId } from './util'
import type { NewsPost, TelegramNewsConfig } from '@/model/types'

const newsColl = () => collection(db, 'serviceNews')
const newsRef = (id: string) => doc(db, 'serviceNews', id)
const tgRef = () => doc(db, 'serviceSecrets', 'telegram')

function normalizeNews(id: string, raw: any): NewsPost {
  const d = raw && typeof raw === 'object' ? raw : {}
  return {
    id,
    title: typeof d.title === 'string' ? d.title : '',
    summary: typeof d.summary === 'string' ? d.summary : '',
    html: typeof d.html === 'string' ? d.html : '',
    coverImageId: typeof d.coverImageId === 'string' && d.coverImageId ? d.coverImageId : null,
    coverCrop: d.coverCrop && typeof d.coverCrop === 'object' ? d.coverCrop : null,
    versions: Array.isArray(d.versions) ? d.versions.filter((x: unknown): x is string => typeof x === 'string') : [],
    published: Boolean(d.published),
    pinned: Boolean(d.pinned),
    publishedAt: typeof d.publishedAt === 'number' ? d.publishedAt : (typeof d.createdAt === 'number' ? d.createdAt : 0),
    createdAt: typeof d.createdAt === 'number' ? d.createdAt : 0,
    updatedAt: typeof d.updatedAt === 'number' ? d.updatedAt : 0,
    createdBy: typeof d.createdBy === 'string' ? d.createdBy : '',
    authorName: typeof d.authorName === 'string' ? d.authorName : 'Администратор',
    telegramSentAt: typeof d.telegramSentAt === 'number' ? d.telegramSentAt : null,
    telegramMessageId: typeof d.telegramMessageId === 'number' ? d.telegramMessageId : null,
  }
}

const sortNews = (list: NewsPost[]) =>
  list.sort((a, b) => Number(b.pinned) - Number(a.pinned) || (b.publishedAt || b.createdAt) - (a.publishedAt || a.createdAt))

export function newsUrl(id: string): string {
  return `${location.origin}${location.pathname}#/news/${id}`
}

/** Public published news for the Home page (works for both guests and signed-in users). */
export async function listPublishedNews(): Promise<NewsPost[]> {
  const snap = await getDocs(query(newsColl(), where('published', '==', true)))
  return sortNews(snap.docs.map((d) => normalizeNews(d.id, d.data())))
}

/** Admin listing of every news post (published + drafts). */
export async function listAllNews(): Promise<NewsPost[]> {
  const snap = await getDocs(newsColl())
  return sortNews(snap.docs.map((d) => normalizeNews(d.id, d.data())))
}

export async function getNewsPost(id: string): Promise<NewsPost | null> {
  const snap = await getDoc(newsRef(id))
  return snap.exists() ? normalizeNews(snap.id, snap.data()) : null
}

function referencedServiceImages(post: Pick<NewsPost, 'coverImageId' | 'html'>): Set<string> {
  const set = new Set<string>()
  if (isServiceImageId(post.coverImageId)) set.add(post.coverImageId)
  for (const id of imageIdsInHtml(post.html)) {
    if (isServiceImageId(id)) set.add(id)
  }
  return set
}

/** Deletes serviceImages that are no longer referenced by ANY news post (keeps Firebase storage clean). */
async function cleanupUnusedServiceImages(candidates: string[], excludePostId?: string): Promise<void> {
  const unique = [...new Set(candidates.filter(isServiceImageId))]
  if (!unique.length) return
  const all = await listAllNews().catch(() => null)
  if (!all) return
  const stillUsed = new Set<string>()
  for (const p of all) {
    if (excludePostId && p.id === excludePostId) continue
    for (const id of referencedServiceImages(p)) stillUsed.add(id)
  }
  const orphans = unique.filter((id) => !stillUsed.has(id))
  await Promise.all(orphans.map((id) => deleteServiceImage(id).catch(() => {})))
}

export async function saveNewsPost(
  data: Omit<NewsPost, 'id' | 'createdAt' | 'updatedAt'> & { createdAt?: number },
  existing?: NewsPost | null,
): Promise<NewsPost> {
  const id = existing?.id ?? randomId(16)
  const t = now()
  const summary = data.summary.trim() || excerptOf(data.html, 260)
  const wasPublished = existing?.published ?? false
  const publishedAt = data.published
    ? (wasPublished && existing?.publishedAt ? existing.publishedAt : (data.publishedAt || t))
    : (existing?.publishedAt ?? 0)

  const record: NewsPost = clean({
    id,
    title: data.title.trim(),
    summary,
    html: data.html,
    coverImageId: data.coverImageId ?? null,
    coverCrop: data.coverCrop ?? null,
    versions: data.versions ?? [],
    published: Boolean(data.published),
    pinned: Boolean(data.pinned),
    publishedAt,
    createdAt: existing?.createdAt || data.createdAt || t,
    updatedAt: t,
    createdBy: existing?.createdBy || data.createdBy,
    authorName: existing?.authorName || data.authorName || 'Администратор',
    telegramSentAt: data.telegramSentAt ?? existing?.telegramSentAt ?? null,
    telegramMessageId: data.telegramMessageId ?? existing?.telegramMessageId ?? null,
  })

  await setDoc(newsRef(id), record)

  // Clean up any cover/inline service images removed during editing
  if (existing) {
    const prevImgs = referencedServiceImages(existing)
    const nextImgs = referencedServiceImages(record)
    const removed = [...prevImgs].filter((x) => !nextImgs.has(x))
    if (removed.length) void cleanupUnusedServiceImages(removed)
  }

  return record
}

export async function deleteNewsPost(post: NewsPost): Promise<void> {
  const imgs = [...referencedServiceImages(post)]
  await deleteDoc(newsRef(post.id))
  if (imgs.length) void cleanupUnusedServiceImages(imgs, post.id)
}

// ---------- admin-only Telegram settings ----------

export const DEFAULT_TELEGRAM_CONFIG: TelegramNewsConfig = {
  botToken: '',
  chatId: '',
  topicId: null,
  topicLabel: '',
  enabledByDefault: true,
  includeSiteLink: true,
}

export async function readTelegramConfig(): Promise<TelegramNewsConfig> {
  const snap = await getDoc(tgRef()).catch(() => null)
  if (!snap?.exists()) return { ...DEFAULT_TELEGRAM_CONFIG }
  const d = snap.data() as Partial<TelegramNewsConfig>
  return {
    ...DEFAULT_TELEGRAM_CONFIG,
    ...d,
    topicId: typeof d.topicId === 'number' && Number.isInteger(d.topicId) && d.topicId > 0 ? d.topicId : null,
  }
}

export async function saveTelegramConfig(cfg: TelegramNewsConfig): Promise<void> {
  await setDoc(tgRef(), clean({
    botToken: cfg.botToken.trim(),
    chatId: cfg.chatId.trim(),
    topicId: typeof cfg.topicId === 'number' && Number.isInteger(cfg.topicId) && cfg.topicId > 0 ? cfg.topicId : null,
    topicLabel: (cfg.topicLabel ?? '').trim().slice(0, 80),
    enabledByDefault: Boolean(cfg.enabledByDefault),
    includeSiteLink: cfg.includeSiteLink !== false,
  }))
}
