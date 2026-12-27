// 目录与回收站共用规则。预览、事务复核均基于传入的同一份作品快照，无持久化副作用。
export const trashTables = ['works', 'volumes', 'chapters', 'characters', 'mubu', 'lore', 'snippets']
export const batchKey = (workId, batchId) => 'trashBatch:' + workId + ':' + batchId
export const byOrder = (a, b) => (a.sortOrder || 0) - (b.sortOrder || 0) || String(a.id).localeCompare(String(b.id))
const live = rows => rows.filter(row => !row.deletedAt)
const locationOf = { works: '书架', volumes: '章节目录', characters: '人物名录', lore: '设定', snippets: '灵感' }
const named = row => row?.title || row?.name || row?.text?.slice(0, 32) || '未命名'
const index = rows => new Map(rows.map(row => [row.id, row]))
const stale = () => { throw new Error('条目或归属已变更，请刷新后重试。') }

export function visibleRelations(characters, relations) {
  const ids = new Set(live(characters).map(row => row.id))
  return relations.filter(r => !r.deletedAt && ids.has(r.fromId) && ids.has(r.toId))
}

export function catalog({ volumes, chapters }) {
  const ordered = live(volumes).sort(byOrder)
  const groups = new Map(ordered.map(v => [v.id, []]))
  groups.set(null, [])
  for (const ch of live(chapters).sort(byOrder)) (groups.get(ch.volumeId) || groups.get(null)).push(ch)
  return { ordered, groups }
}

export function volumePlan(bundle, id, destination, position) {
  const { ordered, groups } = catalog(bundle)
  const at = ordered.findIndex(v => v.id === id)
  if (at < 0) stale()
  const targets = ordered.filter(v => v.id !== id).map(v => ({ id: v.id, title: named(v) }))
  targets.push({ id: null, title: '未分卷' })
  if (destination === undefined) destination = ordered[at - 1]?.id ?? ordered[at + 1]?.id ?? null
  const target = targets.find(v => v.id === destination)
  if (!target) stale()
  const first = at === 0 && (destination === (ordered[1]?.id ?? null))
  position = position || (first ? 'start' : 'end')
  if (!['start', 'end'].includes(position)) stale()
  const members = groups.get(id)
  const into = groups.get(destination)
  const preview = position === 'start' ? [...members, ...into] : [...into, ...members]
  const stamp = JSON.stringify([ordered.map(v => [v.id, v.title]), position, destination,
    preview.map(c => [c.id, c.volumeId, c.title, c.placementId])])
  return { id, title: named(ordered[at]), at, targets, target, position, members, preview, stamp }
}

function reorder(rows, volumeId, manualId, token) {
  return rows.flatMap((row, i) => {
    const moved = row.id === manualId
    const sortOrder = i * 1000
    const patch = { sortOrder }
    if (volumeId !== undefined && row.volumeId !== volumeId) patch.volumeId = volumeId
    if (moved) {
      patch.placementId = token
      patch.placementKind = 'volumeId' in patch ? 'move' : 'order'
    }
    return moved || 'volumeId' in patch || row.sortOrder !== sortOrder ? [{ id: row.id, ...patch }] : []
  })
}

// 仅显式拖动的章节换 placementId，同组自动重排的邻章沿用原标记。
export function planChapterMove(bundle, { id, target, mode, reference }, token) {
  const { groups } = catalog(bundle)
  if (target === 'orphans') target = null
  const source = [...groups].find(([, rows]) => rows.some(c => c.id === id))
  if (!source || !groups.has(target) || !['inside', 'before', 'after'].includes(mode)) return []
  const [origin, siblings] = source
  const moved = siblings.find(c => c.id === id)
  const original = groups.get(target)
  const next = original.filter(c => c.id !== id)
  let at = next.length
  if (mode !== 'inside') {
    const anchor = next.findIndex(c => c.id === reference)
    if (anchor < 0) return []
    at = anchor + Number(mode === 'after')
  }
  next.splice(at, 0, moved)
  if (origin === target && next.every((c, i) => original[i] === c)) return []
  return [
    ...reorder(next, target, id, token),
    ...(origin === target ? [] : reorder(siblings.filter(c => c.id !== id), origin))
  ]
}

export function planVolumeOrder(bundle, ids) {
  const volumes = index(live(bundle.volumes))
  if (new Set(ids).size !== volumes.size || ids.length !== volumes.size || ids.some(id => !volumes.has(id))) stale()
  return reorder(ids.map(id => volumes.get(id)))
}

export function branchRows(rows, root) {
  const children = new Map()
  for (const node of rows) {
    if (node.workId !== root.workId || !!node.deletedAt !== !!root.deletedAt) continue
    if (root.deletedAt && (node.trashBatchId !== root.trashBatchId || node.deletedAt !== root.deletedAt)) continue
    if (!children.has(node.parentId)) children.set(node.parentId, [])
    children.get(node.parentId).push(node)
  }
  const result = [root], visited = new Set([root.id])
  for (const row of result) for (const child of children.get(row.id) || []) {
    if (visited.has(child.id)) continue
    visited.add(child.id)
    result.push(child)
  }
  return result
}

function parentPath(nodes, row) {
  const names = [], seen = new Set([row.id])
  let parent = nodes.get(row.parentId)
  while (parent && parent.workId === row.workId && !seen.has(parent.id)) {
    seen.add(parent.id)
    names.unshift(named(parent))
    parent = nodes.get(parent.parentId)
  }
  return names.join(' / ') || '设定根目录'
}

export function workImpact(bundle) {
  const count = table => live(bundle[table]).length
  const counts = [count('volumes'), count('chapters'), count('characters'), count('mubu') + count('lore'), count('snippets')]
  const [v, c, p, l, s] = counts
  return {
    title: named(bundle.work),
    total: counts.reduce((a, b) => a + b, 0),
    text: v + ' 卷、' + c + ' 章、' + p + ' 位人物、' + l + ' 条设定和 ' + s + ' 条灵感'
  }
}

export function planRemoval(bundle, request, batchId, time) {
  const { work } = bundle
  const { table, id, action = 'delete' } = request
  if (!work || work.deletedAt || work.id !== request.workId || !trashTables.includes(table)) stale()
  const row = table === 'works' ? work : bundle[table].find(r => r.id === id && r.workId === work.id)
  if (!row || row.id !== id || row.deletedAt || (request.name && named(row) !== request.name)) stale()
  const batch = { id: batchId, workId: work.id, table, rootId: id, action, time, path: locationOf[table] }
  const mark = r => ({ id: r.id, deletedAt: time, trashBatchId: batchId })
  const changes = { [table]: [mark(row)] }
  if (table === 'works') {
    batch.impact = workImpact(bundle)
    if (batch.impact.text !== request.impact) stale()
  } else if (table === 'volumes') {
    const plan = volumePlan(bundle, id, request.target, request.position)
    if (plan.stamp !== request.stamp || !['dissolve', 'delete'].includes(action)) stale()
    const refs = new Set([id, ...plan.members.map(c => c.id)])
    const references = rows => rows.filter(r => refs.has(r.refId) && !r.deletedAt)
      .map(({ id, refId, parentId }) => ({ id, refId, parentId }))
    const volumes = live(bundle.volumes).sort(byOrder)
    Object.assign(batch, {
      volume: { ...row }, at: plan.at, previousId: volumes[plan.at - 1]?.id, nextId: volumes[plan.at + 1]?.id,
      target: action === 'dissolve' ? plan.target : null, position: plan.position,
      members: plan.members.map(({ id, title, sortOrder, volumeId, placementId }) => ({ id, title, sortOrder, volumeId, placementId })),
      outlines: references(bundle.outlines), olnodes: references(bundle.olnodes)
    })
    // 软删期间保留原 refId，不能递归剪掉其他画布模块、关系与章纲。
    changes.chapters = action === 'dissolve' ? reorder(plan.preview, plan.target.id) : plan.members.map(mark)
  } else if (table === 'chapters') {
    batch.path = bundle.volumes.find(v => v.id === row.volumeId)?.title || '未分卷'
    const { groups } = catalog(bundle)
    const siblings = groups.get(row.volumeId) || groups.get(null)
    const at = siblings.findIndex(ch => ch.id === id)
    batch.previousId = siblings[at - 1]?.id
    batch.nextId = siblings[at + 1]?.id
    changes.chapters[0].placementId = batchId
    changes.chapters[0].placementKind = 'delete'
  } else if (table === 'mubu') {
    const branch = branchRows(bundle.mubu, row)
    const nodes = index(bundle.mubu)
    batch.path = parentPath(nodes, row)
    batch.members = branch.map(n => ({ id: n.id, parentId: n.parentId, title: named(n) }))
    if (request.ids && JSON.stringify(branch.map(n => n.id).sort()) !== JSON.stringify([...request.ids].sort())) stale()
    changes.mubu = branch.map(mark)
  } else if (table === 'characters') {
    batch.relationIds = bundle.relations.filter(r => r.fromId === id || r.toId === id).map(r => r.id)
  }
  return { changes, batch }
}

export function batchFor(row, table, batches, members) {
  const workId = table === 'works' ? row.id : row.workId
  const batch = row.trashBatchId && batches.get(batchKey(workId, row.trashBatchId))
  if (batch?.workId !== workId || batch.table !== table || batch.id !== row.trashBatchId) return null
  if (batch.rootId === row.id) return batch
  if (table === 'mubu' && (members ? members.has(row.id) : batch.members?.some(m => m.id === row.id))) return batch
  return null
}

function volumeChoices(bundle, batch) {
  const byId = index(bundle.chapters), volumes = index(live(bundle.volumes))
  const seen = new Set()
  return (batch?.members || []).flatMap(member => {
    if (seen.has(member.id)) return []
    seen.add(member.id)
    const ch = byId.get(member.id)
    const missing = !ch || ch.workId !== batch.workId
    const ownDelete = !missing && batch.action === 'delete' && ch.deletedAt && ch.trashBatchId === batch.id
    const volume = !missing && volumes.get(ch.volumeId)
    let reason = ''
    if (missing) reason = '已彻底删除或不属于此作品'
    else if (ownDelete) reason = '随本卷删除'
    else if (ch.deletedAt) reason = '已另行删除，勾选将同时恢复'
    else if (ch.placementId !== member.placementId) {
      reason = ({ order: '已主动调序', move: '已主动移卷', delete: '曾单独删除' })[ch.placementKind] || '已重新安排'
    } else if (batch.action === 'delete' || (ch.volumeId ?? null) !== batch.target?.id) reason = '归属已改变'
    const state = missing ? 'missing' : JSON.stringify([ch.volumeId, !!volume, ch.placementId, ch.trashBatchId, ch.deletedAt])
    return [{
      id: member.id, title: named(missing ? member : ch), state,
      current: missing ? '' : ch.deletedAt ? '回收站' : volume?.title || '未分卷',
      disabled: missing, checked: !!ownDelete || !reason, reason: reason || '按原顺序带回，保留最新正文'
    }]
  })
}

export function deletedTarget(bundle, record) {
  const { table, workId, id, deletedAt, trashBatchId } = record
  if (!trashTables.includes(table) || bundle.work?.id !== workId) stale()
  if (table !== 'works' && bundle.work.deletedAt) throw new Error('请先恢复所属作品。')
  const row = table === 'works' ? bundle.work : bundle[table].find(r => r.id === id && r.workId === workId)
  if (!row || row.id !== id || !row.deletedAt || row.deletedAt !== deletedAt || row.trashBatchId !== trashBatchId) stale()
  return row
}

export function recoveryPlan(bundle, record, batch) {
  const row = deletedTarget(bundle, record)
  const { table } = record
  const plan = { note: '', choices: [], ids: [row.id] }
  if (table === 'volumes') {
    plan.note = batch ? '只带回勾选的章节，未勾选的章节维持现状。' : '缺少原分卷批次记录，只恢复空卷，不推测原成员。'
    plan.choices = volumeChoices(bundle, batch)
  } else if (table === 'mubu') {
    plan.ids = branchRows(bundle.mubu, row).map(n => n.id).sort()
    if (row.trashMissingParent || (row.parentId && !bundle.mubu.some(n => n.id === row.parentId && !n.deletedAt))) {
      plan.note = '原父级已不存在，将恢复到设定根目录，成为独立设定集。'
      plan.root = true
    }
  } else if (table === 'chapters' && row.volumeId && !bundle.volumes.some(v => v.id === row.volumeId && !v.deletedAt)) {
    plan.note = '原卷不可用，将恢复到未分卷末尾。'
    plan.root = true
  } else if (table === 'characters' && !batch) {
    plan.note = '旧记录中已被物理删除的关系和坐标无法自动重建。'
  } else if (table === 'works') {
    plan.note = '只重新启用作品，此前单独删除的内容仍留在回收站。'
  }
  return plan
}

// 结构更新后仅重置有归属变化的选项。正文、标题及自动重编号不参与比较。
export function reconcileRecovery(previous, latest) {
  if (!previous) return latest
  const old = index(previous.choices)
  const changed = []
  const choices = latest.choices.map(choice => {
    const before = old.get(choice.id)
    if (before?.state === choice.state) return { ...choice, checked: before.checked }
    changed.push(choice.title)
    return { ...choice, changed: true }
  })
  if (changed.length || old.size !== choices.length || latest.note !== previous.note || JSON.stringify(previous.ids) !== JSON.stringify(latest.ids)) {
    return { ...latest, choices, conflict: changed.length ? '请重新核对归属有变化的章节：' + changed.join('、') : '恢复位置或子项已变化，请重新确认。' }
  }
  return { ...latest, choices }
}

// 原位被占用时优先插到仍在本卷的原后章之前，其次放在原前章之后。
// 整卷分次恢复可能跳过多章，需沿完整批次寻找最近的可用参照。
function restoreChapter(bundle, row, batch, restored) {
  const siblings = catalog(bundle).groups.get(row.volumeId ?? null)
  const collision = siblings.findIndex(ch => (ch.sortOrder || 0) === (row.sortOrder || 0))
  if (collision < 0) return [restored]
  const positions = new Map(siblings.map((ch, i) => [ch.id, i]))
  const original = batch?.table === 'volumes'
    ? batch.members.map(ch => ch.id)
    : [batch?.previousId, row.id, batch?.nextId]
  const at = original.indexOf(row.id)
  const next = original.slice(at + 1).find(id => positions.has(id))
  const previous = original.slice(0, at).findLast(id => positions.has(id))
  const insert = next ? positions.get(next) : previous ? positions.get(previous) + 1 : collision
  siblings.splice(insert, 0, row)
  return siblings.flatMap((ch, i) => {
    const sortOrder = i * 1000
    if (ch.id === row.id) return [{ ...restored, sortOrder }]
    return ch.sortOrder === sortOrder ? [] : [{ id: ch.id, sortOrder }]
  })
}

export function planRecovery(bundle, record, batch, previous, token) {
  const row = deletedTarget(bundle, record)
  const plan = reconcileRecovery(previous, recoveryPlan(bundle, record, batch))
  if (plan.conflict || (!previous && (plan.note || plan.choices.length))) return { review: plan }
  const restore = id => ({ id, deletedAt: null, trashBatchId: null })
  const changes = { [record.table]: plan.ids.map(restore) }
  if (record.table === 'mubu' && plan.root) {
    Object.assign(changes.mubu.find(n => n.id === row.id), { parentId: null, trashMissingParent: false })
  } else if (record.table === 'chapters' && plan.root) {
    const orphans = catalog(bundle).groups.get(null)
    Object.assign(changes.chapters[0], { volumeId: null, sortOrder: (orphans.at(-1)?.sortOrder ?? -1000) + 1000 })
  } else if (record.table === 'chapters') {
    changes.chapters = restoreChapter(bundle, row, batch, changes.chapters[0])
  } else if (record.table === 'volumes') {
    const { ordered, groups } = catalog(bundle)
    const before = ordered.findIndex(v => v.id === batch?.previousId)
    const after = ordered.findIndex(v => v.id === batch?.nextId)
    const original = batch?.at ?? ordered.filter(v => v.sortOrder < row.sortOrder).length
    ordered.splice(after >= 0 ? after : before >= 0 ? before + 1 : original, 0, row)
    changes.volumes = ordered.flatMap((v, i) => v.id === row.id ? [{ ...restore(v.id), sortOrder: i * 1000 }]
      : v.sortOrder !== i * 1000 ? [{ id: v.id, sortOrder: i * 1000 }] : [])
    const chosen = plan.choices.filter(c => c.checked && !c.disabled)
    const ids = new Set(chosen.map(c => c.id))
    // 保留未勾选章节的位置。旧批次序号缺失或重复时，按完整成员表编号。
    const members = batch?.members || []
    const orderedRanks = members.every((m, i) => Number.isFinite(m.sortOrder) && (!i || m.sortOrder > members[i - 1].sortOrder))
    const ranks = new Map(members.map((m, i) => [m.id, orderedRanks ? m.sortOrder : i * 1000]))
    changes.chapters = chosen.map(c => ({
      ...restore(c.id), volumeId: row.id, sortOrder: ranks.get(c.id), placementId: token, placementKind: 'move'
    }))
    // 旧库中指向已删卷的活章属于未分卷，不能因恢复卷而被自动吸回。
    for (const ch of groups.get(null)) {
      if (ch.volumeId === row.id && !ids.has(ch.id)) changes.chapters.push({ id: ch.id, volumeId: null })
    }
  }
  return { changes }
}

// 由叶到根累计同批子项数。一次索引整棵树，避免在回收站逐行扫描全库。
function branchCounts(nodes) {
  const remaining = new Map(), sizes = new Map(), parents = new Map()
  for (const node of nodes.values()) {
    if (!node.deletedAt) continue
    const parent = nodes.get(node.parentId)
    sizes.set(node.id, 0)
    if (!parent || parent.workId !== node.workId || parent.trashBatchId !== node.trashBatchId ||
        parent.deletedAt !== node.deletedAt) continue
    parents.set(node.id, parent.id)
    remaining.set(parent.id, (remaining.get(parent.id) || 0) + 1)
  }
  const leaves = [...sizes.keys()].filter(id => !remaining.has(id))
  for (const id of leaves) {
    const parent = parents.get(id)
    if (!parent) continue
    sizes.set(parent, sizes.get(parent) + sizes.get(id) + 1)
    remaining.set(parent, remaining.get(parent) - 1)
    if (!remaining.get(parent)) leaves.push(parent)
  }
  return sizes
}

export function trashListing(data, batches) {
  const works = index(data.works), volumes = index(data.volumes), nodes = index(data.mubu)
  const descendants = branchCounts(nodes)
  const subtrees = new Map()
  const workNames = new Map()
  for (const work of works.values()) workNames.set(named(work), (workNames.get(named(work)) || 0) + 1)
  for (const [key, batch] of batches) {
    if (batch?.table === 'mubu' && Array.isArray(batch.members)) subtrees.set(key, index(batch.members))
  }
  const rows = []
  const workTotals = new Map()
  for (const table of trashTables.slice(1)) for (const row of data[table]) {
    if (!row.deletedAt) workTotals.set(row.workId, (workTotals.get(row.workId) || 0) + 1)
  }
  for (const table of trashTables) for (const row of data[table]) {
    if (!row.deletedAt) continue
    const workId = table === 'works' ? row.id : row.workId
    const work = works.get(workId)
    const subtree = subtrees.get(batchKey(workId, row.trashBatchId))
    const batch = batchFor(row, table, batches, subtree)
    const kind = table === 'mubu' ? 'lore' : table
    let path = batch?.path || locationOf[table] || '作品根目录'
    let childCount = 0
    if (table === 'works') childCount = workTotals.get(workId) || 0
    if (table === 'volumes') childCount = batch?.members?.length || 0
    if (table === 'chapters') {
      const vol = volumes.get(row.volumeId)
      path = batch?.path || (vol?.workId === workId ? named(vol) : '未分卷')
    }
    if (table === 'mubu') {
      if (batch && subtree) {
        const parts = []
        const seen = new Set([row.id])
        let parent = subtree.get(subtree.get(row.id)?.parentId)
        while (parent && !seen.has(parent.id)) {
          parts.unshift(parent.title)
          seen.add(parent.id)
          parent = subtree.get(parent.parentId)
        }
        path = [batch.path, ...parts].join(' / ')
      } else path = parentPath(nodes, row)
      childCount = descendants.get(row.id) || 0
    }
    const raw = { id: row.id, workId, deletedAt: row.deletedAt, trashBatchId: row.trashBatchId }
    rows.push({
      ...raw, raw, kind, table, path, childCount,
      work: !work ? '作品不存在' : workNames.get(named(work)) > 1 ? named(work) + ' · ' + workId.slice(0, 8) : named(work),
      blocked: !work || (table !== 'works' && !!work.deletedAt), canPurge: !['works', 'volumes'].includes(table),
      name: table === 'snippets' ? String(row.content || '未命名灵感').slice(0, 24) : named(row),
      legacy: !batch, action: batch?.action, target: batch?.target?.title
    })
  }
  const stamp = row => Number(row.deletedAt) || Date.parse(row.deletedAt) || 0
  return rows.sort((a, b) => stamp(b) - stamp(a))
}

// 同一设定表可能同时包含彻底删除的节点和保留的异批子项，广播两组主键的并集。
export function changedKeys(result) {
  const keys = { ...result.removed }
  for (const [table, rows] of Object.entries(result.saved || {})) {
    keys[table] = [...new Set([...(keys[table] || []), ...rows.map(r => r.id)])]
  }
  return keys
}
