// Pure search, filtering, facet extraction, and sorting logic for the service-wide «Миры» and «Игры» hubs.
// Kept 100% Firebase-free so it can be unit-tested directly in Node (`tests/tools.test.mjs`).
import type { Campaign, CampaignFormat, CampaignStatus, Role, World } from '@/model/types'

export const SYSTEM_PRESETS: readonly string[] = [
  'Pathfinder 2e',
  'D&D 5e',
  'Pathfinder 1e',
  'Зов Ктулху',
  'Мир Тьмы / VtM',
  'GURPS',
  'Savage Worlds',
  'Blades in the Dark',
  'Cyberpunk RED',
  'Warhammer',
  'Своя система',
  'Без системы',
]

export const GENRE_PRESETS: readonly string[] = [
  'Фэнтези',
  'Тёмное фэнтези',
  'Высокое фэнтези',
  'Научная фантастика',
  'Киберпанк',
  'Стимпанк',
  'Хоррор',
  'Детектив',
  'Интриги',
  'Постапокалипсис',
  'Историческое',
  'Приключения',
  'Песочница',
  'Комедия',
]

/** Normalizes a tag/genre list: trims, splits comma/semicolon strings, deduplicates case-insensitively, caps length. */
export function normalizeCatalogTags(input: string[] | string | null | undefined, max = 8): string[] {
  const raw = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(/[,;/·]+/)
      : []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    const clean = String(item ?? '').replace(/\s+/g, ' ').trim().slice(0, 36)
    if (!clean) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(clean)
    if (out.length >= max) break
  }
  return out
}

export function normalizeSystem(input: string | null | undefined): string {
  return String(input ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
}

const fold = (s: string | null | undefined) => String(s ?? '').toLowerCase().replace(/ё/g, 'е').trim()

export function tokenizeQuery(q: string): string[] {
  return fold(q).split(/\s+/).filter(Boolean)
}

function matchesTokens(haystack: string, tokens: string[]): boolean {
  if (!tokens.length) return true
  const f = fold(haystack)
  return tokens.every((t) => f.includes(t))
}

// ===================================== WORLDS =====================================

export type WorldSort = 'updated' | 'newest' | 'popular' | 'name'
export type WorldAccessFilter = 'all' | 'public' | 'private'
export type WorldRoleFilter = 'all' | Role

export interface WorldFilterState {
  query: string
  system: string
  genres: string[]
  recruitingOnly: boolean
  access: WorldAccessFilter
  role: WorldRoleFilter
  sort: WorldSort
}

export const defaultWorldFilters = (): WorldFilterState => ({
  query: '',
  system: '',
  genres: [],
  recruitingOnly: false,
  access: 'all',
  role: 'all',
  sort: 'updated',
})

export interface FacetItem {
  value: string
  count: number
}

export interface WorldFacets {
  systems: FacetItem[]
  genres: FacetItem[]
  recruitingCount: number
}

export interface WorldFilterContext {
  /** Known roles of the current user per worldId (for role filtering in «Мои миры»). */
  roles?: Record<string, Role>
  /** Known owner display names by ownerId (fallback when world.ownerName is missing). */
  ownerNames?: Record<string, string>
  /** Live member counts when available (fallback to world.memberCount). */
  memberCounts?: Record<string, number>
}

export function worldSystemOf(w: Pick<World, 'system'>): string {
  return normalizeSystem(w.system)
}

export function worldGenresOf(w: Pick<World, 'genres'>): string[] {
  return normalizeCatalogTags(w.genres)
}

export function worldArticlesCount(w: Pick<World, 'usage'>): number {
  const by = w.usage?.byCollection
  if (!by) return 0
  return by.entities?.docs ?? 0
}

export function worldMembersCount(w: Pick<World, 'id' | 'memberCount'>, ctx?: WorldFilterContext): number {
  const live = ctx?.memberCounts?.[w.id]
  if (typeof live === 'number' && live > 0) return live
  return typeof w.memberCount === 'number' && w.memberCount > 0 ? w.memberCount : 0
}

function sortFacets(map: Map<string, { label: string; count: number }>): FacetItem[] {
  return [...map.values()]
    .map((x) => ({ value: x.label, count: x.count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, 'ru'))
}

export function extractWorldFacets(worlds: World[]): WorldFacets {
  const sys = new Map<string, { label: string; count: number }>()
  const gen = new Map<string, { label: string; count: number }>()
  let recruitingCount = 0
  for (const w of worlds) {
    if (w.recruiting) recruitingCount++
    const s = worldSystemOf(w)
    if (s) {
      const k = fold(s)
      const cur = sys.get(k)
      if (cur) cur.count++
      else sys.set(k, { label: s, count: 1 })
    }
    for (const g of worldGenresOf(w)) {
      const k = fold(g)
      const cur = gen.get(k)
      if (cur) cur.count++
      else gen.set(k, { label: g, count: 1 })
    }
  }
  return { systems: sortFacets(sys), genres: sortFacets(gen), recruitingCount }
}

export function countActiveWorldFilters(f: WorldFilterState): number {
  let n = 0
  if (f.query.trim()) n++
  if (f.system) n++
  if (f.genres.length) n += f.genres.length
  if (f.recruitingOnly) n++
  if (f.access !== 'all') n++
  if (f.role !== 'all') n++
  return n
}

export function filterWorlds<T extends World>(worlds: T[], f: WorldFilterState, ctx: WorldFilterContext = {}): T[] {
  const tokens = tokenizeQuery(f.query)
  const wantSystem = fold(f.system)
  const wantGenres = f.genres.map(fold).filter(Boolean)

  const filtered = worlds.filter((w) => {
    if (f.recruitingOnly && !w.recruiting) return false
    if (f.access === 'public' && !w.isPublic) return false
    if (f.access === 'private' && w.isPublic) return false
    if (f.role !== 'all') {
      const r = (w as unknown as { role?: Role }).role ?? ctx.roles?.[w.id]
      if (r !== f.role) return false
    }
    const sys = worldSystemOf(w)
    if (wantSystem && fold(sys) !== wantSystem) return false
    const gens = worldGenresOf(w)
    if (wantGenres.length) {
      const genSet = new Set(gens.map(fold))
      if (!wantGenres.every((g) => genSet.has(g))) return false
    }
    if (tokens.length) {
      const owner = w.ownerName || ctx.ownerNames?.[w.ownerId] || ''
      const hay = [w.name, w.description, sys, gens.join(' '), owner].join(' ')
      if (!matchesTokens(hay, tokens)) return false
    }
    return true
  })

  return [...filtered].sort((a, b) => {
    if (f.sort === 'name') return a.name.localeCompare(b.name, 'ru')
    if (f.sort === 'newest') return (b.createdAt || 0) - (a.createdAt || 0)
    if (f.sort === 'popular') {
      const ma = worldMembersCount(a, ctx)
      const mb = worldMembersCount(b, ctx)
      if (mb !== ma) return mb - ma
      const aa = worldArticlesCount(a)
      const ab = worldArticlesCount(b)
      if (ab !== aa) return ab - aa
      return (b.updatedAt || 0) - (a.updatedAt || 0)
    }
    // default: 'updated'
    return (b.updatedAt || 0) - (a.updatedAt || 0)
  })
}

// ===================================== CAMPAIGNS =====================================

export type CampaignSort = 'relevant' | 'nextSession' | 'updated' | 'newest' | 'seats' | 'name'
export type CampaignRoleFilter = 'all' | 'gm' | 'player'

export interface CampaignFilterState {
  query: string
  recruitingOnly: boolean
  freeSeatsOnly: boolean
  upcomingOnly: boolean
  statuses: CampaignStatus[]
  formats: CampaignFormat[]
  system: string
  genres: string[]
  worldId: string
  role: CampaignRoleFilter
  sort: CampaignSort
}

export const defaultCampaignFilters = (sort: CampaignSort = 'relevant'): CampaignFilterState => ({
  query: '',
  recruitingOnly: false,
  freeSeatsOnly: false,
  upcomingOnly: false,
  statuses: [],
  formats: [],
  system: '',
  genres: [],
  worldId: '',
  role: 'all',
  sort,
})

export interface CampaignPlayerInfo {
  total: number
  gms: number
  players: number
  maxPlayers: number | null
  freeSeats: number | null
  hasFreeSeats: boolean
}

export function campaignPlayerCounts(c: Pick<Campaign, 'memberUids' | 'gmUids' | 'maxPlayers'>): CampaignPlayerInfo {
  const members = Array.isArray(c.memberUids) ? c.memberUids : []
  const gmsSet = new Set(Array.isArray(c.gmUids) ? c.gmUids : [])
  const gms = gmsSet.size
  const players = members.filter((u) => !gmsSet.has(u)).length
  const total = members.length
  const maxPlayers = typeof c.maxPlayers === 'number' && Number.isFinite(c.maxPlayers) && c.maxPlayers > 0
    ? Math.floor(c.maxPlayers)
    : null
  const freeSeats = maxPlayers !== null ? Math.max(0, maxPlayers - players) : null
  const hasFreeSeats = freeSeats !== null ? freeSeats > 0 : false
  return { total, gms, players, maxPlayers, freeSeats, hasFreeSeats }
}

export function campaignSystemOf(c: Pick<Campaign, 'system' | 'intro'>): string {
  const direct = normalizeSystem(c.system)
  if (direct) return direct
  const row = (c.intro ?? []).find((r) => /^(система|игровая система|system|ruleset)$/i.test(r.name.trim()))
  return normalizeSystem(row?.value)
}

export function campaignGenresOf(c: Pick<Campaign, 'genres' | 'intro'>): string[] {
  const fromField = normalizeCatalogTags(c.genres)
  const fromIntro: string[] = []
  for (const r of c.intro ?? []) {
    if (/^(жанр|жанры|настроение|тема|genre|mood)$/i.test(r.name.trim())) {
      fromIntro.push(...normalizeCatalogTags(r.value, 6))
    }
  }
  return normalizeCatalogTags([...fromField, ...fromIntro], 8)
}

export interface CampaignFacets {
  systems: FacetItem[]
  genres: FacetItem[]
  worlds: Array<{ id: string; name: string; count: number }>
  recruitingCount: number
  freeSeatsCount: number
  upcomingCount: number
}

export function extractCampaignFacets(campaigns: Campaign[], nowMs = Date.now()): CampaignFacets {
  const sys = new Map<string, { label: string; count: number }>()
  const gen = new Map<string, { label: string; count: number }>()
  const worlds = new Map<string, { id: string; name: string; count: number }>()
  let recruitingCount = 0
  let freeSeatsCount = 0
  let upcomingCount = 0

  for (const c of campaigns) {
    if (c.recruiting) recruitingCount++
    const seats = campaignPlayerCounts(c)
    if (c.recruiting && (seats.maxPlayers === null || seats.hasFreeSeats)) freeSeatsCount++
    if (c.nextSessionAt && c.nextSessionAt > nowMs) upcomingCount++

    const s = campaignSystemOf(c)
    if (s) {
      const k = fold(s)
      const cur = sys.get(k)
      if (cur) cur.count++
      else sys.set(k, { label: s, count: 1 })
    }
    for (const g of campaignGenresOf(c)) {
      const k = fold(g)
      const cur = gen.get(k)
      if (cur) cur.count++
      else gen.set(k, { label: g, count: 1 })
    }
    if (c.worldId && c.worldName) {
      const cur = worlds.get(c.worldId)
      if (cur) cur.count++
      else worlds.set(c.worldId, { id: c.worldId, name: c.worldName, count: 1 })
    }
  }

  return {
    systems: sortFacets(sys),
    genres: sortFacets(gen),
    worlds: [...worlds.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru')),
    recruitingCount,
    freeSeatsCount,
    upcomingCount,
  }
}

export function countActiveCampaignFilters(f: CampaignFilterState): number {
  let n = 0
  if (f.query.trim()) n++
  if (f.recruitingOnly) n++
  if (f.freeSeatsOnly) n++
  if (f.upcomingOnly) n++
  n += f.statuses.length
  n += f.formats.length
  if (f.system) n++
  n += f.genres.length
  if (f.worldId) n++
  if (f.role !== 'all') n++
  return n
}

export interface CampaignFilterContext {
  uid?: string | null
  ownerNames?: Record<string, string>
  nowMs?: number
}

const STATUS_RANK: Record<CampaignStatus, number> = { active: 0, planning: 1, paused: 2, finished: 3 }

export function filterCampaigns(campaigns: Campaign[], f: CampaignFilterState, ctx: CampaignFilterContext = {}): Campaign[] {
  const nowMs = ctx.nowMs ?? Date.now()
  const tokens = tokenizeQuery(f.query)
  const wantSystem = fold(f.system)
  const wantGenres = f.genres.map(fold).filter(Boolean)

  const filtered = campaigns.filter((c) => {
    if (f.recruitingOnly && !c.recruiting) return false
    if (f.freeSeatsOnly) {
      const seats = campaignPlayerCounts(c)
      const open = !!c.recruiting && (seats.maxPlayers === null || seats.hasFreeSeats)
      if (!open) return false
    }
    if (f.upcomingOnly && !(c.nextSessionAt && c.nextSessionAt > nowMs)) return false
    if (f.statuses.length && !f.statuses.includes(c.status)) return false
    if (f.formats.length && (!c.format || !f.formats.includes(c.format))) return false
    if (f.worldId && c.worldId !== f.worldId) return false
    if (f.role !== 'all' && ctx.uid) {
      const isGm = c.gmUids.includes(ctx.uid)
      if (f.role === 'gm' && !isGm) return false
      if (f.role === 'player' && isGm) return false
    }
    const sys = campaignSystemOf(c)
    if (wantSystem && fold(sys) !== wantSystem) return false
    const gens = campaignGenresOf(c)
    if (wantGenres.length) {
      const genSet = new Set(gens.map(fold))
      if (!wantGenres.every((g) => genSet.has(g))) return false
    }
    if (tokens.length) {
      const owner = c.ownerName || ctx.ownerNames?.[c.ownerId] || ''
      const introText = (c.intro ?? []).map((r) => `${r.name} ${r.value}`).join(' ')
      const hay = [c.name, c.description, c.worldName, sys, gens.join(' '), introText, c.schedule, owner].join(' ')
      if (!matchesTokens(hay, tokens)) return false
    }
    return true
  })

  return [...filtered].sort((a, b) => {
    if (f.sort === 'name') return a.name.localeCompare(b.name, 'ru')
    if (f.sort === 'newest') return (b.createdAt || 0) - (a.createdAt || 0)
    if (f.sort === 'updated') return (b.updatedAt || 0) - (a.updatedAt || 0)
    if (f.sort === 'nextSession') {
      const na = a.nextSessionAt && a.nextSessionAt > nowMs ? a.nextSessionAt : Number.MAX_SAFE_INTEGER
      const nb = b.nextSessionAt && b.nextSessionAt > nowMs ? b.nextSessionAt : Number.MAX_SAFE_INTEGER
      if (na !== nb) return na - nb
      return (b.updatedAt || 0) - (a.updatedAt || 0)
    }
    if (f.sort === 'seats') {
      const sa = a.recruiting ? (campaignPlayerCounts(a).freeSeats ?? 99) : -1
      const sb = b.recruiting ? (campaignPlayerCounts(b).freeSeats ?? 99) : -1
      if (sb !== sa) return sb - sa
      return (b.updatedAt || 0) - (a.updatedAt || 0)
    }
    // default: 'relevant' (recruiting open & active/planning first, then status order, then recently updated)
    const ra = a.recruiting && a.status !== 'finished' ? 0 : 1
    const rb = b.recruiting && b.status !== 'finished' ? 0 : 1
    if (ra !== rb) return ra - rb
    const sa = STATUS_RANK[a.status] ?? 9
    const sb = STATUS_RANK[b.status] ?? 9
    if (sa !== sb) return sa - sb
    return (b.updatedAt || 0) - (a.updatedAt || 0)
  })
}
