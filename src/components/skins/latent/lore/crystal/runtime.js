import { ancestors, layerEdges, projectNetwork, shortest, smartDepth } from './orbit-network.js'
import { ALL_LEVELS, nextDepth, restoreOrbit, saveOrbit, viewKey as scopeKey } from './orbit-state.js'
import { createFacets } from './facets.js'
import { introPlan } from './intro.js'
import { createCurveHitTest } from './line-hit.js'
import { drift, glintProgress, idleMotion, transmission } from './motion.js'
import { createGraphLabels } from './labels.js'
import './orbit.css'

// 移植自空想书典·设定 1.4.3。图谱只操作投影，导航、偏好和手动关系经 host 回到桌面版。
// 模板只拼接固定控件，作品内容走 Canvas、textContent 或 esc()。
let nextViewId = 0
const toolbar = (label) => `
 <nav aria-labelledby="${label('聚焦路径')}" class="rl-og-crumb"></nav>
 <span class="rl-og-hint"></span>
 <button data-do="styles" class="rl-og-style-switch" aria-haspopup="dialog"><span>材质</span><strong></strong></button>
 <label class="rl-og-depth"><select aria-labelledby="${label('从当前位置向下展开层数')}"></select></label>
 <div class="rl-og-row rl-og-tools">
  <button class="rl-og-search" data-do="search" data-icon="search" aria-labelledby="${label('搜索设定')}"><span>搜索设定</span><kbd>/</kbd></button>
  <button class="rl-og-ico" data-do="settings" data-icon="tune" aria-labelledby="${label('显示设置')}"></button>
 </div>
`
const chrome = (label) => `<div class="rl-og-sky">
 <canvas role="img" aria-labelledby="${label('三维设定关系网。拖拽节点调整位置，拖空白旋转，滚轮缩放。按斜杠搜索，使用方向键旋转，按问号查看操作。')}"></canvas>
 <div class="rl-og-row rl-og-route" hidden><span></span><button class="rl-og-ico" data-do="endPath" data-icon="close" aria-labelledby="${label('退出路径')}"></button></div>

 <div class="rl-og-row rl-og-dock" role="group" aria-labelledby="${label('空间导航')}">
  <button class="rl-og-ico" data-do="orbit" data-icon="orbit" aria-labelledby="${label('旋转工具')}" aria-pressed="true"></button>
  <button class="rl-og-ico" data-do="hand" data-icon="hand" aria-labelledby="${label('平移工具')}" aria-pressed="false"></button>
  <i class="rl-og-sep"></i>
  <button class="rl-og-ico" data-do="minus" data-icon="minus" aria-labelledby="${label('缩小')}"></button>
  <button class="rl-og-pct" data-do="actual" aria-labelledby="${label('原始缩放')}">100%</button>
  <button class="rl-og-ico" data-do="plus" data-icon="plus" aria-labelledby="${label('放大')}"></button>
  <i class="rl-og-sep"></i>
  <button class="rl-og-ico" data-do="fit" data-icon="fit" aria-labelledby="${label('适应画布')}"></button>
  <button class="rl-og-ico" data-do="home" data-icon="home" aria-labelledby="${label('复位视角')}"></button>
 </div>
 <div class="rl-og-row rl-og-dock rl-og-selection" role="group" aria-labelledby="${label('所选节点')}" hidden></div>
 <div class="rl-og-row rl-og-history" role="group" aria-labelledby="${label('编辑历史')}">
  <button class="rl-og-ico" data-do="undo" data-icon="undo" aria-labelledby="${label('撤销')}" disabled></button>
  <button class="rl-og-ico" data-do="redo" data-icon="redo" aria-labelledby="${label('重做')}" disabled></button>
 </div>
 <div class="rl-og-notice" role="status" hidden></div>
</div>
<footer>
 <button class="rl-og-level-key" data-do="grades" aria-haspopup="dialog" aria-labelledby="${label('查看琉璃层级色阶')}">色阶</button>
 <span class="rl-og-stats"></span>
 <div class="rl-og-legend rl-og-row" role="group" aria-labelledby="${label('筛选连线')}">
  <button data-do="hierarchy" aria-pressed="true"><i class="rl-og-structure"></i>层级</button>
  <button data-do="formal" aria-pressed="true"><i></i>设定关系</button>
  <button data-do="links" aria-pressed="true"><i class="rl-og-ref"></i>双链引用</button>
  <button data-do="mentions" aria-pressed="false"><i class="rl-og-mention"></i>文字提及</button>
 </div>
 <button class="rl-og-ico" data-do="help" data-icon="help" aria-labelledby="${label('操作指南')}"></button>
</footer>
<div class="rl-og-pop" role="dialog" aria-labelledby="${label('关系网操作')}" hidden></div>
<div class="rl-og-live" aria-live="polite"></div>`

export function mountOrbit(root, graph, host) {
  const document = root.ownerDocument,
    window = document.defaultView
  const performance = window.performance
  const requestAnimationFrame = window.requestAnimationFrame.bind(window)
  const cancelAnimationFrame = window.cancelAnimationFrame.bind(window)
  const matchMedia = window.matchMedia.bind(window)
  const controller = new window.AbortController()
  const { signal } = controller
  const listen = (el, event, fn, options = {}) => el.addEventListener(event, fn, { ...options, signal })
  // 使用局部命名空间，卸载时一并清除辅助标签。
  const prefix = 'rl-orbit-' + ++nextViewId + '-'
  const namesByText = new Map()
  const bank = document.createElement('div')
  bank.hidden = true
  function nameId(text) {
    if (namesByText.has(text)) return namesByText.get(text)
    const node = document.createElement('span')
    node.id = prefix + namesByText.size
    node.textContent = text
    namesByText.set(text, node.id)
    bank.appendChild(node)
    return node.id
  }
  // 页头和模式切换由 Vue 持有。重建场景时只替换图谱自身的控件与画布。
  const controls = root.querySelector('.rl-og-controls')
  const content = root.querySelector('.rl-og-content')
  controls.innerHTML = toolbar(nameId)
  content.innerHTML = chrome(nameId)
  content.appendChild(bank)
  const $ = (selector) => root.querySelector(selector)
  const button = (id) => $('[data-do="' + id + '"]')
  const cv = $('canvas'),
    g = cv.getContext('2d'),
    pop = $('.rl-og-pop'),
    sky = $('.rl-og-sky')
  const iconPaths = {
    back: 'M10 6 4 12l6 6M4 12h16',
    target:
      'M12 2v5m0 10v5M2 12h5m10 0h5 M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0 M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
    network:
      'M14 5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0 M8 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0 M21 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0 M10 7l-4 7m7-7 4 7m-9 3 8-1',
    search: 'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M16 16l5 5',
    tune: 'M3 6h4m4 0h10M3 12h11m4 0h3M3 18h3m4 0h11 M11 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M18 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M10 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
    orbit: 'M18 12a6 6 0 1 1-12 0 6 6 0 1 1 12 0M4 12C-4 29 29 6 21 6Q20 5 17 6',
    hand: 'M6 12V6a1.7 1.7 0 0 1 3.4 0v5-7a1.7 1.7 0 0 1 3.4 0v7-6a1.7 1.7 0 0 1 3.4 0v7-4a1.7 1.7 0 0 1 3.4 0v7a7 7 0 0 1-7 7h-1q-4 0-6-3L2 13q-1-3 2-2l2 2Z',
    minus: 'M5 12h14',
    plus: 'M5 12h14M12 5v14',
    fit: 'M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5M9 10h6v4H9Z',
    home: 'M4 10a8 8 0 1 1 1 7M4 4v6h6',
    undo: 'M9 5 3 11l6 6M3 11h11q7 0 7 8',
    redo: 'm15 5 6 6-6 6m6-6H10q-7 0-7 8',
    help: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 5 2q-2 1-2 3m0 3h.01',
    close: 'M6 6l12 12M6 18 18 6',
    path: 'M8 5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M21 19a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M8 5h9a3.5 3.5 0 0 1 0 7H7a3.5 3.5 0 0 0 0 7h9',
    info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6m0-10h.01',
    edit: 'M4 16 16 4a2.83 2.83 0 0 1 4 4L8 20l-5 1ZM14 6l4 4',
  }
  function icon(name) {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + iconPaths[name] + '"/></svg>'
  }
  root
    .querySelectorAll('[data-icon]')
    .forEach((el) => el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon)))
  const { nodes, maxDepth } = graph
  const parents = nodes.map((n) => ancestors(nodes, n.id))
  const automatic = smartDepth(graph)
  const heights = nodes.map(() => 0)
  for (let i = nodes.length - 1; i >= 0; i--) {
    const parent = nodes[i].parent
    if (parent >= 0) heights[parent] = Math.max(heights[parent], heights[i] + 1)
  }
  const initial = restoreOrbit(nodes, host.saved, host.active, maxDepth)
  const family = nodes.map((n) => Math.min(8, n.level) - 1)
  const clamp = (n, min, max) => Math.max(min, Math.min(n, max)),
    mix = (a, b, t) => a + (b - a) * t
  const pi = Math.PI,
    tau = 2 * pi,
    cs = Math.cos,
    sn = Math.sin,
    d2 = Math.hypot
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const cleanCam = () => ({ yaw: 0, pitch: 0, x: 0, y: 0, k: 1 })
  const fresh = () => ({
    form: 11,
    cam: cleanCam(),
    offsets: {},
    hierarchy: true,
    formal: true,
    links: true,
    mentions: false,
    names: true,
    details: true,
    animate: true,
    graphMotion: 'gentle',
    theme: 'auto',
    transparency: 20,
    terrain: true,
    isolines: 'interact',
  })
  const st = { ...fresh(), ...initial }
  let selected = null,
    hover = null,
    hand = false,
    gesture = null,
    mode = '',
    route = null,
    pathStart = null
  let W,
    H,
    D,
    frame = 0,
    idleTimer = 0,
    inView = true,
    camTween = null,
    flight = null,
    points = [],
    lines = [],
    labels = [],
    current = [],
    shown = [],
    edges = []
  const edits = [],
    redos = [],
    pointers = new Map()
  const look = { size: 1 }
  const scheme = matchMedia('(prefers-color-scheme:light)')
  let light = false
  function theme() {
    light =
      st.theme === 'auto'
        ? root.dataset.panelTheme ? root.dataset.panelTheme === 'light' : scheme.matches
        : st.theme === 'light'
    root.classList.toggle('rl-og-day', light)
    request()
  }
  listen(scheme, 'change', theme)
  const surface = () => (light ? '#f7f6f2' : '#13161b')

  const pigments = new Map()
  function rgb(hex) {
    if (!pigments.has(hex))
      pigments.set(
        hex,
        hex
          .slice(1)
          .match(/../g)
          .map((part) => parseInt(part, 16)),
      )
    return pigments.get(hex)
  }
  function tint(a, b, t) {
    const src = rgb(a),
      to = rgb(b)
    return (
      '#' +
      src
        .map((v, i) =>
          Math.round(mix(v, to[i], unit(t)))
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')
    )
  }

  const facets = createFacets({
    document,
    st,
    g,
    family,
    rotate,
    smooth: (t) => smooth(t),
  })
  const colorFor = (id) => facets.tone(family[id])
  function edgeDistance(p, dx, dy) {
    if (!p.hull || (!dx && !dy)) return p.r
    const len = d2(dx, dy),
      ux = dx / len,
      uy = dy / len
    for (let i = 0; i < p.hull.length; i++) {
      const [x, y] = p.hull[i],
        [a, b] = p.hull[(i + 1) % p.hull.length]
      const den = (a - x) * uy - (b - y) * ux
      if (Math.abs(den) < 1e-6) continue
      const t = (y * ux - x * uy) / den
      if (t >= 0 && t <= 1) {
        const distance = (x + t * (a - x)) * ux + (y + t * (b - y)) * uy
        if (distance > 0) return p.r * distance
      }
    }
    return p.r
  }
  // Two oblique views of a smooth height field. Changing the sampled altitude
  // moves the isolines along the slope. The height also drives parallax on orbit.
  const atmosphere = (() => {
    const layer = document.createElement('div')
    layer.className = 'rl-og-relief'
    layer.setAttribute('aria-hidden', 'true')
    sky.appendChild(layer)
    const maps = [0, 1].map((corner) => {
      const canvas = document.createElement('canvas')
      layer.appendChild(canvas)
      return { canvas, c: canvas.getContext('2d'), corner }
    })
    const contourInk = ['#86b5c1', '#dcc2ab']
    let stamp = '',
      timer = 0,
      last = 0,
      phase = 0,
      activeUntil = 0,
      orbit = '',
      speed = 0
    function setup() {
      const radius = Math.min(930, Math.max(186, Math.min(W * 0.449, H * 0.775)))
      const scale = Math.min(D, 1.65)
      for (const m of maps) {
        const { canvas, c, corner } = m
        const w = Math.ceil(radius * 1.22),
          h = Math.ceil(radius * 0.94)
        canvas.width = Math.ceil(w * scale)
        canvas.height = Math.ceil(h * scale)
        canvas.style.width = w + 'px'
        canvas.style.height = h + 'px'
        c.setTransform(
          corner ? -scale : scale,
          0,
          0,
          corner ? scale : -scale,
          corner ? canvas.width : 0,
          corner ? 0 : canvas.height,
        )
        m.r = radius
        m.w = w
        m.h = h
        const ink = light ? (corner ? '#785c51' : '#425c7e') : contourInk[corner]
        const pen = c.createRadialGradient(0, 0, 0, 0, 0, radius * 1.05)
        pen.addColorStop(0, ink + 'dc')
        pen.addColorStop(0.37, ink + 'a8')
        pen.addColorStop(0.69, ink + '4a')
        pen.addColorStop(1, ink + '00')
        m.pen = pen
      }
    }
    function drawMap(m) {
      const { c, r, w, h, corner, pen } = m
      const dir = corner ? 1 : -1
      const yaw = sn(st.cam.yaw) * dir,
        pitch = sn(st.cam.pitch) * dir
      const panX = clamp(st.cam.x, -1, 1) * dir,
        panY = clamp(st.cam.y, -1, 1) * dir
      const zoom = 1 + clamp(Math.log(st.cam.k), -0.65, 0.75) * 0.101
      const count = clamp(Math.round(r / 15.8), 17, 40)
      const wave = phase * 0.174 + corner * 2.8
      const drift = (phase * 0.53 + corner * 0.38) % 1
      c.clearRect(0, 0, w + 1, h + 1)
      c.strokeStyle = pen
      c.lineJoin = 'round'
      for (let i = -1; i <= count + 1; i++) {
        const q = (i + drift) / count
        if (q <= 0 || q >= 1) continue
        const height = Math.exp(-3.1 * q * q)
        const radial = 0.048 + q * (0.99 + 0.025 * q)
        const spread = sn(6.7 * q - wave + corner)
        const illumination = 0.79 + 0.21 * cs(10.5 * q - wave * 1.4)
        c.globalAlpha = (light ? 0.27 : 0.31) * illumination * smooth(q / 0.08) * smooth((1 - q) / 0.3)
        c.lineWidth = 0.68 + 0.39 * height
        c.beginPath()
        for (let j = 0; j <= 100; j++) {
          const a = -1.25 + j * 0.038
          const ripple =
            0.092 * sn(4 * a + 1.7 * q + wave * 0.31) +
            0.047 * cs(7 * a - 3.3 * q - wave) +
            0.021 * sn(12 * a + 3 * q + wave * 0.62) +
            0.011 * sn(17 * a - 4 * q + wave * 0.4)
          const radius = radial * (1 + ripple)
          const u = radius * cs(a),
            v = radius * sn(a)
          const z = 0.168 * height + 0.01 * spread
          const f = zoom / (1 + 0.32 * v - 0.25 * z + 0.09 * u)
          const x = r * (f * (u * 1.19 - 0.11 * v + z * (yaw * 0.38 - panX * 0.19)) - 0.038)
          const y = r * (f * (v * 1.065 + u * 0.045 + z * (1 + pitch * 0.28 + panY * 0.15)) - 0.184)
          c.lineTo(x, y)
        }
        c.stroke()
      }
    }
    function stop() {
      if (timer) clearTimeout(timer)
      timer = last = speed = 0
    }
    function render() {
      timer = 0
      if (signal.aborted || !inView || !W || !H || document.hidden || !st.terrain) {
        stop()
        return
      }
      const t = performance.now()
      const running = animationsEnabled() && st.isolines !== 'still'
      const target = running ? (st.isolines === 'always' ? 1 : smooth((activeUntil - t) / 1900)) : 0
      if (target) {
        const dt = last ? Math.min(0.09, (t - last) / 1000) : 0
        speed = mix(speed, target, 1 - Math.exp(-dt * 6))
        phase += dt * speed
        last = t
      }
      for (const map of maps) drawMap(map)
      if (target) timer = setTimeout(render, 40)
      else stop()
    }
    function draw() {
      g.clearRect(0, 0, W, H)
      layer.hidden = !st.terrain
      if (layer.hidden) {
        stop()
        return
      }
      const key = [W, H, D, light].join(':')
      const cam = st.cam
      const view = [cam.yaw, cam.pitch, cam.x, cam.y, cam.k, st.center, st.branch, st.depth].join(':')
      const changed = key !== stamp || view !== orbit
      if (key !== stamp) {
        stamp = key
        setup()
      }
      if (view !== orbit || gesture || flight || flow || coast || camTween)
        activeUntil = performance.now() + 5100
      orbit = view
      // The network can animate at full refresh rate without repainting the
      // backdrop on every frame. The final pose is always sampled when motion ends.
      const flowing = animationsEnabled() && st.isolines !== 'still'
      if (!changed && !timer && (!flowing || (st.isolines !== 'always' && performance.now() >= activeUntil))) return
      if (timer && flowing && performance.now() - last < 28) return
      if (timer) clearTimeout(timer)
      render()
    }
    function mask(x, y, w, h) {
      // Clear only the link below a label. The terrain is on a separate layer.
      g.save()
      g.globalCompositeOperation = 'destination-out'
      g.fillStyle = '#000'
      g.fillRect(x, y, w, h)
      g.restore()
    }
    listen(document, 'visibilitychange', () => {
      if (document.hidden) stop()
      else {
        activeUntil = performance.now() + 4100
        request()
      }
    })
    return {
      draw,
      mask,
      stop,
      wake() {
        activeUntil = performance.now() + 5100
        request()
      },
    }
  })()

  let edgeMask = -1, edgeCache = []
  function activeEdges() {
    const mask = +st.hierarchy | (st.formal << 1) | (st.links << 2) | (st.mentions << 3)
    if (mask !== edgeMask) {
      edgeCache = layerEdges(graph, st)
      edgeMask = mask
    }
    return edgeCache
  }
  const adjacent = (e, i) => e.a === i || e.b === i
  const other = (e, i) => (e.a === i ? e.b : e.a)
  let outside = new Set(),
    collapsed = new Map(),
    visible = new Set(),
    pathContext = null
  const branchMode = () => st.branch != null
  const currentDepth = () => (st.depth === ALL_LEVELS ? maxDepth : st.depth || automatic)
  const viewKey = () => scopeKey(st.branch)
  function network() {
    const scope = projectNetwork(
      nodes,
      parents,
      activeEdges(),
      st,
      currentDepth(),
      route ? [...pathContext.ids, ...route] : undefined,
    )
    ;({ outside, collapsed, visible, shown, edges } = scope)
    if (!branchMode() && !route && !visible.has(st.center))
      st.center =
        parents[st.center]
          ?.slice()
          .reverse()
          .find((id) => visible.has(id)) ??
        shown[0] ??
        0
  }

  // Layout constraints are solved once in world space. Orbiting never rearranges the graph.
  const focal = 805,
    reach = 415
  function perspective(z) {
    return focal / Math.max(180, focal - z)
  }
  function axisScale() {
    return [Math.max(120, W - 54) / 1000, Math.max(120, H - 123) / 953]
  }
  function centerView() {
    return [W * 0.5, H * 0.5 - 24]
  }

  function volume(layout, hub, global) {
    const scene = layout.map(() => [0, 0, 0])
    const seed = (i, salt = 0) => 2 * ((0.61803398875 * (i + 1) + 0.382 + salt) % 1) - 1
    const bound = (p) => {
      const f = Math.max(1, d2(...p) / reach)
      if (f > 1) for (let i = 0; i < 3; i++) p[i] /= f
    }
    for (const [slot, id] of shown.entries()) {
      const [x, y, base] = layout[id],
        n = nodes[id]
      const core = id === hub
      const aspect = shown.length < 6 ? 1.73 : 1.84
      let u = x,
        v = y * aspect
      let slice = seed(id, 0.11)
      if (!global) slice = seed(slot, 0.22)
      if (shown.length > 145) {
        // A gently curved field plus independent depth avoids a flat sheet in side views.
        slice = clamp((0.47 * base) / 134 + 0.72 * seed(id, 0.34), -0.97, 0.97)
      } else if (!core && n.level > 2) {
        const family = parents[id][1] ?? id
        slice = clamp(0.8 * slice + 0.31 * sn(family * 2.39) + 0.18 * cs(id * 1.72), -0.97, 0.97)
      }
      if (outside.has(id)) slice = slice * 0.73 - 0.245
      const length = d2(u, v)
      const span = Math.sqrt(Math.max(0, 1 - (length / 525) ** 2))
      const z = core ? 42 : 388 * slice * (0.36 + 0.64 * span)
      if (core && shown.length > 145) {
        u *= 0.78
        v *= 0.78
      }
      const p = (scene[id] = [u, v, z])
      bound(p)
    }
    if (shown.length < 150) {
      // Reserve angular separation from several directions. Use the front view last
      // so labels have room on entry without billboard-like motion during rotation.
      const ids = shown,
        scale = clamp(Math.sqrt(30 / ids.length), 0.6, 1)
      const planes = [
        [2, 1, 0, 1],
        [2, 1, 0, -1],
        [0, 2, 1, 1],
        [0, 2, 1, -1],
        [0, 1, 2, -1],
        [0, 1, 2, 1],
      ]
      const span = Math.max(1, Math.min(W, Math.max(H - 90, 390)))
      const space = clamp(760 / span, 0.94, 1.48)
      for (let round = 0; round < 16; round++) {
        for (const [a, b, c, sign] of planes) {
          const front = c === 2 && sign === 1
          if (!front && round >= 12) continue
          const gap = (front ? 93 : 63) * scale * space
          for (let i = 0; i < ids.length; i++) {
            const u = ids[i],
              p = scene[u],
              fp = perspective(p[c] * sign)
            for (let j = i + 1; j < ids.length; j++) {
              const v = ids[j],
                q = scene[v],
                fq = perspective(q[c] * sign)
              const dx = q[a] * fq - p[a] * fp,
                dy = q[b] * fq - p[b] * fp
              const fixed = u === hub || v === hub
              const need = gap * (0.42 + 0.3 * (fp + fq)) + (fixed ? 26 : 0)
              if (Math.abs(dx) > need || Math.abs(dy) > need) continue
              const d = Math.sqrt(dx * dx + dy * dy) || 0.01
              if (d >= need) continue
              const push = ((need - d) / d) * (front ? 0.37 : 0.18)
              if (u !== hub) {
                p[a] -= ((dx || 0.02) * push) / fp
                p[b] -= (dy * push) / fp
                bound(p)
              }
              if (v !== hub) {
                q[a] += ((dx || 0.02) * push) / fq
                q[b] += (dy * push) / fq
                bound(q)
              }
            }
          }
        }
      }
    }
    return scene
  }
  function placement() {
    const narrow = W < 620 && H > W * 1.06
    const result = nodes.map(() => [0, 0, 0])
    const set = (id, x, y, z) => {
      result[id] = [x, y, z]
    }
    const { center: hub } = st
    const global = !branchMode() && !route
    const count = shown.length
    if (route) {
      route.forEach((id, i) => {
        const f = i / Math.max(1, route.length - 1)
        if (narrow) set(id, cs(i * 1.7) * 180, 330 * f - 153, 30 * sn(i * 2))
        else set(id, f * 722 - 361, -84 * sn(f * pi) + 31, 65 * sn(i * 1.7))
      })
    } else if (count <= 1) {
      set(hub, 0, 0, 40)
    } else if (branchMode() && count < 94) {
      set(hub, 0, 0, 56)
      const inner = shown.filter((id) => id !== hub && !outside.has(id))
      if (inner.length <= 7) {
        inner.forEach((id, i) => {
          const a = (tau * i) / inner.length - 0.72
          const spread = outside.size ? 0.61 : 1
          set(id, cs(a) * (i % 2 ? 315 : 365) * spread, sn(a) * 182 * spread, cs(i * 2.7) * 119)
        })
      } else {
        const weights = new Map()
        const size = (id) => {
          const sum = nodes[id].children.reduce((n, c) => (visible.has(c) ? n + size(c) : n), 0)
          weights.set(id, 1 + sum)
          return 1 + sum
        }
        size(hub)
        const fan = (id, start, end, d) => {
          const total = weights.get(id) - 1
          let a = start
          for (const child of nodes[id].children) {
            if (!weights.has(child)) continue
            const next = a + ((end - start) * weights.get(child)) / total
            const angle = (a + next) / 2,
              span = outside.size ? 0.77 : 0.96
            const radius = (1 - Math.pow(0.68, d)) * span
            set(child, cs(angle) * 407 * radius, sn(angle) * 208 * radius, 112 * sn(child * 2.47))
            fan(child, a, next, d + 1)
            a = next
          }
        }
        fan(hub, -1.17, tau - 1.17, 1)
      }
      ;[...outside]
        .sort((a, b) => a - b)
        .forEach((id, i) => {
          const a = (i * tau) / outside.size + 0.38
          set(id, cs(a) * 412, sn(a) * 200, -120 + cs(i * 1.7) * 36)
        })
    } else {
      // Partition the scene in tree order. Descendants share a region with their parent.
      const pool = shown.filter((id) => !outside.has(id))
      const walk = (id) => {
        const children = nodes[id].children.filter((c) => visible.has(c)).flatMap(walk)
        children.splice(Math.floor(children.length / 2), 0, id)
        return children
      }
      const ordered = pool
        .filter((i) => !visible.has(nodes[i].parent) || outside.has(nodes[i].parent))
        .flatMap(walk)
      function pack(ids, x, y, w, h) {
        if (!ids.length) return
        if (ids.length === 1) {
          const i = ids[0]
          set(i, x + w * (0.5 + 0.16 * sn(i * 3.1)), y + h * (0.5 + 0.14 * cs(i * 2.3)), 117 * sn(i * 1.71))
          return
        }
        const cut = Math.ceil(ids.length / 2),
          f = cut / ids.length
        if (w * (narrow ? 0.46 : 1) > h * (narrow ? 1.65 : 1)) {
          pack(ids.slice(0, cut), x, y, w * f, h)
          pack(ids.slice(cut), x + w * f, y, w * (1 - f), h)
        } else {
          pack(ids.slice(0, cut), x, y, w, h * f)
          pack(ids.slice(cut), x, y + h * f, w, h * (1 - f))
        }
      }
      pack(ordered, -454, -228, 908, 456)
      // Soften the corners of the partition, keeping siblings close in depth.
      for (const id of ordered) {
        const [x, y] = result[id],
          u = x / 457,
          v = y / 231
        set(
          id,
          x * Math.sqrt(1 - 0.45 * v * v),
          y * Math.sqrt(1 - 0.44 * u * u),
          65 * sn(u * 5 + v * 2) + 46 * cs(v * 9) + 37 * sn(id * 1.71),
        )
      }
      if (branchMode() || outside.size) {
        if (branchMode()) set(hub, 0, 0, 62)
        ;[...outside].forEach((id, i) =>
          set(id, 422 * cs((tau * i) / outside.size), 201 * sn((tau * i) / outside.size), -137),
        )
      }
    }
    if (count <= 145 && !route) {
      const scale = clamp(14 / Math.sqrt(count), 0.71, 1)
      const fixed = branchMode()
      const sx = narrow ? 2.05 : 1,
        sy = narrow ? 0.66 : 1
      const anchors = result.map((p) => p.slice())
      for (let pass = 0; pass < 95; pass++) {
        if (global && pass < 70) {
          for (const i of shown) {
            const n = nodes[i],
              p = result[i],
              a = anchors[i]
            if (n.level < 3) {
              const k = n.level === 1 ? 0.84 : 0.25
              p[0] = mix(p[0], a[0] * 0.9, k)
              p[1] = mix(p[1], a[1] * 0.9, k)
            } else {
              const parent = result[n.parent]
              p[0] = mix(p[0], parent[0], 0.024)
              p[1] = mix(p[1], parent[1], 0.024)
            }
          }
        }
        for (let a = 0; a < count; a++)
          for (let b = a + 1; b < count; b++) {
            const i = shown[a],
              j = shown[b],
              v = result[i],
              w = result[j]
            const dx = (w[0] - v[0]) / sx,
              dy = (w[1] - v[1]) / sy
            if (Math.abs(dx) > 138 || Math.abs(dy) > 118) continue
            const dist = Math.max(0.1, Math.hypot(dx, dy * 1.21))
            const need =
              (count > 50 ? (narrow ? 57 : 78) : count < 23 ? 122 : 105) * scale +
              (i === hub || j === hub ? 17 : 0)
            if (dist >= need) continue
            const push = ((need - dist) / dist) * 0.31
            for (const [k, p, s] of [
              [i, v, -1],
              [j, w, 1],
            ]) {
              if (fixed && k === hub) continue
              p[0] = clamp(p[0] + push * s * dx * sx, narrow ? -349 : -423, narrow ? 349 : 423)
              p[1] = clamp(p[1] + push * s * dy * sy, -209, 202)
            }
          }
      }
    }
    const space = route ? result.map(([x, y, z]) => [x, y * 1.8, z]) : volume(result, hub, global)
    return space.map((p, id) => {
      if (route && !route.includes(id)) return pathContext.coords[id]
      const delta = st.offsets[id]
      return delta ? p.map((v, i) => v + delta[i]) : p
    })
  }
  function compose() {
    network()
    return placement()
  }

  // One demand-driven clock coordinates camera, layout, emphasis, and link motion.
  const animationsEnabled = () => st.animate && !motion.matches
  const moving = () => animationsEnabled() && st.graphMotion !== 'still'
  const unit = (t) => clamp(t, 0, 1)
  const smooth = (t) => {
    t = unit(t)
    return t * t * (3 - 2 * t)
  }
  const easeOut = (t) => 1 - (1 - unit(t)) ** 3
  const vector = (a, b, t) => a.map((v, i) => mix(v, b[i], t))
  const transitions = new Map()
  let recent = [],
    now = 0,
    idle = null,
    idleTime = 0,
    dirty = false,
    coast = null,
    flow = null,
    pull = null,
    drawEdges = [],
    pose = [],
    goal = []
  function ramp(key, end, duration) {
    let entry = transitions.get(key)
    if (!moving() || !entry) {
      transitions.set(key, { value: end, end })
      return end
    }
    if (end !== entry.end) {
      entry = { from: entry.value, end, start: now, value: entry.value }
      transitions.set(key, entry)
    }
    if (entry.value !== end) {
      const t = unit((now - entry.start) / duration)
      entry.value = t === 1 ? end : mix(entry.from, end, smooth(t))
      if (t < 1) dirty = true
    }
    return entry.value
  }
  function arrange(smoothly = true, ms = 410, intro = false) {
    if (!gesture) pull = null
    const oldEdges = drawEdges
    const dest = compose(),
      center = st.center
    const degree = nodes.map(() => 0)
    for (const e of edges) {
      degree[e.a]++
      degree[e.b]++
    }
    const end = nodes.map(({ id }) => {
      const core = id === center && !route
      const weight = Math.min(4, Math.sqrt(degree[id]))
      const density = clamp(Math.sqrt(19 / shown.length), 0.21, 1)
      const scale = route?.includes(id)
        ? clamp(8 / route.length, 0.55, 1)
        : core
          ? Math.max(0.67, density)
          : density
      const size =
        (core
          ? shown.length > 150
            ? 26
            : 39
          : [29, 23, 20, 17, 15, 13, 11, 10][family[id]] + weight * 1.15) *
        scale *
        (outside.has(id) ? 0.73 : 1)
      return { alpha: +visible.has(id), name: +visible.has(id), size, core: +core }
    })
    goal = dest
    const next = edges.map((e) => ({ ...e, opacity: 1, length: 1 }))
    if (!moving() || !smoothly || (!pose.length && !intro)) {
      current = dest
      pose = end
      drawEdges = next
      flight = null
    } else {
      const plan = intro ? introPlan(shown, edges, center) : null
      const anchor = intro ? dest[center] : current[center]
      const from = dest.map((p, id) => {
        if (!intro && pose[id]?.alpha > 0) return current[id].slice()
        const parent = nodes[id].parent
        const origin = !intro && parent >= 0 && pose[parent]?.alpha > 0 ? current[parent] : anchor
        // During entry the growing curve spans most of its final distance.
        return vector(origin, p, intro ? 0.76 : 0.19)
      })
      const startPose = end.map((dest, id) =>
        !intro && pose[id]?.alpha > 0
          ? { ...pose[id] }
          : { ...dest, size: dest.size * (intro ? 0.22 : 0.78), name: 0, alpha: 0 },
      )
      const records = new Map()
      if (!intro)
        for (const e of oldEdges) records.set(e.key, { ...e, to: 0, from: e.opacity, grow: e.length })
      for (const [i, e] of next.entries()) {
        const prev = records.get(e.key)
        const edge = { ...e, to: 1, from: prev?.from || 0, grow: prev?.grow || 0 }
        if (plan) Object.assign(edge, plan.links[i])
        else if (prev?.introBack != null && prev.length < 1)
          edge.introBack = (prev.introBack ? prev.b : prev.a) === e.b
        records.set(e.key, edge)
      }
      drawEdges = [...records.values()]
      flight = {
        start: performance.now(),
        ms, from, to: dest, startPose, end, next, intro, center,
        delay: plan?.delay,
      }
      current = from.map((p) => p.slice())
      pose = startPose.map((p) => ({ ...p }))
    }
    sync()
    request()
  }
  function layoutFrame() {
    const f = flight
    if (!f) return
    const t = moving() ? unit((now - f.start) / f.ms) : 1
    if (t === 1) {
      current = f.to
      pose = f.end
      drawEdges = f.next
      flight = null
      return
    }
    if (f.intro) {
      for (const id of shown) {
        const u = t - f.delay.get(id)
        if (u <= 0) continue
        const core = id === f.center
        const after = f.end[id]
        const grow = core ? easeOut(u / 0.28) : smooth((u - 0.04) / 0.28)
        if (f.held !== id) current[id] = vector(f.from[id], f.to[id], easeOut(u / 0.32))
        pose[id] = {
          alpha: core ? smooth(u / 0.2) : smooth(u / 0.29) ** 2,
          name: smooth((u - 0.25) / 0.18),
          size: mix(f.startPose[id].size, after.size, grow),
          core: after.core * grow,
        }
      }
      for (const e of drawEdges) {
        const u = t - e.introAt
        e.opacity = smooth(u / 0.08)
        e.length = smooth(u / 0.21)
      }
      return
    }
    const progress = smooth(t)
    for (let id = 0; id < nodes.length; id++) {
      const before = f.startPose[id],
        after = f.end[id]
      const stagger = ((id * 7) % 11) / 11
      if (f.held !== id) current[id] = vector(f.from[id], f.to[id], progress)
      const enter = before.alpha === 0
      const alpha = enter
        ? smooth((t - 0.1 - stagger * 0.11) / 0.65)
        : after.alpha
          ? progress
          : smooth(t / 0.68)
      const caption = enter ? smooth((t - 0.46) / 0.51) : alpha
      pose[id] = {
        alpha: mix(before.alpha, after.alpha, alpha),
        name: mix(before.name, after.name, caption),
        size: mix(before.size, after.size, progress),
        core: mix(before.core, after.core, progress),
      }
    }
    for (const e of drawEdges) {
      e.opacity = mix(e.from, e.to, progress)
      e.length = mix(e.grow, 1, progress)
    }
  }
  // View state is independent from relation edits. Save the camera and drag offsets by scope.
  function remember() {
    st.views[viewKey()] = { depth: st.depth, cam: { ...(camTween?.to || st.cam) }, offsets: copy(st.offsets) }
  }
  // 目录和前进/后退也可以发起定位。接收外部定位时不再创建一条反向历史。
  let following = false
  function report(active = st.branch) {
    if (!following && !signal.aborted) host.navigate(st.branch, active)
  }
  function enter(branch, active = branch) {
    // Breadcrumbs are replaced when changing scope. Keep Esc and keyboard
    // navigation inside the graph when the invoking button disappears.
    if (root.contains(document.activeElement)) root.focus({ preventScroll: true })
    restoreRoute()
    remember()
    clearFocus()
    st.branch = branch
    st.center = branch ?? 0
    const saved = st.views[viewKey()]
    st.depth = nextDepth(branch, saved, st.depth, automatic)
    st.offsets = copy(saved?.offsets || {})
    camera(saved?.cam || cleanCam(), 680, 0.105)
    arrange(true, 680)
    report(active)
    save()
    $('.rl-og-live').textContent =
      (branch == null ? graph.title : nodes[branch].name) + '，显示 ' + shown.length + ' 个节点'
  }
  function changeDepth(depth) {
    clearFocus()
    st.depth = depth
    arrange(true, 490)
    save()
    $('.rl-og-live').textContent =
      $('.rl-og-depth select').selectedOptions[0].textContent + '，显示 ' + shown.length + ' 个节点'
  }
  function revealNode(id) {
    const node = nodes[id]
    if (!node) return
    if (node.children.length && !node.external) enter(id)
    else {
      // A leaf has no subtree. Keep its surroundings available for inspection.
      if (!visible.has(id)) enter(node.parent >= 0 ? node.parent : null, id)
      else clearFocus()
      if (!visible.has(id)) {
        inspect(id)
        return
      }
      selected = { node: id }
      sendFlow(id)
      sync()
      request()
    }
  }
  function focusOn(id) {
    revealNode(id)
    if (!nodes[id].children.length && !nodes[id].external) report(id)
  }
  function back() {
    if (!branchMode()) return
    const parent = nodes[st.branch].parent
    if (parent < 0) enter(null)
    else focusOn(parent)
  }
  function beginPath(id) {
    clearFocus()
    pathStart = id
    sync()
    request()
    notify('点选另一个节点，或按 / 搜索终点')
  }
  function endAt(id) {
    if (id === pathStart) {
      notify('请选择其他节点')
      return
    }
    const path = shortest(pathStart, id, activeEdges())
    if (!path) {
      notify('当前图层没有连通路径')
      return
    }
    remember()
    clearFocus()
    pathContext = { ids: shown.slice(), coords: current.map((p) => p.slice()) }
    route = path
    st.offsets = {}
    camera(cleanCam(), 520, 0.095)
    arrange(true, 520)
    sendFlow(path[0])
  }
  function restoreRoute() {
    if (!route) return
    route = null
    pathContext = null
    const prev = st.views[viewKey()]
    st.offsets = copy(prev?.offsets || {})
    camera(prev?.cam || cleanCam(), 450, 0.07)
    arrange(true, 450)
  }
  function updateNav() {
    const key = $('.rl-og-level-key')
    if (key.dataset.form !== String(st.form)) {
      key.dataset.form = st.form
      key.innerHTML =
        '色阶' +
        Array.from(
          { length: 8 },
          (_, i) => '<span aria-hidden="true" style="' + facets.swatch(i) + '"><i></i>' + (i + 1) + '</span>',
        ).join('')
    }
    $('.rl-og-style-switch strong').textContent = facets.styles[st.form].name
    $('.rl-og-style-switch').setAttribute(
      'aria-labelledby',
      nameId('节点材质 · ' + facets.styles[st.form].name),
    )
    const crumb = $('.rl-og-crumb')
    // Preserve the active breadcrumb and select while other controls update.
    if (crumb.dataset.scope !== viewKey()) {
      crumb.dataset.scope = viewKey()
      const ids = branchMode() ? parents[st.branch] : []
      crumb.innerHTML = branchMode()
        ? '<button data-do="back" aria-labelledby="' +
          nameId('返回上一级') +
          '">' +
          icon('back') +
          '<span>上一级</span></button><i class="rl-og-sep"></i><div class="rl-og-trail">' +
          action('root', esc(graph.title), '') +
          ids
            .map(
              (i, j) =>
                '<span> / </span>' +
                (j === ids.length - 1
                  ? '<strong>' + esc(nodes[i].name) + '</strong>'
                  : action('focus', esc(nodes[i].name), i)),
            )
            .join('') +
          '</div><button data-do="exitBranch" class="rl-og-exit">退出聚焦</button>'
        : '<strong class="rl-og-scene-name">' + esc(graph.title) + '</strong>'
      const trail = crumb.querySelector('.rl-og-trail')
      if (trail) trail.scrollLeft = trail.scrollWidth
    }
    const sel = $('.rl-og-depth select')
    const limit = branchMode() ? heights[st.branch] : maxDepth
    const optionsKey = viewKey() + '/' + Math.max(limit, st.depth)
    if (sel.dataset.scope !== optionsKey) {
      sel.dataset.scope = optionsKey
      sel.replaceChildren()
      if (!branchMode()) sel.add(new window.Option('智能 · ' + automatic + ' 层', '0'))
      for (let i = 1; i <= limit; i++) sel.add(new window.Option('展开 ' + i + ' 层', String(i)))
      if (st.depth > limit) sel.add(new window.Option('展开 ' + st.depth + ' 层', String(st.depth)))
      sel.add(new window.Option('全部展开', String(ALL_LEVELS)))
    }
    sel.value = String(st.depth)
    $('.rl-og-hint').textContent = route
      ? '最短路径 · ' + (route.length - 1) + ' 步'
      : branchMode()
        ? nodes[st.branch].total + ' 个下级' + (outside.size ? ' · ' + outside.size + ' 个外部关联' : '')
        : '双击节点聚焦 · 拖动画布旋转'
  }
  $('.rl-og-depth select').onchange = (e) => changeDepth(Number(e.target.value))
  function sendFlow(id, edgeId = null, at = 0.5) {
    flow = null
    if (!moving()) return
    const start = performance.now()
    if (route) {
      flow = { start, path: true, until: route.length * 265 + 270 }
      request()
      return
    }
    const links = edges.filter((e) =>
      edgeId == null ? adjacent(e, id) : e.group.some((v) => v.id === edgeId),
    )
    const lengths = new Map(lines.map((line) => [line.e.key, line.d]))
    flow = { start, ...transmission(links, id, at, (key) => lengths.get(key) ?? 180) }
    request()
  }
  function pathValue(i) {
    return !flow?.path ? 1 : smooth((now - flow.start - (i - 1) * 265 - 125) / 240)
  }
  function flashAt(id) {
    if (!flow) return 0
    if (flow.path) {
      const step = route?.indexOf(id) ?? -1
      return step < 0 ? 0 : sn(pi * unit((now - flow.start - step * 265) / 455)) ** 2
    }
    const arrival = flow.arrivals.get(id)
    return arrival ? sn(pi * unit((now - flow.start - arrival.delay) / 440)) ** 2 : 0
  }

  function tug(a, step) {
    if (!moving()) return
    const radius = d2(...step)
    const force = 0.112 / Math.sqrt(1 + (radius / 148) ** 2)
    pull = {
      id: a.id,
      step: step.map((v) => v * force),
      start: null,
      near: new Set(
        edges
          .filter((e) => adjacent(e, a.id))
          .map((e) => other(e, a.id))
          .filter((i) => !st.offsets[i]),
      ),
    }
  }
  function place(id) {
    if (!pull?.near.has(id)) return current[id]
    const t = pull.start == null ? 0 : unit((now - pull.start) / 395)
    const decay = (1 + 5 * t) * Math.exp(-5 * t) * cs(2.4 * t) * (1 - smooth((t - 0.8) / 0.2))
    return current[id].map((v, j) => v + pull.step[j] * decay)
  }
  // A perspective camera and its inverse keep dragging in a plane through the grabbed node.
  // All vertices, face normals and centres in a frame use the same exact camera.
  // fit() and pointer handlers can also project between animation frames.
  let yaw, pitch, cosYaw, sinYaw, cosPitch, sinPitch
  function cameraAngles() {
    if (yaw !== st.cam.yaw) {
      yaw = st.cam.yaw
      cosYaw = cs(yaw)
      sinYaw = sn(yaw)
    }
    if (pitch !== st.cam.pitch) {
      pitch = st.cam.pitch
      cosPitch = cs(pitch)
      sinPitch = sn(pitch)
    }
  }
  function rotate([x, y, z]) {
    cameraAngles()
    const u = z * cosYaw - x * sinYaw
    return [x * cosYaw + z * sinYaw, y * cosPitch - u * sinPitch, y * sinPitch + u * cosPitch]
  }
  function inverse(x, y, z) {
    cameraAngles()
    const u = z * cosPitch - y * sinPitch
    return [x * cosYaw - u * sinYaw, y * cosPitch + z * sinPitch, x * sinYaw + u * cosYaw]
  }
  function project(id) {
    const world = place(id)
    const [u, v, z] = rotate(world),
      [sx, sy] = axisScale(),
      [cx, cy] = centerView(),
      cam = st.cam
    const f = perspective(z)
    const focus = id === st.center && !route,
      scale = clamp(Math.min(W / 940, (H - 40) / 555), 0.68, 1.32)
    const r = Math.max(
      3.3,
      pose[id].size * scale * clamp(f ** 1.15, 0.57, 1.84) * cam.k ** (cam.k < 1 ? 0.91 : 0.54) * look.size,
    )
    const x = cx + cam.x * W + u * f * sx * cam.k
    const y = cy + cam.y * H + v * f * sy * cam.k
    return {
      id,
      world,
      depth: clamp((z + reach) / (2 * reach), 0, 1),
      x,
      y,
      anchorX: x,
      anchorY: y,
      z,
      f,
      r,
      focus,
    }
  }
  function onPath(e) {
    if (!route) return false
    const a = route.indexOf(e.a),
      b = route.indexOf(e.b)
    return a >= 0 && b >= 0 && Math.abs(a - b) === 1
  }
  // Stroke the existing curve again so glints follow detours, dashes and the node mask.
  function glint(at, t, width, alpha, pulse) {
    if (alpha < 0.01) return
    const { x, y } = at(t)
    const color = light ? (pulse ? '#a75009' : '#037a83') : pulse ? '#fff3cd' : '#b2f8f3'
    const glow = g.createRadialGradient(x, y, 0, x, y, width)
    glow.addColorStop(0, color)
    glow.addColorStop(0.28, color + 'df')
    glow.addColorStop(1, color + '00')
    g.strokeStyle = glow
    g.globalAlpha = unit(alpha) * (light ? 0.13 : 0.22)
    g.lineWidth = pulse ? 7 : 4.6
    g.stroke()
    g.globalAlpha = unit(alpha)
    g.lineWidth = pulse ? 2.5 : 1.9
    g.stroke()
  }
  function wire(e, p, q, level, main, index) {
    const { anchorX: x, anchorY: y } = p,
      dx = q.anchorX - x,
      dy = q.anchorY - y,
      d = d2(dx, dy)
    if (d < 2) return
    let bend = clamp(d * (adjacent(e, st.center) ? 0.054 : 0.088), 5, 46) * ((e.a * 7 + e.b) % 3 ? -1 : 1)
    // Blend detours in and out to avoid snapping when an obstacle crosses the line.
    if (points.length < 100)
      for (const obstacle of points) {
        if (obstacle.id === p.id || obstacle.id === q.id) continue
        const u = obstacle.anchorX - x,
          v = obstacle.anchorY - y,
          t = (u * dx + v * dy) / (d * d)
        if (t < 0.08 || t > 0.92) continue
        const side = (dx * v - dy * u) / d,
          avoid = obstacle.r + 11
        const dist = side - 2 * t * (1 - t) * bend
        const gap =
          unit(1 - Math.abs(dist) / avoid) *
          smooth((Math.min(t, 1 - t) - 0.08) / 0.22) *
          pose[obstacle.id].alpha
        if (gap > 0) {
          const dir = clamp(dist / 5, -1, 1)
          bend = clamp(bend - (gap * dir * avoid) / (2 * t * (1 - t)), -d * 0.34, d * 0.34)
        }
      }
    // Caption anchors and collision checks stay in the stationary projection.
    const labelAt = (t) => ({
      x: x + dx * t - (2 * t * (1 - t) * bend * dy) / d,
      y: y + dy * t + (2 * t * (1 - t) * bend * dx) / d,
    })
    const bow = bend + (idle && level === 1 ? 2.3 * idle.strength * sn(idleTime * 0.00081 + e.key) : 0)
    const ax = (q.x + p.x) / 2 - (bow * dy) / d,
      ay = (q.y + p.y) / 2 + (bow * dx) / d
    const at = (t) => ({
      x: mix(p.x, q.x, t) - (2 * t * (1 - t) * bow * dy) / d,
      y: mix(p.y, q.y, t) + (2 * t * (1 - t) * bow * dx) / d,
    })
    const ref = !e.structural && !e.group.some((row) => row.name) && e.ref
    const mention = !e.structural && !ref && !e.group.some((row) => row.name)
    const ink = light
      ? ref
        ? '#256e97'
        : mention
          ? '#606874'
          : '#534d7e'
      : ref
        ? '#91bfe3'
        : mention
          ? '#a3a8b0'
          : '#c1c1d2'
    const path = route && main ? pathValue(Math.max(route.indexOf(e.a), route.indexOf(e.b))) : 1
    const accent = ramp('edge' + e.key, main ? 1 : 0, 215)
    const active = ramp('highlight' + e.key, level === 2 ? 1 : 0, 225)
    const quiet = ramp('quiet' + e.key, level === -1 ? 1 : 0, 245)
    const trace = route && main ? path : 1
    const air = level === 2 ? 1 : mix(0.67, 1.08, (p.atmosphere + q.atmosphere) * 0.5)
    const density = points.length > 150 && !main ? 0.5 : edges.length > 36 && e.aggregate && !main ? 0.56 : 1
    const alpha =
      air *
      (route && !main ? 0.4 : 1) *
      density *
      (e.structural ? 0.86 : 1) *
      e.opacity *
      (e.introBack != null ? 1 : Math.min(pose[e.a].alpha, pose[e.b].alpha)) *
      (1 - quiet * 0.69)
    g.save()
    g.lineCap = 'round'
    g.setLineDash(ref ? [5, 5] : mention ? [0.8, 4.5] : [])
    const back = e.introBack ?? e.b === st.center
    const tip = back ? 1 - e.length : e.length,
      stop = at(tip),
      start = back ? q : p
    g.beginPath()
    g.moveTo(start.x, start.y)
    g.quadraticCurveTo(mix(start.x, ax, e.length), mix(start.y, ay, e.length), stop.x, stop.y)
    g.globalAlpha = unit(alpha * (light ? 0.54 : 0.96) * (1 - 0.33 * accent))
    const lineColor = ref
      ? light
        ? '#5689af'
        : '#6596b6'
      : light
        ? '#6b7481'
        : e.structural
          ? '#758095'
          : '#828da2'
    if (Math.abs(p.depth - q.depth) > 0.12 && points.length <= 145) {
      const tone = g.createLinearGradient(x, y, q.x, q.y)
      const fog = (t) =>
        lineColor +
        Math.round(mix(152, 255, t))
          .toString(16)
          .padStart(2, '0')
      tone.addColorStop(0, fog(p.atmosphere))
      tone.addColorStop(1, fog(q.atmosphere))
      g.strokeStyle = tone
    } else g.strokeStyle = lineColor
    g.lineWidth = 0.53 + 0.67 * air
    g.stroke()
    const strength = accent * trace
    if (strength > 0) {
      g.globalAlpha = unit(alpha * strength * (0.78 + 0.2 * active))
      g.strokeStyle = ref || mention
        ? ink
        : tint(light ? '#645f85' : '#aca6c9', colorFor(e.a === st.center ? e.b : e.a), 0.44)
      g.lineWidth = 1.12 + active * 0.52
      g.stroke()
    }
    const rays = flow?.rays?.get(e.key)
    if (rays) {
      for (const ray of rays) {
        const t = unit((now - flow.start - ray.delay) / ray.span)
        glint(at, mix(ray.from, ray.to, t), Math.min(51, d * 0.36), alpha * smooth(9 * t) * smooth(9 - 9 * t), true)
      }
    } else if (idle && !flow && !flight && level !== -1 && d > 45) {
      const t = glintProgress(index, drawEdges.length, idle.lanes, idleTime / idle.period)
      if (t != null) {
        const glow = alpha * sn(pi * t) ** 0.65 * 0.9
        const width = Math.min(d * 0.24, 36)
        glint(at, 0.5 - t * 0.46, width, glow, false)
        glint(at, 0.5 + t * 0.46, width, glow, false)
      }
    }
    g.restore()
    const textVisible =
      st.details &&
      (route
        ? main
        : level === 2 ||
          (!e.structural && st.cam.k > 0.74 && (shown.length <= 24 || st.cam.k >= 1.12 || branchMode())))
    const readable = edges.length <= 30 && W > 600
    const caption = ramp(
      'caption' + e.key,
      (main || (readable && (e.aggregate || (!e.structural && shown.length <= 16)))) && textVisible ? 1 : 0,
      200,
    )
    const textAlpha =
      clamp(air, 0.74, 1) *
      caption *
      trace *
      (level === -1 ? 0.3 : 1) *
      Math.min(pose[e.a].name, pose[e.b].name) *
      e.opacity
    lines.push({
      e,
      at: labelAt,
      main,
      level,
      hit: createCurveHitTest(p, q, ax, ay, at, back ? 1 - e.length : 0, e.length),
      paint: ink,
      d,
      textAlpha,
    })
  }

  // Text remains upright and is placed in screen space, with priority given to the active node.
  const labelFace = '"Noto Serif SC","Source Han Serif SC","Songti SC","STZhongsong","SimSun",serif'
  const captionFont = '500 16px "Microsoft YaHei","PingFang SC",sans-serif'
  const suffixFont = '500 16px "Segoe UI","Microsoft YaHei",sans-serif'
  const lettering = createGraphLabels(g)
  if (document.fonts) listen(document.fonts, 'loadingdone', () => {
    lettering.clear()
    request()
  })
  function draw() {
    const bar = $('.rl-og-selection'),
      node = selected?.node
    const show = node != null && !mode && pathStart == null && !route
    if (show && (bar.hidden || bar.dataset.selected !== String(node))) {
      bar.dataset.selected = node
      bar.innerHTML =
        '<strong>' +
        esc(nodes[node].name) +
        '</strong><i class="rl-og-sep"></i>' +
        (nodes[node].children.length
          ? action('focus', icon('target') + '聚焦', node)
          : action('neighbors', '关系', node)) +
        action('path', icon('path') + '寻路', node) +
        action('inspect', '详情', node) +
        '<button class="rl-og-ico" data-do="close" aria-labelledby="' +
        nameId('取消选择') +
        '">' +
        icon('close') +
        '</button>'
    }
    if (!show && bar.contains(document.activeElement)) root.focus({ preventScroll: true })
    bar.hidden = !show
    $('.rl-og-dock:not(.rl-og-selection)').hidden = show
    if (!W || !H) return
    g.setTransform(D, 0, 0, D, 0, 0)
    atmosphere.draw()
    const rotating = (gesture?.kind === 'orbit' && gesture.moved) || coast ||
      (camTween && (camTween.to.yaw !== st.cam.yaw || camTween.to.pitch !== st.cam.pitch))
    facets.update(D, light, shown, selected, !!rotating)
    const pById = {}
    if (flight) {
      recent = recent.filter((sample) => now - sample.at < 75)
      recent.push({ at: now, points })
    } else recent = []
    // 转场结束后只投影实际显示的节点。折叠的后代不再参与每帧遍历。
    points = flight
      ? nodes.filter((n) => pose[n.id].alpha > 0.001).map((n) => project(n.id))
      : shown.map(project)
    points.sort((a, b) => (route ? Number(route.includes(a.id)) - Number(route.includes(b.id)) : 0) || a.z - b.z)
    const hi = gesture?.kind === 'node' ? gesture.id : (selected?.node ?? hover?.node)
    const link = selected?.edge ?? (selected?.node == null ? hover?.edge : null)
    const hot = link == null ? null : edges.find((e) => e.group.some((v) => v.id === link))
    const lit = new Set(
      route ||
        (hot && [hot.a, hot.b]) ||
        (hi != null && [hi, ...edges.filter((e) => adjacent(e, hi)).map((e) => other(e, hi))]) ||
        shown,
    )
    for (const p of points) {
      const id = p.id,
        active = hi === id,
        step = route?.indexOf(id) ?? -1
      const progress = step < 0 ? 1 : pathValue(step)
      const hoverAmount = ramp('hover' + id, active ? 1 : 0, 175)
      const selectedRing = ramp('ring' + id, active || step >= 0 || (hot && lit.has(id)) ? 1 : 0, 210)
      p.focusMix = pose[id].core
      p.ring = Math.max(p.focusMix * (hi == null && !hot ? 1 : 0), selectedRing * progress)
      p.emphasis = hoverAmount
      p.flash = flashAt(id)
      p.r *= 1 + hoverAmount * 0.066 + p.flash * 0.026
      p.brightness = ramp('dim' + id, lit.has(id) ? 1 : 0.24, 230) * (0.28 + progress * 0.72)
      p.alpha =
        pose[id].alpha *
        p.brightness *
        (route && step < 0 ? 0.58 : 1) *
        (outside.has(id) && !active ? 0.8 : 1)
      p.atmosphere =
        active || p.focus || step >= 0 || (hot && lit.has(id)) ? 1 : smooth((p.depth - 0.02) / 0.77)
      if (idle) {
        const held = active || hover?.node === id || (hot && lit.has(id))
        const freedom = ramp('drift' + id, held ? 0 : 1, 220)
        const seconds = idleTime / 1000
        const strength = idle.strength * freedom * pose[id].alpha
        if (gesture?.id === id && gesture.kind === 'node' && !gesture.moved) {
          p.x += gesture.shiftX
          p.y += gesture.shiftY
        } else if (!p.focus && !st.offsets[id] && gesture?.id !== id) {
          const group = parents[id][st.branch == null ? 0 : nodes[st.branch].level] ?? id
          const offset = drift(id, group, p.depth, p.r, seconds, strength)
          p.x += offset.x
          p.y += offset.y
        }
        if (p.r >= 10 && (!idle.dense || p.focus || active)) {
          // Slow, independent oscillations keep the silhouette recognisable.
          const phase = seconds * (0.23 + (id % 7) * 0.029) + id * 2.39
          p.tilt = strength * (3.8 * sn(phase) + 1.35 * sn(1.53 * phase + id))
          if (freedom > 0.01) p.glint = seconds * 0.85 + id * 1.84
        }
      }
      pById[id] = p
    }
    if (flow?.arrivals) {
      for (const [id, { source }] of flow.arrivals) {
        const p = pById[id],
          other = pById[source]
        if (p && other && p.flash > 0)
          p.incident = Math.atan2(other.y - p.y, other.x - p.x)
      }
    }
    const main = hi ?? st.center
    lines = []
    labels = []
    for (let pass = 0; pass < 2; pass++)
      for (const [index, e] of drawEdges.entries()) {
        const strong = route ? onPath(e) : hot ? e.key === hot.key : adjacent(e, main)
        if (+strong !== pass || !pById[e.a] || !pById[e.b]) continue
        const level = route || hot || hi != null ? (strong ? 2 : -1) : 1
        wire(e, pById[e.a], pById[e.b], level, strong, index)
      }
    const inFrame = points.filter(({ anchorX: x, anchorY: y, r }) =>
      x + r + 9 >= 0 && x - r - 9 <= W && y + r + 9 >= 0 && y - r - 9 <= H,
    )
    g.save()
    g.globalCompositeOperation = 'destination-out'
    g.fillStyle = '#000'
    for (const p of inFrame) facets.prepare(p)
    g.restore()
    const boxes = [
      { x: W / 2, y: H - 37, w: 312, h: 51 },
      { x: W - 55, y: W < 635 ? 30 : H - 37, w: 89, h: 50 },
    ]

    if (route || pathStart != null) {
      const div = $('.rl-og-route')
      boxes.push({
        x: W / 2,
        y: div.offsetTop + div.offsetHeight / 2,
        w: div.offsetWidth,
        h: div.offsetHeight,
      })
    }
    const fits = (x, y, w, h) =>
      x - w / 2 > 3 &&
      x + w / 2 < W - 3 &&
      y - h / 2 > 2 &&
      y + h / 2 < H - 2 &&
      !boxes.some((b) => Math.abs(x - b.x) < (w + b.w) / 2 + 2 && Math.abs(y - b.y) < (h + b.h) / 2 + 2)
    for (const p of inFrame) {
      const { anchorX: x, anchorY: y, r, id } = p
      facets.render(p)
      if (pose[id].alpha < 0.23) continue
      if (route && !route.includes(id)) continue
      const left = r,
        top = r
      boxes.push({ x, y, w: 2 * (left + 1 + p.ring * 5), h: 2 * (top + 1 + p.ring * 5) })
    }
    // 命中框和避让分别使用图例后缀、主标题的实际宽度。
    function label(x, y, text, size, color, font, opacity, linked, hit, measured) {
      g.save()
      g.globalAlpha = opacity
      const extra = hit.node == null ? '' : text.slice(nodes[hit.node].name.length).trim()
      const title = extra ? nodes[hit.node].name : text
      let width = measured, primary
      const minor = Math.max(10, size * 0.74)
      if (extra) {
        primary = lettering.width(font, title, size)
        width = primary + 6 + lettering.width(suffixFont, extra, minor)
      }
      atmosphere.mask(x - width / 2 - 4, y - size * 0.68, width + 8, size * 1.36)
      g.textAlign = 'left'
      g.textBaseline = 'middle'
      g.fillStyle = color
      lettering.paint(font, title, size, x - width / 2, y + 0.3)
      if (extra) {
        g.fillStyle = light ? '#535e6d' : '#a3acbd'
        lettering.paint(suffixFont, extra, minor, x - width / 2 + primary + 6, y + 0.6)
      }
      if (linked) {
        g.translate(x + width / 2 - 6, y)
        g.rotate(-pi / 4)
        g.strokeStyle = light ? '#1a77a6' : '#91d8ff'
        g.lineWidth = 1.4
        g.beginPath()
        g.roundRect(-7, -2.7, 9, 5.4, 2.7)
        g.stroke()
        g.beginPath()
        g.roundRect(-2, -2.7, 9, 5.4, 2.7)
        g.stroke()
      }
      g.restore()
      const rect = { x, y, w: width + 6, h: size * 1.35 }
      boxes.push(rect)
      labels.push({ ...rect, ...hit })
    }
    const modelBoxEnd = boxes.length
    const limit = clamp(46 * st.cam.k ** 1.55, 20, 1100)
    const stride = Math.ceil(shown.length / limit)
    const nameScale = clamp(W / 960, 0.82, 1.06)
    const ordered = []
    for (const p of points) {
      if (p.anchorX < 0 || p.anchorY < 0 || p.anchorX > W || p.anchorY > H) continue
      p.order =
        p.depth * 2 +
        (p.id === hi ? 100 : 0) +
        (route?.includes(p.id) ? 55 : 0) +
        (11 - nodes[p.id].level) * 0.75 +
        (p.focus ? 60 : 0) +
        (lit.has(p.id) ? 25 : 0) +
        p.r * 0.2 +
        p.z * 0.001
      ordered.push(p)
    }
    for (const p of ordered.sort((a, b) => b.order - a.order)) {
      const { id, anchorX: x, anchorY: y, r, focus } = p,
        n = nodes[id],
        busy = hi === id || route?.includes(id)
      const eligible =
        shown.length < limit ||
        n.level < 3 ||
        outside.has(id) ||
        (hi != null && lit.has(id)) ||
        id % stride === 0
      const visible = (busy || focus || (st.names && eligible)) && (!route || lit.has(id))
      const nameAlpha =
        pose[id].name *
        ramp('name' + id, visible ? 1 : 0, 180) *
        (0.31 + 0.69 * p.brightness) *
        (0.71 + 0.29 * p.atmosphere)
      if (nameAlpha < 0.004) continue
      const size = clamp(
        (11.4 + p.r * 0.165 + 1.75 * p.focusMix + 1.25 * (p.depth - 0.45)) * nameScale,
        11.5,
        23,
      )
      const font = (focus ? 680 : 550) + ' 16px ' + labelFace
      const text = n.name + (collapsed.has(id) ? '  +' + collapsed.get(id) : outside.has(id) ? ' · 外' : '')
      const w = lettering.width(font, text, size),
        h = size * 1.4,
        offset = r + (focus ? 7 : 3) + size * 0.79 + 2
      const candidates = [
        [x, y + offset],
        [x, y - offset],
        [x + offset + w / 2 - 3, y],
        [x - offset - w / 2 + 3, y],
      ]
      const keyLabel = visible && (busy || focus || (hot && lit.has(id)))
      if (
        visible &&
        shown.length > 150 &&
        n.level <= 2 &&
        !keyLabel &&
        !candidates.some(([a, b]) => fits(a, b, w, h))
      ) {
        // Reserve space for important names even among densely packed small marks.
        const spot = candidates.find(
          ([a, b]) =>
            a > w / 2 + 6 &&
            a < W - w / 2 - 6 &&
            b > h / 2 &&
            b < H - h / 2 - 4 &&
            !boxes.some(
              (box, k) =>
                (k < 2 || k >= modelBoxEnd || box.w >= 15) &&
                Math.abs(a - box.x) < (w + box.w) / 2 + 2 &&
                Math.abs(b - box.y) < (h + box.h) / 2 + 2,
            ),
        )
        if (spot)
          label(...spot, text, size, light ? '#353748' : '#e1e5ed', font, nameAlpha, false, { node: id }, w)
        continue
      }
      if (keyLabel && !candidates.some(([a, b]) => fits(a, b, w, h))) {
        // 窄窗下优先移动重点名称，尽量让出旁边晶体的点击范围。常规位置仍优先。
        const shift = Math.min(w * 0.42, r + 14)
        for (const side of [1, -1]) {
          candidates.push([x + side * shift, y + offset], [x + side * shift, y - offset])
          const flank = x + side * (offset + w / 2 - 3)
          candidates.push([flank, y + h], [flank, y - h])
        }
        const alternative = candidates.slice(4).find(([a, b]) => fits(a, b, w, h))
        if (alternative) {
          label(...alternative, text, size, colorFor(id), font, nameAlpha, false, { node: id }, w)
          continue
        }
        const a = clamp(x, w / 2 + 7, W - 7 - w / 2),
          b = y > H * 0.66 ? y - offset : y + offset
        label(a, clamp(b, 14, H - 17), text, size, colorFor(id), font, nameAlpha, false, { node: id }, w)
        continue
      }
      for (const [a, b] of candidates) {
        if (fits(a, b, w, h)) {
          label(
            a,
            b,
            text,
            size,
            focus || busy ? colorFor(id) : light ? '#292e39' : outside.has(id) ? '#acb8c8' : '#ecebe7',
            font,
            nameAlpha,
            false,
            { node: id },
            w,
          )
          break
        }
      }
    }
    for (const l of lines) {
      const { e, at, paint, textAlpha } = l
      if (textAlpha < 0.005 || l.d < 59) continue
      const text = e.structural ? '层级' : e.name || (e.ref ? '引用' : '提及'),
        linked = !!(e.name && e.ref && !e.aggregate),
        size = W < 480 ? 11 : W < 1060 ? 13 : 14
      const font = captionFont
      const w = lettering.width(font, text, size) + (linked ? 16 : 0)
      for (const t of [0.53, 0.62, 0.43, 0.69, 0.33]) {
        const pt = at(t)
        if (fits(pt.x, pt.y, w + 10, size * 1.4)) {
          label(pt.x, pt.y, text, size, paint, font, textAlpha, linked, { edge: e.id, t }, w)
          break
        }
      }
    }

    const percent = Math.round(st.cam.k * 100) + '%'
    if ($('.rl-og-pct').textContent !== percent) $('.rl-og-pct').textContent = percent
  }
  function tick(time) {
    frame = 0
    const started = performance.now()
    const dt = clamp(time - now, 0, 100)
    now = time
    dirty = false
    if (!moving()) flow = pull = coast = null
    if (flow && now - flow.start >= flow.until) flow = null
    if (pull?.start != null && now - pull.start >= 395) pull = null
    if (coast) {
      const t = unit((now - coast.start) / 370),
        f = 1 - (1 - t) ** 4
      st.cam.yaw = coast.yaw + coast.dx * f
      st.cam.pitch = clamp(coast.pitch + coast.dy * f, -1.5, 1.5)
      if (t === 1) {
        coast = null
        save()
      }
    }
    if (camTween) {
      const a = camTween,
        t = moving() ? unit((now - a.start) / a.ms) : 1
      const f = a.arc ? smooth(t) : easeOut(t)
      for (const key in st.cam) st.cam[key] = mix(a.from[key], a.to[key], f)
      if (a.arc) st.cam.k *= 1 - a.arc * sn(pi * f)
      if (t === 1) {
        st.cam = a.to
        camTween = null
        save()
      }
    }
    layoutFrame()
    idle = moving() && !route ? idleMotion(st.graphMotion, shown.length, edges.length) : null
    if (idle) idleTime += dt
    draw()
    if (dirty || flight || camTween || flow || coast || pull?.start != null) request()
    else if (idle) {
      // Reserve full frame rate for interactions. Sleep between ambient frames.
      const delay = Math.max(0, Math.ceil(1000 / idle.fps - (performance.now() - started)))
      idleTimer = window.setTimeout(request, delay)
    }
  }
  function request() {
    if (idleTimer) {
      window.clearTimeout(idleTimer)
      idleTimer = 0
    }
    if (!signal.aborted && inView && !frame && !document.hidden && W && H) frame = requestAnimationFrame(tick)
  }
  function stopFrames() {
    window.clearTimeout(idleTimer)
    cancelAnimationFrame(frame)
    idleTimer = frame = 0
    atmosphere.stop()
  }
  listen(document, 'visibilitychange', () => {
    if (document.hidden) stopFrames()
    else request()
  })
  listen(motion, 'change', () => {
    if (mode === 'options') options()
    request()
  })
  function sync() {
    updateNav()
    const historyState = host.historyState()
    $('.rl-og-history').hidden =
      !edits.length && !redos.length && !historyState.canUndo && !historyState.canRedo
    for (const [id, value] of Object.entries({
      orbit: !hand,
      hand,
      hierarchy: st.hierarchy,
      formal: st.formal,
      links: st.links,
      mentions: st.mentions,
    })) {
      button(id).setAttribute('aria-pressed', String(value))
    }
    $('.rl-og-stats').textContent = shown.length + ' 个节点 · ' + edges.length + ' 条连线'
    root.dataset.nodeCount = String(shown.length)
    root.dataset.edgeCount = String(edges.length)
    root.dataset.scope = viewKey()
    button('undo').disabled = !edits.length && !historyState.canUndo
    button('redo').disabled = !redos.length && !historyState.canRedo
    const pathBar = $('.rl-og-route')
    if (!route && pathStart == null && pathBar.contains(document.activeElement)) root.focus({ preventScroll: true })
    pathBar.hidden = !route && pathStart == null
    $('.rl-og-route span').textContent = route
      ? route.map((i) => nodes[i].name).join('  ·  ')
      : pathStart != null
        ? '从「' + nodes[pathStart].name + '」出发，选择终点'
        : ''
  }
  function resize() {
    const w = cv.clientWidth, h = cv.clientHeight, dpr = clamp(window.devicePixelRatio, 1.5, 2)
    // The first ResizeObserver notification also fires for an unchanged canvas.
    if (W === w && H === h && D === dpr) return
    if (!pop.hidden && pop.style.left && W !== w) pop.removeAttribute('style')
    const initialSize = !W || !H
    W = w
    H = h
    if (W < 1 || H < 1) {
      stopFrames()
      return
    }
    D = dpr
    cv.width = Math.round(W * D)
    cv.height = Math.round(H * D)
    if (initialSize && flight?.intro) arrange(true, flight.ms, true)
    else if (pose.length && !gesture) arrange(false)
    request()
  }

  let saveTimer,
    noticeTimer,
    searchIndex = 0,
    searchItems = [],
    lastFocus = null
  const copy = (o) => JSON.parse(JSON.stringify(o))
  function save() {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(persist, 140)
  }

  function persist() {
    clearTimeout(saveTimer)
    saveTimer = null
    if (!route) remember()
    host.save(saveOrbit(nodes, st))
  }
  function notify(text) {
    clearTimeout(noticeTimer)
    $('.rl-og-notice').textContent = text
    $('.rl-og-notice').hidden = false
    noticeTimer = setTimeout(() => ($('.rl-og-notice').hidden = true), 1600)
  }
  function snapshot(key = viewKey()) {
    const offsets = key === viewKey() ? st.offsets : st.views[key]?.offsets || {}
    return copy({ key, offsets })
  }
  function record(prev) {
    edits.push(prev)
    if (edits.length > 50) edits.shift()
    redos.length = 0
    sync()
    save()
  }
  function history(back) {
    const src = back ? edits : redos
    if (!src.length) {
      void host.history(back)
      return
    }
    if (route) restoreRoute()
    const { offsets, key } = src.pop()
    ;(back ? redos : edits).push(snapshot(key))
    if (key === viewKey()) st.offsets = offsets
    else if (st.views[key]) st.views[key].offsets = offsets
    clearFocus()
    arrange()
    save()
    notify(back ? '已撤销' : '已重做')
  }
  function close(returnFocus = false) {
    const hadFocus = pop.contains(document.activeElement)
    mode = ''
    pop.hidden = true
    pop.replaceChildren()
    if (returnFocus && lastFocus?.isConnected && !lastFocus.closest('[hidden]')) lastFocus.focus({ preventScroll: true })
    else if (hadFocus) root.focus({ preventScroll: true })
  }
  function clearFocus() {
    restoreRoute()
    close()
    selected = hover = route = pathStart = flow = coast = null
    $('.rl-og-notice').hidden = true
    sync()
    request()
  }
  function camera(to, ms = 330, arc = 0) {
    coast = null
    const end = { ...st.cam, ...to }
    if (!moving() || !ms) {
      st.cam = end
      camTween = null
      save()
    } else camTween = { from: { ...st.cam }, to: end, ms, arc, start: performance.now() }
    request()
  }
  function zoom(k, anchor = centerView(), start = st.cam, pan = [0, 0]) {
    camTween = coast = null
    k = clamp(k, 0.24, 12)
    const [cx, cy] = centerView(),
      ratio = k / start.k
    st.cam = {
      ...start,
      k,
      x: start.x * ratio + ((anchor[0] - cx) * (1 - ratio) + pan[0]) / W,
      y: start.y * ratio + ((anchor[1] - cy) * (1 - ratio) + pan[1]) / H,
    }
    save()
    request()
  }
  function fit() {
    if (!shown.length) return
    // Fit the complete layout, even during entry. Never save idle drift in the camera.
    const [sx, sy] = axisScale()
    let l = Infinity, r = -Infinity, t = Infinity, b = -Infinity
    for (const id of shown) {
      const [u, v, z] = rotate(goal[id])
      const f = perspective(z)
      const x = u * sx * f, y = v * sy * f
      l = Math.min(l, x)
      r = Math.max(r, x)
      t = Math.min(t, y)
      b = Math.max(b, y)
    }
    const k = clamp(Math.min((W - 104) / Math.max(1, r - l), (H - 179) / Math.max(1, b - t)), 0.32, 1.65)
    camera({ k, x: (-k * (l + r)) / 2 / W, y: (-k * (b + t)) / 2 / H - 0.02 })
  }
  function home(ms = 400, arc = 0) {
    coast = null
    const cam = cleanCam()
    st.cam.yaw %= tau
    if (Math.abs(st.cam.yaw) > pi) st.cam.yaw -= Math.sign(st.cam.yaw) * tau
    camera(cam, ms, arc)
  }

  function filter(id) {
    if (st[id] && ['hierarchy', 'formal', 'links', 'mentions'].filter((k) => st[k]).length === 1) {
      notify('请至少保留一种连线')
      return
    }
    clearFocus()
    st[id] = !st[id]
    arrange()
    save()
  }
  const esc = (t) =>
    String(t).replace(
      /[&<>"']/g,
      (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[s],
    )
  const act = (cmd, text, svg = '', id = '', extra = '') =>
    '<button class="rl-og-act" data-do="' +
    cmd +
    '" data-id="' +
    id +
    '">' +
    (svg ? icon(svg) : '') +
    text +
    extra +
    '</button>'
  const action = (cmd, text, id = '', cls = '') =>
    '<button class="' +
    (cls ? 'rl-og-' + cls : '') +
    '" data-do="' +
    cmd +
    '" data-id="' +
    id +
    '">' +
    text +
    '</button>'
  const rule = '<div class="rl-og-rule"></div>'
  function panel(kind, title, body, style = '', anchor = null) {
    if (pop.hidden) lastFocus = document.activeElement
    else if (pop.contains(document.activeElement)) root.focus({ preventScroll: true })
    pop.className = 'rl-og-pop ' + style.replace(/\S+/g, (s) => 'rl-og-' + s)
    pop.removeAttribute('style')
    pop.hidden = false
    mode = kind
    pop.setAttribute('aria-labelledby', prefix + 'title')
    pop.innerHTML =
      '<div class="rl-og-row rl-og-spread"><h2 id="' +
      prefix +
      'title">' +
      esc(title) +
      '</h2><button class="rl-og-ico rl-og-close" aria-labelledby="' +
      nameId('关闭') +
      '" data-do="close">' +
      icon('close') +
      '</button></div>' +
      body
    if (anchor) {
      const w = pop.offsetWidth,
        h = pop.offsetHeight
      const tx = anchor.x > W / 2 ? anchor.x - 35 - w : anchor.x + 35
      const ty = anchor.y + sky.offsetTop - 40
      pop.style.left = clamp(tx, 9, W - w - 9) + 'px'
      pop.style.top = clamp(ty, 8, root.offsetHeight - h - 8) + 'px'
    }
  }
  const formGroups = [
    [10, 11, 12, 0],
    [7, 13, 14, 0],
  ]
  function currentGroup() {
    // The original faceted model belongs to both geometry families.
    if (st.form === 0 && Number.isInteger(st.compareGroup) && formGroups[st.compareGroup])
      return st.compareGroup
    return formGroups.findIndex((forms) => forms.includes(st.form))
  }
  function studio(group = currentGroup()) {
    const tabs =
      '<div class="rl-og-row rl-og-study-tabs">' +
      ['晶面骨架', '棱线骨架']
        .map(
          (name, i) =>
            '<button data-do="group" data-id="' +
            i +
            '" aria-pressed="' +
            (group === i) +
            '">' +
            name +
            '</button>',
        )
        .join('') +
      '</div>'
    const cards = formGroups[group]
      .map((i) => {
        const { name, note } = facets.styles[i]
        return (
          '<button data-do="form" data-id="' +
          i +
          '" aria-pressed="' +
          (i === st.form) +
          '"><canvas width="440" height="440" aria-hidden="true"></canvas><strong>' +
          name +
          '</strong><small>' +
          note +
          '</small></button>'
        )
      })
      .join('')
    panel(
      'styles',
      '节点材质',
      tabs +
        '<div class="rl-og-models">' +
        cards +
        '</div><div class="rl-og-row rl-og-studio-foot"><small>同一视角下按 V 切换材质</small></div>',
      'center studio',
    )
    refreshStudio()
    previewMotion(false)
  }
  function previewMotion(grades) {
    // Rotate in place once so the depth can be judged without moving the graph.
    for (const button of pop.querySelectorAll(grades ? '.rl-og-grades button' : '.rl-og-models button')) {
      const canvas = button.querySelector('canvas'),
        style = grades ? st.form : Number(button.dataset.id)
      let angle = 0,
        raf = 0
      function turn(to) {
        cancelAnimationFrame(raf)
        if (!moving()) return
        const start = performance.now(),
          from = angle
        function frame(time) {
          if (signal.aborted || !canvas.isConnected || !moving()) return
          const u = unit((time - start) / 390)
          angle = mix(from, to, smooth(u))
          facets.preview(canvas, grades ? Number(button.dataset.id) - 1 : null, style, angle)
          if (u < 1) raf = requestAnimationFrame(frame)
        }
        raf = requestAnimationFrame(frame)
      }
      button.onpointerenter = (e) => {
        if (e.pointerType === 'mouse') turn(style === 2 ? 31 : 24)
      }
      button.onpointerleave = () => {
        if (angle || raf) turn(0)
      }
    }
  }
  function refreshStudio() {
    for (const canvas of pop.querySelectorAll('.rl-og-models canvas'))
      facets.preview(canvas, null, Number(canvas.parentNode.dataset.id))
  }
  function changeForm(id) {
    if (id === 0)
      st.compareGroup =
        mode === 'styles'
          ? Number(pop.querySelector('.rl-og-study-tabs [aria-pressed=true]').dataset.id)
          : currentGroup()
    if (mode === 'styles') close(true)
    st.form = id
    updateNav()
    save()
    request()
    $('.rl-og-live').textContent = '节点材质 · ' + facets.styles[id].name
  }
  function options() {
    const choices = (label, current, buttons, prefix = '') =>
      '<div class="rl-og-row rl-og-line rl-og-spread"><span>' + label +
      '</span><div class="rl-og-row rl-og-terrain-options" role="group" aria-labelledby="' +
      nameId(label) + '">' +
      buttons.map(([id, title]) =>
        '<button data-do="' + prefix + id + '" aria-pressed="' + (current === id) + '">' + title + '</button>',
      ).join('') +
      '</div></div>'
    const items = [
      ['names', '智能显示节点名称'],
      ['details', '关系名称'],
      ['terrain', '等高线背景'],
      ['animate', '交互动效'],
    ]
    panel(
      'options',
      '显示设置',
      rule +
        '<div class="rl-og-row rl-og-spread rl-og-line"><span>外观</span><div class="rl-og-row">' +
        [
          ['auto', '自动'],
          ['light', '浅色'],
          ['dark', '深色'],
        ]
          .map(
            ([id, name]) =>
              '<button data-do="' + id + '" aria-pressed="' + (st.theme === id) + '">' + name + '</button>',
          )
          .join('') +
        '</div></div>' +
        rule +
        act('styles', '节点材质', 'orbit', '', '<small>' + facets.styles[st.form].name + '</small>') +
        '<label class="rl-og-transmission"><span>节点透明度</span><input aria-labelledby="' +
        nameId('节点透明度') +
        '" type="range" step="1" min="0" max="50" value="' +
        st.transparency +
        '"><output>' +
        st.transparency +
        '%</output></label>' +
        items
          .map(
            ([id, name]) =>
              '<button class="rl-og-act" role="switch" aria-checked="' +
              st[id] +
              '" data-do="' +
              id +
              '">' +
              name +
              '<i class="rl-og-switch"></i></button>',
          )
          .join('') +
        (!animationsEnabled()
          ? '<p>' + (motion.matches ? '系统已开启“减少动态”' : '交互动效已关闭') + '，图谱和等高线保持静止。</p>'
          : choices('图谱动效', st.graphMotion, [
              ['still', '静止'],
              ['gentle', '轻柔'],
              ['active', '活跃'],
            ], 'motion-') +
            (moving() && !idleMotion(st.graphMotion, shown.length, edges.length)
              ? '<p>当前图谱较大，仅在交互时播放动效。</p>' : '')) +
        (animationsEnabled() && st.terrain
          ? choices('等高线流动', st.isolines, [
              ['still', '静止'],
              ['interact', '随交互'],
              ['always', '持续'],
            ])
          : '') +
        rule +
        act('grades', '层级色阶与造型', 'network') +
        (moving() ? act('replay', '重播入场动效', 'orbit') : '') +
        act('restoreLayout', '还原所有节点位置', 'home') +
        act('help', '操作指南', 'help'),
      'options',
    )
    const control = $('.rl-og-transmission input')
    control.oninput = () => {
      st.transparency = control.valueAsNumber
      $('.rl-og-transmission output').textContent = st.transparency + '%'
      control.setAttribute('aria-valuetext', st.transparency + '%')
      save()
      request()
    }
  }
  function tierGuide() {
    const data = facets.styles[st.form].tiers
    const title = '琉璃色阶'
    panel(
      'grades',
      title,
      '<div class="rl-og-grades">' +
        data
          .map(
            (name, t) =>
              '<button ' +
              (t >= maxDepth ||
              (branchMode() &&
                (t + 1 <= nodes[st.branch].level || t + 1 > nodes[st.branch].level + heights[st.branch]))
                ? 'disabled '
                : '') +
              'style="' +
              facets.swatch(t) +
              '" data-do="jumpLevel" data-id="' +
              (t + 1) +
              '" >' +
              '<span>0' +
              (t + 1) +
              '</span><canvas width="316" height="316" aria-hidden="true"></canvas>' +
              '<strong>' +
              facets.dyeName(t) +
              '</strong><small>第 ' +
              (t + 1) +
              ' 级 · ' +
              name +
              '</small></button>',
          )
          .join('') +
        '</div><p>颜色和造型对应原始大纲级别。选择可用色阶，将在当前位置展开到该级。' +
        (maxDepth > 8 ? '第九级起沿用第八级的造型与颜色。' : '') +
        '</p>',
      'center gem-guide',
    )
    pop.querySelectorAll('canvas').forEach((canvas, t) => facets.preview(canvas, t))
    previewMotion(true)
  }
  function help() {
    const rows = [
      ['移动并固定节点', '拖动节点或名称'],
      ['旋转视角', '拖动空白处'],
      ['平移画布', '空格 + 拖动 / 双指'],
      ['缩放', '滚轮 / 双指捏合'],
      ['查看关系', '单击节点或连线'],
      ['进入分支', '双击有下级的节点'],
      ['相对展开层数', '各分支独立记忆'],
      ['上一级 / 退出', 'Esc / 退出聚焦'],
      ['查找最短路径', 'Shift + 单击两点'],
      ['层级色阶', 'L'],
      ['切换节点材质', 'V'],
      ['搜索 / 关闭', '/  ·  Esc'],
      ['旋转 / 缩放 / 复位', '方向键  ·  − +  ·  0'],
      ['撤销 / 重做', 'Ctrl Z  ·  Ctrl Y'],
    ]
    panel(
      'help',
      '操作指南',
      rule +
        rows
          .map(
            ([k, v]) =>
              '<div class="rl-og-row rl-og-spread rl-og-line"><span>' +
              k +
              '</span><span>' +
              v +
              '</span></div>',
          )
          .join('') +
        rule +
        '<p>细线连接上下级，实线、虚线和点线表示不同来源。名称旁的 + 数字为收起的后代数，「外」表示分支外的关联条目。点击汇总线查看真实关系。手动关系可编辑，双链与设定文本提及只供查看。</p>',
      'center',
    )
  }
  function search() {
    panel(
      'search',
      pathStart == null ? '搜索设定' : '选择路径终点',
      '<input type="search" aria-labelledby="' +
        nameId('查找名称或类型') +
        '" autocomplete="off" placeholder="输入名称或类型"><div class="rl-og-results"></div>',
      'find',
    )
    const input = $('.rl-og-pop input')
    function list() {
      const q = input.value.trim().toLowerCase()
      searchItems = nodes
        .filter((n) => n.id !== pathStart && (n.name + n.type + n.desc).toLowerCase().includes(q))
        .slice(0, 8)
      searchIndex = 0
      $('.rl-og-results').innerHTML =
        searchItems
          .map((n) =>
            act(
              'result',
              esc(n.name),
              '',
              n.id,
              '<small>' + (n.parent >= 0 ? esc(nodes[n.parent].name) + ' · ' : '') + esc(n.type) + '</small>',
            ),
          )
          .join('') || '<p>没有匹配的设定</p>'
      highlight()
    }
    function highlight() {
      $('.rl-og-results')
        .querySelectorAll('button')
        .forEach((el, i) => el.classList.toggle('rl-og-hit', searchIndex === i))
    }
    input.oninput = list
    input.onkeydown = (e) => {
      if (e.isComposing || !searchItems.length) return
      if (['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) {
        e.preventDefault()
        e.stopPropagation()
        if (e.key === 'Enter') {
          choose(searchItems[searchIndex].id)
          return
        }
        searchIndex =
          (searchIndex + (e.key === 'ArrowDown' ? 1 : -1) + searchItems.length) % searchItems.length
        highlight()
      }
    }
    list()
    input.focus()
  }
  function choose(id) {
    close()
    if (pathStart != null) endAt(id)
    else focusOn(id)
  }
  function inspect(id, anchor, menu = false) {
    const n = nodes[id],
      relations = activeEdges().filter((e) => adjacent(e, id))
    selected = { node: id }
    hover = null
    request()
    if (!n.external) report(id)
    const caption =
      '<div class="rl-og-caption">' +
      esc(n.type) +
      ' · 第 ' +
      n.level +
      ' 级 · ' +
      facets.dyeName(family[id]) +
      ' · ' +
      facets.styles[st.form].tiers[family[id]] +
      ' · ' +
      new Set(relations.map((e) => other(e, id))).size +
      ' 个相邻节点</div>'
    const info =
      caption +
      '<p>' +
      parents[id].map((i) => esc(nodes[i].name)).join(' / ') +
      '</p><p>' +
      esc(n.desc) +
      '</p>'
    const reset = st.offsets[id] ? act('release', '还原节点位置', 'home', id) : ''
    panel(
      'node',
      n.name,
      (menu ? '' : info) +
        rule +
        (n.children.length ? act('focus', '进入分支', 'target', id) : '') +
        act('neighbors', '查看直接关系', 'network', id) +
        act('path', '查找两点路径', 'path', id) +
        act('open', n.external ? '打开来源' : '在节点大纲中定位', 'back', id) +
        (n.external ? '' : act('add', '管理与新建关系', 'plus', id)) +
        reset,
      '',
      anchor,
    )
  }
  function neighbors(id, start = 0) {
    const all = activeEdges()
    const es = all.filter(
      (e) =>
        adjacent(e, id) && (!e.tree || !all.some((r) => !r.tree && adjacent(r, e.a) && adjacent(r, e.b))),
    )
    const body = es
      .slice(start, start + 7)
      .map((e) =>
        act(
          'line',
          esc(nodes[other(e, id)].name),
          '',
          e.id,
          '<small>' + esc(e.tree ? '大纲' : e.name || (e.ref ? '双链' : '提及')) + '</small>',
        ),
      )
      .join('')
    panel(
      'neighbors',
      nodes[id].name + ' · 直接关系',
      rule +
        (body || '<p>当前图层没有直接关系</p>') +
        '<div class="rl-og-row rl-og-actions">' +
        (start ? action('prev', '上一页', id) : '') +
        (start + 7 < es.length ? action('next', '下一页', id) : '') +
        (nodes[id].external ? '' : action('add', '新建关系', id, 'primary')) +
        '</div>',
    )
    pop.dataset.start = start
  }
  function inspectEdge(id, anchor, start = 0, at = 0.5) {
    const bundle = edges.find((e) => e.group.some((v) => v.id === id))
    selected = { edge: id }
    hover = null
    sendFlow(null, id, at)
    request()
    if (bundle && (bundle.aggregate || bundle.group.length > 1)) {
      const a = nodes[bundle.a].name,
        b = nodes[bundle.b].name
      const list = bundle.group
        .slice(start, start + 6)
        .map((e) =>
          act(
            'one',
            esc(e.name || (e.ref ? '双链引用' : '文字提及')),
            '',
            e.id,
            '<small>' + esc(nodes[e.a].name) + ' · ' + esc(nodes[e.b].name) + '　›</small>',
          ),
        )
        .join('')
      panel(
        'bundle',
        a + ' 与 ' + b,
        rule +
          (bundle.aggregate ? '<p>汇总下级关系 · 点击查看原始条目</p>' : '') +
          list +
          '<div class="rl-og-row rl-og-actions">' +
          (start ? action('earlier', '上一页', id) : '') +
          (start + 6 < bundle.group.length ? action('later', '下一页', id) : '') +
          '</div>',
        '',
        anchor,
      )
      pop.dataset.start = start
      return
    }
    inspectRecord(id, anchor)
  }
  function inspectRecord(id, anchor) {
    const e = activeEdges().find((v) => v.id === id)
    if (!e) return
    selected = { edge: id }
    hover = null
    request()
    const a = esc(nodes[e.a].name),
      b = esc(nodes[e.b].name)
    const values = [
      e.tree ? '大纲层级' : '',
      e.name ? '设定关系' : '',
      e.ref ? '双链引用' : '',
      e.quote ? '文字提及' : '',
    ].filter(Boolean)
    const label = esc(e.tree ? '下级' : e.name || (e.ref ? '引用' : '提及'))
    const verb = ' · '
    const content =
      '<div class="rl-og-caption">' +
      values.join(' · ') +
      '</div>' +
      rule +
      '<p>' +
      a +
      verb +
      '<strong>' +
      label +
      '</strong>' +
      verb +
      b +
      '</p>' +
      (e.ref ? '<p>' + esc(e.ref) + '</p>' : '') +
      (e.quote ? '<p>“' + esc(e.quote) + '”</p>' : '') +
      (e.reverse ? '<p>反向名称　' + esc(e.reverse) + '</p>' : '') +
      (e.description ? '<p>' + esc(e.description) + '</p>' : '') +
      '<div class="rl-og-row rl-og-actions">' +
      action('inspect', a, e.a) +
      action('inspect', b, e.b) +
      '</div>' +
      (e.relationId
        ? '<div class="rl-og-row rl-og-actions">' +
          action('remove', '解除关系', id, 'danger') +
          action('edit', '编辑关系', id, 'primary') +
          '</div>'
        : '')
    panel('edge', '连线详情', content, '', anchor)
  }

  function editRelation(id) {
    const e = activeEdges().find((v) => v.id === id)
    if (!e?.relationId) return
    panel(
      'edit',
      '编辑关系',
      rule +
        '<form><p>' +
        esc(nodes[e.a].name) +
        ' · ' +
        esc(nodes[e.b].name) +
        '</p>' +
        '<label>关系名称<input name="label" maxlength="12" required></label>' +
        '<label>反向名称<input name="reverseLabel" maxlength="12"></label>' +
        '<label>描述<textarea name="description" maxlength="120" rows="3"></textarea></label>' +
        '<p class="rl-og-warning" role="alert"></p><div class="rl-og-row rl-og-actions"><button type="button" data-do="close">取消</button><button type="submit" class="rl-og-primary">保存关系</button></div></form>',
      'center',
    )
    const form = $('.rl-og-pop form')
    const field = (name) => form.elements.namedItem(name)
    field('label').value = e.name
    field('reverseLabel').value = e.reverse ?? ''
    field('description').value = e.description ?? ''
    field('label').select()
    form.onsubmit = (event) => {
      event.preventDefault()
      commit(e, {
        label: field('label').value.trim(),
        reverseLabel: field('reverseLabel').value.trim(),
        description: field('description').value.trim(),
      })
    }
  }
  let pending = false
  async function commit(e, patch) {
    if (!e?.relationId || pending) return
    pending = true
    try {
      const ok = await host.commit(e.relationId, patch)
      if (signal.aborted) return
      if (ok) clearFocus()
      else notify('操作未生效，请检查重复关系或只读状态')
    } catch (error) {
      if (!signal.aborted) notify(error?.message || '关系未保存')
    } finally {
      pending = false
    }
  }
  function confirmRemoval(id) {
    const e = activeEdges().find((v) => v.id === id)
    if (!e?.relationId) return
    panel(
      'confirm',
      '解除这条关系？',
      '<p>' +
        esc(nodes[e.a].name) +
        ' · ' +
        esc(e.name) +
        ' · ' +
        esc(nodes[e.b].name) +
        '</p>' +
        '<p>保留双链引用和其他关系，可撤销。</p><div class="rl-og-row rl-og-actions">' +
        action('close', '取消') +
        action('delete', '确认解除', id, 'danger') +
        '</div>',
      'center',
    )
  }
  function openNode(id) {
    const n = nodes[id]
    clearFocus()
    host.open(n)
  }
  function newRelation(id) {
    const n = nodes[id]
    if (n.external) return
    clearFocus()
    host.add(n)
  }

  function mutate(op, msg) {
    const prev = snapshot()
    op()
    record(prev)
    clearFocus()
    arrange()
    notify(msg)
  }
  function command(cmd, id) {
    const run = {
      styles: () => studio(),
      group: () => studio(id),
      form: () => changeForm(id),
      grades: tierGuide,
      jumpLevel: () => changeDepth(id - (branchMode() ? nodes[st.branch].level : 0)),
      back,
      root: () => enter(null),
      exitBranch: () => enter(null),
      search,
      settings: options,
      help,
      close: () => {
        close(true)
        selected = hover = flow = null
        request()
      },
      inspect: () => inspect(id),
      result: () => choose(id),
      focus: () => focusOn(id),
      path: () => beginPath(id),
      endPath: clearFocus,
      neighbors: () => neighbors(id),
      next: () => neighbors(id, Number(pop.dataset.start) + 7),
      prev: () => neighbors(id, Number(pop.dataset.start) - 7),
      line: () => inspectRecord(id),
      one: () => inspectRecord(id),
      earlier: () => inspectEdge(id, null, Number(pop.dataset.start) - 6),
      later: () => inspectEdge(id, null, Number(pop.dataset.start) + 6),
      open: () => openNode(id),
      add: () => newRelation(id),
      edit: () => editRelation(id),
      remove: () => confirmRemoval(id),
      delete: () => {
        if (mode === 'confirm') return commit(activeEdges().find((v) => v.id === id), null)
      },
      restoreLayout: () => mutate(() => (st.offsets = {}), '已还原节点位置'),
      release: () => mutate(() => delete st.offsets[id], '已还原节点位置'),
      replay: () => {
        clearFocus()
        arrange(true, 1000, true)
      },
      undo: () => history(true),
      redo: () => history(false),
      orbit: () => {
        hand = false
        sync()
      },
      hand: () => {
        hand = true
        sync()
      },
      plus: () => zoom(st.cam.k * 1.22),
      minus: () => zoom(st.cam.k / 1.22),
      actual: () => zoom(1),
      fit,
      home,
    }
    if (['motion-still', 'motion-gentle', 'motion-active'].includes(cmd)) {
      st.graphMotion = cmd.slice(7)
      options()
      button(cmd).focus({ preventScroll: true })
      save()
      request()
      return
    }
    if (['still', 'interact', 'always'].includes(cmd)) {
      st.isolines = cmd
      options()
      save()
      atmosphere.wake()
      return
    }
    if (['auto', 'light', 'dark'].includes(cmd)) {
      st.theme = cmd
      theme()
      updateNav()
      save()
      for (const id of ['auto', 'light', 'dark']) button(id).setAttribute('aria-pressed', String(id === cmd))
      return
    }
    if (['names', 'details', 'animate', 'terrain'].includes(cmd)) {
      st[cmd] = !st[cmd]
      if (cmd === 'animate' || cmd === 'terrain') {
        options()
        atmosphere.wake()
      } else button(cmd).setAttribute('aria-checked', String(st[cmd]))
      save()
      request()
      return
    }
    if (['hierarchy', 'formal', 'links', 'mentions'].includes(cmd)) {
      filter(cmd)
      return
    }
    run[cmd]?.()
  }
  listen(root, 'click', (e) => {
    const el = e.target.closest('[data-do]')
    if (!el) return
    const cmd = el.dataset.do
    flow = coast = null
    if (mode === 'menu' && ['fit', 'home'].includes(cmd)) command('close')
    if (!pop.contains(el) && !el.closest('.rl-og-selection')) {
      if ((cmd === 'settings' && mode === 'options') || mode === cmd) {
        command('close')
        return
      }
      close()
      selected = hover = null
      request()
    }
    command(cmd, Number(el.dataset.id))
  })

  function local(e) {
    const r = cv.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const distance = (a, b) => d2(a.x - b.x, a.y - b.y)
  function pick(pos, touch = false) {
    // Drawn labels sit above the network and can be used as drag handles.
    for (const r of labels)
      if (
        r.node != null &&
        visible.has(r.node) &&
        Math.abs(pos.x - r.x) < r.w / 2 &&
        Math.abs(pos.y - r.y) < r.h / 2
      )
        return { node: r.node }
    let closeNode = null,
      min = Infinity
    for (let i = points.length - 1; i >= 0; i--) {
      const p = points[i]
      if (pose[p.id].alpha < 0.26 || !visible.has(p.id) || (route && !route.includes(p.id))) continue
      const dx = pos.x - p.x, dy = pos.y - p.y, padding = touch ? 22 : 13
      // 先用宽于切面精灵的外框排除远处晶体，仅为附近候选计算投影边界。
      const reach = Math.max(padding, p.r * 2 + 5)
      if (Math.abs(dx) > reach || Math.abs(dy) > reach) continue
      const d = d2(dx, dy), edge = edgeDistance(p, dx, dy)
      if (d < edge) return { node: p.id }
      if (d < Math.max(padding, edge + 5) && d < min) {
        min = d
        closeNode = p.id
      }
    }
    if (closeNode != null) return { node: closeNode }
    for (const r of labels) {
      if (Math.abs(pos.x - r.x) < r.w / 2 + 2 && Math.abs(pos.y - r.y) < r.h / 2 + 2)
        return r.node == null ? { edge: r.edge, t: r.t } : { node: r.node }
    }
    let hit = null
    min = touch ? 10 : 5
    for (const line of lines) {
      const { e } = line
      if (e.to === 0 || e.opacity <= 0.3 || (route && !onPath(e))) continue
      const match = line.hit(pos, min)
      if (match) {
        hit = { edge: e.id, t: match.t }
        min = match.distance
      }
    }
    return hit
  }
  let space = false,
    prevTap = null
  function tap(hit, pos, e) {
    if (hit?.node != null) {
      const id = hit.node,
        now = performance.now()
      if (pathStart != null) {
        endAt(id)
        prevTap = null
        return
      }
      if (e.shiftKey && !space && !route) {
        beginPath(id)
        prevTap = null
        return
      }
      if (prevTap?.id === id && now - prevTap.time < 380 && distance(prevTap, pos) < 12) {
        focusOn(id)
        prevTap = null
        return
      }
      prevTap = { ...pos, time: now, id }
      if (route) {
        restoreRoute()
        clearFocus()
        return
      }
      selected = { node: id }
      hover = null
      if (!nodes[id].external) report(id)
      sync()
      sendFlow(id)
      request()
    } else if (hit?.edge != null) {
      inspectEdge(hit.edge, pos, 0, hit.t)
      prevTap = null
    } else {
      clearFocus()
      prevTap = null
    }
  }
  function pinching() {
    const [p, q] = pointers.values()
    return { center: [(p.x + q.x) / 2, (p.y + q.y) / 2], distance: Math.max(distance(p, q), 1) }
  }
  function cancelDrag() {
    if (gesture?.kind === 'node' && (gesture.moved || gesture.suspended)) {
      st.offsets = gesture.prev.offsets
      arrange(true, 260)
    }
    pull = coast = null
    gesture = null
    hover = null
    cv.style.cursor = 'grab'
    request()
  }
  listen(cv, 'pointerdown', (e) => {
    if (e.button > 2) return
    root.focus({ preventScroll: true })
    const pos = local(e)
    pointers.set(e.pointerId, pos)
    cv.setPointerCapture(e.pointerId)
    if (mode) {
      close()
      selected = null
      request()
    }
    hover = null
    camTween = coast = flow = null
    if (pointers.size > 1) {
      cancelDrag()
      gesture = { kind: 'pinch', ...pinching(), cam: { ...st.cam } }
      return
    }
    let hit = pick(pos, e.pointerType !== 'mouse')
    // A moving node may slip past the pointer between two frames. Accept a recent hit.
    let captured = null
    if (flight && hit?.node == null && e.button === 0 && !space) {
      let best = Infinity
      for (const sample of recent)
        for (const p of sample.points) {
          const gap = distance(pos, p)
          if (pose[p.id]?.alpha >= 0.26 && visible.has(p.id) && gap < p.r + 4 && gap < best && distance(p, project(p.id)) < 88) {
            hit = { node: p.id }
            best = gap
            captured = p
          }
        }
    }
    const id = hit?.node
    const kind =
      e.button === 2 ? 'menu' : e.button === 1 || space ? 'pan' : id != null ? 'node' : hand ? 'pan' : 'orbit'
    gesture = {
      kind,
      id,
      hit,
      start: pos,
      last: e.timeStamp,
      dx: 0,
      dy: 0,
      vx: 0,
      vy: 0,
      cam: { ...st.cam },
      prev: snapshot(),
      moved: false,
    }
    if (kind === 'node') {
      // Keep the grabbed point under the pointer even if the user starts a
      // drag before hover settling has finished. A click alone never moves it.
      const rendered = captured ?? points.find((p) => p.id === id)
      gesture.shiftX = rendered ? rendered.x - rendered.anchorX : 0
      gesture.shiftY = rendered ? rendered.y - rendered.anchorY : 0
      gesture.initial = (captured?.world || place(id)).slice()
      gesture.origin = goal[id].slice()
      gesture.f = captured?.f || project(id).f
      if (flight) {
        gesture.suspended = true
        flight.held = id
        current[id] = goal[id] = gesture.initial.slice()
        request()
      }
      if (pull?.near.has(id)) pull.near.delete(id)
    }
    cv.style.cursor = kind === 'node' ? 'move' : 'grabbing'
  })
  listen(cv, 'pointermove', (e) => {
    const pos = local(e)
    if (!pointers.has(e.pointerId)) {
      if (!gesture && e.pointerType === 'mouse' && !mode) {
        const target = pick(pos)
        if (target?.node !== hover?.node || target?.edge !== hover?.edge) {
          hover = target
          request()
        }
        cv.style.cursor = space
          ? 'grab'
          : target?.node != null
            ? 'move'
            : target?.edge != null
              ? 'pointer'
              : 'grab'
      }
      return
    }
    pointers.set(e.pointerId, pos)
    const a = gesture
    if (!a) return
    if (a.kind === 'pinch') {
      if (pointers.size < 2) return
      const now = pinching()
      zoom(
        (a.cam.k * now.distance) / a.distance,
        a.center,
        a.cam,
        now.center.map((x, i) => x - a.center[i]),
      )
      return
    }
    if (a.kind === 'menu') return
    const dx = pos.x - a.start.x,
      dy = pos.y - a.start.y
    if (!a.moved && d2(dx, dy) < (e.pointerType === 'touch' ? 6 : 3)) return
    a.moved = true
    selected = null
    const cam = st.cam
    if (a.kind === 'node') {
      const [sx, sy] = axisScale()
      const step = inverse((dx + a.shiftX) / (a.f * sx * cam.k), (dy + a.shiftY) / (a.f * sy * cam.k), 0)
      // Capture only the selected body, letting any other nodes finish their transition.
      const old = a.prev.offsets[a.id] || [0, 0, 0]
      const dragged = step.map((v, j) => a.initial[j] + v)
      st.offsets[a.id] = dragged.map((v, j) => old[j] + v - a.origin[j])
      current[a.id] = goal[a.id] = dragged
      tug(a, step)
    } else if (a.kind === 'pan') {
      cam.x = a.cam.x + dx / W
      cam.y = a.cam.y + dy / H
    } else {
      const dt = Math.max(8, e.timeStamp - a.last)
      const weight = 1 - Math.exp(-dt / 28)
      a.vx = mix(a.vx, (dx - a.dx) / dt, weight)
      a.vy = mix(a.vy, (dy - a.dy) / dt, weight)
      a.dx = dx
      a.dy = dy
      a.last = e.timeStamp
      cam.yaw = a.cam.yaw + dx * 0.006
      cam.pitch = clamp(a.cam.pitch - dy * 0.006, -1.5, 1.5)
    }
    request()
  })
  function release(e, cancelled) {
    if (!pointers.has(e.pointerId)) return
    pointers.delete(e.pointerId)
    const a = gesture
    if (!a) return
    if (a.kind === 'pinch') {
      if (!pointers.size) {
        gesture = null
        save()
        cv.style.cursor = 'grab'
      }
      return
    }
    if (cancelled) {
      cancelDrag()
      return
    }
    gesture = null
    cv.style.cursor = 'grab'
    hover = null
    if (a.moved) {
      prevTap = null
      if (a.kind === 'node') {
        if (pull) pull.start = performance.now()
        if (!route) record(a.prev)
        $('.rl-og-live').textContent = nodes[a.id].name + '已移位，按 Ctrl Z 撤销'
      } else {
        if (moving() && a.kind === 'orbit' && e.timeStamp - a.last < 85) {
          const k = 0.48 * Math.exp(-(e.timeStamp - a.last) / 52)
          if (d2(a.vx, a.vy) * k > 0.012)
            coast = {
              start: performance.now(),
              yaw: st.cam.yaw,
              pitch: st.cam.pitch,
              dx: 0.26 * Math.tanh((a.vx * k) / 0.26),
              dy: -0.21 * Math.tanh((a.vy * k) / 0.21),
            }
        }
        save()
      }
    } else {
      if (a.suspended) arrange(true, 290)
      if (a.kind !== 'menu' && e.button === 0 && !space) tap(a.hit, a.start, e)
    }
    request()
  }
  cv.onpointerup = (e) => release(e, false)
  cv.onpointercancel = cv.onlostpointercapture = (e) => release(e, true)
  cv.onpointerleave = () => {
    hover = null
    request()
  }
  cv.oncontextmenu = (e) => {
    e.preventDefault()
    const pos = local(e),
      hit = pick(pos)
    if (hit?.node != null) inspect(hit.node, pos, true)
    else if (hit?.edge != null) inspectEdge(hit.edge, pos, 0, hit.t)
    else
      panel(
        'menu',
        '画布',
        rule +
          act('fit', '适应画布', 'fit') +
          act('home', '复位视角', 'home') +
          act('restoreLayout', '还原所有节点位置', 'undo'),
        ' ',
        pos,
      )
  }
  listen(
    cv,
    'wheel',
    (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (gesture) return
      const p = local(e)
      flow = null
      zoom(st.cam.k * Math.exp(-clamp(e.deltaY * (e.deltaMode ? 16 : 1), -180, 180) * 0.00165), [p.x, p.y])
      hover = null
    },
    { passive: false },
  )

  listen(root, 'keydown', (e) => {
    if (!root.isConnected || e.isComposing || e.altKey || (gesture && e.key !== 'Escape')) return
    if (host.blocked() || e.defaultPrevented) return
    // 弹层、寻路、分支和选择先消费 Esc，空闲时再交给外层退出专注。
    if (e.key === 'Escape' && !gesture && !mode && !route && pathStart == null && !branchMode() && !selected) return
    // 原生输入框的组合输入、复制与编辑快捷键归表单自己处理。
    if (!e.ctrlKey && !e.metaKey || ['k','z','y'].includes(e.key.toLowerCase())) e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      if (gesture) {
        pointers.clear()
        cancelDrag()
      } else if (mode) command('close')
      else if (route || pathStart != null) clearFocus()
      else if (branchMode()) back()
      else {
        camTween = null
        clearFocus()
      }
      return
    }
    if (e.target.closest('input,select,textarea')) return
    if ((e.ctrlKey || e.metaKey) && !['z', 'y', 'k'].includes(e.key.toLowerCase())) return
    const key = e.key.toLowerCase()
    if (((e.ctrlKey || e.metaKey) && key === 'k') || key === '/') {
      e.preventDefault()
      search()
      return
    }
    if (key === '?') {
      help()
      return
    }
    if (mode) return
    if ((e.ctrlKey || e.metaKey) && ['z', 'y'].includes(key)) {
      e.preventDefault()
      history(key === 'z' && !e.shiftKey)
      return
    }
    if (key === ' ' && !e.target.closest('button')) {
      e.preventDefault()
      space = true
      return
    }
    const step = 0.25
    switch (key) {
      case 'arrowright':
        camera({ yaw: st.cam.yaw + step }, 130)
        break
      case 'arrowleft':
        camera({ yaw: st.cam.yaw - step }, 130)
        break
      case 'arrowup':
        camera({ pitch: clamp(st.cam.pitch + step, -1.5, 1.5) }, 130)
        break
      case 'arrowdown':
        camera({ pitch: clamp(st.cam.pitch - step, -1.5, 1.5) }, 130)
        break
      case ']':
      case '[': {
        const i =
          (shown.indexOf(selected?.node ?? st.center) + (key === ']' ? 1 : -1) + shown.length) % shown.length
        selected = { node: shown[i] }
        hover = null
        if (!nodes[shown[i]].external) report(shown[i])
        sendFlow(shown[i])
        $('.rl-og-live').textContent = nodes[shown[i]].name
        request()
        break
      }
      case 'enter':
        if (selected?.node == null || e.target.closest('button')) return
        inspect(selected.node)
        $('.rl-og-pop button').focus()
        break
      case 'l':
        tierGuide()
        break
      case 'v': {
        const forms = formGroups[currentGroup()]
        if (!e.repeat) changeForm(forms[(forms.indexOf(st.form) + 1) % forms.length])
        break
      }
      case '0':
        home()
        break
      case 'f':
        fit()
        break
      case '+':
      case '=':
        zoom(st.cam.k * 1.22)
        break
      case '-':
        zoom(st.cam.k / 1.22)
        break
      default:
        return
    }
    e.preventDefault()
  })
  listen(root, 'keyup', (e) => {
    if (e.key === ' ') space = false
  })
  listen(window, 'blur', () => {
    space = false
    pointers.clear()
    cancelDrag()
  })

  function follow(branch, active) {
    following = true
    try {
      if (st.branch !== branch) enter(branch, active)
      else clearFocus()
      // 已折叠的条目高亮最近可见祖先，实际选中 ID 仍在桌面工作台保留。
      const target = parents[active]?.slice().reverse().find(id => visible.has(id))
      if (target != null && target !== st.branch) {
        selected = { node: target }
        sendFlow(target)
      }
      sync()
      request()
    } finally { following = false }
  }

  const view = st.views[viewKey()]
  if (view) {
    st.cam = { ...view.cam }
    st.offsets = copy(view.offsets)
  }
  theme()
  resize()
  arrange(host.intro, 1000, host.intro)
  if (host.active >= 0 && host.active !== st.branch) follow(st.branch, host.active)
  const observer = new window.ResizeObserver(resize)
  observer.observe(sky)
  const visibility = new window.IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting
    if (inView) request()
    else stopFrames()
  })
  visibility.observe(sky)
  const themeObserver = new window.MutationObserver(theme)
  themeObserver.observe(root, { attributes: true, attributeFilter: ['data-panel-theme'] })
  return {
    refreshHistory: sync,
    follow,
    snapshot() {
      if (!route) remember()
      return saveOrbit(nodes, st)
    },
    dispose() {
      if (signal.aborted) return
      pointers.clear()
      const needsSave = saveTimer || coast || camTween
      cancelDrag()
      if (needsSave) persist()
      controller.abort()
      observer.disconnect()
      visibility.disconnect()
      themeObserver.disconnect()
      stopFrames()
      clearTimeout(noticeTimer)
      clearTimeout(saveTimer)
      controls.replaceChildren()
      content.replaceChildren()
    },
  }
}
