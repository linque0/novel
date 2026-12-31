import {test} from 'node:test'
import assert from 'node:assert/strict'
import { emptyBoard, planBoardChange } from '../src/services/outline-board.js'
import { ideaTree, ideaPath, shiftIdea, materializeIdeas } from '../src/components/skins/latent/outline/outline-ideas.js'
const idea=(id,parent=null,side='after')=>({id,parent,side,title:id})
const rows=[idea('a'),idea('b','a'),idea('c','a'),idea('d','b'),idea('e',null,'before')]
const anchor={id:'original',title:'正式事件',workId:'w',kind:'event',parentId:null,text:'正文',html:'<b>正文</b>',storyIdeas:rows}
const board=emptyBoard('w')
function plan(id,layout){
 let seq=0
 return materializeIdeas({id,layout,owner:anchor,board,nodes:[anchor],occupied:[],kind:'伏笔',size:{w:120,h:64},
  rect:{x:10,y:10,w:120,h:64},uid:()=>'u'+(++seq)})
}
test('分支之间独立、拒绝循环、断链和错误方向',()=>{
 assert.deepEqual(ideaPath(ideaTree(rows),'d').map(n=>n.id),['a','b','d'])
 assert.deepEqual(shiftIdea(rows,'c',-1).map(n=>n.id),['a','c','b','d','e'])
 assert.equal(ideaTree([idea('a','b'),idea('b','a')]),null)
 assert.equal(ideaTree([idea('a','no')]),null)
 assert.equal(ideaTree([idea('a'),idea('b','a','before')]),null)
})
test('确认转入整条路径且保留每个未选分支，原卡正文和 HTML 不改写',()=>{
 const change=plan('b')
 const commit=planBoardChange({workId:'w',nodes:[anchor],board:null},{board,nodePatch:change.nodePatch})
 const [root,a,b]=commit.nodePatch
 assert.equal(root.html,anchor.html)
 assert.equal(root.text,anchor.text)
 assert.equal(root.rels[0].toId,a.id)
 assert.equal(a.rels[0].toId,b.id)
 assert.equal(a.rels[0].kind,'伏笔')
 assert.deepEqual(root.storyIdeas,[idea('e',null,'before')])
 assert.deepEqual(a.storyIdeas,[idea('c')])
 assert.deepEqual(b.storyIdeas,[idea('d')])
 assert.equal(rows.length,5)
 assert.equal(anchor.rels,undefined)
})
test('前因箭头指向原事件，方向与纵向安排一致',()=>{
 const [root,prior]=plan('e','down').nodePatch
 assert.ok(prior.canvasY<10)
 assert.equal(prior.rels[0].toId,root.id)
 assert.equal(prior.rels[0].fromSide,'bottom')
})
test('没有分栏的旧作品可先保存模板，空配置仍然不写库',()=>{
 const original={workId:'w',nodes:[anchor],board:null}
 assert.equal(planBoardChange(original,{board}),null)
 const next={...board,storyTemplates:[{id:'t'}]}
 assert.equal(planBoardChange(original,{board:next}).board.storyTemplates[0].id,'t')
})
