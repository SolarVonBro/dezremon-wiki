<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useEmojis } from '@/stores/emojis'
import { useSession } from '@/stores/session'
import { useWorld } from '@/stores/world'
import { buildCustomEmojiKey, SERVICE_EMOJI_LIMIT, WORLD_EMOJI_LIMIT } from '@/data/emojiPure'
import { formatBytes } from '@/data/usage'
import Icon from '@/components/common/Icon.vue'
import EmojiGlyph from './EmojiGlyph.vue'
import EmojiUploadModal from './EmojiUploadModal.vue'
import { toast } from '@/components/common/toast'
import type { CustomEmoji } from '@/model/types'

const props = defineProps<{
  scope: 'world' | 'service'
  wid?: string
}>()

const emojis = useEmojis()
const session = useSession()
const world = useWorld()

onMounted(() => {
  if (props.scope === 'service') emojis.ensureServiceLoaded()
  else if (props.wid) emojis.openWorld(props.wid)
})

const q = ref('')
const uploadOpen = ref(false)
const renamingId = ref<string | null>(null)
const renameDraft = ref('')
const busyId = ref<string | null>(null)

const list = computed(() => (props.scope === 'world' ? emojis.worldEmojis : emojis.serviceEmojis))
const limit = computed(() => (props.scope === 'world' ? WORLD_EMOJI_LIMIT : SERVICE_EMOJI_LIMIT))
const totalBytes = computed(() => list.value.reduce((s, e) => s + (e.size || 0), 0))

const filtered = computed(() => {
  const s = q.value.trim().toLowerCase().replace(/^:+|:+$/g, '').replace(/ё/g, 'е')
  if (!s) return list.value
  return list.value.filter((e) =>
    e.name.toLowerCase().replace(/ё/g, 'е').includes(s)
    || (e.createdByName ?? '').toLowerCase().replace(/ё/g, 'е').includes(s),
  )
})

const canManageAll = computed(() => props.scope === 'service' || world.isMaster)
const canAdd = computed(() => {
  if (list.value.length >= limit.value) return false
  if (props.scope === 'service') return true
  if (world.isMaster) return true
  return world.isMember
    && world.reactionSettings.enabled
    && world.reactionSettings.allowCustomEmojis
    && world.reactionSettings.playersCanAddEmojis
})
const policyNotice = computed(() => {
  if (props.scope !== 'world') return ''
  if (!world.reactionSettings.enabled) {
    return 'Реакции-эмодзи сейчас отключены владельцем мира. Загруженные эмодзи сохранены и снова появятся, если включить реакции.'
  }
  if (!world.reactionSettings.allowCustomEmojis) {
    return 'Кастомные эмодзи отключены владельцем мира — сейчас в реакциях доступны только стандартные.'
  }
  return ''
})
const canEditEmoji = (e: CustomEmoji) => canManageAll.value || (!!session.user?.uid && e.createdBy === session.user.uid)

function startRename(e: CustomEmoji) {
  renamingId.value = e.id
  renameDraft.value = e.name
}

async function commitRename(e: CustomEmoji) {
  if (renamingId.value !== e.id) return
  const draft = renameDraft.value.trim()
  renamingId.value = null
  if (!draft || draft === e.name) return
  busyId.value = e.id
  try {
    const next = await emojis.renameEmoji({ scope: props.scope, wid: props.wid, id: e.id, name: draft })
    toast.success(`Переименовано в :${next}:`)
  } catch (err: any) {
    toast.error(err?.message ?? 'Не удалось переименовать')
  } finally {
    busyId.value = null
  }
}

async function remove(e: CustomEmoji) {
  if (!confirm(`Удалить эмодзи :${e.name}:?`)) return
  busyId.value = e.id
  try {
    await emojis.removeEmoji({ scope: props.scope, wid: props.wid, id: e.id })
    toast.success(`Эмодзи :${e.name}: удалён`)
  } catch (err: any) {
    toast.error(err?.message ?? 'Не удалось удалить')
  } finally {
    busyId.value = null
  }
}
</script>

<template>
  <div class="stack">
    <section class="card card-pad stack">
      <div class="row gap wrap">
        <div class="grow">
          <h2 class="em-h">{{ scope === 'world' ? 'Кастомные эмодзи мира' : 'Общие эмодзи Delve' }}</h2>
          <p class="muted small" style="margin: 2px 0 0">
            {{ scope === 'world'
              ? 'Доступны в реакциях на статьях, постах и комментариях этого мира. Статика сжимается в 128×128 WebP, анимация GIF/WebP — до 256 КБ.'
              : 'Доступны во всех мирах сервиса для всех пользователей (включая гостей в открытых мирах).' }}
          </p>
        </div>
        <div class="row gap-sm wrap">
          <span class="badge">{{ list.length }} / {{ limit }}</span>
          <span v-if="totalBytes" class="badge">{{ formatBytes(totalBytes) }}</span>
          <button v-if="canAdd" type="button" class="btn btn-primary btn-sm" @click="uploadOpen = true">
            <Icon name="plus" :size="15" /> Загрузить эмодзи
          </button>
        </div>
      </div>

      <div v-if="policyNotice" class="em-notice">
        <Icon name="info" :size="15" />
        <span>{{ policyNotice }}</span>
      </div>

      <div v-if="list.length > 4" class="em-search">
        <Icon name="search" :size="14" class="em-s-ico" />
        <input v-model="q" class="input input-sm em-s-inp" placeholder="Фильтр по названию или автору…" />
      </div>

      <div v-if="!list.length" class="empty em-empty">
        <Icon name="smile" :size="32" />
        <p style="margin: 6px 0 0">Кастомных эмодзи пока нет.</p>
        <button v-if="canAdd" type="button" class="btn btn-primary btn-sm" @click="uploadOpen = true">
          <Icon name="upload" :size="14" /> Добавить первый эмодзи
        </button>
      </div>

      <div v-else-if="!filtered.length" class="empty em-empty">
        <p class="muted small">По запросу «{{ q }}» ничего не найдено.</p>
      </div>

      <div v-else class="em-grid">
        <div v-for="e in filtered" :key="e.id" class="em-card" :class="{ busy: busyId === e.id }">
          <div class="em-prev checker">
            <EmojiGlyph :emoji-key="buildCustomEmojiKey(scope, e.id)" :size="40" />
          </div>
          <div class="em-info">
            <input
              v-if="renamingId === e.id"
              v-model="renameDraft"
              class="input input-sm em-rename"
              maxlength="32"
              autofocus
              @blur="commitRename(e)"
              @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
              @keydown.esc="renamingId = null"
            />
            <div v-else class="em-name" :title="':' + e.name + ':'">:{{ e.name }}:</div>
            <div class="em-meta faint small">
              <span>{{ formatBytes(e.size) }}</span>
              <span v-if="e.animated" class="em-anim">GIF/Аним</span>
              <span v-if="e.createdByName" class="ellipsis">· {{ e.createdByName }}</span>
            </div>
          </div>
          <div v-if="canEditEmoji(e)" class="em-acts">
            <button type="button" class="icon-btn" title="Переименовать" @click="startRename(e)"><Icon name="pencil" :size="14" /></button>
            <button type="button" class="icon-btn danger" title="Удалить" @click="remove(e)"><Icon name="trash2" :size="14" /></button>
          </div>
        </div>
      </div>
    </section>

    <EmojiUploadModal
      v-if="uploadOpen"
      :scope="scope"
      :wid="wid"
      @close="uploadOpen = false"
    />
  </div>
</template>

<style scoped>
.em-h { margin: 0; font-size: 18px; }
.em-notice {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 13px;
  line-height: 1.45;
  padding: 9px 12px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--accent) 10%, var(--surface-2));
  border: 1px solid color-mix(in srgb, var(--accent) 30%, var(--border));
  color: var(--text-muted);
}
.em-notice > .icon { color: var(--accent); flex-shrink: 0; margin-top: 2px; }
.em-search { position: relative; max-width: 320px; display: flex; align-items: center; }
.em-s-ico { position: absolute; left: 9px; color: var(--text-faint); pointer-events: none; }
.em-s-inp { padding-left: 30px; }
.em-empty { padding: 28px 16px; gap: 8px; }

.em-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  gap: 10px;
}
.em-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-2);
}
.em-card.busy { opacity: 0.55; pointer-events: none; }
.em-prev {
  width: 48px;
  height: 48px;
  border-radius: 8px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border);
}
.em-prev.checker {
  background-color: color-mix(in srgb, var(--surface-3) 85%, #888);
  background-image: linear-gradient(45deg, rgba(128, 128, 128, 0.2) 25%, transparent 25%),
    linear-gradient(-45deg, rgba(128, 128, 128, 0.2) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, rgba(128, 128, 128, 0.2) 75%),
    linear-gradient(-45deg, transparent 75%, rgba(128, 128, 128, 0.2) 75%);
  background-size: 10px 10px;
  background-position: 0 0, 0 5px, 5px -5px, -5px 0;
}
.em-info { flex: 1; min-width: 0; }
.em-name { font-family: var(--font-mono); font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.em-rename { font-family: var(--font-mono); padding: 2px 6px; height: 26px; }
.em-meta { display: flex; align-items: center; gap: 5px; margin-top: 2px; font-size: 11.5px; }
.em-anim {
  padding: 0 5px;
  border-radius: 4px;
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}
.em-acts { display: flex; gap: 2px; flex-shrink: 0; }
.em-acts .icon-btn { width: 26px; height: 26px; }
.em-acts .icon-btn.danger:hover { color: var(--danger); }
</style>
