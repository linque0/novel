// 搜索和旁查只读当前作品的内存数据，包含尚未落盘的编辑。结果不持有记录或整章正文。
import { chapterPlainText, findCharacterAliasSuggestion, findTermOccurrences, searchChapters } from './chapter-search.js'
import { aliasesOf, rolesOf } from './character-tags.js'
import { stripTags } from './wordcount.js'
import { characterBiographyText } from './character-biographies.js'
import { indexLoreTree, lorePath } from './lore-core.js'
import { ancestorPathText, searchLoreNodes } from './lore-search.js'
import { matchesQuery, noteView } from '../components/skins/latent/snippets/snippet-model.js'

const referenceTabs = { chapter: 'chapters', olnode: 'outline', outline: 'outline', character: 'characters', mubu: 'lore', snippet: 'snippets' }
const allScopes = { chapters: true, outline: true, characters: true, lore: true, snippets: true }
const byId = rows => new Map(rows.map(row => [row.id, row]))
const pathText = parts => parts.filter(Boolean).join(' › ')
const lines = parts => parts.filter(Boolean).join('\n')
const tags = row => Array.isArray(row.tags) ? row.tags.join('、') : ''
const firstLine = text => String(text || '').split('\n', 1)[0].trim()

function context(text, start, end) {
  const left = Math.max(0, start - 22), right = end + 38
  return (left ? '…' : '') + text.slice(left, right).replace(/\s+/g, ' ').trim() + (right < text.length ? '…' : '')
}

// 同词新增、删除或移动时先比较两侧的原句，再用距离消除相同上下文的歧义。
function anchorAt(text, { start, end, term }) {
  return { term, start, before: text.slice(Math.max(0, start - 24), start), after: text.slice(end, end + 24) }
}

export function relocateOccurrence(text, occurrences, anchor) {
  let best = -1, score = -1, distance = Infinity
  for (const [i, hit] of occurrences.entries()) {
    if (hit.term !== anchor.term) continue
    let left = 0, right = 0
    while (left < anchor.before.length && text[hit.start - left - 1] === anchor.before.at(-1 - left)) left++
    while (right < anchor.after.length && text[hit.end + right] === anchor.after[right]) right++
    const delta = Math.abs(hit.start - anchor.start)
    if (left + right > score || (left + right === score && delta < distance)) {
      best = i
      score = left + right
      distance = delta
    }
  }
  return best
}

function namesFor(book, live) {
  const names = Object.create(null)
  for (const c of live(book.chapters)) names['chapter:' + c.id] = c.title || '未命名章节'
  for (const c of live(book.characters)) names['character:' + c.id] = c.name || '未命名人物'
  for (const n of live(book.mubu)) names['mubu:' + n.id] = firstLine(n.text) || '未命名节点'
  return names
}

function collect(book, raw, scopes, target, page) {
  const workId = book.work?.id
  const query = String(raw || '').trim()
  if (!workId || book.work.deletedAt || (!query && !target) || (target?.workId != null && target.workId !== workId)) return []
  const live = rows => (rows || []).filter(row => row?.workId === workId && !row.deletedAt)
  const wanted = row => !target || target.id === row.id
  const enabled = kind => target ? target.kind === kind : scopes[referenceTabs[kind]]
  const path = (...parts) => pathText([book.work.title, ...parts])
  const results = []
  const limit = page?.limit ?? Infinity
  const q = query.toLowerCase()
  // 只在打开单条目标时返回预览全文。检索列表只传递片段和重新定位所需的信息。
  function add(kind, id, title, parent, body, extra = {}, terms = [q], source = body) {
    const hit = query && findTermOccurrences(source, terms)[0]
    if (query && !hit) return
    if (page) page.total++
    if (results.length >= limit) return
    results.push({
      workId, type: referenceTabs[kind], kind, id, title, path: parent, query, terms: query ? terms : [],
      excerpt: hit ? context(source, hit.start, hit.end) : '',
      ...extra, ...(target ? { body } : {})
    })
  }

  if (enabled('chapter')) {
    const chapters = live(book.chapters).filter(wanted)
    const volumes = live(book.volumes)
    const alias = scopes.includeAliases && findCharacterAliasSuggestion(query, live(book.characters))
    if (!query) {
      for (const c of chapters) {
        const volume = volumes.find(v => v.id === c.volumeId)
        add('chapter', c.id, c.title || '未命名章节', path(volume?.title || '未分卷'), chapterPlainText(c), { volumeId: c.volumeId })
      }
    } else {
      const { results: chaptersFound, highlightTerms } = searchChapters({
        chapters, volumes, query, aliasSuggestion: alias, includeAliases: !!alias, includeOccurrences: true,
        occurrenceLimit: limit
      })
      for (const { chapter: c, title, volumeTitle, occurrences, bodyHitCount } of chaptersFound) {
        // 仅标题或卷名命中也占一行，不能将未物化的正文命中误判为标题命中。
        if (page) page.total += Math.max(1, bodyHitCount)
        if (results.length >= limit) continue
        const body = chapterPlainText(c)
        const base = {
          workId, kind: 'chapter', type: 'chapters', id: c.id, title, volumeId: c.volumeId, path: path(volumeTitle || '未分卷'),
          query, terms: highlightTerms, includeAliases: !!alias, ...(target ? { body } : {})
        }
        if (!bodyHitCount) {
          if (!target?.anchor) results.push({ ...base, matchIndex: null, excerpt: pathText([volumeTitle, title]) })
          continue
        }
        const index = target?.anchor ? relocateOccurrence(body, occurrences, target.anchor) : 0
        if (index < 0) continue
        for (let i = index; i < occurrences.length && results.length < limit; i++) {
          const hit = occurrences[i]
          results.push({ ...base, matchIndex: i, anchor: anchorAt(body, hit), excerpt: context(body, hit.start, hit.end) })
          if (target) break
        }
      }
    }
  }

  if (enabled('olnode') || enabled('outline') || (!target && scopes.outlines)) {
    const records = (book.olnodes || []).filter(n => n?.workId === workId && n.kind !== 'arrow')
    const nodes = records.filter(n => !n.deletedAt)
    const index = byId(nodes), chapters = byId(live(book.chapters)), volumes = byId(live(book.volumes))
    const names = namesFor(book, live)
    function label(n) {
      if (n.kind === 'anchor' && chapters.get(n.refId)?.title) return chapters.get(n.refId).title
      if (n.kind === 'volume' && volumes.get(n.refId)?.title) return volumes.get(n.refId).title
      return n.title || (n.kind === 'cite' && names[n.refId]) || firstLine(n.text).slice(0, 32) || '未命名模块'
    }
    // 迁移保留了 outlines 表。按关联对象而非同名标题去重，总纲迁移时没有 refId。
    const migrated = new Map()
    for (const n of records) {
      if (n.outlineNature === 'written') continue
      const ref = n.refId || (n.kind === 'master' || (!n.parentId && n.kind === 'container' && n.title === '总纲') ? workId : null)
      if (!ref) continue
      // 软删的迁移节点仍遮蔽旧表，避免回收站里的内容重新出现在搜索中。
      if (!migrated.has(ref)) migrated.set(ref, null)
      if (!n.deletedAt && (!migrated.get(ref) || ['anchor', 'volume'].includes(n.kind))) migrated.set(ref, n.id)
    }
    const mapped = target?.kind === 'outline' ? migrated.get(target.id) : null
    for (const n of nodes) {
      if (target && (mapped ? n.id !== mapped : target.kind !== 'olnode' || !wanted(n))) continue
      const title = label(n)
      const body = lines([n.text || stripTags(n.html || '').trim(), tags(n), n.mtype])
      const source = lines([title, n.title !== title && n.title, body])
      if (q && !source.toLowerCase().includes(q)) continue
      const parents = lorePath(index, n.id).slice(0, -1)
      add('olnode', n.id, title, path('大纲', ...parents.map(label)), body,
        { parentIds: parents.map(p => p.id) }, [q], source)
    }
    for (const o of live(book.outlines)) {
      const ref = o.refId
      if (!ref || migrated.has(ref) || (target && (target.kind !== 'outline' || target.id !== ref))) continue
      if (target?.legacyId && target.legacyId !== o.id) continue
      const chapter = chapters.get(ref), volume = volumes.get(ref)
      if (ref !== workId && !chapter && !volume) continue
      const title = chapter ? '章纲 · ' + chapter.title : volume ? '卷纲 · ' + volume.title : '总纲'
      const body = String(o.content || '')
      if (body.trim()) add('outline', ref, title, path('旧版大纲'), body, { legacyId: o.id, readOnly: true, parentIds: [] }, [q], lines([title, body]))
      migrated.set(ref, ref)
    }
  }

  if (enabled('character')) {
    for (const c of live(book.characters).filter(wanted)) {
      const title = c.name || '未命名人物'
      const aliases = aliasesOf(c), roles = rolesOf(c)
      const biography = characterBiographyText(c)
      const body = lines([aliases.length && '别名 · ' + aliases.join('、'), roles.join('、'), tags(c), biography])
      const source = lines([[title, c.aliases, c.role, ...(c.tags || [])].filter(Boolean).join(' '), biography])
      add('character', c.id, title, path('人物', roles[0]), body, {}, [q], source)
    }
  }

  if (enabled('mubu')) {
    const tree = indexLoreTree(live(book.mubu))
    const rows = tree.live.filter(wanted)
    const { hits, tokens } = query ? searchLoreNodes(rows, tree.byId, query) :
      { hits: rows.map(node => ({ node, path: ancestorPathText(node, tree.byId) })), tokens: [] }
    for (const { node, path: ancestor } of hits) {
      const title = firstLine(node.text).slice(0, 36) || '未命名节点'
      const source = lines([node.text, tags(node)])
      const children = target ? tree.children.get(node.id)?.map(child => '· ' + child.text) : []
      add('mubu', node.id, title, path('设定', ancestor), lines([source, ...(children || [])]), {}, tokens, source)
    }
  }

  if (enabled('snippet')) {
    const names = namesFor(book, live)
    for (const row of live(book.snippets).filter(wanted)) {
      const note = noteView(row, names)
      if (!matchesQuery(note, q)) continue
      const title = note.title || '未命名灵感'
      const body = lines([note.body, ...note.tags, ...note.links.map(l => l.name),
        ...note.webLinks.flatMap(l => [l.title, l.url]), ...note.images.map(img => img.name)])
      add('snippet', row.id, title, path('灵感', note.tags[0]), body, target ? { note } : {}, [q], lines([title, body]))
    }
  }
  return results
}

export function searchWork(book, query, scopes = allScopes) {
  return collect(book, query, scopes)
}

// 再次展开时以当前内存稿件重新定位，列表不保留整章正文或旧记录引用。
export function searchWorkPage(book, query, scopes = allScopes, limit = 60) {
  const page = { total: 0, limit: Math.max(0, Math.floor(limit)) }
  const results = collect(book, query, scopes, null, page)
  return { results, total: page.total }
}

export function resolveReference(book, target) {
  if (!target?.id || !Object.hasOwn(referenceTabs, target.kind)) return null
  return collect(book, target.query, { includeAliases: target.includeAliases }, target)[0] || null
}
