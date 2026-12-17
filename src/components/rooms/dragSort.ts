// Drag-and-drop reordering of a vertical list with the mouse and on touch screens (pointer events; HTML5 drag and
// drop does not work on phones). Rows carry `data-sort-row`, the grip carries `data-drag-handle`; put
// @pointerdown="onPointerDown" on the list. Supports both window scrolling and independently scrollable lists
// (overflow-y: auto). On release onDrop(from, to) is called with splice-style indexes.
import { onBeforeUnmount } from 'vue'

interface DragState {
  rows: HTMLElement[]
  scroller: HTMLElement | null
  fixed: boolean
  from: number
  to: number
  startY: number
  clientY: number
  mids: number[]
  step: number
  handle: HTMLElement
  pointerId: number
  scroll: ReturnType<typeof setInterval>
}

function findScrollContainer(el: HTMLElement): HTMLElement | null {
  let cur: HTMLElement | null = el
  while (cur && cur !== document.body && cur !== document.documentElement) {
    const oy = getComputedStyle(cur).overflowY
    if ((oy === 'auto' || oy === 'scroll') && cur.scrollHeight > cur.clientHeight + 1) return cur
    cur = cur.parentElement
  }
  return null
}

function isInsideFixed(el: HTMLElement): boolean {
  let cur: HTMLElement | null = el
  while (cur && cur !== document.body && cur !== document.documentElement) {
    if (getComputedStyle(cur).position === 'fixed') return true
    cur = cur.parentElement
  }
  return false
}

const scrollOffset = (scroller: HTMLElement | null, fixed: boolean) =>
  (fixed ? 0 : window.scrollY) + (scroller ? scroller.scrollTop : 0)

export function useDragSort(onDrop: (from: number, to: number) => void) {
  let st: DragState | null = null

  function update() {
    if (!st) return
    const dy = st.clientY + scrollOffset(st.scroller, st.fixed) - st.startY
    st.rows[st.from].style.transform = `translateY(${dy}px)`
    const center = st.mids[st.from] + dy
    let to = st.from
    while (to < st.rows.length - 1 && center > st.mids[to + 1]) to++
    while (to > 0 && center < st.mids[to - 1]) to--
    st.to = to
    st.rows.forEach((r, i) => {
      if (i === st!.from) return
      const shift = st!.from < to && i > st!.from && i <= to ? -st!.step : st!.from > to && i >= to && i < st!.from ? st!.step : 0
      r.style.transform = shift ? `translateY(${shift}px)` : ''
    })
  }
  function onMove(e: PointerEvent) {
    if (!st || e.pointerId !== st.pointerId) return
    e.preventDefault()
    st.clientY = e.clientY
    update()
  }
  function finish(commit: boolean) {
    if (!st) return
    const s = st
    st = null
    clearInterval(s.scroll)
    s.handle.removeEventListener('pointermove', onMove)
    s.handle.removeEventListener('pointerup', onUp)
    s.handle.removeEventListener('pointercancel', onCancel)
    try { s.handle.releasePointerCapture(s.pointerId) } catch { /* already released */ }
    s.rows.forEach((r) => { r.style.transform = ''; r.classList.remove('sort-dragging', 'sort-moving') })
    if (commit && s.to !== s.from) onDrop(s.from, s.to)
  }
  const onUp = () => finish(true)
  const onCancel = () => finish(false)

  function onPointerDown(e: PointerEvent) {
    const handle = (e.target as HTMLElement).closest<HTMLElement>('[data-drag-handle]')
    if (!handle || (e.pointerType === 'mouse' && e.button !== 0) || st) return
    const row = handle.closest<HTMLElement>('[data-sort-row]')
    const list = row?.parentElement
    if (!row || !list) return
    const rows = [...list.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el.hasAttribute('data-sort-row'))
    const from = rows.indexOf(row)
    if (from < 0 || rows.length < 2) return
    e.preventDefault()
    const scroller = findScrollContainer(list)
    const fixed = isInsideFixed(list)
    const rects = rows.map((r) => r.getBoundingClientRect())
    const gap = rects.length > 1 ? Math.max(0, (from < rects.length - 1 ? rects[from + 1].top - rects[from].bottom : rects[from].top - rects[from - 1].bottom)) : 0
    const off = scrollOffset(scroller, fixed)
    handle.setPointerCapture(e.pointerId)
    st = {
      rows, scroller, fixed, from, to: from, startY: e.clientY + off, clientY: e.clientY,
      mids: rects.map((r) => r.top + off + r.height / 2), step: rects[from].height + gap, handle, pointerId: e.pointerId,
      // keep scrolling the list (or page, unless inside a fixed popover) while the pointer rests near the top/bottom edge
      scroll: setInterval(() => {
        if (!st) return
        if (st.scroller) {
          const box = st.scroller.getBoundingClientRect()
          const edge = Math.min(54, box.height / 4)
          const v = st.clientY < box.top + edge ? -Math.ceil((box.top + edge - st.clientY) / 5)
            : st.clientY > box.bottom - edge ? Math.ceil((st.clientY - (box.bottom - edge)) / 5) : 0
          if (v) {
            const prev = st.scroller.scrollTop
            st.scroller.scrollTop += v
            if (st.scroller.scrollTop !== prev) update()
          }
        } else if (!st.fixed) {
          const edge = 70
          const v = st.clientY < edge ? -Math.ceil((edge - st.clientY) / 5) : st.clientY > window.innerHeight - edge ? Math.ceil((st.clientY - window.innerHeight + edge) / 5) : 0
          if (v) { window.scrollBy(0, v); update() }
        }
      }, 16),
    }
    row.classList.add('sort-dragging')
    rows.forEach((r, i) => { if (i !== from) r.classList.add('sort-moving') })
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onUp)
    handle.addEventListener('pointercancel', onCancel)
  }

  onBeforeUnmount(() => finish(false))
  return { onPointerDown }
}
