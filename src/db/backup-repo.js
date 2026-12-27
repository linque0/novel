import { recoverMemoryJob } from '../services/ai/memory-queue-core.js'
import { hashContent } from '../services/project/text.js'
import {
  BACKUP_VERSION, MANIFEST, REBUILDABLE, backupCounts, decodeAsset, parseBackup, portableConfig
} from './backup-format.js'

function inactiveRun(row) {
  const status = row.status === 'running' ? (row.type === 'memory-queue' ? 'interrupted' : 'paused') : row.status
  return recoverMemoryJob({ ...row, owner: null, leaseUntil: 0, status })
}

const vector = row => ({ ...row, vec: Array.from(new Float32Array(row.vec)) })
const keyOf = (table, row) => table === 'appconfig' ? row.key : row.id

async function sameBlob(a, b) {
  if (!a || !b || a.size !== b.size || a.type !== b.type) return false
  const left = new Uint8Array(await a.arrayBuffer())
  const right = new Uint8Array(await b.arrayBuffer())
  return left.every((byte, i) => right[i] === byte)
}

/* 备份只读一个一致的事务快照。附件转码与文件选择都在写事务外完成。
   注入 Dexie.waitFor，回读 Blob 时保持事务存活，任何失败都能原子回滚。 */
export function createBackupRepository(db, encodeBlob, waitFor) {
  async function readRows(name) {
    const table = db.table(name)
    return name === 'appconfig' ? table.filter(portableConfig).toArray() : table.toArray()
  }

  function readSource() {
    return db.transaction('r', MANIFEST.tables.map(name => db.table(name)), async () => {
      const rows = {}
      for (const name of MANIFEST.tables) rows[name] = await readRows(name)
      return rows
    })
  }

  async function capture() {
    const source = await readSource()
    const { assets: originals, ...data } = source
    data.aikbvec = data.aikbvec.map(vector)
    data.airuns = data.airuns.map(inactiveRun)
    const assets = []
    for (const { blob, ...meta } of originals) {
      if (!blob) throw new Error('当前作品库有附件缺失，无法生成完整副本。')
      const dataUrl = await encodeBlob(blob)
      assets.push({ ...meta, dataUrl, checksum: hashContent(dataUrl) })
    }
    const json = JSON.stringify({ version: BACKUP_VERSION, exportedAt: Date.now(), manifest: MANIFEST, data, assets })
    parseBackup(json)
    return { json, source }
  }

  async function verify(expected, before) {
    for (const name of MANIFEST.tables) {
      const fail = () => {
        throw new Error((before ? '保存副本后数据又有变化，请重新预检' : '恢复回读不一致，已取消替换') + '（' + name + '）。')
      }
      const rows = await readRows(name)
      if (rows.length !== expected[name].length) fail()
      const index = new Map(expected[name].map(row => [keyOf(name, row), row]))
      const comparable = name === 'aikbvec' ? vector : value => value
      for (const row of rows) {
        const previous = index.get(keyOf(name, row))
        if (!previous) fail()
        if (JSON.stringify(comparable(row)) !== JSON.stringify(comparable(previous))) fail()
        if (name === 'assets' && !await waitFor(sameBlob(row.blob, previous.blob))) fail()
      }
    }
  }

  async function replace(text, snapshot) {
    if (!snapshot?.source) throw new Error('缺少恢复前副本，已取消替换。')
    const { data, assets, version } = parseBackup(text)
    const incoming = {
      ...data,
      airuns: data.airuns.map(inactiveRun),
      aikbvec: data.aikbvec.map(row => ({ ...row, vec: new Float32Array(row.vec).buffer })),
      assets: assets.map(asset => decodeAsset(asset, version, true))
    }
    // 写入钩子需要同一事务内的 libraryOutbox、libraryMeta 权限。恢复层从不读写这两张表。
    await db.transaction('rw', db.tables, async () => {
      await verify(snapshot.source, true)
      for (const name of [...MANIFEST.tables, ...REBUILDABLE]) {
        const table = db.table(name)
        if (name === 'appconfig') {
          // 沿用旧版恢复后重配凭据的规则，原库尚未处理的恢复记录留给同步层。
          await table.filter(row => !row.key.startsWith('ns.recovery.')).delete()
        } else {
          await table.clear()
        }
      }
      for (const name of MANIFEST.tables) {
        if (incoming[name].length) await db.table(name).bulkPut(incoming[name])
      }
      await verify(incoming, false)
      for (const name of REBUILDABLE) {
        if (await db.table(name).count()) throw new Error('旧索引未清空，已取消替换。')
      }
    })
    return true
  }

  return {
    capture,
    replace,
    async counts() {
      const { assets, ...data } = await readSource()
      return backupCounts({ data, assets })
    }
  }
}
