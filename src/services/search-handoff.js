import { resolveReference } from './global-search.js'

// 本模块只在接收编辑权的桌面窗口中使用。同一面板的守卫一次只允许一次移交。
// 用表名索引，避免依赖 Pinia action 中 this 与根组件 store 的代理标识相同。
const pending = new Map()

export function beginSearchHandoff(target, isCurrent) {
  const table = target.type
  if (pending.has(table)) return null
  const request = {
    target, isCurrent, rejected: false,
    deny() {
      this.rejected = true
      this.onRejected?.()
      return false
    },
    release() {
      this.onRejected = null
      if (pending.get(table) === request) pending.delete(table)
    }
  }
  pending.set(table, request)
  return request
}

// 在 receive 写入行、主进程提交新锁、守卫选中新条目之前，按最新行重新检索。
// 普通目录切章、其他表的接收不参与搜索校验。这里绝不先把 latest 合入当前作品。
export function canReceiveSearchTarget(work, table, id, latest) {
  const request = pending.get(table)
  if (!request || request.target.id !== id) return true
  const { target } = request
  if (request.rejected || !request.isCurrent() || work.work?.id !== target.workId ||
      latest?.id !== id || latest.workId !== target.workId || latest.deletedAt) {
    return request.deny()
  }
  const candidate = {
    work: work.work, volumes: work.volumes, chapters: work.chapters,
    characters: work.characters, mubu: work.mubu, [table]: [latest]
  }
  const fresh = resolveReference(candidate, target)
  if (!fresh || fresh.kind !== target.kind || fresh.id !== id) return request.deny()
  return true
}
