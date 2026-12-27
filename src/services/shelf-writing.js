import { catalog } from './recycle-core.js'
import { resolveWritingChapter } from './writing-position-core.js'

// 目录、阅读和导出都按卷序、卷内序、未分卷排列。进度只保留当前书的摘要。
export function shelfProgress(workId, bundle, position) {
  const chapter = resolveWritingChapter(bundle, position)
  const { groups } = catalog(bundle)
  const rows = [...groups.values()].flat()
  return {
    workId,
    firstChapter: chapter && { id: chapter.id, workId, title: chapter.title },
    chapterCount: rows.length,
    chapterRank: chapter ? rows.indexOf(chapter) + 1 : 0
  }
}

export function shelfWritingAction(workId, progress) {
  if (workId && progress?.workId === workId) {
    if (progress.progressFailed) return { intent: 'retry', label: '重新读取章节', title: '章节读取失败' }
    if (progress.chapterCount === 0) return { intent: 'start', label: '开始第一章', title: '尚未开始第一章' }
    if (progress.chapterCount > 0 && progress.firstChapter?.workId === workId) {
      return { intent: 'resume', label: '继续写作', title: progress.firstChapter.title?.trim() || '未命名章节' }
    }
  }
  return { intent: null, label: '正在读取…', title: '正在读取章节…' }
}

// 新建、打开及转场共用一把锁。在第一个 await 前占用，失败后允许原操作重试。
export async function runShelfAction(busy, action) {
  if (busy.value) return
  busy.value = true
  try {
    return await action()
  } finally {
    busy.value = false
  }
}

export async function openShelfBook(work, workId, intent = 'browse') {
  // 让 open 自行读取最新的选区和滚动位置，显式传入章 ID 会跳过位置恢复。
  await work.open(workId)
  if (work.work?.id !== workId || work.work.deletedAt) throw new Error('作品已不可用')
  if (intent === 'browse') return null
  // 书架上的统计可能已经过期。只允许明确的「开始」操作在加载后的空书中建章。
  if (intent === 'start' && !work.liveChapters.length) {
    // 未勾选默认第一卷时沿用目录的「未分卷」，不隐式补卷。
    try {
      await work.addChapter(work.liveVolumes[0]?.id ?? 'orphans', '第一章')
    } catch (error) {
      // open 已进入工作台。仅在本书仍为空时走正常的关闭流程，回书架重试。
      if (work.work?.id === workId && !work.liveChapters.length) await work.closeWork()
      throw error
    }
  }
  return work.activeChapter?.id ?? null
}

// 仅允许本次写作请求聚焦可见正文，保留编辑器自行恢复的选区和滚动位置。
export function focusShelfEditor(work, workId, chapterId, editor) {
  if (!chapterId || work.work?.id !== workId || work.tab !== 'chapters' ||
      work.activeChapter?.id !== chapterId || !editor || editor.isDestroyed || !editor.isEditable) return
  const dom = editor.view.dom
  const doc = dom.ownerDocument
  if (dom.isConnected && doc.activeElement === doc.body && dom.getClientRects().length) editor.view.focus()
}

export function shelfShortcut(event, blocked) {
  if (blocked || event.target !== event.currentTarget || event.defaultPrevented ||
      event.isComposing || event.keyCode === 229 || event.altKey || event.metaKey ||
      event.ctrlKey || event.shiftKey) return null
  if (event.repeat && event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return null
  return ['ArrowLeft', 'ArrowRight', 'Enter', '/'].includes(event.key) ? event.key : null
}
