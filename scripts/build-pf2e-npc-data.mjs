#!/usr/bin/env node
// Extracts Pathfinder 2e (6.12.4 Remaster) NPC reference datasets from a local Foundry VTT installation
// (strictly read-only: copies pack files without LOCK into a temporary directory before opening LevelDB)
// and merges Russian translations from the installed `pf2e-ru` module.
//
// Outputs (all static JSON in public/data/pf2e/, zero bytes in Firestore):
//   - npc-meta.json       (traits, skills, senses, languages, damage/IWR types, sizes, rarities, speeds — RU+EN)
//   - npc-glossary.json   (universal monster abilities, family abilities, basic actions, conditions, bestiary/other effects with exact UUIDs & rules)
//   - npc-references.json (official NPC Core, Monster Core, and NPC Gallery NPCs as templates & AI agent benchmarks)
//
// Usage:
//   node scripts/build-pf2e-npc-data.mjs [pf2e-dir] [pf2e-ru-dir] [classic-level-path]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

const defaultFoundryData = path.join(os.homedir(), 'AppData', 'Local', 'FoundryVTT', 'Data')
const pf2eDir = process.argv[2] || path.join(defaultFoundryData, 'systems', 'pf2e')
const pf2eRuDir = process.argv[3] || path.join(defaultFoundryData, 'modules', 'pf2e-ru')
const classicLevelPath = process.argv[4] || 'classic-level'

const { ClassicLevel } = require(classicLevelPath)

const outDir = path.join(process.cwd(), 'public', 'data', 'pf2e')
fs.mkdirSync(outDir, { recursive: true })

function readJson(p, fallback = {}) {
  if (!fs.existsSync(p)) return fallback
  return JSON.parse(fs.readFileSync(p, 'utf8'))
}

function deepMerge(a, b) {
  const out = { ...(a || {}) }
  for (const [k, v] of Object.entries(b || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
      out[k] = deepMerge(out[k], v)
    } else {
      out[k] = v
    }
  }
  return out
}

function getByDotPath(obj, dotPath) {
  let cur = obj
  for (const part of String(dotPath).split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined
    cur = cur[part]
  }
  return typeof cur === 'string' ? cur : undefined
}

const sysJson = readJson(path.join(pf2eDir, 'system.json'))
const pf2eVersion = sysJson.version || '6.12.4'

// Load EN & RU localization dictionaries
let enLang = {}
for (const f of ['en.json', 're-en.json', 'action-en.json']) {
  enLang = deepMerge(enLang, readJson(path.join(pf2eDir, 'lang', f)))
}
let ruLang = {}
for (const f of ['pf2e.json', 're-pf2e.json', 'action-pf2e.json']) {
  ruLang = deepMerge(ruLang, readJson(path.join(pf2eRuDir, 'data', 'community', f)))
}

function localizeText(html, langObj, fallbackLang) {
  if (!html || typeof html !== 'string') return ''
  return html.replace(/@Localize\[([^\]]+)\]/g, (_, key) => {
    const k = String(key).trim()
    return getByDotPath(langObj, k) ?? getByDotPath(fallbackLang, k) ?? k
  })
}

function stripTags(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function cleanShortDesc(html, maxLen = 420) {
  const s = stripTags(html)
  if (s.length <= maxLen) return s
  return s.slice(0, maxLen - 1).trimEnd() + '…'
}

function toTitle(slug) {
  return String(slug || '')
    .replace(/-/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

function toPascal(slug) {
  return String(slug || '')
    .split('-')
    .map((p) => (p ? p[0].toUpperCase() + p.slice(1) : ''))
    .join('')
}

function lookupTraitRuEn(slug) {
  const pascal = toPascal(slug)
  const keys = [
    `PF2E.Trait${pascal}`,
    `PF2E.WeaponTrait${pascal}`,
    `PF2E.ActionTrait${pascal}`,
    `PF2E.CreatureTrait${pascal}`,
  ]
  let en = null
  let ru = null
  for (const k of keys) {
    if (!en) en = getByDotPath(enLang, k)
    if (!ru) ru = getByDotPath(ruLang, k)
  }
  // Handle parameterized traits like reach-10, deadly-d8, fatal-d10, thrown-20, volley-30, reload-1, versatile-p
  if (!en) {
    const m = slug.match(/^(reach|thrown|volley|range-increment|deadly|fatal|reload|versatile|jousting|splash|two-hand|capacity|fatal-aim)-(.+)$/)
    if (m) {
      const baseEn = getByDotPath(enLang, `PF2E.Trait${toPascal(m[1])}`) || toTitle(m[1])
      const baseRu = getByDotPath(ruLang, `PF2E.Trait${toPascal(m[1])}`) || baseEn
      const arg = m[2].toUpperCase() === 'P' ? 'Колющий' : m[2].toUpperCase() === 'S' ? 'Рубящий' : m[2].toUpperCase() === 'B' ? 'Дробящий' : m[2]
      en = `${baseEn} ${m[2]}`
      ru = `${baseRu} ${arg}`
    }
  }
  return {
    slug,
    en: en || toTitle(slug),
    ru: ru || en || toTitle(slug),
  }
}

function loadBabelePack(packName) {
  const p = path.join(pf2eRuDir, 'data', 'community', 'packs', `pf2e.${packName}.json`)
  const data = readJson(p, null)
  return data?.entries || {}
}

function copyPackWithoutLock(packFolder, tmpBase) {
  const src = path.join(pf2eDir, 'packs', packFolder)
  if (!fs.existsSync(src)) return null
  const dst = path.join(tmpBase, packFolder)
  fs.rmSync(dst, { recursive: true, force: true })
  fs.mkdirSync(dst, { recursive: true })
  for (const f of fs.readdirSync(src)) {
    if (f === 'LOCK') continue
    const sp = path.join(src, f)
    if (fs.statSync(sp).isFile()) fs.copyFileSync(sp, path.join(dst, f))
  }
  return dst
}

async function readItemPack(packFolder, tmpBase) {
  const dst = copyPackWithoutLock(packFolder, tmpBase)
  if (!dst) return []
  const db = new ClassicLevel(dst, { valueEncoding: 'json' })
  const items = []
  for await (const [k, v] of db.iterator()) {
    if (k.startsWith('!items!') && v && v._id) items.push(v)
  }
  await db.close()
  return items
}

async function readActorPack(packFolder, tmpBase) {
  const dst = copyPackWithoutLock(packFolder, tmpBase)
  if (!dst) return []
  const db = new ClassicLevel(dst, { valueEncoding: 'json' })
  const actors = new Map()
  const itemsByActor = new Map()
  for await (const [k, v] of db.iterator()) {
    if (k.startsWith('!actors!') && v && v._id) {
      actors.set(v._id, v)
    } else if (k.startsWith('!actors.items!') && v) {
      const aid = k.slice('!actors.items!'.length).split('.')[0]
      if (!itemsByActor.has(aid)) itemsByActor.set(aid, [])
      itemsByActor.get(aid).push(v)
    }
  }
  await db.close()
  return [...actors.values()].map((actor) => ({
    actor,
    items: (itemsByActor.get(actor._id) || []).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)),
  }))
}

async function main() {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-pf2e-extract-'))
  try {
    // 1. Read reusable glossary & action & condition & effect packs
    const abilityPackDefs = [
      { packName: 'bestiary-ability-glossary-srd', folder: 'bestiary-ability-glossary-srd', source: 'glossary' },
      { packName: 'bestiary-family-ability-glossary', folder: 'bestiary-family-ability-glossary', source: 'family' },
      { packName: 'actionspf2e', folder: 'actions', source: 'actions' },
    ]

    const abilities = []
    const abilityByUuid = new Map()
    const seenAbilityUuid = new Set()
    const actionTraitsSet = new Set()

    for (const def of abilityPackDefs) {
      const docs = await readItemPack(def.folder, tmpBase)
      const babele = loadBabelePack(def.packName)
      for (const doc of docs) {
        if (doc.type !== 'action') continue
        const uuid = `Compendium.pf2e.${def.packName}.Item.${doc._id}`
        if (seenAbilityUuid.has(uuid)) continue
        seenAbilityUuid.add(uuid)

        const tr = babele[doc.name] || babele[doc._id] || null
        const rawEn = localizeText(doc.system?.description?.value || '', enLang, enLang)
        const rawRu = tr?.description
          ? localizeText(tr.description, ruLang, enLang)
          : localizeText(doc.system?.description?.value || '', ruLang, enLang)

        const traits = Array.isArray(doc.system?.traits?.value) ? doc.system.traits.value : []
        traits.forEach((t) => actionTraitsSet.add(t))

        const actionType = doc.system?.actionType?.value || 'passive'
        const actions = actionType === 'action' ? (doc.system?.actions?.value ?? 1) : null
        const category = doc.system?.category || (actionType === 'reaction' ? 'defensive' : 'offensive')
        const rules = Array.isArray(doc.system?.rules) ? doc.system.rules : []

        const entry = {
          uuid,
          id: doc._id,
          pack: def.packName,
          source: def.source,
          slug: doc.system?.slug || doc.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
          nameEn: doc.name,
          nameRu: tr?.name || doc.name,
          category,
          actionType,
          actions,
          traits,
          descRu: cleanShortDesc(rawRu, 760),
          ...(rawEn && rawEn !== rawRu ? { descEn: cleanShortDesc(rawEn, 280) } : {}),
          hasRules: rules.length > 0,
          ...(rules.length > 0 ? { ruleKeys: [...new Set(rules.map((r) => r?.key).filter(Boolean))] } : {}),
        }
        abilities.push(entry)
        abilityByUuid.set(uuid, entry)
      }
    }
    abilities.sort((a, b) => {
      const rank = { glossary: 0, family: 1, actions: 2 }
      return (rank[a.source] - rank[b.source]) || a.nameRu.localeCompare(b.nameRu, 'ru')
    })

    // Conditions
    const condDocs = await readItemPack('conditions', tmpBase)
    const condBabele = loadBabelePack('conditionitems')
    const conditions = condDocs
      .filter((d) => d.type === 'condition')
      .map((d) => {
        const tr = condBabele[d.name] || condBabele[d._id] || null
        return {
          uuid: `Compendium.pf2e.conditionitems.Item.${d._id}`,
          id: d._id,
          slug: d.system?.slug || d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          nameEn: d.name,
          nameRu: tr?.name || d.name,
          valued: Boolean(d.system?.value?.isValued),
          descRu: cleanShortDesc(tr?.description ? localizeText(tr.description, ruLang, enLang) : localizeText(d.system?.description?.value || '', ruLang, enLang), 260),
        }
      })
      .sort((a, b) => a.nameRu.localeCompare(b.nameRu, 'ru'))

    // Effects (bestiary-effects + other-effects)
    const effects = []
    for (const [packName, folder] of [['bestiary-effects', 'bestiary-effects'], ['other-effects', 'other-effects']]) {
      const docs = await readItemPack(folder, tmpBase)
      const babele = loadBabelePack(packName)
      for (const d of docs) {
        if (d.type !== 'effect') continue
        const tr = babele[d.name] || babele[d._id] || null
        const rawRu = tr?.description
          ? localizeText(tr.description, ruLang, enLang)
          : localizeText(d.system?.description?.value || '', ruLang, enLang)
        effects.push({
          uuid: `Compendium.pf2e.${packName}.Item.${d._id}`,
          id: d._id,
          pack: packName,
          slug: d.system?.slug || d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          nameEn: d.name,
          nameRu: tr?.name || d.name,
          descRu: cleanShortDesc(rawRu, 280),
          hasRules: Array.isArray(d.system?.rules) && d.system.rules.length > 0,
        })
      }
    }
    effects.sort((a, b) => a.nameRu.localeCompare(b.nameRu, 'ru'))

    // 2. Read official NPC / Monster references (NPC Core, Monster Core, NPC Gallery)
    const refPackDefs = [
      { packName: 'pathfinder-npc-core', folder: 'pathfinder-npc-core', label: 'NPC Core' },
      { packName: 'pathfinder-monster-core', folder: 'pathfinder-monster-core', label: 'Monster Core' },
      { packName: 'npc-gallery', folder: 'npc-gallery', label: 'NPC Gallery' },
    ]

    const references = []
    const creatureTraitsSet = new Set()
    const weaponTraitsSet = new Set()
    const languagesSet = new Set()
    const sensesSet = new Set()
    const iwrSet = new Set()

    for (const def of refPackDefs) {
      const rows = await readActorPack(def.folder, tmpBase)
      const babele = loadBabelePack(def.packName)
      for (const { actor, items } of rows) {
        if (actor.type !== 'npc') continue
        const sys = actor.system || {}
        const tr = babele[actor.name] || babele[actor._id] || null
        const trItems = tr?.items || {}

        const traits = Array.isArray(sys.traits?.value) ? sys.traits.value : []
        traits.forEach((t) => creatureTraitsSet.add(t))

        const langs = Array.isArray(sys.details?.languages?.value) ? sys.details.languages.value : []
        langs.forEach((l) => languagesSet.add(l))

        const senses = (Array.isArray(sys.perception?.senses) ? sys.perception.senses : []).map((s) => {
          if (s?.type) sensesSet.add(s.type)
          return {
            type: s.type,
            ...(s.acuity ? { acuity: s.acuity } : {}),
            ...(s.range ? { range: s.range } : {}),
          }
        })

        const immunities = (sys.attributes?.immunities || []).map((x) => {
          if (x?.type) iwrSet.add(x.type)
          return { type: x.type, ...(x.exceptions?.length ? { exceptions: x.exceptions } : {}) }
        })
        const resistances = (sys.attributes?.resistances || []).map((x) => {
          if (x?.type) iwrSet.add(x.type)
          return { type: x.type, value: x.value ?? 0, ...(x.exceptions?.length ? { exceptions: x.exceptions } : {}), ...(x.doubleVs?.length ? { doubleVs: x.doubleVs } : {}) }
        })
        const weaknesses = (sys.attributes?.weaknesses || []).map((x) => {
          if (x?.type) iwrSet.add(x.type)
          return { type: x.type, value: x.value ?? 0, ...(x.exceptions?.length ? { exceptions: x.exceptions } : {}) }
        })

        const skills = {}
        for (const [sk, sv] of Object.entries(sys.skills || {})) {
          if (sv && typeof sv.base === 'number') {
            skills[sk] = sv.base
          }
        }
        const lores = items
          .filter((i) => i.type === 'lore')
          .map((i) => {
            const it = trItems[i.name] || trItems[i._id]
            return { name: it?.name || i.name, nameEn: i.name, mod: i.system?.mod?.value ?? 0 }
          })

        const strikes = items
          .filter((i) => i.type === 'melee')
          .map((i) => {
            const it = trItems[i.name] || trItems[i._id]
            const stTraits = Array.isArray(i.system?.traits?.value) ? i.system.traits.value : []
            stTraits.forEach((t) => weaponTraitsSet.add(t))
            const dmgRolls = Object.values(i.system?.damageRolls || {}).map((dr) => ({
              damage: dr.damage || '1d4',
              damageType: dr.damageType || 'bludgeoning',
              ...(dr.category ? { category: dr.category } : {}),
            }))
            return {
              name: it?.name || i.name,
              nameEn: i.name,
              type: i.system?.weaponType?.value === 'ranged' ? 'ranged' : 'melee',
              bonus: i.system?.bonus?.value ?? 0,
              traits: stTraits,
              damageRolls: dmgRolls,
              attackEffects: Array.isArray(i.system?.attackEffects?.value) ? i.system.attackEffects.value : [],
            }
          })

        const npcAbilities = items
          .filter((i) => i.type === 'action')
          .map((i) => {
            const it = trItems[i.name] || trItems[i._id]
            const compUuid = i._stats?.compendiumSource || null
            const gloss = compUuid ? abilityByUuid.get(compUuid) : null
            const abTraits = Array.isArray(i.system?.traits?.value) ? i.system.traits.value : []
            abTraits.forEach((t) => actionTraitsSet.add(t))
            const rawRu = it?.description
              ? localizeText(it.description, ruLang, enLang)
              : localizeText(i.system?.description?.value || '', ruLang, enLang)
            const actionType = i.system?.actionType?.value || 'passive'
            const actions = actionType === 'action' ? (i.system?.actions?.value ?? 1) : null
            const rules = Array.isArray(i.system?.rules) ? i.system.rules : []
            return {
              name: it?.name || gloss?.nameRu || i.name,
              nameEn: i.name,
              ...(i.system?.slug ? { slug: i.system.slug } : {}),
              ...(compUuid ? { compendiumUuid: compUuid } : {}),
              category: i.system?.category || 'offensive',
              actionType,
              ...(actions ? { actions } : {}),
              ...(abTraits.length ? { traits: abTraits } : {}),
              desc: cleanShortDesc(rawRu, 240),
              ...(rules.length > 0 ? { hasRules: true } : {}),
              ...(rules.length > 0 && rules.length <= 4 ? { rules } : {}),
            }
          })

        const spellEntries = items.filter((i) => i.type === 'spellcastingEntry')
        const spellItems = items.filter((i) => i.type === 'spell')
        const spellcasting = spellEntries.map((entry) => {
          const entrySpells = spellItems
            .filter((sp) => sp.system?.location?.value === entry._id)
            .map((sp) => {
              const st = trItems[sp.name] || trItems[sp._id]
              const rank = sp.system?.location?.heightenedLevel ?? sp.system?.level?.value ?? 1
              const isCantrip = Array.isArray(sp.system?.traits?.value) && sp.system.traits.value.includes('cantrip')
              return {
                name: st?.name || sp.name,
                nameEn: sp.name,
                uuid: sp._stats?.compendiumSource || null,
                rank: isCantrip ? 0 : rank,
                uses: sp.system?.location?.uses?.max ?? undefined,
              }
            })
          const slots = {}
          for (let r = 1; r <= 10; r++) {
            const s = entry.system?.slots?.[`slot${r}`]
            if (s && s.max > 0) slots[r] = s.max
          }
          return {
            name: entry.name,
            tradition: entry.system?.tradition?.value || 'arcane',
            castingType: entry.system?.prepared?.value || 'innate',
            dc: entry.system?.spelldc?.dc ?? 0,
            attack: entry.system?.spelldc?.value ?? 0,
            slots,
            spells: entrySpells,
          }
        })

        const equipment = items
          .filter((i) => ['weapon', 'armor', 'shield', 'equipment', 'consumable', 'treasure'].includes(i.type))
          .map((i) => {
            const it = trItems[i.name] || trItems[i._id]
            return {
              name: it?.name || i.name,
              nameEn: i.name,
              type: i.type,
              uuid: i._stats?.compendiumSource || null,
              quantity: i.system?.quantity ?? 1,
            }
          })

        const ab = sys.abilities || {}
        const saves = sys.saves || {}
        const speedObj = sys.attributes?.speed || {}
        const otherSpeeds = (Array.isArray(speedObj.otherSpeeds) ? speedObj.otherSpeeds : []).map((s) => ({
          type: s.type,
          value: s.value,
        }))

        const blurbRu = tr?.blurb || sys.details?.blurb || ''
        const pubNotesRu = cleanShortDesc(tr?.publicNotes || sys.details?.publicNotes || '', 380)

        references.push({
          uuid: `Compendium.pf2e.${def.packName}.Actor.${actor._id}`,
          pack: def.packName,
          source: def.label,
          nameEn: actor.name,
          nameRu: tr?.name || actor.name,
          level: sys.details?.level?.value ?? 0,
          size: sys.traits?.size?.value || 'med',
          rarity: sys.traits?.rarity || 'common',
          traits,
          perception: sys.perception?.mod ?? 0,
          perceptionDetails: sys.perception?.details || '',
          senses,
          languages: langs,
          languagesDetails: sys.details?.languages?.details || '',
          abilities: {
            str: ab.str?.mod ?? 0,
            dex: ab.dex?.mod ?? 0,
            con: ab.con?.mod ?? 0,
            int: ab.int?.mod ?? 0,
            wis: ab.wis?.mod ?? 0,
            cha: ab.cha?.mod ?? 0,
          },
          ac: sys.attributes?.ac?.value ?? 10,
          acDetails: sys.attributes?.ac?.details || '',
          hp: sys.attributes?.hp?.max ?? 10,
          hpDetails: sys.attributes?.hp?.details || '',
          saves: {
            fortitude: saves.fortitude?.value ?? 0,
            reflex: saves.reflex?.value ?? 0,
            will: saves.will?.value ?? 0,
          },
          allSaves: sys.attributes?.allSaves?.value || '',
          speed: speedObj.value ?? 25,
          speedDetails: speedObj.details || '',
          otherSpeeds,
          immunities,
          resistances,
          weaknesses,
          skills,
          lores,
          strikes,
          abilitiesList: npcAbilities,
          spellcasting,
          equipment,
          blurb: blurbRu,
          notes: pubNotesRu,
        })
      }
    }
    references.sort((a, b) => a.level - b.level || a.nameRu.localeCompare(b.nameRu, 'ru'))

    // 3. Build rich metadata (traits, skills, senses, languages, damage/IWR types)
    // Add common PF2e Remaster traits even if not present in the 3 packs
    for (const t of [
      'humanoid', 'human', 'elf', 'dwarf', 'gnome', 'goblin', 'halfling', 'orc', 'leshy', 'kobold', 'lizardfolk', 'catfolk',
      'ratfolk', 'tengu', 'gnoll', 'hobgoblin', 'bugbear', 'undead', 'zombie', 'skeleton', 'ghost', 'vampire', 'ghoul',
      'fiend', 'demon', 'devil', 'daemon', 'celestial', 'angel', 'archon', 'azata', 'dragon', 'beast', 'animal', 'fey',
      'construct', 'elemental', 'aberration', 'giant', 'ooze', 'plant', 'fungus', 'monitor', 'spirit', 'astral', 'ethereal',
      'shadow', 'holy', 'unholy', 'amphibious', 'aquatic', 'mindless', 'incorporeal', 'swarm', 'troop', 'minion', 'summoned',
      'fire', 'cold', 'earth', 'water', 'air', 'metal', 'wood', 'acid', 'electricity', 'sonic', 'poison', 'void', 'vitality',
    ]) creatureTraitsSet.add(t)

    for (const t of [
      'agile', 'backstabber', 'backswing', 'brutal', 'deadly-d6', 'deadly-d8', 'deadly-d10', 'deadly-d12',
      'disarm', 'fatal-d8', 'fatal-d10', 'fatal-d12', 'finesse', 'forceful', 'free-hand', 'grapple', 'jousting-d6',
      'magical', 'monk', 'nonlethal', 'parry', 'propulsive', 'ranged-trip', 'reach-10', 'reach-15', 'reach-20',
      'reload-0', 'reload-1', 'reload-2', 'shove', 'sweep', 'tethered', 'thrown-10', 'thrown-20', 'thrown-30',
      'trip', 'twin', 'two-hand-d8', 'two-hand-d10', 'two-hand-d12', 'unarmed', 'versatile-b', 'versatile-p', 'versatile-s',
      'volley-30',
    ]) weaponTraitsSet.add(t)

    for (const t of [
      'attack', 'aura', 'concentrate', 'manipulate', 'move', 'mental', 'fear', 'emotion', 'auditory', 'visual', 'olfactory',
      'flourish', 'press', 'open', 'fortune', 'misfortune', 'incapacitation', 'linguistic', 'magical', 'arcane', 'divine',
      'occult', 'primal', 'fire', 'cold', 'electricity', 'acid', 'sonic', 'poison', 'void', 'vitality', 'spirit', 'force',
      'curse', 'disease', 'death', 'healing', 'polymorph', 'teleportation', 'illusion', 'light', 'darkness', 'sleep', 'morph',
    ]) actionTraitsSet.add(t)

    const SKILL_DEFS = [
      ['acrobatics', 'dex', 'Акробатика', 'Acrobatics'],
      ['arcana', 'int', 'Аркана', 'Arcana'],
      ['athletics', 'str', 'Атлетика', 'Athletics'],
      ['crafting', 'int', 'Ремесло', 'Crafting'],
      ['deception', 'cha', 'Обман', 'Deception'],
      ['diplomacy', 'cha', 'Дипломатия', 'Diplomacy'],
      ['intimidation', 'cha', 'Запугивание', 'Intimidation'],
      ['medicine', 'wis', 'Медицина', 'Medicine'],
      ['nature', 'wis', 'Природа', 'Nature'],
      ['occultism', 'int', 'Оккультизм', 'Occultism'],
      ['performance', 'cha', 'Выступление', 'Performance'],
      ['religion', 'wis', 'Религия', 'Religion'],
      ['society', 'int', 'Общество', 'Society'],
      ['stealth', 'dex', 'Скрытность', 'Stealth'],
      ['survival', 'wis', 'Выживание', 'Survival'],
      ['thievery', 'dex', 'Воровство', 'Thievery'],
    ].map(([slug, ability, fallbackRu, fallbackEn]) => ({
      slug,
      ability,
      ru: getByDotPath(ruLang, `PF2E.Skill.${toPascal(slug)}`) || fallbackRu,
      en: getByDotPath(enLang, `PF2E.Skill.${toPascal(slug)}`) || fallbackEn,
    }))

    for (const s of [
      'darkvision', 'greater-darkvision', 'low-light-vision', 'scent', 'tremorsense', 'lifesense', 'thoughtsense',
      'echolocation', 'see-invisibility', 'truesight', 'wavesense', 'motion-sense', 'spiritsense', 'infrared-vision',
    ]) sensesSet.add(s)

    const sensesList = [...sensesSet].sort().map((slug) => ({
      slug,
      en: getByDotPath(enLang, `PF2E.Actor.Creature.Sense.Type.${toPascal(slug)}`) || toTitle(slug),
      ru: getByDotPath(ruLang, `PF2E.Actor.Creature.Sense.Type.${toPascal(slug)}`) || getByDotPath(enLang, `PF2E.Actor.Creature.Sense.Type.${toPascal(slug)}`) || toTitle(slug),
    }))

    for (const l of [
      'common', 'draconic', 'dwarven', 'elven', 'fey', 'gnomish', 'goblin', 'halfling', 'jotun', 'orcish', 'sakvroth',
      'empyrean', 'diabolic', 'chthonian', 'daemonic', 'aklo', 'necril', 'pyric', 'thalassic', 'sussuran', 'petran',
      'iruxi', 'kholo', 'shadowtongue', 'alghollthu', 'boggard', 'tengu', 'ysk',
    ]) languagesSet.add(l)

    const languagesList = [...languagesSet].sort().map((slug) => ({
      slug,
      en: getByDotPath(enLang, `PF2E.Actor.Creature.Language.${slug}`) || toTitle(slug),
      ru: getByDotPath(ruLang, `PF2E.Actor.Creature.Language.${slug}`) || getByDotPath(enLang, `PF2E.Actor.Creature.Language.${slug}`) || toTitle(slug),
    }))

    const DAMAGE_TYPES = [
      ['bludgeoning', 'Дробящий'],
      ['piercing', 'Колющий'],
      ['slashing', 'Рубящий'],
      ['bleed', 'Кровотечение'],
      ['acid', 'Кислота'],
      ['cold', 'Холод'],
      ['electricity', 'Электричество'],
      ['fire', 'Огонь'],
      ['sonic', 'Звук'],
      ['poison', 'Яд'],
      ['mental', 'Ментальный'],
      ['force', 'Силовой'],
      ['spirit', 'Духовный'],
      ['vitality', 'Жизненная энергия'],
      ['void', 'Пустота'],
      ['precision', 'Точный'],
      ['untyped', 'Без типа'],
    ].map(([slug, fallbackRu]) => ({
      slug,
      en: getByDotPath(enLang, `PF2E.Damage.Roll.Type.${slug}`) || toTitle(slug),
      ru: getByDotPath(ruLang, `PF2E.Damage.Roll.Type.${slug}`) || fallbackRu,
    }))

    for (const t of [
      'physical', 'all-damage', 'bludgeoning', 'piercing', 'slashing', 'fire', 'cold', 'electricity', 'acid', 'sonic',
      'poison', 'bleed', 'mental', 'spirit', 'vitality', 'void', 'force', 'precision', 'critical-hits', 'area-damage',
      'splash-damage', 'cold-iron', 'silver', 'adamantine', 'holy', 'unholy', 'magical', 'non-magical', 'spells',
      'death-effects', 'disease', 'fear-effects', 'paralyzed', 'unconscious', 'blinded', 'deafened', 'doomed', 'drained',
      'fatigued', 'healing', 'necromancy', 'nonlethal-attacks', 'olfactory', 'petrified', 'polymorph', 'sickened',
      'sleep', 'visual', 'emotion',
    ]) iwrSet.add(t)

    const iwrTypes = [...iwrSet].sort().map((slug) => {
      const en = getByDotPath(enLang, `PF2E.Actor.IWR.Type.${slug}`)
        || getByDotPath(enLang, `PF2E.Damage.Roll.Type.${slug}`)
        || getByDotPath(enLang, `PF2E.Trait${toPascal(slug)}`)
        || toTitle(slug)
      const ru = getByDotPath(ruLang, `PF2E.Actor.IWR.Type.${slug}`)
        || getByDotPath(ruLang, `PF2E.Damage.Roll.Type.${slug}`)
        || getByDotPath(ruLang, `PF2E.Trait${toPascal(slug)}`)
        || en
      return { slug, en, ru }
    })

    const meta = {
      pf2eVersion,
      generatedAt: new Date().toISOString(),
      creatureTraits: [...creatureTraitsSet].sort().map(lookupTraitRuEn),
      weaponTraits: [...weaponTraitsSet].sort().map(lookupTraitRuEn),
      actionTraits: [...actionTraitsSet].sort().map(lookupTraitRuEn),
      skills: SKILL_DEFS,
      senses: sensesList,
      languages: languagesList,
      damageTypes: DAMAGE_TYPES,
      iwrTypes,
      sizes: [
        { slug: 'tiny', ru: 'Крошечный', en: 'Tiny' },
        { slug: 'sm', ru: 'Маленький', en: 'Small' },
        { slug: 'med', ru: 'Средний', en: 'Medium' },
        { slug: 'lg', ru: 'Крупный', en: 'Large' },
        { slug: 'huge', ru: 'Огромный', en: 'Huge' },
        { slug: 'grg', ru: 'Громадный', en: 'Gargantuan' },
      ],
      rarities: [
        { slug: 'common', ru: 'Обычный', en: 'Common' },
        { slug: 'uncommon', ru: 'Необычный', en: 'Uncommon' },
        { slug: 'rare', ru: 'Редкий', en: 'Rare' },
        { slug: 'unique', ru: 'Уникальный', en: 'Unique' },
      ],
      speedTypes: [
        { slug: 'fly', ru: 'Полёт', en: 'Fly' },
        { slug: 'swim', ru: 'Плавание', en: 'Swim' },
        { slug: 'climb', ru: 'Лазание', en: 'Climb' },
        { slug: 'burrow', ru: 'Рытьё', en: 'Burrow' },
      ],
    }

    const glossary = {
      pf2eVersion,
      generatedAt: new Date().toISOString(),
      abilities,
      conditions,
      effects,
    }

    const refsOut = {
      pf2eVersion,
      generatedAt: new Date().toISOString(),
      count: references.length,
      npcs: references,
    }

    fs.writeFileSync(path.join(outDir, 'npc-meta.json'), JSON.stringify(meta))
    fs.writeFileSync(path.join(outDir, 'npc-glossary.json'), JSON.stringify(glossary))
    fs.writeFileSync(path.join(outDir, 'npc-references.json'), JSON.stringify(refsOut))

    console.log(
      `Extracted PF2e ${pf2eVersion}:`,
      `\n  npc-meta.json: ${meta.creatureTraits.length} creature traits, ${meta.weaponTraits.length} weapon traits, ${meta.actionTraits.length} action traits, ${meta.iwrTypes.length} IWR types`,
      `\n  npc-glossary.json: ${abilities.length} abilities, ${conditions.length} conditions, ${effects.length} effects`,
      `\n  npc-references.json: ${references.length} official NPCs/creatures`,
    )
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
