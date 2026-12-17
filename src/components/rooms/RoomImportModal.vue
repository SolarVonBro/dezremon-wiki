<script setup lang="ts">
// Modal for importing music playlists (and rooms) from Watch2Gether (w2g.tv), Dezremon Wiki exports,
// M3U/HTML files, or plain lists of YouTube links.
import { computed, ref, watch } from 'vue'
import { useSession } from '@/stores/session'
import { createRoom, DEFAULT_PLAYLIST_ID } from '@/data/rooms'
import {
  computeImportPreview, normalizeRoomListName, parseRoomImport, W2G_BOOKMARKLET_HREF, W2G_EXPORT_SCRIPT,
  type DedupeScope, type ParsedRoomImport,
} from '@/data/roomImport'
import { importIntoRoom, type RoomImportResult } from '@/data/roomTransfer'
import { errorText, plural } from '@/data/util'
import Icon from '@/components/common/Icon.vue'
import Modal from '@/components/common/Modal.vue'
import { toast } from '@/components/common/toast'
import type { Campaign, RoomAccess, RoomPlaylist, RoomTrack } from '@/model/types'

const props = withDefaults(defineProps<{
  mode: 'room' | 'create'
  rid?: string
  existingPlaylists?: RoomPlaylist[]
  existingTracks?: RoomTrack[]
  campaigns?: Campaign[]
  initialCampaignId?: string
  apiKey?: string
}>(), {
  rid: '',
  existingPlaylists: () => [],
  existingTracks: () => [],
  campaigns: () => [],
  initialCampaignId: '',
  apiKey: '',
})

const emit = defineEmits<{
  close: []
  imported: [result: RoomImportResult]
  created: [rid: string, result: RoomImportResult]
}>()

const session = useSession()

const rawText = ref('')
const fileName = ref('')
const showGuide = ref(true)
const showSkipped = ref(false)
const dragging = ref(false)
const busy = ref('')
const parseError = ref('')
const fileInput = ref<HTMLInputElement | null>(null)

// Room creation fields (used when mode === 'create')
const roomForm = ref({
  name: '',
  campaignId: props.initialCampaignId,
  access: (props.initialCampaignId ? 'campaign' : 'link') as RoomAccess,
  controlMode: 'hosts' as 'hosts' | 'everyone',
})
const nameTouched = ref(false)

// Selection and import options
const selectedPlIdx = ref<Record<number, boolean>>({})
const selectedLayerIdx = ref<Record<number, boolean>>({})
const mergeByName = ref(true)
const dedupeScope = ref<DedupeScope>('playlist')
const fetchMeta = ref(true)

const fallbackPlaylistName = computed(() => {
  const base = fileName.value.replace(/\.[^.]+$/, '').replace(/-w2g$/i, '').trim()
  return base || 'Импортированный'
})

const parsed = computed<ParsedRoomImport | null>(() => {
  parseError.value = ''
  if (!rawText.value.trim()) return null
  const res = parseRoomImport(rawText.value, fallbackPlaylistName.value)
  if (!res.playlists.length && !res.layers.length) {
    parseError.value = 'Не удалось найти плейлисты или ссылки YouTube в этом файле/тексте.'
    return null
  }
  return res
})

watch(parsed, (p) => {
  if (!p) {
    selectedPlIdx.value = {}
    selectedLayerIdx.value = {}
    return
  }
  const nextPl: Record<number, boolean> = {}
  p.playlists.forEach((_, i) => { nextPl[i] = true })
  selectedPlIdx.value = nextPl

  const nextLayers: Record<number, boolean> = {}
  p.layers.forEach((_, i) => { nextLayers[i] = true })
  selectedLayerIdx.value = nextLayers

  showGuide.value = false
  if (props.mode === 'create' && !nameTouched.value) {
    const suggested = p.roomName || fileName.value.replace(/\.[^.]+$/, '').replace(/-w2g$/i, '').trim()
    if (suggested) roomForm.value.name = suggested.slice(0, 80)
  }
})

const existingTracksTotal = computed(() =>
  props.existingPlaylists.reduce((s, p) => s + p.items.length, 0),
)
const existingNameSet = computed(() => {
  const onlyEmptyDefault =
    props.existingPlaylists.length === 1
    && props.existingPlaylists[0].id === DEFAULT_PLAYLIST_ID
    && props.existingPlaylists[0].items.length === 0
  if (onlyEmptyDefault) return new Set<string>()
  return new Set(props.existingPlaylists.map((p) => normalizeRoomListName(p.name)))
})

const chosenPlaylists = computed(() =>
  (parsed.value?.playlists ?? []).filter((_, i) => selectedPlIdx.value[i]),
)
const chosenLayers = computed(() =>
  (parsed.value?.layers ?? []).filter((_, i) => selectedLayerIdx.value[i]),
)
const previewChosen = computed(() =>
  computeImportPreview(chosenPlaylists.value, props.mode === 'room' ? props.existingPlaylists : [], {
    mergeByName: props.mode === 'room' ? mergeByName.value : false,
    dedupeScope: dedupeScope.value,
    defaultPlaylistId: DEFAULT_PLAYLIST_ID,
  }),
)
const previewRowByIdx = computed(() => {
  const all = parsed.value?.playlists ?? []
  const out: Array<ReturnType<typeof computeImportPreview>['rows'][number] | undefined> = new Array(all.length)
  let chosenCursor = 0
  const existing = props.mode === 'room' ? props.existingPlaylists : []
  const opts = {
    mergeByName: props.mode === 'room' ? mergeByName.value : false,
    dedupeScope: dedupeScope.value,
    defaultPlaylistId: DEFAULT_PLAYLIST_ID,
  }
  all.forEach((pl, i) => {
    if (selectedPlIdx.value[i]) {
      out[i] = previewChosen.value.rows[chosenCursor++]
    } else {
      out[i] = computeImportPreview([pl], existing, opts).rows[0]
    }
  })
  return out
})
const chosenNewTracksCount = computed(() =>
  previewChosen.value.totalNew + chosenLayers.value.reduce((s, l) => s + l.items.length, 0),
)
const allSkipped = computed(() => [
  ...(parsed.value?.playlists.flatMap((p) => p.skipped) ?? []),
  ...(parsed.value?.layers.flatMap((l) => l.skipped) ?? []),
])
const hasMatchingNames = computed(() =>
  props.mode === 'room' && chosenPlaylists.value.some((p) => existingNameSet.value.has(normalizeRoomListName(p.name))),
)
const allPlChecked = computed(() => {
  const n = parsed.value?.playlists.length ?? 0
  return n > 0 && chosenPlaylists.value.length === n
})

function toggleAllPlaylists() {
  if (!parsed.value) return
  const target = !allPlChecked.value
  const next: Record<number, boolean> = {}
  parsed.value.playlists.forEach((_, i) => { next[i] = target })
  selectedPlIdx.value = next
}

async function copyScript() {
  try {
    await navigator.clipboard.writeText(W2G_EXPORT_SCRIPT)
    toast.success('Скрипт скопирован — вставьте его в консоль (F12) на вкладке w2g.tv')
  } catch {
    toast.error('Не удалось скопировать в буфер обмена')
  }
}

async function pasteFromClipboard() {
  try {
    const txt = await navigator.clipboard.readText()
    if (!txt.trim()) { toast.info('Буфер обмена пуст'); return }
    fileName.value = ''
    rawText.value = txt
  } catch {
    toast.info('Браузер не дал доступ к буферу — вставьте текст вручную (Ctrl+V) в поле ниже')
  }
}

async function loadFile(file: File | undefined) {
  if (!file) return
  try {
    fileName.value = file.name
    rawText.value = await file.text()
  } catch (e) {
    toast.error('Не удалось прочитать файл: ' + errorText(e))
  }
}

function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement
  void loadFile(input.files?.[0])
  input.value = ''
}

function onDrop(e: DragEvent) {
  dragging.value = false
  const f = e.dataTransfer?.files?.[0]
  if (f) void loadFile(f)
}

function clearInput() {
  rawText.value = ''
  fileName.value = ''
  parseError.value = ''
  showSkipped.value = false
}

async function copySkipped() {
  const lines = allSkipped.value.map((x) => `${x.playlist ? `[${x.playlist}] ` : ''}${x.title ? `${x.title} — ` : ''}${x.url}`)
  try {
    await navigator.clipboard.writeText(lines.join('\n'))
    toast.success('Список пропущенных ссылок скопирован')
  } catch {
    toast.error('Не удалось скопировать')
  }
}

const canSubmit = computed(() => {
  if (busy.value || !parsed.value) return false
  if (!chosenPlaylists.value.length && !chosenLayers.value.length) return false
  if (props.mode === 'create' && !roomForm.value.name.trim()) return false
  return true
})

async function submit() {
  if (!canSubmit.value || !session.me) return
  busy.value = 'Подготовка…'
  try {
    if (props.mode === 'create') {
      const c = props.campaigns.find((x) => x.id === roomForm.value.campaignId) ?? null
      busy.value = 'Создаю комнату…'
      const rid = await createRoom(session.me, {
        name: roomForm.value.name.trim(),
        campaignId: c?.id ?? null,
        campaignName: c?.name ?? '',
        access: c ? roomForm.value.access : 'link',
        controlMode: roomForm.value.controlMode,
      })
      const emptyDefault: RoomPlaylist = {
        id: DEFAULT_PLAYLIST_ID, name: 'Основной', items: [], order: 0,
        createdBy: session.me.uid, createdByName: session.me.displayName || '', createdAt: 0, updatedAt: 0,
      }
      const res = await importIntoRoom(rid, session.me, chosenPlaylists.value, chosenLayers.value, {
        existingPlaylists: [emptyDefault],
        existingTracks: [],
        mergeByName: false,
        dedupeScope: dedupeScope.value,
        fetchMeta: fetchMeta.value,
        replaceEmptyDefault: true,
        apiKey: props.apiKey,
        onProgress: (s) => { busy.value = s },
      })
      toast.success(formatSummary(res))
      res.warnings.forEach((w) => toast.info(w))
      emit('created', rid, res)
    } else {
      const res = await importIntoRoom(props.rid, session.me, chosenPlaylists.value, chosenLayers.value, {
        existingPlaylists: props.existingPlaylists,
        existingTracks: props.existingTracks,
        mergeByName: mergeByName.value,
        dedupeScope: dedupeScope.value,
        fetchMeta: fetchMeta.value,
        replaceEmptyDefault: true,
        apiKey: props.apiKey,
        onProgress: (s) => { busy.value = s },
      })
      toast.success(formatSummary(res))
      res.warnings.forEach((w) => toast.info(w))
      emit('imported', res)
    }
  } catch (e) {
    toast.error('Ошибка импорта: ' + errorText(e))
  } finally {
    busy.value = ''
  }
}

function formatSummary(r: RoomImportResult): string {
  const parts: string[] = []
  if (r.createdPlaylists) parts.push(`${r.createdPlaylists} ${plural(r.createdPlaylists, 'новый плейлист', 'новых плейлиста', 'новых плейлистов')}`)
  if (r.mergedPlaylists) parts.push(`дополнено ${r.mergedPlaylists}`)
  if (r.createdLayers) parts.push(`${r.createdLayers} ${plural(r.createdLayers, 'дорожка', 'дорожки', 'дорожек')}`)
  if (r.mergedLayers) parts.push(`дополнено дорожек: ${r.mergedLayers}`)
  parts.push(`добавлено ${r.addedTracks} ${plural(r.addedTracks, 'трек', 'трека', 'треков')}`)
  if (r.skippedDuplicates) parts.push(`пропущено дублей: ${r.skippedDuplicates}`)
  return r.addedTracks === 0 && r.createdPlaylists === 0
    ? `Все треки уже есть в комнате (пропущено дублей: ${r.skippedDuplicates})`
    : `Импортировано: ${parts.join(', ')}. Перезагрузите страницу (F5).`
}
</script>

<template>
  <Modal :title="mode === 'create' ? 'Импорт комнаты из Watch2Gether / файла' : 'Импорт плейлистов (Watch2Gether / файл)'"
    width="660px" :closable="!busy" @close="emit('close')">
    <div class="stack">
      <!-- Watch2Gether extraction instructions -->
      <section class="guide-box">
        <button type="button" class="guide-head" @click="showGuide = !showGuide">
          <Icon name="disc-3" :size="16" class="guide-ico" />
          <span class="grow">Как выгрузить все плейлисты из комнаты Watch2Gether (w2g.tv)</span>
          <Icon :name="showGuide ? 'chevron-up' : 'chevron-down'" :size="15" />
        </button>
        <div v-if="showGuide" class="guide-body">
          <div class="guide-method">
            <div class="guide-step-title">Способ 1 — закладка в 1 клик (удобно, если комнат несколько)</div>
            <p class="muted small" style="margin: 2px 0 8px">
              Перетащите эту кнопку на панель закладок браузера — она находится сразу под адресной строкой (если панель скрыта, нажмите <code>Ctrl + Shift + B</code>). Затем откройте любую комнату на <b>w2g.tv</b> и нажмите на созданную закладку — скачается <code>.json</code> со всеми плейлистами комнаты (и скопируется в буфер обмена).
            </p>
            <div class="row gap-sm wrap">
              <a class="btn btn-sm btn-primary bookmarklet" :href="W2G_BOOKMARKLET_HREF"
                title="Перетащите эту кнопку на панель закладок браузера (Ctrl + Shift + B)"
                @click.prevent="toast.info('Перетащите кнопку «Выгрузить W2G» на панель закладок под адресной строкой (показать её: Ctrl + Shift + B), а затем нажмите на вкладке w2g.tv')">
                <Icon name="bookmark" :size="14" /> Выгрузить W2G
              </a>
              <span class="faint small">← перетащите на панель закладок (показать: <code>Ctrl + Shift + B</code>)</span>
            </div>
          </div>

          <div class="guide-method">
            <div class="guide-step-title">Способ 2 — через консоль браузера (F12)</div>
            <p class="muted small" style="margin: 2px 0 8px">
              Нажмите «Скопировать скрипт», перейдите на открытую вкладку комнаты <b>w2g.tv</b>, нажмите <code>F12</code> → вкладка <b>Console</b> (Консоль), вставьте и нажмите <code>Enter</code>.
            </p>
            <button type="button" class="btn btn-sm" @click="copyScript">
              <Icon name="copy" :size="14" /> Скопировать скрипт для w2g.tv
            </button>
          </div>

          <p class="faint small" style="margin: 0">
            Скрипт работает локально в вашей вкладке, использует вашу текущую сессию W2G и выгружает все плейлисты комнаты (названия, порядок треков и стартовые таймкоды). Также сюда можно загрузить файлы экспорта других комнат этого сайта, M3U/HTML или просто список ссылок YouTube. После завершения импорта перезагрузите страницу (<code>F5</code>).
          </p>
        </div>
      </section>

      <!-- File dropzone & paste controls -->
      <div class="dropzone" :class="{ drag: dragging }"
        @dragover.prevent="dragging = true" @dragleave.prevent="dragging = false" @drop.prevent="onDrop">
        <input ref="fileInput" type="file" accept=".json,.m3u,.m3u8,.html,.htm,.txt,application/json,text/plain" class="hidden" @change="onFileChange" />
        <div class="row gap-sm wrap">
          <button type="button" class="btn btn-sm btn-primary" :disabled="!!busy" @click="fileInput?.click()">
            <Icon name="file-up" :size="15" /> Выбрать файл (.json / .m3u / .txt)
          </button>
          <button type="button" class="btn btn-sm" :disabled="!!busy" @click="pasteFromClipboard">
            <Icon name="copy" :size="14" /> Вставить из буфера
          </button>
          <button v-if="rawText" type="button" class="btn btn-sm btn-ghost" :disabled="!!busy" @click="clearInput">
            <Icon name="x" :size="14" /> Очистить
          </button>
          <span v-if="fileName" class="faint small ellipsis" style="max-width: 240px">{{ fileName }}</span>
        </div>
        <textarea v-model="rawText" class="input paste-area" rows="3" :disabled="!!busy"
          placeholder="Перетащите файл сюда или вставьте JSON из W2G / список ссылок YouTube (можно с заголовками ## Название плейлиста)…" />
        <div v-if="parseError" class="small danger">{{ parseError }}</div>
      </div>

      <!-- Preview & Options -->
      <template v-if="parsed">
        <div class="summary-bar">
          <span class="badge">{{ parsed.source }}</span>
          <span v-if="parsed.roomName" class="small"><b>{{ parsed.roomName }}</b></span>
          <span class="grow" />
          <span class="small muted">
            {{ parsed.playlists.length }} {{ plural(parsed.playlists.length, 'плейлист', 'плейлиста', 'плейлистов') }}
            · {{ parsed.totalItems }} {{ plural(parsed.totalItems, 'трек', 'трека', 'треков') }}
          </span>
          <span v-if="allSkipped.length" class="badge badge-warn">пропущено: {{ allSkipped.length }}</span>
        </div>

        <!-- New room settings when creating a room -->
        <div v-if="mode === 'create'" class="stack-sm create-fields">
          <label class="field">
            <span>Название комнаты</span>
            <input v-model="roomForm.name" class="input" maxlength="80" placeholder="Название музыкальной комнаты"
              :disabled="!!busy" @input="nameTouched = true" />
          </label>
          <div class="row gap wrap">
            <label class="field grow" style="min-width: 200px">
              <span>Игра (необязательно)</span>
              <select v-model="roomForm.campaignId" class="input" :disabled="!!busy"
                @change="roomForm.access = roomForm.campaignId ? 'campaign' : 'link'">
                <option value="">— без игры —</option>
                <option v-for="c in campaigns" :key="c.id" :value="c.id">{{ c.name }}</option>
              </select>
            </label>
            <div class="field grow" style="min-width: 200px">
              <span>Кто управляет музыкой</span>
              <div class="row gap wrap" style="margin-top: 4px">
                <label class="check"><input v-model="roomForm.controlMode" type="radio" value="hosts" :disabled="!!busy" /> Ведущие</label>
                <label class="check"><input v-model="roomForm.controlMode" type="radio" value="everyone" :disabled="!!busy" /> Все</label>
              </div>
            </div>
          </div>
          <div v-if="roomForm.campaignId" class="row gap wrap">
            <label class="check"><input v-model="roomForm.access" type="radio" value="campaign" :disabled="!!busy" /> Только участники игры</label>
            <label class="check"><input v-model="roomForm.access" type="radio" value="link" :disabled="!!busy" /> Все, у кого есть ссылка</label>
          </div>
        </div>

        <!-- Playlists checklist -->
        <div v-if="parsed.playlists.length" class="stack-sm">
          <div class="row gap-sm">
            <b class="small grow">Плейлисты для переноса ({{ chosenPlaylists.length }} / {{ parsed.playlists.length }})</b>
            <button type="button" class="btn btn-sm btn-ghost" :disabled="!!busy" @click="toggleAllPlaylists">
              {{ allPlChecked ? 'Снять все' : 'Выбрать все' }}
            </button>
          </div>
          <div class="pl-preview">
            <label v-for="(pl, idx) in parsed.playlists" :key="idx" class="pl-row">
              <input v-model="selectedPlIdx[idx]" type="checkbox" :disabled="!!busy" />
              <Icon name="list-music" :size="15" class="muted" />
              <span class="grow ellipsis">{{ pl.name }}</span>
              <span v-if="mode === 'room' && previewRowByIdx[idx]?.existsInRoom" class="badge">
                {{ mergeByName ? 'дополнится' : 'копия' }}
              </span>
              <span class="faint small nowrap">
                <template v-if="previewRowByIdx[idx]?.duplicateCount">
                  <b v-if="previewRowByIdx[idx]!.newCount">+{{ previewRowByIdx[idx]!.newCount }}</b>
                  <span v-else>уже есть</span>
                  · дублей: {{ previewRowByIdx[idx]!.duplicateCount }}
                </template>
                <template v-else>
                  {{ pl.items.length }} {{ plural(pl.items.length, 'трек', 'трека', 'треков') }}
                </template>
                <template v-if="pl.skipped.length"> · −{{ pl.skipped.length }}</template>
              </span>
            </label>
          </div>
        </div>

        <!-- Extra layers (from Dezremon Wiki export) -->
        <div v-if="parsed.layers.length" class="stack-sm">
          <b class="small">Дополнительные дорожки ({{ chosenLayers.length }} / {{ parsed.layers.length }})</b>
          <div class="pl-preview">
            <label v-for="(l, idx) in parsed.layers" :key="idx" class="pl-row">
              <input v-model="selectedLayerIdx[idx]" type="checkbox" :disabled="!!busy" />
              <Icon name="audio-lines" :size="15" class="muted" />
              <span class="grow ellipsis">{{ l.name }}</span>
              <span class="faint small nowrap">{{ l.items.length }} {{ plural(l.items.length, 'трек', 'трека', 'треков') }}</span>
            </label>
          </div>
        </div>

        <!-- Import options -->
        <div class="stack-sm opts-box">
          <div v-if="mode === 'room' && existingTracksTotal > 0" class="safe-note small">
            <Icon name="shield-check" :size="15" class="safe-ico" />
            <span>Существующие треки в комнате не затираются — новые добавляются в конец плейлистов.</span>
          </div>
          <div v-if="hasMatchingNames" class="field">
            <span class="small"><b>Совпадающие по названию плейлисты</b></span>
            <div class="row gap wrap" style="margin-top: 2px">
              <label class="check"><input v-model="mergeByName" type="radio" :value="true" :disabled="!!busy" /> Объединить (дополнить существующий)</label>
              <label class="check"><input v-model="mergeByName" type="radio" :value="false" :disabled="!!busy" /> Создать отдельными копиями</label>
            </div>
          </div>
          <div v-if="mode === 'room' && existingTracksTotal > 0" class="field">
            <span class="small"><b>Защита от дубликатов треков</b></span>
            <div class="row gap wrap" style="margin-top: 2px">
              <label class="check"><input v-model="dedupeScope" type="radio" value="playlist" :disabled="!!busy" /> В том же плейлисте</label>
              <label class="check"><input v-model="dedupeScope" type="radio" value="room" :disabled="!!busy" /> По всей комнате</label>
              <label class="check"><input v-model="dedupeScope" type="radio" value="none" :disabled="!!busy" /> Не проверять</label>
            </div>
            <div v-if="dedupeScope === 'playlist' && previewChosen.crossPlaylistDuplicates > 0" class="faint small" style="margin-top: 3px">
              {{ previewChosen.crossPlaylistDuplicates }} {{ plural(previewChosen.crossPlaylistDuplicates, 'трек уже есть', 'трека уже есть', 'треков уже есть') }} в других плейлистах этой комнаты —
              <button type="button" class="link-btn" @click="dedupeScope = 'room'">пропускать по всей комнате</button>
            </div>
          </div>
          <label v-else class="check">
            <input type="checkbox" :checked="dedupeScope !== 'none'" :disabled="!!busy"
              @change="dedupeScope = ($event.target as HTMLInputElement).checked ? 'playlist' : 'none'" />
            Пропускать дубликаты треков внутри одного плейлиста
          </label>
          <label class="check">
            <input v-model="fetchMeta" type="checkbox" :disabled="!!busy" />
            <span>
              Подтянуть {{ apiKey ? 'длительности и недостающие названия' : 'недостающие названия' }} с YouTube
            </span>
          </label>
          <div class="faint small row gap-sm" style="margin-top: 2px">
            <Icon name="refresh-cw" :size="13" />
            <span>После завершения импорта перезагрузите страницу (<code>F5</code>), чтобы все плейлисты и треки обновились.</span>
          </div>
        </div>

        <!-- Skipped non-YouTube items -->
        <div v-if="allSkipped.length" class="skipped-box">
          <div class="row gap-sm">
            <button type="button" class="skipped-head grow" @click="showSkipped = !showSkipped">
              <Icon name="triangle-alert" :size="15" class="warn-ico" />
              <span>Пропущено не-YouTube ссылок: <b>{{ allSkipped.length }}</b> (плеер поддерживает только YouTube)</span>
              <Icon :name="showSkipped ? 'chevron-up' : 'chevron-down'" :size="14" />
            </button>
            <button type="button" class="btn btn-sm btn-ghost" title="Скопировать пропущенные ссылки" @click="copySkipped">
              <Icon name="copy" :size="13" />
            </button>
          </div>
          <div v-if="showSkipped" class="skipped-list">
            <div v-for="(sk, i) in allSkipped" :key="i" class="skipped-row small">
              <span class="faint">[{{ sk.playlist }}]</span>
              <span v-if="sk.title" class="ellipsis">{{ sk.title }} —</span>
              <a v-if="/^https?:\/\//i.test(sk.url)" :href="sk.url" target="_blank" rel="noopener" class="ellipsis">{{ sk.url }}</a>
              <span v-else class="faint">{{ sk.url }}</span>
            </div>
          </div>
        </div>
      </template>

      <div v-if="busy" class="row gap-sm small muted">
        <Icon name="refresh-cw" :size="15" class="spin" />
        <span>{{ busy }}</span>
      </div>
    </div>

    <template #footer>
      <button type="button" class="btn" :disabled="!!busy" @click="emit('close')">Отмена</button>
      <button type="button" class="btn btn-primary" :disabled="!canSubmit" @click="submit">
        <Icon :name="busy ? 'refresh-cw' : 'upload'" :size="15" :class="{ spin: !!busy }" />
        <template v-if="mode === 'create'">
          Создать комнату ({{ chosenNewTracksCount }} {{ plural(chosenNewTracksCount, 'трек', 'трека', 'треков') }})
        </template>
        <template v-else>
          Импортировать (+{{ chosenNewTracksCount }} {{ plural(chosenNewTracksCount, 'новый', 'новых', 'новых') }})
        </template>
      </button>
    </template>
  </Modal>
</template>

<style scoped>
.guide-box { border: 1px solid var(--border); border-radius: 10px; background: var(--surface-2); overflow: hidden; }
.guide-head {
  width: 100%; display: flex; align-items: center; gap: 8px; padding: 10px 12px;
  border: 0; background: transparent; cursor: pointer; text-align: left; font-weight: 600; font-size: 14px;
}
.guide-head:hover { background: color-mix(in srgb, var(--accent) 8%, transparent); }
.guide-ico { color: var(--accent); }
.guide-body { padding: 2px 12px 12px; display: flex; flex-direction: column; gap: 10px; border-top: 1px solid var(--border); }
.guide-method { padding-top: 8px; }
.guide-step-title { font-weight: 600; font-size: 13.5px; }
.bookmarklet { cursor: grab; }
.bookmarklet:active { cursor: grabbing; }
code { padding: 1px 5px; border-radius: 4px; background: var(--code-bg); font-family: var(--font-mono); font-size: 12px; }

.dropzone {
  display: flex; flex-direction: column; gap: 8px; padding: 10px;
  border: 1.5px dashed var(--border-strong); border-radius: 10px; background: var(--surface);
  transition: border-color .12s, background .12s;
}
.dropzone.drag { border-color: var(--accent); background: var(--accent-soft); }
.paste-area { font-family: var(--font-mono); font-size: 12.5px; resize: vertical; min-height: 68px; }

.summary-bar {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  padding: 8px 10px; border-radius: 8px; background: var(--surface-2); border: 1px solid var(--border);
}
.badge-warn { background: color-mix(in srgb, var(--warning) 20%, transparent); color: var(--warning); }

.create-fields { padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface-2); }

.pl-preview {
  max-height: 220px; overflow-y: auto; border: 1px solid var(--border); border-radius: 8px;
  background: var(--surface); padding: 4px; display: flex; flex-direction: column; gap: 2px;
}
.pl-row {
  display: flex; align-items: center; gap: 8px; padding: 5px 8px; border-radius: 6px; cursor: pointer; font-size: 14px;
}
.pl-row:hover { background: var(--surface-2); }

.opts-box { padding: 8px 10px; border-radius: 8px; background: var(--surface-2); border: 1px solid var(--border); }
.safe-note {
  display: flex; align-items: center; gap: 6px; padding: 5px 8px; border-radius: 6px;
  background: color-mix(in srgb, var(--success) 13%, transparent); color: var(--text);
}
.safe-ico { color: var(--success); }
.link-btn { border: 0; background: transparent; padding: 0; color: var(--link); cursor: pointer; text-decoration: underline; font: inherit; }

.skipped-box {
  border: 1px solid color-mix(in srgb, var(--warning) 45%, transparent);
  background: color-mix(in srgb, var(--warning) 10%, var(--surface));
  border-radius: 8px; padding: 6px 8px;
}
.skipped-head {
  display: flex; align-items: center; gap: 6px; border: 0; background: transparent;
  cursor: pointer; text-align: left; font-size: 13px; padding: 2px 0;
}
.warn-ico { color: var(--warning); }
.skipped-list { max-height: 150px; overflow-y: auto; margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 3px; }
.skipped-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
</style>
