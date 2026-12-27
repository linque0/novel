import { countWords, stripTags } from './wordcount.js'
import { proseEdits } from './ai/prose-diff.js'

// 旧快照未保存 fmt。只在缺少标记时推断，纯文本中允许出现 HTML 示例。
export function revisionFormat({ fmt, content = '' }) {
  if (['html', 'text', 'md'].includes(fmt)) return fmt
  if (/^\s*<(?:p|div|h[1-6]|ul|ol|blockquote|pre|table|span|strong|em|b|i|u|br|hr)(?:\s|\/?>)/i.test(content)) return 'html'
  return /^(?:#{1,6}\s|>\s|[-*+]\s|\d+\.\s)|\*\*.+?\*\*|\[.+?\]\(.+?\)/m.test(content) ? 'md' : 'text'
}

export function revisionText(row) {
  const content = typeof row.content === 'string' ? row.content : ''
  return revisionFormat(row) === 'html' ? stripTags(content).replace(/^\n|\n$/g, '') : content
}

export function revisionBody(row) {
  if (typeof row.content !== 'string') throw new Error('此版本缺少正文，无法恢复')
  return { content: row.content, fmt: revisionFormat(row), wordCount: countWords(revisionText(row)) }
}

export function textToEditorHtml(text) {
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return '<p>' + escaped.replace(/\r\n?|\n/g, '</p><p>') + '</p>'
}

// 从当前正文到所选版本。文字相同但标记不同时，展示原文中的格式差异。
export function revisionDiff(current, selected) {
  let before = revisionText(current)
  let after = revisionText(selected)
  const markup = before === after && current.content !== selected.content
  if (markup) {
    before = String(current.content ?? '')
    after = String(selected.content ?? '')
  }
  const parts = []
  let offset = 0
  for (const { from, to, text } of proseEdits(before, after)) {
    if (from > offset) parts.push({ kind: 'same', text: before.slice(offset, from) })
    if (to > from) parts.push({ kind: 'remove', text: before.slice(from, to) })
    if (text) parts.push({ kind: 'add', text })
    offset = to
  }
  if (offset < before.length) parts.push({ kind: 'same', text: before.slice(offset) })
  return { parts, markup, sameText: before === after }
}
