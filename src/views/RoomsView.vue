<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSession } from '@/stores/session'
import { createRoom, watchMyRooms } from '@/data/rooms'
import { readServiceConfig } from '@/data/admin'
import { watchMyCampaigns } from '@/data/campaigns'
import { relativeTime, plural, errorText } from '@/data/util'
import Icon from '@/components/common/Icon.vue'
import Modal from '@/components/common/Modal.vue'
import RoomImportModal from '@/components/rooms/RoomImportModal.vue'
import { toast } from '@/components/common/toast'
import type { Campaign, Room, RoomAccess } from '@/model/types'

const session = useSession()
const route = useRoute()
const router = useRouter()
const rooms = ref<Room[]>([])
const campaigns = ref<Campaign[]>([])
const loading = ref(true)
let stops: Array<() => void> = []
watch(() => [session.ready, session.user?.uid] as const, ([ready, u]) => {
  stops.forEach((s) => s()); stops = []
  if (ready && !u) { void router.replace({ name: 'login', query: { next: route.fullPath } }); return }
  if (!u) return
  stops.push(watchMyRooms(u, (r) => { rooms.value = r; loading.value = false }, () => { loading.value = false }))
  stops.push(watchMyCampaigns(u, (r) => { campaigns.value = r }))
}, { immediate: true })
onMounted(() => { document.title = 'Комнаты — Delve' })
onBeforeUnmount(() => stops.forEach((s) => s()))

const creating = ref(false)
const importing = ref(false)
const apiKey = ref('')
const form = ref({ name: '', campaignId: '', access: 'link' as RoomAccess, controlMode: 'hosts' as 'hosts' | 'everyone' })
const busy = ref(false)
function openCreate(campaignId = '') {
  form.value = { name: '', campaignId, access: campaignId ? 'campaign' : 'link', controlMode: 'hosts' }
  creating.value = true
}
function openImport() {
  importing.value = true
  if (!apiKey.value) void readServiceConfig().then((c) => { apiKey.value = c.youtubeApiKey }).catch(() => {})
}
function onImportedRoom(rid: string) {
  importing.value = false
  void router.push({ name: 'room', params: { rid } })
}
watch(() => [route.query.new, session.user?.uid], () => {
  if (route.query.new && session.user) { openCreate(String(route.query.campaign ?? '')); void router.replace({ query: {} }) }
}, { immediate: true })
async function create() {
  if (!session.user || !form.value.name.trim()) return
  const c = campaigns.value.find((x) => x.id === form.value.campaignId) ?? null
  busy.value = true
  try {
    const id = await createRoom(session.me!, { name: form.value.name.trim(), campaignId: c?.id ?? null, campaignName: c?.name ?? '', access: c ? form.value.access : 'link', controlMode: form.value.controlMode })
    creating.value = false
    void router.push({ name: 'room', params: { rid: id } })
  } catch (e: any) { toast.error('Не удалось создать комнату: ' + errorText(e)) } finally { busy.value = false }
}
</script>

<template>
  <div class="page">
    <div class="row gap wrap" style="margin-bottom: 10px">
      <h1 class="grow hub-h1" style="margin: 0"><Icon name="headphones" :size="28" class="hub-h1-ico" /> Комнаты</h1>
      <button class="btn" @click="openImport()"><Icon name="upload" :size="15" /> Импорт из W2G</button>
      <button class="btn btn-primary" @click="openCreate()"><Icon name="plus" :size="16" /> Новая комната</button>
    </div>
    <p class="muted" style="margin: 0 0 18px">Синхронное воспроизведение YouTube, фоновые слои и плейлисты для партии.</p>

    <div v-if="loading" class="empty"><Icon name="refresh-cw" class="spin" :size="24" /></div>
    <div v-else-if="!rooms.length" class="card empty">
      <Icon name="headphones" :size="34" />
      <p>Комнат пока нет.</p>
      <div class="row gap-sm wrap" style="justify-content: center">
        <button class="btn btn-primary" @click="openCreate()"><Icon name="plus" :size="15" /> Создать комнату</button>
        <button class="btn" @click="openImport()"><Icon name="upload" :size="15" /> Импорт из W2G</button>
      </div>
    </div>
    <div v-else class="room-grid">
      <RouterLink v-for="r in rooms" :key="r.id" class="room-card" :to="{ name: 'room', params: { rid: r.id } }">
        <div class="rc-icon"><Icon name="disc-3" :size="30" /></div>
        <div class="grow" style="min-width: 0">
          <div class="rc-name ellipsis">{{ r.name }}</div>
          <div class="faint small ellipsis">
            <template v-if="r.campaignId"><Icon name="swords" :size="12" /> {{ r.campaignName }} · </template>
            {{ r.ownerId === session.user?.uid ? 'ваша' : r.ownerName }} · {{ r.memberUids.length }} {{ plural(r.memberUids.length, 'слушатель', 'слушателя', 'слушателей') }} · {{ relativeTime(r.lastActiveAt) }}
          </div>
        </div>
      </RouterLink>
    </div>

    <Modal v-if="creating" title="Новая комната" width="520px" @close="creating = false">
      <form class="stack" @submit.prevent="create">
        <label class="field"><span>Название</span><input v-model="form.name" class="input" maxlength="80" placeholder="Название комнаты" autofocus /></label>
        <label class="field"><span>Игра (необязательно)</span>
          <select v-model="form.campaignId" class="input" @change="form.access = form.campaignId ? 'campaign' : 'link'">
            <option value="">— без игры —</option>
            <option v-for="c in campaigns" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
        </label>
        <div v-if="form.campaignId" class="field"><span>Кто может зайти</span>
          <label class="check"><input v-model="form.access" type="radio" value="campaign" /> Только участники игры</label>
          <label class="check"><input v-model="form.access" type="radio" value="link" /> Все, у кого есть ссылка</label>
        </div>
        <div class="field"><span>Кто управляет музыкой</span>
          <label class="check"><input v-model="form.controlMode" type="radio" value="hosts" /> Я и назначенные ведущие</label>
          <label class="check"><input v-model="form.controlMode" type="radio" value="everyone" /> Все слушатели</label>
        </div>
        <div><button class="btn btn-primary" :disabled="busy || !form.name.trim()"><Icon name="plus" :size="15" /> Создать</button></div>
      </form>
    </Modal>

    <RoomImportModal v-if="importing" mode="create" :campaigns="campaigns" :api-key="apiKey"
      @created="onImportedRoom" @close="importing = false" />
  </div>
</template>

<style scoped>
.page { max-width: 1240px; margin: 0 auto; padding: 22px 24px 60px; }
.hub-h1 { display: inline-flex; align-items: center; gap: 10px; font-size: clamp(28px, 3.6vw, 36px); }
.hub-h1-ico { color: var(--accent); }
.room-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 14px; }
.room-card { display: flex; align-items: center; gap: 12px; padding: 14px 16px; background: var(--surface); border: 1px solid var(--border); border-radius: 14px; color: var(--text); text-decoration: none !important; transition: border-color .14s, transform .14s, box-shadow .14s; }
.room-card:hover { border-color: var(--accent); transform: translateY(-1px); box-shadow: var(--shadow); }
.rc-icon { width: 50px; height: 50px; border-radius: 12px; background: var(--accent-soft); border: 1px solid color-mix(in srgb, var(--brand-gold, var(--accent)) 32%, transparent); display: flex; align-items: center; justify-content: center; color: var(--accent); flex-shrink: 0; }
.rc-name { font: 700 20px var(--font-head); }
@media (max-width: 720px) { .page { padding: 16px 14px 50px; } }
</style>
