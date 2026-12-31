// node --experimental-vm-modules tools/library-journal-test.mjs
// Exercise the actual transaction hooks and repository against memory maps.
// No application, database connection, disk writes or library RPCs.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import test from 'node:test'
import * as rules from '../src/services/library-recovery.js'

const clone = structuredClone
async function fixture() {
  let clock = 1000, seq = 0
  const timers = new Map()
  async function poll(ms = 1500) {
    clock += ms
    const tick = [...timers.entries()].find(([, timer]) => timer.delay === 1500)
    assert.ok(tick, '应有下一轮空闲检查')
    timers.delete(tick[0])
    tick[1].fn()
    await new Promise(resolve => setImmediate(resolve))
  }
  const context = vm.createContext({ Blob, crypto: globalThis.crypto, window: { native: { libraryStatus: () => ({ dir:'lib' }) } },
    Date: class extends Date { static now() { return clock } },
    setTimeout(fn, delay) { timers.set(++seq, {fn, delay}); return seq }, clearTimeout(id) { timers.delete(id) } })
  const sources = ['chapters','assets','olnodes']
  let n = 0, mw
  const tables = new Map()
  function table(name) {
    if (tables.has(name)) return tables.get(name)
    const rows = new Map()
    const put = row => rows.set(row.key ?? row.id, clone(row))
    const get = key => clone(rows.get(key))
    const api = {
      hooks: {}, hook(type, fn) { this.hooks[type] = fn },
      rows, put, get, bulkGet: keys => keys.map(get), bulkPut: data => data.forEach(put),
      delete: key => rows.delete(key), bulkDelete: keys => keys.forEach(key=>rows.delete(key)),
      count: () => rows.size, update: (key, delta) => put({...get(key), ...delta}),
      toArray: () => [...rows.values()].map(r=>clone(r)),
      where: field => ({ equals: val => {
        let result=api.toArray().filter(r=>r[field]===val)
        const chain = {count:()=>result.length, limit:count=>{result=result.slice(0,count);return chain}, toArray:()=>result}
        return chain
      } })
    }
    tables.set(name,api)
    return api
  }
  const db = {
    table, libraryOutbox: table('libraryOutbox'), libraryMeta: table('libraryMeta'),
    version: () => ({ stores: s => assert.equal(s.libraryOutbox, 'key,state') }),
    use: m => { mw = m },
    transaction: (_mode,_stores,run) => run({ idbtrans: {} })
  }
  const modules = new Map()
  async function load(path, mocks) {
    const script = new vm.SourceTextModule(readFileSync(new URL('../src/db/'+path,import.meta.url),'utf8'),{context})
    await script.link(async spec => {
      if (modules.has(spec)) return modules.get(spec)
      const values = mocks[spec]
      assert.ok(values, spec)
      return new vm.SyntheticModule(Object.keys(values),function(){
        for (const key of Object.keys(values)) this.setExport(key,values[key])
      },{context})
    })
    await script.evaluate()
    return script
  }
  const project = { SOURCE_TABLES: sources }
  const hook = await load('outbox.js', { '../services/project/normalize.js':project })
  modules.set('./outbox.js',hook)
  const api = (await load('library-journal.js', {
    './database.js': { db, uid:()=>String(++n) },
    '../services/project/normalize.js': project,
    '../services/library-recovery.js':rules
  })).namespace
  hook.namespace.installOutbox(db)
  const core = mw.create({transaction:(stores,mode)=>({stores,mode})})
  const tx = {idbtrans:{objectStore:table}}
  function edit(id, content) {
    const row = {id,content}
    table('chapters').put(row)
    hook.namespace.journalLocal(tx,'chapters',row,'put','edit'+ ++n)
  }
  async function start(bridge, editing = new Set()) {
    const service = (await load('../services/library-sync.js', {
      vue: { reactive: v => v }, '../db/database.js': { db, setWriteTap() {} },
      '../db/library-journal.js': api, './library.js': { libraryAvailable: () => true, ...bridge },
      './library-ops.js': { isSyncable: t => sources.includes(t) || t === 'appconfig', isSecretRow: () => false, revisionsFromJSON: () => new Map() },
      './library-editors.js': { withEditors: run => run(editing) }, './library-recovery.js': rules
    })).namespace
    await service.installLibrarySync()
    return service
  }
  return { db, hook:hook.namespace, api, core, edit, start, load, poll }
}

test('大量同步记录按传入键对齐，不能遗漏本地待提交、新旧版本、冲突和删除', async () => {
  const {db,api} = await fixture()
  const local = db.table('chapters'), dir = 'lib'
  const ids = Array.from({length:320},(_,i)=>'c'+i)
  const ops = ids.map(id=>({table:'chapters',kind:'put',id,revision:2,row:{id,workId:'w',content:'库中'+id}}))
  for (const id of ids.slice().reverse()) {
    if (id==='c5') continue
    db.libraryMeta.put({key:'chapters:'+id,dir,revision:id==='c1'?2:1})
  }
  for (const id of ids.slice(0,5)) local.put({id,workId:'w',content:'本地'+id})
  const conflict = {id:'preserve',remote:ops[2].row}
  db.libraryMeta.put({key:'chapters:c2',dir,revision:2,conflict})
  db.libraryOutbox.put({key:'chapters:c0',dir,table:'chapters',id:'c0',token:'pending',state:'pending'})
  ops[4] = {...ops[4],kind:'delete',row:null}
  const calls = []
  for (const source of [db.libraryOutbox,db.libraryMeta]) {
    const read = source.bulkGet
    source.bulkGet = keys => { calls.push(keys.length);return read(keys) }
  }
  assert.equal(await api.applyLibraryRows(ops,dir),false)
  assert.deepEqual(calls,[])
  assert.equal(local.get('c0').content,'本地c0')
  assert.equal(db.libraryOutbox.get('chapters:c0').token,'pending')
  assert.equal(local.get('c1').content,'本地c1')
  assert.equal(local.get('c2').content,'本地c2')
  assert.deepEqual(db.libraryMeta.get('chapters:c2').conflict,conflict)
  assert.equal(local.get('c3').content,'库中c3')
  assert.equal(local.get('c4'),undefined)
  assert.equal(db.libraryMeta.get('chapters:c4').revision,0)
  for (const id of ids.slice(5)) assert.equal(local.get(id).content,'库中'+id)
  assert.equal(await api.applyLibraryRows([ops[3]],dir),true)
  assert.deepEqual(calls,[1,1])
})

test('空闲时不重复拉取，仍提交本机新稿，版本变化、定期复查和手动同步都触发读取', async () => {
  const { start, poll, edit, db } = await fixture()
  let seq = 1, pulls = 0, writes = 0, dir = 'lib', snapshots = 0
  const service = await start({
    libraryStatus: () => ({ dir, seq, ready: true }),
    librarySnapshot: () => { snapshots++; return { seq, data:{chapters:[]} } },
    libraryPull: () => { pulls++; return {seq, ops:[]} },
    librarySubmit({ops}) {
      assert.equal(ops[0].row.content, '本机稿')
      writes++
      return {seq:++seq,revisions:ops.map(op => ({...op,revision:1}))}
    }
  })
  await poll()
  assert.equal(pulls, 0)
  edit('ch', '本机稿')
  await poll()
  assert.equal(writes, 1)
  assert.equal(db.libraryOutbox.count(), 0)
  await poll()
  assert.equal(pulls, 1)
  await poll()
  assert.equal(pulls, 1)
  await poll(31000)
  assert.equal(pulls, 2)
  await service.flushLibraryNow()
  assert.equal(pulls, 3)
  dir = 'next'
  await poll()
  assert.equal(snapshots, 2)
})

test('大纲冲突不推进游标，不丢本机稿件，编辑窗口、冲突令牌和远端版本变化重新取快照', async () => {
  const { start, poll, db } = await fixture()
  let seq = 1, snapshots = 0, pulls = 0
  const editing = new Set()
  const local = { id:'n', workId:'w', title:'本机稿' }
  const remote = { ...local, title:'另一版' }
  const key = 'olnodes:n'
  db.table('olnodes').put(local)
  db.libraryOutbox.put({key, table:'olnodes', id:'n', dir:'lib', outlineWorkId:'w', token:'one', state:'conflict'})
  db.libraryMeta.put({key, dir:'lib', revision:1, conflict:{id:'c',remote}})
  const service = await start({
    libraryStatus: () => ({dir:'lib',seq,ready:true}),
    librarySnapshot: () => { snapshots++; return {seq,data:{olnodes:[remote]},revisions:{[key]:seq}} },
    libraryPull: () => { pulls++; return {seq,ops:[]} },
    librarySubmit: () => assert.fail('不得自动提交冲突项')
  }, editing)
  assert.equal(snapshots, 1)
  await poll()
  assert.equal(snapshots, 1)
  editing.add('w')
  await poll()
  assert.equal(snapshots, 2)
  editing.clear()
  await poll()
  assert.equal(snapshots, 3)
  db.libraryOutbox.update(key, {token:'changed'})
  await poll()
  assert.equal(snapshots, 4)
  seq++
  await poll()
  assert.equal(snapshots, 5)
  await service.flushLibraryNow()
  assert.equal(snapshots, 6)
  assert.equal(pulls, 0)
  assert.equal(service.librarySyncState.conflicts, 1)
  assert.deepEqual(db.table('olnodes').get('n'), local)
  assert.equal(db.libraryMeta.get(key).conflict.remote.title, remote.title)
})

test('同步重放已不存在的作品删除时跳过通知，同批真实删除仍记账', async () => {
  const { db, hook, load } = await fixture()
  const hooks = {}
  class MemoryDexie {
    version() { return { stores: () => ({ upgrade() {} }) } }
    use() {}
    table() { return { hook: (type, fn) => { hooks[type] = fn } } }
  }
  const changes = []
  await load('database.js', {
    dexie: { default: MemoryDexie },
    '../services/project/normalize.js': { SOURCE_TABLES: ['works'] },
    '../services/project/events.js': { notifySourceChanged: (_, row) => changes.push(row.id) }
  })
  function transaction() {
    return { idbtrans: { objectStore: db.table }, on(event, cb) { this[event] = cb } }
  }
  function remove(tx, key, previous) {
    const ctx = {}
    hooks.deleting.call(ctx, key, previous, tx)
    ctx.onsuccess?.(key)
  }
  const incoming = transaction()
  hook.markLibraryRead(incoming)
  remove(incoming, 'gone', undefined)
  assert.equal(incoming.complete, undefined)
  remove(incoming, 'remote', { id: 'remote' })
  await incoming.complete()
  assert.deepEqual(changes, ['remote'])
  assert.equal(db.libraryOutbox.count(), 0)

  const local = transaction()
  remove(local, 'gone', undefined)
  remove(local, 'here', { id: 'here' })
  await local.complete()
  assert.deepEqual(changes, ['remote', 'here'])
  assert.equal(db.libraryOutbox.count(), 1)
  assert.equal(db.libraryOutbox.get('works:here').kind, 'delete')
})

test('源表和待同步记录共用事务，读操作与远端导入不回写，日志失败中止事务',async()=>{
  const {core,hook}=await fixture()
  assert.deepEqual([...core.transaction(['chapters'],'readwrite').stores], ['chapters','libraryOutbox'])
  assert.deepEqual([...core.transaction(['chapters'],'readonly').stores], ['chapters'])
  assert.deepEqual([...core.transaction(['revisions'],'readwrite').stores], ['revisions'])
  let aborted = false
  const tx = {idbtrans:{abort(){aborted=true},objectStore(){throw Error('full')}}}
  assert.throws(()=>hook.journalLocal(tx,'chapters',{id:'A'},'put','x'),/full/)
  assert.ok(aborted)
  hook.markLibraryRead(tx)
  hook.journalLocal(tx,'chapters',{id:'A'},'put','y')
})

test('布局独立键随节点同批同步，冲突时保留整组，偏好不入队', async () => {
  const { api, db, hook, core } = await fixture()
  const config = db.table('appconfig')
  const tx = { idbtrans: { objectStore: db.table } }
  await api.selectDestination('lib')
  assert.ok(core.transaction(['appconfig'], 'readwrite').stores.includes('libraryOutbox'))
  const key = 'olboard:v1:w'
  const board = { key, value: { workId: 'w', version: 1, revision: 1 } }
  for (const row of [{ key: 'olcanvas:w' }, board]) {
    const context = {}
    config.hooks.creating.call(context, row.key, row, tx)
    config.put(row)
    context.onsuccess?.()
  }
  assert.equal(db.libraryOutbox.count(), 1)
  for (let i = 0; i < 60; i++) {
    const row = { id: 'n' + i, workId: 'w' }
    db.table('olnodes').put(row)
    hook.journalLocal(tx, 'olnodes', row, 'put', row.id)
  }
  const batch = await api.claimBatch('lib', new Map())
  assert.equal(batch.entries.length, 61)
  const remote = { key, value: { workId: 'w', version: 1, revision: 2 } }
  await api.settleBatch(batch, [], { key: 'appconfig:' + key, remote, revision: 6 })
  assert.equal(await api.claimBatch('lib', new Map()), null)
  // 冲突提示出现后仍有本地编辑，不能只把其余 60 行发出去。
  const update = {}
  config.hooks.updating.call(update, {}, key, board, tx)
  update.onsuccess?.(board)
  assert.equal(await api.claimBatch('lib', new Map()), null)
  const [conflict] = await api.listConflicts()
  assert.deepEqual(conflict.local, board)
  await api.chooseVersion(conflict, 'local')
  const retry = await api.claimBatch('lib', new Map())
  assert.equal(retry.entries.find(e => e.id === key).baseRevision, 6)
  assert.equal(retry.entries.length, 61)
})

test('另一窗口正编辑时远端布局和节点一起延后，关书再载入', async () => {
  const { api, db } = await fixture()
  const key = 'olboard:v1:w'
  const ops = [
    { table: 'appconfig', id: key, kind: 'put', revision: 2, row: { key, value: { workId: 'w' } } },
    { table: 'olnodes', id: 'n', kind: 'put', revision: 2, row: { id: 'n', workId: 'w' } }
  ]
  assert.equal(await api.applyLibraryRows(ops, 'lib', new Set(['w'])), false)
  assert.equal(db.table('appconfig').count() + db.table('olnodes').count(), 0)
  assert.equal(await api.applyLibraryRows(ops, 'lib'), true)
  assert.equal(db.table('appconfig').get(key).value.workId, 'w')
  assert.equal(db.table('olnodes').get('n').workId, 'w')
})

const layoutKey = 'olboard:v1:w'
const board = revision => ({ key: layoutKey, value: { workId: 'w', version: 1, revision } })
const node = (id, canvasX) => ({ id, workId: 'w', canvasX })
const incoming = [
  { table: 'olnodes', id: 'n', kind: 'put', revision: 3, row: node('n', 30) },
  { table: 'appconfig', id: layoutKey, kind: 'put', revision: 3, row: board(3) },
  { table: 'olnodes', id: 'gone', kind: 'delete', revision: 3 }
]

test('首次布局或节点冲突不导入同书其他行、不推进基线，已有冲突继续阻断，其他书照常导入', async () => {
  for (const conflict of ['appconfig', 'olnodes']) {
    const { api, db } = await fixture()
    const local = conflict === 'olnodes' ? node('n', 1) : board(1)
    db.table(conflict).put(local)
    db.table('olnodes').put(node('gone', 1))
    db.libraryMeta.put({ key: 'olnodes:gone', dir: 'lib', revision: 1 })
    const other = { ...incoming[0], id: 'b', row: { id: 'b', workId: 'other' } }
    const peer = conflict === 'olnodes' ? incoming[1] : incoming[0]
    for (const ops of [[...incoming, other], incoming.slice().reverse()]) {
      assert.equal(await api.applyLibraryRows(ops, 'lib'), false)
      assert.deepEqual(db.table('olnodes').get('b'), other.row)
      assert.equal(db.table(peer.table).get(peer.id), undefined)
      assert.equal(db.libraryMeta.get(peer.table + ':' + peer.id), undefined)
      assert.equal(db.table('olnodes').get('gone').canvasX, 1)
      assert.equal(db.libraryMeta.get('olnodes:gone').revision, 1)
      assert.deepEqual(Array.from(await api.listConflicts(), c => c.table), [conflict])
    }
  }
})

test('通配编辑锁和未出现在增量中的同书冲突都阻止半批写入', async () => {
  const { api, db } = await fixture()
  assert.equal(await api.applyLibraryRows(incoming, 'lib', new Set(['*'])), false)
  assert.equal(db.table('olnodes').count() + db.table('appconfig').count(), 0)
  db.table('appconfig').put(board(1))
  await api.applyLibraryRows([incoming[1]], 'lib')
  assert.equal(await api.applyLibraryRows([incoming[0]], 'lib'), false)
  assert.equal(db.table('olnodes').count(), 0)
})

async function rejectedOutline(conflictIndex = 1) {
  const { api, db, start, hook } = await fixture()
  await api.selectDestination('lib')
  const write = (table, row, token) => {
    db.table(table).put(row)
    hook.journalLocal({ idbtrans: { objectStore: db.table } }, table,
      table === 'appconfig' ? { id: row.key } : row, 'put', token)
  }
  write('appconfig', board(2), 'layout')
  write('olnodes', node('n', 20), 'move')
  write('olnodes', node('gone', 20), 'removed')
  const batch = await api.claimBatch('lib', new Map())
  const op = incoming[conflictIndex]
  await api.settleBatch(batch, [], { key: op.table + ':' + op.id, remote: op.row, revision: 3 })
  const snapshot = {
    seq: 3, data: { appconfig: [board(3)], olnodes: [node('n', 30)] },
    revisions: { ['appconfig:' + layoutKey]: 3, 'olnodes:n': 3 }, deletions: { 'olnodes:gone': 3 }
  }
  const sent = []
  const sync = await start({
    libraryStatus: () => ({ dir: 'lib' }), librarySnapshot: () => clone(snapshot),
    libraryPull: () => ({ seq: snapshot.seq, ops: [] }),
    librarySubmit: ({ ops }) => {
      sent.push(...ops)
      return { revisions: ops.map(o => ({ ...o, revision: 4 })) }
    }
  })
  const [shown] = await sync.listConflicts()
  assert.ok(shown)
  return { sync, db, api, shown, write, snapshot, sent }
}

test('布局或节点拒收后选作品库，整组还原含删除、保留被替换版本，其他队列照常提交', async () => {
  for (const index of [0, 1]) {
    const { sync, db, shown, write, sent } = await rejectedOutline(index)
    write('olnodes', { ...node('b', 5), workId: 'other' }, 'other')
    write('olnodes', node('later', 7), 'later')
    await sync.resolveLibraryConflict(shown, 'library')
    assert.deepEqual(db.table('appconfig').get(layoutKey), board(3))
    assert.deepEqual(db.table('olnodes').get('n'), node('n', 30))
    assert.equal(db.table('olnodes').get('gone'), undefined)
    assert.equal(db.libraryMeta.get('olnodes:gone').revision, 0)
    assert.equal(db.libraryMeta.get('olnodes:n').revision, 3)
    assert.equal(db.libraryMeta.toArray().filter(r => r.key.startsWith('@resolved:')).length, 3)
    await sync.flushLibraryNow()
    assert.deepEqual(sent.map(o => o.id).sort(), ['b', 'later'])
  }
})

test('冲突清单打开后，同批节点本机再编辑或远端变化都拒绝旧选择，缺表不能推断删除', async () => {
  for (const change of ['local', 'remote', 'missing']) {
    const { sync, db, shown, write, snapshot } = await rejectedOutline()
    if (change === 'local') write('olnodes', node('n', 44), 'new')
    if (change === 'remote') {
      snapshot.data.olnodes[0].canvasX = 48
      snapshot.revisions['olnodes:n'] = 4
    }
    if (change === 'missing') delete snapshot.data.olnodes
    const before = db.libraryOutbox.toArray()
    await assert.rejects(sync.resolveLibraryConflict(shown, 'library'))
    assert.deepEqual(db.libraryOutbox.toArray(), before)
    assert.deepEqual(db.table('appconfig').get(layoutKey), board(2))
    assert.equal(db.table('olnodes').get('n').canvasX, change === 'local' ? 44 : 20)
    assert.equal(db.table('olnodes').get('gone').canvasX, 20)
  }
})

test('采用本机整组只重试原批次，不为作品库独有的新节点构造删除', async () => {
  const { sync, snapshot, sent, db } = await rejectedOutline()
  snapshot.data.olnodes.push(node('remote-new', 90))
  snapshot.revisions['olnodes:remote-new'] = 1
  const [shown] = await sync.listConflicts()
  await sync.resolveLibraryConflict(shown, 'local')
  await sync.flushLibraryNow()
  assert.deepEqual(sent.map(o => [o.id, o.baseRevision]).sort(), [['gone', 0], ['n', 3], [layoutKey, 3]])
  assert.deepEqual(db.table('olnodes').get('remote-new'), node('remote-new', 90))
  assert.equal(db.table('olnodes').get('n').canvasX, 20)
})

test('拒收后另一节点独立改写，清单刷新也不能把它的冲突归入旧批次', async () => {
  const { sync, db, snapshot, write } = await rejectedOutline()
  db.libraryMeta.put({ key: 'olnodes:later', dir: 'lib', revision: 1 })
  write('olnodes', node('later', 75), 'independent')
  snapshot.data.olnodes.push(node('later', 5))
  snapshot.revisions['olnodes:later'] = 2
  const [shown] = await sync.listConflicts()
  await sync.resolveLibraryConflict(shown, 'library')
  assert.deepEqual(db.table('olnodes').get('later'), node('later', 75))
  assert.equal(db.libraryOutbox.get('olnodes:later').token, 'independent')
  assert.equal(db.libraryMeta.get('olnodes:later').revision, 1)
})

test('同批旧节点快照缺行且没有删除凭据，不能误删；直接单行选版本也不能绕过整组核对', async () => {
  const { api, sync, db, snapshot } = await rejectedOutline()
  const [raw] = await api.listConflicts()
  await assert.rejects(api.chooseVersion(raw, 'library', raw.remote), /整组/)
  snapshot.data.olnodes = []
  await assert.rejects(sync.listConflicts(), /不完整/)
  assert.equal(db.table('olnodes').get('n').canvasX, 20)
  assert.equal(db.libraryOutbox.count(), 3)
})

test('选版第二次写入失败，布局、节点、冲突和队列一起回滚，可用原清单重试', async () => {
  const { sync, db, shown } = await rejectedOutline()
  const nodes = db.table('olnodes'), config = db.table('appconfig')
  const stores = [config, nodes, db.libraryMeta, db.libraryOutbox]
  const state = () => stores.map(store => clone(store.rows))
  const before = state()
  const transaction = db.transaction
  db.transaction = async (mode, tables, run) => {
    if (mode !== 'rw') return transaction(mode, tables, run)
    assert.ok(stores.every(t => tables.includes(t)))
    const saved = state()
    try { return await transaction(mode, tables, run) } catch (error) {
      stores.forEach((t, i) => {
        t.rows.clear()
        for (const [key, row] of saved[i]) t.rows.set(key, row)
      })
      throw error
    }
  }
  const remove = nodes.delete
  nodes.delete = () => {
    assert.deepEqual(config.get(layoutKey), board(3))
    throw Error('第二写失败')
  }
  await assert.rejects(sync.resolveLibraryConflict(shown, 'library'), /第二写失败/)
  assert.deepEqual(state(), before)
  nodes.delete = remove
  await sync.resolveLibraryConflict(shown, 'library')
  assert.equal(db.libraryOutbox.count(), 0)
})

test('升级前已冻结的冲突没有批次清单，同版本的待提交节点也必须参与整组选择', async () => {
  const { sync, db } = await rejectedOutline()
  delete db.libraryMeta.rows.get('appconfig:' + layoutKey).conflict.batchKeys
  db.libraryMeta.put({ key: 'olnodes:n', dir: 'lib', revision: 3 })
  const [shown] = await sync.listConflicts()
  assert.ok(shown.local.records.some(r => r.key === 'olnodes:n'))
  await sync.resolveLibraryConflict(shown, 'library')
  assert.deepEqual(db.table('olnodes').get('n'), node('n', 30))
  assert.equal(db.libraryOutbox.count(), 0)
})

test('拉取首次冲突后整组预览和采用作品库，远端新增、删除与布局同事务生效', async () => {
  const { db, start } = await fixture()
  db.table('appconfig').put(board(1))
  db.table('olnodes').put(node('gone', 1))
  db.libraryMeta.put({ key: 'olnodes:gone', dir: 'lib', revision: 1 })
  const sync = await start({
    libraryStatus: () => ({ dir: 'lib' }),
    librarySnapshot: () => ({
      seq: 3, data: { appconfig: [board(3)], olnodes: [node('n', 30)] },
      revisions: { ['appconfig:' + layoutKey]: 3, 'olnodes:n': 3 }, deletions: { 'olnodes:gone': 3 }
    }),
    libraryPull: () => ({ seq: 3, ops: [] }), librarySubmit: () => assert.fail('不得回写')
  })
  const [shown] = await sync.listConflicts()
  assert.equal(shown.local.records.length, 3)
  assert.equal(db.table('olnodes').get('n'), undefined)
  assert.equal(db.table('olnodes').get('gone').canvasX, 1)
  await sync.resolveLibraryConflict(shown, 'library')
  assert.deepEqual(db.table('appconfig').get(layoutKey), board(3))
  assert.deepEqual(db.table('olnodes').get('n'), node('n', 30))
  assert.equal(db.table('olnodes').get('gone'), undefined)
  assert.equal(db.libraryOutbox.count(), 0)
})

test('首次绑定多条大纲冲突只存一份同批清单，选版仍包含本机独有的同批节点', async () => {
  const { api, db, hook, start } = await fixture()
  const tx = { idbtrans: { objectStore: db.table } }
  db.table('appconfig').put(board(1))
  hook.journalLocal(tx, 'appconfig', { id: layoutKey }, 'put', 'layout')
  for (const id of ['n', 'local-only']) {
    const row = node(id, 1)
    db.table('olnodes').put(row)
    hook.journalLocal(tx, 'olnodes', row, 'put', id)
  }
  const sync = await start({
    libraryStatus: () => ({ dir: 'lib' }),
    librarySnapshot: () => ({
      seq: 3, data: { appconfig: [board(3)], olnodes: [node('n', 30)] },
      revisions: { ['appconfig:' + layoutKey]: 3, 'olnodes:n': 3 }, deletions: {}
    }),
    libraryPull: () => ({ seq: 3, ops: [] }), librarySubmit: () => assert.fail('冲突未解决')
  })
  assert.equal((await api.journalStats()).conflicts, 2)
  assert.equal(db.libraryMeta.toArray().filter(s => s.conflict?.batchKeys?.length === 3).length, 1)
  const records = await sync.listConflicts()
  assert.equal(records.length, 1)
  assert.equal(records[0].local.records.length, 3)
  await sync.resolveLibraryConflict(records[0], 'local')
  assert.equal((await api.claimBatch('lib', new Map())).entries.length, 3)
})

test('旧快照不覆盖最后一句，回执丢失复用同批次，后续输入继续排队',async()=>{
  const {api,edit,db}=await fixture()
  await api.selectDestination('lib')
  const remote={table:'chapters',id:'A',kind:'put',row:{id:'A',content:'前文'},revision:3}
  await api.applyLibraryRows([remote],'lib')
  edit('A','最后一句')
  const batch=await api.claimBatch('lib',new Map())
  assert.equal(batch.entries[0].baseRevision,3)
  await api.applyLibraryRows([{...remote,revision:4}],'lib')
  assert.equal(db.table('chapters').get('A').content,'最后一句')
  edit('A','又写了一句')
  const retry=await api.claimBatch('lib',new Map())
  assert.equal(retry.requestId,batch.requestId)
  assert.equal(retry.entries[0].row.content,'最后一句')
  assert.ok(await api.settleBatch(batch,[{...batch.entries[0],revision:4}]))
  assert.equal(await api.settleBatch(retry,[]),false)
  const later=await api.claimBatch('lib',new Map())
  assert.equal(later.entries[0].row.content,'又写了一句')
  assert.equal(later.entries[0].baseRevision,4)
  assert.notEqual(later.requestId,batch.requestId)
  await assert.rejects(api.selectDestination('other'),/其他作品库/)
})

test('差异保留两版，作者选择时防止覆盖清单打开后的输入',async()=>{
  const {api,edit,db}=await fixture()
  await api.selectDestination('lib')
  edit('B','新稿')
  const batch=await api.claimBatch('lib',new Map())
  await api.settleBatch(batch,[],{key:'chapters:B',remote:{id:'B',content:'另一稿'},revision:8})
  const [before]=await api.listConflicts()
  assert.equal(before.local.content,'新稿')
  assert.equal(before.remote.content,'另一稿')
  edit('B','后续内容')
  await assert.rejects(api.chooseVersion(before,'library',before.remote),/版本已变动/)
  await api.claimBatch('lib',new Map())
  const [current]=await api.listConflicts()
  await api.chooseVersion(current,'local')
  assert.equal((await api.claimBatch('lib',new Map())).entries[0].baseRevision,8)
  assert.equal(db.table('chapters').get('B').content,'后续内容')
})

test('首次连接只去除内容完全一致的记录，有差异时不提交',async()=>{
  const {api,edit}=await fixture()
  edit('A','相同')
  edit('B','不同')
  const remote = new Map(['A','B'].map(id=>['chapters:'+id,{revision:3,row:{id,content:'相同'}}]))
  await api.reconcileUnbound(remote,'lib')
  const stats=await api.journalStats()
  assert.equal(stats.pending,1)
  assert.equal(stats.conflicts,1)
  assert.equal((await api.listConflicts())[0].entityId,'B')
})

test('超过 200 项分批确认，可恢复未完批次',async()=>{
  const {api,edit}=await fixture()
  await api.selectDestination('lib')
  for(let i=0;i<235;i++)edit(String(i),'一')
  const sizes=[]
  for(let i=0;i<6;i++){
    const batch=await api.claimBatch('lib',new Map())
    if(!batch)break
    sizes.push(batch.entries.length)
    await api.settleBatch(batch,batch.entries.map(e=>({...e,revision:1})))
  }
  assert.deepEqual(sizes,[50,50,50,50,35])
  assert.equal((await api.journalStats()).pending,0)
})

test('升级没有回执的旧稿与作品库不同时保留两份，相同内容只记基线',async()=>{
  const {api,db}=await fixture()
  for(const id of ['a','b'])db.table('chapters').put({id,content:'本机末句'})
  await api.applyLibraryRows(['a','b'].map(id=>({id,table:'chapters',kind:'put',revision:6,
    row:{id,content:id==='a'?'外部末句':'本机末句'}})), 'lib')
  assert.equal(db.table('chapters').get('a').content,'本机末句')
  assert.equal((await api.listConflicts()).length,1)
  assert.equal(db.libraryMeta.get('chapters:b').revision,6)
})

test('打开中的作品收到改写或删除，保留原稿并要求核对，更新后旧选择失效',async()=>{
  const {api,db,edit}=await fixture()
  await api.selectDestination('lib')
  const row={id:'a',workId:'w',content:'原稿'}
  const op={id:'a',table:'chapters',kind:'put',revision:2,row}
  await api.applyLibraryRows([op],'lib')
  await api.applyLibraryRows([{...op,row:{...row,content:'远端修改'},revision:3}],'lib',new Set(['w']))
  assert.equal(db.table('chapters').get('a').content,'原稿')
  edit('a','作者仍在写')
  assert.equal(await api.claimBatch('lib',new Map()),null)
  const [before]=await api.listConflicts()
  assert.equal(before.remote.content,'远端修改')
  await api.applyLibraryRows([{...op,kind:'delete',revision:4,row:null}],'lib')
  await assert.rejects(api.chooseVersion(before,'local'),/版本已变动/)
  const [after]=await api.listConflicts()
  assert.equal(after.remote,null)
  assert.equal(after.local.content,'作者仍在写')
})

test('未确认的批次不推进已核对的序号，旧回执结算后补收外部新改动',async()=>{
  const {api,db,edit}=await fixture()
  await api.selectDestination('lib')
  edit('a','稿一')
  const batch=await api.claimBatch('lib',new Map())
  const remote=[{id:'a',table:'chapters',kind:'put',revision:2,row:{id:'a',content:'稿二'}}]
  assert.equal(await api.applyLibraryRows(remote,'lib'),false)
  await api.settleBatch(batch,[{...batch.entries[0],revision:1}])
  assert.equal(await api.applyLibraryRows(remote,'lib'),true)
  assert.equal(db.table('chapters').get('a').content,'稿二')
})

test('完整同步流程经历离线、重启、写入成功丢回执和再次启动，接收后续修改',async()=>{
  const {db,edit,api,start}=await fixture()
  await api.selectDestination('lib')
  await api.applyLibraryRows([{id:'a',table:'chapters',revision:1,kind:'put',row:{id:'a',content:'旧稿'}}],'lib')
  edit('a','本机尾句')
  let online=false, seq=1, content='旧稿'
  const calls=[]
  const bridge={
    libraryStatus(){ if(!online) throw Error('目录不可用');return {seq,dir:'lib'} },
    librarySnapshot:()=>({seq,data:{chapters:[{id:'a',content}]},revisions:{'chapters:a':seq}}),
    libraryPull:after=>({seq,ops:seq>after?[{id:'a',kind:'put',table:'chapters',row:{id:'a',content},revision:seq}]:[]}),
    librarySubmit({requestId,ops}){
      calls.push(requestId)
      assert.equal(ops[0].row.content,'本机尾句')
      assert.equal(ops[0].baseRevision,1)
      if(calls.length===1){seq=2;content=ops[0].row.content;throw Error('回执中断')}
      return {replayed:true,seq:2,revisions:[{id:'a',table:'chapters',kind:'put',revision:2}]}
    }
  }
  const first=await start(bridge)
  assert.equal(first.librarySyncState.pending,1)
  const restart=await start(bridge)
  assert.match(restart.librarySyncState.error,/目录不可用/)
  assert.equal(calls.length,0)
  online=true
  await restart.flushLibraryNow()
  assert.equal(db.table('chapters').get('a').content,'本机尾句')
  assert.equal(restart.librarySyncState.pending,1)
  seq=3;content='在另一台设备续写'
  const third=await start(bridge)
  await third.flushLibraryNow()
  assert.equal(third.librarySyncState.pending,0)
  assert.equal(calls.length,2)
  assert.equal(calls[0],calls[1])
  assert.equal(db.table('chapters').get('a').content,content)
})

test('初次升级补写同一本书中遗漏的本机新章节，离线删除不复活，不跨库搬书',async()=>{
  const {db,api,start}=await fixture()
  await api.selectDestination('lib')
  const chapter={id:'deleted',workId:'w',content:'对方删除'}
  await api.applyLibraryRows([{id:chapter.id,table:'chapters',kind:'put',revision:3,row:chapter}], 'lib')
  db.table('chapters').put({id:'lost',workId:'w',content:'升级前未同步'})
  db.table('chapters').put({id:'other',workId:'x',content:'另一本书'})
  const uploaded=[]
  await start({
    libraryStatus:()=>({dir:'lib',seq:4}),
    librarySnapshot:()=>({seq:4,data:{works:[{id:'w'}],chapters:[]},deletions:{'chapters:deleted':4}}),
    libraryPull:()=>({seq:4,ops:[]}),
    librarySubmit:({ops})=>{ uploaded.push(...ops);return {seq:5,revisions:ops.map(o=>({...o,revision:1}))} }
  })
  assert.equal(db.table('chapters').get('deleted'),undefined)
  assert.equal(uploaded.length,1)
  assert.equal(uploaded[0].id,'lost')
  assert.equal(uploaded[0].baseRevision,0)
  assert.equal(db.table('chapters').get('other').content,'另一本书')
})

test('整库替换前补入未拉取条目，确认前序号变化或离线都不能替换',async()=>{
  const {db,start}=await fixture()
  let seq=0,online=true
  const bridge={
    libraryStatus:()=>{ if(!online)throw Error('已断开');return {dir:'lib',seq} },
    librarySnapshot:()=>({seq,data:{chapters:seq?[{id:'a',content:'应保护的外来稿'}]:[]},revisions:{'chapters:a':1}}),
    libraryPull:()=>({seq,ops:[]}),librarySubmit:()=>assert.fail('不应提交')
  }
  const sync=await start(bridge)
  seq=1
  await sync.prepareLibraryRestore()
  assert.equal(db.table('chapters').get('a').content,'应保护的外来稿')
  sync.verifyLibraryRestore({dir:'lib',seq})
  assert.throws(()=>sync.verifyLibraryRestore({dir:'lib',seq:2}),/新修改/)
  await sync.finishLibraryRestore(false)
  online=false
  await assert.rejects(sync.prepareLibraryRestore(),/已断开/)
})
