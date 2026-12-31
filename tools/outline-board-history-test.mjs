// node tools/outline-board-history-test.mjs — 只执行声明，隔离宿主、计时器和数据库。
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { babelParse } from '@vue/compiler-sfc'
import { defineStore, createPinia } from 'pinia'
import * as history from '../src/services/outline-history.js'
import * as boardService from '../src/services/outline-board.js'
import { rowHash } from '../src/services/project/text.js'
import { relationTransaction, flattenRelations } from '../src/components/outline/canvas-relations.js'
import { BACKUP_TABLES, MANIFEST, parseBackup } from '../src/db/backup-format.js'

const copy = value => JSON.parse(JSON.stringify(value))
const noop = () => {}
function isolate(path, names, env, all = false) {
  const text = readFileSync(new URL('../src/' + path + '.js', import.meta.url), 'utf8')
  const lines = []
  for (const stmt of babelParse(text, { sourceType: 'module' }).program.body) {
    const node = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt
    const name = node?.id?.name || node?.declarations?.[0]?.id?.name
    if (name && (all || names.includes(name))) lines.push(text.slice(node.start, node.end))
  }
  return new Function(...Object.keys(env), '"use strict"\n' + lines.join('\n') + '\nreturn {' + names + '}')(...Object.values(env))
}

const empty = (workId = 'w') => ({ version: 1, workId, revision: 0, bands: [], areas: [], members: {} })
const area = { id: 'a', scopeId: null, parentAreaId: null, title: '幕', inset: { left: 1, top: 2, right: 3, bottom: 4 } }
const band = { id: 'r', scopeId: null, title: '线', subtitle: '', axis: 'row', areaId: 'a',
  rect: { x: 0, y: 0, w: 500, h: 100 }, style: { color: '#abcd12' } }
const member = { rowId: 'r', colId: null, areaId: 'a', manualAxes: ['row'], saved: { future: true } }
const layout = () => copy({ ...empty(), bands: [band], areas: [area], members: { n: member }, extra: 42 })
const node = { id: 'n', workId: 'w', kind: 'event', parentId: null, canvasX: 1, title: '手稿', html: '<b>旧</b>', pin: true, rels: [] }
const key = 'olboard:v1:w'

async function fixture() {
  const db = { before: noop, writes: 0, table: name => db[name],
    async transaction(mode, ...tables) {
      const run = tables.pop()
      const saved = tables.flat().map(t => structuredClone(t.rows))
      try { return await run() } catch (error) {
        tables.flat().forEach((t, i) => { t.rows = saved[i] })
        throw error
      }
    } }
  for (const name of ['works', 'olnodes', 'appconfig']) db[name] = {
    rows: new Map(),
    async get(id) { return structuredClone(this.rows.get(id)) },
    async bulkGet(ids) { return Promise.all(ids.map(id => this.get(id))) },
    async put(row) {
      db.writes++
      await db.before(name, row)
      this.rows.set(row.key ?? row.id, structuredClone(row))
    },
    async bulkPut(rows) { for (const row of rows) await this.put(row) },
    async bulkDelete(ids) { for (const id of ids) this.rows.delete(id) },
    where(field) { return { equals: value => ({ toArray: async () => copy([...this.rows.values()].filter(r => r[field] === value)) }) } }
  }
  const ui = { autosave: {}, locked: false }
  const env = { defineStore, db, now: () => 10, uid: () => 'uid', useUiStore: () => ui, isPopped: (_work,_type,id) => ui.locked || (!!id && id===ui.poppedId),
    relationTransaction, flattenRelations, ...history, ...boardService, window: new EventTarget(), librarySyncState: {}, SOURCE_TABLES: ['olnodes'],
    setTimeout: noop, clearTimeout: noop, captureWritingPositions: noop, flushWritingPositions: noop,
    mergeMemoryIntent: (a, b) => ({ ...a, ...b }), putRow: async (table, row) => { await db[table].put(copy(row)); return row } }
  const boardRepo = isolate('db/outline-board', ['readBoard', 'readOutlineBundle', 'prepareBoardWrite'], env, true)
  Object.assign(env, boardRepo)
  env.outlineHistory = isolate('db/outline-history', ['saveSnapshot'], env, true)
  Object.assign(env, isolate('services/autosave', ['autosave', 'registerFlushHook'], env, true))
  const work = isolate('stores/work', ['useWorkStore'], env).useWorkStore(createPinia())
  assert.equal(typeof work.olnodeApplyBoard, 'function', '缺少布局批量提交动作')
  work.work = { id: 'w' }
  work.olnodes = [copy(node)]
  db.works.rows.set('w', { id: 'w' })
  db.olnodes.rows.set('n', copy(node))
  return { ...env, work, ui, persisted: () => structuredClone([db.olnodes.rows, db.appconfig.rows]) }
}

test('首次附着批注仅写布局，锁定卡片阻止更改与历史回放，解锁可撤销', async () => {
  const { work, ui, autosave, readOutlineBundle } = await fixture()
  const ink = {id:'draw',kind:'arrow',color:'#9db5c1',opacity:1,width:3,points:[[1,2],[3,4]],scopeId:null,anchorId:'n'}
  const draft = { ...empty(), sketches:[ink] }
  ui.poppedId='n'
  assert.equal(work.olnodeApplyBoard(draft),false)
  assert.equal(work.olUndo.length,0)
  ui.poppedId=null
  assert.ok(work.olnodeApplyBoard(draft))
  await autosave.flushStrict()
  assert.deepEqual((await readOutlineBundle('w')).olBoard.sketches,[ink])
  ui.poppedId='n'
  assert.equal(work.olnodeUndo(),false)
  assert.equal(work.olUndo.length,1)
  ui.poppedId=null
  assert.ok(work.olnodeUndo())
  await autosave.flushStrict()
  assert.equal((await readOutlineBundle('w')).olBoard.sketches,undefined)
  assert.deepEqual(copy(work.olnodes),[node])
})

test('画笔严格校验，换书重映射挂点，删除卡片保留世界坐标',()=>{
  const ink={id:'ink',anchorId:'n',scopeId:null,kind:'pen',points:[[10,5],[20,8]],color:'#998899',width:2,opacity:0.5}
  const draft={...empty(),sketches:[ink]}
  const remapped=boardService.remapBoard(draft,'book2',new Map([['n','new']]))
  assert.equal(remapped.sketches[0].anchorId,'new')
  const result=boardService.validateBoard(draft,'w',[{...node,deletedAt:9}],true)
  assert.equal(result.sketches[0].anchorId,null)
  assert.deepEqual(result.sketches[0].points,[[11,5],[21,8]])
  for(const change of [{points:[[NaN,0]]},{color:'url(x)'},{kind:'html'},{width:0},{anchorId:'wrong'},{scopeId:'bad',anchorId:null},{points:Array(4097).fill([2,4])}]){
    assert.throws(()=>boardService.checkSketches([{...ink,...change}],'w',[node]))
  }
})

test('旧书零写回，纯节点无空记录，旧快照兼容', async () => {
  const { work, db, readBoard, autosave } = await fixture()
  assert.equal(work.olBoard, null)
  assert.equal(work.olBoardReadOnly, false)
  assert.deepEqual(await readBoard('w'), empty())
  assert.equal(db.writes, 0)
  assert.equal(work.olnodeApplyBoard(empty(), [{ id: 'n', canvasX: 12 }]), true)
  await autosave.flushStrict()
  assert.equal(db.appconfig.rows.size, 0)
  work.olUndo.push(JSON.stringify([node]))
  assert(work.olnodeUndo())
  await autosave.flushStrict()
  assert.equal((await db.olnodes.get('n')).canvasX, 1)
  assert.equal(db.appconfig.rows.size, 0)
})

test('空区域与内联命名合并，纯布局可连续撤销重做且版本递增', async () => {
  const { work, db, autosave } = await fixture()
  assert(work.olnodeApplyBoard({ ...empty(), areas: [area] }))
  const next = copy(work.olBoard)
  next.areas[0].title = '改名'
  assert(work.olnodeApplyBoard(next, [], { recordUndo: false }))
  assert.equal(work.olUndo.length, 1)
  assert.equal(work.olBoard.revision, 2)
  assert.equal(work.olnodeApplyBoard(next), false)
  await autosave.flushStrict()
  assert.deepEqual((await db.appconfig.get(key)).value, copy(work.olBoard))
  assert(work.olnodeUndo())
  await autosave.flushStrict()
  assert.equal(work.olBoard.areas.length, 0)
  assert(work.olnodeRedo())
  await autosave.flushStrict()
  assert.equal((await db.appconfig.get(key)).value.revision, 4)
  assert.equal(work.olBoard.areas[0].title, '改名')
})

test('跨书、无效成员、循环、非法样式、只读与锁整批拒绝', async () => {
  const { work, db, ui } = await fixture()
  for (const edit of [
    b => b.workId = 'B', b => b.version++, b => b.areas[0].parentAreaId = 'a',
    b => b.bands[0].scopeId = 'n', b => b.members.missing = member, b => b.members.n.rowId = 'missing',
    b => b.bands[0].style.fill = 'url(x)', b => b.members.n.manualAxes = ['x'], b => b.bands[0].rect.w = Infinity
  ]) {
    const b = layout()
    edit(b)
    assert.equal(work.olnodeApplyBoard(b, [{ id: 'n', canvasX: 300 }]), false)
  }
  for (const patch of [{ id: 'new' }, { id: 'n', workId: 'B' }, { id: 'n', parentId: 'n' }])
    assert.equal(work.olnodeApplyBoard(layout(), [patch]), false)
  for (const [target, field] of [[work, 'aiApplying'], [ui, 'readMode'], [ui, 'locked'], [work, 'olBoardReadOnly']]) {
    target[field] = true
    assert.equal(work.olnodeApplyBoard(layout()), false)
    target[field] = false
  }
  assert.deepEqual(copy(work.olnodes), [node])
  assert.equal(work.olUndo.length + db.writes, 0)
})

test('第二写故障回滚，合并新意图后重试，过期写入不覆盖', async () => {
  const { work, db, autosave, persisted } = await fixture()
  const before = persisted()
  assert(work.olnodeApplyBoard(layout(), [{ id: 'n', canvasX: 101 }]))
  db.before = table => { if (table === 'appconfig') throw Error('第二写失败') }
  await assert.rejects(autosave.flushStrict(), /第二写失败/)
  assert.deepEqual(persisted(), before)
  assert.equal(autosave.state, 'error')
  assert(autosave.hasPending('olnodes', 'n'))
  assert(work.olnodeApplyBoard({ ...copy(work.olBoard), extra: 43 }))
  db.before = noop
  await autosave.flushStrict()
  assert.equal((await db.olnodes.get('n')).canvasX, 101)
  assert.deepEqual((await db.appconfig.get(key)).value, copy(work.olBoard))
  db.appconfig.rows.get(key).value.revision++
  const remote = persisted()
  assert(work.olnodeApplyBoard({ ...copy(work.olBoard), extra: 44 }, [{ id: 'n', canvasX: 201 }]))
  await assert.rejects(autosave.flushStrict())
  assert.deepEqual(persisted(), remote)
})

test('另一窗口只改了节点富文本时，旧布局拖动不能覆盖新稿', async () => {
  const { work, db, autosave, persisted } = await fixture()
  db.olnodes.rows.get('n').html = '<b>他窗新稿</b>'
  const before = persisted()
  assert(work.olnodeApplyBoard(layout(), [{ id: 'n', canvasX: 49 }]))
  await assert.rejects(autosave.flushStrict(), /节点已变化/)
  assert.deepEqual(persisted(), before)
})

test('前项缺少基线时接纳首次明确原稿，后续修改不改变该原稿', async () => {
  const { db, autosave } = await fixture()
  const before = { ...node, rels: [{ id: 'edge', label: '原标签' }] }
  db.olnodes.rows.set('n', copy(before))
  autosave.mark('olnodes', { ...node, title: '改名' })
  autosave.mark('olnodes', { ...node, title: '改名', canvasX: 9 }, { outlineHistory: 'put', outlineBefore: before })
  before.rels[0].label = '稍后修改'
  await autosave.flushStrict()
  assert.equal((await db.olnodes.get('n')).canvasX, 9)
  autosave.mark('olnodes', { ...node, title: '无原稿' })
  await assert.rejects(autosave.flushStrict(), /节点已变化/)
  assert.equal((await db.olnodes.get('n')).title, '改名')
  db.olnodes.rows.delete('n')
  await assert.rejects(autosave.flushStrict(), /节点已变化/)
  assert.equal(db.olnodes.rows.has('n'), false, '不能把缺失基线当成新建，复活拆窗已删除的行')
})

test('旧编辑排队后拖动分栏，跨窗改稿不能被首写或重试覆盖', async () => {
  const { work, db, autosave, persisted } = await fixture()
  work.olnodeSetTitle('n', '本窗改名')
  work.olnodeSetRich('n', '本窗编辑')
  assert(work.olnodeApplyBoard(layout(), [{ id: 'n', canvasX: 10 }]))
  db.olnodes.rows.get('n').html = '<b>拆窗新稿</b>'
  const remote = persisted()
  await assert.rejects(autosave.flushStrict(), /节点已变化/)
  assert.deepEqual(persisted(), remote)
  assert(autosave.hasPending('olboard', 'w'))
  work.olnodeSetTitle('n', '继续改名')
  await assert.rejects(autosave.flushStrict(), /节点已变化/)
  assert.deepEqual(persisted(), remote)
  db.olnodes.rows.set('n', copy(node))
  await autosave.flushStrict()
  assert.equal((await db.olnodes.get('n')).title, '继续改名')
  assert.equal((await db.appconfig.get(key)).value.revision, 1)
})

test('普通编辑和无布局的撤销也不能覆盖未通知到的拆窗新稿', async () => {
  for (const undo of [false, true]) {
    const { work, db, autosave, persisted } = await fixture()
    work.olnodePushUndo(true)
    work.olnodeSetTitle('n', '本窗改名')
    if (undo) await autosave.flushStrict()
    db.olnodes.rows.get('n').html = '<b>拆窗新稿</b>'
    const remote = persisted()
    if (undo) assert(work.olnodeUndo())
    await assert.rejects(autosave.flushStrict(), /节点已变化/)
    assert.deepEqual(persisted(), remote)
  }
})

test('旧编辑仍在队列时拖动可一起落盘，之后可以连续撤销', async () => {
  const { work, db, autosave } = await fixture()
  work.olnodePushUndo(true)
  work.olnodeSetTitle('n', '刚输入')
  assert(work.olnodeApplyBoard(layout(), [{ id: 'n', canvasX: 10 }]))
  assert(work.olnodeApplyBoard(copy(work.olBoard), [{ id: 'n', canvasX: 20 }]))
  await autosave.flushStrict()
  assert.equal((await db.olnodes.get('n')).title, '刚输入')
  assert(work.olnodeUndo())
  assert(work.olnodeUndo())
  assert(work.olnodeUndo())
  await autosave.flushStrict()
  assert.equal((await db.olnodes.get('n')).title, node.title)
})

test('在途普通编辑叠加分栏拖动，成功接续新基线，失败用原稿重试', async () => {
  for (const fail of [false, true]) {
    const { work, db, autosave } = await fixture()
    const entered = Promise.withResolvers(), resume = Promise.withResolvers()
    db.before = async () => {
      entered.resolve()
      await resume.promise
      if (fail) throw Error('首次写失败')
    }
    work.olnodeSetTitle('n', '第一版')
    const saving = autosave.flushAll()
    await entered.promise
    work.olnodeSetTitle('n', '第二版')
    assert(work.olnodeApplyBoard(layout(), [{ id: 'n', canvasX: 33 }]))
    resume.resolve()
    assert.equal(!!(await saving).failed, fail)
    db.before = noop
    assert.equal((await db.olnodes.get('n')).title, fail ? node.title : '第一版')
    await autosave.flushStrict()
    assert.equal((await db.olnodes.get('n')).title, '第二版')
    assert.equal((await db.olnodes.get('n')).canvasX, 33)
  }
})

test('旧画布新建后再拖动，首次不存在的基线不能被第二次入队替换', async () => {
  const { work, db, autosave, persisted } = await fixture()
  const added = work.olnodeAdd(null, { title: '新节点' })
  assert(work.olnodeApplyBoard(layout(), [{ id: added.id, canvasX: 22 }]))
  db.olnodes.rows.set(added.id, { ...node, id: added.id, title: '另一窗口' })
  const remote = persisted()
  await assert.rejects(autosave.flushStrict(), /节点已变化/)
  assert.deepEqual(persisted(), remote)
  db.olnodes.rows.delete(added.id)
  await autosave.flushStrict()
  assert.equal((await db.olnodes.get(added.id)).canvasX, 22)
})

test('普通容器编组和解散经过真实 Store 后归属与嵌套 saved 不丢失', async () => {
  const { planGroup, planDissolve } = await import('../src/services/outline-grouping.js')
  const { work, autosave, readOutlineBundle } = await fixture()
  assert(work.olnodeApplyBoard(layout()))
  const pick = { scopeId: null, nodeIds: ['n'], rect: { x: 0, y: 0, w: 600, h: 400 },
    cards: [{ id: 'n', x: 1, y: 2, w: 220, h: 120 }] }
  const group = planGroup(work.olnodes, pick, { board: work.olBoard, id: 'box', now: 123, workId: 'w' })
  assert(work.olnodeApplyBoard(group.board, group.nodePatch))
  await autosave.flushStrict()
  const { olBoard, olnodes } = await readOutlineBundle('w')
  assert.equal(olBoard.members.n.saved.rowId, 'r')
  const dissolve = planDissolve(olnodes, 'box', { board: olBoard, now: 124, workId: 'w', keepNote: false })
  assert(work.olnodeApplyBoard(dissolve.board, dissolve.nodePatch))
  await autosave.flushStrict()
  assert.equal((await readOutlineBundle('w')).olBoard.members.n.rowId, 'r')
})

test('旧画布移动、删除、恢复及重开保留未动成员与 saved', async () => {
  const { work, autosave, readOutlineBundle } = await fixture()
  const board = layout()
  board.members.other = copy(member)
  const box = { ...node, id: 'box', kind: 'container' }
  assert(work.olnodeApplyBoard(board, [box, { ...node, id: 'other' }]))
  await autosave.flushStrict()
  assert(work.olnodeMoveTo('n', 'box'))
  await autosave.flushStrict()
  assert.deepEqual((await readOutlineBundle('w')).olBoard.members, { other: member })
  assert(work.olnodeUndo())
  await autosave.flushStrict()
  assert.deepEqual(copy(work.olBoard.members), board.members)
  work.olnodeRemove('other')
  await autosave.flushStrict()
  assert.deepEqual((await readOutlineBundle('w')).olBoard.members, { n: member })
  assert(work.olnodeUndo())
  await autosave.flushStrict()
  assert.deepEqual((await readOutlineBundle('w')).olBoard.members, board.members)
  work.olnodePushUndo(true)
  work.olnodeSetTitle('n', '旧画布改名')
  await autosave.flushStrict()
  assert(work.olnodeUndo())
  await autosave.flushStrict()
  assert.equal(work.olnodes[0].title, node.title)
  assert.deepEqual((await readOutlineBundle('w')).olBoard.members, board.members)
})

test('软删除自动释放失效成员，更新后可撤销，保留其他数据', async () => {
  const { work, autosave, db } = await fixture()
  assert(work.olnodeApplyBoard(layout()))
  await autosave.flushStrict()
  assert(work.olnodeApplyBoard(copy(work.olBoard), [{ id: 'n', deletedAt: 22 }]))
  await autosave.flushStrict()
  assert.deepEqual((await db.appconfig.get(key)).value.members, {})
  assert.equal((await db.olnodes.get('n')).deletedAt, 22)
  assert(work.olnodeUndo())
  await autosave.flushStrict()
  assert.equal((await db.olnodes.get('n')).html, node.html)
  assert.deepEqual((await db.appconfig.get(key)).value.members.n, member)
})

test('软删除清理依赖连线，投影 ID 不可作为新端点写入', async () => {
  const { work, autosave, db } = await fixture()
  const link = { id: 'edge', toId: 'n', kind: '因果' }
  const source = { ...node, id: 'other', rels: [link] }
  assert(work.olnodeApplyBoard(layout(), [source]))
  await autosave.flushStrict()
  assert.equal(work.olnodeApplyBoard(copy(work.olBoard), [{ id: 'other', rels: [{ ...link, toId: 'proxy' }] }]), false)
  assert(work.olnodeApplyBoard(copy(work.olBoard), [{ id: 'n', deletedAt: 1 }]))
  await autosave.flushStrict()
  assert.deepEqual((await db.olnodes.get('other')).rels, [])
  assert(work.olnodeUndo())
  await autosave.flushStrict()
  assert.deepEqual((await db.olnodes.get('other')).rels, [link])
})

test('历史第二写失败不拆批，重试后重做，损坏或跨书历史不弹栈', async () => {
  const { work, db, autosave, persisted } = await fixture()
  assert(work.olnodeApplyBoard(layout(), [{ id: 'n', canvasX: 7 }]))
  await autosave.flushStrict()
  const before = persisted()
  db.before = table => { if (table === 'appconfig') throw Error('故障') }
  assert(work.olnodeUndo())
  await assert.rejects(autosave.flushStrict())
  assert.deepEqual(persisted(), before)
  db.before = noop
  await autosave.flushStrict()
  assert(work.olnodeRedo())
  await autosave.flushStrict()
  assert.equal((await db.olnodes.get('n')).canvasX, 7)
  assert.equal((await db.appconfig.get(key)).value.revision, 3)
  for (const invalid of ['{', JSON.stringify([{ ...node, workId: 'b' }]), '{"version":7,"nodes":[]}']) {
    work.olUndo.push(invalid)
    assert.equal(work.olnodeUndo(), false)
    assert.equal(work.olUndo.pop(), invalid)
  }
})

test('在途失败保留下一帧修改，A 书重试不污染 B 书', async () => {
  const { work, db, autosave, persisted } = await fixture()
  const before = persisted()
  const entered = Promise.withResolvers(), resume = Promise.withResolvers()
  db.before = async table => {
    if (table === 'appconfig') { entered.resolve(); await resume.promise; throw Error('在途失败') }
  }
  assert(work.olnodeApplyBoard(layout(), [{ id: 'n', canvasX: 25 }]))
  const saving = autosave.flushAll()
  await entered.promise
  assert(work.olnodeApplyBoard({ ...copy(work.olBoard), extra: 111 }, [{ id: 'n', canvasX: 31 }]))
  resume.resolve()
  assert.equal((await saving).failed, true)
  assert.deepEqual(persisted(), before)
  db.before = noop
  work.work = { id: 'b' }
  work.olBoard = null
  work.olnodes = []
  db.works.rows.set('b', { id: 'b' })
  assert.equal(work.olnodeApplyBoard(layout()), false)
  assert(work.olnodeApplyBoard({ ...empty('b'), areas: [area] }))
  await autosave.flushStrict()
  assert.equal((await db.olnodes.get('n')).canvasX, 31)
  assert.equal((await db.appconfig.get(key)).value.extra, 111)
  assert.equal((await db.appconfig.get('olboard:v1:b')).value.workId, 'b')
})

test('作品回收与未知版本、同版本内容变化、跨作品新 ID 冲突时均不得覆盖', async () => {
  for (const conflict of ['trash', 'unknown', 'sameRev', 'collision', 'missing']) {
    const { work, db, autosave, persisted } = await fixture()
    assert(work.olnodeApplyBoard(layout()))
    await autosave.flushStrict()
    assert(work.olnodeApplyBoard({ ...copy(work.olBoard), extra: 45 }, [{ ...node, id: 'new' }]))
    if (conflict === 'trash') db.works.rows.get('w').deletedAt = 15
    if (conflict === 'unknown') db.appconfig.rows.get(key).value.version++
    if (conflict === 'sameRev') db.appconfig.rows.get(key).value.extra = 1000
    if (conflict === 'collision') db.olnodes.rows.set('new', { ...node, workId: 'b', id: 'new' })
    if (conflict === 'missing') db.appconfig.rows.delete(key)
    const before = persisted()
    await assert.rejects(autosave.flushStrict())
    assert.deepEqual(persisted(), before)
  }
})

test('复制重映射作用层与成员，缺映射时拒绝，旧书无布局', async () => {
  const { remapBoard } = await fixture()
  const original = layout()
  original.bands[0].scopeId = original.areas[0].scopeId = 'box'
  assert.throws(() => remapBoard(original, 'b', new Map()))
  assert.equal(remapBoard(null, 'b', new Map()), null)
  const result = remapBoard(original, 'b', new Map([['box', 'B1'], ['n', 'N1']]))
  assert.equal(result.bands[0].scopeId, 'B1')
  assert.equal(result.areas[0].scopeId, 'B1')
  assert.deepEqual(result.members, { N1: member })
  assert.equal(result.workId, 'b')
  assert.equal(original.workId, 'w')
})

test('跨窗口只回读已提交的整版，保留本窗待存修改，不接收其他作品', async () => {
  const { db, work, autosave } = await fixture()
  db.appconfig.rows.set(key, { key, value: { ...layout(), revision: 1 } })
  db.olnodes.rows.get('n').canvasX = 62
  assert.equal(await work.olnodeReloadSnapshot('other'), false)
  assert.equal(await work.olnodeReloadSnapshot('w'), true)
  assert.equal(work.olnodes[0].canvasX, 62)
  assert.equal(work.olBoard.revision, 1)
  work.olnodePushUndo(true)
  work.olnodeSetCanvas('n', 123, 45)
  assert.equal(await work.olnodeReloadSnapshot('w'), false)
  assert.equal(work.olnodes[0].canvasX, 123)
  await autosave.flushStrict()
})

test('普通节点通知整版回读，作废主窗旧撤销重做，保留索引通知和本窗草稿', async () => {
  const { work, db, autosave } = await fixture()
  let refreshed = 0
  const { handleAiEvent } = isolate('services/ai/runtime', ['handleAiEvent'], {
    useWorkStore: () => work, autosave, cancelMemoryJobs: noop, isMain: () => false,
    useAiStore: () => ({ refreshKnowledge: () => refreshed++ }),
    useUiStore: () => ({ experimentalAiEnabled: true }),
    readAiSourceRow: () => assert.fail('普通节点不能单行合并')
  })
  const panel = await fixture()
  panel.db.olnodes.rows = db.olnodes.rows
  const sent = []
  panel.window.native = { appBroadcast: msg => sent.push(msg) }
  work.olnodePushUndo(true)
  work.olRedo.push(JSON.stringify([{ ...node, title: '旧重做' }]))
  work.selOlnodeId = 'removed'
  work.olnodes.push({ ...node, id: 'removed' })
  panel.work.olnodeSetRich('n', '拆窗新稿', '<b>拆窗新稿</b>')
  await panel.autosave.flushStrict()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].data.table, 'olnodes')
  assert(!sent[0].data.outlineSnapshot)
  const notify = overrides => handleAiEvent({ ...sent[0], data: { ...sent[0].data, ...overrides } })
  db.appconfig.rows.set(key, { key, value: { ...layout(), revision: 3 } })
  await notify({ origin: autosave.origin })
  await notify({ workId: 'other' })
  await notify({ outlineSnapshot: true })
  assert.equal(work.olUndo.length, 1)
  assert.equal(work.olRedo.length, 1)
  assert.equal(work.olnodes[0].html, node.html)
  await notify()
  assert.equal(refreshed, 3)
  assert.equal(work.olnodes.length, 1)
  assert.equal(work.olnodes[0].html, '<b>拆窗新稿</b>')
  assert.equal(work.olBoard.revision, 3)
  assert.equal(work.selOlnodeId, null)
  assert.equal(work.olUndoAt, 0)
  assert.equal(work.olnodeUndo(), false)
  assert.equal(work.olnodeRedo(), false)
  work.olnodeSetTitle('n', '本窗待存')
  await notify({ id: 'other-node' })
  assert.equal(work.olnodes[0].title, '本窗待存')
  await autosave.flushStrict()
  assert.equal((await db.olnodes.get('n')).html, '<b>拆窗新稿</b>')
})

test('跨窗事件只携带作品和节点 ID，纯布局同样通知，接收端按整批回读', async () => {
  const f = await fixture()
  const sent = []
  f.window.native = { appBroadcast: msg => sent.push(msg) }
  assert(f.work.olnodeApplyBoard(layout(), [{ id: 'n', canvasX: 10 }]))
  await f.autosave.flushStrict()
  assert(f.work.olnodeApplyBoard({ ...copy(f.work.olBoard), extra: 9 }))
  await f.autosave.flushStrict()
  assert.deepEqual(sent.map(m => m.data.table), ['olnodes', 'olboard', 'olboard'])
  assert(!JSON.stringify(sent).includes('手稿'))
  const received = []
  const { handleAiEvent } = isolate('services/ai/runtime', ['handleAiEvent'], {
    useWorkStore: () => ({ work: { id: 'w' }, olnodeReloadSnapshot: id => received.push(id) }),
    useAiStore: () => ({ refreshKnowledge: noop }), cancelMemoryJobs: noop, isMain: () => false,
    useUiStore: () => ({ experimentalAiEnabled: false }),
    autosave: { origin: 'receiver', hasPending: () => false }, readAiSourceRow: () => assert.fail('不可逐行覆盖')
  })
  for (const msg of sent) await handleAiEvent(msg)
  assert.deepEqual(received, ['w', 'w'])
})

test('AI 提案审计失败后恢复历史与原布局，新增节点只软删除', async () => {
  const f = await fixture()
  const { work, db, autosave } = f
  assert(work.olnodeApplyBoard(layout()))
  await autosave.flushStrict()
  const before = copy([work.olBoard, work.olUndo, work.olRedo])
  const entityHash = row => JSON.stringify({ ...row, updatedAt: 0 })
  const { applyProposal } = isolate('services/ai/application', ['applyProposal'], {
    ...f, entityHash, clone: copy, aiRows: async () => [], leaseJob: async () => true, updateJob: noop,
    nextTick: async () => {}, putAiRow: async () => { throw Error('审计失败') }
  }, true)
  await assert.rejects(applyProposal(work, { id: 'p', kind: 'plan', task: 'outline', anchorId: 'n', workId: 'w',
    sourceHash: entityHash(node), nodes: [{ title: '提案', points: '正文' }] }), /审计失败/)
  assert.deepEqual(copy([work.olBoard, work.olUndo, work.olRedo]), before)
  assert.deepEqual((await db.appconfig.get(key)).value, before[0])
  assert((await db.olnodes.get('uid')).deletedAt)
})

async function aiOutline(beforeAudit = noop) {
  const f = await fixture()
  const { db, work, autosave } = f
  const anchor = { ...node, kind: 'container' }
  const sibling = { ...node, id: 'sibling', parentId: anchor.id }
  work.olnodes = copy([anchor, sibling])
  for (const row of work.olnodes) db.olnodes.rows.set(row.id, copy(row))
  const audits = new Map()
  db.airuns = { get: async id => structuredClone(audits.get(id)) }
  const { applyProposal, undoApplication } = isolate('services/ai/application', ['applyProposal', 'undoApplication'], {
    ...f, entityHash: rowHash, clone: copy, aiRows: async () => [...audits.values()],
    leaseJob: async () => true, updateJob: noop, nextTick: async () => {},
    async putAiRow(table, row) {
      assert.equal(table, 'airuns')
      await beforeAudit(row, f)
      audits.set(row.id, copy(row))
    }
  }, true)
  const card = { id: 'p', kind: 'plan', task: 'outline', anchorId: anchor.id, workId: 'w',
    sourceHash: rowHash(anchor), nodes: [{ title: '提案', points: '正文' }] }
  f.addBand = async () => {
    const board = layout()
    board.bands[0].scopeId = board.areas[0].scopeId = anchor.id
    board.members = { sibling: copy(member), uid: copy(member) }
    assert(work.olnodeApplyBoard(board))
    await autosave.flushStrict()
  }
  return Object.assign(f, { audits, apply: () => applyProposal(work, card), undo: () => undoApplication(work, card.auditId) })
}

async function checkAiRemoval({ work, db, autosave }) {
  assert((await db.olnodes.get('uid')).deletedAt)
  assert.deepEqual(copy(work.olBoard.members), { sibling: member })
  // 直接核对原始记录，避免回读时过滤过期成员掩盖漏写。
  assert.deepEqual((await db.appconfig.get(key)).value, copy(work.olBoard))
  assert.equal(work.olBoard.revision, 2)
  const next = copy(work.olBoard)
  next.bands[0].title = '保留的线索'
  assert(work.olnodeApplyBoard(next), '撤销后仍可编辑分栏')
  await autosave.flushStrict()
  assert.equal((await db.appconfig.get(key)).value.bands[0].title, '保留的线索')
}

test('AI 创建节点后作者加分栏，撤销只释放该节点，布局仍可编辑', async () => {
  const f = await aiOutline()
  const { auditId } = await f.apply()
  await f.addBand()
  await f.undo()
  assert.equal(f.audits.get(auditId).status, 'undone')
  await checkAiRemoval(f)
})

test('AI 写审计期间新增分栏，审计失败回滚同批释放提案成员', async () => {
  const f = await aiOutline(async (_, ctx) => {
    await ctx.addBand()
    throw Error('审计失败')
  })
  await assert.rejects(f.apply(), /审计失败/)
  assert.equal(f.audits.size, 0)
  await checkAiRemoval(f)
})

test('AI 撤销前未保存的分栏写入失败，不开始撤销', async () => {
  const f = await aiOutline()
  const { auditId } = await f.apply()
  await f.addBand()
  assert(f.work.olnodeApplyBoard({ ...copy(f.work.olBoard), extra: 50 }))
  f.db.before = table => { if (table === 'appconfig') throw Error('分栏未保存') }
  await assert.rejects(f.undo(), /分栏未保存/)
  assert.equal(f.audits.get(auditId).status, 'applied')
  assert.equal(f.work.olnodes.find(row => row.id === 'uid').deletedAt, null)
  assert(f.work.olBoard.members.uid)
})

test('AI 回滚写布局失败时保留整批待存并报告保存错误', async () => {
  const f = await aiOutline(async (_, ctx) => {
    await ctx.addBand()
    ctx.db.before = table => { if (table === 'appconfig') throw Error('回滚保存失败') }
    throw Error('审计失败')
  })
  await assert.rejects(f.apply(), /回滚保存失败/)
  assert.equal(f.audits.size, 0)
  assert.equal((await f.db.olnodes.get('uid')).deletedAt, null)
  assert((await f.db.appconfig.get(key)).value.members.uid)
  f.db.before = noop
  await f.autosave.flushStrict()
  await checkAiRemoval(f)
})

for (const failedTable of ['olnodes', 'appconfig']) {
  test('AI 撤销写入 ' + failedTable + ' 失败，审计保持 applied，节点与分栏整批重试', async () => {
    const f = await aiOutline()
    const { auditId } = await f.apply()
    await f.addBand()
    const before = f.persisted()
    f.db.before = table => { if (table === failedTable) throw Error('撤销保存失败') }
    await assert.rejects(f.undo(), /撤销保存失败/)
    assert.equal(f.audits.get(auditId).status, 'applied')
    assert.deepEqual(f.persisted(), before)
    assert(f.autosave.hasPending('olnodes', 'uid'))
    assert(f.autosave.hasPending('olboard', 'w'))
    f.db.before = noop
    await f.autosave.flushStrict()
    await checkAiRemoval(f)
  })
}

test('千节点连续布局命令只保留 60 条，历史不递归包含其他快照', async t => {
  const { work, autosave } = await fixture()
  for (let i = 1; i < 1000; i++) work.olnodes.push({ ...node, id: 'n' + i })
  assert(work.olnodeApplyBoard(layout()))
  for (let i = 0; i < 65; i++) {
    const b = copy(work.olBoard)
    b.areas[0].title = '幕' + i
    assert(work.olnodeApplyBoard(b))
  }
  assert.equal(work.olUndo.length, 60)
  const bytes = work.olUndo.reduce((sum, snap) => sum + Buffer.byteLength(snap), 0)
  t.diagnostic('60 条快照 UTF-8 字节总数 ' + bytes)
  assert(bytes < 61 * Buffer.byteLength(JSON.stringify([work.olnodes, work.olBoard])))
  await autosave.flushStrict()
})

test('旧区域缺 inset 仅在内存补零，不改输入也不主动回写，手调留白与可选字段保留', async () => {
  const { db, validateBoard, readOutlineBundle, readBoard, work, autosave, persisted } = await fixture()
  const legacy = layout()
  delete legacy.areas[0].inset
  legacy.areas[0].custom = '旧字段'
  legacy.areas.push({ ...copy(area), id: 'inner', parentAreaId: 'a' })
  db.appconfig.rows.set(key, { key, value: legacy, tag: '保留' })
  const before = persisted()
  const normalized = validateBoard(legacy, 'w', [node])
  assert.deepEqual(normalized.areas[0].inset, { left: 0, top: 0, right: 0, bottom: 0 })
  assert.equal(normalized.areas[0].custom, '旧字段')
  assert.deepEqual(normalized.areas[1].inset, area.inset)
  assert.deepEqual(await readBoard('w'), normalized)
  Object.assign(work, await readOutlineBundle('w'))
  assert.equal(work.olBoardReadOnly, false)
  assert.equal(work.olnodeApplyBoard(legacy), false)
  await autosave.flushStrict()
  assert.equal(db.writes, 0)
  assert.deepEqual(persisted(), before)
  const renamed = copy(work.olBoard)
  renamed.areas[0].title = '旧区域改名'
  assert(work.olnodeApplyBoard(renamed))
  await autosave.flushStrict()
  assert.equal((await db.appconfig.get(key)).tag, '保留')
  assert.equal((await readBoard('w')).areas[0].custom, '旧字段')
})

test('未知版本和损坏记录只读，过时成员不隐藏卡片，备份原样往返', async () => {
  const { db, readOutlineBundle } = await fixture()
  const data = Object.fromEntries(BACKUP_TABLES.map(t => [t, []]))
  data.works = [{ id: 'w', deletedAt: 1 }]
  data.olnodes = [node]
  for (const value of [{ ...layout(), version: 9 }, { ...layout(), workId: 'B' }, layout()]) {
    data.appconfig = [{ key, value }]
    const restored = parseBackup(JSON.stringify({ version: 2, exportedAt: 10, manifest: MANIFEST, data, assets: [] }))
    assert.deepEqual(restored.data.appconfig, data.appconfig)
    db.appconfig.rows.set(key, restored.data.appconfig[0])
    const bundle = await readOutlineBundle('w')
    assert.equal(bundle.olBoardReadOnly, value.version !== 1 || value.workId !== 'w')
    assert.deepEqual(bundle.olnodes, [node])
    assert.deepEqual(bundle.olBoard, bundle.olBoardReadOnly ? null : layout())
  }
  db.olnodes.rows.get('n').deletedAt = 2
  assert.deepEqual((await readOutlineBundle('w')).olBoard.members, {})
  assert.equal(db.writes, 0)
})
