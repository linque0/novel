<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { NSelect } from 'naive-ui'
import { useAiStore } from '../../stores/ai.js'
import { useWorkStore } from '../../stores/work.js'
import { referenceOptions } from '../../services/ai/shallow-reference.js'

const props = defineProps({ discussion: { type: Object, required: true }, selection: String })
const ai = useAiStore(), work = useWorkStore()
const preview = ref(false), picking = ref(false), picker = ref(null)
const item = computed(() => props.discussion.reference)
const options = computed(() => referenceOptions(work, props.selection))
const newSelection = computed(() => props.selection && (item.value?.id !== work.selChapterId || item.value?.selection !== props.selection))
watch(() => ai.pendingDiscussion, () => { picking.value = false; preview.value = false })
function choose() {
  picking.value = true
  nextTick(() => picker.value?.focus())
}
function replace(refs) {
  ai.prepare(ai.pendingDiscussion.text, refs)
}
</script>

<template>
  <section class="discussion-ref" aria-label="待发送引用">
    <div v-if="item || !picking" class="ref-row">
      <div v-if="item" class="ref-copy" aria-live="polite">
        <strong :title="item.name">{{ item.type }}{{ item.selection ? ' ' + item.selection.length + ' 字' : '' }} · {{ item.name }}</strong>
        <span :title="item.source">{{ item.source }}</span>
      </div>
      <button v-if="item && !discussion.error" type="button" :aria-expanded="preview" @click="preview = !preview">{{ preview ? '收起' : '预览' }}</button>
      <button v-if="!picking" type="button" @click="choose">{{ item || discussion.error ? '替换' : '添加引用' }}</button>
      <button v-if="!picking && (item || discussion.error)" type="button" @click="replace({})">移除</button>
    </div>
    <div v-if="picking" class="ref-row">
      <NSelect ref="picker" filterable size="small" placeholder="搜索本书中的引用" aria-label="选择引用"
        :options="options" :value="null" @update:value="(_, option) => replace(option.refs)" />
      <button type="button" @click="picking = false">取消</button>
    </div>
    <button v-if="newSelection && !picking" type="button" @click="replace({ chapterId: work.selChapterId, selection })">改用当前选段（{{ selection.length }} 字）</button>
    <p v-if="discussion.error" role="alert">{{ discussion.error }}</p>
    <div v-else-if="preview && item" class="ref-preview">
      <small>{{ item.name }} · 版本 {{ item.hash }}</small>
      <div v-if="item.limited">按章节范围讨论时仅附姓名与别名。</div>
      <div>{{ item.text || '仅引用名称' }}</div>
    </div>
  </section>
</template>

<style scoped>
.discussion-ref { min-width: 0; font-size: calc(12px * var(--ui-font-scale, 1)); color: var(--sd-ink-2, var(--agent-muted)); }
.ref-row { display: flex; gap: 4px; align-items: center; }
.ref-copy { flex: 1; min-width: 0; }
.ref-copy > * { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.ref-copy strong { color: var(--sd-ink-1, var(--agent-ink)); }
.discussion-ref button { flex: none; font: inherit; border: none; padding: 4px; border-radius: 5px; color: var(--sd-accent, var(--agent-accent)); background: transparent; cursor: pointer; }
.discussion-ref button:hover { background: var(--sd-surface-hover, var(--agent-selected)); }
.discussion-ref p { color: var(--sd-danger, #c75445); margin: 4px 0 0; }
.ref-preview { margin-top: 6px; padding: 6px 8px; max-height: min(18vh, 140px); overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; background: var(--sd-surface, var(--agent-selected)); border-radius: 6px; user-select: text; }
</style>
