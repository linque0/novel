// 只使用内存中的作品，验证速查双向解析和复用的导航守卫。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reactive, ref, nextTick } from 'vue'
import { useOutlineLoreTargets, useLoreOutlineReferences } from '../src/components/skins/latent/lore/useOutlineLoreTargets.js'
import { indexLoreTree, lorePath } from '../src/services/lore-core.js'
import { openReference } from '../src/services/search-navigation.js'

const row = (id, data) => ({ id, workId: 'w', ...data })
function book() {
  let scans = 0
  const work = reactive({
    work: { id: 'w' }, tab: 'outline', outlineView: 'text', selOlnodeId: 'event',
    canvasFocusTick: 11, canvasPrefs: { expanded: ['keep'] },
    mubu: [
      row('top', { text: '港口' }), row('bell', { text: '回潮钟', parentId: 'top' }),
      row('a', { text: '重名' }), row('b', { text: '重名' }), row('cross', { text: '旅人' }),
      row('gone', { text: '已删', deletedAt: 1 }), row('foreign', { text: '别书', workId: 'other' })
    ],
    olnodes: [
      row('event', { kind: 'event', title: '听见钟声', text: '[[回潮钟|响了]]、[[重名]]、[[旅人]]' }),
      row('html', { kind: 'event', html: '<span data-dl-target="mubu:b">[[回潮钟]]</span>' }),
      row('parent', { kind: 'event' }),
      row('cite', { kind: 'cite', parentId: 'parent', refId: 'mubu:bell', rels: [{ toId: 'event' }] }),
      row('link', { kind: 'note', rels: [{ toId: 'parent', _out: [{ toId: 'cite' }] }] }),
      row('missing', { kind: 'cite', refId: 'mubu:gone' }),
      row('removed', { kind: 'cite', refId: 'mubu:bell', deletedAt: 1 }),
      row('outside', { kind: 'cite', refId: 'mubu:bell', workId: 'other' })
    ],
    characters: [row('c', { name: '旅人' })], chapters: [], volumes: [], snippets: [], outlines: [],
    get liveChapters() { return this.chapters },
    get liveVolumes() { return this.volumes },
    get liveCharacters() { return this.characters },
    get liveSnippets() { return this.snippets },
    get mubuIndex() { return indexLoreTree(this.mubu) },
    liveOlnodes() { scans++; return this.olnodes.filter(n => !n.deletedAt && n.kind !== 'arrow') },
    setMubuSet(id) { this.mubuSetId = id },
    mubuPath(id) { return lorePath(this.mubu, id) }
  })
  return { work, scans: () => scans }
}

test('大纲速查包含直属、连线和子项引用，按身份去重，标题重名时不猜，显式链接优先', () => {
  const { work } = book()
  work.chapters.push({ id: 'chapter', workId: 'w', title: '章', get content() { throw Error('不应扫描正文') } })
  const node = ref(work.olnodes[0]), matches = useOutlineLoreTargets(node, work)
  assert.deepEqual(matches.value.map(t => t.id), ['bell'])
  work.olnodes[3].rels = []
  assert.deepEqual(matches.value.map(t => t.id), ['bell'])
  work.mubu[1].text = '改名'
  assert.deepEqual(matches.value, [])
  for (const id of ['parent', 'cite', 'link']) {
    node.value = work.olnodes.find(n => n.id === id)
    assert.deepEqual(matches.value.map(t => t.title), ['改名'])
  }
  node.value = work.olnodes[1]
  assert.deepEqual(matches.value.map(t => t.id), ['b'])
  node.value = work.olnodes[5]
  assert.equal(matches.value[0].missing, true)
  node.value = work.olnodes.at(-1)
  assert.deepEqual(matches.value, [])
})

test('反向引用复用索引，不改原稿；编辑、删除后重新解析，切换设定不重扫', () => {
  const { work, scans } = book()
  work.tab = 'lore'
  const before = JSON.stringify(work)
  const node = ref(work.mubu[1]), references = useLoreOutlineReferences(node, work)
  assert.deepEqual(references.value.map(t => t.id), ['event', 'parent', 'cite', 'link'])
  node.value = work.mubu[3]
  assert.deepEqual(references.value.map(t => t.id), ['html'])
  assert.equal(scans(), 1)
  assert.equal(JSON.stringify(work), before)
  work.olnodes[1].html = '已删去链接'
  assert.deepEqual(references.value, [])
  work.olnodes[3].deletedAt = 1
  node.value = work.mubu[1]
  assert.deepEqual(references.value.map(t => t.id), ['event'])
  work.work = { id: 'different' }
  assert.deepEqual(references.value, [])
})

const entry = { kind: 'mubu', id: 'bell', workId: 'w' }
const outline = { kind: 'olnode', id: 'event', workId: 'w' }
function navigation() {
  const { work } = book()
  const ui = {
    skin: 'dsh', autosave: {}, navigateLore(v) { this.location = v },
    focusLoreNode(id) { this.location = { view: 'write', activeId: id } }
  }
  const autosave = { hasPending: () => false, isCurrent: () => true }
  const open = (target, options) => openReference(work, ui, target, {
    autosave, nextTick, reader: true, notify: message => { ui.notice = message }, ...options
  })
  return { work, ui, autosave, open }
}

test('双向打开阅读和文本页，不更改画布；原有搜索保持节点编辑和画布定位', async () => {
  const { work, ui, open } = navigation()
  assert.equal(await open(entry), true)
  assert.equal(work.tab, 'lore')
  assert.equal(ui.location.view, 'detail')
  assert.deepEqual(ui.location.rootPath, ['top', 'bell'])
  assert.equal(work.mubuSetId, 'top')
  work.outlineView = 'canvas'
  assert.equal(await open(outline), true)
  assert.equal(work.tab, 'outline')
  assert.equal(work.outlineView, 'text')
  assert.deepEqual(work.canvasPrefs.expanded, ['keep'])
  assert.equal(work.canvasFocusTick, 11)
  assert.equal(await open(entry, { reader: false }), true)
  assert.equal(ui.location.view, 'write')
  assert.equal(await open(outline, { reader: false }), true)
  assert.equal(work.outlineView, 'canvas')
  assert.equal(work.canvasFocusTick, 12)
})

test('独立窗口、跨窗锁、输入法、目标已删、保存失败、过期和取消均阻止跨页', async () => {
  const { work, ui, open, autosave } = navigation()
  assert.equal(await open(entry, { panel: 'outline' }), false)
  assert.equal(await open(entry, { locked: panel => panel === 'lore' }), false)
  assert.equal(await open({ ...entry, id: 'gone' }), false)
  autosave.composing = true
  assert.equal(await open(entry), false)
  autosave.composing = false
  autosave.hasPending = () => true
  autosave.flushStrict = async () => { throw Error('保存失败') }
  assert.equal(await open(entry), false)
  autosave.flushStrict = async () => ({})
  autosave.isCurrent = () => false
  assert.equal(await open(entry), false)
  autosave.isCurrent = () => true
  let current = true
  const pending = open(entry, { isCurrent: () => current })
  current = false
  assert.equal(await pending, false)
  assert.equal(work.tab, 'outline')
  assert.equal(work.selOlnodeId, 'event')
  assert.equal(ui.location, undefined)
})
