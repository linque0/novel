import assert from 'node:assert/strict'
import { computed, reactive } from 'vue'
import { planLoreMove } from '../src/services/lore-move.js'
import { loreSortColumns } from '../src/services/lore-sort-layout.js'
import { layoutLoreTree } from '../src/services/lore-tree-layout.js'
import { starterLoreEntries } from '../src/services/lore-entries.js'
import * as loreCore from '../src/services/lore-core.js'

const source = [
  { id: 'a', parentId: null, sortOrder: 0 },
  { id: 'b', parentId: null, sortOrder: 1000 },
  { id: 'child', parentId: 'a', sortOrder: 0 },
  { id: 'leaf', parentId: 'child', sortOrder: 0 }
]
assert.equal(typeof loreCore.indexLoreTree, 'function', 'the shared tree index is available')
const deleted = { id: 'deleted', parentId: 'a', deletedAt: 1 }
const sibling = { id: 'first', parentId: 'a', sortOrder: -1 }
const tree = loreCore.indexLoreTree([deleted, ...source, sibling])
assert.deepEqual(tree.live.map(node => node.id), ['first', 'a', 'child', 'leaf', 'b'])
assert.deepEqual(tree.children.get(null).map(node => node.id), ['a', 'b'])
assert.deepEqual(loreCore.loreDescendants(tree.children, 'a').map(node => node.id), ['first', 'child', 'leaf'])
assert.ok(!tree.byId.has('deleted'))
assert.strictEqual(tree.children.get('a')[1], source[2])

const state = reactive({ nodes: structuredClone(source) })
const indexed = computed(() => loreCore.indexLoreTree(state.nodes))
const initial = indexed.value
state.nodes[2].text = 'Edited'
assert.strictEqual(indexed.value, initial)
state.nodes[2].parentId = 'b'
assert.deepEqual(indexed.value.children.get('b').map(node => node.id), ['child'])
state.nodes[2].deletedAt = 1
assert.ok(!indexed.value.byId.has('child'))
state.nodes[2].deletedAt = null
state.nodes.push({ id: 'new', parentId: 'b', sortOrder: -1 })
assert.deepEqual(indexed.value.children.get('b').map(node => node.id), ['new', 'child'])
state.nodes = [{ id: 'other', sortOrder: 0 }]
assert.deepEqual(indexed.value.live.map(node => node.id), ['other'])

assert.equal(typeof loreCore.loreViewportIndices, 'function', 'the viewport can retain an offscreen editing row')
assert.deepEqual(loreCore.loreViewportIndices([0, 35, 85, 105, 170, 200], 86, 45, 0, [0]), [0, 2, 3])
assert.deepEqual(loreCore.loreViewportIndices([0, 35, 85, 105, 170, 200], 86, 45, 50, [4]), [1, 2, 3, 4])
assert.deepEqual(loreCore.loreViewportIndices([0], 0, 200, 0, []), [])

// 聚焦后竖线从当前根行开始，第一列的圆点落在直属子项的位置。
const desktop = { baseGuideX: 62, baseBulletX: 80.5, indentStep: 22, indentLimit: Infinity, maxParentDepth: 3 }
const focused = loreSortColumns(desktop, 4)
assert.deepEqual([0, 1, 2].map(depth => focused.childOf(depth).x), [62, 84, 106])
assert.equal(focused.childOf(0).bulletX, desktop.baseBulletX + 22)
assert.equal(focused.childOf(1).bulletX, desktop.baseBulletX + 44)

// 窄窗八层条目仍有独立的吸附列，最右列不能碰到已封顶的折叠键和圆点。
const narrow = { baseGuideX: 29.5, baseBulletX: 50, indentStep: 16, indentLimit: 4, maxParentDepth: 7 }
const compact = loreSortColumns(narrow, 4)
const columns = Array.from({ length: 8 }, (_, i) => compact.childOf(i))
assert.ok(compact.compact)
assert.ok(columns.every(({ x }, i) => x >= 4 && x < 29.5 + 4 * 16 && (!i || x > columns[i - 1].x)))
assert.equal(columns.at(-1).bulletX, 50 + 4 * 16)

const move = (id, target, mode) => planLoreMove(source, id, target, mode, { allowRoot: true })
assert.deepEqual(move('a', 'b', 'inside').find(row => row.id === 'a'), { id: 'a', parentId: 'b', sortOrder: 0 })
assert.deepEqual(move('child', null, 'root').find(row => row.id === 'child'), { id: 'child', parentId: null, sortOrder: 2000 })
assert.deepEqual(move('child', 'a', 'before').find(row => row.id === 'child'), { id: 'child', parentId: null, sortOrder: 0 })
assert.deepEqual(move('a', 'leaf', 'inside'), [])
assert.deepEqual(move('a', 'a', 'before'), [])
assert.deepEqual(move('a', 'b', 'before'), [])
assert.deepEqual(planLoreMove(source, 'a', 'b', 'inside'), [])

const branch = [
  ...source,
  { id: 'deep', parentId: 'leaf', sortOrder: 0 },
  { id: 'next', parentId: 'a', sortOrder: 1000 }
]
const scoped = { allowRoot: true, scopeRootId: 'child' }
for (const [id, target, mode] of [
  ['child', 'b', 'after'], ['leaf', 'child', 'outdent'], ['leaf', null, 'root'],
  ['leaf', 'child', 'before'], ['leaf', 'child', 'after'], ['leaf', 'next', 'inside'],
  ['deep', 'a', 'lift'], ['deep', 'child', 'lift'], ['next', 'child', 'inside']
]) assert.deepEqual(planLoreMove(branch, id, target, mode, scoped), [], mode)
const lift = { ...scoped, referenceId: 'leaf', side: 'after' }
assert.deepEqual(planLoreMove(branch, 'deep', 'a', 'lift', { ...lift, referenceId: 'child' }), [])
const promoted = { id: 'deep', parentId: 'child', sortOrder: 1000 }
assert.deepEqual(planLoreMove(branch, 'deep', 'child', 'lift', lift), [promoted])
assert.deepEqual(planLoreMove(branch, 'deep', 'child', 'inside', scoped), [promoted])
assert.deepEqual(planLoreMove(branch, 'leaf', 'child', 'after', { allowRoot: true }), [
  { id: 'leaf', parentId: 'a', sortOrder: 1000 },
  { id: 'next', parentId: 'a', sortOrder: 2000 }
])

const entries = new Map([
  ['a', { children: ['child'], imageWidth: 0 }],
  ['b', { children: [], imageWidth: 0 }],
  ['child', { children: ['leaf'], imageWidth: 650 }],
  ['leaf', { children: [], imageWidth: 0 }]
])
const sizes = new Map([['a', { width: 100, height: 70 }], ['child', { width: 650, height: 260 }]])
const layout = mode => layoutLoreTree(['a', 'b'], entries, new Set(), sizes, { mode, centerWidth: 88, centerHeight: 44 })
const single = layout('single')
assert.ok(single.nodes.every(node => node.x > single.center.x))
const double = layout('double')
const at = id => double.nodes.find(node => node.id === id)
assert.ok(at('a').x > double.center.x && at('b').x + at('b').width < double.center.x)
assert.ok(at('leaf').x > at('child').x + at('child').width)
assert.ok(double.edges.every(edge => /^[M][^C]+$/.test(edge.d)))
const doubleCurve = layoutLoreTree(['a', 'b'], entries, new Set(), sizes, { mode: 'double', edgeStyle: 'curve', centerWidth: 88, centerHeight: 44 })
assert.ok(doubleCurve.edges.every(edge => /^M-?\d+ -?\d+C/.test(edge.d)))
assert.ok(double.bounds.x < at('b').x)

let next = 0
const seeds = starterLoreEntries('work', () => 'entry-' + ++next, 10)
assert.deepEqual(seeds.map((row) => row.text), [
  '地理与场所', '社会与势力', '规则与禁忌', '历史与纪年',
  '物件与线索', '民俗与信仰', '科技与造物', '生灵与异类',
  '能力与体系', '典籍与传闻', '货币与资源', '事件与伏笔'
])
assert.ok(seeds.every((row, index) => row.parentId === null && row.workId === 'work' && row.sortOrder === index * 1000 && row.kind))
console.log('自由条目的移动、工作中心布局和起步分类通过')
