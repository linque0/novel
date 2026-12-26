// 仅调用无副作用的布局与展示函数，不导入应用、Store 或数据库。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildLayerLayout, collapseContainers, fitOutlineView,
  outlineRelationCounts, outlineToolPosition, outlineZoomDetail, projectRelations
} from '../src/components/skins/latent/outline/outline-scope.js'

const viewport = Object.freeze({ width: 820, height: 510 })
const tools = Object.freeze({ width: 210, height: 38 })
const node = Object.freeze({ x: -90, y: -40, w: 200, h: 100 })
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≠ ${expected}`)

test('收起只影响当前层，恢复展开后保留自由容器、紧凑卡的手动尺寸与关系', () => {
  const rows = Object.freeze([
    { id: 'outer', kind: 'container', containerLayout: 'free', containerPreset: 'box', freeW: 752, freeH: 512, collapsedW: 312, collapsedH: 191, canvasX: -600, canvasY: 20 },
    { id: 'inner', kind: 'container', containerLayout: 'compact', parentId: 'outer', w: 382, h: 323, manualW: true, manualH: true, canvasX: -550, canvasY: 180 },
    { id: 'inside', kind: 'event', parentId: 'inner', canvasX: -490, canvasY: 260 },
    { id: 'end', kind: 'event', canvasX: 480, canvasY: 260 }
  ].map(Object.freeze))
  const expanded = Object.freeze(['outer', 'inner'])
  const entries = [{ owner: rows[2], rel: { id: 'r', kind: '伏笔', toId: 'end' } }]
  const before = buildLayerLayout(rows, null, new Set(expanded))
  const reduced = collapseContainers(before.layer, expanded)
  assert.deepEqual(reduced, ['inner'])
  assert.deepEqual(collapseContainers(before.layer, reduced), reduced)
  assert.deepEqual(collapseContainers([rows[1]], expanded), ['outer'])
  assert.deepEqual(collapseContainers(rows, expanded), [])
  const closed = buildLayerLayout(rows, null, new Set(reduced))
  assert.deepEqual(closed.sizes.get('outer'), { w: 236, h: 82 })
  assert.equal(closed.visibleIds.has('inside'), false)
  assert.equal(projectRelations(entries, rows, null, closed).groups[0].from, 'outer')
  const restored = buildLayerLayout(rows, null, new Set([...reduced, 'outer']))
  assert.deepEqual(restored.sizes.get('outer'), { w: 752, h: 512 })
  assert.deepEqual(restored.sizes.get('inner'), { w: 382, h: 323 })
  assert.deepEqual(restored, before)
  assert.equal(projectRelations(entries, rows, null, restored).groups[0].from, 'inside')
})

test('未标形态的旧泳道和纵分栏收起后仍能按手动尺寸展开', () => {
  const lanes = Object.freeze([
    Object.freeze({ id: 'h', kind: 'container', containerLayout: 'free', w: 956, h: 332, manualW: true, manualH: true }),
    Object.freeze({ id: 'v', kind: 'container', containerLayout: 'free', containerPreset: 'lane-v', canvasX: 1050, freeW: 438, freeH: 725 })
  ])
  const expanded = Object.freeze(['h', 'v'])
  const folded = buildLayerLayout(lanes, null, new Set(collapseContainers(lanes, expanded)))
  for (const lane of lanes) assert.deepEqual(folded.sizes.get(lane.id), { w: 236, h: 82 })
  const open = buildLayerLayout(lanes, null, new Set(expanded))
  assert.deepEqual(open.sizes.get('h'), { w: 956, h: 332 })
  assert.deepEqual(open.sizes.get('v'), { w: 438, h: 725 })
})

test('缩略卡统计双向故事关系，排除指向章节锚点的标记，自环只计一次', () => {
  const nodes = new Map([['a', { id: 'a', kind: 'event' }], ['b', { id: 'b', kind: 'note' }], ['c', { id: 'c', kind: 'anchor' }]])
  const entries = [['a', 'b'], ['b', 'a'], ['a', 'c'], ['c', 'b'], ['b', 'b']]
    .map(([from, toId]) => ({ owner: nodes.get(from), rel: { toId } }))
  const counts = outlineRelationCounts(entries, nodes)
  assert.equal(counts.get('a'), 2)
  assert.equal(counts.get('b'), 3)
  assert.equal(counts.get('c'), 2)
})

test('适应画布只返回视野，负坐标、阅读下限、缩放上下限与空视口', () => {
  const box = Object.freeze({ ...node, w: 1448, h: 600 })
  const view = fitOutlineView(box, viewport.width, viewport.height)
  near(view.zoom, (820 - 56) / box.w)
  assert.equal(fitOutlineView(box, 820, 510, true).zoom, 0.62)
  assert.equal(fitOutlineView(box, 180, 210).zoom, 0.2)
  assert.equal(fitOutlineView(node, 820, 510).zoom, 1.06)
  assert.equal(fitOutlineView(node, 740, 510, true).zoom, 1)
  assert.equal(fitOutlineView(node, 820, 0), null)
  assert.equal(fitOutlineView(node, 0, 510), null)
  near(view.tx + (box.x + box.w / 2) * view.zoom, viewport.width / 2)
  near(view.ty + (box.y + box.h / 2) * view.zoom, viewport.height / 2)
})

for (const zoom of [0.28, 0.35, 0.45, 0.549, 0.55, 0.7, 1, 1.6, 2.2]) {
  test(`${Math.round(zoom * 100)}% · 文字层级和选中工具条使用独立尺寸，平移至边缘仍可见`, () => {
    const detail = outlineZoomDetail(zoom)
    assert.equal(detail.level, zoom < 0.35 ? 'overview' : zoom < 0.55 ? 'medium' : 'full')
    assert.equal(detail.condensed, zoom < 0.55)
    assert.ok(detail.titleSize > detail.metaSize)
    assert.ok(detail.activeLabelScale > detail.labelScale)
    assert.ok(detail.labelScale * zoom * 12 >= 8)
    if (zoom >= .55) assert.ok(detail.titleSize * zoom >= 9)
    const transform = { zoom, tx: 350, ty: 200 }
    const point = outlineToolPosition(node, transform, viewport, tools)
    near(point.left + tools.width / 2, 350 + (node.x + node.w / 2) * zoom)
    near(point.top + tools.height, 200 + node.y * zoom - 10)
    for (const x of [1 - node.w * zoom, 0, 420, 819]) {
      for (const y of [1 - node.h * zoom, 0, 203, 509]) {
        const pan = { zoom, tx: x - node.x * zoom, ty: y - node.y * zoom }
        const { left, top } = outlineToolPosition(node, pan, viewport, tools)
        assert.ok(left >= 6 && left + tools.width <= viewport.width - 6)
        assert.ok(top >= 6 && top + tools.height <= viewport.height - 6)
      }
    }
  })
}

test('顶部翻至下方，滚出紧凑容器或画布的卡片不留下悬浮命令', () => {
  const camera = { zoom: 1, tx: 120, ty: 45 }
  const wrapped = { width: 280, height: 72 }
  const pane = { width: 292, height: 300 }
  assert.deepEqual(outlineToolPosition(node, camera, pane, wrapped), { left: 6, top: 115 })
  const clip = { x: -90, y: 61, w: 200, h: 80 }
  assert.equal(outlineToolPosition(node, camera, pane, wrapped, clip), null)
  assert.equal(outlineToolPosition(node, { ...camera, tx: -200 }, pane, wrapped), null)
  assert.deepEqual(outlineToolPosition(node, camera, pane, wrapped, { ...clip, y: -60 }), { left: 6, top: 75 })
})
