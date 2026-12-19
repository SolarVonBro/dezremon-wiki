<script setup lang="ts">
// Public game details modal for non-members (and quick preview from the «Игры» catalog).
// Shows cover, metadata, intro, description, schedule, seats, world link, contact, and application form.
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useSession } from '@/stores/session'
import { FORMAT_LABELS, STATUS_LABELS } from '@/data/campaigns'
import { campaignGenresOf, campaignPlayerCounts, campaignSystemOf } from '@/data/catalog'
import { cancelCampaignApplication, sendCampaignApplication } from '@/data/campaignApplications'
import { errorText, formatDate, plural, untilTime } from '@/data/util'
import CampaignCover from './CampaignCover.vue'
import Icon from '@/components/common/Icon.vue'
import Modal from '@/components/common/Modal.vue'
import { toast } from '@/components/common/toast'
import type { Campaign, CampaignApplication, PublicProfile } from '@/model/types'

const props = defineProps<{
  campaign: Campaign
  ownerProfile?: PublicProfile | null
  canOpenGame?: boolean
  worldAccessible?: boolean
  myApplication?: CampaignApplication | null
  initialApply?: boolean
}>()
const emit = defineEmits<{
  close: []
  applied: [app: CampaignApplication]
  cancelled: [cid: string]
}>()

const session = useSession()
const router = useRouter()

const applying = ref(!!props.initialApply)
const message = ref('')
const busy = ref(false)

watch(() => props.initialApply, (v) => { if (v) applying.value = true })

const seats = computed(() => campaignPlayerCounts(props.campaign))
const system = computed(() => campaignSystemOf(props.campaign))
const genres = computed(() => campaignGenresOf(props.campaign))
const ownerName = computed(() => props.campaign.ownerName || props.ownerProfile?.displayName || 'Мастер')
const ownerPhoto = computed(() => props.ownerProfile?.photoURL ?? null)
const upcomingNext = computed(() => (props.campaign.nextSessionAt && props.campaign.nextSessionAt > Date.now() ? props.campaign.nextSessionAt : null))
const gameTarget = computed(() => (props.campaign.worldId ? { name: 'wcampaign', params: { wid: props.campaign.worldId, cid: props.campaign.id } } : { name: 'campaign', params: { cid: props.campaign.id } }))
const canApply = computed(() => !props.canOpenGame && !!props.campaign.recruiting && props.campaign.status !== 'finished')

function copyLink() {
  const url = `${location.origin}${location.pathname}#/c/${props.campaign.id}`
  void navigator.clipboard?.writeText(url).then(() => toast.success('Ссылка на игру скопирована'))
}

function startApply() {
  if (!session.user) {
    void router.push({ name: 'login', query: { next: `/c/${props.campaign.id}` } })
    return
  }
  applying.value = true
}

async function submit() {
  if (!session.user || busy.value) return
  busy.value = true
  try {
    const app = await sendCampaignApplication(props.campaign, session.me!, message.value)
    applying.value = false
    message.value = ''
    toast.success('Заявка отправлена мастеру игры')
    emit('applied', app)
  } catch (e: any) {
    toast.error(e?.message ?? errorText(e))
  } finally {
    busy.value = false
  }
}

async function withdraw() {
  if (!session.user || busy.value) return
  busy.value = true
  try {
    await cancelCampaignApplication(props.campaign.id, session.user.uid)
    toast.info(props.myApplication?.status === 'rejected' ? 'Заявка удалена' : 'Заявка отменена')
    emit('cancelled', props.campaign.id)
  } catch (e: any) {
    toast.error('Не удалось: ' + errorText(e))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Modal :title="campaign.name" width="680px" @close="emit('close')">
    <div class="cpm">
      <div class="cpm-cover-wrap">
        <CampaignCover :campaign="campaign" hires class="cpm-cover" />
        <div class="cpm-cover-badges">
          <span class="cpill" :class="{ 'cpill-active': campaign.status === 'active' }">{{ STATUS_LABELS[campaign.status] }}</span>
          <span v-if="campaign.format" class="cpill">{{ FORMAT_LABELS[campaign.format] }}</span>
          <span v-if="campaign.recruiting && campaign.status !== 'finished'" class="cpill cpill-recruit">
            <Icon name="user-plus" :size="11" /> Набор открыт
          </span>
        </div>
      </div>

      <!-- Quick facts bar -->
      <div class="cpm-facts">
        <span v-if="campaign.worldName" class="cpm-fact">
          <Icon name="globe" :size="14" />
          <RouterLink v-if="campaign.worldId && worldAccessible" :to="{ name: 'dashboard', params: { wid: campaign.worldId } }" @click="emit('close')">
            {{ campaign.worldName }}
          </RouterLink>
          <span v-else>{{ campaign.worldName }}</span>
        </span>
        <span v-if="system" class="cpm-fact"><Icon name="dices" :size="14" /> {{ system }}</span>
        <RouterLink class="cpm-fact cpm-owner" :to="{ name: 'user', params: { uid: campaign.ownerId } }" @click="emit('close')">
          <span class="cpm-av"><img v-if="ownerPhoto" :src="ownerPhoto" alt="" referrerpolicy="no-referrer" /><Icon v-else name="crown" :size="11" /></span>
          <span>{{ ownerName }}</span>
        </RouterLink>
        <span class="cpm-fact">
          <Icon name="users" :size="14" />
          <template v-if="seats.maxPlayers !== null">
            {{ seats.players }} / {{ seats.maxPlayers }} {{ plural(seats.maxPlayers, 'игрок', 'игрока', 'игроков') }}
            <span v-if="campaign.recruiting" class="seats-tag" :class="{ full: !seats.hasFreeSeats }">
              {{ seats.hasFreeSeats ? `свободно ${seats.freeSeats}` : 'мест нет' }}
            </span>
          </template>
          <template v-else>
            {{ seats.total }} {{ plural(seats.total, 'участник', 'участника', 'участников') }}
          </template>
        </span>
      </div>

      <!-- Schedule / Next session -->
      <div v-if="upcomingNext || campaign.schedule" class="cpm-schedule">
        <div v-if="upcomingNext" class="cpm-sched-item">
          <Icon name="calendar-clock" :size="16" class="accent-ico" />
          <span><b>Ближайшая сессия:</b> {{ formatDate(upcomingNext) }} <span class="faint">({{ untilTime(upcomingNext) }})</span></span>
        </div>
        <div v-if="campaign.schedule" class="cpm-sched-item">
          <Icon name="clock" :size="15" class="faint" />
          <span><b>Расписание:</b> {{ campaign.schedule }}</span>
        </div>
      </div>

      <!-- Genres -->
      <div v-if="genres.length" class="row gap-sm wrap">
        <span v-for="g in genres" :key="g" class="badge">{{ g }}</span>
      </div>

      <!-- Description -->
      <div v-if="campaign.description" class="cpm-sec">
        <div class="cpm-sec-title">Об игре</div>
        <p class="cpm-desc">{{ campaign.description }}</p>
      </div>

      <!-- Intro -->
      <div v-if="campaign.intro?.length" class="cpm-sec">
        <div class="cpm-sec-title">Вводная</div>
        <dl class="facts cpm-intro">
          <template v-for="(r, i) in campaign.intro" :key="i">
            <dt>{{ r.name }}</dt>
            <dd>{{ r.value }}</dd>
          </template>
        </dl>
      </div>

      <!-- Contact -->
      <div v-if="campaign.contact" class="cpm-contact">
        <Icon name="message-square" :size="15" class="accent-ico" />
        <span><b>Связь с мастером:</b> {{ campaign.contact }}</span>
      </div>

      <!-- Existing application status -->
      <div v-if="myApplication && !canOpenGame" class="cpm-app-status" :class="myApplication.status">
        <Icon :name="myApplication.status === 'pending' ? 'clock' : 'x'" :size="16" />
        <div class="grow">
          <template v-if="myApplication.status === 'pending'">
            <b>Заявка отправлена {{ formatDate(myApplication.createdAt) }}.</b> Мастер рассмотрит её и сможет добавить вас в игру.
          </template>
          <template v-else>
            <b>Мастер отклонил вашу заявку.</b> Вы можете удалить её, если захотите подать снова позже.
          </template>
        </div>
        <button class="btn btn-sm btn-ghost" :disabled="busy" @click="withdraw">
          {{ myApplication.status === 'pending' ? 'Отменить' : 'Удалить' }}
        </button>
      </div>

      <!-- Application form -->
      <form v-else-if="applying && canApply" class="cpm-apply-box stack-sm" @submit.prevent="submit">
        <div class="cpm-sec-title" style="margin: 0">Заявка на участие в игре</div>
        <textarea
          v-model="message"
          class="input"
          rows="3"
          maxlength="1000"
          placeholder="Расскажите о себе, опыте в системе, удобном времени и идее персонажа…"
          autofocus
        />
        <div class="row gap-sm wrap" style="justify-content: space-between">
          <span class="faint small">Мастер увидит ваше имя «{{ session.displayName() }}» и почту {{ session.user?.email }}.</span>
          <div class="row gap-sm">
            <button type="button" class="btn btn-sm btn-ghost" @click="applying = false">Отмена</button>
            <button type="submit" class="btn btn-sm btn-primary" :disabled="busy">
              <Icon name="send" :size="14" /> Отправить заявку
            </button>
          </div>
        </div>
      </form>
    </div>

    <template #footer>
      <button type="button" class="btn btn-ghost btn-sm" @click="copyLink">
        <Icon name="link" :size="14" /> Скопировать ссылку
      </button>
      <span class="grow" />
      <RouterLink v-if="campaign.worldId && worldAccessible" class="btn btn-sm" :to="{ name: 'dashboard', params: { wid: campaign.worldId } }" @click="emit('close')">
        <Icon name="globe" :size="14" /> Открыть мир
      </RouterLink>
      <RouterLink v-if="canOpenGame" class="btn btn-primary btn-sm" :to="gameTarget" @click="emit('close')">
        <Icon name="swords" :size="14" /> Открыть игру
      </RouterLink>
      <button v-else-if="canApply && !myApplication && !applying" type="button" class="btn btn-primary btn-sm" @click="startApply">
        <Icon name="user-plus" :size="14" /> {{ session.user ? 'Подать заявку' : 'Войти и подать заявку' }}
      </button>
      <button type="button" class="btn btn-sm" @click="emit('close')">Закрыть</button>
    </template>
  </Modal>
</template>

<style scoped>
.cpm { display: flex; flex-direction: column; gap: 14px; }
.cpm-cover-wrap { position: relative; border-radius: 12px; overflow: hidden; }
.cpm-cover { width: 100%; height: 200px; }
.cpm-cover-badges { position: absolute; left: 10px; top: 10px; display: flex; gap: 6px; flex-wrap: wrap; }
.cpill {
  display: inline-flex; align-items: center; gap: 4px; padding: 3px 9px; border-radius: 999px;
  background: rgb(14 14 18 / 74%); backdrop-filter: blur(4px); color: #fff; font-size: 12px; font-weight: 500;
}
.cpill-active { background: color-mix(in srgb, var(--accent) 85%, #000); }
.cpill-recruit { background: color-mix(in srgb, var(--success) 86%, #000); }

.cpm-facts { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; font-size: 14px; color: var(--text-muted); }
.cpm-fact { display: inline-flex; align-items: center; gap: 5px; }
.cpm-owner { color: var(--text); text-decoration: none; font-weight: 500; }
.cpm-owner:hover { color: var(--accent); }
.cpm-av {
  width: 20px; height: 20px; border-radius: 50%; overflow: hidden; background: var(--surface-3);
  display: inline-flex; align-items: center; justify-content: center;
}
.cpm-av img { width: 100%; height: 100%; object-fit: cover; }
.seats-tag { padding: 1px 7px; border-radius: 999px; font-size: 11.5px; background: color-mix(in srgb, var(--success) 16%, transparent); color: var(--success); font-weight: 600; }
.seats-tag.full { background: var(--surface-3); color: var(--text-faint); }

.cpm-schedule {
  display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border-radius: 10px;
  background: var(--surface-2); border: 1px solid var(--border); font-size: 14px;
}
.cpm-sched-item { display: flex; align-items: center; gap: 8px; }
.accent-ico { color: var(--accent); flex-shrink: 0; }

.cpm-sec { display: flex; flex-direction: column; gap: 6px; }
.cpm-sec-title { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; color: var(--text-faint); }
.cpm-desc { margin: 0; white-space: pre-wrap; line-height: 1.55; font-size: 14.5px; }
.cpm-intro { margin: 0; }
.cpm-intro dd { white-space: pre-wrap; }

.cpm-contact {
  display: flex; align-items: center; gap: 8px; padding: 9px 12px; border-radius: 10px;
  background: var(--accent-soft); border: 1px solid color-mix(in srgb, var(--accent) 35%, var(--border));
  font-size: 14px;
}

.cpm-app-status {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 10px 12px; border-radius: 10px;
  background: color-mix(in srgb, var(--accent) 12%, var(--surface-2));
  border: 1px solid color-mix(in srgb, var(--accent) 35%, var(--border)); font-size: 13.5px;
}
.cpm-app-status.rejected {
  background: color-mix(in srgb, var(--danger) 10%, var(--surface-2));
  border-color: color-mix(in srgb, var(--danger) 35%, var(--border));
}
.cpm-apply-box {
  padding: 12px; border-radius: 10px; background: var(--surface-2);
  border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border));
}
@media (max-width: 560px) { .cpm-cover { height: 150px; } }
</style>
