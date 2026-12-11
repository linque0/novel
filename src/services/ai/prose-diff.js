// Return ordered edit ranges in UTF-16 coordinates, without splitting Unicode code points.
export function proseEdits(before, after) {
  const left = Array.from(before), right = Array.from(after)
  const offsets = [0]
  for (const char of left) offsets.push(offsets.at(-1) + char.length)
  let start = 0, end = left.length, nextEnd = right.length
  while (start < end && start < nextEnd && left[start] === right[start]) start++
  while (end > start && nextEnd > start && left[end - 1] === right[nextEnd - 1]) { end--; nextEnd-- }
  if (end === start && nextEnd === start) return []
  const n = end - start, m = nextEnd - start
  if (!n || !m || n * m > 4_000_000) {
    const beforeChange = before.slice(offsets[start], offsets[end])
    const afterChange = right.slice(start, nextEnd).join('')
    if (n && m) {
      for (const ratio of [.5, .25, .75, .125, .375, .625, .875]) {
        const pivotIndex = start + Math.max(0, Math.floor(n * ratio) - 16)
        if (pivotIndex + 32 > end) continue
        const pivot = offsets[pivotIndex] - offsets[start]
        const anchor = beforeChange.slice(pivot, offsets[pivotIndex + 32] - offsets[start])
        if (beforeChange.indexOf(anchor) !== pivot || beforeChange.indexOf(anchor, pivot + 1) >= 0) continue
        const at = afterChange.indexOf(anchor)
        if (at < 0 || afterChange.indexOf(anchor, at + 1) >= 0) continue
        const shift = (edits, offset) => edits.map(edit => ({ ...edit, from:edit.from + offset, to:edit.to + offset }))
        return [
          ...shift(proseEdits(beforeChange.slice(0, pivot), afterChange.slice(0, at)), offsets[start]),
          ...shift(proseEdits(beforeChange.slice(pivot + anchor.length), afterChange.slice(at + anchor.length)), offsets[start] + pivot + anchor.length),
        ]
      }
    }
    return [{ from: offsets[start], to: offsets[end], text: afterChange }]
  }
  const scores = new Uint32Array((n + 1) * (m + 1)), stride = m + 1
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const index = i * stride + j
      scores[index] = left[start + i] === right[start + j] ? scores[index + stride + 1] + 1
        : Math.max(scores[index + stride], scores[index + 1])
    }
  }
  const edits = []
  let i = 0, j = 0
  while (i < n || j < m) {
    if (i < n && j < m && left[start + i] === right[start + j]) { i++; j++; continue }
    const from = i, nextFrom = j
    do {
      if (i < n && (j === m || scores[(i + 1) * stride + j] >= scores[i * stride + j + 1])) i++
      else j++
    } while ((i < n || j < m) && !(i < n && j < m && left[start + i] === right[start + j]))
    edits.push({ from: offsets[start + from], to: offsets[start + i], text: right.slice(start + nextFrom, start + j).join('') })
  }
  return edits
}
