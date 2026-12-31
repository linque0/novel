import { relationTransaction } from '../components/outline/canvas-relations.js'

// 布局仅引用故事节点。视野、折叠和手势预览不参与内容版本。
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const id = value => typeof value === 'string' && value.trim() !== '' && value !== '__proto__'
const axis = value => value === 'row' || value === 'col'
const copy = value => JSON.parse(JSON.stringify(value))
const check = ok => { if (!ok) throw new Error('大纲布局或节点引用无效') }
const kinds = new Set(['event', 'note', 'cite', 'textbox', 'anchor', 'volume', 'container'])

export const boardKey = workId => 'olboard:v1:' + workId
export const emptyBoard = workId => ({ version: 1, workId, revision: 0, bands: [], areas: [], members: {} })

function checkStyle(style) {
  check(record(style))
  for (const [name, value] of Object.entries(style)) {
    switch (name) {
      case 'font': check(['sans', 'serif', 'mono'].includes(value)); break
      case 'line': check(['solid', 'dashed', 'dotted', 'none'].includes(value)); break
      case 'color': case 'fill': case 'stroke':
        check(typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value))
        break
      case 'size': case 'opacity': case 'weight': case 'radius':
        check(Number.isFinite(value) && value >= (name === 'size' ? 10 : 0) &&
          value <= { size: 36, opacity: 100, weight: 6, radius: 48 }[name])
        break
      default: check(false)
    }
  }
}

function checkParents(rows, byId, parent) {
  const done = new Set()
  for (let row of rows) {
    const path = new Set()
    while (row && !done.has(row.id)) {
      check(!path.has(row.id))
      path.add(row.id)
      row = byId.get(row[parent])
    }
    for (const key of path) done.add(key)
  }
}

const strokeTypes = new Set(['pen','highlighter','line','arrow','rect','ellipse','text'])

// 画笔数据只接受有限坐标和白名单样式。卡片软删除时保留笔迹，避免移除卡片时丢失旁注。
export function checkSketches(rows, workId, nodes, prune = false) {
  check(Array.isArray(rows))
  const index = new Map(nodes.filter(n=>n.workId===workId).map(n=>[n.id,n]))
  const ids = new Set()
  const scopeOf = key => key === null || (index.get(key)?.kind === 'container' && !index.get(key).deletedAt)
  const world = value => Number.isFinite(value) && Math.abs(value) <= 1e9
  const fallback = key => {
    const seen = new Set()
    while (key && !scopeOf(key)) {
      if(seen.has(key))return null
      seen.add(key)
      key = index.get(key)?.parentId
    }
    return key || null
  }
  return rows.map(row=>{
    check(record(row) && id(row.id) && !ids.has(row.id) && strokeTypes.has(row.kind) &&
      (row.anchorId == null || id(row.anchorId)) && (row.scopeId === null || id(row.scopeId)) &&
      typeof row.color === 'string' && /^#[\da-f]{6}$/i.test(row.color) &&
      Number.isFinite(row.width) && row.width >= 1 && row.width <= 32 &&
      Number.isFinite(row.opacity) && row.opacity >= 0.05 && row.opacity <= 1)
    ids.add(row.id)
    const points = row.points
    check(Array.isArray(points) && points.length > 0 && points.length <= 4096 &&
      points.every(p=>Array.isArray(p) && p.length === 2 && p.every(world)))
    if (row.kind === 'text') check(points.length === 1 && typeof row.text === 'string' && row.text.length <= 500)
    else if (row.kind !== 'pen' && row.kind !== 'highlighter') check(points.length === 2)
    const ref = index.get(row.anchorId)
    if (row.anchorId && (!ref || ref.deletedAt)) {
      check(prune)
      const x = ref?.canvasX ?? 0, y = ref?.canvasY ?? 0
      check(world(x) && world(y))
      return {...row,scopeId:fallback(ref ? ref.parentId : row.scopeId),anchorId:null,
        points:points.map(([u,v])=>[u+x,v+y])}
    }
    const scopeId = ref ? ref.parentId || null : row.scopeId
    if (!scopeOf(scopeId)) {
      check(prune)
      return {...row,scopeId:fallback(scopeId)}
    }
    return scopeId===row.scopeId ? row : {...row,scopeId}
  })
}

// 旧画布可以移动、删除或解散作用层。只在回读和旧动作后过滤过期引用，
// 新命令不得借过滤吞掉无效输入。保留未识别的业务字段（包括 saved）。
export function validateBoard(board, workId, nodes, prune = false) {
  check(id(workId) && board?.version === 1 && board.workId === workId &&
    Number.isSafeInteger(board.revision) && board.revision >= 0 &&
    Array.isArray(board.bands) && Array.isArray(board.areas) && record(board.members))
  const live = new Map(nodes.filter(n => n.workId === workId && !n.deletedAt).map(n => [n.id, n]))
  const ids = new Set()
  const inScope = item => {
    check(id(item?.id) && !ids.has(item.id) && typeof item.title === 'string' &&
      (item.scopeId === null || id(item.scopeId)))
    ids.add(item.id)
    const valid = item.scopeId === null || live.get(item.scopeId)?.kind === 'container'
    check(valid || prune)
    return valid
  }
  // 旧区域没有记录留白。只补读出的对象，打开作品和预览都不触发迁移。
  const areas = board.areas.filter(inScope).map(area => area.inset == null
    ? { ...area, inset: { left: 0, top: 0, right: 0, bottom: 0 } }
    : area)
  const bands = board.bands.filter(inScope)
  const areaById = new Map(areas.map(a => [a.id, a]))
  const bandById = new Map(bands.map(b => [b.id, b]))
  const areaIn = (key, scope) => key === null || areaById.get(key)?.scopeId === scope
  for (const a of areas) {
    check(areaIn(a.parentAreaId, a.scopeId) && ['left', 'top', 'right', 'bottom']
      .every(k => Number.isFinite(a.inset?.[k]) && a.inset[k] >= 0))
  }
  checkParents(areas, areaById, 'parentAreaId')
  for (const b of bands) {
    check(axis(b.axis) && typeof b.subtitle === 'string' && areaIn(b.areaId, b.scopeId) &&
      ['x', 'y', 'w', 'h'].every(k => Number.isFinite(b.rect?.[k])) && b.rect.w > 0 && b.rect.h > 0)
    checkStyle(b.style)
  }
  const members = {}
  for (const [key, m] of Object.entries(board.members)) {
    const node = live.get(key)
    const scope = node?.parentId || null
    const valid = id(key) && node && record(m) && areaIn(m.areaId, scope) &&
      Array.isArray(m.manualAxes) && m.manualAxes.every(axis) &&
      ['row', 'col'].every(ax => {
        const ref = m[ax + 'Id']
        const band = bandById.get(ref)
        return ref === null || (band?.axis === ax && band.scopeId === scope)
      })
    if (valid) members[key] = m
    else check(prune)
  }
  const result = { ...board, bands, areas, members }
  if (board.sketches !== undefined) result.sketches=checkSketches(board.sketches,workId,nodes,prune)
  return result
}

export function sameBoard(a, b) {
  return a === b || (!!a && !!b && JSON.stringify({ ...a, revision: 0 }) === JSON.stringify({ ...b, revision: 0 }))
}

export function planBoardChange({ workId, nodes, board }, intent) {
  const expectedRevision = board?.revision ?? 0
  check((!board || (board.workId === workId && board.version === 1)) &&
    intent.board?.revision === expectedRevision && Number.isSafeInteger(expectedRevision + 1))
  const byId = new Map(nodes.map(n => [n.id, n]))
  check(byId.size === nodes.length && nodes.every(n => n.workId === workId))
  const touched = new Set(), nodePatch = []
  const patches = intent.nodePatch ?? []
  check(Array.isArray(patches))
  for (const patch of patches) {
    check(id(patch?.id) && !touched.has(patch.id))
    touched.add(patch.id)
    const old = byId.get(patch.id)
    const row = { ...old, ...patch }
    check(row.workId === workId && (old?.kind === row.kind || kinds.has(row.kind)) &&
      (old || (kinds.has(row.kind) && Object.hasOwn(row, 'parentId') && typeof row.title === 'string')) &&
      (row.parentId == null || id(row.parentId)) &&
      (row.deletedAt == null || (Number.isFinite(row.deletedAt) && row.deletedAt > 0)))
    for (const field of ['canvasX', 'canvasY', 'w', 'h', 'sortOrder']) {
      if (patch[field] != null) check(Number.isFinite(patch[field]))
    }
    if (old && JSON.stringify(row) === JSON.stringify(old)) continue
    const next = copy(row)
    nodePatch.push(next)
    byId.set(next.id, next)
  }
  for (const row of byId.values()) {
    if (row.deletedAt || !row.parentId || (!touched.has(row.id) && !touched.has(row.parentId))) continue
    const parent = byId.get(row.parentId)
    check(parent && !parent.deletedAt)
  }
  checkParents(nodePatch, byId, 'parentId')
  // 与旧画布删除共用分支连线规则。显式提交的关系必须指向真实端点。
  const explicit = new Set(patches.filter(p => Object.hasOwn(p, 'rels')).map(p => p.id))
  if (explicit.size || nodePatch.some(n => n.deletedAt)) {
    const cleaned = relationTransaction([...byId.values()], { type: 'prune' })
    const changed = new Map(nodePatch.map(n => [n.id, n]))
    for (const row of cleaned.nodes) {
      const current = byId.get(row.id)
      if (row.deletedAt || JSON.stringify(row.rels) === JSON.stringify(current.rels)) continue
      check(!explicit.has(row.id))
      if (!nodePatch.some(n => n.deletedAt)) continue
      const patch = changed.get(row.id)
      if (patch) patch.rels = row.rels
      else nodePatch.push(row)
    }
  }
  // 删除/换层命令可以携带未改动的旧成员；只允许释放原本有效、因本批才失效的归属。
  const after = [...byId.values()]
  let draft = intent.board
  if (board && patches.some(n => n.deletedAt || Object.hasOwn(n, 'parentId'))) {
    check(record(draft.members))
    const retained = validateBoard(board, workId, after, true)
    if (retained.sketches && JSON.stringify(draft.sketches) === JSON.stringify(board.sketches))
      draft={...draft,sketches:retained.sketches}
    const expired = new Set([...board.bands, ...board.areas].map(item => item.id))
    for (const item of [...retained.bands, ...retained.areas]) expired.delete(item.id)
    const members = { ...draft.members }
    for (const [key, old] of Object.entries(board.members)) {
      if (!retained.members[key] && JSON.stringify(members[key]) === JSON.stringify(old)) delete members[key]
    }
    const keep = item => !expired.has(item.id) || !byId.get(item.scopeId)?.deletedAt
    draft = { ...draft, bands: draft.bands.filter(keep), areas: draft.areas.filter(keep), members }
  }
  const next = validateBoard(draft, workId, after)
  // 没有分栏的旧作品也可只保存模板或草图。首次编辑前不创建空布局。
  const hasLayout = next.bands.length || next.areas.length || Object.keys(next.members).length ||
    next.storyTemplates?.length || next.sketches?.length
  const changed = board ? !sameBoard(validateBoard(board, workId, nodes), next) : !!hasLayout
  if (!changed && !nodePatch.length) return null
  const result = board || hasLayout ? { ...copy(next), revision: expectedRevision + 1 } : null
  return { nodePatch, board: result, expectedRevision }
}

// 单书复制时由调用方提供新节点 ID。分栏、区域的 ID 只在该书内部寻址。
export function remapBoard(board, workId, nodeIds) {
  if (!board) return null
  check(board.version === 1 && id(workId))
  const rekey = key => {
    const mapped = nodeIds.get(key)
    check(id(mapped))
    return mapped
  }
  const scope = item => ({ ...item, scopeId: item.scopeId === null ? null : rekey(item.scopeId) })
  const { bands, areas, members, ...extra } = copy(board)
  if (extra.sketches) extra.sketches = extra.sketches.map(s=>({
    ...scope(s), anchorId:s.anchorId ? rekey(s.anchorId) : null
  }))
  const entries = Object.entries(members).map(([key, value]) => [rekey(key), value])
  check(new Set(entries.map(([key]) => key)).size === entries.length)
  return { ...extra, workId, revision: 0, bands: bands.map(scope), areas: areas.map(scope), members: Object.fromEntries(entries) }
}
