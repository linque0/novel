/* 功能面板窗口管理（开发计划 9.2-W5）：
 * - panel:open 打开（或聚焦已存在的）模块面板窗口，URL 注入 ?panel=<type>:<workId>:<entityId>
 * - 实体/模块级锁表：同作品同实体全应用仅一个可写面板；锁变更经 panel:event 广播到所有窗口
 * - 面板几何按类型记忆（userData/panel-geometry.json），恢复时夹取到可见屏内
 * - 生命周期：关闭或移交前逐窗保存并复核；窗口实际关闭后才释放锁
 */
const { BrowserWindow, ipcMain, screen, app, shell, autoUpdater } = require('electron')
const path = require('path')
const fs = require('fs')
const { windowIconPath } = require('./window-icon.cjs')
const { overlayWindowOptions, attachWindowChrome } = require('./window-chrome.cjs')
const {panelLockKey,panelLocksConflict}=require('./panel-locks.cjs')

const isDev = !!process.env.NOVEL_STUDIO_DEV || process.argv.includes('--dev')

const PANEL_META = {
  chapter: { label: '正文', w: 1080, h: 740 },
  outline: { label: '大纲', w: 1200, h: 780 },
  characters: { label: '人物', w: 1080, h: 740 },
  lore: { label: '设定', w: 1080, h: 740 },
  snippets: { label: '灵感', w: 960, h: 660 },
  settings: { label: '设置', w: 1000, h: 700, frame: false },
  'writing-analysis': { label: '写作分析', w: 1440, h: 880, frame: false, minW: 620 },
  'ai-presets': { label: '恍然梦预设', w: 1160, h: 800, minW: 950, minH: 650 },
  ai: { label: '恍然梦', w: 480, h: 780, minW: 380, minH: 520 },
  agent: { label: '恍然梦创作台', w: 1440, h: 900, minW: 1100, minH: 720 }
}

let mainWindow = null
const panels = [] // { win, key, spec }
const locks = new Map() // key -> panelKey
let preparationSequence = 0
let checking = false
const closing = new Set()
const liveWindows = () => BrowserWindow.getAllWindows().filter(w => !w.isDestroyed())
const busy = () => checking || closing.size > 0

// 主窗和独立窗共用两次确认。较早完成的窗口保持冻结，直至所有窗口通过版本复核。
async function withSavedWindows(windows, kind, workId, commit, receive = null) {
  if (busy() || !windows.length) return { ok: false, reason: 'save-busy' }
  checking = true
  const token = String(++preparationSequence)
  const request = async (win, action, value = '') => {
    const args = JSON.stringify([action, token, kind, workId, value])
    return win.webContents.executeJavaScript(`window.__saveBarrier?.(...${args})`, true)
  }
  let timer, message = '', committed = false
  const timeoutError = new Error('等待窗口保存超时，请检查各窗口后重试')
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(timeoutError), 15000)
  })
  try {
    for (const action of ['prepare', 'verify']) {
      // 所有旧写入都已结束，此时让接收方读取新章，再复核所有窗口的版本。
      if (action === 'verify' && receive) {
        const loaded = await Promise.race([request(receive.win, 'receive', receive.id), deadline])
        if (loaded !== true) throw new Error('未能读取最新正文')
      }
      const checks = windows.map(async win => {
        if (await request(win, action) !== true) throw new Error('仍有窗口未确认保存，请检查后重试')
      })
      await Promise.race([Promise.all(checks), deadline])
    }
    if (windows.some(win => win.isDestroyed()) ||
        (windows.includes(mainWindow) && liveWindows().some(win => !windows.includes(win)))) {
      throw new Error('窗口发生变化，请重试')
    }
    const result = commit()
    committed = result.ok
    return result
  } catch (error) {
    message = error === timeoutError ? timeoutError.message : '仍有窗口未确认保存，请检查后重试'
    return { ok: false, reason: 'save-failed' }
  } finally {
    clearTimeout(timer)
    if (!committed || kind !== 'close') {
      if (kind === 'close') for (const win of windows) closing.delete(win)
      // 不等待已无响应的渲染进程。恢复请求带令牌，晚到的结果不能批准新一轮操作。
      for (const win of windows) if (!win.isDestroyed()) request(win, 'resume', message).catch(() => {})
    }
    checking = false
  }
}

function requestClose(win) {
  const windows = win === mainWindow ? liveWindows() : [win]
  return withSavedWindows(windows, 'close', '', () => {
    for (const target of windows) closing.add(target)
    for (const target of windows) if (target !== win) target.close()
    win.close()
    return { ok: true }
  })
}

function guardClose(win, beforeClose) {
  win.on('close', event => {
    if (closing.has(win) || quittingForUpdate) {
      beforeClose?.()
      return
    }
    event.preventDefault()
    void requestClose(win)
  })
  win.on('closed', () => closing.delete(win))
}

let quittingForUpdate = false

function lockKeyOf(spec) {
  return panelLockKey(spec)
}

/* ---------- 几何记忆 ---------- */
function geomFile() {
  return path.join(app.getPath('userData'), 'panel-geometry.json')
}
function loadGeom() {
  try {
    return JSON.parse(fs.readFileSync(geomFile(), 'utf-8')) || {}
  } catch {
    return {}
  }
}
function saveGeom(type, bounds) {
  try {
    const all = loadGeom()
    all[type] = bounds
    fs.writeFileSync(geomFile(), JSON.stringify(all), 'utf-8')
  } catch {
    /* 几何记忆失败可忽略 */
  }
}
function clampToScreen(b) {
  const area = screen.getDisplayMatching(b).workArea
  const w = Math.min(b.width, area.width)
  const h = Math.min(b.height, area.height)
  return {
    width: w,
    height: h,
    x: Math.max(area.x, Math.min(b.x, area.x + area.width - w)),
    y: Math.max(area.y, Math.min(b.y, area.y + area.height - h))
  }
}

/* ---------- 广播中枢 ---------- */
function broadcast(channel, payload) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(channel, payload)
  }
}

/* ---------- 面板窗口 ---------- */
function panelUrl(spec) {
  const q = `panel=${encodeURIComponent(`${spec.type}:${spec.workId}:${spec.entityId || ''}`)}`
  return isDev ? `http://127.0.0.1:5173/?${q}` : `app://local/index.html?${q}`
}

function sendAnalysisEntry(record, entry) {
  if (!record.ready) {
    record.pendingAnalysisEntry = entry
    return
  }
  record.win.webContents.send('panel:event', { kind: 'writing-analysis-entry', entry })
}

// 讨论输入和选段只交给同书的浅眠窗口。先按发送者核对作品，再由主进程选择唯一接收窗。
function routeDiscussion(sender, data, mainWorkId) {
  const { workId, text, target } = data || {}
  const { key, id, chapterId, selection } = target || {}
  if (!workId || typeof workId !== 'string' || typeof text !== 'string' || !id || typeof id !== 'string' ||
      !['chapterId', 'loreId', 'outlineId', 'characterId', 'snippetId'].includes(key) ||
      (chapterId !== null && typeof chapterId !== 'string') ||
      (key === 'chapterId' && (chapterId !== id || typeof selection !== 'string'))) return { ok: false }

  if (sender === mainWindow?.webContents) {
    if (workId !== mainWorkId) return { ok: false }
  } else {
    const source = panels.find(p => !p.win.isDestroyed() && p.win.webContents === sender)
    if (source?.spec.workId !== workId ||
        !['chapter', 'outline', 'lore', 'characters', 'snippets'].includes(source.spec.type)) return { ok: false }
  }
  const panel = panels.find(p => p.spec.type === 'ai' && p.spec.workId === workId && !p.win.isDestroyed())
  const win = panel?.win || (mainWorkId === workId && mainWindow)
  if (!win || win.isDestroyed()) return { ok: false }
  const message = {
    kind: 'ai-discussion-prepare',
    data: { destination: panel ? 'ai' : 'main', workId, text,
      target: { key, id, chapterId, selection: key === 'chapterId' ? selection : '' } }
  }
  // 锁先于作品载入生效。窗口启动期间后一次准备取代前一次，关闭即随窗口释放。
  if (panel && !panel.discussionReady) panel.pendingDiscussion = message
  else win.webContents.send('app:event', message)
  if (win.isMinimized()) win.restore()
  win.focus()
  return { ok: true }
}

function openPanel(spec) {
  const meta = PANEL_META[spec.type]
  if (!meta || !spec.workId) return { ok: false, reason: 'bad-spec' }
  const key = lockKeyOf(spec)
  const existed = panels.find((p) => p.key === key && !p.win.isDestroyed())
  if (existed) {
    if(existed.spec.type!==spec.type)return {ok:false,reason:'chapter-window-open'}
    if (spec.type === 'writing-analysis') sendAnalysisEntry(existed, spec.entityId)
    if (!existed.ready) return { ok: true, pending: true }
    if (existed.win.isMinimized()) existed.win.restore()
    existed.win.focus()
    return { ok: true, focused: true }
  }
  if ([...locks.keys()].some(k=>panelLocksConflict(key,k))) return { ok: false, reason: 'locked' }

  const saved = loadGeom()[spec.type]
  const mainB = mainWindow && !mainWindow.isDestroyed() ? mainWindow.getBounds() : null
  const base = saved
    ? { ...saved }
    : mainB
      ? {
          width: meta.w,
          height: meta.h,
          x: mainB.x + 48 + (panels.length % 5) * 28,
          y: mainB.y + 42 + (panels.length % 5) * 26
        }
      : (() => {
          /* 主窗口不可用时按主屏居中（v1.0.22：此前 x/y 为 undefined → 钳制得 NaN） */
          const wa = screen.getPrimaryDisplay().workArea
          return { width: meta.w, height: meta.h, x: wa.x + Math.max(0, (wa.width - meta.w) / 2), y: wa.y + Math.max(0, (wa.height - meta.h) / 2) }
        })()
  const bounds = clampToScreen(base)

  const waitForRenderer = meta.frame === false
  const win = new BrowserWindow({
    ...bounds,
    minWidth: meta.minW || 800,
    minHeight: meta.minH || 500,
    frame: meta.frame !== false,
    ...(meta.frame === false ? {} : overlayWindowOptions()),
    show: !waitForRenderer,
    icon: windowIconPath(),
    backgroundColor: '#171520',
    title: spec.title || `空想书典 · ${meta.label}`,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  })
  win.setMenuBarVisibility(false)
  if (meta.frame !== false) attachWindowChrome(win)
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(String(url || ''))
      if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname) {
        shell.openExternal(parsed.href)
      }
    } catch { /* ignore invalid url */ }
    return { action: 'deny' }
  })
  win.webContents.on('console-message', (_e, _l, message, line, source) => {
    if (!message.includes('DevTools')) console.log(`[panel] ${message} (${source}:${line})`)
  })

  const record = { win, key, spec, ready: !waitForRenderer }
  panels.push(record)
  locks.set(key, key)
  broadcast('panel:event', { kind: 'opened', key, spec, locks: [...locks.keys()] })

  guardClose(win, () => saveGeom(spec.type, win.getBounds()))
  win.on('closed', () => {
    const i = panels.indexOf(record)
    if (i >= 0) panels.splice(i, 1)
    const closedKey = record.key
    if (locks.get(closedKey) === closedKey) locks.delete(closedKey)
    broadcast('panel:event', { kind: 'closed', key: closedKey, spec: record.spec, locks: [...locks.keys()] })
  })

  win.loadURL(panelUrl(spec))
  return { ok: true, created: true }
}

/* ---------- IPC ---------- */
function init({ blockOpening = () => false } = {}) {
  // 仅安装器在既有更新保存屏障通过后发出此事件，普通退出仍需逐窗确认。
  autoUpdater.on('before-quit-for-update', () => { quittingForUpdate = true })
  app.on('before-quit', event => {
    if (quittingForUpdate || !mainWindow || mainWindow.isDestroyed() || closing.has(mainWindow)) return
    event.preventDefault()
    void requestClose(mainWindow)
  })
  ipcMain.handle('panel:ready', (e) => {
    const p = panels.find(p => !p.win.isDestroyed() && p.win.webContents === e.sender)
    if (p?.spec.type === 'ai') {
      p.discussionReady = true
      if (p.pendingDiscussion) {
        p.win.webContents.send('app:event', p.pendingDiscussion)
        delete p.pendingDiscussion
      }
      return { ok: true }
    }
    if (!p || PANEL_META[p.spec.type]?.frame !== false) return { ok: false }
    if (!p.ready) {
      p.ready = true
      if (p.pendingAnalysisEntry !== undefined) {
        sendAnalysisEntry(p, p.pendingAnalysisEntry)
        delete p.pendingAnalysisEntry
      }
      p.win.show()
    }
    return { ok: true }
  })
  ipcMain.handle('backup:flush', ({ sender }) => {
    const windows = liveWindows()
    if (!windows.some(w => w.webContents === sender)) return { ok: false }
    return withSavedWindows(windows, 'backup', '', () => ({ ok: true }))
  })
  ipcMain.handle('panel:open', async (_e, spec) => {
    if (blockOpening()) return { ok: false, reason: 'update-installing' }
    if (busy()) return { ok: false, reason: 'save-busy' }
    if (!spec || typeof spec !== 'object') return { ok: false, reason: 'bad-spec' }
    const target = {
      type: String(spec.type || ''),
      workId: String(spec.workId || ''),
      entityId: spec.entityId ? String(spec.entityId) : '',
      title: spec.title ? String(spec.title).slice(0, 80) : ''
    }
    if (!target.workId || locks.has(lockKeyOf(target)) ||
        !['agent', 'chapter', 'characters', 'snippets', 'lore', 'outline'].includes(target.type)) {
      return openPanel(target)
    }
    return withSavedWindows(liveWindows(), 'handoff', target.workId, () =>
      blockOpening() ? { ok: false, reason: 'update-installing' } : openPanel(target))
  })
  ipcMain.handle('panel:list', () => ({
    panels: panels.filter((p) => !p.win.isDestroyed()).map((p) => ({ key: p.key, spec: p.spec })),
    locks: [...locks.keys()]
  }))
  ipcMain.handle('panel:focus', (_e, key) => {
    const p = panels.find((x) => x.key === key && !x.win.isDestroyed())
    if (!p) return { ok: false }
    if (!p.ready) return { ok: true, pending: true }
    if (p.win.isMinimized()) p.win.restore()
    p.win.focus()
    return { ok: true }
  })
  ipcMain.handle('panel:close-self', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    if (!w || w.isDestroyed()) return { ok: false, reason: 'not-a-panel' }
    return requestClose(w)
  })
  ipcMain.handle('panel:minimize-self', (e) => {
    const panel = panels.find(p => p.spec.type === 'writing-analysis' && !p.win.isDestroyed() && p.win.webContents === e.sender)
    if (panel) panel.win.minimize()
    return { ok: !!panel }
  })
  /* 实体锁随面板内选中迁移（章节/人物/灵感）：面板切选 → 旧锁释放、新锁登记并广播 */
  ipcMain.handle('panel:set-entity', (e, entityId) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    const p = panels.find((x) => x.win === w && !x.win.isDestroyed())
    if (!p) return { ok: false, reason: 'not-a-panel' }
    const newSpec = { ...p.spec, entityId: entityId ? String(entityId) : '' }
    const newKey = lockKeyOf(newSpec)
    if (newKey === p.key) return { ok: true, unchanged: true }
    if (busy() || blockOpening()) return { ok: false, reason: 'save-busy' }
    if ([...locks.keys()].some(k=>k!==p.key&&panelLocksConflict(newKey,k))) return { ok: false, reason: 'locked' }
    return withSavedWindows(liveWindows(), 'handoff', newSpec.workId, () => {
      if (blockOpening()) return { ok: false, reason: 'save-busy' }
      const oldKey = p.key
      if (locks.get(oldKey) === oldKey) locks.delete(oldKey)
      p.spec = newSpec
      p.key = newKey
      locks.set(newKey, newKey)
      broadcast('panel:event', { kind: 'moved', key: newKey, oldKey, spec: newSpec, locks: [...locks.keys()] })
      return { ok: true }
    }, newSpec.entityId && ['chapter', 'characters', 'snippets'].includes(newSpec.type)
      ? { win: w, id: newSpec.type === 'chapter' ? newSpec.entityId : { table: newSpec.type, id: newSpec.entityId } }
      : null)
  })
  /* 应用事件先处理定向交接。偏好、书架等通用通知再广播给所有窗口。 */
  let mainDiscussionWorkId = null
  ipcMain.handle('app:broadcast', (e, payload) => {
    const kind = typeof payload?.kind === 'string' ? payload.kind.slice(0, 48) : ''
    if (!kind) return { ok: false, reason: 'bad-kind' }
    if (kind === 'ai-discussion-host') {
      if (e.sender !== mainWindow?.webContents) return { ok: false }
      mainDiscussionWorkId = payload.data?.workId || null
      return { ok: true }
    }
    if (kind === 'ai-discussion-prepare') return routeDiscussion(e.sender, payload.data, mainDiscussionWorkId)
    if (kind === 'outline-citation-jump') {
      const source = panels.find((panel) => !panel.win.isDestroyed() && panel.win.webContents === e.sender)
      if (source?.spec.type !== 'outline' || source.spec.workId !== payload?.data?.workId ||
        !mainWindow || mainWindow.isDestroyed()) return { ok: false }
      mainWindow.webContents.send('app:event', { kind, data: payload.data })
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
      return { ok: true }
    }
    broadcast('app:event', { kind, data: payload?.data ?? null })
    return { ok: true }
  })
}

function setMainWindow(win) {
  mainWindow = win
  guardClose(win)
}

module.exports = { init, openPanel, broadcast, setMainWindow, requestClose, busy }
