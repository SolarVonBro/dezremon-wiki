// Applies a synced Dezremon Wiki entity's description into a Foundry VTT Document (Actor, Item, or JournalEntry),
// strictly respecting GM/player visibility rules across PF2e, D&D 5e, GURPS, and generic Foundry systems.

import { MODULE_ID, STATUS_LABELS, getTypeDef } from './constants.mjs'
import { cleanWikiHtmlForFoundry, escapeHtml, htmlToPlainText } from './html-cleaner.mjs'
import { isPlayerVisibleRow } from './renderer.mjs'

const byOrder = (a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.name ?? a.title ?? '').localeCompare(String(b.name ?? b.title ?? ''), 'ru')
const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ru', { sensitivity: 'base', numeric: true })

function getPath(obj, dotPath) {
  let cur = obj
  for (const part of String(dotPath).split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined
    cur = cur[part]
  }
  return cur
}

function hasPath(obj, dotPath) {
  let cur = obj
  const parts = String(dotPath).split('.')
  for (let i = 0; i < parts.length; i++) {
    if (cur == null || typeof cur !== 'object' || !(parts[i] in cur)) return false
    cur = cur[parts[i]]
  }
  return true
}

/**
 * Determines whether non-GM players have OWNER or OBSERVER access to a Foundry document.
 * Works on both real Foundry Documents and lightweight test objects.
 */
export function inspectFoundryDocOwnership(doc, users = null) {
  const defaultLvl = Number(doc?.ownership?.default ?? 0)
  const playerUsers = Array.isArray(users)
    ? users.filter((u) => !u.isGM)
    : (typeof game !== 'undefined' && game?.users ? game.users.filter((u) => !u.isGM) : [])

  let hasPlayerOwner = Boolean(doc?.hasPlayerOwner)
  let hasPlayerObserver = defaultLvl >= 2
  const ownerNames = []

  if (doc?.ownership && typeof doc.ownership === 'object') {
    if (defaultLvl >= 3) hasPlayerOwner = true
    for (const u of playerUsers) {
      const lvl = Number(doc.ownership[u.id] ?? defaultLvl)
      if (lvl >= 3) {
        hasPlayerOwner = true
        ownerNames.push(u.name || u.id)
      }
      if (lvl >= 2) hasPlayerObserver = true
    }
  }
  return { hasPlayerOwner, hasPlayerObserver, defaultLvl, ownerNames }
}

/**
 * Inspects a Foundry Actor, Item, or JournalEntry and resolves the exact public and GM-only description paths.
 */
export function detectDocumentDescriptionTarget(doc, systemId = '', users = null) {
  const docName = doc?.documentName || (doc?.pages ? 'JournalEntry' : 'Actor')
  const sys = doc?.system || {}
  const type = String(doc?.type || '')
  const ownership = inspectFoundryDocOwnership(doc, users)

  if (docName === 'JournalEntry') {
    return {
      docName: 'JournalEntry',
      publicPath: null,
      gmPath: null,
      plainText: false,
      supportsSecretSection: !ownership.hasPlayerOwner,
      publicLabel: 'Страница журнала',
      gmLabel: ownership.hasPlayerOwner ? null : 'Отдельная скрытая страница ГМ',
      ...ownership,
    }
  }

  if (docName === 'Item') {
    if (systemId === 'pf2e' || (hasPath(sys, 'description.value') && hasPath(sys, 'description.gm'))) {
      return {
        docName: 'Item',
        publicPath: 'system.description.value',
        gmPath: 'system.description.gm',
        plainText: false,
        supportsSecretSection: false,
        publicLabel: 'Описание предмета (system.description.value)',
        gmLabel: 'Заметки ГМ (system.description.gm)',
        ...ownership,
      }
    }
    if (hasPath(sys, 'description.value')) {
      return {
        docName: 'Item',
        publicPath: 'system.description.value',
        gmPath: null,
        plainText: false,
        supportsSecretSection: !ownership.hasPlayerOwner,
        publicLabel: 'Описание предмета (system.description.value)',
        gmLabel: null,
        ...ownership,
      }
    }
    if (typeof sys.notes === 'string') {
      return {
        docName: 'Item',
        publicPath: 'system.notes',
        gmPath: null,
        plainText: true,
        supportsSecretSection: false,
        publicLabel: 'Заметки (system.notes)',
        gmLabel: null,
        ...ownership,
      }
    }
    return {
      docName: 'Item',
      publicPath: 'system.description.value',
      gmPath: null,
      plainText: false,
      supportsSecretSection: !ownership.hasPlayerOwner,
      publicLabel: 'Описание (system.description.value)',
      gmLabel: null,
      ...ownership,
    }
  }

  // Actor
  if ((systemId === 'pf2e' && type === 'npc') || (hasPath(sys, 'details.publicNotes') && hasPath(sys, 'details.privateNotes'))) {
    return {
      docName: 'Actor',
      publicPath: 'system.details.publicNotes',
      gmPath: 'system.details.privateNotes',
      plainText: false,
      supportsSecretSection: false,
      publicLabel: 'Публичные заметки (Public Notes)',
      gmLabel: 'Скрытые заметки ГМ (Private Notes)',
      ...ownership,
    }
  }
  if ((systemId === 'pf2e' && type === 'character') || hasPath(sys, 'details.biography.backstory')) {
    return {
      docName: 'Actor',
      publicPath: 'system.details.biography.backstory',
      gmPath: null,
      plainText: false,
      supportsSecretSection: !ownership.hasPlayerOwner,
      publicLabel: 'Предыстория (Biography → Backstory)',
      gmLabel: null,
      ...ownership,
    }
  }
  if (hasPath(sys, 'details.biography.value')) {
    return {
      docName: 'Actor',
      publicPath: 'system.details.biography.value',
      gmPath: null,
      plainText: false,
      supportsSecretSection: !ownership.hasPlayerOwner,
      publicLabel: 'Биография (Biography)',
      gmLabel: null,
      ...ownership,
    }
  }
  if (hasPath(sys, 'details.publicNotes')) {
    return {
      docName: 'Actor',
      publicPath: 'system.details.publicNotes',
      gmPath: null,
      plainText: false,
      supportsSecretSection: !ownership.hasPlayerOwner,
      publicLabel: 'Публичные заметки (Public Notes)',
      gmLabel: null,
      ...ownership,
    }
  }
  if (hasPath(sys, 'details.description') && typeof getPath(sys, 'details.description') === 'string') {
    return {
      docName: 'Actor',
      publicPath: 'system.details.description',
      gmPath: null,
      plainText: false,
      supportsSecretSection: !ownership.hasPlayerOwner,
      publicLabel: 'Описание (Description)',
      gmLabel: null,
      ...ownership,
    }
  }
  if (hasPath(sys, 'description.value')) {
    return {
      docName: 'Actor',
      publicPath: 'system.description.value',
      gmPath: hasPath(sys, 'description.gm') ? 'system.description.gm' : null,
      plainText: false,
      supportsSecretSection: !ownership.hasPlayerOwner,
      publicLabel: 'Описание (description.value)',
      gmLabel: hasPath(sys, 'description.gm') ? 'Заметки ГМ (description.gm)' : null,
      ...ownership,
    }
  }
  return {
    docName: 'Actor',
    publicPath: 'system.details.biography.value',
    gmPath: null,
    plainText: false,
    supportsSecretSection: !ownership.hasPlayerOwner,
    publicLabel: 'Биография',
    gmLabel: null,
    ...ownership,
  }
}

/** Extracts `[data-secret]` blocks from raw HTML (works in browser DOM and Node fallback). */
export function extractSecretBlocksHtml(html) {
  if (!html || !html.includes('data-secret')) return []
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
    const blocks = []
    doc.querySelectorAll('[data-secret]').forEach((el) => {
      if (el.parentElement?.closest('[data-secret]')) return
      const inner = el.innerHTML.trim()
      if (inner) blocks.push(inner)
    })
    return blocks
  }
  const blocks = []
  const openRe = /<div\b[^>]*\bdata-secret\b[^>]*>/gi
  let m
  while ((m = openRe.exec(html)) !== null) {
    let depth = 1
    let i = m.index + m[0].length
    const startInner = i
    const tagRe = /<(\/?)div\b[^>]*>/gi
    tagRe.lastIndex = i
    let tm
    let endInner = html.length
    while ((tm = tagRe.exec(html)) !== null && depth > 0) {
      depth += tm[1] === '/' ? -1 : 1
      if (depth === 0) endInner = tm.index
      i = tm.index + tm[0].length
    }
    const inner = html.slice(startInner, endInner).trim()
    if (inner) blocks.push(inner)
    openRe.lastIndex = i
  }
  return blocks
}

function safeUrl(raw) {
  const s = String(raw || '').trim()
  return /^https?:\/\//i.test(s) ? s : ''
}

/**
 * Builds two strictly separated HTML payloads for inserting a wiki entity into a Foundry document:
 *  - `publicHtml`: player-safe content (ZERO secret blocks, ZERO private attributes, ZERO gmNotes, ZERO master-only rows)
 *  - `gmOnlyHtml`: master-only content (secret blocks, private attributes, gmNotes, master-only posts/relations)
 */
export function buildEntityDescriptionParts(dataset, entityId, {
  includeFacts = true,
  includeRelations = true,
  stripInlineColors = true,
} = {}) {
  const entities = dataset.entities || []
  const byId = new Map(entities.map((e) => [e.id, e]))
  const e = byId.get(entityId)
  if (!e) return { publicHtml: '', gmOnlyHtml: '', entityIsMasterOnly: false }

  const def = getTypeDef(e.type, dataset.world?.customTypes)
  const rows = dataset.rows || {}
  const sec = dataset.secretsById?.[e.id] || null
  const imgSrc = (id) => (id ? (dataset.imagePaths?.[id] || dataset.imageMetas?.[id]?.thumb || null) : null)

  const makeLink = (id, label, allowMaster) => {
    const t = byId.get(id)
    if (!t || (!allowMaster && !isPlayerVisibleRow(t))) {
      return label ? `<span class="dw-mention-plain">${escapeHtml(label)}</span>` : ''
    }
    return `<span class="dw-mention" role="button" tabindex="0" data-dw-entity="${escapeHtml(t.id)}" title="Открыть в Вики: ${escapeHtml(t.name)}">${escapeHtml(label || t.name)}</span>`
  }

  const cleanRich = (html, allowMaster) => cleanWikiHtmlForFoundry(html || '', {
    includeSecrets: false, // secrets are extracted separately into gmOnlyHtml!
    stripInlineColors,
    resolveEntity: (id) => {
      const t = byId.get(id)
      if (!t || (!allowMaster && !isPlayerVisibleRow(t))) return null
      return { id: t.id, name: t.name, type: t.type }
    },
    resolveImageSrc: imgSrc,
  })

  // ---------- 1. Public (player-safe) HTML ----------
  const pubParts = []
  const metaLine = [def.label, e.kind].filter(Boolean).join(' · ')
  const aliasesHtml = e.aliases?.length ? `<p><em>Также известен как: ${e.aliases.map(escapeHtml).join(', ')}</em></p>` : ''
  if (metaLine || aliasesHtml) {
    pubParts.push(`<p class="dw-sheet-meta"><strong>${escapeHtml(e.name)}</strong>${metaLine ? ` <span class="dw-muted">(${escapeHtml(metaLine)})</span>` : ''}</p>${aliasesHtml}`)
  }

  if (includeFacts) {
    const fieldValue = (kind, v) => {
      if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return ''
      switch (kind) {
        case 'bool': return v ? 'Да' : ''
        case 'entity': return makeLink(String(v), '', false)
        case 'entities': return (Array.isArray(v) ? v : [v]).map((id) => makeLink(String(id), '', false)).filter(Boolean).join(', ')
        case 'pairs': {
          if (!Array.isArray(v)) return escapeHtml(String(v))
          const items = v.filter((p) => p && (p.name || p.value))
          return items.map((p) => `<strong>${escapeHtml(p.name || '')}:</strong> ${escapeHtml(p.value || '')}`).join('<br>')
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
      const l = makeLink(e.parentId, '', false)
      if (l) factRows.push(`<tr><th>${escapeHtml(def.parentLabel || 'Родитель')}</th><td>${l}</td></tr>`)
    }
    for (const f of def.fields || []) {
      const val = fieldValue(f.kind, e.fields?.[f.key])
      if (val) factRows.push(`<tr><th>${escapeHtml(f.label)}</th><td>${val}</td></tr>`)
    }
    if (e.attributes?.length) {
      for (const a of e.attributes) {
        if (a.isPrivate) continue
        if (a.kind === 'section') {
          factRows.push(`<tr class="dw-attr-sec"><th colspan="2">${escapeHtml(a.name)}</th></tr>`)
        } else {
          const valHtml = a.kind === 'checkbox'
            ? (a.value && a.value !== '0' && a.value !== 'false' ? '✔' : '—')
            : escapeHtml(a.value ?? '').replace(/\n/g, '<br>')
          factRows.push(`<tr><th>${escapeHtml(a.name)}</th><td>${valHtml}</td></tr>`)
        }
      }
    }
    if (factRows.length) {
      pubParts.push(`<div class="dw-table-wrap"><table class="dw-facts"><tbody>${factRows.join('')}</tbody></table></div>`)
    }
  }

  const pubPosts = (rows.posts || []).filter((p) => p.entityId === e.id && isPlayerVisibleRow(p)).sort(byOrder)
  const renderPost = (p, allowMaster) => `<h3>${escapeHtml(p.title || 'Заметка')}</h3><div class="dw-prose">${cleanRich(p.html, allowMaster)}</div>`

  pubParts.push(...pubPosts.filter((p) => p.position === 'before').map((p) => renderPost(p, false)))
  const pubBody = cleanRich(dataset.bodiesById?.[e.id] || '', false)
  if (pubBody.trim()) pubParts.push(`<div class="dw-prose">${pubBody}</div>`)
  pubParts.push(...pubPosts.filter((p) => p.position !== 'before').map((p) => renderPost(p, false)))

  if (includeRelations) {
    const orgs = (rows.orgMembers || []).filter((m) => m.characterId === e.id && isPlayerVisibleRow(m)).sort(byOrder)
      .map((m) => {
        const l = makeLink(m.organisationId, '', false)
        return l ? `<li>${l}${m.role ? ` — ${escapeHtml(m.role)}` : ''}${m.status ? ` (${escapeHtml(STATUS_LABELS[m.status] || m.status)})` : ''}</li>` : ''
      }).filter(Boolean)
    if (orgs.length) pubParts.push(`<h3>Организации</h3><ul>${orgs.join('')}</ul>`)

    const members = (rows.orgMembers || []).filter((m) => m.organisationId === e.id && isPlayerVisibleRow(m)).sort(byOrder)
      .map((m) => {
        const l = makeLink(m.characterId, '', false)
        return l ? `<li>${l}${m.role ? ` — ${escapeHtml(m.role)}` : ''}</li>` : ''
      }).filter(Boolean)
    if (members.length) pubParts.push(`<h3>Участники</h3><ul>${members.join('')}</ul>`)

    const rels = [
      ...(rows.relations || []).filter((r) => r.sourceId === e.id && isPlayerVisibleRow(r)).map((r) => {
        const l = makeLink(r.targetId, '', false)
        return l ? `<li><strong>${escapeHtml(r.label || 'связь')}</strong> → ${l}</li>` : ''
      }),
      ...(rows.relations || []).filter((r) => r.targetId === e.id && isPlayerVisibleRow(r)).map((r) => {
        const l = makeLink(r.sourceId, '', false)
        return l ? `<li><strong>${escapeHtml(r.reverseLabel || r.label || 'связь')}</strong> → ${l}</li>` : ''
      }),
    ].filter(Boolean)
    if (rels.length) pubParts.push(`<h3>Связи</h3><ul>${rels.join('')}</ul>`)
  }

  // ---------- 2. GM-only secrets HTML ----------
  const gmParts = []
  const secretBlocks = extractSecretBlocksHtml(sec?.html || '')
  for (const rawBlock of secretBlocks) {
    const cleaned = cleanRich(rawBlock, true)
    if (cleaned.trim()) gmParts.push(`<div class="dw-prose">${cleaned}</div>`)
  }
  if (sec?.attributes?.length) {
    const rowsHtml = sec.attributes.map((a) => `<tr><th>${escapeHtml(a.name)} 🔒</th><td>${escapeHtml(a.value ?? '').replace(/\n/g, '<br>')}</td></tr>`).join('')
    gmParts.push(`<h3>Приватные атрибуты</h3><div class="dw-table-wrap"><table class="dw-facts"><tbody>${rowsHtml}</tbody></table></div>`)
  }
  if (sec?.gmNotes?.trim()) {
    gmParts.push(`<h3>Заметки мастера</h3><p>${escapeHtml(sec.gmNotes).replace(/\n/g, '<br>')}</p>`)
  }
  const gmPosts = (rows.posts || []).filter((p) => p.entityId === e.id && !isPlayerVisibleRow(p)).sort(byOrder)
  if (gmPosts.length) {
    gmParts.push(...gmPosts.map((p) => renderPost(p, true)))
  }
  if (includeRelations) {
    const gmRels = [
      ...(rows.relations || []).filter((r) => r.sourceId === e.id && !isPlayerVisibleRow(r)).map((r) => {
        const l = makeLink(r.targetId, '', true)
        return l ? `<li><strong>${escapeHtml(r.label || 'связь')}</strong> → ${l}</li>` : ''
      }),
      ...(rows.relations || []).filter((r) => r.targetId === e.id && !isPlayerVisibleRow(r)).map((r) => {
        const l = makeLink(r.sourceId, '', true)
        return l ? `<li><strong>${escapeHtml(r.reverseLabel || r.label || 'связь')}</strong> → ${l}</li>` : ''
      }),
    ].filter(Boolean)
    if (gmRels.length) gmParts.push(`<h3>Скрытые связи</h3><ul>${gmRels.join('')}</ul>`)
  }

  return {
    publicHtml: pubParts.filter(Boolean).join('\n'),
    gmOnlyHtml: gmParts.filter(Boolean).join('\n'),
    entityIsMasterOnly: !isPlayerVisibleRow(e),
  }
}

/**
 * Computes the exact field update plan while strictly enforcing player/GM visibility:
 *  - Player-owned sheets NEVER receive GM secrets (even inside <section class="secret">).
 *  - Master-only wiki entities go strictly into GM-only fields (or <section class="secret"> on non-player NPCs),
 *    unless the GM explicitly forces public insertion (`allowMasterEntityToPublic: true`).
 */
export function buildFoundryUpdatePlan(dataset, entityId, doc, {
  systemId = '',
  users = null,
  revealedIds = [],
  includeSecrets = true,
  includeFacts = true,
  includeRelations = true,
  stripInlineColors = true,
  mode = 'merge', // 'merge' | 'replace'
  allowMasterEntityToPublic = false,
  updatePortrait = false,
} = {}) {
  const target = detectDocumentDescriptionTarget(doc, systemId, users)
  const parts = buildEntityDescriptionParts(dataset, entityId, {
    includeFacts,
    includeRelations,
    stripInlineColors,
  })
  const revealed = new Set(revealedIds || [])
  const effectivelyMasterOnly = parts.entityIsMasterOnly && !revealed.has(entityId)

  const updates = {}
  let wrotePublic = false
  let wroteGm = false
  let skippedSecretsReason = ''
  let blockedReason = ''

  if (target.docName === 'JournalEntry') {
    return { target, parts, effectivelyMasterOnly, updates, wrotePublic, wroteGm, skippedSecretsReason, blockedReason }
  }

  const wrapBlock = (inner, kind) =>
    `<div class="dw-entry dw-synced-block" data-dw-synced-entity="${escapeHtml(entityId)}" data-dw-synced-kind="${kind}">${inner}</div>`

  if (effectivelyMasterOnly && !allowMasterEntityToPublic) {
    // Master-only wiki entity: NEVER leak into player-visible field!
    const combinedGm = [parts.publicHtml, parts.gmOnlyHtml].filter(Boolean).join('\n')
    if (target.gmPath) {
      const existingGm = String(getPath(doc, target.gmPath) || '')
      updates[target.gmPath] = mergeSyncedHtml(existingGm, wrapBlock(combinedGm, 'gm'), entityId, mode)
      wroteGm = true
    } else if (target.supportsSecretSection && !target.hasPlayerOwner) {
      const existingPub = String(getPath(doc, target.publicPath) || '')
      const secretWrapped = `<section class="secret">${wrapBlock(combinedGm, 'gm')}</section>`
      updates[target.publicPath] = mergeSyncedHtml(existingPub, secretWrapped, entityId, mode)
      wroteGm = true
    } else {
      blockedReason = 'Эта сущность в Вики скрыта от игроков («Только мастер»), а выбранный лист принадлежит игроку и не имеет отдельного закрытого поля ГМ. Подтвердите галочку ниже, если действительно хотите записать её публичную часть игроку.'
      return { target, parts, effectivelyMasterOnly, updates, wrotePublic, wroteGm, skippedSecretsReason, blockedReason }
    }
  } else {
    // Player-visible entity (or GM explicitly confirmed publishing public part of master-only entity)
    let pubContent = parts.publicHtml
    if (target.plainText) {
      pubContent = htmlToPlainText(pubContent)
      const existing = String(getPath(doc, target.publicPath) || '')
      updates[target.publicPath] = mode === 'replace' || !existing.trim()
        ? pubContent
        : `${existing.trim()}\n\n${pubContent}`
      wrotePublic = Boolean(pubContent)
    } else {
      let blockToPut = wrapBlock(pubContent, 'public')
      if (includeSecrets && parts.gmOnlyHtml) {
        if (target.gmPath) {
          const existingGm = String(getPath(doc, target.gmPath) || '')
          updates[target.gmPath] = mergeSyncedHtml(existingGm, wrapBlock(parts.gmOnlyHtml, 'gm'), entityId, mode)
          wroteGm = true
        } else if (target.supportsSecretSection && !target.hasPlayerOwner) {
          blockToPut = wrapBlock(`${pubContent}\n<section class="secret">${parts.gmOnlyHtml}</section>`, 'public')
          wroteGm = true
        } else {
          skippedSecretsReason = 'Секреты мастера не добавлены, так как лист принадлежит игроку (владелец мог бы увидеть их в редакторе).'
        }
      }
      const existingPub = String(getPath(doc, target.publicPath) || '')
      updates[target.publicPath] = mergeSyncedHtml(existingPub, blockToPut, entityId, mode)
      wrotePublic = true
    }
  }

  if (updatePortrait) {
    const e = (dataset.entities || []).find((x) => x.id === entityId)
    const imgPath = e?.imageId ? dataset.imagePaths?.[e.imageId] : null
    if (imgPath) updates.img = imgPath
  }

  return { target, parts, effectivelyMasterOnly, updates, wrotePublic, wroteGm, skippedSecretsReason, blockedReason }
}

/**
 * Non-destructively merges a synced block into existing HTML:
 *  - `mode === 'replace'` replaces the entire field.
 *  - `mode === 'merge'` updates an existing block for the same `entityId` in-place, or appends it without touching user notes.
 */
export function mergeSyncedHtml(existingHtml, newBlockHtml, entityId, mode = 'merge') {
  const cleanExisting = String(existingHtml || '').trim()
  if (mode === 'replace' || !cleanExisting) return newBlockHtml

  // Try DOM replacement first (browser)
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(`<body>${cleanExisting}</body>`, 'text/html')
    const prev = doc.body.querySelector(`[data-dw-synced-entity="${CSS?.escape ? CSS.escape(entityId) : entityId}"]`)
    if (prev) {
      const parentSecret = prev.parentElement?.tagName === 'SECTION' && prev.parentElement.classList.contains('secret') ? prev.parentElement : null
      const tpl = new DOMParser().parseFromString(`<body>${newBlockHtml}</body>`, 'text/html')
      const replacement = tpl.body.firstElementChild
      if (replacement) {
        ;(parentSecret || prev).replaceWith(replacement)
        return doc.body.innerHTML.trim()
      }
    }
    return `${cleanExisting}\n${newBlockHtml}`
  }

  // Balanced block replacement fallback for Node tests
  const marker = `data-dw-synced-entity="${escapeHtml(entityId)}"`
  const idx = cleanExisting.indexOf(marker)
  if (idx >= 0) {
    const divStart = cleanExisting.lastIndexOf('<div', idx)
    if (divStart >= 0) {
      let depth = 0
      const tagRe = /<(\/?)div\b[^>]*>/gi
      tagRe.lastIndex = divStart
      let m
      let endPos = cleanExisting.length
      while ((m = tagRe.exec(cleanExisting)) !== null) {
        depth += m[1] === '/' ? -1 : 1
        if (depth === 0) { endPos = m.index + m[0].length; break }
      }
      return `${cleanExisting.slice(0, divStart)}${newBlockHtml}${cleanExisting.slice(endPos)}`.trim()
    }
  }
  return `${cleanExisting}\n${newBlockHtml}`
}

/** Actually writes the computed plan to a live Foundry Actor, Item, or JournalEntry. */
export async function applyEntityToFoundryDocument(dataset, entityId, doc, opts = {}) {
  if (!game.user?.isGM) throw new Error('Применение описаний к документам Foundry доступно только Мастеру.')
  const systemId = game.system?.id || ''
  const plan = buildFoundryUpdatePlan(dataset, entityId, doc, { ...opts, systemId })
  if (plan.blockedReason) throw new Error(plan.blockedReason)

  const e = (dataset.entities || []).find((x) => x.id === entityId)

  if (doc.documentName === 'JournalEntry') {
    const { target, parts, effectivelyMasterOnly } = plan
    const canWriteSecrets = opts.includeSecrets !== false && !target.hasPlayerOwner
    const pageName = e?.name || 'Вики сеттинга'
    const pageOwnershipDefault = effectivelyMasterOnly && !opts.allowMasterEntityToPublic
      ? (CONST.DOCUMENT_OWNERSHIP_LEVELS?.NONE ?? 0)
      : (CONST.DOCUMENT_OWNERSHIP_LEVELS?.INHERIT ?? -1)

    const pubPageHtml = `<div class="dw-entry dw-synced-block" data-dw-synced-entity="${escapeHtml(entityId)}">${
      effectivelyMasterOnly && !opts.allowMasterEntityToPublic
        ? [parts.publicHtml, parts.gmOnlyHtml].filter(Boolean).join('\n')
        : `${parts.publicHtml}${canWriteSecrets && parts.gmOnlyHtml ? `\n<section class="secret">${parts.gmOnlyHtml}</section>` : ''}`
    }</div>`

    const existingPage = doc.pages.find((p) => p.getFlag?.(MODULE_ID, 'entityId') === entityId)
    if (existingPage) {
      const nextContent = mergeSyncedHtml(existingPage.text?.content || '', pubPageHtml, entityId, opts.mode || 'merge')
      await existingPage.update({
        name: pageName,
        'text.content': nextContent,
        'ownership.default': pageOwnershipDefault,
      })
    } else {
      await doc.createEmbeddedDocuments('JournalEntryPage', [{
        name: pageName,
        type: 'text',
        title: { show: true, level: 1 },
        ownership: { default: pageOwnershipDefault },
        text: { content: pubPageHtml, format: 1 },
        flags: { [MODULE_ID]: { entityId, worldId: dataset.world?.id || '' } },
      }])
    }
    return { plan: { ...plan, wrotePublic: !effectivelyMasterOnly, wroteGm: effectivelyMasterOnly || (canWriteSecrets && Boolean(parts.gmOnlyHtml)) } }
  }

  if (Object.keys(plan.updates).length) {
    await doc.update(plan.updates)
  }
  return { plan }
}

/** Lists Foundry documents (Actors / Items / Journals) sorted with best name matches first. */
export function listFoundryTargets(collectionName, wikiEntityName = '', linkedUuid = '') {
  const coll = collectionName === 'Item' ? game.items : collectionName === 'JournalEntry' ? game.journal : game.actors
  const needle = String(wikiEntityName || '').toLowerCase().replace(/ё/g, 'е').trim()
  const items = [...(coll?.contents || [])].map((doc) => {
    const nameN = String(doc.name || '').toLowerCase().replace(/ё/g, 'е').trim()
    let score = 0
    if (linkedUuid && doc.uuid === linkedUuid) score = 200
    else if (needle && nameN === needle) score = 100
    else if (needle && (nameN.includes(needle) || needle.includes(nameN))) score = 50
    const own = inspectFoundryDocOwnership(doc)
    return {
      doc,
      id: doc.id,
      uuid: doc.uuid,
      name: doc.name,
      img: doc.img || '',
      type: doc.type || doc.documentName,
      folder: doc.folder?.name || '',
      hasPlayerOwner: own.hasPlayerOwner,
      hasPlayerObserver: own.hasPlayerObserver,
      ownerNames: own.ownerNames,
      score,
    }
  })
  items.sort((a, b) => b.score - a.score || byName(a, b))
  return items
}
