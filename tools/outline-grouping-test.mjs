// node tools/outline-grouping-test.mjs — 只组装内存节点和排版快照。
import assert from 'node:assert/strict'
import test from 'node:test'
import { pickContainer } from '../src/components/skins/latent/outline/outline-selection.js'
import { planGroup, planDissolve } from '../src/services/outline-grouping.js'

const rect = (x = 0, y = 0, w = 220, h = 124) => ({ x, y, w, h })
const node = (id, x, y, extra = {}) => ({
  id, workId: 'w', kind: 'event', parentId: null, canvasX: x, canvasY: y, sortOrder: 0, ...extra
})
const card = (n, x = n.canvasX, y = n.canvasY) => ({ id: n.id, n, ...rect(x, y, 100, 60) })
const layer = (...cards) => ({ scopeId: null, cards, areas: [], hiddenBands: [] })
const board = () => ({ version: 1, workId: 'w', revision: 8, bands: [], areas: [], members: {} })
const options = (b = board()) => ({ id: 'box', workId: 'w', now: 1234, board: b })
const band = (id, axis, extra = {}) => ({ id, axis, rect: rect(0, 0, 400, 200), scopeId: null, ...extra })
const member = (rowId, colId = null, areaId = null) => ({ rowId, colId, areaId, manualAxes: [] })
const apply = (nodes, { nodePatch }) => {
  const rows = new Map(nodes.map(n => [n.id, n]))
  for (const patch of nodePatch) rows.set(patch.id, { ...rows.get(patch.id), ...patch })
  return JSON.parse(JSON.stringify([...rows.values()]))
}
const get = (nodes, id) => nodes.find(n => n.id === id)

test('反向拖动、缩放后本层坐标、擦边与中心边界，只选直属可见节点', () => {
  const outer = node('outer', -50, -30, { kind: 'container' })
  const inner = node('inner', 0, 0, { parentId: outer.id })
  const cards = layer(card(outer), card(inner), card(node('edge', 180, 10)), card(outer))
  for (const z of [0.125, 1, 4]) {
    const start = { x: -37 + 220 * z, y: 84 + 124 * z }, end = { x: -37, y: 84 }
    const local = rect((start.x + 37) / z, (start.y - 84) / z, (end.x - start.x) / z, (end.y - start.y) / z)
    const pick = pickContainer(local, cards)
    assert.deepEqual(pick.rect, rect())
    assert.equal(pick.kind, 'group')
    assert.deepEqual(pick.nodeIds, ['outer'])
    assert.deepEqual(pick.cards, [card(outer)])
  }
  const nested = pickContainer(rect(), { ...cards, scopeId: outer.id })
  assert.deepEqual(nested.nodeIds, ['inner'])
  assert.equal(nested.scopeId, outer.id)
  assert.equal(pickContainer(rect(1, 1), layer(card(outer))).kind, 'empty')
})

test('空框精确保留大小，过小只预览，开合门槛按双轴判断', () => {
  for (const [w, h, open] of [[96, 54, false], [220, 123, false], [219, 124, false], [220, 124, true]]) {
    const pick = pickContainer(rect(-42.5, 4, w, h), layer())
    assert.equal(pick.kind, 'empty')
    const { nodePatch, container: c, expanded } = planGroup([], pick, options())
    assert.deepEqual(nodePatch, [c])
    assert.equal(expanded, open)
    assert.deepEqual(rect(c.canvasX, c.canvasY, open ? c.freeW : c.collapsedW, open ? c.freeH : c.collapsedH), pick.rect)
    assert.deepEqual([c.kind, c.containerLayout, c.containerPreset, c.outlineFrame], ['container', 'free', 'box', true])
    assert.deepEqual([c.parentId, c.workId, c.createdAt, c.updatedAt, c.deletedAt, c.rels], [null, 'w', 1234, 1234, null, []])
  }
  for (const box of [rect(0, 0, 95, 60), rect(0, 0, 100, 53), rect(0, 0, 0, 0)]) {
    const pick = pickContainer(box, layer())
    assert.deepEqual(pick.rect, box)
    assert.equal(planGroup([], pick, options()), null)
  }
})

test('栏头中心及 79% × 75% 均需命中，带上框外和不可见成员，交叉去重', () => {
  const b = board()
  b.bands.push(band('r', 'row'), band('c', 'col'), band('other', 'row', { scopeId: 'else' }))
  b.members = { a: member('r', 'c'), far: member('r'), folded: member(null, 'c') }
  const l = layer(card(node('a', 80, 30)), card(node('far', 900, 90)))
  const pick = box => pickContainer(box, l, b)
  assert.equal(pick(rect(0, 0, 315, 150)).kind, 'group')
  assert.equal(pick(rect(0, 0, 316, 149)).kind, 'group')
  assert.equal(pick(rect(57, 25, 343, 175)).kind, 'group')
  const hit = pick(rect(0, 0, 316, 150))
  assert.equal(hit.kind, 'area')
  assert.deepEqual(hit.bandIds, ['r', 'c'])
  assert.deepEqual(new Set(hit.nodeIds), new Set(['a', 'far', 'folded']))
  assert.equal(hit.nodeIds.length, 3)
  assert.equal(planGroup(l.cards.map(c => c.n), hit, options(b)), null)
  l.hiddenBands = ['r']
  assert.deepEqual(pick(rect(0, 0, 400, 200)).bandIds, ['c'])
  const manual = pickContainer(null, { ...l, nodeIds: ['far'], bandIds: ['c'] }, b)
  assert.deepEqual(new Set(manual.nodeIds), new Set(hit.nodeIds))
  assert.deepEqual(manual.bandIds, ['c'])
})

test('折叠栏按可见栏头和覆盖比例框选，隐藏成员随栏一次，原始矩形不变', () => {
  const b = board()
  b.bands = [band('r', 'row'), band('c', 'col')]
  b.members = { a: member('r', 'c'), far: member('r') }
  const l = { ...layer(), foldedBands: ['r', 'c'] }
  const pick = box => pickContainer(box, l, b)
  const row = pick(rect(316, 35, -316, -35))
  assert.deepEqual(row.bandIds, ['r'])
  assert.deepEqual(row.nodeIds, ['a', 'far'])
  assert.deepEqual(pick(rect(0, 0, 40, 150)).bandIds, ['c'])
  assert.equal(pick(rect(0, 0, 315, 34)).kind, 'empty')
  assert.equal(pick(rect(0, 46, 400, 154)).kind, 'empty')
  assert.deepEqual(pick(rect(0, 0, 400, 200)).nodeIds, ['a', 'far'])
  assert.deepEqual(b.bands.map(item => item.rect), [rect(0, 0, 400, 200), rect(0, 0, 400, 200)])
})

test('完整区域优先，命中父区时排除子区及其内容，折叠看卡片中心', () => {
  const b = board()
  b.areas = [{ id: 'sub', parentAreaId: 'top', scopeId: null }, { id: 'top', scopeId: null }]
  b.bands = [band('r', 'row', { areaId: 'sub' })]
  b.members.a = member('r', null, 'sub')
  const l = layer(card(node('a', 90, 60)))
  l.areas = [
    { id: 'sub', card: rect(250, 120, 100, 40) },
    { id: 'top', outline: rect(0, 0, 400, 200), titleRect: rect(0, 0, 80, 20) }
  ]
  const full = pickContainer(rect(0, 0, 400, 200), l, b)
  assert.deepEqual([full.kind, full.areaIds, full.bandIds, full.nodeIds], ['area', ['top'], [], []])
  assert.deepEqual(pickContainer(rect(300, 140, 100, 60), l, b).areaIds, ['sub'])
  assert.equal(pickContainer(rect(60, 20, 160, 120), l, b).kind, 'group')
})

test('Ctrl+G 用显示边界加内边距，回读后解散还原真实坐标、绑定、关系及同层顺序', () => {
  const a = node('a', -47, 25, { pin: true, refId: 'chapter', chapter: '序', rels: [{ toId: 'leaf' }] })
  const c = node('c', 210, 40, { kind: 'container', sortOrder: 2000, containerPreset: 'lane-v' })
  const leaf = node('leaf', 5, 9, { parentId: 'c' })
  const nodes = [c, leaf, node('mid', 444, 20, { sortOrder: 1000 }), a]
  const b = board()
  const before = structuredClone({ nodes, b })
  const pick = pickContainer(null, { ...layer(card(c, 300, 40), card(a, -40, 60)), nodeIds: ['c', 'a'] }, b)
  const result = planGroup(nodes, pick, { ...options(b), autoFrame: true, title: '  标题 ', collapsed: true })
  const box = result.container
  assert.deepEqual([box.canvasX, box.canvasY, box.freeW, box.freeH], [-59, -21, 478, 152])
  assert.deepEqual([box.title, result.expanded], ['标题', false])
  assert.deepEqual({ nodes, b }, before)
  const grouped = apply(nodes, result)
  assert.deepEqual(get(grouped, 'leaf'), leaf)
  assert.equal(get(grouped, 'a').canvasX, 19)
  assert.equal(get(grouped, 'c').canvasY, 61)
  assert.ok(get(grouped, 'a').sortOrder < get(grouped, 'c').sortOrder)
  const undo = planDissolve(grouped, 'box', { ...options(result.board), keepNote: false })
  const restored = apply(grouped, undo)
  assert.equal(get(restored, 'box').deletedAt, 1234)
  for (const n of nodes) {
    const row = get(restored, n.id)
    for (const k of ['parentId', 'canvasX', 'canvasY', 'rels', 'refId', 'chapter', 'pin', 'containerPreset'])
      assert.deepEqual(row[k], n[k])
  }
  assert.deepEqual(restored.filter(n => !n.parentId && !n.deletedAt)
    .sort((a, b) => a.sortOrder - b.sortOrder).map(n => n.id), ['a', 'mid', 'c'])
})

test('手绘单项和嵌套：移动外框与子项的增量只叠加一次，摘要保留原 ID', () => {
  const parent = node('host', 500, 20, { kind: 'container' })
  const a = node('a', -10, 0, { parentId: 'host' })
  const pick = pickContainer(rect(10, 15), { ...layer(card(a, -5, 4)), scopeId: 'host' })
  const result = planGroup([parent, a], pick, { ...options(), summary: '保留' })
  const rows = apply([parent, a], result)
  assert.equal(get(rows, 'a').canvasX, -15)
  get(rows, 'box').canvasX += 31
  get(rows, 'a').canvasY -= 9
  const plan = planDissolve(rows, 'box', { ...options(result.board), keepNote: true })
  const after = apply(rows, plan)
  const child = get(after, 'a'), note = get(after, 'box')
  assert.deepEqual([child.parentId, child.canvasX, child.canvasY], ['host', 21, -9])
  assert.deepEqual([plan.keepNote, note.kind, note.text, note.deletedAt], [true, 'note', '保留', null])
  assert.ok(!note.outlineFrame && !note.containerLayout && !note.freeW)
})

test('旧容器只提升直接子项，不给旧坐标再叠加外框位置', () => {
  const old = node('old', 600, 320, { kind: 'container', containerLayout: 'free', containerPreset: 'box' })
  const rows = [old, node('a', 900, -20, { parentId: old.id })]
  const after = apply(rows, planDissolve(rows, 'old', { ...options(), keepNote: false }))
  assert.deepEqual([after[1].canvasX, after[1].canvasY, after[1].parentId], [900, -20, null])
})

test('成组释放外层归属，外框继承公共轴；解散只还原仍有效的栏、区域和手动轴', () => {
  const b = board()
  b.bands.push(band('r', 'row'), band('c', 'col'))
  b.areas.push({ id: 'area', scopeId: null })
  b.members.a = { ...member('r', 'c', 'area'), manualAxes: ['row', 'col'] }
  b.members.other = member('r')
  const before = structuredClone(b)
  const a = node('a', 0, 0)
  const pick = pickContainer(rect(), layer(card(a)), b)
  const result = planGroup([a], pick, options(b))
  assert.deepEqual(b, before)
  assert.deepEqual(result.board.members.a, { ...member(null), saved: before.members.a })
  assert.equal(result.board.members.box.rowId, 'r')
  const next = JSON.parse(JSON.stringify(result.board))
  next.bands.pop()
  const saved = structuredClone(next)
  const after = planDissolve(apply([a], result), 'box', { ...options(next), keepNote: false })
  assert.deepEqual(next, saved)
  assert.deepEqual(after.board.members.a, { ...member('r', null, 'area'), manualAxes: ['row'] })
  assert.deepEqual(after.board.members.other, b.members.other)
  assert.equal(after.board.members.box, undefined)
})

test('同一卡片连续进入两层，任意解散顺序均恢复原坐标、手动归属，外层解散不改孙节点', () => {
  const host = node('host', 300, 100, { kind: 'container' })
  const child = node('a', 75, -10, { parentId: 'host' })
  const base = board()
  base.bands.push(band('r', 'row', { scopeId: 'host' }))
  base.members.a = { ...member('r'), manualAxes: ['row'] }
  for (const first of ['outer', 'inner']) {
    let rows = [host, child], b = base
    for (const [id, scopeId] of [['outer', 'host'], ['inner', 'outer']]) {
      const a = get(rows, 'a')
      const c = card(a, a.canvasX + 10, a.canvasY - 5)
      const pick = pickContainer(rect(c.x - 10, c.y - 20, 180, 100), { ...layer(c), scopeId }, b)
      const plan = planGroup(rows, pick, { ...options(b), id })
      rows = apply(rows, plan)
      b = structuredClone(plan.board)
    }
    for (const id of [first, first === 'outer' ? 'inner' : 'outer']) {
      const plan = planDissolve(rows, id, { ...options(b), keepNote: id === 'outer' })
      if (id === first && id === 'outer') assert.ok(!plan.nodePatch.some(p => p.id === 'a'))
      rows = apply(rows, plan)
      b = structuredClone(plan.board)
    }
    const a = get(rows, 'a')
    assert.deepEqual([a.parentId, a.canvasX, a.canvasY], ['host', 75, -10])
    assert.deepEqual(b.members.a, base.members.a)
  }
})

test('拒绝切书、切层、失效选择、重复 ID、未知版本与循环', () => {
  const a = node('a', 0, 0)
  const pick = pickContainer(rect(), layer(card(a)))
  const host = node('host', 0, 0, { kind: 'container' })
  for (const bad of [{ workId: 'else' }, { parentId: 'host' }, { deletedAt: 1 }])
    assert.equal(planGroup([host, { ...a, ...bad }], pick, options()), null)
  for (const bad of [{ id: 'a' }, { board: { ...board(), version: 2 } }, { board: { ...board(), workId: 'else' } }])
    assert.equal(planGroup([a], pick, { ...options(), ...bad }), null)
  const cycle = [{ ...host, parentId: 'host' }, { ...a, parentId: 'host' }]
  assert.equal(planGroup(cycle, { ...pick, scopeId: 'host' }, options()), null)
  assert.equal(planDissolve(cycle, 'host', options()), null)
  assert.equal(planDissolve([host, { ...a, parentId: 'host', workId: 'else' }], 'host', options()), null)
  const b = board()
  b.areas = [{ id: 'loop', parentAreaId: 'loop', scopeId: null }]
  assert.equal(pickContainer(rect(), layer(card(a)), b), null)
})

test('跨层栏不能收纳本层卡，坏矩形、错误坐标及失效的预选项均不提交', () => {
  const a = node('a', 0, 0), host = node('host', 100, 0, { kind: 'container' })
  const b = board()
  b.bands.push(band('r', 'row', { scopeId: host.id }))
  b.members.a = member('r')
  const pick = pickContainer(rect(), layer(card(a)))
  assert.equal(planGroup([a, host], pick, options(b)), null)
  assert.equal(pickContainer(null, { ...layer(card(a)), bandIds: ['r'] }, b), null)
  assert.equal(pickContainer(null, { ...layer(card(a)), nodeIds: ['gone'] }), null)
  assert.equal(planGroup([a], { ...pick, cards: [null] }, options()), null)
  assert.equal(planGroup([{ ...a, canvasX: Infinity }], pick, options()), null)
  assert.equal(planGroup([a], { ...pick, rect: rect(0, NaN) }, options()), null)
  assert.equal(planDissolve([{ ...host, outlineFrame: true, canvasX: Infinity }], 'host',
    { ...options(), keepNote: false }), null)
})

test('小画布分栏随解散提升到父层，保留内层区域，改坐标不改手动轴', () => {
  const host = node('host', -100, 30, { kind: 'container', outlineFrame: true })
  const a = node('a', 5, 8, { parentId: host.id })
  const b = board()
  b.areas.push({ id: 'area', scopeId: host.id, parentAreaId: null })
  b.bands.push(band('r', 'row', { scopeId: host.id, areaId: 'area' }))
  b.members.a = { ...member('r', null, 'area'), manualAxes: ['row'] }
  const plan = planDissolve([host, a], 'host', { ...options(b), keepNote: false })
  assert.deepEqual(plan.board.bands[0], { ...b.bands[0], scopeId: null, rect: rect(-100, 30, 400, 200) })
  assert.equal(plan.board.areas[0].scopeId, null)
  assert.deepEqual(plan.board.members.a, b.members.a)
  assert.deepEqual(b.bands[0].rect, rect(0, 0, 400, 200))
})
