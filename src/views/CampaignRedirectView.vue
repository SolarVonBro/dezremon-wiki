<script setup lang="ts">
// #/c/{cid} — redirects members/masters to the campaign inside its world (#/w/{wid}/campaigns/{cid}),
// or displays a public game card with an application form when the campaign is listed in the catalog.
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { doc, getDoc } from 'firebase/firestore'
import { db } from '@/firebase'
import { useSession } from '@/stores/session'
import { FORMAT_LABELS, STATUS_LABELS, readCampaign } from '@/data/campaigns'
import { campaignGenresOf, campaignPlayerCounts, campaignSystemOf } from '@/data/catalog'
import { cancelCampaignApplication, sendCampaignApplication } from '@/data/campaignApplications'
import { readProfile } from '@/data/profileCard'
import { errorText, formatDate, plural, untilTime } from '@/data/util'
import CampaignCover from '@/components/campaign/CampaignCover.vue'
import Icon from '@/components/common/Icon.vue'
import { toast } from '@/components/common/toast'
import type { Campaign, CampaignApplication, PublicProfile, World } from '@/model/types'

const route = useRoute()
const router = useRouter()
const session = useSession()

const state = ref<'loading' | 'preview' | 'missing'>('loading')
const campaign = ref<Campaign | null>(null)
const ownerProfile = ref<PublicProfile | null>(null)
const worldPublic = ref(false)
const myApp = ref<CampaignApplication | null>(null)
const message = ref('')
const busy = ref(false)

async function load() {
  state.value = 'loading'
  await session.whenReady
  const cid = route.params.cid as string
  const c = await readCampaign(cid)
  if (!c) {
    state.value = 'missing'
    return
  }
  const uid = session.user?.uid ?? null
  let isWorldMaster = false
  if (c.worldId) {
    const [wSnap, mSnap] = await Promise.all([
      getDoc(doc(db, 'worlds', c.worldId)).catch(() => null),
      uid ? getDoc(doc(db, 'worlds', c.worldId, 'members', uid)).catch(() => null) : Promise.resolve(null),
    ])
    if (wSnap?.exists()) worldPublic.value = !!(wSnap.data() as World).isPublic
    if (mSnap?.exists()) {
      const r = mSnap.data()?.role
      isWorldMaster = r === 'owner' || r === 'master'
    }
  }
  if (uid && c.worldId && (c.memberUids.includes(uid) || isWorldMaster)) {
    void router.replace({ name: 'wcampaign', params: { wid: c.worldId, cid, tab: (route.params.tab as string) || undefined } })
    return
  }
  if (!c.isListed) {
    state.value = 'missing'
    return
  }
  campaign.value = c
  document.title = `${c.name} — Игры`
  state.value = 'preview'
  void readProfile(c.ownerId).then((p) => { ownerProfile.value = p })
  if (uid) {
    const aSnap = await getDoc(doc(db, 'campaigns', cid, 'applications', uid)).catch(() => null)
    myApp.value = aSnap?.exists() ? (aSnap.data() as CampaignApplication) : null
  }
}

onMounted(() => { void load() })
watch(() => session.user?.uid, () => { if (state.value !== 'loading') void load() })

const seats = computed(() => (campaign.value ? campaignPlayerCounts(campaign.value) : null))
const system = computed(() => (campaign.value ? campaignSystemOf(campaign.value) : ''))
const genres = computed(() => (campaign.value ? campaignGenresOf(campaign.value) : []))
const ownerName = computed(() => campaign.value?.ownerName || ownerProfile.value?.displayName || 'Мастер')
const upcomingNext = computed(() => (campaign.value?.nextSessionAt && campaign.value.nextSessionAt > Date.now() ? campaign.value.nextSessionAt : null))

async function submit() {
  if (!session.user || !campaign.value || busy.value) return
  busy.value = true
  try {
    myApp.value = await sendCampaignApplication(campaign.value, session.me!, message.value)
    message.value = ''
    toast.success('Заявка отправлена мастеру игры')
  } catch (e: any) {
    toast.error(e?.message ?? errorText(e))
  } finally {
    busy.value = false
  }
}

async function withdraw() {
  if (!session.user || !campaign.value || busy.value) return
  busy.value = true
  try {
    await cancelCampaignApplication(campaign.value.id, session.user.uid)
    myApp.value = null
    toast.info('Заявка отменена')
  } catch (e: any) {
    toast.error('Не удалось: ' + errorText(e))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="pub-page">
    <div v-if="state === 'loading'" class="empty"><Icon name="refresh-cw" class="spin" :size="26" /></div>

    <div v-else-if="state === 'missing'" class="card empty" style="max-width: 560px; margin: 40px auto">
      <Icon name="lock" :size="34" />
      <h2>Игра недоступна</h2>
      <p class="muted">Её удалили, или это закрытая игра, в которой вы не участвуете.</p>
      <div class="row gap-sm wrap" style="justify-content: center">
        <RouterLink v-if="!session.user" class="btn btn-primary" :to="{ name: 'login', query: { next: route.fullPath } }"><Icon name="log-in" :size="15" /> Войти</RouterLink>
        <RouterLink class="btn" :to="{ name: 'campaigns' }"><Icon name="swords" :size="15" /> Каталог игр</RouterLink>
      </div>
    </div>

    <article v-else-if="campaign" class="card pub-card">
      <div class="pub-cover-wrap">
        <CampaignCover :campaign="campaign" hires class="pub-cover" />
        <div class="pub-badges">
          <span class="cpill" :class="{ 'cpill-active': campaign.status === 'active' }">{{ STATUS_LABELS[campaign.status] }}</span>
          <span v-if="campaign.format" class="cpill">{{ FORMAT_LABELS[campaign.format] }}</span>
          <span v-if="campaign.recruiting && campaign.status !== 'finished'" class="cpill cpill-recruit"><Icon name="user-plus" :size="12" /> Набор открыт</span>
        </div>
      </div>

      <div class="pub-body stack">
        <div class="row gap wrap" style="align-items: flex-start">
          <div class="grow" style="min-width: 0">
            <h1 style="margin: 0 0 8px">{{ campaign.name }}</h1>
            <div class="pub-meta muted">
              <span v-if="campaign.worldName">
                <Icon name="globe" :size="14" />
                <RouterLink v-if="campaign.worldId && worldPublic" :to="{ name: 'dashboard', params: { wid: campaign.worldId } }">{{ campaign.worldName }}</RouterLink>
                <span v-else>{{ campaign.worldName }}</span>
              </span>
              <span v-if="system"><Icon name="dices" :size="14" /> {{ system }}</span>
              <RouterLink :to="{ name: 'user', params: { uid: campaign.ownerId } }"><Icon name="crown" :size="14" /> {{ ownerName }}</RouterLink>
              <span v-if="seats">
                <Icon name="users" :size="14" />
                <template v-if="seats.maxPlayers !== null">{{ seats.players }} / {{ seats.maxPlayers }} {{ plural(seats.maxPlayers, 'игрок', 'игрока', 'игроков') }}</template>
                <template v-else>{{ seats.total }} {{ plural(seats.total, 'участник', 'участника', 'участников') }}</template>
              </span>
            </div>
          </div>
          <RouterLink class="btn btn-sm btn-ghost" :to="{ name: 'campaigns' }"><Icon name="arrow-left" :size="14" /> К каталогу игр</RouterLink>
        </div>

        <div v-if="upcomingNext || campaign.schedule" class="pub-sched">
          <div v-if="upcomingNext"><Icon name="calendar-clock" :size="15" /> <b>Ближайшая сессия:</b> {{ formatDate(upcomingNext) }} <span class="faint">({{ untilTime(upcomingNext) }})</span></div>
          <div v-if="campaign.schedule"><Icon name="clock" :size="15" /> <b>Расписание:</b> {{ campaign.schedule }}</div>
        </div>

        <div v-if="genres.length" class="row gap-sm wrap">
          <span v-for="g in genres" :key="g" class="badge">{{ g }}</span>
        </div>

        <p v-if="campaign.description" class="pub-desc">{{ campaign.description }}</p>

        <div v-if="campaign.intro?.length" class="stack-sm">
          <h3 class="panel-title" style="margin: 0"><Icon name="compass" /> Вводная</h3>
          <dl class="facts" style="margin: 0">
            <template v-for="(r, i) in campaign.intro" :key="i"><dt>{{ r.name }}</dt><dd>{{ r.value }}</dd></template>
          </dl>
        </div>

        <div v-if="campaign.contact" class="pub-contact">
          <Icon name="message-square" :size="15" /> <span><b>Связь с мастером:</b> {{ campaign.contact }}</span>
        </div>

        <template v-if="campaign.recruiting && campaign.status !== 'finished'">
          <div v-if="!session.user" class="pub-apply">
            <p class="muted" style="margin: 0 0 10px">В эту игру открыт набор. Войдите в аккаунт, чтобы отправить заявку мастеру.</p>
            <RouterLink class="btn btn-primary" :to="{ name: 'login', query: { next: route.fullPath } }"><Icon name="log-in" :size="15" /> Войти и подать заявку</RouterLink>
          </div>
          <div v-else-if="myApp" class="pub-apply row gap wrap">
            <Icon :name="myApp.status === 'pending' ? 'clock' : 'x'" :size="18" />
            <span class="grow">
              {{ myApp.status === 'pending' ? `Заявка отправлена ${formatDate(myApp.createdAt)} и ждёт ответа мастера.` : 'Мастер отклонил вашу заявку.' }}
            </span>
            <button class="btn btn-sm btn-ghost" :disabled="busy" @click="withdraw">{{ myApp.status === 'pending' ? 'Отменить' : 'Удалить' }}</button>
          </div>
          <form v-else class="pub-apply stack-sm" @submit.prevent="submit">
            <h3 class="panel-title" style="margin: 0"><Icon name="user-plus" /> Подать заявку в игру</h3>
            <textarea v-model="message" class="input" rows="3" maxlength="1000" placeholder="Расскажите о себе, опыте в системе и идее персонажа…" />
            <div><button type="submit" class="btn btn-primary" :disabled="busy"><Icon name="send" :size="15" /> Отправить заявку</button></div>
          </form>
        </template>
      </div>
    </article>
  </div>
</template>

<style scoped>
.pub-page { max-width: 820px; margin: 24px auto 64px; padding: 0 20px; }
.pub-card { overflow: hidden; }
.pub-cover-wrap { position: relative; }
.pub-cover { width: 100%; height: 240px; }
.pub-badges { position: absolute; left: 14px; top: 14px; display: flex; gap: 6px; flex-wrap: wrap; }
.cpill { display: inline-flex; align-items: center; gap: 4px; padding: 4px 10px; border-radius: 999px; background: rgb(14 14 18 / 74%); color: #fff; font-size: 12.5px; font-weight: 500; }
.cpill-active { background: color-mix(in srgb, var(--accent) 85%, #000); }
.cpill-recruit { background: color-mix(in srgb, var(--success) 86%, #000); }
.pub-body { padding: 20px 24px 24px; }
.pub-meta { display: flex; flex-wrap: wrap; gap: 6px 16px; font-size: 14px; }
.pub-meta > span, .pub-meta > a { display: inline-flex; align-items: center; gap: 5px; }
.pub-sched { display: flex; flex-direction: column; gap: 6px; padding: 10px 14px; border-radius: 10px; background: var(--surface-2); border: 1px solid var(--border); font-size: 14px; }
.pub-sched > div { display: flex; align-items: center; gap: 8px; }
.pub-desc { margin: 0; white-space: pre-wrap; line-height: 1.6; font-size: 15px; }
.pub-contact { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-radius: 10px; background: var(--accent-soft); border: 1px solid color-mix(in srgb, var(--accent) 35%, var(--border)); }
.pub-apply { padding: 14px 16px; border-radius: 12px; background: var(--surface-2); border: 1px solid var(--border); }
@media (max-width: 640px) {
  .pub-page { padding: 0 12px; margin-top: 14px; }
  .pub-cover { height: 170px; }
  .pub-body { padding: 16px; }
}
</style>
