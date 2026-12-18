<script setup lang="ts">
import { computed } from 'vue'
import type { Pf2eNpc } from '@/model/pf2eNpc'
import { signedMod, traitLabel, type Pf2eNpcMeta } from '@/data/pf2eNpcCatalog'
import {
  TIER_LABELS,
  complexityBudgetForLevel,
  rateHpStat,
  rateNumericStat,
  type TableKey,
} from '@/data/pf2eNpcTables'
import { escapeHtml } from '@/data/util'
import Pf2eNpcWorldImg from './Pf2eNpcWorldImg.vue'
import Icon from '@/components/common/Icon.vue'

const props = defineProps<{
  npc: Pf2eNpc
  uid: string
  meta: Pf2eNpcMeta | null
}>()

const emit = defineEmits<{
  (e: 'openTable', table: TableKey): void
}>()

const sizeLabel = computed(() => props.meta?.sizes.find((s) => s.slug === props.npc.size)?.ru ?? props.npc.size)
const rarityLabel = computed(() => props.meta?.rarities.find((r) => r.slug === props.npc.rarity)?.ru ?? props.npc.rarity)
const senseLabel = (slug: string) => props.meta?.senses.find((s) => s.slug === slug)?.ru ?? slug
const langLabel = (slug: string) => props.meta?.languages.find((l) => l.slug === slug)?.ru ?? slug
const skillLabel = (slug: string) => props.meta?.skills.find((s) => s.slug === slug)?.ru ?? slug
const dmgLabel = (slug: string) => props.meta?.damageTypes.find((d) => d.slug === slug)?.ru ?? slug
const iwrLabel = (slug: string) => props.meta?.iwrTypes.find((d) => d.slug === slug)?.ru ?? slug
const speedLabel = (slug: string) => props.meta?.speedTypes.find((s) => s.slug === slug)?.ru ?? slug

const interactionAbilities = computed(() => props.npc.abilities.filter((a) => a.category === 'interaction'))
const defensiveAbilities = computed(() => props.npc.abilities.filter((a) => a.category === 'defensive'))
const offensiveAbilities = computed(() => props.npc.abilities.filter((a) => a.category === 'offensive'))

const activeSkills = computed(() =>
  Object.entries(props.npc.skills || {})
    .filter(([, v]) => v && typeof v.base === 'number')
    .sort(([a], [b]) => skillLabel(a).localeCompare(skillLabel(b), 'ru')),
)

const topStrikeBonus = computed(() =>
  props.npc.strikes.length ? Math.max(...props.npc.strikes.map((s) => s.bonus)) : null,
)

const balanceChecks = computed(() => {
  const lvl = props.npc.level
  const list: Array<{ label: string; value: string; tier: ReturnType<typeof rateNumericStat>; table: TableKey }> = [
    { label: 'КБ', value: String(props.npc.ac.value), tier: rateNumericStat(lvl, 'armorClass', props.npc.ac.value), table: 'armorClass' },
    { label: 'ХП', value: String(props.npc.hp.max), tier: rateHpStat(lvl, props.npc.hp.max), table: 'hitPoints' },
    { label: 'Стойк.', value: signedMod(props.npc.saves.fortitude.value), tier: rateNumericStat(lvl, 'savingThrow', props.npc.saves.fortitude.value), table: 'savingThrow' },
    { label: 'Реакц.', value: signedMod(props.npc.saves.reflex.value), tier: rateNumericStat(lvl, 'savingThrow', props.npc.saves.reflex.value), table: 'savingThrow' },
    { label: 'Воля', value: signedMod(props.npc.saves.will.value), tier: rateNumericStat(lvl, 'savingThrow', props.npc.saves.will.value), table: 'savingThrow' },
    { label: 'Воспр.', value: signedMod(props.npc.perception.mod), tier: rateNumericStat(lvl, 'perception', props.npc.perception.mod), table: 'perception' },
  ]
  if (topStrikeBonus.value !== null) {
    list.push({
      label: 'Удар',
      value: signedMod(topStrikeBonus.value),
      tier: rateNumericStat(lvl, 'strikeAttack', topStrikeBonus.value),
      table: 'strikeAttack',
    })
  }
  return list
})

const budget = computed(() => complexityBudgetForLevel(props.npc.level, false))
const reactionCount = computed(() => props.npc.abilities.filter((a) => a.actionType === 'reaction').length)
const budgetWarn = computed(
  () => props.npc.abilities.length > budget.value.maxAbilities || reactionCount.value > budget.value.maxReactions,
)

function actionGlyph(type: string, actions: number | null): string {
  if (type === 'reaction') return '↺'
  if (type === 'free') return '◇'
  if (type === 'passive') return ''
  if (actions === 3) return '◆◆◆'
  if (actions === 2) return '◆◆'
  return '◆'
}

const TRADITION_RU: Record<string, string> = { arcane: 'Аркана', divine: 'Сакральная', occult: 'Оккультная', primal: 'Первобытная' }
const CAST_TYPE_RU: Record<string, string> = { prepared: 'подгот.', spontaneous: 'спонт.', innate: 'врожд.', focus: 'фокус', ritual: 'ритуал' }
const SAVE_RU: Record<string, string> = { fortitude: 'Стойкость', reflex: 'Реакция', will: 'Воля' }

/** Renders Foundry PF2e inline enrichers (@UUID, @Check, @Damage, @Template, @Trait) as crisp inline pills. */
function formatAbilityDesc(text: string): string {
  const esc = escapeHtml(text || '')
  return esc
    .replace(/@UUID\[[^\]]+\]\{([^}]+)\}/g, '<span class="pf-pill pf-uuid">$1</span>')
    .replace(/@UUID\[([^\]]+)\]/g, (_, u) => {
      const last = String(u).split('.').pop() || 'Ссылка'
      return `<span class="pf-pill pf-uuid">${last}</span>`
    })
    .replace(/@Trait\[[^\]]+\]\{([^}]+)\}/g, '<span class="pf-pill">$1</span>')
    .replace(/@Check\[([^\]]+)\](?:\{([^}]+)\})?/g, (_, inner, lbl) => {
      if (lbl) return `<span class="pf-pill pf-check">${lbl}</span>`
      const parts = String(inner).split('|')
      const save = SAVE_RU[parts[0]?.toLowerCase()] || parts[0] || 'Проверка'
      const dcPart = parts.find((p) => p.startsWith('dc:'))
      const dc = dcPart ? ` КС ${dcPart.slice(3)}` : ''
      const basic = parts.includes('basic') ? ' баз.' : ''
      return `<span class="pf-pill pf-check">${save}${basic}${dc}</span>`
    })
    .replace(/@Damage\[([^\]]+)\](?:\{([^}]+)\})?/g, (_, inner, lbl) => {
      const label = lbl || String(inner).replace(/\[([^\]]+)\]/g, ' $1')
      return `<span class="pf-pill pf-dmg">${label}</span>`
    })
    .replace(/@Template\[([^\]]+)\](?:\{([^}]+)\})?/g, (_, inner, lbl) => {
      if (lbl) return `<span class="pf-pill">${lbl}</span>`
      const parts = String(inner).split('|')
      const dist = parts.find((p) => p.startsWith('distance:'))?.slice(9)
      return `<span class="pf-pill">${parts[0] || 'область'}${dist ? ` ${dist} фт` : ''}</span>`
    })
}
</script>

<template>
  <div class="sb-wrap">
    <!-- Live GM Core balance indicator strip -->
    <div class="bal-strip">
      <button
        v-for="item in balanceChecks"
        :key="item.label"
        type="button"
        class="bal-chip"
        :class="'tone-' + TIER_LABELS[item.tier].tone"
        :title="`GM Core (ур. ${npc.level}): ${TIER_LABELS[item.tier].label}. Нажмите, чтобы открыть таблицу`"
        @click="emit('openTable', item.table)"
      >
        <span class="bal-k">{{ item.label }}</span>
        <b>{{ item.value }}</b>
        <span class="bal-t">{{ TIER_LABELS[item.tier].short }}</span>
      </button>
    </div>

    <div class="budget-note" :class="{ warn: budgetWarn }">
      <Icon :name="budgetWarn ? 'triangle-alert' : 'info'" :size="14" />
      <span>
        Способностей: <b>{{ npc.abilities.length }}</b> (рек. ≤ {{ budget.maxAbilities }}),
        реакций: <b>{{ reactionCount }}</b> (рек. ≤ {{ budget.maxReactions }}).
        {{ budget.summary }}
      </span>
    </div>

    <!-- Authentic PF2e Statblock Card -->
    <article class="statblock">
      <header class="sb-header">
        <div class="sb-title-col">
          <div class="sb-name-row">
            <h2 class="sb-name">{{ npc.name || 'Без имени' }}</h2>
            <span class="sb-level">СУЩЕСТВО {{ npc.level }}</span>
          </div>
          <div v-if="npc.blurb" class="sb-blurb">{{ npc.blurb }}</div>
          <div class="sb-traits">
            <span v-if="npc.rarity !== 'common'" class="trait-tag" :class="'rarity-' + npc.rarity">{{ rarityLabel }}</span>
            <span class="trait-tag trait-size">{{ sizeLabel }}</span>
            <span v-for="t in npc.traits" :key="t" class="trait-tag">{{ traitLabel(meta, t) }}</span>
          </div>
        </div>

        <div v-if="npc.portraitImageId || npc.tokenImageId" class="sb-art">
          <div v-if="npc.portraitImageId" class="sb-portrait">
            <Pf2eNpcWorldImg :wid="npc.worldId" :uid="uid" :image-id="npc.portraitImageId" variant="thumb" :alt="npc.name" />
          </div>
          <div v-if="npc.tokenImageId" class="sb-token" :style="npc.tokenConfig?.ringEnabled ? { borderColor: npc.tokenConfig.ringColor } : {}">
            <Pf2eNpcWorldImg :wid="npc.worldId" :uid="uid" :image-id="npc.tokenImageId" variant="thumb" :alt="npc.name + ' token'" />
          </div>
        </div>
      </header>

      <div class="sb-section">
        <div>
          <b>Восприятие</b> {{ signedMod(npc.perception.mod) }}
          <template v-if="npc.perception.senses.length">
            ; {{ npc.perception.senses.map((s) => `${senseLabel(s.type)}${s.range ? ` ${s.range} фт` : ''}${s.acuity ? ` (${s.acuity})` : ''}`).join(', ') }}
          </template>
          <span v-if="npc.perception.details" class="muted"> ({{ npc.perception.details }})</span>
        </div>

        <div v-if="npc.languages.values.length || npc.languages.details">
          <b>Языки</b>
          {{ npc.languages.values.map(langLabel).join(', ') }}
          <span v-if="npc.languages.details">{{ npc.languages.values.length ? '; ' : '' }}{{ npc.languages.details }}</span>
        </div>

        <div v-if="activeSkills.length || npc.lores.length">
          <b>Навыки</b>
          {{
            [
              ...activeSkills.map(([k, v]) => `${skillLabel(k)} ${signedMod(v.base)}${v.details ? ` (${v.details})` : ''}`),
              ...npc.lores.map((l) => `${l.name} ${signedMod(l.mod)}`),
            ].join(', ')
          }}
        </div>

        <div class="sb-attrs">
          <span><b>Сил</b> {{ signedMod(npc.attributes.str) }}</span>
          <span><b>Лов</b> {{ signedMod(npc.attributes.dex) }}</span>
          <span><b>Тел</b> {{ signedMod(npc.attributes.con) }}</span>
          <span><b>Инт</b> {{ signedMod(npc.attributes.int) }}</span>
          <span><b>Мдр</b> {{ signedMod(npc.attributes.wis) }}</span>
          <span><b>Хар</b> {{ signedMod(npc.attributes.cha) }}</span>
        </div>

        <div v-if="npc.equipment.length">
          <b>Предметы</b>
          {{ npc.equipment.map((e) => `${e.name}${e.quantity > 1 ? ` ×${e.quantity}` : ''}`).join(', ') }}
        </div>

        <div v-for="ab in interactionAbilities" :key="ab.id" class="sb-ab">
          <b>{{ ab.name }}</b>
          <span v-if="actionGlyph(ab.actionType, ab.actions)" class="act-sym"> {{ actionGlyph(ab.actionType, ab.actions) }}</span>
          <span v-if="ab.traits.length" class="muted"> ({{ ab.traits.map((t) => traitLabel(meta, t)).join(', ') }})</span>
          <span class="ab-desc" v-html="' ' + formatAbilityDesc(ab.description)" />
        </div>
      </div>

      <div class="sb-section">
        <div>
          <b>КБ</b> {{ npc.ac.value }}<span v-if="npc.ac.details"> ({{ npc.ac.details }})</span>;
          <b>Стойк.</b> {{ signedMod(npc.saves.fortitude.value) }}<span v-if="npc.saves.fortitude.details"> ({{ npc.saves.fortitude.details }})</span>,
          <b>Реакц.</b> {{ signedMod(npc.saves.reflex.value) }}<span v-if="npc.saves.reflex.details"> ({{ npc.saves.reflex.details }})</span>,
          <b>Воля</b> {{ signedMod(npc.saves.will.value) }}<span v-if="npc.saves.will.details"> ({{ npc.saves.will.details }})</span>
          <span v-if="npc.saves.allSaves">; {{ npc.saves.allSaves }}</span>
        </div>
        <div>
          <b>ХП</b> {{ npc.hp.max }}<span v-if="npc.hp.details"> ({{ npc.hp.details }})</span>
          <template v-if="npc.immunities.length">
            ; <b>Иммунитеты</b> {{ npc.immunities.map((i) => iwrLabel(i.type)).join(', ') }}
          </template>
          <template v-if="npc.weaknesses.length">
            ; <b>Уязвимости</b> {{ npc.weaknesses.map((w) => `${iwrLabel(w.type)} ${w.value}`).join(', ') }}
          </template>
          <template v-if="npc.resistances.length">
            ; <b>Устойчивости</b> {{ npc.resistances.map((r) => `${iwrLabel(r.type)} ${r.value}`).join(', ') }}
          </template>
        </div>

        <div v-for="ab in defensiveAbilities" :key="ab.id" class="sb-ab">
          <b>{{ ab.name }}</b>
          <span v-if="actionGlyph(ab.actionType, ab.actions)" class="act-sym"> {{ actionGlyph(ab.actionType, ab.actions) }}</span>
          <span v-if="ab.aura" class="badge-inline">Аура {{ ab.aura.radius }} фт</span>
          <span v-if="ab.traits.length" class="muted"> ({{ ab.traits.map((t) => traitLabel(meta, t)).join(', ') }})</span>
          <span class="ab-desc" v-html="' ' + formatAbilityDesc(ab.description)" />
          <span v-if="ab.compendiumUuid" class="uuid-dot" title="Привязано к официальному компендиуму Foundry PF2e">UUID</span>
        </div>
      </div>

      <div class="sb-section">
        <div>
          <b>Скорость</b> {{ npc.speed.value }} футов
          <template v-if="npc.speed.other.length">
            , {{ npc.speed.other.map((o) => `${speedLabel(o.type).toLowerCase()} ${o.value} фт`).join(', ') }}
          </template>
          <span v-if="npc.speed.details"> ({{ npc.speed.details }})</span>
        </div>

        <div v-for="st in npc.strikes" :key="st.id" class="sb-ab">
          <b>{{ st.type === 'ranged' ? 'Дальний бой' : 'Ближний бой' }}</b>
          <span class="act-sym"> ◆</span>
          {{ st.name }} <b>{{ signedMod(st.bonus) }}</b>
          <span v-if="st.traits.length" class="muted"> ({{ st.traits.map((t) => traitLabel(meta, t)).join(', ') }})</span>,
          <b>Урон</b>
          {{
            st.damageRolls
              .map((d) => `${d.damage} ${d.category === 'persistent' ? 'продолж. ' : d.category === 'splash' ? 'брызгами ' : ''}${dmgLabel(d.damageType).toLowerCase()}`)
              .join(' + ')
          }}
          <span v-if="st.attackEffects.length"> + {{ st.attackEffects.join(', ') }}</span>
        </div>

        <div v-for="sc in npc.spellcasting" :key="sc.id" class="sb-ab">
          <b>{{ sc.name || `${TRADITION_RU[sc.tradition] || sc.tradition} (${CAST_TYPE_RU[sc.castingType] || sc.castingType})` }}</b>
          КС {{ sc.dc }}, атака {{ signedMod(sc.attack) }}
          <span v-if="sc.focusPoints"> · {{ sc.focusPoints }} ОФ</span>;
          <template v-if="sc.spells.length">
            {{
              [...new Set(sc.spells.map((s) => s.rank))]
                .sort((a, b) => b - a)
                .map((r) => {
                  const list = sc.spells.filter((s) => s.rank === r).map((s) => `${s.name}${s.uses ? ` (${s.uses}/день)` : ''}`).join(', ')
                  const slot = r > 0 && sc.slots[r] ? ` [${sc.slots[r]} яч.]` : ''
                  return `${r === 0 ? 'Фокусы' : `${r} кр.${slot}`}: ${list}`
                })
                .join('; ')
            }}
          </template>
        </div>

        <div v-for="ab in offensiveAbilities" :key="ab.id" class="sb-ab">
          <b>{{ ab.name }}</b>
          <span v-if="actionGlyph(ab.actionType, ab.actions)" class="act-sym"> {{ actionGlyph(ab.actionType, ab.actions) }}</span>
          <span v-if="ab.aura" class="badge-inline">Аура {{ ab.aura.radius }} фт</span>
          <span v-if="ab.traits.length" class="muted"> ({{ ab.traits.map((t) => traitLabel(meta, t)).join(', ') }})</span>
          <span class="ab-desc" v-html="' ' + formatAbilityDesc(ab.description)" />
          <span v-if="ab.compendiumUuid" class="uuid-dot" title="Привязано к официальному компендиуму Foundry PF2e">UUID</span>
        </div>
      </div>
    </article>
  </div>
</template>

<style scoped>
.sb-wrap { display: flex; flex-direction: column; gap: 10px; }
.bal-strip { display: flex; flex-wrap: wrap; gap: 6px; }
.bal-chip {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 4px 8px; border-radius: 7px; font-size: 12px;
  border: 1px solid var(--border); background: var(--surface-2);
  color: var(--text); cursor: pointer;
}
.bal-chip:hover { border-color: var(--accent); }
.bal-k { color: var(--text-muted); }
.bal-t { font-size: 10.5px; font-weight: 700; padding: 1px 5px; border-radius: 4px; }
.tone-extreme .bal-t { background: rgba(196, 86, 224, 0.22); color: #d685f0; }
.tone-high .bal-t { background: rgba(56, 189, 126, 0.2); color: #47d18f; }
.tone-moderate .bal-t { background: rgba(96, 165, 250, 0.2); color: #74b4fc; }
.tone-low .bal-t { background: rgba(245, 158, 11, 0.2); color: #f5b942; }
.tone-terrible .bal-t, .tone-muted .bal-t { background: rgba(148, 163, 184, 0.18); color: var(--text-muted); }
.tone-danger .bal-t { background: rgba(239, 68, 68, 0.24); color: #f87171; }

.budget-note {
  display: flex; align-items: flex-start; gap: 7px;
  padding: 6px 9px; border-radius: 8px; font-size: 11.5px; line-height: 1.38;
  background: var(--surface-2); border: 1px solid var(--border); color: var(--text-muted);
}
.budget-note.warn {
  border-color: rgba(245, 158, 11, 0.55);
  background: rgba(245, 158, 11, 0.09);
  color: var(--text);
}

.statblock {
  background: var(--surface);
  border: 1px solid var(--border);
  border-top: 4px solid #8b2e2e;
  border-radius: 10px;
  padding: 12px 14px;
  font-size: 13px;
  line-height: 1.46;
  box-shadow: var(--shadow);
}
.sb-header { display: flex; gap: 10px; justify-content: space-between; align-items: flex-start; padding-bottom: 8px; border-bottom: 2px solid #8b2e2e; }
.sb-title-col { min-width: 0; flex: 1; }
.sb-name-row { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.sb-name { margin: 0; font-size: 18px; text-transform: uppercase; letter-spacing: .02em; }
.sb-level { font-weight: 800; font-size: 13px; color: var(--accent); white-space: nowrap; }
.sb-blurb { font-size: 12px; color: var(--text-muted); margin-top: 2px; }
.sb-traits { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 7px; }
.trait-tag {
  font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .03em;
  padding: 2px 7px; border-radius: 3px;
  background: #6b2525; color: #f6e7c8; border: 1px solid #c9a227;
}
.trait-size { background: #3f5c3e; }
.rarity-uncommon { background: #98512d; }
.rarity-rare { background: #1d3c78; }
.rarity-unique { background: #5a2773; }

.sb-art { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.sb-portrait { width: 64px; height: 80px; border-radius: 6px; overflow: hidden; border: 1px solid var(--border); background: var(--surface-2); }
.sb-portrait img { width: 100%; height: 100%; object-fit: cover; }
.sb-token { width: 58px; height: 58px; border-radius: 50%; overflow: hidden; border: 2px solid var(--accent); background: var(--surface-2); }
.sb-token img { width: 100%; height: 100%; object-fit: cover; }

.sb-section {
  padding: 9px 0;
  border-bottom: 1px solid var(--border);
  display: flex; flex-direction: column; gap: 4px;
}
.sb-section:last-child { border-bottom: none; padding-bottom: 0; }
.sb-attrs { display: flex; flex-wrap: wrap; gap: 10px; }
.sb-ab { margin-top: 2px; }
.act-sym { color: var(--accent); font-weight: 800; }
.badge-inline {
  display: inline-block; margin-left: 5px; padding: 0 5px; border-radius: 4px;
  font-size: 11px; font-weight: 700;
  background: color-mix(in srgb, var(--accent) 18%, var(--surface-2));
  color: var(--accent);
}
.uuid-dot {
  display: inline-block; margin-left: 5px; padding: 0 4px; border-radius: 3px;
  font-size: 10px; font-weight: 700;
  background: rgba(56, 189, 126, 0.16); color: #36c97d;
}
.ab-desc :deep(.pf-pill) {
  display: inline-block; padding: 0 5px; border-radius: 4px; font-size: 11.5px; font-weight: 600;
  background: var(--surface-2); border: 1px solid var(--border); color: var(--text);
}
.ab-desc :deep(.pf-uuid) { border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); color: var(--accent); }
.ab-desc :deep(.pf-check) { border-color: rgba(96, 165, 250, 0.45); color: #74b4fc; }
.ab-desc :deep(.pf-dmg) { border-color: rgba(239, 68, 68, 0.45); color: #fca5a5; }
</style>
