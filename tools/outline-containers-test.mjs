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

test('大纲分阶段入口默认关闭，只有已验证阶段才开放相应能力', async () => {
  const { outlineCapabilities } = await import('../src/components/skins/latent/outline/outline-rollout.js')
  const off = { reading: false, containers: false, bands: false, areas: false }
  assert.deepEqual(outlineCapabilities(), off)
  assert.deepEqual(outlineCapabilities('invalid'), off)
  assert.deepEqual(outlineCapabilities('reading'), { ...off, reading: true })
  assert.deepEqual(outlineCapabilities('bands'), { ...off, reading: true, containers: true, bands: true })
  assert.ok(Object.isFrozen(outlineCapabilities('areas')))
})

test('阅读版卡片去除进度行，展开后网格和命中使用相同起点', async () => {
  const { scopeMetrics, containerDigests } = await import('../src/components/skins/latent/outline/outline-scope.js')
  const cards = [{ id:'box', kind:'container', canvasX:30, canvasY:70 },
    {id:'a',kind:'event',parentId:'box',title:'出城',rels:[{kind:'因果',toId:'b'}]},
    {id:'b',kind:'event',parentId:'box',title:'遇伏'}]
  const m = scopeMetrics(true)
  assert.equal(m.progressH,0)
  const compact=buildLayerLayout(cards,null,new Set(),{reading:true})
  assert.ok(compact.sizes.get('box').w < 460 && compact.sizes.get('box').h < 178)
  const open=buildLayerLayout(cards,null,new Set(['box']),{reading:true})
  assert.equal(open.mini.byId.get('a').rect.y,70+m.headH+m.padY)
  const digest=()=>containerDigests(cards).get('box')
  assert.equal(digest().label,'2 个事件')
  assert.equal(digest().summary,'出城 → 遇伏')
  cards[1].rels[0]._out=[{kind:'因果',toId:'outside'}]
  assert.ok(!digest().summary.includes('→'))
  cards[1].rels[0]._out=[]
  cards.push({id:'sub',kind:'container',parentId:'box'},{id:'n',kind:'note',parentId:'sub'})
  assert.equal(containerDigests(cards).get('sub').label,'1 个模块')
  assert.ok(digest().detail.includes('直属 3'))
  cards[1].rels[0]._out=[{kind:'因果',toId:'sub'}]
  assert.ok(!digest().summary.includes('→'))
  cards[1].rels[0]._out=[]
  cards[1].rels.push({kind:'因果',toId:'sub'})
  assert.ok(!digest().summary.includes('→'))
  cards[0].text='  信使失踪。\n次日才获救。'
  assert.equal(digest().summary,'信使失踪。')
  assert.equal(containerDigests([{id:'x',kind:'container'}]).get('x').label,'空容器')
})

test('长篇的摘要按父级一次索引，跨层内的事件只计一次，反向和分支不硬接成线', async () => {
  const { containerDigests } = await import('../src/components/skins/latent/outline/outline-scope.js')
  const nodes = Array.from({length:250}, (_,i) => ({id:'c'+i,kind:'container',parentId:i?'c'+(i-1):null}))
  nodes.push({id:'leaf',parentId:'c249',kind:'event',title:'伏笔'})
  const summaries=containerDigests(nodes)
  assert.equal(summaries.size,250)
  assert.equal(summaries.get('c0').label,'1 个事件')
  assert.match(summaries.get('c0').detail,/249 个子容器/)
  assert.equal(summaries.get('c249').summary,'伏笔')
  nodes[0].parentId='c249'
  assert.doesNotThrow(()=>containerDigests(nodes))
})
