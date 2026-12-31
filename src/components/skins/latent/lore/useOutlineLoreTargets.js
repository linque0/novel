import { computed } from 'vue'
import { doublelinkTitle } from '../../../../services/doublelink-titles.js'
import { indexReferenceTargets, referenceTargets } from '../../../../services/lore-core.js'
import { flattenRelations } from '../outline/canvas-relations.js'

// 仅索引双链菜单的标题，避免为了一个 [[词条]] 提取所有章节正文。
// 保留其他类别参与消歧，例如同名人物与设定不能自动指向其中一个。
function titleIndex(work, current) {
  const targets = [], workId = work.work.id
  for (const [kind, rows] of [
    ['mubu', work.mubuIndex.live], ['character', work.liveCharacters],
    ['chapter', work.liveChapters], ['snippet', work.liveSnippets]
  ]) {
    for (const row of rows) {
      if (row.workId !== workId || row.deletedAt) continue
      targets.push({ kind, id: row.id, title: doublelinkTitle(kind, row, work) })
      if (kind === 'chapter') targets.push({ kind: 'outline', id: row.id, title: '章纲 · ' + row.title })
    }
  }
  targets.push({ kind: 'outline', id: workId, title: '总纲' })
  for (const row of work.liveVolumes) {
    if (row.workId === workId) targets.push({ kind: 'outline', id: row.id, title: '卷纲 · ' + row.title })
  }
  for (const row of work.olnodes) {
    // 含有令牌的本节点全文不可能同时等于令牌标题。排除它使键入不触发全书重新索引。
    if (row.id === current?.id || row.workId !== workId || row.deletedAt || row.kind === 'arrow') continue
    targets.push({ kind: 'olnode', id: row.id, title: row.text || '大纲节点' })
  }
  return indexReferenceTargets(targets)
}

function attachedCitations(nodes) {
  const cites = new Map(), attached = new Map()
  function attach(nodeId, loreId) {
    if (!nodeId || !loreId) return
    if (!attached.has(nodeId)) attached.set(nodeId, new Set())
    attached.get(nodeId).add(loreId)
  }
  for (const n of nodes) {
    if (n.kind !== 'cite' || !/^mubu:[^<>\s]+$/.test(n.refId)) continue
    const id = n.refId.slice(5)
    cites.set(n.id, id)
    attach(n.id, id)
    attach(n.parentId, id)
  }
  if (cites.size) {
    for (const { owner, rel } of flattenRelations(nodes)) {
      const from = rel.fromJunction?.ownerId || owner.id
      const to = rel.toJunction?.ownerId || rel.toId
      attach(from, cites.get(to))
      attach(to, cites.get(from))
    }
  }
  return attached
}

function loreIds(n, attached, titles) {
  const ids = new Set(attached.get(n.id))
  const source = n.html || n.text || ''
  const legacy = source.includes('[[')
  if (legacy || source.includes('data-dl-target')) {
    for (const target of referenceTargets(n, [], legacy ? titles.value : null)) {
      if (target.kind === 'mubu') ids.add(target.id)
    }
  }
  return ids
}

export function useOutlineLoreTargets(node, work) {
  const titles = computed(() => titleIndex(work, node.value))
  const citations = computed(() => attachedCitations(work.olnodes.filter(n =>
    n.workId === work.work.id && !n.deletedAt && n.kind !== 'arrow')))
  return computed(() => {
    const n = node.value
    if (work.tab !== 'outline' || !n || n.deletedAt || !work.work?.id || n.workId !== work.work.id || work.work.deletedAt) return []
    const ids = loreIds(n, citations.value, titles)
    return Array.from(ids, id => {
      const row = work.mubuIndex.byId.get(id)
      const missing = !row || row.deletedAt || row.workId !== n.workId
      return { kind: 'mubu', id, missing: !!missing, title: missing ? '目标已删除' : doublelinkTitle('mubu', row, work) }
    })
  })
}

export function useLoreOutlineReferences(node, work) {
  const titles = computed(() => titleIndex(work))
  // 仅大纲及实际涉及的标题发生变化时重建。切换阅读中的设定只查一次 Map。
  const byLore = computed(() => {
    const nodes = work.liveOlnodes().filter(n => n.workId === work.work.id)
    const attached = attachedCitations(nodes), index = new Map()
    for (const n of nodes) {
      for (const id of loreIds(n, attached, titles)) {
        if (!index.has(id)) index.set(id, [])
        index.get(id).push(n)
      }
    }
    return index
  })
  return computed(() => {
    const n = node.value
    if (work.tab !== 'lore' || !n || n.deletedAt || !work.work?.id || n.workId !== work.work.id || work.work.deletedAt) return []
    return (byLore.value.get(n.id) || []).map(row => ({
      kind: 'olnode', id: row.id,
      title: row.title || row.text?.trim().slice(0, 36) || '大纲节点',
      excerpt: row.text?.slice(0, 160) || ''
    }))
  })
}
