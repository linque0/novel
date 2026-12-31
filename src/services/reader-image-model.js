// 插图按原始节点和 DOM 顺序定位。隐藏图片也占一个位置，原图相同不合并。
const counts = new WeakMap()
const items = new WeakMap()
const imageTag = /<img(?=[\s/>])/ig
const localImage = /^data:image\/(?:jpeg|jpg|png|webp|gif|bmp|avif);base64,/i

// 旧稿的幕布导入器也接受网页图片。这里只显示原稿中已有的链接，不从剪贴板引入远端地址。
export function displayImageUrl(value) {
  const src = String(value || '').trim()
  if (localImage.test(src)) return src
  if (!/^https?:\/\//i.test(src)) return ''
  try {
    const url = new URL(src)
    return url.username || url.password ? '' : url.href
  } catch { return '' }
}

export function readerImageCount(node) {
  const html = node?.html
  if (!html || typeof html !== 'string') return 0
  const cached = counts.get(node)
  if (cached?.html === html) return cached.count
  const count = html.match(imageTag)?.length || 0
  counts.set(node, { html, count })
  return count
}

// template 的文档不会加载图片或执行脚本。解析图集时只取属性，原富文本仍走各编辑器的消毒流程。
function fragment(html) {
  const template = document.createElement('template')
  template.innerHTML = html
  return template
}

export function readerImages(node) {
  if (!readerImageCount(node)) return []
  const html = node.html
  const cached = items.get(node)
  if (cached?.html === html) return cached.rows
  const root = fragment(html)
  const rows = Array.from(root.content.querySelectorAll('img'), (image, index) => {
    const src = image.getAttribute('src') || ''
    const assetId = image.dataset.readerAsset || ''
    return {
      id: node.id, node, html, index,
      src: displayImageUrl(src),
      assetId: /^reader-[0-9a-f]{64}$/.test(assetId) ? assetId : '',
      alt: image.alt, width: Number(image.getAttribute('width')) || null,
      hidden: image.dataset.loreImageHidden === 'true'
    }
  })
  items.set(node, { html, rows })
  counts.set(node, { html, count: rows.length })
  return rows
}

export function readerImageIndex(image, root) {
  return root?.contains(image) ? Array.prototype.indexOf.call(root.querySelectorAll('img'), image) : -1
}

export function changeReaderImage(item, patch) {
  if (!item?.node || !item.html || item.node.id !== item.id || item.node.deletedAt ||
      item.node.html !== item.html || !Number.isInteger(item.index)) return null
  const template = fragment(item.html)
  const img = template.content.querySelectorAll('img')[item.index]
  if (!img) return null
  if (patch.remove === true) img.remove()
  else if (typeof patch.hidden === 'boolean') {
    if (patch.hidden === (img.dataset.loreImageHidden === 'true')) return null
    img.classList.add('lore-image')
    if (patch.hidden) img.dataset.loreImageHidden = 'true'
    else img.removeAttribute('data-lore-image-hidden')
  } else if (patch.width === null) {
    img.removeAttribute('width')
  } else if (Number.isFinite(patch.width)) {
    img.classList.add('lore-image')
    img.setAttribute('width', String(Math.round(Math.max(40, Math.min(1600, patch.width)))))
  } else return null
  return template.innerHTML === item.html ? null : template.innerHTML
}
