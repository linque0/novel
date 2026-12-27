// node tools/editor-drafts-test.mjs
// 只导入纯函数。Map 事务模拟失败回滚，不打开应用、IndexedDB 或任何用户文件。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { characterDraftKey, createDraftRepository } from '../src/db/draft-repo.js'
import { createCharacterDraft } from '../src/services/character-biographies.js'
import { createCharacterDrafts } from '../src/services/character-drafts.js'
import { createDraftAttachments, draftRecoveryRows } from '../src/services/draft-recovery.js'
import { createSnippetPersistence } from '../src/services/snippet-persistence.js'
import { createSnippetHistory, matchesSnippetDraft, snippetContentFingerprint, snippetDraftBase } from '../src/services/snippet-history.js'
import { normalizeDrafts, normalizeSnippetDraft, reconcileSnippetDraft, snippetFields } from '../src/components/skins/latent/snippets/snippet-model.js'

const copy = structuredClone
const raw = { workId: 'A', id: 'person', name: '小岚', role: '配角', content: '原小传', tags: ['旧'], fields: { 一句话: '保留' }, avatarAssetId: 'old' }
const picture = new Blob(['abc'], { type: 'image/png' })
const url = 'data:image/png;base64,YWJj'
const form = () => {
  const base = createCharacterDraft(raw)
  const form = copy(base)
  form.biographies[0].content = '修改的小传'
  form.biographies.push({ id: 'second', title: '动机', content: '另一篇' })
  form.tags = ['月', '星']
  return { base, form, tagsText: '月 / 星 / ', fieldNames: { 新增: '未改完' } }
}

function fixture(t) {
  const db = { fail: '', readFailure: '' }
  for (const name of ['works', 'characters', 'assets', 'snippets', 'appconfig']) {
    db[name] = {
      rows: new Map(),
      async get(id) {
        if (id === db.readFailure) throw new Error('读失败')
        return copy(this.rows.get(id))
      },
      async put(row) {
        if (db.fail === name) throw new Error('写失败 ' + name)
        this.rows.set(row.key ?? row.id, copy(row))
      },
      async delete(id) {
        if (db.fail === name) throw new Error('删除失败')
        this.rows.delete(id)
      },
      where() {
        return { startsWith: prefix => ({ toArray: () => copy([...this.rows.values()].filter(r => r.key.startsWith(prefix))) }) }
      }
    }
  }
  db.transaction = async (mode, tables, fn) => {
    const before = tables.map(table => copy(table.rows))
    try { return await fn() } catch (error) {
      tables.forEach((table, i) => { table.rows = before[i] })
      throw error
    }
  }
  db.characters.rows.set('person', copy(raw))
  db.works.rows.set('A', { id: 'A' })
  db.works.rows.set('B', { id: 'B' })
  db.assets.rows.set('old', { id: 'old', workId: 'A', blob: picture })
  const repo = createDraftRepository(db, {
    async putRow(table, row) { await db[table].put(row); return row },
    async addAssetRow(workId, name, mime, blob, id) {
      assert.ok(!db.assets.rows.has(id), '禁止覆盖已存在的正式附件')
      const meta = { workId, name, mime, id }
      await db.assets.put({ ...meta, blob })
      return meta
    }
  })
  let seq = 0
  const clean = value => { t.after(() => value.dispose()); return value }
  const attachments = clean(createDraftAttachments(async () => url, () => String(++seq)))
  const characters = () => clean(createCharacterDrafts({ repo, attachments, delay: 60000 }))
  const snippets = (extra = {}) => clean(createSnippetPersistence({ ...repo, attachments, delay: 60000, ...extra }))
  return { db, repo, attachments, characters, snippets }
}

test('人物换人、重开、未确认资料隔离、头像采纳与事务失败回滚', async t => {
  const { db, repo, attachments, characters } = fixture(t)
  const editor = characters()
  const s = await editor.open('A', 'person', () => {})
  const value = form()
  const id = attachments.stage('A', picture, '头像.png').assetId
  value.form.avatarAssetId = id
  editor.change(s, value)
  value.form.biographies[0].content = '后续切换不应污染写入'
  editor.close(s)
  assert.ok(await editor.flushAll())
  assert.deepEqual(await db.characters.get('person'), raw)
  assert.equal(await db.assets.get(id), undefined)
  assert.equal(await repo.preview('A', id), url)
  assert.equal(await repo.preview('B', id), '')
  assert.equal((await editor.open('A', 'other')).value, undefined)
  assert.equal((await editor.open('B', 'person')).value, undefined)
  editor.dispose()
  const restarted = characters()
  const recovered = await restarted.open('A', 'person')
  assert.equal(recovered.value.form.biographies[0].content, '修改的小传')
  assert.equal(recovered.value.tagsText, '月 / 星 / ')
  assert.equal(recovered.value.fieldNames.新增, '未改完')
  db.fail = 'characters'
  await assert.rejects(restarted.settle(recovered, false), /写失败/)
  assert.equal(await db.assets.get(id), undefined)
  assert.equal(await repo.preview('A', id), url)
  assert.deepEqual(await db.characters.get('person'), raw)
  db.fail = ''
  const { saved } = await restarted.settle(recovered, false)
  assert.equal(saved.content, '修改的小传')
  assert.equal(saved.biographies[0].title, '动机')
  assert.equal(saved.fields.一句话, '保留')
  assert.equal(saved.avatarAssetId, id)
  assert.equal(await (await db.assets.get(id)).blob.text(), 'abc')
  assert.equal(await repo.preview('A', id), '')
  assert.equal(await repo.read(s.key), undefined)
  assert.ok(await db.assets.get('old'))
})

test('人物冲突、已删除保护、明确放弃只移除自己的草稿', async t => {
  const { db, repo, attachments, characters } = fixture(t)
  const editor = characters()
  const s = await editor.open('A', 'person')
  const value = form()
  const id = attachments.stage('A', picture, '备用头像').assetId
  value.form.avatarAssetId = id
  editor.change(s, value)
  assert.ok(await editor.flushAll())
  await db.characters.put({ ...raw, content: '另一窗口' })
  await db.appconfig.delete(s.key) // 另一窗口完成时已清掉共享草稿
  assert.equal((await editor.settle(s, false)).conflict.content, '另一窗口')
  assert.equal((await repo.read(s.key)).form.biographies[0].content, '修改的小传')
  await db.characters.put({ ...raw, deletedAt: 1 })
  await assert.rejects(editor.settle(s, false), /不可用/)
  await repo.write(characterDraftKey('A', 'other'), form())
  await editor.settle(s, true)
  assert.equal(await repo.preview('A', id), '')
  assert.ok(await repo.read(characterDraftKey('A', 'other')))
  assert.ok(await db.assets.get('old'))
  assert.equal((await db.characters.get('person')).deletedAt, 1)
  await repo.write(s.key, form())
  const stale = await editor.open('A', 'person')
  const changed = { ...form(), tagsText: '另一窗口的草稿' }
  await repo.write(s.key, changed)
  await editor.settle(stale, true)
  assert.deepEqual(await repo.read(s.key), changed)
})

test('副本含未落盘人物、quick、compose、edit 和待写二进制，卸载与换书后仍可重试', async t => {
  const { db, repo, attachments, characters, snippets } = fixture(t)
  const people = characters(), notes = snippets()
  const s = await people.open('A', 'person', () => {})
  await notes.activate('A')
  const value = form()
  value.form.avatarAssetId = attachments.stage('A', picture, 'face.png').assetId
  people.change(s, value)
  const image = attachments.stage('A', picture, 'art.png')
  notes.patchDrafts('A', { quick: '旧随手记', compose: { title: '', body: '新灵感', images: [image] }, edit: { x: { title: '标题', body: '编辑' } } })
  assert.throws(draftRecoveryRows, /附件正在读取/)
  db.fail = 'appconfig'
  people.close(s)
  assert.equal(await people.flushAll(), false)
  await notes.activate('B')
  notes.patchDrafts('B', { quick: '另一作品' })
  assert.equal(await notes.flushAll(), false)
  const rows = draftRecoveryRows()
  const configs = new Map(rows.filter(r => r.table === 'appconfig').map(({ row }) => [row.key, row.value]))
  assert.equal(configs.get(s.key).form.biographies[0].content, '修改的小传')
  assert.equal(configs.get('snipdraft:A').quick, '旧随手记')
  assert.equal(configs.get('snipdraft:A').edit.x.body, '编辑')
  assert.equal(configs.get('snipdraft:A').compose.images[0].assetId, image.assetId)
  assert.equal(configs.get('snipdraft:B').quick, '另一作品')
  const files = rows.filter(r => r.table === 'assets')
  assert.equal(files.length, 2)
  for (const file of files) assert.equal(file.row.dataUrl, url)
  configs.get(s.key).form.name = '副本不可反写'
  assert.deepEqual(draftRecoveryRows().length, rows.length)
  db.fail = ''
  assert.ok(await people.flushAll())
  assert.ok(await notes.flushAll())
  assert.deepEqual(draftRecoveryRows(), [])
  assert.equal((await repo.read(s.key)).form.name, '小岚')
  assert.equal(await repo.preview('A', image.assetId), url)
  assert.equal((await repo.read('snipdraft:B')).quick, '另一作品')
})

test('带图新建和编辑重开，兼容旧文字，失败回滚后重试采纳，保留关联与其他草稿', async t => {
  const { db, repo, attachments, snippets } = fixture(t)
  const legacy = { title: '旧标题', body: '旧正文' }
  await repo.write('snipdraft:A', { quick: '随手记', edit: { old: legacy } })
  const editor = snippets()
  await editor.activate('A')
  const first = attachments.stage('A', picture, 'first.png')
  const second = attachments.stage('A', picture, 'second.png')
  const compose = {
    title: '', body: '\n原样保留结尾  ', tags: ['一', '二'], cardColor: 'lilac',
    images: [second, first], webLinks: [{ id: 'w', url: 'https://example.com/', title: '参考' }],
    base: snippetDraftBase({ content: '随手记' })
  }
  const edit = { ...compose, title: '另一个', tagText: '未加', newUrl: 'https://', editingLinkId: 'w', editLinkUrl: 'example.net' }
  editor.patchDrafts('A', { compose, edit: { x: edit } })
  assert.ok(await editor.flushAll())
  editor.dispose()
  const next = snippets()
  await next.activate('A')
  const restored = next.get('A').drafts
  assert.deepEqual(restored.edit.old, legacy)
  assert.deepEqual(snippetFields(restored.compose), snippetFields(compose))
  assert.equal(restored.edit.x.editLinkUrl, 'example.net')
  assert.equal(restored.edit.x.tagText, '未加')
  assert.equal(restored.edit.x.newUrl, 'https://')
  assert.equal(await repo.preview('A', first.assetId), url)
  assert.equal(db.assets.rows.size, 1)
  assert.equal(db.snippets.rows.size, 0)
  const row = { id: 'created', workId: 'A', images: [second], links: [{ kind: 'character', id: 'person' }] }
  const history = createSnippetHistory({
    apply: (_, changes, { context }) => db.transaction('rw', [db.assets, db.snippets, db.appconfig], async () => {
      const assets = await repo.finishSnippet('A', changes[0].after, context)
      await db.snippets.put(changes[0].after)
      return assets
    })
  })
  db.fail = 'snippets'
  const result = await history.execute('A', async () => ({
    changes: [{ table: 'snippets', id: row.id, before: null, after: row }],
    context: { submitted: restored.compose, clearQuick: true, quickContent: '随手记' }
  }))
  assert.equal(result.ok, false)
  assert.equal(await db.assets.get(second.assetId), undefined)
  assert.equal(await repo.preview('A', second.assetId), url)
  assert.deepEqual((await repo.read('snipdraft:A')).compose, restored.compose)
  db.fail = ''
  assert.ok((await history.retry('A')).ok)
  assert.ok(next.acknowledge('A', null, restored.compose, '随手记'))
  assert.equal(next.get('A').drafts.compose, undefined)
  assert.equal(next.get('A').drafts.quick, '')
  assert.equal(next.get('A').status.pending, false)
  assert.deepEqual((await db.snippets.get('created')).links, row.links)
  assert.equal((await repo.read('snipdraft:A')).compose, undefined)
  assert.equal(await repo.preview('A', first.assetId), url, '另一份编辑稿仍引用临时图片')
  assert.equal(await repo.preview('A', second.assetId), '')
  assert.equal(await (await db.assets.get(second.assetId)).blob.text(), 'abc')
  assert.ok(await next.discard('A', 'x'))
  assert.equal(await repo.preview('A', first.assetId), '')
  assert.ok(await db.assets.get(second.assetId), '放弃编辑不得删除已采纳附件')
  assert.deepEqual((await repo.read('snipdraft:A')).edit.old, legacy)
})

test('独立窗口只改动对应卡片，相同卡片冲突保留输入，失败放弃不丢附件', async t => {
  const { db, repo, attachments, snippets } = fixture(t)
  const one = snippets(), two = snippets()
  await one.activate('A')
  await two.activate('A')
  const file = attachments.stage('A', picture, 'photo')
  one.patchDrafts('A', { edit: { a: { title: '甲', images: [file] } } })
  two.patchDrafts('A', { edit: { b: { title: '乙' } } })
  assert.ok(await one.flushAll())
  assert.ok(await two.flushAll())
  assert.deepEqual(Object.keys((await repo.read('snipdraft:A')).edit).sort(), ['a', 'b'])
  two.patchDrafts('A', { edit: { a: { title: '新输入' } } })
  assert.equal(await two.flushAll(), false)
  assert.equal((await repo.read('snipdraft:A')).edit.a.title, '甲')
  assert.equal(two.get('A').drafts.edit.a.title, '新输入')
  assert.ok(await two.discard('A', 'a'))
  assert.equal((await repo.read('snipdraft:A')).edit.a.title, '甲')
  db.fail = 'appconfig'
  assert.equal(await one.discard('A', 'a'), false)
  assert.equal(one.get('A').drafts.edit.a.title, '甲')
  assert.equal(await repo.preview('A', file.assetId), url)
  db.fail = ''
  assert.ok(await one.discard('A', 'a'))
  assert.equal((await repo.read('snipdraft:A')).edit.b.title, '乙')
  assert.equal(await repo.preview('A', file.assetId), '')
})

test('读失败不空写，写入期间的新输入仍可另存并按序确认', async t => {
  const { db, repo, snippets } = fixture(t)
  await repo.write('snipdraft:A', { quick: '原稿', edit: { old: { body: '保留' } } })
  db.readFailure = 'snipdraft:A'
  const blocked = Promise.withResolvers(), started = Promise.withResolvers()
  let count = 0
  const editor = snippets({
    async writeSnippets(...args) {
      if (++count === 1) { started.resolve(); await blocked.promise }
      return repo.writeSnippets(...args)
    }
  })
  await editor.activate('A')
  editor.patchDrafts('A', { compose: { title: '初稿' } })
  assert.equal(await editor.flushAll(), false)
  assert.equal(count, 0)
  db.readFailure = ''
  const saving = editor.retry()
  await started.promise
  editor.patchDrafts('A', { compose: { title: '新稿' } })
  assert.equal(draftRecoveryRows()[0].row.value.compose.title, '新稿')
  blocked.resolve()
  assert.ok(await saving)
  assert.equal(count, 2)
  const result = await repo.read('snipdraft:A')
  assert.equal(result.quick, '原稿')
  assert.equal(result.edit.old.body, '保留')
  assert.equal(result.compose.title, '新稿')
  assert.deepEqual(draftRecoveryRows(), [])
})

test('历史文字、网址协议与来源版本，关联和保存时间变化不冒充内容冲突', () => {
  assert.equal(normalizeDrafts('旧文字').quick, '旧文字')
  assert.deepEqual(normalizeDrafts({ edit: { a: '标题\n\n旧正文' } }).edit.a, { title: '标题', body: '旧正文' })
  assert.deepEqual(normalizeSnippetDraft({ webLinks: [{ url: 'file:///abc' }] }).webLinks, [])
  assert.deepEqual(normalizeSnippetDraft({ images: [{ assetId: 'blob:temp' }] }).images, [])
  const row = { id: 'id', content: '旧文', images: [{ assetId: 'p' }], cardColor: 'rose', tags: ['1'] }
  const base = snippetDraftBase(row)
  assert.ok(matchesSnippetDraft(row, snippetContentFingerprint(row)))
  assert.ok(matchesSnippetDraft({ ...row, updatedAt: 3, links: [{ id: 'c' }] }, base))
  for (const patch of [{ content: '新文' }, { deletedAt: 2 }, { images: [] }, { cardColor: 'blue' }, { tags: [] }, { webLinks: [{ url: 'https://example.com/' }] }]) {
    assert.equal(matchesSnippetDraft({ ...row, ...patch }, base), false)
  }
  const local = { ...snippetFields({ ...row, title: '旧文' }), base, body: '本地修改' }
  const merged = reconcileSnippetDraft(local, { title: '其他窗口', images: [], tags: ['新标签'], body: '对方也修改了正文' })
  assert.equal(merged.title, '其他窗口')
  assert.equal(merged.body, '本地修改')
  assert.deepEqual(merged.tags, ['新标签'])
  assert.deepEqual(merged.images, [])
})

test('附件不存在时保住草稿，重新选图后允许提交新命令', async t => {
  const { db, repo, attachments } = fixture(t)
  const broken = { title: '原稿', images: [{ assetId:'draft-absent' }] }
  await repo.write('snipdraft:A', { compose:broken })
  const history = createSnippetHistory({
    apply: (id, changes, {context}) => db.transaction('rw', [db.appconfig, db.assets], () =>
      repo.finishSnippet(id, changes[0].after, context))
  })
  const run = submitted => history.execute('A', async () => ({
    changes: [{ table:'snippets', id:'x', before:null, after:{ id:'x', workId:'A', images:submitted.images } }],
    context: { submitted, clearQuick:true }
  }))
  assert.equal((await run(broken)).ok,false)
  assert.equal(history.get('A').pending,null)
  assert.equal((await repo.read('snipdraft:A')).compose.title, '原稿')
  const image = attachments.stage('A',picture,'new.png')
  const fresh = { ...broken, images: [image] }
  await repo.write('draftAsset:A:' + image.assetId, (await attachments.collect('A',[image.assetId]))[0])
  await repo.write('snipdraft:A', { compose:fresh })
  assert.equal((await run(fresh)).ok,true)
  assert.ok(await db.assets.get(image.assetId))
})

test('冲突中对方删除正在编辑的网址时保留输入并释放失效标识', () => {
  const webLinks = [{ id:'x', url:'https://example.com/',title:'旧标题'}]
  const draft = { ...snippetFields({webLinks}), editingLinkId:'x', editLinkUrl:'未写完的网址',
    editLinkTitle:'参考', base:snippetDraftBase({ webLinks }) }
  const result = reconcileSnippetDraft(draft,{webLinks:[]})
  assert.ok(!result.editingLinkId)
  assert.equal(result.newUrl,'未写完的网址')
  assert.equal(result.newUrlTitle,'参考')
  assert.deepEqual(result.webLinks,[])
  const two = normalizeSnippetDraft(reconcileSnippetDraft({ ...draft, newUrl:'同时在填', newUrlTitle:'第二条' }, {webLinks:[]}))
  assert.equal(two.newUrl,'同时在填')
  assert.equal(two.recoveredUrl,'未写完的网址')
  assert.equal(two.recoveredTitle,'参考')
})

test('旧命令确认期间只增添图片，也不得清掉后续的输入', async t => {
  const { snippets, repo, attachments } = fixture(t)
  const editor = snippets()
  await editor.activate('A')
  editor.patchDrafts('A', { compose: { title: '原题', body: '正文' } })
  assert.ok(await editor.flushAll())
  const submitted = copy(editor.get('A').drafts.compose)
  const image = attachments.stage('A', picture, '新增.png')
  editor.patchDrafts('A', { compose: { ...submitted, images: [image] } })
  await repo.finishSnippet('A', { id: 'note', workId: 'A' }, { submitted, quickContent: '' })
  assert.equal(editor.acknowledge('A', null, submitted, ''), false)
  assert.ok(editor.get('A').status.pending)
  assert.ok(await editor.flushAll())
  assert.deepEqual((await repo.read('snipdraft:A')).compose.images, [image])
  assert.equal(await repo.preview('A', image.assetId), url)
  assert.ok(await editor.discard('A', null))
  assert.equal(await repo.preview('A', image.assetId), '')
})

test('原始图片读取失败不伪造空附件，重试后副本包含可解码数据', async t => {
  let attempt = 0
  const files = createDraftAttachments(async () => {
    if (!attempt++) throw Error('读取失败')
    return url
  }, () => 'photo')
  t.after(files.dispose)
  const { assetId } = files.stage('A', picture, 'a.png')
  await assert.rejects(files.collect('A', [assetId]), /读取失败/)
  assert.throws(draftRecoveryRows, /附件读取失败/)
  await assert.rejects(files.collect('B', [assetId]), /跨作品/)
  const [file] = await files.collect('A', [assetId])
  assert.deepEqual(draftRecoveryRows(), [{ table: 'assets', row: file }])
  assert.deepEqual(file, { id: assetId, workId: 'A', name: 'a.png', mime: 'image/png', size: 3, dataUrl: url })
  files.release([assetId])
  assert.deepEqual(draftRecoveryRows(), [])
})

test('主动移除读不出的图片后，文字仍可保存和重开', async t => {
  const { snippets, repo } = fixture(t)
  const files = createDraftAttachments(async () => { throw Error('损坏') }, () => 'bad')
  t.after(files.dispose)
  const editor = snippets({ attachments: files })
  await editor.activate('A')
  const image = files.stage('A', picture, 'bad.png')
  editor.patchDrafts('A', { compose: { title: '保住文字', images: [image] } })
  assert.equal(await editor.flushAll(), false)
  editor.patchDrafts('A', { compose: { title: '保住文字', images: [] } })
  assert.ok(await editor.flushAll())
  assert.equal((await repo.read('snipdraft:A')).compose.title, '保住文字')
  assert.deepEqual(draftRecoveryRows(), [])
})

test('延迟打开结果不串人物，重叠的确认请求串行写入最新版本', async t => {
  const { repo, characters } = fixture(t)
  const editor = characters()
  assert.equal(await editor.open('A', 'late', () => assert.fail('不能回填过期界面'), () => false), null)
  const s = await editor.open('A', 'person')
  const blocked = Promise.withResolvers(), started = Promise.withResolvers()
  const originalWrite = repo.writeCharacter
  const sequence = []
  repo.writeCharacter = async (...args) => {
    sequence.push(args[2].form.name)
    if (sequence.length === 1) { started.resolve(); await blocked.promise }
    return originalWrite(...args)
  }
  editor.change(s, form())
  const one = editor.flushAll()
  await started.promise
  const newer = form()
  newer.form.name = '最新姓名'
  editor.change(s, newer)
  const two = editor.flushAll()
  assert.equal(draftRecoveryRows()[0].row.value.form.name, '最新姓名')
  blocked.resolve()
  assert.deepEqual(await Promise.all([one, two]), [true, true])
  assert.deepEqual(sequence, ['小岚', '最新姓名'])
  assert.equal((await repo.read(s.key)).form.name, '最新姓名')
  assert.deepEqual(draftRecoveryRows(), [])
})
