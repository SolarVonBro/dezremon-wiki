<script setup lang="ts">
// Settings → the campaign's players: members of the world are added here (or in the member's card in the world's
// «Участники и права»), made co-GMs or removed; people outside the world come in by an invite link.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useSession } from '@/stores/session'
import { useWorld } from '@/stores/world'
import {
  ROLE_LABELS, addParticipants, createCampaignInvite, deleteCampaignInvite, inviteUrl, removeParticipant, setParticipantRole, watchCampaignInvites,
} from '@/data/campaigns'
import { watchCampaignApplications } from '@/data/campaignApplications'
import { characterIdsOf } from '@/data/access'
import { formatDate, relativeTime, errorText } from '@/data/util'
import CampaignApplicationRow from './CampaignApplicationRow.vue'
import Icon from '@/components/common/Icon.vue'
import MemberPicker from '@/components/common/MemberPicker.vue'
import { toast } from '@/components/common/toast'
import type { Campaign, CampaignApplication, CampaignInvite, CampaignParticipant, CampaignRole } from '@/model/types'

const props = defineProps<{ campaign: Campaign; participants: CampaignParticipant[] }>()
const session = useSession()
const world = useWorld()
const uid = computed(() => world.uid ?? '')
const busy = ref(false)

async function run(fn: () => Promise<unknown>, ok?: string) {
  busy.value = true
  try { await fn(); if (ok) toast.success(ok) } catch (e: any) { toast.error('Не удалось: ' + errorText(e)) } finally { busy.value = false }
}

// ---------- players ----------
const inCampaign = computed(() => props.participants.map((p) => p.uid))
// a participant as the world knows him now (the participant record keeps the name and picture of when he joined)
const memberOf = (uid: string) => world.members.find((m) => m.uid === uid)
const nameOf = (p: CampaignParticipant) => memberOf(p.uid)?.displayName || p.displayName
const photoOf = (p: CampaignParticipant) => (memberOf(p.uid) ? memberOf(p.uid)!.photoURL : p.photoURL)
const people = computed(() => [...props.participants].sort((a, b) => (a.role === b.role ? nameOf(a).localeCompare(nameOf(b), 'ru') : a.role === 'gm' ? -1 : 1)))
const adding = ref<string | null>(null)
function add(u: string) {
  adding.value = null
  const m = world.members.find((x) => x.uid === u)
  if (!m || inCampaign.value.includes(u)) return
  // the characters the member plays in the world become his current ones in the campaign when they carry its tag
  const tagged = characterIdsOf(m).filter((id) => props.campaign.tagId && world.getAny(id)?.tagIds?.includes(props.campaign.tagId))
  void run(() => addParticipants(props.campaign.id, [{ uid: m.uid, displayName: m.displayName, photoURL: m.photoURL, characters: tagged }]), `${m.displayName} в игре`)
}
function setRole(p: CampaignParticipant, role: CampaignRole) { void run(() => setParticipantRole(props.campaign.id, p.uid, role)) }
function remove(p: CampaignParticipant) {
  if (!confirm(`Убрать «${nameOf(p)}» из игры? Участником мира он останется.`)) return
  void run(() => removeParticipant(props.campaign.id, p.uid), `${nameOf(p)} больше не в игре`)
}

// ---------- invites & applications ----------
const invites = ref<CampaignInvite[]>([])
const applications = ref<CampaignApplication[]>([])
let stopInv: (() => void) | null = null
let stopApps: (() => void) | null = null
watch(() => props.campaign.id, (cid) => {
  stopInv?.(); stopApps?.()
  stopInv = watchCampaignInvites(cid, (r) => { invites.value = r.filter((i) => !i.expiresAt || i.expiresAt > Date.now()) })
  stopApps = watchCampaignApplications(cid, (r) => { applications.value = r })
}, { immediate: true })
onBeforeUnmount(() => { stopInv?.(); stopApps?.() })
const pendingApps = computed(() => applications.value.filter((a) => a.status === 'pending'))
const inv = ref({ role: 'player' as CampaignRole, days: 14 as number | null })
async function createInvite() {
  if (!session.user) return
  await run(async () => {
    const code = await createCampaignInvite(props.campaign, session.user!.uid, inv.value.role, inv.value.days, world.isMaster)
    await navigator.clipboard.writeText(inviteUrl(props.campaign.id, code)).catch(() => {})
  }, 'Ссылка создана и скопирована')
}
function copy(i: CampaignInvite) {
  void navigator.clipboard.writeText(inviteUrl(props.campaign.id, i.code)).then(() => toast.success('Ссылка скопирована'))
}
function revoke(i: CampaignInvite) { void run(() => deleteCampaignInvite(props.campaign, i)) }
</script>

<template>
  <div class="stack">
    <section v-if="applications.length" class="card card-pad stack-sm">
      <div class="row gap">
        <h3 class="panel-title grow" style="margin: 0">
          <Icon name="mail" /> Заявки в игру
          <span v-if="pendingApps.length" class="badge" style="background: var(--danger); color: #fff">{{ pendingApps.length }}</span>
        </h3>
      </div>
      <CampaignApplicationRow v-for="a in applications" :key="a.uid" :campaign="campaign" :application="a" />
    </section>

    <div class="cma-grid">
    <section class="card card-pad stack-sm">
      <h3 class="panel-title" style="margin: 0"><Icon name="users" /> Участники игры</h3>
      <div v-for="p in people" :key="p.uid" class="rel-row cma-row">
        <span class="avatar round" style="width: 28px; height: 28px"><img v-if="photoOf(p)" :src="photoOf(p)!" alt="" referrerpolicy="no-referrer" /><Icon v-else name="user" :size="14" /></span>
        <span class="grow" style="min-width: 0"><b>{{ nameOf(p) }}</b> <span class="badge" :class="{ 'badge-public': p.role === 'gm' }">{{ ROLE_LABELS[p.role] }}</span>
          <span v-if="p.uid === campaign.ownerId" class="badge">создатель</span><span v-if="p.uid === uid" class="faint small"> (вы)</span></span>
        <template v-if="p.uid !== campaign.ownerId">
          <button v-if="p.role === 'player'" class="icon-btn" title="Сделать мастером (со-ведущим)" :disabled="busy" @click="setRole(p, 'gm')"><Icon name="crown" :size="15" /></button>
          <button v-else class="icon-btn" title="Сделать игроком" :disabled="busy" @click="setRole(p, 'player')"><Icon name="user" :size="15" /></button>
          <button class="icon-btn" title="Убрать из игры" :disabled="busy" @click="remove(p)"><Icon name="user-x" :size="15" /></button>
        </template>
      </div>
      <div class="field" style="margin-top: 6px"><span>Добавить участника мира</span>
        <MemberPicker :model-value="adding" :exclude="inCampaign" label="Добавить в игру" placeholder="Выберите участника мира…" @update:model-value="add" />
      </div>
      <span class="faint small">Добавлять игроков можно и в мире: «Участники и права» → карточка участника → «Игры». Персонажи участника с тегом игры сразу станут его текущими.</span>
    </section>

    <section class="card card-pad stack-sm">
      <h3 class="panel-title" style="margin: 0"><Icon name="user-plus" /> Пригласить по ссылке</h3>
      <p class="muted small" style="margin: 0">Для тех, кого ещё нет в мире: по ссылке человек войдёт в игру{{ world.isMaster ? ` и в мир «${campaign.worldName}»` : '' }}.</p>
      <div class="row gap wrap">
        <select v-model="inv.role" class="input" style="width: auto"><option value="player">Игроком</option><option value="gm">Мастером</option></select>
        <select v-model="inv.days" class="input" style="width: auto">
          <option :value="1">на сутки</option><option :value="7">на неделю</option><option :value="14">на 2 недели</option><option :value="30">на месяц</option><option :value="null">бессрочно</option>
        </select>
        <button class="btn btn-primary" :disabled="busy" @click="createInvite"><Icon name="link" :size="15" /> Создать ссылку</button>
      </div>
      <div v-if="invites.length" class="stack-sm">
        <div class="section-title" style="margin: 6px 0 0">Действующие ссылки</div>
        <div v-for="i in invites" :key="i.code" class="inv-row">
          <div class="grow" style="min-width: 0">
            <div class="small"><b>{{ ROLE_LABELS[i.role] }}</b>{{ i.worldInviteCode ? ' + доступ к миру' : '' }}</div>
            <div class="faint small">{{ i.expiresAt ? 'до ' + formatDate(i.expiresAt) : 'бессрочно' }} · создана {{ relativeTime(i.createdAt) }}</div>
          </div>
          <button class="icon-btn" title="Скопировать ссылку" @click="copy(i)"><Icon name="copy" :size="15" /></button>
          <button class="icon-btn" title="Отозвать" @click="revoke(i)"><Icon name="trash2" :size="15" /></button>
        </div>
      </div>
    </section>
  </div>
  </div>
</template>

<style scoped>
.cma-grid { display: grid; grid-template-columns: minmax(0, 1fr) 380px; gap: 18px; align-items: start; }
.cma-row { gap: 10px; }
.inv-row { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border: 1px solid var(--border); border-radius: 8px; }
@media (max-width: 960px) { .cma-grid { grid-template-columns: minmax(0, 1fr); } }
</style>
