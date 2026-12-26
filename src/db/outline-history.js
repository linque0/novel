import { db, now } from './database'

// 一个撤销批次里的父子关系、连线和物理删除不能分开落盘。
export function saveSnapshot(items) {
  const time = now()
  const changes = items.map(({ row, outlineHistory }) => ({
    id: row.id,
    workId: row.workId,
    value: outlineHistory === 'delete' ? null : { ...JSON.parse(JSON.stringify(row)), updatedAt: time }
  }))
  return db.transaction('rw', db.olnodes, async () => {
    const existing = await db.olnodes.bulkGet(changes.map(change => change.id))
    const put = [], remove = []
    changes.forEach(({ id, workId, value }, index) => {
      if (!workId || (existing[index] && existing[index].workId !== workId)) throw new Error('大纲节点归属已变化')
      if (value) put.push(value)
      else if (existing[index]) remove.push(id)
    })
    if (remove.length) await db.olnodes.bulkDelete(remove)
    if (put.length) await db.olnodes.bulkPut(put)
  })
}
