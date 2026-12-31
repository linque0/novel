import test from 'node:test'
import assert from 'node:assert/strict'
import { computed, createRenderer, reactive, shallowRef } from 'vue'
import { flattenRelations } from '../src/components/outline/canvas-relations.js'
import { traceGraph, traceEdgeMatches, tracePath, traceResult } from '../src/components/skins/latent/outline/outline-trace.js'
import { useOutlineTrace } from '../src/components/skins/latent/outline/useOutlineTrace.js'

const rel = (id,toId,kind='伏笔',extra={})=>({id,toId,kind,...extra})
const card = (id,rels=[],fields={})=>({id,rels,title:id,kind:'event',...fields})
const graphFor = nodes=>traceGraph(nodes,flattenRelations(nodes))
const ids = (...ids)=>new Set(ids)

test('追踪原始关系跨层定位，聚合线按真实成员高亮，宿主与祖先只保留上下文',()=>{
  const branch = rel('rb','b','伏笔',{fromJunction:{ownerId:'a',relId:'host',junctionId:'j'}})
  const nodes = [
    card('frame',[],{kind:'container',title:'第一幕'}),
    card('a',[rel('host','other','关联',{_out:[branch],junctions:[{id:'j',t:.5}]})]),
    card('other'),card('b',[rel('rc','c')],{parentId:'frame'}),card('c')
  ]
  const before=structuredClone(nodes),graph=graphFor(nodes)
  const out=traceResult(graph,{mode:'伏笔',seedId:'a'})
  assert.deepEqual(out.relationIds,ids('rb','rc'))
  assert.deepEqual([...out.found.keys()],['a','b','c'])
  assert.deepEqual(out.visibleEdges,ids('rb','rc','host'))
  assert.deepEqual(out.visibleNodes,ids('a','b','c','frame','other'))
  assert.equal(tracePath(graph.byId,'b'),'第一幕')
  assert.ok(traceEdgeMatches(out,{relations:[{rel:{id:'x'}},{rel:{id:'rc'}}]}))
  assert.equal(traceEdgeMatches(out,{relations:[{rel:{id:'x'}}]}),false)
  assert.deepEqual(nodes,before)
})

test('因果链按方向分别追溯，汇合分支的其他前因不混入后续',()=>{
  const graph=graphFor([
    card('a',[rel('ab','b','因果')]),card('b',[rel('bc','c','因果')]),
    card('x',[rel('xc','c','因果')]),card('c',[rel('cd','d')]),card('d')
  ])
  const out=traceResult(graph,{mode:'因果',seedId:'b'})
  assert.deepEqual(out.relationIds,ids('ab','bc'))
  assert.equal(out.found.get('a'),'前接 · 因果')
  assert.equal(out.found.get('c'),'后续 · 因果')
  const all=traceResult(graph,{mode:'因果'})
  assert.deepEqual(all.relationIds,ids('ab','bc','xc'))
})

test('局部只查一跳，双向、无向和循环边不会重复，已删除端点不显示',()=>{
  const graph=graphFor([
    card('a',[rel('ab','b','伏笔',{arrows:'--'}),rel('ad','d')]),
    card('b',[rel('bc','c','伏笔',{arrows:'<->'})]),
    card('c',[rel('ce','e')]),card('e',[rel('eb','b')]),card('d',[],{deletedAt:1})
  ])
  const local=traceResult(graph,{mode:'局部',seedId:'a'})
  assert.deepEqual(local.relationIds,ids('ab'))
  assert.equal(local.found.get('b'),'相连 · 伏笔')
  assert.deepEqual(traceResult(graph,{mode:'伏笔',seedId:'a'}).relationIds,ids('ab','bc','ce','eb'))
})

test('人物优先按 ID 识别引用、关联事件、双链。重名和已删除人物不猜测，文字提及可关',()=>{
  const graph=graphFor([
    card('citation',[rel('link','a','关联')],{kind:'cite',refId:'character:p'}),
    card('a'),card('b',[],{html:'<span data-dl-target="character:p">旧名</span>'}),
    card('c',[],{text:'洛亚出现'}),card('d',[],{title:'千叶借船'}),
    card('e',[],{html:'<span data-dl-target="character:q">千叶</span>',text:'千叶'}),
    card('f',[],{text:'林走了'})
  ])
  const people=[{id:'p',name:'洛亚',aliases:'林、千叶'},{id:'q',name:'洛亚'},{id:'r',name:'千叶',deletedAt:1}]
  const state={mode:'人物',actorId:'p',mentions:true}
  const out=traceResult(graph,state,people)
  assert.deepEqual(out.found,new Map([['citation','人物引用'],['b','正文双链'],['a','关联事件'],['d','文字提及']]))
  assert.deepEqual(out.relationIds,ids('link'))
  assert.equal(traceResult(graph,{...state,mentions:false},people).found.size,3)
  assert.equal(traceResult(graph,{...state,actorId:'r'},people).found.size,0)
})

test('未启动追踪不取图，定位仅交给 revealNode；换作品自动退出并清除淡化',t=>{
  const work=reactive({work:{id:'w'},selOlnodeId:'a',characters:[]})
  const live=shallowRef([card('a',[rel('r','b')]),card('b'),card('c')])
  const shown=[]
  let scanCount=0,trace
  const entries=computed(()=>{scanCount++;return flattenRelations(live.value)})
  // SSR 结束时会停止监听。挂在内存渲染器上模拟仍在运行的画布。
  const {createApp}=createRenderer({insert(){},remove(){},createComment:()=>({})})
  const app=createApp({setup(){
    trace=useOutlineTrace({work,live,relationEntries:entries,labelOf:n=>n.title,revealNode:id=>shown.push(id)})
    return ()=>null
  }})
  app.mount({})
  t.after(()=>app.unmount())
  assert.equal(trace.dimNode('c'),null)
  assert.equal(scanCount,0)
  trace.open()
  assert.equal(trace.panel.value.mode,'局部')
  assert.equal(trace.panel.value.relations,1)
  assert.equal(trace.dimNode('c'),true)
  trace.change({mode:'伏笔'})
  assert.equal(trace.dimNode('a'),null)
  trace.locate('missing')
  trace.locate('b')
  assert.deepEqual(shown,['b'])
  assert.equal(scanCount,1)
  work.work={id:'new'}
  assert.equal(trace.panel.value,null)
  assert.equal(trace.dimNode('c'),null)
})

test('五千个事件的长链以迭代方式遍历，不依赖调用栈',()=>{
  const graph=graphFor(Array.from({length:5000},(_,i)=>card(String(i),i===4999?[]:[rel('r'+i,String(i+1))])))
  const out=traceResult(graph,{mode:'伏笔',seedId:'2500'})
  assert.equal(out.found.size,5000)
  assert.equal(out.relationIds.size,4999)
})
