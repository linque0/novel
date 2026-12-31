import { indexReferenceTargets, referenceTargets } from '../../../../../services/lore-core.js'
import { stripTags } from '../../../../../services/wordcount.js'
import { lorePlanetSources } from '../planets/lore-planet-data.js'

// 仅在启用「文字提及」后扫描；跳过同名项、双链文字和代码，结果绝不进入作品表。
function detectMentions(records) {
  const ids = new Map()
  records.forEach(({ name }, id) => {
    if (name.length >= 2 && name.length <= 32) ids.set(name, ids.has(name) ? -1 : id)
  })
  const byPrefix = new Map()
  for (const [name, id] of ids) {
    if (id < 0) continue
    const first = name.slice(0, 2)
    const list = byPrefix.get(first) ?? []
    list.push(name)
    byPrefix.set(first, list)
  }
  for (const list of byPrefix.values()) list.sort((a, b) => b.length - a.length)
  const edges = []
  records.forEach(({ markdown }, a) => {
    const text = markdown.replace(/!?(?:\[\[[^\]]*\]\]|\[[^\]]*\]\([^)]*\))|`[^`]*`/g, ' ')
    const seen = new Set()
    for (let i = 0; i < text.length - 1; i++) {
      const names = byPrefix.get(text.slice(i, i + 2))
      const name = names?.find((s) => ids.get(s) !== a && text.startsWith(s, i))
      if (!name) continue
      const b = ids.get(name)
      if (a !== b && !seen.has(b)) {
        edges.push({ a, b, name: '', quote: text.slice(Math.max(0, i - 24), i + name.length + 24) })
        seen.add(b)
      }
      i += name.length - 1
    }
  })
  return edges
}

const plain = s => String(s || '').replace(/\s+/g, ' ').trim()
const short = s => s.length > 22 ? s.slice(0, 21) + '…' : s
const externalType = { character: '人物', chapter: '正文', outline: '大纲', olnode: '画布', snippet: '灵感' }
const targetKey = ({ kind, id }) => kind + ':' + id
const onlyText = row => row.html
  ? stripTags(String(row.html).replace(/<span\b[^>]*data-dl-target\s*=\s*(["'])[^"']*\1[^>]*>[\s\S]*?<\/span>/gi, ' '))
  : row.text || ''

/** 父节点先入表。布局用密集下标，偏好只保存稳定 ID，外部端点不递归扫描。 */
export function buildCrystalGraph({ work, entries = [], relationships = [], characters = [], ...extra }) {
  const live = rows => (rows || []).filter(row => row && !row.deletedAt && (!row.workId || row.workId === work.id))
  const local = live(entries)
  const { sets, nodes: children, mubuTargets, externalSources, moduleTargetMap } = lorePlanetSources(
    local, live(characters), {
      work, volumes: live(extra.volumes), chapters: live(extra.chapters), outlines: live(extra.outlines),
      olnodes: live(extra.olnodes), snippets: live(extra.snippets)
    })
  const nodes = [], links = [], ids = new Map(), targets = new Map(), records = []
  let maxDepth = 1
  const groups = new Map()
  for (const child of children) {
    if (!groups.has(child.parentId)) groups.set(child.parentId, [])
    groups.get(child.parentId).push(child)
  }
  const stack = sets.map(row => ({ row, parent: -1 })).reverse()
  const byId = new Map(local.map(row => [row.id, row]))
  while (stack.length) {
    const { row, parent } = stack.pop()
    if (ids.has(row.id)) continue
    const level = parent < 0 ? 1 : nodes[parent].level + 1
    const id = nodes.length, title = plain(row.title), endpoint = { kind:'mubu', id:row.id }
    nodes.push({ id, key:'n:' + row.id, endpoint, parent, level, children:[], total:0, external:false,
      type: parent < 0 ? '设定集' : '条目', name: short(title), desc: row.summary.slice(0, 500) })
    ids.set(row.id, id)
    targets.set(targetKey(endpoint), id)
    maxDepth = Math.max(maxDepth, level)
    if (parent >= 0) nodes[parent].children.push(id)
    const kids = groups.get(row.id) || []
    for (let i = kids.length - 1; i >= 0; i--) stack.push({ row:kids[i], parent:id })
    records.push({ name:row.summary ? title : '', source:byId.get(row.id) })
  }
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i]
    if (n.parent >= 0) nodes[n.parent].total += n.total + 1
  }
  const localCount = nodes.length
  function resolve(target) {
    const k = targetKey(target)
    if (targets.has(k)) return targets.get(k)
    const src = moduleTargetMap.get(k)
    if (!src || !src.id || !externalType[src.kind]) return
    const id = nodes.length
    nodes.push({ id, key:'x:' + k, endpoint:{kind:src.kind,id:src.id}, type:externalType[src.kind],
      name:short(plain(src.title)), desc:plain(src.summary || src.title).slice(0,500), external:true,
      level:1, parent:-1, total:0, children:[] })
    targets.set(k, id)
    return id
  }
  for (const rel of live(relationships)) {
    if (!rel.id || ![rel.fromKind, rel.toKind].includes('mubu')) continue
    if (![rel.fromKind,rel.toKind].every(k => k === 'mubu' || k === 'character')) continue
    const a = resolve({kind:rel.fromKind,id:rel.fromId}), b = resolve({kind:rel.toKind,id:rel.toId})
    if (a == null || b == null || a === b) continue
    links.push({ a, b, name:rel.label || '关联', reverse:rel.reverseLabel || '',
      description:rel.description || '', relationId:rel.id })
  }

  // 外部只纳入直接关联。手动、传入和传出的引用分别保留，允许同一条线显示多个来源。
  const universe = [...mubuTargets, ...moduleTargetMap.values()]
  const index = indexReferenceTargets(universe)
  function addReference(a, b) {
    if (a == null || b == null || a === b) return
    links.push({a,b,name:'',ref:nodes[a].type + '「' + nodes[a].name + '」引用了' + nodes[b].type + '「' + nodes[b].name + '」'})
  }
  for (const {source} of records) {
    if (!(source.html || String(source.text || '').includes('[['))) continue
    for (const hit of referenceTargets(source, universe, index)) addReference(ids.get(source.id),resolve(hit))
  }
  // 传入旧式双链沿用星轨的设定范围。引用卡常与被引用的设定同名。
  const localIndex = indexReferenceTargets(mubuTargets)
  for (const src of externalSources) {
    for (const hit of referenceTargets(src, mubuTargets, localIndex)) {
      if (hit.kind === 'mubu' && ids.has(hit.id)) addReference(resolve(src),ids.get(hit.id))
    }
  }
  let mentions
  return {title:work.title || '全部设定',workId:work.id,nodes,ids,links,maxDepth,localCount,
    mentions: () => mentions ??= detectMentions(records.map(({name,source}) => ({name,markdown:onlyText(source)}))) }
}
