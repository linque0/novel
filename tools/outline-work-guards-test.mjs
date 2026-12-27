// node tools/outline-work-guards-test.mjs — 只取被测声明，宿主、定时器与表均为内存替身。
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { babelParse } from '@vue/compiler-sfc'
import { createPinia, defineStore } from 'pinia'
import * as board from '../src/services/outline-board.js'
import * as history from '../src/services/outline-history.js'
import { planDissolve } from '../src/services/outline-grouping.js'
import { byOrder, catalog } from '../src/services/recycle-core.js'
import { flattenRelations, relationTransaction } from '../src/components/outline/canvas-relations.js'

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

function fixture() {
  let serial = 0
  const ui = { autosave: {}, clearChapterSearch: noop }
  const db = { transaction: (mode, ...args) => args.pop()() }
  for (const name of ['appconfig', 'olnodes', 'works', 'mubu', 'bookmarks', 'annotations']) {
    const rows = new Map()
    db[name] = {
      rows, get: async id => structuredClone(rows.get(id)),
      put: async row => rows.set(row.key ?? row.id, structuredClone(row)),
      add(row) { assert(!rows.has(row.id)); return this.put(row) },
      bulkGet(ids) { return Promise.all(ids.map(id => this.get(id))) },
      bulkPut(items) { return Promise.all(items.map(row => this.put(row))) },
      where: key => ({ equals: id => ({ toArray: async () => copy([...rows.values()].filter(r => r[key] === id)) }) })
    }
  }
  const env = {
    db, defineStore, now: () => 123, uid: () => 'new' + ++serial, byOrder, catalog,
    ...board, ...history, planDissolve, flattenRelations, relationTransaction,
    useUiStore: () => ui, isPopped: (_, type, id) => ui.lock === id,
    setTimeout: noop, clearTimeout: noop, window: new EventTarget(), librarySyncState: {}, SOURCE_TABLES: [],
    captureWritingPositions: noop, flushWritingPositions: noop,
    beginEditing: noop, useAiStore: () => ({ switchWork: noop }), useShelfStore: () => ({ recordOpen: noop }),
    queueProjection: async () => {}, resolveWritingChapter: noop
  }
  env.repo = isolate('db/repo', ['collectExportChapters'], env)
  Object.assign(env, isolate('services/ai/memory-queue-core', ['mergeMemoryIntent'], env))
  Object.assign(env, isolate('db/outline-board', ['readOutlineBundle', 'prepareBoardWrite'], env))
  env.outlineHistory = isolate('db/outline-history', ['saveSnapshot'], env)
  Object.assign(env, isolate('services/autosave', ['autosave', 'pending', 'registerFlushHook'], env, true))
  env.installWordLogHook = noop
  const work = isolate('stores/work', ['useWorkStore'], env).useWorkStore(createPinia())
  work.work = { id: 'A' }
  db.works.rows.set('A', { id: 'A' })
  return { ...env, work, ui, before: id => env.pending.get('olnodes:' + id)?.outlineBefore }
}

const node = (id, parentId = null, fields = {}) => ({
  id, parentId, workId: 'A', kind: 'event', title: id, canvasX: 5, canvasY: 8, rels: [], ...fields
})
function container(outlineFrame) {
  const f = fixture()
  const { work, db } = f
  const nodes = [
    node('outer', null, { kind: 'container' }),
    node('box', 'outer', { kind: 'container', outlineFrame, canvasX: -100, canvasY: 30 }),
    node('child', 'box', { kind: 'container', chapter: '第一章' }), node('grand', 'child')
  ]
  const layout = {
    ...board.emptyBoard('A'), revision: 4,
    areas: [{ id: 'area', scopeId: 'box', parentAreaId: null, title: '幕' }],
    bands: [{ id: 'r', scopeId: 'box', areaId: 'area', axis: 'row', title: '线', subtitle: '',
      rect: { x: 1, y: 2, w: 400, h: 100 }, style: {} }],
    members: { child: { rowId: 'r', colId: null, areaId: 'area', manualAxes: ['row'] } }
  }
  work.olnodes = copy(nodes)
  work.olBoard = board.validateBoard(copy(layout), 'A', nodes)
  for (const n of nodes) db.olnodes.rows.set(n.id, n)
  db.appconfig.rows.set(board.boardKey('A'), { key: board.boardKey('A'), value: layout })
  return f
}

for (const frame of [false, true]) {
  test('解散提升分栏、区域与原样成员，保存与撤销重做一致，outlineFrame=' + frame, async () => {
    const { work, autosave, readOutlineBundle } = container(frame)
    const initial = copy(work.olBoard)
    assert.equal(work.olnodeDissolve('box'), true)
    assert.equal(work.olUndo.length, 1)
    assert.equal(work.olBoard.bands[0]?.scopeId, 'outer')
    assert.equal(work.olBoard.areas[0]?.scopeId, 'outer')
    assert.equal(work.olBoard.bands[0].rect.x, frame ? -99 : 1)
    assert.deepEqual(work.olBoard.members, initial.members)
    const child = work.olnodeChildren('outer')[0]
    assert.deepEqual([child.id, child.canvasX, child.canvasY], ['child', frame ? -95 : 5, frame ? 38 : 8])
    assert.equal(work.olnodeChildren('child')[0].id, 'grand')
    await autosave.flushStrict()
    const saved = await readOutlineBundle('A')
    assert.deepEqual(saved.olBoard, copy(work.olBoard))
    assert.equal(saved.olnodes.find(n => n.id === 'child').parentId, 'outer')
    assert(work.olnodeUndo())
    await autosave.flushStrict()
    assert(board.sameBoard((await readOutlineBundle('A')).olBoard, initial))
    assert(work.olnodeRedo())
    await autosave.flushStrict()
    assert(board.sameBoard((await readOutlineBundle('A')).olBoard, saved.olBoard))
  })
}

test('有入线时留原 ID 便签，锁定子项或未知布局时整批拒绝', () => {
  const { work, ui, pending } = container(true)
  work.olnodes[0].rels = [{ id: 'link', toId: 'box' }]
  ui.lock = 'child'
  const original = history.outlineSnapshot(work)
  assert.equal(work.olnodeDissolve('box'), false)
  ui.lock = null
  work.olBoardReadOnly = true
  assert.equal(work.olnodeDissolve('box'), false)
  assert.equal(history.outlineSnapshot(work), original)
  assert.equal(work.olUndo.length + pending.size, 0)
  work.olBoardReadOnly = false
  assert(work.olnodeDissolve('box'))
  assert.equal(work.olnodes[1].kind, 'note')
  assert.equal(work.olnodes[0].rels[0].toId, 'box')
  assert.equal(work.olBoard.members.child.rowId, 'r')
})

test('内部嵌套区域、成员扩展字段与孙层布局随解散保留', () => {
  const { work } = container(true)
  const layout = work.olBoard
  layout.areas.push({ ...layout.areas[0], id: 'inner', parentAreaId: 'area' })
  layout.areas.push({ ...layout.areas[0], id: 'deep', scopeId: 'child' })
  Object.assign(layout.members.child, { areaId: 'inner', custom: { weight: 4 } })
  layout.members.grand = { rowId: null, colId: null, areaId: 'deep', manualAxes: ['col'] }
  const members = copy(layout.members)
  assert(work.olnodeDissolve('box'))
  assert.deepEqual(work.olBoard.members, members)
  assert.deepEqual(work.olBoard.areas.map(a => [a.scopeId, a.parentAreaId]),
    [['outer', null], ['outer', 'area'], ['child', null]])
})

test('循环父级在解散预览时拒绝，不递归溢出或压栈', () => {
  const { work, pending } = container(true)
  work.olnodes[1].parentId = 'child'
  assert.equal(work.olnodeDissolvePlan('box'), null)
  assert.equal(work.olnodeDissolve('box'), false)
  assert.equal(work.olUndo.length + pending.size, 0)
})

const legacy = id => ({
  work: { id }, volumes: [{ workId: id, id: id + 'v', title: id + '卷' }],
  chapters: [{ workId: id, id: id + 'c', title: id + '章', volumeId: id + 'v' }],
  outlines: [id, id + 'v', id + 'c'].map(refId => ({ workId: id, refId, content: refId + '稿' }))
})
test('A 迁移在途切换到 B，旧总纲、卷、章与迁移标记不串书，重入不重复', async () => {
  const { work, db } = fixture()
  Object.assign(work, legacy('A'))
  const first = work.migrateOlnodes('A')
  Object.assign(work, legacy('B'))
  await first
  const rows = [...db.olnodes.rows.values()]
  assert.deepEqual(rows.map(n => n.text).filter(Boolean), ['A稿', 'Av稿', 'Ac稿'])
  assert.deepEqual(rows.filter(n => n.refId).map(n => n.refId), ['Av', 'Ac'])
  assert(rows.every(n => n.workId === 'A'))
  assert(db.appconfig.rows.has('olnodes-mig2:A'))
  assert(!db.appconfig.rows.has('olnodes-mig2:B'))
  Object.assign(work, legacy('A'))
  await work.migrateOlnodes('A')
  assert.equal(db.olnodes.rows.size, rows.length)
})

test('过期 open 在迁移前恢复，不得把 B 的旧稿迁入 A', async () => {
  const { work, db, repo } = fixture()
  repo.loadWorkBundle = async id => legacy(id)
  const blocked = Promise.withResolvers(), entered = Promise.withResolvers()
  work.migrateMubu = id => { if (id === 'A') { entered.resolve(); return blocked.promise } }
  for (const key of ['loadCanvasPrefs', 'loadOlTypes', 'loadOlTagColors', 'loadWordGoal', 'loadMubuTagMeta',
    'loadMubuSet', 'ensureMubuSet']) work[key] = noop
  const first = work.open('A', { restorePosition: false })
  await entered.promise
  await work.open('B', { restorePosition: false })
  blocked.resolve()
  await first
  assert.equal(work.work.id, 'B')
  assert(work.olnodes.every(n => n.workId === 'B'))
  const rows = [...db.olnodes.rows.values()].filter(n => n.workId === 'A')
  assert(!rows.some(n => n.text.startsWith('B') || n.refId?.startsWith('B')))
  if (db.appconfig.rows.has('olnodes-mig2:A')) assert(rows.some(n => n.text === 'A稿'))
})

test('v1 已迁移的固定组与章节降级，旧文本不重复导入', async () => {
  const { work, db } = fixture()
  Object.assign(work, legacy('A'))
  db.appconfig.rows.set('olnodes-mig:A', { value: 1 })
  for (const kind of ['master', 'chapter', 'line']) await db.olnodes.put(node(kind, null, { kind, refId: 'Ac' }))
  await work.migrateOlnodes('A')
  assert.deepEqual([...db.olnodes.rows.values()].map(n => n.kind), ['container', 'anchor', 'event'])
  assert.equal(db.olnodes.rows.get('chapter').refId, 'Ac')
})

test('错书调用或混入别书章节不会写节点或标记', async () => {
  const { work, db } = fixture()
  Object.assign(work, legacy('B'))
  await work.migrateOlnodes('A')
  const mixed = legacy('A')
  mixed.chapters.push(...legacy('B').chapters)
  await assert.rejects(work.migrateOlnodes('A', mixed), /不匹配/)
  assert.equal(db.olnodes.rows.size + db.appconfig.rows.size, 0)
})

test('旧编辑后接布局提交，保留首次行用于冲突校验', async () => {
  const { work, before, db, autosave } = container(false)
  const original = copy(work.olnodes[2])
  work.olnodeSetTitle('child', '修改')
  work.olnodeSetRich('child', '新内容')
  assert(work.olnodeApplyBoard(copy(work.olBoard), [{ id: 'child', canvasX: 50 }]))
  assert.deepEqual(before('child'), original)
  db.olnodes.rows.get('child').title = '另一窗口'
  assert.equal((await autosave.flushAll()).ok, false)
  assert.equal(db.olnodes.rows.get('child').title, '另一窗口')
  assert.equal(db.appconfig.rows.get(board.boardKey('A')).value.revision, 4)
  assert.deepEqual(before('child'), original)
})

test('先提交布局再原地修改嵌套关系，首次快照与活动行隔离', () => {
  const { work, before } = container(false)
  work.olnodes[2].rels = [{ id: 'e', toId: 'grand', label: '原' }]
  const original = copy(work.olnodes[2])
  assert(work.olnodeApplyBoard(copy(work.olBoard), [{ id: 'child', canvasX: 50 }]))
  work.olnodeRelPatchAny('child', 'e', { label: '改' })
  assert.deepEqual(before('child'), original)
})

test('插入重排、封装和模板新行的首次基线是 null，旧行保留原顺序和嵌套关系', () => {
  const { work, before } = fixture()
  work.olnodes = [node('a', null, { sortOrder: 0, rels: [{ id: 'r', toId: 'b' }] }), node('b', null, { sortOrder: 1000 })]
  const original = copy(work.olnodes)
  work.olnodeJunctionAdd('a', 'r', 0.3)
  const added = work.olnodeAdd(null, {}, 'a')
  const box = work.olnodeWrap(['a', 'b'], { title: '封装' })
  const bulk = work.olnodeBulkAdd([{}, { _parent: 0 }])
  for (const n of [added, box, ...bulk]) assert.equal(before(n.id), null)
  assert.deepEqual(before('a'), original[0])
  assert.deepEqual(before('b'), original[1])
})

test('旧画布逐次编辑以刚保存的行作基线，移动与删除也能独立提交', async () => {
  const { work, before, autosave, db } = fixture()
  work.olnodes = [node('n', null, { kind: 'container' }), node('p', null, { kind: 'container' })]
  for (const row of work.olnodes) await db.olnodes.put(copy(row))
  const actions = [
    ['SetRich', '正文', '<b>正文</b>'], ['SetTitle', '卷一'], ['ToggleFold'], ['SetCanvas', 42, 37],
    ['SetShape', 'process'], ['SetSize', 500, 300], ['SetSize', 240, 140, { collapsed: true }], ['ClearSize'],
    ['SetContainerLayout', 'compact'], ['SetContainerPreset', 'lane-h'], ['SetLaneHeader', 'top'],
    ['TextboxesSet', [{ id: 't', text: '文字' }]], ['SetColor', 'red'], ['SetStatus', 'writing'],
    ['SetChapter', '第一章'], ['SetRels', [{ id: 'edge', toId: 'p' }]], ['RelPatchAny', 'edge', { label: '线' }],
    ['SetPin', true], ['SetMtype', '幕'], ['SetTags', ['线索']], ['SetCite', { kind: 'chapter', id: 'c', title: '章' }],
    ['MoveTo', 'p'], ['Remove']
  ]
  for (const [action, ...args] of actions) {
    const original = copy(work.olnodes[0])
    work['olnode' + action]('n', ...args)
    assert.deepEqual(before('n'), original, action)
    await autosave.flushStrict()
    assert.deepEqual(await db.olnodes.get('n'), { ...copy(work.olnodes[0]), updatedAt: 123 }, action)
  }
})
