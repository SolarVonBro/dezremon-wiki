// Browser MediaWiki / Fandom Wiki API client (direct CORS via `origin=*`, no backend required).
// Supports *.fandom.com (including language subpaths like /ru), wikia, and standard MediaWiki endpoints.
import { mapPool, type ProgressFn } from '../backup/format'
import {
  buildCanonicalPageUrl, isInfoboxTemplate, normTitle, stripNamespacePrefix,
  type FandomCategoryInfo, type FandomPageStub, type FandomParsedPage, type FandomSiteInfo,
} from './convert'

// =====================================================================================
// URL Parsing
// =====================================================================================

export interface ParsedFandomUrl {
  apiUrl: string
  origin: string
  langPath: string
  /** If the user pasted a direct article URL, its title is extracted here. */
  initialPage: string | null
  /** If the user pasted a direct category URL, the category name (without prefix) is extracted here. */
  initialCategory: string | null
}

const LANG_PREFIX_RE = /^\/([a-z]{2,3}(?:-[a-z0-9]+)?)(?:\/|$)/i
const CATEGORY_SLUG_RE = /^(?:Category|Категория|Kategorie|Catégorie|Categoría|Categoria|Kategoria):(.+)$/i

/**
 * Accepts any Fandom / MediaWiki input:
 *  - "witcher" → https://witcher.fandom.com/api.php
 *  - "witcher.fandom.com/ru" → https://witcher.fandom.com/ru/api.php
 *  - "https://vedmak.fandom.com/wiki/Геральт_из_Ривии" → api + initialPage
 *  - "https://vedmak.fandom.com/wiki/Категория:Персонажи" → api + initialCategory
 */
export function parseFandomUrl(raw: string): ParsedFandomUrl {
  let s = (raw || '').trim()
  if (!s) throw new Error('Укажите адрес Fandom Wiki (например, witcher.fandom.com/ru или forgottenrealms.fandom.com).')

  // Bare subdomain shorthand like "forgottenrealms" or "vedmak"
  if (/^[a-z0-9-]+$/i.test(s)) {
    s = `https://${s.toLowerCase()}.fandom.com`
  } else if (!/^https?:\/\//i.test(s)) {
    s = 'https://' + s.replace(/^\/+/, '')
  }

  let u: URL
  try { u = new URL(s) } catch { throw new Error('Некорректный URL вики.') }
  if (!u.hostname || !u.hostname.includes('.')) throw new Error('Укажите полный домен вики (например, example.fandom.com).')

  const origin = `${u.protocol === 'http:' ? 'https:' : u.protocol}//${u.hostname.toLowerCase()}`
  const path = u.pathname.replace(/\/+$/, '')

  let langPath = ''
  let wikiSlug = ''

  // Direct /api.php input
  if (/\/api\.php$/i.test(path)) {
    const base = path.replace(/\/api\.php$/i, '')
    return { apiUrl: `${origin}${base}/api.php`, origin, langPath: base, initialPage: null, initialCategory: null }
  }

  // Detect optional /<lang>/wiki/<slug> or /wiki/<slug> or /<lang>
  const wikiIdx = path.toLowerCase().indexOf('/wiki/')
  if (wikiIdx >= 0) {
    langPath = path.slice(0, wikiIdx)
    wikiSlug = path.slice(wikiIdx + '/wiki/'.length)
  } else if (path && path.toLowerCase() !== '/wiki') {
    const lm = LANG_PREFIX_RE.exec(path)
    if (lm && path === `/${lm[1]}`) {
      langPath = `/${lm[1]}`
    } else if (path.startsWith('/')) {
      // Could be /ru/index.php or custom script path
      const cleaned = path.replace(/\/index\.php$/i, '')
      if (LANG_PREFIX_RE.test(cleaned)) langPath = cleaned
    }
  }

  let initialPage: string | null = null
  let initialCategory: string | null = null
  if (wikiSlug) {
    let decoded = wikiSlug
    try { decoded = decodeURIComponent(wikiSlug) } catch { /* keep raw */ }
    const title = decoded.replace(/_/g, ' ').trim()
    const cm = CATEGORY_SLUG_RE.exec(title)
    if (cm) initialCategory = cm[1].trim()
    else if (title && !title.includes(':')) initialPage = title
  }

  return {
    apiUrl: `${origin}${langPath}/api.php`,
    origin,
    langPath,
    initialPage,
    initialCategory,
  }
}

/** Parses user textarea input containing page titles and/or full wiki URLs (one per line). */
export function parsePageListInput(raw: string, site: Pick<FandomSiteInfo, 'articlePath'>): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const prefix = site.articlePath.includes('$1')
    ? site.articlePath.slice(0, site.articlePath.indexOf('$1'))
    : '/wiki/'

  for (const rawLine of raw.split(/\r?\n/)) {
    let line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    if (/^https?:\/\//i.test(line)) {
      try {
        const u = new URL(line)
        let p = u.pathname
        if (p.startsWith(prefix)) p = p.slice(prefix.length)
        else {
          const i = p.toLowerCase().indexOf('/wiki/')
          if (i >= 0) p = p.slice(i + 6)
        }
        line = decodeURIComponent(p)
      } catch {
        continue
      }
    }
    const title = line.split('#')[0].replace(/_/g, ' ').trim()
    if (!title) continue
    const k = normTitle(title)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(title)
  }
  return out
}

// =====================================================================================
// Low-level MediaWiki API Fetch with Retries & Cancellation
// =====================================================================================

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new DOMException('Операция отменена', 'AbortError'))
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException('Операция отменена', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export async function mwRequest(
  apiUrl: string,
  params: Record<string, string | number | undefined>,
  signal?: AbortSignal,
): Promise<any> {
  const sp = new URLSearchParams()
  sp.set('format', 'json')
  sp.set('formatversion', '2')
  sp.set('origin', '*')
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') sp.set(k, String(v))
  }
  const url = `${apiUrl}?${sp.toString()}`

  let lastErr: unknown = null
  for (let attempt = 0; attempt < 4; attempt++) {
    if (signal?.aborted) throw new DOMException('Операция отменена', 'AbortError')
    try {
      const res = await fetch(url, { method: 'GET', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', signal })
      if (res.status === 429 || (res.status >= 500 && res.status < 600)) {
        lastErr = new Error(`HTTP ${res.status}`)
        await sleep(700 * 2 ** attempt, signal)
        continue
      }
      if (!res.ok) throw new Error(`Сервер вики ответил HTTP ${res.status}`)
      const data = await res.json()
      if (data?.error) {
        throw new Error(`MediaWiki API: ${data.error.info || data.error.code || 'неизвестная ошибка'}`)
      }
      return data
    } catch (e: any) {
      if (e?.name === 'AbortError' || signal?.aborted) throw new DOMException('Операция отменена', 'AbortError')
      lastErr = e
      if (attempt < 3) {
        await sleep(500 * 2 ** attempt, signal)
        continue
      }
    }
  }
  const msg = (lastErr as any)?.message ?? String(lastErr)
  if (/Failed to fetch|NetworkError|CORS/i.test(msg)) {
    throw new Error('Не удалось подключиться к вики (проверьте адрес или доступность Fandom в вашей сети).')
  }
  throw lastErr instanceof Error ? lastErr : new Error(msg)
}

// =====================================================================================
// Site Connection & Category Listing
// =====================================================================================

export interface FandomConnectResult {
  site: FandomSiteInfo
  initialPage: string | null
  initialCategory: string | null
}

export async function connectFandomWiki(rawUrl: string, signal?: AbortSignal): Promise<FandomConnectResult> {
  const parsed = parseFandomUrl(rawUrl)
  const data = await mwRequest(parsed.apiUrl, {
    action: 'query',
    meta: 'siteinfo',
    siprop: 'general|statistics|namespaces|namespacealiases',
  }, signal)

  const gen = data?.query?.general
  if (!gen) throw new Error('Не удалось получить информацию о вики — возможно, это не MediaWiki / Fandom.')

  const stats = data?.query?.statistics ?? {}
  const namespaces = data?.query?.namespaces ?? {}
  const aliases: Array<{ id: number; alias: string }> = data?.query?.namespacealiases ?? []

  let server = String(gen.server || parsed.origin).trim()
  if (server.startsWith('//')) server = 'https:' + server
  else if (server.startsWith('http://')) server = 'https://' + server.slice(7)
  server = server.replace(/\/+$/, '')

  const scriptPath = String(gen.scriptpath ?? parsed.langPath).replace(/\/+$/, '')
  const canonicalApiUrl = `${server}${scriptPath}/api.php`
  const articlePath = String(gen.articlepath || `${scriptPath}/wiki/$1`)

  const nsNames = (nsId: number, fallbacks: string[]): string[] => {
    const out = new Set<string>(fallbacks)
    const entry = namespaces[String(nsId)]
    if (entry?.name) out.add(String(entry.name))
    if (entry?.canonical) out.add(String(entry.canonical))
    for (const a of aliases) if (a.id === nsId && a.alias) out.add(String(a.alias))
    return [...out]
  }

  const site: FandomSiteInfo = {
    siteName: String(gen.sitename || new URL(server).hostname),
    lang: String(gen.lang || 'en'),
    server,
    articlePath,
    apiUrl: canonicalApiUrl,
    mainPage: String(gen.mainpage || ''),
    articlesCount: Number(stats.articles) || 0,
    categoryPrefixes: nsNames(14, ['Category', 'Категория']),
    filePrefixes: nsNames(6, ['File', 'Image', 'Файл', 'Изображение']),
    templatePrefixes: nsNames(10, ['Template', 'Шаблон']),
  }

  return {
    site,
    initialPage: parsed.initialPage,
    initialCategory: parsed.initialCategory,
  }
}

/** Fetches non-empty categories of a wiki (up to `maxCategories`), sorted by page count descending. */
export async function listFandomCategories(
  site: FandomSiteInfo,
  opts: { maxCategories?: number; includeHidden?: boolean; minPages?: number } = {},
  onProgress: ProgressFn = () => {},
  signal?: AbortSignal,
): Promise<FandomCategoryInfo[]> {
  const maxCats = opts.maxCategories ?? 4000
  const minPages = opts.minPages ?? 1
  const out: FandomCategoryInfo[] = []
  let accontinue: string | undefined

  while (out.length < maxCats) {
    const data = await mwRequest(site.apiUrl, {
      action: 'query',
      list: 'allcategories',
      acprop: 'size|hidden',
      aclimit: 500,
      acmin: minPages,
      accontinue,
    }, signal)
    const batch: any[] = data?.query?.allcategories ?? []
    for (const c of batch) {
      const hidden = Boolean(c.hidden)
      if (hidden && !opts.includeHidden) continue
      out.push({
        name: String(c.category ?? ''),
        pages: Number(c.pages) || 0,
        subcats: Number(c.subcats) || 0,
        hidden,
      })
      if (out.length >= maxCats) break
    }
    onProgress({ phase: 'Загрузка категорий', done: out.length, total: Math.max(out.length, maxCats), message: `Найдено: ${out.length}` })
    accontinue = data?.continue?.accontinue
    if (!accontinue) break
  }

  out.sort((a, b) => (b.pages + b.subcats) - (a.pages + a.subcats) || a.name.localeCompare(b.name, 'ru'))
  return out
}

// =====================================================================================
// Page Discovery (All Pages / Categories + Subcategories / Explicit Page List)
// =====================================================================================

export type FandomScope =
  | { mode: 'all'; maxPages: number }
  | { mode: 'categories'; categories: string[]; depth: number; maxPages: number }
  | { mode: 'pages'; titles: string[]; includeLinked: boolean; maxPages: number }

export interface DiscoveredRef {
  pageid?: number
  title: string
}

async function discoverAllPages(
  site: FandomSiteInfo,
  maxPages: number,
  onProgress: ProgressFn,
  signal?: AbortSignal,
): Promise<DiscoveredRef[]> {
  const out: DiscoveredRef[] = []
  const cap = maxPages > 0 ? maxPages : 50_000
  let apcontinue: string | undefined

  while (out.length < cap) {
    const data = await mwRequest(site.apiUrl, {
      action: 'query',
      list: 'allpages',
      apnamespace: 0,
      apfilterredir: 'nonredirects',
      aplimit: Math.min(500, cap - out.length),
      apcontinue,
    }, signal)
    const pages: any[] = data?.query?.allpages ?? []
    for (const p of pages) {
      if (p.pageid && p.title) out.push({ pageid: Number(p.pageid), title: String(p.title) })
    }
    onProgress({
      phase: 'Поиск статей',
      done: out.length,
      total: Math.min(cap, Math.max(out.length, site.articlesCount || out.length)),
      message: `Найдено статей: ${out.length}`,
    })
    apcontinue = data?.continue?.apcontinue
    if (!apcontinue) break
  }
  return out
}

async function discoverCategoryPages(
  site: FandomSiteInfo,
  categories: string[],
  depth: number,
  maxPages: number,
  onProgress: ProgressFn,
  signal?: AbortSignal,
): Promise<DiscoveredRef[]> {
  const cap = maxPages > 0 ? maxPages : 50_000
  const catPrefix = site.categoryPrefixes[0] || 'Category'
  const queue: Array<{ name: string; level: number }> = categories.map((c) => ({
    name: stripNamespacePrefix(c, site.categoryPrefixes),
    level: 0,
  }))
  const visitedCats = new Set<string>()
  const pagesById = new Map<number, DiscoveredRef>()

  let processedCats = 0
  while (queue.length && pagesById.size < cap) {
    const cur = queue.shift()!
    const ck = normTitle(cur.name)
    if (!ck || visitedCats.has(ck)) continue
    visitedCats.add(ck)
    processedCats++

    let cmcontinue: string | undefined
    while (pagesById.size < cap) {
      const data = await mwRequest(site.apiUrl, {
        action: 'query',
        list: 'categorymembers',
        cmtitle: `${catPrefix}:${cur.name}`,
        cmtype: cur.level < depth ? 'page|subcat' : 'page',
        cmlimit: 500,
        cmcontinue,
      }, signal)
      const members: any[] = data?.query?.categorymembers ?? []
      for (const m of members) {
        if (m.ns === 0 && m.pageid && m.title) {
          const pid = Number(m.pageid)
          if (!pagesById.has(pid)) pagesById.set(pid, { pageid: pid, title: String(m.title) })
        } else if (m.ns === 14 && cur.level < depth && m.title) {
          const subName = stripNamespacePrefix(String(m.title), site.categoryPrefixes)
          if (subName && !visitedCats.has(normTitle(subName))) {
            queue.push({ name: subName, level: cur.level + 1 })
          }
        }
        if (pagesById.size >= cap) break
      }
      onProgress({
        phase: 'Обход категорий',
        done: processedCats,
        total: processedCats + queue.length,
        message: `«${cur.name}» · найдено статей: ${pagesById.size}`,
      })
      cmcontinue = data?.continue?.cmcontinue
      if (!cmcontinue) break
    }
  }
  return [...pagesById.values()]
}

async function discoverExplicitPages(
  site: FandomSiteInfo,
  titles: string[],
  includeLinked: boolean,
  maxPages: number,
  onProgress: ProgressFn,
  signal?: AbortSignal,
): Promise<DiscoveredRef[]> {
  const cap = maxPages > 0 ? maxPages : 5000
  const seedRefs = new Map<number, DiscoveredRef>()
  const extraTitles = new Set<string>()

  const chunks: string[][] = []
  for (let i = 0; i < titles.length; i += 40) chunks.push(titles.slice(i, i + 40))

  for (const [ci, chunk] of chunks.entries()) {
    let cont: Record<string, string> = {}
    for (;;) {
      const data = await mwRequest(site.apiUrl, {
        action: 'query',
        titles: chunk.join('|'),
        redirects: 1,
        prop: includeLinked ? 'info|links' : 'info',
        plnamespace: includeLinked ? 0 : undefined,
        pllimit: includeLinked ? 'max' : undefined,
        ...cont,
      }, signal)
      for (const p of data?.query?.pages ?? []) {
        if (p.missing || p.ns !== 0 || !p.pageid) continue
        seedRefs.set(Number(p.pageid), { pageid: Number(p.pageid), title: String(p.title) })
        if (includeLinked && Array.isArray(p.links)) {
          for (const l of p.links) {
            if (l.ns === 0 && l.title && extraTitles.size < cap) extraTitles.add(String(l.title))
          }
        }
      }
      if (!data?.continue || !includeLinked) break
      cont = Object.fromEntries(Object.entries(data.continue).map(([k, v]) => [k, String(v)]))
    }
    onProgress({ phase: 'Проверка списка страниц', done: ci + 1, total: chunks.length, message: `Найдено: ${seedRefs.size}` })
  }

  const out: DiscoveredRef[] = [...seedRefs.values()]
  if (includeLinked && extraTitles.size && out.length < cap) {
    const existingNorm = new Set(out.map((r) => normTitle(r.title)))
    for (const t of extraTitles) {
      if (out.length >= cap) break
      if (!existingNorm.has(normTitle(t))) {
        existingNorm.add(normTitle(t))
        out.push({ title: t })
      }
    }
  }
  return out.slice(0, cap)
}

// =====================================================================================
// Metadata Hydration (Batch categories + templates + redirects + pageimages)
// =====================================================================================

/**
 * Discovers pages for the selected scope and hydrates lightweight metadata (categories, infobox templates,
 * redirects, primary image URL, length) in fast 50-page batches — ready for interactive mapping preview.
 */
export async function scanFandomScope(
  site: FandomSiteInfo,
  scope: FandomScope,
  onProgress: ProgressFn = () => {},
  signal?: AbortSignal,
): Promise<FandomPageStub[]> {
  let refs: DiscoveredRef[]
  if (scope.mode === 'all') refs = await discoverAllPages(site, scope.maxPages, onProgress, signal)
  else if (scope.mode === 'categories') refs = await discoverCategoryPages(site, scope.categories, scope.depth, scope.maxPages, onProgress, signal)
  else refs = await discoverExplicitPages(site, scope.titles, scope.includeLinked, scope.maxPages, onProgress, signal)

  if (!refs.length) return []

  // Group into batches of 45 (by pageid when known, else by title)
  const idRefs = refs.filter((r) => r.pageid !== undefined)
  const titleRefs = refs.filter((r) => r.pageid === undefined)
  const batches: Array<{ byId: boolean; items: DiscoveredRef[] }> = []
  for (let i = 0; i < idRefs.length; i += 45) batches.push({ byId: true, items: idRefs.slice(i, i + 45) })
  for (let i = 0; i < titleRefs.length; i += 45) batches.push({ byId: false, items: titleRefs.slice(i, i + 45) })

  const merged = new Map<number, {
    pageid: number
    title: string
    length: number
    categories: Set<string>
    hiddenCategories: Set<string>
    templates: Set<string>
    redirects: Set<string>
    pageImageUrl: string | null
  }>()

  let doneBatches = 0
  await mapPool(batches, 3, async (batch) => {
    let cont: Record<string, string> = {}
    let guard = 0
    for (;;) {
      guard++
      const params: Record<string, string | number | undefined> = {
        action: 'query',
        redirects: 1,
        prop: 'categories|templates|redirects|info|pageimages',
        clprop: 'hidden',
        cllimit: 'max',
        tlnamespace: 10,
        tllimit: 'max',
        rdnamespace: 0,
        rdlimit: 'max',
        piprop: 'original',
        ...cont,
      }
      if (batch.byId) params.pageids = batch.items.map((x) => x.pageid).join('|')
      else params.titles = batch.items.map((x) => x.title).join('|')

      const data = await mwRequest(site.apiUrl, params, signal)
      for (const p of data?.query?.pages ?? []) {
        if (p.missing || p.ns !== 0 || !p.pageid) continue
        const pid = Number(p.pageid)
        let rec = merged.get(pid)
        if (!rec) {
          rec = {
            pageid: pid,
            title: String(p.title),
            length: Number(p.length) || 0,
            categories: new Set(),
            hiddenCategories: new Set(),
            templates: new Set(),
            redirects: new Set(),
            pageImageUrl: null,
          }
          merged.set(pid, rec)
        }
        if (typeof p.length === 'number' && p.length > rec.length) rec.length = p.length
        if (p.original?.source && !rec.pageImageUrl) rec.pageImageUrl = String(p.original.source)
        for (const c of p.categories ?? []) {
          const name = stripNamespacePrefix(String(c.title ?? ''), site.categoryPrefixes)
          if (!name) continue
          if (c.hidden) rec.hiddenCategories.add(name)
          else rec.categories.add(name)
        }
        for (const t of p.templates ?? []) {
          const name = stripNamespacePrefix(String(t.title ?? ''), site.templatePrefixes)
          if (name) rec.templates.add(name)
        }
        for (const r of p.redirects ?? []) {
          if (r.title) rec.redirects.add(String(r.title))
        }
      }

      if (!data?.continue || guard >= 12) break
      cont = Object.fromEntries(Object.entries(data.continue).map(([k, v]) => [k, String(v)]))
    }
    doneBatches++
    onProgress({
      phase: 'Анализ метаданных',
      done: doneBatches,
      total: batches.length,
      message: `Обработано статей: ${merged.size}`,
    })
  })

  const stubs: FandomPageStub[] = [...merged.values()].map((r) => {
    const templates = [...r.templates]
    const infoboxTemplates = templates.filter((t) => isInfoboxTemplate(t, site.templatePrefixes))
    return {
      pageid: r.pageid,
      title: r.title,
      length: r.length,
      categories: [...r.categories],
      hiddenCategories: [...r.hiddenCategories],
      templates,
      infoboxTemplates,
      redirects: [...r.redirects],
      pageImageUrl: r.pageImageUrl,
      canonicalUrl: buildCanonicalPageUrl(site, r.title),
    }
  })

  stubs.sort((a, b) => a.title.localeCompare(b.title, 'ru', { sensitivity: 'base', numeric: true }))
  return stubs
}

// =====================================================================================
// Full Page HTML Fetch & Image Download
// =====================================================================================

export async function fetchParsedPages(
  site: FandomSiteInfo,
  stubs: FandomPageStub[],
  opts: { concurrency?: number } = {},
  onProgress: ProgressFn = () => {},
  signal?: AbortSignal,
): Promise<{ pages: Map<number, FandomParsedPage>; errors: Array<{ pageid: number; title: string; error: string }> }> {
  const pages = new Map<number, FandomParsedPage>()
  const errors: Array<{ pageid: number; title: string; error: string }> = []
  let done = 0

  await mapPool(stubs, opts.concurrency ?? 4, async (stub) => {
    if (signal?.aborted) throw new DOMException('Операция отменена', 'AbortError')
    try {
      const data = await mwRequest(site.apiUrl, {
        action: 'parse',
        pageid: stub.pageid,
        prop: 'text|displaytitle|categories|images',
        redirects: 1,
        disableeditsection: 1,
        disabletoc: 1,
      }, signal)
      const p = data?.parse
      if (!p || typeof p.text !== 'string') throw new Error('пустой ответ parse')
      pages.set(stub.pageid, {
        pageid: stub.pageid,
        title: String(p.title || stub.title),
        displayTitle: String(p.displaytitle || p.title || stub.title),
        html: p.text,
        categories: (p.categories ?? []).filter((c: any) => !c.hidden).map((c: any) => String(c.category ?? '').replace(/_/g, ' ')),
        images: (p.images ?? []).map((im: any) => String(im)),
      })
    } catch (e: any) {
      if (e?.name === 'AbortError' || signal?.aborted) throw e
      errors.push({ pageid: stub.pageid, title: stub.title, error: e?.message ?? String(e) })
    }
    done++
    onProgress({ phase: 'Загрузка статей с Fandom', done, total: stubs.length, message: stub.title })
  })

  return { pages, errors }
}

/**
 * Downloads an image from Fandom CDN (CORS enabled), omitting Referer (Fandom Vignette returns HTTP 404
 * on third-party Referer headers) and falling back to the unmodified revision URL on error.
 */
export async function downloadFandomImageBlob(url: string, fallbackUrl: string, signal?: AbortSignal): Promise<Blob> {
  const tryFetch = async (target: string): Promise<Blob> => {
    let lastErr: unknown = null
    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal?.aborted) throw new DOMException('Операция отменена', 'AbortError')
      const res = await fetch(target, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal,
      })
      if ((res.status === 429 || (res.status >= 500 && res.status < 600)) && attempt === 0) {
        lastErr = new Error(`HTTP ${res.status}`)
        await sleep(600, signal)
        continue
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      if (!blob.size) throw new Error('пустой файл')
      if (blob.type && !blob.type.startsWith('image/') && blob.type !== 'application/octet-stream') {
        throw new Error(`не изображение (${blob.type})`)
      }
      return blob
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr))
  }

  try {
    return await tryFetch(url)
  } catch (e: any) {
    if (e?.name === 'AbortError' || signal?.aborted) throw e
    if (fallbackUrl && fallbackUrl !== url) return tryFetch(fallbackUrl)
    throw e
  }
}
