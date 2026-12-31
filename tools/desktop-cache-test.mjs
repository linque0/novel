// 独立的内存表和 URL 适配器。不连接应用、作品库或外部服务。
import assert from 'node:assert/strict'
import test from 'node:test'
import Dexie from 'dexie'
import { createShelfTotals } from '../src/db/shelf-totals.js'
import { createWorkAssetUrls } from '../src/services/work-asset-urls.js'

test('同图并发只读一次，换书后旧请求不能回填，也不能删除同 ID 新请求', async () => {
  const requests = [], revoked = [], created = []
  const cache = createWorkAssetUrls((id, workId) => new Promise(resolve => requests.push({id, workId, resolve})), {
    createObjectURL(blob) { created.push(blob); return 'blob:' + created.length },
    revokeObjectURL(url) { revoked.push(url) }
  })
  const old = Array.from({length:8}, () => cache.warm(['a','z'], 'old'))
  assert.equal(requests.length, 1)
  cache.clear()
  const fresh = cache.warm(['a'], 'new')
  requests[0].resolve(new Blob(['旧图']))
  assert.ok((await Promise.all(old)).every(v => !v))
  assert.equal(cache.get('a'), '')
  assert.equal(created.length, 0)
  const same = cache.warm(['a'], 'new')
  assert.equal(requests.length, 2)
  const blob = new Blob(['新图'])
  requests[1].resolve(blob)
  await Promise.all([fresh, same])
  assert.equal(cache.get('a'), 'blob:1')
  assert.deepEqual(created, [blob])
  cache.clear()
  cache.clear()
  assert.equal(cache.get('a'), '')
  assert.deepEqual(revoked, ['blob:1'])
})

test('图片读取失败或缺失后可以重新加载，关闭只释放有效的 URL', async () => {
  let attempt = 0, revoked = 0
  const cache = createWorkAssetUrls(async () => {
    attempt++
    if (attempt === 1) throw Error('暂时无法读取')
    return attempt === 2 ? {} : new Blob(['图片'])
  }, { createObjectURL: () => 'blob:url', revokeObjectURL: () => revoked++ })
  await assert.rejects(cache.warm(['a'], 'w'), /暂时/)
  assert.equal(await cache.warm(['a'], 'w'), false)
  assert.equal(await cache.warm(['a'], 'w'), true)
  assert.equal(cache.get('a'), 'blob:url')
  cache.clear()
  assert.equal(revoked, 1)
})

test('书架只复用有效统计，按主键和作品索引处理跨窗改字、新增、移动、删除和整库替换', async () => {
  const books = [{id:'a'},{id:'b'},{id:'c'}]
  const chapters = [{id:'1',workId:'a',wordCount:10},{id:'2',workId:'b',wordCount:5,deletedAt:1}]
  const reads = []
  const db = {name:'memory',chapters:{where: () => ({equals: id => ({toArray:async () => {
    reads.push(id)
    return structuredClone(chapters.filter(c => c.workId === id))
  }})})}}
  const notify = (index, range) => Dexie.on.storagemutated.fire({['idb://memory/chapters/'+index]:range})
  const totals = createShelfTotals(db)
  async function verify() {
    const list = await totals.list(books)
    for (const [i, work] of books.entries()) {
      const rows = chapters.filter(c => !c.deletedAt && c.workId === work.id)
      assert.deepEqual(list[i], {...work, chapterCount:rows.length,totalWords:rows.reduce((s,c)=>s+c.wordCount,0)})
    }
    return reads.splice(0)
  }
  try {
    assert.deepEqual(await verify(), ['a','b','c'])
    assert.deepEqual(await verify(), [])
    chapters[0].wordCount = 21
    notify('', new Dexie.RangeSet('1'))
    assert.deepEqual(await verify(), ['a'])
    delete chapters[1].deletedAt
    notify('', new Dexie.RangeSet('2'))
    assert.deepEqual(await verify(), ['b'])
    chapters.push({id:'3',workId:'c',wordCount:6})
    notify('workId', new Dexie.RangeSet('c'))
    assert.deepEqual(await verify(), ['c'])
    chapters[0].workId = 'c'
    notify('workId', new Dexie.RangeSet().addKeys(['a','c']))
    assert.deepEqual(await verify(), ['a','c'])
    chapters.splice(1,1)
    notify(':dels', new Dexie.RangeSet('2'))
    assert.deepEqual(await verify(), ['b'])
    chapters.splice(0)
    notify('workId', new Dexie.RangeSet(-Infinity, [[[]]]))
    assert.deepEqual(await verify(), ['a','b','c'])
  } finally { totals.dispose() }
})
