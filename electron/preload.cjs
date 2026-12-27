/**
 * Electron Preload 脚本：通过 contextBridge 向渲染层暴露受控的 window.native API，
 * 隔离 Node/Electron 原生权限，仅开放更新、文件导入导出、DPAPI 凭据、数据目录/作品库管理与多窗口锁通信。
 */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('native', {
  isElectron: true,
  hasOverlayTitlebar: process.platform === 'win32',
  setTitleBarOverlay: (opts) => ipcRenderer.invoke('window:set-titlebar-overlay', opts),
  isFullScreen: () => ipcRenderer.invoke('window:is-fullscreen'),
  onFullScreenChange: (cb) => {
    const handler = (_e, flag) => cb(Boolean(flag))
    ipcRenderer.on('window:fullscreen', handler)
    return () => ipcRenderer.removeListener('window:fullscreen', handler)
  },
  updates: {
    state: () => ipcRenderer.invoke('update:state'),
    check: startup => ipcRenderer.invoke('update:check', startup === true),
    dismiss: () => ipcRenderer.invoke('update:dismiss'),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
    open: kind => ipcRenderer.invoke('update:open', kind),
    onState: callback => {
      const handler = (_event, state) => callback(state)
      ipcRenderer.on('update:state', handler)
      return () => ipcRenderer.removeListener('update:state', handler)
    }
  },
  pickFiles: (opts) => ipcRenderer.invoke('import:pick', opts),
  docxToHtml: (arrayBuffer) => ipcRenderer.invoke('docx:toHtml', { data: arrayBuffer }),
  saveFile: (payload) => ipcRenderer.invoke('export:save', payload),
  saveManuscript: (payload) => ipcRenderer.invoke('export:save', { ...payload, manuscript: true }),
  clipboardReadText: () => ipcRenderer.invoke('clip:readText'),
  clipboardWriteText: (text) => ipcRenderer.invoke('clip:writeText', text),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  /* AI 凭据加解密（safeStorage/DPAPI；主进程只加解密，密文由渲染层存 appconfig，方案 §三） */
  credentialEncrypt: (plain) => ipcRenderer.invoke('credential:put', plain),
  credentialDecrypt: (cipherB64) => ipcRenderer.invoke('credential:get', cipherB64),
  /* 数据存储位置（设置面板）：查询 / 选目录 / 打开目录 / 迁移（dir 为空 = 恢复默认；迁移后应用重启）
     旧位置：keepOld 默认 true（保留并记录，可事后清理）；清理/打开只传记录下标，路径由主进程读取 */
  getDataLocation: () => ipcRenderer.invoke('data:location'),
  pickDataDir: () => ipcRenderer.invoke('data:pickDir'),
  openDataFolder: () => ipcRenderer.invoke('data:openFolder'),
  moveDataDir: (dir, opts) => ipcRenderer.invoke('data:move', { dir: dir || '', keepOld: opts?.keepOld !== false }),
  cleanOldLocation: (index, mode) => ipcRenderer.invoke('data:cleanOld', { index, mode }),
  openOldFolder: (index) => ipcRenderer.invoke('data:openOld', { index }),
  clearDataPointer: () => ipcRenderer.invoke('data:clearPointer'),
  /* 作品库（M2）：与 DSH 插件共用同一份文件库（packages/novel-core） */
  libraryPointer: () => ipcRenderer.invoke('library:pointer'),
  libraryStatus: (opts) => ipcRenderer.invoke('library:status', opts),
  librarySnapshot: (opts) => ipcRenderer.invoke('library:snapshot', opts),
  librarySubmit: (payload) => ipcRenderer.invoke('library:submit', payload),
  libraryPull: (payload) => ipcRenderer.invoke('library:pull', payload),
  libraryImport: (payload) => ipcRenderer.invoke('library:import', payload),
  libraryVerify: (opts) => ipcRenderer.invoke('library:verify', opts),
  /* 作品库存储位置：查询 / 逐级浏览 / 原生选目录 / 迁移 / 打开目录（迁移后无需重启） */
  libraryLocation: () => ipcRenderer.invoke('library:location'),
  libraryBrowse: (dir) => ipcRenderer.invoke('library:browse', { dir: dir || '' }),
  pickLibraryDir: () => ipcRenderer.invoke('library:pickDir'),
  libraryRelocate: (dir) => ipcRenderer.invoke('library:relocate', { dir: dir || '' }),
  revealLibraryFolder: () => ipcRenderer.invoke('library:reveal'),
  /* 功能面板多窗口（9.2-W5） */
  panelOpen: (spec) => ipcRenderer.invoke('panel:open', spec),
  flushForBackup: () => ipcRenderer.invoke('backup:flush'),
  panelReady: () => ipcRenderer.invoke('panel:ready'),
  panelList: () => ipcRenderer.invoke('panel:list'),
  panelFocus: (key) => ipcRenderer.invoke('panel:focus', key),
  panelCloseSelf: () => ipcRenderer.invoke('panel:close-self'),
  panelMinimizeSelf: () => ipcRenderer.invoke('panel:minimize-self'),
  panelSetEntity: (entityId) => ipcRenderer.invoke('panel:set-entity', entityId),
  panelOnEvent: (cb) => {
    const handler = (_e, payload) => cb(payload)
    ipcRenderer.on('panel:event', handler)
    return () => ipcRenderer.removeListener('panel:event', handler)
  },
  restorePrepare: target => ipcRenderer.invoke('restore:prepare', target),
  restoreCheck: token => ipcRenderer.invoke('restore:check', token),
  restoreFinish: (token, committed) => ipcRenderer.invoke('restore:finish', token, committed),
  restoreSaveCopy: (token, json) => ipcRenderer.invoke('restore:save-copy', token, json),
  onRestoreRequest: callback => {
    const handler = async (_event, message) => {
      const reply = { token: message.token, phase: message.phase, ok: false }
      try { reply.ok = await callback(message) === true }
      catch (error) { reply.message = String(error?.message || '窗口无法确认保存。') }
      ipcRenderer.send('restore:ack', reply)
    }
    ipcRenderer.on('restore:request', handler)
    return () => ipcRenderer.removeListener('restore:request', handler)
  },
  /* 应用级事件广播（跨窗口：prefs-changed / works-changed） */
  appBroadcast: (payload) => ipcRenderer.invoke('app:broadcast', payload),
  appOnEvent: (cb) => {
    const handler = (_e, payload) => cb(payload)
    ipcRenderer.on('app:event', handler)
    return () => ipcRenderer.removeListener('app:event', handler)
  }
})
