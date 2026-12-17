<script setup lang="ts">
// Project release history modal (SemVer changelog with Short / Detailed toggle).
import { nextTick, onMounted, ref } from 'vue'
import { APP_VERSION, RELEASE_KIND_LABEL, RELEASES, type ReleaseKind } from '@/data/changelog'
import Icon from './Icon.vue'
import Modal from './Modal.vue'

const props = withDefaults(defineProps<{
  /** Optional version to highlight and scroll to (e.g. when clicked from a news post). */
  highlightVersion?: string
}>(), { highlightVersion: '' })

const emit = defineEmits<{ close: [] }>()
const detail = ref<'short' | 'long'>(props.highlightVersion ? 'long' : 'short')
const listEl = ref<HTMLElement | null>(null)

const cleanHighlight = props.highlightVersion.trim().replace(/^v/i, '')

function kindClass(k: ReleaseKind): string {
  if (k === 'major') return 'badge-major'
  if (k === 'minor') return 'badge-public'
  return ''
}

function formatIsoDate(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!m) return iso
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
}

onMounted(async () => {
  if (!cleanHighlight) return
  await nextTick()
  const target = listEl.value?.querySelector<HTMLElement>(`[data-ver="${CSS.escape(cleanHighlight)}"]`)
  target?.scrollIntoView({ block: 'center', behavior: 'smooth' })
})
</script>

<template>
  <Modal title="История версий" width="700px" @close="emit('close')">
    <div class="stack">
      <div class="row gap wrap cl-top">
        <div class="row gap-sm">
          <span class="ver-pill"><Icon name="tag" :size="13" /> Текущая: <b>v{{ APP_VERSION }}</b></span>
          <span class="faint small">Релизов: {{ RELEASES.length }}</span>
        </div>
        <span class="grow" />
        <div class="seg">
          <button type="button" class="seg-btn" :class="{ on: detail === 'short' }" @click="detail = 'short'">Кратко</button>
          <button type="button" class="seg-btn" :class="{ on: detail === 'long' }" @click="detail = 'long'">Подробно</button>
        </div>
      </div>

      <div ref="listEl" class="cl-list">
        <article
          v-for="(r, idx) in RELEASES"
          :key="r.version"
          :data-ver="r.version"
          class="cl-item"
          :class="{ current: idx === 0, hi: cleanHighlight === r.version }"
        >
          <header class="cl-head">
            <span class="cl-ver">v{{ r.version }}</span>
            <span class="badge" :class="kindClass(r.kind)">{{ RELEASE_KIND_LABEL[r.kind] }}</span>
            <span v-if="idx === 0" class="badge badge-latest">актуальная</span>
            <span class="grow" />
            <span class="faint small nowrap">{{ formatIsoDate(r.date) }}</span>
          </header>
          <h4 class="cl-title">{{ r.title }}</h4>
          <ul class="cl-notes">
            <li v-for="(line, i) in (detail === 'long' ? r.long : r.short)" :key="i">{{ line }}</li>
          </ul>
        </article>
      </div>
    </div>
    <template #footer>
      <button type="button" class="btn btn-primary" @click="emit('close')">Закрыть</button>
    </template>
  </Modal>
</template>

<style scoped>
.cl-top { padding-bottom: 4px; }
.ver-pill {
  display: inline-flex; align-items: center; gap: 5px; padding: 3px 10px; border-radius: 999px;
  background: var(--accent-soft); color: var(--text); font-size: 13px;
}
.ver-pill .icon { color: var(--accent); }
.seg { display: inline-flex; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--surface-2); }
.seg-btn { border: 0; background: transparent; padding: 4px 12px; font-size: 13px; cursor: pointer; color: var(--text-muted); font-weight: 500; }
.seg-btn.on { background: var(--accent); color: var(--accent-fg); }

.cl-list { display: flex; flex-direction: column; gap: 12px; }
.cl-item {
  border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; background: var(--surface-2);
}
.cl-item.current { border-color: color-mix(in srgb, var(--accent) 55%, var(--border)); }
.cl-item.hi { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-soft); }
.cl-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 6px; }
.cl-ver { font-family: var(--font-mono); font-weight: 700; font-size: 14px; color: var(--accent); }
.badge-major { background: color-mix(in srgb, var(--accent) 22%, transparent); color: var(--accent); }
.badge-latest { background: color-mix(in srgb, var(--info) 18%, transparent); color: var(--info); }
.cl-title { margin: 0 0 6px; font-size: 18px; }
.cl-notes { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; font-size: 14px; color: var(--text-muted); }
.cl-notes li { line-height: 1.45; }
</style>
