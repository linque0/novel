/* 预览与实际导出使用同一份有序清单，输入顺序来自 collectExportChapters。 */
export const EXPORT_FORMATS = [
  { value: 'txt', label: 'TXT 纯文本' },
  { value: 'md', label: 'Markdown' },
  { value: 'docx', label: 'Word' }
]
export const EXPORT_MODES = [
  { value: 'merge', label: '合并为单个文件' },
  { value: 'chapters', label: '逐章导出' },
  { value: 'zip', label: 'ZIP 打包' }
]

export function groupExportRows(rows) {
  const groups = []
  for (const { vol, ch } of rows) {
    const id = vol?.id ?? null
    if (!groups.length || groups.at(-1).id !== id) {
      groups.push({ id, label: vol ? vol.title || '未命名卷' : '未分卷章节', chapters: [] })
    }
    groups.at(-1).chapters.push(ch)
  }
  return groups
}

export function safeExportName(value, fallback) {
  const clean = String(value || '').normalize('NFC')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u2028\u2029\ud800-\udfff]/gu, '_').trim()
  // 按码点截断，给序号、重名后缀和扩展名预留空间，避免截断代理对。
  const name = Array.from(clean).slice(0, 56).join('').replace(/[. ]+$/, '') || fallback
  return /^(con|conin\$|conout\$|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(name) ? '_' + name : name
}

export function createExportPlan(work, rows, format, mode, browser) {
  if (!EXPORT_FORMATS.some((f) => f.value === format) || !EXPORT_MODES.some((m) => m.value === mode)) {
    throw new Error('请选择文件格式和导出方式')
  }
  const title = safeExportName(work?.title, '未命名作品')
  const name = mode === 'zip' ? title + '-' + rows.length + '章.zip' : title + '.' + format
  const pad = Math.max(2, String(rows.length).length)
  const folders = new Map()
  const used = new Set()
  const entries = rows.map(({ vol, ch }, index) => {
    const number = String(index + 1).padStart(pad, '0')
    const path = number + '-' + safeExportName(ch.title, '未命名章节') + '.' + format
    if (!vol) used.add(path.toUpperCase())
    return { vol, ch, path }
  })
  let renamedFolders = 0
  if (mode === 'zip' || (mode === 'chapters' && !browser)) {
    for (const entry of entries) {
      const { vol } = entry
      if (!vol) continue
      if (!folders.has(vol.id)) {
        const base = safeExportName(vol.title, '未命名卷')
        let folder = base
        let suffix = 2
        while (used.has(folder.toUpperCase())) folder = base + ' (' + suffix++ + ')'
        if (folder !== base) renamedFolders++
        used.add(folder.toUpperCase())
        folders.set(vol.id, folder)
      }
      entry.path = folders.get(vol.id) + '/' + entry.path
    }
  }
  const paths = mode === 'chapters' ? entries.map((entry) => entry.path) : rows.length ? [name] : []
  return { mode, format, browser, entries, paths, renamedFolders }
}

/* 只在收到明确的写入回执或下载发起回执后前进，失败和取消保留完整未完成清单。 */
export async function writeExportPlan(plan, { prepare, write, stopped }) {
  const { paths, browser } = plan
  const result = { exported: 0, downloads: 0, renamed: [], canceled: false, error: '', dir: '' }
  let done = 0
  let target
  try {
    if (!paths.length) throw new Error('请选择要导出的章节')
    target = prepare ? await prepare(paths) : null
    if (target?.canceled) result.canceled = true
    else if (prepare && !target?.session) throw new Error('未能确认导出目录')
    result.dir = target?.dir || ''
    for (; !result.canceled && done < paths.length; done++) {
      if (stopped?.()) {
        result.canceled = true
        break
      }
      const receipt = await write(done, target?.session)
      if (receipt?.canceled) {
        result.canceled = true
        break
      }
      if (receipt?.canceled !== false || receipt.error) throw new Error(receipt?.error || '未收到导出回执')
      if (browser) {
        if (receipt.downloadStarted !== true) throw new Error('未能发起下载')
        result.downloads++
      } else {
        if (!receipt.path) throw new Error('未确认文件已写入')
        result.exported++
        if (receipt.renamed) result.renamed.push(receipt.path)
      }
    }
  } catch (err) {
    result.error = String(err?.message || err)
  }
  if (done < paths.length && target?.stop) {
    try {
      await target.stop()
    } catch (err) {
      if (!result.error) result.error = String(err?.message || err)
    }
  }
  result.pending = paths.slice(done)
  result.complete = !!paths.length && done === paths.length && !result.error
  return result
}

export function exportMessage(result, browser) {
  const { exported, downloads, pending, renamed, canceled, error, dir } = result
  const count = browser ? '已发起下载 ' + downloads + ' 个文件' : '已写入 ' + exported + ' 个文件'
  const parts = [count]
  if (canceled) parts.push('已取消')
  if (error) parts.push('导出失败，' + error)
  if (pending.length) parts.push('未完成 ' + pending.length + ' 个，从「' + pending[0] + '」开始')
  if (renamed.length) parts.push('已保留原文件，' + renamed.length + ' 个重名文件已顺延编号，如「' + renamed[0] + '」')
  else if (dir && exported) parts.push('目录「' + dir + '」')
  if (browser && downloads) parts.push('请在浏览器中确认下载结果')
  return parts.join('。')
}
