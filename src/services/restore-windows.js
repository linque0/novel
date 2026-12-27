import { requireTarget } from './restore-protection.js'

export function assertSaved(ui) {
  const { autosave, snipPersistence, prefsSave } = ui
  if (!autosave || autosave.pending || autosave.saving || autosave.error ||
      snipPersistence?.pending || snipPersistence?.writeError || prefsSave?.pending || prefsSave?.error) {
    throw new Error('仍有内容未确认保存，已取消恢复。请检查保存状态后重试。')
  }
}

/* 一个窗口只参与一次恢复。即使 prepare 报错，也等协调方的 finish(false) 成对解锁。
   收到超时取消时，尚未完成的 flush 不能稍后再进入暂停。 */
export function createRestoreParticipant({ freeze, flush, readTarget, check, pause, resume, discard }) {
  let current
  async function verify(session) {
    requireTarget(await readTarget(), session.target)
    if (current !== session || session.ending) throw new Error('恢复请求已过期。')
    check(session.receipt)
    return true
  }

  return async ({ token, phase, target, committed }) => {
    if (!token) return false
    if (phase === 'prepare') {
      if (current) return false
      const session = current = { token, target: requireTarget(target) }
      session.release = freeze()
      session.receipt = await flush()
      if (!session.receipt) throw new Error('窗口未能保存，请检查后重试。')
      await verify(session)
      // 同步层在第一次 await 之前即暂停。超时取消时不能再等同一个未完成的请求。
      session.pauseStarted = true
      if (await pause() === false) throw new Error('作品库尚未确认保存。')
      session.ready = true
      return verify(session)
    }
    const session = current
    if (!session || session.token !== token || session.ending) return false
    if (phase === 'check') return session.ready === true && verify(session)
    if (phase !== 'finish') return false
    session.ending = true
    try {
      if (session.pauseStarted) await resume(committed === true)
    } finally {
      current = null
      try { if (committed) discard() } finally { session.release?.(committed) }
    }
    return true
  }
}

/* 没有拆窗桥时，仅在当前页面完成确认；超时与拒绝也必须等待取消收尾。 */
export function singleWindowRestore(handle, reload, timeoutMs = 15000) {
  async function confirm(message) {
    let timer
    try {
      const ok = await Promise.race([
        handle(message),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('窗口保存确认超时，已取消恢复。')), timeoutMs)
        })
      ])
      if (ok !== true) throw new Error('窗口未确认保存。')
    } finally { clearTimeout(timer) }
  }
  return {
    async prepare(target) {
      const token = crypto.randomUUID()
      try {
        await confirm({ token, phase: 'prepare', target })
        return token
      } catch (error) {
        await handle({ token, phase: 'finish', committed: false })
        throw error
      }
    },
    async check(token) {
      await confirm({ token, phase: 'check' })
      return true
    },
    async finish(token, committed) {
      try {
        if (!await handle({ token, phase: 'finish', committed })) throw new Error('恢复会话已过期。')
      } finally {
        if (committed) reload()
      }
    }
  }
}
