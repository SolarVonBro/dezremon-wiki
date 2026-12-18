// Lazy-loaded static PF2e 6.12.4 NPC reference datasets (served from public/data/pf2e/, zero Firestore storage).
// Powers:
//  - trait / skill / sense / language / damage / IWR pickers (npc-meta.json)
//  - universal monster abilities, basic actions, conditions, bestiary effects (npc-glossary.json)
//  - official NPC Core, Monster Core & NPC Gallery benchmarks & cloneable templates (npc-references.json)
import { ref } from 'vue'
import type { Pf2eNpc, Pf2eNpcAbility, Pf2eNpcEquipment, Pf2eNpcSpellcasting, Pf2eNpcStrike } from '@/model/pf2eNpc'
import { randomId } from './util'

const BASE = ((import.meta as any).env?.BASE_URL ?? '/') + 'data/pf2e/'

export interface RuEnOption {
  slug: string
  ru: string
  en: string
}

export interface Pf2eSkillMeta extends RuEnOption {
  ability: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha'
}

export interface Pf2eNpcMeta {
  pf2eVersion: string
  generatedAt: string
  creatureTraits: RuEnOption[]
  weaponTraits: RuEnOption[]
  actionTraits: RuEnOption[]
  skills: Pf2eSkillMeta[]
  senses: RuEnOption[]
  languages: RuEnOption[]
  damageTypes: RuEnOption[]
  iwrTypes: RuEnOption[]
  sizes: RuEnOption[]
  rarities: RuEnOption[]
  speedTypes: RuEnOption[]
}

export interface Pf2eGlossaryAbility {
  uuid: string
  id: string
  pack: string
  source: 'glossary' | 'family' | 'actions' | 'custom'
  slug: string
  nameEn: string
  nameRu: string
  category: 'interaction' | 'defensive' | 'offensive'
  actionType: 'passive' | 'reaction' | 'free' | 'action'
  actions: 1 | 2 | 3 | null
  traits: string[]
  descRu: string
  descEn?: string
  hasRules: boolean
  ruleKeys?: string[]
}

export interface Pf2eGlossaryCondition {
  uuid: string
  id: string
  slug: string
  nameEn: string
  nameRu: string
  valued: boolean
  descRu: string
}

export interface Pf2eGlossaryEffect {
  uuid: string
  id: string
  pack: string
  slug: string
  nameEn: string
  nameRu: string
  descRu: string
  hasRules: boolean
}

export interface Pf2eNpcGlossary {
  pf2eVersion: string
  generatedAt: string
  abilities: Pf2eGlossaryAbility[]
  conditions: Pf2eGlossaryCondition[]
  effects: Pf2eGlossaryEffect[]
}

export interface Pf2eReferenceNpc {
  uuid: string
  pack: string
  source: string
  nameEn: string
  nameRu: string
  level: number
  size: 'tiny' | 'sm' | 'med' | 'lg' | 'huge' | 'grg'
  rarity: 'common' | 'uncommon' | 'rare' | 'unique'
  traits: string[]
  perception: number
  perceptionDetails: string
  senses: Array<{ type: string; acuity?: string; range?: number }>
  languages: string[]
  languagesDetails: string
  abilities: { str: number; dex: number; con: number; int: number; wis: number; cha: number }
  ac: number
  acDetails: string
  hp: number
  hpDetails: string
  saves: { fortitude: number; reflex: number; will: number }
  allSaves: string
  speed: number
  speedDetails: string
  otherSpeeds: Array<{ type: 'fly' | 'swim' | 'climb' | 'burrow'; value: number }>
  immunities: Array<{ type: string; exceptions?: string[] }>
  resistances: Array<{ type: string; value: number; exceptions?: string[]; doubleVs?: string[] }>
  weaknesses: Array<{ type: string; value: number; exceptions?: string[] }>
  skills: Record<string, number>
  lores: Array<{ name: string; nameEn: string; mod: number }>
  strikes: Array<{
    name: string
    nameEn: string
    type: 'melee' | 'ranged'
    bonus: number
    traits: string[]
    damageRolls: Array<{ damage: string; damageType: string; category?: '' | 'persistent' | 'splash' }>
    attackEffects: string[]
  }>
  abilitiesList: Array<{
    name: string
    nameEn: string
    slug?: string
    compendiumUuid?: string
    category: 'interaction' | 'defensive' | 'offensive'
    actionType: 'passive' | 'reaction' | 'free' | 'action'
    actions?: 1 | 2 | 3
    traits?: string[]
    desc: string
    hasRules?: boolean
    rules?: Record<string, unknown>[]
  }>
  spellcasting: Array<{
    name: string
    tradition: 'arcane' | 'divine' | 'occult' | 'primal'
    castingType: 'prepared' | 'spontaneous' | 'innate' | 'focus' | 'ritual'
    dc: number
    attack: number
    slots: Record<number, number>
    spells: Array<{ name: string; nameEn: string; uuid?: string | null; rank: number; uses?: number }>
  }>
  equipment: Array<{
    name: string
    nameEn: string
    type: 'weapon' | 'armor' | 'shield' | 'equipment' | 'consumable' | 'treasure'
    uuid?: string | null
    quantity: number
  }>
  blurb: string
  notes: string
}

export interface Pf2eNpcReferencesFile {
  pf2eVersion: string
  generatedAt: string
  count: number
  npcs: Pf2eReferenceNpc[]
}

const npcMeta = ref<Pf2eNpcMeta | null>(null)
const npcGlossary = ref<Pf2eNpcGlossary | null>(null)
const npcReferences = ref<Pf2eReferenceNpc[]>([])

const loadingMeta = ref(false)
const loadingGlossary = ref(false)
const loadingRefs = ref(false)

const inflight = new Map<string, Promise<unknown>>()

async function fetchJson<T>(file: string): Promise<T> {
  const existing = inflight.get(file)
  if (existing) return existing as Promise<T>
  const p = fetch(BASE + file)
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status} при загрузке ${file}`)
      return r.json() as Promise<T>
    })
    .finally(() => inflight.delete(file))
  inflight.set(file, p)
  return p
}

export async function ensureNpcMeta(): Promise<Pf2eNpcMeta> {
  if (npcMeta.value) return npcMeta.value
  loadingMeta.value = true
  try {
    npcMeta.value = await fetchJson<Pf2eNpcMeta>('npc-meta.json')
    return npcMeta.value
  } finally {
    loadingMeta.value = false
  }
}

export async function ensureNpcGlossary(): Promise<Pf2eNpcGlossary> {
  if (npcGlossary.value) return npcGlossary.value
  loadingGlossary.value = true
  try {
    npcGlossary.value = await fetchJson<Pf2eNpcGlossary>('npc-glossary.json')
    return npcGlossary.value
  } finally {
    loadingGlossary.value = false
  }
}

export async function ensureNpcReferences(): Promise<Pf2eReferenceNpc[]> {
  if (npcReferences.value.length) return npcReferences.value
  loadingRefs.value = true
  try {
    const data = await fetchJson<Pf2eNpcReferencesFile>('npc-references.json')
    npcReferences.value = data.npcs
    return data.npcs
  } finally {
    loadingRefs.value = false
  }
}

export function usePf2eNpcCatalog() {
  return {
    meta: npcMeta,
    glossary: npcGlossary,
    references: npcReferences,
    loadingMeta,
    loadingGlossary,
    loadingRefs,
  }
}

/** Searches reusable PF2e abilities (glossary -> custom -> family -> actions) by Russian/English name, slug, or text. */
export function searchGlossaryAbilities(
  abilities: Pf2eGlossaryAbility[],
  query: string,
  opts: { source?: 'all' | 'glossary' | 'family' | 'actions' | 'custom'; limit?: number } = {},
): Pf2eGlossaryAbility[] {
  const q = query.trim().toLowerCase()
  const src = opts.source ?? 'all'
  const limit = opts.limit ?? 40
  const filtered = abilities.filter((a) => {
    if (src !== 'all' && a.source !== src) return false
    if (!q) return true
    return (
      a.nameRu.toLowerCase().includes(q)
      || a.nameEn.toLowerCase().includes(q)
      || a.slug.toLowerCase().includes(q)
      || a.descRu.toLowerCase().includes(q)
      || a.traits.some((t) => t.toLowerCase().includes(q))
    )
  })
  if (!q) return filtered.slice(0, limit)
  const score = (a: Pf2eGlossaryAbility) => {
    let s = a.source === 'glossary' ? 40 : a.source === 'custom' ? 35 : a.source === 'actions' ? 20 : 10
    const nr = a.nameRu.toLowerCase()
    const ne = a.nameEn.toLowerCase()
    if (nr === q || ne === q || a.slug === q) s += 100
    else if (nr.startsWith(q) || ne.startsWith(q)) s += 60
    else if (nr.includes(q) || ne.includes(q)) s += 35
    return s
  }
  return filtered.sort((a, b) => score(b) - score(a) || a.nameRu.localeCompare(b.nameRu, 'ru')).slice(0, limit)
}

/** Searches official NPC Core / Monster Core / NPC Gallery references by query, level range, and source pack. */
export function searchReferenceNpcs(
  refs: Pf2eReferenceNpc[],
  opts: { query?: string; level?: number | null; levelDelta?: number; source?: string; limit?: number } = {},
): Pf2eReferenceNpc[] {
  const q = (opts.query ?? '').trim().toLowerCase()
  const limit = opts.limit ?? 30
  const delta = opts.levelDelta ?? 2
  const matched = refs.filter((n) => {
    if (opts.source && opts.source !== 'all' && n.source !== opts.source) return false
    if (typeof opts.level === 'number' && Math.abs(n.level - opts.level) > delta) return false
    if (!q) return true
    return (
      n.nameRu.toLowerCase().includes(q)
      || n.nameEn.toLowerCase().includes(q)
      || n.traits.some((t) => t.toLowerCase().includes(q))
      || n.blurb.toLowerCase().includes(q)
      || n.abilitiesList.some((a) => a.name.toLowerCase().includes(q) || a.nameEn.toLowerCase().includes(q))
    )
  })
  return matched
    .sort((a, b) => {
      if (typeof opts.level === 'number') {
        const da = Math.abs(a.level - opts.level)
        const db = Math.abs(b.level - opts.level)
        if (da !== db) return da - db
      }
      // Prefer NPC Core first for humanoid NPC templates
      const pa = a.source === 'NPC Core' ? 0 : a.source === 'Monster Core' ? 1 : 2
      const pb = b.source === 'NPC Core' ? 0 : b.source === 'Monster Core' ? 1 : 2
      return (pa - pb) || (a.level - b.level) || a.nameRu.localeCompare(b.nameRu, 'ru')
    })
    .slice(0, limit)
}

/** Converts an official PF2e glossary ability into an editable NPC ability record. */
export function glossaryAbilityToNpcAbility(g: Pf2eGlossaryAbility): Pf2eNpcAbility {
  return {
    id: randomId(8),
    name: g.nameRu,
    nameEn: g.nameEn,
    slug: g.slug,
    category: g.category,
    actionType: g.actionType,
    actions: g.actions,
    traits: [...g.traits],
    description: g.descRu,
    compendiumUuid: g.uuid,
    customized: false,
    aura: g.traits.includes('aura') ? { radius: 10, traits: [...g.traits] } : null,
    rules: [],
  }
}

/** Maps a reference NPC from NPC Core / Monster Core into a full editable Pf2eNpc patch. */
export function referenceNpcToPatch(refNpc: Pf2eReferenceNpc): Partial<Pf2eNpc> {
  const skills: Pf2eNpc['skills'] = {}
  for (const [k, v] of Object.entries(refNpc.skills || {})) skills[k] = { base: v }

  const strikes: Pf2eNpcStrike[] = refNpc.strikes.map((st) => ({
    id: randomId(8),
    name: st.name,
    nameEn: st.nameEn,
    type: st.type,
    bonus: st.bonus,
    traits: [...st.traits],
    damageRolls: st.damageRolls.map((d) => ({ ...d })),
    attackEffects: [...st.attackEffects],
  }))

  const abilities: Pf2eNpcAbility[] = refNpc.abilitiesList.map((ab) => {
    const auraRule = ab.rules?.find((r) => r?.key === 'Aura') as { radius?: number; traits?: string[] } | undefined
    return {
      id: randomId(8),
      name: ab.name,
      nameEn: ab.nameEn,
      slug: ab.slug,
      category: ab.category,
      actionType: ab.actionType,
      actions: ab.actions ?? null,
      traits: ab.traits ? [...ab.traits] : [],
      description: ab.desc,
      compendiumUuid: ab.compendiumUuid ?? null,
      customized: false,
      aura: auraRule ? { radius: Number(auraRule.radius) || 10, traits: Array.isArray(auraRule.traits) ? [...auraRule.traits] : [] } : null,
      rules: ab.rules ? ab.rules.map((r) => ({ ...r })) : [],
    }
  })

  const spellcasting: Pf2eNpcSpellcasting[] = refNpc.spellcasting.map((sc) => ({
    id: randomId(8),
    name: sc.name,
    tradition: sc.tradition,
    castingType: sc.castingType,
    dc: sc.dc,
    attack: sc.attack,
    slots: { ...sc.slots },
    spells: sc.spells.map((sp) => ({
      id: randomId(8),
      name: sp.name,
      nameEn: sp.nameEn,
      rank: sp.rank,
      compendiumUuid: sp.uuid ?? null,
      uses: sp.uses ?? null,
    })),
  }))

  const equipment: Pf2eNpcEquipment[] = refNpc.equipment.map((eq) => ({
    id: randomId(8),
    name: eq.name,
    nameEn: eq.nameEn,
    itemType: eq.type,
    quantity: eq.quantity,
    compendiumUuid: eq.uuid ?? null,
  }))

  return {
    name: refNpc.nameRu,
    nameEn: refNpc.nameEn,
    blurb: refNpc.blurb || `${refNpc.source} (ур. ${refNpc.level})`,
    level: refNpc.level,
    size: refNpc.size,
    rarity: refNpc.rarity,
    traits: [...refNpc.traits],
    attributes: { ...refNpc.abilities },
    perception: {
      mod: refNpc.perception,
      details: refNpc.perceptionDetails || '',
      senses: refNpc.senses.map((s) => ({
        type: s.type,
        acuity: (s.acuity as 'precise' | 'imprecise' | 'vague' | '') || '',
        range: s.range ?? null,
      })),
    },
    languages: { values: [...refNpc.languages], details: refNpc.languagesDetails || '' },
    skills,
    lores: refNpc.lores.map((l) => ({ id: randomId(8), name: l.name, mod: l.mod })),
    ac: { value: refNpc.ac, details: refNpc.acDetails || '' },
    hp: { max: refNpc.hp, details: refNpc.hpDetails || '' },
    saves: {
      fortitude: { value: refNpc.saves.fortitude, details: '' },
      reflex: { value: refNpc.saves.reflex, details: '' },
      will: { value: refNpc.saves.will, details: '' },
      allSaves: refNpc.allSaves || '',
    },
    immunities: refNpc.immunities.map((x) => ({ ...x })),
    resistances: refNpc.resistances.map((x) => ({ ...x })),
    weaknesses: refNpc.weaknesses.map((x) => ({ ...x })),
    speed: {
      value: refNpc.speed,
      details: refNpc.speedDetails || '',
      other: refNpc.otherSpeeds.map((s) => ({ ...s })),
    },
    strikes,
    abilities,
    spellcasting,
    equipment,
    publicNotes: refNpc.notes || '',
  }
}

export function traitLabel(meta: Pf2eNpcMeta | null, slug: string): string {
  if (!meta) return slug
  const found =
    meta.creatureTraits.find((t) => t.slug === slug)
    || meta.weaponTraits.find((t) => t.slug === slug)
    || meta.actionTraits.find((t) => t.slug === slug)
    || meta.iwrTypes.find((t) => t.slug === slug)
  return found ? found.ru : slug
}

export function signedMod(n: number): string {
  const v = Number.isFinite(n) ? Math.round(n) : 0
  return v >= 0 ? `+${v}` : `${v}`
}
