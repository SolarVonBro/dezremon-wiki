<script setup lang="ts">
// Global top bar for Delve — used on hub pages and inside worlds alike.
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSession } from '@/stores/session'
import { isServiceAdmin } from '@/data/admin'
import { APP_VERSION } from '@/data/changelog'
import DelveLogo from '@/components/common/DelveLogo.vue'
import Dropdown from '@/components/common/Dropdown.vue'
import Icon from '@/components/common/Icon.vue'
import UserMenu from './UserMenu.vue'

const props = withDefaults(defineProps<{ inWorld?: boolean }>(), { inWorld: false })
const emit = defineEmits<{ menu: [] }>()
const route = useRoute()
const router = useRouter()
const session = useSession()

const isAdmin = computed(() => isServiceAdmin(session.user?.uid))

type Section = 'worlds' | 'campaigns' | 'rooms' | 'tools' | 'changelog' | 'admin'
const section = computed<Section | null>(() => {
  const n = String(route.name ?? '')
  if (props.inWorld || n === 'worlds') return 'worlds'
  if (n === 'campaigns' || n === 'campaign' || n === 'campaignJoin') return 'campaigns'
  if (n === 'rooms' || n === 'room') return 'rooms'
  if (n === 'tools' || n.startsWith('tool')) return 'tools'
  if (n === 'changelog') return 'changelog'
  if (n === 'admin') return 'admin'
  return null
})

const sections = computed(() => [
  { key: 'worlds', label: 'Миры', icon: 'globe', to: { name: 'worlds' } },
  { key: 'campaigns', label: 'Игры', icon: 'swords', to: { name: 'campaigns' } },
  ...(router.hasRoute('rooms') ? [{ key: 'rooms', label: 'Комнаты', icon: 'headphones', to: { name: 'rooms' } }] : []),
])

const isExtraSection = computed(() => section.value === 'tools' || section.value === 'changelog')
</script>

<template>
  <header class="topbar app-bar" :class="{ 'in-world': inWorld }">
    <div class="ab-left">
      <button v-if="inWorld" class="icon-btn mobile-only" title="Меню мира" @click="emit('menu')"><Icon name="menu" /></button>
      <RouterLink :to="{ name: 'home' }" class="ab-brand" title="Delve — главная">
        <DelveLogo variant="mark" class="ab-logo" />
        <span class="ab-brand-text">DELVE</span>
      </RouterLink>
      <template v-if="inWorld">
        <span class="ab-sep" />
        <slot name="context" />
      </template>
    </div>

    <!-- Primary equal-weight nav + "Дополнительно" dropdown -->
    <nav class="app-nav" aria-label="Разделы">
      <RouterLink
        v-for="s in sections"
        :key="s.key"
        :to="s.to"
        class="ab-nav-item ab-primary-item"
        :class="{ on: section === s.key }"
        :title="s.label"
        active-class=""
        exact-active-class=""
      >
        <Icon :name="s.icon" :size="16" /><span class="ab-label">{{ s.label }}</span>
      </RouterLink>

      <span class="ab-nav-div" aria-hidden="true" />

      <Dropdown placement="bottom-start">
        <template #trigger="{ open }">
          <button
            type="button"
            class="ab-nav-item ab-more"
            :class="{ on: isExtraSection || open }"
            title="Дополнительно"
            aria-label="Дополнительно"
          >
            <Icon name="layout-grid" :size="16" />
            <span class="ab-label">Ещё</span>
            <Icon name="chevron-down" :size="13" class="ab-caret" :class="{ open }" />
          </button>
        </template>
        <div class="menu ab-more-menu">
          <RouterLink class="menu-item" :class="{ on: section === 'tools' }" :to="{ name: 'tools' }">
            <Icon name="wrench" :size="15" />
            <span class="grow">Инструменты</span>
          </RouterLink>
          <RouterLink class="menu-item" :class="{ on: section === 'changelog' }" :to="{ name: 'changelog' }">
            <Icon name="history" :size="15" />
            <span class="grow">История изменений</span>
            <span class="ab-menu-ver">v{{ APP_VERSION }}</span>
          </RouterLink>
        </div>
      </Dropdown>
    </nav>

    <div class="ab-right">
      <slot name="actions" />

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
    </div>
  </header>
</template>

<style scoped>
.app-bar { gap: 10px; }
.ab-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
.ab-right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; min-width: 0; margin-left: auto; }

@media (min-width: 900px) {
  .app-bar {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
    padding: 0 clamp(20px, 3vw, 40px);
  }
  .ab-left { justify-self: start; max-width: 100%; }
  .app-nav { justify-self: center; }
  .ab-right { justify-self: end; margin-left: 0; max-width: 100%; }
  .ab-primary-item { min-width: 112px; justify-content: center; }
}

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

.app-nav { display: flex; align-items: center; gap: 4px; min-width: 0; }
.ab-nav-item {
  display: inline-flex; align-items: center; gap: 7px; padding: 7px 14px; border-radius: 9px;
  border: 1px solid transparent; background: transparent; cursor: pointer;
  color: var(--text-muted); font-weight: 500; font-size: 14.5px; white-space: nowrap; text-decoration: none !important;
  transition: background .14s, color .14s, border-color .14s;
}
.ab-nav-item:hover { background: var(--surface-2); color: var(--text); }
.ab-nav-item.on {
  background: var(--accent-soft);
  border-color: color-mix(in srgb, var(--accent) 28%, transparent);
  color: var(--text); font-weight: 600;
}
.ab-nav-item.on .icon { color: var(--accent); }
.ab-nav-div { width: 1px; height: 18px; background: var(--border); margin: 0 4px; flex-shrink: 0; }
.ab-more { padding: 7px 12px; }
.ab-caret { opacity: .65; transition: transform .16s ease; }
.ab-caret.open { transform: rotate(180deg); opacity: 1; }

.ab-more-menu { min-width: 228px; }
.ab-menu-ver {
  padding: 1px 7px; border-radius: 999px;
  background: var(--surface-2); border: 1px solid var(--border);
  font: 600 11px var(--font-mono); color: var(--text-muted);
}

.ab-sep { width: 1px; height: 22px; background: var(--border); flex-shrink: 0; margin: 0 2px; }
.ab-sep:has(+ .crumbs:empty) { display: none; }

/* Highlighted Admin Panel pill positioned right next to the user avatar */
.ab-admin {
  display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0;
  padding: 5px 12px; border-radius: 999px; white-space: nowrap;
  font-size: 13px; font-weight: 600; text-decoration: none !important;
  color: var(--text);
  background: linear-gradient(135deg, color-mix(in srgb, var(--accent) 13%, var(--surface-2)), var(--surface-2));
  border: 1px solid color-mix(in srgb, var(--accent) 40%, var(--border));
  box-shadow: 0 1px 4px -1px rgb(0 0 0 / 20%);
  transition: border-color .14s, background .14s, box-shadow .14s, transform .14s;
}
.ab-admin .icon { color: var(--accent); }
.ab-admin:hover {
  border-color: color-mix(in srgb, var(--accent) 70%, var(--border));
  background: color-mix(in srgb, var(--accent) 19%, var(--surface-2));
  box-shadow: 0 2px 10px -2px rgb(0 0 0 / 28%);
}
.ab-admin.on {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--accent-fg);
}
.ab-admin.on .icon { color: var(--accent-fg); }

@media (max-width: 1280px) {
  .in-world .ab-brand-text { display: none; }
  .in-world .ab-primary-item { min-width: auto; }
}
@media (max-width: 1120px) {
  .in-world .ab-admin-label { display: none; }
  .in-world .ab-admin { padding: 6px 8px; }
  .in-world .ab-nav-item { padding: 7px 10px; }
}
@media (max-width: 980px) {
  .in-world .ab-label { display: none; }
  .in-world .ab-nav-item { padding: 7px 9px; }
  .in-world .ab-caret { display: none; }
}
@media (max-width: 899px) {
  .ab-brand-text { display: none; }
  .ab-nav-item { padding: 7px 10px; font-size: 13.5px; gap: 5px; }
  .ab-sep { margin: 0 2px; }
  .in-world .ab-left :deep(.crumbs) { display: none; }
  .in-world .ab-sep { display: none; }
}
@media (max-width: 680px) {
  .ab-admin-label { display: none; }
  .ab-admin { padding: 6px 8px; }
  .ab-more .ab-label, .ab-caret { display: none; }
  .ab-more { padding: 7px 9px; }
}
@media (max-width: 600px) {
  .in-world .ab-brand { display: none; }
  .in-world .ab-sep { display: none; }
  .ab-nav-item { padding: 6px 8px; }
}
@media (max-width: 440px) {
  .app-bar { gap: 4px; padding: 0 12px; }
  .app-nav { gap: 2px; }
  .ab-nav-div { display: none; }
  .ab-nav-item { padding: 6px 7px; font-size: 13px; }
  .ab-primary-item .icon { display: none; }
  .in-world .ab-primary-item .icon { display: inline-flex; }
}
</style>
