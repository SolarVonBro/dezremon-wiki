<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from 'vue'
import { autoUpdate, computePosition, flip, hide, offset, shift } from '@floating-ui/dom'

const props = withDefaults(defineProps<{ placement?: 'bottom-start' | 'bottom-end' | 'bottom' | 'top-start' | 'right-start'; keepOpen?: boolean; disabled?: boolean }>(), { placement: 'bottom-start' })
const open = ref(false)
const placed = ref(false)
const trigger = ref<HTMLElement | null>(null)
const panel = ref<HTMLElement | null>(null)
let stopAuto: (() => void) | null = null

async function place() {
  const trig = trigger.value
  const pan = panel.value
  if (!open.value || !trig || !pan) return

  const rect = trig.getBoundingClientRect()
  if ((rect.width === 0 && rect.height === 0) || rect.bottom <= 0 || rect.top >= window.innerHeight || rect.right <= 0 || rect.left >= window.innerWidth) {
    close()
    return
  }
  // If the trigger lives in page content and scrolled completely behind the sticky top bar, close instead of floating detached.
  if (!trig.closest('.topbar')) {
    const bar = document.querySelector<HTMLElement>('.topbar')
    if (bar) {
      const barRect = bar.getBoundingClientRect()
      if (barRect.bottom > 0 && rect.bottom <= barRect.bottom) {
        close()
        return
      }
    }
  }

  const { x, y, middlewareData } = await computePosition(trig, pan, {
    placement: props.placement,
    strategy: 'fixed',
    middleware: [offset(4), flip({ padding: 8 }), shift({ padding: 8 }), hide()],
  })
  if (!open.value || !panel.value) return
  if (middlewareData.hide?.referenceHidden) {
    close()
    return
  }
  Object.assign(panel.value.style, { left: `${x}px`, top: `${y}px` })
  placed.value = true
}

function onDoc(e: MouseEvent) {
  const t = e.target as Node
  if (trigger.value?.contains(t) || panel.value?.contains(t)) return
  close()
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') close()
}

async function toggle() {
  if (props.disabled) return
  if (open.value) return close()
  placed.value = false
  open.value = true
  await nextTick()
  if (!open.value || !trigger.value || !panel.value) return
  stopAuto = autoUpdate(trigger.value, panel.value, () => { void place() })
  document.addEventListener('mousedown', onDoc, true)
  document.addEventListener('keydown', onKey)
}

function close() {
  if (!open.value && !stopAuto) return
  open.value = false
  placed.value = false
  stopAuto?.()
  stopAuto = null
  document.removeEventListener('mousedown', onDoc, true)
  document.removeEventListener('keydown', onKey)
}

function onPanelClick() { if (!props.keepOpen) close() }
onBeforeUnmount(close)
defineExpose({ close, open: toggle })
</script>

<template>
  <span ref="trigger" class="dd-trigger" @click="toggle" @mousedown.prevent>
    <slot name="trigger" :open="open" />
  </span>
  <Teleport to="body">
    <div v-if="open" ref="panel" class="dd-panel" :style="{ visibility: placed ? 'visible' : 'hidden' }" @click="onPanelClick">
      <slot :close="close" />
    </div>
  </Teleport>
</template>
