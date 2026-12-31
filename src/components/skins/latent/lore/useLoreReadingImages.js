import { computed, nextTick, onBeforeUnmount, onDeactivated, ref, watch } from 'vue'
import { autosave } from '../../../../services/autosave'
import { loreContentHtml } from '../../../../services/lore-editor-dom.js'
import {
  canEditLoreImage, changeReaderImage, prepareReaderImages, readerImageFiles,
  saveLoreImageChange
} from '../../../../services/reader-images.js'

// 设定阅读页的段落是独立的节点。图片直接追加到原节点，不能新建子项，否则原段会变成分支。
export function useLoreReadingImages(work, ui, page, paragraphs, emit) {
  const reader = ref(null), gallery = ref(null), fileInput = ref(null)
  const busy = ref(false), selectedId = ref(null), dragId = ref(null)
  const pageNodes = computed(() => page.value ? [page.value, ...paragraphs.value] : [])
  const descendants = computed(() => page.value ? work.mubuDescendants(page.value.id) : [])
  const getAllNodes = () => page.value ? [page.value, ...descendants.value] : []
  const canEdit = target => !!target && canEditLoreImage(work, ui, target)
  const warn = message => window.$msg?.warning(message)
  const changed = '插图位置或编辑状态已变化，请重新操作'
  const imageHistory = new WeakMap()
  let picked, revision = 0

  function reset() {
    revision++
    picked = null
    dragId.value = selectedId.value = null
  }
  watch([() => work.work, () => work.tab, () => ui.loreView, page, () => ui.loreRestoreTick], reset, { flush: 'sync' })
  onDeactivated(reset)
  onBeforeUnmount(reset)

  // 打开文件对话框时即固定目标，不能等图片解码完成再读取当时的选中段落。
  function capture(target) {
    if (busy.value || !target || autosave.composing || !canEdit(target)) return null
    const owner = work.work, turn = revision, version = work.mubuRevision
    const { id, html, text, parentId } = target
    return {
      target,
      current: () => revision === turn && owner === work.work && work.tab === 'lore' && ui.loreView === 'detail' &&
        work.mubuRevision === version && target === work.mubuIndex.byId.get(id) && target.parentId === parentId &&
        target.html === html && target.text === text && canEdit(target) && !autosave.composing
    }
  }

  async function run(request, operation) {
    if (busy.value) return
    if (!request?.current()) return warn(changed)
    busy.value = true
    try {
      const saved = ui.autosave.saving || ui.autosave.pending || ui.autosave.error
        ? await autosave.flushStrict() : null
      const current = () => request.current() && (!saved || autosave.isCurrent(saved))
      if (!current()) return warn(changed)
      await operation(request.target, current)
    } catch (error) {
      warn(error.message || '处理图片失败，请重试')
    } finally {
      busy.value = false
    }
  }

  function commit(target, html, current) {
    if (html == null || !current()) return warn(changed)
    if (target.html === html) return
    if (!saveLoreImageChange(work, ui, target, html)) return warn(changed)
    const checkpoint = work.mubuHistory().past.at(-1)
    if (checkpoint) imageHistory.set(checkpoint, target.id)
    reader.value?.focus({ preventScroll: true })
  }

  function insert(sources, request) {
    if (!sources.length) return
    return run(request, async (target, current) => {
      const images = await prepareReaderImages(sources, work, current)
      if (!images) return
      commit(target, loreContentHtml(target) + images, current)
    })
  }
  function choose(target = page.value) {
    picked = capture(target)
    if (!picked) return warn(changed)
    selectedId.value = target.id
    fileInput.value.click()
  }
  function onFiles(event) {
    const sources = Array.from(event.target.files || [])
    event.target.value = ''
    const request = picked
    picked = null
    return insert(sources, request)
  }
  function selectPart(event, target) {
    if (event.defaultPrevented || event.target.closest('button,a,img,input,textarea,select,[contenteditable=true],[data-dl-target]')) return
    selectedId.value = target.id
    reader.value?.focus({ preventScroll: true })
  }
  function onPaste(event) {
    if (event.defaultPrevented || event.isComposing || autosave.composing ||
        event.target.closest('button,input,textarea,select,[contenteditable=true]')) return
    const sources = readerImageFiles(event.clipboardData)
    if (!sources.length) return
    event.preventDefault()
    event.stopPropagation()
    const target = pageNodes.value.find(n => n.id === selectedId.value)
    const sel = window.getSelection()
    const part = el => (el?.nodeType === 1 ? el : el?.parentElement)?.closest('[data-read-part]')
    if (!target || (sel && !sel.isCollapsed && (part(sel.anchorNode)?.dataset.readPart !== target.id ||
        part(sel.focusNode)?.dataset.readPart !== target.id))) {
      return warn('请先点击要配图的段落或条目标题，再粘贴图片')
    }
    return insert(sources, capture(target))
  }
  function onDrag(event, target) {
    if (!event.dataTransfer?.types.includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = canEdit(target) && !busy.value ? 'copy' : 'none'
    dragId.value = target.id
  }
  function onDrop(event, target) {
    dragId.value = null
    const sources = readerImageFiles(event.dataTransfer)
    if (!sources.length) return
    selectedId.value = target.id
    return insert(sources, capture(target))
  }
  function change(item, patch) {
    if (item.node?.html !== item.html) return warn(changed)
    return run(capture(item.node), (target, current) => commit(target, changeReaderImage(item, patch), current))
  }
  async function locate(item) {
    if (item.node !== work.mubuIndex.byId.get(item.id) || item.node.html !== item.html) return warn(changed)
    if (!pageNodes.value.includes(item.node)) emit('open', item.id)
    await nextTick()
    if (!reader.value || !pageNodes.value.includes(item.node)) return
    const root = reader.value.querySelector('[data-read-part="' + CSS.escape(item.id) + '"]')
    const target = root?.querySelectorAll('.lore-detail-body img')[item.index]
    const el = target?.getClientRects().length ? target : root
    el?.scrollIntoView({ block: 'center', inline: 'nearest' })
    selectedId.value = item.id
    reader.value.focus({ preventScroll: true })
  }

  // 阅读页只接管自己产生的插图历史，避免 Ctrl+Z 撤销先前在节点大纲的文字编辑。
  function historyTarget(redo) {
    const log = work.mubuHistory()
    const id = imageHistory.get((redo ? log.future : log.past).at(-1))
    return id && work.mubuIndex.byId.get(id)
  }
  function onKey(event) {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey ||
        !(event.ctrlKey || event.metaKey) || event.target.closest('input,textarea,select,[contenteditable=true]')) return
    const key = event.key.toLowerCase()
    if (!['z', 'y'].includes(key)) return
    const redo = key === 'y' || event.shiftKey
    const target = historyTarget(redo)
    if (!target) return
    event.preventDefault()
    event.stopPropagation()
    return run(capture(target), async () => {
      if (historyTarget(redo) !== target) return
      const log = work.mubuHistory()
      if (await work.mubuUndo(redo ? 'redo' : 'undo')) {
        const checkpoint = (redo ? log.past : log.future).at(-1)
        if (checkpoint) imageHistory.set(checkpoint, target.id)
      }
    })
  }

  return {
    reader, gallery, fileInput, pageNodes, descendants, getAllNodes,
    busy, selectedId, dragId, canEdit, choose, selectPart, onFiles, onPaste, onDrag, onDrop, change, locate, onKey
  }
}
