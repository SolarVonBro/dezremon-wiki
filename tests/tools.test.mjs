// Automated verification tests for:
// 1. Ability Score Calculator (dice parser, point buy, standard array, rolls, optional Sanity/Honor, bonuses)
// 2. PF2e Remaster Bulk, Container, Coins, Encumbrance, and Invested engine
// 3. PF2e Remaster Spellcasting proficiency, DC/Attack, auto-rank, and class slot presets
// 4. Compiled static PF2e dataset integrity (100% EN+RU coverage, traits, metadata)
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { registerHooks } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('./') || specifier.startsWith('../')) {
      if (!path.extname(specifier) && context.parentURL) {
        const candidate = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier + '.ts')
        if (fs.existsSync(candidate)) return { url: pathToFileURL(candidate).href, shortCircuit: true }
      }
    }
    return nextResolve(specifier, context)
  },
})

const { FormulaError, parseFormula, rollFormula } = await import('../src/data/statDice.ts')
const {
  active, arrayPool, baseScores, bonusParts, emptyData, finalScores, mod, pbBudget, pbSpent,
  pointBuyCost, restoreAttempt, rollMissing, rollSet, scoreIssue, scoresLine, swap, toggleOptional,
} = await import('../src/data/statCalc.ts')
const { computeCharacterBulk, formatLight, formatPriceCp } = await import('../src/data/pf2eBulk.ts')
const { autoRank, computeSpellStats, PF2E_CLASS_PRESETS, proficiencyBonus } = await import('../src/data/pf2eSpellcasting.ts')
const { compilePf2eFormula, computeHeightenedSpell, evalPf2eMath, executePf2eRoll } = await import('../src/data/pf2eRoll.ts')
const {
  buildRoomExport, chunkItemsForFirestore, computeImportPreview, extractYouTubeVideoId,
  filterNewImportItems, normalizeRoomListName, parseRoomImport,
  W2G_BOOKMARKLET_HREF, W2G_EXPORT_SCRIPT,
} = await import('../src/data/roomImport.ts')
const { APP_VERSION, buildNewsHtmlFromReleases, RELEASES, releaseByVersion } = await import('../src/data/changelog.ts')
const {
  cleanBotToken, extractTelegramTopicsFromUpdates, formatNewsForTelegram, htmlToTelegramHtml,
  isDistinctNewsSummary, parseTelegramTopicLink, splitTelegramText, validateTelegramConfig,
} = await import('../src/data/telegram.ts')
const { buildFoundryConnectionKey } = await import('../src/data/foundryToken.ts')
const { createDefaultPf2eNpc, normalizePf2eNpc } = await import('../src/model/pf2eNpc.ts')
const {
  GM_CORE_TABLES, buildRoleBaseline, clampNpcLevel, complexityBudgetForLevel,
  getLevelBenchmarks, rateHpStat, rateNumericStat,
} = await import('../src/data/pf2eNpcTables.ts')
const {
  DEFAULT_PF2E_NPC_SYSTEM_PROMPT, PF2E_AGENT_TOOL_DEFS,
  executeAgentTool, extractAgentJson, reconcileAgentNpcOutput,
} = await import('../src/data/pf2eNpcAgentPrompt.ts')
const {
  EXCLUDED_ENTITY_TYPES, isEntityTypeAllowed, parseConnectionKey, parseWorldId, resolveEnabledTypes,
} = await import('../foundry-module/dezremon-wiki-sync/scripts/constants.mjs')
const { decodeFsFields } = await import('../foundry-module/dezremon-wiki-sync/scripts/firebase-rest.mjs')
const { cleanInlineStyle, cleanWikiHtmlForFoundry, stripSecretBlocks } = await import('../foundry-module/dezremon-wiki-sync/scripts/html-cleaner.mjs')
const {
  buildEntityTree, buildPlayerSafeDataset, buildSingleEntitySharePayload, filterEntities, renderChatCardHtml, renderEntityHtml,
} = await import('../foundry-module/dezremon-wiki-sync/scripts/renderer.mjs')
const {
  buildFoundryUpdatePlan, detectDocumentDescriptionTarget, mergeSyncedHtml,
} = await import('../foundry-module/dezremon-wiki-sync/scripts/foundry-apply.mjs')
const {
  buildAbilityRuleElements, compilePf2eNpcToFoundryActor,
} = await import('../foundry-module/dezremon-wiki-sync/scripts/pf2e-npc-import.mjs')
const {
  RING_CY, RING_OUTER_R, computeAutoTokenFrame, decodeManualMaskRle, encodeManualMaskRle, segmentPortraitMask,
} = await import('../src/data/pf2eTokenMaker.ts')
const {
  buildCanonicalPageUrl, buildMappingOverview, extractInfoboxes, isInfoboxTemplate, isNoiseCategory,
  isSkipCategory, normalizeFandomImageUrl, planFandomImport, resolvePageType,
} = await import('../src/data/fandom/convert.ts')
const { downloadFandomImageBlob, parseFandomUrl, parsePageListInput } = await import('../src/data/fandom/api.ts')
const { parseHtmlFragment } = await import('../src/data/fandom/htmlTree.ts')
const { campaignTagIdFor, planCampaignTagReconcile } = await import('../src/data/campaignTags.ts')
const {
  campaignGenresOf, campaignPlayerCounts, campaignSystemOf, countActiveCampaignFilters, countActiveWorldFilters,
  defaultCampaignFilters, defaultWorldFilters, extractCampaignFacets, extractWorldFacets,
  filterCampaigns, filterWorlds, normalizeCatalogTags,
} = await import('../src/data/catalog.ts')
const {
  applySkinTone, EMOJI_CATEGORIES, hexToUnicode, lookupStandardEmoji, searchStandardEmojis,
  STANDARD_EMOJIS, twemojiHex, twemojiUrlFromHex, unicodeToReactionKey,
} = await import('../src/data/emojiCatalog.ts')
const {
  applyOptimisticReactionMap, buildCustomEmojiKey, buildQuickReactionKeys, computeReactionToggle,
  DEFAULT_WORLD_REACTION_SETTINGS, isAnimatedGif, isAnimatedWebp, isEmojiKeyAllowedByWorld,
  isReactionAllowedByWorld, LEGACY_HEART_KEY, MAX_REACTIONS_PER_TARGET, mergeCommentReactions,
  normalizeEmojiName, normalizeWorldReactionSettings, parseEmojiKey, pushRecentEmoji,
  reconcileOptimisticBucket, sortedReactionEntries, validateEmojiName,
} = await import('../src/data/emojiPure.ts')
const {
  clampEmojiPan, clampEmojiZoom, computeEmojiDrawRect, coverZoomFor, DEFAULT_EMOJI_CROP, nextRotation,
} = await import('../src/data/emojiCrop.ts')
const {
  TWEMOJI_SPRITE_COLS, TWEMOJI_SPRITE_INDEX, TWEMOJI_SPRITE_PATH, twemojiSpriteStyle,
} = await import('../src/data/twemojiSprite.ts')

let passed = 0
let failed = 0
function test(name, fn) {
  try {
    fn()
    passed++
    console.log('  ✓', name)
  } catch (e) {
    failed++
    console.error('  ✗', name, '\n     ', e?.message ?? e)
  }
}
async function testAsync(name, fn) {
  try {
    await fn()
    passed++
    console.log('  ✓', name)
  } catch (e) {
    failed++
    console.error('  ✗', name, '\n     ', e?.message ?? e)
  }
}

console.log('1. Ability Score Calculator (dice & stats)')
test('parseFormula handles 4d6kh3, Russian 4к6, reroll, explode, +/-', () => {
  const f1 = parseFormula('4d6kh3')
  assert.equal(f1.min, 3)
  assert.equal(f1.max, 18)
  const f2 = parseFormula('4к6dl1')
  assert.equal(f2.min, 3)
  assert.equal(f2.max, 18)
  const f3 = parseFormula('2d6+6')
  assert.equal(f3.min, 8)
  assert.equal(f3.max, 18)
  const f4 = parseFormula('4d6r1kh3')
  assert.equal(f4.min, 6)
  assert.equal(f4.max, 18)
  const f5 = parseFormula('1d6!')
  assert.equal(f5.max, Infinity)
  assert.throws(() => parseFormula('4d6r<6'), FormulaError)
  assert.throws(() => parseFormula(''), FormulaError)
})

test('rollFormula deterministic keep-highest and reroll', () => {
  const seq = [2, 6, 4, 5]
  let idx = 0
  const rng = () => seq[idx++]
  const r = rollFormula(parseFormula('4d6kh3'), rng)
  assert.equal(r.total, 15) // drops 2, keeps 6+4+5
  assert.equal(r.parts[0].dice.filter((d) => d.dropped).length, 1)
  assert.equal(r.parts[0].dice[0].dropped, true)
})

test('point buy standard, extended, and optional Sanity/Honor (+3 pts, +11 array, Honor bonus rule)', () => {
  let d = emptyData()
  assert.equal(pbBudget(d), 27)
  assert.equal(pbSpent(d), 0)
  d.pb = { ...d.pb, str: 15, dex: 14, con: 13, int: 12, wis: 10, cha: 8 }
  assert.equal(pbSpent(d), 27)
  assert.equal(pointBuyCost([15, 14, 13, 12, 10, 8]), 27)
  assert.equal(pointBuyCost([16, 8, 8, 8, 8, 8], false), null)
  assert.equal(pointBuyCost([16, 8, 8, 8, 8, 8], true), 12)

  d = toggleOptional(d, 'san', true)
  d = toggleOptional(d, 'hon', true)
  assert.equal(active(d).length, 8)
  assert.equal(pbBudget(d), 33)
  assert.equal(arrayPool(d).length, 8)
  assert.equal(arrayPool(d)[6].value, 11)
  assert.equal(arrayPool(d)[7].value, 11)

  // Standard bonuses cannot raise Honor, only custom can
  d.bonuses = [
    { id: 'b1', source: 'Раса', kind: 'p21', picks: ['str', 'hon'], custom: {} },
    { id: 'b2', source: 'Мастер', kind: 'custom', picks: [], custom: { hon: 13 } },
  ]
  const bp = bonusParts(d)
  assert.equal(bp.str[0].value, 2)
  assert.equal(bp.hon.length, 1) // only custom
  assert.equal(bp.hon[0].value, 13)
  const fin = finalScores(d)
  assert.equal(fin.str, 17)
  assert.equal(fin.hon, 21)
  assert.ok(scoreIssue('hon', 21)?.includes('Честь'))
  assert.equal(mod(17), 3)
  assert.equal(scoresLine(d, 'values'), '17 14 13 12 10 8 8 21')
})

test('array swap, rollSet with extra drop-lowest, rollMissing & restoreAttempt', () => {
  let d = emptyData()
  d.method = 'array'
  const swapped = swap(d.arrayAssign, 'str', 'a5') // swap 15 (str) and 8 (cha)
  assert.equal(swapped.str, 'a5')
  assert.equal(swapped.cha, 'a0')

  d.method = 'roll'
  d.count = 7
  const fixedRng = () => 4 // every die = 4 => 4d6kh3 = 12
  d = rollSet(d, fixedRng)
  assert.equal(d.rolls.length, 7)
  assert.equal(d.rolls.filter((r) => r.dropped).length, 1)
  assert.equal(baseScores(d).str, 12)

  d = toggleOptional(d, 'san', true)
  assert.equal(d.rollAssign.san, null)
  d = rollMissing(d, fixedRng)
  assert.ok(d.rollAssign.san)

  const prev = d.rolls.length
  d = rollSet(d, () => 5) // 15s, pushes previous to history
  assert.equal(d.history.length, 1)
  assert.equal(baseScores(d).str, 15)
  d = restoreAttempt(d, 0)
  assert.equal(d.rolls.length, prev)
  assert.equal(baseScores(d).str, 12)
})

console.log('\n2. PF2e Remaster Bulk, Containers & Encumbrance')
const mockCatalog = new Map([
  ['sword', { id: 'sword', type: 'weapon', bulk: 1, bulkHeld: 1, bulkPer: 1, priceCp: 100, pricePer: 1, invested: false }],
  ['potion', { id: 'potion', type: 'consumable', bulk: 0.1, bulkHeld: 0.1, bulkPer: 1, priceCp: 400, pricePer: 1, invested: false }],
  ['arrows', { id: 'arrows', type: 'ammo', bulk: 0.1, bulkHeld: 0.1, bulkPer: 10, priceCp: 10, pricePer: 10, invested: false }],
  ['ring', { id: 'ring', type: 'equipment', bulk: 0, bulkHeld: 0, bulkPer: 1, priceCp: 5000, pricePer: 1, invested: true }],
  ['plate', { id: 'plate', type: 'armor', bulk: 4, bulkHeld: 5, bulkPer: 1, priceCp: 3000, pricePer: 1, invested: false }],
])

const baseChar = (overrides = {}) => ({
  id: 'c1', name: 'Test', description: '', portrait: null, level: 5, strMod: 2, bulkBonus: 0, maxInvested: 10,
  coins: { pp: 0, gp: 0, sp: 0, cp: 0, containerId: null, dropped: false },
  containers: [], inventory: [], spellLists: [], customGroups: [], createdAt: 0, updatedAt: 0,
  ...overrides,
})

test('Light bulk flooring (9L = 0B, 10L = 1B) & ammo per-10 stacking & worn vs held bulk', () => {
  const c9 = baseChar({
    inventory: [{ id: 'i1', itemId: 'potion', name: '', quantity: 9, carryType: 'worn', containerId: null, group: '', invested: false, notes: '', order: 0 }],
  })
  let s = computeCharacterBulk(c9, mockCatalog)
  assert.equal(s.totalLight, 9)
  assert.equal(s.effectiveBulk, 0)
  assert.equal(formatLight(s.totalLight, 'ru'), '9 Л')

  const c10 = baseChar({
    inventory: [
      { id: 'i1', itemId: 'potion', name: '', quantity: 9, carryType: 'worn', containerId: null, group: '', invested: false, notes: '', order: 0 },
      { id: 'i2', itemId: 'arrows', name: '', quantity: 11, carryType: 'worn', containerId: null, group: '', invested: false, notes: '', order: 1 }, // 2L!
      { id: 'i3', itemId: 'plate', name: '', quantity: 1, carryType: 'worn', containerId: null, group: '', invested: false, notes: '', order: 2 }, // 4B worn
    ],
  })
  s = computeCharacterBulk(c10, mockCatalog)
  assert.equal(s.totalLight, 51) // 9L + 2L + 40L
  assert.equal(s.effectiveBulk, 5)
  assert.equal(s.encumberedAt, 7) // 5 + STR 2
  assert.equal(s.maxBulk, 12) // 10 + STR 2
  assert.equal(s.status, 'ok')

  // Same plate held instead of worn => 5B instead of 4B!
  c10.inventory[2].carryType = 'held'
  s = computeCharacterBulk(c10, mockCatalog)
  assert.equal(s.totalLight, 61)
  assert.equal(s.effectiveBulk, 6)
})

test('Backpack ignores 2B only when worn, max 1 worn backpack, Spacious Pouch ignores 25B even held, extradim nesting warns', () => {
  const c = baseChar({
    containers: [
      { id: 'bp1', itemId: null, name: 'Backpack', carryType: 'worn', parentContainerId: null, bulk: 0, bulkHeld: 0.1, capacity: 4, ignored: 2, extradimensional: false, order: 0 },
      { id: 'sp1', itemId: null, name: 'Spacious Pouch I', carryType: 'held', parentContainerId: null, bulk: 1, bulkHeld: 1, capacity: 25, ignored: 25, extradimensional: true, order: 1 },
      { id: 'camp', itemId: null, name: 'Camp Chest', carryType: 'dropped', parentContainerId: null, bulk: 2, bulkHeld: 2, capacity: 8, ignored: 0, extradimensional: false, order: 2 },
    ],
    inventory: [
      { id: 's1', itemId: 'sword', name: '', quantity: 3, carryType: 'stowed', containerId: 'bp1', group: '', invested: false, notes: '', order: 0 }, // 3B in bp1 -> 2B ignored -> +1B
      { id: 's2', itemId: 'sword', name: '', quantity: 20, carryType: 'stowed', containerId: 'sp1', group: '', invested: false, notes: '', order: 1 }, // 20B in sp1 -> 20B ignored -> +1B (own)
      { id: 's3', itemId: 'sword', name: '', quantity: 8, carryType: 'stowed', containerId: 'camp', group: '', invested: false, notes: '', order: 2 }, // dropped -> 0B!
    ],
  })
  let s = computeCharacterBulk(c, mockCatalog)
  assert.equal(s.byContainer.bp1.contributedLight, 10) // 0 own + (30 - 20)
  assert.equal(s.byContainer.sp1.contributedLight, 10) // 10 own + (200 - 200)
  assert.equal(s.byContainer.camp.contributedLight, 0)
  assert.equal(s.effectiveBulk, 2)
  assert.equal(s.warnings.length, 0)

  // If backpack is held instead of worn, it does NOT ignore 2B and adds its 0.1 held bulk!
  c.containers[0].carryType = 'held'
  s = computeCharacterBulk(c, mockCatalog)
  assert.equal(s.byContainer.bp1.contributedLight, 31) // 1 own + 30 contents

  // Extradimensional inside extradimensional warns!
  c.containers.push({ id: 'sp2', itemId: null, name: 'Spacious Pouch II', carryType: 'stowed', parentContainerId: 'sp1', bulk: 1, bulkHeld: 1, capacity: 50, ignored: 50, extradimensional: true, order: 3 })
  s = computeCharacterBulk(c, mockCatalog)
  assert.equal(s.byContainer.sp2.extraDimNestWarning, true)
  assert.ok(s.warnings.some((w) => w.includes('экстрапространственный')))
})

test('Coins bulk (1000 coins = 1B floored) and wealth calculation', () => {
  const c = baseChar({ coins: { pp: 10, gp: 990, sp: 0, cp: 0, containerId: null, dropped: false } })
  const s = computeCharacterBulk(c, mockCatalog)
  assert.equal(s.totalCoinsCount, 1000)
  assert.equal(s.coinsLight, 10)
  assert.equal(s.effectiveBulk, 1)
  assert.equal(formatPriceCp(s.coinsValueCp, 'ru'), '1\u00A0090 зм')
})

console.log('\n3. PF2e Remaster Spellcasting')
test('Spell attack, DC, proficiency (Untrained = 0 no level!), auto-heighten, and class slot presets', () => {
  assert.equal(proficiencyBonus(5, 0), 0)
  assert.equal(proficiencyBonus(5, 1), 7)
  assert.equal(proficiencyBonus(7, 2), 11)
  assert.equal(proficiencyBonus(19, 4), 27)
  assert.equal(autoRank(1), 1)
  assert.equal(autoRank(2), 1)
  assert.equal(autoRank(3), 2)
  assert.equal(autoRank(19), 10)

  const st = computeSpellStats(7, {
    id: 'e1', name: 'Wiz', castingType: 'prepared', tradition: 'arcane', keyAttr: 'int', keyMod: 4,
    proficiency: 2, bonusAttack: 1, bonusDc: 0, slotsMax: {}, slotsUsed: {}, spells: [],
  })
  assert.equal(st.attack, 16) // 7+4 + 4 + 1
  assert.equal(st.dc, 25) // 10 + 7+4 + 4

  const wiz = PF2E_CLASS_PRESETS.find((p) => p.id === 'wizard')
  assert.deepEqual(wiz.slotsForLevel(5), { 1: 4, 2: 4, 3: 3 })
  assert.deepEqual(wiz.slotsForLevel(20), { 1: 4, 2: 4, 3: 4, 4: 4, 5: 4, 6: 4, 7: 4, 8: 4, 9: 4, 10: 1 })
  assert.equal(wiz.proficiencyForLevel(19), 4)

  // Impossible Magic (2026): Magus & Summoner keep ALL lower-rank slots (1-9) and scale Expert 9 / Master 17
  const magus = PF2E_CLASS_PRESETS.find((p) => p.id === 'magus')
  assert.deepEqual(magus.slotsForLevel(1), { 1: 1 })
  assert.deepEqual(magus.slotsForLevel(7), { 1: 2, 2: 2, 3: 2, 4: 1 })
  assert.deepEqual(magus.slotsForLevel(20), { 1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 6: 2, 7: 2, 8: 2, 9: 2 })
  assert.equal(magus.proficiencyForLevel(8), 1)
  assert.equal(magus.proficiencyForLevel(9), 2)
  assert.equal(magus.proficiencyForLevel(17), 3)
  assert.equal(magus.proficiencyForLevel(20), 3)

  const summoner = PF2E_CLASS_PRESETS.find((p) => p.id === 'summoner')
  assert.deepEqual(summoner.slotsForLevel(8), { 1: 2, 2: 2, 3: 2, 4: 2 })
  assert.equal(summoner.proficiencyForLevel(17), 3)

  // Necromancer (Impossible Magic 2026) & Psychic (Dark Archive Remastered 2026)
  const necro = PF2E_CLASS_PRESETS.find((p) => p.id === 'necromancer')
  assert.deepEqual(necro.slotsForLevel(19), { 1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 6: 2, 7: 2, 8: 2, 9: 2, 10: 1 })
  assert.equal(necro.proficiencyForLevel(19), 4)
  const psychic = PF2E_CLASS_PRESETS.find((p) => p.id === 'psychic')
  assert.equal(psychic.slotsForLevel(19)[10], 1)
  assert.equal(psychic.slotsForLevel(20)[10], 2)

  // Animist dual slots (War of Immortals)
  const animPrep = PF2E_CLASS_PRESETS.find((p) => p.id === 'animist-prep')
  const animApp = PF2E_CLASS_PRESETS.find((p) => p.id === 'animist-apparition')
  assert.equal(animPrep.slotsForLevel(19)[10], undefined)
  assert.deepEqual(animApp.slotsForLevel(10), { 1: 2, 2: 2, 3: 2, 4: 1, 5: 1 })
  assert.deepEqual(animApp.slotsForLevel(19), { 1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 6: 2, 7: 2, 8: 2, 9: 1, 10: 1 })

  // Cleric Warpriest, Divine Font & Archetype Breadth
  const warpriest = PF2E_CLASS_PRESETS.find((p) => p.id === 'cleric-warpriest')
  assert.equal(warpriest.proficiencyForLevel(10), 1)
  assert.equal(warpriest.proficiencyForLevel(11), 2)
  assert.equal(warpriest.proficiencyForLevel(19), 3)
  const font = PF2E_CLASS_PRESETS.find((p) => p.id === 'cleric-font')
  assert.deepEqual(font.slotsForLevel(1), { 1: 4 })
  assert.deepEqual(font.slotsForLevel(5), { 3: 5 })
  assert.deepEqual(font.slotsForLevel(15), { 8: 6 })
  const archB = PF2E_CLASS_PRESETS.find((p) => p.id === 'archetype-prep-breadth')
  assert.deepEqual(archB.slotsForLevel(12), { 1: 2, 2: 2, 3: 1, 4: 1 })
  assert.equal(archB.proficiencyForLevel(12), 2)
  assert.equal(archB.proficiencyForLevel(18), 3)
})

console.log('\n4. Static PF2e Dataset Integrity (public/data/pf2e/ & public/icons/pf2e/)')
test('All spells & items exist with 100% RU+EN, Feybound+Impossible Magic, clean UUID cross-links, and Foundry icons', () => {
  const dir = path.join(process.cwd(), 'public/data/pf2e')
  const iconsDir = path.join(process.cwd(), 'public/icons/pf2e')
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'))
  const spells = JSON.parse(fs.readFileSync(path.join(dir, 'spells-index.json'), 'utf8'))
  const items = JSON.parse(fs.readFileSync(path.join(dir, 'items-index.json'), 'utf8'))
  const sRu = JSON.parse(fs.readFileSync(path.join(dir, 'spells-desc-ru.json'), 'utf8'))
  const sEn = JSON.parse(fs.readFileSync(path.join(dir, 'spells-desc-en.json'), 'utf8'))
  const iRu = JSON.parse(fs.readFileSync(path.join(dir, 'items-desc-ru.json'), 'utf8'))
  const iEn = JSON.parse(fs.readFileSync(path.join(dir, 'items-desc-en.json'), 'utf8'))

  assert.equal(spells.length, meta.spellCount)
  assert.equal(items.length, meta.itemCount)
  assert.ok(spells.length >= 2000, 'Expected >= 2000 spells')
  assert.ok(items.length >= 6000, 'Expected >= 6000 items')

  // Verify Nov 2026 Pathfinder Feybound & Impossible Magic content is included
  assert.ok(spells.filter((s) => s.pub === 'Pathfinder Feybound').length >= 18, 'Expected >= 18 Feybound spells')
  assert.ok(items.filter((i) => i.pub === 'Pathfinder Feybound').length >= 45, 'Expected >= 45 Feybound items')
  assert.ok(spells.filter((s) => s.pub === 'Pathfinder Impossible Magic').length >= 300, 'Expected >= 300 Impossible Magic spells')
  assert.ok(items.filter((i) => i.pub === 'Pathfinder Impossible Magic').length >= 300, 'Expected >= 300 Impossible Magic items')

  const hasCyr = (s) => typeof s === 'string' && /[а-яёА-ЯЁ]/.test(s)
  const badSpells = spells.filter((s) => !hasCyr(s.ru) || (sEn[s.id]?.trim() && !hasCyr(sRu[s.id])))
  assert.equal(badSpells.length, 0, `Spells missing RU: ${badSpells.map((s) => s.en).slice(0, 5)}`)

  const badItems = items.filter((it) => !hasCyr(it.ru) || (iEn[it.id]?.trim() && !hasCyr(iRu[it.id])))
  assert.equal(badItems.length, 0, `Items missing RU: ${badItems.map((it) => it.en).slice(0, 5)}`)

  // Verify every trait on every spell & item is in meta.traits with RU label
  for (const s of spells) for (const t of s.traits) assert.ok(hasCyr(meta.traits[t]?.ru), `Missing RU trait: ${t}`)
  for (const it of items) for (const t of it.traits) assert.ok(hasCyr(meta.traits[t]?.ru), `Missing RU trait: ${t}`)

  // Verify ZERO raw @UUID[...] remain and all @SpellLink/@ItemLink point to valid IDs
  const spellIdSet = new Set(spells.map((s) => s.id))
  const itemIdSet = new Set(items.map((i) => i.id))
  let spellLinksCount = 0
  let itemLinksCount = 0
  for (const [label, dict] of [['sEn', sEn], ['sRu', sRu], ['iEn', iEn], ['iRu', iRu]]) {
    for (const [id, text] of Object.entries(dict)) {
      assert.ok(!/@UUID\[/i.test(text), `Raw @UUID remained in ${label}:${id}`)
      assert.ok(!/@Embed\[/i.test(text), `Raw @Embed remained in ${label}:${id}`)
      for (const m of text.matchAll(/@SpellLink\[([^\]]+)\]\{[^}]+\}/g)) {
        assert.ok(spellIdSet.has(m[1]), `Broken @SpellLink[${m[1]}] in ${label}:${id}`)
        spellLinksCount++
      }
      for (const m of text.matchAll(/@ItemLink\[([^\]]+)\]\{[^}]+\}/g)) {
        assert.ok(itemIdSet.has(m[1]), `Broken @ItemLink[${m[1]}] in ${label}:${id}`)
        itemLinksCount++
      }
    }
  }
  assert.ok(spellLinksCount > 5000, `Expected > 5000 resolved spell cross-links, got ${spellLinksCount}`)
  assert.ok(itemLinksCount > 500, `Expected > 500 resolved item cross-links, got ${itemLinksCount}`)

  // Explicitly verify Shield (Щит) has no raw Foundry effect IDs
  const shield = spells.find((s) => s.en === 'Shield')
  assert.ok(shield, 'Shield spell must exist')
  assert.ok(!sRu[shield.id].includes('Jemq5UknGdMO7b73'), 'Shield RU must not contain Jemq5UknGdMO7b73')
  assert.ok(!sRu[shield.id].includes('QF6RDlCoTvkVHRo4'), 'Shield RU must not contain QF6RDlCoTvkVHRo4')

  // Verify every spell and item has a valid icon file on disk under public/icons/pf2e/
  const checkedImgs = new Set()
  for (const s of spells) {
    assert.ok(s.img, `Spell missing img: ${s.en}`)
    if (!checkedImgs.has(s.img)) {
      assert.ok(fs.existsSync(path.join(iconsDir, s.img)), `Missing spell icon file: ${s.img}`)
      checkedImgs.add(s.img)
    }
  }
  for (const it of items) {
    assert.ok(it.img, `Item missing img: ${it.en}`)
    if (!checkedImgs.has(it.img)) {
      assert.ok(fs.existsSync(path.join(iconsDir, it.img)), `Missing item icon file: ${it.img}`)
      checkedImgs.add(it.img)
    }
  }
})

console.log('\n5. PF2e Formula Parser, Dice Roller & Expected-Average Indicator')
test('Evaluates complex Foundry PF2e math, multi-component damage, average & deviation verdict', () => {
  // User-reported formula: (@item.rank -2)d6[void]
  const c4 = compilePf2eFormula('(@item.rank -2)d6[void]', { rank: 4, baseRank: 4 })
  assert.ok(c4)
  assert.equal(c4.displayExpr, '2d6')
  assert.deepEqual(c4.components[0].types, ['void'])
  assert.equal(c4.min, 2)
  assert.equal(c4.max, 12)
  assert.equal(c4.avg, 7)

  const c6 = compilePf2eFormula('(@item.rank -2)d6[void]', { rank: 6, baseRank: 4 })
  assert.equal(c6.displayExpr, '4d6')
  assert.equal(c6.avg, 14)

  // Nested floor / ternary / multi-component / scaled flat
  const fw = compilePf2eFormula('(1+(floor((@item.rank -2)/2)))d4[persistent,fire]', { rank: 6, baseRank: 2 })
  assert.equal(fw.displayExpr, '3d4')
  assert.equal(fw.avg, 7.5)

  const multi = compilePf2eFormula('2d8[piercing],2d4[slashing]|options:area-damage')
  assert.equal(multi.components.length, 2)
  assert.equal(multi.min, 4)
  assert.equal(multi.max, 24)
  assert.equal(multi.avg, 14)

  const tern = compilePf2eFormula('(ternary(gte(@item.level,8),3,ternary(gte(@item.level,6),2,1)))d6[persistent,spirit]', { level: 8 })
  assert.equal(tern.displayExpr, '3d6')
  assert.equal(tern.avg, 10.5)

  const flatScaled = compilePf2eFormula('(@item.rank -2)*2[electricity]', { rank: 5, baseRank: 3 })
  assert.equal(flatScaled.hasDice, false)
  assert.equal(flatScaled.avg, 6)

  const heal = compilePf2eFormula('((@item.level)d6+(@item.level)*4)[vitality,healing]', { level: 3 })
  assert.equal(heal.displayExpr, '3d6 + 12')
  assert.equal(heal.avg, 22.5)

  // Roll deviation verdicts (deterministic RNG)
  const rMax = executePf2eRoll(c6, () => 6) // 24 vs avg 14
  assert.equal(rMax.total, 24)
  assert.equal(rMax.diff, 10)
  assert.equal(rMax.verdict, 'great')

  const rAvg = executePf2eRoll(c6, () => 3.5) // rounds to 4 -> 16 vs 14 -> high; test exact 2d6 = 7
  const rExact = executePf2eRoll(c4, (() => { let i = 0; return () => [3, 4][i++] })())
  assert.equal(rExact.total, 7)
  assert.equal(rExact.diff, 0)
  assert.equal(rExact.verdict, 'avg')

  const rMin = executePf2eRoll(c6, () => 1) // 4 vs avg 14
  assert.equal(rMin.total, 4)
  assert.equal(rMin.verdict, 'poor')
  assert.ok(rAvg.total > 0)
  assert.equal(evalPf2eMath('ceil(5/2) + max(2, 4)'), 7)
})

test('100% of all @Damage[...] and [[/r ...]] formulas across all 8,041 spells & items compile cleanly', () => {
  const dir = path.join(process.cwd(), 'public/data/pf2e')
  const spells = JSON.parse(fs.readFileSync(path.join(dir, 'spells-index.json'), 'utf8'))
  const items = JSON.parse(fs.readFileSync(path.join(dir, 'items-index.json'), 'utf8'))
  const spMap = new Map(spells.map((s) => [s.id, s]))
  const itMap = new Map(items.map((i) => [i.id, i]))
  let total = 0
  const failed = []

  for (const [f, isSpell] of [['spells-desc-en.json', true], ['spells-desc-ru.json', true], ['items-desc-en.json', false], ['items-desc-ru.json', false]]) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
    for (const [id, txt] of Object.entries(d)) {
      const m = isSpell ? spMap.get(id) : itMap.get(id)
      const ctx = isSpell
        ? { rank: Math.max(1, m?.baseRank || 1), baseRank: Math.max(1, m?.baseRank || 1), level: Math.max(1, m?.baseRank || 1), actorLevel: Math.max(1, (m?.baseRank || 1) * 2 - 1) }
        : { level: m?.level || 1, rank: Math.max(1, Math.ceil((m?.level || 1) / 2)), actorLevel: Math.max(1, m?.level || 1), diceNum: m?.diceNum || 1, dmgType: m?.dmgType || undefined }

      let idx = 0
      while ((idx = txt.indexOf('@Damage[', idx)) !== -1) {
        let i = idx + 8
        let depth = 1
        while (i < txt.length && depth > 0) {
          if (txt[i] === '[') depth++
          else if (txt[i] === ']') depth--
          i++
        }
        const inner = txt.slice(idx + 8, i - 1)
        total++
        if (!compilePf2eFormula(inner, ctx)) failed.push(`${f}:${m?.en}:${inner}`)
        idx = i
      }

      let ridx = 0
      while ((ridx = txt.indexOf('[[/', ridx)) !== -1) {
        const mc = /^\[\[\/(r|roll|gmr|br|gr)\s+/i.exec(txt.slice(ridx))
        if (!mc) { ridx += 3; continue }
        const close = txt.indexOf(']]', ridx + mc[0].length)
        if (close === -1) break
        const inner = txt.slice(ridx + mc[0].length, close)
        total++
        if (!compilePf2eFormula(inner, ctx)) failed.push(`${f}:${m?.en}:[[/r ${inner}]]`)
        ridx = close + 2
      }
    }
  }
  assert.ok(total > 5000, `Expected > 5000 formulas, got ${total}`)
  assert.equal(failed.length, 0, `Uncompiled formulas (${failed.length}): ${failed.slice(0, 10).join(' | ')}`)
})

test('Heightened spell calculator scales interval damage, fixed tiers, area, and prose overrides accurately', () => {
  const spells = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/data/pf2e/spells-index.json'), 'utf8'))

  const fb = spells.find((s) => s.en === 'Fireball')
  assert.ok(fb?.scaling?.baseDamage?.length)
  const fb3 = computeHeightenedSpell(fb, 3)
  assert.equal(fb3.compiled.displayExpr, '6d6')
  assert.equal(fb3.compiled.avg, 21)
  const fb5 = computeHeightenedSpell(fb, 5)
  assert.equal(fb5.compiled.displayExpr, '10d6')
  assert.equal(fb5.compiled.avg, 35)
  assert.equal(fb5.baseOverrides['6d6'], '10d6')

  const ea = spells.find((s) => s.en === 'Electric Arc')
  const ea4 = computeHeightenedSpell(ea, 4)
  assert.equal(ea4.compiled.displayExpr, '5d4')
  assert.equal(ea4.compiled.avg, 12.5)
  assert.equal(ea4.baseOverrides['2d4'], '5d4')

  const dl = spells.find((s) => s.en === 'Darklight')
  const dl10 = computeHeightenedSpell(dl, 10)
  assert.equal(dl10.compiled.displayExpr, '3d6 + 3d6')
  assert.equal(dl10.compiled.avg, 21)

  const ew = spells.find((s) => s.en === 'Establish Ward')
  const ewBase = computeHeightenedSpell(ew, ew.baseRank)
  const ewPlus2 = computeHeightenedSpell(ew, ew.baseRank + 2)
  assert.equal(ewPlus2.areaVal, (ewBase.areaVal ?? 0) + 5)
})

console.log('\n6. Music Room Import/Export & Watch2Gether Exporter')
test('Parses W2G export JSON (multiple playlists, start timestamps, URL-only titles, skipped non-YT, thumb fallback)', () => {
  const sample = JSON.stringify({
    format: 'dezremon-room-export',
    version: 1,
    source: 'w2g',
    exportedAt: '2026-12-18T00:00:00.000Z',
    roomName: 'Царица Ахонская',
    playlists: [
      {
        name: 'Боевка (эпик)',
        items: [
          { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'Great One Nightmare', start: 42 },
          { url: 'https://youtu.be/WBkT-cTqOFI?si=abc123', title: 'https://youtu.be/WBkT-cTqOFI?si=abc123' },
          { url: '', title: 'From Thumb Only', thumb: 'https://i.ytimg.com/vi/jNQXAC9IVRw/mqdefault.jpg' },
          { url: 'https://soundcloud.com/artist/track', title: 'SC Track' },
        ],
      },
      {
        name: 'Таверна [>>]',
        items: [
          { url: 'https://music.youtube.com/watch?v=9bZkp7q19f0', title: 'Tavern Theme', start: '1:15' },
        ],
      },
    ],
  })

  const res = parseRoomImport(sample)
  assert.equal(res.source, 'Watch2Gether')
  assert.equal(res.roomName, 'Царица Ахонская')
  assert.equal(res.playlists.length, 2)
  assert.equal(res.playlists[0].name, 'Боевка (эпик)')
  assert.equal(res.playlists[0].items.length, 3)
  assert.equal(res.playlists[0].items[0].videoId, 'dQw4w9WgXcQ')
  assert.equal(res.playlists[0].items[0].start, 42)
  // URL-like title should be cleared so YouTube metadata can fill the real title
  assert.equal(res.playlists[0].items[1].videoId, 'WBkT-cTqOFI')
  assert.equal(res.playlists[0].items[1].title, '')
  // Thumbnail fallback recovers videoId
  assert.equal(res.playlists[0].items[2].videoId, 'jNQXAC9IVRw')
  assert.equal(res.playlists[0].items[2].title, 'From Thumb Only')
  // Non-YouTube tracked in skipped
  assert.equal(res.playlists[0].skipped.length, 1)
  assert.equal(res.playlists[0].skipped[0].url, 'https://soundcloud.com/artist/track')
  // W2G queue marker stripped, MM:SS start parsed
  assert.equal(res.playlists[1].name, 'Таверна')
  assert.equal(res.playlists[1].items[0].start, 75)
  assert.equal(res.totalItems, 4)
  assert.equal(res.totalSkipped, 1)
})

test('Parses Watch2Gether Helper map JSON, raw playlist_items array, M3U, HTML, and multi-section text', () => {
  // 1. Dictionary JSON (Watch2Gether Helper style)
  const dictRes = parseRoomImport(JSON.stringify({
    'Город': [{ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'City' }],
    'Лес': ['https://youtu.be/jNQXAC9IVRw'],
  }))
  assert.equal(dictRes.playlists.length, 2)
  assert.equal(dictRes.playlists[0].name, 'Город')
  assert.equal(dictRes.playlists[1].items[0].videoId, 'jNQXAC9IVRw')

  // 2. Raw W2G /playlist_items array (with numeric internal id, NOT videoId)
  const rawArr = parseRoomImport(JSON.stringify([
    { id: 987654, url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'Boss', start: 0 },
  ]), 'Боссы')
  assert.equal(rawArr.playlists.length, 1)
  assert.equal(rawArr.playlists[0].name, 'Боссы')
  assert.equal(rawArr.playlists[0].items[0].videoId, 'dQw4w9WgXcQ')
  assert.equal(rawArr.playlists[0].items[0].start, undefined)

  // 3. M3U
  const m3u = '#EXTM3U\n#PLAYLIST:Подземелье\n#EXTINF:245,Dungeon Ambience\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ\n#EXTINF:120,Vimeo Clip\nhttps://vimeo.com/123456\n'
  const m3uRes = parseRoomImport(m3u)
  assert.equal(m3uRes.source, 'M3U')
  assert.equal(m3uRes.playlists[0].name, 'Подземелье')
  assert.equal(m3uRes.playlists[0].items[0].duration, 245)
  assert.equal(m3uRes.playlists[0].items[0].title, 'Dungeon Ambience')
  assert.equal(m3uRes.totalSkipped, 1)

  // 4. HTML
  const html = '<html><head><title>W2G Backup</title></head><body><h2>Бой</h2><a href="https://youtu.be/dQw4w9WgXcQ">Fight &amp; Glory</a><h2>Мир</h2><a href="https://www.youtube.com/watch?v=jNQXAC9IVRw">Peace</a></body></html>'
  const htmlRes = parseRoomImport(html)
  assert.equal(htmlRes.source, 'HTML')
  assert.equal(htmlRes.playlists.length, 2)
  assert.equal(htmlRes.playlists[0].items[0].title, 'Fight & Glory')

  // 5. Plain text with section headings
  const txt = '## Таверна\nСпокойная музыка | https://youtu.be/dQw4w9WgXcQ\n## Бой\nhttps://www.youtube.com/watch?v=jNQXAC9IVRw\n'
  const txtRes = parseRoomImport(txt)
  assert.equal(txtRes.playlists.length, 2)
  assert.equal(txtRes.playlists[0].name, 'Таверна')
  assert.equal(txtRes.playlists[0].items[0].title, 'Спокойная музыка')
  assert.equal(txtRes.playlists[1].name, 'Бой')
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ')
})

test('buildRoomExport round-trips playlists, timing, and layers; chunkItemsForFirestore splits oversized arrays', () => {
  const exported = buildRoomExport(
    'Тестовая комната',
    [{
      id: 'main', name: 'Основной', order: 0, createdBy: 'u1', createdByName: 'DM', createdAt: 0, updatedAt: 0,
      items: [{ id: 'i1', videoId: 'dQw4w9WgXcQ', title: 'Track 1', duration: 210, addedBy: 'u1', addedByName: 'DM', start: 10, end: 180, rate: 1.25 }],
    }],
    [
      { id: 'main', name: 'Музыка', kind: 'main', order: 0, queue: [], current: null, playing: false, position: 0, at: 0, volume: 100, loop: 'all', shuffle: false, rev: 0, updatedAt: 0, updatedBy: 'u1' },
      { id: 'l1', name: 'Дождь', kind: 'layer', order: 1, queue: [{ id: 'i2', videoId: 'jNQXAC9IVRw', title: 'Rain', duration: 3600, addedBy: 'u1', addedByName: 'DM' }], current: 'i2', playing: true, position: 0, at: 0, volume: 45, loop: 'one', shuffle: false, rev: 0, updatedAt: 0, updatedBy: 'u1' },
    ],
  )
  const roundTripped = parseRoomImport(JSON.stringify(exported))
  assert.equal(roundTripped.source, 'Delve')
  assert.equal(roundTripped.roomName, 'Тестовая комната')
  assert.equal(roundTripped.playlists[0].items[0].start, 10)
  assert.equal(roundTripped.playlists[0].items[0].end, 180)
  assert.equal(roundTripped.playlists[0].items[0].rate, 1.25)
  assert.equal(roundTripped.layers.length, 1)
  assert.equal(roundTripped.layers[0].name, 'Дождь')
  assert.equal(roundTripped.layers[0].volume, 45)
  assert.equal(roundTripped.layers[0].items[0].videoId, 'jNQXAC9IVRw')

  const big = Array.from({ length: 50 }, (_, i) => ({ id: String(i), payload: 'x'.repeat(100) }))
  const chunks = chunkItemsForFirestore(big, 1200)
  assert.ok(chunks.length >= 4)
  assert.equal(chunks.reduce((s, c) => s + c.length, 0), 50)
})

test('W2G_EXPORT_SCRIPT and W2G_BOOKMARKLET_HREF parse cleanly as valid JavaScript', () => {
  // Syntax-check both the multi-line console script and the flattened bookmarklet URI
  assert.doesNotThrow(() => new Function(W2G_EXPORT_SCRIPT))
  assert.ok(W2G_BOOKMARKLET_HREF.startsWith('javascript:'))
  const decoded = decodeURIComponent(W2G_BOOKMARKLET_HREF.slice('javascript:'.length))
  assert.doesNotThrow(() => new Function(decoded))
  assert.ok(decoded.includes('w2g-api.w2g.tv'))
  assert.ok(decoded.includes('/playlist_items'))
  assert.ok(!decoded.includes('\n'))
})

test('Safe append-only dedupe preserves existing tracks and detects playlist-level & room-wide duplicates', () => {
  const existing = [
    {
      id: 'main',
      name: 'Основной',
      items: [
        { id: 'e1', videoId: 'dQw4w9WgXcQ', title: 'Custom Existing Title', duration: 212, addedBy: 'u1', addedByName: 'DM', start: 15 },
      ],
    },
    {
      id: 'p2',
      name: 'Боевка (эпик)',
      items: [
        { id: 'e2', videoId: 'jNQXAC9IVRw', title: 'Battle 1', duration: 180, addedBy: 'u1', addedByName: 'DM' },
      ],
    },
  ]

  // Incoming W2G playlists:
  // 1) "боевка (эпик)" (different case/spaces) contains existing jNQXAC9IVRw + duplicate within import + new track + track already in Основной
  // 2) "Таверна" contains track already in Основной + brand-new track
  const incoming = [
    {
      name: '  боевка   (эпик) ',
      items: [
        { videoId: 'jNQXAC9IVRw', title: 'Overwritten?', duration: 0 },
        { videoId: 'WBkT-cTqOFI', title: 'New Battle 2', duration: 0 },
        { videoId: 'WBkT-cTqOFI', title: 'Duplicate In Import', duration: 0 },
        { videoId: 'dQw4w9WgXcQ', title: 'Shared From Main', duration: 0 },
      ],
      skipped: [],
    },
    {
      name: 'Таверна',
      items: [
        { videoId: 'dQw4w9WgXcQ', title: 'Already In Main', duration: 0 },
        { videoId: '9bZkp7q19f0', title: 'Brand New Tavern', duration: 0 },
      ],
      skipped: [],
    },
  ]

  // Case-insensitive whitespace-normalized matching
  assert.equal(normalizeRoomListName(incoming[0].name), normalizeRoomListName(existing[1].name))

  // 1. Direct filterNewImportItems never mutates or includes existing videoIds
  const f = filterNewImportItems(incoming[0].items, new Set(['jNQXAC9IVRw']), true)
  assert.deepEqual(f.toAdd.map((x) => x.videoId), ['WBkT-cTqOFI', 'dQw4w9WgXcQ'])
  assert.equal(f.skippedDupes, 2)

  // 2. Preview in 'playlist' scope: merges into "Боевка (эпик)", skips jNQXAC9IVRw & intra-playlist dup WBkT-cTqOFI,
  // and flags dQw4w9WgXcQ as a cross-playlist duplicate (already in Основной)
  const prevPl = computeImportPreview(incoming, existing, { mergeByName: true, dedupeScope: 'playlist' })
  assert.equal(prevPl.rows[0].existsInRoom, true)
  assert.equal(prevPl.rows[0].willMerge, true)
  assert.equal(prevPl.rows[0].newCount, 2)
  assert.equal(prevPl.rows[0].duplicateCount, 2)
  assert.equal(prevPl.rows[0].otherPlaylistDupes, 1)
  assert.equal(prevPl.rows[1].existsInRoom, false)
  assert.equal(prevPl.rows[1].newCount, 2)
  assert.equal(prevPl.rows[1].otherPlaylistDupes, 1)
  assert.equal(prevPl.crossPlaylistDuplicates, 2)

  // 3. Preview in 'room' scope: skips dQw4w9WgXcQ across EVERY playlist too -> only WBkT-cTqOFI & 9bZkp7q19f0 are new
  const prevRoom = computeImportPreview(incoming, existing, { mergeByName: true, dedupeScope: 'room' })
  assert.equal(prevRoom.rows[0].newCount, 1)
  assert.equal(prevRoom.rows[0].duplicateCount, 3)
  assert.equal(prevRoom.rows[1].newCount, 1)
  assert.equal(prevRoom.rows[1].duplicateCount, 1)
  assert.equal(prevRoom.totalNew, 2)
  assert.equal(prevRoom.totalDuplicates, 4)

  // 4. Re-importing the exact same playlist into an existing room produces 0 new tracks
  const prevReimport = computeImportPreview(
    [{ name: 'Основной', items: [{ videoId: 'dQw4w9WgXcQ', title: 'Again', duration: 0 }], skipped: [] }],
    existing,
    { mergeByName: true, dedupeScope: 'playlist' },
  )
  assert.equal(prevReimport.totalNew, 0)
  assert.equal(prevReimport.totalDuplicates, 1)
})

console.log('\n7. Versioning, Changelog & Telegram Topic Integration')
test('RELEASES follow SemVer, stay in sync with package.json, and generate short/long news HTML', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'))
  assert.equal(APP_VERSION, pkg.version, 'APP_VERSION must match package.json version')
  assert.ok(RELEASES.length >= 10)
  const seen = new Set()
  for (const r of RELEASES) {
    assert.match(r.version, /^\d+\.\d+\.\d+$/, `Invalid SemVer: ${r.version}`)
    assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/, `Invalid date: ${r.date}`)
    assert.ok(!seen.has(r.version), `Duplicate version: ${r.version}`)
    seen.add(r.version)
    assert.ok(r.short.length > 0 && r.long.length > 0)
  }
  assert.equal(releaseByVersion('v' + APP_VERSION)?.version, APP_VERSION)

  const singleShort = buildNewsHtmlFromReleases([APP_VERSION], 'short')
  assert.ok(singleShort.suggestedTitle.includes(`v${APP_VERSION}`))
  assert.ok(singleShort.html.includes('<ul><li><p>'))

  const multiLong = buildNewsHtmlFromReleases(['1.3.0', APP_VERSION], 'long')
  assert.ok(multiLong.suggestedTitle.includes('1.3.0') && multiLong.suggestedTitle.includes(APP_VERSION))
  assert.ok(multiLong.html.includes(`<h3>v${APP_VERSION}`))
  assert.ok(multiLong.html.includes('<h3>v1.3.0'))
})

test('Telegram topic link parser, HTML converter, and strict topic validation', () => {
  const priv = parseTelegramTopicLink('https://t.me/c/2145678901/42/155')
  assert.deepEqual(priv, { chatId: '-1002145678901', topicId: 42 })

  const pub = parseTelegramTopicLink('https://t.me/dezremon_group/17/88')
  assert.deepEqual(pub, { chatId: '@dezremon_group', topicId: 17 })

  const qThread = parseTelegramTopicLink('https://t.me/c/2145678901/155?thread=42')
  assert.deepEqual(qThread, { chatId: '-1002145678901', topicId: 42 })

  const webLink = parseTelegramTopicLink('https://web.telegram.org/a/#-1002145678901_42')
  assert.deepEqual(webLink, { chatId: '-1002145678901', topicId: 42 })

  const discovered = extractTelegramTopicsFromUpdates([
    {
      message: {
        date: 1700000100,
        text: '/ping',
        is_topic_message: true,
        message_thread_id: 42,
        chat: { id: -1002145678901, title: 'Дезремон', type: 'supergroup', is_forum: true },
        reply_to_message: { forum_topic_created: { name: 'Новости вики' } },
      },
    },
  ])
  assert.equal(discovered.length, 1)
  assert.equal(discovered[0].chatId, '-1002145678901')
  assert.equal(discovered[0].topicId, 42)
  assert.equal(discovered[0].topicName, 'Новости вики')

  assert.equal(parseTelegramTopicLink('https://example.com/foo'), null)

  assert.equal(cleanBotToken(' 123456:AAH_abc '), '123456:AAH_abc')
  assert.equal(cleanBotToken('bot123456:AAH_abc'), '123456:AAH_abc')

  // Strict validation requires botToken + group chatId + positive integer topicId
  assert.ok(validateTelegramConfig({ botToken: '', chatId: '-100123', topicId: 5, enabledByDefault: true, includeSiteLink: true }))
  assert.ok(validateTelegramConfig({ botToken: '123:ABC', chatId: '12345', topicId: 5, enabledByDefault: true, includeSiteLink: true }))
  assert.ok(validateTelegramConfig({ botToken: '123:ABC', chatId: '-100123', topicId: null, enabledByDefault: true, includeSiteLink: true }))
  assert.ok(validateTelegramConfig({ botToken: '123:ABC', chatId: '-100123', topicId: 0, enabledByDefault: true, includeSiteLink: true }))
  assert.equal(validateTelegramConfig({ botToken: '123:ABC', chatId: '-100123456', topicId: 42, enabledByDefault: true, includeSiteLink: true }), null)

  const tgHtml = htmlToTelegramHtml('<h2>Обновление &amp; Фиксы</h2><p>Добавили <strong>новости</strong> и <a href="https://example.com">ссылку</a>.</p><ul><li><p>Пункт 1</p></li><li><p>Пункт &lt;2&gt;</p></li></ul><img data-image-id="svc_1" />')
  assert.ok(tgHtml.includes('<b>Обновление &amp; Фиксы</b>'))
  assert.ok(tgHtml.includes('<b>новости</b>'))
  assert.ok(tgHtml.includes('<a href="https://example.com">ссылку</a>'))
  assert.ok(tgHtml.includes('• Пункт 1'))
  assert.ok(tgHtml.includes('• Пункт &lt;2&gt;'))
  assert.ok(!tgHtml.includes('<img'))

  const formatted = formatNewsForTelegram(
    { title: 'Релиз 1.4', summary: 'Свой вводный текст от автора', html: '<p>Текст новости</p>', versions: ['1.4.0'] },
    'https://solarvonbro.github.io/dezremon-wiki/#/news/abc',
  )
  assert.ok(formatted.fullHtml.includes('<b>Релиз 1.4</b>'))
  assert.ok(formatted.fullHtml.includes('v1.4.0'))
  assert.ok(formatted.fullHtml.includes('Свой вводный текст от автора'))
  assert.ok(formatted.fullHtml.includes('Текст новости'))
  assert.ok(formatted.fullHtml.includes('https://solarvonbro.github.io/dezremon-wiki/#/news/abc'))
  assert.ok(!formatted.continuationHtml.includes('Свой вводный текст от автора'))
  assert.ok(formatted.continuationHtml.includes('Текст новости'))

  // Auto-generated excerpt matching start of body must NOT be duplicated
  assert.equal(isDistinctNewsSummary('Текст новости', '<p>Текст новости и продолжение</p>'), false)
  assert.equal(isDistinctNewsSummary('Текст новости…', '<p>Текст новости и продолжение</p>'), false)
  assert.equal(isDistinctNewsSummary('Свой анонс', '<p>Текст новости</p>'), true)
  assert.equal(isDistinctNewsSummary('Только анонс без тела', ''), true)
  const autoFormatted = formatNewsForTelegram({ title: 'Тест', summary: 'Начало текста…', html: '<p>Начало текста и подробности</p>', versions: [] })
  assert.equal(autoFormatted.fullHtml.split('Начало текста').length - 1, 1)

  const chunks = splitTelegramText('A'.repeat(2000) + '\n\n' + 'B'.repeat(2500), 3900)
  assert.equal(chunks.length, 2)
})

test('firestore.indexes.json JSON integrity and new service/room index exemptions', () => {
  const idx = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'firestore.indexes.json'), 'utf8'))
  const exemptPairs = new Set((idx.fieldOverrides ?? []).filter((f) => Array.isArray(f.indexes) && f.indexes.length === 0).map((f) => `${f.collectionGroup}.${f.fieldPath}`))
  for (const req of ['playlists.items', 'tracks.queue', 'users.avatar', 'users.avatarSource', 'profiles.photoURL', 'serviceNews.html', 'serviceImages.thumb', 'serviceImageChunks.data', 'serviceSecrets.botToken', 'pf2eCharacters.portraitSource', 'statSets.data']) {
    assert.ok(exemptPairs.has(req), `Missing index exemption in firestore.indexes.json: ${req}`)
  }
})

console.log('\n8. Foundry VTT Module (Filtering, HTML Cleaning, Search, Secrets & Packaging)')

test('Strictly excludes attribute_template, calendar, tag, dice_roll and respects world disabled/custom types', () => {
  for (const forbidden of ['attribute_template', 'calendar', 'tag', 'dice_roll']) {
    assert.ok(EXCLUDED_ENTITY_TYPES.has(forbidden))
    assert.equal(isEntityTypeAllowed(forbidden, []), false)
  }
  assert.equal(isEntityTypeAllowed('character', []), true)
  assert.equal(isEntityTypeAllowed('character', ['character']), false)

  const enabled = resolveEnabledTypes({
    disabledTypes: ['conversation', 'map'],
    customTypes: [{ key: 'c_deity', label: 'Божество', plural: 'Божества', icon: 'sun' }],
  })
  const keys = new Set(enabled.map((t) => t.key))
  assert.ok(keys.has('character') && keys.has('location') && keys.has('c_deity'))
  assert.ok(!keys.has('conversation') && !keys.has('map'))
  for (const forbidden of ['attribute_template', 'calendar', 'tag', 'dice_roll']) {
    assert.ok(!keys.has(forbidden))
  }

  // Connection key round-trip with Cyrillic world name & URL world ID parser
  const key = buildFoundryConnectionKey({ wid: 'World_123', wname: 'Дезремон', rt: 'RT_secret_token', site: 'https://solarvonbro.github.io/dezremon-wiki/' })
  const parsed = parseConnectionKey(key)
  assert.deepEqual(parsed, {
    worldId: 'World_123',
    worldName: 'Дезремон',
    refreshToken: 'RT_secret_token',
    siteUrl: 'https://solarvonbro.github.io/dezremon-wiki/',
  })
  assert.equal(parseWorldId('https://solarvonbro.github.io/dezremon-wiki/#/w/AbCd1234/entities'), 'AbCd1234')
  assert.equal(parseWorldId('AbCd1234'), 'AbCd1234')
})

test('Firestore REST decoder, HTML color/image sanitizer, and strict GM secret stripping', () => {
  const decoded = decodeFsFields({
    name: { stringValue: 'Вальдемар' },
    count: { integerValue: '42' },
    ok: { booleanValue: true },
    tags: { arrayValue: { values: [{ stringValue: 't1' }] } },
    nested: { mapValue: { fields: { isDead: { booleanValue: false } } } },
  })
  assert.deepEqual(decoded, { name: 'Вальдемар', count: 42, ok: true, tags: ['t1'], nested: { isDead: false } })

  // Rogue inline colors/fonts stripped, safe alignment & clamped wiki-img width preserved
  assert.equal(cleanInlineStyle('color: #fff; background-color: black; font-family: Comic Sans; text-align: center'), 'text-align:center')
  assert.equal(cleanInlineStyle('width: 150%; color: red', { isWikiImg: true }), 'width:100%')
  assert.equal(cleanInlineStyle('width: 5%; background: yellow', { isWikiImg: true }), 'width:20%')

  const dirty = '<p style="color: white; background-color: #000">Текст <a data-entity-id="e2">Ария</a></p><div data-secret><p>Тайна ГМа</p></div><img data-image-id="img1" width="1200" height="900" onclick="alert(1)"><script>evil()</script>'
  const forPlayers = cleanWikiHtmlForFoundry(dirty, {
    includeSecrets: false,
    stripInlineColors: true,
    resolveEntity: (id) => (id === 'e2' ? { id: 'e2', name: 'Ария', type: 'character' } : null),
    resolveImageSrc: (id) => (id === 'img1' ? 'dezremon-wiki-sync/w1/images/img1.webp' : null),
  })
  assert.ok(!forPlayers.includes('Тайна ГМа'))
  assert.ok(!forPlayers.includes('color:'))
  assert.ok(!forPlayers.includes('background-color'))
  assert.ok(!forPlayers.includes('<script'))
  assert.ok(!forPlayers.includes('onclick'))
  assert.ok(!forPlayers.includes('width="1200"'))
  assert.ok(forPlayers.includes('data-dw-entity="e2"'))
  assert.ok(forPlayers.includes('dezremon-wiki-sync/w1/images/img1.webp'))
  assert.ok(stripSecretBlocks('<p>А</p><div data-secret><div>вложенный</div>секрет</div><p>Б</p>').includes('<p>Б</p>'))
  assert.ok(!stripSecretBlocks('<p>А</p><div data-secret><div>вложенный</div>секрет</div><p>Б</p>').includes('секрет'))
})

test('Player-safe dataset, instant search with tags, hierarchy tree, chat card, and packaged module manifest', () => {
  const sample = {
    world: { id: 'w1', name: 'Дезремон', disabledTypes: [], customTypes: [] },
    siteUrl: 'https://solarvonbro.github.io/dezremon-wiki/',
    syncedAt: 1700000000000,
    tagsById: {
      t1: { id: 't1', name: 'Столица', colour: '#c9a227', visibility: 'members' },
      t2: { id: 't2', name: 'СекретКульта', colour: '#900', visibility: 'master' },
    },
    entities: [
      { id: 'l1', type: 'location', name: 'Королевство', kind: 'Регион', parentId: null, tagIds: [], aliases: [], fields: {}, attributes: [], links: [], excerpt: '', mentions: [], visibility: 'members' },
      { id: 'l2', type: 'location', name: 'Эльдарён', kind: 'Город', parentId: 'l1', tagIds: ['t1'], aliases: ['Белый Град'], fields: {}, attributes: [], links: [], excerpt: 'Древний порт', mentions: [], visibility: 'public' },
      { id: 'c1', type: 'character', name: 'Тёмный Маг', kind: 'НПС', parentId: null, tagIds: ['t1', 't2'], aliases: [], fields: {}, attributes: [], links: [], excerpt: '', mentions: [], visibility: 'master' },
    ],
    bodiesById: { l1: '<p>Описание королевства</p>', l2: '<p>Портовый город</p><div data-secret>Скрытый проход</div>', c1: '<p>Злодей</p>' },
    secretsById: { l2: { html: '<p>Портовый город</p><div data-secret>Скрытый проход</div>', attributes: [{ id: 'a1', name: 'Код', value: '777', kind: 'text' }], gmNotes: 'Ловушка у ворот' } },
    rows: { posts: [], relations: [], orgMembers: [], inventory: [], entityAbilities: [], questElements: [], timelineEras: [], timelineElements: [], mapLayers: [], mapMarkers: [], messages: [] },
    imageMetas: {},
    imagePaths: {},
  }

  // Player-safe snapshot strips master-only entity c1, secret blocks, gmNotes, private attributes, and master-only tags
  const pub = buildPlayerSafeDataset(sample)
  assert.equal(pub.entities.length, 2)
  assert.ok(!pub.entities.some((e) => e.id === 'c1'))
  assert.ok(!pub.bodiesById.l2.includes('Скрытый проход'))
  assert.deepEqual(pub.secretsById, {})
  assert.ok(pub.tagsById.t1 && !pub.tagsById.t2)

  // GM view includes secrets; player share payload strictly strips secrets even for master-only entity
  const gmHtml = renderEntityHtml(sample, 'l2', { includeSecrets: true })
  assert.ok(gmHtml.includes('Ловушка у ворот') && gmHtml.includes('Скрытый проход'))
  const share = buildSingleEntitySharePayload(sample, 'l2')
  assert.ok(share && !share.html.includes('Ловушка у ворот') && !share.html.includes('Скрытый проход'))
  const chatHtml = renderChatCardHtml(sample, 'l2')
  assert.ok(chatHtml.includes('data-dw-open-entity="l2"') && chatHtml.includes('#Столица'))

  // Search (ё == е, aliases, tags) & hierarchy tree
  assert.equal(filterEntities(sample, { query: 'эльдарен' })[0]?.id, 'l2')
  assert.equal(filterEntities(sample, { query: 'Белый Град' })[0]?.id, 'l2')
  assert.equal(filterEntities(sample, { tagIds: ['t1'], visibilityFilter: 'players' }).length, 1)
  const tree = buildEntityTree(sample.entities)
  const kingdom = tree.find((n) => n.entity.id === 'l1')
  assert.equal(kingdom?.children.length, 1)
  assert.equal(kingdom?.children[0]?.entity.id, 'l2')

  // Verify packaged public/foundry manifest & zip exist
  const manifest = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/foundry/module.json'), 'utf8'))
  assert.equal(manifest.id, 'dezremon-wiki-sync')
  assert.equal(manifest.socket, true)
  assert.ok(fs.statSync(path.join(process.cwd(), 'public/foundry/dezremon-wiki-sync.zip')).size > 5000)

  // Regression guard: FormApplication must bind this.form & never allow native submit navigation; button lives in .directory-footer
  const appsSrc = fs.readFileSync(path.join(process.cwd(), 'foundry-module/dezremon-wiki-sync/scripts/apps.mjs'), 'utf8')
  assert.ok(appsSrc.includes('this.form = $form[0]'))
  assert.ok(!appsSrc.includes('type="submit"'))
  const mainSrc = fs.readFileSync(path.join(process.cwd(), 'foundry-module/dezremon-wiki-sync/scripts/main.mjs'), 'utf8')
  assert.ok(mainSrc.includes('.directory-footer'))
  const storageSrc = fs.readFileSync(path.join(process.cwd(), 'foundry-module/dezremon-wiki-sync/scripts/storage.mjs'), 'utf8')
  assert.ok(!storageSrc.includes('globalThis.FilePicker'))
  // Regression guard: internal entity links must NEVER use <a href="#"> (Foundry Electron opens external browser)
  assert.ok(!gmHtml.includes('href="#"'))
  const rendererSrc = fs.readFileSync(path.join(process.cwd(), 'foundry-module/dezremon-wiki-sync/scripts/renderer.mjs'), 'utf8')
  assert.ok(!rendererSrc.includes('href="#"'))
})

test('Apply-to-Foundry visibility separation (PF2e NPC, Player PC, Master-only blocking, D&D5e secrets, merge)', () => {
  const ds = {
    world: { id: 'w1', name: 'Дезремон', disabledTypes: [], customTypes: [] },
    entities: [
      { id: 'cPub', type: 'character', name: 'Аврора', kind: 'NPC', parentId: null, tagIds: [], aliases: [], fields: { title: 'Леди' }, attributes: [{ id: 'a1', name: 'Рост', value: '170', kind: 'text' }], links: [], excerpt: '', mentions: [], visibility: 'members' },
      { id: 'cSec', type: 'character', name: 'Тайный Культист', kind: 'NPC', parentId: null, tagIds: [], aliases: [], fields: {}, attributes: [], links: [], excerpt: '', mentions: [], visibility: 'master' },
    ],
    bodiesById: {
      cPub: '<p>Публичная биография Авроры</p>',
      cSec: '<p>Скрытый агент</p>',
    },
    secretsById: {
      cPub: {
        html: '<p>Публичная биография Авроры</p><div data-secret><p>Секретный заговор</p></div>',
        attributes: [{ id: 'pa1', name: 'Пароль', value: 'Ночь', kind: 'text' }],
        gmNotes: 'Предаст партию в 3 акте',
      },
      cSec: { html: '<p>Скрытый агент</p><div data-secret><p>Логово под башней</p></div>', attributes: [], gmNotes: 'Босс' },
    },
    rows: { posts: [], relations: [], orgMembers: [], inventory: [], entityAbilities: [], questElements: [], timelineEras: [], timelineElements: [], mapLayers: [], mapMarkers: [], messages: [] },
    imageMetas: {},
    imagePaths: {},
  }
  const players = [{ id: 'u1', name: 'Рома', isGM: false }]

  // 1. PF2e NPC: public -> publicNotes, GM secrets -> privateNotes (strict separation)
  const pf2eNpc = { documentName: 'Actor', type: 'npc', hasPlayerOwner: false, ownership: { default: 0 }, system: { details: { publicNotes: '<p>Мои заметки</p>', privateNotes: '' } } }
  const planNpc = buildFoundryUpdatePlan(ds, 'cPub', pf2eNpc, { systemId: 'pf2e', users: players, includeSecrets: true })
  assert.equal(planNpc.blockedReason, '')
  assert.ok(planNpc.updates['system.details.publicNotes'].includes('Мои заметки'))
  assert.ok(planNpc.updates['system.details.publicNotes'].includes('Публичная биография Авроры'))
  assert.ok(!planNpc.updates['system.details.publicNotes'].includes('Секретный заговор'))
  assert.ok(!planNpc.updates['system.details.publicNotes'].includes('Предаст партию'))
  assert.ok(planNpc.updates['system.details.privateNotes'].includes('Секретный заговор'))
  assert.ok(planNpc.updates['system.details.privateNotes'].includes('Предаст партию'))
  assert.ok(planNpc.updates['system.details.privateNotes'].includes('Пароль'))

  // 2. PF2e Player-owned PC: NEVER writes GM secrets even if includeSecrets=true
  const pf2ePc = { documentName: 'Actor', type: 'character', hasPlayerOwner: true, ownership: { default: 0, u1: 3 }, system: { details: { biography: { backstory: '' } } } }
  const planPc = buildFoundryUpdatePlan(ds, 'cPub', pf2ePc, { systemId: 'pf2e', users: players, includeSecrets: true })
  assert.equal(planPc.blockedReason, '')
  assert.equal(planPc.wroteGm, false)
  assert.ok(planPc.updates['system.details.biography.backstory'].includes('Публичная биография Авроры'))
  assert.ok(!planPc.updates['system.details.biography.backstory'].includes('Секретный заговор'))
  assert.ok(!planPc.updates['system.details.biography.backstory'].includes('Предаст партию'))

  // 3. Master-only wiki entity -> PF2e NPC goes ONLY to privateNotes (publicNotes untouched!)
  const planMasterToNpc = buildFoundryUpdatePlan(ds, 'cSec', pf2eNpc, { systemId: 'pf2e', users: players })
  assert.equal(planMasterToNpc.wrotePublic, false)
  assert.equal(planMasterToNpc.wroteGm, true)
  assert.equal(planMasterToNpc.updates['system.details.publicNotes'], undefined)
  assert.ok(planMasterToNpc.updates['system.details.privateNotes'].includes('Скрытый агент'))

  // 4. Master-only wiki entity -> Player-owned PC is BLOCKED unless explicitly confirmed
  const planMasterToPcBlocked = buildFoundryUpdatePlan(ds, 'cSec', pf2ePc, { systemId: 'pf2e', users: players })
  assert.ok(planMasterToPcBlocked.blockedReason.length > 0)
  assert.deepEqual(planMasterToPcBlocked.updates, {})
  const planMasterToPcForced = buildFoundryUpdatePlan(ds, 'cSec', pf2ePc, { systemId: 'pf2e', users: players, allowMasterEntityToPublic: true })
  assert.equal(planMasterToPcForced.blockedReason, '')
  assert.ok(planMasterToPcForced.updates['system.details.biography.backstory'].includes('Скрытый агент'))
  assert.ok(!planMasterToPcForced.updates['system.details.biography.backstory'].includes('Логово под башней'))

  // 5. D&D 5e GM-only NPC wraps secrets in Foundry native <section class="secret">
  const dndNpc = { documentName: 'Actor', type: 'npc', hasPlayerOwner: false, ownership: { default: 0 }, system: { details: { biography: { value: '' } } } }
  const planDnd = buildFoundryUpdatePlan(ds, 'cPub', dndNpc, { systemId: 'dnd5e', users: players, includeSecrets: true })
  assert.ok(planDnd.updates['system.details.biography.value'].includes('<section class="secret">'))
  assert.ok(planDnd.updates['system.details.biography.value'].includes('Секретный заговор'))

  // 6. PF2e Item splits description.value and description.gm
  const pf2eItem = { documentName: 'Item', type: 'equipment', ownership: { default: 0 }, system: { description: { value: '', gm: '' } } }
  const tItem = detectDocumentDescriptionTarget(pf2eItem, 'pf2e', players)
  assert.equal(tItem.publicPath, 'system.description.value')
  assert.equal(tItem.gmPath, 'system.description.gm')

  // 7. Smart in-place merge updates synced block without duplicating or erasing user notes
  const first = mergeSyncedHtml('<p>Заметка ГМ</p>', '<div class="dw-entry dw-synced-block" data-dw-synced-entity="cPub">v1</div>', 'cPub', 'merge')
  assert.ok(first.includes('<p>Заметка ГМ</p>') && first.includes('v1'))
  const second = mergeSyncedHtml(first, '<div class="dw-entry dw-synced-block" data-dw-synced-entity="cPub">v2</div>', 'cPub', 'merge')
  assert.ok(second.includes('<p>Заметка ГМ</p>') && second.includes('v2') && !second.includes('v1'))
})

console.log('\n12. PF2e 6.12.4 NPC Studio (GM Core Tables, Reference Datasets & Admin Security)')
test('GM Core tables (-1..25), tier classification, role baselines, complexity budget & NPC model', () => {
  assert.equal(GM_CORE_TABLES.armorClass.length, 27)
  assert.equal(GM_CORE_TABLES.hitPoints.length, 27)
  assert.equal(clampNpcLevel(-10), -1)
  assert.equal(clampNpcLevel(99), 25)

  const b1 = getLevelBenchmarks(1)
  assert.equal(b1.level, 1)
  assert.equal(b1.armorClass.high, 16)
  assert.equal(b1.strikeAttack.high, 9)
  assert.equal(b1.difficultyClass.high, 17)
  assert.equal(rateNumericStat(1, 'armorClass', 16), 'high')
  assert.equal(rateNumericStat(1, 'armorClass', 19), 'extreme')
  assert.equal(rateNumericStat(1, 'armorClass', 25), 'above')
  assert.equal(rateHpStat(1, 25), 'high')
  assert.equal(rateHpStat(1, 20), 'moderate')
  assert.equal(rateHpStat(1, 15), 'low')

  const soldier = buildRoleBaseline(1, 'soldier')
  assert.equal(soldier.ac.value, 16)
  assert.equal(soldier.saves.fortitude.value, 10)
  const caster = buildRoleBaseline(5, 'caster')
  assert.ok(caster.saves.will.value > caster.saves.fortitude.value)

  const bud1 = complexityBudgetForLevel(1, false)
  assert.equal(bud1.maxAbilities, 2)
  assert.equal(bud1.maxReactions, 1)
  assert.equal(bud1.allowAura, false)
  const budBoss = complexityBudgetForLevel(12, true)
  assert.equal(budBoss.allowAura, true)
  assert.ok(budBoss.maxAbilities >= 5)

  const npc = normalizePf2eNpc(createDefaultPf2eNpc({ id: 'n1', worldId: 'w1', uid: 'u1', name: 'Капитан', level: 1 }))
  assert.equal(npc.name, 'Капитан')
  assert.equal(npc.level, 1)
  assert.ok(Array.isArray(npc.traits) && npc.traits.includes('humanoid'))
})

test('Static PF2e 6.12.4 NPC datasets (meta, glossary UUIDs, NPC Core/Monster Core) & admin-only Firestore rules', () => {
  const dir = path.join(process.cwd(), 'public/data/pf2e')
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'npc-meta.json'), 'utf8'))
  const glossary = JSON.parse(fs.readFileSync(path.join(dir, 'npc-glossary.json'), 'utf8'))
  const refs = JSON.parse(fs.readFileSync(path.join(dir, 'npc-references.json'), 'utf8'))

  assert.equal(meta.pf2eVersion, '6.12.4')
  assert.ok(meta.creatureTraits.length >= 100)
  assert.ok(meta.weaponTraits.length >= 100)
  assert.equal(meta.skills.length, 16)

  assert.ok(glossary.abilities.length >= 800)
  assert.ok(glossary.conditions.length >= 40)
  const sb = glossary.abilities.find((a) => a.slug === 'shield-block' && a.source === 'glossary')
  assert.ok(sb && sb.uuid.startsWith('Compendium.pf2e.bestiary-ability-glossary-srd.Item.'))
  assert.ok(/[а-яёА-ЯЁ]/.test(sb.nameRu))
  const rs = glossary.abilities.find((a) => a.slug === 'reactive-strike' && a.source === 'glossary')
  assert.ok(rs && rs.uuid.startsWith('Compendium.pf2e.bestiary-ability-glossary-srd.Item.'))

  assert.ok(refs.npcs.length >= 700)
  assert.ok(refs.npcs.some((n) => n.source === 'NPC Core'))
  assert.ok(refs.npcs.some((n) => n.source === 'Monster Core'))

  // Security check: pf2eNpcs must be strictly admin-only in firestore.rules and exempt from heavy indexes
  const rulesText = fs.readFileSync(path.join(process.cwd(), 'firestore.rules'), 'utf8')
  assert.ok(/match \/pf2eNpcs\/\{id\}\s*\{\s*allow read, write: if isAdmin\(\);\s*\}/.test(rulesText), 'pf2eNpcs must be admin-only in firestore.rules')
  const idxJson = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'firestore.indexes.json'), 'utf8'))
  const npcOverrides = idxJson.fieldOverrides.filter((f) => f.collectionGroup === 'pf2eNpcs')
  assert.ok(npcOverrides.length >= 15, 'pf2eNpcs heavy fields must be exempt in firestore.indexes.json')
})

test('PF2e NPC AI Agent tools, JSON extractor, and strict UUID reconciliation', () => {
  const dir = path.join(process.cwd(), 'public/data/pf2e')
  const ds = {
    meta: JSON.parse(fs.readFileSync(path.join(dir, 'npc-meta.json'), 'utf8')),
    glossary: JSON.parse(fs.readFileSync(path.join(dir, 'npc-glossary.json'), 'utf8')),
    references: JSON.parse(fs.readFileSync(path.join(dir, 'npc-references.json'), 'utf8')).npcs,
    spells: JSON.parse(fs.readFileSync(path.join(dir, 'spells-index.json'), 'utf8')),
    items: JSON.parse(fs.readFileSync(path.join(dir, 'items-index.json'), 'utf8')),
  }

  assert.equal(PF2E_AGENT_TOOL_DEFS.length, 7)
  assert.ok(DEFAULT_PF2E_NPC_SYSTEM_PROMPT.includes('get_gm_core_tables'))
  assert.ok(DEFAULT_PF2E_NPC_SYSTEM_PROMPT.includes('search_pf2e_glossary'))

  const tbl = executeAgentTool('get_gm_core_tables', { level: 1, isBoss: false }, ds)
  assert.equal(tbl.level, 1)
  assert.equal(tbl.benchmarks.armorClass.high, 16)
  assert.equal(tbl.complexityBudget.maxAbilities, 2)

  const gloss = executeAgentTool('search_pf2e_glossary', { query: 'shield block' }, ds)
  assert.ok(gloss.count >= 1)
  assert.equal(gloss.abilities[0].uuid, 'Compendium.pf2e.bestiary-ability-glossary-srd.Item.m4HQ2o5aPxjXf2kY')

  const refs = executeAgentTool('search_reference_npcs', { query: 'guard', level: 1 }, ds)
  assert.ok(refs.count >= 1)

  const conds = executeAgentTool('search_pf2e_conditions_effects', { query: 'frightened', kind: 'conditions' }, ds)
  assert.ok(conds.conditions.some((c) => c.slug === 'frightened'))

  const sp = executeAgentTool('search_pf2e_spells', { query: 'command', rank: 1 }, ds)
  assert.ok(sp.spells.some((s) => s.uuid === 'Compendium.pf2e.spells-srd.Item.aIHY2DArKFweIrpf'))

  const eq = executeAgentTool('search_pf2e_equipment', { query: 'steel shield', itemType: 'shield' }, ds)
  assert.ok(eq.items.some((i) => i.uuid === 'Compendium.pf2e.equipment-srd.Item.Yr9yCuJiAlFh3QEB'))

  const slugs = executeAgentTool('get_pf2e_allowed_slugs', { kind: 'skills' }, ds)
  assert.equal(slugs.count, 16)

  // JSON extractor handles prose + fenced JSON
  const extracted = extractAgentJson('Готово!\n```json\n{"summary":"Ок","npc":{"name":"Капитан","level":1}}\n```\nУдачи!')
  assert.equal(extracted.npc.name, 'Капитан')

  // Reconciliation: preserves links/images, recovers mangled UUID by slug, strips fake UUID with warning
  const current = {
    ...createDefaultPf2eNpc({ id: 'npc_42', worldId: 'w_demo', uid: 'u1', name: 'Старый', level: 1, entityId: 'ent_99' }),
    portraitImageId: 'img_p1',
    tokenImageId: 'img_t1',
  }
  const rec = reconcileAgentNpcOutput(
    {
      summary: 'Собран капитан рыцарей 1 ур.',
      npc: {
        name: 'Капитан рыцарей',
        level: 1,
        ac: { value: 16, details: '18 с поднятым щитом' },
        hp: { max: 24, details: '' },
        skills: { athletics: { base: 7 }, fake_skill: { base: 99 } },
        strikes: [{ name: 'Длинный меч', type: 'melee', bonus: 9, traits: ['versatile-p'], damageRolls: [{ damage: '1d8+3', damageType: 'slashing' }] }],
        abilities: [
          { name: 'Блок щитом', nameEn: 'Shield Block', slug: 'shield-block', actionType: 'reaction', category: 'defensive', compendiumUuid: 'Compendium.pf2e.wrong.Item.FAKE' },
          { name: 'Уникальный клич', actionType: 'action', actions: 1, category: 'offensive', compendiumUuid: 'Compendium.pf2e.nope.Item.NOPE', description: 'Клич.' },
        ],
        equipment: [{ name: 'Стальной щит', nameEn: 'Steel Shield', itemType: 'shield', quantity: 1 }],
      },
    },
    current,
    ds,
    { prompt: 'Сделай капитана рыцарей 1-го уровня', model: 'gemini-4-neon' },
  )
  assert.equal(rec.npc.id, 'npc_42')
  assert.equal(rec.npc.entityId, 'ent_99')
  assert.equal(rec.npc.portraitImageId, 'img_p1')
  assert.equal(rec.npc.tokenImageId, 'img_t1')
  assert.equal(rec.npc.skills.fake_skill, undefined)
  assert.equal(rec.npc.skills.athletics.base, 7)
  // Shield Block UUID recovered automatically by slug!
  assert.equal(rec.npc.abilities[0].compendiumUuid, 'Compendium.pf2e.bestiary-ability-glossary-srd.Item.m4HQ2o5aPxjXf2kY')
  // Fake unknown UUID stripped to custom ability!
  assert.equal(rec.npc.abilities[1].compendiumUuid, null)
  // Equipment auto-resolved Steel Shield UUID by name!
  assert.equal(rec.npc.equipment[0].compendiumUuid, 'Compendium.pf2e.equipment-srd.Item.Yr9yCuJiAlFh3QEB')
  assert.ok(rec.warnings.length >= 2)
})

await testAsync('Stage 3: Foundry PF2e 6.12.4 Actor compiler (UUID resolution, Aura Rule Elements, prepared slots, auto-equipped gear & privacy isolation)', async () => {
  const npc = normalizePf2eNpc({
    ...createDefaultPf2eNpc({ id: 'npc_knight', worldId: 'w_dez', uid: 'u_admin', name: 'Рыцарь-Командор', level: 5, entityId: 'ent_knight' }),
    nameEn: 'Knight Commander',
    blurb: 'Закалённый командир крепости',
    size: 'lg',
    traits: ['humanoid', 'human'],
    ac: { value: 23, details: '25 с поднятым щитом' },
    hp: { max: 85, details: '' },
    skills: { athletics: { base: 14 }, intimidation: { base: 12 } },
    lores: [{ id: 'l1', name: 'Военное дело', mod: 11 }],
    strikes: [
      {
        id: 'st1',
        name: 'Длинный меч',
        type: 'melee',
        bonus: 15,
        traits: ['versatile-p'],
        damageRolls: [{ damage: '2d8+6', damageType: 'slashing', category: '' }],
        attackEffects: ['knockdown'],
      },
      {
        id: 'st2',
        name: 'Длинный лук',
        type: 'ranged',
        bonus: 13,
        traits: ['range-increment-100'],
        damageRolls: [{ damage: '2d8+2', damageType: 'piercing', category: '' }],
        attackEffects: [],
      },
    ],
    abilities: [
      {
        id: 'ab1',
        name: 'Блок щитом',
        nameEn: 'Shield Block',
        slug: 'shield-block',
        category: 'defensive',
        actionType: 'reaction',
        actions: null,
        traits: [],
        description: '',
        compendiumUuid: 'Compendium.pf2e.bestiary-ability-glossary-srd.Item.m4HQ2o5aPxjXf2kY',
        customized: false,
        aura: null,
        rules: [],
      },
      {
        id: 'ab2',
        name: 'Аура командования',
        nameEn: 'Commanding Aura',
        slug: 'commanding-aura',
        category: 'defensive',
        actionType: 'passive',
        actions: null,
        traits: ['emotion', 'mental'],
        description: 'Враги в ауре должны пройти спасбросок Воли или стать напуганными 1.',
        compendiumUuid: null,
        customized: true,
        aura: { radius: 15, traits: ['emotion', 'mental'], save: 'will', dc: 21 },
        rules: [{ key: 'FlatModifier', selector: 'will', value: 1, type: 'status' }],
      },
    ],
    spellcasting: [
      {
        id: 'sc1',
        name: 'Божественные заклинания',
        tradition: 'divine',
        castingType: 'prepared',
        dc: 21,
        attack: 13,
        focusPoints: 1,
        slots: { 1: 2 },
        spells: [
          { id: 'sp0', name: 'Направление', nameEn: 'Guidance', rank: 0, compendiumUuid: 'Compendium.pf2e.spells-srd.Item.izcxFQFwf3woCnFs', uses: 1 },
          { id: 'sp1', name: 'Приказ', nameEn: 'Command', rank: 1, compendiumUuid: 'Compendium.pf2e.spells-srd.Item.aIHY2DArKFweIrpf', uses: 2 },
        ],
      },
    ],
    equipment: [
      { id: 'eq1', name: 'Стальной щит', nameEn: 'Steel Shield', itemType: 'shield', quantity: 1, compendiumUuid: 'Compendium.pf2e.equipment-srd.Item.Yr9yCuJiAlFh3QEB' },
      { id: 'eq2', name: 'Латы', nameEn: 'Full Plate', itemType: 'armor', quantity: 1, compendiumUuid: 'Compendium.pf2e.equipment-srd.Item.plate123' },
    ],
    tokenConfig: { ringEnabled: true, ringColor: '#c9a227', disposition: -1, scale: 1.1 },
    publicNotes: 'Публичный лор командира.',
    privateNotes: 'Секрет мастера: тайный культист.',
  })

  // Mock live Foundry compendium resolver
  const mockDocs = {
    'Compendium.pf2e.bestiary-ability-glossary-srd.Item.m4HQ2o5aPxjXf2kY': {
      _id: 'orig123456789012',
      name: 'Блок щитом',
      type: 'action',
      img: 'systems/pf2e/icons/actions/Reaction.webp',
      system: { actionType: { value: 'reaction' }, rules: [{ key: 'Note', selector: 'ac', text: 'Shield Block' }] },
    },
    'Compendium.pf2e.spells-srd.Item.aIHY2DArKFweIrpf': {
      _id: 'origspell1234567',
      name: 'Приказ',
      type: 'spell',
      img: 'systems/pf2e/icons/spells/command.webp',
      system: { level: { value: 1 }, traits: { value: ['auditory', 'linguistic', 'mental'] } },
    },
    'Compendium.pf2e.equipment-srd.Item.Yr9yCuJiAlFh3QEB': {
      _id: 'origshield123456',
      name: 'Стальной щит',
      type: 'shield',
      img: 'systems/pf2e/icons/equipment/shields/steel-shield.webp',
      system: { acBonus: 2, hardness: 5, hp: { value: 20, max: 20 } },
    },
  }

  const { actorData, stats } = await compilePf2eNpcToFoundryActor(npc, {
    portraitPath: 'dezremon-wiki-cache/w_dez/npc-art/img1.webp',
    tokenPath: 'dezremon-wiki-cache/w_dez/npc-art/tok1.webp',
    resolveCompendiumItem: async (uuid) => mockDocs[uuid] || null,
  })

  assert.equal(actorData.type, 'npc')
  assert.equal(actorData.system._migration.version, 0.935)
  assert.equal(actorData._stats.systemVersion, '6.12.4')
  assert.equal(actorData.prototypeToken.width, 2)
  assert.equal(actorData.prototypeToken.height, 2)
  assert.equal(actorData.prototypeToken.ring.enabled, true)
  assert.equal(actorData.prototypeToken.texture.src, 'dezremon-wiki-cache/w_dez/npc-art/tok1.webp')
  assert.equal(actorData.system.skills.athletics.base, 14)
  assert.equal(actorData.system.resources.focus.max, 1)
  assert.equal(actorData.flags['dezremon-wiki-sync'].npcId, 'npc_knight')
  assert.equal(actorData.flags['dezremon-wiki-sync'].entityId, 'ent_knight')

  // Every embedded item has a valid 16-char _id and ranged strikes use real pf2e melee.svg (not nonexistent bow.svg)
  for (const it of actorData.items) {
    assert.ok(typeof it._id === 'string' && it._id.length === 16, `Missing valid _id on item ${it.name}`)
    assert.ok(!String(it.img || '').endsWith('bow.svg'), `Nonexistent bow.svg icon on item ${it.name}`)
  }
  const rangedStrike = actorData.items.find((i) => i.name === 'Длинный лук')
  assert.equal(rangedStrike?.img, 'systems/pf2e/icons/default-icons/melee.svg')

  // Resolved Shield Block preserved its native Rule Element
  const sb = actorData.items.find((i) => i.name === 'Блок щитом')
  assert.ok(sb && sb.system.rules.some((r) => r.key === 'Note'))
  assert.equal(stats.resolvedAbilities, 1)
  assert.equal(stats.customAbilities, 1)
  assert.equal(stats.auras, 1)

  // Custom Aura synthesized valid Aura Rule Element + inline @Check + preserved custom FlatModifier
  const auraAb = actorData.items.find((i) => i.name === 'Аура командования')
  assert.ok(auraAb.system.traits.value.includes('aura'))
  assert.ok(auraAb.system.rules.some((r) => r.key === 'Aura' && r.radius === 15))
  assert.ok(auraAb.system.rules.some((r) => r.key === 'FlatModifier' && r.selector === 'will'))
  assert.ok(auraAb.system.description.value.includes('@Check[will|dc:21|traits:emotion,mental]'))
  assert.equal(buildAbilityRuleElements(npc.abilities[1])[0].key, 'Aura')

  // Prepared spellcasting entry wired both cantrip slot0 & rank 1 slot1 with exact spell _ids
  const scEntry = actorData.items.find((i) => i.type === 'spellcastingEntry')
  const cmdSpell = actorData.items.find((i) => i.type === 'spell' && i.name === 'Приказ')
  const guidSpell = actorData.items.find((i) => i.type === 'spell' && i.name === 'Направление')
  assert.ok(scEntry && cmdSpell && guidSpell)
  assert.equal(cmdSpell.system.location.value, scEntry._id)
  assert.equal(scEntry.system.slots.slot1.prepared.length, 2)
  assert.equal(scEntry.system.slots.slot1.prepared[0].id, cmdSpell._id)
  assert.equal(scEntry.system.slots.slot0.prepared.length, 1)
  assert.equal(scEntry.system.slots.slot0.max, 1)
  assert.equal(scEntry.system.slots.slot0.prepared[0].id, guidSpell._id)

  // Shield & armor auto-equipped
  const shield = actorData.items.find((i) => i.type === 'shield')
  const armor = actorData.items.find((i) => i.type === 'armor')
  assert.equal(shield.system.equipped.carryType, 'held')
  assert.equal(shield.system.equipped.handsHeld, 1)
  assert.equal(armor.system.equipped.carryType, 'worn')
  assert.equal(armor.system.equipped.inSlot, true)

  // Strict privacy isolation: buildPlayerSafeDataset MUST NEVER leak pf2eNpcs or pf2eNpcsAccess
  const pubDs = buildPlayerSafeDataset({
    schemaVersion: 1,
    world: { id: 'w_dez', name: 'Дезремон' },
    entities: [{ id: 'e1', type: 'character', name: 'Публичный', visibility: 'public' }],
    bodiesById: { e1: '<p>Текст</p>' },
    secretsById: { e1: { gmNotes: 'Секрет' } },
    tagsById: {},
    rows: {},
    imageMetas: {},
    imagePaths: {},
    pf2eNpcsAccess: true,
    pf2eNpcs: [npc],
  })
  assert.equal(pubDs.pf2eNpcs, undefined)
  assert.equal(pubDs.pf2eNpcsAccess, undefined)

  // Custom Foundry pack UUIDs work in Agent tools & reconciliation
  const dir = path.join(process.cwd(), 'public/data/pf2e')
  const customDs = {
    meta: JSON.parse(fs.readFileSync(path.join(dir, 'npc-meta.json'), 'utf8')),
    glossary: {
      ...JSON.parse(fs.readFileSync(path.join(dir, 'npc-glossary.json'), 'utf8')),
      abilities: [
        {
          uuid: 'Compendium.dezremon-materialy-test.abilities.Item.customAb01',
          id: 'customAb01',
          pack: 'dezremon-materialy-test.abilities',
          source: 'custom',
          slug: 'dread-banner',
          nameRu: 'Знамя Дезремона',
          nameEn: 'Dread Banner',
          category: 'defensive',
          actionType: 'passive',
          actions: null,
          traits: ['aura'],
          descRu: 'Хоумбрю способность.',
          hasRules: true,
        },
      ],
    },
    references: [],
    spells: [
      {
        id: 'customSp01',
        uuid: 'Compendium.dezremon-materialy-test.spells.Item.customSp01',
        slug: 'ash-bolt',
        ru: 'Пепельный заряд',
        en: 'Ash Bolt',
        rank: 1,
        traditions: ['arcane'],
        traits: ['fire'],
      },
    ],
    items: [
      {
        id: 'customEq01',
        uuid: 'Compendium.dezremon-materialy-test.items.Item.customEq01',
        slug: 'runic-halberd',
        ru: 'Рунная алебарда',
        en: 'Runic Halberd',
        type: 'weapon',
        level: 3,
        traits: ['reach'],
      },
    ],
  }
  const foundCustomAb = executeAgentTool('search_pf2e_glossary', { query: 'Дезремона', source: 'custom' }, customDs)
  assert.equal(foundCustomAb.abilities[0].uuid, 'Compendium.dezremon-materialy-test.abilities.Item.customAb01')
  const foundCustomSp = executeAgentTool('search_pf2e_spells', { query: 'Пепельный' }, customDs)
  assert.equal(foundCustomSp.spells[0].uuid, 'Compendium.dezremon-materialy-test.spells.Item.customSp01')
  const foundCustomEq = executeAgentTool('search_pf2e_equipment', { query: 'Рунная' }, customDs)
  assert.equal(foundCustomEq.items[0].uuid, 'Compendium.dezremon-materialy-test.items.Item.customEq01')

  const customRec = reconcileAgentNpcOutput(
    {
      summary: 'Хоумбрю проверка',
      npc: {
        name: 'Страж',
        level: 3,
        abilities: [{ name: 'Знамя Дезремона', slug: 'dread-banner', compendiumUuid: 'Compendium.dezremon-materialy-test.abilities.Item.customAb01' }],
        spellcasting: [{ name: 'Магия', tradition: 'arcane', castingType: 'innate', dc: 19, attack: 11, spells: [{ name: 'Пепельный заряд', rank: 1, compendiumUuid: 'Compendium.dezremon-materialy-test.spells.Item.customSp01' }] }],
        equipment: [{ name: 'Рунная алебарда', itemType: 'weapon', compendiumUuid: 'Compendium.dezremon-materialy-test.items.Item.customEq01' }],
      },
    },
    npc,
    customDs,
    { prompt: 'test', model: 'test' },
  )
  assert.equal(customRec.npc.abilities[0].compendiumUuid, 'Compendium.dezremon-materialy-test.abilities.Item.customAb01')
  assert.equal(customRec.npc.spellcasting[0].spells[0].compendiumUuid, 'Compendium.dezremon-materialy-test.spells.Item.customSp01')
  assert.equal(customRec.npc.equipment[0].compendiumUuid, 'Compendium.dezremon-materialy-test.items.Item.customEq01')
  assert.equal(customRec.reusedUuidsCount, 3)
})

test('Zero-AI PF2e Token Maker: portrait segmentation, transparent PNG shortcut, auto-framing & template assets', () => {
  // 1. Static PSD template assets exist and are compact
  const tokenDir = path.join(process.cwd(), 'public/assets/pf2e-token')
  assert.ok(fs.existsSync(path.join(tokenDir, 'ring.webp')), 'ring.webp missing')
  assert.ok(fs.existsSync(path.join(tokenDir, 'backdrop.webp')), 'backdrop.webp missing')
  assert.ok(fs.statSync(path.join(tokenDir, 'ring.webp')).size > 5000)
  assert.ok(fs.statSync(path.join(tokenDir, 'backdrop.webp')).size > 2000)

  // 2. Synthetic portrait (dark-armored bust with finished head at top, cropped bottom on light grey bg)
  const w = 120, h = 150
  const rgba = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      // Light uniform grey background
      let r = 220, g = 224, b = 228
      // Head circle centered at (60, 48), radius 24
      const inHead = Math.hypot(x - 60, y - 48) <= 24
      // Shoulders/torso from y=70..149, x=22..98 (touches bottom edge -> botCropped!)
      const inBody = y >= 68 && Math.abs(x - 60) <= 38
      if (inHead) { r = 195; g = 140; b = 120 }
      if (inBody) { r = 42; g = 34; b = 58 }
      rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255
    }
  }
  const seg = segmentPortraitMask(rgba, w, h, 50)
  assert.equal(seg.alreadyCutout, false)
  // Corners must be transparent background
  assert.ok(seg.alpha[2 * w + 2] < 0.1, 'top-left corner must be background')
  assert.ok(seg.alpha[2 * w + (w - 3)] < 0.1, 'top-right corner must be background')
  // Head & torso must be opaque foreground
  assert.ok(seg.alpha[48 * w + 60] > 0.9, 'face center must be foreground')
  assert.ok(seg.alpha[110 * w + 60] > 0.9, 'torso center must be foreground')

  const frame = computeAutoTokenFrame(seg)
  assert.equal(frame.topCropped, false, 'finished head at top must not be marked cropped')
  assert.equal(frame.botCropped, true, 'torso touching bottom edge must be marked cropped')
  assert.equal(frame.recommendedBackdrop, 'dark', 'uniform grey bg recommends dark template backdrop')
  // Top of head should be positioned slightly ABOVE the outer ring top for pop-out effect
  const headTopInToken = frame.drawY + 24 * frame.scale
  assert.ok(headTopInToken < RING_CY - RING_OUTER_R + 6, 'finished head should pop cleanly above ring top')

  // 3. Already-transparent PNG preserves existing alpha untouched
  const trans = new Uint8ClampedArray(60 * 60 * 4)
  for (let y = 15; y < 55; y++) {
    for (let x = 15; x < 45; x++) {
      const i = (y * 60 + x) * 4
      trans[i] = 180; trans[i + 1] = 60; trans[i + 2] = 60; trans[i + 3] = 255
    }
  }
  const segT = segmentPortraitMask(trans, 60, 60, 50)
  assert.equal(segT.alreadyCutout, true)
  assert.equal(segT.alpha[0], 0)
  assert.equal(segT.alpha[30 * 60 + 30], 1)

  // 4. Manual brush mask RLE round-trip for persisted Token Maker state
  const emptyMask = new Int8Array(100)
  assert.equal(encodeManualMaskRle(emptyMask), null)
  const painted = new Int8Array(100)
  painted.fill(1, 10, 25)
  painted.fill(-1, 60, 72)
  const rle = encodeManualMaskRle(painted)
  assert.ok(typeof rle === 'string' && rle.length < 40)
  const decoded = decodeManualMaskRle(rle, 100)
  assert.ok(decoded && decoded.length === 100)
  for (let i = 0; i < 100; i++) assert.equal(decoded[i], painted[i])
  assert.equal(decodeManualMaskRle(rle, 99), null)
})

await testAsync('Foundry PF2e Aura World Effects, Custom Ability Effects, Sneak Attack auto-patch & Public Notes guard', async () => {
  const dir = path.join(process.cwd(), 'public/data/pf2e')
  const ds = {
    meta: JSON.parse(fs.readFileSync(path.join(dir, 'npc-meta.json'), 'utf8')),
    glossary: JSON.parse(fs.readFileSync(path.join(dir, 'npc-glossary.json'), 'utf8')),
    references: [],
    spells: [],
    items: [],
  }

  // 1. Public notes guard: generatePublicNotes=false strictly drops LLM publicNotes on new NPC & preserves on edit
  const blankNpc = createDefaultPf2eNpc({ id: 'n_blank', worldId: 'w_dez', uid: 'u_admin', name: 'Новый NPC', level: 7 })
  const recNoPub = reconcileAgentNpcOutput(
    {
      summary: 'Тест',
      npc: {
        name: 'Фатима, Костяная Вуаль',
        level: 7,
        publicNotes: 'ИИ всё равно попытался написать публичный лор',
        privateNotes: 'Тактика: держится в тени.',
        abilities: [
          {
            name: 'Маска Савана',
            nameEn: 'Shroud Mask',
            slug: 'shroud-mask',
            category: 'defensive',
            actionType: 'passive',
            traits: ['aura', 'emotion', 'fear', 'mental', 'visual'],
            description: '20 футов. Враги проходят спасбросок Воли КС 25.',
            aura: {
              radius: 20,
              traits: ['emotion', 'fear', 'mental', 'visual'],
              affects: 'enemies',
              events: ['enter'],
              includesSelf: false,
              removeOnExit: true,
              save: 'will',
              dc: 25,
              effectUuid: 'Compendium.pf2e.conditionitems.Item.TBSHQspnbcqxsmjL',
              effectName: 'Эффект: Маска Савана',
              effectRules: [{ key: 'FlatModifier', selector: 'will', value: -1, type: 'status' }],
            },
          },
          {
            name: 'Внезапная атака',
            nameEn: 'Sneak Attack',
            slug: 'sneak-attack',
            category: 'offensive',
            actionType: 'passive',
            compendiumUuid: 'Compendium.pf2e.bestiary-ability-glossary-srd.Item.AWvNPE4U0kEJSL1T',
            customized: true,
            description: 'Удары наносят дополнительные 2d6 точного урона застигнутым врасплох.',
          },
          {
            name: 'Яд: Вуаль погребения',
            slug: 'burial-veil-poison',
            category: 'offensive',
            actionType: 'passive',
            traits: ['poison'],
            description: 'Спасбросок Стойкости @Check[fortitude|dc:25|traits:poison].',
            customEffect: {
              name: 'Эффект: Вуаль погребения',
              durationValue: 6,
              durationUnit: 'rounds',
              traits: ['poison'],
              rules: [{ key: 'FlatModifier', selector: 'perception', value: -2, type: 'status' }],
            },
          },
        ],
      },
    },
    blankNpc,
    ds,
    { prompt: 'test', model: 'test', generatePublicNotes: false },
  )
  assert.equal(recNoPub.npc.publicNotes, '', 'publicNotes must remain empty when generatePublicNotes=false')
  assert.equal(recNoPub.npc.privateNotes, 'Тактика: держится в тени.')
  // Condition UUID mistakenly placed in aura.effectUuid must be converted into an inMemoryOnly GrantItem rule
  const shroudAura = recNoPub.npc.abilities[0].aura
  assert.equal(shroudAura.effectUuid, null)
  assert.ok(shroudAura.effectRules.some((r) => r.key === 'GrantItem' && r.uuid === 'Compendium.pf2e.conditionitems.Item.TBSHQspnbcqxsmjL' && r.inMemoryOnly === true))
  assert.ok(shroudAura.effectRules.some((r) => r.key === 'FlatModifier' && r.selector === 'will' && r.value === -1))

  // When generatePublicNotes=true, publicNotes IS accepted
  const recWithPub = reconcileAgentNpcOutput(
    { summary: 'Ок', npc: { name: 'Фатима', level: 7, publicNotes: 'Публичный лор.' } },
    blankNpc,
    ds,
    { prompt: 'test', model: 'test', generatePublicNotes: true },
  )
  assert.equal(recWithPub.npc.publicNotes, 'Публичный лор.')

  // 2. Live Foundry compilation synthesizes World Effect items for Aura + Custom Ability Effect & patches Sneak Attack 0d6 -> 2d6
  const createdWorldEffects = []
  const mockSneakDoc = {
    _id: 'sneakOrig1234567',
    name: 'Внезапная атака',
    type: 'action',
    system: {
      description: { value: '<p>0d6 precision</p>', gm: '' },
      rules: [{ key: 'DamageDice', selector: 'strike-damage', diceNumber: 0, dieSize: 'd6', category: 'precision', predicate: ['target:condition:off-guard'] }],
      traits: { rarity: 'common', value: [] },
    },
  }
  const { actorData, stats } = await compilePf2eNpcToFoundryActor(recNoPub.npc, {
    resolveCompendiumItem: async (uuid) => (uuid === 'Compendium.pf2e.bestiary-ability-glossary-srd.Item.AWvNPE4U0kEJSL1T' ? mockSneakDoc : null),
    ensureWorldEffectItem: async (effData, key) => {
      const id = `EffItem00000000${createdWorldEffects.length + 1}`
      createdWorldEffects.push({ uuid: `Item.${id}`, key, data: effData })
      return `Item.${id}`
    },
  })

  assert.equal(stats.auras, 1)
  assert.equal(stats.worldEffects, 2, 'must synthesize 1 Aura World Effect + 1 Custom Ability World Effect')
  assert.equal(createdWorldEffects.length, 2)

  // Aura Rule Element on Маска Савана has non-empty effects pointing to real Item.<id>
  const maskItem = actorData.items.find((i) => i.name === 'Маска Савана')
  const maskAuraRule = maskItem.system.rules.find((r) => r.key === 'Aura')
  assert.ok(maskAuraRule && Array.isArray(maskAuraRule.effects) && maskAuraRule.effects.length === 1)
  assert.equal(maskAuraRule.effects[0].uuid, createdWorldEffects[0].uuid)
  assert.equal(maskAuraRule.effects[0].affects, 'enemies')
  assert.equal(maskAuraRule.effects[0].removeOnExit, true)
  assert.equal(createdWorldEffects[0].data.type, 'effect')
  assert.ok(createdWorldEffects[0].data.system.rules.some((r) => r.key === 'FlatModifier' && r.selector === 'will'))
  assert.ok(maskItem.system.description.value.includes(`@UUID[${createdWorldEffects[0].uuid}]`))

  // Custom ability effect is linked via @UUID inside Яд: Вуаль погребения
  const poisonItem = actorData.items.find((i) => i.name === 'Яд: Вуаль погребения')
  assert.ok(poisonItem.system.description.value.includes(`@UUID[${createdWorldEffects[1].uuid}]`))
  assert.equal(createdWorldEffects[1].data.system.duration.unit, 'rounds')
  assert.equal(createdWorldEffects[1].data.system.duration.value, 6)

  // Sneak Attack 0d6 placeholder auto-patched to 2d6!
  const sneakItem = actorData.items.find((i) => i.name === 'Внезапная атака')
  const sneakDice = sneakItem.system.rules.find((r) => r.key === 'DamageDice')
  assert.equal(sneakDice.diceNumber, 2)
  assert.equal(sneakDice.dieSize, 'd6')
})

console.log('\n13. Fandom Wiki Importer (URL, HTML Tree, Infoboxes, Relations, Mentions, Dedupe)')
test('parseFandomUrl and parsePageListInput handle RU/EN subdomains, subpaths, articles, categories, and mixed lists', () => {
  const u1 = parseFandomUrl('witcher')
  assert.equal(u1.apiUrl, 'https://witcher.fandom.com/api.php')
  assert.equal(u1.initialPage, null)

  const u2 = parseFandomUrl('witcher.fandom.com/ru')
  assert.equal(u2.apiUrl, 'https://witcher.fandom.com/ru/api.php')
  assert.equal(u2.langPath, '/ru')

  const u3 = parseFandomUrl('https://vedmak.fandom.com/wiki/%D0%93%D0%B5%D1%80%D0%B0%D0%BB%D1%8C%D1%82_%D0%B8%D0%B7_%D0%A0%D0%B8%D0%B2%D0%B8%D0%B8')
  assert.equal(u3.apiUrl, 'https://vedmak.fandom.com/api.php')
  assert.equal(u3.initialPage, 'Геральт из Ривии')

  const u4 = parseFandomUrl('https://vedmak.fandom.com/wiki/Категория:Персонажи')
  assert.equal(u4.initialCategory, 'Персонажи')
  assert.equal(u4.initialPage, null)

  const list = parsePageListInput(
    'Геральт из Ривии\nhttps://vedmak.fandom.com/wiki/%D0%92%D1%8B%D0%B7%D0%B8%D0%BC%D0%B0#История\nгеральт из ривии\n# comment\nШкола_Волка',
    { articlePath: '/wiki/$1' },
  )
  assert.deepEqual(list, ['Геральт из Ривии', 'Вызима', 'Школа Волка'])
})

test('normalizeFandomImageUrl strips Vignette thumbs, skips lazy placeholders, preserves SVG/GIF', () => {
  assert.equal(normalizeFandomImageUrl('data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), null)
  const n1 = normalizeFandomImageUrl('https://static.wikia.nocookie.net/vedmak/images/3/3d/Geralt.png/revision/latest/scale-to-width-down/268?cb=20230101')
  assert.ok(n1)
  assert.equal(n1.url, 'https://static.wikia.nocookie.net/vedmak/images/3/3d/Geralt.png/revision/latest/scale-to-width-down/1400?cb=20230101')
  assert.equal(n1.fallbackUrl, 'https://static.wikia.nocookie.net/vedmak/images/3/3d/Geralt.png/revision/latest?cb=20230101')
  assert.equal(n1.name, 'Geralt.png')

  const n2 = normalizeFandomImageUrl('https://static.wikia.nocookie.net/vedmak/images/3/3d/Geralt.png/revision/latest/window-crop/width/200?cb=20250202')
  assert.equal(n1.key, n2.key, 'different crops of the same image must deduplicate to the same key')

  const svg = normalizeFandomImageUrl('https://static.wikia.nocookie.net/wiki/images/a/ab/Crest.svg/revision/latest?cb=1')
  assert.equal(svg.url, svg.fallbackUrl, 'SVG should not append scale-to-width-down')

  // Language-subpath wikis require path-prefix=ru query param (dropping it returns 404 on Vignette CDN)
  const ruSub = normalizeFandomImageUrl('https://static.wikia.nocookie.net/warhammer40k/images/0/03/Emperor.jpg/revision/latest/scale-to-width-down/268?cb=2026&path-prefix=ru')
  assert.ok(ruSub)
  assert.equal(ruSub.url, 'https://static.wikia.nocookie.net/warhammer40k/images/0/03/Emperor.jpg/revision/latest/scale-to-width-down/1400?cb=2026&path-prefix=ru')
  assert.equal(ruSub.fallbackUrl, 'https://static.wikia.nocookie.net/warhammer40k/images/0/03/Emperor.jpg/revision/latest?cb=2026&path-prefix=ru')
  const enSub = normalizeFandomImageUrl('https://static.wikia.nocookie.net/warhammer40k/images/0/03/Emperor.jpg/revision/latest?cb=2026')
  assert.notEqual(ruSub.key, enSub.key, 'path-prefix must separate dedupe keys across wiki languages')
})

await testAsync('downloadFandomImageBlob omits Referer to prevent Fandom CDN 404 hotlink blocks and retries fallbackUrl', async () => {
  const origFetch = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init })
    if (calls.length === 1) return { ok: false, status: 404 }
    return { ok: true, status: 200, blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }) }
  }
  try {
    const blob = await downloadFandomImageBlob('https://static.wikia.nocookie.net/a/revision/latest/scale-to-width-down/1400?cb=1', 'https://static.wikia.nocookie.net/a/revision/latest?cb=1')
    assert.equal(blob.size, 3)
    assert.equal(calls.length, 2)
    assert.equal(calls[0].init.referrerPolicy, 'no-referrer')
    assert.equal(calls[0].init.credentials, 'omit')
    assert.equal(calls[1].init.referrerPolicy, 'no-referrer')
  } finally {
    globalThis.fetch = origFetch
  }
})

test('Type auto-detection, noise/skip categories, and mapping rule priority', () => {
  assert.equal(isInfoboxTemplate('Шаблон:Персонаж (литература)'), true)
  assert.equal(isInfoboxTemplate('Template:Infobox settlement'), true)
  assert.equal(isInfoboxTemplate('Template:Navbox characters'), false)
  assert.equal(isInfoboxTemplate('Шаблон:Цитата'), false)
  assert.equal(isNoiseCategory('Избранные статьи'), true)
  assert.equal(isNoiseCategory('Good articles'), true)
  assert.equal(isNoiseCategory('Ведьмаки'), false)
  assert.equal(isSkipCategory('Неоднозначности'), true)
  assert.equal(isSkipCategory('Voice actors'), true)

  const site = {
    siteName: 'Ведьмак Вики', lang: 'ru', server: 'https://vedmak.fandom.com', articlePath: '/wiki/$1',
    apiUrl: 'https://vedmak.fandom.com/api.php', mainPage: 'Заглавная', articlesCount: 100,
    categoryPrefixes: ['Категория', 'Category'], filePrefixes: ['Файл', 'File'], templatePrefixes: ['Шаблон', 'Template'],
  }
  const stubs = [
    { pageid: 1, title: 'Геральт', length: 1000, categories: ['Ведьмаки', 'Избранные статьи'], hiddenCategories: [], templates: [], infoboxTemplates: ['Персонаж (литература)'], redirects: [], pageImageUrl: null, canonicalUrl: buildCanonicalPageUrl(site, 'Геральт') },
    { pageid: 2, title: 'Вызима', length: 800, categories: ['Города Темерии'], hiddenCategories: [], templates: [], infoboxTemplates: ['Локация (литература)'], redirects: [], pageImageUrl: null, canonicalUrl: buildCanonicalPageUrl(site, 'Вызима') },
    { pageid: 3, title: 'Волк (значения)', length: 200, categories: ['Неоднозначности'], hiddenCategories: [], templates: [], infoboxTemplates: [], redirects: [], pageImageUrl: null, canonicalUrl: buildCanonicalPageUrl(site, 'Волк (значения)') },
  ]
  const ov = buildMappingOverview(stubs)
  assert.equal(resolvePageType(stubs[0], ov.defaultConfig), 'character')
  assert.equal(resolvePageType(stubs[1], ov.defaultConfig), 'location')
  assert.equal(resolvePageType(stubs[2], ov.defaultConfig), 'skip')
  assert.equal(ov.defaultConfig.tagCategories['Избранные статьи'], false)
  assert.equal(ov.defaultConfig.tagCategories['Ведьмаки'], true)

  // Explicit per-page override beats everything including skip category
  const customCfg = { ...ov.defaultConfig, pageOverrides: { 3: 'note' } }
  assert.equal(resolvePageType(stubs[2], customCfg), 'note')
})

test('Two-pass planFandomImport parses Portable Infoboxes, genealogy, orgMembers, @mentions, images, and dedupe/update', () => {
  const site = {
    siteName: 'Ведьмак Вики', lang: 'ru', server: 'https://vedmak.fandom.com', articlePath: '/wiki/$1',
    apiUrl: 'https://vedmak.fandom.com/api.php', mainPage: 'Заглавная', articlesCount: 5,
    categoryPrefixes: ['Категория', 'Category'], filePrefixes: ['Файл', 'File'], templatePrefixes: ['Шаблон', 'Template'],
  }
  const stubs = [
    {
      pageid: 10, title: 'Геральт из Ривии', length: 4000,
      categories: ['Ведьмаки', 'Избранные статьи'], hiddenCategories: [], templates: [],
      infoboxTemplates: ['Персонаж (литература)'], redirects: ['Геральт', 'Белый Волк'],
      pageImageUrl: null, canonicalUrl: buildCanonicalPageUrl(site, 'Геральт из Ривии'),
    },
    {
      pageid: 11, title: 'Цири', length: 2500,
      categories: ['Персонажи'], hiddenCategories: [], templates: [],
      infoboxTemplates: ['Персонаж (литература)'], redirects: ['Цирилла'],
      pageImageUrl: null, canonicalUrl: buildCanonicalPageUrl(site, 'Цири'),
    },
    {
      pageid: 12, title: 'Школа Волка', length: 1800,
      categories: ['Ведьмачьи школы'], hiddenCategories: [], templates: [],
      infoboxTemplates: ['Организация (литература)'], redirects: [],
      pageImageUrl: null, canonicalUrl: buildCanonicalPageUrl(site, 'Школа Волка'),
    },
    {
      pageid: 13, title: 'Каэр Морхен', length: 1500,
      categories: ['Крепости'], hiddenCategories: [], templates: [],
      infoboxTemplates: ['Локация (литература)'], redirects: [],
      pageImageUrl: null, canonicalUrl: buildCanonicalPageUrl(site, 'Каэр Морхен'),
    },
    {
      pageid: 14, title: 'Каэдвен', length: 1500,
      categories: ['Королевства'], hiddenCategories: [], templates: [],
      infoboxTemplates: ['Локация (литература)'], redirects: [],
      pageImageUrl: null, canonicalUrl: buildCanonicalPageUrl(site, 'Каэдвен'),
    },
  ]

  const geraltHtml = `<div class="mw-parser-output">
    <aside class="portable-infobox pi-theme-literature">
      <h2 class="pi-title"><figure><img width="28" height="22" src="https://static.wikia.nocookie.net/vedmak/images/d/db/TinyIcon.png/revision/latest" /></figure> Геральт из Ривии</h2>
      <div class="pi-image-collection wds-tabber">
        <div class="wds-tab__content wds-is-current">
          <figure class="pi-image">
            <a href="https://static.wikia.nocookie.net/vedmak/images/3/3d/Geralt_W3.png/revision/latest?cb=1">
              <img class="pi-image-thumbnail" width="270" height="400" data-image-name="Geralt_W3.png" src="https://static.wikia.nocookie.net/vedmak/images/3/3d/Geralt_W3.png/revision/latest/scale-to-width-down/268?cb=1" />
            </a>
          </figure>
        </div>
      </div>
      <section class="pi-item pi-group">
        <h2 class="pi-header">Информация</h2>
        <div class="pi-item pi-data" data-source="Прозвища"><h3 class="pi-data-label">Прозвища</h3><div class="pi-data-value">Мясник из Блавикена, Gwynbleidd<sup class="reference">[1]</sup></div></div>
        <div class="pi-item pi-data" data-source="Пол"><h3 class="pi-data-label">Пол</h3><div class="pi-data-value">Мужской</div></div>
        <div class="pi-item pi-data" data-source="Род занятий"><h3 class="pi-data-label">Род занятий</h3><div class="pi-data-value">Ведьмак</div></div>
        <div class="pi-item pi-data" data-source="Цвет глаз"><h3 class="pi-data-label">Цвет глаз</h3><div class="pi-data-value">Жёлтые</div></div>
        <div class="pi-item pi-data" data-source="Принадлежность"><h3 class="pi-data-label">Принадлеж.</h3><div class="pi-data-value"><a href="/wiki/%D0%A8%D0%BA%D0%BE%D0%BB%D0%B0_%D0%92%D0%BE%D0%BB%D0%BA%D0%B0">Школа Волка</a> (мастер)</div></div>
        <div class="pi-item pi-data" data-source="Резиденция"><h3 class="pi-data-label">Резиденция</h3><div class="pi-data-value"><a href="/wiki/%D0%9A%D0%B0%D1%8D%D1%80_%D0%9C%D0%BE%D1%80%D1%85%D0%B5%D0%BD">Каэр Морхен</a></div></div>
      </section>
      <section class="pi-item pi-group">
        <h2 class="pi-header">Семья</h2>
        <div class="pi-item pi-data" data-source="Дети"><h3 class="pi-data-label">Дети</h3><div class="pi-data-value"><a href="/wiki/%D0%A6%D0%B8%D1%80%D0%B8">Цири</a> (приёмная дочь)</div></div>
      </section>
      <section class="pi-item pi-group">
        <h2 class="pi-header">Появления</h2>
        <div class="pi-item pi-data" data-source="Игры"><h3 class="pi-data-label">Игры</h3><div class="pi-data-value">Ведьмак 3</div></div>
      </section>
    </aside>
    <div id="toc" class="toc">Содержание</div>
    <table class="quote"><tr><td>«Зло — это зло, Стрегобор.»</td></tr></table>
    <p><b>Геральт</b> воспитывался в крепости <a href="/wiki/%D0%9A%D0%B0%D1%8D%D1%80_%D0%9C%D0%BE%D1%80%D1%85%D0%B5%D0%BD">Каэр Морхен</a> и опекал <a href="/wiki/%D0%A6%D0%B8%D1%80%D0%B8%D0%BB%D0%BB%D0%B0">Цириллу</a><sup class="reference">[1]</sup>. Также бывал в <a href="/wiki/%D0%9D%D0%BE%D0%B2%D0%B8%D0%B3%D1%80%D0%B0%D0%B4">Новиграде</a>.</p>
    <figure class="mw-halign-right"><noscript><img src="https://static.wikia.nocookie.net/vedmak/images/9/99/Medallion.jpg/revision/latest?cb=2" alt="Медальон" width="300" height="200" /></noscript><img class="lazyload" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" /><figcaption>Волчий медальон</figcaption></figure>
    <h2>Биография</h2>
    <p style="color: #eee; background: black;">Текст биографии.</p>
    <h2>Примечания</h2>
    <ol class="references"><li>Источник 1</li></ol>
  </div>`

  const ciriHtml = `<div class="mw-parser-output">
    <aside class="portable-infobox">
      <div class="pi-item pi-data" data-source="Родители"><h3 class="pi-data-label">Родители</h3><div class="pi-data-value"><a href="/wiki/%D0%93%D0%B5%D1%80%D0%B0%D0%BB%D1%8C%D1%82_%D0%B8%D0%B7_%D0%A0%D0%B8%D0%B2%D0%B8%D0%B8">Геральт из Ривии</a> (приёмный отец)</div></div>
    </aside>
    <p>Приёмная дочь <a href="/wiki/%D0%91%D0%B5%D0%BB%D1%8B%D0%B9_%D0%92%D0%BE%D0%BB%D0%BA">Белого Волка</a>.</p>
  </div>`

  const kaerHtml = `<div class="mw-parser-output">
    <aside class="portable-infobox">
      <div class="pi-item pi-data" data-source="Тип"><h3 class="pi-data-label">Тип</h3><div class="pi-data-value">Крепость</div></div>
      <div class="pi-item pi-data" data-source="Регион"><h3 class="pi-data-label">Регион</h3><div class="pi-data-value"><a href="/wiki/%D0%9A%D0%B0%D1%8D%D0%B4%D0%B2%D0%B5%D0%BD">Каэдвен</a></div></div>
    </aside>
    <p>Горная крепость ведьмаков.</p>
  </div>`

  const parsedMap = new Map([
    [10, { pageid: 10, title: 'Геральт из Ривии', displayTitle: 'Геральт из Ривии', html: geraltHtml, categories: ['Ведьмаки', 'Избранные статьи'], images: [] }],
    [11, { pageid: 11, title: 'Цири', displayTitle: 'Цири', html: ciriHtml, categories: ['Персонажи'], images: [] }],
    [12, { pageid: 12, title: 'Школа Волка', displayTitle: 'Школа Волка', html: '<p>Орден ведьмаков.</p>', categories: ['Ведьмачьи школы'], images: [] }],
    [13, { pageid: 13, title: 'Каэр Морхен', displayTitle: 'Каэр Морхен', html: kaerHtml, categories: ['Крепости'], images: [] }],
    [14, { pageid: 14, title: 'Каэдвен', displayTitle: 'Каэдвен', html: '<p>Северное королевство.</p>', categories: ['Королевства'], images: [] }],
  ])

  let seq = 0
  const mapping = buildMappingOverview(stubs).defaultConfig
  const plan = planFandomImport(stubs, parsedMap, {
    uid: 'gm1', now: 1700000000000, site, mapping, visibility: 'members',
    dedupeMode: 'skip', imageMode: 'infobox_and_body', maxImagesPerPage: 5,
    parseInfoboxes: true, importCategoriesAsTags: true, commonTagName: 'Ведьмак',
    addSourceLink: true, keepUnresolvedLinks: false, stripMetaSections: true, skipMetaInfoboxRows: true,
    idGen: () => `id_${++seq}`,
  })

  const byName = new Map(plan.entities.map((w) => [w.entity.name, w]))
  const geralt = byName.get('Геральт из Ривии')
  const ciri = byName.get('Цири')
  const wolf = byName.get('Школа Волка')
  const kaer = byName.get('Каэр Морхен')
  const kaedwen = byName.get('Каэдвен')
  assert.ok(geralt && ciri && wolf && kaer && kaedwen)

  // Infobox portrait picked (NOT the 28px tiny icon), plus inline noscript image extracted
  assert.ok(geralt.entity.imageId)
  assert.equal(plan.images.length, 2)
  assert.ok(plan.images.some((i) => i.name === 'Geralt_W3.png'))
  assert.ok(plan.images.some((i) => i.name === 'Medallion.jpg'))
  assert.ok(!plan.images.some((i) => i.name.includes('TinyIcon')))

  // Structured fields, kind, aliases, appearance, meta rows skipped
  assert.equal(geralt.entity.type, 'character')
  assert.equal(geralt.entity.kind, 'Ведьмак')
  assert.equal(geralt.entity.fields.sex, 'Мужской')
  assert.equal(geralt.entity.fields.locationId, kaer.entity.id)
  assert.deepEqual(geralt.entity.fields.appearance, [{ name: 'Цвет глаз', value: 'Жёлтые' }])
  assert.ok(geralt.entity.aliases.includes('Белый Волк') && geralt.entity.aliases.includes('Мясник из Блавикена'))
  assert.ok(!geralt.entity.attributes.some((a) => a.name === 'Игры'), 'meta appearance infobox row must be skipped')
  assert.equal(geralt.entity.links[0].url, buildCanonicalPageUrl(site, 'Геральт из Ривии'))

  // Location parentId hierarchy
  assert.equal(kaer.entity.parentId, kaedwen.entity.id)
  assert.equal(kaer.entity.kind, 'Крепость')

  // Genealogy relation deduplicated across Geralt -> Ciri and Ciri -> Geralt
  const parentRels = plan.relations.filter((r) => r.kind === 'parent')
  assert.equal(parentRels.length, 1, 'bidirectional parent/child links must deduplicate into 1 parent relation')
  assert.equal(parentRels[0].sourceId, geralt.entity.id)
  assert.equal(parentRels[0].targetId, ciri.entity.id)

  // Org membership parsed with role
  assert.equal(plan.orgMembers.length, 1)
  assert.equal(plan.orgMembers[0].organisationId, wolf.entity.id)
  assert.equal(plan.orgMembers[0].characterId, geralt.entity.id)
  assert.equal(plan.orgMembers[0].role, 'мастер')
  assert.equal(plan.orgMembers[0].status, 'active')

  // Body HTML cleaned: TOC/references/inline style stripped, quote converted, redirect link resolved to @mention
  assert.ok(geralt.bodyHtml.includes('<blockquote><p>Зло — это зло, Стрегобор.</p></blockquote>'))
  assert.ok(geralt.bodyHtml.includes(`data-entity-id="${kaer.entity.id}"`))
  assert.ok(geralt.bodyHtml.includes(`data-entity-id="${ciri.entity.id}"`), 'redirect Цирилла must resolve to Цири mention')
  assert.ok(ciri.bodyHtml.includes(`data-entity-id="${geralt.entity.id}"`), 'redirect Белый Волк must resolve to Геральт mention')
  assert.ok(geralt.bodyHtml.includes('class="wiki-img"'))
  assert.ok(geralt.bodyHtml.includes('Волчий медальон'))
  assert.ok(!geralt.bodyHtml.includes('Содержание') && !geralt.bodyHtml.includes('Примечания') && !geralt.bodyHtml.includes('background: black'))
  assert.ok(geralt.bodyHtml.includes('Новиграде') && !geralt.bodyHtml.includes('href="/wiki/'))

  // Tags created (common tag + meaningful categories, excluding Избранные статьи)
  assert.ok(byName.has('Ведьмак') && byName.has('Ведьмаки') && !byName.has('Избранные статьи'))

  // Dedupe: re-import with existing renamed Geralt matched by canonical Fandom URL
  // 1) 'skip' mode skips writing Geralt but still resolves Ciri's mention to Geralt's existing ID
  const existingGeralt = {
    id: 'ex_geralt_99', type: 'character', name: 'Геральт (мой)', kind: '', parentId: null, imageId: 'ex_img_1',
    headerImageId: null, tagIds: [], aliases: [], fields: {}, attributes: [{ id: 'a1', name: 'Заметка мастера', value: 'Важно', kind: 'text', isPinned: true }],
    links: [{ id: 'l1', name: 'Fandom', url: buildCanonicalPageUrl(site, 'Геральт из Ривии') }, { id: 'l2', name: 'Custom', url: 'https://example.com' }],
    visibility: 'members', allowedUids: [], createdBy: 'gm1', createdAt: 100, editorUids: [], hasSecrets: true, bodyRev: 3, tooltip: '', isTemplate: false,
  }
  const skipPlan = planFandomImport(stubs, parsedMap, {
    uid: 'gm1', now: 1700000001000, site, mapping, visibility: 'members',
    dedupeMode: 'skip', imageMode: 'infobox_and_body', maxImagesPerPage: 5,
    parseInfoboxes: true, importCategoriesAsTags: false, commonTagName: '',
    addSourceLink: true, keepUnresolvedLinks: false, stripMetaSections: true, skipMetaInfoboxRows: true,
    existingEntities: [existingGeralt],
    idGen: () => `id2_${++seq}`,
  })
  assert.equal(skipPlan.report.skippedExisting, 1)
  assert.ok(!skipPlan.entities.some((w) => w.entity.id === 'ex_geralt_99'))
  const ciri2 = skipPlan.entities.find((w) => w.entity.name === 'Цири')
  assert.ok(ciri2.bodyHtml.includes('data-entity-id="ex_geralt_99"'), 'mentions must still resolve to skipped existing entity')

  // 2) 'update' mode preserves ID, hasSecrets, bodyRev, manual links & attrs, and reuses existing gallery images
  const updatePlan = planFandomImport(stubs.slice(0, 1), parsedMap, {
    uid: 'gm1', now: 1700000002000, site, mapping, visibility: 'members',
    dedupeMode: 'update', imageMode: 'infobox_and_body', maxImagesPerPage: 5,
    parseInfoboxes: true, importCategoriesAsTags: false, commonTagName: '',
    addSourceLink: true, keepUnresolvedLinks: false, stripMetaSections: true, skipMetaInfoboxRows: true,
    existingEntities: [existingGeralt],
    existingImages: [{ id: 'gal_geralt', name: 'Geralt_W3.png', folder: 'Fandom · Ведьмак Вики' }],
    idGen: () => `id3_${++seq}`,
  })
  assert.equal(updatePlan.report.updated, 1)
  const upd = updatePlan.entities[0]
  assert.equal(upd.isUpdate, true)
  assert.equal(upd.entity.id, 'ex_geralt_99')
  assert.equal(upd.entity.name, 'Геральт (мой)')
  assert.equal(upd.entity.hasSecrets, true)
  assert.equal(upd.entity.bodyRev, 3)
  assert.equal(upd.entity.imageId, 'gal_geralt', 'must reuse already-uploaded gallery image')
  assert.equal(updatePlan.report.images.reused, 1)
  assert.ok(upd.entity.links.some((l) => l.url === 'https://example.com'), 'must preserve custom manual links')
  assert.ok(upd.entity.attributes.some((a) => a.name === 'Заметка мастера'), 'must preserve manual attributes')
})

test('extractInfoboxes also parses classic <table class="infobox"> markup', () => {
  const site = {
    siteName: 'Test Wiki', lang: 'en', server: 'https://test.fandom.com', articlePath: '/wiki/$1',
    apiUrl: 'https://test.fandom.com/api.php', mainPage: 'Home', articlesCount: 1,
    categoryPrefixes: ['Category'], filePrefixes: ['File'], templatePrefixes: ['Template'],
  }
  const root = parseHtmlFragment(`
    <table class="wikitable infobox">
      <tr><th colspan="2">Waterdeep</th></tr>
      <tr><td colspan="2"><img width="250" height="250" src="https://static.wikia.nocookie.net/fr/images/1/11/Waterdeep.png/revision/latest/scale-to-width-down/250?cb=1" /></td></tr>
      <tr><th>Type</th><td>City-state</td></tr>
      <tr><th>Region</th><td><a href="/wiki/Sword_Coast">Sword Coast</a></td></tr>
    </table>
    <p>City of Splendors.</p>
  `)
  const box = extractInfoboxes(root, site)
  assert.ok(box)
  assert.equal(box.title, 'Waterdeep')
  assert.ok(box.primaryImage?.name === 'Waterdeep.png')
  assert.equal(box.rows.length, 2)
  assert.equal(box.rows[1].links[0].title, 'Sword Coast')
})

test('planCampaignTagReconcile merges duplicate members+public campaign tags, migrates tagIds, and respects trashed tags', () => {
  assert.equal(campaignTagIdFor('camp1'), 'tag-camp-camp1')
  const camps = [
    { id: 'c1', name: 'Лавина', tagId: 't_pub', status: 'active' },
    { id: 'c2', name: 'Тени', tagId: 't_trashed', status: 'active' },
    { id: 'c3', name: 'Новый', tagId: null, status: 'planning' },
  ]
  const mkTag = (id, cid, vis, createdAt, deleted = false) => ({
    id, type: 'tag', name: '⚔ ' + cid, kind: '', parentId: null, imageId: null, headerImageId: null,
    tagIds: [], aliases: [], fields: { campaignId: cid }, attributes: [], links: [], excerpt: '', tooltip: '',
    mentions: [], editorUids: [], hasSecrets: false, bodyRev: 0, isTemplate: false, deleted, deletedAt: deleted ? 500 : null,
    visibility: vis, allowedUids: [], createdBy: 'u1', createdAt, updatedAt: createdAt, updatedBy: 'u1',
  })
  const allTags = [
    mkTag('t_mem', 'c1', 'members', 100),
    mkTag('t_pub', 'c1', 'public', 200),
    mkTag('t_trashed', 'c2', 'members', 100, true),
  ]
  const allEntities = [
    { id: 'e1', type: 'character', tagIds: ['t_mem'], deleted: false },
    { id: 'e2', type: 'character', tagIds: ['t_mem'], deleted: false },
    { id: 'e3', type: 'location', tagIds: ['t_pub', 'other'], deleted: false },
    { id: 'e4', type: 'note', tagIds: ['t_mem', 't_pub'], deleted: false },
  ]

  const plan = planCampaignTagReconcile(camps, allTags, allEntities)
  // c1: keeps t_mem (used on 3 articles + older), removes t_pub, updates campaign.tagId, migrates e3 & e4 cleanly
  assert.equal(plan.merges.length, 1)
  assert.equal(plan.merges[0].keep.id, 't_mem')
  assert.deepEqual(plan.merges[0].remove.map((r) => r.id), ['t_pub'])
  assert.equal(plan.merges[0].updateCampaignTagId, true)
  assert.deepEqual(plan.merges[0].entityPatches, [
    { entityId: 'e3', tagIds: ['t_mem', 'other'] },
    { entityId: 'e4', tagIds: ['t_mem'] },
  ])
  // c2 has a trashed tag -> must NOT recreate; only c3 is genuinely missing
  assert.deepEqual(plan.missingTagCampaignIds, ['c3'])
})

test('World catalog filters, facets, multi-token Russian search (ё/е), and sorting', () => {
  assert.deepEqual(normalizeCatalogTags('Фэнтези, стимпанк; фэнтези / Интриги'), ['Фэнтези', 'стимпанк', 'Интриги'])

  const worlds = [
    {
      id: 'w1', name: 'Дезремон', description: 'Тёмное фэнтези о забытых богах', ownerId: 'u1', ownerName: 'Солар',
      isPublic: true, system: 'Pathfinder 2e', genres: ['Тёмное фэнтези', 'Интриги'], recruiting: true,
      memberCount: 7, usage: { bytes: 1000, docs: 100, at: 1, byCollection: { entities: { docs: 80, bytes: 800 } } },
      imageId: null, headerImageId: null, aclVersion: 0, settings: {}, createdAt: 100, updatedAt: 500,
    },
    {
      id: 'w2', name: 'Аврора-9', description: 'Космическая станция на краю сектора', ownerId: 'u2', ownerName: 'Михаил',
      isPublic: true, system: 'Cyberpunk RED', genres: ['Научная фантастика', 'Хоррор'], recruiting: false,
      memberCount: 3, imageId: null, headerImageId: null, aclVersion: 0, settings: {}, createdAt: 300, updatedAt: 400,
    },
    {
      id: 'w3', name: 'Скрытый Орден', description: 'Приватный мир для друзей', ownerId: 'u1',
      isPublic: false, system: 'D&D 5e', genres: ['Фэнтези'], recruiting: false,
      memberCount: 12, imageId: null, headerImageId: null, aclVersion: 0, settings: {}, createdAt: 200, updatedAt: 600,
    },
  ]

  const facets = extractWorldFacets(worlds)
  assert.equal(facets.recruitingCount, 1)
  assert.equal(facets.systems.length, 3)
  assert.ok(facets.genres.some((g) => g.value === 'Тёмное фэнтези' && g.count === 1))

  // ё/е folding + multi-token search across description + system + owner
  const qRes = filterWorlds(worlds, { ...defaultWorldFilters(), query: 'темное pathfinder солар' })
  assert.deepEqual(qRes.map((w) => w.id), ['w1'])

  // Recruiting + system + genre filtering
  const fState = { ...defaultWorldFilters(), recruitingOnly: true, system: 'pathfinder 2e', genres: ['интриги'] }
  assert.equal(countActiveWorldFilters(fState), 3)
  assert.deepEqual(filterWorlds(worlds, fState).map((w) => w.id), ['w1'])

  // Access & role filtering (My Worlds tab)
  const privOnly = filterWorlds(worlds, { ...defaultWorldFilters(), access: 'private', role: 'owner' }, { roles: { w1: 'owner', w2: 'player', w3: 'owner' } })
  assert.deepEqual(privOnly.map((w) => w.id), ['w3'])

  // Sorting: popular, newest, name, updated
  assert.deepEqual(filterWorlds(worlds, { ...defaultWorldFilters(), sort: 'popular' }).map((w) => w.id), ['w3', 'w1', 'w2'])
  assert.deepEqual(filterWorlds(worlds, { ...defaultWorldFilters(), sort: 'newest' }).map((w) => w.id), ['w2', 'w3', 'w1'])
  assert.deepEqual(filterWorlds(worlds, { ...defaultWorldFilters(), sort: 'name' }).map((w) => w.id), ['w2', 'w1', 'w3'])
  assert.deepEqual(filterWorlds(worlds, { ...defaultWorldFilters(), sort: 'updated' }).map((w) => w.id), ['w3', 'w1', 'w2'])
})

test('Campaign catalog extracts system/genres from intro, calculates free seats, filters, and sorts', () => {
  const nowMs = 1_700_000_000_000
  const camps = [
    {
      id: 'c1', name: 'Тени над Вельмором', description: 'Детектив в портовом городе', cover: null,
      worldId: 'w1', worldName: 'Дезремон', ownerId: 'gm1', ownerName: 'Солар',
      gmUids: ['gm1'], memberUids: ['gm1', 'p1', 'p2'], status: 'active', format: 'long',
      schedule: 'Пятница 19:00', nextSessionAt: nowMs + 86400000,
      intro: [{ name: 'Система', value: 'Pathfinder 2e' }, { name: 'Жанр', value: 'Детектив, Тёмное фэнтези' }],
      isListed: true, recruiting: true, maxPlayers: 4, system: '', genres: [], createdAt: 100, updatedAt: 500,
    },
    {
      id: 'c2', name: 'Ваншот в таверне', description: 'Быстрая весёлая игра на вечер', cover: null,
      worldId: 'w2', worldName: 'Аврора-9', ownerId: 'gm2', ownerName: 'Анна',
      gmUids: ['gm2'], memberUids: ['gm2', 'p1', 'p2', 'p3'], status: 'planning', format: 'oneshot',
      schedule: 'Суббота 15:00', nextSessionAt: nowMs + 3600000,
      intro: [], isListed: true, recruiting: true, maxPlayers: 3, system: 'D&D 5e', genres: ['Комедия'],
      createdAt: 300, updatedAt: 400,
    },
    {
      id: 'c3', name: 'Завершённая хроника', description: 'Старый кампейн', cover: null,
      worldId: 'w1', worldName: 'Дезремон', ownerId: 'gm1', ownerName: 'Солар',
      gmUids: ['gm1'], memberUids: ['gm1', 'p1'], status: 'finished', format: 'short',
      schedule: '', nextSessionAt: null, intro: [], isListed: true, recruiting: false, maxPlayers: null,
      system: 'Pathfinder 2e', genres: ['Фэнтези'], createdAt: 50, updatedAt: 900,
    },
  ]

  assert.equal(campaignSystemOf(camps[0]), 'Pathfinder 2e')
  assert.deepEqual(campaignGenresOf(camps[0]), ['Детектив', 'Тёмное фэнтези'])
  assert.deepEqual(campaignPlayerCounts(camps[0]), { total: 3, gms: 1, players: 2, maxPlayers: 4, freeSeats: 2, hasFreeSeats: true })
  assert.deepEqual(campaignPlayerCounts(camps[1]), { total: 4, gms: 1, players: 3, maxPlayers: 3, freeSeats: 0, hasFreeSeats: false })

  const facets = extractCampaignFacets(camps, nowMs)
  assert.equal(facets.recruitingCount, 2)
  assert.equal(facets.freeSeatsCount, 1) // c2 is full (3/3)
  assert.equal(facets.upcomingCount, 2)
  assert.equal(facets.worlds.length, 2)

  // Free seats filter excludes full recruiting game c2 and non-recruiting c3
  const openSeats = filterCampaigns(camps, { ...defaultCampaignFilters(), freeSeatsOnly: true }, { nowMs })
  assert.deepEqual(openSeats.map((c) => c.id), ['c1'])

  // Format + system + world filter
  const f = { ...defaultCampaignFilters(), formats: ['oneshot'], system: 'D&D 5e', worldId: 'w2' }
  assert.equal(countActiveCampaignFilters(f), 3)
  assert.deepEqual(filterCampaigns(camps, f, { nowMs }).map((c) => c.id), ['c2'])

  // Role filter on My Games
  const asPlayer = filterCampaigns(camps, { ...defaultCampaignFilters(), role: 'player' }, { uid: 'p1', nowMs })
  assert.equal(asPlayer.length, 3)
  const asGm = filterCampaigns(camps, { ...defaultCampaignFilters(), role: 'gm' }, { uid: 'gm1', nowMs })
  assert.deepEqual(asGm.map((c) => c.id), ['c1', 'c3'])

  // Sorting: relevant (recruiting active/planning first), nextSession (soonest first), seats
  assert.deepEqual(filterCampaigns(camps, { ...defaultCampaignFilters('relevant') }, { nowMs }).map((c) => c.id), ['c1', 'c2', 'c3'])
  assert.deepEqual(filterCampaigns(camps, { ...defaultCampaignFilters('nextSession') }, { nowMs }).map((c) => c.id), ['c2', 'c1', 'c3'])
  assert.deepEqual(filterCampaigns(camps, { ...defaultCampaignFilters('seats') }, { nowMs }).map((c) => c.id), ['c1', 'c2', 'c3'])
})

console.log('\n14. Discord-style Emoji Reactions & Custom Emojis (Twemoji, Animated Detection, Limits & Legacy Likes)')

test('Twemoji hex conversion, URLs, skin tones, and Russian/English emoji search', () => {
  assert.ok(STANDARD_EMOJIS.length >= 280)
  assert.equal(EMOJI_CATEGORIES.length, 8)
  assert.equal(twemojiHex('🔥'), '1f525')
  assert.equal(twemojiHex('⚔️'), '2694')
  assert.equal(twemojiHex('❤️'), '2764')
  assert.equal(twemojiHex('❤️‍🔥'), '2764-fe0f-200d-1f525')
  assert.equal(unicodeToReactionKey('🔥'), 'u_1f525')
  assert.equal(twemojiUrlFromHex('1f525'), 'https://cdn.jsdelivr.net/gh/jdecked/twemoji@15.1.0/assets/svg/1f525.svg')
  assert.equal(hexToUnicode('1f525'), '🔥')

  const toned = applySkinTone('👍', '1f3fd')
  assert.equal(twemojiHex(toned), '1f44d-1f3fd')
  const looked = lookupStandardEmoji(`u_${twemojiHex(toned)}`)
  assert.equal(looked?.slug, 'thumbsup')

  // Russian (ё/е insensitive) + English shortcode search
  assert.ok(searchStandardEmojis('огонь').some((e) => e.slug === 'fire'))
  assert.ok(searchStandardEmojis(':crossed_swords:').some((e) => e.slug === 'crossed_swords'))
  assert.ok(searchStandardEmojis('череп').some((e) => e.slug === 'skull'))
  assert.ok(searchStandardEmojis('ёлка').some((e) => e.slug === 'evergreen_tree'))
})

test('Custom emoji shortcodes, keys, and binary GIF/WebP animation detection', () => {
  assert.equal(normalizeEmojiName('  :Cat Jam! 2: '), 'cat_jam_2')
  assert.equal(normalizeEmojiName('Дракон_Огня'), 'дракон_огня')
  assert.equal(validateEmojiName('a').ok, false)
  assert.equal(validateEmojiName('ok').ok, true)

  assert.deepEqual(parseEmojiKey('u_1f525'), { kind: 'unicode', id: '1f525' })
  assert.deepEqual(parseEmojiKey(buildCustomEmojiKey('world', 'abc123')), { kind: 'world', id: 'abc123' })
  assert.deepEqual(parseEmojiKey(buildCustomEmojiKey('service', 'svc99')), { kind: 'service', id: 'svc99' })
  assert.equal(parseEmojiKey('bad:key'), null)

  // Minimal 1-frame vs 2-frame GIF binary buffers
  const gif1 = new Uint8Array([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0x00, 0, 0,
    0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 0x01, 0,
    0x3b,
  ])
  const gif2 = new Uint8Array([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0x00, 0, 0,
    0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 0x01, 0,
    0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 0x01, 0,
    0x3b,
  ])
  assert.equal(isAnimatedGif(gif1), false)
  assert.equal(isAnimatedGif(gif2), true)

  // Minimal static vs animated WebP (RIFF/WEBP + VP8X animation flag 0x02)
  const webpStatic = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 22, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
    0x56, 0x50, 0x38, 0x58, 10, 0, 0, 0, 0x10, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  ])
  const webpAnim = new Uint8Array([...webpStatic])
  webpAnim[20] = 0x12 // alpha + animation bit (0x02)
  assert.equal(isAnimatedWebp(webpStatic), false)
  assert.equal(isAnimatedWebp(webpAnim), true)
})

test('Reaction toggle transitions, distinct 20-emoji cap, sorting, and legacy comment likes merge', () => {
  const r1 = computeReactionToggle(undefined, 'u_1f525', 'u1')
  assert.equal(r1.action, 'add')
  assert.deepEqual(r1.nextMap, { u_1f525: ['u1'] })

  const r2 = computeReactionToggle(r1.nextMap, 'u_1f525', 'u2')
  assert.deepEqual(r2.nextMap, { u_1f525: ['u1', 'u2'] })

  const r3 = computeReactionToggle(r2.nextMap, 'u_1f525', 'u1')
  assert.equal(r3.action, 'remove')
  assert.deepEqual(r3.nextMap, { u_1f525: ['u2'] })

  const r4 = computeReactionToggle(r3.nextMap, 'u_1f525', 'u2')
  assert.deepEqual(r4.nextMap, {})

  // Cap at 20 distinct emojis
  const full = {}
  for (let i = 0; i < MAX_REACTIONS_PER_TARGET; i++) full[`w_e${i}`] = ['u1']
  assert.throws(() => computeReactionToggle(full, 'u_1f525', 'u1'), /лимит реакций/i)
  // Still allows joining an existing emoji or removing own reaction when at 20
  assert.equal(computeReactionToggle(full, 'w_e0', 'u2').action, 'add')
  assert.equal(computeReactionToggle(full, 'w_e0', 'u1').action, 'remove')

  // Legacy comment likes seamlessly merge into ❤️ u_2764
  const merged = mergeCommentReactions({ u_1f525: ['u2'], [LEGACY_HEART_KEY]: ['u1'] }, ['u1', 'u3'])
  assert.deepEqual(merged[LEGACY_HEART_KEY], ['u1', 'u3'])
  const pills = sortedReactionEntries(merged)
  assert.equal(pills[0].key, LEGACY_HEART_KEY)
  assert.equal(pills[0].count, 2)
  assert.equal(pills[1].key, 'u_1f525')
})

test('Local Twemoji WebP sprite sheet covers 100% of STANDARD_EMOJIS and emojiCrop math is exact', () => {
  const spriteFile = path.join(process.cwd(), 'public', TWEMOJI_SPRITE_PATH)
  assert.ok(fs.existsSync(spriteFile), `Missing sprite file: ${spriteFile}`)
  assert.ok(fs.statSync(spriteFile).size > 100_000)
  for (const e of STANDARD_EMOJIS) {
    assert.notEqual(TWEMOJI_SPRITE_INDEX[e.hex], undefined, `Emoji ${e.slug} (${e.hex}) missing from sprite map`)
  }
  const st = twemojiSpriteStyle('1f525', 26)
  assert.ok(st && st.width === '26px' && st.backgroundSize.includes(`${TWEMOJI_SPRITE_COLS * 26}px`))
  assert.equal(twemojiSpriteStyle('nonexistent', 26), null)

  // Crop/zoom/rotate geometry
  assert.equal(clampEmojiZoom(0.1), 0.5)
  assert.equal(clampEmojiZoom(99), 5)
  assert.equal(coverZoomFor(400, 200, 0), 2)
  assert.equal(coverZoomFor(400, 200, 90), 2)
  assert.equal(nextRotation(270), 0)
  const rect = computeEmojiDrawRect(400, 200, 128, { ...DEFAULT_EMOJI_CROP, zoom: 2, panX: 0.25, panY: -0.25, rotate: 90, flipX: true })
  assert.equal(rect.drawW, 256)
  assert.equal(rect.drawH, 128)
  assert.equal(rect.cx, 96)
  assert.equal(rect.cy, 32)
  assert.equal(rect.scaleX, -1)
  const clamped = clampEmojiPan(10, -10, 400, 200, { zoom: 1, rotate: 0 })
  assert.ok(Math.abs(clamped.panX) <= 1 && Math.abs(clamped.panY) <= 1)
})

test('World owner reaction settings normalization, surface/type gating, emoji policy, and recent/quick keys', () => {
  // Defaults & legacy playersCanAddEmojis inheritance
  const def = normalizeWorldReactionSettings(undefined)
  assert.deepEqual(def, DEFAULT_WORLD_REACTION_SETTINGS)
  const legacy = normalizeWorldReactionSettings({ playersCanAddEmojis: true })
  assert.equal(legacy.playersCanAddEmojis, true)
  assert.equal(legacy.enabled, true)

  // Explicit false overrides legacy mirror
  const overridden = normalizeWorldReactionSettings({
    playersCanAddEmojis: true,
    reactions: { playersCanAddEmojis: false, allowedEntityTypes: ['character', 'character', 'quest'] },
  })
  assert.equal(overridden.playersCanAddEmojis, false)
  assert.deepEqual(overridden.allowedEntityTypes, ['character', 'quest'])

  // Global disable turns off every surface
  const off = normalizeWorldReactionSettings({ reactions: { enabled: false } })
  assert.equal(isReactionAllowedByWorld(off, 'entity', 'character'), false)
  assert.equal(isReactionAllowedByWorld(off, 'list', 'character'), false)
  assert.equal(isReactionAllowedByWorld(off, 'post', 'character'), false)
  assert.equal(isReactionAllowedByWorld(off, 'comment', 'character'), false)

  // Surface + entity type whitelist
  const scoped = normalizeWorldReactionSettings({
    reactions: {
      onEntities: true,
      showInLists: false,
      onPosts: true,
      onComments: false,
      allowedEntityTypes: ['character', 'journal'],
    },
  })
  assert.equal(isReactionAllowedByWorld(scoped, 'entity', 'character'), true)
  assert.equal(isReactionAllowedByWorld(scoped, 'entity', 'location'), false)
  assert.equal(isReactionAllowedByWorld(scoped, 'list', 'character'), false)
  assert.equal(isReactionAllowedByWorld(scoped, 'post', 'journal'), true)
  assert.equal(isReactionAllowedByWorld(scoped, 'post', 'location'), false)
  assert.equal(isReactionAllowedByWorld(scoped, 'comment', 'character'), false)

  // Disabling onEntities also hides list reactions
  const noEntities = normalizeWorldReactionSettings({ reactions: { onEntities: false, showInLists: true } })
  assert.equal(isReactionAllowedByWorld(noEntities, 'list', 'character'), false)

  // Custom & service emoji key policy
  const stdOnly = normalizeWorldReactionSettings({ reactions: { allowCustomEmojis: false } })
  assert.equal(isEmojiKeyAllowedByWorld(stdOnly, 'u_1f525'), true)
  assert.equal(isEmojiKeyAllowedByWorld(stdOnly, 'w_abc123'), false)
  assert.equal(isEmojiKeyAllowedByWorld(stdOnly, 's_svc99'), false)

  const noService = normalizeWorldReactionSettings({ reactions: { allowCustomEmojis: true, allowServiceEmojis: false } })
  assert.equal(isEmojiKeyAllowedByWorld(noService, 'u_1f525'), true)
  assert.equal(isEmojiKeyAllowedByWorld(noService, 'w_abc123'), true)
  assert.equal(isEmojiKeyAllowedByWorld(noService, 's_svc99'), false)

  // Recent emoji prepend/dedupe/cap & quick-react key selection
  const r1 = pushRecentEmoji(['u_2764', 'u_1f525'], 'u_1f480', 3)
  assert.deepEqual(r1, ['u_1f480', 'u_2764', 'u_1f525'])
  const r2 = pushRecentEmoji(r1, 'u_1f525', 3)
  assert.deepEqual(r2, ['u_1f525', 'u_1f480', 'u_2764'])
  const r3 = pushRecentEmoji(r2, 'u_2694', 3)
  assert.deepEqual(r3, ['u_2694', 'u_1f525', 'u_1f480'])
  assert.deepEqual(pushRecentEmoji(r3, 'invalid', 3), r3)

  const quick = buildQuickReactionKeys(
    ['s_blocked', 'u_1f480', 'u_1f525'],
    ['u_1f44d', 'u_2764', 'u_1f525'],
    3,
    (k) => isEmojiKeyAllowedByWorld(noService, k),
  )
  assert.deepEqual(quick, ['u_1f480', 'u_1f525', 'u_1f44d'])

  // Optimistic reaction overlay & snapshot reconciliation (prevents snap-back on remove)
  const bucket = {
    u_1f525: { uid: 'u1', present: false, seq: 1, committed: false },
    u_2764: { uid: 'u1', present: true, seq: 2, committed: true },
  }
  const staleBase = { u_1f525: ['u1'] }
  assert.deepEqual(applyOptimisticReactionMap(staleBase, bucket), { u_2764: ['u1'] })
  // Reconcile against stale pre-commit snapshot: neither in-flight nor unmatched committed entry drops
  assert.deepEqual(reconcileOptimisticBucket(bucket, staleBase), [])
  assert.ok(bucket.u_1f525 && bucket.u_2764)
  // Mark remove committed; still stays hidden while snapshot lags behind
  bucket.u_1f525.committed = true
  assert.deepEqual(reconcileOptimisticBucket(bucket, staleBase), [])
  assert.deepEqual(applyOptimisticReactionMap(staleBase, bucket), { u_2764: ['u1'] })
  // Once real post-commit snapshot arrives, both reconcile cleanly
  assert.deepEqual(reconcileOptimisticBucket(bucket, { u_2764: ['u1'] }).sort(), ['u_1f525', 'u_2764'])
  assert.equal(Object.keys(bucket).length, 0)
  // Master clear-all wildcard '*'
  const clearBucket = { u_1f525: { uid: '*', present: false, seq: 3, committed: true } }
  assert.deepEqual(applyOptimisticReactionMap({ u_1f525: ['u1', 'u2'], u_2764: ['u2'] }, clearBucket), { u_2764: ['u2'] })
  assert.deepEqual(reconcileOptimisticBucket(clearBucket, { u_1f525: ['u1'], u_2764: ['u2'] }), [])
  assert.deepEqual(reconcileOptimisticBucket(clearBucket, { u_2764: ['u2'] }), ['u_1f525'])
})

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
