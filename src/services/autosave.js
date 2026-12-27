import { nextTick } from 'vue'
import { beginReadingNavigation } from './editor-mode.js'
import { mergeMemoryIntent } from './ai/memory-queue-core.js'
import { librarySyncState, refreshSyncStatus } from './library-sync.js'
import { draftRecoveryRows } from './draft-recovery.js'
import { canReceiveSearchTarget } from './search-handoff.js'
import { useUiStore } from '../stores/ui'
import * as outlineHistory from '../db/outline-history.js'
import { putRow, addRevision, addWordLog, trashRepo } from '../db/repo'
import { markChapterStale } from './ai/summarize'
import { SOURCE_TABLES } from './project/normalize.js'
import { captureWritingPositions, flushWritingPositions, discardWritingPositions } from './writing-position.js'

/**
 * 自动保存服务：
 * - mark() 登记脏实体，防抖 1s 后落盘（只写脏数据）
 * - 30s 定时兜底 / 窗口失焦 / 页面隐藏时 flushAll
 * - 章节落盘时按策略写版本快照（内容有变化且距上次快照 > 5min，或强制）
 * - 落盘前通过 hooks.beforePut 处理码字统计（wordlog）
 */
const pending = new Map() // `${table}:${id}` -> { table, row, forceSnapshot }
const flushing = new Map()
let editVersion = 0
let discardVersion = 0
let activeFlush = null
let manualRequest = 0
let flushTimer = null
let started = false
const lastSnapshotAt = new Map()
const failedSnapshots = new Map()
const lastSnapshotContent = new Map()
// 无布局的旧历史没有传入 before。只记最近一本书由本窗实际提交过的节点，不从库里反推原稿。
const lastOutlineRows = new Map()
let lastOutlineWorkId = null
/** 各章节本窗口上次落盘的正文内容：仅在正文较上次落盘变化时打 AI 摘要失效标记（方案 §四「仅变化章节重算」） */
const flushedChapterContent = new Map()
const flushHooks=new Set()
export function registerFlushHook(fn) {flushHooks.add(fn);return()=>flushHooks.delete(fn)}

const ui = () => useUiStore()

export const SAVE_LABEL = {
  dirty: '未保存', saving: '保存中', local: '已存到本机，作品库待同步', saved: '已保存', error: '保存失败'
}

function composing() {
  const editor = window.__ns?.editor
  return !!(ui().autosave.composing || (editor && !editor.isDestroyed && editor.view?.composing))
}

function outcome(version, written = [], error = '') {
  const unfinished = [...new Set([...pending.keys(), ...flushing.keys()])]
  const message = error || (composing() ? '请先完成输入法组字，再保存' :
    version !== editVersion || unfinished.length ? '有新的修改尚未保存，请重试' : '')
  return { ok: !message, version, completedVersion: editVersion, written, pending: unfinished, error: message }
}

function schedule() {
  clearTimeout(flushTimer)
  flushTimer = setTimeout(() => doFlush(), 1000)
}

// 同书连续命令共用首次读取的基线。失败期间有新输入时也必须以这个版本重试。
function mergePending(older, newer) {
  const item = mergeMemoryIntent(older, newer)
  // null 表示首次编辑前没有这行，只有 undefined 表示未提供基线。
  if (older?.table === 'olnodes' && older.outlineBefore !== undefined) item.outlineBefore = older.outlineBefore
  if (older?.boardChange && newer?.boardChange) {
    const { previous, expectedRevision } = older.boardChange
    item.boardChange = { ...newer.boardChange, previous, expectedRevision }
  }
  return item
}

function legacyOutlineBefore(row) {
  // 若上一批失败，mergePending 会恢复更早的原稿；成功时应以在途帧为准。
  const saving = flushing.get('olnodes:' + row.id)
  if (saving && saving.row.workId === row.workId) return saving.outlineHistory === 'delete' ? null : saving.row
  if (lastOutlineWorkId === row.workId) return lastOutlineRows.get(row.id)
}

// 同一版本只写一次。新一轮请求等待旧批次退出，但旧请求不代替新输入报成功。
function doFlush(full = false) {
  if (composing()) return Promise.resolve(outcome(editVersion))
  const current = activeFlush
  if (current) {
    if (current.version === editVersion && (!full || current.full)) return current.promise
    return current.promise.then(result => result.failed ? result : doFlush(full))
  }
  const batch = { version: editVersion, full: full || !!ui().autosave.error, generation: discardVersion }
  activeFlush = batch
  for (const [key, it] of pending) {
    // 等待另一个事务时，画布仍可编辑，不能把下一帧节点写进上一版布局。
    flushing.set(key, it.table === 'olnodes' ? { ...it, row: JSON.parse(JSON.stringify(it.row)) } : it)
  }
  pending.clear()
  batch.promise = Promise.resolve().then(() => flushBatch(batch)).finally(() => { activeFlush = null })
  ui().autosave.saving = true
  ui().autosave.pending = 0
  return batch.promise
}

async function flushBatch({ version, full, generation }) {
  const status = ui().autosave
  const written = []
  try {
    if (full) captureWritingPositions()
    // 快照失败仍要尝试写完本轮正文与草稿。旧快照重试不得再次计入字数。
    let snapshotError
    for (const row of failedSnapshots.values()) {
      try { await maybeSnapshot(row, true) } catch (error) { snapshotError = error }
    }
    // 一次历史操作可能替换仍在排队的创建/改线。与同画布的待存节点一起提交，
    // 成功后才出队，失败沿用原重试逻辑；在途批次由 doFlush 串行化。
    const outlineWorks = new Set()
    for (const it of flushing.values()) if (it.table === 'olnodes' || it.boardChange) outlineWorks.add(it.row.workId)
    for (const workId of outlineWorks) {
      if (generation !== discardVersion) break
      const layout = flushing.get('olboard:' + workId)
      const entries = [...flushing].filter(([, it]) => it.table === 'olnodes' && it.row.workId === workId)
      await outlineHistory.saveSnapshot(entries.map(([, it]) => it), layout?.boardChange)
      if (layout) {
        flushing.delete('olboard:' + workId)
        written.push('olboard:' + workId)
      }
      if (lastOutlineWorkId !== workId) {
        lastOutlineRows.clear()
        lastOutlineWorkId = workId
      }
      for (const [key, it] of entries) {
        if (generation === discardVersion) {
          lastOutlineRows.set(it.row.id, it.outlineHistory === 'delete' ? null : it.row)
        }
        flushing.delete(key)
        written.push(key)
      }
      // 单节点普通编辑沿用原通知。多行、布局和历史事务仅在批次末尾触发一次整版回读。
      const batch = !!layout || entries.length > 1 || entries.some(([, it]) => it.outlineHistory)
      for (const [, it] of entries) notifySource(it.table, it.row, batch)
      if (batch) notifySource('olboard', { workId, id: workId })
    }
    for (const [key, it] of flushing) {
      if (generation !== discardVersion) break
      const row = JSON.parse(JSON.stringify(it.row))
      await autosave.hooks.beforePut?.(it.table, row)
      row.updatedAt = Date.now()
      const saved = await putRow(it.table, row, { memoryIntent: it.memoryIntent })
      flushing.delete(key)
      written.push(key)
      if (saved.memoryJobId) {
        const detail={workId:row.workId,jobId:saved.memoryJobId}
        setTimeout(()=>{
          window.dispatchEvent(new CustomEvent('memory-queue-ready',{detail}))
          window.native?.appBroadcast?.({kind:'memory-queue-ready',data:detail})
        },0)
      }
      if (SOURCE_TABLES.includes(it.table)) notifySource(it.table, row)
      if (it.table === 'chapters') {
        /* 章节落盘钩子（方案 §四/§七）：正文较上次落盘有变化 → 打 aisum 摘要失效标记
           （只标记不触发生成，下次 AI 任务前惰性重算）；首次落盘不标——跨窗口/窗口重开场景
           由 summarize.js 的 contentHash 比对兜底，避免误废仍有效的缓存 */
        if (flushedChapterContent.has(row.id) && row.content !== flushedChapterContent.get(row.id)) {
          markChapterStale(row.id)
        }
        flushedChapterContent.set(row.id, row.content)
        if (!failedSnapshots.has(row.id)) {
          try { await maybeSnapshot(row, it.forceSnapshot) } catch (error) { snapshotError = error }
        }
      }
    }
    if (full && generation === discardVersion) {
      await flushWritingPositions()
      // 某个钩子失败时，其余钩子也必须结束，重试才不会与在途写入重叠。
      const settled = await Promise.allSettled([...flushHooks].map(async fn => fn()))
      const failed = settled.find(item => item.status === 'rejected' || item.value === false)
      if (failed) throw failed.reason || new Error('仍有草稿或界面状态未能保存')
    }
    if (snapshotError) throw snapshotError
    if (librarySyncState.enabled && (full || written.length)) await refreshSyncStatus()
    const result = outcome(version, written)
    if (status.notice === status.error || (result.ok && written.length)) status.notice = ''
    status.error = null
    if (result.ok && written.length) status.lastSavedAt = Date.now()
    return result
  } catch (err) {
    const error = String(err?.message || '本机写入失败，请重试')
    if (generation === discardVersion) {
      status.error = error
      status.notice = error
      for (const [key, it] of flushing) {
        const newer = pending.get(key)
        pending.set(key, mergePending(it, newer))
      }
    }
    return { ...outcome(version, written, error), failed: true }
  } finally {
    flushing.clear()
    status.pending = pending.size
    status.saving = false
  }
}

export function notifySource(table, row, outlineSnapshot = false) {
  const data = { workId: row.workId || (table === 'works' ? row.id : null), table, id: row.id, origin: autosave.origin }
  if (outlineSnapshot) data.outlineSnapshot = true
  window.dispatchEvent(new CustomEvent('ai-source-changed', { detail: data }))
  window.native?.appBroadcast?.({ kind: 'ai-source-changed', data })
}

async function maybeSnapshot(row, force) {
  const key = row.id
  const content = row.content || ''
  const last = lastSnapshotContent.get(key)
  const changed = content !== last?.content || row.fmt !== last?.fmt
  const cooled = Date.now() - (lastSnapshotAt.get(key) || 0) > 5 * 60 * 1000
  if (!(force || (changed && cooled))) return
  try {
    await addRevision('chapter', key, content, row.fmt)
    failedSnapshots.delete(key)
    lastSnapshotAt.set(key, Date.now())
    lastSnapshotContent.set(key, { content, fmt: row.fmt })
  } catch (e) {
    failedSnapshots.set(key, { id: key, content, fmt: row.fmt })
    throw new Error('正文已存到本机，历史快照保存失败，请重试。' + (e.message || ''))
  }
}

export const autosave = {
  origin: crypto.randomUUID(),
  get composing() { return composing() },
  get state() {
    const status = ui().autosave
    if (status.saving || status.restoring) return 'saving'
    if (status.error || ui().snipPersistence?.writeError) return 'error'
    if (status.pending || ui().snipPersistence?.pending || composing()) return 'dirty'
    const { enabled, pending, conflicts, error } = librarySyncState
    return enabled && (pending || conflicts || error) ? 'local' : 'saved'
  },
  get conflicts() { return librarySyncState.enabled ? librarySyncState.conflicts : 0 },
  openConflicts() { window.dispatchEvent(new Event('library-conflicts-open')) },
  // 仅提供当前窗口的内存稿，另存副本既不清队列，也不能放行关闭。
  recoveryRows() {
    return [...new Map([...flushing, ...pending]).values()].map(({ table, row }) => ({ table, row }))
  },
  draftCopy(work) {
    if (composing()) throw new Error('请先完成输入法组字，再另存副本')
    const snapshots = [...failedSnapshots.values()].map(row => ({ table: 'revisions', row }))
    const rows = [...autosave.recoveryRows(), ...draftRecoveryRows(), ...snapshots]
    const chapter = work.activeChapter
    if (!rows.length && !chapter) throw new Error('当前窗口没有可另存的正文或待保存条目')
    return JSON.stringify({ title: work.work?.title, chapter, rows }, null, 2)
  },
  hasPending(table, id) { return pending.has(`${table}:${id}`) || flushing.has(`${table}:${id}`) },
  hasPendingOutline(workId) {
    for (const queue of [pending, flushing]) for (const { table, row } of queue.values()) {
      if ((table === 'olnodes' || table === 'olboard') && row.workId === workId) return true
    }
    return false
  },
  markOutlineBoard(change) {
    const { workId, board } = change
    this.mark('olboard', { id: workId, workId, board }, { boardChange: change })
  },
  restoreOutlineSnapshot(put, remove, change, before) {
    for (const row of put) this.mark('olnodes', row, {
      outlineHistory: 'put', outlineBefore: before ? before.get(row.id) ?? null : legacyOutlineBefore(row)
    })
    for (const row of remove) this.mark('olnodes', { ...row, deletedAt: Date.now() }, {
      outlineHistory: 'delete', outlineBefore: before?.get(row.id) ?? row
    })
    if (change) this.markOutlineBoard(change)
    void doFlush()
  },
  chapterRestored(row, snapshot) {
    editVersion++
    lastSnapshotAt.set(row.id, Date.now())
    lastSnapshotContent.set(row.id, { content: snapshot.content, fmt: snapshot.fmt })
    flushedChapterContent.set(row.id, row.content)
    markChapterStale(row.id)
    notifySource('chapters', row)
  },
  hooks: { beforePut: null },

  mark(table, row, opts = {}) {
    if (!row || !row.id) return
    editVersion++
    const key = `${table}:${row.id}`
    const prior = pending.get(key)
    const item = { table, row, forceSnapshot: !!opts.forceSnapshot, ...opts }
    if (table === 'olnodes' && prior?.outlineBefore === undefined && item.outlineBefore) {
      // 历史与 AI 回滚可能传入活动节点，不能让后续原地修改改变已登记的连线等嵌套值。
      item.outlineBefore = JSON.parse(JSON.stringify(item.outlineBefore))
    }
    pending.set(key, mergePending(prior, item))
    ui().autosave.pending = pending.size
    schedule()
  },

  // 原调用方可以继续按尽力保存使用（含不 await 的失焦/卸载路径）。
  flushAll() {
    clearTimeout(flushTimer)
    return doFlush(true)
  },

  isCurrent(result, preparingRestore = false) {
    const status = ui().autosave
    if (status.restoring && !preparingRestore) return false
    return result?.ok === true && result.version === editVersion && !pending.size && !flushing.size &&
      !failedSnapshots.size && (preparingRestore
        ? !status.saving && !status.error && !ui().snipPersistence?.writeError && !ui().snipPersistence?.pending && !composing()
        : ['saved', 'local'].includes(autosave.state))
  },

  async withChapterRestore(run) {
    const status = ui().autosave
    if (status.restoring) throw new Error('章节正在恢复，请稍候')
    status.restoring = true
    try {
      const result = await autosave.flushAll()
      if (!autosave.isCurrent(result, true)) throw new Error(result.error || '请先保存当前正文')
      return await run()
    } finally { status.restoring = false }
  },

  async flushStrict() {
    const result = await autosave.flushAll()
    if (!autosave.isCurrent(result)) throw new Error(result.error || '有新的修改尚未保存，请重试')
    return result
  },

  async saveNow() {
    const request = ++manualRequest
    const result = await autosave.flushAll()
    if (request !== manualRequest) return result
    if (!autosave.isCurrent(result)) {
      window.$msg?.error(result.error || '有新的修改尚未保存，请重试')
    } else {
      ui().autosave.notice = ''
      if (autosave.state === 'local') window.$msg?.info(SAVE_LABEL.local)
      else window.$msg?.success(SAVE_LABEL.saved)
    }
    return result
  },

  /** 丢弃全部待存脏行（不落盘）。用于「恢复备份」前：恢复语义以备份为准，
   *  队列里恢复前的旧状态若在恢复后落盘，会把备份内容覆盖回去（v1.0.22 修复）。 */
  discardPending() {
    clearTimeout(flushTimer)
    editVersion++
    discardVersion++
    pending.clear()
    lastOutlineRows.clear()
    failedSnapshots.clear()
    ui().autosave.notice = ''
    ui().autosave.error = null
    ui().autosave.pending = 0
    discardWritingPositions()
  }
}

// 目录、书签和搜索均直接写入 selChapterId。同步撤回尚未获准的切换，避免编辑器先销毁。
export function chapterSaveGuard(work, transfer) {
  let assigning = false
  let switching = false
  const select = id => {
    assigning = true
    try { work.selChapterId = id } finally { assigning = false }
  }
  return async (id, previous) => {
    if (assigning || !work.loaded || !work.work || !previous || id === previous) return
    if (!switching && !transfer && !composing() && !ui().autosave.saving && !autosave.hasPending('chapters', previous)) return
    const old = work.liveChapters.find(ch => ch.id === previous)
    if (!old) return
    const book = work.work.id
    select(previous)
    if (switching) return
    switching = true
    const navigation = beginReadingNavigation(ui(), work, id)
    try {
      if (composing()) throw new Error('请先完成输入法组字，再切换章节')
      const result = await autosave.flushStrict()
      if (work.work?.id !== book || work.selChapterId !== previous) return
      if (!autosave.isCurrent(result)) throw new Error('正文有新的修改，请重新切换章节')
      if (navigation?.cancelled) return
      if (transfer && id && !(await transfer(id))?.ok) throw new Error('未能移交编辑权，请检查其他窗口的保存状态')
      if (work.work?.id !== book || work.selChapterId !== previous) return
      select(id)
      work.selVolumeId = work.activeChapter?.volumeId || null
    } catch (error) {
      // 触发切换的调用方可能在 selChapterId 之后设置卷号。
      await Promise.resolve()
      if (work.work?.id === book && work.selChapterId === previous) work.selVolumeId = old.volumeId
      ui().autosave.notice = error.message
    } finally {
      // 已开始的移交必须先落定选中章和锁，再通过同一守卫返回原章。
      if (navigation?.exitMode) await nextTick()
      switching = false
      navigation?.finish()
    }
  }
}

// 只用于桌面人物与灵感独立窗。未取得新锁前，不能让详情组件看见目标条目。
export function panelSelectionGuard(work, field, transfer) {
  let assigning = false, moving = false
  const select = id => {
    assigning = true
    try { work[field] = id } finally { assigning = false }
  }
  return async (id, previous) => {
    if (assigning || !work.loaded || !work.work || id === previous || (!id && !moving)) return
    const book = work.work.id
    select(previous)
    if (moving) return
    moving = true
    try {
      if (!(await transfer(id))?.ok) throw new Error('未能移交编辑权，请先检查其他窗口的保存状态')
      if (work.work?.id === book) select(id)
    } catch (error) {
      ui().autosave.notice = error.message
    } finally { moving = false }
  }
}

// 关窗、安装更新与编辑权移交都要等本窗口明确确认。超时恢复后，旧请求不能再冻结窗口。
export function createSaveBarrier(saveWork, ready) {
  let heldSave
  const state = ui()
  return async (action, token, kind, workId, value) => {
    if (action === 'resume') {
      if (heldSave?.token === token) {
        const previous = heldSave
        heldSave = null
        document.body.inert = previous.inert
        if (kind === 'handoff') window.dispatchEvent(new CustomEvent('chapter-edit-handoff', { detail: { token, pending: false } }))
        if (previous.focus?.isConnected) previous.focus.focus({ preventScroll: true })
      }
      if (value) state.autosave.notice = state.autosave.error || state.autosave.notice || value
      return true
    }
    if (action === 'receive') {
      // 广播异步送达，不能用拆窗打开时缓存的章节覆盖刚由另一窗口提交的正文。
      const hold = heldSave
      if (kind !== 'handoff' || hold?.token !== token || saveWork.work?.id !== workId) return false
      const { table, id } = typeof value === 'string' ? { table: 'chapters', id: value } : value
      if (!['chapters', 'characters', 'snippets'].includes(table)) return false
      const { saved } = await trashRepo.readChanges(workId, { [table]: [id] })
      const latest = saved?.[table]?.[0]
      const rows = table === 'chapters' ? saveWork.liveChapters : saveWork[table]
      const target = rows.find(row => row.id === id)
      if (heldSave !== hold || !autosave.isCurrent(hold.result) || saveWork.work?.id !== workId ||
          !target || latest?.id !== id || latest.deletedAt) return false
      if (!canReceiveSearchTarget(saveWork, table, id, latest)) return false
      Object.assign(target, latest)
      if (table === 'chapters') saveWork.prevCounts.set(id, latest.wordCount || 0)
      return true
    }
    if (workId && saveWork.work?.id !== workId) return true
    if (!ready() || !window.__flushNow) {
      // 启动失败的错误页没有编辑器，仍允许用户关闭它。
      return state.dbError === true && !saveWork.loaded && ['saved', 'local'].includes(autosave.state)
    }
    if (action === 'verify') {
      return heldSave?.token === token && autosave.isCurrent(heldSave.result) &&
        !state.prefsSave.pending && !state.prefsSave.error
    }
    if (action !== 'prepare' || heldSave || document.body.inert) return false
    if (autosave.composing) {
      state.autosave.notice = '请先完成输入法组字，再重试'
      return false
    }
    const hold = { token, focus: document.activeElement, inert: document.body.inert }
    heldSave = hold
    // 先触发标题等输入框的 blur 提交，再锁定编辑器。
    hold.focus?.blur?.()
    document.body.inert = true
    try {
      await nextTick()
      if (heldSave !== hold || autosave.composing) return false
      if (kind === 'handoff') window.dispatchEvent(new CustomEvent('chapter-edit-handoff', { detail: { token, pending: true } }))
      hold.result = await (kind === 'handoff' ? window.__prepareForPanel() : window.__flushNow())
      if (heldSave !== hold || !await state.retryPrefs() || state.prefsSave.error) return false
      return heldSave === hold && autosave.isCurrent(hold.result)
    } catch (error) {
      if (heldSave === hold) state.autosave.notice = error.message
      return false
    }
  }
}

export function startAutosave() {
  if (started) return
  started = true
  setInterval(() => {
    if (pending.size) doFlush()
  }, 30000)
  window.addEventListener('blur', () => autosave.flushAll())
  window.addEventListener('pagehide', () => autosave.flushAll())
  // compositionend 后的最终 input 仍可能在同一轮事件中到达。
  let endComposition
  window.addEventListener('compositionstart', () => {
    clearTimeout(endComposition)
    ui().autosave.composing = true
    editVersion++
  }, true)
  window.addEventListener('compositionend', () => {
    endComposition = setTimeout(() => {
      ui().autosave.composing = false
      if (pending.size) schedule()
    }, 0)
  }, true)
  window.__flushNow = () => autosave.flushStrict()
  window.__prepareForPanel = () => autosave.flushStrict()
}

/** 工作打开时装配码字统计钩子（prevCounts: Map<chapterId, 字数>） */
export function installWordLogHook(prevCounts) {
  autosave.hooks.beforePut = async (table, row) => {
    if (table !== 'chapters') return
    const prev = prevCounts.get(row.id)
    if (prev == null) return
    const delta = (row.wordCount || 0) - prev
    if (delta !== 0) {
      await addWordLog(row.workId, row.id, delta)
      prevCounts.set(row.id, row.wordCount || 0)
    }
  }
}
