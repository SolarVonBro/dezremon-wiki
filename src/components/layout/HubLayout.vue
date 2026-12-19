<script setup lang="ts">
// Top-level Delve shell (home, worlds, campaigns, music rooms, tools, profiles, admin panel).
import { useRoute } from 'vue-router'
import AppBar from './AppBar.vue'
import BanBanner from './BanBanner.vue'

const route = useRoute()
</script>

<template>
  <div class="hub">
    <div class="hub-bg" aria-hidden="true" />
    <AppBar />
    <BanBanner />
    <div class="hub-body">
      <RouterView v-slot="{ Component }">
        <component :is="Component" :key="String(route.name) + (route.params.cid ?? route.params.rid ?? route.params.id ?? '')" />
      </RouterView>
    </div>
  </div>
</template>

<style scoped>
.hub {
  position: relative;
  min-height: 100vh;
  background: var(--bg);
  isolation: isolate;
}
.hub-bg {
  position: fixed;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  background:
    radial-gradient(760px 440px at 14% -6%, color-mix(in srgb, var(--brand-gold, var(--accent)) 14%, transparent), transparent 64%),
    radial-gradient(640px 480px at 88% 12%, color-mix(in srgb, var(--brand-navy, #132039) 14%, transparent), transparent 65%),
    radial-gradient(600px 420px at 50% 105%, color-mix(in srgb, var(--brand-gold, var(--accent)) 7%, transparent), transparent 65%);
}
.hub-body { position: relative; z-index: 1; }
</style>
