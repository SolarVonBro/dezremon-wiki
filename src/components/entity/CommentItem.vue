<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useWorld } from '@/stores/world'
import { formatDate, relativeTime } from '@/data/util'
import { COMMENT_MAX } from '@/data/comments'
import Icon from '@/components/common/Icon.vue'
import ReactionBar from '@/components/reactions/ReactionBar.vue'
import HoverReactBar from '@/components/reactions/HoverReactBar.vue'
import type { Comment } from '@/model/types'

// One comment: author (→ their page), time, text with links, Discord hover quick-react bar + reaction pills.
const props = defineProps<{ c: Comment; canWrite: boolean; articleAuthor: string; entityType?: string | null; highlight: boolean }>()
const emit = defineEmits<{ reply: [c: Comment]; save: [c: Comment, text: string]; remove: [c: Comment]; like: [c: Comment]; link: [c: Comment] }>()
const world = useWorld()

const mine = computed(() => props.c.createdBy === world.uid && !world.preview)
// the author as the world knows him now (the comment keeps the name and picture of when it was written)
const author = computed(() => world.members.find((m) => m.uid === props.c.createdBy) ?? null)
const authorName = computed(() => author.value?.displayName || props.c.authorName)
const authorPhoto = computed(() => (author.value ? author.value.photoURL : props.c.authorPhoto))
const canDelete = computed(() => (mine.value || world.isMaster) && !props.c.removed)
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
</script>

<template>
  <div class="cm has-hover-react" :class="{ reply: !!c.parentId, hl: highlight }" :id="'comment-' + c.id">
    <HoverReactBar
      v-if="!c.removed && !editing"
      target-kind="comment"
      :target-id="c.id"
      :entity-type="entityType"
      :reactions="c.reactions"
      :legacy-likes="c.likes"
      placement="row"
    />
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
          v-if="!editing"
          style="margin-top: 6px"
          target-kind="comment"
          :target-id="c.id"
          :entity-type="entityType"
          :reactions="c.reactions"
          :legacy-likes="c.likes"
          :show-add-when-empty="false"
        />
        <div v-if="!editing" class="cm-actions">
          <button v-if="canWrite" class="cm-act" @click="emit('reply', c)"><Icon name="reply" :size="14" /> Ответить</button>
          <button v-if="mine" class="cm-act" @click="startEdit"><Icon name="pencil" :size="13" /> Изменить</button>
          <button v-if="canDelete" class="cm-act danger" @click="emit('remove', c)"><Icon name="trash2" :size="13" /> Удалить</button>
          <button class="cm-act" title="Скопировать ссылку на комментарий" @click="emit('link', c)"><Icon name="link" :size="13" /></button>
        </div>
      </template>
    </div>
  </div>
</template>
