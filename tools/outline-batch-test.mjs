import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyBoard, planBoardChange, validateBoard } from '../src/services/outline-board.js'
import { outlineSnapshot, stepOutlineHistory } from '../src/services/outline-history.js'
import { batchPositions, planCopy, planLinkedNode, planPositions } from '../src/components/skins/latent/outline/outline-batch.js'

const node = (id, fields = {}) => ({
  id, workId: 'w', parentId: null, kind: 'event', title: id, text: '原稿', html: '<strong>原稿</strong>',
  canvasX: 10, canvasY: 20, sortOrder: 1000, rels: [], ...fields
})
const options = () => {
  let serial = 0
  return { board: emptyBoard('w'), scopeId: null, uid: () => 'new' + ++serial, now: 123 }
}
const stage = (rows, plan, board = null) => planBoardChange({ nodes: rows, board, workId: 'w' }, plan)

test('批量对齐按外缘计算，不等宽卡片保留实际间隙，不改变输入顺序', () => {
  const cards = [
    { id:'b',x:100,y:40,w:100,h:80 }, { id:'a',x:10,y:0,w:70,h:20 }, { id:'c',x:320,y:130,w:50,h:60 }
  ]
  const original = structuredClone(cards)
  assert.deepEqual(batchPositions(cards,'move',{dx:1,dy:-4}).get('a'), {x:11,y:-4})
  for (const [action,x,y] of [['left',10,40],['centerX',140,40],['right',270,40],
    ['top',100,0],['centerY',100,55],['bottom',100,110],['gapX',150,40],['gapY',100,35]]) {
    assert.deepEqual(batchPositions(cards,action).get('b'), {x,y})
  }
  assert.equal(batchPositions(cards.slice(1),'gapX').size,0)
  assert.equal(batchPositions([...cards,cards[0]],'top').size,0)
  assert.deepEqual(cards,original)
})

test('平移旧泳道连带绝对坐标后代，自由框局部坐标保持，针对此框内部也能单独移动', () => {
  const rows = [
    node('lane',{kind:'container'}), node('old',{parentId:'lane'}),
    node('box',{kind:'container',parentId:'lane',containerPreset:'box',containerLayout:'free'}),
    node('local',{parentId:'box'}), node('peer'), node('deleted',{deletedAt:1,parentId:'lane'})
  ]
  const original = structuredClone(rows)
  const move = new Map([['lane',{x:12,y:11}],['peer',{x:90,y:22}]])
  const plan = planPositions(rows,move,options())
  assert.deepEqual(plan.sourceIds,['lane','peer','old','box'])
  assert.deepEqual(stage(rows,plan).nodePatch.map(n=>[n.id,n.canvasX,n.canvasY]), [
    ['lane',12,11],['peer',90,22],['old',12,11],['box',12,11]
  ])
  const inside = planPositions(rows,new Map([['local',{x:15,y:0}]]),{...options(),scopeId:'box'})
  assert.deepEqual(inside.nodePatch,[{id:'local',canvasX:15,canvasY:0}])
  assert.deepEqual(rows,original)
})

test('复制同层选区及后代，重建内部连线和双向分叉引用，外部边不影响原图', () => {
  const ref = {ownerId:'a',relId:'host',junctionId:'pivot'}
  const rows = [
    node('a',{kind:'container',outlineFrame:true,rels:[
      {id:'host',toId:'b',kind:'伏笔',junctions:[{id:'pivot',t:.3}],_out:[
        {id:'other',fromJunction:ref,toId:'external'}, {id:'branch',fromJunction:ref,toId:'local'}
      ]}, {id:'outside',toId:'external'}
    ]}),
    node('b',{sortOrder:0,rels:[{id:'back',toId:null,toJunction:ref}]}),
    node('local',{parentId:'a',outlineOrigin:{frameId:'a',dx:2,dy:1},
      html:'<b>原文</b><img data-reader-asset="reader-abc" width="180">'}),
    node('external',{rels:[{id:'return',toId:'a'}]}),node('removed',{parentId:'a',deletedAt:10})
  ]
  const original = structuredClone(rows)
  const plan = planCopy(rows,['a','b'],{...options(),dx:45,dy:55})
  const [a,b,c] = stage(rows,plan).nodePatch
  assert.deepEqual(plan.ids,[a.id,b.id])
  assert.deepEqual(plan.sourceIds,['a','b','local'])
  assert.equal(a.canvasX,55)
  assert.equal(c.canvasX,10)
  assert.equal(c.parentId,a.id)
  assert.equal(c.outlineOrigin.frameId,a.id)
  assert.equal(c.html,rows[2].html)
  assert.ok(a.sortOrder>b.sortOrder && b.sortOrder>1000)
  assert.equal(a.rels.length,1)
  const host = a.rels[0]
  assert.equal(host.kind,'伏笔')
  assert.equal(host.toId,b.id)
  assert.equal(host._out.length,1)
  assert.equal(host._out[0].toId,c.id)
  assert.notEqual(host.id,'host')
  assert.notEqual(host.junctions[0].id,'pivot')
  assert.deepEqual(host._out[0].fromJunction,{ownerId:a.id,relId:host.id,junctionId:host.junctions[0].id})
  assert.deepEqual(b.rels[0].toJunction,host._out[0].fromJunction)
  assert.deepEqual(rows,original)
})

test('复制带内层区域和分栏的容器，重映射嵌套区域及成员，保留外层归属', () => {
  const rows = [node('box',{kind:'container',outlineFrame:true}),node('inside',{parentId:'box'})]
  const o = options()
  const area = (id,scopeId,parentAreaId=null) => ({id,scopeId,parentAreaId,title:id,inset:{left:0,top:0,right:0,bottom:0}})
  const member = (areaId,rowId=null) => ({rowId,colId:null,manualAxes:['row'],areaId})
  o.board.areas.push(area('a',null),area('b','box'),area('c','box','b'))
  o.board.bands.push({id:'r',scopeId:'box',areaId:'c',axis:'row',title:'回忆',subtitle:'',style:{},rect:{x:0,y:0,w:160,h:96}})
  o.board.members = {box:member('a'),inside:{...member('c','r'),saved:member('a')}}
  const original = structuredClone(o.board)
  const plan = planCopy(rows,['box'],o)
  const {board,nodePatch} = stage(rows,plan,o.board)
  validateBoard(board,'w',[...rows,...nodePatch])
  const [box,inside] = nodePatch, [outer,inner] = board.areas.slice(-2)
  assert.deepEqual(board.members[box.id],member('a'))
  assert.equal(inner.parentAreaId,outer.id)
  assert.equal(outer.scopeId,box.id)
  assert.deepEqual(board.members[inside.id],{...member(inner.id,board.bands.at(-1).id),saved:member('a')})
  assert.deepEqual(o.board,original)
})

test('从普通端口与分叉拖出新卡，各只提交一次，撤销和重做同时覆盖节点与宿主边', () => {
  const rows = [node('a',{rels:[{id:'h',toId:'b'}]}),node('b')]
  for (const source of [{nodeId:'a',side:'right'}, {ownerId:'a',relId:'h',t:.5}]) {
    const plan = planLinkedNode(rows,{id:'c',canvasX:10,canvasY:12},source,{...options(),toSide:'left',fields:{kind:'因果'}})
    const {board,nodePatch} = stage(rows,plan)
    assert.equal(nodePatch.length,2)
    assert.deepEqual(plan.sourceIds,['a'])
    const [created,owner] = nodePatch
    const link = source.nodeId ? owner.rels.at(-1) : owner.rels[0]._out[0]
    assert.equal(link.kind,'因果')
    assert.equal(link.toId,created.id)
    assert.equal(link.toSide,'left')
    const store = {work:{id:'w'},olnodes:rows,olBoard:null,olUndo:[],olRedo:[]}
    store.olUndo.push(outlineSnapshot(store))
    store.olnodes = [owner,rows[1],created]
    store.olBoard = board
    const history = {restoreOutlineSnapshot() {}}
    assert.ok(stepOutlineHistory(store,'undo',history))
    assert.deepEqual(store.olnodes,rows)
    assert.equal(store.olUndo.length,0)
    assert.ok(stepOutlineHistory(store,'redo',history))
    assert.deepEqual(store.olnodes,[owner,rows[1],created])
  }
})

test('无效端口、重复 ID、跨作品或跨层选区、空选区和非数值坐标一律拒绝', () => {
  const rows = [node('a'),node('b',{parentId:'a'})], target = {id:'target',canvasX:0,canvasY:10}
  assert.equal(planLinkedNode(rows,target,{ownerId:'a',relId:'bad',t:.2},options()),null)
  assert.equal(planLinkedNode(rows,{...target,id:'a'},{nodeId:'b'},options()),null)
  assert.equal(planCopy(rows,['a','b'],options()),null)
  assert.equal(planCopy(rows,['a'],{...options(),uid:()=>'b'}),null)
  assert.equal(planCopy(rows,[],options()),null)
  assert.equal(planCopy(rows,['a'],{...options(),board:emptyBoard('other')}),null)
  assert.equal(planPositions(rows,new Map([['a',{x:0,y:NaN}]]),options()),null)
})
