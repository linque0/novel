<!-- 极简精工 Three.js 3D 全息悬浮薄晶牌 + 双纤细金属星环：
     - 复用项目 book3d 同源影棚级物理光影管线（RoomEnvironment PMREM + ACESFilmicToneMapping）；
     - 实体倒角光学薄晶玻璃（RoundedBoxGeometry + MeshPhysicalMaterial 薄膜虹彩 iridescence）；
     - 4x 高清印刷级宋体词条悬浮于薄晶牌中央，配背面微距内折射虚影，绝无模糊与红蓝重影；
     - 双道发丝级 3D 拉丝青瓷银 / 古董香槟金金属星环在真 Z-Buffer 中前后交错缓旋；
     - 彻底去除光锥与冗余 HUD，仅保留柔光地面倒影与极少量微尘，支持悬停与拖拽丝滑 3D 环视。 -->
<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

const props = defineProps({
  text: { type: String, default: '' },
  wheelName: { type: String, default: '' },
  badge: { type: String, default: '' },
  glowColor: { type: String, default: '#9fd6e8' },
  compact: { type: Boolean, default: false }
})

const emit = defineEmits(['drag-end-suppress', 'backdrop-click'])

const wrapEl = ref(null)
const canvasEl = ref(null)
const dragging = ref(false)
const webglReady = ref(false)
const cameraZ = ref(0)

let renderer = null
let scene = null
let camera = null
let envTarget = null
let rafId = 0
let resizeObserver = null
let disposed = false

// 场景核心可动画节点与需释放资源池
let rootGroup = null
let plaqueGroup = null
let slabMesh = null
let outerRingGroup = null
let innerRingGroup = null
let dustPoints = null
let faceMesh = null
let echoMesh = null
let floorGlowMesh = null
const disposables = []
const raycaster = new THREE.Raycaster()
const pointerNdc = new THREE.Vector2()

// 物理阻尼交互状态
let targetRx = 0
let targetRy = 0
let currentRx = 0
let currentRy = -0.45
let isHovered = false
let dragStartX = 0
let dragStartY = 0
let dragOriginRx = 0
let dragOriginRy = 0
let dragMoved = false
let startTime = 0

function track(res) {
  if (res) disposables.push(res)
  return res
}

function reducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** 按像素宽度将中文/混合词条均衡折行（最多 3 行），确保印刷级排版美感 */
function wrapLines(ctx, text, maxW) {
  const s = String(text || '').trim()
  if (!s) return ['']
  if (ctx.measureText(s).width <= maxW) return [s]

  // 尝试均分为 2 行（比贪心折行更匀称美观）
  const mid = Math.ceil(s.length / 2)
  const p1 = s.slice(0, mid)
  const p2 = s.slice(mid)
  if (ctx.measureText(p1).width <= maxW && ctx.measureText(p2).width <= maxW) {
    return [p1, p2]
  }

  // 超过 2 行时按字逐行贪心折行（上限 3 行）
  const lines = []
  let cur = ''
  for (const ch of s) {
    if (ctx.measureText(cur + ch).width > maxW && cur) {
      lines.push(cur)
      cur = ch
      if (lines.length === 2) break
    } else {
      cur += ch
    }
  }
  const rest = s.slice(lines.join('').length)
  if (rest) lines.push(rest)
  return lines.slice(0, 3)
}

/** 绘制 4x 超高清透明词条 CanvasTexture（正面锐利纯白字面 / 背面微距内折射虚影） */
function createTypographyTexture({ text, wheelName, badge, glowColor, isEcho = false }) {
  const cw = 1280
  const ch = 740
  const c = document.createElement('canvas')
  c.width = cw
  c.height = ch
  const ctx = c.getContext('2d')
  ctx.clearRect(0, 0, cw, ch)

  const glow = new THREE.Color(glowColor || '#bad6c6')
  const glowCss = `#${glow.getHexString()}`

  // 极细内装饰发丝线与四角微距准星（仅正面绘制）
  if (!isEcho) {
    const pad = 42
    ctx.strokeStyle = 'rgba(235, 245, 248, 0.20)'
    ctx.lineWidth = 1.6
    ctx.strokeRect(pad, pad, cw - pad * 2, ch - pad * 2)

    // 四角细微金属折角高光
    const corner = 24
    ctx.strokeStyle = glowCss
    ctx.globalAlpha = 0.72
    ctx.lineWidth = 2.6
    const drawCorner = (x, y, dx, dy) => {
      ctx.beginPath()
      ctx.moveTo(x + dx * corner, y)
      ctx.lineTo(x, y)
      ctx.lineTo(x, y + dy * corner)
      ctx.stroke()
    }
    drawCorner(pad, pad, 1, 1)
    drawCorner(cw - pad, pad, -1, 1)
    drawCorner(pad, ch - pad, 1, -1)
    drawCorner(cw - pad, ch - pad, -1, -1)
    ctx.globalAlpha = 1

    // 顶部极简眉标：来源轮盘名 + 可选稀有徽标
    const kicker = badge ? `${badge}  ·  ${wheelName || '角色星仪'}` : (wheelName || '角色星仪')
    ctx.font = '500 28px "Microsoft YaHei", "PingFang SC", sans-serif'
    ctx.fillStyle = 'rgba(222, 238, 242, 0.76)'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(kicker, cw / 2, 126)

    // 眉标下方精致短细线
    const lineGrad = ctx.createLinearGradient(cw / 2 - 90, 0, cw / 2 + 90, 0)
    lineGrad.addColorStop(0, 'rgba(255,255,255,0)')
    lineGrad.addColorStop(0.5, glowCss)
    lineGrad.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.strokeStyle = lineGrad
    ctx.globalAlpha = 0.65
    ctx.lineWidth = 1.8
    ctx.beginPath()
    ctx.moveTo(cw / 2 - 90, 168)
    ctx.lineTo(cw / 2 + 90, 168)
    ctx.stroke()
    ctx.globalAlpha = 1
  }

  // 主体思源宋体词条
  const str = String(text || '').trim() || '未命名词条'
  let fontSize = str.length <= 5 ? 116 : str.length <= 9 ? 94 : str.length <= 14 ? 76 : 64
  const fontFamily = '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "Microsoft YaHei", serif'
  ctx.font = `600 ${fontSize}px ${fontFamily}`
  let lines = wrapLines(ctx, str, cw - 190)
  while (lines.length >= 3 && fontSize > 54) {
    fontSize -= 6
    ctx.font = `600 ${fontSize}px ${fontFamily}`
    lines = wrapLines(ctx, str, cw - 190)
  }

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const lineHeight = fontSize * 1.32
  const centerY = isEcho ? ch / 2 + 12 : ch / 2 + 12
  const startY = centerY - ((lines.length - 1) * lineHeight) / 2

  if (isEcho) {
    ctx.fillStyle = glowCss
    ctx.globalAlpha = 0.42
    ctx.shadowColor = glowCss
    ctx.shadowBlur = 24
    lines.forEach((line, idx) => {
      ctx.fillText(line, cw / 2, startY + idx * lineHeight)
    })
  } else {
    // 柔光背衬 + 极锐利纯白主字面
    ctx.shadowColor = glowCss
    ctx.shadowBlur = 26
    ctx.fillStyle = '#ffffff'
    lines.forEach((line, idx) => {
      ctx.fillText(line, cw / 2, startY + idx * lineHeight)
    })
    ctx.shadowBlur = 0
    ctx.fillStyle = '#f8fdff'
    lines.forEach((line, idx) => {
      ctx.fillText(line, cw / 2, startY + idx * lineHeight)
    })
  }

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 4
  tex.needsUpdate = true
  return tex
}

/** 柔和圆形径向贴图（用于地面倒影光晕与极细微尘点） */
function createRadialSpriteTexture(innerColor, midColor) {
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 128
  const ctx = c.getContext('2d')
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  g.addColorStop(0, innerColor)
  g.addColorStop(0.35, midColor)
  g.addColorStop(1, 'rgba(0, 0, 0, 0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 128, 128)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function rebuildTypography() {
  if (!faceMesh || !echoMesh) return
  const oldFace = faceMesh.material.map
  const oldEcho = echoMesh.material.map
  const nextFace = createTypographyTexture({
    text: props.text,
    wheelName: props.wheelName,
    badge: props.badge,
    glowColor: props.glowColor,
    isEcho: false
  })
  const nextEcho = createTypographyTexture({
    text: props.text,
    wheelName: props.wheelName,
    badge: props.badge,
    glowColor: props.glowColor,
    isEcho: true
  })
  faceMesh.material.map = nextFace
  faceMesh.material.needsUpdate = true
  echoMesh.material.map = nextEcho
  echoMesh.material.needsUpdate = true
  oldFace?.dispose?.()
  oldEcho?.dispose?.()
}

function initScene() {
  const canvas = canvasEl.value
  const wrap = wrapEl.value
  if (!canvas || !wrap) return

  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance'
    })
  } catch {
    webglReady.value = false
    return
  }

  renderer.setClearColor(0x000000, 0)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.06

  scene = new THREE.Scene()
  camera = new THREE.PerspectiveCamera(32, 1, 0.1, 40)
  camera.position.set(0, 0.18, props.compact ? 6.8 : 5.9)
  camera.lookAt(0, -0.04, 0)

  // 同源 book3d 的 RoomEnvironment 影棚环境光，赋予金属细环与光学水晶真实的镜面反射
  const room = new RoomEnvironment()
  const pmrem = new THREE.PMREMGenerator(renderer)
  envTarget = pmrem.fromScene(room, 0.04)
  scene.environment = envTarget.texture
  scene.environmentIntensity = 0.72
  room.dispose()
  pmrem.dispose()

  const accent = new THREE.Color(props.glowColor || '#9fd6e8')

  // 三点式精工影棚布光
  scene.add(new THREE.HemisphereLight('#eef7ff', '#1c182c', 0.65))
  const keyLight = new THREE.DirectionalLight('#f4f9ff', 2.2)
  keyLight.position.set(-3.2, 4.4, 5.2)
  scene.add(keyLight)

  const fillLight = new THREE.DirectionalLight(accent, 1.35)
  fillLight.position.set(3.8, -1.2, 3.6)
  scene.add(fillLight)

  const rimLight = new THREE.DirectionalLight('#ffecd0', 1.8)
  rimLight.position.set(0.6, 3.2, -4.4)
  scene.add(rimLight)

  rootGroup = new THREE.Group()
  scene.add(rootGroup)

  /* ---------- 1. 极薄无框 3D 光学薄晶牌 ---------- */
  plaqueGroup = new THREE.Group()
  rootGroup.add(plaqueGroup)

  const slabW = 2.72
  const slabH = 1.58
  const slabD = 0.088
  const slabGeo = track(new RoundedBoxGeometry(slabW, slabH, slabD, 5, 0.036))
  const slabMat = track(
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#13192c'),
      transparent: true,
      opacity: 0.44,
      roughness: 0.075,
      metalness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.055,
      iridescence: 0.85,
      iridescenceIOR: 1.36,
      iridescenceThicknessRange: [160, 440],
      reflectivity: 0.96,
      depthWrite: false
    })
  )
  slabMesh = new THREE.Mesh(slabGeo, slabMat)
  plaqueGroup.add(slabMesh)

  // 极细光学水晶倒角高光棱边线框
  const edgeGeo = track(new THREE.EdgesGeometry(slabGeo, 32))
  const edgeMat = track(
    new THREE.LineBasicMaterial({
      color: accent.clone().lerp(new THREE.Color('#ffffff'), 0.55),
      transparent: true,
      opacity: 0.42
    })
  )
  plaqueGroup.add(new THREE.LineSegments(edgeGeo, edgeMat))

  // 内部微距折射背影（位于水晶深处 z = -0.022）
  const planeGeo = track(new THREE.PlaneGeometry(slabW * 0.96, slabH * 0.96))
  const echoTex = createTypographyTexture({
    text: props.text,
    wheelName: props.wheelName,
    badge: props.badge,
    glowColor: props.glowColor,
    isEcho: true
  })
  const echoMat = track(
    new THREE.MeshBasicMaterial({
      map: echoTex,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide
    })
  )
  echoMesh = new THREE.Mesh(planeGeo, echoMat)
  echoMesh.position.z = -0.026
  plaqueGroup.add(echoMesh)

  // 正面超高清锐利宋体主字面（位于薄晶牌前表面 z = +0.054）
  const faceTex = createTypographyTexture({
    text: props.text,
    wheelName: props.wheelName,
    badge: props.badge,
    glowColor: props.glowColor,
    isEcho: false
  })
  const faceMat = track(
    new THREE.MeshBasicMaterial({
      map: faceTex,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      side: THREE.DoubleSide
    })
  )
  faceMesh = new THREE.Mesh(planeGeo, faceMat)
  faceMesh.position.z = 0.054
  plaqueGroup.add(faceMesh)

  /* ---------- 2. 双道发丝级 3D 实体金属星环（真 Z-Buffer 前后穿行） ---------- */
  // 外环：拉丝青瓷银（#d8e8e2）+ 四方位极细菱晶星点
  outerRingGroup = new THREE.Group()
  outerRingGroup.rotation.set(1.16, -0.26, 0.14)
  rootGroup.add(outerRingGroup)

  const silverMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#dbeae4'),
      metalness: 0.94,
      roughness: 0.2,
      emissive: accent.clone().multiplyScalar(0.18)
    })
  )
  const outerTorus = new THREE.Mesh(track(new THREE.TorusGeometry(1.94, 0.011, 20, 160)), silverMat)
  outerRingGroup.add(outerTorus)

  const gemGeo = track(new THREE.OctahedronGeometry(0.036, 0))
  const gemMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ffffff'),
      metalness: 0.65,
      roughness: 0.12,
      emissive: accent,
      emissiveIntensity: 0.85
    })
  )
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2
    const gem = new THREE.Mesh(gemGeo, gemMat)
    gem.position.set(Math.cos(a) * 1.94, Math.sin(a) * 1.94, 0)
    gem.scale.set(0.85, 1.3, 0.85)
    outerRingGroup.add(gem)
  }

  // 内环：古董香槟金（#e8d1a4）极细星轨环 + 双微星节点
  innerRingGroup = new THREE.Group()
  innerRingGroup.rotation.set(1.26, 0.34, -0.18)
  rootGroup.add(innerRingGroup)

  const goldMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ebd5a7'),
      metalness: 0.96,
      roughness: 0.18,
      emissive: new THREE.Color('#6b5324'),
      emissiveIntensity: 0.28
    })
  )
  const innerTorus = new THREE.Mesh(track(new THREE.TorusGeometry(1.62, 0.0072, 18, 144)), goldMat)
  innerRingGroup.add(innerTorus)

  const beadGeo = track(new THREE.SphereGeometry(0.022, 12, 12))
  for (let k = 0; k < 2; k++) {
    const a = k * Math.PI + 0.5
    const bead = new THREE.Mesh(beadGeo, gemMat)
    bead.position.set(Math.cos(a) * 1.62, Math.sin(a) * 1.62, 0)
    innerRingGroup.add(bead)
  }

  /* ---------- 3. 极克制的空间地面柔光倒影与 36 颗极细慢漂微尘 ---------- */
  const glowSprite = track(
    createRadialSpriteTexture(
      `rgba(${Math.round(accent.r * 255)}, ${Math.round(accent.g * 255)}, ${Math.round(accent.b * 255)}, 0.42)`,
      `rgba(${Math.round(accent.r * 255)}, ${Math.round(accent.g * 255)}, ${Math.round(accent.b * 255)}, 0.10)`
    )
  )
  floorGlowMesh = new THREE.Mesh(
    track(new THREE.PlaneGeometry(3.4, 3.4)),
    track(
      new THREE.MeshBasicMaterial({
        map: glowSprite,
        transparent: true,
        opacity: 0.62,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    )
  )
  floorGlowMesh.rotation.x = -Math.PI / 2
  floorGlowMesh.position.y = -1.28
  scene.add(floorGlowMesh)

  // 36 颗极细慢速漂浮微尘（克制留白，零噪点感）
  const dustCount = 36
  const posArr = new Float32Array(dustCount * 3)
  for (let i = 0; i < dustCount; i++) {
    const ang = Math.random() * Math.PI * 2
    const rad = 0.7 + Math.random() * 1.65
    posArr[i * 3] = Math.cos(ang) * rad
    posArr[i * 3 + 1] = (Math.random() - 0.5) * 2.3
    posArr[i * 3 + 2] = Math.sin(ang) * rad
  }
  const dustGeo = track(new THREE.BufferGeometry())
  dustGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3))
  const dustSprite = track(createRadialSpriteTexture('rgba(255,255,255,0.95)', 'rgba(210,242,252,0.45)'))
  const dustMat = track(
    new THREE.PointsMaterial({
      size: 0.055,
      map: dustSprite,
      color: accent.clone().lerp(new THREE.Color('#ffffff'), 0.65),
      transparent: true,
      opacity: 0.68,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  )
  dustPoints = new THREE.Points(dustGeo, dustMat)
  scene.add(dustPoints)

  webglReady.value = true
  startTime = performance.now()
  handleResize()
  startLoop()
}

function handleResize() {
  if (!renderer || !camera || !wrapEl.value) return
  const rect = wrapEl.value.getBoundingClientRect()
  const w = Math.max(180, Math.floor(rect.width || 360))
  const h = Math.max(180, Math.floor(rect.height || 300))
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  renderer.setPixelRatio(dpr)
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  // 按外星环最大包络（r≈1.98 + ~15% 呼吸留白 → 半宽 2.28 / 半高 2.02）用精确三角函数反推安全景深，
  // 确保抽屉窄窗与大工作台下双星环与薄晶牌始终 100% 完整展示不裁切
  const halfFovRad = THREE.MathUtils.degToRad(camera.fov / 2)
  const tanHalfV = Math.tan(halfFovRad)
  const tanHalfH = tanHalfV * camera.aspect
  const zForW = 2.28 / Math.max(0.1, tanHalfH)
  const zForH = 2.02 / Math.max(0.1, tanHalfV)
  const nextZ = Math.max(5.8, Math.min(20, Math.max(zForW, zForH)))
  camera.position.z = nextZ
  cameraZ.value = Number(nextZ.toFixed(2))
  camera.updateProjectionMatrix()
}

function startLoop() {
  cancelAnimationFrame(rafId)
  const reduce = reducedMotion()

  const tick = (now) => {
    if (disposed || !renderer || !scene || !camera) return
    const elapsed = (now - startTime) / 1000
    // 丝滑入场缓动（0 → 0.78s）
    const introT = reduce ? 1 : Math.min(1, elapsed / 0.78)
    const introEase = 1 - Math.pow(1 - introT, 3)

    // 空闲微悬浮与优雅轻摇；悬停/拖拽时交由鼠标物理阻尼接管
    const idleRx = isHovered || dragging.value || reduce ? 0 : Math.sin(elapsed * 0.75) * 0.06
    const idleRy = isHovered || dragging.value || reduce ? 0 : Math.sin(elapsed * 0.55) * 0.18
    const goalRx = isHovered || dragging.value ? targetRx : idleRx
    const goalRy = isHovered || dragging.value ? targetRy : idleRy

    const damp = dragging.value ? 0.24 : 0.085
    currentRx += (goalRx - currentRx) * damp
    currentRy += (goalRy - currentRy) * damp

    if (rootGroup) {
      rootGroup.rotation.x = currentRx
      rootGroup.rotation.y = currentRy + (1 - introEase) * -0.45
      rootGroup.position.y = reduce ? 0 : Math.sin(elapsed * 1.15) * 0.045
      const sc = 0.86 + 0.14 * introEase
      rootGroup.scale.setScalar(sc)
    }

    // 词条前后景深轻微汇聚定格
    if (faceMesh && echoMesh) {
      faceMesh.position.z = 0.054 + (1 - introEase) * 0.24
      echoMesh.position.z = -0.026 - (1 - introEase) * 0.18
      faceMesh.material.opacity = introEase
    }

    // 双道极细金属星环缓慢交错旋转
    if (outerRingGroup && innerRingGroup && !reduce) {
      outerRingGroup.rotation.z = 0.14 + elapsed * 0.11
      innerRingGroup.rotation.z = -0.18 - elapsed * 0.16
      const ringSc = 0.76 + 0.24 * introEase
      outerRingGroup.scale.setScalar(ringSc)
      innerRingGroup.scale.setScalar(ringSc)
    }

    // 极细慢漂微尘
    if (dustPoints && !reduce) {
      dustPoints.rotation.y = elapsed * 0.045
      const attr = dustPoints.geometry.getAttribute('position')
      for (let i = 0; i < attr.count; i++) {
        let y = attr.getY(i) + 0.0022
        if (y > 1.2) y = -1.2
        attr.setY(i, y)
      }
      attr.needsUpdate = true
    }

    if (floorGlowMesh) {
      floorGlowMesh.material.opacity = 0.48 + 0.12 * Math.sin(elapsed * 1.15)
    }

    renderer.render(scene, camera)
    rafId = requestAnimationFrame(tick)
  }

  rafId = requestAnimationFrame(tick)
}

/* ---------- 悬停与按住拖拽 3D 环视 ---------- */
function onPointerDown(e) {
  if (e.button !== 0) return
  dragging.value = true
  dragMoved = false
  dragStartX = e.clientX
  dragStartY = e.clientY
  dragOriginRx = targetRx
  dragOriginRy = targetRy
  try {
    e.currentTarget?.setPointerCapture?.(e.pointerId)
  } catch {}
}

function onPointerMove(e) {
  if (reducedMotion()) return
  const rect = e.currentTarget?.getBoundingClientRect?.()
  if (!rect) return
  isHovered = true
  if (dragging.value) {
    const dx = e.clientX - dragStartX
    const dy = e.clientY - dragStartY
    if (Math.hypot(dx, dy) > 5) dragMoved = true
    targetRy = Math.max(-0.92, Math.min(0.92, dragOriginRy + dx * 0.0065))
    targetRx = Math.max(-0.56, Math.min(0.56, dragOriginRx + dy * 0.0052))
    return
  }
  const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2
  const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2
  targetRy = nx * 0.32
  targetRx = ny * 0.22
}

function onPointerUp(e) {
  if (!dragging.value) return
  dragging.value = false
  try {
    e.currentTarget?.releasePointerCapture?.(e.pointerId)
  } catch {}
  if (dragMoved) {
    emit('drag-end-suppress')
    return
  }
  // 非拖拽轻点：用 Three.js Raycaster 精准判定是否点击在薄晶牌以外的空白区
  if (webglReady.value && camera && slabMesh && canvasEl.value) {
    const rect = canvasEl.value.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) {
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointerNdc, camera)
      const hits = raycaster.intersectObject(slabMesh, false)
      if (!hits.length) {
        emit('backdrop-click')
      }
    }
  } else if (!e.target?.closest?.('.cw-holo3d-fallback')) {
    emit('backdrop-click')
  }
}

function onPointerLeave() {
  if (dragging.value) return
  isHovered = false
  targetRx = 0
  targetRy = 0
}

watch(
  () => [props.text, props.wheelName, props.badge, props.glowColor],
  () => {
    rebuildTypography()
  }
)

watch(
  () => props.compact,
  () => handleResize()
)

onMounted(() => {
  initScene()
  if (typeof ResizeObserver === 'function' && wrapEl.value) {
    resizeObserver = new ResizeObserver(() => handleResize())
    resizeObserver.observe(wrapEl.value)
  }
})

onBeforeUnmount(() => {
  disposed = true
  cancelAnimationFrame(rafId)
  resizeObserver?.disconnect()
  if (faceMesh?.material?.map) faceMesh.material.map.dispose()
  if (echoMesh?.material?.map) echoMesh.material.map.dispose()
  for (const d of disposables) {
    try { d.dispose?.() } catch {}
  }
  disposables.length = 0
  envTarget?.dispose?.()
  if (renderer) {
    renderer.dispose()
    try { renderer.forceContextLoss?.() } catch {}
    renderer = null
  }
  scene?.clear?.()
  scene = null
  camera = null
})
</script>

<template>
  <div
    ref="wrapEl"
    class="cw-holo3d-wrap"
    :class="{ dragging, ready: webglReady }"
    :data-camera-z="cameraZ"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @pointerleave="onPointerLeave"
  >
    <canvas ref="canvasEl" class="cw-holo3d-canvas" aria-label="3D 全息薄晶牌与双星环"></canvas>
    <!-- WebGL 不可用时的极简静雅兜底 -->
    <div v-if="!webglReady" class="cw-holo3d-fallback">
      <small>{{ wheelName }}</small>
      <strong>{{ text }}</strong>
    </div>
  </div>
</template>
