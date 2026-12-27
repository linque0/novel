/* 应用级跨窗口事件总线（设置窗口时代）：
 * - prefs-changed：任一窗口改了偏好（主题/字体等）→ 其余窗口重载 appconfig 偏好即时生效
 * - works-changed：导入 / 回收站还原等改动了作品集合 → 其余窗口刷新书架
 * 恢复走下方带确认的独立通道，普通事件不能触发丢弃或重载。
 * 通用通知由主进程广播，发送者自身也会收到。浅眠引用和大纲跳转由主进程定向转发。
 */
import { watch } from 'vue'
import { useUiStore } from '../stores/ui'
import { useShelfStore } from '../stores/shelf'
import { autosave } from './autosave'
import { libraryStatus } from './library.js'
import { verifyLibraryRestore } from './library-sync.js'
import { prepareLibraryRestore, finishLibraryRestore, librarySyncState } from './library-sync.js'
import { assertSaved, createRestoreParticipant, singleWindowRestore } from './restore-windows.js'
import { handleAiEvent } from './ai/runtime'
import { useAiStore } from '../stores/ai'
import { projectionRestoreBegin, projectionRestored } from './project/pipeline.js'
import { useWorkStore } from '../stores/work'
import { targetById, jumpToOutlineCitation } from './doublelinks'

let installed = false

export async function restoreTarget() {
  let timer
  try {
    const status = await Promise.race([
      libraryStatus(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('确认作品库位置超时。')), 12000) })
    ])
    if (status?.ready !== true || typeof status.dir !== 'string' || !status.dir.trim()) {
      throw new Error('无法确认当前作品库，请检查存储位置及同步状态。')
    }
    verifyLibraryRestore(status)
    return status.dir
  } finally { clearTimeout(timer) }
}

const participate = createRestoreParticipant({
  readTarget: restoreTarget,
  freeze() {
    if (!window.__flushNow || document.body.inert || !librarySyncState.enabled) throw new Error('窗口尚未就绪或正在保存。')
    if (autosave.composing) throw new Error('请先完成输入法组字，再恢复备份。')
    document.body.inert = true
    // 避免另存对话框的失焦和成功重载的 pagehide 再次捕获旧稿的编辑位置。
    const blockFlush = event => event.stopImmediatePropagation()
    window.addEventListener('blur', blockFlush, true)
    window.addEventListener('pagehide', blockFlush, true)
    projectionRestoreBegin()
    return committed => {
      projectionRestored()
      if (committed) return
      document.body.inert = false
      window.removeEventListener('blur', blockFlush, true)
      window.removeEventListener('pagehide', blockFlush, true)
    }
  },
  async flush() {
    window.dispatchEvent(new CustomEvent('memory-queue-cancel'))
    const ai = useAiStore()
    ai.cancel()
    ai.pauseKnowledge()
    const receipt = await window.__flushNow()
    if (!await useUiStore().retryPrefs()) return false
    return receipt
  },
  check(receipt) {
    assertSaved(useUiStore())
    if (!autosave.isCurrent(receipt)) throw new Error('窗口有新的修改，请保存后再恢复。')
  },
  pause: prepareLibraryRestore,
  resume: finishLibraryRestore,
  discard: () => autosave.discardPending()
})

export function restoreWindows() {
  const bridge = window.native
  if (bridge?.isElectron) {
    if (!bridge.restorePrepare || !bridge.restoreCheck || !bridge.restoreFinish || !bridge.onRestoreRequest) {
      throw new Error('窗口确认通道不可用，请重新启动应用。')
    }
    return { prepare: bridge.restorePrepare, check: bridge.restoreCheck, finish: bridge.restoreFinish }
  }
  return singleWindowRestore(participate, () => window.location.reload())
}

export function installAppBus() {
  if (installed || !window.native?.appOnEvent) return
  installed = true
  window.native.onRestoreRequest?.(participate)
  const panel = new URLSearchParams(location.search).get('panel')
  if (!panel) {
    // 主窗会换书。只登记可承接讨论的作品 ID，防止旧作品的资料窗把选段送给新作品。
    const ui = useUiStore(), work = useWorkStore()
    watch(() => ui.experimentalAiEnabled && ui.view === 'work' ? work.work?.id || null : null, workId => {
      window.native.appBroadcast?.({ kind: 'ai-discussion-host', data: { workId } })
    }, { immediate: true })
  }
  window.native.appOnEvent(({ kind, data }) => {
    if (kind === 'ai-discussion-prepare') {
      if (!data?.workId || data.destination !== (panel ? 'ai' : 'main') ||
          (panel && panel !== `ai:${data.workId}:`)) return
      const ui = useUiStore(), ai = useAiStore()
      if (!ui.experimentalAiEnabled || useWorkStore().work?.id !== data.workId || ai.workId !== data.workId) return
      // 不再调用 prepare，避免回送或用接收窗口的当前章改写阅读边界。
      ai.pendingDiscussion = { workId: data.workId, text: data.text, target: data.target }
      if (!panel) ui.aiDrawerOpen = true
      return
    }
    if (kind === 'outline-citation-jump') {
      const work = useWorkStore()
      if (!data?.workId || new URLSearchParams(location.search).has('panel')) return
      const open = work.work?.id === data.workId ? Promise.resolve() : work.open(data.workId)
      open.then(() => {
        if (work.work?.id !== data.workId) return
        jumpToOutlineCitation(targetById(data.kind, data.id))
      }).catch(console.error)
      return
    }
    if (['story-document-changed','creative-workflow-changed','creative-workflow-request','creative-workflow-pause','memory-queue-ready','memory-queue-changed','book-source-changed', 'ai-preview-request','ai-presets-changed', 'ai-settings-changed', 'kb-changed', 'ai-kb-request', 'ai-source-changed'].includes(kind)) {
      handleAiEvent({ kind, data }).catch(console.error)
      return
    }
    if (kind === 'prefs-changed') {
      useUiStore().loadPrefs()
    } else if (kind === 'works-changed') {
      useShelfStore().refresh()
    }
  })
}

export function broadcastAppEvent(kind, data = null) {
  window.native?.appBroadcast?.({ kind, data })
}
