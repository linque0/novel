// 只用内存对象和纯函数，不加载 Vue 组件、数据库、存储或应用入口。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { focusShelfEditor, openShelfBook, runShelfAction, shelfProgress, shelfShortcut, shelfWritingAction } from '../src/services/shelf-writing.js'
import { resolveWritingChapter } from '../src/services/writing-position-core.js'

const volumes = [
  { id: 'v2', sortOrder: 10 },
  { id: 'v0', sortOrder: -1, deletedAt: 2 },
  { id: 'v1', sortOrder: 0 }
]
const chapters = [
  { id: 'c3', volumeId: 'v2', title: '第二卷的开头', sortOrder: 0 },
  { id: 'orphan', volumeId: 'v0', title: '失去分卷', sortOrder: -10 },
  { id: 'c2', volumeId: 'v1', sortOrder: 20 },
  { id: 'gone', volumeId: 'v1', sortOrder: -2, deletedAt: 3 },
  { id: 'c1', volumeId: 'v1', title: '首章', sortOrder: 20 },
  { id: 'loose', volumeId: null, sortOrder: 0 }
]
const bundle = { volumes, chapters }

test('多卷按目录排序，同序按 ID，已删章跳过，失去分卷的章与未分卷排在最后', () => {
  const expected = ['c1', 'c2', 'c3', 'orphan', 'loose']
  expected.forEach((chapterId, i) => {
    const result = shelfProgress('a', bundle, { chapterId })
    assert.equal(result.chapterRank, i + 1)
    assert.equal(result.chapterCount, expected.length)
    assert.equal(result.firstChapter.id, chapterId)
  })
  const point = shelfProgress('a', bundle, { chapterId: 'c3' })
  assert.deepEqual(shelfWritingAction('a', point), { intent: 'resume', label: '继续写作', title: '第二卷的开头' })
})

test('位置失效、已删或缺失回退到可用首章，空标题不等于空书', () => {
  for (const position of [null, { chapterId: 'gone' }, { chapterId: 'missing' }]) {
    const point = shelfProgress('a', bundle, position)
    assert.equal(point.firstChapter.id, 'c1')
    assert.equal(point.chapterRank, 1)
  }
  const point = shelfProgress('a', bundle, { chapterId: 'loose' })
  assert.equal(shelfWritingAction('a', point).title, '未命名章节')
})

test('切作品、无结果、读取中或失败不提供开章操作，只有当书确认为零章才可开始', () => {
  const empty = shelfProgress('a', { volumes, chapters: [chapters[3]] }, null)
  assert.equal(empty.chapterCount, 0)
  assert.equal(empty.firstChapter, null)
  assert.equal(shelfWritingAction('a', empty).label, '开始第一章')
  assert.equal(shelfWritingAction('a', empty).intent, 'start')
  assert.equal(shelfWritingAction('b', empty).intent, null)
  assert.equal(shelfWritingAction(null, empty).intent, null)
  assert.equal(shelfWritingAction('a', null).intent, null)
  assert.equal(shelfWritingAction('a', {}).intent, null)
  assert.equal(shelfWritingAction('a', { workId: 'a', progressFailed: true }).intent, 'retry')
})

function memoryWork({ volumes = [], chapters = [], position } = {}) {
  return {
    opens: 0, additions: [], closes: 0, work: null, activeChapter: null,
    liveVolumes: volumes, liveChapters: [...chapters],
    async open(id, options) {
      assert.equal(options, undefined, '开书时不传显式章 ID，以便恢复选区')
      this.opens++
      this.work = { id }
      this.activeChapter = resolveWritingChapter({ volumes, chapters: this.liveChapters }, position)
    },
    async addChapter(volumeId, title) {
      this.additions.push({ volumeId, title })
      this.activeChapter = { id: 'started', title, volumeId: volumeId === 'orphans' ? null : volumeId }
      this.liveChapters.push(this.activeChapter)
      return this.activeChapter
    },
    async closeWork() { this.work = null; this.closes++ }
  }
}

test('普通浏览、菜单和过期的续写请求不建章', async () => {
  const work = memoryWork()
  assert.equal(await openShelfBook(work, 'a'), null)
  assert.equal(await openShelfBook(work, 'a', 'resume'), null)
  assert.deepEqual(work.additions, [])
})

test('明确开始沿用第一可用卷，未建卷时尊重未分卷选择', async () => {
  for (const volumeId of ['v1', 'orphans']) {
    const work = memoryWork({ volumes: volumeId === 'orphans' ? [] : [{ id: 'v1' }, { id: 'v2' }] })
    assert.equal(await openShelfBook(work, 'a', 'start'), 'started')
    assert.deepEqual(work.additions, [{ volumeId, title: '第一章' }])
  }
})

test('以打开后的实际章节为准，过期的空书按钮不增章，续写使用加载时的最新位置', async () => {
  const work = memoryWork({ volumes, chapters: chapters.filter(c => !c.deletedAt), position: { chapterId: 'c3' } })
  assert.equal(await openShelfBook(work, 'a', 'start'), 'c3')
  assert.equal(await openShelfBook(work, 'a', 'resume'), 'c3')
  assert.deepEqual(work.additions, [])
})

test('加载时连续点击和重复按键、建章中的重复请求共用一个待完成动作', async () => {
  const busy = { value: false }
  const work = memoryWork()
  let releaseOpen, releaseAdd, enteredAdd
  const loading = new Promise(resolve => { releaseOpen = resolve })
  const adding = new Promise(resolve => { releaseAdd = resolve })
  const started = new Promise(resolve => { enteredAdd = resolve })
  const { open, addChapter } = work
  work.open = async id => { await loading; await open.call(work, id) }
  work.addChapter = async (...args) => { enteredAdd(); await adding; return addChapter.apply(work, args) }
  const run = () => runShelfAction(busy, () => openShelfBook(work, 'a', 'start'))
  const first = run()
  assert.equal(busy.value, true)
  const duplicates = [run(), run()]
  releaseOpen()
  await started
  duplicates.push(run())
  releaseAdd()
  assert.deepEqual(await Promise.all([first, ...duplicates]), ['started', undefined, undefined, undefined])
  assert.equal(work.opens, 1)
  assert.equal(work.additions.length, 1)
  assert.equal(busy.value, false)
})

test('打开失败、建章失败都解锁，只有仍为空的已打开作品正常关回书架', async () => {
  const busy = { value: false }
  const work = memoryWork()
  const { open, addChapter } = work
  const run = () => runShelfAction(busy, () => openShelfBook(work, 'a', 'start'))
  work.open = async () => { throw new Error('load') }
  await assert.rejects(run(), /load/)
  assert.equal(busy.value, false)
  assert.equal(work.closes, 0)
  work.open = open
  work.addChapter = async () => { throw new Error('add') }
  await assert.rejects(run(), /add/)
  assert.equal(work.closes, 1)
  assert.equal(busy.value, false)
  work.addChapter = addChapter
  assert.equal(await run(), 'started')
  assert.equal(work.additions.length, 1)
})

test('已建章后发生失败，保留现有章，重试不重复建章', async () => {
  const work = memoryWork()
  const busy = { value: false }
  const { addChapter } = work
  work.addChapter = async (...args) => { await addChapter.apply(work, args); throw new Error('after') }
  const run = () => runShelfAction(busy, () => openShelfBook(work, 'a', 'start'))
  await assert.rejects(run(), /after/)
  assert.equal(work.closes, 0)
  assert.equal(await run(), 'started')
  assert.equal(work.additions.length, 1)
})

test('作品切换或被移入回收站时不能向其写入', async () => {
  for (const row of [{ id: 'b' }, { id: 'a', deletedAt: 1 }, null]) {
    const work = memoryWork()
    work.open = async () => { work.work = row }
    await assert.rejects(openShelfBook(work, 'a', 'start'), /不可用/)
    assert.equal(work.additions.length, 0)
  }
})

test('首章和续写只聚焦本次打开的可见可写正文，保留已取得焦点的控件', async () => {
  const work = memoryWork()
  work.tab = 'chapters'
  const body = {}
  const doc = { body, activeElement: body }
  const dom = { ownerDocument: doc, isConnected: true, getClientRects: () => [{}] }
  let focused = 0
  const editor = { isEditable: true, view: { dom, focus() { focused++ } } }
  const chapterId = await openShelfBook(work, 'a', 'start')
  focusShelfEditor(work, 'a', chapterId, editor)
  assert.equal(focused, 1)
  focusShelfEditor(work, 'a', await openShelfBook(work, 'a', 'resume'), editor)
  assert.equal(focused, 2)
  focusShelfEditor(work, 'b', chapterId, editor)
  focusShelfEditor(work, 'a', 'other', editor)
  focusShelfEditor(work, 'a', chapterId, { ...editor, isDestroyed: true })
  focusShelfEditor(work, 'a', chapterId, { ...editor, isEditable: false })
  focusShelfEditor(work, 'a', chapterId, { ...editor, view: { ...editor.view, dom: { ...dom, getClientRects: () => [] } } })
  focusShelfEditor({ ...work, tab: 'outline' }, 'a', chapterId, editor)
  doc.activeElement = { tagName: 'BUTTON' }
  focusShelfEditor(work, 'a', chapterId, editor)
  assert.equal(focused, 2)
})

test('轮播区域才接收快捷键，Tab 聚焦按钮后回车及输入框、菜单、组字和其他控件受保护，仅方向键可连发', () => {
  const stage = {}
  for (const key of ['ArrowLeft', 'ArrowRight', 'Enter', '/']) {
    const event = { key, target: stage, currentTarget: stage }
    assert.equal(shelfShortcut(event, false), key)
    assert.equal(shelfShortcut(event, true), null)
    for (const tagName of ['BUTTON', 'INPUT', 'TEXTAREA', 'SELECT', 'MENU', 'DIALOG']) {
      assert.equal(shelfShortcut({ ...event, target: { tagName } }, false), null)
    }
    assert.equal(shelfShortcut({ ...event, repeat: true }, false), key.startsWith('Arrow') ? key : null)
    for (const flag of ['isComposing', 'defaultPrevented', 'altKey', 'ctrlKey', 'shiftKey', 'metaKey']) {
      assert.equal(shelfShortcut({ ...event, [flag]: true }, false), null)
    }
    assert.equal(shelfShortcut({ ...event, keyCode: 229 }, false), null)
  }
  assert.equal(shelfShortcut({ key: 'Tab', target: stage, currentTarget: stage }, false), null)
})
