/**
 * 角色随机轮盘 · 「明日方舟 × 鸣潮」极简暗玻璃高定扇区材质引擎（桌面版专属）：
 * - 彻底摒弃廉价亮片、粗线条雕花与高饱和噪点，采用冷峻深邃哑光暗玻璃基底 + 手术刀级外弧信号色带 + 极克制精密微几何动效；
 * - 5 套风格鲜明的高阶词条语言：
 *   1) gold-foil    · 辉金共鸣（鸣潮 5★ 声骸流金）：曜石暗底 + 香槟暖金光带 + 2 道同心声波细弧缓扩 + 窄幅锐利斜光；
 *   2) cosmos-holo  · 渊海微光（鸣潮守岸人终端）：冷靛暗底 + 冰川青光带 + 微距十字坐标点阵 + 极细青白折线星轨；
 *   3) polychrome   · 棱镜折射（终末地冷全息）：石墨黑底 + 冷调全息光带 + 单束窄幅纯净棱镜光谱斜切光束 + 几何对角标线；
 *   4) silver-foil  · 莱茵银铂（明日方舟工业风）：冷灰暗底 + 铂白光带 + 45° 极细工业斜线微排纹（Diagonal Hatch）+ 锐利冷银斜光；
 *   5) arcane-ember · 绯红警示（明日方舟高危警示）：炭黑暗底 + 绯红锐利光带 + 外弧窄带暗红工业双斜杠微纹 + 克制低频边晕。
 */
import { parseHexRgb } from './character-wheel-model.js'

const TWO_PI = Math.PI * 2

function rgba(hex, a) {
  const { r, g, b } = parseHexRgb(hex)
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, a)).toFixed(3)})`
}

/** 极简几何棱形微点（替代土气发光宝石与大四芒星） */
function drawMinimalDiamond(ctx, x, y, r, fillStyle) {
  ctx.save()
  ctx.translate(x, y)
  ctx.beginPath()
  ctx.moveTo(0, -r)
  ctx.lineTo(r * 0.72, 0)
  ctx.lineTo(0, r)
  ctx.lineTo(-r * 0.72, 0)
  ctx.closePath()
  ctx.fillStyle = fillStyle
  ctx.fill()
  ctx.restore()
}

/** 微距精密十字准星（鸣潮 / 方舟 UI 标志性坐标微点） */
function drawMicroCross(ctx, x, y, arm, strokeStyle) {
  ctx.beginPath()
  ctx.moveTo(x - arm, y)
  ctx.lineTo(x + arm, y)
  ctx.moveTo(x, y - arm)
  ctx.lineTo(x, y + arm)
  ctx.lineWidth = 0.75
  ctx.strokeStyle = strokeStyle
  ctx.stroke()
}

/**
 * 在扇区 clip 路径内绘制「明日方舟 × 鸣潮」极简暗玻璃高定扇区
 */
export function drawPreciousSector(ctx, s, wheelR, hubR, nowSec, rot, sliceIdx, glowHex) {
  const kind = s.item?.fx?.idleEffect
  if (!kind || kind === 'none') return false

  // 五套克制高定配色规范（深邃暗玻璃底 + 精准单点强调色）
  const SPEC = {
    'gold-foil': {
      innerBg: '#0c0d14',
      outerBg: '#191614',
      accent: '#e8c678',
      softAccent: '#f5dfab',
      washAlpha: 0.16
    },
    'cosmos-holo': {
      innerBg: '#090d18',
      outerBg: '#101a2c',
      accent: '#7cd4f4',
      softAccent: '#cceeff',
      washAlpha: 0.15
    },
    polychrome: {
      innerBg: '#0e0f17',
      outerBg: '#171625',
      accent: glowHex || '#c7b8ff',
      softAccent: '#edf2ff',
      washAlpha: 0.13
    },
    'silver-foil': {
      innerBg: '#0f1218',
      outerBg: '#1b202a',
      accent: '#dce8f2',
      softAccent: '#f4f8fc',
      washAlpha: 0.14
    },
    'arcane-ember': {
      innerBg: '#110b0e',
      outerBg: '#221118',
      accent: '#ee4c68',
      softAccent: '#ffb3c0',
      washAlpha: 0.17
    }
  }
  const spec = SPEC[kind] || SPEC['gold-foil']
  const polyHue = (nowSec * 36 + (rot * 180) / Math.PI * 1.1 + sliceIdx * 42) % 360
  const accentColor =
    kind === 'polychrome'
      ? `hsl(${polyHue.toFixed(0)}, 72%, 78%)`
      : spec.accent
  const accentRgba = (a) =>
    kind === 'polychrome'
      ? `hsla(${polyHue.toFixed(0)}, 76%, 76%, ${a.toFixed(3)})`
      : rgba(spec.accent, a)

  ctx.save()
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.arc(0, 0, wheelR, s.startAngle, s.endAngle)
  ctx.closePath()
  ctx.clip()

  /* ---------- 1. 深邃哑光暗玻璃基底 + 外缘极柔和丝绸色晕 ---------- */
  const baseGrad = ctx.createRadialGradient(0, 0, hubR * 0.7, 0, 0, wheelR)
  baseGrad.addColorStop(0, spec.innerBg)
  baseGrad.addColorStop(0.62, spec.outerBg)
  baseGrad.addColorStop(1, spec.innerBg)
  ctx.fillStyle = baseGrad
  ctx.fillRect(-wheelR, -wheelR, wheelR * 2, wheelR * 2)

  // 外弧 28% 区间极克制的单色丝绸光晕（鸣潮 5★ / 方舟 6★ 标志性边缘溢光）
  const rimWash = ctx.createRadialGradient(0, 0, wheelR * 0.56, 0, 0, wheelR)
  rimWash.addColorStop(0, 'rgba(0, 0, 0, 0)')
  rimWash.addColorStop(0.72, accentRgba(spec.washAlpha * 0.45))
  rimWash.addColorStop(1, accentRgba(spec.washAlpha * 1.35))
  ctx.fillStyle = rimWash
  ctx.fillRect(-wheelR, -wheelR, wheelR * 2, wheelR * 2)

  /* ---------- 2. 五套低饱和精密微几何动效（克制透明，绝不抢字） ---------- */
  if (kind === 'gold-foil') {
    // 鸣潮「辉金共鸣」：2 道极细同心声波细弧匀速外扩消散 + 单束锐利香槟金窄光掠过
    for (let k = 0; k < 2; k++) {
      const prog = (nowSec * 0.28 + k * 0.5 + sliceIdx * 0.17) % 1
      const r = hubR + 8 + (wheelR - hubR - 14) * prog
      const alpha = Math.sin(prog * Math.PI) * 0.24
      ctx.beginPath()
      ctx.arc(0, 0, r, s.startAngle, s.endAngle)
      ctx.lineWidth = 0.85
      ctx.strokeStyle = rgba('#f0d48d', alpha)
      ctx.stroke()
    }

    // 随旋转角与时间耦合的单束干净窄幅香槟金斜光
    const sweepPos = ((nowSec * 0.24 + (rot / TWO_PI) * 0.85 + sliceIdx * 0.31) % 1.9) - 0.45
    const p0 = (sweepPos - 0.14) * wheelR
    const p1 = (sweepPos + 0.14) * wheelR
    const ca = Math.cos(s.midAngle + 0.38)
    const sa = Math.sin(s.midAngle + 0.38)
    const sg = ctx.createLinearGradient(ca * p0 - sa * 40, sa * p0 + ca * 40, ca * p1 + sa * 40, sa * p1 - ca * 40)
    sg.addColorStop(0, 'rgba(232, 198, 120, 0)')
    sg.addColorStop(0.5, 'rgba(252, 236, 190, 0.20)')
    sg.addColorStop(1, 'rgba(232, 198, 120, 0)')
    ctx.fillStyle = sg
    ctx.fillRect(-wheelR, -wheelR, wheelR * 2, wheelR * 2)
  } else if (kind === 'cosmos-holo') {
    // 鸣潮「渊海微光」：微距十字星坐标点阵 + 极细冰青折线轨迹与针尖微星
    const ringFracs = [0.34, 0.58, 0.78]
    const cols = Math.max(2, Math.min(5, Math.round(s.span * 2.4)))
    for (let ri = 0; ri < ringFracs.length; ri++) {
      const r = hubR + (wheelR - hubR) * ringFracs[ri]
      for (let ci = 0; ci < cols; ci++) {
        const a = s.startAngle + s.span * ((ci + 0.5) / cols)
        const pulse = 0.5 + 0.5 * Math.sin(nowSec * 1.6 + ri * 1.4 + ci * 0.9 + rot)
        drawMicroCross(ctx, Math.cos(a) * r, Math.sin(a) * r, 2.2, rgba('#99e2ff', 0.08 + pulse * 0.12))
      }
    }

    // 极细冰青折线星轨 + 2–3 颗纯净针尖星点
    const nodes = []
    const nodeCount = s.span > 0.75 ? 3 : 2
    for (let k = 0; k < nodeCount; k++) {
      const r = hubR + (wheelR - hubR) * (0.34 + k * 0.23)
      const a = s.startAngle + s.span * (0.24 + k * 0.26)
      nodes.push({ x: Math.cos(a) * r, y: Math.sin(a) * r })
    }
    ctx.beginPath()
    nodes.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)))
    ctx.lineWidth = 0.75
    ctx.strokeStyle = rgba('#7cd4f4', 0.22)
    ctx.stroke()
    nodes.forEach((p, k) => {
      const tw = 0.5 + 0.5 * Math.sin(nowSec * 2.2 + k * 1.9 + sliceIdx)
      ctx.beginPath()
      ctx.arc(p.x, p.y, 1.2 + tw * 0.7, 0, TWO_PI)
      ctx.fillStyle = `rgba(228, 248, 255, ${(0.35 + tw * 0.50).toFixed(3)})`
      ctx.fill()
    })
  } else if (kind === 'polychrome') {
    // 终末地 / 方舟「棱镜折射」：单束窄幅纯净玻璃棱镜光谱斜切光束 + 极细对角参考线
    const sweep = ((nowSec * 0.22 + (rot / TWO_PI) * 0.95 + sliceIdx * 0.27) % 1.8) - 0.4
    const p0 = (sweep - 0.16) * wheelR
    const p1 = (sweep + 0.16) * wheelR
    const ca = Math.cos(s.midAngle + 0.48)
    const sa = Math.sin(s.midAngle + 0.48)
    const pg = ctx.createLinearGradient(ca * p0, sa * p0, ca * p1, sa * p1)
    pg.addColorStop(0, 'rgba(255, 255, 255, 0)')
    pg.addColorStop(0.28, `hsla(${((polyHue + 180) % 360).toFixed(0)}, 76%, 72%, 0.16)`)
    pg.addColorStop(0.50, `hsla(${polyHue.toFixed(0)}, 82%, 84%, 0.24)`)
    pg.addColorStop(0.72, `hsla(${((polyHue + 65) % 360).toFixed(0)}, 76%, 74%, 0.16)`)
    pg.addColorStop(1, 'rgba(255, 255, 255, 0)')
    ctx.fillStyle = pg
    ctx.fillRect(-wheelR, -wheelR, wheelR * 2, wheelR * 2)

    // 极细 1px 对角光学标线
    const r0 = hubR + (wheelR - hubR) * 0.24
    const r1 = wheelR - 14
    const a0 = s.startAngle + s.span * 0.20
    const a1 = s.endAngle - s.span * 0.20
    ctx.beginPath()
    ctx.moveTo(Math.cos(a0) * r0, Math.sin(a0) * r0)
    ctx.lineTo(Math.cos(a1) * r1, Math.sin(a1) * r1)
    ctx.lineWidth = 0.7
    ctx.strokeStyle = 'rgba(230, 238, 255, 0.14)'
    ctx.stroke()
  } else if (kind === 'silver-foil') {
    // 明日方舟「莱茵银铂」：45° 极细工业斜线微排纹（Diagonal Hairline Hatch）+ 锐利冷白单束扫光
    ctx.save()
    ctx.rotate(s.midAngle + Math.PI / 4)
    ctx.beginPath()
    const step = 9
    for (let x = -wheelR * 1.4; x <= wheelR * 1.4; x += step) {
      ctx.moveTo(x, -wheelR * 1.4)
      ctx.lineTo(x, wheelR * 1.4)
    }
    ctx.lineWidth = 0.7
    ctx.strokeStyle = 'rgba(218, 232, 244, 0.085)'
    ctx.stroke()
    ctx.restore()

    // 干净冷银金属斜掠反光
    const sw = ((nowSec * 0.26 + (rot / TWO_PI) * 0.8 + sliceIdx * 0.21) % 1.8) - 0.4
    const p0 = (sw - 0.12) * wheelR
    const p1 = (sw + 0.12) * wheelR
    const ca = Math.cos(s.midAngle - 0.35)
    const sa = Math.sin(s.midAngle - 0.35)
    const sg = ctx.createLinearGradient(ca * p0, sa * p0, ca * p1, sa * p1)
    sg.addColorStop(0, 'rgba(220, 236, 248, 0)')
    sg.addColorStop(0.5, 'rgba(240, 248, 255, 0.18)')
    sg.addColorStop(1, 'rgba(220, 236, 248, 0)')
    ctx.fillStyle = sg
    ctx.fillRect(-wheelR, -wheelR, wheelR * 2, wheelR * 2)
  } else if (kind === 'arcane-ember') {
    // 明日方舟「绯红警示」：外弧窄带极克制工业警示斜杠微纹 + 低频绯红核心呼吸微晕
    const pulse = 0.5 + 0.5 * Math.sin(nowSec * 2.0 + sliceIdx)
    const core = ctx.createRadialGradient(0, 0, hubR * 0.85, 0, 0, wheelR * 0.55)
    core.addColorStop(0, rgba('#ee4c68', 0.14 + pulse * 0.08))
    core.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.fillStyle = core
    ctx.fillRect(-wheelR, -wheelR, wheelR * 2, wheelR * 2)

    // 外弧 16px 警示细带内的低透工业斜杠（严格约束在边缘，绝不干扰中间文字）
    ctx.save()
    ctx.beginPath()
    ctx.arc(0, 0, wheelR - 3, s.startAngle, s.endAngle)
    ctx.arc(0, 0, wheelR - 15, s.endAngle, s.startAngle, true)
    ctx.closePath()
    ctx.clip()
    const stripeCount = Math.max(4, Math.round(s.span * 22))
    ctx.lineWidth = 1.6
    ctx.strokeStyle = rgba('#ee4c68', 0.16 + pulse * 0.08)
    for (let k = 0; k < stripeCount; k++) {
      const a = s.startAngle + (k / stripeCount) * s.span
      ctx.beginPath()
      ctx.moveTo(Math.cos(a) * (wheelR - 16), Math.sin(a) * (wheelR - 16))
      ctx.lineTo(Math.cos(a + 0.045) * (wheelR - 2), Math.sin(a + 0.045) * (wheelR - 2))
      ctx.stroke()
    }
    ctx.restore()
  }

  /* ---------- 3. 手术刀级外弧高光色带 + 0.75px 发丝内弧 ---------- */
  // 外弧 2.4px 锋利信号色带（鸣潮/方舟高阶识别锚点）
  ctx.beginPath()
  ctx.arc(0, 0, wheelR - 1.3, s.startAngle, s.endAngle)
  ctx.lineWidth = 2.4
  ctx.strokeStyle = accentColor
  ctx.stroke()

  // 内缩 7px 极细 0.75px 发丝辅助线
  const innerArcR = wheelR - 7.5
  const padA = Math.min(0.035, s.span * 0.08)
  if (s.span > 0.16 && innerArcR > hubR + 20) {
    ctx.beginPath()
    ctx.arc(0, 0, innerArcR, s.startAngle + padA, s.endAngle - padA)
    ctx.lineWidth = 0.75
    ctx.strokeStyle = accentRgba(0.32)
    ctx.stroke()
  }

  /* ---------- 4. 极简无框层级菱点 / 宽扇区无框微字标（正向不倒置） ---------- */
  const badge = String(s.item?.fx?.badge || '').trim()
  if (badge && s.span >= 0.48 && wheelR >= 106) {
    // 沿外弧偏侧无框排布（避开正中径向词条线），大字距 9px 极简工业标
    const tagAngle = s.startAngle + s.span * 0.22
    const tx = Math.cos(tagAngle) * (wheelR - 18)
    const ty = Math.sin(tagAngle) * (wheelR - 18)
    const screenTag = ((rot + tagAngle) % TWO_PI + TWO_PI) % TWO_PI
    const flipTag = screenTag > 0.05 && screenTag < Math.PI - 0.05
    ctx.save()
    ctx.translate(tx, ty)
    ctx.rotate(tagAngle + Math.PI / 2 + (flipTag ? Math.PI : 0))
    ctx.font = '600 9px "Microsoft YaHei", "PingFang SC", sans-serif'
    ctx.fillStyle = spec.softAccent
    ctx.globalAlpha = 0.88
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(`◆ ${badge.slice(0, 4)}`, 0, 0)
    ctx.restore()
  } else if (s.span >= 0.18) {
    // 窄扇区自动收敛为单枚 2.8px 锋利菱点
    const dx = Math.cos(s.midAngle) * (wheelR - 8)
    const dy = Math.sin(s.midAngle) * (wheelR - 8)
    drawMinimalDiamond(ctx, dx, dy, 2.8, accentColor)
  }

  ctx.restore()
  return true
}
