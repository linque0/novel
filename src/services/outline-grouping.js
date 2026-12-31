// 只生成一次 Store 提交所需的差量。版本、撤销及持久化由调用方统一处理。
const validId = id => typeof id === 'string' && id.trim() && id !== '__proto__'
const scopeOf = n => n.parentId || null
const order = n => n.sortOrder ?? 0
const byOrder = (a, b) => order(a) - order(b)
const emptyMember = () => ({ rowId: null, colId: null, areaId: null, manualAxes: [] })
const validPosition = n => [n.canvasX, n.canvasY, n.sortOrder].every(v => v == null || Number.isFinite(v))
const validRect = r => r && [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.w > 0 && r.h > 0

function acyclic(rows, parentKey) {
  const done = new Set()
  for (const row of rows.values()) {
    const path = new Set()
    let current = row
    while (current && !done.has(current.id)) {
      if (path.has(current.id)) return false
      path.add(current.id)
      current = rows.get(current[parentKey])
    }
    for (const id of path) done.add(id)
  }
  return true
}

// 预览与提交共用作用层索引。无排版的旧稿也可以直接画框。
export function groupingLayout(board, workId) {
  const bands = new Map(), areas = new Map()
  if (board != null) {
    if (board.version !== 1 || !validId(workId) || board.workId !== workId ||
        !Array.isArray(board.bands) || !Array.isArray(board.areas) ||
        !board.members || typeof board.members !== 'object' || Array.isArray(board.members)) return null
    for (const a of board.areas) {
      if (!validId(a?.id) || areas.has(a.id)) return null
      areas.set(a.id, a)
    }
    const validOwner = (item, id) => !id || (areas.has(id) &&
      (areas.get(id).scopeId ?? null) === (item.scopeId ?? null))
    for (const a of areas.values()) if (!validOwner(a, a.parentAreaId)) return null
    if (!acyclic(areas, 'parentAreaId')) return null
    for (const b of board.bands) {
      if (!validId(b?.id) || bands.has(b.id) || areas.has(b.id) || !validRect(b.rect) ||
          !['row', 'col'].includes(b.axis) || !validOwner(b, b.areaId)) return null
      bands.set(b.id, b)
    }
  }
  return { workId, bands, areas, members: board?.members ?? {} }
}

function snapshot(nodes, { workId, now, board }) {
  if (!validId(workId) || !Number.isFinite(now) || now <= 0 || !Array.isArray(nodes)) return null
  const layout = groupingLayout(board, workId)
  if (!layout) return null
  const rows = new Map(), ids = new Set()
  for (const n of nodes) {
    if (!validId(n?.id) || n.workId !== workId || ids.has(n.id)) return null
    ids.add(n.id)
    if (n.deletedAt) continue
    const m = layout.members[n.id]
    if (m) {
      const refs = [layout.bands.get(m.rowId), layout.bands.get(m.colId), layout.areas.get(m.areaId)]
      if (refs.some(item => item && (item.scopeId ?? null) !== scopeOf(n))) return null
    }
    rows.set(n.id, n)
  }
  if (!acyclic(rows, 'parentId')) return null
  const next = board
    ? { ...board, bands: [...board.bands], areas: [...board.areas], members: { ...board.members } }
    : { version: 1, workId, revision: 0, bands: [], areas: [], members: {} }
  return { rows, ids, layout, board: next }
}

function validScope(rows, scopeId) {
  if (scopeId && rows.get(scopeId)?.kind !== 'container') return false
  while (scopeId) {
    const n = rows.get(scopeId)
    if (!n) return false
    scopeId = scopeOf(n)
  }
  return true
}

function autoRect(cards) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const c of cards) {
    left = Math.min(left, c.x)
    top = Math.min(top, c.y)
    right = Math.max(right, c.x + c.w)
    bottom = Math.max(bottom, c.y + c.h)
  }
  return { x: left - 19, y: top - 61, w: right - left + 38, h: bottom - top + 72 }
}

// 手动指定“无”也要保留。原栏已删除、变轴或切层时只释放失效的轴。
function localMember(m, scopeId, { bands, areas }) {
  const manualAxes = Array.isArray(m.manualAxes) ? m.manualAxes.filter(a => a === 'row' || a === 'col') : []
  const out = { ...emptyMember(), ...m, manualAxes }
  for (const axis of ['row', 'col']) {
    const key = axis + 'Id'
    const band = bands.get(out[key])
    if (out[key] && (band?.axis !== axis || (band.scopeId ?? null) !== scopeId)) {
      out[key] = null
      out.manualAxes = out.manualAxes.filter(a => a !== axis)
    }
  }
  const area = areas.get(out.areaId)
  if (!area || (area.scopeId ?? null) !== scopeId) out.areaId = null
  return out
}

function groupMembers({ board, layout }, container, children) {
  const { id, parentId } = container
  const common = emptyMember()
  if (children.length) {
    const originals = children.map(n => {
      const m = board.members[n.id]
      if (!m) return null
      const saved = localMember(m, parentId, layout)
      board.members[n.id] = { ...emptyMember(), saved }
      return saved
    })
    for (const key of ['rowId', 'colId', 'areaId']) {
      const value = originals[0]?.[key]
      if (value && originals.every(m => m?.[key] === value)) common[key] = value
    }
  } else {
    const x = container.canvasX + container.w / 2, y = container.canvasY + container.h / 2
    for (const b of board.bands) {
      const r = b.rect
      if ((b.scopeId ?? null) !== parentId || !r) continue
      if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) common[b.axis + 'Id'] = b.id
    }
    common.areaId = layout.bands.get(common.rowId)?.areaId ?? layout.bands.get(common.colId)?.areaId ?? null
  }
  if (common.rowId || common.colId || common.areaId) board.members[id] = common
}

export function planGroup(nodes, pick, options = {}) {
  if (!options) return null
  const { id, workId, now, autoFrame = false, collapsed } = options
  if (!validId(id) || !pick || !Array.isArray(pick.nodeIds) || !Array.isArray(pick.cards) ||
      pick.bandIds?.length || pick.areaIds?.length || (pick.kind && !['empty', 'group'].includes(pick.kind))) return null
  const state = snapshot(nodes, options)
  const parentId = pick.scopeId || null
  if (!state || state.ids.has(id) || state.layout.bands.has(id) || state.layout.areas.has(id) ||
      !validScope(state.rows, parentId)) return null
  const ids = new Set(pick.nodeIds)
  if ((autoFrame && ids.size < 2) || (pick.kind && pick.kind !== (ids.size ? 'group' : 'empty'))) return null
  const siblings = [...state.rows.values()].filter(n => scopeOf(n) === parentId).sort(byOrder)
  const children = siblings.filter(n => ids.has(n.id))
  if (children.length !== ids.size) return null
  const cards = new Map(pick.cards.map(c => [c?.id, c]))
  for (const n of children) {
    const c = cards.get(n.id)
    if (!validRect(c) || !validPosition(n) ||
        (c.n && (c.n.id !== n.id || c.n.workId !== workId || scopeOf(c.n) !== parentId || c.n.deletedAt))) return null
  }
  const frame = autoFrame ? autoRect(children.map(n => cards.get(n.id))) : pick.rect
  if (!validRect(frame) || frame.w < 96 || frame.h < 54) return null
  const { x, y, w, h } = frame
  const expanded = collapsed == null ? autoFrame || (w >= 220 && h >= 124) : !collapsed
  const container = {
    id, workId, parentId, kind: 'container', title: String(options.title ?? '').trim() || '新容器',
    text: String(options.summary ?? '').trim(), html: null, chapter: '', refId: null, tags: [], rels: [],
    shape: 'process', color: '', status: '', pin: false, fold: false,
    sortOrder: children.length ? order(children[0]) : siblings.length ? order(siblings.at(-1)) + 1000 : 0,
    canvasX: x, canvasY: y, w, h, containerLayout: 'free', containerPreset: 'box', outlineFrame: true,
    freeW: w, freeH: h, collapsedW: expanded || autoFrame ? 252 : w, collapsedH: expanded || autoFrame ? 144 : h,
    deletedAt: null, createdAt: now, updatedAt: now
  }
  const nodePatch = [container]
  for (const n of children) {
    const c = cards.get(n.id)
    const patch = { id: n.id, parentId: id, canvasX: c.x - x, canvasY: c.y - y }
    // 局部坐标来自可见卡片。保存真实落点与显示落点的差，解散时仍可叠加两层的拖动增量。
    const dx = (n.canvasX ?? c.x) - c.x, dy = (n.canvasY ?? c.y) - c.y
    if (dx || dy || n.outlineOrigin || state.board.members[n.id]) {
      patch.outlineOrigin = { frameId: id, dx, dy, previous: n.outlineOrigin ?? null }
    }
    nodePatch.push(patch)
  }
  groupMembers(state, container, children)
  return { nodePatch, board: state.board, container, expanded }
}

// 只消费当前层的 saved，保留扩展字段和更外层的 saved。
function restoreMember(m, scopeId, layout) {
  const { saved, ...fields } = m ?? {}
  return { ...fields, ...(saved ? localMember(saved, scopeId, layout) : emptyMember()) }
}

function releaseMembers({ board, layout }, shell, children, keepNote, x, y) {
  const scopeId = scopeOf(shell)
  const outer = board.members[shell.id]
  // 在小画布里新建的栏和区域也随直属层一起提升，内部层级和 ID 不变。
  board.bands = board.bands.map(b => b.scopeId === shell.id
    ? { ...b, scopeId, rect: { ...b.rect, x: b.rect.x + x, y: b.rect.y + y } }
    : b)
  board.areas = board.areas.map(a => a.scopeId === shell.id ? { ...a, scopeId } : a)
  for (const n of children) {
    const m = board.members[n.id]
    const restored = restoreMember(m, scopeId, layout)
    if (!m?.saved && outer?.areaId) restored.areaId = outer.areaId
    if (m) {
      const inside = localMember(m, shell.id, layout)
      for (const axis of ['row', 'col']) {
        const key = axis + 'Id'
        if (!restored[key] && !restored.manualAxes.includes(axis)) {
          restored[key] = inside[key]
          if (inside.manualAxes.includes(axis)) restored.manualAxes.push(axis)
        }
      }
      if (inside.areaId) restored.areaId = inside.areaId
    }
    if (m || restored.areaId) board.members[n.id] = restored
  }
  if (!keepNote) delete board.members[shell.id]
  else if (outer) board.members[shell.id] = localMember(outer, scopeId, layout)
}

// 解散和单项移出共用同一层换算。旧封装保留原画布坐标，新框直属子项以框左上角为原点。
function promoteChild(state, shell, n) {
  if (!validPosition(n)) return null
  const patch = { id: n.id, parentId: scopeOf(shell) }
  if (!shell.outlineFrame) return patch
  let origin = n.outlineOrigin
  let dx = origin?.dx ?? 0, dy = origin?.dy ?? 0
  // 先解散外框时不会动孙节点。轮到内框时跳过已经删除或转为便签的层。
  const seen = new Set()
  while (origin?.previous && state.rows.get(origin.previous.frameId)?.kind !== 'container') {
    if (seen.has(origin)) return null
    seen.add(origin)
    origin = origin.previous
    dx += origin.dx
    dy += origin.dy
    const m = state.board.members[n.id]
    if (m?.saved?.saved) state.board.members[n.id] = { ...m, saved: m.saved.saved }
  }
  if (n.canvasX != null) patch.canvasX = (shell.canvasX ?? 0) + n.canvasX + dx
  if (n.canvasY != null) patch.canvasY = (shell.canvasY ?? 0) + n.canvasY + dy
  if (origin) patch.outlineOrigin = origin.previous ?? null
  return validPosition(patch) ? patch : null
}

function singleMove(state, n, patch) {
  // 旧封装可能重排过子项。仅在冲突时追加，不改其他节点的顺序。
  const siblings = [...state.rows.values()].filter(s => scopeOf(s) === patch.parentId)
  if (siblings.some(s => order(s) === order(n))) {
    patch.sortOrder = siblings.reduce((max, s) => Math.max(max, order(s)), -1000) + 1000
    if (!validPosition(patch)) return null
  }
  return { nodePatch: [patch], board: state.board }
}

function leaveContainer(state, n) {
  const shell = state.rows.get(n.parentId)
  if (shell?.kind !== 'container' || !validPosition(shell)) return null
  const patch = promoteChild(state, shell, n)
  // 单项离开不会带走框内的栏和区域。
  const members = state.board.members
  if (patch && members[n.id]) {
    const restored = restoreMember(members[n.id], patch.parentId, state.layout)
    const { rowId, colId, areaId, manualAxes, ...extra } = restored
    if (rowId || colId || areaId || manualAxes.length || Object.keys(extra).length) members[n.id] = restored
    else delete members[n.id]
  }
  return patch
}

export function planMoveUpOne(nodes, id, options = {}) {
  const state = options && snapshot(nodes, options)
  const n = state?.rows.get(id)
  if (!n?.parentId || n.kind === 'arrow') return null
  const patch = leaveContainer(state, n)
  if (!patch || !validScope(state.rows, patch.parentId)) return null
  return singleMove(state, n, patch)
}

// 原版就地展开时可跨过多个新框。只对经过的层出栈、入栈，坐标用最终落点。
export function planFrameDrop(nodes, id, parentId, point, options = {}) {
  const state = options && snapshot(nodes, options)
  const n = state?.rows.get(id)
  if (!n || n.kind === 'arrow' || !validPosition(n) || (parentId !== null && !validId(parentId)) ||
      scopeOf(n) === parentId || !Number.isFinite(point?.x) || !Number.isFinite(point?.y) ||
      !validScope(state.rows, scopeOf(n)) || !validScope(state.rows, parentId)) return null
  const path = scope => {
    const chain = []
    for (let host = state.rows.get(scope); host; host = state.rows.get(host.parentId)) chain.push(host)
    return chain
  }
  const leaving = path(n.parentId), entering = path(parentId)
  if (entering.includes(n)) return null
  while (leaving.length && leaving.at(-1) === entering.at(-1)) {
    leaving.pop()
    entering.pop()
  }
  let current = n
  for (let i = 0; i < leaving.length; i++) {
    const up = leaveContainer(state, current)
    if (!up) return null
    current = { ...current, ...up }
  }
  const members = state.board.members
  let origin = current.outlineOrigin
  for (const host of entering.reverse()) {
    if (members[id]) members[id] = { ...emptyMember(), saved: members[id] }
    if (host.outlineFrame) origin = { frameId: host.id, dx: 0, dy: 0, previous: origin ?? null }
  }
  const patch = { id, parentId, canvasX: point.x, canvasY: point.y }
  if (origin !== n.outlineOrigin) patch.outlineOrigin = origin
  return singleMove(state, n, patch)
}

export function planDissolve(nodes, id, options = {}) {
  if (!options || typeof options.keepNote !== 'boolean') return null
  const state = snapshot(nodes, options)
  const shell = state?.rows.get(id)
  if (shell?.kind !== 'container' || !validPosition(shell) || !validScope(state.rows, scopeOf(shell))) return null
  const { now, keepNote } = options
  const parentId = scopeOf(shell)
  const rows = [...state.rows.values()]
  const children = rows.filter(n => scopeOf(n) === id).sort(byOrder)
  const siblings = rows.filter(n => scopeOf(n) === parentId).sort(byOrder)
  const shellPatch = keepNote ? {
    id, kind: 'note', containerLayout: null, containerPreset: null, laneHeader: null,
    outlineFrame: false, w: null, h: null, freeW: null, freeH: null,
    collapsedW: null, collapsedH: null, manualW: null, manualH: null
  } : { id, deletedAt: now }
  const patches = new Map([[id, shellPatch]])
  const x = shell.outlineFrame ? shell.canvasX ?? 0 : 0
  const y = shell.outlineFrame ? shell.canvasY ?? 0 : 0
  for (const n of children) {
    const patch = promoteChild(state, shell, n)
    if (!patch) return null
    patches.set(n.id, patch)
  }

  // 新框保留了原排序值，非连续选择也能回到原位。旧封装曾重编号，按原外框位置插回。
  if (shell.outlineFrame) {
    if (!keepNote) siblings.splice(siblings.indexOf(shell), 1)
    siblings.push(...children)
    siblings.sort(byOrder)
  } else {
    siblings.splice(siblings.indexOf(shell), 1, ...(keepNote ? [shell] : []), ...children)
  }
  if (siblings.some((n, i) => i && order(n) <= order(siblings[i - 1]))) {
    siblings.forEach((n, i) => {
      if (order(n) !== i * 1000) patches.set(n.id, { ...patches.get(n.id), id: n.id, sortOrder: i * 1000 })
    })
  }
  releaseMembers(state, shell, children, keepNote, x, y)
  return { nodePatch: [...patches.values()], board: state.board, keepNote }
}
