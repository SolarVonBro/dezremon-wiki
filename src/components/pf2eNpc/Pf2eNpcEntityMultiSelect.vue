<script setup lang="ts">
// Searchable multi-select with removable entity blocks for picking ANY world entity as AI context.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { CustomType, Entity } from '@/model/types'
import { customTypeDef, typeDef } from '@/model/entityTypes'
import Icon from '@/components/common/Icon.vue'

const props = withDefaults(
  defineProps<{
    modelValue: string[]
    entities: Entity[]
    customTypes?: CustomType[]
    disabled?: boolean
    maxItems?: number
    placeholder?: string
  }>(),
  {
    customTypes: () => [],
    disabled: false,
    maxItems: 12,
    placeholder: 'Добавить сущность мира (локация, фракция, раса, NPC, предмет…)…',
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', ids: string[]): void
}>()

const rootEl = ref<HTMLElement | null>(null)
const inputEl = ref<HTMLInputElement | null>(null)
const query = ref('')
const open = ref(false)
const activeType = ref('all')

const customMap = computed(() => new Map((props.customTypes || []).map((c) => [c.key, customTypeDef(c)])))
function getDef(typeKey: string) {
  return customMap.value.get(typeKey) ?? typeDef(typeKey)
}

const byId = computed(() => new Map(props.entities.map((e) => [e.id, e])))
const selectedSet = computed(() => new Set(props.modelValue))

const selectedEntities = computed(() =>
  props.modelValue
    .map((id) => byId.value.get(id))
    .filter((e): e is Entity => Boolean(e)),
)

const availableTypes = computed(() => {
  const counts = new Map<string, number>()
  for (const e of props.entities) counts.set(e.type, (counts.get(e.type) || 0) + 1)
  return [...counts.entries()]
    .map(([key, count]) => ({ key, count, def: getDef(key) }))
    .sort((a, b) => b.count - a.count || a.def.plural.localeCompare(b.def.plural, 'ru'))
})

function norm(s: string): string {
  return s.toLowerCase().replace(/ё/g, 'е')
}

const filtered = computed(() => {
  const q = norm(query.value.trim())
  const out: Entity[] = []
  for (const e of props.entities) {
    if (activeType.value !== 'all' && e.type !== activeType.value) continue
    if (q) {
      const def = getDef(e.type)
      const hay = norm(
        `${e.name} ${(e.aliases || []).join(' ')} ${e.kind || ''} ${def.label} ${def.plural} ${e.tooltip || ''}`,
      )
      if (!hay.includes(q)) continue
    }
    out.push(e)
    if (out.length >= 60) break
  }
  return out
})

function toggle(id: string) {
  if (props.disabled) return
  if (selectedSet.value.has(id)) {
    emit('update:modelValue', props.modelValue.filter((x) => x !== id))
    return
  }
  if (props.modelValue.length >= props.maxItems) return
  emit('update:modelValue', [...props.modelValue, id])
  query.value = ''
  inputEl.value?.focus()
}

function remove(id: string) {
  if (props.disabled) return
  emit('update:modelValue', props.modelValue.filter((x) => x !== id))
}

function clearAll() {
  if (props.disabled) return
  emit('update:modelValue', [])
}

function onKeydown(ev: KeyboardEvent) {
  if (ev.key === 'Backspace' && !query.value && props.modelValue.length) {
    remove(props.modelValue[props.modelValue.length - 1])
  } else if (ev.key === 'Escape') {
    open.value = false
    inputEl.value?.blur()
  }
}

function onOutsideClick(ev: MouseEvent) {
  if (!open.value) return
  if (rootEl.value && !rootEl.value.contains(ev.target as Node)) {
    open.value = false
  }
}

onMounted(() => document.addEventListener('mousedown', onOutsideClick))
onBeforeUnmount(() => document.removeEventListener('mousedown', onOutsideClick))
</script>

<template>
  <div ref="rootEl" class="ems-root" :class="{ disabled }">
    <div class="ems-label-row">
      <span class="ems-lbl">Контекст из сеттинга (любые сущности Вики)</span>
      <button v-if="selectedEntities.length && !disabled" type="button" class="ems-clear" @click="clearAll">
        Очистить ({{ selectedEntities.length }})
      </button>
    </div>

    <!-- Selected entity blocks + inline search box -->
    <div class="ems-box" :class="{ focused: open }" @click="inputEl?.focus()">
      <div v-if="selectedEntities.length" class="ems-blocks">
        <div
          v-for="e in selectedEntities"
          :key="e.id"
          class="ems-block"
          :style="{ '--ent-color': getDef(e.type).color }"
        >
          <Icon :name="getDef(e.type).icon" :size="12" class="ems-block-ico" />
          <div class="ems-block-txt">
            <span class="ems-block-name">{{ e.name }}</span>
            <span class="ems-block-type">{{ getDef(e.type).label }}</span>
          </div>
          <button
            type="button"
            class="ems-block-x"
            :disabled="disabled"
            title="Убрать из контекста"
            @click.stop="remove(e.id)"
          >
            <Icon name="x" :size="11" />
          </button>
        </div>
      </div>

      <div class="ems-input-row">
        <Icon name="search" :size="13" class="muted" />
        <input
          ref="inputEl"
          v-model="query"
          type="text"
          class="ems-input"
          :disabled="disabled"
          :placeholder="selectedEntities.length >= maxItems ? `Максимум ${maxItems} сущностей` : placeholder"
          autocomplete="off"
          @focus="open = true"
          @input="open = true"
          @keydown="onKeydown"
        />
        <button
          v-if="query"
          type="button"
          class="ems-input-x"
          title="Очистить поиск"
          @click.stop="query = ''; inputEl?.focus()"
        >
          <Icon name="x" :size="12" />
        </button>
      </div>
    </div>

    <!-- Dropdown list -->
    <div v-if="open && !disabled" class="ems-drop">
      <div v-if="availableTypes.length > 1" class="ems-types">
        <button
          type="button"
          class="ems-type-pill"
          :class="{ on: activeType === 'all' }"
          @click.prevent="activeType = 'all'"
        >
          Все ({{ entities.length }})
        </button>
        <button
          v-for="t in availableTypes"
          :key="t.key"
          type="button"
          class="ems-type-pill"
          :class="{ on: activeType === t.key }"
          @click.prevent="activeType = t.key"
        >
          <Icon :name="t.def.icon" :size="11" :style="{ color: activeType === t.key ? 'inherit' : t.def.color }" />
          {{ t.def.plural }}
        </button>
      </div>

      <div class="ems-list">
        <div v-if="!filtered.length" class="ems-empty muted small">
          {{ entities.length ? 'Сущности по запросу не найдены' : 'В этом мире пока нет сущностей' }}
        </div>
        <button
          v-for="e in filtered"
          :key="e.id"
          type="button"
          class="ems-opt"
          :class="{ selected: selectedSet.has(e.id) }"
          :disabled="!selectedSet.has(e.id) && modelValue.length >= maxItems"
          @click.prevent="toggle(e.id)"
        >
          <span class="ems-opt-ico" :style="{ color: getDef(e.type).color }">
            <Icon :name="getDef(e.type).icon" :size="13" />
          </span>
          <span class="ems-opt-body">
            <span class="ems-opt-name truncate">{{ e.name }}</span>
            <span class="ems-opt-sub truncate">
              {{ getDef(e.type).label }}<template v-if="e.kind"> · {{ e.kind }}</template>
            </span>
          </span>
          <Icon v-if="selectedSet.has(e.id)" name="check" :size="14" class="ems-opt-chk" />
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ems-root { position: relative; display: flex; flex-direction: column; gap: 4px; }
.ems-root.disabled { opacity: 0.65; pointer-events: none; }

.ems-label-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.ems-lbl { font-size: 11.5px; font-weight: 600; color: var(--text-muted); }
.ems-clear {
  border: none; background: transparent; padding: 0;
  color: var(--accent); font-size: 11px; font-weight: 600; cursor: pointer;
}
.ems-clear:hover { text-decoration: underline; }

.ems-box {
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--surface-2);
  padding: 6px 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  cursor: text;
  transition: border-color 0.14s, box-shadow 0.14s;
}
.ems-box.focused {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 20%, transparent);
}

.ems-blocks { display: flex; flex-wrap: wrap; gap: 5px; }
.ems-block {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px 4px 8px;
  border-radius: 7px;
  background: var(--surface);
  border: 1px solid color-mix(in srgb, var(--ent-color, var(--accent)) 48%, var(--border));
  border-left: 3px solid var(--ent-color, var(--accent));
  max-width: 100%;
}
.ems-block-ico { color: var(--ent-color, var(--accent)); flex-shrink: 0; }
.ems-block-txt { display: flex; flex-direction: column; min-width: 0; line-height: 1.15; }
.ems-block-name {
  font-size: 12px; font-weight: 700; color: var(--text);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 170px;
}
.ems-block-type { font-size: 10px; color: var(--text-muted); }
.ems-block-x {
  display: inline-flex; align-items: center; justify-content: center;
  width: 18px; height: 18px; border-radius: 5px; border: none;
  background: transparent; color: var(--text-muted); cursor: pointer; flex-shrink: 0;
}
.ems-block-x:hover { background: rgba(239, 68, 68, 0.18); color: #f87171; }

.ems-input-row { display: flex; align-items: center; gap: 6px; }
.ems-input {
  flex: 1; min-width: 0; border: none; background: transparent;
  color: var(--text); font-size: 12.5px; padding: 2px 0; outline: none;
}
.ems-input::placeholder { color: var(--text-muted); opacity: 0.78; }
.ems-input-x {
  display: inline-flex; align-items: center; justify-content: center;
  border: none; background: transparent; color: var(--text-muted); cursor: pointer; padding: 2px;
}
.ems-input-x:hover { color: var(--text); }

.ems-drop {
  position: absolute;
  left: 0; right: 0; top: calc(100% + 4px);
  z-index: 40;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.5);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.ems-types {
  display: flex; flex-wrap: wrap; gap: 4px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--border);
  background: var(--surface-2);
  max-height: 74px; overflow-y: auto;
}
.ems-type-pill {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 7px; border-radius: 99px; font-size: 11px;
  border: 1px solid var(--border); background: var(--surface); color: var(--text-muted);
  cursor: pointer;
}
.ems-type-pill:hover { color: var(--text); border-color: var(--accent); }
.ems-type-pill.on { background: var(--accent); border-color: var(--accent); color: var(--accent-fg); font-weight: 700; }

.ems-list { max-height: 220px; overflow-y: auto; padding: 4px; display: flex; flex-direction: column; gap: 2px; }
.ems-empty { padding: 14px 10px; text-align: center; }

.ems-opt {
  display: flex; align-items: center; gap: 8px;
  width: 100%; padding: 6px 8px; border-radius: 7px;
  border: 1px solid transparent; background: transparent;
  color: var(--text); text-align: left; cursor: pointer;
}
.ems-opt:hover:not(:disabled) { background: var(--surface-2); }
.ems-opt.selected {
  background: color-mix(in srgb, var(--accent) 14%, var(--surface-2));
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
}
.ems-opt:disabled { opacity: 0.45; cursor: not-allowed; }
.ems-opt-ico {
  width: 24px; height: 24px; border-radius: 6px;
  background: var(--surface-2); border: 1px solid var(--border);
  display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
}
.ems-opt-body { display: flex; flex-direction: column; min-width: 0; flex: 1; line-height: 1.2; }
.ems-opt-name { font-size: 12.5px; font-weight: 600; }
.ems-opt-sub { font-size: 11px; color: var(--text-muted); }
.ems-opt-chk { color: var(--accent); flex-shrink: 0; }
</style>
