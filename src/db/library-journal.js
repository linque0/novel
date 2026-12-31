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

// 拒收只会报告第一处冲突。记录当时同批的键，之后新增的待同步项不能随选版出队。
function outlineBatch(entries, key) {
  const workId = entries.find(p => p.key === key)?.outlineWorkId
  if (!workId) return
  const rows = entries.filter(p => p.outlineWorkId === workId)
  return rows.some(p => boardOwner(p.table, p.id)) ? rows.map(p => p.key) : [key]
}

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

// 只用于判断下一轮空闲轮询能否复用检查结果，不代替提交回执或选版时的版本复核。
export async function conflictStamp() {
  return db.transaction('r', localTables, async () => {
    if (await meta.get(BATCH)) return null
    const waiting = await queue.where('state').equals('conflict').toArray()
    if (!waiting.length || waiting.some(p => !p.token || !p.key) || waiting.length !== await queue.count()) return null
    return JSON.stringify(waiting.map(p => [p.key, p.token, p.dir]))
  })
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
    // 首次绑定可能同时发现整书冲突。每部作品只保存一份键清单。
    const anchors = new Map()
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
        const conflict = { remote: current, id: uid() }
        if (p.outlineWorkId) {
          const anchor = anchors.get(p.outlineWorkId)
          if (anchor) conflict.batchAnchor = anchor
          else {
            anchors.set(p.outlineWorkId, p.key)
            conflict.batchKeys = items.filter(row => row.outlineWorkId === p.outlineWorkId).map(row => row.key)
          }
        }
        await meta.put({ key: p.key, dir, revision, conflict })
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
        await queue.put({ key, dir, table, id, token: uid(), kind: 'put', state: conflict ? 'conflict' : 'pending',
          ...(table === 'olnodes' ? { outlineWorkId: rows[i].workId } : {}) })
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
      await meta.put({ key, dir: batch.dir, revision, conflict: { remote, id: uid(),
        batchKeys: outlineBatch(batch.entries, key) } })
      await queue.update(key, { state: 'conflict' })
    }
    await meta.delete(BATCH)
    return true
  })
}

// 同一事务中，大范围同步用一次顺序读取代替数千次按键请求。小增量仍按键查。
// 通过主键重新对齐输入顺序，保留缺项。所有版本和队列判断仍使用当前事务的值。
async function journalRows(table, keys, needAll = false) {
  if (needAll || (keys.length >= 256 && await table.count() <= keys.length * 2)) {
    const all = await table.toArray()
    const byKey = new Map(all.map(row => [row.key, row]))
    return { matches: keys.map(key => byKey.get(key)), all }
  }
  return { matches: await table.bulkGet(keys) }
}

export async function applyLibraryRows(entries, dir, editing = new Set()) {
  if (!entries.length) return true
  const tableNames = [...new Set(entries.map(e => e.table))]
  return db.transaction('rw', [...tableNames.map(n => db.table(n)), ...localTables], async tx => {
    markLibraryRead(tx)
    const keys = entries.map(e => e.table + ':' + e.id)
    // 增量不一定包含本机冲突的那一行。按作品检查队列，包含已物理删除的节点。
    const boards = new Set(entries.map(op => boardOwner(op.table, op.id)).filter(Boolean))
    const needOutlineQueue = boards.size > 0 || tableNames.includes('olnodes')
    const [{ matches: pending, all }, { matches: saved }] = await Promise.all([
      journalRows(queue, keys, needOutlineQueue), journalRows(meta, keys)
    ])
    const queued = needOutlineQueue ? all.filter(p => p.outlineWorkId) : []
    for (const p of queued) if (boardOwner(p.table, p.id)) boards.add(p.outlineWorkId)
    const deferred = new Set()
    for (const p of queued) if (boards.has(p.outlineWorkId) || p.state === 'conflict') deferred.add(p.outlineWorkId)
    const owners = await Promise.all(entries.map(async (op, i) => {
      const board = boardOwner(op.table, op.id)
      if (!board && op.table !== 'olnodes') return null
      const owner = board || op.row?.workId || pending[i]?.outlineWorkId || (await db.table(op.table).get(op.id))?.workId
      const active = editing.has('*') || editing.has(owner)
      const busy = pending[i] || (active && canImport(op, null, saved[i], dir))
      if (owner && (saved[i]?.conflict || (boards.has(owner) && busy))) deferred.add(owner)
      return owner
    }))
    const candidates = [], stamps = [], collisions = []
    let complete = true
    await Promise.all(entries.map(async (op, i) => {
      const key = keys[i]
      const revision = libraryRevision(op) || 0
      const prev = saved[i]
      const remote = op.kind === 'delete' ? null : op.wireRow || op.row
      // Early library snapshots serialized Blob as {}. Never use these
      // placeholders to overwrite a usable attachment on this machine.
      if (op.table === 'assets' && op.kind === 'put' && !(op.row?.blob instanceof Blob)) return
      if (prev?.conflict) {
        if (prev.dir === dir && prev.revision !== revision) {
          stamps.push({ key, dir, revision, conflict: { ...prev.conflict, remote, id: uid() } })
        }
        if (owners[i]) complete = false
        return
      }
      if (deferred.has(owners[i])) { complete = false; return }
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
            const outlineWorkId = board || (op.table === 'olnodes' && owner)
            stamps.push({ key, dir, revision, conflict: { remote, id: uid(), batchKeys: outlineWorkId ? [key] : undefined } })
            collisions.push({ key, dir, id: op.id, table: op.table, kind: 'put', state: 'conflict', token: uid(),
              ...(outlineWorkId ? { outlineWorkId } : {}) })
            return
          }
        }
      }
      candidates.push(i)
    }))
    // 等全部差异判定完成再生成写入与版本戳，避免先检查的节点越过后发现的布局冲突。
    for (const p of collisions) if (p.outlineWorkId) {
      deferred.add(p.outlineWorkId)
      complete = false
    }
    const put = new Map(), del = new Map()
    for (const i of candidates) {
      if (deferred.has(owners[i])) continue
      const op = entries[i]
      const map = op.kind === 'delete' ? del : put
      if (!map.has(op.table)) map.set(op.table, [])
      map.get(op.table).push(op.kind === 'delete' ? op.id : op.row)
      stamps.push({ key: keys[i], dir, revision: libraryRevision(op) || 0 })
    }
    if (collisions.length) await queue.bulkPut(collisions)
    for (const [table, batch] of put) await db.table(table).bulkPut(batch)
    for (const [table, ids] of del) await db.table(table).bulkDelete(ids)
    if (stamps.length) await meta.bulkPut(stamps)
    return complete
  })
}

// 仅在列出/确认冲突时核对整组。拒收批次可能含本机新节点，远端批次也可能含
// 未入本机队列的新增或删除。以相同规则重算两次，不能信任界面传回的行作为写入值。
async function outlineVersions(pointer, saved, ops) {
  const workId = pointer.outlineWorkId
  // 旧冲突没有随拒收保留下来的键，只把仍在队列里的同书候选列给作者重新核对。
  const anchor = saved.conflict.batchAnchor ? await meta.get(saved.conflict.batchAnchor) : saved
  const batchKeys = anchor?.conflict?.batchKeys
  const required = new Set(batchKeys ?? outlineBatch(await queue.toArray(), pointer.key))
  const byKey = new Map()
  for (const op of ops) {
    const key = op.table + ':' + op.id
    if (op.table === 'appconfig' && boardOwner(op.table, op.id) !== workId) continue
    if (op.table === 'olnodes' && op.kind !== 'delete' && op.row.workId !== workId && !required.has(key)) continue
    if (byKey.has(key)) throw new Error('作品库大纲记录重复，请重新核对')
    byKey.set(key, op)
  }
  for (const key of required) {
    if (byKey.has(key)) continue
    const split = key.indexOf(':')
    byKey.set(key, { table: key.slice(0, split), id: key.slice(split + 1), kind: 'absent' })
  }
  const keys = [...byKey.keys()].sort()
  const nodeIds = keys.filter(key => byKey.get(key).table === 'olnodes').map(key => byKey.get(key).id)
  const [pointers, known, nodes] = await Promise.all([
    queue.bulkGet(keys), meta.bulkGet(keys),
    db.table('olnodes').bulkGet(nodeIds)
  ])
  const localNodes = new Map(nodeIds.map((id, i) => [id, nodes[i]]))
  const versions = []
  for (const [i, key] of keys.entries()) {
    const { table, id, kind, row, revision } = byKey.get(key)
    const local = (table === 'olnodes' ? localNodes.get(id) : await db.table(table).get(id)) ?? null
    const pending = pointers[i], prev = known[i]
    if (table === 'olnodes' && kind === 'delete' && !required.has(key) &&
        (local?.workId || pending?.outlineWorkId) !== workId) continue
    const owner = item => table === 'appconfig' ? item.value?.workId : item.workId
    if ((local && owner(local) !== workId) || (row && owner(row) !== workId) ||
        (pending && (pending.outlineWorkId !== workId || pending.dir !== pointer.dir))) {
      throw new Error('大纲记录归属已变化，请重新核对')
    }
    // 其他待提交项必须自行按原基线核对，即使恰好在此次作品库快照里也有改动。
    if (!required.has(key) && !prev?.conflict && !canImport(byKey.get(key), pending, prev, pointer.dir)) continue
    if (kind === 'absent') {
      // 已有版本的记录消失必须有删除凭据，不能把残缺快照当成删除指令。
      if (!batchKeys || prev?.revision || !pending || prev?.conflict?.remote) {
        throw new Error('作品库大纲记录不完整，已保留本机版本')
      }
    } else if (!Number.isSafeInteger(revision) || revision < 1) {
      throw new Error('作品库大纲版本不完整，已保留本机版本')
    }
    versions.push({ key, table, id, local, remote: row ?? null, revision: row ? revision : 0,
      deletion: kind === 'delete' ? revision : null, token: pending?.token, conflictId: prev?.conflict?.id })
  }
  return versions
}

export async function listConflicts(outlineOps) {
  return db.transaction('r', [...sourceTables, ...localTables], async () => {
    const rows = await queue.where('state').equals('conflict').toArray()
    const groups = new Set()
    const visible = rows.filter(p => {
      if (!p.outlineWorkId || !outlineOps) return true
      if (groups.has(p.outlineWorkId)) return false
      groups.add(p.outlineWorkId)
      return true
    })
    return Promise.all(visible.map(async p => {
      const saved = await meta.get(p.key)
      if (p.outlineWorkId && outlineOps) {
        const versions = await outlineVersions(p, saved, outlineOps)
        const view = side => ({ workId: p.outlineWorkId, title: '大纲整组 · ' + versions.length + ' 条',
          text: versions.map(v => v.key + ' · ' + (v[side] ? v[side].title || '保留' : '无记录')).join('\n'),
          records: versions.map(v => ({ key: v.key, row: v[side] })) })
        return { ...p, entityId: p.id, local: view('local'), remote: view('remote'),
          conflictId: saved.conflict.id, revision: saved.revision, versions }
      }
      return { ...p, entityId: p.id, local: await db.table(p.table).get(p.id), remote: saved?.conflict?.remote, conflictId: saved?.conflict?.id, revision: saved?.revision }
    }))
  })
}

export async function chooseVersion(shown, choice, remoteRow, outlineOps) {
  if (!(SOURCE_TABLES.includes(shown.table) || boardOwner(shown.table, shown.entityId)) ||
      !['library','local'].includes(choice)) throw new Error('无效选择')
  const table = db.table(shown.table)
  const tables = outlineOps ? [db.table('olnodes'), db.table('appconfig')] : [table]
  return db.transaction('rw', [...tables, ...localTables], async tx => {
    const pointer = await queue.get(shown.key)
    const saved = await meta.get(shown.key)
    if (pointer?.token !== shown.token || pointer?.state !== 'conflict' || saved?.conflict?.id !== shown.conflictId ||
        pointer.table !== shown.table || pointer.id !== shown.entityId || pointer.dir !== shown.dir ||
        pointer.outlineWorkId !== shown.outlineWorkId) throw new Error('版本已变动，请重新查看')
    if (pointer.outlineWorkId && (outlineOps || choice === 'library')) {
      if (!outlineOps || !shown.versions) throw new Error('请先核对大纲整组版本')
      const versions = await outlineVersions(pointer, saved, outlineOps)
      if (JSON.stringify(versions) !== JSON.stringify(shown.versions)) throw new Error('大纲版本已变动，请重新查看')
      markLibraryRead(tx)
      for (const v of versions) {
        // 本机从未有过的新行没有删除意图，两种选择都要接收，不能合成远端删除。
        const keepRemote = choice === 'library' || (!v.local && !v.token)
        await meta.put({ key: '@resolved:' + uid(), entity: v.key, at: Date.now(),
          choice: keepRemote ? 'library' : 'local', row: keepRemote ? v.local : v.remote })
        await meta.put({ key: v.key, revision: v.revision, dir: pointer.dir })
        if (keepRemote) {
          const target = db.table(v.table)
          if (v.remote) await target.put(v.remote)
          else await target.delete(v.id)
          if (v.token) await queue.delete(v.key)
        } else {
          await queue.put({ key: v.key, table: v.table, id: v.id, dir: pointer.dir,
            outlineWorkId: pointer.outlineWorkId, kind: v.local ? 'put' : 'delete', state: 'pending', token: uid() })
        }
      }
      return
    }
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
