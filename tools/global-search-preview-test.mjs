// 仅使用内存对象和 Vue 的响应性，未加载应用、仓储、宿主或浏览器。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextTick, reactive, watch } from 'vue'
import { Schema } from '@tiptap/pm/model'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { history, undo, undoDepth } from '@tiptap/pm/history'
import { searchWork, searchWorkPage, resolveReference } from '../src/services/global-search.js'
import { openReference, unavailableReason } from '../src/services/search-navigation.js'
import { canReceiveSearchTarget } from '../src/services/search-handoff.js'
import {
  bindWritingPreview, requestWritingPreview, captureWritingOrigin, returnToWriting, referenceChoices, consumePreviewEscape
} from '../src/services/writing-preview.js'
import { findCharacterAliasSuggestion, searchChapters } from '../src/services/chapter-search.js'
import { searchLoreNodes } from '../src/services/lore-search.js'
import { lorePath } from '../src/services/lore-core.js'
import { matchesQuery, noteView } from '../src/components/skins/latent/snippets/snippet-model.js'

const all = { chapters: true, outlines: true, characters: true, lore: true, snippets: true }

test('分页与全量搜索在高频、多词、别名、跨模块、空结果和重定位时一致', () => {
  const { work } = workspace()
  work.chapters.unshift(row('title', {title:'铜符',content:''}))
  work.chapters.push(row('many', {title:'重复',content:'阿远铜符，江远铜符。'.repeat(95)}))
  for (const q of ['铜符','阿远','铜符 阿远','铜符 铜','失物','旧事','', '不存在']) {
    for (const includeAliases of [false,true]) {
      const scopes = { ...all, includeAliases }
      const full = searchWork(work, q, scopes)
      for (const limit of [0,1,2,60,120,1000]) {
        const page = searchWorkPage(work, q, scopes, limit)
        assert.equal(page.total, full.length)
        assert.deepEqual(page.results, full.slice(0, limit))
        assert.ok(page.results.every(hit => !('body' in hit)))
      }
    }
  }
  const hit = searchWorkPage(work, '铜符', all, 60).results.at(-1)
  work.chapters.at(-1).content = '引子。' + work.chapters.at(-1).content
  assert.equal(resolveReference(work, hit).anchor.start, hit.anchor.start + 3)
  work.chapters.at(-1).deletedAt = 1
  assert.equal(resolveReference(work, hit), null)
  assert.deepEqual(searchWorkPage(work, '铜符', all).results, searchWork(work, '铜符', all))
})
const row = (id, data) => ({ id, workId: 'book', ...data })
function workspace() {
  const work = reactive({
    work: { id: 'book', title: '内存样本' }, tab: 'chapters', selChapterId: 'a', selVolumeId: 'v',
    volumes: [row('v', { title: '上卷' })],
    chapters: [
      row('b', { volumeId: 'v', title: '雾起', fmt: 'html', content: '<p>阿远拾起<strong>铜</strong>符，铜符刻着字。</p><p>夜里他把铜符藏在船底。</p>' }),
      row('a', { volumeId: 'v', title: '离港', fmt: 'html', content: '<p>刚改过的一句。<span data-dl-target="mubu:t">旧物</span></p>' }),
      row('del', { deletedAt: 1, title: '铜符' }),
      row('foreign', { workId: 'other', title: '铜符' })
    ],
    characters: [
      row('n', { name: '旅人' }),
      row('p', { name: '江远', role: '主角/船主', aliases: '阿远、远哥', tags: ['名册'], biographies: [{ title: '身世', content: '古渡长大' }] })
    ],
    mubu: [row('r', { text: '器物', fold: true }), row('t', { parentId: 'r', text: '铜符', tags: ['暗号'] })],
    liveLoreLinks: [{ fromKind: 'mubu', fromId: 't', toKind: 'character', toId: 'p' }],
    snippets: [row('s', { content: '失物\n\n桥洞下', tags: ['伏笔'], links: [{ kind: 'character', id: 'p' }, { kind: 'mubu', id: 't' }],
      webLinks: [{ title: '文献', url: 'https://example.invalid/path' }], images: [{ assetId: 'i', name: '参考图.png' }] })],
    olnodes: [
      row('root', { kind: 'container', title: '第一幕', fold: true }),
      row('lane', { kind: 'container', title: '水路', parentId: 'root', fold: true }),
      row('planned', { kind: 'anchor', refId: 'b', parentId: 'lane', text: '旧事重提' }),
      row('master', { kind: 'container', title: '总纲', text: '总纲内容' }),
      row('retired', { kind: 'arrow', title: '不应出现' }),
      row('removed', { kind: 'event', title: '不应出现', deletedAt: 1 }),
      row('wrong', { workId: 'other', title: '不应出现' })
    ],
    outlines: [
      row('old', { refId: 'b', level: 'chapter', content: '旧事重提' }),
      row('oldMaster', { refId: 'book', level: 'master', content: '总纲内容' }),
      row('legacy', { refId: 'a', level: 'chapter', content: '尚未迁移' })
    ],
    get liveChapters() { return this.chapters.filter(c => !c.deletedAt) },
    get activeChapter() { return this.liveChapters.find(c => c.id === this.selChapterId) },
    get liveCharacters() { return this.characters.filter(c => !c.deletedAt) },
    liveMubu() { return this.mubu.filter(c => !c.deletedAt) },
    mubuPath(id) { return lorePath(this.mubu, id) },
    setMubuSet(id) { this.mubuSetId = id },
    canvasPrefs: { expanded: ['keep'] }, canvasFocusTick: 0,
    charView: 'graph', charFocusTick: 0, selCharacterId: 'n', selSnippetId: 'other'
  })
  const ui = reactive({
    skin: 'dsh', searchOpen: true, autosave: { notice: '' }, chapterSearch: { active: false },
    openChapterSearchHit(data) { this.chapterSearch = { ...data, active: true } },
    clearChapterSearch() { this.chapterSearch = { active: false } },
    focusLoreNode(id, path) { this.lore = [id, path.map(n => n.id)] },
    snipPersistence: {}, async loadSnipState(id) { this.snipStateWorkId = id },
    captureSnipState() { return { query: '遮住目标的旧筛选', sort: 'old' } },
    saveSnipState(patch, book) { this.snipPatch = { patch, book } }
  })
  const warnings = []
  const autosave = { hasPending: () => false, isCurrent: () => true, flushStrict: async () => ({ ok: true }) }
  const services = { watch, nextTick, autosave, notify: message => warnings.push(message) }
  const open = (target, options) => openReference(work, ui, target, { ...services, ...options })
  return { work, ui, open, warnings, autosave }
}

test('每处正文可单独定位，跨行内标签，多词 AND 和卷名与章内检索一致', () => {
  const { work } = workspace()
  const hits = searchWork(work, '铜符 上卷', { chapters: true })
  assert.deepEqual(hits.map(r => r.matchIndex), [0, 1, 2])
  assert.ok(hits.every(r => r.workId === 'book' && r.id === 'b' && r.type === 'chapters' &&
    r.path === '内存样本 › 上卷' && r.excerpt.includes('铜符') && !r.excerpt.includes('<') && !('body' in r)))
  assert.equal(searchWork(work, '离港', { chapters: true })[0].matchIndex, null)
  assert.deepEqual(searchWork(work, '铜符 离港', { chapters: true }), [])
  assert.deepEqual(searchWork(work, '   ', all), [])
})

test('人物别名、角色、标签和多篇小传可查，正文按选择扩展别名', () => {
  const { work } = workspace()
  for (const q of ['阿远', '远哥', '船主', '名册', '身世', '古渡']) {
    const hit = searchWork(work, q, { characters: true })[0]
    assert.equal(hit.id, 'p')
    assert.ok(hit.excerpt.includes(q))
  }
  const query = '江远 铜符'
  const normal = searchWork(work, query, { chapters: true })
  const hits = searchWork(work, query, { chapters: true, includeAliases: true })
  const expected = searchChapters({ chapters: work.chapters, query, includeAliases: true,
    aliasSuggestion: findCharacterAliasSuggestion(query, work.characters) })
  assert.equal(normal.length, 0)
  assert.equal(hits.length, expected.totalHits)
  assert.deepEqual(hits[0].terms, expected.highlightTerms)
  assert.equal(resolveReference(work, hits[0]).anchor.term, '阿远')
})

test('六个合成画布标题按稳定 ID 命中并打开，包含折叠祖先路径', async () => {
  const { work, open } = workspace()
  for (let i = 0; i < 6; i++) {
    const title = '合成标题' + i
    work.olnodes.push(row('event' + i, { kind: 'event', title, parentId: 'lane', tags: ['情节线'], text: '桥段' }))
    const [hit] = searchWork(work, title, all)
    assert.deepEqual([hit.id, hit.type, hit.kind], ['event' + i, 'outline', 'olnode'])
    assert.deepEqual(hit.parentIds, ['root', 'lane'])
    assert.ok(hit.path.endsWith('第一幕 › 水路'))
    assert.equal(await open(hit), true)
    assert.deepEqual([work.tab, work.outlineView, work.selOlnodeId], ['outline', 'canvas', hit.id])
    await nextTick()
    assert.equal(work.canvasFocusTick, i + 1)
  }
  assert.deepEqual(work.canvasPrefs.expanded, ['keep', 'root', 'lane'])
  assert.equal(work.olnodes[0].fold, true)
  assert.equal(searchWork(work, '情节线', all).length, 6)
  assert.equal(searchWork(work, '桥段', all).length, 6)
  assert.deepEqual(searchWork(work, '不应出现', all), [])
})

test('已迁移章纲及总纲不重复，旧链接指向现行节点，未迁移旧内容只读', () => {
  const { work } = workspace()
  assert.deepEqual(searchWork(work, '旧事重提', all).map(r => r.id), ['planned'])
  assert.deepEqual(searchWork(work, '总纲内容', all).map(r => r.id), ['master'])
  assert.equal(resolveReference(work, { kind: 'outline', id: 'b' }).id, 'planned')
  const [old] = searchWork(work, '尚未迁移', all)
  assert.equal(old.legacyId, 'legacy')
  assert.equal(resolveReference(work, old).body, '尚未迁移')
  assert.ok(unavailableReason(old).includes('只读') || unavailableReason(old).includes('查阅'))
  work.outlines[2].deletedAt = 1
  assert.equal(resolveReference(work, old), null)
  work.olnodes[2].deletedAt = 1
  assert.deepEqual(searchWork(work, '旧事重提', all), [])
  assert.equal(resolveReference(work, { kind: 'outline', id: 'b' }), null)
})

test('画布富文本与标签可查，父级移动后用新路径，循环引用不会卡住', async () => {
  const { work, open } = workspace()
  work.olnodes.push(row('note', { kind: 'note', parentId: 'lane', html: '<p>外港<b>灯</b>台</p>' }))
  const [hit] = searchWork(work, '灯台', { outline: true })
  assert.equal(hit.excerpt, '未命名模块 外港灯台')
  work.olnodes.at(-1).parentId = 'root'
  assert.equal(await open(hit), true)
  assert.deepEqual(work.canvasPrefs.expanded, ['keep', 'root'])
  work.olnodes[0].parentId = 'note'
  assert.deepEqual(resolveReference(work, hit).parentIds, ['root'])
})

test('设定正文和标签的组合检索与设定库一致，切到目标设定集', async () => {
  const { work, ui, open } = workspace()
  const query = '暗号 铜符'
  const expected = searchLoreNodes(work.mubu, new Map(work.mubu.map(n => [n.id, n])), query)
  const actual = searchWork(work, query, { lore: true })
  assert.deepEqual(actual.map(r => r.id), expected.hits.map(h => h.node.id))
  assert.ok(actual[0].path.endsWith('器物'))
  await open(actual[0])
  assert.deepEqual([work.tab, work.mubuSetId, ui.mubuSelectedId, ui.lore], ['lore', 'r', 't', ['t', ['r', 't']]])
})

test('灵感与卡片模型的标题、正文、标签、链接名、网址和图片名一致', async () => {
  const { work, open, ui } = workspace()
  const note = noteView(work.snippets[0], { 'character:p': '江远', 'mubu:t': '铜符' })
  for (const query of ['失物', '桥洞', '伏笔', '江远', '铜符', '文献', 'Example.Invalid', '参考图', '无关']) {
    const hits = searchWork(work, query, { snippets: true })
    assert.equal(hits.length > 0, matchesQuery(note, query.toLowerCase()))
    if (hits.length) assert.ok(hits[0].excerpt.toLowerCase().includes(query.toLowerCase()))
  }
  await open(searchWork(work, '伏笔', all)[0])
  assert.equal(work.selSnippetId, 's')
  assert.deepEqual(ui.snipPatch, { patch: { selected: 's', filter: 'all', tag: '', query: '' }, book: 'book' })
})

test('内容改变后按原句重新找词，命中消失或对象删除则保留搜索', async () => {
  const { work, open, ui, warnings } = workspace()
  const hit = searchWork(work, '铜符', { chapters: true })[2]
  work.chapters[0].content = '<p>新增铜符</p>' + work.chapters[0].content
  assert.equal(resolveReference(work, hit).matchIndex, 3)
  assert.equal(await open(hit), true)
  assert.equal(ui.chapterSearch.matchIndex, 3)
  assert.equal(ui.chapterSearch.chapterId, 'b')
  ui.searchOpen = true
  work.chapters[0].content = '不再命中'
  assert.equal(await open(hit), false)
  const person = searchWork(work, '江远', { characters: true })[0]
  work.characters[1].deletedAt = 1
  assert.equal(await open(person), false)
  assert.equal(ui.searchOpen, true)
  assert.equal(warnings.length, 2)
})

test('跨书同名同 ID 不能复用，已排队的画布定位不传到新作品', async () => {
  const { work, open } = workspace()
  const hit = searchWork(work, '旧事重提', all)[0]
  const opening = open(hit)
  work.work = { id: 'new' }
  work.olnodes[2].workId = 'new'
  await opening
  await nextTick()
  assert.equal(work.canvasFocusTick, 0)
  assert.equal(resolveReference(work, hit), null)
  assert.equal(await open(hit), false)
})

// 与同步回退的守卫使用同样的时序。测试显式决定何时确认，不靠 sleep。
function holdChoice(work, field) {
  let internal = false
  const requests = [], ready = Promise.withResolvers()
  const assign = id => {
    internal = true
    work[field] = id
    internal = false
  }
  const stop = watch(() => work[field], (id, old) => {
    if (internal) return
    requests.push(id)
    assign(old)
    ready.resolve()
  }, { flush: 'sync' })
  return { requests, ready: ready.promise, accept: () => assign(requests.at(-1)), stop }
}

test('原章待存时先等严格保存，保存后移锁未确认时不报错、不提前高亮，接收更新后再定位', async () => {
  const { work, ui, open, warnings, autosave } = workspace()
  const hit = searchWork(work, '铜符', { chapters: true })[2]
  const guard = holdChoice(work, 'selChapterId')
  const saved = Promise.withResolvers()
  autosave.hasPending = (table, id) => table === 'chapters' && id === 'a'
  autosave.flushStrict = () => saved.promise
  const opening = open(hit, { panel: 'chapter' })
  assert.deepEqual(guard.requests, [])
  saved.resolve({ ok: true })
  await guard.ready
  assert.deepEqual(guard.requests, ['b'])
  assert.equal(work.selChapterId, 'a')
  assert.equal(ui.chapterSearch.active, false)
  assert.equal(ui.searchOpen, true)
  assert.deepEqual(warnings, [])
  const latest = { ...work.chapters[0], content: '<p>接收新内容，铜符。</p>' + work.chapters[0].content }
  assert.equal(canReceiveSearchTarget(work, 'chapters', 'b', latest), true)
  Object.assign(work.chapters[0], latest)
  guard.accept()
  assert.equal(await opening, true)
  assert.equal(work.selChapterId, 'b')
  assert.equal(ui.chapterSearch.matchIndex, 3)
  assert.equal(ui.searchOpen, false)
  assert.deepEqual(warnings, [])
  guard.stop()
})

for (const [tab, field, query, id] of [['characters', 'selCharacterId', '远哥', 'p'], ['snippets', 'selSnippetId', '伏笔', 's']]) {
  test(tab + ' 面板仅在移锁后定位，拒绝时原选择和检索均保留', async () => {
    for (const success of [true, false]) {
      const { work, ui, open, warnings } = workspace()
      work.tab = tab
      const old = work[field]
      const guard = holdChoice(work, field)
      const opening = open(searchWork(work, query, { [tab]: true })[0], { panel: tab })
      await guard.ready
      assert.deepEqual(guard.requests, [id])
      assert.equal(work[field], old)
      assert.equal(ui.snipPatch, undefined)
      assert.equal(work.charFocusTick, 0)
      if (success) guard.accept()
      else ui.autosave.notice = '原窗口未归还编辑权'
      assert.equal(await opening, success)
      assert.equal(ui.searchOpen, !success)
      assert.equal(work[field], success ? id : old)
      assert.deepEqual(warnings, [])
      if (success && tab === 'characters') assert.equal(work.charFocusId, 'p')
      if (success && tab === 'snippets') assert.equal(ui.snipPatch.patch.selected, 's')
      guard.stop()
    }
  })
}

test('独立窗接收时正文命中消失、移入回收站或已取消，均在移锁和赋值前拒绝', async () => {
  for (const reason of ['changed', 'deleted', 'foreign', 'cancel']) {
    const { work, open, ui, warnings } = workspace()
    const { editor, origin, calls } = writingSession(work)
    const hit = searchWork(work, '铜符', all)[2]
    const incoming = { ...work.chapters[0] }
    const original = incoming.content
    const guard = holdChoice(work, 'selChapterId')
    let current = true
    const opening = open(hit, { panel: 'chapter', isCurrent: () => current })
    await guard.ready
    if (reason === 'changed') incoming.content = '未命中的新正文'
    if (reason === 'deleted') incoming.deletedAt = 2
    if (reason === 'foreign') incoming.workId = 'other'
    if (reason === 'cancel') current = false
    await nextTick()
    assert.equal(canReceiveSearchTarget(work, 'characters', 'p', work.characters[1]), true)
    // 与主进程一致，只有 receive 通过才能向新章节移交锁并确认选择。
    let lock = 'a'
    if (canReceiveSearchTarget(work, 'chapters', 'b', incoming)) {
      Object.assign(work.chapters[0], incoming)
      lock = 'b'
      guard.accept()
    }
    assert.equal(await opening, false)
    assert.equal(lock, 'a')
    assert.equal(work.selChapterId, 'a')
    assert.equal(work.chapters[0].content, original)
    assert.equal(ui.chapterSearch.active, false)
    assert.equal(warnings.length, reason === 'cancel' ? 0 : 1)
    assert.equal(returnToWriting(origin, work, editor, false), 'restored')
    assert.deepEqual(calls, ['focus'])
    assert.equal(canReceiveSearchTarget(work, 'chapters', 'b', incoming), true, '登记已清除，不拦截普通目录')
    guard.stop()
  }
})

test('人物别名、灵感标签在独立窗接收前失效，保留原条目', async () => {
  for (const [tab, field, id, query, changes] of [
    ['characters', 'selCharacterId', 'p', '远哥', { aliases: '别名已更新' }],
    ['snippets', 'selSnippetId', 's', '伏笔', { tags: [] }]
  ]) {
    const { work, open, ui } = workspace()
    work.tab = tab
    const original = work[field], guard = holdChoice(work, field)
    const opening = open(searchWork(work, query, { [tab]: true })[0], { panel: tab })
    await guard.ready
    const latest = { ...work[tab].find(r => r.id === id), ...changes }
    assert.equal(canReceiveSearchTarget(work, tab, id, latest), false)
    assert.equal(await opening, false)
    assert.equal(work[field], original)
    assert.equal(work.charFocusTick, 0)
    assert.equal(ui.snipPatch, undefined)
    guard.stop()
  }
})

test('保存失败、异步保存中换书或关窗均不能切走', async () => {
  for (const action of ['failure', 'switch', 'cancel', 'delete']) {
    const { work, open, warnings, autosave, ui } = workspace()
    const hit = searchWork(work, '铜符', all)[0]
    const saved = Promise.withResolvers()
    autosave.hasPending = () => true
    autosave.flushStrict = () => saved.promise
    const opening = open(hit, { isCurrent: () => ui.searchOpen })
    if (action === 'switch') work.work = { id: 'new' }
    if (action === 'cancel') ui.searchOpen = false
    if (action === 'delete') work.chapters[0].deletedAt = 1
    if (action === 'failure') saved.reject(new Error('未保存'))
    else saved.resolve({})
    assert.equal(await opening, false)
    assert.equal(work.selChapterId, 'a')
    assert.equal(ui.chapterSearch.active, false)
    assert.equal(warnings.length, ['failure', 'delete'].includes(action) ? 1 : 0)
  }
})

test('跨模块独立窗和已被占用目标不能误切页，均给出提示', async () => {
  const { work, open, warnings } = workspace()
  const hit = searchWork(work, '江远', { characters: true })[0]
  assert.equal(await open(hit, { panel: 'chapter' }), false)
  assert.equal(await open(hit, { locked: (type, id) => type === 'characters' && id === 'p' }), false)
  assert.equal(warnings.length, 2)
  assert.equal(work.tab, 'chapters')
  assert.equal(work.selCharacterId, 'n')
})

function writingSession(work) {
  const calls = []
  const host = { scrollTop: 227, scrollLeft: 8, isConnected: true }
  const editor = {
    isEditable: true, state: { selection: { from: 2, to: 6 }, doc: { content: { size: 19 } } },
    commands: { setTextSelection: range => calls.push(range) },
    view: { focus: () => calls.push('focus') }
  }
  const origin = captureWritingOrigin(work, editor, host)
  return { origin, host, editor, calls }
}

test('A 章查 B 章与人物设定不切章、不写入，返回原编辑器、选区与视口', () => {
  const { work } = workspace()
  const { origin, host, editor, calls } = writingSession(work)
  const before = JSON.stringify(work)
  const history = []
  const unbind = bindWritingPreview(work, target => {
    history.push(resolveReference(work, target))
    return true
  })
  assert.equal(requestWritingPreview(work, { kind: 'chapter', id: 'b' }), true)
  const b = history[0]
  assert.equal(referenceChoices(work, b, 'chapter')[0].id, 'b')
  const who = referenceChoices(work, b, 'character')[0]
  assert.equal(who.id, 'p')
  assert.equal(who.related, true)
  assert.equal(requestWritingPreview(work, who), true)
  assert.equal(referenceChoices(work, history[1], 'mubu')[0].id, 't')
  assert.equal(JSON.stringify(work), before)
  host.scrollTop = 0
  editor.state.selection = { from: 1, to: 1 }
  assert.equal(returnToWriting(origin, work, editor, false), 'restored')
  assert.equal(host.scrollTop, 227)
  assert.deepEqual(calls, [{ from: 2, to: 6 }, 'focus'])
  unbind()
  assert.equal(requestWritingPreview(work, who), false)
})

test('ProseMirror 内存历史中，旁查后首次撤销仍撤回 A 章刚才的修改', () => {
  const { work } = workspace()
  const schema = new Schema({ nodes: {
    doc: { content: 'paragraph+' }, paragraph: { content: 'text*' }, text: {}
  } })
  const doc = schema.node('doc', null, [schema.node('paragraph', null, schema.text('旧句'))])
  let state = EditorState.create({ doc, plugins: [history()] })
  const dispatch = tr => { state = state.apply(tr) }
  const select = ({ from, to }) => dispatch(state.tr.setSelection(TextSelection.create(state.doc, from, to)))
  const editor = { isEditable: true, get state() { return state }, commands: { setTextSelection: select }, view: { focus() {} } }
  dispatch(state.tr.insertText('新句', 1, 3))
  work.activeChapter.content = state.doc.textContent
  select({ from: 1, to: 3 })
  const origin = captureWritingOrigin(work, editor, { scrollTop: 98, scrollLeft: 0, isConnected: true })
  assert.equal(resolveReference(work, { kind: 'chapter', id: 'b' }).title, '雾起')
  assert.equal(resolveReference(work, { kind: 'character', id: 'p' }).title, '江远')
  select({ from: 3, to: 3 })
  assert.equal(returnToWriting(origin, work, editor, false), 'restored')
  assert.deepEqual([state.selection.from, state.selection.to], [1, 3])
  assert.equal(undoDepth(state), 1)
  assert.equal(undo(state, dispatch), true)
  assert.equal(state.doc.textContent, '旧句')
})

test('旧正文、换章、失去编辑权、替换编辑器时不重新套用旧选区', () => {
  for (const reason of ['content', 'chapter', 'lock', 'destroyed', 'editor', 'doc']) {
    const { work } = workspace()
    const { origin, host, editor, calls } = writingSession(work)
    host.scrollTop = 0
    editor.state.selection = { from: 9, to: 9 }
    if (reason === 'content') work.activeChapter.content += '新增'
    if (reason === 'chapter') work.selChapterId = 'b'
    if (reason === 'destroyed') editor.isDestroyed = true
    if (reason === 'doc') editor.state.doc = { content: { size: 400 } }
    const result = returnToWriting(origin, work, reason === 'editor' ? { ...editor } : editor, reason === 'lock')
    assert.notEqual(result, 'restored')
    assert.deepEqual(calls, ['content', 'doc'].includes(reason) ? ['focus'] : [])
    assert.equal(host.scrollTop, 0)
  }
})

test('宽窗正文右键菜单可见时 Esc 原样冒泡，菜单关闭后再退出旁查', () => {
  const hidden = { getClientRects: () => [] }
  const menus = [hidden, { getClientRects: () => [{}] }]
  const doc = { querySelectorAll: selector => { assert.equal(selector, '.ctx-menu'); return menus } }
  const calls = []
  const key = { key: 'Escape', target: {}, preventDefault: () => calls.push('prevent'), stopImmediatePropagation: () => calls.push('stop') }
  assert.equal(consumePreviewEscape(key, doc), false)
  assert.deepEqual(calls, [])
  menus.pop()
  assert.equal(consumePreviewEscape(key, doc), true)
  assert.deepEqual(calls, ['prevent', 'stop'])
})

test('Esc 只消费当前层，保留输入法和已经消费的按键', () => {
  let calls = 0
  const escape = { key: 'Escape', preventDefault: () => calls++, stopImmediatePropagation: () => calls++ }
  for (const blocked of [{ key: 'Enter' }, { defaultPrevented: true }, { isComposing: true }, { keyCode: 229 }]) {
    assert.equal(consumePreviewEscape({ ...escape, ...blocked }), false)
  }
  assert.equal(calls, 0)
  assert.equal(consumePreviewEscape(escape), true)
  assert.equal(calls, 2)
  assert.equal(consumePreviewEscape({ ...escape, repeat: true }), false)
  assert.equal(calls, 4)
})
