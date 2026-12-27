// readMode、focusMode 仍由当前窗口的 UI store 持有。异常组合按只读处理。
export function editorMode(ui) {
  return ui.readMode ? 'read' : ui.focusMode ? 'focus' : 'edit'
}

// 主窗的工具栏与工作台是 Teleport 两侧的兄弟组件。按 UI 实例共享一次阅读的返回目标。
const readingOrigins = new WeakMap()

// 保存守卫会暂时把选中章退回原值。此时不能凭选中章判断是否已回到写作位置。
export function beginReadingNavigation(ui, work, id) {
  const origin = readingOrigins.get(ui)
  const owner = work.work
  if (!ui.readMode || !origin || origin.workId !== owner?.id || id === origin.chapterId) return null
  const current = () => ui.readMode && work.work === owner && readingOrigins.get(ui) === origin
  const navigation = {
    exitMode: null,
    get cancelled() { return !!this.exitMode || !current() },
    finish() {
      if (origin.navigation !== this) return
      origin.navigation = null
      if (this.exitMode && current()) switchEditorMode(ui, work, this.exitMode)
    }
  }
  origin.navigation = navigation
  return navigation
}

export function switchEditorMode(ui, work, mode) {
  if (!['edit', 'read', 'focus'].includes(mode)) return
  if (mode === 'read' && !ui.readMode) {
    readingOrigins.set(ui, { workId: work.work?.id, chapterId: work.selChapterId })
  } else if (mode !== 'read') {
    const origin = readingOrigins.get(ui)
    const chapter = ui.readMode && work.tab === 'chapters' && origin && origin.workId === work.work?.id
      ? work.liveChapters.find(ch => ch.id === origin.chapterId) : null
    if (chapter) {
      if (origin.navigation) {
        origin.navigation.exitMode = mode
        return
      }
      if (work.selChapterId !== chapter.id) {
        origin.pending = mode
        // 仅请求切章。保存或移交守卫可能同步撤回选择，获准之前不能放开只读。
        work.selChapterId = chapter.id
        if (work.selChapterId !== chapter.id) return
      }
      work.selVolumeId = chapter.volumeId ?? null
    }
    readingOrigins.delete(ui)
  }
  ui.focusMode = mode === 'focus'
  ui.readMode = mode === 'read'
}

export function finishReadingReturn(ui, work) {
  const origin = readingOrigins.get(ui)
  if (!origin?.pending) return
  const next = origin.pending
  origin.pending = null
  if (ui.readMode && origin.workId === work.work?.id && origin.chapterId === work.selChapterId) {
    switchEditorMode(ui, work, next)
  }
}

export function canManageChapters(ui, navigationOnly) {
  return !navigationOnly && editorMode(ui) === 'edit'
}

export function canEditManuscript(ui, popped, handing, refreshing) {
  return editorMode(ui) !== 'read' && !popped && !handing && !refreshing
}

export function writingBookmarkFor(work, position) {
  if (!position?.chapterId || position.chapterId !== work.selChapterId) return null
  return position.workId && position.workId !== work.work?.id ? null : position
}

export function editorEscapeAction(event, { mode, composing, overlay, drawer, search }) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.repeat ||
      event.isComposing || event.keyCode === 229 || composing || overlay) return null
  if (drawer) return 'drawer'
  if (mode === 'read' || mode === 'focus') return 'exit'
  return search ? 'search' : null
}

export function guardDirectoryEvent(event) {
  if (event.type !== 'contextmenu' && !['Delete', 'Backspace', 'F2'].includes(event.key)) return
  // 检索框保留原生文本编辑，按键不再冒泡到宿主删除命令。
  event.stopPropagation()
  if (!event.target?.closest?.('input, textarea, [contenteditable="true"]')) event.preventDefault()
}
