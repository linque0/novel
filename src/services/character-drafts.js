import { characterDraftKey, draftAssetIds, referencedDraftAssets } from '../db/draft-repo.js'
import { registerDraftRecovery } from './draft-recovery.js'

const copy = value => JSON.parse(JSON.stringify(value))

// 一个会话绑定打开时的作品和人物。界面退出时仅解除订阅，失败的写入仍归本窗口重试。
export function createCharacterDrafts({ repo, attachments, onFailure = () => {}, delay = 250 }) {
  const sessions = new Map()
  const dispose = registerDraftRecovery(() => [...sessions.values()].flatMap(s =>
    s.dirty ? [{ table: 'appconfig', row: { key: s.key, value: s.value } }] : []))

  function notify(s) {
    s.listener?.({ pending: s.dirty, error: s.error, saved: !!s.stored })
    if (!s.listener && !s.dirty && !s.job && sessions.get(s.key) === s) sessions.delete(s.key)
  }

  async function open(workId, id, listener = () => {}, isCurrent = () => true) {
    const key = characterDraftKey(workId, id)
    let s = sessions.get(key)
    if (s?.job) await s.job
    if (!s?.dirty) {
      const stored = await repo.read(key)
      s = { workId, id, key, stored, value: stored, dirty: false, error: '' }
    }
    if (!isCurrent()) return null
    s.listener = listener
    sessions.set(key, s)
    notify(s)
    return s
  }

  function change(s, value) {
    const tempIds = [...new Set([...draftAssetIds(s.value), ...draftAssetIds(value)])]
    s.value = copy({ ...value, tempIds })
    s.dirty = true
    clearTimeout(s.timer)
    s.timer = setTimeout(() => flush(s), delay)
    notify(s)
  }

  async function flush(s) {
    clearTimeout(s.timer)
    if (s.job) return (await s.job) && (!s.dirty || flush(s))
    if (!s.dirty) return true
    const value = s.value
    s.job = (async () => {
      try {
        const ids = draftAssetIds(value)
        const files = await attachments.collect(s.workId, referencedDraftAssets(value))
        await repo.writeCharacter(s.workId, s.id, value, s.stored, files)
        attachments.release(ids)
        s.stored = value
        s.dirty = s.value !== value
        s.error = ''
        return true
      } catch (error) {
        s.error = error.message || '人物草稿暂存失败'
        onFailure(error)
        return false
      } finally {
        s.job = null
        notify(s)
      }
    })()
    return (await s.job) && (s.dirty ? flush(s) : true)
  }

  async function settle(s, discard) {
    clearTimeout(s.timer)
    if (s.job) await s.job
    if (!discard && s.dirty && !await flush(s)) throw new Error(s.error)
    const value = s.value
    let result, failure
    s.job = (async () => {
      try {
        if (discard) await repo.writeCharacter(s.workId, s.id, null, s.stored)
        else result = await repo.finishCharacter(s.workId, s.id, value)
        if (result?.conflict) {
          // 另一窗口可能已在完成时移除了同一份旧草稿。比较期间仍须保留本窗口的版本。
          s.dirty = true
        } else if (s.value === value) {
          attachments.release(draftAssetIds(value))
          s.value = s.stored = null
          s.dirty = false
          s.error = ''
        }
        return true
      } catch (error) {
        failure = error
        if (s.dirty) s.error = error.message || '人物修改未完成'
        onFailure(error)
        return false
      } finally {
        s.job = null
        notify(s)
      }
    })()
    if (!await s.job) throw failure
    if (result?.conflict) await flush(s)
    return result
  }

  return {
    open, change, flush, settle,
    async flushAll() {
      const saved = await Promise.all([...sessions.values()].map(flush))
      return saved.every(Boolean) && ![...sessions.values()].some(s => s.dirty || s.job)
    },
    close(s) {
      s.listener = null
      void flush(s)
      notify(s)
    },
    dispose() {
      dispose()
      for (const s of sessions.values()) clearTimeout(s.timer)
    }
  }
}
