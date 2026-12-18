// Data model for Pathfinder 2e (Remaster, Foundry pf2e 6.12.4) NPC statblocks
// stored under worlds/{worldId}/pf2eNpcs/{id} (admin-only).

export type Pf2eNpcSize = 'tiny' | 'sm' | 'med' | 'lg' | 'huge' | 'grg'
export type Pf2eNpcRarity = 'common' | 'uncommon' | 'rare' | 'unique'
export type Pf2eAbilityKey = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha'
export type Pf2eSaveKey = 'fortitude' | 'reflex' | 'will'
export type Pf2eSpeedType = 'fly' | 'swim' | 'climb' | 'burrow'
export type Pf2eActionType = 'passive' | 'reaction' | 'free' | 'action'
export type Pf2eAbilityCategory = 'interaction' | 'defensive' | 'offensive'
export type Pf2eSpellTradition = 'arcane' | 'divine' | 'occult' | 'primal'
export type Pf2eSpellCastingType = 'prepared' | 'spontaneous' | 'innate' | 'focus' | 'ritual'
export type Pf2eNpcEquipType = 'weapon' | 'armor' | 'shield' | 'equipment' | 'consumable' | 'treasure'

export interface Pf2eNpcSense {
  type: string
  acuity?: 'precise' | 'imprecise' | 'vague' | ''
  range?: number | null
}

export interface Pf2eNpcOtherSpeed {
  type: Pf2eSpeedType
  value: number
}

export interface Pf2eNpcImmunity {
  type: string
  exceptions?: string[]
}

export interface Pf2eNpcResistance {
  type: string
  value: number
  exceptions?: string[]
  doubleVs?: string[]
}

export interface Pf2eNpcWeakness {
  type: string
  value: number
  exceptions?: string[]
}

export interface Pf2eNpcSkillEntry {
  base: number
  details?: string
}

export interface Pf2eNpcLore {
  id: string
  name: string
  mod: number
}

export interface Pf2eNpcDamageRoll {
  damage: string
  damageType: string
  category?: '' | 'persistent' | 'splash'
}

export interface Pf2eNpcStrike {
  id: string
  name: string
  nameEn?: string
  type: 'melee' | 'ranged'
  bonus: number
  traits: string[]
  damageRolls: Pf2eNpcDamageRoll[]
  attackEffects: string[]
  description?: string
}

export interface Pf2eNpcAuraSpec {
  radius: number
  traits?: string[]
  dc?: number | null
  save?: Pf2eSaveKey | ''
  /** Who receives the aura's Foundry effect: 'enemies' | 'allies' | 'all' (default 'enemies'). */
  affects?: 'enemies' | 'allies' | 'all'
  /** Trigger events for the Foundry Aura Rule Element (default ['enter']). */
  events?: Array<'enter' | 'turn-start' | 'turn-end'>
  includesSelf?: boolean
  removeOnExit?: boolean
  /** Optional official Foundry PF2e compendium effect UUID (must be type 'effect' or 'affliction'). */
  effectUuid?: string | null
  effectName?: string
  effectDescription?: string
  effectRules?: Record<string, unknown>[]
  /** Optional hex color (#rrggbb) for the Foundry aura ring visual. */
  color?: string
}

export interface Pf2eNpcCustomEffectSpec {
  name: string
  description?: string
  durationValue?: number
  durationUnit?: 'unlimited' | 'encounter' | 'rounds' | 'minutes' | 'hours' | 'days'
  traits?: string[]
  tokenIcon?: boolean
  /** Foundry PF2e Rule Elements executed on the actor carrying this effect. */
  rules?: Record<string, unknown>[]
}

export interface Pf2eNpcAbility {
  id: string
  name: string
  nameEn?: string
  slug?: string
  category: Pf2eAbilityCategory
  actionType: Pf2eActionType
  actions: 1 | 2 | 3 | null
  traits: string[]
  description: string
  /** Official Foundry PF2e compendium UUID (resolved natively via fromUuid on import). */
  compendiumUuid?: string | null
  /** True when name/description/DC/rules were customized on top of a compendium ability. */
  customized?: boolean
  /** Optional structured aura config compiled into Foundry PF2e Aura Rule Element + linked World Effect item. */
  aura?: Pf2eNpcAuraSpec | null
  /** Optional standalone draggable Foundry Effect item (stance, buff, debuff, curse, poison) auto-linked in description. */
  customEffect?: Pf2eNpcCustomEffectSpec | null
  /** Raw Foundry PF2e Rule Elements JSON for custom automation. */
  rules?: Record<string, unknown>[]
}

export interface Pf2eNpcSpellItem {
  id: string
  name: string
  nameEn?: string
  /** 0 = cantrip, 1..10 = spell rank */
  rank: number
  compendiumUuid?: string | null
  /** For innate spells or fixed uses per day */
  uses?: number | null
  notes?: string
}

export interface Pf2eNpcSpellcasting {
  id: string
  name: string
  tradition: Pf2eSpellTradition
  castingType: Pf2eSpellCastingType
  dc: number
  attack: number
  focusPoints?: number | null
  /** Slots per rank (1..10 -> max slots) */
  slots: Record<number, number>
  spells: Pf2eNpcSpellItem[]
}

export interface Pf2eNpcEquipment {
  id: string
  name: string
  nameEn?: string
  itemType: Pf2eNpcEquipType
  quantity: number
  compendiumUuid?: string | null
  notes?: string
}

export interface Pf2eTokenMakerSavedState {
  backdropMode: 'auto' | 'dark' | 'original' | 'color'
  backdropColor: string
  ringTint: string | null
  sensitivity: number
  popoutHorizon: number
  popoutShadow: boolean
  zoom: number
  offsetX: number
  offsetY: number
  /** Compact RLE-encoded manual Restore/Erase brush mask (if edited manually). */
  manualMaskRle?: string | null
  manualMaskW?: number
  manualMaskH?: number
}

export interface Pf2eNpcTokenConfig {
  scale?: number
  ringEnabled?: boolean
  ringColor?: string
  disposition?: -1 | 0 | 1
  /** Saved Token Studio parameters so reopening the token editor restores exact user tweaks. */
  makerOptions?: Pf2eTokenMakerSavedState | null
}

export interface Pf2eNpcFoundrySync {
  actorId?: string | null
  syncedAt?: number | null
  lastHash?: string | null
}

export interface Pf2eNpcAgentMeta {
  prompt?: string
  model?: string
  generatedAt?: number
  notes?: string
}

export interface Pf2eNpc {
  id: string
  worldId: string
  /** Linked regular Wiki `character` entity in `worlds/{worldId}/entities/{entityId}`. */
  entityId: string | null
  name: string
  nameEn?: string
  /** Short role/flavor subtitle, e.g. "Капитан городской стражи". */
  blurb: string
  level: number
  size: Pf2eNpcSize
  rarity: Pf2eNpcRarity
  traits: string[]
  /** Shared world image id (same as linked character entity `imageId`). */
  portraitImageId: string | null
  /** Dedicated token image id in `worlds/{worldId}/images` (future token generator plugs in here). */
  tokenImageId: string | null
  tokenConfig?: Pf2eNpcTokenConfig
  attributes: Record<Pf2eAbilityKey, number>
  perception: {
    mod: number
    details: string
    senses: Pf2eNpcSense[]
  }
  languages: {
    values: string[]
    details: string
  }
  skills: Record<string, Pf2eNpcSkillEntry>
  lores: Pf2eNpcLore[]
  ac: {
    value: number
    details: string
  }
  hp: {
    max: number
    details: string
  }
  saves: {
    fortitude: { value: number; details: string }
    reflex: { value: number; details: string }
    will: { value: number; details: string }
    allSaves: string
  }
  immunities: Pf2eNpcImmunity[]
  resistances: Pf2eNpcResistance[]
  weaknesses: Pf2eNpcWeakness[]
  speed: {
    value: number
    details: string
    other: Pf2eNpcOtherSpeed[]
  }
  strikes: Pf2eNpcStrike[]
  abilities: Pf2eNpcAbility[]
  spellcasting: Pf2eNpcSpellcasting[]
  equipment: Pf2eNpcEquipment[]
  /** Public lore / appearance (synced into linked character body). */
  publicNotes: string
  /** GM-only tactics, secrets, roleplay notes (never shown to players). */
  privateNotes: string
  foundrySync?: Pf2eNpcFoundrySync
  agentMeta?: Pf2eNpcAgentMeta
  createdAt: number
  updatedAt: number
  createdBy: string
  updatedBy: string
}

export function createDefaultPf2eNpc(opts: {
  id: string
  worldId: string
  uid: string
  name?: string
  level?: number
  entityId?: string | null
}): Pf2eNpc {
  const t = Date.now()
  const level = typeof opts.level === 'number' ? Math.max(-1, Math.min(25, Math.round(opts.level))) : 1
  return {
    id: opts.id,
    worldId: opts.worldId,
    entityId: opts.entityId ?? null,
    name: opts.name?.trim() || 'Новый NPC',
    nameEn: '',
    blurb: '',
    level,
    size: 'med',
    rarity: 'common',
    traits: ['humanoid', 'human'],
    portraitImageId: null,
    tokenImageId: null,
    tokenConfig: { scale: 1, ringEnabled: false, ringColor: '#c9a227', disposition: -1 },
    attributes: { str: 3, dex: 2, con: 2, int: 0, wis: 1, cha: 1 },
    perception: { mod: 7, details: '', senses: [] },
    languages: { values: ['common'], details: '' },
    skills: { athletics: { base: 6 }, intimidation: { base: 6 } },
    lores: [],
    ac: { value: 16, details: '' },
    hp: { max: 20, details: '' },
    saves: {
      fortitude: { value: 7, details: '' },
      reflex: { value: 6, details: '' },
      will: { value: 5, details: '' },
      allSaves: '',
    },
    immunities: [],
    resistances: [],
    weaknesses: [],
    speed: { value: 25, details: '', other: [] },
    strikes: [],
    abilities: [],
    spellcasting: [],
    equipment: [],
    publicNotes: '',
    privateNotes: '',
    foundrySync: { actorId: null, syncedAt: null, lastHash: null },
    createdAt: t,
    updatedAt: t,
    createdBy: opts.uid,
    updatedBy: opts.uid,
  }
}

export function normalizePf2eNpc(raw: Partial<Pf2eNpc> & { id: string; worldId: string }): Pf2eNpc {
  const base = createDefaultPf2eNpc({
    id: raw.id,
    worldId: raw.worldId,
    uid: raw.createdBy || '',
    name: raw.name,
    level: raw.level,
    entityId: raw.entityId ?? null,
  })
  return {
    ...base,
    ...raw,
    traits: Array.isArray(raw.traits) ? [...raw.traits] : base.traits,
    attributes: { ...base.attributes, ...(raw.attributes || {}) },
    perception: {
      mod: raw.perception?.mod ?? base.perception.mod,
      details: raw.perception?.details ?? '',
      senses: Array.isArray(raw.perception?.senses) ? raw.perception!.senses : [],
    },
    languages: {
      values: Array.isArray(raw.languages?.values) ? [...raw.languages!.values] : base.languages.values,
      details: raw.languages?.details ?? '',
    },
    skills: raw.skills && typeof raw.skills === 'object' ? { ...raw.skills } : {},
    lores: Array.isArray(raw.lores) ? raw.lores : [],
    ac: { value: raw.ac?.value ?? base.ac.value, details: raw.ac?.details ?? '' },
    hp: { max: raw.hp?.max ?? base.hp.max, details: raw.hp?.details ?? '' },
    saves: {
      fortitude: { value: raw.saves?.fortitude?.value ?? base.saves.fortitude.value, details: raw.saves?.fortitude?.details ?? '' },
      reflex: { value: raw.saves?.reflex?.value ?? base.saves.reflex.value, details: raw.saves?.reflex?.details ?? '' },
      will: { value: raw.saves?.will?.value ?? base.saves.will.value, details: raw.saves?.will?.details ?? '' },
      allSaves: raw.saves?.allSaves ?? '',
    },
    immunities: Array.isArray(raw.immunities) ? raw.immunities : [],
    resistances: Array.isArray(raw.resistances) ? raw.resistances : [],
    weaknesses: Array.isArray(raw.weaknesses) ? raw.weaknesses : [],
    speed: {
      value: raw.speed?.value ?? 25,
      details: raw.speed?.details ?? '',
      other: Array.isArray(raw.speed?.other) ? raw.speed!.other : [],
    },
    strikes: Array.isArray(raw.strikes) ? raw.strikes : [],
    abilities: Array.isArray(raw.abilities) ? raw.abilities : [],
    spellcasting: Array.isArray(raw.spellcasting) ? raw.spellcasting : [],
    equipment: Array.isArray(raw.equipment) ? raw.equipment : [],
    tokenConfig: { ...base.tokenConfig, ...(raw.tokenConfig || {}) },
    foundrySync: { ...base.foundrySync, ...(raw.foundrySync || {}) },
  }
}
