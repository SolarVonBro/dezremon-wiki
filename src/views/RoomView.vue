<script setup lang="ts">
// A music room: the main track (video + playlists), extra layers playing on top of it, listeners,
// per-user IP country availability checks (with admin visibility) and chat.
// Everybody hears the same thing at the same moment (see the sync model in src/data/rooms.ts).
import { downloadBlob, errorText, plural, slugify } from '@/data/util'
import { buildRoomExport } from '@/data/roomImport'
import type { RoomImportResult } from '@/data/roomTransfer'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { arrayRemove, arrayUnion } from 'firebase/firestore'
import { useSession } from '@/stores/session'
import { isServiceAdmin, readServiceConfig } from '@/data/admin'
import {
  PRESENCE_TTL, Presence, addToPlaylist, addTrack, advanceAfterEnd, ensureDefaultPlaylist, enterRoom, itemsOf, migrateQueueToPlaylist, playFromPlaylist, roomUrl,
  setPlayback, setTrackProps, skip, updateRoom,
  watchListeners, watchPlaylists, watchRoom, watchTracks,
} from '@/data/rooms'
import RoomPlayer from '@/components/rooms/RoomPlayer.vue'
import RoomPlaylists from '@/components/rooms/RoomPlaylists.vue'
import RoomLayer, { type AffectedListener } from '@/components/rooms/RoomLayer.vue'
import RoomChat from '@/components/rooms/RoomChat.vue'
import RoomSettings from '@/components/rooms/RoomSettings.vue'
import RoomImportModal from '@/components/rooms/RoomImportModal.vue'
import AddMedia from '@/components/rooms/AddMedia.vue'
import { fetchVideoAvailability, formatTime, watchUrl } from '@/components/rooms/youtube'
import { expectedTime, itemEnd, itemStart, trackLoopsLocally } from '@/components/rooms/timing'
import {
  checkVideoAvailability, countryName, detectCountry, isCountryBlocked, unavailHeadline, unavailHint, unavailShort,
  type UnavailInfo, type VideoAvailabilityMeta,
} from '@/components/rooms/availability'
import Icon from '@/components/common/Icon.vue'
import Dropdown from '@/components/common/Dropdown.vue'
import { toast } from '@/components/common/toast'
import type { LoopMode, QueueItem, Room, RoomListener, RoomPlaylist, RoomTrack } from '@/model/types'

const route = useRoute()
const router = useRouter()
const session = useSession()
const rid = route.params.rid as string

const room = ref<Room | null | undefined>(undefined)
const tracks = ref<RoomTrack[]>([])
const playlists = ref<RoomPlaylist[]>([])
const playlistsLoaded = ref(false)
const listeners = ref<RoomListener[]>([])
const offset = ref(0)
const apiKey = ref('')
let stops: Array<() => void> = []
let presence: Presence | null = null
let entered = false

// ---------- per-user IP country & video availability ----------
const myCountry = ref<string | null>(null)
const myFailedVideos = ref<Record<string, number>>({})
const myOkVideos = ref<string[]>([])
const myYtBlocked = ref(false)
const videoMeta = ref<Record<string, VideoAvailabilityMeta>>({})
const fetchedMetaIds = new Set<string>()
let metaFetchInFlight = false

function syncPresenceMeta() {
  void presence?.updateMeta({
    country: myCountry.value,
    failedVideos: myFailedVideos.value,
    okVideos: myOkVideos.value,
    ytBlocked: myYtBlocked.value,
  })
}

async function refreshCountry() {
  const cc = await detectCountry()
  if (cc !== myCountry.value) {
    myCountry.value = cc
    syncPresenceMeta()
  } else if (presence) {
    syncPresenceMeta()
  }
}

watch(() => [session.ready, session.user?.uid] as const, ([ready, u]) => {
  stops.forEach((s) => s()); stops = []
  presence?.stop(); presence = null
  if (ready && !u) { void router.replace({ name: 'login', query: { next: route.fullPath } }); return }
  if (!u || !session.user) return
  const user = session.me!
  void refreshCountry()
  stops.push(watchRoom(rid, (r) => {
    room.value = r
    if (r && !entered && (!r.memberUids.includes(user.uid) || r.lastActiveAt < Date.now() - 30 * 60000)) { entered = true; void enterRoom(rid, user.uid).catch(() => {}) }
    if (r && !presence) {
      presence = new Presence(rid, user, (o) => { offset.value = o })
      void presence.start().then(() => syncPresenceMeta())
    }
  }, () => { room.value = null }))
  stops.push(watchTracks(rid, (r) => { tracks.value = r }))
  stops.push(watchListeners(rid, (r) => { listeners.value = r }))
  stops.push(watchPlaylists(rid, (r) => { playlists.value = r; playlistsLoaded.value = true }))
  void readServiceConfig().then((c) => { apiKey.value = c.youtubeApiKey })
}, { immediate: true })
function leave() { stops.forEach((s) => s()); stops = []; presence?.stop(); presence = null }
onBeforeUnmount(leave)
onMounted(() => {
  window.addEventListener('pagehide', leave)
  window.addEventListener('online', onOnline)
  window.addEventListener('pointerdown', onUserGesture, { capture: true })
  window.addEventListener('keydown', onUserGesture, { capture: true })
})
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', leave)
  window.removeEventListener('online', onOnline)
  window.removeEventListener('pointerdown', onUserGesture, { capture: true })
  window.removeEventListener('keydown', onUserGesture, { capture: true })
  if (endTimer) clearTimeout(endTimer)
  if (volTimer) clearTimeout(volTimer)
})
watch(() => room.value?.name, (n) => { if (n) document.title = `${n} — комната` }, { immediate: true })

const uid = computed(() => session.user?.uid ?? '')
const admin = computed(() => isServiceAdmin(uid.value))
const isOwner = computed(() => !!room.value && (room.value.ownerId === uid.value || admin.value))
const isHost = computed(() => !!room.value && (isOwner.value || room.value.hostUids.includes(uid.value)))
const canControl = computed(() => isHost.value || room.value?.controlMode === 'everyone')
const main = computed(() => tracks.value.find((t) => t.kind === 'main') ?? null)
const layers = computed(() => tracks.value.filter((t) => t.kind !== 'main'))
/** what a track goes through: its queue, or the saved playlist it plays */
const itemsOfTrack = (t: RoomTrack) => itemsOf(t, playlists.value)
const playlistName = (pid: string | null | undefined) => (pid ? playlists.value.find((p) => p.id === pid)?.name ?? '' : '')

// ---------- the playlist open in the side panel (always one; remembered in this browser) ----------
const OPEN_KEY = `dw.room.${rid}.playlist`
const openPlaylistId = ref<string | null>((() => { try { return localStorage.getItem(OPEN_KEY) } catch { return null } })())
const openPlaylist = computed(() => playlists.value.find((p) => p.id === openPlaylistId.value)
  ?? playlists.value.find((p) => p.id === main.value?.playlistId) ?? playlists.value[0] ?? null)
function selectPlaylist(pid: string) {
  openPlaylistId.value = pid
  try { localStorage.setItem(OPEN_KEY, pid) } catch { /* private mode */ }
}
// older rooms have no playlists yet: whoever controls the music creates the default one
watch(() => [playlistsLoaded.value, playlists.value.length, canControl.value] as const, ([loaded, n, can]) => {
  if (loaded && !n && can && session.user) void ensureDefaultPlaylist(rid, session.me!).catch(() => {})
}, { immediate: true })
// rooms made while the music had its own queue: it moves into «Основной» (once, by whoever controls the music)
let migrated = false
watch(() => [main.value?.queue.length ?? 0, canControl.value] as const, ([n, can]) => {
  if (n && can && !migrated && main.value && session.user) { migrated = true; void migrateQueueToPlaylist(rid, main.value.id, session.me!).catch(() => { migrated = false }) }
}, { immediate: true })

// ---------- presence ----------
const tick = ref(Date.now())
const ticker = setInterval(() => { tick.value = Date.now() }, 500)
onBeforeUnmount(() => clearInterval(ticker))
const present = computed(() => listeners.value.filter((l) => l.uid === uid.value || tick.value + offset.value - l.at < PRESENCE_TTL))
async function toggleHost(l: RoomListener) {
  if (!room.value) return
  const on = room.value.hostUids.includes(l.uid)
  try { await updateRoom(rid, { hostUids: (on ? arrayRemove(l.uid) : arrayUnion(l.uid)) as unknown as string[] }) } catch (e: any) { toast.error(errorText(e)) }
}

// ---------- players & seamless autoplay unmute on first gesture ----------
const mainPlayer = ref<InstanceType<typeof RoomPlayer> | null>(null)
const layerRefs = ref<Array<InstanceType<typeof RoomLayer>>>([])
const autoMutedMap = ref<Record<string, boolean>>({})
const anyAutoMuted = computed(() => Object.values(autoMutedMap.value).some(Boolean))
function setTrackAutoMuted(tid: string, m: boolean) {
  if (!!autoMutedMap.value[tid] === m) return
  autoMutedMap.value = { ...autoMutedMap.value, [tid]: m }
}
function kickAll() {
  mainPlayer.value?.kick()
  layerRefs.value.forEach((l) => l?.kick())
}
function onUserGesture() {
  if (anyAutoMuted.value) kickAll()
}
function onOnline() { void refreshCountry() }

// ---------- personal volumes (this browser only) ----------
type Personal = { tracks: Record<string, { vol: number; muted: boolean }> }
const PKEY = `dw.room.${rid}`
const DEFAULT_PERSONAL: Personal = { tracks: {} }
function readPersonal(): Personal { try { return { ...DEFAULT_PERSONAL, ...JSON.parse(localStorage.getItem(PKEY) ?? '{}') } } catch { return { ...DEFAULT_PERSONAL } } }
const personal = ref<Personal>(readPersonal())
watch(personal, (p) => { try { localStorage.setItem(PKEY, JSON.stringify(p)) } catch { /* private mode */ } }, { deep: true })
const mine = (tid: string) => personal.value.tracks[tid] ?? { vol: 100, muted: false }
function setMine(tid: string, p: { vol: number; muted: boolean }) { personal.value.tracks = { ...personal.value.tracks, [tid]: p } }

// ---------- main track controls ----------
const durations = ref<Record<string, number>>({})
const mainItems = computed(() => (main.value ? itemsOfTrack(main.value) : []))
const mainItem = computed(() => mainItems.value.find((x) => x.id === main.value!.current) ?? null)
const mainDuration = computed(() => (mainItem.value ? mainItem.value.duration || durations.value[mainItem.value.videoId] || 0 : 0))
const mainStart = computed(() => itemStart(mainItem.value))
const mainEnd = computed(() => itemEnd(mainItem.value, mainDuration.value))

function currentMainPosition(): number {
  const t = main.value
  if (!t) return 0
  const loops = trackLoopsLocally(t, mainItems.value.length)
  const v = expectedTime(t, mainItem.value, mainDuration.value, Date.now() + offset.value, loops)
  return mainEnd.value ? Math.min(v, mainEnd.value) : v
}
function currentMainRel(): number {
  return Math.max(0, currentMainPosition() - mainStart.value)
}

/** video time everybody hears right now (inside the item's interval) */
const position = computed(() => {
  void tick.value
  return currentMainPosition()
})
const seekingVal = ref<number | null>(null)
const displayPosition = computed(() => (seekingVal.value !== null ? seekingVal.value : (mainEnd.value ? position.value : mainStart.value)))

const run = (p: Promise<unknown>) => p.catch((e) => toast.error('Не получилось: ' + errorText(e)))
function togglePlay() {
  const t = main.value
  if (!t) return
  let rel = currentMainRel()
  // If starting playback while stopped at the very end of the track, restart from the beginning.
  if (!t.playing && mainEnd.value > mainStart.value && rel >= mainEnd.value - mainStart.value - 1) rel = 0
  void run(setPlayback(rid, t.id, uid.value, !t.playing, rel))
}
function seek(v: number) {
  seekingVal.value = null
  if (main.value) void run(setPlayback(rid, main.value.id, uid.value, main.value.playing, Math.max(0, v - mainStart.value)))
}
function skipBy(dir: 1 | -1) {
  const t = main.value
  if (!t) return
  if (dir === -1 && currentMainPosition() - mainStart.value > 5) { seek(mainStart.value); return }
  void run(skip(rid, t.id, uid.value, t, mainItems.value, dir))
}

// ---------- one add field for the open playlist and the queue ----------
/**
 * The add field above the player: new music goes into the playlist open in the side panel. If nothing is playing
 * (or "play now" was pressed) the music starts going through that playlist from the new song.
 */
async function addMusic(items: QueueItem[], playNow: boolean) {
  const m = main.value
  const pl = openPlaylist.value
  if (!m || !pl || !items.length) { toast.info('Плейлист ещё создаётся — попробуйте через секунду'); return }
  const willPlay = playNow || !mainItem.value
  // If the playlist had 1 locally-looping item and we're appending more, re-anchor the track so elapsed time doesn't jump past the end.
  const needReanchor = !willPlay && m.playlistId === pl.id && m.playing && pl.items.length === 1 && m.current && trackLoopsLocally(m, 1)
  await addToPlaylist(
    rid, pl.id, uid.value, items,
    needReanchor ? [m.id] : [],
    needReanchor ? { tid: m.id, itemId: m.current!, videoTimeNow: currentMainPosition(), force: true } : undefined,
  )
  if (willPlay) await playFromPlaylist(rid, m.id, uid.value, pl.id, items[0].id)
}
const addLabel = computed(() => (openPlaylist.value ? `в «${openPlaylist.value.name}»` : 'в плейлист'))

const LOOPS: LoopMode[] = ['all', 'one', 'off']
const LOOP_LABEL: Record<LoopMode, string> = { all: 'Повтор плейлиста', one: 'Повтор трека', off: 'Без повтора' }
function cycleLoop() {
  const t = main.value
  if (!t) return
  const nextLoop = LOOPS[(LOOPS.indexOf(t.loop) + 1) % LOOPS.length]
  const wasLooping = trackLoopsLocally(t, mainItems.value.length)
  const reanchor = wasLooping && t.playing ? currentMainRel() : undefined
  void run(setTrackProps(rid, t.id, uid.value, { loop: nextLoop }, reanchor))
}
function toggleAutoNext() {
  const t = main.value
  if (!t) return
  const nextAuto = t.autoNext === false
  const wasLooping = trackLoopsLocally(t, mainItems.value.length)
  const reanchor = wasLooping && t.playing ? currentMainRel() : undefined
  void run(setTrackProps(rid, t.id, uid.value, { autoNext: nextAuto }, reanchor))
}
let volTimer: ReturnType<typeof setTimeout> | null = null
function roomVolume(v: number) {
  if (volTimer) clearTimeout(volTimer)
  volTimer = setTimeout(() => { if (main.value) void run(setTrackProps(rid, main.value.id, uid.value, { volume: v })) }, 350)
}

let endTimer: ReturnType<typeof setTimeout> | null = null
function onEnded(t: RoomTrack, itemId: string, rev: number) {
  // Controllers advance immediately; non-controlling listeners wait briefly as fallback to avoid Firestore contention.
  const delay = canControl.value ? Math.floor(Math.random() * 120) : 900 + Math.floor(Math.random() * 500)
  if (endTimer) clearTimeout(endTimer)
  endTimer = setTimeout(() => {
    endTimer = null
    const cur = tracks.value.find((x) => x.id === t.id)
    if (!cur || cur.current !== itemId || cur.rev !== rev || !cur.playing) return
    void advanceAfterEnd(rid, t.id, uid.value, itemId, rev).catch((e) => console.warn('advanceAfterEnd:', e))
  }, delay)
}

// ---------- runtime availability reporting from players (never auto-skips for the whole room!) ----------
function onVideoFailed(videoId: string, code: number) {
  if (!videoId) return
  const prevCode = myFailedVideos.value[videoId]
  const hadOk = myOkVideos.value.includes(videoId)
  if (prevCode === code && !hadOk) return
  myFailedVideos.value = { ...myFailedVideos.value, [videoId]: code }
  if (hadOk) myOkVideos.value = myOkVideos.value.filter((v) => v !== videoId)
  syncPresenceMeta()
}
function onVideoPlayed(videoId: string) {
  if (!videoId) return
  let changed = false
  if (videoId in myFailedVideos.value) {
    const next = { ...myFailedVideos.value }
    delete next[videoId]
    myFailedVideos.value = next
    changed = true
  }
  if (isCountryBlocked(videoMeta.value[videoId], myCountry.value) && !myOkVideos.value.includes(videoId)) {
    myOkVideos.value = [...myOkVideos.value.slice(-49), videoId]
    changed = true
  }
  if (changed) syncPresenceMeta()
}
function onYtBlocked(blocked: boolean) {
  if (myYtBlocked.value === blocked) return
  myYtBlocked.value = blocked
  syncPresenceMeta()
}
function onDuration(videoId: string, seconds: number) {
  if (seconds > 0 && durations.value[videoId] !== seconds) {
    durations.value = { ...durations.value, [videoId]: seconds }
  }
}

function retryVideo(videoId: string | undefined) {
  if (videoId && videoId in myFailedVideos.value) {
    const next = { ...myFailedVideos.value }
    delete next[videoId]
    myFailedVideos.value = next
    syncPresenceMeta()
  }
  void refreshCountry()
}
function retryMain() {
  retryVideo(mainItem.value?.videoId)
  mainPlayer.value?.retry()
}
function currentVideoOf(t: RoomTrack): string {
  return itemsOfTrack(t).find((x) => x.id === t.current)?.videoId ?? ''
}

// ---------- batch YouTube Data API availability check for all videos in the room ----------
interface RoomVideoEntry {
  videoId: string
  title: string
  where: string
  playingNow: boolean
}

const allRoomVideos = computed<RoomVideoEntry[]>(() => {
  const byId = new Map<string, { title: string; places: Set<string>; playingNow: boolean }>()
  const add = (it: QueueItem, place: string, playingNow: boolean) => {
    if (!it.videoId) return
    const cur = byId.get(it.videoId)
    if (cur) {
      if (!cur.title && it.title) cur.title = it.title
      cur.places.add(place)
      if (playingNow) cur.playingNow = true
    } else {
      byId.set(it.videoId, { title: it.title || it.videoId, places: new Set([place]), playingNow })
    }
  }
  if (mainItem.value) add(mainItem.value, 'сейчас играет', true)
  for (const l of layers.value) {
    const lItems = itemsOfTrack(l)
    const cur = lItems.find((x) => x.id === l.current)
    if (cur) add(cur, `дорожка «${l.name}»`, true)
    for (const it of l.queue) add(it, `дорожка «${l.name}»`, cur?.id === it.id)
  }
  for (const p of playlists.value) {
    for (const it of p.items) {
      const isNow = tracks.value.some((t) => t.playlistId === p.id && t.current === it.id)
      add(it, `плейлист «${p.name}»`, isNow)
    }
  }
  return [...byId.entries()].map(([videoId, v]) => ({
    videoId,
    title: v.title,
    where: [...v.places].slice(0, 2).join(', '),
    playingNow: v.playingNow,
  }))
})

async function fetchMissingVideoMeta() {
  const key = apiKey.value
  if (!key || metaFetchInFlight) return
  const missing = allRoomVideos.value.map((x) => x.videoId).filter((id) => !fetchedMetaIds.has(id))
  if (!missing.length) return
  metaFetchInFlight = true
  missing.forEach((id) => fetchedMetaIds.add(id))
  try {
    const res = await fetchVideoAvailability(missing, key)
    const nextMeta = { ...videoMeta.value }
    const nextDur = { ...durations.value }
    let durChanged = false
    for (const [id, m] of res) {
      nextMeta[id] = m
      if (m.duration > 0 && !nextDur[id]) { nextDur[id] = m.duration; durChanged = true }
    }
    videoMeta.value = nextMeta
    if (durChanged) durations.value = nextDur
  } catch (e) {
    // Release ids so a later retry can succeed (e.g. temporary network glitch)
    missing.forEach((id) => fetchedMetaIds.delete(id))
    console.warn('fetchVideoAvailability:', e)
  } finally {
    metaFetchInFlight = false
  }
  // If more videos appeared while fetching, run another pass
  if (apiKey.value && allRoomVideos.value.some((x) => !fetchedMetaIds.has(x.videoId))) {
    void fetchMissingVideoMeta()
  }
}

watch(() => [apiKey.value, allRoomVideos.value.map((x) => x.videoId).join(',')] as const, ([key]) => {
  if (key) void fetchMissingVideoMeta()
}, { immediate: true })

// ---------- availability selectors for self & admin/host ----------
function listenerView(l: RoomListener): RoomListener {
  if (l.uid !== uid.value) return l
  return {
    ...l,
    country: myCountry.value ?? l.country ?? null,
    failedVideos: myFailedVideos.value,
    okVideos: myOkVideos.value,
    ytBlocked: myYtBlocked.value,
  }
}
const selfListener = computed<Pick<RoomListener, 'country' | 'failedVideos' | 'okVideos' | 'ytBlocked'>>(() => ({
  country: myCountry.value,
  failedVideos: myFailedVideos.value,
  okVideos: myOkVideos.value,
  ytBlocked: myYtBlocked.value,
}))

function myUnavailOf(videoId: string): UnavailInfo | null {
  return checkVideoAvailability(videoId, videoMeta.value[videoId], selfListener.value)
}

function adminUnavailOf(videoId: string): AffectedListener[] {
  if (!isHost.value || !videoId) return []
  const out: AffectedListener[] = []
  for (const raw of present.value) {
    const l = listenerView(raw)
    const info = checkVideoAvailability(videoId, videoMeta.value[videoId], l)
    if (info) out.push({ uid: l.uid, name: l.displayName, country: l.country, info })
  }
  return out
}

const myMainUnavail = computed(() => (mainItem.value ? myUnavailOf(mainItem.value.videoId) : null))
const mainAdminUnavail = computed(() => (mainItem.value ? adminUnavailOf(mainItem.value.videoId) : []))

interface UserUnavailReport {
  uid: string
  name: string
  country: string | null
  ytBlocked: boolean
  items: Array<{ videoId: string; title: string; where: string; playingNow: boolean; info: UnavailInfo }>
}

const adminReportByUser = computed<UserUnavailReport[]>(() => {
  if (!isHost.value) return []
  const out: UserUnavailReport[] = []
  const vids = allRoomVideos.value
  for (const raw of present.value) {
    const l = listenerView(raw)
    const items: UserUnavailReport['items'] = []
    if (!l.ytBlocked) {
      for (const v of vids) {
        const info = checkVideoAvailability(v.videoId, videoMeta.value[v.videoId], l)
        if (info) items.push({ ...v, info })
      }
      items.sort((a, b) => Number(b.playingNow) - Number(a.playingNow))
    }
    if (l.ytBlocked || items.length) {
      out.push({ uid: l.uid, name: l.displayName, country: l.country ?? null, ytBlocked: !!l.ytBlocked, items })
    }
  }
  return out
})
const adminReportMap = computed(() => new Map(adminReportByUser.value.map((r) => [r.uid, r])))
const expandedReports = ref<Record<string, boolean>>({})
function toggleUserReport(u: string) {
  expandedReports.value = { ...expandedReports.value, [u]: !expandedReports.value[u] }
}
const reportPanelOpen = ref(true)

async function newLayer() {
  const n = layers.value.length + 1
  try { await addTrack(rid, uid.value, `Дорожка ${n}`, n) } catch (e: any) { toast.error('Не получилось: ' + errorText(e)) }
}
function copyLink() { void navigator.clipboard.writeText(roomUrl(rid)).then(() => toast.success('Ссылка на комнату скопирована')) }
const settingsOpen = ref(false)
const importOpen = ref(false)
function exportRoom() {
  if (!room.value) return
  const data = buildRoomExport(room.value.name, playlists.value, tracks.value)
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  downloadBlob(blob, `${slugify(room.value.name)}-room.json`)
  toast.success('Комната экспортирована в JSON')
}
function onImported(res: RoomImportResult) {
  importOpen.value = false
  if (res.firstPlaylistId) selectPlaylist(res.firstPlaylistId)
}
</script>

<template>
  <div class="room-page">
    <div v-if="room === undefined" class="empty"><Icon name="refresh-cw" class="spin" :size="26" /></div>
    <div v-else-if="room === null" class="card empty" style="max-width: 560px; margin: 40px auto">
      <Icon name="lock" :size="34" />
      <h2>Комната недоступна</h2>
      <p class="muted">Её удалили, или она только для участников игры, в которой вас нет.</p>
      <RouterLink class="btn" :to="{ name: 'rooms' }">Мои комнаты</RouterLink>
    </div>
    <template v-else>
      <header class="room-head">
        <div class="grow" style="min-width: 0">
          <h1 class="ellipsis"><Icon name="headphones" :size="26" /> {{ room.name }}</h1>
          <div class="row gap-sm wrap small muted">
            <RouterLink v-if="room.campaignId" :to="{ name: 'campaign', params: { cid: room.campaignId } }"><Icon name="swords" :size="13" /> {{ room.campaignName || 'игра' }}</RouterLink>
            <span>{{ room.access === 'campaign' ? 'только участники игры' : 'вход по ссылке' }}</span>
            <span>· {{ room.controlMode === 'everyone' ? 'управляют все' : 'управляют ведущие' }}</span>
            <span v-if="!canControl" class="badge">вы слушатель</span>
          </div>
        </div>
        <button v-if="canControl" class="btn btn-sm" :disabled="!playlistsLoaded" title="Импорт плейлистов из Watch2Gether или файла" @click="importOpen = true"><Icon name="upload" :size="14" /><span class="hide-sm"> Импорт W2G</span></button>
        <button class="btn btn-sm" @click="copyLink"><Icon name="link" :size="14" /><span class="hide-sm"> Пригласить</span></button>
        <button v-if="isHost" class="btn btn-sm btn-ghost" title="Настройки комнаты" @click="settingsOpen = true"><Icon name="settings" :size="15" /></button>
      </header>

      <div class="room-grid">
        <div class="room-main">
          <!-- one field for new music: it goes into the playlist open in the side panel -->
          <section v-if="canControl && main" class="card add-card s-add">
            <AddMedia :rid="rid" :target="addMusic" allow-play-now :target-label="addLabel" :api-key="apiKey"
              :placeholder="apiKey ? 'Ссылка YouTube или поиск…' : 'Ссылка на видео или плейлист YouTube…'" />
            <div class="faint small"><Icon name="list-video" :size="13" /> Добавится в плейлист <b>«{{ openPlaylist?.name ?? '…' }}»</b> — другой выбирается в панели плейлистов.</div>
          </section>

          <!-- main track -->
          <section v-if="main" class="card main-card s-player">
            <div class="player-wrap">
              <RoomPlayer ref="mainPlayer" :track="main" :items="mainItems" :offset="offset"
                :volume="(main.volume * mine(main.id).vol) / 100" :muted="mine(main.id).muted"
                :can-control="canControl" :external-durations="durations" @toggle="togglePlay"
                @ended="(id, rev) => onEnded(main!, id, rev)"
                @failed="(_id, videoId, _rev, code) => onVideoFailed(videoId, code)"
                @played="onVideoPlayed" @duration="onDuration" @yt-blocked="onYtBlocked"
                @auto-muted="(m) => setTrackAutoMuted(main!.id, m)">
                <template #empty>{{ main.playlistId ? 'Плейлист закончился или пуст.' : 'Ничего не играет — добавьте видео выше или выберите трек в плейлисте.' }}</template>
              </RoomPlayer>
            </div>

            <!-- unavailable banner under the video for affected users -->
            <div v-if="mainItem && myMainUnavail" class="unavail-banner">
              <Icon name="triangle-alert" :size="18" class="unavail-ico" />
              <div class="grow" style="min-width: 0">
                <div class="unavail-title">{{ unavailHeadline(myMainUnavail) }}</div>
                <div class="faint small">{{ unavailHint(myMainUnavail) }}</div>
              </div>
              <div class="row gap-sm wrap">
                <button type="button" class="btn btn-sm" @click="retryMain"><Icon name="refresh-cw" :size="13" /> Повторить</button>
                <a class="btn btn-sm" :href="watchUrl(mainItem.videoId)" target="_blank" rel="noopener"><Icon name="external-link" :size="13" /> YouTube</a>
              </div>
            </div>

            <!-- admin/host notice under the video showing which listeners cannot play the current video -->
            <div v-if="isHost && mainItem && mainAdminUnavail.length" class="unavail-admin-banner">
              <Icon name="globe" :size="16" class="unavail-admin-ico" />
              <div class="grow" style="min-width: 0">
                <div class="small"><b>Недоступно у слушателей ({{ mainAdminUnavail.length }}):</b></div>
                <div class="unavail-chips">
                  <span v-for="u in mainAdminUnavail" :key="u.uid" class="unavail-chip"
                    :title="u.country ? `${countryName(u.country)} (${u.country}) — ${unavailShort(u.info)}` : unavailShort(u.info)">
                    <b>{{ u.name }}</b><template v-if="u.country"> ({{ u.country }})</template> · {{ unavailShort(u.info) }}
                  </span>
                </div>
              </div>
              <button v-if="canControl && mainItems.length > 1" type="button" class="btn btn-sm" title="Переключить на следующий трек" @click="skipBy(1)">
                <Icon name="skip-forward" :size="13" /> Пропустить
              </button>
            </div>

            <div class="now">
              <div class="grow" style="min-width: 0">
                <a v-if="mainItem" class="now-title" :href="watchUrl(mainItem.videoId)" target="_blank" rel="noopener">{{ mainItem.title || mainItem.videoId }}</a>
                <div v-else class="now-title faint">Ничего не играет</div>
                <div v-if="mainItem" class="faint small">из плейлиста «{{ playlistName(main.playlistId) || '…' }}» · добавил(а) {{ mainItem.addedByName }}<template v-if="(mainItem.rate ?? 1) !== 1"> · скорость ×{{ mainItem.rate }}</template></div>
              </div>
            </div>
            <div class="seek">
              <span class="small faint">{{ formatTime(displayPosition) }}</span>
              <input type="range" :min="mainStart" :max="Math.max(mainStart + 1, mainEnd)" step="1" :value="displayPosition"
                :disabled="!canControl || !mainEnd"
                @input="seekingVal = +($event.target as HTMLInputElement).value"
                @change="seek(+($event.target as HTMLInputElement).value)" />
              <span class="small faint">{{ mainEnd ? formatTime(mainEnd) : '--:--' }}</span>
            </div>
            <div class="controls">
              <button class="icon-btn" :disabled="!canControl || !mainItems.length" title="Назад" @click="skipBy(-1)"><Icon name="skip-back" :size="18" /></button>
              <button class="play-btn" :disabled="!canControl || !mainItem" :title="main.playing ? 'Пауза для всех' : 'Играть для всех'" @click="togglePlay"><Icon :name="main.playing ? 'pause' : 'play'" :size="22" /></button>
              <button class="icon-btn" :disabled="!canControl || !mainItems.length" title="Дальше" @click="skipBy(1)"><Icon name="skip-forward" :size="18" /></button>
              <button class="icon-btn" :class="{ on: main.loop !== 'off' }" :disabled="!canControl" :title="LOOP_LABEL[main.loop]" @click="cycleLoop"><Icon :name="main.loop === 'one' ? 'repeat-1' : 'repeat'" :size="17" /></button>
              <button class="icon-btn" :class="{ on: main.shuffle }" :disabled="!canControl" title="Перемешивать" @click="run(setTrackProps(rid, main.id, uid, { shuffle: !main.shuffle }))"><Icon name="shuffle" :size="17" /></button>
              <button class="ctl-toggle" :class="{ on: main.autoNext === false }" :disabled="!canControl"
                :title="main.autoNext === false ? 'Автопереход выключен: музыка остановится после текущего трека (нажмите, чтобы включить автопереход)' : 'Не переключать автоматически на следующий трек в плейлисте'"
                @click="toggleAutoNext">
                <Icon name="square" :size="12" /><span>Без автоперехода</span>
              </button>
              <span class="grow" />
              <label v-if="canControl" class="vol" title="Громкость музыки для всех">
                <Icon name="users" :size="14" /><input type="range" min="0" max="100" :value="main.volume" @input="roomVolume(+($event.target as HTMLInputElement).value)" />
              </label>
              <label class="vol" title="Моя громкость музыки">
                <button class="icon-btn" style="width: 26px; height: 26px" :title="mine(main.id).muted ? 'Включить у меня' : 'Выключить у меня'" @click.prevent="setMine(main.id, { ...mine(main.id), muted: !mine(main.id).muted })">
                  <Icon :name="mine(main.id).muted ? 'volume-x' : 'volume-1'" :size="15" />
                </button>
                <input type="range" min="0" max="100" :value="mine(main.id).vol" @input="setMine(main.id, { ...mine(main.id), vol: +($event.target as HTMLInputElement).value })" />
              </label>
            </div>
          </section>

          <section class="stack-sm s-layers">
            <div class="row gap">
              <h3 class="panel-title grow" style="margin: 0"><Icon name="audio-lines" /> Дополнительные дорожки</h3>
              <button v-if="canControl" class="btn btn-sm" @click="newLayer"><Icon name="plus" :size="14" /> Дорожка</button>
            </div>
            <p v-if="!layers.length" class="faint small" style="margin: 0">Фон поверх музыки: дождь, шум таверны, битва. Каждая дорожка играет одновременно с основной, со своей громкостью и повтором.</p>
            <div class="layers">
              <RoomLayer v-for="t in layers" :key="t.id" ref="layerRefs" :rid="rid" :track="t" :items="itemsOfTrack(t)" :playlist-name="playlistName(t.playlistId)"
                :can-control="canControl" :is-host="isHost" :offset="offset" :master="100"
                :personal="mine(t.id)" :api-key="apiKey" :durations="durations"
                :my-unavail="currentVideoOf(t) ? myUnavailOf(currentVideoOf(t)) : null"
                :admin-unavail="currentVideoOf(t) ? adminUnavailOf(currentVideoOf(t)) : []"
                @personal="(p) => setMine(t.id, p)" @duration="onDuration" @failed="onVideoFailed" @played="onVideoPlayed"
                @yt-blocked="onYtBlocked" @auto-muted="(m) => setTrackAutoMuted(t.id, m)" @retry-country="retryVideo(currentVideoOf(t))" />
            </div>
          </section>

          <section class="card card-pad s-chat">
            <h3 class="panel-title"><Icon name="messages-square" /> Чат</h3>
            <RoomChat :rid="rid" :is-host="isHost" />
          </section>
        </div>

        <aside class="room-side">
          <section class="card card-pad">
            <h3 class="panel-title"><Icon name="users" /> Слушают <span class="faint small">{{ present.length }}</span></h3>
            <div v-for="l in present" :key="l.uid" class="who-wrap">
              <div class="who">
                <span class="avatar round" style="width: 28px; height: 28px"><img v-if="l.photoURL" :src="l.photoURL" alt="" referrerpolicy="no-referrer" /><Icon v-else name="user" :size="14" /></span>
                <span class="grow ellipsis">{{ l.displayName }}<span v-if="l.uid === uid" class="faint"> (вы)</span></span>
                <span v-if="isHost && listenerView(l).country" class="cc-badge" :title="'Регион по IP: ' + countryName(listenerView(l).country)">{{ listenerView(l).country }}</span>
                <button v-if="isHost && adminReportMap.has(l.uid)" type="button" class="warn-badge"
                  :title="adminReportMap.get(l.uid)!.ytBlocked ? 'Плеер YouTube не загружается у этого слушателя' : `Недоступно видео: ${adminReportMap.get(l.uid)!.items.length} (нажмите, чтобы раскрыть)`"
                  @click="toggleUserReport(l.uid)">
                  <Icon name="triangle-alert" :size="11" />
                  <span>{{ adminReportMap.get(l.uid)!.ytBlocked ? 'нет YT' : adminReportMap.get(l.uid)!.items.length }}</span>
                </button>
                <span v-if="l.uid === room.ownerId" class="badge">владелец</span>
                <span v-else-if="room.hostUids.includes(l.uid)" class="badge badge-public">ведущий</span>
                <Dropdown v-if="isOwner && l.uid !== room.ownerId" placement="bottom-end">
                  <template #trigger><button class="icon-btn" style="width: 24px; height: 24px"><Icon name="more-horizontal" :size="14" /></button></template>
                  <div class="menu"><button class="menu-item" @click="toggleHost(l)"><Icon name="crown" :size="15" /> {{ room.hostUids.includes(l.uid) ? 'Снять ведущего' : 'Сделать ведущим' }}</button></div>
                </Dropdown>
              </div>
              <div v-if="isHost && expandedReports[l.uid] && adminReportMap.has(l.uid)" class="who-unavail">
                <div v-if="adminReportMap.get(l.uid)!.ytBlocked" class="small danger">YouTube не загружается в сети этого пользователя.</div>
                <div v-for="it in adminReportMap.get(l.uid)!.items" :key="it.videoId" class="who-unavail-row">
                  <span v-if="it.playingNow" class="now-dot" title="Играет сейчас" />
                  <a class="ellipsis grow" :href="watchUrl(it.videoId)" target="_blank" rel="noopener" :title="`${it.title} (${it.where}) — ${unavailShort(it.info)}`">{{ it.title }}</a>
                  <span class="faint nowrap">{{ unavailShort(it.info) }}</span>
                </div>
              </div>
            </div>

            <!-- Admin/host consolidated overview: which user has which videos unavailable -->
            <div v-if="isHost && adminReportByUser.length" class="admin-avail">
              <button type="button" class="admin-avail-head" @click="reportPanelOpen = !reportPanelOpen">
                <Icon name="triangle-alert" :size="14" class="unavail-admin-ico" />
                <span class="grow">Недоступные видео ({{ adminReportByUser.length }} {{ plural(adminReportByUser.length, 'слушатель', 'слушателя', 'слушателей') }})</span>
                <Icon :name="reportPanelOpen ? 'chevron-up' : 'chevron-down'" :size="14" />
              </button>
              <div v-if="reportPanelOpen" class="admin-avail-list">
                <div v-for="rep in adminReportByUser" :key="rep.uid" class="admin-avail-user">
                  <div class="admin-avail-uname">
                    <b>{{ rep.name }}</b>
                    <span v-if="rep.country" class="faint"> · {{ countryName(rep.country) }} ({{ rep.country }})</span>
                  </div>
                  <div v-if="rep.ytBlocked" class="small danger">YouTube не загружается</div>
                  <ul v-else class="admin-avail-items">
                    <li v-for="it in rep.items" :key="it.videoId" :title="`${it.title} — ${it.where} (${unavailShort(it.info)})`">
                      <span v-if="it.playingNow" class="badge badge-dead" style="font-size: 10px; padding: 0 5px">сейчас</span>
                      <span class="ellipsis">{{ it.title }}</span>
                      <span class="faint nowrap">· {{ unavailShort(it.info) }}</span>
                    </li>
                  </ul>
                </div>
              </div>
            </div>
            <div v-else-if="isHost && !apiKey" class="faint small" style="margin-top: 8px; line-height: 1.35">
              Проверка по странам работает при ошибках плеера; для предварительной проверки всех треков по IP укажите ключ YouTube Data API в админке.
            </div>
          </section>

          <section class="card card-pad">
            <RoomPlaylists :rid="rid" :playlists="playlists" :open="openPlaylist" :tracks="tracks"
              :can-control="canControl" :is-host="isHost" :durations="durations"
              :main-now-time="currentMainPosition" :my-unavail-of="myUnavailOf" :admin-unavail-of="adminUnavailOf"
              @select="selectPlaylist" @import="importOpen = true" @export-room="exportRoom" />
          </section>
        </aside>
      </div>

      <RoomSettings v-if="settingsOpen" :room="room" :is-owner="isOwner" :main-track="main" :main-rel="currentMainRel" @close="settingsOpen = false" />
      <RoomImportModal v-if="importOpen && canControl" mode="room" :rid="rid"
        :existing-playlists="playlists" :existing-tracks="tracks" :api-key="apiKey"
        @imported="onImported" @close="importOpen = false" />
    </template>
  </div>
</template>

<style scoped>
.room-page { max-width: 1380px; margin: 0 auto; padding: 18px 24px 60px; }
.room-head { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; flex-wrap: wrap; }
.room-head h1 { margin: 0; font-size: 32px; display: flex; align-items: center; gap: 10px; }
.room-grid { display: grid; grid-template-columns: minmax(0, 1fr) 420px; gap: 18px; align-items: start; }
.add-card { padding: 12px; display: flex; flex-direction: column; gap: 8px; }
.add-to { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.add-to .chip { max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.room-main, .room-side { display: flex; flex-direction: column; gap: 18px; min-width: 0; }
.main-card { padding: 12px; display: flex; flex-direction: column; gap: 8px; }
.player-wrap { position: relative; aspect-ratio: 16 / 9; background: #000; border-radius: 10px; overflow: hidden; }
.unavail-banner, .unavail-admin-banner {
  display: flex; align-items: flex-start; gap: 10px; flex-wrap: wrap; padding: 10px 12px; border-radius: 10px;
}
.unavail-banner {
  background: color-mix(in srgb, var(--danger) 11%, var(--surface-2));
  border: 1px solid color-mix(in srgb, var(--danger) 42%, transparent);
}
.unavail-ico { color: var(--danger); margin-top: 2px; }
.unavail-title { font-weight: 600; font-size: 14px; color: var(--text); }
.unavail-admin-banner {
  background: color-mix(in srgb, var(--warning) 11%, var(--surface-2));
  border: 1px solid color-mix(in srgb, var(--warning) 42%, transparent);
}
.unavail-admin-ico { color: var(--warning); margin-top: 2px; }
.unavail-chips { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 4px; }
.unavail-chip {
  display: inline-flex; align-items: center; gap: 3px; padding: 2px 8px; border-radius: 999px; font-size: 12px;
  background: var(--surface); border: 1px solid var(--border); color: var(--text);
}
.now { display: flex; align-items: center; gap: 10px; }
.now-title { font: 700 19px var(--font-head); color: var(--text); display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.seek { display: flex; align-items: center; gap: 8px; }
.seek input { flex: 1; accent-color: var(--accent); }
.controls { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.play-btn { width: 46px; height: 46px; border-radius: 50%; border: 0; background: var(--accent); color: var(--accent-fg); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
.play-btn:disabled { opacity: .5; cursor: not-allowed; }
.ctl-toggle {
  display: inline-flex; align-items: center; gap: 5px; height: 30px; padding: 0 9px; border-radius: 999px;
  border: 1px solid var(--border); background: var(--surface-2); color: var(--text-muted); font-size: 12px; font-weight: 500;
  cursor: pointer; white-space: nowrap; transition: background .12s, border-color .12s, color .12s;
}
.ctl-toggle:hover:not(:disabled) { border-color: var(--accent); color: var(--text); }
.ctl-toggle.on { background: var(--accent-soft); border-color: var(--accent); color: var(--accent); font-weight: 600; }
.ctl-toggle:disabled { opacity: .65; cursor: default; }
.vol { display: inline-flex; align-items: center; gap: 4px; color: var(--text-muted); }
.vol input[type=range] { width: 100px; accent-color: var(--accent); }
.layers { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }
.who-wrap { display: flex; flex-direction: column; }
.who { display: flex; align-items: center; gap: 8px; padding: 4px 0; }
.cc-badge {
  font-size: 10.5px; font-weight: 700; font-family: var(--font-mono); padding: 1px 5px; border-radius: 5px;
  background: var(--surface-2); border: 1px solid var(--border); color: var(--text-muted); flex-shrink: 0;
}
.warn-badge {
  display: inline-flex; align-items: center; gap: 3px; padding: 1px 6px; border-radius: 999px; border: 1px solid color-mix(in srgb, var(--danger) 40%, transparent);
  background: color-mix(in srgb, var(--danger) 14%, transparent); color: var(--danger); font-size: 11px; font-weight: 600; cursor: pointer; flex-shrink: 0;
}
.warn-badge:hover { background: color-mix(in srgb, var(--danger) 24%, transparent); }
.who-unavail {
  margin: 0 0 6px 36px; padding: 6px 8px; border-radius: 8px; background: var(--surface-2); border: 1px solid var(--border);
  display: flex; flex-direction: column; gap: 4px; max-height: 150px; overflow-y: auto; overscroll-behavior: contain; font-size: 12px;
}
.who-unavail-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
.now-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--danger); flex-shrink: 0; }
.admin-avail { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--border); }
.admin-avail-head {
  width: 100%; display: flex; align-items: center; gap: 6px; padding: 4px 2px; border: 0; background: none;
  text-align: left; font-size: 13px; font-weight: 600; color: var(--text); cursor: pointer;
}
.admin-avail-head:hover { color: var(--accent); }
.admin-avail-list {
  display: flex; flex-direction: column; gap: 8px; margin-top: 6px; max-height: 240px; overflow-y: auto; overscroll-behavior: contain; padding-right: 4px;
}
.admin-avail-user { padding: 6px 8px; border-radius: 8px; background: var(--surface-2); }
.admin-avail-uname { font-size: 12.5px; margin-bottom: 3px; }
.admin-avail-items { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 3px; font-size: 12px; }
.admin-avail-items li { display: flex; align-items: center; gap: 5px; min-width: 0; }
/* one column: add field, player, then the side panel (listeners, playlists), extra tracks, chat at the very bottom */
@media (max-width: 1000px) {
  .room-grid { display: flex; flex-direction: column; align-items: stretch; gap: 18px; }
  .room-main { display: contents; }
  .s-add { order: 1; }
  .s-player { order: 2; }
  .room-side { order: 4; }
  .s-layers { order: 5; }
  .s-chat { order: 6; }
}
@media (max-width: 720px) {
  .room-page { padding: 12px 12px 50px; }
  .room-head h1 { font-size: 24px; }
  .vol input[type=range] { width: 80px; }
  .layers { grid-template-columns: minmax(0, 1fr); }
}
</style>
