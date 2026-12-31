// 纯布局和手势边界，不访问用户作品。
import assert from 'node:assert/strict'
import test from 'node:test'
import { reactive } from 'vue'
import { frameAt, frameCamera, useOutlineFrames } from '../src/components/skins/latent/outline/useOutlineFrames.js'
import {
  outlineToolbarLayout,
  resizedCamera,
  focusShortcut
} from '../src/components/skins/latent/outline/outline-layout.js'
import { outlineCapabilities } from '../src/components/skins/latent/outline/outline-rollout.js'
import { canvasToolShortcut, chapterChoices, findChapterChoices, miniWheelAction, repeatableTool, zoomAtCenter } from '../src/components/skins/latent/outline/outline-tool-actions.js'
const layout = (width, focus = false, stage = 'reading') =>
  outlineToolbarLayout({ width, height: 760, focus, capabilities: outlineCapabilities(stage) })
test('单行布局按可用空间折叠，不显示未开放的分栏工具', () => {
  assert.equal(layout(1200).headHeight, 52)
  assert.equal(layout(480).headHeight, 48)
  assert.equal(layout(1200, true).headHeight, 0)
  assert.equal(layout(1200).visibleTools.includes('bands'), false)
  assert.deepEqual(layout(1200, false, 'bands').visibleTools, [
    'select',
    'multi',
    'event',
    'note',
    'cite',
    'textbox',
    'anchor',
    'volume',
    'container',
    'bands'
  ])
  for (const width of [320, 460, 660, 814, 1099, 1100, 1440]) {
    const s = layout(width, false, 'bands')
    assert.ok(s.bottomInset <= 76)
    for (const item of ['select', 'multi', 'event', 'container', 'bands'])
      assert.ok(s.visibleTools.includes(item))
    assert.equal(new Set([...s.visibleTools, ...s.overflowTools]).size, 10)
    assert.ok(s.dockWidth + s.zoomWidth + 20 <= width)
  }
})
test('切换专注后同一世界点仍在中心，恢复不改相机', () => {
  const base = { tx: 87, ty: -42, zoom: 0.63 },
    from = { w: 744, h: 585 },
    to = { w: 1342, h: 744 }
  const focused = resizedCamera(base, from, to)
  assert.equal(focused.tx - base.tx, 299)
  assert.deepEqual(resizedCamera(focused, to, from), base)
})
test('F 避让输入、组字、弹窗和系统快捷键', () => {
  const f = { key: 'f', target: {} }
  assert.ok(focusShortcut(f))
  for (const override of [
    { key: 'a' },
    { shiftKey: true },
    { ctrlKey: true },
    { altKey: true },
    { metaKey: true },
    { isComposing: true },
    { repeat: true },
    { defaultPrevented: true },
    { target: { isContentEditable: true } },
    { target: { closest: () => true } }
  ]) {
    assert.ok(!focusShortcut({ ...f, ...override }))
  }
})

test('连续放置仅支持事件、便签和文本框，不会重复绑定章节或引用', () => {
  assert.deepEqual(['event','note','textbox','anchor','volume','cite','container','row'].filter(repeatableTool),
    ['event','note','textbox'])
})

test('空格抓手、速查保护输入法和键盘操作', () => {
  assert.equal(canvasToolShortcut({key:' '}), 'pan')
  assert.equal(canvasToolShortcut({key:'?',shiftKey:true}), 'help')
  for (const key of [' ', '?']) {
    for (const extra of [{ctrlKey:true},{altKey:true},{metaKey:true},{isComposing:true},{keyCode:229},
      {target:{isContentEditable:true}},{target:{closest:()=>true}},{defaultPrevented:true}]) {
      assert.equal(canvasToolShortcut({key,...extra}),null)
    }
  }
})

test('主画布缩放中心不漂移，小画布按偏好换算位移，默认保留直接滚轮缩放', () => {
  const camera = {tx:40,ty:140,zoom:0.5}
  const viewport = {w:720,h:460}
  const changed = zoomAtCenter(camera,viewport,1.5)
  assert.deepEqual(zoomAtCenter({...changed,zoom:1.5},viewport,.5),{tx:40,ty:140})
  const scroll={deltaX:10,deltaY:-20}
  assert.deepEqual(miniWheelAction(scroll,false,.5),{factor:1.12})
  assert.deepEqual(miniWheelAction(scroll,true,.5),{dx:-20,dy:40})
  assert.deepEqual(miniWheelAction({...scroll,ctrlKey:true},true,.5),{factor:1.12})
})

test('章节选择器按卷、序号与标题搜索全书，不访问章节正文', () => {
  const chapters = Array.from({length:112},(_,i)=>({
    title: i===79?'灯塔熄灭':i===1?'港口80号':'无题',
    id:'c'+i,volumeId:i>40?'b':'a',
    get text(){ throw new Error('不应读取稿件') }
  }))
  const rows = chapterChoices(chapters,[{id:'a',title:'开篇'},{id:'b',title:'终幕'}])
  assert.equal(rows.length,112)
  assert.equal(findChapterChoices(rows,'80')[0].id,'c79')
  assert.equal(findChapterChoices(rows,'终幕 灯塔')[0].id,'c79')
  assert.equal(findChapterChoices(rows,'第112章')[0].id,'c111')
  assert.deepEqual(findChapterChoices(rows,'开篇 灯塔'),[])
})

function frameFixture() {
  const warnings=[]
  const layers=new Map([['layer',{id:'layer',kind:'container'}]])
  const work=reactive({work:{id:'book'},canvasPrefs:{},saveCanvasPrefs:async()=>{}})
  let id=0
  const camera={scopeId:null,x:100,y:200,zoom:.8}
  const frames=useOutlineFrames({
    work,uid:()=>String(++id),nodeById:key=>layers.get(key),warn:text=>warnings.push(text),
    capture:()=>({...camera,workId:work.work.id}),
    visit:({x,y,zoom,scopeId})=>Object.assign(camera,{x,y,zoom,scopeId}),blocked:()=>false
  })
  return {frames,camera,work,warnings,layers}
}

test('取景框以世界坐标保存，窗口变窄后保留中心与缩放',()=>{
  const view=frameAt('book','layer',{tx:40,ty:100,zoom:.5},{w:800,h:600})
  assert.deepEqual(frameCamera(view,{w:400,h:400}),{tx:-160,ty:0,zoom:.5})
  assert.equal(frameAt('book',null,{tx:40,ty:100,zoom:0},{w:800,h:600}),null)
})

test('取景框可以命名、调序、跨层复盘、返回起点，浏览历史不写入书签',async()=>{
  const {frames,camera,work}=frameFixture()
  assert.ok(await frames.change('save',null,'开篇'))
  camera.scopeId='layer'
  camera.x=900
  assert.ok(await frames.change('save',null,'追逐'))
  assert.ok(await frames.change('rename','2','终章'))
  assert.ok(await frames.change('up','2'))
  assert.deepEqual(frames.saved.map(x=>x.name),['终章','开篇'])
  camera.x=2700
  const prefs=JSON.stringify(work.canvasPrefs)
  frames.play('2')
  assert.equal(camera.x,900)
  frames.play(frames.next)
  assert.equal(camera.scopeId,null)
  assert.equal(frames.previous,'2')
  frames.returnToOrigin()
  assert.equal(camera.x,2700)
  assert.ok(frames.travel('back'))
  assert.equal(camera.x,100)
  assert.ok(frames.travel('forward'))
  assert.equal(camera.x,2700)
  assert.equal(JSON.stringify(work.canvasPrefs),prefs)
  assert.ok(await frames.change('remove','2'))
  assert.equal(frames.saved.length,1)
})

test('取景框和历史按作品隔离，失效容器不跳转，写入失败保留旧记录',async()=>{
  const {frames,camera,work,warnings,layers}=frameFixture()
  camera.scopeId='layer'
  await frames.change('save',null,'初始')
  frames.remember()
  camera.scopeId=null
  layers.clear()
  frames.play('1')
  assert.equal(camera.scopeId,null)
  assert.match(warnings[0],/已移除/)
  work.saveCanvasPrefs=async()=>{throw Error('write failed')}
  assert.equal(await frames.change('rename','1','不会保存'),false)
  assert.equal(frames.saved[0].name,'初始')
  work.work={id:'other'}
  assert.equal(frames.canBack,false)
  assert.equal(frames.saved.length,0)
  assert.equal(await frames.change('save',null,'新作'),false)
  assert.equal(work.canvasPrefs.frames[0].name,'初始')
})
