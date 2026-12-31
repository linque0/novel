// 仅内存记录和真实纯逻辑，不加载应用、仓储或 Electron。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { compileScript, parse } from '@vue/compiler-sfc'
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { scopePathIds } from '../src/components/skins/latent/outline/outline-scope.js'
import { historyCaret, imagePoint } from '../src/components/skins/latent/outline/outline-image-range.js'
import { createOutlineEditor } from '../src/services/outline-editor.js'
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
    liveOlnodes() { return this.olnodes.filter(n=>!n.deletedAt) },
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

// 只执行组件 setup 中的处理逻辑。编译模板校验绑定，不加载组件依赖或挂载 DOM。
const latent = 'skins/latent/outline/'
const scripts = new Map()
function handlers(name, scope, expose) {
  if (!scripts.has(name)) {
    const filename = name + '.vue'
    const { descriptor } = parse(readFileSync(new URL('../src/components/' + filename, import.meta.url), 'utf8'), { filename })
    const { scriptSetupAst } = compileScript(descriptor, { id: name, inlineTemplate: true })
    const body = scriptSetupAst.filter(s => name === 'OutlineCanvas'
      ? s.type === 'FunctionDeclaration'
      : s.type !== 'ImportDeclaration')
      .map(s => descriptor.scriptSetup.content.slice(s.start, s.end)).join('\n')
    scripts.set(name, body)
  }
  const bindings = { computed, ref, watch, nextTick, onMounted() {}, onDeactivated() {}, onBeforeUnmount() {}, ...scope }
  return new Function(...Object.keys(bindings), scripts.get(name) + '\nreturn {' + expose + '}')(...Object.values(bindings))
}

function components() {
  const f = fixture()
  const work = reactive(f.work), ui = reactive(f.ui)
  const node = work.olnodes[0], props = reactive({ node })
  const editor = createOutlineEditor(work, ui, () => false)
  const events = [], provided = new Map(), detailDrafts = ref([])
  const workspace = { actions: ref({ add: key => events.push(key) }) }
  const scope = {
    useWorkStore: () => work, useUiStore: () => ui, useAiStore: () => ({}),
    useOutlineEditor: () => editor, useGlazeMuseum: () => ({}), location: { search: '' },
    defineProps: () => props, defineEmits: () => (...args) => events.push(args),
    useDetailEditor: () => ({ editor, blocked: computed(() => editor.reason(props.node)) }),
    provide: (key, value) => provided.set(key, value), inject: (key, fallback) => provided.get(key) ?? fallback,
    scopePathIds, OUTLINE_LAYOUT_KEY: 'layout', detailDrafts, window: { confirm: () => true }
  }
  provided.set('layout', workspace)
  return { ...f, work, node, props, ui, events, scope, editor }
}

function originalCanvas(f) {
  const editText = ref(null)
  const actions = handlers('OutlineCanvas', {
    ...f.scope, work: f.work, editor: f.editor, editText, inlineEl: ref(null),
    nodeById: f.editor.find, drawerNode: ref(f.node)
  }, 'startInlineEdit,commitInline,editDrawerNode,onDrawerFocus')
  return { ...actions, editText }
}

test('原版画布富文本转文本页，空提交与抽屉正文均不覆盖格式', () => {
  const f = components(), c = originalCanvas(f)
  const before = f.node.html
  f.work.outlineView = 'canvas'
  f.work.selOlnodeId = 'p'
  c.startInlineEdit(f.node)
  c.commitInline()
  assert.equal(f.node.html, before)
  assert.deepEqual([f.work.outlineView, f.work.selOlnodeId], ['text', 'n'])
  f.work.outlineView = 'canvas'
  const target = { tagName: 'TEXTAREA' }
  c.onDrawerFocus({ target })
  assert.equal(target.readOnly, true)
  assert.equal(f.work.outlineView, 'text')
  c.editDrawerNode({ body: '误输入' })
  assert.equal(f.node.html, before)
  assert.deepEqual(f.calls, [])
})

test('原版行内纯文本仅在实际修改后提交，拒绝过期和只读输入', () => {
  const f = components(), c = originalCanvas(f)
  f.node.html = null
  c.startInlineEdit(f.node)
  c.commitInline()
  assert.deepEqual(f.calls, [])
  c.startInlineEdit(f.node)
  c.editText.value.value = '修订'
  c.commitInline()
  assert.equal(f.node.text, '修订')
  for (const invalidate of [() => { f.ui.readMode = true }, () => { f.node.html = '<b>新稿</b>' },
    () => { f.work.olnodes[0] = { ...f.node } }]) {
    f.ui.readMode = false
    f.node.html = null
    c.startInlineEdit(f.node)
    c.editText.value.value = '迟到'
    invalidate()
    c.commitInline()
    assert.equal(f.work.olnodes[0].text, '修订')
  }
  assert.equal(f.calls.filter(c => c === 'body').length, 1)
})

test('原版右键双链通过原生输入写入一次，保留多段、高亮和加粗', async () => {
  const f = components()
  const center = handlers('OutlineCenter', f.scope, 'editorEl,dlMenu,onCtx,onInput')
  let options
  center.dlMenu.value = { open: (_, opts) => { options = opts }, close() {} }
  center.editorEl.value = {}
  await nextTick()
  const el = center.editorEl.value
  center.onCtx({})
  const html = f.node.html.replace('第一段', '[[甲|第一段]]')
  Object.assign(el, { innerHTML: html, innerText: '[[甲|第一段]]\n[[回声|再见]]', textContent: '[[甲|第一段]][[回声|再见]]' })
  center.onInput({ currentTarget: el })
  options.set?.(el.textContent) // DLinkTextMenu.ceCommand 在原生 input 之后调用
  assert.equal(f.node.html, html)
  assert.equal(f.node.text, el.innerText)
  assert.deepEqual(f.calls.filter(c => c === 'body'), ['body'])
})

test('原版文本页重建编辑区后回读原稿，拒绝旧 DOM 和同 ID 旧版本的迟到输入', async () => {
  const f = components()
  const center = handlers('OutlineCenter', f.scope, 'editorEl,onInput')
  center.editorEl.value = {}
  await nextTick()
  const old = center.editorEl.value
  f.work.outlineView = 'canvas'
  center.editorEl.value = null
  await nextTick()
  f.work.outlineView = 'text'
  center.editorEl.value = {}
  await nextTick()
  const el = center.editorEl.value
  assert.equal(el.innerHTML, f.node.html)
  center.onInput({ currentTarget: old })
  f.work.olnodes[0] = { ...f.node, text: '更新', html: '<b>更新</b>' }
  Object.assign(el, { innerHTML: '过期', innerText: '过期' })
  center.onInput({ currentTarget: el })
  assert.equal(el.innerHTML, '<b>更新</b>')
  assert.deepEqual(f.calls, [])
})

test('原版文本页工具栏未改变 DOM 时不把纯文本转成富文本', async () => {
  const f = components()
  f.node.html = null
  const center = handlers('OutlineCenter', { ...f.scope, document: { execCommand() {} } }, 'editorEl,fmt')
  center.editorEl.value = { focus() {}, innerText: f.node.text, innerHTML: f.node.text }
  await nextTick()
  center.fmt('bold')
  assert.equal(f.node.html, null)
  assert.deepEqual(f.calls, [])
})

test('详情冲突保留可复制的原节点草稿，不覆盖新内容或串到别的作品', async () => {
  for (const invalidate of [
    f => { f.ui.readMode = true },
    f => { f.node.text = '外部修订' },
    f => { f.work.canvasPrefs.scopeId = 'other' },
    f => { f.props.node = f.work.olnodes[0] = { ...f.node } },
    f => { f.node.html = '<b>改为富文本</b>' }
  ]) {
    const f = components()
    f.node.html = null
    const detail = handlers(latent + 'OutlineNodeDetail', f.scope, 'edit,draft,commit')
    await detail.edit('body')
    detail.draft.value = '待保留的梗概'
    invalidate(f)
    await nextTick()
    detail.commit()
    assert.deepEqual(f.events, [])
    const [saved] = f.scope.detailDrafts.value
    assert.equal(saved?.value, '待保留的梗概')
    assert.deepEqual([saved.workId, saved.id, saved.field], ['w', 'n', 'body'])
    const reopened = handlers(latent + 'OutlineNodeDetail', f.scope, 'conflicts,discard')
    assert.equal(reopened.conflicts.value.length, 1)
    f.work.work = { id: 'other' }
    assert.equal(reopened.conflicts.value.length, 0)
    reopened.discard(saved)
    assert.equal(f.scope.detailDrafts.value.length, 0)
  }
})

test('详情正常提交仅写原字段，未改动时变只读不留草稿', async () => {
  const f = components()
  const d = handlers(latent + 'OutlineNodeDetail', f.scope, 'edit,draft,commit')
  await d.edit('title')
  d.draft.value = '新标题'
  d.commit()
  await d.edit('title')
  f.ui.readMode = true
  await nextTick()
  assert.deepEqual(f.events, [['edit-node', { id: 'n', field: 'title', value: '新标题' }]])
  assert.deepEqual(f.scope.detailDrafts.value, [])
})

function sidebar(f) {
  const center = handlers(latent + 'OutlineCenter', f.scope,
    'textEditor,toCanvas,readGroup,neighbors,navigateText,beforeOpenLink,textPath')
  const rich = handlers(latent + 'OutlineRichEditor', { ...f.scope, autosave: f.autosave, defineExpose() {} }, 'save,error')
  center.textEditor.value = rich
  const side = handlers(latent + 'OutlineSidebar', f.scope, 'pick,home,draftAction,remove')
  return { ...side, ...center, rich }
}

function imageEditor(f, bindings = {}) {
  f.work.olnodeCanWrite = node => node === f.node && !f.locked
  const scope = {
    ...f.scope, autosave: f.autosave, defineExpose() {}, imagePoint, historyCaret,
    DOMPurify: { sanitize: value => value },
    readerImageFiles: () => [{}],
    prepareReaderImages: async () => '<img class="lore-image">',
    insertAtImagePoint: (el, point, images) => ({ html: el.innerHTML + images }),
    saveOutlineImageChange(work, ui, node, html) {
      f.events.push(['image', node.id])
      node.html = html
      return true
    },
    ...bindings
  }
  const rich = handlers(latent + 'OutlineRichEditor', scope,
    'load,editorEl,imageTarget,insertImages,onPaste,changeImage,onHistoryKey,onHistoryInput,onInput')
  rich.editorEl.value = {
    innerHTML: '', isConnected: true, childNodes: [], focus() {}, ownerDocument: { getSelection() { return null } }
  }
  rich.load()
  return rich
}

test('大纲插图保留富文本和已有选区，粘贴一次仅增加一个图片历史动作', async () => {
  const root = { childNodes: [] }
  const p = { parentNode: root, childNodes: [] }
  const text = { parentNode: p }
  root.childNodes.push(p)
  p.childNodes.push({}, text)
  assert.deepEqual(imagePoint(root, null), { path: [], offset: 1 })
  root.contains = () => true
  assert.deepEqual(imagePoint(root, { startOffset: 1, endContainer: text, endOffset: 4 }), { path: [0, 1], offset: 4 })
  const f = components(), rich = imageEditor(f)
  const original = { text: f.node.text, html: f.node.html }
  await rich.onPaste({})
  assert.equal(f.node.html, original.html + '<img class="lore-image">')
  assert.equal(f.node.text, original.text)
  rich.onInput()
  assert.deepEqual(f.events, [['image', 'n']])
  assert.deepEqual(f.calls, [])
})

test('大纲在保存失败、切换节点或页面、组字、移锁和内容变化时取消在途插图', async () => {
  for (const invalidate of [
    f => { f.work.tab = 'lore'; f.work.tab = 'outline' },
    f => { f.work.outlineView = 'canvas'; f.work.outlineView = 'text' },
    f => { f.work.selOlnodeId = 'p'; f.work.selOlnodeId = 'n' },
    f => { f.work.work = { id: 'w' } },
    f => { f.work.olnodes[0] = { ...f.node } },
    f => { f.locked = true },
    f => { f.autosave.composing = true },
    f => { f.node.text = '同时修改' },
    f => { f.ui.readMode = true },
    f => { f.node.deletedAt = 1 }
  ]) {
    const f = components()
    const rich = imageEditor(f, { prepareReaderImages: async () => { invalidate(f); return '<img>' } })
    const html = f.node.html
    await rich.onPaste({})
    assert.equal(f.node.html, html)
    assert.deepEqual(f.events, [])
  }
  const f = components(), rich = imageEditor(f)
  f.autosave.flushStrict = async () => { throw Error('写入失败') }
  await rich.onPaste({})
  assert.deepEqual(f.events, [])
})

test('重复插图只移除指定的一处，过期操作不能按旧序号修改，插图后使用节点撤销与重做', async () => {
  const f = components()
  f.node.html = '<img><b>文字</b><img>'
  const rich = imageEditor(f, {
    changeReaderImage: item => item.index === 1 ? '<img><b>文字</b>' : null
  })
  f.work.olnodeUndo = () => f.calls.push('undo')
  f.work.olnodeRedo = () => f.calls.push('redo')
  const event = { ctrlKey: true, key: 'z', preventDefault() {}, stopPropagation() {} }
  rich.onHistoryKey(event)
  assert.deepEqual(f.calls, [])
  const item = { node: f.node, html: f.node.html, index: 1 }
  await rich.changeImage(item, { remove: true })
  assert.equal(f.node.html, '<img><b>文字</b>')
  await rich.changeImage(item, { remove: true })
  assert.deepEqual(f.events, [['image', 'n']])
  rich.onHistoryKey(event)
  rich.onHistoryKey({ ...event, shiftKey: true })
  rich.onHistoryKey({ ...event, isComposing: true })
  rich.onHistoryInput({ inputType: 'historyUndo', preventDefault() {} })
  assert.deepEqual(f.calls, ['undo', 'redo', 'undo'])
})

test('仅含图片的节点可以移除最后一张图，空 HTML 是合法结果', async () => {
  const f = components()
  f.node.html = '<img class="lore-image">'
  f.node.text = ''
  const rich = imageEditor(f, { changeReaderImage: () => '' })
  await rich.changeImage({ node: f.node, html: f.node.html, index: 0 }, { remove: true })
  assert.equal(f.node.html, '')
  assert.equal(f.node.text, '')
  assert.deepEqual(f.events, [['image', 'n']])
})

test('文本页保存失败时，侧栏选节点、回全书、添加与删除均留在原处', async () => {
  for (const action of ['pick', 'home', 'draftAction', 'remove']) {
    const f = components(), s = sidebar(f)
    f.work.olnodeChildren = () => []
    f.work.olnodeRemove = id => f.events.push(id)
    f.autosave.flushStrict = async () => { throw Error('写入失败') }
    await s[action](action === 'draftAction' ? 'event' : { n: f.work.olnodes[1] })
    assert.deepEqual([f.work.outlineView, f.work.selOlnodeId, f.work.canvasFocusTick, f.events], ['text', 'n', 0, []], action)
    assert.equal(s.rich.error.value, '写入失败')
  }
})

test('侧栏保存后复核目标、作品和所在页，成功后保留原定位行为', async () => {
  for (const change of [f => { f.work.tab = 'chapters' }, f => { f.work.olnodes[1].deletedAt = 1 },
    f => { f.work.work = { id: 'next' } }, f => { f.work.olnodes[1] = { ...f.work.olnodes[1] } }]) {
    const f = components(), s = sidebar(f)
    f.autosave.flushStrict = async () => { change(f); return { ok: true } }
    await s.pick({ n: f.work.olnodes[1] })
    assert.equal(f.work.selOlnodeId, 'n')
  }
  const f = components(), s = sidebar(f)
  await s.pick({ n: f.work.olnodes[1] })
  assert.deepEqual([f.work.selOlnodeId, f.work.outlineView, f.work.canvasFocusTick], ['p', 'text', 1])
  await s.home()
  assert.deepEqual([f.work.selOlnodeId, f.work.outlineView, f.work.canvasFocusTick], [null, 'canvas', 2])
  await s.draftAction('event')
  assert.deepEqual(f.events, ['event'])
})

test('侧栏等待保存时不重复切换，失败后可以重试', async () => {
  const f = components(), s = sidebar(f)
  let reject
  f.autosave.flushStrict = () => new Promise((_, fail) => { reject = fail })
  const pending = s.home()
  await s.pick({ n: f.work.olnodes[1] })
  reject(Error('写入失败'))
  await pending
  assert.deepEqual([f.work.selOlnodeId, f.work.outlineView, f.work.canvasFocusTick], ['n', 'text', 0])
  f.autosave.flushStrict = async () => ({ ok: true })
  await s.toCanvas()
  await nextTick()
  assert.deepEqual([f.work.selOlnodeId, f.work.outlineView, f.work.canvasFocusTick], ['n', 'canvas', 0])
})

test('从文本直接返回画布保留选中、父层与缩放，不触发强制定位或回根层',async()=>{
  for (const id of ['n',null]) {
    const f=components(),s=sidebar(f)
    f.work.selOlnodeId=id
    const before={scopeId:'p',expanded:[],cameras:{p:{tx:-410,ty:162,zoom:.8}}}
    f.work.canvasPrefs=structuredClone(before)
    await s.toCanvas()
    await nextTick()
    assert.deepEqual([f.work.outlineView,f.work.selOlnodeId,f.work.canvasFocusTick],['canvas',id,0])
    assert.deepEqual(f.work.canvasPrefs,before)
  }
})

test('本组连读按目录排序，跳过无效、异书、异层节点，切换显示方式不写稿', async () => {
  const f = components(), s = sidebar(f)
  f.node.sortOrder = 10
  const sibling = (id, sortOrder, options) => ({ workId: 'w', id, kind: 'note', parentId: 'p', sortOrder, ...options })
  f.work.olnodes.push(sibling('after', 15), sibling('old', 11, { deletedAt: 1 }), sibling('line', 12, { kind: 'arrow' }),
    sibling('other', 13, { workId: 'x' }), sibling('elsewhere', 9, { parentId: 'x' }), sibling('before', 1))
  assert.equal(s.neighbors.value.previous.id, 'before')
  assert.equal(s.neighbors.value.next.id, 'after')
  s.readGroup.value = false
  assert.deepEqual(s.neighbors.value, {})
  s.readGroup.value = true
  await s.navigateText(s.neighbors.value.next)
  assert.equal(f.work.selOlnodeId, 'after')
  assert.equal(s.neighbors.value.next, undefined)
  assert.equal(s.neighbors.value.previous, f.node)
  assert.equal(f.work.canvasFocusTick, 0)
  assert.deepEqual(f.calls, [])
})

test('大纲文本导航和打开完整设定均先严格保存，失败、组字或切页后返回时不跳转', async () => {
  for (const reason of ['failure', 'composing', 'returned']) {
    const f = components(), s = sidebar(f)
    f.autosave.composing = reason === 'composing'
    f.autosave.flushStrict = async () => {
      if (reason === 'failure') throw Error('未保存')
      f.work.tab = 'lore'
      f.work.tab = 'outline'
      return { ok: true }
    }
    await s.navigateText(s.textPath.value[0].node)
    assert.equal(f.work.selOlnodeId, 'n')
    assert.ok(!await s.beforeOpenLink())
    if (reason !== 'returned') assert.ok(s.rich.error.value)
    f.autosave.composing = false
    f.autosave.flushStrict = async () => ({ ok: true })
    assert.equal(await s.beforeOpenLink(), true)
    assert.equal(f.work.selOlnodeId, 'n')
  }
})

test('阅读期间路径循环可终止，保存后不跳入被同名替换的其他对象', async () => {
  const f = components(), s = sidebar(f)
  f.work.olnodes[1].parentId = 'n'
  assert.deepEqual(s.textPath.value.map(item => item.node.id), ['p'])
  f.autosave.flushStrict = async () => {
    f.work.olnodes[1] = { ...f.work.olnodes[1] }
    return { ok: true }
  }
  await s.navigateText(s.textPath.value[0].node)
  assert.equal(f.work.selOlnodeId, 'n')
})
