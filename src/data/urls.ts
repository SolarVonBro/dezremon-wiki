/** Validates and normalizes an external web URL (http/https only; auto-prepends https:// for bare domains). */
export function safeHttpUrl(raw: string | undefined | null): string | null {
  const s = (raw ?? '').trim()
  if (!s) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s)
    ? s
    : /^[\w.-]+\.[a-z]{2,}([:/?#]|$)/i.test(s)
      ? 'https://' + s
      : null
  if (!withScheme) return null
  try {
    const u = new URL(withScheme)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    const host = u.hostname.toLowerCase()
    if (!host || (!host.includes('.') && host !== 'localhost')) return null
    return u.href
  } catch {
    return null
  }
}

const SERVICE_LABELS: Array<[RegExp, string]> = [
  [/^music\.youtube\.com$/, 'YouTube Music'],
  [/^(?:youtube\.com|youtu\.be|youtube-nocookie\.com)$/, 'YouTube'],
  [/^(?:open\.)?spotify\.com$/, 'Spotify'],
  [/^music\.yandex\.(?:ru|com|by|kz)$/, 'Яндекс Музыка'],
  [/^music\.apple\.com$/, 'Apple Music'],
  [/^soundcloud\.com$/, 'SoundCloud'],
  [/^(?:vk\.com|vk\.ru|vk\.cc)$/, 'VK'],
  [/^deezer\.com$/, 'Deezer'],
  [/^tidal\.com$/, 'Tidal'],
  [/^(?:.+\.)?bandcamp\.com$/, 'Bandcamp'],
]

/** Human-friendly short label for a link (service name for known music/video platforms, otherwise clean host). */
export function urlLabel(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^(?:www\.|m\.)/, '')
    for (const [re, label] of SERVICE_LABELS) {
      if (re.test(host)) return label
    }
    return host || url
  } catch {
    return url
  }
}
