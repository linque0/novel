// Keep the editing baseline stable between loading a work and releasing it.
// The short gate covers registration vs IDB import only, never a library RPC.
import { db } from '../db/database.js'

let release
const group = () => 'reverie:editing:' + db.name + ':'
function exclusive(action) {
  const locks = globalThis.navigator?.locks
  return locks?.request && locks.query
    ? locks.request('reverie:view:' + db.name, () => action(locks))
    : action(null)
}

export async function beginEditing(id) {
  return exclusive(async locks => {
    if (!locks) return
    await new Promise((ready, reject) => {
      locks.request(group() + id, { mode: 'shared' }, () => new Promise(done => {
        endEditing()
        release = done
        ready()
      })).catch(reject)
    })
  })
}

export function endEditing() {
  release?.()
  release = undefined
}

export function withEditors(action) {
  return exclusive(async locks => {
    // Without shared coordination, protect any existing local manuscript.
    if (!locks) return action(new Set(['*']))
    const prefix = group()
    const { held } = await locks.query()
    return action(new Set(held.filter(lock => lock.name.startsWith(prefix)).map(l => l.name.slice(prefix.length))))
  })
}
