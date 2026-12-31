import { projectFoldedCells, visibleBandRect } from './outline-bands.js'

// 区域树只解释 BoardV1 的布局归属。故事容器在本层始终是一张卡。
const inScope = (item, scopeId) => (item.scopeId ?? null) === (scopeId ?? null)
function localCards(board, scopeId, cards) {
  const seen = new Set()
  return cards.filter(({ id, n }) => {
    if (
      !n ||
      n.id !== id ||
      n.deletedAt ||
      seen.has(id) ||
      (n.workId && n.workId !== board.workId) ||
      (n.parentId || null) !== (scopeId || null)
    )
      return false
    seen.add(id)
    return true
  })
}

function pathOf(byId, id) {
  const seen = new Set()
  while (id) {
    const area = byId.get(id)
    if (!area || seen.has(id)) return []
    seen.add(id)
    id = area.parentAreaId
  }
  return [...seen].reverse()
}

// 从最外层到自身，供搜索和管理菜单按层展开。
export function areaPath(board, id) {
  if (board?.version !== 1) return []
  const area = board.areas.find((a) => a.id === id)
  if (!area) return []
  return pathOf(new Map(board.areas.filter((a) => inScope(a, area.scopeId)).map((a) => [a.id, a])), id)
}

function bounds(rects) {
  let x = Infinity,
    y = Infinity,
    right = -Infinity,
    bottom = -Infinity
  for (const r of rects) {
    x = Math.min(x, r.x)
    y = Math.min(y, r.y)
    right = Math.max(right, r.x + r.w)
    bottom = Math.max(bottom, r.y + r.h)
  }
  return { x, y, w: right - x, h: bottom - y }
}

function frameInset(box, rect) {
  if (!rect || !box) return { left: 0, top: 0, right: 0, bottom: 0 }
  // 随栏收进来的卡片可能超出手绘框，外框不能裁掉它。
  return {
    left: Math.max(0, box.x - rect.x),
    top: Math.max(0, box.y - rect.y),
    right: Math.max(0, rect.x + rect.w - box.x - box.w),
    bottom: Math.max(0, rect.y + rect.h - box.y - box.h)
  }
}

export function packArea(board, pick, name = '新区域') {
  const title = name.trim()
  if (board?.version !== 1 || !title) return board
  const { scopeId = null, cards = [] } = pick
  const byId = new Map(board.areas.filter((a) => inScope(a, scopeId)).map((a) => [a.id, a]))
  const groups = new Set(pick.areaIds)
  const lanes = new Set(pick.bandIds)
  const nodes = new Set(pick.nodeIds)
  const selectedAreas = new Set(),
    selectedBands = new Set(),
    selectedCards = new Set()
  let common
  function independent(owner) {
    const path = pathOf(byId, owner)
    if ((owner && !path.length) || path.some((id) => groups.has(id))) return false
    if (!common) common = path
    else {
      let i = 0
      while (i < common.length && common[i] === path[i]) i++
      common.length = i
    }
    return true
  }
  for (const area of byId.values()) {
    if (groups.has(area.id) && independent(area.parentAreaId)) selectedAreas.add(area.id)
  }
  for (const band of board.bands) {
    if (inScope(band, scopeId) && lanes.has(band.id) && independent(band.areaId)) selectedBands.add(band.id)
  }
  // 仅框中卡片走普通容器命令。手动多选也要把框外随栏成员算入共同上级。
  if (!selectedBands.size && !selectedAreas.size) return board
  for (const card of localCards(board, scopeId, cards)) {
    const m = board.members[card.id]
    if (!nodes.has(card.id) && !selectedBands.has(m?.rowId) && !selectedBands.has(m?.colId)) continue
    if (independent(m?.areaId)) selectedCards.add(card.id)
  }
  const id = crypto.randomUUID()
  const members = { ...board.members }
  for (const key of selectedCards) {
    const old = members[key] ?? { rowId: null, colId: null, manualAxes: [] }
    members[key] = { ...old, areaId: id }
  }
  const bands = board.bands.map((b) => (selectedBands.has(b.id) ? { ...b, areaId: id } : b))
  const areas = board.areas.map((a) => (selectedAreas.has(a.id) ? { ...a, parentAreaId: id } : a))
  const area = { id, scopeId, title, parentAreaId: common.at(-1) ?? null }
  areas.push(area)
  const next = { ...board, bands, areas, members }
  // 变为内层后子框的间距会变化，留白以打包后的真实占位为准。
  const closed = pick.closedIds ?? pick.projection?.areas.filter((a) => a.card).map((a) => a.id)
  const view = pick.rect && projectAreas(next, scopeId, cards, closed, pick.foldedBands).areas.find((a) => a.id === id)
  area.inset = frameInset(view?.box, pick.rect)
  return next
}

export function unpackArea(board, id) {
  if (board?.version !== 1) return board
  const area = board.areas.find((a) => a.id === id)
  if (!area || !areaPath(board, id).length) return board
  const parent = area.parentAreaId ?? null
  const release = (item) => (item.areaId === id ? { ...item, areaId: parent } : item)
  const members = { ...board.members }
  for (const key of Object.keys(members)) members[key] = release(members[key])
  return {
    ...board,
    members,
    bands: board.bands.map((b) => (inScope(b, area.scopeId) ? release(b) : b)),
    areas: board.areas
      .filter((a) => a.id !== id)
      .map((a) => (inScope(a, area.scopeId) && a.parentAreaId === id ? { ...a, parentAreaId: parent } : a))
  }
}

export function renameArea(board, id, name) {
  if (board?.version !== 1) return board
  const title = name.trim()
  const area = board.areas.find((a) => a.id === id)
  if (!area || !title || title === area.title) return board
  return { ...board, areas: board.areas.map((a) => (a.id === id ? { ...a, title } : a)) }
}

// 只从本层根开始遍历。环、失去父级和跨层的记录都不能遮住真实卡片。
function areaTree(board, scopeId) {
  const children = new Map()
  for (const a of board.areas) {
    if (!inScope(a, scopeId)) continue
    const parent = a.parentAreaId ?? null
    if (!children.has(parent)) children.set(parent, [])
    children.get(parent).push(a)
  }
  const tree = new Map()
  function add(parent, depth) {
    for (const area of children.get(parent) ?? []) {
      if (!area.id || tree.has(area.id)) continue
      tree.set(area.id, { area, depth, cards: [], bands: [], children: [] })
    }
  }
  add(null, 0)
  for (const [id, item] of tree) add(id, item.depth + 1)
  return tree
}

// 在按下时捕获一次，后续每帧传入相对于起点的世界坐标增量。
export function startAreaMove(board, id, cards) {
  if (board?.version !== 1) return () => ({ board, nodePatch: [] })
  const area = board.areas.find((a) => a.id === id)
  const tree = areaTree(board, area?.scopeId)
  const group = new Set()
  for (const [key, item] of tree) {
    if (key === id || group.has(item.area.parentAreaId)) group.add(key)
  }
  const positions = localCards(board, area?.scopeId, cards)
    .filter((c) => group.has(board.members[c.id]?.areaId))
    .map((c) => ({ id: c.id, x: c.n.canvasX ?? c.x, y: c.n.canvasY ?? c.y }))
  const initial = board.bands.map((b) =>
    group.has(b.areaId) && inScope(b, area?.scopeId) ? { ...b.rect } : null
  )
  return (dx, dy) => {
    if (!group.size || (!dx && !dy)) return { board, nodePatch: [] }
    const bands = board.bands.map((b, i) => {
      const r = initial[i]
      return r ? { ...b, rect: { ...r, x: r.x + dx, y: r.y + dy } } : b
    })
    const nodePatch = positions.map(({ id, x, y }) => ({ id, canvasX: x + dx, canvasY: y + dy }))
    return { board: { ...board, bands }, nodePatch }
  }
}

function rim(box, inset, gap) {
  const left = Math.max(gap, inset?.left || 0),
    top = Math.max(gap, inset?.top || 0)
  const right = Math.max(gap, inset?.right || 0),
    bottom = Math.max(gap, inset?.bottom || 0)
  return { x: box.x - left, y: box.y - top, w: box.w + left + right, h: box.h + top + bottom }
}

const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y

function projectItem(item, closed, occupied, folded, anchors) {
  const { area, depth, bands, cards, children } = item
  const parts = [
    ...cards.map((c) => anchors.get(c.id) || c),
    ...bands.map((b) => visibleBandRect(b, folded.has(b.id))),
    ...children.map((c) => c.frame)
  ]
  if (!parts.length) return null
  const box = bounds(parts)
  const outline = rim(box, area.inset, depth ? 4 : children.length ? 5 : 6)
  const title = area.title || '未命名区域'
  const singleRow = bands.length === 1 && bands[0].axis === 'row' && !children.length
  const h = singleRow ? 24 : 30
  const w = Math.min(230, Math.max(114, [...title].length * 16 + 68))
  const titleRect = { x: outline.x + 3, y: outline.y - h - 4, w, h }
  // 矩阵左上角有空位才放入标签。子标签和闭合卡都参与避让。
  const corner = { x: outline.x + 4, y: outline.y + 4, w, h }
  if (bands.length && outline.w >= w + 8 && outline.h >= h + 8 && !parts.some((r) => overlaps(r, corner))) {
    Object.assign(titleRect, corner)
  }
  const card = closed ? { id: area.id, x: outline.x, y: outline.y, w: 230, h: 100 } : null
  const head = card || titleRect
  if (!item.coveredBy) {
    // 同级标签相撞时只挪显示代理，不改布局坐标。
    for (let hit; (hit = occupied.find((r) => overlaps(r, head))); ) head.y = hit.y - head.h - 4
    occupied.push(head)
  }
  if (card) Object.assign(titleRect, { x: card.x + 10, y: card.y + 8, w: card.w - 20, h: 32 })
  const frame = card || bounds([outline, titleRect])
  const rows = bands.filter((b) => b.axis === 'row').length
  const counts = { rows, cols: bands.length - rows, nodes: cards.length, children: children.length }
  for (const child of children) {
    for (const key of Object.keys(counts)) counts[key] += child.counts[key]
  }
  const names = cards.map((c) => c.n.title).filter(Boolean)
  const description =
    names.length > 1
      ? names[0] + ' … ' + names.at(-1)
      : names[0] || children.map((c) => c.title).join(' · ') || bands.map((b) => b.title).join(' · ')
  return {
    ...area,
    depth,
    title,
    box,
    card,
    closed,
    outline: card ? null : outline,
    titleRect,
    frame,
    counts,
    description
  }
}

export function projectAreas(board, scopeId, cards, closedIds = [], foldedBands = [], nodes) {
  const areas = [],
    anchors = new Map(),
    hiddenIds = new Set(),
    hiddenBands = []
  const result = { areas, anchors, hiddenIds, hiddenBands, bounds: [] }
  if (board?.version !== 1 || !board.areas.length) {
    result.cells = projectFoldedCells(board, scopeId, cards, foldedBands, nodes)
    return result
  }
  const tree = areaTree(board, scopeId)
  const closed = new Set(closedIds)
  // 从外向内记录第一个收起的祖先。每个真实节点至多一个代理。
  for (const [id, item] of tree) {
    item.coveredBy = tree.get(item.area.parentAreaId)?.proxy
    item.proxy = item.coveredBy || (closed.has(id) ? id : null)
  }
  for (const b of board.bands) {
    const item = tree.get(b.areaId)
    if (!item || !inScope(b, scopeId)) continue
    item.bands.push(b)
    if (item.proxy) hiddenBands.push(b.id)
  }
  for (const c of localCards(board, scopeId, cards)) {
    const item = tree.get(board.members[c.id]?.areaId)
    item?.cards.push(c)
    if (item?.proxy) hiddenIds.add(c.id)
  }

  // 先排除闭合区域，再计算可见栏的交点。外圈与连线必须使用同一组端点。
  const folded = new Set(foldedBands)
  result.cells = projectFoldedCells(board, scopeId, cards, folded, nodes, hiddenBands, hiddenIds)

  // 从内向外计算，父框只包围可见的子框或闭合卡片。
  const occupied = []
  for (const [id, item] of [...tree].reverse()) {
    const projected = projectItem(item, closed.has(id), occupied, folded, result.cells.anchors)
    if (!projected) continue
    tree.get(item.area.parentAreaId)?.children.push(projected)
    if (item.coveredBy) continue
    item.card = projected.card
    areas.push(projected)
    result.bounds.push(projected.frame)
  }
  for (const item of tree.values()) {
    const card = tree.get(item.proxy)?.card
    if (!card) continue
    for (const c of item.cards) {
      anchors.set(c.id, card)
    }
  }
  return result
}
