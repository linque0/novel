import { restoreWritingSelection } from './writing-position-core.js'
import { aliasesOf } from './character-tags.js'
import { chapterPlainText } from './chapter-search.js'
import { referenceTargets } from './lore-core.js'

// 每个工作台只登记当前窗口的旁查面板。关闭、切书、卸载不留下稿件或写作位置。
const hosts = new WeakMap()

export function bindWritingPreview(work, show) {
  hosts.set(work, show)
  return () => { if (hosts.get(work) === show) hosts.delete(work) }
}

export function requestWritingPreview(work, target) {
  return hosts.get(work)?.({ ...target, workId: target.workId ?? work.work?.id }) ?? false
}

export function captureWritingOrigin(work, editor, host) {
  const chapter = work.activeChapter
  if (!chapter || chapter.workId !== work.work?.id || chapter.id !== work.selChapterId ||
      !editor || editor.isDestroyed || !host) return null
  const { from, to } = editor.state.selection
  return {
    workId: chapter.workId, chapterId: chapter.id, selection: { from, to },
    scrollTop: host.scrollTop, scrollLeft: host.scrollLeft, host, editor,
    doc: editor.state.doc, content: chapter.content, editable: editor.isEditable
  }
}

export function returnToWriting(origin, work, editor, readOnly) {
  const chapter = work.activeChapter
  if (!origin || work.tab !== 'chapters' || work.work?.id !== origin.workId ||
      chapter?.workId !== origin.workId || chapter.id !== origin.chapterId || chapter.deletedAt ||
      work.selChapterId !== origin.chapterId) return 'changed'
  if (readOnly || !origin.editable || !editor?.isEditable || editor.isDestroyed) return 'readonly'
  if (editor !== origin.editor || !origin.host.isConnected) return 'changed'
  if (origin.doc !== editor.state.doc || chapter.content !== origin.content) {
    // 原章已有新修改，使用编辑器仍然有效的当前选区。
    editor.view.focus()
    return 'changed'
  }

  const { from, to } = restoreWritingSelection(origin, editor.state.doc.content.size)
  const selection = editor.state.selection
  if (from !== selection.from || to !== selection.to) editor.commands.setTextSelection({ from, to })
  // view.focus 会将保留的 ProseMirror 选区同步回 DOM，不插入撤销步骤。
  editor.view.focus()
  origin.host.scrollTop = origin.scrollTop
  origin.host.scrollLeft = origin.scrollLeft
  return 'restored'
}

// 前文按距当前章由近到远排列。人物和设定先列双链、显式关系和正文中提及的条目。
export function referenceChoices(work, current, kind, filter = '') {
  const workId = work.work?.id
  if (!workId || !current || current.workId !== workId) return []
  const q = filter.trim().toLowerCase()
  const visible = row => row.workId === workId && !row.deletedAt
  const items = []
  if (kind === 'chapter') {
    const chapters = work.liveChapters.filter(visible)
    const at = chapters.findIndex(row => row.id === work.selChapterId)
    const earlier = at > 0 ? chapters.slice(0, at).reverse() : []
    for (const c of [...earlier, ...chapters.slice(Math.max(0, at))]) {
      const title = c.title || '未命名章节'
      if (title.toLowerCase().includes(q)) items.push({ workId, kind, id: c.id, title })
    }
    return items
  }
  const chapter = current.kind === 'chapter'
    ? work.liveChapters.find(row => visible(row) && row.id === current.id) : work.activeChapter
  const source = chapter && visible(chapter) ? chapter : null
  const mentions = (current.body + '\n' + chapterPlainText(source)).toLowerCase()
  const linked = new Set(referenceTargets({ html: source?.fmt === 'html' ? source.content : '', text: mentions })
    .filter(t => t.kind === kind).map(t => t.id))
  for (const link of work.liveLoreLinks || []) {
    if (link.fromKind === current.kind && link.fromId === current.id && link.toKind === kind) linked.add(link.toId)
    if (link.toKind === current.kind && link.toId === current.id && link.fromKind === kind) linked.add(link.fromId)
  }
  const rows = kind === 'character' ? work.liveCharacters : work.liveMubu()
  for (const row of rows.filter(visible)) {
    const title = kind === 'character' ? row.name || '未命名人物' : (row.text || '未命名节点').split('\n')[0].slice(0, 48)
    const keys = [title, ...aliasesOf(row)]
    if (q && ![...keys, row.text, ...(row.tags || [])].join(' ').toLowerCase().includes(q)) continue
    const related = linked.has(row.id) || keys.some(key => key && mentions.includes(key.toLowerCase()))
    items.push({ workId, kind, id: row.id, title, related })
  }
  return items.sort((a, b) => Number(b.related) - Number(a.related))
}

export function consumePreviewEscape(event, doc) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return false
  // 正文右键菜单监听 window 冒泡，焦点仍可能停在编辑器，不能只看 event.target。
  if (doc && Array.from(doc.querySelectorAll('.ctx-menu')).some(menu => menu.getClientRects().length)) return false
  event.preventDefault()
  event.stopImmediatePropagation()
  return !event.repeat
}
