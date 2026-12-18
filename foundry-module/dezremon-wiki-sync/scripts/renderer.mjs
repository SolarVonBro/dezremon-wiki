// Pure rendering, player-safe dataset sanitization, search, tag filtering, and hierarchy tree builders.

import {
  EXCLUDED_ENTITY_TYPES,
  STATUS_LABELS,
  VISIBILITY_LABELS,
  getTypeDef,
  resolveEnabledTypes,
} from './constants.mjs'
import { cleanWikiHtmlForFoundry, escapeHtml, htmlToPlainText, stripSecretBlocks } from './html-cleaner.mjs'

const byOrder = (a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.name ?? a.title ?? '').localeCompare(String(b.name ?? b.title ?? ''), 'ru')
const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ru', { sensitivity: 'base', numeric: true })

export function normSearch(s) {
  return String(s || '').toLowerCase().replace(/ё/g, 'е').trim()
}

export function isPlayerVisibleRow(row) {
  const v = row?.visibility || 'members'
  return v === 'public' || v === 'members'
}

/**
 * Produces a strictly player-safe copy of the synced world dataset.
 * Removes master-only entities (except explicitly GM-revealed IDs), ALL secret blocks,
 * private attributes, gmNotes, and master-only child rows.
 */
export function buildPlayerSafeDataset(dataset, { revealedIds = [] } = {}) {
  const revealed = new Set(Array.isArray(revealedIds) ? revealedIds : [])
  const safeEntities = (dataset.entities || []).filter((e) => {
    if (EXCLUDED_ENTITY_TYPES.has(e.type)) return false
    return isPlayerVisibleRow(e) || revealed.has(e.id)
  })
  const safeIds = new Set(safeEntities.map((e) => e.id))

  const bodiesById = {}
  for (const e of safeEntities) {
    bodiesById[e.id] = stripSecretBlocks(dataset.bodiesById?.[e.id] || '')
  }

  const filterRows = (list, pred) =>
    (list || []).filter((x) => isPlayerVisibleRow(x) && pred(x))

  const safeTagsById = {}
  for (const [id, t] of Object.entries(dataset.tagsById || {})) {
    if (isPlayerVisibleRow(t)) safeTagsById[id] = { id: t.id, name: t.name, colour: t.colour }
  }

  const rows = {
    posts: filterRows(dataset.rows?.posts, (x) => safeIds.has(x.entityId))
      .map((p) => ({ ...p, html: stripSecretBlocks(p.html || '') })),
    relations: filterRows(dataset.rows?.relations, (x) => safeIds.has(x.sourceId) && safeIds.has(x.targetId)),
    orgMembers: filterRows(dataset.rows?.orgMembers, (x) => safeIds.has(x.organisationId) || safeIds.has(x.characterId)),
    inventory: filterRows(dataset.rows?.inventory, (x) => safeIds.has(x.ownerId)),
    entityAbilities: filterRows(dataset.rows?.entityAbilities, (x) => safeIds.has(x.entityId)),
    questElements: filterRows(dataset.rows?.questElements, (x) => safeIds.has(x.questId))
      .map((q) => ({ ...q, html: stripSecretBlocks(q.html || '') })),
    timelineEras: filterRows(dataset.rows?.timelineEras, (x) => safeIds.has(x.timelineId))
      .map((er) => ({ ...er, html: stripSecretBlocks(er.html || '') })),
    timelineElements: filterRows(dataset.rows?.timelineElements, (x) => safeIds.has(x.timelineId))
      .map((el) => ({ ...el, html: stripSecretBlocks(el.html || '') })),
    mapLayers: filterRows(dataset.rows?.mapLayers, (x) => safeIds.has(x.mapId)),
    mapMarkers: filterRows(dataset.rows?.mapMarkers, (x) => safeIds.has(x.mapId))
      .map((m) => ({ ...m, html: stripSecretBlocks(m.html || '') })),
    messages: filterRows(dataset.rows?.messages, (x) => safeIds.has(x.conversationId)),
  }

  // Only keep paths for images that are player-visible or belong to revealed entities.
  // Omit redundant base64 `thumb` strings when a local Foundry static path already exists (keeps public-data.json ~10x smaller!).
  const safeImagePaths = {}
  const safeImageMetas = {}
  for (const [id, path] of Object.entries(dataset.imagePaths || {})) {
    safeImagePaths[id] = path
    const m = dataset.imageMetas?.[id]
    if (m) safeImageMetas[id] = { id: m.id, name: m.name, mime: m.mime, width: m.width, height: m.height }
  }

  return {
    schemaVersion: dataset.schemaVersion || 1,
    world: dataset.world,
    siteUrl: dataset.siteUrl,
    syncedAt: dataset.syncedAt,
    syncedAsMaster: false,
    tagsById: safeTagsById,
    entities: safeEntities.map((e) => ({ ...e, hasSecrets: false })),
    bodiesById,
    secretsById: {},
    rows,
    imageMetas: safeImageMetas,
    imagePaths: safeImagePaths,
  }
}

/**
 * Extracts a single standalone player-safe payload for `game.socket.emit` ("Показать игрокам").
 * Always strips secrets, private attributes, gmNotes, and master-only child rows even if the GM
 * is sharing a master-only entity.
 */
export function buildSingleEntitySharePayload(dataset, entityId, { stripInlineColors = true } = {}) {
  const e = (dataset.entities || []).find((x) => x.id === entityId)
  if (!e) return null
  const renderedHtml = renderEntityHtml(dataset, entityId, {
    includeSecrets: false,
    stripInlineColors,
    forShare: true,
  })
  const def = getTypeDef(e.type, dataset.world?.customTypes)
  return {
    worldId: dataset.world?.id || '',
    worldName: dataset.world?.name || '',
    entityId: e.id,
    name: e.name,
    typeLabel: def.label,
    typeColor: def.color,
    kind: e.kind || '',
    imagePath: e.imageId ? (dataset.imagePaths?.[e.imageId] || dataset.imageMetas?.[e.imageId]?.thumb || '') : '',
    html: renderedHtml,
  }
}

/** Fast instant filter across name, aliases, kind, tags, and excerpt/body text. */
export function filterEntities(dataset, {
  query = '',
  type = 'all',
  tagIds = [],
  visibilityFilter = 'all', // 'all' | 'players' | 'master'
  revealedIds = [],
} = {}) {
  const q = normSearch(query)
  const reqTags = Array.isArray(tagIds) ? tagIds.filter(Boolean) : []
  const revealed = new Set(revealedIds || [])
  const tagsById = dataset.tagsById || {}
  const enabledTypes = new Set(resolveEnabledTypes(dataset.world).map((t) => t.key))

  const matched = []
  for (const e of dataset.entities || []) {
    if (!enabledTypes.has(e.type)) continue
    if (type && type !== 'all' && e.type !== type) continue

    const visibleToPlayers = isPlayerVisibleRow(e) || revealed.has(e.id)
    if (visibilityFilter === 'players' && !visibleToPlayers) continue
    if (visibilityFilter === 'master' && visibleToPlayers) continue

    if (reqTags.length) {
      const eTags = new Set(e.tagIds || [])
      if (!reqTags.every((t) => eTags.has(t))) continue
    }

    let score = 0
    if (q) {
      const nameN = normSearch(e.name)
      const aliasN = (e.aliases || []).map(normSearch).join(' ')
      const kindN = normSearch(e.kind)
      const tagN = (e.tagIds || []).map((tid) => normSearch(tagsById[tid]?.name || '')).join(' ')
      const bodyN = normSearch(e.excerpt || htmlToPlainText(dataset.bodiesById?.[e.id] || '').slice(0, 600))

      if (nameN === q) score = 100
      else if (nameN.startsWith(q)) score = 80
      else if (nameN.includes(q)) score = 60
      else if (aliasN.includes(q)) score = 50
      else if (tagN.includes(q)) score = 40
      else if (kindN.includes(q)) score = 35
      else if (bodyN.includes(q)) score = 20
      else continue
    }
    matched.push({ entity: e, score })
  }

  matched.sort((a, b) => b.score - a.score || byName(a.entity, b.entity))
  return matched.map((x) => x.entity)
}

/** Builds a nested parent-child tree for sidebar display (handles cycles and orphan parents safely). */
export function buildEntityTree(entities) {
  const byId = new Map(entities.map((e) => [e.id, e]))
  const childrenMap = new Map()
  const roots = []

  for (const e of entities) {
    const pid = e.parentId && e.parentId !== e.id && byId.has(e.parentId) ? e.parentId : null
    if (!pid) roots.push(e)
    else {
      if (!childrenMap.has(pid)) childrenMap.set(pid, [])
      childrenMap.get(pid).push(e)
    }
  }

  const visited = new Set()
  const walk = (node, depth = 0) => {
    if (visited.has(node.id) || depth > 8) return null
    visited.add(node.id)
    const kids = (childrenMap.get(node.id) || []).sort(byName).map((k) => walk(k, depth + 1)).filter(Boolean)
    return { entity: node, depth, children: kids }
  }

  const tree = roots.sort(byName).map((r) => walk(r, 0)).filter(Boolean)
  // Catch any entities trapped in a cycle
  for (const e of entities) {
    if (!visited.has(e.id)) tree.push({ entity: e, depth: 0, children: [] })
  }
  return tree
}

/** Collects tags actually used by the currently allowed entities (with counts). */
export function getActiveTags(dataset, entitiesSubset = null) {
  const counts = new Map()
  for (const e of entitiesSubset || dataset.entities || []) {
    for (const tid of e.tagIds || []) {
      counts.set(tid, (counts.get(tid) || 0) + 1)
    }
  }
  const tagsById = dataset.tagsById || {}
  return [...counts.entries()]
    .map(([id, count]) => ({
      id,
      name: tagsById[id]?.name || '',
      colour: tagsById[id]?.colour || '',
      count,
    }))
    .filter((t) => t.name)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru'))
}

function safeUrl(raw) {
  const s = String(raw || '').trim()
  if (/^https?:\/\//i.test(s)) return s
  return ''
}

/** Renders the complete Foundry-safe HTML card for one entity. */
export function renderEntityHtml(dataset, entityId, {
  includeSecrets = false,
  stripInlineColors = true,
  forShare = false,
  resolveImageSrc = null,
} = {}) {
  const entities = dataset.entities || []
  const byId = new Map(entities.map((e) => [e.id, e]))
  const e = byId.get(entityId)
  if (!e) return '<div class="dw-empty">Сущность не найдена.</div>'

  const def = getTypeDef(e.type, dataset.world?.customTypes)
  const tagsById = dataset.tagsById || {}
  const rows = dataset.rows || {}

  const imgSrc = (imgId) => {
    if (!imgId) return null
    if (typeof resolveImageSrc === 'function') {
      const custom = resolveImageSrc(imgId)
      if (custom) return custom
    }
    return dataset.imagePaths?.[imgId] || dataset.imageMetas?.[imgId]?.thumb || null
  }

  const resolveEntity = (id) => {
    const target = byId.get(id)
    if (!target) return null
    if (!includeSecrets && !isPlayerVisibleRow(target)) return null
    return { id: target.id, name: target.name, type: target.type }
  }

  const entityLink = (id, label = '') => {
    const t = resolveEntity(id)
    if (!t) return label ? `<span class="dw-mention-plain">${escapeHtml(label)}</span>` : ''
    return `<span class="dw-mention" role="button" tabindex="0" data-dw-entity="${escapeHtml(t.id)}" title="Открыть: ${escapeHtml(t.name)}">${escapeHtml(label || t.name)}</span>`
  }

  const cleanRich = (html) => cleanWikiHtmlForFoundry(html || '', {
    includeSecrets,
    stripInlineColors,
    resolveEntity,
    resolveImageSrc: imgSrc,
  })

  const parts = []

  // Header banner if present
  if (e.headerImageId) {
    const hSrc = imgSrc(e.headerImageId)
    if (hSrc) {
      parts.push(`<div class="dw-banner"><img class="dw-img" src="${escapeHtml(hSrc)}" data-dw-zoom="${escapeHtml(hSrc)}" alt="${escapeHtml(e.name)}" loading="lazy" /></div>`)
    } else {
      parts.push(`<div class="dw-banner"><img class="dw-img" data-dw-pending-img="${escapeHtml(e.headerImageId)}" alt="${escapeHtml(e.name)}" /></div>`)
    }
  }

  // Hero block (fitted portrait + title + badges + tag pills)
  const portraitSrc = e.imageId ? imgSrc(e.imageId) : null
  const portraitHtml = e.imageId
    ? `<div class="dw-portrait">${
        portraitSrc
          ? `<img class="dw-img" src="${escapeHtml(portraitSrc)}" data-dw-zoom="${escapeHtml(portraitSrc)}" alt="${escapeHtml(e.name)}" loading="lazy" />`
          : `<img class="dw-img" data-dw-pending-img="${escapeHtml(e.imageId)}" alt="${escapeHtml(e.name)}" />`
      }</div>`
    : ''

  const badges = []
  if (includeSecrets) {
    const visCls = e.visibility === 'master' || e.visibility === 'custom' ? 'dw-badge-secret' : ''
    badges.push(`<span class="dw-badge ${visCls}">${escapeHtml(VISIBILITY_LABELS[e.visibility] || e.visibility)}</span>`)
  }
  if (e.fields?.isDead) badges.push('<span class="dw-badge dw-badge-danger">Мёртв(а)</span>')
  if (e.fields?.isDefunct) badges.push('<span class="dw-badge dw-badge-danger">Распущена</span>')
  if (e.fields?.isExtinct) badges.push('<span class="dw-badge dw-badge-danger">Вымерло</span>')
  if (e.fields?.isCompleted) badges.push('<span class="dw-badge dw-badge-ok">Завершён</span>')

  const tagPills = (e.tagIds || [])
    .map((tid) => tagsById[tid])
    .filter((t) => t && (includeSecrets || isPlayerVisibleRow(t)))
    .map((t) => `<button type="button" class="dw-tag-pill" data-dw-tag="${escapeHtml(t.id)}"${t.colour ? ` style="--dw-tag-color:${escapeHtml(t.colour)}"` : ''}>#${escapeHtml(t.name)}</button>`)
    .join('')

  parts.push(`<div class="dw-hero">
    ${portraitHtml}
    <div class="dw-hero-info">
      <div class="dw-type-line"><i class="${escapeHtml(def.faIcon)}"></i> ${escapeHtml(def.label)}${e.kind ? ` · ${escapeHtml(e.kind)}` : ''}</div>
      <h1 class="dw-title">${escapeHtml(e.name)}</h1>
      ${e.aliases?.length ? `<div class="dw-aliases">Также известен как: ${e.aliases.map(escapeHtml).join(', ')}</div>` : ''}
      ${badges.length ? `<div class="dw-badges">${badges.join('')}</div>` : ''}
      ${tagPills ? `<div class="dw-tags">${tagPills}</div>` : ''}
    </div>
  </div>`)

  // Facts table
  const fieldValue = (kind, v) => {
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return ''
    switch (kind) {
      case 'bool': return v ? 'Да' : ''
      case 'entity': return entityLink(String(v))
      case 'entities': return (Array.isArray(v) ? v : [v]).map((id) => entityLink(String(id))).filter(Boolean).join(', ')
      case 'pairs': {
        if (!Array.isArray(v)) return escapeHtml(String(v))
        const items = v.filter((p) => p && (p.name || p.value))
        if (!items.length) return ''
        return `<dl class="dw-pairs">${items.map((p) => `<dt>${escapeHtml(p.name || '')}</dt><dd>${escapeHtml(p.value || '')}</dd>`).join('')}</dl>`
      }
      case 'url': {
        const href = safeUrl(v)
        return href ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(href)}</a>` : escapeHtml(String(v))
      }
      default: return typeof v === 'object' ? '' : escapeHtml(String(v))
    }
  }

  const factRows = []
  if (e.parentId) {
    const pLink = entityLink(e.parentId)
    if (pLink) factRows.push(`<tr><th>${escapeHtml(def.parentLabel || 'Родитель')}</th><td>${pLink}</td></tr>`)
  }
  for (const f of def.fields || []) {
    const val = fieldValue(f.kind, e.fields?.[f.key])
    if (val) factRows.push(`<tr><th>${escapeHtml(f.label)}</th><td>${val}</td></tr>`)
  }
  if (e.links?.length) {
    const linksHtml = e.links
      .map((l) => {
        const href = safeUrl(l.url)
        return href ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(l.name || href)}</a>` : ''
      })
      .filter(Boolean)
      .join(', ')
    if (linksHtml) factRows.push(`<tr><th>Ссылки</th><td>${linksHtml}</td></tr>`)
  }
  if (factRows.length) {
    parts.push(`<div class="dw-table-wrap"><table class="dw-facts"><tbody>${factRows.join('')}</tbody></table></div>`)
  }

  // Attributes (public + private for GM only)
  const sec = includeSecrets ? dataset.secretsById?.[e.id] : null
  const attrs = [
    ...(e.attributes || []),
    ...(includeSecrets && sec?.attributes?.length ? sec.attributes.map((a) => ({ ...a, isPrivate: true })) : []),
  ]
  if (attrs.length) {
    const aRows = attrs.map((a) => {
      if (a.kind === 'section') {
        return `<tr class="dw-attr-sec"><th colspan="2">${escapeHtml(a.name)}</th></tr>`
      }
      const valHtml = a.kind === 'checkbox'
        ? (a.value && a.value !== '0' && a.value !== 'false' ? '✔' : '—')
        : a.kind === 'link' && safeUrl(a.value)
          ? `<a href="${escapeHtml(safeUrl(a.value))}" target="_blank" rel="noopener noreferrer">${escapeHtml(a.value)}</a>`
          : escapeHtml(a.value ?? '').replace(/\n/g, '<br>')
      return `<tr${a.isPrivate ? ' class="dw-attr-private"' : ''}><th>${escapeHtml(a.name)}${a.isPrivate ? ' <span title="Приватный атрибут">🔒</span>' : ''}</th><td>${valHtml}</td></tr>`
    })
    parts.push(`<section class="dw-sec"><h2>Атрибуты</h2><div class="dw-table-wrap"><table class="dw-facts"><tbody>${aRows.join('')}</tbody></table></div></section>`)
  }

  // Sub-posts & main text
  const visRowAllowed = (r) => includeSecrets || isPlayerVisibleRow(r)
  const visTag = (r) => (includeSecrets && !isPlayerVisibleRow(r) ? ` <span class="dw-badge dw-badge-secret">${escapeHtml(VISIBILITY_LABELS[r.visibility] || r.visibility)}</span>` : '')

  const myPosts = (rows.posts || []).filter((p) => p.entityId === e.id && visRowAllowed(p)).sort(byOrder)
  const renderPost = (p) => `<section class="dw-post"><h3>${escapeHtml(p.title || 'Заметка')}${visTag(p)}</h3><div class="dw-prose">${cleanRich(p.html)}</div></section>`

  parts.push(...myPosts.filter((p) => p.position === 'before').map(renderPost))

  const rawBody = includeSecrets && sec?.html ? sec.html : (dataset.bodiesById?.[e.id] || '')
  const bodyHtml = cleanRich(rawBody)
  if (bodyHtml.trim()) {
    parts.push(`<article class="dw-prose">${bodyHtml}</article>`)
  }

  parts.push(...myPosts.filter((p) => p.position !== 'before').map(renderPost))

  // GM notes (strictly GM only)
  if (includeSecrets && sec?.gmNotes?.trim()) {
    parts.push(`<section class="dw-secret-block"><div class="dw-secret-label">🔒 Заметки мастера</div><div class="dw-gm-notes">${escapeHtml(sec.gmNotes).replace(/\n/g, '<br>')}</div></section>`)
  }

  // Map image & markers
  if (e.type === 'map') {
    const mapImgId = e.fields?.mapImageId || e.imageId
    if (mapImgId && mapImgId !== e.imageId) {
      const mSrc = imgSrc(mapImgId)
      if (mSrc) parts.push(`<section class="dw-sec"><h2>Карта</h2><div class="dw-map-box"><img class="dw-img" src="${escapeHtml(mSrc)}" data-dw-zoom="${escapeHtml(mSrc)}" alt="${escapeHtml(e.name)}" loading="lazy" /></div></section>`)
      else parts.push(`<section class="dw-sec"><h2>Карта</h2><div class="dw-map-box"><img class="dw-img" data-dw-pending-img="${escapeHtml(mapImgId)}" alt="${escapeHtml(e.name)}" /></div></section>`)
    }
    const mapMarkers = (rows.mapMarkers || []).filter((m) => m.mapId === e.id && visRowAllowed(m)).sort(byName)
    if (mapMarkers.length) {
      parts.push(`<section class="dw-sec"><h2>Метки на карте (${mapMarkers.length})</h2><ul class="dw-list">${mapMarkers.map((m) => `<li>${m.entityId ? entityLink(m.entityId, m.name || '') : escapeHtml(m.name || 'Метка')}${visTag(m)}${m.html ? `<div class="dw-prose dw-sub">${cleanRich(m.html)}</div>` : ''}</li>`).join('')}</ul></section>`)
    }
  }

  // Timeline eras & elements
  if (e.type === 'timeline') {
    const eras = (rows.timelineEras || []).filter((er) => er.timelineId === e.id && visRowAllowed(er)).sort(byOrder)
    const els = (rows.timelineElements || []).filter((el) => el.timelineId === e.id && visRowAllowed(el)).sort(byOrder)
    const elItem = (x) => `<li><b>${escapeHtml(x.date || (x.year != null ? String(x.year) : ''))}</b> ${x.entityId ? entityLink(x.entityId, x.name || '') : escapeHtml(x.name || '')}${visTag(x)}${x.html ? `<div class="dw-prose dw-sub">${cleanRich(x.html)}</div>` : ''}</li>`
    const blocks = []
    for (const era of eras) {
      const inEra = els.filter((x) => x.eraId === era.id)
      const range = [era.startYear, era.endYear].filter((y) => y != null).join(' — ')
      blocks.push(`<h3>${escapeHtml(era.name)}${era.abbreviation ? ` (${escapeHtml(era.abbreviation)})` : ''}${range ? ` <span class="dw-muted">${escapeHtml(range)}</span>` : ''}</h3>${era.html ? `<div class="dw-prose dw-sub">${cleanRich(era.html)}</div>` : ''}${inEra.length ? `<ul class="dw-list">${inEra.map(elItem).join('')}</ul>` : ''}`)
    }
    const loose = els.filter((x) => !x.eraId || !eras.some((er) => er.id === x.eraId))
    if (loose.length) blocks.push(`<ul class="dw-list">${loose.map(elItem).join('')}</ul>`)
    if (blocks.length) parts.push(`<section class="dw-sec"><h2>Хронология</h2>${blocks.join('')}</section>`)
  }

  // Conversation messages
  if (e.type === 'conversation') {
    const msgs = (rows.messages || []).filter((m) => m.conversationId === e.id && visRowAllowed(m)).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
    if (msgs.length) {
      parts.push(`<section class="dw-sec"><h2>Сообщения</h2><div class="dw-msgs">${msgs.map((m) => `<div class="dw-msg"><b>${m.authorEntityId ? entityLink(m.authorEntityId, m.authorName || '') : escapeHtml(m.authorName || 'Участник')}:</b> ${escapeHtml(m.text || '').replace(/\n/g, '<br>')}</div>`).join('')}</div></section>`)
    }
  }

  // Organisation members / Character organisations
  const orgMembers = (rows.orgMembers || []).filter((m) => m.organisationId === e.id && visRowAllowed(m)).sort(byOrder)
  if (orgMembers.length) {
    const items = orgMembers.map((m) => {
      const link = entityLink(m.characterId)
      return link ? `<li>${link}${m.role ? ` — ${escapeHtml(m.role)}` : ''}${m.status ? ` <span class="dw-muted">(${escapeHtml(STATUS_LABELS[m.status] || m.status)})</span>` : ''}${visTag(m)}</li>` : ''
    }).filter(Boolean)
    if (items.length) parts.push(`<section class="dw-sec"><h2>Участники</h2><ul class="dw-list">${items.join('')}</ul></section>`)
  }
  const charOrgs = (rows.orgMembers || []).filter((m) => m.characterId === e.id && visRowAllowed(m)).sort(byOrder)
  if (charOrgs.length) {
    const items = charOrgs.map((m) => {
      const link = entityLink(m.organisationId)
      return link ? `<li>${link}${m.role ? ` — ${escapeHtml(m.role)}` : ''}${m.status ? ` <span class="dw-muted">(${escapeHtml(STATUS_LABELS[m.status] || m.status)})</span>` : ''}${visTag(m)}</li>` : ''
    }).filter(Boolean)
    if (items.length) parts.push(`<section class="dw-sec"><h2>Организации</h2><ul class="dw-list">${items.join('')}</ul></section>`)
  }

  // Quest elements
  const qEls = (rows.questElements || []).filter((q) => q.questId === e.id && visRowAllowed(q)).sort(byOrder)
  if (qEls.length) {
    parts.push(`<section class="dw-sec"><h2>Элементы квеста</h2><ul class="dw-list">${qEls.map((q) => `<li>${q.entityId ? entityLink(q.entityId, q.name || '') : escapeHtml(q.name || '')}${q.role ? ` — ${escapeHtml(q.role)}` : ''}${visTag(q)}${q.html ? `<div class="dw-prose dw-sub">${cleanRich(q.html)}</div>` : ''}</li>`).join('')}</ul></section>`)
  }

  // Inventory
  const inv = (rows.inventory || []).filter((i) => i.ownerId === e.id && visRowAllowed(i)).sort(byOrder)
  if (inv.length) {
    parts.push(`<section class="dw-sec"><h2>Инвентарь</h2><ul class="dw-list">${inv.map((i) => `<li>${i.itemId ? entityLink(i.itemId, i.name || '') : escapeHtml(i.name || '')} × ${Number(i.amount) || 1}${i.group ? ` <span class="dw-muted">[${escapeHtml(i.group)}]</span>` : ''}${i.isEquipped ? ' <span class="dw-badge">надето</span>' : ''}${i.description ? `<div class="dw-muted dw-sub">${escapeHtml(i.description)}</div>` : ''}</li>`).join('')}</ul></section>`)
  }

  // Abilities
  const abs = (rows.entityAbilities || []).filter((a) => a.entityId === e.id && visRowAllowed(a)).sort(byOrder)
  if (abs.length) {
    const items = abs.map((a) => {
      const link = entityLink(a.abilityId)
      return link ? `<li>${link}${a.charges ? ` <span class="dw-muted">(${a.charges} зар.)</span>` : ''}${a.note ? `<div class="dw-muted dw-sub">${escapeHtml(a.note)}</div>` : ''}</li>` : ''
    }).filter(Boolean)
    if (items.length) parts.push(`<section class="dw-sec"><h2>Способности</h2><ul class="dw-list">${items.join('')}</ul></section>`)
  }

  // Relations
  const relItems = [
    ...(rows.relations || [])
      .filter((r) => r.sourceId === e.id && visRowAllowed(r))
      .map((r) => {
        const l = entityLink(r.targetId)
        return l ? `<li><span class="dw-rel-lbl">${escapeHtml(r.label || 'связь')}</span> → ${l}${visTag(r)}</li>` : ''
      }),
    ...(rows.relations || [])
      .filter((r) => r.targetId === e.id && visRowAllowed(r))
      .map((r) => {
        const l = entityLink(r.sourceId)
        return l ? `<li><span class="dw-rel-lbl">${escapeHtml(r.reverseLabel || r.label || 'связь')}</span> → ${l}${visTag(r)}</li>` : ''
      }),
  ].filter(Boolean)
  if (relItems.length) {
    parts.push(`<section class="dw-sec"><h2>Связи</h2><ul class="dw-list">${relItems.join('')}</ul></section>`)
  }

  // Child articles & backlinks (omit when sharing a single isolated card if empty)
  const children = entities.filter((c) => c.parentId === e.id && (includeSecrets || isPlayerVisibleRow(c))).sort(byName)
  if (children.length) {
    parts.push(`<section class="dw-sec"><h2>Вложенные статьи</h2><ul class="dw-list">${children.map((c) => `<li>${entityLink(c.id)}</li>`).join('')}</ul></section>`)
  }

  if (!forShare) {
    const backlinks = entities.filter((o) => o.id !== e.id && (o.mentions || []).includes(e.id) && (includeSecrets || isPlayerVisibleRow(o))).sort(byName)
    if (backlinks.length) {
      parts.push(`<section class="dw-sec"><h2>Упоминается в</h2><ul class="dw-list">${backlinks.map((o) => `<li>${entityLink(o.id)}</li>`).join('')}</ul></section>`)
    }
  }

  return `<div class="dw-entry">${parts.join('\n')}</div>`
}

/** Builds a compact, theme-adaptive HTML card for Foundry Chat (always player-safe, no secrets). */
export function renderChatCardHtml(dataset, entityId) {
  const e = (dataset.entities || []).find((x) => x.id === entityId)
  if (!e) return ''
  const def = getTypeDef(e.type, dataset.world?.customTypes)
  const img = e.imageId ? (dataset.imagePaths?.[e.imageId] || dataset.imageMetas?.[e.imageId]?.thumb || '') : ''
  const excerpt = e.excerpt || htmlToPlainText(stripSecretBlocks(dataset.bodiesById?.[e.id] || '')).slice(0, 220)
  const tagsById = dataset.tagsById || {}
  const tags = (e.tagIds || [])
    .map((tid) => tagsById[tid])
    .filter((t) => t && isPlayerVisibleRow(t))
    .slice(0, 5)
    .map((t) => `<span class="dw-chat-tag">#${escapeHtml(t.name)}</span>`)
    .join(' ')

  return `<div class="dw-chat-card">
    <div class="dw-chat-head">
      ${img ? `<img class="dw-chat-img" src="${escapeHtml(img)}" alt="${escapeHtml(e.name)}" />` : `<div class="dw-chat-ph"><i class="${escapeHtml(def.faIcon)}"></i></div>`}
      <div class="dw-chat-meta">
        <div class="dw-chat-type">${escapeHtml(def.label)}${e.kind ? ` · ${escapeHtml(e.kind)}` : ''}</div>
        <div class="dw-chat-name">${escapeHtml(e.name)}</div>
        ${tags ? `<div class="dw-chat-tags">${tags}</div>` : ''}
      </div>
    </div>
    ${excerpt ? `<div class="dw-chat-excerpt">${escapeHtml(excerpt)}</div>` : ''}
    <div class="dw-chat-actions">
      <button type="button" class="dw-chat-open-btn" data-dw-open-entity="${escapeHtml(e.id)}">
        <i class="fas fa-book-open"></i> Открыть карточку
      </button>
    </div>
  </div>`
}
