import test from 'node:test'
import assert from 'node:assert/strict'
import { citationSummary, visibleCardSummary } from '../src/components/skins/latent/outline/outline-citation.js'
import {
  buildSceneExport, encodeSceneExport, exportSize, localArtwork, viewBounds
} from '../src/components/skins/latent/outline/outline-scene-export.js'

const card = (id,x,title=id)=>({
  id,kind:'event',title,summary:'发生在清晨',rect:{x,y:10,w:150,h:110}
})
const scene = () => ({
  viewport:{w:500,h:300},
  view:{x:250,y:150,zoom:1},frames:[{id:'last',x:860,y:100,zoom:2}],
  selection:new Set(['a','b']),proxies:[],blocks:[],sketches:[],
  nodes:[card('a',0,'晨雾 & <甲>'),card('b',260),card('c',780,'遗漏的地图')],
  edges:[{fromId:'a',toId:'b',d:'M150,60 L260,60',color:'#999999',width:1,
    a:{x:150,y:60},b:{x:260,y:60},heads:['260,60 252,58 252,62'],junctions:[],
    label:'回收',mid:{x:205,y:60}}]
})
test('导出尊重引用展示和封面，标题模式不读取笔记，固定摘录不回退到正文', async()=>{
  const s=scene(),source={kind:'cite',citeDisplay:{mode:'title'}}
  const hidden=()=>assert.fail('不能取用未展示的资料')
  const sources={card:n=>citationSummary(n,hidden,hidden,hidden),sub:hidden,plain:hidden}
  s.nodes[0].summary=visibleCardSummary(source,false,sources)
  assert.equal(s.nodes[0].summary,'')
  source.citeDisplay={mode:'excerpt',excerpt:'可见片段'}
  s.nodes[1].summary=visibleCardSummary(source,false,sources)
  assert.equal(visibleCardSummary({...source,readerCover:{src:'data'}},false,sources),'')
  assert.match((await buildSceneExport(s,{region:'view'})).svg,/可见片段/)
})

test('当前视野、整层、书签只导出对应内容，沿用坐标、路径、箭头与 XML 转义',async()=>{
  const s=scene()
  const before=structuredClone(s)
  const current=await buildSceneExport(s,{region:'view'})
  assert.match(current.svg,/viewBox="0 0 500 300"/)
  assert.match(current.svg,/晨雾 &amp; &lt;甲&gt;/)
  assert.match(current.svg,/M150,60 L260,60/)
  assert.match(current.svg,/260,60 252,58 252,62/)
  assert.match(current.svg,/回收/)
  assert.doesNotMatch(current.svg,/遗漏的地图/)
  const last=await buildSceneExport(s,{region:'frame:last'})
  assert.match(last.svg,/遗漏的地图/)
  assert.doesNotMatch(last.svg,/晨雾|回收/)
  assert.deepEqual(viewBounds(s.frames[0],s.viewport),{x:735,y:25,w:250,h:150})
  const full=await buildSceneExport(s)
  assert.equal(full.count,3)
  assert.equal((await encodeSceneExport(full,'svg')).content,full.svg)
  assert.deepEqual(s,before)
})
test('选区不含其他节点、分栏或无关批注，选中容器只保留可见内部卡片',async()=>{
  const s=scene()
  s.selection=new Set(['a'])
  s.blocks=[{rect:{x:460,y:0,w:900,h:800},title:'另一区域'}]
  s.nodes[0].expanded=true
  s.nodes[0].kind='container'
  const child=(id,x)=>({...card(id,x),clipId:'a',clip:{x:0,y:0,w:160,h:150}})
  s.nodes.push(child('内部卡',5),child('被裁掉',400))
  s.sketches=['草稿内容','批注文字'].map((text,i)=>({
    text,points:[[15,65]],anchorId:i?'a':null,kind:'text',color:'#000000',width:3,opacity:.5
  }))
  const hidden=await buildSceneExport(s,{region:'selection'})
  assert.doesNotMatch(hidden.svg,/回收|另一区域|遗漏的地图|被裁掉|草稿内容|批注文字/)
  assert.match(hidden.svg,/内部卡/)
  const withNotes=await buildSceneExport(s,{region:'selection',sketches:true})
  assert.doesNotMatch(withNotes.svg,/草稿内容/)
  assert.match(withNotes.svg,/批注文字/)
})
test('导出不执行卡片内容，屏蔽伪造图像、外链和危险样式，参考图默认不导出',async()=>{
  const s=scene()
  s.nodes[0].title='<script>'
  s.nodes[0].color='url(https://invalid)'
  s.nodes[0].cover={src:'https://invalid'}
  s.nodes.push({...card('ref',1030),kind:'note',cover:{src:'file:///do-not-read',reference:true}})
  s.edges[0].color='url(https://invalid)'
  s.edges[0].d='M4,8" onload="alert(1)'
  assert.equal((await buildSceneExport(s)).count,3)
  const photo=await buildSceneExport(s,{images:true})
  assert.equal(photo.missing,2)
  assert.doesNotMatch(photo.svg,/https:|file:|<script>|" onload="/)
  for (const value of ['data:image/svg+xml;base64,PPPP','data:image/png;base64,'+btoa('<svg width="100"/>'),'data:text/html,example','blob:data']) {
    assert.equal(localArtwork(value),false)
  }
  assert.ok(localArtwork('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA'))
})
test('超大画布不申请无限位图，空选区、无效取景框与切换作品会停止生成',async()=>{
  const huge=exportSize({x:0,y:0,w:81000,h:70000})
  assert.ok(huge.w<=8192 && huge.h<=8192 && huge.w*huge.h<=16e6)
  assert.throws(()=>exportSize({x:0,y:0,w:Infinity,h:90}),/范围/)
  await assert.rejects(buildSceneExport(scene(),{region:'frame:missing'}),/失效/)
  await assert.rejects(buildSceneExport({...scene(),selection:new Set()},{region:'selection'}),/没有/)
  await assert.rejects(buildSceneExport(scene(),{},()=>false),/取消/)
})

test('只在勾选后解码本地栅格，按卡片焦点与取景框交集裁切，输出不包含原始数据',async()=>{
  const s=scene()
  const src='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA'
  s.nodes=[{...card('partial',-50),kind:'note',cover:{reference:true,zoom:2,x:25,y:75,src}},card('other',260)]
  const draws=[],requests=[]
  const originalImage=globalThis.Image, originalDocument=globalThis.document
  try {
    globalThis.Image=class {
      naturalWidth=150
      naturalHeight=110
      async decode(){ requests.push(this.src) }
    }
    globalThis.document={createElement:kind=>{
      assert.equal(kind,'canvas')
      return {
        getContext:()=>({scale:()=>{},drawImage:(_, ...args)=>draws.push(args)}),
        toDataURL:()=> 'data:image/webp;base64,VEVTVA=='
      }
    }}
    assert.equal((await buildSceneExport(s,{region:'view'})).count,1)
    assert.deepEqual(requests,[])
    const result=await buildSceneExport(s,{region:'view',images:true})
    assert.equal(result.missing,0)
    assert.deepEqual(requests,[src])
    assert.deepEqual(draws,[[-87.5,-82.5,300,220]])
    assert.ok(!result.svg.includes(src))
    assert.match(result.svg,/<image x="0" y="10" width="100" height="110"/)
  } finally {
    if (originalImage===undefined) delete globalThis.Image
    else globalThis.Image=originalImage
    if (originalDocument===undefined) delete globalThis.document
    else globalThis.document=originalDocument
  }
})
