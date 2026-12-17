<script setup lang="ts">
// Standalone news article reading view (#/news/:id) — works for guests, signed-in users, and Telegram links.
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useSession } from '@/stores/session'
import { isServiceAdmin } from '@/data/admin'
import { getNewsPost } from '@/data/news'
import { isDistinctNewsSummary } from '@/data/telegram'
import { imageUrl } from '@/data/images'
import { openLightbox } from '@/components/viewer/lightbox'
import Icon from '@/components/common/Icon.vue'
import ServiceImage from '@/components/common/ServiceImage.vue'
import RichView from '@/components/viewer/RichView.vue'
import ChangelogModal from '@/components/common/ChangelogModal.vue'
import type { NewsPost } from '@/model/types'

const route = useRoute()
const session = useSession()
const admin = computed(() => isServiceAdmin(session.user?.uid))

const post = ref<NewsPost | null | undefined>(undefined)
const changelogVer = ref<string | null>(null)
const showLead = computed(() => !!post.value && isDistinctNewsSummary(post.value.summary, post.value.html))

onMounted(async () => {
  const id = String(route.params.id ?? '')
  if (!id) { post.value = null; return }
  try {
    post.value = await getNewsPost(id)
    if (post.value?.title) document.title = `${post.value.title} — Новости`
  } catch {
    post.value = null
  }
})

function formatDateLong(ts: number): string {
  if (!ts) return ''
  return new Date(ts).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

async function openCoverLightbox() {
  if (!post.value?.coverImageId) return
  try {
    const src = await imageUrl(null, post.value.coverImageId, 'full')
    openLightbox([{ src, caption: post.value.title }], 0)
  } catch { /* ignore */ }
}
</script>

<template>
  <div class="news-page">
    <div class="row gap wrap" style="margin-bottom: 14px">
      <RouterLink class="btn btn-sm btn-ghost" :to="{ name: 'home' }"><Icon name="arrow-left" :size="15" /> На главную</RouterLink>
      <span class="grow" />
      <RouterLink v-if="admin && post" class="btn btn-sm" :to="{ name: 'admin', params: { tab: 'news' }, query: { edit: post.id } }">
        <Icon name="pencil" :size="14" /> Редактировать
      </RouterLink>
    </div>

    <div v-if="post === undefined" class="card empty"><Icon name="refresh-cw" class="spin" :size="24" /></div>
    <div v-else-if="post === null" class="card empty">
      <Icon name="newspaper" :size="34" />
      <h2>Новость не найдена</h2>
      <p class="muted">Возможно, она ещё не опубликована или была удалена.</p>
      <RouterLink class="btn btn-primary" :to="{ name: 'home' }">Вернуться на главную</RouterLink>
    </div>

    <article v-else class="card news-article">
      <div v-if="!post.published" class="draft-banner small">
        <Icon name="eye-off" :size="15" /> Это черновик — его видят только администраторы сервиса.
      </div>

      <div v-if="post.coverImageId" class="na-cover" title="Открыть обложку на весь экран" @click="openCoverLightbox">
        <ServiceImage :image-id="post.coverImageId" :crop="post.coverCrop" variant="full" :alt="post.title" />
      </div>

      <div class="na-content">
        <header class="na-head">
          <div class="row gap-sm wrap">
            <span v-if="post.pinned" class="badge badge-pin"><Icon name="pin" :size="11" /> Закреплено</span>
            <button v-for="v in post.versions" :key="v" type="button" class="ver-chip" title="Посмотреть описание версии" @click="changelogVer = v">v{{ v }}</button>
            <span class="faint small">{{ formatDateLong(post.publishedAt || post.createdAt) }}</span>
            <span v-if="post.authorName" class="faint small">· {{ post.authorName }}</span>
          </div>
          <h1>{{ post.title }}</h1>
          <p v-if="showLead" class="na-lead">{{ post.summary }}</p>
        </header>

        <RichView :html="post.html" />
      </div>
    </article>

    <ChangelogModal v-if="changelogVer !== null" :highlight-version="changelogVer" @close="changelogVer = null" />
  </div>
</template>

<style scoped>
.news-page { max-width: 880px; margin: 0 auto; padding: 22px 24px 64px; }
.news-article { overflow: hidden; }
.draft-banner {
  display: flex; align-items: center; gap: 8px; padding: 9px 18px;
  background: color-mix(in srgb, var(--warning) 16%, var(--surface-2));
  border-bottom: 1px solid color-mix(in srgb, var(--warning) 40%, var(--border));
  color: var(--text); font-weight: 500;
}
.na-cover { max-height: 420px; overflow: hidden; background: var(--surface-3); cursor: zoom-in; }
.na-cover img { width: 100%; height: 100%; max-height: 420px; object-fit: cover; display: block; }
.na-content { padding: 26px 32px 34px; }
.na-head { margin-bottom: 20px; padding-bottom: 16px; border-bottom: 1px solid var(--border); display: flex; flex-direction: column; gap: 10px; }
.na-head h1 { margin: 0; font-size: clamp(26px, 3.6vw, 38px); line-height: 1.15; }
.na-lead { margin: 2px 0 0; font-size: 16.5px; line-height: 1.55; color: var(--text-muted); white-space: pre-line; }
.badge-pin { background: color-mix(in srgb, var(--accent) 18%, transparent); color: var(--accent); }
.ver-chip {
  display: inline-flex; align-items: center; padding: 1px 8px; border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border));
  background: var(--accent-soft); color: var(--accent); font: 600 11.5px var(--font-mono);
  cursor: pointer;
}
.ver-chip:hover { background: var(--accent); color: var(--accent-fg); border-color: var(--accent); }
@media (max-width: 640px) {
  .news-page { padding: 14px 12px 48px; }
  .na-content { padding: 18px 16px 24px; }
}
</style>
