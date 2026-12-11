<!-- 剧场星仪 · Three.js 实时 PBR 3D 歌剧院火漆信封抽出演出：
     - 经典横向 3:2 欧洲歌剧院红绒火漆信封（实心背板 + 暗腔内袋 + 三片叠合真实折袋 + 铰链三角封舌 + 香槟金箔内衬 + 真 3D 有机流蜡火漆印）；
     - 自动一气呵成演出：红绒信封浮现 → 三角封舌携火漆向上物理折开 172° → 3:2 厚重烫金边暖象牙棉纸邀请函自暗腔抽出并前跃居中；
     - 对齐项目 book3d 的四通道 PBR 材质管线（map + Sobel 切线法线贴图 normalMap + roughnessMap + metalnessMap）与冷暖三点影棚布光（2048 紧致软阴影 + exposure 0.86）；
     - 双形态精确视锥匹配：大工作台让已开启信封退至卡后下方约露 1/3 形成立体托底（主卡占 ~74% 视口）；420px 侧边抽屉信封柔和下沉淡出，横版邀请函独享 ~86% 宽度不裁切；
     - 支持悬停动态追光扫过烫金高光与棉纸肌理、按住拖拽 3D 赏鉴烫金切边，以及 Raycaster 点击舞台空白区平滑退场。 -->
<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

const props = defineProps({
  text: { type: String, default: '' },
  wheelName: { type: String, default: '' },
  badge: { type: String, default: '' },
  glowColor: { type: String, default: '#e6c88a' },
  compact: { type: Boolean, default: false }
})

const emit = defineEmits(['drag-end-suppress', 'backdrop-click'])

const wrapEl = ref(null)
const canvasEl = ref(null)
const dragging = ref(false)
const webglReady = ref(false)
const cameraZ = ref(0)

// 横向 3:2 欧洲高定礼函几何尺度（卡片略窄于信袋，留出自然纸边余量）
const ENV_W = 3.36
const ENV_H = 2.26
const ENV_WALL_T = 0.022
const POCKET_CAVITY = 0.068
const CARD_W = 3.04
const CARD_H = 2.02
const CARD_T = 0.044

let renderer = null
let scene = null
let camera = null
let envTarget = null
let rafId = 0
let resizeObserver = null
let disposed = false

// 核心 3D 节点
let stageGroup = null
let envelopeGroup = null
let flapPivot = null
let cardGroup = null
let cardBlockMesh = null
let cardFrontMesh = null
let cardBackMesh = null
let envHitMeshes = []
let envFadeMaterials = []
let waxSealGroup = null
let keyLight = null
let dustPoints = null
let floorShadowMesh = null

const disposables = []
let dynamicCardTextures = []
const raycaster = new THREE.Raycaster()
const pointerNdc = new THREE.Vector2()

// 交互阻尼状态
let targetRx = 0.04
let targetRy = 0
let currentRx = 0.14
let currentRy = -0.18
let targetLightX = 0
let targetLightY = 0
let currentLightX = 0
let currentLightY = 0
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

function clamp01(v) {
  return Math.max(0, Math.min(1, v))
}

function easeOutCubic(t) {
  const x = clamp01(t)
  return 1 - Math.pow(1 - x, 3)
}

function easeInOutCubic(t) {
  const x = clamp01(t)
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2
}

function easeOutQuint(t) {
  const x = clamp01(t)
  return 1 - Math.pow(1 - x, 5)
}

/** 均衡中文折行（横版邀请函优先 1–2 行大气铺排，上限 3 行） */
function wrapLines(ctx, text, maxW) {
  const s = String(text || '').trim()
  if (!s) return ['']
  if (ctx.measureText(s).width <= maxW) return [s]

  const mid = Math.ceil(s.length / 2)
  const p1 = s.slice(0, mid)
  const p2 = s.slice(mid)
  if (ctx.measureText(p1).width <= maxW && ctx.measureText(p2).width <= maxW) {
    return [p1, p2]
  }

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

/** 平滑多尺度 2D 价值噪声（彻底替代生硬白噪点，用于棉纸纤维与丝绒织纹） */
function createSmoothNoiseField(w, h, seed = 1999) {
  let s = seed >>> 0
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
  const sampleGrid = (gw, gh) => {
    const grid = new Float32Array((gw + 1) * (gh + 1))
    for (let i = 0; i < grid.length; i++) grid[i] = rand()
    return (u, v) => {
      const x = u * gw
      const y = v * gh
      const x0 = Math.floor(x)
      const y0 = Math.floor(y)
      const fx = x - x0
      const fy = y - y0
      const sx = fx * fx * (3 - 2 * fx)
      const sy = fy * fy * (3 - 2 * fy)
      const ix0 = x0 % gw
      const ix1 = (x0 + 1) % gw
      const iy0 = y0 % gh
      const iy1 = (y0 + 1) % gh
      const a = grid[iy0 * (gw + 1) + ix0]
      const b = grid[iy0 * (gw + 1) + ix1]
      const c = grid[iy1 * (gw + 1) + ix0]
      const d = grid[iy1 * (gw + 1) + ix1]
      return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy
    }
  }

  const g1 = sampleGrid(28, 20)
  const g2 = sampleGrid(72, 50)
  const g3 = sampleGrid(168, 114)
  const field = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const v = y / h
    for (let x = 0; x < w; x++) {
      const u = x / w
      field[y * w + x] = g1(u, v) * 0.52 + g2(u, v) * 0.32 + g3(u, v) * 0.16
    }
  }
  return field
}

/** 3×3 Sobel 梯度算子：将高度场 Canvas 转为标准切线空间 NormalMap */
function heightCanvasToNormalTexture(heightCanvas, strength = 1.8) {
  const w = heightCanvas.width
  const h = heightCanvas.height
  const src = heightCanvas.getContext('2d').getImageData(0, 0, w, h).data
  const outCanvas = document.createElement('canvas')
  outCanvas.width = w
  outCanvas.height = h
  const outCtx = outCanvas.getContext('2d')
  const out = outCtx.createImageData(w, h)
  const dst = out.data

  const lum = (x, y) => {
    const cx = Math.max(0, Math.min(w - 1, x))
    const cy = Math.max(0, Math.min(h - 1, y))
    return src[(cy * w + cx) * 4] / 255
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = lum(x - 1, y - 1)
      const tc = lum(x, y - 1)
      const tr = lum(x + 1, y - 1)
      const ml = lum(x - 1, y)
      const mr = lum(x + 1, y)
      const bl = lum(x - 1, y + 1)
      const bc = lum(x, y + 1)
      const br = lum(x + 1, y + 1)

      const dx = (tr + 2 * mr + br) - (tl + 2 * ml + bl)
      const dy = (bl + 2 * bc + br) - (tl + 2 * tc + tr)

      let nx = -dx * strength
      let ny = dy * strength
      let nz = 1.0
      const invLen = 1 / Math.hypot(nx, ny, nz)
      nx *= invLen
      ny *= invLen
      nz *= invLen

      const idx = (y * w + x) * 4
      dst[idx] = Math.round((nx * 0.5 + 0.5) * 255)
      dst[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255)
      dst[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255)
      dst[idx + 3] = 255
    }
  }
  outCtx.putImageData(out, 0, 0)
  const tex = new THREE.CanvasTexture(outCanvas)
  tex.anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 4
  tex.needsUpdate = true
  return tex
}

/** 柔和圆形径向贴图（用于舞台追光微尘） */
function createRadialSpriteTexture(innerColor, midColor) {
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 128
  const ctx = c.getContext('2d')
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  g.addColorStop(0, innerColor)
  g.addColorStop(0.38, midColor)
  g.addColorStop(1, 'rgba(0, 0, 0, 0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 128, 128)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** 生成深酒红 PBR 丝绒微绒贴图（柔和各向同性绒面肌理，彻底消除斜向条纹感） */
function createVelvetPbrMaps() {
  const w = 512
  const h = 360
  const field = createSmoothNoiseField(w, h, 31999)
  const microField = createSmoothNoiseField(w, h, 91457)

  const colorCanvas = document.createElement('canvas')
  colorCanvas.width = w
  colorCanvas.height = h
  const cctx = colorCanvas.getContext('2d')
  const cImg = cctx.createImageData(w, h)
  const cd = cImg.data

  const heightCanvas = document.createElement('canvas')
  heightCanvas.width = w
  heightCanvas.height = h
  const hctx = heightCanvas.getContext('2d')
  const hImg = hctx.createImageData(w, h)
  const hd = hImg.data

  const roughCanvas = document.createElement('canvas')
  roughCanvas.width = w
  roughCanvas.height = h
  const rctx = roughCanvas.getContext('2d')
  const rImg = rctx.createImageData(w, h)
  const rd = rImg.data

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      // 纯有机多尺度微绒起伏（无周期性斜纹）
      const nap = field[i] * 0.68 + microField[i] * 0.32

      const dx = (x / w - 0.5) * 2
      const dy = (y / h - 0.5) * 2
      const vig = 1 - Math.min(1, (dx * dx + dy * dy) * 0.26)
      const r = Math.round((86 + nap * 24) * vig)
      const g = Math.round((14 + nap * 8) * vig)
      const b = Math.round((27 + nap * 12) * vig)

      const idx = i * 4
      cd[idx] = r
      cd[idx + 1] = g
      cd[idx + 2] = b
      cd[idx + 3] = 255

      const hv = Math.round(108 + nap * 52)
      hd[idx] = hv
      hd[idx + 1] = hv
      hd[idx + 2] = hv
      hd[idx + 3] = 255

      const rv = Math.round(200 + (1 - nap) * 28)
      rd[idx] = rv
      rd[idx + 1] = rv
      rd[idx + 2] = rv
      rd[idx + 3] = 255
    }
  }
  cctx.putImageData(cImg, 0, 0)
  hctx.putImageData(hImg, 0, 0)
  rctx.putImageData(rImg, 0, 0)

  const map = new THREE.CanvasTexture(colorCanvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 4

  const normalMap = heightCanvasToNormalTexture(heightCanvas, 0.85)
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping

  const roughnessMap = new THREE.CanvasTexture(roughCanvas)
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping

  return { map, normalMap, roughnessMap }
}

/** 生成封舌内侧香槟金丝绸哑金内衬纹理（柔滑绸光，彻底去除横向百叶条纹） */
function createGoldLinerMaps() {
  const w = 512
  const h = 360
  const field = createSmoothNoiseField(w, h, 88201)

  const colorCanvas = document.createElement('canvas')
  colorCanvas.width = w
  colorCanvas.height = h
  const cctx = colorCanvas.getContext('2d')
  const bg = cctx.createRadialGradient(w * 0.5, h * 0.65, 24, w * 0.5, h * 0.5, w * 0.68)
  bg.addColorStop(0, '#e8ce92')
  bg.addColorStop(0.58, '#cca45b')
  bg.addColorStop(1, '#a27b39')
  cctx.fillStyle = bg
  cctx.fillRect(0, 0, w, h)

  const heightCanvas = document.createElement('canvas')
  heightCanvas.width = w
  heightCanvas.height = h
  const hctx = heightCanvas.getContext('2d')
  const hImg = hctx.createImageData(w, h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const v = Math.round(120 + field[i] * 24)
      hImg.data.set([v, v, v, 255], i * 4)
    }
  }
  hctx.putImageData(hImg, 0, 0)

  const map = new THREE.CanvasTexture(colorCanvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  const normalMap = heightCanvasToNormalTexture(heightCanvas, 0.45)
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping
  return { map, normalMap }
}

/** 生成信封口袋内部暗腔接触阴影贴图（抽出卡片时营造深邃开口层次） */
function createPocketCavityTexture() {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 360
  const ctx = c.getContext('2d')
  const g = ctx.createLinearGradient(0, 0, 0, 360)
  g.addColorStop(0, '#120307')
  g.addColorStop(0.24, '#240710')
  g.addColorStop(0.75, '#1a040b')
  g.addColorStop(1, '#0e0205')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 512, 360)

  // 左右两侧深槽暗影
  const sideL = ctx.createLinearGradient(0, 0, 72, 0)
  sideL.addColorStop(0, 'rgba(0,0,0,0.68)')
  sideL.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = sideL
  ctx.fillRect(0, 0, 72, 360)

  const sideR = ctx.createLinearGradient(440, 0, 512, 0)
  sideR.addColorStop(0, 'rgba(0,0,0,0)')
  sideR.addColorStop(1, 'rgba(0,0,0,0.68)')
  ctx.fillStyle = sideR
  ctx.fillRect(440, 0, 72, 360)

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** 生成 3:2 横版暖象牙棉纸邀请函四通道 PBR 贴图（对齐 book3d：同一烫金遮罩同时驱动 map + metalness + roughness + normalMap） */
function createInvitationPbrMaps({ text, wheelName, badge }) {
  const cw = 1440
  const ch = 948
  const lowW = 512
  const lowH = 338
  const paperField = createSmoothNoiseField(lowW, lowH, 551999)

  // 1. 基础暖象牙莱尼棉纸纹理（先绘低分平滑纸肌理，再放大叠合，柔和自然）
  const grainCanvas = document.createElement('canvas')
  grainCanvas.width = lowW
  grainCanvas.height = lowH
  const gctx = grainCanvas.getContext('2d')
  const gImg = gctx.createImageData(lowW, lowH)

  const heightCanvas = document.createElement('canvas')
  heightCanvas.width = lowW
  heightCanvas.height = lowH
  const hctx = heightCanvas.getContext('2d')
  const hImg = hctx.createImageData(lowW, lowH)

  for (let y = 0; y < lowH; y++) {
    for (let x = 0; x < lowW; x++) {
      const i = y * lowW + x
      // 纯有机手工冷压棉纸起伏（去除周期横条纹）
      const relief = clamp01(paperField[i] * 0.92 + 0.04)

      const dx = (x / lowW - 0.5) * 2
      const dy = (y / lowH - 0.5) * 2
      const edgeWarm = Math.min(1, (dx * dx + dy * dy) * 0.34)

      const pr = Math.round(247 - edgeWarm * 14 - (1 - relief) * 7)
      const pg = Math.round(240 - edgeWarm * 18 - (1 - relief) * 8)
      const pb = Math.round(227 - edgeWarm * 23 - (1 - relief) * 10)

      gImg.data.set([pr, pg, pb, 255], i * 4)
      const hv = Math.round(116 + relief * 44)
      hImg.data.set([hv, hv, hv, 255], i * 4)
    }
  }
  gctx.putImageData(gImg, 0, 0)
  hctx.putImageData(hImg, 0, 0)

  // 2. 高清反照率画布（1440×948）与独立烫金遮罩画布（foilMask）
  const baseCanvas = document.createElement('canvas')
  baseCanvas.width = cw
  baseCanvas.height = ch
  const ctx = baseCanvas.getContext('2d')
  ctx.drawImage(grainCanvas, 0, 0, cw, ch)

  const foilCanvas = document.createElement('canvas')
  foilCanvas.width = cw
  foilCanvas.height = ch
  const fctx = foilCanvas.getContext('2d')
  fctx.fillStyle = '#000000'
  fctx.fillRect(0, 0, cw, ch)

  // 极克制烫金装饰绘入 foilMask（仅单细框、顶部单拱弧、底部极简分割线与小菱星，绝无繁复线条）
  const cx = cw / 2
  fctx.strokeStyle = '#ffffff'
  fctx.fillStyle = '#ffffff'

  // 单线极简内框（留白充裕）
  const pad = 56
  fctx.lineWidth = 2.6
  fctx.strokeRect(pad, pad, cw - pad * 2, ch - pad * 2)

  // 顶部极简舞台单拱弧
  fctx.lineWidth = 3.0
  fctx.beginPath()
  fctx.arc(cx, 256, 178, Math.PI * 1.16, Math.PI * 1.84)
  fctx.stroke()

  // 顶部中央四芒金星
  const drawMiniStar = (x, y, rx, ry) => {
    fctx.beginPath()
    fctx.moveTo(x, y - ry)
    fctx.quadraticCurveTo(x + 2.5, y - 2.5, x + rx, y)
    fctx.quadraticCurveTo(x + 2.5, y + 2.5, x, y + ry)
    fctx.quadraticCurveTo(x - 2.5, y + 2.5, x - rx, y)
    fctx.quadraticCurveTo(x - 2.5, y - 2.5, x, y - ry)
    fctx.closePath()
    fctx.fill()
  }
  drawMiniStar(cx, 82, 13, 18)

  // 底部对称单细线 + 极简菱点
  const footY = ch - 122
  fctx.lineWidth = 2.2
  fctx.beginPath()
  fctx.moveTo(cx - 210, footY)
  fctx.lineTo(cx - 26, footY)
  fctx.moveTo(cx + 26, footY)
  fctx.lineTo(cx + 210, footY)
  fctx.stroke()
  drawMiniStar(cx, footY, 9, 9)

  // 将烫金压痕同步刻入高度场（压凹 Letterpress Deboss，让法线在边沿泛出真实金属折光）
  hctx.save()
  hctx.globalCompositeOperation = 'multiply'
  hctx.globalAlpha = 0.45
  hctx.filter = 'invert(1)'
  hctx.drawImage(foilCanvas, 0, 0, lowW, lowH)
  hctx.restore()

  // 用同一 foilMask 在 baseCanvas 上合成偏深古董金箔色（在暖象牙棉纸上对比更精致清晰）
  const goldLayer = document.createElement('canvas')
  goldLayer.width = cw
  goldLayer.height = ch
  const glctx = goldLayer.getContext('2d')
  glctx.drawImage(foilCanvas, 0, 0)
  glctx.globalCompositeOperation = 'source-in'
  const goldGrad = glctx.createLinearGradient(0, 0, cw, ch)
  goldGrad.addColorStop(0, '#cfa04c')
  goldGrad.addColorStop(0.5, '#ae7e30')
  goldGrad.addColorStop(1, '#8c611f')
  glctx.fillStyle = goldGrad
  glctx.fillRect(0, 0, cw, ch)
  ctx.drawImage(goldLayer, 0, 0)

  // 3. 印刷文字层（哑光深墨活字宋体，在暖象牙棉纸上对比度极佳）
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  // 顶部复古眉标
  ctx.font = '600 22px "Georgia", "Times New Roman", serif'
  ctx.fillStyle = 'rgba(126, 68, 56, 0.78)'
  ctx.fillText('T H E A T R E   ·   I N V I T A T I O N', cx, 168)

  // 来源轮盘名 + 可选红印稀有徽标
  const sourceLabel = String(wheelName || '角色星仪').trim()
  const serifFamily = '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "Microsoft YaHei", serif'
  if (badge) {
    ctx.font = `500 32px ${serifFamily}`
    const srcW = ctx.measureText(sourceLabel).width
    ctx.font = `600 25px ${serifFamily}`
    const badgeW = Math.max(88, ctx.measureText(badge).width + 32)
    const gap = 24
    const totalW = srcW + gap + badgeW
    const leftX = cx - totalW / 2

    ctx.textAlign = 'left'
    ctx.font = `500 32px ${serifFamily}`
    ctx.fillStyle = 'rgba(88, 58, 44, 0.88)'
    ctx.fillText(sourceLabel, leftX, 232)

    // 复古朱砂活字印章框
    const bx = leftX + srcW + gap
    const by = 210
    ctx.strokeStyle = 'rgba(146, 30, 44, 0.82)'
    ctx.lineWidth = 2.4
    ctx.strokeRect(bx, by, badgeW, 42)
    ctx.fillStyle = 'rgba(146, 30, 44, 0.06)'
    ctx.fillRect(bx, by, badgeW, 42)
    ctx.textAlign = 'center'
    ctx.font = `600 25px ${serifFamily}`
    ctx.fillStyle = '#821928'
    ctx.fillText(badge, bx + badgeW / 2, by + 22)
  } else {
    ctx.font = `500 34px ${serifFamily}`
    ctx.fillStyle = 'rgba(88, 58, 44, 0.88)'
    ctx.fillText(sourceLabel, cx, 232)
  }

  // 主体词条（横版大尺幅，极高清晰度与呼吸感）
  const str = String(text || '').trim() || '未命名词条'
  let fontSize = str.length <= 5 ? 124 : str.length <= 9 ? 104 : str.length <= 14 ? 86 : 70
  ctx.textAlign = 'center'
  ctx.font = `700 ${fontSize}px ${serifFamily}`
  let lines = wrapLines(ctx, str, cw - 240)
  while (lines.length >= 3 && fontSize > 56) {
    fontSize -= 6
    ctx.font = `700 ${fontSize}px ${serifFamily}`
    lines = wrapLines(ctx, str, cw - 240)
  }

  const lineHeight = fontSize * 1.38
  const centerY = ch * 0.55
  const startY = centerY - ((lines.length - 1) * lineHeight) / 2

  // 细微凸版印刷亮边 + 深炭褐主墨字
  ctx.fillStyle = 'rgba(255, 253, 246, 0.72)'
  lines.forEach((line, idx) => {
    ctx.fillText(line, cx, startY + idx * lineHeight + 2)
  })
  ctx.fillStyle = '#1e130f'
  lines.forEach((line, idx) => {
    ctx.fillText(line, cx, startY + idx * lineHeight)
  })

  // 底部极简剧目落款
  ctx.font = '500 19px "Georgia", "Times New Roman", serif'
  ctx.fillStyle = 'rgba(116, 84, 62, 0.62)'
  ctx.fillText('ACT  I   ·   ARCHIVAL  EDITION', cx, footY + 42)

  // 4. 由同一 foilMask 生成 roughnessMap（纸面 0.88 哑光，烫金 0.22 高反光）与 metalnessMap（纸面 0，烫金 0.94）
  const roughCanvas = document.createElement('canvas')
  roughCanvas.width = lowW
  roughCanvas.height = lowH
  const rctx = roughCanvas.getContext('2d')
  rctx.fillStyle = '#e0e0e0' // 0.88 哑光棉纸
  rctx.fillRect(0, 0, lowW, lowH)

  const metalCanvas = document.createElement('canvas')
  metalCanvas.width = lowW
  metalCanvas.height = lowH
  const mctx = metalCanvas.getContext('2d')
  mctx.fillStyle = '#000000'
  mctx.fillRect(0, 0, lowW, lowH)
  mctx.drawImage(foilCanvas, 0, 0, lowW, lowH)

  // 按 metalCanvas 亮度同步压低烫金区域的 roughness
  const mData = mctx.getImageData(0, 0, lowW, lowH).data
  const rImg = rctx.getImageData(0, 0, lowW, lowH)
  for (let i = 0; i < mData.length; i += 4) {
    const a = mData[i] / 255
    const rv = Math.round(224 * (1 - a) + 56 * a)
    rImg.data.set([rv, rv, rv, 255], i)
  }
  rctx.putImageData(rImg, 0, 0)

  const maxAniso = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 4
  const map = new THREE.CanvasTexture(baseCanvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = maxAniso

  const metalnessMap = new THREE.CanvasTexture(metalCanvas)
  metalnessMap.anisotropy = maxAniso

  const roughnessMap = new THREE.CanvasTexture(roughCanvas)
  roughnessMap.anisotropy = maxAniso

  const normalMap = heightCanvasToNormalTexture(heightCanvas, 1.1)

  return { map, metalnessMap, roughnessMap, normalMap }
}

/** 构造邀请函背面极简棉纸纹理（拖拽旋转看背面时同样保持高定一体感） */
function createCardBackTexture() {
  const cw = 720
  const ch = 474
  const c = document.createElement('canvas')
  c.width = cw
  c.height = ch
  const ctx = c.getContext('2d')
  const bg = ctx.createRadialGradient(cw * 0.5, ch * 0.5, 40, cw * 0.5, ch * 0.5, cw * 0.72)
  bg.addColorStop(0, '#f3ead9')
  bg.addColorStop(1, '#e0d2b8')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, cw, ch)

  ctx.strokeStyle = 'rgba(166, 130, 74, 0.34)'
  ctx.lineWidth = 1.6
  ctx.strokeRect(32, 32, cw - 64, ch - 64)

  // 中央极小烫金菱星
  const cx = cw / 2
  const cy = ch / 2
  ctx.fillStyle = '#c59d56'
  ctx.beginPath()
  ctx.moveTo(cx, cy - 18)
  ctx.quadraticCurveTo(cx + 3, cy - 3, cx + 14, cy)
  ctx.quadraticCurveTo(cx + 3, cy + 3, cx, cy + 18)
  ctx.quadraticCurveTo(cx - 3, cy + 3, cx - 14, cy)
  ctx.quadraticCurveTo(cx - 3, cy - 3, cx, cy - 18)
  ctx.closePath()
  ctx.fill()

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** 构造真实 3D 有机流蜡火漆印章（附着于三角封舌尖端，随封舌折开翻转） */
function createWaxSealGroup(glowColor) {
  const group = new THREE.Group()

  const baseCrimson = new THREE.Color('#8e1727')
  const userTint = new THREE.Color(glowColor || '#e6c88a')
  const waxColor = baseCrimson.clone().lerp(userTint, 0.24)

  const waxMat = track(
    new THREE.MeshPhysicalMaterial({
      color: waxColor,
      roughness: 0.28,
      metalness: 0.04,
      clearcoat: 0.78,
      clearcoatRoughness: 0.18,
      reflectivity: 0.72
    })
  )

  const baseGeo = track(new THREE.CylinderGeometry(0.24, 0.275, 0.038, 48, 1))
  const pos = baseGeo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const z = pos.getZ(i)
    const r = Math.hypot(x, z)
    if (r > 0.04) {
      const a = Math.atan2(z, x)
      const wave = 1 + 0.06 * Math.sin(a * 5 + 0.3) + 0.032 * Math.cos(a * 3 - 0.9) + 0.018 * Math.sin(a * 8)
      pos.setX(i, x * wave)
      pos.setZ(i, z * wave)
    }
  }
  baseGeo.computeVertexNormals()

  const baseMesh = new THREE.Mesh(baseGeo, waxMat)
  baseMesh.rotation.x = Math.PI / 2
  baseMesh.castShadow = true
  baseMesh.receiveShadow = true
  group.add(baseMesh)

  const rimMesh = new THREE.Mesh(track(new THREE.TorusGeometry(0.168, 0.024, 14, 48)), waxMat)
  rimMesh.position.z = 0.017
  rimMesh.castShadow = true
  group.add(rimMesh)

  const goldSealMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ecd090'),
      metalness: 0.92,
      roughness: 0.22
    })
  )
  const starA = new THREE.Mesh(track(new THREE.OctahedronGeometry(0.088, 0)), goldSealMat)
  starA.scale.set(0.4, 1.08, 0.22)
  starA.position.z = 0.023
  group.add(starA)

  const starB = new THREE.Mesh(track(new THREE.OctahedronGeometry(0.088, 0)), goldSealMat)
  starB.scale.set(1.08, 0.4, 0.22)
  starB.position.z = 0.023
  group.add(starB)

  return group
}

/** 创建带平面 UV 映射的 ExtrudeGeometry（让丝绒/金箔法线贴图均匀无拉伸） */
function createNormalizedExtrude(shape, depth, uvScaleW = ENV_W, uvScaleH = ENV_H) {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: 2,
    curveSegments: 16
  })
  const uv = geo.attributes.uv
  const pos = geo.attributes.position
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, pos.getX(i) / uvScaleW + 0.5, pos.getY(i) / uvScaleH + 0.5)
  }
  uv.needsUpdate = true
  geo.computeVertexNormals()
  return geo
}

function updateWaxSealTint() {
  if (!waxSealGroup) return
  const baseCrimson = new THREE.Color('#8e1727')
  const userTint = new THREE.Color(props.glowColor || '#e6c88a')
  const waxColor = baseCrimson.clone().lerp(userTint, 0.24)
  waxSealGroup.traverse((obj) => {
    if (obj.isMesh && obj.material && obj.material.clearcoat > 0.5) {
      obj.material.color.copy(waxColor)
    }
  })
}

function rebuildInvitationCard() {
  if (!cardFrontMesh) return
  for (const t of dynamicCardTextures) t?.dispose?.()
  dynamicCardTextures = []

  const maps = createInvitationPbrMaps({
    text: props.text,
    wheelName: props.wheelName,
    badge: props.badge
  })
  dynamicCardTextures.push(maps.map, maps.metalnessMap, maps.roughnessMap, maps.normalMap)

  const mat = cardFrontMesh.material
  mat.map = maps.map
  mat.metalnessMap = maps.metalnessMap
  mat.roughnessMap = maps.roughnessMap
  mat.normalMap = maps.normalMap
  mat.needsUpdate = true
  updateWaxSealTint()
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

  // 对齐 book3d/engine.js 黄金影棚影调：克制曝光，保住红绒暗部质感与棉纸温润高光
  renderer.setClearColor(0x000000, 0)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.86
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap

  scene = new THREE.Scene()
  camera = new THREE.PerspectiveCamera(28, 1, 0.1, 45)
  camera.position.set(0, 0.04, props.compact ? 6.4 : 7.6)
  camera.lookAt(0, 0, 0)

  const room = new RoomEnvironment()
  const pmrem = new THREE.PMREMGenerator(renderer)
  envTarget = pmrem.fromScene(room, 0.04)
  scene.environment = envTarget.texture
  scene.environmentIntensity = 0.38
  room.dispose()
  pmrem.dispose()

  /* ---------- 奢侈品静物冷暖三点影棚布光 + 2048 紧致软阴影 ---------- */
  scene.add(new THREE.HemisphereLight('#fff5e0', '#331c24', 0.36))

  keyLight = new THREE.DirectionalLight('#fff0d2', 2.35)
  keyLight.position.set(-2.6, 3.8, 5.2)
  keyLight.castShadow = true
  keyLight.shadow.mapSize.set(2048, 2048)
  keyLight.shadow.camera.left = -2.8
  keyLight.shadow.camera.right = 2.8
  keyLight.shadow.camera.top = 2.8
  keyLight.shadow.camera.bottom = -2.8
  keyLight.shadow.camera.near = 0.5
  keyLight.shadow.camera.far = 16
  keyLight.shadow.bias = -0.00025
  keyLight.shadow.normalBias = 0.014
  keyLight.shadow.radius = 3.5
  scene.add(keyLight)

  // 冷调漫射补光（拉出高级电影静物冷暖对比）
  const fillLight = new THREE.DirectionalLight('#c4dcf0', 0.48)
  fillLight.position.set(3.6, 0.8, 3.2)
  scene.add(fillLight)

  // 暖香槟勾边逆光（精准勾勒卡片烫金侧边、封舌折棱与火漆轮廓）
  const rimLight = new THREE.DirectionalLight('#ffebc4', 1.95)
  rimLight.position.set(-0.6, 2.8, -3.8)
  scene.add(rimLight)

  // 极克制地面自然接触软阴影
  floorShadowMesh = new THREE.Mesh(
    track(new THREE.PlaneGeometry(16, 16)),
    track(new THREE.ShadowMaterial({ opacity: 0.22 }))
  )
  floorShadowMesh.rotation.x = -Math.PI / 2
  floorShadowMesh.position.y = -1.78
  floorShadowMesh.receiveShadow = true
  scene.add(floorShadowMesh)

  /* ---------- 场景总控容器 ---------- */
  stageGroup = new THREE.Group()
  scene.add(stageGroup)

  const velvetMaps = createVelvetPbrMaps()
  track(velvetMaps.map)
  track(velvetMaps.normalMap)
  track(velvetMaps.roughnessMap)

  const goldLinerMaps = createGoldLinerMaps()
  track(goldLinerMaps.map)
  track(goldLinerMaps.normalMap)

  const cavityTex = track(createPocketCavityTexture())

  // 共用深酒红 PBR 丝绒材质（柔和微绒，支持抽屉态平滑淡出）
  const makeVelvetMat = (tint = '#ffffff') => {
    const m = track(
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(tint),
        map: velvetMaps.map,
        normalMap: velvetMaps.normalMap,
        normalScale: new THREE.Vector2(0.28, 0.28),
        roughnessMap: velvetMaps.roughnessMap,
        roughness: 1.0,
        metalness: 0.04,
        sheen: 1.0,
        sheenRoughness: 0.56,
        sheenColor: new THREE.Color('#df6e82'),
        transparent: true,
        opacity: 1
      })
    )
    envFadeMaterials.push(m)
    return m
  }

  const envOuterMat = makeVelvetMat('#ffffff')
  const envSideFlapMat = makeVelvetMat('#f4e8ea')
  const envBottomFlapMat = makeVelvetMat('#fcf6f7')

  const goldLinerMat = track(
    new THREE.MeshStandardMaterial({
      map: goldLinerMaps.map,
      normalMap: goldLinerMaps.normalMap,
      normalScale: new THREE.Vector2(0.14, 0.14),
      metalness: 0.72,
      roughness: 0.34,
      transparent: true,
      opacity: 1
    })
  )
  envFadeMaterials.push(goldLinerMat)

  const cavityMat = track(
    new THREE.MeshStandardMaterial({
      map: cavityTex,
      roughness: 0.94,
      metalness: 0.02,
      transparent: true,
      opacity: 1
    })
  )
  envFadeMaterials.push(cavityMat)

  /* ---------- 1. 真实 3D 西洋叠折红绒信封（envelopeGroup） ---------- */
  envelopeGroup = new THREE.Group()
  stageGroup.add(envelopeGroup)

  const hw = ENV_W / 2
  const hh = ENV_H / 2

  // 1a. 信封实体背板（位于 z = -0.045）
  const envBackGeo = track(new RoundedBoxGeometry(ENV_W, ENV_H, ENV_WALL_T, 2, 0.008))
  const envBackMesh = new THREE.Mesh(envBackGeo, envOuterMat)
  envBackMesh.position.z = -POCKET_CAVITY / 2 - ENV_WALL_T / 2
  envBackMesh.castShadow = true
  envBackMesh.receiveShadow = true
  envelopeGroup.add(envBackMesh)
  envHitMeshes.push(envBackMesh)

  // 1b. 信袋内部暗腔（z = -0.032，模拟开口深邃阴影）
  const cavityMesh = new THREE.Mesh(track(new THREE.PlaneGeometry(ENV_W - 0.04, ENV_H - 0.04)), cavityMat)
  cavityMesh.position.z = -POCKET_CAVITY / 2 + 0.002
  cavityMesh.receiveShadow = true
  envelopeGroup.add(cavityMesh)

  // 1c. 信封左右与底部真实边框厚度墙（形成真实中空口袋）
  const sideWallGeo = track(new THREE.BoxGeometry(0.028, ENV_H, POCKET_CAVITY + ENV_WALL_T))
  const leftWall = new THREE.Mesh(sideWallGeo, envOuterMat)
  leftWall.position.set(-hw + 0.014, 0, 0)
  envelopeGroup.add(leftWall)
  const rightWall = new THREE.Mesh(sideWallGeo, envOuterMat)
  rightWall.position.set(hw - 0.014, 0, 0)
  envelopeGroup.add(rightWall)
  const bottomWall = new THREE.Mesh(
    track(new THREE.BoxGeometry(ENV_W, 0.028, POCKET_CAVITY + ENV_WALL_T)),
    envOuterMat
  )
  bottomWall.position.set(0, -hh + 0.014, 0)
  envelopeGroup.add(bottomWall)

  // 1d. 正面实体三片叠加折袋（左右折耳直抵顶角 y = +hh 消除黑缝，底部梯形折片叠加）
  const leftFlapShape = new THREE.Shape()
  leftFlapShape.moveTo(-hw, hh)
  leftFlapShape.lineTo(-0.18, 0.04)
  leftFlapShape.lineTo(-hw, -hh)
  leftFlapShape.closePath()
  const leftFlapMesh = new THREE.Mesh(track(createNormalizedExtrude(leftFlapShape, 0.010)), envSideFlapMat)
  leftFlapMesh.position.z = POCKET_CAVITY / 2
  leftFlapMesh.castShadow = true
  leftFlapMesh.receiveShadow = true
  envelopeGroup.add(leftFlapMesh)
  envHitMeshes.push(leftFlapMesh)

  const rightFlapShape = new THREE.Shape()
  rightFlapShape.moveTo(hw, hh)
  rightFlapShape.lineTo(hw, -hh)
  rightFlapShape.lineTo(0.18, 0.04)
  rightFlapShape.closePath()
  const rightFlapMesh = new THREE.Mesh(track(createNormalizedExtrude(rightFlapShape, 0.010)), envSideFlapMat)
  rightFlapMesh.position.z = POCKET_CAVITY / 2 + 0.002
  rightFlapMesh.castShadow = true
  rightFlapMesh.receiveShadow = true
  envelopeGroup.add(rightFlapMesh)
  envHitMeshes.push(rightFlapMesh)

  // 底部主梯形折片（上缘柔和弧切，营造高级欧洲信封折口线）
  const bottomFlapShape = new THREE.Shape()
  bottomFlapShape.moveTo(-hw, -hh)
  bottomFlapShape.lineTo(hw, -hh)
  bottomFlapShape.lineTo(0.56, 0.16)
  bottomFlapShape.quadraticCurveTo(0, 0.28, -0.56, 0.16)
  bottomFlapShape.closePath()
  const bottomFlapMesh = new THREE.Mesh(track(createNormalizedExtrude(bottomFlapShape, 0.012)), envBottomFlapMat)
  bottomFlapMesh.position.z = POCKET_CAVITY / 2 + 0.014
  bottomFlapMesh.castShadow = true
  bottomFlapMesh.receiveShadow = true
  envelopeGroup.add(bottomFlapMesh)
  envHitMeshes.push(bottomFlapMesh)

  // 1e. 顶部铰链三角封舌（合拢时贴合前袋 z=+0.070，随翻开平滑过渡至背板后沿 z=-0.042 并微后仰 -183.6°，严格位于卡片背后零遮挡）
  flapPivot = new THREE.Group()
  flapPivot.position.set(0, hh, POCKET_CAVITY / 2 + 0.036)
  envelopeGroup.add(flapPivot)

  const flapH = 1.04
  const flapShape = new THREE.Shape()
  flapShape.moveTo(-hw, 0)
  flapShape.lineTo(hw, 0)
  flapShape.lineTo(0.14, -flapH + 0.09)
  flapShape.quadraticCurveTo(0, -flapH - 0.02, -0.14, -flapH + 0.09)
  flapShape.closePath()

  // 封舌外层红绒（z = 0.006，含倒角 0.004 覆盖 0.002..0.024）
  const flapOuterMesh = new THREE.Mesh(track(createNormalizedExtrude(flapShape, 0.014)), envOuterMat)
  flapOuterMesh.position.z = 0.006
  flapOuterMesh.castShadow = true
  flapOuterMesh.receiveShadow = true
  flapPivot.add(flapOuterMesh)
  envHitMeshes.push(flapOuterMesh)

  // 封舌内衬香槟金箔纸（z = -0.002，与红绒背层保持清晰 0.004 间隙杜绝 Z-fighting）
  const linerShape = new THREE.Shape()
  linerShape.moveTo(-hw + 0.14, -0.05)
  linerShape.lineTo(hw - 0.14, -0.05)
  linerShape.lineTo(0.11, -flapH + 0.17)
  linerShape.quadraticCurveTo(0, -flapH + 0.08, -0.11, -flapH + 0.17)
  linerShape.closePath()
  const flapLinerGeo = track(new THREE.ShapeGeometry(linerShape))
  const luv = flapLinerGeo.attributes.uv
  const lpos = flapLinerGeo.attributes.position
  for (let i = 0; i < luv.count; i++) {
    luv.setXY(i, lpos.getX(i) / ENV_W + 0.5, lpos.getY(i) / flapH + 1)
  }
  luv.needsUpdate = true
  const flapLinerMesh = new THREE.Mesh(flapLinerGeo, goldLinerMat)
  flapLinerMesh.position.z = -0.002
  flapLinerMesh.rotation.y = Math.PI // 法线朝向 -Z，翻开 -172° 后正面朝向镜头 +Z
  flapLinerMesh.receiveShadow = true
  flapPivot.add(flapLinerMesh)

  // 1f. 封舌尖端真 3D 火漆印章（精准贴合红绒封舌正面，随封舌折开一同翻转）
  waxSealGroup = createWaxSealGroup(props.glowColor)
  waxSealGroup.position.set(0, -flapH + 0.14, 0.038)
  waxSealGroup.traverse((obj) => {
    if (obj.isMesh && obj.material) {
      obj.material.transparent = true
      obj.material.opacity = 1
      envFadeMaterials.push(obj.material)
    }
  })
  flapPivot.add(waxSealGroup)

  /* ---------- 2. 3:2 烫金切边暖象牙棉纸邀请函（cardGroup） ---------- */
  cardGroup = new THREE.Group()
  stageGroup.add(cardGroup)

  // 1.2mm 烫金侧边（Gilded Edge）高定重磅卡纸实体块
  const cardGeo = track(new RoundedBoxGeometry(CARD_W, CARD_H, CARD_T, 4, 0.012))
  const gildedEdgeMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#dab972'),
      metalness: 0.90,
      roughness: 0.26
    })
  )
  const cardCoreMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#f3ebdc'),
      roughness: 0.88,
      metalness: 0.0
    })
  )
  cardBlockMesh = new THREE.Mesh(cardGeo, [
    gildedEdgeMat,
    gildedEdgeMat,
    gildedEdgeMat,
    gildedEdgeMat,
    cardCoreMat,
    cardCoreMat
  ])
  cardBlockMesh.castShadow = true
  cardBlockMesh.receiveShadow = true
  cardGroup.add(cardBlockMesh)

  // 正面：四通道 PBR 暖象牙棉纸 + 真实金属烫金高光 + 4× 思源宋体
  const cardMaps = createInvitationPbrMaps({
    text: props.text,
    wheelName: props.wheelName,
    badge: props.badge
  })
  dynamicCardTextures.push(cardMaps.map, cardMaps.metalnessMap, cardMaps.roughnessMap, cardMaps.normalMap)

  const cardFrontMat = track(
    new THREE.MeshStandardMaterial({
      map: cardMaps.map,
      metalnessMap: cardMaps.metalnessMap,
      roughnessMap: cardMaps.roughnessMap,
      normalMap: cardMaps.normalMap,
      normalScale: new THREE.Vector2(0.24, 0.24),
      metalness: 0.94,
      roughness: 1.0
    })
  )
  cardFrontMesh = new THREE.Mesh(track(new THREE.PlaneGeometry(CARD_W - 0.02, CARD_H - 0.02)), cardFrontMat)
  cardFrontMesh.position.z = CARD_T / 2 + 0.0015
  cardFrontMesh.receiveShadow = true
  cardGroup.add(cardFrontMesh)

  // 背面：极简棉纸单星背衬
  const backTex = track(createCardBackTexture())
  const cardBackMat = track(
    new THREE.MeshStandardMaterial({
      map: backTex,
      roughness: 0.88,
      metalness: 0.05
    })
  )
  cardBackMesh = new THREE.Mesh(track(new THREE.PlaneGeometry(CARD_W - 0.02, CARD_H - 0.02)), cardBackMat)
  cardBackMesh.position.z = -CARD_T / 2 - 0.0015
  cardBackMesh.rotation.y = Math.PI
  cardBackMesh.receiveShadow = true
  cardGroup.add(cardBackMesh)

  /* ---------- 3. 极克制 3D 舞台暖金微尘（36 颗） ---------- */
  const dustCount = 36
  const posArr = new Float32Array(dustCount * 3)
  for (let i = 0; i < dustCount; i++) {
    posArr[i * 3] = (Math.random() - 0.5) * 5.6
    posArr[i * 3 + 1] = (Math.random() - 0.5) * 3.6
    posArr[i * 3 + 2] = (Math.random() - 0.4) * 2.2
  }
  const dustGeo = track(new THREE.BufferGeometry())
  dustGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3))
  const dustSprite = track(createRadialSpriteTexture('rgba(255, 245, 222, 0.92)', 'rgba(238, 198, 128, 0.34)'))
  const dustMat = track(
    new THREE.PointsMaterial({
      size: 0.052,
      map: dustSprite,
      color: new THREE.Color('#ffebc4'),
      transparent: true,
      opacity: 0.54,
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
  const h = Math.max(180, Math.floor(rect.height || 260))
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  renderer.setPixelRatio(dpr)
  renderer.setSize(w, h, false)
  camera.aspect = w / h

  // 精确视锥投影反算：兼顾封舌翻开与卡片抽出全过程无顶边裁切，以及最终定格饱满占比
  const halfFovRad = THREE.MathUtils.degToRad(camera.fov / 2)
  const tanHalfV = Math.tan(halfFovRad)
  const tanHalfH = tanHalfV * camera.aspect

  const fitHalfW = props.compact ? 1.82 : 2.16
  const fitHalfH = props.compact ? 1.54 : 1.88
  const depthHalf = props.compact ? 0.46 : 0.68

  const zForW = fitHalfW / Math.max(0.1, tanHalfH)
  const zForH = fitHalfH / Math.max(0.1, tanHalfV)
  const nextZ = Math.max(3.8, Math.min(20, Math.max(zForW, zForH) + depthHalf))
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
    const compact = props.compact

    // 4 段式一气呵成物理演出时序（总时长 ~1.30s，全程零穿模、零顶边裁切）
    // 1) 信封柔和浮现：0.00s → 0.24s
    const enterEase = reduce ? 1 : easeOutCubic(elapsed / 0.24)
    // 2) 三角封舌携火漆向上折开至 -183.6°（微后仰彻底让到背板后侧）：0.18s → 0.54s
    const flapEase = reduce ? 1 : easeOutCubic((elapsed - 0.18) / 0.36)
    // 3) 卡片自袋口垂直抽出脱离信袋（此时封舌已完全退至卡片背后）：0.46s → 0.88s
    const extractEase = reduce ? 1 : easeInOutCubic((elapsed - 0.46) / 0.42)
    // 4) 卡片前跃居中 + 信封错落托底/抽屉淡隐：0.78s → 1.30s
    const settleEase = reduce ? 1 : easeOutQuint((elapsed - 0.78) / 0.52)

    // 封舌折角与铰链 Z 同步过渡：闭合时 (+0.070) 贴合前袋，翻开时 (-0.042, -183.6°) 严格退至背板后沿，100% 位于卡片背后
    if (flapPivot) {
      flapPivot.rotation.x = -flapEase * Math.PI * 1.02
      flapPivot.position.z = 0.070 * (1 - flapEase) + -0.042 * flapEase
    }

    // 信封先随封舌翻开柔和下沉 (-0.46) 防封舌尖出画，再随卡片抽出继续下沉 (-0.64) 让出袋口
    const envOpenY = -flapEase * 0.46 - extractEase * 0.64

    // 卡片运动：抽出时严格平行于信袋中轴滑离（tiltX = 0 杜绝擦壁），脱离后优雅前跃居中定格
    if (cardGroup) {
      const pullY = envOpenY - 0.04 + extractEase * 2.16
      const finalY = compact ? 0.02 : 0.16
      const y = pullY * (1 - settleEase) + finalY * settleEase
      const z = 0.002 + settleEase * (compact ? 0.38 : 0.44)
      const sc = 1.0 + settleEase * (compact ? 0.05 : 0.06)

      cardGroup.position.set(0, y, z)
      cardGroup.rotation.set(0, 0, 0)
      cardGroup.scale.setScalar(sc)
    }

    // 信封定格：大工作台退至后下方露约 1/3 红绒与金衬封舌作为立体托底，抽屉柔和淡出
    if (envelopeGroup) {
      if (compact) {
        const y = envOpenY - settleEase * 0.52
        const z = -settleEase * 0.58
        const alpha = Math.max(0, 1 - settleEase * 1.25)
        envelopeGroup.position.set(0, y, z)
        envelopeGroup.rotation.set(settleEase * 0.10, 0, -settleEase * 0.04)
        envelopeGroup.visible = alpha > 0.015
        for (const m of envFadeMaterials) m.opacity = alpha
      } else {
        const y = envOpenY * (1 - settleEase) + -0.82 * settleEase
        const z = -settleEase * 0.48
        envelopeGroup.position.set(-settleEase * 0.08, y, z)
        envelopeGroup.rotation.set(settleEase * 0.085, settleEase * 0.04, -settleEase * 0.055)
        envelopeGroup.visible = true
        for (const m of envFadeMaterials) m.opacity = 1
      }
    }

    // 悬停/拖拽阻尼姿态 + 影棚主光动态扫过烫金与棉纸法线
    const idleRx = isHovered || dragging.value || reduce ? 0 : 0.03 + Math.sin(elapsed * 0.72) * 0.028
    const idleRy = isHovered || dragging.value || reduce ? 0 : Math.sin(elapsed * 0.56) * 0.075
    const goalRx = isHovered || dragging.value ? targetRx : idleRx
    const goalRy = isHovered || dragging.value ? targetRy : idleRy

    const damp = dragging.value ? 0.22 : 0.085
    currentRx += (goalRx - currentRx) * damp
    currentRy += (goalRy - currentRy) * damp

    if (stageGroup) {
      stageGroup.rotation.x = currentRx + (1 - enterEase) * 0.18
      stageGroup.rotation.y = currentRy + (1 - enterEase) * -0.22
      stageGroup.position.y = (reduce ? 0 : Math.sin(elapsed * 1.05) * 0.028) - (1 - enterEase) * 0.22
      const sc = 0.88 + 0.12 * enterEase
      stageGroup.scale.setScalar(sc)
    }

    // 主光随光标微调入射角度，在烫金细线与棉纸纤维上扫出真实金属流光
    const goalLx = isHovered || dragging.value ? targetLightX : Math.sin(elapsed * 0.62) * 0.65
    const goalLy = isHovered || dragging.value ? targetLightY : Math.cos(elapsed * 0.48) * 0.35
    currentLightX += (goalLx - currentLightX) * 0.08
    currentLightY += (goalLy - currentLightY) * 0.08
    if (keyLight) {
      keyLight.position.set(-2.6 + currentLightX * 1.5, 3.8 + currentLightY * 0.9, 5.2)
    }

    // 3D 暖金微尘缓慢飘游
    if (dustPoints && !reduce) {
      const attr = dustPoints.geometry.getAttribute('position')
      for (let i = 0; i < attr.count; i++) {
        let y = attr.getY(i) + 0.002
        const x = attr.getX(i) + Math.sin(elapsed * 0.55 + i * 1.4) * 0.0008
        if (y > 1.9) y = -1.9
        attr.setXY(i, x, y)
      }
      attr.needsUpdate = true
    }

    renderer.render(scene, camera)
    rafId = requestAnimationFrame(tick)
  }

  rafId = requestAnimationFrame(tick)
}

/* ---------- 悬停赏光与按住拖拽 3D 环视 ---------- */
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
  const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2
  const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2
  targetLightX = nx
  targetLightY = -ny

  if (dragging.value) {
    const dx = e.clientX - dragStartX
    const dy = e.clientY - dragStartY
    if (Math.hypot(dx, dy) > 5) dragMoved = true
    targetRy = Math.max(-0.85, Math.min(0.85, dragOriginRy + dx * 0.006))
    targetRx = Math.max(-0.48, Math.min(0.48, dragOriginRx + dy * 0.005))
    return
  }
  targetRy = nx * 0.24
  targetRx = 0.03 + ny * 0.16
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
  // 非拖拽轻点：Raycaster 精准判定是否点击在邀请函与可见信封以外的空白区
  if (webglReady.value && camera && cardBlockMesh && canvasEl.value) {
    const rect = canvasEl.value.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) {
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointerNdc, camera)
      const targets = [cardBlockMesh]
      if (envelopeGroup?.visible) targets.push(...envHitMeshes)
      const hits = raycaster.intersectObjects(targets, false)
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
  targetRx = 0.03
  targetRy = 0
}

watch(
  () => [props.text, props.wheelName, props.badge, props.glowColor],
  () => {
    rebuildInvitationCard()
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
  for (const t of dynamicCardTextures) {
    try { t?.dispose?.() } catch {}
  }
  dynamicCardTextures = []
  for (const d of disposables) {
    try { d.dispose?.() } catch {}
  }
  disposables.length = 0
  envHitMeshes = []
  envFadeMaterials = []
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
    class="cw-theater3d-wrap"
    :class="{ dragging, ready: webglReady }"
    :data-camera-z="cameraZ"
    :data-layout="compact ? 'drawer-card' : 'modal-layered'"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @pointerleave="onPointerLeave"
  >
    <canvas ref="canvasEl" class="cw-theater3d-canvas" aria-label="3D 歌剧院火漆信封抽出邀请函"></canvas>
    <!-- WebGL 不可用时的横版 3:2 暖象牙棉纸邀请函兜底 -->
    <div v-if="!webglReady" class="cw-holo3d-fallback is-playbill">
      <small>{{ wheelName }}</small>
      <strong>{{ text }}</strong>
    </div>
  </div>
</template>
