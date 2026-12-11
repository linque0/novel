/**
 * shallow-dream-ui-verify.mjs — 恍然梦【浅眠】幻流基础界面专项 CDP 真机验收脚本。
 * 遵循开发流程 §5.1：连接单一 dev 实例（--profile=dev --remote-debugging-port=9222），
 * 验证深/浅双主题、22px 悬浮圆角玻璃岛、零挤压中央稿纸、选材与模块感知、空态芯片回填与字号缩放。
 */
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { connect } from './_cdp-lib.mjs'

const outDir = process.env.VERIFY_OUT_DIR || 'tools/_shallow-dream-verify'
mkdirSync(outDir, { recursive: true })

const c = await connect('http://', Number(process.env.CDP_PORT || 9222))
const results = []

async function ev(code) {
  const v = await c.evalx(code)
  if (v?.PAGE_ERR) throw new Error(v.PAGE_ERR)
  return v
}

async function wait(code, timeout = 15000) {
  const until = Date.now() + timeout
  while (Date.now() < until) {
    if (await ev(code)) return
    await c.sleep(80)
  }
  throw new Error('Timed out waiting for: ' + code)
}

async function shot(name, width = 1440, height = 900) {
  await c.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false
  })
  await c.sleep(220)
  const data = await c.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: false
  })
  const file = `${outDir}/${name}.png`
  writeFileSync(file, Buffer.from(data.data, 'base64'))
  return file
}

async function test(name, fn) {
  try {
    await fn()
    results.push({ name, ok: true })
    console.log('PASS ' + name)
  } catch (e) {
    results.push({ name, ok: false, error: e.message })
    console.error('FAIL ' + name + ' — ' + e.message)
    throw e
  }
}

let savedPrefs = null

try {
  await wait('!!window.__ns?.getWork')
  await c.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
  })

  // 记录初始偏好并切入第一本验证书的「正文」工作台
  savedPrefs = await ev(`(async () => {
    const ui = (await import('/src/stores/ui.js')).useUiStore()
    const shelf = (await import('/src/stores/shelf.js')).useShelfStore()
    const work = window.__ns.getWork()
    await shelf.refresh()
    const prev = {
      skin: ui.skin,
      experimentalFeatures: ui.experimentalFeatures,
      panelTheme: document.body.dataset.nsPanelTheme || '',
      uiFontScale: ui.uiFontScale,
      aiDrawerOpen: ui.aiDrawerOpen,
      aiDrawerWidth: ui.aiDrawerWidth
    }
    await ui.setSkin('dsh')
    await ui.setPref('experimentalFeatures', true)
    ui.aiDrawerOpen = false
    ui.focusMode = false
    ui.readMode = false
    if (!work.work) {
      const first = shelf.works.find(w => !w.deletedAt)
      if (!first) throw new Error('dev 书架没有可用验证作品')
      await work.open(first.id)
    }
    work.tab = 'chapters'
    window.__sdVerify = { ui, work }
    return prev
  })()`)

  await wait('!!document.querySelector(".rich-host") && !!document.querySelector(".app-topbar [data-ai-mode=light]")')

  await test('1. 展开浅眠悬浮玻璃岛不挤压中央稿纸布局（0px 偏移）', async () => {
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
    await c.sleep(150)
    const before = await ev(`(() => {
      const r = document.querySelector('.rich-host').getBoundingClientRect()
      return { left: Math.round(r.left), width: Math.round(r.width) }
    })()`)

    await ev(`document.querySelector('.app-topbar [data-ai-mode=light]').click(); true`)
    await c.sleep(300)
    const probe = await ev(`(() => {
      const dock = document.querySelector('.ai-dock')
      return {
        open: window.__sdVerify.ui.aiDrawerOpen,
        exp: window.__sdVerify.ui.experimentalAiEnabled,
        hasDock: !!dock,
        cls: dock?.className || '',
        hasSdRoot: !!document.querySelector('.sd-root'),
        rects: dock ? dock.getClientRects().length : 0,
        display: dock ? getComputedStyle(dock).display : ''
      }
    })()`)
    console.log('DOCK PROBE:', JSON.stringify(probe))
    await wait('!!document.querySelector(".ai-dock.is-latent-dock .sd-root") && document.querySelector(".ai-dock.is-latent-dock").getClientRects().length > 0')
    await c.sleep(180)

    const after = await ev(`(() => {
      const r = document.querySelector('.rich-host').getBoundingClientRect()
      return { left: Math.round(r.left), width: Math.round(r.width) }
    })()`)
    assert.deepEqual(after, before, `中央稿纸位置发生偏移: before=${JSON.stringify(before)} after=${JSON.stringify(after)}`)
  })

  await test('2. 深色暗流玻璃材质、22px 圆角、呼吸留白与无老旧顶栏残留', async () => {
    await ev(`document.body.dataset.nsPanelTheme = 'dark'; true`)
    await c.sleep(160)
    const metrics = await ev(`(() => {
      const dock = document.querySelector('.ai-dock.is-latent-dock')
      const cs = getComputedStyle(dock)
      const r = dock.getBoundingClientRect()
      const head = dock.querySelector('.sd-head')
      const oldHead = dock.querySelector('.ai-drawer-head')
      const bodyCs = getComputedStyle(dock.querySelector('.sd-root'))
      return {
        radius: cs.borderTopLeftRadius,
        backdrop: cs.backdropFilter || cs.webkitBackdropFilter,
        rightGap: Math.round(window.innerWidth - r.right),
        bottomGap: Math.round(window.innerHeight - r.bottom),
        hasNewHead: !!head,
        hasOldHead: !!oldHead,
        titleText: dock.querySelector('.sd-title')?.textContent?.trim(),
        pillText: dock.querySelector('.sd-mode-pill')?.textContent?.trim(),
        ink: bodyCs.color
      }
    })()`)
    assert.equal(metrics.radius, '22px')
    assert.match(metrics.backdrop, /blur\(/)
    assert.ok(metrics.rightGap >= 10, `右缘应保留呼吸留白，实际=${metrics.rightGap}`)
    assert.ok(metrics.bottomGap >= 10, `底缘应保留呼吸留白，实际=${metrics.bottomGap}`)
    assert.equal(metrics.hasNewHead, true)
    assert.equal(metrics.hasOldHead, false, '幻流下不应渲染旧的 .ai-drawer-head')
    assert.equal(metrics.titleText, '恍然梦')
    assert.equal(metrics.pillText, '浅眠')
    const closeHit = await ev(`(() => {
      const btn = document.querySelector('.ai-dock.is-latent-dock .sd-head-actions button[aria-label*="收起"]')
      const r = btn.getBoundingClientRect()
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return !!(hit && (hit === btn || btn.contains(hit)))
    })()`)
    assert.equal(closeHit, true, '浅眠顶栏收起按钮不应被批注/章节竖轨遮挡')
    await shot('01-shallow-dream-dark-1440', 1440, 900)
  })

  await test('3. 浅色暖霜毛玻璃主题完整切换与高可读性', async () => {
    await ev(`document.body.dataset.nsPanelTheme = 'light'; true`)
    await c.sleep(200)
    const light = await ev(`(() => {
      const dock = document.querySelector('.ai-dock.is-latent-dock')
      const cs = getComputedStyle(dock)
      const rootCs = getComputedStyle(dock.querySelector('.sd-root'))
      const sendCs = getComputedStyle(dock.querySelector('.sd-send-btn'))
      return {
        bg: cs.backgroundColor,
        ink: rootCs.color,
        sendBg: sendCs.backgroundColor
      }
    })()`)
    assert.notEqual(light.ink, 'rgb(251, 249, 245)', '浅色主题墨色应切换为深墨')
    await shot('02-shallow-dream-light-1440', 1440, 900)
  })

  await test('4. 空态五阶段起点胶囊交互、模型浮层展开与模块上下文实时感知', async () => {
    await ev(`document.body.dataset.nsPanelTheme = 'dark'; true`)
    await c.sleep(120)
    // 点击第一枚引导胶囊，校验文本自动回填输入盒
    await ev(`document.querySelector('.sd-starter-chip').click(); true`)
    await c.sleep(100)
    const filled = await ev(`document.querySelector('.sd-textarea').value`)
    assert.ok(filled.includes('文风'), '点击正文引导胶囊应回填提示文本')

    // 打开模型选择毛玻璃浮层并截图
    await ev(`document.querySelector('.sd-pill-btn').click(); true`)
    await wait('!!document.querySelector(".sd-popover")')
    await shot('03-shallow-dream-popover-1440', 1440, 900)
    await ev(`document.querySelector('.sd-pill-btn').click(); true`)

    // 切到大纲模块，校验上下文胶囊实时切换为「大纲」
    await ev(`window.__sdVerify.work.tab = 'outline'; true`)
    await wait('document.querySelector(".sd-ctx-module")?.textContent?.trim() === "大纲"')
    await shot('04-shallow-dream-outline-1440', 1440, 900)

    // 切回正文并验证 120% 全局字号缩放下无横向溢出
    await ev(`window.__sdVerify.work.tab = 'chapters'; document.documentElement.style.setProperty('--ui-font-scale', '1.2'); true`)
    await c.sleep(160)
    const overflow = await ev(`(() => {
      const el = document.querySelector('.sd-root')
      return el.scrollWidth > el.clientWidth + 1
    })()`)
    assert.equal(overflow, false, '120% 字号缩放下浅眠面板不应出现横向溢出')
    await shot('05-shallow-dream-scale120-1440', 1440, 900)
  })

  await test('5. 收起浅眠后完整隐藏，顶栏按钮状态恢复', async () => {
    await ev(`document.querySelector('.sd-head-actions button[aria-label*="收起"]').click(); true`)
    await wait('window.__sdVerify.ui.aiDrawerOpen === false')
    const pressed = await ev(`document.querySelector('.app-topbar [data-ai-mode=light]')?.getAttribute('aria-pressed')`)
    assert.equal(pressed, 'false')
  })

  console.log(`ALL PASSED (${results.length}/${results.length})`)
} catch (err) {
  console.error('VERIFY ERROR:', err?.stack || err)
  process.exitCode = 1
} finally {
  if (savedPrefs) {
    await ev(`(async () => {
      const p = ${JSON.stringify(savedPrefs)}
      const ui = window.__sdVerify?.ui
      if (ui) {
        ui.aiDrawerOpen = p.aiDrawerOpen
        await ui.setPref('experimentalFeatures', p.experimentalFeatures)
      }
      if (p.panelTheme) document.body.dataset.nsPanelTheme = p.panelTheme
      document.documentElement.style.setProperty('--ui-font-scale', String((Number(p.uiFontScale) || 100) / 100))
      return true
    })()`).catch(() => {})
  }
  c.ws?.close?.()
  process.exit(process.exitCode || 0)
}
