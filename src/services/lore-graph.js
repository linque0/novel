import { lorePath } from './lore-core.js'

const validStyle = value => value === 'crystal' || value === 'orbit'
const validId = id => typeof id === 'string' && id.length > 0 && !Object.hasOwn(Object.prototype, id)

export function normalizeGraphStyles(value) {
  const byWork = {}
  if (value?.byWork && typeof value.byWork === 'object' && !Array.isArray(value.byWork)) {
    for (const [id, style] of Object.entries(value.byWork)) {
      if (validId(id) && validStyle(style)) byWork[id] = style
    }
  }
  return { defaultStyle: value?.defaultStyle === 'crystal' ? 'crystal' : 'orbit', byWork }
}

export function graphStyleFor(value, workId) {
  const custom = validId(workId) && value?.byWork?.[workId]
  return validStyle(custom) ? custom : value?.defaultStyle === 'crystal' ? 'crystal' : 'orbit'
}

export function changeGraphStyle(current, workId, value) {
  const prefs = normalizeGraphStyles(current)
  if (!workId && validStyle(value)) prefs.defaultStyle = value
  else if (validId(workId)) {
    if (value === 'inherit') delete prefs.byWork[workId]
    else if (validStyle(value)) prefs.byWork[workId] = value
  }
  return prefs
}

// 星轨围绕中心显示两级；琉璃允许在总览中直接选中深层条目，不据此强行切换分支。
export function crystalLocation(nodes, { rootId, rootPath = [], activeId }, workId) {
  const live = new Map(nodes.filter(n => !n.deletedAt && (!workId || n.workId === workId)).map(n => [n.id, n]))
  const root = rootId ? [rootId, ...[...rootPath].reverse()].find(id => live.has(id)) || null : null
  const selected = live.has(activeId) ? activeId : root
  return {
    rootId: root, rootPath: lorePath(live, root).map(n => n.id),
    activeId: selected, selectedId: selected, scope: selected || root ? 'set' : 'all'
  }
}
