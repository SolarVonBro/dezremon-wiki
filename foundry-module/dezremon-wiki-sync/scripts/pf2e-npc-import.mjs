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

/** Synthesizes valid Foundry PF2e 6.12.4 Rule Elements for an ability (Aura + custom validated rules). */
export function buildAbilityRuleElements(ab) {
  const rules = Array.isArray(ab.rules)
    ? ab.rules.filter((r) => r && typeof r === 'object' && typeof r.key === 'string').map((r) => ({ ...r }))
    : []

  if (ab.aura && Number(ab.aura.radius) > 0) {
    const radius = Math.max(5, Math.round(Number(ab.aura.radius)))
    const auraTraits = Array.isArray(ab.aura.traits) && ab.aura.traits.length
      ? ab.aura.traits.filter((t) => t && t !== 'aura')
      : (Array.isArray(ab.traits) ? ab.traits.filter((t) => t && t !== 'aura') : [])
    const existingIdx = rules.findIndex((r) => r.key === 'Aura')
    const auraRule = {
      key: 'Aura',
      radius,
      slug: ab.slug || slugifyAscii(ab.nameEn || ab.name),
      traits: auraTraits,
    }
    if (existingIdx >= 0) {
      rules[existingIdx] = { ...rules[existingIdx], ...auraRule }
    } else {
      rules.unshift(auraRule)
    }
  }

  return rules
}

function buildAbilityDescriptionHtml(ab) {
  let text = String(ab.description || '').trim()
  if (ab.aura && Number(ab.aura.radius) > 0) {
    const hasDist = /фт|feet|ft/i.test(text)
    const hasCheck = /@Check\[/i.test(text)
    const prefixParts = []
    if (!hasDist) prefixParts.push(`${Math.round(Number(ab.aura.radius))} футов`)
    if (!hasCheck && ab.aura.save && Number(ab.aura.dc) > 0) {
      prefixParts.push(`@Check[${ab.aura.save}|dc:${Math.round(Number(ab.aura.dc))}]`)
    }
    if (prefixParts.length) {
      text = `${prefixParts.join(', ')}\n\n${text}`.trim()
    }
  }
  return plainTextToFoundryHtml(text)
}

function buildCustomActionItem(ab, sort) {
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
      description: { value: buildAbilityDescriptionHtml(ab), gm: '' },
      publication: { license: 'ORC', remaster: true, title: 'Dezremon Wiki' },
      rules: buildAbilityRuleElements(ab),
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
    img: st.type === 'ranged'
      ? 'systems/pf2e/icons/default-icons/bow.svg'
      : 'systems/pf2e/icons/default-icons/melee.svg',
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
  }

  // 1. Strikes (melee & ranged)
  for (const st of npc.strikes || []) {
    items.push(buildStrikeItem(st, nextSort()))
  }

  // 2. Lore skills
  for (const lore of npc.lores || []) {
    items.push(buildLoreItem(lore, nextSort()))
  }

  // 3. Abilities & Auras
  for (const ab of npc.abilities || []) {
    const sort = nextSort()
    if (ab.aura && Number(ab.aura.radius) > 0) stats.auras++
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
      // Overlay custom tweaks when customized OR aura parameters were specified
      if (ab.customized) {
        if (ab.name?.trim()) itemData.name = ab.name.trim()
        if (ab.description?.trim()) {
          itemData.system = itemData.system || {}
          itemData.system.description = { ...(itemData.system.description || {}), value: buildAbilityDescriptionHtml(ab) }
        }
        if (ab.category) itemData.system.category = ab.category
        if (Array.isArray(ab.traits) && ab.traits.length) {
          itemData.system.traits = { ...(itemData.system.traits || { rarity: 'common' }), value: [...new Set(ab.traits)] }
        }
      }
      const extraRules = buildAbilityRuleElements(ab)
      if (extraRules.length) {
        const baseRules = Array.isArray(itemData.system?.rules) ? [...itemData.system.rules] : []
        for (const r of extraRules) {
          if (r.key === 'Aura') {
            const idx = baseRules.findIndex((x) => x?.key === 'Aura')
            if (idx >= 0) baseRules[idx] = { ...baseRules[idx], ...r }
            else baseRules.unshift(r)
          } else {
            baseRules.push(r)
          }
        }
        itemData.system.rules = baseRules
      }
      items.push(itemData)
    } else {
      stats.customAbilities++
      items.push(buildCustomActionItem(ab, sort))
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

  const { actorData, stats } = await compilePf2eNpcToFoundryActor(npc, {
    portraitPath,
    tokenPath,
    wikiPublicHtml,
    wikiPrivateHtml,
    resolveCompendiumItem: liveResolveCompendiumItem,
  })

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
