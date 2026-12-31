import { hashContent } from '../services/project/text.js'
import { checkSketches } from '../services/outline-board.js'

/* v1 从初版至 v12 一直沿用同一版本号。最早的完整文件已包含下面这些表和顶层 assets。 */
const original = [
  'works', 'volumes', 'chapters', 'outlines', 'characters', 'relations', 'lorecats',
  'lore', 'snippets', 'links', 'wordlog', 'appconfig'
]
export const BACKUP_VERSION = 2
export const BACKUP_TABLES = Object.freeze([
  ...original, 'mubu', 'lorelinks', 'bookmarks', 'olnodes', 'annotations', 'revisions',
  'aisum', 'aikb', 'aikbmeta', 'airuns', 'aidecisions', 'aistyle', 'aikbvec', 'aipresets', 'aipresetstate'
])
export const REBUILDABLE = Object.freeze(['aidoc', 'aichunk', 'aiindex', 'aikbblock', 'aientity', 'aiedge'])
export const MANIFEST = Object.freeze({ tables: Object.freeze([...BACKUP_TABLES, 'assets']), rebuildable: REBUILDABLE })

// 恢复队列和凭据属于当前设备，不能随备份迁移。
export const portableConfig = row => !row.key.startsWith('ai.cred') && !row.key.startsWith('ns.recovery.')
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const validId = value => typeof value === 'string' && value.trim() !== ''
const sameList = (list, required) => Array.isArray(list) && list.length === required.length && required.every(t => list.includes(t))

export function decodeBackup(data) {
  try {
    return typeof data === 'string' ? data : new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    throw new Error('无法读取备份，请选择 UTF-8 编码的 JSON 文件。')
  }
}

/* 只在内存中解码。浏览器的 atob 会容忍空格、缺补位等损坏，需检查规范编码。
   v2 另存内容指纹，可发现长度未变的误改。它不用于证明文件来源。 */
export function decodeAsset(asset, version, makeBlob = false) {
  const { dataUrl, size, mime, checksum, ...meta } = asset
  const fail = () => { throw new Error('附件缺失或损坏，请重新选择完整备份。') }
  const header = typeof dataUrl === 'string' && /^data:([^,]*);base64,/i.exec(dataUrl)
  if (!header || !Number.isSafeInteger(size) || size < 0 || 'blob' in asset) fail()
  const type = header[1] || 'application/octet-stream'
  if (!/^[\w.+-]+\/[\w.+-]+(?:;[ -~]+)?$/.test(type) ||
      (mime && (typeof mime !== 'string' || type.toLowerCase() !== mime.toLowerCase()))) fail()
  const encoded = dataUrl.slice(header[0].length)
  if (encoded.length !== Math.ceil(size / 3) * 4) fail()
  let raw
  try { raw = atob(encoded) } catch { fail() }
  if (raw.length !== size || btoa(raw) !== encoded || (version === BACKUP_VERSION && checksum !== hashContent(dataUrl))) fail()
  if (!makeBlob) return
  const bytes = new Uint8Array(size)
  for (let i = 0; i < size; i++) bytes[i] = raw.charCodeAt(i)
  return { ...meta, mime: mime || type, size, blob: new Blob([bytes], { type }) }
}

const entityTables = new Map(Object.entries({
  work: 'works', volume: 'volumes', chapter: 'chapters', character: 'characters', outline: 'outlines',
  olnode: 'olnodes', lore: 'lore', mubu: 'mubu', snippet: 'snippets', annotation: 'annotations'
}))

function validateRows(data, assets, version) {
  const byId = new Map()
  for (const [table, rows] of Object.entries({ ...data, assets })) {
    const index = new Map()
    for (const row of rows) {
      const id = table === 'appconfig' ? row?.key : row?.id
      if (!record(row) || !validId(id) || index.has(id)) throw new Error('备份存在无效或重复的主键（' + table + '）。')
      index.set(id, row)
    }
    byId.set(table, index)
  }
  function requireRow(table, id, workId) {
    const row = byId.get(table)?.get(id)
    if (!row || (workId != null && (table === 'works' ? row.id : row.workId) !== workId)) {
      throw new Error('备份中的条目关联缺失或跨作品（' + (table || '未知类型') + '）。')
    }
    return row
  }
  for (const table of ['volumes', 'chapters', 'outlines', 'characters', 'relations', 'lorecats', 'lore',
    'mubu', 'lorelinks', 'snippets', 'olnodes', 'annotations', 'bookmarks', 'assets']) {
    for (const row of byId.get(table).values()) requireRow('works', row.workId)
  }
  for (const row of data.chapters) {
    if (typeof row.content !== 'string') throw new Error('备份缺少章节正文。')
    if (row.volumeId != null) requireRow('volumes', row.volumeId, row.workId)
  }
  for (const row of data.outlines) {
    if (row.level === 'volume') requireRow('volumes', row.refId, row.workId)
    if (row.level === 'chapter') requireRow('chapters', row.refId, row.workId)
  }
  for (const row of data.airuns) {
    if (row.workId || row.session || row.draft) requireRow('works', row.workId)
    for (const part of [row.session, row.draft]) {
      if (part?.workId && part.workId !== row.workId) throw new Error('任务草稿所属作品不一致。')
    }
  }
  function draftFiles(workId, draft) {
    if (!draft || typeof draft === 'string') return
    const ids = [draft.form?.avatarAssetId, ...(draft.images || []).map(image => image.assetId)]
    for (const id of ids.filter(Boolean)) {
      if (byId.get('assets').has(id)) requireRow('assets', id, workId)
      else if (id.startsWith('draft-')) {
        const file = requireRow('appconfig', 'draftAsset:' + encodeURIComponent(workId) + ':' + id)
        if (file.value?.workId !== workId) throw new Error('草稿图片不属于当前作品。')
      }
    }
  }
  let sketchOwners
  for (const row of data.appconfig) {
    if (row.key.startsWith('olboard:v1:') && row.value?.sketches !== undefined) {
      const workId = row.key.slice('olboard:v1:'.length)
      requireRow('works', workId)
      if (row.value.workId !== workId) throw new Error('草图作品归属不一致。')
      if (!sketchOwners) {
        sketchOwners = new Map()
        for (const node of data.olnodes) {
          if (!sketchOwners.has(node.workId)) sketchOwners.set(node.workId, [])
          sketchOwners.get(node.workId).push(node)
        }
      }
      checkSketches(row.value.sketches, workId, sketchOwners.get(workId) || [])
    }
    if (row.key.startsWith('snipdraft:')) {
      const workId = row.key.slice('snipdraft:'.length)
      requireRow('works', workId)
      draftFiles(workId, row.value?.compose)
      for (const [id, draft] of Object.entries(row.value?.edit || {})) {
        if (byId.get('snippets').has(id)) requireRow('snippets', id, workId)
        draftFiles(workId, draft)
      }
    }
    if (row.key.startsWith('chardraft:')) {
      const [, workId, id] = row.key.split(':').map(decodeURIComponent)
      requireRow('works', workId)
      if (byId.get('characters').has(id)) requireRow('characters', id, workId)
      draftFiles(workId, row.value)
    }
    if (row.key.startsWith('draftAsset:')) {
      const file = row.value
      requireRow('works', file?.workId)
      if (!file.id?.startsWith('draft-') || row.key !== 'draftAsset:' + encodeURIComponent(file.workId) + ':' + file.id) {
        throw new Error('草稿附件的标识或作品不一致。')
      }
      decodeAsset(file, 1)
    }
    if (!row.key.startsWith('trashBatch:') || row.value?.table !== 'volumes') continue
    const batch = row.value
    const volume = requireRow('volumes', batch.rootId, batch.workId)
    if (row.key !== 'trashBatch:' + volume.workId + ':' + batch.id || batch.workId !== volume.workId ||
        !validId(batch.id) || !Array.isArray(batch.members) || !['delete', 'dissolve'].includes(batch.action)) {
      throw new Error('分卷恢复记录不完整。')
    }
    // 批次是历史位置记录，允许成员已被彻底删除，但不能指向其他作品。
    for (const member of batch.members) {
      if (!validId(member?.id)) throw new Error('分卷恢复记录缺少章节编号。')
      if (byId.get('chapters').has(member.id)) requireRow('chapters', member.id, volume.workId)
    }
  }
  for (const row of data.bookmarks) requireRow(entityTables.get(row.targetType || 'chapter'), row.targetId, row.workId)
  for (const row of data.lore) if (row.categoryId) requireRow('lorecats', row.categoryId, row.workId)
  for (const row of data.wordlog) if (row.workId) requireRow('works', row.workId)
  for (const row of data.revisions) {
    if (row.entityType !== 'chapter' || typeof row.content !== 'string') throw new Error('章节历史记录不完整。')
    requireRow('chapters', row.entityId, row.workId)
  }
  for (const row of data.annotations) requireRow('chapters', row.chapterId, row.workId)
  for (const row of data.relations) {
    requireRow('characters', row.fromId, row.workId)
    requireRow('characters', row.toId, row.workId)
  }
  for (const row of data.lorelinks) {
    for (const side of ['from', 'to']) {
      const kind = row[side + 'Kind']
      if (kind !== 'mubu' && kind !== 'character') throw new Error('设定关联类型无效。')
      requireRow(entityTables.get(kind), row[side + 'Id'], row.workId)
    }
  }
  for (const table of ['olnodes', 'mubu', 'lorecats']) {
    const visited = new Set()
    for (const row of data[table]) {
      // 画布封面和独立参考便签可以没有正文插图，原件仍需归属同一作品。
      if (table === 'olnodes' && row.readerCover?.assetId) {
        requireRow('assets', row.readerCover.assetId, row.workId)
      }
      // 插图的 src 可能只是预览。确认备份也包含属于同一作品的原图。
      if (table !== 'lorecats' && typeof row.html === 'string' && row.html.includes('data-reader-asset')) {
        for (const match of row.html.matchAll(/<img\b[^>]*?\sdata-reader-asset=["'](reader-[a-f0-9]{64})["']/gi)) {
          requireRow('assets', match[1], row.workId)
        }
      }
      const path = new Set()
      let item = row
      while (item.parentId && !visited.has(item.id)) {
        if (path.has(item.id)) throw new Error('备份的目录中存在循环引用。')
        path.add(item.id)
        item = requireRow(table, item.parentId, row.workId)
      }
      for (const id of path) visited.add(id)
    }
  }
  for (const row of data.links) {
    const asset = requireRow('assets', row.assetId, row.workId)
    requireRow(entityTables.get(row.entityType), row.entityId, asset.workId)
  }
  for (const row of data.characters) if (row.avatarAssetId) requireRow('assets', row.avatarAssetId, row.workId)
  for (const row of data.snippets) {
    if (row.images != null && !Array.isArray(row.images)) throw new Error('灵感图片列表无效。')
    for (const image of row.images || []) requireRow('assets', image?.assetId, row.workId)
  }
  for (const row of data.aikbvec) {
    if (!Array.isArray(row.vec) || !row.vec.every(n => Number.isFinite(n) && Number.isFinite(Math.fround(n)))) {
      throw new Error('备份的向量数据无效。')
    }
  }
  for (const asset of assets) decodeAsset(asset, version)
}

export function parseBackup(text) {
  let dump
  try { dump = JSON.parse(text) } catch { throw new Error('文件无法读取，请选择完整的 JSON 备份。') }
  if (dump?.version !== 1 && dump?.version !== BACKUP_VERSION) throw new Error('无法识别备份版本，请检查文件或升级应用。')
  const { version, exportedAt, data, assets, manifest } = dump
  if (!record(data) || !Array.isArray(assets) || !Number.isFinite(exportedAt) || exportedAt <= 0) {
    throw new Error('备份缺少完整的数据、附件列表或创建时间。')
  }
  if ('libraryOutbox' in dump || 'libraryMeta' in dump) throw new Error('备份不能包含本地同步表。')
  const legacy = version === 1
  if (!legacy && (!sameList(manifest?.tables, MANIFEST.tables) || !sameList(manifest?.rebuildable, REBUILDABLE))) {
    throw new Error('备份表清单不完整或不兼容。')
  }
  for (const [name, rows] of Object.entries(data)) {
    if (!BACKUP_TABLES.includes(name) || !Array.isArray(rows)) throw new Error('未知或无效的数据表（' + name + '）。')
  }
  const missing = BACKUP_TABLES.filter(name => !Object.hasOwn(data, name))
  if (missing.some(name => !legacy || original.includes(name))) throw new Error('备份缺少必需的数据表（' + missing.join('、') + '）。')
  for (const name of missing) data[name] = []
  validateRows(data, assets, version)
  data.appconfig = data.appconfig.filter(portableConfig)
  return { version, exportedAt, data, assets, missing }
}

export function backupCounts({ data, assets }) {
  const count = name => data[name].filter(row => !row.deletedAt).length
  const volumeRecords = data.appconfig.filter(row => row.key.startsWith('trashBatch:') && row.value?.table === 'volumes').length
  const snippetDrafts = data.appconfig.filter(row => row.key.startsWith('snipdraft:')).reduce((sum, { value }) =>
    sum + Number(!!(typeof value === 'string' ? value : value?.quick)) +
    Number(!!value?.compose) + Object.keys(value?.edit || {}).length, 0)
  const characterDrafts = data.appconfig.filter(row => row.key.startsWith('chardraft:')).length
  const draftAssets = data.appconfig.filter(row => row.key.startsWith('draftAsset:')).length
  return {
    works: count('works'), volumes: count('volumes'), chapters: count('chapters'),
    characters: count('characters'), lore: count('mubu') + count('lore'), snippets: count('snippets'),
    volumeRecords, snippetDrafts, characterDrafts, draftAssets,
    revisions: data.revisions.length, assets: assets.length, links: data.links.length, annotations: count('annotations')
  }
}
