// 仅在内存中检查书架几何与色彩合成。CSS 读取自源码，不连接浏览器、存储或应用。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import postcss from 'postcss'
import { parse } from '@vue/compiler-sfc'
import { coverTitleLayout, shelfCoverLayout, shelfSlots } from '../src/services/latent/shelf-layout.js'
import { createCpuBackdrop } from '../src/services/latent/cpu-backdrop.js'
import { FLOW_PRESETS, resolveFlowPalette } from '../src/services/latent/flow-palette.js'
import { hashString, cssGradientOf } from '../src/services/latent/palette.js'

const sheet = file => postcss.parse(readFileSync(new URL('../src/styles/skins/latent/' + file, import.meta.url), 'utf8'))

test('轮播有一个键盘焦点，写作按钮居中，进度独立显示', () => {
  const file = new URL('../src/components/skins/latent/LatentShelf.vue', import.meta.url)
  const { descriptor, errors } = parse(readFileSync(file, 'utf8'))
  assert.deepEqual(errors, [])
  function find(node, cls) {
    const result = []
    for (const child of node.children || []) {
      const classes = child.props?.find(prop => prop.name === 'class')?.value.content.split(/\s+/)
      if (classes?.includes(cls)) result.push(child)
      result.push(...find(child, cls))
    }
    return result
  }
  const [stage] = find(descriptor.template.ast, 'ls-stage')
  const [card] = find(stage, 'ls-card')
  const [actions] = find(stage, 'ls-actions')
  const [button] = find(actions, 'ls-primary')
  assert.equal(stage.props.find(p => p.name === 'tabindex').value.content, '0')
  assert.equal(card.props.find(p => p.name === 'tabindex').value.content, '-1')
  assert.match(card.props.find(p => p.name === 'for').exp.content, /\bin trackCards$/)
  const binding = name => card.props.find(p => p.arg?.content === name).exp.content
  assert.equal(binding('key'), 'slotKey')
  assert.equal(binding('inert'), "state === 'out'")
  assert.equal(binding('click'), 'pickCover(offset)')
  assert.equal(find(stage, 'ls-primary').length, 1)
  assert.equal(find(stage, 'ls-ghost').length, 0)
  assert.equal(find(actions, 'ls-dock').length, 0)
  const [footer] = find(stage, 'ls-footer')
  assert.equal(find(footer, 'ls-dock').length, 1)
  assert.equal(find(footer, 'ls-track').length, 1)
  assert.equal(find(footer, 'ls-dock-line').length, 2)
  assert.equal(find(footer, 'ls-dock-right').length, 1)
  assert.equal(card.props.find(p => p.arg?.content === 'dblclick').exp.content, 'browseCover(work)')
  assert.equal(button.tag, 'button')
  assert.equal(button.props.find(p => p.arg?.content === 'disabled').exp.content, 'actionDisabled')
  assert.equal(button.props.find(p => p.arg?.content === 'click').exp.content, 'openFocused')
})

test('空书架和单册不设过渡位，环形轮播中可见作品不重复', () => {
  for (const count of [0, 1, 2, 3, 4, 5, 6, 100]) {
    const works = Array.from({ length: count }, (_, id) => ({ id }))
    for (const radius of [1, 2]) {
      for (let focus = 0; focus < Math.max(count, 1); ++focus) {
        const track = shelfSlots(works, focus, radius)
        const slots = track.filter(s => s.state !== 'out')
        if (count <= 1) assert.equal(track.length, count)
        assert.ok(track.length <= 4 * radius + 1)
        assert.equal(new Set(track.map(s => s.slotKey)).size, track.length)
        assert.equal(slots.length, Math.min(count, radius * 2 + 1))
        assert.equal(new Set(slots.map(slot => slot.work)).size, slots.length)
        if (count) assert.deepEqual(slots.filter(s => s.state === 'focus').map(s => s.index), [focus])
        for (const { work, index, offset, state } of slots) {
          assert.equal(index, (focus + count + offset) % count)
          assert.equal(works[index], work)
          assert.ok(Math.abs(offset) <= radius)
          assert.equal(state, ['focus', 'near', 'far'][Math.abs(offset)])
        }
      }
    }
  }
})

test('两端逐格淡入淡出，跨首尾、反向及点远端时不卸载可见卡或横穿整排', () => {
  for (const count of [2, 3, 4, 5, 6, 7, 8, 28, 1000]) {
    const works = Array.from({ length: count }, (_, i) => ({ id: 'book-' + i }))
    for (const radius of [1, 2]) {
      const at = position => shelfSlots(works, (position % count + count) % count, radius, position)
      for (const position of [-1, 0, count - 1, count]) {
        const before = at(position)
        const moves = new Set([-1, 1, ...before.filter(s => s.state !== 'out').map(s => s.offset)])
        for (const delta of moves) {
          const after = at(position + delta)
          // 每一张正在显示或将要显示的封面都要在切换前后复用同一个节点。
          for (const [from, to, shift] of [[before, after, delta], [after, before, -delta]]) {
            for (const slot of from.filter(s => s.state !== 'out')) {
              const next = to.find(s => s.slotKey === slot.slotKey)
              assert.ok(next, '可见封面不能在过渡时被直接卸载')
              assert.equal(next.work, slot.work)
              assert.equal(next.offset, slot.offset - shift)
            }
          }
        }
      }
    }
  }
})

test('外侧卡沿原方向缩小并渐隐，不接收点击，减少动态时禁用过渡', () => {
  const css = sheet('latent-shelf.css')
  const rule = selector => css.nodes.find(node => node.selector === '.latent-shelf ' + selector)
  const read = (selector, prop) => rule(selector)?.nodes.find(d => d.prop === prop)?.value
  assert.equal(read('.ls-card.is-out', 'opacity'), '0')
  assert.equal(read('.ls-card.is-out', 'pointer-events'), 'none')
  assert.match(read('.ls-card.is-out', 'transform'), /var\(--x.*scale\(\.75\)/)
  assert.match(read('.ls-card', 'transition'), /transform .*opacity 420ms/)
  assert.ok(css.nodes.some(node => node.params === '(prefers-reduced-motion: reduce)' &&
    node.nodes.some(child => child.selector?.includes('.ls-card') && child.nodes.some(d => d.prop === 'transition' && d.value === 'none'))))
})

test('六字竖题按 Unicode 码点计数，长题与英数混排横排，缺封面仍有稳定渐变', () => {
  assert.equal(coverTitleLayout('  雾港纪年 '), '')
  assert.equal(coverTitleLayout('𠮷城旧梦初醒'), 'is-tall')
  assert.equal(coverTitleLayout('春山一夜雪未停'), 'is-wide')
  for (const title of ['海上A', '第2卷', '第６册', 'Été', '']) assert.equal(coverTitleLayout(title), 'is-wide')
  assert.equal(coverTitleLayout('长篇'.repeat(100) + 'ABC2026'), 'is-wide is-long')
  const flat = cssGradientOf({ id: 'shelf-no-cover' })
  assert.match(flat, /^linear-gradient\(.+#[\da-f]{6}/)
  assert.equal(cssGradientOf({ id: 'shelf-no-cover', author: '' }), flat)
})

test('轮播聚焦不在封面上叠加外框，常规按钮保留键盘焦点提示', () => {
  const css = sheet('latent-shelf.css')
  const rings = []
  css.walkRules(rule => {
    if (rule.nodes.some(d => d.prop === 'outline' && d.value !== 'none')) rings.push(...rule.selectors)
  })
  assert.ok(!rings.some(s => s.includes('.ls-stage:focus-visible .ls-card')))
  assert.ok(!rings.includes('.latent-shelf .ls-stage button:focus-visible'))
  assert.ok(rings.includes('.latent-shelf .ls-stage button:not(.ls-card):focus-visible'))
  assert.ok(rings.includes('.latent-shelf .ls-stage:focus-visible .ls-empty'))
})

test('封面适应实际余高和列宽，远景有空间才出现', () => {
  for (const width of [320, 480, 559, 560, 759, 760, 899, 900, 1080, 1280, 1920]) {
    let previous = 0
    for (let height = 176; height <= 480; ++height) {
      const { card, step, radius } = shelfCoverLayout(width, height)
      assert.ok(card >= previous && card >= 112 && card <= 212)
      assert.ok((card - 20) * 1.5 + 20 + 16 <= height)
      assert.ok(step > (1 + .85) * card / 2)
      if (radius === 2) assert.ok(step * 4 + card * .79 + 16 <= width)
      previous = card
    }
  }
  assert.equal(shelfCoverLayout(480, 400).card, 128)
  assert.equal(shelfCoverLayout(800, 400).card, 168)
  assert.equal(shelfCoverLayout(1280, 400).card, 212)
})

test('书架宽度每次增加 1px 时，切换封面档位不能丢掉两端的书', () => {
  for (const height of [176, 198, 236, 258, 304, 324, 356]) {
    let previous = 1
    for (let width = 320; width <= 1280; width++) {
      const { radius } = shelfCoverLayout(width, height)
      assert.ok(radius >= previous, width + ' × ' + height)
      previous = radius
    }
  }
  for (const width of [899, 900, 1000, 1031, 1032]) assert.equal(shelfCoverLayout(width, 356).radius, 2)
})

test('轮播恢复原三档尺寸、留白、近远层次，窄窗和矮窗不挤压下方进度', () => {
  // 880px 宽放不下 196px 的完整步进，最外两册需内收，仍保留 168px 卡宽。
  for (const [width, height, card, step] of [
    [1456, 356, 212, 248], [880, 304, 168, 182], [500, 236, 128, 150],
    [1080, 260, 168, 196], [1080, 200, 128, 150], [1080, 176, 112, 131]
  ]) {
    const layout = shelfCoverLayout(width, height)
    assert.equal(layout.card, card)
    assert.equal(layout.step, step)
  }
  const css = sheet('latent-shelf.css')
  const value = (selector, name) => css.nodes
    .filter(rule => rule.selectors?.includes('.latent-shelf ' + selector))
    .flatMap(rule => rule.nodes).findLast(d => d.prop === name)?.value
  assert.equal(value('.ls-card.is-near', 'opacity'), '.78')
  assert.equal(value('.ls-card.is-far', 'opacity'), '.42')
  assert.equal(value('.ls-focus', 'background'), undefined)
  assert.equal(value('.ls-stage', 'flex-direction'), 'column')
  assert.equal(value('.ls-stage', 'overflow'), 'hidden auto')
  assert.equal(value('.ls-row', 'min-height'), '176px')
  assert.equal(value('.ls-focus', 'flex'), 'none')
  assert.equal(value('.ls-footer', 'flex'), 'none')
  assert.equal(value('.ls-footer', 'margin-top'), 'auto')
  assert.equal(value('.ls-dock', 'width'), '100%')
  assert.equal(value('.ls-count', 'background'), 'rgb(8 9 12 / .5)')
  assert.equal(value('.ls-round', 'background'), 'rgb(255 255 255 / .1)')
  assert.equal(value('.ls-round:enabled:hover', 'transform'), 'translateY(-1px)')
  assert.equal(value('.ls-dock', 'grid-column'), '2')
  assert.equal(value('.ls-dock-right', 'grid-column'), '3')
})

test('封面独立于界面缩放，竖排不截字，横排不覆盖编号', () => {
  const css = sheet('latent-shelf.css')
  assert.equal(coverTitleLayout('星尘旅人'), '')
  assert.equal(coverTitleLayout('Agent v2 验证作品'), 'is-wide is-long')
  for (const [card, title, tall] of [[212, 27, 22], [168, 22, 18], [128, 16, 14], [112, 13, 12]]) {
    // 在非整数缩放下，1px 的边线可能取整到物理像素，内页宽度会略有偏差。
    const inner = card - 20
    function stylesAt(width, ...selectors) {
      const values = {}
      css.walkRules(rule => {
        if (!rule.selectors.some(s => selectors.includes(s.replace('.latent-shelf ', '')))) return
        if (rule.parent.type === 'atrule') {
          const max = rule.parent.params.match(/^cover \(max-width: (\d+)px\)$/)
          if (!max || width > Number(max[1])) return
        }
        rule.walkDecls(d => { values[d.prop] = d.value })
      })
      return values
    }
    const styles = (...selectors) => stylesAt(inner, ...selectors)
    assert.equal(styles('.ls-glass')['--ui-font-scale'], '1')
    for (const width of [inner - .5, inner + .5]) {
      assert.equal(stylesAt(width, '.ls-glyph-title')['font-size'], title + 'px')
    }
    const spine = styles('.ls-glyph-latin')
    const wide = styles('.ls-glyph-title', '.ls-glyph-title.is-wide')
    assert.ok(parseFloat(wide.left) > parseFloat(spine.left) + parseFloat(spine['font-size']))
    for (const face of [wide, styles('.ls-glyph-title', '.ls-glyph-title.is-wide', '.ls-glyph-title.is-wide.is-long')]) {
      const height = inner * 1.5 - parseFloat(face.top) - parseFloat(face.bottom)
      const line = parseFloat(face['font-size']) * Number(face['line-height'])
      assert.ok(line * Number(face['-webkit-line-clamp']) <= height, '混排书名末行不能截断')
    }
    for (const size of [4, 5, 6]) {
      const vertical = styles('.ls-glyph-title', size === 6 ? '.ls-glyph-title.is-tall' : '')
      const font = size === 6 ? tall : title
      assert.equal(vertical['font-size'], font + 'px')
      assert.equal(vertical['white-space'], 'nowrap')
      const need = size * font * (1 + parseFloat(vertical['letter-spacing']))
      const space = inner * 1.5 - parseFloat(vertical.top) - parseFloat(vertical.bottom)
      assert.ok(need <= space, JSON.stringify({ size, card, need, space }))
    }
  }
})

function themeColors(dark) {
  const css = sheet('panel-material.css')
  const vars = new Map()
  for (const rule of css.nodes) {
    const root = "html body[data-skin='dsh']"
    if (rule.selector !== root && !(dark && rule.selector === root + "[data-ns-panel-theme='dark']")) continue
    for (const decl of rule.nodes) if (decl.prop?.startsWith('--')) vars.set(decl.prop, decl.value)
  }
  sheet('latent-shelf.css').walkDecls(/^--ls-(ink|dock-bg)$/, decl => vars.set(decl.prop, decl.value))
  function color(name) {
    const token = vars.get(name)
    assert.ok(token, name)
    if (token.startsWith('var(')) return color(token.slice(4, -1))
    if (/^#[\da-f]{3}$/i.test(token)) return [...token.slice(1)].map(hex => parseInt(hex + hex, 16))
    if (/^#[\da-f]{6}$/i.test(token)) return token.slice(1).match(/../g).map(hex => parseInt(hex, 16))
    assert.match(token, /^rgb\([\d. /]+\)$/)
    return token.match(/\d*\.?\d+/g).map(Number)
  }
  return color
}

function over([r, g, b, opacity = 1], bg) {
  return [r, g, b].map((n, i) => n * opacity + bg[i] * (1 - opacity))
}
function luminance(rgb) {
  const [r, g, b] = rgb.map(n => n / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4)
  return .2126 * r + .7152 * g + .0722 * b
}
function contrast(fg, bg) {
  const a = luminance(over(fg, bg)), b = luminance(bg)
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
}

// 调用现有 CPU 像素算法，仅读取给定时刻的内存帧，不启用动画循环。
function sampleFrames(t) {
  const presets = FLOW_PRESETS.map(({ colors }) => resolveFlowPalette({ mode: 'custom', colors }))
  const covers = new Map()
  for (let i = 0; i < 256 && covers.size < 12; i++) {
    const id = 'cover-' + i
    covers.set(hashString(id) % 12, resolveFlowPalette(null, { id }))
  }
  assert.equal(covers.size, 12)
  const samples = [[0, 0, 0], [255, 255, 255]]
  const ctx = {
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData({ data }) {
      const pixels = []
      for (let i = 0; i < data.length; i += 4) pixels.push([data[i], data[i + 1], data[i + 2]])
      pixels.sort((a, b) => luminance(a) - luminance(b))
      samples.push(pixels[0], pixels[Math.floor(pixels.length / 2)], pixels.at(-1))
    }
  }
  globalThis.window = new EventTarget()
  globalThis.document = Object.assign(new EventTarget(), { hidden: false })
  globalThis.cancelAnimationFrame = () => {}
  t.after(() => {
    delete globalThis.window
    delete globalThis.document
    delete globalThis.cancelAnimationFrame
  })
  const palettes = [resolveFlowPalette(), ...presets, ...covers.values()]
  for (const palette of palettes) {
    const canvas = { getContext: () => ctx, clientWidth: 1080, clientHeight: 680 }
    const cpu = createCpuBackdrop(canvas, { palette, simWidth: 40, reducedMotion: true, time: 0 })
    try {
      for (const time of [13, 37]) cpu.syncTransitionTime(time)
    } finally { cpu.dispose() }
  }
  assert.equal(samples.length, 2 + palettes.length * 3 * 3)
  return samples
}

test('恢复幻流分层玻璃，保留优化前的透光度、底色与稿纸磨砂', () => {
  const light = themeColors(false), dark = themeColors(true)
  assert.deepEqual(light('--panel-glass'), [249, 245, 237, .76])
  assert.deepEqual(light('--panel-paper'), [255, 252, 246, .81])
  assert.deepEqual(light('--panel-card'), [255, 252, 246, .89])
  assert.deepEqual(dark('--panel-glass'), [30, 31, 39, .88])
  assert.deepEqual(dark('--panel-paper'), [25, 26, 33, .93])
  for (const color of [light, dark]) {
    assert.deepEqual(color('--canvas-glass'), [24, 23, 35, .32])
    assert.deepEqual(color('--ls-dock-bg'), [8, 9, 12, .46])
  }
  const vars = new Map()
  sheet('panel-light.css').walkDecls(/^--panel-/, d => vars.set(d.prop, d.value))
  assert.equal(vars.get('--panel-glass-side'), 'var(--panel-glass)')
  assert.equal(vars.get('--panel-glass-main'), 'rgb(252 248 240 / .70)')
  assert.equal(vars.get('--panel-paper-filter'), 'blur(26px) saturate(1.35)')
})

test('检查明暗主题各预设、封面与黑白边界的文字对比度，透明面板逐帧与原版比较', t => {
  const samples = sampleFrames(t)
  assert.ok(samples.length > 150)
  for (const dark of [false, true]) {
    const color = themeColors(dark)
    // 原版玻璃透出浅色背景时，浅字并非始终达到 4.5。以同一底色上的原版字色为下限，
    // 原来达标的组合以及未改的实色控件仍须达到 4.5。
    const originalInk = {
      '--ls-ink': [255, 255, 255], '--canvas-title': [255, 255, 255], '--canvas-muted': [222, 212, 232],
      ...(!dark && {
        '--panel-quiet': [78, 77, 92], '--panel-control': [109, 107, 118],
        '--panel-accent': [40, 79, 138], '--panel-danger': [142, 38, 56],
        '--panel-warning': [120, 72, 34], '--panel-success': [35, 96, 68]
      })
    }
    let minimum = Infinity, belowTarget = 0
    function check(name, bg) {
      const ratio = contrast(color(name), bg)
      minimum = Math.min(minimum, ratio)
      if (ratio < 4.5) belowTarget++
      const required = originalInk[name] ? Math.min(4.5, contrast(originalInk[name], bg)) : 4.5
      assert.ok(ratio >= required, JSON.stringify({ dark, name, bg, ratio, required }))
    }
    check('--panel-base', color('--panel-ink'))
    check('--char-edge-label-ink', color('--char-edge-label-bg'))
    for (const frame of samples) {
      const glass = over(color('--panel-glass'), frame)
      const card = over(color('--panel-card'), frame)
      const paper = over(color('--panel-paper'), frame)
      const canvas = over(color('--canvas-glass'), frame)
      check('--ls-ink', over(color('--ls-dock-bg'), frame))
      for (const bg of [glass, card, paper, color('--panel-active'), over(color('--panel-hover'), glass), over(color('--panel-hover'), card)]) {
        for (const role of ['ink', 'muted', 'quiet', 'control', 'accent', 'danger', 'warning', 'success']) check('--panel-' + role, bg)
      }
      for (const bg of [canvas, over(color('--canvas-control-hover'), canvas)]) {
        check('--canvas-title', bg)
        check('--canvas-muted', bg)
      }
      check('--canvas-selection-ink', over(color('--canvas-selection'), canvas))
    }
    t.diagnostic((dark ? '暗色' : '浅色') + '最低对比度 ' + minimum.toFixed(2) + '∶1，底色样本 ' + samples.length + '，低于 4.5∶1 的组合 ' + belowTarget)
  }
})
