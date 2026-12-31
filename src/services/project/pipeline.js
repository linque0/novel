/**
 * AI 投影后台防抖调度管线：
 * 监听 book-source-changed 事件将作品标脏并在 3~10s 窗口内合并重建读模型，仅在主窗口运行。
 */
import { watch } from 'vue'
import { db } from '../../db/database.js'
import { ensureProjection, markProjectionDirty, suspendProjection, resumeProjection } from '../../db/project-repo.js'

let installed = false, timer, firstDirty = 0, running = false
let enabled = false, restoring = false
const queue = new Set()
const main = () => typeof location === 'undefined' || !new URLSearchParams(location.search).has('panel')
export async function queueProjection(workId) {
  if (!workId) return
  await markProjectionDirty(workId)
  if (!main() || !enabled || restoring) return
  queue.add(workId)
  if (!firstDirty) firstDirty = Date.now()
  clearTimeout(timer)
  timer = setTimeout(drain, Math.max(0, Math.min(3000,10000 - (Date.now() - firstDirty))))
}
async function drain() {
  if (!enabled || restoring) return
  if (running) { timer = setTimeout(drain,300); return }
  running = true; firstDirty = 0
  try {
    for (const workId of [...queue]) {
      if (!enabled || restoring) break
      queue.delete(workId)
      try {
        // 知识面板或检索可能已经完成了这一版。只跳过后台重复检查，显式检索仍核对源版本。
        const index = await db.aiindex.get(workId)
        if (enabled && !restoring && index?.status === 'dirty') await ensureProjection(workId)
      }
      catch (e) {
        if (!enabled || restoring) break
        if (e.code === 'source-changed') queue.add(workId)
        else await db.aiindex.update(workId,{status:'failed',error:e.message})
      }
    }
  } finally { running = false; if (enabled && !restoring && queue.size) { clearTimeout(timer); timer = setTimeout(drain,3000) } }
}
function resetQueue() {
  clearTimeout(timer)
  firstDirty = 0
  queue.clear()
}
async function resumeDirty() {
  if (!enabled || restoring || !main()) return
  const ids = await db.aiindex.where('status').equals('dirty').primaryKeys()
  if (!enabled || restoring) return
  ids.forEach(id => queue.add(id))
  if (queue.size) { clearTimeout(timer); timer = setTimeout(drain, 3000) }
}
export function projectionRestoreBegin() { restoring = true; resetQueue(); suspendProjection() }
export function projectionRestored() { resumeProjection(); restoring = false; resumeDirty().catch(console.error) }
export function installProjectionPipeline(isEnabled) {
  if (installed) return
  installed = true
  window.addEventListener('book-source-changed',(e) => queueProjection(e.detail?.workId).catch(console.error))
  // 关闭实验功能仍记录失效，不在写作时重建。重新开启时按作品去重补建。
  watch(isEnabled, value => {
    enabled = value
    if (enabled) resumeDirty().catch(console.error)
    else resetQueue()
  }, { immediate: true, flush: 'sync' })
}
