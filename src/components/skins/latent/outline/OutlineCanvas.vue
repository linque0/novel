<!-- 大纲自由模块画布（8.8.2 v0.4.1）：流程图式白板——事件/便签/引用卡/容器/章节锚点自由摆位，
     四向锚点拖线（因果/伏笔/冲突/关联 + 箭头 + 标签）、贝塞尔/正交折线、网格吸附、双密度、断线检测、
     关系链接卫星与悬停预览（复用全局 DLinkPopover）、骨架模板快速开始；布局数学在 outline/canvas-model.js -->
<script setup>
import { translationGroup } from '../../../outline/outline-scope.js'
import OutlineQuickPanel from './OutlineQuickPanel.vue'
import { visibleBandRect } from './outline-bands.js'
import { defineAsyncComponent } from 'vue'
const OutlineExport = defineAsyncComponent(()=>import('./OutlineExport.vue'))
const OutlineIdeas = defineAsyncComponent(()=>import('./OutlineIdeas.vue'))
const OutlineCitation = defineAsyncComponent(()=>import('./OutlineCitation.vue'))
import { citationSummary, visibleCardSummary } from './outline-citation.js'
import OutlineFrames from './OutlineFrames.vue'
import { frameAt, frameCamera, useOutlineFrames } from './useOutlineFrames.js'
const OutlineStoryTemplates = defineAsyncComponent(()=>import('./OutlineStoryTemplates.vue'))
const OutlineCanvasImages = defineAsyncComponent(()=>import('./OutlineCanvasImages.vue'))
import OutlineCover from './OutlineCover.vue'
import { coverOf } from './outline-cover.js'
import OutlineTrace from './OutlineTrace.vue'
import OutlineSketch from './OutlineSketch.vue'
import { projectSketches, sketchBounds } from './outline-sketch.js'
import { useOutlineTrace } from './useOutlineTrace.js'
import { canvasToolShortcut, miniWheelAction, repeatableTool, zoomAtCenter } from './outline-tool-actions.js'
import { nearPointer, canPlaceDraft } from './outline-placement.js'
import { planLinkedNode } from './outline-batch.js'
import OutlinePlacementGhost from '../../../outline/OutlinePlacementGhost.vue'
import { useOutlinePlacement } from '../../../outline/useOutlinePlacement.js'
import OutlineCardText from '../../../outline/OutlineCardText.vue'
import { outlineDraftCardLayout } from '../../../outline/card-layout.js'
import { TAG_PALETTE } from '../../../../services/tagcolors'
import { normalizeCanvasOpacity } from '../../../../services/canvas-appearance.js'
import { computed, ref, shallowRef, reactive, watch, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, inject } from 'vue'
import { useWorkStore } from '../../../../stores/work'
import { usePanZoom, arrowHeadDir } from '../../../../services/graphview'
import { parseTokens, findByTitle, targetById, parseTarget, previewFor, jumpTo, KIND_LABEL } from '../../../../services/doublelinks'
import {
  relayoutAll, effSize, freeSpotFor,
  relColor, cycleArrow, nextShape, SHAPE_LABEL,
  REL_KINDS, KIND_META, KIND_LABEL_DESIGN, tplThreeAct, tplChapterList, dashOf, EDGE_STYLES, EDGE_COLORS, edgeColor as modelEdgeColor,
  sideBetween, routeEdge, pointAtT, trimEdgeD, projectOnRoute, shapePorts, labelPoint
} from './canvas-model'
import { CanvasRouteCache } from './canvas-route-cache.js'
import { useId } from 'vue'
import {
  fitMiniCamera, isMiniBox, miniBounds, miniChain, miniContains, miniEditAction, miniGates,
  miniInsertPosition, miniMovePosition, miniOpen, miniPorts, miniToWorld, panMini, worldToMini, zoomMini
} from './outline-mini-view.js'
import './outline-mini-view.css'
import { flattenRelations } from './canvas-relations.js'
import {
  scopeMetrics,
  containerDigests,
  buildLayerLayout,
  miniChildren,
  containerCardSize,
  descendantsOf,
  nodeStats,
  packLayer,
  projectRelations,
  scopeConnections,
  scopeCrumbs,
  scopePathIds,
  scopeStats,
  shouldShowContainerContent
} from './outline-scope.js'
import {
  CONTAINER_COLORS,
  PAPER_KINDS,
  STATUS,
  STATUS_COLORS,
  kindPaperStyle,
  paperStyle
} from './outline-paper.js'
import { uid } from '../../../../db/database'
import { useAiStore } from '../../../../stores/ai'
import { useUiStore } from '../../../../stores/ui'
import { NPopover, NSlider, NDropdown } from 'naive-ui'
import OIcon from '../../../OIcon.vue'
import DLinkPicker from '../../../DLinkPicker.vue'
import TaskLauncher from '../../../ai/TaskLauncher.vue'
import OutlineNodeDrawer from './OutlineNodeDrawer.vue'
import OutlineNodeDetail from './OutlineNodeDetail.vue'
import Glyph from './OutlineGlyph.vue'

import { OUTLINE_LAYOUT_KEY, outlineToolbarLayout, resizedCamera, focusShortcut } from './outline-layout.js'
import { planTidy, settleDrag, marqueeSelection } from './outline-display.js'
import { capabilities, outlineCapabilities } from './outline-rollout.js'
import OutlineDock from './OutlineDock.vue'
import OutlineBands from './OutlineBands.vue'
import OutlineAreas from './OutlineAreas.vue'
import { useBoardRows, useBoardData, useOutlineBoard } from './useOutlineBoard.js'
import { useOutlineArrange } from './useOutlineArrange.js'
import { GRID_STEP } from './outline-guides.js'
const longEditor = inject('outlineLongEditor', null)
import '../../../../styles/skins/latent/outline-reading.css'
const outlineWorkspace=inject(OUTLINE_LAYOUT_KEY,null)
const relationInk = { 因果: '#e3c6a1', 伏笔: '#91daca', 冲突: '#f29c91', 关联: '#c8c4e4' }
function edgeColor(rel) {
  return outlineWorkspace && !rel.color ? relationInk[rel.kind] || relationInk.关联 : modelEdgeColor(rel)
}
const detailTarget=computed(()=>outlineWorkspace?.detailTarget.value || null)
const work = useWorkStore()
const ai = useAiStore()
const ui = useUiStore()
/* 引力书舱用设计稿的放大卡片档位；原版沿用「详细 / 紧凑」原口径 */
const cardDensity = computed(() => work.canvasPrefs.density === 'compact' ? 'compact' : outlineWorkspace ? 'draft' : 'paper')
const canvasEl = ref(null)
// 幻流工作区在开发和常规构建中使用同一套能力。独立挂载保留原有工具。
const features = computed(() => outlineWorkspace ? capabilities : outlineCapabilities('legacy'))
const reading = computed(() => features.value.reading)
const metrics = computed(() => scopeMetrics(reading.value))
const focused = computed(() => reading.value && outlineWorkspace.focused.value)
const toolbarRoot = ref(null)
const toolSize = reactive({width: 800, height: 680})
const toolbar = computed(() => outlineToolbarLayout({...toolSize, focus: focused.value, capabilities:features.value}))
const historyDisabled = computed(() => !work.work || work.olnodeCanWrite?.() === false || work.aiApplying || work.olBoardReadOnly || ui.readMode || ui.autosave?.restoring || !!longEditor?.active.value || !!outlineWorkspace?.activeDrawer.value ||
  !!editText.value || wrapOpen.value || !!connecting.value || !!edgeEdit.value)
const focusButton = ref(null)
const exitButton = ref(null)
let focusOrigin = null
let toolObserver
function toggleFocus() {
  if (!reading.value || outlineWorkspace.activeDrawer.value || cancelGesture) return
  if (!focused.value) focusOrigin = document.activeElement
  outlineWorkspace.focused.value = !focused.value
}
function viewportSize() {
  return {w:canvasEl.value?.clientWidth || 0,h:canvasEl.value?.clientHeight || 0}
}
watch(focused, async (focus) => {
  const size = viewportSize()
  const id = work.work?.id
  const scope = scopeId.value
  await nextTick()
  if (id !== work.work?.id || scope !== scopeId.value || !canvasEl.value || !canvasActiveBound) return
  const camera = resizedCamera({tx:tx.value, ty:ty.value, zoom:zoom.value},size,viewportSize())
  tx.value = camera.tx
  ty.value = camera.ty
  const origin = focusOrigin?.isConnected && focusOrigin !== document.body ? focusOrigin : focusButton.value
  ;(focus ? exitButton.value : origin)?.focus({preventScroll:true})
  if (!focus) focusOrigin = null
}, {flush:'sync'})
function selectTool(kind) {
  sketchActive.value=false
  if (repeatableTool(kind) && placementDraft.value?.kind === kind) {
    repeatPlacement.value = !repeatPlacement.value
    return
  }
  if (kind === 'multi') return toggleMulti()
  if (kind !== 'select') return startPlacement(kind)
  composition.clear()
  placement.cancel()
  if (viewMulti.value) toggleMulti()
}
const moreActions = computed(() => [
  ...(toolbar.value.compact ? [
    {label:'整理', key:'tidy', disabled:scopeEmpty.value},
    {label:'收起总览', key:'overview', disabled:bookEmpty.value}
  ] : []),
  {label:'搜索全部层级',key:'search'},
  {label:'取景框',key:'frames'},
  ...(frames.canBack ? [{label:'返回上个视角　Alt + ←',key:'back'}] : []),
  ...(frames.canForward ? [{label:'前进　Alt + →',key:'forward'}] : []),
  {type:'divider',key:'story-tools'},
  {label:'剧情推演',key:'ideas',disabled:!canStartIdeas.value},
  {label:'剧情追踪',key:'trace',disabled:bookEmpty.value},
  {label:'剧情结构模板',key:'templates'},
  {type:'divider',key:'art-tools'},
  {label:'添加参考图',key:'image'},
  {label:sketchActive.value?'退出草图批注':'草图批注',key:'sketch'},
  {label:'导出画布…',key:'export'},
  {type:'divider',key:'view-tools'},
  {label:'快捷键速查　?',key:'help'},
  {label:'画布设置',key:'settings'}
])
const quickPanel = shallowRef(null)
function pickChapter(id) {
  const panel = quickPanel.value
  quickPanel.value = null
  if (!panel || panel.owner !== work.work?.id || panel.scope !== scopeId.value) return
  const chapter = work.liveChapters.find(row => row.id === id)
  if (!chapter) return window.$msg?.warning('章节已变更，请重新选择')
  if (!panel.mini) return onModuleSelect('anchor','chapter:'+id)
  const {id: host, view, point} = panel.mini
  const container = nodeById(host)
  if (!canAddMini(container) || miniViews.value.get(host) !== view) {
    return window.$msg?.warning('容器已变更，请重新选择')
  }
  addMiniNode(container,point,'anchor',chapter)
}
function openChapters(mini = null) {
  quickPanel.value = {mode:'chapters',owner:work.work?.id,scope:scopeId.value,mini}
}
function runMoreAction(key) {
  if (key === 'export') return openCanvasExport()
  if (key==='sketch') return toggleSketch()
  sketchActive.value=false
  if (key==='ideas') return openIdeas(work.selOlnodeId)
  if (key === 'frames' && !frameBlocked()) {
    placement.cancel()
    frames.open = true
  }
  if (key === 'back' || key === 'forward') frames.travel(key)
  if (key === 'templates') openStories()
  if (key === 'image') openCanvasImages()
  if (key === 'trace') {
    placement.cancel()
    trace.open()
  }
  if (key === 'help') quickPanel.value = {mode:'help'}
  if (key === 'tidy') tidyAll()
  if (key === 'overview') overview()
  if (key === 'settings') updateSettings(true)
  if (key === 'search') {
    searchOpen.value=true
    nextTick(()=>searchEl.value?.focus())
  }
}
const trailButtons = computed(() => scopeCrumbsList.value.filter(c=>c.id).slice(toolbar.value.compact ? -1 : -2))
const { zoom, tx, ty, innerStyle, onWheel, onPanStart, centerOn } = usePanZoom(canvasEl)
function zoomFromDock(value) {
  if (cancelGesture) return
  const next = zoomAtCenter({tx:tx.value,ty:ty.value,zoom:zoom.value},viewportSize(),value)
  tx.value = next.tx
  ty.value = next.ty
  zoom.value = value
}
const dotsVisible = computed(() => work.canvasPrefs.showDots !== false)
const dotGridStyle = computed(() => {
  const base = GRID_STEP * zoom.value
  const spacing = base < 12 ? base * 2 : base > 48 ? base / 2 : base
  return {
    backgroundSize: `${spacing}px ${spacing}px`,
    backgroundPosition: `${tx.value % spacing - spacing / 2}px ${ty.value % spacing - spacing / 2}px`
  }
})

const dragPos = reactive(new Map()) // 拖动中的临时坐标（mouseup 统一落库）
const dragSize = reactive(new Map()) // 拖拽调整大小时的临时尺寸
const editText = ref(null) // { id, value } 模块内行内文本编辑
const inlineEl = ref(null)
const connecting = ref(null) // { fromId, x, y } 锚点拖线临时态
const edgeEdit = ref(null) // { ownerId, relId, mx, my } 边编辑浮层
const citePick = ref(null) // { nodeId } 引用卡目标选择浮层
const editTitle = ref(null) // { id, value } 容器标题原位编辑
const drawerId = ref(null)
const settingsOpen = ref(false)
const settingsTrigger = ref(null)
const settingsPanel = ref(null)
const settingsPosition = ref({})
const scopeMenuOpen = ref(false)
const scopeSwitchBtn = ref(null)
const scopeMenuEl = ref(null)
const scopeMenuPosition = ref({})
const rootLayerCount = computed(() => live.value.filter((n) => !n.parentId).length)
const scopeMenuItems = computed(() => {
  const byParent = new Map()
  const counts = new Map()
  for (const n of live.value) {
    if (n.parentId) counts.set(n.parentId,(counts.get(n.parentId)||0)+1)
    if (n.kind !== 'container') continue
    const pid = n.parentId || null
    if (!byParent.has(pid)) byParent.set(pid, [])
    byParent.get(pid).push(n)
  }
  for (const list of byParent.values()) list.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
  const out = []
  const seen = new Set()
  const walk = (pid, depth) => {
    for (const c of byParent.get(pid) || []) {
      if (seen.has(c.id)) continue
      seen.add(c.id)
      const count = counts.get(c.id) || 0
      out.push({ id: c.id, title: c.title || '容器', depth, count })
      walk(c.id, depth + 1)
    }
  }
  walk(null, 0)
  return out
})
function positionScopeMenu() {
  const el = scopeMenuEl.value
  const anchor = scopeSwitchBtn.value?.getBoundingClientRect()
  if (!el || !anchor) return
  const width = el.offsetWidth || 260
  const height = el.offsetHeight || 220
  const left = Math.max(12, Math.min(anchor.left, innerWidth - width - 12))
  const below = anchor.bottom + 6
  const top = Math.max(12, Math.min(below, innerHeight - height - 12))
  scopeMenuPosition.value = { left: left + 'px', top: top + 'px' }
}
function updateScopeMenu(open) {
  if (open === scopeMenuOpen.value) return
  scopeMenuOpen.value = open
  if (open) {
    settingsOpen.value = false
    searchOpen.value = false
  }
  nextTick(() => {
    if (open) positionScopeMenu()
    else scopeSwitchBtn.value?.focus({ preventScroll: true })
  })
}
function pickScopeFromMenu(id) {
  scopeMenuOpen.value = false
  focusScope(id, { animate: true })
}
function positionSettings() {
  const panel = settingsPanel.value
  const anchor = settingsTrigger.value?.getBoundingClientRect()
  if (!panel || !anchor) return
  const width = panel.offsetWidth
  const height = panel.offsetHeight
  const left = Math.max(12, Math.min(anchor.right - width, innerWidth - width - 12))
  const below = anchor.bottom + 8
  const above = anchor.top - height - 8
  const preferredTop = below + height <= innerHeight - 12 ? below : above
  const top = Math.max(12, Math.min(preferredTop, innerHeight - height - 12))
  settingsPosition.value = { left: left + 'px', top: top + 'px' }
}
function updateSettings(open) {
  if (open === settingsOpen.value) return
  settingsOpen.value = open
  if (open) {
    searchOpen.value = false
    scopeMenuOpen.value = false
  }
  nextTick(() => {
    if (open) positionSettings()
    const target = open ? settingsPanel.value : settingsTrigger.value
    target?.focus({ preventScroll: true })
  })
}
function outlineCommand(e) {
  if (e.detail?.command === 'settings') updateSettings(!settingsOpen.value)
  else if (e.detail?.command === 'toggle-structure') outlineWorkspace?.toggle('left')
}
function relsFor(n){return relationEntries.value.filter(e=>(e.owner?.id===n.id||e.rel.toId===n.id)&&nodeById(e.owner?.id===n.id?e.rel.toId:e.owner?.id)?.kind!=='anchor')}
function draftStatus(n){return ({done:'已完成',writing:'进行中',planned:'待展开',revise:'待修改'})[n.status]||'待展开'}
function chapterLabel(n){
  if(n.kind==='anchor')return chapterOf(n)?.title||n.title
  const anchor=relationEntries.value.filter(e=>e.owner?.id===n.id||e.rel.toId===n.id)
    .map(e=>nodeById(e.owner?.id===n.id?e.rel.toId:e.owner?.id)).find(other=>other?.kind==='anchor'&&chapterOf(other))
  const title=(anchor&&chapterOf(anchor)?.title)||n.chapter||''
  return /^(第\s*.+?章)/.exec(title)?.[1]||title
}
watch(drawerId,id=>{if(outlineWorkspace&&id){work.selOlnodeId=id;outlineWorkspace.open('right')}})
const viewMulti = ref(false)
const picked = reactive(new Set())
const searchQuery = ref('')
const searchOpen = ref(false)
const searchEl = ref(null)
function selectSearchResult(id) {
  if (outlineWorkspace) searchOpen.value = false
  revealNode(id)
}
const groupDetailsOpen = ref(false)
const flashIds = reactive(new Set())
const STATUS_LABEL = { draft: '草稿', done: '完成', revise: '待修改' }
const PALETTE = CONTAINER_COLORS.map(([color]) => color)
const AI_UNSET_HINT = '恍然梦未配置：请先在设置中完成恍然梦配置'

/* ---------- 基础几何 / 分层 ---------- */
const boardPreview = shallowRef(null)
const live = useBoardRows(work, boardPreview)
const bookEmpty = computed(() => !live.value.length)
const nodeIndex = computed(() => new Map(live.value.map(n=>[n.id,n])))
const nodeById = (id) => nodeIndex.value.get(id)
const tidyPreview = ref(null)
const frozenOffsets = ref(null)
// 对缺坐标的旧节点留一份稳定的显示位置。整理预览及其他卡片移动不触发全书重排。
const initialPositions = ref(new Map())
let positionOwner
watch(() => [work.work?.id, reading.value, live.value.filter(n=>n.canvasX == null).map(n=>n.id)], ([owner, enabled, missing])=>{
  const cached = owner === positionOwner ? initialPositions.value : new Map()
  positionOwner = owner
  if (!enabled || !missing.length) { initialPositions.value = new Map(); return }
  const auto = missing.some(id=>!cached.has(id)) ? relayoutAll({nodes:live.value,density:cardDensity.value,force:false}) : null
  initialPositions.value = new Map(missing.map(id=>[id,cached.get(id) || auto?.get(id)]))
},{immediate:true})
function rawPosition(n) {
  return dragPos.get(n.id) || tidyPreview.value?.positions.get(n.id) ||
    (n.canvasX != null ? {x:n.canvasX, y:n.canvasY ?? 0} : initialPositions.value?.get(n.id) || null)
}
function posOf(n) {
  const raw = rawPosition(n)
  const d = reading.value && layerLayout.value.offsets.get(n.id)
  return raw && d ? {x:raw.x + d.dx, y:raw.y + d.dy} : raw
}
const sizeOf = (n) => dragSize.get(n.id) || effSize(n, cardDensity.value)
const kidsOf = (n) => live.value.filter((k) => k.parentId === n.id)

const scopeId = computed(() => {
  const id = work.canvasPrefs.scopeId
  if (!id) return null
  return live.value.some((n) => n.id === id && n.kind === 'container') ? id : null
})
const resizePreviewExpanded = reactive(new Map())
const activeMiniId = ref(null)
const miniDraft = ref(null)
const miniMenu = shallowRef(null)
const miniClipPrefix = 'mini-' + useId() + '-'
const miniCameras = computed(() => {
  const saved = work.canvasPrefs.miniViews || {}
  const draft = miniDraft.value
  return draft ? {...saved, [draft.id]: draft.camera} : saved
})
const expandedSet = computed(() => new Set((work.canvasPrefs.expanded || []).filter((id) => live.value.some((n) => n.id === id && n.kind === 'container'))))
const effectiveExpandedSet = computed(() => {
  if (!resizePreviewExpanded.size) return expandedSet.value
  const next = new Set(expandedSet.value)
  for (const [id, show] of resizePreviewExpanded) {
    if (show) next.add(id)
    else next.delete(id)
  }
  return next
})
const layerLayout = computed(() => buildLayerLayout(live.value, scopeId.value, effectiveExpandedSet.value, {
  reading:reading.value,
  containers:features.value.containers,
  miniViews: features.value.containers ? miniCameras.value : null,
  sizeOf: (n) => dragSize.get(n.id),
  frozenOffsets: frozenOffsets.value,
  leafSize: sizeOf,
  posOf: rawPosition
}))
const containerSizes = computed(() => layerLayout.value.sizes)
const miniById = computed(() => layerLayout.value.mini.byId)
const boardData = useBoardData(work, reading, scopeId, layerLayout, live, rectOf, boardPreview, features)
const {scene, board, areas:areaProjection, closed:closedAreas, folded:foldedBands, cards:boardCards} = boardData
const bandCards = computed(() => boardCards.value.map(c =>
  areaProjection.value.hiddenIds.has(c.id) ? {...c, areaHidden:true} : c))
const visNodes = computed(() => scene.value.layer)
const miniItems = computed(() => scene.value.mini.items)
const sketchActive=ref(false), sketchLayer=ref(null)
const sketchPositions=computed(()=>new Map(visNodes.value.map(n=>[n.id,rectOf(n)])))
const sketchNames=computed(()=>sketchActive.value ? visNodes.value.map(n=>({id:n.id,title:labelOf(n)})) : [])
const projectedSketches=computed(()=>{
  if (!reading.value || work.canvasPrefs.sketchHidden || !board.value.sketches?.length) return []
  const rows=board.value.sketches
  return projectSketches(rows,scopeId.value,rows.some(row=>row.anchorId)?sketchPositions.value:null)
})
function toggleSketch() {
  if (sketchActive.value) {sketchActive.value=false;return}
  if (cancelGesture || quickPanel.value || editText.value || branchDropMenu.value || longEditor?.active.value) return
  if (viewMulti.value) toggleMulti()
  placement.cancel()
  composition.clear()
  closeFloaters()
  trace.close()
  ideaOwner.value=''
  activeMiniId.value=null
  selectedEdgeKey.value=selectedJunctionKey.value=null
  sketchActive.value=true
}
const scopeEmpty = computed(() => !visNodes.value.length && !miniItems.value.length &&
  !boardData.bands.value.length && !areaProjection.value.areas.length)
const miniViews = computed(() => {
  const views = layerLayout.value.mini.views
  if (!views.size) return views
  // 折叠分栏或区域已替换外框时，不得残留可点击的小画布。
  const hosts = new Set(visNodes.value.map(n => n.id))
  return new Map([...views].filter(([id]) => hosts.has(id)))
})
const miniViewport = id => miniViews.value.get(id)?.rect || null
function miniLocalPoint(id, point) {
  const view = miniViews.value.get(id)
  return view ? worldToMini(point, view.rect, view.camera) : null
}
let miniSaveTimer
let miniSaveOwner
function flushMiniPrefs() {
  clearTimeout(miniSaveTimer)
  if (miniSaveOwner && miniSaveOwner.prefs === work.canvasPrefs && miniSaveOwner.id === work.work?.id) work.saveCanvasPrefs()
  miniSaveOwner = null
}
function saveMini(id, camera, deferred = false) {
  if (!work.work || !miniViewport(id)) return
  work.canvasPrefs.miniViews = {...work.canvasPrefs.miniViews, [id]: {...camera}}
  miniSaveOwner = {id:work.work.id, prefs:work.canvasPrefs}
  clearTimeout(miniSaveTimer)
  if (deferred) miniSaveTimer = setTimeout(flushMiniPrefs,140)
  else flushMiniPrefs()
}
function fitMini(id) {
  const view = miniViews.value.get(id)
  if (view) saveMini(id, fitMiniCamera(view.rect, view.bounds))
}
function changeMiniZoom(id, factor) {
  const view = miniViews.value.get(id)
  if (!view || cancelGesture) return
  activeMiniId.value = id
  if (!factor) return fitMini(id)
  saveMini(id, zoomMini(view.camera, view.rect, null, factor))
}
function miniClip(id) {
  return id ? 'url(#' + miniClipPrefix + id + ')' : undefined
}
function miniOverlay(id) {
  const r = miniViewport(id)
  if (!r) return null
  // 浮签仍使用世界坐标。裁剪父级而非变换中的标签，防止悬停放大时越界。
  return {clipPath: `inset(${r.y}px ${-r.x-r.w}px ${-r.y-r.h}px ${r.x}px)`}
}
function miniHit(id, point) {
  const item = miniById.value.get(id)
  return !item?.local || miniContains(miniViewport(item.clipId), point)
}
watch([scopeId, reading, () => work.work?.id], () => {
  activeMiniId.value = null
  miniMenu.value = null
  miniDraft.value = null
  cancelGesture?.()
  clearMiniTransitions()
}, {flush:'sync'})
watch(miniViews, views => {
  if (!views.has(activeMiniId.value)) activeMiniId.value = null
  if (miniMenu.value && views.get(miniMenu.value.id) !== miniMenu.value.view) miniMenu.value = null
})
const visibleIdSet = computed(() => scene.value.visibleIds)
// 代理只供几何投影使用。编辑与删除始终按真实节点 ID 处理。
const endpointNode = id => nodeById(id) || scene.value.proxies.get(id)
/* 容器内容区滚动：只影响迷你卡的显示/连线几何，不改真实坐标。 */
const scrollOffsets = reactive(new Map())
const MINI_SCROLL_PAD = 6
const isExpanded = (id) => effectiveExpandedSet.value.has(id)

const draggingId = ref(null)
function rectOf(n) {
  if (!n) return null
  if (n.renderRect) return n.renderRect
  const mini = miniById.value.get(n.id)
  if (mini) {
    if (mini.local) return mini.rect
    const off = mini.clipId ? (scrollOffsets.get(mini.clipId) || 0) : 0
    return { ...mini.rect, y: mini.rect.y - off }
  }
  const p = posOf(n)
  if (!p) return null
  const size = n.kind === 'container'
    ? (containerSizes.value.get(n.id) || dragSize.get(n.id) || containerCardSize(live.value, n, effectiveExpandedSet.value, undefined, reading.value))
    : sizeOf(n)
  return { ...p, ...size }
}

/* ---------- 连线集合与关系链接卫星 ---------- */
const routeCache = new CanvasRouteCache()
const selectedEdgeKey = ref(null)
const hoveredEdgeKey = ref(null)
const EDGE_LABEL_BGS = ['#221d2c', '#1f2b3a', '#1e3330', '#392724', '#382438', '#2a332a']
function isLightHexColor(hex) {
  if (typeof hex !== 'string') return false
  const m = hex.trim().match(/^#?([0-9a-f]{6}|[0-9a-f]{3})$/i)
  if (!m) return false
  const raw = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1]
  const r = parseInt(raw.slice(0, 2), 16) / 255
  const g = parseInt(raw.slice(2, 4), 16) / 255
  const b = parseInt(raw.slice(4, 6), 16) / 255
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.56
}
const edgeLabelScale = computed(() => {
  const z = zoom.value || 1
  if (z >= 1) return 1
  return Math.min(1.65, Math.max(1, 0.92 / z))
})
const edgeLabelActiveScale = computed(() => {
  const z = zoom.value || 1
  return Math.min(2.1, Math.max(1.12, 1.15 / z))
})
function edgeLabelStyle(e) {
  const s = {
    left: e.mid.x + 'px',
    top: e.mid.y + 'px',
    '--elabel-scale': edgeLabelScale.value,
    '--elabel-active-scale': edgeLabelActiveScale.value
  }
  if (e.labelBg) {
    s['--elabel-bg'] = e.labelBg
    s['--elabel-border'] = e.labelLight ? 'rgb(27 24 36 / .28)' : 'rgb(255 255 255 / .28)'
  } else if (e.color) {
    s['--elabel-border'] = `color-mix(in srgb, ${e.color} 46%, rgb(255 255 255 / .18))`
  }
  if (!outlineWorkspace) {
    s.borderColor = e.color
    s.color = e.color
  }
  return s
}
const flowMode = ref('idle') // idle / selected / create / adjust / reconnect
const routeDraft = ref(null)
const juncSlideDraft = ref(null) // { ownerId, relId, junctionId, t }
const relationEntries = computed(() => flattenRelations(live.value))
const trace = useOutlineTrace({work,live,relationEntries,labelOf,revealNode})
const tracePanel = trace.panel
const ideaOwner=ref('')
const ideaNode=computed(()=>nodeById(ideaOwner.value))
const canStartIdeas=computed(()=>['event','note'].includes(nodeById(work.selOlnodeId)?.kind))
function openIdeas(id) {
  const node=nodeById(id)
  if(!node || !['event','note'].includes(node.kind))return
  if(viewMulti.value) toggleMulti()
  placement.cancel()
  composition.clear()
  trace.close()
  ctxMenu.value=null
  if ((node.parentId||null)!==scopeId.value) revealNode(id)
  ideaOwner.value=id
}
function onIdeaCreated(id) {
  ideaOwner.value=''
  revealNode(id)
}
watch([()=>work.work?.id,scopeId,tracePanel],([,scope,panel])=>{
  if(panel||!ideaNode.value||(ideaNode.value.parentId||null)!==scope)ideaOwner.value=''
})
const obstacleRects = computed(() => {
  const out = [...scene.value.proxies.values()].map(n => ({...n.renderRect,id:n.id}))
  for (const n of visNodes.value) {
    const r = rectOf(n)
    if (r) out.push({ ...r, id: n.id, shape: n.kind === 'event' ? n.shape : null })
  }
  for (const item of miniItems.value) {
    if (item.local && !item.visible) continue
    out.push({ ...(rectOf(item.node) || item.rect), id: item.node.id, shape: item.node.kind === 'event' ? item.node.shape : null, mini: true })
  }
  return out
})
const containerIds = computed(() => new Set([
  ...visNodes.value.filter(n => n.kind === 'container').map(n => n.id),
  ...miniItems.value.filter(i => i.node.kind === 'container').map(i => i.node.id)
]))
const portsOf = n => shapePorts(rectOf(n), n.kind === 'event' ? n.shape : null)
const edgeObstacles = computed(() => routeCache.layers(
  obstacleRects.value, containerIds.value, nodeIndex.value, miniById.value
))
function junctionBranchSide(pt, dx, dy, other) {
  const tangentSide = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : (dy >= 0 ? 'bottom' : 'top')
  if (!other || !Number.isFinite(other.x) || !Number.isFinite(other.y)) return tangentSide
  const vx = other.x - pt.x
  const vy = other.y - pt.y
  if (Math.hypot(vx, vy) < 1) return tangentSide
  const hostVertical = Math.abs(dy) >= Math.abs(dx)
  if (hostVertical) {
    if (Math.abs(vx) >= 12 || Math.abs(vx) >= Math.abs(vy) * 0.35) return vx >= 0 ? 'right' : 'left'
    return vy >= 0 ? 'bottom' : 'top'
  }
  if (Math.abs(vy) >= 12 || Math.abs(vy) >= Math.abs(vx) * 0.35) return vy >= 0 ? 'bottom' : 'top'
  return vx >= 0 ? 'right' : 'left'
}
function hostJunctionGeom(ref, other = null, visiting = new Set(), renderedMap = null) {
  const e = relationEntries.value.find(e => e.owner.id === ref.ownerId && e.rel.id === ref.relId)
  if (!e) return null
  const j = e.rel.junctions?.find(j => j.id === ref.junctionId)
  const host = renderedMap?.get(ref.relId) || edgeGeomFor(e.owner, e.rel, visiting, renderedMap)
  if (!host || host.status === 'blocked' || (!j && !Number.isFinite(ref.t))) return null
  const sliding = juncSlideDraft.value && juncSlideDraft.value.relId === ref.relId && juncSlideDraft.value.junctionId === ref.junctionId
  const t = sliding ? juncSlideDraft.value.t : (j?.t ?? ref.t)
  const pt = pointAtT(host, t)
  if (!pt) return null
  const p0 = pointAtT(host, Math.max(0, t - 0.002)), p1 = pointAtT(host, Math.min(1, t + 0.002))
  const dx = (p1?.x ?? pt.x) - (p0?.x ?? pt.x), dy = (p1?.y ?? pt.y) - (p0?.y ?? pt.y)
  return { point: pt, side: junctionBranchSide(pt, dx, dy, other) }
}
function endpointGeom(endpoint, other, visiting = new Set(), renderedMap = null) {
  if (endpoint.nodeId) {
    const n=endpointNode(endpoint.nodeId)
    if (!n || !rectOf(n) || !visibleIdSet.value.has(n.id)) return null
    const r=rectOf(n),side=endpoint.side || sideBetween(r,{x:other?.x||0,y:other?.y||0,w:0,h:0}).from
    return {point:portsOf(n)[side],side,nodeId:n.id}
  }
  if (endpoint.point) return {point:endpoint.point,side:endpoint.side||'left'}
  return hostJunctionGeom(endpoint,other,visiting,renderedMap)
}
function occupiedChannels(key,a,b) {
  const left=Math.min(a.x,b.x)-100,right=Math.max(a.x,b.x)+100,top=Math.min(a.y,b.y)-100,bottom=Math.max(a.y,b.y)+100
  const out=[]
  for (const [id,entry] of routeCache.entries) {
    if (id === key || entry.g.status !== 'ok') continue
    const pts=entry.g.pts || [entry.g.a,entry.g.b]
    for(let i=1;i<pts.length;i++) {
      const u=pts[i-1],v=pts[i]
      if(Math.max(u.x,v.x)<left||Math.min(u.x,v.x)>right||Math.max(u.y,v.y)<top||Math.min(u.y,v.y)>bottom) continue
      out.push({a:u,b:v})
    }
    if(out.length>28) break
  }
  return out
}
function shiftPort(point, side, offset) {
  if (!offset) return point
  return side === 'left' || side === 'right'
    ? { x: point.x, y: point.y + offset }
    : { x: point.x + offset, y: point.y }
}
function geometryBetween(source,target,rel={},key='',visiting=new Set(),preview=false,renderedMap=null) {
  let dst=endpointGeom(target,null,visiting,renderedMap)
  if(!dst) return null
  let src=endpointGeom(source,dst.point,visiting,renderedMap)
  if(!src) return null
  if(target.nodeId && !target.side) dst=endpointGeom({...target,side:sideBetween({x:src.point.x,y:src.point.y,w:0,h:0},rectOf(endpointNode(target.nodeId))).to},src.point,visiting,renderedMap)
  else if(!target.nodeId && !target.point) dst=endpointGeom(target,src.point,visiting,renderedMap) || dst
  if(!source.nodeId && !source.point) src=endpointGeom(source,dst.point,visiting,renderedMap) || src
  /* 同一对模块之间的多条关系平行错开，避免完全重叠。 */
  if (rel._parallel) {
    src = { ...src, point: shiftPort(src.point, src.side, rel._parallel) }
    dst = { ...dst, point: shiftPort(dst.point, dst.side, rel._parallel) }
  }
  const clipId = rel._clipId
  const view = miniViews.value.get(clipId)
  const scale = view?.camera.z || 1
  const obstacles = edgeObstacles.value(src.nodeId || source.ownerId,dst.nodeId || target.ownerId,clipId)
  const obs = obstacles.rects
  const routing=routeDraft.value?.key===key?routeDraft.value.routing:rel.routing
  const world = p => view && p ? miniToWorld(p, view.rect, view.camera) : p
  const context={waypoints:routing?.waypoints?.map(world),custom:routing?null:world(rel.custom)}
  const signature=JSON.stringify([src.point,src.side,dst.point,dst.side,work.canvasPrefs.edgeStyle,context,source.nodeId,target.nodeId,rel.label,rel._parallel||0,clipId,view?.rect,view?.camera])
  const build=previous=>{
    const g=routeEdge(src.point,src.side,dst.point,dst.side,obs,work.canvasPrefs.edgeStyle,18*scale,16*scale,{...context,previous,occupiedSegments:occupiedChannels(key,src.point,dst.point)})
    // Legacy module -> junction paths stored t in the reverse direction.
    g.parameterReversed=!!rel.toJunction&&!rel.fromJunction
    g.source=source;g.target=target
    g.mid=labelPoint(g,obs,Math.max(60,Math.min(160,(rel.label||'').length*12+20)),26)
    return g
  }
  return preview?build(routeCache.entries.get(key)?.g):routeCache.get(key,signature,obstacles,build)
}
function edgeGeomFor(n,r,visiting=new Set(),renderedMap=null) {
  if(visiting.has(r.id)) return null
  const next=new Set(visiting);next.add(r.id)
  return geometryBetween(r.fromJunction||{nodeId:n.id,side:r.fromSide},r.toJunction||{nodeId:r.toId,side:r.toSide},r,r.id,next,false,renderedMap)
}
const scopedRelations = computed(() => projectRelations(relationEntries.value, scene.value.nodes, scopeId.value, scene.value, rectOf))
const edges = computed(() => {
  const out=[],keys=new Set(),labels=[],renderedByRelId=new Map()
  const groups = scopedRelations.value.groups
  /* 同一对普通模块端点之间的多条关系（含不同关系类型）统一错开；连接点分支边不参与平行偏移。 */
  const pairCounts = new Map(), pairUsed = new Map()
  for (const g of groups) {
    if (g.fromJunction || g.toJunction) continue
    const k = `${g.from}>${g.to}`
    pairCounts.set(k, (pairCounts.get(k) || 0) + 1)
  }
  for (const group of groups) {
    const a = endpointNode(group.from), b = endpointNode(group.to)
    if ((!a && !group.fromJunction) || (!b && !group.toJunction)) continue
    let parallel = 0
    if (!group.fromJunction && !group.toJunction) {
      const pairKey = `${group.from}>${group.to}`
      const index = pairUsed.get(pairKey) || 0
      pairUsed.set(pairKey, index + 1)
      parallel = (index - ((pairCounts.get(pairKey) || 1) - 1) / 2) * 18
    }
    const only = group.relations.length === 1 ? group.relations[0] : null
    const rel = only ? only.rel : {
      id: group.key, toId: group.to, kind: group.kind, arrows: group.arrow,
      label: group.label, style: '', color: '', junctions: []
    }
    const sides = a && b ? sideBetween(rectOf(a), rectOf(b)) : { from: 'right', to: 'left' }
    const fromSide = only && !group.projectedFrom && only.rel.fromSide ? only.rel.fromSide : sides.from
    const toSide = only && !group.projectedTo && only.rel.toSide ? only.rel.toSide : (group.fromJunction ? undefined : sides.to)
    const source = group.fromJunction ? { ...group.fromJunction } : { nodeId: group.from, side: fromSide }
    const target = group.toJunction ? { ...group.toJunction } : { nodeId: group.to, side: toSide }
    const scale = miniViews.value.get(group.clipId)?.camera.z || 1
    // 折叠代理只改变本次显示。原节点保存的折点属于其真实端口，展开后继续使用。
    const route = scene.value.proxies.has(group.from) || scene.value.proxies.has(group.to)
      ? {...rel, routing:null, custom:null} : rel
    const g = geometryBetween(source, target, { ...route, _parallel: parallel * scale, _clipId:group.clipId }, group.key, new Set(), false, renderedByRelId)
    if (!g) continue
    keys.add(group.key)
    if (only && !group.projected) renderedByRelId.set(only.rel.id, g)
    const arrows = only ? (only.rel.arrows || '->') : group.arrow
    const trim = 7 * relArrowScale(rel) * Math.cos(.42) + relEdgeWidth(rel) * .4
    const displayLabel = group.relations.length > 1 ? `${group.kind} · ${group.relations.length}` : group.label
    const width = Math.max(52, Math.min(160, (displayLabel || '').length * 12 + 20))
    const mid = labelPoint(g, obstacleRects.value, width, 22, labels)
    if (displayLabel) labels.push({ x: mid.x - width / 2, y: mid.y - 28, w: width, h: 22 })
    const dashed = dashOf(rel.style || (reading.value && rel.kind==='关联' ? 'dotted' : ''),rel.kind)
    out.push({
      key: group.key,
      clipId: group.clipId,
      ownerId: only ? only.owner.id : null,
      rel,
      group: !only,
      relations: group.relations,
      fromId: group.from,
      toId: group.to,
      projected: group.projected,
      projectedFrom: group.projectedFrom,
      projectedTo: group.projectedTo,
      hasJunctionEndpoint: Boolean(group.fromJunction || group.toJunction),
      arrow: arrows,
      label: displayLabel,
      ...g,
      mid,
      dTrim: trimEdgeD(g, arrows !== '--' ? trim : 0, arrows === '<->' ? trim : 0),
      color: edgeColor(rel),
      labelBg: only?.rel?.labelBg || '',
      labelLight: Boolean(only?.rel?.labelBg && isLightHexColor(only.rel.labelBg)),
      dashed
    })
  }
  routeCache.prune(keys)
  return out
})
const renderedEdgeByRelId = computed(() => {
  const m = new Map()
  for (const e of edges.value) if (!e.group && !e.projected && e.rel?.id) m.set(e.rel.id, e)
  return m
})
const selectedEdge = computed(() => edges.value.find(e=>e.key===selectedEdgeKey.value))
/* 箭头三角形：按 rel.arrows 在两端生成；单条连线可经 rel.edgeWidth / rel.arrowScale 覆盖画布全局设置 */
const relEdgeWidth = (rel) => rel?.edgeWidth || work.canvasPrefs.edgeWidth || 1.8
const relArrowScale = (rel) => rel?.arrowScale || work.canvasPrefs.arrowSize || 1
const edgeDecor = computed(() => {
  const heads = []
  const fills = []
  const clips = []
  const origins = []
  for (const e of edges.value) {
    const a = e.arrow || '->'
    const tip=e.b,dir=e.endDir,tail=e.a,tdir={x:-e.startDir.x,y:-e.startDir.y}
    if (a === '->' || a === '<->') {
      heads.push(arrowHeadDir(tip.x, tip.y, dir, 7 * relArrowScale(e.rel)))
      fills.push(e.color)
      clips.push(e.clipId)
      origins.push(e)
    }
    if (a === '<->') {
      heads.push(arrowHeadDir(tail.x, tail.y, tdir, 7 * relArrowScale(e.rel)))
      fills.push(e.color)
      clips.push(e.clipId)
      origins.push(e)
    }
  }
  return { heads, fills, clips, origins }
})

/* ---------- 层级条 / 抽屉 / 搜索 / 多选 / 关系组 ---------- */
const scopeMetaText = computed(() => {
  const s = scopeStatsData.value
  return `${s.total} 个事件${s.blocks ? ` · ${s.blocks} 个容器` : ''}${s.total ? ` · 已完成 ${s.done}/${s.total}` : ' · 尚无事件'}`
})
const drawerNode = computed(() => nodeById(outlineWorkspace ? work.selOlnodeId : drawerId.value) || null)
const drawerPath = computed(() => (drawerNode.value ? scopeCrumbs(live.value, drawerNode.value.parentId || null) : []))
const drawerStats = computed(() => (drawerNode.value ? nodeStats(live.value, drawerNode.value.id) : { total: 0, done: 0, blocks: 0, depth: 0, complete: false }))
const drawerParent = computed(() => {
  const p = drawerNode.value?.parentId
  return p ? nodeById(p) : null
})
const drawerConnections = computed(() => {
  const n = drawerNode.value
  if (!n) return []
  if (n.kind === 'container') {
    return scopeConnections(relationEntries.value, live.value, n.id).map((c) => ({
      id: c.id,
      direction: c.direction,
      kind: c.rel.kind || '关联',
      label: c.rel.label || '',
      otherId: c.otherId,
      otherTitle: c.other ? labelOf(c.other) : '（未命名）',
      otherPath: scopeCrumbs(live.value, c.other?.parentId || null).map((x) => x.title).join(' / ')
    }))
  }
  const out = []
  const seen = new Set()
  for (const { owner, rel } of relationEntries.value) {
    const from = rel.fromJunction?.ownerId || owner?.id
    const to = rel.toJunction?.ownerId || rel.toId
    if (from !== n.id && to !== n.id) continue
    const otherId = from === n.id ? to : from
    const key = `${rel.id}:${otherId}`
    if (!otherId || seen.has(key)) continue
    seen.add(key)
    const other = nodeById(otherId)
    if (!other) continue
    out.push({
      id: rel.id,
      direction: from === n.id ? 'out' : 'in',
      kind: rel.kind || '关联',
      label: rel.label || '',
      otherId,
      otherTitle: labelOf(other),
      otherPath: scopeCrumbs(live.value, other.parentId || null).map((x) => x.title).join(' / ')
    })
  }
  return out
})
const searchResults = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return []
  return live.value
    .filter((n) => n.id !== scopeId.value)
    .map((n) => ({ n, text: `${n.title || ''}\n${n.text || ''}\n${(n.tags || []).join(' ')}`.toLowerCase() }))
    .filter((x) => x.text.includes(q))
    .sort((a, b) => (a.n.title || '').toLowerCase().indexOf(q) - (b.n.title || '').toLowerCase().indexOf(q))
    .slice(0, 8)
    .map(({ n }) => ({
      node: n,
      path: scopeCrumbs(live.value, n.parentId || null).map((x) => x.title).join(' / '),
      kind: KIND_LABEL_DESIGN[n.kind] || '模块'
    }))
})
const multiCount = computed(() => picked.size)
function toggleMulti() {
  composition.clear()
  placement.cancel()
  viewMulti.value = !viewMulti.value
  if (viewMulti.value) {
    work.selOlnodeId = null
    selectedJunctionKey.value = null
    drawerId.value = null
    selectedEdgeKey.value = null
    closeFloaters()
  } else picked.clear()
}
function togglePick(id) {
  if (!visNodes.value.some((n) => n.id === id)) return
  if (picked.has(id)) picked.delete(id)
  else picked.add(id)
}
const wrapOpen = ref(false)
const wrapTitle = ref('')
const wrapSummary = ref('')
function openWrap() {
  if (picked.size < 2) return
  wrapTitle.value = ''
  wrapSummary.value = ''
  wrapOpen.value = true
}
function confirmWrap() {
  const title = wrapTitle.value.trim()
  if (!title) return
  if (features.value.containers) {
    wrapOpen.value=false
    composition.groupSelected({title,summary:wrapSummary.value,collapsed:true})
    return
  }
  const row = work.olnodeWrap([...picked], {
    title,
    summary: wrapSummary.value,
    color: CONTAINER_COLORS[0][0]
  })
  if (!row) {
    window.$msg?.warning('请选择同一层的至少两个模块，并填写容器名称')
    return
  }
  picked.clear()
  viewMulti.value = false
  wrapOpen.value = false
  work.selOlnodeId = row.id
  drawerId.value = row.id
  nextTick(() => {
    const r = rectOf(row)
    if (r) centerOn(r.x + r.w / 2, r.y + r.h / 2)
    flashIds.add(row.id)
    setTimeout(() => flashIds.delete(row.id), 1600)
  })
  window.$msg?.success('已用容器封装，全部关系保留')
}
const anchorMenuOptions = computed(() => {
  const out = [{ label: '新建空白锚点', key: 'anchor' }]
  if (work.liveChapters?.length) {
    if (reading.value) out.push({label:'搜索全书章节…',key:'search-chapters'})
    out.push({ type: 'divider', key: 'anchor-divider' })
    out.push(...work.liveChapters.slice(0, reading.value ? 8 : 40).map(c => ({ label: c.title || '未命名章节', key: 'chapter:'+c.id })))
  }
  return out
})
const volumeMenuOptions = computed(() => {
  const out = [{ label: '新建空白卷锚点', key: 'volume' }]
  if (work.liveVolumes?.length) {
    out.push({ type: 'divider', key: 'volume-divider' })
    out.push(...work.liveVolumes.map((v) => ({ label: v.title || '未命名卷', key: `volume:${v.id}` })))
  }
  return out
})
function onModuleSelect(kind, key) {
  if (key === 'search-chapters') return openChapters()
  if (kind === key) return startPlacement(kind)
  const prefix = kind === 'anchor' ? 'chapter:' : 'volume:'
  const entries = kind === 'anchor' ? work.liveChapters : work.liveVolumes
  const target = key.startsWith(prefix) && entries.find(row => row.id === key.slice(prefix.length))
  if (target) startPlacement(kind, { refId: target.id, title: target.title || '' })
}
const canvasOpacity = computed(() => normalizeCanvasOpacity(work.canvasPrefs.canvasOpacity))
const canvasOpacityModel = computed({
  get: () => canvasOpacity.value,
  set: (v) => setPref('canvasOpacity', normalizeCanvasOpacity(v))
})
function statusLabel(n) {
  return n?.status ? STATUS[n.status] || '未标记' : '未标记'
}
function statusColor(n) {
  return STATUS_COLORS[n?.status] || '#b8bfa9'
}
function nodeIndexLabel(n) {
  const i = Math.floor((n?.sortOrder || 0) / 1000) + 1
  return String(Math.max(1, i)).padStart(2, '0')
}
function paperFor(n) {
  if (!n) return null
  if (n.kind === 'event') return paperStyle(n.shape)
  if (PAPER_KINDS[n.kind]) return kindPaperStyle(n.kind)
  return null
}
function paperClass(n) {
  if (n?.kind === 'event') return `oc-paper-event sh-${n.shape || 'process'}`
  return n ? `oc-paper-${n.kind}` : ''
}
/* 紧凑卡片（原版 54–76px）容不下类型行与状态脚注，只保留原来的标题/摘要；
 * 工作室的 roomy 卡与用户主动拉高的卡才显示完整纸面排版。 */
function showCardChrome(n) {
  if (!n) return false
  if (cardDensity.value === 'roomy' || cardDensity.value === 'paper') return (rectOf(n)?.h || 0) >= 92
  return (rectOf(n)?.h || 0) >= 92
}
const digests = computed(() => reading.value ? containerDigests(live.value) : new Map())
function containerSummary(n) {
  if (reading.value) return digests.value.get(n.id)?.summary || ''
  const first = String(n.text || '').split('\n').find((x) => x.trim())
  if (first) return first.trim()
  const s = nodeStats(live.value, n.id)
  if (s.total) return `${s.total} 个事件 · 已完成 ${s.done}/${s.total}`
  const inside = descendantsOf(live.value, n.id).length
  return inside ? `已收纳 ${inside} 个模块` : '还没有内容，进入后继续添加'
}
function containerProgress(n) {
  const s = nodeStats(live.value, n.id)
  return { ...s, pct: s.total ? Math.round((s.done / s.total) * 100) : 0 }
}
/* 顶层展开容器的内容区：迷你卡在这里滚动，连线几何随 scrollOffsets 一起位移。 */
const miniChains = computed(() => {
  const chains = new Map()
  if (!features.value.containers) return chains
  const hosts = new Map()
  for (const n of visNodes.value) {
    // 无手写摘要时，containerDigests 已将链条显示在摘要行。
    if (isMiniBox(n) && !isExpanded(n.id) && n.text?.trim()) hosts.set(n.id, [])
  }
  if (!hosts.size) return chains
  for (const n of live.value) hosts.get(n.parentId)?.push(n)
  for (const [id, children] of hosts) {
    const chain = miniChain(children, containerSizes.value.get(id))
    if (chain.length && chain.map(n => n.title.trim()).join(' → ') !== digests.value.get(id)?.summary) {
      chains.set(id, chain)
    }
  }
  return chains
})
const miniGroups = computed(() => {
  const groups = new Map(miniViews.value)
  for (const item of miniItems.value) {
    if (item.local) continue
    const clipId = item.clipId
    if (!clipId) continue
    if (!groups.has(clipId)) {
      const cardNode = nodeById(clipId)
      const card = cardNode ? rectOf(cardNode) : null
      if (!card) continue
      const top = metrics.value.headH + metrics.value.progressH + metrics.value.padY
      const bottom = metrics.value.footH + metrics.value.padY
      groups.set(clipId, {
        id: clipId,
        rect: {
          x: card.x + metrics.value.miniPad,
          y: card.y + top,
          w: Math.max(80, card.w - metrics.value.miniPad * 2),
          h: Math.max(0, card.h - top - bottom)
        },
        items: []
      })
    }
    groups.get(clipId).items.push(item)
  }
  const out = []
  for (const group of groups.values()) {
    if (group.camera) { out.push(group); continue }
    const bottom = group.items.reduce((m, item) => Math.max(m, item.rect.y + item.rect.h - group.rect.y), 0)
    group.contentH = Math.max(group.rect.h, bottom)
    out.push(group)
  }
  return out
})
const enteringGroupIds = reactive(new Set())
const enteringGroupTimers = new Map()
const leavingGroups = reactive(new Map())
const prefersReducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
function clearMiniTransitions() {
  for (const timer of enteringGroupTimers.values()) clearTimeout(timer)
  enteringGroupTimers.clear()
  enteringGroupIds.clear()
  for (const entry of leavingGroups.values()) clearTimeout(entry.timer)
  leavingGroups.clear()
}
const miniLines = computed(() => miniViews.value.size ? {edges:edges.value, decor:edgeDecor.value} : null)
watch([miniGroups, () => work.work?.id, scopeId, reading, miniLines], ([nextGroups, wId, sId, mode], [oldGroups, oldWId, oldSId, oldMode, oldLines]) => {
  if (mode !== oldMode || wId !== oldWId || sId !== oldSId || prefersReducedMotion()) {
    clearMiniTransitions()
    return
  }
  const nextIds = new Set(nextGroups.map((g) => g.id))
  const oldMap = new Map((oldGroups || []).map((g) => [g.id, g]))
  for (const g of nextGroups) {
    if (oldMap.has(g.id)) continue
    const prevLeaving = leavingGroups.get(g.id)
    if (prevLeaving) {
      clearTimeout(prevLeaving.timer)
      leavingGroups.delete(g.id)
    }
    const prevEnter = enteringGroupTimers.get(g.id)
    if (prevEnter) clearTimeout(prevEnter)
    enteringGroupIds.add(g.id)
    enteringGroupTimers.set(g.id, setTimeout(() => {
      enteringGroupTimers.delete(g.id)
      enteringGroupIds.delete(g.id)
    }, 380))
  }
  for (const [id, oldGroup] of oldMap) {
    if (nextIds.has(id)) continue
    const prevEnter = enteringGroupTimers.get(id)
    if (prevEnter) {
      clearTimeout(prevEnter)
      enteringGroupTimers.delete(id)
    }
    enteringGroupIds.delete(id)
    if (!visNodes.value.some((n) => n.id === id)) continue
    const prevLeaving = leavingGroups.get(id)
    if (prevLeaving) clearTimeout(prevLeaving.timer)
    // 只在离场时提取上一帧的裁剪线和箭头，避免收起瞬间方向标记先消失。
    const lines = oldLines?.edges.filter(e => e.clipId === id) || []
    const heads = []
    if (lines.length) {
      const {clips, fills, heads:points} = oldLines.decor
      clips.forEach((clip, i) => {
        if (clip === id) heads.push({points:points[i], fill:fills[i]})
      })
    }
    leavingGroups.set(id, {
      group: {...oldGroup, lines, heads},
      timer: setTimeout(() => {
        leavingGroups.delete(id)
      }, 190)
    })
  }
})
const renderMiniGroups = computed(() => {
  const out = miniGroups.value.map((g) => ({ ...g, leaving: false, entering: enteringGroupIds.has(g.id) }))
  const activeIds = new Set(out.map((g) => g.id))
  for (const [id, entry] of leavingGroups) {
    if (activeIds.has(id)) continue
    const cardNode = nodeById(id)
    const card = cardNode ? rectOf(cardNode) : null
    let rect = entry.group.rect
    if (card && !entry.group.camera) {
      const top = metrics.value.headH + metrics.value.progressH + metrics.value.padY
      const bottom = metrics.value.footH + metrics.value.padY
      rect = {
        x: card.x + metrics.value.miniPad,
        y: card.y + top,
        w: Math.max(80, card.w - metrics.value.miniPad * 2),
        h: Math.max(0, card.h - top - bottom)
      }
    }
    out.push({ ...entry.group, rect, leaving: true, entering: false })
  }
  return out
})
function miniScrollStyle(group) {
  const pad = group.camera ? 0 : MINI_SCROLL_PAD
  return {
    left: (group.rect.x - pad) + 'px',
    top: group.rect.y + 'px',
    width: (group.rect.w + pad * 2) + 'px',
    height: group.rect.h + 'px'
  }
}
function onMiniScroll(id, e) {
  scrollOffsets.set(id, e.target.scrollTop)
}
const miniScrollEls = new Map()
function setMiniScrollEl(id, el) {
  if (el) {
    if (miniScrollEls.get(id) === el) return
    miniScrollEls.set(id, el)
    scrollOffsets.set(id, el.scrollTop || 0)
  } else {
    miniScrollEls.delete(id)
    scrollOffsets.delete(id)
  }
}
function ensureMiniVisible(id) {
  const item = miniById.value.get(id)
  if (!item?.clipId) return
  const group = miniGroups.value.find((g) => g.id === item.clipId)
  if (group?.camera) {
    if (!item.visible) fitMini(group.id)
    return
  }
  const el = group && miniScrollEls.get(group.id)
  if (!group || !el) return
  const top = item.rect.y - group.rect.y
  const bottom = top + item.rect.h
  let next = el.scrollTop
  if (top < next) next = top
  else if (bottom > next + group.rect.h) next = bottom - group.rect.h
  next = Math.max(0, next)
  if (next !== el.scrollTop) {
    el.scrollTop = next
    scrollOffsets.set(group.id, next)
  }
}
function miniStyle(item, group, idx = 0) {
  const r = item.local || item.rect
  return {
    left: (item.rect.x - group.rect.x + (item.local ? 0 : MINI_SCROLL_PAD)) + 'px',
    top: (item.rect.y - group.rect.y) + 'px',
    width: r.w + 'px',
    height: r.h + 'px',
    scale: item.local ? group.camera.z : undefined,
    '--mini-port-size': item.local ? Math.min(32, Math.max(9, 14 / (zoom.value * group.camera.z))) + 'px' : undefined,
    zIndex: 2 + item.depth,
    '--mini-delay': group.entering ? `${Math.min(idx, 6) * 24}ms` : '0ms',
    ...(item.node.kind === 'container' ? { '--bc': item.node.color || CONTAINER_COLORS[0][0] } : {})
  }
}
function selectMini(n) {
  if (miniById.value.get(n.id)?.local) activeMiniId.value = n.parentId
  work.selOlnodeId = n.id
  selectedEdgeKey.value = null
  drawerId.value = null
}
function onMiniDbl(item, event) {
  const n = item?.node
  if (!n || event?.target?.closest?.('button, input, textarea, .oc-apt')) return
  if (n.kind === 'anchor' && n.refId) { work.navTo('chapters', n.refId); return }
  if (n.kind === 'volume' && n.refId) {
    const first = work.liveChapters.find((c) => c.volumeId === n.refId)
    if (first) work.navTo('chapters', first.id)
    return
  }
  if (item.local && !canEditMini(n)) return
  if (n.kind === 'cite' && !n.refId) { chooseCitation(n); return }
  const hitTitle = Boolean(event?.target?.closest?.('.oc-fit-title, .oc-event-title, .oc-mini-title, h3'))
  const hitBody = Boolean(event?.target?.closest?.('.oc-fit-summary, .oc-event-summary, .oc-mini-body, p'))
  const focus = n.kind === 'container' ? (hitBody ? 'body' : 'title') : (hitTitle ? 'title' : 'body')
  startInlineEdit(n, { focus })
}

// 在捕获阶段先于子卡（包括共用的 OutlineCardText）处理，组字键必须保留原生默认行为。
function onMiniEditKey(e, id) {
  if (editText.value?.id !== id) return
  const action = miniEditAction(e)
  if (!action) return
  e.stopPropagation()
  if (action === 'ime') return
  e.preventDefault()
  if (action === 'cancel') cancelInline()
  else if (action === 'commit' || editText.value.fresh) commitInline()
  else focusInlineField(id, 'body')
}

// 拆窗服务在加载时读取 location。仅在挂载后取锁，避免在内存渲染中初始化桌面服务。
let miniLocked = () => true
onMounted(async () => {
  const {isPopped} = await import('../../../../services/panelwindows.js')
  miniLocked = id => isPopped(work, 'outline', id)
})
function canEditMini(node) {
  return features.value.containers && canMoveCard(node)
}
function canMoveCard(node) {
  return !!work.work && !work.work.deletedAt && !!node && nodeById(node.id) === node &&
    (!node.workId || node.workId === work.work.id) && !work.aiApplying && !ui.readMode &&
    !ui.autosave?.restoring && !work.olBoardReadOnly && !tidyPreview.value &&
    !miniLocked('') && !miniLocked(node.id) && !(node.parentId && miniLocked(node.parentId))
}
function cancelMiniPointer() {
  if (miniDraft.value || (reading.value && isMiniBox(nodeById(resizing.value)))) cancelGesture?.()
}
function onMiniOutside(event) {
  if (quickPanel.value || hand.value) return
  if (miniMenu.value && event.target.closest?.('.n-dropdown-menu')) return
  miniMenu.value = null
  const id = activeMiniId.value
  if (!id || !canvasEl.value || event.target.closest?.('.oc-dock-row,.creation,.oc-placement-surface,.or-mini-controls')) return
  if (!miniContains(miniViewport(id), canvasPt(event))) activeMiniId.value = null
}
function onMiniPan(e, id) {
  if (e.button !== 0 || viewMulti.value) return
  const view = miniViews.value.get(id)
  if (!view) return
  activeMiniId.value = id
  work.selOlnodeId = id
  const start = canvasPt(e)
  const finish = () => { miniDraft.value = null }
  pointerGesture(e, ev => {
    const p = canvasPt(ev)
    miniDraft.value = {id, camera: panMini(view.camera, p.x - start.x, p.y - start.y)}
  }, (_, moved) => {
    if (moved && miniDraft.value) saveMini(id, miniDraft.value.camera)
    finish()
  }, finish)
}
const miniMenuOptions = computed(() => ADD_TOOLS.map(({kind, label}) => {
  if (kind === 'anchor') return {key:'chapters', label:'添加章节', children:anchorMenuOptions.value}
  if (kind === 'volume') return {key:'volumes', label:'添加卷', children:volumeMenuOptions.value}
  return {key:kind, label:kind === 'container' ? '框选创建容器' : '添加' + label}
}))
watch(miniMenu, (menu, _, onCleanup) => {
  if (!menu) return
  const escape = e => {
    if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
    e.stopPropagation()
    e.preventDefault()
    miniMenu.value = null
  }
  window.addEventListener('keydown', escape, true)
  onCleanup(() => window.removeEventListener('keydown', escape, true))
})
onDeactivated(() => { miniMenu.value = null })
function canAddMini(n) {
  return canEditMini(n) && !viewMulti.value && !cancelGesture && !boardDisabled.value &&
    !boardPreview.value && !drawTool.value && !placementDraft.value
}
function openMiniMenu(e, n) {
  const view = miniViews.value.get(n.id)
  const point = canvasPt(e)
  if (!canAddMini(n) || !miniContains(view?.rect, point)) return
  activeMiniId.value = n.id
  miniMenu.value = {id:n.id, view, point, x:e.clientX, y:e.clientY}
}
function chooseMiniModule(key) {
  const menu = miniMenu.value
  miniMenu.value = null
  if (!menu || activeMiniId.value !== menu.id || miniViews.value.get(menu.id) !== menu.view) return
  const n = nodeById(menu.id)
  if (!canAddMini(n)) return
  if (key === 'search-chapters') return openChapters(menu)
  if (key === 'container') return composition.begin(key)
  const linked = key.startsWith('chapter:') || key.startsWith('volume:')
  if (!linked) return addMiniNode(n, menu.point, key)
  const chapter = key.startsWith('chapter:')
  const entries = chapter ? work.liveChapters : work.liveVolumes
  const target = entries.find(row => row.id === key.slice(key.indexOf(':')+1))
  if (target) addMiniNode(n, menu.point, chapter ? 'anchor' : 'volume', target)
  else window.$msg?.warning('关联的章节或卷已不存在，请重新选择')
}
function addMiniEvent(e, n) {
  if (placement.consumePlacementDoubleClick()) return
  addMiniNode(n, canvasPt(e), 'event')
}
function addMiniNode(n, point, kind, target) {
  if (!canAddMini(n) || kind === 'container' || !ADD_TOOLS.some(t => t.kind === kind)) return
  const view = miniViews.value.get(n.id)
  const node = newNodeFields(kind)
  if (target) Object.assign(node, {refId:target.id, title:target.title || ''})
  const pos = miniInsertPosition(view, point, newNodeSize(node), snap)
  if (!pos) return
  const row = work.olnodeAdd(n.id, {...node, ...pos})
  if (!row) return
  if (!view.items.length && !work.canvasPrefs.miniViews?.[n.id]) fitMini(n.id)
  else saveMini(n.id, view.camera)
  // Store 返回的原对象和响应式索引中的对象不同，编辑前重新核对归属及拆窗锁。
  const created = nodeById(row.id)
  if (!created || created.parentId !== n.id) return
  selectMini(created)
  if (!canEditMini(created)) return
  if (kind === 'cite') chooseCitation(created)
  else if (!target) startInlineEdit(created, {focus:kind === 'textbox' ? 'body' : 'title', fresh:true})
}
function dragMiniChild(e, item) {
  const {node, local, clipId} = item
  const view = miniViews.value.get(clipId)
  activeMiniId.value = clipId
  if (node.pin || !view || !canEditMini(node)) return
  const start = canvasPt(e)
  // 拖动时固定自适应相机，否则边界会追随被拖动的卡片，松手时还会重新居中。
  const finish = () => {
    dragPos.delete(node.id)
    miniDraft.value = null
  }
  pointerGesture(e, ev => {
    const pos = miniMovePosition(item, view.camera, start, canvasPt(ev), snap)
    if (!pos) return
    miniDraft.value = {id:clipId, camera:view.camera}
    dragPos.set(node.id, pos)
  }, (ev, moved) => {
    const pos = dragPos.get(node.id)
    if (moved && pos && canEditMini(node) && !node.pin && node.parentId === clipId &&
        miniContains(miniViewport(clipId), canvasPt(ev)) && (pos.x !== local.x || pos.y !== local.y)) {
      work.olnodePushUndo(true)
      work.olnodeSetCanvas(node.id, pos.x, pos.y)
      saveMini(clipId, view.camera)
    }
    finish()
  }, finish)
}

/* ---------- 容器内迷你卡拖动（v1.1.8）：容器内重排 / 拖出回当前层 / 拖入其它容器 ----------
 * 迷你卡位于滚动内容区里，拖影挂到画布内层，拖出容器时不会被内容区裁剪。 */
const miniDrag = ref(null)
function miniDropTarget(node, pt) {
  const desc = new Set(work.olnodeDescendants(node.id).map((d) => d.id))
  let best = null
  for (const id of containerIds.value) {
    if (id === node.id || desc.has(id)) continue
    const c = nodeById(id)
    const r = c ? rectOf(c) : null
    if (!r || !miniHit(id, pt)) continue
    if (pt.x < r.x || pt.x > r.x + r.w || pt.y < r.y || pt.y > r.y + r.h) continue
    const area = r.w * r.h
    if (!best || area < best.area) best = { id, area }
  }
  return best
}
function miniLayerRects(excludeId) {
  const out = []
  for (const n of visNodes.value) if (n.id !== excludeId) { const r = rectOf(n); if (r) out.push(r) }
  for (const it of miniItems.value) if (it.node.id !== excludeId) { const r = rectOf(it.node); if (r) out.push(r) }
  return out
}
/* 落点坐标：回到当前层时按鼠标落点放置；移入其它容器时按该容器既有子模块范围追加。 */
function miniPlacement(node, targetParentId, dropPoint) {
  const size = effSize(node, cardDensity.value)
  if (dropPoint && miniContains(miniViewport(targetParentId), dropPoint)) {
    const p = miniLocalPoint(targetParentId, dropPoint)
    return {x:snap(p.x - size.w/2), y:snap(p.y - size.h/2)}
  }
  if ((targetParentId || null) === scopeId.value && dropPoint) {
    /* 拖出容器时以落点为中心放置（只做真实重叠避让，不做大间距平移——
     * 旧口径 24px 余量会把卡片推离鼠标几百像素）。 */
    const start = { x: snap(dropPoint.x - size.w / 2), y: snap(dropPoint.y - size.h / 2) }
    const occupied = miniLayerRects(node.id)
    const clash = occupied.some((r) => start.x < r.x + r.w && start.x + size.w > r.x && start.y < r.y + r.h && start.y + size.h > r.y)
    const spot = clash ? freeSpotFor(occupied, size, start.x, start.y) : start
    return { x: Math.round(spot.x), y: Math.round(spot.y) }
  }
  const kids = work.olnodeChildren(targetParentId).filter((k) => k.id !== node.id)
  const rects = kids.map((k) => ({ x: Number(k.canvasX) || 0, y: Number(k.canvasY) || 0, ...effSize(k, cardDensity.value) }))
  const startX = rects.length ? Math.min(...rects.map((r) => r.x)) : 40
  const startY = rects.length ? Math.max(...rects.map((r) => r.y + r.h)) + 40 : 40
  const spot = freeSpotFor(rects, size, startX, startY)
  return { x: Math.round(spot.x), y: Math.round(spot.y) }
}
/* 容器内重排：按落点命中最近的兄弟卡，插到它前面（第一位则用 beforeId）。 */
function reorderMini(node, parentId, dropPoint) {
  const sibs = work.olnodeChildren(parentId)
    .filter((s) => s.id !== node.id)
    .map((s) => ({ s, r: rectOf(s) }))
    .filter((x) => x.r)
    .sort((a, b) => a.r.y - b.r.y || a.r.x - b.r.x)
  if (!sibs.length) return
  let anchor = null
  for (const it of sibs) {
    if (dropPoint.y < it.r.y) break
    if (dropPoint.y > it.r.y + it.r.h) { anchor = it.s.id; continue }
    if (dropPoint.x > it.r.x + it.r.w / 2) anchor = it.s.id
    break
  }
  if (anchor) work.olnodeMoveTo(node.id, parentId, anchor)
  else work.olnodeMoveTo(node.id, parentId, null, sibs[0].s.id)
}
function moveMiniTo(node, targetParentId, dropPoint) {
  const from = node.parentId || null
  const to = targetParentId || null
  if (to === from) {
    /* 同一容器内的自由落点不改变父级，仅按落点重排。 */
    if (dropPoint) { const p = miniPlacement(node, to, dropPoint); if (p) work.olnodeSetCanvas(node.id, p.x, p.y) }
    return
  }
  if (!work.olnodeMoveTo(node.id, to)) return
  const p = miniPlacement(node, to, dropPoint)
  if (p) work.olnodeSetCanvas(node.id, p.x, p.y)
  work.selOlnodeId = node.id
  if (to) {
    flashIds.add(to)
    setTimeout(() => flashIds.delete(to), 1600)
    window.$msg?.success(`已归入「${labelOf(nodeById(to))}」`)
  } else {
    window.$msg?.success('已移出容器')
  }
}
function applyMiniDrop(node, item, drop) {
  const parentId = node.parentId || null
  const hit = miniDropTarget(node, drop)
  if (hit) {
    if (hit.id === parentId) reorderMini(node, parentId, drop)
    else moveMiniTo(node, hit.id, miniViewport(hit.id) ? drop : null)
    return
  }
  const clip = item.clipId && nodeById(item.clipId)
  const clipRect = clip ? rectOf(clip) : null
  const insideClip = clipRect && drop.x >= clipRect.x && drop.x <= clipRect.x + clipRect.w && drop.y >= clipRect.y && drop.y <= clipRect.y + clipRect.h
  if (parentId && !insideClip) {
    /* 拖出整块展开容器 → 回到当前层（落点即新位置）。 */
    moveMiniTo(node, scopeId.value, drop)
    return
  }
  if (parentId && clip && parentId !== clip.id) {
    /* 拖出嵌套迷你容器、但仍在外层容器内 → 上移一层。 */
    moveMiniTo(node, nodeById(parentId)?.parentId || scopeId.value, null)
    return
  }
  reorderMini(node, parentId, drop)
}
function onMiniDown(e, item) {
  if (e.button !== 0) return
  /* 多选模式下点击用于勾选，不启动拖动。 */
  if (viewMulti.value) return
  /* 按钮/输入框/拖线锚点或当前卡片正在编辑时，不启动拖动。 */
  if (editText.value && editText.value.id === item.node.id) return
  if (e.target.closest?.('button, input, textarea, a, .oc-apt')) return
  const n = item.node
  const r = rectOf(n)
  if (!r) return
  e.stopPropagation()
  e.preventDefault()
  work.selOlnodeId = n.id
  selectedEdgeKey.value = null
  drawerId.value = null
  const start = { mx: e.clientX, my: e.clientY }
  if (item.local) return dragMiniChild(e, item)
  miniDrag.value = { id: n.id, node: n, w: r.w, h: r.h, ghostX: r.x, ghostY: r.y, moved: false, targetId: null }
  const state = miniDrag.value
  pointerGesture(e, (ev) => {
    state.ghostX = r.x + (ev.clientX - start.mx) / zoom.value
    state.ghostY = r.y + (ev.clientY - start.my) / zoom.value
    state.moved = true
    const hit = miniDropTarget(n, { x: state.ghostX + r.w / 2, y: state.ghostY + r.h / 2 })
    state.targetId = hit?.id || null
  }, (ev, moved) => {
    const drop = { x: state.ghostX + r.w / 2, y: state.ghostY + r.h / 2 }
    miniDrag.value = null
    /* 松手在画布外（侧栏/工具栏）视为取消，避免模块落到视口外的坐标。 */
    const box = canvasEl.value?.getBoundingClientRect()
    const outside = box && (ev.clientX < box.left || ev.clientX > box.right || ev.clientY < box.top || ev.clientY > box.bottom)
    if (moved && !outside) applyMiniDrop(n, item, drop)
  }, () => { miniDrag.value = null })
}
function patchGroup(field, value) {
  const edge = selectedEdge.value
  if (!edge?.group) return
  const changes=edge.relations.filter(({rel})=>rel[field]!==value)
  if (!changes.length || changes.some(({owner})=>!work.olnodeCanWrite(owner.id))) return
  work.olnodePushUndo(true)
  for (const { owner, rel } of changes) work.olnodeRelPatchAny(owner.id, rel.id, { [field]: value })
  nextTick(() => {
    const first = edge.relations[0]?.rel.id
    const group = edges.value.find((e) => e.relations?.some((r) => r.rel.id === first))
    selectedEdgeKey.value = group?.key || null
  })
}
function revealRelationEndpoint(id) {
  groupDetailsOpen.value = false
  revealNode(id)
}
function editDrawerNode(patch, nodeId = drawerNode.value?.id) {
  const n = nodeById(nodeId)
  if (!n || n.deletedAt || inlineBlocked() || !canMoveCard(n)) return
  if (patch.body!=null && n.html!=null) return longEditor?.open(n.id)
  work.olnodePushUndo()
  if (patch.title != null) work.olnodeSetTitle(n.id, patch.title)
  if (patch.body != null) work.olnodeSetRich(n.id, patch.body, null)
  if (patch.chapter != null) work.olnodeSetChapter(n.id, patch.chapter)
  if (patch.shape != null) work.olnodeSetShape(n.id, patch.shape)
  if (patch.status != null) work.olnodeSetStatus(n.id, patch.status)
  if (patch.color != null) work.olnodeSetColor(n.id, patch.color)
}
const onDrawerTitle = (v) => editDrawerNode({ title: v })
const onDrawerBody = (v) => editDrawerNode({ body: v })
function onDetailEdit(change) {
  if (change.field === 'title' || change.field === 'body') editDrawerNode({[change.field]:change.value}, change.id)
}
const onDrawerChapter = (v) => editDrawerNode({ chapter: v })
const onDrawerShape = (v) => editDrawerNode({ shape: v })
const onDrawerStatus = (v) => editDrawerNode({ status: v })
const onDrawerColor = (v) => editDrawerNode({ color: v })
function onDrawerEnter() {
  const n = drawerNode.value
  if (n?.kind === 'container') focusScope(n.id, { animate: true })
}
function onDrawerToggle() {
  if (drawerNode.value?.kind === 'container') toggleInline(drawerNode.value.id)
}
function onDrawerMoveOut() {
  moveOutOneLevel(drawerNode.value)
}
function moveOutOneLevel(n) {
  if (!n || !n.parentId) return
  const parent = nodeById(n.parentId)
  if (!canMoveCard(n) || !work.olnodeMoveUpOne(n.id)) return
  revealNode(n.id, { openDrawer: true })
  window.$msg?.success(`已移出「${parent?.title || '容器'}」`)
}
function onDrawerRemove() {
  if (drawerNode.value) onRemove(drawerNode.value)
}
function onDrawerInlineEdit() {
  if (drawerNode.value) startInlineEdit(drawerNode.value)
}
const sats = computed(() => {
  const out = []
  for (const n of visNodes.value) {
    if (!['event', 'note', 'anchor', 'container', 'textbox'].includes(n.kind)) continue
    const p = posOf(n)
    const s = sizeOf(n)
    parseTokens(n.text || '').forEach((t, i) => {
      out.push({
        key: n.id + ':' + t.start,
        x: p.x + 2,
        y: p.y + s.h + 6 + i * 26,
        display: t.display || t.title,
        title: t.title,
        resolved: findByTitle(t.title)
      })
    })
  }
  return out
})
const bounds = computed(() => {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  const eat = (r) => {
    if (!r) return
    x0 = Math.min(x0, r.x)
    y0 = Math.min(y0, r.y)
    x1 = Math.max(x1, r.x + r.w)
    y1 = Math.max(y1, r.y + r.h)
  }
  for (const rect of boardData.bounds.value) eat(rect)
  for (const row of projectedSketches.value) eat(sketchBounds(row))
  for (const n of visNodes.value) eat(rectOf(n))
  for (const item of miniItems.value) if (!item.local) eat(rectOf(item.node) || item.rect)
  for (const s of sats.value) eat({ x: s.x, y: s.y, w: 150, h: 22 })
  if (x0 === Infinity) return { x: 0, y: 0, w: 600, h: 400 }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
})
/* 连线层视口：模块可拖到原点左侧/上方（负坐标），包围盒向左/上收缩时
 * 若视口仍从 (0,0) 起算会裁掉连线——改为覆盖负象限并四周留余量 */
const svgBox = computed(() => {
  const b = bounds.value
  const x0 = Math.min(0, b.x - 400)
  const y0 = Math.min(0, b.y - 400)
  const x1 = Math.max(2400, b.x + b.w + 400)
  const y1 = Math.max(1600, b.y + b.h + 400)
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
})

/* ---------- 落位 / 视图 ---------- */
function applyPositions(map) {
  for (const [id, p] of map) work.olnodeSetCanvas(id, p.x, p.y)
}
/* 分层相机：按当前层包围盒适配；首屏给 74% 可读下限，过宽时靠左展示开头。 */
function fitLayer(readable = false, selection = null) {
  const el = canvasEl.value
  if (!el) return
  const b = selection || bounds.value
  const vw = el.clientWidth
  const vh = el.clientHeight
  if (!vw || !vh) return
  const cap = readable && vw < 760 ? 1.0 : 1.06
  const padX = 48
  const padTop = 44
  const padBottom = 58
  const fit = Math.min(cap, (vw - padX * 2) / Math.max(b.w, 1), (vh - padTop - padBottom) / Math.max(b.h, 1))
  let z = Math.min(cap, Math.max(readable ? 0.74 : 0.3, fit))
  z = Math.max(0.3, Math.min(2.2, z))
  zoom.value = z
  const contentW = b.w * z
  const contentH = b.h * z
  tx.value = contentW <= vw - padX * 2 ? (vw - contentW) / 2 - b.x * z : padX - b.x * z
  ty.value = contentH <= vh - padTop - padBottom ? (vh - contentH) / 2 - b.y * z : padTop - b.y * z
}
function fitView() {
  fitLayer(false)
}
function cancelTidy() {
  const preview = tidyPreview.value
  tidyPreview.value = null
  if (preview && preview.workId === work.work?.id && preview.scope === scopeId.value) {
    tx.value = preview.tx
    ty.value = preview.ty
    zoom.value = preview.zoom
  }
}
function commitTidy() {
  const preview = tidyPreview.value
  if (!preview || work.aiApplying || preview.scope !== scopeId.value || preview.workId !== work.work?.id) return cancelTidy()
  if (preview.before !== tidySignature()) {
    cancelTidy()
    return window.$msg?.warning('大纲已变化，请重新预览整理')
  }
  tidyPreview.value = null
  if ([...preview.positions.keys()].some(id=>!canMoveCard(nodeById(id)))) {
    tidyPreview.value=preview
    return cancelTidy()
  }
  work.olnodePushUndo(true)
  applyPositions(preview.positions)
}
function tidySignature() {
  return JSON.stringify(visNodes.value.map(n => [n.id,n.parentId,n.pin,n.canvasX,n.canvasY,n.w,n.h,n.sortOrder]))
}
function tidyAll() {
  if (tidyPreview.value || inlineBlocked() || cancelGesture || boardPreview.value || drawTool.value) return
  const width = Math.max(900, (canvasEl.value?.clientWidth || 1200) / Math.max(0.6, zoom.value) - 80)
  if (reading.value) {
    const movable = new Set(visNodes.value.filter(n=>canMoveCard(n) && (!viewMulti.value || picked.has(n.id))).map(n=>n.id))
    if (!movable.size) return window.$msg?.info('当前范围没有可整理的模块')
    const positions = planTidy(live.value,scopeId.value,n=>containerSizes.value.get(n.id)||sizeOf(n),
      width,movable,packLayer,rawPosition)
    if (!positions.size) return window.$msg?.info('当前范围无需整理')
    placement.cancel()
    tidyPreview.value = {positions, workId:work.work.id, scope:scopeId.value, before:tidySignature(),
      tx:tx.value,ty:ty.value,zoom:zoom.value}
    nextTick(() => {if (tidyPreview.value) fitView()})
    return
  }
  const packed = packLayer(live.value, scopeId.value, (n) => (
    n.kind === 'container' ? containerCardSize(live.value, n, expandedSet.value, undefined, reading.value) : effSize(n, cardDensity.value)
  ), { maxWidth: width })
  if (!packed.positions.size) return
  work.olnodePushUndo(true)
  applyPositions(packed.positions)
  dragPos.clear()
  nextTick(() => fitView())
}
defineExpose({ tidyAll, activeMiniId, miniViewport, miniLocalPoint, fitMini })
function setPref(k, v) {
  work.canvasPrefs[k] = v
  work.saveCanvasPrefs()
}
const edgeWidthModel = computed({
  get: () => work.canvasPrefs.edgeWidth || 1.8,
  set: (v) => setPref('edgeWidth', v)
})
const arrowSizeModel = computed({
  get: () => work.canvasPrefs.arrowSize || 1,
  set: (v) => setPref('arrowSize', v)
})
function snap(v) {
  const step = reading.value ? GRID_STEP : 16
  return work.canvasPrefs.snap ? Math.round(v / step) * step : Math.round(v)
}
function canvasPt(e) {
  const r = canvasEl.value.getBoundingClientRect()
  return { x: (e.clientX - r.left - tx.value) / zoom.value, y: (e.clientY - r.top - ty.value) / zoom.value }
}
function hitConnTarget(pt, exclude = new Set()) {
  // 拖线目标优先命中子模块（事件/便签/引用卡/锚点/卷），其次无子模块的容器；迷你卡也是可连接目标。
  const nodes = [...visNodes.value, ...miniItems.value.map((i) => i.node)].reverse()
  for (const n of nodes) {
    if (exclude.has(n.id) || n.kind === 'container' || !miniHit(n.id, pt)) continue
    const r = rectOf(n)
    if (r && pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h) return n
  }
  for (const n of nodes) {
    if (exclude.has(n.id) || !miniHit(n.id, pt)) continue
    const r = rectOf(n)
    if (r && pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h) return n
  }
  return null
}

/* ---------- 层级导航 / 相机 / 就地展开 ---------- */
const scopeCrumbsList = computed(() => scopeCrumbs(live.value, scopeId.value))
const scopeStatsData = computed(() => scopeStats(live.value, scopeId.value))
const scopeTitle = computed(() => (scopeId.value ? (nodeById(scopeId.value)?.title || '容器') : '全书情节'))
const scopeParent = computed(() => (scopeId.value ? (nodeById(scopeId.value)?.parentId || null) : null))
const scopeColor = computed(() => {
  const n = scopeId.value ? nodeById(scopeId.value) : null
  return n?.color || '#6e8c79'
})
const scopeKey = (id) => id || 'root'
// 只在作者请求预览时投影当前层，使用现有路由和小画布裁剪框，不重新编排或展开任何节点。
function openCanvasExport() {
  if (quickPanel.value || frameBlocked()) return
  placement.cancel()
  const owner=work.work, scope=scopeId.value, viewport=viewportSize()
  const view=frameAt(owner.id,scope,{tx:tx.value,ty:ty.value,zoom:zoom.value},viewport)
  if (!view) return
  const clips=new Map(miniGroups.value.map(g=>[g.id,g.rect]))
  const flatten=(node,clipId=null)=>{
    const expanded=node.kind==='container' && isExpanded(node.id)
    return {id:node.id,kind:node.kind,shape:node.shape,color:node.color,expanded,
      rect:rectOf(node),clipId,clip:clips.get(clipId),cover:coverOf(node),title:labelOf(node),
        summary:visibleCardSummary(node,expanded,{container:containerSummary,card:cardSummary,plain:plainText,sub:subOf})}
  }
  const nodes=[...visNodes.value.map(n=>flatten(n)),...miniItems.value.map(m=>flatten(m.node,m.clipId))]
  const groups=new Map(edges.value.map(e=>[e.key,{
    fromId:e.fromId,toId:e.toId,clip:clips.get(e.clipId),heads:[],junctions:[],
    a:e.a,b:e.b,pts:e.pts,c1:e.c1,c2:e.c2,d:e.dTrim||e.d,mid:e.mid,label:e.label,
    color:e.color,width:relEdgeWidth(e.rel),dashed:e.dashed,blocked:e.status==='blocked'
  }]))
  const decor=edgeDecor.value
  decor.origins.forEach((edge,i)=>groups.get(edge.key)?.heads.push(decor.heads[i]))
  for (const j of junctionItems.value) groups.get(j.edgeKey)?.junctions.push(j)
  const folded=new Set(foldedBands.value)
  const blocks=[
    ...areaProjection.value.areas.map(a=>({rect:a.frame,title:a.title})),
    ...boardData.bands.value.map(b=>({rect:visibleBandRect(b,folded.has(b.id)),title:b.title,color:b.style?.stroke})),
    ...boardData.cells.value.pins.map(p=>({rect:p,title:String(p.members.length),pin:true}))
  ]
  const selected=viewMulti.value?[...picked]:[work.selOlnodeId]
  const selection=new Set(selected.filter(id=>id && scene.value.visibleIds.has(id)))
  const request={
    mode:'export',title:owner.title+'-'+scopeTitle.value,
    current:()=>work.work===owner && scopeId.value===scope && quickPanel.value===request,
    scene:{view,viewport,nodes,blocks,edges:[...groups.values()],selection,
      proxies:[...scene.value.proxies.keys()],frames:frames.saved.filter(f=>f.scopeId===scope),
      multi:viewMulti.value,dark:document.body.dataset.nsPanelTheme!=='light',
      dots:dotsVisible.value,sketches:projectedSketches.value,hasImages:nodes.some(n=>n.cover)}
  }
  quickPanel.value=request
}
let navigationRevision = 0
function frameBlocked() {
  return !canvasEl.value || !work.work || work.aiApplying || ui.autosave?.restoring ||
    !!(editText.value || editTitle.value || longEditor?.active.value || branchDropMenu.value ||
       cancelGesture || boardPreview.value || tidyPreview.value || drawTool.value || connecting.value)
}
const frames = useOutlineFrames({
  work,uid,nodeById,blocked:frameBlocked,warn:message=>window.$msg?.warning(message),
  capture:()=>frameAt(work.work?.id,scopeId.value,{tx:tx.value,ty:ty.value,zoom:zoom.value},viewportSize()),
  visit:frame=>{
    placement.cancel()
    searchOpen.value=false
    if (frame.scopeId !== scopeId.value) focusScope(frame.scopeId,{animate:false,record:false})
    // 取景框指定相机优先于该层上次访问时的相机和未完成的搜索定位。
    navigationRevision++
    const camera=frameCamera(frame,viewportSize())
    zoom.value=camera.zoom
    tx.value=camera.tx
    ty.value=camera.ty
    saveCamera()
  }
})

function saveCamera(id = scopeId.value) {
  if (!work.canvasPrefs.cameras) work.canvasPrefs.cameras = {}
  work.canvasPrefs.cameras[scopeKey(id)] = { zoom: zoom.value, tx: tx.value, ty: ty.value }
  work.saveCanvasPrefs()
}
function restoreCamera(id) {
  const c = work.canvasPrefs.cameras?.[scopeKey(id)]
  if (!c || !Number.isFinite(c.zoom)) return false
  zoom.value = Math.max(0.3, Math.min(2.2, c.zoom))
  tx.value = Number(c.tx) || 0
  ty.value = Number(c.ty) || 0
  return true
}

function animateScope(direction, fromRect, color) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const stage = canvasEl.value
  if (!stage) return
  const b = stage.getBoundingClientRect()
  const r = fromRect || { x: b.x + b.width * .3, y: b.y + b.height * .28, width: b.width * .4, height: b.height * .4 }
  const portal = document.createElement('div')
  portal.className = 'oc-scope-portal'
  portal.setAttribute('aria-hidden', 'true')
  portal.style.cssText = `left:${r.x}px;top:${r.y}px;width:${r.width}px;height:${r.height}px;--portal-color:${color || '#6e8c79'}`
  document.body.append(portal)
  const target = { x: b.x + 6, y: b.y + 6, width: b.width - 12, height: b.height - 12 }
  const transform = `translate(${target.x - r.x}px,${target.y - r.y}px) scale(${target.width / Math.max(r.width, 1)},${target.height / Math.max(r.height, 1)})`
  const frames = direction === 'return'
    ? [{ transform, opacity: .55 }, { transform: 'none', opacity: 0 }]
    : [{ transform: 'none', opacity: .82 }, { transform, opacity: .42, offset: .72 }, { transform, opacity: 0 }]
  const anim = portal.animate(frames, { duration: direction === 'return' ? 300 : 420, easing: 'cubic-bezier(.2,.75,.2,1)', fill: 'both' })
  anim.finished.finally(() => portal.remove())
}

function focusScope(id, { animate = true, restore = true, record = true } = {}) {
  const target = id || null
  if (target && !live.value.some((n) => n.id === target && n.kind === 'container')) return
  if (target === scopeId.value) return
  if (reading.value && record) frames.remember()
  const revision=++navigationRevision, owner=work.work?.id
  const sourceEl = target ? canvasEl.value?.querySelector(`[data-node-id="${target}"]`) : null
  const sourceRect = sourceEl?.getBoundingClientRect()
  const direction = target && scopePathIds(live.value, target).length > scopePathIds(live.value, scopeId.value).length ? 'enter' : 'return'
  saveCamera(scopeId.value)
  work.canvasPrefs.scopeId = target
  work.saveCanvasPrefs()
  work.selOlnodeId = null
  selectedEdgeKey.value = null
  flowMode.value = 'idle'
  viewMulti.value = false
  picked.clear()
  drawerId.value = null
  closeFloaters()
  nextTick(() => {
    if (revision!==navigationRevision || owner!==work.work?.id || scopeId.value!==target) return
    const restored = restore ? restoreCamera(target) : false
    if (!restored) fitLayer(true)
    if (animate) animateScope(direction, sourceRect, scopeColor.value)
  })
}

function goBack() {
  focusScope(scopeParent.value, { animate: true })
}

function revealNode(id, { openDrawer = false } = {}) {
  const n = nodeById(id)
  if (!n) return
  if (reading.value) frames.remember()
  composition.reveal(id)
  const parent = n.parentId || null
  if (parent !== scopeId.value) {
    focusScope(parent, { animate: false, record:false })
  } else navigationRevision++
  const revision = navigationRevision, owner=work.work?.id
  nextTick(() => requestAnimationFrame(() => {
    if (revision!==navigationRevision || owner!==work.work?.id || !nodeById(id)) return
    work.selOlnodeId = id
    if (openDrawer) drawerId.value = id
    ensureMiniVisible(id)
    const r = rectOf(n)
    if (r) centerOn(r.x + r.w / 2, r.y + r.h / 2)
    flashIds.add(id)
    setTimeout(() => flashIds.delete(id), 1600)
  }))
}

function setExpanded(id, open) {
  const list = Array.isArray(work.canvasPrefs.expanded) ? work.canvasPrefs.expanded : []
  const set = new Set(list.filter((x) => x !== id))
  if (open) set.add(id)
  work.canvasPrefs.expanded = [...set]
  work.saveCanvasPrefs()
}

function topLevelAncestor(id) {
  let cur = nodeById(id)
  const seen = new Set()
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id)
    if ((cur.parentId || null) === scopeId.value) return cur.id
    cur = cur.parentId ? nodeById(cur.parentId) : null
  }
  return null
}

function collisionShift(anchorId, before, after) {
  const delta = after.h - before.h
  if (delta <= 0) return []
  const moved = []
  const left = Math.min(before.x, after.x)
  const right = Math.max(before.x + before.w, after.x + after.w)
  for (const sib of visNodes.value) {
    if (sib.id === anchorId) continue
    const r = rectOf(sib)
    if (!r) continue
    const overlapsX = r.x < right + 10 && left < r.x + r.w + 10
    if (!overlapsX) continue
    if (r.y < before.y + before.h - 8) continue
    moved.push(sib.id)
  }
  if (!moved.length) return []
  work.olnodePushUndo(true)
  for (const id of moved) {
    const n = nodeById(id)
    if (n) work.olnodeSetCanvas(id, n.canvasX ?? 0, (n.canvasY ?? 0) + delta)
  }
  nextTick(() => {
    for (const id of moved) {
      canvasEl.value?.querySelector(`[data-node-id="${id}"]`)?.animate(
        [{ transform: `translateY(${-delta}px)` }, { transform: 'none' }],
        { duration: 220, easing: 'cubic-bezier(.2,.7,.2,1)' }
      )
    }
  })
  return moved
}

function toggleInline(id) {
  const n = nodeById(id)
  if (!n || n.kind !== 'container') return
  const nextOpen = !isExpanded(id)
  if (reading.value) return setExpanded(id,nextOpen)
  const anchorId = topLevelAncestor(id) || id
  const anchor = nodeById(anchorId)
  const before = anchor ? { ...posOf(anchor), ...containerCardSize(live.value, anchor, expandedSet.value, undefined, reading.value) } : null
  work.olnodeClearSize(id)
  setExpanded(id, nextOpen)
  nextTick(() => {
    const after = anchor ? { ...posOf(anchor), ...containerCardSize(live.value, anchor, expandedSet.value, undefined, reading.value) } : null
    if (before && after) collisionShift(anchorId, before, after)
    nextTick(() => fitIfTinyDelta(after, before))
  })
}
function fitIfTinyDelta(after, before) {
  if (!after || !before) return
  /* 展开不主动改变相机；只有内容已超出视口下沿时才轻微下移，保持上下文。 */
  const el = canvasEl.value
  if (!el) return
  const bottom = ty.value + (after.y + after.h) * zoom.value
  if (bottom > el.clientHeight - 24 && before.h < after.h) {
    ty.value -= Math.min(160, (bottom - el.clientHeight + 40)) * .42
  }
}

function scopeSubtreeNodes() {
  return scopeId.value ? descendantsOf(live.value, scopeId.value) : live.value.slice()
}
function expandAllDeep() {
  const ids = scopeSubtreeNodes().filter((n) => n.kind === 'container' && (kidsOf(n).length || (reading.value && isMiniBox(n)))).map((n) => n.id)
  if (!ids.length) return
  const list = new Set(work.canvasPrefs.expanded || [])
  for (const id of ids) {
    if (!reading.value) work.olnodeClearSize(id)
    list.add(id)
  }
  work.canvasPrefs.expanded = [...list]
  work.saveCanvasPrefs()
  nextTick(() => fitLayer(false))
}
function collapseAllDeep() {
  const ids = new Set(scopeSubtreeNodes().filter((n) => n.kind === 'container').map((n) => n.id))
  if (!ids.size) return
  const list = new Set(work.canvasPrefs.expanded || [])
  for (const id of ids) {
    if (!reading.value) work.olnodeClearSize(id)
    list.delete(id)
  }
  work.canvasPrefs.expanded = [...list]
  work.saveCanvasPrefs()
  nextTick(() => fitLayer(false))
}
function overview() {
  const list = new Set(work.canvasPrefs.expanded || [])
  for (const n of visNodes.value) {
    if (n.kind === 'container') {
      if (!reading.value) work.olnodeClearSize(n.id)
      list.delete(n.id)
    }
  }
  work.canvasPrefs.expanded = [...list]
  work.saveCanvasPrefs()
  nextTick(() => fitLayer(false))
}

/* ---------- 节点拖动（容器连带后代；落点几何归组） ---------- */
function onNodeDown(e, n) {
  if (e.button !== 0) return
  if (editText.value && editText.value.id === n.id) return
  if (e.target.closest('button, input, textarea, a, .oc-apt, .oc-mini, .oc-rs')) return
  if (viewMulti.value) {
    e.stopPropagation()
    if ((n.parentId || null) === scopeId.value) {
      if (reading.value) arrange.start(e,n)
      else togglePick(n.id)
    }
    return
  }
  e.stopPropagation()
  selectedEdgeKey.value=null;flowMode.value='idle'
  work.selOlnodeId = n.id
  closeFloaters()
  if (!canMoveCard(n) || boardPreview.value) return
  // 自由小画布的子项使用单独的坐标系，移动外框不能再平移一遍子项。
  const group = reading.value && isMiniBox(n) ? [n] : translationGroup(live.value,n)
  draggingId.value = n.id
  const start = { mx: e.clientX, my: e.clientY, origins: group.map(g => ({ id:g.id, ...(rawPosition(g) || {x:0,y:0}) })) }
  let magnet
  const finish=()=>{dragPos.clear();draggingId.value=null;frozenOffsets.value=null;composition.previewDrop(null);snapGuides.value=[]}
  pointerGesture(e,ev=>{
    if (reading.value && !frozenOffsets.value) frozenOffsets.value = layerLayout.value.offsets
    const dx=(ev.clientX-start.mx)/zoom.value,dy=(ev.clientY-start.my)/zoom.value
    if (reading.value) {
      magnet ||= arrange.magnetic(rectOf(n),new Set([n.id]))
      const move=magnet(dx,dy)
      for(const o of start.origins) dragPos.set(o.id,{x:o.x+move.dx,y:o.y+move.dy})
    } else {
      for(const o of start.origins) dragPos.set(o.id,{x:snap(o.x+dx),y:snap(o.y+dy)})
    }
    composition.previewDrop(n,rectOf(n),ev.altKey || (n.kind!=='container' && !!landingContainer(n)))
  },(ev,moved)=>{
    if(moved) {
      if (!group.every(canMoveCard) || (n.parentId||null)!==scopeId.value) return finish()
      // 判定归属和下钻使用指针最后一帧的显示坐标，再消去临时让位量。
      const dropRect = rectOf(n)
      const landed = n.kind!=='container' && landingContainer(n)
      if (landed && !canMoveCard(landed)) return finish()
      const frozen = frozenOffsets.value?.get(n.id)
      frozenOffsets.value = null
      if (frozen && dragPos.has(n.id)) {
        const final = layerLayout.value.offsets.get(n.id)
        const raw = dragPos.get(n.id)
        const target = settleDrag(raw, frozen, final)
        for (const o of start.origins) {
          const stored = dragPos.get(o.id)
          if (stored) dragPos.set(o.id, {x:stored.x+target.x-raw.x,y:stored.y+target.y-raw.y})
        }
      }
      if (features.value.containers && landed) {
        if (!composition.dropInside(n,landed,dropRect)) return finish()
      } else {
        const updated = composition.membership(n,dropRect,ev.altKey)
        if (updated !== boardData.current.value) {
          const nodePatch = start.origins.flatMap(({id})=>{
            const p=dragPos.get(id)
            return p ? [{id,canvasX:p.x,canvasY:p.y}] : []
          })
          if (!composition.commit({board:updated,nodePatch})) return finish()
        } else {
          work.olnodePushUndo(true)
          for(const o of start.origins) {
            const p=dragPos.get(o.id)
            if(p) work.olnodeSetCanvas(o.id,p.x,p.y)
          }
          if(landed) work.olnodeMoveTo(n.id,landed.id,null,null,{recordUndo:false})
        }
      }
      if (landed) {
        flashIds.add(landed.id)
        setTimeout(()=>flashIds.delete(landed.id),1600)
        window.$msg?.success('已归入「'+(landed.title || '容器')+'」，可就地展开或进入编辑')
      }
    }
    finish()
  },finish)
}
/* 拖入即归组：落点中心命中当前层的容器卡 → 改父。
 * 分层视图里“拖出容器”不再自动回根——子节点只在容器内部可见，移出请走抽屉/右键「移出上一层」。 */
function landingContainer(n) {
  const p = posOf(n)
  if (!p) return
  const cx = p.x + sizeOf(n).w / 2
  const cy = p.y + sizeOf(n).h / 2
  const desc = new Set(work.olnodeDescendants(n.id).map((d) => d.id))
  const curParent = n.parentId || null
  const inBox = (box) => box && cx >= box.x && cx <= box.x + box.w && cy >= box.y && cy <= box.y + box.h
  let landed = null
  for (const c of [...visNodes.value].reverse()) {
    if (c.kind !== 'container' || c.id === n.id || desc.has(c.id)) continue
    if (inBox(rectOf(c))) {
      landed = c
      break
    }
  }
  return landed && landed.id !== curParent ? landed : null
}

/* ---------- 模块八向边缘拖拽调整大小（n/w 方向同步移动原点；拖拽中短过渡实时跟手，落库取整） ---------- */
const resizing = ref(false)
const resizeSmooth = ref(false) // 容器大盒子：调整过程用过渡动画平滑跟随鼠标
function startResize(e, n, dir) {
  if (e.button !== 0) return
  e.stopPropagation()
  e.preventDefault()
  if (!canMoveCard(n)) return
  const free = features.value.containers && isMiniBox(n)
  if (free && (!canEditMini(n) || n.pin)) return
  resizing.value = n.id
  resizeSmooth.value = !free && n.kind === 'container'
  const current = rectOf(n) || effSize(n, cardDensity.value)
  const base = { w: current.w, h: current.h }
  const wasOpen = expandedSet.value.has(n.id)
  const gate = free && miniGates(
    miniViews.value.get(n.id)?.bounds || miniBounds(miniChildren(live.value, n, {posOf:rawPosition, leafSize:sizeOf}).map(i => i.local)),
    viewportSize(), n.outlineFrame && wasOpen ? base : null
  )
  const p0 = rawPosition(n) || {x:0,y:0}
  const minW = !free && n.kind === 'container' ? metrics.value.cardMinW : 96
  const maxW = !free && n.kind === 'container' ? metrics.value.cardMaxW : Infinity
  const minH = free ? 54 : n.kind === 'container' ? metrics.value.collapsedH : 36
  const mx = e.clientX
  const my = e.clientY
  /* 拖拽方向决定可变轴：未拖的轴保持原值不落库（否则横拖会把高度钉死在当前值） */
  const canW = dir.includes('e') || dir.includes('w')
  const canH = dir.includes('n') || dir.includes('s')
  const apply = (ev) => {
    const dx = (ev.clientX - mx) / zoom.value
    const dy = (ev.clientY - my) / zoom.value
    let w = base.w
    let h = base.h
    let x = p0.x
    let y = p0.y
    if (dir.includes('e')) w = Math.min(maxW, Math.max(minW, base.w + dx))
    if (dir.includes('s')) h = Math.max(minH, base.h + dy)
    if (dir.includes('w')) {
      w = Math.min(maxW, Math.max(minW, base.w - dx))
      x = p0.x + (base.w - w)
    }
    if (dir.includes('n')) {
      h = Math.max(minH, base.h - dy)
      y = p0.y + (base.h - h)
    }
    if (free) {
      w = Math.round(w)
      h = Math.round(h)
      resizePreviewExpanded.set(n.id, miniOpen({w,h}, gate, dir, isExpanded(n.id)))
    }
    dragSize.set(n.id, { w, h })
    if (dir.includes('w') || dir.includes('n')) dragPos.set(n.id, { x: Math.round(x), y: Math.round(y) })
    if (!free && n.kind === 'container' && kidsOf(n).length) {
      resizePreviewExpanded.set(n.id, shouldShowContainerContent(live.value, n, w, h, expandedSet.value, reading.value))
    }
  }
  const finish=()=>{dragSize.delete(n.id);dragPos.delete(n.id);resizePreviewExpanded.delete(n.id);resizing.value=false;resizeSmooth.value=false}
  pointerGesture(e,apply,(ev,moved)=>{
    const size=dragSize.get(n.id),pos=dragPos.get(n.id)
    if (free) {
      if (moved && size && canEditMini(n) && !n.pin && (n.parentId || null) === scopeId.value &&
          (size.w !== base.w || size.h !== base.h)) {
        const show = isExpanded(n.id)
        const switched = show !== wasOpen
        work.olnodePushUndo(true)
        if (pos) work.olnodeSetCanvas(n.id,pos.x,pos.y)
        // 两种状态的另一轴可能不同，跨门槛时以最后一帧的两条边为准。
        work.olnodeSetSize(n.id, canW || switched ? size.w : null, canH || switched ? size.h : null, {collapsed:!show})
        if (switched) setExpanded(n.id, show)
        if (show) fitMini(n.id)
      }
      finish()
      return
    }
    if(moved && canMoveCard(n)) {
      work.olnodePushUndo(true)
      if(pos) work.olnodeSetCanvas(n.id,pos.x,pos.y)
      if(size) {
        const container = n.kind === 'container'
        const show = container && kidsOf(n).length
          ? shouldShowContainerContent(live.value, n, size.w, size.h, expandedSet.value, reading.value)
          : expandedSet.value.has(n.id)
        work.olnodeSetSize(n.id,canW?size.w:null,canH?size.h:null,{collapsed:reading.value && container && !show})
        if(container && kidsOf(n).length) setExpanded(n.id,show)
      }
    }
    finish()
  },finish)
}

/* ---------- 容器右键色彩快捷栏（v0.4.2） ---------- */
const ctxMenu = ref(null) // { x, y, nodeId }
/* 空白右键（v0.4.9）：在右键落点选建各模块（锚点/卷需选章节/卷参数，不在菜单内） */
const blankCtx = ref(null) // { x, y, px, py }  px/py = 画布坐标落点
/* 连线右键（v1.0.17）：直接打开编辑浮层（含「在此处创建连接点」）——右键落点记录用于连接点定位 */
const edgeCtx = ref(null) // { x, y, ownerId, relId, px, py }  屏幕坐标 + 画布落点
function openEdgeCtxFromEvent(e, edge) {
  if (edge.group) {
    selectEdge(edge)
    groupDetailsOpen.value = true
    return
  }
  const pt = canvasPt(e)
  /* 浮层锚定连线中点，但保留右键落点供「创建连接点」精确定位 */
  edgeCtx.value = { x: e.clientX, y: e.clientY, ownerId: edge.ownerId, relId: edge.rel.id, px: pt.x, py: pt.y }
  openEdgeEdit(edge.ownerId, edge.rel.id, edge)
}
const CREATE_KINDS = Object.fromEntries(Object.entries(KIND_META).filter(([k]) => k !== 'anchor' && k !== 'volume'))
/* 工具条是唯一的「添加模块」入口：7 类模块 + 多选。 */
const ADD_TOOLS = [
  { kind: 'event', label: '事件', icon: 'diamond' },
  { kind: 'note', label: '便签', icon: 'edit' },
  { kind: 'cite', label: '引用', icon: 'link' },
  { kind: 'textbox', label: '文本框', icon: 'textbox' },
  { kind: 'anchor', label: '锚点', icon: 'anchor' },
  { kind: 'volume', label: '卷', icon: 'rows' },
  { kind: 'container', label: '容器', icon: 'container' }
]
function onCanvasCtx(e) {
  /* Chromium 对 SVG pointer-events:stroke 路径的 contextmenu 命中可能与 mousedown 不一致
     （mousedown 命中路径，contextmenu 却派发给画布）——用 elementFromPoint 反查真实落点 */
  const t = document.elementFromPoint(e.clientX, e.clientY)
  const hitEl = t && (t.classList?.contains('oc-edge-hit') ? t : t.closest?.('.oc-edge-hit'))
  if (hitEl && (hitEl.dataset.edgeKey || (hitEl.dataset.owner && hitEl.dataset.rel))) {
    const edge = hitEl.dataset.edgeKey
      ? edges.value.find((x) => x.key === hitEl.dataset.edgeKey)
      : edges.value.find((x) => x.ownerId === hitEl.dataset.owner && x.rel?.id === hitEl.dataset.rel)
    if (edge) openEdgeCtxFromEvent(e, edge)
    return
  }
  if (e.target.closest?.('.oc-node, .oc-mini, .oc-elabel, .oc-edge-hit, .oc-eedit, .rg-eedit, .oc-ctx, .oc-junc-hit, .oc-junc-label, .oc-junc-tools, .oc-branch-drop')) return // 节点/连线/连接点/标签/浮层/菜单上不弹创建菜单
  const pt = canvasPt(e)
  blankCtx.value = { x: e.clientX, y: e.clientY, px: pt.x, py: pt.y }
}
const marquee = ref(null)
function startCanvasGesture(event) {
  if (!reading.value || !viewMulti.value || event.button!==0) return onPanStart(event)
  if (event.target.closest?.('button, input, textarea, select, .oc-node, .oc-edge-hit, .oc-mini, .oc-junc')) return
  event.preventDefault()
  const start = canvasPt(event)
  const previous = [...picked]
  const previousPick = composition.multiPick.value
  const layer = visNodes.value.flatMap(n => {
    const r=rectOf(n)
    return r ? [{id:n.id,...r}] : []
  })
  const select = ids => { picked.clear(); for (const id of ids) picked.add(id) }
  pointerGesture(event,ev=>{
    const result=marqueeSelection(layer,start,canvasPt(ev))
    marquee.value=result.rect
    composition.multi(result.rect, event.shiftKey ? previousPick : null)
    select(event.shiftKey ? [...previous,...result.ids] : result.ids)
  },(_,moved)=>{
    marquee.value=null
    if (!moved && !event.shiftKey) { picked.clear(); composition.multiPick.value=null }
  },()=>{
    marquee.value=null
    composition.multiPick.value=previousPick
    select(previous)
  })
}

function switchToText() {
  if (tidyPreview.value || longEditor?.active.value || work.aiApplying || ui.autosave?.restoring) return
  if (editText.value) commitInline()
  cancelGesture?.()
  placement.cancel()
  composition.clear()
  closeFloaters()
  work.outlineView = 'text'
}
const composition = useOutlineBoard({
  work, reading, features, scopeId, live, data:boardData, preview:boardPreview, activeMiniId, picked, viewMulti,
  canvasPt, pointerGesture, miniViewport, miniLocalPoint, fitMini, setExpanded, uid,
  isBusy: () => !!tidyPreview.value || !!longEditor?.active.value || ui.readMode || ui.autosave?.restoring,
  locate: r => centerOn(r.x+r.w/2, r.y+r.h/2),
  name: n => startInlineEdit(n, {focus:'title',fresh:true}),
  resetSelection() {
    placement.cancel()
    picked.clear()
    viewMulti.value = false
    work.selOlnodeId = null
    drawerId.value = ctxMenu.value = blankCtx.value = juncCtx.value = null
    selectedEdgeKey.value = selectedJunctionKey.value = null
    flowMode.value = 'idle'
    closeFloaters()
  }
})
const {areaRef, bandRef, tool:drawTool, box:drawBox, pick:drawPick, hints:drawHint, disabled:boardDisabled} = composition
const arrange = useOutlineArrange({
  work, picked, viewMulti, scopeId, rawPosition, rectOf, visNodes, zoom, layerLayout,
  frozenOffsets, dragPos, draggingId, canMoveCard, nodeById, boardData, composition,
  uid, pointerGesture, canvasEl, tx, ty, snap, togglePick, fit:box=>fitLayer(false,box),
  busy:()=>!!(cancelGesture || boardPreview.value || drawTool.value || placementDraft.value ||
    editText.value || editTitle.value || edgeEdit.value || connecting.value || citePick.value ||
    tagPop.value || branchDropMenu.value || ctxMenu.value || selectedEdgeKey.value || selectedJunctionKey.value)
})
const { guides:snapGuides, options:arrangeMenu } = arrange
const hand = ref(false)
const handDragging = ref(false)
function releaseHand(event) {
  if (!event || event.type === 'blur' || event.code === 'Space' || event.key === ' ') hand.value = false
}
function panWithHand(e) {
  if (e.button !== 0 || cancelGesture) return
  const view = miniViews.value.get(activeMiniId.value)
  const mini = view && miniContains(view.rect,canvasPt(e))
  const x = tx.value, y = ty.value
  handDragging.value = true
  const finish = () => {
    if (mini) miniDraft.value = null
    handDragging.value = false
  }
  pointerGesture(e, ev => {
    const dx = ev.clientX - e.clientX, dy = ev.clientY - e.clientY
    if (mini) miniDraft.value = {id:view.id,camera:panMini(view.camera,dx / zoom.value,dy / zoom.value)}
    else { tx.value = x + dx; ty.value = y + dy }
  }, () => {
    if (mini && miniDraft.value) saveMini(view.id, miniDraft.value.camera)
    finish()
  }, finish)
}
function capturePlacement(e) {
  if (hand.value || handDragging.value) return
  if (!composition.drawDown(e)) placement.onCanvasMouseDown(e)
}
function cancelDrawing() {
  cancelGesture?.()
  composition.clear()
}
const embeddedText = computed(()=>{
  const scope=scopeId.value && nodeById(scopeId.value)
  return reading.value && Array.isArray(scope?.textboxes) ? scope.textboxes : []
})
function onWheelC(e) {
  if (sketchActive.value && sketchLayer.value?.busy()) return
  if (marquee.value || drawBox.value || boardPreview.value || handDragging.value) return
  const view = miniViews.value.get(activeMiniId.value)
  if (view && miniContains(view.rect, canvasPt(e))) {
    const action = miniWheelAction(e, work.canvasPrefs.unifiedWheel, zoom.value)
    if (!cancelGesture && action) saveMini(view.id, action.factor
      ? zoomMini(view.camera, view.rect, canvasPt(e), action.factor)
      : panMini(view.camera, action.dx, action.dy), true)
    return
  }
  blankCtx.value = null
  onWheel(e)
}
function createAt(kind) {
  const st = blankCtx.value
  blankCtx.value = null
  if (!st) return
  if (kind==='sketch') return toggleSketch()
  if (kind==='image') return openCanvasImages(null,{point:{x:st.px,y:st.py}})
  if (features.value.containers && kind==='container') return composition.begin(kind)
  addNodeAt(kind, { x: st.px, y: st.py }, kind === 'note' ? { title: '新便签' } : {})
}
function applyCanvasHistory(direction) {
  if (sketchActive.value && sketchLayer.value?.busy()) {sketchLayer.value.cancel();return}
  if (work.aiApplying || historyDisabled.value) return
  placement.cancel()
  cancelGesture?.()
  composition.clear()
  boardPreview.value=null
  const changed = direction === 'undo' ? work.olnodeUndo() : work.olnodeRedo()
  if (!changed) return
  selectedEdgeKey.value = null
  selectedJunctionKey.value = null
  flowMode.value = 'idle'
  closeFloaters()
  if (drawerId.value && !nodeById(drawerId.value)) drawerId.value = null
  for (const id of picked) if (!nodeById(id)) picked.delete(id)
}

/* Delete 键删除选中模块（输入态不劫持） */
function onKey(e) {
  if (longEditor?.active.value || e.defaultPrevented || e.isComposing || e.keyCode === 229) return
  if (quickPanel.value) return
  if (hand.value || handDragging.value) {
    if (e.key === 'Escape') { e.preventDefault(); releaseHand(); cancelGesture?.() }
    if (e.code === 'Space') e.preventDefault()
    return
  }
  if (tidyPreview.value) {
    if (e.key === 'Escape') {e.preventDefault();cancelTidy()}
    return
  }
  if (settingsOpen.value && e.key === 'Escape') {
    e.preventDefault()
    updateSettings(false)
    return
  }
  if (scopeMenuOpen.value && e.key === 'Escape') {
    e.preventDefault()
    updateScopeMenu(false)
    return
  }
  if (wrapOpen.value || outlineWorkspace?.activeDrawer?.value || work.aiApplying ||
      e.target?.closest?.('select,[role="textbox"],[role="dialog"],.n-modal,.oc-modal-backdrop') ||
      document.querySelector('.oc-modal-backdrop,.n-modal,.n-dialog')) return
  if (reading.value && !cancelGesture && !settingsOpen.value && !scopeMenuOpen.value &&
      !editText.value && !editTitle.value && (e.key==='?' || e.key===' ' || e.code==='Space') &&
      !document.querySelector('.n-dropdown-menu')) {
    const action = canvasToolShortcut(e)
    if (action) {
      e.preventDefault()
      if (action === 'pan') hand.value = true
      else runMoreAction('help')
      return
    }
  }
  if (drawTool.value && e.key==='Escape') {
    e.preventDefault()
    cancelDrawing()
    return
  }
  if (e.key.toLowerCase() === 'f' && reading.value && focusShortcut(e) &&
      !settingsOpen.value && !scopeMenuOpen.value && !wrapOpen.value &&
      !document.querySelector('.n-modal,.n-dropdown-menu,.oc-modal-backdrop')) {
    e.preventDefault()
    toggleFocus()
    return
  }
  if (sketchActive.value) {
    // Delete 和方向键不能穿透草图作用到上次选中的事件。
    if (!sketchLayer.value?.shortcut(e) && (e.ctrlKey||e.metaKey) &&
        ['y','z'].includes(e.key.toLowerCase()) && !e.target?.closest?.('input,textarea,[contenteditable=true]')) {
      e.preventDefault()
      applyCanvasHistory(e.key.toLowerCase()==='z' && !e.shiftKey?'undo':'redo')
    }
    return
  }
  if (e.key === 'Escape') {
    if (activeMiniId.value && !cancelGesture && !placementDraft.value && !editText.value &&
        !connecting.value && !ctxMenu.value && !blankCtx.value && !searchOpen.value) {
      activeMiniId.value=null
      return
    }
    if ((focused.value || tracePanel.value) && !cancelGesture && !placementDraft.value && !editText.value && !editTitle.value &&
        !connecting.value && !ctxMenu.value && !edgeEdit.value && !searchOpen.value && !tagPop.value &&
        !edgeCtx.value && !blankCtx.value && !juncCtx.value && !branchDropMenu.value && !groupDetailsOpen.value &&
        !e.target?.closest?.('input,textarea,[contenteditable=true],[role=dialog]') &&
        !document.querySelector('.n-modal,.n-dropdown-menu,.oc-modal-backdrop')) {
      if (tracePanel.value) trace.close()
      else if (viewMulti.value) toggleMulti()
      else toggleFocus()
      return
    }
    placement.cancel()
    cancelGesture?.()
    selectedEdgeKey.value=null;selectedJunctionKey.value=null;flowMode.value='idle'
    ctxMenu.value = null
    blankCtx.value = null
    edgeCtx.value = null
    juncCtx.value = null
    edgeEdit.value = null
    tagPop.value = null
    branchDropMenu.value = null
    hoveredBranchSpot.value = null
    drawerId.value = null
    searchOpen.value = false
    groupDetailsOpen.value = false
    return
  }
  const t = e.target
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    if (t !== searchEl.value && (t?.matches?.('input:not([type="range"]), textarea') || t?.isContentEditable)) return
    e.preventDefault()
    updateSettings(false)
    searchOpen.value = true
    nextTick(() => searchEl.value?.focus())
    return
  }
  if (t?.closest?.('.latent-canvas-settings, .oc-tag-pop, .oc-junc-tools, .oc-branch-drop') || (t && (t.matches?.('input, textarea, [contenteditable="true"]') || t.isContentEditable))) return
  if (settingsOpen.value || scopeMenuOpen.value) return
  if (e.altKey) {
    if (reading.value && !e.ctrlKey && !e.metaKey && !e.shiftKey && ['ArrowLeft','ArrowRight'].includes(e.key)) {
      e.preventDefault()
      if (!e.repeat) frames.travel(e.key==='ArrowLeft'?'back':'forward')
    }
    return
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='g' && features.value.containers) {
    if (boardDisabled.value || cancelGesture || drawTool.value || editText.value || editTitle.value ||
        edgeEdit.value || connecting.value) return
    e.preventDefault()
    if (e.shiftKey) composition.dissolve()
    else composition.groupSelected()
    return
  }
  if (reading.value && arrange.key(e)) return
  // 多选与绘制期间不让删除或方向键作用到前一次单选的节点。
  if ((e.key === 'Delete' || e.key === 'Backspace' || e.key.startsWith('Arrow')) &&
      (viewMulti.value || drawTool.value || boardPreview.value)) return
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (inlineBlocked() || editTitle.value || editText.value || edgeEdit.value || tagPop.value || connecting.value || citePick.value || branchDropMenu.value) return
    if (selectedJunction.value) { e.preventDefault(); removeSelectedJunction(); return }
    if (selectedEdge.value) {e.preventDefault();deleteSelectedEdge();return}
    if (work.selOlnodeId && visibleIdSet.value.has(work.selOlnodeId)) {
      if (!canMoveCard(nodeById(work.selOlnodeId))) return
      e.preventDefault()
      if (!work.olnodeRemove(work.selOlnodeId)) return
      work.selOlnodeId = null
      drawerId.value = null
    }
    return
  }
  if (!(e.ctrlKey || e.metaKey) && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && work.selOlnodeId && visibleIdSet.value.has(work.selOlnodeId)) {
    const n = nodeById(work.selOlnodeId)
    if (!n || !canMoveCard(n)) return
    e.preventDefault()
    const step = e.shiftKey ? 24 : 8
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
    work.olnodePushUndo()
    const p = rawPosition(n) || {x:0,y:0}
    work.olnodeSetCanvas(n.id,p.x+dx,p.y+dy)
    return
  }
  if (!(e.ctrlKey || e.metaKey)) return
  const k = e.key.toLowerCase()
  if (k !== 'z' && k !== 'y') return
  e.preventDefault()
  applyCanvasHistory(k === 'z' && !e.shiftKey ? 'undo' : 'redo')
}
const cardMenu=ref(null)
function onNodeCtx(e, n) {
  e.preventDefault()
  work.selOlnodeId = n.id
  ctxMenu.value = { x: e.clientX, y: e.clientY, nodeId: n.id }
  nextTick(()=>{
    const r=cardMenu.value?.getBoundingClientRect()
    if (!r || ctxMenu.value?.nodeId!==n.id)return
    ctxMenu.value.x=Math.max(6,Math.min(ctxMenu.value.x,window.innerWidth-r.width-8))
    ctxMenu.value.y=Math.max(6,Math.min(ctxMenu.value.y,window.innerHeight-r.height-8))
  })
}
function applyColor(c) {
  if (ctxMenu.value) work.olnodeSetColor(ctxMenu.value.nodeId, c)
}
const ctxNode = computed(() => (ctxMenu.value ? nodeById(ctxMenu.value.nodeId) : null))
function moduleAction(action) {
  const n=ctxNode.value
  ctxMenu.value=null
  if(!n || !canMoveCard(n)||boardDisabled.value)return
  if(action==='convert'&&n.kind==='note'&&!n.readerCover?.reference) {
    if(!work.olnodeApplyBoard(boardData.current.value,[{id:n.id,kind:'event',status:n.status||'planned'}]))
      window.$msg?.warning('卡片已变化，未转换')
  } else if(action==='split'&&n.text)openStories(false,n.text)
  else if(action==='reference'&&n.kind==='cite'){
    const owner=work.work,board=boardData.current.value
    quickPanel.value={mode:'reference',node:n,board,valid:()=>owner===work.work&&boardData.current.value===board&&canMoveCard(n)&&!boardDisabled.value}
  }
}
function ctxAct(kind) {
  const n = ctxNode.value
  if (!n) return
  if (kind==='trace' || kind==='foreshadow') {
    ctxMenu.value=null
    trace.open(kind==='trace'?'局部':'伏笔', n.id)
    return
  }
  if (kind==='assign' || kind==='dissolve' || kind==='long') {
    ctxMenu.value=null
    if (kind==='assign') return bandRef.value?.assign(n.id)
    if (kind==='dissolve') return composition.dissolve(n.id)
    return longEditor?.open(n.id)
  }
  if (kind === 'shape') work.olnodeSetShape(n.id, nextShape(n.shape))
  else if (kind === 'tags') {
    const pos = ctxMenu.value ? { clientX: ctxMenu.value.x, clientY: ctxMenu.value.y } : null
    ctxMenu.value = null
    openTagPopover(n, pos)
    return
  }
  else if (kind === 'mtype') cycleMtype(n)
  else if (kind === 'pin') work.olnodeSetPin(n.id, !n.pin)
  else if (kind === 'fold') work.olnodeToggleFold(n.id)
  else if (kind === 'settings') {
    ctxMenu.value = null
    drawerId.value = n.id
    return
  } else if (kind === 'moveout') {
    ctxMenu.value = null
    moveOutOneLevel(n)
    return
  } else if (kind === 'edit') {
    ctxMenu.value = null
    startInlineEdit(n)
    return
  } else if (kind === 'ai') {
    /* 附带节点并打开对话，由作者编辑需求后发送。 */
    ctxMenu.value = null
    if (!ai.ready) return window.$msg?.warning(AI_UNSET_HINT)
    ai.prepare('请讨论这个大纲节点的后续安排。', {outlineId:n.id})
    return
  } else if (kind === 'remove') {
    ctxMenu.value = null
    onRemove(n)
    return
  }
  /* 形状/类型/固定保持菜单开启，便于连续调整 */
}
function focusInlineField(nodeId, field) {
  nextTick(() => {
    const root = canvasEl.value?.querySelector(`[data-node-id="${nodeId}"]`)
    if (!root) return
    const el =
      field === 'title'
        ? root.querySelector('.oc-inplace-title, .oc-inplace-ctitle') || root.querySelector('.oc-inplace-body, .oc-inplace-csummary')
        : root.querySelector('.oc-inplace-body, .oc-inplace-csummary') || root.querySelector('.oc-inplace-title, .oc-inplace-ctitle')
    if (!el) return
    el.focus()
    const len = el.value?.length ?? 0
    try { el.setSelectionRange(editText.value?.fresh && field==='title' ? 0 : len, len) } catch {}
  })
}
function inlineBlocked() {
  return !work.work || work.aiApplying || ui.readMode || ui.autosave?.restoring || work.olBoardReadOnly || longEditor?.active.value
}
function onContainerTitleEnter(e, id) {
  if (e.isComposing || e.keyCode===229) return
  e.preventDefault()
  if (editText.value?.fresh || e.ctrlKey || e.metaKey) commitInline()
  else focusInlineField(id, 'body')
}
function startInlineEdit(n, opts = {}) {
  if (!n || inlineBlocked()) return
  if (n.html!=null && !opts.fresh) return longEditor?.open(n.id)
  if (!canMoveCard(n)) return
  if (editText.value && editText.value.id !== n.id) commitInline()
  const origTitle = String(n.title || '')
  const origText = String(n.text || '')
  const hasTitle = Boolean(origTitle.trim())
  const isContainer = n.kind === 'container'
  const isTextbox = n.kind === 'textbox'
  const showTitle = isContainer ? true : isTextbox ? false : (hasTitle || opts.focus === 'title')
  const focus = opts.focus || (isContainer ? 'title' : (hasTitle && !origText.trim() ? 'title' : 'body'))
  work.selOlnodeId = n.id
  selectedEdgeKey.value = null
  selectedJunctionKey.value = null
  closeFloaters()
  editText.value = { owner:work.work.id, fresh:opts.fresh, undo:work.olUndo.at(-1),
    id: n.id, title: origTitle, text: origText, showTitle, focus, origTitle, origText }
  focusInlineField(n.id, focus)
}
function revealInlineTitle() {
  if (!editText.value) return
  editText.value.showTitle = true
  editText.value.focus = 'title'
  focusInlineField(editText.value.id, 'title')
}
function commitInline() {
  const st = editText.value
  if (!st) return
  editText.value = null
  const nextTitle = st.showTitle ? String(st.title || '').trim() : st.origTitle
  const nextText = String(st.text ?? '')
  const titleChanged = st.showTitle && nextTitle !== String(st.origTitle || '')
  const textChanged = nextText !== String(st.origText || '')
  if (!titleChanged && !textChanged) return
  const current = nodeById(st.id)
  if (inlineBlocked() || work.work.id!==st.owner || !canMoveCard(current) ||
      (titleChanged && String(current.title || '')!==st.origTitle) ||
      (textChanged && (current.html!=null || String(current.text || '')!==st.origText))) {
    window.$msg?.warning('节点已变化或只读，已阻止覆盖原稿')
    return
  }
  if (!st.fresh || st.undo!==work.olUndo.at(-1)) work.olnodePushUndo(true)
  if (titleChanged) work.olnodeSetTitle(st.id, nextTitle)
  if (textChanged) work.olnodeSetRich(st.id, nextText, null)
}
function cancelInline() {
  editText.value = null
}
function onEditFocusOut(event, nodeId) {
  if (!editText.value || editText.value.id !== nodeId) return
  const next = event?.relatedTarget
  if (next && next.closest?.(`[data-node-id="${nodeId}"]`)) return
  commitInline()
}
function onInlineWheel(e) {
  const el = e.currentTarget
  if (el && el.scrollHeight > el.clientHeight + 1) e.stopPropagation()
}

/* ---------- 锚点拖线建边（从拖出的接口出发，fromSide 随边存储） ---------- */
/* ---------- 连接点：贴合宿主渲染几何 + 双入口创建 + 沿线滑动 + 抉择标签 + 空白新建 ---------- */
const selectedJunctionKey = ref(null)
const juncLabelInput = ref(null)
const juncLabelDraft = ref('')
const hoveredBranchSpot = ref(null) // { ownerId, relId, edgeKey, t, x, y }
const branchDropMenu = ref(null) // { x, y, px, py, source }

function projectOnEdge(pt,e) {return projectOnRoute(pt,e)}
function pickFreeJunctionT(edge) {
  const existing = (edge.rel?.junctions || []).map((j) => j.t)
  const candidates = [0.5, 0.35, 0.65, 0.22, 0.78, 0.42, 0.58]
  for (const c of candidates) {
    if (existing.every((t) => Math.abs(t - c) >= 0.08)) return c
  }
  return 0.5
}
/* 编辑浮层内「在此处创建连接点」：在右键落点对应的路径参数处直接建，并选中新连接点 */
function edgeCtxCreate() {
  const st = edgeCtx.value
  if (!st) return
  const e = edges.value.find((x) => x.ownerId === st.ownerId && x.rel.id === st.relId)
  if (!e || e.status === 'blocked' || e.projected) return
  const { t } = projectOnEdge({ x: st.px, y: st.py }, e)
  const created = work.olnodeJunctionAdd(st.ownerId, st.relId, t)
  if (created) {
    edgeEdit.value = null
    edgeCtx.value = null
    selectedEdgeKey.value = null
    selectedJunctionKey.value = created.id
  }
}
/* 选中连线工具条「＋ 分叉点」：在选中连线空闲位置一键创建并选中连接点 */
function addJunctionOnSelectedEdge() {
  const e = selectedEdge.value
  if (!e || e.group || e.projected || e.status === 'blocked' || !e.ownerId) return
  const t = pickFreeJunctionT(e)
  const created = work.olnodeJunctionAdd(e.ownerId, e.rel.id, t)
  if (created) {
    selectedEdgeKey.value = null
    hoveredBranchSpot.value = null
    selectedJunctionKey.value = created.id
  }
}
/* 连接点右键菜单 */
const juncCtx = ref(null) // { x, y, ownerId, relId, junctionId }
function openJunctionCtx(e, j) {
  selectedEdgeKey.value = null
  selectedJunctionKey.value = j.junctionId
  juncCtx.value = { x: e.clientX, y: e.clientY, ownerId: j.ownerId, relId: j.relId, junctionId: j.junctionId }
}
function juncCtxEditLabel() {
  const st = juncCtx.value
  juncCtx.value = null
  if (!st) return
  const j = junctionItems.value.find((x) => x.junctionId === st.junctionId)
  if (j) selectJunction(j, { focusLabel: true })
}
function juncCtxRemove() {
  const st = juncCtx.value
  juncCtx.value = null
  if (st) {
    if (selectedJunctionKey.value === st.junctionId) selectedJunctionKey.value = null
    work.olnodeJunctionRemove(st.ownerId, st.relId, st.junctionId)
  }
}
function removeSelectedJunction() {
  const j = selectedJunction.value
  if (!j) return
  selectedJunctionKey.value = null
  work.olnodeJunctionRemove(j.ownerId, j.relId, j.junctionId)
}
/* 连接点渲染集合：直接复用 edges.value 中宿主连线的最终渲染几何，100% 精准贴合连线路径 */
const juncFlashTick = ref(0)
let juncFlashTimer = null // 驱动 bornAt 高亮过期重算（挂载期轮询，卸载即停）
const junctionItems = computed(() => {
  void juncFlashTick.value
  const now = Date.now()
  const branchCounts = new Map()
  for (const { rel } of relationEntries.value) {
    for (const ref of [rel.fromJunction, rel.toJunction]) {
      if (!ref?.junctionId) continue
      const k = `${ref.ownerId}:${ref.relId}:${ref.junctionId}`
      branchCounts.set(k, (branchCounts.get(k) || 0) + 1)
    }
  }
  const out = []
  for (const edge of edges.value) {
    if (edge.group || edge.projected || !edge.ownerId || !edge.rel?.junctions?.length) continue
    for (const j of edge.rel.junctions) {
      const sliding = juncSlideDraft.value && juncSlideDraft.value.relId === edge.rel.id && juncSlideDraft.value.junctionId === j.id
      const t = sliding ? juncSlideDraft.value.t : j.t
      const p = pointAtT(edge, t)
      if (!p || (edge.clipId && !miniContains(miniViewport(edge.clipId), p))) continue
      const branchCount = branchCounts.get(`${edge.ownerId}:${edge.rel.id}:${j.id}`) || 0
      out.push({
        key: j.id,
        clipId: edge.clipId,
        ownerId: edge.ownerId,
        relId: edge.rel.id,
        edgeKey: edge.key,
        junctionId: j.id,
        t,
        x: p.x,
        y: p.y,
        label: j.label || '',
        color: edge.color,
        branchCount,
        selected: selectedJunctionKey.value === j.id,
        flash: now - (j.bornAt || 0) < 1600
      })
    }
  }
  return out
})
const selectedJunction = computed(() => junctionItems.value.find((j) => j.junctionId === selectedJunctionKey.value) || null)
const labelLayers = computed(() => {
  const layers = new Map()
  function layer(id) {
    if (!layers.has(id)) layers.set(id, {id, edges:[], junctions:[]})
    return layers.get(id)
  }
  for (const e of edges.value) if (e.label || e.status === 'blocked') layer(e.clipId).edges.push(e)
  for (const j of junctionItems.value) if (j.label) layer(j.clipId).junctions.push(j)
  return [...layers.values()]
})
watch(selectedJunction, (j) => {
  juncLabelDraft.value = j?.label || ''
}, { immediate: true })
function selectJunction(j, { focusLabel = false } = {}) {
  selectedEdgeKey.value = null
  work.selOlnodeId = null
  drawerId.value = null
  hoveredBranchSpot.value = null
  branchDropMenu.value = null
  closeFloaters()
  selectedJunctionKey.value = j.junctionId
  juncLabelDraft.value = j.label || ''
  if (focusLabel) nextTick(() => { juncLabelInput.value?.focus(); juncLabelInput.value?.select?.() })
}
function commitJunctionLabel(blurAfter = false) {
  const j = selectedJunction.value
  if (!j) return
  const next = String(juncLabelDraft.value || '').trim().slice(0, 24)
  if (next !== (j.label || '')) work.olnodeJunctionPatch(j.ownerId, j.relId, j.junctionId, { label: next })
  if (blurAfter) juncLabelInput.value?.blur?.()
}
function onJunctionDbl(j) {
  selectJunction(j, { focusLabel: true })
}
function junctionLabelStyle(j) {
  return {
    left: j.x + 'px',
    top: j.y + 'px',
    '--elabel-scale': edgeLabelScale.value,
    '--elabel-active-scale': edgeLabelActiveScale.value,
    '--junc-color': j.color || 'var(--accent)'
  }
}
const juncToolsStyle = computed(() => {
  const j = selectedJunction.value, r = canvasEl.value?.getBoundingClientRect()
  if (!j || !r) return {}
  const sx = r.left + tx.value + j.x * zoom.value
  const sy = r.top + ty.value + j.y * zoom.value - (j.label ? 48 : 26)
  return {
    left: Math.max(r.left + 165, Math.min(r.right - 165, sx)) + 'px',
    top: Math.max(r.top + 48, Math.min(r.bottom - 38, sy)) + 'px'
  }
})
function startSlideJunction(event, j) {
  if (event.button !== 0) return
  const host = edges.value.find((e) => !e.group && !e.projected && e.rel?.id === j.relId)
  if (!host) return
  event.preventDefault(); event.stopPropagation()
  closeFloaters(); branchDropMenu.value = null; hoveredBranchSpot.value = null
  selectedEdgeKey.value = null
  selectedJunctionKey.value = j.junctionId
  flowMode.value = 'adjust'
  juncSlideDraft.value = { ownerId: j.ownerId, relId: j.relId, junctionId: j.junctionId, t: j.t }
  const finish = () => { juncSlideDraft.value = null; flowMode.value = 'idle' }
  pointerGesture(event, (ev) => {
    const proj = projectOnRoute(canvasPt(ev), host)
    const t = Math.max(0.04, Math.min(0.96, proj.t))
    juncSlideDraft.value = { ownerId: j.ownerId, relId: j.relId, junctionId: j.junctionId, t }
  }, (ev, moved) => {
    const draft = juncSlideDraft.value
    finish()
    if (moved && draft) work.olnodeJunctionPatch(draft.ownerId, draft.relId, draft.junctionId, { t: draft.t })
  }, finish)
}
function onEdgeHoverMove(event, edge) {
  if (selectedEdgeKey.value !== edge.key || edge.group || edge.projected || edge.status === 'blocked' || connecting.value || flowMode.value === 'adjust' || branchDropMenu.value) {
    if (hoveredBranchSpot.value?.edgeKey === edge.key) hoveredBranchSpot.value = null
    return
  }
  const pt = canvasPt(event)
  const proj = projectOnRoute(pt, edge)
  const t = Math.max(0.08, Math.min(0.92, proj.t))
  const p = pointAtT(edge, t)
  if (!p) { hoveredBranchSpot.value = null; return }
  const minClear = 16 / zoom.value
  const nearEndpoint = Math.hypot(p.x - edge.a.x, p.y - edge.a.y) < minClear || Math.hypot(p.x - edge.b.x, p.y - edge.b.y) < minClear
  const nearJunc = junctionItems.value.some((j) => j.relId === edge.rel.id && Math.hypot(p.x - j.x, p.y - j.y) < minClear)
  const nearHandle = routeHandles.value.some((h) => Math.hypot(p.x - h.point.x, p.y - h.point.y) < minClear)
  if (nearEndpoint || nearJunc || nearHandle) {
    hoveredBranchSpot.value = null
    return
  }
  hoveredBranchSpot.value = { ownerId: edge.ownerId, relId: edge.rel.id, edgeKey: edge.key, t, x: p.x, y: p.y }
}
function onEdgeHoverLeave(event, edge) {
  if (hoveredEdgeKey.value === edge.key) hoveredEdgeKey.value = null
  if (event?.relatedTarget?.closest?.('.oc-branch-handle')) return
  if (hoveredBranchSpot.value?.edgeKey === edge.key) hoveredBranchSpot.value = null
}
function onBranchHandleLeave(event) {
  if (event?.relatedTarget?.closest?.('.oc-edge-hit')) return
  hoveredBranchSpot.value = null
}
function onBranchHandleDown(event, spot) {
  if (!spot || event.button !== 0) return
  hoveredBranchSpot.value = null
  beginConnection(event, { ownerId: spot.ownerId, relId: spot.relId, t: spot.t }, null, 'target', { clickCreatesJunction: true })
}
function onJunctionDown(event, j) {
  if (event.button !== 0) return
  if (event.altKey) {
    startSlideJunction(event, j)
    return
  }
  beginConnection(event, { ownerId: j.ownerId, relId: j.relId, junctionId: j.junctionId }, null, 'target', { clickSelectsJunction: j })
}
/* One transient state machine for create, route adjustment and reconnect. */
let cancelGesture = null
function pointerGesture(event,onMove,onEnd,onCancel=()=>{}) {
  cancelGesture?.()
  const savedRoutes=new Map(routeCache.entries)
  const origin={x:event.clientX,y:event.clientY}
  let moved=false,pending=null,frame=0
  const flush=()=>{frame=0;if(pending){const ev=pending;pending=null;onMove(ev)}}
  const move=ev=>{
    if(!moved&&Math.hypot(ev.clientX-origin.x,ev.clientY-origin.y)<4) return
    moved=true;pending=ev
    if(!frame) frame=requestAnimationFrame(flush)
  }
  const lost=()=>cancelGesture?.()
  const cleanup=()=>{window.removeEventListener('blur',lost);window.removeEventListener('mousemove',move);window.removeEventListener('mouseup',up);cancelAnimationFrame(frame);frame=0;pending=null;cancelGesture=null}
  const up=ev=>{
    if(Math.hypot(ev.clientX-origin.x,ev.clientY-origin.y)>=4) {moved=true;pending=ev}
    if(pending) flush()
    cleanup();onEnd(ev,moved)
  }
  cancelGesture=()=>{cleanup();routeCache.entries=new Map(savedRoutes);onCancel()}
  window.addEventListener('blur',lost)
  window.addEventListener('mousemove',move);window.addEventListener('mouseup',up)
}
function selectEdge(edge) {
  selectedEdgeKey.value=edge.key;selectedJunctionKey.value=null;branchDropMenu.value=null;work.selOlnodeId=null;drawerId.value=null;flowMode.value='selected';closeFloaters()
}
function startEdgeShape(e,edge) {
  if(e.button!==0) return
  e.preventDefault();selectEdge(edge)
  if(e.detail>=2) onEdgeDbl(edge)
}
function onEdgeDbl(edge) {
  selectEdge(edge)
  if (edge.group) { groupDetailsOpen.value = true; return }
  openEdgeEdit(edge.ownerId,edge.rel.id,edge)
}
function hostAllowed(endpoint,exclude) {
  if(!exclude||endpoint.nodeId) return true
  const seen=new Set()
  function depends(id) {
    if(id===exclude) return true
    if(seen.has(id)) return false
    seen.add(id)
    const e=relationEntries.value.find(e=>e.rel.id===id)
    return e&&[e.rel.fromJunction,e.rel.toJunction].filter(Boolean).some(r=>depends(r.relId))
  }
  return !depends(endpoint.relId)
}
function snapEndpoint(pt,exclude) {
  const radius=12/zoom.value
  const nodes=[...visNodes.value, ...miniItems.value.map(i=>i.node)].reverse().sort((a,b)=>(a.kind==='container')-(b.kind==='container'))
  let best=null
  for(const n of nodes) for(const [side,p] of Object.entries(portsOf(n))) {
    if (!miniHit(n.id, pt) || !miniHit(n.id, p)) continue
    const d=Math.hypot(p.x-pt.x,p.y-pt.y)
    if(d<=radius&&(!best||d<best.dist)) best={nodeId:n.id,side,point:p,dist:d}
  }
  if(best) return best
  for(const j of junctionItems.value) {
    if (j.clipId && !miniContains(miniViewport(j.clipId), pt)) continue
    if(edges.value.find(e=>e.rel?.id===j.relId)?.status==='blocked') continue
    if(!hostAllowed(j,exclude)) continue
    const d=Math.hypot(pt.x-j.x,pt.y-j.y)
    if(d<=radius&&(!best||d<best.dist)) best={ownerId:j.ownerId,relId:j.relId,junctionId:j.junctionId,point:{x:j.x,y:j.y},dist:d}
  }
  if(best) return best
  const n=hitConnTarget(pt)
  if(n) {
    const ports = Object.entries(portsOf(n)).filter(([,p]) => miniHit(n.id,p))
    const nearest = ports.sort((a,b)=>Math.hypot(pt.x-a[1].x,pt.y-a[1].y)-Math.hypot(pt.x-b[1].x,pt.y-b[1].y))[0]
    if (nearest) return {nodeId:n.id,side:nearest[0],point:nearest[1]}
  }
  for(const edge of edges.value) {
    if(edge.group || edge.projected || (edge.clipId && !miniContains(miniViewport(edge.clipId),pt))) continue
    /* edge.key 是分组键（from|to|kind），store 命令只认真实 rel.id——v1.1.8 修复 */
    if(edge.status==='blocked'||!hostAllowed({relId:edge.rel.id},exclude)) continue
    const proj=projectOnRoute(pt,edge)
    if(proj.dist<=10/zoom.value&&(!best||proj.dist<best.dist)) best={ownerId:edge.ownerId,relId:edge.rel.id,t:proj.t,point:proj.point,dist:proj.dist}
  }
  return best
}
function endpointData(e) {
  if(e.nodeId) return {nodeId:e.nodeId,side:e.side}
  return {ownerId:e.ownerId,relId:e.relId,...(e.junctionId?{junctionId:e.junctionId}:{t:e.t})}
}
function beginConnection(e,source,edge=null,end='target',opts={}) {
  if(e.button!==0) return
  const originId = source.nodeId || source.ownerId
  const originMini = miniById.value.get(originId)
  if (originMini?.local) {
    if (!canEditMini(originMini.node)) return
    activeMiniId.value = originMini.clipId
  }
  e.preventDefault();e.stopPropagation();closeFloaters();branchDropMenu.value=null
  const originClient={x:e.clientX,y:e.clientY}
  const fixedTarget=edge?.target
  const originalSource=edge?.source||source
  connecting.value={source:originalSource,target:fixedTarget,point:canvasPt(e),candidate:null,edgeKey:edge?.key,end,rel:edge?.rel}
  flowMode.value=edge?'reconnect':'create'
  const finish=()=>{connecting.value=null;flowMode.value=selectedEdgeKey.value?'selected':'idle'}
  pointerGesture(e,ev=>{
    const point=canvasPt(ev),candidate=snapEndpoint(point,edge?.rel?.id)
    connecting.value={...connecting.value,point,candidate}
  },(ev,moved)=>{
    const st=connecting.value
    const preview=connGeometry.value
    const targetId = st?.candidate?.nodeId || st?.candidate?.ownerId
    if (originMini?.local || miniById.value.get(targetId)?.local || edge?.clipId) {
      if (!canEditMini(nodeById(originId)) || (targetId && !canEditMini(nodeById(targetId)))) return finish()
    }
    if (!moved) {
      finish()
      if (opts.clickSelectsJunction) selectJunction(opts.clickSelectsJunction)
      else if (opts.clickCreatesJunction && !originalSource.nodeId && Number.isFinite(originalSource.t)) {
        const created = work.olnodeJunctionAdd(originalSource.ownerId, originalSource.relId, originalSource.t)
        if (created) {
          selectedEdgeKey.value = null
          selectedJunctionKey.value = created.id
        }
      }
      return
    }
    /* 有候选落点即建线：路径受阻（blocked）只说明现布局下要绕行/穿卡，
       拒绝建线会让用户拖了半天毫无反应——建成的受阻连线会以虚线+「路径受阻」呈现（v1.1.8） */
    if(st?.candidate&&preview) {
      const endpoint=endpointData(st.candidate)
      const command=edge?{type:'reconnect',ownerId:edge.ownerId,relId:edge.rel.id,end,endpoint}:{type:'connect',source:st.source,target:endpoint}
      const result=work.olnodeRelGesture(command)
      if(result.ok) {
        work.selOlnodeId=null
        selectedJunctionKey.value=null
        nextTick(() => {
          const group = edges.value.find((e) => e.relations?.some((r) => r.rel.id === result.rel.id))
          selectedEdgeKey.value = group?.key || null
        })
      } else window.$msg?.warning(result.error)
      finish()
      return
    }
    // 重接已存在的线时，落空保持原状。仅在空白处提供新的端点。
    const dragDist = Math.hypot(ev.clientX - originClient.x, ev.clientY - originClient.y)
    if (!edge && dragDist >= 28 && !inlineBlocked() && !st?.candidate &&
        canvasEl.value?.contains(ev.target) && !ev.target.closest?.('.oc-node, .oc-mini, button, .oc-edge-hit')) {
      const dropPt = canvasPt(ev)
      finish()
      openCardDraft(ev, dropPt, originalSource)
      return
    }
    finish()
  },finish)
}
function startConnect(e,n) {beginConnection(e,{nodeId:n.id,side:e.currentTarget?.dataset?.side||'right'})}
function startConnectFromJunction(e,j) {beginConnection(e,{ownerId:j.ownerId,relId:j.relId,junctionId:j.junctionId})}
function startReconnect(e,edge,end) {beginConnection(e,edge.source,edge,end)}
const connGeometry=computed(()=>{
  const c=connecting.value
  if(!c) return null
  const candidate=c.candidate?endpointData(c.candidate):{point:c.point,side:c.end==='source'?'right':'left'}
  const source=c.end==='source'?candidate:c.source,target=c.end==='source'?c.target:candidate
  return geometryBetween(source,target,c.rel||{},c.edgeKey||'__preview',new Set(c.edgeKey?[c.edgeKey]:[]),true,renderedEdgeByRelId.value)
})
const connPath=computed(()=>connGeometry.value?.d||'')
const branchDropPreview = computed(() => {
  const st = branchDropMenu.value
  if (!st?.source) return null
  const srcGeom = endpointGeom(st.source, { x: st.px, y: st.py }, new Set(), renderedEdgeByRelId.value)
  const vx = st.px - (srcGeom?.point?.x ?? st.px), vy = st.py - (srcGeom?.point?.y ?? st.py)
  const dstSide = Math.abs(vx) >= Math.abs(vy) ? (vx >= 0 ? 'left' : 'right') : (vy >= 0 ? 'top' : 'bottom')
  return geometryBetween(st.source, { point: { x: st.px, y: st.py }, side: dstSide }, {}, '__branch_drop', new Set(), true, renderedEdgeByRelId.value)
})
const branchDropStyle = computed(() => {
  const st = branchDropMenu.value
  if (!st) return {}
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800
  return {
    left: Math.max(8, Math.min(vw - 248, st.x - (st.source ? 0 : 110))) + 'px',
    top: Math.max(8, Math.min(vh - (st.source ? 270 : 135), st.y - 42)) + 'px'
  }
})
const draftName = ref(null)
function openCardDraft(e, pt, source = null) {
  if (inlineBlocked() || boardDisabled.value || viewMulti.value || drawTool.value || boardPreview.value) return
  const owner = work.work.id
  branchDropMenu.value = {owner, scope:scopeId.value, revision:boardData.current.value.revision,
    x:e.clientX, y:e.clientY, px:pt.x, py:pt.y, source, title:''}
  nextTick(()=>draftName.value?.focus({preventScroll:true}))
}
function acceptDraftKey(e) {
  if (e.isComposing || e.keyCode === 229) return
  e.preventDefault()
  createBranchDropNode('event')
}
function createBranchDropNode(kind) {
  const st = branchDropMenu.value
  if (!st) return
  const failed = () => {
    window.$msg?.warning('画布已变化或暂不可写，请保留输入并重新选择位置')
    nextTick(()=>draftName.value?.focus({preventScroll:true}))
    return false
  }
  if (inlineBlocked() || boardDisabled.value || boardPreview.value ||
      !canPlaceDraft(st,work.work.id,scopeId.value,boardData.current.value.revision)) return failed()
  if (kind==='container' && features.value.containers) {
    branchDropMenu.value = null
    return composition.begin(kind,st.source)
  }
  const size=newNodeSize({kind})
  const rect=nearPointer({x:st.px,y:st.py},size,visNodes.value.map(rectOf).filter(Boolean),{
    x:(14-tx.value)/zoom.value,y:(56-ty.value)/zoom.value,
    w:(viewportSize().w-28)/zoom.value,h:(viewportSize().h-130)/zoom.value
  })
  const node={...newNodeFields(kind),id:uid(),parentId:scopeId.value,canvasX:rect.x,canvasY:rect.y}
  if (st.title.trim()) node.title=st.title.trim()
  const src=st.source && endpointGeom(st.source, rect, new Set(), renderedEdgeByRelId.value)
  if (st.source && !src) return failed()
  const toSide=src ? sideBetween({...src.point,w:0,h:0},rect).to : 'left'
  const plan=planLinkedNode(work.olnodes,node,st.source,{
    board:composition.membership(node,rect),uid,toSide,fields:{kind:st.relation || '关联'}
  })
  if (!plan || !plan.sourceIds.every(id=>work.olnodeCanWrite(id)) ||
      !work.olnodeApplyBoard(plan.board,plan.nodePatch)) return failed()
  branchDropMenu.value=null
  selectedJunctionKey.value=null
  selectedEdgeKey.value=null
  work.selOlnodeId=node.id
  const fresh=nodeById(node.id)
  if (!st.title.trim() && fresh) startInlineEdit(fresh,{focus:'title',fresh:true})
  if (rect.x+rect.w>(viewportSize().w-tx.value)/zoom.value) centerOn(rect.x+rect.w/2,rect.y+rect.h/2)
  return true
}
function cancelBranchDrop() {
  branchDropMenu.value = null
}
const routeHandles=computed(()=>{
  const e=selectedEdge.value
  if(!e||connecting.value||e.group||e.projected) return []
  if(work.canvasPrefs.edgeStyle!=='ortho') {
    const wp=e.resolvedWaypoints?.[0]
    return [{key:'curve',point:wp||pointAtT(e,.5),curve:true,index:0}]
  }
  const pts=e.pts||[e.a,e.b],out=[]
  for(let i=1;i<pts.length-2;i++) if(Math.hypot(pts[i+1].x-pts[i].x,pts[i+1].y-pts[i].y)>=24) out.push({key:i,index:i,point:{x:(pts[i].x+pts[i+1].x)/2,y:(pts[i].y+pts[i+1].y)/2},horizontal:Math.abs(pts[i].y-pts[i+1].y)<.5})
  if(!out.length) out.push({key:'middle',index:0,point:pointAtT(e,.5),horizontal:Math.abs(e.a.y-e.b.y)<Math.abs(e.a.x-e.b.x),straight:true})
  return out
})
function startRouteAdjust(event,handle) {
  const edge=selectedEdge.value
  if(!edge||edge.group||edge.projected||event.button!==0) return
  event.preventDefault();event.stopPropagation();closeFloaters();flowMode.value='adjust'
  const start=canvasPt(event),original=edge.rel.routing?.waypoints|| (edge.rel.custom?[edge.rel.custom]:[])
  const finish=()=>{routeDraft.value=null;flowMode.value='selected'}
  pointerGesture(event,ev=>{
    const p=canvasPt(ev)
    let waypoints
    if(handle.curve) {waypoints=original.map(p=>({...p}));waypoints[handle.index]={x:p.x,y:p.y}}
    else {
      const pts=(edge.pts||[edge.a,edge.b]).map(p=>({...p}))
      const delta=handle.horizontal?p.y-start.y:p.x-start.x,axis=handle.horizontal?'y':'x'
      if(handle.straight) {
        const a={x:edge.a.x+(edge.b.x-edge.a.x)/3,y:edge.a.y+(edge.b.y-edge.a.y)/3},b={x:edge.a.x+(edge.b.x-edge.a.x)*2/3,y:edge.a.y+(edge.b.y-edge.a.y)*2/3}
        a[axis]+=delta;b[axis]+=delta;waypoints=[a,b]
      } else {pts[handle.index][axis]+=delta;pts[handle.index+1][axis]+=delta;waypoints=pts.slice(1,-1)}
    }
    if (edge.clipId) {
      if (!miniViewport(edge.clipId)) return
      waypoints = waypoints.map((point,index) => handle.curve && index !== handle.index
        ? point : miniLocalPoint(edge.clipId,point))
    }
    routeDraft.value={key:edge.key,routing:{version:1,waypoints}}
  },(ev,moved)=>{
    if(moved && routeDraft.value && (!edge.clipId || canEditMini(nodeById(edge.ownerId)))) {
      work.olnodeRelGesture({type:'patch',ownerId:edge.ownerId,relId:edge.rel.id,patch:{routing:routeDraft.value.routing,custom:null}})
    }
    finish()
  },finish)
}
function resetRoute(edge=selectedEdge.value) {
  if(!edge||edge.group||edge.projected) return
  routeCache.entries.delete(edge.key)
  work.olnodeRelGesture({type:'patch',ownerId:edge.ownerId,relId:edge.rel.id,patch:{routing:null,custom:null}})
}
function deleteSelectedEdge() {
  const edge=selectedEdge.value
  if(!edge) return
  if(edge.group) {
    const start=work.olUndo.length
    for(const {owner,rel} of edge.relations) work.olnodeRelRemove(owner.id,rel.id)
    if(work.olUndo.length>start+1) work.olUndo.splice(start+1)
  } else {
    /* edge.key 是投影分组键（from|to|kind），删除必须用真实 rel.id——否则 relationTransaction
       按 relId 找不到连线、静默失败（Delete 键与工具条「删除」全部无效，v1.1.8 修复） */
    work.olnodeRelRemove(edge.ownerId,edge.rel.id)
  }
  selectedEdgeKey.value=null;flowMode.value='idle';closeFloaters()
}
const edgeToolsStyle=computed(()=>{
  const e=selectedEdge.value,r=canvasEl.value?.getBoundingClientRect()
  if(!e||!r) return {}
  const top=Math.min(...(e.samples||[e.a,e.b]).map(p=>p.y))
  return {left:Math.max(r.left+150,Math.min(r.right-150,r.left+tx.value+e.mid.x*zoom.value))+'px',top:Math.max(r.top+45,Math.min(r.bottom-30,r.top+ty.value+top*zoom.value-26))+'px'}
})

/* ---------- 边编辑浮层（与容器右键菜单同模式：fixed + 屏幕坐标 + 不随画布缩放重定位） ---------- */
const edgeLabelInput = ref(null)
/* 避线放置（v1.0.18）：以锚点为基准沿 上/下/左/右 四方位生成候选框（与 .oc-eedit.dir-* transform 变体一一对应），
 * 统计连线路径采样点落入框内的数量（遮挡少者优先），越出画布可视区的面积占比高者罚分，
 * 同分按 上>下>右>左 偏好——浮层弹在不压住连线本体的一侧。size 缺省用估值，挂载后可按真实尺寸复检 */
function popPlacement(mid, geom, size) {
  const el = canvasEl.value
  if (!el) return { mx: mid?.x ?? 0, my: mid?.y ?? 0, dir: 'up' }
  const r = el.getBoundingClientRect()
  const sx = r.left + tx.value + (mid?.x ?? 0) * zoom.value
  const sy = r.top + ty.value + (mid?.y ?? 0) * zoom.value
  const gap = 14
  const w = size?.w || 238
  const h = size?.h || (edgeCtx.value ? 206 : 172)
  /* 几何缺失时回退旧逻辑：默认上方弹出，顶部空间不足且下方更宽敞则向下（v0.4.12 行为） */
  if (!geom || (!geom.pts && !geom.c1)) {
    const roomUp = sy - r.top
    return { mx: sx, my: sy, dir: roomUp < h + gap && r.bottom - sy > roomUp ? 'down' : 'up' }
  }
  const N = 32
  const samples = []
  for (let i = 0; i <= N; i++) {
    const p = pointAtT(geom, i / N)
    if (p) samples.push({ x: r.left + tx.value + p.x * zoom.value, y: r.top + ty.value + p.y * zoom.value })
  }
  const pref = { up: 0, down: 1, right: 2, left: 3 }
  const cands = [
    { dir: 'up', x: sx - w / 2, y: sy - gap - h },
    { dir: 'down', x: sx - w / 2, y: sy + gap },
    { dir: 'left', x: sx - gap - w, y: sy - h / 2 },
    { dir: 'right', x: sx + gap, y: sy - h / 2 }
  ]
  let best = null
  for (const rc of cands) {
    let inside = 0
    for (const p of samples) {
      if (p.x > rc.x && p.x < rc.x + w && p.y > rc.y && p.y < rc.y + h) inside++
    }
    const ix = Math.max(0, Math.min(rc.x + w, r.right) - Math.max(rc.x, r.left))
    const iy = Math.max(0, Math.min(rc.y + h, r.bottom) - Math.max(rc.y, r.top))
    const clipped = 1 - (ix * iy) / (w * h)
    const score = inside * 2 + clipped * 64 + pref[rc.dir]
    if (best === null || score < best.score) best = { score, dir: rc.dir }
  }
  return { mx: sx, my: sy, dir: best.dir }
}
function openEdgeEdit(ownerId, relId, geom) {
  const p = popPlacement(geom?.mid, geom)
  edgeEdit.value = { ownerId, relId, mx: p.mx, my: p.my, dir: p.dir }
  nextTick(() => {
    edgeLabelInput.value?.focus()
    /* 挂载后按真实尺寸复检方位（估值有偏差时纠正：锚点不变，仅切换 transform 变体） */
    const el = document.querySelector('.oc-eedit')
    if (!el || !edgeEdit.value) return
    edgeEdit.value.dir = popPlacement(geom?.mid, geom, { w: el.offsetWidth, h: el.offsetHeight }).dir
  })
}
function curRel() {
  const st=edgeEdit.value
  return st?relationEntries.value.find(e=>e.owner.id===st.ownerId&&e.rel.id===st.relId)?.rel:null
}
function patchRel(patch) {
  const st=edgeEdit.value
  const rel=curRel()
  if(!st || !rel || !work.olnodeCanWrite(st.ownerId) ||
    Object.keys(patch).every(k=>JSON.stringify(patch[k])===JSON.stringify(rel[k]))) return
  work.olnodePushUndo()
  work.olnodeRelPatchAny(st.ownerId,st.relId,patch)
}
function removeRel() {
  const st=edgeEdit.value
  if(st) work.olnodeRelRemove(st.ownerId,st.relId)
  selectedEdgeKey.value=null;flowMode.value='idle';closeFloaters()
}
function closeFloaters() {
  scopeMenuOpen.value = false
  edgeEdit.value = null
  edgeCtx.value = null
  tagPop.value = null
  citePick.value = null
  editTitle.value = null
}
function onWinDown(e) {
  if (quickPanel.value || hand.value) return
  if (editText.value && !e.target.closest?.(`[data-node-id="${editText.value.id}"]`)) commitInline()
  if (settingsOpen.value && !e.target.closest?.('.latent-canvas-settings,.draft-settings-toggle')) updateSettings(false)
  if (scopeMenuOpen.value && !e.target.closest?.('.draft-scope-menu,.draft-scope-switch-btn')) scopeMenuOpen.value = false
  if (searchOpen.value && !e.target.closest?.('.oc-search-wrap')) searchOpen.value = false
  if (tagPop.value && !e.target.closest?.('.oc-tag-pop,.oc-card-tags,.oc-card-tag-add,.draft-card-tags')) tagPop.value = null
  if (branchDropMenu.value && !e.target.closest?.('.oc-branch-drop')) {
    if (!branchDropMenu.value.title.trim()) cancelBranchDrop()
    else if (!createBranchDropNode('event')) {e.preventDefault();e.stopPropagation();return}
  }
  if (e.target.closest?.('.ow-resizer,.ow-rail,.ow-mobile-controls,.draft-canvas-head,.creation,.draft-zoom,.oc-dock-row,.or-exit,.latent-canvas-settings,.oc-tag-pop,.oc-junc-tools,.oc-branch-drop')) return
  if (!e.target.closest?.('.oc-edge-hit,.oc-elabel,.oc-route-handle,.oc-endpoint,.oc-endpoint-control,.oc-edge-tools,.oc-eedit,.oc-apt,.oc-junc,.oc-junc-label,.oc-junc-tools,.oc-branch-handle')) {
    selectedEdgeKey.value = null
    selectedJunctionKey.value = null
    hoveredBranchSpot.value = null
    flowMode.value = 'idle'
  }
  /* 浮层与其落点数据（edgeCtx）同生共死：点浮层/连线外即一并关闭 */
  if (edgeEdit.value && !e.target.closest?.('.oc-eedit, .oc-edge-hit, .oc-elabel')) {
    edgeEdit.value = null
    edgeCtx.value = null
  }
  if (citePick.value && !e.target.closest?.('.oc-pick')) citePick.value = null
  if (editTitle.value && !e.target.closest?.('.oc-title-edit')) commitTitle()
  if (groupDetailsOpen.value && !e.target.closest?.('.oc-relations-panel, .oc-group-inspector, .oc-edge-hit, .oc-elabel')) groupDetailsOpen.value = false
  if (drawerId.value && !e.target.closest?.('.oc-drawer, .oc-node, .oc-mini, .oc-ctx')) drawerId.value = null
  if (ctxMenu.value && !e.target.closest?.('.oc-ctx')) ctxMenu.value = null
  if (blankCtx.value && !e.target.closest?.('.oc-ctx')) blankCtx.value = null
  if (juncCtx.value && !e.target.closest?.('.oc-ctx, .oc-junc-hit, .oc-junc-label')) juncCtx.value = null
}

/* ---------- 节点操作 ---------- */
function onRemove(n) {
  const kids = work.olnodeChildren(n.id).length
  const label = n.title || KIND_META[n.kind]?.label || '模块'
  if (kids && !window.confirm(`删除「${label}」及其全部 ${kids} 个子模块？`)) return
  const removedScope = scopeId.value && (scopeId.value === n.id || work.olnodeDescendants(n.id).some((d) => d.id === scopeId.value))
  const removedSelection=work.selOlnodeId===n.id || work.olnodeDescendants(n.id).some(d=>d.id===work.selOlnodeId)
  if (!work.olnodeRemove(n.id)) return
  if (removedSelection) work.selOlnodeId = null
  drawerId.value = null
  if (removedScope) nextTick(() => focusScope(n.parentId || null, { animate: false, restore: false }))
}
function onDblNode(n, event) {
  if (!n) return
  if (event?.target?.closest?.('button, .oc-card-tags, .oc-card-tag-add, .oc-apt, .oc-rs')) return
  if (n.kind === 'anchor') {
    if (n.refId) work.navTo('chapters', n.refId)
    else drawerId.value = n.id
    return
  }
  if (n.kind === 'volume') {
    if (n.refId) {
      const first = work.liveChapters.find((c) => c.volumeId === n.refId)
      if (first) { work.navTo('chapters', first.id); return }
    }
    drawerId.value = n.id
    return
  }
  if (n.kind === 'cite' && !n.refId) {
    chooseCitation(n)
    return
  }
  const hitTitle = Boolean(event?.target?.closest?.('.oc-fit-title, .oc-event-title, .oc-ctitle, .oc-chead, h3'))
  const hitBody = Boolean(event?.target?.closest?.('.oc-fit-summary, .oc-event-summary, .oc-csummary, p'))
  const focus = n.kind === 'container' ? (hitBody ? 'body' : 'title') : (hitTitle ? 'title' : 'body')
  startInlineEdit(n, { focus })
}
const chapterOf = (n) => (n.kind === 'anchor' ? work.chapters.find((c) => c.id === n.refId && !c.deletedAt) : null)
function labelOf(n) {
  if (n.kind === 'anchor') return chapterOf(n)?.title || n.title || '（已删章节）'
  if (n.kind === 'volume') return work.volumes.find((v) => v.id === n.refId && !v.deletedAt)?.title || n.title || '（已删卷）'
  if (n.kind === 'cite') {
    const parsed = parseTarget(n.refId)
    const t = parsed ? targetById(parsed.kind, parsed.id) : null
    return (n.citeDisplay?.follow && t?.title) || n.title || t?.title || '引用卡'
  }
  const first = (n.text || '').split('\n').find((x) => x.trim())
  return n.title || (first || '').trim().slice(0, 40) || '（空模块）'
}
// 按来源缓存响应式摘要，拖动或缩放时不重复解析富文本。
const citeSummaries = new Map()
watch(()=>work.work?.id,()=>citeSummaries.clear())
function cardSummary(n){
  if(n.kind==='volume')return subOf(n)
  if(n.kind!=='cite')return plainText(n).trim()
  return citationSummary(n,()=>plainText(n).trim(),()=>liveSummary(n),()=>subOf(n))
}
function liveSummary(n) {
  if(!citeSummaries.has(n.refId)){
    if(citeSummaries.size>=160)citeSummaries.delete(citeSummaries.keys().next().value)
    const target=parseTarget(n.refId)
    citeSummaries.set(n.refId,computed(()=>previewFor(target)?.body?.slice(0,280)||'来源暂不可用'))
  }
  return citeSummaries.get(n.refId).value
}
function subOf(n) {
  if (n.kind === 'anchor') {
    const c = chapterOf(n)
    return c ? `${c.wordCount || 0}字 · ${STATUS_LABEL[c.status]}` : ''
  }
  if (n.kind === 'volume') {
    const chs = work.liveChapters.filter((c) => c.volumeId === n.refId)
    return chs.length ? `${chs.length}章 · ${chs.reduce((s, c) => s + (c.wordCount || 0), 0)}字` : ''
  }
  if (n.kind === 'cite') {
    const parsed = parseTarget(n.refId)
    return parsed ? KIND_LABEL[parsed.kind] || '' : '未选择目标'
  }
  return n.title ? (n.text || '').split('\n').find((x) => x.trim())?.trim().slice(0, 30) || '' : ''
}
function chooseCitation(n) {
  const rect = rectOf(n)
  if (rect) citePick.value = { nodeId: n.id, x: rect.x, y: rect.y }
}
/* 放大模块（自定义高度超出默认 30px+）显示正文全文；文本框模块始终全文 */
function showFullText(n) {
  if (n.kind === 'textbox') return true
  if (n.h == null) return false
  const base = effSize({ kind: n.kind, shape: n.shape }, cardDensity.value).h
  if (cardDensity.value === 'paper') return (n.text || '').trim().length > 0 && (rectOf(n)?.h || 0) >= 110
  return n.h >= base + 30 && (n.text || '').trim().length > 0
}
function plainText(n) {
  return String(n.text || '').replace(/\[\[([^\[\]\n]+?)\|?([^\[\]\n]*?)\]\]/g, (m, t, d) => d || t).slice(0, 600)
}
function commitTitle() {
  const st = editTitle.value
  editTitle.value = null
  if (st && st.value.trim()) work.olnodeSetTitle(st.id, st.value.trim())
}
function branchColor(n) {
  if (n.color) return n.color // 右键快捷栏手动指定色优先
  const cs = live.value.filter((x) => x.kind === 'container')
  const i = cs.findIndex((x) => x.id === n.id)
  return PALETTE[(i < 0 ? 0 : i) % PALETTE.length]
}
function nodeStyle(n) {
  const r = rectOf(n)
  if (!r) return { display: 'none' }
  const editing = editText.value && editText.value.id === n.id
  return {
    left: r.x + 'px',
    top: r.y + 'px',
    width: r.w + 'px',
    // 非容器一律显式高度：与 rectOf（连线锚点/容器派生盒）一致，高度拖拽才能生效；
    // 编辑态给足最小编辑区（否则 absolute 编辑器撑不开节点，内容不可见）
    height: n.kind === 'container' ? r.h + 'px' : editing ? Math.max(r.h, 96) + 'px' : Math.max(r.h, 36) + 'px',
    zIndex: editing ? 8 : n.kind === 'container' ? 1 : work.selOlnodeId === n.id ? 6 : 3,
    ...(n.kind === 'container' ? {
      '--bc': branchColor(n),
      '--digest-lines': Math.max(1, Math.min(8, Math.floor((r.h - (miniChains.value.has(n.id) ? 98 : 76)) / 20)))
    } : {})
  }
}
function cardTitleOf(n) {
  if (!n) return ''
  if (n.kind === 'event' || n.kind === 'note') return String(n.title || '').trim()
  return labelOf(n)
}
const isTaggableKind = (n) => Boolean(n && (n.kind === 'event' || n.kind === 'note'))
const tagPop = ref(null) // { nodeId, x, y }
const tagInput = ref('')
const tagDraftColor = ref('')
const tagColorTarget = ref(null)
const tagInputEl = ref(null)
const tagPopNode = computed(() => (tagPop.value ? nodeById(tagPop.value.nodeId) : null))
const allWorkTags = computed(() => work.olAllTags())
const tagPopStyle = computed(() => {
  if (!tagPop.value) return {}
  const maxW = 296
  const maxH = 320
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800
  return {
    left: `${Math.max(12, Math.min(vw - maxW - 12, Math.round(tagPop.value.x)))}px`,
    top: `${Math.max(12, Math.min(vh - maxH - 12, Math.round(tagPop.value.y)))}px`
  }
})
function nodeTagBadges(n) {
  if (!n || !Array.isArray(n.tags) || !n.tags.length) return []
  return n.tags.map((name) => ({ name, color: work.olTagColorOf(name) }))
}
function tagPillStyle(t) {
  const c = t?.color || '#5d6b66'
  return {
    '--tag-color': c,
    color: c,
    borderColor: `color-mix(in srgb, ${c} 38%, transparent)`,
    backgroundColor: `color-mix(in srgb, ${c} 12%, transparent)`
  }
}
function openTagPopover(n, evt = null) {
  if (!isTaggableKind(n)) return
  work.selOlnodeId = n.id
  closeFloaters()
  ctxMenu.value = null
  let x = 260
  let y = 180
  const rect = evt?.currentTarget?.getBoundingClientRect?.()
  if (rect && (rect.width || rect.height)) {
    x = rect.left
    y = rect.bottom + 8
  } else if (evt && Number.isFinite(evt.clientX) && Number.isFinite(evt.clientY)) {
    x = evt.clientX
    y = evt.clientY + 8
  }
  tagInput.value = ''
  tagDraftColor.value = ''
  tagColorTarget.value = null
  tagPop.value = { nodeId: n.id, x, y }
  nextTick(() => tagInputEl.value?.focus())
}
function submitTagInput() {
  const n = tagPopNode.value
  const name = tagInput.value.trim().slice(0, 16)
  if (!n || !name) return
  if (tagDraftColor.value) work.olTagSetColor(name, tagDraftColor.value)
  work.olnodeSetTags(n.id, [...(n.tags || []), name])
  tagInput.value = ''
  tagDraftColor.value = ''
  tagColorTarget.value = name
}
function toggleNodeTag(n, name) {
  if (!n || !name) return
  const cur = Array.isArray(n.tags) ? n.tags : []
  const next = cur.includes(name) ? cur.filter((t) => t !== name) : [...cur, name]
  work.olnodeSetTags(n.id, next)
}
function removeNodeTag(n, name) {
  if (!n || !name) return
  const next = (n.tags || []).filter((t) => t !== name)
  work.olnodeSetTags(n.id, next)
  if (tagColorTarget.value === name) tagColorTarget.value = null
}
function selectTagColor(color) {
  if (tagColorTarget.value) {
    work.olTagSetColor(tagColorTarget.value, color)
  } else {
    tagDraftColor.value = color
  }
}
const activeTagColorValue = computed(() => {
  if (tagColorTarget.value) return work.olTagColorOf(tagColorTarget.value)
  return tagDraftColor.value || (tagInput.value.trim() ? work.olTagColorOf(tagInput.value.trim()) : TAG_PALETTE[0])
})
const activeTagHasCustomColor = computed(() => {
  if (tagColorTarget.value) return Boolean(work.olTagColors?.[tagColorTarget.value])
  return Boolean(tagDraftColor.value)
})
function draftCardLayout(n) {
  const r = rectOf(n) || { w: 240, h: 160 }
  const editing = editText.value && editText.value.id === n.id
  const title = editing ? (editText.value.showTitle ? editText.value.title : '') : cardTitleOf(n)
  const summary = editing ? editText.value.text : (plainText(n).trim() || (n.kind !== 'note' ? subOf(n) : ''))
  return outlineDraftCardLayout(r, {
    kind: n.kind,
    title,
    summary,
    hasTitle: editing ? Boolean(editText.value.showTitle || String(title).trim()) : Boolean(title),
    hasSummary: editing ? true : Boolean(summary)
  })
}
function draftCardStyle(n) {
  const l = draftCardLayout(n)
  return {
    '--draft-pad-y': `${l.padY}px`,
    '--draft-pad-x': `${l.padX}px`,
    '--draft-gap-top': `${l.gapTop}px`,
    '--draft-gap-body': `${l.gapBody}px`,
    '--draft-meta-font': `${l.metaFont}px`,
    '--draft-meta-line': `${l.metaLine}px`,
    '--draft-title-font': `${l.titleFont}px`,
    '--draft-title-line': `${l.titleLine}px`,
    '--draft-title-lines': l.titleLines || 2,
    '--draft-body-font': `${l.bodyFont}px`,
    '--draft-body-line': `${l.bodyLine}px`,
    '--draft-body-lines': l.bodyLines,
    '--draft-justify': l.justify || 'flex-start'
  }
}
function draftIconSize(n) {
  return Math.round(Math.max(11, Math.min(18, 13 * draftCardLayout(n).scale)))
}

/* 形状描边多边形（viewBox 0 0 100 100，preserveAspectRatio=none 拉伸铺满节点）：
 * 菱形/平行四边形顶点恰好落在连线锚点（边界中点）上，边框与连线端点贴合 */
const SW = 1.6
function shapePoly(n) {
  if (n.shape === 'diamond') {
    return [
      [50, SW],
      [100 - SW, 50],
      [50, 100 - SW],
      [SW, 50]
    ]
      .map((p) => p.join(','))
      .join(' ')
  }
  const sk = 12
  return [
    [sk, SW],
    [100 - SW, SW],
    [100 - sk, 100 - SW],
    [SW, 100 - SW]
  ]
    .map((p) => p.join(','))
    .join(' ')
}

/* ---------- 新建与骨架模板 ---------- */
function newNodeSize(node) {
  const size = node.kind === 'container'
    ? { w: metrics.value.cardW, h: metrics.value.collapsedH }
    : effSize(node, cardDensity.value)
  return { w: size.w, h: Math.max(36, size.h) }
}
function newNodeFields(kind) {
  return { kind, title: ({ event: '新事件', note: '新便签', container: '新容器' })[kind] || '' }
}
function createPlacedNode(node, rect) {
  if (reading.value && (inlineBlocked() || boardDisabled.value)) return
  const entries = node.kind === 'anchor' ? work.liveChapters : work.liveVolumes
  if (node.refId && !entries.some(row => row.id === node.refId)) {
    window.$msg?.warning('关联的章节或卷已不存在，请重新选择')
    return
  }
  const row = work.olnodeAdd(scopeId.value, { ...node, canvasX: rect.x, canvasY: rect.y })
  if (!row) return
  work.selOlnodeId = row.id
  composition.attach(row,rect)
  if (row.kind === 'cite') chooseCitation(row)
  if (repeatPlacement.value && repeatableTool(node.kind) && row.workId === work.work?.id) placement.start(node)
}
const repeatPlacement = ref(false)
function confirmPlacement(event) {
  if (event.detail > 1 && repeatPlacement.value) return
  placement.confirm(event)
  if (placementDraft.value) placement.move(event)
}
const placement = useOutlinePlacement({ canvasPoint: canvasPt, nodeSize: newNodeSize, snap, create: createPlacedNode })
const { draft: placementDraft, ghost: placementGhost } = placement
watch([quickPanel,drawTool,placementDraft,viewMulti],values=>{
  if (values.some(Boolean)) sketchActive.value=false
})
watch(placementDraft, draft => { if (!draft) repeatPlacement.value = false })
const placementTool = computed(() => ADD_TOOLS.find(tool => tool.kind === placementDraft.value?.kind))
function startPlacement(kind, fields = {}) {
  repeatPlacement.value = false
  if (!work.work || !canvasEl.value || inlineBlocked()) return
  if (viewMulti.value) toggleMulti()
  cancelGesture?.()
  if (kind==='container' && features.value.containers) return composition.begin(kind)
  composition.clear()
  closeFloaters()
  drawerId.value = null
  ctxMenu.value = null
  blankCtx.value = null
  juncCtx.value = null
  selectedEdgeKey.value = null
  flowMode.value = 'idle'
  placement.start({ ...newNodeFields(kind), ...fields })
}
watch([scopeId, () => work.work?.id], () => {
  sketchActive.value=false
  placement.cancel()
  releaseHand()
  quickPanel.value=null
}, { flush: 'sync' })
function onCanvasDoubleClick(e) {
  if (!placementDraft.value && !placement.consumePlacementDoubleClick()) openCardDraft(e,canvasPt(e))
}
function addNodeAt(kind, pt, fields = {}) {
  const s = newNodeSize({ kind })
  const spot = freeSpotFor(
    [...visNodes.value.map((n) => rectOf(n)).filter(Boolean), ...miniItems.value.map((i) => rectOf(i.node)).filter(Boolean)],
    s,
    pt.x - s.w / 2,
    pt.y - s.h / 2
  )
  const row = work.olnodeAdd(scopeId.value, {
    kind,
    title: kind === 'event' ? '新事件' : kind === 'container' ? '新容器' : '',
    canvasX: spot.x,
    canvasY: spot.y,
    ...fields
  })
  if (!row) return null
  work.selOlnodeId = row.id
  composition.attach(row,{...spot,...s})
  return row
}
function addNode(kind, fields = {}) {
  const el = canvasEl.value
  const pt = el ? { x: (el.clientWidth / 2 - tx.value) / zoom.value, y: (el.clientHeight / 2 - ty.value) / zoom.value } : { x: 120, y: 120 }
  const row = addNodeAt(kind, pt, kind === 'note' ? { title: '新便签' } : kind === 'cite' ? { title: '' } : { ...fields })
  if (row && kind === 'cite') {
    const p = posOf(row)
    if (p) citePick.value = { nodeId: row.id, x: p.x, y: p.y }
  }
  return row
}
function onCitePick(t) {
  const st = citePick.value
  citePick.value = null
  if (st) work.olnodeSetCite(st.nodeId, t)
}
/* 画布插图与参考便签。选择文件或等待图片解码时，继续核对最初的作品、层级和节点。 */
function openCanvasImages(node = null, { show = false, files, point, host } = {}) {
  if (!work.work || !canvasEl.value || quickPanel.value || boardPreview.value || cancelGesture ||
      tidyPreview.value || longEditor?.active.value || editText.value || branchDropMenu.value) return
  if (node && node !== nodeById(node.id)) return
  placement.cancel()
  if (drawTool.value) composition.clear()
  closeFloaters()
  ctxMenu.value = blankCtx.value = null
  const owner = work.work, scope = scopeId.value, current = boardData.current.value
  const size = viewportSize()
  const location = point || { x:(size.w/2-tx.value)/zoom.value,y:(size.h/2-ty.value)/zoom.value }
  const rect = node && rectOf(node)
  const parentId = host?.id || scope
  const valid = () => canvasActiveBound && scopeId.value === scope && boardData.current.value === current &&
    !boardDisabled.value && !boardPreview.value && (!host || nodeById(host.id) === host)
  function add(readerCover) {
    if (!valid() || work.work !== owner || !work.olnodeCanWrite(parentId)) return false
    const occupied = host ? work.olnodes.filter(n=>n.parentId===parentId && !n.deletedAt)
      .map(n=>({x:n.canvasX ?? 0,y:n.canvasY ?? 0,...sizeOf(n)})) : boardCards.value
    const size = {w:252,h:176}
    const spot = host ? freeSpotFor(occupied,size,location.x-size.w/2,location.y-size.h/2)
      : nearPointer(location,size,occupied,{x:(12-tx.value)/zoom.value,y:(12-ty.value)/zoom.value,
          w:(viewportSize().w-24)/zoom.value,h:(viewportSize().h-24)/zoom.value})
    const row = {id:uid(),kind:'note',parentId,readerCover,title:readerCover.alt || '参考图',
      canvasX:spot.x,canvasY:spot.y,...size}
    const board = host ? current : composition.membership(row,{...spot,...size})
    const plan = planLinkedNode(work.olnodes,row,null,{board,uid})
    if (!plan || !work.olnodeApplyBoard(plan.board,plan.nodePatch)) return false
    if (viewMulti.value) toggleMulti()
    work.selOlnodeId = row.id
    if (host) nextTick(()=>fitMini(host.id))
    else if (spot.x*zoom.value+tx.value+size.w*zoom.value>viewportSize().w)
      centerOn(spot.x+size.w/2,spot.y+size.h/2)
    return true
  }
  quickPanel.value = { mode:'images',show,files,node,owner,board:current,scopeId:parentId,valid,add,
    ratio:rect ? rect.w/rect.h : 252/176,
    original:node && { parentId:node.parentId,kind:node.kind,title:node.title,text:node.text,html:node.html,readerCover:node.readerCover } }
}
function overCanvasImage(event) {
  if (!event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  event.dataTransfer.dropEffect = boardDisabled.value ? 'none' : 'copy'
}
function receiveCanvasImage(event) {
  if (!event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  event.stopPropagation()
  const files = Array.from(event.dataTransfer.files)
  const id = event.target.closest?.('[data-node-id]')?.dataset.nodeId
  const hostId = event.target.closest?.('[data-mini-surface]')?.dataset.miniSurface
  const node = id && nodeById(id)
  const at = canvasPt(event)
  if (hostId && node?.id === hostId) {
    const point = miniLocalPoint(hostId,at)
    if (point) openCanvasImages(null,{files,point,host:node})
  } else if (!id || node) openCanvasImages(node || null,{files,point:at})
}
function openStories(save = false, seed = '') {
  if (!work.work || !canvasEl.value || cancelGesture || boardPreview.value || tidyPreview.value ||
      editText.value || longEditor?.active.value || branchDropMenu.value || quickPanel.value) return
  placement.cancel()
  if (drawTool.value) composition.clear()
  closeFloaters()
  const owner = work.work, scope = scopeId.value, current = boardData.current.value
  const selected = viewMulti.value ? [...picked] : work.selOlnodeId ? [work.selOlnodeId] : []
  const size = viewportSize()
  const geometry = () => boardCards.value.map(({id,x,y,w,h}) => ({id,x,y,w,h}))
  const cards = geometry(), original = JSON.stringify(cards)
  quickPanel.value = {
    mode:'templates', save,seed, ids:selected, cards, board:current, scopeId:scope, workId:owner.id,
    center:{ x:(size.w/2-tx.value)/zoom.value, y:(size.h/2-ty.value)/zoom.value },
    valid:() => work.work === owner && scopeId.value === scope && current === boardData.current.value &&
      !boardDisabled.value && !boardPreview.value && JSON.stringify(geometry()) === original
  }
}
function insertedStory(plan) {
  quickPanel.value = null
  if (viewMulti.value) toggleMulti()
  selectedEdgeKey.value = selectedJunctionKey.value = null
  work.selOlnodeId = plan.ids[0]
  fitLayer(false, plan.bounds)
}
function applyTemplate(t) {
  work.olnodePushUndo(true)
  const created = work.olnodeBulkAdd(t.rows)
  if (!created?.length) return
  for (const e of t.edges) {
    const src = created[e.from]
    const dst = created[e.to]
    if (!src || !dst) continue
    work.olnodeSetRels(src.id, [
      ...work.olnodeRelsOf(src.id),
      { id: uid(), toId: dst.id, label: e.label || '', kind: e.kind || '关联', arrows: '->', style: '' }
    ])
  }
  nextTick(fitView)
}

/* ---------- 断线定位 / 闪烁 ---------- */
const brokenCycle = ref(0)
const arrowsGlyph = (a) => ({ '->': '→', '<->': '↔', '--': '—' }[a] || '→')
const edgeStyleLabel = computed(() => (work.canvasPrefs.edgeStyle === 'ortho' ? '折线' : '曲线'))
/* 自定义模块类型（8.8.2-G2）：mtype 循环赋值（无 → 类型1 → … → 无） */
const mtypeColorOf = (name) => work.olTypes.find((t) => t.name === name)?.color || 'var(--text-dim)'
function cycleMtype(n) {
  const names = work.olTypes.map((t) => t.name)
  const i = names.indexOf(n.mtype || '')
  work.olnodeSetMtype(n.id, names[(i + 1) % (names.length + 1)] || '')
}
function locateBroken(list) {
  if (!list.length) return
  const n = list[brokenCycle.value % list.length]
  brokenCycle.value++
  work.selOlnodeId = n.id
  revealNode(n.id)
}
function applyFocusRequest() {
  if (!work.canvasFocusTick || work.canvasFocusHandled === work.canvasFocusTick) return
  work.canvasFocusHandled = work.canvasFocusTick
  if (work.selOlnodeId) revealNode(work.selOlnodeId)
  else focusScope(null)
}
watch(() => work.canvasFocusTick, applyFocusRequest)
/* 撤销/删除导致当前层容器失效时，回到根层，避免停在一个不存在的画布。 */
watch(scopeId, (id) => {
  tidyPreview.value = null
  cancelGesture?.()
  if ((work.canvasPrefs.scopeId || null) !== id) {
    work.canvasPrefs.scopeId = id
    work.saveCanvasPrefs()
  }
})

/* ---------- 键盘 / 生命周期 ---------- */
let canvasActiveBound = false
function bindCanvasActive() {
  if (canvasActiveBound) return
  canvasActiveBound = true
  if (outlineWorkspace) outlineWorkspace.actions.value = { add: startPlacement, settings: () => updateSettings(true) }
  window.addEventListener('outline-command', outlineCommand)
  window.addEventListener('keydown', onKey)
  window.addEventListener('keyup', releaseHand)
  window.addEventListener('blur', releaseHand)
  window.addEventListener('mousedown', onWinDown, true)
  window.addEventListener('mousedown', onMiniOutside, true)
  window.addEventListener('pointercancel', cancelMiniPointer, true)
  window.addEventListener('lostpointercapture', cancelMiniPointer, true)
  window.addEventListener('resize', positionSettings)
  if (!juncFlashTimer) juncFlashTimer = setInterval(() => juncFlashTick.value++, 400)
}
function unbindCanvasActive() {
  if (!canvasActiveBound) return
  navigationRevision++
  frames.open=false
  frames.exit()
  canvasActiveBound = false
  window.removeEventListener('outline-command', outlineCommand)
  if (outlineWorkspace) outlineWorkspace.actions.value = null
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('keyup', releaseHand)
  window.removeEventListener('blur', releaseHand)
  releaseHand()
  flushMiniPrefs()
  quickPanel.value=null
  placement.cancel()
  window.removeEventListener('mousedown', onWinDown, true)
  window.removeEventListener('mousedown', onMiniOutside, true)
  window.removeEventListener('pointercancel', cancelMiniPointer, true)
  window.removeEventListener('lostpointercapture', cancelMiniPointer, true)
  activeMiniId.value = null
  window.removeEventListener('resize', positionSettings)
  clearInterval(juncFlashTimer)
  juncFlashTimer = 0
}
function measureToolbar() {
  const el=toolbarRoot.value
  if (!el?.clientWidth) return
  toolSize.width=el.clientWidth
  toolSize.height=el.clientHeight
}
onMounted(() => {
  if (outlineWorkspace) {
    measureToolbar()
    // 父工作区挂载后才确定侧栏宽度，首次排版不能依赖下一帧的 ResizeObserver。
    nextTick(measureToolbar)
    toolObserver = new ResizeObserver(measureToolbar)
    toolObserver.observe(toolbarRoot.value)
  }
  bindCanvasActive()
  if (!ai.loaded) ai.loadSettings() // 保障入口置灰判定基于已装载的配置（幂等）
  // 首次浏览只计算缺失位置和端口。旧内嵌文本框仍在容器原层展示。
  nextTick(() => {
    if (!restoreCamera(scopeId.value) && !scopeEmpty.value) fitLayer(true)
    applyFocusRequest()
  })
})
watch(() => [outlineWorkspace?.leftVisible.value,outlineWorkspace?.rightVisible.value,focused.value],
  () => nextTick(measureToolbar),{flush:'post'})
onActivated(() => {
  bindCanvasActive()
})
onDeactivated(() => {
  sketchActive.value=false
  composition.clear()
  boardPreview.value=null
  cancelTidy()
  saveCamera()
  cancelGesture?.()
  clearMiniTransitions()
  unbindCanvasActive()
})
watch(() => work.work?.id, () => {
  tidyPreview.value = null
  settingsOpen.value = false
  scopeMenuOpen.value = false
  searchOpen.value = false
  cancelGesture?.()
  routeCache.clear()
  selectedEdgeKey.value=null
  routeDraft.value=null
  connecting.value=null
  flowMode.value='idle'
  drawerId.value=null
  nextTick(() => { if (!restoreCamera(scopeId.value)) fitLayer(true) })
})
onBeforeUnmount(() => {
  toolObserver?.disconnect()
  cancelTidy()
  unbindCanvasActive()
  saveCamera()
  cancelGesture?.()
  clearMiniTransitions()
  routeCache.clear()
})
</script>

<template>
  <div ref="toolbarRoot" class="om-wrap" :style="reading?{'--or-top':toolbar.headHeight+'px','--or-bottom':toolbar.bottomInset+'px'}:null" :class="{ 'oc-reading':reading, 'oc-compact': work.canvasPrefs.density === 'compact', 'oc-root-scope': !scopeId, 'oc-empty-scope': scopeEmpty, 'oc-background-visible': canvasOpacity < 100 }">

    <OutlineFrames v-if="reading && (frames.open || frames.active)" :frames="frames" :scope-title="scopeTitle" :node-by-id="nodeById"/>
    <OutlineExport v-if="quickPanel?.mode==='export'" :request="quickPanel" @close="quickPanel=null"/>
    <OutlineCanvasImages v-else-if="quickPanel?.mode==='images'" :request="quickPanel" @close="quickPanel=null"/>
    <OutlineCitation v-else-if="quickPanel?.mode==='reference'" :request="quickPanel" @close="quickPanel=null"/>
    <OutlineStoryTemplates v-else-if="quickPanel?.mode==='templates'" :request="quickPanel" @inserted="insertedStory" @close="quickPanel=null"/>
    <OutlineQuickPanel v-else-if="quickPanel" :mode="quickPanel.mode" :chapters="work.liveChapters" :volumes="work.liveVolumes"
      :unified="!!work.canvasPrefs.unifiedWheel" @chapter="pickChapter" @close="quickPanel=null"/>
    <div v-if="tidyPreview" class="or-preview" @mousedown.stop>
      <div role="dialog" aria-label="整理预览">
        <span>{{viewMulti && picked.size ? '整理所选' : '整理当前层'}} · {{tidyPreview.positions.size}} 项移动</span>
        <button type="button" @click="cancelTidy">取消</button>
        <button type="button" class="apply" @click="commitTidy">应用</button>
      </div>
    </div>
    <div v-if="outlineWorkspace" v-show="!focused" class="draft-canvas-head" :inert="!!tidyPreview">
     <div v-if="drawTool" class="or-draw-hint" role="status">
       <Glyph :name="drawTool==='container'?'container':'bands'"/><span>{{ drawHint }}</span>
       <button type="button" class="or-action or-text" @click="cancelDrawing">取消 Esc</button>
     </div>
     <template v-else-if="reading">
       <button class="or-action or-structure" type="button" title="故事结构" aria-label="故事结构" :aria-expanded="outlineWorkspace.leftVisible.value" @click="outlineWorkspace.toggle('left')"><Glyph name="leftPanel"/></button>
       <nav class="or-path" aria-label="大纲层级">
         <strong :title="work.work?.title">{{work.work?.title}}</strong>
         <Glyph name="chevron" :size="13"/>
         <button type="button" @click="focusScope(null)" :aria-current="!scopeId?'page':null">全书情节</button>
         <template v-for="c in trailButtons" :key="c.id">
           <Glyph name="chevron" :size="12"/>
           <button type="button" :aria-current="c.id===scopeId?'page':null" :title="c.title" @click="focusScope(c.id)">{{c.title}}</button>
         </template>
       </nav>
       <button v-if="scopeMenuItems.length" ref="scopeSwitchBtn" type="button" class="or-action draft-scope-switch-btn" aria-haspopup="menu" :aria-expanded="scopeMenuOpen" aria-label="切换层级" :title="scopeCrumbsList.map(c=>c.title).join(' › ')" @click.stop="updateScopeMenu(!scopeMenuOpen)"><Glyph name="chevron" :size="13"/></button>
       <div class="or-spacer"></div>
       <button class="or-action" type="button" :disabled="historyDisabled||!work.olUndo.length" aria-label="撤销" title="撤销 Ctrl+Z" @click="applyCanvasHistory('undo')"><Glyph name="undo"/></button>
       <button class="or-action" type="button" :disabled="historyDisabled||!work.olRedo.length" aria-label="重做" title="重做 Ctrl+Y" @click="applyCanvasHistory('redo')"><Glyph name="undo" class="or-mirror"/></button>
       <i class="or-sep"></i>
       <template v-if="!toolbar.compact">
         <button type="button" class="or-action or-text" :disabled="scopeEmpty" @click="tidyAll"><Glyph name="tidy" :size="15"/>整理</button>
         <button type="button" class="or-action or-text" :disabled="bookEmpty" @click="overview"><Glyph name="fold" :size="15"/>收起总览</button>
       </template>
       <NDropdown trigger="click" placement="bottom-end" :options="moreActions" @select="runMoreAction">
         <button ref="settingsTrigger" class="or-action draft-settings-toggle" type="button" aria-label="更多" title="更多" aria-haspopup="menu"><Glyph name="more"/></button>
       </NDropdown>
       <div class="or-view-switch" role="group" aria-label="大纲视图">
         <button type="button" aria-pressed="true" title="画布视图">画布</button>
         <button type="button" aria-pressed="false" :disabled="!!work.aiApplying || !!ui.autosave?.restoring" @click="switchToText">文本</button>
       </div>
       <button ref="focusButton" class="or-action" type="button" aria-label="专注模式" title="专注模式 F" @click="toggleFocus"><Glyph name="expand"/></button>
       <button class="or-action" type="button" :disabled="bookEmpty" title="节点详情" aria-label="节点详情" :aria-expanded="outlineWorkspace.rightVisible.value" @click="outlineWorkspace.toggle('right')"><Glyph name="rightPanel"/></button>
     </template>
    </div>
     <Teleport to=".app-root">
       <div v-if="scopeMenuOpen" ref="scopeMenuEl" class="draft-scope-menu" :style="scopeMenuPosition" role="menu" aria-label="大纲层级切换" @mousedown.stop>
         <button type="button" role="menuitem" class="draft-scope-item" :class="{ active: !scopeId }" @click="pickScopeFromMenu(null)"><span>全书情节</span><small>{{ rootLayerCount }} 项</small></button>
         <button v-for="item in scopeMenuItems" :key="item.id" type="button" role="menuitem" class="draft-scope-item" :class="{ active: item.id === scopeId }" :style="{ '--depth': item.depth }" @click="pickScopeFromMenu(item.id)"><span>{{ item.title }}</span><small>{{ item.count }} 项</small></button>
       </div>
     </Teleport>
       <Teleport to="body">
         <section v-if="settingsOpen" ref="settingsPanel" class="latent-canvas-settings" :style="settingsPosition" role="dialog" aria-label="画布设置" tabindex="-1">
           <header><h2>画布设置</h2><button type="button" class="latent-canvas-settings-close" aria-label="关闭画布设置" @click="updateSettings(false)"><Glyph name="close" :size="16"/></button></header>
           <div class="latent-canvas-settings-row">
             <span>连线形状</span>
             <div class="latent-canvas-settings-segment" role="group" aria-label="连线形状">
               <button type="button" :aria-pressed="work.canvasPrefs.edgeStyle !== 'ortho'" @click="setPref('edgeStyle', 'bezier')">曲线</button>
               <button type="button" :aria-pressed="work.canvasPrefs.edgeStyle === 'ortho'" @click="setPref('edgeStyle', 'ortho')">折线</button>
             </div>
           </div>
           <label class="latent-canvas-settings-range">
             <span>连线粗细</span><output>{{ edgeWidthModel.toFixed(1) }} px</output>
             <input v-model.number="edgeWidthModel" type="range" min="0.8" max="5" step="0.2" aria-label="连线粗细">
           </label>
           <label class="latent-canvas-settings-range">
             <span>箭头大小</span><output>{{ arrowSizeModel.toFixed(1) }}×</output>
             <input v-model.number="arrowSizeModel" type="range" min="0.5" max="3" step="0.1" aria-label="箭头大小">
           </label>
           <div class="latent-canvas-settings-row">
             <span title="开启后小画布也用滚轮平移、Ctrl + 滚轮缩放">统一大小画布滚轮操作</span>
             <button type="button" class="latent-canvas-settings-switch" role="switch" aria-label="统一大小画布滚轮操作"
               :aria-checked="!!work.canvasPrefs.unifiedWheel" @click="setPref('unifiedWheel', !work.canvasPrefs.unifiedWheel)"></button>
           </div>
           <div class="latent-canvas-settings-row">
             <span>显示点阵</span>
             <button type="button" class="latent-canvas-settings-switch" role="switch" aria-label="显示点阵" :aria-checked="dotsVisible" @click="setPref('showDots', !dotsVisible)"></button>
           </div>
           <div class="latent-canvas-settings-row">
             <span>网格吸附</span>
             <button type="button" class="latent-canvas-settings-switch" role="switch" aria-label="网格吸附" :aria-checked="!!work.canvasPrefs.snap" @click="setPref('snap', !work.canvasPrefs.snap)"></button>
           </div>
           <div class="latent-canvas-settings-row">
             <span>对象吸附与辅助线</span>
             <button type="button" class="latent-canvas-settings-switch" role="switch" aria-label="对象吸附与辅助线" :aria-checked="work.canvasPrefs.objectSnap !== false" @click="setPref('objectSnap', work.canvasPrefs.objectSnap === false)"></button>
           </div>
         </section>
       </Teleport>
    <button v-if="focused" ref="exitButton" class="or-exit" type="button" title="退出专注 Esc" @click="toggleFocus"><Glyph name="expand" :size="15"/>退出专注</button>
    <div v-if="drawTool && focused" class="or-draw-hint or-floating-hint" role="status">
      <span>{{ drawHint }}</span><button type="button" class="or-action or-text" @click="cancelDrawing">取消 Esc</button>
    </div>
    <OutlineDock v-if="reading" :inert="!!tidyPreview" :layout="toolbar" :tools="ADD_TOOLS" :active="drawTool || (viewMulti?'multi':placementDraft?.kind||'select')" @band="composition.bandCommand"
      :zoom="zoom" :empty="scopeEmpty" :chapters="anchorMenuOptions" :volumes="volumeMenuOptions"
      :repeat="repeatPlacement" @select="selectTool" @link="onModuleSelect" @zoom="zoomFromDock" @fit="fitView"/>
    <template v-else-if="outlineWorkspace">
     <div class="draft-create creation glass oc-module-tools"><button type="button" class="tool" :class="{chosen:!viewMulti&&!placementDraft}" aria-label="选择" title="退出放置或多选" @click="placement.cancel(); viewMulti&&toggleMulti()"><Glyph name="pointer"/><span>选择</span></button><i></i><template v-for="tool in ADD_TOOLS" :key="tool.kind"><NDropdown v-if="tool.kind==='anchor'||tool.kind==='volume'" trigger="click" :options="tool.kind==='anchor'?anchorMenuOptions:volumeMenuOptions" @select="onModuleSelect(tool.kind,$event)"><button type="button" class="tool" :title="'添加'+(tool.kind==='anchor'?'章节':tool.label)" :class="{ chosen: placementDraft?.kind === tool.kind, 'oc-placement-active': placementDraft?.kind === tool.kind }"><Glyph :name="tool.kind==='anchor'?'anchor':'volume'"/><span>{{tool.kind==='anchor'?'章节':tool.label}}</span></button></NDropdown><button v-else type="button" class="tool" :title="'添加'+tool.label" :aria-pressed="placementDraft?.kind === tool.kind" :class="{ chosen: placementDraft?.kind === tool.kind, 'oc-placement-active': placementDraft?.kind === tool.kind }" @click="startPlacement(tool.kind)"><Glyph :name="tool.kind==='cite'?'link':tool.kind==='textbox'?'text':tool.kind"/><span>{{tool.label}}</span></button></template></div>
     <div class="draft-zoom zoom glass"><button type="button" class="btn" aria-label="缩小" @click="zoom=Math.max(.3,zoom-.15)">−</button><button type="button" class="draft-percent" title="恢复 100%" @click="zoom=1">{{Math.round(zoom*100)}}%</button><button type="button" class="btn" aria-label="放大" @click="zoom=Math.min(2.2,zoom+.15)">+</button><i></i><button type="button" class="btn" @click="fitView"><Glyph name="expand" :size="13"/>总览</button></div>
     <div v-if="!scopeEmpty" class="draft-legend legend"><span><i></i>情节推进</span><span><i class="dashed"></i>关联与伏笔</span></div>
    </template>

    <div v-if="!outlineWorkspace" class="oc-workspace-head"><div><div class="oc-eyebrow">OUTLINE · 故事大纲</div><h1>{{ scopeTitle }}<small v-if="scopeId">容器内部</small></h1><p>{{ scopeMetaText }}</p></div><div class="oc-head-actions"><button type="button" @click="overview">总览</button><button type="button" @click="expandAllDeep">展开全部</button><button type="button" @click="collapseAllDeep">收起全部</button><button type="button" @click="tidyAll">整理布局</button><button type="button" @click="work.outlineView='text'">文本视图</button><TaskLauncher module="outline" /></div></div>
    <div v-if="!outlineWorkspace || searchOpen" :class="outlineWorkspace ? 'draft-canvas-search' : 'oc-scopebar'">
      <button v-if="!outlineWorkspace && scopeId" class="oc-back" type="button" title="返回上一级" @click="goBack"><OIcon name="back" :size="12" /> 上一级</button>
      <nav v-if="!outlineWorkspace" class="oc-crumbs" aria-label="大纲层级">
        <template v-for="(c, i) in scopeCrumbsList" :key="c.id || 'root'">
          <i v-if="i">›</i>
          <button type="button" :aria-current="c.id === scopeId ? 'page' : undefined" @click="focusScope(c.id)">{{ c.title }}</button>
        </template>
      </nav>
      <span v-if="!outlineWorkspace" class="oc-scope-meta">{{ scopeMetaText }}</span>
      <div class="oc-scope-tools">
        <div class="oc-search-wrap">
          <label class="oc-search">
            <OIcon name="search" :size="12" />
            <input ref="searchEl" v-model="searchQuery" placeholder="搜索全部层级…" aria-label="搜索全部层级" @focus="searchOpen = true" @input="searchOpen = true" @keydown.esc="searchOpen = false" />
            <kbd>Ctrl K</kbd>
          </label>
          <div v-if="searchOpen && searchQuery.trim()" class="oc-search-results">
            <button v-for="r in searchResults" :key="r.node.id" type="button" class="oc-search-item" @click="selectSearchResult(r.node.id)">
              <span class="oc-kind-tag">{{ r.kind }}</span>
              <span style="min-width:0"><b>{{ r.node.title || '（未命名）' }}</b><small>{{ r.path }}</small></span>
            </button>
            <p v-if="!searchResults.length" style="padding:8px;font-size:10px;color:var(--text-dim);margin:0">没有匹配的模块。</p>
          </div>
        </div>
      </div>
    </div>
    <div v-if="!outlineWorkspace" class="om-toolbar oc-toolbar">
      <div class="oc-module-tools">
        <template v-for="tool in ADD_TOOLS" :key="tool.kind">
          <NDropdown v-if="tool.kind === 'anchor' || tool.kind === 'volume'" trigger="click" :options="tool.kind === 'anchor' ? anchorMenuOptions : volumeMenuOptions" @select="onModuleSelect(tool.kind, $event)">
            <button type="button" :title="'添加'+tool.label" :class="{ chosen: placementDraft?.kind === tool.kind, 'oc-placement-active': placementDraft?.kind === tool.kind }"><OIcon :name="tool.icon" :size="14" />{{ tool.label }}</button>
          </NDropdown>
          <button v-else type="button" :title="'添加'+tool.label" :aria-pressed="placementDraft?.kind === tool.kind" :class="{ chosen: placementDraft?.kind === tool.kind, 'oc-placement-active': placementDraft?.kind === tool.kind }" @click="startPlacement(tool.kind)"><OIcon :name="tool.icon" :size="14" />{{ tool.label }}</button>
        </template>
      </div>
      <button class="oc-chip" type="button" :class="{on:viewMulti}" :aria-pressed="viewMulti" @click="toggleMulti">多选</button>
      <span class="oc-count">{{ visNodes.length }} 模块 · {{ edges.length }} 连线</span>
      <div class="oc-line-modes" aria-label="连线样式"><button type="button" :aria-pressed="work.canvasPrefs.edgeStyle !== 'ortho'" @click="setPref('edgeStyle','bezier')">流畅曲线</button><button type="button" :aria-pressed="work.canvasPrefs.edgeStyle === 'ortho'" @click="setPref('edgeStyle','ortho')">圆角折线</button></div>
      <NPopover trigger="click" :show-arrow="false">
        <template #trigger>
          <span class="oc-chip" title="画布设置：连线粗细等"><OIcon name="gear" :size="12" /> 设置</span>
        </template>
        <div class="oc-settings"><div class="oc-settings-options"><button type="button" class="oc-chip" :class="{on:work.canvasPrefs.snap}" @click="setPref('snap',!work.canvasPrefs.snap)">网格吸附</button><button class="oc-chip" type="button" @click="setPref('density',work.canvasPrefs.density==='compact'?'detail':'compact')">{{ work.canvasPrefs.density==='compact'?'切换详细卡片':'切换紧凑卡片' }}</button><button v-if="work.olBroken.tails.length" class="oc-chip" type="button" @click="locateBroken(work.olBroken.tails)">烂尾 {{ work.olBroken.tails.length }}</button><button v-if="work.olBroken.missing.length" class="oc-chip" type="button" @click="locateBroken(work.olBroken.missing)">缺铺垫 {{ work.olBroken.missing.length }}</button></div>
          <div class="oc-settings-row">
            <span class="oc-settings-label">画布透明度</span>
            <NSlider v-model:value="canvasOpacityModel" :min="0" :max="100" :step="1" style="width: 150px" />
            <span class="oc-settings-val">{{ canvasOpacity }}%</span>
          </div>
          <div class="oc-settings-row">
            <span class="oc-settings-label">连线粗细</span>
            <NSlider v-model:value="edgeWidthModel" :min="0.8" :max="5" :step="0.2" style="width: 150px" />
            <span class="oc-settings-val">{{ (work.canvasPrefs.edgeWidth || 1.6).toFixed(1) }}px</span>
          </div>
          <div class="oc-settings-row">
            <span class="oc-settings-label">箭头大小</span>
            <NSlider v-model:value="arrowSizeModel" :min="0.5" :max="3" :step="0.1" style="width: 150px" />
            <span class="oc-settings-val">{{ (work.canvasPrefs.arrowSize || 1).toFixed(1) }}×</span>
          </div>
          <div class="oc-settings-tip">画布透明度只影响底色与点阵，模块和连线保持不透明；线型与箭头方向在连线编辑浮层中按条设置。</div>
        </div>
      </NPopover>
      <button class="om-btn" title="撤销 (Ctrl+Z)" @click="applyCanvasHistory('undo')">↶</button>
      <button class="om-btn" title="重做 (Ctrl+Y)" @click="applyCanvasHistory('redo')">↷</button>
      <div class="oc-zoom-controls"><button class="om-btn" title="缩小" @click="zoom = Math.max(0.3, zoom - 0.15)"><OIcon name="minus" :size="13" /></button>
      <button class="oc-zoom" title="恢复 100% 缩放" @click="zoom = 1">{{ Math.round(zoom * 100) }}%</button>
      <button class="om-btn" title="放大" @click="zoom = Math.min(2.2, zoom + 0.15)"><OIcon name="plus" :size="13" /></button>
      <button class="om-btn text" title="适应当前层" @click="fitView">适应</button></div>
    </div>

    <div v-if="outlineWorkspace&&(scopedRelations.external.in.size||scopedRelations.external.out.size)" class="draft-cross-lanes" aria-label="跨层故事关系">
      <template v-for="[direction,label] in [['in','前接'],['out','后续']]" :key="direction"><button v-for="id in [...scopedRelations.external[direction]]" :key="direction+id" type="button" @click="revealNode(id)"><small>{{label}}</small><span>{{nodeById(id)?labelOf(nodeById(id)):'外部情节'}}</span><Glyph name="chevron" :size="11"/></button></template>
    </div>
    <div ref="canvasEl" :inert="!!tidyPreview" class="om-canvas oc-canvas" :data-flow-state="flowMode"
      @dragover.capture="overCanvasImage" @drop.capture="receiveCanvasImage"
      @mousedown.capture="capturePlacement" @mousedown="startCanvasGesture" @wheel.prevent="onWheelC" @dblclick.self="onCanvasDoubleClick" @contextmenu.prevent="onCanvasCtx">
      <OutlineIdeas v-if="ideaNode && reading" :key="ideaOwner" :owner="ideaOwner" :board="boardData.current.value"
        :disabled="boardDisabled || !canMoveCard(ideaNode)" :rect="rectOf(ideaNode)" :rects="boardCards" :size="newNodeSize({kind:'event'})"
        @close="ideaOwner=''" @created="onIdeaCreated"/>
      <OutlineSketch v-if="reading && (sketchActive || projectedSketches.length)" ref="sketchLayer"
        :active="sketchActive" :rows="projectedSketches" :positions="sketchActive ? sketchPositions : null"
        :scope="scopeId" :zoom="zoom" :tx="tx" :ty="ty" :names="sketchNames" :board="boardData.current.value"
        :disabled="boardDisabled || !!boardPreview" @pref="setPref" @close="sketchActive=false" />
      <OutlineTrace v-if="tracePanel && !drawTool && !placementDraft && !quickPanel" :panel="tracePanel"
        @change="trace.change" @close="trace.close" @locate="trace.locate" />
      <div v-if="hand || handDragging" class="or-canvas-hand" :class="{dragging:handDragging}"
        @mousedown.stop.prevent="panWithHand" @click.stop @dblclick.stop @contextmenu.stop.prevent></div>
      <div
        v-if="placementDraft && !hand && !handDragging"
        class="oc-placement-surface"
        @pointerenter="placement.move"
        @pointermove="placement.move"
        @pointerleave="placement.leave"
        @mousedown.stop.prevent
        @click.stop="confirmPlacement"
        @contextmenu.stop.prevent="placement.cancel"
      >
        <span class="oc-placement-hint" role="status">
          <button v-if="reading && repeatableTool(placementDraft.kind)" type="button" class="or-repeat"
            :aria-pressed="repeatPlacement" @click.stop="repeatPlacement=!repeatPlacement">
            <Glyph v-if="repeatPlacement" name="check" :size="12"/>连续放置
          </button>
          {{ repeatPlacement ? '点击放置 · Esc 退出' : '点击画布放置 · Esc 取消' }}
        </span>
      </div>
      <div v-if="drawTool" class="or-draw-surface" @click.stop @dblclick.stop @contextmenu.stop.prevent="cancelDrawing"></div>
      <div v-if="!outlineWorkspace" class="oc-canvas-surface" :style="{ opacity: canvasOpacity / 100 }" aria-hidden="true"></div>
      <div v-else-if="dotsVisible" class="draft-canvas-dots" :style="dotGridStyle" aria-hidden="true"></div>
      <details v-if="embeddedText.length" class="or-legacy-text" @mousedown.stop @wheel.stop @dblclick.stop>
        <summary>原有文本框 · {{embeddedText.length}}</summary>
        <p v-for="(note,i) in embeddedText" :key="i">{{note.text}}</p>
      </details>
      <div class="om-inner" :style="innerStyle">
        <OutlineBands v-if="features.bands" ref="bandRef" :board="board" :scope-id="scopeId" :cards="bandCards"
          :nodes="live" :folded="foldedBands" :zoom="zoom" :point="canvasPt" :hidden-bands="areaProjection.hiddenBands"
          :picked-ids="drawPick?.bandIds" :multi="viewMulti" :drop-zone="composition.dropZone.value"
          @pick-band="composition.toggleBand" :disabled="boardDisabled" @preview="composition.previewChange"
          @commit="composition.commit" @cancel="boardPreview=null" @fold="composition.foldBand"
          @reveal="revealNode" @area-action="composition.areaAction"/>
        <OutlineAreas v-if="features.areas" ref="areaRef" :board="board" :scope-id="scopeId" :cards="boardCards"
          :closed-ids="closedAreas" :projection="areaProjection" :picked-ids="drawPick?.areaIds"
          :disabled="boardDisabled" :zoom="zoom" @preview="composition.previewChange"
          @commit="composition.commit" @cancel="boardPreview=null" @toggle="composition.foldArea"
          @locate="id=>composition.areaAction({action:'locate',id})"/>
        <div v-if="drawBox" class="or-marquee or-draw-box" :class="{'is-area':drawPick?.kind==='area'}"
          :style="{left:drawBox.x+'px',top:drawBox.y+'px',width:drawBox.w+'px',height:drawBox.h+'px'}"></div>
        <div v-if="marquee" class="or-marquee" :style="{left:marquee.x+'px',top:marquee.y+'px',width:marquee.w+'px',height:marquee.h+'px'}"></div>
        <svg v-if="snapGuides.length" class="or-snap-guides" width="1" height="1" aria-hidden="true">
          <line v-for="(g,i) in snapGuides" :key="i" :x1="g.x1" :y1="g.y1" :x2="g.x2" :y2="g.y2"
            :class="{gap:g.gap}" vector-effect="non-scaling-stroke" />
        </svg>
        <OutlinePlacementGhost
          v-if="placementGhost && !hand && !handDragging"
          :kind="placementGhost.node.kind"
          :label="placementTool?.label"
          :icon="placementTool?.icon"
          :title="placementGhost.node.title"
          :rect="placementGhost.rect"
          :paper="paperFor(placementGhost.node)"
        />
        <svg
          class="om-edges oc-edges"
          :style="{ left: svgBox.x + 'px', top: svgBox.y + 'px' }"
          :width="svgBox.w"
          :height="svgBox.h"
          :viewBox="svgBox.x + ' ' + svgBox.y + ' ' + svgBox.w + ' ' + svgBox.h"
        >
          <defs>
            <clipPath v-for="[id, view] in miniViews" :key="id" :id="miniClipPrefix + id" clipPathUnits="userSpaceOnUse">
              <rect :x="view.rect.x" :y="view.rect.y" :width="view.rect.w" :height="view.rect.h" />
            </clipPath>
          </defs>
          <g v-for="e in edges" :key="e.key" class="oc-edge" :data-trace-dim="trace.dimEdge(e)" :clip-path="miniClip(e.clipId)" :class="{ 'or-mini-appearing': enteringGroupIds.has(e.clipId), selected: selectedEdgeKey === e.key, hovered: hoveredEdgeKey === e.key, blocked: e.status === 'blocked', projected: e.projected, grouped: e.group }" :data-rel="e.rel?.id || e.key" :data-edge-key="e.key" :data-status="e.status">
            <path class="oc-edge-highlight" :d="e.d" fill="none" stroke="var(--accent)" :stroke-width="relEdgeWidth(e.rel) + 3 / zoom" />
            <path class="oc-edge-visible" :d="e.dTrim || e.d" fill="none" :stroke="e.color" :stroke-width="relEdgeWidth(e.rel)" :stroke-dasharray="e.status === 'blocked' ? '4 6' : e.dashed" />
            <circle v-if="e.projectedTo" :cx="e.b.x" :cy="e.b.y" r="2.8" fill="var(--bg-panel, #fffef9)" :stroke="e.color" stroke-width="1.2" />
            <circle v-if="e.projectedFrom" :cx="e.a.x" :cy="e.a.y" r="2.4" fill="var(--bg-panel, #fffef9)" :stroke="e.color" stroke-width="1.1" />
            <path class="oc-edge-hit" :d="e.d" vector-effect="non-scaling-stroke" :data-edge-key="e.key" :data-owner="e.ownerId || ''" :data-rel="e.rel?.id || ''" @mouseenter="hoveredEdgeKey = e.key" @mousemove="onEdgeHoverMove($event, e)" @mouseleave="onEdgeHoverLeave($event, e)" @mousedown.stop="startEdgeShape($event, e)" @dblclick.stop="onEdgeDbl(e)" @contextmenu.prevent.stop="openEdgeCtxFromEvent($event, e)">
              <title>{{ e.group ? `合并关系 · ${e.relations.length} 条真实连线` : e.status === 'blocked' ? '路径受阻 · 请移动模块或调整路径' : '单击选中 · 悬停「＋」拖出分支 · 双击编辑' }}</title>
            </path>
          </g>
          <polygon v-for="(h, i) in edgeDecor.heads" :key="'a' + i" :data-trace-dim="trace.dimEdge(edgeDecor.origins[i])" :clip-path="miniClip(edgeDecor.clips[i])" :class="{'or-mini-appearing': enteringGroupIds.has(edgeDecor.clips[i])}" :points="h" :fill="edgeDecor.fills[i]" />
          <!-- 连接点：直接锚定在宿主渲染路径上；有分支实心外环 / 空点半透明环；
               直接按住外拖 = 引出分支，Alt+拖动 = 沿线调位，单击选中，双击编辑抉择标签，右键菜单 -->
          <g v-for="j in junctionItems" :key="'j' + j.key" class="oc-junc" :data-trace-dim="trace.dimJunction(j.relId)" :clip-path="miniClip(j.clipId)" :class="{ flash: j.flash, selected: j.selected, 'has-branch': j.branchCount > 0 }" :style="{ '--junc-color': j.color }" :data-junc-id="j.junctionId" :data-rel-id="j.relId">
            <circle v-if="j.selected" class="oc-junc-ring" :cx="j.x" :cy="j.y" :r="9 / Math.min(1, zoom)" vector-effect="non-scaling-stroke" />
            <circle class="oc-junc-hit" :cx="j.x" :cy="j.y" :r="12 / zoom" fill="transparent" :data-junc="j.key" @mousedown.stop.prevent="onJunctionDown($event, j)" @dblclick.stop="onJunctionDbl(j)" @contextmenu.prevent.stop="openJunctionCtx($event, j)">
              <title>{{ j.label ? `抉择「${j.label}」· ` : '' }}按住拖出分支 · 单击选中调位/标名 · Alt+拖动沿线滑动 · 双击编名 · 右键菜单</title>
            </circle>
            <circle class="oc-junc-dot" :cx="j.x" :cy="j.y" :r="j.branchCount > 0 ? 4.5 : 3.8" />
          </g>
          <!-- 选中连线悬停「＋」分叉把手：单击建点，按住直接拖出新分支 -->
          <g v-if="hoveredBranchSpot && !connecting && !branchDropMenu" class="oc-branch-handle" :transform="`translate(${hoveredBranchSpot.x}, ${hoveredBranchSpot.y})`" @mouseleave="onBranchHandleLeave($event)" @mousedown.stop.prevent="onBranchHandleDown($event, hoveredBranchSpot)">
            <circle class="oc-branch-handle-hit" cx="0" cy="0" :r="13 / zoom" fill="transparent" />
            <circle class="oc-branch-handle-bg" cx="0" cy="0" :r="7.5 / Math.min(1.15, Math.max(0.65, zoom))" vector-effect="non-scaling-stroke" />
            <path class="oc-branch-handle-plus" :d="`M ${-3.2 / Math.min(1.15, Math.max(0.65, zoom))} 0 H ${3.2 / Math.min(1.15, Math.max(0.65, zoom))} M 0 ${-3.2 / Math.min(1.15, Math.max(0.65, zoom))} V ${3.2 / Math.min(1.15, Math.max(0.65, zoom))}`" vector-effect="non-scaling-stroke" />
            <title>单击创建分叉点 · 按住往外拖直接拉出新分支</title>
          </g>
          <path v-if="connecting" class="oc-connection-preview" :class="{ blocked: connGeometry?.status === 'blocked' }" :d="connPath" fill="none" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke" stroke-dasharray="6 4" />
          <path v-else-if="branchDropPreview" class="oc-connection-preview" :d="branchDropPreview.d" fill="none" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke" stroke-dasharray="6 4" />
          <circle v-if="connecting?.candidate" class="oc-snap-indicator" :cx="connecting.candidate.point.x" :cy="connecting.candidate.point.y" :r="8 / zoom" vector-effect="non-scaling-stroke" />
          <g v-if="selectedEdge && !connecting && !selectedEdge.group && !selectedEdge.projected" class="oc-selection-handles" :clip-path="miniClip(selectedEdge.clipId)">
            <circle v-for="end in ['source', 'target']" :key="end" class="oc-endpoint" :data-end="end" :cx="end === 'source' ? selectedEdge.a.x : selectedEdge.b.x" :cy="end === 'source' ? selectedEdge.a.y : selectedEdge.b.y" :r="5 / zoom" vector-effect="non-scaling-stroke" @mousedown.stop="startReconnect($event, selectedEdge, end)"><title>拖动以重连{{ end === 'source' ? '起点' : '终点' }}</title></circle>
            <circle v-for="h in routeHandles" :key="h.key" class="oc-route-handle" :class="{ horizontal: h.horizontal, curve: h.curve }" :cx="h.point.x" :cy="h.point.y" :r="4 / zoom" vector-effect="non-scaling-stroke" @mousedown.stop="startRouteAdjust($event, h)"><title>{{ h.curve ? '拖动调整曲线路径' : '沿垂直方向拖动线段' }}</title></circle>
          </g>
        </svg>

        <!-- 容器 / 节点层 -->
        <div
          v-for="n in visNodes"
          :key="n.id"
          class="oc-node"
          :data-enclosed="drawPick?.nodeIds.includes(n.id) || null"
          :data-picked="viewMulti && picked.has(n.id) || null"
          :data-mini-box="reading && isMiniBox(n) ? (isExpanded(n.id) ? 'open' : 'closed') : null"
          :data-node-id="n.id"
          :data-trace-dim="trace.dimNode(n.id)"
          :data-folded-box="reading && n.kind==='container' && !isExpanded(n.id) || null"
          @keydown.capture="onMiniEditKey($event, n.id)"
          :class="['oc-' + n.kind, 'sh-' + (n.shape || 'process'), { node:!!outlineWorkspace && !['container','textbox'].includes(n.kind), event:!!outlineWorkspace && n.kind==='event', note:!!outlineWorkspace && n.kind==='note', cite:!!outlineWorkspace && n.kind==='cite', anchor:!!outlineWorkspace && n.kind==='anchor', selected:!!outlineWorkspace && work.selOlnodeId===n.id, sel: work.selOlnodeId === n.id, flash: flashIds.has(n.id), pinned: n.pin, resizing: resizing === n.id, 'oc-small-card': n.kind !== 'container' && (rectOf(n)?.h ?? Infinity) < 92, 'resize-smooth': resizeSmooth && resizing === n.id, editing: editText && editText.id === n.id, 'drop-target': miniDrag && miniDrag.moved && miniDrag.targetId === n.id }]"
          :style="nodeStyle(n)"
          :data-outline-citation="n.kind === 'cite' && n.refId ? '' : null"
          :data-dl-target="n.kind === 'cite' && n.refId ? n.refId : null"
          :data-dl-title="n.kind === 'cite' ? labelOf(n) : null"
          @mousedown="onNodeDown($event, n)"
          @dblclick.stop="onDblNode(n, $event)"
          @click.stop="n.kind === 'cite' && !viewMulti && selectMini(n)"
          @contextmenu.prevent="onNodeCtx($event, n)"
        >
          <template v-if="n.kind === 'container'">
            <button class="oc-inline-toggle" type="button" :aria-expanded="isExpanded(n.id)" :title="isExpanded(n.id) ? '折叠容器内容' : '展开容器内容'" @dblclick.stop @click.stop="toggleInline(n.id)">{{ isExpanded(n.id) ? '折叠 −' : '展开 ＋' }}</button>
            <div class="oc-cmeta"><span class="oc-container-kind"><Glyph v-if="reading" name="layers" :size="14"/>容器</span>
              <span v-if="n.chapter || !reading" class="oc-cchapter" :title="n.chapter">{{ n.chapter || '故事片段' }}</span>
              <span v-if="!reading && containerProgress(n).blocks">{{ containerProgress(n).blocks }} 个子容器</span>
            </div>
            <div class="oc-chead" @focusout="editText && editText.id === n.id && onEditFocusOut($event, n.id)">
              <button v-if="!reading" class="oc-caret" :title="isExpanded(n.id) ? '折叠容器内容' : '展开容器内容'" @dblclick.stop @click.stop="toggleInline(n.id)"><OIcon :name="isExpanded(n.id) ? 'caret-down' : 'caret-right'" :size="11" /></button>
              <input
                v-if="editText && editText.id === n.id"
                v-model="editText.title"
                class="oc-ctitle oc-inplace-ctitle"
                type="text"
                maxlength="60"
                placeholder="容器名称"
                spellcheck="false"
                @mousedown.stop
                @dblclick.stop
                @keydown.enter="onContainerTitleEnter($event,n.id)"
                @keydown.esc.stop.prevent="cancelInline"
              />
              <span v-else class="oc-ctitle" :title="n.title">{{ n.title || '容器' }}</span>
              <span v-if="reading" class="or-count" :title="digests.get(n.id)?.detail">{{ digests.get(n.id)?.label }}</span>
            </div>
            <div v-if="editText && editText.id === n.id" class="oc-csummary oc-csummary-editing" @mousedown.stop @dblclick.stop @focusout="onEditFocusOut($event, n.id)">
              <textarea
                v-model="editText.text"
                class="oc-inplace-csummary"
                placeholder="这一段情节的一句话摘要…"
                spellcheck="false"
                @wheel="onInlineWheel"
                @keydown.ctrl.enter.prevent="commitInline"
                @keydown.meta.enter.prevent="commitInline"
                @keydown.esc.stop.prevent="cancelInline"
              ></textarea>
            </div>
            <p v-else class="oc-csummary">{{ containerSummary(n) }}</p>
            <div v-if="!reading" class="oc-cprogress">
              <span class="oc-state-dot" :style="{ '--state-color': containerProgress(n).complete ? '#78977b' : containerProgress(n).done ? '#b29a65' : '#b8bfa9' }" />
              <span>{{ containerProgress(n).complete ? '已完成' : containerProgress(n).done ? '进行中' : '待展开' }}</span>
              <div class="bar"><i :style="{ width: containerProgress(n).pct + '%' }" /></div>
              <span class="done">{{ containerProgress(n).total ? containerProgress(n).done + ' / ' + containerProgress(n).total : '待添加事件' }}</span>
            </div>
            <div v-if="miniChains.has(n.id) && editText?.id !== n.id" class="or-mini-chain" aria-label="内部因果链">
              <template v-for="(child, i) in miniChains.get(n.id)" :key="child.id">
                <span v-if="i">→</span><b :title="labelOf(child)">{{ labelOf(child) }}</b>
              </template>
            </div>
            <template v-if="miniViews.has(n.id)">
              <div class="or-mini-controls" role="group" aria-label="内部画布" @mousedown.stop @dblclick.stop @contextmenu.stop.prevent>
                <button type="button" title="缩小内部画布" aria-label="缩小内部画布" @click.stop="changeMiniZoom(n.id,.85)">−</button>
                <button type="button" class="or-mini-fit" title="适应内部内容" aria-label="适应内部内容" @click.stop="changeMiniZoom(n.id)">{{ Math.round(miniViews.get(n.id).camera.z * 100) || '<1' }}%</button>
                <button type="button" title="放大内部画布" aria-label="放大内部画布" @click.stop="changeMiniZoom(n.id,1.18)">+</button>
                <button type="button" title="进入容器" aria-label="进入容器" @click.stop="focusScope(n.id)">↗</button>
              </div>
              <div class="or-mini-surface" :class="{active:activeMiniId===n.id}" :data-mini-surface="n.id"
                :style="{top: (miniViewport(n.id).y - rectOf(n).y - 1) + 'px'}"
                :title="'单击激活，拖动平移，'+(work.canvasPrefs.unifiedWheel?'Ctrl + ':'')+'滚轮缩放，双击新建事件，右键添加模块'" @mousedown.stop.prevent="onMiniPan($event,n.id)"
                @dblclick.stop.prevent="addMiniEvent($event,n)" @contextmenu.prevent.stop="openMiniMenu($event,n)">
                <span v-if="!miniViews.get(n.id).items.length">双击新建事件<span class="or-mini-hint"> · 右键添加模块</span></span>
                <button v-else-if="!miniViews.get(n.id).items.some(i => i.visible)" type="button"
                  @mousedown.stop @dblclick.stop @click.stop="changeMiniZoom(n.id)">找回内部内容</button>
              </div>
              <NDropdown v-if="miniMenu?.id === n.id" trigger="manual" :show="true" placement="bottom-start"
                :x="miniMenu.x" :y="miniMenu.y" :options="miniMenuOptions" scrollable
                @clickoutside="miniMenu=null" @select="chooseMiniModule" />
            </template>
            <button v-else-if="reading && !isExpanded(n.id)" class="or-open-scope" type="button" aria-label="进入容器" title="进入容器" @mousedown.stop @dblclick.stop @click.stop="focusScope(n.id)">↗</button>
            <div v-else class="oc-cfoot">
              <button class="enter" type="button" @dblclick.stop @click.stop="focusScope(n.id)">进入容器 ↗</button>
              <button class="inspect" type="button" @dblclick.stop @click.stop="drawerId = n.id">设置</button>
            </div>
          </template>
          <template v-else>
            <span v-if="paperFor(n)" class="oc-paper" :class="paperClass(n)" :style="paperFor(n)" aria-hidden="true" />
            <!-- 菱形/平行四边形：SVG 描边代替 clip-path（clip 会裁掉边框、锚点与手柄） -->
            <svg v-if="n.kind === 'event' && (n.shape === 'diamond' || n.shape === 'para')" class="oc-shape" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <polygon :points="shapePoly(n)" />
            </svg>
            <span v-if="n.kind === 'anchor' && chapterOf(n)" class="ol-dot" :data-s="chapterOf(n).status" :title="STATUS_LABEL[chapterOf(n).status]" />
            <OutlineCover v-if="n.readerCover && editText?.id!==n.id && coverOf(n)" :node="n" :title="cardTitleOf(n)"
              @show="openCanvasImages(n,{show:true})" @edit="openCanvasImages(n)"/>
            <OutlineCardText
              v-else-if="['cite', 'volume', 'event'].includes(n.kind)"
              :kind="n.kind"
              :shape="n.shape"
              :rect="rectOf(n)"
              :title="cardTitleOf(n)"
              :summary="cardSummary(n)"
              :status="n.kind === 'event' ? statusLabel(n) : ''"
              :status-color="n.kind === 'event' ? statusColor(n) : ''"
              :taggable="n.kind === 'event'"
              :tags="n.kind === 'event' ? nodeTagBadges(n) : []"
              :subtype="n.mtype"
              :association="n.kind === 'event' ? chapterLabel(n) || '未关联章节' : ''"
              :relation-count="n.kind === 'event' ? relsFor(n).length : 0"
              :needs-target="n.kind === 'cite' && !n.refId"
              :editing="Boolean(editText && editText.id === n.id)"
              :edit-title="editText && editText.id === n.id ? editText.title : ''"
              :edit-body="editText && editText.id === n.id ? editText.text : ''"
              :show-edit-title="Boolean(editText && editText.id === n.id && editText.showTitle)"
              :allow-add-title="n.kind === 'event' || n.kind === 'cite'"
              :edit-focus="editText && editText.id === n.id ? editText.focus : 'body'"
              @update:edit-title="editText && editText.id === n.id && (editText.title = $event)"
              @update:edit-body="editText && editText.id === n.id && (editText.text = $event)"
              @add-edit-title="revealInlineTitle"
              @commit-edit="commitInline"
              @cancel-edit="cancelInline"
              @edit-focusout="onEditFocusOut($event, n.id)"
              @choose-target="chooseCitation(n)"
              @open-tags="openTagPopover(n, $event)"
            >
              <template #actions>
                <button class="gv-more" title="模块操作（与右键菜单相同）" aria-label="模块操作" @mousedown.stop.prevent @dblclick.stop @click.stop="onNodeCtx($event, n)">⋯</button>
              </template>
            </OutlineCardText>
            <div v-else-if="outlineWorkspace && n.kind!=='textbox'" class="draft-card-body" :class="{ 'is-body-only': !(editText && editText.id === n.id ? editText.showTitle : cardTitleOf(n)) }" :style="draftCardStyle(n)">
              <div class="node-meta">
                <span><Glyph :name="n.kind==='cite'?'link':n.kind" :size="draftIconSize(n)"/>{{({event:'事件',note:'便签',cite:'引用',anchor:'章节',volume:'卷'})[n.kind]||'模块'}}<em v-if="n.mtype"> / {{n.mtype}}</em></span>
                <div v-if="n.kind === 'note'" class="draft-card-tags">
                  <button
                    v-if="nodeTagBadges(n).length"
                    type="button"
                    class="oc-card-tags"
                    :title="nodeTagBadges(n).map((t) => t.name).join(' · ') + '（点击编辑标签）'"
                    @mousedown.stop
                    @dblclick.stop
                    @click.stop="openTagPopover(n, $event)"
                  >
                    <span v-for="t in nodeTagBadges(n).slice(0, 2)" :key="t.name" class="oc-card-tag" :style="tagPillStyle(t)">{{ t.name }}</span>
                    <span v-if="nodeTagBadges(n).length > 2" class="oc-card-tag-more">+{{ nodeTagBadges(n).length - 2 }}</span>
                  </button>
                  <button
                    v-else
                    type="button"
                    class="oc-card-tag-add"
                    title="添加自定义标签"
                    @mousedown.stop
                    @dblclick.stop
                    @click.stop="openTagPopover(n, $event)"
                  >+ 标签</button>
                </div>
              </div>
              <div
                v-if="editText && editText.id === n.id"
                class="draft-card-main draft-card-editing"
                @mousedown.stop
                @dblclick.stop
                @focusout="onEditFocusOut($event, n.id)"
              >
                <input
                  v-if="editText.showTitle"
                  v-model="editText.title"
                  class="oc-inplace-title draft-inplace-title"
                  type="text"
                  placeholder="标题（留空隐藏）"
                  spellcheck="false"
                  @keydown.enter.prevent="focusInlineField(n.id, 'body')"
                  @keydown.ctrl.enter.prevent="commitInline"
                  @keydown.meta.enter.prevent="commitInline"
                  @keydown.esc.stop.prevent="cancelInline"
                />
                <button
                  v-else
                  type="button"
                  class="oc-inplace-add-title"
                  tabindex="-1"
                  title="为此卡片添加标题"
                  @mousedown.prevent
                  @click.stop="revealInlineTitle"
                >+ 添加标题</button>
                <textarea
                  v-model="editText.text"
                  class="oc-inplace-body draft-inplace-body"
                  :class="{ 'is-body-only': !editText.showTitle }"
                  placeholder="输入便签内容…"
                  spellcheck="false"
                  @wheel="onInlineWheel"
                  @keydown.ctrl.enter.prevent="commitInline"
                  @keydown.meta.enter.prevent="commitInline"
                  @keydown.esc.stop.prevent="cancelInline"
                ></textarea>
              </div>
              <div v-else class="draft-card-main">
                <h3 v-if="cardTitleOf(n)">{{ cardTitleOf(n) }}</h3>
                <p v-if="plainText(n).trim() || (n.kind !== 'note' && subOf(n))">{{ plainText(n).trim() || subOf(n) }}</p>
                <p v-else-if="!cardTitleOf(n)" class="draft-card-empty">{{ n.kind === 'note' ? '（空便签）' : '（空模块）' }}</p>
              </div>
            </div>
            <div v-else class="oc-body" :class="{ 'oc-textbody': n.kind === 'textbox' }">
              <div v-if="n.kind !== 'textbox' && showCardChrome(n)" class="oc-kicker">
                <span>{{ KIND_LABEL_DESIGN[n.kind] || '模块' }}</span>
                <span v-if="n.kind === 'event'" class="oc-index">{{ nodeIndexLabel(n) }}</span>
                <button class="gv-more" title="模块操作（与右键菜单相同）" @mousedown.stop.prevent @dblclick.stop @click.stop="onNodeCtx($event, n)">⋯</button>
              </div>
              <template v-if="editText && editText.id === n.id">
                <textarea
                  v-model="editText.text"
                  class="oc-inplace-body oc-inplace-textbox"
                  placeholder="输入文本内容…"
                  spellcheck="false"
                  @mousedown.stop
                  @dblclick.stop
                  @wheel="onInlineWheel"
                  @focusout="onEditFocusOut($event, n.id)"
                  @keydown.ctrl.enter.prevent="commitInline"
                  @keydown.meta.enter.prevent="commitInline"
                  @keydown.esc.stop.prevent="cancelInline"
                ></textarea>
              </template>
              <template v-else>
                <div class="oc-label">{{ labelOf(n) }}</div>
                <div v-if="showFullText(n)" class="oc-fulltext">{{ plainText(n) }}</div>
                <div v-else class="om-sub">{{ plainText(n).split('\n')[0].slice(0, 40) || subOf(n) || '&nbsp;' }}</div>
                <span v-if="!showFullText(n) && n.mtype && cardDensity !== 'compact'" class="om-mtype" :style="{ color: mtypeColorOf(n.mtype), borderColor: mtypeColorOf(n.mtype) }">{{ n.mtype }}</span>
                <div v-if="n.kind === 'event' && showCardChrome(n)" class="oc-status-text oc-foot-status">
                  <i class="oc-state-dot" :style="{ '--state-color': statusColor(n) }" />
                  {{ statusLabel(n) }}
                </div>
              </template>
            </div>
          </template>
          <button v-if="viewMulti && n.parentId === scopeId" class="oc-pick-toggle" :class="{ on: picked.has(n.id) }" type="button" title="选择此模块" @mousedown.stop @click.stop="togglePick(n.id)">{{ picked.has(n.id) ? '✓' : '+' }}</button>

          <span v-for="sd in ['top', 'right', 'bottom', 'left']" :key="sd" class="oc-apt" :class="{ 'snap-target': connecting?.candidate?.nodeId === n.id && connecting?.candidate?.side === sd }" :style="n.shape === 'para' && (sd === 'left' || sd === 'right') ? { [sd]: 'calc(6.8% - 4.5px)' } : null" :data-side="sd" :title="'拖到目标模块或连接点建立连线'" @mousedown="startConnect($event, n)" />
          <span class="oc-rs" data-dir="e" title="拖拽调整宽度" @mousedown="startResize($event, n, 'e')" />
          <span class="oc-rs" data-dir="w" title="拖拽调整宽度" @mousedown="startResize($event, n, 'w')" />
          <span class="oc-rs" data-dir="s" title="拖拽调整高度" @mousedown="startResize($event, n, 's')" />
          <span class="oc-rs" data-dir="n" title="拖拽调整高度" @mousedown="startResize($event, n, 'n')" />
          <span class="oc-rs oc-rs-corner" data-dir="se" title="拖拽调整大小" @mousedown="startResize($event, n, 'se')" />
          <span class="oc-rs oc-rs-corner" data-dir="sw" title="拖拽调整大小" @mousedown="startResize($event, n, 'sw')" />
          <span class="oc-rs oc-rs-corner" data-dir="ne" title="拖拽调整大小" @mousedown="startResize($event, n, 'ne')" />
          <span class="oc-rs oc-rs-corner" data-dir="nw" title="拖拽调整大小" @mousedown="startResize($event, n, 'nw')" />
        </div>

        <!-- 就地展开的迷你卡：按顶层容器分组，内容区可滚动；连线矩形随 scrollOffsets 位移 -->
        <div
          v-for="group in renderMiniGroups"
          :key="'mini-scroll-' + group.id"
          class="oc-mini-scroll"
          :class="{ 'oc-mini-entering': group.entering, 'oc-mini-leaving': group.leaving, 'or-mini-view': !!group.camera }"
          :inert="group.leaving"
          :style="miniScrollStyle(group)"
          :data-mini-scroll="group.id"
          :ref="(el) => setMiniScrollEl(group.id, el)"
          @scroll="onMiniScroll(group.id, $event)"
          @mousedown.stop
          @click.stop
          @wheel="!group.camera && $event.stopPropagation()"
        >
          <svg v-if="group.leaving && group.lines?.length" class="or-mini-traces" aria-hidden="true"
            :viewBox="[group.rect.x, group.rect.y, group.rect.w, group.rect.h].join(' ')">
            <path v-for="edge in group.lines" :key="edge.key" :d="edge.dTrim || edge.d" fill="none"
              :stroke="edge.color" :stroke-width="relEdgeWidth(edge.rel)" :stroke-dasharray="edge.status === 'blocked' ? '4 6' : edge.dashed" />
            <polygon v-for="(head, i) in group.heads" :key="i" :points="head.points" :fill="head.fill" />
          </svg>
          <div class="oc-mini-content" :style="{ height: group.contentH + 'px' }">
            <div
              v-for="(item, idx) in group.items"
              :key="'mini-' + item.node.id"
              class="oc-mini"
              :inert="item.local && !item.visible"
              :data-enclosed="drawPick?.nodeIds.includes(item.node.id) || null"
              :class="[
                'oc-mini-' + item.node.kind,
                'sh-' + (item.node.shape || 'process'),
                {
                  sel: work.selOlnodeId === item.node.id,
                  flash: flashIds.has(item.node.id),
                  editing: editText && editText.id === item.node.id,
                  'oc-mini-event': item.node.kind === 'event',
                  'oc-mini-container': item.node.kind === 'container',
                  dragging: miniDrag && miniDrag.moved && miniDrag.id === item.node.id,
                  'drop-target': miniDrag && miniDrag.moved && miniDrag.targetId === item.node.id
                }
              ]"
              :style="miniStyle(item, group, idx)"
              :data-node-id="item.node.id"
              :data-trace-dim="trace.dimNode(item.node.id)"
              :data-mini-id="item.node.id"
              :data-outline-citation="item.node.kind === 'cite' && item.node.refId ? '' : null"
              :data-dl-target="item.node.kind === 'cite' && item.node.refId ? item.node.refId : null"
              :data-dl-title="item.node.kind === 'cite' ? labelOf(item.node) : null"
              @keydown.capture="onMiniEditKey($event, item.node.id)"
              @mousedown="onMiniDown($event, item)"
              @click.stop="selectMini(item.node)"
              @dblclick.stop="onMiniDbl(item, $event)"
              @contextmenu.stop.prevent="onNodeCtx($event, item.node)"
            >
              <span v-if="paperFor(item.node)" class="oc-paper" :class="paperClass(item.node)" :style="paperFor(item.node)" aria-hidden="true" />
              <OutlineCover v-if="item.node.readerCover && editText?.id!==item.node.id && coverOf(item.node)"
                :node="item.node" :title="cardTitleOf(item.node)"
                @show="openCanvasImages(item.node,{show:true})" @edit="openCanvasImages(item.node)"/>
              <div v-else class="oc-mini-content" :class="{ 'oc-mini-fitted': ['cite', 'volume', 'event'].includes(item.node.kind) }">
                <div v-if="!['cite', 'volume', 'event'].includes(item.node.kind)" class="oc-mini-top">
                  <span class="oc-mini-kind">{{ KIND_LABEL_DESIGN[item.node.kind] || '模块' }}</span>
                  <div v-if="item.node.kind === 'note'" class="draft-card-tags">
                    <button
                      v-if="nodeTagBadges(item.node).length"
                      type="button"
                      class="oc-card-tags"
                      :title="nodeTagBadges(item.node).map((t) => t.name).join(' · ') + '（点击编辑标签）'"
                      @mousedown.stop
                      @dblclick.stop
                      @click.stop="openTagPopover(item.node, $event)"
                    >
                      <span v-for="t in nodeTagBadges(item.node).slice(0, 2)" :key="t.name" class="oc-card-tag" :style="tagPillStyle(t)">{{ t.name }}</span>
                      <span v-if="nodeTagBadges(item.node).length > 2" class="oc-card-tag-more">+{{ nodeTagBadges(item.node).length - 2 }}</span>
                    </button>
                    <button
                      v-else
                      type="button"
                      class="oc-card-tag-add"
                      title="添加自定义标签"
                      @mousedown.stop
                      @dblclick.stop
                      @click.stop="openTagPopover(item.node, $event)"
                    >+ 标签</button>
                  </div>
                  <span v-else-if="item.node.kind === 'container'" class="oc-mini-state">
                    {{ reading ? digests.get(item.node.id)?.label : `${containerProgress(item.node).done}/${containerProgress(item.node).total}` }}
                  </span>
                </div>
                <template v-if="item.node.kind === 'container'">
                  <template v-if="editText && editText.id === item.node.id">
                    <div class="oc-mini-edit-stack" @mousedown.stop @dblclick.stop @focusout="onEditFocusOut($event, item.node.id)">
                      <input
                        v-model="editText.title"
                        class="oc-inplace-title oc-mini-inplace-title"
                        type="text"
                        placeholder="容器名称"
                        spellcheck="false"
                      />
                      <textarea
                        v-model="editText.text"
                        class="oc-inplace-body oc-mini-inplace-body"
                        placeholder="容器摘要…"
                        spellcheck="false"
                        @wheel="onInlineWheel"
                      ></textarea>
                    </div>
                  </template>
                  <template v-else>
                    <h3 class="oc-mini-title">{{ item.node.title || '容器' }}</h3>
                    <p class="oc-mini-body">{{ containerSummary(item.node) }}</p>
                  </template>
                  <div class="oc-mini-actions">
                    <button class="enter" type="button" @dblclick.stop @click.stop="focusScope(item.node.id)">进入 ↗</button>
                    <button v-if="!item.local" type="button" @dblclick.stop @click.stop="toggleInline(item.node.id)">{{ isExpanded(item.node.id) ? '收起' : '展开' }}</button>
                    <button class="more" type="button" @dblclick.stop @click.stop="drawerId = item.node.id">设置</button>
                  </div>
                </template>
                <template v-else>
                  <OutlineCardText
                    v-if="['cite', 'volume', 'event'].includes(item.node.kind)"
                    :kind="item.node.kind"
                    :shape="item.node.shape"
                    :rect="item.local || item.rect"
                    :title="cardTitleOf(item.node)"
                    :summary="cardSummary(item.node)"
                    :status="item.node.kind === 'event' ? statusLabel(item.node) : ''"
                    :status-color="item.node.kind === 'event' ? statusColor(item.node) : ''"
                    :taggable="item.node.kind === 'event'"
                    :tags="item.node.kind === 'event' ? nodeTagBadges(item.node) : []"
                    :subtype="item.node.mtype"
                    :association="item.node.kind === 'event' ? chapterLabel(item.node) || '未关联章节' : ''"
                    :relation-count="item.node.kind === 'event' ? relsFor(item.node).length : 0"
                    :needs-target="item.node.kind === 'cite' && !item.node.refId"
                    :editing="Boolean(editText && editText.id === item.node.id)"
                    :edit-title="editText && editText.id === item.node.id ? editText.title : ''"
                    :edit-body="editText && editText.id === item.node.id ? editText.text : ''"
                    :show-edit-title="Boolean(editText && editText.id === item.node.id && editText.showTitle)"
                    :allow-add-title="item.node.kind === 'event' || item.node.kind === 'cite'"
                    :edit-focus="editText && editText.id === item.node.id ? editText.focus : 'body'"
                    @update:edit-title="editText && editText.id === item.node.id && (editText.title = $event)"
                    @update:edit-body="editText && editText.id === item.node.id && (editText.text = $event)"
                    @add-edit-title="revealInlineTitle"
                    @commit-edit="commitInline"
                    @cancel-edit="cancelInline"
                    @edit-focusout="onEditFocusOut($event, item.node.id)"
                    @choose-target="(!item.local || canEditMini(item.node)) && chooseCitation(item.node)"
                    @open-tags="openTagPopover(item.node, $event)"
                  >
                    <template v-if="item.node.kind === 'event'" #actions>
                      <button class="gv-more" type="button" aria-label="模块操作" title="模块操作" @mousedown.stop.prevent @dblclick.stop @click.stop="onNodeCtx($event, item.node)">⋯</button>
                    </template>
                  </OutlineCardText>
                  <template v-else-if="editText && editText.id === item.node.id">
                    <div class="oc-mini-edit-stack" @mousedown.stop @dblclick.stop @focusout="onEditFocusOut($event, item.node.id)">
                      <input
                        v-if="editText.showTitle"
                        v-model="editText.title"
                        class="oc-inplace-title oc-mini-inplace-title"
                        type="text"
                        placeholder="标题（留空隐藏）"
                        spellcheck="false"
                      />
                      <button
                        v-else-if="item.node.kind !== 'textbox'"
                        type="button"
                        class="oc-inplace-add-title"
                        tabindex="-1"
                        title="为此卡片添加标题"
                        @mousedown.prevent
                        @click.stop="revealInlineTitle"
                      >+ 添加标题</button>
                      <textarea
                        v-model="editText.text"
                        class="oc-inplace-body oc-mini-inplace-body"
                        :class="{ 'is-body-only': !editText.showTitle }"
                        placeholder="输入内容…"
                        spellcheck="false"
                        @wheel="onInlineWheel"
                      ></textarea>
                    </div>
                  </template>
                  <p v-else-if="item.local && item.node.kind === 'textbox'" class="oc-mini-body or-mini-text">{{ plainText(item.node) || item.node.title || '（空文本框）' }}</p>
                  <template v-else>
                    <h3 v-if="cardTitleOf(item.node)" class="oc-mini-title">{{ cardTitleOf(item.node) }}</h3>
                    <p v-if="item.node.kind !== 'textbox'" class="oc-mini-body" :class="{ 'is-body-only': !cardTitleOf(item.node) }">
                      {{ plainText(item.node).trim() || (item.node.kind !== 'note' ? subOf(item.node) : '') || (!cardTitleOf(item.node) ? '（空便签）' : '') }}
                    </p>
                  </template>
                  <div class="oc-mini-actions">
                    <button type="button" @click.stop="drawerId = item.node.id">编辑</button>
                    <button v-if="item.node.kind !== 'event'" class="more" type="button" @click.stop="onNodeCtx($event, item.node)">⋯</button>
                  </div>
                </template>
              </div>
              <template v-if="item.local">
                <span v-for="port in miniPorts(item, group.rect)" :key="port.side" class="oc-apt" :data-side="port.side"
                  :class="{'snap-target':connecting?.candidate?.nodeId === item.node.id && connecting.candidate.side === port.side}"
                  :style="{left:port.x+'px',top:port.y+'px'}" title="拖到目标模块或连接点建立连线"
                  @mousedown.stop="startConnect($event, item.node)" @click.stop @dblclick.stop />
              </template>
              <template v-else>
                <span v-for="sd in ['top', 'right', 'bottom', 'left']" :key="sd" class="oc-apt" :data-side="sd" title="拖到目标模块或连接点建立连线" @mousedown.stop="startConnect($event, item.node)" />
              </template>
            </div>
          </div>
        </div>

        <!-- 迷你卡拖影：挂在画布内层，拖出容器内容区时不裁剪 -->
        <div
          v-if="miniDrag && miniDrag.moved"
          class="oc-mini-ghost"
          :class="'oc-mini-' + miniDrag.node.kind"
          :style="{ left: miniDrag.ghostX + 'px', top: miniDrag.ghostY + 'px', width: miniDrag.w + 'px', height: miniDrag.h + 'px' }"
        >
          <div class="oc-mini-top">
            <span class="oc-mini-kind">{{ KIND_LABEL_DESIGN[miniDrag.node.kind] || '模块' }}</span>
          </div>
          <h3 class="oc-mini-title">{{ labelOf(miniDrag.node) }}</h3>
        </div>

        <template v-if="selectedEdge && !connecting && !selectedEdge.group && !selectedEdge.projected">
          <button v-for="end in ['source','target']" :key="'endpoint-'+end" v-show="!selectedEdge.clipId || miniContains(miniViewport(selectedEdge.clipId),end === 'source' ? selectedEdge.a : selectedEdge.b)" class="oc-endpoint-control" :data-end="end" :aria-label="end === 'source' ? '重连起点' : '重连终点'" :style="{left:(end === 'source' ? selectedEdge.a.x : selectedEdge.b.x)+'px',top:(end === 'source' ? selectedEdge.a.y : selectedEdge.b.y)+'px',width:14/zoom+'px',height:14/zoom+'px'}" @mousedown.stop="startReconnect($event,selectedEdge,end)" />
        </template>

        <!-- 关系链接令牌卫星 -->
        <a
          v-for="st in sats"
          :key="st.key"
          class="om-sat dl-link oc-sat"
          href="javascript:;"
          :style="{ left: st.x + 'px', top: st.y + 'px' }"
          :data-dl-target="st.resolved ? st.resolved.kind + ':' + st.resolved.id : ''"
          :data-dl-title="st.title"
          :title="st.resolved ? '点击跳转 · 悬停预览' : '未找到目标内容'"
          @click.stop.prevent="st.resolved && jumpTo(st.resolved)"
        >
          <span class="dl-kind">{{ st.resolved ? KIND_LABEL[st.resolved.kind] : '?' }}</span>
          <span class="om-sat-text">{{ st.display }}</span>
        </a>

        <div v-for="layer in labelLayers" :key="'labels-' + layer.id" :class="layer.id ? 'or-mini-labels' : 'or-world-labels'" :style="miniOverlay(layer.id)">
        <div
          v-for="e in layer.edges"
          :key="'l' + e.key"
          :data-trace-dim="trace.dimEdge(e)"
          class="oc-elabel" :class="{ selected: selectedEdgeKey === e.key, hovered: hoveredEdgeKey === e.key, 'light-bg': e.labelLight, blocked: e.status === 'blocked', projected: e.projected, grouped: e.group }"
          @mouseenter="hoveredEdgeKey = e.key"
          @mouseleave="hoveredEdgeKey === e.key && (hoveredEdgeKey = null)"
          @mousedown.stop="startEdgeShape($event, e)"
          :style="edgeLabelStyle(e)"
          @dblclick.stop="onEdgeDbl(e)"
          @contextmenu.prevent.stop="openEdgeCtxFromEvent($event, e)"
        >{{ e.status === 'blocked' ? '路径受阻' : e.label }}</div>

        <!-- 连接点抉择短标签（仅当连接点填写了抉择说明时展示） -->
        <div
          v-for="j in layer.junctions"
          :key="'jl' + j.key"
          class="oc-junc-label"
          :data-trace-dim="trace.dimJunction(j.relId)"
          :class="{ selected: j.selected }"
          :style="junctionLabelStyle(j)"
          :data-junc-label="j.junctionId"
          @mousedown.stop="selectJunction(j)"
          @dblclick.stop="onJunctionDbl(j)"
          @contextmenu.prevent.stop="openJunctionCtx($event, j)"
        ><span class="oc-junc-label-dot" aria-hidden="true">◆</span>{{ j.label }}</div>
        </div>

        <Teleport to=".app-root" v-if="selectedEdge && !connecting && flowMode !== 'adjust' && !edgeEdit">
          <div class="oc-edge-tools" :style="edgeToolsStyle" @mousedown.stop>
            <span class="oc-edge-tools-status">{{ selectedEdge.group ? `合并关系 · ${selectedEdge.relations.length} 条` : selectedEdge.projected ? '投影连线' : selectedEdge.status === 'blocked' ? '路径受阻' : selectedEdge.rel.routing || selectedEdge.rel.custom ? '手动路径' : '自动路径' }}</span>
            <button v-if="!selectedEdge.group && !selectedEdge.projected && selectedEdge.status !== 'blocked'" title="在连线上创建剧情分叉连接点" @click="addJunctionOnSelectedEdge">＋ 分叉点</button>
            <button :title="selectedEdge.group ? '查看真实关系' : '编辑连线属性与标签'" @click="onEdgeDbl(selectedEdge)">{{ selectedEdge.group ? '详情' : '编辑' }}</button>
            <button v-if="!selectedEdge.group && !selectedEdge.projected" title="清除手动路径偏好并重新布线" @click="resetRoute()">恢复自动路径</button>
            <button class="danger" title="删除连线（Delete）" @click="deleteSelectedEdge">删除</button>
          </div>
        </Teleport>

        <!-- 选中连接点轻量悬浮条：沿线滑动调位 / 编辑抉择短标签 / 删除 -->
        <Teleport to=".app-root" v-if="selectedJunction && !connecting && !branchDropMenu && !juncSlideDraft">
          <div class="oc-junc-tools" :style="juncToolsStyle" @mousedown.stop @contextmenu.prevent.stop>
            <button type="button" class="oc-junc-slide-btn" title="按住拖动即可沿宿主连线调整分叉点位置（也可 Alt+拖动连接点）" @mousedown.stop.prevent="startSlideJunction($event, selectedJunction)">⇄ 调位</button>
            <input
              ref="juncLabelInput"
              v-model="juncLabelDraft"
              class="oc-junc-label-input"
              maxlength="24"
              placeholder="抉择标签（可选）…"
              @blur="commitJunctionLabel(false)"
              @keydown.enter.prevent="commitJunctionLabel(true)"
              @keydown.esc.stop.prevent="juncLabelDraft = selectedJunction.label || ''; juncLabelInput?.blur?.()"
            />
            <button type="button" class="danger" :title="selectedJunction.branchCount ? `删除连接点及挂接的 ${selectedJunction.branchCount} 条分支连线（Delete）` : '删除连接点（Delete）'" @click="removeSelectedJunction">删除</button>
          </div>
        </Teleport>

        <!-- 从连接点/分叉把手拖到空白处松手：选择新建目标卡并连上，或取消 -->
        <Teleport to=".app-root" v-if="branchDropMenu">
          <div class="oc-ctx oc-branch-drop" :style="branchDropStyle" role="menu" aria-label="新建分支目标" @mousedown.stop @contextmenu.prevent.stop>
            <input ref="draftName" v-model="branchDropMenu.title" class="rp-input oc-draft-name" aria-label="新事件标题" :placeholder="branchDropMenu.source?'输入标题，回车创建并连接':'输入事件标题，回车创建'" @keydown.enter="acceptDraftKey" @keydown.esc.stop.prevent="cancelBranchDrop" />
            <div v-if="branchDropMenu.source" class="oc-draft-rels">
              <button v-for="k in REL_KINDS" type="button" :key="k.key" :aria-pressed="(branchDropMenu.relation||'关联')===k.key" @click="branchDropMenu.relation=k.key">{{ k.key }}</button>
            </div>
            <button type="button" class="oc-ctx-item primary" @click="createBranchDropNode('event')"><OIcon name="diamond" :size="13" /> {{branchDropMenu.source?'新建事件并连接':'新建事件'}}</button>
            <template v-if="branchDropMenu.source">
            <button type="button" class="oc-ctx-item" @click="createBranchDropNode('note')"><OIcon name="edit" :size="13" /> 新建便签并连接</button>
            <button v-if="!branchDropMenu.title.trim()" type="button" class="oc-ctx-item" @click="createBranchDropNode('container')"><OIcon name="container" :size="13" /> 新建容器并连接</button>
            </template>
            <div class="oc-ctx-sep" />
            <button type="button" class="oc-ctx-item" @click="cancelBranchDrop"><OIcon name="close" :size="13" /> 取消</button>
          </div>
        </Teleport>

        <!-- 边编辑浮层：挂 .app-root（theme-* 的 CSS 变量在此元素上，Teleport 到 body 会丢失背景色变透明），
           fixed 定位不受画布缩放影响，尺寸恒定 -->
      <Teleport to=".app-root" v-if="edgeEdit">
      <div class="oc-eedit" :class="['dir-' + (edgeEdit.dir || 'up')]" :style="{ position: 'fixed', left: edgeEdit.mx + 'px', top: edgeEdit.my + 'px' }" @mousedown.stop @contextmenu.prevent.stop>
          <div class="oc-eedit-title">编辑连线</div>
          <div class="oc-eedit-row">
            <input ref="edgeLabelInput" class="rp-input" :value="curRel()?.label || ''" placeholder="连线标签…" @input="patchRel({ label: $event.target.value })" @keydown.enter="edgeEdit = null" @keydown.esc="edgeEdit = null" />
            <button class="om-btn" :title="edgeEdit && curRel() ? '箭头：' + { '->': '单向', '<->': '双向', '--': '无向' }[curRel().arrows || '->'] : '箭头'" @click="patchRel({ arrows: cycleArrow(curRel()?.arrows || '->') })">{{ arrowsGlyph(curRel()?.arrows) }}</button>
            <button class="om-btn oc-mini-x" title="删除连线" @click="removeRel"><OIcon name="close" :size="12" /></button>
          </div>
          <!-- 右键打开时提供「在此处创建连接点」（落点 = 右键位置，投影到真实路径） -->
          <button v-if="edgeCtx && !selectedEdge?.projected" class="oc-ctx-item oc-eedit-juncbtn" title="在右键位置的连线上创建连接点（模块锚点拖线到连接点、或按住连接点拖出连线互连）" @click="edgeCtxCreate">
            <OIcon name="link" :size="13" /> 在此处创建连接点
          </button>
          <div class="oc-eedit-row oc-kindrow oc-eedit-sec">
            <span
              v-for="k in REL_KINDS"
              :key="k.key"
              class="oc-kind"
              :class="{ on: (curRel()?.kind || '关联') === k.key }"
              :style="{ '--kc': k.color }"
              @click="patchRel({ kind: k.key })"
            >{{ k.key }}</span>
          </div>
          <div class="oc-eedit-row oc-kindrow">
            <span
              v-for="s in EDGE_STYLES"
              :key="s.key"
              class="oc-kind"
              :class="{ on: (curRel()?.style || '') === (s.key === 'solid' ? '' : s.key) }"
              @click="patchRel({ style: s.key === 'solid' ? '' : s.key })"
            >{{ s.label }}</span>
          </div>
          <div class="oc-eedit-row oc-eedit-swatches oc-eedit-sec">
            <span
              class="oc-ctx-sw"
              :class="{ on: !(curRel()?.color || '') }"
              title="主题色"
              @click="patchRel({ color: '' })"
            ></span>
            <span
              v-for="col in EDGE_COLORS"
              :key="col"
              class="oc-ctx-sw"
              :class="{ on: (curRel()?.color || '') === col }"
              :style="{ background: col }"
              :title="col"
              @click="patchRel({ color: col })"
            />
          </div>
          <div class="oc-eedit-row oc-eedit-swatches oc-eedit-labelbg-row">
            <span class="oc-eedit-szlabel">底色</span>
            <span
              class="oc-ctx-sw"
              :class="{ on: !(curRel()?.labelBg || '') }"
              title="默认底色"
              @click="patchRel({ labelBg: '' })"
            ></span>
            <span
              v-for="bg in EDGE_LABEL_BGS"
              :key="bg"
              class="oc-ctx-sw"
              :class="{ on: (curRel()?.labelBg || '') === bg }"
              :style="{ background: bg }"
              :title="'设为 ' + bg"
              @click="patchRel({ labelBg: bg })"
            />
            <input
              type="color"
              class="oc-eedit-colorpick"
              aria-label="自定义标签底色"
              title="自由取色"
              :value="curRel()?.labelBg || '#221d2c'"
              @input="patchRel({ labelBg: $event.target.value })"
            />
            <button v-if="curRel()?.labelBg" class="oc-eedit-szreset" title="恢复默认标签底色" @click="patchRel({ labelBg: '' })">↺</button>
          </div>
          <!-- 单条连线尺寸（v1.0.9）：覆盖画布全局设置，空值=跟随全局 -->
          <div class="oc-eedit-row oc-eedit-size">
            <span class="oc-eedit-szlabel">线宽</span>
            <input
              type="range"
              min="0.8"
              max="5"
              step="0.2"
              :value="curRel()?.edgeWidth || work.canvasPrefs.edgeWidth || 1.8"
              title="本条连线粗细（拖动即时生效）"
              @input="patchRel({ edgeWidth: Number($event.target.value) })"
            />
            <span class="oc-eedit-szval">{{ (curRel()?.edgeWidth || work.canvasPrefs.edgeWidth || 1.8).toFixed(1) }}</span>
            <button v-if="curRel()?.edgeWidth" class="oc-eedit-szreset" title="恢复跟随全局线宽" @click="patchRel({ edgeWidth: null })">↺</button>
          </div>
          <div class="oc-eedit-row oc-eedit-size">
            <span class="oc-eedit-szlabel">箭头</span>
            <input
              type="range"
              min="0.5"
              max="3"
              step="0.1"
              :value="curRel()?.arrowScale || work.canvasPrefs.arrowSize || 1"
              title="本条连线箭头大小（拖动即时生效）"
              @input="patchRel({ arrowScale: Number($event.target.value) })"
            />
            <span class="oc-eedit-szval">{{ (curRel()?.arrowScale || work.canvasPrefs.arrowSize || 1).toFixed(1) }}×</span>
            <button v-if="curRel()?.arrowScale" class="oc-eedit-szreset" title="恢复跟随全局箭头大小" @click="patchRel({ arrowScale: null })">↺</button>
          </div>
        </div>
      </Teleport>

      <!-- 自定义标签编辑浮层（事件 / 便签） -->
      <Teleport to=".app-root" v-if="tagPop && tagPopNode">
        <div class="oc-tag-pop" :style="tagPopStyle" role="dialog" aria-label="编辑卡片标签" @mousedown.stop @contextmenu.prevent.stop>
          <div class="oc-tag-pop-head">
            <span>{{ tagPopNode.kind === 'note' ? '便签标签' : '事件标签' }}</span>
            <button type="button" class="oc-tag-pop-x" aria-label="关闭标签编辑" @click="tagPop = null">×</button>
          </div>
          <div v-if="nodeTagBadges(tagPopNode).length" class="oc-tag-pop-cur">
            <span
              v-for="t in nodeTagBadges(tagPopNode)"
              :key="t.name"
              class="oc-tag-chip"
              :class="{ active: tagColorTarget === t.name }"
              :style="tagPillStyle(t)"
              :title="'点击调整「' + t.name + '」配色'"
              @click="tagColorTarget = tagColorTarget === t.name ? null : t.name"
            >
              <i class="oc-tag-dot" :style="{ background: t.color }" />
              <span>{{ t.name }}</span>
              <button type="button" class="oc-tag-del" :aria-label="'移除标签 ' + t.name" @click.stop="removeNodeTag(tagPopNode, t.name)">×</button>
            </span>
          </div>
          <div v-else class="oc-tag-pop-empty">尚未添加标签，可输入新建或点选下方已有标签</div>
          <form class="oc-tag-pop-form" @submit.prevent="submitTagInput">
            <input
              ref="tagInputEl"
              v-model="tagInput"
              class="oc-tag-pop-input"
              maxlength="16"
              placeholder="输入新标签名，回车添加…"
              @keydown.esc.stop.prevent="tagPop = null"
            />
            <button type="submit" class="oc-tag-pop-btn" :disabled="!tagInput.trim()">添加</button>
          </form>
          <div class="oc-tag-pop-colors">
            <span class="oc-tag-pop-clabel">{{ tagColorTarget ? `「${tagColorTarget}」配色` : '新标签配色' }}</span>
            <button
              v-for="c in TAG_PALETTE"
              :key="c"
              type="button"
              class="oc-tag-sw"
              :class="{ on: activeTagColorValue.toLowerCase() === c.toLowerCase() && activeTagHasCustomColor }"
              :style="{ background: c }"
              :title="'设为 ' + c"
              @click="selectTagColor(c)"
            />
            <input
              type="color"
              class="oc-tag-colorpick"
              aria-label="自定义标签颜色"
              title="自由取色"
              :value="activeTagColorValue"
              @input="selectTagColor($event.target.value)"
            />
            <button v-if="activeTagHasCustomColor" type="button" class="oc-tag-creset" title="恢复按标签名自动配色" @click="selectTagColor('')">↺</button>
          </div>
          <div v-if="allWorkTags.length" class="oc-tag-pop-reuse">
            <div class="oc-tag-pop-rhead">本作品已有标签（点选复用）</div>
            <div class="oc-tag-pop-rlist">
              <button
                v-for="t in allWorkTags"
                :key="t.name"
                type="button"
                class="oc-tag-reuse-chip"
                :class="{ chosen: (tagPopNode.tags || []).includes(t.name) }"
                :style="tagPillStyle(t)"
                @click="toggleNodeTag(tagPopNode, t.name)"
              >
                <i class="oc-tag-dot" :style="{ background: t.color }" />
                <span>{{ t.name }}</span>
                <small>{{ t.count }}</small>
              </button>
            </div>
          </div>
        </div>
      </Teleport>

        <!-- 引用卡目标选择浮层 -->
        <div v-if="citePick" class="oc-pick" :style="{ left: citePick.x + 'px', top: citePick.y + 40 + 'px' }" @mousedown.stop>
          <DLinkPicker @pick="onCitePick" />
        </div>
      </div>

      <!-- 跨层接续卡 -->
      <div v-if="!outlineWorkspace&&scopedRelations.external.in.size" class="oc-external-lane in">
        <div v-for="id in [...scopedRelations.external.in]" :key="'in-' + id" class="oc-external-card">
          <OIcon name="arrow-right" :size="12" />
          <div><small>前接</small><button type="button" @click="revealNode(id)">{{ nodeById(id) ? labelOf(nodeById(id)) : '外部情节' }} →</button></div>
        </div>
      </div>
      <div v-if="!outlineWorkspace&&scopedRelations.external.out.size" class="oc-external-lane out">
        <div v-for="id in [...scopedRelations.external.out]" :key="'out-' + id" class="oc-external-card">
          <OIcon name="external" :size="12" />
          <div><small>后续</small><button type="button" @click="revealNode(id)">{{ nodeById(id) ? labelOf(nodeById(id)) : '外部情节' }} →</button></div>
        </div>
      </div>

      <!-- 多选封装 -->
      <div v-if="viewMulti" class="oc-selection-bar" @mousedown.stop @wheel.stop>
        <span v-if="drawPick?.kind==='area'">{{ [drawPick.areaIds.length && drawPick.areaIds.length+' 个区域',drawPick.bandIds.length && drawPick.bandIds.length+' 条分栏',drawPick.nodeIds.length && drawPick.nodeIds.length+' 个模块'].filter(Boolean).join(' · ') }}</span>
        <span v-else>已选择 <b>{{ multiCount }}</b> 个模块</span>
        <template v-if="reading && !drawPick && picked.size">
          <NDropdown trigger="click" placement="top" :options="arrangeMenu" @select="key=>arrange.command(key)">
            <button type="button" class="oc-quiet" aria-haspopup="menu" :disabled="boardDisabled || picked.size<2">对齐与分布</button>
          </NDropdown>
          <button type="button" class="oc-quiet" :disabled="boardDisabled" title="复制所选 · Ctrl+D" @click="arrange.command('copy')">复制</button>
          <button type="button" class="oc-quiet" @click="arrange.command('fit')">聚焦选区</button>
          <button type="button" class="oc-quiet" :disabled="boardDisabled" @click="openStories(true)">存为模板</button>
        </template>
        <button v-if="features.containers" type="button" class="oc-quiet primary" :disabled="boardDisabled || (!drawPick && picked.size<2)" @click="composition.groupSelected()">
          {{ drawPick?.kind==='area' ? '打包区域' : '成组' }} · Ctrl+G
        </button>
        <span v-else style="color: var(--text-dim)">选择当前层至少 2 个模块</span>
        <button v-if="!drawPick" class="oc-quiet" type="button" :disabled="picked.size < 2" @click="openWrap">{{ reading?'封装并收起':'用容器封装' }}</button>
        <button class="oc-quiet" type="button" @click="toggleMulti">取消</button>
      </div>

      <!-- 合并关系浮层 -->
      <div v-if="selectedEdge?.group && !connecting" class="oc-group-inspector" @mousedown.stop>
        <span style="color: var(--text-dim)">合并关系</span>
        <span v-for="k in REL_KINDS" :key="k.key" class="oc-kind" :class="{ on: selectedEdge.rel.kind === k.key }" :style="{ '--kc': k.color }" @click="patchGroup('kind', k.key)">{{ k.key }}</span>
        <select :value="selectedEdge.arrow" @change="patchGroup('arrows', $event.target.value)">
          <option value="->">单向 →</option>
          <option value="<->">双向 ↔</option>
          <option value="--">无向 —</option>
        </select>
        <input :value="selectedEdge.relations.find((r) => r.rel.label)?.rel.label || ''" placeholder="关系标签…" maxlength="12" @input="patchGroup('label', $event.target.value)" />
        <button class="oc-quiet" type="button" @click="groupDetailsOpen = true">详情</button>
        <button class="oc-quiet" type="button" title="取消选择" @click="selectedEdgeKey = null">×</button>
      </div>
      <div v-if="groupDetailsOpen && selectedEdge?.group" class="oc-relations-panel" @mousedown.stop>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <h3>这条线连接的真实事件 · {{ selectedEdge.relations.length }}</h3>
          <button class="oc-quiet" type="button" @click="groupDetailsOpen = false">关闭</button>
        </div>
        <div v-for="{ owner, rel } in selectedEdge.relations" :key="rel.id" class="oc-relation-row">
          <button type="button" @click="revealRelationEndpoint(rel.fromJunction?.ownerId || owner.id)">
            {{ labelOf(nodeById(rel.fromJunction?.ownerId || owner.id) || owner) }}
            <small>{{ scopeCrumbs(live, (nodeById(rel.fromJunction?.ownerId || owner.id) || owner).parentId || null).map(x => x.title).join(' / ') }}</small>
          </button>
          <span class="kind" :style="{ '--kd': relColor(rel.kind) }">{{ rel.kind || '关联' }} · {{ ({ '->': '→', '<->': '↔', '--': '—' })[rel.arrows || '->'] }}</span>
          <button type="button" @click="revealRelationEndpoint(rel.toJunction?.ownerId || rel.toId)">
            {{ labelOf(nodeById(rel.toJunction?.ownerId || rel.toId) || { title: rel.toId }) }}
            <small>{{ scopeCrumbs(live, (nodeById(rel.toJunction?.ownerId || rel.toId) || {}).parentId || null).map(x => x.title).join(' / ') }}</small>
          </button>
        </div>
      </div>

      <div v-if="scopeEmpty && !placementDraft && !embeddedText.length && !sketchActive && !projectedSketches.length" class="oc-empty-state">
        <div class="oc-empty-content" @mousedown.stop>
          <h2>{{ bookEmpty ? '从第一个事件开始' : '当前层还没有模块' }}</h2>
          <p>新建事件后，在画布上点击放置。</p>
          <div class="oc-empty-actions">
            <button class="oc-empty-primary" type="button" @click="startPlacement('event')">
              <Glyph name="plus" :size="15" aria-hidden="true" />
              新建事件
            </button>
            <div v-if="bookEmpty" class="oc-empty-templates" role="group" aria-label="大纲模板">
              <button type="button" @click="applyTemplate(tplThreeAct(cardDensity))">三幕式模板</button>
              <button type="button" @click="applyTemplate(tplChapterList(work.liveChapters, cardDensity))">章级清单模板</button>
            </div>
          </div>
        </div>
      </div>

      <!-- 右侧设置抽屉 -->
      <Teleport :to="detailTarget || 'body'" :disabled="!detailTarget">
      <component :is="outlineWorkspace ? OutlineNodeDetail : OutlineNodeDrawer"
        v-if="drawerNode"
        :node="drawerNode"
        :path="drawerPath"
        :stats="drawerStats"
        :connections="drawerConnections"
        :parent="drawerParent"
        :is-mini="drawerNode.kind === 'container' ? isExpanded(drawerNode.id) : !!miniById.get(drawerNode.id)"
        @close="outlineWorkspace ? outlineWorkspace.close('right') : drawerId = null"
        @title="onDrawerTitle"
        @body="onDrawerBody"
        @edit-node="onDetailEdit"
        @chapter="onDrawerChapter"
        @shape="onDrawerShape"
        @status="onDrawerStatus"
        @color="onDrawerColor"
        @enter="onDrawerEnter"
        @toggle-inline="onDrawerToggle"
        @move-out="onDrawerMoveOut"
        @remove="onDrawerRemove"
        @reveal="revealNode"
        @text="switchToText"
        @inline-edit="onDrawerInlineEdit"
      />
      </Teleport>
    </div>

    <!-- 右键操作栏 / 空白菜单 / 连接点菜单统一挂到 body：毛玻璃皮肤的 .ow-main 带 backdrop-filter，
         它会成为 position:fixed 子元素的包含块，留在画布内会整体偏移 .ow-main 的原点（实测 265,108）。
         关闭仍由 window 捕获阶段 mousedown + closest('.oc-ctx') 判定，与挂载位置无关。 -->
    <Teleport to="body">
    <!-- 模块右键操作栏（v0.4.19：mini 工具栏改右键触发，可 Esc / 点空白关闭；fixed 定位须在 transform 层外） -->
    <div ref="cardMenu" v-if="ctxMenu" class="oc-ctx or-card-menu" :style="{ left: ctxMenu.x + 'px', top: ctxMenu.y + 'px' }" @mousedown.stop @contextmenu.prevent.stop>
      <div class="oc-ctx-title">{{ ctxNode?.title || KIND_META[ctxNode?.kind]?.label || '模块' }}</div>
      <button v-if="['event','note'].includes(ctxNode?.kind)" class="oc-ctx-item" @click="openIdeas(ctxNode.id)">剧情推演 {{ctxNode.storyIdeas?.length || ''}}</button>
      <button v-if="ctxNode?.kind==='cite' && ctxNode.refId" class="oc-ctx-item" @click="moduleAction('reference')">引用展示</button>
      <button v-if="ctxNode?.kind==='note' && !ctxNode.readerCover?.reference" class="oc-ctx-item" @click="moduleAction('convert')">便签转为事件</button>
      <button v-if="['note','textbox'].includes(ctxNode?.kind) && ctxNode.text?.includes('\n')" class="oc-ctx-item" @click="moduleAction('split')">分行建卡 · 保留原文</button>
      <template v-if="ctxNode && ctxNode.kind === 'container'">
        <div class="oc-ctx-swatches">
          <span v-for="c in PALETTE" :key="c" class="oc-ctx-sw" :style="{ background: c }" :title="c" @click="applyColor(c)" />
        </div>
        <div class="oc-ctx-actions">
          <span class="oc-ctx-reset" title="恢复自动配色（按容器顺序）" @click="applyColor('')">↺ 自动配色</span>
        </div>
      </template>
      <div class="oc-ctx-actions oc-ctx-ops">
        <button v-if="reading && ctxNode" type="button" class="oc-ctx-item" @click="openCanvasImages(ctxNode)">
          <OIcon name="image" :size="13"/>{{ctxNode.kind==='container' ? '容器插图' : '封面与插图'}}
        </button>
        <button v-if="reading && ctxNode" type="button" class="oc-ctx-item" @click="ctxAct('trace')"><Glyph name="expand" :size="13"/>聚焦此处</button>
        <button v-if="reading && ctxNode?.kind==='event'" type="button" class="oc-ctx-item" @click="ctxAct('foreshadow')"><Glyph name="link" :size="13"/>追踪伏笔</button>
        <button v-if="ctxNode && longEditor && !['anchor','volume'].includes(ctxNode.kind)" class="oc-ctx-item" @click="ctxAct('long')"><OIcon name="edit" :size="13" /> 宽幅编辑</button>
        <button v-if="reading && ctxNode && (ctxNode.parentId||null)===scopeId && boardData.bands.value.length" class="oc-ctx-item" :disabled="boardDisabled" @click="ctxAct('assign')">调整分栏归属</button>
        <button v-if="features.containers && ctxNode?.kind==='container' && (ctxNode.parentId||null)===scopeId" class="oc-ctx-item" :disabled="boardDisabled" @click="ctxAct('dissolve')">解散容器 · Ctrl+Shift+G</button>
        <button v-if="ctxNode" class="oc-ctx-item" title="打开右侧设置" @click="ctxAct('settings')"><OIcon name="gear" :size="13" /> 设置 / 详情</button>
        <button v-if="ctxNode && isTaggableKind(ctxNode)" class="oc-ctx-item" title="添加或管理自定义标签" @click="ctxAct('tags')"><OIcon name="tag" :size="13" /> 编辑标签</button>
        <button v-if="ctxNode && ctxNode.kind === 'event'" class="oc-ctx-item" :title="'形状：' + SHAPE_LABEL[ctxNode.shape || 'process'] + '（点击切换）'" @click="ctxAct('shape')"><OIcon name="shape" :size="13" /> {{ SHAPE_LABEL[ctxNode.shape || 'process'] }} ▸</button>
        <button v-if="ctxNode && !['anchor', 'volume'].includes(ctxNode.kind)" class="oc-ctx-item" title="在卡片上原位编辑内容（也可双击卡片直接编辑）" @click="ctxAct('edit')"><OIcon name="edit" :size="13" /> 画布内编辑</button>
        <button v-if="ctxNode && work.olTypes.length" class="oc-ctx-item" :title="'自定义类型：' + (ctxNode.mtype || '无') + '（点击切换）'" @click="ctxAct('mtype')"><OIcon name="tag" :size="13" /> {{ ctxNode.mtype || '自定义类型' }} ▸</button>
        <button v-if="ctxNode" class="oc-ctx-item" :title="ctxNode.pin ? '取消固定（「整理」时将参与重排）' : '固定位置（「整理」时不动）'" @click="ctxAct('pin')"><OIcon name="pin" :size="13" /> {{ ctxNode.pin ? '取消固定' : '固定位置' }}</button>
        <button v-if="ctxNode?.parentId && nodeById(ctxNode.parentId)?.kind==='container'" class="oc-ctx-item" title="把模块移到上一层" @click="ctxAct('moveout')"><OIcon name="arrow-up" :size="13" /> 移出上一层</button>
        <button v-if="ctxNode?.kind === 'container'" class="oc-ctx-item" title="折叠/展开侧栏与文本视图中的子模块" @click="ctxAct('fold')"><OIcon name="caret-right" :size="13" /> {{ ctxNode.fold ? '展开侧栏子项' : '折叠侧栏子项' }}</button>
        <button v-if="ctxNode && ui.experimentalAiEnabled" class="oc-ctx-item" :disabled="!ai.ready" :title="ai.ready ? '附带此节点，在对话中描述需求后发送' : AI_UNSET_HINT" @click="ctxAct('ai')"><OIcon name="star" :size="13" /> 发送给恍然梦</button>
        <button v-if="ctxNode" class="oc-ctx-item oc-ctx-danger" title="删除模块（容器会连同子模块）" @click="ctxAct('remove')"><OIcon name="close" :size="13" /> 删除</button>
      </div>
    </div>

    <!-- 画布空白右键：选建模块（连接点必须在连线上右键创建） -->
    <div v-if="blankCtx" class="oc-ctx oc-blankctx or-blank-menu" :style="{ left: 'clamp(8px,'+blankCtx.x+'px,100vw - 205px)', top: 'clamp(8px,'+blankCtx.y+'px,100vh - 338px)' }" @mousedown.stop>
      <div class="oc-ctx-title">在此处新建模块</div>
      <button v-if="reading" type="button" class="oc-ctx-item" @click="createAt('sketch')">草图批注</button>
      <button v-if="reading" type="button" class="oc-ctx-item" @click="createAt('image')">添加参考图</button>
      <button v-for="(m, k) in CREATE_KINDS" :key="k" class="oc-ctx-item" @click="createAt(k)">
        <OIcon :name="m.icon" :size="13" /> {{ m.label }}
      </button>
    </div>

    <!-- 连接点右键：编辑抉择标签 / 删除 -->
    <div v-if="juncCtx" class="oc-ctx oc-blankctx" :style="{ left: juncCtx.x + 'px', top: juncCtx.y + 'px' }" @mousedown.stop @contextmenu.prevent.stop>
      <button class="oc-ctx-item" title="为此分叉点添加或修改简短的抉择说明" @click="juncCtxEditLabel">
        <OIcon name="edit" :size="13" /> 编辑抉择标签
      </button>
      <button class="oc-ctx-item oc-ctx-danger" title="删除该连接点（接到它上面的分支连线一并删除）" @click="juncCtxRemove">
        <OIcon name="close" :size="13" /> 删除连接点
      </button>
    </div>
    </Teleport>

    <!-- 多选封装 -->
    <div v-if="wrapOpen" class="oc-modal-backdrop" @mousedown.self="wrapOpen = false">
      <div class="oc-modal" role="dialog" aria-modal="true" aria-label="用容器封装">
        <h2>用容器封装</h2>
        <p>把选中的 <b>{{ multiCount }}</b> 个模块归入同一个容器，内容与全部连线保留；容器会收起为一段故事摘要。</p>
        <label class="oc-field">容器名称<input v-model="wrapTitle" maxlength="40" placeholder="如：灯塔疑云" @keydown.enter="confirmWrap" /></label>
        <label class="oc-field">摘要<textarea v-model="wrapSummary" rows="3" maxlength="160" placeholder="这一段情节的一句话摘要" /></label>
        <div class="oc-dialog-actions">
          <button class="oc-quiet" type="button" @click="wrapOpen = false">取消</button>
          <button class="oc-quiet primary" type="button" :disabled="!wrapTitle.trim()" @click="confirmWrap">封装并收起</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.or-blank-menu { width:190px; max-height:calc(100vh - 18px); overflow:auto }
.or-card-menu { max-height:calc(100vh - 16px);overflow:auto;max-width:min(310px,92vw) }
.or-card-menu .oc-ctx-title { white-space:nowrap;overflow:hidden;text-overflow:ellipsis }
.or-canvas-hand {
  position:absolute;
  inset:0;
  z-index:60;
  cursor:grab;
  touch-action:none;
}
.or-canvas-hand.dragging { cursor:grabbing; }
.oc-reading .oc-placement-hint {
  display:flex;
  align-items:center;
  gap:9px;
  color:var(--or-ink);
  background:var(--or-surface);
  border-color:var(--or-edge);
}
.or-repeat {
  pointer-events:auto;
  display:inline-flex;
  align-items:center;
  gap:3px;
  cursor:pointer;
  padding:3px 8px;
  border:0;
  border-radius:12px;
  font:inherit;
  background:var(--or-hover);
  color:inherit;
}
.or-repeat[aria-pressed="true"] { background:var(--or-ink); color:var(--or-surface); }
.oc-ctx.oc-branch-drop { width:min(234px,calc(100vw - 16px));max-height:calc(100vh - 16px);overflow:auto; }
.oc-branch-drop .oc-draft-name { width:100%; min-height:34px; margin-bottom:5px; padding:6px 9px; box-sizing:border-box; }
.oc-draft-rels { display:flex;gap:3px; margin-bottom:6px; }
.oc-draft-rels button { flex:1; padding:5px 0; font-size:12px; border-radius:7px; color:var(--text-dim); }
.oc-draft-rels button[aria-pressed=true] { background:color-mix(in srgb,var(--accent) 18%,transparent);color:var(--text); }
.oc-empty-state {
  position: absolute;
  inset: 0;
  z-index: 7;
  display: grid;
  place-items: safe center;
  overflow: auto;
  padding: 12px;
  pointer-events: none;
}

.oc-empty-content {
  display: grid;
  justify-items: center;
  gap: 8px;
  min-width: 0;
  color: var(--text);
  text-align: center;
}

.oc-empty-content h2 {
  margin: 0;
  font: 500 clamp(18px, 3vw, 23px) / 1.4 var(--oc-serif, serif);
  text-wrap: balance;
}

.oc-empty-content p {
  margin: 0;
  color: var(--text-dim);
  font-size: 13px;
  line-height: 1.6;
  text-wrap: balance;
}

.oc-empty-content button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 34px;
  padding: 5px 13px;
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text);
  background: color-mix(in srgb, var(--bg-panel) 65%, transparent);
  font: inherit;
  font-size: 13px;
  line-height: 1.4;
  cursor: pointer;
  pointer-events: auto;
}

.oc-empty-content button:hover {
  background: var(--bg-panel);
  border-color: var(--text-dim);
}

.oc-empty-content button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}

.oc-empty-content .oc-empty-primary {
  min-height: 38px;
  padding-inline: 16px;
  border-color: transparent;
  color: var(--bg-panel);
  background: var(--text);
  font-weight: 600;
}

.oc-empty-content .oc-empty-primary:hover {
  background: color-mix(in srgb, var(--text) 82%, var(--accent));
}

.oc-empty-actions {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  margin-top: 7px;
}

.oc-empty-templates {
  display: flex;
  justify-content: center;
  flex-wrap: wrap;
  gap: 8px;
}

@media (max-height: 560px) {
  .oc-empty-scope > :is(.draft-create, .draft-zoom) { visibility: hidden; }
  .oc-empty-state { padding: 6px; }
  .oc-empty-content p { display: none; }
  .oc-empty-actions {
    flex-flow: row wrap;
    justify-content: center;
    gap: 8px;
    margin-top: 0;
  }
  .oc-empty-content button,
  .oc-empty-content .oc-empty-primary {
    min-height: 32px;
    padding-inline: 8px;
  }
}
</style>
