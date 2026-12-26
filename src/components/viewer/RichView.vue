<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { sanitize } from '@/data/html'
import { imageUrl } from '@/data/images'
import { useWorld } from '@/stores/world'
import { typeDef } from '@/model/entityTypes'
import { escapeHtml, slugify } from '@/data/util'
import { showPreview, hidePreview } from './preview'
import { openLightbox } from './lightbox'
import type { Heading } from './types'

const props = defineProps<{ html: string }>()
const emit = defineEmits<{ headings: [h: Heading[]] }>()
const world = useWorld()
const router = useRouter()
const root = ref<HTMLElement | null>(null)

/**
 * Updates @mention links in place whenever `world.entities` changes, WITHOUT wiping `el.innerHTML`
 * or touching images/spoilers/headings (so reactions, comments, and edits elsewhere never flash the page).
 */
function syncMentions() {
  const el = root.value
  if (!el) return
  el.querySelectorAll<HTMLElement>('[data-entity-id]').forEach((node) => {
    const id = node.getAttribute('data-entity-id')
    if (!id) return
    const e = world.get(id)
    if (!e) {
      if (node.tagName === 'A') {
        const span = document.createElement('span')
        span.setAttribute('data-entity-id', id)
        if (node.hasAttribute('data-label')) span.setAttribute('data-label', node.getAttribute('data-label') ?? '')
        span.className = 'mention mention-missing'
        span.textContent = node.textContent ?? ''
        span.title = 'Статья недоступна или удалена'
        node.replaceWith(span)
      }
      return
    }
    let a: HTMLAnchorElement
    if (node.tagName !== 'A') {
      a = document.createElement('a')
      a.setAttribute('data-entity-id', id)
      if (node.hasAttribute('data-label')) a.setAttribute('data-label', node.getAttribute('data-label') ?? '')
      a.textContent = node.textContent ?? ''
      node.replaceWith(a)
    } else {
      a = node as HTMLAnchorElement
    }
    const nextName = a.hasAttribute('data-label') ? (a.textContent ?? e.name) : e.name
    if (a.textContent !== nextName) a.textContent = nextName
    const nextHref = router.resolve({ name: 'entity', params: { wid: world.wid!, eid: id } }).href
    if (a.getAttribute('href') !== nextHref) a.href = nextHref
    a.classList.add('mention')
    a.classList.remove('mention-missing')
    a.style.setProperty('--mention-color', typeDef(e.type).color)
    a.removeAttribute('target')
    a.removeAttribute('title')
  })
}

async function render() {
  const el = root.value
  if (!el) return
  el.innerHTML = sanitize(props.html || '')
  await nextTick()
  syncMentions()
  // images
  el.querySelectorAll<HTMLImageElement>('img[data-image-id]').forEach((img) => {
    const id = img.getAttribute('data-image-id')!
    img.loading = 'lazy'
    img.classList.add('img-loading')
    imageUrl(world.access, id).then((u) => { img.src = u; img.classList.remove('img-loading') })
      .catch(() => { img.classList.remove('img-loading'); img.classList.add('img-broken'); img.alt = img.alt || 'Изображение недоступно' })
  })
  // wide tables scroll sideways instead of stretching the page (the editor has its own .tableWrapper)
  el.querySelectorAll<HTMLTableElement>('table').forEach((t) => {
    if (t.parentElement?.classList.contains('table-scroll')) return
    const w = document.createElement('div')
    w.className = 'table-scroll'
    t.replaceWith(w)
    w.appendChild(t)
  })
  // heading anchors for the table of contents
  const used = new Set<string>()
  const hs: Heading[] = []
  el.querySelectorAll<HTMLElement>('h1, h2, h3, h4').forEach((h) => {
    let id = 'h-' + slugify(h.textContent ?? '')
    while (used.has(id)) id += '-1'
    used.add(id)
    h.id = id
    hs.push({ id, text: h.textContent ?? '', level: Number(h.tagName[1]) })
  })
  emit('headings', hs)
}

watch(() => props.html, () => { void render() }, { flush: 'post' })
watch(() => world.entities, () => { syncMentions() }, { flush: 'post' })
watch(root, (r) => { if (r) void render() })

function onClick(e: MouseEvent) {
  const t = e.target as HTMLElement
  const a = t.closest('a[data-entity-id]') as HTMLAnchorElement | null
  if (a && !e.ctrlKey && !e.metaKey && e.button === 0) {
    e.preventDefault()
    hidePreview()
    void router.push({ name: 'entity', params: { wid: world.wid!, eid: a.getAttribute('data-entity-id')! } })
    return
  }
  if (t.tagName === 'IMG' && !t.closest('a')) {
    const imgs = [...(root.value?.querySelectorAll<HTMLImageElement>('img') ?? [])].filter((i) => i.src)
    openLightbox(imgs.map((i) => ({ src: i.src, caption: i.closest('.wiki-img')?.querySelector('.wiki-img-cap')?.textContent || i.alt })), imgs.indexOf(t as HTMLImageElement))
  }
}
let hoverTimer: ReturnType<typeof setTimeout> | null = null
function onOver(e: MouseEvent) {
  const a = (e.target as HTMLElement).closest('a[data-entity-id]') as HTMLElement | null
  if (!a) return
  if (hoverTimer) clearTimeout(hoverTimer)
  hoverTimer = setTimeout(() => showPreview(a, a.getAttribute('data-entity-id')!), 350)
}
function onOut(e: MouseEvent) {
  const a = (e.target as HTMLElement).closest('a[data-entity-id]')
  if (!a) return
  if (hoverTimer) clearTimeout(hoverTimer)
  hidePreview(250)
}
onBeforeUnmount(() => { if (hoverTimer) clearTimeout(hoverTimer); hidePreview() })
defineExpose({ escapeHtml })
</script>

<template>
  <div ref="root" class="prose wiki-view" @click="onClick" @mouseover="onOver" @mouseout="onOut" />
</template>
