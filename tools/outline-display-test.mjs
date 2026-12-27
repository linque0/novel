import assert from 'node:assert/strict'
import test from 'node:test'
import { buildLayerLayout, packLayer } from '../src/components/skins/latent/outline/outline-scope.js'
import { displayOffsets, planTidy } from '../src/components/skins/latent/outline/outline-display.js'

const rows = [
  { id: 'box', kind: 'container', canvasX: 0, canvasY: 0 },
  {
    id: 'first',
    kind: 'event',
    parentId: 'box',
    canvasX: 11,
    canvasY: 23,
    rels: [{ kind: '伏笔', toId: 'next' }]
  },
  { id: 'second', kind: 'event', parentId: 'box', canvasX: 200, canvasY: 10 },
  { id: 'next', kind: 'event', canvasX: 0, canvasY: 165 },
  { id: 'east', kind: 'event', canvasX: 280, canvasY: 0 },
  { id: 'far', kind: 'event', canvasX: 0, canvasY: 1400 },
  { id: 'pin', kind: 'event', canvasX: 580, canvasY: 190, pin: true }
]
const measure = () => ({ w: 186, h: 116 })
const layout = (expanded) =>
  buildLayerLayout(rows, null, new Set(expanded), { reading: true, leafSize: measure })
test('100 次开合只改变可见位置，不清尺寸、写关系或移动固定和远端卡片', () => {
  const before = structuredClone(rows)
  for (let i = 0; i < 100; i++) {
    const shown = layout(['box'])
    const shifts = shown.offsets
    assert.ok(shifts.get('next').dy >= shown.sizes.get('box').h - 165)
    assert.ok(shifts.get('east').dx >= shown.sizes.get('box').w - 280)
    assert.ok(!shifts.has('pin') && !shifts.has('far'))
    assert.equal(layout([]).offsets.size, 0)
  }
  assert.deepEqual(rows, before)
})
test('临时让位逐级传播，保留已存在的非容器重叠', () => {
  const items = [
    { id: 'a', x: 0, y: 0, w: 180, h: 300, baseW: 180, baseH: 100 },
    { id: 'b', x: 0, y: 120, w: 180, h: 80 },
    { id: 'c', x: 0, y: 220, w: 180, h: 80 },
    { id: 'z', x: 900, y: 120, w: 180, h: 80 }
  ]
  const shifted = displayOffsets(items, new Set(['a']))
  assert.ok(shifted.get('b').dy + 120 >= 300)
  assert.ok(shifted.get('c').dy + 220 >= shifted.get('b').dy + 200)
  assert.equal(shifted.has('z'), false)
  assert.equal(displayOffsets(items, new Set()).size, 0)
})
test('整理预览隔离作用层、选区和固定项，取消时无模型写入', () => {
  const before = structuredClone(rows)
  const plan = planTidy(rows, null, measure, 800, new Set(['box', 'next', 'pin']), packLayer)
  assert.deepEqual([...plan.keys()].sort(), ['box', 'next'])
  assert.deepEqual(rows, before)
})
test('旧稿手调尺寸在开合后原样保留，嵌套内容与让位后的父卡对齐', () => {
  const data = structuredClone(rows)
  Object.assign(data[0], { manualW: true, manualH: true, w: 480, h: 346, collapsedW: 263, collapsedH: 157 })
  Object.assign(data[3], { kind: 'container', w: 321, manualW: true })
  data.push({ id: 'part', kind: 'event', parentId: 'next' })
  const render = (expanded) =>
    buildLayerLayout(data, null, new Set(expanded), { reading: true, leafSize: measure })
  assert.deepEqual(render([]).sizes.get('box'), { w: 263, h: 157 })
  const open = render(['box', 'next'])
  assert.deepEqual(open.sizes.get('box'), { w: 480, h: 346 })
  assert.equal(open.mini.byId.get('part').rect.y, 165 + open.offsets.get('next').dy + 100)
  assert.deepEqual(render([]).sizes.get('box'), { w: 263, h: 157 })
})

test('略高于容器的右邻居仍要让位，固定邻居保留坐标', () => {
  const items = [
    { id: 'box', x: 0, y: 20, w: 460, h: 310, baseW: 252, baseH: 144 },
    { id: 'next', x: 280, y: 0, w: 188, h: 116 }
  ]
  const offsets = displayOffsets(items, new Set(['box']))
  assert.equal(offsets.get('next')?.dx, 196)
  items[1].pin = true
  const anchored = displayOffsets(items, new Set(['box']))
  assert.equal(anchored.has('next'), false)
  assert.ok(anchored.get('box')?.dx <= -180 || anchored.get('box')?.dy >= 96)
})

test('拖动已让位卡片不回跳，反向框选只取同层卡片中心', async () => {
  const { settleDrag, marqueeSelection } = await import(
    '../src/components/skins/latent/outline/outline-display.js'
  )
  // 滑出让位范围的一半时，自动偏移会随原坐标变化。不能再扣一次剩余偏移。
  assert.deepEqual(settleDrag({ x: 380, y: 0 }, { dx: 196, dy: 0 }, { dx: 96, dy: 0 }), { x: 576, y: 0 })
  assert.deepEqual(settleDrag({ x: 480, y: 0 }, { dx: 196, dy: 0 }, null), { x: 676, y: 0 })
  assert.deepEqual(settleDrag({ x: 280, y: 15 }, { dx: 196, dy: 0 }, { dx: 196, dy: 0 }), { x: 280, y: 15 })
  const selection = marqueeSelection(
    [
      { id: 'a', x: 0, y: 0, w: 100, h: 100 },
      { id: 'b', x: 45, y: 30, w: 100, h: 100 }
    ],
    { x: 60, y: 55 },
    { x: -10, y: -5 }
  )
  assert.deepEqual(selection.ids, ['a'])
  assert.deepEqual(selection.rect, { x: -10, y: -5, w: 70, h: 60 })
})

test('局部整理不占用未写入坐标的卡片位置', () => {
  const nodes = [
    { id: 'a', kind: 'event', canvasX: 515, canvasY: 220 },
    { id: 'b', kind: 'event' }
  ]
  const positions = planTidy(nodes, null, measure, 800, new Set(['a']), packLayer, () => ({ x: 60, y: 60 }))
  assert.ok(positions.get('a')?.y >= 176)
  assert.equal(positions.has('b'), false)
})

test('固定项位于容器扩展角落时，移动容器避让，其他卡无需重复让位', () => {
  const corner = structuredClone(rows)
  corner.find((n) => n.id === 'pin').canvasX = 290
  const layout = buildLayerLayout(corner, null, new Set(['box']), { reading: true, leafSize: measure })
  assert.equal(layout.offsets.has('pin'), false)
  assert.equal(layout.offsets.has('east'), false)
  assert.ok(layout.offsets.get('box').dx + layout.sizes.get('box').w < 290)
})
