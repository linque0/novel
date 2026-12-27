import assert from 'node:assert/strict'
import { canForget, canImport, checkDestination, checkReceipt, inspectConflict } from '../src/services/library-recovery.js'

const item = { key:'chapters:a', table:'chapters', id:'a', dir:'one', token:'first', kind:'put', revision:3 }
const batch = { entries: [item], requestId: 'stable' }
const saved = checkReceipt(batch, { revisions: [{...item,revision:4}] })[0]
assert.equal(saved.revision,4)
assert.ok(canForget(saved,item))
assert.ok(!canForget(saved,{...item,token:'later'}))
assert.ok(!canImport(item,item,null,'one'))
assert.ok(!canImport(item,null,{...item,conflict:true},'one'))
assert.ok(!canImport(item,null,item,'one'))
assert.ok(canImport(item,null,saved,'one'))
assert.throws(()=>checkReceipt(batch,{revisions:[]}),/回执/)
assert.throws(()=>checkReceipt(batch,{revisions:[{...item,kind:'delete'}]}),/回执/)
assert.throws(()=>checkDestination([item],'two'),/其他作品库/)
checkDestination([item],'one')
const clash = {table:'chapters',id:'a',currentRevision:4,current:{id:'a',content:'末句'}}
assert.ok(inspectConflict({...item,row:{content:'末句',id:'a'}},clash).same)
assert.ok(!inspectConflict({...item,row:{...clash.current,content:'改写'}},clash).same)
assert.ok(!inspectConflict({...item,kind:'delete'},clash).same)
assert.ok(inspectConflict({...item,kind:'delete'},{...clash,current:null,currentRevision:0}).same)
assert.throws(()=>inspectConflict(item,{...clash,id:'b'}),/不完整/)
const large=Array.from({length:250},(_,i)=>({...item,key:'chapters:'+i,id:String(i),token:String(i)}))
const restored=structuredClone({entries:large,requestId:'reloaded'})
const acknowledged=checkReceipt(restored,{revisions:large.map(r=>({...r,revision:4}))})
assert.equal(acknowledged.length,250)
assert.equal(acknowledged.filter((r,i)=>canForget(r,large[i])).length,250)
console.log('PASS 本机未确认记录、回执、冲突与批量恢复规则')
