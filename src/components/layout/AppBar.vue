<script setup lang="ts">
// Global top bar for Delve — used on hub pages and inside worlds alike.
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSession } from '@/stores/session'
import { isServiceAdmin } from '@/data/admin'
import { APP_VERSION } from '@/data/changelog'
import DelveLogo from '@/components/common/DelveLogo.vue'
import Icon from '@/components/common/Icon.vue'
import ChangelogModal from '@/components/common/ChangelogModal.vue'
import UserMenu from './UserMenu.vue'

const props = withDefaults(defineProps<{ inWorld?: boolean }>(), { inWorld: false })
const emit = defineEmits<{ menu: [] }>()
const route = useRoute()
const router = useRouter()
const session = useSession()
const changelogOpen = ref(false)

const isAdmin = computed(() => isServiceAdmin(session.user?.uid))

type Section = 'worlds' | 'campaigns' | 'rooms' | 'tools' | 'admin'
const section = computed<Section | null>(() => {
  const n = String(route.name ?? '')
  if (props.inWorld || n === 'worlds') return 'worlds'
  if (n === 'campaigns' || n === 'campaign' || n === 'campaignJoin') return 'campaigns'
  if (n === 'rooms' || n === 'room') return 'rooms'
  if (n === 'tools' || n.startsWith('tool')) return 'tools'
  if (n === 'admin') return 'admin'
  return null
})
const sections = computed(() => [
  { key: 'worlds', label: 'Миры', icon: 'globe', to: { name: 'worlds' } },
  { key: 'campaigns', label: 'Игры', icon: 'swords', to: { name: 'campaigns' } },
  ...(session.user && router.hasRoute('rooms') ? [{ key: 'rooms', label: 'Комнаты', icon: 'headphones', to: { name: 'rooms' } }] : []),
  { key: 'tools', label: 'Инструменты', icon: 'wrench', to: { name: 'tools' } },
])
</script>

<template>
  <header class="topbar app-bar" :class="{ 'in-world': inWorld }">
    <button v-if="inWorld" class="icon-btn mobile-only" title="Меню мира" @click="emit('menu')"><Icon name="menu" /></button>
    <RouterLink :to="{ name: 'home' }" class="ab-brand" title="Delve — главная">
      <DelveLogo variant="mark" class="ab-logo" />
      <span class="ab-brand-text">DELVE</span>
    </RouterLink>

    <!-- active-class off: section is decided by `section` (a world page belongs to «Миры») -->
    <nav class="app-nav" aria-label="Разделы">
      <RouterLink v-for="s in sections" :key="s.key" :to="s.to" :class="{ on: section === s.key }" :title="s.label" active-class="" exact-active-class="">
        <Icon :name="s.icon" :size="16" /><span class="ab-label">{{ s.label }}</span>
      </RouterLink>
    </nav>

    <template v-if="inWorld">
      <span class="ab-sep" />
      <slot name="context" />
    </template>
    <span v-else class="grow" />

    <slot name="actions" />

    <button type="button" class="ab-ver" :title="'Delve v' + APP_VERSION + ' — история изменений'" @click="changelogOpen = true">v{{ APP_VERSION }}</button>

    <RouterLink
      v-if="isAdmin"
      :to="{ name: 'admin' }"
      class="ab-admin"
      :class="{ on: section === 'admin' }"
      title="Админ-панель"
      active-class=""
      exact-active-class=""
    >
      <Icon name="shield-check" :size="15" />
      <span class="ab-admin-label">Админ-панель</span>
    </RouterLink>

    <UserMenu v-if="session.user" />
    <RouterLink v-else-if="session.ready" class="btn btn-primary btn-sm" :to="{ name: 'login', query: { next: route.fullPath } }"><Icon name="log-in" :size="15" /> Войти</RouterLink>
    <ChangelogModal v-if="changelogOpen" @close="changelogOpen = false" />
  </header>
</template>

<style scoped>
.app-bar { gap: 8px; }
.ab-brand {
  display: flex; align-items: center; gap: 9px; flex-shrink: 0;
  color: var(--text); text-decoration: none !important; white-space: nowrap;
}
.ab-logo { width: 32px; height: 32px; transition: transform .18s ease; }
.ab-brand:hover .ab-logo { transform: scale(1.06); }
.ab-brand-text {
  font: 700 20px/1 var(--font-brand, var(--font-head));
  letter-spacing: .16em;
}
/* inside a world the brand matches the sidebar width so nav aligns with the page column */
.in-world .ab-brand { width: calc(var(--sidebar-w) - 28px); }

.app-nav { display: flex; align-items: center; gap: 2px; min-width: 0; overflow-x: auto; scrollbar-width: none; }
.app-nav::-webkit-scrollbar { display: none; }
.app-nav a {
  display: inline-flex; align-items: center; gap: 6px; padding: 7px 11px; border-radius: 8px;
  color: var(--text-muted); font-weight: 500; font-size: 14.5px; white-space: nowrap; text-decoration: none !important;
  transition: background .12s, color .12s;
}
.app-nav a:hover { background: var(--surface-2); color: var(--text); }
.app-nav a.on { background: var(--accent-soft); color: var(--text); font-weight: 600; }
.app-nav a.on .icon { color: var(--accent); }

.ab-sep { width: 1px; height: 24px; background: var(--border); flex-shrink: 0; margin: 0 6px; }

.ab-ver {
  flex-shrink: 0; padding: 3px 9px; border-radius: 999px; border: 1px solid var(--border);
  background: var(--surface-2); color: var(--text-muted); font: 600 11.5px var(--font-mono);
  cursor: pointer; white-space: nowrap; transition: border-color .12s, color .12s, background .12s;
}
.ab-ver:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }

/* Highlighted Admin Panel pill positioned right next to the user avatar */
.ab-admin {
  display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0;
  padding: 5px 12px; border-radius: 999px; white-space: nowrap;
  font-size: 13px; font-weight: 600; text-decoration: none !important;
  color: var(--text);
  background: linear-gradient(135deg, color-mix(in srgb, var(--brand-gold, var(--accent)) 22%, var(--surface-2)), color-mix(in srgb, var(--brand-navy, var(--surface-3)) 18%, var(--surface-2)));
  border: 1px solid color-mix(in srgb, var(--brand-gold, var(--accent)) 55%, var(--border));
  box-shadow: 0 1px 6px -2px color-mix(in srgb, var(--brand-gold, var(--accent)) 35%, transparent);
  transition: border-color .14s, background .14s, box-shadow .14s, transform .14s;
}
.ab-admin .icon { color: var(--accent); }
.ab-admin:hover {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--brand-gold, var(--accent)) 26%, var(--surface-2));
  box-shadow: 0 3px 12px -3px color-mix(in srgb, var(--brand-gold, var(--accent)) 45%, transparent);
}
.ab-admin.on {
  background: linear-gradient(180deg, #f3c123, #dfa404);
  border-color: #c79000;
  color: #132039;
}
.ab-admin.on .icon { color: #132039; }

@media (max-width: 1280px) {
  .in-world .ab-brand { width: auto; }
  .in-world .ab-brand-text { display: none; }
}
@media (max-width: 1100px) {
  .in-world .ab-label { display: none; }
  .in-world .app-nav a { padding: 7px 9px; }
  .in-world .ab-admin-label { display: none; }
  .in-world .ab-admin { padding: 6px 8px; }
}
@media (max-width: 860px) {
  .ab-brand-text { display: none; }
  .app-nav a { padding: 7px 9px; font-size: 13.5px; gap: 5px; }
  .ab-sep { margin: 0 2px; }
}
@media (max-width: 680px) {
  .ab-admin-label { display: none; }
  .ab-admin { padding: 6px 8px; }
}
@media (max-width: 600px) {
  .in-world .ab-brand { display: none; }
  .in-world .ab-sep { display: none; }
  .in-world .ab-ver { display: none; }
  .app-nav a { padding: 6px 7px; }
}
@media (max-width: 420px) {
  .app-bar { gap: 4px; }
  .app-nav { gap: 0; }
  .app-nav a { padding: 6px 6px; font-size: 13px; }
  .app-nav a .icon { display: none; }
  .in-world .app-nav a .icon { display: inline-flex; }
}
</style>
