// 用编辑区内的节点路径记录光标。打开文件选择器后，浏览器选区可能已转移。
// 选中一段文字时在其后插入，不用图片覆盖选区。
export function imagePoint(root, range) {
  if (!range || !root.contains(range.endContainer)) {
    return { path: [], offset: root.childNodes.length }
  }
  let node = range.endContainer, offset = range.endOffset
  const parent = node.nodeType === 1 ? node : node.parentElement
  const link = parent?.closest('a, [data-dl-target]')
  if (link && root.contains(link)) {
    node = link.parentNode
    offset = Array.prototype.indexOf.call(node.childNodes, link) + 1
  }
  const path = []
  while (node !== root) {
    path.unshift(Array.prototype.indexOf.call(node.parentNode.childNodes, node))
    node = node.parentNode
  }
  return { path, offset }
}

// 只在副本上构造插入后的 HTML。原稿和可编辑 DOM 均保持不动，直到保存守卫放行。
export function insertAtImagePoint(root, point, imageHtml) {
  const copy = root.cloneNode(true)
  const node = point.path.reduce((el, index) => el.childNodes[index], copy)
  const range = root.ownerDocument.createRange()
  range.setStart(node, point.offset)
  range.collapse(true)
  const images = range.createContextualFragment(imageHtml)
  const last = images.querySelectorAll('img')
  if (!last.length) throw Error('没有可插入的图片')
  range.insertNode(images)
  return { html: copy.innerHTML, index: Array.prototype.indexOf.call(copy.querySelectorAll('img'), last[last.length - 1]) }
}

// 快照撤销会重新装入整个编辑区。用文字、换行和插图占位符找出变更末端，
// 避免浏览器把光标退到文首，也不把原图地址拼进比较串。
function editorUnits(root) {
  const nodes = []
  let text = ''
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const part = n.nodeType === Node.TEXT_NODE ? n.data : n.tagName === 'IMG' ? '\ufffc' : n.tagName === 'BR' ? '\n' : ''
    if (!part) continue
    nodes.push({ node: n, start: text.length, length: part.length })
    text += part
  }
  return { text, nodes }
}

export function historyCaret(root) {
  if (root.ownerDocument.activeElement !== root) return
  const before = editorUnits(root).text
  return () => {
    if (!root.isConnected || root.ownerDocument.activeElement !== root) return
    const { text, nodes } = editorUnits(root)
    let i = 0
    while (i < before.length && i < text.length && before[i] === text[i]) i++
    if (i === before.length && i === text.length) return
    let a = before.length, b = text.length
    while (a > i && b > i && before[a - 1] === text[b - 1]) { a--; b-- }
    const hit = nodes.find(n => n.start + n.length >= b)
    if (!hit) return
    const range = root.ownerDocument.createRange()
    if (hit.node.nodeType === Node.TEXT_NODE) range.setStart(hit.node, b - hit.start)
    else if (b === hit.start) range.setStartBefore(hit.node)
    else range.setStartAfter(hit.node)
    range.collapse(true)
    const selection = root.ownerDocument.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
  }
}
