<!-- 宽幅居中玻璃专注编辑浮窗（新建 / 编辑合一）：
     左侧统一内容流承载「标题 → 正文 → 参考图片 → 网址链接」（不混排插入正文，保持纯文本 content 兼容）；
     右侧可收起属性栏承载卡色、标签、作品关联、转换与元信息。
     两种模式都先暂存完整表单。编辑态沿用 800ms 防抖保存，关闭由外层等待写入确认。 -->
<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import OIcon from '../../../OIcon.vue'
import SnipModal from './SnipModal.vue'
import {
  formatWebLinkHost,
  normalizeExternalUrl,
  normalizeTag,
  normalizeTags,
  moveImageToCover,
  pickSnipCardColor,
  SNIP_CARD_COLORS,
  splitNote
} from './snippet-model.js'

const saveCopy = inject('saveDraftCopy', null)
const copying = ref(false), copyMessage = ref('')
async function downloadCopy() {
  if (copying.value || !saveCopy) return
  copying.value = true
  try { copyMessage.value = await saveCopy() } finally { copying.value = false }
}

const props = defineProps({
  mode: { type: String, default: 'edit' }, // 'edit' | 'compose'
  note: { type: Object, default: null },
  draft: { type: Object, default: null },
  initialTag: { type: String, default: '' },
  initialQuick: { type: String, default: '' },
  busy: Boolean,
  saveError: Boolean,
  saveMessage: { type: String, default: '' },
  pending: Boolean,
  conflict: Boolean,
  workTitle: { type: String, default: '' },
  knownTags: { type: Array, default: () => [] },
  assetUrl: { type: Function, required: true },
  pickImages: { type: Function, required: true },
  uploadBlobs: { type: Function, required: true }
})

const emit = defineEmits([
  'close',
  'create',
  'save',
  'update-draft',
  'discard',
  'resolve-conflict',
  'retry',
  'open-url',
  'open-lightbox',
  'open-link',
  'unlink',
  'preview',
  'convert',
  'remove'
])

const isCompose = computed(() => props.mode === 'compose')
const kindLabel = { chapter: '正文', mubu: '设定', character: '人物' }
const kindIcon = { chapter: 'books', mubu: 'note', character: 'user' }
const colorEntries = Object.entries(SNIP_CARD_COLORS)

const asideOpen = ref(typeof window === 'undefined' ? true : window.innerWidth >= 860)
const titleInput = ref(null)
const bodyInput = ref(null)
const retryButton = ref(null)
watch(() => props.saveError, failed => {
  if (!failed && retryButton.value && retryButton.value === document.activeElement) {
    nextTick(() => titleInput.value?.focus())
  }
})

// 输入与草稿同步，正式片段只由命令事务更新。
const titleVal = ref('')
const bodyVal = ref('')
const composing = ref(false)
const uploading = ref(false)
const dragImageOver = ref(false)
const formError = ref('')

// 两种模式共用同一组表单字段
const composeImages = ref([])
const composeWebLinks = ref([])
const composeTags = ref([])
const composeColor = ref(pickSnipCardColor())

// 网址新增与行内编辑态
const newUrl = ref('')
const newUrlTitle = ref('')
const recoveredUrl = ref('')
const recoveredTitle = ref('')
const hasRecovered = computed(() => !!(recoveredUrl.value || recoveredTitle.value))
const urlError = ref('')
const editingLinkId = ref('')
const editLinkUrl = ref('')
const editLinkTitle = ref('')
const copiedLinkId = ref('')

// 标签输入
const tagText = ref('')

let autoSaveTimer = 0
let copyTimer = 0
let restoring = false

function syncFromProps() {
  restoring = true
  copyMessage.value = ''
  clearTimeout(autoSaveTimer)
  formError.value = ''
  urlError.value = ''
  const source = isCompose.value ? splitNote({ content: props.initialQuick || '' }) : props.note
  const src = { ...source, ...props.draft }
  titleVal.value = src.title ?? ''
  bodyVal.value = src.body ?? ''
  composeImages.value = src.images || []
  composeWebLinks.value = src.webLinks || []
  composeTags.value = src.tags || normalizeTags([props.initialTag])
  composeColor.value = src.cardColor || pickSnipCardColor()
  tagText.value = src.tagText || ''
  newUrl.value = src.newUrl || ''
  newUrlTitle.value = src.newUrlTitle || ''
  recoveredUrl.value = src.recoveredUrl || ''
  recoveredTitle.value = src.recoveredTitle || ''
  editingLinkId.value = src.editingLinkId || ''
  editLinkUrl.value = src.editLinkUrl || ''
  editLinkTitle.value = src.editLinkTitle || ''
  restoring = false
}

watch(
  [() => props.mode, () => props.note?.id],
  () => {
    composing.value = false
    syncFromProps()
    nextTick(() => {
      autoResizeBody()
      titleInput.value?.focus({ preventScroll: true })
    })
  },
  { immediate: true }
)

// 外部（如撤销/重做或右侧栏提交）改动已保存正文且本地未脏时同步刷新
watch([() => props.note, () => props.draft], () => {
  if (isCompose.value || composing.value || props.draft) return
  syncFromProps()
  nextTick(autoResizeBody)
})
watch(() => props.conflict, (conflict, wasConflict) => {
  if (wasConflict && !conflict && props.draft) syncFromProps()
})

const displayImages = composeImages, displayWebLinks = composeWebLinks
const displayTags = composeTags, displayColor = composeColor
const dirty = computed(() => !!props.draft || !!props.initialQuick)
const unfinished = computed(() => !!(newUrl.value || newUrlTitle.value || editingLinkId.value || tagText.value || hasRecovered.value))

watch([titleVal, bodyVal, composeImages, composeWebLinks, composeTags, composeColor,
  newUrl, newUrlTitle, editingLinkId, editLinkUrl, editLinkTitle, tagText, recoveredUrl, recoveredTitle], () => {
  if (restoring) return
  emit('update-draft', {
    title: titleVal.value, body: bodyVal.value, tags: composeTags.value, cardColor: composeColor.value,
    images: composeImages.value, webLinks: composeWebLinks.value,
    newUrl: newUrl.value, newUrlTitle: newUrlTitle.value, tagText: tagText.value,
    recoveredUrl: recoveredUrl.value, recoveredTitle: recoveredTitle.value,
    editingLinkId: editingLinkId.value, editLinkUrl: editingLinkId.value ? editLinkUrl.value : '',
    editLinkTitle: editingLinkId.value ? editLinkTitle.value : ''
  })
  scheduleAutoSave()
}, { flush: 'sync' })

const saveStatus = computed(() => {
  if (props.conflict) return { kind: 'conflict', text: '内容冲突' }
  if (props.saveError) return { kind: 'error', text: '保存失败' }
  if (props.busy || uploading.value || props.pending) return { kind: 'saving', text: '保存中…' }
  if (isCompose.value || unfinished.value) return { kind: 'saved', text: dirty.value ? '草稿已暂存' : '' }
  if (dirty.value && !titleVal.value.trim()) return { kind: 'warn', text: '请填写标题' }
  if (dirty.value) return { kind: 'pending', text: '草稿已暂存' }
  return { kind: 'saved', text: '已保存' }
})

function autoResizeBody() {
  const el = bodyInput.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = Math.max(200, el.scrollHeight) + 'px'
}

function scheduleAutoSave() {
  clearTimeout(autoSaveTimer)
  if (isCompose.value || composing.value || props.conflict || unfinished.value) return
  if (!titleVal.value.trim()) return
  autoSaveTimer = setTimeout(() => {
    if (props.busy || uploading.value) scheduleAutoSave()
    else flushEditSave(true)
  }, 800)
}

function onTextInput() {
  formError.value = ''
  autoResizeBody()
  scheduleAutoSave()
}

function onCompositionEnd() {
  composing.value = false
  onTextInput()
}

function flushEditSave(silent = false) {
  clearTimeout(autoSaveTimer)
  if (isCompose.value || composing.value || props.busy || props.conflict || !dirty.value) return false
  if (unfinished.value) {
    if (!silent) formError.value = '请先完成或清空正在填写的网址和标签。'
    return false
  }
  if (!titleVal.value.trim()) {
    if (!silent) formError.value = '请保留一个标题后再保存。'
    return false
  }
  emit('save', { title: titleVal.value, body: bodyVal.value, silent })
  return true
}

function submitCompose() {
  if (composing.value || props.busy || uploading.value) return
  if (unfinished.value) {
    formError.value = '请先完成或清空正在填写的网址和标签。'
    return
  }
  const cleanTitle = titleVal.value.trim()
  const cleanBody = bodyVal.value.trim()
  if (!cleanTitle && !cleanBody && !composeImages.value.length && !composeWebLinks.value.length) {
    formError.value = '先写下一点想法，或添加图片、网址再创建。'
    titleInput.value?.focus({ preventScroll: true })
    return
  }
  let finalTitle = cleanTitle
  let finalBody = bodyVal.value
  if (!finalTitle) {
    if (cleanBody) {
      const split = splitNote({ content: cleanBody })
      finalTitle = split.title || '新灵感'
      finalBody = split.body
    } else if (composeImages.value.length) {
      finalTitle = '图片灵感'
    } else {
      finalTitle = '网页收藏'
    }
  }
  formError.value = ''
  emit('create', {
    title: finalTitle,
    body: finalBody,
    tags: [...composeTags.value],
    cardColor: composeColor.value,
    images: [...composeImages.value],
    webLinks: [...composeWebLinks.value]
  })
}

function handleClose() {
  if (props.busy || composing.value || uploading.value) return
  clearTimeout(autoSaveTimer)
  emit('close')
}

function focusBody(event) {
  if (event.isComposing || composing.value || event.ctrlKey || event.metaKey) return
  event.preventDefault()
  bodyInput.value?.focus()
}

function onKeydown(event) {
  if (event.isComposing || composing.value) return
  const mod = event.ctrlKey || event.metaKey
  if (mod && event.key.toLowerCase() === 's') {
    event.preventDefault()
    if (props.saveError && !props.busy) emit('retry')
    else if (isCompose.value) submitCompose()
    else flushEditSave(false)
  } else if (mod && event.key === 'Enter' && isCompose.value) {
    event.preventDefault()
    submitCompose()
  }
}

/* ---------- 图片：选图 / 拖拽 / Ctrl+V 粘贴 / 设封面 / 移除 ---------- */
async function handlePickImages() {
  if (uploading.value || props.busy) return
  uploading.value = true
  try {
    const added = await props.pickImages()
    if (!added?.length) return
    composeImages.value = [...composeImages.value, ...added]
  } catch (error) {
    formError.value = error.message || '读取图片失败，请重试'
  } finally {
    uploading.value = false
  }
}

async function handleImageFiles(rawFiles) {
  const files = [...(rawFiles || [])].filter((f) => f && /^image\//i.test(f.type || ''))
  if (!files.length || uploading.value || props.busy) return false
  uploading.value = true
  try {
    const added = props.uploadBlobs(files)
    if (!added?.length) return false
    composeImages.value = [...composeImages.value, ...added]
  } catch (error) {
    formError.value = error.message || '读取图片失败，请重试'
    return true
  } finally {
    uploading.value = false
  }
}

async function onPaste(event) {
  const items = [...(event.clipboardData?.items || [])]
  const files = items
    .filter((item) => item.kind === 'file' && /^image\//i.test(item.type || ''))
    .map((item) => item.getAsFile())
    .filter(Boolean)
  if (!files.length) return
  event.preventDefault()
  await handleImageFiles(files)
}

function onImageDragOver(event) {
  if ([...(event.dataTransfer?.types || [])].includes('Files')) {
    event.preventDefault()
    dragImageOver.value = true
  }
}

function onImageDragLeave(event) {
  if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
  dragImageOver.value = false
}

async function onImageDrop(event) {
  dragImageOver.value = false
  const files = event.dataTransfer?.files
  if (!files?.length) return
  event.preventDefault()
  await handleImageFiles(files)
}

function removeImage(assetId) {
  composeImages.value = composeImages.value.filter((i) => i.assetId !== assetId)
}

function setCoverImage(assetId) {
  composeImages.value = moveImageToCover(composeImages.value, assetId)
}

function openLightbox(index) {
  emit('open-lightbox', { images: displayImages.value, index })
}

/* ---------- 网址链接：新增 / 行内编辑 / 复制 / 删除 / 默认浏览器打开 ---------- */
function addWebLink() {
  urlError.value = ''
  const href = normalizeExternalUrl(newUrl.value)
  if (!href) {
    urlError.value = '请输入有效的网页地址（支持 http / https，可省略协议）。'
    return
  }
  if (displayWebLinks.value.some((l) => l.url === href)) {
    urlError.value = '这条网址已经添加过了。'
    return
  }
  const item = {
    id: 'wl-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
    url: href,
    title: newUrlTitle.value.trim().slice(0, 80)
  }
  composeWebLinks.value = [...composeWebLinks.value, item]
  newUrl.value = ''
  newUrlTitle.value = ''
}

function fillRecovered() {
  if (newUrl.value || newUrlTitle.value) return
  newUrl.value = recoveredUrl.value
  newUrlTitle.value = recoveredTitle.value
  recoveredUrl.value = recoveredTitle.value = ''
  urlError.value = ''
}

function startEditLink(item) {
  if (hasRecovered.value) {
    urlError.value = '请先处理已保留的网址。'
    return
  }
  editingLinkId.value = item.id
  editLinkUrl.value = item.url
  editLinkTitle.value = item.title || ''
  urlError.value = ''
}

function cancelEditLink() {
  editingLinkId.value = ''
  urlError.value = ''
}

function saveEditLink(id) {
  urlError.value = ''
  const href = normalizeExternalUrl(editLinkUrl.value)
  if (!href) {
    urlError.value = '请输入有效的 http / https 网址。'
    return
  }
  if (displayWebLinks.value.some((l) => l.id !== id && l.url === href)) {
    urlError.value = '已存在相同的网址链接。'
    return
  }
  const updated = { id, url: href, title: editLinkTitle.value.trim().slice(0, 80) }
  composeWebLinks.value = composeWebLinks.value.map((l) => (l.id === id ? updated : l))
  editingLinkId.value = ''
}

function removeWebLink(id) {
  if (editingLinkId.value === id) editingLinkId.value = ''
  composeWebLinks.value = composeWebLinks.value.filter((l) => l.id !== id)
}

async function copyWebLink(item) {
  try {
    if (window.native?.clipboardWriteText) await window.native.clipboardWriteText(item.url)
    else await navigator.clipboard?.writeText(item.url)
    copiedLinkId.value = item.id
    clearTimeout(copyTimer)
    copyTimer = setTimeout(() => { copiedLinkId.value = '' }, 1600)
  } catch { /* ignore clipboard failure */ }
}

/* ---------- 右侧属性栏：卡色与标签 ---------- */
function selectColor(color) {
  composeColor.value = color
}

function submitTag() {
  const t = normalizeTag(tagText.value)
  if (!t) return
  if (!composeTags.value.includes(t)) composeTags.value = [...composeTags.value, t]
  tagText.value = ''
}

function removeTag(t) {
  composeTags.value = composeTags.value.filter((v) => v !== t)
}

onMounted(() => {
  nextTick(() => {
    autoResizeBody()
    titleInput.value?.focus({ preventScroll: true })
  })
})

onBeforeUnmount(() => {
  clearTimeout(autoSaveTimer)
  clearTimeout(copyTimer)
})
</script>

<template>
  <SnipModal :label="isCompose ? '新建灵感' : '编辑灵感'" class="snip-editor-scrim" @close="handleClose">
    <div
      class="snip-dialog snip-editor-modal"
      :class="{ 'is-aside-collapsed': !asideOpen }"
      data-dialog="editor"
      @keydown="onKeydown"
      @paste="onPaste"
    >
      <!-- 固定顶栏 -->
      <header class="snip-editor-head">
        <div class="snip-editor-head-left">
          <span class="snip-editor-color-dot" :data-card-color="displayColor"></span>
          <span class="snip-eyebrow">{{ isCompose ? '新建灵感' : '灵感编辑' }}</span>
          <span v-if="isCompose && initialTag" class="snip-editor-scope-pill"># {{ initialTag }}</span>
        </div>
        <div class="snip-editor-head-right">
          <template v-if="isCompose">
            <span v-if="!saveError" class="snip-editor-hint" role="status">{{ saveStatus.text || 'Ctrl ↵ 创建' }}</span>
            <button type="button" class="snip-primary snip-editor-create-btn" :disabled="busy || uploading" @click="submitCompose">
              创建灵感 <OIcon name="arrow-right" :size="14" />
            </button>
          </template>
          <span v-else-if="!saveError" class="snip-editor-status" role="status" :class="'is-' + saveStatus.kind">
            <OIcon v-if="saveStatus.kind === 'saved'" name="check" :size="12" />
            {{ saveStatus.text }}
          </span>
          <button
            type="button"
            class="snip-soft snip-editor-aside-toggle"
            :aria-expanded="asideOpen"
            :title="asideOpen ? '收起右侧属性栏' : '展开右侧属性栏'"
            @click="asideOpen = !asideOpen"
          >
            <OIcon name="split" :size="14" />
            <span>属性</span>
          </button>
          <button type="button" class="snip-round" :disabled="busy || uploading" aria-label="关闭编辑窗口" @click="handleClose">×</button>
        </div>
      </header>

      <div v-if="saveError" class="snip-save-error" role="alert">
        <span>{{ saveMessage || '保存未完成，内容仍保留在当前页面。' }}</span>
        <button ref="retryButton" type="button" :aria-disabled="busy" @click="!busy && emit('retry')">重试保存</button>
        <button v-if="saveCopy" type="button" :disabled="busy || copying" @click="downloadCopy">另存副本</button>
        <span v-if="copyMessage" role="status">{{ copyMessage }}</span>
      </div>

      <!-- 主体双栏：左侧统一内容流（标题/正文/图片/网址），右侧可收起属性栏 -->
      <div class="snip-editor-layout">
        <div
          class="snip-editor-main scroller"
          :class="{ 'is-drag-image': dragImageOver }"
          @dragover="onImageDragOver"
          @dragleave="onImageDragLeave"
          @drop="onImageDrop"
        >
          <div v-if="dirty" class="snip-media-head">
            <span class="snip-caption">{{ unfinished ? '未添加的网址和标签也会暂存' : isCompose ? '关闭后可继续编辑' : '标题完整时自动保存修改' }}</span>
            <button type="button" class="snip-soft" :disabled="busy || uploading" @click="emit('discard')">放弃草稿</button>
          </div>
          <div v-if="conflict && !isCompose" class="snip-conflict" role="alert">
            <p>原片段已在其他位置修改，当前草稿仍保留。请先核对已保存版本。</p>
            <details open>
              <summary>当前已保存版本</summary>
              <strong>{{ note?.title }}</strong>
              <pre>{{ note?.body }}</pre>
              <p>标签：{{ note?.tags.join(' / ') || '无' }} · 卡色：{{ SNIP_CARD_COLORS[note?.cardColor] }}</p>
              <p v-for="link in note?.webLinks" :key="link.id">{{ link.title }} {{ link.url }}</p>
              <div class="snip-inspector-thumbs">
                <img v-for="img in note?.images" :key="img.assetId" class="snip-inspector-thumb" :src="assetUrl(img.assetId)" :alt="img.name">
              </div>
            </details>
            <button type="button" class="snip-soft" @click="emit('resolve-conflict')">已核对，继续编辑</button>
          </div>
          <div v-if="formError" class="snip-form-error" role="alert">{{ formError }}</div>

          <!-- 1. 标题 -->
          <input
            ref="titleInput"
            v-model="titleVal"
            type="text"
            name="editor-title"
            class="snip-editor-title"
            aria-label="灵感标题"
            placeholder="写一个清晰的标题…"
            @input="onTextInput"
            @compositionstart="composing = true"
            @compositionend="onCompositionEnd"
            @keydown.enter="focusBody"
          >

          <!-- 2. 正文（纯文本，不混排媒体） -->
          <textarea
            ref="bodyInput"
            v-model="bodyVal"
            name="editor-body"
            class="snip-editor-body"
            aria-label="灵感正文"
            placeholder="记录想法、场景片段、人物对白或灵感笔记…"
            @input="onTextInput"
            @compositionstart="composing = true"
            @compositionend="onCompositionEnd"
          ></textarea>

          <!-- 3. 参考图片区（同一内容区，位于正文下方） -->
          <section class="snip-media-section" aria-label="参考图片">
            <div class="snip-media-head">
              <div class="snip-media-title">
                <OIcon name="image" :size="15" />
                <span>参考图片</span>
                <b v-if="displayImages.length" class="num">{{ displayImages.length }}</b>
              </div>
              <div class="snip-media-actions">
                <span class="snip-media-tip">支持拖入图片或 Ctrl+V 粘贴截图</span>
                <button type="button" class="snip-soft snip-media-upload-btn" :disabled="busy || uploading" @click="handlePickImages">
                  <OIcon name="upload" :size="13" />
                  <span>{{ uploading ? '上传中…' : '添加图片' }}</span>
                </button>
              </div>
            </div>

            <div v-if="displayImages.length" class="snip-img-grid">
              <div v-for="(img, idx) in displayImages" :key="img.assetId" class="snip-img-tile">
                <button
                  type="button"
                  class="snip-img-thumb-btn"
                  :aria-label="'查看大图 ' + img.name"
                  @click="openLightbox(idx)"
                >
                  <img v-if="assetUrl(img.assetId)" :src="assetUrl(img.assetId)" :alt="img.name">
                  <span v-else class="snip-img-loading">加载中…</span>
                </button>
                <span v-if="idx === 0" class="snip-img-cover-badge">封面</span>
                <div class="snip-img-tile-bar">
                  <button
                    v-if="idx > 0"
                    type="button"
                    class="snip-img-action"
                    title="设为卡片封面"
                    @click.stop="setCoverImage(img.assetId)"
                  ><OIcon name="star" :size="13" /></button>
                  <button
                    type="button"
                    class="snip-img-action is-danger"
                    title="移除图片"
                    :aria-label="'移除图片 ' + img.name"
                    @click.stop="removeImage(img.assetId)"
                  ><OIcon name="trash" :size="13" /></button>
                </div>
              </div>
            </div>

            <button
              v-else
              type="button"
              class="snip-img-dropzone"
              :disabled="busy || uploading"
              @click="handlePickImages"
            >
              <OIcon name="image" :size="18" />
              <span>点击选择图片，或直接拖拽 / Ctrl+V 粘贴到此处</span>
            </button>
          </section>

          <!-- 4. 网址链接区（同一内容区，位于图片下方） -->
          <section class="snip-media-section snip-web-section" aria-label="网址链接">
            <div class="snip-media-head">
              <div class="snip-media-title">
                <OIcon name="external" :size="15" />
                <span>网址链接</span>
                <b class="num">{{ displayWebLinks.length }}</b>
              </div>
              <span class="snip-media-tip">点击链接将通过系统默认浏览器打开</span>
            </div>

            <div v-if="hasRecovered" role="status" style="overflow-wrap:anywhere">
              另一窗口已删除正在编辑的链接。已保留输入，请先完成或清空下方网址。
              <p>{{ recoveredTitle }} {{ recoveredUrl }}</p>
              <button type="button" class="snip-soft" :disabled="busy || !!newUrl || !!newUrlTitle" @click="fillRecovered">填入保留的网址</button>
              <button type="button" class="snip-soft" :disabled="busy" @click="recoveredUrl = recoveredTitle = ''">放弃这条输入</button>
            </div>
            <form class="snip-web-add" @submit.prevent="addWebLink">
              <input
                v-model="newUrl"
                type="text"
                name="web-url"
                aria-label="网址链接地址"
                placeholder="输入或粘贴网址，如 https://example.com"
                @input="urlError = ''"
              >
              <input
                v-model="newUrlTitle"
                type="text"
                name="web-title"
                class="snip-web-title-input"
                aria-label="链接标题（选填）"
                placeholder="备注标题（选填）"
                maxlength="80"
              >
              <button type="submit" class="snip-soft snip-web-add-btn" :disabled="busy || !newUrl.trim()">
                <OIcon name="plus" :size="13" />添加
              </button>
            </form>
            <div v-if="urlError" class="snip-form-error" role="alert">{{ urlError }}</div>

            <div v-if="displayWebLinks.length" class="snip-web-list">
              <div v-for="item in displayWebLinks" :key="item.id" class="snip-web-item">
                <form v-if="editingLinkId === item.id" class="snip-web-edit-row" @submit.prevent="saveEditLink(item.id)">
                  <input v-model="editLinkUrl" type="text" aria-label="编辑网址" placeholder="https://..." required>
                  <input v-model="editLinkTitle" type="text" aria-label="编辑标题" placeholder="备注标题（选填）" maxlength="80">
                  <button type="submit" class="snip-primary snip-web-save-btn">保存</button>
                  <button type="button" class="snip-soft" @click="cancelEditLink">取消</button>
                </form>
                <template v-else>
                  <button
                    type="button"
                    class="snip-web-open"
                    :title="'在默认浏览器中打开 ' + item.url"
                    @click="emit('open-url', item.url)"
                  >
                    <span class="snip-web-icon"><OIcon name="external" :size="14" /></span>
                    <span class="snip-web-text">
                      <strong>{{ item.title || formatWebLinkHost(item.url) || item.url }}</strong>
                      <small>{{ item.title ? formatWebLinkHost(item.url) : item.url }}</small>
                    </span>
                  </button>
                  <div class="snip-web-item-actions">
                    <button type="button" title="编辑网址" aria-label="编辑网址" @click="startEditLink(item)">
                      <OIcon name="edit" :size="13" />
                    </button>
                    <button type="button" :title="copiedLinkId === item.id ? '已复制' : '复制网址'" aria-label="复制网址" @click="copyWebLink(item)">
                      <OIcon :name="copiedLinkId === item.id ? 'check' : 'link'" :size="13" />
                    </button>
                    <button type="button" class="is-danger" title="移除网址" aria-label="移除网址" @click="removeWebLink(item.id)">
                      <OIcon name="trash" :size="13" />
                    </button>
                  </div>
                </template>
              </div>
            </div>
            <p v-else class="snip-caption">暂未添加网页参考链接。</p>
          </section>
        </div>

        <!-- 右侧可收起属性栏 -->
        <aside v-if="asideOpen" class="snip-editor-aside scroller" aria-label="片段属性与关联">
          <div class="snip-section-title" style="margin-top: 0">卡片颜色</div>
          <div class="snip-color-options snip-editor-colors" role="group" aria-label="卡片颜色">
            <button
              v-for="[color, label] in colorEntries"
              :key="color"
              type="button"
              :data-card-color="color"
              :aria-label="'卡片颜色：' + label"
              :aria-pressed="displayColor === color"
              :title="label"
              @click="selectColor(color)"
            ></button>
          </div>

          <div class="snip-section-title">标签<span v-if="displayTags.length">{{ displayTags.length }}</span></div>
          <div v-if="displayTags.length" class="snip-tags">
            <span v-for="t in displayTags" :key="t" class="snip-edit-tag">
              # {{ t }}
              <button type="button" :aria-label="'移除标签' + t" @click="removeTag(t)">×</button>
            </span>
          </div>
          <form class="snip-tag-form" @submit.prevent="submitTag">
            <input v-model="tagText" name="editor-tag" aria-label="添加标签" placeholder="添加标签…" maxlength="31" list="snip-editor-known-tags">
            <datalist id="snip-editor-known-tags">
              <option v-for="t in knownTags" :key="t" :value="t"></option>
            </datalist>
            <button type="submit" aria-label="添加标签">＋</button>
          </form>

          <template v-if="!isCompose && note">
            <div v-if="note.links.length" class="snip-section-title">已有关联 <span>{{ note.links.length }}</span></div>
            <div v-for="l in note.links" :key="l.kind + ':' + l.id" class="snip-link-row">
              <button
                type="button"
                class="snip-ref"
                :data-target="l.kind + ':' + l.id"
                @click="emit('preview', l)"
              >
                <OIcon :name="kindIcon[l.kind] || 'note'" :size="15" />
                <span>{{ kindLabel[l.kind] || l.kind }}</span>
                <strong>{{ l.missing ? '目标已不可用' : l.name }}</strong>
                <i class="arrow">→</i>
              </button>
              <button type="button" class="snip-unlink" :aria-label="'移除关联' + (l.name || '')" @click="emit('unlink', l.kind + ':' + l.id)">×</button>
            </div>
            <button type="button" class="snip-soft snip-edit-button" style="margin-top: 8px" @click="emit('open-link')">＋ 添加关联</button>

            <div class="snip-convert">
              <button type="button" class="snip-soft" @click="emit('convert', 'chapter')"><OIcon name="books" :size="15" />转为章节</button>
              <button type="button" class="snip-soft" @click="emit('convert', 'mubu')"><OIcon name="note" :size="15" />转为设定</button>
            </div>
            <p class="snip-caption">{{ dirty ? '转换使用已保存的内容。' : '转换后保留原灵感。' }}</p>

            <div class="snip-meta-lines">
              创建于 <time class="num">{{ (note.date || '').replaceAll('-', '.') }} {{ note.time }}</time><br>
              所属作品　{{ workTitle }}
            </div>
            <button
              type="button"
              class="snip-soft snip-danger snip-delete-button"
              @click="emit('remove', note.id)"
            >移入回收站</button>
          </template>
          <p v-else class="snip-caption" style="margin-top: 16px">
            创建后可继续添加作品内章节/设定/人物关联，或一键转为正文与设定节点。
          </p>
        </aside>
      </div>
    </div>
  </SnipModal>
</template>
