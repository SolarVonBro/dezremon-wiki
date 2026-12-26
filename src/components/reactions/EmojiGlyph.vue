<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useEmojis } from '@/stores/emojis'
import { twemojiSpriteStyle } from '@/data/twemojiSprite'

const props = withDefaults(defineProps<{
  emojiKey: string
  size?: number
}>(), { size: 18 })

const store = useEmojis()
const info = computed(() => store.resolve(props.emojiKey))
const sprite = computed(() =>
  info.value.kind === 'unicode' ? twemojiSpriteStyle(props.emojiKey.slice(2).toLowerCase(), props.size) : null,
)
const imgFailed = ref(false)
watch(() => [props.emojiKey, info.value.src], () => { imgFailed.value = false })
</script>

<template>
  <span
    class="eg"
    :class="{ 'eg-missing': info.missing }"
    :style="{ width: size + 'px', height: size + 'px', fontSize: Math.round(size * 0.86) + 'px' }"
    :aria-label="info.title"
  >
    <span v-if="sprite" class="eg-sp" :style="sprite" aria-hidden="true" />
    <img
      v-else-if="info.src && !imgFailed"
      :src="info.src"
      :alt="info.fallback"
      class="eg-img"
      draggable="false"
      loading="lazy"
      decoding="async"
      @error="imgFailed = true"
    />
    <span v-else class="eg-fb">{{ info.fallback }}</span>
  </span>
</template>

<style scoped>
.eg {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  vertical-align: middle;
  line-height: 1;
  user-select: none;
}
.eg-sp {
  display: block;
  flex-shrink: 0;
}
.eg-img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}
.eg-fb {
  line-height: 1;
  text-align: center;
  overflow: hidden;
}
.eg-missing {
  opacity: 0.55;
}
</style>
