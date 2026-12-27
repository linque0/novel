import { onBeforeUnmount, ref, watch } from 'vue'
import { useWorkStore } from '../stores/work'
import { loadTrash, restoreTrashRow } from '../components/skins/latent/settings/settings-data-actions.js'

export function useTrashReview(changed, visible = () => true) {
  const work = useWorkStore()
  const busy = ref(false)
  const error = ref('')
  const rows = ref([])
  const counts = ref({ all: 0 })
  const review = ref(null)
  let version = 0
  let needsRefresh = false

  async function reload() {
    needsRefresh = false
    const ticket = ++version
    try {
      const data = await loadTrash()
      if (ticket !== version) return
      rows.value = data.rows
      counts.value = data.counts
    } catch (err) {
      if (ticket === version) error.value = String(err?.message || err)
    }
  }

  // 保留正在核对的选择。确认冲突后仍停留在清单，回到列表再合并刷新。
  function refreshList() {
    if (!visible()) return
    if (review.value || busy.value) needsRefresh = true
    else void reload()
  }
  watch([review, busy], () => {
    if (needsRefresh && !review.value && !busy.value && visible()) void reload()
  })

  function cancel() {
    if (busy.value) return
    review.value = null
    error.value = ''
  }

  async function start(row) {
    if (busy.value || row.blocked) return
    error.value = ''
    busy.value = true
    try {
      const plan = await work.previewRestore(row.table, row.raw)
      review.value = { row, plan }
    } catch (err) {
      error.value = String(err?.message || err)
      await reload()
    } finally {
      busy.value = false
    }
  }

  function check(choice, checked) {
    if (!busy.value && !choice.disabled) choice.checked = checked
  }

  async function confirm() {
    if (busy.value || !review.value) return
    const { row, plan } = review.value
    busy.value = true
    error.value = ''
    try {
      const updated = await restoreTrashRow(work, row, plan)
      if (updated) {
        review.value = { row, plan: updated }
        return
      }
      review.value = null
      await reload()
      changed(row)
    } catch (err) {
      error.value = String(err?.message || err)
      await reload()
    } finally {
      busy.value = false
    }
  }

  window.addEventListener('trash-changed', refreshList)
  onBeforeUnmount(() => {
    version++
    window.removeEventListener('trash-changed', refreshList)
  })
  return { work, busy, error, rows, counts, review, reload, cancel, start, check, confirm }
}
