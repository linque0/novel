<!-- 节点大纲和关系星系用目录列，阅读页让目录、同级列表和预览共用一列。
     层级导图保留独立摘要列。窄窗的目录和阅读侧栏以抽屉呈现。 -->
<script setup>
import '../../../../styles/skins/latent/lore-free-tree.css'
import { autosave } from '../../../../services/autosave'
import { computed, defineAsyncComponent, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue'
import { NPopover } from 'naive-ui'
import OIcon from '../../../OIcon.vue'
import MubuView from './MubuView.vue'
import MubuTree from './MubuTree.vue'
import LoreDetail from './LoreDetail.vue'
import { resolveLoreFocus, resolveLoreGalaxy } from '../../../../services/lore-core.js'
import { crystalLocation, graphStyleFor } from '../../../../services/lore-graph.js'
import { parseTarget, targetById } from '../../../../services/doublelinks'
import LoreReferences from './LoreReferences.vue'
import LorePeek from './LorePeek.vue'
import LoreHead from './LoreHead.vue'
import LoreMapModes from './LoreMapModes.vue'
import LoreGraphBar from './LoreGraphBar.vue'
import LoreEntryList from './LoreEntryList.vue'
import LoreGalaxy from './planets/LoreGalaxy.vue'
import LoreTreeMap from './LoreTreeMap.vue'
import LoreImageControls from '../../../LoreImageControls.vue'
import LoreInspector from './LoreInspector.vue'
import LoreDivider from './LoreDivider.vue'
import { enterLoreReader } from '../../../../services/search-navigation.js'
import { loreWidths, clampWidth, RAIL_W } from './lore-layout.js'
import { jumpTo, jumpToOutlineCitation } from '../../../../services/doublelinks'
import { popOut } from '../../../../services/panelwindows'
import { useWorkStore } from '../../../../stores/work'
import { useUiStore } from '../../../../stores/ui'

const LoreCrystal = defineAsyncComponent(() => import('./crystal/LoreCrystal.vue'))
const work = useWorkStore()
const ui = useUiStore()

const mubu = ref(null) // A 视图实例：新建 / 定位 / 滚动
const treeMap = ref(null) // C 层级导图实例：缩放 / 适应 / 聚焦
const drawer = ref(false) // ≤1099：nav 变抽屉（原型 drawer）
const screen = ref('main') // 窄窗层级导图：main | insp
const mainPane = ref(null)
const imageSurface = ref(null)
const innerWidth = ref(typeof window === 'undefined' ? 1440 : window.innerWidth)

/* ---------- 面板矩阵的列宽（纯函数算，结果写成 CSS 变量） ---------- */
const reading = computed(() => ui.loreView === 'detail')
const widths = computed(() => loreWidths({
  view: ui.loreView === 'map' && ui.loreMapMode === 'relations' ? 'write' : ui.loreView,
  innerWidth: innerWidth.value,
  navWidth: ui.loreNavWidth,
  listWidth: ui.loreListWidth,
  detailWidth: ui.loreDetailWidth,
  navClosed: ui.loreNavClosed,
  listClosed: ui.loreListClosed,
  detailClosed: ui.loreDetailClosed
}))
const shellStyle = computed(() => ({
  '--lore-nav-w': (reading.value
    ? readerRail.value ? RAIL_W : clampWidth('list', ui.loreListWidth)
    : widths.value.nav) + 'px',
  '--lore-list-w': widths.value.list + 'px',
  '--lore-detail-w': widths.value.detail + 'px'
}))
const narrow = computed(() => widths.value.narrow)
function onResize() {
  innerWidth.value = window.innerWidth
  if (!narrow.value) drawer.value = false
}
const readingTab = ref('tree')
const readFocused = ref(false)
const tagFilter = ref('')
watch(() => work.mubuIndex.byId.get(ui.loreActiveId)?.parentId, () => { tagFilter.value = '' })
const readerClosed = ref(false)
const readerRail = computed(() => narrow.value ? !drawer.value : readerClosed.value)
const showSiblings = computed(() => reading.value && readingTab.value === 'siblings')
const dockPeek = computed(() => reading.value && !readFocused.value && !readerRail.value && !narrow.value)
const showingPeek = computed(() => dockPeek.value && !!ui.lorePeek)
const overlayReferences = computed(() => narrow.value || (ui.loreView !== 'write' && innerWidth.value < 1440))
function filterReaderTag(tag) {
  readFocused.value = false
  ui.lorePeek = null
  readingTab.value = 'siblings'
  tagFilter.value = tag
  toggleReaderSide(true)
}
function toggleReaderSide(open) {
  if (narrow.value) drawer.value = open
  else readerClosed.value = !open
}
function toggleReadingFocus() {
  readFocused.value = !readFocused.value
  drawer.value = false
}
watch(reading, active => {
  if (!active) {
    readFocused.value = false
    tagFilter.value = ''
  }
})
function openInspector() {
  ui.setPref('loreDetailClosed', false)
}
/** 窄档在层级导图与条目摘要之间切换。 */
function toScreen(next) {
  screen.value = next
}
function resetScreen() {
  screen.value = 'main'
}
/** 阅读页内的选择只记录一次历史，跨分支时同步目录。 */
function pickEntry(id) {
  if (!id || !work.mubuIndex.byId.has(id)) return
  const outside = ui.loreScope === 'set' && ui.loreRootId && !work.mubuPath(id).some(n => n.id === ui.loreRootId)
  ui.navigateLore({ ...(outside ? { scope: 'all', rootId: null, rootPath: [] } : {}), activeId: id, selectedId: id })
  selectNode(id)
  drawer.value = false
}

/* ---------- 头部：页头已抽成 LoreHead.vue（只发事件），范围切换仍由外壳落库 ---------- */
const node = computed(() => (ui.loreActiveId ? work.mubu.find((n) => n.id === ui.loreActiveId && !n.deletedAt) || null : null))
function showAllEntries() {
  ui.navigateLore({ rootId: null, rootPath: [], scope: 'all', query: '' })
}
function focusBranch(id = ui.loreActiveId) {
  if (!id || !work.mubu.some(node => node.id === id && !node.deletedAt)) return
  const path = work.mubuPath(id).map(node => node.id)
  ui.navigateLore({ rootId: id, rootPath: path, scope: 'set', activeId: id, selectedId: id, query: '' })
  ui.loreNavFold = ui.loreNavFold.filter(key => !path.includes(key))
}
/** 进详情时同步当前设定集：否则导航高亮的是 A 集、同级条目列列的是 B 集 */
function syncSet(id) {
  const root = id ? work.mubuRootOf(id) : null
  if (root && root.id !== work.mubuSetId) work.setMubuSet(root.id)
}

/* ---------- 视图切换（保留当前条目；返回恢复视图与滚动位置） ---------- */
function fallbackId() {
  return ui.loreActiveId || ui.mubuSelectedId || work.mubuRoots()[0]?.id || null
}
function captureScroll() {
  if (ui.loreView === 'detail') return mainPane.value?.querySelector('.lore-detail-reader')?.scrollTop ?? 0
  return ui.loreView === 'write' ? mubu.value?.getScroll() ?? 0 : 0
}
function switchView(next) {
  if (next === ui.loreView) return
  const id = next === 'detail' ? fallbackId() : undefined
  if (next === 'detail' && !id) return
  const scroll = captureScroll()
  ui.setLoreView(next, { id, scroll })
}
function moveHistory(direction) {
  mubu.value?.rememberPosition()
  if (direction === 'forward') ui.loreNext()
  else ui.loreBack()
}
function openDetail(id) {
  if (!id) return
  ui.setLoreView('detail', { id, scroll: captureScroll() })
  syncSet(id)
}
/** B「查看导图」→ C 的层级导图（关系网络是 C 里的另一个模式，不能顺着上一个模式走） */
function openMap() {
  ui.setLoreMapMode('hierarchy')
  switchView('map')
}
/** 主动定位优先于目标范围上次的光标。离开前的位置仍由历史栈独立保存。 */
async function revealInOutline(rootId, target) {
  mubu.value?.rememberPosition()
  ui.navigateLore({
    view: 'write', rootId, rootPath: rootId ? work.mubuPath(rootId).map(n => n.id) : [],
    scope: rootId ? 'set' : 'all', activeId: target, selectedId: target, query: ''
  })
  ui.lorePositions[ui.lorePositionKey()] = {}
  selectNode(target)
  const tick = ui.loreRestoreTick
  await nextTick()
  if (tick === ui.loreRestoreTick) mubu.value?.focusNode(target)
}
function locate(id) {
  const target = id || ui.loreActiveId
  if (target) return revealInOutline(work.mubuIndex.byId.get(target)?.parentId || target, target)
}
function navigatePath(id) {
  if (ui.loreView === 'write') {
    const leaving = ui.loreScope === 'all' ? null : ui.loreRootId
    if (id === leaving) return mubu.value?.scrollToTop()
    return revealInOutline(id, leaving)
  }
  if (!id) return revealInOutline(null, ui.loreActiveId)
  if (id !== ui.loreActiveId) return focusBranch(id)
  if (ui.loreView === 'map') treeMap.value?.focusActive()
  else mainPane.value?.querySelector('.lore-detail-reader')?.scrollTo({ top: 0, behavior: 'smooth' })
}
function newEntry() {
  mubu.value?.headAdd()
}
function selectNode(id) {
  if (!id) return
  ui.loreActiveId = id
  ui.mubuSelectedId = id
  const path = new Set(work.mubuPath(id).map(node => node.id))
  ui.loreNavFold = ui.loreNavFold.filter(key => !path.has(key))
  const root = work.mubuRootOf(id)
  if (root) work.setMubuSet(root.id)
}
async function navigateFromTree(id, created = false) {
  if (!id) return
  if (reading.value) return pickEntry(id)
  const searching = Boolean(String(ui.mubuQuery || '').trim())
  if (ui.loreScope !== 'all' && ui.loreRootId && !work.mubuPath(id).some(node => node.id === ui.loreRootId)) {
    if (searching && !created) ui.navigateLore({ rootId: null, rootPath: [], scope: 'all' })
    else showAllEntries()
  }
  selectNode(id)
  await nextTick()
  if (ui.loreView === 'map') treeMap.value?.focusActive()
  else if (ui.loreView === 'write') {
    if (created) ui.loreFocusId = id
    else mubu.value?.focusNode(id)
  }
}

/* ---------- C 视觉导图 ---------- */
const mapMode = computed(() => ui.loreMapMode)
const isGalaxy = computed(() => ui.loreView === 'map' && mapMode.value === 'relations')
const glass = computed(() => graphStyleFor(ui.loreGraphStyle,work.work?.id) === 'crystal')
// 专注只控制本次查看的界面，不进入作品偏好和视角历史，也不重建画布。
const graphFocused = ref(false)
function toggleGraphFocus() {
  graphFocused.value = !graphFocused.value
  nextTick(() => mainPane.value?.querySelector('.lpn-stage canvas, .rl-orbit')?.focus({ preventScroll: true }))
}
function leaveGraphFocus(event) {
  if (!graphFocused.value || event.defaultPrevented || event.isComposing || ui.loreRelationPanel || ui.lorePeek || ui.searchOpen) return
  event.preventDefault()
  toggleGraphFocus()
}
const galaxyHeading = ref(null)
const galaxyLocation = computed(() => ({ rootId: ui.loreRootId, activeId: ui.loreActiveId }))
const graphHeader = computed(() => {
  if (!glass.value) return galaxyHeading.value || {path:[],title:'条目总览',stats:''}
  const path = work.mubuPath(ui.loreRootId).map(n => ({id:n.id,title:(n.text || '').split('\n')[0] || '未命名条目'}))
  return { path }
})
// 琉璃总览可选中任意深度，切回两级星轨时只为其视图换算可见中心。
const orbitLocation = computed(() => resolveLoreGalaxy(work.mubu,galaxyLocation.value,work.work?.id))
const resolveGraph = location => (glass.value ? crystalLocation : resolveLoreGalaxy)(work.mubu,location,work.work?.id)

function navigateGalaxy({ rootId, activeId }) {
  const location = resolveGraph({rootId,activeId})
  ui.navigateLore(location)
}

function enterGalaxyCenter(id) {
  navigateGalaxy({ rootId: id, activeId: id })
}

async function pickGalaxyNode(id) {
  const target = id ? work.liveMubu().find(node => node.id === id) : null
  if (id && !target) return
  const returnFocus = drawer.value
  if (!target || !target.parentId || work.mubuChildren(id).length) enterGalaxyCenter(id)
  else navigateGalaxy({ rootId: target.parentId, activeId: id })
  drawer.value = false
  if (returnFocus) {
    await nextTick()
    mainPane.value?.querySelector('.lpn-stage canvas, .rl-orbit')?.focus({ preventScroll: true })
  }
}
const mapFocus = computed(() => ui.loreScope === 'all' ? null : ui.loreRootId)
function afterMapMove(id) {
  const path = work.mubuPath(id).map(node => node.id)
  if (mapFocus.value && !path.includes(mapFocus.value)) showAllEntries()
  selectNode(id)
}
const zoomPercent = computed(() => Math.round((Number(treeMap.value?.zoom) || 1) * 100))
const treeFoldMenuOpen = ref(false)
const treeMaxDepth = computed(() => Math.max(1, treeMap.value?.maxDepth || 1))
const treeFoldLevel = computed(() => treeMap.value?.foldLevel ?? Infinity)
const treeFoldLabel = computed(() => {
  if (treeFoldLevel.value === Infinity) return '全部'
  if (Number.isInteger(treeFoldLevel.value)) return `${treeFoldLevel.value}级`
  return '级别'
})
function applyTreeFoldLevel(level) {
  treeMap.value?.foldToLevel(level)
  treeFoldMenuOpen.value = false
}
function setMapMode(mode) {
  resetScreen()
  if (mode === 'hierarchy' && mapMode.value !== 'hierarchy') {
    ui.navigateLore({ mapMode: 'hierarchy', rootId: null, rootPath: [], scope: 'all' })
  } else ui.setLoreMapMode(mode)
}
function openRelPanel(id, graph) {
  if (!id) return
  ui.loreRelationPanel = { kind: 'mubu', id, graph, x: Math.max(8, window.innerWidth / 2 - 170), y: 110 }
}
const GALAXY_PANEL_KIND = {
  character: 'characters',
  outline: 'outline',
  olnode: 'outline',
  chapter: 'chapter',
  snippet: 'snippets'
}
function openGalaxyTarget(target) {
  const resolved = targetById(target.kind, target.id)
  if (!resolved) return
  if (new URLSearchParams(location.search).has('panel') && window.native?.panelOpen) {
    const panelType = GALAXY_PANEL_KIND[resolved.kind]
    if (panelType) return popOut(work, panelType, resolved.kind === 'olnode' ? '' : resolved.id, resolved.title)
  }
  if (resolved.kind === 'olnode') return jumpToOutlineCitation(resolved)
  jumpTo(resolved)
}

/* ---------- 会话恢复：按作品记视图/条目/模式（刷新后回来还是走到的位置） ---------- */
let saveTimer = null
const ownerWorkId = work.work?.id
// 先恢复折叠与跳转目标，避免把整棵目录挂上再移除，也不让中间状态覆盖偏好。
const navReady = ref(false)
let disposed = false
const currentOwner = () => !disposed && work.work?.id === ownerWorkId
function schedulePersist() {
  if (!navReady.value || !currentOwner()) return
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => ui.persistLoreState(ownerWorkId), 300)
}
watch(() => [ui.loreView, ui.loreRootId, ui.loreActiveId, ui.mubuSelectedId, ui.loreScope, ui.mubuQuery, ui.loreMapMode, ui.loreTreeDirection, ui.loreTreeEdgeStyle, ui.loreNavFold, ui.loreLinksOpen, ui.loreReferenceTab, ui.lorePositions], schedulePersist, { deep: true })
watch(() => [ui.loreRootId, ui.loreRestoreTick], () => { drawer.value = false; screen.value = 'main'; const id = ui.loreRootId || ui.loreActiveId; if (id) syncSet(id) })
watch([isGalaxy, () => ui.loreActiveId, () => ui.loreRootId, () => ui.loreRestoreTick], async ([enabled, activeId, rootId]) => {
  if (!enabled) {
    graphFocused.value = false
    galaxyHeading.value = null
    return
  }
  const id = activeId || rootId
  if (!id) return
  const path = new Set(work.mubuPath(id).map(item => item.id))
  ui.loreNavFold = ui.loreNavFold.filter(item => !path.has(item))
  await nextTick()
  if (isGalaxy.value && !narrow.value && !ui.loreNavClosed && ui.loreActiveId === id) {
    const item = mainPane.value?.closest('.lore-shell')?.querySelector('.lore-nav-row.current .lore-nav-node')
    item?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
})
watch(() => work.mubu.map(n => [n.id,n.parentId,n.deletedAt].join(':')).join('|'), () => {
  if (isGalaxy.value) {
    const location = resolveGraph({ ...galaxyLocation.value, rootPath: ui.loreRootPath })
    ui.navigateLore(location, { replace: true })
    ui.loreRootPath = location.rootPath
    return
  }
  const next = resolveLoreFocus(work.mubu, ui.loreRootId, ui.loreRootPath, work.work?.id)
  if (next !== ui.loreRootId) ui.navigateLore({ rootId: next, rootPath: work.mubuPath(next).map(n => n.id), activeId: next, selectedId: next, scope: next ? 'set' : 'all' }, { replace: true })
  else if (next) ui.loreRootPath = work.mubuPath(next).map(n => n.id)
})
/* 换视图即收抽屉并重置两屏：抽屉里点条目后主区就不该再被遮 */
watch(() => ui.loreView, () => {
  drawer.value = false
  treeFoldMenuOpen.value = false
  resetScreen()
})
/** 窄档：点常驻细轨（含 MubuTree 输出的 .lore-rail / data-rail）→ 开抽屉；
    抽屉里点设定集 / 条目（原型 .category / .nav-entry）后收抽屉；展开箭头、搜索不关。
    宽档不参与：宽档点 .lore-rail 仍由 MubuTree 自己 loreNavClosed=false 展开列。 */
function onNavClick(e) {
  if (!narrow.value) return
  if (e.target.closest('.lore-rail')) {
    drawer.value = true
    return
  }
  if (!drawer.value) return
  if (e.target.closest('.category, .nav-entry, .lore-nav-node')) drawer.value = false
}
function onKeydown(e) {
  if (e.isComposing || e.defaultPrevented) return
  if (e.altKey && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
    e.preventDefault()
    moveHistory(e.key === 'ArrowLeft' ? 'back' : 'forward')
    return
  }
  if (e.key === 'Escape' && (ui.lorePeek || ui.loreRelationPanel || ui.searchOpen)) return
  if (e.key === 'Escape' && ui.loreLinksOpen && !readFocused.value && overlayReferences.value) { ui.loreLinksOpen = false; return }
  if (e.key === 'Escape' && drawer.value) {
    drawer.value = false
    e.preventDefault()
    return
  }
  if (e.key === 'Escape' && readFocused.value) {
    toggleReadingFocus()
    e.preventDefault()
  }
}
let loreListenersBound = false
function bindLoreListeners() {
  if (loreListenersBound) return
  loreListenersBound = true
  window.addEventListener('resize', onResize)
  window.addEventListener('keydown', onKeydown)
}
function unbindLoreListeners() {
  if (!loreListenersBound) return
  loreListenersBound = false
  window.removeEventListener('resize', onResize)
  window.removeEventListener('keydown', onKeydown)
}
onMounted(async () => {
  bindLoreListeners()
  const requestedView = ui.loreView
  const requested = ui.loreWorkId !== work.work?.id && ui.loreRootId && work.liveMubu().some(n => n.id === ui.loreRootId) ? ui.loreRootId : null
  await ui.restoreLoreState(ownerWorkId, currentOwner)
  if (!currentOwner() || ui.loreWorkId !== ownerWorkId) return
  if (requested && requestedView === 'detail') enterLoreReader(ui, requested, work.mubuPath(requested))
  else if (requested) ui.focusLoreNode(requested, work.mubuPath(requested))
  const resolved = resolveLoreFocus(work.mubu, ui.loreRootId, ui.loreRootPath, work.work?.id)
  if (resolved !== ui.loreRootId) { ui.loreRootId = resolved; ui.loreScope = resolved ? 'set' : 'all' }
  if (!ui.loreNavSeeded) {
    const keep = new Set(work.mubuPath((isGalaxy.value && ui.loreActiveId) || ui.loreRootId || work.mubuSetId).map(n => n.id))
    const { live, children } = work.mubuIndex
    ui.loreNavFold = live.filter(n => !keep.has(n.id) && children.get(n.id)?.length).map(n => n.id)
    ui.loreNavSeeded = true
  }
  navReady.value = true
  nextTick(() => mubu.value?.restorePosition())
  /* 恢复的条目可能属于别的作品或被删：无效就退回条目编写 */
  const id = ui.loreActiveId
  if (id && !work.mubu.some((n) => n.id === id && !n.deletedAt)) {
    ui.loreActiveId = null
    if (ui.loreView !== 'write') ui.loreView = 'write'
  }
  if (ui.loreView === 'detail' && !node.value) {
    ui.loreActiveId = fallbackId()
    if (!ui.loreActiveId) ui.loreView = 'write'
  }
  resetScreen()
  // 恢复仅更新视图，不修改作品节点。
})
onActivated(() => {
  bindLoreListeners()
  onResize()
})
function leaveWorkspace() {
  graphFocused.value = false
  if (navReady.value) {
    mubu.value?.rememberPosition()
    void ui.persistLoreState(ownerWorkId)
  }
  clearTimeout(saveTimer)
  unbindLoreListeners()
}
onDeactivated(leaveWorkspace)
onBeforeUnmount(() => {
  disposed = true
  if (!navReady.value && ui.loreWorkId === ownerWorkId) ui.loreWorkId = null
  leaveWorkspace()
})
function onLinkClick(e) {
  if (e.target.tagName === 'IMG' && e.target.closest('.lore-peek-panel, .lore-detail-reader')) return
  const link = e.target.closest?.('[data-dl-target]')
  if (!link) return
  const t = parseTarget(link.dataset.dlTarget); if (!t) return
  e.preventDefault(); e.stopPropagation()
  const target = targetById(t.kind, t.id)
  if ((e.ctrlKey || e.metaKey) && target) jumpTo(target)
  else ui.lorePeek = { ...t, title: target?.title || link.dataset.dlTitle || link.textContent }
}
function rememberReading(e) {
  if (ui.loreView === 'write' || !e.target.matches?.('.lore-detail-reader,.lore-detail-main')) return
  ui.lorePositions[ui.lorePositionKey()] = { scroll: e.target.scrollTop }
}
function restoreReadingPosition() {
  if (!reading.value || !navReady.value) return
  const el = mainPane.value?.querySelector('.lore-detail-reader')
  if (el) el.scrollTop = ui.lorePositions[ui.lorePositionKey()]?.scroll ?? 0
}
watch([navReady, () => ui.loreRestoreTick, () => ui.loreActiveId], restoreReadingPosition, { flush: 'post' })
onActivated(() => nextTick(restoreReadingPosition))
</script>

<template>
  <div ref="imageSurface" class="lore-shell-wrap" @click.capture="onLinkClick" @scroll.capture="rememberReading">
    <LoreImageControls :surface="imageSurface" :enabled="ui.loreView === 'write'" />
    <div class="lore-shell" :class="{ 'is-reading': reading, 'is-read-focused': readFocused }" :data-view="ui.loreView" :data-map-mode="ui.loreMapMode" :data-screen="screen" :data-drawer="drawer ? 'nav' : null" :data-narrow="narrow ? 'true' : null" :style="shellStyle">
      <aside v-show="!readFocused" class="lore-pane" data-pane="nav" :data-closed="(reading ? readerRail : ui.loreNavClosed) ? 'true' : null" @click="onNavClick">
        <button v-if="reading && readerRail" class="lore-rail" type="button" aria-label="展开阅读侧栏" @click.stop="toggleReaderSide(true)">
          <OIcon name="rows" :size="16" /><span>阅读目录</span>
        </button>
        <LorePeek v-model:peek="ui.lorePeek" :reader="reading" :docked="dockPeek" @open-detail="pickEntry" @link-click="onLinkClick" />
        <div v-if="reading && !readerRail && !showingPeek" class="reader-tabs">
          <nav class="lore-switch" aria-label="阅读侧栏">
            <button type="button" :class="{ on: !showSiblings }" :aria-pressed="!showSiblings" @click="readingTab = 'tree'">目录</button>
            <button type="button" :class="{ on: showSiblings }" :aria-pressed="showSiblings" @click="readingTab = 'siblings'">同级</button>
          </nav>
          <button class="lore-icon" type="button" aria-label="收起阅读侧栏" title="收起阅读侧栏" @click="toggleReaderSide(false)"><OIcon name="back" :size="15" /></button>
        </div>
        <MubuTree v-if="navReady" v-show="!reading || (!readerRail && !showSiblings && !showingPeek)" @galaxy-pick="pickGalaxyNode" @scope-all="showAllEntries" @focus-branch="focusBranch"
          @select="navigateFromTree" @created="id => navigateFromTree(id, true)" @moved="navigateFromTree" />
        <LoreEntryList v-if="showSiblings && !readerRail" v-show="!showingPeek" v-model:tag-filter="tagFilter" @pick="pickEntry" />
      </aside>
      <LoreDivider v-show="!readFocused" :size="reading ? 'list' : 'nav'" />

      <main ref="mainPane" class="lore-pane lore-main" data-pane="main" :class="{ 'lore-graph-focused': graphFocused }">
        <!-- 页头：结构与类名在 LoreHead.vue（契约要求住在 main pane 内、是其直接子元素） -->
        <LoreHead
          v-show="!graphFocused"
          @view="switchView"
          @new="newEntry"
          @navigate="navigatePath"
          @history="moveHistory"
          :galaxy="isGalaxy ? graphHeader : null"
          @galaxy-center="enterGalaxyCenter"
        >
          <template #reading-tools>
            <button type="button" class="lore-icon reader-focus" :aria-pressed="readFocused"
              :title="readFocused ? '退出专注（Esc）' : '专注阅读'" :aria-label="readFocused ? '退出专注' : '专注阅读'" @click="toggleReadingFocus">
              <OIcon name="expand" :size="16" />
            </button>
          </template>
          <template v-if="ui.loreView === 'map' && mapMode === 'hierarchy'" #map-tools>
          <div class="lore-map-subbar">
            <LoreMapModes :mode="mapMode" @change="setMapMode" />
            <div v-if="mapMode === 'hierarchy'" class="lore-map-modes lore-map-scope" role="group" aria-label="层级导图范围">
              <button type="button" :class="{ on: !mapFocus }" :aria-pressed="!mapFocus" @click="showAllEntries()">全部条目</button>
              <button type="button" :class="{ on: !!mapFocus }" :aria-pressed="!!mapFocus" :disabled="!mapFocus && !ui.loreActiveId" @click="focusBranch()">聚焦分支</button>
            </div>
            <div v-if="mapMode === 'hierarchy'" class="lore-map-modes lore-tree-direction" role="group" aria-label="层级导图排布">
              <button type="button" :class="{ on: ui.loreTreeDirection === 'single' }" :aria-pressed="ui.loreTreeDirection === 'single'" @click="ui.loreTreeDirection = 'single'">单侧</button>
              <button type="button" :class="{ on: ui.loreTreeDirection === 'double' }" :aria-pressed="ui.loreTreeDirection === 'double'" @click="ui.loreTreeDirection = 'double'">双侧</button>
            </div>
            <div v-if="mapMode === 'hierarchy'" class="lore-map-modes lore-tree-edge-style" role="group" aria-label="层级导图连线形式">
              <button type="button" :class="{ on: ui.loreTreeEdgeStyle === 'elbow' }" :aria-pressed="ui.loreTreeEdgeStyle === 'elbow'" @click="ui.loreTreeEdgeStyle = 'elbow'">折线</button>
              <button type="button" :class="{ on: ui.loreTreeEdgeStyle === 'curve' }" :aria-pressed="ui.loreTreeEdgeStyle === 'curve'" @click="ui.loreTreeEdgeStyle = 'curve'">曲线</button>
            </div>
            <button v-if="mapMode === 'hierarchy'" class="lore-mobile-back" type="button" @click="toScreen('insp')">摘要</button>
          </div>
          </template>
        </LoreHead>

        <!-- A 条目编写：整棵森林（保留挂载，返回时滚动位置与选中态原样还在） -->
        <div v-show="ui.loreView === 'write'" class="lore-views">
          <div v-if="ui.autosave.error" class="lore-free-save-error" role="alert">保存失败，输入仍保留。<button @click="autosave.flushAll()">重试保存</button></div>
          <MubuView ref="mubu" />
        </div>

        <!-- B 设定详情：阅读区（同级条目列已在左侧独立 pane） -->
        <div v-if="ui.loreView === 'detail'" class="lore-views">
          <div v-if="ui.autosave.error" class="lore-free-save-error" role="alert">保存失败，修改仍保留。<button @click="autosave.flushAll()">重试保存</button></div>
          <LoreDetail @open="pickEntry" @tag="filterReaderTag" @locate="locate" @map="openMap" />
        </div>

        <!-- C 视觉导图：导图子条 + 图区 + 底部工具（摘要列在右侧独立 pane） -->
        <div v-if="ui.loreView === 'map'" class="lore-views lore-map-view">
          <div class="lore-map-stage" @keydown.esc="leaveGraphFocus">
            <LoreGraphBar v-if="isGalaxy && !glass" class="lore-orbit-toolbar" :focused="graphFocused"
              @change="setMapMode" @toggle="toggleGraphFocus">
              <button v-if="graphFocused && graphHeader.path.length" class="lore-orbit-overview" type="button"
                @click="enterGalaxyCenter(null)">返回总览</button>
              <span class="lore-orbit-stats" :title="graphHeader.stats">{{ graphHeader.stats }}</span>
            </LoreGraphBar>
            <LoreTreeMap
              v-if="mapMode === 'hierarchy'"
              ref="treeMap"
              :focus-id="mapFocus || ''"
              :direction="ui.loreTreeDirection"
              :edge-style="ui.loreTreeEdgeStyle"
              :active-id="ui.loreActiveId"
              @select="selectNode"
              @move="afterMapMove"
            />
            <KeepAlive v-else :key="ownerWorkId" :max="2">
              <LoreCrystal v-if="glass" :location="galaxyLocation" :focused="graphFocused"
                @change-mode="setMapMode" @toggle-focus="toggleGraphFocus"
                @navigate="navigateGalaxy" @locate="locate"
                @open-target="openGalaxyTarget" @edit-relations="openRelPanel" />
              <LoreGalaxy v-else :location="orbitLocation" @navigate="navigateGalaxy" @heading="galaxyHeading = $event"
                @open-entry="openDetail" @open-target="openGalaxyTarget" @edit-relations="openRelPanel" />
            </KeepAlive>
          </div>
          <div v-if="mapMode === 'hierarchy'" class="lore-map-foot">
            <span class="lore-map-legend">
              <svg class="lore-map-legend-icon" width="18" height="10" viewBox="0 0 18 10" aria-hidden="true">
                <path v-if="ui.loreTreeEdgeStyle === 'curve'" d="M1 8 C7 8, 11 2, 17 2" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" />
                <path v-else d="M1 8 H7 Q9 8 9 6 V4 Q9 2 11 2 H17" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              父子层级
            </span>
            <div class="lore-map-foot-tools">
              <div class="lore-zoom lore-map-foldbar" role="group" aria-label="层级折叠与展开">
                <button type="button" title="全部折叠" @click="treeMap?.foldAll(true)">折叠</button>
                <button type="button" title="全部展开" @click="treeMap?.foldAll(false)">展开</button>
                <i />
                <NPopover v-model:show="treeFoldMenuOpen" trigger="click" placement="top" :show-arrow="false">
                  <template #trigger>
                    <button type="button" class="lore-fold-level-trigger" title="按节点层级折叠或展开">{{ treeFoldLabel }}⌄</button>
                  </template>
                  <div class="lore-tm-fold-menu" role="menu" aria-label="按层级展开">
                    <button type="button" role="menuitem" :class="{ on: treeFoldLevel === 0 }" @click="applyTreeFoldLevel(0)">全部折叠</button>
                    <button v-for="lvl in treeMaxDepth" :key="lvl" type="button" role="menuitem"
                      :class="{ on: treeFoldLevel === lvl }" @click="applyTreeFoldLevel(lvl)">展开至 {{ lvl }} 级</button>
                    <button type="button" role="menuitem" :class="{ on: treeFoldLevel === Infinity }" @click="applyTreeFoldLevel(Infinity)">全部展开</button>
                  </div>
                </NPopover>
              </div>
              <div class="lore-zoom">
                <button type="button" title="缩小" @click="treeMap?.zoomOut()">−</button>
                <button type="button" title="恢复 100%" @click="treeMap?.zoomReset()">{{ zoomPercent }}%</button>
                <button type="button" title="放大" @click="treeMap?.zoomIn()">+</button>
                <i />
                <button type="button" title="适应当前内容" @click="treeMap?.fitAll()">适应</button>
                <button type="button" title="聚焦当前条目" @click="treeMap?.focusActive()">聚焦</button>
              </div>
            </div>
          </div>
        </div>
        <LoreReferences v-if="ui.loreLinksOpen && !graphFocused && !readFocused" :overlay="overlayReferences" />
      </main>

      <template v-if="ui.loreView === 'map' && mapMode === 'hierarchy'">
        <LoreDivider size="detail" />
        <aside class="lore-pane" data-pane="detail" :data-closed="ui.loreDetailClosed ? 'true' : null">
          <LoreInspector @open="openDetail" @locate="locate" @back="toScreen('main')" @select="navigateFromTree" />
          <button class="lore-rail" data-rail="detail" type="button" title="展开条目摘要" aria-label="展开条目摘要" @click="openInspector">
            <OIcon name="note" :size="16" />
            <span>条目摘要</span>
          </button>
        </aside>
      </template>

      <!-- ≤1099：nav 列变抽屉，遮罩盖住整个工作区 -->
      <button v-if="drawer" type="button" class="lore-scrim" aria-label="关闭设定目录" tabindex="-1" @click="drawer = false"></button>
    </div>
  </div>
</template>

<style scoped>
:global(html body[data-skin='dsh'] .lore-shell[data-view='detail'].is-reading) {
  grid-template-columns: var(--lore-nav-w) 16px minmax(0, 1fr);
}
:global(html body[data-skin='dsh'] .lore-shell[data-view='detail'].is-read-focused) {
  grid-template-columns: minmax(0, 1fr);
}
.is-read-focused :deep(.lore-links-toggle) { display: none }
.reader-tabs {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: none;
  padding: 10px 12px;
  border-bottom: 1px solid var(--lore-line);
  gap: 4px;
}
.is-reading .reader-tabs > .lore-switch { flex: 0 1 auto; min-width: 0; width: auto; order: 0 }
.reader-tabs .lore-switch button { padding: 4px 10px }
.is-reading :deep(.nav-pane > .nav-head) { display: none }
.is-reading :deep(.nav-pane > .nav-search) { margin-top: 12px }
.is-reading :deep(.lore-detail-list-head) { padding: 12px 16px }
.is-reading :deep(.lore-detail-list-title) { margin-top: 4px }
.is-reading :deep(.lore-detail-filter) { margin-top: 8px }
.is-reading :deep(.lore-detail-entry) { padding: 14px 16px }
.is-reading :deep(.reader-focus[aria-pressed=true]) { color: var(--lore-green); background: var(--lore-hover) }
/* 面板矩阵的纵向容器：外壳原本是父级 flex 列的直接子项（.lore-shell 自带 flex:1），
   多隔一层后由本容器承担同一个 flex:1，继续让外壳撑满可用高度。 */
.lore-shell-wrap { display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0; }
:global(html body[data-skin='dsh'] .lore-shell[data-view='map'][data-map-mode='relations']) {
  grid-template-columns: var(--lore-nav-w, 220px) 16px minmax(0, 1fr);
}
:global(html body[data-skin='dsh'] .lore-shell[data-view='map'][data-map-mode='relations'] .lore-map-stage) {
  display: flex;
  flex-direction: column;
  padding: 0 14px 14px;
  box-sizing: border-box;
}
:global(html body[data-skin='dsh'] .lore-shell[data-view='map'][data-map-mode='relations'] .lore-graph-focused .lore-map-stage) {
  padding: 0;
}
@media (max-width: 559px) {
  :global(html body[data-skin='dsh'] .lore-shell[data-view='map'][data-map-mode='relations'] .lore-map-stage) {
    padding-inline: 0;
  }
}
.lore-map-stage > :deep(.lpn-embedded) {
  flex: 1;
  height: auto;
}
.lore-orbit-toolbar {
  container-type: inline-size;
  padding-inline: 2px;
  color: var(--canvas-muted);
}
.lore-orbit-stats {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
}
.lore-orbit-overview {
  flex: none;
  background: var(--canvas-control);
  color: var(--canvas-title);
  border: 0;
  border-radius: 999px;
  padding: 5px 10px;
  cursor: pointer;
}
.lore-map-view > .lore-map-foot {
  height: auto;
  min-height: 58px;
  padding-block: 10px;
  flex-wrap: wrap;
}
.lore-map-view > .lore-map-foot .lore-map-legend {
  color: var(--canvas-muted);
}
.lore-map-foot-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  max-width: 100%;
}
.lore-map-view > .lore-map-foot .lore-zoom {
  color: var(--canvas-title);
  border-color: rgb(255 255 255 / .14);
  background: var(--canvas-control);
}
.lore-map-view > .lore-map-foot .lore-zoom button {
  color: inherit;
}
.lore-map-view > .lore-map-foot .lore-zoom button:hover {
  background: var(--canvas-control-hover);
}
.lore-map-foldbar .lore-fold-level-trigger {
  min-width: 52px;
}
:global(body[data-skin='dsh'] .n-popover:has(.lore-tm-fold-menu)),
:global(body[data-skin='dsh'] .n-popover:has(.lore-fold-menu)) {
  border: 1px solid rgb(228 208 241 / .22);
  border-radius: 14px;
  background: linear-gradient(158deg, rgb(103 87 117 / .26), transparent 68%), rgb(34 28 44 / .92);
  backdrop-filter: blur(22px) saturate(1.25);
  box-shadow: 0 14px 36px rgb(10 7 18 / .42);
  padding: 5px;
}
:global(.lore-tm-fold-menu),
:global(.lore-heading-menu.lore-fold-menu) {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 126px;
}
:global(.lore-tm-fold-menu button),
:global(.lore-heading-menu.lore-fold-menu button) {
  appearance: none;
  border: 0;
  border-radius: 8px;
  padding: 7px 11px;
  background: transparent;
  color: #e4daee;
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
:global(.lore-tm-fold-menu button:hover),
:global(.lore-heading-menu.lore-fold-menu button:hover) {
  background: rgb(255 255 255 / .09);
  color: #fff;
}
:global(.lore-tm-fold-menu button.on),
:global(.lore-heading-menu.lore-fold-menu button.on) {
  background: rgb(164 207 192 / .18);
  color: #a4cfc0;
  font-weight: 500;
}
</style>
