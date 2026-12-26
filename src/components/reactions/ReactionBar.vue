<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom'
import { useWorld } from '@/stores/world'
import { useEmojis } from '@/stores/emojis'
import { useSession } from '@/stores/session'
import {
  applyOptimisticReactions, clearReactionEmoji, isReactionInFlight, reconcileOptimisticReactions,
  removeUserReaction, toggleReaction, type ReactionTargetKind,
} from '@/data/reactions'
import {
  MAX_REACTIONS_PER_TARGET, mergeCommentReactions, sortedReactionEntries, type ReactionSurface,
} from '@/data/emojiPure'
import { preloadTwemojiSprite } from '@/data/twemojiSprite'
import Icon from '@/components/common/Icon.vue'
import EmojiGlyph from './EmojiGlyph.vue'
import EmojiPicker from './EmojiPicker.vue'
import { toast } from '@/components/common/toast'
import type { ReactionsMap } from '@/model/types'

const props = withDefaults(defineProps<{
  targetKind: ReactionTargetKind
  targetId: string
  /** Entity type key for enforcing the world owner's allowedEntityTypes policy. */
  entityType?: string | null
  reactions?: ReactionsMap | null
  /** Legacy comment likes[] merged seamlessly into ❤️ (u_2764). */
  legacyLikes?: string[] | null
  /** Compact read-mostly strip for entity cards / table rows. */
  compact?: boolean
  /** Maximum pills displayed in compact mode before showing +N. */
  maxCompact?: number
  /** Show the "+" add-reaction button even when there are no reactions yet (false when HoverReactBar is used). */
  showAddWhenEmpty?: boolean
  /** Disable interactions (e.g. during entity editing or preview). */
  readonly?: boolean
}>(), {
  entityType: null,
  compact: false,
  maxCompact: 5,
  showAddWhenEmpty: false,
  readonly: false,
})

const world = useWorld()
const emojis = useEmojis()
const session = useSession()

const uid = computed(() => world.uid)
const surface = computed<ReactionSurface>(() => (props.compact && props.targetKind === 'entity' ? 'list' : props.targetKind))
const allowed = computed(() => world.reactionsAllowed(surface.value, props.entityType))
const canReact = computed(() => allowed.value && !props.readonly && world.isMember && !world.preview && !world.adminReadOnly && !!world.wid && !!uid.value)
const canModerate = computed(() => !props.readonly && world.isMaster && !world.preview && !world.adminReadOnly && !!world.wid)

const baseMap = computed(() =>
  props.targetKind === 'comment'
    ? mergeCommentReactions(props.reactions, props.legacyLikes)
    : (props.reactions ?? {}),
)

const mergedMap = computed(() => applyOptimisticReactions(props.targetKind, props.targetId, baseMap.value))
watch(baseMap, (next) => reconcileOptimisticReactions(props.targetKind, props.targetId, next))

const allPills = computed(() => sortedReactionEntries(mergedMap.value))
const shownPills = computed(() => (props.compact ? allPills.value.slice(0, props.maxCompact) : allPills.value))
const overflowCount = computed(() => (props.compact ? Math.max(0, allPills.value.length - props.maxCompact) : 0))
const myActiveKeys = computed(() => {
  const me = uid.value
  const s = new Set<string>()
  if (!me) return s
  for (const p of allPills.value) if (p.uids.includes(me)) s.add(p.key)
  return s
})

const pickerOpen = ref(false)
const addBtnEl = ref<HTMLElement | null>(null)

async function onToggle(key: string) {
  if (!canReact.value || !world.wid || !uid.value || isReactionInFlight(props.targetKind, props.targetId, key)) return
  const adding = !myActiveKeys.value.has(key)
  if (adding && !world.emojiKeyAllowed(key)) {
    toast.error('Владелец мира отключил этот тип эмодзи')
    return
  }
  hideTooltip()
  if (adding) emojis.rememberRecent(key)
  try {
    const res = await toggleReaction(world.wid, props.targetKind, props.targetId, key, uid.value, baseMap.value)
    if (!res) return
    if (props.targetKind === 'entity') {
      world.patchEntityReactions(props.targetId, res.nextMap, res.reactedAt, res.updatedAt)
    }
    if (res.action === 'add') emojis.rememberRecent(key)
  } catch (e: any) {
    toast.error(e?.code === 'permission-denied' ? 'Нет прав на реакцию' : (e?.message ?? 'Не удалось поставить реакцию'))
  }
}

async function onClearEmoji(key: string) {
  if (!canModerate.value || !world.wid) return
  hideTooltip()
  try {
    const res = await clearReactionEmoji(world.wid, props.targetKind, props.targetId, key)
    if (res && props.targetKind === 'entity') {
      world.patchEntityReactions(props.targetId, res.nextMap, res.reactedAt, res.updatedAt)
    }
  } catch (e: any) {
    toast.error('Не удалось снять реакцию: ' + (e?.message ?? e))
  }
}

async function onRemoveUser(key: string, targetUid: string) {
  if (!canModerate.value || !world.wid) return
  try {
    const res = await removeUserReaction(world.wid, props.targetKind, props.targetId, key, targetUid)
    if (res && props.targetKind === 'entity') {
      world.patchEntityReactions(props.targetId, res.nextMap, res.reactedAt, res.updatedAt)
    }
  } catch (e: any) {
    toast.error('Не удалось убрать реакцию участника: ' + (e?.message ?? e))
  }
}

function memberLabel(u: string): string {
  if (u === uid.value) {
    const mine = world.members.find((m) => m.uid === u)?.displayName || session.displayName()
    return `${mine} (вы)`
  }
  return world.memberName(u)
}

// ---------- Floating Discord-style hover tooltip (interactive for masters) ----------
const tipKey = ref<string | null>(null)
const tipAnchor = ref<HTMLElement | null>(null)
const tipEl = ref<HTMLElement | null>(null)
let tipHideTimer: ReturnType<typeof setTimeout> | null = null
let tipShowTimer: ReturnType<typeof setTimeout> | null = null
let stopTipFloat: (() => void) | null = null

const tipPill = computed(() => (tipKey.value ? allPills.value.find((p) => p.key === tipKey.value) ?? null : null))
const tipInfo = computed(() => (tipKey.value ? emojis.resolve(tipKey.value) : null))

function updateTipPos() {
  if (!tipAnchor.value || !tipEl.value) return
  void computePosition(tipAnchor.value, tipEl.value, {
    placement: 'top',
    strategy: 'fixed',
    middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 })],
  }).then(({ x, y }) => {
    if (!tipEl.value) return
    tipEl.value.style.left = `${Math.round(x)}px`
    tipEl.value.style.top = `${Math.round(y)}px`
  })
}

function cancelTipTimers() {
  if (tipHideTimer) { clearTimeout(tipHideTimer); tipHideTimer = null }
  if (tipShowTimer) { clearTimeout(tipShowTimer); tipShowTimer = null }
}

function openTooltip(key: string, ev: MouseEvent) {
  if (props.compact) return
  cancelTipTimers()
  const el = ev.currentTarget as HTMLElement | null
  tipShowTimer = setTimeout(() => {
    tipKey.value = key
    tipAnchor.value = el
    void nextTick(() => {
      stopTipFloat?.()
      if (tipAnchor.value && tipEl.value) {
        stopTipFloat = autoUpdate(tipAnchor.value, tipEl.value, updateTipPos)
      }
    })
  }, 180)
}

function scheduleHideTooltip() {
  cancelTipTimers()
  tipHideTimer = setTimeout(hideTooltip, 160)
}

function keepTooltip() {
  cancelTipTimers()
}

function hideTooltip() {
  cancelTipTimers()
  stopTipFloat?.()
  stopTipFloat = null
  tipKey.value = null
  tipAnchor.value = null
}

onBeforeUnmount(hideTooltip)

const showBar = computed(() => allowed.value && (allPills.value.length > 0 || (!props.compact && canReact.value && props.showAddWhenEmpty)))
</script>

<template>
  <div v-if="showBar" class="rbar no-print" :class="{ compact }" @click.stop>
    <button
      v-for="p in shownPills"
      :key="p.key"
      type="button"
      class="rpill"
      :class="{ mine: !!uid && p.uids.includes(uid), static: !canReact }"
      :title="compact ? `${emojis.resolve(p.key).title} (${p.count})` : undefined"
      @mouseenter="openTooltip(p.key, $event)"
      @mouseleave="scheduleHideTooltip"
      @click.prevent="onToggle(p.key)"
    >
      <EmojiGlyph :emoji-key="p.key" :size="compact ? 14 : 17" />
      <span class="rpill-cnt">{{ p.count }}</span>
    </button>

    <span v-if="overflowCount" class="rpill-more" :title="`Ещё ${overflowCount} реакц.`">+{{ overflowCount }}</span>

    <button
      v-if="!compact && canReact && allPills.length < MAX_REACTIONS_PER_TARGET"
      ref="addBtnEl"
      type="button"
      class="rpill rpill-add"
      :class="{ on: pickerOpen }"
      title="Добавить реакцию"
      aria-label="Добавить реакцию"
      @mouseenter="preloadTwemojiSprite()"
      @click.prevent="pickerOpen = !pickerOpen"
    >
      <Icon name="smile" :size="15" />
      <span class="rpill-plus">+</span>
    </button>

    <EmojiPicker
      v-if="pickerOpen"
      :anchor="addBtnEl"
      :active-keys="myActiveKeys"
      @select="onToggle"
      @close="pickerOpen = false"
    />

    <Teleport to="body">
      <div
        v-if="tipKey && tipPill && tipInfo"
        ref="tipEl"
        class="rtip"
        role="tooltip"
        @mouseenter="keepTooltip"
        @mouseleave="scheduleHideTooltip"
        @click.stop
      >
        <div class="rtip-head">
          <EmojiGlyph :emoji-key="tipInfo.key" :size="30" />
          <div class="rtip-title">
            <div class="rtip-code">:{{ tipInfo.shortcode }}:</div>
            <div class="rtip-sub">
              {{ tipInfo.kind === 'world' ? 'Эмодзи мира' : tipInfo.kind === 'service' ? 'Эмодзи Delve' : tipInfo.title }}
            </div>
          </div>
        </div>

        <div class="rtip-users">
          <template v-if="canModerate">
            <div v-for="u in tipPill.uids.slice(0, 12)" :key="u" class="rtip-user-row">
              <span class="ellipsis">{{ memberLabel(u) }}</span>
              <button
                type="button"
                class="rtip-x"
                :title="`Убрать реакцию участника ${world.memberName(u)}`"
                @click="onRemoveUser(tipPill.key, u)"
              >
                <Icon name="x" :size="11" />
              </button>
            </div>
            <div v-if="tipPill.uids.length > 12" class="faint small">и ещё {{ tipPill.uids.length - 12 }}…</div>
          </template>
          <div v-else class="rtip-names">
            {{ tipPill.uids.slice(0, 8).map(memberLabel).join(', ') }}<template v-if="tipPill.uids.length > 8"> и ещё {{ tipPill.uids.length - 8 }}</template>
          </div>
        </div>

        <button
          v-if="canModerate"
          type="button"
          class="rtip-clear"
          @click="onClearEmoji(tipPill.key)"
        >
          <Icon name="trash2" :size="12" /> Снять эту реакцию у всех
        </button>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.rbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}
.rbar.compact {
  gap: 4px;
  margin-top: 6px;
}

.rpill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 8px 0 6px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: color-mix(in srgb, var(--surface-2) 85%, transparent);
  color: var(--text-muted);
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  user-select: none;
  transition: background .12s, border-color .12s, color .12s, transform .1s;
}
.rbar.compact .rpill {
  height: 22px;
  padding: 0 6px 0 5px;
  gap: 3px;
  border-radius: 6px;
  font-size: 11.5px;
}
.rpill:hover:not(.static) {
  background: var(--surface-3);
  border-color: var(--border-strong);
  color: var(--text);
}
.rpill:active:not(.static) {
  transform: scale(0.95);
}
.rpill.mine {
  background: var(--accent-soft);
  border-color: color-mix(in srgb, var(--accent) 55%, transparent);
  color: var(--text);
}
.rpill.mine:hover:not(.static) {
  border-color: var(--accent);
}
.rpill.static {
  cursor: default;
}
.rpill-cnt {
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.rpill-add {
  padding: 0 7px;
  gap: 2px;
  color: var(--text-faint);
  background: transparent;
  border-style: dashed;
}
.rpill-add:hover, .rpill-add.on {
  color: var(--accent);
  border-style: solid;
  border-color: color-mix(in srgb, var(--accent) 55%, transparent);
  background: var(--accent-soft);
}
.rpill-plus {
  font-size: 13px;
  font-weight: 700;
  line-height: 1;
  margin-top: -1px;
}
.rpill-more {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-faint);
  padding: 0 4px;
}

.rtip {
  position: fixed;
  z-index: 1250;
  width: min(260px, calc(100vw - 20px));
  padding: 10px 12px;
  background: var(--surface);
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.35);
  color: var(--text);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.rtip-head {
  display: flex;
  align-items: center;
  gap: 9px;
}
.rtip-title { min-width: 0; }
.rtip-code { font-family: var(--font-mono); font-size: 12.5px; font-weight: 700; word-break: break-all; }
.rtip-sub { font-size: 11.5px; color: var(--text-muted); }
.rtip-users {
  border-top: 1px solid var(--border);
  padding-top: 7px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 12.5px;
  color: var(--text-muted);
}
.rtip-names { line-height: 1.4; }
.rtip-user-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.rtip-x {
  width: 18px;
  height: 18px;
  border: 0;
  border-radius: 5px;
  background: none;
  color: var(--text-faint);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.rtip-x:hover { background: color-mix(in srgb, var(--danger) 16%, transparent); color: var(--danger); }
.rtip-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  width: 100%;
  padding: 5px 8px;
  border: 1px solid color-mix(in srgb, var(--danger) 35%, transparent);
  border-radius: 7px;
  background: color-mix(in srgb, var(--danger) 10%, transparent);
  color: var(--danger);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.rtip-clear:hover {
  background: color-mix(in srgb, var(--danger) 18%, transparent);
}
</style>
