<script setup lang="ts">
// Standalone release history page (#/changelog, optional ?v=1.9.2 highlight).
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { APP_VERSION, RELEASE_KIND_LABEL, RELEASES, type ReleaseKind } from '@/data/changelog'
import Icon from '@/components/common/Icon.vue'

const route = useRoute()
const router = useRouter()

const q = ref('')
const kindFilter = ref<'all' | ReleaseKind>('all')
const highlighted = computed(() => String(route.query.v ?? '').trim().replace(/^v/i, ''))
const detail = ref<'short' | 'long'>(highlighted.value ? 'long' : 'short')
const listEl = ref<HTMLElement | null>(null)

const filtered = computed(() => {
  const s = q.value.trim().toLowerCase()
  return RELEASES.filter((r) => {
    if (kindFilter.value !== 'all' && r.kind !== kindFilter.value) return false
    if (!s) return true
    return (
      r.version.toLowerCase().includes(s)
      || r.title.toLowerCase().includes(s)
      || r.short.some((line) => line.toLowerCase().includes(s))
      || r.long.some((line) => line.toLowerCase().includes(s))
    )
  })
})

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

async function scrollToVersion(ver: string) {
  if (!ver) return
  detail.value = 'long'
  kindFilter.value = 'all'
  q.value = ''
  await nextTick()
  const target = listEl.value?.querySelector<HTMLElement>(`[data-ver="${CSS.escape(ver)}"]`)
  target?.scrollIntoView({ block: 'center', behavior: 'smooth' })
}

function selectVersion(ver: string) {
  void router.replace({ name: 'changelog', query: { v: ver } })
}

onMounted(() => {
  document.title = 'История изменений — Delve'
  if (highlighted.value) void scrollToVersion(highlighted.value)
})

watch(highlighted, (v) => {
  if (v) void scrollToVersion(v)
})
</script>

<template>
  <div class="cl-page">
    <header class="cl-hero">
      <div class="cl-hero-inner">
        <RouterLink class="cl-back small muted" :to="{ name: 'home' }">
          <Icon name="arrow-left" :size="14" /> На главную
        </RouterLink>
        <div class="cl-head-row">
          <div class="grow">
            <h1>История изменений</h1>
            <p class="muted cl-sub">Обновления и развитие платформы Delve.</p>
          </div>
          <div class="cl-stats">
            <span class="ver-pill"><Icon name="tag" :size="13" /> Текущая: <b>v{{ APP_VERSION }}</b></span>
            <span class="faint small">Релизов: {{ RELEASES.length }}</span>
          </div>
        </div>

        <div class="cl-toolbar">
          <div class="cl-search">
            <Icon name="search" :size="15" class="faint" />
            <input v-model="q" class="input input-sm" placeholder="Поиск по версиям…" />
          </div>
          <div class="row gap-sm wrap">
            <button type="button" class="chip" :class="{ on: kindFilter === 'all' }" @click="kindFilter = 'all'">Все</button>
            <button type="button" class="chip" :class="{ on: kindFilter === 'major' }" @click="kindFilter = 'major'">Крупные</button>
            <button type="button" class="chip" :class="{ on: kindFilter === 'minor' }" @click="kindFilter = 'minor'">Новое</button>
            <button type="button" class="chip" :class="{ on: kindFilter === 'patch' }" @click="kindFilter = 'patch'">Исправления</button>
          </div>
          <span class="grow" />
          <div class="seg">
            <button type="button" class="seg-btn" :class="{ on: detail === 'short' }" @click="detail = 'short'">Кратко</button>
            <button type="button" class="seg-btn" :class="{ on: detail === 'long' }" @click="detail = 'long'">Подробно</button>
          </div>
        </div>
      </div>
    </header>

    <main ref="listEl" class="cl-main">
      <div v-if="!filtered.length" class="empty">
        <Icon name="history" :size="28" />
        <p style="margin: 6px 0 0">По запросу ничего не найдено.</p>
      </div>

      <div v-else class="cl-timeline">
        <article
          v-for="(r, idx) in filtered"
          :key="r.version"
          :data-ver="r.version"
          class="cl-entry"
          :class="{ current: r.version === APP_VERSION, hi: highlighted === r.version }"
          :style="{ '--i': Math.min(idx, 12) }"
        >
          <div class="cl-rail" aria-hidden="true">
            <span class="cl-dot" />
          </div>
          <div class="cl-card">
            <header class="cl-meta">
              <button type="button" class="cl-ver" :title="'Ссылка на v' + r.version" @click="selectVersion(r.version)">v{{ r.version }}</button>
              <span class="badge" :class="kindClass(r.kind)">{{ RELEASE_KIND_LABEL[r.kind] }}</span>
              <span v-if="r.version === APP_VERSION" class="badge badge-latest">актуальная</span>
              <span class="grow" />
              <time class="faint small nowrap">{{ formatIsoDate(r.date) }}</time>
            </header>
            <h2 class="cl-title">{{ r.title }}</h2>
            <ul class="cl-notes">
              <li v-for="(line, i) in (detail === 'long' ? r.long : r.short)" :key="i">{{ line }}</li>
            </ul>
          </div>
        </article>
      </div>
    </main>
  </div>
</template>

<style scoped>
.cl-page { min-height: calc(100vh - var(--topbar-h)); padding-bottom: 84px; }

.cl-hero {
  border-bottom: 1px solid var(--border);
  background: linear-gradient(180deg, color-mix(in srgb, var(--surface) 60%, transparent), transparent);
}
.cl-hero-inner {
  max-width: 1100px; margin: 0 auto; padding: 28px clamp(20px, 4vw, 48px) 24px;
  display: flex; flex-direction: column; gap: 14px;
}
.cl-back { display: inline-flex; align-items: center; gap: 6px; width: fit-content; text-decoration: none; }
.cl-back:hover { color: var(--text); }
.cl-head-row { display: flex; align-items: flex-end; gap: 18px; flex-wrap: wrap; }
.cl-head-row h1 { margin: 0; font-size: clamp(30px, 4vw, 44px); letter-spacing: .01em; }
.cl-sub { margin: 4px 0 0; font-size: 15px; }
.cl-stats { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }

.ver-pill {
  display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 999px;
  background: var(--accent-soft); border: 1px solid color-mix(in srgb, var(--accent) 35%, var(--border));
  color: var(--text); font-size: 13px;
}
.ver-pill .icon { color: var(--accent); }

.cl-toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding-top: 6px; }
.cl-search { position: relative; display: flex; align-items: center; min-width: 220px; max-width: 280px; flex: 1 1 220px; }
.cl-search .icon { position: absolute; left: 10px; pointer-events: none; }
.cl-search input { padding-left: 32px; }

.seg { display: inline-flex; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--surface-2); }
.seg-btn { border: 0; background: transparent; padding: 5px 13px; font-size: 13px; cursor: pointer; color: var(--text-muted); font-weight: 500; transition: background .14s, color .14s; }
.seg-btn.on { background: var(--accent); color: var(--accent-fg); }

.cl-main { max-width: 1100px; margin: 0 auto; padding: 32px clamp(20px, 4vw, 48px) 0; }
.cl-timeline { position: relative; display: flex; flex-direction: column; gap: 18px; }
.cl-timeline::before {
  content: ''; position: absolute; left: 11px; top: 14px; bottom: 14px; width: 1px;
  background: linear-gradient(180deg, var(--accent), var(--border) 18%, var(--border) 92%, transparent);
}

.cl-entry {
  display: grid; grid-template-columns: 24px minmax(0, 1fr); gap: 18px; align-items: start;
  animation: cl-in .45s cubic-bezier(.22, 1, .36, 1) both;
  animation-delay: calc(var(--i, 0) * 35ms);
}
@keyframes cl-in {
  from { opacity: 0; transform: translateY(10px); }
  to { opacity: 1; transform: translateY(0); }
}

.cl-rail { display: flex; justify-content: center; padding-top: 20px; position: relative; z-index: 1; }
.cl-dot {
  width: 11px; height: 11px; border-radius: 50%;
  background: var(--surface-3); border: 2px solid var(--border-strong);
  transition: transform .2s, border-color .2s, background .2s;
}
.cl-entry.current .cl-dot,
.cl-entry.hi .cl-dot {
  background: var(--accent); border-color: var(--accent);
  box-shadow: 0 0 0 5px var(--accent-soft);
}

.cl-card {
  padding: 18px 22px; border-radius: var(--radius);
  background: var(--surface); border: 1px solid var(--border);
  transition: border-color .16s, box-shadow .16s;
}
.cl-entry.current .cl-card { border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); }
.cl-entry.hi .cl-card { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-soft); }

.cl-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
.cl-ver {
  border: 0; background: transparent; padding: 0; cursor: pointer;
  font-family: var(--font-mono); font-weight: 700; font-size: 15px; color: var(--accent);
}
.cl-ver:hover { text-decoration: underline; }
.badge-major { background: color-mix(in srgb, var(--accent) 20%, transparent); color: var(--accent); }
.badge-latest { background: color-mix(in srgb, var(--info) 18%, transparent); color: var(--info); }

.cl-title { margin: 0 0 10px; font-size: 21px; line-height: 1.25; }
.cl-notes { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 6px; font-size: 14.5px; color: var(--text-muted); }
.cl-notes li { line-height: 1.55; }

@media (max-width: 640px) {
  .cl-timeline::before { display: none; }
  .cl-entry { grid-template-columns: 1fr; gap: 0; }
  .cl-rail { display: none; }
  .cl-card { padding: 15px 16px; }
}
@media (prefers-reduced-motion: reduce) {
  .cl-entry { animation: none; }
}
</style>
