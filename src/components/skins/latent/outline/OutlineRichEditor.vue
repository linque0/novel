<!-- 文本页和长文浮层共用原有富文本工具栏。只在实际输入时写入双字段。 -->
<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { NPopover } from 'naive-ui'
import DOMPurify from 'dompurify'
import { useWorkStore } from '../../../../stores/work'
import { useUiStore } from '../../../../stores/ui'
import { autosave } from '../../../../services/autosave'
import DLinkTextMenu from '../../../DLinkTextMenu.vue'
import OIcon from '../../../OIcon.vue'
import { KIND_META } from './canvas-model'
import { useOutlineEditor } from './useOutlineEditor'

const props = defineProps({ node: { type: Object, required: true }, origin: String })
const emit = defineEmits(['go'])
const work = useWorkStore()
const ui = useUiStore()
const editor = useOutlineEditor()
const editorEl = ref(null)
const dlMenu = ref(null)
const busy = ref(false)
const error = ref('')
const blocked = computed(() => editor.reason(props.node))
const parent = computed(() => editor.find(props.node.parentId))
const curKids = computed(() => editor.children(props.node))
const COLORS = ['#3c3427', '#8c6f4e', '#c0392b', '#d35400', '#27ae60', '#2980b9', '#8e44ad', '#7f8c8d']
const HIGHLIGHTS = ['#fff3a3', '#ffd6a5', '#ffa8a8', '#b8f2c9', '#a8d8ff', '#e0c3fc']
const kidLabel = (k) => k.title || (k.text || '').split('\n').find((x) => x.trim())?.trim().slice(0, 30) || '（空）'
const kidText = (k) => String(k.text || '').replace(/\[\[([^\[\]\n]+?)\|?([^\[\]\n]*?)\]\]/g, (m, t, d) => d || t).slice(0, 240)
const source = computed(() => {
  const node = props.node
  const versions = Array.isArray(node.sourceChapterVersions) ? node.sourceChapterVersions : []
  const ids = new Set([node.refId, ...versions.map(v => v?.id)].filter(Boolean))
  return [...work.chapters, ...work.volumes].filter(c => !c.deletedAt && c.workId === node.workId && ids.has(c.id))
    .map(c => c.title).join('、')
})

// 保存浏览器规范化后的 DOM 基线。仅聚焦、改标题、切换节点都不回写原 HTML。
let baseline, loaded, disposed = false
function load() {
  const el = editorEl.value
  if (!el) return
  const n = props.node
  dlMenu.value?.close()
  if (n.html) el.innerHTML = DOMPurify.sanitize(n.html, {
    USE_PROFILES: { html: true }, FORBID_TAGS: ['style', 'iframe', 'object', 'form'],
    FORBID_ATTR: ['contenteditable', 'autofocus']
  })
  else el.textContent = n.text || ''
  baseline = el.innerHTML
  loaded = { node: n, text: n.text, html: n.html }
}
onMounted(load)
onBeforeUnmount(() => { disposed = true })
function current() {
  return !disposed && loaded?.node === props.node &&
    loaded.text === props.node.text && loaded.html === props.node.html
}
watch(() => [props.node, props.node.text, props.node.html], () => { if (!current()) load() })
watch(blocked, () => dlMenu.value?.close())

function onInput() {
  const el = editorEl.value
  if (!el || disposed) return
  if (!current() || blocked.value) return load()
  const html = el.innerHTML
  if (html === baseline) return
  const text = el.innerText
  if (!editor.write(props.node, { text, html })) return load()
  baseline = html
  loaded = { node: props.node, text, html }
  error.value = ''
}
function onPaste(e) {
  const text = e.clipboardData?.getData('text/plain')
  if (text) fmt('insertText', text)
}
function fmt(cmd, val = null) {
  if (blocked.value || !current()) return
  editorEl.value.focus()
  document.execCommand(cmd, false, val)
  onInput()
}
function onCtx(e) {
  if (blocked.value || !current()) return
  // ce 模式由原生 input 提交。传入纯文本 set 将再次覆盖已插入双链的富文本。
  dlMenu.value?.open(e, { mode: 'ce', get: () => editorEl.value?.textContent || '' })
}
async function save() {
  if (busy.value || disposed) return false
  busy.value = true
  error.value = ''
  const node = props.node
  try {
    await editor.leave(node, autosave)
    return !disposed && node === props.node
  } catch (e) {
    error.value = e.message || '保存失败，请重试'
    return false
  } finally {
    busy.value = false
  }
}
async function go(id) {
  if (await save()) emit('go', id)
}
function escape(e) {
  if (e.isComposing || e.keyCode === 229) return
  if (e.currentTarget.querySelector('.ctx-menu')) return dlMenu.value?.close()
  go()
}
defineExpose({ save, escape })
</script>

<template>
  <div class="ol-meta long-meta">
    <button v-if="origin" type="button" class="om-btn" :disabled="busy" @click="go()">← 返回{{ origin }}</button>
    <span class="ol-meta-tag">{{ node.outlineNature === 'written' ? '已写内容纲 · 来源变化后需要重新总结' : '未来大纲计划' }}</span>
    <span v-if="source" class="source" :title="source">关联来源 · {{ source }}</span>
    <span class="ol-meta-state">{{ node.progress === 'completed' ? '已完成' : node.progress === 'drafted' ? '已写待作者确认' : '尚未完成' }}</span>
    <button v-if="!blocked" type="button" class="om-btn save" :disabled="busy" @click="save">{{ busy ? '保存中…' : error || ui.autosave.error ? '重试保存' : '保存' }}</button>
  </div>
  <p v-if="blocked" role="status" class="long-note">{{ blocked }}</p>
  <p v-if="error || ui.autosave.error" role="alert" class="long-note">{{ error || ui.autosave.error }}</p>
  <div class="ol-editor-head">
    <input v-if="node.kind !== 'anchor'" class="rp-input ol-title-input" :readonly="!!blocked"
      :value="node.title" placeholder="条目标题" aria-label="条目标题"
      @input="editor.write(node, { title: $event.target.value })" />
    <span v-else class="serif ol-title-static">{{ source || node.title || '（已删）' }}</span>
  </div>

  <div v-if="!blocked" class="ol-toolbar">
    <button class="ol-tb" title="加粗" @mousedown.prevent @click="fmt('bold')"><b>B</b></button>
    <button class="ol-tb" title="斜体" @mousedown.prevent @click="fmt('italic')"><i>I</i></button>
    <button class="ol-tb" title="下划线" @mousedown.prevent @click="fmt('underline')"><u>U</u></button>
    <button class="ol-tb" title="删除线" @mousedown.prevent @click="fmt('strikeThrough')"><s>S</s></button>
    <NPopover trigger="click" :show-arrow="false">
      <template #trigger>
        <button class="ol-tb" title="字体颜色" @mousedown.prevent><span style="border-bottom: 3px solid var(--accent)">A</span></button>
      </template>
      <div class="ob-swatches">
        <button v-for="c in COLORS" :key="c" class="swatch" :style="{ background: c }" :title="c" @mousedown.prevent @click="fmt('foreColor', c)" />
      </div>
    </NPopover>
    <NPopover trigger="click" :show-arrow="false">
      <template #trigger>
        <button class="ol-tb" title="底色" @mousedown.prevent>底</button>
      </template>
      <div class="ob-swatches">
        <button v-for="c in HIGHLIGHTS" :key="c" class="swatch" :style="{ background: c }" :title="c" @mousedown.prevent @click="fmt('hiliteColor', c)" />
      </div>
    </NPopover>
    <button class="ol-tb" title="清除格式" @mousedown.prevent @click="fmt('removeFormat')">清除</button>
    <span class="tb-sep" />
    <span class="ol-tb-hint" style="font-size: 11px; color: var(--text-dim)">选中文字后右键可「添加关系链接」；[[标题]] 令牌会在导图中显示为联动节点</span>
  </div>
  <div ref="editorEl" class="ol-editor paper-texture long-body" role="textbox" aria-label="大纲内容"
    aria-multiline="true" :aria-readonly="!!blocked" :contenteditable="!blocked" spellcheck="false" data-dl-token
    @input="onInput" @paste.prevent="onPaste" @drop.prevent @contextmenu="onCtx" @click.prevent />
  <div v-if="parent" class="ol-crumb">
    <button type="button" class="om-btn" :disabled="busy" @click="go(parent.id)">↑ 返回上级 · {{ kidLabel(parent) }}</button>
  </div>
  <div v-if="curKids.length" class="ol-kids long-kids">
    <div class="rp-title">直属子项（{{ curKids.length }}）</div>
    <div v-for="k in curKids" :key="k.id" class="ol-kid" role="button" tabindex="0" @click="go(k.id)" @keydown.enter="go(k.id)">
      <div class="ol-kid-head">
        <span class="ol-type-icon"><OIcon :name="KIND_META[k.kind]?.icon || 'diamond'" :size="12" /></span>
        <span class="ol-kid-label">{{ kidLabel(k) }}</span>
        <span class="ol-kid-type">{{ KIND_META[k.kind]?.label || '模块' }}</span>
      </div>
      <pre v-if="kidText(k)" class="ol-kid-text">{{ kidText(k) }}</pre>
    </div>
  </div>
  <DLinkTextMenu ref="dlMenu" />
</template>

<style scoped>
.long-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
.long-meta, .long-note { font-size: 12px; color: var(--text-dim); }
.long-note { margin: 0 0 8px; }
.long-note[role="alert"] { color: var(--danger, #d66565); }
.source { max-width: 32ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.save { margin-left: auto; }
.ol-toolbar { flex-wrap: wrap; flex-shrink: 0; }
.long-body { min-height: 120px; flex: 1 1 auto; }
.long-kids { flex: 0 1 auto; max-height: 28%; }
</style>
