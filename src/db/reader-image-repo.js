// 附件先落盘再允许正文引用。相同原图可以复用，但永不以图片名或所在段落覆盖已有文件。
export async function saveReaderOriginals(db, workId, files, isCurrent) {
  const unique = [...new Map(files.map(row => [row.id, row])).values()]
  if (!unique.length) return []
  const check = () => {
    if (!isCurrent()) throw Error('插图位置已变化，请重新选择图片')
  }
  return db.transaction('rw', db.works, db.assets, async () => {
    const owner = await db.works.get(workId)
    if (!owner || owner.deletedAt) throw Error('当前作品已不可写入')
    check()
    const existing = await db.assets.bulkGet(unique.map(row => row.id))
    const added = []
    for (const [i, file] of unique.entries()) {
      if (!file.id || file.workId !== workId || !(file.blob instanceof Blob) || !file.blob.size) {
        throw Error('图片不属于当前作品或内容为空')
      }
      const stored = existing[i]
      if (stored) {
        if (stored.workId !== workId || stored.deletedAt || !(stored.blob instanceof Blob) ||
            stored.blob.size !== file.blob.size || stored.mime !== file.mime) {
          throw Error('已有图片信息冲突，请检查作品附件')
        }
        continue
      }
      added.push(file)
    }
    if (added.length) await db.assets.bulkAdd(added)
    check()
    return added.map(({ blob, ...meta }) => meta)
  })
}
