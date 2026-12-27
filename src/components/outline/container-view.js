// 展开只产生视图坐标。固定卡、已展开的容器和未发生相交的卡片始终使用原位。
export function containerAvoidance(rects) {
  const offsets = new Map()
  const frames = rects.filter(r => r.open)
  if (!frames.length) return offsets
  const intersects = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
  const fixed = [], moving = []
  for (const r of rects) {
    if (!r.open && !r.pin && frames.some(f => intersects(r, f))) moving.push(r)
    else fixed.push(r)
  }
  if (!moving.length) return offsets
  // 只为受影响的卡找空位，不把紧挨着的整列依次往下推。
  fixed.sort((a, b) => a.y - b.y)
  moving.sort((a, b) => a.y - b.y || a.x - b.x)
  for (const r of moving) {
    const next = { ...r }
    for (const obstacle of fixed) {
      if (obstacle.y >= next.y + next.h) break
      if (intersects(next, obstacle)) next.y = obstacle.y + obstacle.h + 20
    }
    offsets.set(r.id, next.y - r.y)
    const index = fixed.findIndex(o => o.y > next.y)
    fixed.splice(index < 0 ? fixed.length : index, 0, next)
  }
  return offsets
}

export function containerRemovalText(label, count) {
  return '删除「' + label + '」和内部全部 ' + count + ' 个模块？已包括嵌套内容。若要保留内容，请选择“解散容器”。'
}
