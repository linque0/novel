<!-- 正文编辑器主面板（EditorPane）：
     基于 TipTap 承载章节富文本编辑、双链标记（DlLinkMark）、批注锚点（AnnotationMark）、
     左栏目录与右栏批注/写作辅助抽屉、纸面装帧与字体排版，以及光标/滚动位置记忆恢复。 -->
<script setup>
const nsPlugin = __NS_PLUGIN__
import { useGlazeMuseum } from '../composables/useGlazeMuseum'
const { museumPopoverClass, museumLight } = useGlazeMuseum()
import TaskLauncher from './ai/TaskLauncher.vue'
import WritingPaperPicker from './WritingPaperPicker.vue'
import ChapterTitleField from './ChapterTitleField.vue'
import WritingLayoutHandle from './writing-layout/WritingLayoutHandle.vue'
import { useWritingPaperLayout } from './writing-layout/useWritingPaperLayout.js'
import './writing-layout/writing-layout.css'
import '../styles/editor-mode.css'
import { useEditorEscape, useEditorMode } from '../composables/useEditorMode.js'
import { canEditManuscript, finishReadingReturn, writingBookmarkFor } from '../services/editor-mode.js'
import { isLatentSkin } from '../skins/registry'
import '../styles/writing-paper.css'
import '../styles/studio-writing.css'
import { ref, shallowRef, computed, watch, nextTick, onBeforeUnmount, onMounted } from 'vue'
import { Editor, EditorContent } from '@tiptap/vue-3'
import StarterKit from '@tiptap/starter-kit'
import Underline from '@tiptap/extension-underline'
import Link from '@tiptap/extension-link'
import TextStyle from '@tiptap/extension-text-style'
import Color from '@tiptap/extension-color'
import TextAlign from '@tiptap/extension-text-align'
import Placeholder from '@tiptap/extension-placeholder'
import { marked } from 'marked'
import { NButton, NDrawer, NDrawerContent, NInputNumber, NPopover, NSelect, NTag } from 'naive-ui'
import { useWorkStore } from '../stores/work'
import { useUiStore } from '../stores/ui'
import { autosave } from '../services/autosave'
import { db } from '../db/database.js'
import { fmtNum } from '../services/wordcount'
import { textToEditorHtml } from '../services/chapter-history.js'
import { FontSize, MarkHighlight } from '../services/richtext'
import { isImageExt } from '../services/fileio'
import { DlLinkMark } from '../services/doublelinks'
import { AnnotationMark, setActiveEditor } from '../services/annotations'
import { isPopped, focusPopped, popOut } from '../services/panelwindows'
import EditorToolbar from './EditorToolbar.vue'
import EditorContextMenu from './EditorContextMenu.vue'
import InlineAiBar from './ai/InlineAiBar.vue'
import { useShallowDraftStore } from '../stores/shallow-draft.js'
import { ShallowHighlight, showShallowHighlight } from '../services/ai/shallow-highlight.js'
import { validateWritingAnchor } from '../services/ai/writing-anchor.js'
import ChapterTree from './ChapterTree.vue'
import CrimsonChapterRail from './CrimsonChapterRail.vue'
import RightPanel from './RightPanel.vue'
import OIcon from './OIcon.vue'
import { hashContent } from '../services/project/text.js'
import { restoreWritingSelection } from '../services/writing-position-core.js'
import { registerWritingCapture, queueWritingPosition, flushWritingPositions } from '../services/writing-position.js'
import { collectProseMatchRanges } from '../services/chapter-search.js'

const work = useWorkStore()
const ui = useUiStore()
const { mode, modeSave, switchMode } = useEditorMode(ui, work)
const exitButton = ref(null)
const headingCollapsed = ref(false)
function toggleHeading() {
  if (mode.value === 'edit' && !autosave.composing) headingCollapsed.value = !headingCollapsed.value
}
/* 隐现与插件共用章头排版。 */
const latentSkin = computed(() => isLatentSkin(ui.skin))
/* 写作头顶的拉丁章号：第 N 章 → CHAPTER ONE…；超过 20 章退回 CHAPTER {N}（只读展示，不可编辑） */
const LATIN_ORDINALS = ['ONE','TWO','THREE','FOUR','FIVE','SIX','SEVEN','EIGHT','NINE','TEN','ELEVEN','TWELVE','THIRTEEN','FOURTEEN','FIFTEEN','SIXTEEN','SEVENTEEN','EIGHTEEN','NINETEEN','TWENTY']
const headLatin = computed(() => {
  const n = work.activeChapter ? work.chapterOrdinal(work.activeChapter.id) : null
  return n ? `CHAPTER ${LATIN_ORDINALS[n - 1] || n}` : ''
})
/* 隐现章头字数（设计 .ed-goal > .goal-text）：有每章目标则「N / M 字」，否则只显示本章字数（口径同 goalProgress） */
const headWords = computed(() => {
  const p = work.goalProgress
  return p.goal > 0 ? `${fmtNum(p.current)} / ${fmtNum(p.goal)} 字` : `${fmtNum(p.current)} 字`
})
const editor = shallowRef(null)
const ctxMenu = ref(null)
const inlineAi = ref(null)
const shallow = useShallowDraftStore()
const inlineAiEnabled = computed(() => !nsPlugin && ui.experimentalAiEnabled && !ui.readMode && panelType !== 'chapter')
const readDrawer = ref(false) // 阅读模式：章节抽屉开合
const railCollapsed = ref(false) // 赤月戏 v3：左侧章节目录收起态
let writingSession = null
let readingBookmark = null
const panelType = new URLSearchParams(location.search).get('panel')?.split(':')[0]
const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve))

function detachWritingPosition() {
  if (!writingSession) return
  writingSession.capture()
  writingSession.dispose()
  writingSession = null
}

async function bindWritingPosition(ed, chapter, position) {
  const workId = work.work?.id, chapterId = chapter.id
  const startedReading = ui.readMode
  let disposed=false, restoring=!!position, applying=false, activated=false, lastSignature=''
  let host=null, unregister=()=>{}
  const canRemember = () => !disposed && (!panelType || panelType==='chapter') &&
    work.work?.id===workId && !startedReading && !ui.readMode && !isPopped(work,'chapter',chapterId) && ed.isEditable
  const snapshot = () => ({chapterId,selection:{from:ed.state.selection.from,to:ed.state.selection.to},
    scrollTop:host?.scrollTop || 0,skin:ui.skin,contentHash:hashContent(chapter.content || '')})
  const capture = () => {
    if (!host || !activated || restoring || !canRemember()) return
    const value=snapshot(), signature=JSON.stringify(value)
    if (signature===lastSignature) return
    lastSignature=signature
    queueWritingPosition(workId,value)
  }
  const cancelRestore = () => { if (!applying) restoring=false; if (canRemember()) activated=true }
  const onScroll = () => { if (!restoring) capture() }
  const session = {
    ed,capture,snapshot,
    edited() { if (canRemember()) activated=true;capture() },
    selectionChanged() {
      if (restoring && !applying) restoring=false // explicit search/bookmark selection wins
      if (ed.isFocused && !applying) { if (canRemember()) activated=true;capture() }
    },
    dispose() {
      disposed=true;unregister()
      host?.removeEventListener('scroll',onScroll)
      for(const event of ['pointerdown','keydown','wheel','touchstart']) host?.removeEventListener(event,cancelRestore,true)
    }
  }
  writingSession=session
  await nextTick()
  await nextFrame() // EditorContent moves the editor DOM in its own mounted nextTick.
  if (disposed || editor.value!==ed || !ed.view.dom.isConnected) return
  host=ed.view.dom.closest('.crimson-page')?.querySelector('.rich-inner') || ed.view.dom.closest('.rich-host')
  if (!host) return
  activated=canRemember() // A session mounted read-only stays passive until a real editable interaction.
  unregister=registerWritingCapture(capture)
  host.addEventListener('scroll',onScroll,{passive:true})
  for(const event of ['pointerdown','keydown','wheel','touchstart']) host.addEventListener(event,cancelRestore,{capture:true,passive:true})
  if (position) {
    await document.fonts.ready
    await nextFrame()
    if (disposed || !restoring || work.selChapterId!==chapterId || !canRemember()) { restoring=false;capture();return }
    applying=true
    ed.commands.setTextSelection(restoreWritingSelection(position,ed.state.doc.content.size))
    await nextFrame()
    if (disposed) return
    if (position.skin===ui.skin && position.contentHash===hashContent(chapter.content || '')) {
      host.scrollTop=Math.max(0,Number(position.scrollTop)||0)
    } else {
      const point=ed.view.coordsAtPos(ed.state.selection.from)
      host.scrollTop += point.top-host.getBoundingClientRect().top-host.clientHeight/3
    }
    // Let browser-delivered scroll events settle before enabling capture.
    await nextFrame()
    applying=false;restoring=false
    lastSignature=JSON.stringify(snapshot())
  } else capture() // Selecting a chapter in the editable workspace is navigation.
}

/* 章节已被拆出为面板窗口时，主窗口本章只读（9.2-W5 两级锁）；阅读模式同样只读预览（v1.0.26） */
const handoffTokens=new Set(),handoffPending=ref(false)
function prepareHandoff(e){if(e.detail?.pending)handoffTokens.add(e.detail.token);else handoffTokens.delete(e.detail?.token);handoffPending.value=handoffTokens.size>0}
const chapterPopped = computed(() => !!work.activeChapter && isPopped(work, 'chapter', work.activeChapter.id))
const compactHeading = computed(() => headingCollapsed.value && !!work.activeChapter &&
  mode.value === 'edit' && !chapterPopped.value && ui.workbenchMode !== 'agent')
const paperEnabled = computed(() => latentSkin.value && !ui.readMode && !ui.focusMode && !chapterPopped.value && !!work.activeChapter)
const {
  editorWrap, paperFrame, actual: paperSize, minimum: paperMin, limits: paperLimits,
  wrapStyle: paperWrapStyle, frameStyle: paperFrameStyle, begin: beginPaper,
  move: movePaper, end: endPaper, cancel: cancelPaper, nudge: nudgePaper, reset: resetPaper
} = useWritingPaperLayout(ui, paperEnabled)
let refreshGeneration=0,refreshingEditor=false,remoteRefreshNeeded=false
const mayWrite = () => canEditManuscript(ui, chapterPopped.value, handoffPending.value, refreshingEditor)

watch([chapterPopped, () => ui.readMode, handoffPending], async ([popped, , handing], [wasPopped]) => {
  if(wasPopped&&!popped)remoteRefreshNeeded=true
  if(popped||handing){refreshGeneration++;editor.value?.setEditable(false,false);return}
  if(remoteRefreshNeeded){
    const generation=++refreshGeneration,workId=work.work?.id,chapterId=work.selChapterId
    refreshingEditor=true;editor.value?.setEditable(false,false)
    try{
      const row=await db.chapters.get(chapterId)
      if(generation!==refreshGeneration||work.work?.id!==workId||work.selChapterId!==chapterId||chapterPopped.value||handoffPending.value)return
      if(!row||row.deletedAt)throw new Error('章节已删除，请重新选择章节')
      Object.assign(work.activeChapter,row)
      // A remote writer owns the new content and history. Recreate before allowing local input.
      mountEditor()
      refreshingEditor=false
      editor.value?.setEditable(mayWrite(), false)
    }catch(e){window.$msg?.error('同步最新正文失败，暂保持只读：'+e.message)}
    return
  }
  if(refreshingEditor)return
  editor.value?.setEditable(mayWrite(), false)
})

watch(mode, async next => {
  await nextTick()
  if (next !== 'read' && editor.value && !editor.value.view.dom.isConnected) await nextFrame()
  if (mode.value !== next || !editorWrap.value?.getClientRects().length) return
  if (next === 'read') exitButton.value?.focus({ preventScroll: true })
  else if (mayWrite() && editor.value?.isEditable) editor.value.view.focus()
})

/* 阅读模式：全书章序巨排号（依 treeData 平坦序补零） */
const chapterNo = computed(() => {
  const n = work.activeChapter ? work.chapterOrdinal(work.activeChapter.id) : null
  return n ? String(n).padStart(2, '0') : ''
})

/* 赤月戏：卷名、独立窗口、稿本列宽（设计稿的 project-line 与左竖题列） */
const crimsonVolume = computed(() => work.liveVolumes.find(v => v.id === work.activeChapter?.volumeId)?.title || '未分卷')
const crimsonStatusLabel = computed(() => STATUS_OPTS.find(o => o.value === work.activeChapter?.status)?.label || '草稿')
function toggleCrimsonBookmark() {
  const ch = work.activeChapter
  if (!ch) return
  const added = work.toggleChapterBookmark(ch.id)
  window.$msg?.success(added ? '已加入书签' : '已移除书签')
}
async function popChapter() {
  if (!work.activeChapter) return
  await popOut(work, 'chapter', work.activeChapter.id, `${work.work?.title || ''} · ${work.activeChapter.title}`)
}

let savedSelRange = null // 右键时刻的选区快照（浏览器/PM 可能在右键流程中塌缩选区）

function onMouseDownCapture(e) {
  const ed = editor.value
  if (!ed) return
  if (e.button === 2) {
    const { from, to, empty } = ed.state.selection
    savedSelRange = empty ? null : { from, to }
  } else {
    savedSelRange = null
  }
}

function onContextMenu(e) {
  const ed = editor.value
  if (!ed) return
  e.preventDefault()
  if (ui.readMode) return // 阅读模式只读：不弹格式化菜单（也不放行原生菜单）
  // 快照选区且右键落在其内 → 保持选区（菜单作用于选中文字）；否则光标移到右键处（Word 习惯）
  try {
    const pos = ed.view.posAtCoords({ left: e.clientX, top: e.clientY })
    if (pos && pos.pos != null) {
      const range = savedSelRange
      const keep = !!(range && pos.pos >= range.from && pos.pos <= range.to)
      if (!keep) {
        savedSelRange = null
        ed.commands.setTextSelection(pos.pos)
      }
    } else {
      savedSelRange = null
    }
  } catch {
    savedSelRange = null
  }
  ctxMenu.value?.open(e.clientX, e.clientY, savedSelRange)
}

const extensions = [
  StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
  Underline,
  TextStyle,
  FontSize,
  Color,
  MarkHighlight,
  DlLinkMark,
  AnnotationMark,
  ...(!nsPlugin ? [ShallowHighlight] : []),
  Link.configure({ openOnClick: false, autolink: true }),
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  Placeholder.configure({ placeholder: '落笔成章……' })
]

/** 旧内容（Markdown/纯文本）打开时转 HTML，保存后以 fmt='html' 固化 */
function toEditorHtml(ch) {
  if (!ch) return ''
  if (ch.fmt === 'html') return ch.content || ''
  const text = ch.content || ''
  if (ch.fmt === 'text') return textToEditorHtml(text)
  if (!text.trim()) return ''
  try {
    return marked.parse(text, { async: false, breaks: true })
  } catch {
    return textToEditorHtml(text)
  }
}

function handleImages(files) {
  if (!files?.length || !work.activeChapter) return false
  const imgs = [...files].filter((f) => f.type.startsWith('image/') || isImageExt((f.name.split('.').pop() || '').toLowerCase()))
  if (!imgs.length) return false
  ;(async () => {
    const ids = []
    for (const f of imgs) {
      const meta = await work.addAssetBlob(f, f.name || 'image')
      await work.linkAsset('chapter', work.activeChapter.id, meta.id)
      ids.push(meta.id)
    }
    await work.warmUrls(ids)
    window.$msg?.success(`已添加 ${imgs.length} 张插图到本章（右侧面板查看）`)
  })()
  return true
}

function mountEditor() {
  refreshGeneration++
  refreshingEditor=false
  remoteRefreshNeeded=false
  detachWritingPosition()
  editor.value?.destroy()
  editor.value = null
  const ch = work.activeChapter
  if (!ch) return
  const id = ch.id
  const searchingThisChapter = Boolean(ui.chapterSearch?.active && ui.chapterSearch?.terms?.length && ui.chapterSearch?.chapterId === id)
  const position = (work.writingRestore?.chapterId===id && !searchingThisChapter) ? work.writingRestore : null
  work.writingRestore = null
  editor.value = new Editor({
    content: toEditorHtml(ch),
    parseOptions: { preserveWhitespace: ch.fmt === 'text' || ch.fmt === 'html' },
    extensions,
    editable: mayWrite(),
    editorProps: {
      handleDOMEvents: {
        // 超链接在系统默认浏览器打开，不劫持应用窗口
        click: (_view, e) => {
          const a = e.target?.closest?.('a')
          if (a && a.href) {
            e.preventDefault()
            window.open(a.href, '_blank')
          }
          return false
        }
      },
      handleKeyDown: (_view, e) => {
        if (inlineAi.value && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !e.isComposing && !e.altKey && !e.shiftKey) {
          e.preventDefault()
          void inlineAi.value.open(true)
          return true
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault()
          if (e.isComposing || _view.composing) window.$msg?.warning('请先完成输入法组字，再保存')
          else void autosave.saveNow()
          return true
        }
        return false
      },
      handlePaste: (_view, event) => mayWrite() && handleImages(event.clipboardData?.files),
      handleDrop: (_view, event) => mayWrite() && handleImages(event.dataTransfer?.files)
    },
    onUpdate: ({ editor: ed }) => {
      if (work.selChapterId === id && !chapterPopped.value && !handoffPending.value && !refreshingEditor) {
        work.setChapterContent(id, ed.getHTML(), 'html')
        window.dispatchEvent(new Event('writing-document-changed'))
        if (writingSession?.ed===ed) writingSession.edited()
        if (chapterSearchActive.value) scheduleChapterSearchSync()
      }
    },
    onSelectionUpdate: ({ editor: ed }) => { if (writingSession?.ed===ed) writingSession.selectionChanged() }
  })
  window.__ns.editor = editor.value
  window.__ns.editorTarget = {workId:work.work.id,chapterId:id}
  setActiveEditor(editor.value) // 右侧批注栏据此操作正文标记
  bindWritingPosition(editor.value,ch,position)
  if (chapterSearchActive.value) {
    void syncChapterSearchAfterMount(searchingThisChapter ? ui.chapterSearch.matchIndex : 0, true)
  }
}

// 同章恢复不会触发切章 watcher。只在事务成功后替换文档，避免 onUpdate 把原格式回写成 HTML。
work.$onAction(({ name, args, after }) => {
  if (name !== 'rollbackChapter' || args[0] !== work.selChapterId) return
  const chapter = work.activeChapter
  const ed = editor.value
  if (!ed?.isEditable || chapterPopped.value || handoffPending.value || refreshingEditor) {
    throw new Error('当前编辑器只读，请返回正文编辑状态后再试')
  }
  after(() => {
    if (ed !== editor.value || ed.isDestroyed || chapter !== work.activeChapter) return
    savedSelRange = null
    ed.commands.setContent(toEditorHtml(chapter), false, { preserveWhitespace: chapter.fmt !== 'md' })
    writingSession?.edited()
    if (chapterSearchActive.value) scheduleChapterSearchSync()
    window.dispatchEvent(new Event('writing-document-changed'))
  })
})

/* ---------- 正文检索无侵入双层高亮与章内跳转 ---------- */
watch([editor, () => shallow.highlight], ([ed, anchor]) => {
  if (nsPlugin || !ed || ed.isDestroyed) return
  if (anchor?.chapterId === work.selChapterId) {
    try {
      validateWritingAnchor(ed, anchor, { allowProtected: true })
      showShallowHighlight(ed, anchor)
      return
    } catch { /* An edited or replaced document clears the temporary highlight. */ }
  }
  showShallowHighlight(ed, null)
}, { flush: 'post' })

const searchMatchTotal = ref(0)
const searchMatchIndex = ref(0)
const chapterSearchActive = computed(() => Boolean(ui.chapterSearch?.active && ui.chapterSearch?.terms?.length && !chapterPopped.value && work.activeChapter))
let searchRanges = []
let searchSyncTimer = null

function clearChapterHighlights() {
  searchRanges = []
  searchMatchTotal.value = 0
  searchMatchIndex.value = 0
  if (typeof CSS !== 'undefined' && CSS.highlights) {
    CSS.highlights.delete('chapter-search')
    CSS.highlights.delete('chapter-search-active')
  }
}
function applyChapterHighlights(activeIdx) {
  if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') return
  if (!searchRanges.length) {
    CSS.highlights.delete('chapter-search')
    CSS.highlights.delete('chapter-search-active')
    return
  }
  CSS.highlights.set('chapter-search', new Highlight(...searchRanges))
  const target = searchRanges[activeIdx]
  if (target) CSS.highlights.set('chapter-search-active', new Highlight(target))
  else CSS.highlights.delete('chapter-search-active')
}
function scrollToSearchRange(range) {
  const ed = editor.value
  if (!ed?.view?.dom || !range) return
  const host = ed.view.dom.closest('.crimson-page')?.querySelector('.rich-inner') || ed.view.dom.closest('.rich-host')
  if (!host) return
  const rect = range.getBoundingClientRect()
  if (!rect || (!rect.width && !rect.height)) return
  const hostRect = host.getBoundingClientRect()
  const targetTop = host.scrollTop + (rect.top - hostRect.top) - Math.max(48, hostRect.height * 0.32)
  host.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' })
}
function syncChapterSearch({ scroll = false, targetIndex = null } = {}) {
  const ed = editor.value
  if (!chapterSearchActive.value || !ed?.view?.dom || !ed.view.dom.isConnected) {
    clearChapterHighlights()
    return
  }
  searchRanges = collectProseMatchRanges(ed.view.dom, ui.chapterSearch.terms)
  searchMatchTotal.value = searchRanges.length
  if (!searchRanges.length) {
    searchMatchIndex.value = 0
    applyChapterHighlights(0)
    return
  }
  const desired = targetIndex != null ? targetIndex : searchMatchIndex.value
  const clamped = Math.max(0, Math.min(searchRanges.length - 1, desired))
  searchMatchIndex.value = clamped
  applyChapterHighlights(clamped)
  if (scroll) scrollToSearchRange(searchRanges[clamped])
}
async function syncChapterSearchAfterMount(targetIndex = 0, scroll = true) {
  await nextTick()
  await nextFrame()
  await nextFrame()
  syncChapterSearch({ scroll, targetIndex })
}
function scheduleChapterSearchSync() {
  clearTimeout(searchSyncTimer)
  searchSyncTimer = setTimeout(() => syncChapterSearch({ scroll: false }), 120)
}
function stepChapterSearch(delta) {
  if (!searchRanges.length) syncChapterSearch({ scroll: false })
  if (!searchRanges.length) return
  const next = (searchMatchIndex.value + delta + searchRanges.length) % searchRanges.length
  searchMatchIndex.value = next
  applyChapterHighlights(next)
  scrollToSearchRange(searchRanges[next])
}
function closeEditorSearch() {
  ui.clearChapterSearch()
  clearChapterHighlights()
}
useEditorEscape({ editorWrap, mode, switchMode, drawer: readDrawer, search: chapterSearchActive, closeSearch: closeEditorSearch })
function onSearchNavKey(e) {
  if (!chapterSearchActive.value || e.defaultPrevented || e.isComposing || e.keyCode === 229) return
  if (e.key === 'F3') {
    e.preventDefault()
    stepChapterSearch(e.shiftKey ? -1 : 1)
  }
}
watch(
  () => [ui.chapterSearch.active, ui.chapterSearch.nonce, (ui.chapterSearch.terms || []).join('|'), chapterPopped.value],
  ([active]) => {
    if (!active || chapterPopped.value) {
      clearChapterHighlights()
      return
    }
    const targetIdx = ui.chapterSearch.chapterId === work.selChapterId ? ui.chapterSearch.matchIndex : 0
    void syncChapterSearchAfterMount(targetIdx, true)
  }
)

watch(
  () => work.selChapterId,
  () => {
    finishReadingReturn(ui, work)
    autosave.flushAll()
    if (readDrawer.value) readDrawer.value = false // 抽屉内切章即收起
    mountEditor()
  }
)
onMounted(() => {
  mountEditor()
  window.addEventListener('keydown', onSearchNavKey)
  window.addEventListener('chapter-edit-handoff',prepareHandoff)
})
onBeforeUnmount(() => {
  clearTimeout(searchSyncTimer)
  clearChapterHighlights()
  detachWritingPosition()
  flushWritingPositions().catch(e=>console.warn('[writing-position]',e))
  autosave.flushAll()
  setActiveEditor(null)
  editor.value?.destroy()
  editor.value = null
  window.removeEventListener('keydown', onSearchNavKey)
  window.removeEventListener('chapter-edit-handoff',prepareHandoff)
})

// Reading mode moves the same editor into a different scroll host, without replacing its state.
watch([() => ui.readMode, () => ui.skin], async ([reading], [wasReading]) => {
  const position = wasReading ? readingBookmark : writingSession?.snapshot()
  if (reading && !wasReading) {
    readingBookmark = { ...position, workId: work.work?.id, searchNonce: ui.chapterSearch.nonce }
  } else if (!reading && wasReading) {
    readDrawer.value = false
    if (position?.workId === work.work?.id && ui.chapterSearch.nonce !== position.searchNonce) closeEditorSearch()
  }
  detachWritingPosition()
  await nextTick()
  if (ui.readMode !== reading) return
  if (editor.value && work.activeChapter) {
    const restore = reading ? null : writingBookmarkFor(work, position)
    // 同一轮切章可能已挂载新编辑器，替换它的临时位置监听。
    detachWritingPosition()
    bindWritingPosition(editor.value, work.activeChapter, restore)
  }
  if (!reading) readingBookmark=null
})

const STATUS_OPTS = [
  { label: '草稿', value: 'draft' },
  { label: '完成', value: 'done' },
  { label: '待修改', value: 'revise' }
]
const STATUS_COLOR = { draft: 'default', done: 'success', revise: 'warning' }

function onTitle({workId,chapterId,title}) {
  if(work.work?.id!==workId||isPopped(work,'chapter',chapterId))return
  work.renameChapter(chapterId,title)
}
function openHistory() {
  if (!work.activeChapter) return
  ui.revisionsCtx = { id: work.activeChapter.id, title: work.activeChapter.title }
}

/* ---------- 正文字数目标底栏（每章目标；appconfig wordgoal:<workId> 持久化，即时保存） ---------- */
const goalAction = computed(() => work.wordGoal > 0 ? '修改每章字数目标' : '设定每章字数目标')
const goalShow = ref(false)
const goalInput = ref(null)
/** 进度条填充宽度（显示层钳制 0–100；百分比文字不钳制，可显示 108% 超额） */
const goalFill = computed(() => Math.min(100, Math.max(0, work.goalProgress.percent)) + '%')
const goalPctText = computed(() => {
  const p = work.goalProgress
  if (!p.goal) return ''
  return p.done ? '已达标' : `${Math.floor(p.percent)}%`
})
function toggleGoal(v) {
  if (v && !goalShow.value) goalInput.value = work.wordGoal > 0 ? work.wordGoal : null
  goalShow.value = v
}
async function saveGoal() {
  await work.setWordGoal(Number(goalInput.value) || 0)
  goalShow.value = false
}
async function clearGoal() {
  await work.setWordGoal(0)
  goalShow.value = false
}
</script>

<template>
  <!-- 旧皮肤沿用原有模块助手入口。 -->
  <TaskLauncher v-if="ui.experimentalAiEnabled && !ui.isStudioSkin && !ui.readMode && !latentSkin" module="chapters" />
  <div ref="editorWrap" class="editor-wrap" :data-paper-adjustable="paperEnabled || undefined" :style="paperWrapStyle"
    :data-writing-paper="ui.writingPaperStyle" :data-paper-skin="ui.skin" :data-paper-theme="ui.theme" :data-paper-quiet="mode !== 'edit'"
    :data-editor-mode="mode" :class="{ 'read-mode': ui.readMode, 'is-compact-heading': compactHeading, 'rail-collapsed': ui.skin === 'crimson' && railCollapsed }">
    <div v-if="mode !== 'edit'" class="ed-mode-bar" role="group" aria-label="正文模式">
      <strong>{{ ui.readMode ? '阅读模式' : '沉浸写作' }}</strong>
      <span class="ed-compact-title" :title="work.activeChapter?.title">{{ work.activeChapter?.title }}</span>
      <span v-if="mode === 'focus'" class="ed-mode-save" role="status" :data-save-state="modeSave.state" :title="modeSave.title">{{ modeSave.label }}</span>
      <button v-if="ui.readMode && work.activeChapter" type="button" :aria-expanded="readDrawer" @click="readDrawer = true">目录</button>
      <button ref="exitButton" type="button" data-act="exit-editor-mode" aria-keyshortcuts="Escape"
        :aria-label="ui.readMode ? '退出阅读' : '退出沉浸'" @click="switchMode('edit')">
        {{ ui.readMode ? '退出阅读' : '退出沉浸' }}<kbd>Esc</kbd>
      </button>
    </div>
    <div class="editor-head" v-if="work.activeChapter && mode === 'edit' && !compactHeading && !ui.isStudioSkin">
      <!-- 展开时保留章题、英文章号、朱线与独立字数行。 -->
      <div v-if="latentSkin" class="ed-head-latent">
        <div class="ed-head-main">
          <ChapterTitleField
            :key="work.activeChapter.id"
            class="title-input"
            :value="work.activeChapter.title"
            :chapter-id="work.activeChapter.id"
            :work-id="work.work.id"
            :layout-key="[ui.skin,ui.editorFont,ui.editorLatin,ui.fontSize].join(':')"
            :readonly="chapterPopped"
            @commit="onTitle"
          />
          <div v-if="headLatin" class="ed-latin" aria-hidden="true">{{ headLatin }}</div>
          <div class="ed-rule" aria-hidden="true"></div>
          <div class="ed-goal">
            <span class="goal-track" aria-hidden="true"><i :style="{ width: goalFill }"></i></span>
            <NPopover :show="goalShow" trigger="click" :show-arrow="false" placement="bottom-start" @update:show="toggleGoal">
              <template #trigger>
                <button class="goal-text" type="button" :aria-expanded="goalShow" :aria-label="headWords + '，' + goalAction"
                  :title="goalAction">{{ headWords }}</button>
              </template>
              <div class="wg-goal-pop">
                <div class="wg-goal-title">每章字数目标</div>
                <NInputNumber
                  v-model:value="goalInput"
                  size="small"
                  :min="0"
                  :max="2000000"
                  :step="500"
                  placeholder="如 3000；0 或留空 = 取消"
                  style="width: 200px"
                  @keydown.enter="saveGoal"
                />
                <div class="wg-goal-actions">
                  <NButton v-if="work.wordGoal > 0" size="tiny" quaternary type="error" @click="clearGoal">取消目标</NButton>
                  <NButton size="tiny" type="primary" :disabled="!(Number(goalInput) > 0)" @click="saveGoal">保存</NButton>
                </div>
              </div>
            </NPopover>
          </div>
        </div>
      </div>
      <template v-else>
      <ChapterTitleField
        :key="work.activeChapter.id"
        class="title-input"
        :value="work.activeChapter.title"
        :chapter-id="work.activeChapter.id"
        :work-id="work.work.id"
        :layout-key="[ui.skin,ui.editorFont,ui.editorLatin,ui.fontSize].join(':')"
        :readonly="chapterPopped"
        @commit="onTitle"
      />
      <NSelect :menu-props="{ class: museumPopoverClass }"
        size="tiny"
        :value="work.activeChapter.status"
        :options="STATUS_OPTS"
        :disabled="chapterPopped"
        style="width: 92px"
        @update:value="(v) => work.setChapterStatus(work.activeChapter.id, v)"
      />
      <NTag size="small" :bordered="false" :type="STATUS_COLOR[work.activeChapter.status]">
        {{ work.activeChapter.wordCount || 0 }} 字
      </NTag>
      <NButton size="tiny" quaternary @click="openHistory">历史</NButton>
      </template>
    </div>
    <template v-if="!work.activeChapter">
      <div v-if="ui.skin==='crimson' && !ui.readMode" class="crimson-editor-stage">
        <CrimsonChapterRail v-model:collapsed="railCollapsed" @bookmark="toggleCrimsonBookmark" @read="switchMode('read')" @window="popChapter" @search="ui.searchOpen = true" @history="openHistory" />
        <section class="crimson-book"><div class="crimson-page writing-paper-surface"><div class="empty-shelf" style="padding-top:140px"><div class="big">笔落惊风雨</div><p>选择或新建一个卷，点击目录下方「＋」开始写作。</p></div></div></section>
      </div>
      <div v-else class="empty-shelf" style="padding-top: 140px">
        <div class="big">笔落惊风雨</div>
        <p>从左侧「＋章」新建一章开始写作，章节内容会即时自动保存。</p>
      </div>
    </template>
    <template v-if="work.activeChapter && editor">
      <!-- 赤月戏：章节目录收纳写作入口，稿本直接使用工作区高度。 -->
      <template v-if="ui.skin === 'crimson' && !ui.readMode">
        <div v-show="!chapterPopped" class="crimson-editor-stage">
          <CrimsonChapterRail v-show="!ui.focusMode" v-model:collapsed="railCollapsed" @bookmark="toggleCrimsonBookmark" @read="switchMode('read')" @window="popChapter" @search="ui.searchOpen = true" @history="openHistory" />
          <section class="crimson-book">
            <div class="crimson-page writing-paper-surface" @mousedown.capture="onMouseDownCapture" @contextmenu.capture="onContextMenu">
              <div v-show="!ui.focusMode" class="crimson-type-tools">
                <EditorToolbar v-show="!chapterPopped" compact paper-controls :key="work.selChapterId" :editor="editor"
                  :compact-heading="compactHeading" @toggle-heading="toggleHeading">
                  <template #paper><WritingPaperPicker /></template>
                  <template #bar-end>
                    <div class="editor-bar-status">
                      <NSelect :menu-props="{ class: museumPopoverClass }" size="tiny" :value="work.activeChapter.status" :options="STATUS_OPTS" :disabled="chapterPopped" style="width:92px" @update:value="v => work.setChapterStatus(work.activeChapter.id, v)" />
                      <NTag size="small" :bordered="false" :type="STATUS_COLOR[work.activeChapter.status]">{{ work.activeChapter.wordCount || 0 }} 字</NTag>
                      <NButton size="tiny" quaternary @click="openHistory">历史</NButton>
                    </div>
                  </template>
                </EditorToolbar>
              </div>
              <div v-if="!compactHeading && !ui.focusMode" class="crimson-page-head">
                <small class="crimson-page-eyebrow">{{ work.work?.title || '作品' }} / {{ crimsonVolume }}</small>
                <svg class="crimson-ornament" viewBox="0 0 120 12" aria-hidden="true"><path d="M2 6h44M74 6h44M60 1l5 5-5 5-5-5z" /></svg>
                <ChapterTitleField :key="work.activeChapter.id" class="crimson-chapter-title" :value="work.activeChapter.title" :chapter-id="work.activeChapter.id" :work-id="work.work.id" :layout-key="[ui.skin,ui.editorFont,ui.editorLatin,ui.fontSize].join(':')" :readonly="chapterPopped" @commit="onTitle" />
                <p class="crimson-page-sub">第 {{ chapterNo || '—' }} 章 · {{ crimsonStatusLabel }}</p>
              </div>
              <div id="crimson-writing-editor" style="display:contents"></div>
              <div class="crimson-folio">{{ chapterNo }}</div>
            </div>
            <aside v-show="!ui.focusMode" class="crimson-margin writing-paper-surface">
              <div class="crimson-margin-head">
                <div class="crimson-section-head"><h2>页边留白</h2><span>壹</span></div>
              </div>
              <RightPanel />
              <div id="crimson-margin-foot" class="crimson-margin-foot"></div>
              <button v-if="ui.experimentalAiEnabled" type="button" class="crimson-dream" @click="ui.aiDrawerOpen = !ui.aiDrawerOpen">恍然梦 ↗</button>
            </aside>
          </section>
        </div>
      </template>
      <template v-else>
        <EditorToolbar v-show="!chapterPopped && mode === 'edit'" paper-controls :bookmark-control="ui.skin!=='gravity'&&ui.skin!=='glaze'" :key="work.selChapterId" :editor="editor"
          :compact-heading="compactHeading" @toggle-heading="toggleHeading">
          <template #paper><WritingPaperPicker /></template>
          <!-- 编辑皮肤：状态 / 字数 / 历史 归到顶栏右端（原版仍是自己的 .editor-head 一行） -->
          <template v-if="ui.isStudioSkin" #bar-end>
            <div class="editor-bar-status">
              <NSelect :menu-props="{ class: museumPopoverClass }" size="tiny" :value="work.activeChapter.status" :options="STATUS_OPTS" :disabled="chapterPopped" style="width:92px" @update:value="v => work.setChapterStatus(work.activeChapter.id, v)" />
              <NTag size="small" :bordered="false" :type="STATUS_COLOR[work.activeChapter.status]">{{ work.activeChapter.wordCount || 0 }} 字</NTag>
              <NButton size="tiny" quaternary @click="openHistory">历史</NButton>
            </div>
          </template>
          <!-- 隐现：主行只留格式与发送，章节状态与历史收进「更多功能」弹层 -->
          <template v-if="latentSkin" #more-end>
            <NButton size="tiny" quaternary @click.stop="ui.saveLatentWritingLayout()">恢复默认布局</NButton>
            <div class="editor-bar-status" @click.stop @mousedown.stop>
              <NSelect size="tiny" :value="work.activeChapter.status" :options="STATUS_OPTS" :disabled="chapterPopped" placeholder="章节状态" style="width:84px" @click.stop @mousedown.stop @update:value="v => work.setChapterStatus(work.activeChapter.id, v)" />
              <NButton size="tiny" quaternary @click.stop="openHistory" @mousedown.stop>历史</NButton>
            </div>
          </template>
        </EditorToolbar>
        <div v-if="chapterSearchActive" class="ed-search-bar" role="region" aria-label="章内检索定位">
          <span class="ed-search-kw" :title="ui.chapterSearch.terms.join(' / ')">
            <OIcon name="search" :size="12" aria-hidden="true" />
            <strong>{{ ui.chapterSearch.query }}</strong>
            <em v-if="ui.chapterSearch.includeAliases" class="ed-search-alias-tag">含别名</em>
          </span>
          <span class="ed-search-stat">{{ searchMatchTotal > 0 ? `第 ${searchMatchIndex + 1} / ${searchMatchTotal} 处` : '本章正文 0 处' }}</span>
          <span class="ed-search-nav">
            <button type="button" class="ed-search-btn" :disabled="searchMatchTotal <= 1" title="上一处 (Shift+F3)" aria-label="上一处" @click="stepChapterSearch(-1)">↑</button>
            <button type="button" class="ed-search-btn" :disabled="searchMatchTotal <= 1" title="下一处 (F3)" aria-label="下一处" @click="stepChapterSearch(1)">↓</button>
            <button type="button" class="ed-search-btn ed-search-close" :title="mode === 'edit' ? '关闭章内高亮 (Esc)' : '关闭章内高亮'" aria-label="关闭章内高亮" @click="closeEditorSearch">×</button>
          </span>
        </div>
        <div ref="paperFrame" v-show="!chapterPopped" class="writing-paper-frame" :data-custom-height="paperFrameStyle ? true : undefined" :style="paperFrameStyle">
        <div class="rich-host paper-texture writing-paper-surface" @mousedown.capture="onMouseDownCapture" @contextmenu.capture="onContextMenu">
          <div class="ed-read-col">
            <header v-if="ui.isStudioSkin && mode === 'edit' && !compactHeading" class="gravity-manuscript-head">
              <div class="gravity-manuscript-location"><span>{{ work.liveVolumes.find(v => v.id === work.activeChapter.volumeId)?.title || '未分卷' }}</span><b>{{ chapterNo }}</b></div>
              <div class="editor-head">
                <ChapterTitleField :key="work.activeChapter.id" class="title-input" :value="work.activeChapter.title" :chapter-id="work.activeChapter.id" :work-id="work.work.id" :layout-key="[ui.skin,ui.editorFont,ui.editorLatin,ui.fontSize].join(':')" :readonly="chapterPopped" @commit="onTitle" />
              </div>
            </header>
            <!-- 阅读模式专用头（v1.0.26）：巨排章号 + 章题下划短线；随正文滚动，不进入文档模型 -->
            <header v-show="ui.readMode" class="ed-read-head">
              <div class="ed-read-no" aria-hidden="true">{{ chapterNo }}</div>
              <h1 class="ed-read-title">{{ work.activeChapter.title }}</h1>
              <div class="ed-read-rule"></div>
            </header>
            <div id="regular-writing-editor" style="display:contents"></div>
          </div>
        </div>
          <WritingLayoutHandle v-for="axis in paperEnabled ? ['x', 'y'] : []" :key="axis" :axis="axis"
            :label="axis === 'x' ? '调整正文写作面宽度' : '调整正文写作面高度'"
            :value="axis === 'x' ? paperSize.w : paperSize.h"
            :min="axis === 'x' ? Math.min(paperMin.w, paperSize.w) : Math.min(paperMin.h, paperSize.h)"
            :max="axis === 'x' ? Math.max(0, paperLimits.w - 24) : paperLimits.h"
            @start="beginPaper(axis)" @move="movePaper" @end="endPaper" @cancel="cancelPaper"
            @nudge="nudgePaper(axis, $event)" @reset="resetPaper(axis)" />
        </div>
      </template>
      <!-- Keep one EditorContent alive when a skin or reading layout moves it.
           Two conditional mounts can detach the newly mounted editor on unmount. -->
      <Teleport defer :to="ui.skin === 'crimson' && !ui.readMode ? '#crimson-writing-editor' : '#regular-writing-editor'">
        <EditorContent :key="work.selChapterId" :editor="editor" class="rich-inner" />
      </Teleport>
      <div v-show="chapterPopped" class="panel-lock-note">
        <span>「{{ work.activeChapter.title }}」已在独立窗口编辑，本窗口此章暂为只读</span>
        <NButton size="small" type="primary" @click="focusPopped(work, 'chapter', work.activeChapter.id)">前往窗口</NButton>
      </div>
      <!-- 正文字数目标底栏（v1.0.27）：本章字数 / 进度条 / 目标对照；点击右侧设定每章目标，即时持久化。
           隐现的字数目标已在章头 .ed-goal 里，底栏不再出现。 -->
      <Teleport defer :to="ui.skin === 'crimson' && !ui.readMode ? '#crimson-margin-foot' : '#app'" :disabled="ui.skin !== 'crimson' || ui.readMode">
        <div v-if="work.activeChapter && mode === 'edit' && !latentSkin" class="editor-foot">
        <span class="wg-num">本章 <b>{{ fmtNum(work.activeChapter.wordCount || 0) }}</b> 字</span>
        <div class="wg-track" :class="{ done: work.goalProgress.done }" aria-hidden="true">
          <div class="wg-fill" :style="{ width: goalFill }"></div>
        </div>
        <NPopover :class="museumPopoverClass" :data-glaze-light="museumLight" :show="goalShow" trigger="click" :show-arrow="false" placement="top" @update:show="toggleGoal">
          <template #trigger>
            <button class="wg-set" type="button" :title="work.wordGoal > 0 ? '修改每章字数目标' : '设定每章字数目标'">
              <template v-if="work.wordGoal > 0">
                <b class="wg-pct" :class="{ done: work.goalProgress.done }">{{ goalPctText }}</b>
                <span class="wg-goal">目标 {{ fmtNum(work.wordGoal) }} 字</span>
              </template>
              <template v-else>设定每章目标</template>
            </button>
          </template>
          <div class="wg-goal-pop">
            <div class="wg-goal-title">每章字数目标</div>
            <NInputNumber
              v-model:value="goalInput"
              size="small"
              :min="0"
              :max="2000000"
              :step="500"
              placeholder="如 3000；0 或留空 = 取消"
              style="width: 200px"
              @keydown.enter="saveGoal"
            />
            <div class="wg-goal-actions">
              <NButton v-if="work.wordGoal > 0" size="tiny" quaternary type="error" @click="clearGoal">取消目标</NButton>
              <NButton size="tiny" type="primary" :disabled="!(Number(goalInput) > 0)" @click="saveGoal">保存</NButton>
            </div>
          </div>
        </NPopover>
        </div>
      </Teleport>
      <EditorContextMenu v-if="!chapterPopped && !ui.readMode" ref="ctxMenu" :editor="editor" />
      <InlineAiBar v-if="inlineAiEnabled && !chapterPopped" ref="inlineAi" :editor="editor" />

      <!-- 阅读模式：目录细边条（点击滑出章节抽屉）+ 底右字数（v1.0.26） -->
      <button v-if="ui.readMode" class="ed-read-edge" type="button" title="目录：展开章节列表（Esc 关闭）" @click="readDrawer = true">
        <OIcon name="caret-right" :size="13" />
      </button>
      <div v-if="ui.readMode && !chapterPopped" class="ed-read-count">{{ work.activeChapter.wordCount || 0 }} 字</div>
      <NDrawer class="ed-read-drawer" :class="museumPopoverClass" :data-glaze-light="museumLight" v-if="ui.readMode" v-model:show="readDrawer" placement="left" :width="300" :close-on-esc="false">
        <NDrawerContent title="目录" closable :native-scrollbar="false" body-content-style="padding: 6px 10px 10px;">
          <ChapterTree navigation-only @navigate="readDrawer = false" />
        </NDrawerContent>
      </NDrawer>
    </template>
  </div>
</template>

<style scoped>
.editor-wrap>.editor-head,.crimson-page-head{max-height:45vh;overflow-y:auto;overflow-x:hidden}
.ed-read-title{overflow-wrap:anywhere;word-break:break-word}
/* Keep manuscript scrollbars on the page surface instead of inheriting the
   window's native dark track. Reset standard properties so Chromium uses the
   rounded thumb below, including the teleported crimson manuscript. */
.editor-wrap :deep(:is(.rich-host, .crimson-page .rich-inner)) {
  --manuscript-scroll-thumb: color-mix(in srgb, var(--text-dim) 38%, transparent);
  --manuscript-scroll-hover: color-mix(in srgb, var(--text-dim) 64%, transparent);
  scrollbar-color: auto;
  scrollbar-width: auto;
}
.editor-wrap :deep(.crimson-page .rich-inner) {
  --manuscript-scroll-thumb: #9b885c70;
  --manuscript-scroll-hover: #8a744ab0;
}
.editor-wrap :deep(:is(.rich-host, .crimson-page .rich-inner)::-webkit-scrollbar) {
  width: 10px;
  height: 10px;
}
.editor-wrap :deep(:is(.rich-host, .crimson-page .rich-inner)::-webkit-scrollbar-track),
.editor-wrap :deep(:is(.rich-host, .crimson-page .rich-inner)::-webkit-scrollbar-corner) {
  background: transparent;
}
.editor-wrap :deep(:is(.rich-host, .crimson-page .rich-inner)::-webkit-scrollbar-thumb) {
  min-height: 40px;
  border: 3px solid transparent;
  border-radius: 999px;
  background: var(--manuscript-scroll-thumb);
  background-clip: padding-box;
}
.editor-wrap :deep(:is(.rich-host, .crimson-page .rich-inner)::-webkit-scrollbar-thumb:hover),
.editor-wrap :deep(:is(.rich-host, .crimson-page .rich-inner)::-webkit-scrollbar-thumb:active) {
  border-width: 2px;
  background-color: var(--manuscript-scroll-hover);
}
.editor-wrap :deep(:is(.rich-host, .crimson-page .rich-inner)::-webkit-scrollbar-button) {
  display: none;
  width: 0;
  height: 0;
}
</style>
