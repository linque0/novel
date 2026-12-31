import { displayImageUrl } from '../../../../services/reader-image-model.js'

const clamp = (v, min, max, fallback) => Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback
const imageAsset = /^reader-[a-f0-9]{64}$/

// 封面属于卡片，裁切只调整展示范围。既不覆盖原图，也不依赖原文中的插图次序。
export function coverOf(node) {
  const c = node?.readerCover
  if (!c || c.hidden || (c.assetId && !imageAsset.test(c.assetId))) return null
  const src = displayImageUrl(c.src)
  if (!src) return null
  return {
    src, assetId:c.assetId || '', alt:String(c.alt || '画布图片').slice(0,200),
    zoom:clamp(c.zoom, 1, 3, 1), x:clamp(c.x, 0, 100, 50), y:clamp(c.y, 0, 100, 50),
    reference:node.kind === 'note' && c.reference === true
  }
}

export function cropStyle({ zoom, x, y }) {
  const focus = x + '% ' + y + '%'
  return { objectPosition:focus, transformOrigin:focus, transform:'scale(' + zoom + ')' }
}

export function imageTargetCurrent(target, work, composing) {
  const { owner, node, scopeId, original } = target
  if (composing || !owner?.id || owner !== work.work || owner.deletedAt || work.tab !== 'outline' ||
      work.outlineView !== 'canvas' || !target.valid() || !work.olnodeCanWrite(scopeId)) return false
  if (!node) return true
  return node.workId === owner.id && work.olnodeCanWrite(node) && work.olnodes.includes(node) &&
    node.parentId === original.parentId && node.title === original.title && node.text === original.text &&
    node.html === original.html && node.readerCover === original.readerCover && node.kind === original.kind
}

export function currentGalleryImage(work, item) {
  return !!item && !item.hidden && item.node?.workId === work.work?.id && !item.node.deletedAt &&
    item.html === item.node.html && work.olnodes.includes(item.node) &&
    (!item.assetId || work.assets.some(a => a.id === item.assetId && a.workId === work.work.id && !a.deletedAt))
}

// 保留旧的 HTML 字节和纯文本。纯文本稿沿用编辑器 textContent 的转义方式。
export function appendIllustration(node, markup) {
  if (node.kind === 'anchor' || node.kind === 'volume' || !markup) return null
  const before = node.html || String(node.text || '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  return { id:node.id, html:before + markup }
}
