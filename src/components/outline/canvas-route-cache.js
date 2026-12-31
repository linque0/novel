const intersects=(a,b)=>a.x<=b.x+b.w&&a.x+a.w>=b.x&&a.y<=b.y+b.h&&a.y+a.h>=b.y
const bounds=g=>{
  const pts=g.samples||[g.a,g.b],xs=pts.map(p=>p.x),ys=pts.map(p=>p.y)
  const x=Math.min(...xs)-20,y=Math.min(...ys)-20
  return {x,y,w:Math.max(...xs)-x+20,h:Math.max(...ys)-y+20}
}
// 同次投影中同一可见范围的边共享快照；切换范围或撤销时直接比较对应的两个快照。
function changedRects(before, after) {
  if (before === after) return []
  const known = after.deltas.get(before)
  if (known) return known
  const dirty = []
  for (const [id, a] of before.byId) {
    const b = after.byId.get(id)
    if (!b) dirty.push(a)
    else if (a.x !== b.x || a.y !== b.y || a.w !== b.w || a.h !== b.h || a.shape !== b.shape) dirty.push(a, b)
  }
  for (const [id, b] of after.byId) if (!before.byId.has(id)) dirty.push(b)
  after.deltas.set(before, dirty)
  return dirty
}

export class CanvasRouteCache {
  constructor() {
    this.entries = new Map()
    this.hits = 0
    this.misses = 0
  }
  clear() {
    this.entries.clear()
    this.hits = this.misses = 0
  }
  prepare(rects) {
    const byId = new Map()
    for (const [i, { id, x, y, w, h, shape }] of rects.entries()) {
      byId.set(id || String(i), { x, y, w, h, shape })
    }
    return { rects, byId, deltas: new WeakMap() }
  }
  // 端点的父容器不挡本边。子画布只避让自身裁剪区内的模块。
  layers(rects, containers, nodes, mini) {
    if (!containers.size) {
      const all = this.prepare(rects)
      return () => all
    }
    const groups = new Map(), localScopes = new Set()
    if (mini) for (const item of mini.values()) if (item.local) localScopes.add(item.clipId)
    return (from, to, clipId) => {
      if (clipId) {
        const key = 'clip:' + clipId
        if (!groups.has(key)) groups.set(key, this.prepare(rects.filter(r => mini?.get(r.id)?.clipId === clipId)))
        return groups.get(key)
      }
      const ancestors = new Set()
      for (const id of [from, to]) {
        let node = nodes.get(id)
        while (node && !ancestors.has(node.id)) {
          ancestors.add(node.id)
          node = node.parentId && nodes.get(node.parentId)
        }
      }
      const hidden = [...ancestors].filter(id => containers.has(id) && id !== from && id !== to)
      const local = [...ancestors].filter(id => localScopes.has(id))
      const key = JSON.stringify([hidden.sort(), local.sort()])
      if (!groups.has(key)) {
        const visible = rects.filter(r => {
          const item = mini?.get(r.id)
          if (item?.local && !ancestors.has(item.clipId)) return false
          return !containers.has(r.id) || !ancestors.has(r.id) || r.id === from || r.id === to
        })
        groups.set(key, this.prepare(visible))
      }
      return groups.get(key)
    }
  }
  get(key, signature, obstacles, build) {
    const old = this.entries.get(key)
    const snapshot = Array.isArray(obstacles) ? this.prepare(obstacles) : obstacles
    if (old && old.signature === signature) {
      const dirty = changedRects(old.obstacles, snapshot)
      if (!dirty.length || (old.g.status !== 'blocked' && !dirty.some(rect => intersects(rect, old.bounds)))) {
        // 手势取消会恢复旧 Map，不能原地改写它持有的条目。
        if (old.obstacles !== snapshot) this.entries.set(key, { ...old, obstacles: snapshot })
        this.hits++
        return old.g
      }
    }
    this.misses++
    const g = build(old?.g)
    if (g) this.entries.set(key, { signature, obstacles: snapshot, g, bounds: bounds(g) })
    return g
  }
  prune(keys) {
    for (const key of this.entries.keys()) if (!keys.has(key)) this.entries.delete(key)
  }
}
