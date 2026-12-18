<script setup lang="ts">
import { computed, ref } from 'vue'
import type {
  Pf2eAbilityKey,
  Pf2eNpc,
  Pf2eNpcAbility,
  Pf2eNpcEquipment,
  Pf2eNpcSpellcasting,
  Pf2eNpcStrike,
  Pf2eTokenMakerSavedState,
} from '@/model/pf2eNpc'
import type { Entity } from '@/model/types'
import { signedMod, type Pf2eNpcMeta } from '@/data/pf2eNpcCatalog'
import {
  NPC_ROLE_PRESETS,
  TIER_LABELS,
  buildRoleBaseline,
  clampNpcLevel,
  getLevelBenchmarks,
  rateHpStat,
  rateNumericStat,
  type NpcRolePreset,
  type TableKey,
} from '@/data/pf2eNpcTables'
import { uploadNpcImage } from '@/data/pf2eNpcs'
import { imageBlob } from '@/data/images'
import { generateAutoTokenBlob } from '@/data/pf2eTokenMaker'
import { randomId } from '@/data/util'
import Pf2eNpcTraitSelect from './Pf2eNpcTraitSelect.vue'
import Pf2eNpcWorldImg from './Pf2eNpcWorldImg.vue'
import Pf2eTokenMakerModal from './Pf2eTokenMakerModal.vue'
import Icon from '@/components/common/Icon.vue'
import { toast } from '@/components/common/toast'
import type { BrowserTab } from './Pf2eNpcGlossaryModal.vue'

const props = defineProps<{
  npc: Pf2eNpc
  uid: string
  meta: Pf2eNpcMeta | null
  linkedChar: Entity | null
  worldCharacters: Entity[]
  saving: boolean
  dirty: boolean
  canUndoAgent?: boolean
}>()

const emit = defineEmits<{
  (e: 'update', next: Pf2eNpc): void
  (e: 'save'): void
  (e: 'delete'): void
  (e: 'syncCharacter', syncNotes: boolean): void
  (e: 'pullCharacter'): void
  (e: 'linkCharacter', entityId: string | null): void
  (e: 'createCharacter'): void
  (e: 'openTables', table: TableKey): void
  (e: 'openBrowser', tab: BrowserTab, targetSpellEntryId?: string): void
  (e: 'undoAgent'): void
  (e: 'exportFoundry'): void
}>()

type EditorTab = 'basics' | 'stats' | 'skills' | 'strikes' | 'abilities' | 'spells' | 'gear' | 'lore'
const tab = ref<EditorTab>('basics')
const uploading = ref<'portrait' | 'token' | 'genToken' | null>(null)
const autoTokenOnPortrait = ref(true)
const tokenMakerOpen = ref(false)
const showCharLinker = ref(false)
const ruleErrors = ref<Record<string, string>>({})
const auraRuleErrors = ref<Record<string, string>>({})
const openRuleBox = ref<Record<string, boolean>>({})

const benchmarks = computed(() => getLevelBenchmarks(props.npc.level))

function cloneNpc(): Pf2eNpc {
  return JSON.parse(JSON.stringify(props.npc)) as Pf2eNpc
}

function mutate(fn: (draft: Pf2eNpc) => void) {
  const draft = cloneNpc()
  fn(draft)
  emit('update', draft)
}

function setLevel(lvl: number) {
  mutate((d) => { d.level = clampNpcLevel(lvl) })
}

function applyRole(role: NpcRolePreset) {
  const patch = buildRoleBaseline(props.npc.level, role)
  mutate((d) => {
    if (patch.attributes) d.attributes = { ...patch.attributes }
    if (patch.ac) d.ac = { ...d.ac, value: patch.ac.value }
    if (patch.hp) d.hp = { ...d.hp, max: patch.hp.max }
    if (patch.perception) d.perception = { ...d.perception, mod: patch.perception.mod }
    if (patch.saves) {
      d.saves.fortitude.value = patch.saves.fortitude.value
      d.saves.reflex.value = patch.saves.reflex.value
      d.saves.will.value = patch.saves.will.value
    }
    if (patch.skills && Object.keys(d.skills).length <= 2) {
      d.skills = { ...patch.skills }
    }
  })
  const preset = NPC_ROLE_PRESETS.find((r) => r.key === role)
  toast.success(`Применены статы роли «${preset?.label ?? role}» (ур. ${props.npc.level})`)
}

async function onPickImage(kind: 'portrait' | 'token', ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  uploading.value = kind
  try {
    const imageId = await uploadNpcImage(props.npc.worldId, props.uid, file, kind, props.npc.name)
    let generatedTokenId: string | null = null
    if (kind === 'portrait' && autoTokenOnPortrait.value) {
      try {
        const tokenBlob = await generateAutoTokenBlob(file)
        generatedTokenId = await uploadNpcImage(props.npc.worldId, props.uid, tokenBlob, 'token', props.npc.name)
      } catch (err) {
        console.warn('[pf2eTokenMaker] Auto-token failed:', err)
      }
    }
    mutate((d) => {
      if (kind === 'portrait') {
        d.portraitImageId = imageId
        if (generatedTokenId) {
          d.tokenImageId = generatedTokenId
          d.tokenConfig = { ...(d.tokenConfig || {}), ringEnabled: false, makerOptions: null }
        } else {
          d.tokenConfig = { ...(d.tokenConfig || {}), makerOptions: null }
        }
      } else {
        d.tokenImageId = imageId
        d.tokenConfig = { ...(d.tokenConfig || {}), makerOptions: null }
      }
    })
    toast.success(
      kind === 'portrait'
        ? generatedTokenId
          ? 'Портрет загружен и токен сгенерирован автоматически!'
          : 'Портрет загружен (видимость: только мастер)'
        : 'Токен загружен (видимость: только мастер)',
    )
  } catch (e: any) {
    toast.error('Не удалось загрузить изображение: ' + (e?.message ?? e))
  } finally {
    uploading.value = null
  }
}

async function onQuickGenerateToken() {
  if (!props.npc.portraitImageId) {
    tokenMakerOpen.value = true
    return
  }
  uploading.value = 'genToken'
  try {
    const blob = await imageBlob({ wid: props.npc.worldId, uid: props.uid, role: 'owner' }, props.npc.portraitImageId)
    if (!blob) throw new Error('Не удалось прочитать файл портрета')
    const tokenBlob = await generateAutoTokenBlob(blob)
    const tokenId = await uploadNpcImage(props.npc.worldId, props.uid, tokenBlob, 'token', props.npc.name)
    mutate((d) => {
      d.tokenImageId = tokenId
      d.tokenConfig = { ...(d.tokenConfig || {}), ringEnabled: false, makerOptions: null }
    })
    toast.success('Токен сгенерирован из портрета (не забудьте сохранить NPC)')
  } catch (e: any) {
    toast.error('Не удалось сгенерировать токен: ' + (e?.message ?? e))
  } finally {
    uploading.value = null
  }
}

async function onApplyTokenMaker(tokenBlob: Blob, savedState: Pf2eTokenMakerSavedState | null) {
  uploading.value = 'genToken'
  try {
    const tokenId = await uploadNpcImage(props.npc.worldId, props.uid, tokenBlob, 'token', props.npc.name)
    mutate((d) => {
      d.tokenImageId = tokenId
      d.tokenConfig = { ...(d.tokenConfig || {}), ringEnabled: false, makerOptions: savedState }
    })
    tokenMakerOpen.value = false
    toast.success('Токен и его настройки сохранены в слот NPC (нажмите «Сохранить» для записи в базу)')
  } catch (e: any) {
    toast.error('Ошибка сохранения токена: ' + (e?.message ?? e))
  } finally {
    uploading.value = null
  }
}

const ABILITY_KEYS: Array<{ key: Pf2eAbilityKey; label: string }> = [
  { key: 'str', label: 'Сил (STR)' },
  { key: 'dex', label: 'Лов (DEX)' },
  { key: 'con', label: 'Тел (CON)' },
  { key: 'int', label: 'Инт (INT)' },
  { key: 'wis', label: 'Мдр (WIS)' },
  { key: 'cha', label: 'Хар (CHA)' },
]

// Senses
function addSense() {
  mutate((d) => { d.perception.senses.push({ type: 'darkvision', acuity: '', range: null }) })
}
function removeSense(idx: number) {
  mutate((d) => { d.perception.senses.splice(idx, 1) })
}

// Other speeds
function addOtherSpeed() {
  mutate((d) => { d.speed.other.push({ type: 'fly', value: 30 }) })
}
function removeOtherSpeed(idx: number) {
  mutate((d) => { d.speed.other.splice(idx, 1) })
}

// IWR
function addImmunity() {
  mutate((d) => { d.immunities.push({ type: 'poison' }) })
}
function addResistance() {
  const val = benchmarks.value.resistance.min || 5
  mutate((d) => { d.resistances.push({ type: 'fire', value: val }) })
}
function addWeakness() {
  const val = benchmarks.value.weakness.min || 5
  mutate((d) => { d.weaknesses.push({ type: 'cold-iron', value: val }) })
}

// Skills
function toggleSkill(slug: string) {
  mutate((d) => {
    if (d.skills[slug]) delete d.skills[slug]
    else d.skills[slug] = { base: benchmarks.value.skill.moderate ?? 6, details: '' }
  })
}
function setSkillBase(slug: string, val: number) {
  mutate((d) => {
    d.skills[slug] = { ...(d.skills[slug] || { base: 0 }), base: Number(val) || 0 }
  })
}
function addLore() {
  mutate((d) => { d.lores.push({ id: randomId(6), name: 'Знание военного дела', mod: benchmarks.value.skill.moderate ?? 6 }) })
}

// Strikes
function addStrike(kind: 'melee' | 'ranged') {
  const b = benchmarks.value
  const st: Pf2eNpcStrike = {
    id: randomId(8),
    name: kind === 'melee' ? 'Длинный меч' : 'Короткий лук',
    type: kind,
    bonus: b.strikeAttack.high ?? 9,
    traits: kind === 'melee' ? ['versatile-p'] : ['deadly-d10'],
    damageRolls: [{ damage: b.strikeDamage.high.formula, damageType: kind === 'melee' ? 'slashing' : 'piercing', category: '' }],
    attackEffects: [],
  }
  mutate((d) => { d.strikes.push(st) })
}
function addDamageRoll(strikeIdx: number) {
  mutate((d) => { d.strikes[strikeIdx].damageRolls.push({ damage: '1d6', damageType: 'fire', category: '' }) })
}

// Abilities
function addCustomAbility() {
  const ab: Pf2eNpcAbility = {
    id: randomId(8),
    name: 'Новая способность',
    category: 'offensive',
    actionType: 'action',
    actions: 2,
    traits: [],
    description: '',
    compendiumUuid: null,
    customized: true,
    aura: null,
    rules: [],
  }
  mutate((d) => { d.abilities.push(ab) })
}

function toggleAura(idx: number) {
  mutate((d) => {
    const ab = d.abilities[idx]
    if (ab.aura) {
      ab.aura = null
      ab.traits = ab.traits.filter((t) => t !== 'aura')
    } else {
      ab.aura = {
        radius: 10,
        traits: [],
        dc: benchmarks.value.difficultyClass.high ?? 17,
        save: 'will',
        affects: 'enemies',
        events: ['enter'],
        includesSelf: false,
        removeOnExit: true,
        effectName: `Эффект: ${ab.name || 'Аура'}`,
        effectRules: [],
      }
      if (!ab.traits.includes('aura')) ab.traits.push('aura')
    }
    ab.customized = true
  })
}

function updateAuraEffectRulesJson(abIdx: number, text: string) {
  const id = props.npc.abilities[abIdx]?.id || String(abIdx)
  if (!text.trim()) {
    delete auraRuleErrors.value[id]
    mutate((d) => {
      if (d.abilities[abIdx]?.aura) d.abilities[abIdx].aura!.effectRules = []
      d.abilities[abIdx].customized = true
    })
    return
  }
  try {
    const parsed = JSON.parse(text)
    if (!Array.isArray(parsed)) throw new Error('Должен быть JSON-массив [...]')
    delete auraRuleErrors.value[id]
    mutate((d) => {
      if (d.abilities[abIdx]?.aura) d.abilities[abIdx].aura!.effectRules = parsed
      d.abilities[abIdx].customized = true
    })
  } catch (e: any) {
    auraRuleErrors.value[id] = e?.message ?? 'Некорректный JSON'
  }
}

const ENRICHER_SNIPPETS = [
  { label: '@Check (Спас)', text: (dc: number) => `@Check[fortitude|dc:${dc}]` },
  { label: '@Damage', text: (_dc: number, dmg: string) => `@Damage[${dmg}[fire]]` },
  { label: '@Template (Аура)', text: () => '@Template[emanation|distance:10]' },
  { label: 'Напуган 1', text: () => '@UUID[Compendium.pf2e.conditionitems.Item.TBSHQspnbcqxsmjL]{Напуган 1}' },
  { label: 'Застигнут врасплох', text: () => '@UUID[Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg]{Застигнут врасплох}' },
  { label: 'Ослаблен 1', text: () => '@UUID[Compendium.pf2e.conditionitems.Item.MIRkyAjyBeXivMa7]{Ослаблен 1}' },
  { label: 'Тошнота 1', text: () => '@UUID[Compendium.pf2e.conditionitems.Item.fesd1n5eVhpCSS18]{Тошнота 1}' },
]

function appendEnricher(abIdx: number, snippet: string) {
  mutate((d) => {
    const cur = d.abilities[abIdx].description
    d.abilities[abIdx].description = cur ? `${cur} ${snippet}` : snippet
    d.abilities[abIdx].customized = true
  })
}

function updateRulesJson(abIdx: number, text: string) {
  const id = props.npc.abilities[abIdx]?.id || String(abIdx)
  if (!text.trim()) {
    delete ruleErrors.value[id]
    mutate((d) => { d.abilities[abIdx].rules = []; d.abilities[abIdx].customized = true })
    return
  }
  try {
    const parsed = JSON.parse(text)
    if (!Array.isArray(parsed)) throw new Error('Должен быть JSON-массив [...]')
    delete ruleErrors.value[id]
    mutate((d) => { d.abilities[abIdx].rules = parsed; d.abilities[abIdx].customized = true })
  } catch (e: any) {
    ruleErrors.value[id] = e?.message ?? 'Некорректный JSON'
  }
}

// Spellcasting
function addSpellcasting() {
  const b = benchmarks.value
  const sc: Pf2eNpcSpellcasting = {
    id: randomId(8),
    name: 'Подготовленные заклинания (Аркана)',
    tradition: 'arcane',
    castingType: 'prepared',
    dc: b.difficultyClass.high ?? 17,
    attack: b.spellAttack.high ?? 9,
    focusPoints: null,
    slots: { 1: 2 },
    spells: [],
  }
  mutate((d) => { d.spellcasting.push(sc) })
}

function addManualSpell(scIdx: number) {
  mutate((d) => {
    d.spellcasting[scIdx].spells.push({ id: randomId(6), name: 'Новое заклинание', rank: 1, compendiumUuid: null, uses: null })
  })
}

// Equipment
function addManualGear() {
  const eq: Pf2eNpcEquipment = { id: randomId(6), name: 'Снаряжение', itemType: 'equipment', quantity: 1, compendiumUuid: null }
  mutate((d) => { d.equipment.push(eq) })
}

function rateClass(r: ReturnType<typeof rateNumericStat>) {
  return 'tier-pill tone-' + TIER_LABELS[r].tone
}
</script>

<template>
  <div class="ed-shell">
    <!-- Top action bar (clean single-line spacing, zero duplicates) -->
    <div class="ed-toolbar">
      <div class="tb-group">
        <button type="button" class="btn btn-primary btn-sm" :disabled="saving" @click="emit('save')">
          <Icon name="save" :size="14" /> {{ saving ? 'Сохранение…' : dirty ? 'Сохранить*' : 'Сохранено' }}
        </button>
        <button v-if="canUndoAgent" type="button" class="btn btn-sm" title="Вернуть NPC к состоянию до последнего запуска ИИ-агента" @click="emit('undoAgent')">
          <Icon name="undo2" :size="14" /> Откатить ИИ
        </button>
        <span class="tb-sep" />
        <button type="button" class="btn btn-sm" @click="emit('openTables', 'strikeAttack')">
          <Icon name="table" :size="14" /> Таблицы
        </button>
        <button type="button" class="btn btn-sm" @click="emit('openBrowser', 'references')">
          <Icon name="copy" :size="14" /> Бестиарий
        </button>
        <select
          class="input input-sm tb-select"
          value=""
          title="Подставить базовые статы по роли (GM Core)"
          @change="($event.target as HTMLSelectElement).value && applyRole(($event.target as HTMLSelectElement).value as NpcRolePreset); ($event.target as HTMLSelectElement).value = ''"
        >
          <option value="">⚡ Роль…</option>
          <option v-for="r in NPC_ROLE_PRESETS" :key="r.key" :value="r.key">{{ r.label }}</option>
        </select>
      </div>

      <div class="tb-group tb-right">
        <button
          type="button"
          class="btn btn-sm"
          title="Скачать JSON актёра для ручного импорта в Foundry VTT (pf2e 6.12.4)"
          @click="emit('exportFoundry')"
        >
          <Icon name="download" :size="14" /> Foundry JSON
        </button>
        <RouterLink
          v-if="linkedChar"
          class="btn btn-sm btn-ghost"
          :to="{ name: 'entity', params: { wid: npc.worldId, eid: linkedChar.id } }"
          title="Открыть связанную карточку персонажа в Вики"
        >
          <Icon name="user" :size="14" /> {{ linkedChar.name }}
        </RouterLink>
        <button v-else type="button" class="btn btn-sm" @click="showCharLinker = !showCharLinker">
          <Icon name="link" :size="14" /> Привязать
        </button>
        <button type="button" class="icon-btn danger" title="Удалить чарник NPC" @click="emit('delete')">
          <Icon name="trash2" :size="15" />
        </button>
      </div>
    </div>

    <!-- Optional character linker bar -->
    <div v-if="showCharLinker || !linkedChar" class="link-bar">
      <Icon name="lock" :size="14" />
      <span class="small grow">
        <template v-if="linkedChar">
          Привязан к сущности <b>{{ linkedChar.name }}</b> (видимость: {{ linkedChar.visibility }}).
        </template>
        <template v-else>
          Чарник не привязан к сущности персонажа мира.
        </template>
      </span>
      <select
        class="input input-sm"
        style="width: 220px"
        :value="npc.entityId || ''"
        @change="emit('linkCharacter', ($event.target as HTMLSelectElement).value || null); showCharLinker = false"
      >
        <option value="">— Не привязан —</option>
        <option v-for="c in worldCharacters" :key="c.id" :value="c.id">{{ c.name }}</option>
      </select>
      <button v-if="!linkedChar" type="button" class="btn btn-sm btn-primary" @click="emit('createCharacter')">
        <Icon name="user-plus" :size="14" /> Создать сущность (только мастер)
      </button>
      <button v-if="linkedChar" type="button" class="btn btn-sm" @click="showCharLinker = false">Скрыть</button>
    </div>

    <!-- Section tabs -->
    <div class="ed-tabs">
      <button type="button" class="ed-tab" :class="{ active: tab === 'basics' }" @click="tab = 'basics'">Основа и арт</button>
      <button type="button" class="ed-tab" :class="{ active: tab === 'stats' }" @click="tab = 'stats'">Статы и защита</button>
      <button type="button" class="ed-tab" :class="{ active: tab === 'skills' }" @click="tab = 'skills'">
        Навыки <span class="cnt">{{ Object.keys(npc.skills).length + npc.lores.length }}</span>
      </button>
      <button type="button" class="ed-tab" :class="{ active: tab === 'strikes' }" @click="tab = 'strikes'">
        Удары <span class="cnt">{{ npc.strikes.length }}</span>
      </button>
      <button type="button" class="ed-tab" :class="{ active: tab === 'abilities' }" @click="tab = 'abilities'">
        Способности <span class="cnt">{{ npc.abilities.length }}</span>
      </button>
      <button type="button" class="ed-tab" :class="{ active: tab === 'spells' }" @click="tab = 'spells'">
        Заклинания <span class="cnt">{{ npc.spellcasting.reduce((s, e) => s + e.spells.length, 0) }}</span>
      </button>
      <button type="button" class="ed-tab" :class="{ active: tab === 'gear' }" @click="tab = 'gear'">
        Снаряжение <span class="cnt">{{ npc.equipment.length }}</span>
      </button>
      <button type="button" class="ed-tab" :class="{ active: tab === 'lore' }" @click="tab = 'lore'">Лор и Вики</button>
    </div>

    <!-- TAB: BASICS & ART -->
    <div v-if="tab === 'basics'" class="ed-panel stack">
      <div class="grid-2">
        <label class="field">
          <span class="lbl">Имя NPC</span>
          <input class="input" :value="npc.name" placeholder="Капитан стражи" @input="mutate((d) => (d.name = ($event.target as HTMLInputElement).value))" />
        </label>
        <label class="field">
          <span class="lbl">Оригинальное имя (EN, опционально)</span>
          <input class="input" :value="npc.nameEn || ''" placeholder="Guard Captain" @input="mutate((d) => (d.nameEn = ($event.target as HTMLInputElement).value))" />
        </label>
      </div>

      <label class="field">
        <span class="lbl">Роль / краткий подзаголовок</span>
        <input class="input" :value="npc.blurb" placeholder="Командир городской стражи, опытный фехтовальщик со щитом" @input="mutate((d) => (d.blurb = ($event.target as HTMLInputElement).value))" />
      </label>

      <div class="grid-3">
        <div class="field">
          <span class="lbl">Уровень (-1..25)</span>
          <div class="row gap-xs">
            <button type="button" class="btn btn-sm" @click="setLevel(npc.level - 1)">−</button>
            <input
              type="number"
              class="input"
              style="text-align: center"
              min="-1"
              max="25"
              :value="npc.level"
              @change="setLevel(Number(($event.target as HTMLInputElement).value))"
            />
            <button type="button" class="btn btn-sm" @click="setLevel(npc.level + 1)">+</button>
          </div>
        </div>

        <label class="field">
          <span class="lbl">Размер</span>
          <select class="input" :value="npc.size" @change="mutate((d) => (d.size = ($event.target as HTMLSelectElement).value as any))">
            <option v-for="s in meta?.sizes || []" :key="s.slug" :value="s.slug">{{ s.ru }} ({{ s.en }})</option>
          </select>
        </label>

        <label class="field">
          <span class="lbl">Редкость</span>
          <select class="input" :value="npc.rarity" @change="mutate((d) => (d.rarity = ($event.target as HTMLSelectElement).value as any))">
            <option v-for="r in meta?.rarities || []" :key="r.slug" :value="r.slug">{{ r.ru }} ({{ r.en }})</option>
          </select>
        </label>
      </div>

      <div class="field">
        <span class="lbl">Признаки существа (Traits PF2e)</span>
        <Pf2eNpcTraitSelect
          :model-value="npc.traits"
          :options="meta?.creatureTraits || []"
          placeholder="Гуманоид, человек, нежить, демон…"
          @update:model-value="mutate((d) => (d.traits = $event))"
        />
      </div>

      <!-- Portrait & Token slots -->
      <div class="art-grid">
        <div class="art-card">
          <div class="art-head">
            <b>Портрет персонажа</b>
            <span class="muted small">Общий с карточкой в Вики</span>
          </div>
          <div class="art-body">
            <div class="art-preview portrait-box">
              <Pf2eNpcWorldImg v-if="npc.portraitImageId" :wid="npc.worldId" :uid="uid" :image-id="npc.portraitImageId" variant="thumb" :alt="npc.name" />
              <Icon v-else name="user" :size="32" class="muted" />
            </div>
            <div class="stack-xs grow">
              <label class="btn btn-sm" style="cursor: pointer; justify-content: center">
                <Icon name="upload" :size="14" /> {{ uploading === 'portrait' ? 'Загрузка…' : 'Загрузить портрет' }}
                <input type="file" accept="image/*" hidden :disabled="!!uploading" @change="onPickImage('portrait', $event)" />
              </label>
              <label class="check small" style="margin: 2px 0">
                <input v-model="autoTokenOnPortrait" type="checkbox" :disabled="!!uploading" />
                <span>Сразу создать токен из портрета</span>
              </label>
              <button
                v-if="npc.portraitImageId"
                type="button"
                class="btn btn-sm btn-danger-soft"
                @click="mutate((d) => (d.portraitImageId = null))"
              >
                Убрать портрет
              </button>
            </div>
          </div>
        </div>

        <div class="art-card">
          <div class="art-head">
            <b>Токен для Foundry VTT</b>
            <span class="muted small">Авто-удаление фона и 3D-вылет деталей (без ИИ)</span>
          </div>
          <div class="art-body">
            <div class="art-preview token-box">
              <Pf2eNpcWorldImg v-if="npc.tokenImageId" :wid="npc.worldId" :uid="uid" :image-id="npc.tokenImageId" variant="thumb" :alt="npc.name" />
              <Icon v-else name="circle-dot" :size="32" class="muted" />
            </div>
            <div class="stack-xs grow">
              <div class="row gap-xs">
                <button
                  type="button"
                  class="btn btn-sm btn-primary grow"
                  :disabled="!!uploading"
                  title="Автоматически убрать фон у портрета и собрать 3D-токен в рамке"
                  @click="onQuickGenerateToken"
                >
                  <Icon :name="uploading === 'genToken' ? 'refresh-cw' : 'sparkles'" :size="13" :class="{ spin: uploading === 'genToken' }" />
                  {{ uploading === 'genToken' ? 'Генерация…' : 'Создать токен' }}
                </button>
                <button
                  type="button"
                  class="btn btn-sm"
                  :disabled="!!uploading"
                  title="Открыть редактор токена (масштаб, сдвиг, оттенок рамки, фон, кисть)"
                  @click="tokenMakerOpen = true"
                >
                  <Icon name="sliders-horizontal" :size="13" /> Настроить
                </button>
              </div>
              <div class="row gap-xs">
                <select
                  class="input input-sm grow"
                  :value="String(npc.tokenConfig?.disposition ?? -1)"
                  @change="mutate((d) => { d.tokenConfig = { ...(d.tokenConfig || {}), disposition: Number(($event.target as HTMLSelectElement).value) as -1 | 0 | 1 } })"
                >
                  <option value="-1">Враждебный (-1)</option>
                  <option value="0">Нейтральный (0)</option>
                  <option value="1">Дружелюбный (+1)</option>
                </select>
                <label class="btn btn-sm" style="cursor: pointer" title="Загрузить готовый файл токена вручную">
                  <Icon name="upload" :size="13" />
                  <input type="file" accept="image/*" hidden :disabled="!!uploading" @change="onPickImage('token', $event)" />
                </label>
                <button v-if="npc.tokenImageId" type="button" class="btn btn-sm btn-danger-soft" title="Убрать токен" @click="mutate((d) => { d.tokenImageId = null; d.tokenConfig = { ...(d.tokenConfig || {}), makerOptions: null } })">
                  <Icon name="trash2" :size="13" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="field">
        <span class="lbl">Языки</span>
        <Pf2eNpcTraitSelect
          :model-value="npc.languages.values"
          :options="meta?.languages || []"
          placeholder="Всеобщий, эльфийский, драконий…"
          @update:model-value="mutate((d) => (d.languages.values = $event))"
        />
        <input
          class="input input-sm"
          style="margin-top: 6px"
          :value="npc.languages.details"
          placeholder="Особые пометки (например: телепатия 100 фт, не может говорить)"
          @input="mutate((d) => (d.languages.details = ($event.target as HTMLInputElement).value))"
        />
      </div>
    </div>

    <!-- TAB: STATS & DEFENSE -->
    <div v-else-if="tab === 'stats'" class="ed-panel stack">
      <!-- Attributes -->
      <div class="subcard">
        <div class="row gap-sm wrap" style="margin-bottom: 8px">
          <b>Модификаторы характеристик</b>
          <span class="muted small">
            GM Core (ур. {{ npc.level }}): Экстр. {{ signedMod(benchmarks.abilityScore.extreme ?? 0) }},
            Выс. {{ signedMod(benchmarks.abilityScore.high ?? 0) }},
            Умер. {{ signedMod(benchmarks.abilityScore.moderate ?? 0) }},
            Низ. {{ signedMod(benchmarks.abilityScore.low ?? 0) }}
          </span>
        </div>
        <div class="attr-grid">
          <label v-for="a in ABILITY_KEYS" :key="a.key" class="field">
            <span class="lbl">{{ a.label }}</span>
            <input
              type="number"
              class="input"
              style="text-align: center; font-weight: 700"
              :value="npc.attributes[a.key]"
              @change="mutate((d) => (d.attributes[a.key] = Number(($event.target as HTMLInputElement).value) || 0))"
            />
          </label>
        </div>
      </div>

      <!-- AC, HP & Perception in one compact 3-column strip -->
      <div class="grid-3">
        <div class="subcard stack-xs">
          <div class="row gap-sm">
            <b>КБ</b>
            <span :class="rateClass(rateNumericStat(npc.level, 'armorClass', npc.ac.value))">
              {{ TIER_LABELS[rateNumericStat(npc.level, 'armorClass', npc.ac.value)].short }}
            </span>
          </div>
          <div class="row gap-sm">
            <input type="number" class="input num-sm" :value="npc.ac.value" @change="mutate((d) => (d.ac.value = Number(($event.target as HTMLInputElement).value) || 10))" />
            <input class="input grow" :value="npc.ac.details" placeholder="щит…" @input="mutate((d) => (d.ac.details = ($event.target as HTMLInputElement).value))" />
          </div>
          <div class="quick-tiers">
            <button type="button" class="qt" @click="mutate((d) => (d.ac.value = benchmarks.armorClass.extreme ?? d.ac.value))">Э {{ benchmarks.armorClass.extreme }}</button>
            <button type="button" class="qt" @click="mutate((d) => (d.ac.value = benchmarks.armorClass.high ?? d.ac.value))">В {{ benchmarks.armorClass.high }}</button>
            <button type="button" class="qt" @click="mutate((d) => (d.ac.value = benchmarks.armorClass.moderate ?? d.ac.value))">У {{ benchmarks.armorClass.moderate }}</button>
            <button type="button" class="qt" @click="mutate((d) => (d.ac.value = benchmarks.armorClass.low ?? d.ac.value))">Н {{ benchmarks.armorClass.low }}</button>
          </div>
        </div>

        <div class="subcard stack-xs">
          <div class="row gap-sm">
            <b>ХП</b>
            <span :class="rateClass(rateHpStat(npc.level, npc.hp.max))">
              {{ TIER_LABELS[rateHpStat(npc.level, npc.hp.max)].short }}
            </span>
          </div>
          <div class="row gap-sm">
            <input type="number" class="input num-sm" min="1" :value="npc.hp.max" @change="mutate((d) => (d.hp.max = Math.max(1, Number(($event.target as HTMLInputElement).value) || 1)))" />
            <input class="input grow" :value="npc.hp.details" placeholder="реген…" @input="mutate((d) => (d.hp.details = ($event.target as HTMLInputElement).value))" />
          </div>
          <div class="quick-tiers">
            <button type="button" class="qt" @click="mutate((d) => (d.hp.max = Math.round((benchmarks.hitPoints.high[0] + benchmarks.hitPoints.high[1]) / 2)))">
              В {{ benchmarks.hitPoints.high[0] }}–{{ benchmarks.hitPoints.high[1] }}
            </button>
            <button type="button" class="qt" @click="mutate((d) => (d.hp.max = Math.round((benchmarks.hitPoints.moderate[0] + benchmarks.hitPoints.moderate[1]) / 2)))">
              У {{ benchmarks.hitPoints.moderate[0] }}–{{ benchmarks.hitPoints.moderate[1] }}
            </button>
            <button type="button" class="qt" @click="mutate((d) => (d.hp.max = Math.round((benchmarks.hitPoints.low[0] + benchmarks.hitPoints.low[1]) / 2)))">
              Н {{ benchmarks.hitPoints.low[0] }}–{{ benchmarks.hitPoints.low[1] }}
            </button>
          </div>
        </div>

        <div class="subcard stack-xs">
          <div class="row gap-sm">
            <b>Восприятие</b>
            <span :class="rateClass(rateNumericStat(npc.level, 'perception', npc.perception.mod))">
              {{ TIER_LABELS[rateNumericStat(npc.level, 'perception', npc.perception.mod)].short }}
            </span>
          </div>
          <div class="row gap-sm">
            <input type="number" class="input num-sm" :value="npc.perception.mod" @change="mutate((d) => (d.perception.mod = Number(($event.target as HTMLInputElement).value) || 0))" />
            <input class="input grow" :value="npc.perception.details" placeholder="детали…" @input="mutate((d) => (d.perception.details = ($event.target as HTMLInputElement).value))" />
          </div>
          <div class="quick-tiers">
            <button type="button" class="qt" @click="mutate((d) => (d.perception.mod = benchmarks.perception.high ?? d.perception.mod))">В {{ signedMod(benchmarks.perception.high ?? 0) }}</button>
            <button type="button" class="qt" @click="mutate((d) => (d.perception.mod = benchmarks.perception.moderate ?? d.perception.mod))">У {{ signedMod(benchmarks.perception.moderate ?? 0) }}</button>
            <button type="button" class="qt" @click="mutate((d) => (d.perception.mod = benchmarks.perception.low ?? d.perception.mod))">Н {{ signedMod(benchmarks.perception.low ?? 0) }}</button>
          </div>
        </div>
      </div>

      <!-- Saves -->
      <div class="subcard stack-xs">
        <div class="row gap-sm wrap">
          <b>Спасброски</b>
          <span class="muted small">
            GM Core: Экстр. {{ signedMod(benchmarks.savingThrow.extreme ?? 0) }} ·
            Выс. {{ signedMod(benchmarks.savingThrow.high ?? 0) }} ·
            Умер. {{ signedMod(benchmarks.savingThrow.moderate ?? 0) }} ·
            Низ. {{ signedMod(benchmarks.savingThrow.low ?? 0) }}
          </span>
        </div>
        <div class="grid-3">
          <div v-for="sv in ([['fortitude', 'Стойкость'], ['reflex', 'Реакция'], ['will', 'Воля']] as const)" :key="sv[0]" class="stack-xs">
            <div class="row gap-sm">
              <span class="lbl">{{ sv[1] }}</span>
              <span :class="rateClass(rateNumericStat(npc.level, 'savingThrow', npc.saves[sv[0]].value))">
                {{ TIER_LABELS[rateNumericStat(npc.level, 'savingThrow', npc.saves[sv[0]].value)].short }}
              </span>
            </div>
            <div class="row gap-sm">
              <input type="number" class="input num-sm" :value="npc.saves[sv[0]].value" @change="mutate((d) => (d.saves[sv[0]].value = Number(($event.target as HTMLInputElement).value) || 0))" />
              <input class="input input-sm grow" :value="npc.saves[sv[0]].details" placeholder="ситуативно…" @input="mutate((d) => (d.saves[sv[0]].details = ($event.target as HTMLInputElement).value))" />
            </div>
          </div>
        </div>
        <input class="input input-sm" :value="npc.saves.allSaves" placeholder="Бонус ко всем спасброскам (напр.: +1 состояние против магии)" @input="mutate((d) => (d.saves.allSaves = ($event.target as HTMLInputElement).value))" />
      </div>

      <!-- Senses & Speed -->
      <div class="grid-2">
        <div class="subcard stack-xs">
          <div class="row gap-sm">
            <b class="grow">Чувства</b>
            <button type="button" class="btn btn-sm" @click="addSense"><Icon name="plus" :size="13" /> Чувство</button>
          </div>
          <div v-for="(s, idx) in npc.perception.senses" :key="idx" class="row gap-sm">
            <select class="input input-sm grow" :value="s.type" @change="mutate((d) => (d.perception.senses[idx].type = ($event.target as HTMLSelectElement).value))">
              <option v-for="opt in meta?.senses || []" :key="opt.slug" :value="opt.slug">{{ opt.ru }}</option>
            </select>
            <select class="input input-sm" style="width: 98px; flex: 0 0 auto" :value="s.acuity || ''" @change="mutate((d) => (d.perception.senses[idx].acuity = ($event.target as HTMLSelectElement).value as any))">
              <option value="">обычн.</option>
              <option value="precise">точное</option>
              <option value="imprecise">неточное</option>
              <option value="vague">смутное</option>
            </select>
            <input type="number" class="input input-sm" style="width: 62px; flex: 0 0 auto" placeholder="фт" :value="s.range ?? ''" @change="mutate((d) => (d.perception.senses[idx].range = ($event.target as HTMLInputElement).value ? Number(($event.target as HTMLInputElement).value) : null))" />
            <button type="button" class="btn btn-sm" @click="removeSense(idx)"><Icon name="x" :size="12" /></button>
          </div>
          <p v-if="!npc.perception.senses.length" class="muted small" style="margin: 0">Обычное зрение.</p>
        </div>

        <div class="subcard stack-xs">
          <div class="row gap-sm">
            <b class="grow">Скорости</b>
            <button type="button" class="btn btn-sm" @click="addOtherSpeed"><Icon name="plus" :size="13" /> Доп.</button>
          </div>
          <div class="row gap-sm">
            <input type="number" class="input num-sm" step="5" min="0" :value="npc.speed.value" @change="mutate((d) => (d.speed.value = Math.max(0, Number(($event.target as HTMLInputElement).value) || 0)))" />
            <span class="muted small">фт</span>
            <input class="input grow" :value="npc.speed.details" placeholder="напр.: игнорирует трудную местность" @input="mutate((d) => (d.speed.details = ($event.target as HTMLInputElement).value))" />
          </div>
          <div v-for="(sp, idx) in npc.speed.other" :key="idx" class="row gap-sm">
            <select class="input input-sm grow" :value="sp.type" @change="mutate((d) => (d.speed.other[idx].type = ($event.target as HTMLSelectElement).value as any))">
              <option v-for="opt in meta?.speedTypes || []" :key="opt.slug" :value="opt.slug">{{ opt.ru }}</option>
            </select>
            <input type="number" class="input input-sm" style="width: 68px; flex: 0 0 auto" step="5" :value="sp.value" @change="mutate((d) => (d.speed.other[idx].value = Number(($event.target as HTMLInputElement).value) || 0))" />
            <span class="muted small">фт</span>
            <button type="button" class="btn btn-sm" @click="removeOtherSpeed(idx)"><Icon name="x" :size="12" /></button>
          </div>
        </div>
      </div>

      <!-- IWR -->
      <div class="subcard stack-xs">
        <div class="row gap-sm wrap">
          <b>Иммунитеты, Устойчивости и Уязвимости</b>
          <span class="muted small">GM Core (ур. {{ npc.level }}): {{ benchmarks.resistance.min }}–{{ benchmarks.resistance.max }}</span>
        </div>
        <div class="grid-3">
          <div class="stack-xs">
            <span class="lbl">Иммунитеты</span>
            <div v-for="(im, idx) in npc.immunities" :key="idx" class="row gap-xs">
              <select class="input input-sm grow" :value="im.type" @change="mutate((d) => (d.immunities[idx].type = ($event.target as HTMLSelectElement).value))">
                <option v-for="t in meta?.iwrTypes || []" :key="t.slug" :value="t.slug">{{ t.ru }}</option>
              </select>
              <button type="button" class="btn btn-sm" @click="mutate((d) => d.immunities.splice(idx, 1))"><Icon name="x" :size="12" /></button>
            </div>
            <button type="button" class="btn btn-sm" @click="addImmunity"><Icon name="plus" :size="12" /> Иммунитет</button>
          </div>

          <div class="stack-xs">
            <span class="lbl">Устойчивости</span>
            <div v-for="(r, idx) in npc.resistances" :key="idx" class="row gap-xs">
              <select class="input input-sm grow" :value="r.type" @change="mutate((d) => (d.resistances[idx].type = ($event.target as HTMLSelectElement).value))">
                <option v-for="t in meta?.iwrTypes || []" :key="t.slug" :value="t.slug">{{ t.ru }}</option>
              </select>
              <input type="number" class="input input-sm" style="width: 58px" :value="r.value" @change="mutate((d) => (d.resistances[idx].value = Number(($event.target as HTMLInputElement).value) || 0))" />
              <button type="button" class="btn btn-sm" @click="mutate((d) => d.resistances.splice(idx, 1))"><Icon name="x" :size="12" /></button>
            </div>
            <button type="button" class="btn btn-sm" @click="addResistance"><Icon name="plus" :size="12" /> Устойчивость</button>
          </div>

          <div class="stack-xs">
            <span class="lbl">Уязвимости</span>
            <div v-for="(w, idx) in npc.weaknesses" :key="idx" class="row gap-xs">
              <select class="input input-sm grow" :value="w.type" @change="mutate((d) => (d.weaknesses[idx].type = ($event.target as HTMLSelectElement).value))">
                <option v-for="t in meta?.iwrTypes || []" :key="t.slug" :value="t.slug">{{ t.ru }}</option>
              </select>
              <input type="number" class="input input-sm" style="width: 58px" :value="w.value" @change="mutate((d) => (d.weaknesses[idx].value = Number(($event.target as HTMLInputElement).value) || 0))" />
              <button type="button" class="btn btn-sm" @click="mutate((d) => d.weaknesses.splice(idx, 1))"><Icon name="x" :size="12" /></button>
            </div>
            <button type="button" class="btn btn-sm" @click="addWeakness"><Icon name="plus" :size="12" /> Уязвимость</button>
          </div>
        </div>
      </div>
    </div>

    <!-- TAB: SKILLS -->
    <div v-else-if="tab === 'skills'" class="ed-panel stack">
      <div class="row gap-sm wrap">
        <b>Навыки PF2e</b>
        <span class="muted small">
          GM Core (ур. {{ npc.level }}): Экстр. {{ signedMod(benchmarks.skill.extreme ?? 0) }} ·
          Выс. {{ signedMod(benchmarks.skill.high ?? 0) }} ·
          Умер. {{ signedMod(benchmarks.skill.moderate ?? 0) }} ·
          Низ. {{ signedMod(benchmarks.skill.low ?? 0) }}
        </span>
      </div>

      <div class="skills-grid">
        <div v-for="sk in meta?.skills || []" :key="sk.slug" class="skill-row" :class="{ active: !!npc.skills[sk.slug] }">
          <label class="row gap-xs grow" style="cursor: pointer">
            <input type="checkbox" :checked="!!npc.skills[sk.slug]" @change="toggleSkill(sk.slug)" />
            <span>{{ sk.ru }}</span>
            <span class="muted small">({{ sk.ability.toUpperCase() }})</span>
          </label>
          <template v-if="npc.skills[sk.slug]">
            <span :class="rateClass(rateNumericStat(npc.level, 'skill', npc.skills[sk.slug].base))">
              {{ TIER_LABELS[rateNumericStat(npc.level, 'skill', npc.skills[sk.slug].base)].short }}
            </span>
            <input
              type="number"
              class="input input-sm"
              style="width: 68px; text-align: center"
              :value="npc.skills[sk.slug].base"
              @change="setSkillBase(sk.slug, Number(($event.target as HTMLInputElement).value))"
            />
          </template>
        </div>
      </div>

      <div class="subcard stack-xs">
        <div class="row gap-sm">
          <b class="grow">Знания (Lore)</b>
          <button type="button" class="btn btn-sm" @click="addLore"><Icon name="plus" :size="13" /> Добавить Знание</button>
        </div>
        <div v-for="(lore, idx) in npc.lores" :key="lore.id" class="row gap-xs">
          <input class="input input-sm grow" :value="lore.name" placeholder="Знание военного дела" @input="mutate((d) => (d.lores[idx].name = ($event.target as HTMLInputElement).value))" />
          <input type="number" class="input input-sm" style="width: 74px" :value="lore.mod" @change="mutate((d) => (d.lores[idx].mod = Number(($event.target as HTMLInputElement).value) || 0))" />
          <button type="button" class="btn btn-sm" @click="mutate((d) => d.lores.splice(idx, 1))"><Icon name="trash2" :size="13" /></button>
        </div>
        <p v-if="!npc.lores.length" class="muted small" style="margin: 0">Нет дополнительных Знаний.</p>
      </div>
    </div>

    <!-- TAB: STRIKES -->
    <div v-else-if="tab === 'strikes'" class="ed-panel stack">
      <div class="row gap-sm wrap">
        <div class="grow">
          <b>Удары (Strikes)</b>
          <div class="muted small">
            GM Core (ур. {{ npc.level }}): Атака Выс. {{ signedMod(benchmarks.strikeAttack.high ?? 0) }} / Умер. {{ signedMod(benchmarks.strikeAttack.moderate ?? 0) }} ·
            Урон Выс. {{ benchmarks.strikeDamage.high.formula }} / Умер. {{ benchmarks.strikeDamage.moderate.formula }}
          </div>
        </div>
        <button type="button" class="btn btn-sm btn-primary" @click="addStrike('melee')"><Icon name="sword" :size="14" /> + Ближний удар</button>
        <button type="button" class="btn btn-sm" @click="addStrike('ranged')"><Icon name="crosshair" :size="14" /> + Дальний удар</button>
      </div>

      <div v-if="!npc.strikes.length" class="empty-box muted">Пока нет ударов. Добавьте ближнюю или дальнюю атаку выше.</div>

      <div v-for="(st, idx) in npc.strikes" :key="st.id" class="subcard stack-xs">
        <div class="row gap-xs wrap">
          <select class="input input-sm" style="width: 125px" :value="st.type" @change="mutate((d) => (d.strikes[idx].type = ($event.target as HTMLSelectElement).value as any))">
            <option value="melee">Ближний бой</option>
            <option value="ranged">Дальний бой</option>
          </select>
          <input class="input input-sm grow" :value="st.name" placeholder="Название удара (Длинный меч, Когти…)" @input="mutate((d) => (d.strikes[idx].name = ($event.target as HTMLInputElement).value))" />
          <span class="lbl">Атака</span>
          <input type="number" class="input input-sm" style="width: 72px; font-weight: 700" :value="st.bonus" @change="mutate((d) => (d.strikes[idx].bonus = Number(($event.target as HTMLInputElement).value) || 0))" />
          <span :class="rateClass(rateNumericStat(npc.level, 'strikeAttack', st.bonus))">
            {{ TIER_LABELS[rateNumericStat(npc.level, 'strikeAttack', st.bonus)].short }}
          </span>
          <button type="button" class="btn btn-sm btn-danger-soft" @click="mutate((d) => d.strikes.splice(idx, 1))"><Icon name="trash2" :size="13" /></button>
        </div>

        <div class="stack-xs">
          <span class="lbl">Урон</span>
          <div v-for="(dr, di) in st.damageRolls" :key="di" class="row gap-xs wrap">
            <input class="input input-sm" style="width: 115px; font-weight: 700" :value="dr.damage" placeholder="1d8+4" @input="mutate((d) => (d.strikes[idx].damageRolls[di].damage = ($event.target as HTMLInputElement).value))" />
            <select class="input input-sm" style="width: 155px" :value="dr.damageType" @change="mutate((d) => (d.strikes[idx].damageRolls[di].damageType = ($event.target as HTMLSelectElement).value))">
              <option v-for="dt in meta?.damageTypes || []" :key="dt.slug" :value="dt.slug">{{ dt.ru }}</option>
            </select>
            <select class="input input-sm" style="width: 135px" :value="dr.category || ''" @change="mutate((d) => (d.strikes[idx].damageRolls[di].category = ($event.target as HTMLSelectElement).value as any))">
              <option value="">обычный</option>
              <option value="persistent">продолжительный</option>
              <option value="splash">брызгами</option>
            </select>
            <button v-if="st.damageRolls.length > 1" type="button" class="btn btn-sm" @click="mutate((d) => d.strikes[idx].damageRolls.splice(di, 1))"><Icon name="x" :size="12" /></button>
          </div>
          <button type="button" class="btn btn-sm" style="align-self: flex-start" @click="addDamageRoll(idx)"><Icon name="plus" :size="12" /> Доп. кость урона</button>
        </div>

        <div class="field">
          <span class="lbl">Признаки удара (Weapon Traits)</span>
          <Pf2eNpcTraitSelect
            :model-value="st.traits"
            :options="meta?.weaponTraits || []"
            placeholder="Быстрое, досягаемость 10, смертоносное d8…"
            @update:model-value="mutate((d) => (d.strikes[idx].traits = $event))"
          />
        </div>

        <label class="field">
          <span class="lbl">Эффекты при попадании (через запятую, например: grab, knockdown, push)</span>
          <input
            class="input input-sm"
            :value="st.attackEffects.join(', ')"
            placeholder="grab, improved-grab, knockdown, push…"
            @change="mutate((d) => (d.strikes[idx].attackEffects = ($event.target as HTMLInputElement).value.split(',').map((s) => s.trim()).filter(Boolean)))"
          />
        </label>
      </div>
    </div>

    <!-- TAB: ABILITIES & AURAS -->
    <div v-else-if="tab === 'abilities'" class="ed-panel stack">
      <div class="row gap-sm wrap">
        <div class="grow">
          <b>Способности, Реакции, Пассивки и Ауры</b>
          <div class="muted small">Стандартные способности PF2e (Блок щитом, Реагирующий удар, Захват и др.) лучше добавлять из глоссария — они привяжутся по официальному UUID Foundry.</div>
        </div>
        <button type="button" class="btn btn-sm btn-primary" @click="emit('openBrowser', 'abilities')">
          <Icon name="sparkles" :size="14" /> Из глоссария PF2e (UUID)
        </button>
        <button type="button" class="btn btn-sm" @click="addCustomAbility">
          <Icon name="plus" :size="14" /> Новая способность
        </button>
      </div>

      <div v-if="!npc.abilities.length" class="empty-box muted">Пока нет способностей. Добавьте из глоссария PF2e или создайте уникальную.</div>

      <div v-for="(ab, idx) in npc.abilities" :key="ab.id" class="subcard stack-xs">
        <div class="row gap-xs wrap">
          <input class="input input-sm grow" style="font-weight: 700" :value="ab.name" placeholder="Название способности" @input="mutate((d) => { d.abilities[idx].name = ($event.target as HTMLInputElement).value; d.abilities[idx].customized = true })" />
          <select class="input input-sm" style="width: 135px" :value="ab.category" @change="mutate((d) => { d.abilities[idx].category = ($event.target as HTMLSelectElement).value as any; d.abilities[idx].customized = true })">
            <option value="offensive">Наступательная</option>
            <option value="defensive">Защитная</option>
            <option value="interaction">Взаимодействие</option>
          </select>
          <select
            class="input input-sm"
            style="width: 135px"
            :value="ab.actionType === 'action' ? `action:${ab.actions ?? 1}` : ab.actionType"
            @change="mutate((d) => {
              const v = ($event.target as HTMLSelectElement).value
              if (v.startsWith('action:')) { d.abilities[idx].actionType = 'action'; d.abilities[idx].actions = Number(v.split(':')[1]) as 1 | 2 | 3 }
              else { d.abilities[idx].actionType = v as any; d.abilities[idx].actions = null }
              d.abilities[idx].customized = true
            })"
          >
            <option value="passive">Пассивная</option>
            <option value="action:1">◆ 1 действие</option>
            <option value="action:2">◆◆ 2 действия</option>
            <option value="action:3">◆◆◆ 3 действия</option>
            <option value="reaction">↺ Реакция</option>
            <option value="free">◇ Свободное</option>
          </select>
          <button type="button" class="btn btn-sm" :class="{ 'btn-primary': !!ab.aura }" title="Сделать аурой Foundry" @click="toggleAura(idx)">
            Аура
          </button>
          <button type="button" class="btn btn-sm btn-danger-soft" @click="mutate((d) => d.abilities.splice(idx, 1))"><Icon name="trash2" :size="13" /></button>
        </div>

        <div v-if="ab.compendiumUuid" class="row gap-xs small" style="color: #36c97d">
          <Icon name="link" :size="12" />
          <span>Официальный UUID: <code>{{ ab.compendiumUuid }}</code></span>
          <span v-if="ab.customized" class="badge">кастомизировано</span>
          <button type="button" class="btn btn-sm" style="margin-left: auto" @click="mutate((d) => (d.abilities[idx].compendiumUuid = null))">Отвязать UUID</button>
        </div>

        <div v-if="ab.aura" class="aura-box stack-xs">
          <div class="row gap-xs wrap">
            <span class="lbl">Радиус (фт):</span>
            <input type="number" class="input input-sm" style="width: 68px" step="5" min="5" :value="ab.aura.radius" @change="mutate((d) => { if (d.abilities[idx].aura) d.abilities[idx].aura!.radius = Number(($event.target as HTMLInputElement).value) || 10 })" />
            <span class="lbl">Цель:</span>
            <select class="input input-sm" style="width: 112px" :value="ab.aura.affects || 'enemies'" @change="mutate((d) => { if (d.abilities[idx].aura) { const v = ($event.target as HTMLSelectElement).value as any; d.abilities[idx].aura!.affects = v; d.abilities[idx].aura!.includesSelf = v === 'allies' } })">
              <option value="enemies">Враги</option>
              <option value="allies">Союзники</option>
              <option value="all">Все</option>
            </select>
            <span class="lbl">Спас:</span>
            <select class="input input-sm" style="width: 110px" :value="ab.aura.save || ''" @change="mutate((d) => { if (d.abilities[idx].aura) d.abilities[idx].aura!.save = ($event.target as HTMLSelectElement).value as any })">
              <option value="">без спаса</option>
              <option value="fortitude">Стойкость</option>
              <option value="reflex">Реакция</option>
              <option value="will">Воля</option>
            </select>
            <span class="lbl">КС:</span>
            <input type="number" class="input input-sm" style="width: 64px" :value="ab.aura.dc ?? ''" @change="mutate((d) => { if (d.abilities[idx].aura) d.abilities[idx].aura!.dc = ($event.target as HTMLInputElement).value ? Number(($event.target as HTMLInputElement).value) : null })" />
            <label class="check small" style="margin-left: auto">
              <input type="checkbox" :checked="ab.aura.removeOnExit !== false" @change="mutate((d) => { if (d.abilities[idx].aura) d.abilities[idx].aura!.removeOnExit = ($event.target as HTMLInputElement).checked })" />
              <span>Снимать при выходе</span>
            </label>
          </div>
          <div class="row gap-xs wrap">
            <span class="lbl">Эффект ауры:</span>
            <input
              class="input input-sm grow"
              :value="ab.aura.effectName || ''"
              :placeholder="`Эффект: ${ab.name || 'Аура'}`"
              @input="mutate((d) => { if (d.abilities[idx].aura) d.abilities[idx].aura!.effectName = ($event.target as HTMLInputElement).value })"
            />
            <span v-if="ab.aura.effectUuid" class="badge" style="color: #36c97d" :title="ab.aura.effectUuid">UUID эффекта</span>
            <span v-else class="badge" title="Импортёр автоматически создаст предмет effect в Foundry и привяжет его к этой ауре">Авто-эффект Foundry ({{ ab.aura.effectRules?.length || 0 }} правил)</span>
          </div>
          <div v-if="openRuleBox[ab.id]">
            <span class="lbl">Rule Elements эффекта ауры (выполняются на целях внутри ауры):</span>
            <textarea
              class="input"
              style="font-family: monospace; font-size: 11.5px; margin-top: 3px"
              rows="3"
              :value="ab.aura.effectRules?.length ? JSON.stringify(ab.aura.effectRules, null, 2) : ''"
              placeholder='[{"key": "FlatModifier", "selector": "will", "value": -1, "type": "status"}]'
              @change="updateAuraEffectRulesJson(idx, ($event.target as HTMLTextAreaElement).value)"
            />
            <div v-if="auraRuleErrors[ab.id]" class="small" style="color: var(--danger); margin-top: 3px">{{ auraRuleErrors[ab.id] }}</div>
          </div>
        </div>

        <div v-if="ab.customEffect" class="row gap-xs wrap small" style="padding: 5px 8px; border-radius: 7px; background: color-mix(in srgb, #36c97d 10%, var(--surface)); border: 1px dashed color-mix(in srgb, #36c97d 45%, var(--border))">
          <Icon name="sparkles" :size="12" style="color: #36c97d" />
          <b>Эффект Foundry:</b>
          <span>{{ ab.customEffect.name }}</span>
          <span class="muted">({{ ab.customEffect.durationValue ? `${ab.customEffect.durationValue} ` : '' }}{{ ab.customEffect.durationUnit || 'rounds' }}, правил: {{ ab.customEffect.rules?.length || 0 }})</span>
          <button type="button" class="btn btn-sm" style="margin-left: auto" title="Убрать привязанный эффект" @click="mutate((d) => { d.abilities[idx].customEffect = null })">
            <Icon name="x" :size="12" />
          </button>
        </div>

        <Pf2eNpcTraitSelect
          :model-value="ab.traits"
          :options="meta?.actionTraits || []"
          placeholder="Признаки способности (аура, ментальный, страх, огонь…)"
          @update:model-value="mutate((d) => { d.abilities[idx].traits = $event; d.abilities[idx].customized = true })"
        />

        <div class="enricher-bar">
          <span class="muted small">Вставить для Foundry:</span>
          <button
            v-for="sn in ENRICHER_SNIPPETS"
            :key="sn.label"
            type="button"
            class="qt"
            @click="appendEnricher(idx, sn.text(benchmarks.difficultyClass.high ?? 17, benchmarks.areaDamage.limited.formula))"
          >
            + {{ sn.label }}
          </button>
        </div>

        <textarea
          class="input"
          rows="3"
          :value="ab.description"
          placeholder="Триггер / Требования / Эффект по правилам PF2e…"
          @input="mutate((d) => { d.abilities[idx].description = ($event.target as HTMLTextAreaElement).value; d.abilities[idx].customized = true })"
        />

        <div>
          <button type="button" class="btn btn-sm" @click="openRuleBox[ab.id] = !openRuleBox[ab.id]">
            <Icon name="code" :size="13" /> Foundry Rule Elements ({{ ab.rules?.length || 0 }})
          </button>
          <div v-if="openRuleBox[ab.id]" style="margin-top: 6px">
            <textarea
              class="input"
              style="font-family: monospace; font-size: 12px"
              rows="4"
              :value="ab.rules?.length ? JSON.stringify(ab.rules, null, 2) : ''"
              placeholder='[{"key": "FlatModifier", "selector": "ac", "value": 2, "type": "circumstance"}]'
              @change="updateRulesJson(idx, ($event.target as HTMLTextAreaElement).value)"
            />
            <div v-if="ruleErrors[ab.id]" class="small" style="color: var(--danger); margin-top: 3px">{{ ruleErrors[ab.id] }}</div>
          </div>
        </div>
      </div>
    </div>

    <!-- TAB: SPELLS -->
    <div v-else-if="tab === 'spells'" class="ed-panel stack">
      <div class="row gap-sm wrap">
        <div class="grow">
          <b>Колдовство и заклинания</b>
          <div class="muted small">
            GM Core (ур. {{ npc.level }}): КС Выс. {{ benchmarks.difficultyClass.high }} / Умер. {{ benchmarks.difficultyClass.moderate }} ·
            Атака Выс. {{ signedMod(benchmarks.spellAttack.high ?? 0) }} / Умер. {{ signedMod(benchmarks.spellAttack.moderate ?? 0) }}
          </div>
        </div>
        <button type="button" class="btn btn-sm btn-primary" @click="addSpellcasting"><Icon name="flame" :size="14" /> + Блок заклинаний</button>
      </div>

      <div v-if="!npc.spellcasting.length" class="empty-box muted">У этого NPC нет заклинаний.</div>

      <div v-for="(sc, idx) in npc.spellcasting" :key="sc.id" class="subcard stack-xs">
        <div class="row gap-xs wrap">
          <input class="input input-sm grow" style="font-weight: 700" :value="sc.name" @input="mutate((d) => (d.spellcasting[idx].name = ($event.target as HTMLInputElement).value))" />
          <select class="input input-sm" style="width: 130px" :value="sc.tradition" @change="mutate((d) => (d.spellcasting[idx].tradition = ($event.target as HTMLSelectElement).value as any))">
            <option value="arcane">Аркана</option>
            <option value="divine">Сакральная</option>
            <option value="occult">Оккультная</option>
            <option value="primal">Первобытная</option>
          </select>
          <select class="input input-sm" style="width: 145px" :value="sc.castingType" @change="mutate((d) => (d.spellcasting[idx].castingType = ($event.target as HTMLSelectElement).value as any))">
            <option value="prepared">Подготовленные</option>
            <option value="spontaneous">Спонтанные</option>
            <option value="innate">Врождённые</option>
            <option value="focus">Фокусные</option>
            <option value="ritual">Ритуалы</option>
          </select>
          <button type="button" class="btn btn-sm btn-danger-soft" @click="mutate((d) => d.spellcasting.splice(idx, 1))"><Icon name="trash2" :size="13" /></button>
        </div>

        <div class="row gap-sm wrap">
          <label class="row gap-xs small">
            <span>КС</span>
            <input type="number" class="input input-sm" style="width: 68px" :value="sc.dc" @change="mutate((d) => (d.spellcasting[idx].dc = Number(($event.target as HTMLInputElement).value) || 10))" />
          </label>
          <label class="row gap-xs small">
            <span>Атака</span>
            <input type="number" class="input input-sm" style="width: 68px" :value="sc.attack" @change="mutate((d) => (d.spellcasting[idx].attack = Number(($event.target as HTMLInputElement).value) || 0))" />
          </label>
          <button type="button" class="btn btn-sm btn-primary" style="margin-left: auto" @click="emit('openBrowser', 'spells', sc.id)">
            <Icon name="search" :size="13" /> Из справочника PF2e (UUID)
          </button>
          <button type="button" class="btn btn-sm" @click="addManualSpell(idx)"><Icon name="plus" :size="13" /> Вручную</button>
        </div>

        <div v-for="(sp, si) in sc.spells" :key="sp.id" class="row gap-xs wrap">
          <select class="input input-sm" style="width: 105px" :value="sp.rank" @change="mutate((d) => (d.spellcasting[idx].spells[si].rank = Number(($event.target as HTMLSelectElement).value)))">
            <option :value="0">Фокус (0)</option>
            <option v-for="r in 10" :key="r" :value="r">{{ r }} круг</option>
          </select>
          <input class="input input-sm grow" :value="sp.name" @input="mutate((d) => (d.spellcasting[idx].spells[si].name = ($event.target as HTMLInputElement).value))" />
          <input type="number" class="input input-sm" style="width: 72px" min="1" placeholder="раз/д" :value="sp.uses ?? ''" @change="mutate((d) => (d.spellcasting[idx].spells[si].uses = ($event.target as HTMLInputElement).value ? Number(($event.target as HTMLInputElement).value) : null))" />
          <span v-if="sp.compendiumUuid" class="badge" style="color: #36c97d">UUID</span>
          <button type="button" class="btn btn-sm" @click="mutate((d) => d.spellcasting[idx].spells.splice(si, 1))"><Icon name="x" :size="12" /></button>
        </div>
      </div>
    </div>

    <!-- TAB: GEAR -->
    <div v-else-if="tab === 'gear'" class="ed-panel stack">
      <div class="row gap-sm wrap">
        <b class="grow">Снаряжение и экипировка</b>
        <button type="button" class="btn btn-sm btn-primary" @click="emit('openBrowser', 'items')">
          <Icon name="search" :size="14" /> Из справочника PF2e (UUID)
        </button>
        <button type="button" class="btn btn-sm" @click="addManualGear"><Icon name="plus" :size="14" /> Вручную</button>
      </div>

      <div v-if="!npc.equipment.length" class="empty-box muted">Нет добавленных предметов.</div>

      <div v-for="(eq, idx) in npc.equipment" :key="eq.id" class="row gap-xs wrap subcard">
        <select class="input input-sm" style="width: 125px" :value="eq.itemType" @change="mutate((d) => (d.equipment[idx].itemType = ($event.target as HTMLSelectElement).value as any))">
          <option value="weapon">Оружие</option>
          <option value="armor">Броня</option>
          <option value="shield">Щит</option>
          <option value="equipment">Снаряжение</option>
          <option value="consumable">Расходник</option>
          <option value="treasure">Ценность</option>
        </select>
        <input class="input input-sm grow" :value="eq.name" @input="mutate((d) => (d.equipment[idx].name = ($event.target as HTMLInputElement).value))" />
        <input type="number" class="input input-sm" style="width: 64px" min="1" :value="eq.quantity" @change="mutate((d) => (d.equipment[idx].quantity = Math.max(1, Number(($event.target as HTMLInputElement).value) || 1)))" />
        <span v-if="eq.compendiumUuid" class="badge" style="color: #36c97d">UUID</span>
        <button type="button" class="btn btn-sm" @click="mutate((d) => d.equipment.splice(idx, 1))"><Icon name="trash2" :size="13" /></button>
      </div>
    </div>

    <!-- TAB: LORE & WIKI -->
    <div v-else-if="tab === 'lore'" class="ed-panel stack">
      <label class="field">
        <span class="lbl">Публичное описание / внешность (синхронизируется в тело статьи персонажа)</span>
        <textarea class="input" rows="5" :value="npc.publicNotes" placeholder="Описание внешности, характера, репутации…" @input="mutate((d) => (d.publicNotes = ($event.target as HTMLTextAreaElement).value))" />
      </label>

      <label class="field">
        <span class="lbl">Заметки Мастера — тактика, секреты, отыгрыш (всегда скрыто от игроков)</span>
        <textarea class="input" rows="5" :value="npc.privateNotes" placeholder="Тактика в бою, мотивация, скрытые связи…" @input="mutate((d) => (d.privateNotes = ($event.target as HTMLTextAreaElement).value))" />
      </label>

      <div class="subcard row gap-sm wrap">
        <div class="grow small">
          <template v-if="linkedChar">
            Связанная карточка в мире: <b>{{ linkedChar.name }}</b> (видимость: <code>{{ linkedChar.visibility }}</code>).
          </template>
          <template v-else>Сначала привяжите или создайте сущность персонажа в мире.</template>
        </div>
        <button v-if="linkedChar" type="button" class="btn btn-sm" @click="emit('pullCharacter')">
          <Icon name="download" :size="13" /> Подтянуть из Вики
        </button>
        <button v-if="linkedChar" type="button" class="btn btn-sm" @click="emit('syncCharacter', false)">
          <Icon name="refresh-cw" :size="13" /> Имя и портрет → Вики
        </button>
        <button v-if="linkedChar" type="button" class="btn btn-sm btn-primary" @click="emit('syncCharacter', true)">
          <Icon name="upload" :size="13" /> Обновить описание в Вики
        </button>
      </div>
    </div>

    <!-- Interactive Token Maker Modal -->
    <Pf2eTokenMakerModal
      :open="tokenMakerOpen"
      :wid="npc.worldId"
      :uid="uid"
      :npc-name="npc.name"
      :portrait-image-id="npc.portraitImageId"
      :initial-options="npc.tokenConfig?.makerOptions ?? null"
      @close="tokenMakerOpen = false"
      @apply="onApplyTokenMaker"
    />
  </div>
</template>

<style scoped>
.ed-shell { display: flex; flex-direction: column; gap: 10px; }
.ed-shell :deep(.gap-xs) { gap: 6px; }
.ed-shell :deep(.input),
.ed-shell :deep(select.input) { padding: 5px 8px; font-size: 13px; }
.ed-toolbar {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding: 8px 10px; border-radius: 10px;
  background: var(--surface); border: 1px solid var(--border);
}
.tb-group { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.tb-right { margin-left: auto; }
.tb-sep { width: 1px; height: 20px; background: var(--border); margin: 0 2px; }
.tb-select { width: 142px !important; flex: 0 0 auto; }
.num-sm { width: 62px !important; flex: 0 0 auto; text-align: center; font-weight: 700; }
.link-bar {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  padding: 7px 10px; border-radius: 9px;
  background: color-mix(in srgb, var(--accent) 10%, var(--surface));
  border: 1px solid color-mix(in srgb, var(--accent) 38%, var(--border));
}
.ed-tabs { display: flex; gap: 4px; flex-wrap: wrap; border-bottom: 1px solid var(--border); padding-bottom: 6px; }
.ed-tab {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 5px 10px; border-radius: 7px; border: 1px solid transparent;
  background: transparent; color: var(--text-muted); font-size: 12.5px; cursor: pointer;
}
.ed-tab:hover { background: var(--surface-2); color: var(--text); }
.ed-tab.active {
  background: color-mix(in srgb, var(--accent) 18%, var(--surface));
  border-color: var(--accent); color: var(--accent); font-weight: 700;
}
.cnt { font-size: 11px; padding: 0 5px; border-radius: 99px; background: var(--surface-2); color: var(--text); }
.ed-panel { padding: 11px 12px; border-radius: 10px; background: var(--surface); border: 1px solid var(--border); gap: 9px; }
.subcard { padding: 8px 10px; border-radius: 8px; background: var(--surface-2); border: 1px solid var(--border); }
.field { display: flex; flex-direction: column; gap: 3px; }
.lbl { font-size: 11.5px; font-weight: 600; color: var(--text-muted); }
.grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.attr-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 6px; }
.art-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.art-card { padding: 9px 10px; border-radius: 8px; background: var(--surface-2); border: 1px solid var(--border); display: flex; flex-direction: column; gap: 7px; }
.art-head { display: flex; flex-direction: column; gap: 1px; }
.art-body { display: flex; align-items: center; gap: 10px; }
.art-preview { display: flex; align-items: center; justify-content: center; overflow: hidden; background: var(--surface); border: 1px solid var(--border); flex-shrink: 0; }
.art-preview img { width: 100%; height: 100%; object-fit: cover; }
.portrait-box { width: 68px; height: 84px; border-radius: 7px; }
.token-box {
  width: 80px; height: 80px; border-radius: 10px; padding: 2px;
  background-color: #1c1a20;
  background-image:
    linear-gradient(45deg, #27242d 25%, transparent 25%),
    linear-gradient(-45deg, #27242d 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, #27242d 75%),
    linear-gradient(-45deg, transparent 75%, #27242d 75%);
  background-size: 12px 12px;
  background-position: 0 0, 0 6px, 6px -6px, -6px 0;
}
.token-box img { object-fit: contain; }
.spin { animation: edSpin 0.9s linear infinite; }
@keyframes edSpin { to { transform: rotate(360deg); } }
.quick-tiers { display: flex; flex-wrap: wrap; gap: 4px; }
.qt {
  padding: 2px 6px; border-radius: 5px; font-size: 11px;
  border: 1px solid var(--border); background: var(--surface);
  color: var(--text); cursor: pointer;
}
.qt:hover { border-color: var(--accent); color: var(--accent); }
.tier-pill { font-size: 10.5px; font-weight: 700; padding: 1px 5px; border-radius: 4px; }
.tone-extreme { background: rgba(196, 86, 224, 0.22); color: #d685f0; }
.tone-high { background: rgba(56, 189, 126, 0.2); color: #47d18f; }
.tone-moderate { background: rgba(96, 165, 250, 0.2); color: #74b4fc; }
.tone-low { background: rgba(245, 158, 11, 0.2); color: #f5b942; }
.tone-terrible, .tone-muted { background: rgba(148, 163, 184, 0.18); color: var(--text-muted); }
.tone-danger { background: rgba(239, 68, 68, 0.24); color: #f87171; }
.skills-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.skill-row {
  display: flex; align-items: center; gap: 6px; padding: 5px 8px; border-radius: 7px;
  border: 1px solid var(--border); background: var(--surface-2); font-size: 12.5px;
}
.skill-row.active { border-color: color-mix(in srgb, var(--accent) 55%, var(--border)); background: color-mix(in srgb, var(--accent) 8%, var(--surface-2)); }
.aura-box { padding: 7px 9px; border-radius: 7px; background: color-mix(in srgb, var(--accent) 10%, var(--surface)); border: 1px dashed color-mix(in srgb, var(--accent) 45%, var(--border)); }
.enricher-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.empty-box { padding: 16px; text-align: center; border-radius: 8px; border: 1px dashed var(--border); }
.btn-danger-soft { color: #f87171; border-color: rgba(239, 68, 68, 0.35); }
.btn-danger-soft:hover { background: rgba(239, 68, 68, 0.15); }
.btn-agent {
  background: linear-gradient(135deg, color-mix(in srgb, var(--accent) 82%, #7c3aed), color-mix(in srgb, var(--info) 75%, #2563eb));
  color: #fff; border-color: transparent; font-weight: 700;
}
.btn-agent:hover { filter: brightness(1.08); }
.stack-xs { display: flex; flex-direction: column; gap: 5px; }
@media (max-width: 820px) {
  .grid-2, .grid-3, .art-grid, .skills-grid { grid-template-columns: 1fr; }
  .attr-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
</style>
