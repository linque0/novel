// 连线（含连接点、分支）属于源节点的 rels，容器归属和顺序属于子节点。
// 比较整行也能覆盖联动修改，保留未变节点的引用，避免令它们的待保存引用失效。
export function outlineChanges(current, target) {
  const remaining = new Map(current.map(node => [node.id, node]))
  const put = []
  const nodes = target.map(node => {
    const previous = remaining.get(node.id)
    remaining.delete(node.id)
    if (previous && JSON.stringify(previous) === JSON.stringify(node)) return previous
    put.push(node)
    return node
  })
  return { nodes, put, remove: [...remaining.values()] }
}

export function stepOutlineHistory(store, direction, autosave) {
  if (store.aiApplying || !store.work) return false
  const [from, to] = direction === 'undo' ? [store.olUndo, store.olRedo] : [store.olRedo, store.olUndo]
  if (!from.length) return false
  const current = JSON.stringify(store.olnodes)
  // 手势取消或操作未改变内容时，不消耗一次有效撤销。
  while (from.length && from.at(-1) === current) from.pop()
  if (!from.length) return false
  const target = JSON.parse(from.at(-1))
  const { nodes, put, remove } = outlineChanges(store.olnodes, target)
  if ([...put, ...remove].some(node => node.workId !== store.work.id)) return false
  from.pop()
  to.push(current)
  store.olUndoAt = 0
  store.olnodes = nodes
  if (store.selOlnodeId && !nodes.some(n => n.id === store.selOlnodeId && !n.deletedAt)) store.selOlnodeId = null
  autosave.restoreOutlineSnapshot(put, remove)
  return true
}
