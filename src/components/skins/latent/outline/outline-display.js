// 只使用当前层的原始矩形。展开增加的占位和拖动中的草稿都不能成为下一次布局的输入。
const intersects = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y

export function displayOffsets(items, expanded) {
  const offsets = new Map()
  if (!expanded.size) return offsets
  const blockers = []
  // 先定位展开项，避免稍高的右邻居被提前跳过。固定项是障碍，不能把它们推走。
  const pins = items.filter((item) => item.pin)
  const order = [...items].sort(
    (a, b) => Number(expanded.has(b.id)) - Number(expanded.has(a.id)) || a.y - b.y || a.x - b.x
  )
  for (const item of order) {
    let x = item.x,
      y = item.y
    if (!item.pin) {
      for (const b of blockers) {
        const beside = item.x >= b.base.x + b.base.w
        const below = item.y >= b.base.y + b.base.h
        if (!beside && !below) continue
        // 推开刚被展开卡片盖住的邻居。连续排列的卡片不能被跳过。
        if (!intersects({ ...item, x, y }, b.swept)) continue
        const right = b.x + b.w + 16,
          bottom = b.y + b.h + 16
        if (beside && (!below || right - x < bottom - y)) x = Math.max(x, right)
        else y = Math.max(y, bottom)
      }
      if (expanded.has(item.id) || x !== item.x || y !== item.y) {
        const base = { ...item, w: item.baseW ?? item.w, h: item.baseH ?? item.h }
        for (const pin of pins) {
          if (!intersects({ ...item, x, y }, pin) || intersects(base, pin)) continue
          if (pin.x >= item.x + base.w) x = pin.x - item.w - 16
          else y = pin.y - item.h - 16
        }
      }
    }
    const shifted = x !== item.x || y !== item.y
    if (shifted) offsets.set(item.id, { dx: x - item.x, dy: y - item.y })
    const base = { x: item.x, y: item.y, w: item.baseW ?? item.w, h: item.baseH ?? item.h }
    if (shifted || (expanded.has(item.id) && (item.w > base.w || item.h > base.h))) {
      const left = Math.min(item.x, x),
        top = Math.min(item.y, y)
      blockers.push({
        ...item,
        x,
        y,
        base,
        swept: { x: left, y: top, w: x - left + item.w, h: y - top + item.h }
      })
    }
  }
  return offsets
}

export function planTidy(
  nodes,
  scope,
  sizeOf,
  maxWidth,
  selection,
  packLayer,
  positionOf = (node) => ({ x: node.canvasX, y: node.canvasY })
) {
  const layer = nodes.filter((n) => (n.parentId || null) === scope)
  const movable = layer.filter((n) => !n.pin && (!selection.size || selection.has(n.id)))
  const chosen = new Set(movable.map((n) => n.id))
  const obstacles = layer
    .filter((n) => !chosen.has(n.id))
    .map((n) => ({ ...positionOf(n), ...sizeOf(n) }))
    .filter((r) => Number.isFinite(r.x) && Number.isFinite(r.y))
  const { positions } = packLayer(movable, scope, sizeOf, { maxWidth })
  const result = new Map()
  for (const node of movable) {
    const pos = positions.get(node.id)
    if (!pos) continue
    const rect = { ...pos, ...sizeOf(node) }
    let hit
    while ((hit = obstacles.find((other) => intersects(other, rect)))) rect.y = hit.y + hit.h + 24
    obstacles.push(rect)
    if (rect.x !== node.canvasX || rect.y !== node.canvasY) result.set(node.id, { x: rect.x, y: rect.y })
  }
  return result
}

export function settleDrag(raw, frozen, final) {
  return {
    // 仍在同一让位轨道内时只保存拖动增量，越过边界时按实际落点重新布局。
    x: raw.x + (frozen?.dx === final?.dx ? 0 : frozen?.dx || 0),
    y: raw.y + (frozen?.dy === final?.dy ? 0 : frozen?.dy || 0)
  }
}

export function marqueeSelection(cards, start, end) {
  const x = Math.min(start.x, end.x),
    y = Math.min(start.y, end.y)
  const rect = { x, y, w: Math.abs(end.x - start.x), h: Math.abs(end.y - start.y) }
  const ids = cards
    .filter(
      (r) =>
        r.x + r.w / 2 >= x && r.x + r.w / 2 <= x + rect.w && r.y + r.h / 2 >= y && r.y + r.h / 2 <= y + rect.h
    )
    .map((r) => r.id)
  return { rect, ids }
}
