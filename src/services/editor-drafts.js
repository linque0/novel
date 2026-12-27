import { db, uid } from '../db/database'
import { addAssetRow, blobToDataUrl, putRow } from '../db/repo'
import { createDraftRepository } from '../db/draft-repo.js'
import { notifySource, registerFlushHook } from './autosave.js'
import { createCharacterDrafts } from './character-drafts.js'
import { createDraftAttachments } from './draft-recovery.js'

let instance

// 在首次打开人物或灵感时装配。切模块不能卸掉失败稿的确认保存钩子。
export function editorDrafts(ui) {
  if (instance) return instance
  const repo = createDraftRepository(db, { addAssetRow, putRow })
  const attachments = createDraftAttachments(blobToDataUrl, uid)
  const onFailure = error => {
    ui.autosave.notice = ui.autosave.error = error?.message || '草稿暂存失败，请重试保存'
  }
  const characters = createCharacterDrafts({ repo, attachments, onFailure })
  registerFlushHook(() => characters.flushAll())
  // 正式确认走独立事务。等事务完成再通知浅眠，暂存、放弃和冲突都不更新引用。
  async function settle(session, discard) {
    const result = await characters.settle(session, discard)
    if (result?.saved) notifySource('characters', result.saved)
    return result
  }
  async function preview(workId, id) {
    if (!id?.startsWith('draft-')) return ''
    return await attachments.preview(workId, id) || await repo.preview(workId, id)
  }
  instance = { repo, attachments, characters: { ...characters, settle }, preview, onFailure }
  return instance
}

export function publishAssets(work, assets = []) {
  for (const asset of assets) {
    if (asset.workId === work.work?.id && !work.assets.some(row => row.id === asset.id)) work.assets.push(asset)
  }
}
