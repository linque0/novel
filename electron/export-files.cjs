const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { COPYFILE_EXCL } = require('node:fs').constants

/* 逐章路径只允许「文件」或「卷/文件」。目录由系统对话框选定，后续请求只带会话和序号。 */
function parseChapterPath(relative) {
  const parts = typeof relative === 'string' ? relative.split('/') : []
  if (!parts.length || parts.length > 2 || parts.some((part) =>
    !part || /[\\:*?"<>|\u0000-\u001f\u2028\u2029\ud800-\udfff]|[. ]$/u.test(part) ||
    /^(con|conin\$|conout\$|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(part)
  ) || !/^\d+-.+\.(txt|md|docx)$/.test(parts.at(-1))) {
    throw new Error('章节导出路径无效')
  }
  return { folder: parts.length === 2 ? parts[0] : '', name: parts.at(-1) }
}

function numbered(name, number) {
  if (number === 1) return name
  const { name: stem, ext } = path.parse(name)
  return stem + ' (' + number + ')' + ext
}

// 先完整写入同目录临时文件，再独占发布。仅清理本次成功创建的临时文件。
async function writeUnique(io, dir, name, data, { first = 1, folder, confirmConflict } = {}) {
  if (folder && !await checkFolder(io, dir)) throw new Error('卷目录已不可用')
  const temp = path.join(dir, '.reverie-' + randomUUID() + '.tmp')
  const handle = await io.open(temp, 'wx')
  try {
    try { await handle.writeFile(data) } finally { await handle.close() }
    for (let n = first; n < first + 1000; n++) {
      if (folder && !await checkFolder(io, dir)) throw new Error('卷目录已不可用')
      const filePath = path.join(dir, numbered(name, n))
      try {
        await io.copyFile(temp, filePath, COPYFILE_EXCL)
        return { canceled: false, path: filePath, renamed: n !== 1 }
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
        if (confirmConflict && !await confirmConflict()) return { canceled: true }
      }
    }
    throw new Error('同名文件过多，已停止导出，请更换目录')
  } finally {
    await io.unlink(temp).catch(() => console.warn('[export] 未能清理导出临时文件'))
  }
}

async function checkFolder(io, dir) {
  try {
    const stat = await io.lstat(dir)
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('卷目录被文件或链接占用，请更换导出目录：' + dir)
    return true
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}

async function preview(io, root, files) {
  const contents = new Map()
  const conflicts = []
  for (const file of files) {
    const dir = path.join(root, file.folder)
    if (!contents.has(dir)) {
      file.createFolder = !!file.folder && !await checkFolder(io, dir)
      const names = file.createFolder ? [] : await io.readdir(dir)
      contents.set(dir, new Set(names.map((name) => name.normalize('NFC').toUpperCase())))
    }
    const used = contents.get(dir)
    let first = 1
    while (used.has(numbered(file.name, first).toUpperCase())) first++
    file.first = first
    used.add(numbered(file.name, first).toUpperCase())
    if (first > 1) conflicts.push(path.join(file.folder, numbered(file.name, first)))
  }
  return conflicts
}

async function confirmNumbering(dialog, parent, conflicts) {
  const { response } = await dialog.showMessageBox(parent, {
    type: 'warning',
    message: '发现 ' + conflicts.length + ' 个同名文件，已暂停导出',
    detail: '将保留原文件，为新文件顺延编号。后续重名也会自动顺延。\n' +
      conflicts.slice(0, 3).join('\n') + (conflicts.length > 3 ? '\n…' : ''),
    buttons: ['取消', '顺延编号并继续'],
    defaultId: 0,
    cancelId: 0
  })
  return response === 1
}

function createExportSave(io, dialog) {
  const batches = new WeakMap()
  let sequence = 0
  return async function save(sender, parent, payload) {
    if (payload.chapterPaths) {
      if (!Array.isArray(payload.chapterPaths) || !payload.chapterPaths.length) throw new Error('请选择要导出的章节')
      const files = payload.chapterPaths.map(parseChapterPath)
      const choice = await dialog.showOpenDialog(parent, {
        title: '选择逐章导出目录', properties: ['openDirectory', 'createDirectory']
      })
      const dir = choice.filePaths?.[0]
      if (choice.canceled || !dir) return { canceled: true }
      const conflicts = await preview(io, dir, files)
      if (conflicts.length && !await confirmNumbering(dialog, parent, conflicts)) return { canceled: true }
      const session = ++sequence
      batches.set(sender, { session, dir, files, next: 0, confirmed: !!conflicts.length })
      return { canceled: false, session, dir }
    }

    if (payload.session != null) {
      const batch = batches.get(sender)
      if (!batch || batch.session !== payload.session) {
        if (payload.stop) return { canceled: true }
        throw new Error('导出目录已失效，请重新选择')
      }
      batches.delete(sender)
      if (payload.stop) return { canceled: true }
      if (payload.index !== batch.next || typeof payload.content !== 'string') throw new Error('逐章导出顺序无效')
      const { folder, name, first, createFolder } = batch.files[batch.next]
      const dir = path.join(batch.dir, folder)
      if (createFolder) {
        try {
          await io.mkdir(dir)
        } catch (error) {
          if (error.code !== 'EEXIST') throw error
        }
      }
      const receipt = await writeUnique(io, dir, name, fileData(payload), {
        first, folder,
        async confirmConflict() {
          if (!batch.confirmed) batch.confirmed = await confirmNumbering(dialog, parent, [path.join(folder, numbered(name, 2))])
          return batch.confirmed
        }
      })
      batch.next++
      if (!receipt.canceled && batch.next < batch.files.length && !batches.has(sender)) batches.set(sender, batch)
      return receipt
    }

    if (typeof payload.content !== 'string') throw new Error('导出内容无效')
    const choice = await dialog.showSaveDialog(parent, { defaultPath: payload.defaultName })
    if (choice.canceled || !choice.filePath) return { canceled: true }
    return writeUnique(io, path.dirname(choice.filePath), path.basename(choice.filePath), fileData(payload))
  }
}

function fileData(payload) {
  return payload.isBase64 ? Buffer.from(payload.content, 'base64') : payload.content
}

module.exports = { createExportSave }
