<!-- 文本页和长文浮层共用原有富文本工具栏。只在实际输入时写入双字段。 -->
<script setup>
import { computed, nextTick, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue'
import { NPopover } from 'naive-ui'
import DOMPurify from 'dompurify'
import { useWorkStore } from '../../../../stores/work'
import { useUiStore } from '../../../../stores/ui'
import { autosave } from '../../../../services/autosave'
import DLinkTextMenu from '../../../DLinkTextMenu.vue'
import OIcon from '../../../OIcon.vue'
import { KIND_META } from './canvas-model'
import { useOutlineEditor } from './useOutlineEditor'
import ReadingGallery from '../reading/ReadingGallery.vue'
import ReadingThumb from '../reading/ReadingThumb.vue'
import { changeReaderImage, prepareReaderImages, readerImageAccept, readerImageCount, readerImageFiles,
  readerImageIndex, saveOutlineImageChange } from '../../../../services/reader-images.js'
import { historyCaret, imagePoint, insertAtImagePoint } from './outline-image-range.js'

const props = defineProps({ node: { type: Object, required: true }, origin: String })
const emit = defineEmits(['go', 'navigate'])
const work = useWorkStore()
const ui = useUiStore()
const editor = useOutlineEditor()
const editorEl = ref(null)
const dlMenu = ref(null)
const busy = ref(false)
const error = ref('')
const moreFormat = ref(false)
const showKids = ref(false)
const blocked = computed(() => editor.reason(props.node))
const parent = computed(() => editor.find(props.node.parentId))
const curKids = computed(() => editor.children(props.node))
const imageInput = ref(null)
const gallery = ref(null)
const imageBusy = ref(false)
const useNodeHistory = ref(false)
const imageCount = computed(() => props.origin ? 0 : readerImageCount(props.node))
const imageReadOnly = computed(() => !!blocked.value || !work.olnodeCanWrite(props.node))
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
  // 键盘退格、剪切也会移除图片。把它和相邻文字输入分开记入历史。
  const removedImage = imageCount.value && el.querySelectorAll('img').length < imageCount.value
  if (removedImage) {
    if (!work.olnodeCanWrite(props.node)) return load()
    work.olnodePushUndo(true)
    useNodeHistory.value = true
  }
  if (!editor.write(props.node, { text, html })) return load()
  if (removedImage) work.olUndoAt = 0
  baseline = html
  loaded = { node: props.node, text, html }
  error.value = ''
}
function onPaste(e) {
  if (!props.origin) {
    const sources = readerImageFiles(e.clipboardData)
    if (sources.length) return insertImages(sources, imageTarget())
  }
  const text = e.clipboardData?.getData('text/plain')
  if (text) fmt('insertText', text)
}

let imageRevision = 0, pickerTarget = null
function invalidateImages() {
  imageRevision++
  pickerTarget = null
}
watch([() => work.work, () => work.tab, () => work.outlineView, () => work.selOlnodeId,
  () => props.node, () => props.node.html, () => props.node.text, blocked], invalidateImages, { flush: 'sync' })
onDeactivated(invalidateImages)

function writable() {
  // 写入前实时复核拆窗锁，不依赖工具栏上次渲染时的状态。
  return !props.origin && current() && !busy.value && !editor.reason(props.node) && !autosave.composing &&
    work.tab === 'outline' && work.outlineView === 'text' && work.selOlnodeId === props.node.id &&
    work.olnodeCanWrite(props.node) && editorEl.value?.isConnected
}
function imageTarget(event) {
  if (!writable() || imageBusy.value) return null
  const el = editorEl.value
  const selection = el.ownerDocument.getSelection()
  const range = event ? el.ownerDocument.caretRangeFromPoint(event.clientX, event.clientY)
    : selection?.rangeCount ? selection.getRangeAt(0) : null
  return { revision: imageRevision, point: imagePoint(el, range) }
}
function chooseImages() {
  pickerTarget = imageTarget()
  if (pickerTarget) imageInput.value?.click()
}
function onImageFiles(e) {
  const files = Array.from(e.target.files || [])
  e.target.value = ''
  const target = pickerTarget
  pickerTarget = null
  return insertImages(files, target)
}
function onDrop(e) {
  if (!props.origin) return insertImages(readerImageFiles(e.dataTransfer), imageTarget(e))
}
function onDragOver(e) {
  if (props.origin || !e.dataTransfer?.types.includes('Files')) return
  e.preventDefault()
  e.dataTransfer.dropEffect = writable() && !imageBusy.value ? 'copy' : 'none'
}

// 文件解码、严格保存均可能跨越一次切页、移锁或撤销。仅允许原节点原版本接收结果。
async function commitImage(revision, prepare) {
  if (imageBusy.value || revision == null || revision !== imageRevision || !writable()) return
  const node = props.node
  const valid = () => revision === imageRevision && node === props.node && writable() &&
    editorEl.value.innerHTML === baseline
  const stale = '大纲内容、编辑位置或权限已变化，请重新操作'
  imageBusy.value = true
  try {
    await editor.leave(node, autosave)
    if (!valid()) throw Error(stale)
    const { html, index } = await prepare(valid)
    if (!valid() || html == null) throw Error(stale)
    if (html === node.html) return
    if (!saveOutlineImageChange(work, ui, node, html)) throw Error(stale)
    useNodeHistory.value = true
    error.value = ''
    // 由原来的 load 逻辑统一装载并重建基线，不触发额外的 input 或自动保存。
    await nextTick()
    if (current() && props.node === node && node.html === html && writable()) {
      editorEl.value.focus({ preventScroll: true })
      if (index != null) focusImage(index)
    }
  } catch (e) {
    if (!disposed) window.$msg?.warning(e.message || '图片操作失败，请重试')
  } finally {
    imageBusy.value = false
  }
}
function insertImages(sources, target) {
  if (!sources.length) return
  if (!target) {
    if (!disposed && !autosave.composing) window.$msg?.warning('当前插入位置暂不可用，请重新选择图片')
    return
  }
  return commitImage(target.revision, async valid => {
    const images = await prepareReaderImages(sources, work, valid)
    if (!valid()) throw Error('已离开原插入位置，请重新选择图片')
    return insertAtImagePoint(editorEl.value, target.point, images)
  })
}
function changeImage(item, patch) {
  if (item.node !== props.node || item.html !== props.node.html) return
  return commitImage(imageRevision, () => ({ html: changeReaderImage(item, patch) }))
}
function previewImage(e) {
  if (!gallery.value || !current() || e.target.tagName !== 'IMG') return
  const index = readerImageIndex(e.target, editorEl.value)
  if (index >= 0) gallery.value.open(props.node.id, index)
}
function focusImage(index) {
  const el = editorEl.value
  const image = el.querySelectorAll('img')[index]
  if (!image) return
  el.focus({ preventScroll: true })
  const range = el.ownerDocument.createRange()
  range.setStartAfter(image)
  range.collapse(true)
  const selection = el.ownerDocument.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
  image.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
function locateImage(item) {
  if (current() && item.node === props.node && item.html === props.node.html) focusImage(item.index)
}

// 程序插入的图片不在 contenteditable 原生历史中。此后使用节点历史，防止 Ctrl+Z 跨过插图撤销前一次打字。
function historyStep(redo) {
  if (!writable() || imageBusy.value) return
  const restore = historyCaret(editorEl.value)
  const changed = redo ? work.olnodeRedo() : work.olnodeUndo()
  if (changed) {
    useNodeHistory.value = true
    if (restore) nextTick(restore)
  }
}
function onHistoryKey(e) {
  if (!useNodeHistory.value || e.isComposing || e.keyCode === 229 || e.altKey || !(e.ctrlKey || e.metaKey)) return
  const key = e.key.toLowerCase()
  if (key !== 'z' && key !== 'y') return
  e.preventDefault()
  e.stopPropagation()
  historyStep(key === 'y' || e.shiftKey)
}
function onHistoryInput(e) {
  if (!useNodeHistory.value || e.isComposing || !['historyUndo', 'historyRedo'].includes(e.inputType)) return
  e.preventDefault()
  historyStep(e.inputType === 'historyRedo')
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
  if (!props.origin) {
    const target = editor.find(id)
    if (target) emit('navigate', target)
    return
  }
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
    <span v-if="source && (origin || node.kind !== 'anchor')" class="source" :title="source">关联来源 · {{ source }}</span>
    <span class="ol-meta-state">{{ node.progress === 'completed' ? '已完成' : node.progress === 'drafted' ? '已写待作者确认' : '尚未完成' }}</span>
    <div class="ol-meta-actions">
      <button v-if="!origin && curKids.length" class="ol-kids-toggle" type="button"
        :aria-expanded="showKids" @mousedown.prevent @click="showKids = !showKids">
        直属子项 {{ curKids.length }} <OIcon name="caret-right" :size="12" />
      </button>
      <button v-if="!blocked" type="button" class="om-btn save" :disabled="busy" @click="save">{{ busy ? '保存中…' : error || ui.autosave.error ? '重试保存' : '保存' }}</button>
    </div>
  </div>
  <p v-if="blocked" role="status" class="long-note">{{ blocked }}</p>
  <p v-if="error || ui.autosave.error" role="alert" class="long-note">{{ error || ui.autosave.error }}</p>
  <div class="ol-editor-row">
    <div class="ol-editor-head">
      <input v-if="node.kind !== 'anchor'" class="rp-input ol-title-input" :readonly="!!blocked"
        :value="node.title" placeholder="条目标题" aria-label="条目标题"
        @input="editor.write(node, { title: $event.target.value })" />
      <span v-else class="serif ol-title-static">{{ source || node.title || '（已删）' }}</span>
    </div>

    <div v-if="!blocked" class="ol-toolbar">
      <template v-if="!origin">
        <input ref="imageInput" type="file" :accept="readerImageAccept" hidden multiple
          aria-label="选择大纲图片" @change="onImageFiles" @cancel="pickerTarget = null" />
        <button class="ol-tb ol-image-add" type="button" title="插入图片（也可粘贴或拖入）"
          aria-label="插入图片" :aria-busy="imageBusy" :disabled="imageReadOnly || imageBusy || busy"
          @mousedown.prevent @click="chooseImages"><OIcon name="image" :size="16" /></button>
        <template v-if="imageCount || useNodeHistory">
          <button class="ol-tb ol-image-undo" type="button" title="撤销大纲操作" aria-label="撤销大纲操作"
            :disabled="imageReadOnly || imageBusy || busy || !work.olUndo.length" @mousedown.prevent @click="historyStep(false)">↶</button>
          <button class="ol-tb ol-image-redo" type="button" title="重做大纲操作" aria-label="重做大纲操作"
            :disabled="imageReadOnly || imageBusy || busy || !work.olRedo.length" @mousedown.prevent @click="historyStep(true)">↷</button>
        </template>
      </template>
      <button class="ol-tb" title="加粗" @mousedown.prevent @click="fmt('bold')"><b>B</b></button>
      <button class="ol-tb" title="斜体" @mousedown.prevent @click="fmt('italic')"><i>I</i></button>
      <button class="ol-tb" title="下划线" @mousedown.prevent @click="fmt('underline')"><u>U</u></button>
      <template v-if="origin || moreFormat">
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
      </template>
      <button v-if="!origin" class="ol-tb ol-more-format" type="button" :aria-expanded="moreFormat"
        :title="moreFormat ? '收起格式工具' : '更多格式与双链提示'" @mousedown.prevent @click="moreFormat = !moreFormat">•••</button>
    </div>
  </div>
  <span v-if="!blocked && (origin || moreFormat)" class="ol-tb-hint">选中文字后右键可添加关系链接，输入 [[标题]] 可在导图中显示联动节点。</span>
  <div ref="editorEl" class="ol-editor paper-texture long-body" role="textbox" aria-label="大纲内容"
    aria-multiline="true" :aria-readonly="!!blocked" :contenteditable="!blocked" spellcheck="false" data-dl-token
    @input="onInput" @beforeinput="onHistoryInput" @keydown="onHistoryKey"
    @paste.prevent="onPaste" @dragover="onDragOver" @drop.prevent="onDrop" @contextmenu="onCtx" @click.prevent="previewImage" />
  <ReadingGallery v-if="imageCount" ref="gallery" kind="olnode" :nodes="[node]"
    :readonly="imageReadOnly" :disabled="imageBusy || busy" @add="chooseImages"
    @locate="locateImage" @change="changeImage" />
  <div v-if="origin && parent" class="ol-crumb">
    <button type="button" class="om-btn" :disabled="busy" @click="go(parent.id)">↑ 返回上级 · {{ kidLabel(parent) }}</button>
  </div>
  <div v-if="curKids.length && (origin || showKids)" class="ol-kids long-kids">
    <div v-if="origin" class="rp-title">直属子项（{{ curKids.length }}）</div>
    <div v-for="k in curKids" :key="k.id" class="ol-kid" role="button" tabindex="0" @click="go(k.id)" @keydown.enter="go(k.id)" @keydown.space.prevent="go(k.id)">
      <div class="ol-kid-head">
        <ReadingThumb v-if="!origin" :node="k" />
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
.ol-meta-actions { margin-left: auto; }
.ol-editor-row { display: contents; }
.ol-tb-hint { font-size: 11px; color: var(--text-dim); }
.ol-toolbar { flex-wrap: wrap; flex-shrink: 0; }
.long-body { min-height: 120px; flex: 1 1 auto; }
.long-kids { flex: 0 1 auto; max-height: 28%; }
</style>
