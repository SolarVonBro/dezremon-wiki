<script setup lang="ts">
// Admin-only sidebar card inside a Character entity showing its linked PF2e NPC statblock (or offering to create one).
import { ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useSession } from '@/stores/session'
import { isServiceAdmin } from '@/data/admin'
import { findPf2eNpcByEntityId, openOrCreateNpcForCharacter, savePf2eNpc, uploadNpcImage } from '@/data/pf2eNpcs'
import { imageBlob } from '@/data/images'
import { generateAutoTokenBlob } from '@/data/pf2eTokenMaker'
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
const genTokenBusy = ref(false)
const autoToken = ref(true)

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
    let { npc: created } = await openOrCreateNpcForCharacter(props.wid, uid, props.entity)
    if (autoToken.value && !created.tokenImageId && (created.portraitImageId || props.entity.imageId)) {
      try {
        const imgId = created.portraitImageId || props.entity.imageId!
        const srcBlob = await imageBlob({ wid: props.wid, uid, role: 'owner' }, imgId)
        if (srcBlob) {
          const tokBlob = await generateAutoTokenBlob(srcBlob)
          const tokenImageId = await uploadNpcImage(props.wid, uid, tokBlob, 'token', created.name)
          created = await savePf2eNpc(
            props.wid,
            { ...created, tokenImageId, tokenConfig: { ...(created.tokenConfig || {}), ringEnabled: false } },
            uid,
          )
        }
      } catch (err) {
        console.warn('[pf2eTokenMaker] Auto-token from character page failed:', err)
      }
    }
    npc.value = created
    void router.push({ name: 'toolPf2eNpc', params: { wid: props.wid, npcId: created.id } })
  } catch (e: any) {
    toast.error('Не удалось создать чарник PF2e: ' + (e?.message ?? e))
  } finally {
    creating.value = false
  }
}

async function generateTokenForLinkedNpc() {
  const uid = session.user?.uid
  if (!uid || !isServiceAdmin(uid) || !npc.value) return
  const imgId = npc.value.portraitImageId || props.entity.imageId
  if (!imgId) {
    toast.error('У персонажа нет портрета')
    return
  }
  genTokenBusy.value = true
  try {
    const srcBlob = await imageBlob({ wid: props.wid, uid, role: 'owner' }, imgId)
    if (!srcBlob) throw new Error('Не удалось загрузить портрет')
    const tokBlob = await generateAutoTokenBlob(srcBlob)
    const tokenImageId = await uploadNpcImage(props.wid, uid, tokBlob, 'token', npc.value.name)
    npc.value = await savePf2eNpc(
      props.wid,
      { ...npc.value, tokenImageId, tokenConfig: { ...(npc.value.tokenConfig || {}), ringEnabled: false } },
      uid,
    )
    toast.success('3D-токен создан из портрета и сохранён в чарнике NPC')
  } catch (e: any) {
    toast.error('Ошибка создания токена: ' + (e?.message ?? e))
  } finally {
    genTokenBusy.value = false
  }
}
</script>

<template>
  <section v-if="isServiceAdmin(session.user?.uid)" class="card card-pad stack-xs no-print">
    <div class="row gap-sm">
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
      <button
        v-if="npc.portraitImageId || entity.imageId"
        type="button"
        class="btn btn-sm"
        :disabled="genTokenBusy"
        @click="generateTokenForLinkedNpc"
      >
        <Icon name="circle-dot" :size="13" /> {{ genTokenBusy ? 'Генерация…' : npc.tokenImageId ? 'Пересоздать токен' : 'Создать токен' }}
      </button>
    </template>
    <template v-else>
      <p class="muted small" style="margin: 0">К этому персонажу ещё не привязан боевой чарник PF2e.</p>
      <label v-if="entity.imageId" class="check small">
        <input v-model="autoToken" type="checkbox" />
        <span>Сразу создать 3D-токен из портрета</span>
      </label>
      <button type="button" class="btn btn-sm" :disabled="creating" @click="createLinkedNpc">
        <Icon name="plus" :size="13" /> {{ creating ? 'Создание…' : 'Создать чарник PF2e NPC' }}
      </button>
    </template>
  </section>
</template>

<style scoped>
.stack-xs { display: flex; flex-direction: column; gap: 7px; }
</style>
