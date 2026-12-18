// Optional export of one entity or the whole synced world into native Foundry VTT Journals & nested Folders.
// Never modifies unrelated existing Journals or Folders; respects Foundry's CONST.FOLDER_MAX_DEPTH.

import { MODULE_ID, getTypeDef, resolveEnabledTypes } from './constants.mjs'
import { isPlayerVisibleRow, renderEntityHtml } from './renderer.mjs'
import { ensureEntityImagesPublic, getRevealedIds } from './storage.mjs'

const FLAG_SCOPE = MODULE_ID

function maxFolderDepth() {
  return Number((typeof CONST !== 'undefined' ? CONST : globalThis.CONST)?.FOLDER_MAX_DEPTH) || 3
}

function findFolder(name, parentId, flagKey) {
  return game.folders.find((f) =>
    f.type === 'JournalEntry'
    && ((flagKey && f.getFlag(FLAG_SCOPE, 'folderKey') === flagKey)
      || (f.name === name && (f.folder?.id || null) === (parentId || null))),
  )
}

async function ensureJournalFolder({ name, parentId = null, color = null, sorting = 'a', flagKey = '' }) {
  const existing = findFolder(name, parentId, flagKey)
  if (existing) return existing
  const data = {
    name,
    type: 'JournalEntry',
    folder: parentId || null,
    sorting,
    flags: flagKey ? { [FLAG_SCOPE]: { folderKey: flagKey } } : {},
  }
  if (color) data.color = color
  return Folder.create(data)
}

function findExportedJournal(worldId, entityId) {
  return game.journal.find((j) =>
    j.getFlag(FLAG_SCOPE, 'worldId') === worldId
    && j.getFlag(FLAG_SCOPE, 'entityId') === entityId,
  )
}

/** Exports or updates a single entity as a clean native Foundry JournalEntry. */
export async function exportEntityToJournal(dataset, entityId, { folderId = null, includeSecrets = true } = {}) {
  if (!game.user?.isGM) throw new Error('Экспорт в журналы доступен только Мастеру.')
  const e = (dataset.entities || []).find((x) => x.id === entityId)
  if (!e) throw new Error('Сущность не найдена.')

  await ensureEntityImagesPublic(dataset, entityId)
  const stripInlineColors = game.settings.get(MODULE_ID, 'stripInlineColors') !== false
  const html = renderEntityHtml(dataset, entityId, {
    includeSecrets,
    stripInlineColors,
    forShare: false,
  })

  const revealed = new Set(getRevealedIds())
  const playerCanRead = isPlayerVisibleRow(e) || revealed.has(e.id)
  const defaultOwnership = playerCanRead
    ? (CONST.DOCUMENT_OWNERSHIP_LEVELS?.OBSERVER ?? 2)
    : (CONST.DOCUMENT_OWNERSHIP_LEVELS?.NONE ?? 0)

  const pages = []
  const portraitSrc = e.imageId ? dataset.imagePaths?.[e.imageId] : null
  if (portraitSrc) {
    pages.push({
      name: 'Изображение',
      type: 'image',
      src: portraitSrc,
      title: { show: false, level: 1 },
      image: { caption: e.kind ? `${e.name} — ${e.kind}` : e.name },
    })
  }
  pages.push({
    name: e.name,
    type: 'text',
    title: { show: false, level: 1 },
    text: { content: html, format: 1 },
  })

  const existing = findExportedJournal(dataset.world.id, e.id)
  if (existing) {
    await existing.update({
      name: e.name,
      folder: folderId ?? existing.folder?.id ?? null,
      ownership: { default: defaultOwnership },
      [`flags.${FLAG_SCOPE}.syncedAt`]: Date.now(),
    })
    // Replace managed pages cleanly
    const oldIds = existing.pages.map((p) => p.id)
    if (oldIds.length) await existing.deleteEmbeddedDocuments('JournalEntryPage', oldIds)
    await existing.createEmbeddedDocuments('JournalEntryPage', pages)
    return existing
  }

  return JournalEntry.create({
    name: e.name,
    folder: folderId || null,
    ownership: { default: defaultOwnership },
    pages,
    flags: {
      [FLAG_SCOPE]: {
        worldId: dataset.world.id,
        entityId: e.id,
        entityType: e.type,
        syncedAt: Date.now(),
      },
    },
  })
}

/**
 * Exports all enabled entities of the synced world into nested JournalEntry folders:
 *   <World Name> (depth 1) -> <Entity Type Plural> (depth 2) -> <Parent Entity Folder> (up to maxFolderDepth).
 */
export async function exportWorldToJournals(dataset, { onProgress = () => {}, includeSecrets = false } = {}) {
  if (!game.user?.isGM) throw new Error('Экспорт в журналы доступен только Мастеру.')
  const depthLimit = maxFolderDepth()
  const enabledTypes = resolveEnabledTypes(dataset.world)
  const enabledSet = new Set(enabledTypes.map((t) => t.key))
  const entities = (dataset.entities || []).filter((e) => enabledSet.has(e.type))
  if (!entities.length) throw new Error('Нет сущностей для экспорта.')

  const worldId = dataset.world.id
  const rootFolder = await ensureJournalFolder({
    name: dataset.world.name || 'Вики сеттинга',
    parentId: null,
    flagKey: `world:${worldId}`,
  })

  // Group entities by type
  const byType = new Map()
  for (const e of entities) {
    if (!byType.has(e.type)) byType.set(e.type, [])
    byType.get(e.type).push(e)
  }

  const byId = new Map(entities.map((e) => [e.id, e]))
  const hasChildren = new Set()
  for (const e of entities) {
    if (e.parentId && byId.has(e.parentId)) hasChildren.add(e.parentId)
  }

  const typeFolders = new Map()
  for (const t of enabledTypes) {
    if (!byType.has(t.key)) continue
    const f = await ensureJournalFolder({
      name: t.plural,
      parentId: rootFolder.id,
      color: t.color,
      flagKey: `type:${worldId}:${t.key}`,
    })
    typeFolders.set(t.key, f)
  }

  // Create sub-folders for parent entities (only up to Foundry's FOLDER_MAX_DEPTH)
  const entityFolderCache = new Map()
  async function folderForEntity(e) {
    const tFolder = typeFolders.get(e.type)
    if (!tFolder) return rootFolder.id
    if (depthLimit < 3) return tFolder.id

    // Build ancestor chain of same type
    const chain = []
    let cur = e
    const seen = new Set([e.id])
    while (cur.parentId && byId.has(cur.parentId) && !seen.has(cur.parentId)) {
      const p = byId.get(cur.parentId)
      if (p.type !== e.type) break
      seen.add(p.id)
      chain.unshift(p)
      cur = p
    }
    if (hasChildren.has(e.id)) chain.push(e)
    if (!chain.length) return tFolder.id

    // Depth 1 = world, depth 2 = type, depth 3..depthLimit = entity hierarchy
    const maxNested = Math.max(0, depthLimit - 2)
    let parentFolderId = tFolder.id
    for (let i = 0; i < Math.min(chain.length, maxNested); i++) {
      const node = chain[i]
      if (entityFolderCache.has(node.id)) {
        parentFolderId = entityFolderCache.get(node.id)
      } else {
        const sub = await ensureJournalFolder({
          name: node.name,
          parentId: parentFolderId,
          flagKey: `ent:${worldId}:${node.id}`,
        })
        entityFolderCache.set(node.id, sub.id)
        parentFolderId = sub.id
      }
    }
    return parentFolderId
  }

  let done = 0
  for (const e of entities) {
    const fId = await folderForEntity(e)
    await exportEntityToJournal(dataset, e.id, { folderId: fId, includeSecrets })
    done++
    onProgress(`Журналы: ${done} / ${entities.length} (${e.name})`, done, entities.length)
  }
  return { count: done, rootFolderName: rootFolder.name }
}
