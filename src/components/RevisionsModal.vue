<script setup>
import { useGlazeMuseum } from '../composables/useGlazeMuseum'
const { museumPopoverClass, museumLight } = useGlazeMuseum()
import { useOriginalAppearance } from '../composables/useOriginalAppearance.js'
const { originalOverlayClass } = useOriginalAppearance()
import { computed, ref, watch } from 'vue'
import { NModal, NButton, NEmpty, NPopconfirm, NAlert } from 'naive-ui'
import { useWorkStore } from '../stores/work'
import { useUiStore } from '../stores/ui'
import { revisionDiff, revisionFormat, revisionText } from '../services/chapter-history.js'
import { countWords } from '../services/wordcount.js'

const work = useWorkStore()
const ui = useUiStore()
const revs = ref([])
const selectedId = ref(null)
const selected = computed(() => revs.value.find(row => row.id === selectedId.value))
const current = computed(() => work.activeChapter?.id === ui.revisionsCtx?.id ? work.activeChapter : null)
const busy = ref(false)
const loading = ref(false)
const error = ref('')
const notice = ref('')
const undoSnapshot = ref(null)
const mode = ref('preview')
const reader = ref(null)
const diff = computed(() => current.value && selected.value && revisionDiff(current.value, selected.value))
const same = computed(() => current.value && selected.value && current.value.content === selected.value.content &&
  revisionFormat(current.value) === revisionFormat(selected.value))
const formatName = row => ({ html: '富文本', md: 'Markdown', text: '纯文本' })[revisionFormat(row)]
const time = row => new Date(row.createdAt).toLocaleString('zh-CN')
const versions = computed(() => revs.value.map(row => {
  const text = revisionText(row)
  const end = text.trimEnd()
  const summary = end.length > 24 ? '…' + end.slice(-24).replace(/^[\uDC00-\uDFFF]/, '') : end
  return { row, words: countWords(text), summary: summary || '（空白）' }
}))

watch(() => ui.revisionsCtx, async ctx => {
  revs.value = []
  selectedId.value = undoSnapshot.value = null
  error.value = notice.value = ''
  mode.value = 'preview'
  loading.value = !!ctx
  if (!ctx) return
  try {
    const rows = await work.revisionsFor(ctx.id)
    if (ui.revisionsCtx !== ctx) return
    revs.value = rows
    selectedId.value = rows[0]?.id
  } catch (e) {
    if (ui.revisionsCtx === ctx) error.value = '版本读取失败：' + (e?.message || e)
  } finally {
    if (ui.revisionsCtx === ctx) loading.value = false
  }
}, { immediate: true })

watch([selectedId, mode], () => {
  const pane = reader.value
  if (!pane) return
  const first = pane.querySelector('[data-change]')
  pane.scrollTop = first ? Math.max(0, first.offsetTop - pane.clientHeight / 3) : 0
}, { flush: 'post' })

async function rollback(revision, undo = false) {
  const ctx = ui.revisionsCtx
  if (busy.value || !current.value || !revision) return false
  busy.value = true
  error.value = notice.value = ''
  try {
    const snapshot = await work.rollbackChapter(ctx.id, revision.id)
    if (ui.revisionsCtx !== ctx) return
    revs.value = [snapshot, ...revs.value].slice(0, 30)
    selectedId.value = revs.value.some(row => row.id === revision.id) ? revision.id : snapshot.id
    mode.value = 'preview'
    undoSnapshot.value = undo ? null : snapshot
    notice.value = undo ? '已撤销本次恢复。' : '已恢复所选版本，原稿已存为恢复前快照。'
  } catch (e) {
    if (ui.revisionsCtx === ctx) error.value = '恢复失败：' + (e?.message || e)
    return false
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <NModal :class="[museumPopoverClass, originalOverlayClass]" :data-glaze-light="museumLight"
    :mask-closable="!busy" :close-on-esc="!busy" :closable="!busy"
    :show="!!ui.revisionsCtx" preset="card"
    :title="'版本历史 · ' + (ui.revisionsCtx?.title || '')"
    style="width: min(900px, 94vw)"
    @update:show="v => !v && !busy && (ui.revisionsCtx = null)"
  >
    <NAlert v-if="error" type="error" class="history-message">{{ error }}</NAlert>
    <div v-if="notice || undoSnapshot" class="history-message history-row" role="status">
      <span>{{ notice }}</span>
      <NButton v-if="undoSnapshot" size="small" :disabled="busy || !current" @click="rollback(undoSnapshot, true)">撤销本次恢复</NButton>
    </div>
    <p v-if="loading" role="status">正在读取版本…</p>
    <NEmpty v-else-if="!revs.length && !error" description="暂无快照，编辑后会随自动保存定期留存版本。" />
    <template v-else-if="selected">
      <div class="history-layout">
        <nav aria-label="已保存的版本">
          <button v-for="{ row, words, summary } in versions" :key="row.id" type="button" :disabled="busy"
            :aria-pressed="row.id === selectedId" @click="selectedId = row.id; if (mode === 'source') mode = 'preview'">
            <strong>{{ time(row) }}</strong>
            <small>{{ formatName(row) }} · {{ words }} 字{{ row.beforeRestore ? ' · 恢复前快照' : '' }}</small>
            <span>{{ summary }}</span>
          </button>
        </nav>
        <section class="history-detail">
          <div class="history-row">
            <NButton size="small" :type="mode === 'preview' ? 'primary' : 'default'" @click="mode = 'preview'">完整预览</NButton>
            <NButton size="small" :type="mode === 'diff' ? 'primary' : 'default'" :disabled="!current" @click="mode = 'diff'">与当前版本比较</NButton>
            <NButton v-if="revisionFormat(selected) === 'html'" size="small" :type="mode === 'source' ? 'primary' : 'default'" @click="mode = 'source'">查看原文</NButton>
          </div>
          <small v-if="mode === 'diff' && current">
            当前{{ formatName(current) }} → 所选{{ formatName(selected) }}
            <template v-if="diff.sameText"> · {{ same ? '正文和格式相同' : '仅格式不同' }}</template>
            <template v-else> · <del>删除</del> / <ins>新增</ins>{{ diff.markup ? ' · 显示格式标记变化' : '' }}</template>
          </small>
          <div ref="reader" class="history-reader" tabindex="0" aria-label="版本正文">
            <template v-if="mode === 'diff' && diff">
              <template v-for="(part, i) in diff.parts" :key="i">
                <del v-if="part.kind === 'remove'" data-change>{{ part.text }}</del>
                <ins v-else-if="part.kind === 'add'" data-change>{{ part.text }}</ins>
                <span v-else>{{ part.text }}</span>
              </template>
            </template>
            <template v-else>{{ (mode === 'source' ? selected.content : revisionText(selected)) || '（空白）' }}</template>
          </div>
        </section>
      </div>
      <footer class="history-row">
        <span>{{ !current ? '当前章节已切换' : same ? '与当前正文相同' : '恢复前会自动保存当前正文，可撤销。' }}</span>
        <NButton :disabled="busy" @click="ui.revisionsCtx = null">返回正文</NButton>
        <NPopconfirm :class="[museumPopoverClass, originalOverlayClass]" :data-glaze-light="museumLight" positive-text="确认恢复" negative-text="取消" @positive-click="rollback(selected)">
          <template #trigger><NButton type="primary" :loading="busy" :disabled="!current || same || busy">恢复此版本</NButton></template>
          确认用 {{ time(selected) }} 的版本替换本章正文？
        </NPopconfirm>
      </footer>
    </template>
  </NModal>
</template>

<style scoped>
.history-layout { display:grid; grid-template-columns:minmax(174px, 26%) 1fr; gap:16px; height:min(54vh, 500px) }
.history-layout nav, .history-reader { overflow:auto; border:1px solid var(--border, #8884); border-radius:6px }
.history-layout nav button { display:grid; gap:4px; width:100%; padding:11px 12px; text-align:left; background:transparent; color:inherit; font:inherit; border:0; border-bottom:1px solid var(--border, #8884); cursor:pointer }
.history-layout nav button:hover { background:#8881 }
.history-layout nav button span { font-size:12px; overflow-wrap:anywhere }
.history-layout nav button[aria-pressed=true] { box-shadow:inset 3px 0 var(--accent, currentColor); background:color-mix(in srgb, var(--accent, currentColor) 10%, transparent) }
.history-layout small { font-size:12px; opacity:.85 }
.history-detail { display:flex; flex-direction:column; gap:10px; min-width:0; min-height:0 }
.history-row { display:flex; align-items:center; flex-wrap:wrap; gap:8px }
.history-reader { position:relative; flex:1; min-height:0; white-space:pre-wrap; overflow-wrap:anywhere; padding:14px 18px; line-height:1.9 }
.history-detail ins { background:#31b37936; text-underline-offset:3px }
.history-detail del { background:#de5e4c36 }
.history-message { margin-bottom:12px }
footer.history-row { margin-top:16px; justify-content:flex-end }
.history-row > span { margin-right:auto }
@media (max-width:640px) {
  .history-layout { grid-template-columns:1fr; grid-template-rows:85px minmax(0,1fr); gap:10px; height:56vh }
}
</style>
