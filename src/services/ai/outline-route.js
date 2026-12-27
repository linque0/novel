import { orderedChapters } from '../project/normalize.js'
import { outlineConnections } from '../project/outline-connections.js'
import { plainChapter } from '../project/text.js'

export function previousChapterEnding(work, previousId, nextId) {
  const order = orderedChapters(work)
  const prior = order.findIndex(ch => ch.id === previousId)
  const next = order.findIndex(ch => ch.id === nextId)
  return prior >= 0 && prior < next ? plainChapter(order[prior]).slice(-1200) : ''
}

export function assertRouteOrder(route) {
  const index = new Map(route.map((ch,i) => [ch.chapterId,i]))
  for (const chapter of route) {
    if (chapter.requires.some(id => index.has(id) && index.get(id) >= index.get(chapter.chapterId))) {
      throw new Error('该顺序违反画布连线依赖，请先安排前置章。')
    }
  }
}

function pathBetween(targets, start, end) {
  const queue = [start], previous = new Map([[start, null]])
  for (const id of queue) {
    if (id === end) {
      const path = []
      for (let at = id; at; at = previous.get(at)) path.push(at)
      return path.reverse()
    }
    for (const target of targets.get(id) || []) {
      if (previous.has(target)) continue
      previous.set(target, id)
      queue.push(target)
    }
  }
  throw new Error('起点与终点间没有可达路径，请检查箭头方向。')
}

function routeGraph(nodes) {
  const { entries } = outlineConnections(nodes)
  const hosts = new Map(entries.map(e => [e.owner.id + ':' + e.key, e]))
  // 连接点沿宿主线回溯输入、前追输出，不能把分支误归到存储它的节点。
  function endpoint(point, side) {
    while (!point.nodeId) point = hosts.get(point.ownerId + ':' + point.relId)[side]
    return point.nodeId
  }
  return entries.flatMap(({ from, to, rel }) => {
    const edge = { from:endpoint(from,'from'), to:endpoint(to,'to'), kind:rel.kind || '关联', label:rel.label || '',
      directed: !rel.arrows || rel.arrows === '->', resolved:rel.resolved === true || rel.status === 'resolved' }
    return edge.directed ? [edge] : [edge, { ...edge, from:edge.to, to:edge.from }]
  })
}

function orderRoute(ids, edges, owners) {
  const incoming = new Map(ids.map(id => [id, new Set()]))
  for (const edge of edges) {
    const a = owners.get(edge.from), b = owners.get(edge.to)
    if (edge.directed && a !== b && incoming.has(a) && incoming.has(b)) incoming.get(b).add(a)
  }
  const result = []
  while (incoming.size) {
    const next = [...incoming.keys()].find(id => !incoming.get(id).size)
    if (!next) throw new Error('所选章节形成有向环，请分段选择或调整连线。')
    result.push(next)
    incoming.delete(next)
    for (const deps of incoming.values()) deps.delete(next)
  }
  return result
}

function indexOutline(work, { nodeIds = [], start, end, bindChapterId } = {}) {
  const chapters = orderedChapters(work)
  const order = new Map(chapters.map((ch, i) => [ch.id, i]))
  const nodes = work.olnodes.filter(n => !n.deletedAt && n.outlineNature !== 'written')
  const byId = new Map(nodes.map(n => [n.id,n]))
  const edges = routeGraph(nodes)
  const targets = new Map()
  const anchors = new Map()
  for (const edge of edges) {
    if (!targets.has(edge.from)) targets.set(edge.from,[])
    targets.get(edge.from).push(edge.to)
    for (const [id,other] of [[edge.from,edge.to],[edge.to,edge.from]]) {
      const node = byId.get(other)
      if (node?.kind !== 'anchor' || !order.has(node.refId)) continue
      if (!anchors.has(id)) anchors.set(id,new Set())
      anchors.get(id).add(node.refId)
    }
  }
  const owners = new Map()
  const selected = new Set(start && end ? pathBetween(targets, start, end) : nodeIds)
  for (const n of nodes) {
    const visited = new Set()
    for (let p = n; p && !visited.has(p.id); p = byId.get(p.parentId)) {
      visited.add(p.id)
      if (selected.has(p.id)) selected.add(n.id)
      if (!owners.has(n.id) && order.has(p.refId)) owners.set(n.id,p.refId)
    }
  }
  for (const n of nodes) {
    if (owners.has(n.id) || n.kind !== 'event') continue
    const linked = anchors.get(n.id)
    if (linked?.size === 1) owners.set(n.id,[...linked][0])
    else if (selected.has(n.id) && order.has(bindChapterId)) owners.set(n.id,bindChapterId)
    else if (selected.has(n.id)) throw new Error('事件「'+n.title+'」缺少唯一关联章节，请选择落笔章。')
  }
  const points = nodes.filter(n => owners.has(n.id) && !['cite','container','volume'].includes(n.kind) && (n.title || n.text))
  return {chapters, order, nodes, byId, edges, targets, owners, selected, points}
}

const point = n => ({ id:n.id, title:n.title || '', text:n.text || '' })

export function planPointsByChapter(work) {
  const {points,owners} = indexOutline(work)
  const result = new Map()
  for (const node of points) {
    const id = owners.get(node.id)
    if (!result.has(id)) result.set(id,[])
    result.get(id).push(point(node))
  }
  return result
}

export function buildOutlineRoute(work, options = {}) {
  const {chapters, order, nodes, byId, edges, targets, owners, selected, points} = indexOutline(work, options)
  const wanted = new Set(options.chapterIds || [...selected].map(id => owners.get(id)))
  for (const id of selected) {
    const n = byId.get(id)
    if (n?.kind === 'volume') for (const ch of chapters) if (ch.volumeId === n.refId) wanted.add(ch.id)
  }
  const ids = chapters.map(c => c.id).filter(id => wanted.has(id))
  if (!ids.length) throw new Error('请选择关联章节的计划节点、卷或容器。')
  const ordered = orderRoute(ids,edges,owners)
  return ordered.map(chapterId => {
    const chapter = chapters[order.get(chapterId)]
    const current = points.filter(n => owners.get(n.id) === chapterId)
    const reached = new Set(nodes.filter(n => owners.get(n.id) === chapterId).map(n => n.id))
    for (const id of reached) for (const target of targets.get(id) || []) reached.add(target)
    // 写作顺序可以调整，人物知情与伏笔的时间边界始终按作品章序计算。
    const later = id => order.get(id) > order.get(chapterId)
    const open = edges.filter(e => e.kind === '伏笔' && !e.resolved && owners.get(e.to) === chapterId &&
      owners.has(e.from) && owners.get(e.from) !== chapterId && !later(owners.get(e.from)))
    return {
      chapterId, title:chapter.title,
      requires:[...new Set(edges.filter(e => e.directed && owners.get(e.to) === chapterId)
        .map(e => owners.get(e.from)).filter(id => id && id !== chapterId))],
      must_hit:current.map(point),
      open_foreshadows:open.map(e => ({ ...point(byId.get(e.from)), label:e.label, targetId:e.to })),
      do_not_spoil:points.filter(n => later(owners.get(n.id)) && reached.has(n.id)).map(point),
      links:edges.filter(e => owners.get(e.from) === chapterId && owners.get(e.to) === chapterId),
    }
  })
}

export function validateScenes(scenes, points) {
  if (!Array.isArray(scenes) || scenes.length < 3 || scenes.length > 5) throw new Error('请安排 3–5 个场景。')
  const required = new Set(points.map(p => p.id))
  for (const scene of scenes) {
    if (!scene?.goal?.trim() || !scene.pov?.trim() || !Number.isInteger(scene.targetWords) || scene.targetWords < 1 ||
        scene.targetWords > 10000 || typeof scene.characters !== 'string' || typeof scene.hints !== 'string' ||
        !Array.isArray(scene.pointIds) || scene.pointIds.some(id => !points.some(p => p.id === id))) {
      throw new Error('请检查场景目标、视角、人物、字数、伏笔和纲点。')
    }
    for (const id of scene.pointIds) required.delete(id)
  }
  if (required.size) throw new Error('请为每个必达纲点至少安排一个场景。')
  return scenes
}

export function checkCoverage(points, rows, text) {
  if (!Array.isArray(rows) || rows.length !== points.length) throw new Error('对账结果未覆盖所有纲点。')
  return points.map(point => {
    const row = rows.find(item => item?.id === point.id)
    if (!row || !['已完成','部分完成','未完成','发生偏离'].includes(row.status)) throw new Error('纲点缺失或状态无效。')
    const quote = String(row.quote || '').trim()
    if (!quote && row.status === '未完成') return { id:point.id, status:row.status, start:null, quote:'' }
    const start = Number.isInteger(row.start) ? row.start : text.indexOf(quote)
    if (!quote || start < 0 || text.slice(start,start + quote.length) !== quote ||
        (!Number.isInteger(row.start) && text.indexOf(quote,start+1) !== -1)) throw new Error('纲点引句无法唯一定位，请重新对账。')
    return { id:point.id, status:row.status, quote, start }
  })
}

export function nextRouteIndex(route, index, receipt) {
  if (!receipt?.auditId || receipt.chapterId !== route[index]?.chapterId) throw new Error('请先确认本章。')
  if (index + 1 >= route.length) throw new Error('已到路线末尾。')
  return index + 1
}
