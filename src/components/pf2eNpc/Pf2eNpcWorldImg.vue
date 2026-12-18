<script setup lang="ts">
import { ref, watch } from 'vue'
import { imageUrl, peekImageUrl } from '@/data/images'

const props = withDefaults(
  defineProps<{
    wid: string
    uid: string
    imageId: string | null | undefined
    variant?: 'thumb' | 'full'
    alt?: string
  }>(),
  { variant: 'thumb', alt: '' },
)

const url = ref<string | null>(null)
let req = 0

watch(
  [() => props.wid, () => props.imageId, () => props.variant],
  async ([wid, id, variant]) => {
    const tok = ++req
    if (!wid || !id) {
      url.value = null
      return
    }
    const cached = peekImageUrl(wid, id, variant)
    if (cached) {
      url.value = cached
      return
    }
    try {
      const next = await imageUrl({ wid, uid: props.uid, role: 'owner' }, id, variant)
      if (tok === req) url.value = next
    } catch {
      if (tok === req) url.value = null
    }
  },
  { immediate: true },
)
</script>

<template>
  <img v-if="url" :src="url" :alt="alt" loading="lazy" draggable="false" />
  <slot v-else />
</template>
