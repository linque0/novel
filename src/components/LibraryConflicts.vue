<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { NButton, NModal } from 'naive-ui'
import { listConflicts, resolveLibraryConflict } from '../services/library-sync.js'
import { useUiStore } from '../stores/ui'
import { useShelfStore } from '../stores/shelf'
import { stripTags } from '../services/wordcount.js'

const ui = useUiStore()
const shelf = useShelfStore()
const visible = ref(false)
const records = shallowRef([])
const selected = ref('')
const current = computed(() => records.value.find(item => item.key === selected.value))
const busy = ref(false)
const message = ref('')
const confirm = ref('')
const labels = { chapters:'章节', volumes:'分卷', works:'作品', characters:'人物', relations:'关系',
  mubu:'设定', lore:'设定', olnodes:'大纲', snippets:'灵感', annotations:'批注', assets:'附件', links:'关联' }
function describe(row, table) {
  if (!row) return '这份记录已移除'
  const title = row.title || row.name || row.text || ''
  const raw = row.content || row.html || row.body || ''
  const rich = row.content ? row.fmt === 'html' || (table === 'chapters' && !row.fmt) : !!row.html
  // 比较区只显示文本，完整的两份记录仍可展开核对。
  const text = rich ? stripTags(raw).trim() || '（无可显示的文字）' : raw
  return [row.deletedAt ? '已移入回收站' : '', title, text].filter(Boolean).join('\n') ||
    JSON.stringify(row, (key, val) => key === 'dataUrl' || key === 'blob' ? '（附件）' : val, 2)
}
async function refresh() {
  records.value = await listConflicts()
  if (!current.value) selected.value = records.value[0]?.key || ''
  confirm.value = ''
}
async function open() {
  visible.value = true
  message.value = ''
  try { await refresh() } catch { message.value = '未能读取版本，请稍后重试。' }
}
async function choose(choice) {
  const row = current.value
  if (!row || busy.value) return
  if (choice !== confirm.value) { confirm.value = choice; return }
  busy.value = true
  message.value = ''
  try {
    const other = await window.native?.panelList?.()
    const workId = row.table === 'works' ? row.entityId : row.local?.workId || row.remote?.workId
    if (ui.view !== 'shelf' || other?.locks?.some(key => !workId || key.startsWith(workId + ':'))) {
      message.value = '请先保存并关闭相关独立窗口，回到书架再处理版本。'
      return
    }
    await resolveLibraryConflict(row, choice)
    await shelf.refresh()
    await refresh()
    if (!records.value.length) visible.value = false
  } catch (err) {
    message.value = err.message
    await refresh().catch(() => {})
  } finally {
    busy.value = false
    confirm.value = ''
  }
}
onMounted(() => window.addEventListener('library-conflicts-open', open))
onBeforeUnmount(() => window.removeEventListener('library-conflicts-open', open))
</script>

<template>
  <NModal v-model:show="visible" preset="card" title="选择要保留的版本" style="width:min(900px,94vw)" :mask-closable="!busy" :closable="!busy" :close-on-esc="!busy">
    <p v-if="message" role="alert">{{ message }}</p>
    <template v-if="current">
      <p>本机和作品库都有改动。关闭此窗口可暂缓处理，两份内容都会保留。</p>
      <select v-model="selected" aria-label="存在冲突的内容" :disabled="busy" @change="confirm = ''">
        <option v-for="(item, i) in records" :value="item.key" :key="item.key">{{ i+1 }} · {{ labels[item.table] || '资料' }} · {{ (item.local?.title || item.local?.name || item.remote?.title || item.remote?.name || item.entityId).slice(0,50) }}</option>
      </select>
      <div class="compare">
        <section v-for="item in [{key:'local',title:'本机'}, {key:'remote',title:'作品库'}]" :key="item.key">
          <strong>{{ item.title }}</strong>
          <pre>{{ describe(current[item.key], current.table) }}</pre>
          <details v-if="current[item.key]"><summary>查看记录详情</summary><pre>{{ JSON.stringify(current[item.key], (k,v) => ['blob','dataUrl'].includes(k) ? '（附件）' : v, 2) }}</pre></details>
        </section>
      </div>
      <div v-if="ui.view === 'shelf'" class="decide">
        <NButton :disabled="busy" @click="choose('local')">{{ confirm === 'local' ? '确认用本机记录更新作品库' : '采用本机版本' }}</NButton>
        <NButton :disabled="busy" @click="choose('library')">{{ confirm === 'library' ? '确认用作品库记录更新本机' : '采用作品库版本' }}</NButton>
      </div>
      <p v-else>回到书架后，点击顶栏同步状态即可处理。</p>
    </template>
    <p v-else-if="!message">当前没有需要选择的版本。</p>
  </NModal>
</template>
<style scoped>
select { max-width:100%; color:inherit; background:transparent; border:1px solid currentColor; padding:6px 12px; border-radius:7px }
option {color:CanvasText;background:Canvas}
.compare {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:16px;margin:16px 0;max-height:52vh;overflow:auto}
section {padding:14px;border:1px solid color-mix(in srgb,currentColor 20%, transparent);border-radius:12px;min-width:0}
pre {font:inherit;line-height:1.8;white-space:pre-wrap;overflow-wrap:anywhere}
.decide {display:flex;flex-wrap:wrap;justify-content:end;gap:8px}
</style>
