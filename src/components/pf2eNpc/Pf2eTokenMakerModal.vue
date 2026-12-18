<script setup lang="ts">
// Interactive zero-AI Token Studio modal: live preview, drag/zoom, backdrop mode, ring tint, and Restore/Erase mask brush.
import { computed, nextTick, ref, watch } from 'vue'
import { imageBlob } from '@/data/images'
import {
  DEFAULT_TOKEN_OPTIONS,
  RING_TINT_PRESETS,
  TOKEN_SIZE,
  clearSessionManualMask,
  decodeManualMaskRle,
  encodeManualMaskRle,
  exportTokenCanvasBlob,
  paintSessionMask,
  prepareTokenSession,
  renderTokenToCanvas,
  type TokenBackdropMode,
  type TokenMakerOptions,
  type TokenSession,
} from '@/data/pf2eTokenMaker'
import type { Pf2eTokenMakerSavedState } from '@/model/pf2eNpc'
import Icon from '@/components/common/Icon.vue'
import { toast } from '@/components/common/toast'

const props = defineProps<{
  open: boolean
  wid: string
  uid: string
  npcName: string
  portraitImageId: string | null
  initialFile?: File | null
  initialOptions?: Pf2eTokenMakerSavedState | null
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'apply', tokenBlob: Blob, savedState: Pf2eTokenMakerSavedState | null): void
}>()

type ToolMode = 'move' | 'restore' | 'erase'

const canvasEl = ref<HTMLCanvasElement | null>(null)
const loading = ref(false)
const applying = ref(false)
const loadError = ref<string | null>(null)

const session = ref<TokenSession | null>(null)
const opts = ref<TokenMakerOptions>({ ...DEFAULT_TOKEN_OPTIONS })
const tool = ref<ToolMode>('move')
const brushSize = ref(24)
const hasManualBrush = ref(false)
const usedCustomLocalFile = ref(false)

function hydrateSavedOptions(saved?: Pf2eTokenMakerSavedState | null): TokenMakerOptions {
  if (!saved || typeof saved !== 'object') return { ...DEFAULT_TOKEN_OPTIONS }
  const validBg = new Set<TokenBackdropMode>(['auto', 'dark', 'original', 'color'])
  return {
    backdropMode: validBg.has(saved.backdropMode) ? saved.backdropMode : DEFAULT_TOKEN_OPTIONS.backdropMode,
    backdropColor: typeof saved.backdropColor === 'string' && saved.backdropColor.trim() ? saved.backdropColor : DEFAULT_TOKEN_OPTIONS.backdropColor,
    ringTint: saved.ringTint === null || saved.ringTint === 'auto' || (typeof saved.ringTint === 'string' && saved.ringTint.startsWith('#'))
      ? saved.ringTint
      : DEFAULT_TOKEN_OPTIONS.ringTint,
    sensitivity: Number.isFinite(Number(saved.sensitivity)) ? Math.max(10, Math.min(90, Math.round(Number(saved.sensitivity)))) : DEFAULT_TOKEN_OPTIONS.sensitivity,
    popoutHorizon: Number.isFinite(Number(saved.popoutHorizon)) ? Math.max(0, Math.min(95, Math.round(Number(saved.popoutHorizon)))) : DEFAULT_TOKEN_OPTIONS.popoutHorizon,
    popoutShadow: typeof saved.popoutShadow === 'boolean' ? saved.popoutShadow : DEFAULT_TOKEN_OPTIONS.popoutShadow,
    zoom: Number.isFinite(Number(saved.zoom)) ? Math.max(0.55, Math.min(2.6, Number(saved.zoom))) : DEFAULT_TOKEN_OPTIONS.zoom,
    offsetX: Number.isFinite(Number(saved.offsetX)) ? Math.round(Number(saved.offsetX)) : DEFAULT_TOKEN_OPTIONS.offsetX,
    offsetY: Number.isFinite(Number(saved.offsetY)) ? Math.round(Number(saved.offsetY)) : DEFAULT_TOKEN_OPTIONS.offsetY,
  }
}

let rafId = 0
let dragging = false
let dragStartX = 0
let dragStartY = 0
let origOffX = 0
let origOffY = 0

function scheduleRender() {
  if (rafId) return
  rafId = requestAnimationFrame(() => {
    rafId = 0
    if (session.value && canvasEl.value) {
      renderTokenToCanvas(session.value, opts.value, canvasEl.value)
    }
  })
}

async function initFromBlob(blob: Blob, savedState: Pf2eTokenMakerSavedState | null = null, isCustomFile = false) {
  loading.value = true
  loadError.value = null
  try {
    opts.value = hydrateSavedOptions(savedState)
    hasManualBrush.value = false
    usedCustomLocalFile.value = isCustomFile
    tool.value = 'move'
    const sess = await prepareTokenSession(blob, opts.value.sensitivity)
    if (
      savedState?.manualMaskRle
      && savedState.manualMaskW === sess.workW
      && savedState.manualMaskH === sess.workH
    ) {
      const restored = decodeManualMaskRle(savedState.manualMaskRle, sess.workW * sess.workH)
      if (restored) {
        sess.manualMask.set(restored)
        hasManualBrush.value = true
      }
    }
    session.value = sess
    await nextTick()
    scheduleRender()
  } catch (e: any) {
    loadError.value = e?.message ?? String(e)
    session.value = null
  } finally {
    loading.value = false
  }
}

watch(
  () => props.open,
  async (v) => {
    if (!v) return
    if (props.initialFile) {
      await initFromBlob(props.initialFile, null, true)
      return
    }
    if (props.portraitImageId && props.wid) {
      loading.value = true
      loadError.value = null
      const blob = await imageBlob({ wid: props.wid, uid: props.uid, role: 'owner' }, props.portraitImageId).catch(() => null)
      if (blob) {
        await initFromBlob(blob, props.initialOptions ?? null, false)
      } else {
        loading.value = false
        loadError.value = 'Не удалось загрузить портрет персонажа. Выберите изображение с компьютера.'
        session.value = null
      }
    } else {
      session.value = null
      loadError.value = null
    }
  },
)

watch(opts, () => scheduleRender(), { deep: true })

async function onPickLocalFile(ev: Event) {
  const input = ev.target as HTMLInputElement
  const f = input.files?.[0]
  input.value = ''
  if (!f) return
  if (!f.type.startsWith('image/')) {
    toast.error('Выберите изображение (PNG, JPG, WebP)')
    return
  }
  await initFromBlob(f, null, true)
}

function pointerToTokenCoords(ev: PointerEvent): { x: number; y: number } {
  const el = canvasEl.value
  if (!el) return { x: 0, y: 0 }
  const rect = el.getBoundingClientRect()
  return {
    x: ((ev.clientX - rect.left) / Math.max(1, rect.width)) * TOKEN_SIZE,
    y: ((ev.clientY - rect.top) / Math.max(1, rect.height)) * TOKEN_SIZE,
  }
}

function onPointerDown(ev: PointerEvent) {
  if (!session.value || !canvasEl.value) return
  canvasEl.value.setPointerCapture(ev.pointerId)
  dragging = true
  if (tool.value === 'move') {
    dragStartX = ev.clientX
    dragStartY = ev.clientY
    origOffX = opts.value.offsetX
    origOffY = opts.value.offsetY
  } else {
    const pt = pointerToTokenCoords(ev)
    paintSessionMask(session.value, opts.value, pt.x, pt.y, brushSize.value, tool.value)
    hasManualBrush.value = true
    scheduleRender()
  }
}

function onPointerMove(ev: PointerEvent) {
  if (!dragging || !session.value || !canvasEl.value) return
  if (tool.value === 'move') {
    const rect = canvasEl.value.getBoundingClientRect()
    const scaleRatio = TOKEN_SIZE / Math.max(1, rect.width)
    opts.value.offsetX = Math.round(origOffX + (ev.clientX - dragStartX) * scaleRatio)
    opts.value.offsetY = Math.round(origOffY + (ev.clientY - dragStartY) * scaleRatio)
  } else {
    const pt = pointerToTokenCoords(ev)
    paintSessionMask(session.value, opts.value, pt.x, pt.y, brushSize.value, tool.value)
    hasManualBrush.value = true
    scheduleRender()
  }
}

function onPointerUp(ev: PointerEvent) {
  if (!dragging) return
  dragging = false
  try { canvasEl.value?.releasePointerCapture(ev.pointerId) } catch { /* ignore */ }
}

function onWheel(ev: WheelEvent) {
  if (!session.value) return
  ev.preventDefault()
  const delta = ev.deltaY < 0 ? 0.06 : -0.06
  opts.value.zoom = Math.round(Math.max(0.55, Math.min(2.6, opts.value.zoom + delta)) * 100) / 100
}

function onResetAll() {
  opts.value = { ...DEFAULT_TOKEN_OPTIONS }
  if (session.value) {
    clearSessionManualMask(session.value)
    hasManualBrush.value = false
    scheduleRender()
  }
}

function onResetBrush() {
  if (!session.value) return
  clearSessionManualMask(session.value)
  hasManualBrush.value = false
  scheduleRender()
}

async function onDownloadPng() {
  if (!canvasEl.value || !session.value) return
  try {
    renderTokenToCanvas(session.value, opts.value, canvasEl.value)
    const blob = await exportTokenCanvasBlob(canvasEl.value, 'png')
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const slug = (props.npcName || 'token').toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '-').replace(/^-+|-+$/g, '') || 'token'
    a.href = url
    a.download = `token-${slug}.png`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (e: any) {
    toast.error('Ошибка экспорта PNG: ' + (e?.message ?? e))
  }
}

async function onApply() {
  if (!canvasEl.value || !session.value) return
  applying.value = true
  try {
    renderTokenToCanvas(session.value, opts.value, canvasEl.value)
    const blob = await exportTokenCanvasBlob(canvasEl.value, 'webp')
    const rle = encodeManualMaskRle(session.value.manualMask)
    const savedState: Pf2eTokenMakerSavedState | null = usedCustomLocalFile.value
      ? null
      : {
          backdropMode: opts.value.backdropMode,
          backdropColor: opts.value.backdropColor,
          ringTint: opts.value.ringTint,
          sensitivity: opts.value.sensitivity,
          popoutHorizon: opts.value.popoutHorizon,
          popoutShadow: opts.value.popoutShadow,
          zoom: opts.value.zoom,
          offsetX: opts.value.offsetX,
          offsetY: opts.value.offsetY,
          manualMaskRle: rle,
          ...(rle ? { manualMaskW: session.value.workW, manualMaskH: session.value.workH } : {}),
        }
    emit('apply', blob, savedState)
  } catch (e: any) {
    toast.error('Не удалось сохранить токен: ' + (e?.message ?? e))
  } finally {
    applying.value = false
  }
}

const autoBgHint = computed(() => {
  if (!session.value) return ''
  return session.value.autoFrame.recommendedBackdrop === 'original' ? 'Авто → оригинал' : 'Авто → тёмный'
})

const backdropModes: Array<{ key: TokenBackdropMode; label: string }> = [
  { key: 'auto', label: 'Авто' },
  { key: 'dark', label: 'Тёмный' },
  { key: 'original', label: 'Оригинал' },
  { key: 'color', label: 'Цвет' },
]
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="tm-backdrop" @click.self="!applying && emit('close')">
      <div class="tm-modal" role="dialog" aria-label="Генератор токена Foundry VTT">
        <div class="tm-head">
          <div class="row gap-sm">
            <Icon name="circle-dot" :size="16" style="color: var(--accent)" />
            <strong>Генератор токена (без ИИ)</strong>
            <span class="badge">512×512 · 3D вылет</span>
          </div>
          <div class="row gap-xs">
            <label class="btn btn-sm" style="cursor: pointer">
              <Icon name="upload" :size="13" /> Другой арт
              <input type="file" accept="image/*" hidden @change="onPickLocalFile" />
            </label>
            <button type="button" class="btn btn-sm" :disabled="applying" @click="emit('close')">
              <Icon name="x" :size="15" />
            </button>
          </div>
        </div>

        <div class="tm-body">
          <!-- LEFT: Interactive 512x512 Preview Canvas -->
          <div class="tm-left">
            <div class="tm-stage" :class="'tool-' + tool">
              <div v-if="loading" class="tm-overlay">
                <Icon name="refresh-cw" :size="22" class="spin" />
                <span>Удаление фона и сборка токена…</span>
              </div>
              <div v-else-if="!session" class="tm-empty">
                <Icon name="image" :size="36" class="muted" />
                <p v-if="loadError" class="small" style="color: #fca5a5; margin: 0">{{ loadError }}</p>
                <p v-else class="muted small" style="margin: 0">Выберите изображение персонажа для генерации токена</p>
                <label class="btn btn-primary btn-sm" style="cursor: pointer">
                  <Icon name="upload" :size="14" /> Выбрать изображение
                  <input type="file" accept="image/*" hidden @change="onPickLocalFile" />
                </label>
              </div>
              <canvas
                v-show="session && !loading"
                ref="canvasEl"
                class="tm-canvas"
                @pointerdown="onPointerDown"
                @pointermove="onPointerMove"
                @pointerup="onPointerUp"
                @pointercancel="onPointerUp"
                @wheel="onWheel"
              />
            </div>

            <!-- Interactive tools bar -->
            <div v-if="session" class="tm-tools">
              <div class="seg">
                <button type="button" class="seg-btn" :class="{ active: tool === 'move' }" @click="tool = 'move'">
                  <Icon name="move-vertical" :size="13" /> Сдвиг / Зум
                </button>
                <button type="button" class="seg-btn" :class="{ active: tool === 'restore' }" title="Вернуть случайно убранную деталь (волосы, уши, оружие)" @click="tool = 'restore'">
                  <Icon name="brush" :size="13" /> Вернуть
                </button>
                <button type="button" class="seg-btn" :class="{ active: tool === 'erase' }" title="Стереть оставшийся кусочек фона" @click="tool = 'erase'">
                  <Icon name="remove-formatting" :size="13" /> Стереть фон
                </button>
              </div>

              <div v-if="tool !== 'move'" class="row gap-sm" style="margin-top: 6px">
                <span class="muted small">Кисть: {{ brushSize }}px</span>
                <input v-model.number="brushSize" type="range" min="6" max="56" class="grow" />
                <button v-if="hasManualBrush" type="button" class="btn btn-sm" @click="onResetBrush">Сбросить кисть</button>
              </div>
              <div v-else class="muted" style="font-size: 11px; margin-top: 5px; text-align: center">
                Перетягивайте портрет мышкой, колёсиком меняйте масштаб
              </div>
            </div>
          </div>

          <!-- RIGHT: Controls -->
          <div class="tm-controls">
            <div class="ctrl-group">
              <div class="ctrl-lbl">
                <span>Фон внутри кольца</span>
                <span v-if="opts.backdropMode === 'auto' && session" class="muted">{{ autoBgHint }}</span>
              </div>
              <div class="seg-4">
                <button
                  v-for="m in backdropModes"
                  :key="m.key"
                  type="button"
                  class="seg-btn"
                  :class="{ active: opts.backdropMode === m.key }"
                  @click="opts.backdropMode = m.key"
                >
                  {{ m.label }}
                </button>
              </div>
              <div v-if="opts.backdropMode === 'color'" class="row gap-sm" style="margin-top: 6px">
                <input v-model="opts.backdropColor" type="color" class="color-in" />
                <span class="muted small">Цвет виньетки внутри кольца</span>
              </div>
            </div>

            <div class="ctrl-group">
              <div class="ctrl-lbl"><span>Оттенок рамки</span></div>
              <div class="swatches">
                <button
                  v-for="p in RING_TINT_PRESETS"
                  :key="p.id"
                  type="button"
                  class="swatch-btn"
                  :class="{ active: opts.ringTint === p.value }"
                  :title="p.label"
                  @click="opts.ringTint = p.value"
                >
                  <span class="swatch-dot" :style="{ background: p.swatch }" />
                  <span>{{ p.label }}</span>
                </button>
                <label class="swatch-btn" title="Выбрать произвольный цвет рамки">
                  <input
                    type="color"
                    style="width: 14px; height: 14px; padding: 0; border: 0; background: transparent; cursor: pointer"
                    :value="opts.ringTint && opts.ringTint.startsWith('#') ? opts.ringTint : '#8e2d48'"
                    @input="opts.ringTint = ($event.target as HTMLInputElement).value"
                  />
                  <span>Свой</span>
                </label>
              </div>
            </div>

            <div class="ctrl-group">
              <div class="ctrl-lbl">
                <span>Масштаб портрета</span>
                <b>{{ Math.round(opts.zoom * 100) }}%</b>
              </div>
              <input v-model.number="opts.zoom" type="range" min="0.55" max="2.4" step="0.02" />
            </div>

            <div class="ctrl-group">
              <div class="ctrl-lbl">
                <span>Чувствительность удаления фона</span>
                <b>{{ opts.sensitivity }}</b>
              </div>
              <input v-model.number="opts.sensitivity" type="range" min="10" max="90" step="1" :disabled="session?.seg.alreadyCutout" />
              <div class="muted" style="font-size: 11px">
                {{ session?.seg.alreadyCutout ? 'Исходник уже с прозрачным фоном' : 'Меньше — бережёт тёмные края; больше — чище убирает фон' }}
              </div>
            </div>

            <div class="ctrl-group">
              <div class="ctrl-lbl">
                <span>Вылет законченных деталей за рамку</span>
                <b>{{ opts.popoutHorizon }}%</b>
              </div>
              <input v-model.number="opts.popoutHorizon" type="range" min="0" max="95" step="1" />
              <div class="muted" style="font-size: 11px">
                Верх (голова, волосы, уши) выходит поверх кольца; обрезанный низ всегда прячется внутри
              </div>
            </div>

            <label class="check small">
              <input v-model="opts.popoutShadow" type="checkbox" />
              <span>Мягкая 3D-тень от выходящих деталей на рамке</span>
            </label>

            <div style="margin-top: auto; padding-top: 6px">
              <button type="button" class="btn btn-sm" style="width: 100%" :disabled="!session" @click="onResetAll">
                <Icon name="rotate-ccw" :size="13" /> Сбросить настройки и позицию
              </button>
            </div>
          </div>
        </div>

        <div class="tm-foot">
          <button type="button" class="btn btn-sm" :disabled="!session || applying" @click="onDownloadPng">
            <Icon name="download" :size="14" /> Скачать PNG
          </button>
          <div class="grow" />
          <button type="button" class="btn btn-sm" :disabled="applying" @click="emit('close')">Отмена</button>
          <button type="button" class="btn btn-primary" :disabled="!session || applying" @click="onApply">
            <Icon :name="applying ? 'refresh-cw' : 'check'" :size="15" :class="{ spin: applying }" />
            {{ applying ? 'Сохранение токена…' : 'Применить токен' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.tm-backdrop {
  position: fixed; inset: 0; z-index: 940;
  background: rgba(8, 10, 14, 0.78);
  display: flex; align-items: center; justify-content: center; padding: 16px;
}
.tm-modal {
  width: min(820px, 100%);
  max-height: 92vh;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65);
  display: flex; flex-direction: column; overflow: hidden;
}
.tm-modal :deep(.gap-xs) { gap: 6px; }
.tm-head {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding: 10px 14px; border-bottom: 1px solid var(--border); background: var(--surface-2);
}
.tm-body {
  display: grid;
  grid-template-columns: 380px minmax(0, 1fr);
  gap: 16px;
  padding: 14px 16px;
  overflow-y: auto;
}
.tm-left { display: flex; flex-direction: column; gap: 8px; }
.tm-stage {
  position: relative;
  width: 380px; height: 380px;
  border-radius: 12px;
  border: 1px solid var(--border);
  overflow: hidden;
  display: flex; align-items: center; justify-content: center;
  background-color: #1c1a20;
  background-image:
    linear-gradient(45deg, #27242d 25%, transparent 25%),
    linear-gradient(-45deg, #27242d 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, #27242d 75%),
    linear-gradient(-45deg, transparent 75%, #27242d 75%);
  background-size: 20px 20px;
  background-position: 0 0, 0 10px, 10px -10px, -10px 0;
}
.tm-stage.tool-move .tm-canvas { cursor: grab; }
.tm-stage.tool-move .tm-canvas:active { cursor: grabbing; }
.tm-stage.tool-restore .tm-canvas,
.tm-stage.tool-erase .tm-canvas { cursor: crosshair; }
.tm-canvas { width: 100%; height: 100%; display: block; touch-action: none; }
.tm-overlay, .tm-empty {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 10px; text-align: center; padding: 20px;
}

.tm-controls { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.ctrl-group { display: flex; flex-direction: column; gap: 5px; }
.ctrl-lbl { display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: var(--text-muted); }
.ctrl-lbl b { color: var(--text); }
.ctrl-group input[type='range'] { width: 100%; accent-color: var(--accent); cursor: pointer; }

.seg { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--surface-2); }
.seg-4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--surface-2); }
.seg-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  padding: 5px 6px; border: none; background: transparent; color: var(--text-muted);
  font-size: 12px; cursor: pointer; white-space: nowrap;
}
.seg-btn.active { background: var(--accent); color: var(--accent-fg); font-weight: 700; }

.swatches { display: flex; flex-wrap: wrap; gap: 5px; }
.swatch-btn {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 4px 8px; border-radius: 7px; font-size: 11.5px;
  border: 1px solid var(--border); background: var(--surface-2); color: var(--text);
  cursor: pointer;
}
.swatch-btn.active { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 18%, var(--surface-2)); font-weight: 700; }
.swatch-dot { width: 12px; height: 12px; border-radius: 50%; border: 1px solid rgba(255, 255, 255, 0.25); flex-shrink: 0; }
.color-in { width: 32px; height: 28px; padding: 2px; border-radius: 6px; border: 1px solid var(--border); background: var(--surface-2); cursor: pointer; }

.tm-foot {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  padding: 10px 14px; border-top: 1px solid var(--border); background: var(--surface-2);
}
.spin { animation: tmSpin 0.9s linear infinite; }
@keyframes tmSpin { to { transform: rotate(360deg); } }

@media (max-width: 780px) {
  .tm-body { grid-template-columns: 1fr; }
  .tm-stage { width: 100%; height: auto; aspect-ratio: 1 / 1; }
}
</style>
