<script setup lang="ts">
// «Игры» — service-wide game finder (catalog of listed & recruiting games), user's own games, and applications.
// Open to guests (browsing the catalog) and signed-in users (my games, applications, quick game creation).
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSession } from '@/stores/session'
import { listPublicWorlds, myWorlds, type MyWorld } from '@/stores/world'
import { FORMAT_LABELS, STATUS_LABELS, listPublicCampaigns, watchMyCampaigns } from '@/data/campaigns'
import {
  campaignGenresOf,
  campaignPlayerCounts,
  campaignSystemOf,
  countActiveCampaignFilters,
  defaultCampaignFilters,
  extractCampaignFacets,
  filterCampaigns,
  type CampaignFilterState,
} from '@/data/catalog'
import {
  cancelCampaignApplication,
  myCampaignApplications,
  pendingCampaignApplications,
} from '@/data/campaignApplications'
import { readProfiles } from '@/data/profileCard'
import { errorText, formatDate, plural, relativeTime, untilTime } from '@/data/util'
import CampaignApplicationRow from '@/components/campaign/CampaignApplicationRow.vue'
import CampaignCover from '@/components/campaign/CampaignCover.vue'
import CampaignPreviewModal from '@/components/campaign/CampaignPreviewModal.vue'
import Icon from '@/components/common/Icon.vue'
import Modal from '@/components/common/Modal.vue'
import { toast } from '@/components/common/toast'
import type { Campaign, CampaignApplication, CampaignFormat, CampaignStatus, PublicProfile } from '@/model/types'

const session = useSession()
const route = useRoute()
const router = useRouter()

type Tab = 'catalog' | 'mine' | 'requests'
const tab = computed<Tab>(() => {
  const q = String(route.query.tab ?? '')
  if (q === 'requests' && session.user) return 'requests'
  if (q === 'mine' && session.user) return 'mine'
  return 'catalog'
})
function setTab(t: Tab) {
  if ((t === 'mine' || t === 'requests') && !session.user) {
    void router.push({ name: 'login', query: { next: `/campaigns?tab=${t}` } })
    return
  }
  void router.replace({ query: { tab: t === 'catalog' ? undefined : t } })
}

// ---------- view mode (grid / list) ----------
const VIEW_KEY = 'dw.campaigns.view'
const viewMode = ref<'grid' | 'list'>((() => {
  try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid' } catch { return 'grid' }
})())
function setViewMode(m: 'grid' | 'list') {
  viewMode.value = m
  try { localStorage.setItem(VIEW_KEY, m) } catch { /* private mode */ }
}

// ---------- data ----------
const catalog = ref<Campaign[]>([])
const catalogLoading = ref(true)
const mineRows = ref<Campaign[]>([])
const mineLoading = ref(false)
const userWorlds = ref<MyWorld[]>([])
const publicWorldIds = ref<Set<string>>(new Set())
const profiles = ref<Record<string, PublicProfile>>({})
let stopMine: (() => void) | null = null

const ownerNamesMap = computed<Record<string, string>>(() => {
  const out: Record<string, string> = {}
  for (const [uid, p] of Object.entries(profiles.value)) out[uid] = p.displayName
  return out
})
const masterWorldIds = computed(() => new Set(userWorlds.value.filter((w) => w.role === 'owner' || w.role === 'master').map((w) => w.id)))
const myWorldIds = computed(() => new Set(userWorlds.value.map((w) => w.id)))
const masterWorlds = computed(() => userWorlds.value.filter((w) => w.role === 'owner' || w.role === 'master'))

async function hydrateOwners(list: Campaign[]) {
  const missing = list.map((c) => c.ownerId).filter((u) => u && !profiles.value[u])
  if (!missing.length) return
  const loaded = await readProfiles(missing).catch(() => ({}))
  if (Object.keys(loaded).length) profiles.value = { ...profiles.value, ...loaded }
}

async function loadCatalog() {
  catalogLoading.value = true
  try {
    const [list, pubWorlds] = await Promise.all([
      listPublicCampaigns(),
      listPublicWorlds().catch(() => []),
    ])
    catalog.value = list
    publicWorldIds.value = new Set(pubWorlds.map((w) => w.id))
    void hydrateOwners(list)
  } catch (e: any) {
    toast.error('Не удалось загрузить каталог игр: ' + errorText(e))
  } finally {
    catalogLoading.value = false
  }
}

// ---------- applications ----------
const incoming = ref<Array<{ campaign: Campaign; rows: CampaignApplication[] }>>([])
const sentApps = ref<Array<CampaignApplication & { cid: string }>>([])
const reqLoading = ref(false)

async function loadApplications() {
  if (!session.user) {
    incoming.value = []
    sentApps.value = []
    return
  }
  reqLoading.value = true
  try {
    const uid = session.user.uid
    const gmCamps = mineRows.value.filter((c) => c.gmUids.includes(uid) || (c.worldId && masterWorldIds.value.has(c.worldId)))
    const [incRes, myRes] = await Promise.all([
      Promise.all(
        gmCamps.map((c) =>
          pendingCampaignApplications(c.id)
            .then((rows) => ({ campaign: c, rows }))
            .catch(() => ({ campaign: c, rows: [] as CampaignApplication[] })),
        ),
      ),
      myCampaignApplications(uid).catch(() => []),
    ])
    incoming.value = incRes.filter((g) => g.rows.length)
    sentApps.value = myRes
  } finally {
    reqLoading.value = false
  }
}

const incomingCount = computed(() => incoming.value.reduce((n, g) => n + g.rows.length, 0))
const appCountFor = (cid: string) => incoming.value.find((g) => g.campaign.id === cid)?.rows.length ?? 0
const myAppFor = (cid: string) => sentApps.value.find((a) => a.cid === cid) ?? null

async function withdrawApp(a: CampaignApplication & { cid: string }) {
  await cancelCampaignApplication(a.cid, a.uid)
  sentApps.value = sentApps.value.filter((x) => x.cid !== a.cid)
  toast.info(a.status === 'rejected' ? 'Заявка удалена' : 'Заявка отменена')
}

watch(() => session.user?.uid, (u) => {
  stopMine?.(); stopMine = null
  if (!u) {
    mineRows.value = []
    userWorlds.value = []
    incoming.value = []
    sentApps.value = []
    mineLoading.value = false
    return
  }
  mineLoading.value = true
  void myWorlds(u).then((w) => { userWorlds.value = w }).catch(() => {})
  stopMine = watchMyCampaigns(
    u,
    (rows) => {
      mineRows.value = rows
      mineLoading.value = false
      void hydrateOwners(rows)
      void loadApplications()
    },
    (e: any) => {
      mineLoading.value = false
      toast.error('Не удалось загрузить ваши игры: ' + errorText(e))
    },
  )
}, { immediate: true })

onMounted(() => {
  document.title = 'Игры — Вики сеттинга'
  void loadCatalog()
})
onBeforeUnmount(() => stopMine?.())

async function refreshCurrent() {
  if (tab.value === 'catalog') await loadCatalog()
  else if (tab.value === 'requests') await loadApplications()
  else {
    await loadCatalog()
    await loadApplications()
  }
}

// ---------- filters & sorting ----------
const filters = ref<CampaignFilterState>(defaultCampaignFilters('relevant'))
const activeFilterCount = computed(() => countActiveCampaignFilters(filters.value))

watch(tab, (t) => {
  if (t === 'catalog') filters.value.role = 'all'
})

const sourceCampaigns = computed<Campaign[]>(() => (tab.value === 'mine' ? mineRows.value : catalog.value))
const facets = computed(() => extractCampaignFacets(sourceCampaigns.value))
const filteredCampaigns = computed(() => filterCampaigns(sourceCampaigns.value, filters.value, {
  uid: session.user?.uid ?? null,
  ownerNames: ownerNamesMap.value,
}))

const ALL_STATUSES: CampaignStatus[] = ['planning', 'active', 'paused', 'finished']
const ALL_FORMATS: CampaignFormat[] = ['oneshot', 'short', 'long', 'open']

function toggleStatus(s: CampaignStatus) {
  const idx = filters.value.statuses.indexOf(s)
  if (idx >= 0) filters.value.statuses.splice(idx, 1)
  else filters.value.statuses.push(s)
}
function toggleFormat(f: CampaignFormat) {
  const idx = filters.value.formats.indexOf(f)
  if (idx >= 0) filters.value.formats.splice(idx, 1)
  else filters.value.formats.push(f)
}
function toggleGenre(g: string) {
  const key = g.toLowerCase()
  const idx = filters.value.genres.findIndex((x) => x.toLowerCase() === key)
  if (idx >= 0) filters.value.genres.splice(idx, 1)
  else filters.value.genres.push(g)
}
const hasGenre = (g: string) => filters.value.genres.some((x) => x.toLowerCase() === g.toLowerCase())

function resetFilters() {
  const keepSort = filters.value.sort
  filters.value = { ...defaultCampaignFilters(keepSort) }
}

// ---------- preview & application modal ----------
const previewCamp = ref<Campaign | null>(null)
const previewApply = ref(false)
function openPreview(c: Campaign, apply = false) {
  previewCamp.value = c
  previewApply.value = apply
}
function onApplied(app: CampaignApplication) {
  if (!previewCamp.value) return
  const cid = previewCamp.value.id
  sentApps.value = [{ ...app, cid }, ...sentApps.value.filter((x) => x.cid !== cid)]
}
function onCancelled(cid: string) {
  sentApps.value = sentApps.value.filter((x) => x.cid !== cid)
}

// ---------- quick create campaign (pick world) ----------
const pickingWorld = ref(false)
function openCreateGame() {
  if (!session.user) {
    void router.push({ name: 'login', query: { next: '/campaigns' } })
    return
  }
  if (masterWorlds.value.length === 1) {
    void router.push({ name: 'wcampaigns', params: { wid: masterWorlds.value[0].id }, query: { new: '1' } })
    return
  }
  pickingWorld.value = true
}
function createInWorld(wid: string) {
  pickingWorld.value = false
  void router.push({ name: 'wcampaigns', params: { wid }, query: { new: '1' } })
}

// ---------- helpers ----------
const uid = computed(() => session.user?.uid ?? '')
const canOpenGame = (c: Campaign) => !!uid.value && (c.memberUids.includes(uid.value) || (!!c.worldId && masterWorldIds.value.has(c.worldId)))
const worldAccessible = (c: Campaign) => !!c.worldId && (publicWorldIds.value.has(c.worldId) || myWorldIds.value.has(c.worldId))
const gameTarget = (c: Campaign) => (c.worldId ? { name: 'wcampaign', params: { wid: c.worldId, cid: c.id } } : { name: 'campaign', params: { cid: c.id } })
const ownerLabel = (c: Campaign) => c.ownerName || profiles.value[c.ownerId]?.displayName || ''
const ownerPhoto = (c: Campaign) => profiles.value[c.ownerId]?.photoURL ?? null
const isLoading = computed(() => (tab.value === 'mine' ? mineLoading.value : catalogLoading.value))
const upcomingOf = (c: Campaign) => (c.nextSessionAt && c.nextSessionAt > Date.now() ? c.nextSessionAt : null)
</script>

<template>
  <div class="hub-page">
    <!-- ============ Header ============ -->
    <header class="hub-head">
      <div class="grow" style="min-width: 0">
        <div class="row gap-sm wrap">
          <h1 class="hub-title"><Icon name="swords" :size="30" class="hub-ico" /> Игры</h1>
          <span v-if="!catalogLoading" class="badge">{{ catalog.length }} {{ plural(catalog.length, 'игра', 'игры', 'игр') }} в каталоге</span>
          <span v-if="!catalogLoading && facets.recruitingCount && tab === 'catalog'" class="badge badge-recruit">
            <Icon name="user-plus" :size="11" /> {{ facets.recruitingCount }} с набором
          </span>
        </div>
        <p class="muted hub-lead">
          Поиск настольных ролевых игр и кампейнов по всему сервису: отбирайте по системе, формату, статусу и открытому набору игроков.
        </p>
      </div>
      <div class="row gap-sm wrap">
        <button class="btn btn-primary" @click="openCreateGame"><Icon name="plus" :size="16" /> Новая игра</button>
      </div>
    </header>

    <!-- ============ Tabs ============ -->
    <div class="tabs hub-tabs">
      <button class="tab" :class="{ on: tab === 'catalog' }" @click="setTab('catalog')">
        <Icon name="search" :size="16" /> Каталог игр <span class="count">{{ catalog.length }}</span>
      </button>
      <button v-if="session.user" class="tab" :class="{ on: tab === 'mine' }" @click="setTab('mine')">
        <Icon name="swords" :size="16" /> Мои игры <span class="count">{{ mineRows.length }}</span>
      </button>
      <button v-if="session.user" class="tab" :class="{ on: tab === 'requests' }" @click="setTab('requests')">
        <Icon name="mail" :size="16" /> Заявки
        <span v-if="incomingCount" class="count count-alert">{{ incomingCount }}</span>
        <span v-else-if="sentApps.length" class="count">{{ sentApps.length }}</span>
      </button>
    </div>

    <!-- ============ Catalog & My Games ============ -->
    <template v-if="tab === 'catalog' || tab === 'mine'">
      <section class="card filter-panel">
        <!-- Row 1: search + sort + view -->
        <div class="fp-top">
          <label class="search-box grow">
            <Icon name="search" :size="16" class="sb-ico" />
            <input
              v-model="filters.query"
              class="input sb-input"
              type="search"
              placeholder="Поиск по названию, системе, жанру, миру, описанию, мастеру…"
              aria-label="Поиск игр"
            />
            <button v-if="filters.query" type="button" class="icon-btn sb-clear" title="Очистить поиск" @click="filters.query = ''">
              <Icon name="x" :size="14" />
            </button>
          </label>

          <div class="row gap-sm wrap">
            <select v-model="filters.sort" class="input fp-select" aria-label="Сортировка">
              <option value="relevant">Рекомендуемые</option>
              <option value="nextSession">Ближайшая сессия</option>
              <option value="updated">Недавно обновлённые</option>
              <option value="newest">Сначала новые</option>
              <option value="seats">Свободные места</option>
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

            <button type="button" class="icon-btn" title="Обновить" :disabled="isLoading" @click="refreshCurrent">
              <Icon name="refresh-cw" :size="16" :class="{ spin: isLoading }" />
            </button>
          </div>
        </div>

        <!-- Row 2: Quick toggles & dropdowns -->
        <div class="fp-controls">
          <button type="button" class="pill-toggle pill-green" :class="{ on: filters.recruitingOnly }" @click="filters.recruitingOnly = !filters.recruitingOnly">
            <Icon name="user-plus" :size="14" /> Набор открыт
            <span v-if="facets.recruitingCount" class="pt-count">{{ facets.recruitingCount }}</span>
          </button>

          <button type="button" class="pill-toggle" :class="{ on: filters.freeSeatsOnly }" @click="filters.freeSeatsOnly = !filters.freeSeatsOnly">
            <Icon name="users" :size="14" /> Есть места
            <span v-if="facets.freeSeatsCount" class="pt-count">{{ facets.freeSeatsCount }}</span>
          </button>

          <button type="button" class="pill-toggle" :class="{ on: filters.upcomingOnly }" @click="filters.upcomingOnly = !filters.upcomingOnly">
            <Icon name="calendar-clock" :size="14" /> Скоро сессия
            <span v-if="facets.upcomingCount" class="pt-count">{{ facets.upcomingCount }}</span>
          </button>

          <select v-if="facets.systems.length" v-model="filters.system" class="input fp-select-sm" aria-label="Игровая система">
            <option value="">Любая система</option>
            <option v-for="s in facets.systems" :key="s.value" :value="s.value">{{ s.value }} ({{ s.count }})</option>
          </select>

          <select v-if="facets.worlds.length" v-model="filters.worldId" class="input fp-select-sm" aria-label="Мир">
            <option value="">Любой мир</option>
            <option v-for="w in facets.worlds" :key="w.id" :value="w.id">{{ w.name }} ({{ w.count }})</option>
          </select>

          <select v-if="tab === 'mine'" v-model="filters.role" class="input fp-select-sm" aria-label="Моя роль">
            <option value="all">Любая роль</option>
            <option value="gm">Я веду</option>
            <option value="player">Я играю</option>
          </select>

          <button v-if="activeFilterCount" type="button" class="btn btn-sm btn-ghost" @click="resetFilters">
            <Icon name="rotate-ccw" :size="13" /> Сбросить ({{ activeFilterCount }})
          </button>
        </div>

        <!-- Row 3: Status & Format pills -->
        <div class="fp-pills-row">
          <div class="pill-group">
            <span class="faint small pg-label">Статус:</span>
            <button
              v-for="s in ALL_STATUSES"
              :key="s"
              type="button"
              class="mini-pill"
              :class="{ on: filters.statuses.includes(s) }"
              @click="toggleStatus(s)"
            >
              {{ STATUS_LABELS[s] }}
            </button>
          </div>
          <div class="pill-group">
            <span class="faint small pg-label">Формат:</span>
            <button
              v-for="f in ALL_FORMATS"
              :key="f"
              type="button"
              class="mini-pill"
              :class="{ on: filters.formats.includes(f) }"
              @click="toggleFormat(f)"
            >
              {{ FORMAT_LABELS[f] }}
            </button>
          </div>
        </div>

        <!-- Row 4: Genres -->
        <div v-if="facets.genres.length" class="fp-genres">
          <span class="faint small pg-label"><Icon name="tag" :size="12" /> Жанры:</span>
          <button
            v-for="g in facets.genres"
            :key="g.value"
            type="button"
            class="mini-pill"
            :class="{ on: hasGenre(g.value) }"
            @click="toggleGenre(g.value)"
          >
            {{ g.value }} <span class="gp-cnt">{{ g.count }}</span>
          </button>
        </div>
      </section>

      <!-- Results count -->
      <div class="results-bar">
        <span class="muted small">
          <template v-if="activeFilterCount">
            Найдено <b>{{ filteredCampaigns.length }}</b> из {{ sourceCampaigns.length }} {{ plural(sourceCampaigns.length, 'игры', 'игр', 'игр') }}
          </template>
          <template v-else>
            {{ filteredCampaigns.length }} {{ plural(filteredCampaigns.length, 'игра', 'игры', 'игр') }}
          </template>
        </span>
        <span v-if="!session.user && tab === 'catalog'" class="faint small">
          <RouterLink :to="{ name: 'login', query: { next: '/campaigns' } }">Войдите</RouterLink>, чтобы подать заявку в игру или вести свои кампейны.
        </span>
      </div>

      <!-- Loading -->
      <div v-if="isLoading && !sourceCampaigns.length" class="card empty">
        <Icon name="refresh-cw" class="spin" :size="24" />
        <span>Загружаем игры…</span>
      </div>

      <!-- Empty -->
      <div v-else-if="!filteredCampaigns.length" class="card empty">
        <Icon :name="activeFilterCount ? 'search' : 'swords'" :size="36" />
        <template v-if="activeFilterCount">
          <p style="margin: 0">По заданным фильтрам игр не найдено.</p>
          <button class="btn btn-sm" @click="resetFilters"><Icon name="rotate-ccw" :size="14" /> Сбросить фильтры</button>
        </template>
        <template v-else-if="tab === 'mine'">
          <p style="margin: 0; max-width: 540px">
            Вы пока не участвуете ни в одной игре. Откройте каталог игр и подайте заявку на участие — или создайте свою игру в одном из ваших миров.
          </p>
          <div class="row gap-sm wrap" style="justify-content: center">
            <button class="btn btn-primary" @click="setTab('catalog')"><Icon name="search" :size="15" /> Искать игры</button>
            <button class="btn" @click="openCreateGame"><Icon name="plus" :size="15" /> Создать игру</button>
          </div>
        </template>
        <template v-else>
          <p style="margin: 0; max-width: 560px">
            В общем каталоге пока нет опубликованных игр. Мастер может включить опцию «Показывать в каталоге» или «Открыт набор игроков» в настройках любой своей игры.
          </p>
          <div class="row gap-sm wrap" style="justify-content: center">
            <button class="btn btn-primary" @click="openCreateGame"><Icon name="plus" :size="15" /> Создать игру</button>
            <button v-if="session.user && mineRows.length" class="btn" @click="setTab('mine')"><Icon name="swords" :size="15" /> Мои игры ({{ mineRows.length }})</button>
          </div>
        </template>
      </div>

      <!-- Cards Grid or List -->
      <div v-else :class="viewMode === 'grid' ? 'camp-grid' : 'camp-list'">
        <article v-for="c in filteredCampaigns" :key="c.id" class="ccard" :class="{ 'is-list': viewMode === 'list' }">
          <!-- Cover -->
          <div class="ccard-cover-wrap" @click="canOpenGame(c) ? router.push(gameTarget(c)) : openPreview(c)">
            <CampaignCover :campaign="c" hires class="ccard-cover" />
            <div class="ccard-tl">
              <span class="cover-pill" :class="{ 'cover-pill-active': c.status === 'active' }">{{ STATUS_LABELS[c.status] }}</span>
              <span v-if="c.format" class="cover-pill">{{ FORMAT_LABELS[c.format] }}</span>
            </div>
            <div class="ccard-tr">
              <span v-if="c.recruiting && c.status !== 'finished'" class="cover-pill cover-pill-recruit">
                <Icon name="user-plus" :size="11" />
                <template v-if="campaignPlayerCounts(c).maxPlayers !== null">
                  {{ campaignPlayerCounts(c).hasFreeSeats ? `${campaignPlayerCounts(c).freeSeats} ${plural(campaignPlayerCounts(c).freeSeats!, 'место', 'места', 'мест')}` : 'Мест нет' }}
                </template>
                <template v-else>Набор открыт</template>
              </span>
              <span v-if="uid && c.memberUids.includes(uid)" class="cover-pill cover-pill-role">
                <Icon :name="c.gmUids.includes(uid) ? 'crown' : 'user'" :size="11" /> {{ c.gmUids.includes(uid) ? 'Веду' : 'Играю' }}
              </span>
            </div>
          </div>

          <!-- Body -->
          <div class="ccard-body">
            <div class="ccard-head">
              <RouterLink v-if="canOpenGame(c)" class="ccard-name" :to="gameTarget(c)">{{ c.name }}</RouterLink>
              <button v-else type="button" class="ccard-name ccard-name-btn" @click="openPreview(c)">{{ c.name }}</button>
              <span v-if="tab === 'mine' && c.isListed" class="badge" title="Игра видна в общем каталоге"><Icon name="globe" :size="11" /> в каталоге</span>
              <button v-if="appCountFor(c.id)" class="badge req-badge" @click="setTab('requests')">
                <Icon name="mail" :size="11" /> {{ appCountFor(c.id) }} {{ plural(appCountFor(c.id), 'заявка', 'заявки', 'заявок') }}
              </button>
            </div>

            <div class="ccard-sub">
              <span v-if="c.worldName" class="sub-chip"><Icon name="globe" :size="12" /> {{ c.worldName }}</span>
              <span v-if="campaignSystemOf(c)" class="sub-chip sub-chip-sys"><Icon name="dices" :size="12" /> {{ campaignSystemOf(c) }}</span>
            </div>

            <p v-if="c.description" class="ccard-desc">{{ c.description }}</p>

            <div v-if="campaignGenresOf(c).length" class="ccard-genres">
              <button
                v-for="g in campaignGenresOf(c).slice(0, 4)"
                :key="g"
                type="button"
                class="mini-tag"
                :class="{ on: hasGenre(g) }"
                @click="toggleGenre(g)"
              >
                {{ g }}
              </button>
              <span v-if="campaignGenresOf(c).length > 4" class="faint small">+{{ campaignGenresOf(c).length - 4 }}</span>
            </div>

            <div class="ccard-meta faint small">
              <RouterLink v-if="ownerLabel(c)" class="owner-link" :to="{ name: 'user', params: { uid: c.ownerId } }" title="Мастер игры">
                <span class="owner-av"><img v-if="ownerPhoto(c)" :src="ownerPhoto(c)!" alt="" referrerpolicy="no-referrer" /><Icon v-else name="crown" :size="10" /></span>
                <span class="ellipsis">{{ ownerLabel(c) }}</span>
              </RouterLink>
              <span :title="campaignPlayerCounts(c).maxPlayers !== null ? 'Игроки (без мастеров)' : 'Всего участников'">
                <Icon name="users" :size="12" />
                <template v-if="campaignPlayerCounts(c).maxPlayers !== null">
                  {{ campaignPlayerCounts(c).players }} / {{ campaignPlayerCounts(c).maxPlayers }}
                </template>
                <template v-else>{{ campaignPlayerCounts(c).total }}</template>
              </span>
              <span v-if="upcomingOf(c)" class="meta-next" :title="formatDate(upcomingOf(c)!)">
                <Icon name="calendar-clock" :size="12" /> {{ untilTime(upcomingOf(c)!) }}
              </span>
              <span v-else-if="c.schedule" class="ellipsis" style="max-width: 170px" :title="c.schedule">
                <Icon name="clock" :size="12" /> {{ c.schedule }}
              </span>
              <span v-else :title="formatDate(c.updatedAt)">
                <Icon name="clock" :size="12" /> {{ relativeTime(c.updatedAt) }}
              </span>
            </div>
          </div>

          <!-- Footer Actions -->
          <div class="ccard-actions">
            <template v-if="canOpenGame(c)">
              <RouterLink class="btn btn-sm btn-primary" :to="gameTarget(c)">
                <Icon name="swords" :size="14" /> Открыть игру
              </RouterLink>
              <RouterLink
                v-if="c.worldId && (c.gmUids.includes(uid) || masterWorldIds.has(c.worldId))"
                class="btn btn-sm btn-ghost"
                :to="{ name: 'wcampaign', params: { wid: c.worldId, cid: c.id, tab: 'settings' } }"
              >
                <Icon name="settings" :size="14" /> Настройки
              </RouterLink>
            </template>

            <template v-else>
              <button type="button" class="btn btn-sm" @click="openPreview(c, false)">
                <Icon name="eye" :size="14" /> Подробнее
              </button>
              <template v-if="c.recruiting && c.status !== 'finished'">
                <button v-if="myAppFor(c.id)?.status === 'pending'" type="button" class="btn btn-sm btn-ghost" @click="setTab('requests')">
                  <Icon name="clock" :size="14" /> Заявка отправлена
                </button>
                <button v-else-if="myAppFor(c.id)?.status === 'rejected'" type="button" class="btn btn-sm btn-ghost" @click="setTab('requests')">
                  <Icon name="x" :size="14" /> Отклонена
                </button>
                <button v-else type="button" class="btn btn-sm btn-primary" @click="openPreview(c, true)">
                  <Icon name="user-plus" :size="14" /> Подать заявку
                </button>
              </template>
            </template>
          </div>
        </article>
      </div>
    </template>

    <!-- ============ Requests tab ============ -->
    <div v-else class="stack" style="max-width: 880px">
      <div class="row gap">
        <h2 class="grow" style="margin: 0">Заявки в мои игры</h2>
        <button class="btn btn-sm btn-ghost" :disabled="reqLoading" @click="loadApplications">
          <Icon name="refresh-cw" :size="14" :class="{ spin: reqLoading }" /> Обновить
        </button>
      </div>
      <div v-if="!incoming.length" class="card empty">
        Новых заявок нет. Когда в игре открыт набор и кто-то подаст заявку из каталога, она появится здесь и в настройках игры.
      </div>
      <section v-for="g in incoming" :key="g.campaign.id" class="card card-pad">
        <div class="row gap" style="margin-bottom: 4px">
          <RouterLink class="grow" :to="gameTarget(g.campaign)">
            <b>{{ g.campaign.name }}</b>
            <span v-if="g.campaign.worldName" class="faint small"> · {{ g.campaign.worldName }}</span>
          </RouterLink>
          <span class="faint small">{{ g.rows.length }} {{ plural(g.rows.length, 'заявка', 'заявки', 'заявок') }}</span>
        </div>
        <CampaignApplicationRow
          v-for="a in g.rows"
          :key="a.uid"
          :campaign="g.campaign"
          :application="a"
          @done="loadApplications"
        />
      </section>

      <h2 style="margin: 16px 0 0">Мои отправленные заявки</h2>
      <div v-if="!sentApps.length" class="card empty">Вы пока не подавали заявок на участие в играх.</div>
      <section v-else class="card card-pad stack-sm">
        <div v-for="a in sentApps" :key="a.cid" class="rel-row">
          <Icon :name="a.status === 'pending' ? 'clock' : 'x'" :size="16" :style="{ color: a.status === 'pending' ? 'var(--accent)' : 'var(--danger)' }" />
          <span class="grow">
            <RouterLink :to="{ name: 'campaign', params: { cid: a.cid } }"><b>{{ a.campaignName || 'Игра' }}</b></RouterLink>
            <span v-if="a.worldName" class="faint small"> ({{ a.worldName }})</span>
            <span class="faint small"> · {{ a.status === 'pending' ? 'ждёт ответа мастера' : 'отклонена' }} · {{ formatDate(a.createdAt) }}</span>
          </span>
          <button class="btn btn-sm btn-ghost" @click="withdrawApp(a)">{{ a.status === 'pending' ? 'Отменить' : 'Удалить' }}</button>
        </div>
      </section>
    </div>

    <!-- ============ Game Preview Modal ============ -->
    <CampaignPreviewModal
      v-if="previewCamp"
      :campaign="previewCamp"
      :owner-profile="profiles[previewCamp.ownerId] ?? null"
      :can-open-game="canOpenGame(previewCamp)"
      :world-accessible="worldAccessible(previewCamp)"
      :my-application="myAppFor(previewCamp.id)"
      :initial-apply="previewApply"
      @close="previewCamp = null; previewApply = false"
      @applied="onApplied"
      @cancelled="onCancelled"
    />

    <!-- ============ Pick world to create a game ============ -->
    <Modal v-if="pickingWorld" title="В каком мире создать игру?" width="500px" @close="pickingWorld = false">
      <div v-if="masterWorlds.length" class="stack-sm">
        <p class="muted small" style="margin: 0 0 6px">Игра живёт внутри сеттинга — выберите мир, которым вы управляете:</p>
        <button v-for="w in masterWorlds" :key="w.id" type="button" class="world-pick-btn" @click="createInWorld(w.id)">
          <Icon name="globe" :size="16" />
          <span class="grow"><b>{{ w.name }}</b></span>
          <Icon name="chevron-right" :size="15" class="faint" />
        </button>
      </div>
      <div v-else class="stack">
        <p class="muted" style="margin: 0">
          Игры создаются внутри миров их мастерами. У вас пока нет мира с правами мастера — сначала создайте свой мир в разделе «Миры».
        </p>
        <div>
          <RouterLink class="btn btn-primary" :to="{ name: 'worlds' }" @click="pickingWorld = false">
            <Icon name="globe" :size="15" /> Перейти в «Миры»
          </RouterLink>
        </div>
      </div>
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
.badge-recruit { background: color-mix(in srgb, var(--success) 16%, transparent); color: var(--success); }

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
.pill-toggle.on { border-color: var(--accent); background: var(--accent-soft); color: var(--text); font-weight: 500; }
.pill-toggle.on > .icon { color: var(--accent); }
.pill-toggle.pill-green.on {
  border-color: color-mix(in srgb, var(--success) 55%, var(--border));
  background: color-mix(in srgb, var(--success) 16%, transparent);
}
.pill-toggle.pill-green.on > .icon { color: var(--success); }
.pt-count { font-size: 11.5px; padding: 1px 6px; border-radius: 999px; background: var(--surface-3); color: var(--text-muted); }

.fp-pills-row { display: flex; align-items: center; gap: 10px 20px; flex-wrap: wrap; padding-top: 8px; border-top: 1px solid var(--border); }
.pill-group { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.pg-label { display: inline-flex; align-items: center; gap: 4px; margin-right: 2px; }
.mini-pill {
  display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px; border-radius: 999px;
  border: 1px solid var(--border); background: var(--surface-2); color: var(--text-muted);
  font-size: 12.5px; cursor: pointer; transition: border-color .12s, background .12s, color .12s;
}
.mini-pill:hover { border-color: var(--accent); color: var(--text); }
.mini-pill.on { border-color: var(--accent); background: var(--accent-soft); color: var(--text); font-weight: 500; }
.gp-cnt { font-size: 11px; color: var(--text-faint); }
.fp-genres { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding-top: 8px; border-top: 1px solid var(--border); }

.results-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin: 4px 2px 12px; }

/* Grid & List */
.camp-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px; }
.camp-list { display: flex; flex-direction: column; gap: 10px; }

.ccard {
  display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--border);
  border-radius: 14px; overflow: hidden; transition: border-color .15s, box-shadow .15s, transform .15s;
}
.ccard:hover { border-color: var(--accent); box-shadow: var(--shadow); transform: translateY(-1px); }

.ccard-cover-wrap { position: relative; height: 158px; cursor: pointer; overflow: hidden; }
.ccard-cover { width: 100%; height: 100%; }
.ccard-cover :deep(img) { transition: transform .25s ease; }
.ccard:hover .ccard-cover :deep(img) { transform: scale(1.03); }
.ccard-tl, .ccard-tr { position: absolute; top: 9px; display: flex; gap: 5px; flex-wrap: wrap; z-index: 2; }
.ccard-tl { left: 9px; max-width: 58%; }
.ccard-tr { right: 9px; justify-content: flex-end; max-width: 56%; }

.cover-pill {
  display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 999px;
  background: rgb(14 14 18 / 74%); backdrop-filter: blur(4px); color: #fff;
  font-size: 11.5px; font-weight: 500; line-height: 1.2;
}
.cover-pill-active { background: color-mix(in srgb, var(--accent) 85%, #000); }
.cover-pill-recruit { background: color-mix(in srgb, var(--success) 86%, #000); }
.cover-pill-role { background: color-mix(in srgb, var(--info, var(--accent)) 82%, #000); }

.ccard-body { padding: 13px 15px 8px; flex: 1; display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.ccard-head { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.ccard-name { font: 700 21px/1.18 var(--font-head); color: var(--text); text-decoration: none !important; overflow-wrap: anywhere; text-align: left; }
.ccard-name-btn { border: 0; background: none; padding: 0; cursor: pointer; }
.ccard-name:hover { color: var(--accent); }

.ccard-sub { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.sub-chip {
  display: inline-flex; align-items: center; gap: 4px; font-size: 12.5px; color: var(--text-muted);
  padding: 2px 8px; border-radius: 6px; background: var(--surface-2); border: 1px solid var(--border);
}
.sub-chip-sys { color: var(--text); border-color: color-mix(in srgb, var(--accent) 35%, var(--border)); background: var(--accent-soft); }

.ccard-desc {
  margin: 0; color: var(--text-muted); font-size: 13.5px; line-height: 1.48;
  display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; white-space: pre-wrap;
}
.ccard-genres { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin-top: 2px; }
.mini-tag {
  padding: 2px 8px; border-radius: 999px; border: 1px solid var(--border);
  background: var(--surface-2); color: var(--text-muted); font-size: 11.5px; cursor: pointer;
}
.mini-tag:hover, .mini-tag.on { border-color: var(--accent); background: var(--accent-soft); color: var(--text); }

.ccard-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; margin-top: auto; padding-top: 4px; }
.ccard-meta > span { display: inline-flex; align-items: center; gap: 4px; }
.meta-next { color: var(--accent); font-weight: 500; }
.owner-link { display: inline-flex; align-items: center; gap: 5px; color: var(--text-muted); text-decoration: none; max-width: 165px; }
.owner-link:hover { color: var(--accent); }
.owner-av {
  width: 18px; height: 18px; border-radius: 50%; overflow: hidden; flex-shrink: 0;
  background: var(--surface-3); display: inline-flex; align-items: center; justify-content: center;
}
.owner-av img { width: 100%; height: 100%; object-fit: cover; }

.ccard-actions {
  display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
  padding: 9px 14px 12px; border-top: 1px solid var(--border); background: color-mix(in srgb, var(--surface-2) 50%, var(--surface));
}
.req-badge { border: 0; cursor: pointer; background: var(--danger); color: #fff; }

/* List layout */
.ccard.is-list { flex-direction: row; align-items: stretch; }
.ccard.is-list:hover { transform: none; }
.ccard.is-list .ccard-cover-wrap { width: 205px; height: auto; min-height: 124px; flex-shrink: 0; }
.ccard.is-list .ccard-desc { -webkit-line-clamp: 2; }
.ccard.is-list .ccard-actions {
  flex-direction: column; justify-content: center; align-items: stretch; flex-shrink: 0;
  min-width: 160px; border-top: 0; border-left: 1px solid var(--border); padding: 12px;
}

.world-pick-btn {
  display: flex; align-items: center; gap: 10px; width: 100%; text-align: left;
  padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border);
  background: var(--surface-2); color: var(--text); cursor: pointer;
}
.world-pick-btn:hover { border-color: var(--accent); background: var(--accent-soft); }

@media (max-width: 820px) {
  .ccard.is-list { flex-direction: column; }
  .ccard.is-list .ccard-cover-wrap { width: 100%; height: 136px; }
  .ccard.is-list .ccard-actions { flex-direction: row; border-left: 0; border-top: 1px solid var(--border); min-width: 0; }
}
@media (max-width: 720px) {
  .hub-page { padding: 16px 14px 52px; }
  .camp-grid { grid-template-columns: 1fr; }
  .fp-select, .fp-select-sm { flex: 1; min-width: 140px; }
}
</style>
