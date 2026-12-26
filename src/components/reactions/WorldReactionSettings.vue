<script setup lang="ts">
// Owner-only global reaction & custom emoji policy for the current world (Settings → Эмодзи).
// Non-owner masters see the active policy read-only; Firestore rules enforce the same restriction server-side.
import { computed, ref } from 'vue'
import { useWorld } from '@/stores/world'
import { allTypes } from '@/model/entityTypes'
import Icon from '@/components/common/Icon.vue'
import { toast } from '@/components/common/toast'
import type { WorldReactionSettings } from '@/model/types'

const world = useWorld()

const cfg = computed(() => world.reactionSettings)
const canEdit = computed(() => world.canManageReactionSettings)
const saving = ref(false)

/** All enabled entity types in the world, plus any disabled type that happens to be in the current whitelist. */
const typeChoices = computed(() => {
  const selected = new Set(cfg.value.allowedEntityTypes)
  return allTypes().filter((t) => world.enabledTypes(t.key) || selected.has(t.key))
})

const typesRestricted = computed(() => cfg.value.allowedEntityTypes.length > 0)

async function patchPolicy(patch: Partial<WorldReactionSettings>) {
  if (!canEdit.value || saving.value) return
  const next: WorldReactionSettings = { ...cfg.value, ...patch }
  saving.value = true
  try {
    await world.updateSettings({
      reactions: next,
      playersCanAddEmojis: next.playersCanAddEmojis,
    })
  } catch (e: any) {
    toast.error(e?.code === 'permission-denied' ? 'Менять правила реакций может только владелец мира' : (e?.message ?? 'Не удалось сохранить настройки'))
  } finally {
    saving.value = false
  }
}

function setTypesScope(restricted: boolean) {
  if (!canEdit.value) return
  if (!restricted) {
    if (cfg.value.allowedEntityTypes.length) void patchPolicy({ allowedEntityTypes: [] })
    return
  }
  if (cfg.value.allowedEntityTypes.length) return
  // Seed whitelist with popular narrative types (or first available enabled type) so whitelist activates immediately
  const preferred = ['character', 'location', 'quest', 'journal']
  const available = new Set(typeChoices.value.map((t) => t.key))
  const seeded = preferred.filter((k) => available.has(k))
  const initial = seeded.length ? seeded : (typeChoices.value[0] ? [typeChoices.value[0].key] : [])
  if (initial.length) void patchPolicy({ allowedEntityTypes: initial })
}

function toggleAllowedType(key: string) {
  if (!canEdit.value) return
  const cur = new Set(cfg.value.allowedEntityTypes)
  if (cur.has(key)) {
    if (cur.size <= 1) {
      toast.info('Должен остаться хотя бы один тип — либо отключите реакции целиком выше.')
      return
    }
    cur.delete(key)
  } else {
    cur.add(key)
  }
  void patchPolicy({ allowedEntityTypes: [...cur] })
}

function selectAllTypes() {
  if (!canEdit.value) return
  const keys = typeChoices.value.map((t) => t.key)
  if (keys.length) void patchPolicy({ allowedEntityTypes: keys })
}

function selectNarrativePreset() {
  if (!canEdit.value) return
  const preset = ['character', 'journal', 'event', 'quest']
  const available = new Set(typeChoices.value.map((t) => t.key))
  const next = preset.filter((k) => available.has(k))
  if (next.length) void patchPolicy({ allowedEntityTypes: next })
}
</script>

<template>
  <section class="card card-pad stack wrs">
    <div class="row gap wrap" style="align-items: flex-start">
      <div class="grow">
        <div class="row gap-sm wrap" style="align-items: center">
          <h2 class="wrs-h">Глобальные правила реакций</h2>
          <span class="badge wrs-owner-badge" title="Изменять эти настройки может только владелец мира">
            <Icon :name="canEdit ? 'shield' : 'lock'" :size="11" />
            {{ canEdit ? 'Только владелец' : 'Только просмотр' }}
          </span>
        </div>
        <p class="muted small" style="margin: 3px 0 0">
          Управляют тем, где в мире разрешены реакции-эмодзи, для каких типов статей они работают и какие эмодзи можно использовать.
        </p>
      </div>
    </div>

    <div v-if="!canEdit" class="wrs-lock-note">
      <Icon name="lock" :size="14" />
      <span>Изменять глобальные правила реакций и кастомных эмодзи может только владелец мира.</span>
    </div>

    <label class="wrs-master" :class="{ off: !cfg.enabled, disabled: !canEdit }">
      <input
        type="checkbox"
        :checked="cfg.enabled"
        :disabled="!canEdit || saving"
        @change="patchPolicy({ enabled: ($event.target as HTMLInputElement).checked })"
      />
      <div class="wrs-master-text">
        <span class="wrs-master-title">Включить реакции-эмодзи в этом мире</span>
        <span class="muted small">
          {{ cfg.enabled
            ? 'Участники могут ставить реакции согласно правилам ниже.'
            : 'Все реакции и панели быстрого выбора скрыты по всему миру. Ранее поставленные реакции сохранятся в базе, если включить их снова.' }}
        </span>
      </div>
    </label>

    <div class="wrs-sections" :class="{ dimmed: !cfg.enabled }">
      <div class="wrs-group">
        <div class="wrs-group-title">Где отображаются реакции</div>
        <div class="stack-sm">
          <label class="check" :class="{ disabled: !canEdit || !cfg.enabled }">
            <input
              type="checkbox"
              :checked="cfg.onEntities"
              :disabled="!canEdit || !cfg.enabled || saving"
              @change="patchPolicy({ onEntities: ($event.target as HTMLInputElement).checked })"
            />
            <span>На страницах статей (сущностей)</span>
          </label>
          <label class="check wrs-indent" :class="{ disabled: !canEdit || !cfg.enabled || !cfg.onEntities }">
            <input
              type="checkbox"
              :checked="cfg.showInLists"
              :disabled="!canEdit || !cfg.enabled || !cfg.onEntities || saving"
              @change="patchPolicy({ showInLists: ($event.target as HTMLInputElement).checked })"
            />
            <span>На карточках и в таблицах списков сущностей</span>
          </label>
          <label class="check" :class="{ disabled: !canEdit || !cfg.enabled }">
            <input
              type="checkbox"
              :checked="cfg.onPosts"
              :disabled="!canEdit || !cfg.enabled || saving"
              @change="patchPolicy({ onPosts: ($event.target as HTMLInputElement).checked })"
            />
            <span>На дополнительных разделах (постах) внутри статей</span>
          </label>
          <label class="check" :class="{ disabled: !canEdit || !cfg.enabled }">
            <input
              type="checkbox"
              :checked="cfg.onComments"
              :disabled="!canEdit || !cfg.enabled || saving"
              @change="patchPolicy({ onComments: ($event.target as HTMLInputElement).checked })"
            />
            <span>На комментариях под статьями</span>
          </label>
        </div>
      </div>

      <div class="wrs-group">
        <div class="wrs-group-title">Типы сущностей с реакциями</div>
        <div class="wrs-seg">
          <button
            type="button"
            class="wrs-seg-btn"
            :class="{ on: !typesRestricted }"
            :disabled="!canEdit || !cfg.enabled || saving"
            @click="setTypesScope(false)"
          >
            Все типы сущностей
          </button>
          <button
            type="button"
            class="wrs-seg-btn"
            :class="{ on: typesRestricted }"
            :disabled="!canEdit || !cfg.enabled || saving"
            @click="setTypesScope(true)"
          >
            Только выбранные ({{ typesRestricted ? cfg.allowedEntityTypes.length : '…' }})
          </button>
        </div>

        <div v-if="typesRestricted" class="stack-sm" style="margin-top: 8px">
          <div class="wrs-types">
            <button
              v-for="t in typeChoices"
              :key="t.key"
              type="button"
              class="wrs-type-chip"
              :class="{ on: cfg.allowedEntityTypes.includes(t.key) }"
              :disabled="!canEdit || !cfg.enabled || saving"
              @click="toggleAllowedType(t.key)"
            >
              <Icon :name="t.icon" :size="14" :style="{ color: cfg.allowedEntityTypes.includes(t.key) ? t.color : undefined }" />
              <span>{{ t.plural }}</span>
              <Icon v-if="cfg.allowedEntityTypes.includes(t.key)" name="check" :size="12" class="wrs-type-chk" />
            </button>
          </div>
          <div v-if="canEdit && cfg.enabled" class="row gap-sm wrap">
            <button type="button" class="btn btn-xs btn-ghost" :disabled="saving" @click="selectAllTypes">Выбрать все</button>
            <button type="button" class="btn btn-xs btn-ghost" :disabled="saving" @click="selectNarrativePreset">Персонажи, журналы, события, квесты</button>
            <button type="button" class="btn btn-xs btn-ghost" :disabled="saving" @click="setTypesScope(false)">Разрешить для всех типов</button>
          </div>
          <p class="faint small" style="margin: 0">
            Ограничение действует на сами статьи, их карточки в списках, дополнительные разделы и комментарии к ним.
          </p>
        </div>
      </div>

      <div class="wrs-group">
        <div class="wrs-group-title">Кастомные эмодзи</div>
        <div class="stack-sm">
          <label class="check" :class="{ disabled: !canEdit || !cfg.enabled }">
            <input
              type="checkbox"
              :checked="cfg.allowCustomEmojis"
              :disabled="!canEdit || !cfg.enabled || saving"
              @change="patchPolicy({ allowCustomEmojis: ($event.target as HTMLInputElement).checked })"
            />
            <span>Разрешить кастомные эмодзи в реакциях (если выключить — останутся только стандартные Twemoji)</span>
          </label>
          <label class="check wrs-indent" :class="{ disabled: !canEdit || !cfg.enabled || !cfg.allowCustomEmojis }">
            <input
              type="checkbox"
              :checked="cfg.allowServiceEmojis"
              :disabled="!canEdit || !cfg.enabled || !cfg.allowCustomEmojis || saving"
              @change="patchPolicy({ allowServiceEmojis: ($event.target as HTMLInputElement).checked })"
            />
            <span>Разрешить общие эмодзи Delve (каталог сервиса)</span>
          </label>
          <label class="check wrs-indent" :class="{ disabled: !canEdit || !cfg.enabled || !cfg.allowCustomEmojis }">
            <input
              type="checkbox"
              :checked="cfg.playersCanAddEmojis"
              :disabled="!canEdit || !cfg.enabled || !cfg.allowCustomEmojis || saving"
              @change="patchPolicy({ playersCanAddEmojis: ($event.target as HTMLInputElement).checked })"
            />
            <span>Разрешить игрокам загружать свои эмодзи мира (и удалять добавленные ими)</span>
          </label>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.wrs-h { margin: 0; font-size: 18px; }
.wrs-owner-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  background: color-mix(in srgb, var(--accent) 14%, var(--surface-2));
  color: var(--text);
}
.wrs-lock-note {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 11px;
  border-radius: 8px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  font-size: 12.5px;
  color: var(--text-muted);
}
.wrs-master {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 11px 13px;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--accent) 38%, var(--border));
  background: color-mix(in srgb, var(--accent) 8%, var(--surface-2));
  cursor: pointer;
  user-select: none;
}
.wrs-master.off {
  border-color: var(--border);
  background: var(--surface-2);
}
.wrs-master.disabled { cursor: default; }
.wrs-master input { margin-top: 3px; }
.wrs-master-text { display: flex; flex-direction: column; gap: 2px; }
.wrs-master-title { font-weight: 600; font-size: 14px; color: var(--text); }

.wrs-sections {
  display: flex;
  flex-direction: column;
  gap: 16px;
  transition: opacity .15s;
}
.wrs-sections.dimmed {
  opacity: 0.5;
}
.wrs-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.wrs-group:first-child { padding-top: 4px; border-top: 0; }
.wrs-group-title {
  font-size: 12px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-muted);
}
.wrs-indent { margin-left: 24px; }
.check.disabled { opacity: 0.55; cursor: default; }

.wrs-seg {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 6px;
}
.wrs-seg-btn {
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--text-muted);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background .12s, border-color .12s, color .12s;
}
.wrs-seg-btn:hover:not(:disabled) {
  border-color: var(--border-strong);
  color: var(--text);
}
.wrs-seg-btn.on {
  background: var(--accent-soft);
  border-color: color-mix(in srgb, var(--accent) 55%, transparent);
  color: var(--text);
  font-weight: 600;
}
.wrs-seg-btn:disabled { cursor: default; opacity: 0.65; }

.wrs-types {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.wrs-type-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--text-muted);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
  transition: background .1s, border-color .1s, color .1s;
}
.wrs-type-chip:hover:not(:disabled) {
  border-color: var(--border-strong);
  color: var(--text);
}
.wrs-type-chip.on {
  background: var(--accent-soft);
  border-color: color-mix(in srgb, var(--accent) 55%, transparent);
  color: var(--text);
  font-weight: 600;
}
.wrs-type-chip:disabled { cursor: default; }
.wrs-type-chk { color: var(--accent); }
.btn-xs { padding: 3px 8px; font-size: 12px; min-height: 26px; }
</style>
