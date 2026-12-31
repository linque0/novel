import { highlightChapterSegments } from '../../../../services/chapter-search.js'
import { stripTags } from '../../../../services/wordcount.js'

// 兼容只有 HTML 的旧记录。正常双字段使用正文，避免搜索到富文本属性。
const bodyCache = new WeakMap()
function bodyOf(node) {
  const raw = node.text || node.html || ''
  const html = !node.text && !!node.html
  const cached = bodyCache.get(node)
  if (cached && cached.raw === raw && cached.html === html) return cached
  const text = html ? stripTags(raw) : raw
  const body = { raw, html, text, lower: text.toLowerCase() }
  bodyCache.set(node, body)
  return body
}

// 平铺搜索，包含折叠容器中的节点。只为当前批次生成高亮摘要。
export function searchOutlineRows(rows, query, type, limit) {
  const term = query.trim().toLowerCase()
  const hits = []
  let count = 0
  if (term) for (const row of rows) {
    const { n, label, tags } = row
    if (n.deletedAt || n.kind === 'arrow') continue
    if (type !== '全部' && row.type !== type && row.mtype !== type) continue
    const body = bodyOf(n)
    const at = body.lower.indexOf(term)
    const tag = tags.find(t => t.toLowerCase().includes(term))
    if (at < 0 && !tag && !label.toLowerCase().includes(term)) continue
    if (++count > limit) continue
    const start = Math.max(0, at - 8)
    const end = at + term.length + 24
    const excerpt = at < 0 ? (tag ? '#' + tag : '') :
      (start ? '…' : '') + body.text.slice(start, end).replace(/[\r\n]/g, ' ') + (end < body.text.length ? '…' : '')
    hits.push({
      ...row,
      heading: highlightChapterSegments(label, [term]),
      excerpt: excerpt ? highlightChapterSegments(excerpt, [term]) : []
    })
  }
  return { hits, count }
}

// 富文本区可混排裸文本、行内样式和段落。只建立 Range，不触碰浏览器选区和原始 HTML。
const breaks = new Set(['DIV', 'P', 'BR', 'LI', 'BLOCKQUOTE', 'PRE', 'TR', 'TD', 'TH', 'HR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6'])
export function outlineMatchRanges(root, query) {
  const term = query.trim().toLowerCase()
  if (!term) return []
  const spans = []
  let text = ''
  function visit(node) {
    if (node.nodeType === 3) {
      if (!node.data) return
      spans.push({ node, start: text.length })
      text += node.data
    } else if (node.nodeType === 1) {
      const block = breaks.has(node.tagName)
      if (block) text += '\n'
      for (const child of node.childNodes) visit(child)
      if (block) text += '\n'
    }
  }
  visit(root)
  const lower = text.toLowerCase()
  const ranges = []
  let i = 0
  // 长条目中搜索常用单字时，限制浏览器实时维护的 Range 数量。
  for (let at = lower.indexOf(term); at >= 0 && ranges.length < 512; at = lower.indexOf(term, at + term.length)) {
    while (spans[i + 1]?.start <= at) i++
    const start = spans[i]
    const end = at + term.length
    while (spans[i + 1]?.start < end) i++
    const last = spans[i]
    if (!start || end - last.start > last.node.data.length) continue
    const range = root.ownerDocument.createRange()
    range.setStart(start.node, at - start.start)
    range.setEnd(last.node, end - last.start)
    ranges.push(range)
  }
  return ranges
}
