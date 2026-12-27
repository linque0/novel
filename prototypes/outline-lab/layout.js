import { projectAreas } from './areas.js'
import { drawBands } from './bands.js'
import { routeEdge, trimEdgeD, pointAtT } from '../../src/components/skins/latent/outline/canvas-model.js'
import { shapePorts } from '../../src/components/skins/latent/outline/canvas-routing.js'

export const cardW = 188
export const cardH = 116
export const pitch = 238
export const firstX = 144
export const firstY = 96
export const rowH = 190
export const blankView = () => ({ x: 0, y: 0, z: 1 })
export const middle = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 })
export function bounds(items) {
  if (!items.length) return { x: 0, y: 0, w: 100, h: 100 }
  const x = Math.min(...items.map((r) => r.x))
  const y = Math.min(...items.map((r) => r.y))
  return {
    x,
    y,
    w: Math.max(...items.map((r) => r.x + r.w)) - x,
    h: Math.max(...items.map((r) => r.y + r.h)) - y
  }
}
export function contains(box, pt) {
  return pt.x >= box.x && pt.x <= box.x + box.w && pt.y >= box.y && pt.y <= box.y + box.h
}
export function fit(rect, width, height, min = 0.32, max = 1.18) {
  const z = Math.max(min, Math.min(max, (width - 34) / rect.w, (height - 22) / rect.h))
  const center = middle(rect)
  return {
    z,
    x: rect.w * z > width ? 18 - rect.x * z : width / 2 - center.x * z,
    y: rect.h * z > height ? 15 - rect.y * z : height / 2 - center.y * z
  }
}
export function trail(nodes, id) {
  const path = []
  let n = nodes.find((node) => node.id === id)
  while (n && !path.includes(n)) {
    path.unshift(n)
    n = nodes.find((node) => node.id === n.parent)
  }
  return path
}
export function depthList(nodes, id) {
  return nodes.filter((n) => trail(nodes, n.parent).some((parent) => parent.id === id))
}
export const relationColors = { 因果: '#f7dfbc', 伏笔: '#83e6d0', 冲突: '#ff9a8b', 关联: '#cebcec' }

const sizeOf = (n) => ({ w: n.w || cardW, h: n.h || (n.kind === '文本框' ? 78 : cardH) })
const childRect = (n) => ({ n, x: n.x, y: n.y, ...sizeOf(n) })
export function innerBox(book, n, limits) {
  const items = book.nodes.filter((c) => c.parent === n.id).map(childRect)
  const box = bounds(items)
  const maxW = Math.max(340, Math.min(820, limits.w * 0.55))
  const maxH = Math.max(218, Math.min(508, limits.h * 0.75))
  const w = Math.min(maxW, Math.max(354, box.w + 48))
  const h = Math.min(maxH, Math.max(216, box.h + 98))
  // 只限制收展门槛，外框在阈值以上仍可手动继续拉大。
  return {
    items,
    box,
    w,
    h,
    gateW: Math.min(maxW * 0.93, 434, Math.max(290, box.w * 0.5 + 42)),
    gateH: Math.min(maxH * 0.93, 274, Math.max(182, box.h * 0.5 + 75))
  }
}
export function miniFit(inside, w, h, overview = false) {
  return fit(inside.box, w - 4, h - 52, overview ? 0.01 : 0.66, 1)
}
function addChildren(r, rects, views) {
  const inside = r.inside
  const vp = { x: r.x + 2, y: r.y + 50, w: r.w - 4, h: r.h - 52 }
  const cam = views[r.n.id] || miniFit(inside, r.w, r.h)
  inside.cam = cam
  inside.vp = vp
  for (const c of inside.items) {
    const x = vp.x + cam.x + c.x * cam.z,
      y = vp.y + cam.y + c.y * cam.z
    const w = c.w * cam.z,
      h = c.h * cam.z
    const inset = [vp.y - y, x + w - vp.x - vp.w, y + h - vp.y - vp.h, vp.x - x].map(
      (v) => Math.max(-9, v) / cam.z
    )
    const visible = x + w > vp.x && x < vp.x + vp.w && y + h > vp.y && y < vp.y + vp.h
    rects.push({
      ...c,
      x,
      y,
      w,
      h,
      insideId: r.n.id,
      mini: true,
      z: cam.z,
      visible,
      inset,
      inFrame: contains(vp, { x: x + w / 2, y: y + h / 2 })
    })
  }
}

export function makeLayout(book, scope, opened, folded, lanes, views, short, limits) {
  const drafts = book.nodes
    .filter((n) => n.parent === scope)
    .map((n) => {
      const compact = sizeOf(n)
      // 手动调大但仍收起的容器也需要给相邻行列让位。
      const baseW = n.fitW || cardW,
        baseH = n.fitH || (n.kind === '文本框' ? 78 : cardH)
      const open = n.kind === '容器' && opened.includes(n.id)
      const inside = open ? innerBox(book, n, limits) : null
      const w = open ? n.openW || inside.w : compact.w
      const h = open ? n.openH || inside.h : compact.h
      return { n, x: n.x, y: n.y, w, h, baseW, baseH, open, inside }
    })
  const localBands = !scope && lanes ? book.bands : []
  const { bands, byId, hidden, offset } = drawBands(localBands, drafts, folded, short)
  const tracks = bands.filter((b) => b.axis === 'row')
  const chapters = bands.filter((b) => b.axis === 'col')
  const rects = [],
    pins = new Map(),
    anchors = new Map()
  const shifts = drafts.filter((r) => r.open && !r.n.free && !hidden(r.n))
  for (const r of drafts) {
    const n = r.n
    if (hidden(n)) {
      const row = byId.get(n.rowId),
        col = byId.get(n.colId)
      const id = 'pin-' + (row?.id || '') + '-' + (col?.id || '')
      if (!pins.has(id)) {
        const x = col ? col.x + col.w / 2 + (col.off ? 0 : row?.cross || 0) : row.x + row.w / 2 + 48
        const y = row ? row.y + row.h / 2 + (row.off ? 0 : col?.cross || 0) : col.y + col.h / 2 + 20
        const both = row?.off && col?.off
        const vertical = !!col?.off && !row?.off
        const length = Math.max(24, Math.min(128, (vertical ? row?.h : col?.w) ?? 150) - 14)
        const w = both ? 22 : vertical ? 30 : length,
          h = both ? 22 : vertical ? length : 30
        pins.set(id, {
          n: { id },
          x: x - w / 2,
          y: y - h / 2,
          w,
          h,
          lane: true,
          vertical,
          both,
          members: [],
          row,
          col
        })
      }
      const pin = pins.get(id)
      pin.members.push(n)
      anchors.set(n.id, pin)
      continue
    }
    const d = offset(n, r)
    r.x += d.x
    r.y += d.y
    if (scope && !n.fixed && !n.free) {
      for (const s of shifts) {
        if (s === r || byId.has(s.n.rowId) || byId.has(s.n.colId)) continue
        if (n.x > s.n.x + r.baseW / 2 && Math.abs(n.y - s.n.y) < r.baseH) r.x += s.w - s.baseW
        if (n.y > s.n.y + r.baseH / 2 && Math.abs(n.x - s.n.x) < r.baseW) r.y += s.h - s.baseH
      }
    }
    rects.push(r)
    if (r.open) addChildren(r, rects, views)
  }
  const map = new Map(rects.map((r) => [r.n.id, r]))
  const box = bounds([...bands, ...rects.filter((r) => !r.mini)])
  return projectAreas(
    book,
    { rects, map, tracks, chapters, box, bands, byId, pins: [...pins.values()], anchors, offset },
    scope
  )
}
function autoSides(a, b) {
  const A = middle(a),
    B = middle(b)
  if (Math.abs(B.x - A.x) > Math.abs(B.y - A.y)) return B.x > A.x ? ['right', 'left'] : ['left', 'right']
  return B.y > A.y ? ['bottom', 'top'] : ['top', 'bottom']
}
export function relations(book, layout, scope, style) {
  const { rects, map, anchors } = layout
  const groups = new Map(),
    outside = []
  const byId = new Map(book.nodes.map((n) => [n.id, n]))
  function endpoint(id, internal) {
    let n = byId.get(id)
    while (n && n.id !== scope) {
      const r = map.get(n.id)
      if (r && (!r.mini || r.inFrame || internal)) return r
      if (anchors.has(n.id)) return anchors.get(n.id)
      n = byId.get(n.parent)
    }
    return null
  }
  for (const e of book.edges) {
    let a = endpoint(e.a, true),
      b = endpoint(e.b, true)
    const internal = a?.insideId && a.insideId === b?.insideId
    if (!internal) {
      a = endpoint(e.a, false)
      b = endpoint(e.b, false)
    }
    if (!a || !b) {
      if (scope && (a || b)) outside.push({ edge: e, incoming: !!b, peer: byId.get(b ? e.a : e.b) })
      continue
    }
    if (a.n.id === b.n.id) continue
    if (
      (a.open && b.insideId === a.n.id && a.n.id !== e.a) ||
      (b.open && a.insideId === b.n.id && b.n.id !== e.b)
    )
      continue
    const key = [a.n.id, b.n.id, e.type].join(':')
    if (!groups.has(key)) groups.set(key, { id: key, a, b, edges: [], projected: false })
    const g = groups.get(key)
    g.edges.push(e)
    g.projected ||= a.n.id !== e.a || b.n.id !== e.b
  }
  const lines = []
  const areaPorts = new Map()
  for (const group of groups.values()) {
    const { a, b } = group
    const dirs = autoSides(a, b)
    for (const [r, side] of [
      [a, dirs[0]],
      [b, dirs[1]]
    ]) {
      if (!r.area) continue
      const key = r.n.id + side
      if (!areaPorts.has(key)) areaPorts.set(key, [])
      areaPorts.get(key).push(group)
    }
  }
  const endpoints = (r, side, g) => {
    const point = shapePorts(r)[side]
    if (!r.area) return point
    const same = areaPorts.get(r.n.id + side)
    const v = side === 'left' || side === 'right'
    const fraction = (same.indexOf(g) + 1) / (same.length + 1)
    if (v) point.y = r.y + r.h * fraction
    else point.x = r.x + r.w * fraction
    return point
  }
  for (const group of groups.values()) {
    const { a, b, edges, projected } = group,
      edge = edges[0]
    const sides = autoSides(a, b)
    const internal = a.insideId && a.insideId === b.insideId
    const from = (!a.lane && !b.lane && !a.area && !b.area && edge.from) || sides[0]
    const to = (!a.lane && !b.lane && !a.area && !b.area && edge.to) || sides[1]
    const p = endpoints(a, from, group),
      q = endpoints(b, to, group)
    const obstacles = [...rects, ...layout.cards].filter(
      (r) =>
        r !== a &&
        r !== b &&
        (internal
          ? r.insideId === a.insideId
          : r.visible !== false && (!r.open || (a.insideId !== r.n.id && b.insideId !== r.n.id)))
    )
    const route = routeEdge(p, from, q, to, obstacles, style, 9, 8, {})
    const longVertical = Math.abs(q.y - p.y) > 220
    const mid = pointAtT(route, longVertical ? Math.min(0.18, 38 / route.length) : 0.5)
    if (Math.abs(q.y - p.y) < 12) mid.y -= 16
    const label = edges.length > 1 ? edge.type + ' × ' + edges.length : edge.label
    lines.push({
      ...group,
      clip: internal ? a.insideId : '',
      showLabel: !internal || contains(map.get(a.insideId).inside.vp, mid),
      edge,
      p,
      q,
      mid,
      d: trimEdgeD(route, 7),
      label,
      color: relationColors[edge.type],
      dash: edge.type === '伏笔' ? '6 5' : edge.type === '关联' ? '2 5' : ''
    })
  }
  return { lines, outside }
}
