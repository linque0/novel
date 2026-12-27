/** Recovery rules shared by snapshot import, retries and author decisions. */
export function libraryRevision(reply) {
  return reply.kind === 'delete' ? 0 : reply.revision
}

export function checkReceipt(batch, result) {
  if (!Array.isArray(result?.revisions)) throw new Error('作品库未确认本批修改')
  const rows = new Map(result.revisions.map(r => [r.table + ':' + r.id, r]))
  return batch.entries.map(entry => {
    const row = rows.get(entry.key)
    if (!row || row.kind !== entry.kind || !Number.isSafeInteger(row.revision) || row.revision <= 0) {
      throw new Error('作品库回执不完整，保留本机待同步内容')
    }
    return { ...entry, revision: libraryRevision(row) }
  })
}

export function canForget(entry, latest) {
  return !!latest && entry.token === latest.token
}

export function canImport(entry, pending, known, directory) {
  if (pending || known?.conflict) return false
  if (!known || known.dir !== directory) return true
  if (entry.kind === 'delete') return known.revision !== 0
  return entry.revision == null || known.revision !== entry.revision
}

function sortedJson(value) {
  return JSON.stringify(value, (_k, v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v
    return Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]))
  })
}

// A commit can succeed while its acknowledgement is lost. Accept only a
// matching payload. Never silently raise baseRevision over a competing edit.
export function inspectConflict(op, conflict) {
  if (op.table !== conflict?.table || op.id !== conflict?.id ||
      !Number.isSafeInteger(conflict.currentRevision) || conflict.currentRevision < 0 ||
      !Object.hasOwn(conflict, 'current')) throw new Error('作品库冲突信息不完整')
  const same = op.kind === 'delete' ? conflict.current === null :
    !!conflict.current && sortedJson(op.row) === sortedJson(conflict.current)
  return { same, revision: conflict.currentRevision, remote: conflict.current }
}

export function checkDestination(items, dir) {
  if (!dir || items.some(item => item.dir && item.dir !== dir)) {
    throw new Error('还有其他作品库的待同步修改，请切回原作品库后重试')
  }
}
