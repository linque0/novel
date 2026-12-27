// 旧片段的正文偶尔以重复的标题行开头。只整理拼板摘要，不回写原文。
export function cardContent(note) {
  const raw = String(note.body ?? '').trimStart()
  const firstBreak = raw.indexOf('\n')
  const repeatedTitle = firstBreak >= 0 && raw.slice(0, firstBreak).trim() === note.title
  const body = (repeatedTitle ? raw.slice(firstBreak + 1) : raw).trim()
  const hasImages = !!note.images?.length
  const hasSources = !!note.webLinks?.length
  return {
    body,
    titleOnly: !body && !hasImages && !hasSources,
    showFooter: !!(note.tags?.length || note.links?.length)
  }
}

// 顶行只留一个状态文案。固定由图钉的锁定状态独立表达。
export function cardStatus({ dragging, editing, hasDraft, selected }) {
  if (dragging) return '拖动中'
  if (editing) return '编辑中'
  if (hasDraft) return '有草稿'
  return selected ? '已选中' : ''
}
