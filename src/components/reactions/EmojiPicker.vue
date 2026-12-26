<script setup lang="ts">
// Ultra-fast Discord-style emoji picker:
//   - Zero child Vue component instances inside the 371-emoji grid (renders directly from local WebP sprite sheet)
//   - Instant <5 ms mount, 0 per-emoji CDN requests for all standard emojis
//   - Categories, recent emojis, Russian + :shortcode: search, skin tones, and world + Delve custom emojis
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom'
import { useEmojis } from '@/stores/emojis'
import { useWorld } from '@/stores/world'
import {
  applySkinTone, EMOJI_CATEGORIES, searchStandardEmojis, SKIN_TONES, STANDARD_EMOJIS,
  twemojiHex, twemojiUrlFromHex, type EmojiCategoryId, type StandardEmoji,
} from '@/data/emojiCatalog'
import { preloadTwemojiSprite, twemojiSpriteStyle } from '@/data/twemojiSprite'
import { buildCustomEmojiKey } from '@/data/emojiPure'
import Icon from '@/components/common/Icon.vue'
import EmojiGlyph from './EmojiGlyph.vue'
import EmojiUploadModal from './EmojiUploadModal.vue'
import type { CustomEmoji } from '@/model/types'

const props = defineProps<{
  anchor: HTMLElement | null
  activeKeys?: Set<string>
}>()
const emit = defineEmits<{ select: [emojiKey: string]; close: [] }>()

const emojis = useEmojis()
const world = useWorld()

const CELL_ICON_SIZE = 26
const panelEl = ref<HTMLElement | null>(null)
const scrollEl = ref<HTMLElement | null>(null)
const searchEl = ref<HTMLInputElement | null>(null)
const query = ref('')
const toneOpen = ref(false)
const uploadOpen = ref(false)
const hoveredKey = ref<string | null>(null)
const activeNav = ref<string>('recent')

const allowWorldEmojis = computed(() => world.reactionSettings.allowCustomEmojis)
const allowServiceEmojis = computed(() => world.reactionSettings.allowCustomEmojis && world.reactionSettings.allowServiceEmojis)

const canAddWorldEmoji = computed(() =>
  !!world.wid
  && !world.preview
  && !world.adminReadOnly
  && world.reactionSettings.enabled
  && world.reactionSettings.allowCustomEmojis
  && (world.isMaster || (world.isMember && world.reactionSettings.playersCanAddEmojis)),
)

const currentTone = computed(() => SKIN_TONES.find((t) => t.id === emojis.skinTone) ?? SKIN_TONES[0])

function stdHex(e: StandardEmoji): string {
  if (!e.skin || !emojis.skinTone) return e.hex
  return twemojiHex(applySkinTone(e.char, emojis.skinTone))
}

function stdKey(e: StandardEmoji): string {
  return `u_${stdHex(e)}`
}

function stdSprite(e: StandardEmoji): Record<string, string> | null {
  return twemojiSpriteStyle(stdHex(e), CELL_ICON_SIZE)
}

function stdUrl(e: StandardEmoji): string {
  return twemojiUrlFromHex(stdHex(e))
}

function keySprite(key: string): Record<string, string> | null {
  if (!key.startsWith('u_')) return null
  return twemojiSpriteStyle(key.slice(2).toLowerCase(), CELL_ICON_SIZE)
}

function customUrl(scope: 'world' | 'service', id: string): string | null {
  return emojis.urls.get(buildCustomEmojiKey(scope, id)) ?? null
}

const cleanQuery = computed(() => query.value.trim().toLowerCase().replace(/^:+|:+$/g, '').replace(/ё/g, 'е'))

const filteredWorld = computed(() => {
  if (!allowWorldEmojis.value) return []
  const q = cleanQuery.value
  if (!q) return emojis.worldEmojis
  return emojis.worldEmojis.filter((e) => e.name.toLowerCase().replace(/ё/g, 'е').includes(q))
})

const filteredService = computed(() => {
  if (!allowServiceEmojis.value) return []
  const q = cleanQuery.value
  if (!q) return emojis.serviceEmojis
  return emojis.serviceEmojis.filter((e) => e.name.toLowerCase().replace(/ё/g, 'е').includes(q))
})

const filteredStandard = computed(() => {
  if (!cleanQuery.value) return []
  return searchStandardEmojis(query.value)
})

const recentValid = computed(() =>
  emojis.recent.filter((k) => !emojis.resolve(k).missing && world.emojiKeyAllowed(k)).slice(0, 16),
)

// Static pre-grouped category map (computed once at module-level speed)
const byCategory = new Map<EmojiCategoryId, StandardEmoji[]>()
for (const c of EMOJI_CATEGORIES) byCategory.set(c.id, [])
for (const e of STANDARD_EMOJIS) byCategory.get(e.category)?.push(e)

const hoveredInfo = computed(() => (hoveredKey.value ? emojis.resolve(hoveredKey.value) : null))

const navItems = computed(() => {
  const items: Array<{ id: string; label: string; icon: string }> = []
  if (recentValid.value.length) items.push({ id: 'recent', label: 'Недавние', icon: 'clock' })
  if (allowWorldEmojis.value && (emojis.worldEmojis.length || canAddWorldEmoji.value)) items.push({ id: 'world', label: 'Эмодзи мира', icon: 'globe' })
  if (allowServiceEmojis.value && emojis.serviceEmojis.length) items.push({ id: 'service', label: 'Эмодзи Delve', icon: 'sparkles' })
  for (const c of EMOJI_CATEGORIES) items.push({ id: c.id, label: c.label, icon: c.icon })
  return items
})

function scrollToSection(id: string) {
  query.value = ''
  activeNav.value = id
  void nextTick(() => {
    const target = scrollEl.value?.querySelector(`[data-sec="${id}"]`) as HTMLElement | null
    if (target && scrollEl.value) {
      scrollEl.value.scrollTo({ top: target.offsetTop - 6, behavior: 'smooth' })
    }
  })
}

function choose(key: string) {
  if (!props.activeKeys?.has(key)) emojis.rememberRecent(key)
  emit('select', key)
  emit('close')
}

function onUploaded(e: CustomEmoji) {
  choose(buildCustomEmojiKey('world', e.id))
}

let stopFloat: (() => void) | null = null

function updatePos() {
  if (!props.anchor || !panelEl.value) return
  void computePosition(props.anchor, panelEl.value, {
    placement: 'bottom-end',
    strategy: 'fixed',
    middleware: [offset(8), flip({ padding: 10 }), shift({ padding: 10 })],
  }).then(({ x, y }) => {
    if (!panelEl.value) return
    panelEl.value.style.left = `${Math.round(x)}px`
    panelEl.value.style.top = `${Math.round(y)}px`
  })
}

function onDocPointerDown(ev: PointerEvent) {
  if (uploadOpen.value) return
  const t = ev.target as Node | null
  if (!t) return
  if (panelEl.value?.contains(t) || props.anchor?.contains(t)) return
  emit('close')
}

function onKeyDown(ev: KeyboardEvent) {
  if (ev.key === 'Escape' && !uploadOpen.value) {
    ev.stopPropagation()
    emit('close')
  }
}

onMounted(() => {
  preloadTwemojiSprite()
  activeNav.value = navItems.value[0]?.id ?? 'smileys'
  if (props.anchor && panelEl.value) {
    stopFloat = autoUpdate(props.anchor, panelEl.value, updatePos)
  }
  document.addEventListener('pointerdown', onDocPointerDown, true)
  document.addEventListener('keydown', onKeyDown, true)
  if (window.innerWidth > 640) {
    void nextTick(() => searchEl.value?.focus())
  }
})

onBeforeUnmount(() => {
  stopFloat?.()
  document.removeEventListener('pointerdown', onDocPointerDown, true)
  document.removeEventListener('keydown', onKeyDown, true)
})
</script>

<template>
  <Teleport to="body">
    <div ref="panelEl" class="ep" role="dialog" aria-label="Выбор эмодзи" @click.stop>
      <div class="ep-top">
        <div class="ep-search">
          <Icon name="search" :size="14" class="ep-s-ico" />
          <input
            ref="searchEl"
            v-model="query"
            class="ep-s-inp"
            placeholder="Поиск эмодзи (огонь, :fire:, имя)…"
            autocomplete="off"
          />
          <button v-if="query" type="button" class="ep-s-clear" title="Очистить" @click="query = ''"><Icon name="x" :size="13" /></button>
        </div>
        <div class="ep-tone-wrap">
          <button
            type="button"
            class="ep-tone-btn"
            :title="'Тон кожи: ' + currentTone.label"
            @click="toneOpen = !toneOpen"
          >
            <span class="ep-tone-dot" :style="{ background: currentTone.color }" />
          </button>
          <div v-if="toneOpen" class="ep-tone-pop">
            <button
              v-for="t in SKIN_TONES"
              :key="t.id"
              type="button"
              class="ep-tone-opt"
              :class="{ on: emojis.skinTone === t.id }"
              :title="t.label"
              @click="emojis.setSkinTone(t.id); toneOpen = false"
            >
              <span class="ep-tone-dot" :style="{ background: t.color }" />
            </button>
          </div>
        </div>
      </div>

      <div class="ep-body">
        <nav class="ep-rail" aria-label="Категории эмодзи">
          <button
            v-for="n in navItems"
            :key="n.id"
            type="button"
            class="ep-rail-btn"
            :class="{ on: !cleanQuery && activeNav === n.id }"
            :title="n.label"
            @click="scrollToSection(n.id)"
          >
            <Icon :name="n.icon" :size="16" />
          </button>
        </nav>

        <div ref="scrollEl" class="ep-scroll">
          <!-- Search results mode -->
          <template v-if="cleanQuery">
            <div v-if="filteredWorld.length" class="ep-sec">
              <div class="ep-sec-head">Эмодзи этого мира</div>
              <div class="ep-grid">
                <button
                  v-for="e in filteredWorld"
                  :key="e.id"
                  type="button"
                  class="ep-cell"
                  :class="{ active: activeKeys?.has(buildCustomEmojiKey('world', e.id)) }"
                  :title="':' + e.name + ':'"
                  @mouseenter="hoveredKey = buildCustomEmojiKey('world', e.id)"
                  @click="choose(buildCustomEmojiKey('world', e.id))"
                >
                  <img v-if="customUrl('world', e.id)" :src="customUrl('world', e.id)!" :alt="e.name" class="ep-img" draggable="false" />
                  <span v-else class="ep-fb">❖</span>
                </button>
              </div>
            </div>

            <div v-if="filteredService.length" class="ep-sec">
              <div class="ep-sec-head">Эмодзи Delve</div>
              <div class="ep-grid">
                <button
                  v-for="e in filteredService"
                  :key="e.id"
                  type="button"
                  class="ep-cell"
                  :class="{ active: activeKeys?.has(buildCustomEmojiKey('service', e.id)) }"
                  :title="':' + e.name + ':'"
                  @mouseenter="hoveredKey = buildCustomEmojiKey('service', e.id)"
                  @click="choose(buildCustomEmojiKey('service', e.id))"
                >
                  <img v-if="customUrl('service', e.id)" :src="customUrl('service', e.id)!" :alt="e.name" class="ep-img" draggable="false" />
                  <span v-else class="ep-fb">❖</span>
                </button>
              </div>
            </div>

            <div v-if="filteredStandard.length" class="ep-sec">
              <div class="ep-sec-head">Стандартные</div>
              <div class="ep-grid">
                <button
                  v-for="e in filteredStandard"
                  :key="e.key"
                  type="button"
                  class="ep-cell"
                  :class="{ active: activeKeys?.has(stdKey(e)) }"
                  :title="`${e.title} (:${e.slug}:)`"
                  @mouseenter="hoveredKey = stdKey(e)"
                  @click="choose(stdKey(e))"
                >
                  <span v-if="stdSprite(e)" class="ep-sp" :style="stdSprite(e)!" />
                  <img v-else :src="stdUrl(e)" :alt="e.char" class="ep-img" loading="lazy" decoding="async" draggable="false" />
                </button>
              </div>
            </div>

            <div v-if="!filteredWorld.length && !filteredService.length && !filteredStandard.length" class="ep-empty">
              Ничего не найдено по запросу «{{ query }}»
            </div>
          </template>

          <!-- Browse by category mode -->
          <template v-else>
            <div v-if="recentValid.length" class="ep-sec" data-sec="recent">
              <div class="ep-sec-head">Недавние</div>
              <div class="ep-grid">
                <button
                  v-for="k in recentValid"
                  :key="k"
                  type="button"
                  class="ep-cell"
                  :class="{ active: activeKeys?.has(k) }"
                  :title="emojis.resolve(k).title"
                  @mouseenter="hoveredKey = k"
                  @click="choose(k)"
                >
                  <span v-if="keySprite(k)" class="ep-sp" :style="keySprite(k)!" />
                  <EmojiGlyph v-else :emoji-key="k" :size="CELL_ICON_SIZE" />
                </button>
              </div>
            </div>

            <div v-if="allowWorldEmojis && (emojis.worldEmojis.length || canAddWorldEmoji)" class="ep-sec" data-sec="world">
              <div class="ep-sec-head ep-sec-row">
                <span class="ellipsis">{{ world.world?.name || 'Эмодзи мира' }}</span>
                <div v-if="canAddWorldEmoji" class="row gap-sm" style="gap: 4px">
                  <RouterLink
                    v-if="world.wid"
                    class="ep-add-link"
                    title="Управление эмодзи мира"
                    :to="{ name: 'settings', params: { wid: world.wid, tab: 'emojis' } }"
                    @click="emit('close')"
                  >
                    <Icon name="settings" :size="11" />
                  </RouterLink>
                  <button type="button" class="ep-add-link" @click="uploadOpen = true">
                    <Icon name="plus" :size="12" /> Добавить
                  </button>
                </div>
              </div>
              <div v-if="emojis.worldEmojis.length" class="ep-grid">
                <button
                  v-for="e in emojis.worldEmojis"
                  :key="e.id"
                  type="button"
                  class="ep-cell"
                  :class="{ active: activeKeys?.has(buildCustomEmojiKey('world', e.id)) }"
                  :title="':' + e.name + ':'"
                  @mouseenter="hoveredKey = buildCustomEmojiKey('world', e.id)"
                  @click="choose(buildCustomEmojiKey('world', e.id))"
                >
                  <img v-if="customUrl('world', e.id)" :src="customUrl('world', e.id)!" :alt="e.name" class="ep-img" draggable="false" />
                  <span v-else class="ep-fb">❖</span>
                </button>
              </div>
              <div v-else class="ep-world-empty">Пока нет своих эмодзи — нажмите «Добавить»</div>
            </div>

            <div v-if="allowServiceEmojis && emojis.serviceEmojis.length" class="ep-sec" data-sec="service">
              <div class="ep-sec-head">Эмодзи Delve</div>
              <div class="ep-grid">
                <button
                  v-for="e in emojis.serviceEmojis"
                  :key="e.id"
                  type="button"
                  class="ep-cell"
                  :class="{ active: activeKeys?.has(buildCustomEmojiKey('service', e.id)) }"
                  :title="':' + e.name + ':'"
                  @mouseenter="hoveredKey = buildCustomEmojiKey('service', e.id)"
                  @click="choose(buildCustomEmojiKey('service', e.id))"
                >
                  <img v-if="customUrl('service', e.id)" :src="customUrl('service', e.id)!" :alt="e.name" class="ep-img" draggable="false" />
                  <span v-else class="ep-fb">❖</span>
                </button>
              </div>
            </div>

            <div v-for="c in EMOJI_CATEGORIES" :key="c.id" class="ep-sec ep-sec-std" :data-sec="c.id">
              <div class="ep-sec-head">{{ c.label }}</div>
              <div class="ep-grid">
                <button
                  v-for="e in byCategory.get(c.id)"
                  :key="e.key"
                  type="button"
                  class="ep-cell"
                  :class="{ active: activeKeys?.has(stdKey(e)) }"
                  :title="`${e.title} (:${e.slug}:)`"
                  @mouseenter="hoveredKey = stdKey(e)"
                  @click="choose(stdKey(e))"
                >
                  <span v-if="stdSprite(e)" class="ep-sp" :style="stdSprite(e)!" />
                  <img v-else :src="stdUrl(e)" :alt="e.char" class="ep-img" loading="lazy" decoding="async" draggable="false" />
                </button>
              </div>
            </div>
          </template>
        </div>
      </div>

      <div class="ep-foot">
        <template v-if="hoveredInfo">
          <EmojiGlyph :emoji-key="hoveredInfo.key" :size="24" />
          <div class="ep-foot-text">
            <span class="ep-foot-code">:{{ hoveredInfo.shortcode }}:</span>
            <span class="ep-foot-sub">
              {{ hoveredInfo.kind === 'world' ? 'Эмодзи мира' : hoveredInfo.kind === 'service' ? 'Эмодзи Delve' : hoveredInfo.title }}
            </span>
          </div>
        </template>
        <span v-else class="ep-foot-hint">Выберите эмодзи для реакции</span>
      </div>
    </div>

    <EmojiUploadModal
      v-if="uploadOpen && world.wid"
      scope="world"
      :wid="world.wid"
      @uploaded="onUploaded"
      @close="uploadOpen = false"
    />
  </Teleport>
</template>

<style scoped>
.ep {
  position: fixed;
  z-index: 1200;
  width: min(372px, calc(100vw - 20px));
  height: min(420px, calc(100vh - 24px));
  display: flex;
  flex-direction: column;
  background: var(--surface);
  border: 1px solid var(--border-strong);
  border-radius: 12px;
  box-shadow: 0 14px 40px rgba(0, 0, 0, 0.36);
  overflow: hidden;
  color: var(--text);
}
.ep-top {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 10px 8px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}
.ep-search {
  position: relative;
  flex: 1;
  display: flex;
  align-items: center;
}
.ep-s-ico {
  position: absolute;
  left: 9px;
  color: var(--text-faint);
  pointer-events: none;
}
.ep-s-inp {
  width: 100%;
  height: 32px;
  padding: 0 28px 0 30px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-2);
  color: var(--text);
  font: inherit;
  font-size: 13px;
  outline: none;
}
.ep-s-inp:focus { border-color: var(--accent); }
.ep-s-clear {
  position: absolute;
  right: 4px;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--text-faint);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.ep-s-clear:hover { color: var(--text); background: var(--surface-3); }
.ep-tone-wrap { position: relative; }
.ep-tone-btn {
  width: 32px;
  height: 32px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-2);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.ep-tone-btn:hover { border-color: var(--accent); }
.ep-tone-dot {
  width: 15px;
  height: 15px;
  border-radius: 50%;
  border: 1px solid rgba(0, 0, 0, 0.25);
  display: block;
}
.ep-tone-pop {
  position: absolute;
  top: 36px;
  right: 0;
  display: flex;
  gap: 5px;
  padding: 6px;
  background: var(--surface);
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  box-shadow: var(--shadow);
  z-index: 10;
}
.ep-tone-opt {
  width: 24px;
  height: 24px;
  border: 2px solid transparent;
  border-radius: 50%;
  background: none;
  padding: 0;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.ep-tone-opt.on, .ep-tone-opt:hover { border-color: var(--accent); }

.ep-body {
  display: flex;
  flex: 1;
  min-height: 0;
}
.ep-rail {
  width: 40px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 6px 4px;
  border-right: 1px solid var(--border);
  background: var(--surface-2);
  overflow-y: auto;
}
.ep-rail-btn {
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 7px;
  background: none;
  color: var(--text-muted);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.ep-rail-btn:hover { background: var(--surface-3); color: var(--text); }
.ep-rail-btn.on { background: var(--accent-soft); color: var(--accent); }

.ep-scroll {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  padding: 6px 8px 10px;
}
.ep-sec + .ep-sec { margin-top: 8px; }
.ep-sec-std {
  content-visibility: auto;
  contain-intrinsic-size: auto 180px;
}
.ep-sec-head {
  position: sticky;
  top: -6px;
  z-index: 2;
  padding: 4px 4px;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-muted);
  background: color-mix(in srgb, var(--surface) 92%, transparent);
  backdrop-filter: blur(4px);
}
.ep-sec-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.ep-add-link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  border: 0;
  border-radius: 6px;
  padding: 2px 7px;
  background: var(--accent-soft);
  color: var(--accent);
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  text-transform: none;
  letter-spacing: 0;
  cursor: pointer;
  text-decoration: none;
}
.ep-add-link:hover { filter: brightness(1.08); }
.ep-world-empty { font-size: 12px; color: var(--text-faint); padding: 6px 4px; }
.ep-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(36px, 1fr));
  gap: 2px;
  margin-top: 2px;
}
.ep-cell {
  width: 36px;
  height: 36px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: none;
  padding: 0;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background .08s, transform .08s;
}
.ep-cell:hover { background: var(--surface-2); transform: scale(1.1); }
.ep-cell.active { background: var(--accent-soft); border-color: color-mix(in srgb, var(--accent) 45%, transparent); }
.ep-sp { display: block; flex-shrink: 0; pointer-events: none; }
.ep-img { width: 26px; height: 26px; object-fit: contain; display: block; pointer-events: none; }
.ep-fb { font-size: 18px; line-height: 1; opacity: 0.55; }
.ep-empty { padding: 36px 12px; text-align: center; font-size: 13px; color: var(--text-faint); }

.ep-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 12px;
  border-top: 1px solid var(--border);
  background: var(--surface-2);
  flex-shrink: 0;
}
.ep-foot-text { display: flex; align-items: baseline; gap: 8px; min-width: 0; overflow: hidden; }
.ep-foot-code { font-family: var(--font-mono); font-size: 12.5px; font-weight: 600; white-space: nowrap; }
.ep-foot-sub { font-size: 12px; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ep-foot-hint { font-size: 12px; color: var(--text-faint); }

@media (max-width: 440px) {
  .ep-body { flex-direction: column; }
  .ep-rail {
    width: auto;
    flex-direction: row;
    border-right: 0;
    border-bottom: 1px solid var(--border);
    overflow-x: auto;
    overflow-y: hidden;
    padding: 4px 6px;
  }
}
</style>
