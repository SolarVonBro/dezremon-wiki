<script setup lang="ts">
// Admin-only sidebar card inside a Character entity showing its linked PF2e NPC statblock (or offering to create one).
import { ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useSession } from '@/stores/session'
import { isServiceAdmin } from '@/data/admin'
import { createPf2eNpcWithCharacter, findPf2eNpcByEntityId } from '@/data/pf2eNpcs'
import type { Entity } from '@/model/types'
import type { Pf2eNpc } from '@/model/pf2eNpc'
import Icon from '@/components/common/Icon.vue'
import { toast } from '@/components/common/toast'

const props = defineProps<{ wid: string; entity: Entity }>()
const session = useSession()
const router = useRouter()

const npc = ref<Pf2eNpc | null>(null)
const loading = ref(false)
const creating = ref(false)

watch(
  () => [props.wid, props.entity.id, session.user?.uid] as const,
  async ([wid, eid, uid]) => {
    if (!wid || !eid || !isServiceAdmin(uid)) {
      npc.value = null
      return
    }
    loading.value = true
    try {
      npc.value = await findPf2eNpcByEntityId(wid, eid)
    } catch {
      npc.value = null
    } finally {
      loading.value = false
    }
  },
  { immediate: true },
)

async function createLinkedNpc() {
  const uid = session.user?.uid
  if (!uid || !isServiceAdmin(uid)) return
  creating.value = true
  try {
    const created = await createPf2eNpcWithCharacter({
      wid: props.wid,
      uid,
      name: props.entity.name,
      level: 1,
      existingEntityId: props.entity.id,
      initialPatch: {
        blurb: typeof props.entity.fields?.title === 'string' ? props.entity.fields.title : '',
        portraitImageId: props.entity.imageId ?? null,
      },
    })
    npc.value = created
    void router.push({ name: 'toolPf2eNpc', params: { wid: props.wid, npcId: created.id } })
  } catch (e: any) {
    toast.error('Не удалось создать чарник PF2e: ' + (e?.message ?? e))
  } finally {
    creating.value = false
  }
}
</script>

<template>
  <section v-if="isServiceAdmin(session.user?.uid)" class="card card-pad stack-xs no-print">
    <div class="row gap-xs">
      <Icon name="swords" :size="15" />
      <b class="grow small">Чарник PF2e NPC</b>
      <span class="badge" style="font-size: 10.5px"><Icon name="lock" :size="10" /> Админ</span>
    </div>
    <div v-if="loading" class="muted small">Проверка…</div>
    <template v-else-if="npc">
      <div class="muted small">
        Ур. <b>{{ npc.level }}</b> · КБ <b>{{ npc.ac.value }}</b> · ХП <b>{{ npc.hp.max }}</b> · Ударов: {{ npc.strikes.length }} · Спос.: {{ npc.abilities.length }}
      </div>
      <RouterLink class="btn btn-primary btn-sm" :to="{ name: 'toolPf2eNpc', params: { wid, npcId: npc.id } }">
        <Icon name="pencil" :size="13" /> Открыть в конструкторе
      </RouterLink>
    </template>
    <template v-else>
      <p class="muted small" style="margin: 0">К этому персонажу ещё не привязан боевой чарник PF2e.</p>
      <button type="button" class="btn btn-sm" :disabled="creating" @click="createLinkedNpc">
        <Icon name="plus" :size="13" /> {{ creating ? 'Создание…' : 'Создать чарник PF2e NPC' }}
      </button>
    </template>
  </section>
</template>

<style scoped>
.stack-xs { display: flex; flex-direction: column; gap: 7px; }
</style>
