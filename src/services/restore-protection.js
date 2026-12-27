import { backupCounts, decodeBackup, parseBackup } from '../db/backup-format.js'

export const RESTORE_SNAPSHOT_KEY = 'novelstudio:settings:restoreSnapshot'
export const SNAPSHOT_MAX_BYTES = 4 * 1024 * 1024
export const SNAPSHOT_TTL_MS = 10 * 60 * 1000
export const COUNT_LABELS = {
  works: '作品', volumes: '分卷', chapters: '章节', revisions: '章节历史', characters: '人物',
  lore: '设定', snippets: '灵感', annotations: '批注', assets: '附件', links: '附件关联',
  volumeRecords: '分卷恢复记录', snippetDrafts: '灵感草稿', characterDrafts: '人物草稿', draftAssets: '草稿附件'
}
const tableLabels = {
  ...COUNT_LABELS, mubu: '设定树', lorelinks: '设定关联', bookmarks: '书签', olnodes: '大纲树',
  aisum: '摘要', aikb: '知识卡', aikbmeta: '知识来源', airuns: '任务和草稿', aidecisions: '作者决策',
  aistyle: '风格', aikbvec: '向量', aipresets: '预设', aipresetstate: '预设状态'
}

export function parseBackupText(text) {
  const dump = parseBackup(text)
  return {
    text, version: dump.version, createdAt: dump.exportedAt, library: backupCounts(dump),
    missing: dump.missing.map(name => tableLabels[name] || name)
  }
}

export function requireTarget(target, expected) {
  if (typeof target !== 'string' || !target.trim() || (expected !== undefined && expected !== target)) {
    throw new Error('无法确认目标作品库，或位置已改变。请重新检查备份。')
  }
  return target
}

export async function previewRestore(input, readTarget, readCounts, expected) {
  const candidate = parseBackupText(decodeBackup(input))
  const target = requireTarget(await readTarget(), expected)
  const current = await readCounts()
  return { ...candidate, current, target }
}

function sessionStore() {
  try { return window.sessionStorage } catch { return null }
}

export function clearRestoreSnapshot(storage = sessionStore()) {
  try { storage?.removeItem(RESTORE_SNAPSHOT_KEY) } catch { /* 私密浏览模式 */ }
}

export function readRestoreSnapshot(storage = sessionStore(), now = Date.now()) {
  try {
    const raw = storage?.getItem(RESTORE_SNAPSHOT_KEY)
    if (!raw) return null
    const copy = JSON.parse(raw)
    if (!Number.isFinite(copy.at) || copy.at > now || now - copy.at > SNAPSHOT_TTL_MS ||
        !copy.target || typeof copy.json !== 'string') throw new Error()
    parseBackup(copy.json)
    return copy
  } catch {
    clearRestoreSnapshot(storage)
    return null
  }
}

/* 暂存失败、用户取消或事务回滚时，不能将一次未发生的恢复显示为可撤销。 */
export async function protectRestore(json, target, saveCopy, storage = sessionStore()) {
  requireTarget(target)
  parseBackup(json)
  const bytes = new TextEncoder().encode(json).byteLength
  if (storage && bytes <= SNAPSHOT_MAX_BYTES) {
    let previous
    const rollback = () => {
      if (previous == null) clearRestoreSnapshot(storage)
      else storage.setItem(RESTORE_SNAPSHOT_KEY, previous)
    }
    try {
      previous = storage.getItem(RESTORE_SNAPSHOT_KEY)
      const raw = JSON.stringify({ at: Date.now(), json, target })
      storage.setItem(RESTORE_SNAPSHOT_KEY, raw)
      if (storage.getItem(RESTORE_SNAPSHOT_KEY) !== raw) throw new Error()
      return { rollback, commit() {} }
    } catch {
      if (previous !== undefined) {
        try { rollback() } catch { clearRestoreSnapshot(storage) }
      }
    }
  }
  if (typeof saveCopy !== 'function' || await saveCopy(json) !== true) throw new Error('未能验证恢复前副本，已取消恢复。')
  return { rollback() {}, commit: () => clearRestoreSnapshot(storage) }
}

/* prepare 成功后，替换之前的任何失败都走 finish(false)。替换事务已经提交时，
   即便同步收尾失败也不能再按取消处理，更不能删除可供退回的副本。 */
export async function restoreProtected(candidate, { windows, readTarget, capture, protect, replace }) {
  parseBackup(candidate.text)
  const target = requireTarget(candidate.target)
  requireTarget(await readTarget(), target)
  const token = await windows.prepare(target)
  if (!token) throw new Error('窗口未确认保存，已取消恢复。')
  let committed = false
  let copy
  try {
    const snapshot = await capture()
    copy = await protect(snapshot.json, target, token)
    if (!copy || await windows.check(token) !== true) throw new Error('未收到完整的保存确认，已取消恢复。')
    requireTarget(await readTarget(), target)
    if (await replace(candidate.text, snapshot) !== true) throw new Error('未能确认恢复结果。')
    committed = true
  } finally {
    try {
      if (committed) copy.commit()
      else copy?.rollback()
    } finally {
      try {
        await windows.finish(token, committed)
      } catch (error) {
        const state = committed ? '作品已替换，恢复前副本已保留。请勿重复恢复。' : '恢复未完成。'
        throw new Error(state + '窗口同步收尾失败，请检查保存状态。' + error.message)
      }
    }
  }
}
