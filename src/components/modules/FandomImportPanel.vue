<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useWorld } from '@/stores/world'
import { useGallery } from '@/stores/gallery'
import { allTypes, typeDef } from '@/model/entityTypes'
import { SAFE_DAILY_WRITES, type PortProgress } from '@/data/backup'
import { plural } from '@/data/util'
import Icon from '@/components/common/Icon.vue'
import { toast } from '@/components/common/toast'
import {
  connectFandomWiki, listFandomCategories, parsePageListInput, scanFandomScope,
  type FandomScope,
} from '@/data/fandom/api'
import {
  buildMappingOverview, estimatePreviewWrites, isNoiseCategory, normTitle, normalizeCanonicalUrl, resolvePageType,
  type FandomCategoryInfo, type FandomDedupeMode, type FandomImageMode, type FandomMappingConfig,
  type FandomPageStub, type FandomSiteInfo, type MappingStatItem,
} from '@/data/fandom/convert'
import { importFandom, type FandomImportReport } from '@/data/fandom'
import type { Visibility } from '@/model/types'

const props = defineProps<{ externalBusy?: boolean }>()
const emit = defineEmits<{ 'busy-change': [busy: boolean] }>()

const world = useWorld()
const gallery = useGallery()

const fmt = (n: number) => n.toLocaleString('ru-RU')
const pct = (p: PortProgress | null) => (p && p.total > 0 ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0)

const MAPPABLE_TYPES = computed(() =>
  allTypes().filter((t) => !['tag', 'dice_roll', 'attribute_template'].includes(t.key)),
)
const typePlural = (key: string) => (key === 'skip' ? 'Пропущено' : typeDef(key).plural)

// =====================================================================================
// Step 1: Connect to Fandom Wiki
// =====================================================================================
const urlInput = ref('')
const phaseBusy = ref<null | 'connect' | 'cats' | 'scan' | 'import'>(null)
const isBusy = computed(() => !!phaseBusy.value || !!props.externalBusy)
const site = ref<FandomSiteInfo | null>(null)
const connectError = ref('')

let abortCtrl: AbortController | null = null
function setBusy(next: typeof phaseBusy.value) {
  phaseBusy.value = next
  emit('busy-change', !!next)
}
function cancelOp() {
  abortCtrl?.abort()
}
onBeforeUnmount(() => abortCtrl?.abort())

// =====================================================================================
// Step 2: Scope selection (Categories / Whole wiki / Manual page list)
// =====================================================================================
const scopeMode = ref<'categories' | 'all' | 'pages'>('categories')
const allCategories = ref<FandomCategoryInfo[]>([])
const catSearch = ref('')
const selectedCats = ref<string[]>([])
const customCatInput = ref('')
const catDepth = ref(1)
const maxPages = ref(500)
const pagesInput = ref('')
const includeLinked = ref(false)
const scanProgress = ref<PortProgress | null>(null)
const scanError = ref('')

const filteredCategories = computed(() => {
  const q = catSearch.value.trim().toLowerCase()
  const list = q
    ? allCategories.value.filter((c) => c.name.toLowerCase().includes(q))
    : allCategories.value
  return list.slice(0, 150)
})
const selectedCatSet = computed(() => new Set(selectedCats.value))
const parsedManualPages = computed(() => (site.value ? parsePageListInput(pagesInput.value, site.value) : []))

function toggleCat(name: string) {
  if (selectedCatSet.value.has(name)) selectedCats.value = selectedCats.value.filter((c) => c !== name)
  else selectedCats.value = [...selectedCats.value, name]
}
function addCustomCat() {
  const clean = customCatInput.value.replace(/^(?:Category|Категория):/i, '').trim()
  if (!clean) return
  if (!selectedCatSet.value.has(clean)) selectedCats.value = [...selectedCats.value, clean]
  customCatInput.value = ''
}

async function doConnect() {
  if (isBusy.value || !urlInput.value.trim()) return
  connectError.value = ''
  scanError.value = ''
  importError.value = ''
  importReport.value = null
  stubs.value = []
  abortCtrl = new AbortController()
  setBusy('connect')
  try {
    const res = await connectFandomWiki(urlInput.value, abortCtrl.signal)
    site.value = res.site
    allCategories.value = []
    selectedCats.value = []
    commonTagName.value = ''

    if (res.initialPage) {
      scopeMode.value = 'pages'
      pagesInput.value = res.initialPage
    } else if (res.initialCategory) {
      scopeMode.value = 'categories'
      selectedCats.value = [res.initialCategory]
    } else {
      scopeMode.value = res.site.articlesCount > 0 && res.site.articlesCount <= 250 ? 'all' : 'categories'
    }
    maxPages.value = res.site.articlesCount > 0 && res.site.articlesCount <= 500 ? res.site.articlesCount : 500

    // Preload categories list for category picker
    setBusy('cats')
    allCategories.value = await listFandomCategories(
      res.site,
      { maxCategories: 4000, minPages: 1 },
      (p) => { scanProgress.value = p },
      abortCtrl.signal,
    )
    toast.success(`Подключено: ${res.site.siteName}`)
  } catch (e: any) {
    if (e?.name !== 'AbortError') {
      connectError.value = e?.message ?? String(e)
      site.value = null
    }
  } finally {
    scanProgress.value = null
    abortCtrl = null
    setBusy(null)
  }
}

function disconnectWiki() {
  if (isBusy.value) return
  site.value = null
  allCategories.value = []
  selectedCats.value = []
  stubs.value = []
  importReport.value = null
  importLog.value = []
  connectError.value = ''
  scanError.value = ''
  importError.value = ''
}

// =====================================================================================
// Step 3: Scanned Stubs, Interactive Mapping & Options
// =====================================================================================
const stubs = ref<FandomPageStub[]>([])
const tplStats = ref<MappingStatItem[]>([])
const catStats = ref<MappingStatItem[]>([])
const mapping = ref<FandomMappingConfig>({
  templateRules: {},
  categoryRules: {},
  tagCategories: {},
  pageOverrides: {},
  defaultType: 'note',
})
const excludedPageIds = ref<Set<number>>(new Set())

// Studio sub-tabs & filters
const studioTab = ref<'templates' | 'categories' | 'pages'>('templates')
const catRuleSearch = ref('')
const pageSearch = ref('')
const pageTypeFilter = ref('')
const pageStatusFilter = ref<'all' | 'new' | 'existing' | 'excluded'>('all')
const pageRenderLimit = ref(150)
const bulkTypePick = ref('character')

// Import options
const optVisibility = ref<Visibility>('members')
const optDedupe = ref<FandomDedupeMode>('skip')
const optImageMode = ref<FandomImageMode>('infobox_and_body')
const optMaxImages = ref(5)
const optParseInfoboxes = ref(true)
const optImportTags = ref(true)
const commonTagName = ref('')
const optAddSourceLink = ref(true)
const optKeepUnresolved = ref(false)
const optStripMetaSections = ref(true)
const optSkipMetaInfoboxRows = ref(true)

const canScan = computed(() => {
  if (!site.value || isBusy.value) return false
  if (scopeMode.value === 'categories') return selectedCats.value.length > 0
  if (scopeMode.value === 'pages') return parsedManualPages.value.length > 0
  return true
})

async function doScan() {
  if (!site.value || !canScan.value) return
  scanError.value = ''
  importReport.value = null
  importLog.value = []
  importError.value = ''
  abortCtrl = new AbortController()
  setBusy('scan')
  try {
    let scope: FandomScope
    if (scopeMode.value === 'all') {
      scope = { mode: 'all', maxPages: Math.max(0, Number(maxPages.value) || 0) }
    } else if (scopeMode.value === 'categories') {
      scope = {
        mode: 'categories',
        categories: selectedCats.value,
        depth: catDepth.value,
        maxPages: Math.max(0, Number(maxPages.value) || 0),
      }
    } else {
      scope = {
        mode: 'pages',
        titles: parsedManualPages.value,
        includeLinked: includeLinked.value,
        maxPages: Math.max(0, Number(maxPages.value) || 0),
      }
    }

    const found = await scanFandomScope(site.value, scope, (p) => { scanProgress.value = p }, abortCtrl.signal)
    if (!found.length) {
      scanError.value = 'По выбранным условиям статей не найдено. Проверьте названия категорий или страниц.'
      stubs.value = []
      return
    }
    stubs.value = found
    const overview = buildMappingOverview(found, mapping.value.defaultType || 'note')
    tplStats.value = overview.templates
    catStats.value = overview.categories
    mapping.value = overview.defaultConfig
    excludedPageIds.value = new Set()
    pageRenderLimit.value = 150
    studioTab.value = overview.templates.length ? 'templates' : overview.categories.length ? 'categories' : 'pages'
    toast.success(`Просканировано статей: ${found.length}`)
  } catch (e: any) {
    if (e?.name !== 'AbortError') scanError.value = e?.message ?? String(e)
  } finally {
    scanProgress.value = null
    abortCtrl = null
    setBusy(null)
  }
}

// Existing world entities index for instant duplicate badge in preview
const existingLookup = computed(() => {
  const byUrl = new Set<string>()
  const byName = new Set<string>()
  const existingTags = new Set<string>()
  for (const e of world.list) {
    if (e.deleted) continue
    if (e.type === 'tag') { existingTags.add(normTitle(e.name)); continue }
    byName.add(normTitle(e.name))
    for (const l of e.links ?? []) if (l?.url) byUrl.add(normalizeCanonicalUrl(l.url))
  }
  return { byUrl, byName, existingTags }
})

function isExistingStub(s: FandomPageStub): boolean {
  const idx = existingLookup.value
  if (idx.byUrl.has(normalizeCanonicalUrl(s.canonicalUrl))) return true
  if (idx.byName.has(normTitle(s.title))) return true
  return s.redirects.some((r) => idx.byName.has(normTitle(r)))
}

const resolvedStubs = computed(() => {
  const m = mapping.value
  const exSet = excludedPageIds.value
  return stubs.value.map((stub) => {
    const resolvedType = resolvePageType(stub, m)
    const excluded = exSet.has(stub.pageid) || resolvedType === 'skip'
    const exists = isExistingStub(stub)
    return { stub, resolvedType, excluded, exists }
  })
})

const previewStats = computed(() => {
  const byType: Record<string, number> = {}
  let toWrite = 0
  let willCreate = 0
  let willUpdate = 0
  let skipExisting = 0
  let excludedCount = 0
  const usedTagNames = new Set<string>()

  for (const row of resolvedStubs.value) {
    if (row.excluded) { excludedCount++; continue }
    if (row.exists && optDedupe.value === 'skip') { skipExisting++; continue }
    toWrite++
    if (row.exists && optDedupe.value === 'update') willUpdate++
    else willCreate++
    byType[row.resolvedType] = (byType[row.resolvedType] ?? 0) + 1
    if (optImportTags.value) {
      for (const c of row.stub.categories) {
        if (mapping.value.tagCategories[c] === false) continue
        if (mapping.value.tagCategories[c] === undefined && isNoiseCategory(c)) continue
        usedTagNames.add(normTitle(c))
      }
    }
  }
  if (commonTagName.value.trim()) usedTagNames.add(normTitle(commonTagName.value))

  let estimatedNewTags = 0
  for (const tk of usedTagNames) if (!existingLookup.value.existingTags.has(tk)) estimatedNewTags++

  const estimatedWrites = estimatePreviewWrites({
    articleCount: toWrite,
    estimatedNewTags,
    imageMode: optImageMode.value,
    maxImagesPerPage: optMaxImages.value,
    withInfoboxes: optParseInfoboxes.value,
  })
  return { byType, toWrite, willCreate, willUpdate, skipExisting, excludedCount, estimatedNewTags, estimatedWrites }
})

const filteredCatStats = computed(() => {
  const q = catRuleSearch.value.trim().toLowerCase()
  const list = q ? catStats.value.filter((c) => c.name.toLowerCase().includes(q)) : catStats.value
  return list.slice(0, 200)
})

const filteredPageRows = computed(() => {
  const q = pageSearch.value.trim().toLowerCase()
  return resolvedStubs.value.filter((r) => {
    if (q && !r.stub.title.toLowerCase().includes(q) && !r.stub.infoboxTemplates.some((t) => t.toLowerCase().includes(q))) return false
    if (pageTypeFilter.value) {
      if (pageTypeFilter.value === 'skip' && r.resolvedType !== 'skip') return false
      if (pageTypeFilter.value !== 'skip' && r.resolvedType !== pageTypeFilter.value) return false
    }
    if (pageStatusFilter.value === 'new' && (r.exists || r.excluded)) return false
    if (pageStatusFilter.value === 'existing' && !r.exists) return false
    if (pageStatusFilter.value === 'excluded' && !r.excluded) return false
    return true
  })
})

function setPageExcluded(pageid: number, excluded: boolean) {
  const next = new Set(excludedPageIds.value)
  if (excluded) next.add(pageid)
  else {
    next.delete(pageid)
    if (mapping.value.pageOverrides[pageid] === 'skip') {
      const ov = { ...mapping.value.pageOverrides }
      delete ov[pageid]
      mapping.value = { ...mapping.value, pageOverrides: ov }
    }
  }
  excludedPageIds.value = next
}

function setPageOverride(pageid: number, typeKey: string) {
  const ov = { ...mapping.value.pageOverrides }
  if (!typeKey) delete ov[pageid]
  else ov[pageid] = typeKey
  mapping.value = { ...mapping.value, pageOverrides: ov }
  if (typeKey && typeKey !== 'skip' && excludedPageIds.value.has(pageid)) {
    const next = new Set(excludedPageIds.value)
    next.delete(pageid)
    excludedPageIds.value = next
  }
}

function bulkIncludeFiltered(include: boolean) {
  const next = new Set(excludedPageIds.value)
  const ov = { ...mapping.value.pageOverrides }
  for (const r of filteredPageRows.value) {
    if (include) {
      next.delete(r.stub.pageid)
      if (r.resolvedType === 'skip') ov[r.stub.pageid] = mapping.value.defaultType || 'note'
    } else {
      next.add(r.stub.pageid)
    }
  }
  excludedPageIds.value = next
  mapping.value = { ...mapping.value, pageOverrides: ov }
}

function bulkAssignType() {
  const t = bulkTypePick.value
  if (!t) return
  const ov = { ...mapping.value.pageOverrides }
  const next = new Set(excludedPageIds.value)
  for (const r of filteredPageRows.value) {
    ov[r.stub.pageid] = t
    if (t !== 'skip') next.delete(r.stub.pageid)
  }
  mapping.value = { ...mapping.value, pageOverrides: ov }
  excludedPageIds.value = next
}

function setAllTagsEnabled(mode: 'meaningful' | 'none') {
  const next: Record<string, boolean> = {}
  for (const c of catStats.value) {
    next[c.name] = mode === 'meaningful' ? (!c.isNoise && !c.isSkip) : false
  }
  mapping.value = { ...mapping.value, tagCategories: next }
}

// =====================================================================================
// Step 4: Execute Import
// =====================================================================================
const importProgress = ref<PortProgress | null>(null)
const importLog = ref<Array<{ level: string; text: string }>>([])
const importLogEl = ref<HTMLElement | null>(null)
const importReport = ref<FandomImportReport | null>(null)
const importError = ref('')

function pushLog(level: string, text: string) {
  importLog.value.push({ level, text })
  if (importLog.value.length > 600) importLog.value.splice(0, importLog.value.length - 600)
  requestAnimationFrame(() => { if (importLogEl.value) importLogEl.value.scrollTop = importLogEl.value.scrollHeight })
}

async function doImport() {
  if (!site.value || isBusy.value || !world.wid || !world.uid) return
  const selectedStubs = resolvedStubs.value.filter((r) => !r.excluded).map((r) => r.stub)
  if (!selectedStubs.length) {
    toast.error('Не выбрано ни одной статьи для импорта')
    return
  }

  importError.value = ''
  importReport.value = null
  importLog.value = []
  abortCtrl = new AbortController()
  setBusy('import')
  let lastPhase = ''

  try {
    // Ensure world gallery metadata is synced so previously imported images can be reused without re-uploading
    if (optImageMode.value !== 'none') {
      pushLog('info', 'Синхронизация списка изображений галереи для дедупликации…')
      await gallery.ensure().catch(() => {})
    }

    const rep = await importFandom(
      selectedStubs,
      {
        wid: world.wid,
        uid: world.uid,
        role: world.role,
        existingEntities: world.list,
        existingRelations: world.visibleRelations,
        existingImages: gallery.list.map((i) => ({ id: i.id, name: i.name, folder: i.folder, deleted: i.deleted })),
      },
      {
        site: site.value,
        mapping: mapping.value,
        visibility: optVisibility.value,
        dedupeMode: optDedupe.value,
        imageMode: optImageMode.value,
        maxImagesPerPage: Math.max(0, Number(optMaxImages.value) || 0),
        parseInfoboxes: optParseInfoboxes.value,
        importCategoriesAsTags: optImportTags.value,
        commonTagName: commonTagName.value.trim(),
        addSourceLink: optAddSourceLink.value,
        keepUnresolvedLinks: optKeepUnresolved.value,
        stripMetaSections: optStripMetaSections.value,
        skipMetaInfoboxRows: optSkipMetaInfoboxRows.value,
      },
      (p) => {
        importProgress.value = p
        if (p.message && (p.level === 'warn' || p.level === 'error' || (p.phase !== 'Изображения' && p.phase !== 'Загрузка статей с Fandom'))) {
          pushLog(p.level ?? 'info', `${p.phase}: ${p.message}`)
        } else if (p.phase !== lastPhase) {
          pushLog('info', p.phase)
        }
        lastPhase = p.phase
      },
      abortCtrl.signal,
    )
    importReport.value = rep
    if (rep.ok) toast.success(`Импорт из «${rep.siteName}» завершён`)
    else if (rep.aborted) toast.info('Импорт остановлен')
    else toast.error('Импорт прерван с ошибкой')
  } catch (e: any) {
    console.error(e)
    importError.value = e?.message ?? String(e)
  } finally {
    abortCtrl = null
    setBusy(null)
  }
}
</script>

<template>
  <section class="card card-pad block fandom-block">
    <h3 class="panel-title"><Icon name="globe" /> Импорт сеттинга из Fandom Wiki</h3>
    <p class="muted small">
      Загружает статьи напрямую с любой <code>*.fandom.com</code> (или совместимой MediaWiki) через API прямо в браузере.
      Умеет разбирать инфобоксы в структурированные поля, атрибуты, родственные и прочие связи и состав организаций,
      превращать wiki-ссылки в живые <code>@упоминания</code>, категории — в теги, редиректы — в псевдонимы,
      а изображения — сжимать и загружать в галерею мира с защитой от дубликатов.
    </p>

    <!-- ================= Step 1: Connect ================= -->
    <div v-if="!site" class="stack-sm">
      <div class="row gap wrap">
        <input
          v-model="urlInput"
          class="input grow"
          placeholder="https://witcher.fandom.com/ru  или  forgottenrealms.fandom.com  или ссылка на статью/категорию"
          :disabled="isBusy"
          @keydown.enter="doConnect"
        />
        <button class="btn btn-primary" type="button" :disabled="isBusy || !urlInput.trim()" @click="doConnect">
          <Icon :name="phaseBusy === 'connect' || phaseBusy === 'cats' ? 'refresh-cw' : 'globe'" :class="{ spin: phaseBusy === 'connect' || phaseBusy === 'cats' }" />
          {{ phaseBusy === 'connect' ? 'Подключение…' : phaseBusy === 'cats' ? 'Категории…' : 'Подключиться' }}
        </button>
        <button v-if="phaseBusy === 'connect' || phaseBusy === 'cats'" class="btn btn-ghost btn-sm" type="button" @click="cancelOp">Отмена</button>
      </div>
      <p class="faint small">Можно вставить адрес главной, языковой раздел (<code>/ru</code>), ссылку на категорию или конкретную статью.</p>
      <p v-if="connectError" class="result err small"><Icon name="triangle-alert" :size="16" /> {{ connectError }}</p>
    </div>

    <!-- ================= Connected wiki + Step 2: Scope ================= -->
    <template v-else>
      <div class="wiki-banner">
        <div class="grow">
          <div class="row gap-sm wrap">
            <b>{{ site.siteName }}</b>
            <span class="badge">{{ site.lang }}</span>
            <span v-if="site.articlesCount" class="badge">~{{ fmt(site.articlesCount) }} {{ plural(site.articlesCount, 'статья', 'статьи', 'статей') }}</span>
            <span v-if="allCategories.length" class="badge">{{ fmt(allCategories.length) }} категорий</span>
          </div>
          <div class="faint small" style="margin-top: 2px">{{ site.server }}</div>
        </div>
        <button class="btn btn-sm btn-ghost" type="button" :disabled="isBusy" @click="disconnectWiki">
          <Icon name="x" :size="14" /> Сменить вики
        </button>
      </div>

      <div class="modes modes-3">
        <label class="mode" :class="{ on: scopeMode === 'categories' }">
          <input v-model="scopeMode" type="radio" value="categories" :disabled="isBusy" />
          <div>
            <b>По категориям</b>
            <div class="small muted">Выберите нужные разделы лора и глубину подкатегорий. Лучше всего для крупных вики.</div>
          </div>
        </label>
        <label class="mode" :class="{ on: scopeMode === 'all' }">
          <input v-model="scopeMode" type="radio" value="all" :disabled="isBusy" />
          <div>
            <b>Вся вики целиком</b>
            <div class="small muted">Все статьи основного пространства имён (с опциональным лимитом).</div>
          </div>
        </label>
        <label class="mode" :class="{ on: scopeMode === 'pages' }">
          <input v-model="scopeMode" type="radio" value="pages" :disabled="isBusy" />
          <div>
            <b>Список страниц / URL</b>
            <div class="small muted">Вставьте конкретные названия или ссылки (+ опция подтянуть связанные статьи).</div>
          </div>
        </label>
      </div>

      <!-- Categories picker -->
      <div v-if="scopeMode === 'categories'" class="sub-box stack-sm">
        <div class="row gap wrap">
          <input v-model="catSearch" class="input input-sm grow" placeholder="Поиск по категориям вики…" :disabled="isBusy" />
          <label class="row gap-sm small">
            <span class="muted">Подкатегории:</span>
            <select v-model.number="catDepth" class="input input-sm" style="width: auto" :disabled="isBusy">
              <option :value="0">только выбранные (0)</option>
              <option :value="1">глубина 1</option>
              <option :value="2">глубина 2</option>
              <option :value="3">глубина 3</option>
            </select>
          </label>
          <label class="row gap-sm small">
            <span class="muted">Лимит статей:</span>
            <input v-model.number="maxPages" class="input input-sm" type="number" min="0" max="10000" style="width: 90px" :disabled="isBusy" title="0 — без ограничения" />
          </label>
        </div>

        <div v-if="selectedCats.length" class="row wrap gap-sm">
          <span class="small muted">Выбрано ({{ selectedCats.length }}):</span>
          <span v-for="c in selectedCats" :key="c" class="chip on">
            {{ c }}
            <button type="button" class="chip-x" :disabled="isBusy" @click="toggleCat(c)">×</button>
          </span>
          <button type="button" class="btn btn-sm btn-ghost" :disabled="isBusy" @click="selectedCats = []">Сбросить</button>
        </div>

        <div v-if="allCategories.length" class="cat-grid">
          <label v-for="c in filteredCategories" :key="c.name" class="cat-item small" :class="{ on: selectedCatSet.has(c.name) }">
            <input type="checkbox" :checked="selectedCatSet.has(c.name)" :disabled="isBusy" @change="toggleCat(c.name)" />
            <span class="grow ellipsis" :title="c.name">{{ c.name }}</span>
            <span class="faint">{{ c.pages }}<template v-if="c.subcats">+{{ c.subcats }}к</template></span>
          </label>
        </div>
        <p v-if="allCategories.length > filteredCategories.length" class="faint small">
          Показано {{ filteredCategories.length }} из {{ fmt(allCategories.length) }} — воспользуйтесь поиском выше или введите категорию вручную.
        </p>

        <div class="row gap-sm wrap">
          <input
            v-model="customCatInput"
            class="input input-sm grow"
            placeholder="Добавить категорию по точному названию (если не нашлась в списке)…"
            :disabled="isBusy"
            @keydown.enter="addCustomCat"
          />
          <button class="btn btn-sm" type="button" :disabled="isBusy || !customCatInput.trim()" @click="addCustomCat">
            <Icon name="plus" :size="14" /> Добавить
          </button>
        </div>
      </div>

      <!-- Whole wiki options -->
      <div v-else-if="scopeMode === 'all'" class="sub-box stack-sm">
        <div class="row gap wrap">
          <label class="row gap-sm small">
            <span>Максимум статей за проход (0 = все):</span>
            <input v-model.number="maxPages" class="input input-sm" type="number" min="0" max="20000" style="width: 110px" :disabled="isBusy" />
          </label>
        </div>
        <p v-if="site.articlesCount > 1500 && (!maxPages || maxPages > 1500)" class="small warn-text">
          <Icon name="triangle-alert" :size="14" />
          На вики ~{{ fmt(site.articlesCount) }} статей. Полный импорт с картинками может превысить дневной лимит бесплатного тарифа Firebase (20 000 записей) — лучше задать лимит или импортировать по категориям.
        </p>
      </div>

      <!-- Manual page list -->
      <div v-else class="sub-box stack-sm">
        <textarea
          v-model="pagesInput"
          class="input"
          rows="4"
          placeholder="По одной статье или полной ссылке на строку, например:&#10;Геральт из Ривии&#10;Вызима&#10;https://vedmak.fandom.com/wiki/Школа_Волка"
          :disabled="isBusy"
        />
        <div class="row gap wrap">
          <label class="check small">
            <input v-model="includeLinked" type="checkbox" :disabled="isBusy" />
            Также подтянуть статьи, на которые ссылаются указанные (1 шаг)
          </label>
          <label v-if="includeLinked" class="row gap-sm small">
            <span class="muted">Лимит:</span>
            <input v-model.number="maxPages" class="input input-sm" type="number" min="1" max="5000" style="width: 90px" :disabled="isBusy" />
          </label>
          <span class="faint small">Указано: {{ parsedManualPages.length }}</span>
        </div>
      </div>

      <div class="row gap wrap">
        <button class="btn btn-primary" type="button" :disabled="!canScan" @click="doScan">
          <Icon :name="phaseBusy === 'scan' ? 'refresh-cw' : 'search'" :class="{ spin: phaseBusy === 'scan' }" />
          {{ phaseBusy === 'scan' ? 'Сканирование…' : stubs.length ? 'Пересканировать' : 'Сканировать статьи' }}
        </button>
        <button v-if="phaseBusy === 'scan'" class="btn btn-sm btn-danger" type="button" @click="cancelOp">Остановить</button>
      </div>

      <div v-if="phaseBusy === 'scan' && scanProgress" class="progress">
        <div class="bar"><div class="fill" :style="{ width: pct(scanProgress) + '%' }" /></div>
        <div class="small muted">
          {{ scanProgress.phase }}<template v-if="scanProgress.total"> — {{ scanProgress.done }} / {{ scanProgress.total }}</template><template v-if="scanProgress.message"> · {{ scanProgress.message }}</template>
        </div>
      </div>
      <p v-if="scanError" class="result err small"><Icon name="triangle-alert" :size="16" /> {{ scanError }}</p>

      <!-- ================= Step 3: Mapping Studio & Settings ================= -->
      <template v-if="stubs.length">
        <div class="summary">
          <div class="row wrap gap-sm">
            <b>Найдено: {{ fmt(stubs.length) }}</b>
            <span class="muted small">
              · к записи: <b>{{ fmt(previewStats.toWrite) }}</b>
              <template v-if="previewStats.willCreate"> (новых: {{ fmt(previewStats.willCreate) }}<template v-if="previewStats.willUpdate">, обновлений: {{ fmt(previewStats.willUpdate) }}</template>)</template>
              <template v-else-if="previewStats.willUpdate"> (обновлений: {{ fmt(previewStats.willUpdate) }})</template>
              <template v-if="previewStats.skipExisting"> · пропущено существующих: {{ fmt(previewStats.skipExisting) }}</template>
              <template v-if="previewStats.excludedCount"> · исключено: {{ fmt(previewStats.excludedCount) }}</template>
              <template v-if="previewStats.estimatedNewTags"> · новых тегов: {{ fmt(previewStats.estimatedNewTags) }}</template>
              · ~{{ fmt(previewStats.estimatedWrites) }} записей Firestore
            </span>
          </div>
          <div class="counts small">
            <span v-for="(n, k) in previewStats.byType" :key="k" class="chip-count">
              {{ typePlural(String(k)) }}: <b>{{ n }}</b>
            </span>
            <span v-if="!previewStats.toWrite" class="muted">Нет статей к записи (проверьте фильтры и режим дубликатов)</span>
          </div>
        </div>

        <!-- Mapping Studio Tabs -->
        <div class="studio">
          <div class="tabs">
            <button type="button" class="tab" :class="{ on: studioTab === 'templates' }" @click="studioTab = 'templates'">
              <Icon name="layout-grid" :size="14" /> Инфобоксы ({{ tplStats.length }})
            </button>
            <button type="button" class="tab" :class="{ on: studioTab === 'categories' }" @click="studioTab = 'categories'">
              <Icon name="tag" :size="14" /> Категории ({{ catStats.length }})
            </button>
            <button type="button" class="tab" :class="{ on: studioTab === 'pages' }" @click="studioTab = 'pages'">
              <Icon name="file-text" :size="14" /> Статьи ({{ stubs.length }})
            </button>
          </div>

          <!-- Tab 1: Infobox template rules -->
          <div v-if="studioTab === 'templates'" class="studio-body">
            <p v-if="!tplStats.length" class="small muted">На отсканированных страницах шаблонов инфобоксов не обнаружено — распределение идёт по категориям.</p>
            <div v-else class="table-wrap">
              <table class="table small">
                <thead><tr><th>Шаблон инфобокса</th><th style="width: 70px">Статей</th><th style="width: 210px">Тип сущности в мире</th></tr></thead>
                <tbody>
                  <tr v-for="t in tplStats" :key="t.name">
                    <td>{{ t.name }}</td>
                    <td class="muted">{{ t.count }}</td>
                    <td>
                      <select
                        class="input input-sm"
                        :value="mapping.templateRules[t.name] ?? ''"
                        :disabled="isBusy"
                        @change="mapping = { ...mapping, templateRules: { ...mapping.templateRules, [t.name]: ($event.target as HTMLSelectElement).value } }"
                      >
                        <option value="">Авто (по категориям)</option>
                        <option value="skip">— Пропустить статьи —</option>
                        <option v-for="et in MAPPABLE_TYPES" :key="et.key" :value="et.key">{{ et.label }}</option>
                      </select>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <!-- Tab 2: Category rules & tags -->
          <div v-else-if="studioTab === 'categories'" class="studio-body stack-sm">
            <div class="row gap-sm wrap">
              <input v-model="catRuleSearch" class="input input-sm grow" placeholder="Фильтр категорий…" />
              <button type="button" class="btn btn-sm btn-ghost" :disabled="isBusy" @click="setAllTagsEnabled('meaningful')">Теги: значимые</button>
              <button type="button" class="btn btn-sm btn-ghost" :disabled="isBusy" @click="setAllTagsEnabled('none')">Теги: выкл. все</button>
            </div>
            <div class="table-wrap">
              <table class="table small">
                <thead><tr><th>Категория</th><th style="width: 65px">Статей</th><th style="width: 195px">Тип сущности</th><th style="width: 56px; text-align: center">Тег</th></tr></thead>
                <tbody>
                  <tr v-for="c in filteredCatStats" :key="c.name">
                    <td>
                      {{ c.name }}
                      <span v-if="c.isSkip" class="badge" style="margin-left: 4px">мета</span>
                      <span v-else-if="c.isNoise" class="faint" style="margin-left: 4px">(служебная)</span>
                    </td>
                    <td class="muted">{{ c.count }}</td>
                    <td>
                      <select
                        class="input input-sm"
                        :value="mapping.categoryRules[c.name] ?? ''"
                        :disabled="isBusy"
                        @change="mapping = { ...mapping, categoryRules: { ...mapping.categoryRules, [c.name]: ($event.target as HTMLSelectElement).value } }"
                      >
                        <option value="">Авто</option>
                        <option value="skip">— Пропустить статьи —</option>
                        <option v-for="et in MAPPABLE_TYPES" :key="et.key" :value="et.key">{{ et.label }}</option>
                      </select>
                    </td>
                    <td style="text-align: center">
                      <input
                        type="checkbox"
                        :checked="mapping.tagCategories[c.name] !== false"
                        :disabled="isBusy || !optImportTags"
                        @change="mapping = { ...mapping, tagCategories: { ...mapping.tagCategories, [c.name]: ($event.target as HTMLInputElement).checked } }"
                      />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-if="catStats.length > filteredCatStats.length" class="faint small">Показаны первые {{ filteredCatStats.length }} категорий из {{ catStats.length }}.</p>
          </div>

          <!-- Tab 3: Per-page inspection & override -->
          <div v-else class="studio-body stack-sm">
            <div class="row gap-sm wrap">
              <input v-model="pageSearch" class="input input-sm grow" placeholder="Поиск по названию статьи или инфобоксу…" />
              <select v-model="pageTypeFilter" class="input input-sm" style="width: 160px">
                <option value="">Все типы</option>
                <option value="skip">Пропущенные</option>
                <option v-for="et in MAPPABLE_TYPES" :key="et.key" :value="et.key">{{ et.plural }}</option>
              </select>
              <select v-model="pageStatusFilter" class="input input-sm" style="width: 145px">
                <option value="all">Все статусы</option>
                <option value="new">Только новые</option>
                <option value="existing">Уже есть в мире</option>
                <option value="excluded">Исключённые</option>
              </select>
            </div>
            <div class="row gap-sm wrap small">
              <span class="muted">Показано: {{ filteredPageRows.length }}</span>
              <button type="button" class="btn btn-sm btn-ghost" :disabled="isBusy" @click="bulkIncludeFiltered(true)">Выбрать все</button>
              <button type="button" class="btn btn-sm btn-ghost" :disabled="isBusy" @click="bulkIncludeFiltered(false)">Исключить все</button>
              <span class="muted" style="margin-left: auto">Назначить тип:</span>
              <select v-model="bulkTypePick" class="input input-sm" style="width: 145px" :disabled="isBusy">
                <option v-for="et in MAPPABLE_TYPES" :key="et.key" :value="et.key">{{ et.label }}</option>
                <option value="skip">Пропустить</option>
              </select>
              <button type="button" class="btn btn-sm" :disabled="isBusy" @click="bulkAssignType">Применить</button>
            </div>

            <div class="table-wrap">
              <table class="table small">
                <thead>
                  <tr>
                    <th style="width: 32px" />
                    <th>Статья</th>
                    <th style="width: 185px">Тип сущности</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="r in filteredPageRows.slice(0, pageRenderLimit)" :key="r.stub.pageid" :class="{ dimmed: r.excluded }">
                    <td>
                      <input type="checkbox" :checked="!r.excluded" :disabled="isBusy" @change="setPageExcluded(r.stub.pageid, !($event.target as HTMLInputElement).checked)" />
                    </td>
                    <td>
                      <div class="row gap-sm wrap">
                        <a :href="r.stub.canonicalUrl" target="_blank" rel="noopener noreferrer" class="page-link">{{ r.stub.title }}</a>
                        <span v-if="r.exists" class="badge badge-exist" title="Совпадение по ссылке Fandom или названию">в мире</span>
                        <span v-if="r.stub.redirects.length" class="faint">+{{ r.stub.redirects.length }} псевд.</span>
                      </div>
                      <div v-if="r.stub.infoboxTemplates.length" class="faint" style="font-size: 11px">
                        {{ r.stub.infoboxTemplates.slice(0, 2).join(', ') }}
                      </div>
                    </td>
                    <td>
                      <select
                        class="input input-sm"
                        :value="mapping.pageOverrides[r.stub.pageid] ?? r.resolvedType"
                        :disabled="isBusy"
                        @change="setPageOverride(r.stub.pageid, ($event.target as HTMLSelectElement).value)"
                      >
                        <option value="skip">— Пропустить —</option>
                        <option v-for="et in MAPPABLE_TYPES" :key="et.key" :value="et.key">{{ et.label }}</option>
                      </select>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div v-if="filteredPageRows.length > pageRenderLimit">
              <button type="button" class="btn btn-sm btn-ghost" @click="pageRenderLimit += 200">
                Показать ещё (осталось {{ filteredPageRows.length - pageRenderLimit }})
              </button>
            </div>
          </div>
        </div>

        <!-- Import Options Grid -->
        <div class="opts-grid">
          <label class="field small">
            <span>Видимость новых статей</span>
            <select v-model="optVisibility" class="input input-sm" :disabled="isBusy">
              <option value="members">Участникам мира</option>
              <option value="public">Всем (публично, если мир открыт)</option>
              <option value="master">Только мастерам</option>
            </select>
          </label>
          <label class="field small">
            <span>Если статья уже есть в мире</span>
            <select v-model="optDedupe" class="input input-sm" :disabled="isBusy">
              <option value="skip">Пропускать существующие (безопасный доимпорт)</option>
              <option value="update">Обновлять существующие (сохраняя ID и секреты)</option>
              <option value="create">Создавать заново (дубликаты)</option>
            </select>
          </label>
          <label class="field small">
            <span>Изображения</span>
            <select v-model="optImageMode" class="input input-sm" :disabled="isBusy">
              <option value="infobox_and_body">Портреты + иллюстрации в тексте</option>
              <option value="infobox_only">Только портреты из инфобоксов (экономия квоты)</option>
              <option value="all_with_galleries">Всё, включая галереи и вкладки</option>
              <option value="none">Без загрузки изображений</option>
            </select>
          </label>
          <label v-if="optImageMode === 'infobox_and_body' || optImageMode === 'all_with_galleries'" class="field small">
            <span>Лимит иллюстраций на статью (0 = все)</span>
            <input v-model.number="optMaxImages" class="input input-sm" type="number" min="0" max="50" :disabled="isBusy" />
          </label>
          <label class="field small">
            <span>Тип по умолчанию (если не определился)</span>
            <select
              class="input input-sm"
              :value="mapping.defaultType"
              :disabled="isBusy"
              @change="mapping = { ...mapping, defaultType: ($event.target as HTMLSelectElement).value }"
            >
              <option v-for="et in MAPPABLE_TYPES" :key="et.key" :value="et.key">{{ et.label }}</option>
            </select>
          </label>
          <label class="field small">
            <span>Общий тег для всех статей (необязательно)</span>
            <input v-model="commonTagName" class="input input-sm" :placeholder="site ? `Без тега (напр.: ${site.siteName})` : 'Без тега'" :disabled="isBusy" />
          </label>
        </div>

        <div class="stack-sm opts">
          <label class="check small"><input v-model="optParseInfoboxes" type="checkbox" :disabled="isBusy" /> Разбирать инфобоксы в поля сущностей, атрибуты, родственные/прочие связи и состав организаций</label>
          <label class="check small"><input v-model="optImportTags" type="checkbox" :disabled="isBusy" /> Создавать и назначать теги из категорий вики (объединяются с существующими по названию)</label>
          <label class="check small"><input v-model="optSkipMetaInfoboxRows" type="checkbox" :disabled="isBusy || !optParseInfoboxes" /> Пропускать служебные строки инфобоксов (появления в играх/комиксах, актёры озвучки…)</label>
          <label class="check small"><input v-model="optStripMetaSections" type="checkbox" :disabled="isBusy" /> Убирать служебные разделы в конце статей («Примечания», «Ссылки», «Источники», «Появления»…)</label>
          <label class="check small"><input v-model="optAddSourceLink" type="checkbox" :disabled="isBusy" /> Добавлять ссылку на оригинал статьи Fandom в блок «Ссылки» (используется и для дедупликации)</label>
          <label class="check small"><input v-model="optKeepUnresolved" type="checkbox" :disabled="isBusy" /> Оставлять ссылки на неимпортированные статьи внешними ссылками на Fandom (иначе — обычный текст)</label>
        </div>

        <p v-if="previewStats.estimatedWrites > SAFE_DAILY_WRITES" class="result err small">
          <Icon name="triangle-alert" :size="16" />
          Оценка ~{{ fmt(previewStats.estimatedWrites) }} записей превышает безопасный дневной лимит бесплатного тарифа Firebase ({{ fmt(SAFE_DAILY_WRITES) }} из 20 000).
          Вы можете импортировать частями (или выбрать «Только портреты» / «Без изображений») — режим «Пропускать существующие» позволит продолжить завтра без дубликатов.
        </p>
        <p v-else-if="previewStats.estimatedWrites > 5000" class="small warn-text">
          <Icon name="triangle-alert" :size="14" />
          Заметная часть дневного лимита Firestore (~{{ fmt(previewStats.estimatedWrites) }} из 20 000 записей).
        </p>

        <div class="row gap wrap">
          <button
            class="btn btn-primary"
            type="button"
            :disabled="isBusy || !previewStats.toWrite"
            @click="doImport"
          >
            <Icon :name="phaseBusy === 'import' ? 'refresh-cw' : 'download'" :class="{ spin: phaseBusy === 'import' }" />
            {{ phaseBusy === 'import' ? 'Импорт…' : `Импортировать ${fmt(previewStats.toWrite)} ${plural(previewStats.toWrite, 'статью', 'статьи', 'статей')} в мир` }}
          </button>
          <button v-if="phaseBusy === 'import'" class="btn btn-sm btn-danger" type="button" @click="cancelOp">Остановить</button>
        </div>
      </template>

      <!-- ================= Step 4: Progress, Log & Final Report ================= -->
      <div v-if="phaseBusy === 'import' && importProgress" class="progress">
        <div class="bar"><div class="fill" :style="{ width: pct(importProgress) + '%' }" /></div>
        <div class="small muted">
          {{ importProgress.phase }}<template v-if="importProgress.total"> — {{ importProgress.done }} / {{ importProgress.total }}</template><template v-if="importProgress.message"> · {{ importProgress.message }}</template>
        </div>
      </div>

      <div v-if="importLog.length" ref="importLogEl" class="log">
        <div v-for="(l, i) in importLog" :key="i" :class="'log-' + l.level">{{ l.text }}</div>
      </div>

      <div v-if="importReport" class="result small" :class="importReport.ok ? 'ok' : 'err'">
        <Icon :name="importReport.ok ? 'circle-check' : 'triangle-alert'" :size="16" />
        <div class="grow">
          <template v-if="importReport.ok">Импорт из «<b>{{ importReport.siteName }}</b>» завершён.</template>
          <template v-else>{{ importReport.error }}</template>
          <div class="muted">
            Создано: <b>{{ fmt(importReport.created) }}</b><template v-if="importReport.updated">, обновлено: <b>{{ fmt(importReport.updated) }}</b></template><template v-if="importReport.skippedExisting">, пропущено существующих: {{ fmt(importReport.skippedExisting) }}</template>.
            Записей Firestore: {{ fmt(importReport.writes) }}.
          </div>
          <div class="muted">
            Изображений: загружено {{ importReport.images.uploaded }}<template v-if="importReport.images.reused">, переиспользовано {{ importReport.images.reused }}</template><template v-if="importReport.images.failed">, ошибок {{ importReport.images.failed }}</template>.
            Упоминаний: {{ importReport.mentions.converted }}<template v-if="importReport.mentions.unresolved">, не найдено в мире {{ importReport.mentions.unresolved }}</template>.
          </div>
          <div class="counts">
            <span v-for="(n, k) in importReport.byType" :key="k" class="chip-count">{{ typePlural(String(k)) }}: <b>{{ n }}</b></span>
            <span v-if="importReport.relations" class="chip-count">Связи: <b>{{ importReport.relations }}</b></span>
            <span v-if="importReport.orgMembers" class="chip-count">Участники организаций: <b>{{ importReport.orgMembers }}</b></span>
            <span v-if="importReport.tagsReused" class="chip-count">Использовано сущ. тегов: <b>{{ importReport.tagsReused }}</b></span>
          </div>
          <details v-if="importReport.warnings.length" style="margin-top: 6px">
            <summary>Предупреждения ({{ importReport.warnings.length }})</summary>
            <ul class="warn-list"><li v-for="(w, i) in importReport.warnings" :key="i">{{ w }}</li></ul>
          </details>
        </div>
      </div>
      <p v-if="importError" class="result err small"><Icon name="triangle-alert" :size="16" /> {{ importError }}</p>
    </template>
  </section>
</template>

<style scoped>
.block { display: flex; flex-direction: column; gap: 10px; }
.block .panel-title { margin-bottom: 0; }
.block p { margin: 0; }
.block code { font-family: var(--font-mono); font-size: 12px; background: var(--surface-2); padding: 0 4px; border-radius: 4px; }
.wiki-banner { display: flex; gap: 10px; align-items: center; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--surface-2); }
.modes { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 8px; }
.mode { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-sm); cursor: pointer; background: var(--surface); }
.mode:hover { border-color: var(--accent); }
.mode.on { border-color: var(--accent); background: var(--accent-soft); }
.mode input { margin-top: 3px; accent-color: var(--accent); }
.sub-box { padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--surface-2); }
.cat-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 4px 10px; max-height: 210px; overflow-y: auto; padding: 4px 2px; }
.cat-item { display: flex; align-items: center; gap: 6px; padding: 4px 7px; border-radius: 6px; cursor: pointer; border: 1px solid transparent; }
.cat-item:hover { background: var(--surface-3); }
.cat-item.on { background: var(--accent-soft); border-color: color-mix(in srgb, var(--accent) 40%, transparent); }
.cat-item input { accent-color: var(--accent); flex-shrink: 0; }
.chip-x { background: none; border: none; color: inherit; cursor: pointer; padding: 0 2px; font-size: 14px; line-height: 1; opacity: 0.75; }
.chip-x:hover { opacity: 1; }
.summary { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--surface-2); }
.counts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 2px; }
.chip-count { padding: 2px 8px; border-radius: 6px; background: var(--surface-3); color: var(--text-muted); }
.chip-count b { color: var(--text); font-weight: 600; }
.studio { border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--surface); overflow: hidden; }
.studio .tabs { padding: 6px 8px 0; background: var(--surface-2); border-bottom: 1px solid var(--border); margin-bottom: 0; }
.studio-body { padding: 10px 12px; }
.table-wrap { max-height: 310px; overflow-y: auto; border: 1px solid var(--border); border-radius: 6px; }
.table-wrap .table { margin: 0; }
.table-wrap thead th { position: sticky; top: 0; background: var(--surface-2); z-index: 1; }
.dimmed { opacity: 0.5; }
.page-link { color: var(--text); text-decoration: none; font-weight: 500; }
.page-link:hover { color: var(--accent); text-decoration: underline; }
.badge-exist { background: color-mix(in srgb, var(--info) 20%, var(--surface-3)); color: var(--info); }
.opts-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 10px; }
.opts { padding: 2px 0; }
.progress { display: flex; flex-direction: column; gap: 4px; }
.bar { height: 8px; border-radius: 4px; background: var(--surface-3); overflow: hidden; }
.fill { height: 100%; background: var(--accent); transition: width .25s ease; }
.log { max-height: 220px; overflow-y: auto; font-family: var(--font-mono); font-size: 12px; line-height: 1.5; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--surface-2); color: var(--text-muted); }
.log-warn { color: var(--warning); }
.log-error { color: var(--danger); }
.result { display: flex; gap: 8px; align-items: flex-start; padding: 10px 12px; border-radius: var(--radius-sm); border: 1px solid var(--border); background: var(--surface-2); }
.result > .icon { margin-top: 2px; flex-shrink: 0; }
.result.ok { border-color: color-mix(in srgb, var(--success) 45%, transparent); }
.result.ok > .icon { color: var(--success); }
.result.err { border-color: color-mix(in srgb, var(--danger) 45%, transparent); }
.result.err > .icon { color: var(--danger); }
.warn-text { color: var(--warning); }
.warn-list { margin: 6px 0 0; padding-left: 18px; color: var(--text-muted); max-height: 220px; overflow-y: auto; }
details summary { cursor: pointer; color: var(--text-muted); }
</style>
