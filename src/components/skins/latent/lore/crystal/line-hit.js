// 适配自空想书典·设定 1.4.3 的琉璃图谱。只处理视图和投影，不依赖 Obsidian。
// The curve and its growing interval belong to the last painted frame.
// Use the full quadratic hull for rejection, including curves that bend back
// on screen even though both ends are outside the viewport.
export function createCurveHitTest(a, b, cx, cy, at, start, length) {
  const left = Math.min(a.x, b.x, cx)
  const right = Math.max(a.x, b.x, cx)
  const top = Math.min(a.y, b.y, cy)
  const bottom = Math.max(a.y, b.y, cy)
  let samples
  return (pos, limit) => {
    if (pos.x < left - limit || pos.x > right + limit || pos.y < top - limit || pos.y > bottom + limit)
      return null
    // Retain the original 16-segment test, including its ordering and tie break.
    samples ??= Array.from({ length: 17 }, (_, i) => at(start + (length * i) / 16))
    let closest = -1
    for (let i = 1; i < samples.length; i++) {
      const p = samples[i - 1]
      const q = samples[i]
      const dx = q.x - p.x
      const dy = q.y - p.y
      const along = ((pos.x - p.x) * dx + (pos.y - p.y) * dy) / (dx * dx + dy * dy || 1)
      const t = Math.max(0, Math.min(1, along))
      const distance = Math.hypot(pos.x - p.x - dx * t, pos.y - p.y - dy * t)
      if (distance < limit) {
        limit = distance
        closest = start + (length * (i - 1 + t)) / 16
      }
    }
    return closest < 0 ? null : { distance: limit, t: closest }
  }
}
