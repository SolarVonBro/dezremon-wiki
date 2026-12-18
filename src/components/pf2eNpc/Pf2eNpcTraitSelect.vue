<script setup lang="ts">
import { computed, ref } from 'vue'
import type { RuEnOption } from '@/data/pf2eNpcCatalog'
import Icon from '@/components/common/Icon.vue'

const props = withDefaults(
  defineProps<{
    modelValue: string[]
    options: RuEnOption[]
    placeholder?: string
    allowCustom?: boolean
  }>(),
  { placeholder: 'Добавить признак…', allowCustom: true },
)

const emit = defineEmits<{ (e: 'update:modelValue', v: string[]): void }>()

const q = ref('')
const open = ref(false)

const labelMap = computed(() => {
  const m = new Map<string, RuEnOption>()
  for (const o of props.options) m.set(o.slug, o)
  return m
})

const suggestions = computed(() => {
  const selected = new Set(props.modelValue)
  const s = q.value.trim().toLowerCase()
  return props.options
    .filter((o) => !selected.has(o.slug) && (!s || o.ru.toLowerCase().includes(s) || o.en.toLowerCase().includes(s) || o.slug.includes(s)))
    .slice(0, 24)
})

function add(slug: string) {
  const clean = slug.trim().toLowerCase()
  if (!clean || props.modelValue.includes(clean)) return
  emit('update:modelValue', [...props.modelValue, clean])
  q.value = ''
}

function remove(slug: string) {
  emit('update:modelValue', props.modelValue.filter((x) => x !== slug))
}

function onEnter() {
  if (suggestions.value.length) {
    add(suggestions.value[0].slug)
  } else if (props.allowCustom && q.value.trim()) {
    add(q.value.trim().toLowerCase().replace(/\s+/g, '-'))
  }
}

function closeSoon() {
  window.setTimeout(() => { open.value = false }, 160)
}
</script>

<template>
  <div class="ts-box">
    <div class="ts-chips">
      <span v-for="slug in modelValue" :key="slug" class="ts-chip">
        <span>{{ labelMap.get(slug)?.ru ?? slug }}</span>
        <button type="button" class="ts-x" title="Удалить" @click="remove(slug)"><Icon name="x" :size="11" /></button>
      </span>
      <input
        v-model="q"
        class="ts-input"
        :placeholder="placeholder"
        @focus="open = true"
        @blur="closeSoon"
        @keydown.enter.prevent="onEnter"
      />
    </div>
    <div v-if="open && (suggestions.length || (allowCustom && q.trim()))" class="ts-drop">
      <button
        v-for="opt in suggestions"
        :key="opt.slug"
        type="button"
        class="ts-opt"
        @mousedown.prevent="add(opt.slug)"
      >
        <span>{{ opt.ru }}</span>
        <span v-if="opt.en !== opt.ru" class="muted small">{{ opt.en }}</span>
      </button>
      <button
        v-if="allowCustom && q.trim() && !suggestions.some((o) => o.slug === q.trim().toLowerCase())"
        type="button"
        class="ts-opt ts-custom"
        @mousedown.prevent="add(q.trim().toLowerCase().replace(/\s+/g, '-'))"
      >
        <Icon name="plus" :size="13" /> Добавить свой: «{{ q.trim() }}»
      </button>
    </div>
  </div>
</template>

<style scoped>
.ts-box { position: relative; }
.ts-chips {
  display: flex; flex-wrap: wrap; align-items: center; gap: 5px;
  min-height: 36px; padding: 4px 8px; border-radius: 8px;
  border: 1px solid var(--border); background: var(--surface-2);
}
.ts-chip {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 7px; border-radius: 5px; font-size: 12px; font-weight: 600;
  background: color-mix(in srgb, var(--accent) 18%, var(--surface));
  border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border));
}
.ts-x {
  display: inline-flex; padding: 0; border: none; background: transparent;
  color: var(--text-muted); cursor: pointer;
}
.ts-x:hover { color: var(--danger); }
.ts-input {
  flex: 1 1 120px; min-width: 90px; border: none; outline: none;
  background: transparent; color: var(--text); font-size: 13px; padding: 3px 2px;
}
.ts-drop {
  position: absolute; left: 0; right: 0; top: calc(100% + 4px); z-index: 60;
  max-height: 220px; overflow-y: auto;
  background: var(--surface); border: 1px solid var(--border);
  border-radius: 9px; box-shadow: 0 12px 30px rgba(0, 0, 0, 0.4);
  padding: 4px;
}
.ts-opt {
  width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 6px 8px; border: none; border-radius: 6px;
  background: transparent; color: var(--text); font-size: 13px; text-align: left; cursor: pointer;
}
.ts-opt:hover { background: var(--surface-2); }
.ts-custom { color: var(--accent); justify-content: flex-start; }
</style>
