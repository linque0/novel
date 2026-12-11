<!-- 角色随机轮盘 · 高定精修抽中演出组件：
     - 全局 Vue Transition 柔和进退场（280ms 淡入 / 220ms 缩隐淡出）；
     - 统一 60fps RAF 弹簧阻尼倾斜引擎（零 Vue 响应式重渲染 + 优雅呼吸微摇）；
     - 5 套高定演出：
       · cosmos-card：极简精工 Three.js 3D 薄晶牌 + 双纤细金属星环；
       · theater-1999：Three.js 实时 PBR 3D 歌剧院红绒火漆信封抽出烫金棉纸邀请函；
       · cinema-gold：Canvas 贝塞尔鎏金星轨精准汇入中心 + 破晓香槟光晕无缝出卡 + 纤细流金箔丝；
       · hearth-flip：单一双面 preserve-3d 连续 0°→180° 物理翻牌 + 90° 过境瞬间暖金火星爆发；
       · polychrome-card：纯 GPU 合成液态油膜珠光流转 + 细碎棱镜微粒。 -->
<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import OIcon from '../../../../OIcon.vue'
import {
  WHEEL_REVEAL_EFFECT_MAP,
  normalizeHexColor,
  parseHexRgb,
  resolveItemFxSound,
  resolveItemGlowColor
} from '../../../../../services/character-wheel-model.js'
import { playWheelFlipBurst } from '../../../../../services/character-wheel-audio.js'
import CharWheelHolo3D from './CharWheelHolo3D.vue'
import CharWheelTheater3D from './CharWheelTheater3D.vue'
import cardbackImg from '../../../../../assets/latent/char-wheel/cardback-astrolabe.webp'
import goldFiligreeImg from '../../../../../assets/latent/char-wheel/gold-filigree.webp'
import theaterBackdropImg from '../../../../../assets/latent/char-wheel/theater-backdrop.webp'
import polychromeFoilImg from '../../../../../assets/latent/char-wheel/polychrome-foil.webp'

const props = defineProps({
  /** { text, wheelName, color, fx, isPreview } */
  reveal: { type: Object, default: null },
  presentation: { type: String, default: 'drawer' }, // 'drawer' | 'modal'
  mode: { type: String, default: 'inspire' },
  injectTargetName: { type: String, default: '' },
  canSaveSnippet: { type: Boolean, default: true },
  muted: { type: Boolean, default: false }
})

const emit = defineEmits(['close', 'save-snippet', 'copy', 'inject'])

const hostEl = ref(null)
const particleCanvas = ref(null)
const cardTiltEl = ref(null)

// 演出阶段：'intro'（仅大工作台鎏金星陨 430ms 贝塞尔星轨） | 'card'（主展示，含 hearth-flip 双面状态）
const phase = ref('card')
const hearthFlipped = ref(false)
const hovered = ref(false)
let suppressBackdropClose = false

function suppressNextBackdropClose() {
  suppressBackdropClose = true
  setTimeout(() => { suppressBackdropClose = false }, 90)
}

// 60fps RAF 弹簧阻尼倾斜状态（直接写 DOM CSS 变量，零 Vue 重渲染）
const tiltTarget = { rx: 0, ry: 0, mx: 50, my: 46, bgx: 50, bgy: 50, hyp: 0, sx: 0, sy: 18 }
const tiltCur = { rx: 0, ry: 0, mx: 50, my: 46, bgx: 50, bgy: 50, hyp: 0, sx: 0, sy: 18 }

let introTimer = 0
let flipApexTimer = 0
let rafId = 0
let lastTs = 0
let startClock = 0

// Canvas 演出与微粒状态
let particles = []
let ambientMotes = []
let shockwaves = []
let meteorState = null // { start, duration }
let bloomState = null  // { start, duration, color }

const revealKind = computed(() => props.reveal?.fx?.revealEffect || 'cosmos-card')
const isModal = computed(() => props.presentation === 'modal')
const isCinema = computed(() => isModal.value && (revealKind.value === 'cinema-gold' || revealKind.value === 'theater-1999'))
const glowHex = computed(() => resolveItemGlowColor(props.reveal))
const baseHex = computed(() => normalizeHexColor(props.reveal?.color, '#5e5196'))
const badgeText = computed(() => String(props.reveal?.fx?.badge || '').trim())
const effectMeta = computed(() => WHEEL_REVEAL_EFFECT_MAP[revealKind.value] || WHEEL_REVEAL_EFFECT_MAP['cosmos-card'])

const cardTextClass = computed(() => {
  const len = String(props.reveal?.text || '').trim().length
  if (len >= 18) return 'len-long'
  if (len >= 10) return 'len-mid'
  return 'len-short'
})

const rootStyle = computed(() => {
  const { r, g, b } = parseHexRgb(glowHex.value)
  const base = parseHexRgb(baseHex.value)
  return {
    '--fx-glow': glowHex.value,
    '--fx-glow-rgb': `${r}, ${g}, ${b}`,
    '--fx-base': baseHex.value,
    '--fx-base-rgb': `${base.r}, ${base.g}, ${base.b}`,
    '--fx-img-filigree': `url("${goldFiligreeImg}")`,
    '--fx-img-polychrome': `url("${polychromeFoilImg}")`
  }
})

function reducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function resetTiltState() {
  Object.assign(tiltTarget, { rx: 0, ry: 0, mx: 50, my: 46, bgx: 50, bgy: 50, hyp: 0, sx: 0, sy: 18 })
  Object.assign(tiltCur, { rx: 0, ry: 0, mx: 50, my: 46, bgx: 50, bgy: 50, hyp: 0, sx: 0, sy: 18 })
}

function applyTiltCssVars(el) {
  if (!el) return
  el.style.setProperty('--rx', `${tiltCur.rx.toFixed(2)}deg`)
  el.style.setProperty('--ry', `${tiltCur.ry.toFixed(2)}deg`)
  el.style.setProperty('--mx', `${tiltCur.mx.toFixed(1)}%`)
  el.style.setProperty('--my', `${tiltCur.my.toFixed(1)}%`)
  el.style.setProperty('--bgx', `${tiltCur.bgx.toFixed(1)}%`)
  el.style.setProperty('--bgy', `${tiltCur.bgy.toFixed(1)}%`)
  el.style.setProperty('--hyp', tiltCur.hyp.toFixed(3))
  el.style.setProperty('--sx', `${tiltCur.sx.toFixed(1)}px`)
  el.style.setProperty('--sy', `${tiltCur.sy.toFixed(1)}px`)
}

function getCanvasDims() {
  const canvas = particleCanvas.value
  if (!canvas) return { w: 400, h: 400 }
  const rect = canvas.getBoundingClientRect()
  return {
    w: Math.max(240, Math.floor(rect.width || 400)),
    h: Math.max(240, Math.floor(rect.height || 400))
  }
}

/** 按主题定制高定克制微粒（取消粗大矩形派对彩纸） */
function spawnRefinedBurst(kind) {
  if (reducedMotion() || kind === 'cosmos-card') return
  const { w, h } = getCanvasDims()
  const cx = w / 2
  const cy = h / 2

  if (kind === 'cinema-gold') {
    // 香槟金柔和径向光晕 + 单环柔光波 + 纤细流金箔丝与暖星尘
    bloomState = { start: performance.now(), duration: 580, color: glowHex.value }
    shockwaves.push({
      x: cx,
      y: cy,
      r: 28,
      maxR: Math.min(w, h) * (isModal.value ? 0.46 : 0.52),
      alpha: 0.68,
      width: 2.0,
      color: glowHex.value
    })
    const pal = [glowHex.value, '#f5e1a4', '#fff8e2', '#dfbe6f']
    const count = isModal.value ? 42 : 24
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2
      const spd = (isModal.value ? 90 : 65) + Math.random() * (isModal.value ? 210 : 130)
      const isFilament = i % 2 === 0
      particles.push({
        kind: isFilament ? 'filament' : 'spark',
        x: cx + (Math.random() - 0.5) * 28,
        y: cy + (Math.random() - 0.5) * 28,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - (isFilament ? 42 : 26),
        gravity: isFilament ? 76 : 16,
        drag: isFilament ? 0.962 : 0.955,
        wobble: Math.random() * Math.PI * 2,
        wobbleSpeed: 2.6 + Math.random() * 3.5,
        tilt: Math.random() * Math.PI * 2,
        tiltSpeed: (Math.random() - 0.5) * 7.5,
        size: isFilament ? 2.6 + Math.random() * 2.4 : 1.5 + Math.random() * 2.2,
        color: pal[i % pal.length],
        life: 0,
        maxLife: 1.5 + Math.random() * 1.25
      })
    }
    return
  }

  if (kind === 'hearth-flip') {
    // 90° 翻面过境瞬间：细腻暖橙/琥珀余烬火星 + 轻柔单环暖波
    bloomState = { start: performance.now(), duration: 420, color: glowHex.value }
    shockwaves.push({
      x: cx,
      y: cy,
      r: 24,
      maxR: Math.min(w, h) * (isModal.value ? 0.42 : 0.48),
      alpha: 0.62,
      width: 1.8,
      color: glowHex.value
    })
    const pal = [glowHex.value, '#fed7aa', '#fdba74', '#fff5e4']
    const count = isModal.value ? 34 : 22
    for (let i = 0; i < count; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.65
      const spd = 70 + Math.random() * (isModal.value ? 185 : 120)
      particles.push({
        kind: 'ember',
        x: cx + (Math.random() - 0.5) * 54,
        y: cy + (Math.random() - 0.5) * 72,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 36,
        gravity: -26, // 暖火星受热气轻柔向上扬起
        drag: 0.952,
        wobble: Math.random() * Math.PI * 2,
        wobbleSpeed: 3.5 + Math.random() * 4,
        tilt: 0,
        tiltSpeed: 0,
        size: 1.6 + Math.random() * 2.3,
        color: pal[i % pal.length],
        life: 0,
        maxLife: 1.15 + Math.random() * 0.95
      })
    }
    return
  }

  if (kind === 'polychrome-card') {
    // 细碎珍珠白与淡虹彩棱镜星点，克制通透
    shockwaves.push({
      x: cx,
      y: cy,
      r: 26,
      maxR: Math.min(w, h) * 0.42,
      alpha: 0.45,
      width: 1.4,
      color: '#e9d5ff'
    })
    const pal = ['#f5d0fe', '#bae6fd', '#ddd6fe', '#fef3c7', '#ffffff']
    const count = isModal.value ? 30 : 18
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2
      const spd = 55 + Math.random() * (isModal.value ? 145 : 95)
      particles.push({
        kind: i % 3 === 0 ? 'glint' : 'spark',
        x: cx + (Math.random() - 0.5) * 60,
        y: cy + (Math.random() - 0.5) * 80,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 18,
        gravity: 12,
        drag: 0.955,
        wobble: Math.random() * Math.PI * 2,
        wobbleSpeed: 2.2 + Math.random() * 2.5,
        tilt: Math.random() * Math.PI,
        tiltSpeed: (Math.random() - 0.5) * 4,
        size: 1.6 + Math.random() * 2.2,
        color: pal[i % pal.length],
        life: 0,
        maxLife: 1.3 + Math.random() * 1.1
      })
    }
  }
}

/** 持续漂浮的优雅柔焦尘光（剧场星仪 / 鎏金星陨 / 幻彩余韵） */
function seedAmbientMotes(kind) {
  ambientMotes = []
  if (reducedMotion() || kind === 'cosmos-card') return
  const { w, h } = getCanvasDims()
  const count = kind === 'theater-1999' ? (isModal.value ? 26 : 16) : (isModal.value ? 16 : 10)
  const pal =
    kind === 'theater-1999'
      ? ['#e8d1a0', '#f7e9c8', '#bad6c6']
      : kind === 'polychrome-card'
        ? ['#e9d5ff', '#bae6fd', '#ffffff']
        : [glowHex.value, '#fff4d4']

  for (let i = 0; i < count; i++) {
    ambientMotes.push({
      x: Math.random() * w,
      y: Math.random() * h,
      vy: -(10 + Math.random() * 18),
      drift: 10 + Math.random() * 16,
      phase: Math.random() * Math.PI * 2,
      speed: 0.7 + Math.random() * 1.1,
      size: kind === 'theater-1999' ? 1.8 + Math.random() * 3.4 : 1.2 + Math.random() * 2.0,
      alpha: kind === 'theater-1999' ? 0.22 + Math.random() * 0.34 : 0.16 + Math.random() * 0.24,
      color: pal[i % pal.length]
    })
  }
}

function drawFourPointGlint(ctx, x, y, r, color) {
  ctx.save()
  ctx.translate(x, y)
  ctx.beginPath()
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4
    const rad = i % 2 === 0 ? r : r * 0.26
    if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad)
    else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad)
  }
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
  ctx.restore()
}

function startUnifiedLoop() {
  if (rafId) return
  lastTs = performance.now()
  startClock = lastTs

  const tick = (now) => {
    if (!props.reveal) {
      rafId = 0
      return
    }
    const dt = Math.min(0.05, Math.max(0.004, (now - lastTs) / 1000))
    const elapsed = (now - startClock) / 1000
    lastTs = now

    // 1. 60fps RAF 弹簧阻尼倾斜（针对所有非 Three.js 卡片）
    if (revealKind.value !== 'cosmos-card' && cardTiltEl.value && !reducedMotion()) {
      const idle = !hovered.value
      const gRx = idle ? Math.sin(elapsed * 0.85) * 1.8 : tiltTarget.rx
      const gRy = idle ? Math.sin(elapsed * 0.62) * 3.8 : tiltTarget.ry
      const gMx = idle ? 50 + Math.sin(elapsed * 0.62) * 18 : tiltTarget.mx
      const gMy = idle ? 42 + Math.cos(elapsed * 0.85) * 12 : tiltTarget.my
      const gBgx = idle ? 50 - Math.sin(elapsed * 0.62) * 14 : tiltTarget.bgx
      const gBgy = idle ? 50 - Math.cos(elapsed * 0.85) * 10 : tiltTarget.bgy
      const gHyp = idle ? 0.14 : tiltTarget.hyp
      const gSx = idle ? -Math.sin(elapsed * 0.62) * 6 : tiltTarget.sx
      const gSy = idle ? 18 : tiltTarget.sy

      const damp = 1 - Math.pow(hovered.value ? 0.0008 : 0.006, dt)
      tiltCur.rx += (gRx - tiltCur.rx) * damp
      tiltCur.ry += (gRy - tiltCur.ry) * damp
      tiltCur.mx += (gMx - tiltCur.mx) * damp
      tiltCur.my += (gMy - tiltCur.my) * damp
      tiltCur.bgx += (gBgx - tiltCur.bgx) * damp
      tiltCur.bgy += (gBgy - tiltCur.bgy) * damp
      tiltCur.hyp += (gHyp - tiltCur.hyp) * damp
      tiltCur.sx += (gSx - tiltCur.sx) * damp
      tiltCur.sy += (gSy - tiltCur.sy) * damp
      applyTiltCssVars(cardTiltEl.value)
    }

    // 2. Canvas 星轨 / 破晓光晕 / 精细微粒渲染
    const canvas = particleCanvas.value
    if (canvas && revealKind.value !== 'cosmos-card') {
      const rect = canvas.getBoundingClientRect()
      const cssW = Math.max(100, Math.floor(rect.width || 360))
      const cssH = Math.max(100, Math.floor(rect.height || 360))
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr)
        canvas.height = Math.round(cssH * dpr)
      }
      const ctx = canvas.getContext('2d')
      if (ctx) {
        ctx.save()
        ctx.scale(dpr, dpr)
        ctx.clearRect(0, 0, cssW, cssH)

        // 2a. 鎏金星陨：贝塞尔弧形流星精准汇入舞台中心 (cx, cy)
        if (meteorState) {
          const p = Math.min(1, Math.max(0, (now - meteorState.start) / meteorState.duration))
          const ease = 1 - Math.pow(1 - p, 2.2)
          const p0x = cssW * 0.9
          const p0y = cssH * 0.06
          const p1x = cssW * 0.62
          const p1y = cssH * 0.16
          const p2x = cssW * 0.5
          const p2y = cssH * 0.5

          const evalQ = (t) => {
            const mt = 1 - t
            return {
              x: mt * mt * p0x + 2 * mt * t * p1x + t * t * p2x,
              y: mt * mt * p0y + 2 * mt * t * p1y + t * t * p2y
            }
          }
          const head = evalQ(ease)
          const tail = evalQ(Math.max(0, ease - 0.36))
          const rgb = parseHexRgb(glowHex.value)

          // 优雅渐变星轨拖尾
          const grad = ctx.createLinearGradient(tail.x, tail.y, head.x, head.y)
          grad.addColorStop(0, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0)`)
          grad.addColorStop(0.55, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.55)`)
          grad.addColorStop(1, 'rgba(255, 252, 238, 0.96)')

          ctx.beginPath()
          const steps = 18
          for (let s = 0; s <= steps; s++) {
            const st = Math.max(0, ease - 0.36) + (ease - Math.max(0, ease - 0.36)) * (s / steps)
            const pt = evalQ(st)
            if (s === 0) ctx.moveTo(pt.x, pt.y)
            else ctx.lineTo(pt.x, pt.y)
          }
          ctx.lineWidth = 3.2
          ctx.lineCap = 'round'
          ctx.strokeStyle = grad
          ctx.stroke()

          // 流星前端耀星
          const starGlow = ctx.createRadialGradient(head.x, head.y, 1, head.x, head.y, 26)
          starGlow.addColorStop(0, 'rgba(255, 255, 255, 0.98)')
          starGlow.addColorStop(0.35, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.65)`)
          starGlow.addColorStop(1, 'rgba(0, 0, 0, 0)')
          ctx.fillStyle = starGlow
          ctx.beginPath()
          ctx.arc(head.x, head.y, 26, 0, Math.PI * 2)
          ctx.fill()
          drawFourPointGlint(ctx, head.x, head.y, 11, '#fffef6')

          // 沿轨洒落极细金尘
          if (Math.random() < 0.72) {
            particles.push({
              kind: 'spark',
              x: head.x + (Math.random() - 0.5) * 6,
              y: head.y + (Math.random() - 0.5) * 6,
              vx: (Math.random() - 0.5) * 28,
              vy: (Math.random() - 0.5) * 28,
              gravity: 14,
              drag: 0.95,
              wobble: 0,
              wobbleSpeed: 0,
              tilt: 0,
              tiltSpeed: 0,
              size: 1.2 + Math.random() * 1.4,
              color: '#fff4cf',
              life: 0,
              maxLife: 0.55 + Math.random() * 0.35
            })
          }

          if (p >= 1) meteorState = null
        }

        // 2b. 柔和香槟金径向光晕（衔接星轨与卡片凝现，零硬白屏）
        if (bloomState) {
          const p = Math.min(1, Math.max(0, (now - bloomState.start) / bloomState.duration))
          const env = p < 0.2 ? p / 0.2 : Math.pow(1 - (p - 0.2) / 0.8, 1.8)
          const rMax = Math.min(cssW, cssH) * (0.34 + p * 0.26)
          const rgb = parseHexRgb(bloomState.color)
          const g = ctx.createRadialGradient(cssW / 2, cssH / 2, 0, cssW / 2, cssH / 2, rMax)
          g.addColorStop(0, `rgba(255, 252, 240, ${(env * 0.55).toFixed(3)})`)
          g.addColorStop(0.32, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${(env * 0.36).toFixed(3)})`)
          g.addColorStop(1, 'rgba(0, 0, 0, 0)')
          ctx.fillStyle = g
          ctx.beginPath()
          ctx.arc(cssW / 2, cssH / 2, rMax, 0, Math.PI * 2)
          ctx.fill()
          if (p >= 1) bloomState = null
        }

        // 2c. 柔和单环微光波
        for (let i = shockwaves.length - 1; i >= 0; i--) {
          const sw = shockwaves[i]
          sw.r += (sw.maxR - sw.r) * Math.min(1, dt * 5.2) + 1.2
          sw.alpha -= dt * 1.35
          if (sw.alpha <= 0.01) {
            shockwaves.splice(i, 1)
            continue
          }
          const rgb = parseHexRgb(sw.color)
          ctx.beginPath()
          ctx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2)
          ctx.lineWidth = Math.max(0.6, sw.width * sw.alpha)
          ctx.strokeStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${sw.alpha.toFixed(3)})`
          ctx.stroke()
        }

        // 2d. 持续缓漂柔焦尘光（环境氛围）
        for (const m of ambientMotes) {
          m.phase += m.speed * dt
          m.y += m.vy * dt
          if (m.y < -16) {
            m.y = cssH + 16
            m.x = Math.random() * cssW
          }
          const mx = m.x + Math.sin(m.phase) * m.drift
          const a = m.alpha * (0.65 + 0.35 * Math.sin(m.phase * 1.4))
          const rgb = parseHexRgb(m.color)
          const g = ctx.createRadialGradient(mx, m.y, 0.2, mx, m.y, m.size * 2.6)
          g.addColorStop(0, `rgba(255, 253, 245, ${a.toFixed(3)})`)
          g.addColorStop(0.45, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${(a * 0.7).toFixed(3)})`)
          g.addColorStop(1, 'rgba(0,0,0,0)')
          ctx.fillStyle = g
          ctx.beginPath()
          ctx.arc(mx, m.y, m.size * 2.6, 0, Math.PI * 2)
          ctx.fill()
        }

        // 2e. 精细主题爆发微粒（流金箔丝 / 暖金火星 / 珠光星点）
        for (let i = particles.length - 1; i >= 0; i--) {
          const pt = particles[i]
          pt.life += dt
          if (pt.life >= pt.maxLife) {
            particles.splice(i, 1)
            continue
          }
          const p = pt.life / pt.maxLife
          const damping = Math.pow(pt.drag, dt * 60)
          pt.vx *= damping
          pt.vy = pt.vy * damping + pt.gravity * dt
          pt.wobble += pt.wobbleSpeed * dt
          pt.tilt += pt.tiltSpeed * dt
          pt.x += (pt.vx + Math.sin(pt.wobble) * 18) * dt
          pt.y += pt.vy * dt

          const alpha = p < 0.1 ? p / 0.1 : Math.pow(1 - (p - 0.1) / 0.9, 1.45)
          ctx.save()
          ctx.globalAlpha = Math.max(0, Math.min(1, alpha))
          if (pt.kind === 'filament') {
            ctx.translate(pt.x, pt.y)
            ctx.rotate(pt.tilt)
            const flatY = Math.max(0.22, Math.abs(Math.cos(pt.tilt * 1.4)))
            ctx.scale(1, flatY)
            ctx.fillStyle = pt.color
            ctx.fillRect(-pt.size * 1.6, -pt.size * 0.36, pt.size * 3.2, pt.size * 0.72)
          } else if (pt.kind === 'glint') {
            drawFourPointGlint(ctx, pt.x, pt.y, pt.size * (1.2 - p * 0.4), pt.color)
          } else {
            const rgb = parseHexRgb(pt.color)
            const r = pt.size * (pt.kind === 'ember' ? 2.2 : 1.9)
            const grad = ctx.createRadialGradient(pt.x, pt.y, 0.2, pt.x, pt.y, r)
            grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)')
            grad.addColorStop(0.45, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.82)`)
            grad.addColorStop(1, 'rgba(0,0,0,0)')
            ctx.fillStyle = grad
            ctx.beginPath()
            ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2)
            ctx.fill()
          }
          ctx.restore()
        }

        ctx.restore()
      }
    }

    rafId = requestAnimationFrame(tick)
  }

  rafId = requestAnimationFrame(tick)
}

function stopUnifiedLoop() {
  cancelAnimationFrame(rafId)
  rafId = 0
}

function clearTimers() {
  clearTimeout(introTimer)
  clearTimeout(flipApexTimer)
  introTimer = 0
  flipApexTimer = 0
}

function enterGoldCard() {
  clearTimers()
  meteorState = null
  phase.value = 'card'
  nextTick(() => spawnRefinedBurst('cinema-gold'))
}

function flipCard() {
  if (revealKind.value !== 'hearth-flip' || hearthFlipped.value) return
  hearthFlipped.value = true
  // 在 0°→180° 连续 3D 翻面的精确 90° 过境时刻（240ms）触发爆发音效与暖金火星
  clearTimeout(flipApexTimer)
  flipApexTimer = setTimeout(() => {
    if (!props.reveal) return
    if (!props.muted) {
      playWheelFlipBurst(resolveItemFxSound(props.reveal?.fx))
    }
    spawnRefinedBurst('hearth-flip')
  }, 240)
}

function onBackdropClick() {
  if (suppressBackdropClose) {
    suppressBackdropClose = false
    return
  }
  if (phase.value === 'intro') {
    enterGoldCard()
    return
  }
  if (revealKind.value === 'hearth-flip' && !hearthFlipped.value) {
    flipCard()
    return
  }
  emit('close')
}

function handleKey(key, code) {
  if (!props.reveal) return false
  if (key === 'Escape') {
    emit('close')
    return true
  }
  if (code === 'Space' || key === 'Enter') {
    if (phase.value === 'intro') {
      enterGoldCard()
      return true
    }
    if (revealKind.value === 'hearth-flip' && !hearthFlipped.value) {
      flipCard()
      return true
    }
    emit('close')
    return true
  }
  return false
}

function onCardPointerMove(e) {
  if (reducedMotion()) return
  const el = e.currentTarget
  if (!el) return
  const rect = el.getBoundingClientRect()
  const px = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)))
  const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)))
  const dx = px - 0.5
  const dy = py - 0.5
  hovered.value = true
  tiltTarget.rx = -dy * 22
  tiltTarget.ry = dx * 24
  tiltTarget.mx = px * 100
  tiltTarget.my = py * 100
  tiltTarget.bgx = 50 - dx * 42
  tiltTarget.bgy = 50 - dy * 42
  tiltTarget.hyp = Math.min(1, Math.hypot(dx, dy) * 2)
  tiltTarget.sx = -dx * 20
  tiltTarget.sy = 18 - dy * 16
}

function onCardPointerLeave() {
  hovered.value = false
}

watch(
  () => [props.reveal, props.presentation],
  ([val]) => {
    clearTimers()
    particles = []
    ambientMotes = []
    shockwaves = []
    meteorState = null
    bloomState = null
    hovered.value = false
    hearthFlipped.value = false
    resetTiltState()

    if (!val) {
      stopUnifiedLoop()
      return
    }

    const kind = val.fx?.revealEffect || 'cosmos-card'
    const reduce = reducedMotion()

    if (kind === 'cosmos-card' || kind === 'theater-1999') {
      phase.value = 'card'
      stopUnifiedLoop()
      return
    }

    nextTick(() => {
      seedAmbientMotes(kind)
      startUnifiedLoop()

      if (kind === 'hearth-flip') {
        phase.value = 'card'
        return
      }

      if (!reduce && isModal.value && kind === 'cinema-gold') {
        phase.value = 'intro'
        meteorState = { start: performance.now(), duration: 430 }
        introTimer = setTimeout(() => {
          enterGoldCard()
        }, 420)
        return
      }

      phase.value = 'card'
      if (kind !== 'theater-1999') {
        spawnRefinedBurst(kind)
      }
    })
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  clearTimers()
  stopUnifiedLoop()
})

defineExpose({ handleKey, flipCard })
</script>

<template>
  <Transition name="cw-fx-fade">
    <div
      v-if="reveal"
      ref="hostEl"
      class="cw-reveal-fx"
      :class="[
        isModal ? 'is-modal' : 'is-drawer',
        'fx-' + revealKind,
        'phase-' + phase,
        { 'is-cinema': isCinema, 'is-flipped': hearthFlipped }
      ]"
      :style="rootStyle"
      role="dialog"
      aria-label="词条抽中特效揭晓"
      @click.self="onBackdropClick"
    >
      <!-- 物理微粒 / 贝塞尔鎏金星轨 / 香槟尘光画布 -->
      <canvas ref="particleCanvas" class="cw-fx-particles" aria-hidden="true"></canvas>

      <!-- 1. 鎏金星陨 · 柔和慢旋星芒背光（大工作台态） -->
      <div v-if="isModal && revealKind === 'cinema-gold'" class="cw-cinema-sky" aria-hidden="true" @click="enterGoldCard">
        <div class="cw-cinema-rays"></div>
      </div>

      <!-- 2. 剧场星仪 · 极简深红丝绒剧场暗幕 + 柔和虹膜聚光氛围底幕 -->
      <div v-if="revealKind === 'theater-1999'" class="cw-theater-frame" aria-hidden="true">
        <img :src="theaterBackdropImg" class="cw-theater-photo" alt="" draggable="false" />
        <div class="cw-theater-iris"></div>
      </div>

      <!-- 3A. 极简精工 Three.js 3D 悬浮薄晶牌 + 双纤细金属星环 -->
      <div
        v-if="phase === 'card' && revealKind === 'cosmos-card'"
        class="cw-holo-stage"
        @click.self="onBackdropClick"
      >
        <header class="cw-holo-stage-top">
          <span v-if="badgeText" class="cw-fx-badge" data-field="fx-badge">
            <OIcon name="sparkle" :size="11" />
            <span>{{ badgeText }}</span>
          </span>
          <span v-else class="cw-fx-badge soft">{{ effectMeta.label }}</span>
          <button
            type="button"
            class="cw-card-close"
            data-act="close-reveal"
            title="关闭（Esc）"
            aria-label="关闭全息立体投影"
            @click.stop="emit('close')"
          >
            <OIcon name="close" :size="13" />
          </button>
        </header>

        <CharWheelHolo3D
          :text="reveal.text"
          :wheel-name="reveal.wheelName"
          :badge="badgeText"
          :glow-color="glowHex"
          :compact="!isModal"
          @drag-end-suppress="suppressNextBackdropClose"
          @backdrop-click="onBackdropClick"
        />

        <footer class="cw-holo-stage-foot">
          <div class="cw-card-foot">
            <template v-if="reveal.isPreview">
              <button type="button" class="cw-btn primary pill small" @click.stop="emit('close')">关闭预览</button>
            </template>
            <template v-else-if="mode === 'inspire'">
              <button
                type="button"
                class="cw-btn primary pill small"
                :disabled="!canSaveSnippet"
                @click.stop="emit('save-snippet'); emit('close')"
              >存为灵感卡</button>
              <button type="button" class="cw-btn soft pill small" @click.stop="emit('copy')">复制</button>
            </template>
            <template v-else-if="mode === 'inject'">
              <button
                type="button"
                class="cw-btn primary pill small"
                :disabled="!injectTargetName"
                @click.stop="emit('inject'); emit('close')"
              >加入「{{ injectTargetName || '未选人物' }}」</button>
              <button type="button" class="cw-btn soft pill small" @click.stop="emit('close')">稍后</button>
            </template>
            <template v-else>
              <button type="button" class="cw-btn primary pill small" @click.stop="emit('close')">收下此要素</button>
            </template>
          </div>
          <p class="cw-fx-dismiss-hint">轻移或按住拖拽 3D 赏鉴薄晶牌 · 点击空白或按 Esc / 空格收起</p>
        </footer>
      </div>

      <!-- 3A-2. 剧场星仪 · Three.js 实时 PBR 3D 歌剧院红绒火漆信封抽出演出 -->
      <div
        v-else-if="phase === 'card' && revealKind === 'theater-1999'"
        class="cw-theater-stage"
        @click.self="onBackdropClick"
      >
        <header class="cw-holo-stage-top">
          <span v-if="badgeText" class="cw-fx-badge is-theater" data-field="fx-badge">
            <OIcon name="sparkle" :size="11" />
            <span>{{ badgeText }}</span>
          </span>
          <span v-else class="cw-fx-badge soft is-theater">{{ effectMeta.label }}</span>
          <button
            type="button"
            class="cw-card-close"
            data-act="close-reveal"
            title="关闭（Esc）"
            aria-label="关闭剧场火漆信封展示"
            @click.stop="emit('close')"
          >
            <OIcon name="close" :size="13" />
          </button>
        </header>

        <CharWheelTheater3D
          :text="reveal.text"
          :wheel-name="reveal.wheelName"
          :badge="badgeText"
          :glow-color="glowHex"
          :compact="!isModal"
          @drag-end-suppress="suppressNextBackdropClose"
          @backdrop-click="onBackdropClick"
        />

        <footer class="cw-holo-stage-foot">
          <div class="cw-card-foot">
            <template v-if="reveal.isPreview">
              <button type="button" class="cw-btn primary pill small" @click.stop="emit('close')">关闭预览</button>
            </template>
            <template v-else-if="mode === 'inspire'">
              <button
                type="button"
                class="cw-btn primary pill small"
                :disabled="!canSaveSnippet"
                @click.stop="emit('save-snippet'); emit('close')"
              >存为灵感卡</button>
              <button type="button" class="cw-btn soft pill small" @click.stop="emit('copy')">复制</button>
            </template>
            <template v-else-if="mode === 'inject'">
              <button
                type="button"
                class="cw-btn primary pill small"
                :disabled="!injectTargetName"
                @click.stop="emit('inject'); emit('close')"
              >加入「{{ injectTargetName || '未选人物' }}」</button>
              <button type="button" class="cw-btn soft pill small" @click.stop="emit('close')">稍后</button>
            </template>
            <template v-else>
              <button type="button" class="cw-btn primary pill small" @click.stop="emit('close')">收下此要素</button>
            </template>
          </div>
          <p class="cw-fx-dismiss-hint">轻移赏光或按住拖拽 3D 赏鉴邀请函 · 点击空白或按 Esc / 空格收起</p>
        </footer>
      </div>

      <!-- 3B. 炉石风秘纹翻牌：真双面 preserve-3d 连续 0°→180° 物理翻牌 -->
      <div
        v-else-if="phase === 'card' && revealKind === 'hearth-flip'"
        class="cw-fx-card-scene"
        @pointermove="onCardPointerMove"
        @pointerleave="onCardPointerLeave"
      >
        <div ref="cardTiltEl" class="cw-flip-tilt-shell" :class="{ hovered }">
          <div class="cw-flip-card" :class="{ flipped: hearthFlipped }">
            <!-- 背面：精绘锻金星仪卡背（点击触发连续物理翻面） -->
            <button
              type="button"
              class="cw-holo-card cw-flip-face face-back is-cardback"
              :class="{ hovered }"
              :tabindex="hearthFlipped ? -1 : 0"
              data-act="flip-card"
              @click.stop="flipCard"
            >
              <img :src="cardbackImg" class="cw-cardback-art" alt="" draggable="false" />
              <span class="cw-cardback-pulse" aria-hidden="true"></span>
              <span class="cw-card-glare" aria-hidden="true"></span>
              <span class="cw-cardback-copy">
                <em v-if="badgeText" class="cw-fx-badge">{{ badgeText }}</em>
                <span class="cw-cardback-prompt">
                  <strong>{{ reveal.wheelName || '命运星仪' }}</strong>
                  <small>点击或按空格翻开秘纹</small>
                </span>
              </span>
            </button>

            <!-- 正面：同一张卡的 180° 背面，翻开后平滑呈现精绘烫金浮雕与错落排版 -->
            <article
              class="cw-flip-face face-front"
              :class="{ 'cw-holo-card is-front': hearthFlipped, hovered }"
            >
              <span class="cw-card-border-beam" aria-hidden="true"></span>
              <span class="cw-card-surface" aria-hidden="true"></span>
              <span class="cw-card-filigree" aria-hidden="true"></span>
              <span class="cw-card-foil" aria-hidden="true"></span>
              <span class="cw-card-glare" aria-hidden="true"></span>
              <span class="cw-card-scrim" aria-hidden="true"></span>

              <header class="cw-card-top cw-stagger s1">
                <span v-if="badgeText" class="cw-fx-badge" data-field="fx-badge">
                  <OIcon name="sparkle" :size="11" />
                  <span>{{ badgeText }}</span>
                </span>
                <span v-else class="cw-fx-badge soft">{{ effectMeta.label }}</span>
                <button
                  type="button"
                  class="cw-card-close"
                  data-act="close-reveal"
                  title="关闭（Esc）"
                  aria-label="关闭抽中展示"
                  @click.stop="emit('close')"
                >
                  <OIcon name="close" :size="13" />
                </button>
              </header>

              <div class="cw-card-center">
                <span class="cw-card-kicker cw-stagger s2">{{ reveal.wheelName || '角色星仪' }}</span>
                <strong class="cw-card-title cw-stagger s3" :class="cardTextClass">{{ reveal.text }}</strong>
                <span v-if="reveal.isPreview" class="cw-card-preview-tag cw-stagger s4">特效试播预览</span>
              </div>

              <footer class="cw-card-foot cw-stagger s4">
                <template v-if="reveal.isPreview">
                  <button type="button" class="cw-btn primary pill small" @click.stop="emit('close')">关闭预览</button>
                </template>
                <template v-else-if="mode === 'inspire'">
                  <button
                    type="button"
                    class="cw-btn primary pill small"
                    :disabled="!canSaveSnippet"
                    @click.stop="emit('save-snippet'); emit('close')"
                  >存为灵感卡</button>
                  <button type="button" class="cw-btn soft pill small" @click.stop="emit('copy')">复制</button>
                </template>
                <template v-else-if="mode === 'inject'">
                  <button
                    type="button"
                    class="cw-btn primary pill small"
                    :disabled="!injectTargetName"
                    @click.stop="emit('inject'); emit('close')"
                  >加入「{{ injectTargetName || '未选人物' }}」</button>
                  <button type="button" class="cw-btn soft pill small" @click.stop="emit('close')">稍后</button>
                </template>
                <template v-else>
                  <button type="button" class="cw-btn primary pill small" @click.stop="emit('close')">收下此要素</button>
                </template>
              </footer>
            </article>
          </div>
        </div>

        <p class="cw-fx-dismiss-hint">
          {{ hearthFlipped ? '轻移鼠标体验 3D 反光 · 点击空白或按 Esc / 空格收起' : '点击秘纹卡背或按空格亲手翻开' }}
        </p>
      </div>

      <!-- 3C. 鎏金星陨 / 剧场星仪 / 液态幻彩 3D 弹簧光学卡面 -->
      <div
        v-else-if="phase === 'card'"
        class="cw-fx-card-scene"
        @pointermove="onCardPointerMove"
        @pointerleave="onCardPointerLeave"
      >
        <article ref="cardTiltEl" class="cw-holo-card is-front" :class="{ hovered }">
          <span class="cw-card-border-beam" aria-hidden="true"></span>
          <span class="cw-card-surface" aria-hidden="true"></span>
          <span class="cw-card-filigree" aria-hidden="true"></span>
          <span class="cw-card-cosmos" aria-hidden="true"></span>
          <span class="cw-card-foil" aria-hidden="true"></span>
          <span class="cw-card-glare" aria-hidden="true"></span>
          <span class="cw-card-scrim" aria-hidden="true"></span>

          <header class="cw-card-top cw-stagger s1">
            <span v-if="badgeText" class="cw-fx-badge" data-field="fx-badge">
              <OIcon name="sparkle" :size="11" />
              <span>{{ badgeText }}</span>
            </span>
            <span v-else class="cw-fx-badge soft">{{ effectMeta.label }}</span>
            <button
              type="button"
              class="cw-card-close"
              data-act="close-reveal"
              title="关闭（Esc）"
              aria-label="关闭抽中展示"
              @click.stop="emit('close')"
            >
              <OIcon name="close" :size="13" />
            </button>
          </header>

          <div class="cw-card-center">
            <span class="cw-card-kicker cw-stagger s2">{{ reveal.wheelName || '角色星仪' }}</span>
            <strong class="cw-card-title cw-stagger s3" :class="cardTextClass">{{ reveal.text }}</strong>
            <span v-if="reveal.isPreview" class="cw-card-preview-tag cw-stagger s4">特效试播预览</span>
          </div>

          <footer class="cw-card-foot cw-stagger s4">
            <template v-if="reveal.isPreview">
              <button type="button" class="cw-btn primary pill small" @click.stop="emit('close')">关闭预览</button>
            </template>
            <template v-else-if="mode === 'inspire'">
              <button
                type="button"
                class="cw-btn primary pill small"
                :disabled="!canSaveSnippet"
                @click.stop="emit('save-snippet'); emit('close')"
              >存为灵感卡</button>
              <button type="button" class="cw-btn soft pill small" @click.stop="emit('copy')">复制</button>
            </template>
            <template v-else-if="mode === 'inject'">
              <button
                type="button"
                class="cw-btn primary pill small"
                :disabled="!injectTargetName"
                @click.stop="emit('inject'); emit('close')"
              >加入「{{ injectTargetName || '未选人物' }}」</button>
              <button type="button" class="cw-btn soft pill small" @click.stop="emit('close')">稍后</button>
            </template>
            <template v-else>
              <button type="button" class="cw-btn primary pill small" @click.stop="emit('close')">收下此要素</button>
            </template>
          </footer>
        </article>

        <p class="cw-fx-dismiss-hint">轻移鼠标体验 3D 光影流转 · 点击空白或按 Esc / 空格收起</p>
      </div>

      <!-- 序幕阶段点击跳过提示 -->
      <p v-else-if="phase === 'intro'" class="cw-fx-skip-hint">点击任意处跳过过场</p>
    </div>
  </Transition>
</template>
