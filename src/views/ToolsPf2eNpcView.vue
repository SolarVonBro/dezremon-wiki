<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSession } from '@/stores/session'
import { isServiceAdmin, listWorlds } from '@/data/admin'
import {
  createPf2eNpcWithCharacter,
  deletePf2eNpc,
  listWorldContextEntities,
  readCharacterWikiData,
  savePf2eNpc,
  syncNpcToLinkedCharacter,
  uploadNpcImage,
  watchWorldPf2eNpcs,
} from '@/data/pf2eNpcs'
import {
  ensureNpcMeta,
  glossaryAbilityToNpcAbility,
  referenceNpcToPatch,
  traitLabel,
  usePf2eNpcCatalog,
  type Pf2eGlossaryAbility,
  type Pf2eReferenceNpc,
} from '@/data/pf2eNpcCatalog'
import type { Pf2eNpc } from '@/model/pf2eNpc'
import type { Entity, World } from '@/model/types'
import type { Pf2eItemIndex, Pf2eSpellIndex } from '@/model/pf2e'
import type { TableKey } from '@/data/pf2eNpcTables'
import { buildFoundryActorExportJson } from '@/data/pf2eNpcFoundry'
import { generateAutoTokenBlob } from '@/data/pf2eTokenMaker'
import { imageBlob } from '@/data/images'
import { randomId } from '@/data/util'
import Pf2eNpcEditor from '@/components/pf2eNpc/Pf2eNpcEditor.vue'
import Pf2eNpcStatblockPreview from '@/components/pf2eNpc/Pf2eNpcStatblockPreview.vue'
import Pf2eNpcTablesModal, { type TablePickPayload } from '@/components/pf2eNpc/Pf2eNpcTablesModal.vue'
import Pf2eNpcGlossaryModal, { type BrowserTab } from '@/components/pf2eNpc/Pf2eNpcGlossaryModal.vue'
import Pf2eNpcAgentPanel from '@/components/pf2eNpc/Pf2eNpcAgentPanel.vue'
import Pf2eNpcWorldImg from '@/components/pf2eNpc/Pf2eNpcWorldImg.vue'
import Icon from '@/components/common/Icon.vue'
import { toast } from '@/components/common/toast'

const session = useSession()
const route = useRoute()
const router = useRouter()
const npcCat = usePf2eNpcCatalog()
document.title = 'Мастерская NPC PF2e — Delve'

const isAdmin = computed(() => isServiceAdmin(session.user?.uid))
const uid = computed(() => session.user?.uid ?? '')

const worlds = ref<World[]>([])
const loadingWorlds = ref(false)
const selectedWid = ref<string>('')
const npcs = ref<Pf2eNpc[]>([])
const worldEntities = ref<Entity[]>([])
const worldChars = computed(() => worldEntities.value.filter((e) => e.type === 'character'))
const worldCustomTypes = computed(() => worlds.value.find((w) => w.id === selectedWid.value)?.settings?.customTypes ?? [])
const selectedNpcId = ref<string>('')
const draft = ref<Pf2eNpc | null>(null)
const dirty = ref(false)
const saving = ref(false)
const search = ref('')
const showPreview = ref(true)
const showAgent = ref(true)

const AGENT_WIDTH_KEY = 'dw.pf2eNpc.agentWidth'
const customAgentWidth = ref<number | null>((() => {
  try {
    const v = Number(localStorage.getItem(AGENT_WIDTH_KEY))
    return Number.isFinite(v) && v >= 380 && v <= 900 ? v : null
  } catch {
    return null
  }
})())
const resizingAgent = ref(false)

const agentColWidth = computed(() => {
  if (customAgentWidth.value) return `${customAgentWidth.value}px`
  // Generous default width: extra wide when creating new NPCs (catalog mode), comfortably wide alongside editor
  return draft.value ? '560px' : '640px'
})

function startResizeAgent(ev: PointerEvent) {
  ev.preventDefault()
  resizingAgent.value = true
  const startX = ev.clientX
  const panelEl = (ev.currentTarget as HTMLElement)?.parentElement?.querySelector('.ag-panel') as HTMLElement | null
  const startW = panelEl?.getBoundingClientRect().width || (draft.value ? 560 : 640)

  const onMove = (e: PointerEvent) => {
    const next = Math.round(Math.max(400, Math.min(920, startW + (startX - e.clientX))))
    customAgentWidth.value = next
  }
  const onUp = () => {
    resizingAgent.value = false
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    if (customAgentWidth.value) {
      try { localStorage.setItem(AGENT_WIDTH_KEY, String(customAgentWidth.value)) } catch { /* ignore */ }
    }
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
}

function resetAgentWidth() {
  customAgentWidth.value = null
  try { localStorage.removeItem(AGENT_WIDTH_KEY) } catch { /* ignore */ }
}

// Manual Create NPC dialog
const createOpen = ref(false)
const newName = ref('')
const newLevel = ref(1)
const newExistingCharId = ref('')
const newPortraitFile = ref<File | null>(null)
const newCreateToken = ref(true)
const creating = ref(false)

// Reference modals
const tablesOpen = ref(false)
const tablesInitial = ref<TableKey>('strikeAttack')
const browserOpen = ref(false)
const browserTab = ref<BrowserTab>('abilities')
const targetSpellEntryId = ref<string | null>(null)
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
  if (dirty.value && draft.value) {
    if (!confirm('Есть несохранённые изменения. Переключить мир без сохранения?')) return
  }
  stopNpcs?.()
  stopNpcs = null
  selectedWid.value = wid
  try { localStorage.setItem(WID_STORAGE_KEY, wid) } catch { /* ignore */ }
  npcs.value = []
  worldEntities.value = []
  selectedNpcId.value = initialNpcId
  draft.value = null
  preAgentSnapshot.value = null
  dirty.value = false
  if (route.params.wid !== wid || (route.params.npcId || '') !== initialNpcId) {
    void router.replace({
      name: 'toolPf2eNpc',
      params: initialNpcId ? { wid, npcId: initialNpcId } : { wid },
    })
  }

  stopNpcs = watchWorldPf2eNpcs(wid, (rows) => {
    npcs.value = rows
    // Only hydrate/open an NPC if one was explicitly selected (e.g. via URL or click).
    // Never auto-open the first NPC on arrival, so the AI Agent starts cleanly in "Create New" mode!
    if (selectedNpcId.value) {
      const found = rows.find((r) => r.id === selectedNpcId.value)
      if (found) {
        if (!dirty.value || draft.value?.id !== found.id) {
          draft.value = JSON.parse(JSON.stringify(found))
          dirty.value = false
        }
      }
    }
  })

  void listWorldContextEntities(wid)
    .then((ents) => { worldEntities.value = ents })
    .catch(() => { worldEntities.value = [] })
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
    } else if (!nid && selectedNpcId.value && !dirty.value) {
      selectedNpcId.value = ''
      draft.value = null
      preAgentSnapshot.value = null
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

function closeNpc() {
  if (dirty.value && draft.value) {
    if (!confirm('Есть несохранённые изменения. Закрыть редактор NPC без сохранения?')) return
  }
  selectedNpcId.value = ''
  draft.value = null
  preAgentSnapshot.value = null
  dirty.value = false
  if (selectedWid.value && route.params.npcId) {
    void router.replace({ name: 'toolPf2eNpc', params: { wid: selectedWid.value } })
  }
}

function onQuickSwitchNpc(val: string) {
  if (!val) {
    closeNpc()
    return
  }
  const found = npcs.value.find((n) => n.id === val)
  if (found) openNpc(found)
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
      worldEntities.value = await listWorldContextEntities(selectedWid.value).catch(() => worldEntities.value)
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
      worldEntities.value = await listWorldContextEntities(selectedWid.value).catch(() => worldEntities.value)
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
    const newEid = created.entityId
    await deletePf2eNpc(selectedWid.value, created.id).catch(() => {})
    if (newEid) {
      draft.value = { ...draft.value, entityId: newEid }
      await onSave()
      worldEntities.value = await listWorldContextEntities(selectedWid.value).catch(() => worldEntities.value)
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
    const finalName = newName.value.trim() || existingChar?.name || 'Новый NPC'
    let portraitImageId: string | null = existingChar?.imageId ?? null
    let tokenImageId: string | null = null

    if (newPortraitFile.value) {
      portraitImageId = await uploadNpcImage(selectedWid.value, uid.value, newPortraitFile.value, 'portrait', finalName)
    }

    if (newCreateToken.value && (newPortraitFile.value || portraitImageId)) {
      try {
        const srcBlob: Blob | null = newPortraitFile.value
          ?? (portraitImageId ? await imageBlob({ wid: selectedWid.value, uid: uid.value, role: 'owner' }, portraitImageId).catch(() => null) : null)
        if (srcBlob) {
          const tokBlob = await generateAutoTokenBlob(srcBlob)
          tokenImageId = await uploadNpcImage(selectedWid.value, uid.value, tokBlob, 'token', finalName)
        }
      } catch (err) {
        console.warn('[pf2eTokenMaker] Auto-token on manual create failed:', err)
      }
    }

    const npc = await createPf2eNpcWithCharacter({
      wid: selectedWid.value,
      uid: uid.value,
      name: finalName,
      level: newLevel.value,
      existingEntityId: newExistingCharId.value || null,
      initialPatch: {
        portraitImageId,
        tokenImageId,
        ...(tokenImageId ? { tokenConfig: { disposition: -1, ringEnabled: false, ringColor: '#c9a227', scale: 1 } } : {}),
      },
    })
    createOpen.value = false
    newName.value = ''
    newLevel.value = 1
    newExistingCharId.value = ''
    newPortraitFile.value = null
    worldEntities.value = await listWorldContextEntities(selectedWid.value).catch(() => worldEntities.value)
    dirty.value = false
    openNpc(npc)
    toast.success(
      existingChar
        ? `Чарник PF2e создан и привязан к персонажу «${existingChar.name}»${tokenImageId ? ' (токен сгенерирован)' : ''}`
        : `NPC «${npc.name}» создан${tokenImageId ? ' вместе с 3D-токеном' : ''}`,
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
    dirty.value = false
    closeNpc()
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

function onApplyAgentEdit(nextNpc: Pf2eNpc, summary: string) {
  if (draft.value) {
    preAgentSnapshot.value = JSON.parse(JSON.stringify(draft.value))
  }
  onDraftUpdate(nextNpc)
  toast.success(`ИИ-агент обновил NPC «${nextNpc.name}». Проверьте статблок и нажмите «Сохранить».`)
  if (summary) console.info('[PF2e NPC Agent]', summary)
}

async function onCreateNewFromAgent(
  generatedNpc: Pf2eNpc,
  summary: string,
  portraitArtFile: File | null,
  tokenArtFile: File | null,
) {
  if (!selectedWid.value || !uid.value) return
  try {
    let portraitImageId: string | null = null
    let tokenImageId: string | null = null
    if (portraitArtFile) {
      portraitImageId = await uploadNpcImage(selectedWid.value, uid.value, portraitArtFile, 'portrait', generatedNpc.name).catch(() => null)
    }
    if (tokenArtFile) {
      try {
        const tokBlob = await generateAutoTokenBlob(tokenArtFile)
        tokenImageId = await uploadNpcImage(selectedWid.value, uid.value, tokBlob, 'token', generatedNpc.name)
      } catch (err) {
        console.warn('[pf2eTokenMaker] Auto-token on AI create failed:', err)
      }
    }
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
        portraitImageId,
        tokenImageId,
        ...(tokenImageId ? { tokenConfig: { ...(rest.tokenConfig || {}), ringEnabled: false } } : {}),
      },
    })
    worldEntities.value = await listWorldContextEntities(selectedWid.value).catch(() => worldEntities.value)
    dirty.value = false
    openNpc(created)
    toast.success(`Создан новый NPC «${created.name}»${tokenImageId ? ' и сгенерирован 3D-токен' : ''} (+ скрытая карточка в мире)`)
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
    <!-- Top Header Bar -->
    <div class="npc-header">
      <div class="hdr-left">
        <button v-if="draft" type="button" class="btn btn-sm" title="Вернуться к списку NPC (ИИ-агент переключится в создание нового)" @click="closeNpc">
          <Icon name="arrow-left" :size="15" /> Все NPC ({{ npcs.length }})
        </button>
        <RouterLink v-else class="btn btn-sm btn-ghost" :to="{ name: 'tools' }" title="Назад к инструментам">
          <Icon name="arrow-left" :size="15" /> Инструменты
        </RouterLink>

        <h1 class="hdr-title">Конструктор NPC</h1>
        <span class="badge" title="Доступно только администратору сервиса">
          <Icon name="lock" :size="11" /> PF2e 6.12.4
        </span>

        <!-- Quick switcher when an NPC is open -->
        <select
          v-if="draft && npcs.length > 0"
          class="input input-sm hdr-npc-pick"
          :value="draft.id"
          title="Быстро переключиться на другого NPC или закрыть текущего"
          @change="onQuickSwitchNpc(($event.target as HTMLSelectElement).value)"
        >
          <option value="">✨ — Закрыть (создать нового NPC) —</option>
          <option v-for="n in npcs" :key="n.id" :value="n.id">{{ n.name }} (ур. {{ n.level }})</option>
        </select>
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
          v-if="draft"
          type="button"
          class="btn btn-sm"
          :class="{ 'btn-on': showPreview }"
          :title="showPreview ? 'Скрыть панель статблока' : 'Показать панель статблока'"
          @click="showPreview = !showPreview"
        >
          <Icon :name="showPreview ? 'eye-off' : 'eye'" :size="14" /> Статблок
        </button>

        <button
          type="button"
          class="btn btn-sm"
          :class="{ 'btn-on': showAgent }"
          :title="showAgent ? 'Свернуть виджет ИИ-агента' : 'Показать виджет ИИ-агента'"
          @click="showAgent = !showAgent"
        >
          <Icon name="sparkles" :size="14" /> ИИ-агент
        </button>

        <button type="button" class="btn btn-sm" :disabled="!selectedWid" title="Создать пустой чарник вручную (без ИИ)" @click="createOpen = true">
          <Icon name="plus" :size="14" /> Вручную
        </button>
      </div>
    </div>

    <!-- Main 2-Area Layout: [Editor OR Catalog] + [Wide Resizable AI Agent Side Widget] -->
    <div
      class="npc-shell"
      :class="{ 'no-agent': !showAgent, 'is-resizing': resizingAgent }"
      :style="showAgent ? { '--agent-w': agentColWidth } : undefined"
    >
      <!-- LEFT / MAIN AREA -->
      <div class="npc-stage">
        <!-- STATE 1: NO NPC OPEN -> CLEAN CATALOG VIEW -->
        <section v-if="!draft" class="catalog-view">
          <div class="cat-bar">
            <div class="cat-search">
              <Icon name="search" :size="15" class="muted" />
              <input v-model="search" class="input input-sm" placeholder="Поиск NPC по имени, уровню, роли, признакам…" />
            </div>
            <span class="muted small">Всего: <b>{{ npcs.length }}</b></span>
            <button type="button" class="btn btn-primary btn-sm" :disabled="!selectedWid" @click="createOpen = true">
              <Icon name="plus" :size="14" /> Создать вручную
            </button>
          </div>

          <div class="cat-hint">
            <Icon name="sparkles" :size="16" style="color: var(--accent); flex-shrink: 0" />
            <div class="small">
              <b>Ни один персонаж сейчас не открыт.</b>
              Напишите запрос в виджете <b>ИИ-агента справа</b> — он создаст нового NPC (и скрытую карточку в мире) и сразу откроет его в редакторе.
              Или выберите существующего NPC ниже, чтобы открыть редактор и редактировать его вручную или через ИИ.
            </div>
          </div>

          <div v-if="!filteredNpcs.length" class="empty-hero">
            <Icon name="swords" :size="36" class="muted" />
            <h3>{{ npcs.length ? 'Ничего не найдено' : 'В этом мире пока нет PF2e NPC' }}</h3>
            <p class="muted small" style="max-width: 440px; margin: 0">
              {{ npcs.length ? 'Попробуйте изменить поисковый запрос.' : 'Опишите первого NPC в виджете ИИ-агента справа или создайте пустой чарник вручную.' }}
            </p>
            <button v-if="!npcs.length" type="button" class="btn btn-primary" :disabled="!selectedWid" @click="createOpen = true">
              <Icon name="plus" :size="15" /> Создать вручную
            </button>
          </div>

          <div v-else class="cat-grid">
            <button
              v-for="n in filteredNpcs"
              :key="n.id"
              type="button"
              class="cat-card"
              @click="openNpc(n)"
            >
              <div class="cat-card-head">
                <div class="cat-av">
                  <Pf2eNpcWorldImg v-if="n.portraitImageId || n.tokenImageId" :wid="n.worldId" :uid="uid" :image-id="n.portraitImageId || n.tokenImageId" variant="thumb" :alt="n.name" />
                  <Icon v-else name="skull" :size="20" class="muted" />
                </div>
                <div class="cat-info">
                  <div class="cat-top">
                    <b class="truncate">{{ n.name }}</b>
                    <span class="lvl-pill">Ур. {{ n.level }}</span>
                  </div>
                  <div class="muted small truncate">{{ n.blurb || 'NPC Pathfinder 2e' }}</div>
                </div>
              </div>

              <div v-if="n.traits.length" class="cat-traits">
                <span v-for="t in n.traits.slice(0, 4)" :key="t" class="trait-chip">{{ traitLabel(npcCat.meta.value, t) }}</span>
              </div>

              <div class="cat-stats">
                <span>КБ <b>{{ n.ac.value }}</b></span>
                <span>ХП <b>{{ n.hp.max }}</b></span>
                <span>Ударов: <b>{{ n.strikes.length }}</b></span>
                <span>Спос.: <b>{{ n.abilities.length }}</b></span>
              </div>
            </button>
          </div>
        </section>

        <!-- STATE 2: NPC OPEN -> [LEFT: STATBLOCK] | [CENTER: FULL EDITOR] (+ [RIGHT: AI WIDGET]) -->
        <div v-else class="npc-editor-wrap" :class="{ 'no-preview': !showPreview }">
          <aside v-if="showPreview" class="npc-preview">
            <Pf2eNpcStatblockPreview
              :npc="draft"
              :uid="uid"
              :meta="npcCat.meta.value"
              @open-table="openTables"
            />
          </aside>

          <main class="npc-main">
            <Pf2eNpcEditor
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
              @undo-agent="onUndoAgent"
              @export-foundry="onExportFoundryJson"
            />
          </main>
        </div>
      </div>

      <!-- Drag handle to resize AI Agent widget width (double-click to reset) -->
      <div
        v-if="showAgent"
        class="agent-resizer"
        title="Потяните, чтобы изменить ширину виджета ИИ (двойной клик — сбросить)"
        @pointerdown="startResizeAgent"
        @dblclick="resetAgentWidth"
      />

      <!-- RIGHT SIDE WIDGET: WIDER PERSISTENT AI AGENT -->
      <Pf2eNpcAgentPanel
        v-if="showAgent"
        :npc="draft"
        :world-id="selectedWid"
        :uid="uid"
        :world-entities="worldEntities"
        :world-custom-types="worldCustomTypes"
        :can-undo-agent="!!preAgentSnapshot"
        :dirty="dirty"
        :saving="saving"
        @create-new="onCreateNewFromAgent"
        @apply-edit="onApplyAgentEdit"
        @close-npc="closeNpc"
        @undo-agent="onUndoAgent"
        @save-npc="onSave"
      />
    </div>

    <!-- Manual Create NPC Modal -->
    <Teleport to="body">
      <div v-if="createOpen" class="modal-bg" @click.self="createOpen = false">
        <form class="modal-card stack" @submit.prevent="submitCreateNpc">
          <div class="row gap-sm">
            <h3 class="grow" style="margin: 0">Новый NPC вручную</h3>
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
          <div class="field">
            <span class="lbl">Портрет (опционально)</span>
            <div class="row gap-sm wrap">
              <label class="btn btn-sm" style="cursor: pointer">
                <Icon name="upload" :size="13" /> {{ newPortraitFile ? newPortraitFile.name : 'Выбрать изображение…' }}
                <input
                  type="file"
                  accept="image/*"
                  hidden
                  @change="newPortraitFile = ($event.target as HTMLInputElement).files?.[0] ?? null"
                />
              </label>
              <button v-if="newPortraitFile" type="button" class="btn btn-sm" @click="newPortraitFile = null">Убрать</button>
            </div>
          </div>
          <label class="check small">
            <input v-model="newCreateToken" type="checkbox" />
            <span>Создать 3D-токен автоматически из портрета (без ИИ)</span>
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
  </div>
</template>

<style scoped>
.npc-page {
  max-width: 100%;
  margin: 0 auto;
  padding: 12px 16px 32px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.npc-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border);
}
.hdr-left, .hdr-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.hdr-title { margin: 0; font-size: 19px; line-height: 1.1; }
.hdr-world { width: 190px; flex: 0 0 auto; }
.hdr-npc-pick { width: 230px; flex: 0 0 auto; }
.btn-on {
  background: color-mix(in srgb, var(--accent) 18%, var(--surface));
  border-color: var(--accent);
  color: var(--accent);
}

/* Primary 2-area layout: [Statblock + Editor OR Catalog] | [Resize Handle] | [Wide Sticky AI Agent Side Widget] */
.npc-shell {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 8px var(--agent-w, 560px);
  gap: 8px;
  align-items: start;
}
.npc-shell.no-agent {
  grid-template-columns: minmax(0, 1fr);
}
.npc-shell.is-resizing {
  user-select: none;
  cursor: col-resize;
}
.agent-resizer {
  width: 8px;
  min-height: calc(100vh - 130px);
  position: sticky;
  top: 66px;
  cursor: col-resize;
  border-radius: 99px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.agent-resizer::after {
  content: '';
  width: 2px;
  height: 54px;
  border-radius: 99px;
  background: var(--border);
  transition: background 0.14s, height 0.14s;
}
.agent-resizer:hover::after,
.npc-shell.is-resizing .agent-resizer::after {
  background: var(--accent);
  height: 110px;
}
.npc-stage { min-width: 0; }

/* Open NPC: [LEFT: Live Statblock] | [CENTER: Character Editor] */
.npc-editor-wrap {
  display: grid;
  grid-template-columns: 330px minmax(0, 1fr);
  gap: 12px;
  align-items: start;
}
.npc-editor-wrap.no-preview {
  grid-template-columns: minmax(0, 1fr);
}
.npc-main { min-width: 0; }
.npc-preview {
  position: sticky;
  top: 66px;
  max-height: calc(100vh - 82px);
  overflow-y: auto;
}

/* Catalog View (when no NPC is open) */
.catalog-view { display: flex; flex-direction: column; gap: 12px; }
.cat-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 9px 12px;
  border-radius: 10px;
  background: var(--surface);
  border: 1px solid var(--border);
}
.cat-search {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 260px;
  min-width: 180px;
}
.cat-search .input { flex: 1; }

.cat-hint {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 13px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--accent) 9%, var(--surface));
  border: 1px solid color-mix(in srgb, var(--accent) 35%, var(--border));
  line-height: 1.45;
}

.cat-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(265px, 1fr));
  gap: 10px;
}
.cat-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 11px 12px;
  border-radius: 11px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  text-align: left;
  cursor: pointer;
  transition: border-color 0.14s, background 0.14s, transform 0.12s;
}
.cat-card:hover {
  border-color: var(--accent);
  background: var(--surface-2);
  transform: translateY(-1px);
}
.cat-card-head { display: flex; align-items: center; gap: 10px; min-width: 0; }
.cat-av {
  width: 44px;
  height: 44px;
  border-radius: 9px;
  overflow: hidden;
  flex-shrink: 0;
  background: var(--surface-2);
  border: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: center;
}
.cat-av img { width: 100%; height: 100%; object-fit: cover; }
.cat-info { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
.cat-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 14px; }
.lvl-pill {
  font-size: 11px;
  font-weight: 800;
  padding: 1px 7px;
  border-radius: 99px;
  background: var(--surface-2);
  color: var(--accent);
  border: 1px solid var(--border);
  flex-shrink: 0;
}
.cat-traits { display: flex; flex-wrap: wrap; gap: 4px; }
.trait-chip {
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  color: var(--text-muted);
}
.cat-stats {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--text-muted);
  padding-top: 6px;
  border-top: 1px solid var(--border);
}
.cat-stats b { color: var(--text); }

.empty-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  text-align: center;
  padding: 56px 20px;
  border-radius: 12px;
  background: var(--surface);
  border: 1px dashed var(--border);
}
.empty-hero h3 { margin: 0; }

/* Manual Create Modal */
.modal-bg {
  position: fixed; inset: 0; z-index: 900;
  background: rgba(8, 10, 14, 0.72);
  display: flex; align-items: center; justify-content: center; padding: 16px;
}
.modal-card {
  width: min(460px, 100%);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 16px 18px;
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.55);
}
.field { display: flex; flex-direction: column; gap: 4px; }
.lbl { font-size: 12px; font-weight: 600; color: var(--text-muted); }

@media (max-width: 1560px) {
  .npc-editor-wrap { grid-template-columns: 295px minmax(0, 1fr); }
}
@media (max-width: 1360px) {
  .npc-editor-wrap { grid-template-columns: minmax(0, 1fr); }
  .npc-preview { position: static; max-height: none; order: 2; }
}
@media (max-width: 1040px) {
  .npc-shell { grid-template-columns: minmax(0, 1fr); }
  .agent-resizer { display: none; }
}
</style>
