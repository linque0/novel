import { shapePorts } from './canvas-routing.js'

// 子层世界坐标 → 当前层世界坐标。相机平移以视口左上角为原点，不含主画布缩放。
export function miniToWorld(p, viewport, camera) {
  return {x: viewport.x + camera.x + p.x * camera.z, y: viewport.y + camera.y + p.y * camera.z}
}

export function worldToMini(p, viewport, camera) {
  return {x: (p.x - viewport.x - camera.x) / camera.z, y: (p.y - viewport.y - camera.y) / camera.z}
}

export function panMini(camera, dx, dy) {
  return {...camera, x: camera.x + dx, y: camera.y + dy}
}

export function miniMovePosition({node, local}, camera, start, point, snap) {
  if (node.pin) return null
  return {
    x: snap(local.x + (point.x - start.x) / camera.z),
    y: snap(local.y + (point.y - start.y) / camera.z)
  }
}

export function zoomMini(camera, viewport, anchor, factor) {
  const center = anchor ?? {x:viewport.x + viewport.w/2, y:viewport.y + viewport.h/2}
  const p = worldToMini(center, viewport, camera)
  const z = Math.min(2.6, Math.max(Math.min(.01, camera.z), camera.z * factor))
  return {...panMini(camera, (camera.z - z) * p.x, (camera.z - z) * p.y), z}
}

export function isMiniBox(n) {
  return n?.kind === 'container' && n.containerLayout === 'free' && n.containerPreset === 'box'
}

export function miniBoxSize(n, open, preview) {
  const width = open ? n.freeW : n.collapsedW
  const height = open ? n.freeH : n.collapsedH
  return {
    w: Math.max(96, Number(preview?.w) || Number(width) || Number(n.w) || (open ? 460 : 252)),
    h: Math.max(54, Number(preview?.h) || Number(height) || Number(n.h) || (open ? 300 : 144))
  }
}

export function miniBounds(rects) {
  if (!rects.length) return {x: 0, y: 0, w: 0, h: 0}
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity
  for (const r of rects) {
    x = Math.min(x, r.x)
    y = Math.min(y, r.y)
    right = Math.max(right, r.x + r.w)
    bottom = Math.max(bottom, r.y + r.h)
  }
  return {x, y, w: right - x, h: bottom - y}
}

export function miniGates(content, limits = {}, openedFrame) {
  const maxW = Math.max(340, Math.min(820, (limits.w || 1500) * .55))
  const maxH = Math.max(218, Math.min(508, (limits.h || 800) * .75))
  return {
    w: Math.min(openedFrame?.w ?? Infinity, maxW * .93, 434, Math.max(290, content.w / 2 + 42)),
    h: Math.min(openedFrame?.h ?? Infinity, maxH * .93, 274, Math.max(182, content.h / 2 + 75))
  }
}

export function miniOpen(size, gate, dir, wasOpen) {
  const margin = wasOpen ? 8 : 0
  return (!/[ew]/.test(dir) || size.w >= gate.w - margin) &&
    (!/[ns]/.test(dir) || size.h >= gate.h - margin)
}

// 收起卡只展示确定的单向因果链，不从坐标或顺序推断剧情。
export function miniChain(children, size) {
  if (size.w < 268 || size.h < 158) return []
  const story = children.filter(n => n.kind === 'event' || n.kind === 'container')
  if (story.length < 2 || story.length > 5) return []
  const nodes = new Map(story.map(n => [n.id, n]))
  const next = new Map(), targets = new Set()
  for (const n of story) {
    if (!n.title?.trim()) return []
    for (const rel of n.rels || []) {
      if (rel._out?.length || rel.fromJunction || rel.toJunction) return []
      if (rel.kind !== '因果' || !nodes.has(rel.toId)) continue
      if ((rel.arrows && rel.arrows !== '->') || next.has(n.id) || targets.has(rel.toId)) return []
      next.set(n.id, nodes.get(rel.toId))
      targets.add(rel.toId)
    }
  }
  if (next.size !== story.length - 1) return []
  const path = []
  let current = story.find(n => !targets.has(n.id))
  while (current && path.length < story.length) {
    path.push(current)
    current = next.get(current.id)
  }
  return path.length === story.length ? path : []
}

export function miniContains(rect, p) {
  return !!rect && p.x >= rect.x && p.x <= rect.x + rect.w && p.y >= rect.y && p.y <= rect.y + rect.h
}

export function miniInsertPosition(view, point, size, snap) {
  if (!miniContains(view?.rect, point)) return null
  const p = worldToMini(point, view.rect, view.camera)
  return {canvasX:snap(p.x - size.w/2), canvasY:snap(p.y - size.h/2)}
}

// 路由使用外层坐标，卡片上的拖线把手则在 scale 之前定位。
export function miniPorts({node, rect, local}, viewport) {
  const ports = shapePorts(rect, node.kind === 'event' ? node.shape : null)
  return Object.entries(ports)
    .filter(([, p]) => miniContains(viewport, p))
    .map(([side, p]) => ({
      side, x:(p.x - rect.x) * local.w / rect.w, y:(p.y - rect.y) * local.h / rect.h
    }))
}

export function miniEditAction(e) {
  const tag = e.target?.tagName
  if (tag !== 'INPUT' && tag !== 'TEXTAREA') return null
  if (e.isComposing || e.keyCode === 229 || e.target.composing) return 'ime'
  if (e.key === 'Escape') return 'cancel'
  if (e.key !== 'Enter') return null
  if (e.ctrlKey || e.metaKey) return 'commit'
  return tag === 'INPUT' ? 'body' : null
}

export function fitMiniCamera(rect, bounds) {
  if (!bounds.w && !bounds.h) return {x: 0, y: 0, z: 1}
  const inset = Math.min(12, rect.h / 6, rect.w / 6)
  const z = Math.min(1, (rect.w - 2 * inset) / bounds.w, (rect.h - 2 * inset) / bounds.h)
  return {x: (rect.w - bounds.w * z) / 2 - bounds.x * z, y: (rect.h - bounds.h * z) / 2 - bounds.y * z, z}
}

export function miniView(id, frame, children, saved) {
  const top = frame.h < 92 || frame.w < 180 ? 26 : 44
  const rect = {x: frame.x + 4, y: frame.y + top, w: frame.w - 8, h: frame.h - top - 4}
  const bounds = miniBounds(children.map(c => c.local))
  const camera = saved && [saved.x, saved.y, saved.z].every(Number.isFinite) && saved.z > 0 && saved.z <= 2.6
    ? saved : fitMiniCamera(rect, bounds)
  const items = children.map(({node, local}) => {
    const {x, y} = miniToWorld(local, rect, camera)
    const w = local.w * camera.z, h = local.h * camera.z
    return {
      node, local, rect: {x, y, w, h}, depth: 1, parentId: id, clipId: id, mini: true,
      visible: x + w > rect.x && x < rect.x + rect.w && y + h > rect.y && y < rect.y + rect.h
    }
  })
  return {id, rect, camera, bounds, items, contentH: rect.h}
}
