export const writingPanels = {
  directory: { label: '章节栏', capsule: '章节', minW: 180, minH: 200 },
  notes: { label: '批注栏', capsule: '批注', minW: 200, minH: 200 }
}

// 两侧把手各伸出 4px，留出余量，避免拖动命中稿纸。
const gap = 10
const minPaper = 320 + 24

export function foldWritingFormats(width, uiFontScale = 100) {
  return width < 760 * Math.max(1, uiFontScale / 100)
}

export function writingPanelPriority(size, requested) {
  if (!requested || size.w < requested.w || size.h < Math.min(requested.h, writingPanels[requested.key].minH)) return ''
  return requested.key
}

// 只保存手动调过的方向，不能把另一轴临时避让的位置写回。
export function writingPanelPatch(initial, rect, size, axis) {
  if (rect.x === initial.x && rect.y === initial.y && rect.w === initial.w && rect.h === initial.h) return null
  const patch = {}
  if ((rect.x !== initial.x || axis === 'x') && size.w > rect.w) patch.x = rect.x / (size.w - rect.w)
  if ((rect.y !== initial.y || axis === 'y') && size.h > rect.h) patch.y = rect.y / (size.h - rect.h)
  if (axis === 'x') patch.w = Math.round(rect.w)
  if (axis === 'y') patch.h = Math.round(rect.h)
  return patch
}

const clamp = (value, max) => Math.max(0, Math.min(value, max))
const sizeValue = value => Number.isFinite(value) && value > 0 ? value : undefined

export function normalizeWritingLayout(value) {
  const layout = {}
  for (const key of ['directory', 'notes', 'directoryCapsule', 'notesCapsule', 'paper']) {
    const input = value?.[key]
    if (!input || typeof input !== 'object') continue
    const rect = {}
    for (const axis of ['w', 'h']) {
      if (!key.endsWith('Capsule') && sizeValue(input[axis])) rect[axis] = input[axis]
    }
    for (const axis of ['x', 'y']) {
      if (key !== 'paper' && Number.isFinite(input[axis])) rect[axis] = clamp(input[axis], 1)
    }
    if (Object.keys(rect).length) layout[key] = rect
  }
  return layout
}

// 在实际可用区域中取连续的最大空列。拖动、同侧叠放和胶囊都参与计算。
export function writingSpace(size, panels) {
  const rects = Object.values(panels).filter(Boolean).sort((a, b) => a.x - b.x)
  let left = 0, top = 0
  let best = { left: 0, right: 0, width: 0 }
  for (const rect of rects) {
    if (rect.drawer) {
      top = rect.h + gap
      continue
    }
    const width = rect.x - gap - left
    if (width > best.width) best = { left, right: size.w - rect.x + gap, width }
    left = Math.max(left, rect.x + rect.w + gap)
  }
  if (size.w - left > best.width) best = { left, right: 0, width: size.w - left }
  return { ...best, top }
}

function fits(rect, other, size, reserve) {
  if (rect.x < 0 || rect.y < 0 || rect.x + rect.w > size.w || rect.y + rect.h > size.h) return false
  if (other && rect.x < other.x + other.w + gap && rect.x + rect.w + gap > other.x &&
      rect.y < other.y + other.h + gap && rect.y + rect.h + gap > other.y) return false
  return writingSpace(size, [rect, other]).width >= reserve
}

export function placeWritingRect(rect, other, size, reserve = 0) {
  const { w, h } = rect
  const x = clamp(rect.x, size.w - w)
  const y = clamp(rect.y, size.h - h)
  if (fits({ x, y, w, h }, other, size, reserve)) return { x, y, w, h }
  // 碰到另一栏或正文列时，只需比较临界位置。允许移到另一侧或上下叠放。
  const xs = [x, 0, size.w - w, reserve + gap, size.w - reserve - gap - w]
  const ys = [y]
  if (other) {
    const before = other.x - gap - w
    const after = other.x + other.w + gap
    xs.push(before, after, before - reserve - gap, after + reserve + gap)
    ys.push(other.y - gap - h, other.y + other.h + gap)
  }
  return xs.flatMap(x => ys.map(y => ({ x, y, w, h })))
    .filter(p => fits(p, other, size, reserve))
    .sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0] || null
}

function requestedRect(size, layout, key, open, w) {
  const saved = layout[open ? key : key + 'Capsule'] || {}
  const h = open ? Math.min(size.h, Math.max(writingPanels[key].minH, saved.h ?? size.h)) : Math.min(58, size.h)
  const x = (saved.x ?? (key === 'notes' ? 1 : 0)) * (size.w - w)
  return { key, open, w, h, x, y: (saved.y ?? 0) * (size.h - h) }
}

export function preferredWritingWidth(size, layout, axis) {
  // 手动拉宽浮栏时可以借用稿纸余量，移动或自动排布仍优先作者的稿宽。
  if (axis === 'x') return minPaper
  // 默认约 30 个正文汉字加纸边。手调稿宽优先，临时收窄只影响本次排布。
  const preferred = layout.paper?.w ? layout.paper.w + 24 : Math.max(480, (size.fontSize || 18) * 30 + 80)
  return Math.max(minPaper, Math.ceil(preferred))
}

export function arrangeWritingPanels(size, layout, visible, priority, sideWidth = 252) {
  const keys = Object.keys(writingPanels).filter(key => visible[key] != null)
  if (!keys.length || size.w <= 0 || size.h <= 0) return {}
  if (keys.includes(priority)) keys.sort((a, b) => Number(b === priority) - Number(a === priority))
  const capsule = Math.min(size.w <= 480 ? 22 : 32, Math.floor(size.w / keys.length) - gap)
  if (capsule <= 0) return {}
  const available = size.w - keys.length * gap
  let reserve = Math.min(available - keys.length * capsule, preferredWritingWidth(size, layout))
  // 旧布局可能带有小数宽度。与测量层、拖动落盘保持整像素，避免临界点误判为无解。
  const wanted = key => Math.max(writingPanels[key].minW, Math.round(layout[key]?.w ?? (key === 'directory' ? sideWidth : 280)))
  const [first, second] = keys
  if (first === priority && visible[first]) {
    // 仅显式展开才允许借用部分行宽。再窄时以顶部抽屉暂代，不压在正文上。
    const room = available - (second ? capsule : 0) - minPaper
    if (room < writingPanels[first].minW || size.h < writingPanels[first].minH) {
      return { [first]: { key: first, open: true, drawer: true, x: 0, y: 0, w: size.w, h: Math.min(280, Math.floor(size.h * 0.46)) } }
    }
    reserve = Math.min(reserve, minPaper + Math.max(0, room - wanted(first)))
  }

  let budget = available - reserve
  const rects = keys.map((key, index) => {
    const { minW, minH } = writingPanels[key]
    let keep = !index && second ? capsule : 0
    if (keep && visible[second] && budget >= minW + writingPanels[second].minW) keep = writingPanels[second].minW
    const open = !!visible[key] && minW <= budget - keep && size.h >= minH
    const w = open ? Math.min(wanted(key), budget - keep) : capsule
    budget -= w
    return requestedRect(size, layout, key, open, w)
  })
  const [a, b] = rects
  if (!fits(a, b, size, reserve)) {
    // 先给另一栏预留一个边，再在剩余区域内寻找离原位置最近的落点。
    const start = placeWritingRect(a, null, size, reserve + (b ? b.w + gap : 0))
    const next = b && start && placeWritingRect(b, start, size, reserve)
    if (start && (!b || next)) {
      Object.assign(a, start)
      if (b) Object.assign(b, next)
    } else {
      // 极端舍入误差下仍保证可编辑区，原始偏好保持不变。
      a.x = first === 'directory' ? 0 : size.w - a.w
      if (b) b.x = first === 'directory' ? size.w - b.w : 0
    }
  }
  return Object.fromEntries(rects.map(rect => [rect.key, rect]))
}

export function resizeWritingPanel(rect, other, size, axis, delta, reserve = 0) {
  const { key, x, y, w, h } = rect
  const { minW, minH } = writingPanels[key]
  if (axis === 'h') {
    const room = other && x < other.x + other.w + gap && x + w > other.x - gap && y + h <= other.y
      ? other.y - gap - y : size.h - y
    return { ...rect, h: Math.min(room, Math.max(Math.min(minH, h), h + delta)) }
  }
  const leading = key === 'notes'
  const end = x + w
  let room = leading ? end : size.w - x
  if (other && y < other.y + other.h + gap && y + h > other.y - gap) {
    if (leading && x >= other.x + other.w) room = end - other.x - other.w - gap
    if (!leading && end <= other.x) room = other.x - gap - x
  }
  if (reserve) {
    const area = writingSpace(size, [rect, other])
    if (leading && x >= area.left + area.width) room = Math.min(room, end - area.left - reserve - gap)
    if (!leading && end <= area.left) room = Math.min(room, size.w - area.right - reserve - gap - x)
  }
  const width = Math.min(room, Math.max(Math.min(minW, w), w + (leading ? -delta : delta)))
  return { ...rect, w: width, x: leading ? end - width : x }
}
