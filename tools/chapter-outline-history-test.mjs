// node tools/chapter-outline-history-test.mjs
// 只取被测声明。Pinia 使用内存实例，数据库、编辑器、窗口和计时器均为替身。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createPinia, defineStore } from 'pinia'
import { babelParse, parse } from '@vue/compiler-sfc'
import { marked } from 'marked'
import { countWords, stripTags } from '../src/services/wordcount.js'
import { revisionBody, revisionDiff, revisionFormat, revisionText, textToEditorHtml } from '../src/services/chapter-history.js'
import { outlineChanges, outlineSnapshot, stepOutlineHistory } from '../src/services/outline-history.js'
import { flattenRelations, relationTransaction } from '../src/components/outline/canvas-relations.js'
import { canvasToolShortcut } from '../src/components/skins/latent/outline/outline-tool-actions.js'

const source = file => readFileSync(new URL('../src/' + file, import.meta.url), 'utf8')
const clone = value => JSON.parse(JSON.stringify(value))
const noop = () => {}

// 使用实际仓储、自动保存和 store 的实现，不加载 database.js、宿主入口或任何外部服务。
function isolate(file, names, env, allDeclarations = false) {
  const text = file.endsWith('.vue') ? parse(source(file)).descriptor.scriptSetup.content : source(file)
  const lines = []
  for (const statement of babelParse(text, { sourceType: 'module' }).program.body) {
    const node = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement
    const name = node?.id?.name || node?.declarations?.[0]?.id?.name
    if ((name && (allDeclarations || names.includes(name))) ||
        (file.endsWith('.vue') && node?.expression?.callee?.property?.name === '$onAction')) {
      lines.push(text.slice(node.start, node.end))
    }
  }
  return new Function(...Object.keys(env), '"use strict"\n' + lines.join('\n') + '\nreturn {' + names + '}')(...Object.values(env))
}

function memoryDb() {
  const db = {
    before: noop,
    table(name) { return this[name] },
    async transaction(mode, ...tables) {
      assert.equal(mode, 'rw')
      const run = tables.pop()
      const backups = tables.map(t => structuredClone(t.rows))
      try { return await run() }
      catch (error) {
        tables.forEach((table, i) => { table.rows = backups[i] })
        throw error
      }
    }
  }
  for (const name of ['chapters', 'revisions', 'wordlog', 'olnodes']) {
    db[name] = {
      rows: new Map(),
      async get(id) { return structuredClone(this.rows.get(id)) },
      async bulkGet(ids) { return Promise.all(ids.map(id => this.get(id))) },
      async add(row) {
        assert(!this.rows.has(row.id))
        await this.put(row)
      },
      async put(row) {
        await db.before(name, row)
        this.rows.set(row.id, structuredClone(row))
      },
      async bulkPut(rows) { for (const row of rows) await this.put(row) },
      async bulkDelete(ids) { for (const id of ids) this.rows.delete(id) },
      where(index) {
        assert.equal(index, '[entityType+entityId]')
        return { equals: ([type, id]) => ({
          toArray: async () => clone([...this.rows.values()].filter(r => r.entityType === type && r.entityId === id))
        }) }
      }
    }
  }
  return db
}

const base = { id: 'a', workId: 'w', title: '章', fmt: 'text', content: '原稿', wordCount: 2 }
const revision = (content, fmt = 'html') => ({ id: 'old', entityType: 'chapter', entityId: 'a', content, fmt, createdAt: 1 })

function fixture(initial = base) {
  let id = 0
  const db = memoryDb()
  const clock = { db, now: () => 100, uid: () => 'key-' + ++id, todayStr: () => '2000-01-01' }
  const repo = isolate('db/repo.js', [
    'putRow', 'addWordLog', 'appendRevision', 'addRevision', 'listRevisions', 'restoreChapterRevision'
  ], { ...clock, revisionFormat, revisionBody })
  repo.collectExportChapters = (_, chapters) => chapters.filter(c => !c.deletedAt).map(ch => ({ ch }))
  const outlineHistory = isolate('db/outline-history.js', ['saveSnapshot'], clock)
  const ui = { autosave: {}, readMode: false }
  const window = new EventTarget()
  const useUiStore = () => ui
  const { autosave, installWordLogHook, registerFlushHook } = isolate('services/autosave.js', ['autosave', 'installWordLogHook', 'registerFlushHook'], {
    ...repo, outlineHistory, window, useUiStore, librarySyncState: {},
    setTimeout: noop, clearTimeout: noop, captureWritingPositions: noop, flushWritingPositions: noop,
    markChapterStale: noop, SOURCE_TABLES: ['chapters', 'olnodes'],
    mergeMemoryIntent: (a, b) => ({ ...a, ...b, memoryIntent: b?.memoryIntent || a?.memoryIntent })
  }, true)
  const { useWorkStore } = isolate('stores/work.js', ['useWorkStore'], {
    ...clock, defineStore, autosave, repo, registerFlushHook, useUiStore, isPopped: () => false,
    outlineSnapshot, stepOutlineHistory, relationTransaction, flattenRelations, countWords, stripTags
  })
  const work = useWorkStore(createPinia())
  work.work = { id: 'w' }
  db.chapters.rows.set('a', clone(initial))
  work.chapters = [clone(initial)]
  work.selChapterId = 'a'
  work.prevCounts.set('a', initial.wordCount)
  installWordLogHook(work.prevCounts)
  const displayed = []
  const editor = { value: { isEditable: true, commands: {
    setContent(html, emit) { assert.equal(emit, false); displayed.push(html) }
  } } }
  const { toEditorHtml } = isolate('components/EditorPane.vue', ['toEditorHtml'], {
    work, window, editor, marked, textToEditorHtml, chapterPopped: {}, handoffPending: {},
    refreshingEditor: false, chapterSearchActive: {}, savedSelRange: null, writingSession: null
  })
  return { work, db, autosave, repo, ui, displayed, toEditorHtml }
}

test('长文本末尾差异、补充平面字符、格式变化和旧版本识别', () => {
  const start = '相同的开头'.repeat(5000)
  const current = revision('<p>' + start + '🌑旧</p>')
  const selected = revision('<p>' + start + '🌕新</p>')
  assert.ok(revisionText(selected).includes(start + '🌕新'))
  const { parts } = revisionDiff(current, selected)
  assert.equal(parts.filter(p => p.kind !== 'add').map(p => p.text).join(''), revisionText(current))
  assert.equal(parts.filter(p => p.kind !== 'remove').map(p => p.text).join(''), revisionText(selected))
  assert.equal(parts.find(p => p.kind === 'remove').text, '🌑旧')
  assert.equal(revisionDiff(revision('<p>甲</p>'), revision('<p><b>甲</b></p>')).markup, true)
  assert.equal(revisionFormat({ content: '<h2>旧</h2><p>正文</p>' }), 'html')
  assert.equal(revisionFormat({ content: '# 旧稿' }), 'md')
  assert.equal(revisionFormat({ content: '旧稿' }), 'text')
  assert.equal(revisionFormat(revision('<p>保留</p>', 'text')), 'text')
  assert.deepEqual(revisionBody(revision('', 'text')), { fmt: 'text', content: '', wordCount: 0 })
})

test('同章恢复只在提交后更新编辑器，继续输入再读时正文、格式和字数一致', async () => {
  const { work, db, autosave, displayed, toEditorHtml } = fixture()
  const html = '<p>原<strong>稿</strong>新尾</p>'
  await db.revisions.add(revision(html))
  db.before = () => { assert.equal(displayed.length, 0); assert.equal(work.activeChapter.content, '原稿') }
  const backup = await work.rollbackChapter('a', 'old')
  db.before = noop
  assert.equal(backup.beforeRestore, true)
  assert.equal(backup.content, '原稿')
  assert.equal(backup.fmt, 'text')
  assert.deepEqual(displayed, [html])
  assert.deepEqual(clone(work.activeChapter), await db.chapters.get('a'))
  assert.equal(work.activeChapter.wordCount, 4)
  const edited = html.replace('</p>', '续</p>')
  work.setChapterContent('a', edited, 'html')
  await autosave.flushStrict()
  const reopened = await db.chapters.get('a')
  assert.equal(toEditorHtml(reopened), edited)
  assert.equal(reopened.fmt, 'html')
  assert.equal(reopened.wordCount, 5)
  assert.deepEqual([...db.wordlog.rows.values()].map(row => row.delta), [2, 1])
})

test('待存纯文本、空稿和 Markdown 可原样恢复或撤销，纯文本中的标签不执行', async () => {
  const { work, db, displayed, toEditorHtml } = fixture()
  const text = '<p>字面量</p>\n**保留** & 文'
  work.setChapterContent('a', text, 'text')
  await db.revisions.add(revision('', 'md'))
  const before = await work.rollbackChapter('a', 'old')
  assert.equal(before.content, text)
  assert.equal(displayed[0], '')
  assert.equal(work.activeChapter.fmt, 'md')
  await work.rollbackChapter('a', before.id)
  assert.equal(work.activeChapter.content, text)
  assert.equal(work.activeChapter.fmt, 'text')
  assert.equal(displayed[1], '<p>&lt;p&gt;字面量&lt;/p&gt;</p><p>**保留** &amp; 文</p>')
  assert.equal(toEditorHtml(await db.chapters.get('a')), displayed[1])
  assert.equal(work.activeChapter.wordCount, countWords(text))
})

test('同一时刻多次快照按先后保留 30 条，裁剪不影响本次恢复与撤销', async () => {
  const { work, db, repo, autosave } = fixture()
  work.setChapterContent('a', '<p>字面</p>', 'text')
  await autosave.flushStrict()
  const oldest = (await work.revisionsFor('a'))[0]
  assert.equal(oldest.fmt, 'text')
  work.setChapterContent('a', '之后的稿件', 'text')
  await autosave.flushStrict()
  for (let i = 1; i < 30; i++) await repo.addRevision('chapter', 'a', '**' + i + '**', 'md')
  const backup = await work.rollbackChapter('a', oldest.id)
  assert.equal(db.revisions.rows.size, 30)
  assert.equal(db.revisions.rows.has(oldest.id), false)
  assert.equal((await work.revisionsFor('a'))[0].id, backup.id)
  assert.equal((await work.revisionsFor('a'))[1].fmt, 'md')
  await work.rollbackChapter('a', backup.id)
  assert.equal((await db.chapters.get('a')).content, '之后的稿件')
  assert.equal(db.revisions.rows.size, 30)
})

for (const table of ['revisions', 'chapters', 'wordlog']) {
  test('恢复写入失败回滚全部记录，编辑器和内存稿不变 · ' + table, async () => {
    const { work, db, displayed, autosave } = fixture()
    await db.revisions.add(revision('<p>不同字数</p>'))
    db.before = name => { if (name === table) throw Error('模拟写入失败') }
    await assert.rejects(work.rollbackChapter('a', 'old'), /模拟写入失败/)
    assert.deepEqual(clone(work.activeChapter), base)
    assert.deepEqual(await db.chapters.get('a'), base)
    assert.equal(db.revisions.rows.size, 1)
    assert.equal(db.wordlog.rows.size, 0)
    assert.equal(displayed.length, 0)
    assert.equal(autosave.hasPending('chapters', 'a'), false)
  })
}

test('跨章、异类、失效或缺正文的快照以及库中已变更的章节不可恢复', async () => {
  const { work, db, displayed } = fixture()
  for (const invalid of [{ entityId: 'other' }, { entityType: 'other' }, { content: null }]) {
    await db.revisions.put({ ...revision('旧'), ...invalid })
    await assert.rejects(work.rollbackChapter('a', 'old'))
  }
  await db.revisions.put(revision('旧'))
  for (const change of [{ workId: 'other' }, { deletedAt: 1 }, { content: '别处修改' }, { fmt: 'md' }]) {
    await db.chapters.put({ ...base, ...change })
    await assert.rejects(work.rollbackChapter('a', 'old'))
  }
  assert.deepEqual(clone(work.activeChapter), base)
  assert.equal(displayed.length, 0)
})

test('事务进行中发生新编辑，保留新输入并拒绝过期恢复', async () => {
  const { work, db, displayed, autosave } = fixture()
  await db.revisions.put(revision('旧'))
  db.before = name => { if (name === 'chapters') work.setChapterContent('a', '刚输入的字', 'text') }
  await assert.rejects(work.rollbackChapter('a', 'old'), /章节已变化/)
  assert.equal(displayed.length, 0)
  assert.equal(work.activeChapter.content, '刚输入的字')
  assert.deepEqual(await db.chapters.get('a'), base)
  db.before = noop
  await autosave.flushStrict()
  assert.equal((await db.chapters.get('a')).content, '刚输入的字')
})

test('原稿仍在队列且保存失败时，不启动恢复或清空待存内容', async () => {
  const { work, db, autosave, displayed } = fixture()
  await db.revisions.put(revision('历史版本'))
  work.setChapterContent('a', '还在内存的原稿', 'text')
  db.before = name => { if (name === 'chapters') throw Error('拒写') }
  await assert.rejects(work.rollbackChapter('a', 'old'), /拒写/)
  assert.equal(work.activeChapter.content, '还在内存的原稿')
  assert.equal(autosave.hasPending('chapters', 'a'), true)
  assert.equal(displayed.length, 0)
  assert.equal(db.revisions.rows.size, 1)
  db.before = noop
  await autosave.flushStrict()
  assert.equal((await db.chapters.get('a')).content, '还在内存的原稿')
})

test('准备恢复的保存和关窗保存重叠时，关窗不能放行', async () => {
  const { work, db, autosave } = fixture()
  await db.revisions.put(revision('<p>恢复稿</p>'))
  const restore = work.rollbackChapter('a', 'old')
  const close = autosave.flushStrict()
  await assert.rejects(close)
  await restore
  assert.equal(autosave.state, 'saved')
})

test('关窗保存等待在途恢复，提交之前的保存确认不能放行', async () => {
  const { work, db, autosave } = fixture()
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  await db.revisions.put(revision('<p>恢复稿</p>'))
  db.before = name => {
    if (name === 'chapters') { started.resolve(); return release.promise }
  }
  const restoring = work.rollbackChapter('a', 'old')
  await started.promise
  let finished = false
  const saving = autosave.flushAll().then(result => { finished = true; return result })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(finished, false)
  release.resolve()
  await restoring
  assert.equal(autosave.isCurrent(await saving), false)
  await autosave.flushStrict()
  assert.equal((await db.chapters.get('a')).content, '<p>恢复稿</p>')
})

test('切章后在途恢复不能改写原章节或新编辑器', async () => {
  const { work, db, displayed } = fixture()
  work.chapters.push({ ...base, id:'b', content:'下一章' })
  await db.revisions.put(revision('<p>旧稿</p>'))
  db.before = name => { if (name === 'chapters') work.selChapterId = 'b' }
  await assert.rejects(work.rollbackChapter('a', 'old'), /章节已变化/)
  assert.equal(displayed.length, 0)
  assert.equal(work.activeChapter.content, '下一章')
  assert.deepEqual(await db.chapters.get('a'), base)
})

const graph = nodes => clone([...nodes]).map(({ updatedAt, ...node }) => node).sort((a, b) => a.id.localeCompare(b.id))
async function checkDisk({ autosave, work, db }) {
  await autosave.flushStrict()
  assert.deepEqual(graph(db.olnodes.rows.values()), graph(work.olnodes))
}

test('比较整行区分父级、嵌套分支和删除，保留无修改节点的引用', () => {
  const a = { id:'a', rels:[{ id:'r', _out:[{ id:'s', toId:'b' }] }] }
  const b = { id:'b', parentId:'box' }
  const c = { id:'c' }
  const delta = outlineChanges([a, b, c, { id:'box' }], [{ ...a, rels:[] }, { ...b, parentId:null }, { ...c }])
  assert.deepEqual(delta.put.map(row => row.id), ['a', 'b'])
  assert.deepEqual(delta.remove.map(row => row.id), ['box'])
  assert.equal(delta.nodes[2], c)
})

for (const saved of [false, true]) {
  const when = saved ? '自动保存后' : '自动保存前'
  test(when + '撤销新增节点，重做后再次撤销无残留', async () => {
    const f = fixture()
    const node = f.work.olnodeAdd(null, { title:'新节点' })
    f.work.selOlnodeId = node.id
    if (saved) await checkDisk(f)
    assert.equal(f.work.olnodeUndo(), true)
    assert.equal(f.work.selOlnodeId, null)
    await checkDisk(f)
    assert.equal(f.db.olnodes.rows.size, 0)
    assert.equal(f.autosave.hasPending('olnodes', node.id), false)
    assert.equal(f.work.olnodeRedo(), true)
    await checkDisk(f)
    assert.equal(f.db.olnodes.rows.get(node.id).title, '新节点')
    f.work.olnodeUndo()
    await checkDisk(f)
  })

  test(when + '封装及连线分别撤销重做，重读父级、顺序、分支均一致', async () => {
    const f = fixture()
    const { work } = f
    const a = work.olnodeAdd(null, { title:'起' })
    const b = work.olnodeAdd(null, { title:'承' })
    const c = work.olnodeAdd(null, { title:'转' })
    const before = graph(work.olnodes)
    const box = work.olnodeWrap([a.id, b.id], { title:'段落' })
    const wrapped = graph(work.olnodes)
    if (saved) await checkDisk(f)
    work.olnodeUndo()
    await checkDisk(f)
    assert.deepEqual(graph(work.olnodes), before)
    assert(!f.db.olnodes.rows.has(box.id))
    work.olnodeRedo()
    await checkDisk(f)
    assert.deepEqual(graph(work.olnodes), wrapped)
    const line = work.olnodeRelAdd(a.id, b.id, { label:'因果' })
    if (saved) await checkDisk(f)
    work.olnodeUndo()
    await checkDisk(f)
    assert.deepEqual(graph(work.olnodes), wrapped)
    work.olnodeRedo()
    await checkDisk(f)
    assert.equal(work.olnodeRelsOf(a.id)[0].id, line.id)
    const linked = graph(work.olnodes)
    work.olnodeRelAddFromJunction({ ownerId:a.id, relId:line.id, t:0.5 }, c.id)
    assert.equal(flattenRelations(work.olnodes).length, 2)
    if (saved) await checkDisk(f)
    work.olnodeUndo()
    await checkDisk(f)
    assert.deepEqual(graph(work.olnodes), linked)
    work.olnodeRedo()
    await checkDisk(f)
    assert.equal(flattenRelations(work.olnodes).length, 2)
  })
}

test('创建正在落盘时连续撤销、重做、撤销，旧写入不能复活节点', async () => {
  const f = fixture()
  const { work, db, autosave } = f
  let entered, release
  const started = new Promise(resolve => { entered = resolve })
  const blocked = new Promise(resolve => { release = resolve })
  db.before = async name => {
    if (name === 'olnodes') { entered(); await blocked }
  }
  work.olnodeAdd(null, { title:'在途' })
  const saving = autosave.flushAll()
  await started
  work.olnodeUndo()
  work.olnodeRedo()
  work.olnodeUndo()
  release()
  await saving
  await checkDisk(f)
  assert.equal(db.olnodes.rows.size, 0)
  work.olnodeAdd(null, { title:'另起' })
  assert.equal(work.olnodeRedo(), false)
  await checkDisk(f)
})

test('父级更新失败与容器删除一起回滚，重试后以最后的撤销状态为准', async () => {
  const f = fixture()
  const { work, db } = f
  const a = work.olnodeAdd(null)
  const b = work.olnodeAdd(null)
  const box = work.olnodeWrap([a.id, b.id], { title:'暂存' })
  await checkDisk(f)
  const before = graph(db.olnodes.rows.values())
  db.before = name => { if (name === 'olnodes') throw Error('模拟大纲写入失败') }
  work.olnodeUndo()
  assert.equal((await f.autosave.flushAll()).ok, false)
  assert.deepEqual(graph(db.olnodes.rows.values()), before)
  assert.equal(f.autosave.hasPending('olnodes', box.id), true)
  db.before = noop
  await checkDisk(f)
  assert(!db.olnodes.rows.has(box.id))
})

for (const linked of [false, true]) {
  test('解散只提升直接子项，保留嵌套、顺序、坐标和连线，并可跨保存撤销重做 ' + linked, async () => {
    const f = fixture(), { work } = f
    const root = work.olnodeAdd(null, { kind: 'container', title: '卷' })
    const first = work.olnodeAdd(root.id, { title: '前' })
    const box = work.olnodeAdd(root.id, { kind: 'container', title: '中' })
    const tail = work.olnodeAdd(root.id, { title: '后' })
    const part = work.olnodeAdd(box.id, { kind: 'container', title: '小节', canvasX: 80, canvasY: 240 })
    const end = work.olnodeAdd(box.id, { title: '收束' })
    const event = work.olnodeAdd(part.id, { title: '相遇' })
    work.olnodeRelAdd(event.id, tail.id, { kind: '伏笔' })
    if (linked) work.olnodeRelAdd(first.id, box.id, { kind: '因果' })
    await checkDisk(f)
    const before = graph(work.olnodes)
    assert.deepEqual(work.olnodeDissolvePlan(box.id), { count: 3, keepNote: linked })
    assert.equal(work.olnodeDissolve(event.id), false)
    assert.equal(work.olnodeDissolve(box.id), true)
    const after = graph(work.olnodes)
    const contents = work.olnodeChildren(root.id)
    assert.deepEqual(contents.map(n => n.title), linked ? ['前','中','小节','收束','后'] : ['前','小节','收束','后'])
    assert.equal(contents.find(n => n.id === part.id).canvasX, 80)
    assert.equal(work.olnodeChildren(part.id)[0].id, event.id)
    assert.equal(flattenRelations(work.liveOlnodes()).length, linked ? 2 : 1)
    assert.equal(work.liveOlnodes().find(n => n.id === box.id)?.kind, linked ? 'note' : undefined)
    assert.equal(work.olnodeDissolve(box.id), false)
    await checkDisk(f)
    work.olnodeUndo()
    assert.deepEqual(graph(work.olnodes), before)
    await checkDisk(f)
    work.olnodeRedo()
    assert.deepEqual(graph(work.olnodes), after)
    await checkDisk(f)
    assert.equal(work.olnodes.find(n => n.id === end.id).parentId, root.id)
  })
}

function canvasTools() {
  return {
    quickPanel:{value:null}, hand:{value:false}, handDragging:{value:false},
    sketchActive:{value:false},sketchLayer:{value:null},
    cancelGesture:null, arrange:{key:()=>false}, canvasToolShortcut
  }
}

for (const file of ['components/OutlineCanvas.vue', 'components/skins/latent/outline/OutlineCanvas.vue']) {
  test(file + ' 的撤销、重做快捷键避让输入、弹窗和组字', () => {
    const calls = []
    const { onKey } = isolate(file, ['onKey'], {
      ...canvasTools(),
      document: { querySelector: noop }, settingsOpen: {}, scopeMenuOpen: {},
      arrangeId: {}, wrapOpen: {}, tidyPreview: {}, cancelGesture: noop,
      outlineWorkspace: null, longEditor:null, drawTool:{}, reading: {value:false},
      work: { olnodeUndo: () => calls.push('undo'), olnodeRedo: () => calls.push('redo') },
      applyCanvasHistory: action => calls.push(action)
    })
    const press = options => {
      let prevented = false
      onKey({ key: 'z', ctrlKey: true, target: {}, preventDefault: () => { prevented = true }, ...options })
      return prevented
    }
    assert(press({}))
    assert(press({ key:'y' }))
    assert(press({ ctrlKey:false, metaKey:true, shiftKey:true, key:'Z' }))
    for (const options of [
      { target:{ isContentEditable:true } }, { target:{ matches: () => true } },
      { target:{ closest: selector => selector.includes('.n-modal') } }, { isComposing:true },
      { altKey:true }, { defaultPrevented:true }, { ctrlKey:false }, { key: 'p' }
    ]) assert.equal(press(options), false)
    assert.deepEqual(calls, ['undo', 'redo', 'redo'])
  })
}

test('幻流撤销先中止手势，再恢复历史。应用 AI 结果期间不执行', () => {
  const calls = []
  const work = { aiApplying: true, olnodeUndo: () => calls.push('undo'), olnodeRedo: () => calls.push('redo') }
  const { applyCanvasHistory } = isolate('components/skins/latent/outline/OutlineCanvas.vue', ['applyCanvasHistory'], {
    ...canvasTools(),
    work, historyDisabled:{}, composition:{clear:noop}, boardPreview:{}, cancelGesture: () => calls.push('cancel'), placement: { cancel: noop },
    closeFloaters: noop, picked: new Set(), drawerId: {}, selectedEdgeKey: {}, selectedJunctionKey: {}, flowMode: {}
  })
  applyCanvasHistory('undo')
  assert.deepEqual(calls, [])
  work.aiApplying = false
  applyCanvasHistory('undo')
  assert.deepEqual(calls, ['cancel', 'undo'])
})

test('幻流的封装弹窗和抽屉拦截画布删除与微移，缺坐标旧卡从显示位置开始移动', () => {
  const calls=[]
  const wrapOpen={value:true},activeDrawer={value:null},viewMulti={value:false}
  const work={selOlnodeId:'old',olnodeRemove:id=>calls.push(id),olnodePushUndo:noop,
    olnodeSetCanvas:(...args)=>calls.push(args)}
  const {onKey}=isolate('components/skins/latent/outline/OutlineCanvas.vue',['onKey'], {
    ...canvasTools(),
    work, viewMulti,boardPreview:{},inlineBlocked:()=>false,longEditor:null, drawTool:{}, document:{querySelector:noop}, wrapOpen, tidyPreview:{}, scopeMenuOpen:{},settingsOpen:{},outlineWorkspace:{activeDrawer},
    reading:{value:true}, canMoveCard:()=>true, drawerId:{}, editTitle:{},editText:{},edgeEdit:{},tagPop:{},connecting:{},citePick:{},
    branchDropMenu:{},selectedEdge:{},selectedJunction:{}, visibleIdSet:{value:new Set(['old'])},
    nodeById:()=>({id:'old'}),rawPosition:()=>({x:135,y:211})
  })
  const press=key=>onKey({key,target:{},preventDefault:noop})
  press('Delete')
  press('ArrowRight')
  wrapOpen.value=false
  activeDrawer.value='left'
  press('Backspace')
  assert.deepEqual(calls,[])
  activeDrawer.value=null
  viewMulti.value=true
  press('Delete')
  press('Backspace')
  press('ArrowRight')
  assert.deepEqual(calls,[])
  viewMulti.value=false
  press('ArrowRight')
  assert.deepEqual(calls,[['old',143,211]])
})

test('焦点在画布设置对话框时，Esc 应先关闭设置', () => {
  const calls=[]
  const {onKey}=isolate('components/skins/latent/outline/OutlineCanvas.vue',['onKey'],{
    ...canvasTools(),
    longEditor:null,drawTool:{},tidyPreview:{},wrapOpen:{},outlineWorkspace:null,work:{},settingsOpen:{value:true},
    scopeMenuOpen:{},updateSettings:open=>calls.push(open)
  })
  onKey({key:'Escape',target:{closest:()=>true},preventDefault:noop})
  assert.deepEqual(calls,[false])
})

test('速查、抓手和多选交互期间，快捷键不误操作原单选卡', () => {
  const calls=[]
  const tools=canvasTools()
  const {onKey}=isolate('components/skins/latent/outline/OutlineCanvas.vue',['onKey'],{
    ...tools, longEditor:null, tidyPreview:{}, settingsOpen:{}, scopeMenuOpen:{}, wrapOpen:{},
    outlineWorkspace:null, work:{}, document:{querySelector:noop}, reading:{value:true},
    editText:{}, editTitle:{}, drawTool:{}, viewMulti:{value:true}, boardPreview:{},
    runMoreAction:key=>{tools.quickPanel.value=key},
    releaseHand:()=>{tools.hand.value=false},
    arrange:{key:e=>{ calls.push(e.key); return true }}
  })
  const press=key=>onKey({key,target:{},preventDefault:noop})
  press('?')
  assert.equal(tools.quickPanel.value,'help')
  press('Delete')
  tools.quickPanel.value=null
  press(' ')
  assert.equal(tools.hand.value,true)
  press('Delete')
  press('Escape')
  assert.equal(tools.hand.value,false)
  tools.handDragging.value=true
  press('ArrowLeft')
  tools.handDragging.value=false
  tools.sketchActive.value=true
  const strokes=[]
  tools.sketchLayer.value={shortcut:e=>{strokes.push(e.key);return false}}
  press('Delete')
  press('ArrowDown')
  assert.deepEqual(strokes,['Delete','ArrowDown'])
  tools.sketchActive.value=false
  press('ArrowRight')
  assert.deepEqual(calls,['ArrowRight'])
})

test('阅读模式下展开、收起、总览和展开全部只存视野，100 次不写节点',()=>{
  const node={id:'c',kind:'container',w:445,h:338,canvasX:70,canvasY:88}
  const live = [node,{id:'e',kind:'event',parentId:'c'}]
  const before = structuredClone(live)
  let writes=0
  const work={canvasPrefs:{expanded:[]},saveCanvasPrefs:noop,olnodeClearSize:()=>writes++,olnodeSetCanvas:()=>writes++}
  const funcs=isolate('components/skins/latent/outline/OutlineCanvas.vue',
    ['toggleInline','setExpanded','overview','collapseAllDeep','expandAllDeep'],{
      work,reading:{value:true},isExpanded:id=>work.canvasPrefs.expanded.includes(id),
      scopeSubtreeNodes:()=>live,visNodes:{value:[node]},kidsOf:()=>[live[1]],
      nodeById:id=>live.find(n=>n.id===id),nextTick:cb=>cb(),fitLayer:noop
    })
  for(let i=0;i<100;i++) {
    funcs.toggleInline('c')
    assert.deepEqual(work.canvasPrefs.expanded,['c'])
    funcs.toggleInline('c')
  }
  funcs.expandAllDeep()
  funcs.overview()
  funcs.collapseAllDeep()
  assert.equal(writes,0)
  assert.deepEqual(live,before)
  assert.deepEqual(work.canvasPrefs.expanded,[])
})

test('整理取消后恢复原视野，确认后只压一次历史，换作品时丢弃预览',()=>{
  const node={id:'e',canvasX:12,canvasY:18}
  const stack=[], positions=[]
  const work={work:{id:'A'},olnodePushUndo:force=>stack.push(force)}
  const tidyPreview={value:null},tx={value:132},ty={value:212},zoom={value:1.24},scopeId={value:null}
  const {commitTidy,cancelTidy,tidySignature}=isolate('components/skins/latent/outline/OutlineCanvas.vue',
    ['commitTidy','cancelTidy','tidySignature'],{
      tidyPreview,work,scopeId,visNodes:{value:[node]},tx,ty,zoom,canMoveCard:()=>true,nodeById:()=>node,
      applyPositions:changes=>positions.push(...changes)
    })
  const preview=()=>({workId:'A',scope:null,tx:42,ty:43,zoom:.83,before:tidySignature(),positions:new Map([['e',{x:60,y:60}]])})
  tidyPreview.value=preview()
  cancelTidy()
  assert.deepEqual([tx.value,ty.value,zoom.value],[42,43,.83])
  assert.deepEqual(positions,[])
  tidyPreview.value=preview()
  commitTidy()
  assert.deepEqual(stack,[true])
  assert.equal(positions.length,1)
  tidyPreview.value=preview()
  work.work.id='B'
  commitTidy()
  assert.equal(positions.length,1)
  assert.equal(tidyPreview.value,null)
})

test('成组和解散尊重输入法、长文编辑和只读保护',()=>{
  const calls=[]
  const longEditor={active:{}},boardDisabled={}
  const {onKey}=isolate('components/skins/latent/outline/OutlineCanvas.vue',['onKey'],{
    ...canvasTools(),
    longEditor,boardDisabled,features:{value:{containers:true}},drawTool:{},work:{},document:{querySelector:noop},wrapOpen:{},tidyPreview:{},
    scopeMenuOpen:{},settingsOpen:{},outlineWorkspace:null,reading:{value:true},editText:{},editTitle:{},edgeEdit:{},
    cancelGesture:null,connecting:{},composition:{groupSelected:()=>calls.push('group'),dissolve:()=>calls.push('release')}
  })
  const press=(o={})=>onKey({key:'g',target:{},ctrlKey:true,preventDefault:noop,...o})
  press()
  press({ctrlKey:false,metaKey:true,shiftKey:true,key:'G'})
  press({isComposing:true})
  press({target:{matches:()=>true}})
  longEditor.active.value=true
  press()
  longEditor.active.value=false
  boardDisabled.value=true
  press()
  assert.deepEqual(calls,['group','release'])
})

test('右键内部卡片不会同时弹出主画布新建菜单',()=>{
  const blankCtx={value:null}
  const {onCanvasCtx}=isolate('components/skins/latent/outline/OutlineCanvas.vue',['onCanvasCtx'],{
    blankCtx,document:{elementFromPoint:()=>null},canvasPt:()=>({x:1,y:2})
  })
  onCanvasCtx({target:{closest:selector=>selector.includes('.oc-mini')}})
  assert.equal(blankCtx.value,null)
  onCanvasCtx({target:{closest:()=>null},clientX:10,clientY:20})
  assert.deepEqual(blankCtx.value,{x:10,y:20,px:1,py:2})
})
