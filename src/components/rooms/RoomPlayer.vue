<script setup lang="ts">
// One synchronized YouTube player for one room track. It keeps the video where the shared track state says
// (interval start + position + elapsed × speed, see ./timing.ts), handles browser autoplay policies smoothly
// without a blocking connect overlay, and reports when an item ends, plays or fails.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { loadYouTubeApi, YT_STATE } from './youtube'
import { expectedTime, itemEnd, itemRate, itemStart, trackLoopsLocally } from './timing'
import Icon from '@/components/common/Icon.vue'
import type { QueueItem, RoomTrack } from '@/model/types'

const props = withDefaults(defineProps<{
  track: RoomTrack
  /** what the track goes through: its queue or the saved playlist it plays (itemsOf) */
  items: QueueItem[]
  /** server time = Date.now() + offset */
  offset: number
  /** effective volume 0..100 (track volume × personal volume × master) */
  volume: number
  muted: boolean
  mini?: boolean
  /** may this user start/stop the track (click on the video) */
  canControl?: boolean
  /** externally known video durations (e.g. from YouTube Data API) */
  externalDurations?: Record<string, number>
}>(), { mini: false, canControl: false, externalDurations: () => ({}) })

const emit = defineEmits<{
  ended: [itemId: string, rev: number]
  duration: [videoId: string, seconds: number]
  failed: [itemId: string, videoId: string, rev: number, code: number]
  played: [videoId: string]
  ytBlocked: [blocked: boolean]
  autoMuted: [muted: boolean]
  toggle: []
}>()

const host = ref<HTMLElement | null>(null)
const apiFailed = ref(false)
const autoMutedRef = ref(false)

let player: any = null
let unmounted = false
let ready = false
let loadedVideo: string | null = null
let loadedItemId: string | null = null
let loadedRev = -1
let playerErrored = false
let html5RetriedFor = ''
let loadingUntil = 0
let lastEndedEmit = { key: '', at: 0 }
let blockedTimer: ReturnType<typeof setTimeout> | null = null
let retryTimer: ReturnType<typeof setTimeout> | null = null
const durations = new Map<string, number>()

const item = computed(() => props.items.find((x) => x.id === props.track.current) ?? null)

function durationOf(videoId: string | undefined): number {
  if (!videoId) return 0
  return durations.get(videoId)
    || props.externalDurations[videoId]
    || props.items.find((x) => x.videoId === videoId)?.duration
    || 0
}

/** a single item that repeats is looped by every client locally, without writes */
const loopsLocally = computed(() => trackLoopsLocally(props.track, props.items.length))
const serverNow = () => Date.now() + props.offset
const endOf = () => itemEnd(item.value, durationOf(item.value?.videoId))
function expected(): number { return expectedTime(props.track, item.value, durationOf(item.value?.videoId), serverNow(), loopsLocally.value) }
/** video seconds since the item's start (what track.position stores) */
function expectedRel(): number { return Math.max(0, expected() - itemStart(item.value)) }

function clearTimers() {
  if (blockedTimer) { clearTimeout(blockedTimer); blockedTimer = null }
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null }
}

function setAutoMuted(on: boolean) {
  if (autoMutedRef.value === on) return
  autoMutedRef.value = on
  emit('autoMuted', on)
}

function applyVolume() {
  if (!ready || !player) return
  try {
    player.setVolume(Math.round(Math.max(0, Math.min(100, props.volume))))
    if (autoMutedRef.value || props.muted || props.volume <= 0) player.mute()
    else player.unMute()
  } catch { /* player transitioning */ }
}

/**
 * If the browser blocks audible autoplay on a fresh tab with no prior click, fall back to muted playback
 * so the video still plays in sync; any click or keypress anywhere on the page will unmute immediately via kick().
 */
function watchAutoplay() {
  if (blockedTimer) clearTimeout(blockedTimer)
  blockedTimer = setTimeout(() => {
    blockedTimer = null
    if (!ready || !player || !props.track.playing || playerErrored) return
    const s = player.getPlayerState?.()
    if (s === YT_STATE.UNSTARTED || s === YT_STATE.CUED) {
      if (!autoMutedRef.value && !props.muted && props.volume > 0) {
        setAutoMuted(true)
        try { player.mute(); player.playVideo() } catch { /* ignore */ }
      } else {
        try { player.playVideo() } catch { /* ignore */ }
      }
    }
  }, 1800)
}

function loadCurrent(it: QueueItem, exp: number, playing: boolean) {
  clearTimers()
  loadedVideo = it.videoId
  loadedItemId = it.id
  loadedRev = props.track.rev
  playerErrored = false
  loadingUntil = Date.now() + 2000
  const startSeconds = Math.max(0, exp)
  applyVolume()
  try {
    if (playing) {
      player.loadVideoById({ videoId: it.videoId, startSeconds })
      watchAutoplay()
    } else {
      player.cueVideoById({ videoId: it.videoId, startSeconds })
    }
    player.setPlaybackRate?.(itemRate(it))
  } catch { /* player not ready */ }
}

function sync(strict: boolean) {
  if (!ready || !player) return
  const it = item.value
  if (!it) {
    clearTimers()
    if (loadedVideo) {
      try { player.stopVideo() } catch { /* ignore */ }
      loadedVideo = null
      loadedItemId = null
      loadedRev = -1
      playerErrored = false
    }
    return
  }

  const exp = expected()
  const end = endOf()
  const pastEnd = !loopsLocally.value && end > 0 && exp >= end - 0.3

  // Already past the end by server clock on a non-looping track: trigger end handling instead of loading past the end.
  if (props.track.playing && pastEnd) {
    reachedEnd()
    return
  }

  const needLoad =
    loadedVideo !== it.videoId
    || (loadedItemId !== it.id && strict)
    || (playerErrored && strict && loadedRev !== props.track.rev)

  if (needLoad) {
    loadCurrent(it, exp, props.track.playing)
    return
  }

  if (playerErrored) return

  // Ignore drift checks while the iframe is still switching away from the previous video.
  const actualId = player.getVideoData?.()?.video_id
  if (actualId && actualId !== it.videoId) {
    if (Date.now() > loadingUntil + 1500) loadCurrent(it, exp, props.track.playing)
    return
  }

  const state = player.getPlayerState?.()
  // Right after loadVideoById (same rev, e.g. when serverTimestamp resolves 200ms later), let YouTube finish initializing.
  if (props.track.playing && loadedRev === props.track.rev && Date.now() < loadingUntil
    && (state === YT_STATE.UNSTARTED || state === YT_STATE.BUFFERING)) {
    return
  }

  loadedRev = props.track.rev
  if (player.getPlaybackRate?.() !== itemRate(it)) player.setPlaybackRate?.(itemRate(it))
  const cur = player.getCurrentTime?.() || 0

  if (props.track.playing) {
    const thresh = (strict ? 0.7 : 1.6) * Math.max(1, itemRate(it))
    if (state === YT_STATE.ENDED) {
      // Restarting a track that previously finished (e.g. re-clicked, rewound, or looping).
      loadingUntil = Date.now() + 800
      player.seekTo(Math.max(0, exp), true)
      player.playVideo()
      watchAutoplay()
    } else if (state === YT_STATE.CUED || state === YT_STATE.UNSTARTED) {
      if (Math.abs(cur - exp) > 2) {
        loadCurrent(it, exp, true)
      } else {
        player.playVideo()
        watchAutoplay()
      }
    } else if (state === YT_STATE.PAUSED) {
      if (Math.abs(cur - exp) > thresh) player.seekTo(Math.max(0, exp), true)
      player.playVideo()
      watchAutoplay()
    } else if (state === YT_STATE.PLAYING) {
      if (Math.abs(cur - exp) > thresh) player.seekTo(Math.max(0, exp), true)
    }
  } else {
    clearTimers()
    if (state === YT_STATE.PLAYING || state === YT_STATE.BUFFERING) player.pauseVideo()
    if (state !== YT_STATE.UNSTARTED && Math.abs(cur - exp) > 0.6) player.seekTo(Math.max(0, exp), true)
  }
}

/** The item reached the end of its interval (or the video): loop it locally, or ask the room to advance/stop. */
function reachedEnd() {
  const it = item.value
  if (!it || !props.track.playing) return
  if (loopsLocally.value) {
    loadingUntil = Date.now() + 600
    try { player.seekTo(itemStart(it), true); player.playVideo() } catch { /* ignore */ }
    return
  }
  const key = `${it.id}:${props.track.rev}`
  const nowMs = Date.now()
  // Allow retry after 4s if the room still hasn't advanced (e.g. network hiccup or transaction contention).
  if (lastEndedEmit.key === key && nowMs - lastEndedEmit.at < 4000) return
  lastEndedEmit = { key, at: nowMs }
  emit('ended', it.id, props.track.rev)
}

function onState(e: { data: number }) {
  const it = item.value
  if (!it) return
  // Guard against stale state events coming from the previous video right during a switch.
  const actualId = player?.getVideoData?.()?.video_id
  if (actualId && actualId !== it.videoId) return

  if (e.data === YT_STATE.PLAYING) {
    loadingUntil = 0
    playerErrored = false
    if (blockedTimer) { clearTimeout(blockedTimer); blockedTimer = null }
    applyVolume()
    const d = player.getDuration?.() || 0
    if (d > 0 && durations.get(it.videoId) !== d) {
      durations.set(it.videoId, d)
      emit('duration', it.videoId, d)
    }
    if (player.getPlaybackRate?.() !== itemRate(it)) player.setPlaybackRate?.(itemRate(it))
    emit('played', it.videoId)

    if (!props.track.playing) {
      player.pauseVideo()
      return
    }
    const exp = expected()
    const end = endOf()
    if (!loopsLocally.value && end > 0 && exp >= end - 0.3) {
      reachedEnd()
      return
    }
    const cur = player.getCurrentTime?.() || 0
    if (Math.abs(cur - exp) > 1.8 * Math.max(1, itemRate(it))) {
      player.seekTo(Math.max(0, exp), true)
    }
  } else if (e.data === YT_STATE.BUFFERING) {
    if (blockedTimer) { clearTimeout(blockedTimer); blockedTimer = null }
  } else if (e.data === YT_STATE.ENDED) {
    loadingUntil = 0
    reachedEnd()
  }
}

function onError(e: { data: number }) {
  const it = item.value
  if (!it) return
  const actualId = player?.getVideoData?.()?.video_id
  if (actualId && actualId !== it.videoId) return
  clearTimers()

  // Code 5 (HTML5 player error) can be transient on quick switches — try reloading once before reporting failure.
  const errKey = `${it.id}:${props.track.rev}`
  if (e.data === 5 && html5RetriedFor !== errKey) {
    html5RetriedFor = errKey
    retryTimer = setTimeout(() => {
      retryTimer = null
      if (item.value?.id === it.id && props.track.rev === loadedRev) loadCurrent(it, expected(), props.track.playing)
    }, 1200)
    return
  }

  playerErrored = true
  loadingUntil = 0
  emit('failed', it.id, it.videoId, props.track.rev, e.data)
}

async function initPlayer() {
  apiFailed.value = false
  ready = false
  if (player) { try { player.destroy() } catch { /* ignore */ }; player = null }
  try {
    const YT = await loadYouTubeApi()
    if (unmounted || !host.value) return
    emit('ytBlocked', false)
    const el = document.createElement('div')
    host.value.innerHTML = ''
    host.value.appendChild(el)
    const playerVars: Record<string, any> = {
      controls: 0, disablekb: 1, modestbranding: 1, rel: 0, playsinline: 1, iv_load_policy: 3, fs: 0, autoplay: 1,
    }
    if (location.protocol === 'http:' || location.protocol === 'https:') playerVars.origin = location.origin
    player = new YT.Player(el, {
      width: '100%', height: '100%',
      playerVars,
      events: {
        onReady: () => { if (unmounted) return; ready = true; applyVolume(); sync(true) },
        onStateChange: onState,
        onError,
      },
    })
  } catch {
    if (unmounted) return
    apiFailed.value = true
    emit('ytBlocked', true)
  }
}

let drift: ReturnType<typeof setInterval> | null = null
let endWatch: ReturnType<typeof setInterval> | null = null
onMounted(() => {
  void initPlayer()
  drift = setInterval(() => { if (props.track.playing) sync(false) }, 3000)
  // Watch custom intervals AND act as a clock fallback if YouTube misses the ENDED event (e.g. background tab).
  endWatch = setInterval(() => {
    if (!ready || !player || !props.track.playing || !item.value) return
    if (Date.now() < loadingUntil) return
    const actualId = player.getVideoData?.()?.video_id
    if (actualId && actualId !== item.value.videoId) return
    const end = endOf()
    if (end <= 0) return
    const d = durationOf(item.value.videoId)
    const state = player.getPlayerState?.()
    const cur = player.getCurrentTime?.() || 0
    const hasCustomEnd = !d || end < d - 0.5
    if (state === YT_STATE.PLAYING && hasCustomEnd && cur >= end - 0.15) {
      reachedEnd()
      return
    }
    if (!loopsLocally.value) {
      const exp = expected()
      if (state === YT_STATE.PLAYING && cur >= end - 0.15 && exp >= end - 0.5) { reachedEnd(); return }
      if (exp >= end + 2.0) reachedEnd()
    }
  }, 250)
})
onBeforeUnmount(() => {
  unmounted = true
  if (drift) clearInterval(drift)
  if (endWatch) clearInterval(endWatch)
  clearTimers()
  try { player?.destroy() } catch { /* already gone */ }
  player = null
})

watch(() => [
  props.track.current, props.track.playing, props.track.position, props.track.at, props.track.rev,
  props.track.loop, props.track.autoNext,
  item.value?.id, item.value?.videoId, item.value?.start, item.value?.end, item.value?.rate,
], () => sync(true))
watch(() => [props.volume, props.muted], applyVolume)
watch(() => props.offset, () => sync(false))

/** Called on any user gesture (click/keypress) to unmute autoplay fallback and ensure playback is running. */
function kick() {
  if (!ready || !player) return
  const wasAutoMuted = autoMutedRef.value
  if (wasAutoMuted) setAutoMuted(false)
  applyVolume()
  if (props.track.playing && !playerErrored && item.value) {
    const s = player.getPlayerState?.()
    if (s === YT_STATE.UNSTARTED || s === YT_STATE.CUED || s === YT_STATE.PAUSED || s === YT_STATE.ENDED || wasAutoMuted) {
      try { player.playVideo() } catch { /* ignore */ }
    }
  }
}

/** Reloads the YouTube API (if blocked) or reloads the current video (e.g. after turning on a VPN). */
function retry() {
  if (apiFailed.value || !player) { void initPlayer(); return }
  const it = item.value
  if (!it || !ready) return
  playerErrored = false
  html5RetriedFor = ''
  loadCurrent(it, expected(), props.track.playing)
}

function onShieldClick() {
  kick()
  if (props.canControl && item.value) emit('toggle')
}

defineExpose({ kick, retry, expected, expectedRel })
</script>

<template>
  <div class="rplayer" :class="{ mini }">
    <div ref="host" class="yt-host" />
    <button type="button" class="shield" :class="{ clickable: (canControl && !!item) || autoMutedRef }"
      :title="!item ? '' : autoMutedRef ? 'Нажмите, чтобы включить звук' : canControl ? (track.playing ? 'Пауза для всех' : 'Включить для всех') : 'Музыкой управляют ведущие комнаты'"
      :aria-label="track.playing ? 'Пауза' : 'Играть'" @click="onShieldClick">
      <span v-if="canControl && item && !apiFailed" class="shield-icon"><Icon :name="track.playing ? 'pause' : 'play'" :size="mini ? 22 : 42" /></span>
    </button>
    <button v-if="autoMutedRef && !mini && item && !apiFailed" type="button" class="unmute-pill" @click.stop="kick">
      <Icon name="volume-x" :size="14" /> Звук заглушён браузером — нажмите, чтобы включить
    </button>
    <div v-if="apiFailed" class="rp-empty rp-err">
      <Icon name="wifi-off" :size="mini ? 20 : 30" />
      <div>Не удалось загрузить плеер YouTube</div>
      <button type="button" class="btn btn-sm" @click.stop="retry"><Icon name="refresh-cw" :size="13" /> Повторить</button>
    </div>
    <div v-else-if="!item" class="rp-empty"><slot name="empty" /></div>
  </div>
</template>

<style scoped>
.rplayer { position: relative; width: 100%; aspect-ratio: 16 / 9; background: #000; border-radius: 10px; overflow: hidden; }
.rplayer.mini { border-radius: 8px; }
.yt-host { position: absolute; inset: 0; width: 100%; height: 100%; }
.rplayer :deep(iframe) { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
.shield { position: absolute; inset: 0; z-index: 2; border: 0; padding: 0; background: transparent; cursor: default; display: flex; align-items: center; justify-content: center; }
.shield.clickable { cursor: pointer; }
.shield-icon { display: inline-flex; align-items: center; justify-content: center; color: #fff; background: rgb(0 0 0 / 45%); border-radius: 50%; padding: 14px; opacity: 0; transition: opacity .15s; }
.mini .shield-icon { padding: 7px; }
.shield.clickable:hover .shield-icon, .shield.clickable:focus-visible .shield-icon { opacity: 1; }
.unmute-pill {
  position: absolute; right: 10px; bottom: 10px; z-index: 4; display: inline-flex; align-items: center; gap: 6px;
  padding: 6px 11px; border-radius: 999px; border: 1px solid rgb(255 255 255 / 22%);
  background: rgb(18 15 12 / 84%); color: #f6efe2; font-size: 12.5px; cursor: pointer; backdrop-filter: blur(4px);
}
.unmute-pill:hover { background: rgb(18 15 12 / 96%); border-color: var(--accent); }
.rp-empty { position: absolute; inset: 0; z-index: 3; display: flex; align-items: center; justify-content: center; text-align: center; padding: 10px;
  background: radial-gradient(ellipse at center, #2a2520, #111); color: rgb(255 255 255 / 70%); font-size: 14px; }
.rp-err { flex-direction: column; gap: 8px; }
</style>
