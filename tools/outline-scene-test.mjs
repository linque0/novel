// 纯内存验证，使用正式关系投影器，不启动桌面。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { projectRelations } from '../src/components/skins/latent/outline/outline-scope.js'
import { flattenRelations } from '../src/components/skins/latent/outline/canvas-relations.js'
import {
  composeScene,
  drawRect,
  previewRows,
  boardMembership,
  toLocalCard,
  revealParents
} from '../src/components/skins/latent/outline/outline-scene.js'

const nodes = [
  { id: 'a', kind: 'container', canvasX: 48, canvasY: 120, rels: [] },
  {
    id: 'inner',
    kind: 'event',
    parentId: 'a',
    rels: [
      { id: 'r', kind: '伏笔', toId: 'b' },
      { id: 'r2', kind: '因果', toId: 'c' }
    ]
  },
  { id: 'b', kind: 'event', canvasX: 280, canvasY: 120, rels: [] },
  { id: 'c', kind: 'event', canvasX: 680, canvasY: 120, rels: [] }
]
const area = { id: 'package', x: 18, y: 52, w: 248, h: 100 }
const pin = { id: 'pin', x: 40, y: 96, w: 32, h: 32 }
const layout = {
  layer: nodes.filter((n) => !n.parentId),
  visibleIds: new Set(nodes.map((n) => n.id)),
  mini: { items: [{ node: nodes[1], clipId: 'a' }] }
}
const state = (anchors) => ({ anchors: new Map(anchors), hiddenIds: new Set(anchors.map((r) => r[0])) })
test('打包区域优先于交叉点。同一端点不重复绘制，孙节点的真实伏笔保持可追溯', () => {
  const old = structuredClone(nodes)
  const scene = composeScene(
    nodes,
    layout,
    null,
    state([
      ['a', area],
      ['b', area]
    ]),
    state([['a', pin]])
  )
  assert.deepEqual(
    scene.layer.map((n) => n.id),
    ['c']
  )
  assert.equal(scene.mini.items.length, 0)
  assert.equal(scene.proxies.size, 1)
  const result = projectRelations(flattenRelations(nodes), scene.nodes, null, scene)
  assert.equal(result.groups.length, 1)
  const [line] = result.groups
  assert.ok(line.projectedFrom)
  assert.equal(line.relations[0].owner.id, 'inner')
  assert.equal(line.to, 'c')
  assert.deepEqual(nodes, old)
})
test('禁用布局或没有折叠时不复制节点，断开的引用不会隐藏正常节点', () => {
  const scene = composeScene(nodes, layout, null, state([]), state([]))
  assert.equal(scene.nodes, nodes)
  const missing = composeScene(
    nodes,
    layout,
    null,
    { anchors: new Map(), hiddenIds: new Set(['b']) },
    state([])
  )
  assert.ok(missing.visibleIds.has('b'))
})
test('反向拖框与小画布换算均保持边界，预览无写入', () => {
  assert.deepEqual(drawRect({ x: 90, y: 80 }, { x: -40, y: -15 }), { x: -40, y: -15, w: 130, h: 95 })
  const c = toLocalCard({ x: 24, y: 68, w: 124, h: 50, id: 'one' }, (p) => ({
    x: (p.x - 20) * 2,
    y: (p.y - 60) * 2
  }))
  assert.deepEqual([c.x, c.y, c.w, c.h], [8, 16, 248, 100])
  const preview = previewRows(nodes, [{ id: 'a', canvasX: 765 }])
  assert.equal(preview[0].canvasX, 765)
  assert.equal(preview[1], nodes[1])
  assert.equal(nodes[0].canvasX, 48)
})
test('移动卡片分轴保留手动归属，跨栏不重写章节。搜索只打开相关祖先', () => {
  const board = {
    bands: [
      { id: 'r', areaId: 'act' },
      { id: 'col', areaId: 'child' }
    ],
    members: { a: { rowId: 'r', manualAxes: ['row'] } },
    areas: [{ id: 'child', parentAreaId: 'act' }, { id: 'act' }]
  }
  const next = boardMembership(board, 'a', { rowId: null, colId: 'col' })
  assert.deepEqual(next.members.a, { rowId: 'r', colId: 'col', areaId: 'child', manualAxes: ['row'] })
  assert.deepEqual(
    revealParents(next, 'a', { closed: ['act', 'child', 'rest'], folded: ['r', 'col', 'else'] }),
    { closed: ['rest'], folded: ['else'] }
  )
  assert.equal(board.members.a.colId, undefined)
  assert.equal(boardMembership(next, 'a', { rowId: null, colId: 'col' }), next)
})
