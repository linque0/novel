// Only public store actions and isolated graph handlers. No running app or persistent storage.
import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { visibleRelations } from '../src/services/recycle-core.js'
import { sideBetween } from '../src/components/outline/canvas-model.js'

const file = name => readFileSync(new URL('../src/' + name, import.meta.url), 'utf8').replaceAll('\r','')
function model() {
  const source = file('stores/work.js')
  const pending = new Map(), rows = new Map()
  let next = 0, blocked = false
  const autosave = {
    mark(type, row) { if (type === 'relations') pending.set(row.id, structuredClone(row)) },
    async flushStrict() {
      if (blocked) throw Error('有人物未保存')
      for (const [id, row] of pending) rows.set(id, row)
      pending.clear()
    }
  }
  const db = { relations: { delete: async id => rows.delete(id) } }
  const repo = { removeRelationRow: async (book, id) => { assert.equal(book,'w'); rows.delete(id) } }
  const context = { uid: () => String(++next), now: () => 1, autosave, db, repo,
    trashAction: async fn => { try { return await fn() } catch { return false } } }
  const actions = ['addCharacter','addRelation','updateRelation','removeRelation'].map(name => {
    const m = source.match(new RegExp('^    (?:async )?' + name + '\\([^]*?^    \\},','m'))
    assert.ok(m, name)
    return m[0]
  }).join('\n')
  const work = Object.assign({
    work: {id:'w'}, characters: [], relations: [],
    get liveCharacters() { return this.characters.filter(row => !row.deletedAt) },
    get liveRelations() { return visibleRelations(this.characters,this.relations) }
  }, vm.runInNewContext('({' + actions + '})',context))
  return { work, rows, autosave, block: state => { blocked = state } }
}

for (const component of ['CharacterGraph.vue','skins/latent/characters/CharGraphPane.vue']) {
  test(component + ' 空人物、端口命中、双向复用、关系改名、删除与恢复人物', () => {
    const { work } = model()
    const a = work.addCharacter(), b = work.addCharacter('乙')
    assert.equal(a.name,'')
    assert.equal(a.content,'')
    const chars = { get value(){return work.liveCharacters} }
    const positions = new Map([[a.id,{ x:0, y:0 }],[b.id,{ x:250, y:100 }]])
    const posOf = c => positions.get(c.id)
    const rectOf = c => ({ ...posOf(c),w:100,h:60 })
    const listeners = new Map()
    const relInput = {}, relEdit = {}
    const context = {
      chars, work, nodeW:{value:100},nodeH:{value:60},posOf,rectOf,sideBetween,
      connecting:{}, relInput, relEdit, relInputEl:{}, canvasPt:p=>p, nextTick:fn=>fn(),
      window:{addEventListener:(k,fn)=>listeners.set(k,fn), removeEventListener:k=>listeners.delete(k)},
      relGeom:()=>({mid:{x:150,y:70}}), popPlacement: p => p
    }
    const source = file('components/' + component)
    const methods = ['startConnect','hitCharAt','openRelInput','openRelEdit','saveRelInput','patchRelLabel']
    const handlers = methods.map(k => source.match(new RegExp('^function ' + k + '\\([^]*?^\\}', 'm'))?.[0] || '').join('\n')
    vm.runInNewContext(handlers,context)
    function connect(from, to) {
      context.startConnect({stopPropagation(){},preventDefault(){},...posOf(from)},from)
      const end={x:posOf(to).x+10,y:posOf(to).y+20}
      listeners.get('mousemove')(end)
      listeners.get('mouseup')(end)
      assert.equal(listeners.size,0)
    }
    connect(a,a)
    assert.ok(!relInput.value)
    connect(a,b)
    context.saveRelInput()
    assert.equal(work.liveRelations[0].label,'关联')
    connect(b,a)
    assert.equal(relEdit.value.relId,work.liveRelations[0].id)
    context.patchRelLabel({target:{value:'师徒'}})
    assert.equal(work.liveRelations.length,1)
    assert.equal(work.liveRelations[0].label,'师徒')
    b.deletedAt=2
    assert.equal(work.liveRelations.length,0)
    b.deletedAt=null
    assert.equal(work.liveRelations[0].label,'师徒')
  })
}

test('刚改名就删除一条关系，不能被后续自动保存重新写回', async()=>{
  const { work, rows, autosave } = model()
  work.addRelation('a','b','师徒')
  const id=work.relations[0].id
  await autosave.flushStrict()
  work.updateRelation(id,{label:'旧识'})
  await work.removeRelation(id)
  await autosave.flushStrict()
  assert.equal(rows.size,0)
  assert.equal(work.relations.length,0)
})
test('删除前仍有保存失败时不移除关系',async()=>{
  const { work, block } = model()
  work.addRelation('a','b','师徒')
  block(true)
  assert.equal(await work.removeRelation(work.relations[0].id),false)
  assert.equal(work.relations.length,1)
})
