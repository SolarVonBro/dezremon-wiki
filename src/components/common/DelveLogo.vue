<script setup lang="ts">
// Theme-aware Delve brand mark / full lockup derived from the official logo.
// Automatically switches between dark-ink rings (light theme) and warm-alabaster rings (dark & world themes).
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

<style>
/* Unscoped intentionally so Vite/LightningCSS preserves root theme ancestor selectors accurately. */
.delve-logo { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
.delve-logo .dl-img { width: 100%; height: 100%; object-fit: contain; display: block; }
.delve-logo .dl-dark { display: none; }

html[data-theme='dark'] .delve-logo .dl-light,
[data-wtheme] .delve-logo .dl-light { display: none; }
html[data-theme='dark'] .delve-logo .dl-dark,
[data-wtheme] .delve-logo .dl-dark { display: block; }

@media (prefers-color-scheme: dark) {
  html:not([data-theme='light']) .delve-logo .dl-light { display: none; }
  html:not([data-theme='light']) .delve-logo .dl-dark { display: block; }
}
</style>
