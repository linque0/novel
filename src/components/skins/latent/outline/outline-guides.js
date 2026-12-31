// 世界坐标与背景点阵共用基距。缩小时仅减少绘制的点数，不重排原稿。
export const GRID_STEP = 24

export function selectionBox(cards) {
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity
  for (const r of cards) {
    x = Math.min(x, r.x)
    y = Math.min(y, r.y)
    right = Math.max(right, r.x + r.w)
    bottom = Math.max(bottom, r.y + r.h)
  }
  return cards.length ? { x, y, w: right - x, h: bottom - y } : null
}

const axes = [
  { key: 'x', size: 'w', cross: 'y', breadth: 'h' },
  { key: 'y', size: 'h', cross: 'x', breadth: 'w' }
]

// 抓取时建立同层快照。移动帧只扫可视范围，避免读响应式节点或做两两比较。
function axisRefs({ key, size, cross, breadth }, cards) {
  return cards.map(r => ({
    start: r[key], center: r[key] + r[size] / 2, end: r[key] + r[size],
    low: r[cross], high: r[cross] + r[breadth]
  }))
}

function nearest(axis, refs, rect, target, radius) {
  const { key, size, cross, breadth } = axis
  const start = target[key], end = start + rect[size], center = (start + end) / 2
  const low = target[cross], high = low + rect[breadth]
  let left, before, right, after, hit, best = radius
  const line = (a, b, u, v, gap = false) => key === 'x'
    ? { x1: a, y1: b, x2: u, y2: v, gap }
    : { x1: b, y1: a, x2: v, y2: u, gap }
  for (const r of refs) {
    const edge = r.start - start, mid = r.center - center, far = r.end - end
    const score = Math.min(Math.abs(edge), Math.abs(mid), Math.abs(far))
    if (score <= best) {
      best = score
      const at = Math.abs(edge) === score ? 'start' : Math.abs(mid) === score ? 'center' : 'end'
      hit = { delta: at === 'start' ? edge : at === 'center' ? mid : far,
        guides: [line(r[at], Math.min(low, r.low), r[at], Math.max(high, r.high))] }
    }
    if (r.low >= high || r.high <= low) continue
    if (r.end <= start) {
      if (!left || r.end > left.end) { before = left; left = r }
      else if (!before || r.end > before.end) before = r
    }
    if (r.start >= end) {
      if (!right || r.start < right.start) { after = right; right = r }
      else if (!after || r.start < after.start) after = r
    }
  }
  // 插在中间或接在两端，分别寻找最近一对相同的空隙。
  function gap(delta, a, b, c, d) {
    if (Math.abs(delta) > best || b <= a || d <= c) return
    best = Math.abs(delta)
    const y = (low + high) / 2
    hit = { delta, guides: [line(a, y, b, y, true), line(c, y, d, y, true)] }
  }
  if (left && right) {
    const delta = (right.start + left.end - end - start) / 2
    gap(delta, left.end, start + delta, end + delta, right.start)
  }
  if (before && left) {
    const delta = left.start - before.end - (start - left.end)
    gap(delta, before.end, left.start, left.end, start + delta)
  }
  if (right && after) {
    const delta = right.start - end - (after.start - right.end)
    gap(delta, end + delta, right.start, right.end, after.start)
  }
  return hit
}

export function guideDrag(box, candidates, zoom, snap) {
  const refs = axes.map(axis => axisRefs(axis, candidates))
  const radius = 5 / zoom
  return (dx, dy) => {
    const target = { x: box.x + dx, y: box.y + dy }
    const guides = [], move = { guides }
    axes.forEach((axis, i) => {
      const key = axis.key
      const match = nearest(axis, refs[i], box, target, radius)
      const amount = target[key] - box[key]
      const pos = match ? target[key] + match.delta : snap(target[key])
      move['d' + key] = amount === 0 ? 0 : pos - box[key]
      if (match && (amount !== 0 || match.delta === 0)) guides.push(...match.guides)
    })
    return move
  }
}
