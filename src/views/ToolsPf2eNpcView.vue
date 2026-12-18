<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSession } from '@/stores/session'
import { isServiceAdmin, listWorlds } from '@/data/admin'
import {
  createPf2eNpcWithCharacter,
  deletePf2eNpc,
  listWorldCharacters,
  readCharacterWikiData,
  savePf2eNpc,
  syncNpcToLinkedCharacter,
  watchWorldPf2eNpcs,
} from '@/data/pf2eNpcs'
import {
  ensureNpcMeta,
  glossaryAbilityToNpcAbility,
  referenceNpcToPatch,
  usePf2eNpcCatalog,
  type Pf2eGlossaryAbility,
  type Pf2eReferenceNpc,
} from '@/data/pf2eNpcCatalog'
import type { Pf2eNpc } from '@/model/pf2eNpc'
import type { Entity, World } from '@/model/types'
import type { Pf2eItemIndex, Pf2eSpellIndex } from '@/model/pf2e'
import type { TableKey } from '@/data/pf2eNpcTables'
import { buildFoundryActorExportJson } from '@/data/pf2eNpcFoundry'
import { randomId } from '@/data/util'
import Pf2eNpcEditor from '@/components/pf2eNpc/Pf2eNpcEditor.vue'
import Pf2eNpcStatblockPreview from '@/components/pf2eNpc/Pf2eNpcStatblockPreview.vue'
import Pf2eNpcTablesModal, { type TablePickPayload } from '@/components/pf2eNpc/Pf2eNpcTablesModal.vue'
import Pf2eNpcGlossaryModal, { type BrowserTab } from '@/components/pf2eNpc/Pf2eNpcGlossaryModal.vue'
import Pf2eNpcAgentModal from '@/components/pf2eNpc/Pf2eNpcAgentModal.vue'
import Pf2eNpcWorldImg from '@/components/pf2eNpc/Pf2eNpcWorldImg.vue'
import Icon from '@/components/common/Icon.vue'
import { toast } from '@/components/common/toast'

const session = useSession()
const route = useRoute()
const router = useRouter()
const npcCat = usePf2eNpcCatalog()

const isAdmin = computed(() => isServiceAdmin(session.user?.uid))
const uid = computed(() => session.user?.uid ?? '')

const worlds = ref<World[]>([])
const loadingWorlds = ref(false)
const selectedWid = ref<string>('')
const npcs = ref<Pf2eNpc[]>([])
const worldChars = ref<Entity[]>([])
const selectedNpcId = ref<string>('')
const draft = ref<Pf2eNpc | null>(null)
const dirty = ref(false)
const saving = ref(false)
const search = ref('')
const showPreview = ref(true)

// New NPC dialog
const createOpen = ref(false)
const newName = ref('')
const newLevel = ref(1)
const newExistingCharId = ref('')
const creating = ref(false)

// Modals
const tablesOpen = ref(false)
const tablesInitial = ref<TableKey>('strikeAttack')
const browserOpen = ref(false)
const browserTab = ref<BrowserTab>('abilities')
const targetSpellEntryId = ref<string | null>(null)
const agentOpen = ref(false)
const preAgentSnapshot = ref<Pf2eNpc | null>(null)

let stopNpcs: (() => void) | null = null

const WID_STORAGE_KEY = 'dw.pf2eNpc.wid'

// Strict admin gate — regular users are redirected immediately and never load any NPC data.
watch(
  () => [session.ready, session.user?.uid] as const,
  async ([ready, u]) => {
    if (!ready) return
    if (!u) {
      void router.replace({ name: 'login', query: { next: route.fullPath } })
      return
    }
    if (!isServiceAdmin(u)) {
      void router.replace({ name: 'tools' })
      return
    }
    void ensureNpcMeta().catch((e) => toast.error('Не удалось загрузить справочник PF2e: ' + (e?.message ?? e)))
    if (!worlds.value.length) await loadWorldsList()
  },
  { immediate: true },
)

async function loadWorldsList() {
  loadingWorlds.value = true
  try {
    const list = (await listWorlds()).sort((a, b) => a.name.localeCompare(b.name, 'ru'))
    worlds.value = list
    const routeWid = typeof route.params.wid === 'string' ? route.params.wid : ''
    const savedWid = (() => { try { return localStorage.getItem(WID_STORAGE_KEY) || '' } catch { return '' } })()
    const pick = list.find((w) => w.id === routeWid)?.id
      || list.find((w) => w.id === savedWid)?.id
      || list[0]?.id
      || ''
    if (pick) selectWorld(pick, typeof route.params.npcId === 'string' ? route.params.npcId : '')
  } catch (e: any) {
    toast.error('Не удалось загрузить миры: ' + (e?.message ?? e))
  } finally {
    loadingWorlds.value = false
  }
}

function selectWorld(wid: string, initialNpcId = '') {
  if (!wid || wid === selectedWid.value) return
  stopNpcs?.()
  stopNpcs = null
  selectedWid.value = wid
  try { localStorage.setItem(WID_STORAGE_KEY, wid) } catch { /* ignore */ }
  npcs.value = []
  worldChars.value = []
  selectedNpcId.value = initialNpcId
  draft.value = null
  dirty.value = false

  stopNpcs = watchWorldPf2eNpcs(wid, (rows) => {
    npcs.value = rows
    if (selectedNpcId.value) {
      const found = rows.find((r) => r.id === selectedNpcId.value)
      if (found) {
        if (!dirty.value || draft.value?.id !== found.id) {
          draft.value = JSON.parse(JSON.stringify(found))
          dirty.value = false
        }
        return
      }
    }
    if (rows.length && !draft.value) {
      openNpc(rows[0])
    }
  })

  void listWorldCharacters(wid)
    .then((chars) => { worldChars.value = chars })
    .catch(() => { worldChars.value = [] })
}

watch(
  () => [route.params.wid, route.params.npcId] as const,
  ([rw, rn]) => {
    if (!isAdmin.value) return
    const wid = typeof rw === 'string' ? rw : ''
    const nid = typeof rn === 'string' ? rn : ''
    if (wid && wid !== selectedWid.value && worlds.value.some((w) => w.id === wid)) {
      selectWorld(wid, nid)
    } else if (nid && nid !== selectedNpcId.value) {
      const found = npcs.value.find((n) => n.id === nid)
      if (found) openNpc(found)
      else selectedNpcId.value = nid
    }
  },
)

onBeforeUnmount(() => { stopNpcs?.() })

const filteredNpcs = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return npcs.value
  return npcs.value.filter(
    (n) =>
      n.name.toLowerCase().includes(q)
      || (n.nameEn || '').toLowerCase().includes(q)
      || n.blurb.toLowerCase().includes(q)
      || String(n.level) === q
      || n.traits.some((t) => t.toLowerCase().includes(q)),
  )
})

const linkedChar = computed(() => {
  const eid = draft.value?.entityId
  if (!eid) return null
  return worldChars.value.find((c) => c.id === eid) ?? null
})

function openNpc(n: Pf2eNpc) {
  if (dirty.value && draft.value && draft.value.id !== n.id) {
    if (!confirm('Есть несохранённые изменения. Переключиться без сохранения?')) return
  }
  selectedNpcId.value = n.id
  draft.value = JSON.parse(JSON.stringify(n))
  preAgentSnapshot.value = null
  dirty.value = false
  if (route.params.wid !== n.worldId || route.params.npcId !== n.id) {
    void router.replace({ name: 'toolPf2eNpc', params: { wid: n.worldId, npcId: n.id } })
  }
}

function onDraftUpdate(next: Pf2eNpc) {
  draft.value = next
  dirty.value = true
}

async function onSave() {
  if (!draft.value || !selectedWid.value || !uid.value) return
  saving.value = true
  try {
    const saved = await savePf2eNpc(selectedWid.value, draft.value, uid.value)
    draft.value = JSON.parse(JSON.stringify(saved))
    dirty.value = false
    if (saved.entityId) {
      await syncNpcToLinkedCharacter(selectedWid.value, uid.value, saved, { syncNotes: 'ifEmpty' }).catch(() => {})
      worldChars.value = await listWorldCharacters(selectedWid.value).catch(() => worldChars.value)
    }
    toast.success('NPC сохранён')
  } catch (e: any) {
    toast.error('Ошибка сохранения: ' + (e?.message ?? e))
  } finally {
    saving.value = false
  }
}

async function onSyncCharacter(syncNotes: boolean) {
  if (!draft.value || !selectedWid.value || !uid.value) return
  try {
    if (dirty.value) await onSave()
    const ok = await syncNpcToLinkedCharacter(selectedWid.value, uid.value, draft.value, { syncNotes })
    if (ok) {
      worldChars.value = await listWorldCharacters(selectedWid.value).catch(() => worldChars.value)
      toast.success(syncNotes ? 'Карточка персонажа и её описание обновлены в Вики' : 'Имя и портрет синхронизированы с карточкой')
    } else {
      toast.error('Связанная карточка персонажа не найдена в мире')
    }
  } catch (e: any) {
    toast.error('Ошибка синхронизации: ' + (e?.message ?? e))
  }
}

async function onPullFromCharacter() {
  if (!draft.value?.entityId || !selectedWid.value) return
  try {
    const snap = await readCharacterWikiData(selectedWid.value, draft.value.entityId, linkedChar.value ?? undefined)
    const next = JSON.parse(JSON.stringify(draft.value)) as Pf2eNpc
    if (snap.portraitImageId) next.portraitImageId = snap.portraitImageId
    if (snap.blurb) next.blurb = snap.blurb
    if (snap.publicNotes) next.publicNotes = snap.publicNotes
    if (snap.privateNotes) next.privateNotes = snap.privateNotes
    onDraftUpdate(next)
    toast.success('Подтянуты портрет и описание из карточки персонажа (не забудьте сохранить)')
  } catch (e: any) {
    toast.error('Не удалось прочитать карточку Вики: ' + (e?.message ?? e))
  }
}

async function onLinkCharacter(entityId: string | null) {
  if (!draft.value) return
  const next = JSON.parse(JSON.stringify(draft.value)) as Pf2eNpc
  next.entityId = entityId
  if (entityId && selectedWid.value) {
    const snap = await readCharacterWikiData(selectedWid.value, entityId).catch(() => null)
    if (snap) {
      if (!next.portraitImageId && snap.portraitImageId) next.portraitImageId = snap.portraitImageId
      if (!next.blurb && snap.blurb) next.blurb = snap.blurb
      if (!next.publicNotes && snap.publicNotes) next.publicNotes = snap.publicNotes
      if (!next.privateNotes && snap.privateNotes) next.privateNotes = snap.privateNotes
    }
  }
  draft.value = next
  dirty.value = true
  await onSave()
}

async function onCreateMissingCharacter() {
  if (!draft.value || !selectedWid.value || !uid.value) return
  try {
    const created = await createPf2eNpcWithCharacter({
      wid: selectedWid.value,
      uid: uid.value,
      name: draft.value.name,
      level: draft.value.level,
      initialPatch: { ...draft.value, entityId: null },
    })
    // Re-attach the newly created entityId to current NPC and drop the duplicate temporary NPC doc
    const newEid = created.entityId
    await deletePf2eNpc(selectedWid.value, created.id).catch(() => {})
    if (newEid) {
      draft.value = { ...draft.value, entityId: newEid }
      await onSave()
      worldChars.value = await listWorldCharacters(selectedWid.value).catch(() => worldChars.value)
      toast.success('Создана сущность персонажа в мире (видимость: только мастер)')
    }
  } catch (e: any) {
    toast.error('Не удалось создать сущность: ' + (e?.message ?? e))
  }
}

async function submitCreateNpc() {
  if (!selectedWid.value || !uid.value) return
  creating.value = true
  try {
    const existingChar = newExistingCharId.value ? worldChars.value.find((c) => c.id === newExistingCharId.value) : null
    const npc = await createPf2eNpcWithCharacter({
      wid: selectedWid.value,
      uid: uid.value,
      name: newName.value.trim() || existingChar?.name || 'Новый NPC',
      level: newLevel.value,
      existingEntityId: newExistingCharId.value || null,
    })
    createOpen.value = false
    newName.value = ''
    newLevel.value = 1
    newExistingCharId.value = ''
    worldChars.value = await listWorldCharacters(selectedWid.value).catch(() => worldChars.value)
    openNpc(npc)
    toast.success(
      existingChar
        ? `Чарник PF2e создан и привязан к персонажу «${existingChar.name}»`
        : `NPC «${npc.name}» и сущность в мире (видимость: только мастер) созданы`,
    )
  } catch (e: any) {
    toast.error('Не удалось создать NPC: ' + (e?.message ?? e))
  } finally {
    creating.value = false
  }
}

async function onDeleteNpc() {
  if (!draft.value || !selectedWid.value) return
  if (!confirm(`Удалить PF2e-чарник «${draft.value.name}»? (Связанная статья персонажа в мире останется нетронутой.)`)) return
  const delId = draft.value.id
  try {
    await deletePf2eNpc(selectedWid.value, delId)
    draft.value = null
    selectedNpcId.value = ''
    dirty.value = false
    toast.success('Чарник NPC удалён')
  } catch (e: any) {
    toast.error('Ошибка удаления: ' + (e?.message ?? e))
  }
}

function openTables(table: TableKey) {
  tablesInitial.value = table
  tablesOpen.value = true
}

function onPickTableCell(p: TablePickPayload) {
  if (!draft.value) return
  const d = JSON.parse(JSON.stringify(draft.value)) as Pf2eNpc
  if (p.table === 'armorClass' && typeof p.value === 'number') {
    d.ac.value = p.value
    onDraftUpdate(d)
    toast.success(`КБ установлен: ${p.value}`)
  } else if (p.table === 'hitPoints' && typeof p.value === 'number') {
    d.hp.max = p.value
    onDraftUpdate(d)
    toast.success(`ХП установлены: ${p.value}`)
  } else if (p.table === 'perception' && typeof p.value === 'number') {
    d.perception.mod = p.value
    onDraftUpdate(d)
    toast.success(`Восприятие установлено: +${p.value}`)
  } else if (p.table === 'strikeAttack' && typeof p.value === 'number') {
    if (d.strikes.length) {
      d.strikes[0].bonus = p.value
      onDraftUpdate(d)
      toast.success(`Бонус атаки первого удара обновлён: +${p.value}`)
    } else {
      void navigator.clipboard?.writeText(String(p.value)).catch(() => {})
      toast.info(`Значение атаки скопировано: +${p.value}`)
    }
  } else if (p.table === 'strikeDamage' && typeof p.value === 'string') {
    if (d.strikes.length && d.strikes[0].damageRolls.length) {
      d.strikes[0].damageRolls[0].damage = p.value
      onDraftUpdate(d)
      toast.success(`Урон первого удара обновлён: ${p.value}`)
    } else {
      void navigator.clipboard?.writeText(p.value).catch(() => {})
      toast.info(`Формула урона скопирована: ${p.value}`)
    }
  } else if (p.table === 'difficultyClass' && typeof p.value === 'number' && d.spellcasting.length) {
    d.spellcasting[0].dc = p.value
    onDraftUpdate(d)
    toast.success(`КС заклинаний обновлён: ${p.value}`)
  } else if (p.table === 'spellAttack' && typeof p.value === 'number' && d.spellcasting.length) {
    d.spellcasting[0].attack = p.value
    onDraftUpdate(d)
    toast.success(`Атака заклинаний обновлена: +${p.value}`)
  } else {
    void navigator.clipboard?.writeText(String(p.value)).catch(() => {})
    toast.info(`Скопировано значение: ${p.value}`)
  }
}

function openBrowser(t: BrowserTab, spellEntryId?: string) {
  browserTab.value = t
  targetSpellEntryId.value = spellEntryId ?? null
  browserOpen.value = true
}

function onPickAbility(ab: Pf2eGlossaryAbility) {
  if (!draft.value) return
  const d = JSON.parse(JSON.stringify(draft.value)) as Pf2eNpc
  d.abilities.push(glossaryAbilityToNpcAbility(ab))
  onDraftUpdate(d)
  toast.success(`Способность «${ab.nameRu}» добавлена с официальным UUID`)
}

function onPickReference(refNpc: Pf2eReferenceNpc) {
  if (!draft.value) return
  if (!confirm(`Загрузить характеристики, удары и способности «${refNpc.nameRu}» (ур. ${refNpc.level}) в текущего NPC? Текущие статы будут заменены, привязка к миру и картинки сохранятся.`)) {
    return
  }
  const patch = referenceNpcToPatch(refNpc)
  const d = JSON.parse(JSON.stringify(draft.value)) as Pf2eNpc
  Object.assign(d, patch)
  onDraftUpdate(d)
  browserOpen.value = false
  toast.success(`Шаблон «${refNpc.nameRu}» загружен`)
}

function onPickSpell(sp: Pf2eSpellIndex) {
  if (!draft.value) return
  const d = JSON.parse(JSON.stringify(draft.value)) as Pf2eNpc
  let entry = d.spellcasting.find((e) => e.id === targetSpellEntryId.value) ?? d.spellcasting[0]
  if (!entry) {
    entry = {
      id: randomId(8),
      name: 'Заклинания',
      tradition: sp.traditions[0] || 'arcane',
      castingType: 'innate',
      dc: 17,
      attack: 9,
      slots: {},
      spells: [],
    }
    d.spellcasting.push(entry)
  }
  entry.spells.push({
    id: randomId(6),
    name: sp.ru || sp.en,
    nameEn: sp.en,
    rank: sp.rank,
    compendiumUuid: `Compendium.pf2e.spells-srd.Item.${sp.id}`,
    uses: entry.castingType === 'innate' && sp.rank > 0 ? 1 : null,
  })
  onDraftUpdate(d)
  toast.success(`Заклинание «${sp.ru || sp.en}» добавлено (UUID)`)
}

function onPickItem(it: Pf2eItemIndex) {
  if (!draft.value) return
  const d = JSON.parse(JSON.stringify(draft.value)) as Pf2eNpc
  const allowedTypes = new Set(['weapon', 'armor', 'shield', 'equipment', 'consumable', 'treasure'])
  const itemType = (allowedTypes.has(it.type) ? it.type : 'equipment') as Pf2eNpc['equipment'][number]['itemType']
  d.equipment.push({
    id: randomId(6),
    name: it.ru || it.en,
    nameEn: it.en,
    itemType,
    quantity: 1,
    compendiumUuid: `Compendium.pf2e.equipment-srd.Item.${it.id}`,
  })
  onDraftUpdate(d)
  toast.success(`Предмет «${it.ru || it.en}» добавлен (UUID)`)
}

function onApplyAgentNpc(nextNpc: Pf2eNpc, summary: string) {
  if (draft.value) {
    preAgentSnapshot.value = JSON.parse(JSON.stringify(draft.value))
  }
  onDraftUpdate(nextNpc)
  toast.success(`ИИ-агент обновил NPC «${nextNpc.name}». Проверьте статблок и нажмите «Сохранить».`)
  if (summary) console.info('[PF2e NPC Agent]', summary)
}

async function onCreateNewFromAgent(generatedNpc: Pf2eNpc, summary: string, carryArt: boolean) {
  if (!selectedWid.value || !uid.value) return
  try {
    const {
      id: _oldId,
      worldId: _oldWid,
      entityId: _oldEid,
      createdAt: _cAt,
      updatedAt: _uAt,
      createdBy: _cBy,
      updatedBy: _uBy,
      foundrySync: _fs,
      ...rest
    } = generatedNpc
    const created = await createPf2eNpcWithCharacter({
      wid: selectedWid.value,
      uid: uid.value,
      name: generatedNpc.name,
      level: generatedNpc.level,
      existingEntityId: null,
      initialPatch: {
        ...rest,
        portraitImageId: carryArt ? generatedNpc.portraitImageId : null,
        tokenImageId: carryArt ? generatedNpc.tokenImageId : null,
      },
    })
    worldChars.value = await listWorldCharacters(selectedWid.value).catch(() => worldChars.value)
    dirty.value = false
    openNpc(created)
    toast.success(`Создан новый NPC «${created.name}» и карточка персонажа в мире (видимость: только мастер)`)
    if (summary) console.info('[PF2e NPC Agent]', summary)
  } catch (e: any) {
    toast.error('Не удалось создать нового NPC: ' + (e?.message ?? e))
  }
}

function onUndoAgent() {
  if (!preAgentSnapshot.value) return
  draft.value = JSON.parse(JSON.stringify(preAgentSnapshot.value))
  preAgentSnapshot.value = null
  dirty.value = true
  toast.info('Откачено к состоянию до запуска ИИ-агента')
}

async function onExportFoundryJson() {
  if (!draft.value) return
  try {
    const actorJson = await buildFoundryActorExportJson(draft.value)
    const slug = (draft.value.nameEn || draft.value.name || 'npc')
      .toLowerCase()
      .replace(/[^a-z0-9а-яё]+/gi, '-')
      .replace(/^-+|-+$/g, '') || 'pf2e-npc'
    const blob = new Blob([JSON.stringify(actorJson, null, 2)], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `fvtt-Actor-${slug}.json`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    toast.success(`JSON актёра «${draft.value.name}» выгружен (для полной подстановки UUID и арта лучше импортировать через модуль в Foundry).`)
  } catch (e: any) {
    toast.error('Ошибка экспорта Foundry JSON: ' + (e?.message ?? e))
  }
}
</script>

<template>
  <div v-if="isAdmin" class="npc-page">
    <!-- Top header (single compact bar, no duplicate buttons) -->
    <div class="npc-header">
      <div class="hdr-left">
        <RouterLink class="btn btn-sm btn-ghost" :to="{ name: 'tools' }" title="Назад к инструментам">
          <Icon name="arrow-left" :size="15" /> Инструменты
        </RouterLink>
        <h1 class="hdr-title">Конструктор NPC</h1>
        <span class="badge" title="Доступно только администратору сервиса">
          <Icon name="lock" :size="11" /> PF2e 6.12.4
        </span>
      </div>

      <div class="hdr-right">
        <select
          class="input input-sm hdr-world"
          :disabled="loadingWorlds"
          :value="selectedWid"
          @change="selectWorld(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="w in worlds" :key="w.id" :value="w.id">Мир: {{ w.name }}</option>
        </select>
        <button
          type="button"
          class="btn btn-sm"
          :title="showPreview ? 'Скрыть панель статблока' : 'Показать панель статблока'"
          @click="showPreview = !showPreview"
        >
          <Icon :name="showPreview ? 'eye-off' : 'eye'" :size="14" /> Статблок
        </button>
        <button type="button" class="btn btn-primary btn-sm" :disabled="!selectedWid" @click="createOpen = true">
          <Icon name="plus" :size="14" /> Новый NPC
        </button>
      </div>
    </div>

    <!-- Main workspace -->
    <div class="npc-workspace" :class="{ 'no-preview': !showPreview }">
      <!-- Left sidebar: NPC list -->
      <aside class="npc-sidebar">
        <div class="sb-search">
          <Icon name="search" :size="14" />
          <input v-model="search" class="input input-sm" placeholder="Поиск NPC (имя, ур., признак)…" />
        </div>
        <div class="npc-list">
          <div v-if="!filteredNpcs.length" class="muted small" style="padding: 14px; text-align: center">
            {{ npcs.length ? 'Ничего не найдено' : 'В этом мире пока нет PF2e NPC' }}
          </div>
          <button
            v-for="n in filteredNpcs"
            :key="n.id"
            type="button"
            class="npc-item"
            :class="{ active: draft?.id === n.id }"
            @click="openNpc(n)"
          >
            <div class="npc-av">
              <Pf2eNpcWorldImg v-if="n.portraitImageId || n.tokenImageId" :wid="n.worldId" :uid="uid" :image-id="n.portraitImageId || n.tokenImageId" variant="thumb" :alt="n.name" />
              <Icon v-else name="skull" :size="16" class="muted" />
            </div>
            <div class="npc-item-body">
              <div class="npc-item-top">
                <b class="truncate">{{ n.name }}</b>
                <span class="lvl-pill">{{ n.level }}</span>
              </div>
              <div class="muted small truncate">{{ n.blurb || (n.traits.slice(0, 3).join(', ') || 'NPC') }}</div>
            </div>
          </button>
        </div>
      </aside>

      <!-- Center: Full Editor -->
      <main class="npc-main">
        <div v-if="!draft" class="empty-hero">
          <Icon name="swords" :size="38" class="muted" />
          <h3>Выберите NPC слева или создайте нового</h3>
          <p class="muted" style="max-width: 460px; margin: 0">
            При создании NPC автоматически появится связанная сущность персонажа в выбранном мире (с видимостью «Только мастер»).
          </p>
          <button type="button" class="btn btn-primary" :disabled="!selectedWid" @click="createOpen = true">
            <Icon name="plus" :size="15" /> Создать первого NPC
          </button>
        </div>

        <Pf2eNpcEditor
          v-else
          :npc="draft"
          :uid="uid"
          :meta="npcCat.meta.value"
          :linked-char="linkedChar"
          :world-characters="worldChars"
          :saving="saving"
          :dirty="dirty"
          :can-undo-agent="!!preAgentSnapshot"
          @update="onDraftUpdate"
          @save="onSave"
          @delete="onDeleteNpc"
          @sync-character="onSyncCharacter"
          @pull-character="onPullFromCharacter"
          @link-character="onLinkCharacter"
          @create-character="onCreateMissingCharacter"
          @open-tables="openTables"
          @open-browser="openBrowser"
          @open-agent="agentOpen = true"
          @undo-agent="onUndoAgent"
          @export-foundry="onExportFoundryJson"
        />
      </main>

      <!-- Right: Live Statblock preview -->
      <aside v-if="showPreview && draft" class="npc-preview">
        <Pf2eNpcStatblockPreview
          :npc="draft"
          :uid="uid"
          :meta="npcCat.meta.value"
          @open-table="openTables"
        />
      </aside>
    </div>

    <!-- Create NPC Modal -->
    <Teleport to="body">
      <div v-if="createOpen" class="modal-bg" @click.self="createOpen = false">
        <form class="modal-card stack" @submit.prevent="submitCreateNpc">
          <div class="row gap-sm">
            <h3 class="grow" style="margin: 0">Новый NPC Pathfinder 2e</h3>
            <button type="button" class="btn btn-sm" @click="createOpen = false"><Icon name="x" :size="14" /></button>
          </div>
          <label class="field">
            <span class="lbl">Имя NPC</span>
            <input v-model="newName" class="input" placeholder="Капитан рыцарей" autofocus />
          </label>
          <label class="field">
            <span class="lbl">Уровень (-1..25)</span>
            <input v-model.number="newLevel" type="number" min="-1" max="25" class="input" />
          </label>
          <label class="field">
            <span class="lbl">Связь с сущностью персонажа в мире</span>
            <select v-model="newExistingCharId" class="input">
              <option value="">✨ Создать нового персонажа в мире (видимость: только мастер)</option>
              <option v-for="c in worldChars" :key="c.id" :value="c.id">Привязать к существующему: {{ c.name }}</option>
            </select>
          </label>
          <div class="row gap-sm" style="justify-content: flex-end">
            <button type="button" class="btn" @click="createOpen = false">Отмена</button>
            <button type="submit" class="btn btn-primary" :disabled="creating">
              <Icon name="plus" :size="14" /> {{ creating ? 'Создание…' : 'Создать NPC' }}
            </button>
          </div>
        </form>
      </div>
    </Teleport>

    <!-- GM Core Tables Modal -->
    <Pf2eNpcTablesModal
      :open="tablesOpen"
      :level="draft?.level ?? 1"
      :initial-table="tablesInitial"
      @close="tablesOpen = false"
      @pick="onPickTableCell"
    />

    <!-- Official PF2e 6.12.4 Glossary / References / Spells / Equipment Modal -->
    <Pf2eNpcGlossaryModal
      :open="browserOpen"
      :initial-tab="browserTab"
      :npc-level="draft?.level ?? 1"
      @close="browserOpen = false"
      @pick-ability="onPickAbility"
      @pick-reference="onPickReference"
      @pick-spell="onPickSpell"
      @pick-item="onPickItem"
    />

    <!-- AI Agent Modal (BYOK Gemini / OpenRouter / Custom Proxy + Tool Calling) -->
    <Pf2eNpcAgentModal
      v-if="draft"
      :open="agentOpen"
      :npc="draft"
      :uid="uid"
      @close="agentOpen = false"
      @apply="onApplyAgentNpc"
      @create-new="onCreateNewFromAgent"
    />
  </div>
</template>

<style scoped>
.npc-page { max-width: 1640px; margin: 0 auto; padding: 12px 16px 32px; display: flex; flex-direction: column; gap: 12px; }
.npc-header {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  padding-bottom: 10px; border-bottom: 1px solid var(--border);
}
.hdr-left, .hdr-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.hdr-title { margin: 0; font-size: 20px; line-height: 1.1; }
.hdr-world { width: 195px; flex: 0 0 auto; }
.npc-workspace {
  display: grid;
  grid-template-columns: 224px minmax(0, 1fr) 390px;
  gap: 12px;
  align-items: start;
}
.npc-workspace.no-preview {
  grid-template-columns: 224px minmax(0, 1fr);
}
.npc-sidebar {
  background: var(--surface); border: 1px solid var(--border); border-radius: 10px;
  overflow: hidden; display: flex; flex-direction: column;
  max-height: calc(100vh - 134px); position: sticky; top: 68px;
}
.sb-search {
  display: flex; align-items: center; gap: 6px; padding: 7px 9px;
  border-bottom: 1px solid var(--border); background: var(--surface-2);
}
.sb-search .input { border: none; background: transparent; padding: 2px 0; font-size: 13px; }
.npc-list { overflow-y: auto; padding: 5px; display: flex; flex-direction: column; gap: 3px; }
.npc-item {
  display: flex; align-items: center; gap: 8px; padding: 6px 7px; border-radius: 7px;
  border: 1px solid transparent; background: transparent; color: var(--text);
  text-align: left; cursor: pointer; width: 100%;
}
.npc-item:hover { background: var(--surface-2); }
.npc-item.active {
  background: color-mix(in srgb, var(--accent) 16%, var(--surface-2));
  border-color: var(--accent);
}
.npc-av {
  width: 32px; height: 32px; border-radius: 7px; overflow: hidden; flex-shrink: 0;
  background: var(--surface-2); border: 1px solid var(--border);
  display: flex; align-items: center; justify-content: center;
}
.npc-av img { width: 100%; height: 100%; object-fit: cover; }
.npc-item-body { min-width: 0; flex: 1; }
.npc-item-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 13.5px; }
.lvl-pill {
  font-size: 11px; font-weight: 800; padding: 0 6px; border-radius: 99px;
  background: var(--surface-2); color: var(--accent); border: 1px solid var(--border);
}
.npc-preview { position: sticky; top: 68px; max-height: calc(100vh - 134px); overflow-y: auto; }
.empty-hero {
  background: var(--surface); border: 1px dashed var(--border); border-radius: 10px;
  padding: 40px 22px; text-align: center;
  display: flex; flex-direction: column; align-items: center; gap: 10px;
}
.modal-bg {
  position: fixed; inset: 0; z-index: 900; background: rgba(8, 10, 14, 0.72);
  display: flex; align-items: center; justify-content: center; padding: 16px;
}
.modal-card {
  width: min(460px, 100%); background: var(--surface); border: 1px solid var(--border);
  border-radius: 12px; padding: 16px 18px; box-shadow: 0 20px 50px rgba(0, 0, 0, 0.55);
}
.field { display: flex; flex-direction: column; gap: 4px; }
.lbl { font-size: 12px; font-weight: 600; color: var(--text-muted); }
.truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 1240px) {
  .npc-workspace { grid-template-columns: 210px minmax(0, 1fr); }
  .npc-preview { position: static; max-height: none; grid-column: 1 / -1; }
}
@media (max-width: 820px) {
  .npc-workspace, .npc-workspace.no-preview { grid-template-columns: 1fr; }
  .npc-sidebar { position: static; max-height: 240px; }
}
</style>
