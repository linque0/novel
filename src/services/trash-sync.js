import { autosave } from './autosave'
import { trashRepo } from '../db/repo'
import { changedKeys } from './recycle-core.js'
import { trashLockConflict } from './trash-guards.js'

function checkSave(result) {
  if (!autosave.isCurrent(result)) throw new Error('有新的编辑尚未保存，请稍后重试。')
}

// 只合并本次事务涉及的行。输入在事务执行期间继续时，保留编辑器的新正文和资料。
export function mergeTrashChanges(work, { workId, saved = {}, removed = {} }) {
  // 关闭作品仍会保留整树撤销快照。彻底删除必须先使目标作品的两栈失效。
  if (removed.mubu?.length && work?.loreHistories) delete work.loreHistories[workId]
  if (work?.work?.id !== workId) return
  const previous = work.liveChapters.findIndex(ch => ch.id === work.selChapterId)
  for (const [table, ids] of Object.entries(removed)) {
    if (!ids.length || table === 'works' || !Array.isArray(work[table])) continue
    const gone = new Set(ids)
    work[table] = work[table].filter(row => !gone.has(row.id))
  }
  for (const [table, rows] of Object.entries(saved)) {
    if (table === 'works') {
      if (rows[0]) Object.assign(work.work, rows[0])
      continue
    }
    const current = new Map(work[table].map(row => [row.id, row]))
    for (const row of rows) {
      const local = current.get(row.id)
      if (!local) work[table].push(row)
      else if (!autosave.hasPending(table, row.id)) Object.assign(local, row)
      else for (const key of ['deletedAt', 'trashBatchId', 'volumeId', 'sortOrder', 'placementId', 'placementKind', 'parentId']) {
        if (key in row) local[key] = row[key]
      }
    }
  }
  if (saved.chapters || saved.volumes || removed.chapters) {
    if (work.selChapterId && !work.activeChapter) {
      const live = work.liveChapters
      work.selChapterId = live[Math.min(live.length - 1, Math.max(0, previous - 1))]?.id ?? null
    }
    if (work.activeChapter) work.selVolumeId = work.activeChapter.volumeId
    else if (!work.liveVolumes.some(v => v.id === work.selVolumeId)) work.selVolumeId = null
  }
  if ((saved.characters || removed.characters) && !work.activeCharacter) work.selCharacterId = null
  if ((saved.snippets || removed.snippets) && !work.activeSnippet) work.selSnippetId = null
  if (saved.mubu || removed.mubu) {
    work.mubuRevision++
    work.ensureMubuSet()
  }
}

export async function trashAction(run) {
  try {
    return await run()
  } catch (error) {
    window.$msg?.error?.(error?.message || '操作未完成，请重试。')
    return false
  }
}

const isPanel = () => new URLSearchParams(location.search).has('panel')
const pending = new Map()
const lockName = id => 'reverie:trash:' + id
const send = (kind, data) => window.native.appBroadcast({ kind, data })
const warnRefresh = () => window.$msg?.warning?.('更改已保存，部分窗口可能需要重新打开。')

async function checkLocks(workId, table) {
  const { locks } = await window.native.panelList()
  const owner = new URLSearchParams(location.search).get('panel') || ''
  if (trashLockConflict(locks, workId, table, owner)) {
    throw new Error('此作品在独立窗口中编辑，请先关闭对应的编辑窗口。')
  }
}

async function request(kind, data, reply) {
  const key = reply + ':' + data.requestId
  const answer = new Promise(resolve => pending.set(key, resolve))
  const timeout = setTimeout(() => pending.get(key)?.(false), 8000)
  try {
    send(kind, data).then(r => {
      if (r?.ok === false) pending.get(key)?.(false)
    }, () => pending.get(key)?.(false))
    return await answer
  } finally {
    pending.delete(key)
    clearTimeout(timeout)
  }
}

// 发起窗持有请求专属的 Web Lock。超时只能取消等待应答，不能在事务进行中解锁主窗。
export async function withTrashWrite(workId, table, write) {
  const saved = await autosave.flushStrict()
  if (!window.native?.panelList) return write()
  await checkLocks(workId, table)
  if (!isPanel()) {
    checkSave(saved)
    if (document.body.inert) throw new Error('窗口正在保存，请稍后重试。')
    const result = await write()
    if (result?.workId) await publishTrash(result)
    return result
  }
  if (!navigator.locks?.request) throw new Error('无法保护跨窗口写入，请在主窗口操作。')
  const requestId = crypto.randomUUID()
  const data = { requestId, workId, table, origin: autosave.origin }
  return navigator.locks.request(lockName(requestId), async () => {
    if (!await request('trash-prepare', data, 'trash-ready')) {
      throw new Error('主窗口尚未确认保存，请检查作品后重试。')
    }
    let result
    try {
      await checkLocks(workId, table)
      checkSave(saved)
      result = await write()
      return result
    } finally {
      // 复核冲突、空操作和事务回退也要成对结束，不能等待下一次变更才放行。
      if (result?.workId) await publishTrash(result, requestId)
      else await request('trash-cancel', data, 'trash-done')
    }
  })
}

export async function publishTrash(result, requestId) {
  if (!window.native?.appBroadcast) return
  const keys = changedKeys(result)
  const data = { workId: result.workId, keys, origin: autosave.origin, requestId, purgedMubu: !!result.removed?.mubu?.length }
  try {
    if (requestId) {
      if (!await request('trash-changed', data, 'trash-done')) warnRefresh()
    } else await send('trash-changed', data)
    await send('works-changed')
  } catch { warnRefresh() }
}

async function refreshWindow(work, { workId, keys, purgedMubu }) {
  if (purgedMubu) delete work.loreHistories[workId]
  try {
    if (work.work?.id === workId) mergeTrashChanges(work, await trashRepo.readChanges(workId, keys))
    return true
  } catch {
    window.$msg?.error?.('回收站已更改，当前窗口刷新失败，请重新打开作品。')
    return false
  } finally {
    window.dispatchEvent(new Event('trash-changed'))
  }
}

// 异常关窗或提交后通知丢失时，锁随发起窗释放。仅复核可能受影响的本地行。
function interruptedKeys(work, table) {
  const related = {
    volumes: ['chapters'], chapters: ['annotations', 'bookmarks', 'links'],
    characters: ['relations', 'lorelinks', 'links'], mubu: ['lorelinks', 'links']
  }
  return Object.fromEntries([table, ...(related[table] || [])].map(name =>
    [name, (work[name] || []).map(row => row.id)]))
}

// 主窗持有现有保存屏障，直至收到同一请求的事务结果并完成回读。
async function holdMain(work, data, finished) {
  const { requestId, workId, table } = data
  const token = lockName(requestId)
  const barrier = window.__saveBarrier
  let ready = false, ok = false
  try {
    if (!barrier || !navigator.locks?.request) return
    const disconnected = navigator.locks.request(token, () => null)
    // 不按当前作品跳过 prepare，避免保存期间从书架重新打开目标作品。
    if (!await Promise.race([barrier('prepare', token, 'trash'), disconnected])) return
    if (work.work?.id === workId && (work.aiApplying || table === 'works')) return
    if (!await barrier('verify', token, 'trash')) return
    ready = true
    await send('trash-ready', { requestId, ok: true })
    const result = await Promise.race([finished, disconnected])
    if (!result) {
      await refreshWindow(work, { workId, keys: interruptedKeys(work, table), purgedMubu: table === 'mubu' })
    } else {
      ok = !result.keys || await refreshWindow(work, result)
    }
  } finally {
    await barrier?.('resume', token, 'trash')
    await send(ready ? 'trash-done' : 'trash-ready', { requestId, ok })
  }
}

export function installTrashSync(work) {
  let held
  return window.native?.appOnEvent?.(async ({ kind, data }) => {
    if (!data || !kind?.startsWith('trash-')) return
    const { requestId, workId, origin } = data
    if (kind === 'trash-ready' || kind === 'trash-done') {
      pending.get(kind + ':' + requestId)?.(data.ok)
    } else if (kind === 'trash-prepare' && !isPanel()) {
      if (held) return send('trash-ready', { requestId, ok: false })
      const finished = new Promise(resolve => { held = { requestId, workId, origin, resolve } })
      try {
        await holdMain(work, data, finished)
      } catch {
        window.$msg?.error?.('回收站跨窗口确认失败，请检查作品后重试。')
      } finally { held = null }
    } else if ((kind === 'trash-changed' || kind === 'trash-cancel') && origin !== autosave.origin) {
      if (held && requestId === held.requestId && workId === held.workId && origin === held.origin) {
        held.resolve(data)
      } else if (kind === 'trash-changed') await refreshWindow(work, data)
    }
  })
}
