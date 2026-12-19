<script setup lang="ts">
// «Миры» — service-wide catalog of open worlds, personal worlds (owned & joined), and join requests.
// Open to guests (browsing the catalog) and signed-in users (my worlds, creating worlds, join requests).
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getCountFromServer, getDoc } from 'firebase/firestore'
import { useSession } from '@/stores/session'
import { createWorld, leaveWorldById, listPublicWorlds, myWorlds, type MyWorld } from '@/stores/world'
import { characterIdsOf, coll, docRef } from '@/data/access'
import {
  SYSTEM_PRESETS,
  countActiveWorldFilters,
  defaultWorldFilters,
  extractWorldFacets,
  filterWorlds,
  normalizeCatalogTags,
  normalizeSystem,
  worldArticlesCount,
  worldGenresOf,
  worldMembersCount,
  worldSystemOf,
  type WorldFilterState,
} from '@/data/catalog'
import { cancelJoinRequest, myJoinRequests, pendingRequests, sendJoinRequest } from '@/data/joinRequests'
import { readProfiles } from '@/data/profileCard'
import { errorText, formatDate, plural, relativeTime } from '@/data/util'
import JoinRequestRow from '@/components/admin/JoinRequestRow.vue'
import CatalogTagPicker from '@/components/common/CatalogTagPicker.vue'
import Dropdown from '@/components/common/Dropdown.vue'
import Icon from '@/components/common/Icon.vue'
import Modal from '@/components/common/Modal.vue'
import WorldImage from '@/components/common/WorldImage.vue'
import { toast } from '@/components/common/toast'
import type { JoinRequest, PublicProfile, Role, World } from '@/model/types'

const session = useSession()
const route = useRoute()
const router = useRouter()

type Tab = 'catalog' | 'mine' | 'requests'
const tab = computed<Tab>(() => {
  const q = String(route.query.tab ?? '')
  if (q === 'requests' && session.user) return 'requests'
  if (q === 'mine' && session.user) return 'mine'
  if (q === 'catalog') return 'catalog'
  return 'catalog'
})
function setTab(t: Tab) {
  if ((t === 'mine' || t === 'requests') && !session.user) {
    void router.push({ name: 'login', query: { next: `/worlds?tab=${t}` } })
    return
  }
  void router.replace({ query: { tab: t === 'catalog' ? undefined : t } })
}

// ---------- view mode (grid / list) ----------
const VIEW_KEY = 'dw.worlds.view'
const viewMode = ref<'grid' | 'list'>((() => {
  try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid' } catch { return 'grid' }
})())
function setViewMode(m: 'grid' | 'list') {
  viewMode.value = m
  try { localStorage.setItem(VIEW_KEY, m) } catch { /* private mode */ }
}

// ---------- data ----------
const catalog = ref<World[]>([])
const catalogLoading = ref(true)
const mineWorlds = ref<MyWorld[]>([])
const mineLoading = ref(false)
const memberCounts = ref<Record<string, number>>({})
const profiles = ref<Record<string, PublicProfile>>({})

const myWorldById = computed(() => {
  const m = new Map<string, MyWorld>()
  for (const w of mineWorlds.value) m.set(w.id, w)
  return m
})
const myRolesMap = computed<Record<string, Role>>(() => {
  const out: Record<string, Role> = {}
  for (const w of mineWorlds.value) out[w.id] = w.role
  return out
})
const ownerNamesMap = computed<Record<string, string>>(() => {
  const out: Record<string, string> = {}
  for (const [uid, p] of Object.entries(profiles.value)) out[uid] = p.displayName
  return out
})

async function hydrateOwners(list: World[]) {
  const missing = list.map((w) => w.ownerId).filter((u) => u && !profiles.value[u])
  if (!missing.length) return
  const loaded = await readProfiles(missing).catch(() => ({}))
  if (Object.keys(loaded).length) profiles.value = { ...profiles.value, ...loaded }
}

async function loadCatalog() {
  catalogLoading.value = true
  try {
    const list = await listPublicWorlds()
    catalog.value = list
    void hydrateOwners(list)
  } catch (e: any) {
    toast.error('Не удалось загрузить каталог миров: ' + errorText(e))
  } finally {
    catalogLoading.value = false
  }
}

async function loadMyWorlds() {
  if (!session.user) {
    mineWorlds.value = []
    incoming.value = []
    sentRequests.value = []
    return
  }
  mineLoading.value = true
  try {
    const list = await myWorlds(session.user.uid)
    mineWorlds.value = list
    void hydrateOwners(list)
    for (const w of list) {
      void getCountFromServer(coll(w.id, 'members'))
        .then((s) => { memberCounts.value = { ...memberCounts.value, [w.id]: s.data().count } })
        .catch(() => {})
    }
    void loadRequests()
  } catch (e: any) {
    toast.error('Не удалось загрузить ваши миры: ' + errorText(e))
  } finally {
    mineLoading.value = false
  }
}

async function refreshCurrent() {
  if (tab.value === 'catalog') await loadCatalog()
  else if (tab.value === 'mine') await loadMyWorlds()
  else await loadRequests()
}

onMounted(() => {
  document.title = 'Миры — Вики сеттинга'
  void loadCatalog()
})
watch(() => session.user?.uid, () => { void loadMyWorlds() }, { immediate: true })

// ---------- join requests ----------
const incoming = ref<Array<{ wid: string; name: string; canMaster: boolean; rows: JoinRequest[] }>>([])
const sentRequests = ref<Array<JoinRequest & { wid: string }>>([])
const reqLoading = ref(false)

async function loadRequests() {
  if (!session.user) return
  reqLoading.value = true
  try {
    const run = mineWorlds.value.filter((w) => w.role === 'owner' || w.role === 'master')
    const res = await Promise.all(
      run.map((w) =>
        pendingRequests(w.id)
          .then((rows) => ({ wid: w.id, name: w.name, canMaster: w.role === 'owner', rows }))
          .catch(() => ({ wid: w.id, name: w.name, canMaster: false, rows: [] as JoinRequest[] })),
      ),
    )
    incoming.value = res.filter((g) => g.rows.length)
    sentRequests.value = await myJoinRequests(session.user.uid).catch(() => [])
  } finally {
    reqLoading.value = false
  }
}
const incomingCount = computed(() => incoming.value.reduce((n, g) => n + g.rows.length, 0))
const requestsOf = (wid: string) => incoming.value.find((g) => g.wid === wid)?.rows.length ?? 0
const myRequestFor = (wid: string) => sentRequests.value.find((r) => r.wid === wid) ?? null
function requestUrl(r: JoinRequest & { wid: string }) { return `#${r.fromPath && r.fromPath !== '/' ? r.fromPath : `/w/${r.wid}`}` }
async function withdraw(r: JoinRequest & { wid: string }) {
  await cancelJoinRequest(r.wid, r.uid)
  toast.success(r.status === 'rejected' ? 'Заявка удалена' : 'Заявка отменена')
  sentRequests.value = sentRequests.value.filter((x) => x.wid !== r.wid)
}

// ---------- quick join request from catalog ----------
const requestTarget = ref<World | null>(null)
const requestMsg = ref('')
const requestBusy = ref(false)
function openRequestModal(w: World) {
  if (!session.user) {
    void router.push({ name: 'login', query: { next: `/w/${w.id}` } })
    return
  }
  requestTarget.value = w
  requestMsg.value = ''
}
async function submitJoinRequest() {
  if (!session.user || !requestTarget.value || requestBusy.value) return
  requestBusy.value = true
  try {
    const r = await sendJoinRequest(requestTarget.value.id, session.me!, requestMsg.value, `/w/${requestTarget.value.id}`, requestTarget.value.name)
    sentRequests.value = [{ ...r, wid: requestTarget.value.id }, ...sentRequests.value.filter((x) => x.wid !== requestTarget.value!.id)]
    requestTarget.value = null
    toast.success('Заявка отправлена мастеру мира')
  } catch (e: any) {
    toast.error(e?.message ?? errorText(e))
  } finally {
    requestBusy.value = false
  }
}

// ---------- filters & sorting ----------
const filters = ref<WorldFilterState>(defaultWorldFilters())
const activeFilterCount = computed(() => countActiveWorldFilters(filters.value))

// Reset tab-only filters (role / access) when switching to catalog
watch(tab, (t) => {
  if (t === 'catalog') {
    filters.value.role = 'all'
    filters.value.access = 'all'
  }
})

const sourceWorlds = computed<World[]>(() => (tab.value === 'mine' ? mineWorlds.value : catalog.value))
const facets = computed(() => extractWorldFacets(sourceWorlds.value))
const filteredWorlds = computed(() => filterWorlds(sourceWorlds.value, filters.value, {
  roles: myRolesMap.value,
  ownerNames: ownerNamesMap.value,
  memberCounts: memberCounts.value,
}))

function resetFilters() {
  const keepSort = filters.value.sort
  filters.value = { ...defaultWorldFilters(), sort: keepSort }
}

function toggleGenre(genre: string) {
  const key = genre.toLowerCase()
  const idx = filters.value.genres.findIndex((g) => g.toLowerCase() === key)
  if (idx >= 0) filters.value.genres.splice(idx, 1)
  else filters.value.genres.push(genre)
}
const hasGenre = (genre: string) => filters.value.genres.some((g) => g.toLowerCase() === genre.toLowerCase())

// ---------- create world ----------
const creating = ref(false)
const newWorld = ref({ name: '', description: '', system: '', genres: [] as string[], isPublic: false, recruiting: false })
const createBusy = ref(false)
function openCreate() {
  if (!session.user) {
    void router.push({ name: 'login', query: { next: '/worlds' } })
    return
  }
  newWorld.value = { name: '', description: '', system: '', genres: [], isPublic: false, recruiting: false }
  creating.value = true
}
async function create() {
  if (!session.user || !newWorld.value.name.trim()) return
  createBusy.value = true
  try {
    const id = await createWorld(
      session.me!,
      newWorld.value.name.trim(),
      newWorld.value.description.trim(),
      newWorld.value.isPublic,
      {
        system: normalizeSystem(newWorld.value.system),
        genres: normalizeCatalogTags(newWorld.value.genres),
        recruiting: newWorld.value.recruiting,
      },
    )
    void router.push({ name: 'dashboard', params: { wid: id } })
  } catch (e: any) {
    toast.error('Не удалось создать мир: ' + errorText(e))
  } finally {
    createBusy.value = false
  }
}

async function leave(w: MyWorld) {
  if (!confirm(`Выйти из мира «${w.name}»? Вернуться можно будет только по новому приглашению.`)) return
  await leaveWorldById(w.id, session.user!.uid)
  toast.success('Вы вышли из мира')
  await loadMyWorlds()
}

// «Мои персонажи» on a world card
const charNames = ref<Record<string, string | null>>({})
async function loadCharNames(wid: string, ids: string[]) {
  for (const id of ids) {
    const k = `${wid}/${id}`
    if (k in charNames.value) continue
    charNames.value = { ...charNames.value, [k]: '' }
    const d = await getDoc(docRef(wid, 'entities', id)).catch(() => null)
    const e = d?.exists() ? d.data() : null
    charNames.value = { ...charNames.value, [k]: e && !e.deleted ? String(e.name ?? '') : null }
  }
}

const ROLE: Record<Role, string> = { owner: 'Владелец', master: 'Мастер', player: 'Игрок' }
const ownerLabel = (w: World) => w.ownerName || profiles.value[w.ownerId]?.displayName || ''
const ownerPhoto = (w: World) => profiles.value[w.ownerId]?.photoURL ?? null
const membersOf = (w: World) => worldMembersCount(w, { memberCounts: memberCounts.value })
const articlesOf = (w: World) => worldArticlesCount(w)
const myOf = (wid: string) => myWorldById.value.get(wid) ?? null
const isLoading = computed(() => (tab.value === 'mine' ? mineLoading.value : catalogLoading.value))
</script>

<template>
  <div class="hub-page">
    <!-- ============ Header ============ -->
    <header class="hub-head">
      <div class="grow" style="min-width: 0">
        <div class="row gap-sm wrap">
          <h1 class="hub-title"><Icon name="globe" :size="30" class="hub-ico" /> Миры</h1>
          <span v-if="!catalogLoading" class="badge">{{ catalog.length }} {{ plural(catalog.length, 'мир', 'мира', 'миров') }} в каталоге</span>
        </div>
        <p class="muted hub-lead">
          Открытые сеттинги и энциклопедии сообщества: статьи о персонажах, локациях, фракциях, интерактивные карты и хронологии.
        </p>
      </div>
      <div class="row gap-sm wrap">
        <button class="btn btn-primary" @click="openCreate"><Icon name="plus" :size="16" /> Новый мир</button>
      </div>
    </header>

    <!-- ============ Tabs ============ -->
    <div class="tabs hub-tabs">
      <button class="tab" :class="{ on: tab === 'catalog' }" @click="setTab('catalog')">
        <Icon name="compass" :size="16" /> Каталог миров <span class="count">{{ catalog.length }}</span>
      </button>
      <button v-if="session.user" class="tab" :class="{ on: tab === 'mine' }" @click="setTab('mine')">
        <Icon name="castle" :size="16" /> Мои миры <span class="count">{{ mineWorlds.length }}</span>
      </button>
      <button v-if="session.user" class="tab" :class="{ on: tab === 'requests' }" @click="setTab('requests')">
        <Icon name="mail" :size="16" /> Заявки
        <span v-if="incomingCount" class="count count-alert">{{ incomingCount }}</span>
        <span v-else-if="sentRequests.length" class="count">{{ sentRequests.length }}</span>
      </button>
    </div>

    <!-- ============ Catalog & My Worlds ============ -->
    <template v-if="tab === 'catalog' || tab === 'mine'">
      <!-- Search & Filters bar -->
      <section class="card filter-panel">
        <div class="fp-top">
          <label class="search-box grow">
            <Icon name="search" :size="16" class="sb-ico" />
            <input
              v-model="filters.query"
              class="input sb-input"
              type="search"
              placeholder="Поиск по названию, описанию, системе, жанру, автору…"
              aria-label="Поиск миров"
            />
            <button v-if="filters.query" type="button" class="icon-btn sb-clear" title="Очистить поиск" @click="filters.query = ''">
              <Icon name="x" :size="14" />
            </button>
          </label>

          <div class="row gap-sm wrap fp-actions">
            <select v-model="filters.sort" class="input fp-select" aria-label="Сортировка">
              <option value="updated">Недавно обновлённые</option>
              <option value="newest">Сначала новые</option>
              <option value="popular">По популярности</option>
              <option value="name">По названию (А–Я)</option>
            </select>

            <div class="view-switch" role="group" aria-label="Вид отображения">
              <button type="button" class="vs-btn" :class="{ on: viewMode === 'grid' }" title="Карточки" @click="setViewMode('grid')">
                <Icon name="layout-grid" :size="15" />
              </button>
              <button type="button" class="vs-btn" :class="{ on: viewMode === 'list' }" title="Список" @click="setViewMode('list')">
                <Icon name="layout-list" :size="15" />
              </button>
            </div>

            <button type="button" class="icon-btn" title="Обновить список" :disabled="isLoading" @click="refreshCurrent">
              <Icon name="refresh-cw" :size="16" :class="{ spin: isLoading }" />
            </button>
          </div>
        </div>

        <!-- Secondary filter controls -->
        <div class="fp-controls">
          <button
            type="button"
            class="pill-toggle"
            :class="{ on: filters.recruitingOnly }"
            @click="filters.recruitingOnly = !filters.recruitingOnly"
          >
            <Icon name="user-plus" :size="14" /> Ищут игроков
            <span v-if="facets.recruitingCount" class="pt-count">{{ facets.recruitingCount }}</span>
          </button>

          <select v-if="facets.systems.length" v-model="filters.system" class="input fp-select-sm" aria-label="Игровая система">
            <option value="">Любая система</option>
            <option v-for="s in facets.systems" :key="s.value" :value="s.value">{{ s.value }} ({{ s.count }})</option>
          </select>

          <template v-if="tab === 'mine'">
            <select v-model="filters.role" class="input fp-select-sm" aria-label="Моя роль">
              <option value="all">Любая роль</option>
              <option value="owner">Владелец</option>
              <option value="master">Мастер</option>
              <option value="player">Игрок</option>
            </select>
            <select v-model="filters.access" class="input fp-select-sm" aria-label="Доступность мира">
              <option value="all">Открытые и закрытые</option>
              <option value="public">Только открытые</option>
              <option value="private">Только закрытые</option>
            </select>
          </template>

          <button v-if="activeFilterCount" type="button" class="btn btn-sm btn-ghost" @click="resetFilters">
            <Icon name="rotate-ccw" :size="13" /> Сбросить ({{ activeFilterCount }})
          </button>
        </div>

        <!-- Genre facet chips -->
        <div v-if="facets.genres.length" class="fp-genres">
          <span class="faint small fp-genres-label"><Icon name="tag" :size="12" /> Жанры:</span>
          <button
            v-for="g in facets.genres"
            :key="g.value"
            type="button"
            class="genre-pill"
            :class="{ on: hasGenre(g.value) }"
            @click="toggleGenre(g.value)"
          >
            {{ g.value }} <span class="gp-cnt">{{ g.count }}</span>
          </button>
        </div>
      </section>

      <!-- Results count / guest hint -->
      <div class="results-bar">
        <span class="muted small">
          <template v-if="activeFilterCount">
            Найдено <b>{{ filteredWorlds.length }}</b> из {{ sourceWorlds.length }} {{ plural(sourceWorlds.length, 'мира', 'миров', 'миров') }}
          </template>
          <template v-else>
            {{ filteredWorlds.length }} {{ plural(filteredWorlds.length, 'мир', 'мира', 'миров') }}
          </template>
        </span>
        <span v-if="!session.user && tab === 'catalog'" class="faint small">
          <RouterLink :to="{ name: 'login', query: { next: '/worlds' } }">Войдите</RouterLink>, чтобы создать свой мир или попросить доступ к сеттингу.
        </span>
      </div>

      <!-- Loading -->
      <div v-if="isLoading && !sourceWorlds.length" class="card empty">
        <Icon name="refresh-cw" class="spin" :size="24" />
        <span>Загружаем миры…</span>
      </div>

      <!-- Empty state -->
      <div v-else-if="!filteredWorlds.length" class="card empty">
        <Icon :name="activeFilterCount ? 'search' : 'globe'" :size="36" />
        <template v-if="activeFilterCount">
          <p style="margin: 0">По заданным фильтрам миров не найдено.</p>
          <button class="btn btn-sm" @click="resetFilters"><Icon name="rotate-ccw" :size="14" /> Сбросить фильтры</button>
        </template>
        <template v-else-if="tab === 'mine'">
          <p style="margin: 0; max-width: 520px">У вас пока нет своих миров. Создайте собственный сеттинг или откройте каталог и попросите доступ к одному из открытых миров.</p>
          <div class="row gap-sm wrap" style="justify-content: center">
            <button class="btn btn-primary" @click="openCreate"><Icon name="plus" :size="15" /> Создать первый мир</button>
            <button class="btn" @click="setTab('catalog')"><Icon name="compass" :size="15" /> Смотреть каталог</button>
          </div>
        </template>
        <template v-else>
          <p style="margin: 0; max-width: 520px">В каталоге пока нет открытых миров. Сделайте свой мир открытым в настройках, чтобы он появился здесь!</p>
          <button class="btn btn-primary" @click="openCreate"><Icon name="plus" :size="15" /> Создать открытый мир</button>
        </template>
      </div>

      <!-- Cards Grid or Compact List -->
      <div v-else :class="viewMode === 'grid' ? 'world-grid' : 'world-list'">
        <article v-for="w in filteredWorlds" :key="w.id" class="wcard" :class="{ 'is-list': viewMode === 'list' }">
          <!-- Cover -->
          <RouterLink class="wcard-cover" :to="{ name: 'dashboard', params: { wid: w.id } }">
            <WorldImage
              :wid="w.id"
              :image-id="w.headerImageId || w.imageId"
              :crop="w.headerImageId ? (w.headerCrop ?? null) : (w.imageCrop ?? null)"
              :uid="myOf(w.id) ? session.user?.uid ?? null : null"
              :role="myOf(w.id)?.role ?? null"
            >
              <div class="wcard-ph"><Icon name="castle" :size="viewMode === 'grid' ? 38 : 26" /></div>
            </WorldImage>

            <div class="wcard-badges-tl">
              <span v-if="worldSystemOf(w)" class="cover-pill">{{ worldSystemOf(w) }}</span>
            </div>
            <div class="wcard-badges-tr">
              <span v-if="w.recruiting" class="cover-pill cover-pill-recruit"><Icon name="user-plus" :size="11" /> Ищут игроков</span>
              <span v-if="myOf(w.id)" class="cover-pill cover-pill-role">{{ ROLE[myOf(w.id)!.role] }}</span>
              <span v-else-if="!w.isPublic" class="cover-pill"><Icon name="lock" :size="11" /> Закрытый</span>
            </div>

            <!-- Small circular emblem overlay if world has separate header + emblem -->
            <span v-if="viewMode === 'grid' && w.headerImageId && w.imageId" class="wcard-emblem">
              <WorldImage
                :wid="w.id"
                :image-id="w.imageId"
                :crop="w.imageCrop ?? null"
                :uid="myOf(w.id) ? session.user?.uid ?? null : null"
                :role="myOf(w.id)?.role ?? null"
              />
            </span>
          </RouterLink>

          <!-- Main body -->
          <div class="wcard-body">
            <div class="wcard-head">
              <RouterLink class="wcard-name" :to="{ name: 'dashboard', params: { wid: w.id } }">{{ w.name }}</RouterLink>
              <span v-if="tab === 'mine' && !w.isPublic" class="badge" title="Доступ только участникам"><Icon name="lock" :size="11" /> закрытый</span>
              <span v-else-if="tab === 'mine' && w.hiddenFromCatalog" class="badge" title="Открыт по ссылке, но скрыт из каталога"><Icon name="eye-off" :size="11" /> скрыт из каталога</span>
              <button v-if="requestsOf(w.id)" class="badge req-badge" @click="setTab('requests')">
                <Icon name="mail" :size="11" /> {{ requestsOf(w.id) }} {{ plural(requestsOf(w.id), 'заявка', 'заявки', 'заявок') }}
              </button>
            </div>

            <p v-if="w.description" class="wcard-desc">{{ w.description }}</p>

            <div v-if="worldGenresOf(w).length" class="wcard-genres">
              <button
                v-for="g in worldGenresOf(w).slice(0, 4)"
                :key="g"
                type="button"
                class="mini-tag"
                :class="{ on: hasGenre(g) }"
                :title="`Фильтр по жанру «${g}»`"
                @click="toggleGenre(g)"
              >
                {{ g }}
              </button>
              <span v-if="worldGenresOf(w).length > 4" class="faint small">+{{ worldGenresOf(w).length - 4 }}</span>
            </div>

            <div class="wcard-meta faint small">
              <RouterLink v-if="ownerLabel(w)" class="owner-link" :to="{ name: 'user', params: { uid: w.ownerId } }" title="Автор мира">
                <span class="owner-av"><img v-if="ownerPhoto(w)" :src="ownerPhoto(w)!" alt="" referrerpolicy="no-referrer" /><Icon v-else name="user" :size="10" /></span>
                <span class="ellipsis">{{ ownerLabel(w) }}</span>
              </RouterLink>
              <span v-if="membersOf(w)" title="Участников"><Icon name="users" :size="12" /> {{ membersOf(w) }}</span>
              <span v-if="articlesOf(w)" title="Статей в энциклопедии"><Icon name="book-open" :size="12" /> {{ articlesOf(w) }}</span>
              <span :title="formatDate(w.updatedAt)"><Icon name="clock" :size="12" /> {{ relativeTime(w.updatedAt) }}</span>
            </div>
          </div>

          <!-- Actions -->
          <div class="wcard-actions">
            <RouterLink class="btn btn-sm btn-primary" :to="{ name: 'dashboard', params: { wid: w.id } }">
              <Icon name="book-open" :size="14" /> Открыть
            </RouterLink>

            <!-- Member quick actions -->
            <template v-if="myOf(w.id)">
              <RouterLink
                v-if="myOf(w.id)!.role === 'owner' || myOf(w.id)!.role === 'master'"
                class="btn btn-sm btn-ghost"
                :to="{ name: 'settings', params: { wid: w.id, tab: 'general' } }"
              >
                <Icon name="settings" :size="14" /> Настройки
              </RouterLink>

              <RouterLink
                v-if="characterIdsOf(myOf(w.id)!.membership).length === 1"
                class="btn btn-sm btn-ghost"
                :to="{ name: 'entity', params: { wid: w.id, eid: characterIdsOf(myOf(w.id)!.membership)[0] } }"
              >
                <Icon name="user" :size="14" /> Персонаж
              </RouterLink>
              <Dropdown v-else-if="characterIdsOf(myOf(w.id)!.membership).length > 1" placement="bottom-start">
                <template #trigger>
                  <button class="btn btn-sm btn-ghost" @click="loadCharNames(w.id, characterIdsOf(myOf(w.id)!.membership))">
                    <Icon name="user" :size="14" /> Персонажи · {{ characterIdsOf(myOf(w.id)!.membership).length }}
                  </button>
                </template>
                <div class="menu">
                  <template v-for="id in characterIdsOf(myOf(w.id)!.membership)" :key="id">
                    <RouterLink v-if="charNames[`${w.id}/${id}`] !== null" class="menu-item" :to="{ name: 'entity', params: { wid: w.id, eid: id } }">
                      <Icon name="user" :size="15" /> {{ charNames[`${w.id}/${id}`] || '…' }}
                    </RouterLink>
                  </template>
                </div>
              </Dropdown>

              <Dropdown v-if="myOf(w.id)!.role !== 'owner'" placement="bottom-end" class="actions-end">
                <template #trigger><button class="icon-btn" title="Ещё"><Icon name="more-horizontal" /></button></template>
                <div class="menu">
                  <RouterLink v-if="myOf(w.id)!.role === 'master'" class="menu-item" :to="{ name: 'settings', params: { wid: w.id, tab: 'members' } }"><Icon name="users" :size="15" /> Участники</RouterLink>
                  <button class="menu-item danger" @click="leave(myOf(w.id)!)"><Icon name="log-out" :size="15" /> Выйти из мира</button>
                </div>
              </Dropdown>
            </template>

            <!-- Non-member join request action -->
            <template v-else>
              <button
                v-if="myRequestFor(w.id)?.status === 'pending'"
                type="button"
                class="btn btn-sm btn-ghost"
                @click="setTab('requests')"
              >
                <Icon name="clock" :size="14" /> Заявка отправлена
              </button>
              <button
                v-else-if="myRequestFor(w.id)?.status === 'rejected'"
                type="button"
                class="btn btn-sm btn-ghost"
                @click="setTab('requests')"
              >
                <Icon name="x" :size="14" /> Отклонена
              </button>
              <button
                v-else
                type="button"
                class="btn btn-sm"
                @click="openRequestModal(w)"
              >
                <Icon name="user-plus" :size="14" /> Попросить доступ
              </button>
            </template>
          </div>
        </article>
      </div>
    </template>

    <!-- ============ Requests tab ============ -->
    <div v-else class="stack" style="max-width: 880px">
      <div class="row gap">
        <h2 class="grow" style="margin: 0">Заявки в мои миры</h2>
        <button class="btn btn-sm btn-ghost" :disabled="reqLoading" @click="loadRequests">
          <Icon name="refresh-cw" :size="14" :class="{ spin: reqLoading }" /> Обновить
        </button>
      </div>
      <div v-if="!incoming.length" class="card empty">Новых заявок нет. Когда кто-то попросит доступ к вашему миру, заявка появится здесь и в настройках мира.</div>
      <section v-for="g in incoming" :key="g.wid" class="card card-pad">
        <div class="row gap" style="margin-bottom: 4px">
          <RouterLink class="grow" :to="{ name: 'settings', params: { wid: g.wid, tab: 'members' } }"><b>{{ g.name }}</b></RouterLink>
          <span class="faint small">{{ g.rows.length }} {{ plural(g.rows.length, 'заявка', 'заявки', 'заявок') }}</span>
        </div>
        <JoinRequestRow v-for="r in g.rows" :key="r.uid" :wid="g.wid" :request="r" :can-master="g.canMaster" :world-name="g.name" @done="loadRequests" />
      </section>

      <h2 style="margin: 16px 0 0">Мои отправленные заявки</h2>
      <div v-if="!sentRequests.length" class="card empty">Вы ни у кого не просили доступ.</div>
      <section v-else class="card card-pad stack-sm">
        <div v-for="r in sentRequests" :key="r.wid" class="rel-row">
          <Icon :name="r.status === 'pending' ? 'clock' : 'x'" :size="16" :style="{ color: r.status === 'pending' ? 'var(--accent)' : 'var(--danger)' }" />
          <span class="grow">
            <a :href="requestUrl(r)"><b>{{ r.worldName || 'Мир' }}</b></a>
            <span class="faint small"> · {{ r.status === 'pending' ? 'ждёт ответа мастера' : 'отклонена' }} · отправлена {{ formatDate(r.createdAt) }}</span>
          </span>
          <button class="btn btn-sm btn-ghost" @click="withdraw(r)">{{ r.status === 'pending' ? 'Отменить' : 'Удалить' }}</button>
        </div>
      </section>
    </div>

    <!-- ============ Create World Modal ============ -->
    <Modal v-if="creating" title="Новый мир" width="600px" @close="creating = false">
      <form class="stack" @submit.prevent="create">
        <label class="field">
          <span>Название</span>
          <input v-model="newWorld.name" class="input" placeholder="Дезремон" maxlength="120" autofocus />
        </label>
        <label class="field">
          <span>Короткое описание</span>
          <textarea v-model="newWorld.description" class="input" rows="3" placeholder="О чём этот сеттинг, его атмосфера и особенности…" />
        </label>
        <label class="field">
          <span>Игровая система (необязательно)</span>
          <input v-model="newWorld.system" class="input" list="world-system-presets" maxlength="60" placeholder="Например: Pathfinder 2e, D&D 5e…" />
          <datalist id="world-system-presets">
            <option v-for="s in SYSTEM_PRESETS" :key="s" :value="s" />
          </datalist>
        </label>
        <div class="field">
          <span>Жанры и теги сеттинга</span>
          <CatalogTagPicker v-model="newWorld.genres" />
        </div>
        <label class="check">
          <input v-model="newWorld.isPublic" type="checkbox" />
          Открытый мир: виден в общем каталоге, статьи с видимостью «всем» читаются без входа
        </label>
        <label class="check">
          <input v-model="newWorld.recruiting" type="checkbox" />
          Ищем игроков или мастеров (отметит мир в каталоге)
        </label>
        <div class="row gap-sm">
          <button type="submit" class="btn btn-primary" :disabled="!newWorld.name.trim() || createBusy">
            <Icon name="plus" :size="15" /> Создать мир
          </button>
          <button type="button" class="btn btn-ghost" @click="creating = false">Отмена</button>
        </div>
      </form>
    </Modal>

    <!-- ============ Quick Join Request Modal ============ -->
    <Modal v-if="requestTarget" title="Попросить доступ к миру" width="520px" @close="requestTarget = null">
      <div class="stack">
        <p style="margin: 0">
          Мастер мира <b>«{{ requestTarget.name }}»</b> получит вашу заявку и сможет принять вас участником.
        </p>
        <label class="field">
          <span>Сообщение мастеру (необязательно)</span>
          <textarea v-model="requestMsg" class="input" rows="3" maxlength="1000" placeholder="Расскажите, кто вы и почему интересен этот сеттинг…" />
        </label>
        <p class="faint small" style="margin: 0">Мастер увидит ваше имя «{{ session.displayName() }}» и почту {{ session.user?.email }}.</p>
      </div>
      <template #footer>
        <button class="btn" @click="requestTarget = null">Отмена</button>
        <button class="btn btn-primary" :disabled="requestBusy" @click="submitJoinRequest">
          <Icon name="send" :size="14" /> Отправить заявку
        </button>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
.hub-page { max-width: 1240px; margin: 0 auto; padding: 22px 24px 64px; }
.hub-head { display: flex; align-items: flex-start; gap: 16px; flex-wrap: wrap; margin-bottom: 14px; }
.hub-title { margin: 0; display: inline-flex; align-items: center; gap: 10px; font-size: clamp(28px, 3.6vw, 36px); line-height: 1.1; }
.hub-ico { color: var(--accent); flex-shrink: 0; }
.hub-lead { margin: 6px 0 0; max-width: 760px; font-size: 14.5px; line-height: 1.5; }
.hub-tabs { margin-bottom: 16px; }
.count-alert { background: var(--danger); color: #fff; }

/* Filter toolbar */
.filter-panel { padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; margin-bottom: 12px; }
.fp-top { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.search-box { position: relative; display: flex; align-items: center; min-width: 220px; }
.sb-ico { position: absolute; left: 11px; color: var(--text-faint); pointer-events: none; }
.sb-input { width: 100%; padding-left: 34px; padding-right: 32px; }
.sb-clear { position: absolute; right: 4px; width: 26px; height: 26px; }
.fp-select { width: auto; min-width: 185px; }
.fp-select-sm { width: auto; min-width: 155px; padding: 6px 10px; font-size: 13.5px; }
.fp-controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

.view-switch { display: inline-flex; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--surface-2); }
.vs-btn { border: 0; background: transparent; color: var(--text-muted); padding: 7px 10px; cursor: pointer; display: inline-flex; align-items: center; }
.vs-btn:hover { color: var(--text); }
.vs-btn.on { background: var(--accent-soft); color: var(--accent); }

.pill-toggle {
  display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px;
  border: 1px solid var(--border); background: var(--surface-2); color: var(--text-muted);
  font-size: 13.5px; cursor: pointer; transition: border-color .12s, background .12s, color .12s;
}
.pill-toggle:hover { border-color: var(--accent); color: var(--text); }
.pill-toggle.on {
  border-color: color-mix(in srgb, var(--success) 55%, var(--border));
  background: color-mix(in srgb, var(--success) 16%, transparent);
  color: var(--text); font-weight: 500;
}
.pill-toggle.on > .icon { color: var(--success); }
.pt-count { font-size: 11.5px; padding: 1px 6px; border-radius: 999px; background: var(--surface-3); color: var(--text-muted); }

.fp-genres { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding-top: 8px; border-top: 1px solid var(--border); }
.fp-genres-label { display: inline-flex; align-items: center; gap: 4px; margin-right: 2px; }
.genre-pill {
  display: inline-flex; align-items: center; gap: 5px; padding: 3px 10px; border-radius: 999px;
  border: 1px solid var(--border); background: var(--surface-2); color: var(--text-muted);
  font-size: 12.5px; cursor: pointer; transition: border-color .12s, background .12s, color .12s;
}
.genre-pill:hover { border-color: var(--accent); color: var(--text); }
.genre-pill.on { border-color: var(--accent); background: var(--accent-soft); color: var(--text); font-weight: 500; }
.gp-cnt { font-size: 11px; color: var(--text-faint); }

.results-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin: 4px 2px 12px; }

/* Grid & List */
.world-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(310px, 1fr)); gap: 16px; }
.world-list { display: flex; flex-direction: column; gap: 10px; }

.wcard {
  display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--border);
  border-radius: 14px; overflow: hidden; transition: border-color .15s, box-shadow .15s, transform .15s;
}
.wcard:hover { border-color: var(--accent); box-shadow: var(--shadow); transform: translateY(-1px); }

.wcard-cover {
  position: relative; height: 156px; display: block; overflow: hidden; text-decoration: none !important;
  background: linear-gradient(135deg, color-mix(in srgb, var(--accent) 30%, var(--surface-2)), var(--surface-3));
}
.wcard-cover :deep(img) { width: 100%; height: 100%; object-fit: cover; display: block; transition: transform .25s ease; }
.wcard:hover .wcard-cover :deep(img) { transform: scale(1.03); }
.wcard-ph { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; color: var(--text-faint); }

.wcard-badges-tl, .wcard-badges-tr { position: absolute; top: 9px; display: flex; gap: 5px; flex-wrap: wrap; z-index: 2; }
.wcard-badges-tl { left: 9px; max-width: 55%; }
.wcard-badges-tr { right: 9px; justify-content: flex-end; max-width: 60%; }
.cover-pill {
  display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 999px;
  background: rgb(14 14 18 / 72%); backdrop-filter: blur(4px); color: #fff;
  font-size: 11.5px; font-weight: 500; line-height: 1.2;
}
.cover-pill-recruit { background: color-mix(in srgb, var(--success) 86%, #000); color: #fff; }
.cover-pill-role { background: color-mix(in srgb, var(--accent) 85%, #000); color: #fff; }

.wcard-emblem {
  position: absolute; left: 12px; bottom: 10px; width: 42px; height: 42px; border-radius: 10px;
  overflow: hidden; border: 2px solid var(--surface); background: var(--surface-2); box-shadow: 0 2px 8px rgb(0 0 0 / 35%);
}
.wcard-emblem :deep(img) { width: 100%; height: 100%; object-fit: cover; }

.wcard-body { padding: 13px 15px 8px; flex: 1; display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.wcard-head { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.wcard-name { font: 700 21px/1.18 var(--font-head); color: var(--text); text-decoration: none !important; overflow-wrap: anywhere; }
.wcard-name:hover { color: var(--accent); }
.wcard-desc {
  margin: 0; color: var(--text-muted); font-size: 13.5px; line-height: 1.48;
  display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
}
.wcard-genres { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin-top: 2px; }
.mini-tag {
  padding: 2px 8px; border-radius: 999px; border: 1px solid var(--border);
  background: var(--surface-2); color: var(--text-muted); font-size: 11.5px; cursor: pointer;
}
.mini-tag:hover, .mini-tag.on { border-color: var(--accent); background: var(--accent-soft); color: var(--text); }

.wcard-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; margin-top: auto; padding-top: 4px; }
.wcard-meta > span { display: inline-flex; align-items: center; gap: 4px; }
.owner-link { display: inline-flex; align-items: center; gap: 5px; color: var(--text-muted); text-decoration: none; max-width: 170px; }
.owner-link:hover { color: var(--accent); }
.owner-av {
  width: 18px; height: 18px; border-radius: 50%; overflow: hidden; flex-shrink: 0;
  background: var(--surface-3); display: inline-flex; align-items: center; justify-content: center;
}
.owner-av img { width: 100%; height: 100%; object-fit: cover; }

.wcard-actions {
  display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
  padding: 9px 14px 12px; border-top: 1px solid var(--border); background: color-mix(in srgb, var(--surface-2) 50%, var(--surface));
}
.actions-end { margin-left: auto; }
.req-badge { border: 0; cursor: pointer; background: var(--danger); color: #fff; }

/* List layout */
.wcard.is-list { flex-direction: row; align-items: stretch; }
.wcard.is-list:hover { transform: none; }
.wcard.is-list .wcard-cover { width: 190px; height: auto; min-height: 120px; flex-shrink: 0; }
.wcard.is-list .wcard-desc { -webkit-line-clamp: 2; }
.wcard.is-list .wcard-actions {
  flex-direction: column; justify-content: center; align-items: stretch; flex-shrink: 0;
  min-width: 156px; border-top: 0; border-left: 1px solid var(--border); padding: 12px;
}
.wcard.is-list .actions-end { margin-left: 0; align-self: flex-end; }

@media (max-width: 820px) {
  .wcard.is-list { flex-direction: column; }
  .wcard.is-list .wcard-cover { width: 100%; height: 130px; }
  .wcard.is-list .wcard-actions { flex-direction: row; border-left: 0; border-top: 1px solid var(--border); min-width: 0; }
}
@media (max-width: 720px) {
  .hub-page { padding: 16px 14px 52px; }
  .world-grid { grid-template-columns: 1fr; }
  .fp-select, .fp-select-sm { flex: 1; min-width: 140px; }
}
</style>
