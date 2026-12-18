<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  ensureNpcGlossary,
  ensureNpcReferences,
  searchGlossaryAbilities,
  searchReferenceNpcs,
  usePf2eNpcCatalog,
  type Pf2eGlossaryAbility,
  type Pf2eReferenceNpc,
} from '@/data/pf2eNpcCatalog'
import { ensurePf2eItems, ensurePf2eSpells, usePf2eCatalog } from '@/data/pf2eCatalog'
import type { Pf2eItemIndex, Pf2eSpellIndex } from '@/model/pf2e'
import Icon from '@/components/common/Icon.vue'

export type BrowserTab = 'abilities' | 'references' | 'spells' | 'items'

const props = withDefaults(
  defineProps<{
    open: boolean
    initialTab?: BrowserTab
    npcLevel?: number
  }>(),
  { initialTab: 'abilities', npcLevel: 1 },
)

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'pickAbility', ab: Pf2eGlossaryAbility): void
  (e: 'pickReference', refNpc: Pf2eReferenceNpc): void
  (e: 'pickSpell', sp: Pf2eSpellIndex): void
  (e: 'pickItem', it: Pf2eItemIndex): void
}>()

const npcCat = usePf2eNpcCatalog()
const pf2eCat = usePf2eCatalog()

const tab = ref<BrowserTab>(props.initialTab)
const query = ref('')
const abSource = ref<'all' | 'glossary' | 'family' | 'actions'>('glossary')
const refSource = ref<'all' | 'NPC Core' | 'Monster Core' | 'NPC Gallery'>('all')
const nearLevelOnly = ref(true)
const spellRank = ref<string>('all')
const itemType = ref<string>('all')
const loadErr = ref<string | null>(null)

async function ensureTabData(t: BrowserTab) {
  loadErr.value = null
  try {
    if (t === 'abilities') await ensureNpcGlossary()
    else if (t === 'references') await ensureNpcReferences()
    else if (t === 'spells') await ensurePf2eSpells()
    else if (t === 'items') await ensurePf2eItems()
  } catch (e: any) {
    loadErr.value = e?.message ?? String(e)
  }
}

watch(
  () => props.open,
  (v) => {
    if (!v) return
    tab.value = props.initialTab
    query.value = ''
    void ensureTabData(tab.value)
  },
)
watch(tab, (t) => {
  if (props.open) void ensureTabData(t)
})

const filteredAbilities = computed(() => {
  const list = npcCat.glossary.value?.abilities ?? []
  return searchGlossaryAbilities(list, query.value, { source: abSource.value, limit: 80 })
})

const filteredRefs = computed(() => {
  const list = npcCat.references.value
  return searchReferenceNpcs(list, {
    query: query.value,
    level: nearLevelOnly.value ? props.npcLevel : null,
    levelDelta: 2,
    source: refSource.value,
    limit: 60,
  })
})

const filteredSpells = computed(() => {
  const q = query.value.trim().toLowerCase()
  const rk = spellRank.value === 'all' ? null : Number(spellRank.value)
  return pf2eCat.spells.value
    .filter((s) => {
      if (rk !== null && s.rank !== rk) return false
      if (!q) return true
      return s.ru.toLowerCase().includes(q) || s.en.toLowerCase().includes(q) || s.slug.includes(q)
    })
    .slice(0, 80)
})

const filteredItems = computed(() => {
  const q = query.value.trim().toLowerCase()
  return pf2eCat.items.value
    .filter((it) => {
      if (itemType.value !== 'all' && it.type !== itemType.value) return false
      if (!q) return true
      return it.ru.toLowerCase().includes(q) || it.en.toLowerCase().includes(q) || it.slug.includes(q)
    })
    .slice(0, 80)
})

function actionGlyph(type: string, actions: number | null | undefined): string {
  if (type === 'reaction') return '↺'
  if (type === 'free') return '◇'
  if (type === 'passive') return 'Пасс.'
  if (actions === 3) return '◆◆◆'
  if (actions === 2) return '◆◆'
  return '◆'
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="br-backdrop" @click.self="emit('close')">
      <div class="br-modal" role="dialog" aria-label="Справочник PF2e 6.12.4">
        <div class="br-head">
          <div class="br-tabs">
            <button type="button" class="br-tab" :class="{ active: tab === 'abilities' }" @click="tab = 'abilities'">
              <Icon name="sparkles" :size="15" /> Способности (UUID)
            </button>
            <button type="button" class="br-tab" :class="{ active: tab === 'references' }" @click="tab = 'references'">
              <Icon name="users" :size="15" /> Шаблоны NPC / Бестиарий
            </button>
            <button type="button" class="br-tab" :class="{ active: tab === 'spells' }" @click="tab = 'spells'">
              <Icon name="flame" :size="15" /> Заклинания
            </button>
            <button type="button" class="br-tab" :class="{ active: tab === 'items' }" @click="tab = 'items'">
              <Icon name="swords" :size="15" /> Снаряжение
            </button>
          </div>
          <button type="button" class="btn btn-sm" @click="emit('close')"><Icon name="x" :size="15" /></button>
        </div>

        <div class="br-controls">
          <div class="search-wrap grow">
            <Icon name="search" :size="15" />
            <input v-model="query" class="input" placeholder="Поиск по русскому или английскому названию, трейтам, описанию…" autofocus />
          </div>

          <template v-if="tab === 'abilities'">
            <select v-model="abSource" class="input" style="width: 190px">
              <option value="glossary">Глоссарий бестиария (55)</option>
              <option value="actions">Базовые действия PF2e</option>
              <option value="family">Способности семейств</option>
              <option value="all">Все способности (916)</option>
            </select>
          </template>

          <template v-else-if="tab === 'references'">
            <select v-model="refSource" class="input" style="width: 165px">
              <option value="all">Все книги (782)</option>
              <option value="NPC Core">NPC Core (270)</option>
              <option value="Monster Core">Monster Core</option>
              <option value="NPC Gallery">NPC Gallery</option>
            </select>
            <label class="row gap-xs small" style="cursor: pointer; white-space: nowrap">
              <input v-model="nearLevelOnly" type="checkbox" />
              Ур. {{ npcLevel }} ±2
            </label>
          </template>

          <template v-else-if="tab === 'spells'">
            <select v-model="spellRank" class="input" style="width: 150px">
              <option value="all">Любой круг</option>
              <option value="0">Фокусы (0)</option>
              <option v-for="r in 10" :key="r" :value="String(r)">{{ r }} круг</option>
            </select>
          </template>

          <template v-else-if="tab === 'items'">
            <select v-model="itemType" class="input" style="width: 165px">
              <option value="all">Все типы</option>
              <option value="weapon">Оружие</option>
              <option value="armor">Броня</option>
              <option value="shield">Щиты</option>
              <option value="equipment">Снаряжение</option>
              <option value="consumable">Расходники</option>
            </select>
          </template>
        </div>

        <div class="br-body">
          <div v-if="loadErr" class="muted" style="color: var(--danger)">Ошибка загрузки: {{ loadErr }}</div>

          <!-- ABILITIES -->
          <template v-else-if="tab === 'abilities'">
            <div v-if="npcCat.loadingGlossary.value" class="muted">Загрузка глоссария PF2e 6.12.4…</div>
            <div v-else-if="!filteredAbilities.length" class="muted">Ничего не найдено.</div>
            <div v-else class="br-list">
              <div v-for="ab in filteredAbilities" :key="ab.uuid" class="br-row">
                <div class="br-row-main">
                  <div class="row gap-xs wrap">
                    <span class="act-pill">{{ actionGlyph(ab.actionType, ab.actions) }}</span>
                    <b>{{ ab.nameRu }}</b>
                    <span v-if="ab.nameEn !== ab.nameRu" class="muted small">({{ ab.nameEn }})</span>
                    <span v-if="ab.hasRules" class="badge badge-ok" title="В Foundry есть встроенные Rule Elements">Авто-правила</span>
                    <span v-for="tr in ab.traits.slice(0, 4)" :key="tr" class="badge">{{ tr }}</span>
                  </div>
                  <p class="muted small br-desc">{{ ab.descRu }}</p>
                </div>
                <button type="button" class="btn btn-primary btn-sm" @click="emit('pickAbility', ab)">
                  <Icon name="plus" :size="14" /> Добавить
                </button>
              </div>
            </div>
          </template>

          <!-- REFERENCES -->
          <template v-else-if="tab === 'references'">
            <div v-if="npcCat.loadingRefs.value" class="muted">Загрузка эталонных NPC из NPC Core и Monster Core…</div>
            <div v-else-if="!filteredRefs.length" class="muted">Ничего не найдено. Попробуйте снять фильтр по уровню.</div>
            <div v-else class="br-list">
              <div v-for="n in filteredRefs" :key="n.uuid" class="br-row">
                <div class="br-row-main">
                  <div class="row gap-xs wrap">
                    <span class="badge badge-accent">Ур. {{ n.level }}</span>
                    <b>{{ n.nameRu }}</b>
                    <span v-if="n.nameEn !== n.nameRu" class="muted small">({{ n.nameEn }})</span>
                    <span class="badge">{{ n.source }}</span>
                  </div>
                  <div class="muted small" style="margin-top: 3px">
                    КБ {{ n.ac }} · ХП {{ n.hp }} · Воспр. +{{ n.perception }} · СпБ +{{ n.saves.fortitude }}/+{{ n.saves.reflex }}/+{{ n.saves.will }}
                    <span v-if="n.abilitiesList.length"> · Способности: {{ n.abilitiesList.map((a) => a.name).slice(0, 4).join(', ') }}</span>
                  </div>
                </div>
                <button type="button" class="btn btn-primary btn-sm" @click="emit('pickReference', n)">
                  <Icon name="copy" :size="14" /> Взять за основу
                </button>
              </div>
            </div>
          </template>

          <!-- SPELLS -->
          <template v-else-if="tab === 'spells'">
            <div v-if="pf2eCat.loadingSpells.value" class="muted">Загрузка заклинаний PF2e…</div>
            <div v-else-if="!filteredSpells.length" class="muted">Ничего не найдено.</div>
            <div v-else class="br-list">
              <div v-for="sp in filteredSpells" :key="sp.id" class="br-row">
                <div class="br-row-main">
                  <div class="row gap-xs wrap">
                    <span class="badge badge-accent">{{ sp.rank === 0 ? 'Фокус' : `${sp.rank} кр.` }}</span>
                    <b>{{ sp.ru }}</b>
                    <span v-if="sp.en !== sp.ru" class="muted small">({{ sp.en }})</span>
                    <span v-for="t in sp.traditions" :key="t" class="badge">{{ t }}</span>
                  </div>
                </div>
                <button type="button" class="btn btn-primary btn-sm" @click="emit('pickSpell', sp)">
                  <Icon name="plus" :size="14" /> Добавить
                </button>
              </div>
            </div>
          </template>

          <!-- ITEMS -->
          <template v-else-if="tab === 'items'">
            <div v-if="pf2eCat.loadingItems.value" class="muted">Загрузка снаряжения PF2e…</div>
            <div v-else-if="!filteredItems.length" class="muted">Ничего не найдено.</div>
            <div v-else class="br-list">
              <div v-for="it in filteredItems" :key="it.id" class="br-row">
                <div class="br-row-main">
                  <div class="row gap-xs wrap">
                    <span class="badge">Ур. {{ it.level }}</span>
                    <span class="badge">{{ it.type }}</span>
                    <b>{{ it.ru }}</b>
                    <span v-if="it.en !== it.ru" class="muted small">({{ it.en }})</span>
                  </div>
                </div>
                <button type="button" class="btn btn-primary btn-sm" @click="emit('pickItem', it)">
                  <Icon name="plus" :size="14" /> Добавить
                </button>
              </div>
            </div>
          </template>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.br-backdrop {
  position: fixed; inset: 0; z-index: 910;
  background: rgba(8, 10, 14, 0.74);
  display: flex; align-items: center; justify-content: center;
  padding: 18px;
}
.br-modal {
  width: min(940px, 100%);
  height: min(760px, 90vh);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
  display: flex; flex-direction: column; overflow: hidden;
}
.br-modal :deep(.gap-xs) { gap: 6px; }
.br-controls select.input { flex: 0 0 auto; }
.br-head {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 10px 14px; border-bottom: 1px solid var(--border);
  background: var(--surface-2);
}
.br-tabs { display: flex; gap: 6px; flex-wrap: wrap; }
.br-tab {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 6px 12px; border-radius: 8px; border: 1px solid var(--border);
  background: var(--surface); color: var(--text); font-size: 13px; cursor: pointer;
}
.br-tab.active {
  background: color-mix(in srgb, var(--accent) 20%, var(--surface));
  border-color: var(--accent); color: var(--accent); font-weight: 700;
}
.br-controls {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  padding: 10px 14px; border-bottom: 1px solid var(--border);
}
.search-wrap {
  display: flex; align-items: center; gap: 8px;
  padding: 0 10px; border-radius: 8px;
  border: 1px solid var(--border); background: var(--surface-2);
}
.search-wrap .input { border: none; background: transparent; padding-left: 0; }
.br-body { flex: 1; min-height: 0; overflow-y: auto; padding: 12px 14px; }
.br-list { display: flex; flex-direction: column; gap: 8px; }
.br-row {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 10px 12px; border-radius: 10px;
  border: 1px solid var(--border); background: var(--surface-2);
}
.br-row-main { min-width: 0; flex: 1; }
.br-desc { margin: 4px 0 0; line-height: 1.4; }
.act-pill {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 24px; padding: 1px 6px; border-radius: 5px;
  background: color-mix(in srgb, var(--accent) 20%, var(--surface));
  color: var(--accent); font-weight: 700; font-size: 12px;
}
.badge-ok {
  background: color-mix(in srgb, #2ca96a 20%, var(--surface));
  border-color: color-mix(in srgb, #2ca96a 55%, var(--border));
  color: #36c97d;
}
.badge-accent {
  background: color-mix(in srgb, var(--accent) 20%, var(--surface));
  border-color: var(--accent);
  color: var(--accent);
  font-weight: 700;
}
</style>
