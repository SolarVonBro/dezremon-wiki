// Per-user IP country detection and YouTube video availability checks for music rooms.
// Combines proactive YouTube Data API regionRestriction/embeddable checks with runtime IFrame player errors.
import type { RoomListener } from '@/model/types'

export interface VideoAvailabilityMeta {
  /** false when the video is deleted or private (omitted from YouTube Data API videos.list) */
  exists: boolean
  /** false when the uploader disabled embedding */
  embeddable: boolean
  /** true when YouTube flags the video as age-restricted */
  ageRestricted: boolean
  /** ISO 3166-1 alpha-2 country codes where the video IS allowed (if present, all others are blocked) */
  allowed?: string[]
  /** ISO 3166-1 alpha-2 country codes where the video is BLOCKED */
  blocked?: string[]
  /** video duration in seconds (bonus from contentDetails) */
  duration: number
}

export type UnavailReason = 'geo' | 'embed' | 'deleted' | 'yt_blocked' | 'error'

export interface UnavailInfo {
  reason: UnavailReason
  country?: string | null
  code?: number
}

const CC_RE = /^[A-Z]{2}$/

async function fetchJsonWithTimeout(url: string, timeoutMs = 5000): Promise<any> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' })
    if (!r.ok) return null
    return await r.json()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

const IP_PROVIDERS: Array<{ url: string; pick: (j: any) => unknown }> = [
  { url: 'https://api.country.is/', pick: (j) => j?.country },
  { url: 'https://ipwho.is/', pick: (j) => (j?.success === false ? null : j?.country_code) },
  { url: 'https://ipinfo.io/json', pick: (j) => j?.country },
  { url: 'https://get.geojs.io/v1/ip/country.json', pick: (j) => j?.country },
]

/**
 * Detects the viewer's 2-letter ISO country code from their current IP address using free HTTPS/CORS endpoints
 * with fallback. Never caches across sessions so toggling a VPN works cleanly on reload/refresh.
 */
export async function detectCountry(): Promise<string | null> {
  for (const p of IP_PROVIDERS) {
    const j = await fetchJsonWithTimeout(p.url, 5000)
    const raw = typeof p.pick(j) === 'string' ? String(p.pick(j)).trim().toUpperCase() : ''
    if (CC_RE.test(raw)) return raw
  }
  return null
}

let regionNames: Intl.DisplayNames | null | undefined
function getRegionNames(): Intl.DisplayNames | null {
  if (regionNames !== undefined) return regionNames
  try {
    regionNames = new Intl.DisplayNames(['ru'], { type: 'region' })
  } catch {
    regionNames = null
  }
  return regionNames
}

/** Human-readable Russian country name for an ISO-2 code (e.g. 'RU' → 'Россия'). */
export function countryName(code: string | null | undefined): string {
  if (!code) return ''
  const cc = code.trim().toUpperCase()
  if (!CC_RE.test(cc)) return cc
  try {
    return getRegionNames()?.of(cc) || cc
  } catch {
    return cc
  }
}

/**
 * Evaluates whether `videoId` is available for a given listener, combining YouTube Data API metadata
 * (existence, embeddable flag, regionRestriction vs the listener's IP country) and runtime player error state.
 * Returns `null` if available, or an `UnavailInfo` describing why it is unavailable.
 */
export function checkVideoAvailability(
  videoId: string,
  meta: VideoAvailabilityMeta | undefined,
  listener: Pick<RoomListener, 'country' | 'failedVideos' | 'okVideos' | 'ytBlocked'> | null | undefined,
): UnavailInfo | null {
  if (!videoId) return null
  const country = listener?.country?.toUpperCase() || null
  if (listener?.ytBlocked) return { reason: 'yt_blocked', country }

  const runtimeCode = listener?.failedVideos?.[videoId]
  const playedOk = !!listener?.okVideos?.includes(videoId)

  // If the user's player reported a runtime error on this video, treat as unavailable immediately.
  if (runtimeCode) {
    if (runtimeCode === 100) return { reason: 'deleted', code: 100, country }
    if (runtimeCode === 101 || runtimeCode === 150) {
      if (meta && !meta.exists) return { reason: 'deleted', code: runtimeCode, country }
      if (meta && !meta.embeddable) return { reason: 'embed', code: runtimeCode, country }
      if (meta && country && isCountryBlocked(meta, country)) return { reason: 'geo', code: runtimeCode, country }
      // YouTube error 101/150 is emitted for both geo-blocking and disabled embedding; if API confirmed embeddable=true, it's regional/copyright/age
      return { reason: meta?.embeddable ? 'geo' : 'embed', code: runtimeCode, country }
    }
    return { reason: 'error', code: runtimeCode, country }
  }

  // If the video already played cleanly in this user's player (e.g. YouTube-only proxy while IP check went direct), don't flag geo-block.
  if (playedOk) return null

  if (meta) {
    if (!meta.exists) return { reason: 'deleted', country }
    if (!meta.embeddable) return { reason: 'embed', country }
    if (country && isCountryBlocked(meta, country)) return { reason: 'geo', country }
  }
  return null
}

/** True when YouTube Data API regionRestriction blocks `country` (ISO-2 uppercase). */
export function isCountryBlocked(meta: VideoAvailabilityMeta | undefined, country: string | null | undefined): boolean {
  if (!meta || !country) return false
  const cc = country.toUpperCase()
  if (meta.allowed && !meta.allowed.includes(cc)) return true
  if (meta.blocked && meta.blocked.includes(cc)) return true
  return false
}

/** Headline for the banner under an unavailable video (shown to the affected user). */
export function unavailHeadline(info: UnavailInfo): string {
  switch (info.reason) {
    case 'geo':
      return info.country
        ? `Трек недоступен в вашей стране (${countryName(info.country)})`
        : 'Трек недоступен в вашем регионе'
    case 'embed':
      return info.code
        ? 'Видео не воспроизводится во встроенном плеере (запрещено автором или ограничено в вашей стране)'
        : 'Автор видео запретил воспроизведение вне YouTube'
    case 'deleted':
      return 'Видео удалено или закрыто автором'
    case 'yt_blocked':
      return 'Плеер YouTube не загружается в вашей сети'
    default:
      return info.code ? `Не удалось воспроизвести видео (ошибка YouTube ${info.code})` : 'Не удалось воспроизвести видео'
  }
}

/** Short explanation shown under the headline to the affected user. */
export function unavailHint(info: UnavailInfo): string {
  switch (info.reason) {
    case 'geo':
      return info.country
        ? `По вашему IP определён регион ${countryName(info.country)} (${info.country}). Включите VPN другой страны и нажмите «Повторить» либо откройте видео на YouTube.`
        : 'Попробуйте включить VPN другой страны и нажать «Повторить».'
    case 'embed':
      return 'Попробуйте открыть видео напрямую на YouTube или включить VPN, если ролик ограничен по региону.'
    case 'deleted':
      return 'Этот ролик больше не доступен на YouTube — ведущий может убрать его из плейлиста.'
    case 'yt_blocked':
      return 'Проверьте подключение к YouTube или VPN, затем нажмите «Повторить».'
    default:
      return 'Попробуйте нажать «Повторить» или открыть видео на YouTube.'
  }
}

/** Compact label for playlist badges and the admin's per-user overview. */
export function unavailShort(info: UnavailInfo): string {
  switch (info.reason) {
    case 'geo':
      return info.country ? `недоступно в ${countryName(info.country)}` : 'ограничено в регионе'
    case 'embed':
      return 'запрещено встраивание'
    case 'deleted':
      return 'удалено или закрыто'
    case 'yt_blocked':
      return 'YouTube не загружается'
    default:
      return info.code ? `ошибка ${info.code}` : 'ошибка воспроизведения'
  }
}
