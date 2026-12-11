import { ENTRY_WEIGHT_ORDER, resolveEntryWeight } from '../lore-weights.js'
import { tokens } from '../project/text.js'

const idOrder = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0
const live = rows => (rows || []).filter(row => !row.deletedAt)
const values = value => Array.isArray(value) ? value.flatMap(values) : typeof value === 'string' ? value.split(/[、,，;；|]/).map(x => x.trim()).filter(Boolean) : []
const titleOf = row => String(row.title || row.text || '').split('\n')[0].trim()
const grams = value => {
  const words = String(value).toLowerCase().match(/[a-z0-9]+|\p{Script=Han}+/gu) || []
  return new Set(words.flatMap(word => /^\p{Script=Han}{2,}$/u.test(word)
    ? Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2)) : [word]))
}
const safePattern = value => value.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')
const mentions = (query, term) => /^[\w .-]+$/.test(term)
  ? new RegExp('(?:^|\\W)' + safePattern(term) + '(?:\\W|$)', 'i').test(query)
  : query.includes(term)

export function loreConstraintAdapter(work, { query = '', linkIds = [], locked = [], exclude = [], budget = 1800, vectorScores = {} } = {}) {
  const all = new Map(live(work.mubu).map(node => [node.id, node]))
  const pathOf = node => {
    const parts = [], seen = new Set()
    for (let p = node; p && !seen.has(p.id); p = all.get(p.parentId)) {
      seen.add(p.id)
      if (titleOf(p)) parts.unshift(titleOf(p))
    }
    return parts.join(' > ')
  }
  const rows = [...all.values()].filter(node => node.text?.trim()).map(node => ({
    id: node.id, path: pathOf(node), text: node.text,
    weight: resolveEntryWeight(node, work.mubuTagMeta),
    terms: [titleOf(node), ...values(node.aliases), ...values(node.keywords), ...values(node.tags)].filter(Boolean),
  })).sort(idOrder)
  const names = new Set(Array.from(query.matchAll(/\[\[([^\]]+)\]\]/g), m => m[1].trim()))
  const picked = new Set(locked), excluded = new Set(exclude)
  const explicit = row => picked.has(row.id) || linkIds.includes(row.id) || row.terms.some(term => names.has(term))
  const direct = rows.filter(row => !excluded.has(row.id) &&
    (explicit(row) || (row.weight === 'key' && row.terms.some(term => mentions(query, term)))))
  const distance = new Map(direct.map(row => [row.id, 0]))
  for (const row of rows.filter(row => row.weight === 'core' && row.terms.some(term => mentions(query, term)))) distance.set(row.id, 0)
  const edges = live(work.lorelinks).filter(edge => edge.fromKind === 'mubu' && edge.toKind === 'mubu')
  for (let depth = 0; depth < 2; depth++) {
    for (const edge of edges) {
      if (distance.get(edge.fromId) === depth && !distance.has(edge.toId) && !excluded.has(edge.toId)) distance.set(edge.toId, depth + 1)
      if (distance.get(edge.toId) === depth && !distance.has(edge.fromId) && !excluded.has(edge.fromId)) distance.set(edge.fromId, depth + 1)
    }
  }
  const record = ({ id, path, text, weight }) => ({ id, path, text, weight })
  const core = rows.filter(row => row.weight === 'core').map(record)
  const related = rows.filter(row => row.weight !== 'core' && !excluded.has(row.id) && distance.has(row.id) &&
    (row.weight !== 'trivial' || explicit(row))).sort((a, b) => distance.get(a.id) - distance.get(b.id) || idOrder(a, b))
  const queryTerms = grams(query)
  const supplemental = rows.filter(row => !excluded.has(row.id) && !distance.has(row.id) && ['standard', 'accent'].includes(row.weight))
    .map(row => {
      const common = [...grams(row.path + ' ' + row.text.slice(0, 240))].filter(word => queryTerms.has(word)).length
      const score = common + 4 * Number(vectorScores[row.id] || 0) + (row.terms.some(term => mentions(query, term)) ? 4 : 0)
      return { row, score: score >= 3 ? score + (ENTRY_WEIGHT_ORDER.length - ENTRY_WEIGHT_ORDER.indexOf(row.weight)) / 10 : 0 }
    }).filter(x => x.score > 0).sort((a, b) => b.score - a.score || idOrder(a.row, b.row)).map(x => x.row)
  let available = budget
  const take = list => list.filter(row => {
    const cost = tokens(JSON.stringify(record(row)))
    if (!explicit(row) && cost > available) return false
    available -= cost
    return true
  }).map(record)
  return { core, related: take(related), supplemental: take(supplemental), options: rows.map(({ id, path, weight }) => ({ id, path, weight })) }
}

export function shallowOutline(work, chapterId, order) {
  const nodes = live(work.olnodes).filter(node => node.outlineNature !== 'written')
  const byId = new Map(nodes.map(node => [node.id, node]))
  const chapterAt = new Map(order.map((id, i) => [id, i]))
  const owner = node => {
    if (node.kind === 'cite') return undefined
    const seen = new Set()
    for (let current = node; current && !seen.has(current.id); current = byId.get(current.parentId)) {
      if (chapterAt.has(current.refId)) return current.refId
      seen.add(current.id)
    }
    return undefined
  }
  const row = node => ({ id: node.id, title: node.title, text: node.text })
  const current = nodes.filter(node => owner(node) === chapterId)
  const choices = new Set(current.map(node => node.id))
  const characterIds = [...new Set(nodes.filter(node => node.kind === 'cite' && choices.has(node.parentId) &&
    node.refId?.startsWith('character:')).map(node => node.refId.slice('character:'.length)))]
  const forbidden = nodes.filter(node => chapterAt.get(owner(node)) > chapterAt.get(chapterId))
    .sort((a, b) => chapterAt.get(owner(a)) - chapterAt.get(owner(b)) || idOrder(a, b)).slice(0, 12)
  return { current: current.map(row), forbidden: forbidden.map(row), characterIds }
}

export function characterConstraintAdapter(work, { query = '', outlineIds = [], locked = [], exclude = [], povId, states = [], order = [], chapterId, previous = [] } = {}) {
  const chars = live(work.characters).sort(idOrder)
  const active = chars.filter(char => char.id === povId || (!exclude.includes(char.id) &&
    (locked.includes(char.id) || outlineIds.includes(char.id) || [char.name, ...values(char.aliases)].some(name => name && mentions(query, name)))))
  const fieldsFor = char => Object.entries(char.fields || {}).filter(([, value]) => value !== null && value !== '')
  const fieldSubset = (char, pattern) => Object.fromEntries(fieldsFor(char).filter(([key]) => pattern.test(key)))
  const profile = char => ({
    id: char.id, name: char.name, aliases: values(char.aliases), role: char.role,
    voice: fieldSubset(char, /声线|口癖|称谓|语言|对白|说话|性格|行为|底线|红线|原则|voice|dialogue|personality|boundary/i),
    profile: String(char.content || '').slice(0, 500),
  })
  const ids = new Set(active.map(char => char.id))
  const cutoff = order.indexOf(chapterId)
  const contacts = live(work.relations).filter(edge => {
    if (!ids.has(edge.fromId) || !ids.has(edge.toId)) return false
    const start = order.indexOf(edge.effectiveChapterId)
    const end = order.indexOf(edge.endChapterId)
    return (!edge.effectiveChapterId || (start >= 0 && start <= cutoff)) && (end < 0 || end > cutoff)
  }).map(({ fromId, toId, label, description, notes }) => ({ fromId, toId, label, description:description || notes }))
  const lastMention = char => Math.max(...[char.name, ...values(char.aliases)].filter(Boolean).map(name => query.lastIndexOf(name)), -1)
  const inferred = active.map(char => ({ char, at:lastMention(char) })).filter(item => item.at >= 0).sort((a,b) => b.at-a.at)
  const pov = active.find(char => char.id === povId) || (inferred[0]?.at !== inferred[1]?.at ? inferred[0]?.char : null)
  const dynamic = active.map(char => {
    const state = states.find(x => x.entityId === 'character:' + char.id)?.states || {}
    const items = Object.fromEntries(Object.entries(state).filter(([key]) => /物品|持有|背包|装备|inventory|item/i.test(key)))
    return { ...profile(char),
      state: Object.fromEntries(Object.entries(state).filter(([key]) => !/知情|知识|秘密|know|secret|物品|持有|背包|装备|inventory|item/i.test(key))),
      inventory: Object.keys(items).length ? items : { authorReference: fieldSubset(char, /物品|持有|背包|装备|inventory|item/i) },
      stateReference: fieldSubset(char, /伤势|体力|状态|立场|情绪|status|injur|mood|stance/i),
    }
  })
  const knowledge = pov ? states.find(x => x.entityId === 'character:' + pov.id)?.states : null
  const povKnown = Object.fromEntries(Object.entries(knowledge || {}).filter(([key]) => /知情|知识|记忆|know|memory/i.test(key)))
  const knownToPov = fact => !!pov && fact.knownBy?.includes(pov.id)
  const anonymousFacts = previous.filter(fact => !knownToPov(fact))
  return {
    static: chars.filter(char => /主角|核心|protagonist|main/i.test(String(char.role || '') + ' ' + (char.tags || []))).map(profile),
    dynamic, contacts, options: chars.map(({ id, name }) => ({ id, name })),
    perspective: { pov: pov?.name || '沿用光标前的叙述视角；无前文时按作者指令确定', known: [...Object.values(povKnown), ...previous.filter(knownToPov)],
      narratorOnly: anonymousFacts, policy: '无明确正文证据的秘密一律不视为视角人物已知。大纲是计划，仅供编排；不可写成已有记忆。' },
  }
}
