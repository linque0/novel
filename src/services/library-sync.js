// Rebuild the view from the library only after protecting locally changed rows.
// Writes to source tables create their outbox pointers inside the original transaction.
import { reactive } from 'vue'
import { db, setWriteTap } from '../db/database.js'
import { applyLibraryRows, chooseVersion, claimBatch, conflictStamp, journalStats, listConflicts as readConflicts,
  reconcileUnbound, recoverLegacyRows, restoreDestination, selectDestination, settleBatch } from '../db/library-journal.js'
import { libraryAvailable, libraryStatus, librarySnapshot, libraryPull, librarySubmit } from './library.js'
import { isSecretRow, isSyncable, revisionsFromJSON } from './library-ops.js'
import { checkReceipt, inspectConflict } from './library-recovery.js'
import { withEditors } from './library-editors.js'

const PULL_MS = 1500
const RECHECK_MS = 30000
const legacy = (() => {
  try { return revisionsFromJSON(globalThis.localStorage?.getItem('ns.library.revisions.v1')) }
  catch { return new Map() }
})()
export const librarySyncState = reactive({ enabled: false, pending: 0, conflicts: 0, error: '' })

let installed = false
let restoring = false
let running = null
let tick = null
let target = ''
let cursor = null
let lastPoll = null
let wake = false
let restoreSeq = null

async function bounded(promise) {
  let timer
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('作品库响应超时，待同步内容已保留')), 15000)
    })])
  } finally { clearTimeout(timer) }
}

async function localRow(table, row) {
  if (table !== 'assets' || !row?.dataUrl) return row
  if (!row.dataUrl.startsWith('data:')) throw new Error('作品库中的附件格式不正确')
  const { dataUrl, ...metadata } = row
  return { ...metadata, blob: await (await fetch(dataUrl)).blob() }
}
async function wireOp({ table, id, baseRevision, kind, row }) {
  const op = { table, id, baseRevision, kind }
  if (kind === 'delete') return op
  if (table !== 'assets' || !row.blob) return { ...op, row }
  const { blob, ...metadata } = row
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.onabort = () => reject(new Error('读取附件中断'))
    reader.readAsDataURL(blob)
  })
  return { ...op, row: { ...metadata, dataUrl } }
}

function snapshotChanges(snapshot) {
  const changes = []
  for (const [key, revision] of Object.entries(snapshot.deletions || {})) {
    const split = key.indexOf(':')
    if (split > 0) changes.push({ table: key.slice(0, split), id: key.slice(split + 1), kind: 'delete', revision })
  }
  for (const [table, rows] of Object.entries(snapshot.data || {})) {
    if (!isSyncable(table)) continue
    for (const row of rows || []) {
      const id = table === 'appconfig' ? row?.key : row?.id
      if (id) changes.push({ table, id, kind: 'put', row, revision: snapshot.revisions?.[table + ':' + id] })
    }
  }
  return changes
}

const editorStamp = active => JSON.stringify([...active].sort())

async function unchangedPoll(status) {
  const last = lastPoll
  if (!last || status.ready !== true || status.dir !== last.dir || status.seq !== last.seq ||
      !Number.isSafeInteger(status.seq) || status.seq < 0 || last.cursor !== cursor ||
      Date.now() < last.at || Date.now() - last.at >= RECHECK_MS) return false
  if (!last.deferred) return cursor === status.seq
  // 冲突未解决时始终保留旧游标。新写入、选版、换书或释放编辑锁均要重新核对。
  if (!last.conflicts || last.conflicts !== await conflictStamp()) return false
  return withEditors(active => editorStamp(active) === last.editors)
}

async function refresh(dir, initial = cursor == null) {
  lastPoll = null
  const result = await bounded(initial ? librarySnapshot({ dir }) : libraryPull(cursor, { dir }))
  if (!result || !Number.isSafeInteger(result.seq)) throw new Error('未收到有效的作品库版本')
  const latest = new Map()
  for (const op of initial ? snapshotChanges(result) : result.ops || []) {
    const { table, id, kind, row } = op
    if (!isSyncable(table) || !id || isSecretRow(table, row) ||
        (table === 'appconfig' && /^(ai\.cred|ns\.recovery\.)/.test(id))) continue
    if (kind !== 'delete' && (!row || (table === 'appconfig' ? row.key : row.id) !== id)) continue
    latest.set(table + ':' + id, op)
  }
  if (initial) {
    await reconcileUnbound(latest, dir)
    await recoverLegacyRows(result, latest, dir, legacy)
  }
  if (latest.size) {
    const entries = await Promise.all([...latest.values()].map(async op =>
      ({ ...op, wireRow: op.row, row: await localRow(op.table, op.row) })))
    let editors
    const complete = await withEditors(active => {
      editors = editorStamp(active)
      return applyLibraryRows(entries, dir, active)
    })
    if (!complete) {
      const conflicts = await conflictStamp()
      if (conflicts) lastPoll = { dir, cursor, seq: result.seq, deferred: true, editors, conflicts, at: Date.now() }
      return false
    }
  }
  cursor = result.seq
  lastPoll = { dir, cursor, seq: result.seq, deferred: false, at: Date.now() }
  return true
}

async function submit(batch) {
  const ops = await Promise.all(batch.entries.map(wireOp))
  try {
    const reply = await bounded(librarySubmit({ dir: batch.dir, requestId: batch.requestId, ops, actor: { kind: 'human' } }))
    await settleBatch(batch, checkReceipt(batch, reply))
    if (reply.replayed && Number.isSafeInteger(reply.seq)) {
      cursor = Math.min(cursor ?? reply.seq, reply.seq)
      wake = true
    }
  } catch (error) {
    if (error.code !== 'CONFLICT' || !error.conflict) throw error
    const i = ops.findIndex(op => op.table === error.conflict.table && op.id === error.conflict.id)
    if (i < 0) throw error
    const { same, revision, remote } = inspectConflict(ops[i], error.conflict)
    const entry = batch.entries[i]
    // A rejected batch changed nothing. Confirm only an identical row, or
    // hold the differing pair for review. Other entries remain queued.
    if (same) await settleBatch(batch, [{ ...entry, revision }])
    else await settleBatch(batch, [], { key: entry.key, revision, remote })
  }
}

function withWriter(fn) {
  // The persisted request + compare-and-set in settleBatch also protect
  // hosts without a Web Locks provider against duplicate responses.
  return globalThis.navigator?.locks?.request
    ? navigator.locks.request('reverie:sync:' + db.name, fn)
    : fn()
}

async function updateStats() {
  const stats = await journalStats()
  Object.assign(librarySyncState, stats)
  return stats
}

// Only reads the local queue. A manual save must not wait on the file service.
export async function refreshSyncStatus() {
  try { return await updateStats() }
  catch { librarySyncState.error = '无法读取本机同步状态' }
}

async function pump(force = false) {
  if (!installed || restoring) return
  if (running) {
    if (force) { await running; return pump(true) }
    wake = true
    return running
  }
  running = withWriter(async () => {
    if (restoring) return
    const status = await bounded(libraryStatus())
    if (!status?.dir) throw new Error('作品库目录不可用')
    const reuse = !force && target === status.dir && await unchangedPoll(status)
    if (!reuse && (target !== status.dir || cursor == null)) {
      await selectDestination(status.dir)
      target = status.dir
      cursor = null
    }
    // 仅省去重复的远端读取。即使本轮复用，也照常检查并提交本机待同步批次。
    const deferred = reuse ? lastPoll.deferred : !await refresh(target)
    // Yield the writer periodically so other windows can check their state.
    for (let n = 0; n < 8 && !restoring; n++) {
      const batch = await claimBatch(target, legacy)
      if (!batch) break
      await submit(batch)
      if (deferred || n === 7) wake = true
    }
    librarySyncState.error = ''
  }).catch(error => {
    lastPoll = null
    librarySyncState.error = error?.message || '作品库暂时不可用'
    wake = false
  }).finally(async () => {
    await refreshSyncStatus()
    running = null
    if (wake && !restoring) { wake = false; schedule(100) }
    else schedule(PULL_MS)
  })
  return running
}

function schedule(delay) {
  clearTimeout(tick)
  if (installed && !restoring) tick = setTimeout(() => void pump(), delay)
}

export async function installLibrarySync() {
  if (installed || !libraryAvailable()) return { enabled: false, reason: installed ? 'already' : 'no-native' }
  installed = true
  librarySyncState.enabled = true
  setWriteTap(() => {
    if (restoring) return
    void refreshSyncStatus()
    schedule(100)
  })
  target = await restoreDestination()
  await updateStats()
  // An unavailable library must not indefinitely block opening local manuscripts.
  let timeout
  try {
    await Promise.race([pump(true), new Promise(resolve => { timeout = setTimeout(resolve, 2500) })])
  } finally { clearTimeout(timeout) }
  return { enabled: true, pending: librarySyncState.pending, seq: cursor }
}

export async function flushLibraryNow() { return pump(true) }
function outlineChanges(snapshot) {
  if (!Array.isArray(snapshot.data?.olnodes) || !Array.isArray(snapshot.data?.appconfig) ||
      !snapshot.revisions || !snapshot.deletions) throw new Error('无法核对完整的大纲版本')
  const ops = snapshotChanges(snapshot).filter(op => op.table === 'olnodes' ||
    (op.table === 'appconfig' && op.id.startsWith('olboard:v1:')))
  const live = new Set(ops.filter(op => op.kind === 'put').map(op => op.table + ':' + op.id))
  for (const key of Object.keys(snapshot.revisions)) {
    if ((key.startsWith('olnodes:') || key.startsWith('appconfig:olboard:v1:')) && !live.has(key)) {
      throw new Error('作品库大纲记录不完整，已保留本机版本')
    }
  }
  return ops
}

export async function listConflicts() {
  const rows = await readConflicts()
  if (!rows.some(row => row.outlineWorkId)) return rows
  if (!target || rows.some(row => row.dir !== target)) throw new Error('作品库位置已变动，请重新核对')
  const snapshot = await bounded(librarySnapshot({ dir: target }))
  return readConflicts(outlineChanges(snapshot))
}

export async function resolveLibraryConflict(item, choice) {
  if (restoring) throw new Error('正在恢复备份，请稍后再试')
  await withWriter(async () => {
    lastPoll = null
    if (restoring) throw new Error('正在恢复备份，请稍后再试')
    const status = await bounded(libraryStatus())
    if (!target || status.dir !== target || item.dir !== target) throw new Error('作品库位置已变动，请重新核对')
    const snapshot = await bounded(librarySnapshot({ dir: target }))
    if (item.outlineWorkId) {
      const ops = outlineChanges(snapshot)
      await withEditors(active => {
        if (active.has('*') || active.has(item.outlineWorkId)) throw new Error('请先关闭正在编辑这部作品的窗口')
        return chooseVersion(item, choice, undefined, ops)
      })
      await updateStats()
      return
    }
    if (!Array.isArray(snapshot.data?.[item.table])) throw new Error('无法核对最新版本')
    const current = snapshot.data[item.table].find(row =>
      (item.table === 'appconfig' ? row.key : row.id) === item.entityId) || null
    const revision = current ? snapshot.revisions?.[item.key] : 0
    const match = inspectConflict({ table: item.table, id: item.entityId, row: item.remote, kind: item.remote ? 'put' : 'delete' },
      { table: item.table, id: item.entityId, current, currentRevision: revision })
    if (!match.same || revision !== item.revision) {
      await applyLibraryRows([{ table: item.table, id: item.entityId, revision, kind: current ? 'put' : 'delete',
        row: await localRow(item.table, current), wireRow: current }], target)
      throw new Error('作品库版本已变化，请重新核对')
    }
    const value = await localRow(item.table, current)
    if (item.table === 'assets' && value && !(value.blob instanceof Blob) && choice === 'library') {
      throw new Error('作品库中的附件不完整，已保留本机版本')
    }
    await withEditors(active => {
      const owner = item.table === 'works' ? item.entityId : item.table === 'appconfig'
        ? item.local?.value?.workId || item.remote?.value?.workId : item.local?.workId || item.remote?.workId
      if (active.has('*') || active.has(owner) || (!owner && active.size)) throw new Error('请先关闭正在编辑这部作品的窗口')
      return chooseVersion(item, choice, value)
    })
    await updateStats()
  })
  schedule(0)
}

export async function prepareLibraryRestore() {
  if (!installed) return
  restoring = true
  clearTimeout(tick)
  try {
    if (running) await running
    await withWriter(async () => {
      if (!restoring || !target || (await bounded(libraryStatus())).dir !== target) throw new Error('无法确认作品库状态，已保留原稿')
      // Do not replace a library whose contents are absent from the preview.
      // Include any remote-only entities in the protected copy and delete set.
      const complete = await refresh(target, true)
      const state = await updateStats()
      if (!complete || state.pending || state.conflicts) throw new Error('还有未同步修改或版本冲突，请先处理再恢复备份')
      if (!restoring) throw new Error('恢复请求已过期')
      restoreSeq = cursor
    })
  } catch (error) {
    restoring = false
    schedule(0)
    throw error
  }
}

export async function finishLibraryRestore(committed) {
  if (!installed) return
  restoreSeq = null
  lastPoll = null
  if (committed) cursor = null
  restoring = false
  schedule(0)
}

export function verifyLibraryRestore(status) {
  if (restoring && restoreSeq !== null && (status.dir !== target || status.seq !== restoreSeq)) {
    throw new Error('预检后作品库已有新修改，请重新核对后再恢复')
  }
}
