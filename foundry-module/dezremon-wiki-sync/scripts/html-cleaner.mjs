// HTML sanitizer and Foundry-safe normalizer.
// Fixes Kanka-style rendering issues:
//  - Strips rogue inline text/background colors & random fonts so text ALWAYS matches Foundry's theme.
//  - Removes pixel width/height distortion on images and normalizes .wiki-img layouts.
//  - Rewrites wiki @mentions into interactive Foundry entity links.
//  - Strictly strips [data-secret] blocks when rendering for players.

const ALLOWED_IFRAME_RE = /^https:\/\/(www\.)?(youtube\.com|youtube-nocookie\.com|player\.vimeo\.com)\//i

const STRIP_INLINE_PROPS = new Set([
  'color',
  'background',
  'background-color',
  'background-image',
  'font-family',
  'font-size',
  'line-height',
  'text-shadow',
  'letter-spacing',
])

const FORBIDDEN_TAGS = new Set([
  'script', 'style', 'form', 'button', 'textarea', 'select', 'object', 'embed', 'link', 'meta', 'base',
])

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[c])
}

/** Cleans an inline `style="..."` declaration string. */
export function cleanInlineStyle(styleText, { stripColors = true, isWikiImg = false } = {}) {
  if (!styleText) return ''
  const kept = []
  for (const decl of String(styleText).split(';')) {
    const idx = decl.indexOf(':')
    if (idx < 0) continue
    const prop = decl.slice(0, idx).trim().toLowerCase()
    const val = decl.slice(idx + 1).trim()
    if (!prop || !val) continue
    if (/expression|javascript:|url\s*\(/i.test(val)) continue
    if (stripColors && STRIP_INLINE_PROPS.has(prop)) continue
    if (prop === 'width') {
      if (isWikiImg) {
        const pm = val.match(/^(\d+(?:\.\d+)?)%$/)
        if (pm) {
          const pct = Math.max(20, Math.min(100, Number(pm[1])))
          kept.push(`width:${pct}%`)
        }
      }
      continue
    }
    if (prop === 'height' || prop === 'min-width' || prop === 'min-height' || prop === 'max-width' || prop === 'position') {
      continue
    }
    if (prop === 'text-align' && /^(left|right|center|justify)$/.test(val.toLowerCase())) {
      kept.push(`text-align:${val.toLowerCase()}`)
      continue
    }
    if (!stripColors && (prop === 'color' || prop === 'background-color')) {
      kept.push(`${prop}:${val}`)
    }
  }
  return kept.join(';')
}

/** Strips `[data-secret]` blocks cleanly (works in both browser DOM and Node). */
export function stripSecretBlocks(html) {
  if (!html || !html.includes('data-secret')) return String(html || '')
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
    doc.querySelectorAll('[data-secret]').forEach((n) => n.remove())
    return doc.body.innerHTML
  }
  // Balanced div removal fallback for Node tests without DOMParser
  let out = String(html)
  const openRe = /<div\b[^>]*\bdata-secret\b[^>]*>/i
  let m
  while ((m = openRe.exec(out)) !== null) {
    let depth = 1
    let i = m.index + m[0].length
    const tagRe = /<(\/?)div\b[^>]*>/gi
    tagRe.lastIndex = i
    let tm
    while ((tm = tagRe.exec(out)) !== null && depth > 0) {
      depth += tm[1] === '/' ? -1 : 1
      i = tm.index + tm[0].length
    }
    out = out.slice(0, m.index) + out.slice(i)
  }
  return out
}

/**
 * Normalizes Dezremon Wiki TipTap HTML for crisp, theme-adaptive rendering inside Foundry VTT.
 *
 * @param {string} html
 * @param {object} opts
 * @param {boolean} [opts.includeSecrets=false]
 * @param {boolean} [opts.stripInlineColors=true]
 * @param {(id: string) => { id: string, name: string, type: string } | null} [opts.resolveEntity]
 * @param {(imageId: string) => string | null} [opts.resolveImageSrc]
 */
export function cleanWikiHtmlForFoundry(html, opts = {}) {
  const {
    includeSecrets = false,
    stripInlineColors = true,
    resolveEntity = () => null,
    resolveImageSrc = () => null,
  } = opts
  if (!html || typeof html !== 'string') return ''

  const source = includeSecrets ? html : stripSecretBlocks(html)
  if (typeof DOMParser === 'undefined') {
    // Pure regex fallback (for Node test environments without DOM)
    return cleanHtmlFallback(source, { stripInlineColors, resolveEntity, resolveImageSrc })
  }

  const doc = new DOMParser().parseFromString(`<body>${source}</body>`, 'text/html')
  const root = doc.body

  // 1. Remove dangerous tags
  root.querySelectorAll([...FORBIDDEN_TAGS].join(',')).forEach((el) => el.remove())

  // 2. Validate iframes
  root.querySelectorAll('iframe').forEach((el) => {
    const src = el.getAttribute('src') || ''
    if (!ALLOWED_IFRAME_RE.test(src)) el.remove()
    else {
      el.removeAttribute('width')
      el.removeAttribute('height')
      el.classList.add('dw-embed')
    }
  })

  // 3. Handle secret blocks
  root.querySelectorAll('[data-secret]').forEach((el) => {
    if (!includeSecrets) el.remove()
    else el.classList.add('dw-secret-block')
  })

  // 4. Rewrite @mentions (a[data-entity-id]) into non-href spans so Foundry Electron NEVER opens an external browser
  root.querySelectorAll('[data-entity-id]').forEach((el) => {
    const eid = el.getAttribute('data-entity-id') || ''
    const target = resolveEntity(eid)
    const label = el.textContent?.trim() || target?.name || ''
    if (target) {
      const linkEl = doc.createElement('span')
      linkEl.className = 'dw-mention'
      linkEl.setAttribute('role', 'button')
      linkEl.setAttribute('tabindex', '0')
      linkEl.setAttribute('data-dw-entity', target.id)
      linkEl.setAttribute('title', `Открыть: ${target.name}`)
      linkEl.textContent = label || target.name
      el.replaceWith(linkEl)
    } else {
      const span = doc.createElement('span')
      span.className = 'dw-mention-plain'
      span.textContent = label || '—'
      el.replaceWith(span)
    }
  })

  // 4b. Also rewrite pasted direct wiki entity links (#/w/<wid>/e/<eid>) into internal Foundry entity links
  root.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href') || ''
    const m = href.match(/#\/w\/[A-Za-z0-9_-]+\/e\/([A-Za-z0-9_-]+)/)
    if (!m) return
    const target = resolveEntity(m[1])
    if (!target) return
    const linkEl = doc.createElement('span')
    linkEl.className = 'dw-mention'
    linkEl.setAttribute('role', 'button')
    linkEl.setAttribute('tabindex', '0')
    linkEl.setAttribute('data-dw-entity', target.id)
    linkEl.setAttribute('title', `Открыть: ${target.name}`)
    linkEl.textContent = a.textContent?.trim() || target.name
    a.replaceWith(linkEl)
  })

  // 5. Normalize images
  root.querySelectorAll('img').forEach((img) => {
    const imgId = img.getAttribute('data-image-id')
    if (imgId) {
      const src = resolveImageSrc(imgId)
      if (src) {
        img.setAttribute('src', src)
        img.setAttribute('data-dw-zoom', src)
      } else {
        // Keep data-dw-pending-img so UI can hydrate blob URL from GM IndexedDB lazily
        img.setAttribute('data-dw-pending-img', imgId)
        img.removeAttribute('src')
      }
    } else {
      const src = img.getAttribute('src') || ''
      if (src && /^https?:\/\//i.test(src)) {
        img.setAttribute('data-dw-zoom', src)
      } else if (src && !/^data:image\//i.test(src)) {
        img.removeAttribute('src')
      }
    }
    img.removeAttribute('width')
    img.removeAttribute('height')
    img.setAttribute('loading', 'lazy')
    img.classList.add('dw-img')
  })

  // 6. Unwrap <font> tags & strip inline color/background/font styles across all nodes
  root.querySelectorAll('font').forEach((font) => {
    const span = doc.createElement('span')
    while (font.firstChild) span.appendChild(font.firstChild)
    font.replaceWith(span)
  })

  root.querySelectorAll('*').forEach((el) => {
    // Strip event handlers & legacy color/bgcolor/face attributes
    for (const attr of [...el.attributes]) {
      const n = attr.name.toLowerCase()
      if (n.startsWith('on') || n === 'bgcolor' || n === 'color' || n === 'face') {
        el.removeAttribute(attr.name)
      }
    }
    if (el.tagName === 'INPUT') {
      if (el.getAttribute('type') !== 'checkbox') { el.remove(); return }
      el.setAttribute('disabled', '')
    }
    if (el.tagName === 'A' && !el.hasAttribute('data-dw-entity')) {
      const href = el.getAttribute('href') || ''
      if (/^javascript:/i.test(href.trim())) el.removeAttribute('href')
      else if (/^https?:\/\//i.test(href.trim())) {
        el.setAttribute('target', '_blank')
        el.setAttribute('rel', 'noopener noreferrer')
      }
    }
    const style = el.getAttribute('style')
    if (style !== null) {
      const isWikiImg = el.classList.contains('wiki-img')
      const cleaned = cleanInlineStyle(style, { stripColors: stripInlineColors, isWikiImg })
      if (cleaned) el.setAttribute('style', cleaned)
      else el.removeAttribute('style')
    }
  })

  // 7. Wrap tables in horizontal scroll container so wide tables never overflow Foundry sheets
  root.querySelectorAll('table').forEach((t) => {
    if (t.parentElement?.classList.contains('dw-table-wrap')) return
    const wrap = doc.createElement('div')
    wrap.className = 'dw-table-wrap'
    t.replaceWith(wrap)
    wrap.appendChild(t)
  })

  return root.innerHTML
}

/** Pure regex fallback used only in headless Node unit tests where DOMParser is unavailable. */
function cleanHtmlFallback(html, { stripInlineColors, resolveEntity, resolveImageSrc }) {
  let out = String(html)
    .replace(/<(script|style|form|object|embed)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+(?:bgcolor|color|face)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')

  out = out.replace(/<a\b[^>]*\bdata-entity-id\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, id, text) => {
    const target = resolveEntity(id)
    const label = text.replace(/<[^>]+>/g, '').trim() || target?.name || '—'
    return target
      ? `<span class="dw-mention" role="button" tabindex="0" data-dw-entity="${escapeHtml(target.id)}">${escapeHtml(label)}</span>`
      : `<span class="dw-mention-plain">${escapeHtml(label)}</span>`
  })

  out = out.replace(/<img\b([^>]*)>/gi, (_, attrs) => {
    let cleanedAttrs = attrs
      .replace(/\s+(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*'|\d+)/gi, '')
    const m = cleanedAttrs.match(/\bdata-image-id\s*=\s*["']([^"']+)["']/i)
    if (m) {
      const src = resolveImageSrc(m[1])
      cleanedAttrs = cleanedAttrs.replace(/\s+src\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
      if (src) cleanedAttrs += ` src="${escapeHtml(src)}" data-dw-zoom="${escapeHtml(src)}"`
      else cleanedAttrs += ` data-dw-pending-img="${escapeHtml(m[1])}"`
    }
    return `<img${cleanedAttrs}>`
  })

  out = out.replace(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (full, d1, d2) => {
    const raw = d1 ?? d2 ?? ''
    const c = cleanInlineStyle(raw, { stripColors: stripInlineColors, isWikiImg: false })
    return c ? `style="${escapeHtml(c)}"` : ''
  })

  return out
}

/** Converts HTML to flat plain text for search indexing. */
export function htmlToPlainText(html) {
  if (!html) return ''
  return String(html)
    .replace(/<(script|style|iframe)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim()
}
