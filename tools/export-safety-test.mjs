// node tools/export-safety-test.mjs
// 只用合成章节和内存 Map。主进程写入器只注入下方模拟目录和对话框。
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { createExportSave } from '../electron/export-files.cjs'
import { createExportPlan, exportMessage, groupExportRows, safeExportName, writeExportPlan } from '../src/services/export-plan.js'

const book = { title: '书/名' }
const rows = (n) => Array.from({ length: n }, (_, i) => ({
  vol: { id: Math.floor(i / 2), title: '同卷' },
  ch: { id: 'c' + i, title: i % 2 ? 'a:b' : 'A/B', content: '正文' + i }
}))
const planFor = (n) => createExportPlan(book, rows(n), 'txt', 'chapters', false)
const root = '内存目录'
const target = (name) => path.join(root, name)
const ioError = (code) => Object.assign(new Error(code), { code })

function memory({ cancel = false, confirm = true, beforeWrite, failPartial = false } = {}) {
  const files = new Map()
  const dirs = new Set([root])
  const links = new Set()
  const prompts = []
  const sender = {}
  const io = {
    async readdir(dir) {
      if (!dirs.has(dir)) throw ioError('ENOENT')
      return [...files.keys()].filter((p) => path.dirname(p) === dir).map((p) => path.basename(p))
    },
    async lstat(dir) {
      if (!dirs.has(dir) && !files.has(dir) && !links.has(dir)) throw ioError('ENOENT')
      return { isDirectory: () => dirs.has(dir), isSymbolicLink: () => links.has(dir) }
    },
    async mkdir(dir) {
      if (dirs.has(dir) || files.has(dir) || links.has(dir)) throw ioError('EEXIST')
      dirs.add(dir)
    },
    async open(name, flags) {
      assert.equal(flags, 'wx')
      if (files.has(name)) throw ioError('EEXIST')
      files.set(name, '')
      return { close: async () => {}, async writeFile(content) {
        if (failPartial) { files.set(name, '残稿'); throw ioError('ENOSPC') }
        files.set(name, content)
      } }
    },
    async unlink(name) { files.delete(name) },
    async copyFile(from, name, flag) {
      assert.equal(flag, 1)
      await io.writeFile(name, files.get(from), { flag: 'wx' })
    },
    async writeFile(name, content, options) {
      assert.equal(options.flag, 'wx')
      assert.ok(dirs.has(path.dirname(name)))
      if (failPartial) { files.set(name, '残稿'); throw ioError('ENOSPC') }
      beforeWrite?.(name, files)
      if (files.has(name)) throw ioError('EEXIST')
      files.set(name, content)
    }
  }
  const dialog = {
    async showOpenDialog() { return { canceled: cancel, filePaths: [root] } },
    async showSaveDialog(_, choice) { return { canceled: cancel, filePath: target(choice.defaultPath) } },
    async showMessageBox(_, options) {
      prompts.push(options)
      if (confirm instanceof Error) throw confirm
      return { response: confirm ? 1 : options.cancelId }
    }
  }
  const handler = createExportSave(io, dialog)
  const save = (payload, window = sender) => handler(window, null, payload)
  function run(plan, stopped) {
    return writeExportPlan(plan, {
      async prepare(chapterPaths) {
        const res = await save({ chapterPaths })
        return res.canceled ? res : { ...res, stop: () => save({ session: res.session, stop: true }) }
      },
      write: (index, session) => save({ index, session, content: plan.entries[index].ch.content }),
      stopped
    })
  }
  return { files, dirs, links, prompts, save, run }
}

test('中途磁盘写满不留下正式文件名的残稿或临时目录项', async () => {
  const disk = memory({ failPartial: true })
  const result = await disk.run(planFor(1))
  assert.equal(result.complete, false)
  assert.equal(disk.files.size, 0)
})

for (const n of [1, 2, 30, 31]) {
  test(n + ' 章可选三种方式，逐章与 ZIP 同序同名，写入与预览一致', async () => {
    const plan = planFor(n)
    const zip = createExportPlan(book, rows(n), 'txt', 'zip', false)
    const merge = createExportPlan(book, rows(n), 'txt', 'merge', false)
    assert.deepEqual(zip.paths, ['书_名-' + n + '章.zip'])
    assert.deepEqual(merge.paths, ['书_名.txt'])
    assert.deepEqual(zip.entries.map((entry) => entry.path), plan.paths)
    assert.equal(new Set(plan.paths.map((p) => p.toUpperCase())).size, n)
    assert.equal(plan.paths[0], '同卷/01-A_B.txt')
    if (n > 1) assert.equal(plan.paths[1], '同卷/02-a_b.txt')
    if (n > 2) assert.equal(plan.paths[2], '同卷 (2)/03-A_B.txt')
    const disk = memory()
    const result = await disk.run(plan)
    assert.equal(result.complete, true)
    assert.equal(result.exported, n)
    assert.deepEqual(result.pending, [])
    assert.deepEqual([...disk.files.keys()], plan.paths.map(target))
    assert.deepEqual([...disk.files.values()], rows(n).map(({ ch }) => ch.content))
  })
}

test('大小写、替换、截断、设备名、未分卷和选择顺序', () => {
  const source = rows(7)
  const titles = ['A/卷', 'a:卷', 'A_卷 (2)', 'NUL.txt', '星'.repeat(80), '星'.repeat(81)]
  titles.forEach((title, id) => { source[id].vol = { id, title } })
  source[6].vol = null
  source[6].ch.title = '🌱'.repeat(300)
  const plan = createExportPlan(book, source, 'docx', 'chapters', false)
  assert.equal(plan.renamedFolders, 3)
  assert.equal(plan.paths[1], 'a_卷 (2)/02-a_b.docx')
  assert.equal(plan.paths[2], 'A_卷 (2) (2)/03-A_B.docx')
  assert.equal(plan.paths[3], '_NUL.txt/04-a_b.docx')
  assert.ok(plan.paths[5].includes(' (2)/06-'))
  assert.ok(Buffer.byteLength(plan.paths[6]) <= 255)
  assert.ok(!plan.paths[6].includes('/') && !/[\ud800-\udfff]/u.test(plan.paths[6]))
  assert.equal(safeExportName('... ', '无标题'), '无标题')
  assert.equal(safeExportName('  CON.  ', '无标题'), '_CON')
  assert.equal(safeExportName('a\u0000|*?<>\\b', '无标题'), 'a_______b')
  const subset = source.filter((_, i) => [6, 3, 1].includes(i))
  assert.deepEqual(groupExportRows(subset).map((group) => group.id), [1, 3, null])
  const picked = createExportPlan(book, subset, 'md', 'chapters', false)
  assert.deepEqual(picked.entries.map(({ ch }) => ch.id), ['c1', 'c3', 'c6'])
  assert.equal(picked.paths[0], 'a_卷/01-a_b.md')
})

test('已有同名与写入瞬间新增同名均保留，按实际路径计数', async () => {
  const plan = planFor(2)
  const disk = memory({
    beforeWrite(name, files) {
      if (name === target('同卷/01-A_B (3).txt')) files.set(name, '刚出现')
    }
  })
  disk.dirs.add(target('同卷'))
  disk.files.set(target('同卷/01-a_b.TXT'), '原稿')
  disk.files.set(target('同卷/01-A_B (2).txt'), '旧副本')
  const result = await disk.run(plan)
  assert.equal(disk.prompts.length, 1)
  assert.equal(disk.prompts[0].defaultId, disk.prompts[0].cancelId)
  assert.match(disk.prompts[0].detail, /01-A_B \(3\)\.txt/)
  assert.deepEqual([...disk.files.values()], ['原稿', '旧副本', '刚出现', '正文0', '正文1'])
  assert.deepEqual(result.renamed, [target('同卷/01-A_B (4).txt')])
  assert.equal(result.exported, 2)
  assert.match(exportMessage(result, false), /保留原文件/)
})

test('预览后才出现重名，暂停时可顺延或取消，保留已完成项', async () => {
  const plan = planFor(3)
  for (const confirm of [true, false]) {
    const disk = memory({
      confirm,
      beforeWrite(name, files) {
        if (name === target(plan.paths[1])) files.set(name, '预览后写入')
      }
    })
    const result = await disk.run(plan)
    assert.equal(disk.prompts.length, 1)
    assert.equal(disk.files.get(target(plan.paths[1])), '预览后写入')
    assert.equal(result.exported, confirm ? 3 : 1)
    assert.equal(result.canceled, !confirm)
    assert.deepEqual(result.pending, confirm ? [] : plan.paths.slice(1))
    assert.equal(disk.files.has(target('同卷/02-a_b (2).txt')), confirm)
  }
})

test('取消选目录、重名确认取消或确认失败，均不落盘', async () => {
  const plan = planFor(3)
  for (const options of [{ cancel: true }, { confirm: false }, { confirm: Error('确认失败') }]) {
    const disk = memory(options)
    disk.dirs.add(target('同卷'))
    disk.files.set(target(plan.paths[1]), '原稿')
    const result = await disk.run(plan)
    assert.equal(result.complete, false)
    assert.equal(result.exported, 0)
    assert.deepEqual(result.pending, plan.paths)
    assert.deepEqual([...disk.files.values()], ['原稿'])
    assert.equal(disk.dirs.size, 2)
    if (options.confirm instanceof Error) assert.match(result.error, /确认失败/)
    else assert.equal(result.canceled, true)
  }
})

test('中途停止、写入失败、回执缺失只统计已确认文件', async () => {
  const plan = planFor(3)
  const disk = memory()
  const stopped = await disk.run(plan, () => disk.files.size === 1)
  assert.equal(stopped.canceled, true)
  const failed = await memory({
    beforeWrite(name) { if (name === target(plan.paths[1])) throw ioError('ENOSPC') }
  }).run(plan)
  assert.match(failed.error, /ENOSPC/)
  const unknown = await writeExportPlan(plan, { write: (i) => i ? undefined : { canceled: false, path: 'ok' } })
  assert.match(unknown.error, /回执/)
  for (const result of [stopped, failed, unknown]) {
    assert.equal(result.complete, false)
    assert.equal(result.exported, 1)
    assert.deepEqual(result.pending, plan.paths.slice(1))
    assert.match(exportMessage(result, false), /未完成 2 个/)
  }
})

test('合并与 ZIP 也用独占创建，二进制与文本均保留原件', async () => {
  for (const name of ['书.txt', '书.zip']) {
    const binary = name.endsWith('.zip')
    const disk = memory()
    disk.files.set(target(name), '旧文件')
    const saved = await disk.save({ defaultName: name, content: binary ? 'AQI=' : '新文件', isBase64: binary })
    assert.equal(saved.renamed, true)
    assert.equal(disk.files.get(target(name)), '旧文件')
    assert.deepEqual(disk.files.get(saved.path), binary ? Buffer.from([1, 2]) : '新文件')
    const cancel = memory({ cancel: true })
    assert.ok((await cancel.save({ defaultName: name, content: '取消' })).canceled)
    assert.equal(cancel.files.size, 0)
  }
})

test('拒绝越界路径、链接、跨窗口与乱序请求', async () => {
  const disk = memory()
  for (const name of ['../01-a.txt', 'a/b/01-a.txt', 'C:\\01-a.txt', 'CON/01-a.txt', '/01-a.md', '01-a.txt:alt', '01-a.exe']) {
    await assert.rejects(disk.save({ chapterPaths: [name] }), /路径无效/)
  }
  const plan = planFor(2)
  const { session } = await disk.save({ chapterPaths: plan.paths })
  await assert.rejects(disk.save({ session, index: 0, content: 'x' }, {}), /已失效/)
  await assert.rejects(disk.save({ session, index: 1, content: 'x' }), /顺序无效/)
  const prepared = await disk.save({ chapterPaths: plan.paths })
  disk.links.add(target('同卷'))
  await assert.rejects(disk.save({ session: prepared.session, index: 0, content: 'x' }), /链接/)
  assert.equal(disk.files.size, 0)
})

test('目录确认前后使用相同的安全文件名，重试前再次校验卷目录', async () => {
  const source = rows(1)
  source[0].vol.title = 'CONOUT$'
  source[0].ch.title = '甲\u2028乙\u2029🌱\ud800'
  const plan = createExportPlan(book, source, 'txt', 'chapters', false)
  assert.deepEqual(plan.paths, ['_CONOUT$/01-甲_乙_🌱_.txt'])
  const success = await memory().run(plan)
  assert.equal(success.exported, 1)
  const disk = memory({
    beforeWrite(name, files) {
      files.set(name, '保留')
      disk.links.add(path.dirname(name))
    }
  })
  const result = await disk.run(plan)
  assert.equal(disk.prompts.length, 1)
  assert.match(result.error, /链接/)
  assert.equal(result.exported, 0)
  assert.deepEqual(result.pending, plan.paths)
  assert.deepEqual([...disk.files.values()], ['保留'])
})

test('空选择与目录回执缺失均不开始写入', async () => {
  for (const plan of [planFor(0), planFor(2)]) {
    let writes = 0
    const result = await writeExportPlan(plan, {
      prepare: () => undefined,
      write: () => { writes++ }
    })
    assert.equal(writes, 0)
    assert.ok(result.error)
    assert.equal(result.complete, false)
    assert.deepEqual(result.pending, plan.paths)
  }
})

test('浏览器逐章使用平面文件名，只报告发起下载，缺少回执时停止', async () => {
  const plan = createExportPlan(book, rows(3), 'md', 'chapters', true)
  assert.deepEqual(plan.paths, ['01-A_B.md', '02-a_b.md', '03-A_B.md'])
  const result = await writeExportPlan(plan, {
    write: (i) => ({ canceled: false, downloadStarted: i < 2 })
  })
  assert.equal(result.downloads, 2)
  assert.equal(result.exported, 0)
  assert.deepEqual(result.pending, plan.paths.slice(2))
  const message = exportMessage(result, true)
  assert.match(message, /已发起下载 2 个文件/)
  assert.doesNotMatch(message, /已写入|已导出/)
  const all = await writeExportPlan(plan, { write: () => ({ canceled: false, downloadStarted: true }) })
  assert.ok(all.complete)
  assert.equal(all.downloads, 3)
  assert.equal(all.exported, 0)
})
