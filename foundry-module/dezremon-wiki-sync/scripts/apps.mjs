// Foundry VTT v12 Applications:
//  1. DezremonWikiBrowser  — main 2-pane Wiki browser with instant search, tags, hierarchy tree & GM sharing
//  2. DezremonEntityWindow — standalone popout card (also opened on players' screens via socket!)
//  3. DezremonConfigDialog — GM connection & display settings dialog

import {
  FIREBASE_CONFIG,
  MODULE_ID,
  SOCKET_NAME,
  getTypeDef,
  parseConnectionKey,
  parseWorldId,
  resolveEnabledTypes,
} from './constants.mjs'
import { exchangeRefreshToken, signInWithEmailPassword } from './firebase-rest.mjs'
import { escapeHtml } from './html-cleaner.mjs'
import {
  applyEntityToFoundryDocument,
  buildFoundryUpdatePlan,
  listFoundryTargets,
} from './foundry-apply.mjs'
import { exportEntityToJournal, exportWorldToJournals } from './journal-export.mjs'
import {
  buildFoundryCompendiumSnapshot,
  downloadJsonFile,
  findImportedFoundryActor,
  importPf2eNpcIntoFoundry,
} from './pf2e-npc-import.mjs'
import {
  buildEntityTree,
  buildSingleEntitySharePayload,
  filterEntities,
  getActiveTags,
  isPlayerVisibleRow,
  renderChatCardHtml,
  renderEntityHtml,
} from './renderer.mjs'
import {
  clearLocalCache,
  ensureEntityImagesPublic,
  ensureImageUploadedToFoundry,
  getActiveDataset,
  getGmCredentials,
  getLocalImageUrl,
  getRevealedIds,
  getSyncMeta,
  loadDataset,
  syncWorldFromWiki,
  toggleEntityRevealed,
} from './storage.mjs'

let browserInstance = null
let pf2eNpcDialogInstance = null
const popoutWindows = new Map() // entityId -> DezremonEntityWindow

/** Strictly checks whether the current user is the admin GM on a PF2e world with synced PF2e NPCs access. */
function canUsePf2eNpcImport(ds) {
  return Boolean(game.user?.isGM && game.system?.id === 'pf2e' && ds?.pf2eNpcsAccess === true)
}

function findLinkedPf2eNpc(ds, entityId) {
  if (!entityId || !canUsePf2eNpcImport(ds) || !Array.isArray(ds?.pf2eNpcs)) return null
  return ds.pf2eNpcs.find((n) => n && n.entityId === entityId) || null
}

function formatNpcImportNotice(npc, res) {
  const verb = res.updated ? 'обновлён' : 'создан'
  const parts = []
  if (res.stats?.resolvedAbilities) parts.push(`компенд. спос.: ${res.stats.resolvedAbilities}`)
  if (res.stats?.customAbilities) parts.push(`уник. спос.: ${res.stats.customAbilities}`)
  if (res.stats?.auras) parts.push(`аур: ${res.stats.auras}`)
  if (res.stats?.worldEffects) parts.push(`эффектов: ${res.stats.worldEffects}`)
  if (res.stats?.resolvedSpells) parts.push(`закл.: ${res.stats.resolvedSpells}`)
  if (res.stats?.resolvedEquipment) parts.push(`снаряж.: ${res.stats.resolvedEquipment}`)
  const suffix = parts.length ? ` (${parts.join(', ')})` : ''
  return `NPC «${npc.name}» (ур. ${npc.level ?? 0}) ${verb} в Foundry${suffix}.`
}

async function runExportFoundryPacksSnapshot() {
  if (!game.user?.isGM || game.system?.id !== 'pf2e') return
  ui.notifications.info('Сканирование кастомных компендиумов PF2e…')
  try {
    const snap = await buildFoundryCompendiumSnapshot({ includeSystemPacks: false })
    downloadJsonFile('foundry-pf2e-packs-snapshot.json', snap)
    const c = snap.counts
    ui.notifications.info(
      `Слепок сохранён (паков: ${snap.packs.length} — спос.: ${c.abilities}, закл.: ${c.spells}, предм.: ${c.equipment}, эфф.: ${c.effects}). Загрузите файл в ИИ-агенте на сайте.`,
    )
  } catch (err) {
    ui.notifications.error(`Ошибка экспорта слепка паков: ${err?.message || err}`)
  }
}

/** Wraps an HTML string into a trimmed jQuery root so html[0] is ALWAYS an HTMLElement (never a whitespace Text node). */
function makeRoot(htmlStr) {
  return $(String(htmlStr).trim())
}

/** Extracts the first Element node from a Foundry jQuery html wrapper safely. */
function rootEl(jq, fallbackEl = null) {
  if (!jq) return fallbackEl
  if (jq instanceof Element) return jq
  for (let i = 0; i < jq.length; i++) {
    if (jq[i]?.nodeType === 1) return jq[i]
  }
  return fallbackEl
}

function formatSyncTime(ts) {
  if (!ts) return 'не синхронизировано'
  try {
    return new Date(ts).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

/** Hydrates any master-only `<img data-dw-pending-img="id">` elements from GM's IndexedDB. */
async function hydratePendingImages(container, worldId) {
  if (!container || !worldId) return
  const imgs = container.querySelectorAll('img[data-dw-pending-img]')
  for (const img of imgs) {
    const imgId = img.getAttribute('data-dw-pending-img')
    if (!imgId) continue
    const url = await getLocalImageUrl(worldId, imgId)
    if (url) {
      img.setAttribute('src', url)
      img.setAttribute('data-dw-zoom', url)
      img.removeAttribute('data-dw-pending-img')
    } else {
      img.classList.add('dw-img-missing')
    }
  }
}

/** Opens Foundry's native ImagePopout (with optional share-to-players button for GM). */
export function openImageLightbox(src, title = '', { shareable = true } = {}) {
  if (!src) return
  const pop = new ImagePopout(src, { title, shareable })
  pop.render(true)
  return pop
}

/** Broadcasts a player-safe entity card to all or selected players via Foundry socket. */
export async function shareEntityToPlayers(entityId, targetUserIds = null) {
  if (!game.user?.isGM) return
  const dataset = await loadDataset()
  if (!dataset) {
    ui.notifications.warn('Сначала синхронизируйте мир с Вики.')
    return
  }
  const e = dataset.entities.find((x) => x.id === entityId)
  if (!e) return

  // Upload any GM-only images used in the readable body so players don't see broken images
  await ensureEntityImagesPublic(dataset, entityId)
  const stripInlineColors = game.settings.get(MODULE_ID, 'stripInlineColors') !== false
  const payload = buildSingleEntitySharePayload(dataset, entityId, { stripInlineColors })
  if (!payload) return

  game.socket.emit(SOCKET_NAME, {
    action: 'showEntity',
    payload,
    targetUserIds: Array.isArray(targetUserIds) && targetUserIds.length ? targetUserIds : null,
  })

  const who = Array.isArray(targetUserIds) && targetUserIds.length
    ? `выбранным игрокам (${targetUserIds.length})`
    : 'всем игрокам'
  ui.notifications.info(`Карточка «${e.name}» показана ${who} (секреты мастера скрыты).`)
}

/** Prompts the GM to choose specific players to show an entity card to. */
export function openSelectPlayersDialog(entityId, entityName) {
  const players = game.users.filter((u) => !u.isGM)
  if (!players.length) {
    ui.notifications.warn('В этом мире Foundry нет игроков.')
    return
  }
  const listHtml = players.map((u) => `
    <label class="dw-player-opt">
      <input type="checkbox" name="uid" value="${escapeHtml(u.id)}" ${u.active ? 'checked' : ''} />
      <span>${escapeHtml(u.name)}</span>
      <span class="dw-player-status ${u.active ? 'online' : ''}">${u.active ? 'онлайн' : 'офлайн'}</span>
    </label>
  `).join('')

  new Dialog({
    title: `Показать игрокам: ${entityName}`,
    content: `<div class="dw-dialog-body">
      <p>Выберите игроков, которым открыть карточку <b>${escapeHtml(entityName)}</b> (секреты мастера и приватные атрибуты всегда скрываются):</p>
      <div class="dw-player-list">${listHtml}</div>
    </div>`,
    buttons: {
      send: {
        icon: '<i class="fas fa-eye"></i>',
        label: 'Показать',
        callback: (html) => {
          const el = rootEl(html)
          const ids = el ? [...el.querySelectorAll('input[name="uid"]:checked')].map((x) => x.value) : []
          if (!ids.length) { ui.notifications.warn('Выберите хотя бы одного игрока.'); return }
          void shareEntityToPlayers(entityId, ids)
        },
      },
      cancel: { icon: '<i class="fas fa-times"></i>', label: 'Отмена' },
    },
    default: 'send',
  }).render(true)
}

/** Posts a compact player-safe entity card to Foundry Chat. */
export async function postEntityToChat(entityId, { whisper = false } = {}) {
  const dataset = await loadDataset()
  if (!dataset) return
  if (game.user?.isGM) await ensureEntityImagesPublic(dataset, entityId)
  const content = renderChatCardHtml(dataset, entityId)
  if (!content) return
  const stripInlineColors = game.settings.get(MODULE_ID, 'stripInlineColors') !== false
  const sharedPayload = buildSingleEntitySharePayload(dataset, entityId, { stripInlineColors })
  const msgData = {
    content,
    speaker: ChatMessage.getSpeaker({ alias: dataset.world?.name || 'Вики сеттинга' }),
    flags: sharedPayload ? { [MODULE_ID]: { sharedPayload } } : {},
  }
  if (whisper) {
    msgData.whisper = ChatMessage.getWhisperRecipients('GM').map((u) => u.id)
  }
  await ChatMessage.create(msgData)
  ui.notifications.info(whisper ? 'Карточка отправлена шёпотом Мастеру.' : 'Карточка отправлена в чат.')
}

// =====================================================================================
// 1. Standalone Entity Card Window (Popout & Player Shared View)
// =====================================================================================

export class DezremonEntityWindow extends Application {
  constructor({ entityId, sharedPayload = null, forcePlayerView = false } = {}) {
    const rid = (typeof foundry !== 'undefined' ? foundry?.utils?.randomID?.() : null) || Math.random().toString(36).slice(2, 10)
    super({ id: `dw-entity-${entityId || rid}` })
    this.entityId = entityId
    this.sharedPayload = sharedPayload
    this.forcePlayerView = forcePlayerView
  }

  static get defaultOptions() {
    const w = typeof window !== 'undefined' ? Math.max(540, Math.min(720, window.innerWidth - 120)) : 720
    const h = typeof window !== 'undefined' ? Math.max(440, Math.min(640, window.innerHeight - 100)) : 640
    return foundry.utils.mergeObject(super.defaultOptions, {
      classes: ['dw-app', 'dw-entity-win'],
      width: w,
      height: h,
      resizable: true,
      minimizable: true,
      popOut: true,
    })
  }

  get title() {
    if (this.sharedPayload?.name) return `${this.sharedPayload.name} — ${this.sharedPayload.worldName || 'Вики'}`
    const ds = getActiveDataset()
    const e = ds?.entities?.find((x) => x.id === this.entityId)
    return e ? `${e.name} — ${ds.world?.name || 'Вики'}` : 'Карточка сущности'
  }

  async _renderInner() {
    const isGM = Boolean(game.user?.isGM) && !this.forcePlayerView && !this.sharedPayload
    let bodyHtml = ''
    let entityName = this.sharedPayload?.name || ''
    let worldId = this.sharedPayload?.worldId || ''
    let hasImage = Boolean(this.sharedPayload?.imagePath)
    let imageSrc = this.sharedPayload?.imagePath || ''
    let siteHref = ''
    let linkedNpc = null
    let existingActor = null

    if (this.sharedPayload) {
      bodyHtml = this.sharedPayload.html
    } else {
      const ds = await loadDataset()
      const e = ds?.entities?.find((x) => x.id === this.entityId)
      if (!ds || !e) {
        bodyHtml = '<div class="dw-empty">Сущность недоступна или скрыта мастером.</div>'
      } else {
        entityName = e.name
        worldId = ds.world?.id || ''
        const stripInlineColors = game.settings.get(MODULE_ID, 'stripInlineColors') !== false
        bodyHtml = renderEntityHtml(ds, e.id, {
          includeSecrets: isGM,
          stripInlineColors,
        })
        imageSrc = e.imageId ? (ds.imagePaths?.[e.imageId] || '') : ''
        hasImage = Boolean(e.imageId)
        siteHref = `${(ds.siteUrl || FIREBASE_CONFIG.defaultSiteUrl).replace(/\/?$/, '/')}#/w/${ds.world.id}/e/${e.id}`
        if (isGM) {
          linkedNpc = findLinkedPf2eNpc(ds, e.id)
          if (linkedNpc) existingActor = findImportedFoundryActor(linkedNpc.id, linkedNpc.entityId)
        }
      }
    }

    const actions = isGM
      ? `<div class="dw-popout-bar">
          <button type="button" class="dw-btn dw-btn-primary" data-act="share-all"><i class="fas fa-eye"></i> Показать всем игрокам</button>
          <button type="button" class="dw-btn" data-act="share-pick"><i class="fas fa-user-check"></i> Выбрать игроков…</button>
          <button type="button" class="dw-btn" data-act="apply-foundry" title="Добавить описание в лист актёра, предмета или журнала Foundry"><i class="fas fa-user-edit"></i> В лист Foundry</button>
          ${linkedNpc ? `<button type="button" class="dw-btn dw-btn-pf2e" data-act="import-pf2e-npc" title="Создать/обновить автоматизированного актёра PF2e в Foundry"><i class="fas fa-dragon"></i> ${existingActor ? 'Обновить NPC' : 'Импорт NPC'} (ур. ${linkedNpc.level ?? 0})</button>` : ''}
          <button type="button" class="dw-btn" data-act="chat"><i class="fas fa-comment"></i> В чат</button>
          ${hasImage ? '<button type="button" class="dw-btn" data-act="image"><i class="fas fa-image"></i> Картинка</button>' : ''}
          ${siteHref ? `<a class="dw-btn" href="${escapeHtml(siteHref)}" target="_blank" rel="noopener"><i class="fas fa-external-link-alt"></i> На сайте</a>` : ''}
        </div>`
      : ''

    const wrapper = makeRoot(`<div class="dw-popout-root">${actions}<div class="dw-popout-scroll">${bodyHtml}</div></div>`)
    this._meta = { entityName, worldId, imageSrc, linkedNpcId: linkedNpc?.id || null }
    return wrapper
  }

  activateListeners(html) {
    super.activateListeners(html)
    const root = rootEl(html, this.element?.[0])
    if (!root) return

    void hydratePendingImages(root, this._meta?.worldId)

    root.querySelector('[data-act="share-all"]')?.addEventListener('click', () => void shareEntityToPlayers(this.entityId))
    root.querySelector('[data-act="share-pick"]')?.addEventListener('click', () => openSelectPlayersDialog(this.entityId, this._meta?.entityName || ''))
    root.querySelector('[data-act="apply-foundry"]')?.addEventListener('click', () => void openApplyToFoundryDialog(this.entityId, { playerPreview: this.forcePlayerView }))
    root.querySelector('[data-act="import-pf2e-npc"]')?.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget
      const ds = await loadDataset()
      const npc = findLinkedPf2eNpc(ds, this.entityId)
      if (!npc) return
      btn.disabled = true
      try {
        const res = await importPf2eNpcIntoFoundry(ds, npc, {
          ensureImagePath: ensureImageUploadedToFoundry,
          updateExisting: true,
          openSheet: true,
        })
        ui.notifications.info(formatNpcImportNotice(npc, res))
        this.render(false)
      } catch (err) {
        ui.notifications.error(`Ошибка импорта NPC: ${err?.message || err}`)
        btn.disabled = false
      }
    })
    root.querySelector('[data-act="chat"]')?.addEventListener('click', () => void postEntityToChat(this.entityId))
    root.querySelector('[data-act="image"]')?.addEventListener('click', async () => {
      const ds = await loadDataset()
      const e = ds?.entities?.find((x) => x.id === this.entityId)
      if (!e?.imageId) return
      const src = ds.imagePaths?.[e.imageId] || await getLocalImageUrl(ds.world.id, e.imageId)
      if (src) openImageLightbox(src, e.name, { shareable: Boolean(ds.imagePaths?.[e.imageId]) })
    })

    // Cross-links inside card
    root.addEventListener('click', (ev) => {
      const link = ev.target.closest('[data-dw-entity]')
      if (link) {
        ev.preventDefault()
        ev.stopPropagation()
        const targetId = link.getAttribute('data-dw-entity')
        if (targetId) void openEntityWindow(targetId)
        return
      }
      const img = ev.target.closest('img[data-dw-zoom]')
      if (img) {
        ev.preventDefault()
        ev.stopPropagation()
        openImageLightbox(img.getAttribute('data-dw-zoom'), img.getAttribute('alt') || this._meta?.entityName || '')
      }
    })
    root.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return
      const link = ev.target.closest('[data-dw-entity]')
      if (!link) return
      ev.preventDefault()
      const targetId = link.getAttribute('data-dw-entity')
      if (targetId) void openEntityWindow(targetId)
    })
  }

  async close(options) {
    popoutWindows.delete(this.entityId)
    return super.close(options)
  }
}

export async function openEntityWindow(entityId, { sharedPayload = null, forcePlayerView = false } = {}) {
  if (!sharedPayload) {
    const ds = await loadDataset()
    const found = ds?.entities?.find((x) => x.id === entityId)
    if (!found) {
      ui.notifications.warn('Эта карточка скрыта мастером или ещё не синхронизирована.')
      return null
    }
  }
  const existing = popoutWindows.get(entityId)
  if (existing && existing.rendered) {
    existing.sharedPayload = sharedPayload ?? existing.sharedPayload
    existing.render(true, { focus: true })
    return existing
  }
  const win = new DezremonEntityWindow({ entityId, sharedPayload, forcePlayerView })
  popoutWindows.set(entityId, win)
  win.render(true)
  return win
}

// =====================================================================================
// 2. Main Wiki Browser Window (2-Pane: Search + Tags + Hierarchy + Entity Reader)
// =====================================================================================

export class DezremonWikiBrowser extends Application {
  constructor() {
    super({ id: 'dezremon-wiki-browser' })
    this.query = ''
    this.activeType = 'all'
    this.selectedTags = new Set()
    this.tagsExpanded = false
    this.tagQuery = ''
    this.visibilityFilter = 'all' // 'all' | 'players' | 'master'
    this.viewMode = 'tree' // 'tree' | 'flat'
    this.playerPreview = false
    this.collapsedNodes = new Set()
    this.selectedEntityId = null
    this.history = []
    this.historyIdx = -1
    this.syncBusy = false
    this.syncText = ''
    this.syncPct = 0
  }

  static get defaultOptions() {
    const w = typeof window !== 'undefined' ? Math.max(720, Math.min(1080, window.innerWidth - 360)) : 1080
    const h = typeof window !== 'undefined' ? Math.max(520, Math.min(740, window.innerHeight - 100)) : 740
    return foundry.utils.mergeObject(super.defaultOptions, {
      classes: ['dw-app', 'dw-browser-win'],
      title: 'Вики сеттинга',
      width: w,
      height: h,
      resizable: true,
      minimizable: true,
      popOut: true,
    })
  }

  get title() {
    const ds = getActiveDataset()
    return ds?.world?.name ? `Вики — ${ds.world.name}` : 'Вики сеттинга'
  }

  async _renderInner() {
    const ds = await loadDataset()
    const isGM = Boolean(game.user?.isGM)
    const meta = getSyncMeta()

    if (!ds) {
      return makeRoot(`<div class="dw-browser-root dw-empty-state">
        <div class="dw-empty-box">
          <i class="fas fa-book-atlas dw-empty-ico"></i>
          <h2>Мир ещё не подключён</h2>
          ${isGM
            ? `<p>Подключите нужный мир из сервиса «Вики сеттинга» — модуль загрузит все включённые сущности (кроме шаблонов атрибутов, календарей, тегов и бросков кубов) с быстрым поиском и показом карточек игрокам.</p>
               <button type="button" class="dw-btn dw-btn-primary dw-btn-lg" data-act="open-config"><i class="fas fa-plug"></i> Подключить мир</button>`
            : '<p>Мастер ещё не синхронизировал Вики для этого мира Foundry.</p>'}
        </div>
      </div>`)
    }

    const html = `
      <div class="dw-browser-root">
        <header class="dw-topbar">
          <div class="dw-brand">
            <i class="fas fa-book-open"></i>
            <span class="dw-world-name">${escapeHtml(ds.world?.name || 'Вики')}</span>
            <span class="dw-sync-badge" title="Последняя синхронизация">${escapeHtml(formatSyncTime(meta.syncedAt || ds.syncedAt))}</span>
          </div>

          <div class="dw-search-box">
            <i class="fas fa-search"></i>
            <input type="search" class="dw-search-input" value="${escapeHtml(this.query)}" placeholder="Поиск по имени, псевдонимам, тегам, тексту… (/)" autocomplete="off" />
            <button type="button" class="dw-search-clear" title="Очистить поиск" style="${this.query ? '' : 'display:none'}"><i class="fas fa-times"></i></button>
          </div>

          <div class="dw-top-actions">
            ${isGM ? `
              ${canUsePf2eNpcImport(ds) && !this.playerPreview ? `
                <button type="button" class="dw-btn dw-btn-pf2e" data-act="pf2e-npcs" title="Импорт NPC Pathfinder 2e в Foundry и слепок кастомных паков">
                  <i class="fas fa-dragon"></i> NPC PF2e (${(ds.pf2eNpcs || []).length})
                </button>
              ` : ''}
              <button type="button" class="dw-btn ${this.playerPreview ? 'dw-btn-accent' : ''}" data-act="toggle-preview" title="Посмотреть глазами игрока (скрыть секреты)">
                <i class="fas ${this.playerPreview ? 'fa-eye-slash' : 'fa-eye'}"></i> ${this.playerPreview ? 'Глазами игрока' : 'Режим ГМ'}
              </button>
              <button type="button" class="dw-btn dw-btn-primary" data-act="sync" ${this.syncBusy ? 'disabled' : ''} title="Обновить данные из Вики">
                <i class="fas fa-sync-alt ${this.syncBusy ? 'fa-spin' : ''}"></i> Синхронизировать
              </button>
              <button type="button" class="dw-btn" data-act="export-journals" ${this.syncBusy ? 'disabled' : ''} title="Экспортировать все сущности в папки Журналов Foundry">
                <i class="fas fa-folder-plus"></i>
              </button>
              <button type="button" class="dw-btn" data-act="open-config" title="Настройки подключения к Вики">
                <i class="fas fa-cog"></i>
              </button>
            ` : `
              <button type="button" class="dw-btn" data-act="reload" title="Обновить данные">
                <i class="fas fa-sync-alt"></i> Обновить
              </button>
            `}
          </div>
        </header>

        <div class="dw-progress-bar" style="${this.syncBusy ? '' : 'display:none'}">
          <div class="dw-progress-fill" style="width:${this.syncPct}%"></div>
          <span class="dw-progress-text">${escapeHtml(this.syncText)}</span>
        </div>

        <div class="dw-filters-bar">
          <div class="dw-type-tabs" data-slot="types"></div>
          ${isGM && !this.playerPreview ? `
            <div class="dw-vis-seg" data-slot="vis">
              <button type="button" class="${this.visibilityFilter === 'all' ? 'on' : ''}" data-vis="all">Все</button>
              <button type="button" class="${this.visibilityFilter === 'players' ? 'on' : ''}" data-vis="players">Игрокам</button>
              <button type="button" class="${this.visibilityFilter === 'master' ? 'on' : ''}" data-vis="master">Мастеру</button>
            </div>
          ` : ''}
        </div>

        <div class="dw-tags-section" data-slot="tags-section">
          <div class="dw-tags-head">
            <span class="dw-tags-title"><i class="fas fa-tags"></i> Теги <span class="dw-tags-summary" data-slot="tags-summary"></span></span>
            <input type="search" class="dw-tag-search" value="${escapeHtml(this.tagQuery)}" placeholder="Фильтр тегов…" autocomplete="off" />
            <button type="button" class="dw-mini-pill dw-tag-reset-btn" data-act="reset-tags" style="display:none"><i class="fas fa-times"></i> Сбросить</button>
            <button type="button" class="dw-mini-pill" data-act="toggle-tags">
              <i class="fas fa-chevron-${this.tagsExpanded ? 'up' : 'down'}"></i> ${this.tagsExpanded ? 'Свернуть' : 'Развернуть'}
            </button>
          </div>
          <div class="dw-tags-bar ${this.tagsExpanded ? 'expanded' : ''}" data-slot="tags"></div>
        </div>

        <div class="dw-main-split">
          <aside class="dw-sidebar">
            <div class="dw-side-head">
              <span class="dw-side-count" data-slot="count">0</span>
              <div class="dw-side-tools">
                <button type="button" class="dw-mini-btn ${this.viewMode === 'tree' ? 'on' : ''}" data-mode="tree" title="Дерево иерархии"><i class="fas fa-sitemap"></i></button>
                <button type="button" class="dw-mini-btn ${this.viewMode === 'flat' ? 'on' : ''}" data-mode="flat" title="Плоский список"><i class="fas fa-list"></i></button>
              </div>
            </div>
            <div class="dw-side-list" data-slot="list"></div>
          </aside>

          <main class="dw-reader">
            <div class="dw-reader-bar" data-slot="reader-bar"></div>
            <div class="dw-reader-body" data-slot="reader-body"></div>
          </main>
        </div>
      </div>
    `
    return makeRoot(html)
  }

  activateListeners(html) {
    super.activateListeners(html)
    const root = rootEl(html, this.element?.[0])
    if (!root) return
    this._root = root

    const ds = getActiveDataset()
    root.querySelector('[data-act="open-config"]')?.addEventListener('click', () => openConfigDialog())
    if (!ds) return

    // Search input (live update without full Application re-render -> zero focus loss!)
    const searchInput = root.querySelector('.dw-search-input')
    const clearBtn = root.querySelector('.dw-search-clear')
    searchInput?.addEventListener('input', () => {
      this.query = searchInput.value
      if (clearBtn) clearBtn.style.display = this.query ? '' : 'none'
      this._refreshListAndTags()
    })
    clearBtn?.addEventListener('click', () => {
      this.query = ''
      if (searchInput) { searchInput.value = ''; searchInput.focus() }
      clearBtn.style.display = 'none'
      this._refreshListAndTags()
    })

    // Keyboard `/` to focus search inside browser
    root.addEventListener('keydown', (ev) => {
      if (ev.key === '/' && document.activeElement !== searchInput) {
        ev.preventDefault()
        searchInput?.focus()
        searchInput?.select()
      }
    })

    // Top bar actions
    root.querySelector('[data-act="pf2e-npcs"]')?.addEventListener('click', () => void openPf2eNpcDialog())
    root.querySelector('[data-act="toggle-preview"]')?.addEventListener('click', () => {
      this.playerPreview = !this.playerPreview
      this.render(false)
    })
    root.querySelector('[data-act="sync"]')?.addEventListener('click', () => void this.runSync())
    root.querySelector('[data-act="reload"]')?.addEventListener('click', async () => {
      await loadDataset({ forceReload: true })
      this.render(false)
    })
    root.querySelector('[data-act="export-journals"]')?.addEventListener('click', () => void this._confirmExportJournals())

    // Visibility filter
    root.querySelectorAll('[data-vis]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.visibilityFilter = btn.getAttribute('data-vis') || 'all'
        root.querySelectorAll('[data-vis]').forEach((b) => b.classList.toggle('on', b === btn))
        this._refreshListAndTags()
      })
    })

    // Tag section controls (expand/collapse, inline tag search, reset)
    const tagSearchInput = root.querySelector('.dw-tag-search')
    tagSearchInput?.addEventListener('input', () => {
      this.tagQuery = tagSearchInput.value
      if (this.tagQuery.trim() && !this.tagsExpanded) {
        this.tagsExpanded = true
        this._syncTagsExpandUi()
      }
      this._refreshTagsOnly()
    })
    root.querySelector('[data-act="toggle-tags"]')?.addEventListener('click', () => {
      this.tagsExpanded = !this.tagsExpanded
      this._syncTagsExpandUi()
      this._refreshTagsOnly()
    })
    root.querySelector('[data-act="reset-tags"]')?.addEventListener('click', () => {
      this.selectedTags.clear()
      this._refreshListAndTags()
    })

    // Tree / Flat toggle
    root.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.viewMode = btn.getAttribute('data-mode') || 'tree'
        root.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b === btn))
        this._refreshListAndTags()
      })
    })

    // Initial populate of dynamic slots
    this._refreshTypes()
    this._refreshListAndTags()
    if (!this.selectedEntityId) {
      const first = this._filteredEntities()[0]
      if (first) this.selectEntity(first.id, { pushHistory: true })
      else this._refreshReader()
    } else {
      this._refreshReader()
    }
  }

  _isGmView() {
    return Boolean(game.user?.isGM) && !this.playerPreview
  }

  _filteredEntities(ignoreType = false) {
    const ds = getActiveDataset()
    if (!ds) return []
    const isGmView = this._isGmView()
    return filterEntities(ds, {
      query: this.query,
      type: ignoreType ? 'all' : this.activeType,
      tagIds: [...this.selectedTags],
      visibilityFilter: isGmView ? this.visibilityFilter : 'players',
      revealedIds: getRevealedIds(),
    })
  }

  _refreshTypes() {
    const slot = this._root?.querySelector('[data-slot="types"]')
    const ds = getActiveDataset()
    if (!slot || !ds) return

    const types = resolveEnabledTypes(ds.world)
    const allAllowed = this._filteredEntities(true)
    const counts = new Map()
    for (const e of allAllowed) counts.set(e.type, (counts.get(e.type) || 0) + 1)

    const items = [
      `<button type="button" class="dw-type-tab ${this.activeType === 'all' ? 'on' : ''}" data-type="all">
        <i class="fas fa-layer-group"></i> Все <span class="dw-cnt">${allAllowed.length}</span>
      </button>`,
      ...types
        .filter((t) => (counts.get(t.key) || 0) > 0 || this.activeType === t.key)
        .map((t) => `<button type="button" class="dw-type-tab ${this.activeType === t.key ? 'on' : ''}" data-type="${escapeHtml(t.key)}" style="--dw-type-color:${escapeHtml(t.color)}">
          <i class="${escapeHtml(t.faIcon)}"></i> ${escapeHtml(t.plural)} <span class="dw-cnt">${counts.get(t.key) || 0}</span>
        </button>`),
    ]
    slot.innerHTML = items.join('')
    slot.querySelectorAll('[data-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeType = btn.getAttribute('data-type') || 'all'
        this._refreshTypes()
        this._refreshListAndTags()
      })
    })
  }

  _syncTagsExpandUi() {
    const bar = this._root?.querySelector('[data-slot="tags"]')
    const btn = this._root?.querySelector('[data-act="toggle-tags"]')
    if (bar) bar.classList.toggle('expanded', this.tagsExpanded)
    if (btn) {
      btn.innerHTML = `<i class="fas fa-chevron-${this.tagsExpanded ? 'up' : 'down'}"></i> ${this.tagsExpanded ? 'Свернуть' : 'Развернуть'}`
    }
  }

  _refreshTagsOnly() {
    const ds = getActiveDataset()
    const tagSec = this._root?.querySelector('[data-slot="tags-section"]')
    const tagSlot = this._root?.querySelector('[data-slot="tags"]')
    const sumSlot = this._root?.querySelector('[data-slot="tags-summary"]')
    const resetBtn = this._root?.querySelector('[data-act="reset-tags"]')
    if (!ds || !tagSec || !tagSlot) return

    const baseForTags = filterEntities(ds, {
      query: this.query,
      type: this.activeType,
      tagIds: [],
      visibilityFilter: this._isGmView() ? this.visibilityFilter : 'players',
      revealedIds: getRevealedIds(),
    })
    const activeTags = getActiveTags(ds, baseForTags)
    const activeMap = new Map(activeTags.map((t) => [t.id, t]))

    // Always keep selected tags visible even if current filter count is 0
    const allTags = [...activeTags]
    for (const selId of this.selectedTags) {
      if (!activeMap.has(selId) && ds.tagsById?.[selId]) {
        allTags.push({
          id: selId,
          name: ds.tagsById[selId].name,
          colour: ds.tagsById[selId].colour || '',
          count: 0,
        })
      }
    }

    if (!allTags.length) {
      tagSec.style.display = 'none'
      return
    }
    tagSec.style.display = ''

    const tq = String(this.tagQuery || '').trim().toLowerCase().replace(/ё/g, 'е')
    const filtered = allTags
      .filter((t) => this.selectedTags.has(t.id) || !tq || t.name.toLowerCase().replace(/ё/g, 'е').includes(tq))
      .sort((a, b) => Number(this.selectedTags.has(b.id)) - Number(this.selectedTags.has(a.id)) || b.count - a.count || a.name.localeCompare(b.name, 'ru'))

    if (sumSlot) {
      sumSlot.textContent = this.selectedTags.size
        ? `(${allTags.length} · выбрано ${this.selectedTags.size})`
        : `(${allTags.length})`
    }
    if (resetBtn) {
      resetBtn.style.display = this.selectedTags.size ? '' : 'none'
      resetBtn.innerHTML = `<i class="fas fa-times"></i> Сбросить (${this.selectedTags.size})`
    }

    if (!filtered.length) {
      tagSlot.innerHTML = '<span class="dw-tags-empty">Теги по запросу не найдены</span>'
      return
    }

    tagSlot.innerHTML = filtered.map((t) => {
      const isOn = this.selectedTags.has(t.id)
      const dot = t.colour ? `<span class="dw-tag-dot" style="background:${escapeHtml(t.colour)}"></span>` : ''
      return `<button type="button" class="dw-tag-chip ${isOn ? 'on' : ''}" data-filter-tag="${escapeHtml(t.id)}" aria-pressed="${isOn ? 'true' : 'false'}">
        ${isOn ? '<i class="fas fa-check dw-tag-chk"></i>' : dot}
        <span>#${escapeHtml(t.name)}</span>
        <span class="dw-cnt">${t.count}</span>
      </button>`
    }).join('')

    tagSlot.querySelectorAll('[data-filter-tag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tid = btn.getAttribute('data-filter-tag')
        if (!tid) return
        if (this.selectedTags.has(tid)) this.selectedTags.delete(tid)
        else this.selectedTags.add(tid)
        this._refreshListAndTags()
      })
    })
  }

  _refreshListAndTags() {
    const ds = getActiveDataset()
    if (!ds || !this._root) return
    this._refreshTypes()
    this._refreshTagsOnly()

    const list = this._filteredEntities(false)
    const countSlot = this._root.querySelector('[data-slot="count"]')
    if (countSlot) countSlot.textContent = `Найдено: ${list.length}`

    // Sidebar list / tree
    const listSlot = this._root.querySelector('[data-slot="list"]')
    if (!listSlot) return
    if (!list.length) {
      listSlot.innerHTML = '<div class="dw-side-empty">Ничего не нашлось.</div>'
      return
    }

    const revealed = new Set(getRevealedIds())
    const isGmView = this._isGmView()
    const pf2eNpcByEnt = new Map()
    if (isGmView && canUsePf2eNpcImport(ds)) {
      for (const n of ds.pf2eNpcs || []) {
        if (n?.entityId) pf2eNpcByEnt.set(n.entityId, n)
      }
    }
    const renderItem = (e, depth = 0, hasKids = false) => {
      const def = getTypeDef(e.type, ds.world?.customTypes)
      const thumb = e.imageId ? (ds.imageMetas?.[e.imageId]?.thumb || ds.imagePaths?.[e.imageId] || '') : ''
      const isSecret = !isPlayerVisibleRow(e)
      const isRev = isSecret && revealed.has(e.id)
      const collapsed = this.collapsedNodes.has(e.id)
      const indent = depth * 14
      const linkedNpc = pf2eNpcByEnt.get(e.id)
      return `
        <div class="dw-row ${this.selectedEntityId === e.id ? 'on' : ''}" data-select-id="${escapeHtml(e.id)}" style="padding-left:${8 + indent}px">
          ${hasKids
            ? `<button type="button" class="dw-chev" data-toggle-node="${escapeHtml(e.id)}" title="Свернуть/развернуть"><i class="fas fa-chevron-${collapsed ? 'right' : 'down'}"></i></button>`
            : '<span class="dw-chev-sp"></span>'}
          ${thumb
            ? `<img class="dw-row-thumb" src="${escapeHtml(thumb)}" alt="" loading="lazy" />`
            : `<span class="dw-row-ico" style="color:${escapeHtml(def.color)}"><i class="${escapeHtml(def.faIcon)}"></i></span>`}
          <div class="dw-row-text">
            <div class="dw-row-name">${escapeHtml(e.name)}</div>
            <div class="dw-row-sub">${escapeHtml(e.kind || def.label)}</div>
          </div>
          ${linkedNpc ? `<span class="dw-badge-pf2e" title="Привязан чарник PF2e NPC (ур. ${linkedNpc.level ?? 0})">PF2e ${linkedNpc.level ?? 0}</span>` : ''}
          ${isGmView && isSecret ? `<span class="dw-row-lock ${isRev ? 'revealed' : ''}" title="${isRev ? 'Открыто игрокам в Foundry' : 'Только мастер'}"><i class="fas ${isRev ? 'fa-eye' : 'fa-lock'}"></i></span>` : ''}
        </div>
      `
    }

    const useTree = this.viewMode === 'tree' && !this.query.trim()
    let rowsHtml = ''
    if (useTree) {
      const tree = buildEntityTree(list)
      const walkHtml = (nodes) => {
        for (const node of nodes) {
          const hasKids = node.children.length > 0
          rowsHtml += renderItem(node.entity, node.depth, hasKids)
          if (hasKids && !this.collapsedNodes.has(node.entity.id)) {
            walkHtml(node.children)
          }
        }
      }
      walkHtml(tree)
    } else {
      rowsHtml = list.map((e) => renderItem(e, 0, false)).join('')
    }

    listSlot.innerHTML = rowsHtml
    listSlot.querySelectorAll('[data-toggle-node]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation()
        const id = btn.getAttribute('data-toggle-node')
        if (!id) return
        if (this.collapsedNodes.has(id)) this.collapsedNodes.delete(id)
        else this.collapsedNodes.add(id)
        this._refreshListAndTags()
      })
    })
    listSlot.querySelectorAll('[data-select-id]').forEach((row) => {
      row.addEventListener('click', () => {
        const id = row.getAttribute('data-select-id')
        if (id) this.selectEntity(id, { pushHistory: true })
      })
    })
  }

  selectEntity(entityId, { pushHistory = true } = {}) {
    const ds = getActiveDataset()
    if (!ds) return
    const exists = ds.entities.some((e) => e.id === entityId)
    if (!exists) {
      ui.notifications.warn('Эта сущность недоступна или исключена из синхронизации.')
      return
    }
    this.selectedEntityId = entityId
    if (pushHistory) {
      if (this.history[this.historyIdx] !== entityId) {
        this.history = this.history.slice(0, this.historyIdx + 1)
        this.history.push(entityId)
        this.historyIdx = this.history.length - 1
      }
    }
    this._root?.querySelectorAll('[data-select-id]').forEach((r) => {
      r.classList.toggle('on', r.getAttribute('data-select-id') === entityId)
    })
    this._refreshReader()
  }

  _refreshReader() {
    const barSlot = this._root?.querySelector('[data-slot="reader-bar"]')
    const bodySlot = this._root?.querySelector('[data-slot="reader-body"]')
    const ds = getActiveDataset()
    if (!barSlot || !bodySlot || !ds) return

    const e = ds.entities.find((x) => x.id === this.selectedEntityId)
    if (!e) {
      barSlot.innerHTML = ''
      bodySlot.innerHTML = '<div class="dw-empty">Выберите сущность слева или введите запрос в поиск.</div>'
      return
    }

    const isGm = Boolean(game.user?.isGM)
    const isGmView = this._isGmView()
    const revealed = new Set(getRevealedIds())
    const isMasterOnly = !isPlayerVisibleRow(e)
    const isRev = revealed.has(e.id)
    const siteHref = `${(ds.siteUrl || FIREBASE_CONFIG.defaultSiteUrl).replace(/\/?$/, '/')}#/w/${ds.world.id}/e/${e.id}`
    const linkedNpc = isGmView ? findLinkedPf2eNpc(ds, e.id) : null
    const existingNpcActor = linkedNpc ? findImportedFoundryActor(linkedNpc.id, linkedNpc.entityId) : null

    // Breadcrumbs
    const byId = new Map(ds.entities.map((x) => [x.id, x]))
    const crumbs = []
    let cur = e.parentId ? byId.get(e.parentId) : null
    const seen = new Set([e.id])
    while (cur && !seen.has(cur.id) && crumbs.length < 4) {
      seen.add(cur.id)
      crumbs.unshift(`<span class="dw-crumb" role="button" tabindex="0" data-dw-entity="${escapeHtml(cur.id)}">${escapeHtml(cur.name)}</span>`)
      cur = cur.parentId ? byId.get(cur.parentId) : null
    }
    const def = getTypeDef(e.type, ds.world?.customTypes)
    const crumbsHtml = [
      `<span class="dw-crumb-type">${escapeHtml(def.plural)}</span>`,
      ...crumbs,
      `<span class="dw-crumb-cur">${escapeHtml(e.name)}</span>`,
    ].join(' <span class="dw-crumb-sep">›</span> ')

    barSlot.innerHTML = `
      <div class="dw-reader-nav">
        <button type="button" class="dw-mini-btn" data-nav="back" ${this.historyIdx <= 0 ? 'disabled' : ''} title="Назад"><i class="fas fa-arrow-left"></i></button>
        <button type="button" class="dw-mini-btn" data-nav="fwd" ${this.historyIdx >= this.history.length - 1 ? 'disabled' : ''} title="Вперёд"><i class="fas fa-arrow-right"></i></button>
        <div class="dw-crumbs">${crumbsHtml}</div>
      </div>
      <div class="dw-reader-actions">
        ${isGm ? `
          <button type="button" class="dw-btn dw-btn-primary" data-ent-act="share-all" title="Открыть эту карточку на экранах всех игроков (без секретов)">
            <i class="fas fa-eye"></i> Показать игрокам
          </button>
          <button type="button" class="dw-btn" data-ent-act="share-pick" title="Показать выбранным игрокам">
            <i class="fas fa-user-check"></i>
          </button>
          <button type="button" class="dw-btn" data-ent-act="apply-foundry" title="Добавить описание в лист персонажа, НПС, предмета или журнала Foundry">
            <i class="fas fa-user-edit"></i> В лист Foundry
          </button>
          ${linkedNpc ? `
            <button type="button" class="dw-btn dw-btn-pf2e" data-ent-act="import-pf2e-npc" title="Создать/обновить автоматизированного актёра PF2e в Foundry со способностями, аурами, атаками и артом">
              <i class="fas fa-dragon"></i> ${existingNpcActor ? 'Обновить NPC' : 'Импорт NPC'} (ур. ${linkedNpc.level ?? 0})
            </button>
          ` : ''}
          <button type="button" class="dw-btn" data-ent-act="chat" title="Отправить карточку в чат Foundry">
            <i class="fas fa-comment"></i> В чат
          </button>
          ${e.imageId ? '<button type="button" class="dw-btn" data-ent-act="image" title="Открыть/показать изображение"><i class="fas fa-image"></i></button>' : ''}
          ${isMasterOnly ? `
            <button type="button" class="dw-btn ${isRev ? 'dw-btn-accent' : ''}" data-ent-act="toggle-reveal" title="${isRev ? 'Скрыть обратно от игроков в окне Вики' : 'Открыть игрокам в их окне Вики (без секретных блоков)'}">
              <i class="fas ${isRev ? 'fa-lock-open' : 'fa-lock'}"></i> ${isRev ? 'Видно игрокам' : 'Открыть игрокам'}
            </button>
          ` : ''}
          <button type="button" class="dw-btn" data-ent-act="to-journal" title="Создать/обновить Журнал в Foundry">
            <i class="fas fa-book-medical"></i>
          </button>
        ` : ''}
        <button type="button" class="dw-btn" data-ent-act="popout" title="Открыть в отдельном окне">
          <i class="fas fa-external-link-square-alt"></i>
        </button>
        <a class="dw-btn" href="${escapeHtml(siteHref)}" target="_blank" rel="noopener" title="Открыть на сайте Вики">
          <i class="fas fa-globe"></i>
        </a>
      </div>
    `

    const stripInlineColors = game.settings.get(MODULE_ID, 'stripInlineColors') !== false
    bodySlot.innerHTML = renderEntityHtml(ds, e.id, {
      includeSecrets: isGmView,
      stripInlineColors,
    })
    bodySlot.scrollTop = 0
    void hydratePendingImages(bodySlot, ds.world?.id)

    // Wire toolbar buttons
    barSlot.querySelector('[data-nav="back"]')?.addEventListener('click', () => {
      if (this.historyIdx > 0) { this.historyIdx--; this.selectEntity(this.history[this.historyIdx], { pushHistory: false }) }
    })
    barSlot.querySelector('[data-nav="fwd"]')?.addEventListener('click', () => {
      if (this.historyIdx < this.history.length - 1) { this.historyIdx++; this.selectEntity(this.history[this.historyIdx], { pushHistory: false }) }
    })
    barSlot.querySelectorAll('[data-dw-entity]').forEach((a) => {
      a.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); this.selectEntity(a.getAttribute('data-dw-entity')) })
    })
    barSlot.querySelector('[data-ent-act="share-all"]')?.addEventListener('click', () => void shareEntityToPlayers(e.id))
    barSlot.querySelector('[data-ent-act="share-pick"]')?.addEventListener('click', () => openSelectPlayersDialog(e.id, e.name))
    barSlot.querySelector('[data-ent-act="apply-foundry"]')?.addEventListener('click', () => void openApplyToFoundryDialog(e.id, { playerPreview: this.playerPreview }))
    barSlot.querySelector('[data-ent-act="import-pf2e-npc"]')?.addEventListener('click', async (ev) => {
      if (!linkedNpc) return
      const btn = ev.currentTarget
      btn.disabled = true
      try {
        const res = await importPf2eNpcIntoFoundry(ds, linkedNpc, {
          ensureImagePath: ensureImageUploadedToFoundry,
          updateExisting: true,
          openSheet: true,
        })
        ui.notifications.info(formatNpcImportNotice(linkedNpc, res))
        this._refreshReader()
        if (pf2eNpcDialogInstance?.rendered) pf2eNpcDialogInstance.render(false)
      } catch (err) {
        ui.notifications.error(`Ошибка импорта NPC: ${err?.message || err}`)
        btn.disabled = false
      }
    })
    barSlot.querySelector('[data-ent-act="chat"]')?.addEventListener('click', () => void postEntityToChat(e.id))
    barSlot.querySelector('[data-ent-act="popout"]')?.addEventListener('click', () => void openEntityWindow(e.id, { forcePlayerView: this.playerPreview }))
    barSlot.querySelector('[data-ent-act="image"]')?.addEventListener('click', async () => {
      if (!e.imageId) return
      const src = ds.imagePaths?.[e.imageId] || await getLocalImageUrl(ds.world.id, e.imageId)
      if (src) openImageLightbox(src, e.name, { shareable: Boolean(ds.imagePaths?.[e.imageId]) })
    })
    barSlot.querySelector('[data-ent-act="toggle-reveal"]')?.addEventListener('click', async () => {
      const nowRev = await toggleEntityRevealed(e.id)
      ui.notifications.info(nowRev ? `«${e.name}» теперь видно игрокам в окне Вики (секреты скрыты).` : `«${e.name}» снова скрыто от игроков.`)
      this._refreshListAndTags()
      this._refreshReader()
    })
    barSlot.querySelector('[data-ent-act="to-journal"]')?.addEventListener('click', async () => {
      try {
        const j = await exportEntityToJournal(ds, e.id, { includeSecrets: isGmView })
        ui.notifications.info(`Журнал «${j.name}» создан/обновлён в Foundry.`)
        j.sheet?.render(true)
      } catch (err) {
        ui.notifications.error(`Ошибка экспорта в журнал: ${err?.message || err}`)
      }
    })

    // Wire cross-links, tag pills, and image zoom inside body
    bodySlot.onclick = (ev) => {
      const link = ev.target.closest('[data-dw-entity]')
      if (link) {
        ev.preventDefault()
        ev.stopPropagation()
        const targetId = link.getAttribute('data-dw-entity')
        if (targetId) this.selectEntity(targetId, { pushHistory: true })
        return
      }
      const tagBtn = ev.target.closest('[data-dw-tag]')
      if (tagBtn) {
        ev.preventDefault()
        ev.stopPropagation()
        const tid = tagBtn.getAttribute('data-dw-tag')
        if (tid) {
          this.selectedTags.add(tid)
          this._refreshListAndTags()
        }
        return
      }
      const img = ev.target.closest('img[data-dw-zoom]')
      if (img) {
        ev.preventDefault()
        ev.stopPropagation()
        openImageLightbox(img.getAttribute('data-dw-zoom'), img.getAttribute('alt') || e.name)
      }
    }
    bodySlot.onkeydown = (ev) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return
      const link = ev.target.closest('[data-dw-entity]')
      if (!link) return
      ev.preventDefault()
      const targetId = link.getAttribute('data-dw-entity')
      if (targetId) this.selectEntity(targetId, { pushHistory: true })
    }
  }

  async runSync() {
    if (this.syncBusy) return
    this.syncBusy = true
    this.syncPct = 2
    this.syncText = 'Подключение…'
    this._updateProgressUi()
    try {
      const ds = await syncWorldFromWiki({
        onProgress: (text, pct) => {
          this.syncText = text
          this.syncPct = pct
          this._updateProgressUi()
        },
      })
      ui.notifications.info(`Синхронизация завершена: загружено ${ds.entities.length} сущностей мира «${ds.world.name}».`)
      this.syncBusy = false
      this.render(false)
      if (pf2eNpcDialogInstance?.rendered) pf2eNpcDialogInstance.render(false)
    } catch (err) {
      ui.notifications.error(String(err?.message || err))
    } finally {
      this.syncBusy = false
      this._updateProgressUi()
    }
  }

  _updateProgressUi() {
    const bar = this._root?.querySelector('.dw-progress-bar')
    if (bar) {
      bar.style.display = this.syncBusy ? '' : 'none'
      const fill = bar.querySelector('.dw-progress-fill')
      const txt = bar.querySelector('.dw-progress-text')
      if (fill) fill.style.width = `${this.syncPct}%`
      if (txt) txt.textContent = this.syncText
    }
    const syncBtn = this._root?.querySelector('[data-act="sync"]')
    if (syncBtn) {
      syncBtn.disabled = this.syncBusy
      const ico = syncBtn.querySelector('i')
      if (ico) ico.classList.toggle('fa-spin', this.syncBusy)
    }
  }

  async _confirmExportJournals() {
    const ds = getActiveDataset()
    if (!ds) return
    new Dialog({
      title: 'Экспорт мира в Журналы Foundry',
      content: `<div class="dw-dialog-body">
        <p>Создать/обновить вложенные папки в Журналах Foundry для всех <b>${ds.entities.length}</b> сущностей мира «${escapeHtml(ds.world.name)}»?</p>
        <p class="notes">Ваши существующие несвязанные журналы и папки затронуты не будут. Повторный экспорт обновит созданные модулем журналы.</p>
        <label class="dw-check"><input type="checkbox" id="dw-exp-sec" /> Включить секреты мастера внутрь текста журналов</label>
      </div>`,
      buttons: {
        go: {
          icon: '<i class="fas fa-folder-plus"></i>',
          label: 'Экспортировать',
          callback: async (html) => {
            const el = rootEl(html)
            const includeSecrets = Boolean(el?.querySelector('#dw-exp-sec')?.checked)
            this.syncBusy = true
            this.syncPct = 0
            this.syncText = 'Экспорт в журналы Foundry…'
            this._updateProgressUi()
            try {
              const res = await exportWorldToJournals(ds, {
                includeSecrets,
                onProgress: (text, done, total) => {
                  this.syncText = text
                  this.syncPct = Math.round((done / Math.max(1, total)) * 100)
                  this._updateProgressUi()
                },
              })
              ui.notifications.info(`Готово! В папку «${res.rootFolderName}» экспортировано журналов: ${res.count}.`)
            } catch (err) {
              ui.notifications.error(`Ошибка экспорта: ${err?.message || err}`)
            } finally {
              this.syncBusy = false
              this._updateProgressUi()
            }
          },
        },
        cancel: { icon: '<i class="fas fa-times"></i>', label: 'Отмена' },
      },
      default: 'go',
    }).render(true)
  }
}

export function openWikiBrowser({ entityId = null } = {}) {
  const isGM = Boolean(game.user?.isGM)
  if (!isGM && !game.settings.get(MODULE_ID, 'allowPlayersBrowse')) {
    ui.notifications.warn('Мастер отключил просмотр Вики для игроков.')
    return null
  }
  if (!browserInstance) browserInstance = new DezremonWikiBrowser()
  if (entityId) browserInstance.selectedEntityId = entityId
  browserInstance.render(true, { focus: true })
  return browserInstance
}

export function refreshOpenBrowser() {
  if (browserInstance?.rendered) browserInstance.render(false)
  if (pf2eNpcDialogInstance?.rendered) pf2eNpcDialogInstance.render(false)
}

// =====================================================================================
// 3. GM Connection & Sync Settings Dialog
// =====================================================================================

export class DezremonConfigDialog extends FormApplication {
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      id: 'dezremon-wiki-config',
      classes: ['dw-app', 'dw-config-win'],
      title: 'Подключение к Вики сеттинга',
      width: 560,
      height: 'auto',
      closeOnSubmit: false,
      resizable: true,
    })
  }

  async _renderInner() {
    const rawKey = String(game.settings.get(MODULE_ID, 'connectionKey') || '')
    const worldId = String(game.settings.get(MODULE_ID, 'worldId') || '')
    const hasRefresh = Boolean(String(game.settings.get(MODULE_ID, 'refreshToken') || '').trim() || parseConnectionKey(rawKey)?.refreshToken)
    const stripInlineColors = game.settings.get(MODULE_ID, 'stripInlineColors') !== false
    const allowPlayersBrowse = game.settings.get(MODULE_ID, 'allowPlayersBrowse') !== false
    const meta = getSyncMeta()
    const activeDs = getActiveDataset()
    const showPf2eAdminTools = canUsePf2eNpcImport(activeDs)

    const $form = makeRoot(`
      <form class="dw-config-form" onsubmit="return false">
        <div class="dw-cfg-card">
          <h3><i class="fas fa-key"></i> Способ 1 (рекомендуемый) — Ключ подключения из Вики</h3>
          <p class="dw-cfg-hint">Откройте нужный мир в Вики → <b>Настройки мира → Foundry VTT</b> → нажмите <b>«Скопировать ключ»</b> и вставьте сюда. Работает с Google-аккаунтом и почтой; ключ хранится локально только в браузере Мастера.</p>
          <textarea name="connectionKey" rows="3" placeholder="dwf1:eyJ3aWQiOi..." autocomplete="off">${escapeHtml(rawKey)}</textarea>
        </div>

        <details class="dw-cfg-card" ${!rawKey && worldId ? 'open' : ''}>
          <summary><i class="fas fa-sliders-h"></i> Способ 2 — ID мира / ссылка (и вход по Email + паролю)</summary>
          <div class="dw-cfg-grid">
            <label>
              <span>ID мира или ссылка из адресной строки Вики</span>
              <input type="text" name="worldId" value="${escapeHtml(worldId)}" placeholder="Например: https://solarvonbro.github.io/dezremon-wiki/#/w/AbCdEf..." />
            </label>
            <label>
              <span>Email от Вики (оставьте пустым для открытого мира)</span>
              <input type="email" name="email" value="" placeholder="name@example.com" autocomplete="username" />
            </label>
            <label>
              <span>Пароль (используется один раз для получения токена, не сохраняется)</span>
              <input type="password" name="password" value="" placeholder="${hasRefresh ? '•••••• (токен уже сохранён)' : 'Пароль'}" autocomplete="current-password" />
            </label>
          </div>
        </details>

        <div class="dw-cfg-card">
          <h3><i class="fas fa-paint-brush"></i> Отображение и доступ</h3>
          <label class="dw-check">
            <input type="checkbox" name="stripInlineColors" ${stripInlineColors ? 'checked' : ''} />
            <span>Убирать инлайн-цвета текста и фона (чтобы текст не менял цвет в светлых/тёмных темах Foundry)</span>
          </label>
          <label class="dw-check">
            <input type="checkbox" name="allowPlayersBrowse" ${allowPlayersBrowse ? 'checked' : ''} />
            <span>Разрешить игрокам открывать окно Вики (только публичные и общие сущности, без секретов)</span>
          </label>
        </div>

        <div class="dw-cfg-status" data-slot="status">
          ${meta.worldName ? `Последняя синхронизация: <b>${escapeHtml(meta.worldName)}</b> (${meta.entityCount || 0} сущностей · ${escapeHtml(formatSyncTime(meta.syncedAt))})` : 'Синхронизация ещё не запускалась.'}
        </div>

        ${showPf2eAdminTools ? `
          <div class="dw-cfg-card">
            <h3><i class="fas fa-dragon"></i> PF2e NPC Studio (кастомные паки Foundry)</h3>
            <p class="dw-cfg-hint">Выгрузите JSON-слепок ваших установленных кастомных/хоумбрю компендиумов PF2e (например, <code>dezremon-materialy-test</code>) и загрузите его во вкладке «API» ИИ-агента на сайте, чтобы агент знал точные UUID ваших способностей и предметов.</p>
            <div class="dw-cfg-footer">
              <button type="button" class="dw-btn dw-btn-pf2e" data-act="export-pf2e-packs"><i class="fas fa-download"></i> Скачать слепок паков PF2e (JSON)</button>
              <button type="button" class="dw-btn" data-act="open-pf2e-npcs"><i class="fas fa-users-cog"></i> Импорт NPC (${(activeDs?.pf2eNpcs || []).length})</button>
            </div>
          </div>
        ` : ''}

        <div class="dw-cfg-footer">
          <button type="button" class="dw-btn dw-btn-primary" data-act="save-sync"><i class="fas fa-sync-alt"></i> Сохранить и синхронизировать</button>
          <button type="button" class="dw-btn" data-act="save-only"><i class="fas fa-save"></i> Сохранить</button>
          <button type="button" class="dw-btn dw-btn-danger" data-act="clear-cache" title="Очистить локальный кэш IndexedDB"><i class="fas fa-trash"></i> Очистить кэш</button>
        </div>
      </form>
    `)
    this.form = $form[0]
    return $form
  }

  activateListeners(html) {
    super.activateListeners(html)
    const root = rootEl(html, this.form)
    if (!root) return
    root.addEventListener('submit', (ev) => {
      ev.preventDefault()
      ev.stopPropagation()
      void this._save(true)
    })
    root.querySelector('[data-act="save-sync"]')?.addEventListener('click', (ev) => {
      ev.preventDefault()
      void this._save(true)
    })
    root.querySelector('[data-act="save-only"]')?.addEventListener('click', (ev) => {
      ev.preventDefault()
      void this._save(false)
    })
    root.querySelector('[data-act="clear-cache"]')?.addEventListener('click', async (ev) => {
      ev.preventDefault()
      await clearLocalCache()
      ui.notifications.info('Локальный кэш Вики очищен.')
    })
    root.querySelector('[data-act="export-pf2e-packs"]')?.addEventListener('click', (ev) => {
      ev.preventDefault()
      void runExportFoundryPacksSnapshot()
    })
    root.querySelector('[data-act="open-pf2e-npcs"]')?.addEventListener('click', (ev) => {
      ev.preventDefault()
      void openPf2eNpcDialog()
    })
  }

  async _updateObject(_event, _formData) {
    await this._save(true)
  }

  async _save(andSync) {
    const form = this.form || this.element?.[0]?.querySelector('form')
    if (!form) return
    const statusEl = form.querySelector('[data-slot="status"]')
    const setStatus = (msg) => { if (statusEl) statusEl.innerHTML = msg }

    const rawKey = String(form.querySelector('[name="connectionKey"]')?.value || '').trim()
    const rawWorld = String(form.querySelector('[name="worldId"]')?.value || '').trim()
    const email = String(form.querySelector('[name="email"]')?.value || '').trim()
    const password = String(form.querySelector('[name="password"]')?.value || '')
    const stripInlineColors = Boolean(form.querySelector('[name="stripInlineColors"]')?.checked)
    const allowPlayersBrowse = Boolean(form.querySelector('[name="allowPlayersBrowse"]')?.checked)

    try {
      if (rawKey) {
        const parsed = parseConnectionKey(rawKey)
        if (!parsed) throw new Error('Неверный формат ключа подключения (должен начинаться с dwf1:).')
        setStatus('Проверка ключа…')
        if (parsed.refreshToken) await exchangeRefreshToken(parsed.refreshToken)
        await game.settings.set(MODULE_ID, 'connectionKey', rawKey)
        await game.settings.set(MODULE_ID, 'worldId', parsed.worldId)
        await game.settings.set(MODULE_ID, 'siteUrl', parsed.siteUrl)
      } else {
        await game.settings.set(MODULE_ID, 'connectionKey', '')
        const wid = parseWorldId(rawWorld)
        if (rawWorld && !wid) throw new Error('Не удалось распознать ID мира.')
        await game.settings.set(MODULE_ID, 'worldId', wid)
        if (email && password) {
          setStatus('Авторизация по Email…')
          const auth = await signInWithEmailPassword(email, password)
          await game.settings.set(MODULE_ID, 'refreshToken', auth.refreshToken)
        }
      }

      await game.settings.set(MODULE_ID, 'stripInlineColors', stripInlineColors)
      await game.settings.set(MODULE_ID, 'allowPlayersBrowse', allowPlayersBrowse)

      if (!andSync) {
        ui.notifications.info('Настройки подключения сохранены.')
        setStatus('Настройки сохранены.')
        refreshOpenBrowser()
        return
      }

      const ds = await syncWorldFromWiki({
        onProgress: (txt, pct) => setStatus(`<i class="fas fa-spinner fa-spin"></i> ${escapeHtml(txt)} (${pct}%)`),
      })
      ui.notifications.info(`Мир «${ds.world.name}» синхронизирован (${ds.entities.length} сущностей)!`)
      this.close()
      openWikiBrowser()
      refreshOpenBrowser()
    } catch (err) {
      const msg = String(err?.message || err)
      setStatus(`<span class="dw-err">${escapeHtml(msg)}</span>`)
      ui.notifications.error(msg)
    }
  }
}

export function openConfigDialog() {
  if (!game.user?.isGM) return
  new DezremonConfigDialog().render(true)
}

// =====================================================================================
// 4. Apply Wiki Description to a Foundry Actor / Item / Journal Dialog
// =====================================================================================

export class DezremonApplyDialog extends Application {
  constructor({ dataset, entityId, playerPreview = false } = {}) {
    super({ id: `dw-apply-${entityId}` })
    this.dataset = dataset
    this.entityId = entityId
    this.entity = (dataset?.entities || []).find((x) => x.id === entityId) || null
    this.playerPreview = Boolean(playerPreview)

    const linkedMap = this._getLinkedMap()
    this.linkedUuid = linkedMap[entityId] || ''

    // Auto-select sensible Foundry collection tab based on linked UUID or wiki entity type
    if (this.linkedUuid.startsWith('Item.')) this.collection = 'Item'
    else if (this.linkedUuid.startsWith('JournalEntry.')) this.collection = 'JournalEntry'
    else if (this.linkedUuid.startsWith('Actor.')) this.collection = 'Actor'
    else if (['item', 'ability'].includes(this.entity?.type)) this.collection = 'Item'
    else this.collection = 'Actor'

    this.search = ''
    this.selectedUuid = this.linkedUuid || ''
    this.mode = 'merge' // 'merge' | 'replace'
    this.includeFacts = true
    this.includeRelations = true
    this.includeSecrets = !this.playerPreview
    this.allowMasterEntityToPublic = false
    this.updatePortrait = false
    this.openSheetAfter = true
    this.busy = false
  }

  static get defaultOptions() {
    const w = typeof window !== 'undefined' ? Math.max(520, Math.min(660, window.innerWidth - 100)) : 650
    const h = typeof window !== 'undefined' ? Math.max(480, Math.min(640, window.innerHeight - 90)) : 640
    return foundry.utils.mergeObject(super.defaultOptions, {
      classes: ['dw-app', 'dw-apply-win'],
      title: 'Добавить описание в сущность Foundry',
      width: w,
      height: h,
      resizable: true,
      minimizable: false,
      popOut: true,
    })
  }

  get title() {
    return this.entity ? `В лист Foundry — ${this.entity.name}` : 'В лист Foundry'
  }

  _getLinkedMap() {
    try { return { ...(game.settings.get(MODULE_ID, 'linkedDocs') || {}) } } catch { return {} }
  }

  async _rememberLink(uuid) {
    try {
      const m = this._getLinkedMap()
      m[this.entityId] = uuid
      await game.settings.set(MODULE_ID, 'linkedDocs', m)
    } catch { /* ignore */ }
  }

  async _renderInner() {
    if (!this.entity) return makeRoot('<div class="dw-empty">Сущность не найдена.</div>')
    const def = getTypeDef(this.entity.type, this.dataset.world?.customTypes)
    const revealed = new Set(getRevealedIds())
    const isMasterOnly = !isPlayerVisibleRow(this.entity) && !revealed.has(this.entity.id)

    return makeRoot(`
      <div class="dw-apply-root">
        <div class="dw-apply-head">
          <div class="dw-apply-source">
            <i class="${escapeHtml(def.faIcon)}" style="color:${escapeHtml(def.color)}"></i>
            <b>${escapeHtml(this.entity.name)}</b>
            <span class="dw-badge">${escapeHtml(def.label)}</span>
            ${isMasterOnly ? '<span class="dw-badge dw-badge-secret"><i class="fas fa-lock"></i> Только мастер</span>' : '<span class="dw-badge dw-badge-ok">Видно игрокам</span>'}
          </div>
          <div class="dw-apply-tabs">
            <button type="button" class="dw-type-tab ${this.collection === 'Actor' ? 'on' : ''}" data-coll="Actor"><i class="fas fa-users"></i> Актёры (ПК / НПС)</button>
            <button type="button" class="dw-type-tab ${this.collection === 'Item' ? 'on' : ''}" data-coll="Item"><i class="fas fa-gem"></i> Предметы</button>
            <button type="button" class="dw-type-tab ${this.collection === 'JournalEntry' ? 'on' : ''}" data-coll="JournalEntry"><i class="fas fa-book-open"></i> Журналы</button>
          </div>
          <div class="dw-search-box">
            <i class="fas fa-search"></i>
            <input type="search" class="dw-search-input dw-apply-search" value="${escapeHtml(this.search)}" placeholder="Поиск актёра, НПС, предмета или журнала в Foundry…" autocomplete="off" />
          </div>
        </div>

        <div class="dw-apply-list" data-slot="targets"></div>

        <div class="dw-apply-preview" data-slot="preview"></div>

        <div class="dw-apply-opts">
          <div class="dw-apply-radios">
            <label class="dw-check"><input type="radio" name="dwApplyMode" value="merge" ${this.mode === 'merge' ? 'checked' : ''} /> <span>Добавить / обновить блок Вики (сохранит ваши заметки)</span></label>
            <label class="dw-check"><input type="radio" name="dwApplyMode" value="replace" ${this.mode === 'replace' ? 'checked' : ''} /> <span>Заменить всё описание целиком</span></label>
          </div>
          <div class="dw-apply-checks">
            <label class="dw-check"><input type="checkbox" data-opt="includeFacts" ${this.includeFacts ? 'checked' : ''} /> <span>Факты и атрибуты</span></label>
            <label class="dw-check"><input type="checkbox" data-opt="includeRelations" ${this.includeRelations ? 'checked' : ''} /> <span>Связи и организации</span></label>
            <label class="dw-check"><input type="checkbox" data-opt="includeSecrets" ${this.includeSecrets ? 'checked' : ''} /> <span>Секреты мастера (только в закрытые поля ГМ)</span></label>
            ${this.entity.imageId ? `<label class="dw-check"><input type="checkbox" data-opt="updatePortrait" ${this.updatePortrait ? 'checked' : ''} /> <span>Обновить портрет / иконку</span></label>` : ''}
            <label class="dw-check"><input type="checkbox" data-opt="openSheetAfter" ${this.openSheetAfter ? 'checked' : ''} /> <span>Открыть лист после записи</span></label>
          </div>
          <label class="dw-check dw-force-warn-check" data-slot="force-row" style="display:none">
            <input type="checkbox" data-opt="allowMasterEntityToPublic" ${this.allowMasterEntityToPublic ? 'checked' : ''} />
            <span>Подтверждаю: записать публичную часть этой мастерской сущности в лист игрока (секретные блоки всё равно будут вырезаны)</span>
          </label>
        </div>

        <div class="dw-apply-footer">
          <button type="button" class="dw-btn dw-btn-primary" data-act="apply"><i class="fas fa-check"></i> Добавить описание</button>
          <button type="button" class="dw-btn" data-act="cancel"><i class="fas fa-times"></i> Отмена</button>
        </div>
      </div>
    `)
  }

  activateListeners(html) {
    super.activateListeners(html)
    const root = rootEl(html, this.element?.[0])
    if (!root || !this.entity) return
    this._root = root

    const searchInput = root.querySelector('.dw-apply-search')
    searchInput?.addEventListener('input', () => {
      this.search = searchInput.value
      this._refreshTargets()
    })

    root.querySelectorAll('[data-coll]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.collection = btn.getAttribute('data-coll') || 'Actor'
        root.querySelectorAll('[data-coll]').forEach((b) => b.classList.toggle('on', b === btn))
        this.selectedUuid = ''
        this._refreshTargets()
      })
    })

    root.querySelectorAll('input[name="dwApplyMode"]').forEach((r) => {
      r.addEventListener('change', () => {
        if (r.checked) { this.mode = r.value; this._refreshPreview() }
      })
    })

    root.querySelectorAll('[data-opt]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const key = cb.getAttribute('data-opt')
        if (key) this[key] = cb.checked
        this._refreshPreview()
      })
    })

    root.querySelector('[data-act="cancel"]')?.addEventListener('click', () => this.close())
    root.querySelector('[data-act="apply"]')?.addEventListener('click', () => void this._doApply())

    this._refreshTargets()
  }

  _currentItems() {
    const all = listFoundryTargets(this.collection, this.entity?.name || '', this.linkedUuid)
    const q = this.search.trim().toLowerCase().replace(/ё/g, 'е')
    if (!q) return all
    return all.filter((x) =>
      x.name.toLowerCase().replace(/ё/g, 'е').includes(q)
      || x.folder.toLowerCase().replace(/ё/g, 'е').includes(q)
      || x.type.toLowerCase().includes(q),
    )
  }

  _selectedTarget() {
    const items = listFoundryTargets(this.collection, this.entity?.name || '', this.linkedUuid)
    return items.find((x) => x.uuid === this.selectedUuid) || null
  }

  _refreshTargets() {
    const slot = this._root?.querySelector('[data-slot="targets"]')
    if (!slot) return
    const items = this._currentItems()
    if (!items.length) {
      slot.innerHTML = '<div class="dw-side-empty">В этом разделе Foundry ничего не найдено.</div>'
      this._refreshPreview()
      return
    }
    // Auto-select linked or exact name match if nothing selected yet
    if (!this.selectedUuid || !items.some((x) => x.uuid === this.selectedUuid)) {
      const best = items.find((x) => x.score >= 100) || items[0]
      this.selectedUuid = best.uuid
    }

    const typeLabel = (t) => ({
      character: 'ПК (Игрок)',
      npc: 'НПС',
      hazard: 'Опасность',
      loot: 'Добыча',
      familiar: 'Фамильяр',
      party: 'Партия',
      vehicle: 'Транспорт',
      JournalEntry: 'Журнал',
    })[t] || t

    slot.innerHTML = items.map((x) => {
      const ownerBadge = x.hasPlayerOwner
        ? `<span class="dw-badge dw-badge-ok" title="Владелец-игрок"><i class="fas fa-user"></i> ${escapeHtml(x.ownerNames.join(', ') || 'Игрок')}</span>`
        : x.hasPlayerObserver
          ? '<span class="dw-badge">Виден игрокам</span>'
          : '<span class="dw-badge dw-badge-secret"><i class="fas fa-lock"></i> Только ГМ</span>'
      const matchBadge = x.uuid === this.linkedUuid
        ? '<span class="dw-badge dw-badge-match">🔗 Привязан</span>'
        : x.score >= 100
          ? '<span class="dw-badge dw-badge-match">★ Совпадает</span>'
          : ''
      return `
        <div class="dw-apply-row ${x.uuid === this.selectedUuid ? 'on' : ''}" data-pick-uuid="${escapeHtml(x.uuid)}">
          ${x.img ? `<img class="dw-row-thumb" src="${escapeHtml(x.img)}" alt="" loading="lazy" />` : '<span class="dw-row-ico"><i class="fas fa-user"></i></span>'}
          <div class="dw-row-text">
            <div class="dw-row-name">${escapeHtml(x.name)}</div>
            <div class="dw-row-sub">${escapeHtml(typeLabel(x.type))}${x.folder ? ` · ${escapeHtml(x.folder)}` : ''}</div>
          </div>
          <div class="dw-apply-badges">${matchBadge}${ownerBadge}</div>
        </div>
      `
    }).join('')

    slot.querySelectorAll('[data-pick-uuid]').forEach((row) => {
      row.addEventListener('click', () => {
        this.selectedUuid = row.getAttribute('data-pick-uuid') || ''
        this.allowMasterEntityToPublic = false
        const forceCb = this._root?.querySelector('[data-opt="allowMasterEntityToPublic"]')
        if (forceCb) forceCb.checked = false
        slot.querySelectorAll('[data-pick-uuid]').forEach((r) => r.classList.toggle('on', r === row))
        this._refreshPreview()
      })
    })

    this._refreshPreview()
  }

  _refreshPreview() {
    const slot = this._root?.querySelector('[data-slot="preview"]')
    const forceRow = this._root?.querySelector('[data-slot="force-row"]')
    const applyBtn = this._root?.querySelector('[data-act="apply"]')
    const secCb = this._root?.querySelector('[data-opt="includeSecrets"]')
    if (!slot) return

    const item = this._selectedTarget()
    if (!item) {
      slot.innerHTML = '<div class="dw-preview-box">Выберите целевой документ Foundry из списка выше.</div>'
      if (forceRow) forceRow.style.display = 'none'
      if (applyBtn) applyBtn.disabled = true
      return
    }

    const plan = buildFoundryUpdatePlan(this.dataset, this.entityId, item.doc, {
      systemId: game.system?.id || '',
      revealedIds: getRevealedIds(),
      includeSecrets: this.includeSecrets,
      includeFacts: this.includeFacts,
      includeRelations: this.includeRelations,
      stripInlineColors: game.settings.get(MODULE_ID, 'stripInlineColors') !== false,
      mode: this.mode,
      allowMasterEntityToPublic: this.allowMasterEntityToPublic,
      updatePortrait: this.updatePortrait,
    })

    // Disable secrets checkbox when target is a player-owned sheet without a separate GM-only field
    const secretsImpossible = item.hasPlayerOwner && !plan.target.gmPath
    if (secCb) {
      secCb.disabled = secretsImpossible
      if (secretsImpossible && secCb.checked) secCb.checked = false
    }

    if (forceRow) {
      forceRow.style.display = (plan.blockedReason || (plan.effectivelyMasterOnly && item.hasPlayerOwner && !plan.target.gmPath)) ? '' : 'none'
    }
    if (applyBtn) {
      applyBtn.disabled = this.busy || Boolean(plan.blockedReason)
    }

    if (plan.blockedReason) {
      slot.innerHTML = `<div class="dw-preview-box dw-preview-warn"><i class="fas fa-exclamation-triangle"></i> <span>${escapeHtml(plan.blockedReason)}</span></div>`
      return
    }

    const lines = []
    if (plan.target.docName === 'JournalEntry') {
      lines.push(`Запись в журнал <b>${escapeHtml(item.name)}</b>: ${plan.effectivelyMasterOnly && !this.allowMasterEntityToPublic ? 'создастся скрытая страница (только ГМ)' : `страница «${escapeHtml(this.entity.name)}»`}${this.includeSecrets && !item.hasPlayerOwner && plan.parts.gmOnlyHtml ? ' + секреты в скрытом блоке ГМ' : ''}.`)
    } else if (plan.effectivelyMasterOnly && !this.allowMasterEntityToPublic) {
      lines.push(`Сущность скрыта от игроков → целиком запишется в <b>${escapeHtml(plan.target.gmLabel || `${plan.target.publicLabel} (внутри скрытого блока ГМ)`)}</b>. Игроки её не увидят.`)
    } else {
      lines.push(`Публичное описание → <b>${escapeHtml(plan.target.publicLabel)}</b>.`)
      if (plan.wroteGm) {
        lines.push(`Секреты мастера → <b>${escapeHtml(plan.target.gmLabel || 'скрытый блок <section class="secret">')}</b> (игрокам не видны).`)
      } else if (plan.skippedSecretsReason || (secretsImpossible && plan.parts.gmOnlyHtml)) {
        lines.push(`🔒 Лист принадлежит игроку: секреты мастера строго вырезаны и не попадут в лист.`)
      }
    }

    slot.innerHTML = `<div class="dw-preview-box dw-preview-ok"><i class="fas fa-shield-alt"></i> <div>${lines.join('<br>')}</div></div>`
  }

  async _doApply() {
    const item = this._selectedTarget()
    if (!item || this.busy) return
    this.busy = true
    this._refreshPreview()
    try {
      // Ensure player-visible images exist on disk if needed
      if (this.updatePortrait || isPlayerVisibleRow(this.entity)) {
        await ensureEntityImagesPublic(this.dataset, this.entityId)
      }
      const { plan } = await applyEntityToFoundryDocument(this.dataset, this.entityId, item.doc, {
        revealedIds: getRevealedIds(),
        includeSecrets: this.includeSecrets,
        includeFacts: this.includeFacts,
        includeRelations: this.includeRelations,
        stripInlineColors: game.settings.get(MODULE_ID, 'stripInlineColors') !== false,
        mode: this.mode,
        allowMasterEntityToPublic: this.allowMasterEntityToPublic,
        updatePortrait: this.updatePortrait,
      })
      await this._rememberLink(item.uuid)
      const detail = plan.wrotePublic && plan.wroteGm
        ? 'публичное описание и закрытые заметки ГМ'
        : plan.wroteGm
          ? 'только закрытые заметки ГМ'
          : 'публичное описание (без секретов)'
      ui.notifications.info(`Описание «${this.entity.name}» добавлено в «${item.name}» (${detail}).`)
      if (this.openSheetAfter) item.doc.sheet?.render(true)
      this.close()
    } catch (err) {
      ui.notifications.error(String(err?.message || err))
      this.busy = false
      this._refreshPreview()
    }
  }
}

export async function openApplyToFoundryDialog(entityId, { playerPreview = false } = {}) {
  if (!game.user?.isGM) {
    ui.notifications.warn('Добавление описаний в листы Foundry доступно только Мастеру.')
    return null
  }
  const dataset = await loadDataset()
  if (!dataset) {
    ui.notifications.warn('Сначала синхронизируйте мир с Вики.')
    return null
  }
  const dlg = new DezremonApplyDialog({ dataset, entityId, playerPreview })
  dlg.render(true)
  return dlg
}

// =====================================================================================
// 5. Admin-only PF2e NPC Automated Importer & Custom Pack Snapshot Dialog
//    Strictly hidden from players and non-admin GMs (requires `ds.pf2eNpcsAccess === true`).
// =====================================================================================

export class DezremonPf2eNpcDialog extends Application {
  constructor() {
    super({ id: 'dezremon-pf2e-npcs' })
    this.query = ''
    this.busy = false
    this.statusText = ''
  }

  static get defaultOptions() {
    const w = typeof window !== 'undefined' ? Math.max(540, Math.min(720, window.innerWidth - 120)) : 700
    const h = typeof window !== 'undefined' ? Math.max(460, Math.min(640, window.innerHeight - 100)) : 600
    return foundry.utils.mergeObject(super.defaultOptions, {
      classes: ['dw-app', 'dw-npc-win'],
      title: 'Импорт NPC Pathfinder 2e — Вики',
      width: w,
      height: h,
      resizable: true,
      minimizable: true,
      popOut: true,
    })
  }

  async _renderInner() {
    const ds = await loadDataset()
    if (!canUsePf2eNpcImport(ds)) {
      return makeRoot('<div class="dw-empty">Раздел недоступен.</div>')
    }
    const npcs = Array.isArray(ds.pf2eNpcs) ? ds.pf2eNpcs : []
    return makeRoot(`
      <div class="dw-npc-root">
        <div class="dw-npc-head">
          <div class="dw-npc-bar">
            <div class="dw-npc-title">
              <i class="fas fa-dragon"></i>
              <b>NPC Pathfinder 2e — ${escapeHtml(ds.world?.name || 'Вики')}</b>
              <span class="dw-badge">${npcs.length}</span>
            </div>
            <div class="dw-npc-actions">
              <button type="button" class="dw-btn dw-btn-primary" data-act="import-all" ${this.busy || !npcs.length ? 'disabled' : ''} title="Импортировать или обновить всех синхронизированных NPC в папку актёров">
                <i class="fas fa-file-import"></i> Импортировать всех
              </button>
              <button type="button" class="dw-btn" data-act="export-packs" ${this.busy ? 'disabled' : ''} title="Скачать JSON-слепок кастомных/хоумбрю паков Foundry для ИИ-агента на сайте">
                <i class="fas fa-download"></i> Слепок паков (JSON)
              </button>
            </div>
          </div>
          <div class="dw-search-box">
            <i class="fas fa-search"></i>
            <input type="search" class="dw-search-input dw-npc-search" value="${escapeHtml(this.query)}" placeholder="Поиск NPC по имени, уровню, роли, признакам…" autocomplete="off" />
          </div>
          <div class="dw-npc-status" data-slot="npc-status" style="${this.statusText ? '' : 'display:none'}">${escapeHtml(this.statusText)}</div>
        </div>
        <div class="dw-npc-list" data-slot="npc-list"></div>
      </div>
    `)
  }

  activateListeners(html) {
    super.activateListeners(html)
    const root = rootEl(html, this.element?.[0])
    if (!root) return
    this._root = root

    const searchInput = root.querySelector('.dw-npc-search')
    searchInput?.addEventListener('input', () => {
      this.query = searchInput.value
      this._refreshList()
    })
    root.querySelector('[data-act="export-packs"]')?.addEventListener('click', () => void runExportFoundryPacksSnapshot())
    root.querySelector('[data-act="import-all"]')?.addEventListener('click', () => void this._importAll())

    this._refreshList()
  }

  _setStatus(text) {
    this.statusText = text || ''
    const el = this._root?.querySelector('[data-slot="npc-status"]')
    if (!el) return
    el.textContent = this.statusText
    el.style.display = this.statusText ? '' : 'none'
  }

  _refreshList() {
    const slot = this._root?.querySelector('[data-slot="npc-list"]')
    const ds = getActiveDataset()
    if (!slot || !canUsePf2eNpcImport(ds)) return

    const q = this.query.trim().toLowerCase().replace(/ё/g, 'е')
    const list = (ds.pf2eNpcs || []).filter((n) => {
      if (!q) return true
      const hay = `${n.name || ''} ${n.nameEn || ''} ${n.blurb || ''} ${n.level ?? ''} ${(n.traits || []).join(' ')}`.toLowerCase().replace(/ё/g, 'е')
      return hay.includes(q)
    })

    if (!list.length) {
      slot.innerHTML = `<div class="dw-side-empty">${(ds.pf2eNpcs || []).length ? 'Ничего не найдено.' : 'В этом мире пока нет чарников PF2e NPC. Создайте их в Конструкторе NPC на сайте и нажмите «Синхронизировать».'}</div>`
      return
    }

    slot.innerHTML = list.map((n) => {
      const existing = findImportedFoundryActor(n.id, n.entityId)
      const imgId = n.portraitImageId || n.tokenImageId
      const thumb = imgId ? (ds.imageMetas?.[imgId]?.thumb || ds.imagePaths?.[imgId] || '') : ''
      const strikeCnt = Array.isArray(n.strikes) ? n.strikes.length : 0
      const abCnt = Array.isArray(n.abilities) ? n.abilities.length : 0
      const spellCnt = Array.isArray(n.spellcasting) ? n.spellcasting.reduce((s, e) => s + (e?.spells?.length || 0), 0) : 0
      const metaParts = [
        `КБ ${n.ac?.value ?? 10}`,
        `ХП ${n.hp?.max ?? 10}`,
        `Ударов: ${strikeCnt}`,
        `Спос.: ${abCnt}`,
        spellCnt ? `Закл.: ${spellCnt}` : '',
      ].filter(Boolean).join(' · ')

      return `
        <div class="dw-npc-row" data-npc-id="${escapeHtml(n.id)}">
          ${thumb
            ? `<img class="dw-npc-thumb" src="${escapeHtml(thumb)}" alt="" loading="lazy" />`
            : '<span class="dw-npc-ico"><i class="fas fa-dragon"></i></span>'}
          <div class="dw-npc-info">
            <div class="dw-npc-top">
              <span class="dw-npc-name">${escapeHtml(n.name || 'NPC')}</span>
              <span class="dw-badge-pf2e">Ур. ${n.level ?? 0}</span>
              ${existing ? '<span class="dw-badge dw-badge-ok">В Foundry</span>' : '<span class="dw-badge">Новый</span>'}
            </div>
            ${n.blurb ? `<div class="dw-npc-blurb">${escapeHtml(n.blurb)}</div>` : ''}
            <div class="dw-npc-meta">${escapeHtml(metaParts)}</div>
          </div>
          <div class="dw-npc-row-btns">
            ${existing ? `<button type="button" class="dw-btn" data-open-actor="${escapeHtml(existing.id)}" title="Открыть лист актёра в Foundry"><i class="fas fa-external-link-alt"></i></button>` : ''}
            <button type="button" class="dw-btn ${existing ? '' : 'dw-btn-primary'}" data-import-npc="${escapeHtml(n.id)}" ${this.busy ? 'disabled' : ''}>
              <i class="fas ${existing ? 'fa-sync-alt' : 'fa-file-import'}"></i> ${existing ? 'Обновить' : 'Импорт'}
            </button>
          </div>
        </div>
      `
    }).join('')

    slot.querySelectorAll('[data-open-actor]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const aid = btn.getAttribute('data-open-actor')
        const actor = aid ? game.actors?.get(aid) : null
        actor?.sheet?.render(true)
      })
    })
    slot.querySelectorAll('[data-import-npc]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nid = btn.getAttribute('data-import-npc')
        const npc = (ds.pf2eNpcs || []).find((x) => x.id === nid)
        if (!npc || this.busy) return
        this.busy = true
        btn.disabled = true
        this._setStatus(`Импорт «${npc.name}» (подстановка UUID, способностей и арта)…`)
        try {
          const res = await importPf2eNpcIntoFoundry(ds, npc, {
            ensureImagePath: ensureImageUploadedToFoundry,
            updateExisting: true,
            openSheet: true,
          })
          ui.notifications.info(formatNpcImportNotice(npc, res))
          this._setStatus(formatNpcImportNotice(npc, res))
          if (browserInstance?.rendered) browserInstance._refreshReader()
        } catch (err) {
          const msg = `Ошибка импорта «${npc.name}»: ${err?.message || err}`
          ui.notifications.error(msg)
          this._setStatus(msg)
        } finally {
          this.busy = false
          this._refreshList()
        }
      })
    })
  }

  async _importAll() {
    const ds = getActiveDataset()
    if (!canUsePf2eNpcImport(ds) || this.busy) return
    const list = ds.pf2eNpcs || []
    if (!list.length) return
    this.busy = true
    this._refreshList()
    let created = 0
    let updated = 0
    let failed = 0
    for (let i = 0; i < list.length; i++) {
      const npc = list[i]
      this._setStatus(`Импорт ${i + 1}/${list.length}: ${npc.name}…`)
      try {
        const res = await importPf2eNpcIntoFoundry(ds, npc, {
          ensureImagePath: ensureImageUploadedToFoundry,
          updateExisting: true,
          openSheet: false,
        })
        if (res.updated) updated++
        else created++
      } catch (err) {
        failed++
        console.error(`[${MODULE_ID}] Failed to import PF2e NPC ${npc.name}:`, err)
      }
    }
    const summary = `Импорт завершён: создано ${created}, обновлено ${updated}${failed ? `, ошибок: ${failed}` : ''}.`
    ui.notifications.info(summary)
    this._setStatus(summary)
    this.busy = false
    this._refreshList()
    if (browserInstance?.rendered) browserInstance._refreshReader()
  }

  async close(options) {
    pf2eNpcDialogInstance = null
    return super.close(options)
  }
}

export async function openPf2eNpcDialog() {
  const ds = await loadDataset()
  if (!canUsePf2eNpcImport(ds)) return null
  if (pf2eNpcDialogInstance && pf2eNpcDialogInstance.rendered) {
    pf2eNpcDialogInstance.render(true, { focus: true })
    return pf2eNpcDialogInstance
  }
  pf2eNpcDialogInstance = new DezremonPf2eNpcDialog()
  pf2eNpcDialogInstance.render(true)
  return pf2eNpcDialogInstance
}
