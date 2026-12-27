import { computed, ref, shallowRef, toValue, watch } from 'vue'
import { collectExportChapters } from '../db/repo.js'
import { createExportPlan, exportMessage, groupExportRows } from '../services/export-plan.js'
import { exportManuscript } from '../services/exporter.js'
import { manuscriptFiles } from '../services/fileio.js'

/** 正文和设置只负责提供书稿来源、渲染控件和显示宿主提示。 */
export function useChapterExport(book, volumes, chapters) {
  const format = ref('txt')
  const mode = ref(manuscriptFiles.browser ? 'zip' : 'chapters')
  const picked = shallowRef(new Set())
  const busy = ref(false)
  const stopping = ref(false)
  const report = shallowRef(null)
  const rows = computed(() => collectExportChapters(toValue(volumes), toValue(chapters)))
  const groups = computed(() => groupExportRows(rows.value))
  const allOn = computed(() => rows.value.length > 0 && rows.value.every(({ ch }) => picked.value.has(ch.id)))
  const plan = computed(() => createExportPlan(
    toValue(book), rows.value.filter(({ ch }) => picked.value.has(ch.id)),
    format.value, mode.value, manuscriptFiles.browser
  ))
  const canStop = computed(() => busy.value && plan.value.paths.length > 1 && !stopping.value)
  const exportLabel = computed(() => {
    const count = plan.value.entries.length
    if (!count) return '导出正文'
    const action = { merge: '合并导出', chapters: '逐章导出', zip: '打包导出' }[mode.value]
    return action + ' ' + count + ' 章'
  })

  watch([format, mode, picked], () => { report.value = null })

  function toggleAll(on) {
    picked.value = new Set(on ? rows.value.map(({ ch }) => ch.id) : [])
  }
  function groupOn(group) {
    return group.chapters.every((ch) => picked.value.has(ch.id))
  }
  function groupPartial(group) {
    return !groupOn(group) && group.chapters.some((ch) => picked.value.has(ch.id))
  }
  function toggleChapters(items, on) {
    const next = new Set(picked.value)
    for (const { id } of items) {
      if (on) next.add(id)
      else next.delete(id)
    }
    picked.value = next
  }
  function reset() {
    format.value = 'txt'
    mode.value = manuscriptFiles.browser ? 'zip' : 'chapters'
    toggleAll(true)
  }
  function stop() {
    if (canStop.value) stopping.value = true
  }

  async function run() {
    const work = toValue(book)
    const current = plan.value
    if (busy.value || !work || !current.paths.length) return
    busy.value = true
    report.value = null
    try {
      const result = await exportManuscript(work, current, () => stopping.value)
      const message = exportMessage(result, current.browser)
      if (!result.complete) report.value = { message, pending: result.pending }
      return { ...result, message, browser: current.browser }
    } finally {
      stopping.value = false
      busy.value = false
    }
  }

  return {
    format, mode, picked, rows, groups, allOn, plan, busy, report, canStop, stopping, exportLabel,
    toggleAll, groupOn, groupPartial, toggleChapters, reset, stop, run
  }
}
