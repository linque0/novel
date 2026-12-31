import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse, compileScript, compileStyle } from '@vue/compiler-sfc'
import { createRenderer, reactive, nextTick } from 'vue'
import { validateBoard, emptyBoard } from '../src/services/outline-board.js'
import {
  attachSketch, projectSketches, shiftSketch, simplifyStroke, sketchBounds, sketchPath, sketchHit,
  sketchLasso, sketchFont
} from '../src/components/skins/latent/outline/outline-sketch.js'

const stroke = (id,kind,points)=>({id,kind,points,width:3,color:'#fafafa',opacity:.4,scopeId:null,anchorId:null})
const item = row=>({row,bounds:sketchBounds(row)})

test('草图的收笔简化保留拐角和首尾，锯齿长线有上限',()=>{
  const path=Array.from({length:100},(_,i)=>[i,0])
  path.push([99,80],[99,90])
  assert.deepEqual(simplifyStroke(path),[[0,0],[99,0],[99,90]])
  const long=Array.from({length:5000},(_,i)=>[i,i%2?50:0])
  const result=simplifyStroke(long)
  assert.equal(result.length,4096)
  assert.deepEqual(result.at(-1),long.at(-1))
  assert.deepEqual(simplifyStroke([[5,5]]),[[5,5]])
})

test('投影跟随卡片和层级，隐藏卡不残留笔迹，解附着保持当前位置',()=>{
  const marks=[stroke('a','rect',[[100,140],[140,160]]),stroke('b','pen',[[2,4]])]
  const positions=new Map([['host',{x:77,y:90}]])
  const attached=attachSketch(marks[0],null,'host',positions)
  assert.deepEqual(attached.points,[[23,50],[63,70]])
  assert.deepEqual(projectSketches([attached,...marks],'inner',new Map()),[])
  positions.set('host',{x:80,y:100})
  const [moved]=projectSketches([attached,...marks],'inner',positions)
  assert.deepEqual(moved.points,[[103,150],[143,170]])
  const detached=attachSketch(moved,'inner',null,positions)
  assert.deepEqual(projectSketches([detached],'inner',new Map()),[detached])
  assert.deepEqual(shiftSketch(detached,1,1).points,[[104,151],[144,171]])
  assert.equal(attachSketch(detached,'inner','missing',positions),null)
  assert.deepEqual(marks[0].points,[[100,140],[140,160]])
})

test('形状的导出和选择共用几何，空心形状的中心不命中',()=>{
  const shapes=['rect','ellipse','line','arrow','highlighter','pen'].map(kind=>stroke(kind,kind,[[0,0],[100,100]]))
  for (const s of shapes) {
    assert.ok(sketchPath(s).startsWith('M'))
    const empty=['rect','ellipse'].includes(s.kind)
    assert.equal(sketchHit([item(s)],[50,50],2),empty?undefined:s.id)
    if (empty) assert.equal(sketchHit([item(s)],[50,0],1),s.id)
  }
  const text={...stroke('text','text',[[8,15]]),text:'谁在值班？'}
  assert.equal(sketchPath(text),'')
  assert.ok(sketchBounds(text).w>=5*sketchFont(text))
  assert.equal(sketchHit([item(text)],[11,11],2),'text')
  assert.deepEqual(sketchLasso([...shapes.map(item),item(text)],[[-5,30],[125,30],[125,90],[-5,90]]),new Set(shapes.map(s=>s.id)))
})

// 运行真实 SFC 的手势，宿主、帧、库和保存均为内存替身。
async function mount(t) {
  const file=new URL('../src/components/skins/latent/outline/OutlineSketch.vue',import.meta.url)
  const {descriptor,errors}=parse(readFileSync(file,'utf8'))
  assert.deepEqual(errors,[])
  for (const s of descriptor.styles) assert.deepEqual(compileStyle({filename:file.pathname,id:'sketch',source:s.content,scoped:s.scoped}).errors,[])
  const script=compileScript(descriptor,{id:'sketch'}).content
    .replace(/from ['"]vue['"]/g,'from '+JSON.stringify(import.meta.resolve('vue')))
    .replace(/from ['"]\.\/outline-sketch.js['"]/g,'from '+JSON.stringify(new URL('outline-sketch.js',file)))
    .replace(/import .*?useWorkStore.*?from.*$/m,'const useWorkStore=()=>globalThis.__sketchStore')
    .replace(/import .*?uid.*?from.*$/m,'let serial=0;const uid=()=>"pen-"+ ++serial')
    .replace(/import Glyph from.*$/m,'const Glyph={}')
  const mod=await import('data:text/javascript;base64,'+Buffer.from(script).toString('base64'))
  const calls=[],warnings=[]
  const props=reactive({active:true,scope:null,disabled:false,zoom:2,tx:10,ty:20,
    board:emptyBoard('w'),names:[],positions:new Map(),rows:[]})
  globalThis.window=Object.assign(new EventTarget(),{$msg:{warning:m=>warnings.push(m)}})
  globalThis.requestAnimationFrame=()=>1
  globalThis.cancelAnimationFrame=()=>{}
  globalThis.__sketchStore=reactive({work:{id:'w'},canvasPrefs:{},olnodeCanWrite:()=>true,
    olnodeApplyBoard(board){
      validateBoard(board,'w',[])
      calls.push(board.sketches)
      props.board={...board,revision:board.revision+1}
      props.rows=props.board.sketches
      return true
    }})
  let scene
  const {createApp}=createRenderer({insert(){},remove(){},createComment:()=>({})})
  const app=createApp({setup(){
    scene=mod.default.setup(props,{expose(){},emit(){}})
    return ()=>null
  }})
  app.mount({})
  t.after(()=>{
    app.unmount()
    for(const k of ['__sketchStore','window','requestAnimationFrame','cancelAnimationFrame'])delete globalThis[k]
  })
  const currentTarget={setPointerCapture(){},getBoundingClientRect:()=>({left:20,top:40})}
  const event=(x,y)=>({currentTarget,pointerId:4,button:0,isPrimary:true,clientX:x*2+30,clientY:y*2+60})
  return {calls,props,warnings,scene,event,store:globalThis.__sketchStore}
}

test('画笔、荧光和几何均在松手时写一次，取消不写入，橡皮只擦批注',async t=>{
  const {scene:s,calls,event:e}=await mount(t)
  s.down(e(0,0));s.move(e(12,15));s.cancel();s.up(e(18,18))
  assert.equal(calls.length,0)
  const tools=['pen','highlighter','rect','ellipse','arrow','line']
  for(const [i,tool] of tools.entries()){
    s.activate(tool)
    s.down(e(i*60,0));s.move(e(i*60+15,15))
    assert.equal(calls.length,i)
    s.up(e(i*60+30,30))
    await nextTick()
    assert.equal(calls.length,i+1)
    assert.equal(calls[i].at(-1).kind,tool)
    assert.deepEqual(calls[i].at(-1).points.at(-1),[i*60+30,30])
  }
  s.activate('erase')
  s.down(e(0,0));s.move(e(60,0));s.up(e(60,0))
  await nextTick()
  assert.equal(calls.length,7)
  assert.deepEqual(calls.at(-1).map(row=>row.kind),tools.slice(2))
})

test('套索、整体移动、修改样式和删除均为整批提交',async t=>{
  const {scene:s,calls,event:e}=await mount(t)
  for (const x of [10,60,200]) {s.down(e(x,30));s.up(e(x+5,40));await nextTick()}
  s.activate('lasso')
  s.down(e(0,0));s.move(e(100,0));s.move(e(100,100));s.move(e(0,100));s.up(e(0,0))
  assert.equal(s.chosen.value.size,2)
  s.down(e(10,30));s.up(e(30,50));await nextTick()
  assert.deepEqual(calls.at(-1).map(row=>row.points[0]),[[30,50],[80,50],[200,30]])
  s.changeStyle('width',9)
  await nextTick()
  assert.deepEqual(calls.at(-1).map(row=>row.width),[9,9,3])
  assert.ok(s.shortcut({key:'Delete',preventDefault(){}}))
  assert.equal(calls.at(-1).length,1)
  assert.equal(calls.length,6)
})

test('失焦、锁定、隐藏、只读和换书时不写入',async t=>{
  const {scene:s,calls,event:e,props,store,warnings}=await mount(t)
  s.down(e(1,5));window.dispatchEvent(new Event('blur'));s.up(e(20,8))
  props.disabled=true;s.down(e(0,0));s.up(e(50,50))
  props.disabled=false
  for(const k of ['sketchHidden','sketchLocked']){
    store.canvasPrefs[k]=true
    s.down(e(0,0));s.up(e(20,8))
    store.canvasPrefs[k]=false
  }
  await nextTick()
  s.down(e(1,5));store.work={id:'other'};s.up(e(30,50))
  assert.equal(calls.length,0)
  assert.equal(warnings.length,1)
})
