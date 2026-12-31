import { stableStringify } from '../services/project/text.js'
import { assertRelationChange } from '../services/lore-graph-relations.js'

const preference = id => 'loreCrystal:v1:' + id
const identity = ['id','workId','fromKind','fromId','toKind','toId']
const clean = value => typeof value === 'string' && value.trim().length > 0

export function createLoreGraphRepository(db) {
  async function listBooks() {
    const rows = await db.works.orderBy('updatedAt').reverse().toArray()
    return rows.filter(row => !row.deletedAt).map(({id,title}) => ({id,title}))
  }
  async function readView(workId) {
    return (await db.appconfig.get(preference(workId)))?.value
  }
  async function saveView(workId, state) {
    if (!workId || !state) return
    await db.appconfig.put({key:preference(workId),value:state})
  }

  // 对原关系做版本比较，再在同一事务中复核端点。不将图上位置、连线方向写回设定树。
  async function change(workId, before, after, allowed) {
    assertRelationChange(before, after)
    const row = before || after
    const conflict = () => { throw Error('关系已在别处更新，请重新核对') }
    if (!workId || !row || row.workId !== workId || !identity.every(key => clean(row[key])) ||
        (before && after && identity.some(key => before[key] !== after[key]))) conflict()
    const {fromKind, fromId, toKind, toId, id} = row
    const kinds = [fromKind,toKind]
    if (!kinds.includes('mubu') || kinds.some(k => k !== 'mubu' && k !== 'character') ||
        (fromKind === toKind && fromId === toId)) throw Error('关系目标不可用')
    if (after && !clean(after.label)) throw Error('请填写关系名称')
    const table = kind => kind === 'mubu' ? db.mubu : db.characters
    const tables = [db.works,db.lorelinks,db.mubu,db.characters,db.libraryMeta,db.libraryOutbox].filter(Boolean)
    const key = 'lorelinks:' + id
    await db.transaction('rw', tables, async () => {
      const [work,from,to,previous,all,meta,queued] = await Promise.all([
        db.works.get(workId), table(fromKind).get(fromId), table(toKind).get(toId), db.lorelinks.get(id),
        after && db.lorelinks.where('workId').equals(workId).toArray(),
        db.libraryMeta?.get(key),db.libraryOutbox?.get(key)
      ])
      if (!work || work.deletedAt || [from,to].some(n => n?.workId !== workId || n.deletedAt))
        throw Error('关系所属的条目或作品已变化')
      if (meta?.conflict || queued?.state === 'conflict') throw Error('此关系仍有待核对的同步冲突')
      if (stableStringify(previous ?? null) !== stableStringify(before ?? null)) conflict()
      if (after && all.some(r => r.id !== id && r.fromId === fromId && r.toId === toId &&
          r.fromKind === fromKind && r.toKind === toKind && r.label === after.label)) throw Error('同名关系已存在')
      if (!allowed()) throw Error('当前无法编辑关系，请检查保存状态和窗口权限')
      if (after) await db.lorelinks.put(after)
      else await db.lorelinks.delete(id)
    })
  }
  return {listBooks,readView,saveView,change}
}
