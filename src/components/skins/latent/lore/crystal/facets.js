// 适配自空想书典·设定 1.4.3 的琉璃图谱。只处理视图和投影，不依赖 Obsidian。
// Per-view CPU projection, glass shading and sprite cache. No timers or host I/O.
export function createFacets({ document, st, g, family, rotate, smooth }) {
  const sn = Math.sin,
    cs = Math.cos,
    tau = 2 * Math.PI
  let D = 1,
    light = false,
    shown = [],
    selected = null
  const deg = Math.PI / 180
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v))
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const sub = (a, b) => a.map((x, i) => x - b[i])
  const norm = (a) => a.map((k) => k / Math.hypot(...a))
  const cross = ([a, b, c], [x, y, z]) => [b * z - c * y, c * x - a * z, a * y - b * x]
  const mean = (P) => [0, 1, 2].map((i) => P.reduce((s, p) => s + p[i] / P.length, 0))
  const interp = (a, b, k) => a + (b - a) * k
  const mix = (a, b, k) => a.map((x, i) => interp(x, b[i], k))
  const channel = (n) => Math.round(clamp(n, 0, 255))
  const rgb = (a, opacity = 1) =>
    `rgba(${channel(a[0])},${channel(a[1])},${channel(a[2])},${clamp(opacity)})`
  const parse = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))

  const names = [
    '六十二面体',
    '三十二面体',
    '二十六面体',
    '正二十面体',
    '正十二面体',
    '正八面体',
    '正六面体',
    '正四面体',
  ]
  // Each level keeps its own glass colour regardless of focus, distance or role.
  // Stops describe the deep body, absorbed light, dye, backlight and bright cut.
  const liuliNames = ['蜜珀', '孔雀青', '紫晶', '珊瑚', '霁蓝', '竹青', '胭脂', '月白']
  const liuli = [
    '311332 a3441e f7982a ffd16a fff8db',
    '081e38 055463 11b69f 6ef6cb dffff8',
    '25134d 4f339d 9672ee d19aff f1e7ff',
    '441432 a4273c f96d4f ffaa84 fff0ce',
    '19194d 134b9f 348dfa 68d5ff e1fcff',
    '102d33 387536 86bf44 d3ec73 fcffd3',
    '430e3c 8c205e ed569f ff98bd ffe4e6',
    '252442 4c658c 9bbdd8 cde4e5 fff8e9',
  ].map((row) => row.split(' ').map(parse))
  // IDs persist in data.json. Both skeletons can show the original solid as a reference.
  const cageNames = [
    '菱形十二面',
    '截半立方',
    '正二十面',
    '正十二面',
    '截角四面',
    '正八面',
    '正六面',
    '正四面',
  ]
  const styles = {
    0: { name: '原版晶面', note: '初版材质 · 对照', tiers: names },
    7: { name: '棱线', note: '多面体 · 明暗棱线', tiers: cageNames },
    10: { name: '纯线', note: '只看晶面棱线', tiers: names },
    11: { name: '薄玻璃', note: '浅色透光 · 推荐', tiers: names },
    12: { name: '厚玻璃', note: '加深反射与边缘', tiers: names },
    13: { name: '薄玻璃', note: '浅色透光 · 推荐', tiers: cageNames },
    14: { name: '厚玻璃', note: '加深反射与边缘', tiers: cageNames },
  }
  const phi = (1 + Math.sqrt(5)) / 2,
    sgn = [-1, 1]
  const ico = [],
    cube = [],
    oct = [],
    tet = [[0, 1, 0]]
  for (let a of sgn) {
    oct.push([a, 0, 0], [0, a, 0], [0, 0, a])
    for (let b of sgn) {
      ico.push(norm([0, a, phi * b]), norm([a, phi * b, 0]), norm([phi * b, 0, a]))
      for (let c of sgn) cube.push(norm([a, b, c]))
    }
  }
  for (let j = 0; j < 3; j++) {
    const a = (2 * Math.PI * j) / 3,
      s = Math.sqrt(8) / 3
    tet.push([s * Math.cos(a), -1 / 3, s * Math.sin(a)])
  }
  function regular(vertices, sides) {
    const dist = Math.min(...vertices.slice(1).map((p) => Math.hypot(...sub(p, vertices[0]))))
    const faces = []
    for (let i = 0; i < vertices.length - 2; i++)
      for (let j = i + 1; j < vertices.length - 1; j++)
        for (let k = j + 1; k < vertices.length; k++) {
          const a = vertices[i],
            b = vertices[j],
            c = vertices[k]
          let n = norm(cross(sub(b, a), sub(c, a)))
          if (dot(n, a) < 0) n = n.map((x) => -x)
          const d = dot(n, a)
          if (vertices.some((p) => dot(p, n) > d + 1e-6) || faces.some((f) => dot(f.n, n) > 1 - 1e-6))
            continue
          const loop = vertices.filter((p) => Math.abs(dot(n, p) - d) < 1e-6)
          const mid = mean(loop),
            u = norm(sub(loop[0], mid)),
            v = cross(n, u)
          const alpha = (p) => Math.atan2(dot(v, sub(p, mid)), dot(u, sub(p, mid)))
          loop.sort((p, q) => alpha(p) - alpha(q))
          if (
            loop.length !== sides ||
            loop.some((p, m) => Math.abs(Math.hypot(...sub(p, loop[(m + 1) % sides])) - dist) > 1e-6)
          )
            throw Error('Invalid face')
          faces.push({ n, d, loop })
        }
    return faces
  }
  const first = regular(ico, 3)
  const geometry = [
    first,
    regular(
      first.map((f) => f.n),
      5,
    ),
    regular(oct, 3),
    regular(cube, 4),
    regular(tet, 3),
  ]
  if (geometry.some((f, i) => f.length !== [20, 12, 8, 6, 4][i])) throw Error('Invalid geometry')
  function arrange(points, normal) {
    const n = norm(normal),
      d = Math.max(...points.map((v) => dot(n, v)))
    const loop = points.filter((p) => Math.abs(dot(p, n) - d) < 1e-7)
    const mid = mean(loop),
      u = norm(sub(loop[0], mid)),
      v = cross(n, u)
    const angle = (p) => Math.atan2(dot(v, sub(p, mid)), dot(u, sub(p, mid)))
    if (loop.length < 3) throw Error('Support plane without polygon')
    return { n, d, loop: loop.sort((a, b) => angle(a) - angle(b)) }
  }
  function derive(base, expanded) {
    const normals = base.map((f) => f.n)
    const vertices = [...new Set(base.flatMap((f) => f.loop))]
    const shortest = (points) => Math.min(...points.slice(1).map((v) => Math.hypot(...sub(points[0], v))))
    const side = shortest(vertices),
      dual = shortest(normals)
    const edges = []
    for (let i = 0; i < vertices.length; i++)
      for (let j = i + 1; j < vertices.length; j++) {
        const a = vertices[i],
          b = vertices[j]
        if (Math.abs(Math.hypot(...sub(a, b)) - side) < 1e-7) edges.push(norm(a.map((v, k) => v + b[k])))
      }
    const points = expanded
      ? base.flatMap(({ n, loop }) => loop.map((p) => norm(p.map((x, i) => x / side + n[i] / dual))))
      : edges
    const planes = expanded ? [...vertices, ...normals, ...edges] : [...vertices, ...normals]
    const result = planes.map((n) => arrange(points, n))
    const measure = shortest(points)
    for (const { loop } of result) {
      if (loop.some((p, i) => Math.abs(Math.hypot(...sub(p, loop[(i + 1) % loop.length])) - measure) > 1e-6))
        throw Error('Unequal edge lengths')
    }
    if (points.length - result.reduce((n, f) => n + f.loop.length, 0) / 2 + result.length !== 2)
      throw Error('Incomplete surface')
    return result
  }
  const solidForms = [
    derive(geometry[0], true),
    derive(geometry[0], false),
    derive(geometry[3], true),
    ...geometry,
  ]
  const counts = [62, 32, 26, 20, 12, 8, 6, 4]
  const families = [
    [20, 30, 12],
    [20, 0, 12],
    [8, 18, 0],
  ]
  solidForms.forEach((faces, i) => {
    if (
      faces.length !== counts[i] ||
      (i < 3 && families[i].some((n, k) => faces.filter((f) => f.loop.length === k + 3).length !== n))
    )
      throw Error('Unexpected face count')
  })
  function outline(verts) {
    const order = verts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1])
    function half(sorted) {
      const h = []
      for (const p of sorted) {
        while (h.length > 1) {
          const b = h.at(-1),
            a = h.at(-2)
          if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0.0001) break
          h.pop()
        }
        h.push(p)
      }
      return h.slice(0, -1)
    }
    return half(order).concat(half(order.reverse()))
  }
  const grain = document.createElement('canvas')
  grain.width = grain.height = 128
  const gctx = grain.getContext('2d'),
    bits = gctx.createImageData(128, 128)
  let seed = 91
  for (let k = 0; k < bits.data.length; k += 4) {
    seed = (seed * 1664525 + 1013904223) >>> 0
    const x = seed > 2147483648 ? 255 : 0
    bits.data.set([x, x, x, Math.floor((seed % 96) / 7)], k)
  }
  gctx.putImageData(bits, 0, 0)
  function path(ctx, pts) {
    ctx.beginPath()
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
    ctx.closePath()
  }

  const yaw = 32
  const colors = liuli
  const key = norm([-0.66, 0.9, 0.39]),
    softbox = norm([0.77, 0.27, -0.25])
  const ink = (t, b) => {
    const q = clamp(b, 0, 0.9999) * 4,
      l = Math.floor(q)
    return mix(colors[t][l], colors[t][l + 1], q - l)
  }
  const paper = [255, 251, 246],
    cool = [194, 215, 251]
  function projectSolid(t, r, tilt, bearing, swatch = false) {
    const a = (yaw + [-32, -77, -24, -32, -24, -12, 3, 0][t] + tilt + 26 * sn(bearing * 1.47)) * deg
    const e =
      ([31.7175, 38.0928, 12, 31.7175, 25, 9, 25, 15][t] +
        4 * Math.sin(a) +
        tilt * 0.21 +
        11 * sn(bearing * 1.07)) *
      deg
    const ca = Math.cos(a),
      sa = Math.sin(a),
      ce = Math.cos(e),
      se = Math.sin(e)
    const rot = ([x, y, z]) => {
      const v = ca * z - sa * x
      const point = [ca * x + sa * z, -ce * y + se * v, se * y + ce * v]
      const [a, b, c] = swatch ? point : rotate(point)
      return [a, -b, c]
    }
    const cam = 8.8
    // Front and back share projected vertices. Skip the rear lattice at small sizes.
    const faces = [],
      rear = [],
      projected = new Map()
    const showRear = r > 13 && st.transparency > 0
    function projectVertex(vertex) {
      let pt = projected.get(vertex)
      if (!pt) {
        const [x, y, z] = rot(vertex),
          factor = (cam * r) / (cam - z)
        pt = [x * factor, -y * factor]
        projected.set(vertex, pt)
      }
      return pt
    }
    for (const { loop, n, d } of solidForms[t]) {
      const normal = rot(n)
      if (normal[2] * cam > d + 0.00001) faces.push({ normal, p: loop.map(projectVertex) })
      else if (showRear) rear.push({ loop: loop.map(projectVertex), normal })
    }
    const hull = outline(faces.flatMap((f) => f.p))
    const x = hull.map((p) => p[0]),
      y = hull.map((p) => p[1])
    const mx = (Math.min(...x) + Math.max(...x)) * 0.5,
      my = (Math.min(...y) + Math.max(...y)) * 0.5
    return { faces, rear, hull, mx, my, outline: hull.map(([a, b]) => [(a - mx) / r, (b - my) / r]) }
  }
  function model(ctx, t, cx, cy, r, big, bright, ring, shape) {
    const { faces, rear, hull, mx, my } = shape
    const transmission = st.transparency / 100
    ctx.save()
    ctx.translate(cx - mx, cy - my)
    ctx.lineJoin = 'round'
    if (ring > 0.01) {
      const rim = hull.map(([a, b]) => {
        const q = 1 + (3.6 + bright * 1.2) / Math.hypot(a - mx, b - my)
        return [mx + (a - mx) * q, my + (b - my) * q]
      })
      path(ctx, rim)
      ctx.fillStyle = rgb(light ? [247, 246, 242] : [19, 21, 26], ring)
      ctx.fill()
      ctx.strokeStyle = rgb(ink(t, 0.76), ring * 0.9)
      ctx.lineWidth = 0.98
      ctx.stroke()
    }
    path(ctx, hull)
    ctx.fillStyle = rgb(ink(t, 0.3))
    ctx.fill()
    ctx.save()
    ctx.clip()
    for (const { normal: n, p } of faces) {
      const up = n[1],
        keyLight = dot(n, key),
        rim = dot(n, softbox)
      const grazing = 1 - n[2]
      const scatter = transmission * (light ? -0.055 : 0.105 + 0.36 * grazing * grazing)
      const lum =
        0.327 +
        0.47 * keyLight +
        0.058 * up +
        0.144 * Math.max(0, rim) +
        0.105 * grazing +
        0.084 * bright +
        scatter
      const left = Math.min(...p.map((v) => v[0])),
        right = Math.max(...p.map((v) => v[0]))
      const top = Math.min(...p.map((v) => v[1])),
        base = Math.max(...p.map((v) => v[1]))
      const g = ctx.createLinearGradient(left, top, right * 0.61 + left * 0.39, base)
      const haze = 0.05 + 0.085 * Math.max(0, up)
      g.addColorStop(0, rgb(ink(t, lum + haze + 0.043)))
      g.addColorStop(0.56, rgb(ink(t, lum)))
      g.addColorStop(1, rgb(ink(t, lum - 0.093)))
      path(ctx, p)
      ctx.fillStyle = ctx.strokeStyle = g
      ctx.lineWidth = 0.85
      ctx.fill()
      ctx.stroke()
      if (big) {
        const v = ctx.createLinearGradient(left, base, right, top)
        const sheen = 0.125 * Math.max(0, keyLight) + 0.09 * Math.max(0, rim) + bright * 0.07
        v.addColorStop(0, rgb(cool, 0.113))
        v.addColorStop(0.315, rgb(paper, 0))
        v.addColorStop(0.78, rgb(paper, sheen * 0.81))
        v.addColorStop(1, rgb(cool, 0.024))
        ctx.fillStyle = v
        ctx.fill()
      }
    }
    if (big) {
      ctx.fillStyle = ctx.createPattern(grain, 'repeat')
      ctx.fillRect(-r * 1.35, -r * 1.35, r * 2.7, r * 2.7)
    }
    // Apply transmission once to the complete surface. The outer rim and
    // the lit front edges retain their contrast, independently of the fill.
    if (transmission > 0) {
      ctx.save()
      ctx.globalCompositeOperation = 'destination-out'
      ctx.globalAlpha = transmission
      ctx.fillStyle = '#000'
      ctx.fillRect(-r * 1.4, -r * 1.4, 2.8 * r, 2.8 * r)
      ctx.restore()
      if (rear.length) {
        const detail = clamp((r - 13) / 24)
        const gain = transmission * detail * (t === 0 ? 0.76 : 1)
        // Catch light on the inward-facing planes, without closing the alpha
        // channel again. The rear planes move in opposition to the front facets.
        ctx.save()
        ctx.globalCompositeOperation = 'source-atop'
        for (const { loop, normal } of rear) {
          const bounce = clamp(-dot(normal, key))
          if (!bounce) continue
          path(ctx, loop)
          ctx.fillStyle = rgb(ink(t, 0.71 + 0.24 * bounce), gain * 0.74 * bounce)
          ctx.fill()
        }
        ctx.restore()
        const through = ctx.createLinearGradient(-r * 0.54, -r, r * 0.45, r)
        through.addColorStop(0, rgb(ink(t, 0.88), gain * 0.35))
        through.addColorStop(0.52, rgb(ink(t, 0.94), gain))
        through.addColorStop(1, rgb(ink(t, 0.76), gain * 0.53))
        ctx.strokeStyle = through
        ctx.lineWidth = clamp(r * 0.02, 0.62, 1.12)
        ctx.beginPath()
        for (const { loop } of rear) {
          ctx.moveTo(...loop[0])
          for (let j = 1; j < loop.length; j++) ctx.lineTo(...loop[j])
          ctx.closePath()
        }
        ctx.stroke()
      }
    }
    if (r > 11) {
      for (const { normal: n, p } of faces) {
        const strength = clamp(0.29 + 0.2 * dot(n, key) + 0.09 * bright + 0.085 * Math.abs(n[0]))
        path(ctx, p)
        ctx.save()
        ctx.clip()
        const g = ctx.createLinearGradient(-r * 0.54, -r, r * 0.44, r)
        g.addColorStop(0, rgb(paper, strength + 0.38))
        g.addColorStop(0.46, rgb(paper, strength))
        g.addColorStop(1, rgb(cool, 0.14))
        ctx.strokeStyle = g
        ctx.lineWidth = big ? 1.24 : 0.8
        ctx.stroke()
        if (big) {
          for (let j = 0; j < p.length; j++) {
            const q = p[j],
              v = p[(j + 1) % p.length],
              mid = [(q[0] + v[0]) / 2, (q[1] + v[1]) / 2]
            const l = Math.hypot(q[1] - v[1], v[0] - q[0])
            const a = (q[1] - v[1]) / l,
              b = (v[0] - q[0]) / l
            const inward = Math.sign(
              p.reduce((sum, pt) => sum + (pt[0] - mid[0]) * a + (pt[1] - mid[1]) * b, 0),
            )
            const hr = 1.35
            const g = ctx.createLinearGradient(
              mid[0],
              mid[1],
              mid[0] + a * hr * inward,
              mid[1] + b * hr * inward,
            )
            const shine = clamp((0.48 * a + 0.81 * b) * inward * 0.52 + 0.32 + n[1] * 0.15)
            g.addColorStop(0, rgb(paper, shine * 0.88))
            g.addColorStop(0.31, rgb(paper, shine * 0.39))
            g.addColorStop(0.77, rgb([20, 18, 38], 0.16 * (1 - shine)))
            g.addColorStop(1, rgb([20, 18, 38], 0))
            ctx.beginPath()
            ctx.moveTo(...q)
            ctx.lineTo(...v)
            ctx.strokeStyle = g
            ctx.lineWidth = hr * 2
            ctx.stroke()
          }
        }
        ctx.restore()
      }
    }
    ctx.restore()
    const edge = ctx.createLinearGradient(-r * 0.6, -r, r * 0.74, r)
    edge.addColorStop(0, rgb(ink(t, 0.98)))
    edge.addColorStop(0.32, rgb(ink(t, 0.84)))
    edge.addColorStop(0.75, rgb(ink(t, 0.41)))
    edge.addColorStop(1, rgb(ink(t, 0.74)))
    path(ctx, hull)
    ctx.strokeStyle = edge
    ctx.lineWidth = (big ? 0.94 : 0.78) + transmission * 0.65
    ctx.stroke()
    ctx.restore()
  }
  // Line studies use vertex pairs, without a filled mesh. For a polyhedron,
  // incident face normals determine which edges belong to its silhouette.
  function hullFaces(points, normals) {
    return normals.map((n) => arrange(points, norm(n)))
  }
  const cornerCut = derive(geometry[3], false)
  const rhombic = hullFaces(
    [...cube.map((p) => p.map((x) => (x * Math.sqrt(3)) / 2)), ...oct],
    Array.from(new Set(cornerCut.flatMap((f) => f.loop))),
  )
  const truncPoints = tet.flatMap((p) => tet.filter((q) => p !== q).map((q) => norm(mix(p, q, 1 / 3))))
  const truncated = hullFaces(truncPoints, [...tet, ...tet.map((p) => p.map((x) => -x))])
  const cages = [rhombic, cornerCut, solidForms[3], solidForms[4], truncated, ...solidForms.slice(5)]
  function cageLines(faces) {
    const points = [...new Set(faces.flatMap((f) => f.loop))]
    const pairs = new Map()
    const motif = faces.reduce((a, b) =>
      dot(a.n, [-0.46, 0.61, 0.94]) > dot(b.n, [-0.46, 0.61, 0.94]) ? a : b,
    )
    for (const face of faces) {
      const loop = face.loop
      for (let i = 0; i < loop.length; i++) {
        const a = loop[i],
          b = loop[(i + 1) % loop.length],
          u = points.indexOf(a),
          v = points.indexOf(b)
        const id = Math.min(u, v) * points.length + Math.max(u, v)
        if (!pairs.has(id)) pairs.set(id, { a, b, normals: [] })
        const edge = pairs.get(id)
        edge.normals.push(face)
        if (face === motif) edge.accent = true
      }
    }
    return { points, edges: Array.from(pairs.values()) }
  }
  const skeletons = cages.map(cageLines)
  // Interrupt the more distant stroke at a projected crossing. Interpolating
  // z/(camera-z) in screen space gives the correct front/back order.
  function crossings(lines, gap) {
    for (let i = 0; i < lines.length; i++)
      for (let j = 0; j < i; j++) {
        const a = lines[i],
          b = lines[j]
        const den = a.dx * b.dy - a.dy * b.dx
        if (Math.abs(den) < 1e-6) continue
        const x = b.a[0] - a.a[0],
          y = b.a[1] - a.a[1]
        const u = (x * b.dy - y * b.dx) / den,
          v = (x * a.dy - y * a.dx) / den
        if (u <= 0 || u >= 1 || v <= 0 || v >= 1) continue
        const dz = interp(a.a[2], a.b[2], u) - interp(b.a[2], b.b[2], v)
        if (Math.abs(dz) < 0.035) continue
        const back = dz > 0 ? b : a,
          at = dz > 0 ? v : u
        const width = (gap * Math.min(1, Math.abs(dz) * 5)) / back.len
        if (at > width && at < 1 - width) back.gaps.push([at - width, at + width])
      }
  }
  // A thin-shell visual approximation. Both line and facet passes share the
  // same projected hull, face normals and camera. No background blur or halo.
  const crystalCages = solidForms.map(cageLines)
  // Sample a coloured glass volume through each planar front face. Convexity
  // guarantees one front hit per pixel, so there is no ray march or depth sort.
  const dyes = new WeakMap()
  function dyeTable(row) {
    if (dyes.has(row)) return dyes.get(row)
    const table = new Float32Array(256 * 3)
    for (let i = 0; i < 256; i++) {
      const u = (i / 255) * 4,
        k = Math.min(3, u | 0)
      for (let j = 0; j < 3; j++) table[i * 3 + j] = interp(row[k][j], row[k + 1][j], u - k)
    }
    dyes.set(row, table)
    return table
  }
  // A convex solid has one entry and one exit. For one facet the refracted
  // direction is constant to first order. Project the distance to each possible
  // exit plane into screen coordinates; all distances share one denominator.
  function exitPlanes(planes, face, ray) {
    const { normal: n, d, p: loop, cx, cy } = face
    const [x, y, z] = n,
      k = 8.8,
      f = z - d / k,
      limits = []
    for (const plane of planes) {
      const m = plane.normal,
        h = plane.d,
        dir = dot(ray, m)
      if (dir < 1e-5) continue
      const u = ((m[2] - h / k) * x - m[0] * f) / dir
      const v = ((m[2] - h / k) * y - m[1] * f) / dir
      const w = (h * z - d * m[2]) / dir
      // Beyond the diameter at every corner, so this plane cannot be hit.
      if (!loop.some(([a, b]) => a * u + b * v + w < 2.01 * (z - (a * x + b * y) / k))) continue
      limits.push({ u, v, w, light: plane.backlight - 0.085 * (1 - dir) })
    }
    if (limits.length <= 4) return limits
    // All distances share a denominator. A plane farther than another at every
    // corner of this convex face cannot be the first exit at an interior pixel.
    let nearest = limits[0]
    let distance = Infinity
    for (const p of limits) {
      const value = p.u * cx + p.v * cy + p.w
      if (value < distance) {
        nearest = p
        distance = value
      }
    }
    return limits.filter((p) => {
      const u = p.u - nearest.u, v = p.v - nearest.v, w = p.w - nearest.w
      // Keep ties and a conservative guard for the Float32 raster span boundaries.
      const guard = 1e-5 * (1 + Math.abs(u) + Math.abs(v))
      return loop.some(([x, y]) => x * u + y * v + w <= guard)
    })
  }
  // putImageData copies the completed pixels before the next tile reuses them.
  // These scratch buffers are bounded by the finite set of sprite resolutions.
  const rasterBuffers = new Map()
  function castGlass(ctx, model, row, r, thick, amount, t, variant) {
    const size = ctx.canvas.width,
      mid = size / 2,
      scale = size / 2.25
    let buffer = rasterBuffers.get(size)
    if (!buffer) {
      buffer = { image: ctx.createImageData(size, size), spans: new Float32Array(size * 2) }
      rasterBuffers.set(size, buffer)
    } else buffer.image.data.fill(0)
    const { image, spans } = buffer
    const px = image.data, lut = dyeTable(row)
    const detail = smooth((r - 8) / 29),
      eta = thick ? 0.712 : 0.795
    const minTone = (light ? -0.084 : 0.104 * (1 - detail)) + 0.011
    // The flow of colour is fixed to the crystal, not to the screen.
    const { axis, planes } = model
    const angle = [0.13, -0.49, 0.47, -0.82, -0.13, 0.63, -0.64, 0.36][t] + 0.25 * axis[2] + variant * 0.19
    const co = cs(angle),
      si = sn(angle)
    for (const face of planes) {
      const [nx, ny, nz] = face.normal,
        d = face.d,
        k = 8.8,
        f = nz - d / k
      if (f <= 0) continue
      const loop = face.p
      const len = Math.sqrt(k * k + d * d - 2 * k * d * nz)
      const cos = clamp((k * nz - d) / len)
      const bend = eta * cos - Math.sqrt(1 - eta * eta * (1 - cos * cos))
      const dx = nx * ((eta * d) / len + bend),
        dy = ny * ((eta * d) / len + bend),
        dz = (eta * (nz * d - k)) / len + bend * nz
      // A change of raster size does not change the outgoing ray or its exit planes.
      const exits = (face.exits ??= exitPlanes(planes, face, [dx, dy, dz]))
      const grazing = (1 - cos) ** 3
      const key = clamp(-0.53 * nx - 0.68 * ny + 0.51 * nz) ** 9
      const side = clamp(0.91 * nx - 0.24 * ny + 0.34 * nz) ** 14
      const top = clamp(0.35 * nx - 0.86 * ny + 0.36 * nz) ** 9
      const sheen = (light ? 0.65 : 1) * (key * 0.85 + side * 0.64 + top * 0.34 + grazing * 0.32)
      const facet = 0.186 + minTone + 0.115 * (nx - 0.7 * ny) + 0.045 * grazing + 0.116 * top
      const phase = 0.29 + 0.37 * nx - 0.15 * ny
      const pillar = 0.63 - 0.48 * nx + 0.22 * ny
      const first = Math.max(0, Math.ceil(mid + face.minY * scale - 0.5))
      const end = Math.min(size, Math.ceil(mid + face.maxY * scale - 0.5))
      spans.fill(size, first, end)
      spans.fill(0, size + first, size + end)
      for (let k = 0; k < loop.length; k++) {
        let a = loop[k],
          b = loop[(k + 1) % loop.length]
        if (a[1] > b[1]) [a, b] = [b, a]
        if (b[1] - a[1] < 1e-8) continue
        const slope = (b[0] - a[0]) / (b[1] - a[1]),
          ay = mid + scale * a[1] - 0.5
        const stop = Math.min(end, Math.ceil(mid + scale * b[1] - 0.5))
        for (let j = Math.max(first, Math.ceil(ay)); j < stop; j++) {
          const p = mid + scale * a[0] + (j - ay) * slope - 0.5
          if (p < spans[j]) spans[j] = p
          if (p > spans[j + size]) spans[j + size] = p
        }
      }
      for (let j = first; j < end; j++) {
        const y = (j + 0.5 - mid) / scale
        const start = Math.ceil(spans[j]),
          stop = Math.ceil(spans[size + j])
        for (let i = start; i < stop; i++) {
          const x = (i + 0.5 - mid) / scale
          const q = nz - (x * nx + y * ny) / k
          let dist = 2 * q,
            back = 0
          for (let m = 0; m < exits.length; m++) {
            const p = exits[m],
              s = p.u * x + p.v * y + p.w
            if (s < dist) {
              dist = s
              back = p.light
            }
          }
          const u = (x * f + dx * dist) / q,
            v = (y * f + dy * dist) / q
          const depth = dist / q
          const across = co * u - si * v,
            along = si * u + co * v
          const a = along - 0.32 + 0.44 * across * across + 0.35 * across - 0.16 * ny + 0.18 * dx
          const b = y - 0.743 + 0.78 * x * x + (0.31 - 0.53 * si) * x - 0.32 * dy + 0.33 * dx
          const c = along + 0.46 + 0.46 * across
          const lobes = 0.23 / (1 + 24 * a * a) + 0.142 / (1 + 33 * c * c)
          const pool = 1 / (1 + 480 * b * b)
          const sliver = a + 0.072 + 0.105 * nx - 0.038 * across
          const ribbon = (detail * (0.075 + 0.24 * clamp(0.35 + nx - ny))) / (1 + 3400 * sliver * sliver)
          const tone = clamp(
            facet +
              back * (0.45 + 0.52 * detail) +
              lobes +
              pool * 0.3 +
              ribbon +
              0.24 * (1.62 - depth) +
              0.115 * y,
          )
          const off = ((tone * 255) | 0) * 3,
            index = (j * size + i) * 4
          const hit = y - 0.49 * x + phase
          const soft = 1 / (1 + 42 * hit * hit)
          const stripe = x + 0.38 * y + pillar
          const flash = sheen * (0.12 + 0.91 * soft + (hit < -0.08 ? 0.16 : 0)) + 0.1 * pool
          const gloss = clamp(
            flash +
              (0.51 * key) / (1 + 1750 * (hit + 0.112) * (hit + 0.112)) +
              (0.55 * key) / (1 + 960 * stripe * stripe),
          )
          px[index] = interp(lut[off], 246, gloss)
          px[index + 1] = interp(lut[off + 1], 252, gloss)
          px[index + 2] = interp(lut[off + 2], 255, gloss)
          px[index + 3] =
            255 * amount * clamp((thick ? 0.86 : 0.62) + 0.45 * tone + 0.26 * grazing + gloss * 0.25)
        }
      }
    }
    ctx.putImageData(image, 0, 0)
  }
  function glaze(ctx, { planes, hull }, row, r, weight, colorMix) {
    const dense = planes.length > 20,
      thick = weight > 1
    const detail = smooth((r - 9) / 24)
    const lightBox = mix(light ? [45, 86, 117] : [205, 236, 255], row[4], 0.85 * colorMix)
    const shade = light ? mix([63, 109, 155], row[1], 0.3) : mix([74, 142, 195], row[2], 0.17)
    const bright = light ? [233, 249, 255] : [248, 254, 255]
    const amber = mix(light ? [125, 92, 62] : [255, 228, 190], row[3], 0.52)
    const strength = (0.9 + 0.1 * detail) * (thick ? 1.86 : 1.27) * (1 - colorMix * 0.71)
    const body = (thick ? 1.88 : 1.03) * (1 - colorMix * 0.72)
    ctx.save()
    path(ctx, hull)
    ctx.clip()
    // Subtle colour along the interior of the cut edge.
    const bulk = ctx.createLinearGradient(-0.57, -0.88, 0.54, 0.96)
    bulk.addColorStop(0, rgb(lightBox, 0.13 * body))
    bulk.addColorStop(0.42, rgb(shade, 0.035 * body))
    bulk.addColorStop(0.64, rgb(shade, 0.072 * body))
    bulk.addColorStop(0.84, rgb(shade, 0.16 * body))
    bulk.addColorStop(1, rgb(amber, 0.13 * body))
    ctx.fillStyle = bulk
    ctx.fillRect(-1.16, -1.16, 2.32, 2.32)
    for (const face of planes) {
      const [x, y, z] = face.normal
      if (z * 8.8 <= face.d) continue
      const cos = clamp((z - face.d / 8.8) / (0.995 - face.d / 8.8))
      const grazing = (1 - cos) ** 2.8
      const key = clamp(-0.49 * x - 0.64 * y + 0.58 * z) ** 8
      const side = clamp(0.89 * x - 0.23 * y + 0.39 * z) ** 12
      const foot = clamp(0.36 * x + 0.85 * y + 0.38 * z) ** 12
      const glint = clamp(-0.56 * x + 0.67 * y + 0.49 * z) ** 16
      const reflection = mix(lightBox, amber, clamp(foot + 0.74 * glint))
      const soft = key * 0.77 + side * 0.68 + foot * 0.54 + glint * 0.4 + 0.28 * grazing
      const { p: loop, cx, cy } = face
      path(ctx, loop)
      const angle = -0.63 + 0.47 * x + 0.26 * y + side * 0.8
      const h = (dense ? 0.25 : 0.54) * (0.76 + 0.22 * z),
        dx = sn(angle) * h,
        dy = cs(angle) * h
      const g = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy)
      const peak = clamp(0.42 + 0.33 * x - 0.37 * y, 0.18, 0.82)
      g.addColorStop(0, rgb(reflection, (0.048 + grazing * 0.31 + soft * 0.42) * strength))
      g.addColorStop(peak - 0.14, rgb(reflection, (0.035 + soft * 0.3) * strength))
      g.addColorStop(peak, rgb(mix(reflection, bright, 0.43), (0.018 + soft * 0.88) * strength))
      g.addColorStop(peak + 0.017, rgb(reflection, (0.021 + soft * 0.18) * strength))
      g.addColorStop(peak + 0.095, rgb(reflection, (0.021 + soft * 0.15) * strength))
      g.addColorStop(peak + 0.108, rgb(reflection, (0.019 + soft * 0.42) * strength))
      g.addColorStop(peak + 0.12, rgb(reflection, (0.024 + soft * 0.11) * strength))
      g.addColorStop(1, rgb(shade, (0.024 + grazing * 0.12 + glint * 0.16) * strength))
      ctx.fillStyle = g
      ctx.fill()
      if (detail > 0.01) {
        ctx.save()
        ctx.clip()
        ctx.lineWidth = ((1.65 + 0.011 * r) * body) / r
        ctx.strokeStyle = rgb(reflection, detail * strength * (0.048 + 0.18 * soft + 0.21 * grazing))
        ctx.stroke()
        ctx.lineWidth = (1.1 + 0.005 * r) / r
        ctx.strokeStyle = rgb(bright, detail * strength * (0.035 + 0.32 * soft))
        ctx.stroke()
        ctx.restore()
      }
    }
    // Slender internal reflections stay inside the silhouette.
    if (detail > 0.05) {
      const bands = ctx.createLinearGradient(-0.2, -1, 0.21, 1)
      for (const [t, v, c] of [
        [0, 0.64, bright],
        [0.23, 0.015, lightBox],
        [0.64, 0.1, shade],
        [0.93, 0.44, amber],
        [1, 0.08, lightBox],
      ])
        bands.addColorStop(t, rgb(c, v * detail))
      ctx.lineJoin = 'round'
      ctx.lineWidth = (thick ? 0.049 : 0.019) + 1 / r
      ctx.strokeStyle = bands
      path(ctx, hull)
      ctx.stroke()
      // Catch a small return from the opposite wall through a second, inset edge.
      ctx.save()
      const factor = thick ? 0.928 : 0.965
      ctx.scale(factor, factor)
      ctx.globalAlpha = detail * 0.72
      ctx.lineWidth = 0.95 / r
      path(ctx, hull)
      ctx.stroke()
      ctx.restore()
    }
    ctx.restore()
  }
  // Share the unit solid for identical orientations in this frame. Lighting,
  // pixel coverage, edge thickness and crossings still use the original tile size.
  const projected = new Map()
  // Reuse only canvases released by the previous frame. A tile evicted while
  // preparing this frame can still be waiting for the node drawing pass.
  const recycled = new Map()
  function projectModel(form, t, variant, lift, swatch) {
    const crystal = form >= 10 && form <= 12
    const faces = crystal ? solidForms[t] : cages[t]
    const { points, edges } = crystal ? crystalCages[t] : skeletons[t]
    const yaw = crystal
      ? ([3, -29, 8, 0, 8, 20, 35, 32][t] + variant * 14 + lift) * deg
      : (7 + variant * 9 + lift + (t % 3) * 9 + (t === 1 ? 20 : 0)) * deg
    const pitch = crystal
      ? ([31.717, 38, 14, 31, 25, 9, 25, 17][t] - variant * 7 + 0.2 * lift) * deg
      : (31 + lift * 0.29 - variant * 5) * deg
    const roll = crystal
      ? (-3 + variant * 4) * deg
      : (-9 + variant * 6 + [0, -6, 16, 8, -11, 23, -3, 7][t]) * deg
    const ca = cs(yaw), sa = sn(yaw), ce = cs(pitch), se = sn(pitch), cr = cs(roll), sr = sn(roll)
    function project([x, y, z]) {
      const u = x * ca + z * sa,
        v = z * ca - x * sa,
        b = y * ce - v * se
      const point = [u * cr - b * sr, -(u * sr + b * cr), y * se + v * ce]
      return swatch ? point : rotate(point)
    }
    const coords = new Map()
    for (const p of points) {
      const [x, y, z] = project(p),
        f = 8.8 / (8.8 - z)
      coords.set(p, [x * f, y * f, z * f])
    }
    const hull = outline(Array.from(coords.values(), (p) => [p[0], p[1]]))
    const facing = new Map()
    const planes = faces.map((face) => {
      const normal = project(face.n)
      const [x, y, z] = normal
      facing.set(face, smooth((z - face.d / 8.8 + 0.09) / 0.18))
      const windowLight = clamp(0.36 * x + 0.82 * y - 0.44 * z) ** 6
      const returnLight = clamp(-0.85 * x + 0.2 * y - 0.49 * z) ** 8
      const p = face.loop.map((point) => coords.get(point))
      let sx = 0, sy = 0, minY = Infinity, maxY = -Infinity
      for (const [u, v] of p) {
        sx += u
        sy += v
        minY = Math.min(minY, v)
        maxY = Math.max(maxY, v)
      }
      return {
        normal, d: face.d, p, minY, maxY,
        cx: sx / p.length,
        cy: sy / p.length,
        backlight: 0.49 * windowLight + 0.29 * returnLight + 0.073 * x,
        exits: null,
      }
    })
    // Keep the angular cache separate from long-lived texture entries.
    const front = swatch ? [] : planes.filter((f) => f.normal[2] > f.d / 8.8)
      .map(({ normal, p }) => ({ normal, p }))
    const row = colors[t]
    const ridges = []
    for (const edge of edges) {
      const a = coords.get(edge.a), b = coords.get(edge.b)
      const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy)
      if (len < 0.0001) continue
      // cageLines always supplies the two incident faces of the closed solid.
      const u = facing.get(edge.normals[0]), v = facing.get(edge.normals[1])
      const rim = Math.abs(u - v)
      const glint = clamp(0.33 - 0.21 * (a[1] + b[1] + 0.48 * (a[0] + b[0])) + 0.25 * rim)
      ridges.push({
        a, b, dx, dy, len, rim,
        front: Math.max(u, v),
        depth: clamp(0.48 + (a[2] + b[2]) * 0.37),
        warm: crystal ? smooth((a[1] + b[1] - 0.88) * 1.33) * 0.91 : edge.accent ? 1 : 0,
        color: light ? mix(row[0], row[2], 0.32) : mix(row[2], row[4], 0.33 + 0.67 * glint),
        accent: edge.accent,
      })
    }
    ridges.sort((a, b) => a.depth - b.depth)
    return { hull, planes, front, axis: project([1, 0, 0]), ridges }
  }
  function sculptTile(form, t, size, variant, lift, swatch = false, r = size / 4) {
    const crystal = form >= 10 && form <= 12
    const glazing = form === 11 || form === 13 ? 1 : form === 12 || form === 14 ? 2.15 : 0
    const key = [form, t, variant, lift].join('/')
    let model = swatch ? null : projected.get(key)
    if (!model) {
      model = projectModel(form, t, variant, lift, swatch)
      if (!swatch) projected.set(key, model)
    }
    const { hull, planes, ridges } = model
    let img = swatch ? null : recycled.get(size)?.pop()
    if (!img) {
      img = document.createElement('canvas')
      img.width = img.height = size
    }
    const c = img.getContext('2d'),
      scale = size / 2.25
    c.setTransform(1, 0, 0, 1, 0, 0)
    if (!glazing) c.clearRect(0, 0, size, size)
    c.translate(size / 2, size / 2)
    c.scale(scale, scale)
    c.lineCap = 'round'
    const row = colors[t]
    const silver = light ? [37, 50, 65] : [255, 249, 230]
    const steel = light ? [90, 102, 121] : [157, 186, 218]
    const pen = (0.98 + 0.009 * r + 0.22 * smooth((r - 9) / 12)) / r
    const dense = crystal && planes.length >= 20
    const detail = smooth((r - 10) / 26)
    if (glazing) {
      castGlass(c, model, row, r, glazing > 1, 1, t, variant)
      glaze(c, model, row, r, glazing, 1)
    }
    const strokes = []
    const rearAlpha = 0.36 * smooth((r - 8) / 17)
    const edgeDetail = smooth((r - 6) / 9)
    for (const edge of ridges) {
      const { a, b, dx, dy, len, depth, front, rim, color } = edge
      let alpha = interp(rearAlpha, 0.9 + 0.1 * depth, front)
      let weight = 0.6 + front * 0.4 + rim * 0.16
      if (!edge.accent) alpha *= interp(0.44 + rim * 0.56, 1, edgeDetail)
      if (dense) {
        alpha *= front < 0.1 ? 0.42 * detail : edge.accent ? 1 : interp(0.27 + 0.45 * detail, 1, rim)
        weight *= interp(0.55, 0.92, rim)
      }
      if (alpha < 0.025) continue
      if (glazing) {
        alpha *= interp(0.62 + 0.19 * depth + 0.12 * edge.warm, 1, rim)
        weight *= 0.92
        alpha *= 1.16 - rim * 0.15
        weight *= 1.07 - rim * 0.1
      }
      strokes.push({
        a,
        b,
        dx,
        dy,
        len,
        gaps: [],
        alpha,
        color,
        accent: edge.accent,
        width: pen * weight * (edge.accent ? 1.1 : 1),
      })
    }
    if (r >= 13) crossings(strokes, pen * 1.24)
    for (const { a, b, dx, dy, gaps, color, alpha, width, accent: marked } of strokes) {
      if (r >= 26 && Math.abs(a[2] - b[2]) > 0.15) {
        const gradient = c.createLinearGradient(a[0], a[1], b[0], b[1])
        const shade = (z) =>
          crystal || glazing
            ? mix(color, z > 0 ? silver : steel, 0.15 * Math.abs(z))
            : marked
              ? mix(color, silver, 0.21 * clamp(z))
              : mix(steel, silver, clamp(0.48 + 0.74 * z))
        gradient.addColorStop(0, rgb(shade(a[2]), alpha))
        gradient.addColorStop(1, rgb(shade(b[2]), alpha))
        c.strokeStyle = gradient
      } else c.strokeStyle = rgb(color, alpha)
      c.lineWidth = width
      c.beginPath()
      c.moveTo(a[0], a[1])
      let end = 0
      for (const [lo, hi] of gaps.sort((a, b) => a[0] - b[0])) {
        if (lo > end) c.lineTo(a[0] + dx * lo, a[1] + dy * lo)
        end = Math.max(end, hi)
        c.moveTo(a[0] + dx * end, a[1] + dy * end)
      }
      c.lineTo(b[0], b[1])
      c.stroke()
    }
    return { img, hull, planes: model.front }
  }
  // The expensive volume pass runs only for sampled angles. Keep recently
  // displayed tiles, bounded by both count and RGBA area (~16 MiB).
  const small = new Map()
  let pixels = 0,
    changed = true,
    turning = false
  function sample(t, size, variant, lift, radius) {
    const key = [t, size, variant, lift, radius].join('/')
    let tile = small.get(key)
    if (tile) small.delete(key)
    else {
      tile = sculptTile(st.form, t, size, variant, lift, false, radius)
      pixels += size * size
      while (small.size >= 192 || pixels > 4 * 1024 * 1024) {
        const oldest = small.keys().next().value
        pixels -= small.get(oldest).img.width ** 2
        small.delete(oldest)
      }
    }
    small.set(key, tile)
    return tile
  }
  function sculpted(p, t) {
    const variant = shown.length > 85 || (p.r < 12 && st.form < 7) ? 0 : [0, -1, 1][p.id % 3]
    const tilt = p.r < 10 ? 0 : p.tilt || 0
    const lift = p.flash * (selected?.node === p.id ? 11 : 5) + p.emphasis * 4 + tilt
    const px = p.r * D
    const size = px < 16 ? 48 : px < 32 ? 80 : px < 52 ? 120 : px < 83 ? 168 : px < 116 ? 224 : 320
    // 旋转时，朝向相同、大小接近的中小晶体共用一张切面纹理。
    // 世界坐标、轮廓、半径和命中仍使用精确投影。停下的那一帧恢复完整采样。
    const stepR = turning && !p.focus && !p.emphasis && p.r >= 10 && p.r < 26 ? 4 : 2
    const radius = st.form >= 7 ? Math.max(6, Math.round(p.r / stepR) * stepR) : 0
    // During a camera turn all views are new, so avoid a second projection.
    const step = !tilt ? 1 : px < 32 ? 2 : px < 80 ? 1 : 0.5
    const angle = Math.round(lift / step) * step
    const delta = lift - angle
    p.art = sample(t, size, variant, angle, radius)
    p.hull = p.art.hull
    p.nextArt = null
    if (!changed && tilt && Math.abs(delta) > 0.01) {
      p.nextArt = sample(t, size, variant, angle + Math.sign(delta) * step, radius)
      p.blend = Math.abs(delta) / step
    }
  }
  // Work in the tile's own frame. The original solid uses a y-up normal,
  // while the glass renderer projects the normals directly into screen space.
  function reflect(ctx, p, t, planes, shape = null) {
    const ambient = p.glint != null && p.r >= 12
    const flash = p.incident != null && p.flash > 0.01
    if (!ambient && !flash) return
    const ySign = shape ? -1 : 1,
      gx = 0.8 * cs(p.glint),
      gy = ySign * 0.8 * sn(p.glint),
      ix = 0.88 * cs(p.incident),
      iy = ySign * 0.88 * sn(p.incident)
    ctx.save()
    ctx.globalCompositeOperation = 'source-atop'
    ctx.lineWidth = shape ? 1.12 : 1.12 / p.r
    ctx.lineJoin = 'round'
    ctx.fillStyle = rgb(colors[t][4], 0.54)
    ctx.strokeStyle = rgb(colors[t][4])
    for (const { normal: [x, y, z], p: polygon } of planes) {
      const shine = ambient ? 0.64 * clamp(x * gx + y * gy + z * 0.6) ** 24 : 0
      const incoming = flash ? p.flash * clamp(x * ix + y * iy + z * 0.475) ** 7 : 0
      if (shine + incoming < 0.02) continue
      ctx.globalAlpha = clamp(shine + incoming)
      path(ctx, polygon)
      ctx.fill()
      ctx.stroke()
    }
    // An oblique arrival may miss every front normal on a cube or tetrahedron.
    // A small pool of light at the incoming edge still identifies the hit.
    if (flash) {
      const r = shape ? p.r : 1
      const x = (shape?.mx ?? 0) + ix * r * 0.85,
        y = (shape?.my ?? 0) + ySign * iy * r * 0.85
      const glow = ctx.createRadialGradient(x, y, 0, x, y, 0.67 * r)
      glow.addColorStop(0, rgb(colors[t][4], 0.74))
      glow.addColorStop(1, rgb(colors[t][3], 0))
      ctx.globalAlpha = p.flash
      ctx.fillStyle = glow
      ctx.fillRect(x - r, y - r, r * 2, r * 2)
    }
    ctx.restore()
  }
  // Blend premultiplied colour and alpha offscreen before applying the
  // document's transparency. Painting one sample over another changes opacity.
  const glass = document.createElement('canvas'),
    gloss = glass.getContext('2d')
  glass.width = glass.height = 320
  function litTile(p, t) {
    const { img, planes } = p.art
    if (!p.nextArt && !(p.glint != null && p.r >= 12) && !(p.incident != null && p.flash > 0.01))
      return img
    const size = img.width,
      scale = size / 2.25
    gloss.clearRect(0, 0, size + 1, size + 1)
    gloss.save()
    if (p.nextArt) {
      gloss.globalAlpha = 1 - p.blend
      gloss.drawImage(img, 0, 0)
      gloss.globalCompositeOperation = 'lighter'
      gloss.globalAlpha = p.blend
      gloss.drawImage(p.nextArt.img, 0, 0)
    } else gloss.drawImage(img, 0, 0)
    gloss.translate(size / 2, size / 2)
    gloss.scale(scale, scale)
    reflect(gloss, p, t, planes)
    gloss.restore()
    return glass
  }
  function drawSculpture(p, t) {
    if (p.ring > 0.01) {
      g.save()
      g.translate(p.x, p.y)
      const r = p.r + (st.form >= 7 ? 5.7 : 4.2) + p.flash
      g.scale(r, r)
      path(g, p.hull)
      g.lineWidth = (st.form >= 7 ? 0.74 : 1.06) / r
      g.lineJoin = 'round'
      g.strokeStyle = rgb(ink(t, light ? 0.25 : 0.78), p.ring * (st.form >= 7 ? 0.72 : 0.94))
      g.stroke()
      g.restore()
    }
    const w = p.r * 2.25
    g.globalAlpha =
      p.alpha *
      (1 - st.transparency / 100) *
      (st.form >= 7 ? 0.86 + 0.14 * p.atmosphere : 0.69 + 0.31 * p.atmosphere)
    g.imageSmoothingQuality = 'high'
    const size = p.art.img.width
    g.drawImage(litTile(p, t), 0, 0, size, size, p.x - w / 2, p.y - w / 2, w, w)
  }
  let tag = ''
  function update(dpr, day, visible, selection, rotating) {
    turning = rotating
    projected.clear()
    recycled.clear()
    D = dpr
    light = day
    shown = visible
    selected = selection
    const stamp = [D, st.cam.yaw, st.cam.pitch, light, st.form, st.transparency].join(':')
    changed = stamp !== tag
    if (changed) {
      for (const { img } of small.values()) {
        if (!recycled.has(img.width)) recycled.set(img.width, [])
        recycled.get(img.width).push(img)
      }
      small.clear()
      pixels = 0
      tag = stamp
    }
  }
  function tone(i) {
    return (
      '#' +
      ink(i, light ? 0.21 : 0.74)
        .map((v) => Math.round(v).toString(16).padStart(2, '0'))
        .join('')
    )
  }
  // Mask the links before drawing any nodes, so only the background and
  // other volumes can show through, never a bundle of lines at the centre.
  function prepare(p) {
    const t = family[p.id],
      bearing = shown.length > 145 ? 0 : p.id % 7
    if (st.form) sculpted(p, t)
    else if (p.r < 12 && !p.ring && !p.flash && !p.emphasis) {
      const key = t * 7 + bearing
      let tile = small.get(key)
      if (!tile) {
        const img = document.createElement('canvas')
        img.width = img.height = 54
        const c = img.getContext('2d')
        c.scale(2, 2)
        const shape = projectSolid(t, 12, 0, bearing)
        model(c, t, 13.5, 13.5, 12, false, 0, 0, shape)
        tile = { img, hull: shape.outline }
        small.set(key, tile)
      }
      p.hull = tile.hull
      p.sprite = tile.img
    } else {
      const lift = p.flash * (selected?.node === p.id ? 9 : 3.5) + p.emphasis * 2.4 + (p.tilt || 0)
      p.solid = projectSolid(t, p.r, lift, bearing)
      p.hull = p.solid.outline
    }
    if (st.form || st.transparency > 0) {
      g.globalAlpha = p.alpha
      silhouette(p)
      g.fill()
      if (st.form >= 7) {
        // Keep graph links clear of the node's own strokes.
        g.strokeStyle = '#000'
        g.lineJoin = 'round'
        g.lineWidth = Math.min(9, p.r * 0.42)
        g.stroke()
      }
    }
  }
  function silhouette(p) {
    g.beginPath()
    for (let i = 0; i < p.hull.length; i++) {
      const pt = p.hull[i],
        x = p.x + p.r * pt[0],
        y = p.y + p.r * pt[1]
      if (i) g.lineTo(x, y)
      else g.moveTo(x, y)
    }
    g.closePath()
  }
  // Use one scratch surface for all full-size nodes. The compositing operation
  // must not erase anything already drawn in the world or under the selection.
  const sheet = document.createElement('canvas'),
    paint = sheet.getContext('2d')
  function render(p) {
    const t = family[p.id]
    g.save()
    g.globalAlpha = p.alpha
    if (st.form < 7 && p.r > 14 && p.depth > 0.42) {
      const spread = p.r * 1.56,
        sy = p.y + p.r * 0.26
      const shade = g.createRadialGradient(p.x, sy, p.r * 0.52, p.x, sy, spread)
      shade.addColorStop(0, light ? '#25334c' : '#060a15')
      shade.addColorStop(1, light ? '#25334c00' : '#060a1500')
      g.globalAlpha =
        p.alpha * (light ? 0.145 : 0.4) * smooth((p.depth - 0.42) / 0.4) * (1 - st.transparency / 65)
      g.fillStyle = shade
      g.fillRect(p.x - spread, sy - spread, spread * 2, spread * 2)
      g.globalAlpha = p.alpha
    }
    if (p.art) drawSculpture(p, t)
    else if (p.sprite) {
      const w = 2.25 * p.r
      g.drawImage(p.sprite, p.x - w / 2, p.y - w / 2, w, w)
    } else {
      const half = Math.ceil((p.r * 1.04 + 8) * D),
        span = half * 2
      if (sheet.width < span || sheet.height < span) {
        sheet.width = sheet.height = Math.ceil(span / 128) * 128
      }
      paint.setTransform(1, 0, 0, 1, 0, 0)
      // Clear a sampling gutter when a smaller node follows a larger one.
      paint.clearRect(0, 0, span + 2, span + 2)
      paint.setTransform(D, 0, 0, D, half, half)
      model(paint, t, 0, 0, p.r, p.r > 23, p.flash, p.ring, p.solid)
      paint.translate(-p.solid.mx, -p.solid.my)
      reflect(paint, p, t, p.solid.faces, p.solid)
      g.drawImage(sheet, 0, 0, span, span, p.x - half / D, p.y - half / D, span / D, span / D)
      p.solid = null
    }
    if (!p.art && p.atmosphere < 0.99 && p.hull) {
      silhouette(p)
      g.fillStyle = light ? '#e3e8ef' : '#232938'
      g.globalAlpha = p.alpha * (light ? 0.34 : 0.4) * (1 - p.atmosphere)
      g.fill()
    }
    g.restore()
  }
  function preview(canvas, t, style = st.form, angle = 0) {
    const c = canvas.getContext('2d')
    c.clearRect(0, 0, canvas.width, canvas.height)
    c.save()
    const width = canvas.width
    c.scale(width / 200, width / 200)
    function drawGrade(level, x, y, r) {
      if (style) {
        const art = sculptTile(
          style,
          level,
          r > 47 ? 384 : 160,
          0,
          r > 47 ? angle : 0,
          true,
          t == null ? r : 56,
        )
        const w = 2.25 * r
        c.globalAlpha = 1 - st.transparency / 100
        c.imageSmoothingQuality = 'high'
        c.drawImage(art.img, x - w / 2, y - w / 2, w, w)
      } else {
        model(c, level, x, y, r, true, 0, 0, projectSolid(level, r, r > 47 ? angle : 0, 0, true))
      }
    }
    if (t == null) {
      drawGrade(0, 100, 78, 64)
      for (let i = 0; i < 3; i++) drawGrade(i + 1, 49 + 51 * i, 170, 20)
    } else drawGrade(t, 100, 100, 84)
    c.restore()
  }
  function swatch(t) {
    const row = colors[t]
    return '--dye:' + rgb(row[2]) + ';--shadow:' + rgb(row[1]) + ';--shine:' + rgb(row[3])
  }
  const dyeName = (t) => liuliNames[t]
  return { update, tone, prepare, render, preview, styles, swatch, dyeName }
}
