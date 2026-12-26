<script setup lang="ts">
// Discord-style floating hover toolbar with 3 recent/popular quick-react buttons + full EmojiPicker trigger.
// Mount inside any `position: relative` container (EntityHero, Post card, Comment item) with class `has-hover-react`.
import { computed, ref, watch } from 'vue'
import { useWorld } from '@/stores/world'
import { useEmojis } from '@/stores/emojis'
import { QUICK_REACTION_KEYS } from '@/data/emojiCatalog'
import { preloadTwemojiSprite } from '@/data/twemojiSprite'
import { buildQuickReactionKeys, mergeCommentReactions, type ReactionSurface } from '@/data/emojiPure'
import {
  applyOptimisticReactions, isReactionInFlight, reconcileOptimisticReactions, toggleReaction,
  type ReactionTargetKind,
} from '@/data/reactions'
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
  /** Explicit policy surface override (e.g. 'list' on EntityCard). */
  surface?: ReactionSurface
  reactions?: ReactionsMap | null
  legacyLikes?: string[] | null
  quickCount?: number
  /** 'edge' floats on top border (posts), 'inset' sits inside top-right corner (cards/hero), 'row' sits tight in comment rows. */
  placement?: 'edge' | 'inset' | 'row'
  disabled?: boolean
}>(), {
  entityType: null,
  quickCount: 3,
  placement: 'edge',
  disabled: false,
})

const world = useWorld()
const emojis = useEmojis()

const pickerOpen = ref(false)
const triggerEl = ref<HTMLElement | null>(null)

const uid = computed(() => world.uid)
const effectiveSurface = computed<ReactionSurface>(() => props.surface ?? props.targetKind)
const canReact = computed(() =>
  !props.disabled
  && world.reactionsAllowed(effectiveSurface.value, props.entityType)
  && world.isMember
  && !world.preview
  && !world.adminReadOnly
  && !!world.wid
  && !!uid.value,
)

const baseMap = computed(() =>
  props.targetKind === 'comment'
    ? mergeCommentReactions(props.reactions, props.legacyLikes)
    : (props.reactions ?? {}),
)

const mergedMap = computed(() => applyOptimisticReactions(props.targetKind, props.targetId, baseMap.value))
watch(baseMap, (next) => reconcileOptimisticReactions(props.targetKind, props.targetId, next))

const myActiveKeys = computed(() => {
  const me = uid.value
  const s = new Set<string>()
  if (!me) return s
  for (const [k, list] of Object.entries(mergedMap.value)) {
    if (list.includes(me)) s.add(k)
  }
  return s
})

/** Recent valid emojis first, topped up with popular Discord/TTRPG presets so 3 quick options are always ready. */
const quickKeys = computed(() =>
  buildQuickReactionKeys(
    emojis.recent,
    QUICK_REACTION_KEYS,
    props.quickCount,
    (k) => !emojis.resolve(k).missing && world.emojiKeyAllowed(k),
  ),
)

async function onReact(key: string) {
  if (!canReact.value || !world.wid || !uid.value || isReactionInFlight(props.targetKind, props.targetId, key)) return
  const adding = !myActiveKeys.value.has(key)
  if (adding && !world.emojiKeyAllowed(key)) {
    toast.error('Владелец мира отключил этот тип эмодзи')
    return
  }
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
</script>

<template>
  <div
    v-if="canReact"
    class="hreact no-print"
    :class="[`hreact-${placement}`, { pinned: pickerOpen }]"
    role="toolbar"
    aria-label="Быстрые реакции"
    @mouseenter="preloadTwemojiSprite()"
    @click.stop
  >
    <button
      v-for="k in quickKeys"
      :key="k"
      type="button"
      class="hreact-btn"
      :class="{ on: myActiveKeys.has(k) }"
      :title="`Реакция :${emojis.resolve(k).shortcode}:`"
      @click.stop.prevent="onReact(k)"
    >
      <EmojiGlyph :emoji-key="k" :size="18" />
    </button>
    <span class="hreact-sep" />
    <button
      ref="triggerEl"
      type="button"
      class="hreact-btn hreact-more"
      :class="{ on: pickerOpen }"
      title="Добавить реакцию"
      aria-label="Добавить реакцию"
      @click.stop.prevent="pickerOpen = !pickerOpen"
    >
      <Icon name="smile" :size="16" />
      <span class="hreact-plus">+</span>
    </button>

    <EmojiPicker
      v-if="pickerOpen"
      :anchor="triggerEl"
      :active-keys="myActiveKeys"
      @select="onReact"
      @close="pickerOpen = false"
    />
  </div>
</template>

<style scoped>
.hreact {
  position: absolute;
  top: -14px;
  right: 12px;
  z-index: 20;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px 4px;
  background: var(--surface);
  border: 1px solid var(--border-strong);
  border-radius: 9px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28);
  opacity: 0;
  transform: translateY(3px);
  pointer-events: none;
  transition: opacity .12s ease, transform .12s ease;
}
.hreact-inset { top: 10px; right: 12px; }
.hreact-row { top: 4px; right: 4px; padding: 2px 3px; }
.hreact.pinned {
  opacity: 1;
  transform: translateY(0);
  pointer-events: auto;
}
.hreact-btn {
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--text-muted);
  padding: 0;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background .1s, transform .1s, color .1s;
}
.hreact-btn:hover {
  background: var(--surface-2);
  color: var(--text);
  transform: scale(1.12);
}
.hreact-btn.on {
  background: var(--accent-soft);
  color: var(--accent);
}
.hreact-more {
  width: auto;
  padding: 0 6px;
  gap: 1px;
}
.hreact-plus {
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
  margin-top: -4px;
}
.hreact-sep {
  width: 1px;
  height: 16px;
  background: var(--border);
  margin: 0 2px;
}

/* Touch devices without hover: show compact picker trigger inline cleanly */
@media (hover: none), (pointer: coarse) {
  .hreact {
    opacity: 0.92;
    transform: none;
    pointer-events: auto;
    top: 6px;
    right: 6px;
    padding: 2px 3px;
  }
  .hreact-btn:not(.hreact-more), .hreact-sep {
    display: none;
  }
}
</style>

<style>
/* Parent hover reveal rule (unscoped so any host with .has-hover-react works cleanly) */
.has-hover-react { position: relative; }
.has-hover-react:hover > .hreact,
.has-hover-react:focus-within > .hreact {
  opacity: 1;
  transform: translateY(0);
  pointer-events: auto;
}
</style>
