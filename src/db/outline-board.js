import { db } from './database'
import { boardKey, emptyBoard, sameBoard, validateBoard } from '../services/outline-board.js'

// 迁移前的单书读取和迁移后的工作区重读都拿同一时点的节点与布局。
export function readOutlineBundle(workId) {
  return db.transaction('r', db.olnodes, db.appconfig, async () => {
    const [olnodes, row] = await Promise.all([
      db.olnodes.where('workId').equals(workId).toArray(),
      db.appconfig.get(boardKey(workId))
    ])
    if (!row) return { olnodes, olBoard: null, olBoardReadOnly: false }
    try {
      const olBoard = validateBoard(row.value, workId, olnodes, true)
      return { olnodes, olBoard, olBoardReadOnly: false }
    } catch {
      // 未知版本或结构损坏时只展示故事节点，绝不以空布局覆盖原记录。
      return { olnodes, olBoard: null, olBoardReadOnly: true }
    }
  })
}

export async function readBoard(workId) {
  const { olBoard, olBoardReadOnly } = await readOutlineBundle(workId)
  return olBoardReadOnly ? null : olBoard ?? emptyBoard(workId)
}

// 只能在 saveSnapshot 的读写事务内调用。先验旧版，再按本批节点的最终状态验新版。
export async function prepareBoardWrite(change, changes) {
  const { workId, board, expectedRevision, previous } = change
  const key = boardKey(workId)
  const [work, stored, nodes] = await Promise.all([
    db.works.get(workId), db.appconfig.get(key), db.olnodes.where('workId').equals(workId).toArray()
  ])
  if (!work || work.deletedAt || changes.some(row => row.workId !== workId)) throw new Error('大纲作品已变化')
  const current = stored ? validateBoard(stored.value, workId, nodes, true) : null
  if ((current?.revision ?? 0) !== expectedRevision || (previous !== undefined && !sameBoard(current, previous))) {
    throw new Error('大纲布局已变化，请保留草稿并重新打开作品')
  }
  if (!board && !stored) return null
  if (!(board?.revision > expectedRevision)) throw new Error('大纲布局版本无效')
  const after = new Map(nodes.map(n => [n.id, n]))
  for (const { id, value } of changes) {
    if (value) after.set(id, value)
    else after.delete(id)
  }
  const value = validateBoard(board, workId, [...after.values()])
  return { ...stored, key, value: JSON.parse(JSON.stringify(value)) }
}
