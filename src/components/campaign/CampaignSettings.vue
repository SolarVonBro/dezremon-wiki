<script setup lang="ts">
import { errorText } from '@/data/util'
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { updateCampaign, FORMAT_HINTS, FORMAT_LABELS, STATUS_LABELS, cleanIntro } from '@/data/campaigns'
import { SYSTEM_PRESETS, campaignSystemOf, normalizeCatalogTags, normalizeSystem } from '@/data/catalog'
import { deleteWorldCampaign, setCampaignImage, syncCampaignTag } from '@/data/worldCampaigns'
import { imageUrl } from '@/data/images'
import { useWorld } from '@/stores/world'
import { toLocalInput, fromLocalInput } from './dates'
import CatalogTagPicker from '@/components/common/CatalogTagPicker.vue'
import Icon from '@/components/common/Icon.vue'
import Thumb from '@/components/common/Thumb.vue'
import CampaignCover from './CampaignCover.vue'
import CampaignIntroEditor from './CampaignIntroEditor.vue'
import ImageModal, { type ImageSavePayload } from '@/components/common/ImageModal.vue'
import { openLightbox } from '@/components/viewer/lightbox'
import { toast } from '@/components/common/toast'
import type { Campaign, CampaignFormat, CampaignStatus } from '@/model/types'

const props = defineProps<{ campaign: Campaign; isOwner: boolean }>()
const router = useRouter()
const world = useWorld()
const c = props.campaign
const form = ref({
  name: c.name, description: c.description, status: c.status as CampaignStatus, schedule: c.schedule,
  next: toLocalInput(c.nextSessionAt), format: (c.format ?? null) as CampaignFormat | null,
  intro: (c.intro?.length ? c.intro : [{ name: 'Жанр', value: '' }, { name: 'Система', value: '' }]).map((r) => ({ ...r })),
  isListed: !!c.isListed,
  recruiting: !!c.recruiting,
  maxPlayers: c.maxPlayers ? String(c.maxPlayers) : '',
  system: c.system || campaignSystemOf(c) || world.world?.system || '',
  genres: [...(c.genres ?? [])],
  contact: c.contact ?? '',
})
const busy = ref(false)

function onToggleRecruiting() {
  if (form.value.recruiting) form.value.isListed = true
}
function onToggleListed() {
  if (!form.value.isListed) form.value.recruiting = false
}

async function save() {
  if (!form.value.name.trim()) return
  busy.value = true
  try {
    const name = form.value.name.trim()
    // the live campaign may already carry the new name when the write returns: remember the old one first
    const before = { ...props.campaign }
    const maxP = Number(form.value.maxPlayers)
    const maxPlayers = form.value.maxPlayers.trim() && Number.isFinite(maxP) && maxP >= 1 ? Math.min(30, Math.floor(maxP)) : null
    const recruiting = !!form.value.recruiting
    const isListed = recruiting || !!form.value.isListed
    await updateCampaign(c.id, {
      name, description: form.value.description.trim(), status: form.value.status, schedule: form.value.schedule.trim(),
      nextSessionAt: fromLocalInput(form.value.next), format: form.value.format, intro: cleanIntro(form.value.intro),
      isListed,
      recruiting,
      maxPlayers,
      system: normalizeSystem(form.value.system),
      genres: normalizeCatalogTags(form.value.genres),
      contact: form.value.contact.trim().slice(0, 200),
    })
    if (name !== before.name || form.value.status !== before.status) {
      await syncCampaignTag(before, { name: name !== before.name ? name : undefined, status: form.value.status !== before.status ? form.value.status : undefined })
    }
    toast.success('Сохранено')
  } catch (e: any) { toast.error('Не удалось сохранить: ' + errorText(e)) } finally { busy.value = false }
}

// ---------- pictures: the cover and the page background (unified modal: upload/gallery + focus/zoom + remove) ----------
const editingPic = ref<false | 'cover' | 'background'>(false)
async function savePicture(payload: ImageSavePayload) {
  const which = editingPic.value
  if (!which) return
  busy.value = true
  try {
    if (payload.changed) {
      await setCampaignImage(c.id, which, { file: payload.file, imageId: payload.imageId, crop: payload.crop })
    } else {
      await updateCampaign(c.id, which === 'cover' ? { coverCrop: payload.crop } : { backgroundCrop: payload.crop })
    }
    editingPic.value = false
  } catch (e: any) { toast.error('Не удалось сохранить картинку: ' + errorText(e)) } finally { busy.value = false }
}
async function removePicture() {
  const which = editingPic.value
  if (!which) return
  busy.value = true
  try {
    await setCampaignImage(c.id, which, null)
    editingPic.value = false
  } catch (e: any) { toast.error('Не удалось убрать картинку: ' + errorText(e)) } finally { busy.value = false }
}
async function viewPicture(which: 'cover' | 'background') {
  const cur = props.campaign
  if (which === 'cover') {
    if (!cur.coverImageId && !cur.cover) return
    const src = cur.coverImageId ? await imageUrl(world.access, cur.coverImageId, 'full').catch(() => cur.cover) : cur.cover
    if (src) openLightbox([{ src, caption: cur.name }])
  } else if (cur.backgroundImageId) {
    const src = await imageUrl(world.access, cur.backgroundImageId, 'full').catch(() => null)
    if (src) openLightbox([{ src, caption: `${cur.name} — фон` }])
  }
}

const confirmName = ref('')
async function remove() {
  busy.value = true
  try {
    await deleteWorldCampaign(props.campaign)
    toast.success('Игра удалена')
    void router.replace({ name: 'wcampaigns', params: { wid: world.wid! } })
  } catch (e: any) { toast.error('Не удалось удалить: ' + errorText(e)) } finally { busy.value = false }
}
</script>

<template>
  <div class="stack" style="max-width: 760px">
    <section class="card card-pad stack">
      <h3 class="panel-title" style="margin: 0"><Icon name="settings" /> Игра</h3>
      <label class="field"><span>Название</span><input v-model="form.name" class="input" maxlength="120" /></label>
      <label class="field"><span>Формат</span>
        <select v-model="form.format" class="input" aria-label="Формат игры">
          <option :value="null">— не указан —</option>
          <option v-for="(l, k) in FORMAT_LABELS" :key="k" :value="k">{{ l }} — {{ FORMAT_HINTS[k] }}</option>
        </select>
      </label>
      <label class="field"><span>Описание</span><textarea v-model="form.description" class="input" rows="5" /></label>
      <div class="field"><span>Вводная <span class="faint">(жанр, настроение, система, уровень…)</span></span><CampaignIntroEditor v-model="form.intro" /></div>
      <div class="row gap wrap">
        <label class="field grow"><span>Статус</span>
          <select v-model="form.status" class="input"><option v-for="(l, k) in STATUS_LABELS" :key="k" :value="k">{{ l }}</option></select>
        </label>
        <label class="field grow"><span>Расписание</span><input v-model="form.schedule" class="input" placeholder="По пятницам, 19:00" /></label>
        <label class="field grow"><span>Следующая встреча</span><input v-model="form.next" type="datetime-local" class="input" /></label>
      </div>
      <p class="faint small" style="margin: 0">Тег игры в мире и её музыкальная комната переименуются вместе с ней.</p>
      <div class="cat-box stack-sm">
        <h4 class="cat-title"><Icon name="globe" :size="15" /> Каталог и набор игроков</h4>
        <label class="check">
          <input v-model="form.isListed" type="checkbox" @change="onToggleListed" />
          Показывать игру в общем каталоге «Игры»
        </label>
        <p class="faint small" style="margin: -2px 0 2px">
          Все пользователи сервиса увидят карточку игры, описание, вводную и расписание. Журнал сессий, участники и заметки останутся закрытыми.
        </p>
        <label class="check">
          <input v-model="form.recruiting" type="checkbox" @change="onToggleRecruiting" />
          Открыт набор игроков (желающие смогут подать заявку прямо из каталога)
        </label>
        <div class="row gap wrap" style="margin-top: 4px">
          <label class="field grow">
            <span>Игровая система</span>
            <input v-model="form.system" class="input" list="camp-sys-presets" maxlength="60" placeholder="Pathfinder 2e, D&D 5e…" />
            <datalist id="camp-sys-presets"><option v-for="s in SYSTEM_PRESETS" :key="s" :value="s" /></datalist>
          </label>
          <label class="field" style="width: 170px">
            <span>Лимит игроков</span>
            <input v-model="form.maxPlayers" class="input" type="number" min="1" max="30" placeholder="Без лимита" />
          </label>
        </div>
        <div class="field">
          <span>Жанры и теги игры</span>
          <CatalogTagPicker v-model="form.genres" />
        </div>
        <label class="field">
          <span>Контакт для связи (необязательно)</span>
          <input v-model="form.contact" class="input" maxlength="200" placeholder="Например: Discord @nickname или Telegram" />
        </label>
      </div>
      <div><button class="btn btn-primary" :disabled="busy || !form.name.trim()" @click="save"><Icon name="check" :size="15" /> Сохранить</button></div>
    </section>

    <section class="card card-pad stack pictures">
      <h3 class="panel-title" style="margin: 0"><Icon name="image" /> Оформление</h3>
      <div class="pic-row">
        <CampaignCover :campaign="campaign" hires class="pic-prev" :class="{ zoomable: !!(campaign.cover || campaign.coverImageId) }" :title="campaign.cover || campaign.coverImageId ? 'Открыть крупно' : undefined" @click="viewPicture('cover')" />
        <div class="grow stack-sm">
          <b>Обложка</b>
          <span class="faint small">На странице игры и в списках игр. По щелчку открывается на весь экран.</span>
          <span v-if="campaign.cover && !campaign.coverImageId" class="small old-cover"><Icon name="triangle-alert" :size="13" /> Эта обложка загружена раньше и хранится только маленькой копией, поэтому выглядит размыто. Загрузите её заново — будет чёткой и откроется в полном размере.</span>
          <div class="row gap-sm wrap">
            <button class="btn btn-sm" :disabled="busy" @click="editingPic = 'cover'">
              <Icon :name="campaign.cover || campaign.coverImageId ? 'pencil' : 'image'" :size="14" /> {{ campaign.cover || campaign.coverImageId ? 'Настроить' : 'Выбрать картинку' }}
            </button>
          </div>
        </div>
      </div>
      <div class="pic-row">
        <div class="pic-prev pic-bg" :class="{ zoomable: !!campaign.backgroundImageId }" :title="campaign.backgroundImageId ? 'Открыть крупно' : undefined" @click="viewPicture('background')">
          <Thumb v-if="campaign.backgroundImageId" :id="campaign.backgroundImageId" variant="full" :crop="campaign.backgroundCrop ?? null" />
          <Icon v-else name="image" :size="22" />
        </div>
        <div class="grow stack-sm">
          <b>Фон страницы</b>
          <span class="faint small">Лежит под всей страницей игры (меню не затрагивает), слегка размыт и притемнён, чтобы не мешать читать.</span>
          <div class="row gap-sm wrap">
            <button class="btn btn-sm" :disabled="busy" @click="editingPic = 'background'">
              <Icon :name="campaign.backgroundImageId ? 'pencil' : 'image'" :size="14" /> {{ campaign.backgroundImageId ? 'Настроить' : 'Выбрать картинку' }}
            </button>
          </div>
        </div>
      </div>
    </section>

    <section v-if="isOwner" class="card card-pad stack danger-zone">
      <h3 class="panel-title" style="margin: 0"><Icon name="triangle-alert" /> Удаление</h3>
      <p class="small muted" style="margin: 0">Удалится игра с журналом сессий, списком участников и приглашениями. Статьи мира не затрагиваются, тег игры останется обычным тегом. Чтобы подтвердить, введите название игры.</p>
      <div class="row gap wrap">
        <input v-model="confirmName" class="input" style="max-width: 320px" :placeholder="campaign.name" />
        <button class="btn btn-danger" :disabled="busy || confirmName.trim() !== campaign.name" @click="remove"><Icon name="trash2" :size="14" /> Удалить игру</button>
      </div>
    </section>

    <ImageModal
      v-if="editingPic"
      :title="editingPic === 'cover' ? 'Обложка игры' : 'Фон страницы игры'"
      :image-id="editingPic === 'cover' ? campaign.coverImageId ?? null : campaign.backgroundImageId ?? null"
      :src="editingPic === 'cover' ? campaign.cover : null"
      :initial-crop="editingPic === 'cover' ? campaign.coverCrop ?? null : campaign.backgroundCrop ?? null"
      :kind="editingPic"
      :remove-label="editingPic === 'cover' ? 'Убрать обложку' : 'Убрать фон'"
      :busy="busy"
      :hint="editingPic === 'cover' && campaign.cover && !campaign.coverImageId ? 'Эта обложка загружена раньше и хранится маленькой копией. Загрузите её заново во вкладке «Загрузить новое».' : ''"
      @save="savePicture"
      @remove="removePicture"
      @close="editingPic = false"
    />
  </div>
</template>

<style scoped>
.danger-zone { border-color: color-mix(in srgb, var(--danger) 40%, var(--border)); }
.cat-box { padding: 12px 14px; border-radius: 10px; background: var(--surface-2); border: 1px solid var(--border); }
.cat-title { margin: 0 0 4px; display: inline-flex; align-items: center; gap: 6px; font-size: 14.5px; }
.pic-row { display: flex; gap: 14px; align-items: flex-start; }
.pic-row + .pic-row { border-top: 1px solid var(--border); padding-top: 12px; }
.pic-prev { width: 160px; height: 90px; border-radius: 10px; flex: none; overflow: hidden; }
.pic-prev.zoomable { cursor: zoom-in; }
.old-cover { color: var(--text); display: flex; gap: 6px; align-items: flex-start; }
.old-cover > .icon { color: var(--warning); flex: none; margin-top: 2px; }
.pic-bg { background: var(--surface-3); display: flex; align-items: center; justify-content: center; color: var(--text-faint); }
.pic-bg :deep(img) { width: 100%; height: 100%; object-fit: cover; }
@media (max-width: 520px) { .pic-row { flex-direction: column; } }
</style>
