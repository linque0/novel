import { flattenRelations } from './canvas-relations.js'
import { boardMembership } from './outline-scene.js'

const axes = ['row', 'col']
const keyOf = (axis) => axis + 'Id'
const clamp = (n, min, max) => Math.max(min, Math.min(max, n))
const contains = ({ x, y, w, h }, pt) => pt.x >= x && pt.x < x + w && pt.y >= y && pt.y < y + h
const inScope = (item, scopeId) => (item.scopeId ?? null) === (scopeId ?? null)
const local = (n, board, scopeId) =>
  n && !n.deletedAt && (!n.workId || n.workId === board.workId) && (n.parentId || null) === (scopeId || null)
const emptyMember = () => ({ rowId: null, colId: null, areaId: null, manualAxes: [] })

// 与栏头的可拖动范围、折叠标记共用世界坐标。
export const ROW_HEAD = 119
export const COL_HEAD = 54
export const ROW_FOLD = 46
export const COL_FOLD = 50

// 收展只改变画布占位，命中、外圈和适应视野共用它，拖动仍使用原矩形。
export function visibleBandRect(band, folded) {
  if (!folded) return band.rect
  return band.axis === 'row' ? { ...band.rect, h: ROW_FOLD } : { ...band.rect, w: COL_FOLD }
}

export function bandStyle(axis, input = {}) {
  const row = axis === 'row'
  const ink = row ? '#a47039' : '#407e7b'
  const color = (key) =>
    typeof input?.[key] === 'string' && /^#[0-9a-f]{6}$/i.test(input[key]) ? input[key] : ink
  const number = (key, fallback, min, max) =>
    Number.isFinite(input?.[key]) ? clamp(input[key], min, max) : fallback
  return {
    font: ['sans', 'serif', 'mono'].includes(input?.font) ? input.font : 'serif',
    size: number('size', row ? 18 : 16, 10, 36),
    color: color('color'),
    fill: color('fill'),
    opacity: number('opacity', 6, 0, 100),
    stroke: color('stroke'),
    weight: number('weight', 1, 0, 6),
    line: ['solid', 'dashed', 'dotted', 'none'].includes(input?.line) ? input.line : row ? 'solid' : 'dashed',
    radius: number('radius', row ? 16 : 8, 0, 48)
  }
}

/** 传入同层候选栏，后绘制者在上。手动选择的「无」也是有效覆盖。 */
export function hitBands(bands, center, overrides = {}) {
  const out = {}
  for (const axis of axes) {
    const key = keyOf(axis)
    const pool = bands.filter((b) => b.axis === axis)
    const prior = pool.find((b) => b.id === overrides?.[key])
    if (overrides?.altKey || overrides?.manualAxes?.includes(axis)) {
      out[key] = prior?.id ?? null
      continue
    }
    const hit = (b) => !b.off && contains(b.rect, center)
    out[key] = prior && hit(prior) ? prior.id : (pool.findLast(hit)?.id ?? null)
  }
  return out
}

// 自由横纵栏不一定贯穿彼此。只画实际相交的部分，手动锁在远处的轴不高亮。
export function bandDropZone(bands, center, hit) {
  const target = (id) => bands.find((b) => b.id === id && !b.off && contains(b.rect, center))?.rect
  const row = target(hit.rowId), col = target(hit.colId)
  if (!row || !col) return row || col || null
  const x = Math.max(row.x, col.x), y = Math.max(row.y, col.y)
  const w = Math.min(row.x + row.w, col.x + col.w) - x
  const h = Math.min(row.y + row.h, col.y + col.h) - y
  return { x, y, w, h }
}

export function addBand({ board, scopeId, cards }, axis, rect, id) {
  if (
    board?.version !== 1 ||
    !axes.includes(axis) ||
    !id ||
    board.bands.some((b) => b.id === id) ||
    !rect ||
    ![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) ||
    rect.w <= 0 ||
    rect.h <= 0
  )
    return board
  const row = axis === 'row'
  const peers = board.bands.filter((b) => inScope(b, scopeId) && b.axis === axis)
  const band = {
    id,
    scopeId: scopeId ?? null,
    axis,
    areaId: null,
    rect: { x: rect.x, y: rect.y, w: Math.max(row ? 152 : 88, rect.w), h: Math.max(row ? 64 : 92, rect.h) },
    title: (row ? '横栏 ' : '纵栏 ') + (peers.length + 1),
    subtitle: '',
    note: '',
    style: bandStyle(axis)
  }
  const members = { ...board.members }
  const key = keyOf(axis)
  for (const card of cards) {
    const m = members[card.id] ?? emptyMember()
    if (card.areaHidden || !local(card.n, board, scopeId) || m[key] || m.manualAxes?.includes(axis)) continue
    if (contains(rect, { x: card.x + card.w / 2, y: card.y + card.h / 2 })) {
      members[card.id] = { ...m, [key]: id }
    }
  }
  return { ...board, bands: [...board.bands, band], members }
}

function replaceBand(board, id, change) {
  return { ...board, bands: board.bands.map((b) => (b.id === id ? change(b) : b)) }
}

export function editBand(board, id, input) {
  if (board?.version !== 1) return board
  return replaceBand(board, id, (b) => ({
    ...b,
    title: String(input.title ?? b.title),
    subtitle: String(input.subtitle ?? b.subtitle ?? ''),
    note: String(input.note ?? b.note ?? ''),
    style: bandStyle(b.axis, { ...b.style, ...input.style })
  }))
}

export function releaseBand(board, id) {
  if (board?.version !== 1) return board
  const band = board.bands.find((b) => b.id === id)
  if (!band) return board
  const members = { ...board.members }
  const key = keyOf(band.axis)
  function release(m) {
    const saved = m.saved && release(m.saved)
    const next = saved === m.saved ? m : { ...m, saved }
    return m[key] === id
      ? { ...next, [key]: null, manualAxes: (m.manualAxes || []).filter((a) => a !== band.axis) }
      : next
  }
  for (const nodeId of Object.keys(members)) members[nodeId] = release(members[nodeId])
  return { ...board, bands: board.bands.filter((b) => b.id !== id), members }
}

export function assignBandAxes(board, scopeId, nodeId, input) {
  if (board?.version !== 1) return board
  for (const axis of axes) {
    const id = input[keyOf(axis)]
    if (id && !board.bands.some((b) => b.id === id && b.axis === axis && inScope(b, scopeId))) return board
  }
  // 和松手改格共用区域归属规则。先解除旧手动轴，再将新选择锁定。
  const prior = board.members[nodeId] ?? emptyMember()
  const members = { ...board.members, [nodeId]: { ...prior, manualAxes: [] } }
  const next = boardMembership({ ...board, members }, nodeId, input)
  const manualAxes = axes.filter((a) => input.manualAxes?.includes(a))
  if (!next.members[nodeId] && !manualAxes.length && !prior.saved) return next
  next.members[nodeId] = { ...prior, ...emptyMember(), ...next.members[nodeId], manualAxes }
  return next
}

function minExtent(card, dim) {
  if (card.n.kind !== 'container') return dim === 'w' ? 116 : 57
  if (dim === 'w') return card.open ? 260 : 206
  return card.open ? 220 : 144
}

function setExtent(patch, card, dim, value) {
  const free = card.n.kind === 'container' && card.n.containerLayout !== 'compact'
  const suffix = dim.toUpperCase()
  if (free && card.open === false) {
    patch['collapsed' + suffix] = value
  } else {
    patch[dim] = value
    patch['manual' + suffix] = true
    if (free) patch['free' + suffix] = value
  }
}

// 按下时的显示位置可能含开合让位。只把显示增量加到原坐标，不能固化临时偏移。
function origin(card, pos) {
  return card.n[pos === 'x' ? 'canvasX' : 'canvasY'] ?? card[pos]
}

export function previewBandTransform({ board, scopeId, cards }, { bandId, dir = '', dx = 0, dy = 0 }) {
  const unchanged = { board, nodePatch: [] }
  if (board?.version !== 1) return unchanged
  const band = board.bands.find((b) => b.id === bandId && inScope(b, scopeId))
  if (!band || !Number.isFinite(dx) || !Number.isFinite(dy)) return unchanged
  const key = keyOf(band.axis)
  const items = cards.filter(
    (c) =>
      local(c.n, board, scopeId) && board.members[c.id]?.[key] === bandId && !(dir && (c.n.pin || c.n.fixed))
  )
  const rect = { ...band.rect }
  const patches = items.map((c) => ({ id: c.id }))
  let limited = false
  const row = band.axis === 'row'

  function transform(pos, dim, coord, near, far, delta, head, minimum) {
    if (!dir) {
      rect[pos] += Math.round(delta)
      return
    }
    if (!dir.includes(near) && !dir.includes(far)) return
    const room = Math.max(1, rect[dim] - head)
    let minSize = minimum
    for (const c of items) {
      const ratio = Math.min(1, minExtent(c, dim) / Math.max(1, c[dim]))
      minSize = Math.max(minSize, head + room * ratio)
    }
    const requested = rect[dim] + Math.round(dir.includes(near) ? -delta : delta)
    const size = Math.max(Math.min(rect[dim], Math.ceil(minSize)), requested)
    limited ||= requested < size
    if (size === rect[dim]) return
    if (dir.includes(near)) rect[pos] += rect[dim] - size
    rect[dim] = size
    const scale = (size - head) / room
    items.forEach((card, i) => {
      const max = dim === 'w' && card.n.kind === 'container' ? Math.max(720, card.w) : Infinity
      const extent = Math.min(max, Math.round(card[dim] * scale))
      const offset = card[pos] - band.rect[pos] - head
      const target = rect[pos] + head + clamp(offset * scale, 0, Math.max(0, size - head - extent))
      patches[i][coord] = Math.round(origin(card, pos) + target - card[pos])
      setExtent(patches[i], card, dim, extent)
    })
  }

  transform('x', 'w', 'canvasX', 'w', 'e', dx, row ? ROW_HEAD : 0, row ? 152 : 88)
  transform('y', 'h', 'canvasY', 'n', 's', dy, row ? 0 : COL_HEAD, row ? 64 : 92)
  if (Object.keys(band.rect).every((k) => rect[k] === band.rect[k])) {
    return limited ? { ...unchanged, limited } : unchanged
  }
  if (!dir) {
    items.forEach((c, i) => {
      patches[i].canvasX = Math.round(origin(c, 'x') + dx)
      patches[i].canvasY = Math.round(origin(c, 'y') + dy)
    })
  }
  const result = { board: replaceBand(board, bandId, (b) => ({ ...b, rect })), nodePatch: patches }
  if (limited) result.limited = true
  return result
}

// 一条折叠带上按卡片原中心就近放置。双折交点固定，其他标记只在交点之间让位。
function layoutStrip(band, list) {
  const vertical = band.axis === 'col'
  const pos = vertical ? 'y' : 'x'
  const dim = vertical ? 'h' : 'w'
  const start = band.rect[pos] + (vertical ? COL_HEAD : ROW_HEAD)
  const end = band.rect[pos] + band.rect[dim]
  list.sort((a, b) => a[pos] - b[pos])
  let left = start
  let group = []
  function flush(right) {
    if (!group.length) return
    const span = Math.max(0, right - left)
    const slot = Math.max(22, span / group.length)
    // 紧凑时也为真实连线的两端箭头留空，空间充足时仍就近对齐原卡中心。
    const gap = Math.min(22, slot / 3)
    const length = Math.min(124, slot - gap)
    let cursor = left
    group.forEach((pin, i) => {
      const limit = right - (length + gap) * (group.length - i)
      pin[pos] = clamp(pin[pos] - length / 2, cursor, Math.max(cursor, limit))
      pin[dim] = length
      cursor = pin[pos] + length + gap
    })
    group = []
  }
  for (const pin of list) {
    if (!pin.both) group.push(pin)
    else {
      flush(pin[pos] - 6)
      left = pin[pos] + pin[dim] + 6
    }
  }
  flush(end)
}

// 按真实节点追溯，保留关联类型、方向和连接点，不推测相邻事件间的因果。
function traceRelations(byId, owners) {
  const findPin = (id) => {
    const visited = new Set()
    while (id && !visited.has(id)) {
      if (owners.has(id)) return owners.get(id)
      visited.add(id)
      id = byId.get(id)?.parentId
    }
  }
  const entries = flattenRelations(byId.values())
  const hosts = new Map(entries.map((e) => [e.rel.id, e]))
  function junction(ref) {
    if (!ref) return ''
    const host = hosts.get(ref.relId)
    if (host?.owner.id !== ref.ownerId) return null
    const j = host.rel.junctions?.find((item) => item.id === ref.junctionId)
    return j ? j.label || '连接点' : null
  }
  for (const { owner, rel } of entries) {
    const fromId = rel.fromJunction?.ownerId || owner.id
    const toId = rel.toJunction?.ownerId || rel.toId
    if (!byId.has(fromId) || !byId.has(toId)) continue
    const a = findPin(fromId),
      b = findPin(toId)
    if (!a && !b) continue
    const fromJunction = junction(rel.fromJunction),
      toJunction = junction(rel.toJunction)
    if (fromJunction == null || toJunction == null) continue
    const link = {
      id: rel.id,
      fromId,
      toId,
      fromJunction,
      toJunction,
      kind: rel.kind || '关联',
      label: rel.label || '',
      arrows: rel.arrows || '->',
      fromPin: a?.id,
      toPin: b?.id
    }
    a?.links.push(link)
    if (b && b !== a) b.links.push(link)
  }
}

export function projectFoldedCells(board, scopeId, cards, folded, nodes, hiddenBands = [], hiddenIds) {
  const result = { pins: [], anchors: new Map(), hiddenIds: new Set() }
  const off = new Set(folded),
    hidden = new Set(hiddenBands)
  if (!off.size || board?.version !== 1) return result
  const bands = new Map(
    board.bands.filter((b) => inScope(b, scopeId) && off.has(b.id) && !hidden.has(b.id)).map((b) => [b.id, b])
  )
  if (!bands.size) return result
  const hiddenAreas = new Set(board.bands.filter((b) => hidden.has(b.id) && b.areaId).map((b) => b.areaId))
  const byId = nodes && new Map(
    nodes.filter((n) => !n.deletedAt && (!n.workId || n.workId === board.workId)).map((n) => [n.id, n])
  )
  const cells = new Map(),
    strips = new Map(),
    owners = new Map()
  for (const card of cards) {
    const n = byId ? byId.get(card.id) : card.n
    if (!local(n, board, scopeId)) continue
    const m = board.members[n.id]
    if (!m || card.areaHidden || hiddenIds?.has(n.id) || hiddenAreas.has(m.areaId)) continue
    const row = bands.get(m.rowId),
      col = bands.get(m.colId)
    const r = row?.axis === 'row' ? row : null
    const c = col?.axis === 'col' ? col : null
    if (!r && !c) continue
    const both = Boolean(r && c)
    const id = 'band:' + encodeURIComponent(JSON.stringify([r?.id, c?.id, both ? null : n.id]))
    if (!cells.has(id)) {
      const w = both ? 22 : c ? 30 : 0
      const h = both ? 22 : r ? 30 : 0
      const pin = {
        id,
        both,
        vertical: Boolean(c && !r),
        rowId: r?.id,
        colId: c?.id,
        x: c ? c.rect.x + (COL_FOLD - w) / 2 : card.x + card.w / 2,
        y: r ? r.rect.y + (ROW_FOLD - h) / 2 : card.y + card.h / 2,
        w,
        h,
        members: [],
        links: []
      }
      cells.set(id, pin)
      for (const band of [r, c]) {
        if (!band) continue
        if (!strips.has(band)) strips.set(band, [])
        strips.get(band).push(pin)
      }
    }
    const pin = cells.get(id)
    pin.members.push(n)
    owners.set(n.id, pin)
  }
  for (const [band, pins] of strips) layoutStrip(band, pins)
  for (const pin of cells.values()) {
    const { x, y, w, h, id } = pin
    const anchor = { x, y, w, h, id }
    result.pins.push(pin)
    for (const n of pin.members) {
      result.anchors.set(n.id, anchor)
      result.hiddenIds.add(n.id)
    }
  }
  if (owners.size && byId) traceRelations(byId, owners)
  return result
}
