// node --test tools/shallow-reference-test.mjs
// 只用内存行。混合模块只取指定函数，隔离掉数据库、窗口、网络、密钥及模型调用。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { babelParse, parse } from '@vue/compiler-sfc'
import { computed, effectScope, nextTick, reactive, ref, shallowRef, toRaw, watch } from 'vue'
import { chapterHash, plainChapter, rowHash } from '../src/services/project/text.js'
import { orderedChapters, SOURCE_TABLES, sourceManifest } from '../src/services/project/normalize.js'
import { materialBudget } from '../src/services/ai/material-budget.js'
import { buildRetrievalRequest } from '../src/services/ai/retrieval-policy.js'
import { compilePreset, copy, defaultPreset, fingerprint } from '../src/services/ai/presets.js'
import {
  asksForWholeBook, editorSelection, freezeDiscussion, hasSelection, prepareDiscussion, referenceMaterial,
  referenceOptions, resolveDiscussion,
} from '../src/services/ai/shallow-reference.js'

function source(path) {
  const text = readFileSync(new URL('../src/' + path, import.meta.url), 'utf8')
  return path.endsWith('.vue') ? parse(text).descriptor.scriptSetup.content : text
}
function functions(path, names, env) {
  const text = source(path)
  const body = babelParse(text, { sourceType: 'module' }).program.body.map(node => node.declaration || node)
  const code = names.map(name => {
    const node = body.find(n => n.type === 'FunctionDeclaration' && n.id.name === name)
    assert.ok(node, path + ' 缺少 ' + name)
    return text.slice(node.start, node.end)
  })
  return runInNewContext(code.join('\n') + '\n;({' + names.join(',') + '})', env)
}

const { freezeContext, assembleSlots, scopedHistory } = functions('services/ai/novel-context.js',
  ['freezeContext', 'assembleSlots', 'scopedHistory'], {
    asksForWholeBook, freezeDiscussion, hasSelection, referenceMaterial, sourceManifest, ordered: orderedChapters,
    plainChapter, chapterHash, entityHash: rowHash, copy, fingerprint, materialBudget, buildRetrievalRequest,
    normalizeTaskRequest: () => null,
    readBook: async () => ({}), queryBook: () => ({ items: [] }), stateAt: async () => [],
    constraintPack: () => ({ text: '', sourceVersions: [], unresolved: [], omitted: [] }),
    kbQuery: async () => ({ cards: [], snapshot: { valid: new Set(), stale: [] } }),
    getChapterSummary: async () => null,
  })
const { prepareDialogue } = functions('services/ai/prepare-dialogue.js', ['prepareDialogue'], {
  assembleSlots, scopedHistory, compilePreset, textViews: async text => ({ promptText: text, warnings: [] }),
})

function book() {
  const row = (id, data) => ({ id, workId: 'w', ...data })
  return {
    work: { id: 'w', title: '渡口' }, tab: 'lore', selChapterId: 'c1', volumes: [],
    chapters: [row('c1', { title: '一', content: '从前有座桥。河里有条船。' }), row('c2', { title: '二', content: '别页正文' })],
    mubu: [row('a', { text: '沙洲\n甲条目' }), row('b', { text: '灯塔\n乙条目' })],
    olnodes: [row('o', { title: '雾中', text: '第一处转折' })],
    characters: [row('p', { name: '舟子', aliases: '老船夫', fields: { 身份: '摆渡人' } })], relations: [],
    snippets: [row('s', { content: '河岸\n\n空船的去向' })],
  }
}

// 复用 Store 真正的准备、清空和提交动作。发送边界止于生成预设消息。
function harness({ panel = '', native, popped = false } = {}) {
  const ui = reactive({ experimentalAiEnabled: true, view: 'work' }), work = reactive(book()), records = []
  const text = source('stores/ai.js')
  const body = babelParse(text, { sourceType: 'module' }).program.body
  const store = body.find(n => n.declaration?.declarations?.[0].id.name === 'useAiStore')
  const actions = store.declaration.declarations[0].init.arguments[1].properties.find(p => p.key.name === 'actions')
  const methods = actions.value.properties.filter(p => ['switchWork', 'prepare', 'handoffDiscussion', 'sendDiscussion'].includes(p.key.name))
  const location = { search: panel ? '?panel=' + panel : '' }
  const window = { native }
  const ai = runInNewContext('({' + methods.map(m => text.slice(m.start, m.end)).join(',') + '})',
    { prepareDiscussion, useUiStore: () => ui, useWorkStore: () => work, sessions: new Map(),
      window, location, URLSearchParams, isPopped: () => popped })
  Object.assign(ai, {
    ready: true, chat: [], cancel() {}, async loadPresets() {}, async restoreTaskHistory() {},
    async send(question, request) {
      const snapshot = structuredClone(toRaw(work))
      snapshot.selectedChapterId = work.selChapterId
      const frozen = freezeContext(snapshot, request, question)
      const { compiled, material } = await prepareDialogue({ work: snapshot, frozen, row: defaultPreset(),
        messages: [], question, opts: { inputBudget: 10000, maxTokens: 2048 } })
      records.push({ question, frozen, compiled, material })
      return true
    },
  })
  ai.switchWork('w')
  return { work, ui, ai, records, window, location,
    view: (selection = '') => resolveDiscussion(work, ai.pendingDiscussion, selection, ai.privacy) }
}

// 只提取 IPC 注册与路由函数。假窗口用 structuredClone 过桥，避免测试靠共享同一个对象通过。
function desktop({ split = true } = {}) {
  const handlers = new Map(), panels = [], broadcasts = []
  function renderer(panel = '') {
    const events = []
    const win = {
      isDestroyed: () => false, isMinimized: () => false, focus() { win.focused = true },
      webContents: { send(channel, payload) {
        assert.equal(channel, 'app:event')
        const message = structuredClone(payload)
        events.push(message)
        win.receive(message)
      } },
    }
    const invoke = (channel, data) => handlers.get(channel)({ sender: win.webContents }, structuredClone(data))
    const native = {
      appOnEvent(cb) { win.receive = cb },
      async appBroadcast(payload) { return invoke('app:broadcast', payload) },
      async panelReady() { return invoke('panel:ready') },
    }
    const ctx = harness({ native, panel, popped: split && !panel.startsWith('ai:') })
    const { work, ai, ui, location, window } = ctx
    if (panel) {
      const [type, workId, entityId] = panel.split(':')
      panels.push({ spec: { type, workId, entityId }, win })
      work.work.id = workId
      ai.switchWork(workId)
    }
    const stores = { useUiStore: () => ui, useWorkStore: () => work, useAiStore: () => ai }
    const install = () => functions('services/appbus.js', ['installAppBus'], {
      ...stores, window, location, URLSearchParams, watch, installed: false, participate: {},
    }).installAppBus()
    return { ...ctx, win, native, events, install }
  }
  const detached = split ? renderer('ai:w:') : null
  const other = renderer('ai:x:'), lore = renderer('lore:w:'), main = renderer()
  const noop = { on() {} }
  functions('../electron/panels.js', ['init', 'routeDiscussion'], {
    mainWindow: main.win, panels, app: noop, autoUpdater: noop, PANEL_META: { ai: {} },
    ipcMain: { handle: (key, handler) => handlers.set(key, handler) },
    broadcast: (channel, event) => broadcasts.push({ channel, event }),
  }).init()
  for (const view of [main, detached, other, lore]) view?.install()
  return { main, detached, other, lore, broadcasts, renderer }
}

test('已拆出的浅眠从 A 换到同提示词 B，只有本书浅眠窗收到准备记录并发送 B', async () => {
  const { main, detached, other, lore, broadcasts } = desktop()
  await detached.native.panelReady()
  detached.work.selChapterId = 'c2'
  detached.ai.prepare('讨论', { loreId: 'a' })
  const previous = detached.view()
  assert.equal(previous.reference.id, 'a')
  await main.ai.prepare('讨论', { loreId: 'b' })
  const visible = detached.view()
  assert.equal(visible.reference.id, 'b')
  assert.equal(visible.chapterId, 'c1')
  assert.equal(detached.ai.pendingDiscussion.text, '讨论')
  assert.equal(detached.win.focused, true)
  assert.equal(detached.events.length, 1)
  assert.doesNotMatch(JSON.stringify(detached.events), /甲条目|乙条目|有座桥|别页正文/)
  assert.equal(main.events.length + other.events.length + lore.events.length + broadcasts.length, 0)
  assert.equal(main.ui.aiDrawerOpen, undefined)
  assert.equal(await detached.ai.sendDiscussion(previous), false)
  assert.ok(await detached.ai.sendDiscussion(visible))
  const { frozen, compiled } = detached.records[0]
  assert.deepEqual(copy(frozen.discussion), visible)
  assert.match(JSON.stringify(compiled.messages), /乙条目/)
  assert.doesNotMatch(JSON.stringify(compiled.messages), /甲条目/)
})

test('拆出回执不能清空期间改写的输入，资料窗引用已删除时不沿用上一个对象', async () => {
  const { main, detached } = desktop()
  await detached.native.panelReady()
  const draft = prepareDiscussion(main.work, '原输入', { loreId: 'a' })
  main.ai.pendingDiscussion = draft
  const handing = main.ai.handoffDiscussion(draft)
  draft.text = '交接后新写的要求'
  await handing
  assert.equal(main.ai.pendingDiscussion.text, '交接后新写的要求')
  assert.equal(detached.ai.pendingDiscussion.text, '原输入')
  detached.work.mubu[1].deletedAt = 1
  await main.ai.prepare('讨论', { loreId: 'b' })
  assert.match(detached.view().error, /删除/)
  assert.equal(await detached.ai.sendDiscussion(detached.view()), false)
  assert.equal(detached.records.length, 0)
})

test('拆窗启动期间只交付最后一次准备，原选段随章传递，接收后可移除，重复就绪不重放', async () => {
  const { main, detached, lore, broadcasts } = desktop()
  const initial = reactive(prepareDiscussion(main.work, '拆出前输入', { loreId: 'a' }))
  main.ai.pendingDiscussion = initial
  await main.ai.handoffDiscussion(initial)
  assert.equal(main.ai.pendingDiscussion.text, '')
  await lore.ai.prepare('讨论', { loreId: 'b' })
  await main.ai.prepare('用选段讨论', { chapterId: 'c1', selection: '有座桥' })
  assert.equal(detached.events.length, 0)
  detached.work.selChapterId = 'c2'
  // 只执行已隔离读写的面板就绪分支，不启动应用。
  const status = ref('loading')
  const { boot } = functions('components/PanelHost.vue', ['parseSpec', 'boot'], {
    window: detached.window, location: detached.location, URLSearchParams, PANEL_TITLES: { ai: '浅眠' },
    spec: ref(), status, document: {}, panelTitle: ref('浅眠'), work: { ...detached.work, async open() {} },
  })
  await boot()
  assert.equal(status.value, 'ready')
  assert.equal(detached.events.length, 1)
  assert.equal(detached.ai.pendingDiscussion.text, '用选段讨论')
  assert.equal(detached.view().reference.text, '有座桥')
  assert.equal(detached.view().chapterId, 'c1')
  assert.doesNotMatch(JSON.stringify(detached.events), /从前|河里|别页正文|甲条目|乙条目/)
  detached.ai.prepare('用选段讨论', {})
  await detached.native.panelReady()
  assert.equal(detached.view().reference, null)
  assert.equal(detached.events.length + broadcasts.length, 1)
})

test('资料窗只交给同书宿主，错误目的地、跨书、关闭实验开关均不能覆盖输入', async () => {
  const { main, detached, lore, other, broadcasts } = desktop()
  await detached.native.panelReady()
  await lore.ai.prepare('乙', { loreId: 'b' })
  assert.equal(detached.view().reference.id, 'b')
  const message = detached.events[0]
  other.win.receive(message)
  main.win.receive(message)
  lore.win.receive(message)
  assert.equal(other.ai.pendingDiscussion.text + main.ai.pendingDiscussion.text + lore.ai.pendingDiscussion.text, '')
  const spoofed = { ...message, data: { ...message.data, workId: 'x' } }
  assert.equal((await lore.native.appBroadcast(spoofed)).ok, false)
  assert.equal(other.events.length, 0)
  detached.ui.experimentalAiEnabled = false
  await main.ai.prepare('甲', { loreId: 'a' })
  assert.equal(detached.view().reference.id, 'b')
  main.ui.experimentalAiEnabled = false
  const count = detached.events.length
  await main.ai.prepare('禁用', { loreId: 'a' })
  assert.equal(detached.events.length, count)
  assert.equal(broadcasts.length, 0)
})

test('未拆出时，独立设定窗交给本书主窗，主窗已换书就不投递', async () => {
  const { main, lore, other, broadcasts } = desktop({ split: false })
  await lore.ai.prepare('甲', { loreId: 'a' })
  assert.equal(main.ui.aiDrawerOpen, true)
  assert.equal(main.view().reference.id, 'a')
  main.work.work.id = 'x'
  main.ai.switchWork('x')
  await nextTick()
  await lore.ai.prepare('乙', { loreId: 'b' })
  assert.equal(main.events.length, 1)
  assert.equal(main.ai.pendingDiscussion.text, '')
  assert.equal(other.events.length + broadcasts.length, 0)
})

test('独立灵感窗保留本地讨论入口，浅眠拆出后同一条灵感只进独立浅眠窗', async () => {
  for (const split of [false, true]) {
    const { detached, main, renderer, broadcasts } = desktop({ split })
    if (split) await detached.native.panelReady()
    const { ai, ui, work } = renderer('snippets:w:s')
    work.selSnippetId = 's'
    const showDialogue = ref(false)
    const { discuss } = functions('components/InspirationPrompt.vue', ['discuss'], {
      ai, ui, work, showDialogue, inPanel: true, isPopped: () => split, prompt: ref('续写场景'),
    })
    discuss()
    assert.equal(showDialogue.value, !split)
    assert.equal(ai.pendingDiscussion.text, split ? '' : '续写场景')
    if (split) {
      assert.equal(detached.ai.pendingDiscussion.text, '续写场景')
      assert.equal(detached.view().reference.id, 's')
      assert.doesNotMatch(JSON.stringify(detached.events), /空船的去向/)
    }
    assert.equal(main.events.length + broadcasts.length, 0)
  }
})

function sourceReceiver(ctx, get, pending = () => false) {
  ctx.ai.refreshKnowledge = async () => {}
  const db = { table: table => ({ get: id => get(table, id) }) }
  const { readAiSourceRow } = functions('db/ai-repo.js', ['readAiSourceRow'], { db, SOURCE_TABLES })
  const { handleAiEvent } = functions('services/ai/runtime.js', ['handleAiEvent'], {
    useWorkStore: () => ctx.work, useAiStore: () => ctx.ai, cancelMemoryJobs() {}, isMain: () => false,
    useUiStore: () => ({ experimentalAiEnabled: false }),
    autosave: { origin: '浅眠窗口', hasPending: pending }, readAiSourceRow,
  })
  return handleAiEvent
}

test('人物确认只在成功后通知，跨窗依靠作品和人物 ID 刷新，不传人物档案', async () => {
  const receiver = harness({ panel: 'ai:w:' })
  receiver.ai.prepare('全书讨论', { characterId: 'p' })
  const old = receiver.view()
  const sent = [], local = []
  const window = { dispatchEvent: e => local.push(e.detail), native: { appBroadcast: msg => sent.push(copy(msg)) } }
  const original = book().characters[0]
  const saved = { ...original, name: '引渡人', fields: { 身份: '新身份' } }
  const { notifySource } = functions('services/autosave.js', ['notifySource'], {
    autosave: { origin: '人物窗口' }, window, CustomEvent,
  })
  const transaction = {}
  const { editorDrafts } = functions('services/editor-drafts.js', ['editorDrafts'], {
    instance: null, db: {}, addAssetRow() {}, putRow() {}, blobToDataUrl() {}, uid() {},
    createDraftRepository: () => ({}), createDraftAttachments: () => ({}),
    createCharacterDrafts: () => transaction, registerFlushHook() {}, notifySource,
  })
  const { characters } = editorDrafts({})
  const session = { workId: 'w', id: 'p' }
  for (const [discard, result] of [[true, undefined], [false, new Error('未提交')], [false, { conflict: original }], [false, { saved }]]) {
    const finish = Promise.withResolvers()
    transaction.settle = (current, drop) => {
      assert.equal(current, session)
      assert.equal(drop, discard)
      return finish.promise
    }
    const settling = characters.settle(session, discard)
    assert.equal(sent.length + local.length, 0)
    if (result instanceof Error) {
      finish.reject(result)
      await assert.rejects(settling, /未提交/)
    } else {
      finish.resolve(result)
      assert.equal(await settling, result)
    }
  }
  const data = { workId: 'w', id: 'p', table: 'characters', origin: '人物窗口' }
  assert.deepEqual(sent, [{ kind: 'ai-source-changed', data }])
  assert.deepEqual(copy(local), [data])
  const receive = sourceReceiver(receiver, async (table, id) => {
    assert.equal(table, 'characters')
    assert.equal(id, 'p')
    return copy(saved)
  })
  await receive(sent[0])
  const visible = receiver.view()
  assert.notEqual(visible.reference.hash, old.reference.hash)
  assert.equal(visible.reference.name, '引渡人')
  assert.throws(() => freezeDiscussion(receiver.work, old, true), /更新/)
  assert.ok(await receiver.ai.sendDiscussion(visible))
  const { frozen, compiled } = receiver.records[0]
  assert.equal(frozen.sourceVersions[0].hash, rowHash(saved))
  assert.match(JSON.stringify(compiled.messages), /新身份/)
  assert.doesNotMatch(JSON.stringify(compiled.messages), /摆渡人/)
})

test('人物来源更新跳过本窗、异书和本地待保存项，异步回读期间也不能串书或覆盖编辑', async () => {
  const data = { workId: 'w', id: 'p', table: 'characters', origin: '人物窗口' }
  const message = { kind: 'ai-source-changed', data }
  for (const change of ['切书', '本地编辑', '来源不符']) {
    const ctx = harness(), result = Promise.withResolvers()
    let pending = true, reads = 0
    const receive = sourceReceiver(ctx, () => { reads++; return result.promise }, () => pending)
    await receive(message)
    pending = false
    await receive({ ...message, data: { ...data, origin: '浅眠窗口' } })
    await receive({ ...message, data: { ...data, workId: 'x' } })
    assert.equal(reads, 0)
    const reading = receive(message)
    assert.equal(reads, 1)
    if (change === '切书') ctx.work.work.id = 'x'
    if (change === '本地编辑') pending = true
    result.resolve({ id: 'p', workId: change === '来源不符' ? 'x' : 'w', name: '不应覆盖' })
    await reading
    assert.equal(ctx.work.characters[0].name, '舟子', change)
  }
})

test('相同提示词 A 换 B，跨模块和发送后切页不改变引用、章节边界和实际预设消息', async () => {
  const { work, ai, view, records } = harness()
  ai.prepare('讨论', { loreId: 'a' })
  assert.equal(view().reference.name, '沙洲')
  const before = ai.pendingDiscussion
  ai.prepare('讨论', { loreId: 'b' })
  assert.notEqual(ai.pendingDiscussion, before)
  work.tab = 'chapters'
  work.selChapterId = 'c2'
  const visible = view('别页正文')
  assert.equal(visible.reference.name, '灯塔')
  assert.equal(visible.reference.source, '渡口 / 设定集')
  const sending = ai.sendDiscussion(visible)
  ai.prepare('下一条', { outlineId: 'o' })
  work.mubu[1].text = '新版本'
  assert.ok(await sending)
  const { question, frozen, compiled, material } = records[0]
  assert.equal(question, '讨论')
  assert.deepEqual(copy(frozen.refs), { loreId: 'b' })
  assert.equal(frozen.chapterId, 'c1')
  assert.deepEqual(copy(frozen.discussion.reference), visible.reference)
  assert.deepEqual(copy(frozen.sourceVersions[0]), { table: 'mubu', id: 'b', hash: visible.reference.hash })
  assert.ok(material.budget.included.find(r => r.id === 'discussion-reference')?.required)
  const output = JSON.stringify(compiled.messages)
  assert.match(output, /乙条目/)
  assert.doesNotMatch(output, /甲条目|别页正文|新版本/)
  assert.ok(compiled.blocks.some(b => b.protected && b.content.includes(visible.reference.hash)))
  assert.equal(view().reference.id, 'o')
})

test('五类引用可替换，保留输入，名称、正文和对象版本与实际发送记录一致', async () => {
  const { ai, work, view, records } = harness()
  const options = referenceOptions(work, '河里有条船')
  for (const [id, name, body] of [
    ['chapterId:c1', '一', '从前有座桥'], ['loreId:b', '灯塔', '乙条目'],
    ['outlineId:o', '雾中', '第一处转折'], ['characterId:p', '舟子', '摆渡人'],
    ['snippetId:s', '河岸', '空船的去向'], ['selection', '一', '河里有条船'],
  ]) {
    ai.prepare('全书讨论', options.find(o => o.value === id).refs)
    const visible = view()
    assert.equal(visible.reference.name, name)
    assert.ok(await ai.sendDiscussion(visible))
    const { frozen, compiled, material } = records.at(-1)
    assert.equal(material.retrieval.anchorId, visible.reference.id)
    assert.ok(compiled.messages.some(m => m.content.includes(body)))
    assert.deepEqual(copy(frozen.discussion), visible)
    assert.equal(frozen.refs[visible.reference.key], visible.reference.id)
  }
})

test('跟随选区、再次显式准备、移除后不再自动附带选段或正文', async () => {
  const { ai, work, view, records } = harness()
  work.tab = 'chapters'
  const editor = { state: { selection: { from: 1, to: 3 }, doc: { textBetween: () => ' 座桥 ' } } }
  const editorTarget = { workId: 'w', chapterId: 'c1' }
  assert.equal(editorSelection(work, { editor, editorTarget }), '座桥')
  assert.equal(editorSelection(work, { editor, editorTarget: { ...editorTarget, chapterId: 'c2' } }), '')
  assert.equal(editorSelection(work, { editor, editorTarget: { ...editorTarget, workId: 'x' } }), '')
  assert.equal(view('座桥').reference.text, '座桥')
  assert.equal(view('河里').reference.text, '河里')
  ai.prepare('推演', { chapterId: 'c1', selection: '座桥' })
  assert.equal(view('河里').reference.text, '座桥')
  ai.prepare('推演', { chapterId: 'c1', selection: '河里' })
  assert.equal(view().reference.text, '河里')
  ai.prepare(ai.pendingDiscussion.text, {})
  assert.equal(view('座桥').reference, null)
  await ai.sendDiscussion(view('座桥'))
  assert.equal(records[0].question, '推演')
  assert.deepEqual(copy(records[0].frozen.refs), {})
  assert.equal(records[0].frozen.selection, '')
  assert.doesNotMatch(JSON.stringify(records[0].compiled.messages), /座桥|河里/)
  assert.doesNotMatch(records[0].material.retrieval.query, /座桥|河里/)
})

test('输入区响应同文换对象和编辑器选区事件，换章或卸载后解除旧监听', async () => {
  const work = reactive(book()), ai = reactive({ pendingDiscussion: { workId: 'w', text: '' } })
  const handlers = new Map(), active = shallowRef(null)
  const target = { workId: 'w', chapterId: 'c1' }
  const { useShallowDiscussion } = functions('composables/useShallowDiscussion.js', ['useShallowDiscussion'], {
    computed, watch, ref, toRaw, editorSelection, resolveDiscussion, window: { __ns: { editorTarget: target } },
    useWorkStore: () => work, useAiStore: () => ai, useUiStore: () => ({ aiDrawerOpen: true }),
    getActiveEditor: () => active.value,
  })
  const scope = effectScope()
  try {
    const { draft, discussion, selection } = scope.run(useShallowDiscussion)
    for (const id of ['a', 'b']) {
      ai.pendingDiscussion = prepareDiscussion(work, '讨论', { loreId: id })
      assert.equal(draft.value, '讨论')
      assert.equal(discussion.value.reference.id, id)
    }
    work.tab = 'chapters'
    let selected = '座桥'
    active.value = {
      state: { selection: { from: 1, to: 3 }, doc: { textBetween: () => selected } },
      on: (event, handler) => handlers.set(event, handler),
      off: (event, handler) => { if (handlers.get(event) === handler) handlers.delete(event) },
    }
    await nextTick()
    assert.equal(selection.value, '座桥')
    assert.equal(discussion.value.reference.id, 'b')
    ai.pendingDiscussion = { workId: 'w', text: '' }
    selected = '河里'
    handlers.get('selectionUpdate')()
    assert.equal(discussion.value.reference.text, '河里')
    work.selChapterId = 'c2'
    await nextTick()
    assert.equal(selection.value, '')
    assert.equal(discussion.value.reference.id, 'c2')
    assert.equal(handlers.size, 0)
    work.selChapterId = 'c1'
    await nextTick()
    assert.equal(handlers.size, 2)
    active.value = null
    await nextTick()
    assert.equal(handlers.size, 0)
  } finally {
    scope.stop()
  }
})

test('按章讨论不泄露完整人物档案，已写内容纲受章节范围和底稿版本限制', async () => {
  const { ai, work, view, records } = harness()
  ai.prepare('讨论', { characterId: 'p' })
  assert.equal(view().reference.limited, true)
  assert.ok(await ai.sendDiscussion(view()))
  const output = JSON.stringify(records[0].compiled.messages)
  assert.match(output, /老船夫/)
  assert.doesNotMatch(output, /摆渡人/)
  const version = { id: 'c2', hash: chapterHash(work.chapters[1]) }
  Object.assign(work.olnodes[0], { outlineNature: 'written', sourceChapterVersions: [version] })
  ai.prepare('讨论', { outlineId: 'o' })
  assert.match(view().error, /范围/)
  ai.pendingDiscussion.text = '全书讨论'
  const visible = view()
  assert.ok(await ai.sendDiscussion(visible))
  assert.ok(records[1].frozen.sourceVersions.some(v => v.id === version.id && v.hash === version.hash))
  work.chapters[1].content = '底稿已改'
  assert.throws(() => freezeContext(work, { discussion: visible }, '全书讨论'), /已变化/)
})

test('发送失败只恢复本次草稿，不覆盖下一次准备、手动输入或换书后的草稿', async () => {
  const { ai, view } = harness()
  ai.send = async () => false
  ai.prepare('旧要求', { loreId: 'a' })
  assert.equal(await ai.sendDiscussion(view()), false)
  assert.equal(view().reference.id, 'a')
  const first = ai.sendDiscussion(view())
  ai.prepare('新要求', { loreId: 'b' })
  await first
  assert.equal(view().reference.id, 'b')
  const second = ai.sendDiscussion(view())
  ai.pendingDiscussion.text = '作者正在输入'
  await second
  assert.equal(ai.pendingDiscussion.text, '作者正在输入')
  const third = ai.sendDiscussion(view())
  ai.switchWork('other')
  await third
  assert.equal(ai.pendingDiscussion.text, '')
})

test('富文本跨段选区可核对，修改后不发送失效选段', async () => {
  const { ai, work, view } = harness()
  Object.assign(work.chapters[0], { fmt: 'html', content: '<p>第一行</p><p>第二行</p>' })
  ai.prepare('讨论', { chapterId: 'c1', selection: '第一行\n第二行' })
  assert.ok(await ai.sendDiscussion(view()))
  ai.prepare('讨论', { chapterId: 'c1', selection: '第一行' })
  work.chapters[0].content = '<p>改写后</p>'
  assert.match(view().error, /选段/)
  assert.equal(await ai.sendDiscussion(view()), false)
})

test('移入回收站、移除行、版本变化、换书均禁止沿用旧对象', async () => {
  const { ai, work, view, records } = harness()
  ai.prepare('讨论', { loreId: 'a' })
  const original = view()
  work.mubu[0].text += '更新'
  assert.throws(() => freezeContext(work, { discussion: original }), /更新/)
  assert.notEqual(view().reference.hash, original.reference.hash)
  work.mubu[0].deletedAt = 1
  assert.match(view().error, /删除/)
  assert.equal(await ai.sendDiscussion(view()), false)
  work.mubu.shift()
  assert.match(view().error, /删除/)
  work.work.id = 'other'
  assert.match(view().error, /作品/)
  ai.switchWork('other')
  assert.equal(ai.pendingDiscussion.text, '')
  assert.equal(view().reference, null)
  assert.equal(await ai.sendDiscussion(original), false)
  assert.throws(() => freezeDiscussion(work, original), /作品/)
  assert.equal(records.length, 0)
})

test('隐私模式不发送显式引用，必要材料超预算不静默丢弃', async () => {
  const { ai, work, view } = harness()
  ai.prepare('讨论', { loreId: 'b' })
  const frozen = freezeContext(work, { discussion: view() })
  ai.privacy = true
  assert.equal(await ai.sendDiscussion(view()), false)
  await assert.rejects(assembleSlots(work, frozen, {}, true), /隐私/)
  work.mubu[1].text = '材料'.repeat(1000)
  ai.privacy = false
  await assert.rejects(assembleSlots(work, freezeContext(work, { discussion: view() }), { contextBudget: 256 }), /预算/)
})

test('配置取消与实验开关不触发发送，不覆盖浅眠输入或入梦引导动作前的手写要求', async () => {
  const { ai, ui, records } = harness()
  ai.prepare('我的要求', { loreId: 'a' })
  const pending = ai.pendingDiscussion
  ai.ready = false
  const instruction = { value: '等到天亮' }, mode = { value: 'write' }, models = { value: false }
  const { send } = functions('components/agent/StoryScene.vue', ['modelReady', 'send'],
    { ui, ai, instruction, mode, models, busy: { value: false } })
  for (const action of ['surprise', 'plot', undefined]) {
    await send(action)
    assert.equal(models.value, true)
    models.value = false
    assert.equal(instruction.value, '等到天亮')
    assert.equal(mode.value, 'write')
    assert.equal(ai.pendingDiscussion, pending)
  }
  ui.experimentalAiEnabled = false
  ai.prepare('禁用', { loreId: 'b' })
  await send()
  assert.equal(models.value, false)
  assert.equal(ai.pendingDiscussion, pending)
  assert.equal(records.length, 0)
})
