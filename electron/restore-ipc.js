/* 所有主窗、拆窗和设置窗都必须按同一个请求逐一应答。只允许发起者推进或结束恢复。 */
const { randomUUID } = require('node:crypto')
const fs = require('node:fs/promises')

function registerRestoreIpc({ ipcMain, BrowserWindow, dialog, files = fs, timeoutMs = 15000 }) {
  let active = null
  const members = () => BrowserWindow.getAllWindows().filter(w => !w.isDestroyed()).map(w => w.webContents)
  function assertMembers(session) {
    const live = members()
    if (live.length !== session.members.length || live.some(w => !session.members.includes(w))) {
      throw new Error('窗口已变化，请重新检查备份。')
    }
  }

  function request(session, phase, committed = false) {
    const pending = new Set(session.members.filter(w => !w.isDestroyed()))
    return new Promise((resolve, reject) => {
      let error = null
      const done = () => {
        clearTimeout(timer)
        session.ack = null
        session.interrupt = null
        if (error) reject(error)
        else resolve()
      }
      session.interrupt = () => {
        error = new Error('发起恢复的窗口已关闭或重载。')
        done()
      }
      const timer = setTimeout(() => {
        error ||= new Error('未能及时收到全部窗口的保存确认，请检查各窗口。')
        done()
      }, timeoutMs)
      session.ack = (sender, reply) => {
        if (reply?.token !== session.token || reply.phase !== phase || !pending.delete(sender)) return
        if (reply.ok !== true) error ||= new Error(reply.message || '窗口未确认保存。')
        if (!pending.size) done()
      }
      if (!pending.size) return done()
      for (const win of pending) {
        const message = { token: session.token, phase, target: session.target, committed }
        try { win.send('restore:request', message) }
        catch { session.ack?.(win, { ...message, ok: false }) }
      }
    })
  }

  ipcMain.on('restore:ack', (event, reply) => active?.ack?.(event.sender, reply))

  function owned(sender, token) {
    if (!active || active.owner !== sender || active.token !== token || active.ack || active.finishing) {
      throw new Error('恢复请求已失效或不属于本窗口。')
    }
    return active
  }

  function finish(session, committed) {
    return session.finishing ||= endSession(session, committed)
  }

  async function endSession(session, committed) {
    session.interrupt?.()
    session.owner.removeListener('destroyed', session.abandon)
    session.owner.removeListener('render-process-gone', session.abandon)
    session.owner.removeListener('did-start-navigation', session.navigate)
    try {
      await request(session, 'finish', committed)
    } finally {
      active = null
      // 等所有窗口结束同步再重载。即使有窗口未能收尾，也不能让它继续编辑旧状态。
      if (committed) {
        for (const win of session.members) if (!win.isDestroyed()) win.reload()
      }
    }
  }

  ipcMain.handle('restore:prepare', async ({ sender }, target) => {
    if (active) throw new Error('另一个窗口正在恢复备份。')
    const session = { members: members(), owner: sender, target, token: randomUUID() }
    if (!session.members.includes(sender) || typeof target !== 'string' || !target.trim()) {
      throw new Error('恢复窗口或目标作品库不明确。')
    }
    session.abandon = () => { void finish(session, false).catch(console.error) }
    session.navigate = event => {
      if (event.isMainFrame && !event.isSameDocument) session.abandon()
    }
    active = session
    sender.once('destroyed', session.abandon)
    sender.once('render-process-gone', session.abandon)
    sender.on('did-start-navigation', session.navigate)
    try {
      await request(session, 'prepare')
      if (session.finishing) throw new Error('发起恢复的窗口已关闭或重载。')
      assertMembers(session)
      return session.token
    } catch (error) {
      await finish(session, false).catch(console.error)
      throw error
    }
  })
  ipcMain.handle('restore:check', async ({ sender }, token) => {
    const session = owned(sender, token)
    assertMembers(session)
    await request(session, 'check')
    assertMembers(session)
    session.checked = true
    return true
  })
  ipcMain.handle('restore:finish', ({ sender }, token, committed) => {
    const session = owned(sender, token)
    return finish(session, session.checked === true && committed === true)
  })

  // 不开放按路径读取的桥。始终由用户选择新文件，避免误覆盖原备份；写后逐字节核验。
  ipcMain.handle('restore:save-copy', async ({ sender }, token, json) => {
    owned(sender, token)
    if (typeof json !== 'string' || !json.length) throw new Error('恢复前副本为空。')
    const result = await dialog.showSaveDialog(BrowserWindow.fromWebContents(sender), {
      title: '另存恢复前副本，请选择新文件',
      defaultPath: '空想书典-恢复前副本-' + Date.now() + '.json',
      filters: [{ name: 'JSON 备份', extensions: ['json'] }]
    })
    if (result.canceled || !result.filePath) return false
    owned(sender, token)
    const bytes = Buffer.from(json, 'utf8')
    try {
      await files.writeFile(result.filePath, bytes, { flag: 'wx' })
      return bytes.equals(await files.readFile(result.filePath))
    } catch {
      throw new Error('无法写入并验证恢复前副本，请检查空间并使用新文件名。')
    }
  })
}

module.exports = { registerRestoreIpc }
