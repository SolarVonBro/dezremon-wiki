<script setup lang="ts">
// World Settings -> Foundry VTT integration panel:
// Generates a 1-click `dwf1:...` connection key (works for both Google & Email accounts, zero Firestore cost)
// and provides the module manifest URL + downloadable ZIP package.
import { computed, ref } from 'vue'
import { auth } from '@/firebase'
import { useWorld } from '@/stores/world'
import { buildFoundryConnectionKey } from '@/data/foundryToken'
import Icon from '@/components/common/Icon.vue'
import { toast } from '@/components/common/toast'

const world = useWorld()
const showKey = ref(false)
const generatedKey = ref('')

const baseSiteUrl = computed(() => `${location.origin}${location.pathname}`)
const manifestUrl = computed(() => `${baseSiteUrl.value.replace(/\/?$/, '/')}foundry/module.json`)
const zipUrl = computed(() => `${baseSiteUrl.value.replace(/\/?$/, '/')}foundry/dezremon-wiki-sync.zip`)

function computeKey(): string {
  if (!world.wid) return ''
  const rt = auth.currentUser?.refreshToken || ''
  return buildFoundryConnectionKey({
    wid: world.wid,
    wname: world.world?.name || '',
    rt,
    site: baseSiteUrl.value,
  })
}

async function copyKey() {
  const key = computeKey()
  if (!key) { toast.error('Сначала откройте мир'); return }
  generatedKey.value = key
  try {
    await navigator.clipboard.writeText(key)
    toast.success('Ключ подключения скопирован — вставьте его в настройках модуля в Foundry VTT')
  } catch {
    showKey.value = true
    toast.info('Скопируйте ключ из поля ниже')
  }
}

function toggleReveal() {
  if (!showKey.value && !generatedKey.value) generatedKey.value = computeKey()
  showKey.value = !showKey.value
}

async function copyText(val: string, label: string) {
  try {
    await navigator.clipboard.writeText(val)
    toast.success(`${label} скопирован`)
  } catch {
    toast.error('Не удалось скопировать в буфер обмена')
  }
}
</script>

<template>
  <div class="stack">
    <section class="card card-pad stack">
      <h3 class="panel-title" style="margin: 0"><Icon name="package" /> Модуль для Foundry VTT</h3>
      <p class="muted small" style="margin: 0">
        Подгружает все включённые сущности этого мира (кроме <b>шаблонов атрибутов</b>, <b>календарей</b>, <b>тегов</b> и <b>бросков кубов</b>)
        в отдельное окно внутри Foundry VTT с быстрым поиском, фильтрацией по тегам, аккуратными картинками и темой без «прыгающих» цветов,
        показом карточек игрокам без секретов мастера и опциональным экспортом в журналы Foundry.
      </p>

      <div class="fvtt-box stack-sm">
        <div class="row gap wrap">
          <div class="grow">
            <b>Ключ подключения для этого мира</b>
            <div class="faint small">Содержит ID мира и токен вашей сессии (подходит для входа через Google и по почте).</div>
          </div>
          <button type="button" class="btn btn-primary btn-sm" @click="copyKey">
            <Icon name="key" :size="14" /> Скопировать ключ для Foundry
          </button>
          <button type="button" class="btn btn-sm btn-ghost" @click="toggleReveal">
            <Icon :name="showKey ? 'eye-off' : 'eye'" :size="14" /> {{ showKey ? 'Скрыть' : 'Показать' }}
          </button>
        </div>

        <textarea v-if="showKey" :value="generatedKey" class="input fvtt-key" rows="3" readonly @focus="($event.target as HTMLTextAreaElement).select()" />

        <div class="fvtt-warn small">
          <Icon name="triangle-alert" :size="15" />
          <span>Не передавайте этот ключ игрокам: он даёт доступ от вашего аккаунта. В Foundry VTT ключ сохраняется только локально в браузере Мастера и никогда не отправляется игрокам.</span>
        </div>
      </div>

      <div class="row gap wrap">
        <label class="field grow" style="min-width: 220px">
          <span>ID мира (для открытых миров или входа по Email)</span>
          <div class="row gap-sm">
            <input :value="world.wid ?? ''" class="input" readonly />
            <button type="button" class="btn btn-sm" @click="copyText(world.wid ?? '', 'ID мира')"><Icon name="copy" :size="14" /></button>
          </div>
        </label>
        <label class="field grow" style="min-width: 260px">
          <span>Manifest URL для установки в Foundry VTT</span>
          <div class="row gap-sm">
            <input :value="manifestUrl" class="input" readonly />
            <button type="button" class="btn btn-sm" @click="copyText(manifestUrl, 'Manifest URL')"><Icon name="copy" :size="14" /></button>
          </div>
        </label>
      </div>

      <div class="row gap-sm wrap">
        <a class="btn btn-sm" :href="zipUrl" download="dezremon-wiki-sync.zip">
          <Icon name="download" :size="14" /> Скачать архив модуля (.zip)
        </a>
      </div>
    </section>

    <section class="card card-pad stack-sm">
      <h3 class="panel-title" style="margin: 0"><Icon name="info" /> Как подключить в Foundry VTT</h3>
      <ol class="small muted fvtt-steps">
        <li>Установите модуль <b>«Вики сеттинга — Справочник и синхронизация»</b> (в Foundry: <i>Add-on Modules → Install Module → вставьте Manifest URL</i>, либо распакуйте ZIP в <code>Data/modules/</code>).</li>
        <li>Включите модуль в настройках нужного мира Foundry (<i>Управление модулями</i>).</li>
        <li>Откройте вкладку Журналов и нажмите <b>«Вики сеттинга»</b> (или <b>Alt + W</b>) → <b>Подключить мир</b>.</li>
        <li>Вставьте скопированный выше ключ и нажмите <b>«Сохранить и синхронизировать»</b>. Все секреты мастера будут видны только вам, а при показе карточек игрокам они автоматически вырезаются.</li>
      </ol>
    </section>
  </div>
</template>

<style scoped>
.fvtt-box {
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-2);
}
.fvtt-key {
  font-family: var(--font-mono);
  font-size: 12px;
  word-break: break-all;
}
.fvtt-warn {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  color: var(--warning, #d0872c);
}
.fvtt-steps {
  margin: 0;
  padding-left: 20px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  line-height: 1.5;
}
</style>
