// node tools/recycle-recovery-test.mjs — memory only. No Dexie, browser, profile or application bootstrap.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTrashRepository } from '../src/db/trash-repo.js'
import { catalog, trashTables, visibleRelations, volumePlan, batchKey, changedKeys } from '../src/services/recycle-core.js'
import { canDeleteGraphCharacter, confirmTrash, trashLockConflict } from '../src/services/trash-guards.js'
import { resolveWritingChapter } from '../src/services/writing-position-core.js'
import { checkReceipt, canForget } from '../src/services/library-recovery.js'

const clone = structuredClone
const ids = rows => rows.map(r => r.id)
const chosen = plan => ids(plan.choices.filter(c => c.checked))
const point = { x: 17, y: 28 }
function fixture(n = 3) {
  const workId = 'book'
  const volumes = Array.from({ length: n }, (_, i) => ({ id: 'v' + (i + 1), workId, title: '卷' + (i + 1), sortOrder: i * 1000 }))
  const chapters = volumes.flatMap((v, i) => [1, 2, 3].map(j => ({
    id: 'c' + (i * 3 + j), workId, title: '章' + (i * 3 + j), content: '原稿', volumeId: v.id, sortOrder: (j - 1) * 1000
  })))
  const data = {
    works: [{ id: workId, title: '同名书' }, { id: 'other', title: '同名书' }],
    volumes, chapters,
    characters: [{ id: 'a', workId, name: '甲' }, { id: 'b', workId, name: '乙' }, { id: 'z', workId: 'other', name: '甲' }],
    relations: [{ id: 'edge', workId, fromId: 'a', toId: 'b', label: '师友' }],
    mubu: [{ id: 'root', workId, text: '地理' }, { id: 'child', workId, text: '东', parentId: 'root' },
      { id: 'leaf', workId, text: '城', parentId: 'child' }, { id: 'early', workId, text: '西', parentId: 'root' },
      { id: 'foreign', workId: 'other', text: '地理' }],
    lorelinks: [{ id: 'l', workId, fromKind: 'character', fromId: 'a', toKind: 'mubu', toId: 'child' }],
    annotations: [{ id: 'note', workId, chapterId: 'c4' }],
    bookmarks: [{ id: 'mark', workId, targetId: 'c4' }],
    outlines: [{ id: 'ol', workId, refId: 'v2' }],
    olnodes: [{ id: 'plan', workId, refId: 'c4', parentId: 'frame' }, { id: 'frame', workId }],
    revisions: [{ id: 'rev', entityType: 'chapter', entityId: 'c4' }],
    links: [{ id: 'link', entityType: 'chapter', entityId: 'c4' }],
    appconfig: [{ key: 'charGraph:book', value: { a: point, b: { x: 42, y: 56 } } }]
  }
  for (const table of trashTables) data[table] ??= []
  return data
}

// Implements only the repository's table contract, with a transaction-local copy and injectable failure.
function memory(data = fixture()) {
  let serial = 0, active, fail
  const key = row => row.id ?? row.key
  const db = {
    table(name) {
      assert.ok(data[name], name)
      const rows = () => {
        assert.ok(active?.names.has(name), 'outside transaction: ' + name)
        return active.next[name]
      }
      const where = field => {
        const value = r => field === '[entityType+entityId]' ? [r.entityType, r.entityId] : r[field]
        const filter = fn => ({ toArray: async () => clone(rows().filter(r => fn(value(r)))) })
        const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
        return {
          equals: v => filter(x => same(x, v)), anyOf: list => filter(x => list.some(v => same(v, x))),
          startsWith: s => filter(x => x.startsWith(s))
        }
      }
      function put(r) {
        assert.equal(active.mode, 'rw')
        const i = rows().findIndex(x => key(x) === key(r))
        if (i === -1) rows().push(clone(r))
        else rows()[i] = clone(r)
        if (name === fail) throw new Error('injected failure')
      }
      const remove = id => {
        assert.equal(active.mode, 'rw')
        const i = rows().findIndex(r => key(r) === id)
        if (i >= 0) rows().splice(i, 1)
      }
      const get = id => clone(rows().find(r => key(r) === id))
      return { name, where, get, put, add: put, delete: remove, toArray: async () => clone(rows()),
        bulkGet: async keys => keys.map(get), bulkPut: async list => list.forEach(put), bulkDelete: async keys => keys.forEach(remove) }
    },
    async transaction(mode, tables, run) {
      assert.ok(!active)
      active = { mode, names: new Set(tables.map(t => t.name)), next: clone(data) }
      try {
        const result = await run()
        if (mode === 'rw') Object.assign(data, active.next)
        return result
      } finally { active = null }
    }
  }
  for (const name of Object.keys(data)) db[name] = db.table(name)
  // All deletions deliberately share the same millisecond.
  const make = () => createTrashRepository(db, () => 'batch-' + ++serial, () => 1000)
  const repo = make()
  const remove = (table, id, more = {}) => repo.remove({ workId: 'book', table, id, ...more })
  const entry = async id => (await repo.library(true)).find(row => row.id === id)
  const volume = (id, action = 'dissolve', target, position) => {
    const plan = volumePlan(data, id, target, position)
    return remove('volumes', id, { action, target, position, stamp: plan.stamp })
  }
  const restore = async (id, choose = () => {}) => {
    const record = await entry(id)
    const plan = await repo.preview(record)
    choose(plan)
    return repo.restore(record, plan)
  }
  return { data, repo, make, entry, remove, restore, volume, interrupt(name) { fail = name } }
}

test('取消、Esc、关闭、缺少服务与初始化异常都不放行，连续按键不叠加', async () => {
  for (const key of ['onNegativeClick', 'onEsc', 'onClose', 'onAfterLeave', 'onMaskClick', 'onPositiveClick']) {
    const host = { $dlg: { warning(options) { queueMicrotask(options[key]); return {} } } }
    const answer = confirmTrash('确认', '内容', '删除', host)
    assert.equal(await confirmTrash('确认', '内容', '删除', host), false)
    assert.equal(await answer, key === 'onPositiveClick')
  }
  for (const host of [{}, { $dlg: { warning() {} } }, { $dlg: { warning() { throw new Error('init') } } }]) {
    assert.equal(await confirmTrash('确认', '内容', '删除', host), false)
  }
})

test('输入框、组合输入、非当前工作区、后台窗口、隐藏画布均忽略删除键', () => {
  const body = {}
  const canvas = { getClientRects: () => [{}], closest: () => null, contains: () => false }
  const work = { charView: 'graph', tab: 'characters', selCharacterId: 'a' }
  const doc = { hasFocus: () => true, visibilityState: 'visible', querySelector: () => null, body, activeElement: body }
  const allow = (event = {}, page = {}, store = {}, view = 'work', pane = canvas) =>
    canDeleteGraphCharacter({ key: 'Delete', target: body, ...event }, { ...work, ...store }, { view }, pane, { ...doc, ...page })
  assert.equal(allow(), true)
  assert.equal(allow({ key: 'Backspace' }), true)
  for (const event of [{ repeat: true }, { metaKey: true }, { isComposing: true }, { defaultPrevented: true },
    { target: { closest: () => true } }, { composedPath: () => [{ isContentEditable: true }] }]) assert.equal(allow(event), false)
  for (const page of [{ hasFocus: () => false }, { visibilityState: 'hidden' }, { querySelector: () => ({}) },
    { activeElement: { isContentEditable: true } }]) assert.equal(allow({}, page), false)
  assert.equal(allow({}, {}, { tab: 'chapters' }), false)
  assert.equal(allow({}, {}, { charView: 'list' }), false)
  assert.equal(allow({}, {}, {}, 'shelf'), false)
  assert.equal(allow({}, {}, {}, 'work', { getClientRects: () => [] }), false)
})

test('作品拆窗锁只保护相应作品和模块，自己的唯一编辑锁可操作，未知状态取消', () => {
  const locks = ['book:chapter:c1', 'other:characters:*', 'app:settings:*']
  assert.equal(trashLockConflict(locks, 'book', 'works'), true)
  assert.equal(trashLockConflict(locks, 'book', 'volumes', 'settings:app:'), true)
  assert.equal(trashLockConflict(locks, 'book', 'chapters', 'chapter:book:c1'), false)
  assert.equal(trashLockConflict([...locks, 'book:chapter:c2'], 'book', 'chapters', 'chapter:book:c1'), true)
  assert.equal(trashLockConflict(locks, 'book', 'characters'), false)
  assert.equal(trashLockConflict(locks, 'other', 'characters'), true)
  assert.equal(trashLockConflict(undefined, 'book', 'mubu'), true)
})

for (const manual of [false, true]) test('九章三卷，保留改稿、章纲、书签和批注' + (manual ? '，手选移卷章节' : '，默认仅带回第 4 章'), async () => {
  const { data, entry, repo, volume, remove, make } = memory()
  const before = clone(data)
  await volume('v2')
  const record = await entry('v2')
  assert.equal(record.childCount, 3)
  assert.equal(record.target, '卷1')
  const batch = data.appconfig.find(r => r.key === batchKey('book', record.trashBatchId)).value
  assert.deepEqual(ids(batch.members), ['c4', 'c5', 'c6'])
  assert.deepEqual(ids(batch.olnodes), ['plan'])
  assert.deepEqual(ids(batch.outlines), ['ol'])
  data.chapters[3].content = '最新正文'
  data.chapters[3].updatedAt = 8888
  await repo.arrange('book', { id: 'c5', target: 'v3', mode: 'inside' })
  await remove('chapters', 'c6')
  const reopened = make()
  const plan = await reopened.preview(record)
  assert.deepEqual(chosen(plan), ['c4'])
  assert.match(plan.choices[1].reason, /移卷/)
  assert.match(plan.choices[2].reason, /删除/)
  if (manual) plan.choices[1].checked = true
  await reopened.restore(record, plan)
  const { groups, ordered } = catalog(data)
  assert.deepEqual(ids(ordered), ['v1', 'v2', 'v3'])
  assert.deepEqual(ids(groups.get('v2')), manual ? ['c4', 'c5'] : ['c4'])
  assert.equal(data.chapters[3].content, '最新正文')
  assert.equal([...groups.values()].flat().filter(c => c.id === 'c5').length, 1)
  assert.equal(data.chapters[4].volumeId, manual ? 'v2' : 'v3')
  assert.ok(data.chapters[5].deletedAt)
  for (const table of ['annotations', 'bookmarks', 'olnodes', 'outlines', 'revisions']) assert.deepEqual(data[table], before[table])
  await assert.rejects(reopened.restore(record, plan))
})

test('首、末、唯一卷和自选目标的预览与重读顺序相同，未分卷排列在后', async () => {
  for (const [vols, id, override, position, target, result] of [
    [3, 'v1', undefined, undefined, 'v2', 'c1 c2 c3 c4 c5 c6'],
    [3, 'v3', undefined, undefined, 'v2', 'c4 c5 c6 c7 c8 c9'],
    [1, 'v1', undefined, undefined, null, 'c1 c2 c3 existing'],
    [3, 'v2', 'v3', 'start', 'v3', 'c4 c5 c6 c7 c8 c9'],
    [3, 'v2', null, 'end', null, 'existing c4 c5 c6']
  ]) {
    const { data, volume } = memory(fixture(vols))
    data.chapters.push({ id: 'existing', workId: 'book', volumeId: null, sortOrder: 0 })
    const plan = volumePlan(data, id, override, position)
    assert.equal(plan.target.id, target)
    assert.equal(ids(plan.preview).join(' '), result)
    await volume(id, 'dissolve', override, position)
    const reopened = clone(data)
    reopened.chapters.reverse()
    const { groups } = catalog(reopened)
    assert.equal(ids(groups.get(target)).join(' '), result)
    assert.equal(resolveWritingChapter(reopened)?.id, [...groups.values()].flat()[0].id)
  }
})

test('自动重编号不排除原章，主动调序即使移回仍排除；冲突只提示变化项并保留其余选择', async () => {
  const { data, entry, repo, volume } = memory()
  await volume('v2')
  await repo.arrange('book', { id: 'c5', target: 'v1', mode: 'before', reference: 'c1' })
  await repo.arrange('book', { id: 'c5', target: 'v1', mode: 'after', reference: 'c4' })
  const record = await entry('v2')
  const initial = await repo.preview(record)
  assert.deepEqual(chosen(initial), ['c4', 'c6'])
  assert.match(initial.choices[1].reason, /调序/)
  initial.choices[1].checked = true
  await repo.arrange('book', { id: 'c6', target: 'v3', mode: 'inside' })
  const snapshot = clone(data)
  const { review } = await repo.restore(record, initial)
  assert.deepEqual(data, snapshot)
  assert.deepEqual(ids(review.choices.filter(c => c.changed)), ['c6'])
  assert.deepEqual(chosen(review), ['c4', 'c5'])
  data.chapters[3].content = '确认时的正文'
  await repo.restore(record, review)
  assert.equal(data.chapters[3].content, '确认时的正文')
  assert.deepEqual(ids(catalog(data).groups.get('v2')), ['c4', 'c5'])
})

test('整卷删除独立操作，保留原来单独删除项，不强制恢复未勾选项', async () => {
  const { data, remove, restore, volume } = memory()
  await remove('chapters', 'c4')
  await volume('v2', 'delete')
  assert.equal(data.chapters.filter(c => c.deletedAt).length, 3)
  await restore('v2', plan => {
    assert.deepEqual(chosen(plan), ['c5', 'c6'])
    plan.choices[1].checked = false
  })
  assert.deepEqual(ids(catalog(data).groups.get('v2')), ['c5'])
  assert.ok(data.chapters[3].deletedAt && data.chapters[5].deletedAt)
})

test('整卷删除后只选中间章，逆序 ID 与非等距章序在分次恢复后仍按原顺序排列', async () => {
  const { data, volume, restore, make, entry } = memory(fixture(1))
  const order = [20, 70, 150]
  data.chapters.forEach((ch, i) => Object.assign(ch, { id: ['z', 'm', 'a'][i], sortOrder: order[i] }))
  await volume('v1', 'delete')
  await restore('v1', plan => plan.choices.forEach(c => { c.checked = c.id === 'm' }))
  assert.equal(catalog(data).groups.get('v1')[0].sortOrder, 70)
  for (const id of ['a', 'z']) {
    const reopened = make(), row = await entry(id)
    await reopened.restore(row, await reopened.preview(row))
  }
  const rows = catalog(data).groups.get('v1')
  assert.deepEqual(ids(rows), ['z', 'm', 'a'])
  assert.deepEqual(rows.map(ch => ch.sortOrder), order)
  assert.ok(!data.appconfig.some(r => r.key.startsWith('trashBatch:')))
})

test('原序号已被占用时按同卷原邻章插入，自动重排不改主动移动标记', async () => {
  for (const wholeVolume of [true, false]) {
    const { data, volume, remove, restore, repo } = memory()
    if (wholeVolume) {
      await volume('v1', 'delete')
      await restore('v1', plan => { plan.choices[1].checked = false })
    } else await remove('chapters', 'c2')
    // 新章占据原序号，原来在后面的 c3 仍是恢复定位的参照。
    await repo.arrange('book', { id: 'c4', target: 'v1', mode: 'before', reference: 'c3' })
    const marker = data.chapters.find(ch => ch.id === 'c4').placementId
    const result = await restore('c2')
    const rows = catalog(data).groups.get('v1')
    assert.deepEqual(ids(rows), ['c1', 'c4', 'c2', 'c3'])
    assert.deepEqual(rows.map(ch => ch.sortOrder), [0, 1000, 2000, 3000])
    assert.equal(rows[1].placementId, marker)
    assert.deepEqual(changedKeys(result).chapters.sort(), ['c2', 'c3'])
    assert.ok(!data.appconfig.some(r => r.key.startsWith('trashBatch:')))
  }
})

test('首章被挤占时恢复到原次章前，末章被挤占时恢复到原前章后', async () => {
  for (const first of [true, false]) {
    const { data, volume, restore, repo, entry } = memory()
    await volume('v1', 'delete')
    await restore('v1', plan => { plan.choices.forEach(c => { c.checked = c.id === 'c2' }) })
    await repo.arrange('book', { id: 'c4', target: 'v1', mode: first ? 'after' : 'before', reference: 'c2' })
    if (!first) await repo.arrange('book', { id: 'c5', target: 'v1', mode: 'inside' })
    await restore(first ? 'c1' : 'c3')
    const rows = catalog(data).groups.get('v1')
    assert.deepEqual(ids(rows), first ? ['c1', 'c2', 'c4'] : ['c4', 'c2', 'c3', 'c5'])
    assert.equal(new Set(rows.map(ch => ch.sortOrder)).size, rows.length)
    await repo.purge(await entry(first ? 'c3' : 'c1'))
    assert.ok(!data.appconfig.some(r => r.key.startsWith('trashBatch:')))
  }
})

test('旧卷缺失批次时不猜成员，仍可手选另行删除的章节', async () => {
  const { data, restore, remove, volume } = memory()
  data.volumes[0].deletedAt = 90
  await restore('v1', plan => {
    assert.deepEqual(plan.choices, [])
    assert.match(plan.note, /空卷/)
  })
  assert.equal(catalog(data).groups.get('v1').length, 0)
  await volume('v2')
  await remove('chapters', 'c4')
  await restore('v2', plan => { plan.choices[0].checked = true })
  assert.deepEqual(ids(catalog(data).groups.get('v2')), ['c4', 'c5', 'c6'])
  assert.equal(data.appconfig.filter(r => r.key.startsWith('trashBatch:')).length, 0)
})

test('确认前结构变化拒绝旧操作；中途写入失败时整批回退，重试只写一次', async () => {
  const { data, volume, remove, interrupt, restore } = memory()
  const { stamp } = volumePlan(data, 'v2')
  data.chapters[4].volumeId = 'v3'
  const snapshot = clone(data)
  await assert.rejects(remove('volumes', 'v2', { action: 'delete', stamp }))
  assert.deepEqual(data, snapshot)
  interrupt('chapters')
  await assert.rejects(volume('v2'), /injected/)
  assert.deepEqual(data, snapshot)
  interrupt(null)
  await volume('v2')
  const changed = clone(data)
  interrupt('chapters')
  await assert.rejects(restore('v2'), /injected/)
  assert.deepEqual(data, changed)
  interrupt(null)
  await restore('v2')
  assert.equal(data.chapters.length, 9)
  assert.equal(new Set(ids(data.chapters)).size, 9)
})

test('同名作品隔离、旧批次保留、按作品回读且拒绝过期或跨作品的恢复', async () => {
  const { data, remove, entry, restore, repo } = memory()
  await remove('characters', 'a')
  const old = await entry('a')
  assert.match(old.work, /同名书 · book/)
  const impact = await repo.impact('book')
  assert.match(impact.text, /3 卷、9 章、1 位人物/)
  await remove('works', 'book', { name: impact.title, impact: impact.text })
  const summary = await repo.library()
  assert.deepEqual(ids(summary.works), ['other'])
  assert.equal(summary.chapters.length, 0)
  assert.equal((await entry('a')).blocked, true)
  await assert.rejects(repo.preview(old))
  await restore('book')
  assert.ok(data.characters[0].deletedAt)
  assert.equal(data.characters[2].deletedAt, undefined)
  await assert.rejects(repo.preview({ ...old, workId: 'other' }))
  await restore('a')
  await remove('characters', 'a')
  await assert.rejects(repo.restore(old))
  assert.equal((await repo.readChanges('other', { characters: ['a'] })).saved.characters.length, 0)
})

test('先删子项、再删分支，只恢复同批后代；彻底删除父级仍保留另批子项并提示目标位置', async () => {
  const { data, entry, remove, restore, repo } = memory()
  await remove('mubu', 'early')
  await remove('mubu', 'root')
  assert.equal((await entry('root')).childCount, 2)
  assert.equal((await entry('leaf')).path, '设定根目录 / 地理 / 东')
  assert.deepEqual((await repo.preview(await entry('root'))).ids, ['child', 'leaf', 'root'])
  assert.match((await repo.preview(await entry('early'))).note, /根目录/)
  await restore('root')
  assert.ok(data.mubu.find(n => n.id === 'early').deletedAt)
  assert.equal(data.mubu.filter(n => !n.deletedAt).length, 4)
  await remove('mubu', 'root')
  const changes = await repo.purge(await entry('root'))
  const refreshed = await repo.readChanges('book', changedKeys(changes))
  assert.deepEqual(refreshed.removed.mubu.sort(), ['child', 'leaf', 'root'])
  assert.deepEqual(ids(refreshed.saved.mubu), ['early'])
  assert.deepEqual(ids(data.mubu), ['early', 'foreign'])
  assert.equal(data.lorelinks.length, 0)
  assert.match((await repo.preview(await entry('early'))).note, /根目录/)
  await restore('early')
  assert.equal(data.mubu[0].parentId, null)
  assert.equal(data.mubu[0].deletedAt, null)
})

test('人物关系与布局保留到彻底删除，两端恢复后仅展示一次，兼容两种坐标结构', async () => {
  for (const nested of [false, true]) {
    const { data, repo, remove, restore, entry } = memory()
    const camera = { wide: { x: 0, y: 0, z: 1 } }
    if (nested) data.appconfig[0].value = { positions: data.appconfig[0].value, camera }
    const coords = () => nested ? data.appconfig[0].value.positions : data.appconfig[0].value
    const visible = () => visibleRelations(data.characters, data.relations).length
    await remove('characters', 'a')
    await repo.saveGraph('book', { b: { x: 72, y: 90 } })
    await remove('characters', 'b')
    assert.equal(data.relations.length, 1)
    assert.equal(visible(), 0)
    await restore('a')
    assert.equal(visible(), 0)
    await restore('b')
    assert.equal(visible(), 1)
    assert.deepEqual(coords().a, point)
    assert.equal(coords().b.x, 72)
    await remove('characters', 'a')
    await repo.purge(await entry('a'))
    await repo.saveGraph('book', { a: point })
    assert.equal(coords().a, undefined)
    assert.equal(data.relations.length, 0)
    assert.equal(data.lorelinks.length, 0)
    if (nested) assert.deepEqual(data.appconfig[0].value.camera, camera)
    data.characters[0].deletedAt = 44
    assert.match((await repo.preview(await entry('b'))).note, /无法自动重建/)
  }
})

test('章节永久删除清理关联，不影响其他章节', async () => {
  const { data, repo, remove, entry } = memory()
  await remove('chapters', 'c4')
  await repo.purge(await entry('c4'))
  for (const t of ['annotations', 'bookmarks', 'links', 'revisions']) assert.equal(data[t].length, 0)
  assert.equal(data.chapters.length, 8)
})

test('分批回执中断后不越过未确认位置，不丢弃之后同章的新编辑', async () => {
  const { volume } = memory()
  const { saved } = await volume('v2')
  const pending = Object.entries(saved).flatMap(([table, rows]) => rows.map(row => ({
    key: table + ':' + row.id, table, id: row.id, kind: 'put', token: row.id
  })))
  const acknowledge = (entries, revisions) => {
    const accepted = checkReceipt({ entries }, { revisions })
    assert.ok(accepted.every((item, i) => canForget(item, pending[i])))
    pending.splice(0, accepted.length)
  }
  const first = pending.slice(0, 2)
  acknowledge(first, first.map(entry => ({ ...entry, revision: 1 })))
  const unconfirmed = clone(pending)
  assert.throws(() => acknowledge(pending, []))
  assert.deepEqual(pending, unconfirmed)
  assert.equal(canForget(pending[0], { ...pending[0], token: 'later' }), false)
  acknowledge(pending, pending.map(entry => ({ ...entry, revision: 2 })))
  assert.deepEqual(pending, [])
})
