// 未设置展示偏好的旧引用继续显示本卡笔记。隐藏或固定摘录时，不再回退到正文。
export function citationSummary(node, note, live, placeholder) {
  const view = node.citeDisplay
  switch (view?.mode) {
    case 'title': return ''
    case 'excerpt': return typeof view.excerpt==='string' ? view.excerpt : ''
    case 'live': return live() || '来源暂不可用'
    default: return note() || placeholder()
  }
}

export function visibleCardSummary(node, expanded, sources) {
  if (expanded || node.readerCover) return ''
  if (node.kind==='container') return sources.container(node)
  if (node.kind==='cite') return sources.card(node)
  return sources.plain(node) || sources.sub(node)
}
