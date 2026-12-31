// 正文和目录是同一棵树的两种呈现。空节点仍要能从目录打开。
export function readingSections(children, childrenOf) {
  const paragraphs = [], branches = []
  for (const child of children) {
    const nested = childrenOf(child.id)
    if (!nested.length && (child.text?.trim() || child.html)) {
      paragraphs.push(child)
      continue
    }
    let summary = ''
    for (const item of nested) {
      const part = item.text?.trim()
      if (part) summary += (summary ? ' ' : '') + part.slice(0, 80)
      if (summary.length >= 80) break
    }
    branches.push({
      id: child.id, no: String(branches.length + 1).padStart(2, '0'),
      text: child.text?.trim() || '（空节点）', desc: summary.slice(0, 80)
    })
  }
  return { paragraphs, branches }
}

// 作者可能直接把一整段写在节点上。长文、多行和配图按正文排版，避免截断或重复。
export function isReadingTitle(node) {
  const text = node.text?.trim()
  return Boolean(text && text.length <= 48 && !/[\r\n]/.test(text) && !/<(?:img|br)\b/i.test(node.html || ''))
}
