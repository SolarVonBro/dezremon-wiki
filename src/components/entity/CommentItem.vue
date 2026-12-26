<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useWorld } from '@/stores/world'
import { useEmojis } from '@/stores/emojis'
import { formatDate, relativeTime } from '@/data/util'
import { COMMENT_MAX } from '@/data/comments'
import { mergeCommentReactions, sortedReactionEntries } from '@/data/emojiPure'
import { toggleReaction } from '@/data/reactions'
import Icon from '@/components/common/Icon.vue'
import ReactionBar from '@/components/reactions/ReactionBar.vue'
import EmojiPicker from '@/components/reactions/EmojiPicker.vue'
import { toast } from '@/components/common/toast'
import type { Comment } from '@/model/types'

// One comment: author (→ their page), time, text with links, Discord-style reactions, and the actions the viewer may take.
const props = defineProps<{ c: Comment; canWrite: boolean; articleAuthor: string; highlight: boolean }>()
const emit = defineEmits<{ reply: [c: Comment]; save: [c: Comment, text: string]; remove: [c: Comment]; like: [c: Comment]; link: [c: Comment] }>()
const world = useWorld()
const emojis = useEmojis()

const mine = computed(() => props.c.createdBy === world.uid && !world.preview)
// the author as the world knows him now (the comment keeps the name and picture of when it was written)
const author = computed(() => world.members.find((m) => m.uid === props.c.createdBy) ?? null)
const authorName = computed(() => author.value?.displayName || props.c.authorName)
const authorPhoto = computed(() => (author.value ? author.value.photoURL : props.c.authorPhoto))
const canDelete = computed(() => (mine.value || world.isMaster) && !props.c.removed)
const hasReactions = computed(() => sortedReactionEntries(mergeCommentReactions(props.c.reactions, props.c.likes)).length > 0)
const role = computed(() => {
  const m = world.members.find((x) => x.uid === props.c.createdBy)
  if (m?.role === 'owner') return 'владелец'
  if (m?.role === 'master') return 'мастер'
  return props.c.createdBy === props.articleAuthor ? 'автор статьи' : ''
})
// plain text: line breaks kept, web addresses become links (no HTML from the comment is ever rendered)
const parts = computed(() => props.c.text.split(/(https?:\/\/[^\s<>"]+)/g).map((v, i) => ({ v, link: i % 2 === 1 })))

const editing = ref(false)
const draft = ref('')
const box = ref<HTMLTextAreaElement | null>(null)
const quickPickerOpen = ref(false)
const quickBtnEl = ref<HTMLElement | null>(null)

async function startEdit() {
  draft.value = props.c.text
  editing.value = true
  await nextTick()
  box.value?.focus()
}
function save() {
  if (!draft.value.trim()) return
  if (draft.value.trim() !== props.c.text) emit('save', props.c, draft.value)
  editing.value = false
}
async function quickReact(key: string) {
  if (!world.wid || !world.uid) return
  try {
    const action = await toggleReaction(world.wid, 'comment', props.c.id, key, world.uid)
    if (action === 'add') emojis.rememberRecent(key)
  } catch (e: any) {
    toast.error(e?.code === 'permission-denied' ? 'Нет прав на реакцию' : (e?.message ?? 'Не удалось поставить реакцию'))
  }
}
</script>

<template>
  <div class="cm" :class="{ reply: !!c.parentId, hl: highlight }" :id="'comment-' + c.id">
    <span class="avatar round cm-ava"><img v-if="authorPhoto && !c.removed" :src="authorPhoto" alt="" referrerpolicy="no-referrer" /><Icon v-else name="user" :size="14" /></span>
    <div class="cm-body">
      <template v-if="c.removed">
        <div class="cm-removed faint small"><Icon name="trash2" :size="13" /> Комментарий удалён</div>
      </template>
      <template v-else>
        <div class="cm-head">
          <RouterLink class="cm-author" :to="{ name: 'user', params: { uid: c.createdBy } }">{{ authorName }}</RouterLink>
          <span v-if="role" class="badge cm-role">{{ role }}</span>
          <span v-if="c.replyToName" class="faint small cm-to"><Icon name="corner-down-right" :size="12" /> {{ c.replyToName }}</span>
          <span class="faint small" :title="formatDate(c.createdAt)">{{ relativeTime(c.createdAt) }}</span>
          <span v-if="c.editedAt" class="faint small" :title="'Изменено ' + formatDate(c.editedAt)">· изменено</span>
        </div>
        <div v-if="editing" class="stack-sm cm-edit">
          <textarea ref="box" v-model="draft" class="input" rows="3" :maxlength="COMMENT_MAX" aria-label="Текст комментария"
            @keydown.ctrl.enter.prevent="save" @keydown.meta.enter.prevent="save" @keydown.esc.prevent="editing = false" />
          <div class="row gap-sm">
            <button class="btn btn-sm btn-primary" :disabled="!draft.trim()" @click="save">Сохранить</button>
            <button class="btn btn-sm btn-ghost" @click="editing = false">Отмена</button>
          </div>
        </div>
        <div v-else class="cm-text"><template v-for="(p, i) in parts" :key="i"><a v-if="p.link" :href="p.v" target="_blank" rel="noopener noreferrer nofollow">{{ p.v }}</a><template v-else>{{ p.v }}</template></template></div>
        <ReactionBar
          v-if="!editing && hasReactions"
          style="margin-top: 6px"
          target-kind="comment"
          :target-id="c.id"
          :reactions="c.reactions"
          :legacy-likes="c.likes"
          :show-add-when-empty="false"
        />
        <div v-if="!editing" class="cm-actions">
          <button
            v-if="canWrite && !hasReactions"
            ref="quickBtnEl"
            type="button"
            class="cm-act"
            title="Добавить реакцию"
            @click="quickPickerOpen = !quickPickerOpen"
          >
            <Icon name="smile" :size="14" /> Реакция
          </button>
          <EmojiPicker
            v-if="quickPickerOpen"
            :anchor="quickBtnEl"
            @select="quickReact"
            @close="quickPickerOpen = false"
          />
          <button v-if="canWrite" class="cm-act" @click="emit('reply', c)"><Icon name="reply" :size="14" /> Ответить</button>
          <button v-if="mine" class="cm-act" @click="startEdit"><Icon name="pencil" :size="13" /> Изменить</button>
          <button v-if="canDelete" class="cm-act danger" @click="emit('remove', c)"><Icon name="trash2" :size="13" /> Удалить</button>
          <button class="cm-act" title="Скопировать ссылку на комментарий" @click="emit('link', c)"><Icon name="link" :size="13" /></button>
        </div>
      </template>
    </div>
  </div>
</template>
