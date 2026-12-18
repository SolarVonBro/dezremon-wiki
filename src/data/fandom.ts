// Fandom Wiki live importer into the current Dezremon Wiki world.
// Pure conversion lives in src/data/fandom/convert.ts; HTTP client lives in src/data/fandom/api.ts.
// This module coordinates fetching full article HTML, downloading/uploading deduplicated images,
// and writing entities, bodies, relations and org memberships in safe Firestore batches.
import { getDoc, getDocs } from 'firebase/firestore'
import { coll, docRef, type Access } from '@/data/access'
import { uploadImage } from '@/data/images'
import { mentionIds, stripSecrets } from '@/data/html'
import { clean, escapeHtml, excerptOf, htmlToText, randomId } from '@/data/util'
import { BatchWriter, approxDocSize } from '@/data/backup/writer'
import { firestoreErrorText, mapPool, type ProgressFn } from '@/data/backup/format'
import { stripImages } from '@/data/kanka/convert'
import type { Role, Secrets, Visibility } from '@/model/types'
import { downloadFandomImageBlob, fetchParsedPages } from './fandom/api'
import {
  estimateFandomPlanWrites, planFandomImport,
  type FandomDedupeMode, type FandomExistingEntity, type FandomExistingImage,
  type FandomExistingOrgMember, type FandomExistingRelation, type FandomImageMode,
  type FandomMappingConfig, type FandomPageStub, type FandomSiteInfo,
} from './fandom/convert'

export interface FandomImportTarget {
  wid: string
  uid: string
  role?: Role | null
  existingEntities?: FandomExistingEntity[]
  existingRelations?: FandomExistingRelation[]
  existingImages?: FandomExistingImage[]
}

export interface FandomImportOptions {
  site: FandomSiteInfo
  mapping: FandomMappingConfig
  visibility: Visibility
  dedupeMode: FandomDedupeMode
  imageMode: FandomImageMode
  maxImagesPerPage: number
  parseInfoboxes: boolean
  importCategoriesAsTags: boolean
  commonTagName: string
  addSourceLink: boolean
  keepUnresolvedLinks: boolean
  stripMetaSections: boolean
  skipMetaInfoboxRows: boolean
}

export interface FandomImportReport {
  ok: boolean
  aborted?: boolean
  error?: string
  siteName: string
  created: number
  updated: number
  skippedExisting: number
  skippedByType: number
  byType: Record<string, number>
  tagsCreated: number
  tagsReused: number
  relations: number
  orgMembers: number
  mentions: { converted: number; unresolved: number }
  images: { uploaded: number; reused: number; failed: number }
  writes: number
  estimatedWrites: number
  warnings: string[]
}

const MAX_DOC = 1_000_000

/** Firestore rejects documents over 1 MiB: fall back to plain text, then truncate safely. */
function fitHtml(html: string, warn: (m: string) => void, what: string): string {
  if (approxDocSize(html) < MAX_DOC) return html
  const text = htmlToText(html)
  warn(`Текст «${what}» больше 1 МиБ — сохранён без форматирования`)
  const paras = text.split(/(?<=[.!?])\s+(?=[A-ZА-ЯЁ])/).map((p) => `<p>${escapeHtml(p)}</p>`).join('')
  return approxDocSize(paras) < MAX_DOC ? paras : `<p>${escapeHtml(text.slice(0, 300_000))}…</p>`
}

function isAbort(e: unknown, signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted || (e as any)?.name === 'AbortError')
}

/**
 * Executes a full Fandom Wiki import for the selected `stubs` into `target.wid`.
 * Safe to cancel or re-run: in 'skip' or 'update' mode, previously imported articles and images are reused.
 */
export async function importFandom(
  stubs: FandomPageStub[],
  target: FandomImportTarget,
  options: FandomImportOptions,
  onProgress: ProgressFn = () => {},
  signal?: AbortSignal,
): Promise<FandomImportReport> {
  const log = (phase: string, done: number, total: number, message?: string, level: 'info' | 'warn' | 'error' = 'info') =>
    onProgress({ phase, done, total, message, level })

  const report: FandomImportReport = {
    ok: true,
    siteName: options.site.siteName,
    created: 0,
    updated: 0,
    skippedExisting: 0,
    skippedByType: 0,
    byType: {},
    tagsCreated: 0,
    tagsReused: 0,
    relations: 0,
    orgMembers: 0,
    mentions: { converted: 0, unresolved: 0 },
    images: { uploaded: 0, reused: 0, failed: 0 },
    writes: 0,
    estimatedWrites: 0,
    warnings: [],
  }
  const warn = (m: string) => {
    if (report.warnings.length < 400) report.warnings.push(m)
    log('Предупреждение', 0, 0, m, 'warn')
  }

  if (!stubs.length) {
    report.ok = false
    report.error = 'Не выбрано ни одной статьи для импорта.'
    return report
  }

  const access: Access = { wid: target.wid, uid: target.uid, role: target.role ?? 'master' }
  let imageWrites = 0
  let phase = 'Запись'
  const writer = new BatchWriter({
    onCommit: (n) => log(phase, Math.min(imageWrites + n, Math.max(1, report.estimatedWrites)), Math.max(1, report.estimatedWrites)),
  })

  try {
    // 1. Read existing org memberships once when deduplicating into a populated world
    let existingOrgMembers: FandomExistingOrgMember[] = []
    if ((target.existingEntities?.length ?? 0) > 0 && options.parseInfoboxes) {
      log('Подготовка', 0, 1, 'Проверяю существующие составы организаций…')
      const snap = await getDocs(coll(target.wid, 'orgMembers')).catch(() => null)
      if (snap) {
        existingOrgMembers = snap.docs.map((d) => {
          const x = d.data()
          return {
            id: d.id,
            organisationId: String(x.organisationId ?? ''),
            characterId: String(x.characterId ?? ''),
            role: String(x.role ?? ''),
          }
        })
      }
    }

    // 2. Download parsed HTML of all selected Fandom articles
    log('Загрузка статей с Fandom', 0, stubs.length, `0 / ${stubs.length}`)
    const { pages, errors } = await fetchParsedPages(options.site, stubs, { concurrency: 4 }, onProgress, signal)
    for (const err of errors) {
      warn(`Статья «${err.title}» не загружена с Fandom: ${err.error}`)
    }
    if (!pages.size) {
      throw new Error('Не удалось загрузить ни одной статьи с Fandom Wiki.')
    }

    // 3. Two-pass conversion (infoboxes, @mentions, tags, relations, orgMembers, deduplicated image queue)
    log('Анализ и сборка данных', 0, 1, `Разбор ${pages.size} статей…`)
    const plan = planFandomImport(stubs, pages, {
      uid: target.uid,
      now: Date.now(),
      site: options.site,
      mapping: options.mapping,
      visibility: options.visibility,
      dedupeMode: options.dedupeMode,
      imageMode: options.imageMode,
      maxImagesPerPage: options.maxImagesPerPage,
      parseInfoboxes: options.parseInfoboxes,
      importCategoriesAsTags: options.importCategoriesAsTags,
      commonTagName: options.commonTagName,
      addSourceLink: options.addSourceLink,
      keepUnresolvedLinks: options.keepUnresolvedLinks,
      stripMetaSections: options.stripMetaSections,
      skipMetaInfoboxRows: options.skipMetaInfoboxRows,
      existingEntities: target.existingEntities,
      existingRelations: target.existingRelations,
      existingOrgMembers,
      existingImages: target.existingImages,
      idGen: () => randomId(),
    })

    const est = estimateFandomPlanWrites(plan)
    report.estimatedWrites = est
    report.created = plan.report.created
    report.updated = plan.report.updated
    report.skippedExisting = plan.report.skippedExisting
    report.skippedByType = plan.report.skippedByType
    report.byType = { ...plan.report.byType }
    report.tagsCreated = plan.report.tagsCreated
    report.tagsReused = plan.report.tagsReused
    report.relations = plan.report.relations
    report.orgMembers = plan.report.orgMembers
    report.mentions = { ...plan.report.mentions }
    report.images.reused = plan.report.images.reused
    for (const w of plan.report.warnings) warn(w)

    log(
      'Анализ и сборка данных',
      1,
      1,
      `Статей к записи: ${plan.entities.length}, связей: ${plan.relations.length}, участников орг.: ${plan.orgMembers.length}, изображений к загрузке: ${plan.images.length} (переиспользовано: ${plan.report.images.reused}), записей Firestore: ~${est}`,
    )

    if (!plan.entities.length && !plan.relations.length && !plan.orgMembers.length) {
      log('Готово', 1, 1, 'Все выбранные статьи уже есть в мире — новых записей не требуется.')
      return report
    }

    // 4. Download & upload images to the world gallery (with automatic WebP compression via uploadImage)
    const failedImgIds = new Set<string>()
    if (plan.images.length) {
      let doneImgs = 0
      log('Изображения', 0, plan.images.length, `0 / ${plan.images.length}`)
      await mapPool(plan.images, 3, async (img) => {
        if (signal?.aborted) throw new DOMException('Операция отменена', 'AbortError')
        try {
          const blob = await downloadFandomImageBlob(img.url, img.fallbackUrl, signal)
          const meta = await uploadImage(access, blob, {
            id: img.id,
            name: img.name,
            folder: img.folder,
            visibility: img.visibility,
          })
          imageWrites += 1 + meta.chunkCount
          report.images.uploaded++
        } catch (e: any) {
          if (isAbort(e, signal)) throw e
          const code = String(e?.code ?? '')
          if (code === 'resource-exhausted' || code === 'permission-denied' || code === 'unauthenticated') throw e
          failedImgIds.add(img.id)
          report.images.failed++
          warn(`Изображение «${img.name}» не загружено: ${firestoreErrorText(e)}`)
        }
        doneImgs++
        log('Изображения', doneImgs, plan.images.length, img.name)
      })
    }
    report.writes = imageWrites

    // Strip references to any failed images so no broken thumbnails remain
    if (failedImgIds.size) {
      for (const w of plan.entities) {
        if (w.entity.imageId && failedImgIds.has(w.entity.imageId)) w.entity.imageId = null
        if (w.bodyHtml) w.bodyHtml = stripImages(w.bodyHtml, failedImgIds)
      }
    }

    // 5. Write entities & bodies in Firestore batches
    phase = 'Запись статей'
    for (const w of plan.entities) {
      if (signal?.aborted) throw new DOMException('Операция отменена', 'AbortError')
      const e = w.entity
      const html = fitHtml(w.bodyHtml, warn, e.name)
      const readable = stripSecrets(html)
      const needBody = !!readable || (w.isUpdate && e.bodyRev > 0)
      const t = Date.now()
      const nextRev = needBody ? (w.isUpdate ? (e.bodyRev || 0) + 1 : 1) : 0

      e.excerpt = excerptOf(readable)
      e.mentions = mentionIds(readable)
      e.bodyRev = nextRev
      e.updatedAt = t

      await writer.set(docRef(target.wid, 'entities', e.id), clean(e))
      if (needBody) {
        await writer.set(docRef(target.wid, 'bodies', e.id), {
          html: readable,
          rev: nextRev,
          visibility: e.visibility,
          allowedUids: e.allowedUids,
          createdBy: e.createdBy,
          updatedAt: t,
          updatedBy: target.uid,
        })
      }
      // On update of an article that already has a master secrets doc, keep GM notes & private attrs intact
      // and update secrets.html only if there are no custom secret blocks to clobber.
      if (w.isUpdate && e.hasSecrets && needBody) {
        const secSnap = await getDoc(docRef(target.wid, 'secrets', e.id)).catch(() => null)
        if (secSnap?.exists()) {
          const sec = secSnap.data() as Secrets
          if (!sec.html || !sec.html.includes('data-secret')) {
            await writer.set(docRef(target.wid, 'secrets', e.id), {
              ...sec,
              html: readable,
              rev: nextRev,
              updatedAt: t,
              updatedBy: target.uid,
            })
          } else {
            warn(`Статья «${e.name}» содержит секретные блоки мастера — её мастерская версия в secrets не перезаписана`)
          }
        }
      }
    }

    // 6. Write relations & org memberships
    if (plan.relations.length) {
      phase = 'Запись связей'
      for (const r of plan.relations) {
        if (signal?.aborted) throw new DOMException('Операция отменена', 'AbortError')
        await writer.set(docRef(target.wid, 'relations', r.id), clean({ ...r, updatedAt: Date.now() }))
      }
    }
    if (plan.orgMembers.length) {
      phase = 'Запись участников организаций'
      for (const m of plan.orgMembers) {
        if (signal?.aborted) throw new DOMException('Операция отменена', 'AbortError')
        await writer.set(docRef(target.wid, 'orgMembers', m.id), clean({ ...m, updatedAt: Date.now() }))
      }
    }

    await writer.flush()
    report.writes = imageWrites + writer.writes
  } catch (e: any) {
    if (isAbort(e, signal)) {
      report.ok = false
      report.aborted = true
      report.error = 'Импорт остановлен пользователем.'
      report.writes = imageWrites + writer.writes
      if (report.writes > 0) {
        report.warnings.push('Часть данных уже записана. Чтобы продолжить с места остановки без дубликатов, запустите импорт снова в режиме «Пропускать существующие».')
      }
    } else {
      console.error(e)
      report.ok = false
      report.error = firestoreErrorText(e)
      report.writes = imageWrites + writer.writes
      if (report.writes > 0) {
        report.warnings.push('Импорт прерван — часть данных уже записана. Повторный запуск в режиме «Пропускать существующие» догрузит оставшееся без дубликатов.')
      }
    }
  }

  log(
    report.ok ? 'Готово' : report.aborted ? 'Остановлено' : 'Ошибка',
    1,
    1,
    report.error ?? `Создано: ${report.created}, обновлено: ${report.updated}, связей: ${report.relations}`,
    report.ok ? 'info' : report.aborted ? 'warn' : 'error',
  )
  return report
}
