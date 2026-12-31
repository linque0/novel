// node tools/outline-move-level-test.mjs — 只取声明，不加载应用、数据库或窗口。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { babelParse, parse } from '@vue/compiler-sfc'
import { createPinia, defineStore } from 'pinia'
import { computed, reactive, ref } from 'vue'
import * as board from '../src/services/outline-board.js'
import * as grouping from '../src/services/outline-grouping.js'
import * as history from '../src/services/outline-history.js'
import { byOrder } from '../src/services/recycle-core.js'
import * as scope from '../src/components/outline/outline-scope.js'
import { effSize, freeSpotFor, relayoutAll } from '../src/components/outline/canvas-model.js'
import { flattenRelations } from '../src/components/outline/canvas-relations.js'
import { containerAvoidance } from '../src/components/outline/container-view.js'

const read = path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8')
const noop = () => {}
const copy = value => JSON.parse(JSON.stringify(value))
function isolate(text, names, env) {
  const lines = []
  for (const stmt of babelParse(text, { sourceType: 'module' }).program.body) {
    const node = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt
    const name = node?.id?.name || node?.declarations?.[0]?.id?.name
    if (names.includes(name)) lines.push(text.slice(node.start, node.end))
  }
  return new Function(...Object.keys(env), '"use strict"\n' + lines.join('\n') + '\nreturn {' + names + '}')(...Object.values(env))
}

const node = (id, parentId, x, y, extra = {}) => ({
  id, workId: 'w', parentId, canvasX: x, canvasY: y, kind: 'event', title: id, rels: [], ...extra
})
const frame = (id, parentId, x, y, extra) => node(id, parentId, x, y, {
  kind: 'container', outlineFrame: true, containerLayout: 'free', containerPreset: 'box', ...extra
})
const nested = () => [
  frame('outer', null, 700, -200),
  frame('inner', 'outer', -120, 90),
  frame('child', 'inner', 45, 60, { sortOrder: 500, refId: 'chapter', pin: true,
    rels: [{ id: 'line', toId: 'outer', junctions: [{ id: 'j', t: 0.4 }], points: [{ x: 3, y: 4 }] }] }),
  node('leaf', 'child', 5, 8, { rels: [{ id: 'in', toId: 'child' }] })
]
function fixture(nodes = nested(), layout = null) {
  const ui = { autosave: {} }, writes = []
  const autosave = { mark: (...args) => writes.push(args), markOutlineBoard: data => writes.push(data),
    restoreOutlineSnapshot: noop }
  const env = { ...board, ...history, ...grouping, byOrder, defineStore, flattenRelations, autosave,
    useUiStore: () => ui, isPopped: (_, type, id) => ui.lock === id, now: () => 20, uid: () => 'new' }
  const work = isolate(read('stores/work.js'), ['useWorkStore'], env).useWorkStore(createPinia())
  work.work = { id: 'w' }
  work.olnodes = nodes
  work.olBoard = layout
  const get = id => work.olnodes.find(n => n.id === id)
  return { work, get, ui, writes }
}

// 只模拟指针事件的派发和界面反馈，坐标、命中、重挂与历史走原版实现。
function original(work) {
  const names = ('cardDensity live nodeIndex nodeById previewOffsets layerPosition posOf localPoint sizeOf kidsOf scopeId ' +
    'dragPos dragSize expandedSet resizePreviewExpanded effectiveExpandedSet layerLayout visNodes freeChildren ' +
    'freeChildNodes renderNodes miniItems miniById containerSizes scrollOffsets isExpanded rectOf draggingId ' +
    'nodeDrag laneSnapGuides snap snapFreeLane onNodeDown shiftNodeTree reparentAfterDrop ensureLaneFitsChild ' +
    'drawerId drawerNode onDrawerMoveOut moveOut ctxMenu ctxNode ctxAct ' +
    'findFreeContainerAt createPlacedNode newNodeSize addNodeAt miniLayerRects miniPlacement moveMiniTo ' +
    'laneChildBounds startResize resizing resizeSmooth moveBetweenLayers ' +
    'embeddedText unplaced initialPosition arrangeLaneChildren addSiblingLane savePosition').split(' ')
  const messages = [], revealed = []
  let gesture
  work.canvasPrefs = { scopeId: null, expanded: ['outer', 'inner', 'child'], snap: false }
  const env = { ...scope, work, computed, ref, reactive, effSize, freeSpotFor, relayoutAll, containerAvoidance,
    window: { $msg: { success: msg => messages.push(msg) } }, setTimeout: noop, closeFloaters: noop,
    revealNode: id => revealed.push(id), viewMulti: ref(false), flowMode: ref('idle'), zoom: ref(1),
    selectedEdgeKey: ref(null), flashIds: new Set(), nextTick: noop, setExpanded: noop,
    PALETTE: ['green', 'blue'], branchColor: () => 'green', labelOf: n => n.title,
    pointerGesture: (_, move, end) => { gesture = { move, end } } }
  const text = parse(read('components/OutlineCanvas.vue')).descriptor.scriptSetup.content
  const canvas = isolate(text, names, env)
  function drag(n, dx, dy, preview = noop, dir = null) {
    const start = { button: 0, target: { closest: noop }, stopPropagation: noop, preventDefault: noop, clientX: 0, clientY: 0 }
    if (dir) canvas.startResize(start, n, dir)
    else canvas.onNodeDown(start, n)
    const e = { clientX: dx, clientY: dy }
    gesture.move(e)
    preview()
    gesture.end(e, true)
  }
  return { ...canvas, messages, revealed, drag }
}

for (const entry of ['抽屉', '右键']) {
  test('原版' + entry + '移出仅到父容器的上一层，失败不跳转或提示成功', () => {
    const { work, get, ui } = fixture()
    const c = original(work)
    const move = () => {
      if (entry === '抽屉') {
        c.drawerId.value = 'child'
        c.onDrawerMoveOut()
      } else {
        c.ctxMenu.value = { nodeId: 'child' }
        c.ctxAct('moveout')
      }
    }
    move()
    assert.equal(get('child').parentId, 'outer')
    assert.deepEqual(c.revealed, ['child'])
    ui.readMode = true
    move()
    assert.equal(get('child').parentId, 'outer')
    assert.equal(c.messages.length, 1)
    assert.equal(c.revealed.length, 1)
  })
}

test('原版在当前层累加新框位置，进入框后使用本层坐标', () => {
  const { work, get, writes } = fixture()
  const c = original(work)
  assert.deepEqual(c.posOf(get('leaf')), { x: 630, y: -42 })
  work.canvasPrefs.scopeId = 'outer'
  assert.deepEqual(c.posOf(get('leaf')), { x: -70, y: 158 })
  work.canvasPrefs.scopeId = 'child'
  assert.deepEqual(c.posOf(get('leaf')), { x: 5, y: 8 })
  assert.equal(writes.length, 0)
})

test('原版拖框、键移、解散只加一次位移，不写局部子树', () => {
  const { work, get } = fixture()
  const c = original(work)
  const children = copy(work.olnodes.slice(1))
  c.drag(get('outer'), 60, -30)
  c.shiftNodeTree('outer', 8, 0)
  assert.deepEqual(work.olnodes.slice(1), children)
  assert.equal(work.olnodeDissolve('outer'), true)
  assert.deepEqual(c.posOf(get('inner')), { x: 648, y: -140 })
  assert.deepEqual(c.posOf(get('leaf')), { x: 698, y: -72 })
})

const member = (extra = {}) => ({ rowId: null, colId: null, areaId: null, manualAxes: [], ...extra })
const band = (id, scopeId) => ({ id, scopeId, axis: 'row', areaId: null, title: id,
  subtitle: '', rect: { x: 10, y: 20, w: 400, h: 200 }, style: {} })
function scene() {
  const rows = nested()
  rows[2].outlineOrigin = { frameId: 'inner', dx: -5, dy: 12,
    previous: { frameId: 'outer', dx: 10, dy: -9, previous: null } }
  const layout = {
    ...board.emptyBoard('w'), revision: 3,
    bands: [band('in', 'inner'), band('out', 'outer'), band('root', null)],
    areas: [{ id: 'a', scopeId: 'outer', title: '卷', parentAreaId: null, inset: { left: 0, right: 0, top: 0, bottom: 0 } }],
    members: {
      child: member({ rowId: 'in', extra: 42, saved: member({ rowId: 'out', colId: 'deleted',
        areaId: 'a', manualAxes: ['row', 'col'], saved: member({ rowId: 'root', manualAxes: ['col'] }) }) }),
      inner: member({ rowId: 'out' })
    }
  }
  return { rows, layout }
}

test('单项计划只消耗一层来源和归属，原框、栏、其他节点不动', () => {
  const { rows, layout } = scene()
  const before = structuredClone({ rows, layout })
  const change = grouping.planMoveUpOne(rows, 'child', { workId: 'w', now: 20, board: layout })
  assert.ok(change)
  assert.deepEqual({ rows, layout }, before)
  assert.deepEqual(change.nodePatch, [{ id: 'child', parentId: 'outer', canvasX: -80, canvasY: 162,
    outlineOrigin: rows[2].outlineOrigin.previous }])
  const child = member({ rowId: 'out', areaId: 'a', manualAxes: ['row'], extra: 42,
    saved: member({ rowId: 'root', manualAxes: ['col'] }) })
  assert.deepEqual(change.board, { ...layout, members: { inner: layout.members.inner, child } })
})

test('Store 连续提升两次，每次可单独撤销和重做，保留真实端点、手工路径和孙层', () => {
  const { rows, layout } = scene()
  const { work, get } = fixture(rows, layout)
  const before = copy(rows)
  assert.equal(work.olnodeMoveUpOne('child'), true)
  const once = copy(work.olnodes), boardOnce = copy(work.olBoard)
  assert.equal(work.olUndo.length, 1)
  assert.deepEqual(once[2], { ...before[2], canvasX: -80, canvasY: 162, parentId: 'outer',
    outlineOrigin: before[2].outlineOrigin.previous })
  assert.equal(work.olnodeMoveUpOne('child'), true)
  assert.deepEqual(get('child'), { ...before[2], parentId: null, canvasX: 630, canvasY: -47, outlineOrigin: null })
  assert.deepEqual(work.olBoard.members.child, member({ rowId: 'root', manualAxes: ['col'], extra: 42 }))
  assert.deepEqual(get('leaf'), before[3])
  assert.equal(work.olUndo.length, 2)
  assert.equal(work.olnodeUndo(), true)
  assert.deepEqual(work.olnodes, once)
  assert.ok(board.sameBoard(boardOnce, work.olBoard))
  assert.equal(work.olnodeUndo(), true)
  assert.deepEqual(work.olnodes, before)
  assert.ok(board.sameBoard(layout, work.olBoard))
  assert.equal(work.olnodeRedo(), true)
  assert.deepEqual(work.olnodes, once)
  assert.ok(board.sameBoard(boardOnce, work.olBoard))
})

test('旧紧凑、自由框及横纵预设的坐标原样提升，不给旧书创建布局', () => {
  for (const preset of ['compact', 'box', 'lane-h', 'lane-v']) {
    const old = node('old', 'outer', 310, 120, { kind: 'container', laneHeader: 'top',
      containerPreset: preset === 'compact' ? 'box' : preset, containerLayout: preset === 'compact' ? 'compact' : 'free' })
    const { work, get } = fixture([node('outer', null, 500, 90, { kind: 'container' }), old, node('n', 'old', 455, -40)])
    const before = copy(old)
    assert.equal(work.olnodeMoveUpOne('n'), true)
    assert.deepEqual(get('old'), before)
    assert.deepEqual([get('n').parentId, get('n').canvasX, get('n').canvasY], ['outer', 455, -40])
    assert.equal(work.olBoard, null)
    assert.equal(work.olnodeUndo(), true)
    assert.equal(get('n').parentId, 'old')
  }
})

test('无目标层、非法落点或拖向后代，拒绝整次换层且不记历史', () => {
  const { work, writes } = fixture()
  const before = history.outlineSnapshot(work)
  for (const [parentId, x] of [[undefined, 10], ['gone', 10], ['child', 10], [null, NaN]]) {
    assert.equal(work.olnodeMoveLevel('inner', { parentId, point: { x, y: 0 } }), false)
  }
  assert.equal(history.outlineSnapshot(work), before)
  assert.equal(writes.length + work.olUndo.length, 0)
})

test('新框内添加相邻旧泳道、拖入迷你卡，按目标层坐标放置', () => {
  const rows = [frame('outer', null, 700, -200), frame('inner', 'outer', 80, 90),
    node('old', null, -1000, 0, { kind: 'container', containerLayout: 'compact' }),
    node('n', 'old', 0, 0)]
  const { work, get } = fixture(rows)
  const c = original(work)
  c.addSiblingLane('inner')
  assert.deepEqual([get('new').parentId, get('new').canvasX, get('new').canvasY], ['outer', 80, 582])
  const { w, h } = c.newNodeSize({ kind: 'event' })
  c.moveMiniTo(get('n'), 'inner', { x: 900 + w / 2, y: 30 + h / 2 })
  assert.deepEqual([get('n').parentId, get('n').canvasX, get('n').canvasY], ['inner', 120, 140])
  assert.deepEqual(c.posOf(get('n')), { x: 900, y: 30 })
})

test('单项移出释放仅属框内的成员，未动成员、孙层和更外层手动空轴不变', () => {
  const { rows, layout } = scene()
  layout.members.child = member({ rowId: 'in', manualAxes: ['row'] })
  layout.members.leaf = member({ manualAxes: ['col'] })
  const { work } = fixture(rows, layout)
  assert.ok(work.olnodeMoveUpOne('child'))
  assert.deepEqual(work.olBoard.members, { inner: layout.members.inner, leaf: layout.members.leaf })
  assert.ok(work.olnodeUndo())
  assert.deepEqual(work.olBoard.members, layout.members)
})

test('先解散外框再移出，跳过已解散来源且不丢原始手动归属', () => {
  const { rows, layout } = scene()
  const { work, get } = fixture(rows, layout)
  assert.ok(work.olnodeDissolve('outer'))
  assert.equal(get('outer').kind, 'note')
  assert.equal(get('child').parentId, 'inner')
  assert.ok(work.olnodeMoveUpOne('child'))
  const child = get('child')
  assert.deepEqual([child.parentId, child.canvasX, child.canvasY, child.outlineOrigin], [null, 630, -47, null])
  assert.deepEqual(work.olBoard.members.child, member({ rowId: 'root', manualAxes: ['col'], extra: 42 }))
  assert.equal(work.olUndo.length, 2)
})

test('新框缺坐标的子卡只按旧网格临时显示，切换层级不写数据', () => {
  const { work, get, writes } = fixture([frame('outer', null, 700, -200), node('n', 'outer', null, null)])
  const c = original(work)
  assert.deepEqual(c.posOf(get('n')), { x: 718, y: -156 })
  work.canvasPrefs.scopeId = 'outer'
  assert.deepEqual(c.posOf(get('n')), { x: 18, y: 44 })
  assert.deepEqual([get('n').canvasX, get('n').canvasY, writes.length], [null, null, 0])
})

test('原版整理新框按局部原点摆放，移动框不改变整理结果', () => {
  const { work, get } = fixture([frame('outer', null, 700, -200), node('n', 'outer', 120, 80)])
  const c = original(work)
  assert.ok(c.arrangeLaneChildren(get('outer')))
  const before = c.posOf(get('n'))
  assert.ok(Number.isFinite(get('n').canvasX) && Number.isFinite(get('n').canvasY))
  assert.ok(before.x >= 700 && before.x < 1460 && before.y >= -200 && before.y < 280)
  c.shiftNodeTree('outer', 60, 70)
  c.arrangeLaneChildren(get('outer'))
  assert.deepEqual(c.posOf(get('n')), { x: before.x + 60, y: before.y + 70 })
})

test('原版拖入两层新框再逐层拖出，外层归属和撤销按层恢复', () => {
  const rows = [frame('outer', null, 700, -200, { freeW: 1800, freeH: 900 }),
    frame('inner', 'outer', 100, 100), node('n', null, 20, 20)]
  const initial = member({ rowId: 'r', manualAxes: ['row'] })
  const { work, get } = fixture(rows, { ...board.emptyBoard('w'), bands: [band('r', null)], members: { n: initial } })
  const c = original(work)
  const stored = () => [get('n').parentId, get('n').canvasX, get('n').canvasY]
  c.drag(get('n'), 900, 0)
  assert.deepEqual(stored(), ['inner', 120, 120])
  c.drag(get('n'), 1000, 0)
  assert.deepEqual(stored(), ['outer', 1220, 220])
  assert.deepEqual(work.olBoard.members.n.saved, initial)
  c.drag(get('n'), -1900, 0)
  assert.deepEqual(stored(), [null, 20, 20])
  assert.deepEqual(work.olBoard.members.n, initial)
  assert.equal(work.olUndo.length, 3)
  assert.ok(work.olnodeUndo())
  assert.deepEqual(stored(), ['outer', 1220, 220])
  assert.deepEqual(work.olBoard.members.n.saved, initial)
})

test('原版拖入锁定的新框时拒绝整次移动', () => {
  const { work, get, ui, writes } = fixture([frame('outer', null, 700, -200), node('n', null, 20, -80)])
  const c = original(work)
  const before = history.outlineSnapshot(work)
  ui.lock = 'outer'
  c.drag(get('n'), 780, 0)
  assert.equal(history.outlineSnapshot(work), before)
  assert.equal(writes.length + work.olUndo.length + c.messages.length, 0)
})

test('原版在新框放置和双击创建均只存局部坐标，解散后落点不漂移', () => {
  for (const mode of ['place', 'dblclick']) {
    const { work, get } = fixture([frame('outer', null, 700, -200)])
    const c = original(work)
    const { w, h } = c.newNodeSize({ kind: 'event' })
    if (mode === 'place') c.createPlacedNode({ kind: 'event' }, { x: 780, y: -80, w, h })
    else c.addNodeAt('event', { x: 780 + w / 2, y: -80 + h / 2 })
    assert.deepEqual([get('new').parentId, get('new').canvasX, get('new').canvasY], ['outer', 80, 120])
    assert.deepEqual(c.posOf(get('new')), { x: 780, y: -80 })
    assert.ok(work.olnodeDissolve('outer'))
    assert.deepEqual(c.posOf(get('new')), { x: 780, y: -80 })
  }
})

test('原版从左上角缩放框内卡片，松开后不重复加上框位置', () => {
  const { work, get } = fixture([frame('outer', null, 700, -200), node('n', 'outer', 100, 150)])
  const c = original(work)
  c.drag(get('n'), -30, -25, noop, 'nw')
  assert.deepEqual([get('n').canvasX, get('n').canvasY], [70, 125])
  assert.deepEqual(c.posOf(get('n')), { x: 770, y: -75 })
})

test('原版拖入新框再移出，框不漂移，恢复原有手动分栏', () => {
  const rows = [frame('outer', null, 700, -200), node('n', null, 20, -80, { sortOrder: 1000 })]
  const originalMember = member({ rowId: 'r', manualAxes: ['row'] })
  const layout = { ...board.emptyBoard('w'), bands: [band('r', null)], members: { n: originalMember } }
  const { work, get } = fixture(rows, layout)
  const c = original(work)
  c.drag(get('n'), 780, 0)
  assert.deepEqual(c.posOf(get('outer')), { x: 700, y: -200 })
  assert.deepEqual([get('n').parentId, get('n').canvasX, get('n').canvasY], ['outer', 100, 120])
  assert.equal(work.olUndo.length, 1)
  assert.ok(work.olnodeMoveUpOne('n'))
  assert.deepEqual([get('n').parentId, get('n').canvasX, get('n').canvasY], [null, 800, -80])
  assert.deepEqual(work.olBoard.members.n, originalMember)
})

test('原版展开和拖动预览用同一层几何，嵌套紧凑卡也跟随框移动', () => {
  const rows = nested()
  Object.assign(rows[2], { outlineFrame: false, containerLayout: 'compact' })
  const open = new Set(['outer', 'inner', 'child'])
  const before = scope.buildLayerLayout(rows, null, open)
  const drag = scope.buildLayerLayout(rows, null, open, {
    posOf: n => n.id === 'outer' ? { x: 640, y: -120 } : null
  })
  assert.deepEqual(before.freeById.get('child').pos, { x: 625, y: -50 })
  assert.deepEqual(drag.freeById.get('child').pos, { x: 565, y: 30 })
  assert.equal(drag.mini.byId.get('leaf').rect.x, 581)
  assert.equal(drag.mini.byId.get('leaf').rect.y, 170)
})

test('原版拖旧泳道仍带动旧坐标，遇到新框只移外壳', () => {
  const rows = nested()
  Object.assign(rows[0], { outlineFrame: false, containerPreset: 'lane-v' })
  const { work, get } = fixture(rows)
  const c = original(work)
  c.drag(get('outer'), 30, -45)
  assert.deepEqual(c.posOf(get('inner')), { x: -90, y: 45 })
  assert.deepEqual([get('child').canvasX, get('child').canvasY], [45, 60])
  assert.deepEqual(c.posOf(get('child')), { x: -45, y: 105 })
  assert.equal(get('outer').containerPreset, 'lane-v')
})

test('原版拖内框按显示坐标预览，落盘仍为局部，子项只跟随一次', () => {
  const { work, get } = fixture()
  const c = original(work)
  c.drag(get('inner'), -50, 20, () => {
    assert.deepEqual(c.posOf(get('inner')), { x: 530, y: -90 })
    assert.deepEqual(c.posOf(get('leaf')), { x: 580, y: -22 })
  })
  assert.deepEqual([get('inner').canvasX, get('inner').canvasY], [-170, 110])
  assert.deepEqual(c.posOf(get('leaf')), { x: 580, y: -22 })
  assert.equal(work.olUndo.length, 1)
})

test('根层、失效层级、跨作品、非法坐标、只读及拆窗锁拒绝且不写入历史', () => {
  for (const change of [
    f => { f.get('child').parentId = null }, f => { f.get('child').deletedAt = 1 },
    f => { f.get('inner').deletedAt = 1 }, f => { f.get('inner').kind = 'note' },
    f => { f.get('inner').parentId = 'gone' }, f => { f.get('outer').parentId = 'child' },
    f => { f.get('inner').workId = 'foreign' }, f => { f.get('child').canvasX = Infinity },
    f => { f.ui.lock = 'child' }, f => { f.ui.lock = 'inner' }, f => { f.ui.lock = 'outer' },
    f => { f.ui.readMode = true }, f => { f.ui.autosave.restoring = true },
    f => { f.work.olBoardReadOnly = true }, f => { f.work.aiApplying = true }
  ]) {
    const f = fixture()
    change(f)
    const before = history.outlineSnapshot(f.work)
    assert.equal(f.work.olnodeMoveUpOne('child'), false, String(change))
    assert.equal(history.outlineSnapshot(f.work), before)
    assert.equal(f.work.olUndo.length + f.writes.length, 0)
  }
})

test('原版挂载带旧文本框与缺失坐标的容器时只读，原文和位置不变',()=>{
  const old=node('old',null,null,null,{kind:'container',textboxes:[{text:'原文'}]})
  const {work,writes}=fixture([old])
  const c=original(work), initial=copy(work.olnodes)
  const source=parse(read('components/OutlineCanvas.vue')).descriptor.scriptSetup.content
  const hook=babelParse(source,{ sourceType:'module' }).program.body.find(s=>s.expression?.callee?.name==='onMounted')
  const env={...c, work, ai:{loaded:true}, onMounted:fn=>fn(), migrateSides:noop,
    window:{addEventListener:noop},onKey:noop,onWinDown:noop,nextTick:noop,setInterval:noop,juncFlashTimer:0}
  new Function(...Object.keys(env), source.slice(hook.start,hook.end))(...Object.values(env))
  assert.deepEqual(copy(work.olnodes),initial)
  assert.equal(writes.length,0)
  assert.ok(c.posOf(work.olnodes[0]))
  work.canvasPrefs.scopeId='old'
  assert.equal(c.embeddedText.value[0].text,'原文')
})

test('幻流拖旧容器只带动新框外壳，松手沿用预览显示的目标格',()=>{
  const nodes=nested()
  Object.assign(nodes[0],{outlineFrame:false,containerPreset:'lane-v'})
  const {work,get}=fixture(nodes)
  const before=copy(get('child')), host=get('outer')
  let gesture, preview, saved
  const offsets=new Map([[host.id,{dx:70,dy:0}]])
  const dragPos=new Map(),frozenOffsets=ref(null)
  const board={}
  const env={work, live:ref(work.olnodes), translationGroup:scope.translationGroup,
    rawPosition:n=>({x:n.canvasX,y:n.canvasY}),isMiniBox:n=>n.containerPreset==='box',
    scopeId:ref(null),reading:ref(true),features:ref({containers:true}),canMoveCard:()=>true,
    boardPreview:ref(null),viewMulti:ref(false),dragPos,draggingId:ref(null),frozenOffsets,
    selectedEdgeKey:ref(null),flowMode:ref('idle'),editText:ref(null),closeFloaters:noop,zoom:ref(1),
    layerLayout:ref({offsets}),snap:n=>n,settleDrag:p=>p,snapGuides:ref([]),
    arrange:{magnetic:()=>((dx,dy)=>({dx,dy}))},
    rectOf:n=>({...dragPos.get(n.id),x:(dragPos.get(n.id)?.x??n.canvasX)+(frozenOffsets.value?70:0),w:182,h:92}),
    boardData:{current:{value:board}},composition:{
      previewDrop:(n,rect)=>{if(n)preview=rect},membership:(n,rect)=>{saved=rect;return board}
    },pointerGesture:(_,move,up)=>{gesture={move,up}}}
  const src=parse(read('components/skins/latent/outline/OutlineCanvas.vue')).descriptor.scriptSetup.content
  const c=isolate(src,['onNodeDown'],env)
  c.onNodeDown({button:0,target:{closest:noop},stopPropagation:noop,clientX:0,clientY:0},host)
  gesture.move({clientX:30,clientY:-45})
  gesture.up({},true)
  assert.deepEqual(copy(get('child')),before)
  assert.deepEqual([get('inner').canvasX,get('inner').canvasY],[-90,45])
  assert.deepEqual(saved,preview)
})
