<script setup lang="ts">
// The campaigns of this world: all of them for its masters, one's own for players. Masters create campaigns here;
// a new campaign gets its tag «⚔ name» in the world and a music room of the same name at once.
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSession } from '@/stores/session'
import { useWorld } from '@/stores/world'
import { FORMAT_HINTS, FORMAT_LABELS, STATUS_LABELS, cleanIntro } from '@/data/campaigns'
import { SYSTEM_PRESETS, normalizeCatalogTags, normalizeSystem } from '@/data/catalog'
import { createWorldCampaign, setCampaignImage, worldCampaigns } from '@/data/worldCampaigns'
import { formatDate, plural, errorText } from '@/data/util'
import { cropStyle, type ImageCrop } from '@/data/crop'
import { imageUrl } from '@/data/images'
import CatalogTagPicker from '@/components/common/CatalogTagPicker.vue'
import Icon from '@/components/common/Icon.vue'
import Modal from '@/components/common/Modal.vue'
import CampaignCover from '@/components/campaign/CampaignCover.vue'
import CampaignIntroEditor from '@/components/campaign/CampaignIntroEditor.vue'
import ImageModal, { type ImageSavePayload } from '@/components/common/ImageModal.vue'
import Thumb from '@/components/common/Thumb.vue'
import { openLightbox } from '@/components/viewer/lightbox'
import { toast } from '@/components/common/toast'
import type { CampaignFormat, CampaignStatus } from '@/model/types'

const route = useRoute()
const router = useRouter()
const session = useSession()
const world = useWorld()
const canCreate = computed(() => world.isMaster && !!world.member)
const uid = computed(() => world.uid ?? '')

const creating = ref(false)
const blankIntro = () => ['Жанр', 'Настроение', 'Система', 'Уровень персонажей'].map((name) => ({ name, value: '' }))
const form = ref({
  name: '', description: '', status: 'active' as CampaignStatus, schedule: '', format: null as CampaignFormat | null,
  intro: blankIntro(),
  isListed: false, recruiting: false, maxPlayers: '', system: '', genres: [] as string[], contact: '',
})
// the cover: a file to upload into the world's gallery on creation, or a picture of the gallery
const coverPick = ref<{ file?: File | null; imageId?: string | null; preview?: string; crop?: ImageCrop | null } | null>(null)
const choosingCover = ref(false)
const busy = ref(false)
function openCreate() {
  form.value = {
    name: '', description: '', status: 'active', schedule: '', format: null, intro: blankIntro(),
    isListed: false, recruiting: false, maxPlayers: '',
    system: world.world?.system ?? '',
    genres: [...(world.world?.genres ?? [])],
    contact: '',
  }
  setCoverPick(null)
  creating.value = true
}
watch(() => route.query.new, (n) => {
  if (n && canCreate.value) openCreate()
  if (n) void router.replace({ query: {} })
}, { immediate: true })

function setCoverPick(p: { file?: File | null; imageId?: string | null; crop?: ImageCrop | null } | null) {
  if (coverPick.value?.preview && (!p || p.file !== coverPick.value.file)) URL.revokeObjectURL(coverPick.value.preview)
  if (!p) { coverPick.value = null; return }
  const preview = p.file ? (p.file === coverPick.value?.file ? coverPick.value.preview : URL.createObjectURL(p.file)) : undefined
  coverPick.value = { file: p.file ?? null, imageId: p.imageId ?? null, preview, crop: p.crop ?? null }
}
function onSaveCover(payload: ImageSavePayload) {
  if (payload.changed) {
    setCoverPick({ file: payload.file, imageId: payload.imageId, crop: payload.crop })
  } else if (coverPick.value) {
    setCoverPick({ file: coverPick.value.file, imageId: coverPick.value.imageId, crop: payload.crop })
  }
  choosingCover.value = false
}
async function viewCoverPick() {
  const p = coverPick.value
  if (!p) return
  const src = p.preview || (p.imageId ? await imageUrl(world.access, p.imageId, 'full').catch(() => null) : null)
  if (src) openLightbox([{ src, caption: form.value.name.trim() || 'Обложка игры' }])
}
async function create() {
  if (!session.user || !form.value.name.trim() || busy.value) return
  busy.value = true
  try {
    const maxP = Number(form.value.maxPlayers)
    const maxPlayers = form.value.maxPlayers.trim() && Number.isFinite(maxP) && maxP >= 1 ? Math.min(30, Math.floor(maxP)) : null
    const recruiting = !!form.value.recruiting
    const cid = await createWorldCampaign(session.me!, {
      name: form.value.name.trim(), description: form.value.description.trim(), status: form.value.status, schedule: form.value.schedule.trim(), cover: null,
      format: form.value.format, intro: cleanIntro(form.value.intro),
      isListed: recruiting || !!form.value.isListed,
      recruiting,
      maxPlayers,
      system: normalizeSystem(form.value.system),
      genres: normalizeCatalogTags(form.value.genres),
      contact: form.value.contact.trim().slice(0, 200),
    })
    if (coverPick.value) await setCampaignImage(cid, 'cover', coverPick.value).catch((e) => toast.error('Обложку сохранить не удалось: ' + errorText(e)))
    creating.value = false
    void router.push({ name: 'wcampaign', params: { wid: world.wid!, cid } })
  } catch (e: any) { toast.error('Не удалось создать игру: ' + errorText(e)) } finally { busy.value = false }
}
</script>

<template>
  <Teleport defer to="#crumbs">
    <RouterLink :to="{ name: 'dashboard', params: { wid: world.wid! } }">{{ world.world?.name }}</RouterLink>
    <Icon name="chevron-right" :size="13" /><span style="color: var(--text)">Игры</span>
  </Teleport>
  <div class="content">
    <div class="page-head">
      <Icon name="swords" :size="30" style="color: var(--accent)" />
      <h1 class="grow">Игры <span class="faint" style="font-size: 20px">{{ worldCampaigns.length }}</span></h1>
      <button v-if="canCreate" class="btn btn-primary" @click="openCreate"><Icon name="plus" :size="16" /> Новая игра</button>
    </div>
    <p class="muted" style="margin: -8px 0 18px; max-width: 760px">
      Игра — то, что идёт за столом в этом мире: участники и их текущие персонажи, вводная, журнал сессий, расписание, музыкальная комната.
      У каждой игры есть тег «⚔ название»: им отмечают статьи, которые к ней относятся.
    </p>

    <div v-if="!worldCampaigns.length" class="card empty">
      <Icon name="swords" :size="34" />
      <p>{{ canCreate ? 'В этом мире пока нет игр.' : 'Вы пока не участвуете ни в одной игре этого мира.' }}</p>
      <button v-if="canCreate" class="btn btn-primary" @click="openCreate"><Icon name="plus" :size="15" /> Создать игру</button>
    </div>
    <div v-else class="camp-grid">
      <RouterLink v-for="c in worldCampaigns" :key="c.id" class="camp-card" :to="{ name: 'wcampaign', params: { wid: world.wid!, cid: c.id } }">
        <CampaignCover :campaign="c" hires class="camp-cover" />
        <div class="camp-body">
          <div class="camp-name">{{ c.name }}</div>
          <div class="row gap-sm wrap" style="margin-top: 4px">
            <span class="badge" :class="{ 'badge-public': c.status === 'active' }">{{ STATUS_LABELS[c.status] }}</span>
            <span v-if="c.format" class="badge">{{ FORMAT_LABELS[c.format] }}</span>
            <span v-if="c.recruiting && c.status !== 'finished'" class="badge badge-public">набор открыт</span>
            <span v-else-if="c.isListed" class="badge">в каталоге</span>
            <span v-if="c.memberUids.includes(uid)" class="badge">{{ c.gmUids.includes(uid) ? 'вы ведёте' : 'вы играете' }}</span>
            <span class="faint small"><Icon name="users" :size="12" /> {{ c.memberUids.length }} {{ plural(c.memberUids.length, 'участник', 'участника', 'участников') }}</span>
          </div>
          <div v-if="c.schedule || (c.nextSessionAt && c.nextSessionAt > Date.now())" class="faint small" style="margin-top: 4px">
            <template v-if="c.nextSessionAt && c.nextSessionAt > Date.now()"><Icon name="calendar-clock" :size="12" /> {{ formatDate(c.nextSessionAt) }}</template>
            <template v-else><Icon name="clock" :size="12" /> {{ c.schedule }}</template>
          </div>
          <div v-if="c.intro?.length" class="camp-intro small">{{ c.intro.slice(0, 3).map((r) => r.value).join(' · ') }}</div>
          <div v-if="c.description" class="camp-desc small muted">{{ c.description }}</div>
        </div>
      </RouterLink>
    </div>

    <Modal v-if="creating" title="Новая игра" width="560px" @close="creating = false">
      <form class="stack" @submit.prevent="create">
        <label class="field"><span>Название</span><input v-model="form.name" class="input" maxlength="120" placeholder="Тени над Вельмором" autofocus /></label>
        <p class="faint small" style="margin: -6px 0 0">Игра пройдёт в мире «{{ world.world?.name }}». В мире появится тег «⚔ {{ form.name.trim() || 'название' }}» и музыкальная комната с тем же названием (её владелец — вы).</p>
        <label class="field"><span>Формат</span>
          <select v-model="form.format" class="input" aria-label="Формат игры">
            <option :value="null">— не указан —</option>
            <option v-for="(l, k) in FORMAT_LABELS" :key="k" :value="k">{{ l }} — {{ FORMAT_HINTS[k] }}</option>
          </select>
        </label>
        <label class="field"><span>Описание</span><textarea v-model="form.description" class="input" rows="3" placeholder="О чём игра, тон, ожидания…" /></label>
        <div class="field"><span>Вводная <span class="faint">(что знать до игры; пустые пункты не сохранятся)</span></span><CampaignIntroEditor v-model="form.intro" /></div>
        <div class="row gap wrap">
          <label class="field grow"><span>Статус</span>
            <select v-model="form.status" class="input"><option v-for="(l, k) in STATUS_LABELS" :key="k" :value="k">{{ l }}</option></select>
          </label>
          <label class="field grow"><span>Расписание</span><input v-model="form.schedule" class="input" placeholder="По пятницам, 19:00" /></label>
        </div>
        <div class="row gap wrap">
          <label class="field grow">
            <span>Игровая система</span>
            <input v-model="form.system" class="input" list="new-camp-sys" maxlength="60" placeholder="Pathfinder 2e, D&D 5e…" />
            <datalist id="new-camp-sys"><option v-for="s in SYSTEM_PRESETS" :key="s" :value="s" /></datalist>
          </label>
          <label class="field" style="width: 150px">
            <span>Лимит игроков</span>
            <input v-model="form.maxPlayers" class="input" type="number" min="1" max="30" placeholder="Без лимита" />
          </label>
        </div>
        <div class="field">
          <span>Жанры игры</span>
          <CatalogTagPicker v-model="form.genres" />
        </div>
        <label class="check">
          <input v-model="form.isListed" type="checkbox" @change="!form.isListed && (form.recruiting = false)" />
          Показывать игру в общем каталоге «Игры»
        </label>
        <label class="check">
          <input v-model="form.recruiting" type="checkbox" @change="form.recruiting && (form.isListed = true)" />
          Открыт набор игроков (желающие смогут подать заявку)
        </label>
        <label v-if="form.isListed" class="field">
          <span>Контакт для связи (необязательно)</span>
          <input v-model="form.contact" class="input" maxlength="200" placeholder="Discord / Telegram…" />
        </label>
        <div class="field"><span>Обложка (необязательно)</span>
          <div class="row gap">
            <button v-if="coverPick" type="button" class="new-cover" title="Открыть крупно" @click="viewCoverPick">
              <img v-if="coverPick.preview" :src="coverPick.preview" :style="cropStyle(coverPick.crop)" alt="" />
              <Thumb v-else-if="coverPick.imageId" :id="coverPick.imageId" variant="full" :crop="coverPick.crop ?? null" />
            </button>
            <button type="button" class="btn btn-sm" @click="choosingCover = true">
              <Icon :name="coverPick ? 'pencil' : 'image'" :size="14" /> {{ coverPick ? 'Настроить обложку' : 'Выбрать картинку' }}
            </button>
          </div>
        </div>
        <div><button class="btn btn-primary" :disabled="busy || !form.name.trim()"><Icon name="plus" :size="15" /> Создать игру</button></div>
      </form>
    </Modal>
    <ImageModal
      v-if="choosingCover"
      title="Обложка игры"
      :image-id="coverPick?.imageId ?? null"
      :src="coverPick?.preview ?? null"
      :has-image="!!coverPick"
      :initial-crop="coverPick?.crop ?? null"
      kind="cover"
      remove-label="Убрать обложку"
      @save="onSaveCover"
      @remove="setCoverPick(null); choosingCover = false"
      @close="choosingCover = false"
    />
  </div>
</template>

<style scoped>
.camp-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 16px; }
.camp-card { display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--border); border-radius: 14px; overflow: hidden; color: var(--text); text-decoration: none !important; transition: border-color .12s, transform .12s; }
.camp-card:hover { border-color: var(--accent); transform: translateY(-2px); }
.camp-cover { height: 120px; }
.new-cover { width: 96px; height: 54px; padding: 0; border: 0; border-radius: 8px; overflow: hidden; display: inline-flex; background: var(--surface-3); cursor: zoom-in; }
.new-cover img, .new-cover :deep(img) { width: 100%; height: 100%; object-fit: cover; }
.camp-body { padding: 12px 14px 14px; display: flex; flex-direction: column; gap: 2px; }
.camp-name { font: 700 22px var(--font-head); line-height: 1.15; }
.camp-intro { margin-top: 6px; color: var(--text-muted); }
.camp-desc { margin-top: 6px; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; white-space: pre-wrap; }
</style>
