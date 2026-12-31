// 适配自空想书典·设定 1.4.3 的琉璃图谱。只处理视图和投影，不依赖 Obsidian。
/** A single traversal of the projected graph, including collapsed and external endpoints. */
export function introPlan(shown, edges, center) {
  const neighbors = new Map()
  for (const id of shown) neighbors.set(id, [])
  for (const { a, b } of edges) {
    neighbors.get(a).push(b)
    neighbors.get(b).push(a)
  }
  const distance = new Map()
  function visit(root, depth) {
    if (distance.has(root)) return
    const queue = [root]
    distance.set(root, depth)
    for (const id of queue) {
      for (const next of neighbors.get(id)) {
        if (distance.has(next)) continue
        distance.set(next, distance.get(id) + 1)
        queue.push(next)
      }
    }
  }
  if (neighbors.has(center)) visit(center, 0)
  // Disconnected islands join the second wave. Never invent an edge to the focus.
  for (const id of shown) visit(id, 2)

  // Shrinking intervals leave at least 44% of the animation for the final labels.
  const delay = new Map()
  for (const [id, hop] of distance) {
    const stagger = ((id * 7) % 11) / 11
    delay.set(id, hop === 0 ? 0 : 0.56 - (0.45 - 0.04 * stagger) * 0.55 ** (hop - 1))
  }
  const links = edges.map(({ a, b }) => {
    const at = delay.get(a),
      bt = delay.get(b)
    return {
      introBack: bt < at || (bt === at && distance.get(b) < distance.get(a)),
      // Begin after the source condenses and the destination is in the projection.
      introAt: Math.max(Math.min(at, bt) + 0.17, Math.max(at, bt) + 0.04),
    }
  })
  return { delay, links }
}
