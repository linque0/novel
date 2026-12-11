/**
 * 角色随机轮盘 · 「幻流星仪」双形态 CDP 端到端验收脚本（严格遵循 docs/开发流程.md §5.1）：
 * - 复用运行中的 npm run dev（5173 + CDP 9222）及 dev 库已有验证书，不新建 profile 或破坏整库；
 * - 依次验证：
 *   1) 首次唤出默认右侧无遮罩悬浮抽屉（420px / 底部静默托盘默认收起 / 零横溢 / 星仪 Canvas 渲染）；
 *   2) 抽屉开启时可穿透点击左侧名录直接切人；
 *   3) 卷宗编辑态下抽屉注入实时同步表单草稿，展开静默托盘点击撤销精准还原；
 *   4) 抽屉左缘拖宽（~500px）并无损切换至「巨幅舞台 + 右侧安静单栏」双区大工作台与持久化记忆；
 *   5) 抽屉轮盘下拉菜单新建自定义轮盘、落位配置与批量权重词条持久化落库；
 *   6) 模式① 一键存为作品灵感卡片不跳离人物页；
 *   7) 模式③ 逐盘抽选 + 锁定 + 本地拼装预览 + 确认创建角色、自动选中并关闭；
 * - 结尾完整清理本次测试产生的临时角色、临时灵感与轮盘配置。
 */
import fs from 'node:fs'
import path from 'node:path'
import { connect } from './_cdp-lib.mjs'

const shotArg = process.argv.find((a) => a.startsWith('--shot-dir='))
const shotDir = shotArg ? shotArg.slice('--shot-dir='.length) : ''

const c = await connect('5173')
await c.sleep(800)

const results = []
const check = (name, ok, detail = '') => {
  results.push(Boolean(ok))
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  —— ' + String(detail).slice(0, 260) : ''))
}

async function captureShot(filename) {
  if (!shotDir) return
  try {
    const vis = await c.evalx('document.visibilityState')
    if (vis === 'hidden') {
      const win = await c.send('Browser.getWindowForTarget')
      if (win?.windowId) {
        await c.send('Browser.setWindowBounds', { windowId: win.windowId, bounds: { windowState: 'normal' } })
      }
      await c.send('Page.bringToFront')
      await c.sleep(320)
    }
    const vis2 = await c.evalx('document.visibilityState')
    if (vis2 === 'hidden') {
      console.warn('SHOT_SKIP_HIDDEN', filename)
      return
    }
    fs.mkdirSync(shotDir, { recursive: true })
    const res = await Promise.race([
      c.send('Page.captureScreenshot', { format: 'png' }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('screenshot timeout')), 4000))
    ])
    if (res?.data) {
      fs.writeFileSync(path.join(shotDir, filename), Buffer.from(res.data, 'base64'))
      console.log('SHOT ' + path.join(shotDir, filename))
    }
  } catch (e) {
    console.warn('SHOT_FAIL', filename, e?.message || e)
  }
}

const workExpr = `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('work')`
const shelfExpr = `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shelf')`

// 0. 确认页面来自 5173 dev 实例，备份既有 charwheel:v1 配置，清空以校验首次默认抽屉态
const envInfo = await c.evalx(`(async () => {
  const url = location.href
  const prevCfg = await window.__ns.db.appconfig.get('charwheel:v1')
  await window.__ns.db.appconfig.delete('charwheel:v1')
  const shelf = ${shelfExpr}
  await shelf.refresh()
  const books = (shelf.works || []).map(w => ({ id: w.id, title: w.title }))
  return { url, hasPrevCfg: !!prevCfg, prevCfg: prevCfg ? prevCfg.value : null, books }
})()`)
check('0. 连接 5173 dev 实例成功', String(envInfo?.url || '').includes('5173'), envInfo?.url)

const targetBook =
  (envInfo?.books || []).find((b) => b.title.includes('关系图验证书')) ||
  (envInfo?.books || []).find((b) => b.title.includes('验证书')) ||
  (envInfo?.books || [])[0]

if (!targetBook) {
  console.error('BLOCKED: dev 库中没有可用的验证书')
  process.exit(2)
}

const cleanup = {
  prevCfg: envInfo.prevCfg,
  hasPrevCfg: envInfo.hasPrevCfg,
  createdSnippetIds: [],
  createdCharIds: []
}

try {
  // 1. 打开验证书并切到人物模块（人物卷宗）
  const openRes = await c.evalx(`(async () => {
    const w = ${workExpr}
    if (w.work?.id !== ${JSON.stringify(targetBook.id)}) {
      await w.open(${JSON.stringify(targetBook.id)})
    }
    w.tab = 'characters'
    w.charView = 'list'
    const ui = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('ui')
    ui.view = 'work'
    return {
      workTitle: w.work?.title || '',
      charCount: w.liveCharacters.length,
      activeChar: w.activeCharacter?.name || w.liveCharacters[0]?.name || ''
    }
  })()`)
  await c.sleep(900)
  check('1. 打开验证书并进入人物工作台', Boolean(openRes && !openRes.PAGE_ERR && openRes.workTitle && openRes.charCount >= 2), JSON.stringify(openRes))

  // 2. 首次唤出默认右侧无遮罩抽屉（静默托盘默认折叠、星仪 Canvas 渲染、零横溢）
  const openModal = await c.evalx(`(() => {
    const btns = [...document.querySelectorAll('[data-act="open-char-wheel"]')]
    btns[0]?.click()
    return { triggerCount: btns.length }
  })()`)
  await c.sleep(600)
  const drawerState = await c.evalx(`(() => {
    const host = document.querySelector('.cw-host')
    const modal = document.querySelector('.cw-modal')
    const tray = document.querySelector('.cw-tray')
    const canvas = document.querySelector('.cw-canvas')
    const r = modal?.getBoundingClientRect()
    const cr = canvas?.getBoundingClientRect()
    const hostPointer = host ? getComputedStyle(host).pointerEvents : ''
    return {
      isDrawer: modal?.classList.contains('is-drawer'),
      hostPointer,
      drawerW: Math.round(r?.width || 0),
      trayCollapsed: Boolean(tray && !tray.classList.contains('open')),
      canvasW: Math.round(cr?.width || 0),
      overflowX: modal ? modal.scrollWidth - modal.clientWidth : -1
    }
  })()`)
  check(
    '2. 首次唤出默认右侧无遮罩抽屉（420px / 静默托盘折叠 / 零横溢）',
    openModal.triggerCount >= 2 &&
      drawerState.isDrawer &&
      drawerState.hostPointer === 'none' &&
      drawerState.drawerW >= 400 &&
      drawerState.drawerW <= 440 &&
      drawerState.trayCollapsed &&
      drawerState.canvasW >= 220 &&
      drawerState.overflowX <= 1,
    JSON.stringify(drawerState)
  )
  await captureShot('01-drawer-redesign.png')

  // 2b. 抽屉态左右中线箭头按序切换轮盘 + 眉标序号同步
  const arrowSeqRes = await c.evalx(`(() => {
    const prevBtn = document.querySelector('[data-act="prev-wheel"]')
    const nextBtn = document.querySelector('[data-act="next-wheel"]')
    const name0 = document.querySelector('.cw-picker-name')?.textContent || ''
    const idx0 = document.querySelector('.cw-eyebrow-idx')?.textContent || ''
    nextBtn?.click()
    return { hasBoth: !!(prevBtn && nextBtn), name0, idx0 }
  })()`)
  await c.sleep(200)
  const arrowAfterNext = await c.evalx(`(() => {
    const name1 = document.querySelector('.cw-picker-name')?.textContent || ''
    const idx1 = document.querySelector('.cw-eyebrow-idx')?.textContent || ''
    document.querySelector('[data-act="prev-wheel"]')?.click()
    return { name1, idx1 }
  })()`)
  await c.sleep(200)
  const arrowAfterPrev = await c.evalx(`(() => ({
    name2: document.querySelector('.cw-picker-name')?.textContent || '',
    idx2: document.querySelector('.cw-eyebrow-idx')?.textContent || ''
  }))()`)
  check(
    '2b. 抽屉态左右箭头按序切换轮盘且眉标序号同步',
    arrowSeqRes.hasBoth &&
      arrowSeqRes.name0 === '性格特质' &&
      arrowAfterNext.name1 === '特殊能力' &&
      arrowAfterNext.idx1.startsWith('2 /') &&
      arrowAfterPrev.name2 === '性格特质' &&
      arrowAfterPrev.idx2.startsWith('1 /'),
    JSON.stringify({ ...arrowSeqRes, ...arrowAfterNext, ...arrowAfterPrev })
  )

  // 2c. 鼠标悬停转盘圆形外边缘拖拽放大轮盘（抽屉自动撑宽 + 持久化）及双击外缘复位
  const edgeBefore = await c.evalx(`(() => {
    const canvas = document.querySelector('.cw-canvas')
    const r = canvas.getBoundingClientRect()
    const edgeX = r.left + r.width - 8
    const edgeY = r.top + r.height / 2
    canvas.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: edgeX, clientY: edgeY }))
    canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: edgeX, clientY: edgeY }))
    canvas.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: edgeX + 46, clientY: edgeY }))
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: edgeX + 46, clientY: edgeY }))
    return { beforeCanvasW: Math.round(r.width) }
  })()`)
  await c.sleep(280)
  const edgeAfterGrow = await c.evalx(`(async () => {
    const canvas = document.querySelector('.cw-canvas')
    const r = canvas.getBoundingClientRect()
    const drawerW = Math.round(document.querySelector('.cw-modal').getBoundingClientRect().width)
    const row = await window.__ns.db.appconfig.get('charwheel:v1')
    const savedSize = row?.value?.prefs?.drawerWheelSize ?? null
    // 双击外缘复位
    const edgeX = r.left + r.width - 8
    const edgeY = r.top + r.height / 2
    canvas.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: edgeX, clientY: edgeY }))
    return { afterCanvasW: Math.round(r.width), drawerW, savedSize }
  })()`)
  await c.sleep(260)
  const edgeAfterReset = await c.evalx(`(async () => {
    const row = await window.__ns.db.appconfig.get('charwheel:v1')
    return { resetSize: row?.value?.prefs?.drawerWheelSize ?? null }
  })()`)
  check(
    '2c. 鼠标拖拽转盘圆形外缘缩放（联动撑宽抽屉+持久化）与双击复位',
    edgeAfterGrow.afterCanvasW > edgeBefore.beforeCanvasW + 25 &&
      edgeAfterGrow.drawerW > 420 &&
      edgeAfterGrow.savedSize > edgeBefore.beforeCanvasW &&
      edgeAfterReset.resetSize === null,
    JSON.stringify({ ...edgeBefore, ...edgeAfterGrow, ...edgeAfterReset })
  )

  // 3. 穿透交互：抽屉保持打开，点击左侧人物名录切换角色
  const switchCharRes = await c.evalx(`(() => {
    const w = ${workExpr}
    const beforeId = w.selCharacterId
    const rows = [...document.querySelectorAll('.char-person')]
    const other = rows.find(r => !r.classList.contains('on'))
    other?.click()
    return {
      beforeId,
      afterId: w.selCharacterId,
      afterName: w.activeCharacter?.name || '',
      drawerStillOpen: !!document.querySelector('.cw-modal.is-drawer')
    }
  })()`)
  await c.sleep(250)
  check(
    '3. 抽屉开启时可穿透点击左侧人物名录直接切人',
    Boolean(switchCharRes.afterId && switchCharRes.afterId !== switchCharRes.beforeId && switchCharRes.drawerStillOpen),
    JSON.stringify(switchCharRes)
  )

  // 4. 卷宗编辑态 + 抽屉注入实时同步草稿 + 展开静默托盘撤销精准还原
  await c.evalx(`(() => {
    const editBtn = [...document.querySelectorAll('.char-pane-foot button')].find(b => b.textContent.includes('编辑档案'))
    editBtn?.click()
    const injectTab = [...document.querySelectorAll('.cw-mode-tabs button')].find(b => b.textContent.includes('注入'))
    injectTab?.click()
    return 1
  })()`)
  await c.sleep(300)
  await c.evalx(`document.querySelector('.cw-hub-btn')?.click()`)
  await c.sleep(160)
  await c.evalx(`document.querySelector('.cw-hub-btn')?.click()`)
  await c.sleep(300)

  const draftSyncRes = await c.evalx(`(() => {
    const tagsInput = document.querySelector('.char-edit input[placeholder*="雾港"]')
    const beforeTags = tagsInput ? tagsInput.value : null
    const drawn = document.querySelector('.cw-reveal-text')?.textContent || ''
    const trayText = document.querySelector('.cw-tray-handle')?.textContent || ''
    document.querySelector('[data-act="inject-primary"]')?.click()
    return { beforeTags, drawn, trayText }
  })()`)
  await c.sleep(220)
  // 展开底部静默托盘查看撤销记录并截一张「编辑态 + 托盘展开」图
  await c.evalx(`document.querySelector('[data-act="toggle-tray"]')?.click()`)
  await c.sleep(280)
  await captureShot('02-drawer-tray-open.png')

  const draftAfterRes = await c.evalx(`(() => {
    const tagsInput = document.querySelector('.char-edit input[placeholder*="雾港"]')
    const afterTags = tagsInput ? tagsInput.value : null
    const trayOpen = !!document.querySelector('.cw-tray.open')
    const undoBtn = [...document.querySelectorAll('.cw-inject-log-row button')].find(b => b.textContent.includes('撤销'))
    undoBtn?.click()
    return { afterTags, trayOpen }
  })()`)
  await c.sleep(220)
  const draftUndoRes = await c.evalx(`(() => {
    const tagsInput = document.querySelector('.char-edit input[placeholder*="雾港"]')
    const afterUndo = tagsInput ? tagsInput.value : null
    const cancelBtn = [...document.querySelectorAll('.char-edit-buttons button')].find(b => b.textContent.includes('取消'))
    cancelBtn?.click()
    return { afterUndo }
  })()`)
  await c.sleep(250)
  check(
    '4. 卷宗编辑态实时同步草稿，展开底部静默托盘撤销精准还原',
    Boolean(
      draftSyncRes.trayText.includes('草稿实时同步') &&
      draftSyncRes.drawn &&
      draftAfterRes.trayOpen &&
      draftAfterRes.afterTags &&
      draftAfterRes.afterTags.includes(draftSyncRes.drawn) &&
      draftUndoRes.afterUndo === draftSyncRes.beforeTags
    ),
    JSON.stringify({ ...draftSyncRes, ...draftAfterRes, ...draftUndoRes })
  )

  // 5. 左缘拖宽 + 无损切换至「巨幅舞台 + 右侧安静单栏」双区大工作台
  await c.evalx(`(() => {
    const resizer = document.querySelector('.cw-drawer-resizer')
    const r = resizer.getBoundingClientRect()
    resizer.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.left + 4, clientY: r.top + 80 }))
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: r.left - 80, clientY: r.top + 80 }))
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: r.left - 80, clientY: r.top + 80 }))
    return 1
  })()`)
  await c.sleep(220)
  const resizedW = await c.evalx(`Math.round(document.querySelector('.cw-modal').getBoundingClientRect().width)`)
  await c.evalx(`document.querySelector('[data-act="toggle-presentation"]')?.click()`)
  await c.sleep(360)
  await captureShot('03-modal-redesign.png')

  const modalState = await c.evalx(`(async () => {
    const modal = document.querySelector('.cw-modal')
    const host = document.querySelector('.cw-host')
    const navItems = document.querySelectorAll('.cw-wheel-nav-item').length
    const hasOldLeftRail = !!document.querySelector('.cw-rail')
    const canvasW = Math.round(document.querySelector('.cw-canvas')?.getBoundingClientRect()?.width || 0)
    const row = await window.__ns.db.appconfig.get('charwheel:v1')
    return {
      isModal: host?.classList.contains('is-modal') && !modal?.classList.contains('is-drawer'),
      navItems,
      hasOldLeftRail,
      canvasW,
      preservedLogs: document.querySelectorAll('.cw-inject-log-row').length,
      savedPresentation: row?.value?.prefs?.presentation,
      savedWidth: row?.value?.prefs?.drawerWidth
    }
  })()`)
  check(
    '5. 左缘拖宽并无损切换双区大工作台（无左栏挤压 / 顶横条 6 盘 / 持久化）',
    resizedW >= 480 &&
      modalState.isModal &&
      !modalState.hasOldLeftRail &&
      modalState.navItems >= 6 &&
      modalState.canvasW >= 340 &&
      modalState.preservedLogs >= 1 &&
      modalState.savedPresentation === 'modal' &&
      modalState.savedWidth >= 480,
    JSON.stringify({ resizedW, ...modalState })
  )

  // 5b. 顶部轮盘横条滚轮隔离（只横滚本栏、绝不冒泡切盘）+ 顶部标题与横条选中高亮同步
  const navWheelRes = await c.evalx(`(() => {
    const list = document.querySelector('.cw-wheel-nav-list')
    const activeItem = document.querySelector('.cw-wheel-nav-item.on span')
    const brandActive = document.querySelector('[data-field="active-wheel-title"] strong')
    const beforeName = activeItem?.textContent?.trim() || ''
    const brandName = brandActive?.textContent?.trim() || ''
    // 临时缩窄容器宽度确保触发真实横向溢出滚动，测试完毕立即复原
    const prevMaxW = list.style.maxWidth
    list.style.maxWidth = '220px'
    list.scrollLeft = 0
    const beforeScroll = list.scrollLeft
    list.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 120 }))
    const afterScroll = list.scrollLeft
    const afterName = document.querySelector('.cw-wheel-nav-item.on span')?.textContent?.trim() || ''
    list.style.maxWidth = prevMaxW
    return { beforeName, brandName, afterName, beforeScroll, afterScroll }
  })()`)
  await c.sleep(160)
  check(
    '5b. 顶部轮盘横条滚轮专属横向滚动（不冒泡切盘）且顶栏同步显示当前选中轮盘',
    Boolean(
      navWheelRes.beforeName &&
      navWheelRes.brandName === navWheelRes.beforeName &&
      navWheelRes.afterName === navWheelRes.beforeName &&
      navWheelRes.afterScroll > navWheelRes.beforeScroll
    ),
    JSON.stringify(navWheelRes)
  )

  // 6. 模式① 一键存为作品灵感卡片不跳离人物页
  const beforeSnipIds = await c.evalx(`(${workExpr}).liveSnippets.map(s => s.id)`)
  await c.evalx(`(() => {
    const tab = [...document.querySelectorAll('.cw-mode-tabs button')].find(b => b.textContent.includes('灵感'))
    tab?.click()
    return 1
  })()`)
  await c.sleep(200)
  const mode1Res = await c.evalx(`(() => {
    const saveBtn = [...document.querySelectorAll('.cw-reveal-actions button')].find(b => b.textContent.includes('存为灵感卡'))
    saveBtn?.click()
    const w = ${workExpr}
    return { tabAfterSave: w.tab, snippetIds: w.liveSnippets.map(s => s.id) }
  })()`)
  const addedSnips = (mode1Res.snippetIds || []).filter((id) => !(beforeSnipIds || []).includes(id))
  cleanup.createdSnippetIds.push(...addedSnips)
  check(
    '6. 模式① 一键存为作品灵感卡片且不跳离人物页',
    addedSnips.length === 1 && mode1Res.tabAfterSave === 'characters',
    JSON.stringify({ added: addedSnips.length, tab: mode1Res.tabAfterSave })
  )

  // 7. 切回抽屉态 -> 轮盘下拉行尾编辑图标直达编辑 + 下拉新建自定义轮盘、落位与批量权重词条持久化
  await c.evalx(`document.querySelector('[data-act="toggle-presentation"]')?.click()`)
  await c.sleep(260)
  await c.evalx(`document.querySelector('[data-act="wheel-picker"]')?.click()`)
  await c.sleep(200)
  const pickerEditRes = await c.evalx(`(() => {
    const btns = [...document.querySelectorAll('.cw-picker-pop [data-act="edit-wheel-row"]')]
    const second = btns[1]
    second?.click()
    return { editBtnCount: btns.length }
  })()`)
  await c.sleep(240)
  const directEditState = await c.evalx(`(() => {
    const editorOpen = !!document.querySelector('.cw-editor')
    const pickerClosed = !document.querySelector('.cw-picker-pop')
    const editingName = document.querySelector('.cw-editor input[data-field="name"]')?.value || ''
    const doneBtn = [...document.querySelectorAll('.cw-editor-head button')].find(b => b.textContent.includes('完成编辑'))
    doneBtn?.click()
    return { editorOpen, pickerClosed, editingName }
  })()`)
  await c.sleep(220)
  check(
    '6b. 轮盘下拉列表行尾编辑图标一键直达对应轮盘编辑',
    pickerEditRes.editBtnCount >= 6 && directEditState.editorOpen && directEditState.pickerClosed && directEditState.editingName === '特殊能力',
    JSON.stringify({ ...pickerEditRes, ...directEditState })
  )

  await c.evalx(`document.querySelector('[data-act="wheel-picker"]')?.click()`)
  await c.sleep(200)
  await c.evalx(`document.querySelector('[data-act="create-wheel"]')?.click()`)
  await c.sleep(260)
  await c.evalx(`(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    const nameInput = document.querySelector('.cw-editor input[data-field="name"]')
    setter.call(nameInput, '星仪测试盘')
    nameInput.dispatchEvent(new Event('input', { bubbles: true }))
    const fieldSlotBtn = [...document.querySelectorAll('.cw-slot-option')].find(b => b.textContent.includes('自定义字段'))
    fieldSlotBtn?.click()
    return 1
  })()`)
  await c.sleep(180)
  await c.evalx(`(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    const fieldKeyInput = document.querySelector('.cw-editor input[data-field="fieldKey"]')
    setter.call(fieldKeyInput, '星仪特质')
    fieldKeyInput.dispatchEvent(new Event('input', { bubbles: true }))
    const bulkTab = [...document.querySelectorAll('.cw-subtabs button')].find(b => b.textContent.includes('批量粘贴'))
    bulkTab?.click()
    return 1
  })()`)
  await c.sleep(180)
  await c.evalx(`(() => {
    const ta = document.querySelector('.cw-bulk-box textarea')
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(ta, '青灯古卷 *3\\n白衣踏雪 *2')
    ta.dispatchEvent(new Event('input', { bubbles: true }))
    const applyBtn = [...document.querySelectorAll('.cw-bulk-foot button')].find(b => b.textContent.includes('应用批量词条'))
    applyBtn?.click()
    return 1
  })()`)
  await c.sleep(200)
  await c.evalx(`(() => {
    const doneBtn = [...document.querySelectorAll('.cw-editor-head button')].find(b => b.textContent.includes('完成编辑'))
    doneBtn?.click()
    return 1
  })()`)
  await c.sleep(320)
  const persistedWheel = await c.evalx(`(async () => {
    const row = await window.__ns.db.appconfig.get('charwheel:v1')
    const found = (row?.value?.wheels || []).find(w => w.name === '星仪测试盘')
    return found ? { name: found.name, fieldKey: found.fieldKey, count: found.items.length, w0: found.items[0]?.weight } : null
  })()`)
  check(
    '7. 抽屉下拉新建自定义轮盘、落位与批量权重词条并持久化',
    Boolean(persistedWheel && persistedWheel.fieldKey === '星仪特质' && persistedWheel.count === 2 && persistedWheel.w0 === 3),
    JSON.stringify(persistedWheel)
  )

  // 7b. 自选颜色浮窗（18 色板 + HEX 输入 #ffe066）与权重旁特效 ✨ 配置 + 抽屉/大工作台双形态标杆演出试播
  await c.evalx(`document.querySelector('[data-act="edit-wheel"]')?.click()`)
  await c.sleep(240)
  const colorPopRes = await c.evalx(`(() => {
    const dot = document.querySelector('.cw-item-row [data-act="pick-color"]')
    dot?.click()
    return 1
  })()`)
  await c.sleep(160)
  const colorSetRes = await c.evalx(`(() => {
    const swatchCount = document.querySelectorAll('.cw-color-pop .cw-swatch-btn').length
    const hexInput = document.querySelector('.cw-color-pop input[data-field="hex-color"]')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(hexInput, '#ffe066')
    hexInput.dispatchEvent(new Event('input', { bubbles: true }))
    hexInput.dispatchEvent(new Event('blur', { bubbles: true }))
    document.body.click()
    return { swatchCount, appliedHex: hexInput?.value || '' }
  })()`)
  await c.sleep(260)
  const savedColor = await c.evalx(`(async () => {
    const row = await window.__ns.db.appconfig.get('charwheel:v1')
    const found = (row?.value?.wheels || []).find(w => w.name === '星仪测试盘')
    return found?.items?.[0]?.color || ''
  })()`)
  check(
    '7b. 自选颜色浮窗（18 色板 + HEX 自定义色）即时生效并持久化',
    colorSetRes.swatchCount === 18 && savedColor === '#ffe066',
    JSON.stringify({ ...colorSetRes, savedColor })
  )

  // 7c. 权重旁特效按钮默认关闭 → 套用鎏金星陨 + 自定义徽标「绝世」→ 抽屉态 3D 闪卡试播 + 大工作台剧场出金 + 炉石秘纹翻牌试播
  const fxSetupRes = await c.evalx(`(() => {
    const propsGroup = document.querySelector('.cw-item-row .cw-item-props')
    const hasWeightAndFxTogether = Boolean(propsGroup?.querySelector('.cw-weight-box') && propsGroup?.querySelector('[data-act="edit-item-fx"]'))
    const fxBtn = propsGroup?.querySelector('[data-act="edit-item-fx"]')
    const initiallyActive = !!fxBtn?.classList.contains('active')
    fxBtn?.click()
    return { hasWeightAndFxTogether, initiallyActive }
  })()`)
  await c.sleep(180)
  await c.evalx(`document.querySelector('.cw-fx-pop [data-preset="legendary"]')?.click()`)
  await c.sleep(140)
  await c.evalx(`(() => {
    const badgeInput = document.querySelector('.cw-fx-pop input[data-field="fx-badge"]')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(badgeInput, '绝世')
    badgeInput.dispatchEvent(new Event('input', { bubbles: true }))
    return 1
  })()`)
  await c.sleep(160)
  await c.evalx(`document.querySelector('.cw-fx-pop [data-act="preview-item-fx"]')?.click()`)
  await c.sleep(320)
  const drawerPreviewRes = await c.evalx(`(() => {
    const fxEl = document.querySelector('.cw-reveal-fx')
    const isDrawerFx = !!fxEl?.classList.contains('is-drawer')
    const badge = document.querySelector('.cw-reveal-fx [data-field="fx-badge"]')?.textContent?.trim() || ''
    document.querySelector('.cw-reveal-fx [data-act="close-reveal"]')?.click()
    return { isDrawerFx, badge }
  })()`)
  await c.sleep(320)

  // 切至大工作台测试剧场出金 + 炉石风秘纹翻牌
  await c.evalx(`document.querySelector('[data-act="toggle-presentation"]')?.click()`)
  await c.sleep(260)
  await c.evalx(`document.querySelector('.cw-item-row .cw-item-props [data-act="edit-item-fx"]')?.click()`)
  await c.sleep(160)
  await c.evalx(`document.querySelector('.cw-fx-pop [data-act="preview-item-fx"]')?.click()`)
  await c.sleep(180)
  const modalCinemaRes = await c.evalx(`(() => {
    const fxEl = document.querySelector('.cw-reveal-fx')
    const isModalCinema = Boolean(fxEl?.classList.contains('is-modal') && fxEl?.classList.contains('is-cinema'))
    fxEl?.click() // 跳过剧场序幕直达卡片
    return { isModalCinema }
  })()`)
  await c.sleep(220)
  await c.evalx(`document.querySelector('.cw-reveal-fx [data-act="close-reveal"]')?.click()`)
  await c.sleep(300)

  // 测试炉石风秘纹翻牌：单一真双面 preserve-3d 容器，先呈背面，点击后 0°→180° 连续翻开正面
  await c.evalx(`document.querySelector('.cw-item-row .cw-item-props [data-act="edit-item-fx"]')?.click()`)
  await c.sleep(160)
  await c.evalx(`(() => {
    document.querySelector('.cw-fx-pop [data-preset="hearth"]')?.click()
    return 1
  })()`)
  await c.sleep(140)
  await c.evalx(`document.querySelector('.cw-fx-pop [data-act="preview-item-fx"]')?.click()`)
  await c.sleep(220)
  const hearthBackRes = await c.evalx(`(() => {
    const flipCard = document.querySelector('.cw-reveal-fx .cw-flip-card')
    const backBtn = document.querySelector('.cw-reveal-fx [data-act="flip-card"]')
    const hasCardback = Boolean(flipCard && !flipCard.classList.contains('flipped') && backBtn)
    backBtn?.click()
    return { hasCardback }
  })()`)
  await c.sleep(300)
  const hearthFrontRes = await c.evalx(`(() => {
    const flippedToFront = Boolean(
      document.querySelector('.cw-reveal-fx .cw-flip-card.flipped') &&
      document.querySelector('.cw-reveal-fx .cw-holo-card.is-front')
    )
    document.querySelector('.cw-reveal-fx [data-act="close-reveal"]')?.click()
    return { flippedToFront }
  })()`)
  await c.sleep(320)

  // 测试全息立体投影（极简 Three.js 3D 悬浮薄晶牌 + 双纤细金属星环）
  await c.evalx(`document.querySelector('.cw-item-row .cw-item-props [data-act="edit-item-fx"]')?.click()`)
  await c.sleep(160)
  await c.evalx(`document.querySelector('.cw-fx-pop [data-preset="cosmos"]')?.click()`)
  await c.sleep(140)
  await c.evalx(`document.querySelector('.cw-fx-pop [data-act="preview-item-fx"]')?.click()`)
  await c.sleep(320)
  const holo3dRes = await c.evalx(`(() => {
    const hasHoloStage = !!document.querySelector('.cw-reveal-fx .cw-holo-stage')
    const hasCardBox = !!document.querySelector('.cw-reveal-fx .cw-holo-card')
    const wrap = document.querySelector('.cw-reveal-fx .cw-holo3d-wrap')
    const canvas = document.querySelector('.cw-reveal-fx .cw-holo3d-canvas')
    const webglReady = !!wrap?.classList.contains('ready')
    const cameraZ = Number(wrap?.dataset?.cameraZ || 0)
    const rect = canvas?.getBoundingClientRect()
    const canvasW = Math.round(rect?.width || 0)
    const canvasH = Math.round(rect?.height || 0)
    // 点击画布左上角空白区（薄晶牌外部）验证 Raycaster 精准点击退出
    const blankX = (rect?.left || 0) + 14
    const blankY = (rect?.top || 0) + 14
    wrap?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 2, clientX: blankX, clientY: blankY }))
    wrap?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 2, clientX: blankX, clientY: blankY }))
    return { hasHoloStage, hasCardBox, webglReady, cameraZ, canvasW, canvasH }
  })()`)
  await c.sleep(340)
  const holoClosedByBlank = await c.evalx(`(() => {
    const activeFx = document.querySelector('.cw-reveal-fx:not(.cw-fx-fade-leave-active)')
    const anyFx = document.querySelector('.cw-reveal-fx')
    const closedByBlank = !activeFx
    if (!closedByBlank) activeFx.querySelector('[data-act="close-reveal"]')?.click()
    return { closedByBlank, fxClass: anyFx?.className || '' }
  })()`)
  await c.sleep(280)

  // 测试剧场星仪（Three.js 实时 PBR 3D 红绒火漆信封抽出烫金棉纸邀请函 + 精确视距 + 点击空白退出）
  await c.evalx(`document.querySelector('.cw-item-row .cw-item-props [data-act="edit-item-fx"]')?.click()`)
  await c.sleep(160)
  await c.evalx(`document.querySelector('.cw-fx-pop [data-preset="theater"]')?.click()`)
  await c.sleep(140)
  await c.evalx(`document.querySelector('.cw-fx-pop [data-act="preview-item-fx"]')?.click()`)
  await c.sleep(380)
  const theater3dRes = await c.evalx(`(() => {
    const activeFx = document.querySelector('.cw-reveal-fx:not(.cw-fx-fade-leave-active)')
    const hasTheaterStage = !!activeFx?.querySelector('.cw-theater-stage')
    const hasTheaterCardBox = !!activeFx?.querySelector('.cw-holo-card')
    const wrap = activeFx?.querySelector('.cw-theater3d-wrap')
    const canvas = activeFx?.querySelector('.cw-theater3d-canvas')
    const theaterWebglReady = !!wrap?.classList.contains('ready')
    const theaterLayout = wrap?.dataset?.layout || ''
    const theaterCameraZ = Number(wrap?.dataset?.cameraZ || 0)
    const rect = canvas?.getBoundingClientRect()
    const blankX = (rect?.left || 0) + 14
    const blankY = (rect?.top || 0) + 14
    wrap?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 3, clientX: blankX, clientY: blankY }))
    wrap?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 3, clientX: blankX, clientY: blankY }))
    return { hasTheaterStage, hasTheaterCardBox, theaterWebglReady, theaterLayout, theaterCameraZ }
  })()`)
  await c.sleep(320)
  const theaterClosedByBlank = await c.evalx(`(() => {
    const activeFx = document.querySelector('.cw-reveal-fx:not(.cw-fx-fade-leave-active)')
    const theaterClosed = !activeFx
    if (!theaterClosed) activeFx.querySelector('[data-act="close-reveal"]')?.click()
    const doneBtn = [...document.querySelectorAll('.cw-editor-head button')].find(b => b.textContent.includes('完成编辑'))
    doneBtn?.click()
    return { theaterClosed }
  })()`)
  await c.sleep(240)
  check(
    '7c. 权重旁特效组默认关闭 + 抽屉闪卡 / 剧场出金 / 秘纹翻牌 / Three.js 3D 薄晶牌与 3D 火漆信封抽出通过',
    Boolean(
      fxSetupRes.hasWeightAndFxTogether &&
      !fxSetupRes.initiallyActive &&
      drawerPreviewRes.isDrawerFx &&
      drawerPreviewRes.badge.includes('绝世') &&
      modalCinemaRes.isModalCinema &&
      hearthBackRes.hasCardback &&
      hearthFrontRes.flippedToFront &&
      holo3dRes.hasHoloStage &&
      !holo3dRes.hasCardBox &&
      holo3dRes.webglReady &&
      holo3dRes.cameraZ >= 6.5 &&
      holo3dRes.canvasW >= 240 &&
      holo3dRes.canvasH >= 200 &&
      holoClosedByBlank.closedByBlank &&
      theater3dRes.hasTheaterStage &&
      !theater3dRes.hasTheaterCardBox &&
      theater3dRes.theaterWebglReady &&
      theater3dRes.theaterLayout === 'modal-layered' &&
      theater3dRes.theaterCameraZ >= 3.8 &&
      theater3dRes.theaterCameraZ <= 14 &&
      theaterClosedByBlank.theaterClosed
    ),
    JSON.stringify({ ...fxSetupRes, ...drawerPreviewRes, ...modalCinemaRes, ...hearthBackRes, ...hearthFrontRes, ...holo3dRes, ...holoClosedByBlank, ...theater3dRes, ...theaterClosedByBlank })
  )

  // 8. 大工作台模式③ 逐盘抽选 + 锁定 + 本地拼装预览并建卡（当前已在大工作台态）
  await c.sleep(160)
  await c.evalx(`(() => {
    const tab = [...document.querySelectorAll('.cw-mode-tabs button')].find(b => b.textContent.includes('生成'))
    tab?.click()
    return 1
  })()`)
  await c.sleep(220)
  for (let i = 0; i < 2; i++) {
    await c.evalx(`document.querySelector('.cw-hub-btn')?.click()`)
    await c.sleep(160)
    await c.evalx(`document.querySelector('.cw-hub-btn')?.click()`)
    await c.sleep(820)
  }
  await c.evalx(`(() => {
    const unlocked = [...document.querySelectorAll('.cw-collect-row.filled')].find(el => !el.classList.contains('locked'))
    unlocked?.querySelector('.cw-collect-acts button')?.click()
    return 1
  })()`)
  await c.sleep(200)
  await captureShot('04-modal-mode3-redesign.png')

  await c.evalx(`(() => {
    const btn = [...document.querySelectorAll('.cw-side-foot button')].find(b => b.textContent.includes('本地一键拼装'))
    btn?.click()
    return 1
  })()`)
  await c.sleep(280)
  await c.evalx(`(() => {
    const nameEl = document.querySelector('.cw-preview-name')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(nameEl, '星仪测试角色_临时')
    nameEl.dispatchEvent(new Event('input', { bubbles: true }))
    const confirmBtn = [...document.querySelectorAll('.cw-preview-foot button')].find(b => b.textContent.includes('确认创建'))
    confirmBtn?.click()
    return 1
  })()`)
  await c.sleep(300)
  const createRes = await c.evalx(`(() => {
    const w = ${workExpr}
    const created = w.liveCharacters.find(ch => ch.name === '星仪测试角色_临时')
    return {
      closed: !document.querySelector('.cw-modal'),
      createdId: created?.id || null,
      activeId: w.selCharacterId
    }
  })()`)
  if (createRes?.createdId) cleanup.createdCharIds.push(createRes.createdId)
  check(
    '8. 模式③ 逐盘锁定与本地拼装建卡、自动选中并关闭工作台',
    Boolean(createRes?.createdId && createRes.activeId === createRes.createdId && createRes.closed),
    JSON.stringify(createRes)
  )
} finally {
  await c.evalx(`(async () => {
    const w = ${workExpr}
    for (const cid of ${JSON.stringify(cleanup.createdCharIds)}) {
      await w.deleteCharacter(cid)
      await window.__ns.db.characters.delete(cid)
      w.characters = w.characters.filter(x => x.id !== cid)
    }
    for (const sid of ${JSON.stringify(cleanup.createdSnippetIds)}) {
      await w.deleteSnippet(sid)
      await window.__ns.db.snippets.delete(sid)
      w.snippets = w.snippets.filter(x => x.id !== sid)
    }
    if (${JSON.stringify(cleanup.hasPrevCfg)}) {
      await window.__ns.db.appconfig.put({ key: 'charwheel:v1', value: ${JSON.stringify(cleanup.prevCfg)} })
    } else {
      await window.__ns.db.appconfig.delete('charwheel:v1')
    }
    return 1
  })()`)
  console.log('CLEANUP_DONE')
}

const okAll = results.length > 0 && results.every(Boolean)
console.log(`\nSUMMARY: ${results.filter(Boolean).length}/${results.length} checks passed.`)
process.exit(okAll ? 0 : 1)
