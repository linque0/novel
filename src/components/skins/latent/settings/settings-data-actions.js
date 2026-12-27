/* 数据页（备份 / 恢复 / 回收站 / 写作概览）的动作编排。
 *
 * 与 Vue 无关：纯函数（文件名、时间文案、备份校验、摘要口径）和有副作用的动作分开，
 * 副作用集中在 deps 里，单测与打桩替换这一处即可，不必为了验一行文案去开真浏览器。
 *
 * 数据口径：数据页写的是「此设备上的内容」，所以一律读全库（不看当前是否打开作品）；
 * 设定在 v3 之后是 mubu 节点树，回收站里旧库残留的 lore 行也一起算，迁移前后都不漏。
 */
import { db } from '../../../../db/database.js'
import { trashRepo, recordBackupTime } from '../../../../db/repo.js'
import { decodeBackup } from '../../../../db/backup-format.js'
import { backupAfterSave, preflightBackup, restoreBackup } from '../../../../services/exporter.js'
import { pickFiles, saveTextFile } from '../../../../services/fileio.js'
import { readRestoreSnapshot } from '../../../../services/restore-protection.js'
import { summarizeLibrary } from './settings-summary.js'

export const BACKUP_PREFIX = '空想书典-完整备份-'
export { readRestoreSnapshot }
export { COUNT_LABELS, SNAPSHOT_TTL_MS, parseBackupText } from '../../../../services/restore-protection.js'

export const TRASH_KINDS = [
  { kind: 'works', label: '作品', table: 'works' },
  { kind: 'volumes', label: '分卷', table: 'volumes' },
  { kind: 'chapters', label: '正文', table: 'chapters' },
  { kind: 'characters', label: '人物', table: 'characters' },
  { kind: 'lore', label: '设定', table: 'mubu' },
  { kind: 'snippets', label: '灵感', table: 'snippets' }
]

export const kindLabel = (kind) => TRASH_KINDS.find((item) => item.kind === kind)?.label || '条目'

const deps = {
  exportBackupJson: backupAfterSave,
  restoreBackup,
  saveTextFile,
  pickFiles,
  preflightBackup,
  recordBackupTime
}

/* 测试接缝：只在单测/冒烟里整体替换副作用，界面层永远走真实实现 */
export function setDataActionDeps(patch = {}) {
  Object.assign(deps, patch)
}
export function getDataActionDeps() {
  return { ...deps }
}

export class DataActionError extends Error {
  constructor(message, code = '') {
    super(message)
    this.name = 'DataActionError'
    this.code = code
  }
}

/* ---------- 纯函数 ---------- */

/* 备份文件名只用上海时区的日期，和总稿 app.mjs:20 的 filenameDate 一致 */
export function buildBackupFilename(now = new Date()) {
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  return `${BACKUP_PREFIX}${date}.json`
}

/* 时间文案：数值时间戳与 ISO 字符串都认（回收站里两种历史数据都存在）；
   认不出就返回空串，由调用方决定是「尚未创建备份」还是干脆不写。 */
export function formatStamp(value) {
  const ms = typeof value === 'number' ? value : Number.isFinite(Date.parse(value)) ? Date.parse(value) : Number(value)
  if (!Number.isFinite(ms) || ms <= 0) return ''
  return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms))
}

export function formatBackupTime(value) {
  return formatStamp(value) || '尚未创建备份'
}

export function formatCount(value) {
  return Number(value || 0).toLocaleString('zh-CN')
}

const liveRows = (rows) => (Array.isArray(rows) ? rows.filter((row) => !row.deletedAt) : [])

export function trashRowName(kind, row) {
  if (kind === 'works' || kind === 'volumes') return String(row.title || '未命名')
  if (kind === 'chapters') return String(row.title || '未命名章节')
  if (kind === 'characters') return String(row.name || '未命名人物')
  if (kind === 'lore') return String(row.text || '（空）').slice(0, 24)
  return String(row.content || '未命名灵感').slice(0, 24)
}

/* ---------- 有副作用的动作 ---------- */

/* 生成完整备份：文件名与「最近一次备份」时间戳都由这里定，备份文件已落盘才记时间 */
export async function createBackup(now = new Date()) {
  const filename = buildBackupFilename(now)
  const json = await deps.exportBackupJson()
  const saved = await deps.saveTextFile(filename, json)
  if (saved?.canceled) return { canceled: true, at: 0, filename }
  const at = Date.now()
  try {
    await deps.recordBackupTime(at)
  } catch {
    /* 文件已经生成，一行配置写失败不回滚整件事 */
  }
  return { canceled: false, at, filename }
}

export async function pickBackupCandidate() {
  const files = await deps.pickFiles(['json'])
  if (!files?.length) return null
  if (files.length !== 1) throw new DataActionError('一次请选择一份备份。')
  return deps.preflightBackup(files[0].data)
}

export async function previewUndo() {
  const snapshot = readRestoreSnapshot()
  if (!snapshot) throw new DataActionError('恢复前副本已过期或损坏。')
  return deps.preflightBackup(snapshot.json, snapshot.target)
}

/* 浏览器只能确认下载已触发，须由作者重新选取刚保存的文件做全量比对。 */
export async function downloadRestoreCopy(json) {
  const result = await deps.saveTextFile('空想书典-恢复前副本-' + Date.now() + '.json', json)
  if (!result || result.canceled) throw new DataActionError('副本下载已取消。')
}

export async function verifyRestoreCopy(json) {
  const files = await deps.pickFiles(['json'])
  return files?.length === 1 && decodeBackup(files[0].data) === json
}

export function applyBackupJson(candidate, saveCopy) {
  return deps.restoreBackup(candidate.text, { target: candidate.target, saveCopy })
}

/* ---------- 全库读数 ---------- */

const toArraySafe = (table, workId) => {
  if (workId) return db.table(table).where('workId').equals(workId).toArray().catch(() => db.table(table).toArray())
  return db.table(table).toArray()
}

/* 数据页右栏与「写作概览」共用一份读数：六项摘要 + 回收站条目 */
export async function loadLibrarySummary() {
  const library = await trashRepo.library()
  return { ...summarizeLibrary(library), trashCount: library.trash.length }
}

export async function loadTrash() {
  const rows = await trashRepo.library(true)
  const counts = { all: rows.length }
  for (const { kind } of TRASH_KINDS) counts[kind] = rows.filter(row => row.kind === kind).length
  return { rows, counts }
}

// 只传标识与批次，写入时由仓储重新读取目标作品，避免跨作品复用当前窗口里的旧行。
export function restoreTrashRow(work, row, review) {
  return work.restoreItem(row.table, row.raw, review)
}

export function purgeTrashRow(work, row) {
  if (row.blocked || !row.canPurge) throw new DataActionError('该条目不能直接彻底删除。')
  return work.purgeItem(row.table, { ...row.raw, childCount: row.childCount })
}

/* ---------- 导出 ---------- */

export async function loadExportWorks() {
  const works = liveRows(await db.works.toArray())
  return works.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
}

export async function loadWorkChapters(workId) {
  if (!workId) return { volumes: [], chapters: [] }
  const [volumes, chapters] = await Promise.all([toArraySafe('volumes', workId), toArraySafe('chapters', workId)])
  return {
    volumes: liveRows(volumes),
    chapters: liveRows(chapters).sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
  }
}
