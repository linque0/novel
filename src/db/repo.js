import Dexie from 'dexie'
import { memoryJob } from '../services/ai/memory-queue-core.js'
import { createBackupRepository } from './backup-repo.js'
import { readOutlineBundle } from './outline-board.js'
import { createShelfTotals } from './shelf-totals.js'
import { createLoreGraphRepository } from './lore-graph.js'
import { saveReaderOriginals } from './reader-image-repo.js'
import { db, uid, now, todayStr } from './database'
import { createTrashRepository } from './trash-repo.js'
import { catalog } from '../services/recycle-core.js'
import { revisionBody, revisionFormat } from '../services/chapter-history.js'
import { htmlToMd, htmlToPlain } from '../services/importers'
import { readWritingPosition } from '../services/writing-position.js'
import { resolveWritingChapter } from '../services/writing-position-core.js'
import { starterLoreEntries } from '../services/lore-entries.js'
/* 写作统计的纯计算口径（隐现皮肤用；旧皮肤 StatsModal 不受影响） */
import { STATS_TABLES, buildWritingStats, statsDates } from '../services/writing-stats-core.js'

export const trashRepo = createTrashRepository(db, uid, now)

/**
 * Repository 层：所有 Dexie 访问集中在此。
 * 后续迁移到 SQLite（Electron 主进程）时只需替换本模块实现，stores 无需改动。
 */

/** 一次加载作品全部编辑实体、资产元信息（不含二进制 blob）与大纲画布节点。 */
export async function loadWorkBundle(workId, { forOpen = false } = {}) {
  const [
    works, volumes, chapters, outlines, characters, relations,
    lorecats, lore, snippets, assetRows, links, mubu, annotations, lorelinks
  ] = await Promise.all([
    db.works.get(workId),
    db.volumes.where('workId').equals(workId).toArray(),
    db.chapters.where('workId').equals(workId).toArray(),
    db.outlines.where('workId').equals(workId).toArray(),
    db.characters.where('workId').equals(workId).toArray(),
    db.relations.where('workId').equals(workId).toArray(),
    db.lorecats.where('workId').equals(workId).toArray(),
    db.lore.where('workId').equals(workId).toArray(),
    db.snippets.where('workId').equals(workId).toArray(),
    db.assets.where('workId').equals(workId).toArray(),
    // 旧稿可能只有插图关联，附件尚未恢复。关联必须仍能列出和单独解除。
    db.links.toArray(),
    forOpen ? undefined : db.mubu.where('workId').equals(workId).toArray(),
    forOpen ? undefined : db.annotations.where('workId').equals(workId).toArray(),
    db.lorelinks.where('workId').equals(workId).toArray()
  ])
  // 资产只保留元信息，blob 按需读取，避免大图全部驻留内存
  const assets = assetRows.map(({ blob, ...meta }) => meta)
  // 仅在打开流程跳过马上会被迁移后快照替换的读取。其他消费者仍获取完整作品包。
  const outline = forOpen ? null : await readOutlineBundle(workId)
  return { work: works, volumes, chapters, outlines, characters, relations, lorecats, lore, snippets, assets, links, mubu, annotations, lorelinks, ...outline }
}

export const loreGraphRepo = createLoreGraphRepository(db)
const shelfTotals = createShelfTotals(db)
if (import.meta.hot) import.meta.hot.dispose(() => shelfTotals.dispose())

export async function listWorks() {
  const rows = await db.works.orderBy('updatedAt').reverse().toArray()
  return shelfTotals.list(rows.filter(w => !w.deletedAt))
}

/** Resume cards must show the same live chapter that opening the work selects. */
export async function resumeChapterOf(workId) {
  const [chapters,volumes,position] = await Promise.all([
    db.chapters.where('workId').equals(workId).toArray(),
    db.volumes.where('workId').equals(workId).toArray(),
    readWritingPosition(workId)
  ])
  return resolveWritingChapter({chapters,volumes},position)
}

export async function createWorkRow(payload) {
  const workId = uid()
  const t = now()
  const work = {
    id: workId,
    title: payload.title,
    author: payload.author || '',
    genre: payload.genre || '其他',
    intro: payload.intro || '',
    status: payload.status || '构思',
    kind: payload.kind || 'novel', // 封面款式（色带书封六选一，缺省虚构·克莱因蓝）
    createdAt: t,
    updatedAt: t,
    deletedAt: null
  }
  await db.works.add(work)
  await db.appconfig.put({ key: 'olcanvas:' + workId, value: { snap: true, density: 'detail', edgeStyle: 'ortho', edgeWidth: 1.8, arrowSize: 1 } })
  await db.outlines.add({ id: uid(), workId, level: 'master', refId: workId, content: '', updatedAt: t })
  return work
}

export async function seedWorkDefaults(workId, { withVolume = true, freeLoreEntries = false } = {}) {
  const t = now()
  if (withVolume) {
    const volId = uid()
    await db.volumes.add({ id: volId, workId, title: '第一卷', sortOrder: 0, createdAt: t, updatedAt: t, deletedAt: null })
  }
  if (freeLoreEntries) {
    await db.mubu.bulkAdd(starterLoreEntries(workId, uid, t))
    return
  }
  const defaults = ['地点', '势力', '物品', '体系', '大事记']
  await db.lorecats.bulkAdd(
    defaults.map((name, i) => ({ id: uid(), workId, name, sortOrder: i }))
  )
}

export async function putRow(table, row, opts = {}) {
  row.updatedAt = now()
  if(table === 'chapters' && opts.memoryIntent) {
    const job=memoryJob(row,opts.memoryIntent)
    await db.transaction('rw',db.chapters,db.airuns,async()=>{
      await db.chapters.put(JSON.parse(JSON.stringify(row)))
      if(!await db.airuns.get(job.id))await db.airuns.put(job)
    })
    return {...row,memoryJobId:job.id}
  }
  await db.table(table).put(JSON.parse(JSON.stringify(row)))
  return row
}

export async function softDeleteRow(table, row) {
  row.deletedAt = now()
  row.updatedAt = row.deletedAt
  await db.table(table).put(JSON.parse(JSON.stringify(row)))
  return row
}

export async function restoreRow(table, row) {
  row.deletedAt = null
  row.updatedAt = now()
  await db.table(table).put(JSON.parse(JSON.stringify(row)))
  return row
}

export async function purgeRow(table, row) {
  await db.table(table).delete(row.id)
}

export async function addWordLog(workId, chapterId, delta) {
  if (!delta) return
  await db.wordlog.add({ id: uid(), workId, chapterId, date: todayStr(), delta, createdAt: now() })
}

export async function getWordLogs(workId) {
  return workId ? db.wordlog.where('workId').equals(workId).toArray() : db.wordlog.toArray()
}

/* ---------- 写作统计（隐现皮肤）：一次只读事务，按作品范围取数 ----------
 * 概览不加载历史正文——只取 revisions 的元信息（id/归属/时间），
 * 点开某个版本明细时才用 readWritingStatsRevision 二次校验归属并读 content。
 * 历史日志最多回看 90 个本地日期，与 buildWritingStats 的口径一致。 */
export async function readWritingStats(workId, days = 30) {
  const today = todayStr()
  const start = statsDates(today, 90)[0]
  const source = await db.transaction('r', [...STATS_TABLES.map((name) => db.table(name)), db.revisions], async () => {
    const works = (await db.works.toArray()).filter((w) => !w.deletedAt)
    const selected = works.filter((w) => workId == null || w.id === workId).map((w) => w.id)
    const tables = STATS_TABLES.filter((name) => !['works', 'wordlog'].includes(name))
    const rows = await Promise.all(
      tables.map((name) => (selected.length ? db.table(name).where('workId').anyOf(selected).toArray() : []))
    )
    const workIds = new Set(selected)
    const wordlog = selected.length
      ? await db.wordlog.where('date').between(start, today, true, true).filter((row) => workIds.has(row.workId)).toArray()
      : []
    const data = Object.fromEntries(tables.map((name, i) => [name, rows[i]]))
    /* 版本只取归属与时间，不取 content */
    const chapterOwners = new Map((data.chapters || []).filter((c) => !c.deletedAt).map((c) => [c.id, c.workId]))
    const revisions = []
    await db.revisions.where('createdAt').aboveOrEqual(new Date(start + 'T00:00:00').getTime()).each((r) => {
      if (r.entityType === 'chapter' && chapterOwners.has(r.entityId)) {
        revisions.push({ id: r.id, entityType: r.entityType, entityId: r.entityId, workId: chapterOwners.get(r.entityId), createdAt: r.createdAt })
      }
    })
    return { works, wordlog, revisions, ...data }
  })
  return {
    choices: source.works.map((w) => ({ id: w.id, label: w.title || '未命名作品' })),
    stats: buildWritingStats(source, { workId, days, today })
  }
}

/** 版本明细：展开时才读正文；再校验一次作品与章节归属，防止跨作品读到别人的历史 */
export async function readWritingStatsRevision(id, workId, chapterId) {
  return db.transaction('r', db.chapters, db.revisions, async () => {
    const chapter = await db.chapters.get(chapterId)
    const revision = await db.revisions.get(id)
    if (
      !chapter || chapter.deletedAt || chapter.workId !== workId ||
      !revision || revision.entityType !== 'chapter' || revision.entityId !== chapterId
    ) {
      throw new Error('此版本已不存在或不属于当前章节')
    }
    return {
      id: revision.id,
      createdAt: revision.createdAt,
      content: revision.content || '',
      fmt: ['html', 'text'].includes(revision.fmt) ? revision.fmt : null
    }
  })
}

/* ---- 版本快照 ---- */

async function appendRevision(entityType, entityId, content, fmt, beforeRestore = false) {
  const previous = await listRevisions(entityType, entityId)
  const snapshot = {
    id: uid(), entityType, entityId, content, fmt: revisionFormat({ content, fmt }),
    createdAt: Math.max(now(), (previous[0]?.createdAt || 0) + 1),
    ...(beforeRestore ? { beforeRestore: true } : {})
  }
  await db.revisions.add(snapshot)
  if (previous.length >= 30) await db.revisions.bulkDelete(previous.slice(29).map(r => r.id))
  return snapshot
}

export function addRevision(entityType, entityId, content, fmt) {
  return db.transaction('rw', db.revisions, () => appendRevision(entityType, entityId, content, fmt))
}

// 只替换正文。快照、历史裁剪、正文和字数流水一同提交，失败时整笔回滚。
export function restoreChapterRevision(expected, revisionId, assertCurrent) {
  const { id, workId, content, fmt } = expected
  return db.transaction('rw', db.chapters, db.revisions, db.wordlog, async () => {
    const current = await db.chapters.get(id)
    const revision = await db.revisions.get(revisionId)
    if (!current || current.deletedAt || current.workId !== workId ||
        !revision || revision.entityType !== 'chapter' || revision.entityId !== id) {
      throw new Error('此版本已不存在或不属于当前章节')
    }
    if (current.content !== content || current.fmt !== fmt) {
      throw new Error('章节内容已变化，请重新打开章节后再试')
    }
    const body = revisionBody(revision)
    const snapshot = await appendRevision('chapter', id, content, fmt, true)
    const restored = { ...current, ...body, updatedAt: now() }
    await db.chapters.put(restored)
    await addWordLog(workId, id, body.wordCount - revisionBody(current).wordCount)
    assertCurrent()
    return { ...body, updatedAt: restored.updatedAt, snapshot }
  })
}

export async function listRevisions(entityType, entityId) {
  const rows = await db.revisions.where('[entityType+entityId]').equals([entityType, entityId]).toArray()
  return rows.sort((a, b) => b.createdAt - a.createdAt)
}

/* ---- 资产 ---- */

export function storeReaderOriginals(workId, files, isCurrent) {
  return saveReaderOriginals(db, workId, files, isCurrent)
}

export async function addAssetRow(workId, name, mime, blob, id = uid()) {
  const row = { id, workId, name, mime, size: blob.size, blob, createdAt: now(), deletedAt: null }
  await db.assets.add(row)
  const { blob: _b, ...meta } = row
  return meta
}

export async function getAssetBlob(id, workId) {
  const row = await db.assets.get(id)
  return row && (!workId || row.workId === workId) ? row.blob : null
}

export async function deleteAssetRow(row, purge = false) {
  if (purge) {
    await db.assets.delete(row.id)
    const ls = await db.links.where('assetId').equals(row.id).toArray()
    await db.links.bulkDelete(ls.map((l) => l.id))
  } else {
    row.deletedAt = now()
    await db.assets.put({ ...row, deletedAt: row.deletedAt })
  }
}

export async function addLink(entityType, entityId, assetId, sortOrder = 0) {
  const row = { id: uid(), entityType, entityId, assetId, sortOrder }
  await db.links.add(row)
  return row
}

export function removeRelationRow(workId, id) {
  return db.transaction('rw', db.relations, async () => {
    const row = await db.relations.get(id)
    if (!row || row.workId !== workId) throw new Error('关系已变化，请重新核对')
    await db.relations.delete(id)
  })
}

export async function removeLink(linkId) {
  await db.links.delete(linkId)
}

/* ---- 备份 / 恢复 ---- */

/* v2 清单含 revisions、分卷及恢复信息、草稿（appconfig / airuns）、附件及关联。
   读模型索引仅重建。同步层的本地队列与元信息不在清单中。 */
export { BACKUP_VERSION, MANIFEST as BACKUP_MANIFEST } from './backup-format.js'
const backups = createBackupRepository(db, blobToDataUrl, promise => Dexie.waitFor(promise))
export const readBackupCounts = backups.counts
export const captureRestoreSource = backups.capture
export const importBackupJson = backups.replace
export const recordBackupTime = at => db.appconfig.put({ key: 'settings:lastBackupAt', value: at })

export async function exportBackupJson() {
  return (await captureRestoreSource()).json
}

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result)
    r.onerror = () => reject(r.error || new Error('读取附件失败。'))
    r.onabort = () => reject(new Error('附件读取已中断。'))
    r.readAsDataURL(blob)
  })
}

/* ---- 全书导出 ---- */

/** 组装导出章节序列：按卷排序，可选 onlyIds 过滤（v1.0.4 按章节勾选导出）；返回 [{ vol, ch }] */
export function collectExportChapters(volumes, chapters, onlyIds) {
  const { ordered, groups } = catalog({ volumes, chapters })
  const out = []
  for (const vol of [...ordered, null]) {
    for (const ch of groups.get(vol?.id ?? null)) {
      if (!onlyIds || onlyIds.has(ch.id)) out.push({ vol, ch })
    }
  }
  return out
}

export async function buildBookText(work, volumes, chapters, asMarkdown, onlyIds = null) {
  const asFmt = (c) => {
    /* fmt 缺失但内容含标签（历史数据）也按 html 处理 */
    if (c.fmt === 'html' || (c.fmt !== 'text' && /<[a-z][\s\S]*>/i.test(c.content || ''))) return asMarkdown ? htmlToMd(c.content) : htmlToPlain(c.content)
    return c.content || ''
  }
  const rows = collectExportChapters(volumes, chapters, onlyIds)
  const lines = []
  lines.push(asMarkdown ? `# ${work.title}` : `${work.title}`)
  if (work.author) lines.push(asMarkdown ? `> 作者：${work.author}` : `作者：${work.author}`)
  lines.push('')
  let lastVol = undefined
  for (const { vol, ch } of rows) {
    if (vol && vol !== lastVol) {
      lines.push(asMarkdown ? `## ${vol.title}` : `【${vol.title}】`, '')
      lastVol = vol
    }
    if (!vol && lastVol !== null) lastVol = null
    lines.push(asMarkdown ? `### ${ch.title}` : ch.title, '', asFmt(ch), '', '')
  }
  return lines.join('\n').replace(/\n{4,}/g, '\n\n\n').trim() + '\n'
}
