<!-- 幻流星仪转盘本体组件：
     - 高清 DPR Canvas 绘制 72 格精密外刻度环 + 原色高保真扇区 + WCAG 相对亮度自适应清晰文字；
     - 5 种标杆级盘面特种材质动画（鎏金浮雕 / 宇宙星尘 / 液态幻彩 / 碎箔星辉 / 绯焰秘纹），无特效时 0 后台 RAF 消耗；
     - 临近命中特效词条前 ~0.85s 触发「渐进前兆蓄力（The Tell）」，菱针与外环渐染稀有光色 + 末段泛音；
     - 悬停转盘圆形外边缘（26px 环形感应带）拖拽自由调节大小，双击复位；12 点钟菱针 + 双环呼吸盘心「启 / 止」。 -->
<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  POINTER_ANGLE,
  TWO_PI,
  itemHasIdleFx,
  itemHasRevealFx,
  normalizeAngle,
  normalizeHexColor,
  parseHexRgb,
  pickContrastInk,
  pickWeightedSlice,
  resolveItemFxSound,
  resolveItemGlowColor,
  sliceAtRotation
} from '../../../../../services/character-wheel-model.js'
import { playWheelLand, playWheelTick, unlockWheelAudio } from '../../../../../services/character-wheel-audio.js'
import { drawPreciousSector } from '../../../../../services/character-wheel-materials.js'

const props = defineProps({
  slices: { type: Array, default: () => [] },
  wheelKey: { type: String, default: '' },
  muted: { type: Boolean, default: false },
  disabled: { type: Boolean, default: false },
  landedItemId: { type: String, default: '' },
  resizable: { type: Boolean, default: true },
  minSize: { type: Number, default: 240 },
  maxSize: { type: Number, default: 520 },
  customSize: { type: Number, default: null }
})

const emit = defineEmits(['spin-start', 'spin-end', 'resize', 'resize-end', 'reset-size'])

const stageEl = ref(null)
const canvasEl = ref(null)
const rotation = ref(0)
const spinning = ref(false)
const pointerKick = ref(false)
const activeHoverLabel = ref('')
const activeSliceIndex = ref(-1)

// 减速期前兆暗示（The Tell）：0 ~ 1
const tellLevel = ref(0)
const tellColor = ref('#f3c753')

// 圆形外边缘拖拽缩放状态
const edgeHover = ref(false)
const edgeResizing = ref(false)
const edgeCursor = ref('pointer')
const liveDiameter = ref(0)

let rafId = 0
let fxRafId = 0
let idleRafId = 0
let lastIdleDraw = 0
let kickTimer = 0
let fallbackTimer = 0
let spinCtx = null
let resizeObserver = null
let burstState = null
let suppressNextClick = false
let activePointerId = null
let lastResizedDiameter = 0
let cachedMetrics = { cx: 150, cy: 150, outerR: 143, cssSize: 300 }

const isEmpty = computed(() => !props.slices || props.slices.length === 0)
const hasIdleFx = computed(() => (props.slices || []).some((s) => itemHasIdleFx(s.item)))

const stageStyle = computed(() => {
  const style = {}
  if (props.customSize) style['--cw-wheel-custom'] = `${props.customSize}px`
  if (tellLevel.value > 0.01) {
    style['--cw-tell-color'] = tellColor.value
    style['--cw-tell-level'] = tellLevel.value.toFixed(3)
  }
  return Object.keys(style).length ? style : null
})

function easeOutQuint(t) {
  return 1 - Math.pow(1 - t, 5)
}

function smoothstep(x) {
  const c = Math.max(0, Math.min(1, x))
  return c * c * (3 - 2 * c)
}

function reducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function rgbaOf(hex, alpha) {
  const { r, g, b } = parseHexRgb(hex)
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`
}

function drawFourPointStar(ctx, x, y, r, color) {
  ctx.save()
  ctx.translate(x, y)
  ctx.beginPath()
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4
    const rad = i % 2 === 0 ? r : r * 0.34
    const px = Math.cos(a) * rad
    const py = Math.sin(a) * rad
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
  ctx.restore()
}

function triggerPointerKick(velRatio, anticipation = 0) {
  pointerKick.value = true
  clearTimeout(kickTimer)
  kickTimer = setTimeout(() => {
    pointerKick.value = false
  }, 72)
  if (!props.muted) playWheelTick(velRatio, anticipation)
}

function truncateText(ctx, text, maxWidth) {
  const s = String(text || '').trim()
  if (!s) return ''
  if (ctx.measureText(s).width <= maxWidth) return s
  let lo = 1
  let hi = s.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (ctx.measureText(s.slice(0, mid) + '…').width <= maxWidth) lo = mid
    else hi = mid - 1
  }
  return s.slice(0, Math.max(1, lo)) + '…'
}

/**
 * 智能单/双行排版：
 * - 单行放得下直接单行绘制；
 * - 放不下且扇区弧高允许时自动平分两行，避免长词条被截断。
 */
function layoutSliceLines(ctx, text, maxWidth, baseFontSize, arcHeight, weight) {
  const s = String(text || '').trim()
  if (!s) return { fontSize: baseFontSize, lines: [] }

  const family = '"Microsoft YaHei", "PingFang SC", sans-serif'
  ctx.font = `${weight} ${baseFontSize}px ${family}`
  if (ctx.measureText(s).width <= maxWidth) {
    return { fontSize: baseFontSize, lines: [s] }
  }

  const compactSize = Math.max(10.5, baseFontSize - 1.5)
  ctx.font = `${weight} ${compactSize}px ${family}`
  if (ctx.measureText(s).width <= maxWidth) {
    return { fontSize: compactSize, lines: [s] }
  }

  const twoLineSize = Math.max(10, Math.min(compactSize, arcHeight * 0.34))
  if (arcHeight >= twoLineSize * 2.25 && s.length >= 5) {
    ctx.font = `${weight} ${twoLineSize}px ${family}`
    const mid = Math.ceil(s.length / 2)
    const first = s.slice(0, mid)
    const second = s.slice(mid)
    return {
      fontSize: twoLineSize,
      lines: [truncateText(ctx, first, maxWidth), truncateText(ctx, second, maxWidth)]
    }
  }

  return { fontSize: compactSize, lines: [truncateText(ctx, s, maxWidth)] }
}

function spawnLandingBurst(slice) {
  if (!slice || reducedMotion()) return
  cancelAnimationFrame(fxRafId)
  const isSpecial = itemHasRevealFx(slice.item) || itemHasIdleFx(slice.item)
  const glowHex = isSpecial ? resolveItemGlowColor(slice.item) : '#d6f0e2'
  const count = isSpecial ? 36 : 14
  const particles = []
  for (let i = 0; i < count; i++) {
    const spread = isSpecial ? Math.min(Math.max(slice.span * 1.25, 0.9), 1.7) : Math.min(slice.span * 0.9, 0.72)
    const angle = POINTER_ANGLE + (Math.random() - 0.5) * spread
    particles.push({
      angle,
      speed: isSpecial ? 18 + Math.random() * 44 : 14 + Math.random() * 26,
      drift: (Math.random() - 0.5) * (isSpecial ? 0.26 : 0.14),
      size: isSpecial ? 1.8 + Math.random() * 2.4 : 1.2 + Math.random() * 1.6,
      delay: Math.random() * 0.14,
      foil: isSpecial && i % 2 === 0,
      tilt: Math.random() * Math.PI,
      tiltSpeed: (Math.random() - 0.5) * 12,
      hueShift: slice.item?.fx?.revealEffect === 'polychrome-card' || slice.item?.fx?.idleEffect === 'polychrome'
        ? Math.floor(Math.random() * 360)
        : -1
    })
  }
  const start = performance.now()
  const duration = isSpecial ? 1080 : 820
  burstState = { start, duration, slice, particles, progress: 0, isSpecial, glowHex }

  const step = (now) => {
    if (!burstState) return
    const p = Math.min(1, Math.max(0, (now - burstState.start) / burstState.duration))
    burstState.progress = p
    drawWheel(now / 1000)
    if (p < 1) {
      fxRafId = requestAnimationFrame(step)
    } else {
      burstState = null
      drawWheel(now / 1000)
      syncIdleLoop()
    }
  }
  fxRafId = requestAnimationFrame(step)
}

function drawWheel(nowSec = performance.now() / 1000) {
  const canvas = canvasEl.value
  if (!canvas) return
  const rect = canvas.getBoundingClientRect()
  const cssSize = Math.max(180, Math.floor(Math.min(rect.width || 320, rect.height || 320)))
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const targetPx = Math.round(cssSize * dpr)
  if (canvas.width !== targetPx || canvas.height !== targetPx) {
    canvas.width = targetPx
    canvas.height = targetPx
  }

  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.save()
  ctx.scale(dpr, dpr)
  ctx.clearRect(0, 0, cssSize, cssSize)

  const cx = cssSize / 2
  const cy = cssSize / 2
  // 鸣潮 × 明日方舟极简精密终端环比例（彻底去除巴洛克雕花外环，扩大有效扇区呼吸空间）
  const outerR = cssSize * 0.484
  const orbitR = cssSize * 0.495
  const tickOuterR = outerR - 1.5
  const bezelR = cssSize * 0.453
  const wheelR = cssSize * 0.447
  const hubR = Math.max(21, Math.min(31, wheelR * 0.162))
  cachedMetrics = { cx, cy, outerR, cssSize }

  const ant = tellLevel.value
  const antColor = tellColor.value

  // 1. 极克制外围呼吸光晕（仅前兆蓄力期柔和点亮稀有色，静止态零杂光）
  if (ant > 0.02) {
    const pulse = 0.86 + 0.14 * Math.sin(nowSec * 14)
    const halo = ctx.createRadialGradient(cx, cy, wheelR * 0.82, cx, cy, orbitR + 4)
    halo.addColorStop(0, rgbaOf(antColor, 0.22 * ant * pulse))
    halo.addColorStop(0.76, rgbaOf(antColor, 0.14 * ant * pulse))
    halo.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.beginPath()
    ctx.arc(cx, cy, orbitR + 4, 0, TWO_PI)
    ctx.fillStyle = halo
    ctx.fill()
  }

  // 2. 外围双段极细断弧轨道 + 45° 对角工业微准星（鸣潮终端感）
  ctx.save()
  ctx.translate(cx, cy)
  const orbitColor = ant > 0.05
    ? rgbaOf(antColor, 0.55 + ant * 0.35)
    : (edgeHover.value || edgeResizing.value ? 'rgba(186, 214, 198, 0.65)' : 'rgba(218, 226, 238, 0.18)')
  ctx.lineWidth = edgeHover.value || edgeResizing.value ? 1.4 : 0.9
  ctx.strokeStyle = orbitColor
  const arcSpan = Math.PI * 0.64
  ctx.beginPath()
  ctx.arc(0, 0, orbitR, -arcSpan / 2, arcSpan / 2)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, orbitR, Math.PI - arcSpan / 2, Math.PI + arcSpan / 2)
  ctx.stroke()

  // 45° / 135° / 225° / 315° 四对角微型工业准星短线
  ctx.lineWidth = 1
  ctx.strokeStyle = ant > 0.05 ? rgbaOf(antColor, 0.72) : 'rgba(232, 200, 130, 0.42)'
  for (let q = 0; q < 4; q++) {
    const qa = Math.PI / 4 + (q * Math.PI) / 2
    ctx.beginPath()
    ctx.moveTo(Math.cos(qa) * (outerR + 0.5), Math.sin(qa) * (outerR + 0.5))
    ctx.lineTo(Math.cos(qa) * (orbitR + 1.5), Math.sin(qa) * (orbitR + 1.5))
    ctx.stroke()
  }

  // 3. 哑光暗玻璃精密刻度底环（极简冷峻，零巴洛克花纹）
  ctx.beginPath()
  ctx.arc(0, 0, outerR, 0, TWO_PI)
  ctx.fillStyle = 'rgba(13, 13, 21, 0.88)'
  ctx.fill()
  ctx.lineWidth = ant > 0.05 ? 1.2 + ant * 0.9 : (edgeHover.value || edgeResizing.value ? 1.5 : 0.95)
  ctx.strokeStyle = ant > 0.05
    ? rgbaOf(antColor, 0.72 + ant * 0.28)
    : edgeHover.value || edgeResizing.value
      ? 'rgba(186, 214, 198, 0.85)'
      : 'rgba(222, 230, 242, 0.24)'
  ctx.stroke()

  // 72 格利落几何短刻度（4 方位香槟金主标 + 12 方位冷银中标 + 微刻度）
  const tickCount = 72
  for (let t = 0; t < tickCount; t++) {
    const a = (t / tickCount) * TWO_PI - Math.PI / 2
    const isCardinal = t % 18 === 0
    const isMajor = t % 6 === 0
    const len = isCardinal ? 5.6 : isMajor ? 3.6 : 1.9
    const r1 = tickOuterR - 0.5
    const r0 = r1 - len
    ctx.beginPath()
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0)
    ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1)
    ctx.lineWidth = isCardinal ? 1.35 : isMajor ? 0.9 : 0.65
    if (ant > 0.08 && (isCardinal || isMajor)) {
      ctx.strokeStyle = rgbaOf(antColor, isCardinal ? 0.65 + ant * 0.35 : 0.32 + ant * 0.45)
    } else {
      ctx.strokeStyle = isCardinal
        ? 'rgba(232, 200, 128, 0.88)'
        : isMajor
          ? 'rgba(226, 234, 246, 0.46)'
          : 'rgba(204, 214, 230, 0.18)'
    }
    ctx.stroke()
  }

  // 内表圈极细冷银嵌边
  ctx.beginPath()
  ctx.arc(0, 0, bezelR, 0, TWO_PI)
  ctx.lineWidth = 0.85
  ctx.strokeStyle = ant > 0.05 ? rgbaOf(antColor, 0.58) : 'rgba(222, 230, 242, 0.20)'
  ctx.stroke()
  ctx.restore()

  if (!props.slices.length) {
    ctx.beginPath()
    ctx.arc(cx, cy, wheelR, 0, TWO_PI)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.04)'
    ctx.fill()
    ctx.fillStyle = 'rgba(244, 238, 250, 0.86)'
    ctx.font = '500 13px "Noto Serif SC", "Songti SC", serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('暂无可抽词条', cx, cy - 8)
    ctx.font = '11.5px "Microsoft YaHei", sans-serif'
    ctx.fillStyle = 'rgba(218, 210, 230, 0.65)'
    ctx.fillText('请编辑轮盘或复原已排除项', cx, cy + 14)
    ctx.restore()
    return
  }

  const slices = props.slices
  const rot = rotation.value
  const landedId = !spinning.value ? props.landedItemId : ''

  // 3. 旋转扇区主体（用户自选原色高保真 + 5 种盘面特种材质 + WCAG 自动明暗对比文字）
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(rot)

  for (let i = 0; i < slices.length; i++) {
    const s = slices[i]
    const isLanded = Boolean(landedId && s.item.id === landedId)
    const isChase = spinning.value && i === activeSliceIndex.value
    const baseHex = normalizeHexColor(s.color)
    const contrast = pickContrastInk(baseHex)
    const hasPreciousIdle = itemHasIdleFx(s.item)
    const hasSpecial = hasPreciousIdle || Boolean(s.item?.fx?.badge)
    const glowHex = hasSpecial ? resolveItemGlowColor(s.item) : '#d6f0e2'

    if (hasPreciousIdle) {
      // 强材质覆写：实心锻金扭索 / 深空星图 / Balatro 液态暗铬油膜 / Voronoi 冰裂微晶 / 黑曜石熔岩秘纹 + 双轨微雕镶边与晶冠铭牌
      drawPreciousSector(ctx, s, wheelR, hubR, nowSec, rot, i, glowHex)

      // 命中或旋转经过时叠加轻柔高光脉冲，保持清晰交互反馈
      if (isLanded || isChase) {
        ctx.save()
        ctx.beginPath()
        ctx.moveTo(0, 0)
        ctx.arc(0, 0, wheelR, s.startAngle, s.endAngle)
        ctx.closePath()
        ctx.fillStyle = isLanded ? 'rgba(255, 250, 232, 0.16)' : 'rgba(255, 255, 255, 0.10)'
        ctx.fill()
        ctx.restore()
      }
    } else {
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.arc(0, 0, wheelR, s.startAngle, s.endAngle)
      ctx.closePath()
      ctx.fillStyle = baseHex
      ctx.fill()

      // 普通扇区：轻柔通透径向釉面光泽（忠实保留用户自选原色）
      const glaze = ctx.createRadialGradient(0, 0, hubR * 0.7, 0, 0, wheelR)
      if (isLanded) {
        glaze.addColorStop(0, contrast.isLight ? 'rgba(255, 255, 255, 0.16)' : 'rgba(216, 244, 230, 0.24)')
        glaze.addColorStop(0.65, contrast.isLight ? 'rgba(255, 255, 255, 0.08)' : 'rgba(202, 236, 218, 0.18)')
        glaze.addColorStop(1, 'rgba(255, 255, 255, 0.24)')
      } else if (isChase) {
        glaze.addColorStop(0, 'rgba(255, 255, 255, 0.06)')
        glaze.addColorStop(0.75, 'rgba(255, 255, 255, 0.12)')
        glaze.addColorStop(1, 'rgba(255, 255, 255, 0.16)')
      } else {
        glaze.addColorStop(0, 'rgba(12, 9, 22, 0.12)')
        glaze.addColorStop(0.58, 'rgba(255, 255, 255, 0.04)')
        glaze.addColorStop(1, 'rgba(255, 255, 255, 0.09)')
      }
      ctx.fillStyle = glaze
      ctx.fill()
    }

    // 清晰精致扇区分隔线（极简 0.8px 工业细线）
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.arc(0, 0, wheelR, s.startAngle, s.endAngle)
    ctx.closePath()
    ctx.strokeStyle = isLanded
      ? (hasSpecial ? glowHex : 'rgba(218, 245, 230, 0.88)')
      : hasPreciousIdle
        ? 'rgba(226, 234, 246, 0.20)'
        : contrast.isLight
          ? 'rgba(24, 19, 38, 0.20)'
          : 'rgba(255, 255, 255, 0.20)'
    ctx.lineWidth = isLanded ? 1.5 : 0.8
    ctx.stroke()

    // 命中扇区外弧亮边
    if (isLanded) {
      ctx.beginPath()
      ctx.arc(0, 0, wheelR - 1.2, s.startAngle, s.endAngle)
      ctx.lineWidth = 2.8
      ctx.strokeStyle = hasSpecial ? glowHex : '#d6f0e2'
      ctx.stroke()
    }

    // 仅设徽标但未开盘面材质时，保留极简微菱点
    if (hasSpecial && !hasPreciousIdle) {
      const mx = Math.cos(s.midAngle) * (wheelR - 6)
      const my = Math.sin(s.midAngle) * (wheelR - 6)
      ctx.save()
      ctx.translate(mx, my)
      ctx.beginPath()
      ctx.moveTo(0, -2.6)
      ctx.lineTo(1.9, 0)
      ctx.lineTo(0, 2.6)
      ctx.lineTo(-1.9, 0)
      ctx.closePath()
      ctx.fillStyle = contrast.isLight ? '#181326' : '#f4e4bc'
      ctx.fill()
      ctx.restore()
    }

    // 扇区高对比现代排版（特殊暗玻璃扇区彻底去除粗黑描边，回归鸣潮/方舟式锐利干净无衬线字排）
    const textRadiusOuter = wheelR - (hasPreciousIdle ? 16 : hasSpecial ? 12 : 9)
    const textRadiusInner = hubR + 9
    const maxTextWidth = Math.max(44, textRadiusOuter - textRadiusInner)
    const arcHeight = Math.max(14, s.span * (wheelR * 0.64))
    const baseSize = Math.max(11, Math.min(14.5, Math.floor(arcHeight * 0.54), slices.length > 14 ? 12 : 14))
    const weight = isLanded ? 600 : 500
    const { fontSize, lines } = layoutSliceLines(ctx, s.item.text, maxTextWidth, baseSize, arcHeight, weight)

    const screenAngle = normalizeAngle(rot + s.midAngle)
    const flipText = screenAngle > Math.PI / 2 && screenAngle < (Math.PI * 3) / 2

    ctx.save()
    ctx.rotate(s.midAngle)
    if (flipText) ctx.rotate(Math.PI)
    ctx.font = `${weight} ${fontSize}px "Microsoft YaHei", "PingFang SC", sans-serif`
    ctx.textAlign = flipText ? 'left' : 'right'
    ctx.textBaseline = 'middle'

    const xAnchor = flipText ? -textRadiusOuter : textRadiusOuter
    const drawTextLine = (str, yPos) => {
      if (hasPreciousIdle) {
        const kind = s.item?.fx?.idleEffect
        ctx.fillStyle =
          kind === 'gold-foil'
            ? '#fbf3de'
            : kind === 'cosmos-holo'
              ? '#edf8ff'
              : kind === 'arcane-ember'
                ? '#fff0f3'
                : '#f6f8fc'
        ctx.shadowColor = 'rgba(4, 4, 10, 0.52)'
        ctx.shadowBlur = 4
        ctx.shadowOffsetY = 1
        ctx.fillText(str, xAnchor, yPos)
      } else {
        ctx.fillStyle = isLanded ? contrast.ink : contrast.mutedInk
        ctx.shadowColor = contrast.shadow
        ctx.shadowBlur = contrast.isLight ? 2.5 : 3.5
        ctx.shadowOffsetY = contrast.isLight ? 0.5 : 0.8
        ctx.fillText(str, xAnchor, yPos)
      }
    }

    if (lines.length === 1) {
      drawTextLine(lines[0], 0)
    } else if (lines.length >= 2) {
      const lineGap = fontSize * 1.14
      drawTextLine(lines[0], -lineGap / 2)
      drawTextLine(lines[1], lineGap / 2)
    }
    ctx.restore()
  }

  // 外缘极细几何节点
  for (let i = 0; i < slices.length; i++) {
    const angle = slices[i].startAngle
    const px = Math.cos(angle) * (wheelR - 1.2)
    const py = Math.sin(angle) * (wheelR - 1.2)
    ctx.beginPath()
    ctx.arc(px, py, 1.15, 0, TWO_PI)
    ctx.fillStyle = 'rgba(226, 234, 246, 0.55)'
    ctx.fill()
  }

  ctx.restore()

  // 4. 落定弧光涟漪 + 物理翻滚碎箔与星尘
  if (burstState) {
    const p = burstState.progress
    const alpha = Math.pow(1 - p, 1.55)
    const expandR = wheelR + p * (burstState.isSpecial ? 22 : 14)
    const arcHalf = Math.min(burstState.slice.span * (burstState.isSpecial ? 0.72 : 0.52), burstState.isSpecial ? 0.78 : 0.45)

    ctx.save()
    ctx.translate(cx, cy)
    ctx.beginPath()
    ctx.arc(0, 0, expandR, POINTER_ANGLE - arcHalf, POINTER_ANGLE + arcHalf)
    ctx.lineWidth = (burstState.isSpecial ? 3.2 : 2.4) * (1 - p * 0.55)
    ctx.strokeStyle = rgbaOf(burstState.glowHex, alpha * 0.88)
    ctx.stroke()

    if (burstState.isSpecial) {
      ctx.beginPath()
      ctx.arc(0, 0, wheelR + p * 12, POINTER_ANGLE - arcHalf * 0.8, POINTER_ANGLE + arcHalf * 0.8)
      ctx.lineWidth = 1.6 * (1 - p * 0.45)
      ctx.strokeStyle = `rgba(255, 252, 236, ${(alpha * 0.72).toFixed(3)})`
      ctx.stroke()
    }

    for (const pt of burstState.particles) {
      const lp = Math.max(0, (p - pt.delay) / Math.max(0.1, 1 - pt.delay))
      if (lp <= 0 || lp >= 1) continue
      const pr = wheelR - 2 + pt.speed * Math.pow(lp, 0.72)
      const pa = pt.angle + pt.drift * lp
      const paAlpha = Math.sin(lp * Math.PI) * 0.92
      const px = Math.cos(pa) * pr
      const py = Math.sin(pa) * pr
      const fill = pt.hueShift >= 0
        ? `hsla(${pt.hueShift}, 92%, 74%, ${paAlpha.toFixed(3)})`
        : rgbaOf(burstState.glowHex, paAlpha)

      if (pt.foil) {
        ctx.save()
        ctx.translate(px, py)
        ctx.rotate(pt.tilt + pt.tiltSpeed * lp)
        const scaleY = Math.max(0.25, Math.abs(Math.cos(pt.tilt + pt.tiltSpeed * lp * 1.4)))
        ctx.scale(1, scaleY)
        ctx.fillStyle = fill
        ctx.fillRect(-pt.size * 1.1, -pt.size * 0.6, pt.size * 2.2, pt.size * 1.2)
        ctx.restore()
      } else {
        ctx.beginPath()
        ctx.arc(px, py, pt.size * (1 - lp * 0.35), 0, TWO_PI)
        ctx.fillStyle = fill
        ctx.fill()
      }
    }
    ctx.restore()
  }

  // 5. 内枢轴双层同心细环
  ctx.beginPath()
  ctx.arc(cx, cy, hubR + 3.5, 0, TWO_PI)
  ctx.fillStyle = 'rgba(18, 14, 28, 0.92)'
  ctx.fill()
  ctx.lineWidth = 1
  ctx.strokeStyle = ant > 0.05 ? rgbaOf(antColor, 0.65) : 'rgba(186, 214, 198, 0.48)'
  ctx.stroke()

  ctx.restore()
}

/* ---------- 零消耗按需盘面特效帧循环 ---------- */
function stopIdleLoop() {
  if (idleRafId) {
    cancelAnimationFrame(idleRafId)
    idleRafId = 0
  }
}

function syncIdleLoop() {
  const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden'
  if (!hasIdleFx.value || spinning.value || burstState || reducedMotion() || hidden) {
    stopIdleLoop()
    return
  }
  if (idleRafId) return
  lastIdleDraw = 0
  const loop = (now) => {
    if (!hasIdleFx.value || spinning.value || burstState || reducedMotion() || document.visibilityState === 'hidden') {
      idleRafId = 0
      return
    }
    if (now - lastIdleDraw >= 33) {
      lastIdleDraw = now
      drawWheel(now / 1000)
    }
    idleRafId = requestAnimationFrame(loop)
  }
  idleRafId = requestAnimationFrame(loop)
}

function onVisibilityChange() {
  syncIdleLoop()
}

/* ---------- 圆形外边缘拖拽缩放命中与手势 ---------- */
function hitTestEdge(clientX, clientY) {
  if (!props.resizable || !canvasEl.value) return { onEdge: false, cursor: 'pointer', dist: 0 }
  const rect = canvasEl.value.getBoundingClientRect()
  const x = clientX - rect.left
  const y = clientY - rect.top
  const cx = rect.width / 2
  const cy = rect.height / 2
  const outerR = Math.min(rect.width, rect.height) * 0.482
  const dx = x - cx
  const dy = y - cy
  const dist = Math.hypot(dx, dy)

  if (dy < -outerR + 22 && Math.abs(dx) < 18) {
    return { onEdge: false, cursor: 'pointer', dist }
  }

  const onEdge = Math.abs(dist - outerR) <= 15
  if (!onEdge) return { onEdge: false, cursor: 'pointer', dist }

  const deg = (normalizeAngle(Math.atan2(dy, dx)) * 180) / Math.PI
  let cursor = 'ew-resize'
  if ((deg >= 22.5 && deg < 67.5) || (deg >= 202.5 && deg < 247.5)) cursor = 'nwse-resize'
  else if ((deg >= 67.5 && deg < 112.5) || (deg >= 247.5 && deg < 292.5)) cursor = 'ns-resize'
  else if ((deg >= 112.5 && deg < 157.5) || (deg >= 292.5 && deg < 337.5)) cursor = 'nesw-resize'
  return { onEdge: true, cursor, dist }
}

function onCanvasPointerMove(e) {
  if (edgeResizing.value) {
    const rect = canvasEl.value.getBoundingClientRect()
    const cx = rect.left + rect.width / 2
    const cy = rect.top + rect.height / 2
    const dist = Math.hypot(e.clientX - cx, e.clientY - cy)
    const rawDiameter = Math.round((dist + 7) * 2)
    const clamped = Math.max(props.minSize, Math.min(props.maxSize, rawDiameter))
    lastResizedDiameter = clamped
    liveDiameter.value = clamped
    emit('resize', clamped)
    return
  }

  const hit = hitTestEdge(e.clientX, e.clientY)
  if (edgeHover.value !== hit.onEdge) {
    edgeHover.value = hit.onEdge
    if (hit.onEdge) liveDiameter.value = Math.round(cachedMetrics.cssSize)
    drawWheel()
  }
  edgeCursor.value = hit.cursor
}

function onCanvasPointerLeave() {
  if (edgeResizing.value) return
  if (edgeHover.value) {
    edgeHover.value = false
    drawWheel()
  }
  edgeCursor.value = 'pointer'
}

function onCanvasPointerDown(e) {
  if (e.button !== 0) return
  const hit = hitTestEdge(e.clientX, e.clientY)
  if (!hit.onEdge) return
  e.preventDefault()
  e.stopPropagation()
  edgeResizing.value = true
  edgeHover.value = true
  edgeCursor.value = hit.cursor
  suppressNextClick = true
  activePointerId = e.pointerId
  lastResizedDiameter = Math.round(cachedMetrics.cssSize)
  liveDiameter.value = lastResizedDiameter
  document.body.style.userSelect = 'none'
  try {
    canvasEl.value?.setPointerCapture?.(e.pointerId)
  } catch {
    // 合成事件无活跃 pointerId 时静默兼容
  }
  drawWheel()
}

function finishEdgeResize() {
  if (!edgeResizing.value) return
  edgeResizing.value = false
  document.body.style.userSelect = ''
  if (activePointerId !== null) {
    try {
      canvasEl.value?.releasePointerCapture?.(activePointerId)
    } catch {}
    activePointerId = null
  }
  emit('resize-end', lastResizedDiameter)
  drawWheel()
}

function onCanvasDblClick(e) {
  const hit = hitTestEdge(e.clientX, e.clientY)
  if (!hit.onEdge) return
  e.preventDefault()
  e.stopPropagation()
  suppressNextClick = true
  edgeHover.value = false
  edgeCursor.value = 'pointer'
  emit('reset-size')
  drawWheel()
}

function finalizeSpin(ctxObj) {
  if (!ctxObj || ctxObj.done) return
  ctxObj.done = true
  cancelAnimationFrame(rafId)
  clearTimeout(fallbackTimer)
  rafId = 0
  fallbackTimer = 0
  rotation.value = ctxObj.targetRotation
  spinning.value = false
  activeSliceIndex.value = -1
  tellLevel.value = 0
  spinCtx = null
  const landed = sliceAtRotation(props.slices, rotation.value) || ctxObj.picked.slice
  activeHoverLabel.value = landed?.item?.text || ''
  drawWheel()
  if (!props.muted) {
    playWheelLand(resolveItemFxSound(landed?.item?.fx))
  }
  spawnLandingBurst(landed)
  emit('spin-end', {
    item: landed.item,
    sliceIndex: landed.index
  })
  ctxObj.resolve?.({ item: landed.item, sliceIndex: landed.index })
}

function quickFinish() {
  if (spinCtx && !spinCtx.done) {
    finalizeSpin(spinCtx)
  }
}

function spin({ durationMs } = {}) {
  if (props.disabled || isEmpty.value) return Promise.resolve(null)
  if (spinning.value) {
    quickFinish()
    return Promise.resolve(null)
  }

  unlockWheelAudio()
  stopIdleLoop()
  burstState = null
  cancelAnimationFrame(fxRafId)

  const picked = pickWeightedSlice(props.slices, rotation.value)
  if (!picked) return Promise.resolve(null)

  const defaultDur = reducedMotion() ? 420 : 3500
  const duration = Math.max(320, Number(durationMs) || defaultDur)
  const startRotation = rotation.value
  const totalDelta = picked.targetRotation - startRotation
  const startTime = performance.now()
  let lastSliceIdx = sliceAtRotation(props.slices, startRotation)?.index ?? -1

  // 是否启用停稳前 ~0.85s 渐进前兆蓄力（The Tell）
  const willTell = itemHasRevealFx(picked.item) && !reducedMotion() && duration >= 1000
  tellLevel.value = 0
  if (willTell) {
    tellColor.value = resolveItemGlowColor(picked.item)
  }

  spinning.value = true
  emit('spin-start')

  return new Promise((resolve) => {
    const ctxObj = {
      done: false,
      picked,
      targetRotation: picked.targetRotation,
      resolve
    }
    spinCtx = ctxObj

    const tick = (now) => {
      if (ctxObj.done) return
      const elapsed = now - startTime
      const t = Math.min(1, Math.max(0, elapsed / duration))
      const eased = easeOutQuint(t)
      rotation.value = startRotation + totalDelta * eased

      if (willTell && t >= 0.74) {
        tellLevel.value = smoothstep((t - 0.74) / 0.26)
      }

      const curSlice = sliceAtRotation(props.slices, rotation.value)
      if (curSlice && curSlice.index !== lastSliceIdx) {
        lastSliceIdx = curSlice.index
        activeSliceIndex.value = curSlice.index
        activeHoverLabel.value = curSlice.item.text
        const velRatio = Math.pow(1 - t, 2.2)
        triggerPointerKick(velRatio, tellLevel.value)
      }

      drawWheel(now / 1000)

      if (t >= 1) {
        finalizeSpin(ctxObj)
        return
      }
      rafId = requestAnimationFrame(tick)
    }

    rafId = requestAnimationFrame(tick)
    fallbackTimer = setTimeout(() => {
      if (!ctxObj.done) finalizeSpin(ctxObj)
    }, duration + 450)
  })
}

function onCanvasClick() {
  if (suppressNextClick) {
    suppressNextClick = false
    return
  }
  onCenterClick()
}

function onCenterClick() {
  if (spinning.value) {
    quickFinish()
  } else {
    void spin()
  }
}

watch(
  () => [props.slices, props.landedItemId, props.customSize],
  () => {
    if (!spinning.value) {
      drawWheel()
      syncIdleLoop()
    }
  },
  { deep: true }
)

watch(
  () => props.wheelKey,
  () => {
    if (spinning.value) quickFinish()
    stopIdleLoop()
    burstState = null
    tellLevel.value = 0
    cancelAnimationFrame(fxRafId)
    rotation.value = normalizeAngle(rotation.value)
    activeHoverLabel.value = ''
    activeSliceIndex.value = -1
    drawWheel()
    syncIdleLoop()
  }
)

onMounted(() => {
  drawWheel()
  syncIdleLoop()
  window.addEventListener('pointerup', finishEdgeResize)
  window.addEventListener('pointercancel', finishEdgeResize)
  document.addEventListener('visibilitychange', onVisibilityChange)
  if (typeof ResizeObserver === 'function' && stageEl.value) {
    resizeObserver = new ResizeObserver(() => drawWheel())
    resizeObserver.observe(stageEl.value)
  }
})

onBeforeUnmount(() => {
  cancelAnimationFrame(rafId)
  cancelAnimationFrame(fxRafId)
  stopIdleLoop()
  clearTimeout(kickTimer)
  clearTimeout(fallbackTimer)
  window.removeEventListener('pointerup', finishEdgeResize)
  window.removeEventListener('pointercancel', finishEdgeResize)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  if (edgeResizing.value) document.body.style.userSelect = ''
  if (spinCtx && !spinCtx.done) {
    spinCtx.done = true
    spinCtx.resolve?.(null)
    spinCtx = null
  }
  resizeObserver?.disconnect()
})

defineExpose({ spin, quickFinish, spinning })
</script>

<template>
  <div
    ref="stageEl"
    class="cw-canvas-stage"
    :class="{
      spinning,
      empty: isEmpty,
      'edge-hover': edgeHover || edgeResizing,
      'custom-sized': !!customSize,
      telling: tellLevel > 0.05
    }"
    :style="stageStyle"
  >
    <!-- 12 点钟鸣潮/方舟极简锋利几何棱针（冷银折面 × 香槟金中脊，零繁复粗描边） -->
    <div class="cw-pointer" :class="{ kick: pointerKick, telling: tellLevel > 0.05 }" aria-hidden="true">
      <svg width="18" height="28" viewBox="0 0 18 28" fill="none">
        <path d="M9 26.5L2.2 6.5L9 2V26.5Z" :fill="tellLevel > 0.15 ? tellColor : '#eef4fa'" />
        <path d="M9 26.5L15.8 6.5L9 2V26.5Z" :fill="tellLevel > 0.15 ? '#fff2c6' : '#9aa8b8'" />
        <path d="M9 2.5V24.5" :stroke="tellLevel > 0.15 ? '#ffffff' : '#e6c57a'" stroke-width="0.9" />
      </svg>
    </div>

    <canvas
      ref="canvasEl"
      class="cw-canvas"
      :style="{ cursor: edgeCursor }"
      role="img"
      :aria-label="'角色随机轮盘，当前共有 ' + slices.length + ' 个有效扇区，拖拽外边缘可调整大小'"
      @pointermove="onCanvasPointerMove"
      @pointerleave="onCanvasPointerLeave"
      @pointerdown="onCanvasPointerDown"
      @dblclick="onCanvasDblClick"
      @click="onCanvasClick"
    ></canvas>

    <!-- 双环呼吸星芒盘心枢轴 -->
    <button
      type="button"
      class="cw-hub-btn"
      :class="{ spinning, telling: tellLevel > 0.05 }"
      :disabled="disabled || isEmpty"
      :title="spinning ? '点击立即落定' : '点击转动星仪（空格键）'"
      :aria-label="spinning ? '立即落定' : '开始抽取'"
      @click.stop="onCenterClick"
    >
      <span class="cw-hub-ring" aria-hidden="true"></span>
      <span class="cw-hub-label">{{ spinning ? '止' : '启' }}</span>
    </button>

    <!-- 边缘拖拽缩放实时尺寸提示 -->
    <div v-if="(edgeHover || edgeResizing) && !spinning" class="cw-resize-badge" aria-live="off">
      {{ liveDiameter }} px · 拖边缘缩放 / 双击复位
    </div>

    <!-- 转动期实时指针略过词条 -->
    <div v-else-if="spinning && activeHoverLabel" class="cw-live-ticker" aria-live="off">
      {{ activeHoverLabel }}
    </div>
  </div>
</template>
