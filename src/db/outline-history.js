import { db, now } from './database'
import { prepareBoardWrite } from './outline-board.js'

// 一个撤销批次里的父子关系、连线和物理删除不能分开落盘。
export function saveSnapshot(items, boardChange) {
  const time = now()
  const changes = items.map(({ row, outlineHistory }) => ({
    id: row.id,
    workId: row.workId,
    value: outlineHistory === 'delete' ? null : { ...JSON.parse(JSON.stringify(row)), updatedAt: time }
  }))
  const tables = boardChange ? [db.olnodes, db.works, db.appconfig] : [db.olnodes]
  return db.transaction('rw', ...tables, async () => {
    const layout = boardChange && await prepareBoardWrite(boardChange, changes)
    const existing = await db.olnodes.bulkGet(changes.map(change => change.id))
    // 旧皮肤的正文编辑不推进布局版本，仍须验证本次会覆盖的整行。
    const content = row => row ? JSON.stringify({ ...row, updatedAt: undefined }) : null
    const put = [], remove = []
    changes.forEach(({ id, workId, value }, index) => {
      if (!workId || (existing[index] && existing[index].workId !== workId)) throw new Error('大纲节点归属已变化')
      const before = items[index].outlineBefore
      if (before !== undefined && content(before) !== content(existing[index])) {
        throw new Error('大纲节点已变化，请保留草稿并重新打开作品')
      }
      if (value) put.push(value)
      else if (existing[index]) remove.push(id)
    })
    if (remove.length) await db.olnodes.bulkDelete(remove)
    if (put.length) await db.olnodes.bulkPut(put)
    if (layout) await db.appconfig.put(layout)
  })
}
