// 只使用内存中的窗口状态与键盘事件，不加载应用、仓储或浏览器。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  editorMode, switchEditorMode, finishReadingReturn, writingBookmarkFor,
  canEditManuscript, canManageChapters, editorEscapeAction, guardDirectoryEvent
} from '../src/services/editor-mode.js'
import { restoreWritingSelection } from '../src/services/writing-position-core.js'

function workspace() {
  return {
    ui: { readMode: false, focusMode: false, sidePanelOpen: true, rightPanelOpen: false },
    work: {
      tab: 'chapters', work: { id: 'book' }, selVolumeId: 'v', selChapterId: 'a',
      liveChapters: [{ id: 'a', volumeId: 'v' }, { id: 'b', volumeId: null }]
    }
  }
}

test('编辑、阅读和沉浸互斥，切换不更改侧栏偏好', () => {
  const { ui, work } = workspace()
  const original = { ...ui }
  assert.equal(editorMode(ui), 'edit')
  for (const mode of ['focus', 'read', 'focus', 'edit', 'read', 'edit']) {
    switchEditorMode(ui, work, mode)
    assert.equal(editorMode(ui), mode)
    assert.equal(ui.readMode && ui.focusMode, false)
    assert.equal(canEditManuscript(ui, false, false, false), mode !== 'read')
  }
  assert.deepEqual(ui, original)
  assert.equal(editorMode({ readMode: true, focusMode: true }), 'read')
})

test('阅读切章后回到原章、卷与原选区，另一窗口保留自己的位置', () => {
  const main = workspace()
  const panel = workspace()
  const position = { workId: 'book', chapterId: 'a', selection: { from: 27, to: 32 }, scrollTop: 345 }
  panel.work.selChapterId = 'b'
  switchEditorMode(main.ui, main.work, 'read')
  switchEditorMode(panel.ui, panel.work, 'read')
  main.work.selChapterId = 'b'
  main.work.selVolumeId = null
  panel.work.selChapterId = 'a'
  assert.equal(writingBookmarkFor(main.work, position), null)
  switchEditorMode(main.ui, main.work, 'edit')
  assert.equal(main.work.selChapterId, 'a')
  assert.equal(main.work.selVolumeId, 'v')
  const restored = writingBookmarkFor(main.work, position)
  assert.deepEqual(restoreWritingSelection(restored, 90), { from: 27, to: 32 })
  assert.equal(restored.scrollTop, 345)
  assert.equal(editorMode(panel.ui), 'read')
  switchEditorMode(panel.ui, panel.work, 'edit')
  assert.equal(panel.work.selChapterId, 'b')
  assert.equal(panel.work.selVolumeId, null)
})

test('异步切章未获准时保持阅读，原章真正选中后才退出，且只请求一次', () => {
  const { ui, work } = workspace()
  switchEditorMode(ui, work, 'read')
  let selected = 'b'
  const requests = []
  Object.defineProperty(work, 'selChapterId', {
    get: () => selected,
    set: id => requests.push(id) // 模拟同步撤回，稍后由既有守卫决定是否切章。
  })
  work.selVolumeId = null
  switchEditorMode(ui, work, 'focus')
  assert.equal(editorMode(ui), 'read')
  assert.equal(canEditManuscript(ui, false, false, false), false)
  assert.equal(work.selVolumeId, null)
  selected = 'a'
  finishReadingReturn(ui, work)
  assert.equal(editorMode(ui), 'focus')
  assert.deepEqual(requests, ['a'])
  assert.equal(work.selVolumeId, 'v')
})

test('移交未获准期间选中其他章，不误把导航当作退出确认', () => {
  const { ui, work } = workspace()
  switchEditorMode(ui, work, 'read')
  let selected = 'b'
  Object.defineProperty(work, 'selChapterId', {
    get: () => selected,
    set: () => {} // 本次切章被守卫撤回。
  })
  switchEditorMode(ui, work, 'edit')
  selected = 'other'
  finishReadingReturn(ui, work)
  assert.equal(editorMode(ui), 'read')
  selected = 'a'
  finishReadingReturn(ui, work)
  assert.equal(editorMode(ui), 'read')
  switchEditorMode(ui, work, 'edit')
  assert.equal(editorMode(ui), 'edit')
})

test('不会向其他作品或已删除的原章恢复位置', () => {
  for (const anotherBook of [true, false]) {
    const { ui, work } = workspace()
    switchEditorMode(ui, work, 'read')
    work.selChapterId = 'b'
    if (anotherBook) work.work = { id: 'another' }
    else work.liveChapters = work.liveChapters.slice(1)
    switchEditorMode(ui, work, 'edit')
    assert.equal(work.selChapterId, 'b')
    assert.equal(writingBookmarkFor(work, { workId: 'book', chapterId: 'a' }), null)
    if (anotherBook) assert.equal(writingBookmarkFor(work, { workId: 'book', chapterId: 'b' }), null)
  }
})

test('退出阅读和沉浸都不能绕过拆窗锁、移交或远端刷新', () => {
  const { ui, work } = workspace()
  for (const mode of ['read', 'edit', 'focus', 'edit']) {
    switchEditorMode(ui, work, mode)
    for (const locks of [[true, false, false], [false, true, false], [false, false, true]]) {
      assert.equal(canEditManuscript(ui, ...locks), false)
    }
  }
})

test('Esc 只处理一层，已由输入法、旁查或弹窗处理的按键不会再退出', () => {
  const escape = (context, event) => editorEscapeAction({ key: 'Escape', ...event }, context)
  for (const mode of ['read', 'focus']) {
    const state = { mode, search: true }
    for (const event of [{ key: 'Enter' }, { isComposing: true }, { keyCode: 229 }, { repeat: true }, { defaultPrevented: true }]) {
      assert.equal(escape(state, event), null)
    }
    assert.equal(escape({ ...state, composing: true, drawer: true }), null)
    assert.equal(escape({ ...state, overlay: true, drawer: true }), null)
    assert.equal(escape({ ...state, overlay: true }), null)
    assert.equal(escape({ ...state, drawer: true }), 'drawer')
    assert.equal(escape(state), 'exit')
  }
  assert.equal(escape({ mode: 'edit', search: true }), 'search')
  assert.equal(escape({ mode: 'edit' }), null)
})

test('只读目录禁用管理，保留检索输入和方向键导航', () => {
  const { ui, work } = workspace()
  assert.equal(canManageChapters(ui, false), true)
  assert.equal(canManageChapters(ui, true), false)
  switchEditorMode(ui, work, 'read')
  assert.equal(canManageChapters(ui, false), false)
  assert.equal(canManageChapters(ui, true), false)
  function press(key, input = false) {
    const calls = []
    guardDirectoryEvent({
      key, type: key === 'contextmenu' ? 'contextmenu' : 'keydown', target: { closest: () => input },
      stopPropagation: () => calls.push('stop'), preventDefault: () => calls.push('prevent')
    })
    return calls
  }
  for (const key of ['Delete', 'Backspace', 'F2', 'contextmenu']) {
    assert.deepEqual(press(key), ['stop', 'prevent'])
    assert.deepEqual(press(key, true), ['stop'])
  }
  for (const key of ['Enter', 'ArrowDown', 'ArrowUp', 'Escape']) assert.deepEqual(press(key), [])
})
