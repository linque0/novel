// 适配自空想书典·设定 1.4.3 的琉璃图谱。只处理视图和投影，不依赖 Obsidian。
// Screen-space animation only. The layout, drag history and camera never sample these offsets.
export function idleMotion(level, count, links) {
  if (level === 'still' || count > 150 || links > 240) return null
  const active = level === 'active'
  const dense = count > 48 || links > 80
  return {
    fps: dense ? 15 : active ? 30 : 24,
    strength: (active ? 2.1 : 1) * (dense ? 0.6 : 1),
    period: active ? 1800 : 2650,
    lanes: active && !dense ? 4 : 2,
    dense,
  }
}

export function drift(id, group, depth, radius, seconds, strength) {
  const phase = group * 2.4 + id * 0.013
  const wave = seconds * 0.81 + phase
  const amount = Math.min(radius * 0.27, (1.25 + depth * 2.7) * strength)
  return {
    x: amount * (0.7 * Math.cos(wave) + 0.26 * Math.sin(wave * 1.4 + id)),
    y: amount * (0.8 * Math.sin(wave * 0.91) + 0.2 * Math.cos(wave * 1.3 + id)),
  }
}

// Split the edges into a few lanes. Only one edge in each lane catches light at a time.
export function glintProgress(index, count, lanes, time) {
  const lane = index % lanes
  const phase = time + lane * 0.63
  const turn = Math.floor(phase) % Math.ceil((count - lane) / lanes)
  if (turn !== Math.floor(index / lanes)) return null
  return phase % 1
}

// An edge click divides a single pulse at the hit point, irrespective of record direction.
export function transmission(links, origin, at, length) {
  const rays = new Map()
  const arrivals = new Map()
  if (origin != null) arrivals.set(origin, { source: null, delay: 0 })
  let until = 440
  for (const e of links) {
    const from = origin == null ? at : origin === e.a ? 0 : 1
    const delay = origin == null ? 0 : 60 + (e.key % 5) * 19
    const duration = Math.min(680, 340 + length(e.key) * 0.88)
    const pulses = []
    for (const to of [0, 1]) {
      const id = to ? e.b : e.a
      if (id === origin) continue
      const span = Math.max(160, duration * Math.abs(to - from))
      const arrival = delay + span - 90
      pulses.push({ from, to, delay, span })
      arrivals.set(id, { source: to ? e.a : e.b, delay: arrival })
      until = Math.max(until, arrival + 440)
    }
    rays.set(e.key, pulses)
  }
  return { rays, arrivals, until }
}
