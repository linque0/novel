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

test('加减按钮以本框中心为锚点，适应能找回移出视口的内容，不写入其他视野', async () => {
  const {zoomMini, worldToMini, fitMiniCamera} = await api()
  const saved = {frame:{x:-9000, y:420, z:.7}, other:{x:0, y:22, z:1}}
  const before = structuredClone(saved)
  const rows = [box, ...cards.slice(0, 3)]
  const view = layout(rows, {miniViews:saved}).mini.views.get(box.id)
  const {rect, camera, bounds} = view
  const center = {x:rect.x + rect.w/2, y:rect.y + rect.h/2}
  const local = worldToMini(center, rect, camera)
  for (const factor of [.85, 1.18, .0001, 200]) {
    const next = zoomMini(camera, rect, null, factor)
    assert.equal(next.z, Math.min(2.6, Math.max(.01, camera.z * factor)))
    const p = worldToMini(center, rect, next)
    assert.ok(Math.hypot(local.x-p.x, local.y-p.y) < 1e-6)
  }
  assert.ok(view.items.every(i => !i.visible))
  const miniViews = {frame:fitMiniCamera(rect, bounds)}
  assert.ok(layout(rows, {miniViews}).mini.items.every(i => i.visible))
  assert.deepEqual(saved, before)
})

test('右键新增以小画布局部点为中心，仅吸附新增项，拒绝框外落点', async () => {
  const {miniInsertPosition, miniToWorld} = await api()
  const rows = [box, ...cards.slice(0, 2)]
  const before = structuredClone(rows)
  const view = layout(rows, {miniViews:{frame:{x:210,y:-44,z:.4}}}).mini.views.get(box.id)
  const p = miniToWorld({x:-310,y:200}, view.rect, view.camera)
  const size = {w:178, h:128}
  const snap = v => Math.round(v / 10) * 10
  assert.deepEqual(miniInsertPosition(view, p, size, snap), {canvasX:-400,canvasY:140})
  assert.equal(miniInsertPosition(view, {...p,x:view.rect.x-1}, size, snap), null)
  assert.deepEqual(rows, before)
})

test('内部标题和摘要组字时让输入法处理按键，普通回车、提交、取消各自独立', async () => {
  const {miniEditAction} = await api()
  for (const tagName of ['INPUT', 'TEXTAREA']) {
    const target = {tagName}
    const enter = {target, key:'Enter'}
    for (const key of ['Enter','Escape']) {
      assert.equal(miniEditAction({target,key,ctrlKey:true,isComposing:true}), 'ime')
      assert.equal(miniEditAction({target,key,metaKey:true,keyCode:229}), 'ime')
      assert.equal(miniEditAction({target:{tagName,composing:true}, key}), 'ime')
    }
    assert.equal(miniEditAction(enter), tagName === 'INPUT' ? 'body' : null)
    assert.equal(miniEditAction({...enter,ctrlKey:true}), 'commit')
    assert.equal(miniEditAction({...enter,metaKey:true}), 'commit')
    assert.equal(miniEditAction({target,key:'Escape'}), 'cancel')
  }
  assert.equal(miniEditAction({target:{tagName:'BUTTON'},key:'Enter'}), null)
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

test('缩放后的四边拖线端口与路由共用形状几何，视口外的端口不可拖', async () => {
  const {miniPorts, miniContains} = await api()
  const {shapePorts} = await import('../src/components/skins/latent/outline/canvas-routing.js')
  for (const shape of ['process','diamond','para','ellipse']) {
    const node = {...cards[0], shape, canvasX:0, canvasY:0}
    for (const x of [12, 155]) {
      const view = layout([box,node], {miniViews:{frame:{x,y:6,z:.5}}}).mini.views.get(box.id)
      const item = view.items[0]
      const ports = miniPorts(item, view.rect)
      const expected = Object.entries(shapePorts(item.rect, shape)).filter(([,p]) => miniContains(view.rect, p))
      assert.deepEqual(ports.map(p => p.side), expected.map(([side]) => side))
      for (const port of ports) {
        const p = expected.find(([side]) => side === port.side)[1]
        assert.ok(Math.abs(item.rect.x + port.x*view.camera.z - p.x) < 1e-6)
        assert.ok(Math.abs(item.rect.y + port.y*view.camera.z - p.y) < 1e-6)
      }
    }
  }
})

test('中间尺寸重读不回弹，收起时只预览直属的单向因果链', async () => {
  const {miniChain} = await api()
  const host = {...box, collapsedW:318, collapsedH:169, freeW:528, freeH:338}
  const child = (i, toId) => ({...cards[i], title:'片段' + i, rels:toId ? [{kind:'因果', arrows:'->', toId}] : []})
  const children = [child(2), child(0,'e1'), child(1,'e2')]
  const rows = [host, ...children]
  const before = structuredClone(rows)
  const preview = layout(rows, {sizeOf:n=>n===host ? {w:318,h:169} : null}, [])
  const closed = layout(structuredClone(rows), {}, []).sizes.get(host.id)
  assert.deepEqual(closed, preview.sizes.get(host.id))
  assert.deepEqual(layout(rows).sizes.get(host.id), {w:528,h:338})
  assert.deepEqual(miniChain(children,closed).map(n => n.id), ['e0','e1','e2'])
  assert.deepEqual(miniChain(children,{w:267,h:158}), [])
  assert.deepEqual(miniChain(children,{w:268,h:157}), [])
  assert.deepEqual(miniChain([{...child(2),title:''}, ...children.slice(1)],closed), [])
  assert.deepEqual(miniChain([...children,child(3,'e1')],closed), [])
  assert.deepEqual(miniChain([child(2,'e0'),...children.slice(1)],closed), [])
  for (const ambiguous of [{arrows:'<->'},{arrows:'--'},{fromJunction:{ownerId:'e0'}},{kind:'伏笔'},
    {_out:[{kind:'因果',toId:'outside'}]}]) {
    const fork = structuredClone(children)
    Object.assign(fork[1].rels[0],ambiguous)
    assert.deepEqual(miniChain(fork,closed), [])
  }
  assert.deepEqual(rows, before)
})

test('从内部端口提交一次连线，平移后仍指向原始两个子项', async () => {
  const {relationTransaction, flattenRelations} = await import('../src/components/skins/latent/outline/canvas-relations.js')
  const rows = [box, ...cards.slice(0,2)].map(n => ({...n, rels:[]}))
  const saved = structuredClone(rows)
  const result = relationTransaction(rows, {
    type:'connect', source:{nodeId:'e0',side:'right'}, target:{nodeId:'e1',side:'left'}
  }, {uid:()=>'in', now:()=>1})
  assert.equal(result.ok,true)
  const entries = flattenRelations(result.nodes)
  assert.equal(entries.length,1)
  assert.equal(entries[0].owner.id,'e0')
  assert.equal(entries[0].rel.toId,'e1')
  assert.equal(entries[0].rel.fromSide,'right')
  assert.equal(entries[0].rel.toSide,'left')
  for (const x of [194,-800]) {
    const l = layout(result.nodes,{miniViews:{frame:{x,y:-29,z:.18}}})
    assert.ok(l.mini.items.every(i => i.visible === (x === 194)))
    const [line] = projectRelations(entries, result.nodes, null, l).groups
    assert.equal(line.clipId,box.id)
    assert.deepEqual([line.from,line.to],['e0','e1'])
  }
  assert.deepEqual(rows,saved)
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
