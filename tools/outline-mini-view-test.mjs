// 只使用内存节点，既不挂载应用，也不读取作品。
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildLayerLayout, projectRelations } from '../src/components/skins/latent/outline/outline-scope.js'

const box = {
  id: 'frame', kind: 'container', containerLayout: 'free', containerPreset: 'box', outlineFrame: true,
  canvasX: -340, canvasY: 76, freeW: 220, freeH: 124, collapsedW: 96, collapsedH: 54
}
const cards = Array.from({length: 30}, (_, i) => ({
  id: 'e' + i, kind: 'event', parentId: box.id, canvasX: i * 360 - 980, canvasY: 450 - (i % 5) * 240
}))
const opts = { reading: true, leafSize: () => ({w: 186, h: 116}) }
const layout = (nodes, options = {}, expanded = [box.id], scope = null) =>
  buildLayerLayout(nodes, scope, new Set(expanded), {...opts, ...options})
const api = () => import('../src/components/skins/latent/outline/outline-mini-view.js')

test('框选容器与空容器按实寸开合，拖动预览不套旧卡片上限', () => {
  assert.deepEqual(layout([box]).sizes.get(box.id), {w: 220, h: 124})
  assert.deepEqual(layout([box], {}, []).sizes.get(box.id), {w: 96, h: 54})
  assert.deepEqual(layout([box], {sizeOf: () => ({w: 1250, h: 118})}).sizes.get(box.id), {w: 1250, h: 118})
  assert.equal(layout([box]).mini.views.get(box.id).items.length, 0)
  for (const legacy of [{containerLayout: 'compact'}, {containerPreset: 'lane-v'}, {containerPreset: 'lane-h'}]) {
    const old = layout([{...box, ...legacy}, ...cards])
    assert.equal(old.mini.views.size, 0)
    assert.equal(old.mini.items[0].rect.y, old.mini.items[1].rect.y)
  }
  assert.equal(layout([box, ...cards], {reading: false}).mini.views.size, 0)
})

test('30 个分散子项按原坐标适应，缺坐标复用进入后的临时位置，嵌套只显示直属', async () => {
  const sub = {...box, id: 'sub', parentId: box.id}
  const missing = {id: 'missing', kind: 'event', parentId: box.id}
  const rows = [box, sub, ...cards, missing, {...cards[0], id: 'deep', parentId: sub.id}]
  const before = structuredClone(rows)
  const outer = layout(rows, {posOf: n => n === missing ? {x: 30,y: -112} : null}, [box.id, sub.id])
  const view = outer.mini.views.get(box.id)
  assert.equal(view.items.length, 32)
  assert.equal(outer.mini.byId.has('deep'), false)
  assert.equal(layout(rows, {}, [sub.id], box.id).mini.byId.get('deep').local.x, -980)
  assert.equal(outer.mini.byId.get('missing').local.y, -112)
  const {worldToMini} = await api()
  for (const {node, rect, local} of view.items) {
    const p = worldToMini(rect, view.rect, view.camera)
    if (node !== missing) assert.ok(Math.hypot(p.x - node.canvasX, p.y - node.canvasY) < 1e-6)
    assert.ok(rect.x >= view.rect.x && rect.x + rect.w <= view.rect.x + view.rect.w)
    assert.ok(rect.y >= view.rect.y && rect.y + rect.h <= view.rect.y + view.rect.h)
    assert.equal(rect.w, local.w * view.camera.z)
  }
  assert.deepEqual(rows, before)
})

test('主相机独立，缩放锚点与多层逆变换误差小于一屏幕像素', async () => {
  const {miniToWorld, worldToMini, zoomMini, panMini} = await api()
  const vp = {x: -490, y: -370, w: 510, h: 312}
  const outer = {x: 134, y: -57, z: 2.2}, saved = {...outer}
  const inner = panMini({x: 6, y: 5, z: .18}, -80, 28)
  const p = {x: -500, y: 322}
  const anchor = miniToWorld(p, vp, inner)
  const next = zoomMini(inner, vp, anchor, 1.25)
  assert.equal(next.z, .18 * 1.25)
  const screen = miniToWorld(anchor, {x: 0,y: 0}, outer)
  const q = worldToMini(worldToMini(screen, {x: 0,y: 0}, outer), vp, next)
  assert.ok(Math.hypot(q.x-p.x,q.y-p.y)*outer.z*next.z < 1)
  assert.deepEqual(outer, saved)
})

test('小画布内部线裁剪，真实外框与投影分离，平移移出视口后保留真实端点与分叉', () => {
  const end = {kind:'event', id:'end', canvasX:600, canvasY:42}
  const rows = [box, ...cards.slice(0,2), end]
  const links = [
    {owner: box, rel: {id:'direct', toId:'end'}},
    {owner: cards[0], rel: {id:'out', toId:'end'}},
    {owner: cards[0], rel: {id:'in', toId:'e1', junctions:[{id:'j', t:.5}]}},
    {owner: cards[0], rel: {id:'branch', fromJunction:{ownerId:'e0',relId:'in',junctionId:'j'}, toId:'end'}}
  ]
  const groups = l => projectRelations(links, rows, null, l).groups
  const open = groups(layout(rows))
  assert.equal(open.find(g => g.to === 'e1').clipId, box.id)
  assert.equal(open.find(g => g.fromJunction)?.fromJunction.junctionId, 'j')
  assert.equal(open.find(g => g.relations[0].rel.id === 'out').from, 'e0')
  for (const l of [layout(rows, {}, []), layout(rows, {miniViews:{frame:{x:3000,y:800,z:1}}})]) {
    const edges = groups(l)
    const direct = edges.find(g => g.relations[0].rel.id === 'direct')
    assert.equal(direct.projected, false)
    assert.equal(direct.relations.length, 1)
    const proxy = edges.find(g => g.relations.some(e => e.rel.id === 'out'))
    assert.equal(proxy.from, box.id)
    assert.equal(proxy.relations[0].owner.id, 'e0')
    assert.equal(proxy.projectedFrom, true)
    const branch = edges.find(g => g.relations.some(e => e.rel.id === 'branch'))
    assert.equal(branch.from, box.id)
    assert.equal(branch.fromJunction, null)
    assert.equal(links[3].rel.fromJunction.junctionId, 'j')
  }
})

test('相机平移至卡片只剩一角，跨框线按真实出线端口决定是否投影', () => {
  const owner = {...cards[0],canvasX:0,canvasY:0}
  const end = {kind:'event', id:'end', canvasX:600, canvasY:42}
  const rows = [box, owner, end]
  const l = layout(rows, {miniViews:{frame:{x:140,y:10,z:.5}}})
  const edges = projectRelations([
    {owner,rel:{id:'left',toId:'end',fromSide:'left'}},
    {owner,rel:{id:'right',toId:'end'}}
  ], rows, null, l).groups
  assert.equal(edges.length, 2)
  assert.equal(edges[0].from, 'e0')
  assert.equal(edges[1].from, box.id)
})

test('单边只看对应轴，角点同时判断，8 单位回差且已展开小框拖大不收起', async () => {
  const {miniGates, miniOpen} = await api()
  const content = {w: 1800, h: 1240}
  const gate = miniGates(content, {w: 1500,h: 800})
  assert.deepEqual(gate, {w:434,h:274})
  assert.ok(miniGates(content, {w:480,h:310}).w < gate.w)
  assert.equal(miniOpen({w:434,h:112},gate,'w',false), true)
  assert.equal(miniOpen({w:222,h:274},gate,'n',false), true)
  assert.equal(miniOpen({w:434,h:112},gate,'se',false), false)
  assert.equal(miniOpen({w:426,h:266},gate,'nw',true), true)
  assert.equal(miniOpen({w:425,h:272},gate,'sw',true), false)
  assert.equal(miniOpen({w:225,h:130},miniGates(content, {}, {w:220,h:124}),'se',true), true)
})

test('拖动只更新直属子项的局部坐标，固定项不动，撤销和重做保留层级及后代', async () => {
  const {miniMovePosition} = await api()
  const {stepOutlineHistory} = await import('../src/services/outline-history.js')
  const sub = {...box, id:'sub', parentId:box.id}
  const rows = [box, sub, {...cards[0],parentId:'sub'}].map(n => ({...n,workId:'mock'}))
  const view = layout(rows).mini.views.get(box.id)
  const item = view.items[0]
  const from = {x:item.rect.x+1, y:item.rect.y+1}
  const to = {x:from.x + 36*view.camera.z, y:from.y - 12*view.camera.z}
  const before = JSON.stringify(rows)
  const pos = miniMovePosition(item, view.camera, from, to, Math.round)
  assert.deepEqual(pos, {x:sub.canvasX+36,y:sub.canvasY-12})
  assert.equal(miniMovePosition({...item,node:{...sub,pin:true}}, view.camera, from, to, Math.round), null)
  assert.equal(JSON.stringify(rows), before)
  const store = {work:{id:'mock'},olnodes:rows,olUndo:[before],olRedo:[]}
  const writes = []
  const autosave = {restoreOutlineSnapshot: changes => writes.push(changes.map(n => n.id))}
  Object.assign(rows[1], {canvasX:pos.x,canvasY:pos.y})
  const after = JSON.stringify(rows)
  assert.ok(stepOutlineHistory(store,'undo',autosave))
  assert.equal(JSON.stringify(store.olnodes), before)
  assert.ok(stepOutlineHistory(store,'redo',autosave))
  assert.equal(JSON.stringify(store.olnodes), after)
  assert.deepEqual(writes, [['sub'],['sub']])
})
