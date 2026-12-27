// node --experimental-vm-modules tools/trash-sync-test.mjs
// 真实同步、清单和自动保存逻辑。各窗口独立 VM，仓储、事件总线、时钟与锁均在内存中。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import { nextTick, ref, watch } from 'vue'
import { beginReadingNavigation } from '../src/services/editor-mode.js'
import { changedKeys } from '../src/services/recycle-core.js'
import { trashLockConflict } from '../src/services/trash-guards.js'
import { checkpointLore, createLoreHistory, stepLoreHistory } from '../src/services/lore-core.js'

const tick = () => new Promise(resolve => setImmediate(resolve))
const clone = structuredClone

async function load(file, context, imports) {
  const source = readFileSync(new URL('../src/' + file, import.meta.url), 'utf8')
  const mod = new vm.SourceTextModule(source, { context, identifier: file })
  await mod.link(() => new vm.SyntheticModule(Object.keys(imports), function () {
    for (const key of Object.keys(imports)) this.setExport(key, imports[key])
  }, { context }))
  await mod.evaluate()
  return mod.namespace
}

function store() {
  const chapters = Array.from({ length: 9 }, (_, i) => ({
    id: 'c' + (i + 1), volumeId: 'v' + (1 + Math.floor(i / 3)), workId: 'book', content: '原稿'
  }))
  return {
    work: { id: 'book' }, selChapterId: 'c9', selVolumeId: 'v3', chapters,
    volumes: ['v1', 'v2', 'v3'].map(id => ({ id })),
    get liveChapters() { return this.chapters.filter(ch => !ch.deletedAt) },
    get activeChapter() { return this.liveChapters.find(ch => ch.id === this.selChapterId) },
    get liveVolumes() { return this.volumes.filter(v => !v.deletedAt) },
    loreHistories: { book: createLoreHistory(), other: createLoreHistory() },
    mubuRevision: 0, mubu: [], ensureMubuSet() {}
  }
}

function bus() {
  const listeners = new Set(), owners = new Map(), messages = []
  const locks = {
    async request(name, run) {
      const previous = owners.get(name)
      const hold = Promise.withResolvers()
      owners.set(name, hold.promise)
      await previous
      try { return await run() } finally {
        if (owners.get(name) === hold.promise) owners.delete(name)
        hold.resolve()
      }
    }
  }
  const native = {
    panelList: async () => ({ locks: [] }),
    appOnEvent(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    async appBroadcast(message) {
      messages.push(clone(message))
      if (!native.drop?.(message)) for (const fn of listeners) queueMicrotask(() => fn(clone(message)))
      return { ok: true }
    }
  }
  return { native, locks, messages, owners }
}

async function fixture(shared = bus(), panel = '') {
  const timers = new Map(), messages = [], rows = new Map()
  const work = store()
  const ui = { autosave: {}, prefsSave: {}, retryPrefs: async () => true }
  const window = Object.assign(new EventTarget(), {
    native: shared.native,
    $msg: { warning: text => messages.push(text), error: text => messages.push(text) }
  })
  const document = { body: { inert: false }, activeElement: { blur() {} } }
  const context = vm.createContext({
    window, document, Event, CustomEvent, URLSearchParams, crypto,
    navigator: { locks: shared.locks }, location: { search: panel ? '?panel=' + panel : '' },
    setTimeout(fn, ms) { const id = Symbol(); timers.set(id, { fn, ms }); return id },
    clearTimeout(id) { timers.delete(id) }, setInterval() {}
  })
  const expire = () => {
    for (const [id, timer] of [...timers]) {
      timers.delete(id)
      timer.fn()
    }
  }
  const trashRepo = { readChanges: async workId => ({ workId }) }
  const auto = await load('services/autosave.js', context, {
    nextTick, useUiStore: () => ui, librarySyncState: {}, trashRepo, SOURCE_TABLES: [], draftRecoveryRows: () => [],
    canReceiveSearchTarget: () => true, beginReadingNavigation, refreshSyncStatus: async () => {},
    mergeMemoryIntent: (_, it) => it, putRow: async (_, row) => { rows.set(row.id, clone(row)); return row },
    addRevision() {}, addWordLog() {}, markChapterStale() {},
    captureWritingPositions() {}, flushWritingPositions() {}, discardWritingPositions() {}
  })
  auto.startAutosave()
  window.__saveBarrier = auto.createSaveBarrier(work, () => true)
  const sync = await load('services/trash-sync.js', context, {
    autosave: auto.autosave, trashRepo, changedKeys, trashLockConflict
  })
  sync.installTrashSync(work)
  return { work, window, document, rows, ui, expire, messages, trashRepo, context, sync, autosave: auto.autosave }
}

test('退出后彻底删除只清除目标书的撤销和重做，重新打开时不能写回节点', async () => {
  const { work, sync } = await fixture()
  const nodes = [{ id: 'gone', workId: 'book' }]
  for (const history of Object.values(work.loreHistories)) {
    checkpointLore(history, nodes)
    checkpointLore(history, nodes)
    stepLoreHistory(history, nodes, 'undo')
  }
  work.work = null
  sync.mergeTrashChanges(work, { workId: 'book', saved: { mubu: nodes } })
  assert.equal(work.loreHistories.book.past.length, 1)
  sync.mergeTrashChanges(work, { workId: 'book', removed: { mubu: ['gone'] } })
  work.work = { id: 'book' }
  for (const direction of ['undo', 'redo']) {
    assert.equal(stepLoreHistory(work.loreHistories.book || createLoreHistory(), [], direction), null)
  }
  assert.equal(work.loreHistories.other.past.length, 1)
  assert.equal(work.loreHistories.other.future.length, 1)
  assert.equal(work.mubuRevision, 0)
})

test('主窗在另一本书时收到永久删除通知仍失效历史，软删除不影响历史', async () => {
  const shared = bus(), main = await fixture(shared), panel = await fixture(shared, 'settings:app:')
  main.work.work = { id: 'other' }
  panel.sync.publishTrash({ workId: 'book', saved: { mubu: [{ id: 'node', deletedAt: 42 }] } })
  await tick()
  assert.ok(main.work.loreHistories.book)
  panel.sync.publishTrash({ workId: 'book', removed: { mubu: ['node'] }, saved: { mubu: [{ id: 'detached' }] } })
  await tick()
  assert.equal(main.work.loreHistories.book, undefined)
  assert.ok(main.work.loreHistories.other)
  assert.equal(main.work.mubuRevision, 0)
})

test('第九章选中时删除末卷回退到第六章，首章回退到剩余首章，删空无选中', async () => {
  const { work, sync } = await fixture()
  const remove = from => sync.mergeTrashChanges(work, { workId: 'book', saved: {
    chapters: work.liveChapters.slice(from).map(ch => ({ id: ch.id, deletedAt: 10 })),
    volumes: work.liveVolumes.slice(from / 3).map(v => ({ id: v.id, deletedAt: 10 }))
  } })
  remove(6)
  assert.equal(work.selChapterId, 'c6')
  assert.equal(work.selVolumeId, 'v2')
  work.selChapterId = 'c1'
  sync.mergeTrashChanges(work, { workId: 'book', removed: { chapters: ['c1'] } })
  assert.equal(work.selChapterId, 'c2')
  remove(0)
  assert.equal(work.selChapterId, null)
  assert.equal(work.selVolumeId, null)
})

test('保存、事务、回读逐段暂停，主窗直到回读合并才可再编辑和整行保存', async () => {
  const shared = bus(), main = await fixture(shared), panel = await fixture(shared, 'settings:app:')
  const before = Promise.withResolvers(), transaction = Promise.withResolvers(), reading = Promise.withResolvers()
  const book = main.work, chapter = book.activeChapter
  chapter.content = '保存前的输入'
  main.autosave.mark('chapters', chapter)
  const flush = main.window.__flushNow
  main.window.__flushNow = async () => { await before.promise; return flush() }
  let writes = 0, reads = 0
  main.trashRepo.readChanges = async (workId, keys) => {
    reads++
    assert.equal(main.document.body.inert, true)
    assert.deepEqual(keys, { chapters: ['c9'] })
    await reading.promise
    return { workId, saved: { chapters: [clone(main.rows.get('c9'))] } }
  }
  const commit = panel.sync.withTrashWrite('book', 'volumes', async () => {
    writes++
    assert.equal(main.document.body.inert, true)
    const saved = main.rows.get('c9')
    assert.equal(saved.content, '保存前的输入')
    await transaction.promise
    saved.volumeId = 'v2'
    saved.sortOrder = 120
    return { workId: 'book', saved: { chapters: [saved] } }
  })
  await tick()
  assert.equal(writes, 0)
  assert.equal(main.document.body.inert, true)
  before.resolve()
  await tick()
  assert.equal(writes, 1)
  assert.equal(main.document.body.inert, true)
  assert.equal(reads, 0)
  main.expire()
  panel.expire()
  await tick()
  assert.equal(main.document.body.inert, true)
  await assert.rejects(main.sync.withTrashWrite('book', 'volumes', () => assert.fail('不能重入')), /保存/)
  transaction.resolve()
  await tick()
  assert.equal(reads, 1)
  assert.equal(chapter.volumeId, 'v3')
  assert.equal(main.document.body.inert, true)
  reading.resolve()
  await commit
  assert.equal(main.document.body.inert, false)
  assert.equal(chapter.volumeId, 'v2')
  assert.equal(book.selVolumeId, 'v2')
  chapter.content = '释放后的输入'
  main.autosave.mark('chapters', chapter)
  await main.autosave.flushStrict()
  assert.equal(main.rows.get('c9').volumeId, 'v2')
  assert.equal(main.rows.get('c9').sortOrder, 120)
  assert.equal(shared.owners.size, 0)
})

test('冲突再审与事务失败都释放主窗，不通知虚假的已提交变更', async () => {
  const shared = bus(), main = await fixture(shared), panel = await fixture(shared, 'settings:app:')
  const review = { review: { conflict: '归属变化' } }
  assert.equal(await panel.sync.withTrashWrite('book', 'volumes', async () => review), review)
  assert.equal(main.document.body.inert, false)
  await assert.rejects(panel.sync.withTrashWrite('book', 'mubu', async () => { throw Error('事务回退') }), /事务回退/)
  assert.equal(main.document.body.inert, false)
  assert.equal(shared.messages.some(m => m.kind === 'trash-changed'), false)
  assert.equal(shared.owners.size, 0)
})

test('主窗未就绪、保存失败、写入中、实体锁变化时禁止事务，保留其他持有者的屏障', async () => {
  const shared = bus(), main = await fixture(shared), panel = await fixture(shared, 'settings:app:')
  const refuse = () => assert.rejects(panel.sync.withTrashWrite('book', 'chapters', () => assert.fail('不应进入事务')),
    /主窗口|独立窗口/)
  const barrier = main.window.__saveBarrier
  delete main.window.__saveBarrier
  await refuse()
  main.window.__saveBarrier = barrier
  main.ui.retryPrefs = async () => false
  await refuse()
  assert.equal(main.document.body.inert, false)
  main.ui.retryPrefs = async () => true
  main.work.aiApplying = true
  await refuse()
  assert.equal(main.document.body.inert, false)
  main.work.aiApplying = false
  assert.equal(await barrier('prepare', 'external', 'close'), true)
  await refuse()
  assert.equal(main.document.body.inert, true)
  await barrier('resume', 'external', 'close')
  let checks = 0
  shared.native.panelList = async () => ({ locks: ++checks > 1 ? ['book:chapter:c3'] : [] })
  await refuse()
  assert.equal(main.document.body.inert, false)
})

test('保存应答超时后不能迟到放行或解除下一请求的屏障', async () => {
  const shared = bus(), main = await fixture(shared), panel = await fixture(shared, 'settings:app:')
  const late = Promise.withResolvers(), transaction = Promise.withResolvers()
  const flush = main.window.__flushNow
  main.window.__flushNow = () => late.promise
  const rejected = assert.rejects(panel.sync.withTrashWrite('book', 'mubu', () => assert.fail('不应进入事务')), /主窗口/)
  await tick()
  assert.equal(main.document.body.inert, true)
  panel.expire()
  await rejected
  await tick()
  assert.equal(main.document.body.inert, false)
  main.window.__flushNow = flush
  const second = panel.sync.withTrashWrite('book', 'volumes', () => transaction.promise)
  await tick()
  const old = shared.messages.find(m => m.kind === 'trash-prepare')
  late.resolve(await flush())
  await shared.native.appBroadcast({ kind: 'trash-cancel', data: old.data })
  await tick()
  assert.equal(main.document.body.inert, true)
  transaction.resolve({ review: {} })
  await second
  assert.equal(main.document.body.inert, false)
})

test('事务已提交但变更消息丢失，发起窗放锁后主窗仍回读，再允许保存', async () => {
  const shared = bus(), main = await fixture(shared), panel = await fixture(shared, 'settings:app:')
  shared.native.drop = message => message.kind === 'trash-changed'
  const result = { workId: 'book', saved: { chapters: [{ id: 'c9', volumeId: 'v1' }] } }
  main.trashRepo.readChanges = async (_, keys) => {
    assert.equal(main.document.body.inert, true)
    assert.ok(keys.chapters.includes('c9'))
    return result
  }
  const commit = panel.sync.withTrashWrite('book', 'volumes', () => result)
  await tick()
  assert.equal(main.document.body.inert, true)
  panel.expire()
  assert.equal(await commit, result)
  await tick()
  assert.equal(main.document.body.inert, false)
  assert.equal(main.work.activeChapter.volumeId, 'v1')
  assert.equal(panel.messages.length, 1)
})

test('清单打开时合并多次通知，取消后重读列表与数量且旧请求不能覆盖', async () => {
  const { context, work, window } = await fixture()
  const old = Promise.withResolvers(), slow = Promise.withResolvers()
  let calls = 0
  const current = { rows: [{ id: 'new' }], counts: { all: 1, chapters: 1 } }
  work.previewRestore = () => slow.promise
  const { useTrashReview } = await load('composables/useTrashReview.js', context, {
    ref, watch, onBeforeUnmount() {}, useWorkStore: () => work,
    loadTrash: () => ++calls === 1 ? old.promise : current,
    restoreTrashRow: async () => ({ conflict: '已变更' })
  })
  const model = useTrashReview(() => assert.fail('未实际恢复'))
  const initial = model.reload()
  const opening = model.start({ table: 'chapters', raw: {} })
  window.dispatchEvent(new Event('trash-changed'))
  slow.resolve({ choices: [{ checked: false }] })
  await opening
  model.check(model.review.value.plan.choices[0], true)
  window.dispatchEvent(new Event('trash-changed'))
  assert.equal(model.review.value.plan.choices[0].checked, true)
  await model.confirm()
  assert.equal(model.review.value.plan.conflict, '已变更')
  assert.equal(calls, 1)
  model.cancel()
  await tick()
  assert.equal(calls, 2)
  old.resolve({ rows: [], counts: { all: 0 } })
  await initial
  assert.deepEqual(model.rows.value, current.rows)
  assert.deepEqual(model.counts.value, current.counts)
  model.cancel()
  await tick()
  assert.equal(calls, 2)
})
