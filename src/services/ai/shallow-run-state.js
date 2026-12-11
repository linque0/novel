import { shallowRef } from 'vue'

export const shallowRun = shallowRef(null)

export function stopShallowRun() {
  shallowRun.value?.controller.abort()
}

export async function withShallowRun(workId, operation) {
  if (shallowRun.value) throw new Error('已有浅眠任务正在进行')
  const controller = new AbortController()
  const report = (phase, count = 0) => {
    if (!controller.signal.aborted) shallowRun.value = { workId, controller, phase, count }
  }
  report('assembling')
  try { return await operation(controller.signal, report) }
  finally { if (shallowRun.value?.controller === controller) shallowRun.value = null }
}
