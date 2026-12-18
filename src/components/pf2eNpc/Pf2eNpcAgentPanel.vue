<script setup lang="ts">
// Persistent right-side AI Agent widget for PF2e NPC Studio (admin-only).
// Automatically adapts to workspace state:
//   - No NPC open (`npc === null`) -> CREATE NEW NPC (optional attached art + any world entities as lore context)
//   - NPC open (`npc !== null`)    -> EDIT OPEN NPC (in-place refinement with Undo + any world entities as lore context)
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { createDefaultPf2eNpc, type Pf2eNpc } from '@/model/pf2eNpc'
import type { CustomType, Entity } from '@/model/types'
import {
  PROVIDER_MODEL_PRESETS,
  listProviderModels,
  loadAgentConfig,
  loadDefaultSystemPrompt,
  runPf2eNpcAgent,
  saveAgentConfig,
  saveDefaultSystemPrompt,
  testAgentConnection,
  type AgentConfig,
  type AgentProvider,
  type AgentRunResult,
  type AgentStepLog,
} from '@/data/pf2eNpcAgent'
import { DEFAULT_PF2E_NPC_SYSTEM_PROMPT } from '@/data/pf2eNpcAgentPrompt'
import { signedMod } from '@/data/pf2eNpcCatalog'
import {
  clearCustomFoundrySnapshot,
  loadCustomFoundrySnapshot,
  saveCustomFoundrySnapshot,
  type CustomFoundryPackSnapshot,
} from '@/data/pf2eNpcFoundry'
import Pf2eNpcWorldImg from './Pf2eNpcWorldImg.vue'
import Pf2eNpcEntityMultiSelect from './Pf2eNpcEntityMultiSelect.vue'
import Icon from '@/components/common/Icon.vue'
import { toast } from '@/components/common/toast'

const props = defineProps<{
  npc: Pf2eNpc | null
  worldId: string
  uid: string
  worldEntities: Entity[]
  worldCustomTypes: CustomType[]
  canUndoAgent: boolean
  dirty: boolean
  saving: boolean
}>()

const emit = defineEmits<{
  (e: 'createNew', generatedNpc: Pf2eNpc, summary: string, portraitArtFile: File | null, tokenArtFile: File | null): void
  (e: 'applyEdit', nextNpc: Pf2eNpc, summary: string): void
  (e: 'closeNpc'): void
  (e: 'undoAgent'): void
  (e: 'saveNpc'): void
}>()

type PanelTab = 'run' | 'prompt' | 'settings'
const tab = ref<PanelTab>('run')

const config = ref<AgentConfig>(loadAgentConfig())
const showKey = ref(false)
const testing = ref(false)
const testResult = ref<{ ok: boolean; text: string } | null>(null)
const loadingModels = ref(false)
const discoveredModels = ref<string[]>([])
const customPacks = ref<CustomFoundryPackSnapshot | null>(loadCustomFoundrySnapshot())
let testAbort: AbortController | null = null

const defaultPrompt = ref(DEFAULT_PF2E_NPC_SYSTEM_PROMPT)
const savingPrompt = ref(false)

// Prompt, setting context entities & optional image attachment (when creating new NPC)
const userPrompt = ref('')
const extraInstruction = ref('')
const showExtra = ref(false)
const includeArt = ref(true)
const includeExistingData = ref(true)
const contextEntityIds = ref<string[]>([])

const attachedFile = ref<File | null>(null)
const attachedPreviewUrl = ref<string | null>(null)
const saveArtAsPortrait = ref(true)
const autoCreateToken = ref(true)
const dragOver = ref(false)

// Execution state
const running = ref(false)
const steps = ref<AgentStepLog[]>([])
const runError = ref<string | null>(null)
const lastResult = ref<{ res: AgentRunResult; action: 'created' | 'edited'; npcName: string } | null>(null)
let abortCtrl: AbortController | null = null

const isEditMode = computed(() => props.npc !== null)
const isFreshOpenNpc = computed(
  () =>
    props.npc !== null
    && props.npc.strikes.length === 0
    && props.npc.abilities.length === 0
    && props.npc.spellcasting.length === 0,
)

const openNpcArtId = computed(() => (props.npc ? props.npc.portraitImageId || props.npc.tokenImageId || null : null))
const openNpcHasData = computed(() =>
  Boolean(
    props.npc
      && (props.npc.entityId
        || props.npc.blurb?.trim()
        || props.npc.publicNotes?.trim()
        || props.npc.privateNotes?.trim()),
  ),
)

// Exclude the currently open NPC's own linked Wiki entity from the extra context picker to avoid duplication
const selectableContextEntities = computed(() => {
  const selfEid = props.npc?.entityId
  return selfEid ? props.worldEntities.filter((e) => e.id !== selfEid) : props.worldEntities
})

onMounted(async () => {
  defaultPrompt.value = await loadDefaultSystemPrompt()
  if (!config.value.apiKey.trim()) tab.value = 'settings'
})

function setAttachedImage(file: File | null) {
  if (attachedPreviewUrl.value) {
    URL.revokeObjectURL(attachedPreviewUrl.value)
    attachedPreviewUrl.value = null
  }
  attachedFile.value = file
  if (file) {
    attachedPreviewUrl.value = URL.createObjectURL(file)
  }
}

function onPickAttachedImage(ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!file.type.startsWith('image/')) {
    toast.error('Выберите файл изображения (PNG, JPG, WebP)')
    return
  }
  setAttachedImage(file)
}

function onDropImage(ev: DragEvent) {
  dragOver.value = false
  if (running.value || isEditMode.value) return
  const file = ev.dataTransfer?.files?.[0]
  if (file && file.type.startsWith('image/')) {
    setAttachedImage(file)
  }
}

function onPasteInWidget(ev: ClipboardEvent) {
  if (running.value || isEditMode.value) return
  const items = ev.clipboardData?.items
  if (!items) return
  for (const item of Array.from(items)) {
    if (item.type.startsWith('image/')) {
      const f = item.getAsFile()
      if (f) {
        setAttachedImage(f)
        toast.info('Изображение приложено из буфера обмена')
        break
      }
    }
  }
}

watch(
  () => [props.npc?.id ?? '', props.worldId] as const,
  ([newId, newWid], [oldId, oldWid]) => {
    if (newWid !== oldWid) {
      contextEntityIds.value = []
      setAttachedImage(null)
      lastResult.value = null
      steps.value = []
      runError.value = null
    } else if (newId !== oldId) {
      runError.value = null
      if (newId && props.npc?.entityId) {
        contextEntityIds.value = contextEntityIds.value.filter((id) => id !== props.npc?.entityId)
      }
    }
    includeArt.value = Boolean(openNpcArtId.value)
    includeExistingData.value = openNpcHasData.value
  },
)

onBeforeUnmount(() => {
  abortCtrl?.abort()
  testAbort?.abort()
  if (attachedPreviewUrl.value) URL.revokeObjectURL(attachedPreviewUrl.value)
})

function onChangeProvider(p: AgentProvider) {
  config.value.provider = p
  const presets = PROVIDER_MODEL_PRESETS[p]
  if (presets.length && !presets.some((x) => x.id === config.value.model)) {
    config.value.model = presets[0].id
  }
  saveAgentConfig(config.value)
  testResult.value = null
}

function onConfigChange() {
  saveAgentConfig(config.value)
  testResult.value = null
}

async function onTestConnection() {
  saveAgentConfig(config.value)
  testAbort?.abort()
  testAbort = new AbortController()
  testing.value = true
  testResult.value = null
  try {
    const res = await testAgentConnection(config.value, testAbort.signal)
    testResult.value = { ok: true, text: `Подключение успешно (${res.latencyMs} мс): «${res.reply}»` }
  } catch (e: any) {
    if (e?.name === 'AbortError') testResult.value = { ok: false, text: 'Проверка отменена.' }
    else testResult.value = { ok: false, text: e?.message ?? String(e) }
  } finally {
    testing.value = false
    testAbort = null
  }
}

function onCancelTest() {
  testAbort?.abort()
}

async function onFetchModels() {
  saveAgentConfig(config.value)
  loadingModels.value = true
  testResult.value = null
  try {
    const list = await listProviderModels(config.value)
    discoveredModels.value = list
    if (!list.length) testResult.value = { ok: false, text: 'Список моделей пуст.' }
    else testResult.value = { ok: true, text: `Найдено моделей: ${list.length}. Нажмите на нужную ниже.` }
  } catch (e: any) {
    testResult.value = { ok: false, text: e?.message ?? String(e) }
  } finally {
    loadingModels.value = false
  }
}

async function onUploadCustomPacks(ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const parsed = JSON.parse(await file.text())
    const saved = saveCustomFoundrySnapshot(parsed)
    customPacks.value = saved
    const c = saved.counts
    toast.success(`Слепок паков загружен (паков: ${saved.packs.length} — спос.: ${c.abilities}, закл.: ${c.spells}, предм.: ${c.equipment})`)
  } catch (e: any) {
    toast.error(e?.message ?? 'Не удалось прочитать файл слепка паков Foundry')
  }
}

function onClearCustomPacks() {
  clearCustomFoundrySnapshot()
  customPacks.value = null
  toast.info('Слепок кастомных паков Foundry удалён')
}

async function onSavePrompt() {
  savingPrompt.value = true
  try {
    await saveDefaultSystemPrompt(defaultPrompt.value)
    toast.success('Дефолтная инструкция агента сохранена')
  } catch (e: any) {
    toast.error('Не удалось сохранить в облако (сохранено локально): ' + (e?.message ?? e))
  } finally {
    savingPrompt.value = false
  }
}

function onResetPrompt() {
  if (!confirm('Сбросить системную инструкцию к стандартному шаблону PF2e Remaster?')) return
  defaultPrompt.value = DEFAULT_PF2E_NPC_SYSTEM_PROMPT
  void saveDefaultSystemPrompt(defaultPrompt.value).catch(() => {})
  toast.info('Инструкция сброшена к стандартной')
}

async function onRun() {
  if (!config.value.apiKey.trim()) {
    tab.value = 'settings'
    toast.error('Сначала укажите API-ключ во вкладке «API»')
    return
  }
  if (!props.worldId) {
    toast.error('Выберите мир в верхней панели')
    return
  }
  if (!userPrompt.value.trim()) {
    toast.error('Опишите, какого NPC создать или что изменить')
    return
  }

  saveAgentConfig(config.value)
  running.value = true
  runError.value = null
  lastResult.value = null
  steps.value = []
  abortCtrl = new AbortController()

  const wasOpenNpc = props.npc
  const targetNpc: Pf2eNpc = wasOpenNpc
    ? wasOpenNpc
    : createDefaultPf2eNpc({
        id: 'new_agent_draft',
        worldId: props.worldId,
        uid: props.uid,
        name: 'Новый NPC',
        level: 1,
        entityId: null,
      })

  const runMode = !wasOpenNpc || isFreshOpenNpc.value ? 'create' : 'edit'
  const currentArtFile = !wasOpenNpc ? attachedFile.value : null

  try {
    const res = await runPf2eNpcAgent({
      config: config.value,
      systemPrompt: defaultPrompt.value,
      userPrompt: userPrompt.value,
      extraInstruction: extraInstruction.value,
      mode: runMode,
      currentNpc: targetNpc,
      uid: props.uid,
      includeArt: wasOpenNpc ? includeArt.value && Boolean(openNpcArtId.value) : Boolean(currentArtFile),
      includeExistingData: wasOpenNpc ? includeExistingData.value && openNpcHasData.value : false,
      contextEntityIds: contextEntityIds.value,
      worldCustomTypes: props.worldCustomTypes,
      attachedImageFile: currentArtFile,
      signal: abortCtrl.signal,
      onStep: (st) => {
        steps.value = [...steps.value, st]
      },
    })

    if (!wasOpenNpc) {
      const carryPortrait = currentArtFile && saveArtAsPortrait.value ? currentArtFile : null
      const carryToken = currentArtFile && autoCreateToken.value ? currentArtFile : null
      lastResult.value = { res, action: 'created', npcName: res.npc.name }
      emit('createNew', res.npc, res.summary, carryPortrait, carryToken)
      setAttachedImage(null)
    } else {
      lastResult.value = { res, action: 'edited', npcName: res.npc.name }
      emit('applyEdit', res.npc, res.summary)
    }
    userPrompt.value = ''
  } catch (e: any) {
    if (e?.name === 'AbortError') runError.value = 'Запрос отменён.'
    else runError.value = e?.message ?? String(e)
  } finally {
    running.value = false
    abortCtrl = null
  }
}

function onCancel() {
  abortCtrl?.abort()
}

const providerLabel = computed(() =>
  config.value.provider === 'gemini'
    ? 'Gemini'
    : config.value.provider === 'openrouter'
      ? 'OpenRouter'
      : 'Прокси',
)
</script>

<template>
  <aside class="ag-panel" aria-label="Виджет ИИ-агента PF2e NPC" @paste="onPasteInWidget">
    <!-- Widget Header -->
    <div class="ag-head">
      <div class="ag-title-row">
        <span class="ag-logo"><Icon name="sparkles" :size="15" /></span>
        <div class="ag-title-text">
          <strong>ИИ-агент PF2e</strong>
          <span class="ag-model-sub truncate">{{ providerLabel }} · {{ config.model || 'модель не задана' }}</span>
        </div>
        <div class="ag-tabs">
          <button type="button" class="ag-tab" :class="{ active: tab === 'run' }" @click="tab = 'run'">
            <Icon name="wand2" :size="13" /> Агент
          </button>
          <button type="button" class="ag-tab" :class="{ active: tab === 'prompt' }" @click="tab = 'prompt'">
            <Icon name="file-text" :size="13" /> Промпт
          </button>
          <button type="button" class="ag-tab" :class="{ active: tab === 'settings' }" @click="tab = 'settings'">
            <Icon name="settings" :size="13" /> API
            <span v-if="!config.apiKey.trim()" class="dot-warn" title="Не задан API-ключ" />
          </button>
        </div>
      </div>
    </div>

    <!-- TAB 1: AGENT WORKSPACE -->
    <div v-if="tab === 'run'" class="ag-body">
      <!-- Dynamic automatic mode indicator -->
      <div class="mode-card" :class="isEditMode ? 'mode-edit' : 'mode-create'">
        <div class="mode-top">
          <span class="mode-pill">
            <Icon :name="isEditMode ? 'pencil' : 'sparkles'" :size="13" />
            {{ isEditMode ? (isFreshOpenNpc ? 'Заполнение открытого NPC' : 'Редактирование открытого NPC') : 'Создание нового NPC' }}
          </span>
          <button
            v-if="isEditMode"
            type="button"
            class="mode-switch-btn"
            :disabled="running"
            title="Закрыть текущего NPC, чтобы агент создал нового с нуля"
            @click="emit('closeNpc')"
          >
            <Icon name="plus" :size="12" /> Новый NPC
          </button>
        </div>
        <div v-if="npc" class="mode-target">
          <b class="truncate">{{ npc.name }}</b>
          <span class="lvl-tag">ур. {{ npc.level }}</span>
        </div>
        <div v-else class="muted small">
          Персонаж не выбран — агент создаст нового NPC и сразу откроет его в редакторе.
        </div>
      </div>

      <!-- Missing API key notice -->
      <div v-if="!config.apiKey.trim()" class="warn-banner">
        <Icon name="key-round" :size="15" />
        <span class="grow small">Укажите API-ключ во вкладке <b>API</b>.</span>
        <button type="button" class="btn btn-primary btn-sm" @click="tab = 'settings'">Настроить</button>
      </div>

      <!-- Open NPC's own art & Wiki lore context (edit mode) -->
      <div v-if="isEditMode && (openNpcArtId || openNpcHasData)" class="ctx-bar">
        <div v-if="openNpcArtId" class="ctx-thumb">
          <Pf2eNpcWorldImg :wid="worldId" :uid="uid" :image-id="openNpcArtId" variant="thumb" :alt="npc?.name || ''" />
        </div>
        <div class="ctx-checks">
          <label v-if="openNpcArtId" class="check small">
            <input v-model="includeArt" type="checkbox" :disabled="running" />
            <span>Анализировать арт «{{ npc?.name }}» (внешность, броня, оружие)</span>
          </label>
          <label v-if="openNpcHasData" class="check small">
            <input v-model="includeExistingData" type="checkbox" :disabled="running" />
            <span>Учитывать лор и данные «{{ npc?.name }}» из Вики</span>
          </label>
        </div>
      </div>

      <!-- Image attachment (when NO NPC is selected / Create New mode) -->
      <div
        v-if="!isEditMode"
        class="art-attach"
        :class="{ over: dragOver }"
        @dragover.prevent="dragOver = true"
        @dragleave.prevent="dragOver = false"
        @drop.prevent="onDropImage"
      >
        <template v-if="attachedFile && attachedPreviewUrl">
          <div class="art-attached-row">
            <img :src="attachedPreviewUrl" alt="Арт референс" class="art-attached-thumb" />
            <div class="art-attached-meta">
              <div class="art-attached-name truncate">{{ attachedFile.name }}</div>
              <div class="muted" style="font-size: 11px">
                {{ Math.max(1, Math.round(attachedFile.size / 1024)) }} КБ · модель проанализирует внешность и снаряжение
              </div>
              <label class="check small" style="margin-top: 3px">
                <input v-model="saveArtAsPortrait" type="checkbox" :disabled="running" />
                <span>Сохранить как портрет нового NPC</span>
              </label>
              <label class="check small">
                <input v-model="autoCreateToken" type="checkbox" :disabled="running" />
                <span>Сразу создать токен (без ИИ, с вылетом деталей)</span>
              </label>
            </div>
            <button type="button" class="icon-btn" :disabled="running" title="Убрать изображение" @click="setAttachedImage(null)">
              <Icon name="x" :size="14" />
            </button>
          </div>
        </template>
        <template v-else>
          <label class="art-drop-btn" :class="{ disabled: running }">
            <Icon name="image" :size="15" />
            <span>Приложить арт / референс (или вставьте Ctrl+V / перетащите)</span>
            <input type="file" accept="image/*" style="display: none" :disabled="running" @change="onPickAttachedImage" />
          </label>
        </template>
      </div>

      <!-- Setting Context Multi-Select with removable blocks (ALWAYS available: create AND edit!) -->
      <Pf2eNpcEntityMultiSelect
        v-model="contextEntityIds"
        :entities="selectableContextEntities"
        :custom-types="worldCustomTypes"
        :disabled="running"
      />

      <!-- Prompt textarea -->
      <label class="field">
        <span class="lbl">
          {{ !isEditMode ? 'Запрос для создания нового NPC' : isFreshOpenNpc ? 'Каким должен быть этот NPC?' : 'Что изменить в этом NPC?' }}
        </span>
        <textarea
          v-model="userPrompt"
          class="input ag-prompt"
          rows="7"
          :disabled="running"
          :placeholder="
            !isEditMode
              ? 'Опишите уровень, роль, стиль боя, особенности или связь с выбранными сущностями сеттинга…'
              : isFreshOpenNpc
                ? 'Опишите уровень, боевую роль и желаемые механики на основе описания и арта…'
                : 'Опишите правки: изменить уровень, способности, удары, заклинания, лор…'
          "
          @keydown.ctrl.enter.prevent="onRun"
        />
      </label>

      <!-- Per-request extra instruction -->
      <div>
        <button type="button" class="extra-toggle" @click="showExtra = !showExtra">
          <Icon :name="showExtra ? 'chevron-down' : 'chevron-right'" :size="13" />
          <span>Доп. инструкция на этот запрос</span>
          <span v-if="extraInstruction.trim()" class="mini-dot" />
        </button>
        <textarea
          v-if="showExtra"
          v-model="extraInstruction"
          class="input"
          style="margin-top: 5px; font-size: 12.5px"
          rows="3"
          :disabled="running"
          placeholder="Разовые ограничения поверх базовой инструкции (например: это босс; без магии; упор на скрытность)…"
        />
      </div>

      <!-- Run / Stop buttons -->
      <div class="run-row">
        <button type="button" class="btn btn-primary grow" :disabled="running || !userPrompt.trim() || !worldId" @click="onRun">
          <Icon :name="running ? 'refresh-cw' : 'sparkles'" :size="14" :class="{ spin: running }" />
          {{
            running
              ? 'Агент собирает NPC…'
              : !isEditMode
                ? 'Создать нового NPC'
                : isFreshOpenNpc
                  ? 'Сгенерировать статы'
                  : 'Применить правки ИИ'
          }}
        </button>
        <button v-if="running" type="button" class="btn btn-danger-soft" title="Остановить запрос" @click="onCancel">
          <Icon name="x" :size="14" />
        </button>
      </div>
      <div class="muted" style="font-size: 11px; text-align: right; margin-top: -4px">Ctrl + Enter — запуск</div>

      <!-- Error box -->
      <div v-if="runError" class="err-box">
        <Icon name="triangle-alert" :size="15" />
        <span>{{ runError }}</span>
      </div>

      <!-- Last result summary card -->
      <div v-if="lastResult" class="res-card">
        <div class="res-head">
          <Icon name="circle-check" :size="14" style="color: #36c97d; flex-shrink: 0" />
          <b class="truncate grow">
            {{ lastResult.action === 'created' ? 'Создан:' : 'Обновлён:' }} {{ lastResult.npcName }}
          </b>
          <span class="mini-badge">UUID: {{ lastResult.res.reusedUuidsCount }}</span>
        </div>
        <p class="res-summary">{{ lastResult.res.summary }}</p>
        <div class="res-stats">
          КБ <b>{{ lastResult.res.npc.ac.value }}</b> ·
          ХП <b>{{ lastResult.res.npc.hp.max }}</b> ·
          СпБ {{ signedMod(lastResult.res.npc.saves.fortitude.value) }}/{{ signedMod(lastResult.res.npc.saves.reflex.value) }}/{{ signedMod(lastResult.res.npc.saves.will.value) }}
          <span v-if="lastResult.res.usage.outputTokens" class="muted"> · {{ (lastResult.res.usage.durationMs / 1000).toFixed(1) }}с</span>
        </div>
        <div v-if="lastResult.action === 'edited' && isEditMode" class="res-actions">
          <button v-if="dirty" type="button" class="btn btn-primary btn-sm" :disabled="saving" @click="emit('saveNpc')">
            <Icon name="save" :size="13" /> Сохранить
          </button>
          <button v-if="canUndoAgent" type="button" class="btn btn-sm" @click="emit('undoAgent')">
            <Icon name="undo2" :size="13" /> Откатить
          </button>
        </div>
      </div>

      <!-- Live tool-calling progress log -->
      <div v-if="steps.length" class="steps-box">
        <div class="steps-head">
          <span>Ход работы ({{ steps.length }})</span>
          <button v-if="!running" type="button" class="steps-clear" @click="steps = []">Очистить</button>
        </div>
        <div class="steps-list">
          <div v-for="s in steps" :key="s.id" class="step-row" :class="'step-' + s.kind">
            <Icon
              :name="s.kind === 'tool' ? 'search' : s.kind === 'result' ? 'circle-check' : s.kind === 'warn' ? 'triangle-alert' : 'activity'"
              :size="12"
            />
            <div class="step-body">
              <div class="step-title">{{ s.title }}</div>
              <div v-if="s.detail" class="muted" style="font-size: 11px">{{ s.detail }}</div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- TAB 2: EDIT DEFAULT SYSTEM PROMPT -->
    <div v-else-if="tab === 'prompt'" class="ag-body">
      <p class="muted small" style="margin: 0">
        Базовая системная инструкция отправляется при каждом запросе и синхронизируется в админ-настройках.
      </p>
      <textarea
        v-model="defaultPrompt"
        class="input"
        style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; line-height: 1.42; min-height: 360px"
        rows="18"
      />
      <div class="row gap-sm wrap">
        <button type="button" class="btn btn-primary btn-sm grow" :disabled="savingPrompt" @click="onSavePrompt">
          <Icon name="save" :size="13" /> {{ savingPrompt ? 'Сохранение…' : 'Сохранить шаблон' }}
        </button>
        <button type="button" class="btn btn-sm" title="Сбросить к стандартной инструкции PF2e Remaster" @click="onResetPrompt">
          <Icon name="rotate-ccw" :size="13" /> Сброс
        </button>
      </div>
    </div>

    <!-- TAB 3: API, MODEL & CUSTOM FOUNDRY PACKS -->
    <div v-else class="ag-body">
      <div class="info-banner small">
        <Icon name="lock" :size="14" />
        <span>Ключ хранится <b>только в вашем браузере</b> (localStorage).</span>
      </div>

      <div class="field">
        <span class="lbl">Провайдер</span>
        <div class="seg">
          <button type="button" class="seg-btn" :class="{ active: config.provider === 'gemini' }" @click="onChangeProvider('gemini')">Gemini</button>
          <button type="button" class="seg-btn" :class="{ active: config.provider === 'openrouter' }" @click="onChangeProvider('openrouter')">OpenRouter</button>
          <button type="button" class="seg-btn" :class="{ active: config.provider === 'custom' }" @click="onChangeProvider('custom')">Прокси</button>
        </div>
      </div>

      <label class="field">
        <span class="lbl">Модель</span>
        <input v-model="config.model" class="input input-sm" placeholder="gemini-4-hydrogen" @change="onConfigChange" />
        <div class="presets-row">
          <button
            v-for="p in PROVIDER_MODEL_PRESETS[config.provider]"
            :key="p.id"
            type="button"
            class="preset-chip"
            @click="config.model = p.id; onConfigChange()"
          >
            {{ p.id }}
          </button>
        </div>
      </label>

      <label class="field">
        <span class="lbl">API-ключ</span>
        <div class="row gap-xs">
          <input
            v-model="config.apiKey"
            :type="showKey ? 'text' : 'password'"
            class="input input-sm grow"
            :placeholder="config.provider === 'gemini' ? 'AIza…' : 'sk-or-v1-…'"
            autocomplete="off"
            @change="onConfigChange"
          />
          <button type="button" class="btn btn-sm" @click="showKey = !showKey">
            <Icon :name="showKey ? 'eye-off' : 'eye'" :size="13" />
          </button>
        </div>
      </label>

      <label v-if="config.provider === 'custom' || config.provider === 'gemini'" class="field">
        <span class="lbl">{{ config.provider === 'custom' ? 'Базовый URL прокси' : 'Прокси URL (опционально)' }}</span>
        <input
          v-model="config.customBaseUrl"
          class="input input-sm"
          :placeholder="config.provider === 'custom' ? 'https://my-proxy.workers.dev/v1' : 'https://generativelanguage.googleapis.com'"
          @change="onConfigChange"
        />
      </label>

      <div class="grid-3">
        <label class="field">
          <span class="lbl">Thinking</span>
          <select v-model="config.thinkingLevel" class="input input-sm" @change="onConfigChange">
            <option value="auto">Авто</option>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </select>
        </label>
        <label class="field">
          <span class="lbl">Темп.</span>
          <input v-model.number="config.temperature" type="number" min="0" max="1.2" step="0.05" class="input input-sm" @change="onConfigChange" />
        </label>
        <label class="field">
          <span class="lbl">Шаги</span>
          <input v-model.number="config.maxToolRounds" type="number" min="2" max="12" class="input input-sm" @change="onConfigChange" />
        </label>
      </div>

      <div class="row gap-xs wrap">
        <button type="button" class="btn btn-primary btn-sm" :disabled="testing || !config.apiKey.trim()" @click="onTestConnection">
          <Icon :name="testing ? 'refresh-cw' : 'wifi'" :size="13" :class="{ spin: testing }" />
          {{ testing ? 'Проверка…' : 'Проверить' }}
        </button>
        <button v-if="testing" type="button" class="btn btn-sm btn-danger-soft" @click="onCancelTest">Отмена</button>
        <button type="button" class="btn btn-sm" :disabled="loadingModels || !config.apiKey.trim()" @click="onFetchModels">
          <Icon name="list" :size="13" /> {{ loadingModels ? '…' : 'Модели ключа' }}
        </button>
      </div>

      <div v-if="discoveredModels.length" class="models-list">
        <button
          v-for="mid in discoveredModels"
          :key="mid"
          type="button"
          class="preset-chip"
          @click="config.model = mid; onConfigChange()"
        >
          {{ mid }}
        </button>
      </div>

      <div v-if="testResult" class="test-box" :class="testResult.ok ? 'ok' : 'fail'">
        <Icon :name="testResult.ok ? 'circle-check' : 'triangle-alert'" :size="14" />
        <span>{{ testResult.text }}</span>
      </div>

      <!-- Custom Foundry Compendium Snapshot -->
      <div class="packs-card">
        <div class="row gap-xs wrap">
          <strong class="small grow"><Icon name="database" :size="13" style="vertical-align: -2px; margin-right: 4px" />Паки Foundry (UUID)</strong>
          <label class="btn btn-sm" style="cursor: pointer">
            <Icon name="upload" :size="12" /> .json
            <input type="file" accept=".json,application/json" style="display: none" @change="onUploadCustomPacks" />
          </label>
          <button v-if="customPacks" type="button" class="btn btn-sm btn-danger-soft" title="Очистить слепок" @click="onClearCustomPacks">
            <Icon name="trash2" :size="12" />
          </button>
        </div>
        <p v-if="!customPacks" class="muted" style="margin: 4px 0 0; font-size: 11.5px; line-height: 1.4">
          Базовые UUID PF2e 6.12.4 уже встроены. Для хоумбрю-модулей выгрузите слепок в Foundry (<b>Вики → NPC PF2e → Слепок паков</b>) и загрузите сюда.
        </p>
        <div v-else style="margin-top: 4px; font-size: 11.5px; line-height: 1.4">
          Паков: <b>{{ customPacks.packs.length }}</b> · спос.: <b>{{ customPacks.counts.abilities }}</b>, закл.: <b>{{ customPacks.counts.spells }}</b>, предм.: <b>{{ customPacks.counts.equipment }}</b>
        </div>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.ag-panel {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  position: sticky;
  top: 66px;
  min-height: calc(100vh - 132px);
  max-height: calc(100vh - 82px);
}
.ag-panel :deep(.gap-xs) { gap: 6px; }

.ag-head {
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--surface-2);
  flex-shrink: 0;
}
.ag-title-row { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; }
.ag-logo {
  width: 28px; height: 28px; border-radius: 8px; flex-shrink: 0;
  display: inline-flex; align-items: center; justify-content: center;
  background: linear-gradient(135deg, var(--accent), color-mix(in srgb, var(--info) 70%, var(--accent)));
  color: var(--accent-fg);
}
.ag-title-text { display: flex; flex-direction: column; min-width: 0; flex: 1; line-height: 1.2; }
.ag-title-text strong { font-size: 14px; }
.ag-model-sub { font-size: 11px; color: var(--text-muted); }

.ag-tabs { display: flex; gap: 4px; flex-shrink: 0; }
.ag-tab {
  position: relative;
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  padding: 5px 8px; border-radius: 7px; border: 1px solid var(--border);
  background: var(--surface); color: var(--text-muted); font-size: 12px; cursor: pointer;
}
.ag-tab:hover { color: var(--text); }
.ag-tab.active {
  background: color-mix(in srgb, var(--accent) 18%, var(--surface));
  border-color: var(--accent); color: var(--accent); font-weight: 700;
}
.dot-warn { width: 6px; height: 6px; border-radius: 50%; background: #f59e0b; }

.ag-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 13px;
}

.mode-card {
  padding: 9px 11px;
  border-radius: 9px;
  border: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.mode-create {
  background: color-mix(in srgb, #2ca96a 10%, var(--surface-2));
  border-color: color-mix(in srgb, #2ca96a 45%, var(--border));
}
.mode-edit {
  background: color-mix(in srgb, var(--accent) 10%, var(--surface-2));
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
}
.mode-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.mode-pill {
  display: inline-flex; align-items: center; gap: 5px;
  font-size: 12px; font-weight: 700;
}
.mode-create .mode-pill { color: #4ade80; }
.mode-edit .mode-pill { color: var(--accent); }
.mode-switch-btn {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 3px 8px; border-radius: 6px; font-size: 11.5px; font-weight: 600;
  border: 1px solid var(--border); background: var(--surface); color: var(--text);
  cursor: pointer;
}
.mode-switch-btn:hover:not(:disabled) { border-color: var(--accent); color: var(--accent); }
.mode-target { display: flex; align-items: center; gap: 7px; font-size: 13.5px; min-width: 0; }
.lvl-tag {
  font-size: 11px; font-weight: 700; padding: 0 6px; border-radius: 99px;
  background: var(--surface); border: 1px solid var(--border); color: var(--text-muted); flex-shrink: 0;
}

.ctx-bar {
  display: flex; align-items: center; gap: 9px;
  padding: 8px 10px; border-radius: 9px;
  background: var(--surface-2); border: 1px solid var(--border);
}
.ctx-thumb {
  width: 38px; height: 46px; border-radius: 6px; overflow: hidden; flex-shrink: 0;
  border: 1px solid var(--border); background: var(--surface);
}
.ctx-thumb img { width: 100%; height: 100%; object-fit: cover; }
.ctx-checks { display: flex; flex-direction: column; gap: 4px; min-width: 0; }

/* Image Attachment in Create Mode */
.art-attach {
  border: 1px dashed var(--border);
  border-radius: 9px;
  background: var(--surface-2);
  padding: 8px 10px;
  transition: border-color 0.14s, background 0.14s;
}
.art-attach.over {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, var(--surface-2));
}
.art-drop-btn {
  display: flex; align-items: center; justify-content: center; gap: 8px;
  padding: 6px 4px; cursor: pointer;
  color: var(--text-muted); font-size: 12.5px; text-align: center;
}
.art-drop-btn:hover { color: var(--accent); }
.art-drop-btn.disabled { opacity: 0.5; pointer-events: none; }
.art-attached-row { display: flex; align-items: center; gap: 10px; }
.art-attached-thumb {
  width: 50px; height: 62px; border-radius: 7px; object-fit: cover; flex-shrink: 0;
  border: 1px solid var(--border); background: var(--surface);
}
.art-attached-meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.art-attached-name { font-size: 12.5px; font-weight: 600; }

.ag-prompt { font-size: 13.5px; line-height: 1.52; resize: vertical; min-height: 165px; }

.extra-toggle {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 0; border: none; background: transparent;
  color: var(--text-muted); font-size: 12px; cursor: pointer;
}
.extra-toggle:hover { color: var(--text); }
.mini-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--accent); }

.run-row { display: flex; align-items: center; gap: 6px; }

.warn-banner, .info-banner {
  display: flex; align-items: center; gap: 7px;
  padding: 8px 10px; border-radius: 8px;
  background: rgba(245, 158, 11, 0.12); border: 1px solid rgba(245, 158, 11, 0.45);
}
.info-banner { background: var(--surface-2); border-color: var(--border); }

.err-box {
  display: flex; align-items: flex-start; gap: 7px;
  padding: 8px 10px; border-radius: 8px; font-size: 12px; line-height: 1.4;
  background: rgba(239, 68, 68, 0.12); border: 1px solid rgba(239, 68, 68, 0.45); color: #fca5a5;
}

.res-card {
  padding: 9px 11px; border-radius: 9px;
  background: color-mix(in srgb, #2ca96a 8%, var(--surface-2));
  border: 1px solid color-mix(in srgb, #2ca96a 42%, var(--border));
  display: flex; flex-direction: column; gap: 5px;
}
.res-head { display: flex; align-items: center; gap: 6px; font-size: 13px; }
.mini-badge {
  font-size: 10.5px; padding: 1px 6px; border-radius: 99px;
  background: var(--surface); border: 1px solid var(--border); color: var(--text-muted); flex-shrink: 0;
}
.res-summary { margin: 0; font-size: 12.5px; line-height: 1.44; color: var(--text); }
.res-stats { font-size: 11.5px; padding: 5px 8px; border-radius: 6px; background: var(--surface); border: 1px solid var(--border); }
.res-actions { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 2px; }

.steps-box {
  padding: 8px 10px; border-radius: 8px;
  background: var(--surface-2); border: 1px solid var(--border);
}
.steps-head {
  display: flex; align-items: center; justify-content: space-between;
  font-size: 11.5px; font-weight: 700; color: var(--text-muted); margin-bottom: 5px;
}
.steps-clear { border: none; background: transparent; color: var(--text-muted); font-size: 11px; cursor: pointer; }
.steps-clear:hover { color: var(--text); }
.steps-list { display: flex; flex-direction: column; gap: 5px; max-height: 260px; overflow-y: auto; }
.step-row { display: flex; align-items: flex-start; gap: 5px; font-size: 11.5px; line-height: 1.35; }
.step-row > :first-child { margin-top: 2px; flex-shrink: 0; }
.step-body { min-width: 0; }
.step-tool { color: var(--accent); }
.step-result { color: #36c97d; font-weight: 600; }
.step-warn { color: #f5b942; }
.step-title { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; word-break: break-word; }

.seg { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--surface-2); }
.seg-btn {
  padding: 5px 6px; border: none; background: transparent; color: var(--text-muted);
  font-size: 12px; cursor: pointer;
}
.seg-btn.active { background: var(--accent); color: var(--accent-fg); font-weight: 700; }

.presets-row { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
.preset-chip {
  padding: 2px 7px; border-radius: 99px; font-size: 11px;
  border: 1px solid var(--border); background: var(--surface-2); color: var(--text-muted);
  cursor: pointer;
}
.preset-chip:hover { border-color: var(--accent); color: var(--accent); }
.models-list {
  display: flex; flex-wrap: wrap; gap: 4px;
  max-height: 100px; overflow-y: auto; padding: 6px;
  border: 1px solid var(--border); border-radius: 8px; background: var(--surface-2);
}
.test-box { display: flex; align-items: flex-start; gap: 7px; padding: 7px 9px; border-radius: 8px; font-size: 12px; line-height: 1.35; }
.test-box.ok { background: rgba(44, 169, 106, 0.14); border: 1px solid rgba(44, 169, 106, 0.45); color: #4ade80; }
.test-box.fail { background: rgba(239, 68, 68, 0.12); border: 1px solid rgba(239, 68, 68, 0.45); color: #fca5a5; }
.packs-card {
  padding: 8px 10px; border-radius: 8px;
  background: var(--surface-2); border: 1px solid var(--border);
}

.field { display: flex; flex-direction: column; gap: 3px; }
.lbl { font-size: 11.5px; font-weight: 600; color: var(--text-muted); }
.grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.btn-danger-soft { color: #f87171; border-color: rgba(239, 68, 68, 0.35); }
.spin { animation: agSpin 0.9s linear infinite; }
@keyframes agSpin { to { transform: rotate(360deg); } }

@media (max-width: 1040px) {
  .ag-panel { position: static; min-height: 0; max-height: none; }
}
</style>
