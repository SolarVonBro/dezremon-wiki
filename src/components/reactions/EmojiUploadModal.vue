<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useEmojis } from '@/stores/emojis'
import { useSession } from '@/stores/session'
import { useWorld } from '@/stores/world'
import { processEmojiFile, type ProcessedEmoji } from '@/data/emojis'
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

const fileInput = ref<HTMLInputElement | null>(null)
const dragOver = ref(false)
const file = ref<File | null>(null)
const preview = ref<ProcessedEmoji | null>(null)
const previewUrl = ref<string | null>(null)
const previewErr = ref('')
const name = ref('')
const busy = ref(false)
const processing = ref(false)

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

const canSave = computed(() => !!file.value && !!preview.value && !previewErr.value && nameCheck.value.ok && !busy.value && !processing.value && currentCount.value < limit.value)

function clearPreviewUrl() {
  if (previewUrl.value) { URL.revokeObjectURL(previewUrl.value); previewUrl.value = null }
}
onBeforeUnmount(clearPreviewUrl)

async function pickFile(f: File | null | undefined) {
  if (!f) return
  file.value = f
  preview.value = null
  previewErr.value = ''
  clearPreviewUrl()
  if (!name.value.trim()) {
    const base = f.name.replace(/\.[^.]+$/, '')
    const guessed = normalizeEmojiName(base)
    if (guessed) name.value = guessed
  }
  processing.value = true
  try {
    const res = await processEmojiFile(f)
    preview.value = res
    previewUrl.value = URL.createObjectURL(res.blob)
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
  <Modal :title="scope === 'world' ? 'Добавить эмодзи мира' : 'Добавить общий эмодзи Delve'" width="460px" @close="emit('close')">
    <div class="stack">
      <div
        class="drop-zone"
        :class="{ over: dragOver, has: !!previewUrl }"
        @click="fileInput?.click()"
        @dragover.prevent="dragOver = true"
        @dragleave="dragOver = false"
        @drop.prevent="onDrop"
      >
        <input ref="fileInput" type="file" accept="image/png,image/webp,image/jpeg,image/gif,image/svg+xml" hidden @change="onInput" />
        <template v-if="processing">
          <Icon name="refresh-cw" class="spin" :size="24" />
          <span class="muted small">Обработка изображения…</span>
        </template>
        <template v-else-if="previewUrl && preview">
          <div class="prev-row">
            <div class="prev-box checker"><img :src="previewUrl" alt="" /></div>
            <div class="prev-box dark"><img :src="previewUrl" alt="" /></div>
            <div class="prev-box light"><img :src="previewUrl" alt="" /></div>
          </div>
          <div class="row gap-sm wrap" style="justify-content: center">
            <span class="badge">{{ formatBytes(preview.size) }}</span>
            <span class="badge">{{ preview.mime.replace('image/', '').replace('+xml', '').toUpperCase() }}</span>
            <span v-if="preview.animated" class="badge badge-anim">Анимированный</span>
            <span v-if="preview.width && preview.height" class="faint small">{{ preview.width }}×{{ preview.height }}</span>
          </div>
          <span class="faint small">Нажмите или перетащите другой файл, чтобы заменить</span>
        </template>
        <template v-else>
          <Icon name="upload" :size="26" class="muted" />
          <div class="dz-title">Выберите или перетащите картинку</div>
          <div class="faint small">PNG, WebP, JPG, SVG (сжимается в 128×128 с прозрачностью) или анимированный GIF / WebP до 256 КБ</div>
        </template>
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
  padding: 22px 16px;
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
.prev-row { display: flex; gap: 10px; align-items: center; justify-content: center; }
.prev-box {
  width: 64px; height: 64px; border-radius: 10px; padding: 8px;
  display: flex; align-items: center; justify-content: center;
  border: 1px solid var(--border);
}
.prev-box img { width: 100%; height: 100%; object-fit: contain; }
.prev-box.checker {
  background-color: #888;
  background-image: linear-gradient(45deg, #666 25%, transparent 25%), linear-gradient(-45deg, #666 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, #666 75%), linear-gradient(-45deg, transparent 75%, #666 75%);
  background-size: 12px 12px;
  background-position: 0 0, 0 6px, 6px -6px, -6px 0;
}
.prev-box.dark { background: #1e1f22; }
.prev-box.light { background: #f4f5f7; }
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
</style>
