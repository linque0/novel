import { decodeAsset } from './backup-format.js'
import { normalizeDrafts } from '../components/skins/latent/snippets/snippet-model.js'
import { createCharacterDraft, characterDraftPatch } from '../services/character-biographies.js'
import { fingerprint } from '../services/snippet-history.js'

const charPrefix = workId => 'chardraft:' + encodeURIComponent(workId) + ':'
export const characterDraftKey = (workId, id) => charPrefix(workId) + encodeURIComponent(id)
const assetKey = (workId, id) => 'draftAsset:' + encodeURIComponent(workId) + ':' + id
const snipKey = workId => 'snipdraft:' + workId
const invalidPicture = () => Object.assign(new Error('草稿附件缺失或已损坏，输入已保留。请移除失效图片并重新选择。'), { code: 'DRAFT_ATTACHMENT' })
const same = (a, b) => fingerprint(a) === fingerprint(b)
const conflict = () => new Error('另一窗口也修改了这份草稿。输入已保留，请先在另一窗口完成或放弃，再重试。')

export function referencedDraftAssets(draft) {
  const ids = [draft?.form?.avatarAssetId, ...(draft?.images || []).map(i => i.assetId)]
  return [...new Set(ids.filter(id => typeof id === 'string' && id.startsWith('draft-')))]
}

// 已替换的图片可留在清理清单里，但不能因一张已移除的坏图阻止其余表单落盘。
export function draftAssetIds(draft) {
  return [...new Set([...(draft?.tempIds || []), ...referencedDraftAssets(draft)])]
}

// 待用图片留在本机 appconfig，使用与副本相同的 dataUrl 记录。确认后才经 addAssetRow
// 进入正式资产、作品库同步与资料索引。临时记录的清理永远不删除正式资产。
export function createDraftRepository(db, { addAssetRow, putRow }) {
  const read = async key => (await db.appconfig.get(key))?.value
  const write = (key, value) => db.appconfig.put({ key, value })
  const transaction = (tables, fn) => db.transaction('rw', [db.appconfig, ...tables], fn)

  async function storeFiles(workId, files) {
    for (const file of files) {
      if (file.workId !== workId) throw new Error('作品与附件不匹配')
      await write(assetKey(workId, file.id), file)
    }
  }

  async function adopt(workId, ids) {
    const assets = []
    for (const id of new Set(ids)) {
      if (!id?.startsWith('draft-')) continue
      const file = await read(assetKey(workId, id))
      if (!file) {
        const asset = await db.assets.get(id)
        if (asset?.workId === workId && !asset.deletedAt) continue
        throw invalidPicture()
      }
      if (file.workId !== workId || file.id !== id) throw invalidPicture()
      let blob
      try { blob = decodeAsset(file, 1, true).blob } catch { throw invalidPicture() }
      assets.push(await addAssetRow(workId, file.name, file.mime, blob, id))
      await db.appconfig.delete(assetKey(workId, id))
    }
    return assets
  }

  async function removeUnused(workId, ids) {
    if (!ids.length) return
    const remaining = new Set(ids)
    const notes = await read(snipKey(workId))
    const people = await db.appconfig.where('key').startsWith(charPrefix(workId)).toArray()
    for (const draft of [notes?.compose, ...Object.values(notes?.edit || {}), ...people.map(r => r.value)]) {
      for (const id of draftAssetIds(draft)) remaining.delete(id)
    }
    for (const id of remaining) await db.appconfig.delete(assetKey(workId, id))
  }

  function writeCharacter(workId, id, draft, previous, files = []) {
    return transaction([], async () => {
      const key = characterDraftKey(workId, id)
      const stored = await read(key)
      if (!draft) {
        if (!same(stored, previous)) return // 只放弃本次编辑
        await db.appconfig.delete(key)
        await removeUnused(workId, draftAssetIds(stored))
        return
      }
      if (stored && !same(stored, previous) && !same(stored, draft)) throw conflict()
      await storeFiles(workId, files)
      await write(key, draft)
    })
  }

  function finishCharacter(workId, id, draft) {
    return transaction([db.works, db.characters, db.assets], async () => {
      const work = await db.works.get(workId)
      const row = await db.characters.get(id)
      if (!work || work.deletedAt || !row || row.deletedAt || row.workId !== workId) {
        throw new Error('人物或作品已不可用，草稿仍保留')
      }
      const current = createCharacterDraft(row)
      if (!same(current, draft.base)) return { conflict: row }
      const key = characterDraftKey(workId, id)
      const stored = await read(key)
      const patch = characterDraftPatch(draft.base, draft.form)
      const assets = await adopt(workId, [patch.avatarAssetId])
      const saved = Object.keys(patch).length ? await putRow('characters', { ...row, ...patch }) : row
      if (same(stored, draft)) {
        await db.appconfig.delete(key)
        await removeUnused(workId, draftAssetIds(stored))
      }
      return { saved, assets }
    })
  }

  // 同一作品各窗口只合并本次改过的槽位，不能整包写回旧的 edit 集合。
  function writeSnippets(workId, patch, previous, files = []) {
    return transaction([], async () => {
      const key = snipKey(workId)
      const stored = normalizeDrafts(await read(key))
      const removed = []
      function replace(target, field, value, before) {
        const old = target[field]
        if (old && !same(old, before) && !same(old, value)) {
          if (!value) return
          throw conflict()
        }
        if (value) target[field] = value
        else {
          removed.push(...draftAssetIds(old))
          delete target[field]
        }
      }
      if (Object.hasOwn(patch, 'quick')) {
        if (stored.quick && stored.quick !== previous.quick && stored.quick !== patch.quick) throw conflict()
        stored.quick = patch.quick
      }
      if (Object.hasOwn(patch, 'compose')) replace(stored, 'compose', patch.compose, previous.compose)
      for (const [id, draft] of Object.entries(patch.edit || {})) replace(stored.edit, id, draft, previous.edit[id])
      await storeFiles(workId, files)
      await write(key, stored)
      await removeUnused(workId, removed)
    })
  }

  // 从灵感命令已有的读写事务中调用。仅匹配此次提交时的草稿，重试也不能清掉后续输入。
  async function finishSnippet(workId, row, context) {
    const key = snipKey(workId)
    const stored = normalizeDrafts(await read(key))
    const id = context.clearDraftId
    const draft = id ? stored.edit[id] : stored.compose
    const assets = await adopt(workId, (row.images || []).map(image => image.assetId))
    if (draft && same(draft, context.submitted)) {
      if (id) delete stored.edit[id]
      else {
        delete stored.compose
        if (stored.quick === context.quickContent) stored.quick = ''
      }
      await write(key, stored)
      await removeUnused(workId, draftAssetIds(draft))
    }
    return assets
  }

  return {
    read, write, writeCharacter, finishCharacter, writeSnippets, finishSnippet,
    async preview(workId, id) {
      const file = await read(assetKey(workId, id))
      return file?.workId === workId && file.id === id ? file.dataUrl : ''
    }
  }
}
