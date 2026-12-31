// 只使用内存附件及本地对象，不打开作品或真实数据库。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { saveReaderOriginals } from '../src/db/reader-image-repo.js'
import { readerImageCount, displayImageUrl } from '../src/services/reader-image-model.js'

const file = (id, workId = 'a') => ({
  workId, id, mime: 'image/png', size: 3, blob: new Blob(['png'], { type: 'image/png' })
})

function memory(files = []) {
  let saved = new Map(files.map(row => [row.id, row]))
  const db = {
    works: { get: async id => id === 'a' ? { id } : null },
    assets: {
      bulkGet: async ids => ids.map(id => saved.get(id)),
      bulkAdd: async rows => rows.forEach(row => saved.set(row.id, row))
    },
    async transaction(_mode, _works, _assets, operation) {
      const before = new Map(saved)
      try { return await operation() } catch (error) { saved = before; throw error }
    },
    rows: () => [...saved.values()]
  }
  return db
}

test('同一作品相同原图复用，图集按出现次数统计，含隐藏图片', async () => {
  const db = memory()
  const inserted = await saveReaderOriginals(db, 'a', [file('one'), file('one')], () => true)
  assert.equal(inserted.length, 1)
  assert.equal('blob' in inserted[0], false)
  assert.deepEqual(await saveReaderOriginals(db, 'a', [file('one')], () => true), [])
  assert.equal(db.rows().length, 1)
  const n = { html: '<IMG src="abc"><img src="abc"><img data-lore-image-hidden="true" src="abc">' }
  assert.equal(readerImageCount(n), 3)
  n.html = '正文<img src="abc">'
  assert.equal(readerImageCount(n), 1)
  n.html = ''
  assert.equal(readerImageCount(n), 0)
})

test('切页、作品不存在、跨书或已有附件损坏时整批回滚', async () => {
  const db = memory([file('other', 'b'), { ...file('empty'), blob: null }])
  let checks = 0
  await assert.rejects(saveReaderOriginals(db, 'a', [file('new')], () => ++checks === 1), /位置已变化/)
  await assert.rejects(saveReaderOriginals(db, 'gone', [file('new')], () => true), /不可写入/)
  await assert.rejects(saveReaderOriginals(db, 'a', [file('new', 'b')], () => true), /不属于/)
  for (const id of ['other', 'empty']) {
    await assert.rejects(saveReaderOriginals(db, 'a', [file('new'), file(id)], () => true), /冲突/)
  }
  assert.deepEqual(db.rows().map(row => row.id), ['other', 'empty'])
})

test('保留已有幕布链接及内嵌位图，拒绝其他协议或带凭据的图片地址', () => {
  for (const good of ['https://example.org/a.png', 'http://example.org/b.jpg', 'data:image/png;base64,AAA=']) {
    assert.equal(displayImageUrl(good), good)
  }
  for (const bad of ['javascript:alert(1)', 'data:text/html,abc', 'file:///x', 'data:image/svg+xml;base64,AAA=', 'https://a:b@example.org/i', 'http://']) {
    assert.equal(displayImageUrl(bad), '')
  }
})
