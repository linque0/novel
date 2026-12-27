import { emptyBoard, sameBoard, validateBoard } from './outline-board.js'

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

export function outlineSnapshot(store, includeBoard = !!store.olBoard) {
  return JSON.stringify(includeBoard
    ? { version: 1, workId: store.work.id, nodes: store.olnodes, board: store.olBoard }
    : store.olnodes)
}

function historyTarget(text, store) {
  const raw = JSON.parse(text)
  const legacy = Array.isArray(raw)
  const workId = store.work.id
  if (!legacy && (raw.version !== 1 || raw.workId !== workId || !('board' in raw))) return null
  const nodes = legacy ? raw : raw.nodes
  if (!Array.isArray(nodes) || nodes.some(n => !n.id || n.workId !== workId) ||
      new Set(nodes.map(n => n.id)).size !== nodes.length) return null
  const target = legacy ? store.olBoard : raw.board
  const board = target == null ? (store.olBoard ? emptyBoard(workId) : null)
    : validateBoard(target, workId, nodes, legacy)
  return { nodes, board }
}

export function stepOutlineHistory(store, direction, autosave) {
  if (store.aiApplying || !store.work) return false
  const [from, to] = direction === 'undo' ? [store.olUndo, store.olRedo] : [store.olRedo, store.olUndo]
  if (!from.length) return false
  const previous = store.olBoard ?? null
  let index = from.length, target, diff
  // 版本号只用于并发检查。撤销后继续撤销，不能把仅版本不同的快照当成新动作。
  while (index) {
    try { target = historyTarget(from[--index], store) } catch { return false }
    if (!target) return false
    diff = outlineChanges(store.olnodes, target.nodes)
    if (diff.put.length || diff.remove.length || !sameBoard(previous, target.board)) break
    target = null
  }
  if (!target) { from.length = 0; return false }
  const { nodes, put, remove } = diff
  if (remove.some(node => node.workId !== store.work.id)) return false
  let change
  if (previous || target.board) {
    const expectedRevision = previous?.revision ?? 0
    if (store.olBoardReadOnly || !Number.isSafeInteger(expectedRevision + 1)) return false
    const board = { ...target.board, revision: expectedRevision + 1 }
    change = { workId: store.work.id, previous, board, expectedRevision }
  }
  to.push(outlineSnapshot(store, !!change))
  if (to.length > 60) to.shift()
  from.length = index
  store.olUndoAt = 0
  const before = change && new Map(store.olnodes.map(n => [n.id, n]))
  store.olnodes = nodes
  if (change) store.olBoard = change.board
  if (store.selOlnodeId && !nodes.some(n => n.id === store.selOlnodeId && !n.deletedAt)) store.selOlnodeId = null
  autosave.restoreOutlineSnapshot(put, remove, change, before)
  return true
}
