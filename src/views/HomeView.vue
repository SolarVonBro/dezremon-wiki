<script setup lang="ts">
// Delve open full-width animated landing page: hero with living astrolabe, 4 wide visual pillars,
// concise news strip with a single link to the standalone /changelog page, and minimal footer.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useSession } from '@/stores/session'
import { isServiceAdmin } from '@/data/admin'
import { APP_VERSION, RELEASES } from '@/data/changelog'
import { listPublishedNews } from '@/data/news'
import DelveLogo from '@/components/common/DelveLogo.vue'
import Icon from '@/components/common/Icon.vue'
import ServiceImage from '@/components/common/ServiceImage.vue'
import type { NewsPost } from '@/model/types'

const session = useSession()
const admin = computed(() => isServiceAdmin(session.user?.uid))

const news = ref<NewsPost[]>([])
const newsLoading = ref(true)
const showAllNews = ref(false)

const heroEl = ref<HTMLElement | null>(null)
const pageEl = ref<HTMLElement | null>(null)
const parallax = ref({ x: 0, y: 0 })
let observer: IntersectionObserver | null = null

function onHeroMove(e: PointerEvent) {
  if (e.pointerType !== 'mouse' || !heroEl.value) return
  const r = heroEl.value.getBoundingClientRect()
  const nx = ((e.clientX - r.left) / r.width - 0.5) * 2
  const ny = ((e.clientY - r.top) / r.height - 0.5) * 2
  parallax.value = { x: Math.max(-1, Math.min(1, nx)), y: Math.max(-1, Math.min(1, ny)) }
}
function onHeroLeave() {
  parallax.value = { x: 0, y: 0 }
}

onMounted(async () => {
  document.title = 'Delve — платформа для настольных ролевых игр'

  if (typeof IntersectionObserver !== 'undefined' && pageEl.value) {
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible')
            observer?.unobserve(entry.target)
          }
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -40px 0px' },
    )
    pageEl.value.querySelectorAll('[data-reveal]').forEach((el) => observer?.observe(el))
  } else {
    pageEl.value?.querySelectorAll('[data-reveal]').forEach((el) => el.classList.add('is-visible'))
  }

  try {
    news.value = await listPublishedNews()
  } catch {
    news.value = []
  } finally {
    newsLoading.value = false
  }
})

onBeforeUnmount(() => observer?.disconnect())

const visibleNews = computed(() => (showAllNews.value ? news.value : news.value.slice(0, 3)))
const latestRelease = RELEASES[0]

function formatNewsDate(ts: number): string {
  if (!ts) return ''
  return new Date(ts).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
}

const PILLARS = [
  { key: 'worlds', title: 'Миры', sub: 'Летописи, карты, календари и граф связей', icon: 'globe', to: { name: 'worlds' } },
  { key: 'campaigns', title: 'Игры', sub: 'Кампании, поиск партии и журнал сессий', icon: 'swords', to: { name: 'campaigns' } },
  { key: 'rooms', title: 'Комнаты', sub: 'Синхронная музыка и фоновые слои', icon: 'headphones', to: { name: 'rooms' } },
  { key: 'tools', title: 'Инструменты', sub: 'Справочники PF2e, D&D 5e и Foundry VTT', icon: 'wrench', to: { name: 'tools' } },
] as const

const CAPABILITIES = [
  { icon: 'palette', label: '18 тем мира' },
  { icon: 'lock', label: 'Секреты мастера' },
  { icon: 'network', label: 'Граф связей' },
  { icon: 'package', label: 'Foundry VTT' },
  { icon: 'file-up', label: 'Импорт Kanka и Fandom' },
  { icon: 'archive', label: 'ZIP-бэкапы' },
] as const
</script>

<template>
  <div ref="pageEl" class="landing-page">
    <!-- ============ Full-Bleed Open Hero ============ -->
    <section
      ref="heroEl"
      class="l-hero"
      :style="{ '--px': parallax.x, '--py': parallax.y }"
      @pointermove="onHeroMove"
      @pointerleave="onHeroLeave"
    >
      <div class="l-hero-grid-bg" aria-hidden="true" />
      <div class="l-hero-inner">
        <div class="l-hero-copy">
          <div class="l-eyebrow hero-anim" style="--d: 0ms">
            <span class="l-eyebrow-line" aria-hidden="true" />
            <span>Платформа для настольных ролевых игр</span>
          </div>

          <h1 class="l-brand hero-anim" style="--d: 70ms">DELVE</h1>

          <p class="l-lead hero-anim" style="--d: 140ms">
            Единая платформа для мастеров и игроков настольных ролевых игр: храните летопись своих миров, ведите игры,
            слушайте музыку синхронно с партией и пользуйтесь встроенными справочниками и инструментами НРИ.
          </p>

          <div class="l-actions hero-anim" style="--d: 210ms">
            <template v-if="session.user">
              <RouterLink class="btn btn-primary btn-lg l-cta-main" :to="{ name: 'worlds' }">
                Открыть миры <Icon name="arrow-right" :size="17" />
              </RouterLink>
              <RouterLink class="btn btn-lg l-cta-sec" :to="{ name: 'campaigns' }">
                <Icon name="swords" :size="17" /> Игры
              </RouterLink>
              <RouterLink class="btn btn-lg btn-ghost l-cta-ghost" :to="{ name: 'rooms' }">
                <Icon name="headphones" :size="17" /> Комнаты
              </RouterLink>
            </template>
            <template v-else>
              <RouterLink class="btn btn-primary btn-lg l-cta-main" :to="{ name: 'login' }">
                Начать <Icon name="arrow-right" :size="17" />
              </RouterLink>
              <RouterLink class="btn btn-lg l-cta-sec" :to="{ name: 'worlds' }">
                <Icon name="globe" :size="17" /> Каталог миров
              </RouterLink>
              <RouterLink class="btn btn-lg btn-ghost l-cta-ghost" :to="{ name: 'campaigns' }">
                <Icon name="swords" :size="17" /> Игры
              </RouterLink>
            </template>
          </div>
        </div>

        <!-- Living Animated Astrolabe / Emblem Sculpture -->
        <div class="l-hero-visual hero-anim" style="--d: 120ms" aria-hidden="true">
          <div class="astrolabe">
            <div class="astro-halo" />
            <svg class="astro-svg astro-outer" viewBox="0 0 420 420">
              <circle cx="210" cy="210" r="196" fill="none" stroke="currentColor" stroke-width="1" stroke-dasharray="2 10" opacity="0.55" />
              <circle cx="210" cy="210" r="176" fill="none" stroke="currentColor" stroke-width="1" stroke-dasharray="48 16 14 16" opacity="0.45" />
              <g stroke="currentColor" stroke-width="1.2" opacity="0.5">
                <line x1="210" y1="22" x2="210" y2="38" />
                <line x1="210" y1="382" x2="210" y2="398" />
                <line x1="22" y1="210" x2="38" y2="210" />
                <line x1="382" y1="210" x2="398" y2="210" />
                <line x1="77" y1="77" x2="88" y2="88" />
                <line x1="332" y1="332" x2="343" y2="343" />
                <line x1="343" y1="77" x2="332" y2="88" />
                <line x1="88" y1="332" x2="77" y2="343" />
              </g>
              <circle cx="210" cy="34" r="3.5" fill="var(--accent)" />
              <circle cx="386" cy="210" r="2.5" fill="currentColor" opacity="0.6" />
              <circle cx="210" cy="386" r="2.5" fill="currentColor" opacity="0.6" />
              <circle cx="34" cy="210" r="3.5" fill="var(--accent)" opacity="0.8" />
            </svg>

            <svg class="astro-svg astro-inner" viewBox="0 0 420 420">
              <circle cx="210" cy="210" r="136" fill="none" stroke="currentColor" stroke-width="1" stroke-dasharray="6 10" opacity="0.45" />
              <polygon points="210,56 364,210 210,364 56,210" fill="none" stroke="currentColor" stroke-width="0.9" opacity="0.22" />
              <circle cx="210" cy="108" r="2.5" fill="var(--accent)" opacity="0.7" />
              <circle cx="312" cy="210" r="2.5" fill="var(--accent)" opacity="0.7" />
            </svg>

            <div class="astro-core">
              <DelveLogo variant="mark" class="astro-logo" />
            </div>

            <span class="astro-tag tag-1">Летописи</span>
            <span class="astro-tag tag-2">Кампании</span>
            <span class="astro-tag tag-3">Синхрозвук</span>
            <span class="astro-tag tag-4">PF2e &amp; D&amp;D</span>
          </div>
        </div>
      </div>

      <div class="l-scroll-cue" aria-hidden="true">
        <span class="l-scroll-line" />
      </div>
    </section>

    <!-- ============ Wide Open 4-Pillar Showcase ============ -->
    <section class="l-band l-pillars-band">
      <div class="l-wrap">
        <div class="pillars-grid">
          <RouterLink
            v-for="(p, idx) in PILLARS"
            :key="p.key"
            :to="p.to"
            class="pillar"
            :class="'pillar--' + p.key"
            data-reveal
            :style="{ '--stagger': `${idx * 75}ms` }"
          >
            <div class="pillar-top">
              <span class="pillar-ico"><Icon :name="p.icon" :size="20" /></span>
              <span class="pillar-arrow"><Icon name="arrow-right" :size="17" /></span>
            </div>

            <!-- Minimalist animated artwork per pillar -->
            <div class="pillar-art" aria-hidden="true">
              <!-- Worlds: interconnected constellation graph -->
              <svg v-if="p.key === 'worlds'" viewBox="0 0 280 120" class="art-svg">
                <g stroke="currentColor" stroke-width="1" opacity="0.32">
                  <line x1="42" y1="78" x2="118" y2="42" />
                  <line x1="118" y1="42" x2="206" y2="58" />
                  <line x1="118" y1="42" x2="152" y2="96" />
                  <line x1="206" y1="58" x2="246" y2="28" />
                  <line x1="42" y1="78" x2="152" y2="96" />
                </g>
                <circle cx="42" cy="78" r="4" fill="currentColor" opacity="0.55" />
                <circle cx="152" cy="96" r="3.5" fill="currentColor" opacity="0.5" />
                <circle cx="246" cy="28" r="3.5" fill="currentColor" opacity="0.5" />
                <circle class="art-node-pulse" cx="118" cy="42" r="6" fill="var(--accent)" />
                <circle cx="118" cy="42" r="14" fill="none" stroke="var(--accent)" stroke-width="1" opacity="0.4" />
                <circle cx="206" cy="58" r="4.5" fill="var(--accent)" opacity="0.75" />
              </svg>

              <!-- Campaigns: session compass arc & party nodes -->
              <svg v-else-if="p.key === 'campaigns'" viewBox="0 0 280 120" class="art-svg">
                <path d="M 22 86 Q 140 16 258 76" fill="none" stroke="currentColor" stroke-width="1.2" stroke-dasharray="4 6" opacity="0.4" />
                <path d="M 22 86 Q 108 38 178 48" fill="none" stroke="var(--accent)" stroke-width="1.6" opacity="0.85" />
                <circle cx="22" cy="86" r="4" fill="var(--accent)" opacity="0.7" />
                <circle cx="96" cy="52" r="4.5" fill="var(--accent)" opacity="0.85" />
                <circle class="art-node-pulse" cx="178" cy="48" r="6" fill="var(--accent)" />
                <circle cx="178" cy="48" r="14" fill="none" stroke="var(--accent)" stroke-width="1" opacity="0.4" />
                <circle cx="258" cy="76" r="4" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.55" />
              </svg>

              <!-- Rooms: gently undulating acoustic equalizer bars -->
              <svg v-else-if="p.key === 'rooms'" viewBox="0 0 280 120" class="art-svg art-eq">
                <line x1="24" y1="64" x2="256" y2="64" stroke="currentColor" stroke-width="1" opacity="0.18" />
                <rect class="eq-b b1" x="48" y="48" width="5" height="32" rx="2.5" fill="currentColor" opacity="0.4" />
                <rect class="eq-b b2" x="68" y="34" width="5" height="60" rx="2.5" fill="var(--accent)" opacity="0.7" />
                <rect class="eq-b b3" x="88" y="24" width="5" height="80" rx="2.5" fill="var(--accent)" />
                <rect class="eq-b b4" x="108" y="42" width="5" height="44" rx="2.5" fill="currentColor" opacity="0.5" />
                <rect class="eq-b b5" x="128" y="30" width="5" height="68" rx="2.5" fill="var(--accent)" opacity="0.85" />
                <rect class="eq-b b6" x="148" y="18" width="5" height="92" rx="2.5" fill="var(--accent)" />
                <rect class="eq-b b7" x="168" y="38" width="5" height="52" rx="2.5" fill="var(--accent)" opacity="0.7" />
                <rect class="eq-b b8" x="188" y="46" width="5" height="36" rx="2.5" fill="currentColor" opacity="0.45" />
                <rect class="eq-b b9" x="208" y="32" width="5" height="64" rx="2.5" fill="var(--accent)" opacity="0.75" />
                <rect class="eq-b b10" x="228" y="50" width="5" height="28" rx="2.5" fill="currentColor" opacity="0.35" />
              </svg>

              <!-- Tools: geometric polyhedron / d20 wireframe -->
              <svg v-else viewBox="0 0 280 120" class="art-svg">
                <g class="art-poly" transform="translate(140 60)">
                  <polygon points="0,-46 40,-23 40,23 0,46 -40,23 -40,-23" fill="none" stroke="currentColor" stroke-width="1.2" opacity="0.45" />
                  <polygon points="0,-28 24,14 -24,14" fill="none" stroke="var(--accent)" stroke-width="1.5" opacity="0.9" />
                  <g stroke="currentColor" stroke-width="0.9" opacity="0.3">
                    <line x1="0" y1="-46" x2="0" y2="-28" />
                    <line x1="40" y1="-23" x2="0" y2="-28" />
                    <line x1="-40" y1="-23" x2="0" y2="-28" />
                    <line x1="40" y1="23" x2="24" y2="14" />
                    <line x1="-40" y1="23" x2="-24" y2="14" />
                    <line x1="0" y1="46" x2="24" y2="14" />
                    <line x1="0" y1="46" x2="-24" y2="14" />
                  </g>
                </g>
              </svg>
            </div>

            <div class="pillar-foot">
              <h2 class="pillar-title">{{ p.title }}</h2>
              <p class="pillar-sub">{{ p.sub }}</p>
            </div>
          </RouterLink>
        </div>

        <!-- Compact 1-line capability ribbon instead of dense feature paragraphs -->
        <div class="cap-ribbon" data-reveal>
          <span v-for="c in CAPABILITIES" :key="c.label" class="cap-item">
            <Icon :name="c.icon" :size="15" />
            <span>{{ c.label }}</span>
          </span>
        </div>
      </div>
    </section>

    <!-- ============ Short News & Updates Strip (single changelog link) ============ -->
    <section class="l-band l-news-band" data-reveal>
      <div class="l-wrap">
        <div class="sec-head">
          <h2 class="sec-title">Новости и обновления</h2>
          <span class="grow" />
          <RouterLink class="btn btn-sm" :to="{ name: 'changelog' }">
            <Icon name="history" :size="14" /> История изменений
          </RouterLink>
          <RouterLink v-if="admin" class="btn btn-sm btn-ghost" :to="{ name: 'admin', params: { tab: 'news' } }">
            <Icon name="pencil" :size="14" /> Управлять
          </RouterLink>
        </div>

        <div v-if="newsLoading" class="empty" style="padding: 28px 0">
          <Icon name="refresh-cw" class="spin" :size="20" />
        </div>

        <template v-else-if="visibleNews.length">
          <div class="news-strip">
            <RouterLink
              v-for="post in visibleNews"
              :key="post.id"
              class="news-tile"
              :to="{ name: 'newsPost', params: { id: post.id } }"
            >
              <div v-if="post.coverImageId" class="nt-cover">
                <ServiceImage :image-id="post.coverImageId" :crop="post.coverCrop" variant="thumb" :alt="post.title">
                  <div class="nt-cover-ph"><Icon name="image" :size="22" /></div>
                </ServiceImage>
              </div>
              <div class="nt-body">
                <div class="nt-meta">
                  <span v-if="post.pinned" class="nt-pin"><Icon name="pin" :size="11" /></span>
                  <span v-if="post.versions?.[0]" class="nt-ver">v{{ post.versions[0] }}</span>
                  <span class="faint small">{{ formatNewsDate(post.publishedAt || post.createdAt) }}</span>
                </div>
                <h3 class="nt-title">{{ post.title }}</h3>
                <p v-if="post.summary" class="nt-summary muted small">{{ post.summary }}</p>
              </div>
            </RouterLink>
          </div>

          <div v-if="!showAllNews && news.length > 3" class="news-more-row">
            <button type="button" class="btn btn-sm btn-ghost" @click="showAllNews = true">
              Показать ещё ({{ news.length - 3 }}) <Icon name="chevron-down" :size="14" />
            </button>
          </div>
        </template>

        <div v-else class="news-fallback">
          <span class="nt-ver">v{{ latestRelease.version }}</span>
          <b class="nf-release-title">{{ latestRelease.title }}</b>
          <span class="faint small">{{ latestRelease.date }}</span>
        </div>
      </div>
    </section>

    <!-- ============ Minimal Open Footer ============ -->
    <footer class="l-footer">
      <div class="l-wrap l-footer-inner">
        <div class="l-foot-brand">
          <DelveLogo variant="mark" class="l-foot-logo" />
          <span>DELVE</span>
        </div>
        <span class="faint small">v{{ APP_VERSION }}</span>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.landing-page {
  width: 100%;
  overflow-x: clip;
}

.l-wrap {
  max-width: 1480px;
  margin: 0 auto;
  padding-inline: clamp(20px, 4.5vw, 72px);
}

/* ============ Hero (Full-Bleed Open Canvas) ============ */
.l-hero {
  position: relative;
  min-height: clamp(540px, calc(100vh - var(--topbar-h) - 18px), 800px);
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: clamp(44px, 6vh, 80px) 0 clamp(40px, 5vh, 64px);
  border-bottom: 1px solid color-mix(in srgb, var(--border) 75%, transparent);
}

.l-hero-grid-bg {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image:
    radial-gradient(640px 420px at 74% 46%, var(--hub-glow-1, color-mix(in srgb, var(--accent) 8%, transparent)), transparent 68%),
    linear-gradient(to right, color-mix(in srgb, var(--border) 32%, transparent) 1px, transparent 1px),
    linear-gradient(to bottom, color-mix(in srgb, var(--border) 32%, transparent) 1px, transparent 1px);
  background-size: 100% 100%, 72px 72px, 72px 72px;
  mask-image: radial-gradient(ellipse 80% 75% at 55% 45%, #000 18%, transparent 82%);
  -webkit-mask-image: radial-gradient(ellipse 80% 75% at 55% 45%, #000 18%, transparent 82%);
}

.l-hero-inner {
  position: relative;
  z-index: 1;
  max-width: 1480px;
  width: 100%;
  margin: 0 auto;
  padding-inline: clamp(20px, 4.5vw, 72px);
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(300px, 0.85fr);
  align-items: center;
  gap: clamp(32px, 5vw, 80px);
}

.l-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: .18em;
  text-transform: uppercase;
  color: var(--accent);
  margin-bottom: 18px;
}
.l-eyebrow-line {
  width: 34px;
  height: 1px;
  background: linear-gradient(90deg, var(--accent), transparent);
}

.l-brand {
  font-family: var(--font-brand, var(--font-head));
  font-size: clamp(54px, 7.2vw, 108px);
  font-weight: 700;
  letter-spacing: .2em;
  line-height: .98;
  margin: 0 0 22px;
  color: var(--text);
}

.l-lead {
  margin: 0 0 34px;
  font-size: clamp(16px, 1.3vw, 19px);
  line-height: 1.66;
  color: var(--text-muted);
  max-width: 600px;
}

.l-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.l-cta-main {
  padding: 12px 26px;
  font-size: 15.5px;
  border-radius: 10px;
}
.l-cta-sec {
  padding: 12px 22px;
  font-size: 15px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--surface) 75%, transparent);
}
.l-cta-ghost {
  padding: 12px 18px;
  font-size: 15px;
  border-radius: 10px;
  color: var(--text-muted);
}
.l-cta-ghost:hover { color: var(--text); }

/* Hero entrance animation */
.hero-anim {
  animation: hero-rise .75s cubic-bezier(.22, 1, .36, 1) both;
  animation-delay: var(--d, 0ms);
}
@keyframes hero-rise {
  from { opacity: 0; transform: translateY(18px); }
  to { opacity: 1; transform: translateY(0); }
}

/* ============ Living Astrolabe Sculpture ============ */
.l-hero-visual {
  display: flex;
  align-items: center;
  justify-content: center;
}
.astrolabe {
  position: relative;
  width: clamp(290px, 34vw, 430px);
  aspect-ratio: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  transform: translate3d(calc(var(--px, 0) * 10px), calc(var(--py, 0) * 10px), 0);
  transition: transform .35s cubic-bezier(.22, 1, .36, 1);
}
.astro-halo {
  position: absolute;
  inset: 14%;
  border-radius: 50%;
  background: radial-gradient(circle, color-mix(in srgb, var(--accent) 22%, transparent), transparent 68%);
  animation: astro-breathe 6.5s ease-in-out infinite;
}
.astro-svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  color: var(--text-muted);
}
.astro-outer { animation: spin-cw 95s linear infinite; }
.astro-inner { animation: spin-ccw 68s linear infinite; }

.astro-core {
  position: relative;
  z-index: 2;
  width: 44%;
  aspect-ratio: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  transform: translate3d(calc(var(--px, 0) * -8px), calc(var(--py, 0) * -8px), 0);
  transition: transform .35s cubic-bezier(.22, 1, .36, 1);
  animation: astro-float 5.5s ease-in-out infinite;
}
.astro-logo {
  width: 100%;
  height: 100%;
  filter: drop-shadow(0 14px 32px rgb(0 0 0 / 32%));
}

.astro-tag {
  position: absolute;
  z-index: 3;
  padding: 5px 12px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
  letter-spacing: .04em;
  color: var(--text-muted);
  background: color-mix(in srgb, var(--surface) 84%, transparent);
  border: 1px solid color-mix(in srgb, var(--border) 90%, transparent);
  backdrop-filter: blur(8px);
  box-shadow: 0 6px 18px -6px rgb(0 0 0 / 28%);
}
.tag-1 { top: 8%; left: 2%; animation: tag-bob 6s ease-in-out infinite; }
.tag-2 { top: 16%; right: -2%; animation: tag-bob 6.8s ease-in-out .8s infinite; }
.tag-3 { bottom: 14%; left: -2%; animation: tag-bob 7.2s ease-in-out 1.4s infinite; }
.tag-4 { bottom: 6%; right: 4%; animation: tag-bob 6.4s ease-in-out .4s infinite; }

@keyframes spin-cw { to { transform: rotate(360deg); } }
@keyframes spin-ccw { to { transform: rotate(-360deg); } }
@keyframes astro-breathe {
  0%, 100% { transform: scale(.96); opacity: .7; }
  50% { transform: scale(1.06); opacity: 1; }
}
@keyframes astro-float {
  0%, 100% { translate: 0 0; }
  50% { translate: 0 -7px; }
}
@keyframes tag-bob {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-5px); }
}

.l-scroll-cue {
  position: absolute;
  left: 50%;
  bottom: 18px;
  transform: translateX(-50%);
  display: flex;
  justify-content: center;
  pointer-events: none;
}
.l-scroll-line {
  width: 1px;
  height: 30px;
  background: linear-gradient(180deg, transparent, var(--accent), transparent);
  animation: scroll-pulse 2.4s ease-in-out infinite;
}
@keyframes scroll-pulse {
  0%, 100% { opacity: .25; transform: scaleY(.75); }
  50% { opacity: .9; transform: scaleY(1); }
}

/* ============ Wide Bands & Scroll Reveal ============ */
.l-band { padding: clamp(52px, 7vw, 96px) 0; }
.l-news-band {
  padding: clamp(44px, 5.5vw, 72px) 0;
  border-top: 1px solid color-mix(in srgb, var(--border) 75%, transparent);
}

[data-reveal] {
  opacity: 0;
  transform: translateY(22px);
  transition: opacity .65s cubic-bezier(.22, 1, .36, 1), transform .65s cubic-bezier(.22, 1, .36, 1);
  transition-delay: var(--stagger, 0ms);
}
[data-reveal].is-visible {
  opacity: 1;
  transform: translateY(0);
}

/* ============ 4-Pillar Open Showcase ============ */
.pillars-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: clamp(16px, 2vw, 26px);
}

.pillar {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-height: 248px;
  padding: 24px 28px 26px;
  border-radius: 16px;
  background:
    radial-gradient(360px 200px at 100% 0%, color-mix(in srgb, var(--accent) 7%, transparent), transparent 70%),
    color-mix(in srgb, var(--surface) 78%, transparent);
  border: 1px solid var(--border);
  text-decoration: none !important;
  color: var(--text);
  overflow: hidden;
  transition: border-color .22s ease, transform .24s cubic-bezier(.22, 1, .36, 1), background .22s ease, box-shadow .22s ease;
}
.pillar:hover {
  transform: translateY(-4px);
  border-color: color-mix(in srgb, var(--accent) 52%, var(--border));
  background:
    radial-gradient(400px 220px at 100% 0%, color-mix(in srgb, var(--accent) 13%, transparent), transparent 70%),
    var(--surface);
  box-shadow: var(--shadow-lg);
}

.pillar-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.pillar-ico {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--accent-soft);
  color: var(--accent);
  border: 1px solid color-mix(in srgb, var(--accent) 26%, transparent);
}
.pillar-arrow {
  color: var(--text-faint);
  transition: transform .22s ease, color .22s ease;
}
.pillar:hover .pillar-arrow {
  color: var(--accent);
  transform: translateX(4px);
}

.pillar-art {
  margin: 8px 0 6px;
  height: 112px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
}
.art-svg { width: 100%; max-width: 300px; height: 100%; overflow: visible; }
.art-node-pulse { animation: node-glow 3.4s ease-in-out infinite; }
@keyframes node-glow {
  0%, 100% { opacity: .75; }
  50% { opacity: 1; }
}

/* Equalizer smooth wave bars */
.eq-b { transform-box: fill-box; transform-origin: center; animation: eq-wave 2.6s ease-in-out infinite; }
.b1 { animation-delay: 0s; }
.b2 { animation-delay: .2s; }
.b3 { animation-delay: .45s; }
.b4 { animation-delay: .15s; }
.b5 { animation-delay: .6s; }
.b6 { animation-delay: .3s; }
.b7 { animation-delay: .75s; }
.b8 { animation-delay: .25s; }
.b9 { animation-delay: .5s; }
.b10 { animation-delay: .1s; }
@keyframes eq-wave {
  0%, 100% { transform: scaleY(.65); }
  50% { transform: scaleY(1.12); }
}

.art-poly { transform-origin: 0 0; transition: transform .6s cubic-bezier(.22, 1, .36, 1); }
.pillar:hover .art-poly { transform: translate(140px, 60px) rotate(30deg) scale(1.06); }

.pillar-foot { display: flex; flex-direction: column; gap: 4px; }
.pillar-title {
  margin: 0;
  font-family: var(--font-head);
  font-size: clamp(24px, 2vw, 29px);
  font-weight: 600;
  line-height: 1.15;
}
.pillar-sub {
  margin: 0;
  font-size: 14.5px;
  color: var(--text-muted);
}

/* Single-line capability ribbon */
.cap-ribbon {
  margin-top: clamp(28px, 3.5vw, 44px);
  padding-top: clamp(20px, 2.5vw, 28px);
  border-top: 1px solid color-mix(in srgb, var(--border) 65%, transparent);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px 24px;
  flex-wrap: wrap;
}
.cap-item {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13.5px;
  color: var(--text-muted);
}
.cap-item .icon { color: var(--accent); opacity: .85; }

/* ============ Short News & Updates Strip ============ */
.sec-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 22px;
}
.sec-title {
  margin: 0;
  font-size: clamp(24px, 2.4vw, 30px);
  font-weight: 600;
}

.news-strip {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: clamp(14px, 1.8vw, 22px);
}
.news-tile {
  display: flex;
  flex-direction: column;
  border-radius: 14px;
  overflow: hidden;
  background: color-mix(in srgb, var(--surface) 75%, transparent);
  border: 1px solid var(--border);
  text-decoration: none !important;
  color: var(--text);
  transition: border-color .18s, transform .2s ease, background .18s;
}
.news-tile:hover {
  transform: translateY(-2px);
  border-color: color-mix(in srgb, var(--accent) 48%, var(--border));
  background: var(--surface);
}
.nt-cover { aspect-ratio: 16 / 8; background: var(--surface-3); overflow: hidden; }
.nt-cover img { width: 100%; height: 100%; object-fit: cover; display: block; transition: transform .3s ease; }
.news-tile:hover .nt-cover img { transform: scale(1.03); }
.nt-cover-ph { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; color: var(--text-faint); }

.nt-body { padding: 16px 18px 18px; display: flex; flex-direction: column; gap: 7px; flex: 1; }
.nt-meta { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.nt-pin { color: var(--accent); display: inline-flex; }
.nt-ver {
  display: inline-flex; align-items: center; padding: 1px 8px; border-radius: 999px;
  background: var(--accent-soft); color: var(--accent);
  font: 600 11.5px var(--font-mono);
}
.nt-title {
  margin: 0;
  font-family: var(--font-head);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.24;
  transition: color .14s;
}
.news-tile:hover .nt-title { color: var(--accent); }
.nt-summary {
  margin: 0;
  line-height: 1.48;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.news-more-row { margin-top: 14px; display: flex; justify-content: center; }

.news-fallback {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 16px 20px;
  border-radius: 12px;
  background: var(--surface);
  border: 1px solid var(--border);
}
.nf-release-title { font-size: 16px; }

/* ============ Minimal Open Footer ============ */
.l-footer {
  border-top: 1px solid color-mix(in srgb, var(--border) 75%, transparent);
  padding: 22px 0 32px;
}
.l-footer-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.l-foot-brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-family: var(--font-brand, var(--font-head));
  font-weight: 700;
  font-size: 14px;
  letter-spacing: .16em;
  color: var(--text-muted);
}
.l-foot-logo { width: 20px; height: 20px; opacity: .85; }

/* ============ Responsive ============ */
@media (max-width: 1020px) {
  .l-hero-inner { grid-template-columns: 1fr; text-align: center; gap: 36px; }
  .l-hero-copy { display: flex; flex-direction: column; align-items: center; }
  .l-eyebrow-line { display: none; }
  .l-actions { justify-content: center; }
  .astrolabe { width: clamp(240px, 56vw, 330px); }
  .news-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 720px) {
  .l-hero { min-height: 0; padding: 36px 0 44px; }
  .l-scroll-cue { display: none; }
  .pillars-grid { grid-template-columns: 1fr; }
  .pillar { min-height: 210px; padding: 20px 22px; }
  .news-strip { grid-template-columns: 1fr; }
  .astro-tag { display: none; }
  .cap-ribbon { justify-content: flex-start; gap: 10px 18px; }
}
@media (prefers-reduced-motion: reduce) {
  .hero-anim, .astro-outer, .astro-inner, .astro-halo, .astro-core, .astro-tag, .l-scroll-line, .art-node-pulse, .eq-b {
    animation: none !important;
  }
  [data-reveal] { opacity: 1; transform: none; transition: none; }
}
</style>
