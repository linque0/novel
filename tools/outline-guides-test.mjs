import test from 'node:test'
import assert from 'node:assert/strict'
import { reactive, ref, shallowRef } from 'vue'
import { GRID_STEP, guideDrag, selectionBox } from '../src/components/skins/latent/outline/outline-guides.js'
import { useOutlineArrange } from '../src/components/skins/latent/outline/useOutlineArrange.js'

const box = (x,y,w=60,h=32) => ({ x,y,w,h })
test('按整个选区吸附，中心、边缘按屏幕像素设阈值', () => {
  const area = selectionBox([box(0,0),box(80,40)])
  assert.deepEqual(area,box(0,0,140,72))
  const drag = guideDrag(area,[box(160,80,80,36)],2,Math.round)
  assert.equal(drag(158,140).dx,160)
  assert.equal(drag(157,140).dx,157)
  assert.equal(drag(131,140).dx,130)
  assert.equal(drag(99,140).dx,100)
  assert.equal(drag(0,78).dy,80)
  assert.equal(drag(0,77).dy,77)
})

test('相邻卡之间和两端都提供等距指示，错开的其他行不干扰', () => {
  const rect = box(0,0)
  const between = guideDrag(rect,[rect,box(180,0),box(62,200)],1,Math.round)(88,0)
  assert.equal(between.dx,90)
  assert.deepEqual(between.guides.filter(g=>g.gap).map(g=>g.x2-g.x1),[30,30])
  const drag = guideDrag(rect,[box(0,0),box(90,0)],1,Math.round)
  assert.equal(drag(178,0).dx,180)
  assert.equal(drag(-88,0).dx,-90)
  const col = guideDrag(rect,[box(0,0),box(0,40)],1,Math.round)(0,81)
  assert.equal(col.dy,80)
  assert.equal(col.guides.filter(g=>g.gap).length,2)
})

test('网格只吸附发生移动的轴，不改变原始卡片间距', () => {
  const drag = guideDrag(box(5,13),[],1,v=>Math.round(v/GRID_STEP)*GRID_STEP)
  assert.deepEqual(drag(22,0),{dx:19,dy:0,guides:[]})
})

function harness(){
  const rows = [
    {id:'a',workId:'w',kind:'event',canvasX:0,canvasY:0,rels:[]},
    {id:'b',workId:'w',kind:'note',canvasX:106,canvasY:28,rels:[]},
    {id:'c',workId:'w',kind:'event',canvasX:380,canvasY:80,rels:[]}
  ]
  const calls = [], work = {
    work:{id:'w'},olnodes:rows,canvasPrefs:{},olnodeApplyBoard(board,patch){
      calls.push(patch)
      return true
    }
  }
  let uid=0
  const ctx = {
    work,picked:reactive(new Set(['a','b'])),scopeId:ref(null),viewMulti:ref(true),
    boardData:{current:shallowRef({workId:'w',version:1,members:{},bands:[],areas:[],revision:1})},
    composition:{multiPick:ref(null),disabled:ref(false)},
    layerLayout:shallowRef({offsets:new Map()}),frozenOffsets:shallowRef(null),visNodes:shallowRef(rows),
    dragPos:new Map(),draggingId:ref(null),zoom:ref(2),tx:ref(0),ty:ref(0),canvasEl:ref({clientWidth:920,clientHeight:700}),
    rawPosition:n=>({x:n.canvasX,y:n.canvasY}),rectOf:n=>box(n.canvasX,n.canvasY),
    canMoveCard:n=>!!n&&!n.locked,nodeById:id=>rows.find(row=>row.id===id),
    snap:Math.round,busy:()=>false,uid:()=> 'new'+(++uid),
    pointerGesture:(e,move,end,cancel)=>{ctx.gesture={move,end,cancel}},
    togglePick:id=>ctx.picked.delete(id),fit:b=>ctx.fitBox=b
  }
  const a = useOutlineArrange(ctx)
  const drag = () => {
    a.start({clientX:10,clientY:10},rows[0])
    ctx.gesture.move({clientX:82,clientY:60})
    return ctx.gesture
  }
  return {ctx,a,rows,calls,drag}
}

test('拖动仅更改预览，取消无写入，松手单次提交，点击保留切换勾选', () => {
  const {ctx,rows,calls,drag,a}=harness()
  const g=drag()
  assert.equal(calls.length,0)
  assert.deepEqual(ctx.dragPos.get('a'),{x:36,y:25})
  assert.deepEqual(ctx.dragPos.get('b'),{x:142,y:53})
  g.cancel()
  assert.equal(ctx.dragPos.size,0)
  assert.equal(calls.length,0)
  drag().end({},true)
  assert.equal(calls.length,1)
  assert.deepEqual(calls[0].map(p=>p.id),['a','b'])
  assert.equal(ctx.dragPos.size,0)
  a.start({},rows[0])
  ctx.gesture.end({},false)
  assert.deepEqual([...ctx.picked],['b'])
})

test('拖动中锁稿、换书或节点变化则取消整次提交', t => {
  const warnings=[]
  const old=globalThis.window
  globalThis.window={$msg:{warning:t=>warnings.push(t)}}
  t.after(()=>{if(old)globalThis.window=old;else delete globalThis.window})
  for(const mutate of [
    ({rows})=>{rows[1].locked=true},
    ({rows})=>{rows[1].canvasX=44},
    ({ctx})=>{ctx.work.work={id:'w2'}},
    ({ctx})=>{ctx.picked.delete('a')}
  ]){
    const h=harness(),g=h.drag()
    mutate(h)
    g.end({},true)
    assert.equal(h.calls.length,0)
    assert.equal(h.ctx.dragPos.size,0)
  }
  assert.equal(warnings.length,4)
})

test('方向键微调、对齐、聚焦和复制按同一选择处理，混合区域选择不写入', () => {
  const {a,ctx,calls}=harness()
  const key=(key,options={})=>a.key({key,preventDefault(){},...options})
  a.command('fit')
  assert.deepEqual(ctx.fitBox,box(0,0,166,60))
  assert.equal(calls.length,0)
  a.command('left')
  assert.deepEqual(calls[0],[{id:'b',canvasX:0,canvasY:28}])
  assert.equal(key('ArrowRight'),true)
  assert.deepEqual(calls[1].map(p=>p.canvasX),[8,114])
  key('ArrowUp',{shiftKey:true})
  assert.deepEqual(calls[2].map(p=>p.canvasY),[-24,4])
  ctx.composition.multiPick.value={bandIds:['row']}
  assert.equal(key('d',{ctrlKey:true}),false)
  assert.equal(calls.length,3)
  ctx.composition.multiPick.value=null
  key('d',{ctrlKey:true})
  assert.deepEqual([...ctx.picked],['new1','new2'])
  assert.equal(calls.length,4)
})
