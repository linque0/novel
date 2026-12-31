// 只在内存中检查结构模板、真实弹窗处理函数及提交计划。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { computed, ref, watch } from 'vue'
import { parse, compileScript } from '@vue/compiler-sfc'
import { emptyBoard, planBoardChange } from '../src/services/outline-board.js'
import { flattenRelations } from '../src/components/outline/canvas-relations.js'
import * as model from '../src/components/skins/latent/outline/outline-story-templates.js'

const { builtInStories, inspectStory, captureStory, parseStoryOutline, insertStory } = model
function fixture() {
  let serial = 0
  const board = emptyBoard('book')
  const node = (id,patch) => ({
    id,workId:'book',parentId:null,title:'情节',text:'机密内容',html:'<img data-reader-asset="reader-123">',
    kind:'event',canvasX:100,canvasY:80,rels:[],sortOrder:5000,...patch
  })
  const pivot = {ownerId:'source-id',relId:'master',junctionId:'joint'}
  const nodes = [
    node('source-id',{rels:[{id:'master',toId:'box-id',kind:'伏笔',junctions:[{id:'joint',t:.63}],
      _out:[{id:'fork',fromJunction:pivot,toId:'note-id',kind:'冲突'}]},
      {id:'foreign',toId:'outside',kind:'关联'}]}),
    node('box-id',{kind:'container',outlineFrame:true,title:'谜团',canvasX:440,rels:[]}),
    node('note-id',{parentId:'box-id',kind:'cite',title:'人物原名',refId:'character:abc',
      rels:[{id:'answer',toJunction:pivot,toId:null}]}),
    node('outside',{title:'未选取的节点'})
  ]
  const request = {
    ids:['source-id','box-id'],board,workId:'book',scopeId:null,uid:()=> 'added'+(++serial),now:1000,
    center:{x:320,y:180}, valid:()=>true,
    cards:nodes.filter(n=>!n.parentId).map(n=>({id:n.id,x:n.canvasX,y:n.canvasY,w:210,h:150}))
  }
  return {request,nodes}
}

test('本书结构排除正文、附件、真实 ID、资料引用和跨选区边，内部宿主边和分叉完整重建', () => {
  const {nodes,request} = fixture()
  const before = structuredClone(nodes)
  const {story} = captureStory(nodes,request)
  assert.equal(story.rows.length,3)
  assert.doesNotMatch(JSON.stringify(story), /机密|<img|reader-123|人物原名|character:|source-id|box-id|note-id|未选取|foreign|master|joint/)
  assert.equal(story.rows[2].title,'引用占位')
  assert.equal(story.edges.length,3)
  const plan = insertStory(story,nodes,request)
  assert.deepEqual(nodes,before)
  const patch = planBoardChange({nodes,workId:'book',board:null},plan).nodePatch
  const [a,b,c] = patch
  assert.ok(a.sortOrder>5000 && b.sortOrder>a.sortOrder)
  assert.equal(a.canvasX-b.canvasX,-340)
  assert.equal(c.parentId,b.id)
  assert.deepEqual([c.refId,c.html,c.text],[null,null,''])
  const host = a.rels[0]
  const newRef = { ownerId:a.id,relId:host.id,junctionId:host.junctions[0].id }
  assert.deepEqual(c.rels[0].toJunction,newRef)
  assert.equal(host.junctions[0].t,.63)
  assert.deepEqual(host._out[0].fromJunction,newRef)
  assert.equal(host._out[0].toId,c.id)
  assert.equal(host._out[0].kind,'冲突')
  assert.ok(plan.bounds.x>=650)
})

test('内置模板可在现有容器插入，根节点落在目标层，内部连线只引用新卡片', () => {
  const {nodes,request} = fixture()
  for (const story of builtInStories) {
    const plan = insertStory(story,nodes,{...request,cards:[],scopeId:'box-id'})
    const patch = planBoardChange({nodes,workId:'book',board:null},plan).nodePatch
    const ids = new Set(patch.map(n=>n.id))
    for (const row of patch) assert.equal(plan.ids.includes(row.id) ? row.parentId==='box-id' : ids.has(row.parentId),true)
    for (const {rel} of flattenRelations(patch)) assert.ok(ids.has(rel.toId))
  }
})

test('缩进文本与 Markdown 往返保留每一层标题，不推断连线；异常缩进及过长输入不会截断入库', () => {
  const story = parseStoryOutline('幕一\n\t- 下雨\n\t\t1. 失踪\n\t- 追索\n幕二')
  const inspected = inspectStory(story)
  assert.deepEqual(inspected.levels,[0,1,2,1,0])
  assert.equal(story.rows[1].kind,'container')
  assert.deepEqual(story.edges,[])
  assert.deepEqual(parseStoryOutline(inspected.markdown),story)
  assert.throws(()=>parseStoryOutline('a\n  b\n        c'),/缩进/)
  assert.throws(()=>parseStoryOutline('a\n'.repeat(241)),/240/)
  assert.throws(()=>parseStoryOutline('a'.repeat(201)),/200/)
})

test('损坏的模板和循环宿主边不能插入，扩展字段不能覆盖工作区 ID、原文和引用', () => {
  const {request,nodes} = fixture()
  const story = structuredClone(builtInStories[0])
  Object.assign(story.rows[0],nodes[0])
  const n = insertStory(story,nodes,request).nodePatch[0]
  assert.notEqual(n.id,nodes[0].id)
  assert.equal(n.html,null)
  assert.equal(n.text,'')
  story.edges[0].start={edge:0,slot:0}
  story.edges[0].points=[{t:.7}]
  assert.throws(()=>insertStory(story,nodes,request))
  assert.throws(()=>insertStory(builtInStories[1],nodes,{...request,scopeId:'outside'}))
  assert.throws(()=>captureStory(nodes,{...request,ids:['box-id','note-id']}))
})

// 使用真实 SFC setup 绑定内存 Store，检查弹窗确认时的旧预览与转交锁。
function dialog(request,nodes) {
  const filename = 'OutlineStoryTemplates.vue'
  const path = new URL('../src/components/skins/latent/outline/'+filename,import.meta.url)
  const {descriptor} = parse(readFileSync(path,'utf8'),{filename})
  const {scriptSetupAst} = compileScript(descriptor,{id:filename,inlineTemplate:true})
  const script = scriptSetupAst.filter(s=>s.type!=='ImportDeclaration')
    .map(s=>descriptor.scriptSetup.content.slice(s.start,s.end)).join('\n')
  const plans = []
  const work = {
    olnodes:nodes,olnodeCanWrite:id=>work.locked!==id,
    olnodeApplyBoard:(board,nodePatch=[])=> {
      const change = planBoardChange({workId:'book',nodes,board:request.board.revision?request.board:null},{board,nodePatch})
      if (change) plans.push(change)
      return !!change
    }
  }
  const env = { ...model,computed,ref,watch,uid:request.uid,onMounted:()=>{},useWorkStore:()=>work,
    defineProps:()=>({request}),defineEmits:()=>()=>{},window:{} }
  const state = new Function(...Object.keys(env), script+'\nreturn {preview,apply,tab,selected,removing,name,message}')(...Object.values(env))
  return {work,plans,...state}
}

test('无分栏的旧书也能仅保存模板，存入和移除均不改原节点', () => {
  const {request,nodes} = fixture()
  const ui = dialog({...request,save:true},nodes)
  assert.equal(ui.preview.value.story.rows.length,3)
  ui.name.value='调查路径'
  assert.equal(ui.plans.length,0)
  ui.apply()
  assert.equal(ui.plans.length,1)
  const {board,nodePatch} = ui.plans[0]
  assert.equal(board.storyTemplates[0].title,'调查路径')
  assert.deepEqual(nodePatch,[])
  const remove = dialog({...request,board},nodes)
  remove.selected.value=builtInStories.length
  remove.removing.value=true
  remove.apply()
  assert.equal(remove.plans.length,1)
  assert.deepEqual(remove.plans[0].board.storyTemplates,[])
  assert.equal(board.storyTemplates.length,1)
})

test('预览后锁定任一下级、原选区更名或工作区失效，提交被整批拦截', () => {
  const {nodes,request} = fixture()
  const ui = dialog({...request,save:true},nodes)
  ui.name.value='保存'
  assert.equal(ui.preview.value.story.rows.length,3)
  ui.work.locked='note-id'
  ui.apply()
  assert.match(ui.message.value,/锁定/)
  ui.work.locked=null
  nodes[0].title='另一窗口的版本'
  ui.apply()
  assert.match(ui.message.value,/变更/)
  assert.equal(ui.plans.length,0)
  const stale = dialog({...request,valid:()=>false},nodes)
  stale.apply()
  assert.equal(stale.plans.length,0)
})
