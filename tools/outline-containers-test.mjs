// 幻流画布的原有分层容器、迷你卡与连线投影。只计算内存几何。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildLayerLayout, containerCardSize, projectRelations, scopeCrumbs
} from '../src/components/skins/latent/outline/outline-scope.js'

const section = { id: 'book', kind: 'container', title: '卷纲', canvasX: 40, canvasY: 70 }
const rows = [
  section, { id: 'a', parentId: 'book', kind: 'event', canvasX: 200, canvasY: 320 },
  { id: 'b', parentId: 'book', kind: 'container', title: '第二幕', sortOrder: 1 },
  { id: 'c', parentId: 'b', kind: 'event' },
  { id: 'end', kind: 'event', canvasX: 900, canvasY: 70 }
].map(Object.freeze)

test('展开按内容排布迷你卡，按层级恢复原坐标', () => {
  const expanded = new Set(['book'])
  const layer = buildLayerLayout(rows, null, expanded)
  const a = layer.mini.byId.get('a'), b = layer.mini.byId.get('b')
  assert.equal(a.clipId, 'book')
  assert.equal(a.rect.y, b.rect.y)
  assert.ok(a.rect.x + a.rect.w < b.rect.x)
  assert.equal(layer.visibleIds.has('c'), false)
  assert.deepEqual(containerCardSize(rows, section, new Set()), { w: 460, h: 178 })
  const inside = buildLayerLayout(rows, 'book', new Set())
  assert.deepEqual(inside.layer.map(n => n.id), ['a', 'b'])
  assert.equal(inside.layer[0].canvasX, 200)
  assert.equal(inside.layer[0].canvasY, 320)
  assert.deepEqual(scopeCrumbs(rows, 'b').map(n => n.id), [null, 'book', 'b'])
})

test('展开时子卡跟随外框拖动，折叠时关系投影到最近可见祖先', () => {
  const open = new Set(['book', 'b'])
  const before = buildLayerLayout(rows, null, open)
  const drag = buildLayerLayout(rows, null, open, { posOf: () => ({ x: 120, y: 90 }) })
  for (const id of ['a', 'b', 'c']) {
    const p = before.mini.byId.get(id).rect, q = drag.mini.byId.get(id).rect
    assert.equal(q.x - p.x, 80)
    assert.equal(q.y - p.y, 20)
  }
  const links = [{ owner: rows[3], rel: { id: 'r', toId: 'end', kind: '因果' } }]
  for (const [ids, from] of [[[], 'book'], [['book'], 'b'], [['book', 'b'], 'c']]) {
    const layout = buildLayerLayout(rows, null, new Set(ids))
    const [edge] = projectRelations(links, rows, null, layout).groups
    assert.equal(edge.from, from)
    assert.equal(edge.to, 'end')
  }
})
