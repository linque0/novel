import { db, uid } from './database.js'
import { boardOwner, markLibraryRead, setOutboxTarget } from './outbox.js'
import { SOURCE_TABLES } from '../services/project/normalize.js'
import { canForget, canImport, checkDestination, inspectConflict, libraryRevision } from '../services/library-recovery.js'

const BATCH = '@submitting'
const TARGET = '@destination'
const localTables = [db.libraryOutbox, db.libraryMeta]
const sourceTables = [...SOURCE_TABLES, 'appconfig'].map(t => db.table(t))
const queue = db.libraryOutbox
const meta = db.libraryMeta

export async function restoreDestination() {
  const prev = await meta.get(TARGET)
  setOutboxTarget(prev?.dir || '')
  return prev?.dir || ''
}

export async function selectDestination(dir) {
  if (!dir) throw new Error('无法确定作品库目录')
  await db.transaction('rw', localTables, async () => {
    const current = await meta.get(TARGET)
    if (current?.dir !== dir) {
      checkDestination(await queue.toArray(), dir)
      await meta.put({ key: TARGET, dir })
    }
  })
  setOutboxTarget(dir)
}

export async function journalStats() {
  return db.transaction('r', localTables, async () => ({
    pending: await queue.count(),
    conflicts: await queue.where('state').equals('conflict').count()
  }))
}

// A window may edit before the first successful library connection. Never
// publish an unbound local row over an existing object, even if a legacy
// revision number happens to match. Identical snapshot rows need no write.
export async function reconcileUnbound(remote, dir) {
  if (!(await queue.count())) return
  await db.transaction('rw', [...sourceTables, ...localTables], async () => {
    const items = (await queue.toArray()).filter(p => !p.dir)
    if (!items.length) return
    const frozen = await meta.get(BATCH)
    if (frozen?.entries.some(p => !p.dir)) {
      checkDestination([frozen], dir)
      await meta.delete(BATCH)
    }
    await Promise.all(items.map(async p => {
      const entry = remote.get(p.key)
      const local = await db.table(p.table).get(p.id)
      if (!entry && p.kind === 'put') {
        await meta.put({ key: p.key, dir, revision: 0 })
        await queue.put({ ...p, dir })
        return
      }
      const revision = entry?.revision || 0
      const current = entry?.row || null
      const same = !(p.table === 'assets' && local?.blob instanceof Blob) &&
        inspectConflict({ ...p, row: local }, { ...p, current, currentRevision: revision }).same
      if (same) {
        await meta.put({ key: p.key, dir, revision })
        await queue.delete(p.key)
      } else {
        await meta.put({ key: p.key, dir, revision, conflict: { remote: current, id: uid() } })
        await queue.put({ ...p, dir, state: 'conflict' })
      }
    }))
  })
}

// v12 could leave new local chapters without any queue. Only repair entities of
// a work already known to this destination. Never copy an unrelated local book.
export async function recoverLegacyRows(snapshot, remote, dir, legacy) {
  if (!snapshot.deletions || !Array.isArray(snapshot.data?.works)) return
  if ((await meta.get(TARGET))?.reconciled) return
  const works = new Set(snapshot.data.works.map(w => w.id))
  return db.transaction('rw', [...sourceTables, ...localTables], async () => {
    const target = await meta.get(TARGET)
    if (!target || target.dir !== dir || target.reconciled) return
    for (const table of SOURCE_TABLES) {
      if (table === 'works' || !Array.isArray(snapshot.data[table])) continue
      const rows = (await db.table(table).toArray()).filter(row =>
        works.has(row.workId) && !remote.has(table + ':' + row.id))
      if (!rows.length) continue
      const keys = rows.map(row => table + ':' + row.id)
      const [pending, known] = await Promise.all([queue.bulkGet(keys), meta.bulkGet(keys)])
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i]
        if (known[i] || pending[i]) continue
        const id = rows[i].id
        const conflict = legacy.has(key) ? { remote: null, id: uid() } : null
        await meta.put({ key, dir, revision: 0, conflict })
        await queue.put({ key, dir, table, id, token: uid(), kind: 'put', state: conflict ? 'conflict' : 'pending' })
      }
    }
    await meta.put({ ...target, reconciled: true })
  })
}

export async function claimBatch(dir, fallbackRevisions) {
  if (!(await queue.where('state').equals('pending').count())) return null
  return db.transaction('rw', [...sourceTables, ...localTables], async () => {
    const frozen = await meta.get(BATCH)
    if (frozen) {
      checkDestination([frozen], dir)
      return frozen
    }
    let rows = await queue.where('state').equals('pending').limit(50).toArray()
    if (rows.some(p => p.outlineWorkId)) {
      // 同书布局与节点不可被 50 项分页截断。冲突解决前整组留在本机。
      const all = await queue.toArray()
      const grouped = new Set(all.filter(p => boardOwner(p.table, p.id)).map(p => p.outlineWorkId))
      const blocked = new Set(all.filter(p => p.state === 'conflict').map(p => p.outlineWorkId).filter(Boolean))
      // 同一条目再次编辑会替换队列指针，已登记的冲突仍以 meta 为准。
      const outline = all.filter(p => p.outlineWorkId && p.state === 'pending')
      const known = await meta.bulkGet(outline.map(p => p.key))
      for (const [i, pointer] of outline.entries()) {
        if (!known[i]?.conflict) continue
        blocked.add(pointer.outlineWorkId)
        await queue.update(pointer.key, { state: 'conflict' })
      }
      const ready = all.filter(p => p.state === 'pending' && !blocked.has(p.outlineWorkId))
      const selected = new Set(ready.slice(0, 50).map(p => p.outlineWorkId).filter(id => grouped.has(id)))
      rows = ready.filter((p, i) => i < 50 || selected.has(p.outlineWorkId))
    }
    checkDestination(rows, dir)
    const entries = []
    for (const pointer of rows) {
      const previous = await meta.get(pointer.key)
      if (previous?.conflict) {
        await queue.update(pointer.key, { state: 'conflict' })
        continue
      }
      const { table, id, kind } = pointer
      const row = kind === 'put' ? await db.table(table).get(id) : undefined
      if (kind === 'put' && !row) throw new Error('本机待同步记录不完整，已暂停补写')
      const baseRevision = previous?.dir === dir ? previous.revision :
        previous ? 0 : fallbackRevisions.get(pointer.key) || 0
      entries.push({ ...pointer, row, baseRevision })
    }
    if (!entries.length) return null
    const batch = { key: BATCH, requestId: 'desk-' + uid(), dir, entries }
    await meta.put(batch)
    return batch
  })
}

// Commit acknowledgement and removal atomically. A later edit to the same
// object gets a different token, so the old receipt cannot erase it.
export async function settleBatch(batch, confirmed, conflict = null) {
  return db.transaction('rw', localTables, async () => {
    if ((await meta.get(BATCH))?.requestId !== batch.requestId) return false
    for (const entry of confirmed) {
      const latest = await queue.get(entry.key)
      await meta.put({ key: entry.key, dir: batch.dir, revision: entry.revision })
      if (canForget(entry, latest)) await queue.delete(entry.key)
    }
    if (conflict) {
      const { key, remote, revision } = conflict
      await meta.put({ key, dir: batch.dir, revision, conflict: { remote, id: uid() } })
      await queue.update(key, { state: 'conflict' })
    }
    await meta.delete(BATCH)
    return true
  })
}

export async function applyLibraryRows(entries, dir, editing = new Set()) {
  if (!entries.length) return true
  const tableNames = [...new Set(entries.map(e => e.table))]
  return db.transaction('rw', [...tableNames.map(n => db.table(n)), ...localTables], async tx => {
    markLibraryRead(tx)
    const keys = entries.map(e => e.table + ':' + e.id)
    const [pending, saved] = await Promise.all([queue.bulkGet(keys), meta.bulkGet(keys)])
    // 活跃窗口或尚未确认的本机写入不能先收到远端批次的一半。
    const boards = new Set(entries.map(op => boardOwner(op.table, op.id)).filter(Boolean))
    const deferred = new Set()
    const owners = await Promise.all(entries.map(async (op, i) => {
      const board = boardOwner(op.table, op.id)
      if (!board && (op.table !== 'olnodes' || !boards.size)) return null
      const owner = board || op.row?.workId || (await db.table(op.table).get(op.id))?.workId
      if (boards.has(owner) && !saved[i]?.conflict && (pending[i] ||
          (editing.has(owner) && canImport(op, null, saved[i], dir)))) deferred.add(owner)
      return owner
    }))
    const put = new Map(), del = new Map(), stamps = [], collisions = []
    let complete = true
    await Promise.all(entries.map(async (op, i) => {
      if (deferred.has(owners[i])) { complete = false; return }
      const key = keys[i]
      const revision = libraryRevision(op) || 0
      const prev = saved[i]
      const remote = op.kind === 'delete' ? null : op.wireRow || op.row
      // Early library snapshots serialized Blob as {}. Never use these
      // placeholders to overwrite a usable attachment on this machine.
      if (op.table === 'assets' && op.kind === 'put' && !(op.row?.blob instanceof Blob)) return
      if (prev?.conflict) {
        if (prev.dir === dir && prev.revision !== revision) {
          stamps.push({ key, dir, revision, conflict: { remote, id: uid() } })
        }
        return
      }
      // Do not advance past an operation hidden by a pending submission.
      // The next pull includes intervening edits even after a lost receipt.
      if (pending[i]) { complete = false; return }
      if (!canImport(op, null, prev, dir)) return
      const board = boardOwner(op.table, op.id)
      if ((board || SOURCE_TABLES.includes(op.table)) && (!prev || prev.dir !== dir || editing.size)) {
        const local = await db.table(op.table).get(op.id)
        const owner = op.table === 'works' ? op.id : board || local?.workId || op.row?.workId
        if (local && (!prev || prev.dir !== dir || editing.has('*') || editing.has(owner) || (!owner && editing.size))) {
          const same = op.table !== 'assets' && inspectConflict({ ...op, kind: 'put', row: local },
            { table: op.table, id: op.id, current: remote, currentRevision: revision }).same
          if (!same) {
            stamps.push({ key, dir, revision, conflict: { remote, id: uid() } })
            const outlineWorkId = board || (op.table === 'olnodes' && owner)
            collisions.push({ key, dir, id: op.id, table: op.table, kind: 'put', state: 'conflict', token: uid(),
              ...(outlineWorkId ? { outlineWorkId } : {}) })
            return
          }
        }
      }
      const map = op.kind === 'delete' ? del : put
      if (!map.has(op.table)) map.set(op.table, [])
      map.get(op.table).push(op.kind === 'delete' ? op.id : op.row)
      stamps.push({ key, dir, revision })
    }))
    if (collisions.length) await queue.bulkPut(collisions)
    for (const [table, batch] of put) await db.table(table).bulkPut(batch)
    for (const [table, ids] of del) await db.table(table).bulkDelete(ids)
    if (stamps.length) await meta.bulkPut(stamps)
    return complete
  })
}

export async function listConflicts() {
  return db.transaction('r', [...sourceTables, ...localTables], async () => {
    const rows = await queue.where('state').equals('conflict').toArray()
    return Promise.all(rows.map(async p => {
      const saved = await meta.get(p.key)
      return { ...p, entityId: p.id, local: await db.table(p.table).get(p.id), remote: saved?.conflict?.remote, conflictId: saved?.conflict?.id, revision: saved?.revision }
    }))
  })
}

export async function chooseVersion(shown, choice, remoteRow) {
  if (!(SOURCE_TABLES.includes(shown.table) || boardOwner(shown.table, shown.entityId)) ||
      !['library','local'].includes(choice)) throw new Error('无效选择')
  const table = db.table(shown.table)
  return db.transaction('rw', [table, ...localTables], async tx => {
    const pointer = await queue.get(shown.key)
    const saved = await meta.get(shown.key)
    if (pointer?.token !== shown.token || pointer?.state !== 'conflict' || saved?.conflict?.id !== shown.conflictId ||
        pointer.table !== shown.table || pointer.id !== shown.entityId) throw new Error('版本已变动，请重新查看')
    // Keep the displaced version locally even if a resolved choice is retried.
    await meta.put({ key: '@resolved:' + uid(), entity: shown.key, at: Date.now(),
      choice, row: choice === 'library' ? await table.get(pointer.id) : saved.conflict.remote })
    await meta.put({ key: shown.key, revision: saved.revision, dir: saved.dir })
    if (choice === 'library') {
      markLibraryRead(tx)
      if (remoteRow) await table.put(remoteRow)
      else await table.delete(pointer.id)
      await queue.delete(shown.key)
    } else {
      await queue.update(shown.key, { state: 'pending', token: uid() })
    }
  })
}
