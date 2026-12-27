/**
 * 幻流液态转场时序控制器：
 * 串行协调离场捕捉（play）→ 路由/状态提交（commit）→ 进场揭示（reveal），
 * 并在连续快速切换导航时支持就地复用或中断旧转场，防止多路由竞态撕裂。
 */
import { isLatentSkin } from '../../skins/registry.js'

function defaultReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

export function createFlowTransitionController({
  isReducedMotion = defaultReducedMotion,
  hasDocument = () => typeof document !== 'undefined'
} = {}) {
  let prepare
  let active
  let pendingCommit
  let enabled = true

  function reset() {
    active?.request.abort()
    active = null
  }

  function setEnabled(flag) {
    enabled = flag !== false
    if (!enabled && active && !active.committed) reset()
  }

  async function run(commit, options = {}) {
    const intent = { commit, options }
    const reduced = options.reducedMotion ?? isReducedMotion()
    const animate = enabled && prepare && isLatentSkin(options.skin) && !reduced && hasDocument() ? prepare : null
    let navigation = active
    const scene = options.scene === 'module' ? 'module' : 'book'
    if (animate && navigation?.animate === animate && navigation.scene === scene && !navigation.committed) {
      navigation.intent = intent
    } else {
      if (!navigation?.committing) reset()
      navigation = { request: new AbortController(), animate, scene, intent, committing: false, committed: false }
      active = navigation
      navigation.finished = execute(navigation)
    }
    try {
      const result = await navigation.finished
      if (navigation.intent === intent) return result
    } catch (error) {
      if (navigation.intent === intent) throw error
    }
  }

  async function execute(navigation) {
    const { request, animate } = navigation
    const { signal } = request
    let surface

    try {
      // A book can still be loading or flushing under the preceding cover.
      if (pendingCommit) await pendingCommit.catch(() => {})
      if (signal.aborted) return
      if (animate) {
        try {
          surface = await animate({ signal, scene: navigation.scene })
          if (!signal.aborted) await surface?.play()
        } catch {
          surface?.dispose()
          surface = null
        }
      }
      if (signal.aborted) return

      const applying = Promise.resolve().then(async () => {
        if (signal.aborted) return
        navigation.committed = true
        navigation.committing = true
        const { commit, options } = navigation.intent
        const result = await commit?.()
        await options.afterCommit?.()
        return result
      })
      pendingCommit = applying
      let result
      try {
        result = await applying
      } finally {
        if (pendingCommit === applying) pendingCommit = null
        navigation.committing = false
      }
      if (!signal.aborted && active === navigation) {
        try { await surface?.reveal?.() } catch { /* The live page is already ready. */ }
      }
      return result
    } finally {
      surface?.dispose()
      if (active === navigation) active = null
    }
  }

  return {
    attach(fn) {
      prepare = fn
      return () => {
        if (prepare !== fn) return
        prepare = null
        reset()
      }
    },
    run,
    setEnabled,
    isEnabled: () => enabled,
    cancelPending() {
      if (active && !active.committed) reset()
    },
    reset
  }
}

export const flowTransition = createFlowTransitionController()

export function runFlowTransition(commit, options) {
  return flowTransition.run(commit, options)
}
