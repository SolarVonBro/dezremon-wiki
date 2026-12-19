<script setup lang="ts">
// Theme-aware Delve brand mark / full lockup derived from the official logo.
// Automatically switches between midnight-navy rings (light theme) and starlight-ivory rings (dark & world themes) via CSS.
const props = withDefaults(defineProps<{
  variant?: 'mark' | 'full'
  alt?: string
}>(), {
  variant: 'mark',
  alt: 'Delve',
})

const base = import.meta.env.BASE_URL
const lightSrc = props.variant === 'full' ? base + 'logo-full.png' : base + 'logo-mark.png'
const darkSrc = props.variant === 'full' ? base + 'logo-full-dark.png' : base + 'logo-mark-dark.png'
</script>

<template>
  <span class="delve-logo" :class="`is-${variant}`">
    <img class="dl-img dl-light" :src="lightSrc" :alt="alt" draggable="false" />
    <img class="dl-img dl-dark" :src="darkSrc" :alt="alt" draggable="false" />
  </span>
</template>

<style scoped>
.delve-logo { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
.dl-img { width: 100%; height: 100%; object-fit: contain; display: block; }
.dl-dark { display: none; }

:global(:root[data-theme='dark']) .dl-light,
:global(:root[data-wtheme]) .dl-light { display: none; }
:global(:root[data-theme='dark']) .dl-dark,
:global(:root[data-wtheme]) .dl-dark { display: block; }

@media (prefers-color-scheme: dark) {
  :global(:root:not([data-theme='light'])) .dl-light { display: none; }
  :global(:root:not([data-theme='light'])) .dl-dark { display: block; }
}
</style>
