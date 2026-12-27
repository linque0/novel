// 分栏归属独立于故事线和正文。x、y、w、h 始终保存展开时的画布坐标。
export const uid = () => crypto.randomUUID()
export const rowKey = 'rowId',
  colKey = 'colId'
export const keyOf = (b) => (b.axis === 'row' ? rowKey : colKey)
export const byAxis = (a, b) => (a.axis === 'row' ? a.y - b.y : a.x - b.x)
export const axes = (bands, matrix, axis) =>
  bands.filter((b) => b.matrix === matrix && b.axis === axis).sort(byAxis)
export function band(axis, title, x, y, w, h, matrix = '', color = '#edc38b', sub = '') {
  const row = axis === 'row'
  return {
    id: uid(),
    axis,
    title,
    sub,
    matrix,
    x,
    y,
    w,
    h,
    color,
    note: '',
    size: row ? 18 : 16,
    font: 'serif',
    fill: color,
    opacity: row ? 5 : matrix ? 0 : 6,
    stroke: color,
    weight: 1,
    style: row ? 'solid' : 'dashed',
    radius: row ? 17 : 8
  }
}
export function setupBook(book) {
  const m = uid()
  const rows = book.tracks.map((t, i) => band('row', t.title, 0, 72 + 190 * i, 1309, 164, m, t.color, t.name))
  const cols = book.chapters.map((c, i) =>
    band('col', '第' + '一二三四五'[i] + '章', 119 + 238 * i, 8, 238, 608, m, '#efe6df', c.name)
  )
  book.areas = [{ id: uid(), name: '第一幕', kind: '分栏容器', closed: false, areaId: '', sample: true }]
  book.bands = [...rows, ...cols]
  for (const b of book.bands) b.areaId = book.areas[0].id
  for (const b of book.bands) b.sample = true
  for (const n of book.nodes.filter((n) => !n.parent)) {
    n.areaId = book.areas[0].id
    n.rowId = rows[n.lane].id
    n.colId = cols[n.col].id
  }
  return book
}
export function hitBands(bands, pt) {
  const hits = bands.filter(
    (b) => !b.off && pt.x >= b.x && pt.y >= b.y && pt.x < b.x + b.w && pt.y < b.y + b.h
  )
  const rev = hits.reverse()
  const pair = rev.find((b) => b.matrix && rev.some((c) => c.matrix === b.matrix && c.axis !== b.axis))
  const pool = pair ? rev.filter((b) => b.matrix === pair.matrix) : rev.filter((b) => !b.matrix)
  return {
    rowId: pool.find((b) => b.axis === 'row')?.id || '',
    colId: pool.find((b) => b.axis === 'col')?.id || ''
  }
}

// 自由拖动可跨过相邻栏。自动让位和小窗口间距仍按上一次整理时的顺序计算，
// 否则拖过另一栏的起点就会突然跳动，并带动未选中的卡片。
const slotStart = (b) => b.slot?.start ?? (b.axis === 'row' ? b.y : b.x)
const slotSize = (b) => b.slot?.size ?? (b.axis === 'row' ? b.h : b.w)
const bySlot = (a, b) => slotStart(a) - slotStart(b)

export function startBandMove(book, band) {
  const group = [band]
  const ids = new Set(group.map((b) => b.id))
  const items = book.nodes.filter((n) => !n.parent && (ids.has(n.rowId) || ids.has(n.colId)))
  const origins = [...group, ...items].map((item) => ({ item, x: item.x, y: item.y }))
  const slots = group.map((b) => ({ b, start: slotStart(b), size: slotSize(b), cross: b.cross || 0 }))
  return (dx, dy) => {
    for (const { b, start, size, cross } of slots) {
      if (!b.matrix) continue
      const row = b.axis === 'row'
      if (!b.slot) b.slot = { start, size }
      b.cross = cross + (row ? dx : dy)
    }
    for (const { item, x, y } of origins) {
      item.x = x + dx
      item.y = y + dy
    }
  }
}

// 用按下时的可见几何做比例映射，预留栏头。每次移动都从原始值计算，避免往返拖动累积误差。
export function startBandResize(b, shown, dir, book, layout) {
  const row = b.axis === 'row'
  const members = book.nodes
    .filter((n) => !n.parent && n[keyOf(b)] === b.id && !n.fixed)
    .map((n) => {
      const r = layout.map.get(n.id)
      return { n, x: n.x, y: n.y, r: r || { x: n.x, y: n.y, w: n.w || 188, h: n.h || 116 } }
    })
  const same =
    book.bands.filter((c) => b.matrix && c.matrix === b.matrix && c.axis === b.axis && c.id !== b.id) || []
  const initialSlot = { start: slotStart(b), size: slotSize(b) }
  const plans = []
  for (const [pos, dim, lo, hi] of [
    ['x', 'w', 'w', 'e'],
    ['y', 'h', 'n', 's']
  ]) {
    if (!dir.includes(lo) && !dir.includes(hi)) continue
    const near = dir.includes(lo),
      start = b[pos],
      size = b[dim],
      span = shown[dim]
    const across = row ? pos === 'x' : pos === 'y'
    const head = across ? (row ? 119 : 50) : 0
    const room = Math.max(1, span - head)
    const sizes = members.map(({ n, r }) => {
      const min = dim === 'w' ? (r.open ? 260 : n.kind === '容器' ? 144 : 116) : r.open ? 154 : 57
      return Math.min(1, min / Math.max(1, r[dim]))
    })
    const minLength = Math.min(
      span,
      Math.max(dim === 'w' ? (row ? 152 : 88) : row ? 64 : 92, head + room * Math.max(0, ...sizes))
    )
    const neighbors = across ? [] : same.filter((c) => (near ? c[pos] < start : c[pos] > start))
    const adjacent = new Set(neighbors.map((c) => c.id))
    const pushed = [
      ...neighbors,
      ...(book?.nodes || []).filter((n) => !n.parent && adjacent.has(n[keyOf(b)]))
    ].map((item) => ({ item, v: item[pos], slot: item.slot?.start }))
    const orthogonal = across
      ? []
      : (book?.bands || [])
          .filter((c) => b.matrix && c.matrix === b.matrix && c.axis !== b.axis)
          .map((item) => ({ item, v: item[pos], size: item[dim] }))
    plans.push((delta) => {
      const diff = Math.max(minLength - span, 36 - size, near ? -delta : delta)
      const shift = near ? -diff : 0
      const ratio = 1 + diff / room
      b[dim] = size + diff
      b[pos] = start + shift
      if (!across && b.matrix) b.slot = { start: initialSlot.start + shift, size: initialSlot.size + diff }
      for (const m of members) {
        const { n, r } = m
        const offset = r[pos] - (shown[pos] + head)
        const extent = r[dim] * ratio
        const target = Math.max(0, Math.min(room + diff - extent, offset * ratio))
        n[pos] = m[pos] + shift + target - offset
        if (r.open) {
          const key = dim === 'w' ? 'openW' : 'openH'
          n[key] = extent
          // 维持当前展开所占的额外空间，避免外框与栏位重复让位。
          n[dim === 'w' ? 'fitW' : 'fitH'] = Math.max(
            1,
            extent - (r[dim] - r[dim === 'w' ? 'baseW' : 'baseH'])
          )
        } else {
          n[dim] = extent
          n[dim === 'w' ? 'fitW' : 'fitH'] = extent
        }
      }
      for (const { item, v, slot } of pushed) {
        const d = near ? -diff : diff
        item[pos] = v + d
        if (item.slot) item.slot.start = slot + d
      }
      for (const { item, v, size } of orthogonal) {
        item[pos] = v + shift
        item[dim] = Math.max(60, size + diff)
      }
    })
  }
  return (dx, dy) => {
    if (b.matrix && !b.slot) b.slot = { start: slotStart(b), size: slotSize(b) }
    let i = 0
    if (/[we]/.test(dir)) plans[i++](dx)
    if (/[ns]/.test(dir)) plans[i](dy)
  }
}

// 收展造成的位移只应用于绘制，不写入故事坐标。
export function drawBands(list, drafts, folded, short) {
  const bands = list.map((b) => ({
    ...b,
    slot: b.slot || { start: slotStart(b), size: slotSize(b) },
    dx: 0,
    dy: 0,
    extra: 0,
    off: folded.includes(b.id)
  }))
  const byId = new Map(bands.map((b) => [b.id, b]))
  const hidden = (n) => byId.get(n.rowId)?.off || byId.get(n.colId)?.off
  for (const b of bands) {
    const row = b.axis === 'row',
      dim = row ? 'h' : 'w',
      base = row ? 'baseH' : 'baseW'
    const old = slotSize(b)
    if (b.off) b[dim] = row ? 46 : 50
    else {
      const members = drafts.filter((r) => !r.n.free && !hidden(r.n) && r.n[keyOf(b)] === b.id)
      b.extra = Math.max(0, ...members.map((r) => r[dim] - r[base]))
      b[dim] += b.extra
    }
    b.delta = b.off ? b[dim] - old : b.extra
  }
  for (const m of new Set(bands.map((b) => b.matrix).filter(Boolean))) {
    const rows = bands.filter((b) => b.matrix === m && b.axis === 'row').sort(bySlot),
      cols = bands.filter((b) => b.matrix === m && b.axis === 'col').sort(bySlot)
    const dense = short && rows.every((b) => b.sample)
    let dy = dense ? -10 : 0,
      dx = 0
    for (const [i, b] of rows.entries()) {
      const gap = rows[i + 1] ? slotStart(rows[i + 1]) - slotStart(b) - slotSize(b) : 0
      b.y += dy
      b.dy = dy
      dy += b.delta
      if (dense) dy -= Math.min(19, Math.max(0, gap - 7))
    }
    for (const b of cols) {
      b.x += dx
      b.dx = dx
      dx += b.delta
    }
    for (const b of rows) b.w = Math.max(144, b.w + dx)
    for (const b of cols) b.h = Math.max(68, b.h + dy)
  }
  const offset = (n, r = {}) => {
    const row = byId.get(n.rowId),
      col = byId.get(n.colId)
    const grow = !n.free && r.baseW != null
    const dw = grow ? Math.max(0, r.w - r.baseW) : 0,
      dh = grow ? Math.max(0, r.h - r.baseH) : 0
    return { x: col ? col.dx + (col.extra - dw) / 2 : 0, y: row ? row.dy + (row.extra - dh) / 2 : 0 }
  }
  return { bands, byId, offset, hidden }
}
