<script setup lang="ts">
// One campaign join application with GM actions (Accept as player / Accept as GM / Reject / Remove).
// Reused in CampaignsView («Игры → Заявки») and CampaignMembersAdmin (game settings).
import { ref } from 'vue'
import { useSession } from '@/stores/session'
import { acceptCampaignApplication, cancelCampaignApplication, rejectCampaignApplication } from '@/data/campaignApplications'
import { errorText, formatDate, relativeTime } from '@/data/util'
import Dropdown from '@/components/common/Dropdown.vue'
import Icon from '@/components/common/Icon.vue'
import { toast } from '@/components/common/toast'
import type { Campaign, CampaignApplication, CampaignRole } from '@/model/types'

const props = defineProps<{
  campaign: Pick<Campaign, 'id' | 'name' | 'worldId' | 'worldName'>
  application: CampaignApplication
  showCampaign?: boolean
}>()
const emit = defineEmits<{ done: [] }>()

const session = useSession()
const busy = ref(false)

async function accept(role: CampaignRole) {
  if (!session.user) return
  busy.value = true
  try {
    const { worldAdded } = await acceptCampaignApplication(props.campaign, props.application, role, session.user.uid)
    const roleText = role === 'gm' ? 'мастером' : 'игроком'
    toast.success(
      worldAdded
        ? `${props.application.displayName} принят ${roleText} в игру и добавлен в мир`
        : `${props.application.displayName} принят ${roleText} в игру`,
    )
    emit('done')
  } catch (e: any) {
    toast.error('Не удалось принять заявку: ' + errorText(e))
  } finally {
    busy.value = false
  }
}

async function reject() {
  if (!session.user) return
  busy.value = true
  try {
    await rejectCampaignApplication(props.campaign.id, props.application.uid, session.user.uid)
    toast.success('Заявка отклонена')
    emit('done')
  } catch (e: any) {
    toast.error('Не удалось отклонить: ' + errorText(e))
  } finally {
    busy.value = false
  }
}

async function remove() {
  busy.value = true
  try {
    await cancelCampaignApplication(props.campaign.id, props.application.uid)
    toast.success('Заявка удалена')
    emit('done')
  } catch (e: any) {
    toast.error('Не удалось удалить: ' + errorText(e))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="car" :class="{ rejected: application.status === 'rejected' }">
    <span class="avatar round" style="width: 38px; height: 38px">
      <img v-if="application.photoURL" :src="application.photoURL" alt="" referrerpolicy="no-referrer" />
      <Icon v-else name="user" :size="17" />
    </span>
    <div class="grow car-body">
      <div>
        <RouterLink class="car-name" :to="{ name: 'user', params: { uid: application.uid } }"><b>{{ application.displayName }}</b></RouterLink>
        <span v-if="application.email" class="faint small"> · {{ application.email }}</span>
      </div>
      <div class="faint small">
        <template v-if="showCampaign">в игру <b>{{ campaign.name }}</b> · </template>
        <span :title="formatDate(application.createdAt)">{{ relativeTime(application.createdAt) }}</span>
        <template v-if="application.status === 'rejected'">
          · <span class="danger-text">отклонена {{ application.decidedAt ? formatDate(application.decidedAt) : '' }}</span>
        </template>
      </div>
      <blockquote v-if="application.message" class="car-msg">{{ application.message }}</blockquote>
    </div>
    <div class="car-actions">
      <button class="btn btn-sm btn-primary" :disabled="busy" @click="accept('player')">
        <Icon name="check" :size="14" /> Принять
      </button>
      <button v-if="application.status === 'pending'" class="btn btn-sm" :disabled="busy" @click="reject">
        Отклонить
      </button>
      <Dropdown placement="bottom-end">
        <template #trigger>
          <button class="icon-btn" title="Ещё" :disabled="busy"><Icon name="more-horizontal" /></button>
        </template>
        <div class="menu">
          <button class="menu-item" @click="accept('gm')"><Icon name="crown" :size="15" /> Принять со-мастером</button>
          <button v-if="application.status === 'pending'" class="menu-item" @click="reject"><Icon name="x" :size="15" /> Отклонить</button>
          <button v-else class="menu-item danger" @click="remove"><Icon name="trash2" :size="15" /> Удалить заявку</button>
        </div>
      </Dropdown>
    </div>
  </div>
</template>

<style scoped>
.car { display: flex; gap: 12px; align-items: flex-start; padding: 10px 0; border-top: 1px solid var(--border); }
.car:first-of-type { border-top: 0; }
.car.rejected { opacity: .7; }
.car-body { min-width: 0; }
.car-name { color: var(--text); text-decoration: none; }
.car-name:hover { color: var(--accent); }
.car-msg {
  margin: 6px 0 0; padding: 6px 10px; border-left: 3px solid var(--accent);
  background: var(--surface-2); border-radius: 0 6px 6px 0; white-space: pre-wrap; font-size: 14px;
}
.car-actions { display: flex; gap: 6px; align-items: center; flex-shrink: 0; }
.danger-text { color: var(--danger); }
@media (max-width: 640px) {
  .car { flex-wrap: wrap; }
  .car-actions { width: 100%; justify-content: flex-end; }
}
</style>
