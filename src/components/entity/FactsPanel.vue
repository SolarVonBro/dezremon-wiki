<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useWorld } from '@/stores/world'
import { useRows } from '@/composables/useRows'
import { typeDef, allTypes, type FieldDef } from '@/model/entityTypes'
import Icon from '@/components/common/Icon.vue'
import EntityLink from '@/components/common/EntityLink.vue'
import EntityPicker from '@/components/common/EntityPicker.vue'
import CharTypeSwitch from './CharTypeSwitch.vue'
import { CHAR_TYPE_KIND, charTypeOfKind, type CharType } from '@/data/charType'
import { safeHttpUrl, urlLabel } from '@/data/urls'
import type { Entity, OrgMembership } from '@/model/types'

const props = defineProps<{ entity: Entity; editing: boolean }>()
const world = useWorld()
const def = computed(() => typeDef(props.entity.type))

// local copies for text inputs (saved on blur)
const kind = ref(props.entity.kind)
const aliases = ref(props.entity.aliases.join(', '))
const local = ref<Record<string, any>>({ ...props.entity.fields })
const kindInput = ref<HTMLInputElement | null>(null)
watch(() => [props.entity, props.editing] as const, ([e]) => {
  // the type also changes from the PC / NPC switch and the tags: keep it fresh unless it is being typed
  if (document.activeElement !== kindInput.value) kind.value = e.kind
  if (document.activeElement?.closest('.facts-edit')) return
  aliases.value = e.aliases.join(', ')
  local.value = { ...e.fields }
})

function setField(key: string, value: any) {
  local.value[key] = value
  void world.updateEntity(props.entity.id, { fields: { ...props.entity.fields, [key]: value } })
}
function saveUrl(key: string) {
  const raw = String(local.value[key] ?? '').trim()
  if (!raw) {
    local.value[key] = ''
    if (props.entity.fields?.[key]) setField(key, '')
    return
  }
  const href = safeHttpUrl(raw)
  if (!href) return
  local.value[key] = href
  if (href !== (props.entity.fields?.[key] ?? '')) setField(key, href)
}
function clearUrl(key: string) {
  local.value[key] = ''
  if (props.entity.fields?.[key]) setField(key, '')
}
function isBadUrl(key: string): boolean {
  const raw = String(local.value[key] ?? '').trim()
  return !!raw && !safeHttpUrl(raw)
}
function saveKind() { if (kind.value !== props.entity.kind) void world.updateEntity(props.entity.id, { kind: kind.value.trim() }) }
// characters: PC / NPC / no type is the same «Тип» field (the PC / NPC tags follow it in the store)
function setCharType(t: CharType | null) {
  kind.value = t ? CHAR_TYPE_KIND[t] : ''
  saveKind()
}
function saveAliases() {
  const list = aliases.value.split(',').map((s) => s.trim()).filter(Boolean)
  if (list.join(',') !== props.entity.aliases.join(',')) void world.updateEntity(props.entity.id, { aliases: list })
}
function setParent(id: string | null) { void world.updateEntity(props.entity.id, { parentId: id }) }
function toggleTag(id: string) {
  const s = new Set(props.entity.tagIds)
  if (s.has(id)) s.delete(id); else s.add(id)
  void world.updateEntity(props.entity.id, { tagIds: [...s] })
}
const tagPick = ref<string | null>(null)
watch(tagPick, (id) => { if (id) { toggleTag(id); tagPick.value = null } })

function addToList(key: string, id: string | null) {
  if (!id) return
  const cur: string[] = props.entity.fields?.[key] ?? []
  if (!cur.includes(id)) setField(key, [...cur, id])
}
function removeFromList(key: string, id: string) {
  setField(key, (props.entity.fields?.[key] ?? []).filter((x: string) => x !== id))
}
function pairs(key: string): Array<{ name: string; value: string }> { return props.entity.fields?.[key] ?? [] }
function setPairs(key: string, list: Array<{ name: string; value: string }>) { setField(key, list) }

// character memberships in organisations (same `orgMembers` rows as the organisation's «Участники» tab)
const orgRows = useRows<OrgMembership>('orgMembers', 'characterId', () => (props.entity.type === 'character' ? props.entity.id : null))
const visibleOrgRows = computed(() => orgRows.value.filter((r) => !!world.get(r.organisationId)))
const orgIds = computed(() => orgRows.value.map((r) => r.organisationId))
const orgRoles = ref<Record<string, string>>({})
watch(orgRows, (rows) => {
  const editingId = (document.activeElement as HTMLElement | null)?.dataset?.orgRoleId
  const next: Record<string, string> = {}
  for (const r of rows) next[r.id] = r.id === editingId ? (orgRoles.value[r.id] ?? r.role) : r.role
  orgRoles.value = next
}, { immediate: true })
async function addOrg(id: string | null) {
  if (!id || orgIds.value.includes(id)) return
  // players cannot create brand-new public rows even when editing a public character
  const vis = !world.isMaster && props.entity.visibility === 'public' ? 'members' : props.entity.visibility
  await world.saveRow('orgMembers', {
    organisationId: id, characterId: props.entity.id, role: '', status: 'active', isPinned: false,
    order: orgRows.value.length, visibility: vis, allowedUids: props.entity.allowedUids ?? [],
  })
}
function saveOrgRole(r: OrgMembership) {
  const next = (orgRoles.value[r.id] ?? '').trim()
  if (next !== r.role) void world.saveRow('orgMembers', { id: r.id, role: next })
}
function setOrgStatus(r: OrgMembership, status: OrgMembership['status']) {
  if (status !== r.status) void world.saveRow('orgMembers', { id: r.id, status })
}
function removeOrg(r: OrgMembership) {
  void world.deleteRow('orgMembers', r.id)
}

const shown = computed(() => def.value.fields.filter((f) => {
  const v = props.entity.fields?.[f.key]
  if (f.kind === 'pairs' || f.kind === 'url') return false
  if (props.editing) return true
  if (f.kind === 'bool') return !!v
  if (Array.isArray(v)) return v.length > 0
  return v !== undefined && v !== null && v !== ''
}))
const pairFields = computed(() => def.value.fields.filter((f) => f.kind === 'pairs' && (props.editing || pairs(f.key).length)))
const urlFields = computed(() => def.value.fields.filter((f) => {
  if (f.kind !== 'url') return false
  if (props.editing) return true
  const v = props.entity.fields?.[f.key]
  return typeof v === 'string' && v.trim().length > 0
}))
const hasMainFacts = computed(() => shown.value.length > 0 || (props.entity.type === 'character' && visibleOrgRows.value.length > 0) || !!props.entity.kind || !!(props.entity.parentId && def.value.parentLabel))
const hasAnything = computed(() => props.editing || hasMainFacts.value || pairFields.value.length || urlFields.value.length)
const pickTypes = (f: FieldDef) => f.target ?? allTypes().map((t) => t.key)
const PAIR_PRIVATE_HINT = 'Для скрытых от игроков деталей используйте приватные атрибуты или секретные блоки.'
</script>

<template>
  <div v-if="hasAnything" class="card card-pad" :class="{ 'facts-edit': editing }">
    <div class="section-title">{{ def.label }}</div>
    <dl v-if="!editing && (hasMainFacts || (!pairFields.length && urlFields.length))" class="facts">
      <template v-if="entity.kind"><dt>Тип</dt><dd>{{ entity.kind }}</dd></template>
      <template v-if="entity.parentId && def.parentLabel"><dt>{{ def.parentLabel }}</dt><dd><EntityLink :id="entity.parentId" /></dd></template>
      <template v-for="f in shown" :key="f.key">
        <dt>{{ f.label }}</dt>
        <dd>
          <template v-if="f.kind === 'entity'"><EntityLink :id="entity.fields[f.key]" /></template>
          <template v-else-if="f.kind === 'entities'"><EntityLink v-for="id in entity.fields[f.key]" :key="id" :id="id" /></template>
          <template v-else-if="f.kind === 'bool'">да</template>
          <template v-else-if="f.kind === 'color'"><span class="swatch-sm" :style="{ background: entity.fields[f.key] }" /> {{ entity.fields[f.key] }}</template>
          <template v-else>{{ entity.fields[f.key] }}</template>
        </dd>
      </template>
      <template v-if="entity.type === 'character' && visibleOrgRows.length">
        <dt>Организации</dt>
        <dd class="org-dd">
          <div v-for="r in visibleOrgRows" :key="r.id" class="org-view-row">
            <EntityLink :id="r.organisationId" />
            <span v-if="r.role" class="muted small"> — {{ r.role }}</span>
            <span v-if="r.status === 'inactive'" class="faint small"> (бывший)</span>
          </div>
        </dd>
      </template>
      <template v-if="!pairFields.length">
        <template v-for="f in urlFields" :key="f.key">
          <dt>{{ f.label }}</dt>
          <dd>
            <a v-if="safeHttpUrl(entity.fields[f.key])" class="fact-link" :href="safeHttpUrl(entity.fields[f.key])!" target="_blank" rel="noopener noreferrer" :title="safeHttpUrl(entity.fields[f.key])!">
              <Icon :name="f.icon || 'external-link'" :size="14" />
              <span class="ellipsis">{{ urlLabel(safeHttpUrl(entity.fields[f.key])!) }}</span>
              <Icon v-if="f.icon" name="external-link" :size="12" class="faint" />
            </a>
            <template v-else>{{ entity.fields[f.key] }}</template>
          </dd>
        </template>
      </template>
    </dl>
    <div v-else-if="editing" class="stack-sm">
      <div v-if="entity.type === 'character'" class="field"><span>Тип персонажа</span><CharTypeSwitch compact :model-value="charTypeOfKind(entity.kind)" @update:model-value="setCharType" /></div>
      <label class="field"><span>Тип (подтип)</span><input ref="kindInput" v-model="kind" class="input input-sm" :placeholder="def.kindPlaceholder" @blur="saveKind" /></label>
      <label v-if="def.parentLabel" class="field"><span>{{ def.parentLabel }}</span><EntityPicker :model-value="entity.parentId" :types="[entity.type]" :exclude="[entity.id]" @update:model-value="setParent" /></label>
      <template v-for="f in def.fields" :key="f.key">
        <label v-if="f.kind === 'text' || f.kind === 'number'" class="field"><span>{{ f.label }}</span>
          <input v-model="local[f.key]" class="input input-sm" :type="f.kind === 'number' ? 'number' : 'text'" :placeholder="f.placeholder" @blur="local[f.key] !== entity.fields[f.key] && setField(f.key, local[f.key])" />
        </label>
        <label v-else-if="f.kind === 'textarea'" class="field"><span>{{ f.label }}</span>
          <textarea v-model="local[f.key]" class="input input-sm" rows="2" @blur="setField(f.key, local[f.key])" />
        </label>
        <label v-else-if="f.kind === 'bool'" class="check small"><input type="checkbox" :checked="!!entity.fields[f.key]" @change="setField(f.key, ($event.target as HTMLInputElement).checked)" /> {{ f.label }}</label>
        <label v-else-if="f.kind === 'color'" class="field"><span>{{ f.label }}</span><input type="color" class="input input-sm" style="height: 32px; padding: 2px" :value="entity.fields[f.key] || '#c9a227'" @change="setField(f.key, ($event.target as HTMLInputElement).value)" /></label>
        <div v-else-if="f.kind === 'entity'" class="field"><span>{{ f.label }}</span><EntityPicker :model-value="entity.fields[f.key] ?? null" :types="pickTypes(f)" @update:model-value="(v) => setField(f.key, v)" /></div>
        <div v-else-if="f.kind === 'entities'" class="field"><span>{{ f.label }}</span>
          <div class="row wrap gap-sm">
            <span v-for="id in entity.fields[f.key] ?? []" :key="id" class="chip"><EntityLink :id="id" :icon="false" /><button class="icon-btn" style="width: 18px; height: 18px" @click="removeFromList(f.key, id)"><Icon name="x" :size="12" /></button></span>
          </div>
          <EntityPicker :model-value="null" :types="pickTypes(f)" placeholder="Добавить…" :exclude="entity.fields[f.key] ?? []" @update:model-value="(v) => addToList(f.key, v)" />
        </div>
      </template>
      <div v-if="entity.type === 'character' && (world.enabledTypes('organisation') || visibleOrgRows.length)" class="field">
        <span>Организации</span>
        <div v-if="visibleOrgRows.length" class="stack-sm">
          <div v-for="r in visibleOrgRows" :key="r.id" class="org-edit-row">
            <div class="row gap-sm">
              <EntityLink :id="r.organisationId" :icon="false" class="grow ellipsis" />
              <select class="input input-sm org-status" :value="r.status" title="Статус участия" @change="setOrgStatus(r, ($event.target as HTMLSelectElement).value as OrgMembership['status'])">
                <option value="active">активен</option>
                <option value="inactive">бывший</option>
                <option value="unknown">неизвестно</option>
              </select>
              <button type="button" class="icon-btn" style="width: 22px; height: 22px" title="Убрать организацию" @click="removeOrg(r)"><Icon name="x" :size="13" /></button>
            </div>
            <input v-model="orgRoles[r.id]" :data-org-role-id="r.id" class="input input-sm" placeholder="Роль / должность…" @blur="saveOrgRole(r)" @keydown.enter="($event.target as HTMLInputElement).blur()" />
          </div>
        </div>
        <EntityPicker :model-value="null" :types="['organisation']" placeholder="Добавить организацию…" :exclude="orgIds" @update:model-value="addOrg" />
      </div>
      <div v-if="entity.type === 'attribute_template'" class="field"><span>Автоматически добавлять к новым статьям типа</span>
        <select class="input input-sm" :value="entity.fields.autoType ?? ''" @change="setField('autoType', ($event.target as HTMLSelectElement).value || null)">
          <option value="">— не добавлять —</option><option v-for="t in allTypes()" :key="t.key" :value="t.key">{{ t.label }}</option>
        </select>
      </div>
      <label class="field"><span>Другие имена (через запятую)</span><input v-model="aliases" class="input input-sm" placeholder="Прозвища, старые названия" @blur="saveAliases" /></label>
      <div class="field"><span>Теги</span>
        <div class="row wrap gap-sm">
          <span v-for="id in entity.tagIds" :key="id" class="tag-chip" :style="{ '--tag-color': world.get(id)?.fields?.colour }" :title="world.get(id)?.name"><span class="ellipsis">{{ world.get(id)?.name ?? '…' }}</span><button class="icon-btn" style="width: 16px; height: 16px" @click="toggleTag(id)"><Icon name="x" :size="11" /></button></span>
        </div>
        <EntityPicker v-model="tagPick" :types="['tag']" placeholder="Добавить тег…" :exclude="entity.tagIds" />
      </div>
    </div>

    <div v-for="f in pairFields" :key="f.key" class="pairs">
      <div class="section-title" style="margin-top: 14px">{{ f.label }}</div>
      <dl v-if="!editing" class="facts"><template v-for="(p, i) in pairs(f.key)" :key="i"><dt>{{ p.name }}</dt><dd>{{ p.value }}</dd></template></dl>
      <div v-else class="stack-sm">
        <div v-for="(p, i) in pairs(f.key)" :key="i" class="row gap-sm">
          <input class="input input-sm" style="width: 40%" :value="p.name" placeholder="Черта" @change="setPairs(f.key, pairs(f.key).map((x, j) => j === i ? { ...x, name: ($event.target as HTMLInputElement).value } : x))" />
          <input class="input input-sm grow" :value="p.value" placeholder="Значение" @change="setPairs(f.key, pairs(f.key).map((x, j) => j === i ? { ...x, value: ($event.target as HTMLInputElement).value } : x))" />
          <button class="icon-btn" title="Удалить" @click="setPairs(f.key, pairs(f.key).filter((_, j) => j !== i))"><Icon name="x" :size="14" /></button>
        </div>
        <button class="btn btn-sm btn-ghost" :title="PAIR_PRIVATE_HINT" @click="setPairs(f.key, [...pairs(f.key), { name: '', value: '' }])"><Icon name="plus" :size="14" /> Добавить ({{ f.placeholder }})</button>
      </div>
    </div>

    <div v-if="!editing && pairFields.length && urlFields.length" class="url-tail">
      <dl class="facts">
        <template v-for="f in urlFields" :key="f.key">
          <dt>{{ f.label }}</dt>
          <dd>
            <a v-if="safeHttpUrl(entity.fields[f.key])" class="fact-link" :href="safeHttpUrl(entity.fields[f.key])!" target="_blank" rel="noopener noreferrer" :title="safeHttpUrl(entity.fields[f.key])!">
              <Icon :name="f.icon || 'external-link'" :size="14" />
              <span class="ellipsis">{{ urlLabel(safeHttpUrl(entity.fields[f.key])!) }}</span>
              <Icon v-if="f.icon" name="external-link" :size="12" class="faint" />
            </a>
            <template v-else>{{ entity.fields[f.key] }}</template>
          </dd>
        </template>
      </dl>
    </div>

    <div v-if="editing && urlFields.length" class="url-tail stack-sm">
      <div v-for="f in urlFields" :key="f.key" class="field">
        <span>{{ f.label }}</span>
        <div class="row gap-sm">
          <input
            v-model="local[f.key]"
            class="input input-sm grow"
            :class="{ bad: isBadUrl(f.key) }"
            type="url"
            maxlength="1000"
            :placeholder="f.placeholder || 'https://…'"
            @blur="saveUrl(f.key)"
            @keydown.enter="($event.target as HTMLInputElement).blur()"
          />
          <a v-if="safeHttpUrl(local[f.key])" class="icon-btn url-act" :href="safeHttpUrl(local[f.key])!" target="_blank" rel="noopener noreferrer" title="Открыть ссылку">
            <Icon name="external-link" :size="14" />
          </a>
          <button v-if="local[f.key]" type="button" class="icon-btn url-act" title="Очистить" @mousedown.prevent @click="clearUrl(f.key)">
            <Icon name="x" :size="14" />
          </button>
        </div>
        <span v-if="isBadUrl(f.key)" class="url-warn small">Укажите корректную ссылку (http:// или https://)</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.swatch-sm { display: inline-block; width: 14px; height: 14px; border-radius: 4px; vertical-align: middle; }
.org-dd { display: flex; flex-direction: column; gap: 3px; }
.org-view-row { line-height: 1.35; }
.org-edit-row { display: flex; flex-direction: column; gap: 5px; padding: 6px 8px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--surface-2); }
.org-status { width: auto; flex-shrink: 0; padding: 2px 6px; font-size: 12px; }
.url-tail { margin-top: 14px; padding-top: 10px; border-top: 1px solid var(--border); }
.fact-link { display: inline-flex; align-items: center; gap: 5px; max-width: 100%; min-width: 0; }
.fact-link > .icon { flex-shrink: 0; }
.url-act { width: 26px; height: 26px; flex-shrink: 0; }
.input.bad { border-color: var(--danger); }
.url-warn { color: var(--danger); }
</style>
