<script setup lang="ts">
// Service Admin → Новости: create, edit, publish, pin, attach cover & inline images,
// auto-fill short/detailed release notes from selected SemVer versions, and mirror into a Telegram forum topic.
import { computed, defineAsyncComponent, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSession } from '@/stores/session'
import { APP_VERSION, buildNewsHtmlFromReleases, RELEASES } from '@/data/changelog'
import {
  deleteNewsPost, listAllNews, newsUrl, readTelegramConfig, saveNewsPost,
} from '@/data/news'
import { imageBlob, imageIdsInHtml, isServiceImageId, uploadServiceImage } from '@/data/images'
import { isDistinctNewsSummary, sendNewsToTelegram, validateTelegramConfig } from '@/data/telegram'
import { errorText, formatDate, relativeTime } from '@/data/util'
import Icon from '@/components/common/Icon.vue'
import ServiceImage from '@/components/common/ServiceImage.vue'
import ImageModal, { type ImageSavePayload } from '@/components/common/ImageModal.vue'
import { toast } from '@/components/common/toast'
import type { ImageCrop } from '@/data/crop'
import type { NewsPost, TelegramNewsConfig } from '@/model/types'

const RichEditor = defineAsyncComponent(() => import('@/components/editor/RichEditor.vue'))

const emit = defineEmits<{ 'open-telegram-settings': [] }>()
const route = useRoute()
const router = useRouter()
const session = useSession()

const posts = ref<NewsPost[]>([])
const tgConfig = ref<TelegramNewsConfig | null>(null)
const loading = ref(true)

// Editor state
const mode = ref<'list' | 'edit'>('list')
const editingPost = ref<NewsPost | null>(null)
const editorKey = ref(0)
const editorRef = ref<InstanceType<typeof RichEditor> | null>(null)
const coverModal = ref(false)
const coverBusy = ref(false)
const saving = ref('')
const sendingId = ref<string | null>(null)

const form = ref({
  title: '',
  summary: '',
  initialHtml: '',
  coverImageId: null as string | null,
  coverCrop: null as ImageCrop | null,
  versions: [] as string[],
  published: true,
  pinned: false,
  sendToTelegram: false,
})
const versionDetail = ref<'short' | 'long'>('short')

const tgValidationErr = computed(() => (tgConfig.value ? validateTelegramConfig(tgConfig.value) : 'Загрузка…'))
const tgReady = computed(() => !!tgConfig.value && !tgValidationErr.value)

async function load() {
  loading.value = true
  try {
    const [list, tg] = await Promise.all([listAllNews(), readTelegramConfig()])
    posts.value = list
    tgConfig.value = tg
  } catch (e) {
    toast.error('Не удалось загрузить новости: ' + errorText(e))
  } finally {
    loading.value = false
  }
}

onMounted(async () => {
  await load()
  const editId = typeof route.query.edit === 'string' ? route.query.edit : ''
  if (editId) {
    const found = posts.value.find((p) => p.id === editId)
    if (found) startEdit(found)
    void router.replace({ name: 'admin', params: { tab: 'news' } })
  }
})

function startNew(prefillVersion?: string) {
  editingPost.value = null
  const versions = prefillVersion ? [prefillVersion] : []
  const built = versions.length ? buildNewsHtmlFromReleases(versions, versionDetail.value) : { suggestedTitle: '', html: '' }
  form.value = {
    title: built.suggestedTitle,
    summary: '',
    initialHtml: built.html,
    coverImageId: null,
    coverCrop: null,
    versions,
    published: true,
    pinned: false,
    sendToTelegram: Boolean(tgReady.value && tgConfig.value?.enabledByDefault),
  }
  editorKey.value++
  mode.value = 'edit'
}

function startEdit(p: NewsPost) {
  editingPost.value = p
  form.value = {
    title: p.title,
    summary: isDistinctNewsSummary(p.summary, p.html) ? p.summary : '',
    initialHtml: p.html,
    coverImageId: p.coverImageId,
    coverCrop: p.coverCrop ? { ...p.coverCrop } : null,
    versions: [...p.versions],
    published: p.published,
    pinned: p.pinned,
    sendToTelegram: !p.telegramSentAt && p.published && Boolean(tgReady.value && tgConfig.value?.enabledByDefault),
  }
  editorKey.value++
  mode.value = 'edit'
}

function backToList() {
  mode.value = 'list'
  editingPost.value = null
}

function toggleVersion(ver: string) {
  const idx = form.value.versions.indexOf(ver)
  if (idx >= 0) form.value.versions.splice(idx, 1)
  else form.value.versions.push(ver)
}

function applyVersionsToEditor(append: boolean) {
  if (!form.value.versions.length) {
    toast.info('Сначала выберите одну или несколько версий')
    return
  }
  const { suggestedTitle, html } = buildNewsHtmlFromReleases(form.value.versions, versionDetail.value)
  if (!form.value.title.trim() && suggestedTitle) {
    form.value.title = suggestedTitle
  }
  const ed = editorRef.value
  if (!ed) {
    form.value.initialHtml = append ? `${form.value.initialHtml}${html}` : html
    return
  }
  const cur = ed.getHTML()
  const hasText = cur.replace(/<[^>]+>/g, '').trim().length > 0
  if (!append && hasText && !confirm('Заменить текущий текст новости описанием выбранных версий? (Нажмите Отмена и используйте «Дописать в конец», чтобы сохранить текст.)')) {
    return
  }
  const nextHtml = append && hasText ? `${cur}${html}` : html
  ed.setHTML(nextHtml)
  toast.success(append ? 'Описание версий добавлено в конец' : 'Описание версий вставлено в редактор')
}

async function onCoverSave(payload: ImageSavePayload) {
  if (!session.user) return
  coverBusy.value = true
  try {
    if (payload.file) {
      const meta = await uploadServiceImage(session.user.uid, payload.file, { name: payload.file.name || 'cover' })
      form.value.coverImageId = meta.id
      form.value.coverCrop = payload.crop
    } else {
      form.value.coverCrop = payload.crop
    }
    coverModal.value = false
  } catch (e) {
    toast.error('Не удалось загрузить обложку: ' + errorText(e))
  } finally {
    coverBusy.value = false
  }
}

function onCoverRemove() {
  form.value.coverImageId = null
  form.value.coverCrop = null
  coverModal.value = false
}

watch(() => form.value.published, (pub) => {
  if (!pub) form.value.sendToTelegram = false
})

async function save() {
  if (!session.me || saving.value) return
  if (!form.value.title.trim()) {
    toast.error('Укажите заголовок новости')
    return
  }
  if ((editorRef.value?.pendingUploads ?? 0) > 0) {
    toast.info('Дождитесь окончания загрузки изображений в редакторе…')
    return
  }
  saving.value = 'Сохраняю новость…'
  try {
    const html = editorRef.value?.getHTML() ?? form.value.initialHtml
    const saved = await saveNewsPost({
      title: form.value.title.trim(),
      summary: form.value.summary.trim(),
      html,
      coverImageId: form.value.coverImageId,
      coverCrop: form.value.coverCrop,
      versions: [...form.value.versions],
      published: form.value.published,
      pinned: form.value.pinned,
      publishedAt: editingPost.value?.publishedAt || Date.now(),
      createdBy: session.me.uid,
      authorName: session.me.displayName || session.me.email || 'Администратор',
    }, editingPost.value)

    let finalPost = saved

    if (form.value.published && form.value.sendToTelegram && tgConfig.value && tgReady.value) {
      saving.value = 'Отправляю в Telegram-топик…'
      try {
        // Prefer cover image; if none, fall back to the first uploaded service image in the body
        let coverBlob: Blob | null = null
        const imgId = saved.coverImageId ?? imageIdsInHtml(saved.html).find(isServiceImageId) ?? null
        if (imgId) {
          coverBlob = await imageBlob(null, imgId).catch(() => null)
        }
        const tgRes = await sendNewsToTelegram(tgConfig.value, saved, {
          siteUrl: newsUrl(saved.id),
          coverBlob,
        })
        finalPost = await saveNewsPost({
          ...saved,
          telegramSentAt: Date.now(),
          telegramMessageId: tgRes.messageId || null,
        }, saved)
        toast.success('Новость сохранена и отправлена в Telegram-топик')
      } catch (tgErr) {
        toast.error('Новость сохранена на сайте, но отправка в Telegram не удалась: ' + errorText(tgErr))
      }
    } else {
      toast.success(saved.published ? 'Новость опубликована' : 'Черновик сохранён')
    }

    await load()
    editingPost.value = finalPost
    await nextTick()
    backToList()
  } catch (e) {
    toast.error('Не удалось сохранить новость: ' + errorText(e))
  } finally {
    saving.value = ''
  }
}

async function togglePin(p: NewsPost) {
  try {
    await saveNewsPost({ ...p, pinned: !p.pinned }, p)
    await load()
    toast.success(p.pinned ? 'Откреплено' : 'Закреплено наверху')
  } catch (e) {
    toast.error(errorText(e))
  }
}

async function sendExistingToTelegram(p: NewsPost) {
  if (!tgConfig.value || !tgReady.value || sendingId.value) return
  if (p.telegramSentAt && !confirm(`Новость «${p.title}» уже отправлялась в Telegram (${formatDate(p.telegramSentAt)}). Отправить повторно?`)) return
  sendingId.value = p.id
  try {
    let coverBlob: Blob | null = null
    const imgId = p.coverImageId ?? imageIdsInHtml(p.html).find(isServiceImageId) ?? null
    if (imgId) coverBlob = await imageBlob(null, imgId).catch(() => null)
    const tgRes = await sendNewsToTelegram(tgConfig.value, p, {
      siteUrl: newsUrl(p.id),
      coverBlob,
    })
    await saveNewsPost({
      ...p,
      telegramSentAt: Date.now(),
      telegramMessageId: tgRes.messageId || null,
    }, p)
    await load()
    toast.success('Новость отправлена в Telegram-топик')
  } catch (e) {
    toast.error('Не удалось отправить в Telegram: ' + errorText(e))
  } finally {
    sendingId.value = null
  }
}

async function removePost(p: NewsPost) {
  if (!confirm(`Удалить новость «${p.title}» вместе с её загруженными изображениями?`)) return
  try {
    await deleteNewsPost(p)
    posts.value = posts.value.filter((x) => x.id !== p.id)
    toast.success('Новость удалена')
  } catch (e) {
    toast.error('Не удалось удалить: ' + errorText(e))
  }
}
</script>

<template>
  <!-- ============ News List ============ -->
  <section v-if="mode === 'list'" class="card card-pad stack">
    <div class="row gap wrap">
      <h3 class="panel-title grow" style="margin: 0"><Icon name="newspaper" /> Новости сервиса</h3>
      <button type="button" class="btn btn-sm" @click="startNew(APP_VERSION)">
        <Icon name="sparkles" :size="14" /> Из релиза v{{ APP_VERSION }}
      </button>
      <button type="button" class="btn btn-primary btn-sm" @click="startNew()">
        <Icon name="plus" :size="15" /> Новая новость
      </button>
    </div>
    <p class="faint small" style="margin: 0">
      Опубликованные новости видны всем на главной странице. При создании можно подставить краткое или подробное описание любых версий и сразу продублировать пост в выбранный топик Telegram.
    </p>

    <div v-if="loading" class="empty"><Icon name="refresh-cw" class="spin" :size="22" /></div>
    <div v-else-if="!posts.length" class="empty stack-sm">
      <Icon name="newspaper" :size="32" />
      <p class="muted" style="margin: 0">Новостей пока нет.</p>
      <div class="row gap-sm wrap" style="justify-content: center">
        <button type="button" class="btn btn-primary btn-sm" @click="startNew(APP_VERSION)"><Icon name="sparkles" :size="14" /> Создать новость о v{{ APP_VERSION }}</button>
        <button type="button" class="btn btn-sm" @click="startNew()"><Icon name="plus" :size="14" /> Пустая новость</button>
      </div>
    </div>

    <div v-else class="stack-sm">
      <div v-for="p in posts" :key="p.id" class="nrow">
        <div v-if="p.coverImageId" class="nrow-thumb">
          <ServiceImage :image-id="p.coverImageId" :crop="p.coverCrop" variant="thumb" />
        </div>
        <div class="grow" style="min-width: 0">
          <div class="row gap-sm wrap">
            <b class="ellipsis" style="max-width: 100%">{{ p.title }}</b>
            <span class="badge" :class="p.published ? 'badge-public' : ''">{{ p.published ? 'опубликовано' : 'черновик' }}</span>
            <span v-if="p.pinned" class="badge badge-pin"><Icon name="pin" :size="11" /> закреплено</span>
            <span v-for="v in p.versions" :key="v" class="ver-badge">v{{ v }}</span>
            <span v-if="p.telegramSentAt" class="badge" :title="'Отправлено в Telegram: ' + formatDate(p.telegramSentAt)"><Icon name="send" :size="11" /> TG</span>
          </div>
          <div v-if="p.summary" class="muted small ellipsis" style="margin-top: 2px">{{ p.summary }}</div>
          <div class="faint small" style="margin-top: 2px">
            {{ p.published ? formatDate(p.publishedAt) : 'создано ' + relativeTime(p.createdAt) }}
            · обновлено {{ relativeTime(p.updatedAt) }}
          </div>
        </div>
        <div class="row gap-sm nowrap">
          <button
            v-if="p.published && tgReady"
            type="button"
            class="icon-btn"
            :disabled="sendingId === p.id"
            :title="p.telegramSentAt ? 'Отправить в Telegram повторно' : 'Отправить в Telegram-топик'"
            @click="sendExistingToTelegram(p)"
          >
            <Icon :name="sendingId === p.id ? 'refresh-cw' : 'send'" :size="15" :class="{ spin: sendingId === p.id }" />
          </button>
          <RouterLink class="icon-btn" title="Открыть страницу новости" :to="{ name: 'newsPost', params: { id: p.id } }"><Icon name="external-link" :size="15" /></RouterLink>
          <button type="button" class="icon-btn" :class="{ on: p.pinned }" :title="p.pinned ? 'Открепить' : 'Закрепить наверху'" @click="togglePin(p)"><Icon name="pin" :size="15" /></button>
          <button type="button" class="icon-btn" title="Редактировать" @click="startEdit(p)"><Icon name="pencil" :size="15" /></button>
          <button type="button" class="icon-btn" title="Удалить" @click="removePost(p)"><Icon name="trash2" :size="15" /></button>
        </div>
      </div>
    </div>
  </section>

  <!-- ============ News Editor ============ -->
  <section v-else class="card card-pad stack">
    <div class="row gap wrap">
      <button type="button" class="btn btn-sm btn-ghost" :disabled="!!saving" @click="backToList">
        <Icon name="arrow-left" :size="15" /> К списку
      </button>
      <h3 class="panel-title grow" style="margin: 0">
        {{ editingPost ? 'Редактирование новости' : 'Новая новость' }}
      </h3>
      <RouterLink v-if="editingPost" class="btn btn-sm btn-ghost" :to="{ name: 'newsPost', params: { id: editingPost.id } }">
        <Icon name="external-link" :size="14" /> Открыть на сайте
      </RouterLink>
    </div>

    <div class="edit-top-grid">
      <div class="stack">
        <label class="field">
          <span>Заголовок</span>
          <input v-model="form.title" class="input" maxlength="160" placeholder="Например: Обновление v1.4.0 — новости и импорт из W2G" :disabled="!!saving" />
        </label>
        <label class="field">
          <span>Краткий анонс / вводный текст (показывается на карточке, в начале полной новости и в Telegram; если пусто — возьмётся начало текста)</span>
          <textarea v-model="form.summary" class="input" rows="2" maxlength="600" placeholder="Пара предложений о главном…" :disabled="!!saving" />
        </label>
      </div>

      <!-- Cover image slot -->
      <div class="cover-box">
        <span class="field-label">Обложка (необязательно)</span>
        <div class="cover-preview" @click="coverModal = true">
          <ServiceImage v-if="form.coverImageId" :image-id="form.coverImageId" :crop="form.coverCrop" variant="full" />
          <div v-else class="cover-empty">
            <Icon name="image" :size="24" />
            <span class="small muted">Выбрать обложку</span>
          </div>
        </div>
        <div class="row gap-sm">
          <button type="button" class="btn btn-sm grow" :disabled="!!saving" @click="coverModal = true">
            <Icon name="image" :size="14" /> {{ form.coverImageId ? 'Изменить / кадрировать' : 'Загрузить' }}
          </button>
          <button v-if="form.coverImageId" type="button" class="btn btn-sm btn-ghost" title="Убрать обложку" :disabled="!!saving" @click="onCoverRemove">
            <Icon name="trash2" :size="14" />
          </button>
        </div>
      </div>
    </div>

    <!-- Version linker & changelog auto-fill -->
    <div class="ver-box stack-sm">
      <div class="row gap wrap">
        <b class="small"><Icon name="tag" :size="14" /> Связать с версиями ({{ form.versions.length }})</b>
        <span class="faint small">Можно выбрать одну или несколько версий и подставить их описание в текст</span>
      </div>
      <div class="ver-chips">
        <button
          v-for="r in RELEASES"
          :key="r.version"
          type="button"
          class="chip"
          :class="{ on: form.versions.includes(r.version) }"
          :title="`${r.date} — ${r.title}`"
          :disabled="!!saving"
          @click="toggleVersion(r.version)"
        >
          v{{ r.version }}
        </button>
      </div>
      <div class="row gap-sm wrap">
        <div class="seg">
          <button type="button" class="seg-btn" :class="{ on: versionDetail === 'short' }" @click="versionDetail = 'short'">Краткое описание</button>
          <button type="button" class="seg-btn" :class="{ on: versionDetail === 'long' }" @click="versionDetail = 'long'">Подробное описание</button>
        </div>
        <button type="button" class="btn btn-sm" :disabled="!form.versions.length || !!saving" @click="applyVersionsToEditor(false)">
          <Icon name="sparkles" :size="14" /> Заполнить текст из версий
        </button>
        <button type="button" class="btn btn-sm btn-ghost" :disabled="!form.versions.length || !!saving" @click="applyVersionsToEditor(true)">
          <Icon name="plus" :size="14" /> Дописать в конец
        </button>
      </div>
    </div>

    <!-- Full RichEditor with service image uploads -->
    <div class="field">
      <span>Текст новости (поддерживается вставка, перетаскивание и загрузка изображений)</span>
      <RichEditor
        :key="editorKey"
        ref="editorRef"
        :model-value="form.initialHtml"
        image-scope="service"
        placeholder="Напишите новость или заполните её из выбранных версий выше… Картинки можно вставлять через Ctrl+V или перетаскивать прямо в текст."
        min-height="340px"
        @save-now="save"
      />
    </div>

    <!-- Publishing & Telegram mirroring options -->
    <div class="pub-box stack-sm">
      <div class="row gap wrap">
        <label class="check"><input v-model="form.published" type="checkbox" :disabled="!!saving" /> Опубликовать на главной странице</label>
        <label class="check"><input v-model="form.pinned" type="checkbox" :disabled="!!saving" /> Закрепить наверху</label>
      </div>

      <div class="tg-row">
        <template v-if="tgReady && tgConfig">
          <label class="check" :class="{ faint: !form.published }">
            <input v-model="form.sendToTelegram" type="checkbox" :disabled="!form.published || !!saving" />
            <span>
              <Icon name="send" :size="14" /> Продублировать в Telegram-топик
              <b>#{{ tgConfig.topicId }}</b><template v-if="tgConfig.topicLabel"> ({{ tgConfig.topicLabel }})</template>
              <span class="faint small"> · группа {{ tgConfig.chatId }}</span>
            </span>
          </label>
          <div v-if="editingPost?.telegramSentAt" class="faint small" style="margin-left: 24px">
            Уже отправлялось в Telegram {{ formatDate(editingPost.telegramSentAt) }} — отметьте галочку, если нужно отправить повторно.
          </div>
          <div v-else-if="!form.published" class="faint small" style="margin-left: 24px">
            В Telegram отправляются только опубликованные новости (не черновики).
          </div>
        </template>
        <div v-else class="row gap-sm wrap small muted">
          <Icon name="send" :size="14" />
          <span>Дублирование в Telegram-топик не настроено ({{ tgValidationErr }}).</span>
          <button type="button" class="btn btn-sm btn-ghost" @click="emit('open-telegram-settings')">Настроить в «Сервис» →</button>
        </div>
      </div>
    </div>

    <div class="row gap wrap">
      <button type="button" class="btn btn-primary" :disabled="!!saving || !form.title.trim()" @click="save">
        <Icon :name="saving ? 'refresh-cw' : form.sendToTelegram && form.published ? 'send' : 'check'" :size="15" :class="{ spin: !!saving }" />
        <template v-if="saving">{{ saving }}</template>
        <template v-else-if="form.published && form.sendToTelegram">Опубликовать и отправить в Telegram</template>
        <template v-else-if="form.published">Опубликовать</template>
        <template v-else>Сохранить черновик</template>
      </button>
      <button type="button" class="btn" :disabled="!!saving" @click="backToList">Отмена</button>
    </div>

    <ImageModal
      v-if="coverModal"
      title="Обложка новости"
      :image-id="form.coverImageId"
      :initial-crop="form.coverCrop"
      kind="cover"
      :allow-crop="true"
      :allow-gallery="false"
      :allow-url="false"
      :allow-delete="!!form.coverImageId"
      :busy="coverBusy"
      remove-label="Убрать обложку"
      @close="coverModal = false"
      @save="onCoverSave"
      @remove="onCoverRemove"
    />
  </section>
</template>

<style scoped>
.nrow {
  display: flex; align-items: center; gap: 12px; padding: 10px 12px;
  border: 1px solid var(--border); border-radius: 10px; background: var(--surface);
}
.nrow-thumb { width: 76px; height: 48px; border-radius: 6px; overflow: hidden; background: var(--surface-3); flex-shrink: 0; }
.nrow-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.badge-pin { background: color-mix(in srgb, var(--accent) 18%, transparent); color: var(--accent); }
.ver-badge {
  display: inline-flex; align-items: center; padding: 1px 7px; border-radius: 6px;
  background: var(--accent-soft); color: var(--accent); font: 600 11.5px var(--font-mono);
}

.edit-top-grid { display: grid; grid-template-columns: minmax(0, 1fr) 260px; gap: 16px; align-items: start; }
.cover-box { display: flex; flex-direction: column; gap: 6px; }
.cover-preview {
  aspect-ratio: 16 / 9; border-radius: 8px; overflow: hidden; border: 1px dashed var(--border-strong);
  background: var(--surface-2); cursor: pointer; display: flex; align-items: center; justify-content: center;
}
.cover-preview:hover { border-color: var(--accent); }
.cover-preview img { width: 100%; height: 100%; object-fit: cover; display: block; }
.cover-empty { display: flex; flex-direction: column; align-items: center; gap: 4px; color: var(--text-faint); }

.ver-box { padding: 12px 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface-2); }
.ver-chips { display: flex; flex-wrap: wrap; gap: 6px; max-height: 112px; overflow-y: auto; }
.seg { display: inline-flex; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--surface); }
.seg-btn { border: 0; background: transparent; padding: 4px 10px; font-size: 12.5px; cursor: pointer; color: var(--text-muted); font-weight: 500; }
.seg-btn.on { background: var(--accent); color: var(--accent-fg); }

.pub-box { padding: 12px 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface-2); }
.tg-row { padding-top: 8px; border-top: 1px solid var(--border); }

@media (max-width: 780px) {
  .edit-top-grid { grid-template-columns: 1fr; }
}
</style>
