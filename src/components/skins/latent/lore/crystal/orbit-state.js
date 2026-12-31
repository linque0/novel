// 适配自空想书典·设定 1.4.3 的琉璃图谱。只处理视图和投影，不依赖 Obsidian。
/** Graph state is document-local. Never persist render indices or relation content. */

// 0 is the document's automatic depth. -1 explicitly follows all descendants.
export const ALL_LEVELS = -1
function validDepth(n) {
  return typeof n === 'number' && Number.isInteger(n) && n >= ALL_LEVELS && n <= 100000
}
const flags = ['hierarchy', 'formal', 'links', 'mentions', 'names', 'details', 'animate', 'terrain']

const object = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const validKey = (key) => /^(?:b|w|x|s|n):.+/.test(key) && key.length <= 2048
const scopeKey = (s) => /^g\d{0,6}$/.test(s) || (/^[bl]/.test(s) && validKey(s.slice(1)))

function preferences(v) {
  const out = { depth: validDepth(v.depth) ? v.depth : 0 }
  for (const flag of flags) if (typeof v[flag] === 'boolean') out[flag] = v[flag]
  for (const [field, max] of [
    ['compareGroup', 1],
    ['transparency', 50],
  ]) {
    const n = v[field]
    if (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= max) out[field] = n
  }
  if (typeof v.form === 'number' && [0, 7, 10, 11, 12, 13, 14].includes(v.form)) out.form = v.form
  if (v.theme === 'auto' || v.theme === 'dark' || v.theme === 'light') out.theme = v.theme
  if (v.isolines === 'still' || v.isolines === 'interact' || v.isolines === 'always')
    out.isolines = v.isolines
  if (v.graphMotion === 'still' || v.graphMotion === 'gentle' || v.graphMotion === 'active')
    out.graphMotion = v.graphMotion
  return out
}

export function sanitizeOrbitState(v) {
  if (!object(v) || typeof v.scope !== 'string' || !scopeKey(v.scope) || !object(v.poses)) return null
  const poses = {}
  for (const [key, p] of Object.entries(v.poses)) {
    if (!scopeKey(key) || !object(p) || !object(p.cam) || !object(p.offsets)) continue
    const { x, y, yaw, pitch, k } = p.cam
    if (
      typeof x !== 'number' ||
      typeof y !== 'number' ||
      typeof yaw !== 'number' ||
      typeof pitch !== 'number' ||
      typeof k !== 'number' ||
      k < 0.24 ||
      k > 12 ||
      ![x, y, yaw, pitch, k].every((n) => Number.isFinite(n) && Math.abs(n) < 1e6)
    ) continue
    const offsets = {}
    for (const [id, pos] of Object.entries(p.offsets)) {
      if (
        validKey(id) &&
        Array.isArray(pos) &&
        pos.length === 3 &&
        pos.every((n) => Number.isFinite(n) && Math.abs(n) < 1e6)
      ) offsets[id] = [pos[0], pos[1], pos[2]]
    }
    poses[key] = { cam: { x, y, yaw, pitch, k }, offsets }
    if (validDepth(p.depth)) poses[key].depth = p.depth
  }
  const state = { ...preferences(v), scope: v.scope, poses }
  if (Array.isArray(v.ancestors))
    state.ancestors = v.ancestors.filter((k) => typeof k === 'string' && validKey(k))
  return state
}

export function viewKey(branch) {
  return branch == null ? 'g' : 'b' + branch
}

/** Leaving smart mode for a new branch inherits the visible number, not a new estimate. */
export function nextDepth(branch, saved, current, smart) {
  if (saved?.depth != null && (branch == null || saved.depth !== 0)) return saved.depth
  if (branch == null) return 0
  return current || smart
}

export function saveOrbit(nodes, runtime) {
  const poses = {}
  const key = (s) => (s === 'g' ? s : 'b' + nodes[Number(s.slice(1))].key)
  for (const [name, p] of Object.entries(runtime.views)) {
    const offsets = {}
    for (const [i, pos] of Object.entries(p.offsets)) offsets[nodes[+i].key] = [...pos]
    poses[key(name)] = { ...p, cam: { ...p.cam }, offsets }
  }
  const ancestors = []
  let id = runtime.branch
  while (id != null && id >= 0) {
    const parent = nodes[id].parent ?? -1
    if (parent >= 0) ancestors.push(nodes[parent].key)
    id = parent
  }
  return { ...preferences(runtime), scope: key(viewKey(runtime.branch)), ancestors, poses }
}

export function restoreOrbit(nodes, saved, active, maxDepth) {
  const ids = new Map()
  nodes.forEach((n, i) => {
    if (n.alias) ids.set(n.alias, i)
    ids.set(n.key, i)
  })
  const views = {}
  // In 1.4.0 gN indexed overview cameras by absolute depth and l identified
  // a local neighbourhood. Prefer the active overview and explicit branch poses.
  const previousScope = saved?.scope ?? 'g'
  const oldRoot = previousScope.startsWith('g') ? previousScope : 'g' + saved?.depth
  for (const [name, p] of Object.entries(saved?.poses ?? {})) {
    const root = name.startsWith('g')
    const id = root ? null : ids.get(name.slice(1))
    if (id === undefined) continue
    const resolved = viewKey(id)
    if (root && views.g && name !== 'g' && name !== oldRoot) continue
    if (name.startsWith('l') && views[resolved]) continue
    const offsets = {}
    for (const [k, pos] of Object.entries(p.offsets)) {
      const index = ids.get(k)
      if (index != null) offsets[index] = [...pos]
    }
    const pose = { cam: { ...p.cam }, offsets }
    if (p.depth != null) pose.depth = p.depth
    else if (root) pose.depth = saved?.depth ?? 0
    else if (name.startsWith('l')) pose.depth = 1
    views[resolved] = pose
  }
  const original = previousScope.startsWith('g') ? null : ids.get(previousScope.slice(1))
  const branch =
    original === undefined
      ? (saved?.ancestors?.map((k) => ids.get(k)).find((i) => i != null) ?? null)
      : original
  const pose = views[viewKey(branch)]
  const depth = pose?.depth ?? (original === undefined ? 0 : (saved?.depth ?? 0))
  return {
    ...preferences(saved ?? {}),
    depth: branch == null ? Math.min(maxDepth, depth) : depth || 1,
    views,
    center: branch ?? (nodes[active] ? active : 0),
    branch,
  }
}
