// 只枚举本窗口内存，不触发写入、重试、关闭或清队列。与 autosave 保持单向依赖。
const readers = new Set()

export function registerDraftRecovery(read) {
  readers.add(read)
  return () => readers.delete(read)
}

export function draftRecoveryRows() {
  return JSON.parse(JSON.stringify([...readers].flatMap(read => read())))
}

// 选图时先分配稳定 ID，故即使第一次写入失败，表单、预览与副本也能引用同一份附件。
export function createDraftAttachments(encode, uid = () => crypto.randomUUID()) {
  const pending = new Map()
  const dispose = registerDraftRecovery(() => [...pending.values()].map(({ row, error }) => {
    if (error) throw new Error('附件读取失败，请重试保存后再另存副本')
    if (!row.dataUrl) throw new Error('附件正在读取，请稍后再另存副本')
    return { table: 'assets', row }
  }))

  function read(item) {
    item.error = null
    item.ready = Promise.resolve().then(() => encode(item.blob)).then(dataUrl => {
      item.row.dataUrl = dataUrl
    }).catch(error => { item.error = error })
  }

  function stage(workId, blob, name) {
    const id = 'draft-' + uid()
    const item = { row: { id, workId, name, mime: blob.type, size: blob.size }, blob }
    pending.set(id, item)
    read(item)
    return { assetId: id, name }
  }

  async function collect(workId, ids) {
    const rows = []
    for (const id of new Set(ids)) {
      const item = pending.get(id)
      if (!item) continue
      if (item.row.workId !== workId) throw new Error('无法跨作品保存草稿附件')
      if (item.error) read(item)
      await item.ready
      if (item.error || !item.row.dataUrl) throw new Error('附件读取失败，请重试保存')
      rows.push({ ...item.row })
    }
    return rows
  }

  return {
    stage, collect, dispose,
    release(ids) { for (const id of ids) pending.delete(id) },
    async preview(workId, id) {
      const item = pending.get(id)
      if (!item || item.row.workId !== workId) return ''
      await item.ready
      return item.row.dataUrl || ''
    }
  }
}
