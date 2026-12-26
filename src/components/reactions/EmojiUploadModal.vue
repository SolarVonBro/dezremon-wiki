<script setup lang="ts">
// Discord-style custom emoji upload modal with interactive square crop, zoom (50%-500%), drag pan,
// mouse-wheel zoom, Fit/Fill/Center/Rotate 90°/Flip H, and live reaction pill + picker previews.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useEmojis } from '@/stores/emojis'
import { useSession } from '@/stores/session'
import { useWorld } from '@/stores/world'
import { inspectEmojiSource, processEmojiFile, type ProcessedEmoji } from '@/data/emojis'
import {
  clampEmojiPan, clampEmojiZoom, computeEmojiDrawRect, coverZoomFor, DEFAULT_EMOJI_CROP,
  EMOJI_ZOOM_MAX, EMOJI_ZOOM_MIN, nextRotation, type EmojiCropTransform,
} from '@/data/emojiCrop'
import { normalizeEmojiName, SERVICE_EMOJI_LIMIT, validateEmojiName, WORLD_EMOJI_LIMIT } from '@/data/emojiPure'
import { formatBytes } from '@/data/usage'
import Icon from '@/components/common/Icon.vue'
import Modal from '@/components/common/Modal.vue'
import { toast } from '@/components/common/toast'
import type { CustomEmoji } from '@/model/types'

const props = defineProps<{
  scope: 'world' | 'service'
  wid?: string
}>()
const emit = defineEmits<{ close: []; uploaded: [emoji: CustomEmoji] }>()

const emojis = useEmojis()
const session = useSession()
const world = useWorld()

const STAGE_SIZE = 220

const fileInput = ref<HTMLInputElement | null>(null)
const dragOver = ref(false)
const file = ref<File | null>(null)
const sourceInfo = ref<{ animated: boolean; isSvg: boolean; mime: string; width: number; height: number; size: number } | null>(null)
const sourceUrl = ref<string | null>(null)
const processed = ref<ProcessedEmoji | null>(null)
const processedUrl = ref<string | null>(null)
const previewErr = ref('')
const name = ref('')
const busy = ref(false)
const processing = ref(false)

const crop = ref<EmojiCropTransform>({ ...DEFAULT_EMOJI_CROP })
const dragging = ref(false)
let dragStart = { x: 0, y: 0, panX: 0, panY: 0 }
let renderTimer: ReturnType<typeof setTimeout> | null = null
let renderSeq = 0

const existingNames = computed(() => {
  const list = props.scope === 'world' ? emojis.worldEmojis : emojis.serviceEmojis
  return new Set(list.map((e) => e.name.toLowerCase()))
})
const currentCount = computed(() => (props.scope === 'world' ? emojis.worldEmojis.length : emojis.serviceEmojis.length))
const limit = computed(() => (props.scope === 'world' ? WORLD_EMOJI_LIMIT : SERVICE_EMOJI_LIMIT))

const nameCheck = computed(() => {
  const v = validateEmojiName(name.value)
  if (!v.ok) return v
  if (existingNames.value.has(v.name)) {
    return { ok: false as const, error: `Эмодзи :${v.name}: уже существует — выберите другое имя.` }
  }
  return v
})

const canCrop = computed(() => !!sourceInfo.value && !sourceInfo.value.animated)
const canSave = computed(() => !!file.value && !!sourceInfo.value && !previewErr.value && nameCheck.value.ok && !busy.value && !processing.value && currentCount.value < limit.value)

function clearUrls() {
  if (sourceUrl.value) { URL.revokeObjectURL(sourceUrl.value); sourceUrl.value = null }
  if (processedUrl.value) { URL.revokeObjectURL(processedUrl.value); processedUrl.value = null }
}
onBeforeUnmount(() => {
  if (renderTimer) clearTimeout(renderTimer)
  clearUrls()
})

/** CSS transform for crisp 60fps interactive preview inside any square box of `boxSize` px. */
function imgBoxStyle(boxSize: number): Record<string, string> {
  const info = sourceInfo.value
  if (!info) return {}
  const { drawW, drawH, cx, cy } = computeEmojiDrawRect(info.width, info.height, boxSize, crop.value)
  const parts = [
    `translate(${(cx - drawW / 2).toFixed(2)}px, ${(cy - drawH / 2).toFixed(2)}px)`,
  ]
  const inner: string[] = []
  if (crop.value.rotate) inner.push(`rotate(${crop.value.rotate}deg)`)
  if (crop.value.flipX) inner.push('scaleX(-1)')
  return {
    width: `${drawW.toFixed(2)}px`,
    height: `${drawH.toFixed(2)}px`,
    transform: [...parts, ...inner].join(' '),
  }
}

const stageImgStyle = computed(() => imgBoxStyle(STAGE_SIZE))
const prev48Style = computed(() => imgBoxStyle(44))
const prev32Style = computed(() => imgBoxStyle(28))
const prev18Style = computed(() => imgBoxStyle(18))

function scheduleProcess() {
  if (!file.value || !sourceInfo.value) return
  if (renderTimer) clearTimeout(renderTimer)
  const f = file.value
  const snapCrop = canCrop.value ? { ...crop.value } : null
  const seq = ++renderSeq
  renderTimer = setTimeout(async () => {
    try {
      const res = await processEmojiFile(f, snapCrop)
      if (seq !== renderSeq) return
      processed.value = res
      if (processedUrl.value) URL.revokeObjectURL(processedUrl.value)
      processedUrl.value = URL.createObjectURL(res.blob)
    } catch (e: any) {
      if (seq === renderSeq) previewErr.value = e?.message ?? String(e)
    }
  }, 160)
}

watch(crop, () => {
  if (canCrop.value) scheduleProcess()
}, { deep: true })

async function pickFile(f: File | null | undefined) {
  if (!f) return
  file.value = f
  sourceInfo.value = null
  processed.value = null
  previewErr.value = ''
  crop.value = { ...DEFAULT_EMOJI_CROP }
  clearUrls()
  if (!name.value.trim()) {
    const base = f.name.replace(/\.[^.]+$/, '')
    const guessed = normalizeEmojiName(base)
    if (guessed) name.value = guessed
  }
  processing.value = true
  try {
    const info = await inspectEmojiSource(f)
    sourceInfo.value = info
    sourceUrl.value = URL.createObjectURL(info.previewBlob)
    const res = await processEmojiFile(f, info.animated ? null : crop.value)
    processed.value = res
    processedUrl.value = URL.createObjectURL(res.blob)
  } catch (e: any) {
    previewErr.value = e?.message ?? String(e)
  } finally {
    processing.value = false
  }
}

function onInput(ev: Event) {
  const input = ev.target as HTMLInputElement
  void pickFile(input.files?.[0])
  input.value = ''
}

function onDrop(ev: DragEvent) {
  dragOver.value = false
  void pickFile(ev.dataTransfer?.files?.[0])
}

// ---------- Interactive pan & zoom ----------
function setZoom(next: number) {
  const info = sourceInfo.value
  const z = clampEmojiZoom(next)
  const clamped = info
    ? clampEmojiPan(crop.value.panX, crop.value.panY, info.width, info.height, { zoom: z, rotate: crop.value.rotate })
    : { panX: crop.value.panX, panY: crop.value.panY }
  crop.value = { ...crop.value, zoom: z, panX: clamped.panX, panY: clamped.panY }
}

function onStagePointerDown(ev: PointerEvent) {
  if (!canCrop.value) return
  ;(ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId)
  dragging.value = true
  dragStart = { x: ev.clientX, y: ev.clientY, panX: crop.value.panX, panY: crop.value.panY }
}

function onStagePointerMove(ev: PointerEvent) {
  if (!dragging.value || !sourceInfo.value) return
  const dx = (ev.clientX - dragStart.x) / STAGE_SIZE
  const dy = (ev.clientY - dragStart.y) / STAGE_SIZE
  const clamped = clampEmojiPan(dragStart.panX + dx, dragStart.panY + dy, sourceInfo.value.width, sourceInfo.value.height, crop.value)
  crop.value = { ...crop.value, panX: clamped.panX, panY: clamped.panY }
}

function onStagePointerUp(ev: PointerEvent) {
  if (!dragging.value) return
  dragging.value = false
  try { (ev.currentTarget as HTMLElement).releasePointerCapture(ev.pointerId) } catch { /* ignore */ }
}

function onStageWheel(ev: WheelEvent) {
  if (!canCrop.value) return
  const factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12
  setZoom(crop.value.zoom * factor)
}

function fitSquare() {
  crop.value = { ...crop.value, zoom: 1, panX: 0, panY: 0 }
}

function fillSquare() {
  const info = sourceInfo.value
  if (!info) return
  crop.value = { ...crop.value, zoom: coverZoomFor(info.width, info.height, crop.value.rotate), panX: 0, panY: 0 }
}

function centerPan() {
  crop.value = { ...crop.value, panX: 0, panY: 0 }
}

function rotate90() {
  crop.value = { ...crop.value, rotate: nextRotation(crop.value.rotate) }
}

function flipHorizontal() {
  crop.value = { ...crop.value, flipX: !crop.value.flipX }
}

function resetAll() {
  crop.value = { ...DEFAULT_EMOJI_CROP }
}

async function save() {
  if (!canSave.value || !file.value || !session.user) return
  busy.value = true
  try {
    const userName = props.scope === 'world'
      ? (world.member?.displayName || session.displayName())
      : session.displayName()
    const created = await emojis.addEmoji({
      scope: props.scope,
      wid: props.wid,
      name: name.value,
      file: file.value,
      crop: canCrop.value ? crop.value : null,
      uid: session.user.uid,
      userName,
    })
    toast.success(`Эмодзи :${created.name}: добавлен`)
    emit('uploaded', created)
    emit('close')
  } catch (e: any) {
    toast.error(e?.message ?? 'Не удалось добавить эмодзи')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Modal :title="scope === 'world' ? 'Добавить эмодзи мира' : 'Добавить общий эмодзи Delve'" width="560px" @close="emit('close')">
    <div class="stack">
      <input ref="fileInput" type="file" accept="image/png,image/webp,image/jpeg,image/gif,image/svg+xml" hidden @change="onInput" />

      <!-- Empty state: drag-and-drop file picker -->
      <div
        v-if="!sourceUrl"
        class="drop-zone"
        :class="{ over: dragOver }"
        @click="fileInput?.click()"
        @dragover.prevent="dragOver = true"
        @dragleave="dragOver = false"
        @drop.prevent="onDrop"
      >
        <template v-if="processing">
          <Icon name="refresh-cw" class="spin" :size="24" />
          <span class="muted small">Обработка изображения…</span>
        </template>
        <template v-else>
          <Icon name="upload" :size="28" class="muted" />
          <div class="dz-title">Выберите или перетащите картинку</div>
          <div class="faint small">PNG, WebP, JPG, SVG (с кадрированием и масштабом в 128×128 WebP) или анимированный GIF / WebP до 256 КБ</div>
        </template>
      </div>

      <!-- Interactive crop/zoom studio (static) or animation preview (animated) -->
      <div
        v-else
        class="studio"
        :class="{ over: dragOver }"
        @dragover.prevent="dragOver = true"
        @dragleave="dragOver = false"
        @drop.prevent="onDrop"
      >
        <div class="studio-left">
          <div
            class="stage checker"
            :class="{ grabbable: canCrop, grabbing: dragging }"
            :style="{ width: STAGE_SIZE + 'px', height: STAGE_SIZE + 'px' }"
            @pointerdown="onStagePointerDown"
            @pointermove="onStagePointerMove"
            @pointerup="onStagePointerUp"
            @pointercancel="onStagePointerUp"
            @wheel.prevent="onStageWheel"
          >
            <img
              v-if="canCrop"
              :src="sourceUrl"
              alt=""
              class="stage-img"
              :style="stageImgStyle"
              draggable="false"
            />
            <img v-else :src="sourceUrl" alt="" class="stage-anim-img" draggable="false" />
            <div v-if="canCrop" class="stage-guide" aria-hidden="true" />
          </div>
          <div class="faint small" style="text-align: center">
            <template v-if="canCrop">Перетащите картинку · колёсико — масштаб</template>
            <template v-else>Анимация сохраняется целиком без обрезки</template>
          </div>
        </div>

        <div class="studio-right stack-sm">
          <div class="prev-label">Как будет выглядеть</div>
          <div class="prev-previews">
            <div class="prev-tile checker" title="Крупно (48px)">
              <div class="prev-clip" style="width: 44px; height: 44px">
                <img v-if="canCrop" :src="sourceUrl" alt="" class="stage-img" :style="prev48Style" draggable="false" />
                <img v-else :src="sourceUrl" alt="" class="stage-anim-img" draggable="false" />
              </div>
            </div>
            <div class="prev-tile dark" title="В панели (тёмная тема)">
              <div class="prev-clip" style="width: 28px; height: 28px">
                <img v-if="canCrop" :src="sourceUrl" alt="" class="stage-img" :style="prev32Style" draggable="false" />
                <img v-else :src="sourceUrl" alt="" class="stage-anim-img" draggable="false" />
              </div>
            </div>
            <div class="prev-tile light" title="В панели (светлая тема)">
              <div class="prev-clip" style="width: 28px; height: 28px">
                <img v-if="canCrop" :src="sourceUrl" alt="" class="stage-img" :style="prev32Style" draggable="false" />
                <img v-else :src="sourceUrl" alt="" class="stage-anim-img" draggable="false" />
              </div>
            </div>
          </div>

          <div class="prev-pills">
            <span class="demo-pill dark">
              <span class="prev-clip" style="width: 18px; height: 18px">
                <img v-if="canCrop" :src="sourceUrl" alt="" class="stage-img" :style="prev18Style" draggable="false" />
                <img v-else :src="sourceUrl" alt="" class="stage-anim-img" draggable="false" />
              </span>
              <span>3</span>
            </span>
            <span class="demo-pill light">
              <span class="prev-clip" style="width: 18px; height: 18px">
                <img v-if="canCrop" :src="sourceUrl" alt="" class="stage-img" :style="prev18Style" draggable="false" />
                <img v-else :src="sourceUrl" alt="" class="stage-anim-img" draggable="false" />
              </span>
              <span>3</span>
            </span>
          </div>

          <div v-if="processed" class="row gap-sm wrap">
            <span class="badge">{{ formatBytes(processed.size) }}</span>
            <span class="badge">{{ processed.mime.replace('image/', '').replace('+xml', '').toUpperCase() }}</span>
            <span v-if="processed.animated" class="badge badge-anim">Аним.</span>
          </div>

          <template v-if="canCrop">
            <div class="zoom-row">
              <button type="button" class="icon-btn" title="Отдалить" @click="setZoom(crop.zoom / 1.15)"><Icon name="zoom-out" :size="14" /></button>
              <input
                type="range"
                class="zoom-slider"
                :min="EMOJI_ZOOM_MIN"
                :max="EMOJI_ZOOM_MAX"
                step="0.05"
                :value="crop.zoom"
                @input="setZoom(Number(($event.target as HTMLInputElement).value))"
              />
              <button type="button" class="icon-btn" title="Приблизить" @click="setZoom(crop.zoom * 1.15)"><Icon name="zoom-in" :size="14" /></button>
              <span class="zoom-val">{{ Math.round(crop.zoom * 100) }}%</span>
            </div>

            <div class="tool-btns">
              <button type="button" class="btn btn-sm btn-ghost" title="Поместить целиком" @click="fitSquare">Вместить</button>
              <button type="button" class="btn btn-sm btn-ghost" title="Заполнить квадрат без полей" @click="fillSquare">Заполнить</button>
              <button type="button" class="btn btn-sm btn-ghost" title="По центру" @click="centerPan">Центр</button>
              <button type="button" class="icon-btn" title="Повернуть на 90°" @click="rotate90"><Icon name="rotate-cw" :size="14" /></button>
              <button type="button" class="btn btn-sm btn-ghost" :class="{ on: crop.flipX }" title="Отразить по горизонтали" @click="flipHorizontal">⇄</button>
              <button type="button" class="icon-btn" title="Сбросить кадрирование" @click="resetAll"><Icon name="rotate-ccw" :size="14" /></button>
            </div>
          </template>

          <button type="button" class="btn btn-sm" style="align-self: flex-start" @click="fileInput?.click()">
            <Icon name="upload" :size="13" /> Выбрать другой файл
          </button>
        </div>
      </div>

      <div v-if="previewErr" class="err-box">
        <Icon name="triangle-alert" :size="15" />
        <span>{{ previewErr }}</span>
      </div>

      <label class="field">
        <span>Короткое имя (shortcode)</span>
        <div class="sc-wrap">
          <span class="sc-colon">:</span>
          <input
            v-model="name"
            class="input sc-input"
            maxlength="32"
            placeholder="например: дракон или catjam"
            @keydown.enter.prevent="save"
          />
          <span class="sc-colon">:</span>
        </div>
        <span v-if="name.trim() && !nameCheck.ok" class="small" style="color: var(--danger)">{{ nameCheck.error }}</span>
        <span v-else class="faint small">Буквы (русские или латиница), цифры, _ и -. Занято {{ currentCount }} из {{ limit }}.</span>
      </label>
    </div>

    <template #footer>
      <button type="button" class="btn" @click="emit('close')">Отмена</button>
      <button type="button" class="btn btn-primary" :disabled="!canSave" @click="save">
        <Icon :name="busy ? 'refresh-cw' : 'plus'" :class="{ spin: busy }" :size="15" />
        {{ busy ? 'Загрузка…' : 'Добавить эмодзи' }}
      </button>
    </template>
  </Modal>
</template>

<style scoped>
.drop-zone {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 28px 16px;
  border: 2px dashed var(--border-strong);
  border-radius: 12px;
  background: var(--surface-2);
  text-align: center;
  cursor: pointer;
  transition: border-color .14s, background .14s;
}
.drop-zone:hover, .drop-zone.over {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.dz-title { font-weight: 600; font-size: 14px; }

.studio {
  display: flex;
  gap: 16px;
  align-items: flex-start;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface-2);
}
.studio.over { border-color: var(--accent); }
.studio-left {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.studio-right {
  flex: 1;
  min-width: 0;
  gap: 10px;
}

.stage {
  position: relative;
  border-radius: 12px;
  overflow: hidden;
  border: 2px solid var(--border-strong);
  user-select: none;
  touch-action: none;
}
.stage.grabbable { cursor: grab; }
.stage.grabbing { cursor: grabbing; border-color: var(--accent); }
.stage-img {
  position: absolute;
  top: 0;
  left: 0;
  transform-origin: center center;
  pointer-events: none;
  max-width: none;
}
.stage-anim-img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
  pointer-events: none;
}
.stage-guide {
  position: absolute;
  inset: 8px;
  border: 1px dashed rgba(255, 255, 255, 0.35);
  border-radius: 8px;
  pointer-events: none;
}

.checker {
  background-color: #7a7a7a;
  background-image: linear-gradient(45deg, #5c5c5c 25%, transparent 25%), linear-gradient(-45deg, #5c5c5c 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, #5c5c5c 75%), linear-gradient(-45deg, transparent 75%, #5c5c5c 75%);
  background-size: 14px 14px;
  background-position: 0 0, 0 7px, 7px -7px, -7px 0;
}

.prev-label { font-size: 11.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted); }
.prev-previews { display: flex; gap: 8px; align-items: center; }
.prev-tile {
  padding: 5px;
  border-radius: 9px;
  border: 1px solid var(--border);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.prev-tile.dark { background: #1e1f22; }
.prev-tile.light { background: #f4f5f7; }
.prev-clip { position: relative; overflow: hidden; flex-shrink: 0; border-radius: 4px; }

.prev-pills { display: flex; gap: 8px; align-items: center; }
.demo-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 8px 0 6px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
}
.demo-pill.dark { background: #2b2d31; border: 1px solid #4e5058; color: #dbdee1; }
.demo-pill.light { background: #eef0f4; border: 1px solid #d0d5dd; color: #2b2d31; }

.zoom-row {
  display: flex;
  align-items: center;
  gap: 4px;
}
.zoom-row .icon-btn { width: 26px; height: 26px; }
.zoom-slider { flex: 1; accent-color: var(--accent); cursor: pointer; min-width: 0; }
.zoom-val { font-family: var(--font-mono); font-size: 11.5px; color: var(--text-muted); width: 38px; text-align: right; }

.tool-btns {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: center;
}
.tool-btns .btn-sm { padding: 3px 7px; font-size: 12px; }
.tool-btns .btn-sm.on { background: var(--accent-soft); color: var(--accent); }
.tool-btns .icon-btn { width: 26px; height: 26px; }

.badge-anim { background: color-mix(in srgb, var(--accent) 22%, transparent); color: var(--text); }
.err-box {
  display: flex; align-items: flex-start; gap: 8px; padding: 9px 12px; border-radius: 8px;
  background: color-mix(in srgb, var(--danger) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--danger) 40%, transparent);
  color: var(--danger); font-size: 13px;
}
.sc-wrap { display: flex; align-items: center; gap: 4px; }
.sc-colon { font-family: var(--font-mono); font-size: 15px; font-weight: 700; color: var(--text-faint); }
.sc-input { font-family: var(--font-mono); }

@media (max-width: 540px) {
  .studio { flex-direction: column; align-items: stretch; }
  .studio-left { align-self: center; }
}
</style>
