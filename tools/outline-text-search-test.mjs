// In-memory matching, DOM range boundaries and sidebar handlers only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { compileScript, parse } from '@vue/compiler-sfc'
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { outlineMatchRanges, searchOutlineRows } from '../src/components/skins/latent/outline/outline-search.js'

const row = (id, fields = {}) => ({
  n: { id, kind: 'event', ...fields }, type: '事件', mtype: fields.mtype,
  tags: fields.tags || [], label: fields.title || id
})
const marked = parts => parts.filter(p => p.mark).map(p => p.text)
test('标题、标签、被折叠子项正文、旧富文本，排除回收项和已废弃的箭头', () => {
  const rows = [
    row('a', { title: 'Sail', fold: true, kind: 'container' }),
    row('b', { parentId: 'a', text: '海面吹来一阵潮湿的风，sail 归航', mtype: '伏笔' }),
    row('c', { tags: ['sea-SAIL'] }),
    row('d', { html: '<p><b>Sa</b>il</p>' }),
    row('e', { html: '<b title="sail">其他</b>' }),
    row('f', { deletedAt: 1, text: 'sail' }),
    row('g', { kind: 'arrow', title: 'sail' })
  ]
  const before = structuredClone(rows)
  const { count, hits } = searchOutlineRows(rows, ' sAiL ', '全部', 4)
  assert.equal(count, 4)
  assert.deepEqual(marked(hits[0].heading), ['Sail'])
  assert.deepEqual(hits.slice(1).map(h => marked(h.excerpt)), [['sail'], ['SAIL'], ['Sail']])
  assert.deepEqual(searchOutlineRows(rows, 'sail', '伏笔', 10).hits.map(m => m.n.id), ['b'])
  assert.deepEqual(rows, before)
  rows[1].n.text = '新内容'
  rows[3].n.html = '<b>新内容</b>'
  assert.equal(searchOutlineRows(rows, 'sail', '全部', 1).count, 2)
  assert.equal(searchOutlineRows(rows, '新内容', '全部', 1).hits.length, 1)
})

test('仅渲染可见命中，字面量、可疑 HTML 和正则符号均保留为纯文本', () => {
  const rows = Array.from({ length: 1000 }, (_, i) => row('n' + i, { text: '<img><script>.*(</script>' }))
  const { hits, count } = searchOutlineRows(rows, '.*(', '全部', 40)
  assert.equal(count, 1000)
  assert.equal(hits.length, 40)
  assert.deepEqual(marked(hits[0].excerpt), ['.*('])
  assert.equal(searchOutlineRows(rows, ' ', '全部', 40).count, 0)
})

test('大纲高亮支持裸文本和跨格式文字，不跨段落、换行，且不改写节点', () => {
  const text = data => Object.freeze({ nodeType: 3, data })
  const el = (tagName, ...childNodes) => ({ nodeType: 1, tagName, childNodes })
  const start = text('蓝色的海'), end = text('潮声')
  const root = el('DIV', start, el('B', end), el('P', text('海')), el('P', text('潮')),
    text('海'), el('BR'), text('潮'))
  root.ownerDocument = {
    createRange: () => ({
      setStart(node, at) { this.start = [node, at] },
      setEnd(node, at) { this.end = [node, at] }
    })
  }
  const [range, ...extra] = outlineMatchRanges(root, '海潮')
  assert.equal(extra.length, 0)
  assert.deepEqual(range.start, [start, 3])
  assert.deepEqual(range.end, [end, 1])
  assert.equal(outlineMatchRanges(root, '海').length, 3)
  assert.equal(outlineMatchRanges(root, '').length, 0)
})

test('侧栏输入法选词不跳转，Enter 经过保存守卫，清空和画布查询互不干扰', async () => {
  const filename = 'OutlineSidebar.vue'
  const file = new URL('../src/components/skins/latent/outline/' + filename, import.meta.url)
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename })
  const { scriptSetupAst } = compileScript(descriptor, { id: 'side', inlineTemplate: true })
  const script = scriptSetupAst.filter(s => s.type !== 'ImportDeclaration')
    .map(s => descriptor.scriptSetup.content.slice(s.start, s.end)).join('\n')
  const work = reactive({
    outlineView: 'text', selOlnodeId: 'old', work: { id: 'w' }, canvasFocusTick: 0, canvasPrefs: {},
    liveOlnodes: () => [{ id: 'old', kind: 'container', fold: true }, { id: 'new', parentId: 'old', text: '海潮' }]
  })
  const workspace = { narrow: ref(true), textQuery: ref(''), textLocate: ref(0), close: () => { closed++ } }
  let closed = 0, allow = false
  const env = {
    computed, ref, watch, nextTick, searchOutlineRows, OUTLINE_LAYOUT_KEY: 'layout', onMounted() {},
    useWorkStore: () => work, useUiStore: () => ({}), useAiStore: () => ({}), useOutlineEditor: () => ({}),
    inject: key => key === 'layout' ? workspace : action => allow && action()
  }
  const s = new Function(...Object.keys(env), script + '\nreturn { q, searchInput, searchKey }')(...Object.values(env))
  s.searchInput.value = { focus() {} }
  s.q.value = '海潮'
  const enter = { key: 'Enter', target: s.searchInput.value, preventDefault() {}, stopPropagation() {} }
  s.searchKey(enter)
  assert.equal(work.selOlnodeId, 'old')
  allow = true
  s.searchKey({ ...enter, isComposing: true })
  assert.equal(work.selOlnodeId, 'old')
  assert.equal(closed, 0)
  s.searchKey(enter)
  assert.equal(work.selOlnodeId, 'new')
  assert.equal(closed, 1)
  assert.equal(workspace.textLocate.value, 1)
  assert.equal(work.canvasFocusTick, 0)
  work.outlineView = 'canvas'
  assert.equal(s.q.value, '')
  s.q.value = 'a'
  work.outlineView = 'text'
  assert.equal(s.q.value, '海潮')
  s.searchKey({ ...enter, key: 'Escape' })
  assert.equal(s.q.value, '')
  work.outlineView = 'canvas'
  assert.equal(s.q.value, 'a')
  work.work.id = 'new'
  await nextTick()
  assert.equal(s.q.value, '')
})
