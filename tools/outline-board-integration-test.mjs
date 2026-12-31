import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computed, nextTick, reactive, ref, shallowRef } from 'vue'
import { planBoardChange } from '../src/services/outline-board.js'
import { planDissolve } from '../src/services/outline-grouping.js'
import {
  useBoardData,
  useBoardRows,
  useOutlineBoard
} from '../src/components/skins/latent/outline/useOutlineBoard.js'
import { addBand, previewBandTransform, releaseBand } from '../src/components/skins/latent/outline/outline-bands.js'
import { buildLayerLayout, projectRelations } from '../src/components/skins/latent/outline/outline-scope.js'
import { flattenRelations } from '../src/components/skins/latent/outline/canvas-relations.js'

const copy = (v) => JSON.parse(JSON.stringify(v))
function scene(t, features = { containers: true, bands: true, areas: true }) {
  const calls = []
  const previous = globalThis.window
  globalThis.window = { $msg: { success: () => {}, warning: (m) => calls.push(m) } }
  t.after(() => {
    if (previous) globalThis.window = previous
    else delete globalThis.window
  })
  const story = ['启程', '伏击', '回乡'].map((title, i) => ({
    id: 'n' + i,
    workId: 'w',
    kind: 'event',
    title,
    parentId: null,
    canvasX: 150 + i * 260,
    canvasY: 100,
    sortOrder: i,
    text: '正文',
    html: '<b>正文</b>',
    chapter: '序',
    rels: i === 2 ? [] : [{ id: 'r' + i, kind: '伏笔', toId: 'n' + (i + 1) }]
  }))
  const work = reactive({
    work: { id: 'w' },
    nodes: copy(story),
    canvasPrefs: {},
    olBoard: null,
    liveOlnodes() {
      return this.nodes.filter((n) => !n.deletedAt)
    },
    saveCanvasPrefs() {},
    olnodeApplyBoard(board, nodePatch, opts) {
      const plan = planBoardChange(
        { board: this.olBoard, workId: 'w', nodes: this.nodes },
        { board, nodePatch }
      )
      if (!plan) return false
      const next = new Map(this.nodes.map((n) => [n.id, n]))
      for (const n of plan.nodePatch) next.set(n.id, n)
      this.nodes = [...next.values()]
      this.olBoard = plan.board
      calls.push(opts?.recordUndo === false ? 'merge' : 'write')
      return true
    },
    olnodeDissolvePlan: () => ({ keepNote: false }),
    olnodeDissolve(id) {
      const plan = planDissolve(this.nodes, id, {
        board: this.olBoard,
        workId: 'w',
        keepNote: false,
        now: Date.now()
      })
      return this.olnodeApplyBoard(plan.board, plan.nodePatch)
    }
  })
  const preview = shallowRef(null),
    scopeId = ref(null),
    activeMiniId = ref(null),
    reading = ref(true)
  const live = useBoardRows(work, preview)
  const expanded = reactive(new Set())
  const layout = computed(() =>
    buildLayerLayout(live.value, scopeId.value, expanded, { reading: true, miniViews: {} })
  )
  function rectOf(n) {
    return { x: n.canvasX, y: n.canvasY, w: n.w || 180, h: n.h || 110 }
  }
  const data = useBoardData(work, reading, scopeId, layout, live, rectOf, preview)
  let gesture,
    serial = 0
  const picked = reactive(new Set()),
    viewMulti = ref(false)
  const c = useOutlineBoard({
    features: ref(features),
    work,
    reading,
    scopeId,
    activeMiniId,
    preview,
    live,
    data,
    picked,
    viewMulti,
    canvasPt: (p) => p,
    pointerGesture: (e, update, end, cancel) => {
      gesture = { update, end, cancel }
    },
    isBusy: () => false,
    resetSelection() {
      picked.clear()
      viewMulti.value = false
    },
    setExpanded: (id) => expanded.add(id),
    miniViewport: () => ({ x: 120, y: 60, w: 500, h: 200 }),
    miniLocalPoint: (id, p) => ({ x: p.x - 120, y: p.y - 60 }),
    fitMini() {},
    name: (n) => calls.push('name ' + n.id),
    uid: () => 'box' + ++serial
  })
  const snapshot = () => ({ board: data.board.value, cards: data.cards.value, scopeId: null })
  c.bandRef.value = {
    create(axis, rect) {
      c.commit({ board: addBand(snapshot(), axis, rect, axis) })
    }
  }
  function drag(mode, x, y, x2, y2, source) {
    c.begin(mode, source)
    assert.equal(c.drawDown({ button: 0, x, y, preventDefault() {}, stopPropagation() {} }), true)
    gesture.update({ x: x2, y: y2 })
    return gesture
  }
  return {
    story,
    work,
    data,
    c,
    live,
    preview,
    calls,
    drag,
    scopeId,
    snapshot,
    activeMiniId,
    picked,
    viewMulti
  }
}

test('反向画框保留尺寸与内部相对位置，解散后正文、关联和坐标不变', async (t) => {
  const { work, c, drag, calls, story } = scene(t)
  const g = drag('container', 620, 272, 120, 50)
  assert.deepEqual(c.pick.value.nodeIds, ['n0', 'n1'])
  assert.deepEqual(calls, [])
  g.end({}, true)
  await nextTick()
  assert.deepEqual(calls, ['write', 'name box1'])
  const box = work.nodes.at(-1)
  assert.deepEqual([box.canvasX, box.canvasY, box.w, box.h], [120, 50, 500, 222])
  assert.equal(work.nodes[0].canvasX, 30)
  c.dissolve()
  for (const [i, node] of work.liveOlnodes().entries()) {
    for (const k of ['id', 'canvasX', 'canvasY', 'html', 'chapter', 'rels', 'parentId'])
      assert.deepEqual(node[k], story[i][k])
  }
})

test('横纵栏预览不改原稿，交点与区域只投影真实伏笔，定位子项同时揭开两层', async (t) => {
  const { work, c, drag, calls, story, snapshot, data, live } = scene(t)
  drag('row', 0, 60, 630, 260).end({}, true)
  drag('col', 120, 0, 361, 300).end({}, true)
  assert.equal(data.board.value.members.n0.colId, 'col')
  const delta = previewBandTransform(snapshot(), { bandId: 'row', dx: 24, dy: -13 })
  c.previewChange(delta)
  assert.equal(data.cards.value[0].x, 174)
  assert.equal(work.nodes[0].canvasX, 150)
  assert.ok(c.commit(delta))
  c.foldBand('row')
  c.foldBand('col')
  assert.equal(data.scene.value.hidden.size, 2)
  const g = drag('container', -20, -30, 663, 334)
  assert.equal(c.pick.value.kind, 'area')
  assert.equal(c.pick.value.bandIds.length, 2)
  g.end({}, true)
  await nextTick()
  assert.deepEqual(calls, ['write', 'write', 'write', 'write'])
  c.foldArea(work.olBoard.areas[0].id)
  const s = data.scene.value
  assert.equal(s.proxies.size, 1)
  const lines = projectRelations(flattenRelations(live.value), s.nodes, null, s)
  assert.equal(lines.groups.length, 1)
  assert.equal(lines.groups[0].to, 'n2')
  c.reveal('n0')
  assert.equal(data.scene.value.hidden.size, 0)
  assert.deepEqual(
    work.nodes.map((n) => n.rels),
    story.map((n) => n.rels)
  )
  assert.equal(work.nodes[0].canvasX, 174)
  assert.equal(work.nodes[2].canvasX, 670)
})

test('按可见窄栏画框打包和适应，单折叠线只连真实事件，展开还原', (t) => {
  const { work, c, drag, story, data, live } = scene(t)
  drag('row', 0, 60, 630, 460).end({}, true)
  c.foldBand('row')
  const g = drag('container', -10, 50, 640, 116)
  assert.deepEqual(c.pick.value.bandIds, ['row'])
  assert.deepEqual(c.pick.value.nodeIds, ['n0', 'n1'])
  g.end({}, true)
  assert.equal(Math.max(...data.bounds.value.map((b) => b.y + b.h)), 116)
  assert.equal(data.areas.value.areas[0].counts.nodes, 2)
  const s = data.scene.value
  const { groups } = projectRelations(flattenRelations(live.value), s.nodes, null, s)
  assert.deepEqual(groups.map((g) => [g.from, g.to, g.relations[0].rel.id]), [
    [s.hidden.get('n0'), s.hidden.get('n1'), 'r0'],
    [s.hidden.get('n1'), 'n2', 'r1']
  ])
  c.foldBand('row')
  assert.equal(data.scene.value.hidden.size, 0)
  assert.equal(data.areas.value.areas[0].box.h, 400)
  assert.deepEqual(work.nodes, story)
})

test('多选框中栏后点选、取消散卡，Ctrl+G 跟随当前选择，按原归属打包', (t) => {
  const { work, c, drag, story, picked, viewMulti, calls } = scene(t)
  drag('row', 0, 60, 630, 260).end({}, true)
  viewMulti.value = true
  c.multi({ x: 0, y: 60, w: 630, h: 200 })
  picked.add('n2')
  assert.deepEqual(c.pick.value.nodeIds, ['n0', 'n1', 'n2'])
  picked.delete('n2')
  assert.deepEqual(c.pick.value.nodeIds, ['n0', 'n1'])
  picked.add('n2')
  c.groupSelected()
  const { areas, bands, members } = work.olBoard
  assert.equal(areas.length, 1)
  assert.equal(bands[0].areaId, areas[0].id)
  assert.equal(members.n2.areaId, areas[0].id)
  assert.equal(members.n0.rowId, 'row')
  assert.equal(members.n2.rowId, null)
  assert.deepEqual(work.nodes, story)
  assert.deepEqual(calls, ['write', 'write'])
  assert.equal(c.pick.value, null)
})

test('栏头开启多选，追加框选不丢已选栏；取消栏头只移除随栏成员', (t) => {
  const { c, work, drag, picked, viewMulti, calls } = scene(t)
  drag('row', 0, 60, 630, 260).end({}, true)
  drag('col', 120, 0, 361, 300).end({}, true)
  c.toggleBand('row')
  assert.equal(viewMulti.value, true)
  picked.add('n2')
  const previous = c.multiPick.value
  c.multi({ x: 120, y: 0, w: 241, h: 300 }, previous)
  assert.deepEqual(c.pick.value.bandIds, ['row', 'col'])
  assert.deepEqual(c.pick.value.nodeIds, ['n0', 'n1', 'n2'])
  c.toggleBand('row')
  assert.deepEqual(c.pick.value.nodeIds, ['n0', 'n2'])
  c.toggleBand('col')
  assert.equal(c.pick.value, null)
  assert.deepEqual([...picked], ['n2'])
  c.toggleBand('col')
  c.groupSelected()
  assert.equal(work.olBoard.members.n1.areaId, null)
  assert.equal(work.olBoard.members.n0.rowId, 'row')
  assert.equal(work.olBoard.members.n0.colId, 'col')
  assert.equal(work.olBoard.members.n2.areaId, work.olBoard.areas[0].id)
  assert.deepEqual(calls, ['write', 'write', 'write'])
})

test('先点散卡再点折叠栏头，打包保留双轴归属，闭合区域不残留另一轴的标记', (t) => {
  const { c, work, drag, data, story } = scene(t)
  drag('row', 0, 60, 630, 260).end({}, true)
  drag('col', 120, 0, 361, 300).end({}, true)
  c.foldBand('col')
  work.selOlnodeId = 'n2'
  c.toggleBand('col')
  assert.deepEqual(new Set(c.pick.value.nodeIds), new Set(['n0', 'n2']))
  c.groupSelected()
  const area = work.olBoard.areas[0].id
  assert.equal(work.olBoard.members.n0.areaId, area)
  assert.equal(work.olBoard.members.n2.areaId, area)
  assert.equal(work.olBoard.members.n1.areaId, null)
  c.foldArea(area)
  c.foldBand('row')
  assert.deepEqual([...data.cells.value.hiddenIds], ['n1'])
  assert.equal(data.scene.value.proxies.size, 2)
  assert.deepEqual(work.nodes, story)
})

test('右键删除已选栏后，仍能点选其他栏头并打包', (t) => {
  const { c, work, drag } = scene(t)
  drag('row', 0, 60, 630, 260).end({}, true)
  drag('col', 120, 0, 361, 300).end({}, true)
  c.toggleBand('row')
  c.commit({ board: releaseBand(work.olBoard, 'row') })
  c.toggleBand('col')
  assert.deepEqual(c.pick.value?.bandIds, ['col'])
  c.groupSelected()
  assert.equal(work.olBoard.areas.length, 1)
})

test('卡片拖动只高亮当前层可见命中格，移出、Alt、取消或切层即清除', (t) => {
  const { c, work, drag, data, calls, scopeId } = scene(t)
  drag('row', 0, 60, 630, 260).end({}, true)
  drag('col', 120, 0, 361, 300).end({}, true)
  const n = work.nodes[2], r = data.cards.value[0]
  c.previewDrop(n, r)
  assert.deepEqual(c.dropZone.value, { x: 120, y: 60, w: 241, h: 200 })
  const target = c.membership(n, r)
  assert.deepEqual([target.members.n2.rowId, target.members.n2.colId], ['row', 'col'])
  c.previewDrop(n, { ...r, x: 410 })
  assert.deepEqual(c.dropZone.value, { x: 0, y: 60, w: 630, h: 200 })
  c.previewDrop(n, data.cards.value[2])
  assert.equal(c.dropZone.value, null)
  c.previewDrop(n, r, true)
  assert.equal(c.dropZone.value, null)
  assert.equal(c.membership(n, r, true), work.olBoard)
  c.foldBand('row')
  c.previewDrop(n, r)
  assert.deepEqual(c.dropZone.value, { x: 120, y: 0, w: 241, h: 300 })
  c.previewDrop()
  assert.equal(c.dropZone.value, null)
  c.previewDrop(n, r)
  scopeId.value = 'other'
  assert.equal(c.dropZone.value, null)
  assert.equal(work.olBoard.members.n2, undefined)
  assert.deepEqual(calls, ['write', 'write'])
})

test('小画布内起笔限定边界，外层取消、换层及保存期间的旧预览均不可提交', async (t) => {
  const { work, c, drag, activeMiniId, calls, scopeId } = scene(t)
  drag('container', 80, 40, 601, 300).cancel()
  assert.equal(c.box.value, null)
  drag('container', 80, 40, 601, 300).end({}, true)
  await nextTick()
  activeMiniId.value = 'box1'
  const g = drag('container', 130, 70, 1200, 540)
  assert.equal(c.pick.value.scopeId, 'box1')
  assert.deepEqual(c.pick.value.rect, { x: 10, y: 10, w: 490, h: 190 })
  g.end({}, true)
  assert.equal(work.nodes.at(-1).parentId, 'box1')
  await nextTick()
  const old = drag('row', 0, 0, 600, 130)
  scopeId.value = 'box1'
  old.end({}, true)
  assert.equal(c.tool.value, '')
  assert.deepEqual(calls, ['write', 'name box1', 'write', 'name box2'])
})
test('只开放普通容器时，分栏工具和布局写入同时关闭', (t) => {
  const { c, calls, snapshot } = scene(t, { containers: true, bands: false, areas: false })
  c.begin('row')
  assert.equal(c.tool.value, '')
  const board = addBand(snapshot(), 'row', { x: 0, y: 0, w: 400, h: 230 }, 'r')
  assert.equal(c.commit({ board }), false)
  assert.ok(!calls.includes('write'))
})
test('把外层卡片拖进已缩放的容器，以内部坐标落位并保留原分栏', (t) => {
  const { work, c, drag } = scene(t)
  drag('row', 0, 0, 1010, 300).end({}, true)
  drag('container', 100, 40, 590, 300).end({}, true)
  const box = work.nodes.at(-1)
  const card = work.nodes.find((n) => n.id === 'n2')
  c.dropInside(card, box, { x: 150, y: 80, w: 180, h: 110 })
  const moved = work.nodes.find((n) => n.id === 'n2')
  assert.equal(moved.parentId, box.id)
  assert.equal(moved.canvasX, 30)
  assert.equal(moved.canvasY, 20)
  assert.equal(work.olBoard.members.n2.saved.rowId, 'row')
  assert.ok(!work.olBoard.members.n2.rowId)
})

test('新建容器并连接先画框，取消不留空节点或分叉，创建后与真实关系共用一次提交', async (t) => {
  const { work, drag, calls } = scene(t)
  const source = { ownerId: 'n0', relId: 'r0', t: 0.4 }
  drag('container', 100, 370, 440, 602, source).cancel()
  assert.equal(work.nodes.length, 3)
  assert.equal(work.nodes[0].rels[0].junctions, undefined)
  drag('container', 100, 370, 440, 602, source).end({}, true)
  await nextTick()
  assert.deepEqual(calls, ['write', 'name box1'])
  const rel = work.nodes[0].rels[0]
  assert.equal(rel._out[0].toId, 'box1')
  assert.equal(rel._out[0].fromJunction.junctionId, rel.junctions[0].id)
  assert.deepEqual([work.nodes[3].w, work.nodes[3].h], [340, 232])
})
