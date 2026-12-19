<script setup lang="ts">
// Delve Home page: brand hero, published news feed, concise platform capabilities, and version history.
import { computed, onMounted, ref } from 'vue'
import { useSession } from '@/stores/session'
import { isServiceAdmin } from '@/data/admin'
import { APP_VERSION, RELEASES } from '@/data/changelog'
import { listPublishedNews } from '@/data/news'
import DelveLogo from '@/components/common/DelveLogo.vue'
import Icon from '@/components/common/Icon.vue'
import ServiceImage from '@/components/common/ServiceImage.vue'
import ChangelogModal from '@/components/common/ChangelogModal.vue'
import type { NewsPost } from '@/model/types'

const session = useSession()
const admin = computed(() => isServiceAdmin(session.user?.uid))

const news = ref<NewsPost[]>([])
const newsLoading = ref(true)
const showAllNews = ref(false)
const changelogVer = ref<string | null>(null)

onMounted(async () => {
  document.title = 'Delve — платформа для настольных ролевых игр'
  try {
    news.value = await listPublishedNews()
  } catch {
    news.value = []
  } finally {
    newsLoading.value = false
  }
})

const featured = computed(() => news.value[0] ?? null)
const restNews = computed(() => {
  const rest = news.value.slice(1)
  return showAllNews.value ? rest : rest.slice(0, 6)
})
const latestRelease = RELEASES[0]

function formatNewsDate(ts: number): string {
  if (!ts) return ''
  return new Date(ts).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
}

function openChangelog(ver = '') {
  changelogVer.value = ver
}

const FEATURES = [
  {
    icon: 'book-open',
    title: 'Миры и энциклопедия',
    text: 'Персонажи, локации, фракции, квесты, 18 тем оформления и конструктор обзора мира.',
  },
  {
    icon: 'map',
    title: 'Карты, календари и связи',
    text: 'Интерактивные карты со слоями, свои календари, хронологии, древо семьи и граф отношений.',
  },
  {
    icon: 'lock',
    title: 'Секреты мастера и роли',
    text: 'Скрытые блоки и заметки мастера, гибкие права доступа и просмотр глазами игрока.',
  },
  {
    icon: 'swords',
    title: 'Игры и журнал сессий',
    text: 'Кампании и ваншоты, поиск игр с набором, состав партии, вводная и календарь сессий.',
  },
  {
    icon: 'headphones',
    title: 'Музыкальные комнаты',
    text: 'Синхронный YouTube, фоновые слои, плейлисты и импорт из Watch2Gether.',
  },
  {
    icon: 'wrench',
    title: 'Инструменты и интеграции',
    text: 'Калькулятор характеристик, синхронизация с Foundry VTT, ZIP-бэкапы и импорт из Kanka и Fandom.',
  },
] as const
</script>

<template>
  <div class="home-page">
    <!-- ============ Hero ============ -->
    <section class="hero card">
      <!-- Subtle decorative compass rings echoing the Delve emblem -->
      <svg class="hero-rings" viewBox="0 0 400 400" aria-hidden="true">
        <circle cx="200" cy="200" r="180" fill="none" stroke="currentColor" stroke-width="1" stroke-dasharray="10 8" />
        <circle cx="200" cy="200" r="140" fill="none" stroke="currentColor" stroke-width="1" />
        <circle cx="200" cy="200" r="96" fill="none" stroke="currentColor" stroke-width="1" stroke-dasharray="4 6" />
        <polygon points="200,32 162,200 200,368 238,200" fill="none" stroke="currentColor" stroke-width="1.2" />
      </svg>

      <div class="hero-top">
        <button type="button" class="hero-ver" @click="openChangelog('')">
          <Icon name="sparkles" :size="14" />
          <span><b>v{{ APP_VERSION }}</b></span>
          <span class="faint">·</span>
          <span class="muted">История изменений</span>
          <Icon name="arrow-right" :size="13" />
        </button>
      </div>

      <div class="hero-body">
        <div class="hero-logo-box">
          <DelveLogo variant="mark" class="hero-logo" />
        </div>
        <div class="grow" style="min-width: 0">
          <h1 class="hero-brand">DELVE</h1>
          <p class="hero-lead">
            Единая платформа для мастеров и игроков настольных ролевых игр: храните летопись своих миров, ведите игры,
            слушайте музыку синхронно с партией и пользуйтесь встроенными справочниками и инструментами НРИ.
          </p>
          <div class="hero-actions">
            <template v-if="session.user">
              <RouterLink class="btn btn-primary btn-lg" :to="{ name: 'worlds' }"><Icon name="globe" :size="18" /> Миры</RouterLink>
              <RouterLink class="btn btn-lg" :to="{ name: 'campaigns' }"><Icon name="swords" :size="17" /> Игры</RouterLink>
              <RouterLink class="btn btn-lg" :to="{ name: 'rooms' }"><Icon name="headphones" :size="17" /> Комнаты</RouterLink>
              <RouterLink class="btn btn-lg" :to="{ name: 'tools' }"><Icon name="wrench" :size="17" /> Инструменты</RouterLink>
            </template>
            <template v-else>
              <RouterLink class="btn btn-primary btn-lg" :to="{ name: 'login' }"><Icon name="log-in" :size="18" /> Войти</RouterLink>
              <RouterLink class="btn btn-lg" :to="{ name: 'worlds' }"><Icon name="globe" :size="17" /> Миры</RouterLink>
              <RouterLink class="btn btn-lg" :to="{ name: 'campaigns' }"><Icon name="swords" :size="17" /> Игры</RouterLink>
              <RouterLink class="btn btn-lg" :to="{ name: 'tools' }"><Icon name="wrench" :size="17" /> Инструменты</RouterLink>
            </template>
          </div>
        </div>
      </div>
    </section>

    <!-- ============ News ============ -->
    <section class="home-sec">
      <div class="sec-head">
        <h2 class="sec-title"><Icon name="newspaper" :size="24" /> Новости и обновления</h2>
        <span class="grow" />
        <button type="button" class="btn btn-sm btn-ghost" @click="openChangelog('')">
          <Icon name="history" :size="14" /> Все версии
        </button>
        <RouterLink v-if="admin" class="btn btn-sm" :to="{ name: 'admin', params: { tab: 'news' } }">
          <Icon name="pencil" :size="14" /> Управлять
        </RouterLink>
      </div>

      <div v-if="newsLoading" class="card empty"><Icon name="refresh-cw" class="spin" :size="22" /></div>

      <template v-else-if="featured">
        <article class="card news-featured" :class="{ 'has-cover': !!featured.coverImageId }">
          <RouterLink v-if="featured.coverImageId" class="nf-cover" :to="{ name: 'newsPost', params: { id: featured.id } }">
            <ServiceImage :image-id="featured.coverImageId" :crop="featured.coverCrop" variant="full" :alt="featured.title">
              <div class="nf-cover-ph"><Icon name="newspaper" :size="36" /></div>
            </ServiceImage>
          </RouterLink>
          <div class="nf-body">
            <div class="news-meta">
              <span v-if="featured.pinned" class="badge badge-pin"><Icon name="pin" :size="11" /> Закреплено</span>
              <button v-for="v in featured.versions" :key="v" type="button" class="ver-chip" @click.prevent="openChangelog(v)">v{{ v }}</button>
              <span class="faint small">{{ formatNewsDate(featured.publishedAt || featured.createdAt) }}</span>
            </div>
            <RouterLink class="nf-title" :to="{ name: 'newsPost', params: { id: featured.id } }">{{ featured.title }}</RouterLink>
            <p v-if="featured.summary" class="nf-summary muted">{{ featured.summary }}</p>
            <div class="nf-foot">
              <RouterLink class="btn btn-sm btn-primary" :to="{ name: 'newsPost', params: { id: featured.id } }">
                Читать <Icon name="arrow-right" :size="14" />
              </RouterLink>
            </div>
          </div>
        </article>

        <div v-if="restNews.length" class="news-grid">
          <article v-for="post in restNews" :key="post.id" class="card news-card">
            <RouterLink v-if="post.coverImageId" class="nc-cover" :to="{ name: 'newsPost', params: { id: post.id } }">
              <ServiceImage :image-id="post.coverImageId" :crop="post.coverCrop" variant="thumb" :alt="post.title">
                <div class="nf-cover-ph"><Icon name="image" :size="26" /></div>
              </ServiceImage>
            </RouterLink>
            <div class="nc-body">
              <div class="news-meta">
                <span v-if="post.pinned" class="badge badge-pin"><Icon name="pin" :size="11" /> Закреплено</span>
                <button v-for="v in post.versions" :key="v" type="button" class="ver-chip" @click.prevent="openChangelog(v)">v{{ v }}</button>
                <span class="faint small">{{ formatNewsDate(post.publishedAt || post.createdAt) }}</span>
              </div>
              <RouterLink class="nc-title" :to="{ name: 'newsPost', params: { id: post.id } }">{{ post.title }}</RouterLink>
              <p v-if="post.summary" class="nc-summary muted small">{{ post.summary }}</p>
            </div>
          </article>
        </div>

        <div v-if="!showAllNews && news.length > 7" class="center">
          <button type="button" class="btn" @click="showAllNews = true">Показать все новости ({{ news.length }})</button>
        </div>
      </template>

      <div v-else class="card card-pad news-empty">
        <div class="row gap wrap" style="align-items: flex-start">
          <div class="grow stack-sm" style="min-width: 240px">
            <div class="row gap-sm wrap">
              <span class="ver-chip">v{{ latestRelease.version }}</span>
              <span class="faint small">{{ latestRelease.date }}</span>
            </div>
            <h3 style="margin: 0; font-size: 22px">{{ latestRelease.title }}</h3>
            <ul class="release-bullets muted small">
              <li v-for="(line, i) in latestRelease.short" :key="i">{{ line }}</li>
            </ul>
          </div>
          <div class="row gap-sm wrap">
            <button type="button" class="btn btn-sm" @click="openChangelog('')">
              <Icon name="history" :size="14" /> История версий
            </button>
            <RouterLink v-if="admin" class="btn btn-sm btn-primary" :to="{ name: 'admin', params: { tab: 'news' } }">
              <Icon name="plus" :size="14" /> Новая запись
            </RouterLink>
          </div>
        </div>
      </div>
    </section>

    <!-- ============ Features ============ -->
    <section class="home-sec">
      <div class="sec-head">
        <h2 class="sec-title"><Icon name="sparkles" :size="22" /> Возможности</h2>
      </div>
      <div class="feat-grid">
        <div v-for="f in FEATURES" :key="f.title" class="card feat-card">
          <div class="feat-ico"><Icon :name="f.icon" :size="21" /></div>
          <div class="grow" style="min-width: 0">
            <h3 class="feat-title">{{ f.title }}</h3>
            <p class="muted small" style="margin: 0; line-height: 1.48">{{ f.text }}</p>
          </div>
        </div>
      </div>
    </section>

    <!-- ============ Footer ============ -->
    <footer class="home-foot faint small">
      <span class="foot-brand">DELVE</span>
      <span>·</span>
      <button type="button" class="foot-ver" @click="openChangelog('')">v{{ APP_VERSION }} ({{ latestRelease.date }})</button>
    </footer>

    <ChangelogModal v-if="changelogVer !== null" :highlight-version="changelogVer" @close="changelogVer = null" />
  </div>
</template>

<style scoped>
.home-page { max-width: 1180px; margin: 0 auto; padding: 26px 24px 64px; display: flex; flex-direction: column; gap: 34px; }

.hero {
  position: relative; overflow: hidden;
  padding: 28px 32px 32px;
  background:
    radial-gradient(560px 320px at 0% 0%, color-mix(in srgb, var(--brand-gold, var(--accent)) 14%, transparent), transparent 65%),
    radial-gradient(480px 300px at 100% 100%, color-mix(in srgb, var(--brand-navy, #132039) 18%, transparent), transparent 65%),
    var(--surface);
  border-color: color-mix(in srgb, var(--brand-gold, var(--accent)) 32%, var(--border));
  display: flex; flex-direction: column; gap: 18px;
}
.hero-rings {
  position: absolute; right: -72px; top: -64px; width: 340px; height: 340px;
  color: color-mix(in srgb, var(--brand-gold, var(--accent)) 22%, var(--border));
  opacity: .55; pointer-events: none;
}
.hero-top { position: relative; z-index: 1; display: flex; align-items: center; }
.hero-ver {
  display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--brand-gold, var(--accent)) 45%, var(--border));
  background: var(--surface); color: var(--text); font-size: 13px; cursor: pointer;
  transition: border-color .12s, background .12s;
}
.hero-ver:hover { border-color: var(--accent); background: var(--accent-soft); }
.hero-ver > .icon:first-child { color: var(--accent); }

.hero-body { position: relative; z-index: 1; display: flex; align-items: center; gap: 26px; }
.hero-logo-box {
  width: 112px; height: 112px; border-radius: 22px; padding: 12px; flex-shrink: 0;
  background: color-mix(in srgb, var(--surface-2) 78%, var(--surface));
  border: 1px solid color-mix(in srgb, var(--brand-gold, var(--accent)) 36%, var(--border));
  box-shadow: 0 10px 28px -12px color-mix(in srgb, var(--brand-navy, #132039) 45%, transparent);
  display: flex; align-items: center; justify-content: center;
}
.hero-logo { width: 100%; height: 100%; }
.hero-brand {
  font-family: var(--font-brand, var(--font-head));
  font-size: clamp(34px, 4.8vw, 52px);
  font-weight: 700;
  letter-spacing: .18em;
  margin: 0 0 10px;
  line-height: 1.05;
}
.hero-lead { margin: 0 0 22px; font-size: 16px; color: var(--text-muted); max-width: 720px; line-height: 1.58; }
.hero-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }

.home-sec { display: flex; flex-direction: column; gap: 14px; }
.sec-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.sec-title { margin: 0; font-size: 27px; display: inline-flex; align-items: center; gap: 10px; }
.sec-title .icon { color: var(--accent); }

.news-meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.badge-pin { background: color-mix(in srgb, var(--accent) 18%, transparent); color: var(--accent); }
.ver-chip {
  display: inline-flex; align-items: center; padding: 1px 8px; border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border));
  background: var(--accent-soft); color: var(--accent); font: 600 11.5px var(--font-mono);
  cursor: pointer;
}
.ver-chip:hover { background: var(--accent); color: var(--accent-fg); border-color: var(--accent); }

.news-featured { overflow: hidden; display: grid; grid-template-columns: 1fr; }
.news-featured.has-cover { grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); }
.nf-cover { display: block; position: relative; min-height: 240px; max-height: 360px; background: var(--surface-3); overflow: hidden; }
.nf-cover img { width: 100%; height: 100%; object-fit: cover; display: block; transition: transform .25s ease; }
.nf-cover:hover img { transform: scale(1.02); }
.nf-cover-ph { width: 100%; height: 100%; min-height: 160px; display: flex; align-items: center; justify-content: center; color: var(--text-faint); }
.nf-body { padding: 20px 24px; display: flex; flex-direction: column; gap: 10px; }
.nf-title { font: 700 26px/1.2 var(--font-head); color: var(--text); text-decoration: none !important; }
.nf-title:hover { color: var(--accent); }
.nf-summary { margin: 0; font-size: 15px; line-height: 1.55; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
.nf-foot { margin-top: auto; padding-top: 6px; }

.news-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(310px, 1fr)); gap: 14px; }
.news-card { overflow: hidden; display: flex; flex-direction: column; transition: border-color .15s, transform .15s; }
.news-card:hover { border-color: var(--accent); transform: translateY(-1px); }
.nc-cover { display: block; aspect-ratio: 16 / 9; background: var(--surface-3); overflow: hidden; }
.nc-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
.nc-body { padding: 14px 16px 16px; display: flex; flex-direction: column; gap: 8px; flex: 1; }
.nc-title { font: 700 20px/1.22 var(--font-head); color: var(--text); text-decoration: none !important; }
.nc-title:hover { color: var(--accent); }
.nc-summary { margin: 0; line-height: 1.48; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }

.release-bullets { margin: 4px 0 0; padding-left: 18px; display: flex; flex-direction: column; gap: 3px; }

.feat-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 14px; }
.feat-card { padding: 16px 18px; display: flex; align-items: flex-start; gap: 14px; transition: border-color .14s; }
.feat-card:hover { border-color: color-mix(in srgb, var(--brand-gold, var(--accent)) 55%, var(--border)); }
.feat-ico {
  width: 42px; height: 42px; border-radius: 10px; flex-shrink: 0;
  background: var(--accent-soft); color: var(--accent);
  border: 1px solid color-mix(in srgb, var(--brand-gold, var(--accent)) 28%, transparent);
  display: flex; align-items: center; justify-content: center;
}
.feat-title { margin: 0 0 4px; font-size: 19px; }

.home-foot {
  display: flex; align-items: center; justify-content: center; gap: 8px; flex-wrap: wrap;
  padding-top: 16px; border-top: 1px solid var(--border);
}
.foot-brand { font-family: var(--font-brand, var(--font-head)); font-weight: 700; letter-spacing: .14em; color: var(--text-muted); }
.foot-ver { border: 0; background: transparent; padding: 0; color: var(--text-muted); cursor: pointer; font: inherit; }
.foot-ver:hover { color: var(--accent); text-decoration: underline; }

@media (max-width: 820px) {
  .news-featured.has-cover { grid-template-columns: 1fr; }
  .nf-cover { max-height: 240px; }
  .hero-body { flex-direction: column; align-items: flex-start; gap: 16px; }
  .hero-logo-box { width: 82px; height: 82px; border-radius: 16px; padding: 8px; }
}
@media (max-width: 640px) {
  .home-page { padding: 16px 14px 48px; gap: 24px; }
  .hero { padding: 20px 18px 22px; }
  .hero-rings { width: 220px; height: 220px; right: -60px; top: -50px; }
}
</style>
