// 优先采用原书架的卡宽和步进。玻璃框占 20px，内页宽高比 2:3，行内另留 16px 焦点空间。
const COVER_SIZES = [
  // 换大封面时五册仍要放得下，避免窗口变宽时两端的书突然消失。
  { minWidth: Math.ceil(212 * (4 + .79) + 16), card: 212, step: 248 },
  { minWidth: 560, card: 168, step: 196 },
  { minWidth: 0, card: 128, step: 150 }
]
const SHORT_WINDOW = { card: 112, step: 131 }

export function shelfCoverLayout(width, height) {
  const { card, step } = COVER_SIZES.find(size =>
    width >= size.minWidth && height >= (size.card - 20) * 1.5 + 20 + 16
  ) || SHORT_WINDOW
  // 两侧的远景封面缩至 .79。空间不足时只保留相邻两册。
  const farStep = Math.floor((width - card * .79 - 16) / 4)
  const radius = farStep >= card ? 2 : 1
  return { card, step: radius === 2 ? Math.min(step, farStep) : step, radius }
}

// 保留两端的透明卡位。一次最多能点到 radius 格外的书，进出场都要有前一帧的位置。
// focus 是书目下标，position 连续计数，跨首尾时不会回绕。同一本书在两端的节点彼此独立。
export function shelfSlots(works, focus, radius, position = 0) {
  const count = works.length
  if (!count) return []
  const slots = []
  // 偶数本的对侧只在左边显示一次。
  const first = -Math.min(radius, Math.floor(count / 2))
  const last = Math.min(radius, Math.floor((count - 1) / 2))
  const buffer = Math.min(radius, count - 1)
  for (let offset = first - buffer; offset <= last + buffer; offset++) {
    const index = ((focus + offset) % count + count) % count
    const work = works[index]
    const state = offset < first || offset > last ? 'out' : ['focus', 'near', 'far'][Math.abs(offset)]
    const slotKey = (position + offset) + ':' + work.id
    slots.push({ work, index, offset, state, slotKey })
  }
  return slots
}

export function coverTitleLayout(title) {
  const text = String(title || '').trim()
  const length = Array.from(text).length
  if (length && length <= 6 && !/[\p{Script=Latin}\p{Number}]/u.test(text)) {
    return length === 6 ? 'is-tall' : ''
  }
  return length > 8 ? 'is-wide is-long' : 'is-wide'
}
