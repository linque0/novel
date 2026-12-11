/**
 * 角色随机轮盘 Web Audio 合成音效（零外部音频依赖）：
 * - playWheelTick(velocityRatio, anticipation): 指针拨过扇区边线时的清脆拨片声；前兆期轻柔叠加高频金属泛音
 * - playWheelLand(soundStyle): 常规落定双音 + 4 套标杆特效和弦（鎏金钟鸣 / 琉璃全息 / 秘纹重击 / 星仪八音盒）
 * - playWheelFlipBurst(soundStyle): 炉石风「秘纹翻牌」点击翻开瞬间的爆发和弦
 * 所有调用在音频上下文不可用或被策略阻止时静默降级，绝不阻断交互。
 */

let audioCtx = null

function ensureContext() {
  if (typeof window === 'undefined') return null
  const Ctx = window.AudioContext || window.webkitAudioContext
  if (!Ctx) return null
  if (!audioCtx) {
    try {
      audioCtx = new Ctx()
    } catch {
      return null
    }
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {})
  }
  return audioCtx
}

export function unlockWheelAudio() {
  ensureContext()
}

function playTone(ctx, { freq, endFreq = null, type = 'sine', start, duration, peak = 0.08, attack = 0.012 }) {
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, start)
  if (endFreq !== null) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + duration)
  }

  gain.gain.setValueAtTime(0.0001, start)
  gain.gain.linearRampToValueAtTime(peak, start + attack)
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration)

  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.start(start)
  osc.stop(start + duration + 0.02)
}

export function playWheelTick(velocityRatio = 0.6, anticipation = 0) {
  const ctx = ensureContext()
  if (!ctx) return
  try {
    const now = ctx.currentTime
    const v = Math.max(0.08, Math.min(1, Number(velocityRatio) || 0.5))
    const ant = Math.max(0, Math.min(1, Number(anticipation) || 0))

    // 主拨片声
    playTone(ctx, {
      freq: 520 + v * 360 + ant * 120,
      endFreq: 190 + ant * 60,
      type: 'triangle',
      start: now,
      duration: 0.032 + ant * 0.018,
      peak: 0.08 + v * 0.07,
      attack: 0.003
    })

    // 前兆蓄力期：叠加一缕轻柔高频星铃泛音，拉满临近命中的期待感
    if (ant > 0.12) {
      playTone(ctx, {
        freq: 1174.66 + ant * 293.66, // D6 → G6 蓄力上扬
        type: 'sine',
        start: now + 0.004,
        duration: 0.085 + ant * 0.06,
        peak: 0.022 + ant * 0.036,
        attack: 0.006
      })
    }
  } catch {
    // 静默降级
  }
}

export function playWheelLand(soundStyle = 'default') {
  const ctx = ensureContext()
  if (!ctx) return
  try {
    const now = ctx.currentTime

    if (soundStyle === 'chime-gold') {
      // 致敬原神/星铁出金：温暖辉煌 Dmaj9 上行钟鸣琶音 + 柔亮星铃泛音
      const notes = [587.33, 739.99, 880.0, 1108.73, 1318.51, 1760.0]
      notes.forEach((freq, idx) => {
        const start = now + idx * 0.062
        playTone(ctx, {
          freq,
          type: idx < 3 ? 'triangle' : 'sine',
          start,
          duration: 0.42 + idx * 0.055,
          peak: idx === notes.length - 1 ? 0.085 : 0.068,
          attack: 0.012
        })
      })
      // 底层暖和弦托底
      playTone(ctx, { freq: 293.66, type: 'sine', start: now, duration: 0.72, peak: 0.055, attack: 0.03 })
      return
    }

    if (soundStyle === 'chime-holo') {
      // 致敬 Pokémon 全息 / Balatro 幻彩：晶莹剔透的琉璃 Lydian 闪光爬音
      const notes = [659.25, 987.77, 1244.51, 1479.98, 1975.53]
      notes.forEach((freq, idx) => {
        const start = now + idx * 0.048
        playTone(ctx, {
          freq,
          type: 'sine',
          start,
          duration: 0.34 + idx * 0.04,
          peak: 0.062,
          attack: 0.008
        })
      })
      playTone(ctx, { freq: 2489.02, type: 'sine', start: now + 0.16, duration: 0.42, peak: 0.032, attack: 0.015 })
      return
    }

    if (soundStyle === 'chime-hearth') {
      // 致敬炉石传说卡背落地：沉稳蓄力低鼓 + 炽亮铜鸣五度提示
      playTone(ctx, {
        freq: 145,
        endFreq: 52,
        type: 'triangle',
        start: now,
        duration: 0.28,
        peak: 0.12,
        attack: 0.008
      })
      ;[523.25, 783.99, 1046.5].forEach((freq, idx) => {
        playTone(ctx, {
          freq,
          type: idx === 0 ? 'triangle' : 'sine',
          start: now + 0.04 + idx * 0.045,
          duration: 0.44,
          peak: 0.062,
          attack: 0.014
        })
      })
      return
    }

    if (soundStyle === 'chime-theater') {
      // 致敬重返未来：1999：复古八音盒/钢片琴大七和弦，克制优雅
      const notes = [440.0, 554.37, 659.25, 830.61, 987.77]
      notes.forEach((freq, idx) => {
        const start = now + idx * 0.088
        playTone(ctx, {
          freq,
          type: 'sine',
          start,
          duration: 0.56,
          peak: 0.056,
          attack: 0.01
        })
      })
      return
    }

    // 默认温和 D5 -> A5 五度落定
    const notes = [587.33, 880]
    notes.forEach((freq, idx) => {
      playTone(ctx, {
        freq,
        type: 'sine',
        start: now + idx * 0.055,
        duration: 0.28,
        peak: idx === 0 ? 0.09 : 0.075,
        attack: 0.012
      })
    })
  } catch {
    // 静默降级
  }
}

export function playWheelFlipBurst(soundStyle = 'chime-hearth') {
  const ctx = ensureContext()
  if (!ctx) return
  try {
    const now = ctx.currentTime
    // 翻卡破风轻冲击 + 辉煌展开和弦
    playTone(ctx, {
      freq: 210,
      endFreq: 68,
      type: 'triangle',
      start: now,
      duration: 0.18,
      peak: 0.11,
      attack: 0.005
    })
    const chord =
      soundStyle === 'chime-gold'
        ? [587.33, 880, 1174.66, 1479.98, 1760]
        : soundStyle === 'chime-holo'
          ? [659.25, 987.77, 1318.51, 1975.53]
          : [523.25, 659.25, 783.99, 1046.5, 1318.51]
    chord.forEach((freq, idx) => {
      playTone(ctx, {
        freq,
        type: idx < 2 ? 'triangle' : 'sine',
        start: now + 0.02 + idx * 0.036,
        duration: 0.54,
        peak: 0.068,
        attack: 0.01
      })
    })
  } catch {
    // 静默降级
  }
}
