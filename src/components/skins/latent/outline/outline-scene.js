// 仅用于渲染的代理节点。关系仍由真实源节点持有，绝不把代理或预览坐标写入故事树。
export function composeScene(nodes, layout, scopeId, areas, cells) {
  const proxies = new Map(),
    hidden = new Map()
  for (const n of layout.layer) {
    const box = areas.anchors.get(n.id) || cells.anchors.get(n.id)
    if (!box || !box.id) continue
    const key = '@outline:' + box.id
    if (!proxies.has(key))
      proxies.set(key, {
        id: key,
        parentId: scopeId,
        kind: 'proxy',
        title: box.title || box.name || '折叠区域',
        canvasX: box.x,
        canvasY: box.y,
        renderRect: { x: box.x, y: box.y, w: box.w, h: box.h }
      })
    hidden.set(n.id, key)
  }
  const visibleIds = new Set(layout.visibleIds)
  const mini = layout.mini.items.filter((item) => {
    if (!hidden.has(item.clipId)) return true
    visibleIds.delete(item.node.id)
    return false
  })
  for (const id of hidden.keys()) visibleIds.delete(id)
  for (const id of proxies.keys()) visibleIds.add(id)
  return {
    proxies,
    visibleIds,
    hidden,
    mini: { ...layout.mini, items: mini, byId: new Map(mini.map((item) => [item.node.id, item])) },
    layer: layout.layer.filter((n) => !hidden.has(n.id)),
    nodes: !hidden.size
      ? nodes
      : [
          ...nodes.map((n) => (hidden.has(n.id) ? { ...n, parentId: hidden.get(n.id) } : n)),
          ...proxies.values()
        ]
  }
}

export function previewRows(nodes, patch) {
  if (!patch?.length) return nodes
  const byId = new Map(patch.map((row) => [row.id, row]))
  return nodes.map((node) => (byId.has(node.id) ? { ...node, ...byId.get(node.id) } : node))
}

export function drawRect(start, end) {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    w: Math.abs(end.x - start.x),
    h: Math.abs(end.y - start.y)
  }
}

export function toLocalCard(rect, project) {
  const a = project(rect),
    b = project({ x: rect.x + rect.w, y: rect.y + rect.h })
  return { ...rect, ...drawRect(a, b) }
}

function ancestors(board, id) {
  const result = new Set()
  while (id && !result.has(id)) {
    result.add(id)
    id = board.areas.find((item) => item.id === id)?.parentAreaId
  }
  return result
}

export function boardMembership(board, id, hit) {
  const old = board.members[id] || {}
  const manualAxes = old.manualAxes || []
  const rowId = (manualAxes.includes('row') ? old.rowId : hit.rowId) || null
  const colId = (manualAxes.includes('col') ? old.colId : hit.colId) || null
  if (rowId === (old.rowId || null) && colId === (old.colId || null)) return board
  const groups = board.bands
    .filter((b) => b.id === rowId || b.id === colId)
    .map((b) => b.areaId)
    .filter(Boolean)
  // 仅在原区域来自旧分栏时随栏转移。作者主动打包的散卡保持原区域。
  const previousBand = board.bands.some(
    (b) => (b.id === old.rowId || b.id === old.colId) && b.areaId === old.areaId
  )
  const areaId =
    (!previousBand && old.areaId) ||
    groups.sort((a, b) => ancestors(board, b).size - ancestors(board, a).size)[0] ||
    null
  const members = { ...board.members }
  if (!rowId && !colId && !areaId && !manualAxes.length) delete members[id]
  else members[id] = { ...old, rowId, colId, areaId, manualAxes }
  return { ...board, members }
}

export function revealParents(board, id, { closed, folded }) {
  const m = board.members[id] || {}
  const parents = ancestors(board, m.areaId)
  for (const b of board.bands)
    if (b.id === m.rowId || b.id === m.colId) {
      for (const parent of ancestors(board, b.areaId)) parents.add(parent)
    }
  return {
    closed: closed.filter((a) => !parents.has(a)),
    folded: folded.filter((b) => b !== m.rowId && b !== m.colId)
  }
}
