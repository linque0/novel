// 仅内存。无 Electron、真实窗口、网络、文件选择、Dexie 实例或作品数据。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { MANIFEST, REBUILDABLE, parseBackup, decodeBackup } from '../src/db/backup-format.js'
import { createBackupRepository } from '../src/db/backup-repo.js'
import {
  SNAPSHOT_MAX_BYTES, SNAPSHOT_TTL_MS, RESTORE_SNAPSHOT_KEY,
  previewRestore, protectRestore, readRestoreSnapshot, restoreProtected
} from '../src/services/restore-protection.js'
import { createRestoreParticipant, singleWindowRestore, assertSaved } from '../src/services/restore-windows.js'
import { registerRestoreIpc } from '../electron/restore-ipc.js'

const target = 'memory-library'
const workId = 'w'
const localTables = ['libraryOutbox', 'libraryMeta']
const encode = async blob => 'data:' + blob.type + ';base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64')
function fixture() {
  const source = Object.fromEntries([...MANIFEST.tables, ...REBUILDABLE, ...localTables].map(name => [name, []]))
  source.works.push({ id: workId, title: '内存作品' })
  source.volumes.push({ id: 'v', workId, trashBatchId: 'b', deletedAt: 12 })
  source.chapters.push({ id: 'c', workId, volumeId: 'v', content: '旧稿', deletedAt: 12 })
  source.revisions.push({ id: 'r', entityType: 'chapter', entityId: 'c', fmt: 'html', content: '<p>历史</p>', createdAt: 1 })
  source.characters.push({ id: 'a', workId, avatarAssetId: 'img' })
  source.snippets.push({ id: 's', workId, images: [{ assetId: 'img' }] })
  source.mubu.push({ id: 'm', workId })
  source.lorelinks.push({ id: 'll', workId, fromKind: 'mubu', fromId: 'm', toKind: 'character', toId: 'a' })
  source.assets.push({ id: 'img', workId, mime: 'text/plain', size: 3, blob: new Blob(['abc'], { type: 'text/plain' }), transcript: '附件' })
  source.links.push({ id: 'l', entityType: 'chapter', entityId: 'c', assetId: 'img' })
  source.appconfig.push(
    { key: 'snipdraft:w', value: { quick: '草稿' } },
    { key: 'trashBatch:w:b', value: { table: 'volumes', id: 'b', rootId: 'v', workId, action: 'delete', members: [{ id: 'c' }] } },
    { key: 'ns.recovery.old', value: '待处理' },
    { key: 'ai.credential', value: '排除' }, { key: 'ai.cred.provider', value: '排除' }
  )
  source.airuns.push({ id: 'queue', workId, type: 'memory-queue', status: 'pending', owner: 'old', autoEligible: true },
    { id: 'draft', workId, type: 'writing-session', session: { text: '待保留' } })
  source.aikbvec.push({ id: 'vec', workId, vec: new Float32Array([0.5, 1]).buffer })
  source.aidoc.push({ rowKey: 'index' })
  source.libraryOutbox.push({ key: 'old-queue', state: 'pending' })
  source.libraryMeta.push({ key: 'local-target' })
  return source
}

function memoryRepo(rows = fixture(), fault = '') {
  const writes = []
  let transaction
  const db = {
    tables: Object.keys(rows).map(name => ({ name })),
    async transaction(mode, tables, run) {
      assert.equal(transaction, undefined)
      const before = structuredClone(rows)
      transaction = { mode, names: tables.map(t => t.name) }
      if (mode === 'rw') for (const name of localTables) assert.ok(transaction.names.includes(name))
      try { return await run() }
      catch (error) { Object.assign(rows, before); throw error }
      finally { transaction = undefined }
    },
    table(name) {
      assert.ok(!localTables.includes(name), '恢复层不得直接访问同步表 ' + name)
      function write(action) {
        assert.equal(transaction.mode, 'rw')
        assert.ok(transaction.names.includes(name))
        writes.push({ name, action, transaction })
      }
      return {
        name,
        toArray: async () => structuredClone(rows[name]),
        count: async () => rows[name].length,
        filter: predicate => ({
          toArray: async () => structuredClone(rows[name].filter(predicate)),
          async delete() {
            write('delete')
            rows[name] = rows[name].filter(row => !predicate(row))
          }
        }),
        async clear() {
          write('clear')
          assert.notEqual(name, 'appconfig')
          if (fault === 'index' && name === 'aidoc') return
          rows[name] = []
        },
        async bulkPut(incoming) {
          write('put')
          if (fault === 'write' && name === 'chapters') throw new Error('写入失败')
          rows[name].push(...structuredClone(incoming))
          if (fault === 'silent' && name === 'chapters') rows[name][0].content = '丢失'
          if (fault === 'blob' && name === 'assets') rows[name][0].blob = new Blob(['abd'], { type: 'text/plain' })
        }
      }
    }
  }
  return { rows, writes, ...createBackupRepository(db, encode, promise => promise) }
}

function session() {
  const entries = new Map()
  return {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key)
  }
}

const modified = (json, change) => {
  const dump = JSON.parse(json)
  change(dump)
  return JSON.stringify(dump)
}
function participant(events, overrides = {}) {
  return createRestoreParticipant({
    readTarget: async () => target,
    freeze() { events.push('lock'); return () => events.push('release') },
    async flush() { events.push('flush'); return { ok: true } },
    check(receipt) { assert.equal(receipt.ok, true) },
    async pause() { events.push('pause') },
    async resume(ok) { await Promise.resolve(); events.push('resume:' + ok) },
    discard() { events.push('discard') },
    ...overrides
  })
}

async function scenario(fault) {
  const repo = memoryRepo(fixture(), fault)
  const { json } = await repo.capture()
  const storage = session()
  const input = modified(json, dump => {
    dump.data.chapters[0].content = '新稿'
    dump.data.appconfig.push({ key: 'ns.recovery.foreign', value: '不可重放' }, { key: 'ai.cred.a', value: '不可导入' })
    Object.assign(dump.data.airuns[0], { autoEligible: true, status: 'running', owner: 'old' })
  })
  const events = []
  const windows = singleWindowRestore(participant(events), () => events.push('reload'))
  const readTarget = async () => target
  const candidate = await previewRestore(input, readTarget, repo.counts)
  const deps = {
    windows, readTarget, capture: repo.capture, replace: repo.replace,
    protect: (text, dir) => protectRestore(text, dir, () => assert.fail('不应另存'), storage)
  }
  return { repo, storage, candidate, deps, events, json }
}

test('随作品恢复批注，拒绝跨书锚点、不完整笔迹和外部样式',async()=>{
  const repo=memoryRepo()
  const ink={id:'ink',anchorId:null,scopeId:null,kind:'text',points:[[10,5]],text:'标记',width:3,color:'#456acf',opacity:1}
  repo.rows.appconfig.push({key:'olboard:v1:w',value:{workId,version:1,revision:1,areas:[],bands:[],members:{},sketches:[ink]}})
  const {json}=await repo.capture()
  assert.deepEqual(parseBackup(json).data.appconfig.at(-1).value.sketches,[ink])
  for(const change of [{points:[]},{color:'url(test)'},{anchorId:'outside'}]){
    assert.throws(()=>parseBackup(modified(json,d=>Object.assign(d.data.appconfig.at(-1).value.sketches[0],change))))
  }
})

test('大纲布局随回收作品保留，恢复旧备份清除残留，再恢复新备份不丢扩展字段', async () => {
  const repo = memoryRepo()
  const old = await repo.capture()
  const layout = { key: 'olboard:v1:w', value: {
    workId, version: 1, revision: 5, areas: [], bands: [], members: {}, extra: { future: 1 }
  } }
  repo.rows.appconfig.push(layout)
  repo.rows.works[0].deletedAt = 100
  const saved = await repo.capture()
  await repo.replace(old.json, saved)
  assert.equal(repo.rows.appconfig.some(row => row.key === layout.key), false)
  await repo.replace(saved.json, await repo.capture())
  assert.deepEqual(repo.rows.appconfig.find(row => row.key === layout.key), layout)
  assert.equal(repo.rows.works[0].deletedAt, 100)
})

test('大纲、设定插图逐次恢复，保留重复位置和隐藏状态，缺原图或跨书时拒绝恢复', async () => {
  const repo = memoryRepo()
  const old = await repo.capture()
  const id = 'reader-' + '3'.repeat(64)
  const pixels = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='), c => c.charCodeAt(0))
  const blob = new Blob([pixels], { type: 'image/png' })
  const image = (key, attrs = '') => `<img class="lore-image" data-reader-asset="${id}" data-reader-image="${key}" ${attrs}>`
  const html = image('first', 'width="210"') + '夜航' + image('second', 'data-lore-image-hidden="true"')
  repo.rows.assets.push({ id, workId, mime: blob.type, size: blob.size, blob })
  repo.rows.olnodes.push({ id: 'event', workId, kind: 'event', text: '夜航', html })
  repo.rows.mubu[0].html = image('third')
  const saved = await repo.capture()
  await repo.replace(old.json, saved)
  assert.equal(repo.rows.olnodes.length, 0)
  await repo.replace(saved.json, await repo.capture())
  assert.equal(repo.rows.olnodes[0].html, html)
  assert.equal(repo.rows.mubu[0].html, image('third'))
  assert.deepEqual(new Uint8Array(await repo.rows.assets.find(a => a.id === id).blob.arrayBuffer()), pixels)
  assert.throws(() => parseBackup(modified(saved.json, d => { d.assets.pop() })), /关联缺失或跨作品/)
  assert.throws(() => parseBackup(modified(saved.json, d => {
    d.data.works.push({ id: 'other' })
    d.assets[1].workId = 'other'
  })), /关联缺失或跨作品/)
})

test('独立参考图和卡片封面不依赖正文插图，恢复时核对原图及作品边界', async () => {
  const repo = memoryRepo()
  const old = await repo.capture()
  const assetId = 'reader-' + 'a'.repeat(64)
  const src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const blob = new Blob([Uint8Array.from(atob(src.split(',')[1]), c => c.charCodeAt(0))], {type:'image/png'})
  const cover = {src,assetId,zoom:1.3,x:50,y:75}
  repo.rows.assets.push({id:assetId,workId,mime:blob.type,size:blob.size,blob})
  repo.rows.olnodes.push({id:'note',workId,kind:'note',readerCover:{...cover,reference:true}},
    {id:'event',workId,kind:'event',html:'<b>原稿</b>',readerCover:cover})
  const saved = await repo.capture()
  await repo.replace(old.json,saved)
  await repo.replace(saved.json,await repo.capture())
  assert.deepEqual(repo.rows.olnodes[0].readerCover,{...cover,reference:true})
  assert.deepEqual(repo.rows.olnodes[1].readerCover,cover)
  assert.equal(repo.rows.olnodes[1].html,'<b>原稿</b>')
  assert.throws(()=>parseBackup(modified(saved.json,d=>{d.assets.pop()})),/关联缺失或跨作品/)
  assert.throws(()=>parseBackup(modified(saved.json,d=>{
    d.data.works.push({id:'foreign'})
    d.assets.find(a=>a.id===assetId).workId='foreign'
  })),/关联缺失或跨作品/)
})

test('v2 全量清单、草稿、分卷恢复、历史、附件、凭据及本地队列隔离', async () => {
  const { json, candidate, repo } = await scenario()
  const dump = JSON.parse(json)
  assert.deepEqual(dump.manifest, MANIFEST)
  assert.equal(dump.data.revisions[0].content, '<p>历史</p>')
  assert.equal(dump.data.airuns[1].session.text, '待保留')
  assert.deepEqual(dump.data.appconfig.map(row => row.key), ['snipdraft:w', 'trashBatch:w:b'])
  assert.equal(dump.data.airuns[0].autoEligible, false)
  assert.equal(dump.assets[0].transcript, '附件')
  assert.deepEqual(dump.data.aikbvec[0].vec, [0.5, 1])
  for (const name of [...REBUILDABLE, ...localTables]) assert.equal(name in dump.data, false)
  assert.equal(candidate.current.revisions, 1)
  assert.equal(candidate.current.volumeRecords, 1)
  assert.equal(candidate.library.snippetDrafts, 1)
  assert.equal(candidate.library.assets, 1)
  assert.equal(repo.writes.length, 0)
})

test('人物头像、带图灵感和随手记分别计数，缺图或跨书的草稿不能恢复', async () => {
  const { repo, json, deps } = await scenario()
  const input = modified(json, d => {
    d.data.appconfig.push({ key:'chardraft:w:a', value:{form:{avatarAssetId:'draft-x'}} },
      { key:'draftAsset:w:draft-x', value:{workId:'w',id:'draft-x',size:3,mime:'image/png',dataUrl:'data:image/png;base64,YWJj'} })
    d.data.appconfig[0].value.compose = { images:[{assetId:'draft-x'}] }
  })
  const counts = (await previewRestore(input, deps.readTarget, repo.counts)).library
  assert.equal(counts.characterDrafts, 1)
  assert.equal(counts.draftAssets, 1)
  assert.equal(counts.snippetDrafts, 2)
  assert.throws(()=>parseBackup(modified(input,d=>d.data.appconfig.pop())))
  assert.throws(()=>parseBackup(modified(input,d=>{d.data.appconfig.at(-1).value.workId='other'})))
  assert.throws(()=>parseBackup(modified(input,d=>{d.data.appconfig.at(-1).value.dataUrl='损坏'})))
})

test('v1 仅允许已知旧表缺项，列出缺失内容，恢复不伪造历史', async () => {
  const { repo, json, deps } = await scenario()
  const old = modified(json, dump => {
    dump.version = 1
    delete dump.manifest
    delete dump.assets[0].checksum
    for (const name of ['revisions', 'lorelinks', 'annotations', 'airuns', 'aikbvec']) delete dump.data[name]
  })
  const candidate = await previewRestore(new TextEncoder().encode(old), deps.readTarget, repo.counts)
  assert.ok(candidate.missing.includes('章节历史'))
  assert.ok(candidate.missing.includes('设定关联'))
  assert.equal(candidate.library.revisions, 0)
  assert.equal(candidate.current.revisions, 1)
  assert.throws(() => parseBackup(modified(old, d => delete d.data.chapters)), /必需/)
  await restoreProtected(candidate, deps)
  assert.deepEqual(repo.rows.revisions, [])
  assert.equal(await repo.rows.assets[0].blob.text(), 'abc')
})

test('未知版本、缺表、重复主键、断链、跨作品和损坏附件均在保存与写库前拒绝', async () => {
  const { candidate, deps, repo, events } = await scenario()
  const cases = [
    d => delete d.version, d => { d.version = 99 }, d => delete d.data.works, d => delete d.data.revisions,
    d => delete d.assets, d => delete d.manifest, d => { d.data = {} }, d => { d.data.works = {} },
    d => d.data.chapters.push(d.data.chapters[0]), d => delete d.data.chapters[0].id,
    d => delete d.data.chapters[0].content, d => { d.data.chapters[0].volumeId = 'none' },
    d => d.data.outlines.push({ id: 'o', workId: 'w', level: 'chapter', refId: 'missing' }),
    d => d.data.outlines.push({ id: 'o', workId: 'w', level: 'volume', refId: 'missing' }),
    d => { d.data.airuns[1].workId = 'missing' },
    d => { d.data.chapters[0].workId = 'other' }, d => { d.data.links[0].assetId = 'none' },
    d => { d.data.links[0].entityId = 'none' }, d => { d.data.lorelinks[0].toId = 'none' },
    d => { d.data.appconfig[1].value.rootId = 'none' }, d => { d.data.appconfig[1].value.members = null },
    d => { d.libraryOutbox = [] }, d => { d.libraryMeta = {} },
    d => { d.data.mubu[0].parentId = 'm' }, d => { d.data.snippets[0].images = [{}] },
    d => { d.data.works.push({ id: 'w2' }); d.assets[0].workId = 'w2' },
    d => { d.data.aikbvec[0].vec = ['0'] }, d => { d.assets[0].dataUrl = null },
    d => { d.assets[0].dataUrl = 'file:///forbidden' }, d => { d.assets[0].size++ },
    d => { d.assets[0].dataUrl = 'data:text/plain;base64,!!!!' },
    d => { d.assets[0].dataUrl = 'data:text/plain;base64,YWJk' },
    ...[...localTables, ...REBUILDABLE].map(name => d => { d.data[name] = [] })
  ]
  for (const change of cases) {
    const text = modified(candidate.text, change)
    await assert.rejects(restoreProtected({ ...candidate, text }, deps))
  }
  assert.throws(() => decodeBackup(new Uint8Array([0xff])), /UTF-8/)
  assert.deepEqual(events, [])
  assert.deepEqual(repo.writes, [])
})

test('新稿写入后逐表回读，单一事务包含 clear、put，原库同步表原样保留，撤销同样受保护', async () => {
  const { repo, storage, candidate, deps, events } = await scenario()
  const before = structuredClone(repo.rows)
  await restoreProtected(candidate, deps)
  assert.equal(new Set(repo.writes.map(w => w.transaction)).size, 1)
  assert.ok(repo.writes.some(w => w.action === 'clear'))
  assert.ok(repo.writes.some(w => w.action === 'put'))
  for (const name of localTables) assert.deepEqual(repo.rows[name], before[name])
  assert.deepEqual(repo.rows.aidoc, [])
  assert.equal(repo.rows.chapters[0].content, '新稿')
  assert.equal(repo.rows.airuns[0].autoEligible, false)
  assert.equal(repo.rows.airuns[0].owner, null)
  assert.equal(repo.rows.airuns[0].status, 'interrupted')
  assert.equal(repo.rows.aikbvec[0].vec instanceof ArrayBuffer, true)
  assert.equal(await repo.rows.assets[0].blob.text(), 'abc')
  assert.deepEqual(repo.rows.appconfig.filter(r => r.key.startsWith('ns.recovery.')), [before.appconfig[2]])
  assert.equal(repo.rows.appconfig.some(r => r.key.startsWith('ai.cred')), false)
  assert.deepEqual(events, ['lock', 'flush', 'pause', 'resume:true', 'discard', 'release', 'reload'])
  const undo = readRestoreSnapshot(storage)
  assert.equal(JSON.parse(undo.json).data.chapters[0].content, '旧稿')
  await restoreProtected(await previewRestore(undo.json, deps.readTarget, repo.counts, undo.target), deps)
  assert.equal(repo.rows.chapters[0].content, '旧稿')
  assert.equal(JSON.parse(readRestoreSnapshot(storage).json).data.chapters[0].content, '新稿')
})

for (const fault of ['write', 'silent', 'blob', 'index']) test('写入或回读失败回滚，恢复上一份撤销副本 · ' + fault, async () => {
  const { repo, storage, candidate, deps, events } = await scenario(fault)
  const before = structuredClone(repo.rows)
  storage.setItem(RESTORE_SNAPSHOT_KEY, 'prior')
  await assert.rejects(restoreProtected(candidate, deps), /写入失败|回读不一致|旧索引未清空/)
  assert.deepEqual(repo.rows, before)
  assert.equal(storage.getItem(RESTORE_SNAPSHOT_KEY), 'prior')
  assert.deepEqual(events, ['lock', 'flush', 'pause', 'resume:false', 'release'])
})

test('超过 4 MB 另存且要求明确回读成功，取消和下载开始都不能替代确认', async () => {
  const { json } = await scenario()
  const large = modified(json, d => { d.data.chapters[0].content = 'a'.repeat(SNAPSHOT_MAX_BYTES) })
  const storage = session()
  for (const result of [false, undefined, { downloadStarted: true }]) {
    await assert.rejects(protectRestore(large, target, async () => result, storage), /未能验证/)
  }
  const copy = await protectRestore(large, target, async text => text === large, storage)
  copy.commit()
  assert.equal(readRestoreSnapshot(storage), null)
})

test('临时空间不足、回读错误及另存失败均不得继续，已暂停窗口必须恢复', async () => {
  for (const storage of [
    null,
    { ...session(), setItem() { throw new Error('quota') } },
    { ...session(), getItem() { return 'truncated' } }
  ]) {
    const { repo, candidate, deps, events } = await scenario()
    deps.protect = (text, dir) => protectRestore(text, dir, async () => { throw new Error('空间不足') }, storage)
    await assert.rejects(restoreProtected(candidate, deps), /空间不足/)
    assert.equal(repo.writes.length, 0)
    assert.deepEqual(events.slice(-2), ['resume:false', 'release'])
  }
})

test('临时副本校验、过期与跨库隔离', async () => {
  const { json, storage, deps, repo } = await scenario()
  await protectRestore(json, target, null, storage)
  const snapshot = readRestoreSnapshot(storage)
  await assert.rejects(previewRestore(json, deps.readTarget, repo.counts, 'other'), /目标作品库/)
  assert.equal(readRestoreSnapshot(storage, snapshot.at + SNAPSHOT_TTL_MS + 1), null)
  storage.setItem(RESTORE_SNAPSHOT_KEY, JSON.stringify({ ...snapshot, json: '{}' }))
  assert.equal(readRestoreSnapshot(storage), null)
  assert.equal(storage.getItem(RESTORE_SNAPSHOT_KEY), null)
})

test('保存副本期间目标库切换或又有编辑，拒绝清库并保留新写入', async () => {
  for (const changed of ['target', 'edit', 'unconfirmed']) {
    const { repo, candidate, deps, events } = await scenario()
    const protect = deps.protect
    let destination = target
    deps.readTarget = async () => destination
    deps.protect = async (...args) => {
      if (changed === 'target') destination = 'other'
      if (changed === 'edit') repo.rows.chapters[0].content = '新输入'
      if (changed === 'unconfirmed') deps.windows.check = async () => false
      return protect(...args)
    }
    await assert.rejects(restoreProtected(candidate, deps), /变化|目标作品库|保存确认/)
    assert.deepEqual(events.slice(-2), ['resume:false', 'release'])
    assert.equal(repo.rows.chapters[0].content, changed === 'edit' ? '新输入' : '旧稿')
    assert.equal(repo.writes.length, 0)
  }
})

test('未保存、暂停拒绝、确认超时和迟到响应不会清掉脏数据', async () => {
  assert.throws(() => assertSaved({ autosave: { pending: 1 } }), /未确认/)
  assert.throws(() => assertSaved({ autosave: {}, prefsSave: { pending: true } }), /未确认/)
  assert.throws(() => assertSaved({ autosave: {}, snipPersistence: { writeError: true } }), /未确认/)
  const { repo, candidate, deps } = await scenario()
  for (const reason of ['dirty', 'pause', 'timeout', 'pause-timeout']) {
    const events = []
    const deferred = Promise.withResolvers()
    const handle = participant(events, {
      flush: async () => reason === 'timeout' ? deferred.promise : { ok: true },
      check() { if (reason === 'dirty') throw new Error('未保存') },
      async pause() {
        if (reason === 'pause') throw new Error('未同步')
        if (reason === 'pause-timeout') return deferred.promise
        events.push('pause')
      }
    })
    deps.windows = singleWindowRestore(handle, () => assert.fail(), 10)
    await assert.rejects(restoreProtected(candidate, deps), /未保存|未同步|超时/)
    deferred.resolve({ ok: true })
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(events, reason.startsWith('pause') ? ['lock', 'resume:false', 'release'] : ['lock', 'release'])
  }
  assert.equal(repo.writes.length, 0)
})

function fakeWindows(files = {}, selected = { canceled: true }) {
  const ipcMain = new EventEmitter()
  const handlers = new Map()
  ipcMain.handle = (channel, handler) => handlers.set(channel, handler)
  const events = []
  const list = []
  function add(id) {
    const sender = new EventEmitter()
    const delegate = participant(events)
    sender.isDestroyed = () => false
    sender.reload = () => events.push('reload:' + id)
    sender.send = (channel, message) => {
      assert.equal(channel, 'restore:request')
      const ack = ok => ipcMain.emit('restore:ack', { sender }, { ...message, ok })
      void delegate(message).then(ok => {
        if (sender.withhold === message.phase) return
        if (sender.reject === message.phase) ok = false
        ack(ok)
        ack(ok) // 重复确认不能代替其他窗口
      }, () => ack(false))
    }
    list.push({ isDestroyed: () => false, webContents: sender })
    return sender
  }
  const owner = add('main')
  const peer = add('panel')
  const invoke = (name, sender, ...args) => handlers.get('restore:' + name)({ sender }, ...args)
  registerRestoreIpc({
    ipcMain, BrowserWindow: { getAllWindows: () => list, fromWebContents: () => list[0] },
    files, dialog: { showSaveDialog: async () => selected }, timeoutMs: 40
  })
  return { owner, peer, add, events, invoke }
}

test('IPC 只接受发起者及全体窗口的同轮确认，等待全部同步收尾再重载', async () => {
  const { invoke, events, owner, peer } = fakeWindows()
  const token = await invoke('prepare', owner, target)
  await assert.rejects(invoke('prepare', peer, target), /正在恢复/)
  await assert.rejects(invoke('check', peer, token), /不属于/)
  await assert.rejects(invoke('check', owner, 'wrong'), /失效/)
  assert.equal(await invoke('check', owner, token), true)
  await invoke('finish', owner, token, true)
  assert.equal(events.filter(e => e === 'resume:true').length, 2)
  assert.deepEqual(events.slice(-2), ['reload:main', 'reload:panel'])
})

test('IPC 无回应、否决及成员改变都禁止替换，已暂停窗口收到取消', async () => {
  for (const failure of ['withhold', 'reject', 'new']) {
    const { invoke, events, owner, peer, add } = fakeWindows()
    if (failure === 'new') {
      const token = await invoke('prepare', owner, target)
      add('new')
      await assert.rejects(invoke('check', owner, token), /窗口已变化/)
      await invoke('finish', owner, token, false)
    } else {
      peer[failure] = 'prepare'
      await assert.rejects(invoke('prepare', owner, target), /保存确认|未确认/)
    }
    assert.equal(events.filter(e => e === 'resume:false').length, 2)
    assert.equal(events.includes('discard'), false)
    assert.equal(events.some(e => e.startsWith('reload:')), false)
  }
})

test('发起窗口在其他窗口仍准备时重载，取消一次并释放所有窗口', async () => {
  const { invoke, events, owner, peer } = fakeWindows()
  peer.withhold = 'prepare'
  const request = invoke('prepare', owner, target)
  await new Promise(resolve => setImmediate(resolve))
  owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
  await assert.rejects(request, /重载/)
  assert.equal(events.filter(e => e === 'resume:false').length, 2)
})

test('IPC 发起窗口重载时释放其余窗口，旧确认不能推进下一次恢复', async () => {
  const { invoke, events, owner } = fakeWindows()
  const old = await invoke('prepare', owner, target)
  owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(events.filter(e => e === 'resume:false').length, 2)
  const next = await invoke('prepare', owner, target)
  await assert.rejects(invoke('check', owner, old), /失效/)
  await invoke('finish', owner, next, false)
})

test('IPC 另存仅允许新文件并核对全部字节，使用内存文件替身', async () => {
  const selected = { filePath: 'memory-only' }
  const buffers = new Map()
  const files = {
    async writeFile(path, bytes, options) {
      assert.equal(options.flag, 'wx')
      if (buffers.has(path)) throw new Error('存在同名文件')
      buffers.set(path, Buffer.from(bytes))
    },
    async readFile(path) { return buffers.get(path) }
  }
  const { invoke, owner } = fakeWindows(files, selected)
  const token = await invoke('prepare', owner, target)
  const save = () => invoke('save-copy', owner, token, '中文内容')
  assert.equal(await save(), true)
  await assert.rejects(save(), /新文件名/)
  selected.filePath = 'corrupted'
  files.readFile = async () => Buffer.from('不同内容')
  assert.equal(await save(), false)
  selected.canceled = true
  assert.equal(await save(), false)
  await invoke('finish', owner, token, false)
})

test('缺副本、缺少目标和事务后同步失败均有明确结果', async () => {
  const { repo, candidate, deps, storage } = await scenario()
  await assert.rejects(repo.replace(candidate.text), /副本/)
  await assert.rejects(restoreProtected({ ...candidate, target: '' }, deps), /目标作品库/)
  assert.equal(repo.writes.length, 0)
  const finish = deps.windows.finish
  deps.windows.finish = async (...args) => { await finish(...args); throw new Error('收尾异常') }
  await assert.rejects(restoreProtected(candidate, deps), /已替换.*请勿重复/)
  assert.ok(readRestoreSnapshot(storage))
  assert.equal(repo.rows.chapters[0].content, '新稿')
})
