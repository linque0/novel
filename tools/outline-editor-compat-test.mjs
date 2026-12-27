// 仅内存记录和真实纯逻辑，不加载应用、仓储或 Electron。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { outlinePlanByRef } from '../src/services/project/outline-connections.js'
import { openReference } from '../src/services/search-navigation.js'

function fixture() {
  const calls = []
  const chapter = { id: 'c', workId: 'w', title: '回声' }
  const node = {
    workId: 'w', id: 'n', kind: 'event', title: '暗号', parentId: 'p', refId: 'c',
    text: '第一段\n[[回声|再见]]', html: '<p><b>第一段</b></p><p><mark>[[回声|再见]]</mark></p>',
    progress: 'drafted', rels: [{ toId: 'p' }], sourceChapterVersions: [{ id: 'c', hash: 'old' }]
  }
  const work = {
    work: { id: 'w' }, tab: 'outline', outlineView: 'text', selOlnodeId: 'n',
    canvasPrefs: { expanded: [] }, canvasFocusTick: 0, activeChapter: chapter,
    chapters: [chapter], volumes: [], olnodes: [node, { workId: 'w', id: 'p', kind: 'container' }],
    olnodeByRef(id) { return outlinePlanByRef(this.olnodes, id) },
    ensureChapterAnchor(id) {
      calls.push('create')
      this.olnodes.push({ workId: 'w', id: 'a', kind: 'anchor', refId: id, text: '' })
      return this.olnodes.at(-1)
    },
    olnodePushUndo() { calls.push('undo') },
    olnodeSetTitle(id, title) { calls.push('title'); this.olnodes.find(n => n.id === id).title = title },
    olnodeSetRich(id, text, html) {
      calls.push('body')
      const row = this.olnodes.find(n => n.id === id)
      row.text = text
      if (html !== undefined) row.html = html
    }
  }
  const ui = { skin: 'dsh', autosave: {} }
  const autosave = { hasPending: () => true, flushStrict: async () => ({ ok: true }), isCurrent: r => r.ok }
  return { work, ui, autosave, calls, node, chapter }
}

test('文本页未存成功时，搜索定位不改变原视图或选择', async () => {
  const { work, ui, autosave } = fixture()
  autosave.flushStrict = async () => { throw Error('磁盘写入失败') }
  const warnings = []
  const ok = await openReference(work, ui, { kind: 'olnode', id: 'p', workId: 'w' },
    { autosave, nextTick: fn => fn(), notify: msg => warnings.push(msg) })
  assert.equal(ok, false)
  assert.deepEqual(warnings, ['磁盘写入失败'])
  assert.deepEqual([work.outlineView, work.selOlnodeId], ['text', 'n'])
})

test('全局定位也检查目标大纲实体锁', async () => {
  const { work, ui, autosave } = fixture()
  const ok = await openReference(work, ui, { kind: 'olnode', id: 'p', workId: 'w' },
    { autosave, nextTick: fn => fn(), notify() {}, locked: (type, id) => type === 'outline' && id === 'p' })
  assert.equal(ok, false)
  assert.equal(work.selOlnodeId, 'n')
})

test('正文速记尚未保存时，定位前严格保存本章大纲', async () => {
  const { work, ui, autosave } = fixture()
  work.tab = 'chapters'
  work.selChapterId = 'c'
  autosave.hasPending = (table, id) => table === 'olnodes' && id === 'n'
  autosave.flushStrict = async () => { throw Error('速记未写入') }
  const ok = await openReference(work, ui, { kind: 'olnode', id: 'n', workId: 'w' },
    { autosave, nextTick: fn => fn(), notify() {} })
  assert.equal(ok, false)
  assert.equal(work.tab, 'chapters')
})

async function setup(panel = '', locked = () => false) {
  const { createOutlineEditor } = await import('../src/services/outline-editor.js')
  const f = fixture()
  return { ...f, editor: createOutlineEditor(f.work, f.ui, locked, panel) }
}

test('浏览和快写不触碰旧富文本，改标题只写标题，双链富文本同步双字段', async () => {
  const { node, editor, chapter, calls } = await setup()
  const before = structuredClone(node)
  assert.equal(editor.quick(chapter, node, '覆盖'), false)
  assert.equal(editor.write(node, { text: '覆盖', html: null }), false)
  assert.equal(editor.write(node, { title: node.title }), false)
  assert.deepEqual(calls, [])
  assert.equal(editor.write(node, { title: '归来' }), true)
  assert.deepEqual(node, { ...before, title: '归来' })
  assert.deepEqual(calls, ['undo', 'title'])
  const rich = { text: node.text + '后记', html: node.html + '<p>后记</p>' }
  assert.equal(editor.write(node, rich), true)
  assert.deepEqual(node, { ...before, title: '归来', ...rich })
})

test('快写仅在首次非空输入时懒建计划，不改已写内容纲或错误章节', async () => {
  const { node, work, editor, chapter, calls } = await setup()
  node.outlineNature = 'written'
  assert.equal(editor.quick(chapter, null, ''), false)
  assert.deepEqual(calls, [])
  assert.equal(editor.quick(chapter, null, '速记'), true)
  const anchor = work.olnodeByRef('c')
  assert.equal(anchor.text, '速记')
  assert.equal(editor.quick(chapter, null, '失效'), false)
  assert.equal(editor.quick(chapter, anchor, '续写'), true)
  assert.equal(editor.write(anchor, { title: '改章名' }), false)
  work.activeChapter = { ...chapter, id: 'other' }
  assert.equal(editor.quick(chapter, anchor, '串章'), false)
  assert.equal(anchor.text, '续写')
  assert.equal(calls.filter(x => x === 'create').length, 1)
})

test('拆窗归属、只读、应用中、删除、跨书与同 ID 替换均检查写入时状态', async () => {
  for (const panel of ['chapter:w:c', 'outline:other:', 'outline:w:other']) {
    const { editor, node } = await setup(panel)
    assert.equal(editor.write(node, { title: '禁止' }), false)
  }
  for (const panel of ['outline:w:', 'outline:w:n']) {
    const { editor, node } = await setup(panel)
    assert.equal(editor.write(node, { title: '允许' }), true)
  }
  for (const block of [
    f => f.ui.readMode = true, f => f.work.aiApplying = true, f => f.node.deletedAt = 1,
    f => f.work.olBoardReadOnly = true, f => f.work.work.deletedAt = 1, f => f.ui.autosave.restoring = true,
    f => f.work.work = { id: 'other' }, f => f.work.olnodes[0] = { ...f.node },
    f => f.locked = true
  ]) {
    const f = await setup('', () => f.locked)
    block(f)
    assert.equal(f.editor.write(f.node, { title: '禁止' }), false)
    assert.equal(f.editor.write(f.node, { text: '', html: '' }), false)
    assert.equal(f.editor.quick(f.chapter, f.node, '禁止'), false)
    assert.deepEqual(f.calls, [])
  }
})

test('只读布局、异窗锁和跨书章节均不得懒建锚点', async () => {
  for (const block of [f => f.work.olBoardReadOnly = true, f => f.locked = true, f => f.chapter.workId = 'other']) {
    const f = await setup('', () => f.locked)
    f.work.olnodes = []
    block(f)
    assert.equal(f.editor.quick(f.chapter, null, '不得写入'), false)
    assert.deepEqual(f.calls, [])
  }
})

test('长文只在本地切换父子，保存失败保留原稿，重试后返回不改画布', async () => {
  const { work, editor, node, autosave } = await setup()
  work.olnodes.push({ ...node, id: 'grandchild', parentId: 'n' }, { ...node, id: 'deleted', deletedAt: 1 })
  const parent = editor.find(node.parentId)
  assert.deepEqual(editor.children(parent).map(n => n.id), ['n'])
  assert.equal(editor.find('deleted'), null)
  editor.write(node, { title: '新标题' })
  autosave.flushStrict = async () => { throw Error('写入失败') }
  await assert.rejects(editor.leave(node, autosave), /写入失败/)
  assert.equal(node.title, '新标题')
  autosave.flushStrict = async () => ({ ok: true })
  await editor.leave(node, autosave)
  assert.deepEqual([work.selOlnodeId, work.outlineView, work.canvasPrefs], ['n', 'text', { expanded: [] }])
})

test('正文侧栏遵守模块、节点和章节锁，包括从快写展开的长文', async () => {
  for (const key of ['outline:', 'outline:n', 'chapter:c']) {
    const { work, editor, node, chapter, calls } = await setup('', (type, id) => type + ':' + id === key)
    work.tab = 'chapters'
    work.selChapterId = chapter.id
    node.html = null
    assert.equal(editor.quick(chapter, node, '覆盖'), false)
    assert.equal(editor.write(node, { title: '覆盖' }), false)
    assert.deepEqual(calls, [])
  }
})

test('无待存修改时纯浏览离开不启动全量写入', async () => {
  const { editor, node, autosave } = await setup()
  autosave.hasPending = () => false
  autosave.flushStrict = async () => assert.fail('不应开始保存')
  await editor.leave(node, autosave)
})

test('保存中出现新编辑、锁变化、切书或组字，禁止迟到的跳转', async () => {
  for (const change of [f => f.autosave.isCurrent = () => false, f => f.locked = true, f => f.work.work = { id: 'new' }]) {
    const f = await setup('', () => f.locked)
    f.autosave.flushStrict = async () => { change(f); return { ok: true } }
    await assert.rejects(f.editor.leave(f.node, f.autosave))
  }
  const { editor, node, autosave } = await setup()
  autosave.composing = true
  await assert.rejects(editor.leave(node, autosave), /组字/)
})
