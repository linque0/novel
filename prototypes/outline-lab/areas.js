import { uid } from './bands.js'
import { bounds, contains, middle } from './layout.js'

// 分栏容器只拥有画布上的分栏、顶层模块和下一级区域。普通容器保留自己的局部坐标。
export function areaPath(book, id) {
  const path = []
  while (id && !path.includes(id)) {
    const current = book.areas?.find((a) => a.id === id)
    if (!current) break
    path.unshift(id)
    id = current.areaId
  }
  return path
}
export function ownerAt(book, n) {
  const ids = [n.rowId, n.colId].map((id) => book.bands.find((b) => b.id === id)?.areaId).filter(Boolean)
  return ids.sort((a, b) => areaPath(book, b).length - areaPath(book, a).length)[0] || ''
}
export function areaContents(book, id) {
  const children = new Set([id])
  const collect = (parent) => {
    for (const a of book.areas)
      if (a.areaId === parent && !children.has(a.id)) {
        children.add(a.id)
        collect(a.id)
      }
  }
  collect(id)
  return {
    bands: book.bands.filter((b) => children.has(b.areaId)),
    nodes: book.nodes.filter((n) => !n.parent && children.has(n.areaId)),
    children: book.areas.filter((a) => a.id !== id && children.has(a.id))
  }
}

// 外圈只描述可见范围，不改变框选坐标或成员的归属。嵌套时给两层边线留出间距。
function padded(rect, gap) {
  return { x: rect.x - gap, y: rect.y - gap, w: rect.w + 2 * gap, h: rect.h + 2 * gap }
}

export function projectAreas(book, layout, scope) {
  layout.areas = []
  layout.cards = []
  if (scope || !book.areas?.length) return layout
  const covered = new Map(),
    hiddenBands = new Set()
  const seen = new Set()
  const visit = (area, depth) => {
    if (seen.has(area.id)) return null
    seen.add(area.id)
    const contents = areaContents(book, area.id)
    const bands = contents.bands.map((b) => layout.byId.get(b.id)).filter(Boolean)
    const boxes = contents.nodes.map((n) => layout.map.get(n.id) || layout.anchors.get(n.id)).filter(Boolean)
    // 已收起的子区域只占一张卡的空间。展开后，外层边界要重新包住全部内容。
    const nested = area.closed
      ? []
      : book.areas
          .filter((a) => a.areaId === area.id)
          .map((a) => visit(a, depth + 1))
          .filter(Boolean)
    const visible = [...bands.filter((b) => b.areaId === area.id)]
    for (const n of contents.nodes)
      if (n.areaId === area.id) {
        const r = layout.map.get(n.id) || layout.anchors.get(n.id)
        if (r) visible.push(r)
      }
    const geom = nested.length
      ? [...visible, ...nested.map((c) => c.card || c.outline)]
      : [...bands, ...boxes]
    if (!geom.length && !contents.bands.length) return null
    const box = bounds(geom.length ? geom : contents.bands)
    // 记录框选时外框与内容之间的间距。整体拖动、折叠栏或换窗口时跟随内容。
    const outline = area.inset
      ? {
          x: box.x - area.inset.left,
          y: box.y - area.inset.top,
          w: Math.max(96, box.w + area.inset.left + area.inset.right),
          h: Math.max(54, box.h + area.inset.top + area.inset.bottom)
        }
      : box
    const hasCorner =
      bands.some((b) => b.axis === 'row') &&
      bands.some((b) => b.axis === 'col') &&
      !bands.some((b) => (b.axis === 'row' ? b.y - box.y < 38 : b.x - box.x < 104))
    const singleRow = bands.length === 1 && bands[0].axis === 'row'
    const title = {
      x: outline.x + 3,
      y: hasCorner ? Math.min(box.y, outline.y) + 1 : Math.min(box.y, outline.y) - (singleRow ? 25 : 36),
      w: hasCorner ? 114 : Math.min(220, Math.max(114, area.name.length * 16 + 64)),
      h: singleRow ? 24 : 30
    }
    // 纵栏通常紧贴画布顶边，将新标签放在栏名与第一张卡片之间。
    if (area.inset && bands.length && bands.every((b) => b.axis === 'col')) {
      title.y = box.y + 38
      title.h = 24
      title.x = outline.x + Math.max(3, (Math.min(bands[0].w, outline.w) - title.w) / 2)
    }
    const item = { ...area, box, outline, depth, title, contents }
    if (area.closed) {
      const card = { n: area, x: outline.x, y: outline.y, w: 230, h: 100, area: true }
      item.card = card
      item.frame = card
      layout.cards.push(card)
      for (const b of contents.bands) hiddenBands.add(b.id)
      for (const n of contents.nodes) covered.set(n.id, card)
    } else {
      const frames = [...visible, ...nested.map((c) => c.frame)]
      if (nested.length && !hasCorner) {
        const occupied = bounds(frames)
        title.x = occupied.x + 4
        title.y = occupied.y - 39
        title.w = Math.min(230, Math.max(116, area.name.length * 16 + 65))
      }
      if (nested.length && hasCorner) {
        // 留出父级标签的操作区，避免压住已收起的子容器。
        for (const c of nested) {
          const head = c.closed ? c.card : c.title
          if (head.x >= title.x + title.w || head.y >= title.y + title.h + 1 || head.y + head.h <= title.y)
            continue
          if (c.closed) c.card.y = title.y + title.h + 13
          else {
            c.title.h = 24
            c.title.y = title.y + title.h + 1
          }
        }
      }
      item.frame = bounds([...frames, title, ...(area.inset ? [outline] : [])])
      const content = [...visible, ...nested.map((child) => child.card || child.rim)]
      const gap = depth ? 4 : nested.length ? 5 : 6
      const rimParts = [outline, padded(content.length ? bounds(content) : box, gap)]
      if (hasCorner) rimParts.push(padded(title, 3))
      item.rim = bounds(rimParts)
    }
    layout.areas.push(item)
    return item
  }
  for (const area of book.areas) if (!area.areaId) visit(area, 0)
  const occupied = []
  for (const g of [...layout.areas].sort((a, b) => a.depth - b.depth)) {
    const head = g.card || g.title
    for (const p of occupied) {
      if (head.x < p.x + p.w && head.x + head.w > p.x && head.y < p.y + p.h && head.y + head.h > p.y) {
        head.y = p.y + p.h + (g.closed ? 12 : 3)
      }
    }
    occupied.push(head)
  }
  if (covered.size || hiddenBands.size) {
    layout.bands = layout.bands.filter((b) => !hiddenBands.has(b.id))
    layout.tracks = layout.bands.filter((b) => b.axis === 'row')
    layout.chapters = layout.bands.filter((b) => b.axis === 'col')
    layout.rects = layout.rects.filter((r) => !covered.has(r.insideId || r.n.id))
    layout.map = new Map(layout.rects.map((r) => [r.n.id, r]))
    layout.pins = layout.pins
      .map((p) => ({ ...p, members: p.members.filter((n) => !covered.has(n.id)) }))
      .filter((p) => p.members.length)
    for (const [id, card] of covered) layout.anchors.set(id, card)
  }
  layout.box = bounds([
    ...layout.bands,
    ...layout.rects.filter((r) => !r.mini),
    ...layout.areas.map((a) => a.frame),
    // 适应画布时复用原有留白，只为额外的嵌套圈扩展视野。
    ...layout.areas.filter((a) => a.rim).map((a) => padded(a.rim, -6))
  ])
  return layout
}

const encloses = (box, r) => {
  const dx = Math.max(0, Math.min(box.x + box.w, r.x + r.w) - Math.max(box.x, r.x))
  const dy = Math.max(0, Math.min(box.y + box.h, r.y + r.h) - Math.max(box.y, r.y))
  return dx >= r.w * 0.79 && dy >= r.h * 0.75
}

// 取同一层可独立打包的对象。完整框中的子区域保持整体，部分框选只取该层命中的对象。
export function areaSelection(book, layout, box, manual = null, requireHead = false) {
  const groups = new Set(),
    bands = new Set(),
    nodes = new Set()
  if (!manual) {
    for (const g of layout.areas) {
      if (
        g.closed
          ? contains(box, middle(g.card))
          : encloses(box, g.inset ? g.outline : g.frame) && contains(box, middle(g.title))
      )
        groups.add(g.id)
    }
  }
  for (const b of layout.bands) {
    // 框一排卡片时，避免把仅仅穿过框的底栏也打包。
    const head =
      b.axis === 'row'
        ? { x: b.x + Math.min(56, b.w / 2), y: b.y + b.h / 2 }
        : { x: b.x + b.w / 2, y: b.y + Math.min(24, b.h / 2) }
    if (manual ? manual.bands.includes(b.id) : encloses(box, b) && (!requireHead || contains(box, head)))
      bands.add(b.id)
  }
  for (const n of book.nodes) {
    if (n.parent) continue
    const r = layout.map.get(n.id)
    if (
      bands.has(n.rowId) ||
      bands.has(n.colId) ||
      (manual ? manual.nodes.includes(n.id) : r && contains(box, middle(r)))
    )
      nodes.add(n.id)
  }
  const chosen = () => [
    ...book.areas.filter((a) => groups.has(a.id)),
    ...book.bands.filter((b) => bands.has(b.id)),
    ...book.nodes.filter((n) => nodes.has(n.id))
  ]
  const paths = chosen()
    .filter((o) => !areaPath(book, o.areaId).some((id) => groups.has(id)))
    .map((o) => areaPath(book, o.areaId))
  const common = []
  for (const id of paths[0] || []) {
    if (!paths.every((path) => path[common.length] === id)) break
    common.push(id)
  }
  // 跨区域框选仅移动命中的内容。没有完整框住的区域保留其余成员。
  const withinOther = (o) => areaPath(book, o.areaId).some((id) => groups.has(id))
  const ids = chosen()
    .filter((o) => !withinOther(o))
    .map((o) => o.id)
  for (const id of groups) {
    const members = areaContents(book, id)
    members.bands.forEach((b) => bands.add(b.id))
    members.nodes.forEach((n) => nodes.add(n.id))
  }
  return {
    ids,
    parent: common.at(-1) || '',
    bands: [...bands],
    nodes: [...nodes],
    groups: [...groups].filter((id) => ids.includes(id))
  }
}

// 大画布只看同层节点。激活的小画布则只处理它的直接子节点。
export function containerSelection(book, layout, box, parent = '') {
  if (!parent) return areaSelection(book, layout, box, null, true)
  const nodes = layout.rects
    .filter((r) => r.n.parent === parent && r.visible !== false && contains(box, middle(r)))
    .map((r) => r.n.id)
  return { ids: nodes, nodes, bands: [], groups: [], parent: '' }
}
export function frameInset(box, frame) {
  return {
    left: box.x - frame.x,
    top: box.y - frame.y,
    right: frame.x + frame.w - box.x - box.w,
    bottom: frame.y + frame.h - box.y - box.h
  }
}

export function packArea(book, selection, name, closed = false) {
  if (!selection.ids.length || !name.trim()) return
  const example =
    !selection.keepExample &&
    book.areas.find((a) => a.sample && !a.closed && selection.ids.length === 1 && selection.ids[0] === a.id)
  if (example) {
    Object.assign(example, { name: name.trim(), closed, sample: false })
    return example
  }
  const area = { id: uid(), name: name.trim(), areaId: selection.parent, closed, kind: '分栏容器' }
  const ids = new Set(selection.ids)
  for (const item of [...book.areas, ...book.bands, ...book.nodes])
    if (ids.has(item.id)) item.areaId = area.id
  book.areas.push(area)
  return area
}
export function unpackArea(book, id) {
  const area = book.areas.find((a) => a.id === id)
  if (!area) return
  for (const item of [...book.areas, ...book.bands, ...book.nodes])
    if (item.areaId === id) item.areaId = area.areaId || ''
  book.areas = book.areas.filter((a) => a.id !== id)
}
export function areaMove(book, id) {
  const { bands, nodes } = areaContents(book, id)
  const whole = new Set(bands.map((b) => b.matrix).filter(Boolean))
  for (const b of book.bands) if (!bands.includes(b)) whole.delete(b.matrix)
  const entries = [...bands, ...nodes].map((item) => ({
    item,
    x: item.x,
    y: item.y,
    slot: item.slot?.start ?? (item.axis === 'row' ? item.y : item.x),
    size: item.axis === 'row' ? item.h : item.w
  }))
  return (dx, dy) => {
    for (const { item, x, y, slot, size } of entries) {
      if (item.axis && item.matrix) {
        item.slot ??= { start: slot, size }
        if (whole.has(item.matrix)) item.slot.start = slot + (item.axis === 'row' ? dy : dx)
      }
      item.x = x + dx
      item.y = y + dy
    }
  }
}
