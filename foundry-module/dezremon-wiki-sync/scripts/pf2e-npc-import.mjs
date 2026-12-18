// Pathfinder 2e (6.12.4 Remaster) Automated NPC Actor Compiler & Importer for Foundry VTT v12.
// Strictly GM-only & admin-synced (never exposed to players or regular users).
//
// Features:
//  - Resolves official & homebrew Compendium UUIDs live via `fromUuid(...)` so native PF2e Rule Elements,
//    icons, `pf2e-ru` / Babele translations, and automation modules work out of the box.
//  - Compiles custom strikes (with attackEffects), abilities, reactions, passives, auras (Aura Rule Element +
//    inline @Check/@Damage/@Template/@UUID), custom Rule Elements, spellcasting entries (including prepared slots),
//    lore skills, and equipped gear (shields/armor auto-equipped for Shield Block / AC).
//  - Uploads portrait & token images to Foundry Data and links/updates existing imported Actors cleanly.
//  - Exports a compact JSON snapshot of custom/homebrew PF2e Item compendiums for the website AI Agent.

import { MODULE_ID } from './constants.mjs'
import { escapeHtml } from './html-cleaner.mjs'

const PF2E_MIGRATION_VERSION = 0.935
const PF2E_SYSTEM_VERSION = '6.12.4'

const SIZE_TOKEN_DIM = {
  tiny: 0.5,
  sm: 1,
  med: 1,
  lg: 2,
  huge: 3,
  grg: 4,
}

const ACTION_ICONS = {
  passive: 'systems/pf2e/icons/actions/Passive.webp',
  reaction: 'systems/pf2e/icons/actions/Reaction.webp',
  free: 'systems/pf2e/icons/actions/FreeAction.webp',
  1: 'systems/pf2e/icons/actions/OneAction.webp',
  2: 'systems/pf2e/icons/actions/TwoActions.webp',
  3: 'systems/pf2e/icons/actions/ThreeActions.webp',
}

function makeFoundryId(seed = '') {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  if (typeof foundry !== 'undefined' && typeof foundry?.utils?.randomID === 'function' && !seed) {
    return foundry.utils.randomID(16)
  }
  let out = ''
  if (seed) {
    let h = 2166136261
    for (let i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i)
      h = Math.imul(h, 16777619)
    }
    let x = h >>> 0
    for (let i = 0; i < 16; i++) {
      x = (Math.imul(x, 1664525) + 1013904223) >>> 0
      out += chars[x % chars.length]
    }
    return out
  }
  for (let i = 0; i < 16; i++) out += chars[Math.floor(Math.random() * chars.length)]
  return out
}

function slugifyAscii(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'custom-ability'
}

export function plainTextToFoundryHtml(text) {
  const s = String(text || '').trim()
  if (!s) return ''
  if (/<(p|div|ul|ol|h[1-6]|section|hr|table)\b/i.test(s)) return s
  return s
    .split(/\n{2,}/)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br />')}</p>`)
    .join('\n')
}

function iconForAbility(ab) {
  if (ab.actionType === 'reaction') return ACTION_ICONS.reaction
  if (ab.actionType === 'free') return ACTION_ICONS.free
  if (ab.actionType === 'action') return ACTION_ICONS[ab.actions] || ACTION_ICONS[1]
  return ACTION_ICONS.passive
}

function defaultIconForEquip(itemType) {
  const map = {
    weapon: 'systems/pf2e/icons/default-icons/weapon.svg',
    armor: 'systems/pf2e/icons/default-icons/armor.svg',
    shield: 'systems/pf2e/icons/default-icons/shield.svg',
    consumable: 'systems/pf2e/icons/default-icons/consumable.svg',
    treasure: 'systems/pf2e/icons/default-icons/treasure.svg',
    equipment: 'systems/pf2e/icons/default-icons/equipment.svg',
  }
  return map[itemType] || map.equipment
}

const VALID_MODIFIER_TYPES = new Set(['untyped', 'status', 'circumstance', 'item', 'ability', 'proficiency'])
const VALID_AURA_AFFECTS = new Set(['enemies', 'allies', 'all'])
const VALID_AURA_EVENTS = new Set(['enter', 'turn-start', 'turn-end'])
const VALID_DURATION_UNITS = new Set(['unlimited', 'encounter', 'rounds', 'minutes', 'hours', 'days'])
const SAVE_LABELS_RU = { fortitude: 'Стойкости', reflex: 'Реакции', will: 'Воли' }

function isConditionCompendiumUuid(uuid) {
  return typeof uuid === 'string' && /^Compendium\.pf2e\.conditionitems\.Item\./i.test(uuid.trim())
}

/**
 * Sanitizes Foundry PF2e 6.12.4 Rule Elements so malformed fields from LLM/manual JSON
 * never cause Foundry validation errors on import.
 */
export function sanitizeRuleElements(rawRules) {
  if (!Array.isArray(rawRules)) return []
  const out = []
  for (const raw of rawRules) {
    if (!raw || typeof raw !== 'object' || typeof raw.key !== 'string' || !raw.key.trim()) continue
    const r = structuredClone(raw)
    r.key = r.key.trim()

    if (r.key === 'FlatModifier') {
      const hasSel = typeof r.selector === 'string' ? r.selector.trim().length > 0 : Array.isArray(r.selector) && r.selector.length > 0
      if (!hasSel) continue
      if (r.type && !VALID_MODIFIER_TYPES.has(r.type)) r.type = 'status'
      if (r.type !== 'ability' && r.value === undefined) continue
    } else if (r.key === 'DamageDice') {
      const hasSel = typeof r.selector === 'string' ? r.selector.trim().length > 0 : Array.isArray(r.selector) && r.selector.length > 0
      if (!hasSel) r.selector = 'strike-damage'
    } else if (r.key === 'Note') {
      const hasSel = typeof r.selector === 'string' ? r.selector.trim().length > 0 : Array.isArray(r.selector) && r.selector.length > 0
      if (!hasSel) r.selector = 'all'
      if (typeof r.text !== 'string' || !r.text.trim()) continue
    } else if (r.key === 'GrantItem') {
      if (typeof r.uuid !== 'string' || !r.uuid.trim()) continue
      // PF2e 6.12.4 validateJoint rejects reevaluateOnUpdate=true with an empty predicate
      if (r.reevaluateOnUpdate && (!Array.isArray(r.predicate) || !r.predicate.length)) {
        delete r.reevaluateOnUpdate
      }
    } else if (r.key === 'FastHealing') {
      if (r.value === undefined) continue
      if (r.type === 'regeneration') {
        delete r.details
      } else {
        delete r.deactivatedBy
      }
    }
    out.push(r)
  }
  return out
}

/**
 * Builds a complete, schema-valid Foundry PF2e 6.12.4 `Item` of type `effect`
 * for either an Aura effect or a standalone draggable ability effect (stance/buff/debuff/poison).
 */
export function buildFoundryEffectItemData(
  spec,
  { npc, ab, effectKey, effectKind = 'aura', iconPath = '' } = {},
) {
  const unit = VALID_DURATION_UNITS.has(spec?.durationUnit) ? spec.durationUnit : 'unlimited'
  const isUnlimited = unit === 'unlimited' || unit === 'encounter'
  const durValue = isUnlimited ? -1 : Math.max(1, Math.round(Number(spec?.durationValue) || 1))
  const traits = Array.isArray(spec?.traits)
    ? [...new Set(spec.traits.map((t) => String(t).trim().toLowerCase()).filter((t) => t && t !== 'aura'))]
    : (Array.isArray(ab?.traits) ? [...new Set(ab.traits.map((t) => String(t).trim().toLowerCase()).filter((t) => t && t !== 'aura'))] : [])

  const name = String(spec?.name || `Эффект: ${ab?.name || 'Способность'}`).trim()
  const descHtml = plainTextToFoundryHtml(spec?.description || '')
  const rules = sanitizeRuleElements(spec?.rules)

  return {
    name,
    type: 'effect',
    img: iconPath || 'systems/pf2e/icons/default-icons/effect.svg',
    system: {
      badge: null,
      context: null,
      description: { value: descHtml, gm: '' },
      duration: {
        expiry: isUnlimited ? null : 'turn-start',
        sustained: false,
        unit,
        value: durValue,
      },
      level: { value: Math.max(-1, Math.min(25, Math.round(Number(npc?.level) || 0))) },
      publication: { license: 'ORC', remaster: true, title: 'Dezremon Wiki' },
      rules,
      slug: slugifyAscii(spec?.slug || spec?.nameEn || `effect-${ab?.slug || ab?.nameEn || ab?.name || 'npc'}`),
      start: { initiative: null, value: 0 },
      tokenIcon: { show: spec?.tokenIcon !== false },
      traits: { value: traits },
      unidentified: false,
      _migration: { version: PF2E_MIGRATION_VERSION, previous: null },
    },
    effects: [],
    flags: {
      [MODULE_ID]: {
        npcId: npc?.id || null,
        entityId: npc?.entityId || null,
        worldId: npc?.worldId || null,
        abilityKey: ab?.slug || ab?.id || slugifyAscii(ab?.name || ''),
        effectKey: effectKey || slugifyAscii(name),
        effectKind,
      },
    },
    _stats: {
      systemId: 'pf2e',
      systemVersion: PF2E_SYSTEM_VERSION,
      compendiumSource: null,
    },
  }
}

/** Synthesizes valid Foundry PF2e 6.12.4 Rule Elements for an ability (Aura + linked effects + sanitized custom rules). */
export function buildAbilityRuleElements(ab, { resolvedAuraEffects = null } = {}) {
  const rules = sanitizeRuleElements(ab.rules)

  const existingIdx = rules.findIndex((r) => r.key === 'Aura')
  const existingAura = existingIdx >= 0 ? rules[existingIdx] : null
  const radiusRaw = ab.aura && Number(ab.aura.radius) > 0
    ? Number(ab.aura.radius)
    : (existingAura && Number(existingAura.radius) > 0 ? Number(existingAura.radius) : 0)

  if (radiusRaw > 0) {
    const radius = Math.max(5, Math.round(radiusRaw / 5) * 5)
    const auraTraits = Array.isArray(ab.aura?.traits) && ab.aura.traits.length
      ? ab.aura.traits.map((t) => String(t).trim().toLowerCase()).filter((t) => t && t !== 'aura')
      : (Array.isArray(existingAura?.traits) && existingAura.traits.length
          ? existingAura.traits.map((t) => String(t).trim().toLowerCase()).filter((t) => t && t !== 'aura')
          : (Array.isArray(ab.traits) ? ab.traits.map((t) => String(t).trim().toLowerCase()).filter((t) => t && t !== 'aura') : []))

    const auraRule = {
      ...(existingAura || {}),
      key: 'Aura',
      radius,
      slug: existingAura?.slug || ab.slug || slugifyAscii(ab.nameEn || ab.name),
      traits: [...new Set(auraTraits)],
    }

    if (Array.isArray(resolvedAuraEffects) && resolvedAuraEffects.length) {
      auraRule.effects = resolvedAuraEffects
    } else if (Array.isArray(auraRule.effects)) {
      // Never emit conditionitems UUIDs directly inside Aura.effects — PF2e 6.12.4 rejects them!
      auraRule.effects = auraRule.effects.filter((e) => e && typeof e.uuid === 'string' && !isConditionCompendiumUuid(e.uuid))
    }

    if (typeof ab.aura?.color === 'string' && /^#[0-9a-f]{6}$/i.test(ab.aura.color.trim())) {
      const hex = ab.aura.color.trim()
      auraRule.appearance = {
        border: { color: hex, alpha: 0.75 },
        highlight: { color: hex, alpha: 0.2 },
      }
    }

    if (existingIdx >= 0) rules[existingIdx] = auraRule
    else rules.unshift(auraRule)
  }

  return rules
}

function buildAbilityDescriptionHtml(ab, { linkedEffects = [] } = {}) {
  let text = String(ab.description || '').trim()
  if (ab.aura && Number(ab.aura.radius) > 0) {
    const hasDist = /фт|фут|feet|ft/i.test(text)
    const hasCheck = /@Check\[/i.test(text)
    const prefixParts = []
    if (!hasDist) prefixParts.push(`${Math.round(Number(ab.aura.radius))} футов`)
    if (!hasCheck && ab.aura.save && Number(ab.aura.dc) > 0) {
      const traitPart = (ab.aura.traits || ab.traits || []).filter((t) => t && t !== 'aura').join(',')
      prefixParts.push(`@Check[${ab.aura.save}|dc:${Math.round(Number(ab.aura.dc))}${traitPart ? `|traits:${traitPart}` : ''}]`)
    }
    if (prefixParts.length) {
      text = `${prefixParts.join(', ')}\n\n${text}`.trim()
    }
  }
  let html = plainTextToFoundryHtml(text)
  for (const le of linkedEffects) {
    if (!le?.uuid || html.includes(le.uuid)) continue
    const label = escapeHtml(le.name || 'Эффект')
    html += `\n<p><strong>Эффект:</strong> @UUID[${le.uuid}]{${label}}</p>`
  }
  return html
}

function buildCustomActionItem(ab, sort, { resolvedAuraEffects = null, linkedEffects = [] } = {}) {
  const traits = Array.isArray(ab.traits) ? [...new Set(ab.traits.map((t) => String(t).trim().toLowerCase()).filter(Boolean))] : []
  if (ab.aura && !traits.includes('aura')) traits.push('aura')
  const actionType = ['passive', 'reaction', 'free', 'action'].includes(ab.actionType) ? ab.actionType : 'passive'
  const actions = actionType === 'action' ? ([1, 2, 3].includes(Number(ab.actions)) ? Number(ab.actions) : 1) : null

  return {
    _id: makeFoundryId(`ab-${ab.id || ab.name}-${sort}`),
    name: String(ab.name || 'Способность').trim(),
    type: 'action',
    img: iconForAbility(ab),
    sort,
    system: {
      actionType: { value: actionType },
      actions: { value: actions },
      category: ['interaction', 'defensive', 'offensive'].includes(ab.category) ? ab.category : 'offensive',
      description: { value: buildAbilityDescriptionHtml(ab, { linkedEffects }), gm: '' },
      publication: { license: 'ORC', remaster: true, title: 'Dezremon Wiki' },
      rules: buildAbilityRuleElements(ab, { resolvedAuraEffects }),
      slug: ab.slug || null,
      traits: { rarity: 'common', value: traits },
      _migration: { version: PF2E_MIGRATION_VERSION, previous: null },
    },
    effects: [],
    _stats: {
      systemId: 'pf2e',
      systemVersion: PF2E_SYSTEM_VERSION,
      compendiumSource: ab.compendiumUuid || null,
    },
  }
}

/** Merges extra custom rules onto a resolved compendium item without duplicating Aura/Sneak Attack DamageDice/FlatModifier. */
function mergeRuleElements(baseRules, extraRules, ab) {
  const merged = Array.isArray(baseRules) ? structuredClone(baseRules) : []

  // Auto-patch official glossary Sneak Attack's placeholder `0d6` from description when no custom DamageDice was supplied
  const hasCustomDamageDice = extraRules.some((r) => r?.key === 'DamageDice')
  if (!hasCustomDamageDice && (ab?.slug === 'sneak-attack' || /sneak.?attack/i.test(ab?.nameEn || ''))) {
    const m = String(ab?.description || '').match(/(\d+)\s*[dк](\d+)/i)
    if (m) {
      const diceNumber = Math.max(1, Number(m[1]))
      const dieSize = `d${Number(m[2])}`
      const dd = merged.find((r) => r?.key === 'DamageDice' && r?.category === 'precision')
      if (dd) {
        dd.diceNumber = diceNumber
        dd.dieSize = dieSize
      }
    }
  }

  for (const r of extraRules) {
    if (r.key === 'Aura') {
      const idx = merged.findIndex((x) => x?.key === 'Aura')
      if (idx >= 0) merged[idx] = { ...merged[idx], ...r }
      else merged.unshift(r)
    } else if (r.key === 'DamageDice') {
      const idx = merged.findIndex(
        (x) => x?.key === 'DamageDice'
          && ((r.slug && x.slug === r.slug) || (r.category && x.category === r.category)),
      )
      if (idx >= 0) merged[idx] = { ...merged[idx], ...r }
      else merged.push(r)
    } else if (r.key === 'FlatModifier' && r.slug) {
      const idx = merged.findIndex((x) => x?.key === 'FlatModifier' && x.slug === r.slug)
      if (idx >= 0) merged[idx] = { ...merged[idx], ...r }
      else merged.push(r)
    } else {
      merged.push(r)
    }
  }
  return merged
}

function buildStrikeItem(st, sort) {
  const damageRolls = {}
  const rolls = Array.isArray(st.damageRolls) && st.damageRolls.length
    ? st.damageRolls
    : [{ damage: '1d4', damageType: 'bludgeoning', category: '' }]
  rolls.forEach((dr, i) => {
    const key = makeFoundryId(`${st.id || st.name}-dmg-${i}`)
    damageRolls[key] = {
      damage: String(dr.damage || '1d4').trim(),
      damageType: String(dr.damageType || 'bludgeoning').trim().toLowerCase(),
      ...(dr.category === 'persistent' || dr.category === 'splash' ? { category: dr.category } : {}),
    }
  })

  return {
    _id: makeFoundryId(`st-${st.id || st.name}-${sort}`),
    name: String(st.name || 'Удар').trim(),
    type: 'melee',
    img: 'systems/pf2e/icons/default-icons/melee.svg',
    sort,
    system: {
      attack: { value: '' },
      attackEffects: {
        custom: '',
        value: Array.isArray(st.attackEffects) ? st.attackEffects.map((e) => String(e).trim()).filter(Boolean) : [],
      },
      bonus: { value: Number.isFinite(Number(st.bonus)) ? Math.round(Number(st.bonus)) : 0 },
      damageRolls,
      description: { value: plainTextToFoundryHtml(st.description || ''), gm: '' },
      publication: { license: 'ORC', remaster: true, title: '' },
      rules: [],
      slug: null,
      traits: {
        rarity: 'common',
        value: Array.isArray(st.traits) ? st.traits.map((t) => String(t).trim().toLowerCase()).filter(Boolean) : [],
      },
      weaponType: { value: st.type === 'ranged' ? 'ranged' : 'melee' },
      _migration: { version: PF2E_MIGRATION_VERSION, previous: null },
    },
    effects: [],
    _stats: {
      systemId: 'pf2e',
      systemVersion: PF2E_SYSTEM_VERSION,
      compendiumSource: null,
    },
  }
}

function buildLoreItem(lore, sort) {
  return {
    _id: makeFoundryId(`lore-${lore.id || lore.name}-${sort}`),
    name: String(lore.name || 'Знание').trim(),
    type: 'lore',
    img: 'systems/pf2e/icons/default-icons/lore.svg',
    sort,
    system: {
      description: { value: '', gm: '' },
      mod: { value: Number.isFinite(Number(lore.mod)) ? Math.round(Number(lore.mod)) : 0 },
      proficient: { value: 0 },
      publication: { license: 'ORC', remaster: true, title: '' },
      rules: [],
      slug: null,
      traits: {},
      _migration: { version: PF2E_MIGRATION_VERSION, previous: null },
    },
    effects: [],
    _stats: { systemId: 'pf2e', systemVersion: PF2E_SYSTEM_VERSION, compendiumSource: null },
  }
}

function buildFallbackEquipItem(eq, sort) {
  const itemType = ['weapon', 'armor', 'shield', 'equipment', 'consumable', 'treasure'].includes(eq.itemType)
    ? eq.itemType
    : 'equipment'
  const equipped = itemType === 'armor'
    ? { carryType: 'worn', inSlot: true }
    : itemType === 'shield' || itemType === 'weapon'
      ? { carryType: 'held', handsHeld: 1 }
      : { carryType: 'worn' }
  return {
    _id: makeFoundryId(`eq-${eq.id || eq.name}-${sort}`),
    name: String(eq.name || 'Снаряжение').trim(),
    type: itemType,
    img: defaultIconForEquip(itemType),
    sort,
    system: {
      description: { value: plainTextToFoundryHtml(eq.notes || ''), gm: '' },
      quantity: Math.max(1, Math.round(Number(eq.quantity) || 1)),
      equipped,
      publication: { license: 'ORC', remaster: true, title: 'Dezremon Wiki' },
      rules: [],
      slug: null,
      traits: { rarity: 'common', value: [] },
      _migration: { version: PF2E_MIGRATION_VERSION, previous: null },
    },
    effects: [],
    _stats: {
      systemId: 'pf2e',
      systemVersion: PF2E_SYSTEM_VERSION,
      compendiumSource: eq.compendiumUuid || null,
    },
  }
}

function buildFallbackSpellItem(sp, entryId, sort) {
  const isCantrip = Number(sp.rank) === 0
  const rank = isCantrip ? 1 : Math.max(1, Math.min(10, Math.round(Number(sp.rank) || 1)))
  return {
    _id: makeFoundryId(`${entryId}-${sp.id || sp.name}-${sort}`),
    name: String(sp.name || 'Заклинание').trim(),
    type: 'spell',
    img: 'systems/pf2e/icons/default-icons/spell.svg',
    sort,
    system: {
      description: { value: plainTextToFoundryHtml(sp.notes || ''), gm: '' },
      level: { value: rank },
      location: {
        value: entryId,
        ...(isCantrip ? {} : { heightenedLevel: rank }),
        ...(Number(sp.uses) > 0 ? { uses: { value: Math.round(Number(sp.uses)), max: Math.round(Number(sp.uses)) } } : {}),
      },
      traits: { rarity: 'common', value: isCantrip ? ['cantrip'] : [] },
      rules: [],
      slug: null,
      publication: { license: 'ORC', remaster: true, title: '' },
      _migration: { version: PF2E_MIGRATION_VERSION, previous: null },
    },
    effects: [],
    _stats: {
      systemId: 'pf2e',
      systemVersion: PF2E_SYSTEM_VERSION,
      compendiumSource: sp.compendiumUuid || null,
    },
  }
}

/**
 * Pure async compiler: converts a Dezremon Wiki `Pf2eNpc` into a complete Foundry VTT `pf2e 6.12.4` Actor payload.
 * When `resolveCompendiumItem(uuid, fallbackKind, nameEn)` is provided (live Foundry), it resolves official &
 * custom compendium documents natively so ALL Rule Elements, Babele Russian translations, and icons stay intact!
 */
export async function compilePf2eNpcToFoundryActor(
  npc,
  {
    portraitPath = '',
    tokenPath = '',
    wikiPublicHtml = '',
    wikiPrivateHtml = '',
    resolveCompendiumItem = null,
    ensureWorldEffectItem = null,
  } = {},
) {
  const size = ['tiny', 'sm', 'med', 'lg', 'huge', 'grg'].includes(npc.size) ? npc.size : 'med'
  const tokenDim = SIZE_TOKEN_DIM[size] || 1
  const img = portraitPath || 'systems/pf2e/icons/default-icons/npc.svg'
  const tokSrc = tokenPath || portraitPath || img

  // Skills map
  const skills = {}
  for (const [slug, entry] of Object.entries(npc.skills || {})) {
    const base = typeof entry === 'number' ? entry : Number(entry?.base)
    if (!Number.isFinite(base)) continue
    skills[slug] = { base: Math.round(base) }
  }

  // Combine NPC notes + linked Wiki notes strictly preserving public vs GM separation
  const pubHtmlParts = []
  if (npc.publicNotes?.trim()) pubHtmlParts.push(plainTextToFoundryHtml(npc.publicNotes))
  if (wikiPublicHtml?.trim() && !pubHtmlParts.length) pubHtmlParts.push(wikiPublicHtml.trim())

  const privHtmlParts = []
  if (npc.privateNotes?.trim()) privHtmlParts.push(plainTextToFoundryHtml(npc.privateNotes))
  if (wikiPrivateHtml?.trim()) {
    const normNpc = String(npc.privateNotes || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
    const normWiki = String(wikiPrivateHtml || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
    if (!normNpc || (normWiki && !normNpc.includes(normWiki))) {
      privHtmlParts.push(wikiPrivateHtml.trim())
    }
  }

  const items = []
  let sortCounter = 100000
  const nextSort = () => { sortCounter += 100000; return sortCounter }

  const stats = {
    resolvedAbilities: 0,
    customAbilities: 0,
    resolvedSpells: 0,
    resolvedEquipment: 0,
    auras: 0,
    worldEffects: 0,
  }

  // 1. Strikes (melee & ranged)
  for (const st of npc.strikes || []) {
    items.push(buildStrikeItem(st, nextSort()))
  }

  // 2. Lore skills
  for (const lore of npc.lores || []) {
    items.push(buildLoreItem(lore, nextSort()))
  }

  // 3. Abilities, Auras & Automated World Effects
  const effectIconPath = tokenPath || portraitPath || 'systems/pf2e/icons/default-icons/effect.svg'
  for (let abIdx = 0; abIdx < (npc.abilities || []).length; abIdx++) {
    const ab = npc.abilities[abIdx]
    const sort = nextSort()
    const rawAuraRule = Array.isArray(ab.rules) ? ab.rules.find((r) => r?.key === 'Aura') : null
    const hasAura = Boolean((ab.aura && Number(ab.aura.radius) > 0) || (rawAuraRule && Number(rawAuraRule.radius) > 0))
    if (hasAura) stats.auras++

    const linkedEffects = []
    let resolvedAuraEffects = null

    // 3a. Resolve or synthesize a real PF2e `effect` Item for EVERY Aura so Foundry's Aura tab is never empty!
    if (hasAura) {
      const auraSpec = ab.aura || {}
      const affects = VALID_AURA_AFFECTS.has(auraSpec.affects)
        ? auraSpec.affects
        : (VALID_AURA_AFFECTS.has(rawAuraRule?.effects?.[0]?.affects) ? rawAuraRule.effects[0].affects : 'enemies')
      const rawEvents = Array.isArray(auraSpec.events) && auraSpec.events.length
        ? auraSpec.events
        : (Array.isArray(rawAuraRule?.effects?.[0]?.events) ? rawAuraRule.effects[0].events : ['enter'])
      const events = rawEvents.filter((ev) => VALID_AURA_EVENTS.has(ev))
      if (!events.length) events.push('enter')
      const includesSelf = typeof auraSpec.includesSelf === 'boolean'
        ? auraSpec.includesSelf
        : (typeof rawAuraRule?.effects?.[0]?.includesSelf === 'boolean' ? rawAuraRule.effects[0].includesSelf : affects === 'allies')
      const removeOnExit = typeof auraSpec.removeOnExit === 'boolean'
        ? auraSpec.removeOnExit
        : (typeof rawAuraRule?.effects?.[0]?.removeOnExit === 'boolean' ? rawAuraRule.effects[0].removeOnExit : true)

      const candidateUuids = []
      if (typeof auraSpec.effectUuid === 'string' && auraSpec.effectUuid.trim()) {
        candidateUuids.push(auraSpec.effectUuid.trim())
      }
      if (Array.isArray(rawAuraRule?.effects)) {
        for (const ef of rawAuraRule.effects) {
          if (typeof ef?.uuid === 'string' && ef.uuid.trim() && !candidateUuids.includes(ef.uuid.trim())) {
            candidateUuids.push(ef.uuid.trim())
          }
        }
      }

      const validCompendiumAuraEffects = []
      const convertedConditionRules = []

      for (const candUuid of candidateUuids) {
        if (isConditionCompendiumUuid(candUuid)) {
          // PF2e 6.12.4 rejects conditionitems inside Aura.effects — auto-wrap into GrantItem inside a real effect Item!
          convertedConditionRules.push({ key: 'GrantItem', uuid: candUuid, inMemoryOnly: true })
          continue
        }
        if (typeof resolveCompendiumItem === 'function') {
          const doc = await resolveCompendiumItem(candUuid, 'effect', '').catch(() => null)
          if (doc && (doc.type === 'effect' || doc.type === 'affliction')) {
            validCompendiumAuraEffects.push({
              uuid: candUuid,
              affects,
              events,
              includesSelf,
              removeOnExit,
            })
            linkedEffects.push({ uuid: candUuid, name: doc.name || auraSpec.effectName || `Эффект: ${ab.name}` })
          }
        } else if (/^Compendium\.pf2e\.[\w-]+effects\.Item\./i.test(candUuid)) {
          // Pure JSON export (outside live Foundry): trust verified compendium effect UUIDs
          validCompendiumAuraEffects.push({
            uuid: candUuid,
            affects,
            events,
            includesSelf,
            removeOnExit,
          })
        }
      }

      const customRules = [
        ...sanitizeRuleElements(auraSpec.effectRules),
        ...convertedConditionRules,
      ]

      // If no compendium effect was resolved (or the NPC has custom aura effectRules), synthesize a real World `effect` Item!
      const needWorldAuraEffect = !validCompendiumAuraEffects.length || customRules.length > 0
      if (needWorldAuraEffect && typeof ensureWorldEffectItem === 'function') {
        const effName = String(auraSpec.effectName || `Эффект: ${ab.name || 'Аура'}`).trim()
        const auraTraits = (auraSpec.traits || ab.traits || []).filter((t) => t && t !== 'aura')
        let effDesc = String(auraSpec.effectDescription || ab.description || '').trim()
        if (auraSpec.save && Number(auraSpec.dc) > 0 && !/@Check\[/i.test(effDesc)) {
          const traitPart = auraTraits.join(',')
          effDesc = `Спасбросок @Check[${auraSpec.save}|dc:${Math.round(Number(auraSpec.dc))}${traitPart ? `|traits:${traitPart}` : ''}] (${SAVE_LABELS_RU[auraSpec.save] || auraSpec.save}).\n\n${effDesc}`.trim()
        }

        // Guarantee the effect ALWAYS does something visible/actionable in Foundry even for pure save-based auras
        const finalEffRules = [...customRules]
        if (!finalEffRules.length) {
          const saveInline = auraSpec.save && Number(auraSpec.dc) > 0
            ? `@Check[${auraSpec.save}|dc:${Math.round(Number(auraSpec.dc))}${auraTraits.length ? `|traits:${auraTraits.join(',')}` : ''}]`
            : ''
          const noteText = saveInline
            ? `<p>Вы находитесь в ауре <strong>${escapeHtml(ab.name || 'Аура')}</strong> (${Math.round(Number(auraSpec.radius || rawAuraRule?.radius || 10))} фт): пройдите спасбросок ${saveInline}.</p>`
            : `<p>Вы находитесь под воздействием ауры <strong>${escapeHtml(ab.name || 'Аура')}</strong>.</p>`
          finalEffRules.push({
            key: 'Note',
            selector: ['all'],
            title: effName,
            text: noteText,
          })
        }

        const effectKey = `aura-${ab.slug || ab.id || abIdx}`
        const effItemData = buildFoundryEffectItemData(
          {
            name: effName,
            slug: `effect-${ab.slug || slugifyAscii(ab.nameEn || ab.name)}`,
            description: effDesc,
            durationUnit: 'unlimited',
            traits: auraTraits,
            tokenIcon: true,
            rules: finalEffRules,
          },
          { npc, ab, effectKey, effectKind: 'aura', iconPath: effectIconPath },
        )
        const worldUuid = await ensureWorldEffectItem(effItemData, effectKey).catch(() => null)
        if (worldUuid) {
          stats.worldEffects++
          validCompendiumAuraEffects.push({
            uuid: worldUuid,
            affects,
            events,
            includesSelf,
            removeOnExit,
          })
          linkedEffects.push({ uuid: worldUuid, name: effName })
        }
      }

      if (validCompendiumAuraEffects.length) {
        resolvedAuraEffects = validCompendiumAuraEffects
      }
    }

    // 3b. Standalone draggable World `effect` Item for stances, buffs, debuffs, curses, marks & poisons
    if (ab.customEffect && typeof ab.customEffect === 'object' && typeof ensureWorldEffectItem === 'function') {
      const ce = ab.customEffect
      const effName = String(ce.name || `Эффект: ${ab.name || 'Способность'}`).trim()
      const effectKey = `ability-${ab.slug || ab.id || abIdx}`
      const effItemData = buildFoundryEffectItemData(
        {
          name: effName,
          slug: `effect-${ab.slug || slugifyAscii(ab.nameEn || ab.name)}`,
          description: ce.description || ab.description || '',
          durationValue: ce.durationValue,
          durationUnit: ce.durationUnit || 'rounds',
          traits: ce.traits || ab.traits || [],
          tokenIcon: ce.tokenIcon !== false,
          rules: ce.rules || [],
        },
        { npc, ab, effectKey, effectKind: 'ability', iconPath: effectIconPath },
      )
      const worldUuid = await ensureWorldEffectItem(effItemData, effectKey).catch(() => null)
      if (worldUuid) {
        stats.worldEffects++
        linkedEffects.push({ uuid: worldUuid, name: effName })
      }
    }

    let resolvedObj = null
    if (ab.compendiumUuid && typeof resolveCompendiumItem === 'function') {
      resolvedObj = await resolveCompendiumItem(ab.compendiumUuid, 'action', ab.nameEn || ab.name).catch(() => null)
    }
    if (resolvedObj) {
      stats.resolvedAbilities++
      const itemData = structuredClone(resolvedObj)
      itemData._id = makeFoundryId(`abr-${ab.id || ab.name}-${sort}`)
      itemData.sort = sort
      itemData._stats = { ...(itemData._stats || {}), compendiumSource: ab.compendiumUuid }
      itemData.system = itemData.system || {}
      // Overlay custom tweaks when customized OR when we synthesized linked aura/ability effects
      if (ab.customized || linkedEffects.length) {
        if (ab.customized && ab.name?.trim()) itemData.name = ab.name.trim()
        if (ab.customized && ab.description?.trim()) {
          itemData.system.description = { ...(itemData.system.description || {}), value: buildAbilityDescriptionHtml(ab, { linkedEffects }) }
        } else if (linkedEffects.length) {
          let curDesc = String(itemData.system.description?.value || '')
          for (const le of linkedEffects) {
            if (!le?.uuid || curDesc.includes(le.uuid)) continue
            curDesc += `\n<p><strong>Эффект:</strong> @UUID[${le.uuid}]{${escapeHtml(le.name || 'Эффект')}}</p>`
          }
          itemData.system.description = { ...(itemData.system.description || {}), value: curDesc }
        }
        if (ab.customized && ab.category) itemData.system.category = ab.category
        if (ab.customized && Array.isArray(ab.traits) && ab.traits.length) {
          itemData.system.traits = { ...(itemData.system.traits || { rarity: 'common' }), value: [...new Set(ab.traits)] }
        }
      }
      const extraRules = buildAbilityRuleElements(ab, { resolvedAuraEffects })
      itemData.system.rules = mergeRuleElements(itemData.system.rules, extraRules, ab)
      items.push(itemData)
    } else {
      stats.customAbilities++
      items.push(buildCustomActionItem(ab, sort, { resolvedAuraEffects, linkedEffects }))
    }
  }

  // 4. Spellcasting entries + embedded spells
  for (let scIdx = 0; scIdx < (npc.spellcasting || []).length; scIdx++) {
    const sc = npc.spellcasting[scIdx]
    const entryId = makeFoundryId(`sc-${npc.id || npc.name}-${sc.id || scIdx}`)
    const slots = {}
    for (let r = 0; r <= 11; r++) {
      const max = r >= 1 && r <= 10 ? Math.max(0, Math.round(Number(sc.slots?.[r]) || 0)) : 0
      slots[`slot${r}`] = { prepared: [], value: max, max }
    }

    const entrySpells = []
    for (const sp of sc.spells || []) {
      const sort = nextSort()
      const isCantrip = Number(sp.rank) === 0
      const rank = isCantrip ? 0 : Math.max(1, Math.min(10, Math.round(Number(sp.rank) || 1)))
      const spId = makeFoundryId(`sp-${entryId}-${sp.id || sp.name}-${sort}`)
      let resolvedSpell = null
      if (typeof resolveCompendiumItem === 'function' && (sp.compendiumUuid || sp.nameEn || sp.name)) {
        resolvedSpell = await resolveCompendiumItem(sp.compendiumUuid || null, 'spell', sp.nameEn || sp.name).catch(() => null)
      }
      let spellData
      if (resolvedSpell) {
        stats.resolvedSpells++
        spellData = structuredClone(resolvedSpell)
        spellData._id = spId
        spellData.sort = sort
        spellData.system = spellData.system || {}
        spellData.system.location = {
          value: entryId,
          ...(isCantrip ? {} : { heightenedLevel: rank }),
          ...(Number(sp.uses) > 0 ? { uses: { value: Math.round(Number(sp.uses)), max: Math.round(Number(sp.uses)) } } : {}),
        }
        if (sp.compendiumUuid) {
          spellData._stats = { ...(spellData._stats || {}), compendiumSource: sp.compendiumUuid }
        }
      } else {
        spellData = buildFallbackSpellItem(sp, entryId, sort)
        spellData._id = spId
      }
      entrySpells.push(spellData)

      // Wire prepared slots for prepared casters so spells show up ready immediately!
      if (sc.castingType === 'prepared') {
        const slotObj = slots[`slot${rank}`]
        if (slotObj) {
          const copies = Math.max(1, Number(sp.uses) || 1)
          for (let c = 0; c < copies; c++) {
            slotObj.prepared.push({ id: spId, expended: false })
          }
          if (slotObj.max < slotObj.prepared.length) {
            slotObj.max = slotObj.prepared.length
            slotObj.value = slotObj.max
          }
        }
      } else if (sc.castingType === 'spontaneous' && rank > 0) {
        const slotObj = slots[`slot${rank}`]
        if (slotObj && slotObj.max === 0) {
          slotObj.max = Math.max(2, Number(sp.uses) || 2)
          slotObj.value = slotObj.max
        }
      }
    }

    const maxRank = entrySpells.reduce((m, s) => Math.max(m, Number(s.system?.location?.heightenedLevel || s.system?.level?.value || 1)), 1)
    items.push({
      _id: entryId,
      name: String(sc.name || 'Заклинания').trim(),
      type: 'spellcastingEntry',
      img: 'systems/pf2e/icons/default-icons/spellcastingEntry.svg',
      sort: nextSort(),
      system: {
        ability: { value: 'cha' },
        autoHeightenLevel: { value: maxRank },
        description: { value: '', gm: '' },
        prepared: { value: ['prepared', 'spontaneous', 'innate', 'focus', 'ritual'].includes(sc.castingType) ? sc.castingType : 'innate' },
        proficiency: { value: 1 },
        publication: { license: 'ORC', remaster: true, title: '' },
        rules: [],
        showSlotlessLevels: { value: true },
        slots,
        slug: null,
        spelldc: {
          dc: Number.isFinite(Number(sc.dc)) ? Math.round(Number(sc.dc)) : 17,
          value: Number.isFinite(Number(sc.attack)) ? Math.round(Number(sc.attack)) : 9,
        },
        tradition: { value: ['arcane', 'divine', 'occult', 'primal'].includes(sc.tradition) ? sc.tradition : 'arcane' },
        traits: {},
        _migration: { version: PF2E_MIGRATION_VERSION, previous: null },
      },
      effects: [],
      _stats: { systemId: 'pf2e', systemVersion: PF2E_SYSTEM_VERSION, compendiumSource: null },
    })
    for (const spItem of entrySpells) items.push(spItem)
  }

  // 5. Equipment (auto-equip armor & shield so Shield Block / AC works out of the box)
  for (const eq of npc.equipment || []) {
    const sort = nextSort()
    let resolvedEq = null
    if (typeof resolveCompendiumItem === 'function' && (eq.compendiumUuid || eq.nameEn || eq.name)) {
      resolvedEq = await resolveCompendiumItem(eq.compendiumUuid || null, 'equipment', eq.nameEn || eq.name).catch(() => null)
    }
    if (resolvedEq) {
      stats.resolvedEquipment++
      const itemData = structuredClone(resolvedEq)
      itemData._id = makeFoundryId(`eqr-${eq.id || eq.name}-${sort}`)
      itemData.sort = sort
      itemData.system = itemData.system || {}
      itemData.system.quantity = Math.max(1, Math.round(Number(eq.quantity) || 1))
      if (itemData.type === 'armor') {
        itemData.system.equipped = { ...(itemData.system.equipped || {}), carryType: 'worn', inSlot: true }
      } else if (itemData.type === 'shield' || itemData.type === 'weapon') {
        itemData.system.equipped = { ...(itemData.system.equipped || {}), carryType: 'held', handsHeld: 1 }
      }
      if (eq.compendiumUuid) {
        itemData._stats = { ...(itemData._stats || {}), compendiumSource: eq.compendiumUuid }
      }
      items.push(itemData)
    } else {
      items.push(buildFallbackEquipItem(eq, sort))
    }
  }

  // Build focus points resource if any focus spellcasting entry exists
  const focusMax = (npc.spellcasting || []).reduce((m, s) => Math.max(m, Number(s.focusPoints) || 0), 0)
  const resources = focusMax > 0 ? { focus: { value: focusMax, max: focusMax } } : {}

  const ringEnabled = Boolean(npc.tokenConfig?.ringEnabled)
  const actorData = {
    name: String(npc.name || 'Новый NPC').trim(),
    type: 'npc',
    img,
    prototypeToken: {
      name: String(npc.name || 'Новый NPC').trim(),
      displayName: 20, // HOVER
      actorLink: false,
      disposition: [-1, 0, 1].includes(Number(npc.tokenConfig?.disposition)) ? Number(npc.tokenConfig.disposition) : -1,
      width: tokenDim,
      height: tokenDim,
      texture: {
        src: tokSrc,
        scaleX: Number(npc.tokenConfig?.scale) || 1,
        scaleY: Number(npc.tokenConfig?.scale) || 1,
      },
      sight: { enabled: true },
      ...(ringEnabled
        ? {
            ring: {
              enabled: true,
              colors: { ring: npc.tokenConfig?.ringColor || '#c9a227', background: null },
              subject: { scale: 1, texture: null },
            },
          }
        : {}),
    },
    system: {
      abilities: {
        str: { mod: Math.round(Number(npc.attributes?.str) || 0) },
        dex: { mod: Math.round(Number(npc.attributes?.dex) || 0) },
        con: { mod: Math.round(Number(npc.attributes?.con) || 0) },
        int: { mod: Math.round(Number(npc.attributes?.int) || 0) },
        wis: { mod: Math.round(Number(npc.attributes?.wis) || 0) },
        cha: { mod: Math.round(Number(npc.attributes?.cha) || 0) },
      },
      attributes: {
        ac: {
          value: Math.round(Number(npc.ac?.value) || 10),
          details: String(npc.ac?.details || ''),
        },
        allSaves: { value: String(npc.saves?.allSaves || '') },
        hp: {
          value: Math.max(1, Math.round(Number(npc.hp?.max) || 10)),
          max: Math.max(1, Math.round(Number(npc.hp?.max) || 10)),
          temp: 0,
          details: String(npc.hp?.details || ''),
        },
        immunities: (npc.immunities || []).filter((x) => x?.type).map((x) => ({
          type: String(x.type),
          exceptions: Array.isArray(x.exceptions) ? x.exceptions : [],
        })),
        resistances: (npc.resistances || []).filter((x) => x?.type).map((x) => ({
          type: String(x.type),
          value: Math.max(1, Math.round(Number(x.value) || 1)),
          exceptions: Array.isArray(x.exceptions) ? x.exceptions : [],
          doubleVs: Array.isArray(x.doubleVs) ? x.doubleVs : [],
        })),
        weaknesses: (npc.weaknesses || []).filter((x) => x?.type).map((x) => ({
          type: String(x.type),
          value: Math.max(1, Math.round(Number(x.value) || 1)),
          exceptions: Array.isArray(x.exceptions) ? x.exceptions : [],
        })),
        speed: {
          value: Math.max(0, Math.round(Number(npc.speed?.value) || 25)),
          details: String(npc.speed?.details || ''),
          otherSpeeds: (npc.speed?.other || []).filter((s) => s?.type).map((s) => ({
            type: String(s.type),
            value: Math.max(5, Math.round(Number(s.value) || 20)),
          })),
        },
      },
      details: {
        blurb: String(npc.blurb || ''),
        languages: {
          value: Array.isArray(npc.languages?.values) ? [...npc.languages.values] : ['common'],
          details: String(npc.languages?.details || ''),
        },
        level: { value: Math.max(-1, Math.min(25, Math.round(Number(npc.level) || 0))) },
        publicNotes: pubHtmlParts.join('\n'),
        privateNotes: privHtmlParts.join('\n'),
        publication: { license: 'ORC', remaster: true, title: 'Dezremon Wiki' },
      },
      initiative: { statistic: 'perception' },
      perception: {
        mod: Math.round(Number(npc.perception?.mod) || 0),
        details: String(npc.perception?.details || ''),
        senses: (npc.perception?.senses || []).filter((s) => s?.type).map((s) => ({
          type: String(s.type),
          ...(s.acuity ? { acuity: String(s.acuity) } : {}),
          ...(Number(s.range) > 0 ? { range: Math.round(Number(s.range)) } : {}),
        })),
        vision: true,
      },
      resources,
      saves: {
        fortitude: {
          value: Math.round(Number(npc.saves?.fortitude?.value) || 0),
          saveDetail: String(npc.saves?.fortitude?.details || ''),
        },
        reflex: {
          value: Math.round(Number(npc.saves?.reflex?.value) || 0),
          saveDetail: String(npc.saves?.reflex?.details || ''),
        },
        will: {
          value: Math.round(Number(npc.saves?.will?.value) || 0),
          saveDetail: String(npc.saves?.will?.details || ''),
        },
      },
      skills,
      traits: {
        rarity: ['common', 'uncommon', 'rare', 'unique'].includes(npc.rarity) ? npc.rarity : 'common',
        size: { value: size },
        value: Array.isArray(npc.traits) ? [...new Set(npc.traits)] : [],
      },
      _migration: { version: PF2E_MIGRATION_VERSION, previous: null },
    },
    items,
    effects: [],
    flags: {
      [MODULE_ID]: {
        npcId: npc.id || null,
        entityId: npc.entityId || null,
        worldId: npc.worldId || null,
        updatedAt: npc.updatedAt || Date.now(),
        importedAt: Date.now(),
      },
    },
    _stats: {
      systemId: 'pf2e',
      systemVersion: PF2E_SYSTEM_VERSION,
    },
  }

  return { actorData, stats }
}

// =====================================================================================
// Live Foundry VTT Importer & Custom Compendium Snapshot Exporter (GM-only!)
// =====================================================================================

async function liveResolveCompendiumItem(uuid, fallbackKind, nameQuery) {
  // 1. Direct exact UUID lookup inside the user's live Foundry (works for official PF2e + any installed module pack!)
  if (uuid && typeof fromUuid === 'function') {
    try {
      const doc = await fromUuid(uuid)
      if (doc && typeof doc.toObject === 'function') return doc.toObject()
    } catch { /* fallback below */ }
  }
  // 2. Fallback lookup by English/Russian name inside primary PF2e packs
  if (!nameQuery || typeof game === 'undefined' || !game?.packs) return null
  const packMap = {
    action: ['pf2e.bestiary-ability-glossary-srd', 'pf2e.actionspf2e', 'pf2e.bestiary-family-ability-glossary'],
    effect: ['pf2e.bestiary-effects', 'pf2e.other-effects', 'pf2e.spell-effects', 'pf2e.feat-effects'],
    spell: ['pf2e.spells-srd'],
    equipment: ['pf2e.equipment-srd'],
  }
  const needle = String(nameQuery).trim().toLowerCase()
  for (const packId of packMap[fallbackKind] || []) {
    const pack = game.packs.get(packId)
    if (!pack) continue
    try {
      const idx = await pack.getIndex()
      const hit = idx.find((e) => String(e.name || '').toLowerCase() === needle)
      if (hit) {
        const doc = await pack.getDocument(hit._id)
        if (doc && typeof doc.toObject === 'function') return doc.toObject()
      }
    } catch { /* ignore */ }
  }
  return null
}

async function ensureActorFolder(folderName) {
  const existing = game.folders.find((f) => f.type === 'Actor' && f.name === folderName && !f.folder)
  if (existing) return existing
  return Folder.create({ name: folderName, type: 'Actor', color: '#8b2e2e' })
}

async function ensureItemFolder(folderName) {
  const existing = game.folders.find((f) => f.type === 'Item' && f.name === folderName && !f.folder)
  if (existing) return existing
  return Folder.create({ name: folderName, type: 'Item', color: '#5b3a82' })
}

/**
 * Creates or updates a World `effect` Item in the `Эффекты NPC (Вики)` folder
 * so PF2e 6.12.4 Auras (`fromUuidSync("Item.<id>")`) and draggable ability effects work natively.
 */
async function liveEnsureWorldEffectItem(effectItemData, effectKey, npcId, activeKeys) {
  if (typeof game === 'undefined' || !game?.items || typeof Item === 'undefined') return null
  activeKeys.add(effectKey)
  const folder = await ensureItemFolder('Эффекты NPC (Вики)')
  const existing = npcId
    ? game.items.find(
        (it) => it.type === 'effect'
          && it.getFlag?.(MODULE_ID, 'npcId') === npcId
          && it.getFlag?.(MODULE_ID, 'effectKey') === effectKey,
      )
    : null
  if (existing) {
    await existing.update({
      ...effectItemData,
      folder: existing.folder?.id || folder.id,
    })
    return existing.uuid
  }
  const created = await Item.create({
    ...effectItemData,
    folder: folder.id,
  })
  return created?.uuid || null
}

export function findImportedFoundryActor(npcId, entityId = null) {
  if (typeof game === 'undefined' || !game?.actors) return null
  if (npcId) {
    const byNpc = game.actors.find((a) => a.getFlag?.(MODULE_ID, 'npcId') === npcId)
    if (byNpc) return byNpc
  }
  if (entityId) {
    const byEnt = game.actors.find((a) => a.type === 'npc' && a.getFlag?.(MODULE_ID, 'entityId') === entityId)
    if (byEnt) return byEnt
  }
  return null
}

/**
 * Imports or updates a synced Dezremon Wiki PF2e NPC as a fully automated Foundry `pf2e` Actor.
 * Strictly GM-only; uploads portrait/token images to Foundry Data and preserves native Rule Elements + Babele translations.
 */
export async function importPf2eNpcIntoFoundry(
  dataset,
  npc,
  {
    ensureImagePath = null,
    updateExisting = true,
    openSheet = true,
    folderName = '',
  } = {},
) {
  if (!game.user?.isGM) throw new Error('Импорт NPC доступен только Мастеру (GM).')
  if (game.system?.id !== 'pf2e') throw new Error('Импорт PF2e NPC работает только в системе Pathfinder 2e.')

  let portraitPath = ''
  let tokenPath = ''
  if (typeof ensureImagePath === 'function') {
    if (npc.portraitImageId) {
      portraitPath = (await ensureImagePath(dataset, npc.portraitImageId).catch(() => '')) || ''
    }
    if (npc.tokenImageId) {
      tokenPath = (await ensureImagePath(dataset, npc.tokenImageId).catch(() => '')) || ''
    }
  }

  // Pull linked wiki character public/GM notes as fallback if NPC notes are empty
  const linkedEnt = npc.entityId ? (dataset.entities || []).find((e) => e.id === npc.entityId) : null
  const wikiPublicHtml = linkedEnt ? String(dataset.bodiesById?.[linkedEnt.id] || '') : ''
  const wikiPrivateHtml = linkedEnt ? String(dataset.secretsById?.[linkedEnt.id]?.gmNotes || '') : ''

  const activeEffectKeys = new Set()
  const { actorData, stats } = await compilePf2eNpcToFoundryActor(npc, {
    portraitPath,
    tokenPath,
    wikiPublicHtml,
    wikiPrivateHtml,
    resolveCompendiumItem: liveResolveCompendiumItem,
    ensureWorldEffectItem: (effectItemData, effectKey) =>
      liveEnsureWorldEffectItem(effectItemData, effectKey, npc.id || null, activeEffectKeys),
  })

  // Clean up orphaned World Effects belonging to this NPC if an aura/ability was removed
  if (npc.id && game?.items) {
    const staleIds = game.items
      .filter(
        (it) => it.type === 'effect'
          && it.getFlag?.(MODULE_ID, 'npcId') === npc.id
          && !activeEffectKeys.has(it.getFlag?.(MODULE_ID, 'effectKey')),
      )
      .map((it) => it.id)
    if (staleIds.length) {
      await Item.deleteDocuments(staleIds).catch(() => {})
    }
  }

  const targetFolderName = folderName || `Вики: ${dataset.world?.name || 'NPC PF2e'}`
  const folder = await ensureActorFolder(targetFolderName)

  const existing = updateExisting ? findImportedFoundryActor(npc.id, npc.entityId) : null
  if (existing) {
    const { items: nextItems, ...actorCore } = actorData
    // Replace embedded items cleanly so updated stats/abilities/spells never duplicate
    const oldIds = existing.items.map((i) => i.id)
    if (oldIds.length) {
      await existing.deleteEmbeddedDocuments('Item', oldIds)
    }
    await existing.update({
      ...actorCore,
      folder: existing.folder?.id || folder.id,
    })
    if (nextItems.length) {
      await existing.createEmbeddedDocuments('Item', nextItems, { keepId: true })
    }
    if (openSheet) existing.sheet?.render(true)
    return { actor: existing, updated: true, stats }
  }

  const created = await Actor.create(
    {
      ...actorData,
      folder: folder.id,
    },
    { keepEmbeddedIds: true },
  )
  if (openSheet && created) created.sheet?.render(true)
  return { actor: created, updated: false, stats }
}

/**
 * Exports a compact JSON snapshot of non-core / custom / homebrew Foundry PF2e Item compendiums
 * (e.g. `dezremon-materialy-test`, module packs, world packs) so the website's AI Agent can reuse their exact UUIDs!
 */
export async function buildFoundryCompendiumSnapshot({ includeSystemPacks = false } = {}) {
  if (!game.user?.isGM) throw new Error('Доступно только Мастеру.')
  const abilities = []
  const spells = []
  const equipment = []
  const effects = []
  const scannedPacks = []

  for (const pack of game.packs) {
    if (pack.documentName !== 'Item') continue
    const pkg = pack.metadata?.packageName || ''
    if (!includeSystemPacks && pkg === 'pf2e') continue
    scannedPacks.push({ id: pack.collection, label: pack.metadata?.label || pack.collection, package: pkg })
    try {
      const idx = await pack.getIndex({ fields: ['type', 'system.slug', 'system.level.value', 'system.traits.value', 'system.actionType.value', 'system.actions.value', 'system.category', 'system.traditions.value'] })
      for (const e of idx) {
        const uuid = `Compendium.${pack.collection}.Item.${e._id}`
        const traits = Array.isArray(e.system?.traits?.value) ? e.system.traits.value : []
        const slug = e.system?.slug || slugifyAscii(e.name)
        const base = {
          uuid,
          id: e._id,
          pack: pack.collection,
          slug,
          nameRu: e.name,
          nameEn: e.name,
          traits,
        }
        if (e.type === 'action' || e.type === 'feat') {
          abilities.push({
            ...base,
            source: 'custom',
            category: e.system?.category || 'offensive',
            actionType: e.system?.actionType?.value || 'passive',
            actions: e.system?.actionType?.value === 'action' ? (e.system?.actions?.value ?? 1) : null,
            descRu: `[${pack.metadata?.label || pack.collection}]`,
            hasRules: true,
          })
        } else if (e.type === 'spell') {
          spells.push({
            ...base,
            rank: traits.includes('cantrip') ? 0 : (Number(e.system?.level?.value) || 1),
            traditions: Array.isArray(e.system?.traditions?.value) ? e.system.traditions.value : [],
          })
        } else if (e.type === 'effect' || e.type === 'condition') {
          effects.push({ ...base, descRu: `[${pack.metadata?.label || pack.collection}]`, hasRules: true })
        } else if (['weapon', 'armor', 'shield', 'equipment', 'consumable', 'treasure'].includes(e.type)) {
          equipment.push({
            ...base,
            itemType: e.type,
            level: Number(e.system?.level?.value) || 0,
          })
        }
      }
    } catch (err) {
      console.warn(`[${MODULE_ID}] Failed to index pack ${pack.collection}:`, err)
    }
  }

  return {
    format: 'dezremon-foundry-pf2e-packs',
    version: 1,
    pf2eVersion: game.system?.version || PF2E_SYSTEM_VERSION,
    worldTitle: game.world?.title || '',
    exportedAt: new Date().toISOString(),
    packs: scannedPacks,
    counts: {
      abilities: abilities.length,
      spells: spells.length,
      equipment: equipment.length,
      effects: effects.length,
    },
    abilities,
    spells,
    equipment,
    effects,
  }
}

export function downloadJsonFile(filename, dataObj) {
  const json = JSON.stringify(dataObj, null, 2)
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
