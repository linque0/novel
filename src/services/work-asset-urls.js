// 生命周期与当前窗口打开的作品一致。失效时释放展示用的 URL，不改附件或关联记录。
export function createWorkAssetUrls(readBlob, urls = URL) {
  const cached = new Map()
  const pending = new Map()
  let epoch = 0

  function clear() {
    epoch++
    pending.clear()
    for (const url of cached.values()) urls.revokeObjectURL(url)
    cached.clear()
  }

  async function warm(ids, workId) {
    const started = epoch
    let changed = false
    for (const id of ids) {
      if (started !== epoch) return false
      if (!id || cached.has(id)) continue
      if (pending.has(id)) {
        await pending.get(id)
        continue
      }
      const request = (async () => {
        const blob = await readBlob(id, workId)
        // 兼容早期备份中缺失二进制数据的占位记录。
        if (started !== epoch || !(blob instanceof Blob)) return
        cached.set(id, urls.createObjectURL(blob))
        changed = true
      })()
      pending.set(id, request)
      try { await request }
      finally { if (pending.get(id) === request) pending.delete(id) }
    }
    return changed && started === epoch
  }

  return { get: id => cached.get(id) || '', warm, clear }
}
