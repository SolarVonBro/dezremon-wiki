// Core constants, entity type metadata, exclusion rules, and connection token helpers
// for the Dezremon Wiki Sync Foundry VTT module.

export const MODULE_ID = 'dezremon-wiki-sync'
export const SOCKET_NAME = `module.${MODULE_ID}`
export const CACHE_DIR_ROOT = 'dezremon-wiki-sync'
export const TOKEN_PREFIX = 'dwf1:'

export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyBb4KrmFB_H3pQBj21qwealahRMgHt0yAs',
  projectId: 'dezremon-wiki-6118',
  serviceAdminUids: ['TRLvfuNmFtR9TByopvMl8yIG1jG2'],
  defaultSiteUrl: 'https://solarvonbro.github.io/dezremon-wiki/',
}

/**
 * Entity types that are NEVER imported or displayed as sections/cards in Foundry VTT.
 * Note: `tag` documents are still read internally ONLY as name/color metadata for search filters and tag pills.
 */
export const EXCLUDED_ENTITY_TYPES = new Set([
  'attribute_template', // Шаблоны атрибутов
  'calendar',           // Календари
  'tag',                // Теги
  'dice_roll',          // Броски кубов
])

export const VISIBILITY_LABELS = {
  public: 'Публично',
  members: 'Участники',
  custom: 'Выбранные',
  master: 'Только мастер',
}

export const STATUS_LABELS = {
  active: 'активен',
  inactive: 'неактивен',
  unknown: 'неизвестно',
}

const loc = (key = 'locationId', label = 'Местонахождение') => ({ key, label, kind: 'entity', target: ['location'] })
const locs = () => ({ key: 'locationIds', label: 'Локации', kind: 'entities', target: ['location'] })

/** Mirrors src/model/entityTypes.ts (excluding the 4 permanently excluded types). */
export const BUILTIN_TYPES = [
  {
    key: 'character', label: 'Персонаж', plural: 'Персонажи', faIcon: 'fas fa-user', color: '#c9a227',
    parentLabel: null,
    fields: [
      { key: 'title', label: 'Титул', kind: 'text' },
      { key: 'age', label: 'Возраст', kind: 'text' },
      { key: 'sex', label: 'Пол', kind: 'text' },
      { key: 'pronouns', label: 'Местоимения', kind: 'text' },
      { key: 'isDead', label: 'Мёртв(а)', kind: 'bool' },
      loc(),
      { key: 'raceIds', label: 'Расы', kind: 'entities', target: ['race'] },
      { key: 'familyIds', label: 'Семьи', kind: 'entities', target: ['family'] },
      { key: 'appearance', label: 'Внешность', kind: 'pairs' },
      { key: 'personality', label: 'Личность', kind: 'pairs' },
      { key: 'playlist', label: 'Плейлист', kind: 'url' },
    ],
  },
  {
    key: 'location', label: 'Локация', plural: 'Локации', faIcon: 'fas fa-map-marker-alt', color: '#4f9d69',
    parentLabel: 'Входит в',
    fields: [{ key: 'mapId', label: 'Карта', kind: 'entity', target: ['map'] }],
  },
  {
    key: 'family', label: 'Семья', plural: 'Семьи', faIcon: 'fas fa-users', color: '#b5654a',
    parentLabel: 'Ветвь рода',
    fields: [loc('locationId', 'Резиденция')],
  },
  {
    key: 'organisation', label: 'Организация', plural: 'Организации', faIcon: 'fas fa-landmark', color: '#6a7fc1',
    parentLabel: 'Входит в',
    fields: [locs(), { key: 'isDefunct', label: 'Распущена', kind: 'bool' }],
  },
  {
    key: 'item', label: 'Предмет', plural: 'Предметы', faIcon: 'fas fa-gem', color: '#a86fc4',
    parentLabel: 'Часть предмета',
    fields: [
      { key: 'price', label: 'Цена', kind: 'text' },
      { key: 'size', label: 'Размер', kind: 'text' },
      { key: 'weight', label: 'Вес', kind: 'text' },
      { key: 'ownerId', label: 'Владелец', kind: 'entity', target: ['character', 'organisation', 'family'] },
      loc(),
    ],
  },
  {
    key: 'note', label: 'Заметка', plural: 'Заметки', faIcon: 'fas fa-sticky-note', color: '#9a9a9a',
    parentLabel: 'Раздел',
    fields: [],
  },
  {
    key: 'event', label: 'Событие', plural: 'События', faIcon: 'fas fa-fire', color: '#d0703c',
    parentLabel: 'Часть события',
    fields: [{ key: 'date', label: 'Дата', kind: 'text' }, loc()],
  },
  {
    key: 'race', label: 'Раса', plural: 'Расы', faIcon: 'fas fa-dna', color: '#7aa13d',
    parentLabel: 'Подвид расы',
    fields: [locs(), { key: 'isExtinct', label: 'Вымерла', kind: 'bool' }],
  },
  {
    key: 'creature', label: 'Существо', plural: 'Существа', faIcon: 'fas fa-paw', color: '#8b6d3f',
    parentLabel: 'Подвид',
    fields: [locs(), { key: 'isExtinct', label: 'Вымерло', kind: 'bool' }, { key: 'isDead', label: 'Мёртво', kind: 'bool' }],
  },
  {
    key: 'quest', label: 'Квест', plural: 'Квесты', faIcon: 'fas fa-scroll', color: '#c4a35a',
    parentLabel: 'Часть квеста',
    fields: [
      { key: 'giverId', label: 'Квестодатель', kind: 'entity', target: ['character', 'organisation'] },
      loc(),
      { key: 'date', label: 'Дата', kind: 'text' },
      { key: 'isCompleted', label: 'Завершён', kind: 'bool' },
    ],
  },
  {
    key: 'journal', label: 'Журнал', plural: 'Журналы', faIcon: 'fas fa-book-open', color: '#5f8fa8',
    parentLabel: 'Раздел',
    fields: [
      { key: 'date', label: 'Дата', kind: 'text' },
      { key: 'authorId', label: 'Автор', kind: 'entity', target: ['character', 'organisation'] },
      loc(),
    ],
  },
  {
    key: 'ability', label: 'Способность', plural: 'Способности', faIcon: 'fas fa-sparkles', color: '#c25b8b',
    parentLabel: 'Школа / группа',
    fields: [{ key: 'charges', label: 'Заряды', kind: 'text' }],
  },
  {
    key: 'map', label: 'Карта', plural: 'Карты', faIcon: 'fas fa-map', color: '#4a8f8a',
    parentLabel: 'Часть карты',
    fields: [loc()],
  },
  {
    key: 'timeline', label: 'Хронология', plural: 'Хронологии', faIcon: 'fas fa-history', color: '#9d7f4a',
    parentLabel: 'Часть хронологии',
    fields: [{ key: 'reverse', label: 'Новые сверху', kind: 'bool' }],
  },
  {
    key: 'conversation', label: 'Разговор', plural: 'Разговоры', faIcon: 'fas fa-comments', color: '#6b8fd6',
    parentLabel: null,
    fields: [{ key: 'participantIds', label: 'Участники', kind: 'entities', target: ['character', 'organisation', 'family'] }],
  },
]

const BUILTIN_MAP = new Map(BUILTIN_TYPES.map((t) => [t.key, t]))

const LUCIDE_TO_FA = {
  'file-text': 'fas fa-file-alt',
  crown: 'fas fa-crown',
  shield: 'fas fa-shield-alt',
  sword: 'fas fa-gavel',
  swords: 'fas fa-crossed-swords',
  skull: 'fas fa-skull',
  star: 'fas fa-star',
  sun: 'fas fa-sun',
  moon: 'fas fa-moon',
  flame: 'fas fa-fire',
  sparkles: 'fas fa-magic',
  book: 'fas fa-book',
  'book-open': 'fas fa-book-open',
  scroll: 'fas fa-scroll',
  compass: 'fas fa-compass',
  map: 'fas fa-map',
  'map-pin': 'fas fa-map-marker-alt',
  landmark: 'fas fa-landmark',
  castle: 'fas fa-chess-rook',
  home: 'fas fa-home',
  ship: 'fas fa-anchor',
  gem: 'fas fa-gem',
  coins: 'fas fa-coins',
  key: 'fas fa-key',
  feather: 'fas fa-feather-alt',
  eye: 'fas fa-eye',
  heart: 'fas fa-heart',
  zap: 'fas fa-bolt',
  globe: 'fas fa-globe',
  users: 'fas fa-users',
  user: 'fas fa-user',
  music: 'fas fa-music',
}

/** Builds ordered list of allowed, enabled entity type definitions for a world. */
export function resolveEnabledTypes(worldSettings = {}) {
  const disabled = new Set(Array.isArray(worldSettings.disabledTypes) ? worldSettings.disabledTypes : [])
  const customList = Array.isArray(worldSettings.customTypes) ? worldSettings.customTypes : []
  const out = []

  for (const t of BUILTIN_TYPES) {
    if (EXCLUDED_ENTITY_TYPES.has(t.key) || disabled.has(t.key)) continue
    out.push(t)
  }
  for (const c of customList) {
    if (!c?.key || EXCLUDED_ENTITY_TYPES.has(c.key) || disabled.has(c.key)) continue
    out.push({
      key: c.key,
      label: c.label || c.key,
      plural: c.plural || c.label || c.key,
      faIcon: LUCIDE_TO_FA[c.icon] || 'fas fa-file-alt',
      color: '#8a8aa8',
      parentLabel: 'Родитель',
      fields: [],
      custom: true,
    })
  }
  return out
}

export function getTypeDef(typeKey, customTypes = []) {
  if (BUILTIN_MAP.has(typeKey)) return BUILTIN_MAP.get(typeKey)
  const custom = (customTypes || []).find((c) => c?.key === typeKey)
  if (custom) {
    return {
      key: custom.key,
      label: custom.label || custom.key,
      plural: custom.plural || custom.label || custom.key,
      faIcon: LUCIDE_TO_FA[custom.icon] || 'fas fa-file-alt',
      color: '#8a8aa8',
      parentLabel: 'Родитель',
      fields: [],
      custom: true,
    }
  }
  return {
    key: typeKey,
    label: typeKey,
    plural: typeKey,
    faIcon: 'fas fa-file-alt',
    color: '#8a8aa8',
    parentLabel: 'Родитель',
    fields: [],
  }
}

export function isEntityTypeAllowed(typeKey, disabledTypes = []) {
  if (!typeKey || EXCLUDED_ENTITY_TYPES.has(typeKey)) return false
  return !(Array.isArray(disabledTypes) && disabledTypes.includes(typeKey))
}

/** Extracts a worldId from either a raw ID or a Dezremon Wiki URL (`#/w/<worldId>/...`). */
export function parseWorldId(input) {
  const s = String(input ?? '').trim()
  if (!s) return ''
  const m = s.match(/#\/(?:w|join)\/([A-Za-z0-9_-]{6,64})/)
  if (m) return m[1]
  if (/^[A-Za-z0-9_-]{6,64}$/.test(s)) return s
  return ''
}

function decodeBase64Utf8(b64) {
  const norm = b64.replace(/-/g, '+').replace(/_/g, '/')
  const bin = atob(norm)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}

/** Parses a `dwf1:<base64>` connection key copied from Wiki World Settings -> Foundry VTT. */
export function parseConnectionKey(raw) {
  const s = String(raw ?? '').trim()
  if (!s.startsWith(TOKEN_PREFIX)) return null
  try {
    const json = decodeBase64Utf8(s.slice(TOKEN_PREFIX.length).trim())
    const obj = JSON.parse(json)
    if (!obj || typeof obj !== 'object') return null
    const worldId = parseWorldId(obj.wid || obj.worldId || '')
    const refreshToken = typeof obj.rt === 'string' ? obj.rt.trim() : ''
    const siteUrl = typeof obj.site === 'string' ? obj.site.trim() : FIREBASE_CONFIG.defaultSiteUrl
    const worldName = typeof obj.wname === 'string' ? obj.wname.trim() : ''
    if (!worldId) return null
    return { worldId, worldName, refreshToken, siteUrl }
  } catch {
    return null
  }
}

export function extFromMime(mime) {
  const m = String(mime || '').toLowerCase()
  if (m.includes('webp')) return 'webp'
  if (m.includes('png')) return 'png'
  if (m.includes('gif')) return 'gif'
  if (m.includes('svg')) return 'svg'
  if (m.includes('avif')) return 'avif'
  return 'jpg'
}
