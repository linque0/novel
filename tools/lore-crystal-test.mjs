// 无宿主、无作者库。关系图只持有投影，视图偏好与作品数据分开验证。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeGraphStyles, graphStyleFor, changeGraphStyle, crystalLocation } from '../src/services/lore-graph.js'

test('旧偏好默认星轨，全局选择与单书覆盖可独立更改和撤回', () => {
  const original = { defaultStyle:'wrong', byWork:{ a:'crystal', b:'unknown' } }
  const pref = normalizeGraphStyles(original)
  assert.equal(graphStyleFor(undefined,'x'),'orbit')
  assert.equal(graphStyleFor(pref,'a'),'crystal')
  assert.equal(graphStyleFor(pref,'b'),'orbit')
  const next = changeGraphStyle(changeGraphStyle(pref,'b','orbit'),'', 'crystal')
  assert.equal(graphStyleFor(next,'b'),'orbit')
  assert.equal(graphStyleFor(next,'x'),'crystal')
  assert.equal(graphStyleFor(changeGraphStyle(next,'b','inherit'),'b'),'crystal')
  assert.deepEqual(pref,{defaultStyle:'orbit',byWork:{a:'crystal'}})
  assert.deepEqual(normalizeGraphStyles({byWork:JSON.parse('{"__proto__":"crystal","constructor":"orbit"}')}).byWork,{})
})

test('琉璃总览允许选中深层条目，移除节点时按路径回退，不跨作品', () => {
  const items = ['a','b','c','d'].map((id,i)=>({id,workId:'w',parentId:i?'abcd'[i-1]:null}))
  items.push({id:'z',workId:'x'})
  const locate = o=>crystalLocation(items,o,'w')
  assert.equal(locate({activeId:'d'}).rootId,null)
  const view=locate({rootId:'a',activeId:'d'})
  assert.deepEqual([view.rootId,view.selectedId,view.activeId],['a','d','d'])
  assert.deepEqual(locate({rootId:'c'}).rootPath,['a','b','c'])
  items[2].deletedAt=2
  assert.equal(locate({rootId:'c',rootPath:['a','b','c'],activeId:'z'}).rootId,'b')
  assert.equal(locate({rootId:'z',activeId:'z'}).activeId,null)
})

import { buildCrystalGraph } from '../src/components/skins/latent/lore/crystal/graph.js'
import { smartDepth, projectNetwork, layerEdges, ancestors, shortest } from '../src/components/skins/latent/lore/crystal/orbit-network.js'
import { sanitizeOrbitState, restoreOrbit, saveOrbit } from '../src/components/skins/latent/lore/crystal/orbit-state.js'
import { idleMotion } from '../src/components/skins/latent/lore/crystal/motion.js'

const live = (id, text, parentId = null) => ({ id, workId:'w', text, parentId })
const manual = { id:'m', workId:'w',fromKind:'mubu',fromId:'b',toKind:'mubu',toId:'e',label:'对峙',reverseLabel:'敌对',description:'旧盟约' }
const prefs = { hierarchy:true, formal:true, links:true, mentions:false }
function sample(){
  return {
    work:{id:'w',title:'群岛'},
    entries:[live('c','守灯人','b'),live('e','外城'),live('a','海港'),live('b','白塔','a'),
      live('d','内廷','e'),live('f','外城方向的守灯人 [[白塔]]','d'),
      {...live('gone','已删除'), deletedAt:1}, {...live('wrong','别的作品'),workId:'x'}],
    characters:[{id:'a',name:'守夜者',workId:'w'}],
    relationships:[manual,{...manual,id:'m2',fromKind:'character',fromId:'a',toId:'c',label:'巡视'}],
    chapters:[{id:'ch',workId:'w',title:'第1章',fmt:'text',content:'[[守灯人]]'}],
    outlines:[{id:'out',workId:'w',refId:'w',content:'[[白塔]]'}],
    olnodes:[{id:'ol',workId:'w',kind:'cite',refId:'mubu:c'}],
    snippets:[{id:'sn',workId:'w',content:'[[白塔]]'}]
  }
}
test('父节点优先，五类跨模块端点不串 ID，区分手动关系、引用和按需识别的文字提及',()=>{
  const book=sample(),before=structuredClone(book),g=buildCrystalGraph(book)
  assert.equal(g.localCount,6)
  assert.equal(g.maxDepth,3)
  assert.equal(g.nodes[g.ids.get('c')].parent,g.ids.get('b'))
  assert.equal(g.nodes[g.ids.get('a')].total,2)
  assert.deepEqual(g.nodes.filter(n=>n.external).map(n=>n.endpoint.kind).sort(),['chapter','character','olnode','outline','snippet'])
  assert.equal(g.links.find(l=>l.relationId==='m2').b,g.ids.get('c'))
  assert.equal(g.links.find(l=>l.relationId==='m').reverse,'敌对')
  assert.ok(g.links.some(l=>l.ref&&l.a===g.ids.get('f')&&l.b===g.ids.get('b')))
  assert.deepEqual(g.mentions().map(l=>[l.a,l.b]),[[g.ids.get('f'),g.ids.get('e')],[g.ids.get('f'),g.ids.get('c')]])
  assert.equal(g.mentions(),g.mentions())
  assert.deepEqual(book,before)
})
test('同名只接受明确目标，手动关联和双链同时存在时各自可筛选，不重复聚合端点',()=>{
  const book=sample()
  book.entries.push(live('g','白塔'),{...live('h','[[白塔]]'),html:'<span data-dl-target="mubu:b">白塔</span><span data-dl-target="character:a">守夜者</span>'})
  book.entries.find(n=>n.id==='c').html='<span data-dl-target="character:a">守夜者</span>'
  const g=buildCrystalGraph(book)
  const explicit=layerEdges(g,{...prefs,hierarchy:false,formal:false})
  assert.ok(explicit.every(l=>l.ref&&!l.tree&&!l.relationId))
  assert.ok(explicit.some(l=>l.a===g.ids.get('h')&&l.b===g.ids.get('b')))
  assert.equal(explicit.some(l=>l.a===g.ids.get('f')),false)
  assert.equal(g.nodes.filter(n=>n.endpoint.kind==='character').length,1)
  assert.ok(explicit.some(l=>l.a===g.ids.get('c')&&g.nodes[l.b].endpoint.kind==='character'))
  const author=layerEdges(g,{...prefs,hierarchy:false,links:false})
  assert.deepEqual(author.map(e=>e.relationId),['m','m2'])
  assert.equal(shortest(g.ids.get('a'),g.ids.get('c'),author),null)
})
test('收起显示后代数和真实关系，分支只引入直接外部目标，寻路遵循图层',()=>{
  const g=buildCrystalGraph(sample()),{nodes,ids}=g,parents=nodes.map(n=>ancestors(nodes,n.id))
  const all=layerEdges(g,prefs)
  const one=projectNetwork(nodes,parents,all,{branch:null},1)
  assert.equal(one.collapsed.get(ids.get('a')),2)
  const grouped=one.edges.find(l=>l.group.some(e=>e.relationId==='m'))
  assert.equal(grouped.aggregate,true)
  assert.equal(grouped.group.length,2)
  const branch=projectNetwork(nodes,parents,all,{branch:ids.get('b')},1)
  assert.ok(branch.outside.has(ids.get('e')))
  assert.ok(!branch.visible.has(ids.get('d')))
  assert.deepEqual(shortest(ids.get('a'),ids.get('e'),all),[ids.get('a'),ids.get('b'),ids.get('e')])
})
test('千条智能展开、密集图待机、按稳定 ID 恢复视角，持久化数据不含原文',()=>{
  const entries=Array.from({length:1000},(_,i)=>live('n'+i,'机密'+i,i===0?null:i<10?'n0':'n'+(1+i%9)))
  const g=buildCrystalGraph({work:{id:'w'},entries})
  assert.equal(smartDepth(g),2)
  assert.equal(idleMotion('gentle',g.localCount,999),null)
  const pos={cam:{yaw:1,pitch:.2,k:1.5,x:24,y:-1},offsets:{[g.ids.get('n9')]:[5,3,7]},depth:3}
  const snapshot=saveOrbit(g.nodes,{branch:g.ids.get('n0'),depth:3,views:{b0:pos},form:12,hierarchy:false})
  assert.equal(JSON.stringify(snapshot).includes('机密'),false)
  const again=buildCrystalGraph({work:{id:'w'},entries:entries.reverse()})
  const restored=restoreOrbit(again.nodes,sanitizeOrbitState(snapshot),-1,again.maxDepth)
  assert.equal(restored.hierarchy,false)
  assert.deepEqual(restored.views.b0.offsets[again.ids.get('n9')],[5,3,7])
  assert.equal(restored.views.b0.cam.k,1.5)
  assert.equal(sanitizeOrbitState({scope:'bad',poses:{}}),null)
})

import { createLoreGraphRepository } from '../src/db/lore-graph.js'
import { createRelationHistory, relationPatch } from '../src/services/lore-graph-relations.js'

function fixture() {
  const disk = {works:[{id:'w',title:'作品'}],characters:[],mubu:[live('b','塔'),live('e','城')],lorelinks:[manual],appconfig:[]}
  const db={transaction:(mode,tables,run)=>run()}
  let fail=false
  for (const [name,rows] of Object.entries(disk)) {
    const k=name==='appconfig'?'key':'id'
    const get=id=>structuredClone(rows.find(r=>r[k]===id))
    const del=id=>{const i=rows.findIndex(r=>r[k]===id);if(i>=0)rows.splice(i,1)}
    db[name]={get,delete:del,where:field=>({equals:v=>({toArray:()=>structuredClone(rows.filter(r=>r[field]===v))})}),
      put:r=>{if(fail)throw Error('磁盘失败');del(r[k]);rows.push(structuredClone(r))}}
  }
  return {repo:createLoreGraphRepository(db),db,disk,fail:()=>{fail=true}}
}

test('视角仅写本书独立偏好，原星轨、其他书和稿件保持不变',async()=>{
  const {repo,disk}=fixture()
  const original={key:'loreGalaxy:w',value:{positions:{b:1}}}
  disk.appconfig.push(original)
  await repo.saveView('w',{scope:'g',poses:{}})
  assert.deepEqual(await repo.readView('w'),{scope:'g',poses:{}})
  assert.equal(await repo.readView('other'),undefined)
  assert.deepEqual(disk.appconfig,[original,{key:'loreCrystal:v1:w',value:{scope:'g',poses:{}}}])
  assert.deepEqual(disk.lorelinks,[manual])
})

test('手动关系改名、撤销、解除、恢复均核对原行，冲突不覆盖，失败不移动历史', async()=>{
  const {repo,disk,fail}=fixture()
  const h=createRelationHistory((before,after)=>repo.change('w',before,after,()=>true))
  const edited=relationPatch(manual,{label:' 共同调查 ',fromId:'forged',workId:'unknown'})
  assert.equal(edited.fromId,'b')
  assert.equal(edited.label,'共同调查')
  await h.apply(manual,edited)
  await h.apply(edited,null)
  assert.equal(disk.lorelinks.length,0)
  await h.move(true)
  assert.deepEqual(disk.lorelinks,[edited])
  await h.move(true)
  assert.deepEqual(disk.lorelinks,[manual])
  await h.move(false)
  disk.lorelinks[0].description='另一个窗口的新版本'
  await assert.rejects(h.move(true),/变化|更新/)
  assert.equal(disk.lorelinks[0].description,'另一个窗口的新版本')
  assert.equal(h.state().canUndo,true)
  disk.lorelinks[0]=structuredClone(edited)
  fail()
  await assert.rejects(h.move(true),/磁盘失败/)
  assert.equal(h.state().canUndo,true)
  assert.equal(h.state().canRedo,true)
})

test('跨书、软删除、端点变化、同名重复、失去编辑权限均阻止写入',async()=>{
  const {repo,disk}=fixture()
  const change=(before,after,allowed=true)=>repo.change('w',before,after,()=>allowed)
  const dup={...manual,id:'duplicate'}
  await assert.rejects(change(null,dup),/重复|存在/)
  await assert.rejects(change(manual,{...manual,toId:'b'}))
  await assert.rejects(change(manual,{...manual,workId:'x'}))
  await assert.rejects(change(manual,null,false))
  await assert.rejects(change(manual,undefined), /参数/)
  const h = createRelationHistory(change)
  await assert.rejects(h.apply(manual,undefined), /参数/)
  assert.deepEqual(disk.lorelinks,[manual])
  disk.mubu[0].deletedAt=1
  await assert.rejects(change(manual,null))
  delete disk.mubu[0].deletedAt
  disk.mubu[0].workId='other'
  await assert.rejects(change(manual,null))
  assert.deepEqual(disk.lorelinks,[manual])
  assert.throws(()=>relationPatch(manual,{label:' '}))
  assert.throws(()=>relationPatch(manual,{label:'长'.repeat(13)}))
})

import { createGraphLabels } from '../src/components/skins/latent/lore/crystal/labels.js'
import { createCurveHitTest } from '../src/components/skins/latent/lore/crystal/line-hit.js'
import { introPlan } from '../src/components/skins/latent/lore/crystal/intro.js'

test('中文标签的投影字号连续变化时只测量一次，不混用字重或跨过字体刷新', () => {
  let calls = 0
  const paint = []
  const labels = createGraphLabels({
    measureText() { calls++; return {width:48} },
    save() {}, restore() {},
    translate(...p) { paint.push(p) },
    scale(...p) { paint.push(p) },
    fillText(...p) { paint.push(p) }
  })
  for (const px of [11.5,12,13.75,16.125,23]) assert.equal(labels.width('550 16px serif','沉星港',px),px*3)
  assert.equal(calls,1)
  labels.paint('550 16px serif','沉星港',12,80,50)
  assert.deepEqual(paint,[[80,50],[.75,.75],['沉星港',0,0]])
  labels.width('680 16px serif','沉星港',12)
  labels.clear()
  labels.width('550 16px serif','沉星港',12)
  assert.equal(calls,3)
})

test('弧线仅命中当前已经绘制的部分，重复悬停不重建曲线，孤立节点也能入场', () => {
  let samples = 0
  const at = t => { samples++;return {x:100*t,y:200*t*(1-t)} }
  const hit = createCurveHitTest({x:0,y:0},{x:100,y:0},50,100,at,.25,.5)
  assert.equal(hit({x:120,y:80},3),null)
  assert.equal(samples,0)
  assert.equal(hit({x:50,y:50},2).t,.5)
  assert.equal(hit({x:0,y:0},3),null)
  assert.equal(samples,17)
  const {delay,links} = introPlan([0,2,5,8],[{a:0,b:2},{a:2,b:5}],0)
  assert.equal(delay.get(0),0)
  assert.ok(delay.get(2)<delay.get(5))
  assert.ok(delay.get(8)>0)
  assert.equal(links.length,2)
})

test('同步冲突、事务期间切换作品和并发提交均不改写关系或错误移动历史',async()=>{
  const {repo,disk,db}=fixture()
  const patch=relationPatch(manual,{label:'提议'})
  db.libraryMeta={get:()=>({conflict:{id:'new'}})}
  await assert.rejects(repo.change('w',manual,patch,()=>true),/冲突/)
  db.libraryMeta={get:()=>null}
  db.libraryOutbox={get:()=>({state:'conflict'})}
  await assert.rejects(repo.change('w',manual,null,()=>true),/冲突/)
  let active=true
  db.libraryOutbox={get:()=>{ active=false }}
  await assert.rejects(repo.change('w',manual,patch,()=>active),/窗口权限/)
  assert.deepEqual(disk.lorelinks,[manual])

  let finish
  const pending = new Promise(resolve=>{finish=resolve})
  const history=createRelationHistory(()=>pending)
  const first=history.apply(manual,patch)
  await assert.rejects(history.apply(manual,null),/正在保存/)
  assert.deepEqual(history.state(),{canUndo:false,canRedo:false})
  finish()
  assert.equal(await first,true)
  assert.deepEqual(history.state(),{canUndo:true,canRedo:false})
})
