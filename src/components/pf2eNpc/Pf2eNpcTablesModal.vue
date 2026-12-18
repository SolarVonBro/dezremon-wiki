<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  GM_CORE_TABLES,
  GM_CORE_TABLE_LIST,
  clampNpcLevel,
  type AreaDamageRow,
  type HpTierRow,
  type MinMaxRow,
  type NumericTableKey,
  type NumericTierRow,
  type StrikeDamageRow,
  type TableKey,
} from '@/data/pf2eNpcTables'
import Icon from '@/components/common/Icon.vue'

const props = withDefaults(
  defineProps<{
    open: boolean
    level: number
    initialTable?: TableKey
  }>(),
  { initialTable: 'strikeAttack' },
)

export interface TablePickPayload {
  table: TableKey
  level: number
  tier: string
  value: number | string
}

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'pick', payload: TablePickPayload): void
}>()

const activeKey = ref<TableKey>(props.initialTable)
const bodyRef = ref<HTMLElement | null>(null)

watch(
  () => props.open,
  async (v) => {
    if (!v) return
    if (props.initialTable) activeKey.value = props.initialTable
    await nextTick()
    scrollToCurrentLevel()
  },
)
watch(
  () => props.initialTable,
  (t) => { if (t) activeKey.value = t },
)
watch(activeKey, async () => {
  await nextTick()
  scrollToCurrentLevel()
})

function scrollToCurrentLevel() {
  const el = bodyRef.value?.querySelector('tr.is-selected') as HTMLElement | null
  el?.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior })
}

const activeMeta = computed(() => GM_CORE_TABLE_LIST.find((t) => t.key === activeKey.value) ?? GM_CORE_TABLE_LIST[0])
const currentLvl = computed(() => clampNpcLevel(props.level))

const numericRows = computed<NumericTierRow[]>(() =>
  activeMeta.value.kind === 'numeric' ? GM_CORE_TABLES[activeKey.value as NumericTableKey] : [],
)
const hpRows = computed<HpTierRow[]>(() => (activeKey.value === 'hitPoints' ? GM_CORE_TABLES.hitPoints : []))
const dmgRows = computed<StrikeDamageRow[]>(() => (activeKey.value === 'strikeDamage' ? GM_CORE_TABLES.strikeDamage : []))
const areaRows = computed<AreaDamageRow[]>(() => (activeKey.value === 'areaDamage' ? GM_CORE_TABLES.areaDamage : []))
const minmaxRows = computed<MinMaxRow[]>(() =>
  activeKey.value === 'resistance'
    ? GM_CORE_TABLES.resistance
    : activeKey.value === 'weakness'
      ? GM_CORE_TABLES.weakness
      : [],
)

const numericColumns = computed(() => {
  const sample = numericRows.value[0]
  if (!sample) return [] as Array<{ key: 'extreme' | 'high' | 'moderate' | 'low' | 'terrible' | 'abysmal'; label: string }>
  const defs: Array<{ key: 'extreme' | 'high' | 'moderate' | 'low' | 'terrible' | 'abysmal'; label: string }> = [
    { key: 'extreme', label: 'Экстрем.' },
    { key: 'high', label: 'Высокий' },
    { key: 'moderate', label: 'Умеренный' },
    { key: 'low', label: 'Низкий' },
    { key: 'terrible', label: 'Ужасный' },
    { key: 'abysmal', label: 'Ничтожн.' },
  ]
  return defs.filter((d) => typeof sample[d.key] === 'number')
})

function fmtVal(n: number | undefined, signed?: boolean): string {
  if (typeof n !== 'number') return '—'
  if (signed) return n >= 0 ? `+${n}` : `${n}`
  return `${n}`
}

function pickCell(level: number, tier: string, value: number | string) {
  emit('pick', { table: activeKey.value, level, tier, value })
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="tbl-backdrop" @click.self="emit('close')">
      <div class="tbl-modal" role="dialog" aria-label="Таблицы создания NPC PF2e (GM Core)">
        <div class="tbl-head">
          <div class="row gap-sm">
            <Icon name="table" :size="18" />
            <strong>Таблицы создания NPC (PF2e GM Core)</strong>
            <span class="badge">Уровень NPC: {{ currentLvl }}</span>
          </div>
          <span class="muted small">Нажмите на ячейку, чтобы применить или скопировать значение</span>
          <button type="button" class="btn btn-sm" @click="emit('close')"><Icon name="x" :size="15" /> Закрыть</button>
        </div>

        <div class="tbl-body">
          <nav class="tbl-nav">
            <button
              v-for="t in GM_CORE_TABLE_LIST"
              :key="t.key"
              type="button"
              class="tbl-nav-btn"
              :class="{ active: activeKey === t.key }"
              @click="activeKey = t.key"
            >
              {{ t.short }}
            </button>
          </nav>

          <div ref="bodyRef" class="tbl-scroll">
            <div class="tbl-subhead">
              <b>{{ activeMeta.label }}</b>
              <span v-if="activeKey === 'hitPoints'" class="muted small">Клик подставит середину диапазона в ХП</span>
              <span v-else-if="activeKey === 'strikeDamage'" class="muted small">Клик скопирует формулу (в скобках — средний урон)</span>
              <span v-else-if="activeKey === 'areaDamage'" class="muted small">Ограниченный = раз в 1d4 раунда / за сцену; Неограниченный = каждый ход</span>
            </div>

            <!-- Numeric tier table -->
            <table v-if="activeMeta.kind === 'numeric'" class="gm-table">
              <thead>
                <tr>
                  <th>Ур.</th>
                  <th v-for="c in numericColumns" :key="c.key">{{ c.label }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in numericRows" :key="row.level" :class="{ 'is-selected': row.level === currentLvl }">
                  <td class="col-lvl">{{ row.level }}</td>
                  <td v-for="c in numericColumns" :key="c.key">
                    <button
                      type="button"
                      class="cell-btn"
                      :class="'tier-' + c.key"
                      @click="pickCell(row.level, c.key, row[c.key] ?? 0)"
                    >
                      {{ fmtVal(row[c.key], activeMeta.signed) }}
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>

            <!-- HP table -->
            <table v-else-if="activeMeta.kind === 'hp'" class="gm-table">
              <thead>
                <tr>
                  <th>Ур.</th>
                  <th>Высокие</th>
                  <th>Умеренные</th>
                  <th>Низкие</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in hpRows" :key="row.level" :class="{ 'is-selected': row.level === currentLvl }">
                  <td class="col-lvl">{{ row.level }}</td>
                  <td>
                    <button type="button" class="cell-btn tier-high" @click="pickCell(row.level, 'high', Math.round((row.high[0] + row.high[1]) / 2))">
                      {{ row.high[0] }}–{{ row.high[1] }}
                    </button>
                  </td>
                  <td>
                    <button type="button" class="cell-btn tier-moderate" @click="pickCell(row.level, 'moderate', Math.round((row.moderate[0] + row.moderate[1]) / 2))">
                      {{ row.moderate[0] }}–{{ row.moderate[1] }}
                    </button>
                  </td>
                  <td>
                    <button type="button" class="cell-btn tier-low" @click="pickCell(row.level, 'low', Math.round((row.low[0] + row.low[1]) / 2))">
                      {{ row.low[0] }}–{{ row.low[1] }}
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>

            <!-- Strike damage table -->
            <table v-else-if="activeMeta.kind === 'damage'" class="gm-table">
              <thead>
                <tr>
                  <th>Ур.</th>
                  <th>Экстрем.</th>
                  <th>Высокий</th>
                  <th>Умеренный</th>
                  <th>Низкий</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in dmgRows" :key="row.level" :class="{ 'is-selected': row.level === currentLvl }">
                  <td class="col-lvl">{{ row.level }}</td>
                  <td v-for="tier in (['extreme', 'high', 'moderate', 'low'] as const)" :key="tier">
                    <button type="button" class="cell-btn" :class="'tier-' + tier" @click="pickCell(row.level, tier, row[tier].formula)">
                      <b>{{ row[tier].formula }}</b> <span class="avg">({{ row[tier].avg }})</span>
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>

            <!-- Area damage table -->
            <table v-else-if="activeMeta.kind === 'area'" class="gm-table">
              <thead>
                <tr>
                  <th>Ур.</th>
                  <th>Ограниченный (раз в 1d4 / сцену)</th>
                  <th>Неограниченный (каждый раунд)</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in areaRows" :key="row.level" :class="{ 'is-selected': row.level === currentLvl }">
                  <td class="col-lvl">{{ row.level }}</td>
                  <td>
                    <button type="button" class="cell-btn tier-high" @click="pickCell(row.level, 'limited', row.limited.formula)">
                      <b>{{ row.limited.formula }}</b> <span class="avg">({{ row.limited.avg }})</span>
                    </button>
                  </td>
                  <td>
                    <button type="button" class="cell-btn tier-moderate" @click="pickCell(row.level, 'unlimited', row.unlimited.formula)">
                      <b>{{ row.unlimited.formula }}</b> <span class="avg">({{ row.unlimited.avg }})</span>
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>

            <!-- Resistance / Weakness -->
            <table v-else class="gm-table">
              <thead>
                <tr>
                  <th>Ур.</th>
                  <th>Минимум</th>
                  <th>Максимум</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in minmaxRows" :key="row.level" :class="{ 'is-selected': row.level === currentLvl }">
                  <td class="col-lvl">{{ row.level }}</td>
                  <td>
                    <button type="button" class="cell-btn tier-low" @click="pickCell(row.level, 'min', row.min)">{{ row.min }}</button>
                  </td>
                  <td>
                    <button type="button" class="cell-btn tier-high" @click="pickCell(row.level, 'max', row.max)">{{ row.max }}</button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.tbl-backdrop {
  position: fixed; inset: 0; z-index: 900;
  background: rgba(8, 10, 14, 0.72);
  display: flex; align-items: center; justify-content: center;
  padding: 18px;
}
.tbl-modal {
  width: min(920px, 100%);
  height: min(760px, 90vh);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
  display: flex; flex-direction: column; overflow: hidden;
}
.tbl-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  padding: 12px 16px; border-bottom: 1px solid var(--border);
  background: var(--surface-2);
}
.tbl-body {
  display: flex; flex: 1; min-height: 0;
}
.tbl-nav {
  width: 176px; flex-shrink: 0;
  border-right: 1px solid var(--border);
  background: var(--surface-2);
  padding: 8px;
  overflow-y: auto;
  display: flex; flex-direction: column; gap: 4px;
}
.tbl-nav-btn {
  text-align: left; padding: 8px 10px; border-radius: 8px;
  border: 1px solid transparent; background: transparent;
  color: var(--text); font-size: 13px; cursor: pointer;
}
.tbl-nav-btn:hover { background: var(--surface-3); }
.tbl-nav-btn.active {
  background: color-mix(in srgb, var(--accent) 22%, var(--surface));
  border-color: var(--accent);
  color: var(--accent);
  font-weight: 700;
}
.tbl-scroll {
  flex: 1; min-width: 0; overflow: auto; padding: 12px 14px 20px;
}
.tbl-subhead {
  display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  margin-bottom: 10px;
}
.gm-table {
  width: 100%; border-collapse: collapse; font-size: 13px;
}
.gm-table th {
  position: sticky; top: 0; z-index: 2;
  background: var(--surface-2);
  border-bottom: 1px solid var(--border);
  padding: 7px 8px; text-align: center; font-weight: 600; color: var(--text-muted);
}
.gm-table td {
  padding: 3px 4px; text-align: center;
  border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
}
.gm-table tr.is-selected {
  background: color-mix(in srgb, var(--accent) 16%, transparent);
}
.gm-table tr.is-selected .col-lvl {
  color: var(--accent); font-weight: 800;
}
.col-lvl { width: 46px; font-weight: 600; color: var(--text-muted); }
.cell-btn {
  width: 100%; padding: 5px 8px; border-radius: 6px;
  border: 1px solid transparent; background: transparent;
  color: var(--text); font-size: 13px; cursor: pointer;
  transition: background .12s, border-color .12s;
}
.cell-btn:hover {
  background: color-mix(in srgb, var(--accent) 18%, var(--surface-2));
  border-color: var(--accent);
}
.cell-btn .avg { color: var(--text-muted); font-size: 11.5px; }
@media (max-width: 680px) {
  .tbl-body { flex-direction: column; }
  .tbl-nav { width: 100%; flex-direction: row; flex-wrap: wrap; border-right: none; border-bottom: 1px solid var(--border); }
}
</style>
