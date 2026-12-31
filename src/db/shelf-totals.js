import Dexie from 'dexie'

// 仅保存字数、章数和主键范围，不缓存正文。章节入库、跨窗同步、恢复和批量清理
// 都通过 Dexie 的提交事件失效。目录和继续写作仍读取当前作品的实际章节。
export function createShelfTotals(db) {
  const totals = new Map()
  const table = `idb://${db.name}/chapters/`
  let revision = 0

  function invalidate(parts) {
    if (!Object.keys(parts).some(key => key.startsWith(table))) return
    revision++
    const works = parts[table + 'workId']
    const keys = parts[table]
    const deleted = parts[table + ':dels']
    if (!keys && !works && !deleted) {
      totals.clear()
      return
    }
    for (const [id, summary] of totals) {
      if ((works && Dexie.rangesOverlap(works, new Dexie.RangeSet(id))) ||
          (keys && Dexie.rangesOverlap(keys, summary.ids)) ||
          (deleted && Dexie.rangesOverlap(deleted, summary.ids))) totals.delete(id)
    }
  }
  Dexie.on.storagemutated.subscribe(invalidate)

  async function read(work) {
    const id = work.id
    const start = revision
    const cacheable = !Dexie.currentTransaction
    let summary = cacheable && totals.get(id)
    if (!summary) {
      const rows = await db.chapters.where('workId').equals(id).toArray()
      const ids = new Dexie.RangeSet()
      let chapterCount = 0, totalWords = 0
      for (const row of rows) {
        ids.addKey(row.id)
        if (row.deletedAt) continue
        chapterCount++
        totalWords += row.wordCount || 0
      }
      summary = { ids, chapterCount, totalWords }
      if (cacheable && start === revision) totals.set(id, summary)
    }
    return { ...work, chapterCount: summary.chapterCount, totalWords: summary.totalWords }
  }
  return {
    async list(works) {
      const ids = new Set(works.map(w => w.id))
      for (const key of totals.keys()) if (!ids.has(key)) totals.delete(key)
      const rows = []
      // 限制同时反序列化的作品数量，保持书架排序。
      for (let i = 0; i < works.length; i += 4) {
        rows.push(...await Promise.all(works.slice(i, i + 4).map(read)))
      }
      return rows
    },
    dispose() {
      Dexie.on.storagemutated.unsubscribe(invalidate)
      totals.clear()
      revision++
    }
  }
}
