// Lightweight pure-TypeScript HTML parser & tree helpers (no DOM / browser dependency).
// Used by the Fandom Wiki importer so both the browser and Node unit tests execute identical parsing logic,
// including transparent parsing of <noscript> blocks (where Fandom places non-lazy <img> fallbacks).

export interface HtmlText {
  kind: 'text'
  value: string
  parent: HtmlEl | null
}

export interface HtmlEl {
  kind: 'el'
  tag: string
  attrs: Record<string, string>
  children: HtmlNode[]
  parent: HtmlEl | null
}

export type HtmlNode = HtmlText | HtmlEl

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
])

const RAW_TEXT_TAGS = new Set(['script', 'style'])

const BLOCK_CLOSES_P = new Set([
  'address', 'article', 'aside', 'blockquote', 'details', 'dialog', 'dd', 'div', 'dl', 'dt', 'fieldset', 'figcaption',
  'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'li', 'main', 'nav', 'ol',
  'p', 'pre', 'section', 'table', 'ul',
])

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  laquo: '«', raquo: '»', hellip: '…', bull: '•', middot: '·', copy: '©',
  reg: '®', trade: '™', times: '×', divide: '÷', plusmn: '±', deg: '°',
  sect: '§', para: '¶', shy: '', zwj: '\u200d', zwnj: '\u200c',
}

export function decodeHtmlEntities(s: string): string {
  if (!s || !s.includes('&')) return s
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10)
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole
      try { return String.fromCodePoint(code) } catch { return whole }
    }
    const hit = NAMED_ENTITIES[body.toLowerCase()]
    return hit !== undefined ? hit : whole
  })
}

export function escapeHtmlText(s: string): string {
  return s.replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'))
}

export function escapeHtmlAttr(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

export function createEl(tag: string, attrs: Record<string, string> = {}, children: HtmlNode[] = []): HtmlEl {
  const el: HtmlEl = { kind: 'el', tag: tag.toLowerCase(), attrs, children: [], parent: null }
  for (const ch of children) appendChild(el, ch)
  return el
}

export function createText(value: string): HtmlText {
  return { kind: 'text', value, parent: null }
}

export function appendChild(parent: HtmlEl, child: HtmlNode): void {
  if (child.parent) removeNode(child)
  child.parent = parent
  parent.children.push(child)
}

export function removeNode(node: HtmlNode): void {
  const p = node.parent
  if (!p) return
  const i = p.children.indexOf(node)
  if (i >= 0) p.children.splice(i, 1)
  node.parent = null
}

export function replaceNode(oldNode: HtmlNode, replacements: HtmlNode[]): void {
  const p = oldNode.parent
  if (!p) return
  const i = p.children.indexOf(oldNode)
  if (i < 0) return
  oldNode.parent = null
  const attached: HtmlNode[] = []
  for (const r of replacements) {
    if (r.parent) removeNode(r)
    r.parent = p
    attached.push(r)
  }
  p.children.splice(i, 1, ...attached)
}

export function parseHtmlFragment(html: string): HtmlEl {
  const root = createEl('root')
  if (!html) return root
  const stack: HtmlEl[] = [root]
  const top = () => stack[stack.length - 1]
  const len = html.length
  let i = 0

  const pushText = (raw: string) => {
    if (!raw) return
    const val = decodeHtmlEntities(raw)
    if (!val) return
    const cur = top()
    const prev = cur.children[cur.children.length - 1]
    if (prev && prev.kind === 'text') prev.value += val
    else appendChild(cur, createText(val))
  }

  const closeTag = (name: string) => {
    for (let idx = stack.length - 1; idx >= 1; idx--) {
      if (stack[idx].tag === name) {
        stack.length = idx
        return
      }
      // Don't cross table boundaries when closing inline/list tags
      if ((name !== 'table' && name !== 'tbody' && name !== 'thead' && name !== 'tfoot') && stack[idx].tag === 'table') {
        break
      }
    }
  }

  const autoCloseBefore = (nextTag: string) => {
    const cur = top().tag
    if (cur === 'p' && BLOCK_CLOSES_P.has(nextTag)) { stack.pop(); return }
    if (cur === 'li' && nextTag === 'li') { stack.pop(); return }
    if ((cur === 'dt' || cur === 'dd') && (nextTag === 'dt' || nextTag === 'dd')) { stack.pop(); return }
    if ((cur === 'td' || cur === 'th') && (nextTag === 'td' || nextTag === 'th' || nextTag === 'tr')) {
      stack.pop()
      if (nextTag === 'tr' && top().tag === 'tr') stack.pop()
      return
    }
    if (cur === 'tr' && nextTag === 'tr') { stack.pop(); return }
  }

  while (i < len) {
    const lt = html.indexOf('<', i)
    if (lt < 0) { pushText(html.slice(i)); break }
    if (lt > i) pushText(html.slice(i, lt))

    // Comment <!-- ... -->
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4)
      i = end < 0 ? len : end + 3
      continue
    }
    // Doctype / CDATA / processing instruction <! ... > or <? ... >
    if (html[lt + 1] === '!' || html[lt + 1] === '?') {
      const end = html.indexOf('>', lt + 2)
      i = end < 0 ? len : end + 1
      continue
    }

    // Closing tag </name>
    if (html[lt + 1] === '/') {
      const m = /^<\/([a-zA-Z][a-zA-Z0-9:-]*)\s*>/.exec(html.slice(lt, lt + 128))
      if (m) {
        closeTag(m[1].toLowerCase())
        i = lt + m[0].length
        continue
      }
      const end = html.indexOf('>', lt + 2)
      i = end < 0 ? len : end + 1
      continue
    }

    // Opening tag <name ...>
    const nameMatch = /^<([a-zA-Z][a-zA-Z0-9:-]*)/.exec(html.slice(lt, lt + 96))
    if (!nameMatch) {
      pushText('<')
      i = lt + 1
      continue
    }

    const tag = nameMatch[1].toLowerCase()
    let pos = lt + nameMatch[0].length
    const attrs: Record<string, string> = {}
    let selfClosing = false

    while (pos < len) {
      while (pos < len && /\s/.test(html[pos])) pos++
      if (pos >= len) break
      if (html[pos] === '>') { pos++; break }
      if (html[pos] === '/' && html[pos + 1] === '>') { selfClosing = true; pos += 2; break }

      const aStart = pos
      while (pos < len && !/[\s=/>]/.test(html[pos])) pos++
      const aName = html.slice(aStart, pos).toLowerCase()
      if (!aName) { pos++; continue }

      while (pos < len && /\s/.test(html[pos])) pos++
      let aVal = ''
      if (html[pos] === '=') {
        pos++
        while (pos < len && /\s/.test(html[pos])) pos++
        const q = html[pos]
        if (q === '"' || q === "'") {
          pos++
          const vStart = pos
          const qEnd = html.indexOf(q, pos)
          if (qEnd < 0) { aVal = decodeHtmlEntities(html.slice(vStart)); pos = len }
          else { aVal = decodeHtmlEntities(html.slice(vStart, qEnd)); pos = qEnd + 1 }
        } else {
          const vStart = pos
          while (pos < len && !/[\s>]/.test(html[pos])) pos++
          aVal = decodeHtmlEntities(html.slice(vStart, pos))
        }
      }
      attrs[aName] = aVal
    }

    i = pos

    // Raw text tags (<script>, <style>) — skip contents up to closing tag
    if (RAW_TEXT_TAGS.has(tag) && !selfClosing) {
      const closeRe = new RegExp(`</${tag}\\s*>`, 'i')
      const m = closeRe.exec(html.slice(i))
      i = m ? i + m.index + m[0].length : len
      continue
    }

    autoCloseBefore(tag)
    const el = createEl(tag, attrs)
    appendChild(top(), el)
    if (!selfClosing && !VOID_TAGS.has(tag)) stack.push(el)
  }

  return root
}

// ---------- Tree querying & serialization ----------

export function attr(el: HtmlEl, name: string): string {
  return el.attrs[name.toLowerCase()] ?? ''
}

export function classList(el: HtmlEl): string[] {
  const c = el.attrs.class
  return c ? c.trim().split(/\s+/).filter(Boolean) : []
}

export function hasClass(el: HtmlEl, cls: string): boolean {
  const c = el.attrs.class
  if (!c) return false
  return (` ${c} `).includes(` ${cls} `)
}

export function walkElements(node: HtmlNode, visitor: (el: HtmlEl) => boolean | void): void {
  if (node.kind !== 'el') return
  if (visitor(node) === false) return
  for (const ch of [...node.children]) walkElements(ch, visitor)
}

export function findAll(root: HtmlNode, pred: (el: HtmlEl) => boolean): HtmlEl[] {
  const out: HtmlEl[] = []
  walkElements(root, (el) => { if (el !== root && pred(el)) out.push(el) })
  return out
}

export function findFirst(root: HtmlNode, pred: (el: HtmlEl) => boolean): HtmlEl | null {
  let found: HtmlEl | null = null
  const visit = (n: HtmlNode) => {
    if (found || n.kind !== 'el') return
    if (n !== root && pred(n)) { found = n; return }
    for (const ch of n.children) { visit(ch); if (found) return }
  }
  visit(root)
  return found
}

export function closest(el: HtmlEl | null, pred: (e: HtmlEl) => boolean): HtmlEl | null {
  let cur: HtmlEl | null = el
  while (cur) {
    if (pred(cur)) return cur
    cur = cur.parent
  }
  return null
}

/** Plain text content of a node. If `preserveBreaks` is true, `<br>`, `<li>`, `<p>`, `<div>` produce `\n`. */
export function textContent(node: HtmlNode, preserveBreaks = false): string {
  if (node.kind === 'text') return node.value
  if (node.tag === 'br') return preserveBreaks ? '\n' : ' '
  const parts: string[] = []
  for (const ch of node.children) {
    parts.push(textContent(ch, preserveBreaks))
  }
  let s = parts.join('')
  if (preserveBreaks && ['p', 'div', 'li', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'dd', 'dt', 'blockquote'].includes(node.tag)) {
    s = `\n${s}\n`
  }
  return s
}

export function normalizedText(node: HtmlNode): string {
  return textContent(node, false).replace(/\s+/g, ' ').trim()
}

export function serializeChildren(el: HtmlEl): string {
  return el.children.map(serializeNode).join('')
}

export function serializeNode(node: HtmlNode): string {
  if (node.kind === 'text') return escapeHtmlText(node.value)
  if (node.tag === 'root') return serializeChildren(node)
  const attrStr = Object.entries(node.attrs)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => (v === '' && (k === 'open' || k === 'disabled') ? ` ${k}` : ` ${k}="${escapeHtmlAttr(v)}"`))
    .join('')
  if (VOID_TAGS.has(node.tag)) return `<${node.tag}${attrStr}>`
  return `<${node.tag}${attrStr}>${serializeChildren(node)}</${node.tag}>`
}
