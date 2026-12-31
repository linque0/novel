// node tools/outline-work-guards-test.mjs — 只取被测声明，宿主、定时器与表均为内存替身。
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { babelParse, compileScript, parse } from '@vue/compiler-sfc'
import { createPinia, defineStore } from 'pinia'
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { createOutlineEditor } from '../src/services/outline-editor.js'
import * as board from '../src/services/outline-board.js'
import * as history from '../src/services/outline-history.js'
import { planDissolve } from '../src/services/outline-grouping.js'
import { outlinePlanByRef } from '../src/services/project/outline-connections.js'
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
  const ui = reactive({ autosave: {}, clearChapterSearch: noop })
  const db = { transaction: (mode, ...args) => args.pop()() }
  for (const name of ['appconfig', 'olnodes', 'works', 'mubu', 'bookmarks', 'annotations']) {
    const rows = new Map()
    db[name] = {
      rows, get: async id => structuredClone(rows.get(id)),
      put: async row => rows.set(row.key ?? row.id, structuredClone(row)),
      add(row) { assert(!rows.has(row.id)); return this.put(row) },
      bulkGet(ids) { return Promise.all(ids.map(id => this.get(id))) },
      async bulkDelete(ids) { for (const id of ids) rows.delete(id) },
      bulkPut(items) { return Promise.all(items.map(row => this.put(row))) },
      where: key => ({ equals: id => ({ toArray: async () => copy([...rows.values()].filter(r => r[key] === id)) }) })
    }
  }
  const env = {
    db, defineStore, now: () => 123, uid: () => 'new' + ++serial, byOrder, catalog,
    ...board, ...history, planDissolve, flattenRelations, relationTransaction, outlinePlanByRef,
    useUiStore: () => ui, isPopped: (_, type, id) => ui.lock === id,
    setTimeout: noop, clearTimeout: noop, window: new EventTarget(), librarySyncState: {}, SOURCE_TABLES: [],
    captureWritingPositions: noop, flushWritingPositions: noop,
    beginEditing: noop, useAiStore: () => ({ switchWork: noop }), useShelfStore: () => ({ recordOpen: noop }),
    queueProjection: async () => {}, resolveWritingChapter: noop, urlCache: { clear: noop }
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

function protectedState({ work, pending, db }) {
  return copy([work.olnodes, work.olBoard, work.olUndo, work.olRedo, work.olUndoAt, work.mubuRevision,
    work.olTypes, work.olTagColors, work.selOlnodeId, work.tab, work.canvasFocusTick, [...pending], [...db.appconfig.rows]])
}

// 编译真实模板并调用 setup 内的处理函数，不挂载组件或打开窗口。
function component(name, f, expose) {
  const filename = name + '.vue'
  const path = new URL('../src/components/skins/latent/outline/' + filename, import.meta.url)
  const { descriptor } = parse(readFileSync(path, 'utf8'), { filename })
  const { scriptSetupAst } = compileScript(descriptor, { id: name, inlineTemplate: true })
  const script = scriptSetupAst.filter(s => s.type !== 'ImportDeclaration')
    .map(s => descriptor.scriptSetup.content.slice(s.start, s.end)).join('\n')
  const editor = createOutlineEditor(f.work, f.ui, (_, id) => f.ui.lock === id)
  const props = { node: f.work.olnodes[0] }
  const emit = (...args) => f.events.push(args)
  const env = {
    computed, nextTick, ref, watch, onMounted: noop, onBeforeUnmount: noop, onDeactivated: noop,
    useWorkStore: () => f.work, useUiStore: () => f.ui, useAiStore: () => ({}),
    defineProps: () => props, defineEmits: () => emit, useOutlineEditor: () => editor,
    useDetailEditor: () => ({ editor, blocked: computed(() => editor.reason(props.node)), change: emit }),
    detailDrafts: ref([]), OUTLINE_LAYOUT_KEY: 'layout', window: { confirm: () => true },
    inject: key => key === 'layout' ? { actions: ref({ add: k => emit(k) }) } : null
  }
  return new Function(...Object.keys(env), script + '\nreturn {' + expose + '}')(...Object.values(env))
}

test('侧栏改名独立撤销，重复确认、同名和输入法选词不入栈，富文本原样保留', async () => {
  const f = fixture(), { work } = f
  work.olnodes = [node('n', null, { html: '<b>正文</b>', text: '正文' })]
  f.db.olnodes.rows.set('n', copy(work.olnodes[0]))
  const s = component('OutlineSidebar', f, 'rename,renameState,confirmRename')
  work.olnodeSetTags('n', ['线'])
  const m = { n: work.olnodes[0], label: 'n' }
  s.rename(m)
  s.confirmRename()
  assert.equal(work.olUndo.length, 1)
  s.rename(m)
  s.renameState.value.value = '  新标题  '
  s.confirmRename({ isComposing: true })
  assert.equal(m.n.title, 'n')
  s.confirmRename()
  s.confirmRename()
  assert.equal(m.n.title, '新标题')
  assert.equal(m.n.html, '<b>正文</b>')
  assert.equal(work.olUndo.length, 2)
  await f.autosave.flushStrict()
  assert.equal((await f.db.olnodes.get('n')).title, '新标题')
  work.olnodeSetTags('n', ['后续'])
  assert(work.olnodeUndo())
  assert.equal(work.olnodes[0].title, '新标题')
  assert(work.olnodeUndo())
  assert.equal(work.olnodes[0].title, 'n')
  assert.deepEqual(work.olnodes[0].tags, ['线'])
  await f.autosave.flushStrict()
  const restored = await f.db.olnodes.get('n')
  assert.deepEqual([restored.title, restored.text, restored.html], ['n', '正文', '<b>正文</b>'])
})

test('改名弹窗打开后换书、换行、外部改名或加锁，旧草稿不能覆盖', () => {
  for (const invalidate of [
    f => { f.work.work = { id: 'B' } }, f => { f.work.olnodes[0] = node('n') },
    f => { f.work.olnodes[0].title = '他人修改' }, f => { f.ui.lock = 'n' }
  ]) {
    const f = fixture()
    f.work.olnodes = [node('n')]
    const s = component('OutlineSidebar', f, 'rename,renameState,confirmRename')
    s.rename({ n: f.work.olnodes[0], label: 'n' })
    s.renameState.value.value = '旧稿'
    invalidate(f)
    const before = protectedState(f)
    s.confirmRename()
    assert.deepEqual(protectedState(f), before)
  }
})

test('侧栏只读时仍可定位，禁用新建和删除，详情同色操作不触发画布压栈', async () => {
  const f = fixture()
  f.work.olnodes = [node('n', null, { kind: 'container', color: 'red' })]
  f.events = []
  f.work.tab = 'outline'
  f.ui.readMode = true
  const s = component('OutlineSidebar', f, 'draftAction,pick,remove,draftAddOptions')
  const m = { n: f.work.olnodes[0], label: 'n' }
  s.pick(m)
  assert.equal(f.work.selOlnodeId, 'n')
  await s.draftAction('event')
  assert.equal(f.work.outlineView, 'text')
  assert(s.draftAddOptions.value.find(o => o.key === 'event').disabled)
  s.remove(m)
  assert.equal(f.work.olUndo.length, 0)
  f.ui.readMode = false
  const d = component('OutlineNodeDetail', f, 'change,edit,draft,commit')
  d.change('color', 'red')
  d.change('chapter', '   ')
  await d.edit('title')
  d.draft.value = '组字'
  d.commit({ isComposing: true })
  assert.deepEqual(f.events, [])
  d.commit()
  d.change('color', 'blue')
  assert.deepEqual(f.events, [['edit-node', { id: 'n', field: 'title', value: '组字' }], ['color', 'blue']])
})

test('异窗锁定所在层时，侧栏不开放重命名和删除', () => {
  const f = fixture()
  f.work.olnodes = [node('n', 'p'), node('p', null, { kind: 'container' })]
  f.ui.lock = 'p'
  const s = component('OutlineSidebar', f, 'rowOptions')
  assert(s.rowOptions({ n: f.work.olnodes[0] }).every(item => item.disabled))
})

for (const [name, block] of Object.entries({
  只读: f => { f.ui.readMode = true },
  未知布局: f => { f.work.olBoardReadOnly = true },
  其他作品布局: f => { f.work.olBoard = board.emptyBoard('B') },
  恢复中: f => { f.ui.autosave.restoring = true },
  已删除作品: f => { f.work.work.deletedAt = 1 },
  大纲拆窗: f => { f.ui.lock = '' },
  正在应用提案: f => { f.work.aiApplying = true }
})) {
  test(name + '时各入口不写节点、配置、保存队列或历史', () => {
    const f = fixture(), { work } = f
    work.olnodes = [node('a', null, { kind: 'container', rels: [{ id: 'r', toId: 'b' }] }), node('b')]
    work.characters = [{ id: 'c', workId: 'A' }]
    work.olRedo.push('保留')
    block(f)
    const before = protectedState(f)
    work.olnodePushUndo(true)
    work.olnodeSetTitle('a', '修改')
    work.olnodeSetRich('a', '正文', '<p>正文</p>')
    work.olnodeSetCanvas('a', 42, 20)
    work.olnodeSetTags('a', ['tag'])
    work.olnodeSetContainerLayout('a', 'compact')
    work.olnodeRelPatchAny('a', 'r', { label: '改' })
    work.olTypeAdd('线索')
    work.olTagSetColor('tag', '#abcdef')
    work.saveOlTypes()
    work.saveOlTagColors()
    assert.equal(work.olnodeJunctionAdd('a', 'r', 0.5), null)
    assert.equal(work.olnodeRelRemove('a', 'r').ok, false)
    assert.equal(work.olnodeAdd(null), null)
    assert.deepEqual(work.olnodeBulkAdd([{}, { _parent: 0 }]), [])
    assert.equal(work.olnodeWrap(['a', 'b'], { title: '幕' }), null)
    assert.equal(work.olnodeRemove('a'), false)
    assert.equal(work.sendCharToOutline('c'), null)
    assert.deepEqual(protectedState(f), before)
  })
}

test('失效节点、错书、已删和重复值不写入，不截断重做', () => {
  const f = fixture(), { work } = f
  work.olnodes = [node('a', null, { text: '文本', tags: ['线'] }), node('b', null, { deletedAt: 1 }),
    node('other', null, { workId: 'B' }), node('arrow', null, { kind: 'arrow' })]
  work.olRedo.push('保留')
  const before = protectedState(f)
  for (const id of ['none', 'b', 'other', 'arrow']) {
    work.olnodeSetTitle(id, '改')
    work.olnodeSetTags(id, ['事件'])
    assert.equal(work.olnodeRemove(id), false)
    assert.equal(work.olnodeAdd(id), null)
  }
  work.olnodeSetTitle('a', 'a')
  work.olnodeSetRich('a', '文本')
  work.olnodeSetTags('a', ['线'])
  work.olnodeSetCanvas('a', 5, 8)
  assert.equal(work.olnodeWrite(work.olnodes[0], { workId: 'B' }), false)
  assert.equal(work.olnodeWrite(node('a'), { title: '旧引用' }), false)
  assert.equal(work.olnodeAdd(null, { workId: 'B' }), null)
  assert.deepEqual(protectedState(f), before)
})

test('新建与外层重复压栈只算一步，空模板和无变化的布局不新增记录', async () => {
  const { work, db, autosave } = fixture()
  work.olnodePushUndo(true)
  const row = work.olnodeAdd(null, { title: '新事件' })
  assert.deepEqual(work.olnodeBulkAdd([]), [])
  assert.equal(work.olnodeApplyBoard(board.emptyBoard('A'), [{ id: row.id, title: row.title }]), false)
  assert.equal(work.olUndo.length, 1)
  await autosave.flushStrict()
  assert(work.olnodeUndo())
  await autosave.flushStrict()
  assert.equal(db.olnodes.rows.size, 0)
  assert.equal(work.olnodes.length, 0)
})

test('模板仍可回填后置父节点，循环或缺失引用不追加半批', () => {
  const { work } = fixture()
  const rows = work.olnodeBulkAdd([{ _parent: 1 }, { kind: 'container' }])
  assert.equal(rows.length, 2)
  assert.equal(rows[0].parentId, rows[1].id)
  assert.deepEqual(work.olnodeBulkAdd([{ _parent: 1 }, { _parent: 0 }]), [])
  assert.deepEqual(work.olnodeBulkAdd([{}, { _parent: 2 }]), [])
  assert.equal(work.olnodes.length, 2)
})

test('实体锁覆盖节点、批量插入、重排、封装、删除子树和级联断线，整批拒绝', () => {
  const f = fixture(), { work, ui } = f
  work.olnodes = [node('a', null, { sortOrder: 0, kind: 'container' }), node('b', null, { sortOrder: 1000 }),
    node('child', 'a'), node('host', null, { sortOrder: 2000, rels: [{ id: 'r', toId: 'child' }] })]
  work.olRedo.push('保留')
  const before = protectedState(f)
  ui.lock = 'a'
  work.olnodeSetRich('a', '禁止')
  work.olnodeSetContainerLayout('a', 'free')
  work.olnodeSetTags('a', ['线索'])
  assert.equal(work.olnodeAdd('a'), null)
  assert.deepEqual(work.olnodeBulkAdd([{}, { parentId: 'a' }]), [])
  assert.equal(work.olnodeWrap(['a', 'b'], { title: '幕' }), null)
  ui.lock = 'b'
  assert.equal(work.olnodeAdd(null, {}, 'a'), null)
  ui.lock = 'child'
  assert.equal(work.olnodeRemove('a'), false)
  ui.lock = 'host'
  assert.equal(work.olnodeRemove('a'), false)
  assert.equal(work.olnodeRelAdd('host', 'b'), null)
  assert.equal(work.olnodeJunctionAdd('host', 'r', 0.2), null)
  assert.deepEqual(protectedState(f), before)
  ui.lock = null
  assert.equal(work.olnodeRemove('a'), true)
  assert.equal(work.olUndo.length, 1)
  assert(work.olnodes[2].deletedAt)
  assert.deepEqual(work.olnodes[3].rels, [])
})

test('无布局的撤销及重做也要在写前复核锁、未知布局与恢复状态', async () => {
  const f = fixture(), { work, ui } = f
  work.olnodes = [node('a')]
  f.db.olnodes.rows.set('a', node('a'))
  work.olnodePushUndo(true)
  work.olnodeSetTitle('a', '修改')
  for (const step of ['olnodeUndo', 'olnodeRedo']) {
    const before = protectedState(f)
    work.olBoardReadOnly = true
    assert.equal(work[step](), false)
    work.olBoardReadOnly = false
    ui.autosave.restoring = true
    assert.equal(work[step](), false)
    ui.autosave.restoring = false
    ui.lock = 'a'
    assert.equal(work[step](), false)
    assert.deepEqual(protectedState(f), before)
    ui.lock = null
    assert(work[step]())
    await f.autosave.flushStrict()
  }
  assert.equal(work.olnodes[0].title, '修改')
})

test('AI 提案可在既有章节锚点下批量创建并连线，只记一次历史', () => {
  const { work } = fixture()
  work.olnodes = [node('anchor', null, { kind: 'anchor', refId: 'c' })]
  work.olnodePushUndo(true)
  work.aiApplying = true
  const rows = work.olnodeBulkAdd(['开始', '结束'].map(title => ({ parentId: 'anchor', kind: 'event', title })))
  assert.equal(rows.length, 2)
  assert(work.olnodeRelAdd(rows[0].id, rows[1].id, { kind: '因果' }))
  work.aiApplying = false
  assert.equal(work.olUndo.length, 1)
  assert.equal(work.olnodes[1].rels[0].toId, rows[1].id)
  assert.equal(work.olnodeAdd(work.ensureChapterAnchor('c').id, { title: '分支' }).parentId, 'anchor')
})

test('AI 应用期间不能借待保存的旧节点连线，普通追加不能冒用提案批次', () => {
  const { work } = fixture()
  work.olnodes = [node('a'), node('b')]
  work.olnodeSetTitle('a', '修改一')
  work.olnodeSetTitle('b', '修改二')
  work.aiApplying = true
  assert.equal(work.olnodeRelAdd('a', 'b'), null)
  assert.deepEqual(work.olnodeBulkAdd([{ parentId: 'a', kind: 'event' }]), [])
  assert.equal(work.olnodes.length, 2)
})

test('循环旧层级拒绝整批删除，无空历史', () => {
  const f = fixture()
  f.work.olnodes = [node('a', 'b'), node('b', 'a')]
  const before = protectedState(f)
  assert.equal(f.work.olnodeRemove('a'), false)
  assert.deepEqual(protectedState(f), before)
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

test('纯布局的成员与所在层也受锁保护，不阻碍无关行修改或撤销', () => {
  const f = container(true), { work, ui } = f
  const layout = copy(work.olBoard)
  delete layout.members.child
  const before = protectedState(f)
  for (const id of ['child', 'box']) {
    ui.lock = id
    assert.equal(work.olnodeApplyBoard(layout), false)
    assert.deepEqual(protectedState(f), before)
  }
  work.olnodePushUndo(true)
  work.olnodeSetTitle('outer', '修改')
  assert(work.olnodeUndo())
  assert.equal(work.olnodes[0].title, 'outer')
})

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

test('向锁定或不存在的父层移动时，不改父级、顺序、历史及待存队列',()=>{
  for(const target of ['locked','missing']) {
    const f=fixture()
    f.work.olnodes=[node('event'),node('locked',null,{kind:'container'})]
    f.ui.lock='locked'
    const before=protectedState(f)
    assert.equal(f.work.olnodeMoveTo('event',target),false)
    assert.deepEqual(protectedState(f),before)
  }
})

test('解散含旧文本框的容器时，文本与外观留在同层，撤销完整恢复',async()=>{
  const f=fixture()
  const boxes=[{id:'t1',text:'不要丢失\n第二行',w:170,h:55,x:10,y:20,opacity:0.6},
    {id:'t2',text:'尾注',w:130,h:46,x:90,y:120,opacity:1}]
  const rows=[node('outer',null,{kind:'container'}),node('box','outer',{kind:'container',textboxes:boxes})]
  f.work.olnodes=copy(rows)
  for(const n of rows) f.db.olnodes.rows.set(n.id,copy(n))
  assert.equal(f.work.olnodeDissolve('box'),true)
  await f.autosave.flushStrict()
  const live=f.work.liveOlnodes().filter(n=>n.kind==='textbox')
  assert.deepEqual(live.map(n=>[n.parentId,n.text,n.w,n.h,n.opacity]),boxes.map(b=>['outer',b.text,b.w,b.h,b.opacity]))
  assert.equal(f.work.olUndo.length,1)
  assert.equal(f.work.olnodeUndo(),true)
  await f.autosave.flushStrict()
  assert.deepEqual(copy(f.work.olnodes),rows)
})
