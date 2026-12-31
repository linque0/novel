// 只记录节点和图片在文中的序号。相同图源和隐藏图片仍各占一个位置。
export function indexGallery(nodes, countOf, index = { groups: [], count: 0 }) {
  for (const node of nodes) {
    if (!node || node.deletedAt) continue
    const count = countOf(node)
    if (count > 0) {
      index.groups.push({ node, start: index.count, count })
      index.count += count
    }
  }
  return index
}

// 在当前页或灯箱定位时才读取相关节点的图片信息，不创建所有下级的缩略图。
export function galleryRange({ groups }, from, length, imagesOf) {
  const items = []
  const until = from + length
  for (const group of groups) {
    if (group.start >= until) break
    if (group.start + group.count <= from) continue
    const clips = imagesOf(group.node)
    items.push(...clips.slice(Math.max(0, from - group.start), until - group.start))
  }
  return items
}

export function galleryPosition({ groups }, item) {
  if (!item || item.node.id !== item.id || item.node.deletedAt || item.node.html !== item.html) return -1
  const group = groups.find(g => g.node === item.node)
  return group && item.index >= 0 && item.index < group.count ? group.start + item.index : -1
}

export function galleryLabel(node) {
  return (node.title || node.text || '').trimStart().slice(0, 44).split('\n', 1)[0].trimEnd() || '未命名条目'
}

export function galleryCaption(item) {
  return galleryLabel(item.node) + ' · 第 ' + (item.index + 1) + ' 张'
}
