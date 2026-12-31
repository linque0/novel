/**
 * 作品源表到 AI 只读文档模型（aidoc / aichunk）的纯函数投影器：
 * 计算全书来源快照清单（sourceManifest）用于脏检与一致性守卫，
 * 并将正文/卷/人物/关系/关联/设定/大纲节点/连线/灵感/批注/附件统一切片投影。
 */
import { normalizeText, hashContent, rowHash, chapterHash, stableStringify, tokens } from './text.js'
import { CHUNKER_VERSION, chunkText, paragraphRanges } from './chunker.js'
import { rolesOf } from '../character-tags.js'
import { characterBiographyText } from '../character-biographies.js'
import { outlineConnections } from './outline-connections.js'

export const PROJECTION_VERSION = 3
export const SOURCE_TABLES = ['works', 'volumes', 'chapters', 'outlines', 'characters', 'relations', 'lorelinks', 'lorecats', 'lore', 'mubu', 'olnodes', 'snippets', 'annotations', 'assets', 'links']
export const TABLE_FOR_TYPE = { work: 'works', volume: 'volumes', chapter: 'chapters', outline: 'outlines', outlineconnection:'olnodes', character: 'characters', relation: 'relations', lorelink: 'lorelinks', lorecat: 'lorecats', lore: 'lore', mubu: 'mubu', olnode: 'olnodes', snippet: 'snippets', annotation: 'annotations', asset: 'assets', link: 'links' }
export function orderedChapters(bundle) {
  const out = [], volumes = new Map(), orphans = []
  const compare = (a, b) => (a.sortOrder || 0) - (b.sortOrder || 0) || String(a.id).localeCompare(String(b.id))
  for (const v of (bundle.volumes || []).filter((r) => !r.deletedAt).sort(compare))
    volumes.set(v.id, [])
  for (const ch of bundle.chapters || []) if (!ch.deletedAt) (volumes.get(ch.volumeId) || orphans).push(ch)
  for (const group of volumes.values()) out.push(...group.sort(compare))
  out.push(...orphans.sort(compare))
  return out
}
export function sourceManifest(bundle) {
  const ids = new Set([bundle.work?.id])
  for (const table of SOURCE_TABLES.filter((t) => !['works', 'links'].includes(t))) for (const r of bundle[table] || []) ids.add(r.id)
  const entries = SOURCE_TABLES.flatMap((table) => (table === 'works' ? (bundle.work ? [bundle.work] : []) : bundle[table] || [])
    .filter((r) => table !== 'links' || ids.has(r.entityId))
    .map((r) => ({ table, id: r.id, hash: rowHash(r), deleted: !!r.deletedAt })))
    .sort((a, b) => (a.table + ':' + a.id).localeCompare(b.table + ':' + b.id))
  return { entries, hash: hashContent(stableStringify(entries)), layoutHash: hashContent(stableStringify(orderedChapters(bundle).map((ch) => [ch.id, ch.volumeId]))) }
}

// 仅用于派生索引。复用项来自同一份不可变的旧代快照，不能用时间戳判断稿件是否变化。
export function planProjectionRows(items, generation, previous) {
  const existing = previous && new Map(previous.map(row => [row.rowKey, row]))
  const puts = []
  const rows = items.map(item => {
    const rowKey = generation + ':' + item.id
    const prior = existing?.get(rowKey)
    existing?.delete(rowKey)
    if (item === prior) return prior
    const row = { ...item, generation, rowKey }
    // 图实体和边常是内容相同的新对象。键顺序或时间戳不同仍走原有的规范化比较。
    if (!existing || !prior || (JSON.stringify(row) !== JSON.stringify(prior) && rowHash(row) !== rowHash(prior))) {
      puts.push(row)
    }
    return row
  })
  return { rows, puts, deletes: existing ? [...existing.keys()] : [] }
}
// IndexedDB 按行键而非正文顺序返回切片。缺块、串书或版本不符时只重算对应文档。
function reusableChunks(chunks, workId) {
  const groups = new Map()
  for (const c of chunks) {
    if (!groups.has(c.docId)) groups.set(c.docId, [])
    groups.get(c.docId).push(c)
  }
  return (id, text) => {
    const parts = groups.get(id) || []
    let at = 0
    for (const [idx, c] of parts.sort((a,b) => a.idx - b.idx).entries()) {
      if (c.workId !== workId || c.chunkerVersion !== CHUNKER_VERSION || c.idx !== idx ||
          c.coreStart !== at || c.coreEnd <= at || c.contextStart < 0 || c.contextStart > at ||
          text.slice(c.contextStart, c.coreEnd) !== c.text) return null
      at = c.coreEnd
    }
    return at === text.length ? parts : null
  }
}

export function projectBook(bundle, previous = [], { previousChunks, manifest } = {}) {
  if (!bundle.work || bundle.work.deletedAt) return { docs: [], chunks: [], issues: [], manifest: sourceManifest(bundle) }
  const workId = bundle.work.id, docs = [], chunks = [], issues = [], old = new Map(previous.map((d) => [d.id, d]))
  const reuse = previousChunks && reusableChunks(previousChunks, workId)
  const lists = new Map(), versionsByRow = new WeakMap()
  const live = (table) => {
    if (!lists.has(table)) lists.set(table, (bundle[table] || []).filter(r => !r.deletedAt && (!r.workId || r.workId === workId)))
    return lists.get(table)
  }
  const versions = (table, row) => {
    let version = versionsByRow.get(row)
    if (version?.table !== table) {
      version = { table, id: row.id, hash: table === 'chapters' ? chapterHash(row) : rowHash(row) }
      versionsByRow.set(row, version)
    }
    return version
  }
  const add = (type, row, text, path, semanticClass, meta = {}, deps = [], identity = row.id) => {
    const id = `doc:${workId}:${type}:${identity}`, plainText = normalizeText(text, 'text')
    const version = versions(TABLE_FOR_TYPE[type], row), prior = old.get(id)
    const contextHash = hashContent(stableStringify([path, meta, deps]))
    const orderKey = String(docs.length).padStart(9, '0')
    const title = row.title || row.name || path.at(-1) || '未命名'
    if (reuse && prior?.projectionVersion === PROJECTION_VERSION && prior.workId === workId &&
        prior.sourceType === type && prior.sourceId === row.id && prior.sourceHash === version.hash &&
        prior.contextHash === contextHash && prior.orderKey === orderKey && prior.title === title &&
        prior.semanticClass === semanticClass && prior.plainText === plainText) {
      const parts = reuse(id, plainText)
      if (parts) {
        docs.push(prior)
        chunks.push(...parts)
        return prior
      }
    }
    const paragraphs = paragraphRanges(plainText, prior?.paragraphs)
    const doc = { id, workId, sourceType: type, sourceId: row.id, sourceTable: TABLE_FOR_TYPE[type], title,
      headingPath: path, orderKey, plainText, markdown: plainText, paragraphs, semanticClass,
      sourceHash: version.hash, textHash: hashContent(plainText),
      deps: [version, ...deps], contextHash,
      meta, projectionVersion: PROJECTION_VERSION, tokenEstimate: tokens(plainText), updatedAt: Date.now() }
    docs.push(doc)
    chunks.push(...chunkText(plainText, { docId: id, paragraphs }).map((c) => ({ ...c, workId })))
    return doc
  }
  const work = bundle.work
  add('work', work, [work.title, work.author, work.genre, work.intro || work.description || work.synopsis, work.status].filter(Boolean).join('\n'), [work.title], 'metadata')
  const volumes = new Map(live('volumes').map(v => [v.id, v]))
  for (const v of live('volumes').slice().sort((a,b) => (a.sortOrder || 0) - (b.sortOrder || 0))) add('volume', v, v.title || '', [work.title, v.title || '未命名卷'], 'metadata')
  const chapterIndex = new Map()
  for (const [i, ch] of orderedChapters(bundle).entries()) {
    chapterIndex.set(ch.id, i)
    const v = volumes.get(ch.volumeId)
    add('chapter', ch, normalizeText(ch.content, ch.fmt), [v?.title || '未分卷', ch.title || '未命名章'], 'fact', { chapterId: ch.id, orderIdx: i, volumeId: ch.volumeId, status: ch.status }, v ? [versions('volumes', v)] : [])
  }
  const chars = new Map(live('characters').map((r) => [r.id, r]))
  for (const c of chars.values()) {
    const rels = live('relations').filter((r) => r.fromId === c.id || r.toId === c.id)
    const peers = rels.flatMap((r) => [chars.get(r.fromId), chars.get(r.toId)]).filter(Boolean)
    const text = [c.name, c.aliases && '别名：' + c.aliases, rolesOf(c).length && '角色：' + rolesOf(c).join('、'), (c.tags || []).join('、'),
      ...Object.entries(c.fields || {}).sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => k + '：' + (typeof v === 'object' ? stableStringify(v) : v)),
        normalizeText(characterBiographyText(c), c.fmt), ...rels.map((r) => `${chars.get(r.fromId)?.name || r.fromId} → ${chars.get(r.toId)?.name || r.toId}：${r.label || ''}`)].filter(Boolean).join('\n')
    add('character', c, text, ['人物', c.name || '未命名人物'], 'setting', { aliases: c.aliases, role: c.role, tags: c.tags, temporalStatus: 'unknown' }, [...rels.map((r) => versions('relations', r)), ...peers.map((r) => versions('characters', r))])
  }
  for (const r of live('relations')) {
    if (!chars.has(r.fromId) || !chars.has(r.toId)) { issues.push({ type: 'orphan-relation', sourceId: r.id }); continue }
    add('relation', r, `${chars.get(r.fromId).name} → ${chars.get(r.toId).name}：${r.label || ''}`, ['人物关系', r.label || '关联'], 'setting', { fromId: r.fromId, toId: r.toId, temporalStatus: 'unknown' }, [versions('characters', chars.get(r.fromId)), versions('characters', chars.get(r.toId))])
  }
  const entryMaps={character:chars,mubu:new Map(live('mubu').map(r=>[r.id,r]))}
  for(const r of live('lorelinks')) {
    const from=entryMaps[r.fromKind]?.get(r.fromId),to=entryMaps[r.toKind]?.get(r.toId)
    if(!from||!to){issues.push({type:'orphan-lorelink',sourceId:r.id});continue}
    const name=(row)=>row.name||normalizeText(row.text||row.html).split('\n')[0]||row.id
    add('lorelink',r,[`${name(from)} → ${name(to)}：${r.label||'关联'}`,r.reverseLabel&&`反向：${name(to)} → ${name(from)}：${r.reverseLabel}`,r.description&&`说明：${r.description}`].filter(Boolean).join('\n'),
      ['条目关联',r.label||'关联'],'setting',{fromKind:r.fromKind,fromId:r.fromId,toKind:r.toKind,toId:r.toId,label:r.label,reverseLabel:r.reverseLabel||'',description:r.description||'',temporalStatus:'unknown'},
      [versions(r.fromKind==='character'?'characters':'mubu',from),versions(r.toKind==='character'?'characters':'mubu',to)])
  }
  const connections=outlineConnections(live('olnodes'))
  issues.push(...connections.issues)
  const tree = (table, type, rootLabel, semanticClass) => {
    const rows = live(table), byId = new Map(rows.map((r) => [r.id,r])), seen = new Set()
    const children = new Map()
    for (const row of rows) {
      if (!children.has(row.parentId)) children.set(row.parentId, [])
      children.get(row.parentId).push(row)
    }
    const walk = (row, chain = []) => {
      if (seen.has(row.id)) return
      seen.add(row.id)
      const title = row.title || normalizeText(row.text || row.html).split('\n')[0] || '空节点'
      const ancestors = [...chain, row]
      const body = normalizeText(row.html || row.text || row.content || '', row.html ? 'html' : undefined)
      const boxes = (row.textboxes || []).map((b) => normalizeText(b.text)).filter(Boolean)
      const rels = type==='olnode'?[]:(row.rels || []).map((r) => `${r.kind || '关联'} → ${byId.get(r.to)?.title || byId.get(r.toId)?.title || r.to || r.toId || ''}`)
      const written = type === 'olnode' && row.outlineNature === 'written'
      add(type, row, [row.title, body, ...boxes, ...rels].filter(Boolean).join('\n'), [written?'已写内容纲':rootLabel, ...ancestors.map((n) => n.title || normalizeText(n.text || n.html).split('\n')[0] || '空节点')], written?'summary':semanticClass,
        { parentId: row.parentId, refId: row.refId, kind: row.kind, rels: row.rels || [], chapterId: chapterIndex.has(row.refId) ? row.refId : null, outlineNature:row.outlineNature, sourceChapterVersions:row.sourceChapterVersions || [] }, [...ancestors.slice(0,-1).map((n) => versions(table,n)),...(written?(row.sourceChapterVersions||[]).map(v=>({table:'chapters',id:v.id,hash:v.hash})):[])])
      children.get(row.id)?.sort((a,b) => (a.sortOrder || 0) - (b.sortOrder || 0) || String(a.id).localeCompare(String(b.id))).forEach((r) => walk(r, ancestors))
    }
    rows.filter((r) => !r.parentId || !byId.has(r.parentId)).sort((a,b) => (a.sortOrder || 0) - (b.sortOrder || 0)).forEach((r) => walk(r))
    for (const row of rows.filter((r) => !seen.has(r.id))) { issues.push({ type: 'tree-cycle', table, sourceId: row.id }); walk(row) }
  }
  tree('mubu', 'mubu', '设定', 'setting')
  tree('olnodes', 'olnode', '大纲计划', 'plan')
  for(const e of connections.entries) {
    const deps=e.dependencyIds.filter(id=>id!==e.owner.id).map(id=>versions('olnodes',live('olnodes').find(n=>n.id===id)))
    add('outlineconnection',e.owner,e.text,['大纲连线',e.owner.title||'未命名节点',e.rel.label||e.rel.kind||'关联'],'plan',
      {ownerId:e.owner.id,connectionId:e.key,from:e.from,to:e.to,chapterId:chapterIndex.has(e.owner.refId)?e.owner.refId:null,temporalStatus:'unknown'},deps,e.owner.id+':'+e.key)
  }
  // Migrated legacy rows can still hold edits; exclude only exact mapped duplicates.
  for (const r of live('outlines')) if (!live('olnodes').some((n) => n.refId === r.refId && normalizeText(n.html || n.text) === normalizeText(r.content))) add('outline', r, normalizeText(r.content), ['旧版大纲', r.level || '', r.refId || ''], 'plan', { refId: r.refId, chapterId: chapterIndex.has(r.refId) ? r.refId : null })
  if (!live('mubu').length) {
    tree('lorecats', 'lorecat', '旧版设定分类', 'metadata')
    for (const r of live('lore')) add('lore', r, normalizeText(r.content), ['旧版设定', r.title || r.name || r.id], 'setting', { categoryId: r.categoryId })
  }
  for (const r of live('snippets')) {
    const targets=(r.aiLinks||[]).flatMap(link=>docs.filter(d=>link.type==='outline'?['outline','olnode'].includes(d.sourceType)&&(d.sourceId===link.id||d.meta.refId===link.id):d.sourceType===(link.type==='lore'?'mubu':link.type)&&d.sourceId===link.id))
    add('snippet', r, [r.title, normalizeText(r.content || r.text, r.fmt), (r.tags || []).join('、'), ...targets.map(d=>'灵感关联（不代表事实）：'+d.headingPath.join(' / '))].filter(Boolean).join('\n'), ['灵感', r.title || r.id], 'inspiration',{},targets.flatMap(d=>d.deps))
  }
  for (const r of live('annotations')) {
    const ch = live('chapters').find((c) => c.id === r.chapterId)
    if (!ch) { issues.push({ type: 'orphan-annotation', sourceId: r.id }); continue }
    add('annotation', r, [r.text, r.note, r.kind].filter(Boolean).join('\n'), ['批注', ch.title, r.kind || '备注'], 'comment', { chapterId: r.chapterId, anchorValid: normalizeText(ch.content, ch.fmt).includes(r.text || '') }, [versions('chapters', ch)])
  }
  for (const r of live('assets')) {
    add('asset', r, normalizeText(r.transcript || r.extractedText || '', 'text'), ['附件', r.name || r.id], 'metadata', { unparsed: !r.transcript && !r.extractedText, mime: r.mime })
    if (!r.transcript && !r.extractedText) issues.push({ type: 'unparsed-asset', sourceId: r.id, title: r.name })
  }
  return { docs, chunks, issues, manifest: manifest ?? sourceManifest(bundle) }
}
