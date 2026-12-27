// One pointer per locally changed entity. The entity and pointer commit in the
// same IDB transaction, including bulk writes and physical deletes. An in-flight
// batch holds its own immutable payload until the library acknowledges it.
import { SOURCE_TABLES } from '../services/project/normalize.js'

const source = new Set(SOURCE_TABLES)
const boardPrefix = 'olboard:v1:'
export const boardOwner = (table, id) => table === 'appconfig' && typeof id === 'string' &&
  id.startsWith(boardPrefix) ? id.slice(boardPrefix.length) : ''
const incoming = new WeakSet()
let destination = ''
export function setOutboxTarget(dir) { destination = dir }
export function markLibraryRead(tx) { incoming.add(tx.idbtrans) }

export function installOutbox(db) {
  db.version(13).stores({
    libraryOutbox: 'key,state',
    libraryMeta: 'key'
  })
  db.use({
    stack: 'dbcore', name: 'library-outbox',
    create(core) {
      return {
        ...core,
        transaction(stores, mode, options) {
          if (mode === 'readwrite' && stores.some(name => source.has(name) || name === 'appconfig') && !stores.includes('libraryOutbox')) {
            stores = [...stores, 'libraryOutbox']
          }
          return core.transaction(stores, mode, options)
        }
      }
    }
  })
  // 只登记作品内容键。恢复整库的批量删除/重写也通过同一组钩子。
  const config = db.table('appconfig')
  for (const event of ['creating', 'updating', 'deleting']) {
    config.hook(event, function (...args) {
      const [key, row, tx] = event === 'updating' ? args.slice(1) : args
      const id = key ?? row?.key
      if (!row || !boardOwner('appconfig', id)) return
      const kind = event === 'deleting' ? 'delete' : 'put'
      this.onsuccess = () => journalLocal(tx, 'appconfig', { id }, kind, crypto.randomUUID())
    })
  }
}

export function journalLocal(tx, table, row, kind, token) {
  const raw = tx.idbtrans
  if (incoming.has(raw) || !row?.id || typeof window === 'undefined' ||
      typeof window.native?.libraryStatus !== 'function') return
  try {
    const outlineWorkId = table === 'olnodes' ? row.workId : boardOwner(table, row.id)
    raw.objectStore('libraryOutbox').put({
      key: table + ':' + row.id, table, id: row.id, kind, token,
      ...(outlineWorkId ? { outlineWorkId } : {}),
      state: 'pending', dir: destination
    })
  } catch (error) {
    // A failed journal entry must never leave an unprotected local edit.
    raw.abort()
    throw error
  }
}
