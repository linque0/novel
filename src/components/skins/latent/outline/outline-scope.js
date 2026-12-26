/* 幻流的分区框只投影画布几何。保留旧作品的容器类型、角色和手动坐标。 */
import { effSize } from './canvas-model.js'

export const SCOPE_METRICS = {
  cardW: 236, collapsedH: 82,
  freeMinW: 260, freeMinH: 160,
  freeMaxW: 4800, freeMaxH: 2400,
  freeBoxDefaultW: 540, freeBoxDefaultH: 280,
  headH: 34, padding: 20, detach: 48
}

const M = SCOPE_METRICS

export function isContainer(n) {
  return n?.kind === 'container'
}

/** 只合上指定层的容器。子层保留展开记忆，不碰节点和手调尺寸。 */
export function collapseContainers(layer, expanded) {
  const ids = new Set(layer.filter(isContainer).map(n => n.id))
  return [...expanded].filter(id => !ids.has(id))
}

/** 首次打开给正文保留可读比例，手动适应可查看全局。 */
export function fitOutlineView(bounds, width, height, readable = false) {
  if (!width || !height) return null
  const cap = readable && width < 760 ? 1 : 1.06
  const padX = 28, padTop = 28, padBottom = 28
  const availableW = width - 2 * padX
  const availableH = height - padTop - padBottom
  const fit = Math.min(cap, availableW / Math.max(bounds.w, 1), availableH / Math.max(bounds.h, 1))
  const zoom = Math.max(readable ? 0.62 : 0.2, fit)
  const w = bounds.w * zoom, h = bounds.h * zoom
  return {
    zoom,
    tx: (w <= availableW ? (width - w) / 2 : padX) - bounds.x * zoom,
    ty: (h <= availableH ? (height - h) / 2 : padTop) - bounds.y * zoom
  }
}

/** 卡片在画布坐标系，工具条在视口坐标系。仅投影可见部分，工具尺寸不乘缩放。 */
export function outlineToolPosition(rect, { zoom, tx, ty }, viewport, tools, clip) {
  const { width, height } = viewport
  const left = Math.max(0, tx + Math.max(rect.x, clip?.x ?? -Infinity) * zoom)
  const right = Math.min(width, tx + Math.min(rect.x + rect.w, clip ? clip.x + clip.w : Infinity) * zoom)
  const top = Math.max(0, ty + Math.max(rect.y, clip?.y ?? -Infinity) * zoom)
  const bottom = Math.min(height, ty + Math.min(rect.y + rect.h, clip ? clip.y + clip.h : Infinity) * zoom)
  if (right <= left || bottom <= top) return null
  const gap = 10, inset = 6
  const above = top - gap - tools.height
  const below = bottom + gap
  const fitsBelow = below + tools.height <= height - inset
  const y = above >= inset ? above : fitsBelow ? below : top > height - bottom ? above : below
  return {
    left: Math.max(inset, Math.min((left + right - tools.width) / 2, width - tools.width - inset)),
    top: Math.max(inset, Math.min(y, height - tools.height - inset))
  }
}

export function outlineZoomDetail(zoom) {
  return {
    level: zoom >= 0.55 ? 'full' : zoom >= 0.35 ? 'medium' : 'overview',
    condensed: zoom < 0.55,
    titleSize: Math.min(30, Math.max(13.5, 9 / zoom)),
    metaSize: Math.min(19, Math.max(11.5, 7.5 / zoom)),
    labelScale: Math.min(2.5, Math.max(1, 0.92 / zoom)),
    activeLabelScale: Math.min(3.2, Math.max(1.12, 1.15 / zoom))
  }
}

/** 一次汇总全部卡片的关系数。章节锚点是章节标记，不计入相邻卡片的故事关系。 */
export function outlineRelationCounts(entries, byId) {
  const counts = new Map()
  const add = id => counts.set(id, (counts.get(id) || 0) + 1)
  for (const { owner, rel } of entries) {
    const from = owner.id, to = rel.toId
    if (byId.get(to)?.kind !== 'anchor') add(from)
    if (to && from !== to && owner.kind !== 'anchor') add(to)
  }
  return counts
}

export const isFreeContainer = isContainer

export function freeExpandedSize(n) {
  // 旧 compact 的 w/h 是当前可编辑尺寸，freeW/freeH 是之前模式的快照。
  const compact = n.containerLayout === 'compact'
  const width = compact ? n.w ?? n.freeW : n.freeW ?? n.w
  const height = compact ? n.h ?? n.freeH : n.freeH ?? n.h
  return {
    w: Math.max(M.freeMinW, Number(width) || M.freeBoxDefaultW),
    h: Math.max(M.freeMinH, Number(height) || M.freeBoxDefaultH)
  }
}

export function freeContentBox(n, rect) {
  if (!rect) return null
  return { x: rect.x, y: rect.y + M.headH, w: rect.w, h: Math.max(0, rect.h - M.headH) }
}

export function childrenOf(nodes, parentId) {
  return nodes
    .filter((n) => (n.parentId || null) === (parentId || null))
    .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
}

export function descendantsOf(nodes, id) {
  const out = []
  const seen = new Set()
  const walk = (pid) => {
    for (const n of childrenOf(nodes, pid)) {
      if (seen.has(n.id)) continue
      seen.add(n.id)
      out.push(n)
      walk(n.id)
    }
  }
  walk(id)
  return out
}

/** 根到当前层的容器链（不含根占位）。 */
export function scopePathIds(nodes, scopeId) {
  const out = []
  const seen = new Set()
  let cur = scopeId ? nodes.find((n) => n.id === scopeId) : null
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id)
    out.unshift(cur.id)
    cur = cur.parentId ? nodes.find((n) => n.id === cur.parentId) : null
  }
  return out
}

/** 面包屑：全书 + 当前层及其祖先。 */
export function scopeCrumbs(nodes, scopeId) {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  return [
    { id: null, title: '全书' },
    ...scopePathIds(nodes, scopeId).map((id) => ({ id, title: byId.get(id)?.title || '容器' }))
  ]
}

/** 当前层直接子项。 */
export function layerNodes(nodes, scopeId) {
  return childrenOf(nodes, scopeId)
}

function subtreeIds(nodes, scopeId) {
  if (!scopeId) return new Set(nodes.map((n) => n.id))
  return new Set([scopeId, ...descendantsOf(nodes, scopeId).map((n) => n.id)])
}

function statusDone(n) {
  return n.kind === 'event' && n.status === 'done'
}

/** 事件口径的层级统计。容器/便签/文本/锚点不充当事件。 */
export function scopeStats(nodes, scopeId) {
  const inside = scopeId ? [nodes.find((n) => n.id === scopeId), ...descendantsOf(nodes, scopeId)].filter(Boolean) : nodes
  const events = inside.filter((n) => n.kind === 'event')
  const done = events.filter(statusDone).length
  const blocks = inside.filter((n) => isContainer(n) && n.id !== scopeId).length
  let depth = 0
  if (scopeId) {
    const walk = (id, d) => {
      depth = Math.max(depth, d)
      for (const c of childrenOf(nodes, id)) if (isContainer(c)) walk(c.id, d + 1)
    }
    walk(scopeId, 0)
  } else {
    const walk = (id, d) => {
      for (const c of childrenOf(nodes, id)) {
        if (!isContainer(c)) continue
        depth = Math.max(depth, d + 1)
        walk(c.id, d + 1)
      }
    }
    walk(null, 0)
  }
  return { total: events.length, done, blocks, depth, complete: events.length > 0 && done === events.length }
}

export function nodeStats(nodes, id) {
  const n = nodes.find((x) => x.id === id)
  if (!n) return { total: 0, done: 0, blocks: 0, depth: 0, complete: false }
  if (!isContainer(n)) {
    const done = statusDone(n) ? 1 : 0
    return { total: n.kind === 'event' ? 1 : 0, done, blocks: 0, depth: 0, complete: n.kind === 'event' && done === 1 }
  }
  return scopeStats(nodes, id)
}

export function containerCardSize(nodes, node, expanded) {
  return expanded.has(node.id) ? freeExpandedSize(node) : { w: M.cardW, h: M.collapsedH }
}

// 只为缺坐标的旧节点提供显示位置。移动或显式整理时才写入作品。
export function displayNodes(nodes, density = 'draft') {
  if (nodes.every(n => n.canvasX != null && n.canvasY != null)) return nodes
  const groups = new Map()
  for (const n of nodes) {
    const parent = n.parentId || null
    if (!groups.has(parent)) groups.set(parent, [])
    groups.get(parent).push(n)
  }
  const positioned = new Map()
  function place(parent) {
    const siblings = groups.get(parent?.id ?? null)
    if (!siblings) return
    groups.delete(parent?.id ?? null)
    const left = parent ? parent.canvasX + M.padding : 54
    const top = parent ? parent.canvasY + M.headH + M.padding : 72
    const width = parent ? freeExpandedSize(parent).w - M.padding * 2 : 1120
    const occupied = []
    const size = n => isContainer(n) ? freeExpandedSize(n) : effSize(n, density)
    for (const n of siblings) {
      if (n.canvasX != null && n.canvasY != null) occupied.push({ x: n.canvasX, y: n.canvasY, ...size(n) })
    }
    let x = left, y = top, rowH = 0
    for (const n of siblings.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))) {
      let card = n
      if (n.canvasX == null || n.canvasY == null) {
        const { w, h } = size(n)
        while (true) {
          if (x > left && x + w > left + width) {
            x = left
            y += rowH + 24
            rowH = 0
          }
          const hit = occupied.find(r => x < r.x + r.w + 16 && x + w + 16 > r.x && y < r.y + r.h + 16 && y + h + 16 > r.y)
          if (!hit) break
          x = hit.x + hit.w + 24
          rowH = Math.max(rowH, hit.y + hit.h - y)
        }
        card = { ...n, canvasX: x, canvasY: y }
        x += w + 24
        rowH = Math.max(rowH, h)
      }
      positioned.set(n.id, card)
      place(card)
    }
  }
  place(null)
  return nodes.map(n => positioned.get(n.id) || n)
}

export function buildLayerLayout(nodes, scopeId, expanded, opts = {}) {
  const layer = layerNodes(nodes, scopeId)
  const sizes = new Map(), visibleIds = new Set(), freeChildren = []
  const children = new Map()
  for (const n of nodes) {
    if (!expanded.has(n.parentId)) continue
    if (!children.has(n.parentId)) children.set(n.parentId, [])
    children.get(n.parentId).push(n)
  }
  function visit(n, depth) {
    if (visibleIds.has(n.id)) return
    visibleIds.add(n.id)
    if (depth) freeChildren.push({ node: n, depth })
    if (!isContainer(n)) return
    sizes.set(n.id, opts.sizeOf?.(n) || containerCardSize(nodes, n, expanded))
    if (expanded.has(n.id)) for (const child of children.get(n.id) || []) visit(child, depth + 1)
  }
  for (const n of layer) visit(n, 0)
  return { scopeId, layer, sizes, freeChildren, visibleIds }
}

function rangeArrow(a) {
  if (a === '<->') return 2
  if (a === '->') return 1
  return 0
}

/**
 * 关系投影与分组。
 * entries: flattenRelations 的输出 [{ owner, rel }]。
 * 返回 groups（同一 from/to/kind 合并）、external（当前层之外的端点）、visibleIds。
 */
export function projectRelations(entries, nodes, scopeId, layerLayout) {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const inside = subtreeIds(nodes, scopeId)
  const visible = layerLayout.visibleIds
  const groups = new Map()
  const external = { in: new Set(), out: new Set() }

  const project = (id, end) => {
    if (!id || !byId.has(id)) return null
    if (!inside.has(id)) {
      external[end].add(id)
      return null
    }
    if (visible.has(id)) return { id, projected: false }
    if (id === scopeId) {
      external[end].add(id)
      return null
    }
    let cur = byId.get(id)
    const seen = new Set()
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id)
      const parentId = cur.parentId || null
      if (parentId && visible.has(parentId)) return { id: parentId, projected: true }
      if (!parentId || parentId === scopeId) return null
      cur = byId.get(parentId)
    }
    return null
  }

  const byRelId = new Map(entries.map((e) => [e.rel.id, e]))
  const hostDirectCache = new Map()
  const hostDirect = (relId, visiting = new Set()) => {
    if (!relId) return false
    if (hostDirectCache.has(relId)) return hostDirectCache.get(relId)
    if (visiting.has(relId)) return false
    const entry = byRelId.get(relId)
    if (!entry) return false
    visiting.add(relId)
    const { owner, rel } = entry
    const srcOk = rel.fromJunction ? hostDirect(rel.fromJunction.relId, visiting) : Boolean(owner?.id && visible.has(owner.id))
    const dstOk = rel.toJunction ? hostDirect(rel.toJunction.relId, visiting) : Boolean(rel.toId && visible.has(rel.toId))
    const ok = srcOk && dstOk
    visiting.delete(relId)
    hostDirectCache.set(relId, ok)
    return ok
  }

  for (const { owner, rel } of entries) {
    const fromDirectJunc = Boolean(rel.fromJunction && hostDirect(rel.fromJunction.relId))
    const toDirectJunc = Boolean(rel.toJunction && hostDirect(rel.toJunction.relId))
    const fromRaw = rel.fromJunction?.ownerId || owner?.id
    const toRaw = rel.toJunction?.ownerId || rel.toId
    if (!fromRaw || !toRaw) continue
    if (!fromDirectJunc && !toDirectJunc && !inside.has(fromRaw) && !inside.has(toRaw)) continue
    const from = fromDirectJunc ? { id: fromRaw, projected: false } : project(fromRaw, 'in')
    const to = toDirectJunc ? { id: toRaw, projected: false } : project(toRaw, 'out')
    if (!from || !to) continue
    if (!fromDirectJunc && !toDirectJunc && from.id === to.id) continue
    const kind = rel.kind || '关联'
    const hasDirectJunction = fromDirectJunc || toDirectJunc || (Boolean(rel.junctions?.length) && !from.projected && !to.projected)
    // 收起后按可见端点合并投影线，展开仍按各自真实关系绘制。
    const projected = from.projected || to.projected
    const key = hasDirectJunction ? `rel:${rel.id}` : `${from.id}|${to.id}|${projected ? 'projected' : kind}`
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        from: from.id,
        to: to.id,
        kind,
        label: '',
        arrow: '--',
        relations: [],
        projected: false,
        projectedFrom: false,
        projectedTo: false,
        fromJunction: fromDirectJunc ? rel.fromJunction : null,
        toJunction: toDirectJunc ? rel.toJunction : null
      })
    }
    const g = groups.get(key)
    g.relations.push({ owner, rel })
    if (g.kind !== kind) g.kind = '关联'
    if (rel.label && !g.label) g.label = rel.label
    if (rangeArrow(rel.arrows) > rangeArrow(g.arrow)) g.arrow = rel.arrows || '->'
    if (from.projected) g.projectedFrom = true
    if (to.projected) g.projectedTo = true
    g.projected = g.projectedFrom || g.projectedTo
  }

  /* 拓扑序：普通宿主边（深度 0）先于挂在连接点上的分支边（深度 1..N），确保连接点直接复用宿主渲染几何。 */
  const list = [...groups.values()]
  const groupByRelId = new Map()
  for (const g of list) if (g.relations.length === 1) groupByRelId.set(g.relations[0].rel.id, g)
  const depthMemo = new Map()
  const depthOf = (g, visiting = new Set()) => {
    if (depthMemo.has(g.key)) return depthMemo.get(g.key)
    if (visiting.has(g.key)) return 0
    visiting.add(g.key)
    let d = 0
    for (const ref of [g.fromJunction, g.toJunction]) {
      if (!ref) continue
      const host = groupByRelId.get(ref.relId)
      if (host) d = Math.max(d, 1 + depthOf(host, visiting))
    }
    visiting.delete(g.key)
    depthMemo.set(g.key, d)
    return d
  }
  const indexed = list.map((g, i) => ({ g, i, d: depthOf(g) }))
  indexed.sort((a, b) => a.d - b.d || a.i - b.i)

  return { groups: indexed.map((x) => x.g), external, visibleIds: visible }
}

/** 容器跨边界关系（设置面板 / 接续列表）。 */
export function scopeConnections(entries, nodes, scopeId) {
  if (!scopeId) return []
  const inside = subtreeIds(nodes, scopeId)
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const out = []
  for (const { owner, rel } of entries) {
    const from = rel.fromJunction?.ownerId || owner?.id
    const to = rel.toJunction?.ownerId || rel.toId
    if (!from || !to) continue
    const inFrom = inside.has(from)
    const inTo = inside.has(to)
    if (inFrom === inTo) continue
    const otherId = inFrom ? to : from
    if (!byId.has(otherId)) continue
    out.push({ id: rel.id, ownerId: owner?.id, rel, direction: inFrom ? 'out' : 'in', otherId, other: byId.get(otherId) })
  }
  return out
}

/** 当前层整理：按阅读顺序从左到右，行高取最高；pin 节点不移动。 */
export function packLayer(nodes, scopeId, sizeOf, opts = {}) {
  const gapX = opts.gapX ?? 64
  const gapY = opts.gapY ?? 64
  const startX = opts.startX ?? 60
  const startY = opts.startY ?? 60
  const maxWidth = opts.maxWidth ?? 1200
  const list = layerNodes(nodes, scopeId)
    .filter((n) => !n.pin)
    .sort((a, b) => (Number(a.canvasY) || 0) - (Number(b.canvasY) || 0) || (Number(a.canvasX) || 0) - (Number(b.canvasX) || 0) || (a.sortOrder || 0) - (b.sortOrder || 0))
  const out = new Map()
  let x = startX
  let y = startY
  let rowH = 0
  for (const n of list) {
    const s = sizeOf(n) || { w: 178, h: 54 }
    if (x > startX && x + s.w > startX + maxWidth) {
      x = startX
      y += rowH + gapY
      rowH = 0
    }
    out.set(n.id, { x: Math.round(x), y: Math.round(y) })
    x += s.w + gapX
    rowH = Math.max(rowH, s.h)
  }
  return { positions: out, width: Math.max(0, x - startX - gapX), height: Math.max(0, y + rowH - startY) }
}
