import { resolveReference } from './global-search.js'
import { beginSearchHandoff } from './search-handoff.js'
import { visibleNotes } from '../components/skins/latent/snippets/snippet-model.js'

const selectionFields = { chapter: 'selChapterId', character: 'selCharacterId', snippet: 'selSnippetId' }

export function unavailableReason(target, panel, locked) {
  if (!target) return '目标已删除或命中内容已变化，请重新搜索。'
  if (target.readOnly) return '旧版大纲仅供查阅。'
  const type = target.kind === 'chapter' ? 'chapter' : target.type
  if (panel && panel !== type) return '此独立窗口仅可旁查该资料，请回主窗口编辑。'
  if (locked?.(type, selectionFields[target.kind] ? target.id : '') ||
      (target.kind === 'olnode' && locked?.(type, target.id))) return '目标正在其他窗口编辑，请到该窗口继续。'
  return ''
}

// 守卫会在 setter 内同步撤回选择，保存或移锁完成后再赋值。只接受最终确认的目标。
function waitForSelection(work, ui, field, id, previous, active, watch, handoff) {
  return new Promise(resolve => {
    const notice = ui.autosave.notice
    function finish(ok) {
      stop()
      clearTimeout(timer)
      resolve(ok)
    }
    const stop = watch(() => [active(), work[field], ui.autosave.notice], ([valid, selected, message]) => {
      if (!valid || (selected !== previous && selected !== id)) finish(false)
      else if (selected === id) finish(true)
      else if (message && message !== notice) finish(false)
    }, { flush: 'post' })
    // 相同的失败提示可能不触发 watcher。超时只释放本次等待，不改写守卫的选择或错误。
    const timer = setTimeout(() => finish(false), 35000)
    if (handoff) {
      handoff.onRejected = () => finish(false)
      if (handoff.rejected) finish(false)
    }
  })
}

// 首次进入设定时工作区会异步恢复偏好，恢复后也要使用同一个阅读位置。
export function enterLoreReader(ui, id, path) {
  ui.navigateLore({
    view: 'detail', rootId: id, rootPath: path.map(n => n.id),
    activeId: id, selectedId: id, scope: 'set', query: ''
  })
}

export async function openReference(work, ui, target, {
  autosave, watch, nextTick, panel, locked, notify, isCurrent = () => true, reader = false
}) {
  const owner = work.work, source = work.tab, chapter = work.selChapterId
  const active = () => isCurrent() && work.work === owner && work.tab === source &&
    (target.kind === 'chapter' || work.selChapterId === chapter)
  const reject = reason => {
    if (active()) notify(reason)
    return false
  }
  if (!active()) return false
  const first = resolveReference(work, target)
  const unavailable = unavailableReason(first, panel, locked)
  if (unavailable) return reject(unavailable)
  const { kind, id, type, workId } = first
  // 等待过程中旧纲可能被迁移。只允许原来交接的对象继续打开。
  const refresh = () => {
    const result = resolveReference(work, target)
    return result?.kind === kind && result.id === id ? result : null
  }
  let current = first
  const field = selectionFields[kind], previous = field && work[field]
  try {
    if (autosave.composing) return reject('请先完成输入法组字，再切换。')
    if (kind === 'snippet' && ui.skin === 'dsh') {
      await ui.loadSnipState(workId)
      if (!active() || work[field] !== previous || ui.snipStateWorkId !== workId) return false
      if (ui.snipPersistence.readError) return reject('灵感面板读取失败，请重试。')
      current = refresh()
    }
    const pendingChapter = source === 'chapters' && autosave.hasPending('chapters', chapter)
    const outlineId = source === 'chapters' ? work.olnodeByRef?.(chapter)?.id : work.selOlnodeId
    const pendingOutline = (source === 'outline' || source === 'chapters') &&
      ((source === 'outline' && ui.autosave.error) || (outlineId && autosave.hasPending('olnodes', outlineId)))
    if (ui.autosave.saving || pendingChapter || pendingOutline || source === 'characters' || source === 'snippets') {
      const saved = await autosave.flushStrict()
      if (!active() || work.selChapterId !== chapter) return false
      if (source === 'outline' && work.selOlnodeId !== outlineId) return false
      if (!autosave.isCurrent(saved)) return reject('有新的修改，请重新切换。')
      current = refresh()
    }
  } catch (error) {
    return reject(error.message || '保存或加载失败，请重试。')
  }

  if (!active() || work.selChapterId !== chapter || (field && work[field] !== previous)) return false
  const reason = unavailableReason(current, panel, locked)
  if (reason) return reject(reason)
  if (field && id !== previous) {
    // receive 必须在主进程换锁前拒绝失效命中。先登记，再触发同步撤回选择的守卫。
    const handoff = panel ? beginSearchHandoff(current, () => active() && work[field] === previous) : null
    if (panel && !handoff) return reject('正在等待上一次移交完成。')
    try {
      work[field] = id
      if (work[field] !== id) {
        // 旁查提前关闭仍需保留登记，让稍后的 receive 能够拒绝已取消的请求。
        const waiting = handoff ? () => work.work === owner : active
        const accepted = await waitForSelection(work, ui, field, id, previous, waiting, watch, handoff)
        if (handoff?.rejected) return reject('目标内容已变化，未切换编辑位置。请返回后重新查找。')
        if (!accepted || !active() || work[field] !== id) return false
        current = refresh()
        const afterTransfer = unavailableReason(current, panel, locked)
        if (afterTransfer) return reject(afterTransfer)
      }
    } finally {
      handoff?.release()
    }
  }

  work.tab = type
  const stillHere = () => work.work === owner && work.tab === type
  if (kind === 'chapter') {
    work.selVolumeId = current.volumeId ?? null
    if (current.matchIndex != null) {
      ui.openChapterSearchHit({
        chapterId: id, query: current.query, terms: current.terms,
        includeAliases: current.includeAliases, matchIndex: current.matchIndex
      })
    } else if (ui.chapterSearch.active) ui.clearChapterSearch()
  } else if (kind === 'olnode' && reader && ui.skin === 'dsh') {
    // 从阅读侧栏打开大纲时保留画布相机、展开层级和定位信号。
    work.outlineView = 'text'
    work.selOlnodeId = id
  } else if (kind === 'olnode') {
    work.outlineView = 'canvas'
    work.selOlnodeId = id
    // 只展开画布路径，不更改大纲内容的 fold 或编辑历史。画布挂载后再触发 revealNode。
    work.canvasPrefs.expanded = [...new Set([...(work.canvasPrefs.expanded || []), ...current.parentIds])]
    nextTick(() => {
      if (stillHere() && work.selOlnodeId === id &&
          work.olnodes.some(n => n.workId === workId && n.id === id && !n.deletedAt)) work.canvasFocusTick++
    })
  } else if (kind === 'mubu') {
    const path = work.mubuPath(id)
    work.setMubuSet(path[0]?.id)
    ui.loreDetailId = null
    ui.mubuSelectedId = id
    if (ui.skin === 'dsh' && reader) enterLoreReader(ui, id, path)
    else if (ui.skin === 'dsh') ui.focusLoreNode(id, path)
    else {
      ui.mubuQuery = ''
      for (const ancestor of path.slice(0, -1)) if (ancestor.fold) work.mubuToggleFold(ancestor.id)
      nextTick(() => {
        if (stillHere() && ui.mubuSelectedId === id && path.length > 1) ui.loreFocusId = id
      })
    }
  } else if (kind === 'character' && work.charView === 'graph') {
    work.charFocusId = id
    work.charFocusTick++
  } else if (kind === 'snippet' && ui.skin === 'dsh') {
    // 灵感面板挂载会恢复上次选卡。只在旧筛选遮住目标时清除筛选，保留排序和草稿。
    const hidden = !visibleNotes([current.note], ui.captureSnipState()).length
    ui.saveSnipState({ selected: id, ...(hidden ? { filter: 'all', tag: '', query: '' } : {}) }, workId)
  }
  ui.searchOpen = false
  return true
}
