<script setup>
import { computed, inject, onMounted, ref, watch } from 'vue'
import { useChapterExport } from '../../../../../composables/useChapterExport.js'
import { EXPORT_FORMATS, EXPORT_MODES } from '../../../../../services/export-plan.js'
import ExportPreview from '../../../../../components/ExportPreview.vue'
import { countWords, stripTags } from '../../../../../services/wordcount.js'
import { loadExportWorks, loadWorkChapters, formatCount } from '../settings-data-actions.js'
import { SETTINGS_TOAST_KEY } from '../settings-toast.js'
import SettingsDialog from '../SettingsDialog.vue'

const emit = defineEmits(['close', 'done'])
/* 与外壳共用同一条提示：自己造第二条会出现两条并存、撤销回调各指一处 */
const toast = inject(SETTINGS_TOAST_KEY, null)

const visible = ref(false)
const error = ref('')
const loadingWork = ref(false)
const works = ref([])
const volumes = ref([])
const chapters = ref([])
const workId = ref('')
const book = computed(() => works.value.find((row) => row.id === workId.value))
const {
  format, mode, picked, rows, groups, allOn, plan, busy, report, canStop, stopping, exportLabel,
  toggleAll, groupOn, groupPartial, toggleChapters, stop, run
} = useChapterExport(book, volumes, chapters)
const canConfirm = computed(() => !!book.value && !busy.value && !loadingWork.value && plan.value.paths.length > 0)
// 皮肤的通用表单输入框占满行宽，复选框单独复位。
const checkboxStyle = { width: 'auto', padding: 0, border: 0, background: 'none', flex: 'none' }

function wordsOf(row) {
  const raw = row?.content == null ? '' : String(row.content)
  return countWords(row?.fmt === 'html' ? stripTags(raw) : raw)
}

async function loadWork(id) {
  loadingWork.value = true
  error.value = ''
  volumes.value = []
  chapters.value = []
  toggleAll(false)
  try {
    const bundle = await loadWorkChapters(id)
    if (id !== workId.value) return
    volumes.value = bundle.volumes
    chapters.value = bundle.chapters
    toggleAll(true)
  } catch (err) {
    if (id === workId.value) error.value = String(err?.message || err)
  } finally {
    if (id === workId.value) loadingWork.value = false
  }
}

async function boot() {
  works.value = await loadExportWorks()
  workId.value = works.value[0]?.id || ''
}

function close() {
  if (busy.value) return
  visible.value = false
  setTimeout(() => emit('close'), 0)
}

async function confirm() {
  if (!canConfirm.value) return
  error.value = ''
  try {
    const result = await run()
    if (!result?.complete) return
    toast?.show(result.message)
    emit('done')
    close()
  } catch (err) {
    error.value = String(err?.message || err)
  }
}

watch(workId, (id) => {
  if (id) loadWork(id)
})

onMounted(async () => {
  visible.value = true
  try {
    await boot()
  } catch (err) {
    error.value = String(err?.message || err)
  }
})
</script>

<template>
  <SettingsDialog :open="visible" :closable="!busy" title="导出正文" @update:open="close">
    <div class="form-field">
      <label for="export-work">选择作品</label>
      <select id="export-work" v-model="workId" :disabled="busy || loadingWork">
        <option v-for="row in works" :key="row.id" :value="row.id">{{ row.title || '未命名作品' }}</option>
      </select>
    </div>

    <div class="form-field">
      <label>文件格式</label>
      <div class="export-format-row" role="group" aria-label="文件格式">
        <button
          v-for="item in EXPORT_FORMATS" :key="item.value" type="button" class="btn small"
          :class="{ primary: format === item.value }" :aria-pressed="format === item.value"
          :disabled="busy" @click="format = item.value"
        >{{ item.label }}</button>
      </div>
    </div>

    <div class="form-field">
      <label>导出方式</label>
      <div class="export-format-row" role="group" aria-label="导出方式">
        <button
          v-for="item in EXPORT_MODES" :key="item.value" type="button" class="btn small"
          :class="{ primary: mode === item.value }" :aria-pressed="mode === item.value"
          :disabled="busy" @click="mode = item.value"
        >{{ item.label }}</button>
      </div>
      <ExportPreview v-if="rows.length" :plan="plan" :report="report" />
    </div>

    <div class="form-field">
      <label>选择章节</label>
      <p v-if="loadingWork" class="dialog-note" role="status">正在读取章节…</p>
      <div v-else id="export-chapters">
        <label v-if="rows.length" class="chapter-pick">
          <input
            type="checkbox" :style="checkboxStyle" :checked="allOn" :disabled="busy"
            :indeterminate="plan.entries.length > 0 && !allOn" @change="toggleAll($event.target.checked)"
          />
          <span>全选章节</span>
          <small>已选 {{ plan.entries.length }} / {{ rows.length }} 章</small>
        </label>
        <div v-for="group in groups" :key="group.id ?? '__loose__'">
          <label class="chapter-pick">
            <input
              type="checkbox" :style="checkboxStyle" :checked="groupOn(group)" :disabled="busy"
              :indeterminate="groupPartial(group)" @change="toggleChapters(group.chapters, $event.target.checked)"
            />
            <span><strong>{{ group.label }}</strong></span>
            <small>{{ group.chapters.length }} 章</small>
          </label>
          <label v-for="row in group.chapters" :key="row.id" class="chapter-pick export-chapter">
            <input
              type="checkbox" name="export-chapter" :style="checkboxStyle" :value="row.id"
              :checked="picked.has(row.id)" :disabled="busy" @change="toggleChapters([row], $event.target.checked)"
            />
            <span>{{ row.title || '未命名章节' }}</span>
            <small>{{ formatCount(wordsOf(row)) }} 字</small>
          </label>
        </div>
        <p v-if="!rows.length" class="dialog-note">这部作品还没有正文。</p>
      </div>
    </div>

    <template #footer>
      <span v-if="busy" role="status">{{ stopping ? '正在停止…' : '正在导出 ' + plan.entries.length + ' 章…' }}</span>
      <button type="button" class="btn" data-act="dialog-close" :disabled="busy && !canStop" @click="busy ? stop() : close()">
        {{ busy ? '停止导出' : '取消' }}
      </button>
      <button type="button" class="btn primary" data-act="export-confirm" :disabled="!canConfirm" @click="confirm">
        {{ exportLabel }}
      </button>
    </template>
    <template #error>{{ error }}</template>
  </SettingsDialog>
</template>

<style scoped>
.export-format-row { display: flex; gap: 6px; flex-wrap: wrap; }
.export-chapter { margin-inline-start: 20px; }
#export-chapters { max-height: min(320px, 36vh); overflow: auto; }
</style>
