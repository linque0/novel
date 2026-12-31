// 追踪只读取真实关系。沿用分层画布对分叉点的端点解释，折叠代理不参与遍历。
export function traceGraph(nodes, entries) {
  const byId = new Map()
  for (const n of nodes) if (!n.deletedAt && n.kind !== 'arrow') byId.set(n.id,n)
  const edges = new Map(), incoming = new Map(), outgoing = new Map()
  function add(map, id, edge) {
    if (!map.has(id)) map.set(id,[])
    map.get(id).push(edge)
  }
  for (const {owner,rel} of entries) {
    const from = rel.fromJunction?.ownerId || owner?.id, to = rel.toJunction?.ownerId || rel.toId
    if (!from || !to || !byId.has(from) || !byId.has(to)) continue
    const edge = { from,to,id:rel.id,kind:rel.kind || '关联',label:rel.label || '',
      both:rel.arrows === '--' || rel.arrows === '<->',
      hosts:[rel.fromJunction?.relId,rel.toJunction?.relId].filter(Boolean) }
    edges.set(rel.id,edge)
    add(outgoing,from,edge)
    add(incoming,to,edge)
    if (edge.both) {
      add(outgoing,to,edge)
      add(incoming,from,edge)
    }
  }
  return {byId,edges,incoming,outgoing}
}

const names = c => [c.name,...String(c.aliases || '').split(/[、，,\s/]+/)].filter(Boolean)
const otherEnd = (edge,id) => edge.from===id ? edge.to : edge.from

function traceCharacter(graph, characters, actorId, mentions, found) {
  const actor = characters.find(c=>c.id===actorId && !c.deletedAt)
  if (!actor) return
  const tokens = new Set(names(actor).filter(t=>t.length>=2))
  for (const c of characters) {
    if (c.id!==actorId && !c.deletedAt) for (const t of names(c)) tokens.delete(t)
  }
  const target = 'character:' + actorId
  const cited = [], textHits = []
  for (const n of graph.byId.values()) {
    if (n.kind==='cite') {
      if (n.refId===target) {
        cited.push(n.id)
        found.set(n.id,'人物引用')
      }
      continue
    }
    let linked = false, hasLinks = false
    if (n.html?.includes('data-dl-target')) {
      for (const m of n.html.matchAll(/data-dl-target\s*=\s*(["'])(.*?)\1/g)) {
        hasLinks = true
        if (m[2]===target) {linked=true;break}
      }
    }
    if (linked) found.set(n.id,'正文双链')
    else if (mentions && tokens.size) {
      // 不把其他 ID 的双链显示文字误当成此人。文字匹配仅作线索。
      const body = hasLinks
        ? n.html.replace(/<span\b[^>]*data-dl-target[^>]*>[\s\S]*?<\/span>/gi,'').replace(/<[^>]+>/g,'')
        : n.text || ''
      for (const name of tokens) {
        if (n.title?.includes(name) || body.includes(name)) {textHits.push(n.id);break}
      }
    }
  }
  for (const id of cited) {
    for (const map of [graph.incoming,graph.outgoing]) {
      for (const edge of map.get(id)||[]) {
        const neighbor = otherEnd(edge,id)
        if (graph.byId.get(neighbor)?.kind==='event' && !found.has(neighbor)) found.set(neighbor,'关联事件')
      }
    }
  }
  for (const id of textHits) if (!found.has(id)) found.set(id,'文字提及')
}

// 入边和出边分开遍历，避免从 A → B ← C 把 C 错列为 A 的后续。
export function traceResult(graph, { mode, seedId, actorId, mentions }, characters=[]) {
  const found = new Map(), relationIds = new Set()
  const seed = graph.byId.get(seedId)
  if (mode==='人物') {
    traceCharacter(graph,characters,actorId,mentions,found)
    for (const edge of graph.edges.values()) {
      if (found.has(edge.from) && found.has(edge.to)) relationIds.add(edge.id)
    }
  } else if (seed) {
    found.set(seed.id,'起点')
    for (const [map,dir] of [[graph.incoming,'前接'],[graph.outgoing,'后续']]) {
      const seen = new Set([seed.id]), queue = [seed.id]
      for (const id of queue) {
        for (const edge of map.get(id)||[]) {
          if (mode!=='局部' && edge.kind!==mode) continue
          relationIds.add(edge.id)
          const next = otherEnd(edge,id)
          if (seen.has(next)) continue
          seen.add(next)
          const role = edge.both ? '相连' : dir
          if (!found.has(next)) found.set(next,role+' · '+(edge.label || edge.kind))
          if (mode!=='局部') queue.push(next)
        }
      }
    }
  } else if (mode!=='局部') {
    for (const edge of graph.edges.values()) {
      if (edge.kind!==mode) continue
      relationIds.add(edge.id)
      if (!found.has(edge.from)) found.set(edge.from,edge.label || edge.kind)
      if (!found.has(edge.to)) found.set(edge.to,edge.label || edge.kind)
    }
  }
  // 折叠容器和分叉宿主只保留上下文亮度，不改变查找到的真实条目或关系数量。
  const visibleNodes = new Set(found.keys()), visibleEdges = new Set(relationIds)
  for (const id of visibleEdges) {
    const edge = graph.edges.get(id)
    if (!edge) continue
    visibleNodes.add(edge.from)
    visibleNodes.add(edge.to)
    for (const host of edge.hosts) visibleEdges.add(host)
  }
  for (const id of visibleNodes) {
    const parent = graph.byId.get(id)?.parentId
    if (parent) visibleNodes.add(parent)
  }
  return { found, relationIds, visibleNodes, visibleEdges }
}

export const traceEdgeMatches = (result,edge) =>
  !!edge?.relations?.some(entry=>result.visibleEdges.has(entry.rel.id))

export function tracePath(byId,id) {
  const path = [], seen = new Set()
  let node = byId.get(id)
  while (node?.parentId && !seen.has(node.parentId)) {
    seen.add(node.parentId)
    node = byId.get(node.parentId)
    if (node) path.push(node.title || '未命名容器')
  }
  return path.reverse().join(' › ') || '全书情节'
}
