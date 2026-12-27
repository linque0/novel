// One pointer per locally changed entity. The entity and pointer commit in the
// same IDB transaction, including bulk writes and physical deletes. An in-flight
// batch holds its own immutable payload until the library acknowledges it.
import { SOURCE_TABLES } from '../services/project/normalize.js'

const source = new Set(SOURCE_TABLES)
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
          if (mode === 'readwrite' && stores.some(name => source.has(name)) && !stores.includes('libraryOutbox')) {
            stores = [...stores, 'libraryOutbox']
          }
          return core.transaction(stores, mode, options)
        }
      }
    }
  })
}

export function journalLocal(tx, table, row, kind, token) {
  const raw = tx.idbtrans
  if (incoming.has(raw) || !row?.id || typeof window === 'undefined' ||
      typeof window.native?.libraryStatus !== 'function') return
  try {
    raw.objectStore('libraryOutbox').put({
      key: table + ':' + row.id, table, id: row.id, kind, token,
      state: 'pending', dir: destination
    })
  } catch (error) {
    // A failed journal entry must never leave an unprotected local edit.
    raw.abort()
    throw error
  }
}
