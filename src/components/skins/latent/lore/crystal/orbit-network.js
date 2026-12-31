// 适配自空想书典·设定 1.4.3 的琉璃图谱。只处理视图和投影，不依赖 Obsidian。
export function smartDepth(graph) {
  if (graph.localCount <= 40) return graph.maxDepth
  if (graph.localCount > 150) return Math.min(2, graph.maxDepth)
  for (let l = graph.maxDepth; l > 1; l--) {
    if (graph.nodes.filter((n) => !n.external && n.level <= l).length <= 48) return l
  }
  return 1
}

export function ancestors(nodes, id) {
  const chain = []
  for (let i = id; i >= 0; i = nodes[i].parent) chain.push(i)
  return chain.reverse()
}

export function layerEdges(graph, layers) {
  const records = layers.mentions ? graph.links.concat(graph.mentions()) : graph.links
  const result = []
  records.forEach((edge, id) => {
    if (edge.relationId ? layers.formal : edge.ref ? layers.links : layers.mentions)
      result.push({ ...edge, id })
  })
  if (layers.hierarchy !== false) for (const n of graph.nodes) {
    if (n.parent >= 0) result.push({ a: n.parent, b: n.id, name: '', tree: true, id: -1 - n.id })
  }
  return result
}

/** Only projection changes the endpoints. Preserve each author's relation ID. */
export function projectNetwork(nodes, parents, all, scope, limit, path) {
  const outside = new Set(),
    collapsed = new Map(),
    visible = new Set()
  const root = scope.branch
  // The focused node occupies depth zero. Colours always use the original level.
  const rootLevel = root == null ? 0 : nodes[root].level
  const lastLevel = rootLevel + Math.max(1, limit)
  const map = nodes.map((n) => n.id)
  if (path) {
    for (const i of path) visible.add(i)
  } else {
    for (const n of nodes) {
      if (n.id === root) {
        visible.add(n.id)
        continue
      }
      if (n.external || (root != null && parents[n.id][rootLevel - 1] !== root)) continue
      if (n.level <= lastLevel) {
        visible.add(n.id)
        if (n.level === lastLevel && n.total) collapsed.set(n.id, n.total)
      } else map[n.id] = parents[n.id][lastLevel - 1]
    }
    // Compute the boundary before admitting endpoints, so a link from one
    // of those endpoints never pulls another branch into the picture.
    for (const e of all) {
      if (e.tree) continue
      const a = map[e.a],
        b = map[e.b]
      if (visible.has(a) !== visible.has(b)) outside.add(visible.has(a) ? b : a)
      if (scope.branch == null && nodes[a].external && nodes[b].external) {
        const own = (id) => nodes[id].key === 's:current'
        if (own(a) || own(b)) {
          outside.add(a)
          outside.add(b)
        }
      }
    }
    for (const id of outside) visible.add(id)
  }
  const pairs = new Map()
  for (const record of all) {
    const a = map[record.a],
      b = map[record.b]
    if (a === b || !visible.has(a) || !visible.has(b)) continue
    if (record.tree && (outside.has(a) || outside.has(b))) continue
    if (outside.has(a) && outside.has(b) && nodes[a].key !== 's:current' && nodes[b].key !== 's:current')
      continue
    const key = Math.min(a, b) * nodes.length + Math.max(a, b)
    const bundle = pairs.get(key) ?? { key, a, b, group: [], aggregate: false }
    if (a !== record.a || b !== record.b) bundle.aggregate = true
    bundle.group.push(record)
    pairs.set(key, bundle)
  }
  const edges = Array.from(pairs.values(), (bundle) => {
    const { group, aggregate } = bundle
    const real = group.filter((e) => !e.tree),
      authored = real.filter((e) => e.relationId)
    const first = authored[0] ?? real[0] ?? group[0]
    const name = aggregate
      ? '汇总 · ' + real.length
      : first.name + (authored.length > 1 ? ' +' + (authored.length - 1) : '')
    return {
      ...bundle,
      id: first.id,
      name,
      ref: real.some((e) => e.ref),
      quote: real.some((e) => e.quote),
      structural: !real.length,
      group: real.length ? real : group,
    }
  })
  return { shown: [...visible], visible, collapsed, outside, edges }
}

export function shortest(start, end, edges) {
  const neighbors = new Map()
  function add(a, b) {
    const ids = neighbors.get(a) ?? []
    ids.push(b)
    neighbors.set(a, ids)
  }
  for (const { a, b } of edges) {
    add(a, b)
    add(b, a)
  }
  const queue = [start],
    prev = new Map([[start, -1]])
  for (const id of queue) {
    if (id === end) {
      const path = []
      for (let i = end; i !== -1; i = prev.get(i)) path.push(i)
      return path.reverse()
    }
    for (const next of neighbors.get(id) ?? []) {
      if (!prev.has(next)) {
        prev.set(next, id)
        queue.push(next)
      }
    }
  }
  return null
}
