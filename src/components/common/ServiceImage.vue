<script setup lang="ts">
// Renders a public service-level image (`svc_...` stored in serviceImages / serviceImageChunks) with optional crop.
import { computed, ref, watch } from 'vue'
import { imageUrl, isServiceImageId, peekImageUrl } from '@/data/images'
import { cropStyle, isZoomedCrop, type ImageCrop } from '@/data/crop'

const props = withDefaults(defineProps<{
  imageId: string | null | undefined
  variant?: 'thumb' | 'full'
  crop?: ImageCrop | null
  alt?: string
}>(), { variant: 'full', crop: null, alt: '' })

const url = ref<string | null>(null)
const style = computed(() => cropStyle(props.crop))
const effectiveVariant = computed<'thumb' | 'full'>(() => (props.variant === 'full' || isZoomedCrop(props.crop) ? 'full' : 'thumb'))

let req = 0
watch([() => props.imageId, effectiveVariant], async ([id, variant]) => {
  const token = ++req
  if (!isServiceImageId(id)) { url.value = null; return }
  const cached = peekImageUrl('__service__', id, variant)
  if (cached) { url.value = cached; return }
  if (variant === 'full') {
    const thumb = peekImageUrl('__service__', id, 'thumb')
    if (thumb) url.value = thumb
  }
  try {
    const next = await imageUrl(null, id, variant)
    if (token === req) url.value = next
  } catch {
    if (token === req) url.value = null
  }
}, { immediate: true })
</script>

<template>
  <img v-if="url" :src="url" :alt="alt" :style="style" loading="lazy" draggable="false" />
  <slot v-else />
</template>
