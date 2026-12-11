import { proseEdits } from './prose-diff.js'

const protectedMark = mark => /^(?:dl|dlLink|link|note|annotation)$/i.test(mark.type.name)
const protectionMessage = '候选改动了双链、批注或其他受保护内容，请保留这些文字后再采纳。'

function protectedEdit(doc, from, to) {
  if (from === to) {
    const position = doc.resolve(from)
    return position.nodeBefore?.marks.some(mark => protectedMark(mark) && mark.isInSet(position.nodeAfter?.marks || []))
  }
  let found = false
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.isAtom && !node.isText && node.type.name !== 'hardBreak') found = true
    if (node.isText && node.marks.some(protectedMark) && pos < to && pos + node.nodeSize > from) found = true
  })
  return found
}

function textPieces(doc, from, to) {
  const pieces = []
  let lastBlockEnd = null
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.isTextblock || (node.isLeaf && node.isBlock)) {
      if (lastBlockEnd !== null) pieces.push({ char: '\n', from: Math.min(to, lastBlockEnd), to: Math.min(to, Math.max(from, pos + Number(!node.isLeaf))) })
      lastBlockEnd = pos + node.nodeSize - Number(!node.isLeaf)
    }
    if (node.isText) {
      for (let i = Math.max(pos, from); i < Math.min(pos + node.nodeSize, to); i++) pieces.push({ char: node.text[i - pos], from:i, to:i+1 })
    } else if (node.isLeaf) {
      pieces.push({ char: node.type.name === 'hardBreak' ? '\n' : '\uFFFC', from:pos, to:pos+node.nodeSize })
    }
  })
  return pieces
}

export function buildProsePatch(state, { from, to }, replacement) {
  const { doc, schema } = state
  if (protectedEdit(doc, from, from) && from === to) return { reason: protectionMessage }
  const clean = text => text.replace(/\r\n?/g, '\n').replace(/\n{2,}/g, '\n')
  const read = (node, a, b) => node.textBetween(a, b, '\n', leaf => leaf.type.name === 'hardBreak' ? '\n' : '\uFFFC')
  const original = read(doc, from, to)
  const edits = proseEdits(original, clean(replacement))
  const pieces = textPieces(doc, from, to)
  if (pieces.map(part => part.char).join('') !== original) return { reason: protectionMessage }
  const ranges = edits.map(edit => {
    const start = edit.from === 0 ? from : pieces[edit.from]?.from ?? to
    const end = edit.from === edit.to ? start : pieces[edit.to - 1].to
    return { from: start, to: end, text: edit.text }
  })
  if (ranges.some(range => protectedEdit(doc, range.from, range.to))) return { reason: protectionMessage }
  const tr = state.tr
  try {
    for (const edit of ranges.reverse()) {
      const node = doc.nodeAt(edit.from)
      const marks = (node?.isText ? node.marks : doc.resolve(edit.from).marks()).filter(mark => !protectedMark(mark))
      if (edit.from !== edit.to) tr.delete(edit.from, edit.to)
      let at = edit.from
      const lines = edit.text.split('\n')
      for (let i = 0; i < lines.length; i++) {
        if (i) { tr.split(at); at += 2 }
        if (lines[i]) { tr.insert(at, schema.text(lines[i], marks)); at += lines[i].length }
      }
    }
    const newFrom = tr.mapping.map(from, -1), newTo = tr.mapping.map(to, 1)
    if (read(tr.doc, newFrom, newTo) !== clean(replacement)) return { reason: '此段正文的结构无法无损合并，请在对照中手工调整。' }
  } catch {
    return { reason: '此段正文的结构无法无损合并，请在对照中手工调整。' }
  }
  return { transaction: tr }
}
