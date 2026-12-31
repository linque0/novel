import { flattenRelations, relationTransaction } from '../../../outline/canvas-relations.js'
import { isMiniBox } from './outline-mini-view.js'

// 手势只生成差量。确认时由 olnodeApplyBoard 统一核对版号、实体锁和关系，登记一次历史。
const idOK = id => typeof id === 'string' && !!id.trim() && id !== '__proto__'
const copy = value => JSON.parse(JSON.stringify(value))
const point = p => Number.isFinite(p?.x) && Number.isFinite(p.y)
const scope = n => n.parentId || null
const order = n => n.sortOrder || 0
const nextOrder = rows => rows.reduce((max, n) => Math.max(max, order(n)), -1000) + 1000
const local = n => n.outlineFrame || isMiniBox(n)

// 选区的外缘为对齐基准。按实际宽高分配间隙，不能用等分中心点代替等间距。
export function batchPositions(cards, action, delta = {}) {
  const result = new Map()
  if (!Array.isArray(cards) || !cards.length || cards.some(c => !point(c) || !idOK(c.id) ||
      !Number.isFinite(c.w) || !Number.isFinite(c.h) || c.w <= 0 || c.h <= 0) ||
      new Set(cards.map(c => c.id)).size !== cards.length) return result
  if (action === 'move') {
    const dx = delta.dx ?? delta.x ?? 0, dy = delta.dy ?? delta.y ?? 0
    if (Number.isFinite(dx) && Number.isFinite(dy)) {
      for (const c of cards) result.set(c.id, { x: c.x + dx, y: c.y + dy })
    }
    return result
  }
  if (cards.length < 2 || !['left','right','centerX','top','bottom','centerY','gapX','gapY'].includes(action)) return result
  const horizontal = ['left','right','centerX','gapX'].includes(action)
  const axis = horizontal ? 'x' : 'y', size = horizontal ? 'w' : 'h'
  const lo = cards.reduce((v, c) => Math.min(v, c[axis]), Infinity)
  const hi = cards.reduce((v, c) => Math.max(v, c[axis] + c[size]), -Infinity)
  const gap = action.startsWith('gap')
  if (gap && cards.length < 3) return result
  const sorted = gap ? [...cards].sort((a, b) => a[axis] - b[axis]) : cards
  const space = (hi - lo - cards.reduce((v, c) => v + c[size], 0)) / (cards.length - 1)
  let cursor = lo
  for (const c of sorted) {
    const p = { x: c.x, y: c.y }
    p[axis] = gap ? cursor : action.startsWith('center') ? (lo + hi - c[size]) / 2
      : action === 'right' || action === 'bottom' ? hi - c[size] : lo
    result.set(c.id, p)
    cursor += c[size] + (space < 0 ? 16 : space)
  }
  return result
}

function layer(nodes, board, scopeId) {
  if (!Array.isArray(nodes) || board?.version !== 1 || !idOK(board.workId)) return null
  const byId = new Map(), children = new Map()
  for (const n of nodes) {
    if (!idOK(n?.id) || n.workId !== board.workId || byId.has(n.id)) return null
    byId.set(n.id, n)
    if (n.deletedAt || n.kind === 'arrow') continue
    if (!children.has(scope(n))) children.set(scope(n), [])
    children.get(scope(n)).push(n)
  }
  const seen = new Set()
  for (let id = scopeId; id;) {
    const n = byId.get(id)
    if (!n || n.deletedAt || n.kind !== 'container' || seen.has(id)) return null
    seen.add(id)
    id = scope(n)
  }
  return { byId, children, siblings: children.get(scopeId) || [] }
}

// 旧泳道使用绝对坐标。遇到自由框就停止平移其内部，复制仍需遍历完整子树。
function selection(nodes, ids, { board, scopeId = null, cards = [] }, deep) {
  const data = layer(nodes, board, scopeId)
  if (!data || !ids.length || new Set(ids).size !== ids.length) return null
  const origins = new Map(cards.map(c => [c.id, c]))
  const rows = [], seen = new Set()
  for (const id of ids) {
    const n = data.byId.get(id)
    if (!n || n.deletedAt || n.kind === 'arrow' || scope(n) !== scopeId) return null
    const origin = origins.get(id) || { x: n.canvasX, y: n.canvasY }
    if (!point(origin)) return null
    rows.push({ n, root: id, origin, shift: true })
  }
  for (const item of rows) {
    const { n, shift, root, origin } = item
    if (seen.has(n.id)) return null
    seen.add(n.id)
    const translate = shift && !local(n) && (n.id !== root || n.kind === 'container')
    if (deep || translate) {
      for (const child of data.children.get(n.id) || []) rows.push({ n: child, root, origin, shift: translate })
    }
  }
  return { rows, siblings: data.siblings, byId: data.byId }
}

function shiftPosition({ n, root, origin, shift }, dx, dy) {
  const changes = {}
  if (n.id === root) return { canvasX: origin.x + dx, canvasY: origin.y + dy }
  if (shift && n.canvasX != null) changes.canvasX = n.canvasX + dx
  if (shift && n.canvasY != null) changes.canvasY = n.canvasY + dy
  return changes
}

export function planPositions(nodes, positions, options) {
  if (!(positions instanceof Map)) return null
  const ids = [...positions.keys()]
  const data = selection(nodes, ids, options, false)
  if (!data) return null
  const nodePatch = []
  for (const item of data.rows) {
    const p = positions.get(item.root)
    if (!point(p)) return null
    const coords = shiftPosition(item, p.x - item.origin.x, p.y - item.origin.y)
    if (Object.keys(coords).some(k => coords[k] !== item.n[k])) nodePatch.push({ id: item.n.id, ...coords })
  }
  return { board: options.board, nodePatch, ids, sourceIds: data.rows.map(r => r.n.id) }
}

function copyLayout(board, nodeIds, fresh) {
  const bands = board.bands.filter(b => nodeIds.has(b.scopeId)).map(copy)
  const areas = board.areas.filter(a => nodeIds.has(a.scopeId)).map(copy)
  const keys = new Map([...areas, ...bands].map(item => [item.id, fresh()]))
  const remap = id => keys.get(id) ?? id
  for (const item of [...bands, ...areas]) {
    item.id = keys.get(item.id)
    item.scopeId = nodeIds.get(item.scopeId)
    if (item.areaId) item.areaId = remap(item.areaId)
    if (item.parentAreaId) item.parentAreaId = remap(item.parentAreaId)
  }
  const members = { ...board.members }
  for (const [from, to] of nodeIds) {
    if (!Object.hasOwn(board.members, from)) continue
    members[to] = copy(board.members[from])
    for (let m = members[to]; m; m = m.saved) {
      for (const key of ['rowId','colId','areaId']) m[key] = remap(m[key])
    }
  }
  const result = { ...board, areas: [...board.areas, ...areas], bands: [...board.bands, ...bands], members }
  if (board.sketches?.length) {
    const attached = board.sketches.filter(s => nodeIds.has(s.anchorId) ||
      (!s.anchorId && nodeIds.has(s.scopeId)))
    if (attached.length) result.sketches = [...board.sketches, ...attached.map(s=>({
      ...copy(s), id:fresh(), anchorId:nodeIds.get(s.anchorId) || null, scopeId:nodeIds.get(s.scopeId) ?? s.scopeId
    }))]
  }
  return result
}

// 先裁掉端点在选区外的连线，再重建保留边与连接点的 ID。内部跨层引用只指向副本。
function copyEdges(rows, nodeIds, fresh) {
  const source = rows.map(({ n }) => ({ id: n.id, rels: n.rels || [] }))
  const pruned = relationTransaction(source, { type: 'prune' }).nodes
  const edges = flattenRelations(pruned)
  const remap = new Map()
  const key = (node, edge) => JSON.stringify([node, edge])
  for (const { owner, rel } of edges) {
    const index = key(owner.id, rel.id)
    rel.id = fresh()
    const junctions = new Map()
    for (const j of rel.junctions || []) {
      junctions.set(j.id, fresh())
      j.id = junctions.get(j.id)
    }
    remap.set(index, { id: rel.id, junctions })
  }
  for (const { rel } of edges) {
    if (rel.toId) rel.toId = nodeIds.get(rel.toId)
    for (const ref of [rel.fromJunction, rel.toJunction]) {
      if (!ref) continue
      const host = remap.get(key(ref.ownerId, ref.relId))
      ref.ownerId = nodeIds.get(ref.ownerId)
      ref.relId = host.id
      ref.junctionId = host.junctions.get(ref.junctionId)
    }
  }
  return new Map(pruned.map(n => [n.id, n.rels]))
}

export function planCopy(nodes, input, options) {
  const ids = [...input]
  const { board, uid, dx = 32, dy = 32, now = Date.now() } = options
  if (![dx, dy, now].every(Number.isFinite) || typeof uid !== 'function') return null
  const data = selection(nodes, ids, options, true)
  if (!data) return null
  const used = new Set([...data.byId.keys(), ...board.bands.map(b => b.id), ...board.areas.map(a => a.id)])
  let invalid = false
  function fresh() {
    const id = uid()
    if (!idOK(id) || used.has(id)) invalid = true
    used.add(id)
    return id
  }
  const nodeIds = new Map(data.rows.map(({ n }) => [n.id, fresh()]))
  const layout = copyLayout(board, nodeIds, fresh)
  const rels = copyEdges(data.rows, nodeIds, fresh)
  if (invalid) return null
  const next = nextOrder(data.siblings)
  const ranks = new Map(data.rows.slice(0, ids.length).sort((a,b) => order(a.n) - order(b.n))
    .map(({ n }, i) => [n.id, next + i * 1000]))
  const nodePatch = data.rows.map(item => {
    const { n } = item
    const row = copy({ ...n, rels: [] })
    for (let origin = row.outlineOrigin; origin; origin = origin.previous) {
      origin.frameId = nodeIds.get(origin.frameId) ?? origin.frameId
    }
    return {
      ...row, id: nodeIds.get(n.id), parentId: nodeIds.get(n.parentId) ?? scope(n),
      sortOrder: ranks.get(n.id) ?? order(n), rels: rels.get(n.id), ...shiftPosition(item, dx, dy),
      createdAt: now, updatedAt: now, deletedAt: null
    }
  })
  return { board: layout, nodePatch, ids: ids.map(id => nodeIds.get(id)), sourceIds: [...nodeIds.keys()] }
}

export function planLinkedNode(nodes, node, source, { board, uid, toSide, fields, now = Date.now() }) {
  if (!node || !idOK(node.id) || node.deletedAt || ![node.canvasX,node.canvasY,now].every(Number.isFinite) ||
      (node.workId && node.workId !== board?.workId) || node.rels?.length) return null
  const data = layer(nodes, board, scope(node))
  if (!data || data.byId.has(node.id)) return null
  const row = {
    kind: 'event', refId: null, title: '', text: '', html: null, fold: false, tags: [],
    w: null, h: null, shape: 'process', pin: false, rels: [], ...node,
    workId: board.workId, parentId: scope(node), sortOrder: nextOrder(data.siblings),
    status: node.status || (!node.kind || node.kind === 'event' ? 'planned' : ''),
    createdAt: now, updatedAt: now, deletedAt: null
  }
  const plan = { board, nodePatch: [row], ids: [node.id], sourceIds: [] }
  if (!source) return plan
  const owner = data.byId.get(source.nodeId || source.ownerId)
  if (!owner || owner.deletedAt || owner.kind === 'arrow' || typeof uid !== 'function') return null
  // 新边只会写入来源节点，不把整本富文本传给关系事务。
  const draft = nodes.filter(n => !n.deletedAt).map(n => ({ id: n.id, rels: n.rels || [] }))
  draft.push({ id: row.id, rels: [] })
  const linked = relationTransaction(draft, {
    type: 'connect', source, target: { nodeId: row.id, side: toSide }, fields
  }, { uid, now: () => now })
  if (!linked.ok || linked.ownerId !== owner.id) return null
  plan.sourceIds.push(owner.id)
  plan.nodePatch.push({ id: owner.id, rels: linked.nodes.find(n => n.id === owner.id).rels })
  return plan
}
