<!-- 大纲自由模块画布（8.8.2 v0.4.1）：流程图式白板——事件/便签/引用卡/容器/章节锚点自由摆位，
     四向锚点拖线（因果/伏笔/冲突/关联 + 箭头 + 标签）、贝塞尔/正交折线、网格吸附、双密度、断线检测、
     关系链接卫星与悬停预览（复用全局 DLinkPopover）、骨架模板快速开始；布局数学在 outline/canvas-model.js -->
<script setup>
import OutlinePlacementGhost from './outline/OutlinePlacementGhost.vue'
import { useOutlinePlacement } from './outline/useOutlinePlacement.js'
import OutlineCardText from './outline/OutlineCardText.vue'
import { useGlazeMuseum } from '../composables/useGlazeMuseum'
const { museumPopoverClass, museumLight } = useGlazeMuseum()
import { normalizeCanvasOpacity } from '../services/canvas-appearance.js'
import { computed, ref, reactive, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { useWorkStore } from '../stores/work'
import { usePanZoom, arrowHeadDir } from '../services/graphview'
import { parseTokens, findByTitle, targetById, parseTarget, jumpTo, KIND_LABEL } from '../services/doublelinks'
import {
  relayoutAll, effSize, freeSpotFor,
  relColor, relDashed, cycleArrow, nextShape, SHAPE_LABEL,
  REL_KINDS, KIND_META, KIND_LABEL_DESIGN, tplThreeAct, tplChapterList, dashOf, EDGE_STYLES, EDGE_COLORS, edgeColor,
  sideBetween, routeEdge, pointAtT, trimEdgeD, projectOnRoute, shapePorts, labelPoint
} from './outline/canvas-model'
import { CanvasRouteCache } from './outline/canvas-route-cache.js'
import { flattenRelations } from './outline/canvas-relations.js'
import { containerAvoidance, containerRemovalText } from './outline/container-view.js'
import {
  SCOPE_METRICS,
  buildLayerLayout,
  containerCardSize,
  descendantsOf,
  freeContainerHeader,
  freeContentBox,
  freeExpandedSize,
  isFreeContainer,
  nodeStats,
  packLayer,
  projectRelations,
  scopeConnections,
  scopeCrumbs,
  scopePathIds,
  scopeStats,
  shouldShowContainerContent,
  translationGroup
} from './outline/outline-scope.js'
import { exportOutlineCanvas } from '../services/outline-export.js'
import {
  CONTAINER_COLORS,
  PAPER_KINDS,
  STATUS,
  STATUS_COLORS,
  kindPaperStyle,
  paperStyle
} from './outline/outline-paper.js'
import { uid } from '../db/database'
import { useAiStore } from '../stores/ai'
import { useUiStore } from '../stores/ui'
import { NPopover, NSlider, NDropdown } from 'naive-ui'
import OIcon from './OIcon.vue'
import DLinkPicker from './DLinkPicker.vue'
import TaskLauncher from './ai/TaskLauncher.vue'
import OutlineNodeDrawer from './outline/OutlineNodeDrawer.vue'
import { useOutlineEditor } from './skins/latent/outline/useOutlineEditor'

const work = useWorkStore()
const editor = useOutlineEditor()
const ai = useAiStore()
const ui = useUiStore()
/* 引力书舱用设计稿的放大卡片档位；原版沿用「详细 / 紧凑」原口径 */
const cardDensity = computed(() => work.canvasPrefs.density === 'compact' ? 'compact' : 'paper')
const canvasEl = ref(null)
const { zoom, tx, ty, innerStyle, onWheel, onPanStart, centerOn } = usePanZoom(canvasEl)

const dragPos = reactive(new Map()) // 拖动中的临时坐标（mouseup 统一落库）
const dragSize = reactive(new Map()) // 拖拽调整大小时的临时尺寸
const editText = ref(null) // 保留开始编辑时的节点引用和原文，防止失焦时覆盖新稿
const inlineEl = ref(null)
const connecting = ref(null) // { fromId, x, y } 锚点拖线临时态
const edgeEdit = ref(null) // { ownerId, relId, mx, my } 边编辑浮层
const citePick = ref(null) // { nodeId } 引用卡目标选择浮层
const editTitle = ref(null) // { id, value } 容器标题原位编辑
const drawerId = ref(null)
const viewMulti = ref(false)
const picked = reactive(new Set())
const searchQuery = ref('')
const searchOpen = ref(false)
const searchEl = ref(null)
const groupDetailsOpen = ref(false)
const flashIds = reactive(new Set())
const STATUS_LABEL = { draft: '草稿', done: '完成', revise: '待修改' }
const PALETTE = CONTAINER_COLORS.map(([color]) => color)
const AI_UNSET_HINT = '恍然梦未配置：请先在设置中完成恍然梦配置'

/* ---------- 基础几何 / 分层 ---------- */
const live = computed(() => work.liveOlnodes())
const nodeIndex = computed(() => new Map(live.value.map(n=>[n.id,n])))
const nodeById = (id) => nodeIndex.value.get(id)
// 只依赖已保存的位置与展开状态，拖动中的指针帧不参与重排。
const previewOffsets = computed(() => {
  const open = expandedSet.value
  const layer = live.value.filter(n => (n.parentId || null) === scopeId.value && n.canvasX != null)
  if (!layer.some(n => open.has(n.id))) return new Map()
  return containerAvoidance(layer.map(n => ({
    id: n.id, pin: n.pin, open: open.has(n.id), x: n.canvasX, y: n.canvasY,
    ...(n.kind === 'container' ? containerCardSize(live.value, n, open) : effSize(n, cardDensity.value))
  })))
})
const unplaced = computed(() => relayoutAll({ nodes: live.value, density: cardDensity.value, force: false }))
function initialPosition(n) {
  const p = unplaced.value.get(n.id)
  const host = nodeById(n.parentId)
  if (!p || !host?.outlineFrame) return p
  // 旧网格在父节点的位置上排子卡。新框只取局部偏移，浏览时不写回。
  const origin = unplaced.value.get(host.id) || { x: host.canvasX, y: host.canvasY }
  return { x: p.x - origin.x, y: p.y - origin.y }
}
const layerPosition = n => dragPos.get(n.id) || (n.canvasX == null ? initialPosition(n) :
  { x: n.canvasX, y: n.canvasY + (previewOffsets.value.get(n.id) || 0) })
const posOf = n => layerLayout.value.freeById.get(n.id)?.pos || layerPosition(n)
function localPoint(parentId, p) {
  const host = parentId && parentId !== scopeId.value && nodeById(parentId)
  const origin = host?.outlineFrame && posOf(host)
  return origin ? { x: p.x - origin.x, y: p.y - origin.y } : p
}
function savePosition(id, p) {
  const n = nodeById(id)
  if (!n || !p) return
  const local = localPoint(n.parentId, p)
  work.olnodeSetCanvas(id, local.x, local.y)
}
const sizeOf = (n) => dragSize.get(n.id) || effSize(n, cardDensity.value)
const kidsOf = (n) => live.value.filter((k) => k.parentId === n.id)

const scopeId = computed(() => {
  const id = work.canvasPrefs.scopeId
  if (!id) return null
  return live.value.some((n) => n.id === id && n.kind === 'container') ? id : null
})
const resizePreviewExpanded = reactive(new Map())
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
  sizeOf: (n) => dragSize.get(n.id),
  initialPosition,
  posOf: n => (n.parentId || null) === scopeId.value ? layerPosition(n) : dragPos.get(n.id)
}))
const visNodes = computed(() => layerLayout.value.layer)
const freeChildren = computed(() => layerLayout.value.freeChildren || [])
const freeChildNodes = computed(() => freeChildren.value.map((i) => i.node))
const renderNodes = computed(() => [...visNodes.value, ...freeChildNodes.value])
const miniItems = computed(() => layerLayout.value.mini.items)
const miniById = computed(() => layerLayout.value.mini.byId)
const visibleIdSet = computed(() => layerLayout.value.visibleIds)
const containerSizes = computed(() => layerLayout.value.sizes)
/* 容器内容区滚动：只影响迷你卡的显示/连线几何，不改真实坐标。 */
const scrollOffsets = reactive(new Map())
const MINI_SCROLL_PAD = 6
const isExpanded = (id) => effectiveExpandedSet.value.has(id)

const draggingId = ref(null)
function rectOf(n) {
  if (!n) return null
  const mini = miniById.value.get(n.id)
  if (mini) {
    const off = mini.clipId ? (scrollOffsets.get(mini.clipId) || 0) : 0
    return { ...mini.rect, y: mini.rect.y - off }
  }
  const p = posOf(n)
  if (!p) return null
  const size = n.kind === 'container'
    ? (containerSizes.value.get(n.id) || dragSize.get(n.id) || containerCardSize(live.value, n, effectiveExpandedSet.value))
    : sizeOf(n)
  return { ...p, ...size }
}

/* ---------- 连线集合与关系链接卫星 ---------- */
const routeCache = new CanvasRouteCache()
const selectedEdgeKey = ref(null)
const flowMode = ref('idle') // idle / selected / create / adjust / reconnect
const routeDraft = ref(null)
const relationEntries = computed(() => flattenRelations(live.value))
const obstacleRects = computed(() => {
  const out = []
  for (const n of renderNodes.value) {
    if (isFreeContainer(n) && isExpanded(n.id)) continue
    const r = rectOf(n)
    if (r) out.push({ ...r, id: n.id, shape: n.kind === 'event' ? n.shape : null })
  }
  for (const item of miniItems.value) {
    out.push({ ...(rectOf(item.node) || item.rect), id: item.node.id, shape: item.node.kind === 'event' ? item.node.shape : null, mini: true })
  }
  return out
})
const containerIds = computed(() => new Set([
  ...renderNodes.value.filter(n => n.kind === 'container' && !(isFreeContainer(n) && isExpanded(n.id))).map(n => n.id),
  ...miniItems.value.filter(i => i.node.kind === 'container').map(i => i.node.id)
]))
const portsOf = n => shapePorts(rectOf(n), n.kind === 'event' ? n.shape : null)
const edgeObstacles = computed(() => routeCache.layers(
  obstacleRects.value, containerIds.value, nodeIndex.value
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
  const host = renderedMap?.get(ref.relId) || edgeGeomFor(e.owner,e.rel,visiting,renderedMap)
  if (!host || host.status === 'blocked' || (!j && !Number.isFinite(ref.t))) return null
  const t = j?.t ?? ref.t
  const pt = pointAtT(host,t)
  if (!pt) return null
  const p0 = pointAtT(host,Math.max(0,t-.002)),p1 = pointAtT(host,Math.min(1,t+.002))
  const dx=(p1?.x??pt.x)-(p0?.x??pt.x),dy=(p1?.y??pt.y)-(p0?.y??pt.y)
  return {point:pt,side:junctionBranchSide(pt,dx,dy,other)}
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
  const obstacles = edgeObstacles.value(src.nodeId,dst.nodeId)
  const obs = obstacles.rects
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
  return preview?build(routeCache.entries.get(key)?.g):routeCache.get(key,signature,obstacles,build)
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
  /* 同一对端点之间的多条关系（含不同关系类型）统一错开；连接点分支边不参与平行偏移。 */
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
    const displayLabel = group.relations.length > 1 ? `${group.kind} · ${group.relations.length}` : group.label
    const width = Math.max(52, Math.min(160, (displayLabel || '').length * 12 + 20))
    const mid = labelPoint(g, obstacleRects.value, width, 22, labels)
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
      arrow: arrows,
      label: displayLabel,
      ...g,
      mid,
      dTrim: trimEdgeD(g, arrows !== '--' ? trim : 0, arrows === '<->' ? trim : 0),
      color: only ? edgeColor(only.rel) : relColor(group.kind),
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
const scopeMetaText = computed(() => {
  const s = scopeStatsData.value
  return `${s.total} 个事件${s.blocks ? ` · ${s.blocks} 个容器` : ''}${s.total ? ` · 已完成 ${s.done}/${s.total}` : ' · 尚无事件'}`
})
const drawerNode = computed(() => (drawerId.value ? nodeById(drawerId.value) : null))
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
    .map((n) => ({ n, text: `${n.title || ''}\n${n.text || ''}`.toLowerCase() }))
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
const containerMenuOptions = [
  { label: '普通容器（卡片网格）', key: 'container:grid' },
  { type: 'divider', key: 'container-divider' },
  { label: '横向泳道（左标题栏）', key: 'container:lane-left' },
  { label: '纵向分栏（顶标题栏）', key: 'container:lane-top' }
]
function onModuleSelect(kind, key) {
  if (kind === 'container') {
    if (key === 'container:lane-left') {
      return startPlacement('container', {
        title: '新泳道',
        containerLayout: 'free',
        laneHeader: 'left',
        w: SCOPE_METRICS.freeDefaultW,
        h: SCOPE_METRICS.freeDefaultH,
        freeW: SCOPE_METRICS.freeDefaultW,
        freeH: SCOPE_METRICS.freeDefaultH,
        manualW: true,
        manualH: true
      })
    }
    if (key === 'container:lane-top') {
      return startPlacement('container', {
        title: '新分栏',
        containerLayout: 'free',
        laneHeader: 'top',
        w: SCOPE_METRICS.freeTopDefaultW,
        h: SCOPE_METRICS.freeTopDefaultH,
        freeW: SCOPE_METRICS.freeTopDefaultW,
        freeH: SCOPE_METRICS.freeTopDefaultH,
        manualW: true,
        manualH: true
      })
    }
    return startPlacement('container')
  }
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
function containerSummary(n) {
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
const miniGroups = computed(() => {
  const groups = new Map()
  for (const item of miniItems.value) {
    const clipId = item.clipId
    if (!clipId) continue
    if (!groups.has(clipId)) {
      const cardNode = nodeById(clipId)
      const card = cardNode ? rectOf(cardNode) : null
      if (!card) continue
      const top = SCOPE_METRICS.headH + SCOPE_METRICS.progressH + SCOPE_METRICS.padY
      const bottom = SCOPE_METRICS.footH + SCOPE_METRICS.padY
      groups.set(clipId, {
        id: clipId,
        rect: {
          x: card.x + SCOPE_METRICS.miniPad,
          y: card.y + top,
          w: Math.max(80, card.w - SCOPE_METRICS.miniPad * 2),
          h: Math.max(0, card.h - top - bottom)
        },
        items: []
      })
    }
    groups.get(clipId).items.push(item)
  }
  const out = []
  for (const group of groups.values()) {
    const bottom = group.items.reduce((m, item) => Math.max(m, item.rect.y + item.rect.h - group.rect.y), 0)
    group.contentH = Math.max(group.rect.h, bottom)
    out.push(group)
  }
  return out
})
function miniScrollStyle(group) {
  return {
    left: (group.rect.x - MINI_SCROLL_PAD) + 'px',
    top: group.rect.y + 'px',
    width: (group.rect.w + MINI_SCROLL_PAD * 2) + 'px',
    height: group.rect.h + 'px'
  }
}
function onMiniScroll(id, e) {
  scrollOffsets.set(id, e.target.scrollTop)
}
const miniScrollEls = new Map()
function setMiniScrollEl(id, el) {
  if (el) {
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
  return {
    left: (item.rect.x - group.rect.x + MINI_SCROLL_PAD) + 'px',
    top: (item.rect.y - group.rect.y) + 'px',
    width: item.rect.w + 'px',
    height: item.rect.h + 'px',
    zIndex: 2 + item.depth,
    '--mini-delay': Math.min(idx, 6) * 24 + 'ms',
    ...(item.node.kind === 'container' ? { '--bc': item.node.color || CONTAINER_COLORS[0][0] } : {})
  }
}

const MINI_ENTER_MS = 380
const MINI_LEAVE_MS = 190
const enteringGroupIds = ref(new Set())
const enteringGroupTimers = new Map()
const leavingGroups = ref(new Map())

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
}

function clearMiniTransitions() {
  for (const timer of enteringGroupTimers.values()) clearTimeout(timer)
  enteringGroupTimers.clear()
  if (enteringGroupIds.value.size) enteringGroupIds.value = new Set()
  for (const entry of leavingGroups.value.values()) clearTimeout(entry.timer)
  if (leavingGroups.value.size) leavingGroups.value = new Map()
}

watch(
  [miniGroups, () => work.work?.id, scopeId],
  ([nextGroups, nextWorkId, nextScopeId], oldVal) => {
    const [prevGroups = [], prevWorkId, prevScopeId] = oldVal || []
    if (oldVal && (nextWorkId !== prevWorkId || nextScopeId !== prevScopeId)) {
      clearMiniTransitions()
      return
    }
    const reduced = prefersReducedMotion()
    const nextMap = new Map(nextGroups.map(g => [g.id, g]))
    const prevMap = new Map(prevGroups.map(g => [g.id, g]))
    let enterSet = null
    let leaveMap = null

    for (const g of nextGroups) {
      if (leavingGroups.value.has(g.id)) {
        const prevEntry = leavingGroups.value.get(g.id)
        clearTimeout(prevEntry.timer)
        if (!leaveMap) leaveMap = new Map(leavingGroups.value)
        leaveMap.delete(g.id)
      }
      if (!prevMap.has(g.id) && !reduced && g.items?.length) {
        if (!enterSet) enterSet = new Set(enteringGroupIds.value)
        enterSet.add(g.id)
        if (enteringGroupTimers.has(g.id)) clearTimeout(enteringGroupTimers.get(g.id))
        const id = g.id
        enteringGroupTimers.set(id, setTimeout(() => {
          enteringGroupTimers.delete(id)
          if (enteringGroupIds.value.has(id)) {
            const next = new Set(enteringGroupIds.value)
            next.delete(id)
            enteringGroupIds.value = next
          }
        }, MINI_ENTER_MS))
      }
    }

    for (const prev of prevGroups) {
      if (nextMap.has(prev.id)) continue
      if (enteringGroupTimers.has(prev.id)) {
        clearTimeout(enteringGroupTimers.get(prev.id))
        enteringGroupTimers.delete(prev.id)
      }
      if (enteringGroupIds.value.has(prev.id)) {
        if (!enterSet) enterSet = new Set(enteringGroupIds.value)
        enterSet.delete(prev.id)
      }
      if (!reduced && prev.items?.length) {
        if (!leaveMap) leaveMap = new Map(leavingGroups.value)
        if (leaveMap.has(prev.id)) clearTimeout(leaveMap.get(prev.id).timer)
        const id = prev.id
        const timer = setTimeout(() => {
          const cur = leavingGroups.value.get(id)
          if (!cur) return
          const next = new Map(leavingGroups.value)
          next.delete(id)
          leavingGroups.value = next
        }, MINI_LEAVE_MS)
        leaveMap.set(id, { group: prev, timer })
      }
    }

    if (enterSet) enteringGroupIds.value = enterSet
    if (leaveMap) leavingGroups.value = leaveMap
  }
)

const renderMiniGroups = computed(() => {
  const active = miniGroups.value.map(g => ({
    ...g,
    entering: enteringGroupIds.value.has(g.id),
    leaving: false
  }))
  if (!leavingGroups.value.size) return active
  const activeIds = new Set(active.map(g => g.id))
  const leaving = []
  for (const [id, entry] of leavingGroups.value.entries()) {
    if (!activeIds.has(id)) {
      leaving.push({ ...entry.group, entering: false, leaving: true })
    }
  }
  return active.concat(leaving)
})
function selectMini(n) {
  work.selOlnodeId = n.id
  selectedEdgeKey.value = null
  drawerId.value = null
}
function onMiniDbl(item) {
  if (item.node.kind === 'container') drawerId.value = item.node.id
  else startInlineEdit(item.node)
}

/* ---------- 容器内迷你卡拖动（v1.1.8）：容器内重排 / 拖出回当前层 / 拖入其它容器 ----------
 * 迷你卡位于滚动内容区里，拖影挂到画布内层，拖出容器时不会被内容区裁剪。 */
const miniDrag = ref(null)
function miniDropTarget(node, pt) {
  const desc = new Set(work.olnodeDescendants(node.id).map((d) => d.id))
  let best = null
  for (const c of renderNodes.value) {
    if (c.kind !== 'container') continue
    const id = c.id
    if (id === node.id || desc.has(id)) continue
    const r = rectOf(c)
    if (!r) continue
    if (pt.x < r.x || pt.x > r.x + r.w || pt.y < r.y || pt.y > r.y + r.h) continue
    const area = r.w * r.h
    if (!best || area < best.area) best = { id, area }
  }
  return best
}
function miniLayerRects(excludeId, includeFreeContainers = false) {
  const out = []
  for (const n of renderNodes.value) {
    if (n.id === excludeId) continue
    if (!includeFreeContainers && isFreeContainer(n) && isExpanded(n.id)) continue
    const r = rectOf(n)
    if (r) out.push(r)
  }
  for (const it of miniItems.value) if (it.node.id !== excludeId) { const r = rectOf(it.node); if (r) out.push(r) }
  return out
}
/* 落点坐标：回到当前层或落入展开态自由泳道时按鼠标落点放置；移入其它容器时按该容器既有子模块范围追加。 */
function miniPlacement(node, targetParentId, dropPoint) {
  const size = effSize(node, cardDensity.value)
  const targetNode = targetParentId ? nodeById(targetParentId) : null
  const freeTarget = Boolean(targetNode && isFreeContainer(targetNode) && isExpanded(targetNode.id))
  if (((targetParentId || null) === scopeId.value || freeTarget) && dropPoint) {
    const start = { x: snap(dropPoint.x - size.w / 2), y: snap(dropPoint.y - size.h / 2) }
    const occupied = miniLayerRects(node.id)
    const clash = occupied.some((r) => start.x < r.x + r.w && start.x + size.w > r.x && start.y < r.y + r.h && start.y + size.h > r.y)
    const spot = clash ? freeSpotFor(occupied, size, start.x, start.y) : start
    return localPoint(targetParentId, { x: Math.round(spot.x), y: Math.round(spot.y) })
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
function moveBetweenLayers(node, to, local) {
  if (nodeById(node.parentId)?.outlineFrame || nodeById(to)?.outlineFrame) {
    return work.olnodeMoveLevel(node.id, { parentId: to, point: local })
  }
  if (!work.olnodeMoveTo(node.id, to)) return false
  work.olnodeSetCanvas(node.id, local.x, local.y)
  return true
}
function moveMiniTo(node, targetParentId, dropPoint) {
  const from = node.parentId || null
  const to = targetParentId || null
  if (to === from) {
    /* 同一容器内的自由落点不改变父级，仅按落点重排。 */
    if (dropPoint) { const p = miniPlacement(node, to, dropPoint); if (p) work.olnodeSetCanvas(node.id, p.x, p.y) }
    return
  }
  const p = miniPlacement(node, to, dropPoint)
  if (!moveBetweenLayers(node, to, p)) return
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
    else {
      const hitNode = nodeById(hit.id)
      const intoFree = Boolean(hitNode && isFreeContainer(hitNode) && isExpanded(hitNode.id))
      moveMiniTo(node, hit.id, intoFree ? drop : null)
      if (intoFree) ensureLaneFitsChild(hit.id, node.id)
    }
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
  /* 按钮/输入框/拖线锚点走各自交互，不启动拖动。 */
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
function editDrawerNode(patch) {
  const n = drawerNode.value
  if (!n || editor.reason(n)) return
  if (patch.body != null) {
    if (n.html != null) return openRichText(n)
    return editor.write(n, { text: patch.body })
  }
  work.olnodePushUndo()
  if (patch.title != null) work.olnodeSetTitle(n.id, patch.title)
  if (patch.chapter != null) work.olnodeSetChapter(n.id, patch.chapter)
  if (patch.shape != null) work.olnodeSetShape(n.id, patch.shape)
  if (patch.status != null) work.olnodeSetStatus(n.id, patch.status)
  if (patch.color != null) work.olnodeSetColor(n.id, patch.color)
}
const onDrawerTitle = (v) => editDrawerNode({ title: v })
const onDrawerBody = (v) => editDrawerNode({ body: v })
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
  moveOut(drawerNode.value)
}
function moveOut(n) {
  if (!n || !n.parentId) return
  const parent = nodeById(n.parentId)
  if (!work.olnodeMoveUpOne(n.id)) return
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
  for (const item of miniItems.value) eat(rectOf(item.node) || item.rect)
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
// 浏览旧稿时只计算临时位置，内嵌文本框保留在原层，避免挂载时迁移丢字。
const embeddedText = computed(() => {
  const boxes = nodeById(scopeId.value)?.textboxes
  return Array.isArray(boxes) ? boxes : []
})
/* 分层相机：按当前层包围盒适配；首屏给 74% 可读下限，过宽时靠左展示开头。 */
function fitLayer(readable = false) {
  const el = canvasEl.value
  if (!el) return
  const b = bounds.value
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
function shiftNodeTree(id, dx, dy) {
  if (!dx && !dy) return
  const n = nodeById(id)
  if (!n) return
  const group = translationGroup(live.value, n)
  for (const g of group) {
    if (g.canvasX == null || g.canvasY == null) continue
    work.olnodeSetCanvas(g.id, Math.round(g.canvasX + dx), Math.round(g.canvasY + dy))
  }
}
function tidyAll() {
  const width = Math.max(900, (canvasEl.value?.clientWidth || 1200) / Math.max(0.6, zoom.value) - 80)
  const packed = packLayer(live.value, scopeId.value, (n) => (
    n.kind === 'container' ? containerCardSize(live.value, n, expandedSet.value) : effSize(n, cardDensity.value)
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
  // 拖线目标优先命中子模块（事件/便签/引用卡/锚点/卷），其次无子模块的容器；迷你卡与自由泳道子节点均支持连线。
  const nodes = [...renderNodes.value, ...miniItems.value.map((i) => i.node)].reverse()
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
const scopeStatsData = computed(() => scopeStats(live.value, scopeId.value))
const scopeTitle = computed(() => (scopeId.value ? (nodeById(scopeId.value)?.title || '容器') : '全书情节'))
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

function focusScope(id, { animate = true, restore = true } = {}) {
  const target = id || null
  if (target && !live.value.some((n) => n.id === target && n.kind === 'container')) return
  if (target === scopeId.value) return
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

function toggleInline(id) {
  const n = nodeById(id)
  if (!n || n.kind !== 'container') return
  const nextOpen = !isExpanded(id)
  const anchorId = topLevelAncestor(id) || id
  const anchor = nodeById(anchorId)
  const before = anchor ? { ...posOf(anchor), ...containerCardSize(live.value, anchor, expandedSet.value) } : null
  setExpanded(id, nextOpen)
  nextTick(() => {
    const after = anchor ? { ...posOf(anchor), ...containerCardSize(live.value, anchor, expandedSet.value) } : null
    nextTick(() => fitIfTinyDelta(after, before))
  })
}
const nodeDrag = ref(null)
const laneSnapGuides = ref([])
const laneColorOpen = ref(false)
watch(() => work.selOlnodeId, () => { laneColorOpen.value = false })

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

function ensureLaneFitsChild(laneId, childId) {
  const lane = nodeById(laneId)
  const child = nodeById(childId)
  // 新框有独立原点，套用旧泳道自动扩边会挪动所有局部子项。
  if (!lane || lane.outlineFrame || !child || !isFreeContainer(lane) || !isExpanded(lane.id)) return
  const lr = rectOf(lane)
  const cr = rectOf(child)
  if (!lr || !cr) return
  const pad = 20
  const top = freeContainerHeader(lane) === 'top'
  const hx = top ? 0 : SCOPE_METRICS.freeHeaderLeftW
  const hy = top ? SCOPE_METRICS.freeHeaderTopH : 0
  const needLeft = Math.min(lr.x, cr.x - hx - pad)
  const needTop = Math.min(lr.y, cr.y - hy - pad)
  const needRight = Math.max(lr.x + lr.w, cr.x + cr.w + pad)
  const needBottom = Math.max(lr.y + lr.h, cr.y + cr.h + pad)
  const nextW = Math.min(SCOPE_METRICS.freeMaxW, Math.round(needRight - needLeft))
  const nextH = Math.min(SCOPE_METRICS.freeMaxH, Math.round(needBottom - needTop))
  if (needLeft !== lr.x || needTop !== lr.y) savePosition(lane.id, { x: needLeft, y: needTop })
  if (nextW > lr.w || nextH > lr.h) work.olnodeSetSize(lane.id, nextW, nextH)
}

function toggleContainerLayout(id) {
  const n = nodeById(id)
  if (!n || n.kind !== 'container') return
  const toFree = !isFreeContainer(n)
  work.olnodePushUndo(true)
  work.olnodeSetContainerLayout(id, toFree ? 'free' : 'grid')
  if (toFree) {
    setExpanded(id, true)
    const nx = Number(n.canvasX) || 0
    const ny = Number(n.canvasY) || 0
    const exp = freeExpandedSize(n)
    const content = freeContentBox(n, { x: nx, y: ny, w: exp.w, h: exp.h })
    const kids = kidsOf(n)
    const needPlace = kids.some((k) => {
      if (k.canvasX == null || k.canvasY == null) return true
      const ks = effSize(k, cardDensity.value)
      return k.canvasX < content.x + 8 || k.canvasX + ks.w > nx + exp.w - 8 || k.canvasY < content.y + 8 || k.canvasY + ks.h > ny + exp.h - 8
    })
    if (kids.length && needPlace) arrangeLaneChildren(n, { pushUndo: false })
    window.$msg?.success('已切换为自由泳道')
  } else {
    window.$msg?.success('已恢复网格容器')
  }
}

function arrangeLaneChildren(lane, { pushUndo = true } = {}) {
  if (!lane || !isFreeContainer(lane)) return false
  const kids = kidsOf(lane)
  if (!kids.length) return false
  const top = freeContainerHeader(lane) === 'top'
  const nx = lane.outlineFrame ? 0 : Number(lane.canvasX) || 0
  const ny = lane.outlineFrame ? 0 : Number(lane.canvasY) || 0
  const exp = freeExpandedSize(lane)
  const content = freeContentBox(lane, { x: nx, y: ny, ...exp })
  const hx = content.x - nx
  const hy = content.y - ny
  const pad = 24
  const gapX = 28
  const gapY = 24
  const originX = nx + hx + pad
  const originY = ny + hy + pad
  const ordered = kids.slice().sort((a, b) => (
    top
      ? ((a.canvasY ?? 0) - (b.canvasY ?? 0)) || ((a.canvasX ?? 0) - (b.canvasX ?? 0))
      : ((a.canvasX ?? 0) - (b.canvasX ?? 0)) || ((a.canvasY ?? 0) - (b.canvasY ?? 0))
  ))
  if (pushUndo) work.olnodePushUndo(true)
  let maxRight = originX
  let maxBottom = originY
  if (!top) {
    const maxRowW = Math.max(exp.w - hx - pad * 2, 760)
    let cx = originX
    let cy = originY
    let rowH = 0
    for (const k of ordered) {
      const ks = k.kind === 'container' ? containerCardSize(live.value, k, expandedSet.value) : effSize(k, cardDensity.value)
      if (cx > originX && cx + ks.w > originX + maxRowW) {
        cx = originX
        cy += rowH + gapY
        rowH = 0
      }
      if (k.kind === 'container' && k.canvasX != null && k.canvasY != null) shiftNodeTree(k.id, cx - k.canvasX, cy - k.canvasY)
      else work.olnodeSetCanvas(k.id, Math.round(cx), Math.round(cy))
      maxRight = Math.max(maxRight, cx + ks.w)
      maxBottom = Math.max(maxBottom, cy + ks.h)
      cx += ks.w + gapX
      rowH = Math.max(rowH, ks.h)
    }
  } else {
    const maxColH = Math.max(exp.h - hy - pad * 2, 560)
    let cx = originX
    let cy = originY
    let colW = 0
    for (const k of ordered) {
      const ks = k.kind === 'container' ? containerCardSize(live.value, k, expandedSet.value) : effSize(k, cardDensity.value)
      if (cy > originY && cy + ks.h > originY + maxColH) {
        cy = originY
        cx += colW + gapX
        colW = 0
      }
      if (k.kind === 'container' && k.canvasX != null && k.canvasY != null) shiftNodeTree(k.id, cx - k.canvasX, cy - k.canvasY)
      else work.olnodeSetCanvas(k.id, Math.round(cx), Math.round(cy))
      maxRight = Math.max(maxRight, cx + ks.w)
      maxBottom = Math.max(maxBottom, cy + ks.h)
      cy += ks.h + gapY
      colW = Math.max(colW, ks.w)
    }
  }
  const fitW = Math.min(SCOPE_METRICS.freeMaxW, Math.max(SCOPE_METRICS.freeMinW, top ? maxRight - nx + pad : Math.max(exp.w, maxRight - nx + pad)))
  const fitH = Math.min(SCOPE_METRICS.freeMaxH, Math.max(SCOPE_METRICS.freeMinH, top ? Math.max(exp.h, maxBottom - ny + pad) : maxBottom - ny + pad))
  work.olnodeSetSize(lane.id, Math.round(fitW), Math.round(fitH))
  return true
}

function tidyLane(id) {
  const lane = nodeById(id)
  if (!lane || !isFreeContainer(lane)) return
  if (!isExpanded(lane.id)) setExpanded(lane.id, true)
  if (arrangeLaneChildren(lane, { pushUndo: true })) {
    window.$msg?.success(`已整理「${lane.title || '自由泳道'}」内节点`)
  }
}

function toggleLaneHeader(id) {
  const n = nodeById(id)
  if (!n || !isFreeContainer(n)) return
  const nextPos = freeContainerHeader(n) === 'top' ? 'left' : 'top'
  work.olnodePushUndo(true)
  work.olnodeSetLaneHeader(id, nextPos)
  const kids = kidsOf(n)
  const nx = Number(n.canvasX) || 0
  const ny = Number(n.canvasY) || 0
  const exp = freeExpandedSize(n)
  if (!kids.length) {
    work.olnodeSetSize(id, nextPos === 'top' ? SCOPE_METRICS.freeTopDefaultW : SCOPE_METRICS.freeDefaultW, nextPos === 'top' ? SCOPE_METRICS.freeTopDefaultH : SCOPE_METRICS.freeDefaultH)
    return
  }
  const bounds = laneChildBounds(id)
  if (!bounds) return
  const minX = nx + (nextPos === 'left' ? SCOPE_METRICS.freeHeaderLeftW + 18 : 18)
  const minY = ny + (nextPos === 'top' ? SCOPE_METRICS.freeHeaderTopH + 18 : 18)
  const pushX = bounds.minX < minX ? Math.ceil(minX - bounds.minX) : 0
  const pushY = bounds.minY < minY ? Math.ceil(minY - bounds.minY) : 0
  if (pushX || pushY) {
    for (const k of kids) shiftNodeTree(k.id, pushX, pushY)
  }
  const needW = Math.min(SCOPE_METRICS.freeMaxW, Math.max(exp.w, Math.ceil(bounds.maxX + pushX + 24 - nx)))
  const needH = Math.min(SCOPE_METRICS.freeMaxH, Math.max(exp.h, Math.ceil(bounds.maxY + pushY + 24 - ny)))
  if (needW > exp.w || needH > exp.h) work.olnodeSetSize(id, needW, needH)
}

function addSiblingLane(laneId) {
  const ref = nodeById(laneId)
  if (!ref || !isFreeContainer(ref)) return
  const r = rectOf(ref)
  if (!r) return
  const header = freeContainerHeader(ref)
  const exp = freeExpandedSize(ref)
  const gap = 12
  const origin = localPoint(ref.parentId, r)
  const x = Math.round(header === 'top' ? origin.x + r.w + gap : origin.x)
  const y = Math.round(header === 'top' ? origin.y : origin.y + r.h + gap)
  const curColor = branchColor(ref)
  const ci = PALETTE.indexOf(curColor)
  const nextColor = PALETTE[((ci < 0 ? 0 : ci) + 1) % PALETTE.length]
  work.olnodePushUndo(true)
  const row = work.olnodeAdd(ref.parentId || null, {
    kind: 'container',
    title: header === 'top' ? '新分栏' : '新泳道',
    containerLayout: 'free',
    laneHeader: header,
    color: nextColor,
    w: exp.w,
    h: exp.h,
    freeW: exp.w,
    freeH: exp.h,
    manualW: true,
    manualH: true,
    canvasX: x,
    canvasY: y
  })
  if (!row) return
  setExpanded(row.id, true)
  work.selOlnodeId = row.id
  nextTick(() => {
    const el = canvasEl.value
    if (!el) return
    const nr = rectOf(row)
    if (!nr) return
    const right = tx.value + (nr.x + nr.w) * zoom.value
    const bottom = ty.value + (nr.y + nr.h) * zoom.value
    if (right > el.clientWidth - 24) tx.value -= Math.min(right - el.clientWidth + 48, nr.w * zoom.value * 0.7)
    if (bottom > el.clientHeight - 36) ty.value -= Math.min(bottom - el.clientHeight + 60, nr.h * zoom.value * 0.7)
  })
}

const selectedFreeLane = computed(() => {
  const id = work.selOlnodeId
  if (!id || draggingId.value || resizing.value || connecting.value || editText.value || ctxMenu.value || blankCtx.value || wrapOpen.value) return null
  const n = nodeById(id)
  if (!n || !isFreeContainer(n) || !visibleIdSet.value.has(n.id)) return null
  return n
})
const laneToolbarStyle = computed(() => {
  const n = selectedFreeLane.value
  const el = canvasEl.value
  if (!n || !el) return {}
  const r = rectOf(n)
  if (!r) return {}
  const box = el.getBoundingClientRect()
  const cx = box.left + tx.value + (r.x + r.w / 2) * zoom.value
  const topY = box.top + ty.value + r.y * zoom.value
  const botY = box.top + ty.value + (r.y + r.h) * zoom.value
  const placeBelow = topY - 46 < Math.max(64, box.top - 24)
  const left = Math.max(box.left + 210, Math.min(box.right - 210, cx))
  const top = placeBelow
    ? Math.min(box.bottom - 28, Math.max(box.top + 12, botY + 10))
    : Math.max(68, Math.min(box.bottom - 44, topY - 10))
  return {
    left: Math.round(left) + 'px',
    top: Math.round(top) + 'px',
    transform: placeBelow ? 'translate(-50%, 0)' : 'translate(-50%, -100%)'
  }
})
function applyLaneColor(laneId, color) {
  work.olnodePushUndo()
  work.olnodeSetColor(laneId, color)
  laneColorOpen.value = false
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
  const ids = scopeSubtreeNodes().filter((n) => n.kind === 'container' && (kidsOf(n).length || isFreeContainer(n))).map((n) => n.id)
  if (!ids.length) return
  const list = new Set(work.canvasPrefs.expanded || [])
  for (const id of ids) {
    const node = nodeById(id)
    if (node && !isFreeContainer(node)) work.olnodeClearSize(id)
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
    const node = nodeById(id)
    if (node && !isFreeContainer(node)) work.olnodeClearSize(id)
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
      if (!isFreeContainer(n)) work.olnodeClearSize(n.id)
      list.delete(n.id)
    }
  }
  work.canvasPrefs.expanded = [...list]
  work.saveCanvasPrefs()
  nextTick(() => fitLayer(false))
}

/* ---------- 泳道磁吸对齐辅助 ---------- */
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
  return { x: nextX + (bestDx || 0), y: nextY + (bestDy || 0) }
}

/* ---------- 节点拖动（泳道空白平移、标题栏刚性拖带、拖卡自动扩边与落点归组） ---------- */
function onNodeDown(e, n) {
  if (e.button !== 0) return
  if (e.target.closest('button, input, textarea, a, .oc-apt, .oc-mini, .oc-rs')) return
  if (viewMulti.value) {
    e.stopPropagation()
    if ((n.parentId || null) === scopeId.value) togglePick(n.id)
    return
  }
  if (isFreeContainer(n) && isExpanded(n.id) && e.target.closest?.('.oc-lane-body')) {
    e.stopPropagation()
    selectedEdgeKey.value = null
    flowMode.value = 'idle'
    closeFloaters()
    const panStart = { x: e.clientX, y: e.clientY, tx: tx.value, ty: ty.value }
    pointerGesture(e, (ev) => {
      tx.value = panStart.tx + (ev.clientX - panStart.x)
      ty.value = panStart.ty + (ev.clientY - panStart.y)
    }, (ev, moved) => {
      if (!moved) work.selOlnodeId = n.id
    })
    return
  }
  e.stopPropagation()
  selectedEdgeKey.value = null
  flowMode.value = 'idle'
  work.selOlnodeId = n.id
  closeFloaters()
  const group = translationGroup(live.value, n)
  const draggingFreeLane = isFreeContainer(n)
  const laneRect0 = draggingFreeLane ? rectOf(n) : null
  const curParentNode = n.kind !== 'container' && n.parentId ? nodeById(n.parentId) : null
  const startLane = curParentNode && !curParentNode.outlineFrame && isFreeContainer(curParentNode) && isExpanded(curParentNode.id)
    ? { id: curParentNode.id, header: freeContainerHeader(curParentNode), ...(rectOf(curParentNode) || {}) }
    : null
  const cardSize0 = n.kind !== 'container' ? sizeOf(n) : null
  const descIds = n.kind !== 'container' ? new Set(work.olnodeDescendants(n.id).map((d) => d.id)) : null
  const EXIT_BUF = 52
  const EXPAND_PAD = 20

  const findContainerAtCenter = (cx, cy, excludeId = null) => {
    let best = null
    let bestArea = Infinity
    for (const c of renderNodes.value) {
      if (c.kind !== 'container' || c.id === n.id || c.id === excludeId || descIds?.has(c.id)) continue
      const box = rectOf(c)
      if (!box || cx < box.x || cx > box.x + box.w || cy < box.y || cy > box.y + box.h) continue
      const area = box.w * box.h
      if (area < bestArea) {
        bestArea = area
        best = c
      }
    }
    return best
  }

  draggingId.value = n.id
  const start = { mx: e.clientX, my: e.clientY, origins: group.map(g => ({
    id: g.id, ...(posOf(g) || { x: 0, y: 0 })
  })) }
  const finish = () => {
    dragPos.clear()
    if (startLane) dragSize.delete(startLane.id)
    draggingId.value = null
    nodeDrag.value = null
    laneSnapGuides.value = []
  }
  pointerGesture(e, (ev) => {
    const dx = (ev.clientX - start.mx) / zoom.value
    const dy = (ev.clientY - start.my) / zoom.value
    let sdx = snap(start.origins[0].x + dx) - start.origins[0].x
    let sdy = snap(start.origins[0].y + dy) - start.origins[0].y
    if (draggingFreeLane && laneRect0) {
      const snapped = snapFreeLane(n, start.origins[0].x + sdx, start.origins[0].y + sdy, { w: laneRect0.w, h: laneRect0.h })
      sdx = snapped.x - start.origins[0].x
      sdy = snapped.y - start.origins[0].y
    }
    for (const o of start.origins) dragPos.set(o.id, { x: Math.round(o.x + sdx), y: Math.round(o.y + sdy) })

    if (n.kind !== 'container' && cardSize0) {
      const cardX = Math.round(start.origins[0].x + sdx)
      const cardY = Math.round(start.origins[0].y + sdy)
      const cx = cardX + cardSize0.w / 2
      const cy = cardY + cardSize0.h / 2
      if (startLane && Number.isFinite(startLane.x)) {
        const other = findContainerAtCenter(cx, cy, startLane.id)
        const inSoftBounds = !other &&
          cx >= startLane.x - EXIT_BUF && cx <= startLane.x + startLane.w + EXIT_BUF &&
          cy >= startLane.y - EXIT_BUF && cy <= startLane.y + startLane.h + EXIT_BUF
        if (inSoftBounds) {
          const hx = startLane.header === 'left' ? SCOPE_METRICS.freeHeaderLeftW : 0
          const hy = startLane.header === 'top' ? SCOPE_METRICS.freeHeaderTopH : 0
          const needLeft = Math.min(startLane.x, cardX - hx - EXPAND_PAD)
          const needTop = Math.min(startLane.y, cardY - hy - EXPAND_PAD)
          const needRight = Math.max(startLane.x + startLane.w, cardX + cardSize0.w + EXPAND_PAD)
          const needBottom = Math.max(startLane.y + startLane.h, cardY + cardSize0.h + EXPAND_PAD)
          const nextW = Math.min(SCOPE_METRICS.freeMaxW, Math.round(needRight - needLeft))
          const nextH = Math.min(SCOPE_METRICS.freeMaxH, Math.round(needBottom - needTop))
          if (needLeft !== startLane.x || needTop !== startLane.y || nextW !== startLane.w || nextH !== startLane.h) {
            dragPos.set(startLane.id, { x: Math.round(needLeft), y: Math.round(needTop) })
            dragSize.set(startLane.id, { w: nextW, h: nextH })
          } else {
            dragPos.delete(startLane.id)
            dragSize.delete(startLane.id)
          }
          nodeDrag.value = { nodeId: n.id, targetLaneId: null, detachingLaneId: null }
        } else {
          dragPos.delete(startLane.id)
          dragSize.delete(startLane.id)
          nodeDrag.value = { nodeId: n.id, targetLaneId: other?.id || null, detachingLaneId: startLane.id }
        }
      } else {
        const hit = findContainerAtCenter(cx, cy, null)
        nodeDrag.value = { nodeId: n.id, targetLaneId: hit?.id || null, detachingLaneId: null }
      }
    }
  }, (ev, moved) => {
    if (moved) {
      const expandedPos = startLane ? dragPos.get(startLane.id) : null
      const expandedSize = startLane ? dragSize.get(startLane.id) : null
      const stayExpanded = Boolean(startLane && (expandedPos || expandedSize))
      // 跨层拖放独立提交坐标、归属和撤销。拒绝时也不能再把显示落点写回旧层。
      if (!stayExpanded && n.kind !== 'container' && reparentAfterDrop(n)) return finish()
      work.olnodePushUndo(true)
      for (const o of start.origins) savePosition(o.id, dragPos.get(o.id))
      if (stayExpanded) {
        if (expandedPos) savePosition(startLane.id, expandedPos)
        if (expandedSize) work.olnodeSetSize(startLane.id, expandedSize.w, expandedSize.h)
      }
    }
    finish()
  }, finish)
}
/* 拖入即归组：落点中心命中容器 → 改父；从展开态自由泳道拖出空白处 → 自动解除归属回当前层。 */
function findFreeContainerAt(pt, excludeIds = new Set()) {
  if (!pt) return null
  let best = null
  for (const c of renderNodes.value) {
    if (!isFreeContainer(c) || !isExpanded(c.id) || excludeIds.has(c.id)) continue
    const r = rectOf(c)
    if (!r || pt.x < r.x || pt.x > r.x + r.w || pt.y < r.y || pt.y > r.y + r.h) continue
    const area = r.w * r.h
    if (!best || area < best.area) best = { node: c, area }
  }
  return best?.node || null
}
function reparentAfterDrop(n) {
  const p = posOf(n)
  if (!p) return false
  const cx = p.x + sizeOf(n).w / 2
  const cy = p.y + sizeOf(n).h / 2
  const desc = new Set(work.olnodeDescendants(n.id).map((d) => d.id))
  const curParent = n.parentId || null
  const curParentNode = curParent ? nodeById(curParent) : null
  const inBox = (box) => box && cx >= box.x && cx <= box.x + box.w && cy >= box.y && cy <= box.y + box.h
  let landed = null
  let bestArea = Infinity
  for (const c of renderNodes.value) {
    if (c.kind !== 'container' || c.id === n.id || desc.has(c.id)) continue
    const box = rectOf(c)
    if (!inBox(box)) continue
    const area = box.w * box.h
    if (area < bestArea) {
      bestArea = area
      landed = c
    }
  }
  if (landed && landed.id !== curParent) {
    if (!moveBetweenLayers(n, landed.id, localPoint(landed.id, p))) return true
    ensureLaneFitsChild(landed.id, n.id)
    flashIds.add(landed.id)
    setTimeout(() => flashIds.delete(landed.id), 1600)
    window.$msg?.success(
      isFreeContainer(landed)
        ? `已归入泳道「${landed.title || '自由泳道'}」`
        : `已归入「${landed.title || '容器'}」，可就地展开或进入编辑`
    )
    return true
  }
  if (!landed && curParent !== scopeId.value && curParentNode && isFreeContainer(curParentNode) && isExpanded(curParentNode.id)) {
    if (!moveBetweenLayers(n, scopeId.value, p)) return true
    window.$msg?.success(`已移出泳道「${curParentNode.title || '自由泳道'}」`)
    return true
  }
  return false
}

/* ---------- 模块八向边缘拖拽调整大小（n/w 方向同步移动原点；泳道缩放保护内部子节点不溢出） ---------- */
const resizing = ref(false)
const resizeSmooth = ref(false) // 容器大盒子：调整过程用过渡动画平滑跟随鼠标
function startResize(e, n, dir) {
  if (e.button !== 0) return
  e.stopPropagation()
  e.preventDefault()
  const isFree = isFreeContainer(n)
  const freeOpen = isFree && isExpanded(n.id)
  const freeTop = isFree && freeContainerHeader(n) === 'top'
  if (isFree && !freeOpen) {
    if (!freeTop && (dir === 'n' || dir === 's')) return
    if (freeTop && (dir === 'e' || dir === 'w')) return
  }
  resizing.value = n.id
  resizeSmooth.value = n.kind === 'container' && !isFree
  const current = rectOf(n) || effSize(n, cardDensity.value)
  const base = { w: current.w, h: current.h }
  const p0 = posOf(n) || { x: 0, y: 0 }
  const minW = isFree ? SCOPE_METRICS.freeMinW : n.kind === 'container' ? SCOPE_METRICS.cardMinW : 96
  const maxW = isFree ? SCOPE_METRICS.freeMaxW : n.kind === 'container' ? SCOPE_METRICS.cardMaxW : Infinity
  const minH = isFree ? SCOPE_METRICS.freeMinH : n.kind === 'container' ? SCOPE_METRICS.collapsedH : 36
  const maxH = isFree ? SCOPE_METRICS.freeMaxH : Infinity
  const childBox = freeOpen && !n.outlineFrame ? laneChildBounds(n.id) : null
  const childPad = 16
  const hx = freeTop ? 0 : SCOPE_METRICS.freeHeaderLeftW
  const hy = freeTop ? SCOPE_METRICS.freeHeaderTopH : 0
  const mx = e.clientX
  const my = e.clientY
  const canW = (dir.includes('e') || dir.includes('w')) && !(isFree && !freeOpen && freeTop)
  const canH = (dir.includes('n') || dir.includes('s')) && !(isFree && !freeOpen && !freeTop)
  const apply = (ev) => {
    const dx = (ev.clientX - mx) / zoom.value
    const dy = (ev.clientY - my) / zoom.value
    let w = base.w
    let h = base.h
    let x = p0.x
    let y = p0.y
    if (canW && dir.includes('e')) {
      const floorW = childBox ? Math.max(minW, childBox.maxX + childPad - p0.x) : minW
      w = Math.min(maxW, Math.max(floorW, base.w + dx))
    }
    if (canH && dir.includes('s')) {
      const floorH = childBox ? Math.max(minH, childBox.maxY + childPad - p0.y) : minH
      h = Math.min(maxH, Math.max(floorH, base.h + dy))
    }
    if (canW && dir.includes('w')) {
      const rightEdge = p0.x + base.w
      const floorW = childBox ? Math.max(minW, rightEdge - (childBox.minX - hx - childPad)) : minW
      w = Math.min(maxW, Math.max(floorW, base.w - dx))
      x = rightEdge - w
    }
    if (canH && dir.includes('n')) {
      const bottomEdge = p0.y + base.h
      const floorH = childBox ? Math.max(minH, bottomEdge - (childBox.minY - hy - childPad)) : minH
      h = Math.min(maxH, Math.max(floorH, base.h - dy))
      y = bottomEdge - h
    }
    dragSize.set(n.id, { w, h })
    if ((canW && dir.includes('w')) || (canH && dir.includes('n'))) dragPos.set(n.id, { x: Math.round(x), y: Math.round(y) })
    if (n.kind === 'container' && !isFree && kidsOf(n).length) {
      resizePreviewExpanded.set(n.id, shouldShowContainerContent(live.value, n, w, h, expandedSet.value))
    }
  }
  const finish = () => { dragSize.delete(n.id); dragPos.delete(n.id); resizePreviewExpanded.delete(n.id); resizing.value = false; resizeSmooth.value = false }
  pointerGesture(e, apply, (ev, moved) => {
    const size = dragSize.get(n.id), pos = dragPos.get(n.id)
    if (moved) {
      work.olnodePushUndo(true)
      if (pos) savePosition(n.id, pos)
      if (size) {
        work.olnodeSetSize(n.id, canW ? size.w : null, canH ? size.h : null)
        if (n.kind === 'container' && !isFree && kidsOf(n).length) {
          setExpanded(n.id, shouldShowContainerContent(live.value, n, size.w, size.h, expandedSet.value))
        }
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
  if (e.target.closest?.('.oc-node, .oc-elabel, .oc-edge-hit, .oc-eedit, .rg-eedit, .oc-ctx')) return // 节点/连线/标签/浮层/菜单上不弹创建菜单（容器右键走调色板，连线右键开编辑浮层）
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
  const fields = kind === 'note' ? { title: '新便签', ...extra } : { ...extra }
  const row = addNodeAt(kind, { x: st.px, y: st.py }, fields)
  if (row && extra.containerLayout === 'free') setExpanded(row.id, true)
  else if (row && row.parentId) ensureLaneFitsChild(row.parentId, row.id)
}
function applyCanvasHistory(direction) {
  if (work.aiApplying) return
  placement.cancel()
  cancelGesture?.()
  const changed = direction === 'undo' ? work.olnodeUndo() : work.olnodeRedo()
  if (!changed) return
  selectedEdgeKey.value = null
  flowMode.value = 'idle'
  closeFloaters()
  if (drawerId.value && !nodeById(drawerId.value)) drawerId.value = null
  for (const id of picked) if (!nodeById(id)) picked.delete(id)
}

/* Delete 键删除选中模块（输入态不劫持） */
function onKey(e) {
  if (e.key === 'Escape') {
    placement.cancel()
    cancelGesture?.()
    selectedEdgeKey.value=null;flowMode.value='idle'
    ctxMenu.value = null
    blankCtx.value = null
    edgeCtx.value = null
    juncCtx.value = null
    edgeEdit.value = null
    drawerId.value = null
    searchOpen.value = false
    groupDetailsOpen.value = false
    laneColorOpen.value = false
    if (selectedFreeLane.value) work.selOlnodeId = null
    return
  }
  const t = e.target
  if (t && (t.matches?.('input, textarea, [contenteditable="true"]') || t.isContentEditable)) return
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    searchEl.value?.focus()
    searchOpen.value = true
    return
  }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (editTitle.value || editText.value || edgeEdit.value || connecting.value || citePick.value) return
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
  if (k !== 'z' && k !== 'y') return
  e.preventDefault()
  applyCanvasHistory(k === 'z' && !e.shiftKey ? 'undo' : 'redo')
}
function onNodeCtx(e, n) {
  e.preventDefault()
  work.selOlnodeId = n.id
  ctxMenu.value = { x: e.clientX, y: e.clientY, nodeId: n.id }
}
function applyColor(c) {
  if (ctxMenu.value) work.olnodeSetColor(ctxMenu.value.nodeId, c)
}
const ctxNode = computed(() => (ctxMenu.value ? nodeById(ctxMenu.value.nodeId) : null))
function ctxAct(kind) {
  const n = ctxNode.value
  if (!n) return
  if (kind === 'shape') work.olnodeSetShape(n.id, nextShape(n.shape))
  else if (kind === 'mtype') cycleMtype(n)
  else if (kind === 'pin') work.olnodeSetPin(n.id, !n.pin)
  else if (kind === 'fold') work.olnodeToggleFold(n.id)
  else if (kind === 'layout') {
    ctxMenu.value = null
    toggleContainerLayout(n.id)
    return
  } else if (kind === 'laneHeader') {
    toggleLaneHeader(n.id)
    return
  } else if (kind === 'settings') {
    ctxMenu.value = null
    drawerId.value = n.id
    return
  } else if (kind === 'moveout') {
    ctxMenu.value = null
    moveOut(n)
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
function openRichText(n) {
  if (editor.reason(n)) return
  work.selOlnodeId = n.id
  work.outlineView = 'text'
}
function onDrawerFocus(event) {
  const n = drawerNode.value
  if (event.target.tagName !== 'TEXTAREA' || !n) return
  event.target.readOnly = !!editor.reason(n) || n.html != null
  if (n.html != null) openRichText(n)
}
function startInlineEdit(n) {
  if (!n || editor.reason(n)) return
  if (n.html != null) return openRichText(n)
  editText.value = { id: n.id, node: n, original: n.text, value: n.text || '' }
  nextTick(() => {
    const raw = inlineEl.value
    const el = Array.isArray(raw) ? raw[0] : raw
    if (el) {
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    }
  })
}
function commitInline() {
  const st = editText.value
  editText.value = null
  if (!st || st.node.text !== st.original || st.value === (st.original || '')) return
  editor.write(st.node, { text: st.value })
}

/* ---------- 锚点拖线建边（从拖出的接口出发，fromSide 随边存储） ---------- */
/* ---------- 连接点：右键投影 + 创建（v1.0.13 推倒重建） ---------- */
/* 画布点到连线路径的最近点：先沿真实几何（折线 pts / 贝塞尔 c1c2）采样，再逐段投影。
 * 返回 { point, t }——t 为路径参数，连接点按 t 钉在宿主连线上。 */
function projectOnEdge(pt,e) {return projectOnRoute(pt,e)}
/* 编辑浮层内「在此处创建连接点」：在右键落点对应的路径参数处直接建（浮层保持开启） */
function edgeCtxCreate() {
  const st = edgeCtx.value
  if (!st) return
  const e = edges.value.find((x) => x.ownerId === st.ownerId && x.rel.id === st.relId)
  if (!e || e.status === 'blocked' || e.projected) return
  const { t } = projectOnEdge({ x: st.px, y: st.py }, e)
  work.olnodeJunctionAdd(st.ownerId, st.relId, t)
}
/* 连接点右键：仅删除（创建只来自连线右键） */
const juncCtx = ref(null) // { x, y, ownerId, relId, junctionId }
function openJunctionCtx(e, j) {
  juncCtx.value = { x: e.clientX, y: e.clientY, ownerId: j.ownerId, relId: j.relId, junctionId: j.junctionId }
}
function juncCtxRemove() {
  const st = juncCtx.value
  juncCtx.value = null
  if (st) work.olnodeJunctionRemove(st.ownerId, st.relId, st.junctionId)
}
/* 连接点渲染集合：宿主连线 × junctions → SVG 层小圆点 + 命中热区；
 * bornAt（创建 1.6s 内）驱动 flash 高亮态——加深显形方便确认位置，随后淡出隐藏 */
const juncFlashTick = ref(0)
let juncFlashTimer = null // 驱动 bornAt 高亮过期重算（挂载期轮询，卸载即停）
const junctionItems = computed(() => {
  void juncFlashTick.value
  const now = Date.now()
  const out = []
  for (const edge of edges.value) {
    if (edge.group || edge.projected || !edge.ownerId || !edge.rel?.junctions?.length) continue
    for (const j of edge.rel.junctions) {
      const p = pointAtT(edge, j.t)
      if (p) out.push({ key: j.id, ownerId: edge.ownerId, relId: edge.rel.id, junctionId: j.id, x: p.x, y: p.y, flash: now - (j.bornAt || 0) < 1600 })
    }
  }
  return out
})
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
  selectedEdgeKey.value=edge.key;work.selOlnodeId=null;drawerId.value=null;flowMode.value='selected';closeFloaters()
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
  const nodes=[...renderNodes.value, ...miniItems.value.map(i=>i.node)].reverse().sort((a,b)=>(a.kind==='container')-(b.kind==='container'))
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
function beginConnection(e,source,edge=null,end='target') {
  if(e.button!==0) return
  e.preventDefault();e.stopPropagation();closeFloaters()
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
    /* 有候选落点即建线：路径受阻（blocked）只说明现布局下要绕行/穿卡，
       拒绝建线会让用户拖了半天毫无反应——建成的受阻连线会以虚线+「路径受阻」呈现（v1.1.8） */
    if(moved&&st?.candidate&&preview) {
      const endpoint=endpointData(st.candidate)
      const command=edge?{type:'reconnect',ownerId:edge.ownerId,relId:edge.rel.id,end,endpoint}:{type:'connect',source:st.source,target:endpoint}
      const result=work.olnodeRelGesture(command)
      if(result.ok) {
        work.selOlnodeId=null
        nextTick(() => {
          const group = edges.value.find((e) => e.relations?.some((r) => r.rel.id === result.rel.id))
          selectedEdgeKey.value = group?.key || null
        })
      } else window.$msg?.warning(result.error)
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
  edgeEdit.value = null
  edgeCtx.value = null
  citePick.value = null
  editTitle.value = null
}
function onWinDown(e) {
  if (laneColorOpen.value && !e.target.closest?.('.oc-lane-toolbar')) laneColorOpen.value = false
  if (selectedFreeLane.value && e.target.closest?.('.oc-canvas') && !e.target.closest?.('.oc-node, .oc-mini, .oc-lane-toolbar, .oc-ctx, .oc-edge-hit, .oc-elabel, .oc-junc-hit')) {
    work.selOlnodeId = null
  }
  if (e.target.closest?.('.oc-lane-toolbar')) return
  if (!e.target.closest?.('.oc-edge-hit,.oc-elabel,.oc-route-handle,.oc-endpoint,.oc-endpoint-control,.oc-edge-tools,.oc-eedit,.oc-apt,.oc-junc')) {selectedEdgeKey.value=null;flowMode.value='idle'}
  /* 浮层与其落点数据（edgeCtx）同生共死：点浮层/连线外即一并关闭 */
  if (edgeEdit.value && !e.target.closest?.('.oc-eedit, .oc-edge-hit, .oc-elabel')) {
    edgeEdit.value = null
    edgeCtx.value = null
  }
  if (citePick.value && !e.target.closest?.('.oc-pick')) citePick.value = null
  if (editTitle.value && !e.target.closest?.('.oc-title-edit')) commitTitle()
  if (searchOpen.value && !e.target.closest?.('.oc-search-wrap')) searchOpen.value = false
  if (groupDetailsOpen.value && !e.target.closest?.('.oc-relations-panel, .oc-group-inspector, .oc-edge-hit, .oc-elabel')) groupDetailsOpen.value = false
  if (drawerId.value && !e.target.closest?.('.oc-drawer, .oc-node, .oc-mini, .oc-ctx')) drawerId.value = null
  if (ctxMenu.value && !e.target.closest?.('.oc-ctx')) ctxMenu.value = null
  if (blankCtx.value && !e.target.closest?.('.oc-ctx')) blankCtx.value = null
  if (juncCtx.value && !e.target.closest?.('.oc-ctx, .oc-junc-hit')) juncCtx.value = null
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
  const kids = work.olnodeDescendants(n.id).length
  const label = n.title || KIND_META[n.kind]?.label || '模块'
  if (kids && !window.confirm(containerRemovalText(label, kids))) return
  const removedScope = scopeId.value && (scopeId.value === n.id || work.olnodeDescendants(n.id).some((d) => d.id === scopeId.value))
  if (work.selOlnodeId === n.id || work.olnodeDescendants(n.id).some((d) => d.id === work.selOlnodeId)) work.selOlnodeId = null
  drawerId.value = null
  work.olnodeRemove(n.id)
  if (removedScope) nextTick(() => focusScope(n.parentId || null, { animate: false, restore: false }))
}
function onDblNode(n, event) {
  if (isFreeContainer(n)) {
    if (!isExpanded(n.id)) {
      toggleInline(n.id)
      return
    }
    if (!event?.target?.closest?.('.oc-lane-head')) {
      if (event) {
        const row = addNodeAt('event', canvasPt(event))
        if (row && row.parentId === n.id) ensureLaneFitsChild(n.id, row.id)
      }
      return
    }
    drawerId.value = n.id
    return
  }
  if (n.kind === 'anchor' && n.refId) {
    work.navTo('chapters', n.refId)
    return
  }
  if (n.kind === 'volume' && n.refId) {
    const first = work.liveChapters.find((c) => c.volumeId === n.refId)
    if (first) work.navTo('chapters', first.id)
    return
  }
  drawerId.value = n.id
}
const eventLinksById = computed(() => {
  const links = new Map(live.value.filter(n => n.kind === 'event').map(n => [n.id, { chapter: '', count: 0 }]))
  const add = (id, otherId) => {
    const entry = links.get(id)
    if (!entry) return
    const other = nodeById(otherId)
    if (other?.kind === 'anchor') entry.chapter ||= chapterOf(other)?.title || ''
    else entry.count++
  }
  for (const { owner, rel } of relationEntries.value) {
    add(owner.id, rel.toId)
    if (owner.id !== rel.toId) add(rel.toId, owner.id)
  }
  for (const [id, entry] of links) {
    const title = entry.chapter || nodeById(id)?.chapter || ''
    entry.chapter = /^(第\s*.+?章)/.exec(title)?.[1] || title || '未关联章节'
  }
  return links
})
const chapterOf = (n) => (n.kind === 'anchor' ? work.chapters.find((c) => c.id === n.refId && !c.deletedAt) : null)
function labelOf(n) {
  if (n.kind === 'anchor') return chapterOf(n)?.title || n.title || '（已删章节）'
  if (n.kind === 'volume') return work.volumes.find((v) => v.id === n.refId && !v.deletedAt)?.title || n.title || '（已删卷）'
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
    zIndex: editing ? 8 : n.kind === 'container' ? (isFreeContainer(n) ? 0 : 1) : work.selOlnodeId === n.id ? 6 : 3,
    ...(n.kind === 'container' ? { '--bc': branchColor(n) } : {})
  }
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
  if (node.kind === 'container' && node.containerLayout === 'free') {
    const exp = freeExpandedSize(node)
    return { w: exp.w, h: exp.h }
  }
  const size = node.kind === 'container'
    ? { w: SCOPE_METRICS.cardW, h: SCOPE_METRICS.collapsedH }
    : effSize(node, cardDensity.value)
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
  const parentId = lane ? lane.id : scopeId.value
  const p = localPoint(parentId, rect)
  const row = work.olnodeAdd(parentId, { ...node, canvasX: p.x, canvasY: p.y })
  if (!row) return
  if (row.kind === 'container' && row.containerLayout === 'free') {
    setExpanded(row.id, true)
  } else if (lane) {
    ensureLaneFitsChild(lane.id, row.id)
  }
  work.selOlnodeId = row.id
  if (row.kind === 'cite') chooseCitation(row)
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
function onCanvasDoubleClick() {
  if (!placementDraft.value && !placement.consumePlacementDoubleClick()) addNode('event')
}
function addNodeAt(kind, pt, fields = {}) {
  const s = newNodeSize({ kind })
  const lane = kind !== 'container' ? findFreeContainerAt(pt) : null
  const occupied = [
    ...renderNodes.value.filter((n) => kind === 'container' || !(isFreeContainer(n) && isExpanded(n.id))).map((n) => rectOf(n)).filter(Boolean),
    ...miniItems.value.map((i) => rectOf(i.node)).filter(Boolean)
  ]
  const parentId = lane ? lane.id : scopeId.value
  const spot = localPoint(parentId, freeSpotFor(occupied, s, pt.x - s.w / 2, pt.y - s.h / 2))
  const row = work.olnodeAdd(parentId, {
    kind,
    title: kind === 'event' ? '新事件' : kind === 'container' ? '新容器' : '',
    canvasX: spot.x,
    canvasY: spot.y,
    ...fields
  })
  if (!row) return
  work.selOlnodeId = row.id
  return row
}
function addNode(kind, fields = {}) {
  const el = canvasEl.value
  const pt = el ? { x: (el.clientWidth / 2 - tx.value) / zoom.value, y: (el.clientHeight / 2 - ty.value) / zoom.value } : { x: 120, y: 120 }
  const row = addNodeAt(kind, pt, kind === 'note' ? { title: '新便签' } : kind === 'cite' ? { title: '' } : { ...fields })
  if (kind === 'cite') {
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

/* ---------- 断线定位 / 闪烁 ---------- */
const brokenCycle = ref(0)
const exportMenuOptions = [
  { label: '导出 PNG 图片（2×）', key: 'png' },
  { label: '导出矢量 SVG', key: 'svg' },
  { label: '导出 PDF 文档', key: 'pdf' }
]
function isDarkCanvasTheme() {
  const color = canvasEl.value ? getComputedStyle(canvasEl.value).color : ''
  const m = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i)
  if (m) {
    const lum = (0.2126 * Number(m[1]) + 0.7152 * Number(m[2]) + 0.0722 * Number(m[3])) / 255
    return lum > 0.5
  }
  return document.documentElement.dataset.theme === 'dark'
}
async function onExportSelect(format) {
  if (!renderNodes.value.length && !miniItems.value.length) {
    window.$msg?.warning('当前画布暂无可导出的内容')
    return
  }
  try {
    const mapExportNode = (n, rect, isMini = false) => ({
      id: n.id,
      kind: n.kind,
      shape: n.shape || 'process',
      title: n.kind === 'container' ? (n.title || '容器') : labelOf(n),
      summary: n.kind === 'container'
        ? containerSummary(n)
        : (n.kind === 'volume' ? subOf(n) : plainText(n).trim() || subOf(n)),
      chapter: n.chapter || '',
      status: n.status || '',
      mtype: n.mtype || '',
      association: !isMini && n.kind === 'event' ? (eventLinksById.value.get(n.id)?.chapter || '') : '',
      color: n.kind === 'container' ? branchColor(n) : '',
      containerLayout: n.containerLayout || 'grid',
      laneHeader: n.laneHeader || 'left',
      expanded: n.kind === 'container' ? isExpanded(n.id) : false,
      progress: n.kind === 'container' ? containerProgress(n) : null,
      rect,
      isMini
    })
    const exportNodes = [
      ...renderNodes.value.map((n) => mapExportNode(n, rectOf(n), false)),
      ...miniItems.value.map((item) => mapExportNode(item.node, rectOf(item.node) || item.rect, true))
    ].filter((x) => x.rect)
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
      theme: { dark: isDarkCanvasTheme() }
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
  if ((work.canvasPrefs.scopeId || null) !== id) {
    work.canvasPrefs.scopeId = id
    work.saveCanvasPrefs()
  }
})

/* ---------- 键盘 / 生命周期 ---------- */
onMounted(() => {
  if (!ai.loaded) ai.loadSettings() // 保障入口置灰判定基于已装载的配置（幂等）
  window.addEventListener('keydown', onKey)
  window.addEventListener('mousedown', onWinDown, true)
  juncFlashTimer = setInterval(() => juncFlashTick.value++, 400)
  if (live.value.length) nextTick(() => {
    if (!restoreCamera(scopeId.value)) fitLayer(true)
    applyFocusRequest()
  })
})
watch(() => work.work?.id, () => {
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
  clearMiniTransitions()
  saveCamera()
  cancelGesture?.()
  routeCache.clear()
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('mousedown', onWinDown, true)
  clearInterval(juncFlashTimer)
})
</script>

<template>
  <div class="om-wrap" :class="{ 'oc-compact': work.canvasPrefs.density === 'compact', 'oc-root-scope': !scopeId, 'oc-background-visible': canvasOpacity < 100 }">
    <div class="oc-workspace-head"><div><div class="oc-eyebrow">OUTLINE · 故事大纲</div><h1>{{ scopeTitle }}<small v-if="scopeId">容器内部</small></h1><p>{{ scopeMetaText }}</p></div><div class="oc-head-actions"><button type="button" @click="overview">总览</button><button type="button" @click="expandAllDeep">展开全部</button><button type="button" @click="collapseAllDeep">收起全部</button><button type="button" @click="tidyAll">整理布局</button><button type="button" @click="work.outlineView='text'">文本视图</button><TaskLauncher v-if="!ui.isStudioSkin" module="outline" /></div></div>
    <div class="oc-scopebar">
      <button v-if="scopeId" class="oc-back" type="button" title="返回上一级" @click="goBack"><OIcon name="back" :size="12" /> 上一级</button>
      <nav class="oc-crumbs" aria-label="大纲层级">
        <template v-for="(c, i) in scopeCrumbsList" :key="c.id || 'root'">
          <i v-if="i">›</i>
          <button type="button" :aria-current="c.id === scopeId ? 'page' : undefined" @click="focusScope(c.id)">{{ c.title }}</button>
        </template>
      </nav>
      <span class="oc-scope-meta">{{ scopeMetaText }}</span>
      <div class="oc-scope-tools">
        <div class="oc-search-wrap">
          <label class="oc-search">
            <OIcon name="search" :size="12" />
            <input ref="searchEl" v-model="searchQuery" placeholder="搜索全部层级…" aria-label="搜索全部层级" @focus="searchOpen = true" @input="searchOpen = true" @keydown.esc="searchOpen = false" />
            <kbd>Ctrl K</kbd>
          </label>
          <div v-if="searchOpen && searchQuery.trim()" class="oc-search-results">
            <button v-for="r in searchResults" :key="r.node.id" type="button" class="oc-search-item" @click="revealNode(r.node.id)">
              <span class="oc-kind-tag">{{ r.kind }}</span>
              <span style="min-width:0"><b>{{ r.node.title || '（未命名）' }}</b><small>{{ r.path }}</small></span>
            </button>
            <p v-if="!searchResults.length" style="padding:8px;font-size:10px;color:var(--text-dim);margin:0">没有匹配的模块。</p>
          </div>
        </div>
      </div>
    </div>
    <div class="om-toolbar oc-toolbar">
      <div class="oc-module-tools">
        <template v-for="tool in ADD_TOOLS" :key="tool.kind">
          <NDropdown :class="museumPopoverClass" :data-glaze-light="museumLight" v-if="tool.kind === 'anchor' || tool.kind === 'volume' || tool.kind === 'container'" trigger="click" :options="tool.kind === 'anchor' ? anchorMenuOptions : tool.kind === 'volume' ? volumeMenuOptions : containerMenuOptions" @select="onModuleSelect(tool.kind, $event)">
            <button type="button" :title="'添加'+tool.label" :class="{ chosen: placementDraft?.kind === tool.kind, 'oc-placement-active': placementDraft?.kind === tool.kind }"><OIcon :name="tool.icon" :size="14" />{{ tool.label }}</button>
          </NDropdown>
          <button v-else type="button" :title="'添加'+tool.label" :aria-pressed="placementDraft?.kind === tool.kind" :class="{ chosen: placementDraft?.kind === tool.kind, 'oc-placement-active': placementDraft?.kind === tool.kind }" @click="startPlacement(tool.kind)"><OIcon :name="tool.icon" :size="14" />{{ tool.label }}</button>
        </template>
      </div>
      <button class="oc-chip" type="button" :class="{on:viewMulti}" :aria-pressed="viewMulti" @click="toggleMulti">多选</button>
      <span class="oc-count">{{ visNodes.length }} 模块 · {{ edges.length }} 连线</span>
      <div class="oc-line-modes" aria-label="连线样式"><button type="button" :aria-pressed="work.canvasPrefs.edgeStyle !== 'ortho'" @click="setPref('edgeStyle','bezier')">流畅曲线</button><button type="button" :aria-pressed="work.canvasPrefs.edgeStyle === 'ortho'" @click="setPref('edgeStyle','ortho')">圆角折线</button></div>
      <NDropdown v-if="visNodes.length || miniItems.length" :class="museumPopoverClass" :data-glaze-light="museumLight" trigger="click" :options="exportMenuOptions" placement="bottom-end" @select="onExportSelect">
        <button class="oc-chip" type="button" title="导出画布为 PNG / SVG / PDF"><OIcon name="download" :size="12" /> 导出画布 ▾</button>
      </NDropdown>
      <NPopover :class="museumPopoverClass" :data-glaze-light="museumLight" trigger="click" :show-arrow="false">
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
      <button type="button" class="om-btn text" title="撤销 (Ctrl+Z)" :disabled="work.aiApplying || !work.olUndo.length" @click="applyCanvasHistory('undo')">撤销</button>
      <button type="button" class="om-btn text" title="重做 (Ctrl+Y / Ctrl+Shift+Z)" :disabled="work.aiApplying || !work.olRedo.length" @click="applyCanvasHistory('redo')">重做</button>
      <div class="oc-zoom-controls"><button class="om-btn" title="缩小" @click="zoom = Math.max(0.3, zoom - 0.15)"><OIcon name="minus" :size="13" /></button>
      <button class="oc-zoom" title="恢复 100% 缩放" @click="zoom = 1">{{ Math.round(zoom * 100) }}%</button>
      <button class="om-btn" title="放大" @click="zoom = Math.min(2.2, zoom + 0.15)"><OIcon name="plus" :size="13" /></button>
      <button class="om-btn text" title="适应当前层" @click="fitView">适应</button></div>
    </div>

    <div ref="canvasEl" class="om-canvas oc-canvas" :data-flow-state="flowMode" @mousedown.capture="placement.onCanvasMouseDown" @mousedown="onPanStart" @wheel.prevent="onWheelC" @dblclick.self="onCanvasDoubleClick" @contextmenu.prevent="onCanvasCtx">
      <details v-if="embeddedText.length" class="oc-legacy-text" @mousedown.stop @wheel.stop @dblclick.stop>
        <summary>原有文本框 · {{ embeddedText.length }}</summary>
        <p v-for="(note,index) in embeddedText" :key="index">{{ note?.text }}</p>
      </details>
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
      <div class="oc-canvas-surface" :style="{ opacity: canvasOpacity / 100 }" aria-hidden="true"></div>
      <div class="om-inner" :style="innerStyle">
        <OutlinePlacementGhost
          v-if="placementGhost"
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
          <g v-for="e in edges" :key="e.key" class="oc-edge" :class="{ selected: selectedEdgeKey === e.key, blocked: e.status === 'blocked', projected: e.projected, grouped: e.group }" :data-rel="e.rel?.id || e.key" :data-edge-key="e.key" :data-status="e.status">
            <path class="oc-edge-highlight" :d="e.d" fill="none" stroke="var(--accent)" :stroke-width="relEdgeWidth(e.rel) + 3 / zoom" />
            <path class="oc-edge-visible" :d="e.dTrim || e.d" fill="none" :stroke="e.color" :stroke-width="relEdgeWidth(e.rel)" :stroke-dasharray="e.status === 'blocked' ? '4 6' : e.dashed" />
            <circle v-if="e.projectedTo" :cx="e.b.x" :cy="e.b.y" r="2.8" fill="var(--bg-panel, #fffef9)" :stroke="e.color" stroke-width="1.2" />
            <circle v-if="e.projectedFrom" :cx="e.a.x" :cy="e.a.y" r="2.4" fill="var(--bg-panel, #fffef9)" :stroke="e.color" stroke-width="1.1" />
            <path class="oc-edge-hit" :d="e.d" vector-effect="non-scaling-stroke" :data-edge-key="e.key" :data-owner="e.ownerId || ''" :data-rel="e.rel?.id || ''" @mousedown.stop="startEdgeShape($event, e)" @dblclick.stop="onEdgeDbl(e)" @contextmenu.prevent.stop="openEdgeCtxFromEvent($event, e)">
              <title>{{ e.group ? `合并关系 · ${e.relations.length} 条真实连线` : e.status === 'blocked' ? '路径受阻 · 请移动模块或调整路径' : '单击选中 · 拖动手柄调整路径或端点 · 双击编辑' }}</title>
            </path>
          </g>
          <polygon v-for="(h, i) in edgeDecor.heads" :key="'a' + i" :points="h" :fill="edgeDecor.fills[i]" />
          <!-- 连接点（v1.0.13）：钉在宿主连线路径上——默认微观透明小圆点；创建后 1.6s 内 flash 高亮（加深显形）便于确认位置，随后淡出隐藏。
               热区圆承担两类操作：mousedown 引出连线（连接点作起点）、被模块锚点拖线命中（作终点）、右键删除 -->
          <g v-for="j in junctionItems" :key="'j' + j.key" class="oc-junc" :class="{ flash: j.flash }">
            <circle class="oc-junc-hit" :cx="j.x" :cy="j.y" :r="10 / zoom" fill="transparent" :data-junc="j.key" @mousedown.stop.prevent="startConnectFromJunction($event, j)" @contextmenu.prevent.stop="openJunctionCtx($event, j)">
              <title>连接点——按住拖出连线 / 模块锚点拖到此接线 · 右键删除</title>
            </circle>
            <circle class="oc-junc-dot" :cx="j.x" :cy="j.y" r="2.5" />
          </g>
          <path v-if="connecting" class="oc-connection-preview" :class="{ blocked: connGeometry?.status === 'blocked' }" :d="connPath" fill="none" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke" stroke-dasharray="6 4" />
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
          :class="['oc-' + n.kind, 'sh-' + (n.shape || 'process'), { 'oc-lane-free': isFreeContainer(n), 'oc-lane-open': isFreeContainer(n) && isExpanded(n.id), 'oc-lane-collapsed': isFreeContainer(n) && !isExpanded(n.id), 'oc-lane-top': isFreeContainer(n) && freeContainerHeader(n) === 'top', 'oc-lane-left': isFreeContainer(n) && freeContainerHeader(n) !== 'top', 'oc-lane-drop-in': isFreeContainer(n) && (nodeDrag?.targetLaneId === n.id || (miniDrag && miniDrag.moved && miniDrag.targetId === n.id)), 'oc-lane-drop-out': isFreeContainer(n) && nodeDrag?.detachingLaneId === n.id, sel: work.selOlnodeId === n.id, flash: flashIds.has(n.id), pinned: n.pin, resizing: resizing === n.id, 'oc-small-card': n.kind !== 'container' && rectOf(n).h < 92, 'resize-smooth': resizeSmooth && resizing === n.id, editing: editText && editText.id === n.id, 'drop-target': (miniDrag && miniDrag.moved && miniDrag.targetId === n.id) || (nodeDrag && nodeDrag.targetLaneId === n.id && !isFreeContainer(n)) }]"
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
            <template v-if="isFreeContainer(n) && isExpanded(n.id)">
              <div class="oc-lane-head" @contextmenu.prevent.stop="onNodeCtx($event, n)">
                <span class="oc-lane-accent" aria-hidden="true" />
                <button type="button" class="oc-lane-fold" title="收起泳道" aria-label="收起泳道" @mousedown.stop @dblclick.stop @click.stop="toggleInline(n.id)"><OIcon name="caret-down" :size="11" /></button>
                <span class="oc-lane-title" :title="n.title || '自由泳道'">{{ n.title || '自由泳道' }}</span>
                <span v-if="n.chapter" class="oc-lane-chapter">{{ n.chapter }}</span>
                <span class="oc-lane-count" :title="`包含 ${kidsOf(n).length} 个子模块`">{{ kidsOf(n).length }}</span>
              </div>
              <div class="oc-lane-body" @contextmenu.prevent.stop="onLaneBodyCtx($event, n)">
                <div v-if="!kidsOf(n).length" class="oc-lane-empty" aria-hidden="true">双击新建事件 · 拖入卡片自动归道</div>
              </div>
            </template>
            <template v-else-if="isFreeContainer(n)">
              <div class="oc-lane-head oc-lane-collapsed-bar" @contextmenu.prevent.stop="onNodeCtx($event, n)">
                <span class="oc-lane-accent" aria-hidden="true" />
                <button type="button" class="oc-lane-fold" title="展开泳道" aria-label="展开泳道" @mousedown.stop @dblclick.stop @click.stop="toggleInline(n.id)"><OIcon name="caret-right" :size="11" /></button>
                <span class="oc-lane-title" :title="n.title || '自由泳道'">{{ n.title || '自由泳道' }}</span>
                <span v-if="n.chapter" class="oc-lane-chapter">{{ n.chapter }}</span>
                <span class="oc-lane-count">{{ kidsOf(n).length }} 项</span>
              </div>
            </template>
            <template v-else>
              <button class="oc-inline-toggle" type="button" :aria-expanded="isExpanded(n.id)" :title="isExpanded(n.id) ? '折叠容器内容' : '展开容器内容'" @click.stop="toggleInline(n.id)">{{ isExpanded(n.id) ? '折叠 −' : '展开 ＋' }}</button>
              <div class="oc-cmeta"><span class="oc-container-kind">{{ isFreeContainer(n) ? '自由泳道' : '容器' }}</span>
                <span class="oc-cchapter">{{ n.chapter || '故事片段' }}</span>
                <span v-if="containerProgress(n).blocks">{{ containerProgress(n).blocks }} 个子容器</span>
              </div>
              <div class="oc-chead">
                <button class="oc-caret" :title="isExpanded(n.id) ? '折叠容器内容' : '展开容器内容'" @click.stop="toggleInline(n.id)"><OIcon :name="isExpanded(n.id) ? 'caret-down' : 'caret-right'" :size="11" /></button>
                <span class="oc-ctitle">{{ n.title || '容器' }}</span>
              </div>
              <p class="oc-csummary">{{ containerSummary(n) }}</p>
              <div class="oc-cprogress">
                <span class="oc-state-dot" :style="{ '--state-color': containerProgress(n).complete ? '#78977b' : containerProgress(n).done ? '#b29a65' : '#b8bfa9' }" />
                <span>{{ containerProgress(n).complete ? '已完成' : containerProgress(n).done ? '进行中' : '待展开' }}</span>
                <div class="bar"><i :style="{ width: containerProgress(n).pct + '%' }" /></div>
                <span class="done">{{ containerProgress(n).total ? containerProgress(n).done + ' / ' + containerProgress(n).total : '待添加事件' }}</span>
              </div>
              <div class="oc-cfoot">
                <button class="enter" type="button" @click.stop="focusScope(n.id)">进入容器 ↗</button>
                <button class="lane-switch" type="button" :title="isFreeContainer(n) ? '恢复网格容器' : '切换为自由泳道'" @click.stop="toggleContainerLayout(n.id)">{{ isFreeContainer(n) ? '网格' : '自由泳道' }}</button>
                <button class="inspect" type="button" @click.stop="drawerId = n.id">设置</button>
              </div>
            </template>
          </template>
          <template v-else>
            <span v-if="paperFor(n)" class="oc-paper" :class="paperClass(n)" :style="paperFor(n)" aria-hidden="true" />
            <!-- 菱形/平行四边形：SVG 描边代替 clip-path（clip 会裁掉边框、锚点与手柄） -->
            <svg v-if="n.kind === 'event' && (n.shape === 'diamond' || n.shape === 'para')" class="oc-shape" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <polygon :points="shapePoly(n)" />
            </svg>
            <span v-if="n.kind === 'anchor' && chapterOf(n)" class="ol-dot" :data-s="chapterOf(n).status" :title="STATUS_LABEL[chapterOf(n).status]" />
            <textarea
              v-if="editText && editText.id === n.id"
              ref="inlineEl"
              v-model="editText.value"
              class="oc-inline-edit"
              spellcheck="false"
              title="Ctrl+Enter 提交 · Esc 取消"
              @mousedown.stop
              @dblclick.stop
              @blur="commitInline"
              @keydown.esc.prevent="editText = null"
              @keydown.ctrl.enter.prevent="commitInline"
            ></textarea>
            <OutlineCardText
              v-else-if="['cite', 'volume', 'event'].includes(n.kind)"
              :kind="n.kind"
              :shape="n.shape"
              :rect="rectOf(n)"
              :title="labelOf(n)"
              :summary="n.kind === 'volume' ? subOf(n) : plainText(n).trim() || subOf(n)"
              :status="n.kind === 'event' ? statusLabel(n) : ''"
              :status-color="n.kind === 'event' ? statusColor(n) : ''"
              :subtype="n.mtype"
              :association="eventLinksById.get(n.id)?.chapter"
              :relation-count="eventLinksById.get(n.id)?.count"
              :needs-target="n.kind === 'cite' && !n.refId"
              @choose-target="chooseCitation(n)"
            >
              <template #actions>
                <button class="gv-more" title="模块操作（与右键菜单相同）" aria-label="模块操作" @mousedown.stop.prevent @click.stop="onNodeCtx($event, n)">⋯</button>
              </template>
            </OutlineCardText>
            <div v-else class="oc-body" :class="{ 'oc-textbody': n.kind === 'textbox' }">
              <div v-if="n.kind !== 'textbox' && showCardChrome(n)" class="oc-kicker">
                <span>{{ KIND_LABEL_DESIGN[n.kind] || '模块' }}</span>
                <span v-if="n.kind === 'event'" class="oc-index">{{ nodeIndexLabel(n) }}</span>
                <button class="gv-more" title="模块操作（与右键菜单相同）" @mousedown.stop.prevent @click.stop="onNodeCtx($event, n)">⋯</button>
              </div>
              <div class="oc-label">{{ labelOf(n) }}</div>
              <div v-if="showFullText(n)" class="oc-fulltext">{{ plainText(n) }}</div>
              <div v-else class="om-sub">{{ plainText(n).split('\n')[0].slice(0, 40) || subOf(n) || '&nbsp;' }}</div>
              <span v-if="!showFullText(n) && n.mtype && cardDensity !== 'compact'" class="om-mtype" :style="{ color: mtypeColorOf(n.mtype), borderColor: mtypeColorOf(n.mtype) }">{{ n.mtype }}</span>
              <div v-if="n.kind === 'event' && showCardChrome(n)" class="oc-status-text oc-foot-status">
                <i class="oc-state-dot" :style="{ '--state-color': statusColor(n) }" />
                {{ statusLabel(n) }}
              </div>
            </div>
          </template>
          <button v-if="viewMulti && n.parentId === scopeId" class="oc-pick-toggle" :class="{ on: picked.has(n.id) }" type="button" title="选择此模块" @mousedown.stop @click.stop="togglePick(n.id)">{{ picked.has(n.id) ? '✓' : '+' }}</button>

          <template v-if="!(isFreeContainer(n) && isExpanded(n.id))">
            <span v-for="sd in ['top', 'right', 'bottom', 'left']" :key="sd" class="oc-apt" :class="{ 'snap-target': connecting?.candidate?.nodeId === n.id && connecting?.candidate?.side === sd }" :style="n.shape === 'para' && (sd === 'left' || sd === 'right') ? { [sd]: 'calc(6.8% - 4.5px)' } : null" :data-side="sd" :title="'拖到目标模块或连接点建立连线'" @mousedown="startConnect($event, n)" />
          </template>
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
          :class="{ 'oc-mini-entering': group.entering, 'oc-mini-leaving': group.leaving }"
          :style="miniScrollStyle(group)"
          :data-mini-scroll="group.id"
          :ref="(el) => !group.leaving && setMiniScrollEl(group.id, el)"
          @scroll="!group.leaving && onMiniScroll(group.id, $event)"
          @mousedown.stop
          @click.stop
          @wheel.stop
        >
          <div class="oc-mini-content" :style="{ height: group.contentH + 'px' }">
            <div
              v-for="(item, idx) in group.items"
              :key="'mini-' + item.node.id"
              class="oc-mini"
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
              :data-mini-id="item.node.id"
              :data-outline-citation="item.node.kind === 'cite' && item.node.refId ? '' : null"
              :data-dl-target="item.node.kind === 'cite' && item.node.refId ? item.node.refId : null"
              :data-dl-title="item.node.kind === 'cite' ? labelOf(item.node) : null"
              @mousedown="onMiniDown($event, item)"
              @click.stop="selectMini(item.node)"
              @dblclick.stop="onMiniDbl(item)"
              @contextmenu.prevent="onNodeCtx($event, item.node)"
            >
              <span v-if="paperFor(item.node)" class="oc-paper" :class="paperClass(item.node)" :style="paperFor(item.node)" aria-hidden="true" />
              <div class="oc-mini-content" :class="{ 'oc-mini-fitted': ['cite', 'volume', 'event'].includes(item.node.kind) }">
                <div v-if="!['cite', 'volume', 'event'].includes(item.node.kind)" class="oc-mini-top">
                  <span class="oc-mini-kind">{{ KIND_LABEL_DESIGN[item.node.kind] || '模块' }}</span>
                  <span class="oc-mini-state">
                    <i v-if="item.node.kind === 'event'" class="oc-state-dot" :style="{ '--state-color': statusColor(item.node) }" />
                    {{ item.node.kind === 'event' ? statusLabel(item.node) : (item.node.kind === 'container' ? `${containerProgress(item.node).done}/${containerProgress(item.node).total}` : '') }}
                  </span>
                </div>
                <template v-if="item.node.kind === 'container'">
                  <h3 class="oc-mini-title">{{ item.node.title || '容器' }}</h3>
                  <p class="oc-mini-body">{{ containerSummary(item.node) }}</p>
                  <div class="oc-mini-actions">
                    <button class="enter" type="button" @click.stop="focusScope(item.node.id)">进入 ↗</button>
                    <button type="button" @click.stop="toggleInline(item.node.id)">{{ isExpanded(item.node.id) ? '收起' : '展开' }}</button>
                    <button class="more" type="button" @click.stop="drawerId = item.node.id">设置</button>
                  </div>
                </template>
                <template v-else>
                  <textarea
                    v-if="editText && editText.id === item.node.id"
                    ref="inlineEl"
                    v-model="editText.value"
                    class="oc-mini-inline"
                    spellcheck="false"
                    @mousedown.stop
                    @dblclick.stop
                    @blur="commitInline"
                    @keydown.esc.prevent="editText = null"
                    @keydown.ctrl.enter.prevent="commitInline"
                  ></textarea>
                  <OutlineCardText
                    v-else-if="['cite', 'volume', 'event'].includes(item.node.kind)"
                    :kind="item.node.kind"
                    :shape="item.node.shape"
                    :rect="item.rect"
                    :title="labelOf(item.node)"
                    :summary="item.node.kind === 'volume' ? subOf(item.node) : plainText(item.node).trim() || subOf(item.node)"
                    :status="item.node.kind === 'event' ? statusLabel(item.node) : ''"
                    :status-color="item.node.kind === 'event' ? statusColor(item.node) : ''"
                    :subtype="item.node.mtype"
                    :association="eventLinksById.get(item.node.id)?.chapter"
                    :relation-count="eventLinksById.get(item.node.id)?.count"
                    :needs-target="item.node.kind === 'cite' && !item.node.refId"
                    @choose-target="chooseCitation(item.node)"
                  >
                    <template v-if="item.node.kind === 'event'" #actions>
                      <button class="gv-more" type="button" aria-label="模块操作" title="模块操作" @mousedown.stop.prevent @click.stop="onNodeCtx($event, item.node)">⋯</button>
                    </template>
                  </OutlineCardText>
                  <template v-else>
                    <h3 class="oc-mini-title">{{ labelOf(item.node) }}</h3>
                    <p v-if="item.node.kind !== 'textbox'" class="oc-mini-body">{{ plainText(item.node).split('\n')[0].slice(0, 70) || subOf(item.node) }}</p>
                  </template>
                  <div class="oc-mini-actions">
                    <button type="button" @click.stop="drawerId = item.node.id">编辑</button>
                    <button v-if="item.node.kind !== 'event'" class="more" type="button" @click.stop="onNodeCtx($event, item.node)">⋯</button>
                  </div>
                </template>
              </div>
              <span v-for="sd in ['top', 'right', 'bottom', 'left']" :key="sd" class="oc-apt" :data-side="sd" title="拖到目标模块或连接点建立连线" @mousedown.stop="startConnect($event, item.node)" />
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
          class="oc-elabel" :class="{ selected: selectedEdgeKey === e.key, blocked: e.status === 'blocked', projected: e.projected, grouped: e.group }"
          @mousedown.stop="startEdgeShape($event, e)"
          :style="{ left: e.mid.x + 'px', top: e.mid.y + 'px', borderColor: e.color, color: e.color }"
          @dblclick.stop="onEdgeDbl(e)"
          @contextmenu.prevent.stop="openEdgeCtxFromEvent($event, e)"
        >{{ e.status === 'blocked' ? '路径受阻' : e.label }}</div>

        <!-- 选中自由泳道浮出轻量工具条 -->
        <Teleport to=".app-root" v-if="selectedFreeLane">
          <div class="oc-lane-toolbar" :class="museumPopoverClass" :data-glaze-light="museumLight" :style="laneToolbarStyle" role="toolbar" aria-label="泳道操作栏" @mousedown.stop @contextmenu.prevent.stop>
            <button type="button" :title="isExpanded(selectedFreeLane.id) ? '收起为紧凑条' : '展开泳道'" @click="toggleInline(selectedFreeLane.id)">{{ isExpanded(selectedFreeLane.id) ? '收起' : '展开' }}</button>
            <button type="button" :title="freeContainerHeader(selectedFreeLane) === 'top' ? '在右侧紧贴新增同高分栏' : '在下方紧贴新增同宽泳道'" @click="addSiblingLane(selectedFreeLane.id)">＋ 相邻泳道</button>
            <button type="button" :title="freeContainerHeader(selectedFreeLane) === 'top' ? '切换为横向泳道（左标题栏）' : '切换为纵向分栏（顶标题栏）'" @click="toggleLaneHeader(selectedFreeLane.id)">{{ freeContainerHeader(selectedFreeLane) === 'top' ? '横泳道' : '竖分栏' }}</button>
            <button v-if="isExpanded(selectedFreeLane.id) && kidsOf(selectedFreeLane).length" type="button" title="按泳道方向整理内部卡片并贴合边框" @click="tidyLane(selectedFreeLane.id)">整理泳道</button>
            <div class="oc-lane-color-wrap">
              <button type="button" class="oc-lane-color-btn" title="切换泳道色带" :aria-expanded="laneColorOpen" @click="laneColorOpen = !laneColorOpen">
                <i class="oc-lane-color-dot" :style="{ background: branchColor(selectedFreeLane) }" />
              </button>
              <div v-if="laneColorOpen" class="oc-lane-color-pop" @mousedown.stop>
                <button v-for="c in PALETTE" :key="c" type="button" class="oc-lane-sw" :class="{ on: branchColor(selectedFreeLane) === c }" :style="{ background: c }" :title="c" @click="applyLaneColor(selectedFreeLane.id, c)" />
              </div>
            </div>
            <i class="oc-lane-sep" aria-hidden="true" />
            <button type="button" title="切回卡片网格容器（保留当前泳道尺寸记忆）" @click="toggleContainerLayout(selectedFreeLane.id)">切回网格</button>
            <button type="button" title="进入泳道内部独立视图 ↗" @click="focusScope(selectedFreeLane.id)">进入</button>
            <button type="button" title="更多泳道设置与操作" @click="onNodeCtx($event, selectedFreeLane)">⋯</button>
          </div>
        </Teleport>

        <Teleport to=".app-root" v-if="selectedEdge && !connecting && flowMode !== 'adjust' && !edgeEdit">
          <div class="oc-edge-tools" :style="edgeToolsStyle" @mousedown.stop>
            <span class="oc-edge-tools-status">{{ selectedEdge.group ? `合并关系 · ${selectedEdge.relations.length} 条` : selectedEdge.projected ? '投影连线' : selectedEdge.status === 'blocked' ? '路径受阻' : selectedEdge.rel.routing || selectedEdge.rel.custom ? '手动路径' : '自动路径' }}</span>
            <button :title="selectedEdge.group ? '查看真实关系' : '编辑连线属性与标签'" @click="onEdgeDbl(selectedEdge)">{{ selectedEdge.group ? '详情' : '编辑' }}</button>
            <button v-if="!selectedEdge.group && !selectedEdge.projected" title="清除手动路径偏好并重新布线" @click="resetRoute()">恢复自动路径</button>
            <button class="danger" title="删除连线（Delete）" @click="deleteSelectedEdge">删除</button>
          </div>
        </Teleport>

        <!-- 边编辑浮层：挂 .app-root（theme-* 的 CSS 变量在此元素上，Teleport 到 body 会丢失背景色变透明），
           fixed 定位不受画布缩放影响，尺寸恒定 -->
      <Teleport to=".app-root" v-if="edgeEdit">
      <div class="oc-eedit" :class="[museumPopoverClass, 'dir-' + (edgeEdit.dir || 'up')]" :style="{ position: 'fixed', left: edgeEdit.mx + 'px', top: edgeEdit.my + 'px' }" @mousedown.stop @contextmenu.prevent.stop :data-glaze-light="museumLight">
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

        <!-- 引用卡目标选择浮层 -->
        <div v-if="citePick" class="oc-pick" :style="{ left: citePick.x + 'px', top: citePick.y + 40 + 'px' }" @mousedown.stop>
          <DLinkPicker @pick="onCitePick" />
        </div>
      </div>

      <!-- 跨层接续卡 -->
      <div v-if="scopedRelations.external.in.size" class="oc-external-lane in">
        <div v-for="id in [...scopedRelations.external.in]" :key="'in-' + id" class="oc-external-card">
          <OIcon name="arrow-right" :size="12" />
          <div><small>前接</small><button type="button" @click="revealNode(id)">{{ nodeById(id) ? labelOf(nodeById(id)) : '外部情节' }} →</button></div>
        </div>
      </div>
      <div v-if="scopedRelations.external.out.size" class="oc-external-lane out">
        <div v-for="id in [...scopedRelations.external.out]" :key="'out-' + id" class="oc-external-card">
          <OIcon name="external" :size="12" />
          <div><small>后续</small><button type="button" @click="revealNode(id)">{{ nodeById(id) ? labelOf(nodeById(id)) : '外部情节' }} →</button></div>
        </div>
      </div>

      <!-- 多选封装 -->
      <div v-if="viewMulti" class="oc-selection-bar">
        <span>已选择 <b>{{ multiCount }}</b> 个模块</span>
        <span style="color: var(--text-dim)">选择当前层至少 2 个模块</span>
        <button class="oc-quiet primary" type="button" :disabled="picked.size < 2" @click="openWrap">用容器封装</button>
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

      <!-- 当前层空态 -->
      <div v-if="!placementDraft && !visNodes.length && !miniItems.length && !embeddedText.length" class="oc-scope-empty">
        <p>当前层还没有模块。</p>
        <button class="oc-quiet primary" type="button" @click="startPlacement('event')">＋ 新建事件</button>
        <span v-if="scopeId">也可以从上方面包屑返回上一层。</span>
      </div>

      <!-- 右侧设置抽屉 -->
      <OutlineNodeDrawer
        v-if="drawerNode"
        :key="drawerNode.id"
        @focusin="onDrawerFocus"
        :node="drawerNode"
        :path="drawerPath"
        :stats="drawerStats"
        :connections="drawerConnections"
        :parent="drawerParent"
        :is-mini="!!miniById.get(drawerNode.id)"
        @close="drawerId = null"
        @title="onDrawerTitle"
        @body="onDrawerBody"
        @chapter="onDrawerChapter"
        @shape="onDrawerShape"
        @status="onDrawerStatus"
        @color="onDrawerColor"
        @enter="onDrawerEnter"
        @toggle-inline="onDrawerToggle"
        @toggle-layout="drawerNode && toggleContainerLayout(drawerNode.id)"
        @toggle-lane-header="drawerNode && toggleLaneHeader(drawerNode.id)"
        @move-out="onDrawerMoveOut"
        @remove="onDrawerRemove"
        @reveal="revealNode"
        @inline-edit="onDrawerInlineEdit"
      />
    </div>

    <!-- 模块右键操作栏（v0.4.19：mini 工具栏改右键触发，可 Esc / 点空白关闭；fixed 定位须在 transform 层外） -->
    <div v-if="ctxMenu" class="oc-ctx" :style="{ left: ctxMenu.x + 'px', top: ctxMenu.y + 'px' }" @mousedown.stop @contextmenu.prevent.stop>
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
        <button v-if="ctxNode && ctxNode.kind === 'event'" class="oc-ctx-item" :title="'形状：' + SHAPE_LABEL[ctxNode.shape || 'process'] + '（点击切换）'" @click="ctxAct('shape')"><OIcon name="shape" :size="13" /> {{ SHAPE_LABEL[ctxNode.shape || 'process'] }} ▸</button>
        <button v-if="ctxNode && ctxNode.kind !== 'container'" class="oc-ctx-item" title="在画布内编辑文字" @click="ctxAct('edit')"><OIcon name="edit" :size="13" /> 画布内编辑</button>
        <button v-if="ctxNode && work.olTypes.length" class="oc-ctx-item" :title="'自定义类型：' + (ctxNode.mtype || '无') + '（点击切换）'" @click="ctxAct('mtype')"><OIcon name="tag" :size="13" /> {{ ctxNode.mtype || '自定义类型' }} ▸</button>
        <button v-if="ctxNode" class="oc-ctx-item" :title="ctxNode.pin ? '取消固定（「整理」时将参与重排）' : '固定位置（「整理」时不动）'" @click="ctxAct('pin')"><OIcon name="pin" :size="13" /> {{ ctxNode.pin ? '取消固定' : '固定位置' }}</button>
        <button v-if="ctxNode?.kind === 'container'" class="oc-ctx-item" :title="isFreeContainer(ctxNode) ? '恢复迷你卡网格容器' : '切换为自由摆位泳道'" @click="ctxAct('layout')"><OIcon name="rows" :size="13" /> {{ isFreeContainer(ctxNode) ? '恢复网格容器' : '切换为自由泳道' }}</button>
        <button v-if="ctxNode && isFreeContainer(ctxNode)" class="oc-ctx-item" title="切换泳道标题栏在左侧或顶部" @click="ctxAct('laneHeader')"><OIcon name="shape" :size="13" /> 标题栏：{{ freeContainerHeader(ctxNode) === 'top' ? '顶部' : '左侧' }} ▸</button>
        <button v-if="ctxNode?.kind === 'container' && ctxNode.parentId" class="oc-ctx-item" title="把容器移到上一层" @click="ctxAct('moveout')"><OIcon name="arrow-up" :size="13" /> 移出上一层</button>
        <button v-if="ctxNode?.kind === 'container'" class="oc-ctx-item" title="折叠/展开侧栏与文本视图中的子模块" @click="ctxAct('fold')"><OIcon name="caret-right" :size="13" /> {{ ctxNode.fold ? '展开侧栏子项' : '折叠侧栏子项' }}</button>
        <button v-if="ctxNode && ui.experimentalAiEnabled" class="oc-ctx-item" :disabled="!ai.ready" :title="ai.ready ? '附带此节点，在对话中描述需求后发送' : AI_UNSET_HINT" @click="ctxAct('ai')"><OIcon name="star" :size="13" /> 发送给恍然梦</button>
        <button v-if="ctxNode?.kind === 'container'" class="oc-ctx-item" @click="dissolveContainer(ctxNode)">解散容器，保留内容</button>
        <button v-if="ctxNode" class="oc-ctx-item oc-ctx-danger" title="删除模块（容器会连同子模块）" @click="ctxAct('remove')"><OIcon name="close" :size="13" /> 删除</button>
      </div>
    </div>

    <!-- 画布空白右键：选建模块（连接点必须在连线上右键创建） -->
    <div v-if="blankCtx" class="oc-ctx oc-blankctx" :style="{ left: blankCtx.x + 'px', top: blankCtx.y + 'px' }" @mousedown.stop>
      <div class="oc-ctx-title">{{ blankCtx.laneId ? '在泳道内新建模块' : '在此处新建模块' }}</div>
      <button v-for="(m, k) in CREATE_KINDS" :key="k" class="oc-ctx-item" @click="createAt(k)">
        <OIcon :name="m.icon" :size="13" /> {{ m.label }}
      </button>
      <template v-if="!blankCtx.laneId">
        <div class="oc-ctx-sep" />
        <button class="oc-ctx-item" @click="createAt('container', { title: '新泳道', containerLayout: 'free', laneHeader: 'left', w: SCOPE_METRICS.freeDefaultW, h: SCOPE_METRICS.freeDefaultH, freeW: SCOPE_METRICS.freeDefaultW, freeH: SCOPE_METRICS.freeDefaultH, manualW: true, manualH: true })"><OIcon name="rows" :size="13" /> 横向泳道</button>
        <button class="oc-ctx-item" @click="createAt('container', { title: '新分栏', containerLayout: 'free', laneHeader: 'top', w: SCOPE_METRICS.freeTopDefaultW, h: SCOPE_METRICS.freeTopDefaultH, freeW: SCOPE_METRICS.freeTopDefaultW, freeH: SCOPE_METRICS.freeTopDefaultH, manualW: true, manualH: true })"><OIcon name="container" :size="13" /> 纵向分栏</button>
      </template>
      <template v-if="blankCtx.laneId">
        <div class="oc-ctx-sep" />
        <button class="oc-ctx-item" @click="openLaneCtxFromBlank"><OIcon name="gear" :size="13" /> 泳道操作与设置</button>
      </template>
    </div>

    <!-- 连接点右键：仅删除 -->
    <div v-if="juncCtx" class="oc-ctx oc-blankctx" :style="{ left: juncCtx.x + 'px', top: juncCtx.y + 'px' }" @mousedown.stop @contextmenu.prevent.stop>
      <button class="oc-ctx-item oc-ctx-danger" title="删除该连接点（接到它上面的连线一并删除）" @click="juncCtxRemove">
        <OIcon name="close" :size="13" /> 删除连接点
      </button>
    </div>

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


    <!-- 空画布快速开始 -->
    <div v-if="!placementDraft && !live.length" class="oc-quick">
      <div class="big">谋篇布局 · 自由画布</div>
      <p>事件、便签、引用卡、容器是积木，连线是脉络——结构由你自由生长，没有固定框架。</p>
      <div class="oc-quick-btns">
        <button @click="applyTemplate(tplThreeAct(cardDensity))">三幕式模板</button>
        <button @click="applyTemplate(tplChapterList(work.liveChapters, cardDensity))">章级清单模板</button>
        <button class="ghost" @click="startPlacement('event')">空白开始</button>
      </div>
      <p class="oc-quick-tip">拖节点四向锚点拉出连线 · 拖入容器即归组 · 双击模块行内编辑内容 · 拖边缘调整大小 · 空白处双击新建事件</p>
    </div>
  </div>
</template>

<style scoped>
.oc-legacy-text {
  position: absolute;
  top: 12px;
  left: 12px;
  z-index: 8;
  max-width: min(340px, 80%);
  max-height: 45%;
  overflow: auto;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: 9px;
  color: var(--text);
  background: var(--panel, var(--bg));
  user-select: text;
}
.oc-legacy-text summary { cursor: pointer; }
.oc-legacy-text p { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
