<script setup lang="ts">
// Reusable genre/tag picker with clickable presets and custom tag input (used for world & game catalog metadata).
import { computed, ref } from 'vue'
import { GENRE_PRESETS, normalizeCatalogTags } from '@/data/catalog'
import Icon from './Icon.vue'

const props = withDefaults(defineProps<{
  modelValue: string[]
  presets?: readonly string[]
  max?: number
  placeholder?: string
}>(), {
  presets: () => GENRE_PRESETS,
  max: 8,
  placeholder: 'Добавить свой тег…',
})
const emit = defineEmits<{ 'update:modelValue': [value: string[]] }>()

const draft = ref('')
const selectedSet = computed(() => new Set(props.modelValue.map((x) => x.toLowerCase())))

function toggle(tag: string) {
  const key = tag.toLowerCase()
  if (selectedSet.value.has(key)) {
    emit('update:modelValue', props.modelValue.filter((x) => x.toLowerCase() !== key))
  } else if (props.modelValue.length < props.max) {
    emit('update:modelValue', normalizeCatalogTags([...props.modelValue, tag], props.max))
  }
}

function addDraft() {
  const val = draft.value.trim()
  if (!val) return
  emit('update:modelValue', normalizeCatalogTags([...props.modelValue, val], props.max))
  draft.value = ''
}

const customSelected = computed(() => {
  const presetSet = new Set(props.presets.map((p) => p.toLowerCase()))
  return props.modelValue.filter((x) => !presetSet.has(x.toLowerCase()))
})
</script>

<template>
  <div class="ctp">
    <div class="ctp-chips">
      <button
        v-for="tag in presets"
        :key="tag"
        type="button"
        class="ctp-chip"
        :class="{ on: selectedSet.has(tag.toLowerCase()) }"
        :disabled="!selectedSet.has(tag.toLowerCase()) && modelValue.length >= max"
        @click="toggle(tag)"
      >
        <Icon v-if="selectedSet.has(tag.toLowerCase())" name="check" :size="12" />
        {{ tag }}
      </button>
      <button
        v-for="tag in customSelected"
        :key="'c:' + tag"
        type="button"
        class="ctp-chip on"
        @click="toggle(tag)"
      >
        {{ tag }} <Icon name="x" :size="12" />
      </button>
    </div>
    <div class="row gap-sm" style="margin-top: 6px">
      <input
        v-model="draft"
        class="input input-sm grow"
        :placeholder="modelValue.length >= max ? `Выбрано максимум (${max})` : placeholder"
        :disabled="modelValue.length >= max"
        maxlength="36"
        @keydown.enter.prevent="addDraft"
      />
      <button type="button" class="btn btn-sm" :disabled="!draft.trim() || modelValue.length >= max" @click="addDraft">
        <Icon name="plus" :size="14" /> Добавить
      </button>
    </div>
  </div>
</template>

<style scoped>
.ctp-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.ctp-chip {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 4px 10px; border-radius: 999px; font-size: 12.5px; cursor: pointer;
  border: 1px solid var(--border); background: var(--surface-2); color: var(--text-muted);
  transition: border-color .12s, background .12s, color .12s;
}
.ctp-chip:hover:not(:disabled) { border-color: var(--accent); color: var(--text); }
.ctp-chip.on {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
  background: var(--accent-soft); color: var(--text); font-weight: 500;
}
.ctp-chip.on > .icon { color: var(--accent); }
.ctp-chip:disabled { opacity: .45; cursor: not-allowed; }
.input-sm { padding: 6px 10px; font-size: 13.5px; }
</style>
