import { groupingLayout } from '../../../../services/outline-grouping.js'
import { visibleBandRect } from './outline-bands.js'

const contains = (box, x, y) =>
  x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h
const centered = (box, r) => r && contains(box, r.x + r.w / 2, r.y + r.h / 2)

function covers(box, r) {
  if (!r || !(r.w > 0 && r.h > 0)) return false
  const width = Math.min(box.x + box.w, r.x + r.w) - Math.max(box.x, r.x)
  const height = Math.min(box.y + box.h, r.y + r.h) - Math.max(box.y, r.y)
  return width >= r.w * .79 && height >= r.h * .75
}

function hitBand(box, band, folded) {
  const r = visibleBandRect(band, folded)
  if (!covers(box, r)) return false
  return band.axis === 'row'
    ? contains(box, r.x + Math.min(56, r.w / 2), r.y + r.h / 2)
    : contains(box, r.x + r.w / 2, r.y + Math.min(24, r.h / 2))
}

// 起点、终点已由手势层逆变换并裁到同一层。传 null 时只使用显式选择，不扫包围盒。
export function pickContainer(rect, layer, board) {
  if (!layer || !Array.isArray(layer.cards)) return null
  const scopeId = layer.scopeId || null
  const layout = groupingLayout(board, layer.workId ?? board?.workId)
  if (!layout) return null
  const { areas, bands, members } = layout
  const manual = rect == null ? layer : null
  let box = null
  if (!manual) {
    const { x, y, w, h } = rect
    if (![x, y, w, h].every(Number.isFinite)) return null
    box = { x: Math.min(x, x + w), y: Math.min(y, y + h), w: Math.abs(w), h: Math.abs(h) }
  }

  // Shift 追加框选以按下时的集合为基准，缩回框时不会累积经过的栏。
  const groups = new Set(layer.areaIds)
  const lanes = new Set(layer.bandIds)
  const chosen = new Set(manual?.nodeIds)
  const hidden = new Set(layer.hiddenBands)
  const local = item => item && (item.scopeId ?? null) === scopeId
  for (const id of groups) if (!local(areas.get(id))) return null
  for (const id of lanes) if (!local(bands.get(id)) || hidden.has(id)) return null
  if (box) {
    const folded = new Set(layer.foldedBands)
    for (const a of layer.areas ?? []) {
      if (!local(areas.get(a.id))) continue
      if (a.card ? centered(box, a.card) : covers(box, a.outline) && centered(box, a.titleRect)) groups.add(a.id)
    }
    for (const b of bands.values()) {
      if (local(b) && !hidden.has(b.id) && hitBand(box, b, folded.has(b.id))) lanes.add(b.id)
    }
  }

  // 区域保留原有子树。即使同时圈入子区、栏、交叉卡，也只把最高一层交给打包命令。
  function covered(id) {
    while (id) {
      if (groups.has(id)) return true
      id = areas.get(id)?.parentAreaId
    }
    return false
  }
  const areaIds = [...groups].filter(id => !covered(areas.get(id).parentAreaId))
  for (const id of lanes) if (covered(bands.get(id).areaId)) lanes.delete(id)
  const follows = m => lanes.has(m?.rowId) || lanes.has(m?.colId)
  const nodes = new Set(), cards = [], excluded = new Set()
  for (const card of layer.cards) {
    const { n, id } = card
    if (!n || n.id !== id || n.deletedAt || (n.parentId || null) !== scopeId || card.visible === false) {
      excluded.add(id)
      continue
    }
    if (layout.workId && n.workId && n.workId !== layout.workId) return null
    const m = members[id]
    if (nodes.has(id) || covered(m?.areaId)) continue
    if (follows(m) || (box ? centered(box, card) : chosen.has(id))) {
      nodes.add(id)
      cards.push(card)
    }
  }
  // 折叠行列交点没有可见矩形，仍须带上该栏直属成员的真实 ID。
  if (lanes.size) {
    for (const [id, m] of Object.entries(members)) {
      if (follows(m) && !excluded.has(id) && !covered(m.areaId)) nodes.add(id)
    }
  }
  for (const id of chosen) if (!nodes.has(id) && !covered(members[id]?.areaId)) return null
  const kind = areaIds.length || lanes.size ? 'area' : nodes.size ? 'group' : 'empty'
  return { kind, rect: box, nodeIds: [...nodes], bandIds: [...lanes], areaIds, scopeId, cards }
}
