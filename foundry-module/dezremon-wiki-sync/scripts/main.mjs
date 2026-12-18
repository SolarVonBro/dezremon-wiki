// Entry point for Dezremon Wiki Sync (Foundry VTT v12+).
// Registers GM-private client settings, world metadata, socket handlers, Journal sidebar button,
// Scene Control button, keybinding (Alt+W), and interactive chat card click handler.

import { FIREBASE_CONFIG, MODULE_ID, SOCKET_NAME } from './constants.mjs'
import {
  DezremonConfigDialog,
  openEntityWindow,
  openWikiBrowser,
  refreshOpenBrowser,
} from './apps.mjs'
import { loadDataset } from './storage.mjs'

Hooks.once('init', () => {
  // Clean up any stale ?connectionKey=... query left in the URL bar from v1.0.0
  try {
    if (window.location.search && window.location.search.includes('connectionKey=')) {
      window.history.replaceState(null, '', window.location.pathname)
    }
  } catch { /* ignore */ }

  // GM-private credentials stored ONLY in GM's local browser storage (never synced to players!)
  game.settings.register(MODULE_ID, 'connectionKey', {
    scope: 'client',
    config: false,
    type: String,
    default: '',
  })
  game.settings.register(MODULE_ID, 'worldId', {
    scope: 'client',
    config: false,
    type: String,
    default: '',
  })
  game.settings.register(MODULE_ID, 'refreshToken', {
    scope: 'client',
    config: false,
    type: String,
    default: '',
  })
  game.settings.register(MODULE_ID, 'siteUrl', {
    scope: 'client',
    config: false,
    type: String,
    default: FIREBASE_CONFIG.defaultSiteUrl,
  })
  game.settings.register(MODULE_ID, 'linkedDocs', {
    scope: 'client',
    config: false,
    type: Object,
    default: {},
  })

  // World-shared non-secret metadata & display preferences
  game.settings.register(MODULE_ID, 'syncMeta', {
    scope: 'world',
    config: false,
    type: Object,
    default: {},
  })
  game.settings.register(MODULE_ID, 'stripInlineColors', {
    name: 'Убирать инлайн-цвета текста и фона',
    hint: 'Убирает случайные цвета шрифта и заливки из текста статей, чтобы текст всегда читался в любой теме Foundry.',
    scope: 'world',
    config: true,
    type: Boolean,
    default: true,
    onChange: () => refreshOpenBrowser(),
  })
  game.settings.register(MODULE_ID, 'allowPlayersBrowse', {
    name: 'Разрешить игрокам открывать окно Вики',
    hint: 'Игроки увидят только публичные и общие сущности (и те, которые мастер открыл вручную), без секретов мастера.',
    scope: 'world',
    config: true,
    type: Boolean,
    default: true,
  })

  // Settings menu button -> opens DezremonConfigDialog
  game.settings.registerMenu(MODULE_ID, 'connectionMenu', {
    name: 'Подключение к Вики сеттинга',
    label: 'Настроить подключение и синхронизацию',
    hint: 'Укажите ключ подключения из Настроек мира на сайте (или ID мира) и синхронизируйте сущности.',
    icon: 'fas fa-plug',
    type: DezremonConfigDialog,
    restricted: true,
  })

  // Keybinding: Alt+W to open Wiki Browser
  game.keybindings.register(MODULE_ID, 'openBrowser', {
    name: 'Открыть окно Вики сеттинга',
    hint: 'Быстро открыть справочник сущностей и поиск по миру.',
    editable: [{ key: 'KeyW', modifiers: ['Alt'] }],
    onDown: () => {
      openWikiBrowser()
      return true
    },
  })
})

Hooks.once('ready', () => {
  // Expose clean public API for macros (e.g. game.modules.get('dezremon-wiki-sync').api.open())
  const mod = game.modules.get(MODULE_ID)
  if (mod) {
    mod.api = {
      open: (opts) => openWikiBrowser(opts),
      openEntity: (id) => openEntityWindow(id),
    }
  }

  // Warm local cache silently
  void loadDataset()

  // Socket listener: receive "Показать игрокам" cards & sync refresh broadcasts
  game.socket.on(SOCKET_NAME, async (msg) => {
    if (!msg || typeof msg !== 'object') return
    if (msg.action === 'synced') {
      await loadDataset({ forceReload: true })
      refreshOpenBrowser()
      return
    }
    if (msg.action === 'showEntity' && msg.payload) {
      if (Array.isArray(msg.targetUserIds) && msg.targetUserIds.length && !msg.targetUserIds.includes(game.user.id)) {
        return
      }
      await openEntityWindow(msg.payload.entityId, { sharedPayload: msg.payload, forcePlayerView: true })
    }
  })
})

// Add "Вики сеттинга" button cleanly into Journal Directory footer (same place as Kanka, never overlaps header search)
Hooks.on('renderJournalDirectory', (_app, html) => {
  const isGM = Boolean(game.user?.isGM)
  if (!isGM && !game.settings.get(MODULE_ID, 'allowPlayersBrowse')) return
  const root = html?.[0] || html
  if (!root || root.querySelector('.dw-journal-btn')) return

  const footer = root.querySelector('.directory-footer')
  if (!footer) return

  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'dw-journal-btn'
  btn.innerHTML = '<i class="fas fa-book-open"></i> Вики сеттинга'
  btn.addEventListener('click', () => openWikiBrowser())
  footer.appendChild(btn)
})

// Add quick toggle tool to Notes Scene Controls (left toolbar)
Hooks.on('getSceneControlButtons', (controls) => {
  const isGM = Boolean(game.user?.isGM)
  if (!isGM && !game.settings.get(MODULE_ID, 'allowPlayersBrowse')) return
  const notes = Array.isArray(controls) ? controls.find((c) => c.name === 'notes') : controls?.notes
  if (!notes) return
  const tool = {
    name: 'dezremon-wiki',
    title: 'Вики сеттинга (Alt+W)',
    icon: 'fas fa-book-open',
    button: true,
    onClick: () => openWikiBrowser(),
  }
  if (Array.isArray(notes.tools)) notes.tools.push(tool)
  else if (notes.tools && typeof notes.tools === 'object') notes.tools['dezremon-wiki'] = tool
})

// Make "Открыть карточку" buttons inside Foundry Chat Messages clickable for everyone
Hooks.on('renderChatMessage', (msg, html) => {
  const root = html?.[0] || html
  if (!root) return
  root.querySelectorAll('[data-dw-open-entity]').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.preventDefault()
      const eid = btn.getAttribute('data-dw-open-entity')
      if (!eid) return
      const shared = !game.user?.isGM ? msg.getFlag(MODULE_ID, 'sharedPayload') : null
      void openEntityWindow(eid, shared ? { sharedPayload: shared, forcePlayerView: true } : {})
    })
  })
})

// Make internal entity links clickable inside exported Foundry Journals AND Actor/Item sheets too
for (const hookName of ['renderJournalSheet', 'renderJournalPageSheet', 'renderActorSheet', 'renderItemSheet']) {
  Hooks.on(hookName, (_app, html) => {
    const root = html?.[0] || html
    if (!root) return
    root.querySelectorAll('[data-dw-entity]').forEach((el) => {
      if (el.dataset.dwBound) return
      el.dataset.dwBound = '1'
      el.addEventListener('click', (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
        const eid = el.getAttribute('data-dw-entity')
        if (eid) void openEntityWindow(eid)
      })
    })
  })
}
