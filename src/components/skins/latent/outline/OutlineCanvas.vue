<!-- 大纲自由模块画布（8.8.2 v0.4.1）：流程图式白板——事件/便签/引用卡/容器/章节锚点自由摆位，
     四向锚点拖线（因果/伏笔/冲突/关联 + 箭头 + 标签）、贝塞尔/正交折线、网格吸附、双密度、断线检测、
     关系链接卫星与悬停预览（复用全局 DLinkPopover）、骨架模板快速开始；布局数学在 outline/canvas-model.js -->
<script setup>
import ContainerLayoutDialog from './ContainerLayoutDialog.vue'
import { chapterRanks, expandedFrames, enclosingFrame, groupHint, growFrame, containsCardCenter } from './outline-containers.js'
import OutlinePlacementGhost from '../../../outline/OutlinePlacementGhost.vue'
import { useOutlinePlacement } from '../../../outline/useOutlinePlacement.js'
import { TAG_PALETTE } from '../../../../services/tagcolors'
import { normalizeCanvasOpacity } from '../../../../services/canvas-appearance.js'
import { computed, ref, shallowRef, reactive, watch, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, inject } from 'vue'
import { useWorkStore } from '../../../../stores/work'
import { usePanZoom, arrowHeadDir } from '../../../../services/graphview'
import { parseTokens, findByTitle, targetById, parseTarget, jumpTo, KIND_LABEL } from '../../../../services/doublelinks'
import {
  EVENT_ROLES, effSize, freeSpotFor,
  relColor, relDashed, cycleArrow, nextShape, SHAPE_LABEL,
  REL_KINDS, KIND_META, KIND_LABEL_DESIGN, tplThreeAct, tplChapterList, dashOf, EDGE_STYLES, EDGE_COLORS, edgeColor as modelEdgeColor,
  sideBetween, routeEdge, pointAtT, trimEdgeD, projectOnRoute, shapePorts, labelPoint
} from './canvas-model'
import { CanvasRouteCache } from './canvas-route-cache.js'
import { flattenRelations } from './canvas-relations.js'
import { containerRemovalText } from '../../../outline/container-view.js'
import {
  SCOPE_METRICS,
  buildLayerLayout,
  collapseContainers,
  fitOutlineView,
  outlineRelationCounts,
  outlineToolPosition,
  outlineZoomDetail,
  containerCardSize,
  displayNodes,
  descendantsOf,
  freeContentBox,
  freeExpandedSize,
  isFreeContainer,
  nodeStats,
  packLayer,
  projectRelations,
  scopeConnections,
  scopeCrumbs,
  scopePathIds,
  scopeStats
} from './outline-scope.js'
import { exportOutlineCanvas } from '../../../../services/outline-export.js'
import {
  CONTAINER_COLORS,
  STATUS,
  STATUS_COLORS
} from './outline-paper.js'
import { uid } from '../../../../db/database'
import { useAiStore } from '../../../../stores/ai'
import { useUiStore } from '../../../../stores/ui'
import { NPopover, NDropdown } from 'naive-ui'
import OIcon from '../../../OIcon.vue'
import DLinkPicker from '../../../DLinkPicker.vue'
import { useAssistantTaskStore } from '../../../../stores/assistant-task.js'
import OutlineNodeDrawer from './OutlineNodeDrawer.vue'
import OutlineNodeDetail from './OutlineNodeDetail.vue'
import Glyph from './OutlineGlyph.vue'

import { OUTLINE_LAYOUT_KEY } from './outline-layout.js'
const outlineWorkspace=inject(OUTLINE_LAYOUT_KEY,null)
function edgeColor(rel) {
  if (!outlineWorkspace || rel.color) return modelEdgeColor(rel)
  if (ui.theme !== 'night') return rel.kind === '伏笔' ? '#347963' : '#665f77'
  return rel.kind === '伏笔' ? '#a2d8cd' : '#d4d2e0'
}
const detailTarget=computed(()=>outlineWorkspace?.detailTarget.value || null)
const work = useWorkStore()
const ai = useAiStore()
const ui = useUiStore()
const cardDensity = 'draft'
const canvasEl = ref(null)
const { zoom, tx, ty, innerStyle, onWheel, onPanStart, centerOn } = usePanZoom(canvasEl, { minZoom: 0.2 })
const dotsVisible = computed(() => work.canvasPrefs.showDots !== false)
const dotGridStyle = computed(() => {
  const base = 24 * zoom.value
  const spacing = base < 12 ? base * 2 : base > 48 ? base / 2 : base
  return {
    backgroundSize: `${spacing}px ${spacing}px`,
    backgroundPosition: `${tx.value % spacing - spacing / 2}px ${ty.value % spacing - spacing / 2}px`
  }
})

const dragPos = reactive(new Map()) // 拖动中的临时坐标（mouseup 统一落库）
const dragSize = reactive(new Map()) // 拖拽调整大小时的临时尺寸
const editText = ref(null) // { id, value } 模块内行内文本编辑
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
  for (const n of live.value) {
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
      const count = live.value.filter((k) => k.parentId === c.id).length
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
const draftTotals = computed(() => scopeStats(live.value, scopeId.value))
const chapterLabels = computed(() => {
  const result = new Map()
  for (const { owner, rel } of relationEntries.value) {
    const dest = nodeById(rel.toId)
    const chapter = owner.kind === 'anchor' ? owner : dest?.kind === 'anchor' ? dest : null
    if (!chapter) continue
    const id = chapter === owner ? dest?.id : owner.id
    const title = chapterOf(chapter)?.title || chapter.title
    if (title && id && !result.has(id)) result.set(id, title)
  }
  return result
})
function chapterLabel(n) {
  const title = chapterLabels.value.get(n.id) || n.chapter || ''
  return /^(第\s*.+?章)/.exec(title)?.[1] || title
}
const roleOptions = Object.entries(SHAPE_LABEL).map(([key, label]) => ({ key, label }))
const statusOptions = Object.entries(STATUS).map(([key, label]) => ({ key, label }))
const legendVisible = computed(() => work.canvasPrefs.showLegend !== false)
function showDetails(n) {
  if (n) work.selOlnodeId = n.id
  outlineWorkspace?.open('right')
}
function changeZoom(value) {
  const box = canvasEl.value
  if (!box) return
  const next = Math.max(.2, Math.min(2.2, value))
  const scale = next / zoom.value
  tx.value = box.clientWidth / 2 + (tx.value - box.clientWidth / 2) * scale
  ty.value = box.clientHeight / 2 + (ty.value - box.clientHeight / 2) * scale
  zoom.value = next
}
watch(drawerId,id=>{if(outlineWorkspace&&id){work.selOlnodeId=id;outlineWorkspace.open('right')}})
const viewMulti = ref(false)
const picked = reactive(new Set())
const openProduction = inject('openOutlineProduction', null)
function launchRoute(nodeId) {
  ctxMenu.value = null
  if (!openProduction) {
    useAssistantTaskStore().open('outline').catch(error => window.$msg?.warning(error.message))
    return
  }
  const id = nodeId || work.selOlnodeId || scopeId.value
  openProduction(viewMulti.value && picked.size ? [...picked] : id ? [id] : [])
}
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
const live = computed(() => displayNodes(work.liveOlnodes()))
const bookEmpty = computed(() => !live.value.length)
const nodeIndex = computed(() => new Map(live.value.map(n=>[n.id,n])))
const nodeById = (id) => nodeIndex.value.get(id)
const openFrames = computed(() => expandedFrames(live.value, expandedSet.value,
  n => n.kind === 'container' ? containerCardSize(live.value, n, expandedSet.value) : effSize(n, cardDensity)))
const posOf = n => dragPos.get(n.id) || openFrames.value.get(n.id) || { x: n.canvasX, y: n.canvasY }
const sizeOf = (n) => dragSize.get(n.id) || effSize(n, cardDensity)
const childrenByParent = computed(() => {
  const byId = new Map()
  for (const node of live.value) {
    if (!byId.has(node.parentId)) byId.set(node.parentId, [])
    byId.get(node.parentId).push(node)
  }
  return byId
})
const kidsOf = n => childrenByParent.value.get(n.id) || []

const scopeId = computed(() => {
  const id = work.canvasPrefs.scopeId
  if (!id) return null
  return live.value.some((n) => n.id === id && n.kind === 'container') ? id : null
})
const expandedSet = computed(() => new Set((work.canvasPrefs.expanded || []).filter(id => nodeById(id)?.kind === 'container')))
const layerLayout = computed(() => buildLayerLayout(live.value, scopeId.value, expandedSet.value))

// 位置和连线共用 rectOf 的过渡帧。只在小画布短时插值，大图和减少动态直接取最终值。
const prefersReducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
const movingRects = shallowRef(null)
let motionFrame = 0
function stopContainerMotion() {
  if (motionFrame) cancelAnimationFrame(motionFrame)
  motionFrame = 0
  movingRects.value = null
}
function snapshotPositions() {
  if (prefersReducedMotion() || renderNodes.value.length > 80 || relationEntries.value.length > 100) return null
  return new Map(renderNodes.value.map(n => [n.id, rectOf(n)]))
}
function settlePositions(before) {
  stopContainerMotion()
  if (!before || renderNodes.value.length > 80) return
  const moves = []
  for (const n of renderNodes.value) {
    const from = before.get(n.id)
    if (!from) continue
    const to = rectOf(n)
    if (to && (from.x !== to.x || from.y !== to.y)) moves.push({ id: n.id, from, to })
  }
  if (!moves.length) return
  const start = performance.now()
  function tick(now) {
    if (now - start >= 230 || document.hidden || prefersReducedMotion()) return stopContainerMotion()
    const left = (1 - Math.max(0, now - start) / 230) ** 3
    movingRects.value = new Map(moves.map(({ id, from, to }) => [id, {
      ...to, x: to.x + (from.x - to.x) * left, y: to.y + (from.y - to.y) * left
    }]))
    motionFrame = requestAnimationFrame(tick)
  }
  tick(start)
}

const visNodes = computed(() => layerLayout.value.layer)
const freeChildren = computed(() => layerLayout.value.freeChildren || [])
const freeChildNodes = computed(() => freeChildren.value.map((i) => i.node))
const renderNodes = computed(() => [...visNodes.value, ...freeChildNodes.value])
const scopeEmpty = computed(() => !visNodes.value.length)
const visibleIdSet = computed(() => layerLayout.value.visibleIds)
const containerSizes = computed(() => layerLayout.value.sizes)
const isExpanded = id => expandedSet.value.has(id)

const draggingId = ref(null)
function rectOf(n) {
  if (!n) return null
  const moving = movingRects.value?.get(n.id)
  if (moving) return moving
  const p = posOf(n)
  if (!p) return null
  const size = dragSize.get(n.id) || openFrames.value.get(n.id) || containerSizes.value.get(n.id) || sizeOf(n)
  return { x: p.x, y: p.y, w: size.w, h: size.h }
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
function edgeLabelStyle(e) {
  const s = {
    left: e.mid.x + 'px',
    top: e.mid.y + 'px',
    '--elabel-scale': zoomDetail.value.labelScale,
    '--elabel-active-scale': zoomDetail.value.activeLabelScale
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
const relationEntries = computed(() => flattenRelations(live.value))
const relationCounts = computed(() => outlineRelationCounts(relationEntries.value, nodeIndex.value))
const obstacleRects = computed(() => {
  const out = []
  for (const n of renderNodes.value) {
    // 展开的分区只划定范围，连线可以穿过外框。
    if (isFreeContainer(n) && isExpanded(n.id)) continue
    const r = rectOf(n)
    if (r) out.push({ ...r, id: n.id })
  }
  return out
})
const containerIds = computed(() => new Set([
  ...renderNodes.value.filter(n => n.kind === 'container' && !(isFreeContainer(n) && isExpanded(n.id))).map(n => n.id),
]))
const portsOf = n => shapePorts(rectOf(n))
function insideContainer(nodeId, cid) {
  let cur = nodeById(nodeId)
  const seen = new Set()
  while (cur && !seen.has(cur.id)) {
    if (cur.id === cid) return true
    seen.add(cur.id);cur = cur.parentId ? nodeById(cur.parentId) : null
  }
  return false
}
function edgeObstacles(fromId, toId) {
  if(!containerIds.value.size) return obstacleRects.value
  return obstacleRects.value.filter(r => {
    return !containerIds.value.has(r.id) || !(insideContainer(fromId,r.id)||insideContainer(toId,r.id)) || r.id === fromId || r.id === toId
  })
}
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
    const n=nodeById(endpoint.nodeId)
    if (!n || !posOf(n) || !visibleIdSet.value.has(n.id)) return null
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
  if(target.nodeId && !target.side) dst=endpointGeom({...target,side:sideBetween({x:src.point.x,y:src.point.y,w:0,h:0},rectOf(nodeById(target.nodeId))).to},src.point,visiting,renderedMap)
  else if(!target.nodeId && !target.point) dst=endpointGeom(target,src.point,visiting,renderedMap) || dst
  if(!source.nodeId && !source.point) src=endpointGeom(source,dst.point,visiting,renderedMap) || src
  /* 同一对模块之间的多条关系平行错开，避免完全重叠。 */
  if (rel._parallel) {
    src = { ...src, point: shiftPort(src.point, src.side, rel._parallel) }
    dst = { ...dst, point: shiftPort(dst.point, dst.side, rel._parallel) }
  }
  const obs=edgeObstacles(src.nodeId,dst.nodeId)
  const routing=routeDraft.value?.key===key?routeDraft.value.routing:rel.routing
  const context={waypoints:routing?.waypoints,custom:routing?null:rel.custom}
  const signature=JSON.stringify([src.point,src.side,dst.point,dst.side,work.canvasPrefs.edgeStyle,context,source.nodeId,target.nodeId,rel.label,rel._parallel||0])
  const build=previous=>{
    const g=routeEdge(src.point,src.side,dst.point,dst.side,obs,work.canvasPrefs.edgeStyle,18,16,{...context,previous,occupiedSegments:occupiedChannels(key,src.point,dst.point)})
    // Legacy module -> junction paths stored t in the reverse direction.
    g.parameterReversed=!!rel.toJunction&&!rel.fromJunction
    g.source=source;g.target=target
    g.mid=labelPoint(g,obs,Math.max(60,Math.min(160,(rel.label||'').length*12+20)),26)
    return g
  }
  return preview?build(routeCache.entries.get(key)?.g):routeCache.get(key,signature,obs,build)
}
function edgeGeomFor(n,r,visiting=new Set(),renderedMap=null) {
  if(visiting.has(r.id)) return null
  const next=new Set(visiting);next.add(r.id)
  return geometryBetween(r.fromJunction||{nodeId:n.id,side:r.fromSide},r.toJunction||{nodeId:r.toId,side:r.toSide},r,r.id,next,false,renderedMap)
}
const scopedRelations = computed(() => projectRelations(relationEntries.value, live.value, scopeId.value, layerLayout.value))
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
    const a = nodeById(group.from), b = nodeById(group.to)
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
    const g = geometryBetween(source, target, { ...rel, _parallel: parallel }, group.key, new Set(), false, renderedByRelId)
    if (!g) continue
    keys.add(group.key)
    if (only && !group.projected) renderedByRelId.set(only.rel.id, g)
    const arrows = only ? (only.rel.arrows || '->') : group.arrow
    const trim = 7 * relArrowScale(rel) * Math.cos(.42) + relEdgeWidth(rel) * .4
    const displayLabel = group.relations.length > 1
      ? (group.projected ? group.relations.length + ' 条关联' : group.kind + ' · ' + group.relations.length)
      : group.label
    const width = Math.max(52, Math.min(160, (displayLabel || '').length * 12 + 20))
    const mid = labelPoint(g, [...obstacleRects.value, ...labels], width, 22)
    if (displayLabel) labels.push({ x: mid.x - width / 2, y: mid.y - 28, w: width, h: 22 })
    const dashed = only ? dashOf(only.rel.style, only.rel.kind) : (relDashed(group.kind) ? '5 4' : null)
    out.push({
      key: group.key,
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
      summary: !only ? groupHint(group.relations, id => nodeById(id) ? labelOf(nodeById(id)) : '外部情节') : '',
      ...g,
      mid,
      dTrim: trimEdgeD(g, arrows !== '--' ? trim : 0, arrows === '<->' ? trim : 0),
      color: only ? edgeColor(only.rel) : relColor(group.kind),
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
  for (const e of edges.value) {
    const a = e.arrow || '->'
    const tip=e.b,dir=e.endDir,tail=e.a,tdir={x:-e.startDir.x,y:-e.startDir.y}
    if (a === '->' || a === '<->') {
      heads.push(arrowHeadDir(tip.x, tip.y, dir, 7 * relArrowScale(e.rel)))
      fills.push(e.color)
    }
    if (a === '<->') {
      heads.push(arrowHeadDir(tail.x, tail.y, tdir, 7 * relArrowScale(e.rel)))
      fills.push(e.color)
    }
  }
  return { heads, fills }
})

/* ---------- 层级条 / 抽屉 / 搜索 / 多选 / 关系组 ---------- */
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
  placement.cancel()
  viewMulti.value = !viewMulti.value
  if (viewMulti.value) {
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
const marquee = ref(null)
function beginPanOrSelect(e) {
  if (!viewMulti.value || e.button !== 0 || e.target.closest('.oc-node,button,input,textarea,.oc-edge-hit,.oc-elabel')) {
    onPanStart(e)
    return
  }
  e.preventDefault()
  const start = canvasPt(e)
  const cancel = () => { marquee.value = null }
  pointerGesture(e, ev => {
    const end = canvasPt(ev)
    marquee.value = { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
      w: Math.abs(end.x - start.x), h: Math.abs(end.y - start.y) }
  }, (ev, moved) => {
    const box = marquee.value
    cancel()
    if (!moved || !box) return
    if (!ev.shiftKey) picked.clear()
    for (const n of visNodes.value) {
      const r = rectOf(n)
      if (r && r.x >= box.x && r.y >= box.y && r.x+r.w <= box.x+box.w && r.y+r.h <= box.y+box.h) picked.add(n.id)
    }
  }, cancel)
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
function confirmWrap(quick = false) {
  if (work.aiApplying || picked.size < 2) return
  const title = quick === true ? '新容器' : wrapTitle.value.trim()
  if (!title) return
  const nodes = [...picked].map(nodeById)
  if (nodes.some(n => !n || (n.parentId || null) !== scopeId.value)) return
  const frame = enclosingFrame(nodes.map(rectOf))
  const row = work.olnodeWrap([...picked], {
    title, summary: quick === true ? '' : wrapSummary.value, color: CONTAINER_COLORS[0][0],
    x: frame.x, y: frame.y
  })
  if (!row) return
  work.olnodeSetSize(row.id, frame.w, frame.h)
  picked.clear()
  viewMulti.value = false
  wrapOpen.value = false
  work.selOlnodeId = row.id
  if (quick === true) setExpanded(row.id, true)
  else {
    drawerId.value = row.id
    nextTick(() => {
      const r = rectOf(row)
      if (r) centerOn(r.x + r.w / 2, r.y + r.h / 2)
    })
  }
  window.$msg?.success('已打包为容器，双击标题可改名')
}
const anchorMenuOptions = computed(() => {
  const out = [{ label: '新建空白锚点', key: 'anchor' }]
  if (work.liveChapters?.length) {
    out.push({ type: 'divider', key: 'anchor-divider' })
    out.push(...work.liveChapters.slice(0, 40).map((c) => ({ label: c.title || '未命名章节', key: `chapter:${c.id}` })))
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
function startContainerPlacement() {
  return startPlacement('container', {
    title: '新容器',
    containerLayout: 'free',
    containerPreset: 'box',
    w: SCOPE_METRICS.freeBoxDefaultW,
    h: SCOPE_METRICS.freeBoxDefaultH,
    freeW: SCOPE_METRICS.freeBoxDefaultW,
    freeH: SCOPE_METRICS.freeBoxDefaultH,
    manualW: true,
    manualH: true
  })
}
function onModuleSelect(kind, key) {
  if (kind === key) return startPlacement(kind)
  const prefix = kind === 'anchor' ? 'chapter:' : 'volume:'
  const entries = kind === 'anchor' ? work.liveChapters : work.liveVolumes
  const target = key.startsWith(prefix) && entries.find(row => row.id === key.slice(prefix.length))
  if (target) startPlacement(kind, { refId: target.id, title: target.title || '' })
}
const canvasOpacity = computed(() => normalizeCanvasOpacity(work.canvasPrefs.canvasOpacity))
function statusLabel(n) {
  return n?.status ? STATUS[n.status] || '未标记' : '未标记'
}
function statusColor(n) {
  return STATUS_COLORS[n?.status] || '#b8bfa9'
}
function containerSummary(n) {
  const first = String(n.text || '').split('\n').find((x) => x.trim())
  if (first) return first.trim()
  const titles = kidsOf(n).map(k => k.title?.trim()).filter(Boolean)
  return titles.length ? titles.slice(0, 3).join('  →  ') + (titles.length > 3 ? ' …' : '')
    : kidsOf(n).length ? '已收纳 ' + kidsOf(n).length + ' 个模块' : '双击标题改名，拖入卡片开始编排'
}
// 同一轮渲染中标题、进度条和状态共用一次统计。
const progressByContainer = computed(() => {
  const stats = new Map()
  function visit(n) {
    if (stats.has(n.id)) return stats.get(n.id)
    const s = { total: 0, done: 0, blocks: 0, pct: 0, complete: false }
    stats.set(n.id, s)
    for (const child of kidsOf(n)) {
      if (child.kind === 'event') {
        s.total++
        if (child.status === 'done') s.done++
      } else if (child.kind === 'container') {
        const sub = visit(child)
        s.total += sub.total
        s.done += sub.done
        s.blocks += sub.blocks + 1
      }
    }
    s.complete = s.total > 0 && s.total === s.done
    if (s.total) s.pct = Math.round(s.done / s.total * 100)
    return s
  }
  for (const n of live.value) if (n.kind === 'container') visit(n)
  return stats
})
const containerProgress = n => progressByContainer.value.get(n.id)
function patchGroup(field, value) {
  const edge = selectedEdge.value
  if (!edge?.group || edge.projected) return
  work.olnodePushUndo(true)
  for (const { owner, rel } of edge.relations) work.olnodeRelPatchAny(owner.id, rel.id, { [field]: value })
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
  if (!n || n.deletedAt) return
  work.olnodePushUndo()
  if (patch.title != null) work.olnodeSetTitle(n.id, patch.title)
  if (patch.body != null) work.olnodeSetRich(n.id, patch.body, null)
  if (patch.chapter != null) work.olnodeSetChapter(n.id, patch.chapter)
  if (patch.shape != null) work.olnodeSetShape(n.id, patch.shape, { keepSize: true })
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
  const n = drawerNode.value
  if (!n || !n.parentId) return
  const parent = nodeById(n.parentId)
  work.olnodeMoveTo(n.id, parent?.parentId || null)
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
  for (const n of renderNodes.value) {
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
  for (const n of renderNodes.value) eat(rectOf(n))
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
function fitLayer(readable = false) {
  const el = canvasEl.value
  const view = el && fitOutlineView(bounds.value, el.clientWidth, el.clientHeight, readable)
  if (!view) return
  zoom.value = view.zoom
  tx.value = view.tx
  ty.value = view.ty
}
function fitView() {
  fitLayer(false)
}
function shiftNodeTree(id, dx, dy) {
  if (!dx && !dy) return
  const n = nodeById(id)
  if (!n) return
  const group = n.kind === 'container' ? [n, ...work.olnodeDescendants(id).map(g => nodeById(g.id))] : [n]
  for (const g of group) {
    if (g.canvasX == null || g.canvasY == null) continue
    work.olnodeSetCanvas(g.id, Math.round(g.canvasX + dx), Math.round(g.canvasY + dy))
  }
}
function tidyAll() {
  const width = Math.max(900, (canvasEl.value?.clientWidth || 1200) / Math.max(0.6, zoom.value) - 80)
  const packed = packLayer(live.value, scopeId.value, (n) => (
    rectOf(n) || effSize(n, cardDensity)
  ), { maxWidth: width })
  if (!packed.positions.size) return
  work.olnodePushUndo(true)
  for (const [id, p] of packed.positions) {
    const n = nodeById(id)
    if (n && n.kind === 'container' && n.canvasX != null && n.canvasY != null) {
      shiftNodeTree(id, p.x - n.canvasX, p.y - n.canvasY)
    } else {
      work.olnodeSetCanvas(id, p.x, p.y)
    }
  }
  dragPos.clear()
  nextTick(() => fitView())
}
defineExpose({ tidyAll })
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
  return work.canvasPrefs.snap ? Math.round(v / 16) * 16 : Math.round(v)
}
function canvasPt(e) {
  const r = canvasEl.value.getBoundingClientRect()
  return { x: (e.clientX - r.left - tx.value) / zoom.value, y: (e.clientY - r.top - ty.value) / zoom.value }
}
function hitConnTarget(pt, exclude = new Set()) {
  const nodes = [...renderNodes.value].reverse()
  for (const n of nodes) {
    if (exclude.has(n.id) || n.kind === 'container') continue
    const r = rectOf(n)
    if (r && pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h) return n
  }
  for (const n of nodes) {
    if (exclude.has(n.id)) continue
    const r = rectOf(n)
    if (r && pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h) return n
  }
  return null
}

/* ---------- 层级导航 / 相机 / 就地展开 ---------- */
const scopeCrumbsList = computed(() => scopeCrumbs(live.value, scopeId.value))
const scopeParent = computed(() => (scopeId.value ? (nodeById(scopeId.value)?.parentId || null) : null))
const scopeColor = computed(() => {
  const n = scopeId.value ? nodeById(scopeId.value) : null
  return n?.color || '#6e8c79'
})
const scopeKey = (id) => id || 'root'

function saveCamera(id = scopeId.value) {
  if (!work.canvasPrefs.cameras) work.canvasPrefs.cameras = {}
  work.canvasPrefs.cameras[scopeKey(id)] = { zoom: zoom.value, tx: tx.value, ty: ty.value }
  work.saveCanvasPrefs()
}
function restoreCamera(id) {
  const c = work.canvasPrefs.cameras?.[scopeKey(id)]
  if (!c || !Number.isFinite(c.zoom)) return false
  zoom.value = Math.max(0.2, Math.min(2.2, c.zoom))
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

function focusScope(id, { animate = true, restore = true } = {}) {
  const target = id || null
  if (target && !live.value.some((n) => n.id === target && n.kind === 'container')) return
  if (target === scopeId.value) return
  const leavingScopeId = scopeId.value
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
  if (leavingScopeId && direction === 'return') {
    const returned = nodeById(leavingScopeId)
    if (returned && (returned.parentId || null) === target) work.selOlnodeId = returned.id
  }
  nextTick(() => {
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
  const parent = n.parentId || null
  if (parent !== scopeId.value) {
    focusScope(parent, { animate: false })
  }
  nextTick(() => requestAnimationFrame(() => {
    if (!nodeById(id)) return
    work.selOlnodeId = id
    if (openDrawer) drawerId.value = id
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

function toggleInline(id) {
  const node = nodeById(id)
  if (!isFreeContainer(node)) return
  setExpanded(id, !isExpanded(id))
}

const nodeDrag = ref(null)
const laneSnapGuides = ref([])
const dropMessage = computed(() => nodeDrag.value?.locked ? '保持原归属' : '')

function persistFrame(id, before, after) {
  if (before.x !== after.x || before.y !== after.y) work.olnodeSetCanvas(id, after.x, after.y)
  if (before.w !== after.w || before.h !== after.h) work.olnodeSetSize(id, after.w, after.h)
}

function ensureLaneFitsChild(id, childId) {
  const parent = nodeById(id)
  const child = nodeById(childId)
  if (!parent || !child || !isExpanded(id)) return
  const base = { x: parent.canvasX, y: parent.canvasY, ...freeExpandedSize(parent) }
  persistFrame(id, base, growFrame(base, rectOf(child)))
}

function laneChildBounds(laneId) {
  const kids = kidsOf({ id: laneId })
  if (!kids.length) return null
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const k of kids) {
    const r = rectOf(k)
    if (!r) continue
    minX = Math.min(minX, r.x)
    minY = Math.min(minY, r.y)
    maxX = Math.max(maxX, r.x + r.w)
    maxY = Math.max(maxY, r.y + r.h)
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null
}

function fitContainerToChildren(id) {
  const lane = nodeById(id)
  if (!lane) return
  if (!isExpanded(id)) setExpanded(id, true)
  const frame = enclosingFrame(kidsOf(lane).map(rectOf))
  work.olnodePushUndo(true)
  if (!frame) {
    work.olnodeSetSize(id, SCOPE_METRICS.freeBoxDefaultW, SCOPE_METRICS.freeBoxDefaultH)
    return
  }
  work.olnodeSetCanvas(id, frame.x, frame.y)
  work.olnodeSetSize(id, frame.w, frame.h)
}

function beginNewEvent(row) {
  if (!row) return
  nextTick(() => {
    if (visibleIdSet.value.has(row.id)) {
      startInlineEdit(row, { focus: 'title' })
      nextTick(() => canvasEl.value?.querySelector('.editing .oc-inplace-title')?.select())
    }
  })
}

function addEventInContainer(id) {
  const lane = nodeById(id)
  if (!lane || lane.kind !== 'container') return
  if (!isExpanded(lane.id)) setExpanded(lane.id, true)
  const lr = rectOf(lane) || { x: Number(lane.canvasX) || 0, y: Number(lane.canvasY) || 0, ...freeExpandedSize(lane) }
  const cb = freeContentBox(lane, lr) || lr
  const s = effSize({ kind: 'event' }, cardDensity)
  const occupied = kidsOf(lane).map((k) => rectOf(k)).filter(Boolean)
  const spot = freeSpotFor(occupied, s, cb.x + 20, cb.y + 18)
  const row = work.olnodeAdd(lane.id, {
    kind: 'event',
    title: '新事件',
    canvasX: Math.round(spot.x),
    canvasY: Math.round(spot.y)
  })
  if (row) {
    ensureLaneFitsChild(lane.id, row.id)
    beginNewEvent(row)
  }
}

const arrangeId = ref(null)
const arrangementLanes = computed(() => {
  const active = nodeById(arrangeId.value)
  if (!active || !isFreeContainer(active)) return []
  const lanes = [active, ...live.value.filter(n => n.id !== active.id &&
    (n.parentId || null) === (active.parentId || null) && isFreeContainer(n) && kidsOf(n).length)]
  return lanes.map(node => ({
    node,
    cards: kidsOf(node).map(k => ({
      id: k.id, title: String(labelOf(k) || '未命名'), pin: k.pin,
      x: k.canvasX ?? 0, y: k.canvasY ?? 0,
      ...(openFrames.value.get(k.id) || (k.kind === 'container' ? containerCardSize(live.value, k, expandedSet.value) : effSize(k, cardDensity)))
    }))
  }))
})
const arrangementRanks = computed(() => chapterRanks(live.value, work.liveChapters, relationEntries.value))
function applyArrangement(frames) {
  const lanes = arrangementLanes.value
  if (work.aiApplying || !frames?.length || !lanes.length) return
  const original = new Map()
  for (const frame of frames) {
    const lane = lanes.find(l => l.node.id === frame.id)
    if (!lane || frame.cards.length !== lane.cards.length || frame.cards.some(c => nodeById(c.id)?.parentId !== frame.id)) return
    for (const card of lane.cards) original.set(card.id, card)
  }
  const positions = snapshotPositions()
  work.olnodePushUndo(true)
  const expanded = new Set(expandedSet.value)
  for (const frame of frames) {
    const n = nodeById(frame.id)
    expanded.add(n.id)
    if (n.canvasX !== frame.x || n.canvasY !== frame.y) work.olnodeSetCanvas(n.id, frame.x, frame.y)
    work.olnodeSetSize(n.id, frame.w, frame.h)
    for (const c of frame.cards) {
      const child = nodeById(c.id)
      if (child.pin) continue
      if (child.canvasX == null || child.canvasY == null) work.olnodeSetCanvas(c.id, c.x, c.y)
      else {
        const origin = original.get(c.id)
        shiftNodeTree(c.id, c.x - origin.x, c.y - origin.y)
      }
    }
  }
  work.canvasPrefs.expanded = [...expanded]
  settlePositions(positions)
  work.saveCanvasPrefs()
  arrangeId.value = null
  window.$msg?.success('已整理，按 Ctrl+Z 可撤销')
}

// 悬浮工具条按屏幕像素定位，独立于画布缩放。
const zoomDetail = computed(() => outlineZoomDetail(zoom.value))
const selectionTools = ref(null)
const toolBounds = ref(null)
watch([canvasEl, selectionTools], ([canvas, tools], _, onCleanup) => {
  if (!canvas || !tools) return
  const measure = () => {
    toolBounds.value = {
      viewport: { width: canvas.clientWidth, height: canvas.clientHeight },
      tools: { width: tools.offsetWidth, height: tools.offsetHeight }
    }
  }
  measure()
  const observer = new ResizeObserver(measure)
  observer.observe(canvas)
  observer.observe(tools)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })

const selectedObject = computed(() => {
  const id = work.selOlnodeId
  if (!id || !visibleIdSet.value.has(id) || viewMulti.value || placementDraft.value ||
      draggingId.value || resizing.value || connecting.value ||
      editText.value || editTitle.value || ctxMenu.value || blankCtx.value || wrapOpen.value ||
      tagPop.value || citePick.value || selectedEdgeKey.value || selectedJunctionKey.value) return null
  return nodeById(id)
})
const selectionToolsStyle = computed(() => {
  const rect = rectOf(selectedObject.value)
  const bounds = toolBounds.value
  if (!rect || !bounds) return { visibility: 'hidden' }
  const camera = { zoom: zoom.value, tx: tx.value, ty: ty.value }
  const { viewport, tools } = bounds
  const point = outlineToolPosition(rect, camera, viewport, tools)
  if (!point) return { visibility: 'hidden' }

  // 紧贴分区顶部的子卡会让工具条盖住进入和折叠按钮。优先放到标题条外侧。
  const parent = openFrames.value.get(selectedObject.value.parentId)
  const below = camera.ty + (rect.y + rect.h) * camera.zoom + 8
  if (parent) {
    const head = camera.ty + parent.y * camera.zoom
    if (point.top < head + SCOPE_METRICS.headH * camera.zoom && point.top + tools.height > head) {
      point.top = head - tools.height - 8
    }
  }
  if (point.top < 55 && below + tools.height <= viewport.height - 60) point.top = below
  return { left: point.left + 'px', top: Math.max(5, point.top) + 'px' }
})

function digestTitle(n) {
  return cardTitleOf(n) || plainText(n).trim().split('\n', 1)[0] || '（空模块）'
}
function scopeSubtreeNodes() {
  return scopeId.value ? descendantsOf(live.value, scopeId.value) : live.value.slice()
}
function expandAllDeep() {
  const ids = scopeSubtreeNodes().filter((n) => n.kind === 'container' && (kidsOf(n).length || isFreeContainer(n))).map((n) => n.id)
  if (!ids.length) return
  work.canvasPrefs.expanded = [...new Set([...(work.canvasPrefs.expanded || []), ...ids])]
  work.saveCanvasPrefs()
  nextTick(() => fitLayer(false))
}
function collapseAllDeep() {
  work.canvasPrefs.expanded = collapseContainers(scopeSubtreeNodes(), work.canvasPrefs.expanded || [])
  work.saveCanvasPrefs()
  nextTick(() => fitLayer(false))
}
const canCollapseLayer = computed(() => visNodes.value.some(n => n.kind === 'container' && isExpanded(n.id)))
function collapseLayer() {
  if (!canCollapseLayer.value) return
  work.canvasPrefs.expanded = collapseContainers(visNodes.value, work.canvasPrefs.expanded || [])
  work.saveCanvasPrefs()
  nextTick(fitView)
}

/* 分区对齐辅助 */
function snapFreeLane(n, nextX, nextY, size) {
  const threshold = 12 / Math.max(0.4, zoom.value)
  const gap = 12
  const siblings = visNodes.value.filter((x) => x.id !== n.id && isFreeContainer(x))
  let bestDx = null
  let bestDy = null
  let guideV = null
  let guideH = null
  const testX = (delta, lineX, o) => {
    const abs = Math.abs(delta)
    if (abs <= threshold && (bestDx === null || abs < Math.abs(bestDx))) {
      bestDx = delta
      guideV = { orientation: 'v', pos: lineX, from: Math.min(nextY, o.y) - 24, to: Math.max(nextY + size.h, o.y + o.h) + 24 }
    }
  }
  const testY = (delta, lineY, o) => {
    const abs = Math.abs(delta)
    if (abs <= threshold && (bestDy === null || abs < Math.abs(bestDy))) {
      bestDy = delta
      guideH = { orientation: 'h', pos: lineY, from: Math.min(nextX, o.x) - 24, to: Math.max(nextX + size.w, o.x + o.w) + 24 }
    }
  }
  for (const sib of siblings) {
    const o = rectOf(sib)
    if (!o) continue
    testX(o.x - nextX, o.x, o)
    testX(o.x + o.w - (nextX + size.w), o.x + o.w, o)
    testX(o.x + o.w + gap - nextX, o.x + o.w + gap, o)
    testX(o.x - gap - (nextX + size.w), o.x - gap, o)
    testY(o.y - nextY, o.y, o)
    testY(o.y + o.h - (nextY + size.h), o.y + o.h, o)
    testY(o.y + o.h + gap - nextY, o.y + o.h + gap, o)
    testY(o.y - gap - (nextY + size.h), o.y - gap, o)
  }
  const guides = []
  if (guideV) guides.push(guideV)
  if (guideH) guides.push(guideH)
  laneSnapGuides.value = guides
  return {
    x: nextX + (bestDx || 0),
    y: nextY + (bestDy || 0)
  }
}

/* ---------- 节点拖动（整框刚性拖带、框内卡片按实际框尺寸自由调位与干脆拖出归组） ---------- */
const linkStart = ref(null)
function onNodeDown(e, n) {
  if (e.button !== 0) return
  if (editText.value && editText.value.id === n.id) return
  if (e.target.closest('button, input, textarea, a, .oc-apt, .oc-rs')) return
  if (linkStart.value) {
    e.stopPropagation()
    const source = nodeById(linkStart.value)
    linkStart.value = null
    if (!source || source.id === n.id) return
    const { from, to } = sideBetween(rectOf(source), rectOf(n))
    const res = work.olnodeRelGesture({
      type: 'connect', source: { nodeId: source.id, side: from }, target: { nodeId: n.id, side: to }
    })
    if (!res.ok) window.$msg?.warning(res.error)
    return
  }
  if (viewMulti.value) {
    e.stopPropagation()
    if ((n.parentId || null) === scopeId.value) togglePick(n.id)
    return
  }
  e.stopPropagation()
  selectedEdgeKey.value = null
  selectedJunctionKey.value = null
  flowMode.value = 'idle'
  work.selOlnodeId = n.id
  closeFloaters()
  if (isFreeContainer(n) && isExpanded(n.id) && e.target.closest('.oc-cbody')) {
    onPanStart(e)
    return
  }

  const group = isFreeContainer(n) ? [n, ...work.olnodeDescendants(n.id).map(item => nodeById(item.id))] : [n]
  const origins = group.map(item => ({ id: item.id, ...posOf(item) }))
  const origin = origins[0]
  const size = rectOf(n) || sizeOf(n)
  const current = n.parentId !== scopeId.value ? nodeById(n.parentId) : null
  const parent = isFreeContainer(current) && isExpanded(current.id) ? current : null
  const candidates = isFreeContainer(n) ? [] : renderNodes.value
    .filter(item => isFreeContainer(item) && isExpanded(item.id) && !insideContainer(item.id, n.id))
    .map(item => ({ id: item.id, ...rectOf(item) }))
    .sort((a, b) => a.w * a.h - b.w * b.h)
  const startFrame = candidates.find(frame => frame.id === parent?.id)
  draggingId.value = n.id

  function finish() {
    dragPos.clear()
    dragSize.clear()
    draggingId.value = null
    nodeDrag.value = null
    laneSnapGuides.value = []
  }
  pointerGesture(e, ev => {
    let x = snap(origin.x + (ev.clientX - e.clientX) / zoom.value)
    let y = snap(origin.y + (ev.clientY - e.clientY) / zoom.value)
    if (isFreeContainer(n)) {
      const snapped = snapFreeLane(n, x, y, size)
      x = snapped.x
      y = snapped.y
    }
    dragPos.clear()
    dragSize.clear()
    for (const item of origins) {
      dragPos.set(item.id, { x: Math.round(item.x + x - origin.x), y: Math.round(item.y + y - origin.y) })
    }
    if (isFreeContainer(n)) return

    const card = { ...size, ...dragPos.get(n.id) }
    const staying = startFrame && (ev.altKey || containsCardCenter(startFrame, card, SCOPE_METRICS.detach))
    const frame = staying ? startFrame : !ev.altKey && candidates.find(f => f !== startFrame && containsCardCenter(f, card))
    const preview = frame ? growFrame(frame, card) : null
    if (frame) {
      dragPos.set(frame.id, { x: preview.x, y: preview.y })
      dragSize.set(frame.id, { w: preview.w, h: preview.h })
    }
    nodeDrag.value = {
      locked: ev.altKey, frame, preview,
      targetLaneId: frame && !staying ? frame.id : null,
      detachingLaneId: startFrame && !staying ? startFrame.id : null
    }
  }, (ev, moved) => {
    const viewport = canvasEl.value?.getBoundingClientRect()
    const outside = viewport && (ev.clientX < viewport.left || ev.clientX > viewport.right ||
      ev.clientY < viewport.top || ev.clientY > viewport.bottom)
    if (moved && !outside) {
      work.olnodePushUndo(true)
      const drop = nodeDrag.value
      for (const item of origins) {
        const p = dragPos.get(item.id)
        if (p) work.olnodeSetCanvas(item.id, p.x, p.y)
      }
      if (drop?.targetLaneId || drop?.detachingLaneId) {
        work.olnodeMoveTo(n.id, drop.targetLaneId || scopeId.value, null, null, { recordUndo: false })
      }
      if (drop?.frame) persistFrame(drop.frame.id, drop.frame, drop.preview)
    }
    finish()
  }, finish)
}
function findFreeContainerAt(pt, excludeIds = new Set()) {
  if (!pt) return null
  let best = null
  for (const c of renderNodes.value) {
    if (!isFreeContainer(c) || !isExpanded(c.id) || excludeIds.has(c.id)) continue
    const r = rectOf(c)
    if (!r || !containsCardCenter(r, { ...pt, w: 0, h: 0 })) continue
    const area = r.w * r.h
    if (!best || area < best.area) best = { node: c, area }
  }
  return best?.node || null
}

/* 拖动边框只调整大小，收起和展开由按钮控制。 */
const resizing = ref(false)
function startResize(e, n, dir) {
  if (e.button !== 0) return
  e.stopPropagation()
  e.preventDefault()
  const isFree = isFreeContainer(n)
  if (isFree && !isExpanded(n.id)) return
  resizing.value = n.id
  const current = rectOf(n) || sizeOf(n)
  const base = { w: current.w, h: current.h }
  const p0 = posOf(n)
  const minW = isFree ? SCOPE_METRICS.freeMinW : 96
  const maxW = isFree ? Math.max(base.w, SCOPE_METRICS.freeMaxW) : Infinity
  const minH = isFree ? SCOPE_METRICS.freeMinH : 36
  const maxH = isFree ? Math.max(base.h, SCOPE_METRICS.freeMaxH) : Infinity
  const childBox = isFree ? laneChildBounds(n.id) : null
  const childPad = SCOPE_METRICS.padding
  const hx = 0, hy = SCOPE_METRICS.headH, hb = 0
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
    if (canW && dir.includes('e')) {
      const floorW = childBox ? Math.max(minW, childBox.maxX + childPad - p0.x) : minW
      const rawW = base.w + dx
      w = Math.min(maxW, Math.max(floorW, rawW))
    }
    if (canH && dir.includes('s')) {
      const floorH = childBox ? Math.max(minH, childBox.maxY + hb + childPad - p0.y) : minH
      const rawH = base.h + dy
      h = Math.min(maxH, Math.max(floorH, rawH))
    }
    if (canW && dir.includes('w')) {
      const rightEdge = p0.x + base.w
      const floorW = childBox ? Math.max(minW, rightEdge - (childBox.minX - hx - childPad)) : minW
      const rawW = base.w - dx
      w = Math.min(maxW, Math.max(floorW, rawW))
      x = rightEdge - w
    }
    if (canH && dir.includes('n')) {
      const bottomEdge = p0.y + base.h
      const floorH = childBox ? Math.max(minH, bottomEdge - (childBox.minY - hy - childPad)) : minH
      const rawH = base.h - dy
      h = Math.min(maxH, Math.max(floorH, rawH))
      y = bottomEdge - h
    }
    dragSize.set(n.id, { w, h })
    if ((canW && dir.includes('w')) || (canH && dir.includes('n'))) dragPos.set(n.id, { x: Math.round(x), y: Math.round(y) })
  }
  const finish = () => {
    dragSize.delete(n.id)
    dragPos.delete(n.id)
    resizing.value = false
  }
  pointerGesture(e, apply, (ev, moved) => {
    const size = dragSize.get(n.id), pos = dragPos.get(n.id)
    if (moved) {
      work.olnodePushUndo(true)
      if (pos) work.olnodeSetCanvas(n.id, pos.x, pos.y)
      if (size) {
        work.olnodeSetSize(n.id, canW ? size.w : null, canH ? size.h : null)
      }
    }
    finish()
  }, finish)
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
  if (e.target.closest?.('.oc-node, .oc-elabel, .oc-edge-hit, .oc-eedit, .rg-eedit, .oc-ctx, .oc-junc-hit, .oc-junc-label, .oc-junc-tools, .oc-branch-drop')) return // 节点/连线/连接点/标签/浮层/菜单上不弹创建菜单
  const pt = canvasPt(e)
  blankCtx.value = { x: e.clientX, y: e.clientY, px: pt.x, py: pt.y, laneId: null }
}
function onLaneBodyCtx(e, n) {
  const pt = canvasPt(e)
  blankCtx.value = { x: e.clientX, y: e.clientY, px: pt.x, py: pt.y, laneId: n.id }
}
function openLaneCtxFromBlank() {
  const st = blankCtx.value
  blankCtx.value = null
  if (!st?.laneId) return
  work.selOlnodeId = st.laneId
  ctxMenu.value = { x: st.x, y: st.y, nodeId: st.laneId }
}
function onWheelC(e) {
  blankCtx.value = null
  onWheel(e)
}
function createAt(kind, extra = {}) {
  const st = blankCtx.value
  blankCtx.value = null
  if (!st) return
  const defaults = kind === 'note'
    ? { title: '新便签' }
    : kind === 'container' && !extra.containerLayout
      ? {
          title: '新容器',
          containerLayout: 'free',
          containerPreset: 'box',
          w: SCOPE_METRICS.freeBoxDefaultW,
          h: SCOPE_METRICS.freeBoxDefaultH,
          freeW: SCOPE_METRICS.freeBoxDefaultW,
          freeH: SCOPE_METRICS.freeBoxDefaultH,
          manualW: true,
          manualH: true
        }
      : {}
  const fields = { ...defaults, ...extra }
  const row = addNodeAt(kind, { x: st.px, y: st.py }, fields)
  if (row && row.kind === 'container' && row.containerLayout !== 'compact') setExpanded(row.id, true)
  else if (row && row.parentId) ensureLaneFitsChild(row.parentId, row.id)
  if (row?.kind === 'event') beginNewEvent(row)
}
function applyCanvasHistory(direction) {
  stopContainerMotion()
  if (work.aiApplying) return
  placement.cancel()
  cancelGesture?.()
  const changed = direction === 'undo' ? work.olnodeUndo() : work.olnodeRedo()
  if (!changed) return
  selectedEdgeKey.value = null
  selectedJunctionKey.value = null
  branchDropMenu.value = null
  flowMode.value = 'idle'
  closeFloaters()
  if (drawerId.value && !nodeById(drawerId.value)) drawerId.value = null
  for (const id of picked) if (!nodeById(id)) picked.delete(id)
}

/* Delete 键删除选中模块（输入态不劫持） */
function onKey(e) {
  if (e.key === 'Escape') {
    stopContainerMotion()
    linkStart.value = null
  }
  if (arrangeId.value || e.isComposing || e.keyCode === 229) return
  if (wrapOpen.value) {
    if (e.key === 'Escape') wrapOpen.value = false
    return
  }
  if (e.key === 'Escape' && cancelGesture) {
    cancelGesture()
    return
  }
  if (document.querySelector('.outline-production')) return
  if (e.defaultPrevented) return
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
  if (e.key === 'Escape') {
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
    if (selectedObject.value) work.selOlnodeId = null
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
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (e.repeat || work.aiApplying || cancelGesture) return
    if (editTitle.value || editText.value || edgeEdit.value || tagPop.value || connecting.value || citePick.value || branchDropMenu.value) return
    if (selectedJunction.value) { e.preventDefault(); removeSelectedJunction(); return }
    if (selectedEdge.value) {e.preventDefault();deleteSelectedEdge();return}
    if (work.selOlnodeId && visibleIdSet.value.has(work.selOlnodeId)) {
      e.preventDefault()
      const node = nodeById(work.selOlnodeId)
      if (node) onRemove(node)
    }
    return
  }
  if (!(e.ctrlKey || e.metaKey) && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && work.selOlnodeId && visibleIdSet.value.has(work.selOlnodeId)) {
    const n = nodeById(work.selOlnodeId)
    if (!n) return
    e.preventDefault()
    const step = e.shiftKey ? 24 : 8
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
    work.olnodePushUndo()
    shiftNodeTree(n.id, dx, dy)
    return
  }
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.isComposing || e.defaultPrevented) return
  if (t?.closest?.('select, [role="textbox"], [role="dialog"], .n-modal')) return
  const k = e.key.toLowerCase()
  if (k === 'g' && !work.aiApplying && !cancelGesture && !editText.value && !placementDraft.value) {
    if (e.shiftKey && selectedObject.value?.kind === 'container') {
      e.preventDefault()
      if (!e.repeat) dissolveContainer(selectedObject.value)
    } else if (!e.shiftKey && viewMulti.value && picked.size >= 2) {
      e.preventDefault()
      if (!e.repeat) confirmWrap(true)
    }
    return
  }
  if (k !== 'z' && k !== 'y') return
  e.preventDefault()
  applyCanvasHistory(k === 'z' && !e.shiftKey ? 'undo' : 'redo')
}
const nodeMenuEl = ref(null)
function onNodeCtx(e, n) {
  e.preventDefault()
  work.selOlnodeId = n.id
  const btn = e.type === 'click' && e.currentTarget?.getBoundingClientRect()
  ctxMenu.value = { x: btn ? btn.left : e.clientX, y: btn ? btn.bottom + 4 : e.clientY, nodeId: n.id }
  nextTick(() => {
    const menu = nodeMenuEl.value
    if (!menu || ctxMenu.value?.nodeId !== n.id) return
    ctxMenu.value.x = Math.max(6, Math.min(ctxMenu.value.x, window.innerWidth - menu.offsetWidth - 6))
    ctxMenu.value.y = Math.max(6, Math.min(ctxMenu.value.y, window.innerHeight - menu.offsetHeight - 6))
    if (e.type === 'click' && !e.detail) menu.querySelector('button')?.focus()
  })
}
function applyColor(c) {
  if (ctxMenu.value) work.olnodeSetColor(ctxMenu.value.nodeId, c)
}
const ctxNode = computed(() => (ctxMenu.value ? nodeById(ctxMenu.value.nodeId) : null))
function ctxAct(kind) {
  const n = ctxNode.value
  if (!n) return
  if (kind === 'shape') editDrawerNode({ shape: nextShape(n.shape) }, n.id)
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
    showDetails(n)
    return
  } else if (kind === 'moveout') {
    ctxMenu.value = null
    if (n.parentId) {
      const parent = nodeById(n.parentId)
      work.olnodeMoveTo(n.id, parent?.parentId || null)
      revealNode(n.id, { openDrawer: true })
      window.$msg?.success(`已移出「${parent?.title || '容器'}」`)
    }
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
    try { el.setSelectionRange(len, len) } catch {}
  })
}
function startInlineEdit(n, opts = {}) {
  if (!n) return
  if (editText.value && editText.value.id !== n.id) commitInline()
  const origTitle = String(n.title || '')
  const origText = String(n.text || '')
  const hasTitle = Boolean(origTitle.trim())
  const isContainer = n.kind === 'container'
  const isTextbox = n.kind === 'textbox'
  const showTitle = !isTextbox
  const focus = opts.focus || (isContainer ? 'title' : (hasTitle && !origText.trim() ? 'title' : 'body'))
  work.selOlnodeId = n.id
  selectedEdgeKey.value = null
  selectedJunctionKey.value = null
  closeFloaters()
  editText.value = { id: n.id, title: origTitle, text: origText, showTitle, focus, origTitle, origText }
  focusInlineField(n.id, focus)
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
  work.olnodePushUndo(true)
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

/* ---------- 锚点拖线建边（从拖出的接口出发，fromSide 随边存储） ---------- */
/* ---------- 连接点：贴合宿主渲染几何 + 双入口创建 + 沿线滑动 + 抉择标签 + 空白新建 ---------- */
const selectedJunctionKey = ref(null)
const juncSlideDraft = ref(null) // { ownerId, relId, junctionId, t }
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
      if (!p) continue
      const branchCount = branchCounts.get(`${edge.ownerId}:${edge.rel.id}:${j.id}`) || 0
      out.push({
        key: j.id,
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
    '--elabel-scale': zoomDetail.value.labelScale,
    '--elabel-active-scale': zoomDetail.value.activeLabelScale,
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
  const cleanup=()=>{window.removeEventListener('mousemove',move);window.removeEventListener('mouseup',up);cancelAnimationFrame(frame);frame=0;pending=null;cancelGesture=null}
  const up=ev=>{
    if(Math.hypot(ev.clientX-origin.x,ev.clientY-origin.y)>=4) {moved=true;pending=ev}
    if(pending) flush()
    cleanup();onEnd(ev,moved)
  }
  cancelGesture=()=>{cleanup();routeCache.entries=new Map(savedRoutes);onCancel()}
  window.addEventListener('mousemove',move);window.addEventListener('mouseup',up)
}
function selectEdge(edge) {
  selectedEdgeKey.value=edge.key;selectedJunctionKey.value=null;branchDropMenu.value=null;work.selOlnodeId=null;drawerId.value=null;flowMode.value='selected';closeFloaters()
  if (edge.group && edge.projected) groupDetailsOpen.value = true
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
  const nodes=[...renderNodes.value].reverse().sort((a,b)=>(a.kind==='container')-(b.kind==='container'))
  let best=null
  for(const n of nodes) for(const [side,p] of Object.entries(portsOf(n))) {
    const d=Math.hypot(p.x-pt.x,p.y-pt.y)
    if(d<=radius&&(!best||d<best.dist)) best={nodeId:n.id,side,point:p,dist:d}
  }
  if(best) return best
  for(const j of junctionItems.value) {
    if(edges.value.find(e=>e.rel?.id===j.relId)?.status==='blocked') continue
    if(!hostAllowed(j,exclude)) continue
    const d=Math.hypot(pt.x-j.x,pt.y-j.y)
    if(d<=radius&&(!best||d<best.dist)) best={ownerId:j.ownerId,relId:j.relId,junctionId:j.junctionId,point:{x:j.x,y:j.y},dist:d}
  }
  if(best) return best
  const n=hitConnTarget(pt)
  if(n) {
    const [side,p]=Object.entries(portsOf(n)).sort((a,b)=>Math.hypot(pt.x-a[1].x,pt.y-a[1].y)-Math.hypot(pt.x-b[1].x,pt.y-b[1].y))[0]
    return {nodeId:n.id,side,point:p}
  }
  for(const edge of edges.value) {
    if(edge.group) continue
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
    /* 从连接点或分叉把手拖到画布空白处（位移 >= 28px）：弹出「新建并连接 / 取消」轻量菜单 */
    const dragDist = Math.hypot(ev.clientX - originClient.x, ev.clientY - originClient.y)
    if (!edge && !originalSource.nodeId && dragDist >= 28) {
      const dropPt = canvasPt(ev)
      finish()
      branchDropMenu.value = { x: ev.clientX, y: ev.clientY, px: dropPt.x, py: dropPt.y, source: originalSource }
      return
    }
    finish()
  },finish)
}
function startConnect(e,n) {beginConnection(e,{nodeId:n.id,side:e.currentTarget?.dataset?.side||'right'})}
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
  if (!st) return null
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
    left: Math.max(12, Math.min(vw - 200, st.x + 10)) + 'px',
    top: Math.max(12, Math.min(vh - 180, st.y - 12)) + 'px'
  }
})
function createBranchDropNode(kind) {
  const st = branchDropMenu.value
  branchDropMenu.value = null
  if (!st) return
  const fields = kind === 'note' ? { title: '新便签' } : {}
  const row = addNodeAt(kind, { x: st.px, y: st.py }, fields)
  if (!row) return
  const srcGeom = endpointGeom(st.source, { x: st.px, y: st.py }, new Set(), renderedEdgeByRelId.value)
  const r = rectOf(row)
  const toSide = srcGeom && r ? sideBetween({ x: srcGeom.point.x, y: srcGeom.point.y, w: 0, h: 0 }, r).to : 'left'
  const result = work.olnodeRelGesture({ type: 'connect', source: st.source, target: { nodeId: row.id, side: toSide } })
  if (!result.ok) window.$msg?.warning(result.error)
  else {
    selectedJunctionKey.value = null
    selectedEdgeKey.value = null
  }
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
    routeDraft.value={key:edge.key,routing:{version:1,waypoints}}
  },(ev,moved)=>{
    if(moved&&routeDraft.value) work.olnodeRelGesture({type:'patch',ownerId:edge.ownerId,relId:edge.rel.id,patch:{routing:routeDraft.value.routing,custom:null}})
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
    if (edge.projected) { groupDetailsOpen.value = true; return }
    if (!window.confirm('删除这组 ' + edge.relations.length + ' 条连线？')) return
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
  if(!st) return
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
  if (arrangeId.value) return
  if (!e.target.closest?.('.oc-node,.oc-selection-tools')) linkStart.value = null
  if (e.target.closest?.('.oc-selection-tools')) return
  if (editText.value && !e.target.closest?.(`[data-node-id="${editText.value.id}"]`)) commitInline()
  if (settingsOpen.value && !e.target.closest?.('.latent-canvas-settings,.draft-settings-toggle')) updateSettings(false)
  if (scopeMenuOpen.value && !e.target.closest?.('.draft-scope-menu,.draft-scope-switch-btn')) scopeMenuOpen.value = false
  if (searchOpen.value && !e.target.closest?.('.oc-search-wrap')) searchOpen.value = false
  if (tagPop.value && !e.target.closest?.('.oc-tag-pop,.oc-card-tags,.oc-card-tag-add,.draft-card-tags')) tagPop.value = null
  if (selectedObject.value && e.target.closest?.('.oc-canvas') && !e.target.closest?.('.oc-node, .oc-ctx, .oc-edge-hit, .oc-elabel, .oc-junc-hit, .oc-junc-label')) {
    work.selOlnodeId = null
  }
  if (branchDropMenu.value && !e.target.closest?.('.oc-branch-drop')) branchDropMenu.value = null
  if (e.target.closest?.('.ow-resizer,.ow-rail,.ow-mobile-controls,.map-top,.map-create,.map-zoom,.latent-canvas-settings,.oc-tag-pop,.oc-junc-tools,.oc-branch-drop,.oc-lane-toolbar')) return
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
  if (drawerId.value && !e.target.closest?.('.oc-drawer, .oc-node, .oc-ctx')) drawerId.value = null
  if (ctxMenu.value && !e.target.closest?.('.oc-ctx')) ctxMenu.value = null
  if (blankCtx.value && !e.target.closest?.('.oc-ctx')) blankCtx.value = null
  if (juncCtx.value && !e.target.closest?.('.oc-ctx, .oc-junc-hit, .oc-junc-label')) juncCtx.value = null
}

/* ---------- 节点操作 ---------- */
function dissolveContainer(n) {
  if (!n || n.kind !== 'container' || work.aiApplying) return
  const plan = work.olnodeDissolvePlan(n.id)
  if (!plan) return
  const note = plan.keepNote ? '摘要或容器自身的连线会保留在同名便签中。' : ''
  if (!window.confirm('解散「' + (n.title || '容器') + '」？内部 ' + plan.count + ' 个模块将移到上一层，保留原有连线。' + note)) return
  if (!work.olnodeDissolve(n.id)) return
  drawerId.value = null
  ctxMenu.value = null
  work.selOlnodeId = null
  window.$msg?.success('已解散，可撤销')
}

function onRemove(n) {
  const descendants = work.olnodeDescendants(n.id)
  const label = n.title || KIND_META[n.kind]?.label || '模块'
  if (descendants.length && !window.confirm(containerRemovalText(label, descendants.length))) return
  const contains = id => id === n.id || descendants.some(d => d.id === id)
  const removedScope = scopeId.value && contains(scopeId.value)
  if (contains(work.selOlnodeId)) work.selOlnodeId = null
  drawerId.value = null
  work.olnodeRemove(n.id)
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
  if (n.kind === 'container') {
    if (isFreeContainer(n) && isExpanded(n.id) && event?.target?.closest?.('.oc-cbody')) {
      if (event) {
        const row = addNodeAt('event', canvasPt(event))
        if (row?.parentId === n.id) {
          ensureLaneFitsChild(n.id, row.id)
          beginNewEvent(row)
        }
      }
      return
    }
    const hitBody = Boolean(event?.target?.closest?.('.oc-csummary, p'))
    startInlineEdit(n, { focus: hitBody ? 'body' : 'title' })
    return
  }
  const hitTitle = Boolean(event?.target?.closest?.('.oc-fit-title, .oc-event-title, .oc-ctitle, .oc-lane-title, .oc-chead, .oc-lane-head, h3'))
  const hitBody = Boolean(event?.target?.closest?.('.oc-fit-summary, .oc-event-summary, .oc-csummary, p'))
  const focus = n.kind === 'container' ? (hitBody ? 'body' : 'title') : (hitTitle ? 'title' : 'body')
  startInlineEdit(n, { focus })
}
const chapterOf = (n) => (n.kind === 'anchor' ? work.chapters.find((c) => c.id === n.refId && !c.deletedAt) : null)
function labelOf(n) {
  if (n.kind === 'anchor') return chapterOf(n)?.title || n.title || (n.refId ? '（已删章节）' : '未关联章节')
  if (n.kind === 'volume') return work.volumes.find((v) => v.id === n.refId && !v.deletedAt)?.title || n.title || (n.refId ? '（已删卷）' : '未关联卷')
  if (n.kind === 'cite') {
    const parsed = parseTarget(n.refId)
    const t = parsed ? targetById(parsed.kind, parsed.id) : null
    return n.title || t?.title || '引用卡'
  }
  const first = (n.text || '').split('\n').find((x) => x.trim())
  return n.title || (first || '').trim().slice(0, 40) || '（空模块）'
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
function cardSummary(n) {
  if (n.kind === 'cite' && n.refId) {
    const ref = parseTarget(n.refId)
    const item = ref && targetById(ref.kind, ref.id)
    return plainText(n) || String(item?.summary || item?.intro || item?.desc || item?.text || '').slice(0,220)
  }
  if (n.kind === 'volume') return plainText(n) || subOf(n)
  return plainText(n)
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
    height: r.h + 'px',
    zIndex: editing ? 9 : draggingId.value === n.id ? 8 :
      isFreeContainer(n) && isExpanded(n.id) ? (n.parentId ? 1 : 0) : work.selOlnodeId === n.id ? 6 : 3,
    '--card-lines': Math.max(1, Math.floor((r.h - 64) / 17)),
    ...(n.kind === 'container' ? { '--bc': branchColor(n) } : {}),
    ...(n.kind === 'event' ? {
      '--role-dark': EVENT_ROLES[n.shape]?.dark || EVENT_ROLES.process.dark,
      '--role-light': EVENT_ROLES[n.shape]?.light || EVENT_ROLES.process.light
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

/* ---------- 新建与骨架模板 ---------- */
function newNodeSize(node) {
  if (node.kind === 'container') {
    const exp = freeExpandedSize(node)
    return { w: exp.w, h: exp.h }
  }
  const size = effSize(node, cardDensity)
  return { w: size.w, h: Math.max(36, size.h) }
}
function newNodeFields(kind) {
  return { kind, title: ({ event: '新事件', note: '新便签', container: '新容器' })[kind] || '' }
}
function createPlacedNode(node, rect) {
  const entries = node.kind === 'anchor' ? work.liveChapters : work.liveVolumes
  if (node.refId && !entries.some(row => row.id === node.refId)) {
    window.$msg?.warning('关联的章节或卷已不存在，请重新选择')
    return
  }
  const lane = node.kind !== 'container' ? findFreeContainerAt({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }) : null
  const row = work.olnodeAdd(lane ? lane.id : scopeId.value, { ...node, canvasX: rect.x, canvasY: rect.y })
  if (row?.kind === 'container') {
    setExpanded(row.id, true)
  } else if (row && lane) {
    ensureLaneFitsChild(lane.id, row.id)
  }
  work.selOlnodeId = row.id
  if (row.kind === 'cite') chooseCitation(row)
  if (row.kind === 'event') beginNewEvent(row)
}
const placement = useOutlinePlacement({ canvasPoint: canvasPt, nodeSize: newNodeSize, snap, create: createPlacedNode })
const { draft: placementDraft, ghost: placementGhost } = placement
const placementTool = computed(() => ADD_TOOLS.find(tool => tool.kind === placementDraft.value?.kind))
function startPlacement(kind, fields = {}) {
  if (!work.work || !canvasEl.value) return
  if (viewMulti.value) toggleMulti()
  cancelGesture?.()
  closeFloaters()
  drawerId.value = null
  ctxMenu.value = null
  blankCtx.value = null
  juncCtx.value = null
  selectedEdgeKey.value = null
  flowMode.value = 'idle'
  placement.start({ ...newNodeFields(kind), ...fields })
}
watch([scopeId, () => work.work?.id], placement.cancel, { flush: 'sync' })
function onCanvasDoubleClick(event) {
  if (!placementDraft.value && !placement.consumePlacementDoubleClick()) beginNewEvent(addNodeAt('event', canvasPt(event)))
}
function addNodeAt(kind, pt, fields = {}) {
  const s = newNodeSize({ kind, ...fields })
  const lane = kind !== 'container' ? findFreeContainerAt(pt) : null
  const occupied = [
    ...renderNodes.value.filter((n) => kind === 'container' || !(isFreeContainer(n) && isExpanded(n.id))).map((n) => rectOf(n)).filter(Boolean),
  ]
  const spot = freeSpotFor(occupied, s, pt.x - s.w / 2, pt.y - s.h / 2)
  const row = work.olnodeAdd(lane ? lane.id : scopeId.value, {
    kind,
    title: kind === 'event' ? '新事件' : kind === 'container' ? '新容器' : '',
    canvasX: Math.round(spot.x),
    canvasY: Math.round(spot.y),
    ...fields
  })
  work.selOlnodeId = row.id
  return row
}
function onCitePick(t) {
  const st = citePick.value
  citePick.value = null
  if (st) work.olnodeSetCite(st.nodeId, t)
}
function applyTemplate(t) {
  work.olnodePushUndo(true)
  const created = work.olnodeBulkAdd(t.rows)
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

const exportMenuOptions = [
  { label: '导出 PNG 图片（2×）', key: 'png' },
  { label: '导出矢量 SVG', key: 'svg' },
  { label: '导出 PDF 文档', key: 'pdf' }
]
function isDarkCanvasTheme() {
  return document.body.dataset.nsPanelTheme !== 'light'
}
async function onExportSelect(format) {
  if (!renderNodes.value.length) {
    window.$msg?.warning('当前画布暂无可导出的内容')
    return
  }
  try {
    const mapExportNode = (n, rect) => ({
      id: n.id,
      kind: n.kind,
      shape: n.shape || 'process',
      title: n.kind === 'container' ? (n.title || '容器') : cardTitleOf(n),
      summary: n.kind === 'container'
        ? containerSummary(n)
        : cardSummary(n).trim(),
      chapter: n.chapter || '',
      status: n.kind === 'anchor' ? chapterOf(n)?.status : n.status || '',
      mtype: n.mtype || '',
      association: n.kind === 'event' ? chapterLabel(n) : '',
      tags: n.tags?.slice(0, 2) || [],
      color: n.kind === 'container' ? branchColor(n) : '',
      expanded: n.kind === 'container' ? isExpanded(n.id) : false,
      progress: n.kind === 'container' ? containerProgress(n) : null,
      rect
    })
    const exportNodes = renderNodes.value.map(n => mapExportNode(n, rectOf(n))).filter(x => x.rect)
    const exportEdges = edges.value.map((e) => ({
      d: e.d,
      dTrim: e.dTrim,
      color: e.color,
      dashed: e.dashed,
      width: relEdgeWidth(e.rel),
      arrow: e.arrow,
      a: e.a,
      b: e.b,
      pts: e.pts,
      samples: e.samples,
      c1: e.c1,
      c2: e.c2,
      mid: e.mid,
      label: e.label,
      labelBg: e.labelBg,
      labelLight: e.labelLight,
      status: e.status
    }))
    const workTitle = work.work?.title || '大纲'
    const layerName = scopeId.value ? (nodeById(scopeId.value)?.title || '容器') : '全书大纲'
    const res = await exportOutlineCanvas({
      format,
      fileName: `${workTitle}-${layerName}`,
      title: `${workTitle} · ${layerName}`,
      nodes: exportNodes,
      edges: exportEdges,
      decor: edgeDecor.value,
      junctions: junctionItems.value,
      theme: { dark: isDarkCanvasTheme(), skin: 'latent', showDots: dotsVisible.value }
    })
    if (!res?.canceled) {
      window.$msg?.success(`已导出 ${format.toUpperCase()} 文件`)
    }
  } catch (err) {
    console.error('[outline-export]', err)
    window.$msg?.error(`导出失败：${err?.message || err}`)
  }
}
const arrowsGlyph = (a) => ({ '->': '→', '<->': '↔', '--': '—' }[a] || '→')
/* 自定义模块类型（8.8.2-G2）：mtype 循环赋值（无 → 类型1 → … → 无） */
function cycleMtype(n) {
  const names = work.olTypes.map((t) => t.name)
  const i = names.indexOf(n.mtype || '')
  work.olnodeSetMtype(n.id, names[(i + 1) % (names.length + 1)] || '')
}
watch(
  () => work.canvasFocusTick,
  () => {
    if (work.selOlnodeId) revealNode(work.selOlnodeId)
    else focusScope(null)
  }
)
/* 撤销/删除导致当前层容器失效时，回到根层，避免停在一个不存在的画布。 */
watch(scopeId, (id) => {
  stopContainerMotion()
  arrangeId.value = null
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
  window.addEventListener('mousedown', onWinDown, true)
  window.addEventListener('resize', positionSettings)
  if (!juncFlashTimer) juncFlashTimer = setInterval(() => juncFlashTick.value++, 400)
}
function unbindCanvasActive() {
  if (!canvasActiveBound) return
  canvasActiveBound = false
  window.removeEventListener('outline-command', outlineCommand)
  if (outlineWorkspace) outlineWorkspace.actions.value = null
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('mousedown', onWinDown, true)
  window.removeEventListener('resize', positionSettings)
  clearInterval(juncFlashTimer)
  juncFlashTimer = 0
}
onMounted(() => {
  bindCanvasActive()
  if (!ai.loaded) ai.loadSettings() // 保障入口置灰判定基于已装载的配置（幂等）
  // v0.4.2：容器内嵌 textboxes（上一实现）迁移为独立文本框子节点（可拖拽/连线/缩放）
  const legacy = live.value.filter((x) => x.kind === 'container' && (Array.isArray(x.textboxes) && x.textboxes.length))
  if (legacy.length) {
    work.olnodePushUndo(true)
    for (const c of legacy) {
      const box = rectOf(c) || { x: c.canvasX ?? 0, y: c.canvasY ?? 0, w: 280 }
      const rows = (c.textboxes || []).map((t, i) => ({
        kind: 'textbox',
        parentId: c.id,
        title: '',
        text: t.text || '',
        opacity: t.opacity != null ? t.opacity : 1,
        w: t.w || 180,
        h: t.h || 64,
        canvasX: (box.x ?? 0) + 10 + (i % 2) * (t.w || 180),
        canvasY: (box.y ?? 0) + 44 + Math.floor(i / 2) * (t.h || 64) + i * 8
      }))
      for (const r of rows) work.olnodeAdd(null, r)
      work.olnodeTextboxesSet(c.id, [])
    }
  }
  if (live.value.length) nextTick(() => { if (!restoreCamera(scopeId.value)) fitLayer(true) })
})
onActivated(() => {
  bindCanvasActive()
})
onDeactivated(() => {
  stopContainerMotion()
  arrangeId.value = null
  saveCamera()
  cancelGesture?.()
  unbindCanvasActive()
})
watch(() => work.work?.id, () => {
  stopContainerMotion()
  arrangeId.value = null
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
  nextTick(() => {
    if (!restoreCamera(scopeId.value)) fitLayer(true)
  })
})
onBeforeUnmount(() => {
  stopContainerMotion()
  unbindCanvasActive()
  saveCamera()
  cancelGesture?.()
  routeCache.clear()
})
</script>

<template>
  <div class="om-wrap story-map" :data-linking="!!linkStart" :class="{ 'oc-root-scope': !scopeId, 'oc-empty-scope': scopeEmpty }">
    <div v-if="outlineWorkspace" class="map-top">
      <div class="map-island map-path">
        <button type="button" title="故事目录" :aria-expanded="outlineWorkspace.leftVisible.value" @click="outlineWorkspace.toggle('left')">
          <Glyph name="tree" :size="15"/><span>目录</span><small>{{ live.length }}</small>
        </button>
        <i class="map-rule" />
        <button v-if="scopeId" type="button" class="map-back" title="返回上一层" aria-label="返回上一层" @click="goBack"><OIcon name="back" :size="15"/></button>
        <button type="button" class="map-root" :class="{ current: !scopeId }" @click="focusScope(null)">全书情节</button>
        <template v-for="c in scopeCrumbsList.filter(x=>x.id).slice(-2)" :key="c.id">
          <Glyph name="chevron" :size="10"/>
          <button class="map-crumb" type="button" :title="c.title" :class="{ current: c.id === scopeId }" @click="focusScope(c.id)">{{ c.title }}</button>
        </template>
        <button v-if="scopeMenuItems.length" ref="scopeSwitchBtn" type="button" class="draft-scope-switch-btn"
          title="切换层级" aria-label="切换层级" aria-haspopup="menu" :aria-expanded="scopeMenuOpen" @click.stop="updateScopeMenu(!scopeMenuOpen)">
          <Glyph name="chevron" :size="12"/>
        </button>
        <span v-if="!scopeId && !bookEmpty" class="map-count">{{ draftTotals.total }} 事件 · {{ draftTotals.blocks }} 容器</span>
      </div>
     <Teleport to=".app-root">
       <div v-if="scopeMenuOpen" ref="scopeMenuEl" class="draft-scope-menu" :style="scopeMenuPosition" role="menu" aria-label="大纲层级切换" @mousedown.stop>
         <button type="button" role="menuitem" class="draft-scope-item" :class="{ active: !scopeId }" @click="pickScopeFromMenu(null)"><span>全书情节</span><small>{{ rootLayerCount }} 项</small></button>
         <button v-for="item in scopeMenuItems" :key="item.id" type="button" role="menuitem" class="draft-scope-item" :class="{ active: item.id === scopeId }" :style="{ '--depth': item.depth }" @click="pickScopeFromMenu(item.id)"><span>{{ item.title }}</span><small>{{ item.count }} 项</small></button>
       </div>
     </Teleport>
      <div class="map-island map-commands">
        <button type="button" aria-label="撤销" title="撤销 (Ctrl+Z)" :disabled="work.aiApplying || !work.olUndo.length" @click="applyCanvasHistory('undo')"><Glyph name="undo" :size="15"/></button>
        <button type="button" aria-label="重做" title="重做 (Ctrl+Y)" :disabled="work.aiApplying || !work.olRedo.length" @click="applyCanvasHistory('redo')"><Glyph name="undo" :size="15" style="transform:scaleX(-1)"/></button>
        <i class="map-rule"/>
        <button v-if="!scopeEmpty" type="button" title="多选与框选" :aria-pressed="viewMulti" @click="toggleMulti"><Glyph name="container" :size="15"/><span>{{ viewMulti ? '退出多选' : '多选' }}</span></button>
        <button v-if="!scopeEmpty" type="button" title="整理当前层" @click="tidyAll"><Glyph name="tidy" :size="15"/><span>整理</span></button>
        <NDropdown v-if="!scopeEmpty" trigger="click" :options="exportMenuOptions" placement="bottom-end" @select="onExportSelect">
          <button type="button" class="draft-export-toggle" title="导出画布为 PNG / SVG / PDF"><Glyph name="download" :size="15"/><span>导出</span><Glyph name="chevron" :size="10" style="transform:rotate(90deg)"/></button>
        </NDropdown>
        <button ref="settingsTrigger" type="button" class="draft-settings-toggle" title="画布设置" aria-label="画布设置" aria-haspopup="dialog" :aria-expanded="settingsOpen" @click="updateSettings(!settingsOpen)"><Glyph name="gear" :size="16"/></button>
        <button v-if="!bookEmpty" type="button" title="节点详情" :aria-expanded="outlineWorkspace.rightVisible.value" @click="outlineWorkspace.toggle('right')"><OIcon name="edit" :size="15"/><span>详情</span></button>
        <button v-if="ui.experimentalAiEnabled" type="button" title="大纲协同" @click="launchRoute()"><OIcon name="star" :size="14"/><span>大纲协同</span></button>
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
             <span>显示点阵</span>
             <button type="button" class="latent-canvas-settings-switch" role="switch" aria-label="显示点阵" :aria-checked="dotsVisible" @click="setPref('showDots', !dotsVisible)"></button>
           </div>
          <div class="latent-canvas-settings-row">
            <span>显示图例</span>
            <button type="button" class="latent-canvas-settings-switch" role="switch" aria-label="显示图例" :aria-checked="legendVisible" @click="setPref('showLegend', !legendVisible)"></button>
          </div>
          <div v-if="draftTotals.blocks" class="map-bulk-fold">
            <button type="button" @click="expandAllDeep();updateSettings(false)">展开全部</button>
            <button type="button" @click="collapseAllDeep();updateSettings(false)">收起全部</button>
          </div>
          <button v-if="canCollapseLayer" class="map-collapse" type="button" @click="collapseLayer();updateSettings(false)">收起当前层容器并适应画布</button>
        </section>
       </Teleport>
        <div class="map-switch"><button type="button" class="on" aria-pressed="true">画布</button><button type="button" @click="work.outlineView='text'">文本</button></div>
      </div>
    </div>
    <div class="map-island map-create">
      <button type="button" :aria-pressed="!viewMulti && !placementDraft" aria-label="选择" title="选择" @click="placement.cancel(); viewMulti && toggleMulti()">
        <Glyph name="pointer" :size="15"/><span>选择</span>
      </button>
      <i class="map-rule"/>
      <template v-for="tool in ADD_TOOLS" :key="tool.kind">
        <NDropdown v-if="tool.kind==='anchor'||tool.kind==='volume'" trigger="click" placement="top"
          :options="tool.kind==='anchor'?anchorMenuOptions:volumeMenuOptions" @select="onModuleSelect(tool.kind,$event)">
          <button type="button" :title="'添加'+(tool.kind==='anchor'?'章节':tool.label)" :aria-pressed="placementDraft?.kind === tool.kind">
            <Glyph :name="tool.kind" :size="15"/><span>{{tool.kind==='anchor'?'章节':tool.label}}</span>
          </button>
        </NDropdown>
        <button v-else type="button" :title="'添加'+tool.label" :aria-pressed="placementDraft?.kind === tool.kind"
          @click="tool.kind==='container'?startContainerPlacement():startPlacement(tool.kind)">
          <Glyph :name="tool.kind==='cite'?'link':tool.kind==='textbox'?'text':tool.kind" :size="15"/><span>{{tool.label}}</span>
        </button>
      </template>
    </div>
    <div class="map-island map-zoom">
      <button type="button" aria-label="缩小" @click="changeZoom(zoom-.1)">−</button>
      <button type="button" class="map-percent" title="恢复 100%" @click="changeZoom(1)">{{ Math.round(zoom*100) }}%</button>
      <button type="button" aria-label="放大" @click="changeZoom(zoom+.1)">+</button>
      <i class="map-rule"/>
      <button type="button" title="适应画布" aria-label="适应画布" @click="fitView"><Glyph name="expand" :size="15"/></button>
    </div>
    <div v-if="legendVisible && !scopeEmpty" class="map-legend"><i/>情节推进<i class="dashed"/>关联与伏笔</div>
    <div v-if="searchOpen" class="draft-canvas-search">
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
    <div v-if="outlineWorkspace&&(scopedRelations.external.in.size||scopedRelations.external.out.size)" class="draft-cross-lanes" aria-label="跨层故事关系">
      <template v-for="[direction,label] in [['in','前接'],['out','后续']]" :key="direction"><button v-for="id in [...scopedRelations.external[direction]]" :key="direction+id" type="button" @click="revealNode(id)"><small>{{label}}</small><span>{{nodeById(id)?labelOf(nodeById(id)):'外部情节'}}</span><Glyph name="chevron" :size="11"/></button></template>
    </div>
    <div ref="canvasEl" class="om-canvas oc-canvas" :data-flow-state="flowMode" @mousedown.capture="stopContainerMotion(); placement.onCanvasMouseDown($event)" @mousedown="beginPanOrSelect" @wheel.prevent="onWheelC" @dblclick.self="onCanvasDoubleClick" @contextmenu.prevent="onCanvasCtx">
      <div v-if="dropMessage" class="oc-drop-message" role="status">{{ dropMessage }}</div>
      <div
        v-if="placementDraft"
        class="oc-placement-surface"
        @pointerenter="placement.move"
        @pointermove="placement.move"
        @pointerleave="placement.leave"
        @mousedown.stop.prevent
        @click.stop="placement.confirm"
        @contextmenu.stop.prevent="placement.cancel"
      >
        <span class="oc-placement-hint" role="status">点击画布放置 · Esc 取消</span>
      </div>
      <div v-if="!outlineWorkspace" class="oc-canvas-surface" :style="{ opacity: canvasOpacity / 100 }" aria-hidden="true"></div>
      <div v-else-if="dotsVisible" class="draft-canvas-dots" :style="dotGridStyle" aria-hidden="true"></div>
      <div class="om-inner" :data-level="zoomDetail.level" :class="{ 'oc-condensed': zoomDetail.condensed, 'oc-zoomed-out': zoom < .55 }"
           :style="[innerStyle, { '--oc-digest-title': zoomDetail.titleSize + 'px', '--oc-digest-meta': zoomDetail.metaSize + 'px', '--oc-hit': 24 / zoom + 'px' }]">
        <div v-if="marquee" class="oc-marquee" aria-hidden="true" :style="{ left: marquee.x+'px', top: marquee.y+'px', width: marquee.w+'px', height: marquee.h+'px' }"></div>
        <OutlinePlacementGhost
          v-if="placementGhost"
          :kind="placementGhost.node.kind"
          :label="placementTool?.label"
          :icon="placementTool?.icon"
          :title="placementGhost.node.title"
          :rect="placementGhost.rect"
        />
        <svg
          class="om-edges oc-edges"
          :style="{ left: svgBox.x + 'px', top: svgBox.y + 'px' }"
          :width="svgBox.w"
          :height="svgBox.h"
          :viewBox="svgBox.x + ' ' + svgBox.y + ' ' + svgBox.w + ' ' + svgBox.h"
        >
          <g v-for="e in edges" :key="e.key" class="oc-edge" :class="{ selected: selectedEdgeKey === e.key, hovered: hoveredEdgeKey === e.key, blocked: e.status === 'blocked', projected: e.projected, grouped: e.group }" :data-rel="e.rel?.id || e.key" :data-edge-key="e.key" :data-status="e.status">
            <path class="oc-edge-highlight" :d="e.d" fill="none" stroke="var(--accent)" :stroke-width="relEdgeWidth(e.rel) + 3 / zoom" />
            <path class="oc-edge-visible" :d="e.dTrim || e.d" fill="none" :stroke="e.color" :stroke-width="relEdgeWidth(e.rel)" :stroke-dasharray="e.status === 'blocked' ? '4 6' : e.dashed" />
            <circle v-if="e.projectedTo" :cx="e.b.x" :cy="e.b.y" r="2.8" fill="var(--bg-panel, #fffef9)" :stroke="e.color" stroke-width="1.2" />
            <circle v-if="e.projectedFrom" :cx="e.a.x" :cy="e.a.y" r="2.4" fill="var(--bg-panel, #fffef9)" :stroke="e.color" stroke-width="1.1" />
            <path class="oc-edge-hit" :d="e.d" vector-effect="non-scaling-stroke" :data-edge-key="e.key" :data-owner="e.ownerId || ''" :data-rel="e.rel?.id || ''" @mouseenter="hoveredEdgeKey = e.key" @mousemove="onEdgeHoverMove($event, e)" @mouseleave="onEdgeHoverLeave($event, e)" @mousedown.stop="startEdgeShape($event, e)" @dblclick.stop="onEdgeDbl(e)" @contextmenu.prevent.stop="openEdgeCtxFromEvent($event, e)">
              <title>{{ e.group ? e.summary : e.status === 'blocked' ? '路径受阻 · 请移动模块或调整路径' : '单击选中 · 悬停「＋」拖出分支 · 双击编辑' }}</title>
            </path>
          </g>
          <polygon v-for="(h, i) in edgeDecor.heads" :key="'a' + i" :points="h" :fill="edgeDecor.fills[i]" />
          <!-- 连接点：直接锚定在宿主渲染路径上；有分支实心外环 / 空点半透明环；
               直接按住外拖 = 引出分支，Alt+拖动 = 沿线调位，单击选中，双击编辑抉择标签，右键菜单 -->
          <g v-for="j in junctionItems" :key="'j' + j.key" class="oc-junc" :class="{ flash: j.flash, selected: j.selected, 'has-branch': j.branchCount > 0 }" :style="{ '--junc-color': j.color }" :data-junc-id="j.junctionId" :data-rel-id="j.relId">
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
          <g v-if="selectedEdge && !connecting && !selectedEdge.group && !selectedEdge.projected" class="oc-selection-handles">
            <circle v-for="end in ['source', 'target']" :key="end" class="oc-endpoint" :data-end="end" :cx="end === 'source' ? selectedEdge.a.x : selectedEdge.b.x" :cy="end === 'source' ? selectedEdge.a.y : selectedEdge.b.y" :r="5 / zoom" vector-effect="non-scaling-stroke" @mousedown.stop="startReconnect($event, selectedEdge, end)"><title>拖动以重连{{ end === 'source' ? '起点' : '终点' }}</title></circle>
            <circle v-for="h in routeHandles" :key="h.key" class="oc-route-handle" :class="{ horizontal: h.horizontal, curve: h.curve }" :cx="h.point.x" :cy="h.point.y" :r="4 / zoom" vector-effect="non-scaling-stroke" @mousedown.stop="startRouteAdjust($event, h)"><title>{{ h.curve ? '拖动调整曲线路径' : '沿垂直方向拖动线段' }}</title></circle>
          </g>
          <line
            v-for="(g, i) in laneSnapGuides"
            :key="'sg-' + i"
            class="oc-lane-snap-guide"
            :x1="g.orientation === 'v' ? g.pos : g.from"
            :y1="g.orientation === 'v' ? g.from : g.pos"
            :x2="g.orientation === 'v' ? g.pos : g.to"
            :y2="g.orientation === 'v' ? g.to : g.pos"
            vector-effect="non-scaling-stroke"
          />
        </svg>

        <!-- 容器 / 节点层（含自由泳道容器及其内部完整子节点） -->
        <div
          v-for="n in renderNodes"
          :key="n.id"
          class="oc-node"
          :data-node-id="n.id"
          :class="['oc-' + n.kind, {
            'oc-container-open': isFreeContainer(n) && isExpanded(n.id),
            'oc-lane-drop-in': nodeDrag?.targetLaneId === n.id,
            'oc-lane-drop-out': nodeDrag?.detachingLaneId === n.id,
            'map-moving': dragPos.has(n.id), 'map-small': rectOf(n)?.h < 70,
            sel: work.selOlnodeId === n.id, flash: flashIds.has(n.id),
            pinned: n.pin, resizing: resizing === n.id, editing: editText?.id === n.id
          }]"
          :style="nodeStyle(n)"
          :data-outline-citation="n.kind === 'cite' && n.refId ? '' : null"
          :data-dl-target="n.kind === 'cite' && n.refId ? n.refId : null"
          :data-dl-title="n.kind === 'cite' ? labelOf(n) : null"
          @mousedown="onNodeDown($event, n)"
          @dblclick.stop="onDblNode(n, $event)"
          @click.stop
          @contextmenu.prevent="onNodeCtx($event, n)"
        >
          <template v-if="n.kind === 'container'">
            <div class="section-head">
              <i class="section-dot" />
              <input v-if="editText?.id===n.id && isExpanded(n.id)" v-model="editText.title" class="oc-inplace-ctitle"
                placeholder="容器名称" maxlength="60" @mousedown.stop @dblclick.stop
                @keydown.enter.prevent="!$event.isComposing && commitInline()" @keydown.esc.stop.prevent="cancelInline" @blur="commitInline"/>
              <strong v-else-if="isExpanded(n.id)" class="section-name" :title="n.title">{{ n.title || '容器' }}</strong>
              <Glyph v-else name="container" :size="14"/>
              <small class="section-count">{{containerProgress(n).done}}/{{containerProgress(n).total}}</small>
              <span v-if="nodeDrag?.targetLaneId===n.id" class="section-drop">松手加入容器</span>
              <span v-else-if="nodeDrag?.detachingLaneId===n.id" class="section-drop">移出容器</span>
              <div v-else class="section-actions" @mousedown.stop @dblclick.stop>
                <button type="button" :title="isExpanded(n.id)?'收起容器':'展开容器'" :aria-expanded="isExpanded(n.id)" @click.stop="toggleInline(n.id)"><Glyph name="chevron" :size="14"/></button>
                <button v-if="isExpanded(n.id)" type="button" title="贴合内容" @click.stop="fitContainerToChildren(n.id)"><Glyph name="expand" :size="13"/></button>
                <button type="button" title="进入子画布" @click.stop="focusScope(n.id)"><Glyph name="arrow" :size="15" style="transform:rotate(-45deg)"/></button>
                <button v-if="isExpanded(n.id)" type="button" title="更多" @click.stop="onNodeCtx($event,n)">⋯</button>
              </div>
            </div>
            <div v-if="isExpanded(n.id)" class="oc-cbody" @contextmenu.prevent.stop="onLaneBodyCtx($event,n)">
              <span v-if="!kidsOf(n).length">拖入卡片，或双击此处新建事件</span>
            </div>
            <div v-else-if="editText?.id!==n.id" class="section-digest">
              <strong>{{ n.title || '容器' }}</strong>
              <p class="oc-csummary">{{ containerSummary(n) }}</p>
              <div><i :style="{width:containerProgress(n).pct+'%'}"/></div>
            </div>
          </template>
          <template v-else-if="editText?.id!==n.id">
            <div class="map-card-content" :title="labelOf(n)">
              <div v-if="n.kind!=='textbox'" class="map-meta">
                <span v-if="n.kind==='event'" class="role-name">{{ SHAPE_LABEL[n.shape] || '普通' }}</span>
                <template v-else>
                  <Glyph :name="n.kind==='cite'?'link':n.kind" :size="13"/>
                  <span>{{ n.kind === 'cite' && n.refId ? subOf(n) : KIND_META[n.kind]?.label }}</span>
                </template>
                <i v-if="n.kind==='event' || n.kind==='anchor'" class="map-status"
                  :title="n.kind==='anchor'?subOf(n):statusLabel(n)" :style="{background:statusColor(n.kind==='anchor'?chapterOf(n):n)}"/>
                <small v-if="n.kind==='event'">{{ chapterLabel(n) || n.mtype || (n.outlineNature==='written'?'已写':'') }}</small>
                <small v-else-if="n.kind==='anchor'">{{ STATUS_LABEL[chapterOf(n)?.status] }}</small>
                <OIcon v-if="n.pin" name="pin" :size="11"/>
              </div>
              <button v-if="n.kind==='cite' && !n.refId" type="button" class="map-cite" @click.stop="chooseCitation(n)">选择引用目标</button>
              <template v-else-if="n.kind!=='textbox'">
                <strong v-if="cardTitleOf(n) || zoomDetail.level==='overview'" class="map-title oc-fit-title">{{ digestTitle(n) }}</strong>
                <p v-if="n.kind!=='anchor' && cardSummary(n)" class="map-summary oc-fit-summary">{{ cardSummary(n) }}</p>
              </template>
              <p v-else class="map-annotation">{{ plainText(n) || n.title || '双击输入文字' }}</p>
              <div v-if="n.kind==='event' && (n.tags?.length || relationCounts.get(n.id))" class="map-card-foot">
                <span v-for="tag in nodeTagBadges(n).slice(0,2)" :key="tag.name" :style="{'--tag-color':tag.color}">{{ tag.name }}</span>
                <small v-if="relationCounts.get(n.id)"><Glyph name="link" :size="11"/>{{relationCounts.get(n.id)}}</small>
              </div>
            </div>
          </template>
          <div v-if="editText?.id===n.id && !(isFreeContainer(n) && isExpanded(n.id))" class="map-edit"
              @focusout="onEditFocusOut($event,n.id)" @mousedown.stop @dblclick.stop @wheel.stop
              @keydown.ctrl.enter.prevent="!$event.isComposing && commitInline()" @keydown.meta.enter.prevent="commitInline" @keydown.esc.stop.prevent="cancelInline">
            <input v-if="n.kind!=='textbox'" class="oc-inplace-title" v-model="editText.title" placeholder="标题"
              @keydown.enter.exact.prevent="!$event.isComposing && focusInlineField(n.id, 'body')"/>
            <textarea class="oc-inplace-body" v-model="editText.text" :placeholder="n.kind==='textbox'?'输入文字':'一句话摘要'"></textarea>
          </div>
          <button v-if="viewMulti && n.parentId === scopeId" class="oc-pick-toggle" :class="{ on: picked.has(n.id) }" type="button" title="选择此模块" @mousedown.stop @click.stop="togglePick(n.id)">{{ picked.has(n.id) ? '✓' : '+' }}</button>

          <template v-if="!(isFreeContainer(n) && isExpanded(n.id))">
            <span v-for="sd in ['top', 'right', 'bottom', 'left']" :key="sd" class="oc-apt" :class="{ 'snap-target': connecting?.candidate?.nodeId === n.id && connecting?.candidate?.side === sd }" :data-side="sd" :title="'拖到目标模块或连接点建立连线'" @mousedown="startConnect($event, n)" />
          </template>
          <template v-if="!isFreeContainer(n) || isExpanded(n.id)">
            <span v-for="dir in ['e','w','s','n','se','sw','ne','nw']" :key="dir" class="oc-rs" :class="{'oc-rs-corner':dir.length===2}"
              :data-dir="dir" title="拖拽调整大小" @mousedown="startResize($event,n,dir)"/>
          </template>
        </div>

        <template v-if="selectedEdge && !connecting && !selectedEdge.group && !selectedEdge.projected">
          <button v-for="end in ['source','target']" :key="'endpoint-'+end" class="oc-endpoint-control" :data-end="end" :aria-label="end === 'source' ? '重连起点' : '重连终点'" :style="{left:(end === 'source' ? selectedEdge.a.x : selectedEdge.b.x)+'px',top:(end === 'source' ? selectedEdge.a.y : selectedEdge.b.y)+'px',width:14/zoom+'px',height:14/zoom+'px'}" @mousedown.stop="startReconnect($event,selectedEdge,end)" />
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

        <!-- 连线标签（纯展示 + 双击拉直；左键编辑入口已随塑形改版取消） -->
        <div
          v-for="e in edges.filter((x) => x.label || x.status === 'blocked')"
          :key="'l' + e.key"
          class="oc-elabel" :class="{ selected: selectedEdgeKey === e.key, hovered: hoveredEdgeKey === e.key, 'light-bg': e.labelLight, blocked: e.status === 'blocked', projected: e.projected, grouped: e.group }"
          :title="e.summary || undefined"
          @mouseenter="hoveredEdgeKey = e.key"
          @mouseleave="hoveredEdgeKey === e.key && (hoveredEdgeKey = null)"
          @mousedown.stop="startEdgeShape($event, e)"
          :style="edgeLabelStyle(e)"
          @dblclick.stop="onEdgeDbl(e)"
          @contextmenu.prevent.stop="openEdgeCtxFromEvent($event, e)"
        >{{ e.status === 'blocked' ? '路径受阻' : e.label }}</div>

        <!-- 连接点抉择短标签（仅当连接点填写了抉择说明时展示） -->
        <div
          v-for="j in junctionItems.filter((x) => x.label)"
          :key="'jl' + j.key"
          class="oc-junc-label"
          :class="{ selected: j.selected }"
          :style="junctionLabelStyle(j)"
          :data-junc-label="j.junctionId"
          @mousedown.stop="selectJunction(j)"
          @dblclick.stop="onJunctionDbl(j)"
          @contextmenu.prevent.stop="openJunctionCtx($event, j)"
        ><span class="oc-junc-label-dot" aria-hidden="true">◆</span>{{ j.label }}</div>

        <Teleport to=".app-root" v-if="selectedEdge && !connecting && flowMode !== 'adjust' && !edgeEdit">
          <div class="oc-edge-tools" :style="edgeToolsStyle" @mousedown.stop>
            <span class="oc-edge-tools-status">{{ selectedEdge.group ? `合并关系 · ${selectedEdge.relations.length} 条` : selectedEdge.projected ? '投影连线' : selectedEdge.status === 'blocked' ? '路径受阻' : selectedEdge.rel.routing || selectedEdge.rel.custom ? '手动路径' : '自动路径' }}</span>
            <button v-if="!selectedEdge.group && !selectedEdge.projected && selectedEdge.status !== 'blocked'" title="在连线上创建剧情分叉连接点" @click="addJunctionOnSelectedEdge">＋ 分叉点</button>
            <button :title="selectedEdge.group ? '查看真实关系' : '编辑连线属性与标签'" @click="onEdgeDbl(selectedEdge)">{{ selectedEdge.group ? '详情' : '编辑' }}</button>
            <button v-if="!selectedEdge.group && !selectedEdge.projected" title="清除手动路径偏好并重新布线" @click="resetRoute()">恢复自动路径</button>
            <button v-if="!selectedEdge.group || !selectedEdge.projected" class="danger" title="删除连线（Delete）" @click="deleteSelectedEdge">删除</button>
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
            <div class="oc-ctx-title">在此处引出新分支</div>
            <button type="button" class="oc-ctx-item primary" @click="createBranchDropNode('event')"><OIcon name="diamond" :size="13" /> 新建事件并连接</button>
            <button type="button" class="oc-ctx-item" @click="createBranchDropNode('note')"><OIcon name="edit" :size="13" /> 新建便签并连接</button>
            <button type="button" class="oc-ctx-item" @click="createBranchDropNode('container')"><OIcon name="container" :size="13" /> 新建容器并连接</button>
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

      <!-- 不进入缩放层，保留节点原有拖动、端口和原位编辑行为。 -->
      <div v-if="selectedObject" ref="selectionTools" class="oc-selection-tools"
           :class="{ 'oc-lane-toolbar': selectedObject.kind === 'container' }"
           :style="selectionToolsStyle" role="group" :aria-label="labelOf(selectedObject) + '的操作'"
           @mousedown.stop @dblclick.stop @contextmenu.prevent.stop @wheel.stop>
        <template v-if="selectedObject.kind === 'container'">
          <NPopover trigger="click" placement="top">
            <template #trigger><button type="button" title="容器配色"><i class="map-swatch" :style="{background:branchColor(selectedObject)}"/>配色</button></template>
            <div class="section-colors">
              <button v-for="[color,name] in CONTAINER_COLORS" :key="color" :title="name" :style="{background:color}" @click="work.olnodeSetColor(selectedObject.id,color)"></button>
              <button type="button" @click="work.olnodeSetColor(selectedObject.id,'')">自动</button>
            </div>
          </NPopover>
          <button type="button" @click="fitContainerToChildren(selectedObject.id)">贴合内容</button>
          <button v-if="kidsOf(selectedObject).length" type="button" @click="arrangeId = selectedObject.id">内部整理</button>
          <button type="button" :aria-expanded="isExpanded(selectedObject.id)" @click="toggleInline(selectedObject.id)">{{ isExpanded(selectedObject.id) ? '收起' : '展开' }}</button>
          <button type="button" @click="focusScope(selectedObject.id)">进入 ↗</button>
        </template>
        <template v-else>
          <template v-if="selectedObject.kind==='event'">
            <NDropdown trigger="click" :options="roleOptions" :value="selectedObject.shape || 'process'" @select="onDrawerShape">
              <button type="button" title="事件角色">{{ SHAPE_LABEL[selectedObject.shape] || '普通' }} ▾</button>
            </NDropdown>
            <NDropdown trigger="click" :options="statusOptions" :value="selectedObject.status" @select="onDrawerStatus">
              <button type="button" title="事件状态">{{ statusLabel(selectedObject) }} ▾</button>
            </NDropdown>
          </template>
          <button v-else-if="selectedObject.kind === 'anchor' || selectedObject.kind === 'volume'" type="button" @click="onDblNode(selectedObject)">打开</button>
          <button v-else-if="selectedObject.kind === 'cite'" type="button" @click="chooseCitation(selectedObject)">选择引用</button>
          <button v-else type="button" @click="startInlineEdit(selectedObject)">编辑</button>
          <button v-if="isTaggableKind(selectedObject)" type="button" @click="openTagPopover(selectedObject, $event)">标签</button>
          <button type="button" title="点击后选择目标卡片" :aria-pressed="!!linkStart"
            @click="linkStart=linkStart?null:selectedObject.id">{{ linkStart ? '选择目标' : '连线' }}</button>
        </template>
        <button type="button" @click="showDetails(selectedObject)">详情</button>
        <button type="button" title="更多" aria-label="更多" aria-haspopup="true" @click="onNodeCtx($event, selectedObject)">⋯</button>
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
      <div v-if="viewMulti" class="oc-selection-bar">
        <span>已选择 <b>{{ multiCount }}</b> 个模块</span>
        <button v-if="openProduction && ui.experimentalAiEnabled" class="oc-quiet" type="button" :disabled="!picked.size" @click="launchRoute()">沿此路线创作</button>
        <span v-if="picked.size < 2" class="oc-multi-hint">点选或框选同层模块</span>
        <button class="oc-quiet primary" type="button" title="分组并展开（Ctrl+G）" :disabled="picked.size < 2" @click="confirmWrap(true)">打包为容器</button>
        <button class="oc-quiet" type="button" :disabled="picked.size < 2" @click="openWrap">命名并收起</button>
        <button class="oc-quiet" type="button" @click="toggleMulti">取消</button>
      </div>

      <!-- 合并关系浮层 -->
      <div v-if="selectedEdge?.group && !selectedEdge.projected && !connecting" class="oc-group-inspector" @mousedown.stop>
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
          <h3>{{ selectedEdge.relations.length }} 条关联 · 点击事件定位</h3>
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

      <div v-if="scopeEmpty && !placementDraft" class="oc-empty-state">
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
        :expanded="isExpanded(drawerNode.id)"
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
        @fit="drawerNode && fitContainerToChildren(drawerNode.id)"
        @arrange="drawerNode && (arrangeId=drawerNode.id)"
        @move-out="onDrawerMoveOut"
        @remove="onDrawerRemove"
        @reveal="revealNode"
        @text="work.outlineView='text'"
        @inline-edit="onDrawerInlineEdit"
      />
      </Teleport>
    </div>

    <!-- 右键操作栏 / 空白菜单 / 连接点菜单统一挂到 body：毛玻璃皮肤的 .ow-main 带 backdrop-filter，
         它会成为 position:fixed 子元素的包含块，留在画布内会整体偏移 .ow-main 的原点（实测 265,108）。
         关闭仍由 window 捕获阶段 mousedown + closest('.oc-ctx') 判定，与挂载位置无关。 -->
    <Teleport to="body">
    <!-- 模块右键操作栏（v0.4.19：mini 工具栏改右键触发，可 Esc / 点空白关闭；fixed 定位须在 transform 层外） -->
    <div v-if="ctxMenu" ref="nodeMenuEl" class="oc-ctx oc-node-menu" :style="{ left: ctxMenu.x + 'px', top: ctxMenu.y + 'px' }" @mousedown.stop @contextmenu.prevent.stop>
      <div class="oc-ctx-title">{{ ctxNode?.title || KIND_META[ctxNode?.kind]?.label || '模块' }}</div>
      <template v-if="ctxNode && ctxNode.kind === 'container'">
        <div class="oc-ctx-swatches">
          <span v-for="c in PALETTE" :key="c" class="oc-ctx-sw" :style="{ background: c }" :title="c" @click="applyColor(c)" />
        </div>
        <div class="oc-ctx-actions">
          <span class="oc-ctx-reset" title="恢复自动配色（按容器顺序）" @click="applyColor('')">↺ 自动配色</span>
        </div>
      </template>
      <div class="oc-ctx-actions oc-ctx-ops">
        <button v-if="ctxNode" class="oc-ctx-item" title="打开右侧设置" @click="ctxAct('settings')"><OIcon name="gear" :size="13" /> 设置 / 详情</button>
        <button v-if="ctxNode && isTaggableKind(ctxNode)" class="oc-ctx-item" title="添加或管理自定义标签" @click="ctxAct('tags')"><OIcon name="tag" :size="13" /> 编辑标签</button>
        <button v-if="ctxNode && ctxNode.kind === 'event'" class="oc-ctx-item" :title="'事件角色为' + SHAPE_LABEL[ctxNode.shape || 'process'] + '（点击切换）'" @click="ctxAct('shape')"><OIcon name="shape" :size="13" /> {{ SHAPE_LABEL[ctxNode.shape || 'process'] }} ▸</button>
        <button v-if="ctxNode && !['anchor', 'volume'].includes(ctxNode.kind)" class="oc-ctx-item" title="在卡片上原位编辑内容（也可双击卡片直接编辑）" @click="ctxAct('edit')"><OIcon name="edit" :size="13" /> 画布内编辑</button>
        <button v-if="ctxNode && work.olTypes.length" class="oc-ctx-item" :title="'自定义类型：' + (ctxNode.mtype || '无') + '（点击切换）'" @click="ctxAct('mtype')"><OIcon name="tag" :size="13" /> {{ ctxNode.mtype || '自定义类型' }} ▸</button>
        <button v-if="ctxNode" class="oc-ctx-item" :title="ctxNode.pin ? '取消固定（「整理」时将参与重排）' : '固定位置（「整理」时不动）'" @click="ctxAct('pin')"><OIcon name="pin" :size="13" /> {{ ctxNode.pin ? '取消固定' : '固定位置' }}</button>
        <template v-if="ctxNode?.kind === 'container'">
          <button class="oc-ctx-item" type="button" @click="addEventInContainer(ctxNode.id); ctxMenu=null">添加事件</button>
          <button class="oc-ctx-item" type="button" @click="fitContainerToChildren(ctxNode.id); ctxMenu=null">贴合内容</button>
          <button v-if="kidsOf(ctxNode).length" class="oc-ctx-item" type="button" @click="arrangeId=ctxNode.id; ctxMenu=null">内部整理</button>
          <button class="oc-ctx-item" type="button" @click="focusScope(ctxNode.id)">进入子画布 ↗</button>
        </template>
        <button v-if="ctxNode?.kind === 'container' && ctxNode.parentId" class="oc-ctx-item" title="把容器移到上一层" @click="ctxAct('moveout')"><OIcon name="arrow-up" :size="13" /> 移出上一层</button>
        <button v-if="ctxNode?.kind === 'container'" class="oc-ctx-item" title="折叠/展开侧栏与文本视图中的子模块" @click="ctxAct('fold')"><OIcon name="caret-right" :size="13" /> {{ ctxNode.fold ? '展开侧栏子项' : '折叠侧栏子项' }}</button>
        <button v-if="ctxNode && openProduction && ui.experimentalAiEnabled && ctxNode.outlineNature !== 'written'" class="oc-ctx-item" @click="launchRoute(ctxNode.id)">沿此路线创作</button>
        <button v-if="ctxNode && ui.experimentalAiEnabled" class="oc-ctx-item" :disabled="!ai.ready" :title="ai.ready ? '附带此节点，在对话中描述需求后发送' : AI_UNSET_HINT" @click="ctxAct('ai')"><OIcon name="star" :size="13" /> 发送给恍然梦</button>
        <button v-if="ctxNode?.kind === 'container'" title="解散容器（Ctrl+Shift+G）" class="oc-ctx-item" @click="dissolveContainer(ctxNode)">解散容器，保留内容</button>
        <button v-if="ctxNode" class="oc-ctx-item oc-ctx-danger" title="删除模块（容器会连同子模块）" @click="ctxAct('remove')"><OIcon name="close" :size="13" /> 删除</button>
      </div>
    </div>

    <!-- 画布空白右键：选建模块（连接点必须在连线上右键创建） -->
    <div v-if="blankCtx" class="oc-ctx oc-blankctx" :style="{ left: blankCtx.x + 'px', top: blankCtx.y + 'px' }" @mousedown.stop>
      <div class="oc-ctx-title">{{ blankCtx.laneId ? '在容器内新建模块' : '在此处新建模块' }}</div>
      <button v-for="(m, k) in CREATE_KINDS" :key="k" class="oc-ctx-item" @click="createAt(k)">
        <OIcon :name="m.icon" :size="13" /> {{ m.label }}
      </button>
      <template v-if="blankCtx.laneId">
        <div class="oc-ctx-sep" />
        <button class="oc-ctx-item" @click="openLaneCtxFromBlank"><OIcon name="gear" :size="13" /> 容器操作与设置</button>
      </template>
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

    <ContainerLayoutDialog v-if="arrangeId && arrangementLanes.length" :lanes="arrangementLanes"
      :entries="relationEntries" :ranks="arrangementRanks" @close="arrangeId=null" @apply="applyArrangement" />
    <!-- 多选封装 -->
    <div v-if="wrapOpen" class="oc-modal-backdrop" @mousedown.self="wrapOpen = false">
      <div class="oc-modal" role="dialog" aria-modal="true" aria-label="用容器封装">
        <h2>用容器封装</h2>
        <p>将选中的 {{ multiCount }} 个模块收进容器，保留位置和连线。</p>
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
