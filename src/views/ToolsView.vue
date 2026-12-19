<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSession } from '@/stores/session'
import { isServiceAdmin } from '@/data/admin'
import { watchStatSets } from '@/data/statSets'
import { watchPf2eCharacters } from '@/data/pf2eCharacters'
import { plural } from '@/data/util'
import Icon from '@/components/common/Icon.vue'

const session = useSession()
const route = useRoute()
const router = useRouter()
const isAdmin = computed(() => isServiceAdmin(session.user?.uid))

// Temporarily hidden from the Tools hub (routes & data stay intact for future return)
const SHOW_PF2E_TOOL = false

const statCount = ref<number | null>(null)
const pf2eCount = ref<number | null>(null)
let stops: Array<() => void> = []

watch(() => [session.ready, session.user?.uid] as const, ([ready, u]) => {
  stops.forEach((s) => s())
  stops = []
  if (ready && !u) { void router.replace({ name: 'login', query: { next: route.fullPath } }); return }
  if (!u) return
  stops.push(watchStatSets(u, (rows) => { statCount.value = rows.length }))
  if (SHOW_PF2E_TOOL) stops.push(watchPf2eCharacters(u, (rows) => { pf2eCount.value = rows.length }))
}, { immediate: true })
onMounted(() => { document.title = 'Инструменты — Delve' })
onBeforeUnmount(() => stops.forEach((s) => s()))
</script>

<template>
  <div class="page">
    <div class="row gap wrap" style="margin-bottom: 10px">
      <h1 class="grow hub-h1" style="margin: 0"><Icon name="wrench" :size="28" class="hub-h1-ico" /> Инструменты</h1>
    </div>
    <p class="muted" style="margin: 0 0 22px">Утилиты для подготовки к играм. Наборы сохраняются в аккаунте.</p>

    <div class="tool-grid">
      <RouterLink class="tool-card" :to="{ name: 'toolStats' }">
        <div class="tc-icon"><Icon name="calculator" :size="28" /></div>
        <div class="tc-body">
          <div class="row gap-sm wrap">
            <h2 class="tc-title">Калькулятор характеристик</h2>
            <span class="badge">D&amp;D 5e</span>
            <span v-if="statCount !== null" class="badge">{{ statCount }} {{ plural(statCount, 'набор', 'набора', 'наборов') }}</span>
          </div>
          <p class="muted small tc-desc">
            Поинтбай, стандартный набор, броски по формулам, бонусы и экспорт сводки.
          </p>
          <span class="tc-cta">Открыть <Icon name="arrow-right" :size="14" /></span>
        </div>
      </RouterLink>

      <RouterLink v-if="isAdmin" class="tool-card" :to="{ name: 'toolPf2eNpc' }">
        <div class="tc-icon tc-icon-pf"><Icon name="swords" :size="28" /></div>
        <div class="tc-body">
          <div class="row gap-sm wrap">
            <h2 class="tc-title">Конструктор NPC (PF2e)</h2>
            <span class="badge">PF2e 6.12.4</span>
            <span class="badge"><Icon name="lock" :size="11" /> Админ</span>
          </div>
          <p class="muted small tc-desc">
            Редактор NPC по правилам PF2e Remaster с таблицами GM Core, токенами и экспортом в Foundry VTT.
          </p>
          <span class="tc-cta">Открыть <Icon name="arrow-right" :size="14" /></span>
        </div>
      </RouterLink>

      <RouterLink v-if="SHOW_PF2E_TOOL" class="tool-card" :to="{ name: 'toolPf2e' }">
        <div class="tc-icon tc-icon-pf"><Icon name="sparkles" :size="28" /></div>
        <div class="tc-body">
          <div class="row gap-sm wrap">
            <h2 class="tc-title">Pathfinder 2e: Заклинания и снаряжение</h2>
            <span class="badge">PF2e Remaster</span>
            <span v-if="pf2eCount !== null" class="badge">{{ pf2eCount }} {{ plural(pf2eCount, 'персонаж', 'персонажа', 'персонажей') }}</span>
          </div>
          <p class="muted small tc-desc">
            Персонажи, списки заклинаний, инвентарь с Bulk и библиотеки PF2e (RU/EN).
          </p>
          <span class="tc-cta">Открыть <Icon name="arrow-right" :size="14" /></span>
        </div>
      </RouterLink>
    </div>

    <div v-if="SHOW_PF2E_TOOL" class="quick-links">
      <div class="section-title">Быстрый переход к справочникам PF2e</div>
      <div class="row gap wrap">
        <RouterLink class="btn" :to="{ name: 'toolPf2e', params: { tab: 'spells' } }">
          <Icon name="book-open" :size="16" /> Библиотека заклинаний PF2e
        </RouterLink>
        <RouterLink class="btn" :to="{ name: 'toolPf2e', params: { tab: 'items' } }">
          <Icon name="backpack" :size="16" /> Библиотека предметов PF2e
        </RouterLink>
      </div>
    </div>
  </div>
</template>

<style scoped>
.page { max-width: 1240px; margin: 0 auto; padding: 22px 24px 60px; }
.hub-h1 { display: inline-flex; align-items: center; gap: 10px; font-size: clamp(28px, 3.6vw, 36px); }
.hub-h1-ico { color: var(--accent); }
.tool-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 16px; }
.tool-card {
  display: flex; align-items: flex-start; gap: 16px; padding: 18px 20px;
  background: var(--surface); border: 1px solid var(--border); border-radius: 14px;
  color: var(--text); text-decoration: none !important; box-shadow: var(--shadow);
  transition: border-color .14s, transform .14s, box-shadow .14s;
}
.tool-card:hover { border-color: var(--accent); transform: translateY(-2px); }
.tc-icon {
  width: 52px; height: 52px; border-radius: 13px; flex-shrink: 0;
  background: var(--accent-soft);
  border: 1px solid color-mix(in srgb, var(--brand-gold, var(--accent)) 32%, transparent);
  color: var(--accent); display: flex; align-items: center; justify-content: center;
}
.tc-icon-pf {
  background: color-mix(in srgb, var(--info) 16%, var(--surface-2));
  border-color: color-mix(in srgb, var(--info) 35%, transparent);
  color: var(--info);
}
.tc-body { min-width: 0; display: flex; flex-direction: column; gap: 8px; flex: 1; }
.tc-title { font-size: 23px; margin: 0; }
.tc-desc { margin: 0; line-height: 1.5; }
.tc-cta { display: inline-flex; align-items: center; gap: 5px; font-size: 13.5px; font-weight: 600; color: var(--accent); margin-top: 2px; }
.quick-links { margin-top: 26px; padding-top: 18px; border-top: 1px solid var(--border); }
@media (max-width: 720px) {
  .page { padding: 16px 14px 50px; }
  .tool-grid { grid-template-columns: minmax(0, 1fr); }
  .tool-card { flex-direction: column; gap: 12px; }
}
</style>
