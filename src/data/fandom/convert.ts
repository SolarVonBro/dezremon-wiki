// Fandom / MediaWiki pages → Dezremon Wiki documents.
// PURE module: no Firebase, no browser DOM dependency — exercised identically in browser and Node tests.
import type {
  Attribute, Entity, EntityLink, OrgMembership, Relation, RelationKind, Visibility,
} from '@/model/types'
import {
  attr, classList, closest, createEl, createText, decodeHtmlEntities, escapeHtmlAttr, escapeHtmlText,
  findAll, findFirst, hasClass, normalizedText, parseHtmlFragment, removeNode, replaceNode,
  serializeChildren, serializeNode, textContent, type HtmlEl, type HtmlNode,
} from './htmlTree'

// =====================================================================================
// Public Types
// =====================================================================================

export interface FandomSiteInfo {
  siteName: string
  lang: string
  /** Canonical origin without trailing slash, e.g. "https://vedmak.fandom.com" */
  server: string
  /** Path template from siteinfo, e.g. "/wiki/$1" or "/ru/wiki/$1" */
  articlePath: string
  /** Canonical api.php endpoint, e.g. "https://vedmak.fandom.com/api.php" */
  apiUrl: string
  mainPage: string
  articlesCount: number
  categoryPrefixes: string[]
  filePrefixes: string[]
  templatePrefixes: string[]
}

export interface FandomCategoryInfo {
  name: string
  pages: number
  subcats: number
  hidden: boolean
}

export interface FandomPageStub {
  pageid: number
  title: string
  length: number
  categories: string[]
  hiddenCategories: string[]
  templates: string[]
  infoboxTemplates: string[]
  redirects: string[]
  pageImageUrl: string | null
  canonicalUrl: string
}

export interface FandomParsedPage {
  pageid: number
  title: string
  displayTitle: string
  html: string
  categories: string[]
  images: string[]
}

export interface FandomExistingEntity {
  id: string
  type: string
  name: string
  kind?: string
  parentId?: string | null
  imageId?: string | null
  headerImageId?: string | null
  tagIds?: string[]
  aliases?: string[]
  fields?: Record<string, any>
  attributes?: Attribute[]
  links?: EntityLink[]
  visibility?: Visibility
  allowedUids?: string[]
  createdBy?: string
  createdAt?: number
  editorUids?: string[]
  hasSecrets?: boolean
  bodyRev?: number
  tooltip?: string
  isTemplate?: boolean
  deleted?: boolean
}

export interface FandomExistingImage {
  id: string
  name: string
  folder: string
  deleted?: boolean
}

export interface FandomExistingRelation {
  id: string
  sourceId: string
  targetId: string
  kind: RelationKind
  label: string
  deleted?: boolean
}

export interface FandomExistingOrgMember {
  id: string
  organisationId: string
  characterId: string
  role: string
}

export type FandomImageMode = 'infobox_and_body' | 'infobox_only' | 'all_with_galleries' | 'none'
export type FandomDedupeMode = 'skip' | 'update' | 'create'

export interface FandomMappingConfig {
  /** Infobox template name (without "Template:" prefix) → entity type key, 'skip', or '' (auto). */
  templateRules: Record<string, string>
  /** Category name (without "Category:" prefix) → entity type key, 'skip', or '' (auto). */
  categoryRules: Record<string, string>
  /** Category name → whether to import it as a Dezremon Wiki tag. */
  tagCategories: Record<string, boolean>
  /** Explicit per-page type override (pageid → entity type key or 'skip'). */
  pageOverrides: Record<number, string>
  /** Fallback entity type when no rule or heuristic matches. */
  defaultType: string
}

export interface FandomPlanOptions {
  uid: string
  now: number
  site: FandomSiteInfo
  mapping: FandomMappingConfig
  visibility: Visibility
  dedupeMode: FandomDedupeMode
  imageMode: FandomImageMode
  /** Max inline/gallery images per article (0 = unlimited). */
  maxImagesPerPage: number
  /** Parse infoboxes into structured fields, attributes, relations and org memberships. */
  parseInfoboxes: boolean
  /** Create/assign tag entities from non-noise wiki categories. */
  importCategoriesAsTags: boolean
  /** Optional shared tag name applied to every imported article (e.g. wiki title). Empty = none. */
  commonTagName: string
  /** Add a clickable Fandom Wiki source URL to entity.links. */
  addSourceLink: boolean
  /** Keep links to non-imported wiki pages as external Fandom links instead of plain text. */
  keepUnresolvedLinks: boolean
  /** Strip trailing meta sections (References, External links, See also, Appearances…). */
  stripMetaSections: boolean
  /** Skip real-world / appearance infobox rows (voice actor, first appearance, comics…). */
  skipMetaInfoboxRows: boolean
  existingEntities?: FandomExistingEntity[]
  existingRelations?: FandomExistingRelation[]
  existingOrgMembers?: FandomExistingOrgMember[]
  existingImages?: FandomExistingImage[]
  idGen?: () => string
}

export interface PlannedFandomImage {
  id: string
  /** Optimized CDN URL (e.g. scale-to-width-down/1400) for fast download. */
  url: string
  /** Unmodified base URL used as fallback if scaled URL fails. */
  fallbackUrl: string
  name: string
  folder: string
  visibility: Visibility
}

export interface PlannedEntityWrite {
  entity: Entity
  bodyHtml: string
  isUpdate: boolean
  sourcePageId: number
  sourceTitle: string
}

export interface FandomPlanReport {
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
  images: { planned: number; reused: number; infobox: number; inline: number }
  warnings: string[]
}

export interface FandomImportPlan {
  entities: PlannedEntityWrite[]
  relations: Relation[]
  orgMembers: OrgMembership[]
  images: PlannedFandomImage[]
  report: FandomPlanReport
}

export interface MappingStatItem {
  name: string
  count: number
  suggestedType: string
  isNoise?: boolean
  isSkip?: boolean
}

export interface MappingOverview {
  templates: MappingStatItem[]
  categories: MappingStatItem[]
  defaultConfig: FandomMappingConfig
}

// =====================================================================================
// Helpers
// =====================================================================================

export const normTitle = (s: string): string =>
  s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase().replace(/ё/g, 'е')

function uniq<T>(xs: Array<T | null | undefined>): T[] {
  return [...new Set(xs.filter((x): x is T => x !== null && x !== undefined && x !== ''))]
}

function defaultIdGen(): () => string {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  return () => {
    const bytes = new Uint8Array(20)
    globalThis.crypto.getRandomValues(bytes)
    let s = ''
    for (const b of bytes) s += A[b % A.length]
    return s
  }
}

export function stripNamespacePrefix(title: string, prefixes: string[]): string {
  const clean = title.replace(/_/g, ' ').trim()
  const idx = clean.indexOf(':')
  if (idx < 0) return clean
  const head = clean.slice(0, idx).trim().toLowerCase()
  for (const p of prefixes) {
    if (p.toLowerCase() === head) return clean.slice(idx + 1).trim()
  }
  return clean
}

export function buildCanonicalPageUrl(site: Pick<FandomSiteInfo, 'server' | 'articlePath'>, title: string): string {
  const encoded = encodeURIComponent(title.replace(/ /g, '_')).replace(/%2F/g, '/').replace(/%3A/g, ':')
  const path = site.articlePath.includes('$1')
    ? site.articlePath.replace('$1', encoded)
    : `/wiki/${encoded}`
  return `${site.server.replace(/\/+$/, '')}${path.startsWith('/') ? '' : '/'}${path}`
}

export function normalizeCanonicalUrl(url: string): string {
  try {
    const u = new URL(url.trim())
    const path = decodeURIComponent(u.pathname).replace(/ /g, '_').replace(/\/+$/, '')
    return `${u.hostname.toLowerCase()}${path.toLowerCase()}`
  } catch {
    return url.trim().toLowerCase()
  }
}

// =====================================================================================
// Image URL Normalization (Fandom Vignette CDN)
// =====================================================================================

const IMAGE_DATA_PLACEHOLDER = /^data:image\/(gif|svg\+xml);base64,/i
const VIGNETTE_TRANSFORM_RE = /(\/revision\/(?:latest|\d+))\/.+$/i

export interface NormalizedImageUrl {
  url: string
  fallbackUrl: string
  key: string
  name: string
}

/**
 * Normalizes a Fandom / MediaWiki image URL: strips small thumbnail transforms like `/scale-to-width-down/268`,
 * builds a deduplication key, and optionally appends a clean `/scale-to-width-down/<maxWidth>` for Vignette CDN.
 */
export function normalizeFandomImageUrl(rawUrl: string, maxWidth = 1400): NormalizedImageUrl | null {
  let s = (rawUrl || '').trim()
  if (!s || IMAGE_DATA_PLACEHOLDER.test(s) || s.startsWith('data:')) return null
  if (s.startsWith('//')) s = 'https:' + s
  if (!/^https?:\/\//i.test(s)) return null

  let parsed: URL
  try { parsed = new URL(s) } catch { return null }

  const host = parsed.hostname.toLowerCase()
  const isVignette = host.includes('nocookie.net') || host.includes('wikia.com') || host.includes('fandom.com')
  let basePath = parsed.pathname
  let isSvgOrGif = /\.(svg|gif)(?:\/|$)/i.test(basePath)

  if (isVignette && VIGNETTE_TRANSFORM_RE.test(basePath)) {
    basePath = basePath.replace(VIGNETTE_TRANSFORM_RE, '$1')
  }

  // Extract a clean readable filename from path
  let fileName = 'image'
  const pathBeforeRev = basePath.split('/revision/')[0]
  const segs = pathBeforeRev.split('/').filter(Boolean)
  if (segs.length) {
    try { fileName = decodeURIComponent(segs[segs.length - 1]).replace(/_/g, ' ') }
    catch { fileName = segs[segs.length - 1].replace(/_/g, ' ') }
  }
  if (/\.svg$/i.test(fileName) || /\.gif$/i.test(fileName)) isSvgOrGif = true

  // Preserve all original query parameters (especially `cb` and `path-prefix=ru`, required by Fandom Vignette CDN)
  const qs = parsed.search || ''
  const pathPrefix = parsed.searchParams.get('path-prefix')?.toLowerCase() ?? ''
  const fallbackUrl = `${parsed.origin}${basePath}${qs}`
  const url = (isVignette && maxWidth > 0 && !isSvgOrGif && /\/revision\/(?:latest|\d+)$/i.test(basePath))
    ? `${parsed.origin}${basePath}/scale-to-width-down/${maxWidth}${qs}`
    : fallbackUrl
  const key = `${host}${pathBeforeRev.toLowerCase()}${pathPrefix ? `?path-prefix=${pathPrefix}` : ''}`
  return { url, fallbackUrl, key, name: fileName }
}

// =====================================================================================
// Internal Wiki Link Extraction
// =====================================================================================

const SKIP_NS_RE = /^(special|служебная|help|справка|talk|обсуждение|user|участник|user_talk|обсуждение_участника|user_blog|блог_участника|blog|блог|template|шаблон|module|модуль|mediawiki|forum|форум|message_wall|стена_обсуждения|project|wiki|media|медиа|file|файл|image|изображение|category|категория):/i

export interface ExtractedWikiLink {
  title: string
  canonicalUrl: string
  isExternal: boolean
}

export function extractWikiLinkTarget(
  href: string,
  site: Pick<FandomSiteInfo, 'server' | 'articlePath' | 'categoryPrefixes' | 'filePrefixes' | 'templatePrefixes'>,
): ExtractedWikiLink | null {
  const raw = (href || '').trim()
  if (!raw || raw.startsWith('#') || /^javascript:/i.test(raw) || /^mailto:/i.test(raw)) return null
  // Red links / edit actions are not real articles
  if (/[?&](action=edit|redlink=1)/i.test(raw)) return null

  const serverHost = (() => { try { return new URL(site.server).hostname.toLowerCase() } catch { return '' } })()
  const wikiPrefix = site.articlePath.includes('$1')
    ? site.articlePath.slice(0, site.articlePath.indexOf('$1'))
    : '/wiki/'

  let pathname = ''
  if (raw.startsWith('/')) {
    pathname = raw.split('#')[0].split('?')[0]
  } else if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw)
      if (u.hostname.toLowerCase() !== serverHost) {
        return { title: '', canonicalUrl: raw, isExternal: true }
      }
      pathname = u.pathname
    } catch {
      return null
    }
  } else {
    return null
  }

  let slug = ''
  if (pathname.startsWith(wikiPrefix)) slug = pathname.slice(wikiPrefix.length)
  else if (pathname.startsWith('/wiki/')) slug = pathname.slice('/wiki/'.length)
  else {
    const langWiki = /^\/[a-z]{2,3}(?:-[a-z]+)?\/wiki\/(.+)$/i.exec(pathname)
    if (langWiki) slug = langWiki[1]
    else return null
  }

  if (!slug) return null
  let decoded = slug
  try { decoded = decodeURIComponent(slug) } catch { /* keep raw */ }
  const title = decoded.replace(/_/g, ' ').trim()
  if (!title) return null

  if (SKIP_NS_RE.test(title.replace(/ /g, '_'))) return null
  const customSkips = [...site.categoryPrefixes, ...site.filePrefixes, ...site.templatePrefixes]
  const colonIdx = title.indexOf(':')
  if (colonIdx > 0) {
    const ns = title.slice(0, colonIdx).trim().toLowerCase()
    if (customSkips.some((p) => p.toLowerCase() === ns)) return null
  }

  return { title, canonicalUrl: buildCanonicalPageUrl(site, title), isExternal: false }
}

// =====================================================================================
// Type Detection & Mapping Heuristics (RU + EN)
// =====================================================================================

const UTILITY_TEMPLATE_RE = /(?:^|[\s:/_-])(navbox|навигация|навбокс|quote|цитата|reflist|примечания|stub|заготовка|main|основная|clear|scroll|tabber|icon|иконка|flag|флаг|cite|источник|disambig|неоднозначн|spoiler|спойлер|gallery|галерея|color|цвет|tooltip|notice|ambox|mbox|cleanup|delete|удалить|stub|перевод|translate|audio|video|youtube|toc|оглавление|cat|категория|lang|язык|en|ru|de|pl|fr|es)(?:$|[\s:/_-])/i

const INFOBOX_HINT_RE = /(?:инфобокс|infobox|карточка|персонаж|локация|город|место|страна|королевство|организация|фракция|гильдия|орден|семья|династия|клан|раса|народ|существо|чудовище|монстр|бестиарий|предмет|оружие|броня|артефакт|зелье|книга|событие|битва|война|способность|заклинание|квест|задание|миссия|карта|хронология|бог|божество|character|person|npc|deity|god|location|place|settlement|city|kingdom|region|realm|planet|organisation|organization|faction|guild|order|group|family|house|dynasty|clan|race|species|ancestry|creature|monster|beast|enemy|boss|item|weapon|armor|armour|artifact|potion|equipment|vehicle|ship|event|battle|war|ability|spell|skill|power|quest|mission|journal|timeline|map)/i

export function isInfoboxTemplate(rawTemplateName: string, templatePrefixes = ['Шаблон', 'Template']): boolean {
  const name = stripNamespacePrefix(rawTemplateName, templatePrefixes).trim()
  if (!name || name.length < 2) return false
  if (UTILITY_TEMPLATE_RE.test(name)) return false
  if (/^(?:infobox|инфобокс|карточка)/i.test(name)) return true
  if (/(?:^|[^\p{L}\p{N}_])(?:infobox|инфобокс|карточка)(?=$|[^\p{L}\p{N}_])/iu.test(name)) return true
  // Short domain templates like "Персонаж (литература)", "Локация", "Character", "Settlement"
  if (name.length <= 48 && INFOBOX_HINT_RE.test(name) && !/(?:список|list|таблица|table|ссылка|link|кнопка|button|шапка|header|подвал|footer)/i.test(name)) {
    return true
  }
  return false
}

const NOISE_CATEGORY_PATTERNS: RegExp[] = [
  /^(?:избранные|хорошие|статусн|незаверш|недописан|короткие|пустые|новые|популярные|все)(?:$|[\s(,:_-])/iu,
  /(?:^|[^\p{L}])(?:заготовк|незавершён|незавершен|к удалению|к улучшению|нуждается в|требует|без источников|без изображен|с неработающ|с ошибками|служебн|скрытые|страницы с|страницы без|статьи с|статьи без|статьи о|инфобокс|шаблон|перевод)/iu,
  /^(?:good|featured|quality|incomplete|short|stub|stubs|all|pages|articles|candidates|cleanup|maintenance|hidden|tracking|templates|infobox|cs1|wikipedia|fandom|wikia|community|wiki)\b/i,
  /\b(?:needing|missing|without|with broken|stubs?|cleanup|deletion|citation|citations|source|sources|images needed|expand|merge|rewrite|spoiler|spoilers|protected|semi-protected|redirects)\b/i,
  /^(?:мужчины|женщины|живые|мёртвые|мертвые|males?|females?|living|deceased|dead|alive|unknown)(?:$|[\s(,:_-])/iu,
]

const SKIP_CATEGORY_PATTERNS: RegExp[] = [
  /(?:^|[^\p{L}])(?:неоднозначност|значения|дизамбиг|disambiguation|disambiguations)/iu,
  /(?:^|[^\p{L}])(?:актёры|актеры|озвучиван|разработчик|создатели игры|авторы книг|писатели|художники|композиторы|реальный мир|достижения|трофеи|патчи|обновления|баги|системные требования|саундтрек|официальный саундтрек|мерч|коллекционн|награды игры)/iu,
  /\b(?:voice actors?|actors?|actresses|developers?|writers?|authors?|artists?|composers?|real[- ]world|achievements?|trophies|patches|updates?|bugs?|soundtracks?|merchandise|staff|cast|crew|behind the scenes|meta|policy|policies|guidelines|help pages|manuals|walkthroughs?)\b/i,
]

export function isNoiseCategory(catName: string): boolean {
  const s = catName.replace(/_/g, ' ').trim()
  if (!s || s.length < 2) return true
  return NOISE_CATEGORY_PATTERNS.some((re) => re.test(s)) || SKIP_CATEGORY_PATTERNS.some((re) => re.test(s))
}

export function isSkipCategory(catName: string): boolean {
  const s = catName.replace(/_/g, ' ').trim()
  if (!s) return false
  return SKIP_CATEGORY_PATTERNS.some((re) => re.test(s))
}

const TYPE_KEYWORD_RULES: Array<{ type: string; re: RegExp; weight: number }> = [
  // Order matters slightly for tie-breaking; specificity weights resolve conflicts.
  { type: 'family', weight: 10, re: /(?:^|[\s(_/-])(семья|семьи|династия|династии|род|роды|знатные дома|благородные дома|дом|дома|фамилия|фамилии|family|families|dynasty|dynasties|noble house|houses|bloodline|bloodlines)(?:$|[\s)_/.,:-])/i },
  { type: 'organisation', weight: 10, re: /(?:^|[\s(_/-])(организация|организации|фракция|фракции|гильдия|гильдии|орден|ордена|ордены|культ|культы|секта|секты|школа|школы|академия|академии|армия|армии|войско|легион|компания|корпорация|корпорации|банда|банды|синдикат|церковь|совет|правительство|партия|клан|кланы|альянс|коалиция|organisation|organisations|organization|organizations|faction|factions|guild|guilds|order|orders|cult|cults|sect|school|schools|academy|army|armies|military|legion|company|corporation|corporations|gang|gangs|syndicate|church|council|government|alliance|group|groups|secret societ|brotherhood|sisterhood)(?:$|[\s)_/.,:-])/i },
  { type: 'character', weight: 9, re: /(?:^|[\s(_/-])(персонаж|персонажи|герой|герои|нпс|npc|люди|человек|бог|боги|божество|божества|правитель|правители|король|короли|королева|император|чародей|чародеи|чародейка|маг|маги|ведьмак|ведьмаки|рыцарь|рыцари|воин|воины|убийца|торговец|торговцы|жрец|жрецы|барды|злодей|злодеи|антагонист|протагонист|спутники|напарники|обитатели|жители|character|characters|person|people|hero|heroes|villain|villains|deity|deities|god|gods|goddess|monarch|monarchs|king|kings|queen|emperor|ruler|rulers|wizard|wizards|mage|mages|witch|witches|knight|knights|warrior|warriors|merchant|merchants|priest|priests|companion|companions|inhabitants|individuals|biography|npcs)(?:$|[\s)_/.,:-])/i },
  { type: 'location', weight: 9, re: /(?:^|[\s(_/-])(локация|локации|место|места|город|города|деревня|деревни|поселение|поселения|посёлок|страна|страны|государство|государства|королевство|королевства|империя|империи|княжество|провинция|провинции|регион|регионы|область|континент|континенты|материк|мир|миры|планета|планеты|измерение|план бытия|замок|замки|крепость|крепости|цитадель|башня|башни|таверна|таверны|трактир|храм|храмы|подземелье|подземелья|руины|лес|леса|гора|горы|река|реки|озеро|море|океан|остров|острова|пустыня|болото|пещера|пещеры|порт|порты|столица|столицы|район|квартал|улица|здание|здания|география|местность|location|locations|place|places|settlement|settlements|city|cities|town|towns|village|villages|metropolis|metropolises|city-state|country|countries|nation|nations|kingdom|kingdoms|empire|empires|realm|realms|province|region|regions|continent|continents|world|worlds|planet|planets|plane|planes|castle|castles|fortress|fortresses|citadel|tower|towers|tavern|taverns|inn|inns|temple|temples|dungeon|dungeons|ruins|forest|forests|mountain|mountains|river|rivers|lake|sea|ocean|island|islands|desert|swamp|cave|caves|port|ports|capital|district|building|buildings|landmark|landmarks|geography)(?:$|[\s)_/.,:-])/i },
  { type: 'race', weight: 10, re: /(?:^|[\s(_/-])(раса|расы|народ|народы|народность|народности|подраса|подрасы|этнос|разумные виды|эльфы|краснолюды|дварфы|гномы|низушки|полурослики|орки|дроу|тифлинги|race|races|species|ancestry|ancestries|subrace|subraces|ethnicity|peoples|humanoids|sentient species|elves|dwarves|gnomes|halflings|orcs)(?:$|[\s)_/.,:-])/i },
  { type: 'creature', weight: 10, re: /(?:^|[\s(_/-])(существо|существа|чудовище|чудовища|монстр|монстры|бестия|бестии|бестиарий|зверь|звери|животное|животные|нежить|вампир|вампиры|демон|демоны|дьявол|дьяволы|дракон|драконы|дух|духи|призрак|призраки|элементаль|элементали|голем|фауна|флора|растение|растения|травы|босс|боссы|враги|противники|creature|creatures|monster|monsters|beast|beasts|animal|animals|bestiary|undead|vampire|vampires|demon|demons|devil|devils|fiend|fiends|dragon|dragons|spirit|spirits|ghost|ghosts|elemental|elementals|construct|fauna|flora|plant|plants|herb|herbs|enemy|enemies|boss|bosses|fauna)(?:$|[\s)_/.,:-])/i },
  { type: 'item', weight: 9, re: /(?:^|[\s(_/-])(предмет|предметы|оружие|меч|мечи|клинок|топор|лук|арбалет|посох|броня|доспех|доспехи|щит|щиты|артефакт|артефакты|реликвия|реликвии|зелье|зелья|эликсир|эликсиры|масло|масла|бомба|бомбы|отвар|алхимия|ингредиент|ингредиенты|книга|книги|том|свиток|свитки|транспорт|корабль|корабли|судно|экипировка|снаряжение|инструмент|инструменты|украшение|кольцо|амулет|талисман|еда|напиток|напитки|алкоголь|валюта|монеты|материал|материалы|вещь|вещи|item|items|weapon|weapons|sword|swords|blade|axe|bow|staff|armor|armour|shield|artifact|artifacts|artefact|relic|relics|potion|potions|elixir|bomb|alchemy|ingredient|ingredients|book|books|scroll|scrolls|vehicle|vehicles|ship|ships|equipment|gear|tool|tools|jewelry|ring|amulet|talisman|food|drink|drinks|currency|material|materials|magic item|magic items|treasure|loot|consumable|consumables|object|objects)(?:$|[\s)_/.,:-])/i },
  { type: 'event', weight: 10, re: /(?:^|[\s(_/-])(событие|события|битва|битвы|сражение|сражения|война|войны|конфликт|конфликты|катаклизм|катастрофа|праздник|праздники|фестиваль|договор|договоры|восстание|революция|осада|поход|вторжение|эпоха|эра|история|event|events|battle|battles|war|wars|conflict|conflicts|catastrophe|cataclysm|holiday|festival|treaty|rebellion|uprising|siege|invasion|incident|massacre|era|historical)(?:$|[\s)_/.,:-])/i },
  { type: 'ability', weight: 10, re: /(?:^|[\s(_/-])(способность|способности|заклинание|заклинания|магия|чары|навык|навыки|умение|умения|черта|черты|знак|знаки|мутаген|мутагены|талант|таланты|сила|силы|техника|техники|ритуал|ритуалы|проклятие|проклятия|благословение|умения|перк|перки|ability|abilities|spell|spells|magic|skill|skills|feat|feats|power|powers|talent|talents|technique|techniques|ritual|rituals|curse|curses|blessing|enchantment|perk|perks|cantrip|class feature)(?:$|[\s)_/.,:-])/i },
  { type: 'quest', weight: 10, re: /(?:^|[\s(_/-])(квест|квесты|задание|задания|миссия|миссии|контракт|контракты|заказ|заказы|приключение|приключения|сюжет|глава|главы|акт|кампания|quest|quests|mission|missions|contract|contracts|adventure|adventures|storyline|chapter|chapters|campaign|side quest|main quest)(?:$|[\s)_/.,:-])/i },
  { type: 'journal', weight: 8, re: /(?:^|[\s(_/-])(журнал|дневник|дневники|письмо|письма|записка|записки|документ|документы|journal|diary|diaries|letter|letters|note|notes|document|documents|codex|lore entry)(?:$|[\s)_/.,:-])/i },
  { type: 'timeline', weight: 11, re: /(?:^|[\s(_/-])(хронология|таймлайн|летопись|timeline|chronology)(?:$|[\s)_/.,:-])/i },
  { type: 'map', weight: 11, re: /(?:^|[\s(_/-])(карта|карты|атлас|map|maps|atlas)(?:$|[\s)_/.,:-])/i },
]

export function guessTypeFromText(name: string): { type: string; weight: number } | null {
  const s = name.replace(/_/g, ' ').trim()
  if (!s) return null
  let best: { type: string; weight: number } | null = null
  for (const r of TYPE_KEYWORD_RULES) {
    if (r.re.test(s)) {
      if (!best || r.weight > best.weight) best = { type: r.type, weight: r.weight }
    }
  }
  return best
}

/** Builds interactive mapping stats & smart default rules from discovered page stubs. */
export function buildMappingOverview(stubs: FandomPageStub[], defaultType = 'note'): MappingOverview {
  const tplCounts = new Map<string, number>()
  const catCounts = new Map<string, number>()

  for (const p of stubs) {
    for (const t of p.infoboxTemplates) tplCounts.set(t, (tplCounts.get(t) ?? 0) + 1)
    for (const c of p.categories) catCounts.set(c, (catCounts.get(c) ?? 0) + 1)
  }

  const templateRules: Record<string, string> = {}
  const templates: MappingStatItem[] = [...tplCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ru'))
    .map(([name, count]) => {
      const guess = guessTypeFromText(name)?.type ?? ''
      if (guess) templateRules[name] = guess
      return { name, count, suggestedType: guess }
    })

  const categoryRules: Record<string, string> = {}
  const tagCategories: Record<string, boolean> = {}
  const categories: MappingStatItem[] = [...catCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ru'))
    .map(([name, count]) => {
      const skip = isSkipCategory(name)
      const noise = isNoiseCategory(name)
      const guess = skip ? 'skip' : (noise ? '' : (guessTypeFromText(name)?.type ?? ''))
      if (guess) categoryRules[name] = guess
      tagCategories[name] = !noise && !skip
      return { name, count, suggestedType: guess, isNoise: noise, isSkip: skip }
    })

  return {
    templates,
    categories,
    defaultConfig: {
      templateRules,
      categoryRules,
      tagCategories,
      pageOverrides: {},
      defaultType,
    },
  }
}

export function resolvePageType(
  stub: Pick<FandomPageStub, 'pageid' | 'title' | 'infoboxTemplates' | 'categories'>,
  mapping: FandomMappingConfig,
  infoboxHint?: string | null,
): string {
  // 1. Explicit per-page override
  const ov = mapping.pageOverrides[stub.pageid]
  if (ov) return ov

  // 2. Skip categories take precedence over heuristics (unless user overrode the page)
  for (const cat of stub.categories) {
    if (mapping.categoryRules[cat] === 'skip') return 'skip'
  }

  // 3. Infobox template rule
  for (const tpl of stub.infoboxTemplates) {
    const mapped = mapping.templateRules[tpl]
    if (mapped) return mapped
  }

  // 4. Category rules (weighted vote across mapped categories)
  const votes = new Map<string, number>()
  for (const cat of stub.categories) {
    const mapped = mapping.categoryRules[cat]
    if (!mapped) continue
    votes.set(mapped, (votes.get(mapped) ?? 0) + 1)
  }
  if (votes.size) {
    let bestType = ''
    let bestScore = -1
    for (const [t, score] of votes) {
      if (score > bestScore) { bestType = t; bestScore = score }
    }
    if (bestType) return bestType
  }

  // 5. Fallback heuristic on infobox hint (from parsed HTML class/fields)
  if (infoboxHint) return infoboxHint

  // 6. Direct guess from infobox template names or categories not explicitly in mapping
  for (const tpl of stub.infoboxTemplates) {
    const g = guessTypeFromText(tpl)
    if (g) return g.type
  }
  for (const cat of stub.categories) {
    if (isNoiseCategory(cat)) continue
    const g = guessTypeFromText(cat)
    if (g) return g.type
  }

  return mapping.defaultType || 'note'
}

// =====================================================================================
// Infobox Extraction (Portable Infobox + Classic Table Infobox)
// =====================================================================================

export interface InfoboxLinkItem {
  title: string
  label: string
  /** Parenthetical qualifier right after the link, e.g. "(бывш.)", "(приёмный отец)", "(former)". */
  note: string
}

export interface InfoboxRow {
  section: string
  source: string
  label: string
  text: string
  lines: string[]
  links: InfoboxLinkItem[]
}

export interface ParsedInfobox {
  title: string
  typeHint: string | null
  primaryImage: { url: string; fallbackUrl: string; name: string; caption: string } | null
  extraImages: Array<{ url: string; fallbackUrl: string; name: string; caption: string }>
  rows: InfoboxRow[]
}

function stripFootnoteRefs(root: HtmlEl): void {
  for (const sup of findAll(root, (el) => el.tag === 'sup' && (hasClass(el, 'reference') || /^\s*\[\d+\]\s*$/.test(normalizedText(el))))) {
    removeNode(sup)
  }
}

function cleanInfoboxValueText(s: string): string {
  return s
    .replace(/\[\d+\]/g, '')
    .replace(/\[(?:citation needed|источник не указан[^\]]*|уточнить)\]/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .trim()
}

function extractImageFromContainer(
  container: HtmlEl,
  site: FandomSiteInfo,
  minSize = 48,
): { url: string; fallbackUrl: string; name: string; caption: string } | null {
  // Prefer an anchor href pointing directly to static.wikia.nocookie.net (full revision)
  const imgs = findAll(container, (el) => el.tag === 'img')
  for (const img of imgs) {
    const w = Number(attr(img, 'width')) || 0
    const h = Number(attr(img, 'height')) || 0
    if ((w > 0 && w < minSize) || (h > 0 && h < minSize)) continue
    const a = closest(img, (e) => e.tag === 'a')
    const candidates = [
      a ? attr(a, 'href') : '',
      attr(img, 'data-src'),
      attr(img, 'src'),
    ]
    for (const c of candidates) {
      const norm = normalizeFandomImageUrl(c)
      if (norm) {
        const fig = closest(img, (e) => e.tag === 'figure')
        const capEl = fig ? findFirst(fig, (e) => e.tag === 'figcaption') : null
        const caption = capEl ? cleanInfoboxValueText(normalizedText(capEl)) : (attr(img, 'alt') || '')
        const name = attr(img, 'data-image-name') || norm.name
        return { url: norm.url, fallbackUrl: norm.fallbackUrl, name, caption }
      }
    }
  }
  void site
  return null
}

function extractLinksWithNotes(container: HtmlEl, site: FandomSiteInfo): InfoboxLinkItem[] {
  const out: InfoboxLinkItem[] = []
  const seen = new Set<string>()
  const anchors = findAll(container, (el) => el.tag === 'a')
  for (const a of anchors) {
    const target = extractWikiLinkTarget(attr(a, 'href'), site)
    if (!target || target.isExternal || !target.title) continue
    const label = cleanInfoboxValueText(normalizedText(a)) || target.title
    // Look at immediately following sibling text node for parenthetical role/status note
    let note = ''
    if (a.parent) {
      const idx = a.parent.children.indexOf(a)
      let tail = ''
      for (let j = idx + 1; j < Math.min(a.parent.children.length, idx + 4); j++) {
        const sib = a.parent.children[j]
        if (sib.kind === 'el' && (sib.tag === 'br' || sib.tag === 'a' || sib.tag === 'li')) break
        tail += textContent(sib, false)
        if (tail.length > 80) break
      }
      const m = /^\s*(?:\(([^)]{1,60})\)|[—–-]\s*([^\n,;]{1,50}))/.exec(tail)
      if (m) note = cleanInfoboxValueText(m[1] ?? m[2] ?? '')
    }
    const key = normTitle(target.title)
    if (!seen.has(key)) {
      seen.add(key)
      out.push({ title: target.title, label, note })
    }
  }
  return out
}

function extractLinesFromValue(valEl: HtmlEl): string[] {
  // Clone-safe read (footnotes already stripped from infobox)
  const lis = findAll(valEl, (el) => el.tag === 'li')
  if (lis.length) {
    return lis.map((li) => cleanInfoboxValueText(normalizedText(li))).filter(Boolean)
  }
  const raw = textContent(valEl, true)
  return raw.split(/\n+/).map(cleanInfoboxValueText).filter(Boolean)
}

function inferTypeFromInfoboxClasses(el: HtmlEl): string | null {
  for (const cls of classList(el)) {
    const m = /^(?:type|pi-theme)-([a-z0-9_-]+)$/i.exec(cls)
    if (!m) continue
    const g = guessTypeFromText(m[1].replace(/[-_]+/g, ' '))
    if (g) return g.type
  }
  return null
}

function inferTypeFromInfoboxRows(rows: InfoboxRow[]): string | null {
  let charScore = 0
  let locScore = 0
  let orgScore = 0
  let itemScore = 0
  let creatureScore = 0
  for (const r of rows) {
    const k = `${r.source} ${r.label}`.toLowerCase()
    if (/(?:^|[^\p{L}])(пол|gender|sex|возраст|age|родители|parents|дети|children|партн|spouse|раса|race|species|род занятий|occupation|цвет глаз|eye color|hair color)(?=$|[^\p{L}])/iu.test(k)) charScore++
    if (/(?:^|[^\p{L}])(население|population|столица|capital|правительство|government|регион|region|континент|continent|климат|climate)(?=$|[^\p{L}])/iu.test(k)) locScore++
    if (/(?:^|[^\p{L}])(основатель|founder|лидер|leader|штаб|headquarters|члены|members|идеология|ideology)(?=$|[^\p{L}])/iu.test(k)) orgScore++
    if (/(?:^|[^\p{L}])(урон|damage|вес|weight|цена|price|cost|редкость|rarity|тип оружия|weapon type|материал|material)(?=$|[^\p{L}])/iu.test(k)) itemScore++
    if (/(?:^|[^\p{L}])(среда обитания|habitat|добыча|loot|трофей|trophy|уязвимост|weakness|класс чудовищ|taxonomy)/iu.test(k)) creatureScore++
  }
  const scores: Array<[string, number]> = [
    ['character', charScore], ['location', locScore], ['organisation', orgScore], ['item', itemScore], ['creature', creatureScore],
  ]
  scores.sort((a, b) => b[1] - a[1])
  return scores[0][1] >= 2 ? scores[0][0] : null
}

/** Extracts Portable Infoboxes and classic infobox tables, removing them from the DOM root. */
export function extractInfoboxes(root: HtmlEl, site: FandomSiteInfo): ParsedInfobox | null {
  const asides = findAll(root, (el) => el.tag === 'aside' && hasClass(el, 'portable-infobox'))
  const tables = asides.length ? [] : findAll(root, (el) => el.tag === 'table' && /\binfobox\b/i.test(attr(el, 'class')))
  const boxes = [...asides, ...tables]
  if (!boxes.length) return null

  const res: ParsedInfobox = { title: '', typeHint: null, primaryImage: null, extraImages: [], rows: [] }
  const seenImgKeys = new Set<string>()

  const pushImg = (img: { url: string; fallbackUrl: string; name: string; caption: string } | null) => {
    if (!img) return
    const k = normalizeFandomImageUrl(img.url)?.key ?? img.url
    if (seenImgKeys.has(k)) return
    seenImgKeys.add(k)
    if (!res.primaryImage) res.primaryImage = img
    else res.extraImages.push(img)
  }

  for (const box of boxes) {
    stripFootnoteRefs(box)
    if (!res.typeHint) res.typeHint = inferTypeFromInfoboxClasses(box)

    if (box.tag === 'aside') {
      // Title (strip tiny inline icon figures inside title first)
      const titleEl = findFirst(box, (el) => hasClass(el, 'pi-title'))
      if (titleEl && !res.title) {
        for (const fig of findAll(titleEl, (e) => e.tag === 'figure' || e.tag === 'img')) removeNode(fig)
        res.title = cleanInfoboxValueText(normalizedText(titleEl))
      }

      // Images: active tab in pi-image-collection first, then remaining tabs / pi-image figures
      const currentTabs = findAll(box, (el) => hasClass(el, 'wds-tab__content') && hasClass(el, 'wds-is-current'))
      for (const tab of currentTabs) pushImg(extractImageFromContainer(tab, site, 48))
      const figImages = findAll(box, (el) => hasClass(el, 'pi-image'))
      for (const fig of figImages) pushImg(extractImageFromContainer(fig, site, 48))

      // Sections & pi-data rows
      const visitGroup = (container: HtmlEl, currentSection: string) => {
        let sec = currentSection
        for (const ch of container.children) {
          if (ch.kind !== 'el') continue
          if (hasClass(ch, 'pi-header')) {
            sec = cleanInfoboxValueText(normalizedText(ch))
            continue
          }
          if (hasClass(ch, 'pi-data')) {
            const labelEl = findFirst(ch, (e) => hasClass(e, 'pi-data-label'))
            const valEl = findFirst(ch, (e) => hasClass(e, 'pi-data-value'))
            if (!valEl) continue
            const source = attr(ch, 'data-source').trim()
            const label = (labelEl ? cleanInfoboxValueText(normalizedText(labelEl)) : '') || source
            const lines = extractLinesFromValue(valEl)
            const text = lines.join(', ')
            if (!text) continue
            const links = extractLinksWithNotes(valEl, site)
            res.rows.push({ section: sec, source, label, text, lines, links })
            continue
          }
          // Horizontal group table inside portable infobox (headers in thead th, values in tbody td)
          if (ch.tag === 'table' && hasClass(ch, 'pi-horizontal-group')) {
            const ths = findAll(ch, (e) => e.tag === 'th')
            const tds = findAll(ch, (e) => e.tag === 'td')
            const count = Math.min(ths.length, tds.length)
            for (let k = 0; k < count; k++) {
              const source = attr(tds[k], 'data-source').trim() || attr(ths[k], 'data-source').trim()
              const label = cleanInfoboxValueText(normalizedText(ths[k])) || source
              const lines = extractLinesFromValue(tds[k])
              const text = lines.join(', ')
              if (!label || !text) continue
              res.rows.push({ section: sec, source, label, text, lines, links: extractLinksWithNotes(tds[k], site) })
            }
            continue
          }
          if (ch.tag === 'section' || ch.tag === 'div') {
            // Inside edition/variant tabbers (e.g. D&D 5e/4e/3e tabs), only read the active tab when present
            if (hasClass(ch, 'wds-tabber') && !hasClass(ch, 'pi-image-collection')) {
              const activeTab = findFirst(ch, (e) => hasClass(e, 'wds-tab__content') && hasClass(e, 'wds-is-current'))
              if (activeTab) { visitGroup(activeTab, sec); continue }
            }
            if (hasClass(ch, 'wds-tab__content') && !hasClass(ch, 'wds-is-current')) {
              const parentTabber = closest(ch.parent, (e) => hasClass(e, 'wds-tabber'))
              if (parentTabber && findFirst(parentTabber, (e) => hasClass(e, 'wds-tab__content') && hasClass(e, 'wds-is-current'))) {
                continue
              }
            }
            visitGroup(ch, sec)
          }
        }
      }
      visitGroup(box, '')
    } else {
      // Classic MediaWiki <table class="infobox">
      let sec = ''
      for (const tr of findAll(box, (e) => e.tag === 'tr')) {
        const cells = tr.children.filter((c): c is HtmlEl => c.kind === 'el' && (c.tag === 'th' || c.tag === 'td'))
        if (cells.length === 1) {
          const only = cells[0]
          const img = extractImageFromContainer(only, site, 60)
          if (img) { pushImg(img); continue }
          const t = cleanInfoboxValueText(normalizedText(only))
          if (t && only.tag === 'th') {
            if (!res.title) res.title = t
            else sec = t
          }
        } else if (cells.length >= 2) {
          const label = cleanInfoboxValueText(normalizedText(cells[0]))
          const valEl = cells[1]
          const lines = extractLinesFromValue(valEl)
          const text = lines.join(', ')
          if (label && text) {
            res.rows.push({ section: sec, source: label, label, text, lines, links: extractLinksWithNotes(valEl, site) })
          }
        }
      }
    }

    removeNode(box)
  }

  if (!res.typeHint) res.typeHint = inferTypeFromInfoboxRows(res.rows)
  return res
}

// =====================================================================================
// Infobox → Structured Entity Fields, Relations, OrgMembers & Attributes
// =====================================================================================

const META_INFOBOX_ROW_RE = /^(?:появления|первое появление|последнее появление|литература|книги|игры|видеоигры|комиксы|комикс|экранизации|сериал|фильм|фильмы|аниме|манга|мультсериал|актёр|актер|актриса|озвучка|озвучивание|актёр озвучивания|актер озвучивания|голос|исполнитель|автор|художник|id|код|код консоли|console|appearances?|first appearance|last appearance|debut|books?|novels?|games?|video games?|comics?|movies?|films?|tv|series|anime|manga|voice|voiced by|portrayed by|actor|actress|cast|designer|illustrator|edition|editions|source|sources|gallery)$/i
const META_INFOBOX_SECTION_RE = /^(?:появления|реальный мир|вне вселенной|медиа|источники|appearances?|real[- ]world|out[- ]of[- ]universe|media|publishing|behind the scenes|meta)$/i

const DEAD_VALUE_RE = /(?:^|[\s,(;/])(мёртв|мертва|мертв|погиб|погибла|убит|убита|казнён|казнена|скончал|умер|умерла|уничтожен|dead|deceased|killed|slain|executed|murdered|died|perished)(?:$|[\s,);/.-])/i
const ALIVE_VALUE_RE = /(?:^|[\s,(;/])(жив|жива|живой|alive|living|active|действует)(?:$|[\s,);/.-])/i
const DEFUNCT_VALUE_RE = /(?:^|[\s,(;/])(распущен|расформирован|уничтожен|ликвидирован|закрыт|прекратил|не существует|defunct|disbanded|dissolved|destroyed|inactive|extinct|collapsed|fallen)(?:$|[\s,);/.-])/i
const EXTINCT_VALUE_RE = /(?:^|[\s,(;/])(вымер|вымира|исчез|уничтожен|extinct|wiped out|eradicated)(?:$|[\s,);/.-])/i
const INACTIVE_NOTE_RE = /(?:бывш|ранее|экс|покинул|изгнан|(?:^|[^\p{L}])р(?=$|[^\p{L}])|former|formerly|ex-|left|expelled|deceased|defected|inactive|past)/iu

export interface ResolvedRef {
  id: string
  type: string
  name: string
  visibility: Visibility
}

interface InfoboxApplyContext {
  entityId: string
  entityType: string
  entityName: string
  visibility: Visibility
  uid: string
  now: number
  skipMetaRows: boolean
  resolveTitle(title: string): ResolvedRef | null
  genId: () => string
  addRelation(rel: Omit<Relation, 'id'>): void
  addOrgMember(orgId: string, charId: string, role: string, status: OrgMembership['status'], vis: Visibility): void
}

function splitAliasList(lines: string[]): string[] {
  const out: string[] = []
  for (const line of lines) {
    // Split on comma or semicolon when not inside quotes/parens
    const parts = line.split(/[;,•·]/g)
    for (let p of parts) {
      p = p.replace(/^["«„']+|["»“']+$/g, '').trim()
      if (p.length >= 2 && p.length <= 90 && !/^(?:см\.|see\b|none|нет|неизвестно|unknown|n\/a|-|—)$/i.test(p)) {
        out.push(p)
      }
    }
  }
  return uniq(out)
}

function narrowVis(a: Visibility, b: Visibility): Visibility {
  const rank: Record<Visibility, number> = { master: 0, custom: 1, members: 2, public: 3 }
  return rank[b] < rank[a] ? b : a
}

function matchKey(row: InfoboxRow, re: RegExp): boolean {
  return re.test(row.source.trim()) || re.test(row.label.trim())
}

function parseOrgNote(note: string): { role: string; status: OrgMembership['status'] } {
  if (!note) return { role: '', status: 'active' }
  const inactive = INACTIVE_NOTE_RE.test(note)
  const cleanRole = note
    .replace(/(?:^|[^\p{L}])(?:бывший|бывшая|бывш\.?|ранее|р|former|formerly|ex-|inactive)(?=$|[^\p{L}])/giu, ' ')
    .replace(/^[\s,;—–-]+|[\s,;—–-]+$/g, '')
    .trim()
  return { role: cleanRole, status: inactive ? 'inactive' : 'active' }
}

export interface InfoboxAppliedResult {
  kind: string
  parentId: string | null
  aliases: string[]
  fields: Record<string, any>
  attributes: Attribute[]
}

export function applyInfobox(infobox: ParsedInfobox, ctx: InfoboxApplyContext): InfoboxAppliedResult {
  let kind = ''
  let parentId: string | null = null
  const aliases: string[] = []
  const fields: Record<string, any> = {}
  const appearance: Array<{ name: string; value: string }> = []
  const personality: Array<{ name: string; value: string }> = []
  const attributes: Attribute[] = []
  let lastAttrSection = ''

  const resolveRefs = (row: InfoboxRow, allowedTypes?: string[]): Array<{ ref: ResolvedRef; link: InfoboxLinkItem }> => {
    const hits: Array<{ ref: ResolvedRef; link: InfoboxLinkItem }> = []
    const seen = new Set<string>()
    for (const link of row.links) {
      const r = ctx.resolveTitle(link.title) ?? ctx.resolveTitle(link.label)
      if (!r || r.id === ctx.entityId || seen.has(r.id)) continue
      if (allowedTypes && !allowedTypes.includes(r.type)) continue
      seen.add(r.id)
      hits.push({ ref: r, link })
    }
    // Also try matching plain text segments if no wiki links were present
    if (!hits.length) {
      for (const seg of row.text.split(/[,;/]/)) {
        const clean = seg.replace(/\([^)]*\)/g, '').trim()
        if (!clean) continue
        const r = ctx.resolveTitle(clean)
        if (!r || r.id === ctx.entityId || seen.has(r.id)) continue
        if (allowedTypes && !allowedTypes.includes(r.type)) continue
        seen.add(r.id)
        hits.push({ ref: r, link: { title: clean, label: clean, note: '' } })
      }
    }
    return hits
  }

  const pushAttr = (row: InfoboxRow, pinned = false) => {
    if (row.section && row.section !== lastAttrSection && !META_INFOBOX_SECTION_RE.test(row.section)) {
      attributes.push({ id: ctx.genId().slice(0, 8), name: row.section, value: '', kind: 'section', isPinned: false })
      lastAttrSection = row.section
    }
    const multiline = row.lines.length > 2 || row.text.length > 110
    attributes.push({
      id: ctx.genId().slice(0, 8),
      name: row.label,
      value: multiline ? row.lines.join('\n') : row.text,
      kind: multiline ? 'multiline' : 'text',
      isPinned: pinned,
    })
  }

  const pushGenericRel = (target: ResolvedRef, label: string, reverseLabel = '', attitude = 0, reverseDir = false) => {
    ctx.addRelation({
      sourceId: reverseDir ? target.id : ctx.entityId,
      targetId: reverseDir ? ctx.entityId : target.id,
      label,
      reverseLabel,
      kind: 'generic',
      attitude,
      colour: '',
      isPinned: false,
      deleted: false,
      visibility: narrowVis(ctx.visibility, target.visibility),
      allowedUids: [],
      createdBy: ctx.uid,
      createdAt: ctx.now,
      updatedAt: ctx.now,
      updatedBy: ctx.uid,
    })
  }

  const pushKinRel = (sourceId: string, targetId: string, kindRel: RelationKind, label: string, reverseLabel: string, targetVis: Visibility) => {
    ctx.addRelation({
      sourceId,
      targetId,
      label,
      reverseLabel,
      kind: kindRel,
      attitude: 0,
      colour: '',
      isPinned: false,
      deleted: false,
      visibility: narrowVis(ctx.visibility, targetVis),
      allowedUids: [],
      createdBy: ctx.uid,
      createdAt: ctx.now,
      updatedAt: ctx.now,
      updatedBy: ctx.uid,
    })
  }

  let pinnedCount = 0

  for (const row of infobox.rows) {
    if (ctx.skipMetaRows && (META_INFOBOX_SECTION_RE.test(row.section) || META_INFOBOX_ROW_RE.test(row.source) || META_INFOBOX_ROW_RE.test(row.label))) {
      continue
    }
    // Skip "см. ..." / "see ..." stub pointers
    if (/^(?:см\.|see\b)/i.test(row.text) && row.text.length < 60 && !row.links.length) continue

    // Aliases (universal)
    if (matchKey(row, /^(?:прозвищ|псевдоним|также известен|также известна|другие имена|альтернативн|эпитет|alias|aliases|aka|also known as|nickname|nicknames|other names?|epithets?)/i)) {
      aliases.push(...splitAliasList(row.lines))
      continue
    }

    // Character-specific mapping
    if (ctx.entityType === 'character') {
      if (matchKey(row, /^(?:титул|звание|должность|сан|ранг|title|titles|rank|position|office)/i)) {
        if (!fields.title) fields.title = row.text.slice(0, 180)
        else pushAttr(row, false)
        continue
      }
      if (matchKey(row, /^(?:возраст|age)/i)) {
        if (!fields.age) fields.age = row.text.slice(0, 100)
        continue
      }
      if (matchKey(row, /^(?:пол|гендер|sex|gender)$/i)) {
        if (!fields.sex) fields.sex = row.text.slice(0, 60)
        continue
      }
      if (matchKey(row, /^(?:местоимен|pronouns?)/i)) {
        if (!fields.pronouns) fields.pronouns = row.text.slice(0, 60)
        continue
      }
      if (matchKey(row, /^(?:статус|состояние|жизненный статус|status|state)$/i)) {
        if (DEAD_VALUE_RE.test(row.text) && !ALIVE_VALUE_RE.test(row.text)) {
          fields.isDead = true
          continue
        }
        pushAttr(row, pinnedCount++ < 4)
        continue
      }
      if (matchKey(row, /^(?:смерть|дата смерти|погиб|умер|death|died)$/i)) {
        if (!/^(?:нет|жив|alive|no|none|—|-)$/i.test(row.text)) fields.isDead = true
        pushAttr(row, pinnedCount++ < 4)
        continue
      }
      if (matchKey(row, /^(?:род занятий|профессия|занятие|класс|роль|деятельность|occupation|profession|class|role|vocation)/i)) {
        if (!kind) kind = row.lines[0]?.slice(0, 80) || row.text.slice(0, 80)
        if (row.lines.length > 1 || row.text.length > 80) pushAttr(row, pinnedCount++ < 4)
        continue
      }
      if (matchKey(row, /^(?:раса|вид|народ|народность|происхождение|race|species|ancestry|ethnicity|nationality)/i)) {
        const races = resolveRefs(row, ['race'])
        if (races.length) {
          fields.raceIds = uniq([...(fields.raceIds ?? []), ...races.map((x) => x.ref.id)])
          // Keep text attribute too if extra details exist (e.g. "Человек (Ведьмак)")
          if (row.text.length > races.map((x) => x.link.label).join(', ').length + 4) pushAttr(row, pinnedCount++ < 4)
          continue
        }
        pushAttr(row, pinnedCount++ < 5)
        continue
      }
      if (matchKey(row, /^(?:семья|дом|род|династия|клан|family|house|dynasty|clan|noble house)$/i)) {
        const fams = resolveRefs(row, ['family'])
        if (fams.length) {
          fields.familyIds = uniq([...(fields.familyIds ?? []), ...fams.map((x) => x.ref.id)])
          continue
        }
        // If links point to characters instead of a family entity, add as generic relative relations
        const chars = resolveRefs(row, ['character'])
        if (chars.length) {
          for (const c of chars) pushGenericRel(c.ref, c.link.note || 'родственник', 'родственник')
          continue
        }
        pushAttr(row, pinnedCount++ < 4)
        continue
      }
      if (matchKey(row, /^(?:местонахождение|место проживания|проживание|дом|резиденция|родина|место рождения|родной край|локация|location|residence|home|hometown|birthplace|origin|base)/i)) {
        const locs = resolveRefs(row, ['location'])
        if (locs.length && !fields.locationId) {
          fields.locationId = locs[0].ref.id
          if (locs.length > 1) pushAttr(row, false)
          continue
        }
        pushAttr(row, pinnedCount++ < 4)
        continue
      }
      if (matchKey(row, /^(?:принадлеж|организац|фракци|гильди|орден|школа|состоит|верность|affiliation|affiliations|organization|organisation|faction|guild|order|allegiance|loyalty|membership|group)/i)) {
        const orgs = resolveRefs(row, ['organisation'])
        for (const o of orgs) {
          const { role, status } = parseOrgNote(o.link.note)
          ctx.addOrgMember(o.ref.id, ctx.entityId, role, status, narrowVis(ctx.visibility, o.ref.visibility))
        }
        // Also resolve families if an affiliation points to a House/Family
        const fams = resolveRefs(row, ['family'])
        if (fams.length) fields.familyIds = uniq([...(fields.familyIds ?? []), ...fams.map((x) => x.ref.id)])
        // Keep attribute if some affiliations weren't resolved as entities
        if (orgs.length + fams.length < Math.max(1, row.lines.length)) pushAttr(row, pinnedCount++ < 4)
        continue
      }
      // Genealogy relations
      if (matchKey(row, /^(?:родители|отец|мать|приёмн\w* родите|приемн\w* родите|parents?|father|mother|adoptive)/i)) {
        const parents = resolveRefs(row, ['character'])
        for (const p of parents) {
          const lbl = p.link.note || (/отец|father/i.test(row.label) ? 'отец' : /мать|mother/i.test(row.label) ? 'мать' : 'родитель')
          pushKinRel(p.ref.id, ctx.entityId, 'parent', lbl, 'ребёнок', p.ref.visibility)
        }
        if (parents.length < Math.max(1, row.links.length || 1)) pushAttr(row, false)
        continue
      }
      if (matchKey(row, /^(?:дети|сын|дочь|сыновья|дочери|потомки|children|child|son|sons|daughter|daughters|offspring)/i)) {
        const kids = resolveRefs(row, ['character'])
        for (const k of kids) {
          pushKinRel(ctx.entityId, k.ref.id, 'parent', 'родитель', k.link.note || 'ребёнок', k.ref.visibility)
        }
        if (kids.length < Math.max(1, row.links.length || 1)) pushAttr(row, false)
        continue
      }
      if (matchKey(row, /^(?:супруг|муж|жена|брак|партнёр|партнер|возлюблен|любовн|spouses?|husband|wife|partners?|consort|lover|romance)/i)) {
        const spouses = resolveRefs(row, ['character'])
        for (const s of spouses) {
          const lbl = /партн|возлюб|partner|lover/i.test(row.label) ? 'партнёр' : 'супруг(а)'
          pushKinRel(ctx.entityId, s.ref.id, 'spouse', lbl, lbl, s.ref.visibility)
        }
        if (spouses.length < Math.max(1, row.links.length || 1)) pushAttr(row, false)
        continue
      }
      if (matchKey(row, /^(?:братья|сёстры|сестры|брат|сестра|siblings?|brothers?|sisters?)/i)) {
        const sibs = resolveRefs(row, ['character'])
        for (const s of sibs) {
          pushKinRel(ctx.entityId, s.ref.id, 'sibling', 'брат/сестра', 'брат/сестра', s.ref.visibility)
        }
        if (sibs.length < Math.max(1, row.links.length || 1)) pushAttr(row, false)
        continue
      }
      if (matchKey(row, /^(?:родственник|relatives?)/i)) {
        const rels = resolveRefs(row, ['character'])
        for (const r of rels) pushGenericRel(r.ref, r.link.note || 'родственник', 'родственник')
        if (rels.length < Math.max(1, row.links.length || 1)) pushAttr(row, false)
        continue
      }
      if (matchKey(row, /^(?:наставник|учитель|мастер|mentor|mentors|teacher|master)/i)) {
        const mentors = resolveRefs(row, ['character'])
        for (const m of mentors) pushGenericRel(m.ref, 'наставник', 'ученик', 30, true)
        if (!mentors.length) pushAttr(row, false)
        continue
      }
      if (matchKey(row, /^(?:ученик|ученики|подмастер|apprentice|apprentices|student|students)/i)) {
        const students = resolveRefs(row, ['character'])
        for (const s of students) pushGenericRel(s.ref, 'наставник', 'ученик', 30, false)
        if (!students.length) pushAttr(row, false)
        continue
      }
      // Appearance & Personality pairs
      if (matchKey(row, /^(?:рост|вес|глаза|цвет глаз|волосы|цвет волос|кожа|цвет кожи|телосложение|внешность|отличительные черты|шрамы|height|weight|eyes?|eye color|hair|hair color|skin|skin color|build|appearance|distinguishing)/i)) {
        appearance.push({ name: row.label, value: row.text })
        continue
      }
      if (matchKey(row, /^(?:мировоззрение|характер|личность|убеждения|вера|религия|божество|покровитель|цели|страхи|alignment|personality|traits?|ideals?|goals?|fears?|religion|faith|deity|patron)/i)) {
        personality.push({ name: row.label, value: row.text })
        continue
      }
    }

    // Location-specific mapping
    if (ctx.entityType === 'location') {
      if (matchKey(row, /^(?:тип|категория|вид|type|category|classification|settlement type)$/i)) {
        if (!kind) kind = row.lines[0]?.slice(0, 80) || row.text.slice(0, 80)
        continue
      }
      if (matchKey(row, /^(?:входит в|регион|страна|государство|королевство|империя|континент|мир|планета|местоположение|находится|расположен|область|провинция|part of|region|country|kingdom|empire|continent|world|plane|located in|location|territory|realm)/i)) {
        const parents = resolveRefs(row, ['location'])
        if (parents.length && !parentId) {
          parentId = parents[0].ref.id
          if (parents.length > 1) pushAttr(row, pinnedCount++ < 4)
          continue
        }
        pushAttr(row, pinnedCount++ < 4)
        continue
      }
      if (matchKey(row, /^(?:правитель|правители|глава|лидер|владелец|мэр|король|лорд|ruler|rulers|leader|leaders|lord|mayor|governor|head)/i)) {
        const leaders = resolveRefs(row, ['character', 'organisation', 'family'])
        for (const l of leaders) pushGenericRel(l.ref, 'правитель', 'владения', 0, true)
        pushAttr(row, pinnedCount++ < 4)
        continue
      }
    }

    // Organisation-specific mapping
    if (ctx.entityType === 'organisation') {
      if (matchKey(row, /^(?:тип|вид|категория|type|kind|category)$/i)) {
        if (!kind) kind = row.lines[0]?.slice(0, 80) || row.text.slice(0, 80)
        continue
      }
      if (matchKey(row, /^(?:статус|состояние|status|state)$/i)) {
        if (DEFUNCT_VALUE_RE.test(row.text) && !ALIVE_VALUE_RE.test(row.text)) {
          fields.isDefunct = true
          continue
        }
        pushAttr(row, pinnedCount++ < 4)
        continue
      }
      if (matchKey(row, /^(?:входит в|часть|головная|parent|part of|parent organization)/i)) {
        const parents = resolveRefs(row, ['organisation'])
        if (parents.length && !parentId) { parentId = parents[0].ref.id; continue }
      }
      if (matchKey(row, /^(?:штаб|штаб-квартира|база|резиденция|локация|локации|территория|регион|расположение|headquarters|hq|base|location|locations|territory|region|seat)/i)) {
        const locs = resolveRefs(row, ['location'])
        if (locs.length) {
          fields.locationIds = uniq([...(fields.locationIds ?? []), ...locs.map((x) => x.ref.id)])
          if (locs.length >= row.lines.length) continue
        }
        pushAttr(row, pinnedCount++ < 4)
        continue
      }
      if (matchKey(row, /^(?:участники|члены|состав|известные члены|лидер|лидеры|глава|основатель|основатели|руководитель|members|notable members|leader|leaders|founder|founders|head|commander)/i)) {
        const chars = resolveRefs(row, ['character'])
        const defaultRole = /основат|founder/i.test(row.label) ? 'Основатель'
          : /лидер|глава|руковод|leader|head|commander/i.test(row.label) ? 'Лидер' : ''
        for (const c of chars) {
          const parsed = parseOrgNote(c.link.note)
          ctx.addOrgMember(ctx.entityId, c.ref.id, parsed.role || defaultRole, parsed.status, narrowVis(ctx.visibility, c.ref.visibility))
        }
        if (chars.length < Math.max(1, row.links.length || 1)) pushAttr(row, pinnedCount++ < 4)
        continue
      }
    }

    // Family-specific mapping
    if (ctx.entityType === 'family') {
      if (matchKey(row, /^(?:тип|type)$/i)) {
        if (!kind) kind = row.lines[0]?.slice(0, 80) || row.text.slice(0, 80)
        continue
      }
      if (matchKey(row, /^(?:резиденция|замок|столица|земли|родина|локация|seat|residence|castle|lands|homeland|location|headquarters)/i)) {
        const locs = resolveRefs(row, ['location'])
        if (locs.length && !fields.locationId) { fields.locationId = locs[0].ref.id; continue }
      }
      if (matchKey(row, /^(?:старшая ветвь|дом|родительский|parent|cadet of|branch of)/i)) {
        const parents = resolveRefs(row, ['family'])
        if (parents.length && !parentId) { parentId = parents[0].ref.id; continue }
      }
    }

    // Item-specific mapping
    if (ctx.entityType === 'item') {
      if (matchKey(row, /^(?:тип|категория|вид|type|category|kind|weapon type|armor type)$/i)) {
        if (!kind) kind = row.lines[0]?.slice(0, 80) || row.text.slice(0, 80)
        continue
      }
      if (matchKey(row, /^(?:цена|стоимость|price|cost|value)$/i)) {
        if (!fields.price) { fields.price = row.text.slice(0, 100); continue }
      }
      if (matchKey(row, /^(?:вес|масса|weight|mass)$/i)) {
        if (!fields.weight) { fields.weight = row.text.slice(0, 100); continue }
      }
      if (matchKey(row, /^(?:размер|длина|габариты|size|length)$/i)) {
        if (!fields.size) { fields.size = row.text.slice(0, 100); continue }
      }
      if (matchKey(row, /^(?:владелец|хозяин|носитель|owner|owners|wielder|holder|bearer|user)$/i)) {
        const owners = resolveRefs(row, ['character', 'organisation', 'family'])
        if (owners.length && !fields.ownerId) { fields.ownerId = owners[0].ref.id; continue }
      }
      if (matchKey(row, /^(?:местонахождение|локация|найдено|где найти|location|found in|where)/i)) {
        const locs = resolveRefs(row, ['location'])
        if (locs.length && !fields.locationId) { fields.locationId = locs[0].ref.id; continue }
      }
      if (matchKey(row, /^(?:создатель|мастер|кузнец|автор|creator|maker|forged by|crafted by|author)/i)) {
        const creators = resolveRefs(row, ['character', 'organisation', 'race'])
        for (const c of creators) pushGenericRel(c.ref, 'создатель', 'творение', 0, true)
        if (creators.length) continue
      }
    }

    // Race / Creature-specific mapping
    if (ctx.entityType === 'race' || ctx.entityType === 'creature') {
      if (matchKey(row, /^(?:тип|класс|вид|категория|классификация|type|class|category|classification|taxonomy)$/i)) {
        if (!kind) kind = row.lines[0]?.slice(0, 80) || row.text.slice(0, 80)
        continue
      }
      if (matchKey(row, /^(?:статус|состояние|status)$/i)) {
        if (EXTINCT_VALUE_RE.test(row.text)) { fields.isExtinct = true; continue }
      }
      if (matchKey(row, /^(?:ареал|место обитания|места обитания|среда обитания|родина|локации|habitat|homeland|native|locations?|region)/i)) {
        const locs = resolveRefs(row, ['location'])
        if (locs.length) {
          fields.locationIds = uniq([...(fields.locationIds ?? []), ...locs.map((x) => x.ref.id)])
          if (locs.length >= row.lines.length) continue
        }
      }
      if (matchKey(row, /^(?:подвид|предок|родственный|parent|subrace of|related)/i)) {
        const parents = resolveRefs(row, [ctx.entityType])
        if (parents.length && !parentId) { parentId = parents[0].ref.id; continue }
      }
    }

    // Event-specific mapping
    if (ctx.entityType === 'event') {
      if (matchKey(row, /^(?:тип|вид|type|kind)$/i)) {
        if (!kind) kind = row.lines[0]?.slice(0, 80) || row.text.slice(0, 80)
        continue
      }
      if (matchKey(row, /^(?:дата|год|время|период|эпоха|date|year|time|period|when|era)$/i)) {
        if (!fields.date) { fields.date = row.text.slice(0, 120); continue }
      }
      if (matchKey(row, /^(?:место|локация|локации|где|place|location|where)/i)) {
        const locs = resolveRefs(row, ['location'])
        if (locs.length && !fields.locationId) { fields.locationId = locs[0].ref.id; continue }
      }
    }

    // Quest-specific mapping
    if (ctx.entityType === 'quest') {
      if (matchKey(row, /^(?:тип|категория|type|category)$/i)) {
        if (!kind) kind = row.lines[0]?.slice(0, 80) || row.text.slice(0, 80)
        continue
      }
      if (matchKey(row, /^(?:квестодатель|заказчик|выдаёт|выдает|giver|quest giver|patron|npc)/i)) {
        const givers = resolveRefs(row, ['character', 'organisation'])
        if (givers.length && !fields.giverId) { fields.giverId = givers[0].ref.id; continue }
      }
      if (matchKey(row, /^(?:локация|место|регион|location|area|region)/i)) {
        const locs = resolveRefs(row, ['location'])
        if (locs.length && !fields.locationId) { fields.locationId = locs[0].ref.id; continue }
      }
      if (matchKey(row, /^(?:дата|глава|акт|date|chapter|act)/i)) {
        if (!fields.date) { fields.date = row.text.slice(0, 100); continue }
      }
    }

    // Ability-specific mapping
    if (ctx.entityType === 'ability') {
      if (matchKey(row, /^(?:тип|школа|традиция|категория|type|school|tradition|category)$/i)) {
        if (!kind) kind = row.lines[0]?.slice(0, 80) || row.text.slice(0, 80)
        continue
      }
      if (matchKey(row, /^(?:заряды|стоимость|расход|мана|ячейка|перезарядка|charges|cost|mana|uses|cooldown)$/i)) {
        if (!fields.charges) { fields.charges = row.text.slice(0, 100); continue }
      }
    }

    // Generic allies / enemies relations (works for characters, organisations, families, locations)
    if (matchKey(row, /^(?:союзники|друзья|allies|friends|partner factions?)/i)) {
      const targets = resolveRefs(row, ['character', 'organisation', 'family', 'location'])
      for (const t of targets) pushGenericRel(t.ref, 'союзник', 'союзник', 50)
      if (targets.length >= Math.max(1, row.links.length)) continue
    }
    if (matchKey(row, /^(?:враги|противники|соперники|enemies|rivals|opponents|antagonists)/i)) {
      const targets = resolveRefs(row, ['character', 'organisation', 'family', 'location'])
      for (const t of targets) pushGenericRel(t.ref, 'враг', 'враг', -50)
      if (targets.length >= Math.max(1, row.links.length)) continue
    }

    // Fallback: store as a clean entity attribute (pin the first few informative rows)
    pushAttr(row, pinnedCount++ < 5)
  }

  const dedupePairs = (list: Array<{ name: string; value: string }>) => {
    const seen = new Set<string>()
    return list.filter((p) => {
      const k = `${normTitle(p.name)}|${normTitle(p.value)}`
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
  }
  if (appearance.length) fields.appearance = dedupePairs(appearance)
  if (personality.length) fields.personality = dedupePairs(personality)

  const seenAttrKeys = new Set<string>()
  const dedupedAttrs = attributes.filter((a) => {
    if (a.kind === 'section') return true
    const k = `${normTitle(a.name)}|${normTitle(a.value)}`
    if (seenAttrKeys.has(k)) return false
    seenAttrKeys.add(k)
    return true
  })

  return { kind, parentId, aliases: uniq(aliases), fields, attributes: dedupedAttrs }
}

// =====================================================================================
// Article Body HTML Cleaner & Converter
// =====================================================================================

const REMOVE_CLASS_RE = /\b(toc|mw-editsection|navbox|vertical-navbox|navbox-container|messagebox|ambox|mbox|ombox|tmbox|imbox|fmbox|cmbox|stub|hatnote|dablink|noprint|mw-empty-elt|page-header__actions|wikia-menu-button|reflist|references|mw-references-wrap|printfooter|catlinks|magnify|thumb-caption-edit|editsection|mw-jump-link|fandom-ad|ad-slot|mobile-hidden|wikia-ad|social-buttons|license-description)\b/i

const META_SECTION_HEADING_RE = /^(?:примечания|ссылки|внешние ссылки|источники|см\.?\s*также|смотрите также|появления|появления в литературе|появления в играх|появления в комиксах|литература|библиография|навигация|интересные факты и ссылки|актёры озвучивания|актеры озвучивания|references|notes|footnotes|external links|see also|appearances|sources|bibliography|citations|further reading|navigation|behind the scenes)$/i

const GALLERY_SECTION_HEADING_RE = /^(?:галерея|изображения|скриншоты|gallery|images|screenshots|media)$/i

const ALLOWED_TAGS = new Set([
  'p', 'br', 'hr', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code',
  'strong', 'b', 'em', 'i', 'u', 's', 'del', 'sub', 'sup', 'a', 'span', 'img',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'dl', 'dt', 'dd',
])

export interface CleanBodyOptions {
  site: FandomSiteInfo
  imageMode: FandomImageMode
  maxImagesPerPage: number
  keepUnresolvedLinks: boolean
  stripMetaSections: boolean
  resolveLink(title: string): { id: string; name: string } | null
  registerImage(norm: NormalizedImageUrl, name: string): string | null
  stats: { mentions: number; unresolved: number; inlineImages: number }
}

function isRemovableClutter(el: HtmlEl): boolean {
  if (el.tag === 'script' || el.tag === 'style' || el.tag === 'link' || el.tag === 'meta' || el.tag === 'button' || el.tag === 'input' || el.tag === 'form' || el.tag === 'svg') {
    return true
  }
  const id = attr(el, 'id').toLowerCase()
  if (id === 'toc' || id === 'catlinks' || id === 'siteSub' || id === 'contentSub') return true
  const cls = attr(el, 'class')
  if (cls && REMOVE_CLASS_RE.test(cls)) return true
  if (el.tag === 'sup' && (hasClass(el, 'reference') || /^\s*\[\d+\]\s*$/.test(normalizedText(el)))) return true
  if (el.tag === 'span' && /^\s*\[\s*(?:править|edit|источник не указан|citation needed)\s*\]\s*$/i.test(normalizedText(el))) return true
  const style = attr(el, 'style')
  if (/display\s*:\s*none/i.test(style)) return true
  return false
}

function extractBestImgInfo(el: HtmlEl): { norm: NormalizedImageUrl; name: string; alt: string; w: number; h: number } | null {
  const imgs = el.tag === 'img' ? [el] : findAll(el, (n) => n.tag === 'img')
  for (const img of imgs) {
    const w = Number(attr(img, 'width')) || 0
    const h = Number(attr(img, 'height')) || 0
    // Skip tiny inline icons / flags / medallions
    if ((w > 0 && w <= 36) || (h > 0 && h <= 36)) continue
    const a = closest(img, (p) => p.tag === 'a')
    const href = a ? attr(a, 'href') : ''
    const candidates = [
      /nocookie\.net|wikia\.com/i.test(href) ? href : '',
      attr(img, 'data-src'),
      attr(img, 'src'),
    ]
    for (const c of candidates) {
      const norm = normalizeFandomImageUrl(c)
      if (!norm) continue
      const alt = cleanInfoboxValueText(attr(img, 'alt') || '')
      const name = attr(img, 'data-image-name') || norm.name
      return { norm, name, alt, w, h }
    }
  }
  return null
}

function makeWikiImgNode(imageId: string, alt: string, caption: string, align: 'left' | 'right' | 'center'): HtmlEl {
  const img = createEl('img', { 'data-image-id': imageId, alt })
  const children: HtmlNode[] = [img]
  if (caption) children.push(createEl('span', { class: 'wiki-img-cap' }, [createText(caption)]))
  return createEl('span', { class: 'wiki-img', 'data-align': align }, children)
}

function headingLevel(el: HtmlEl): number {
  const m = /^h([1-6])$/.exec(el.tag)
  return m ? Number(m[1]) : 0
}

/** Strips a heading and all following sibling nodes up to the next heading of equal or higher level. */
function stripMatchingSections(container: HtmlEl, shouldStrip: (headingText: string) => boolean): void {
  let i = 0
  while (i < container.children.length) {
    const ch = container.children[i]
    if (ch.kind === 'el') {
      const lvl = headingLevel(ch)
      if (lvl > 0) {
        const title = normalizedText(ch)
        if (shouldStrip(title)) {
          removeNode(ch)
          while (i < container.children.length) {
            const next = container.children[i]
            if (next.kind === 'el') {
              const nl = headingLevel(next)
              if (nl > 0 && nl <= lvl) break
            }
            removeNode(next)
          }
          continue
        }
      }
    }
    i++
  }
}

function unwrapElement(el: HtmlEl): void {
  replaceNode(el, [...el.children])
}

export function cleanArticleHtml(root: HtmlEl, opts: CleanBodyOptions): string {
  // Unwrap .mw-parser-output wrapper if present so top-level sections are direct children
  const parserOut = findFirst(root, (el) => hasClass(el, 'mw-parser-output'))
  const body = parserOut ?? root

  // 1. Remove clutter elements
  for (const el of findAll(body, isRemovableClutter)) {
    if (el.parent) removeNode(el)
  }

  // 2. Strip trailing / meta sections (and Gallery section if galleries are disabled)
  const includeGalleries = opts.imageMode === 'all_with_galleries'
  const includeInlineImgs = opts.imageMode === 'infobox_and_body' || opts.imageMode === 'all_with_galleries'
  if (opts.stripMetaSections || !includeGalleries) {
    stripMatchingSections(body, (title) => {
      if (!includeGalleries && GALLERY_SECTION_HEADING_RE.test(title)) return true
      if (opts.stripMetaSections && META_SECTION_HEADING_RE.test(title)) return true
      return false
    })
  }

  let pageImages = 0
  const canAddImage = () => opts.maxImagesPerPage <= 0 || pageImages < opts.maxImagesPerPage

  // 3. Handle Fandom galleries (.wikia-gallery, ul.gallery)
  for (const gal of findAll(body, (el) => hasClass(el, 'wikia-gallery') || (el.tag === 'ul' && hasClass(el, 'gallery')))) {
    if (!gal.parent) continue
    if (!includeGalleries) { removeNode(gal); continue }
    const items = findAll(gal, (e) => hasClass(e, 'wikia-gallery-item') || hasClass(e, 'gallerybox'))
    const nodes: HtmlNode[] = []
    for (const item of items) {
      if (!canAddImage()) break
      const info = extractBestImgInfo(item)
      if (!info) continue
      const imgId = opts.registerImage(info.norm, info.name)
      if (!imgId) continue
      const capEl = findFirst(item, (e) => hasClass(e, 'lightbox-caption') || hasClass(e, 'gallerytext'))
      const caption = capEl ? cleanInfoboxValueText(normalizedText(capEl)) : ''
      nodes.push(makeWikiImgNode(imgId, info.alt || caption, caption, 'center'))
      pageImages++
      opts.stats.inlineImages++
    }
    if (nodes.length) replaceNode(gal, [createEl('p', {}, nodes)])
    else removeNode(gal)
  }

  // 4. Handle <figure> and classic MediaWiki .thumb containers
  for (const fig of findAll(body, (el) => el.tag === 'figure' || hasClass(el, 'thumb'))) {
    if (!fig.parent) continue
    if (!includeInlineImgs || !canAddImage()) { removeNode(fig); continue }
    const info = extractBestImgInfo(fig)
    if (!info) { removeNode(fig); continue }
    const imgId = opts.registerImage(info.norm, info.name)
    if (!imgId) { removeNode(fig); continue }
    const capEl = findFirst(fig, (e) => e.tag === 'figcaption' || hasClass(e, 'thumbcaption'))
    const caption = capEl ? cleanInfoboxValueText(normalizedText(capEl)) : ''
    const cls = attr(fig, 'class')
    const align: 'left' | 'right' | 'center' = /\b(?:tleft|mw-halign-left|floatleft)\b/.test(cls) ? 'left'
      : /\b(?:tright|mw-halign-right|floatright)\b/.test(cls) ? 'right' : 'center'
    replaceNode(fig, [makeWikiImgNode(imgId, info.alt || caption, caption, align)])
    pageImages++
    opts.stats.inlineImages++
  }

  // 5. Convert Fandom quote boxes (.quote, .cquote, quote tables) into semantic <blockquote>
  for (const q of findAll(body, (el) => (el.tag === 'table' || el.tag === 'div') && /\b(?:quote|cquote|pullquote|blockquote)\b/i.test(attr(el, 'class')))) {
    if (!q.parent) continue
    const txt = textContent(q, true).split(/\n+/).map((l) => l.replace(/^[«»“”"„\s]+|[«»“”"„\s]+$/g, '').trim()).filter(Boolean)
    if (!txt.length) { removeNode(q); continue }
    const bq = createEl('blockquote', {}, txt.map((line) => createEl('p', {}, [createText(line)])))
    replaceNode(q, [bq])
  }

  // 6. Unwrap <noscript> blocks whose sibling isn't already converted, and handle standalone <img>
  for (const ns of findAll(body, (el) => el.tag === 'noscript')) {
    if (ns.parent) removeNode(ns)
  }
  for (const img of findAll(body, (el) => el.tag === 'img' && !attr(el, 'data-image-id'))) {
    if (!img.parent) continue
    if (!includeInlineImgs || !canAddImage()) { removeNode(img); continue }
    const info = extractBestImgInfo(img)
    if (!info) { removeNode(img); continue }
    const imgId = opts.registerImage(info.norm, info.name)
    if (!imgId) { removeNode(img); continue }
    const wrapA = closest(img, (e) => e.tag === 'a' && !normalizedText(e))
    const target = wrapA ?? img
    replaceNode(target, [makeWikiImgNode(imgId, info.alt, '', 'center')])
    pageImages++
    opts.stats.inlineImages++
  }

  // 7. Convert wiki links to @mentions (or plain text / external links)
  for (const a of findAll(body, (el) => el.tag === 'a' && !attr(el, 'data-entity-id'))) {
    if (!a.parent) continue
    const href = attr(a, 'href')
    const linkText = normalizedText(a)
    if (!linkText && !findFirst(a, (e) => e.tag === 'img')) { removeNode(a); continue }

    const target = extractWikiLinkTarget(href, opts.site)
    if (!target) {
      // Unwrap redlink / edit link / anchor link to plain text
      unwrapElement(a)
      continue
    }
    if (target.isExternal) {
      a.attrs = { href: target.canonicalUrl, target: '_blank', rel: 'noopener noreferrer' }
      continue
    }
    const resolved = opts.resolveLink(target.title) ?? opts.resolveLink(linkText)
    if (resolved) {
      opts.stats.mentions++
      const customLabel = normTitle(linkText) !== normTitle(resolved.name) && linkText
      const attrs: Record<string, string> = { class: 'mention', 'data-entity-id': resolved.id }
      if (customLabel) attrs['data-label'] = linkText
      const mentionEl = createEl('a', attrs, [createText(linkText || resolved.name)])
      replaceNode(a, [mentionEl])
    } else {
      opts.stats.unresolved++
      if (opts.keepUnresolvedLinks) {
        a.attrs = { href: target.canonicalUrl, target: '_blank', rel: 'noopener noreferrer' }
      } else {
        unwrapElement(a)
      }
    }
  }

  // 8. Normalize tags & strip theme-breaking inline attributes
  const normalizeNode = (el: HtmlEl) => {
    for (const ch of [...el.children]) {
      if (ch.kind === 'el') normalizeNode(ch)
    }
    if (el === body) return

    // Preserve Dezremon Wiki mentions and wiki-img blocks intact
    if (el.tag === 'a' && attr(el, 'data-entity-id')) return
    if (el.tag === 'span' && (hasClass(el, 'wiki-img') || hasClass(el, 'wiki-img-cap'))) return
    if (el.tag === 'img' && attr(el, 'data-image-id')) return

    // Headings: downgrade h1→h2, h5/h6→h4; unwrap inner span.mw-headline
    if (el.tag === 'h1') el.tag = 'h2'
    else if (el.tag === 'h5' || el.tag === 'h6') el.tag = 'h4'
    else if (el.tag === 'b') el.tag = 'strong'
    else if (el.tag === 'i') el.tag = 'em'
    else if (el.tag === 'del') el.tag = 's'

    // Convert <dl><dt>Term</dt><dd>Desc</dd></dl> into clean paragraphs/bold or keep simple
    if (el.tag === 'dt') {
      el.tag = 'p'
      el.attrs = {}
      const strong = createEl('strong', {}, [...el.children])
      el.children = []
      el.children.push(strong)
      strong.parent = el
      return
    }
    if (el.tag === 'dd') { el.tag = 'p'; el.attrs = {}; return }
    if (el.tag === 'dl') { unwrapElement(el); return }

    // Unwrap non-semantic wrappers (div, section, article, span without special role, font, center, small, big, abbr)
    if (!ALLOWED_TAGS.has(el.tag) || (el.tag === 'span' && !hasClass(el, 'wiki-img') && !hasClass(el, 'wiki-img-cap'))) {
      unwrapElement(el)
      return
    }

    // Sanitize attributes by tag
    if (el.tag === 'a') {
      const href = attr(el, 'href')
      if (!href || !/^https?:\/\//i.test(href)) { unwrapElement(el); return }
      el.attrs = { href, target: '_blank', rel: 'noopener noreferrer' }
    } else if (el.tag === 'td' || el.tag === 'th') {
      const keep: Record<string, string> = {}
      const cs = Number(attr(el, 'colspan'))
      const rs = Number(attr(el, 'rowspan'))
      if (cs > 1) keep.colspan = String(cs)
      if (rs > 1) keep.rowspan = String(rs)
      el.attrs = keep
    } else if (el.tag === 'ol') {
      const st = Number(attr(el, 'start'))
      el.attrs = st > 1 ? { start: String(st) } : {}
    } else {
      el.attrs = {}
    }
  }
  normalizeNode(body)

  // 9. Remove empty paragraphs, empty lists, empty tables, and orphaned trailing headings
  const isEmptyEl = (el: HtmlEl): boolean => {
    if (el.tag === 'img' || el.tag === 'br' || el.tag === 'hr') return false
    if (findFirst(el, (c) => c.tag === 'img')) return false
    return !normalizedText(el)
  }
  for (const el of findAll(body, (e) => ['p', 'ul', 'ol', 'li', 'blockquote', 'table', 'h2', 'h3', 'h4'].includes(e.tag))) {
    if (el.parent && isEmptyEl(el)) removeNode(el)
  }
  // Remove headings immediately followed by another heading of same/higher level or end of body
  for (let i = body.children.length - 1; i >= 0; i--) {
    const ch = body.children[i]
    if (ch.kind !== 'el') continue
    const lvl = headingLevel(ch)
    if (!lvl) continue
    let nextEl: HtmlEl | null = null
    for (let j = i + 1; j < body.children.length; j++) {
      const cand = body.children[j]
      if (cand.kind === 'text' && !cand.value.trim()) continue
      if (cand.kind === 'el') { nextEl = cand; break }
      break
    }
    if (!nextEl || (headingLevel(nextEl) > 0 && headingLevel(nextEl) <= lvl)) {
      removeNode(ch)
    }
  }

  return serializeChildren(body).replace(/\n{3,}/g, '\n\n').trim()
}

// =====================================================================================
// Two-Pass Plan Builder
// =====================================================================================

interface PageWorkItem {
  stub: FandomPageStub
  parsed: FandomParsedPage
  root: HtmlEl
  infobox: ParsedInfobox | null
  entityType: string
  entityId: string
  existing: FandomExistingEntity | null
  action: 'create' | 'update' | 'skip_existing'
  name: string
  aliases: string[]
}

/**
 * Pure two-pass conversion of fetched Fandom Wiki pages into Dezremon Wiki entities, bodies, tags,
 * relations, org memberships, and deduplicated image download queue.
 */
export function planFandomImport(
  stubs: FandomPageStub[],
  parsedById: Map<number, FandomParsedPage>,
  opts: FandomPlanOptions,
): FandomImportPlan {
  const gen = opts.idGen ?? defaultIdGen()
  const t = opts.now
  const uid = opts.uid
  const vis = opts.visibility
  const warnings: string[] = []
  const warn = (m: string) => { if (warnings.length < 400 && !warnings.includes(m)) warnings.push(m) }

  // Index existing world entities (non-deleted)
  const existingList = (opts.existingEntities ?? []).filter((e) => !e.deleted)
  const existingByUrl = new Map<string, FandomExistingEntity>()
  const existingByName = new Map<string, FandomExistingEntity>()
  const existingTagsByName = new Map<string, FandomExistingEntity>()
  const titleLookup = new Map<string, ResolvedRef>()

  for (const e of existingList) {
    const ref: ResolvedRef = { id: e.id, type: e.type, name: e.name, visibility: e.visibility ?? vis }
    if (e.type === 'tag') {
      existingTagsByName.set(normTitle(e.name), e)
    } else {
      const nk = normTitle(e.name)
      if (!existingByName.has(nk)) existingByName.set(nk, e)
      if (!titleLookup.has(nk)) titleLookup.set(nk, ref)
      for (const al of e.aliases ?? []) {
        const ak = normTitle(al)
        if (ak && !titleLookup.has(ak)) titleLookup.set(ak, ref)
      }
      for (const l of e.links ?? []) {
        if (l?.url) existingByUrl.set(normalizeCanonicalUrl(l.url), e)
      }
    }
  }

  // ---------- Pass 1: parse HTML trees, extract infoboxes, determine types & IDs ----------
  const workItems: PageWorkItem[] = []
  const report: FandomPlanReport = {
    siteName: opts.site.siteName,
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
    images: { planned: 0, reused: 0, infobox: 0, inline: 0 },
    warnings,
  }

  for (const stub of stubs) {
    const parsed = parsedById.get(stub.pageid)
    if (!parsed) { warn(`Страница «${stub.title}» не была загружена и пропущена`); continue }

    const root = parseHtmlFragment(parsed.html)
    const infobox = opts.parseInfoboxes ? extractInfoboxes(root, opts.site) : null
    const entityType = resolvePageType(stub, opts.mapping, infobox?.typeHint ?? null)
    if (entityType === 'skip') {
      report.skippedByType++
      continue
    }

    const cleanDisplay = decodeHtmlEntities(parsed.displayTitle.replace(/<[^>]*>/g, '')).trim()
    const name = cleanDisplay || stub.title
    const canonicalKey = normalizeCanonicalUrl(stub.canonicalUrl)

    // Match existing entity by canonical Fandom URL first, then by normalized title/redirect
    let existing: FandomExistingEntity | null = existingByUrl.get(canonicalKey) ?? existingByName.get(normTitle(stub.title)) ?? existingByName.get(normTitle(name)) ?? null
    if (!existing) {
      for (const rd of stub.redirects) {
        const hit = existingByName.get(normTitle(rd))
        if (hit) { existing = hit; break }
      }
    }

    let action: PageWorkItem['action'] = 'create'
    let entityId = gen()
    if (existing && opts.dedupeMode === 'skip') {
      action = 'skip_existing'
      entityId = existing.id
      report.skippedExisting++
    } else if (existing && opts.dedupeMode === 'update') {
      action = 'update'
      entityId = existing.id
    }

    const item: PageWorkItem = {
      stub, parsed, root, infobox, entityType: action === 'skip_existing' && existing ? existing.type : entityType,
      entityId, existing, action, name, aliases: uniq(stub.redirects.filter((r) => normTitle(r) !== normTitle(name))),
    }
    workItems.push(item)

    // Register in titleLookup so Pass 2 resolves cross-links & infobox references across the whole import + existing world
    const ref: ResolvedRef = { id: entityId, type: item.entityType, name, visibility: existing?.visibility ?? vis }
    titleLookup.set(normTitle(stub.title), ref)
    titleLookup.set(normTitle(name), ref)
    for (const rd of stub.redirects) {
      const k = normTitle(rd)
      if (k && !titleLookup.has(k)) titleLookup.set(k, ref)
    }
  }

  // ---------- Tags (categories + optional common import tag) ----------
  const plannedTags = new Map<string, Entity>()
  const plannedTagWrites: PlannedEntityWrite[] = []
  const reusedTagsSet = new Set<string>()

  const getOrCreateTag = (rawName: string): string | null => {
    const clean = rawName.replace(/_/g, ' ').trim()
    if (!clean) return null
    const k = normTitle(clean)
    const ex = existingTagsByName.get(k)
    if (ex) { reusedTagsSet.add(ex.id); return ex.id }
    const created = plannedTags.get(k)
    if (created) return created.id
    const id = gen()
    const tagEntity: Entity = {
      id,
      type: 'tag',
      name: clean,
      kind: '',
      parentId: null,
      imageId: null,
      headerImageId: null,
      tagIds: [],
      aliases: [],
      fields: {},
      attributes: [],
      links: [],
      excerpt: '',
      tooltip: '',
      mentions: [],
      editorUids: [],
      hasSecrets: false,
      bodyRev: 0,
      isTemplate: false,
      deleted: false,
      deletedAt: null,
      visibility: vis,
      allowedUids: [],
      createdBy: uid,
      createdAt: t,
      updatedAt: t,
      updatedBy: uid,
    }
    plannedTags.set(k, tagEntity)
    plannedTagWrites.push({ entity: tagEntity, bodyHtml: '', isUpdate: false, sourcePageId: 0, sourceTitle: clean })
    report.tagsCreated++
    report.byType.tag = (report.byType.tag ?? 0) + 1
    return id
  }

  const commonTagId = opts.commonTagName.trim() ? getOrCreateTag(opts.commonTagName.trim()) : null

  // ---------- Image queue (deduplicated by canonical Vignette path + reused from gallery) ----------
  const imageFolder = opts.site.siteName ? `Fandom · ${opts.site.siteName}` : 'Fandom'
  const existingGalleryByName = new Map<string, string>()
  for (const img of opts.existingImages ?? []) {
    if (img.deleted) continue
    if (normTitle(img.folder) === normTitle(imageFolder)) {
      existingGalleryByName.set(normTitle(img.name), img.id)
    }
  }
  const imagesByKey = new Map<string, PlannedFandomImage>()
  const reusedImageIds = new Set<string>()
  const registerImage = (norm: NormalizedImageUrl, name: string): string | null => {
    if (opts.imageMode === 'none') return null
    const cleanName = name || norm.name
    const existingId = existingGalleryByName.get(normTitle(cleanName)) ?? existingGalleryByName.get(normTitle(norm.name))
    if (existingId) {
      reusedImageIds.add(existingId)
      return existingId
    }
    const ex = imagesByKey.get(norm.key)
    if (ex) return ex.id
    const img: PlannedFandomImage = {
      id: gen(),
      url: norm.url,
      fallbackUrl: norm.fallbackUrl,
      name: cleanName,
      folder: imageFolder,
      visibility: vis,
    }
    imagesByKey.set(norm.key, img)
    return img.id
  }

  // ---------- Deduplication registries for Relations & OrgMembers ----------
  const relations: Relation[] = []
  const relKeys = new Set<string>()
  const relKeyOf = (src: string, dst: string, kind: RelationKind, label: string): string => {
    if (kind === 'spouse' || kind === 'sibling') {
      const [a, b] = src < dst ? [src, dst] : [dst, src]
      return `${kind}|${a}|${b}`
    }
    if (kind === 'parent') return `parent|${src}|${dst}`
    return `generic|${src}|${dst}|${normTitle(label)}`
  }
  for (const r of opts.existingRelations ?? []) {
    if (r.deleted) continue
    relKeys.add(relKeyOf(r.sourceId, r.targetId, r.kind, r.label))
  }
  const addRelation = (rel: Omit<Relation, 'id'>) => {
    if (!rel.sourceId || !rel.targetId || rel.sourceId === rel.targetId) return
    const key = relKeyOf(rel.sourceId, rel.targetId, rel.kind, rel.label)
    if (relKeys.has(key)) return
    // Also prevent inverse duplicate for symmetric generic labels ("союзник", "враг", "родственник")
    if (rel.kind === 'generic' && rel.label && rel.label === rel.reverseLabel) {
      const invKey = relKeyOf(rel.targetId, rel.sourceId, rel.kind, rel.label)
      if (relKeys.has(invKey)) return
    }
    relKeys.add(key)
    relations.push({ id: gen(), ...rel })
  }

  const orgMembers: OrgMembership[] = []
  const orgKeys = new Set<string>()
  for (const m of opts.existingOrgMembers ?? []) {
    orgKeys.add(`${m.organisationId}|${m.characterId}`)
  }
  const addOrgMember = (orgId: string, charId: string, role: string, status: OrgMembership['status'], rVis: Visibility) => {
    const key = `${orgId}|${charId}`
    if (orgKeys.has(key)) return
    orgKeys.add(key)
    orgMembers.push({
      id: gen(),
      organisationId: orgId,
      characterId: charId,
      role,
      status,
      isPinned: false,
      order: orgMembers.length,
      visibility: rVis,
      allowedUids: [],
      createdBy: uid,
      createdAt: t,
      updatedAt: t,
      updatedBy: uid,
    })
  }

  // ---------- Pass 2: build entities, bodies, relations, orgMembers ----------
  const entityWrites: PlannedEntityWrite[] = []
  const bodyStats = { mentions: 0, unresolved: 0, inlineImages: 0 }
  const parentMap = new Map<string, string>()

  for (const item of workItems) {
    if (item.action === 'skip_existing') continue

    const isUpdate = item.action === 'update' && !!item.existing
    const ex = isUpdate ? item.existing! : null
    const eVis = ex?.visibility ?? vis

    // Infobox extraction
    let applied: InfoboxAppliedResult = { kind: '', parentId: null, aliases: [], fields: {}, attributes: [] }
    if (item.infobox) {
      applied = applyInfobox(item.infobox, {
        entityId: item.entityId,
        entityType: item.entityType,
        entityName: item.name,
        visibility: eVis,
        uid,
        now: t,
        skipMetaRows: opts.skipMetaInfoboxRows,
        resolveTitle: (title) => titleLookup.get(normTitle(title)) ?? null,
        genId: gen,
        addRelation,
        addOrgMember,
      })
    }

    // Primary portrait image: prefer infobox portrait, fall back to pageImageUrl
    let imageId: string | null = ex?.imageId ?? null
    if (opts.imageMode !== 'none') {
      const portraitSrc = item.infobox?.primaryImage?.url ?? item.stub.pageImageUrl
      const portraitName = item.infobox?.primaryImage?.name ?? item.name
      if (portraitSrc) {
        const norm = normalizeFandomImageUrl(portraitSrc)
        if (norm) {
          const id = registerImage(norm, portraitName)
          if (id) {
            imageId = id
            report.images.infobox++
          }
        }
      }
    }

    // Body HTML
    let bodyHtml = cleanArticleHtml(item.root, {
      site: opts.site,
      imageMode: opts.imageMode,
      maxImagesPerPage: opts.maxImagesPerPage,
      keepUnresolvedLinks: opts.keepUnresolvedLinks,
      stripMetaSections: opts.stripMetaSections,
      resolveLink: (title) => {
        const r = titleLookup.get(normTitle(title))
        return r ? { id: r.id, name: r.name } : null
      },
      registerImage,
      stats: bodyStats,
    })

    // Append extra infobox tab images if all_with_galleries is enabled
    if (opts.imageMode === 'all_with_galleries' && item.infobox?.extraImages.length) {
      const extraNodes: string[] = []
      for (const extra of item.infobox.extraImages.slice(0, Math.max(1, opts.maxImagesPerPage || 10))) {
        const norm = normalizeFandomImageUrl(extra.url)
        if (!norm) continue
        const id = registerImage(norm, extra.name)
        if (!id) continue
        const cap = extra.caption ? `<span class="wiki-img-cap">${escapeHtmlText(extra.caption)}</span>` : ''
        extraNodes.push(`<span class="wiki-img" data-align="center"><img data-image-id="${escapeHtmlAttr(id)}" alt="${escapeHtmlAttr(extra.caption || item.name)}">${cap}</span>`)
        bodyStats.inlineImages++
      }
      if (extraNodes.length) {
        bodyHtml += (bodyHtml ? '\n' : '') + `<h3>Изображения</h3><p>${extraNodes.join('')}</p>`
      }
    }

    // Tags
    const tagIds: string[] = [...(ex?.tagIds ?? [])]
    if (commonTagId) tagIds.push(commonTagId)
    if (opts.importCategoriesAsTags) {
      for (const cat of item.stub.categories) {
        if (opts.mapping.tagCategories[cat] === false) continue
        if (opts.mapping.tagCategories[cat] === undefined && isNoiseCategory(cat)) continue
        const tid = getOrCreateTag(cat)
        if (tid && tid !== item.entityId) tagIds.push(tid)
      }
    }

    // Links (preserve non-Fandom links on update; add canonical Fandom URL)
    const links: EntityLink[] = [...(ex?.links ?? [])]
    if (opts.addSourceLink) {
      const canonKey = normalizeCanonicalUrl(item.stub.canonicalUrl)
      if (!links.some((l) => normalizeCanonicalUrl(l.url) === canonKey)) {
        links.push({
          id: gen().slice(0, 8),
          name: `Fandom · ${opts.site.siteName}`,
          url: item.stub.canonicalUrl,
        })
      }
    }

    // Aliases (merge redirects + infobox aliases + existing aliases on update)
    const mergedAliases = uniq([
      ...(ex?.aliases ?? []),
      ...item.aliases,
      ...applied.aliases,
    ]).filter((a) => normTitle(a) !== normTitle(item.name))

    // Fields (on update, preserve existing non-empty user fields while filling/updating imported ones)
    const mergedFields: Record<string, any> = { ...(ex?.fields ?? {}), ...applied.fields }
    if (ex?.fields?.raceIds && applied.fields.raceIds) mergedFields.raceIds = uniq([...ex.fields.raceIds, ...applied.fields.raceIds])
    if (ex?.fields?.familyIds && applied.fields.familyIds) mergedFields.familyIds = uniq([...ex.fields.familyIds, ...applied.fields.familyIds])
    if (ex?.fields?.locationIds && applied.fields.locationIds) mergedFields.locationIds = uniq([...ex.fields.locationIds, ...applied.fields.locationIds])

    // Attributes (on update, keep existing manual attributes whose names aren't replaced)
    let mergedAttrs = applied.attributes
    if (ex?.attributes?.length) {
      const incomingNames = new Set(applied.attributes.filter((a) => a.kind !== 'section').map((a) => normTitle(a.name)))
      const preserved = ex.attributes.filter((a) => a.kind === 'section' || !incomingNames.has(normTitle(a.name)))
      mergedAttrs = [...applied.attributes, ...preserved]
    }

    // ParentId cycle protection
    let finalParentId = applied.parentId ?? ex?.parentId ?? null
    if (finalParentId) {
      if (finalParentId === item.entityId) finalParentId = null
      else {
        // Walk existing parent chain to prevent cycles
        let cur: string | undefined = finalParentId
        const visited = new Set<string>([item.entityId])
        while (cur) {
          if (visited.has(cur)) { finalParentId = null; break }
          visited.add(cur)
          cur = parentMap.get(cur)
        }
        if (finalParentId) parentMap.set(item.entityId, finalParentId)
      }
    }

    const entity: Entity = {
      id: item.entityId,
      type: item.entityType,
      name: isUpdate && ex ? ex.name : item.name,
      kind: applied.kind || ex?.kind || '',
      parentId: finalParentId,
      imageId,
      headerImageId: ex?.headerImageId ?? null,
      tagIds: uniq(tagIds),
      aliases: mergedAliases,
      fields: mergedFields,
      attributes: mergedAttrs,
      links,
      excerpt: '',
      tooltip: ex?.tooltip ?? '',
      mentions: [],
      editorUids: ex?.editorUids ?? [],
      hasSecrets: ex?.hasSecrets ?? false,
      bodyRev: ex?.bodyRev ?? 0,
      isTemplate: ex?.isTemplate ?? false,
      deleted: false,
      deletedAt: null,
      visibility: eVis,
      allowedUids: ex?.allowedUids ?? [],
      createdBy: ex?.createdBy ?? uid,
      createdAt: ex?.createdAt ?? t,
      updatedAt: t,
      updatedBy: uid,
    }

    entityWrites.push({
      entity,
      bodyHtml,
      isUpdate,
      sourcePageId: item.stub.pageid,
      sourceTitle: item.stub.title,
    })

    if (isUpdate) report.updated++
    else report.created++
    report.byType[entity.type] = (report.byType[entity.type] ?? 0) + 1
  }

  const allEntityWrites = [...plannedTagWrites, ...entityWrites]
  report.tagsReused = reusedTagsSet.size
  report.relations = relations.length
  report.orgMembers = orgMembers.length
  report.mentions = { converted: bodyStats.mentions, unresolved: bodyStats.unresolved }
  report.images.planned = imagesByKey.size
  report.images.reused = reusedImageIds.size
  report.images.inline = bodyStats.inlineImages

  return {
    entities: allEntityWrites,
    relations,
    orgMembers,
    images: [...imagesByKey.values()],
    report,
  }
}

/** Accurate Firestore write count estimate for an already-planned Fandom import. */
export function estimateFandomPlanWrites(plan: FandomImportPlan): number {
  let n = 0
  for (const w of plan.entities) {
    n++ // entities/{id}
    if (w.bodyHtml) n++ // bodies/{id}
  }
  n += plan.relations.length
  n += plan.orgMembers.length
  // Compressed WebP images are typically 1 metadata doc + 1 chunk doc = 2 writes each
  n += plan.images.length * 2
  return n
}

/** Rough pre-download write estimate for the preview UI before fetching full article HTML. */
export function estimatePreviewWrites(params: {
  articleCount: number
  estimatedNewTags: number
  imageMode: FandomImageMode
  maxImagesPerPage: number
  withInfoboxes: boolean
}): number {
  const { articleCount, estimatedNewTags, imageMode, maxImagesPerPage, withInfoboxes } = params
  if (articleCount <= 0) return 0
  let n = articleCount * 2 // entity + body
  n += estimatedNewTags
  if (withInfoboxes) n += Math.round(articleCount * 1.4) // relations + orgMembers avg
  if (imageMode === 'infobox_only') n += Math.round(articleCount * 0.75) * 2
  else if (imageMode === 'infobox_and_body') n += Math.round(articleCount * Math.min(2.2, 0.75 + maxImagesPerPage * 0.35)) * 2
  else if (imageMode === 'all_with_galleries') n += Math.round(articleCount * Math.min(4, 1 + maxImagesPerPage * 0.6)) * 2
  return n
}
