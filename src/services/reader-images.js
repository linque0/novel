import { isPopped } from './panelwindows.js'
import { autosave } from './autosave'
import { imageMime, IMAGE_EXTS } from './fileio'
import { storeReaderOriginals } from '../db/repo'
export { readerImages, readerImageCount, readerImageIndex, changeReaderImage } from './reader-image-model.js'

const extensions = IMAGE_EXTS.filter(ext => ext !== 'svg')
const types = new Set(extensions.map(imageMime))
const maxBytes = 10 * 1024 * 1024
const inlineLimit = 64 * 1024
export const readerImageAccept = extensions.map(ext => '.' + ext).join(',')

function mimeFor(file) {
  const mime = file.type?.toLowerCase()
  if (mime && mime !== 'application/octet-stream') return mime
  return imageMime(file.name?.split('.').pop().toLowerCase())
}

// 只导入直接提供的本地位图。剪贴板 HTML 中的路径、外部 URL 和其他作品的附件标识都不沿用。
export function readerImageFiles(transfer) {
  const files = Array.from(transfer?.files || []).filter(file => types.has(mimeFor(file)))
  if (files.length) return files
  const html = transfer?.getData?.('text/html')
  if (!html || !/<img\b/i.test(html)) return []
  const temp = document.createElement('template')
  temp.innerHTML = html
  return Array.from(temp.content.querySelectorAll('img'), img => ({
    src: img.getAttribute('src') || '', alt: img.alt || '粘贴的图片'
  })).filter(({ src }) => types.has(/^data:(image\/[a-z]+);base64,/i.exec(src)?.[1]?.toLowerCase()))
}

function sourceBlob(source) {
  if (source instanceof Blob) {
    const type = mimeFor(source)
    if (!types.has(type)) throw Error('请选择 PNG、JPEG、WebP、GIF、BMP 或 AVIF 图片')
    return source.slice(0, source.size, type)
  }
  const match = /^data:(image\/[a-z]+);base64,/i.exec(source?.src)
  const type = match?.[1].toLowerCase()
  if (!types.has(type)) throw Error('不支持此图片格式')
  if (source.src.length - match[0].length > Math.ceil(maxBytes / 3) * 4) throw Error('单张图片不能超过 10 MB')
  const binary = atob(source.src.slice(match[0].length))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type })
}

function dataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(Error('无法读取图片文件'))
    reader.readAsDataURL(blob)
  })
}

// 旧版编辑器和导图仍可直接显示 src。大图只把限宽预览放进富文本及撤销快照。
async function preview(blob, image) {
  const dimension = Math.max(image.naturalWidth, image.naturalHeight)
  if (blob.size <= inlineLimit && dimension <= 840) return null
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) throw Error('无法生成图片预览')
  // 纹理复杂的插画即便缩放后仍可能很大。再降一档，限制每份撤销快照的体积。
  try {
    for (const edge of [840, 512, 320]) {
      const ratio = Math.min(1, edge / dimension)
      canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio))
      canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio))
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      const thumb = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', edge === 840 ? .82 : .74))
      if (!thumb) throw Error('无法生成图片预览')
      if (thumb.size <= inlineLimit || edge === 320) return dataUrl(thumb)
    }
  } finally {
    canvas.width = canvas.height = 0
  }
}

async function originalRecord(workId, blob, name) {
  const bytes = await new Blob([JSON.stringify([workId, blob.type]), blob]).arrayBuffer()
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const id = 'reader-' + Array.from(digest, n => n.toString(16).padStart(2, '0')).join('')
  return { workId, id, name, blob, mime: blob.type, size: blob.size, createdAt: Date.now(), deletedAt: null }
}

export async function prepareReaderImages(sources, work, isCurrent) {
  const owner = work.work
  const valid = () => !!owner?.id && owner === work.work && !owner.deletedAt && isCurrent()
  const check = () => { if (!valid()) throw Error('插图位置已变化，请重新选择图片') }
  if (!sources?.length) throw Error('请选择图片')
  const originals = [], markup = []
  for (const source of sources) {
    check()
    const blob = sourceBlob(source)
    if (blob.size > maxBytes) throw Error('单张图片不能超过 10 MB')
    const url = URL.createObjectURL(blob)
    const image = new Image()
    try {
      image.src = url
      try { await image.decode() } catch { throw Error('图片无法解码，请检查文件') }
      check()
      const name = source.name || source.alt || '插图'
      const thumb = await preview(blob, image)
      if (thumb) {
        const file = await originalRecord(owner.id, blob, name)
        originals.push(file)
        image.dataset.readerAsset = file.id
      }
      image.dataset.readerImage = crypto.randomUUID()
      image.className = 'lore-image'
      image.alt = name
      image.draggable = false
      image.decoding = 'async'
      image.loading = 'lazy'
      image.src = thumb || await dataUrl(blob)
      markup.push(image.outerHTML)
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  check()
  if (originals.length) {
    const added = await storeReaderOriginals(owner.id, originals, valid)
    check()
    for (const meta of added) if (!work.assets.some(row => row.id === meta.id)) work.assets.push(meta)
  }
  return markup.join('')
}

export async function readerImageSource(item, work) {
  const owner = work.work
  if (!owner?.id || owner.id !== item?.node?.workId || item.hidden || item.node.deletedAt) return ''
  if (!item.assetId) return item.src
  await work.warmUrls([item.assetId])
  if (owner !== work.work || owner.deletedAt || item.node.html !== item.html) return ''
  return work.assetUrl(item.assetId) || item.src
}

export function canEditLoreImage(work, ui, node) {
  const owner = work.work
  if (!owner?.id || owner.deletedAt || !node?.id || node.workId !== owner.id || node.deletedAt ||
      work.mubuIndex.byId.get(node.id) !== node || work.tab !== 'lore' || ui.loreView !== 'detail' ||
      ui.readMode || ui.autosave?.restoring || work.aiApplying) return false
  const panel = new URLSearchParams(location.search).get('panel')
  if (panel) {
    const [type, workId, entity] = panel.split(':')
    if (type !== 'lore' || workId !== owner.id || (entity && entity !== node.id)) return false
  }
  return !isPopped(work, 'lore', '') && !isPopped(work, 'lore', node.id)
}

export function saveLoreImageChange(work, ui, node, html) {
  if (typeof html !== 'string' || html === node.html || autosave.composing ||
      !canEditLoreImage(work, ui, node)) return false
  work.mubuCheckpoint()
  work.mubuSetText(node.id, node.text, html)
  return true
}

export function saveOutlineImageChange(work, ui, node, html) {
  if (typeof html !== 'string' || !node?.id || html === node.html || autosave.composing ||
      work.tab !== 'outline' || work.outlineView !== 'text' || work.selOlnodeId !== node.id ||
      ui.readMode || !work.olnodeCanWrite(node)) return false
  work.olnodePushUndo(true)
  const changed = work.olnodeSetRich(node.id, node.text, html)
  // 把后续文字输入与插图分开，连续打字仍走原来的合并策略。
  work.olUndoAt = 0
  return changed
}
