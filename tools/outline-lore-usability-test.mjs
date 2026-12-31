// 仅调用无副作用的布局与展示函数，不导入应用、Store 或数据库。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeOutlineWidth, outlineLayout } from '../src/components/skins/latent/outline/outline-layout.js'
import { readingSections, isReadingTitle } from '../src/components/skins/latent/lore/lore-reader.js'
import { hiddenLoreAncestors, loreWidths } from '../src/components/skins/latent/lore/lore-layout.js'

test('桌面大纲默认显示左右停靠栏，窄窗使用抽屉', () => {
  const open = { leftOpen: true, rightOpen: true }
  assert.equal(normalizeOutlineWidth('left'), 220)
  assert.equal(normalizeOutlineWidth('right'), 318)
  assert.deepEqual(outlineLayout({ width: 1440, ...open }), {
    narrow: false, left: 220, right: 318, canvas: 814
  })
  assert.deepEqual(outlineLayout({ width: 960, ...open }), {
    narrow: true, left: 0, right: 0, canvas: 904
  })
})

test('设定目录保留自定义宽度，收起或切至窄窗时显示侧轨', () => {
  const desktop = { view: 'write', innerWidth: 1440 }
  assert.deepEqual(loreWidths(desktop), { nav: 220, list: 0, detail: 0, narrow: false })
  assert.equal(loreWidths({ ...desktop, navWidth: 347 }).nav, 347)
  assert.equal(loreWidths({ ...desktop, navWidth: 347, navClosed: true }).nav, 40)
  assert.deepEqual(loreWidths({ view: 'write', innerWidth: 820 }), { nav: 40, list: 0, detail: 0, narrow: true })
})

test('阅读页只展示一次叶子段落，图片、空条目和多层目录均可到达', () => {
  const children = [
    { id: 'a', text: '一段话' }, { id: 'b', text: '下级' },
    { id: 'c', text: '', html: '<img class="lore-image">' }, { id: 'd', text: '' }
  ]
  const before = structuredClone(children)
  const { paragraphs, branches } = readingSections(children, id => id === 'b' ? [{text:'分支'.repeat(80)}] : [])
  assert.deepEqual(paragraphs.map(item => item.id), ['a','c'])
  assert.deepEqual(branches.map(item => item.id), ['b','d'])
  assert.equal(branches[0].desc.length, 80)
  assert.deepEqual(children, before)
  assert.equal(isReadingTitle(children[0]), true)
  for (const node of [children[2], {text:'甲\n乙'}, {text:'长'.repeat(49)}, {text:'标题',html:'标题<br>文字'}]) {
    assert.equal(isReadingTitle(node), false)
  }
})

test('设定路径按实测宽度逐级折叠，优先保留直属上级和当前节点', () => {
  const widths = [68, 86, 162.5, 39]
  assert.equal(hiddenLoreAncestors(widths, 355.5, 42), 0)
  assert.equal(hiddenLoreAncestors(widths, 355, 42), 1)
  assert.equal(hiddenLoreAncestors(widths, 243.5, 42), 2)
  assert.equal(hiddenLoreAncestors(widths, 243, 42), 3)
  assert.equal(hiddenLoreAncestors(widths, 25, 42), 3)
  assert.equal(hiddenLoreAncestors([600], 180, 42), 0)
  assert.equal(hiddenLoreAncestors([], 0, 42), 0)
})
