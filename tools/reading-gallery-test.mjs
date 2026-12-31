// 只测试图集的内存索引和定位，不访问开发库或启用图片解码。
import test from 'node:test'
import assert from 'node:assert/strict'
import { galleryCaption, galleryPosition, galleryRange, indexGallery } from '../src/components/skins/latent/reading/reading-gallery.js'
import { readerImageCount } from '../src/services/reader-image-model.js'

const picture = '<img class="lore-image" src="same">'
const hidden = '<img class="lore-image" data-lore-image-hidden="true" src="same">'
function rows(node) {
  return Array.from({ length: readerImageCount(node) }, (_, index) => ({ node, id: node.id, html: node.html, index }))
}

test('同图多次、隐藏和跨节点按原位置计数，即使同名也可分别定位', () => {
  const root = { id: 'root', title: '港口', html: picture + hidden + picture }
  const leaf = { id: 'leaf', text: '港口\n夜间关闭', html: picture }
  const index = indexGallery([root, { ...leaf, deletedAt: 1 }, leaf], readerImageCount)
  const items = galleryRange(index, 1, 3, rows)
  assert.equal(index.count, 4)
  assert.deepEqual(items.map(item => [item.id, item.index]), [['root', 1], ['root', 2], ['leaf', 0]])
  assert.deepEqual(items.map(item => galleryPosition(index, item)), [1, 2, 3])
  assert.deepEqual(items.map(galleryCaption), ['港口 · 第 2 张', '港口 · 第 3 张', '港口 · 第 1 张'])
})

test('分批索引大目录时，只有当前分页的条目需要解析插图', () => {
  const nodes = Array.from({ length: 400 }, (_, id) => ({ id: String(id), html: picture + picture }))
  const index = indexGallery(nodes.slice(0, 80), readerImageCount)
  assert.equal(index.count, 160)
  const loaded = []
  indexGallery(nodes.slice(80), readerImageCount, index)
  const items = galleryRange(index, 144, 24, node => {
    loaded.push(node.id)
    return rows(node)
  })
  assert.equal(index.count, 800)
  assert.equal(items.length, 24)
  assert.deepEqual(loaded, nodes.slice(72, 84).map(n => n.id))
  assert.equal(galleryRange(index, 799, 24, rows).length, 1)
})

test('换条目、相同 ID 替换行、删除或更改图片顺序后，旧位置失效', () => {
  const node = { id: 'p', html: picture + hidden }
  const original = indexGallery([node], readerImageCount)
  const item = rows(node)[1]
  assert.equal(galleryPosition(indexGallery([], readerImageCount), item), -1)
  assert.equal(galleryPosition(indexGallery([{ ...node }], readerImageCount), item), -1)
  assert.equal(galleryPosition(original, item), 1)
  node.deletedAt = 1
  assert.equal(galleryPosition(original, item), -1)
  node.deletedAt = null
  node.html = hidden + picture
  assert.equal(galleryPosition(original, item), -1)
})
