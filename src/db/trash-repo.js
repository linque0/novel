import {
  trashTables, batchKey, batchFor, workImpact, planRemoval, deletedTarget, recoveryPlan,
  planRecovery, planChapterMove, planVolumeOrder, trashListing
} from '../services/recycle-core.js'

// 每次只加载目标作品及本操作涉及的表。读、复核、写批次和结构变更均在同一事务。
// 工厂参数允许纯内存事务测试，组件只通过 repo.js 暴露的实例访问。
const related = {
  works: trashTables.slice(1),
  volumes: ['volumes', 'chapters', 'outlines', 'olnodes'],
  chapters: ['volumes', 'chapters'],
  characters: ['characters', 'relations'],
  mubu: ['mubu'], lore: ['lore'], snippets: ['snippets']
}
const cleanup = {
  chapters: ['annotations', 'bookmarks'], characters: ['lorelinks'], mubu: ['lorelinks']
}
const clone = value => JSON.parse(JSON.stringify(value))
const idsOf = rows => rows.map(row => row.id)
const check = ok => { if (!ok) throw new Error('作品或条目发生变化，请刷新后重试。') }

export function createTrashRepository(db, uid, now) {
  const transaction = (mode, names, run) => db.transaction(mode, [...new Set(names)].map(t => db.table(t)), run)
  const scoped = (table, workId) => db.table(table).where('workId').equals(workId).toArray()

  function withWork(mode, record, run, purge = false) {
    const { workId, table } = record
    check(workId && trashTables.includes(table))
    const tables = [...related[table], ...(purge ? cleanup[table] || [] : [])]
    const dependent = purge ? ['links', ...(table === 'chapters' ? ['revisions'] : [])] : []
    return transaction(mode, ['works', 'appconfig', ...tables, ...dependent], async () => {
      const work = await db.works.get(workId)
      check(work && (table === 'works' || !work.deletedAt))
      const bundle = { work }
      await Promise.all(tables.map(async t => { bundle[t] = await scoped(t, workId) }))
      return run(bundle)
    })
  }

  async function batchOf(bundle, record) {
    const row = deletedTarget(bundle, record)
    if (!row.trashBatchId) return null
    const key = batchKey(record.workId, row.trashBatchId)
    const config = await db.appconfig.get(key)
    const batch = config?.value
    if (record.table === 'chapters' && batch?.table === 'volumes' && batch.action === 'delete' &&
        batch.workId === record.workId && batch.id === row.trashBatchId && batch.rootId === row.volumeId &&
        batch.members?.some(ch => ch.id === row.id)) return batch
    return batchFor(row, record.table, new Map([[key, config?.value]]))
  }

  // 未恢复的同批章节仍需要原邻章信息。卷和最后一章均离开回收站后再释放批次。
  async function releaseBatch(bundle, batch, record, clearedChapters) {
    if (!batch) return
    if (batch.table === 'volumes' && batch.action === 'delete') {
      if (bundle.volumes.some(v => v.trashBatchId === batch.id && !(record.table === 'volumes' && v.id === record.id))) return
      if (bundle.chapters.some(c => c.trashBatchId === batch.id && !clearedChapters.has(c.id))) return
    } else if (batch.rootId !== record.id && !(batch.table === 'chapters' && clearedChapters.has(batch.rootId))) return
    await db.appconfig.delete(batchKey(bundle.work.id, batch.id))
  }

  async function persist(bundle, changes, time) {
    const saved = {}
    for (const [table, patches] of Object.entries(changes)) {
      if (!patches.length) continue
      const originals = new Map((table === 'works' ? [bundle.work] : bundle[table]).map(row => [row.id, row]))
      const rows = patches.map(patch => {
        const row = originals.get(patch.id)
        check(row && (table === 'works' || row.workId === bundle.work.id))
        return { ...row, ...patch, updatedAt: time }
      })
      await db.table(table).bulkPut(rows)
      const confirmed = await db.table(table).bulkGet(idsOf(rows))
      check(confirmed.every((row, i) => row && Object.entries(patches[i]).every(([k, v]) => row[k] === v)))
      saved[table] = confirmed
    }
    return { workId: bundle.work.id, saved }
  }

  function remove(request) {
    return withWork('rw', request, async bundle => {
      const time = now()
      const { changes, batch } = planRemoval(bundle, request, uid(), time)
      await db.appconfig.add({ key: batchKey(request.workId, batch.id), value: batch })
      return persist(bundle, changes, time)
    })
  }

  // 目录排序只改目标行和必要的同级顺序，不通过分散的防抖写入分批提交。
  function arrange(workId, command) {
    return withWork('rw', { workId, table: 'chapters' }, bundle => {
      const changes = command.volumes
        ? { volumes: planVolumeOrder(bundle, command.volumes) }
        : { chapters: planChapterMove(bundle, command, uid()) }
      return persist(bundle, changes, now())
    })
  }

  function preview(record) {
    return withWork('r', record, async bundle => recoveryPlan(bundle, record, await batchOf(bundle, record)))
  }

  function restore(record, previous) {
    return withWork('rw', record, async bundle => {
      const batch = await batchOf(bundle, record)
      const result = planRecovery(bundle, record, batch, previous, uid())
      if (result.review) return result
      const stored = await persist(bundle, result.changes, now())
      const restored = new Set((result.changes.chapters || []).filter(c => c.deletedAt === null).map(c => c.id))
      // 手动带回另行删除的章节时也检查其原批次，每个批次只处理一次。
      if (record.table === 'volumes') {
        const visited = new Set([batch?.id])
        for (const ch of bundle.chapters) {
          if (!restored.has(ch.id) || !ch.trashBatchId || visited.has(ch.trashBatchId)) continue
          visited.add(ch.trashBatchId)
          const other = await batchOf(bundle, { ...ch, table: 'chapters' })
          await releaseBatch(bundle, other, record, restored)
        }
      }
      await releaseBatch(bundle, batch, record, restored)
      return stored
    })
  }

  function purge(record) {
    check(!['works', 'volumes'].includes(record.table))
    return withWork('rw', record, async bundle => {
      const { workId, table, id } = record
      const batch = await batchOf(bundle, record)
      const { ids } = recoveryPlan(bundle, record, batch)
      if (record.childCount != null && table === 'mubu') check(ids.length === record.childCount + 1)
      const removed = { [table]: ids }
      const targets = new Set(ids)
      const type = { characters: 'character', mubu: 'mubu', lore: 'lore', chapters: 'chapter', snippets: 'snippet' }[table]
      const links = await db.links.where('[entityType+entityId]').anyOf(ids.map(key => [type, key])).toArray()
      removed.links = idsOf(links)
      let saved = {}
      if (table === 'mubu') {
        // 先前单独删除的分支不得级联清掉。解除失效父引用，仍要求恢复前核对位置。
        const detached = bundle.mubu.filter(n => !targets.has(n.id) && targets.has(n.parentId))
        check(detached.every(n => n.deletedAt))
        if (detached.length) {
          saved = (await persist(bundle, {
            mubu: detached.map(n => ({ id: n.id, parentId: null, trashMissingParent: true }))
          }, now())).saved
        }
      }
      if (table === 'chapters') {
        const revisions = await db.revisions.where('[entityType+entityId]').equals(['chapter', id]).toArray()
        removed.revisions = idsOf(revisions.filter(r => !r.workId || r.workId === workId))
        removed.annotations = idsOf(bundle.annotations.filter(a => a.chapterId === id))
        if (removed.annotations.length) {
          const notes = await db.links.where('[entityType+entityId]').anyOf(removed.annotations.map(key => ['annotation', key])).toArray()
          removed.links.push(...idsOf(notes))
        }
        removed.bookmarks = idsOf(bundle.bookmarks.filter(b => b.targetId === id))
      }
      if (table === 'characters') {
        removed.relations = idsOf(bundle.relations.filter(r => r.fromId === id || r.toId === id))
        const layout = await db.appconfig.get('charGraph:' + workId)
        if (layout?.value) {
          const positions = layout.value.positions || layout.value
          delete positions[id]
          await db.appconfig.put(layout)
        }
      }
      if (table === 'characters' || table === 'mubu') {
        const kind = table === 'characters' ? 'character' : 'mubu'
        removed.lorelinks = idsOf(bundle.lorelinks.filter(l =>
          (l.fromKind === kind && targets.has(l.fromId)) || (l.toKind === kind && targets.has(l.toId))))
      }
      for (const [name, keys] of Object.entries(removed)) {
        if (keys.length) await db.table(name).bulkDelete(keys)
      }
      await releaseBatch(bundle, batch, record, targets)
      return { workId, removed, saved }
    }, true)
  }

  function library(includeRows = false) {
    return transaction('r', [...trashTables, 'appconfig'], async () => {
      const data = {}
      await Promise.all(trashTables.map(async name => { data[name] = await db.table(name).toArray() }))
      if (includeRows) {
        const configs = await db.appconfig.where('key').startsWith('trashBatch:').toArray()
        return trashListing(data, new Map(configs.map(c => [c.key, c.value])))
      }
      const works = data.works.filter(w => !w.deletedAt)
      const visible = new Set(idsOf(works))
      const active = table => data[table].filter(r => !r.deletedAt && visible.has(r.workId))
      return {
        works, chapters: active('chapters'), characters: active('characters'), lore: [...active('mubu'), ...active('lore')],
        trash: trashTables.flatMap(name => data[name].filter(r => r.deletedAt))
      }
    })
  }

  // 面板间只广播受影响的主键，收件窗口复读当前数据库，乱序到达的旧通知不能写回旧行。
  function readChanges(workId, keys) {
    const names = Object.keys(keys).filter(t => trashTables.includes(t) || ['annotations', 'bookmarks', 'relations', 'lorelinks', 'links'].includes(t))
    if (!names.length) return { workId }
    return transaction('r', names, async () => {
      const saved = {}, removed = {}
      for (const name of names) {
        const rows = await db.table(name).bulkGet(keys[name])
        saved[name] = rows.filter(r => r && (name === 'works' ? r.id === workId : r.workId === workId))
        removed[name] = keys[name].filter((_, i) => !rows[i])
      }
      return { workId, saved, removed }
    })
  }

  // 局部排布保留隐藏人物的坐标。彻底删除后，过期的布局定时器也不能把坐标写回来。
  function saveGraph(workId, positions, camera, creating = []) {
    const incoming = clone(positions || {})
    const key = 'charGraph:' + workId
    return transaction('rw', ['appconfig', 'characters'], async () => {
      const previous = (await db.appconfig.get(key))?.value || {}
      const current = previous.positions || previous
      const next = {}
      for (const id of creating) if (incoming[id]) next[id] = incoming[id]
      for (const c of await scoped('characters', workId)) {
        const point = incoming[c.id] || current[c.id]
        if (point) next[c.id] = point
      }
      const value = camera !== undefined || previous.positions
        ? { positions: next, camera: clone(camera ?? previous.camera ?? {}) } : next
      await db.appconfig.put({ key, value })
    })
  }

  return {
    impact: workId => withWork('r', { workId, table: 'works' }, bundle => {
      check(!bundle.work.deletedAt)
      return workImpact(bundle)
    }),
    library, remove, arrange, preview, restore, purge, readChanges, saveGraph
  }
}
