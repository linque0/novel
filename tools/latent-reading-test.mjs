// 仅内存样本。测试只加载纯函数，控件由普通对象表示。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  appearanceChapters, characterInitial, characterRelations, createRosterPositions, profileBiographies, profileFields
} from '../src/components/skins/latent/characters/character-reading.js'
import { createCharacterDraft } from '../src/services/character-biographies.js'
import { cardContent, cardStatus } from '../src/components/skins/latent/snippets/snippet-reading.js'
import { boardGroups, noteView } from '../src/components/skins/latent/snippets/snippet-model.js'
import { effectiveSettingControl, keepPendingPreferences } from '../src/components/skins/latent/settings/settings-target.js'

test('空档案隐藏空字段与默认小传，编辑和草稿仍有原值', () => {
  const fields = Object.freeze({ 一句话: '旧记录', 籍贯: '  \n', 年龄: '', 次数: 0 })
  const person = { name: '  𠮷芸', fields, content: ' ', biographies: [{ id: 'b', content: '' }] }
  assert.equal(characterInitial(person.name), '𠮷')
  assert.equal(characterInitial('  '), '人')
  assert.deepEqual(profileBiographies(person), [])
  assert.deepEqual(profileFields(fields, false), [['次数', 0]])
  assert.deepEqual(profileFields(fields, true), [['籍贯', '  \n'], ['年龄', ''], ['次数', 0]])
  assert.deepEqual(createCharacterDraft(person).fields, fields)
  assert.equal(createCharacterDraft(person).biographies.length, 2)
})

test('长小传按原顺序保留段落、换行和自定义标题', () => {
  const long = '远岛的灯光。'.repeat(6000)
  const rows = profileBiographies({ content: '序\n首夜\n\n' + long, biographies: [
    { id: 'b', title: '回家', content: '' }, { id: 'c', title: '下卷', content: '天明' }
  ] })
  assert.deepEqual(rows.map(row => row.id), ['primary', 'b', 'c'])
  assert.deepEqual(rows[0].paragraphs, ['序\n首夜', long])
  assert.equal(rows[1].title, '回家')
})

test('只列当前人物的双向关系，出场按卷章顺序去重，能识别跨行内标记的名字', () => {
  const person = { id: 'a', name: '沈林', aliases: '小林 / 木木' }
  const cast = [person, { id: 'b', name: '小文' }, { id: 'c', name: '舅舅' }]
  const relations = [
    { id: 'r1', fromId: 'c', toId: 'a', label: '家人' },
    { id: 'r2', fromId: 'a', toId: 'b', label: '同学' },
    { id: 'r3', fromId: 'b', toId: 'c', label: '邻居' }
  ]
  assert.deepEqual(characterRelations('a', cast, relations).map(r => [r.dir, r.otherTitle, r.label]),
    [['in', '舅舅', '家人'], ['out', '小文', '同学']])
  const chapters = [
    { id: 'c9', content: '<p>沈<em>林</em>走了。</p>', fmt: 'html' },
    { id: 'c3', content: '<p>沈</p><p>林</p>', fmt: 'html' },
    { id: 'c1', content: '小林、木木、沈林。', fmt: 'text' },
    { id: 'c8', content: '木木', fmt: 'text' }
  ]
  assert.deepEqual(appearanceChapters(person, chapters).map(row => row.id), ['c9', 'c1', 'c8'])
  assert.deepEqual(appearanceChapters({}, chapters), [])
  chapters[0].content = '<p>天亮了。</p>'
  assert.deepEqual(appearanceChapters(person, chapters).map(row => row.id), ['c1', 'c8'])
})

test('名录切换筛选还原各自位置，换作品后不串用', () => {
  const position = createRosterPositions()
  const all = ['one', '', '', '']
  const tag = ['one', '', '', '灯塔']
  const role = ['one', '', '灯塔', '']
  assert.equal(position(all, tag, 4180), 0)
  assert.equal(position(tag, role, 309), 0)
  assert.equal(position(role, tag, 22), 309)
  assert.equal(position(tag, all, 444), 4180)
  const other = ['two', '', '', '']
  assert.equal(position(all, other, 5100), 0)
  assert.equal(position(other, tag, 888), 0)
})

const note = fields => noteView({ id: 'n1', content: '潮汐', createdAt: 123456, ...fields })
test('标题卡、空白正文和重复标题不补空提示，只有标签或有效关联才需要底栏', () => {
  for (const content of ['潮汐', '潮汐\n\n  ', '潮汐\n\n潮汐\r\n  ']) {
    assert.deepEqual(cardContent(note({ content })), { body: '', titleOnly: true, showFooter: false })
  }
  assert.equal(cardContent(note({ links: [{ kind: 'chapter', id: '' }] })).showFooter, false)
  assert.equal(cardContent(note({ links: [{ kind: 'mubu', id: 'child' }] })).showFooter, true)
  assert.equal(cardContent(note({ tags: ['海'] })).showFooter, true)
})

test('图片未加载和仅有网址的卡片仍保留媒体层，跨栏不改原文与分组', () => {
  const image = note({ tags: ['海', '风'], images: [{ assetId: 'img' }] })
  const source = note({ id: 'n2', webLinks: [{ url: 'https://example.test' }] })
  const text = note({ id: 'n3', content: '潮汐\n\n潮汐\n\n海边\n风声' })
  const groups = boardGroups([image, source, text], ['海', '风'])
  const original = structuredClone(groups)
  assert.equal(cardContent(image).titleOnly, false)
  assert.equal(cardContent(source).titleOnly, false)
  assert.equal(cardContent(text).body, '海边\n风声')
  assert.deepEqual(groups.map(g => g.notes.map(n => n.id)), [['n1'], ['n1'], ['n2', 'n3']])
  assert.deepEqual(groups, original)
})

test('卡片顶行不堆叠状态，固定和选中可共存', () => {
  assert.equal(cardStatus({}), '')
  assert.equal(cardStatus({ selected: true, pinned: true }), '已选中')
  assert.equal(cardStatus({ hasDraft: true, selected: true }), '有草稿')
  assert.equal(cardStatus({ editing: true, hasDraft: true }), '编辑中')
  assert.equal(cardStatus({ dragging: true, selected: true }), '拖动中')
})

const control = (attrs = {}, props = {}) => ({ getAttribute: key => attrs[key] ?? null, tabIndex: 0, ...props })
test('搜索跳到生效的主题、缩放档位或自定义滑杆，避开禁用按钮', () => {
  const off = control({ 'aria-checked': 'false' }, { tabIndex: -1 })
  const on = control({ 'aria-checked': 'true' })
  const disabled = control({ 'aria-checked': 'true' }, { disabled: true })
  for (const key of ['darkMode', 'panelTheme']) {
    assert.equal(effectiveSettingControl([off, disabled, on], key), on)
  }
  const current = control({ 'aria-pressed': 'true' })
  const slider = control({}, { type: 'range' })
  assert.equal(effectiveSettingControl([control(), current, slider], 'uiFontScale'), current)
  assert.equal(effectiveSettingControl([control(), slider], 'uiFontScale'), slider)
  const font = control({ 'data-pref': 'editorLatin' })
  assert.equal(effectiveSettingControl([control(), font], 'editorLatin'), font)
  assert.equal(effectiveSettingControl([off, disabled, control({ 'aria-disabled': 'true' })], 'absent'), undefined)
})

test('外观写入失败后跨窗重读保留待写选择，部分重试成功后只保留失败项，不改草稿', () => {
  const snipDrafts = Object.freeze({ compose: { title: '未完成', body: '海' } })
  const ui = { editorFont: 'song', editorLatin: 'none', theme: 'night', snipDrafts,
    prefsDirty: { editorFont: 'kai', editorLatin: 'playfair', topbarAutoHide: false } }
  keepPendingPreferences(ui)
  assert.deepEqual([ui.editorFont, ui.editorLatin, ui.topbarAutoHide], ['kai', 'playfair', false])
  delete ui.prefsDirty.editorFont
  Object.assign(ui, { editorFont: 'hei', editorLatin: 'none', theme: 'xuan' })
  keepPendingPreferences(ui)
  assert.deepEqual([ui.editorFont, ui.editorLatin, ui.theme], ['hei', 'playfair', 'xuan'])
  assert.equal(ui.snipDrafts, snipDrafts)
})
