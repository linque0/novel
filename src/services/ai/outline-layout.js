import { graphlib, layout } from '@dagrejs/dagre'

export function validateOutlineGraph(graph, nodes, chapterIds) {
  if (!Array.isArray(graph?.edges) || graph.edges.length > nodes.length * 5 ||
      nodes.some(n => n.children.length || !n.chapterId || !chapterIds.includes(n.chapterId)) ||
      chapterIds.some(id => !nodes.some(n => n.chapterId === id))) throw new Error('反推事件或连线没有覆盖所选章节。')
  const seen = new Set()
  const edges = graph.edges.map(({from,to,kind,label}) => {
    const key = [from,to,kind].join(':')
    if (!Number.isInteger(from) || !Number.isInteger(to) || !nodes[from] || !nodes[to] || from >= to ||
        !['因果','伏笔','冲突','关联'].includes(kind) || seen.has(key)) throw new Error('反推连线端点或类型无效。')
    seen.add(key)
    return {from,to,kind,label:String(label || '').slice(0,120)}
  })
  return { edges }
}

// 画布按容器分层显示，子节点坐标在各卷内独立计算。只布置新节点。
export function layoutWrittenOutline(work, data, create, parentId) {
  const chapters = new Map(work.chapters.map(ch => [ch.id,ch]))
  const siblings = work.olnodes.filter(n => !n.deletedAt && (n.parentId || null) === parentId)
  const x = Math.max(0,...siblings.map(n => (n.canvasX || 0) + Math.max(n.w || 0,480))) + 100
  const order = Math.max(0,...siblings.map(n => n.sortOrder || 0)) + 1000
  const volumes = new Map()
  const events = data.nodes.map((n,i) => {
    const chapter = chapters.get(n.chapterId)
    const volumeId = chapter.volumeId || null
    const version = {id:chapter.id, hash:n.evidence.find(e => e.sourceId === chapter.id && e.sourceType === 'chapter').sourceHash}
    if (!volumes.has(volumeId)) {
      const volume = work.volumes.find(v => v.id === volumeId)
      const index = volumes.size
      const container = create({ kind:'container', title:'已写 · '+(volume?.title || '未分卷'), text:'正文反推', parentId,
        canvasX:x, canvasY:100 + index * 320, w:360, h:224, sortOrder:order + index*1000, rels:[],
        outlineNature:'written', progress:'completed', sourceChapterVersions:[], fold:false, pin:false })
      volumes.set(volumeId,container)
    }
    const container = volumes.get(volumeId)
    if (!container.sourceChapterVersions.some(v => v.id === chapter.id)) container.sourceChapterVersions.push(version)
    return create({ parentId:container.id, refId:chapter.id, kind:'event', title:n.title, text:n.points, chapter:chapter.title,
      sortOrder:i*1000, w:300, h:184, shape:'process', status:'done', pin:false, rels:[], fold:false, html:null,
      outlineNature:'written', progress:'completed', evidence:n.evidence, sourceChapterVersions:[version] })
  })
  for (const {from,to,kind,label} of data.graph.edges) {
    events[from].rels.push({id:crypto.randomUUID(), toId:events[to].id, kind, label, arrows:'->', fromSide:'right', toSide:'left'})
  }
  for (const container of volumes.values()) {
    const children = events.filter(n => n.parentId === container.id)
    const graph = new graphlib.Graph().setGraph({rankdir:'LR',ranksep:112,nodesep:80,marginx:80,marginy:80})
    graph.setDefaultEdgeLabel(() => ({}))
    for (const n of children) graph.setNode(n.id,{width:n.w,height:n.h})
    for (const n of children) for (const edge of n.rels) if (graph.hasNode(edge.toId)) graph.setEdge(n.id,edge.toId)
    layout(graph)
    for (const n of children) {
      const {x,y} = graph.node(n.id)
      n.canvasX = Math.round(x - n.w/2)
      n.canvasY = Math.round(y - n.h/2)
    }
  }
  return [...volumes.values(),...events]
}
