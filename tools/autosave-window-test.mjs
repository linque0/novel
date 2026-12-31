// node --experimental-vm-modules tools/autosave-window-test.mjs
// 只装载被测源码，所有仓储、窗口、IPC 和计时器均在内存中实现。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { EventEmitter } from 'node:events'
import { reactive, watch, nextTick } from 'vue'
import panelLocks from '../electron/panel-locks.cjs'
import { beginSearchHandoff, canReceiveSearchTarget } from '../src/services/search-handoff.js'
import * as editorMode from '../src/services/editor-mode.js'
import { resolveWritingChapter } from '../src/services/writing-position-core.js'

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
const chapter = (id, content) => ({ workId: 'book', id, content })
const tick = () => new Promise(resolve => setImmediate(resolve))
function clock() {
  let id = 0
  const timers = new Map()
  return {
    setTimeout(fn, ms) { timers.set(++id, { fn, ms }); return id },
    clearTimeout(key) { timers.delete(key) },
    fire(ms) {
      for (const [key, timer] of [...timers]) {
        if (timer.ms !== ms) continue
        timers.delete(key)
        timer.fn()
      }
    }
  }
}

async function fixture() {
  const time = clock()
  const ui = { autosave: { saving: false, pending: 0 }, prefsSave: { pending: false }, retryPrefs: async () => true }
  const sync = { enabled: false, pending: 0, conflicts: 0, error: '' }
  const records = new Map(), attempts = [], events = new EventTarget()
  const messages = []
  const $msg = Object.fromEntries(['success', 'info', 'error'].map(type => [type, value => messages.push([type, value])]))
  const window = Object.assign(events, { native: {}, __ns: {}, $msg })
  const document = { body: { inert: false }, activeElement: { blur() {} } }
  const context = vm.createContext({
    ...time, setInterval() {}, document, window, crypto, Event, CustomEvent, console: { error() {}, warn() {} }
  })
  const io = { before: async () => {}, position: async () => {} }
  const imports = {
    ...editorMode,
    useUiStore: () => ui, librarySyncState: sync, nextTick, draftRecoveryRows: () => io.drafts || [],
    canReceiveSearchTarget, refreshSyncStatus: async () => io.readQueue?.(sync),
    trashRepo: {
      async readChanges(workId, { chapters: [id] }) {
        const row = io.read ? await io.read(id) : records.get(id)
        return { saved: { chapters: row?.workId === workId ? [structuredClone(row)] : [] } }
      }
    },
    async putRow(table, row) {
      attempts.push(row.id)
      await io.before(row)
      records.set(row.id, structuredClone(row))
      return row
    },
    addRevision: async (...args) => io.snapshot?.(...args), addWordLog: async () => {},
    markChapterStale() {}, SOURCE_TABLES: ['chapters'],
    captureWritingPositions() {}, flushWritingPositions() { return io.position() }, discardWritingPositions() {},
    mergeMemoryIntent: (a, b = {}) => ({ ...a, ...b, memoryIntent: b.memoryIntent || a?.memoryIntent })
  }
  const mod = new vm.SourceTextModule(source('src/services/autosave.js'), { context })
  await mod.link(() => new vm.SyntheticModule(Object.keys(imports), function () {
    for (const [key, value] of Object.entries(imports)) this.setExport(key, value)
  }, { context }))
  await mod.evaluate()
  mod.namespace.startAutosave()
  const work = workFixture()
  window.__saveBarrier = mod.namespace.createSaveBarrier(work, () => true)
  return { ...mod.namespace, ui, sync, time, window, document, work, io, attempts, records, messages }
}

{
  const { autosave, io, records, attempts } = await fixture()
  io.snapshot = () => { throw Error('模拟历史写入失败') }
  autosave.mark('chapters', chapter('a', '最后一句'))
  await assert.rejects(autosave.flushStrict(), /快照/)
  assert.equal(records.get('a').content, '最后一句')
  autosave.mark('chapters', chapter('a', '继续写的新句'))
  autosave.mark('chapters', chapter('b', '另一个章节'))
  await assert.rejects(autosave.flushStrict(), /快照/)
  assert.equal(records.get('a').content, '继续写的新句')
  assert.equal(records.get('b').content, '另一个章节')
  const items = []
  io.snapshot = (...args) => items.push(args)
  await autosave.flushStrict()
  assert.equal(items[0][2], '最后一句')
  assert.equal(items[1][2], '另一个章节')
  assert.deepEqual(attempts, ['a', 'a', 'b'])
}

{
  const { autosave, io, records, attempts } = await fixture()
  io.before = async row => { if (row.id === 'b') throw Error('拒绝写入') }
  autosave.mark('chapters', chapter('a', '已提交'))
  autosave.mark('chapters', chapter('b', '原稿'))
  autosave.mark('chapters', chapter('c', '尚未写入'))
  const result = await autosave.flushAll()
  assert.equal(autosave.hasPending('chapters', 'a'), false, '成功行不应随失败行重新入队')
  assert.equal(result.ok, false)
  assert.deepEqual([...result.pending], ['chapters:b', 'chapters:c'])
  assert.equal(autosave.state, 'error')
  io.before = async () => {}
  await autosave.flushStrict()
  assert.equal(records.get('b').content, '原稿')
  assert.deepEqual(attempts, ['a', 'b', 'b', 'c'])
}

{
  const { autosave, records, io, attempts, messages, time } = await fixture()
  const slow = Promise.withResolvers()
  io.before = () => slow.promise
  autosave.mark('chapters', chapter('a', '第一句'))
  assert.equal(autosave.state, 'dirty')
  const first = autosave.saveNow()
  const joined = autosave.flushAll()
  await tick()
  assert.equal(autosave.state, 'saving')
  assert.deepEqual(attempts, ['a'])
  assert.deepEqual(messages, [])
  autosave.mark('chapters', chapter('a', '最后一句'))
  assert.equal(autosave.recoveryRows()[0].row.content, '最后一句')
  slow.resolve()
  const result = await first
  assert.equal(result.ok, false)
  assert.equal(await joined, result)
  assert.notEqual(result.version, result.completedVersion)
  assert.equal(autosave.state, 'dirty')
  assert.equal(messages.some(([type]) => type === 'success'), false)
  time.fire(1000)
  await tick()
  assert.equal(records.get('a').content, '最后一句')
  assert.equal(autosave.state, 'saved')
  assert.equal(autosave.isCurrent(result), false)
}

{
  const { autosave, io, records, attempts } = await fixture()
  const slow = Promise.withResolvers()
  io.before = () => slow.promise
  autosave.mark('chapters', chapter('a', '旧版本'))
  const saving = autosave.flushAll()
  await tick()
  autosave.mark('chapters', chapter('a', '新版本'))
  const again = autosave.flushStrict()
  slow.resolve()
  assert.equal((await saving).ok, false)
  assert.ok(autosave.isCurrent(await again))
  assert.deepEqual(attempts, ['a', 'a'])
  assert.equal(records.get('a').content, '新版本')
}

{
  const { autosave, io, records, messages } = await fixture()
  const slow = Promise.withResolvers()
  io.before = () => slow.promise
  autosave.mark('chapters', chapter('a', '旧稿'))
  const saving = autosave.saveNow()
  await tick()
  autosave.mark('chapters', chapter('a', '新稿'))
  slow.reject(Error('拒绝写入'))
  assert.equal((await saving).ok, false)
  assert.deepEqual(messages, [['error', '拒绝写入']])
  assert.equal(autosave.recoveryRows()[0].row.content, '新稿')
  io.drafts = [{ table: 'snippets', row: { id:'draft', content:'未存灵感' } }]
  const copy = JSON.parse(autosave.draftCopy(workFixture()))
  assert.equal(copy.rows[1].row.content, '未存灵感')
  assert.equal(copy.rows[0].row.content, '新稿')
  assert.equal(autosave.state, 'error', '另存不能伪造本机成功')
  assert.ok(autosave.hasPending('chapters', 'a'))
  io.before = async () => {}
  await autosave.saveNow()
  assert.equal(records.get('a').content, '新稿')
  assert.deepEqual(messages.at(-1), ['success', '已保存'])
}

{
  const { autosave, registerFlushHook, io, ui, sync, window, messages } = await fixture()
  const slow = Promise.withResolvers()
  const off = registerFlushHook(() => slow.promise)
  const fail = registerFlushHook(async () => false)
  const request = autosave.flushStrict()
  await tick()
  assert.equal(ui.autosave.saving, true)
  slow.resolve()
  await assert.rejects(request, /草稿/)
  off()
  fail()
  io.position = async () => { throw Error('位置保存失败') }
  await assert.rejects(autosave.flushStrict(), /位置保存失败/)
  io.position = async () => {}
  const rejected = registerFlushHook(async () => { throw Error('草稿写入失败') })
  await assert.rejects(autosave.flushStrict(), /草稿写入失败/)
  rejected()
  sync.pending = 2
  await autosave.flushStrict()
  assert.equal(autosave.state, 'saved')
  sync.enabled = true
  sync.pending = 0
  io.readQueue = async state => { state.pending = 2 }
  await autosave.saveNow()
  assert.equal(autosave.state, 'local')
  assert.deepEqual(messages.at(-1), ['info', '已存到本机，作品库待同步'])
  sync.pending = 0
  sync.error = '离线'
  assert.equal(autosave.state, 'local')
  sync.error = ''
  sync.conflicts = 1
  assert.equal(autosave.state, 'local')
  let opened = 0
  window.addEventListener('library-conflicts-open', () => opened++)
  autosave.openConflicts()
  assert.equal(opened, 1)
  sync.conflicts = 0
  assert.equal(autosave.state, 'saved')
}

{
  const { autosave, window, records, time, attempts } = await fixture()
  window.dispatchEvent(new Event('compositionstart'))
  autosave.mark('chapters', chapter('a', '输入中'))
  await assert.rejects(autosave.flushStrict(), /组字/)
  window.dispatchEvent(new Event('compositionend'))
  await assert.rejects(autosave.flushStrict(), /组字/)
  assert.deepEqual(attempts, [])
  autosave.mark('chapters', chapter('a', '完成组字'))
  time.fire(0)
  await autosave.flushStrict()
  assert.equal(records.get('a').content, '完成组字')
}

function workFixture() {
  return reactive({
    work: { id: 'book' }, loaded: true, prevCounts: new Map(), selChapterId: 'a', selVolumeId: 'v1',
    liveChapters: [{ id: 'a', volumeId: 'v1' }, { id: 'b', volumeId: 'v2' }],
    get activeChapter() { return this.liveChapters.find(ch => ch.id === this.selChapterId) }
  })
}

{
  const { autosave, chapterSaveGuard, io, records } = await fixture()
  const work = workFixture()
  const unwatch = watch(() => work.selChapterId, chapterSaveGuard(work), { flush: 'sync' })
  const seen = []
  watch(() => work.selChapterId, id => seen.push(id))
  const slow = Promise.withResolvers()
  io.before = () => slow.promise
  autosave.mark('chapters', chapter('a', '待存正文'))
  work.selChapterId = 'b'
  work.selVolumeId = 'v2'
  await tick()
  assert.equal(work.selChapterId, 'a')
  slow.reject(Error('保存失败'))
  await tick()
  assert.equal(work.selVolumeId, 'v1')
  assert.deepEqual(seen, [])
  io.before = async () => {}
  work.selChapterId = 'b'
  await tick()
  assert.equal(records.get('a').content, '待存正文')
  assert.deepEqual(seen, ['b'])
  unwatch()
}

for (const field of ['selCharacterId', 'selSnippetId']) {
  const { panelSelectionGuard, work } = await fixture()
  work[field] = 'old'
  const first = Promise.withResolvers()
  const guard = panelSelectionGuard(work, field, id => id === 'b' ? first.promise : { ok: true })
  const stop = watch(() => work[field], guard, { flush: 'sync' })
  work[field] = 'b'
  assert.equal(work[field], 'old')
  first.resolve({ ok: false })
  await tick()
  assert.equal(work[field], 'old')
  work[field] = 'c'
  await tick()
  assert.equal(work[field], 'c')
  stop()
}

// 用实际的关窗/移交处理器与保存服务通信，不导入 Electron 或启动任何渲染页面。
async function windowsFixture() {
  const main = await fixture(), panel = await fixture(), time = clock()
  panel.io.read = id => main.records.get(id) || panel.records.get(id)
  const handlers = new Map(), live = new Set()
  const app = Object.assign(new EventEmitter(), { getPath: () => 'mock' })
  class BrowserWindow extends EventEmitter {
    static getAllWindows() { return [...live] }
    static fromWebContents(contents) { return [...live].find(w => w.webContents === contents) }
    constructor() {
      super()
      this.renderer = live.size ? panel : main
      this.webContents = Object.assign(new EventEmitter(), {
        setWindowOpenHandler() {}, send() {},
        executeJavaScript: script => vm.runInNewContext(script, { window: this.renderer.window })
      })
      live.add(this)
    }
    isDestroyed() { return !live.has(this) }
    setMenuBarVisibility() {}
    getBounds() { return { x: 0, y: 0, width: 900, height: 700 } }
    loadURL() {}
    close() {
      let prevented = false
      this.emit('close', { preventDefault() { prevented = true } })
      if (!prevented) {
        assert.ok(live.delete(this), '不得重复关闭')
        this.emit('closed')
      }
    }
  }
  const mocks = {
    electron: {
      app, BrowserWindow, ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
      autoUpdater: new EventEmitter(),
      screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) }
    },
    fs: { readFileSync: () => '{}', writeFileSync() {} },
    path: { join: (...args) => args.join('/') },
    './panel-locks.cjs': panelLocks, './window-icon.cjs': { windowIconPath: () => '' },
    './window-chrome.cjs': { overlayWindowOptions: () => ({}), attachWindowChrome() {} }
  }
  const module = { exports: {} }
  vm.runInNewContext(source('electron/panels.js'), {
    ...time, module, __dirname: 'mock', process: { env: {}, argv: [] },
    require(name) { assert.ok(Object.hasOwn(mocks, name), name); return mocks[name] }
  })
  const panels = module.exports
  panels.init()
  const host = new BrowserWindow()
  panels.setMainWindow(host)
  const spec = { type: 'chapter', workId: 'book', entityId: 'a' }
  function open() { return handlers.get('panel:open')({ sender: host.webContents }, spec) }
  function locks() { return [...handlers.get('panel:list')().locks] }
  function move(id) {
    return handlers.get('panel:set-entity')({ sender: [...live][1].webContents }, id)
  }
  const saveForBackup = () => handlers.get('backup:flush')({ sender: host.webContents })
  return { main, panel, host, live, open, move, locks, time, app, panels, saveForBackup }
}

{
  const { saveForBackup, open, main, panel } = await windowsFixture()
  assert.ok((await open()).ok)
  panel.autosave.mark('chapters', chapter('a', '备份前刚输入'))
  main.autosave.mark('chapters', chapter('b', '主窗口'))
  panel.io.before = async () => { throw Error('拒写') }
  assert.equal((await saveForBackup()).ok, false)
  panel.io.before = async () => {}
  assert.ok((await saveForBackup()).ok)
  assert.equal(panel.records.get('a').content, '备份前刚输入')
  assert.equal(main.records.get('b').content, '主窗口')
  assert.equal(panel.document.body.inert, false)
}

{
  const { main, host, live, open, locks } = await windowsFixture()
  main.window.dispatchEvent(new Event('compositionstart'))
  host.close()
  await tick()
  assert.equal(live.size, 1)
  assert.equal(main.document.body.inert, false)
  assert.equal((await open()).ok, false)
  assert.deepEqual(locks(), [])
  main.window.dispatchEvent(new Event('compositionend'))
  main.time.fire(0)
  main.document.activeElement.blur = () => main.autosave.mark('chapters', chapter('a', '失焦提交'))
  main.sync.enabled = true
  main.sync.pending = 1
  host.close()
  await tick()
  assert.equal(main.records.get('a').content, '失焦提交')
  assert.equal(live.size, 0)
}

{
  const { main, panel, host, live, open, locks, time } = await windowsFixture()
  assert.ok((await open()).ok)
  const slow = Promise.withResolvers()
  panel.io.before = () => slow.promise
  panel.autosave.mark('chapters', chapter('a', '独立窗最后一句'))
  main.autosave.mark('chapters', chapter('b', '主窗最后一句'))
  host.close()
  host.close()
  await tick()
  time.fire(1500)
  await tick()
  assert.equal(live.size, 2)
  assert.equal(main.document.body.inert, true)
  assert.equal(panel.document.body.inert, true)
  assert.deepEqual(locks(), ['book:chapter:a'])
  assert.equal((await open()).ok, false)
  slow.resolve()
  await tick()
  assert.equal(live.size, 0)
  assert.deepEqual(locks(), [])
  assert.equal(main.records.get('b').content, '主窗最后一句')
  assert.equal(panel.records.get('a').content, '独立窗最后一句')
}

{
  const { main, panel, host, live, open, locks, move } = await windowsFixture()
  main.autosave.mark('chapters', chapter('a', '未保存'))
  main.io.before = async () => { throw Error('本机拒写') }
  assert.equal((await open()).ok, false)
  assert.equal(main.document.body.inert, false)
  assert.deepEqual(locks(), [])
  main.io.before = async () => {}
  await open()
  panel.autosave.mark('chapters', chapter('a', '独立窗原稿'))
  panel.io.before = async () => { throw Error('拒绝写入') }
  assert.equal((await move('b')).ok, false)
  host.close()
  await tick()
  assert.equal(live.size, 2)
  assert.equal(main.document.body.inert, false)
  assert.equal(panel.document.body.inert, false)
  assert.equal(panel.autosave.recoveryRows()[0].row.content, '独立窗原稿')
  assert.deepEqual(locks(), ['book:chapter:a'])
  const detached = [...live][1]
  detached.close()
  await tick()
  assert.equal(live.size, 2)
  assert.deepEqual(locks(), ['book:chapter:a'])
  panel.io.before = async () => {}
  assert.equal((await move('b')).ok, false, '目标章回读失败时必须保留原锁')
  assert.deepEqual(locks(), ['book:chapter:a'])
  main.autosave.mark('chapters', chapter('b', '主窗移交前的最后一句'))
  assert.ok((await move('b')).ok)
  assert.equal(panel.work.liveChapters[1].content, '主窗移交前的最后一句')
  assert.equal(panel.records.get('a').content, '独立窗原稿')
  assert.deepEqual(locks(), ['book:chapter:b'])
  detached.close()
  await tick()
  assert.equal(live.size, 1)
  assert.deepEqual(locks(), [])
}

{
  const { main, panel, host, live, open, locks, time } = await windowsFixture()
  await open()
  const slow = Promise.withResolvers()
  panel.io.before = () => slow.promise
  panel.autosave.mark('chapters', chapter('a', '超时前'))
  host.close()
  await tick()
  time.fire(15000)
  await tick()
  assert.equal(live.size, 2)
  assert.deepEqual(locks(), ['book:chapter:a'])
  assert.equal(main.document.body.inert, false)
  assert.equal(panel.document.body.inert, false)
  assert.match(panel.ui.autosave.notice, /超时/)
  panel.autosave.mark('chapters', chapter('a', '超时后'))
  slow.resolve()
  await tick()
  assert.equal(live.size, 2, '迟到的旧确认不得关闭窗口')
  host.close()
  await tick()
  assert.equal(live.size, 0)
  assert.equal(panel.records.get('a').content, '超时后')
}

{
  const { main, panel, host, live, open, locks } = await windowsFixture()
  await open()
  const slow = Promise.withResolvers()
  panel.io.before = () => slow.promise
  panel.autosave.mark('chapters', chapter('a', '慢写入'))
  host.close()
  await tick()
  main.autosave.mark('chapters', chapter('b', '主窗已确认后又有输入'))
  slow.resolve()
  await tick()
  assert.equal(live.size, 2)
  assert.deepEqual(locks(), ['book:chapter:a'])
  assert.equal(main.document.body.inert, false)
  assert.equal(panel.document.body.inert, false)
  assert.ok(main.autosave.hasPending('chapters', 'b'))
  host.close()
  await tick()
  assert.equal(live.size, 0)
  assert.equal(main.records.get('b').content, '主窗已确认后又有输入')
}

{
  const { autosave, attempts, messages, records, io } = await fixture()
  const slow = Promise.withResolvers()
  io.before = () => slow.promise
  autosave.mark('chapters', chapter('a', '连续手动保存'))
  const all = [autosave.saveNow(), autosave.saveNow(), autosave.saveNow()]
  await tick()
  assert.deepEqual(messages, [])
  slow.resolve()
  await Promise.all(all)
  assert.deepEqual(attempts, ['a'])
  assert.deepEqual(messages, [['success', '已保存']])
  assert.equal(records.get('a').content, '连续手动保存')
}

{
  const { main, panel, live, host, open, locks, app } = await windowsFixture()
  await open()
  const barrier = panel.window.__saveBarrier
  panel.window.__saveBarrier = undefined
  host.close()
  await tick()
  assert.equal(live.size, 2, '缺少确认接口不能放行')
  assert.equal(main.document.body.inert, false)
  panel.window.__saveBarrier = barrier
  panel.ui.retryPrefs = async () => false
  let prevented = false
  app.emit('before-quit', { preventDefault() { prevented = true } })
  await tick()
  assert.ok(prevented)
  assert.equal(live.size, 2)
  assert.equal(main.document.body.inert, false)
  assert.equal(panel.document.body.inert, false)
  assert.deepEqual(locks(), ['book:chapter:a'])
  panel.ui.retryPrefs = async () => true
  app.emit('before-quit', { preventDefault() {} })
  await tick()
  assert.equal(live.size, 0)
}

{
  // 只取已核查的 closeWork 动作，不初始化 Pinia、应用模块或任何存储。
  const { autosave, work, io, ui, document, records } = await fixture()
  const action = source('src/stores/work.js').match(/async closeWork\(\) \{[\s\S]*?^    \},/m)
  assert.ok(action)
  const calls = []
  ui.chapterSearch = { active: true, chapterId: 'a' }
  ui.clearChapterSearch = () => { ui.chapterSearch = { active: false, chapterId: null } }
  const { closeWork } = vm.runInNewContext('({' + action[0] + '})', {
    endEditing: () => calls.push('end'),
    urlCache: { clear: () => calls.push('release-images') },
    autosave, document, useUiStore: () => ui,
    useAiStore: () => ({ switchWork: () => calls.push('leave') }),
    useShelfStore: () => ({ refresh: async () => calls.push('refresh') })
  })
  work.$reset = () => calls.push('reset')
  autosave.mark('chapters', chapter('a', '离开前输入'))
  io.before = async () => { throw Error('写入失败') }
  assert.equal(await closeWork.call(work), false)
  assert.equal(ui.chapterSearch.active, true, '未能离开作品，检索仍应有效')
  assert.deepEqual(calls, [])
  const slow = Promise.withResolvers()
  io.before = () => slow.promise
  const leaving = closeWork.call(work)
  await tick()
  autosave.mark('chapters', chapter('a', '离开时追加'))
  slow.resolve()
  assert.equal(await leaving, false)
  assert.deepEqual(calls, [])
  await closeWork.call(work)
  assert.equal(records.get('a').content, '离开时追加')
  assert.deepEqual(calls, ['leave', 'end', 'release-images', 'reset', 'refresh'])
  assert.equal(ui.view, 'shelf')
  assert.equal(ui.chapterSearch.active, false, '从其他模块回书架时也要清理章内检索')
}

{
  const { main, panel, open, move, locks } = await windowsFixture()
  await open()
  const work = panel.work
  const unwatch = watch(() => work.selChapterId, panel.chapterSaveGuard(work, move), { flush: 'sync' })
  main.autosave.mark('chapters', chapter('b', '移交写入'))
  main.io.before = async () => { throw Error('移交被拒') }
  work.selChapterId = 'b'
  await tick()
  assert.equal(work.selChapterId, 'a')
  assert.deepEqual(locks(), ['book:chapter:a'])
  main.io.before = async () => {}
  work.selChapterId = 'b'
  await tick()
  assert.equal(work.selChapterId, 'b')
  assert.equal(work.activeChapter.content, '移交写入')
  assert.deepEqual(locks(), ['book:chapter:b'])
  unwatch()
}

// 只执行 open 动作。检索遗留的章节与续写位置相同，也应先清除检索再选章。
{
  const { ui, autosave } = await fixture()
  const action = source('src/stores/work.js').match(/async open\(workId,[\s\S]*?^    \},/m)
  assert.ok(action)
  const ch = { id: 'a', workId: 'book', volumeId: 'v1' }
  const position = { chapterId: 'a', selection: { from: 21, to: 21 } }
  let released = 0
  const table = { where: () => ({ equals: () => ({ toArray: async () => [] }) }) }
  ui.chapterSearch = { active: true, chapterId: 'a' }
  ui.clearChapterSearch = () => { ui.chapterSearch = { active: false, chapterId: null } }
  const { open } = vm.runInNewContext('({' + action[0] + '})', {
    autosave, beginEditing() {}, endEditing() {}, installWordLogHook() {},
    urlCache: { clear: () => released++ },
    useAiStore: () => ({ switchWork() {} }), useUiStore: () => ui,
    useShelfStore: () => ({ recordOpen() {} }), queueProjection: async () => {},
    repo: { loadWorkBundle: async (id, options) => {
      assert.equal(options.forOpen, true)
      if (id === 'missing') throw Error('未能载入')
      return { work: { id }, chapters: [ch], volumes: [{ id: 'v1' }] }
    } },
    db: { mubu: table, annotations: table, bookmarks: table, olnodes: table },
    readOutlineBundle: async () => ({ olnodes: [], olBoard: null, olBoardReadOnly: false }),
    readWritingPosition: async () => position, resolveWritingChapter
  })
  const work = {
    work: { id: 'previous' },
    liveChapters: [ch], liveVolumes: [{ id: 'v1' }],
    migrateMubu() {}, migrateOlnodes() {}, loadCanvasPrefs() {}, loadOlTypes() {},
    loadOlTagColors() {}, loadWordGoal() {}, loadMubuTagMeta() {}, loadMubuSet() {}, ensureMubuSet() {},
    set selChapterId(id) { assert.equal(id, 'a'); assert.equal(ui.chapterSearch.active, false) }
  }
  await assert.rejects(open.call(work, 'missing'), /未能载入/)
  assert.equal(released, 0)
  assert.equal(ui.chapterSearch.active, true)
  await open.call(work, 'book')
  assert.equal(released, 1)
  assert.deepEqual(work.writingRestore, position)
}

function readingFixture(renderer, transfer) {
  const { work, ui, chapterSaveGuard } = renderer
  work.tab = 'chapters'
  const seen = []
  watch(() => work.selChapterId, chapterSaveGuard(work, transfer), { flush: 'sync' })
  watch(() => work.selChapterId, id => {
    editorMode.finishReadingReturn(ui, work)
    seen.push([id, editorMode.editorMode(ui)])
  })
  editorMode.switchEditorMode(ui, work, 'read')
  return seen
}

for (const detached of [false, true]) {
  const { main, panel, open, move, locks } = await windowsFixture()
  if (detached) assert.ok((await open()).ok)
  const renderer = detached ? panel : main
  const { work, ui, autosave, io } = renderer
  const transfers = []
  const seen = readingFixture(renderer, detached ? id => { transfers.push(id); return move(id) } : null)
  const slow = Promise.withResolvers()
  io.before = () => slow.promise
  autosave.mark('chapters', chapter('a', '退出前的原句'))
  const saving = autosave.flushStrict()
  await tick()
  work.selChapterId = 'b'
  work.selVolumeId = 'v2'
  assert.equal(work.selChapterId, 'a')
  editorMode.switchEditorMode(ui, work, 'edit')
  slow.resolve()
  await saving
  await tick()
  assert.equal(work.selChapterId, 'a', '保存完成不能把已经退出阅读的窗口带到 B')
  assert.equal(work.selVolumeId, 'v1')
  assert.equal(editorMode.editorMode(ui), 'edit')
  assert.deepEqual(seen, [])
  assert.deepEqual(transfers, [])
  assert.deepEqual(locks(), detached ? ['book:chapter:a'] : [])
  assert.equal(renderer.records.get('a').content, '退出前的原句')
}

for (const denyReturn of [false, true]) {
  const { panel, open, move, locks } = await windowsFixture()
  assert.ok((await open()).ok)
  const slow = Promise.withResolvers()
  panel.io.read = id => id === 'b' ? slow.promise : denyReturn ? null : chapter('a', '原句')
  const seen = readingFixture(panel, move)
  const { work, ui } = panel
  work.selChapterId = 'b'
  await tick()
  assert.equal(panel.document.body.inert, true, '等待移交期间')
  editorMode.switchEditorMode(ui, work, 'focus')
  assert.equal(editorMode.editorMode(ui), 'read')
  slow.resolve(chapter('b', '阅读目标'))
  await tick()
  assert.deepEqual(seen[0], ['b', 'read'])
  assert.equal(editorMode.editorMode(ui), denyReturn ? 'read' : 'focus')
  assert.equal(work.selChapterId, denyReturn ? 'b' : 'a')
  assert.deepEqual(locks(), ['book:chapter:' + work.selChapterId])
  assert.equal(panel.document.body.inert, false)
}

{
  const { panel, open, move, locks } = await windowsFixture()
  assert.ok((await open()).ok)
  const current = beginSearchHandoff({ workId:'book', type:'chapters', kind:'chapter', id:'b', query:'原来匹配' }, () => true)
  try {
    panel.io.read = async id => chapter(id, '已经改写')
    assert.equal((await move('b')).ok, false)
    assert.equal(current.rejected, true)
    assert.equal(panel.work.selChapterId, 'a')
    assert.deepEqual(locks(), ['book:chapter:a'])
  } finally { current.release() }
}

console.log('autosave-window: PASS')
