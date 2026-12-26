// node --test tools/outline-containers-test.mjs。只计算内存几何，不访问作者作品。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { parse, babelParse } from '@vue/compiler-sfc'
import { containerRemovalText } from '../src/components/outline/container-view.js'
import { SCOPE_METRICS, displayNodes, isFreeContainer, freeContentBox, buildLayerLayout, projectRelations } from '../src/components/skins/latent/outline/outline-scope.js'
import { containsCardCenter, growFrame, planArrangement, chapterRanks, enclosingFrame, expandedFrames, groupHint, arrangements } from '../src/components/skins/latent/outline/outline-containers.js'

const source = readFileSync(new URL('../src/components/skins/latent/outline/OutlineCanvas.vue',import.meta.url),'utf8')
const code = parse(source).descriptor.scriptSetup.content
const body = babelParse(code,{ sourceType:'module' }).program.body
function action(name, env) {
  const fn = body.find(n => n.type === 'FunctionDeclaration' && n.id.name === name)
  return Function(...Object.keys(env), code.slice(fn.start, fn.end) + '\nreturn ' + name)(...Object.values(env))
}
const box = (id = 'a', fields = {}) => ({ id, title:id, kind:'container', containerPreset:'box',
  canvasX:100,canvasY:100,freeW:560,freeH:480,...fields })
const card = (id, x, y, fields = {}) => ({ id, title:id, x, y, w:160, h:90, ...fields })
const overlap = (a,b) => a.x < b.x+b.w && a.x+a.w > b.x && a.y < b.y+b.h && a.y+a.h > b.y

test('在视口下沿开合一百次，邻卡、分区坐标与用户的视野保持不动', () => {
  const section = box('section', { canvasY: 420 })
  const other = card('other', 128, 600)
  const before = structuredClone([section, other])
  const camera = { value: 0 }
  const expanded = new Set()
  const toggle = action('toggleInline', {
    nodeById: () => section, isFreeContainer, ty: camera,
    isExpanded: id => expanded.has(id),
    setExpanded: (id, open) => open ? expanded.add(id) : expanded.delete(id)
  })
  for (let i = 0; i < 100; i++) {
    toggle(section.id)
    assert.ok(expanded.has(section.id))
    toggle(section.id)
    assert.ok(!expanded.has(section.id))
  }
  assert.deepEqual([section, other], before)
  assert.equal(camera.value, 0)
})

test('分区内容命中、20px 微扩和 48px 脱离互不干扰', () => {
  const frame = Object.freeze({ x: 100, y: 100, w: 540, h: 280 })
  const out = { x: 600, y: 154, w: 176, h: 104 }
  assert.equal(containsCardCenter(frame, { ...out, x: 120, y: 80 }), false)
  assert.equal(containsCardCenter(frame, out), false)
  assert.equal(containsCardCenter(frame, out, 48), true)
  assert.equal(containsCardCenter(frame, { ...out, x: 601 }, 48), false)
  assert.deepEqual(growFrame(frame, out), { ...frame, w: 696 })
  assert.deepEqual(growFrame(frame, { ...out, x: 80, y: 84 }), { x: 60, y: 30, w: 580, h: 350 })
})

test('compact 旧作品的无坐标子卡按网格显示，读入时不改数据', () => {
  const nodes = [box('p', { containerLayout: 'compact' }),
    ...Array.from({ length: 7 }, (_, i) => ({ id: String(i), kind: 'event', parentId: 'p', canvasX: null, canvasY: null }))]
  const original = structuredClone(nodes)
  const shown = displayNodes(nodes)
  const cards = shown.slice(1).map(n => ({ x: n.canvasX, y: n.canvasY, w: 176, h: 104 }))
  for (const r of cards) assert.ok(!cards.some(other => r !== other && overlap(r, other)))
  assert.deepEqual(nodes, original)
})

test('旧作品和子画布返回只扩展显示边界，嵌套事件原坐标不变', () => {
  const nodes=[box(),box('b',{ parentId:'a' }),{id:'c',parentId:'b',kind:'event',canvasX:-130,canvasY:840}]
  const old=structuredClone(nodes)
  const frames=expandedFrames(nodes,new Set(['a','b']),()=>({w:150,h:80}))
  assert.ok(frames.get('a').x < frames.get('b').x)
  assert.ok(frames.get('a').y+frames.get('a').h>920)
  assert.deepEqual(nodes,old)
  assert.equal(expandedFrames(nodes,new Set(),()=>({})).size,0)
})

test('快速分组包围原卡，五种排布保留固定位置与实际卡片尺寸，预览不写入', () => {
  const cards=[card('x',140,280,{pin:true}),card('y',320,270,{h:130}),card('z',180,530,{w:180})]
  const frame=enclosingFrame(cards)
  const area=freeContentBox(box(),frame)
  assert.ok(cards.every(c=>c.x>=area.x&&c.y>=area.y&&c.x+c.w<=area.x+area.w&&c.y+c.h<=area.y+area.h))
  const lanes=[{node:box(),cards}], before=structuredClone(lanes)
  for(const [mode] of arrangements) {
    const result=planArrangement(lanes,mode)
    assert.ok(!result.error,mode)
    const [layout]=result.frames
    assert.deepEqual(layout.cards.find(c=>c.pin),cards[0])
    for (const c of layout.cards) {
      const original=cards.find(o=>o.id===c.id)
      assert.equal(c.w,original.w)
      assert.equal(c.h,original.h)
      assert.ok(c.x+c.w<=layout.x+layout.w && c.y+c.h<=layout.y+layout.h)
      assert.ok(!layout.cards.some(other=>other!==c&&overlap(c,other)),mode)
    }
  }
  assert.deepEqual(lanes,before)
})

test('按章节对齐两条故事线，缺席章节留空，未关联事件靠后，固定内容不会被跨线重排', () => {
  const chapters=[{id:'early',title:'早'},{id:'late',title:'晚'}]
  const ranks=chapterRanks([{id:'x',chapter:'早'},{id:'y',chapter:'晚'},{id:'a1',kind:'anchor',refId:'late'}],
    chapters,[{owner:{id:'z'},rel:{toId:'a1'}}])
  const lanes=[{node:box('a',{containerPreset:'lane-h'}),cards:[card('y',180,0),card('x',0,0)]},
    {node:box('b',{containerPreset:'lane-h',canvasX:240}),cards:[card('u',0,0),card('z',30,0)]}]
  const [a,b]=planArrangement(lanes,'chapter',[],ranks).frames
  assert.equal(a.cards.find(c=>c.id==='y').x,b.cards.find(c=>c.id==='z').x)
  assert.ok(b.cards.find(c=>c.id==='u').x>b.cards.find(c=>c.id==='z').x)
  assert.ok(!overlap(a,b))
  lanes[0].cards[0].pin=true
  assert.ok(planArrangement(lanes,'chapter',[],ranks).error)
})

test('分支依照推进顺序分列，单行超宽会阻止提交', () => {
  const cards=['a','b','c'].map(id=>card(id,0,0))
  const entries=['b','c'].map(toId=>({owner:{id:'a'},rel:{toId,kind:'因果'}}))
  const [a,b,c]=planArrangement([{node:box(),cards}],'tree',entries).frames[0].cards
  assert.ok(a.x<b.x && b.x===c.x && b.y<c.y)
  assert.ok(planArrangement([{node:box(),cards:[card('wide',0,0,{w:5000})]}],'row').error)
})

test('折叠后跨容器的因果和伏笔汇总，展开后恢复原线和标签', () => {
  const nodes=[box('a'),box('b'),{id:'x',kind:'event',parentId:'a'},{id:'y',kind:'event',parentId:'b'}]
  const entries=['伏笔','因果'].map((kind,i)=>({owner:nodes[2],rel:{id:'rel'+i,toId:'y',kind,label:'信件'+i}}))
  const project=open=>projectRelations(entries,nodes,null,buildLayerLayout(nodes,null,new Set(open))).groups
  const groups=project([])
  assert.equal(groups.length,1)
  assert.equal(groups[0].relations.length,2)
  assert.match(groupHint(groups[0].relations,id=>id),/伏笔.*信件0\n.*因果.*信件1/)
  assert.equal(project(['a','b']).length,2)
})

test('框选、快速分组、解散快捷键与输入框互不抢焦点', () => {
  const picked=new Set()
  const env={viewMulti:{value:true},scopeId:{value:null},marquee:{value:null},picked,
    visNodes:{value:[card('x',20,20),card('y',220,20),card('z',450,20)]},rectOf:n=>n,
    pointerGesture(e,move,end){move({x:400,y:160});end({},true)},canvasPt:e=>e}
  action('beginPanOrSelect',env)({x:0,y:0,target:{closest:()=>false},button:0,preventDefault(){}})
  assert.deepEqual([...picked],['x','y'])
  const calls=[]
  const onKey=action('onKey',{...env,arrangeId:{},wrapOpen:{},settingsOpen:{},scopeMenuOpen:{},editText:{},placementDraft:{},
    document:{querySelector:()=>null},work:{},cancelGesture:null,confirmWrap:quick=>calls.push(quick),
    selectedObject:{value:box()},dissolveContainer:n=>calls.push(n.id)})
  const key={key:'g',ctrlKey:true,target:{},preventDefault(){}}
  onKey(key)
  onKey({...key,shiftKey:true})
  onKey({...key,target:{isContentEditable:true}})
  onKey({...key,isComposing:true})
  assert.deepEqual(calls,[true,'a'])
})

test('拖动按预览归组，Alt 锁定归属，取消和越界均不写入', () => {
  const target=box('large'), inner=box('small')
  const layouts={large:card('large',50,50,{w:600,h:500}),small:card('small',100,100,{w:300,h:220})}
  function run({altKey=false,cancel=false,x=130,parentId=null}={}) {
    const event = {id:'event',kind:'event',canvasX:0,canvasY:0,parentId}
    const nodeDrag={}, writes=[], preview={}
    const env={work:{olnodeDescendants:()=>[],olnodePushUndo:()=>writes.push('undo'),
      olnodeSetCanvas:()=>writes.push('move'),olnodeMoveTo(id,parent){writes.push(parent);return true}},
      linkStart:{}, dragPos:new Map(),dragSize:new Map(),laneSnapGuides:{},draggingId:{},nodeDrag,
      posOf:n=>({x:n.canvasX,y:n.canvasY}),containsCardCenter,growFrame,SCOPE_METRICS,insideContainer:()=>false,
      persistFrame:()=>{},
      editText:{},viewMulti:{},selectedEdgeKey:{},selectedJunctionKey:{},flowMode:{},scopeId:{value:null},
      renderNodes:{value:[target,inner]},zoom:{value:1},isFreeContainer,isExpanded:()=>true,flashIds:new Set(),
      sizeOf:()=>({w:50,h:40}),rectOf:n=>layouts[n.id],snap:x=>x,closeFloaters(){},
      nodeById:id=>[inner,target].find(n=>n.id===id),setTimeout(){},window:{},
      canvasEl:{value:{getBoundingClientRect:()=>({left:0,top:0,right:900,bottom:700})}},
      pointerGesture(e,move,end,abort){
        const to={clientX:x,clientY:140,altKey}
        move(to)
        Object.assign(preview,nodeDrag.value)
        if(cancel)abort()
        else end(to,true)
      }}
    action('onNodeDown',env)({button:0,clientX:0,clientY:0,target:{closest:()=>false},stopPropagation(){}}, event)
    assert.equal(env.dragPos.size,0)
    return {writes,preview}
  }
  const changed=run()
  assert.equal(changed.preview.targetLaneId,'small')
  assert.deepEqual(changed.writes,['undo','move','small'])
  assert.deepEqual(run({altKey:true}).writes,['undo','move'])
  assert.deepEqual(run({parentId:'small',x:720}).writes,['undo','move',null])
  assert.deepEqual(run({parentId:'small',x:720,altKey:true}).writes,['undo','move'])
  assert.deepEqual(run({cancel:true}).writes,[])
  assert.deepEqual(run({x:1000}).writes,[])
})

test('四边四角拖过最小尺寸时保留内容，不改变展开状态', () => {
  for(const dir of ['w','n','e','s','nw','ne','sw','se']) {
    const saved={}
    const env={isFreeContainer,SCOPE_METRICS,isExpanded:()=>true,
      rectOf:()=>({x:0,y:0,w:700,h:600}),posOf:()=>({x:0,y:0}),laneChildBounds:()=>({minX:50,minY:200,maxX:530,maxY:450}),
      resizing:{},dragSize:new Map(),dragPos:new Map(),
      zoom:{value:1},work:{olnodePushUndo(){},olnodeSetCanvas(){},olnodeSetSize(id,w,h){Object.assign(saved,{w,h})}},
      pointerGesture(e,move,end){move({clientX:dir.includes('w')?2000:-2000,clientY:dir.includes('n')?2000:-2000});end({},true)}}
    action('startResize',env)({button:0,clientX:0,clientY:0,stopPropagation(){},preventDefault(){}},box(),dir)
    if (/[ew]/.test(dir)) assert.equal(saved.w, dir.includes('w') ? 670 : 550)
    if (/[ns]/.test(dir)) assert.equal(saved.h, dir.includes('n') ? 454 : 470)
    assert.equal(env.dragSize.size,0)
  }
})

test('取消整理不写入，应用使用预览位置且只压一次历史', () => {
  const node=box(), cards=[card('a1',40,27),card('a2',25,189)]
  const rows=[node,...cards.map(c=>({id:c.id,parentId:node.id,canvasX:c.x,canvasY:c.y}))]
  const lanes=[{node,cards}],{frames}=planArrangement(lanes,'row')
  const nodeById=id=>rows.find(n=>n.id===id)
  let snapshots=0
  const work={canvasPrefs:{},olnodePushUndo(){snapshots++},saveCanvasPrefs(){},olnodeSetSize(){},olnodeDescendants:()=>[],
    olnodeSetCanvas(id,x,y){Object.assign(nodeById(id),{canvasX:x,canvasY:y})}}
  const env={work,arrangementLanes:{value:lanes},nodeById,arrangeId:{value:node.id},window:{},expandedSet:{value:new Set()},
    snapshotPositions:()=>null,settlePositions(){}}
  env.shiftNodeTree=action('shiftNodeTree',env)
  const apply=action('applyArrangement',env)
  apply(null)
  assert.equal(snapshots,0)
  apply(frames)
  assert.equal(snapshots,1)
  for(const c of frames[0].cards) assert.deepEqual([nodeById(c.id).canvasX,nodeById(c.id).canvasY],[c.x,c.y])
})

test('键盘删除显示全部九个后代，取消保留选择，组字和重复按键不触发', () => {
  const node=box(), messages=[]
  const work={selOlnodeId:node.id,olnodeDescendants:()=>Array.from({length:9},(_,id)=>({id})),
    olnodeRemove(){assert.fail('取消后不可删除')}}
  const onRemove=action('onRemove',{work,containerRemovalText,window:{confirm(message){messages.push(message);return false}}})
  const onKey=action('onKey',{work,onRemove,nodeById:()=>node,document:{querySelector:()=>null},arrangeId:{},wrapOpen:{},
    settingsOpen:{},scopeMenuOpen:{},editTitle:{},editText:{},edgeEdit:{},tagPop:{},connecting:{},citePick:{},
    branchDropMenu:{},selectedJunction:{},selectedEdge:{},visibleIdSet:{value:new Set([node.id])},cancelGesture:null})
  const event={key:'Delete',target:{},preventDefault(){}}
  onKey(event)
  onKey({...event,repeat:true})
  onKey({...event,isComposing:true})
  onKey({...event,target:{isContentEditable:true}})
  assert.equal(messages.length,1)
  assert.match(messages[0],/9 个模块/)
  assert.equal(work.selOlnodeId,node.id)
})

test('显式整理动画共享几何，快速切换、减少动态、隐藏和大图都能收尾', () => {
  const script=code.slice(code.indexOf('const movingRects ='),code.indexOf('const visNodes ='))
  const node={id:'a',x:0,y:0,w:10,h:12}, renderNodes={value:[node]}, doc={hidden:false}
  let step=null, reduced=false
  const env={shallowRef:value=>({value}),renderNodes,relationEntries:{value:[]},
    rectOf:n=>({...n}),prefersReducedMotion:()=>reduced,document:doc,performance:{now:()=>0},
    requestAnimationFrame:f=>{step=f;return 1},cancelAnimationFrame:()=>{step=null}}
  const {snapshotPositions,settlePositions,movingRects,stopContainerMotion}=Function(...Object.keys(env),
    script+';return {snapshotPositions,settlePositions,movingRects,stopContainerMotion}')(...Object.values(env))
  const start=snapshotPositions()
  node.y=500
  settlePositions(start)
  step(115)
  assert.ok(movingRects.value.get('a').y>0&&movingRects.value.get('a').y<500)
  step(240)
  assert.equal(movingRects.value,null)
  settlePositions(start)
  stopContainerMotion()
  assert.equal(step,null)
  settlePositions(start)
  doc.hidden=true
  step(15)
  assert.equal(movingRects.value,null)
  doc.hidden=false
  reduced=true
  assert.equal(snapshotPositions(),null)
  reduced=false
  renderNodes.value=Array(100).fill(node)
  assert.equal(snapshotPositions(),null)
})
