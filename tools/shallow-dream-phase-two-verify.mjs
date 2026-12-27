import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildOutlineRoute, checkCoverage, validateScenes, nextRouteIndex, assertRouteOrder, previousChapterEnding } from '../src/services/ai/outline-route.js'
import { workflowProposal, workflowChanges } from '../src/services/ai/task-proposals.js'
import { chapterHash } from '../src/services/project/text.js'
import { outlinePlanByRef } from '../src/services/project/outline-connections.js'
import { writeRouteChapter, extractWrittenOutline } from '../src/services/ai/outline-production.js'

function fixture() {
  const chapters = ['a','b','c'].map((id, i) => ({ id, title:'第'+(i+1)+'章', workId:'w', volumeId:'v', sortOrder:i, content:'雾散了。'+id+'来了。', fmt:'text' }))
  const nodes = [
    { id:'v1', kind:'container', title:'卷一' },
    { id:'first', kind:'anchor', refId:'a', text:'藏信', rels:[{ toId:'second', kind:'伏笔', label:'信封' }] },
    { id:'second', kind:'anchor', refId:'b', parentId:'v1', text:'拾信', rels:[{ toId:'third', kind:'因果' }] },
    { id:'detail', kind:'event', title:'追逐', rels:[{toId:'second', kind:'关联', arrows:'--'}] },
    { id:'third', kind:'event', refId:'c', parentId:'v1', title:'揭开秘密' },
    { id:'written', kind:'event', refId:'b', parentId:'v1', title:'已写', outlineNature:'written' },
  ]
  return {work:{id:'w'}, volumes:[{id:'v',title:'卷一'}], chapters, olnodes:nodes}
}

test('container selection, graph-bound events, prior hints and downstream spoilers', () => {
  const work = fixture()
  const route = buildOutlineRoute(work, { nodeIds:['v1'] })
  assert.deepEqual(route.map(c => c.chapterId), ['b','c'])
  assert.deepEqual(route[0].must_hit.map(p => p.id).sort(), ['detail','second'])
  assert.equal(route[0].open_foreshadows[0].label,'信封')
  assert.deepEqual(route[0].do_not_spoil.map(p => p.id),['third'])
  assert.deepEqual(buildOutlineRoute(work,{start:'first',end:'third'}).map(c => c.chapterId),['a','b','c'])
  assert.throws(() => buildOutlineRoute(work,{start:'third',end:'first'}), /路径/)
  assert.throws(() => buildOutlineRoute(work,{nodeIds:['written']}), /章节|计划/)
})

test('selected route pauses at chapter boundary and cannot skip confirmation', () => {
  const route = buildOutlineRoute(fixture(),{nodeIds:['third','second']})
  assert.deepEqual(route.map(c=>c.chapterId),['b','c'])
  assert.throws(() => nextRouteIndex(route,0,null), /确认/)
  assert.throws(() => nextRouteIndex(route,0,{chapterId:'a',auditId:'ok'}), /确认/)
  assert.equal(nextRouteIndex(route,0,{chapterId:'b',auditId:'ok'}),1)
  assert.throws(() => nextRouteIndex(route,1,{chapterId:'c',auditId:'ok'}), /末尾/)
})

test('edited route enforces dependencies and keeps later prose out of earlier chapters', () => {
  const work = fixture()
  const route = buildOutlineRoute(work,{nodeIds:['first','second','third']})
  assert.throws(() => assertRouteOrder([...route].reverse()),/依赖/)
  assert.doesNotThrow(() => assertRouteOrder(route.slice(1)))
  assert.equal(previousChapterEnding(work,'c','a'),'')
  assert.equal(previousChapterEnding(work,'a','b'),work.chapters[0].content)
  work.olnodes[1].rels[0].resolved = true
  assert.deepEqual(buildOutlineRoute(work,{nodeIds:['second']})[0].open_foreshadows,[])
})

test('chapter note lookup skips written graph events and prefers an existing plan anchor', () => {
  const rows = [{id:'written',refId:'c',outlineNature:'written'}]
  assert.equal(outlinePlanByRef(rows,'c'),null)
  rows.push({id:'plan',refId:'c',kind:'event'},{id:'anchor',refId:'c',kind:'anchor'})
  assert.equal(outlinePlanByRef(rows,'c').id,'anchor')
})

test('coverage requires exact evidence, handles repeated quotes and rejects missing points', () => {
  const points = [{id:'x'},{id:'y'}]
  const rows = [{id:'x',status:'部分完成',quote:'风',start:2},{id:'y',status:'未完成',quote:''}]
  assert.equal(checkCoverage(points,rows,'风。风。')[0].start,2)
  assert.throws(()=>checkCoverage(points,rows,'风。雨。'), /定位/)
  assert.throws(()=>checkCoverage(points,[rows[0]],'风。风。'), /纲点/)
  assert.throws(()=>checkCoverage(points,[rows[0],rows[0]],'风。风。'), /纲点/)
  assert.throws(()=>validateScenes([],points), /场景/)
})

test('written graph is additive, versioned, connected and non-overlapping', () => {
  const work = fixture()
  const source = {workId:'w',allowedIds:['a','b'],taskRequest:{type:'outline.summarize',chapterIds:['a','b']}}
  const nodes = work.chapters.slice(0,2).map(ch => ({chapterId:ch.id, title:ch.title, points:'雾散', evidence:[
    {sourceType:'chapter',sourceId:ch.id,sourceHash:chapterHash(ch),quote:'雾散了。'}]}))
  const data = {nodes, evidence:nodes[0].evidence, graph:{edges:[{from:0,to:1,kind:'伏笔',label:'雾'}]}}
  const before = structuredClone(work)
  const card = workflowProposal(data,work,source)
  const changes = workflowChanges(card,work)
  const rows = changes.map(c => c.after)
  assert.deepEqual(work,before)
  assert.ok(rows.every(r=>r.outlineNature==='written' && Number.isFinite(r.canvasX) && r.sourceChapterVersions.length))
  const events = rows.filter(n=>n.kind==='event')
  assert.equal(events.length,2)
  assert.equal(events[0].parentId,rows.find(n=>n.kind==='container').id)
  assert.equal(events[0].rels[0].toId,events[1].id)
  assert.equal(events[0].rels[0].kind,'伏笔')
  assert.ok(Math.abs(events[0].canvasX-events[1].canvasX)>=events[0].w || Math.abs(events[0].canvasY-events[1].canvasY)>=events[0].h)
  assert.throws(()=>workflowProposal({...data,graph:{edges:[{from:9,to:1,kind:'伏笔'}]}},work,source),/连线/)
  work.chapters[0].content='已修改'
  assert.throws(()=>workflowChanges(card,work),/证据/)
})

test('scene interruption resumes the pending scene and stops before the next chapter', async () => {
  const route = buildOutlineRoute(fixture(), {nodeIds:['first','second']})
  const scenes = Array.from({length:3},(_,i)=>({goal:'场景'+i,pov:'阿甲',characters:'阿甲',hints:'',targetWords:500,pointIds:['first']}))
  const run = {route, index:0, scenes, completed:[], text:''}
  const calls = []
  let interrupted = false
  async function generate(options, save) {
    calls.push([options.parentText,options.resumeCard?.id])
    assert.ok(options.instruction.includes('场景'))
    if (!interrupted && calls.length === 2) {
      interrupted = true
      await save({card:{id:'pending',text:'第二场'}})
      throw new Error('超时')
    }
    const part = '成稿' + run.completed.length
    return {card:{id:part,complete:true,text:options.parentText+part,shallowReview:{candidate:part,residual:[]}}}
  }
  await assert.rejects(writeRouteChapter(run,generate,async()=>{}), /超时/)
  assert.equal(run.completed.length,1)
  assert.equal(run.pending.id,'pending')
  await writeRouteChapter(run,generate,async()=>{})
  assert.equal(run.index,0)
  assert.deepEqual(calls.map(c=>c[1]),[undefined,undefined,'pending',undefined])
  assert.equal(run.text,'成稿0\n\n成稿1\n\n成稿2')
  assert.equal(run.completed.length,3)
})

test('reverse outline reads all pages, attaches source evidence and compares planned events', async () => {
  const work = fixture()
  const read = (id, cursor) => {
    const ch = work.chapters.find(c=>c.id===id)
    return {text:cursor ? ch.content.slice(4) : ch.content.slice(0,4), nextCursor:cursor ? null : 4, sourceHash:chapterHash(ch)}
  }
  const seen = []
  const ask = async (prompt, payload) => {
    if (payload.events) return {edges:[{from:0,to:1,kind:'因果'}]}
    seen.push(payload.text)
    return {events:[{title:'现身',points:'有人来',quote:payload.text.slice(4),planIds:[]}]}
  }
  const result = await extractWrittenOutline(work,['a','b'],read,ask)
  assert.deepEqual(seen,work.chapters.slice(0,2).map(ch=>ch.content))
  assert.equal(result.nodes[1].evidence[0].start,4)
  assert.equal(result.comparison[0].missing[0].id,'first')
  assert.equal(result.comparison[0].added.length,1)
  assert.equal(result.graph.edges[0].kind,'因果')
  await assert.rejects(extractWrittenOutline(work,['a'],read,async()=>({events:[{title:'虚构',quote:'不存在'}]})),/引句/)
})

test('an approved possession or knowledge change carries chapter evidence into the next scene', async () => {
  const { characterConstraintAdapter } = await import('../src/services/ai/shallow-constraints.js')
  const work = fixture()
  work.characters = [{id:'hero',name:'灯师'}]
  const evidence = [{sourceType:'chapter',sourceId:'a',quote:'雾散了。'}]
  const source = {workId:'w',allowedIds:['a'],taskRequest:{type:'character.states',chapterIds:['a']}}
  for (const dimension of ['物品','知情']) {
    const card = workflowProposal({states:[{character:'hero',chapterId:'a',dimension,change:'拾得铜印',evidence}],evidence},work,source)
    const [entry] = workflowChanges(card,work)
    assert.equal(entry.table,'aikb')
    assert.equal(entry.after.sourceHash,chapterHash(work.chapters[0]))
    const states = [{entityId:'character:hero',states:{[dimension]:{value:entry.after.body.change}}}]
    const pack = characterConstraintAdapter(work,{povId:'hero',states})
    const value = dimension === '物品' ? pack.dynamic[0].inventory[dimension] : pack.perspective.known[0]
    assert.equal(value.value,'拾得铜印')
  }
})
