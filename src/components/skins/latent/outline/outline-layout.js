// 只计算显示尺寸，不改写记忆宽度或画布坐标。
export const OUTLINE_LAYOUT_KEY = Symbol('outline-workspace')
export function normalizeOutlineWidth(side, value) {
  const fallback=side==='left'?260:320, min=side==='left'?180:260, max=side==='left'?420:480
  const number=value==null||value===''?NaN:Number(value)
  return Math.round(Math.max(min,Math.min(max,Number.isFinite(number)?number:fallback)))
}
export function outlineLayout({ width = 0, leftWidth, rightWidth, leftOpen = false, rightOpen = false } = {}) {
  const narrow = width < 980
  const gap = 8
  const left = !narrow && leftOpen ? Math.min(normalizeOutlineWidth('left', leftWidth),
    width - 440 - gap - (rightOpen ? 260 + gap : 0)) : 0
  const right = !narrow && rightOpen ? Math.min(normalizeOutlineWidth('right', rightWidth),
    width - 440 - gap - (left ? left + gap : 0)) : 0
  return { narrow, left, right, canvas: width - left - right - (left ? gap : 0) - (right ? gap : 0) }
}

export function initialExpandedContainers(nodes, saved) {
  const containers=new Set(nodes.filter(n=>n.kind==='container'&&!n.deletedAt).map(n=>n.id))
  if(Array.isArray(saved))return saved.filter(id=>containers.has(id))
  return nodes.filter(n=>containers.has(n.id)&&!n.parentId).map(n=>n.id)
}
