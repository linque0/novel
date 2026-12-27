/* 桌面窗口透明通顶标题栏（titleBarStyle: hidden + titleBarOverlay）共享配置与 IPC 桥接。
 * 主窗口与拆窗面板（除已自带 frame:false 的设置/写作分析窗）共用同一套纯配置与事件通道。 */
const TITLEBAR_HEIGHT = 32
const DEFAULT_SYMBOL_COLOR = '#ede9f4'
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/

function normalizeOverlayPayload(payload = {}) {
  const rawColor = typeof payload?.symbolColor === 'string' ? payload.symbolColor.trim() : ''
  const symbolColor = HEX_COLOR_RE.test(rawColor) ? rawColor : DEFAULT_SYMBOL_COLOR
  const rawHeight = Number(payload?.height)
  const height = Number.isFinite(rawHeight)
    ? Math.max(24, Math.min(48, Math.round(rawHeight)))
    : TITLEBAR_HEIGHT
  return {
    color: '#00000000',
    symbolColor,
    height
  }
}

function overlayWindowOptions(platform = process.platform) {
  if (platform !== 'win32') return {}
  return {
    titleBarStyle: 'hidden',
    titleBarOverlay: normalizeOverlayPayload()
  }
}

function attachWindowChrome(win) {
  if (!win || typeof win.on !== 'function') return
  const sendFullscreen = (flag) => {
    if (!win.isDestroyed()) win.webContents.send('window:fullscreen', Boolean(flag))
  }
  win.on('enter-full-screen', () => sendFullscreen(true))
  win.on('leave-full-screen', () => sendFullscreen(false))
}

function initWindowChromeIPC({ BrowserWindow, ipcMain }) {
  ipcMain.handle('window:set-titlebar-overlay', (event, payload) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || win.isDestroyed() || typeof win.setTitleBarOverlay !== 'function') {
      return { ok: false }
    }
    const overlay = normalizeOverlayPayload(payload)
    try {
      win.setTitleBarOverlay(overlay)
      return { ok: true, overlay }
    } catch {
      return { ok: false }
    }
  })

  ipcMain.handle('window:is-fullscreen', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || win.isDestroyed()) return false
    return Boolean(win.isFullScreen())
  })
}

module.exports = {
  TITLEBAR_HEIGHT,
  DEFAULT_SYMBOL_COLOR,
  normalizeOverlayPayload,
  overlayWindowOptions,
  attachWindowChrome,
  initWindowChromeIPC
}
