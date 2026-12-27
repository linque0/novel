// 节点引用是编辑时的快照身份。撤销、切书或移交后，旧 DOM 不得按相同 ID 写入新记录。
export function createOutlineEditor(work, ui, locked, panel = '') {
  const [type, bookId, entityId] = panel.split(':')
  const live = n => !!work.work?.id && n.workId === work.work.id && !n.deletedAt && n.kind !== 'arrow'
  const find = id => id && work.olnodes.find(n => n.id === id && live(n)) || null
  const children = parent => work.olnodes.filter(n => live(n) && n.parentId === parent.id && n !== parent)
    .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))

  function reason(node) {
    if (!work.work?.id || work.work.deletedAt || (node && find(node.id) !== node)) return '作品或节点已变化，请重新打开'
    if (ui.readMode || ui.autosave?.restoring || work.olBoardReadOnly) return '当前为只读模式'
    if (work.aiApplying) return '正在应用 AI 修改，暂时只读'
    if (type && (type !== 'outline' || bookId !== work.work.id || (entityId && entityId !== node?.id)))
      return '此窗口只供查阅，请到主窗口或大纲窗口编辑'
    if (locked('outline', '') || (node && locked('outline', node.id))) return '大纲已在其他窗口打开，当前只读'
    if (work.tab === 'chapters' && locked('chapter', work.selChapterId)) return '本章已在其他窗口打开，当前只读'
    return ''
  }

  function write(node, change) {
    if (!node || reason(node)) return false
    if (typeof change.title === 'string') {
      if (node.kind === 'anchor' || change.title === (node.title || '')) return false
      work.olnodePushUndo()
      work.olnodeSetTitle(node.id, change.title)
    } else {
      const { text, html } = change
      if (typeof text !== 'string') return false
      if (html === undefined ? node.html != null : typeof html !== 'string') return false
      if (text === (node.text || '') && (html === undefined || html === node.html)) return false
      work.olnodePushUndo()
      work.olnodeSetRich(node.id, text, html)
    }
    return true
  }

  function quick(chapter, expected, text) {
    if (!chapter || chapter !== work.activeChapter || chapter.deletedAt || chapter.workId !== work.work?.id ||
        reason(expected) || locked('chapter', chapter.id) || work.olnodeByRef(chapter.id) !== expected ||
        expected?.html != null || expected?.outlineNature === 'written' || typeof text !== 'string') return false
    if (!expected && !text.trim()) return false
    // ensureChapterAnchor 可能返回未代理的新增行，重新取 Store 中的当前引用。
    if (!expected && !work.ensureChapterAnchor(chapter.id)) return false
    return write(expected || work.olnodeByRef(chapter.id), { text })
  }

  async function leave(node, autosave) {
    if (autosave.composing) throw Error('请先完成输入法组字')
    const owner = work.work
    const blocked = reason(node)
    const pending = node && autosave.hasPending('olnodes', node.id)
    if (blocked) {
      if (pending) throw Error(blocked)
      return
    }
    if (!pending && !ui.autosave.error && !ui.autosave.saving) return
    const saved = await autosave.flushStrict()
    if (work.work !== owner || reason(node) || !autosave.isCurrent(saved))
      throw Error('编辑位置或保存状态已变化，请重试')
  }

  return { find, children, reason, write, quick, leave }
}
