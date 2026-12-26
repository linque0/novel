import { SCOPE_METRICS as M, freeExpandedSize, freeContentBox } from './outline-scope.js'

export const arrangements = [
  ['grid', '网格'], ['row', '横向'], ['column', '纵向'], ['tree', '分支'], ['chapter', '按章节']
]

const pad = 24
const gap = 24

// 封装与自动适配只计算外框，不重排已放好的内容。
export function enclosingFrame(rects) {
  if (!rects.length) return null
  const left = Math.min(...rects.map(r => r.x)) - pad
  const top = Math.min(...rects.map(r => r.y)) - M.headH - pad
  const right = Math.max(...rects.map(r => r.x + r.w)) + pad
  const bottom = Math.max(...rects.map(r => r.y + r.h)) + pad
  return { x: left, y: top, w: Math.max(M.freeMinW, right - left), h: Math.max(M.freeMinH, bottom - top) }
}

// 每条关系只扫描一次。多个章节指向同一卡时，优先使用作品目录中最早的一章。
export function chapterRanks(nodes, chapters, entries) {
  const order = new Map(chapters.map((ch, i) => [ch.id, i]))
  const titles = new Map(chapters.map((ch, i) => [ch.title, i]))
  const anchors = new Map(), ranks = new Map()
  for (const node of nodes) {
    if (node.kind === 'anchor' && order.has(node.refId)) {
      anchors.set(node.id, order.get(node.refId))
      ranks.set(node.id, order.get(node.refId))
    } else if (node.chapter && titles.has(node.chapter)) ranks.set(node.id, titles.get(node.chapter))
  }
  function link(id, other) {
    if (anchors.has(other)) ranks.set(id, Math.min(ranks.get(id) ?? Infinity, anchors.get(other)))
  }
  for (const { owner, rel } of entries) {
    link(owner.id, rel.toId)
    link(rel.toId, owner.id)
  }
  return ranks
}

// 用剧情推进线的最长前置路径分列。循环和未连接的卡仍有确定位置。
function branchRanks(cards, entries) {
  const next = new Map(cards.map(c => [c.id, []]))
  const degree = new Map(cards.map(c => [c.id, 0]))
  const rank = new Map()
  for (const { owner, rel } of entries) {
    if (rel.fromJunction || rel.toJunction || rel.arrows === '--' || rel.arrows === '<->' || rel.kind === '伏笔') continue
    if (!next.has(owner.id) || !next.has(rel.toId) || owner.id === rel.toId) continue
    next.get(owner.id).push(rel.toId)
    degree.set(rel.toId, degree.get(rel.toId) + 1)
  }
  const queue = [...degree.keys()].filter(id => !degree.get(id))
  for (const id of queue) {
    for (const child of next.get(id)) {
      rank.set(child, Math.max(rank.get(child) || 0, (rank.get(id) || 0) + 1))
      degree.set(child, degree.get(child) - 1)
      if (!degree.get(child)) queue.push(child)
    }
  }
  return rank
}

const hits = (a, b) => a.x < b.x + b.w + pad && a.x + a.w + pad > b.x &&
  a.y < b.y + b.h + pad && a.y + a.h + pad > b.y

// 预览使用真实卡片尺寸和画布坐标。提交直接使用同一份结果，取消不写坐标或历史。
export function planArrangement(lanes, mode, entries = [], ranks = new Map()) {
  if (!lanes.length || !arrangements.some(([id]) => id === mode)) return null
  const chapterWidths = new Map()
  if (mode === 'chapter') {
    for (const { cards } of lanes) for (const c of cards) {
      const key = ranks.get(c.id) ?? Infinity
      chapterWidths.set(key, Math.max(chapterWidths.get(key) || 0, c.w))
    }
  }
  const shared = lanes.length > 1
  const frames = []
  const left = Math.min(...lanes.map(l => l.node.canvasX))
  let bottom = -Infinity
  for (const { node, cards } of lanes) {
    const base = freeExpandedSize(node)
    const x = shared ? left : node.canvasX
    const y = Math.max(node.canvasY, bottom + gap)
    const area = freeContentBox(node, { x, y, ...base })
    const startX = area.x + pad, startY = area.y + pad
    const result = cards.filter(c => c.pin).map(c => ({ ...c }))
    if (shared && (node.pin || result.length)) return { error: '并排整理会移动固定内容。请单独整理或先取消固定。' }
    const loose = cards.filter(c => !c.pin).sort((a, b) => a.y - b.y || a.x - b.x)
    const branch = mode === 'tree' ? branchRanks(cards, entries) : null
    const widths = new Map(chapterWidths)
    if (branch) {
      for (const c of loose) {
        const key = branch.get(c.id) || 0
        widths.set(key, Math.max(widths.get(key) || 0, c.w))
      }
    }
    const columns = new Map()
    let cx = startX, cy = startY, rowHeight = 0
    for (const key of [...widths.keys()].sort((a, b) => a - b)) {
      columns.set(key, { x: cx, y: cy })
      cx += widths.get(key) + gap
    }
    const fixed = result.filter(r => r.pin).sort((a, b) => a.y - b.y)
    for (const c of loose) {
      const column = columns.get(mode === 'chapter' ? ranks.get(c.id) ?? Infinity : branch?.get(c.id) || 0)
      if (mode === 'grid' && cx > startX && cx + c.w > area.x + area.w - pad) {
        cx = startX
        cy += rowHeight + gap
        rowHeight = 0
      }
      const card = { ...c, x: column?.x ?? cx, y: column?.y ?? cy }
      for (const obstacle of fixed) {
        if (hits(card, obstacle)) card.y = obstacle.y + obstacle.h + gap
      }
      result.push(card)
      if (column) column.y = card.y + card.h + gap
      else if (mode === 'column') cy = card.y + card.h + gap
      else {
        cx = card.x + card.w + gap
        rowHeight = Math.max(rowHeight, card.y + card.h - cy)
      }
    }
    const w = Math.max(M.freeMinW, ...result.map(c => c.x + c.w - x + pad))
    const h = Math.max(M.freeMinH, ...result.map(c => c.y + c.h - y + pad))
    if (w > M.freeMaxW || h > M.freeMaxH) return { error: '排布超出容器范围，请换一种方式或拆成几个容器。' }
    if (result.some(c => c.pin && (c.x < area.x || c.y < area.y))) return { error: '固定卡片在外框之外，请先贴合内容。' }
    frames.push({ id: node.id, title: node.title || '未命名', x, y, w, h, cards: result })
    bottom = y + h
  }
  if (shared) {
    const width = Math.max(...frames.map(f => f.w))
    for (const frame of frames) frame.w = width
  }
  return { frames }
}
// 拖动从按下时的边界判断归属。临时扩出的边界不参与下一帧命中。
export function containsCardCenter(frame, card, margin = 0) {
  const x = card.x + card.w / 2
  const y = card.y + card.h / 2
  return x >= frame.x - margin && x <= frame.x + frame.w + margin &&
    y >= frame.y + (margin ? 0 : M.headH) - margin && y <= frame.y + frame.h + margin
}

export function growFrame(frame, card, padding = M.padding) {
  const x = Math.min(frame.x, card.x - padding)
  const y = Math.min(frame.y, card.y - M.headH - padding)
  return {
    x, y,
    w: Math.max(frame.x + frame.w, card.x + card.w + padding) - x,
    h: Math.max(frame.y + frame.h, card.y + card.h + padding) - y
  }
}

// 子画布允许独立编辑。返回父层时只扩大显示边界。
// 子画布允许独立编辑。返回父层时只扩大可见边界，折叠不会写入外框或子项坐标。
export function expandedFrames(nodes, open, sizeOf) {
  const frames = new Map()
  if (!open.size) return frames
  const children = new Map()
  for (const n of nodes) {
    if (!open.has(n.parentId) || n.canvasX == null || n.canvasY == null) continue
    if (!children.has(n.parentId)) children.set(n.parentId, [])
    children.get(n.parentId).push(n)
  }
  function frame(n) {
    if (frames.has(n.id)) return frames.get(n.id)
    let box = { x: n.canvasX, y: n.canvasY, ...freeExpandedSize(n) }
    frames.set(n.id, box)
    for (const c of children.get(n.id) || []) {
      const child = open.has(c.id) && c.kind === 'container' ? frame(c)
        : { x: c.canvasX, y: c.canvasY, ...sizeOf(c) }
      box = growFrame(box, child)
    }
    frames.set(n.id, box)
    return box
  }
  for (const n of nodes) if (open.has(n.id) && n.kind === 'container') frame(n)
  return frames
}

export function groupHint(entries, label) {
  const rows = entries.slice(0, 6).map(({ owner, rel }) =>
    label(rel.fromJunction?.ownerId || owner.id) + ({ '--':' — ', '<->':' ↔ ' }[rel.arrows] || ' → ') + label(rel.toJunction?.ownerId || rel.toId) +
    '  ·  ' + (rel.kind || '关联') + (rel.label ? '  ' + rel.label : ''))
  if (entries.length > rows.length) rows.push('另有 ' + (entries.length - rows.length) + ' 条，点击查看')
  return rows.join('\n')
}
