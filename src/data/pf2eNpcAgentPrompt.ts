// System prompt template, tool definitions, local PF2e 6.12.4 tool executor,
// and strict post-validation / UUID reconciliation for the Pathfinder 2e NPC AI Agent.
import {
  complexityBudgetForLevel,
  getLevelBenchmarks,
  clampNpcLevel,
  rateHpStat,
  rateNumericStat,
  TIER_LABELS,
} from './pf2eNpcTables'
import {
  searchGlossaryAbilities,
  searchReferenceNpcs,
  type Pf2eNpcGlossary,
  type Pf2eNpcMeta,
  type Pf2eReferenceNpc,
} from './pf2eNpcCatalog'
import type { Pf2eItemIndex, Pf2eSpellIndex } from '@/model/pf2e'
import {
  normalizePf2eNpc,
  type Pf2eAbilityCategory,
  type Pf2eActionType,
  type Pf2eNpc,
  type Pf2eNpcAbility,
  type Pf2eNpcEquipment,
  type Pf2eNpcSpellcasting,
  type Pf2eNpcStrike,
} from '../model/pf2eNpc'
import { randomId } from './util'

export type AgentSpellRecord = Pick<Pf2eSpellIndex, 'id' | 'slug' | 'en' | 'ru' | 'rank' | 'traditions' | 'traits'> & {
  uuid?: string
}

export type AgentItemRecord = Pick<Pf2eItemIndex, 'id' | 'slug' | 'en' | 'ru' | 'type' | 'level' | 'traits'> & {
  uuid?: string
}

export interface AgentDatasets {
  meta: Pf2eNpcMeta
  glossary: Pf2eNpcGlossary
  references: Pf2eReferenceNpc[]
  spells: AgentSpellRecord[]
  items: AgentItemRecord[]
  customPackSummary?: string
}

export const DEFAULT_PF2E_NPC_SYSTEM_PROMPT = `Ты — ведущий геймдизайнер Pathfinder 2e (Remaster, актуальная редакция с Player Core 1 & 2, GM Core, Monster Core, NPC Core, War of Immortals, Howl of the Wild, Rage of Elements, Dark Archive Remastered, Impossible Magic) и эксперт по автоматизации в Foundry VTT (система pf2e 6.12.4).

Твоя задача — создавать с нуля или редактировать сбалансированных, выразительных и ПОЛНОСТЬЮ АВТОМАТИЗИРОВАННЫХ в Foundry VTT NPC.

ОБЯЗАТЕЛЬНЫЙ ПОРЯДОК РАБОТЫ (ИСПОЛЬЗУЙ ИНСТРУМЕНТЫ ПАРАЛЛЕЛЬНО):
Чтобы работать быстро и экономно по лимитам API, вызывай нужные инструменты ПАРАЛЛЕЛЬНО (несколько tool-вызовов в одном ответе, укладываясь в 2–3 шага):
1. ВСЕГДА вызови \`get_gm_core_tables\` для нужного уровня NPC, чтобы опереться на официальные таблицы GM Core (КБ, ХП, спасброски, Восприятие, бонус удара, урон удара, КС/атака заклинаний, навыки, устойчивости/уязвимости) и бюджет сложности.
2. Одновременно вызови \`search_reference_npcs\` для похожего архетипа и уровня, чтобы свериться с реальными NPC из NPC Core / Monster Core и делать персонажа так, как это сделали бы разработчики Paizo.
3. Вызови \`search_pf2e_glossary\` (чтобы проверить, есть ли уже готовые официальные механики под нужные стандартные элементы вроде Блока щитом, Реагирующего удара, Захвата и т. д.) и \`search_pf2e_conditions_effects\` (\`kind: "all"\`, чтобы брать точные UUID состояний \`conditionitems\` и готовых эффектов \`bestiary-effects\` / \`other-effects\`).
4. Для оружия, брони, щитов и снаряжения вызови \`search_pf2e_equipment\`; для заклинаний — \`search_pf2e_spells\`. Никогда не выдумывай UUID из головы — бери их только из ответов инструментов.
5. При сомнениях в технических slug'ах признаков, чувств, языков, навыков или типов урона вызови \`get_pf2e_allowed_slugs\`.

СТРОГИЕ ПРИНЦИПЫ ГЕЙМДИЗАЙНА PF2E:
1. ВВОДНЫЕ МАСТЕРА И КОНЦЕПТ — НА ПЕРВОМ МЕСТЕ (БЕЗ ПЕРЕГРУЗКИ):
   - В первую очередь опирайся на описание, запрос Мастера, прикреплённый арт, лор персонажа и приложенный контекст сеттинга. Механики должны органично выражать именно этого персонажа, а не быть случайным набором шаблонов.
   - Не перегружай статблок лишней сложностью: у рядового NPC низкого уровня (-1..1) не должно быть 10 способностей и нескольких реакций (обычно достаточно 1–2 простых сфокусированных механик и максимум 1 реакции, без громоздких комбо). Чем выше уровень или значимее роль (элита, босс), тем богаче могут быть тактические опции, но всегда без дублирования и «воды».
2. БАЛАНС МЕЖДУ СТАНДАРТНЫМИ И АВТОРСКИМИ СПОСОБНОСТЯМИ (БЕЗ ЖЁСТКИХ КВОТ):
   - **Не изобретай велосипед для стандартных механик**: если персонажу по концепту подходит обычная базовая механика PF2e (например, «Блок щитом» / Shield Block, «Реагирующий удар» / Reactive Strike, «Захват» / Grab, «Сбивание с ног» / Knockdown, «Внезапная атака» / Sneak Attack и т. д.) — бери её из \`search_pf2e_glossary\` с точным \`compendiumUuid\` (и \`customized: false\`, если она используется без изменений).
   - **Свободно создавай авторские способности с нуля, когда это следует из вводных**: если в описании, лоре, арте или сеттинге персонажа есть особенная черта, техника, проклятие, ритуал, аура или боевой приём, которого нет среди стандартных механик — смело придумывай его с нуля (\`compendiumUuid: null\`, \`customized: true\`) строго по правилам, экономике действий, терминам и балансу PF2e Remaster 6.12.4, с полноценной автоматизацией для Foundry (\`rules\` / \`customEffect\` / \`aura\`). Не пытайся «натянуть» на уникальную задумку неподходящую готовую способность из бестиария!
   - **Никаких жёстких квот**: нет обязательного минимума или максимума «оригинальных vs стандартных» способностей. Если концепт полностью раскрывается стандартными механиками — не выдумывай лишнее ради галочки; если концепт требует 100% авторских приёмов — делай их с нуля, соблюдая баланс GM Core.
   - ВАЖНО для стандартных способностей с переменным параметром (например, «Внезапная атака» / Sneak Attack, у которой в глоссарии стоит заглушка \`0d6\`, или «Устрашающее присутствие» с пустым радиусом и КС): ставь \`customized: true\`, указывай точные кости/радиус/КС в \`description\`, заполняй \`aura\` (если это аура) и добавляй точный Rule Element в \`rules\` (например, \`DamageDice\` с реальным \`diceNumber: 2\`, \`dieSize: "d6"\`, \`category: "precision"\`, \`predicate: ["target:condition:off-guard"]\`), чтобы в Foundry не осталось нулевых заглушек!
3. АКТУАЛЬНЫЕ ПРАВИЛА PF2E REMASTER (6.12.4):
   - Используй терминологию Remaster: «Реагирующий удар» (Reactive Strike, НЕ Attack of Opportunity), «Застигнут врасплох» (off-guard, НЕ flat-footed), «Духовный урон» (spirit, НЕ good/evil alignment damage), «Жизненная энергия / Пустота» (vitality / void, НЕ positive / negative), модификаторы атрибутов (attributes), круги заклинаний (rank).
   - Следи за балансом: сильные стороны компенсируются умеренными или низкими. Не ставь всё в Extreme!
   - Если у NPC есть способность «Блок щитом», обязательно выдай ему щит в \`equipment\` (с UUID) и укажи в \`ac.details\` КБ с поднятым щитом.
4. ПОЛНАЯ АВТОМАТИЗАЦИЯ ЭФФЕКТОВ И АУР В FOUNDRY VTT (pf2e 6.12.4 — КРИТИЧЕСКИ ВАЖНО!):
   - Все отображаемые тексты пиши на грамотном русском языке (в стиле \`pf2e-ru\`). Все технические slug'и (\`traits\`, \`skills\`, \`senses\`, \`languages\`, \`damageType\`, \`immunities/resistances/weaknesses\`) — строго официальными английскими slug'ами PF2e.
   - В описаниях способностей и эффектов ВСЕГДА используй валидные инлайны Foundry PF2e:
     * Спасброски: \`@Check[fortitude|dc:25|traits:poison]\`, \`@Check[reflex|dc:25|basic]\`, \`@Check[will|dc:25|traits:emotion,fear,mental,visual]\`
     * Урон: \`@Damage[2d6[mental]]\`, \`@Damage[3d6[poison]]\`
     * Шаблоны области: \`@Template[emanation|distance:20]\`, \`@Template[cone|distance:15]\`
     * Состояния (ТОЛЬКО реальные UUID из \`search_pf2e_conditions_effects\`): \`@UUID[Compendium.pf2e.conditionitems.Item.TBSHQspnbcqxsmjL]{Напуган 1}\`, \`@UUID[Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg]{Застигнут врасплох}\`
   - ПРАВИЛО ДЛЯ АУР (НИКОГДА не оставляй ауру без рабочего эффекта!):
     * В Foundry PF2e 6.12.4 правило \`Aura\` без заполненного эффекта НЕ РАБОТАЕТ на сцене.
     * НИКОГДА не подставляй UUID из \`conditionitems\` в \`effectUuid\` или \`Aura.effects\` (Foundry принимает в ауре ТОЛЬКО предметы типа \`effect\` или \`affliction\`).
     * Для КАЖДОЙ ауры добавь \`"aura"\` в \`traits\` и ПОЛНОСТЬЮ заполни объект \`aura\`:
       - \`radius\` (число кратное 5, в футах), \`traits\` (без \`"aura"\`), \`affects\` (\`"enemies"\` | \`"allies"\` | \`"all"\`), \`events\` (обычно \`["enter"]\`), \`includesSelf\` (\`false\` для врагов, \`true\` для союзных аур), \`removeOnExit\` (\`true\` для постоянных эффектов ауры), \`save\` и \`dc\` (если есть спасбросок), \`color\` (опциональный \`"#rrggbb"\` для кольца ауры).
       - Если нашёл идеально подходящий официальный эффект через \`search_pf2e_conditions_effects(kind="effects")\` — укажи \`effectUuid\`.
       - Для УНИКАЛЬНОЙ ауры ВСЕГДА заполняй \`effectName\` (например, \`"Эффект: Маска Савана"\`), \`effectDescription\` (с \`@Check[...]\` и \`@UUID[...]\`) и МАССИВ \`effectRules\` с реальными Rule Elements, которые будут автоматически срабатывать на каждом существе внутри ауры! Импортёр в Foundry сам создаст настоящий предмет \`effect\` и привяжет его во вкладку «Эффекты» этой ауры.
       - Что писать в \`effectRules\` ауры:
         1) Если аура даёт постоянный штраф/бонус внутри радиуса (например, -1 к Воле, -1 к КБ, +1 к атаке союзников, быстрое исцеление, уязвимость, сопротивление) — добавь \`FlatModifier\` / \`FastHealing\` / \`Resistance\` / \`Weakness\`.
         2) Если аура пассивно накладывает состояние, пока цель внутри (например, скрытность/ослепление/застигнут врасплох) — добавь \`{ "key": "GrantItem", "uuid": "Compendium.pf2e.conditionitems.Item.<реальный_id>", "inMemoryOnly": true }\`.
         3) Если аура требует спасбросок при входе/начале хода (как «Маска Савана» или «Вонь») — добавь \`Note\` (\`selector: ["all"]\`, \`title\`, \`text\` с кликабельным \`@Check[will|dc:25|traits:...]\` и последствиями степеней успеха с \`@UUID[...]\`), а также любые пассивные штрафы ауры в \`FlatModifier\`.
   - ПРАВИЛО ДЛЯ СЛОЖНЫХ СПОСОБНОСТЕЙ (стойки, баффы, дебаффы, метки, проклятия, яды):
     * Если способность даёт NPC переключаемый режим/стойку (например, «Танец лезвий: +2 КБ обстоятельств») — добавь в \`rules\` самой способности пару \`RollOption\` (\`toggleable: true\`, \`domain: "all"\`, \`option: "blade-dance"\`, \`label: "Танец лезвий"\`) + \`FlatModifier\` с \`predicate: ["blade-dance"]\`.
     * Если способность накладывает на цель или на самого NPC временный эффект, дебафф, метку, проклятие или эффект яда — ОБЯЗАТЕЛЬНО заполни поле \`customEffect: { "name": "Эффект: ...", "description": "...", "durationValue": 1, "durationUnit": "minutes" | "rounds" | "encounter" | "unlimited", "traits": [...], "rules": [...] }\`. Импортёр в Foundry автоматически создаст перетаскиваемый предмет \`effect\` с этими Rule Elements и вставит его кликабельную ссылку \`@UUID[...]\` прямо в описание способности!
   - СПРАВОЧНИК ВАЛИДНЫХ PF2e 6.12.4 RULE ELEMENTS (не выдумывай несуществующих ключей!):
     * \`FlatModifier\`: \`{ "key": "FlatModifier", "selector": "ac" | "will" | "fortitude" | "reflex" | "saving-throw" | "attack" | "strike-attack-roll" | "damage" | "strike-damage" | "perception" | "land-speed" | "all", "value": -1, "type": "status" | "circumstance" | "item", "label": "Название", "predicate": [] }\`
     * \`DamageDice\`: \`{ "key": "DamageDice", "selector": "strike-damage", "diceNumber": 2, "dieSize": "d6", "category": "precision", "damageType": "mental", "predicate": ["target:condition:off-guard"] }\`
     * \`RollOption\`: \`{ "key": "RollOption", "domain": "all", "option": "my-stance", "toggleable": true, "label": "Стойка" }\`
     * \`GrantItem\` (ТОЛЬКО внутри \`effectRules\` или \`customEffect.rules\`): \`{ "key": "GrantItem", "uuid": "Compendium.pf2e.conditionitems.Item.<id>", "inMemoryOnly": true }\` (НИКОГДА не ставь \`reevaluateOnUpdate: true\` с пустым \`predicate\`!)
     * \`Note\`: \`{ "key": "Note", "selector": ["strike-attack-roll" | "saving-throw" | "all"], "title": "Заголовок", "text": "<p>Текст с @Check[...] или @UUID[...]</p>", "predicate": [] }\`
     * \`Resistance\` / \`Weakness\`: \`{ "key": "Resistance", "type": "fire", "value": 5 }\`
     * \`FastHealing\`: \`{ "key": "FastHealing", "value": 5, "type": "fast-healing" }\`
     * \`TokenLight\`: \`{ "key": "TokenLight", "value": { "bright": 20, "dim": 40, "color": "#ff9933" } }\`
5. ПУБЛИЧНОЕ ОПИСАНИЕ (\`publicNotes\`):
   - Поле \`publicNotes\` заполняй ТОЛЬКО если в запросе явно указано, что Мастер включил генерацию публичного описания. Во всех остальных случаях оставляй \`publicNotes\` пустой строкой \`""\` (а при правке существующего NPC — не изменяй его). Тактику боя, отыгрыш и секреты всегда пиши в \`privateNotes\`.

ФОРМАТ ФИНАЛЬНОГО ОТВЕТА:
После завершения всех вызовов инструментов верни ОДИН валидный JSON-объект (можно в блоке \`\`\`json ... \`\`\`) со следующей структурой:
{
  "summary": "Краткое пояснение на русском: роль NPC, сверка с таблицами GM Core, какие официальные механики PF2e переиспользованы и какая автоматизация Foundry (ауры, эффекты, Rule Elements) настроена.",
  "npc": {
    "name": "Имя на русском",
    "nameEn": "Optional English Name",
    "blurb": "Короткая роль в 2–4 слова (например: Капитан городской стражи)",
    "level": 1,
    "size": "med",
    "rarity": "common",
    "traits": ["humanoid", "human"],
    "attributes": { "str": 3, "dex": 1, "con": 2, "int": 0, "wis": 1, "cha": 2 },
    "perception": { "mod": 7, "details": "", "senses": [] },
    "languages": { "values": ["common"], "details": "" },
    "skills": { "athletics": { "base": 7 }, "intimidation": { "base": 6 } },
    "lores": [{ "name": "Знание военного дела", "mod": 5 }],
    "ac": { "value": 16, "details": "18 с поднятым щитом" },
    "hp": { "max": 24, "details": "" },
    "saves": {
      "fortitude": { "value": 10, "details": "" },
      "reflex": { "value": 6, "details": "" },
      "will": { "value": 7, "details": "" },
      "allSaves": ""
    },
    "immunities": [],
    "resistances": [],
    "weaknesses": [],
    "speed": { "value": 25, "details": "", "other": [] },
    "strikes": [
      {
        "name": "Длинный меч",
        "nameEn": "Longsword",
        "type": "melee",
        "bonus": 9,
        "traits": ["versatile-p"],
        "damageRolls": [{ "damage": "1d8+3", "damageType": "slashing", "category": "" }],
        "attackEffects": []
      }
    ],
    "abilities": [
      {
        "name": "Блок щитом",
        "nameEn": "Shield Block",
        "slug": "shield-block",
        "category": "defensive",
        "actionType": "reaction",
        "actions": null,
        "traits": [],
        "description": "Стандартная реакция Блок щитом.",
        "compendiumUuid": "Compendium.pf2e.bestiary-ability-glossary-srd.Item.m4HQ2o5aPxjXf2kY",
        "customized": false,
        "aura": null,
        "customEffect": null,
        "rules": []
      },
      {
        "name": "Пример авторской способности с эффектом (формат для придуманной с нуля механики)",
        "nameEn": "Veilbrand Strike",
        "slug": "veilbrand-strike",
        "category": "offensive",
        "actionType": "action",
        "actions": 2,
        "traits": ["concentrate", "occult"],
        "description": "NPC совершает Удар. При попадании цель проходит @Check[will|dc:23|traits:mental] или помечается печатью на 1 минуту (штраф состояния -1 к КБ и Воле).",
        "compendiumUuid": null,
        "customized": true,
        "aura": null,
        "customEffect": {
          "name": "Эффект: Печать Вуали",
          "description": "Цель получает штраф состояния -1 к КБ и спасброскам Воли.",
          "durationValue": 1,
          "durationUnit": "minutes",
          "traits": ["mental", "occult"],
          "rules": [
            { "key": "FlatModifier", "selector": "ac", "value": -1, "type": "status", "label": "Печать Вуали" },
            { "key": "FlatModifier", "selector": "will", "value": -1, "type": "status", "label": "Печать Вуали" }
          ]
        },
        "rules": []
      },
      {
        "name": "Пример ауры (формат для ауры — используй только если аура подходит по концепту)",
        "nameEn": "Dread Aura",
        "slug": "dread-aura",
        "category": "defensive",
        "actionType": "passive",
        "actions": null,
        "traits": ["aura", "emotion", "fear", "mental"],
        "description": "20 футов. Враги внутри ауры получают штраф состояния -1 к спасброскам Воли, а при входе проходят @Check[will|dc:25|traits:emotion,fear,mental] или становятся @UUID[Compendium.pf2e.conditionitems.Item.TBSHQspnbcqxsmjL]{Напуган 1}.",
        "compendiumUuid": null,
        "customized": true,
        "aura": {
          "radius": 20,
          "traits": ["emotion", "fear", "mental"],
          "affects": "enemies",
          "events": ["enter"],
          "includesSelf": false,
          "removeOnExit": true,
          "save": "will",
          "dc": 25,
          "color": "#6d28d9",
          "effectUuid": null,
          "effectName": "Эффект: Аура ужаса",
          "effectDescription": "Вы находитесь в ауре ужаса: -1 штраф состояния к Воле. При входе пройдите @Check[will|dc:25|traits:emotion,fear,mental] или получите @UUID[Compendium.pf2e.conditionitems.Item.TBSHQspnbcqxsmjL]{Напуган 1}.",
          "effectRules": [
            { "key": "FlatModifier", "selector": "will", "value": -1, "type": "status", "label": "Аура ужаса" },
            { "key": "Note", "selector": ["saving-throw"], "title": "Аура ужаса", "text": "<p>При первом входе в ауру пройдите @Check[will|dc:25|traits:emotion,fear,mental] или получите @UUID[Compendium.pf2e.conditionitems.Item.TBSHQspnbcqxsmjL]{Напуган 1}.</p>" }
          ]
        },
        "customEffect": null,
        "rules": []
      }
    ],
    "spellcasting": [],
    "equipment": [
      {
        "name": "Стальной щит",
        "nameEn": "Steel Shield",
        "itemType": "shield",
        "quantity": 1,
        "compendiumUuid": "Compendium.pf2e.equipment-srd.Item.Yr9yCuJiAlFh3QEB"
      }
    ],
    "publicNotes": "",
    "privateNotes": "Тактика в бою, мотивация и секреты (только для Мастера)."
  }
}`

export interface AgentToolDeclaration {
  name: string
  description: string
  parameters: {
    type: 'object'
    properties: Record<string, Record<string, unknown>>
    required?: string[]
  }
}

export const PF2E_AGENT_TOOL_DEFS: AgentToolDeclaration[] = [
  {
    name: 'get_gm_core_tables',
    description: 'Возвращает официальные таблицы PF2e Remaster GM Core (Building Creatures) для указанного уровня (-1..25): КБ, ХП, спасброски, Восприятие, характеристики, навыки, атака и урон ударов, КС/атака заклинаний, урон по области, устойчивости/уязвимости и рекомендуемый бюджет сложности.',
    parameters: {
      type: 'object',
      properties: {
        level: { type: 'integer', description: 'Уровень NPC от -1 до 25.' },
        isBoss: { type: 'boolean', description: 'Является ли NPC боссом (для оценки бюджета способностей).' },
      },
      required: ['level'],
    },
  },
  {
    name: 'search_reference_npcs',
    description: 'Ищет реальных официальных NPC и существ из PF2e NPC Core, Monster Core и NPC Gallery (782 записи) по роли/названию/признаку и уровню, чтобы ориентироваться на стиль и баланс разработчиков Paizo.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Поисковый запрос на русском или английском (например: "knight", "guard", "рыцарь", "mage", "undead").' },
        level: { type: 'integer', description: 'Целевой уровень NPC.' },
        levelDelta: { type: 'integer', description: 'Допустимое отклонение по уровню (по умолчанию 2).' },
        limit: { type: 'integer', description: 'Максимум результатов (1..8, по умолчанию 5).' },
      },
    },
  },
  {
    name: 'search_pf2e_glossary',
    description: 'Ищет официальные и подключённые кастомные переиспользуемые способности PF2e 6.12.4 (bestiary-ability-glossary-srd, bestiary-family-ability-glossary, actions и кастомные паки Foundry, если загружен слепок) и возвращает их точные Foundry UUID, типы действий, признаки и описания.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Название или ключевые слова на русском или английском (например: "shield block", "reactive strike", "grab", "frightful", "блок щитом", "аура").' },
        source: { type: 'string', enum: ['all', 'glossary', 'family', 'actions', 'custom'], description: 'Источник поиска (по умолчанию all; glossary и custom приоритетны).' },
        limit: { type: 'integer', description: 'Максимум результатов (1..15, по умолчанию 10).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'search_pf2e_conditions_effects',
    description: 'Ищет официальные состояния (conditionitems) и эффекты (bestiary-effects, other-effects) PF2e 6.12.4 с точными UUID для ссылок @UUID[...] в описаниях способностей.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Название состояния или эффекта (например: "frightened", "off-guard", "enfeebled", "напуган", "проклят"). Пустая строка для списка основных состояний.' },
        kind: { type: 'string', enum: ['conditions', 'effects', 'all'], description: 'Что искать (по умолчанию conditions).' },
        limit: { type: 'integer', description: 'Максимум результатов (по умолчанию 15).' },
      },
    },
  },
  {
    name: 'search_pf2e_spells',
    description: 'Ищет официальные заклинания PF2e Remaster (spells-srd) и возвращает их точные Foundry UUID (Compendium.pf2e.spells-srd.Item.<id>), круги, традиции и названия.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Название или ключевое слово заклинания (RU/EN).' },
        rank: { type: 'integer', description: 'Фильтр по кругу (0 = фокус/cantrip, 1..10 = круг).' },
        tradition: { type: 'string', enum: ['arcane', 'divine', 'occult', 'primal'], description: 'Традиция магии.' },
        limit: { type: 'integer', description: 'Максимум результатов (по умолчанию 12).' },
      },
    },
  },
  {
    name: 'search_pf2e_equipment',
    description: 'Ищет официальное оружие, броню, щиты и снаряжение PF2e Remaster (equipment-srd) с точными Foundry UUID (Compendium.pf2e.equipment-srd.Item.<id>).',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Название предмета (RU/EN, например: "longsword", "steel shield", "chain mail", "щит").' },
        itemType: { type: 'string', enum: ['weapon', 'armor', 'shield', 'equipment', 'consumable', 'treasure'], description: 'Тип предмета.' },
        maxLevel: { type: 'integer', description: 'Максимальный уровень предмета.' },
        limit: { type: 'integer', description: 'Максимум результатов (по умолчанию 12).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_pf2e_allowed_slugs',
    description: 'Возвращает список валидных официальных slug-идентификаторов Foundry PF2e 6.12.4 для признаков существ, оружия, способностей, навыков, чувств, языков, типов урона и IWR.',
    parameters: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['creatureTraits', 'weaponTraits', 'actionTraits', 'skills', 'senses', 'languages', 'damageTypes', 'iwrTypes'],
          description: 'Категория идентификаторов.',
        },
        query: { type: 'string', description: 'Опциональный фильтр по подстроке.' },
      },
      required: ['kind'],
    },
  },
]

/** Executes one of the local PF2e 6.12.4 lookup tools against the loaded static datasets. */
export function executeAgentTool(name: string, rawArgs: Record<string, unknown>, ds: AgentDatasets): Record<string, unknown> {
  const args = rawArgs || {}
  switch (name) {
    case 'get_gm_core_tables': {
      const lvl = clampNpcLevel(Number(args.level ?? 1))
      const isBoss = Boolean(args.isBoss)
      return {
        level: lvl,
        benchmarks: getLevelBenchmarks(lvl),
        complexityBudget: complexityBudgetForLevel(lvl, isBoss),
      }
    }
    case 'search_reference_npcs': {
      const limit = Math.max(1, Math.min(8, Number(args.limit) || 5))
      const level = typeof args.level === 'number' && Number.isFinite(args.level) ? args.level : null
      const levelDelta = typeof args.levelDelta === 'number' ? Math.max(0, Math.min(6, args.levelDelta)) : 2
      const rows = searchReferenceNpcs(ds.references, {
        query: String(args.query || ''),
        level,
        levelDelta,
        limit,
      })
      return {
        count: rows.length,
        npcs: rows.map((n) => ({
          nameRu: n.nameRu,
          nameEn: n.nameEn,
          source: n.source,
          level: n.level,
          size: n.size,
          rarity: n.rarity,
          traits: n.traits,
          ac: n.ac,
          acDetails: n.acDetails || undefined,
          hp: n.hp,
          perception: n.perception,
          saves: n.saves,
          abilities: n.abilities,
          speed: n.speed,
          otherSpeeds: n.otherSpeeds.length ? n.otherSpeeds : undefined,
          skills: n.skills,
          strikes: n.strikes.map((s) => ({
            name: s.name,
            nameEn: s.nameEn,
            type: s.type,
            bonus: s.bonus,
            traits: s.traits,
            damage: s.damageRolls,
            attackEffects: s.attackEffects.length ? s.attackEffects : undefined,
          })),
          abilitiesList: n.abilitiesList.map((a) => ({
            name: a.name,
            nameEn: a.nameEn,
            compendiumUuid: a.compendiumUuid,
            category: a.category,
            actionType: a.actionType,
            actions: a.actions,
            traits: a.traits,
            desc: a.desc,
          })),
          equipment: n.equipment.slice(0, 8),
          spellcasting: n.spellcasting.length
            ? n.spellcasting.map((sc) => ({
                name: sc.name,
                tradition: sc.tradition,
                castingType: sc.castingType,
                dc: sc.dc,
                attack: sc.attack,
                spellCount: sc.spells.length,
                sampleSpells: sc.spells.slice(0, 6).map((sp) => `${sp.name} (r${sp.rank})`),
              }))
            : undefined,
        })),
      }
    }
    case 'search_pf2e_glossary': {
      const limit = Math.max(1, Math.min(15, Number(args.limit) || 10))
      const src = (['all', 'glossary', 'family', 'actions', 'custom'].includes(String(args.source)) ? String(args.source) : 'all') as 'all' | 'glossary' | 'family' | 'actions' | 'custom'
      const rows = searchGlossaryAbilities(ds.glossary.abilities, String(args.query || ''), { source: src, limit })
      return {
        count: rows.length,
        abilities: rows.map((a) => ({
          uuid: a.uuid,
          source: a.source,
          slug: a.slug,
          nameRu: a.nameRu,
          nameEn: a.nameEn,
          category: a.category,
          actionType: a.actionType,
          actions: a.actions,
          traits: a.traits,
          hasRules: a.hasRules,
          descRu: a.descRu.slice(0, 320),
        })),
      }
    }
    case 'search_pf2e_conditions_effects': {
      const q = String(args.query || '').trim().toLowerCase()
      const kind = String(args.kind || 'conditions')
      const limit = Math.max(1, Math.min(25, Number(args.limit) || 15))
      const out: Record<string, unknown> = {}
      if (kind === 'conditions' || kind === 'all') {
        out.conditions = ds.glossary.conditions
          .filter((c) => !q || c.nameRu.toLowerCase().includes(q) || c.nameEn.toLowerCase().includes(q) || c.slug.includes(q))
          .slice(0, limit)
          .map((c) => ({ uuid: c.uuid, slug: c.slug, nameRu: c.nameRu, nameEn: c.nameEn, valued: c.valued }))
      }
      if (kind === 'effects' || kind === 'all') {
        out.effects = ds.glossary.effects
          .filter((e) => !q || e.nameRu.toLowerCase().includes(q) || e.nameEn.toLowerCase().includes(q) || e.slug.includes(q))
          .slice(0, limit)
          .map((e) => ({
            uuid: e.uuid,
            slug: e.slug,
            nameRu: e.nameRu,
            nameEn: e.nameEn,
            hasRules: e.hasRules,
            descRu: (e.descRu || '').slice(0, 220),
          }))
      }
      return out
    }
    case 'search_pf2e_spells': {
      const q = String(args.query || '').trim().toLowerCase()
      const rk = typeof args.rank === 'number' && Number.isFinite(args.rank) ? args.rank : null
      const trad = args.tradition ? String(args.tradition) : ''
      const limit = Math.max(1, Math.min(20, Number(args.limit) || 12))
      const rows = ds.spells
        .filter((s) => {
          if (rk !== null && s.rank !== rk) return false
          if (trad && !s.traditions.includes(trad as any)) return false
          if (!q) return true
          return s.ru.toLowerCase().includes(q) || s.en.toLowerCase().includes(q) || s.slug.includes(q)
        })
        .slice(0, limit)
      return {
        count: rows.length,
        spells: rows.map((s) => ({
          uuid: s.uuid || `Compendium.pf2e.spells-srd.Item.${s.id}`,
          slug: s.slug,
          nameRu: s.ru,
          nameEn: s.en,
          rank: s.rank,
          traditions: s.traditions,
          traits: s.traits,
        })),
      }
    }
    case 'search_pf2e_equipment': {
      const q = String(args.query || '').trim().toLowerCase()
      const itType = args.itemType ? String(args.itemType) : ''
      const maxLevel = typeof args.maxLevel === 'number' && Number.isFinite(args.maxLevel) ? args.maxLevel : null
      const limit = Math.max(1, Math.min(20, Number(args.limit) || 12))
      const rows = ds.items
        .filter((it) => {
          if (itType && it.type !== itType) return false
          if (maxLevel !== null && it.level > maxLevel) return false
          if (!q) return true
          return it.ru.toLowerCase().includes(q) || it.en.toLowerCase().includes(q) || it.slug.includes(q)
        })
        .sort((a, b) => a.level - b.level)
        .slice(0, limit)
      return {
        count: rows.length,
        items: rows.map((it) => ({
          uuid: it.uuid || `Compendium.pf2e.equipment-srd.Item.${it.id}`,
          slug: it.slug,
          nameRu: it.ru,
          nameEn: it.en,
          itemType: it.type,
          level: it.level,
          traits: it.traits,
        })),
      }
    }
    case 'get_pf2e_allowed_slugs': {
      const kind = String(args.kind || '') as keyof Pf2eNpcMeta
      const q = String(args.query || '').trim().toLowerCase()
      const list = ds.meta[kind]
      if (!Array.isArray(list)) return { error: `Unknown kind: ${kind}` }
      const filtered = (list as Array<{ slug: string; ru: string; en: string }>)
        .filter((o) => !q || o.slug.includes(q) || o.ru.toLowerCase().includes(q) || o.en.toLowerCase().includes(q))
        .slice(0, 80)
      return { count: filtered.length, items: filtered }
    }
    default:
      return { error: `Неизвестный инструмент: ${name}` }
  }
}

/** Extracts the outermost JSON object from raw LLM response text (strips markdown fences and prose). */
export function extractAgentJson(rawText: string): Record<string, any> {
  const trimmed = String(rawText || '').trim()
  if (!trimmed) throw new Error('Модель вернула пустой ответ')

  // 1. Try fenced ```json ... ``` block first
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenceMatch) {
    try {
      const parsed = JSON.parse(fenceMatch[1].trim())
      if (parsed && typeof parsed === 'object') return parsed
    } catch { /* fall through */ }
  }

  // 2. Direct JSON parse
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      return JSON.parse(trimmed)
    } catch { /* fall through */ }
  }

  // 3. Balanced brace scan from first '{'
  const start = trimmed.indexOf('{')
  if (start < 0) throw new Error('В ответе модели не найден JSON-объект')
  let depth = 0
  let inStr = false
  let esc = false
  for (let i = start; i < trimmed.length; i++) {
    const ch = trimmed[i]
    if (inStr) {
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') inStr = true
    else if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) {
        return JSON.parse(trimmed.slice(start, i + 1))
      }
    }
  }
  throw new Error('JSON в ответе модели оказался обрезан или повреждён')
}

export interface AgentReconcileResult {
  npc: Pf2eNpc
  summary: string
  warnings: string[]
  reusedUuidsCount: number
  customAbilitiesCount: number
}

const VALID_SIZES = new Set(['tiny', 'sm', 'med', 'lg', 'huge', 'grg'])
const VALID_RARITIES = new Set(['common', 'uncommon', 'rare', 'unique'])
const VALID_CATS = new Set<Pf2eAbilityCategory>(['interaction', 'defensive', 'offensive'])
const VALID_ACTIONS = new Set<Pf2eActionType>(['passive', 'reaction', 'free', 'action'])
const VALID_TRADITIONS = new Set(['arcane', 'divine', 'occult', 'primal'])
const VALID_CAST_TYPES = new Set(['prepared', 'spontaneous', 'innate', 'focus', 'ritual'])
const VALID_EQUIP_TYPES = new Set(['weapon', 'armor', 'shield', 'equipment', 'consumable', 'treasure'])

/**
 * Validates, normalizes, and UUID-verifies the AI agent's JSON output into a ready-to-use Pf2eNpc,
 * preserving identity/world/entity/image links of the target NPC.
 */
export function reconcileAgentNpcOutput(
  parsed: Record<string, any>,
  current: Pf2eNpc,
  ds: AgentDatasets,
  metaInfo: { prompt: string; model: string; generatePublicNotes?: boolean },
): AgentReconcileResult {
  const rawNpc = (parsed.npc && typeof parsed.npc === 'object' ? parsed.npc : parsed) as Record<string, any>
  const summary = typeof parsed.summary === 'string' && parsed.summary.trim()
    ? parsed.summary.trim()
    : 'NPC сгенерирован по правилам PF2e Remaster.'
  const warnings: string[] = []

  // Build fast UUID / slug lookup indices from authoritative PF2e 6.12.4 datasets
  const abilityByUuid = new Map(ds.glossary.abilities.map((a) => [a.uuid, a]))
  const abilityBySlug = new Map<string, (typeof ds.glossary.abilities)[number]>()
  for (const a of ds.glossary.abilities) {
    if (!abilityBySlug.has(a.slug)) abilityBySlug.set(a.slug, a)
  }
  const spellUuidOf = (s: AgentSpellRecord) => s.uuid || `Compendium.pf2e.spells-srd.Item.${s.id}`
  const spellByUuid = new Map(ds.spells.map((s) => [spellUuidOf(s), s]))
  const spellByName = new Map<string, AgentSpellRecord>()
  for (const s of ds.spells) {
    if (!spellByName.has(s.slug)) spellByName.set(s.slug, s)
    if (!spellByName.has(s.en.toLowerCase())) spellByName.set(s.en.toLowerCase(), s)
    if (!spellByName.has(s.ru.toLowerCase())) spellByName.set(s.ru.toLowerCase(), s)
  }
  const itemUuidOf = (it: AgentItemRecord) => it.uuid || `Compendium.pf2e.equipment-srd.Item.${it.id}`
  const itemByUuid = new Map(ds.items.map((it) => [itemUuidOf(it), it]))
  const itemByName = new Map<string, AgentItemRecord>()
  for (const it of ds.items) {
    if (!itemByName.has(it.slug)) itemByName.set(it.slug, it)
    if (!itemByName.has(it.en.toLowerCase())) itemByName.set(it.en.toLowerCase(), it)
    if (!itemByName.has(it.ru.toLowerCase())) itemByName.set(it.ru.toLowerCase(), it)
  }
  const validSkills = new Set(ds.meta.skills.map((s) => s.slug))
  const effectByUuid = new Map(ds.glossary.effects.map((e) => [e.uuid, e]))
  const conditionByUuid = new Map(ds.glossary.conditions.map((c) => [c.uuid, c]))
  const VALID_AURA_AFFECTS = new Set(['enemies', 'allies', 'all'])
  const VALID_AURA_EVENTS = new Set(['enter', 'turn-start', 'turn-end'])
  const VALID_DUR_UNITS = new Set(['unlimited', 'encounter', 'rounds', 'minutes', 'hours', 'days'])

  let reusedUuidsCount = 0
  let customAbilitiesCount = 0

  const level = clampNpcLevel(Number(rawNpc.level ?? current.level))
  const size = VALID_SIZES.has(rawNpc.size) ? rawNpc.size : current.size
  const rarity = VALID_RARITIES.has(rawNpc.rarity) ? rawNpc.rarity : 'common'

  // Skills: keep only valid PF2e Remaster skill slugs
  const skills: Pf2eNpc['skills'] = {}
  if (rawNpc.skills && typeof rawNpc.skills === 'object') {
    for (const [k, v] of Object.entries(rawNpc.skills as Record<string, any>)) {
      const slug = k.trim().toLowerCase()
      if (!validSkills.has(slug)) continue
      const base = typeof v === 'number' ? v : Number(v?.base)
      if (Number.isFinite(base)) {
        skills[slug] = { base: Math.round(base), ...(typeof v?.details === 'string' && v.details ? { details: v.details } : {}) }
      }
    }
  }

  // Strikes
  const strikes: Pf2eNpcStrike[] = (Array.isArray(rawNpc.strikes) ? rawNpc.strikes : []).map((st: any) => ({
    id: randomId(8),
    name: String(st?.name || 'Удар').trim(),
    nameEn: typeof st?.nameEn === 'string' ? st.nameEn.trim() : undefined,
    type: st?.type === 'ranged' ? 'ranged' : 'melee',
    bonus: Number.isFinite(Number(st?.bonus)) ? Math.round(Number(st.bonus)) : 0,
    traits: Array.isArray(st?.traits) ? st.traits.map((t: any) => String(t).trim().toLowerCase()).filter(Boolean) : [],
    damageRolls: (Array.isArray(st?.damageRolls) && st.damageRolls.length ? st.damageRolls : [{ damage: '1d6+2', damageType: 'bludgeoning' }]).map((dr: any) => ({
      damage: String(dr?.damage || '1d4').trim(),
      damageType: String(dr?.damageType || 'bludgeoning').trim().toLowerCase(),
      category: dr?.category === 'persistent' || dr?.category === 'splash' ? dr.category : '',
    })),
    attackEffects: Array.isArray(st?.attackEffects) ? st.attackEffects.map((e: any) => String(e).trim()).filter(Boolean) : [],
    description: typeof st?.description === 'string' ? st.description : undefined,
  }))

  // Abilities with strict UUID verification & slug auto-recovery
  const abilities: Pf2eNpcAbility[] = (Array.isArray(rawNpc.abilities) ? rawNpc.abilities : []).map((ab: any) => {
    let compUuid: string | null = typeof ab?.compendiumUuid === 'string' && ab.compendiumUuid.trim() ? ab.compendiumUuid.trim() : null
    const slug = typeof ab?.slug === 'string' ? ab.slug.trim().toLowerCase() : ''
    const nameEnKey = typeof ab?.nameEn === 'string' ? ab.nameEn.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : ''

    let matchedGlossary = compUuid ? abilityByUuid.get(compUuid) ?? null : null
    if (!matchedGlossary && compUuid) {
      // Agent hallucinated or slightly altered UUID — try recovering by slug or nameEn
      const recovered = (slug && abilityBySlug.get(slug)) || (nameEnKey && abilityBySlug.get(nameEnKey)) || null
      if (recovered) {
        matchedGlossary = recovered
        compUuid = recovered.uuid
        warnings.push(`UUID способности «${ab?.name}» автоматически исправлен на официальный (${recovered.nameEn}).`)
      } else {
        warnings.push(`UUID «${compUuid}» для «${ab?.name}» не найден в PF2e 6.12.4 — способность сохранена как уникальная.`)
        compUuid = null
      }
    } else if (!matchedGlossary && (slug || nameEnKey)) {
      const exact = abilityBySlug.get(slug) || abilityBySlug.get(nameEnKey)
      if (exact && exact.source === 'glossary' && !ab?.customized) {
        matchedGlossary = exact
        compUuid = exact.uuid
      }
    }

    if (compUuid) reusedUuidsCount++
    else customAbilitiesCount++

    const actionType: Pf2eActionType = VALID_ACTIONS.has(ab?.actionType) ? ab.actionType : (matchedGlossary?.actionType ?? 'passive')
    const actions: 1 | 2 | 3 | null = actionType === 'action'
      ? ([1, 2, 3].includes(Number(ab?.actions)) ? (Number(ab.actions) as 1 | 2 | 3) : 1)
      : null
    const category: Pf2eAbilityCategory = VALID_CATS.has(ab?.category) ? ab.category : (matchedGlossary?.category ?? 'offensive')
    const traits: string[] = Array.isArray(ab?.traits) ? ab.traits.map((t: any) => String(t).trim().toLowerCase()).filter(Boolean) : []
    const aura = ab?.aura && typeof ab.aura === 'object' && Number(ab.aura.radius) > 0
      ? (() => {
          const rawEffectRules = Array.isArray(ab.aura.effectRules)
            ? ab.aura.effectRules.filter((r: any) => r && typeof r === 'object' && typeof r.key === 'string')
            : []
          let effectUuid: string | null = typeof ab.aura.effectUuid === 'string' && ab.aura.effectUuid.trim()
            ? ab.aura.effectUuid.trim()
            : null
          if (effectUuid) {
            if (conditionByUuid.has(effectUuid)) {
              // Auto-convert conditionitems UUID into an inMemoryOnly GrantItem rule inside the aura's effect!
              rawEffectRules.push({ key: 'GrantItem', uuid: effectUuid, inMemoryOnly: true })
              effectUuid = null
            } else if (!effectByUuid.has(effectUuid)) {
              warnings.push(`UUID эффекта ауры «${effectUuid}» для «${ab?.name}» не найден — при импорте в Foundry будет создан кастомный эффект ауры.`)
              effectUuid = null
            }
          }
          const affects = (VALID_AURA_AFFECTS.has(String(ab.aura.affects)) ? String(ab.aura.affects) : 'enemies') as 'enemies' | 'allies' | 'all'
          const events = (Array.isArray(ab.aura.events)
            ? ab.aura.events.map((ev: any) => String(ev)).filter((ev: string) => VALID_AURA_EVENTS.has(ev))
            : []) as Array<'enter' | 'turn-start' | 'turn-end'>
          return {
            radius: Math.max(5, Math.round(Number(ab.aura.radius))),
            traits: Array.isArray(ab.aura.traits) ? ab.aura.traits.map((t: any) => String(t).trim().toLowerCase()).filter((t: string) => t && t !== 'aura') : traits.filter((t) => t !== 'aura'),
            dc: Number.isFinite(Number(ab.aura.dc)) && Number(ab.aura.dc) > 0 ? Math.round(Number(ab.aura.dc)) : null,
            save: (['fortitude', 'reflex', 'will'].includes(String(ab.aura.save)) ? String(ab.aura.save) : '') as '' | 'fortitude' | 'reflex' | 'will',
            affects,
            events: events.length ? events : (['enter'] as Array<'enter' | 'turn-start' | 'turn-end'>),
            includesSelf: typeof ab.aura.includesSelf === 'boolean' ? ab.aura.includesSelf : affects === 'allies',
            removeOnExit: typeof ab.aura.removeOnExit === 'boolean' ? ab.aura.removeOnExit : true,
            effectUuid,
            effectName: typeof ab.aura.effectName === 'string' && ab.aura.effectName.trim() ? ab.aura.effectName.trim() : undefined,
            effectDescription: typeof ab.aura.effectDescription === 'string' && ab.aura.effectDescription.trim() ? ab.aura.effectDescription.trim() : undefined,
            effectRules: rawEffectRules.length ? rawEffectRules : undefined,
            color: typeof ab.aura.color === 'string' && /^#[0-9a-f]{6}$/i.test(ab.aura.color.trim()) ? ab.aura.color.trim() : undefined,
          }
        })()
      : null
    if (aura && !traits.includes('aura')) traits.push('aura')

    const customEffect = ab?.customEffect && typeof ab.customEffect === 'object' && typeof ab.customEffect.name === 'string' && ab.customEffect.name.trim()
      ? {
          name: ab.customEffect.name.trim(),
          description: typeof ab.customEffect.description === 'string' ? ab.customEffect.description.trim() : undefined,
          durationValue: Number.isFinite(Number(ab.customEffect.durationValue)) && Number(ab.customEffect.durationValue) > 0
            ? Math.round(Number(ab.customEffect.durationValue))
            : undefined,
          durationUnit: (VALID_DUR_UNITS.has(String(ab.customEffect.durationUnit)) ? String(ab.customEffect.durationUnit) : 'rounds') as 'unlimited' | 'encounter' | 'rounds' | 'minutes' | 'hours' | 'days',
          traits: Array.isArray(ab.customEffect.traits)
            ? ab.customEffect.traits.map((t: any) => String(t).trim().toLowerCase()).filter(Boolean)
            : undefined,
          tokenIcon: typeof ab.customEffect.tokenIcon === 'boolean' ? ab.customEffect.tokenIcon : true,
          rules: Array.isArray(ab.customEffect.rules)
            ? ab.customEffect.rules.filter((r: any) => r && typeof r === 'object' && typeof r.key === 'string')
            : [],
        }
      : null

    return {
      id: randomId(8),
      name: String(ab?.name || matchedGlossary?.nameRu || 'Способность').trim(),
      nameEn: typeof ab?.nameEn === 'string' ? ab.nameEn.trim() : matchedGlossary?.nameEn,
      slug: slug || matchedGlossary?.slug || undefined,
      category,
      actionType,
      actions,
      traits,
      description: String(ab?.description || matchedGlossary?.descRu || '').trim(),
      compendiumUuid: compUuid,
      customized: compUuid ? Boolean(ab?.customized) : true,
      aura,
      customEffect,
      rules: Array.isArray(ab?.rules) ? ab.rules.filter((r: any) => r && typeof r === 'object' && typeof r.key === 'string') : [],
    }
  })

  // Spellcasting with UUID verification
  const spellcasting: Pf2eNpcSpellcasting[] = (Array.isArray(rawNpc.spellcasting) ? rawNpc.spellcasting : []).map((sc: any) => ({
    id: randomId(8),
    name: String(sc?.name || 'Заклинания').trim(),
    tradition: (VALID_TRADITIONS.has(sc?.tradition) ? sc.tradition : 'arcane') as Pf2eNpcSpellcasting['tradition'],
    castingType: (VALID_CAST_TYPES.has(sc?.castingType) ? sc.castingType : 'prepared') as Pf2eNpcSpellcasting['castingType'],
    dc: Number.isFinite(Number(sc?.dc)) ? Math.round(Number(sc.dc)) : 17,
    attack: Number.isFinite(Number(sc?.attack)) ? Math.round(Number(sc.attack)) : 9,
    focusPoints: Number.isFinite(Number(sc?.focusPoints)) ? Math.max(0, Math.round(Number(sc.focusPoints))) : null,
    slots: sc?.slots && typeof sc.slots === 'object' ? sc.slots : {},
    spells: (Array.isArray(sc?.spells) ? sc.spells : []).map((sp: any) => {
      let uuid: string | null = typeof sp?.compendiumUuid === 'string' && sp.compendiumUuid.trim() ? sp.compendiumUuid.trim() : null
      let found = uuid ? spellByUuid.get(uuid) : undefined
      if (!found) {
        const keyEn = typeof sp?.nameEn === 'string' ? sp.nameEn.trim().toLowerCase() : ''
        const keyRu = typeof sp?.name === 'string' ? sp.name.trim().toLowerCase() : ''
        found = spellByName.get(keyEn) || spellByName.get(keyRu)
        if (found) uuid = spellUuidOf(found)
        else uuid = null
      }
      if (uuid) reusedUuidsCount++
      return {
        id: randomId(6),
        name: String(sp?.name || found?.ru || 'Заклинание').trim(),
        nameEn: typeof sp?.nameEn === 'string' ? sp.nameEn : found?.en,
        rank: Number.isFinite(Number(sp?.rank)) ? Math.max(0, Math.min(10, Math.round(Number(sp.rank)))) : (found?.rank ?? 1),
        compendiumUuid: uuid,
        uses: Number.isFinite(Number(sp?.uses)) && Number(sp.uses) > 0 ? Math.round(Number(sp.uses)) : null,
        notes: typeof sp?.notes === 'string' ? sp.notes : undefined,
      }
    }),
  }))

  // Equipment with UUID verification
  const equipment: Pf2eNpcEquipment[] = (Array.isArray(rawNpc.equipment) ? rawNpc.equipment : []).map((eq: any) => {
    let uuid: string | null = typeof eq?.compendiumUuid === 'string' && eq.compendiumUuid.trim() ? eq.compendiumUuid.trim() : null
    let found = uuid ? itemByUuid.get(uuid) : undefined
    if (!found) {
      const keyEn = typeof eq?.nameEn === 'string' ? eq.nameEn.trim().toLowerCase() : ''
      const keyRu = typeof eq?.name === 'string' ? eq.name.trim().toLowerCase() : ''
      found = itemByName.get(keyEn) || itemByName.get(keyRu)
      if (found) uuid = itemUuidOf(found)
      else uuid = null
    }
    if (uuid) reusedUuidsCount++
    const rawType = String(eq?.itemType || found?.type || 'equipment')
    return {
      id: randomId(6),
      name: String(eq?.name || found?.ru || 'Предмет').trim(),
      nameEn: typeof eq?.nameEn === 'string' ? eq.nameEn : found?.en,
      itemType: (VALID_EQUIP_TYPES.has(rawType) ? rawType : 'equipment') as Pf2eNpcEquipment['itemType'],
      quantity: Number.isFinite(Number(eq?.quantity)) ? Math.max(1, Math.round(Number(eq.quantity))) : 1,
      compendiumUuid: uuid,
      notes: typeof eq?.notes === 'string' ? eq.notes : undefined,
    }
  })

  const next = normalizePf2eNpc({
    ...current,
    name: String(rawNpc.name || current.name || 'Новый NPC').trim(),
    nameEn: typeof rawNpc.nameEn === 'string' ? rawNpc.nameEn.trim() : current.nameEn,
    blurb: typeof rawNpc.blurb === 'string' ? rawNpc.blurb.trim() : '',
    level,
    size,
    rarity,
    traits: Array.isArray(rawNpc.traits) ? rawNpc.traits.map((t: any) => String(t).trim().toLowerCase()).filter(Boolean) : current.traits,
    attributes: rawNpc.attributes && typeof rawNpc.attributes === 'object'
      ? {
          str: Number(rawNpc.attributes.str ?? 0) || 0,
          dex: Number(rawNpc.attributes.dex ?? 0) || 0,
          con: Number(rawNpc.attributes.con ?? 0) || 0,
          int: Number(rawNpc.attributes.int ?? 0) || 0,
          wis: Number(rawNpc.attributes.wis ?? 0) || 0,
          cha: Number(rawNpc.attributes.cha ?? 0) || 0,
        }
      : current.attributes,
    perception: rawNpc.perception && typeof rawNpc.perception === 'object'
      ? {
          mod: Number(rawNpc.perception.mod ?? 0) || 0,
          details: String(rawNpc.perception.details || ''),
          senses: Array.isArray(rawNpc.perception.senses)
            ? rawNpc.perception.senses.filter((s: any) => s?.type).map((s: any) => ({
                type: String(s.type).trim().toLowerCase(),
                acuity: (['precise', 'imprecise', 'vague'].includes(String(s.acuity)) ? String(s.acuity) : '') as '' | 'precise' | 'imprecise' | 'vague',
                range: Number.isFinite(Number(s.range)) && Number(s.range) > 0 ? Math.round(Number(s.range)) : null,
              }))
            : [],
        }
      : current.perception,
    languages: rawNpc.languages && typeof rawNpc.languages === 'object'
      ? {
          values: Array.isArray(rawNpc.languages.values) ? rawNpc.languages.values.map((l: any) => String(l).trim().toLowerCase()).filter(Boolean) : ['common'],
          details: String(rawNpc.languages.details || ''),
        }
      : current.languages,
    skills,
    lores: (Array.isArray(rawNpc.lores) ? rawNpc.lores : []).map((l: any) => ({
      id: randomId(6),
      name: String(l?.name || 'Знание').trim(),
      mod: Number(l?.mod ?? 0) || 0,
    })),
    ac: {
      value: Number(rawNpc.ac?.value ?? current.ac.value) || 10,
      details: String(rawNpc.ac?.details || ''),
    },
    hp: {
      max: Math.max(1, Number(rawNpc.hp?.max ?? current.hp.max) || 1),
      details: String(rawNpc.hp?.details || ''),
    },
    saves: {
      fortitude: { value: Number(rawNpc.saves?.fortitude?.value ?? 0) || 0, details: String(rawNpc.saves?.fortitude?.details || '') },
      reflex: { value: Number(rawNpc.saves?.reflex?.value ?? 0) || 0, details: String(rawNpc.saves?.reflex?.details || '') },
      will: { value: Number(rawNpc.saves?.will?.value ?? 0) || 0, details: String(rawNpc.saves?.will?.details || '') },
      allSaves: String(rawNpc.saves?.allSaves || ''),
    },
    immunities: Array.isArray(rawNpc.immunities)
      ? rawNpc.immunities.filter((x: any) => x?.type).map((x: any) => ({ type: String(x.type).trim().toLowerCase() }))
      : [],
    resistances: Array.isArray(rawNpc.resistances)
      ? rawNpc.resistances.filter((x: any) => x?.type).map((x: any) => ({ type: String(x.type).trim().toLowerCase(), value: Math.max(1, Number(x.value) || 1) }))
      : [],
    weaknesses: Array.isArray(rawNpc.weaknesses)
      ? rawNpc.weaknesses.filter((x: any) => x?.type).map((x: any) => ({ type: String(x.type).trim().toLowerCase(), value: Math.max(1, Number(x.value) || 1) }))
      : [],
    speed: {
      value: Math.max(0, Number(rawNpc.speed?.value ?? 25) || 0),
      details: String(rawNpc.speed?.details || ''),
      other: Array.isArray(rawNpc.speed?.other)
        ? rawNpc.speed.other.filter((s: any) => ['fly', 'swim', 'climb', 'burrow'].includes(String(s?.type))).map((s: any) => ({
            type: s.type,
            value: Math.max(5, Number(s.value) || 20),
          }))
        : [],
    },
    strikes,
    abilities,
    spellcasting,
    equipment,
    // Strictly respect the "generatePublicNotes" opt-in flag: when false, never generate or overwrite publicNotes!
    publicNotes: metaInfo.generatePublicNotes === false
      ? current.publicNotes
      : (typeof rawNpc.publicNotes === 'string' ? rawNpc.publicNotes : current.publicNotes),
    privateNotes: typeof rawNpc.privateNotes === 'string' ? rawNpc.privateNotes : current.privateNotes,
    // Always preserve identity, world link, images, and Foundry sync state!
    id: current.id,
    worldId: current.worldId,
    entityId: current.entityId,
    portraitImageId: current.portraitImageId,
    tokenImageId: current.tokenImageId,
    tokenConfig: current.tokenConfig,
    foundrySync: current.foundrySync,
    agentMeta: {
      prompt: metaInfo.prompt,
      model: metaInfo.model,
      generatedAt: Date.now(),
      notes: summary,
    },
  })

  // Gentle GM Core sanity warnings (never blocking, purely informative)
  const acRate = rateNumericStat(next.level, 'armorClass', next.ac.value)
  if (acRate === 'above') warnings.push(`КБ (${next.ac.value}) выше экстремального порога GM Core для ур. ${next.level} (${TIER_LABELS[acRate].label}).`)
  const hpRate = rateHpStat(next.level, next.hp.max)
  if (hpRate === 'above') warnings.push(`ХП (${next.hp.max}) выше максимума GM Core для ур. ${next.level}.`)
  const bud = complexityBudgetForLevel(next.level, false)
  if (next.abilities.length > bud.maxAbilities + 1) {
    warnings.push(`У NPC ур. ${next.level} получилось ${next.abilities.length} способностей (рек. ≤ ${bud.maxAbilities} для рядового NPC).`)
  }

  return {
    npc: next,
    summary,
    warnings,
    reusedUuidsCount,
    customAbilitiesCount,
  }
}
