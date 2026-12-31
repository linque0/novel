// 在内存中运行阅读页的真实插图处理器。模拟文件解码、保存和节点历史，不打开作品库。
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { computed, effectScope, nextTick, reactive, ref, watch } from 'vue'
import { checkpointLore, createLoreHistory, indexLoreTree, loreDescendants, stepLoreHistory } from '../src/services/lore-core.js'
import { readingSections } from '../src/components/skins/latent/lore/lore-reader.js'

const file = new URL('../src/components/skins/latent/lore/useLoreReadingImages.js', import.meta.url)
const source = readFileSync(file, 'utf8').split('export function useLoreReadingImages')[1]
const image = '<img class="lore-image" src="data:image/png;base64,AA==">'
const event = () => ({
  target: { closest: () => null }, clipboardData: { files: [image] },
  preventDefault() {}, stopPropagation() {}
})
function fixture(t) {
  const history = reactive(createLoreHistory())
  const warnings = [], opened = []
  const work = reactive({
    work: { id: 'w' }, tab: 'lore', mubuRevision: 0,
    mubu: [
      { id: 'page', text: '沉星港' }, { id: 'p', parentId: 'page', text: '夜航规则' },
      { id: 'branch', parentId: 'page', text: '沿革' }, { id: 'old', parentId: 'branch', text: '旧港' },
      { id: 'gone', parentId: 'page', text: '废弃', deletedAt: 1 }
    ].map(n => ({ ...n, workId: 'w', html: n.text })),
    get mubuIndex() { return indexLoreTree(this.mubu) },
    mubuDescendants(id) { return loreDescendants(this.mubuIndex.children, id) },
    mubuHistory() { return history },
    async mubuUndo(direction) {
      const state = stepLoreHistory(history, this.mubu, direction)
      if (!state) return false
      for (const row of state.nodes) Object.assign(this.mubuIndex.byId.get(row.id) || {}, row)
      this.mubuRevision++
      return true
    }
  })
  const ui = reactive({ loreView: 'detail', loreActiveId: 'page', loreRestoreTick: 0, autosave: {} })
  const page = computed(() => work.mubuIndex.byId.get(ui.loreActiveId))
  const paragraphs = computed(() => readingSections(work.mubuIndex.children.get(page.value.id) || [],
    id => work.mubuIndex.children.get(id) || []).paragraphs)
  const autosave = { composing: false, flushStrict: async () => ({ ok: true }), isCurrent: result => result.ok }
  const control = { decode: async files => files.join(''), selection: null }
  const api = {
    ref, computed, nextTick, watch, onDeactivated() {}, onBeforeUnmount() {}, autosave,
    window: { $msg: { warning: m => warnings.push(m) }, getSelection: () => control.selection },
    loreContentHtml: node => node.html,
    canEditLoreImage: (work, ui, target) => !target.deletedAt && !ui.readMode,
    readerImageFiles: clipboard => clipboard.files,
    prepareReaderImages: files => control.decode(files),
    changeReaderImage: (item, patch) => patch.html,
    saveLoreImageChange(work, ui, node, html) {
      checkpointLore(history, work.mubu)
      node.html = html
      work.mubuRevision++
      return true
    }
  }
  const create = new Function(...Object.keys(api), 'return function useLoreReadingImages' + source)(...Object.values(api))
  const scope = effectScope()
  t.after(() => scope.stop())
  const reader = scope.run(() => create(work, ui, page, paragraphs, (action, id) => opened.push([action, id])))
  reader.fileInput.value = { click() {} }
  return { work, ui, reader, history, warnings, control, opened, autosave, page: page.value, para: paragraphs.value[0] }
}

test('阅读视图的文件、粘贴和拖放分别落到选定节点，重复插入不合并，不创建子项', async t => {
  const { work, reader, para, page, opened } = fixture(t)
  reader.choose()
  await reader.onFiles({ target: { files: [image] } })
  assert.equal(page.html, '沉星港' + image)
  let focused = 0
  reader.reader.value = { focus: () => focused++ }
  reader.selectPart(event(), para)
  assert.equal(focused, 1)
  assert.equal(reader.selectedId.value, para.id)
  reader.selectPart({ target: { closest: () => true } }, page)
  assert.equal(reader.selectedId.value, para.id)
  await reader.onPaste({ ...event(), target: { closest: () => true } })
  assert.equal(para.html, '夜航规则')
  await reader.onPaste(event())
  await reader.onDrop({ dataTransfer: { files: [image] } }, para)
  assert.equal(para.html, '夜航规则' + image + image)
  assert.equal(para.text, '夜航规则')
  assert.equal(work.mubu.length, 5)
  assert.deepEqual(reader.pageNodes.value.map(n => n.id), ['page', 'p'])
  assert.deepEqual(reader.getAllNodes().map(n => n.id), ['page', 'p', 'branch', 'old'])
  const old = work.mubu[3]
  await reader.locate({ node: old, id: old.id, html: old.html, index: 0 })
  assert.deepEqual(opened, [['open', 'old']])
  assert.equal(reader.busy.value, false)
})

test('处理期间换页、还原、修改、删除、移锁或失去编辑权，均不得写到其他节点', async t => {
  for (const invalidate of [
    f => { f.ui.loreActiveId = 'old'; f.ui.loreActiveId = 'page' },
    f => { f.work.tab = 'outline'; f.work.tab = 'lore' },
    f => { f.work.work = { id: 'other' } },
    f => { f.work.mubuRevision++ },
    f => { f.para.html = '新内容' },
    f => { f.para.deletedAt = 1 },
    f => { f.work.mubu[1] = { ...f.para } },
    f => { f.ui.readMode = true }
  ]) {
    const f = fixture(t)
    f.control.decode = async () => { invalidate(f); return image }
    await f.reader.onDrop({ dataTransfer: { files: [image] } }, f.para)
    assert.equal(f.history.past.length, 0)
    assert.equal(f.warnings.length, 1)
    assert.ok(f.work.mubu.every(n => !n.html.includes('<img')))
  }
})

test('缺少粘贴目标、跨段选区、输入法、保存失败和过期文件选择不会改稿', async t => {
  const f = fixture(t)
  const { reader, ui, para, history, control, autosave } = f
  await reader.onPaste(event())
  reader.selectedId.value = para.id
  const endpoint = readPart => ({ nodeType: 1, closest: () => ({ dataset: { readPart } }) })
  control.selection = { anchorNode: endpoint('p'), focusNode: endpoint('page') }
  await reader.onPaste(event())
  control.selection = null
  autosave.composing = true
  await reader.onPaste(event())
  autosave.composing = false
  reader.choose(para)
  ui.loreRestoreTick++
  await reader.onFiles({ target: { files: [image] } })
  assert.equal(reader.selectedId.value, null)
  reader.selectedId.value = para.id
  ui.autosave.pending = 1
  autosave.flushStrict = async () => { throw Error('写入失败') }
  await reader.onPaste(event())
  assert.equal(f.warnings.at(-1), '写入失败')
  assert.equal(history.past.length, 0)
  assert.equal(para.html, '夜航规则')
})

test('仅图节点可移除最后一张。撤销重做只作用在本页插图，普通编辑历史不被接管', async t => {
  const { work, reader, para, history } = fixture(t)
  para.text = ''
  para.html = image
  checkpointLore(history, work.mubu)
  await reader.change({ id: para.id, node: para, html: image }, { html: '' })
  assert.equal(para.html, '')
  const undo = () => reader.onKey({ ...event(), key: 'z', ctrlKey: true })
  await undo()
  assert.equal(para.html, image)
  await undo()
  assert.equal(history.past.length, 1)
  await reader.onKey({ ...event(), key: 'y', ctrlKey: true })
  assert.equal(para.html, '')
})
