import {
  SCOPE_METRICS,
  buildLayerLayout,
  containerCardSize,
  layerNodes,
  packLayer,
  projectRelations,
  scopeConnections,
  scopeCrumbs,
  scopeStats,
  shouldShowContainerContent
} from '../src/components/outline/outline-scope.js'

let pass = 0
const ok = (cond, label) => {
  if (!cond) throw new Error('FAIL: ' + label)
  pass++
}
const near = (a, b, label) => ok(Math.abs(a - b) < 0.01, `${label} (${a} != ${b})`)

function node(id, parentId, kind, extra = {}) {
  return { id, parentId, kind, title: id, sortOrder: 0, canvasX: 0, canvasY: 0, text: '', rels: [], ...extra }
}

const rows = [
  node('root-event', null, 'event', { canvasX: 900, status: 'planned' }),
  node('A', null, 'container', { containerLayout: 'compact', w: 460, canvasX: 40 }),
  node('B', null, 'container', { containerLayout: 'compact', w: 460, canvasX: 560 }),
  node('a1', 'A', 'event', { canvasX: 60, canvasY: 60, w: 224, h: 154, status: 'done' }),
  node('a2', 'A', 'container', { containerLayout: 'compact', canvasX: 320, canvasY: 60, w: 460 }),
  node('a2e', 'a2', 'event', { canvasX: 360, canvasY: 120, w: 224, h: 154, status: 'writing' }),
  node('b1', 'B', 'event', { canvasX: 620, canvasY: 60, w: 224, h: 154, status: 'done' })
]
const byId = new Map(rows.map((n) => [n.id, n]))
const entries = [
  { owner: byId.get('a1'), rel: { id: 'r1', toId: 'a2e', kind: '因果', arrows: '->', label: '推进' } },
  { owner: byId.get('a1'), rel: { id: 'r2', toId: 'b1', kind: '伏笔', arrows: '<->', label: '线索' } },
  { owner: byId.get('b1'), rel: { id: 'r3', toId: 'root-event', kind: '关联', arrows: '--' } }
]

/* 层级与面包屑 */
ok(scopeCrumbs(rows, 'a2').map((c) => c.id).join('/') === '/A/a2', 'crumbs root/A/a2')
ok(scopeCrumbs(rows, null).length === 1 && scopeCrumbs(rows, null)[0].title === '全书', 'root crumb')
ok(layerNodes(rows, null).map((n) => n.id).sort().join(',') === 'A,B,root-event', 'root layer')
ok(layerNodes(rows, 'A').map((n) => n.id).join(',') === 'a1,a2', 'A layer')

/* 统计只算事件 */
const rootStats = scopeStats(rows, null)
ok(rootStats.total === 4 && rootStats.done === 2, 'root stats events/done')
ok(rootStats.blocks === 3, 'root nested container count')
const aStats = scopeStats(rows, 'A')
ok(aStats.total === 2 && aStats.done === 1, 'A stats')
ok(!aStats.complete, 'A not complete')

/* 容器卡尺寸：折叠固定，展开按内容自适应列数与宽高 */
const collapsed = containerCardSize(rows, byId.get('A'), new Set())
ok(collapsed.w === 460 && collapsed.h === SCOPE_METRICS.collapsedH, 'collapsed container size')
const openA = containerCardSize(rows, byId.get('A'), new Set(['A']))
ok(openA.h === SCOPE_METRICS.collapsedH + 8 + SCOPE_METRICS.miniContainerH, 'A expanded one row')
const openA2 = containerCardSize(rows, byId.get('A'), new Set(['A', 'a2']))
ok(openA2.h > openA.h, 'nested expansion grows parent')

/* 自适应宽高（紧凑预览模式）：0/1 项单列紧凑，2-4 项双列，5+ 项三列 */
const adaptiveRows = [
  node('E0', null, 'container', { containerLayout: 'compact', canvasX: 0 }),
  node('E1', null, 'container', { containerLayout: 'compact', canvasX: 400 }),
  node('e1a', 'E1', 'event', { canvasX: 0, canvasY: 0 }),
  node('E5', null, 'container', { containerLayout: 'compact', canvasX: 900 }),
  node('e5a', 'E5', 'event', {}),
  node('e5b', 'E5', 'event', {}),
  node('e5c', 'E5', 'event', {}),
  node('e5d', 'E5', 'event', {}),
  node('e5e', 'E5', 'event', {})
]
const emptyOpen = containerCardSize(adaptiveRows, adaptiveRows[0], new Set(['E0']))
ok(emptyOpen.w === SCOPE_METRICS.singleColW && emptyOpen.h === SCOPE_METRICS.emptyOpenH, 'empty expanded container uses compact single-column size')
const oneOpen = containerCardSize(adaptiveRows, adaptiveRows[1], new Set(['E1']))
ok(oneOpen.w === SCOPE_METRICS.singleColW && oneOpen.h === SCOPE_METRICS.collapsedH + 8 + SCOPE_METRICS.miniLeafH, 'single-item expanded container uses single column')
const fiveOpen = containerCardSize(adaptiveRows, adaptiveRows[3], new Set(['E5']))
ok(fiveOpen.w === SCOPE_METRICS.threeColW && fiveOpen.h === SCOPE_METRICS.collapsedH + 8 + SCOPE_METRICS.miniLeafH * 2 + SCOPE_METRICS.miniGap, '5+ items expand to 3 columns and 2 rows')

/* 手动调尺寸内容显隐 50% 阈值 */
const chromeH = SCOPE_METRICS.headH + SCOPE_METRICS.progressH + SCOPE_METRICS.padY * 2 + SCOPE_METRICS.footH
const halfLeaf = Math.ceil(SCOPE_METRICS.miniLeafH * 0.5)
ok(!shouldShowContainerContent(adaptiveRows, adaptiveRows[0], 460, 400, new Set()), 'empty container returns false')
ok(!shouldShowContainerContent(adaptiveRows, adaptiveRows[1], 320, chromeH + halfLeaf - 1, new Set()), 'below 50% content height hides content')
ok(shouldShowContainerContent(adaptiveRows, adaptiveRows[1], 320, chromeH + halfLeaf, new Set()), 'at 50% content height shows content')
ok(!shouldShowContainerContent(adaptiveRows, adaptiveRows[3], 320, chromeH + 200, new Set()), 'narrowing increases rows so same height drops below 50%')
ok(shouldShowContainerContent(adaptiveRows, adaptiveRows[3], 680, chromeH + 200, new Set()), 'wide 3-col fits 50% at same height')
/* 手动高度：展开时可小于内容高度（由画布内容区滚动承接），但不能低于最小高度 */
const manualOpen = containerCardSize(rows, { ...byId.get('A'), h: 300 }, new Set(['A']))
ok(manualOpen.h === 300, 'manual container height honored')
const manualSmall = containerCardSize(rows, { ...byId.get('A'), h: 100 }, new Set(['A']))
ok(manualSmall.h === SCOPE_METRICS.containerMinH, 'manual height clamps to expanded minimum')
const manualCollapsed = containerCardSize(rows, { ...byId.get('A'), h: 260 }, new Set())
ok(manualCollapsed.h === 260, 'manual collapsed height honored')
/* 手动宽度不被相邻容器压缩；旧作品没有 manualW 时仍自适应收窄 */
const tight = [
  node('C1', null, 'container', { canvasX: 0, w: 460, manualW: true }),
  node('C2', null, 'container', { canvasX: 320, w: 460 })
]
const tightLayout = buildLayerLayout(tight, null, new Set())
ok(tightLayout.sizes.get('C1').w === 460, 'manualW survives neighbour shrink')
const legacyTight = buildLayerLayout([
  node('C3', null, 'container', { canvasX: 0, w: 460 }),
  node('C4', null, 'container', { canvasX: 320, w: 460 })
], null, new Set())
ok(legacyTight.sizes.get('C3').w < 460, 'legacy container still shrinks to avoid overlap')

/* 迷你卡布局：两列、容器整行、递归子卡 */
const layout = buildLayerLayout(rows, null, new Set(['A']))
ok(layout.visibleIds.has('A') && layout.visibleIds.has('a1') && layout.visibleIds.has('a2'), 'visible includes mini cards')
ok(!layout.visibleIds.has('a2e'), 'collapsed mini container hides grandchild')
const a1Rect = layout.mini.byId.get('a1').rect
const a2Rect = layout.mini.byId.get('a2').rect
ok(layout.mini.byId.get('a1').clipId === 'A', 'mini card knows its scroll container')
ok(a1Rect.x < a2Rect.x && a1Rect.y === a2Rect.y, 'two-column mini row')
near(a1Rect.w, (460 - SCOPE_METRICS.miniPad * 2 - SCOPE_METRICS.miniGap) / 2, 'mini card width')
/* 拖动容器时迷你卡跟随：层级布局必须优先使用拖动中的临时坐标 */
const dragged = buildLayerLayout(rows, null, new Set(['A']), {
  posOf: (n) => ({ x: (Number(n.canvasX) || 0) + 120, y: (Number(n.canvasY) || 0) + 80 })
})
const draggedA1 = dragged.mini.byId.get('a1').rect
near(draggedA1.x, a1Rect.x + 120, 'drag offset moves mini card x')
near(draggedA1.y, a1Rect.y + 80, 'drag offset moves mini card y')
const nested = buildLayerLayout(rows, null, new Set(['A', 'a2']))
const nestedA2 = nested.mini.byId.get('a2').rect
const nestedA2e = nested.mini.byId.get('a2e').rect
ok(nestedA2.w === 460 - SCOPE_METRICS.miniPad * 2, 'expanded mini container full width')
ok(nestedA2e.y > nestedA2.y + SCOPE_METRICS.miniContainerH, 'grandchild below mini container header')
ok(nestedA2e.x >= nestedA2.x + SCOPE_METRICS.miniPad, 'grandchild inside mini container')
/* 拖动外层容器时，递归展开的孙级迷你卡也必须同步位移 */
const draggedNested = buildLayerLayout(rows, null, new Set(['A', 'a2']), {
  posOf: (n) => ({ x: (Number(n.canvasX) || 0) + 120, y: (Number(n.canvasY) || 0) + 80 })
})
const draggedNestedA2e = draggedNested.mini.byId.get('a2e').rect
near(draggedNestedA2e.x, nestedA2e.x + 120, 'drag offset moves nested mini card x')
near(draggedNestedA2e.y, nestedA2e.y + 80, 'drag offset moves nested mini card y')

/* 关系投影：收起时投影到最近祖先；同容器两端收拢为同一点时隐藏 */
const rootCollapsed = buildLayerLayout(rows, null, new Set())
const projected = projectRelations(entries, rows, null, rootCollapsed)
ok(!projected.groups.some((g) => g.relations.some((r) => r.rel.id === 'r1')), 'same-container internal relation hidden')
const g2 = projected.groups.find((g) => g.relations.some((r) => r.rel.id === 'r2'))
ok(g2.from === 'A' && g2.to === 'B', 'cross-container relation projected to A/B')
ok(projected.external.in.size === 0 && projected.external.out.size === 0, 'root has no external endpoints')

const rootOpen = buildLayerLayout(rows, null, new Set(['A']))
const projectedOpen = projectRelations(entries, rows, null, rootOpen)
const g1open = projectedOpen.groups.find((g) => g.relations.some((r) => r.rel.id === 'r1'))
ok(g1open.from === 'a1' && g1open.to === 'a2', 'expanded A exposes a1/a2')
ok(g1open.projectedTo === true, 'a2e projected to a2')

const insideA = buildLayerLayout(rows, 'A', new Set())
const projectedA = projectRelations(entries, rows, 'A', insideA)
const inA = projectedA.groups.find((g) => g.relations.some((r) => r.rel.id === 'r1'))
ok(inA.from === 'a1' && inA.to === 'a2', 'inside A relation visible')
const crossing = projectRelations(entries, rows, 'A', insideA)
ok(crossing.external.out.has('b1'), 'b1 becomes outgoing external')
ok(scopeConnections(entries, rows, 'A').some((c) => c.otherId === 'b1' && c.direction === 'out'), 'scope connections crossing out')

/* 分组与箭头合并 */
const merged = projectRelations([
  { owner: byId.get('a1'), rel: { id: 'm1', toId: 'a2e', kind: '因果', arrows: '--', label: '甲' } },
  { owner: byId.get('a1'), rel: { id: 'm2', toId: 'a2e', kind: '因果', arrows: '<->', label: '' } }
], rows, 'A', insideA)
const group = merged.groups.find((g) => g.from === 'a1' && g.to === 'a2' && g.kind === '因果')
ok(group.relations.length === 2 && group.arrow === '<->' && group.label === '甲', 'grouped relations merge arrow/label')

/* 连接点与分叉边：宿主与分支不合并吞并、保持拓扑顺序、允许从连接点回连原卡片形成剧情循环 */
const jNodes = [
  node('e1', null, 'event', { canvasX: 0, canvasY: 0 }),
  node('e2', null, 'event', { canvasX: 300, canvasY: 0 }),
  node('e3', null, 'event', { canvasX: 300, canvasY: 240 })
]
const jById = new Map(jNodes.map((n) => [n.id, n]))
const jLayout = buildLayerLayout(jNodes, null, new Set())
const jHost = { id: 'h1', toId: 'e2', kind: '关联', arrows: '->', junctions: [{ id: 'j1', t: 0.5, label: '抉择' }] }
const jBranch1 = { id: 'b1', fromJunction: { ownerId: 'e1', relId: 'h1', junctionId: 'j1' }, toId: 'e3', kind: '关联', arrows: '->', label: '分支一', junctions: [{ id: 'j2', t: 0.5 }] }
const jBranchLoop = { id: 'bLoop', fromJunction: { ownerId: 'e1', relId: 'h1', junctionId: 'j1' }, toId: 'e1', kind: '关联', arrows: '->', label: '回环' }
const jNested = { id: 'bSub', fromJunction: { ownerId: 'e1', relId: 'b1', junctionId: 'j2' }, toId: 'e2', kind: '关联', arrows: '->', label: '二级分支' }
/* 故意把子分支排在宿主之前，验证拓扑排序把宿主排在最前 */
const jProjected = projectRelations([
  { owner: jById.get('e1'), rel: jNested },
  { owner: jById.get('e1'), rel: jBranchLoop },
  { owner: jById.get('e1'), rel: jBranch1 },
  { owner: jById.get('e1'), rel: jHost }
], jNodes, null, jLayout)
ok(jProjected.groups.length === 4, 'host, branch, loop branch and nested branch all kept distinct')
const jKeys = jProjected.groups.map((g) => g.relations[0].rel.id)
ok(jKeys.indexOf('h1') < jKeys.indexOf('b1') && jKeys.indexOf('b1') < jKeys.indexOf('bSub'), 'topological order puts host before child and nested branch')
ok(jProjected.groups.find((g) => g.relations[0].rel.id === 'b1')?.fromJunction?.junctionId === 'j1', 'branch retains direct fromJunction')
ok(jProjected.groups.some((g) => g.relations[0].rel.id === 'bLoop'), 'loop branch back to owner node is preserved')

/* 整理：pin 豁免、换行不越界 */
const packRows = [
  node('p1', null, 'event', { canvasX: 0, canvasY: 0, w: 200, h: 100 }),
  node('p2', null, 'event', { canvasX: 0, canvasY: 200, w: 200, h: 100 }),
  node('p3', null, 'event', { canvasX: 0, canvasY: 400, w: 200, h: 100, pin: true })
]
const packed = packLayer(packRows, null, (n) => ({ w: n.w, h: n.h }), { maxWidth: 400, gapX: 40, gapY: 40 })
ok(packed.positions.has('p1') && packed.positions.has('p2') && !packed.positions.has('p3'), 'pack skips pinned')
ok(packed.positions.get('p1').y !== packed.positions.get('p2').y, 'pack wraps when row is full')

console.log(`outline-scope: ${pass} checks passed`)
