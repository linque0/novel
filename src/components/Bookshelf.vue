<script setup>
import { ref, computed, watch, nextTick } from 'vue'
import { liveQuery } from 'dexie'
import { NButton, NModal, NInput, NSelect, NCheckbox, useMessage } from 'naive-ui'
import DreamLaunchDialog from './agent/DreamLaunchDialog.vue'
import { WORK_NAVIGATION } from './app-navigation'
import { prepareWorkspaceTab } from './workspace-views.js'
import { runFlowTransition } from '../services/latent/flow-transition.js'
import OriginalShelf from './OriginalShelf.vue'
import GravityShelf from './GravityShelf.vue'
import GlazeShelf from './GlazeShelf.vue'
import CrimsonShelf from './CrimsonShelf.vue'
import LatentShelf from './skins/latent/LatentShelf.vue'
import { isLatentSkin } from '../skins/registry'
import { useShelfStore } from '../stores/shelf'
import { useWorkStore } from '../stores/work'
import { useUiStore } from '../stores/ui'
import { resumeChapterOf } from '../db/repo'
import { watchShelfProgress } from '../db/shelf-progress.js'
import { focusShelfEditor, openShelfBook, runShelfAction } from '../services/shelf-writing.js'
import { getActiveEditor } from '../services/annotations.js'
import { sortShelfWorks, formatShelfOpenTime } from '../services/shelf-sort'
import { openSettings as openSettingsEntry } from '../services/settings-entry'

const shelf = useShelfStore()
const work = useWorkStore()
const ui = useUiStore()
const msg = useMessage()

const GENRES = ['玄幻', '仙侠', '都市', '科幻', '历史', '悬疑', '言情', '游戏', '其他']
const STATUS = ['构思', '连载', '完结', '搁置']
/* 封面六款式（G 同构造）：平涂单色 + 衬线书名 + 作者圆印，仅换色 */

const showCreate = ref(false)
const form = ref({ title: '', author: '', genre: '其他', status: '构思', intro: '', withVolume: true })
const editing = ref(null)
const q = ref('')
const latentShelf = ref(null)
const opening = ref(false)
const selectedId = ref(null)
const retryProgress = ref(0)
const preview = ref(null)

watch([() => isLatentSkin(ui.skin) ? selectedId.value : null, retryProgress], ([id], _previous, onCleanup) => {
  preview.value = null
  if (!id) return
  const subscription = watchShelfProgress(id, {
    next(value) { if (selectedId.value === id) preview.value = value },
    error() { if (selectedId.value === id) preview.value = { workId: id, progressFailed: true } }
  })
  onCleanup(() => subscription.unsubscribe())
})

/* 书架本地检索：书名 / 作者 / 类型；结果固定按最近打开时间重排 */
const filtered = computed(() => {
  const k = q.value.trim().toLowerCase()
  const base = k
    ? shelf.works.filter((w) =>
      (w.title || '').toLowerCase().includes(k) ||
      (w.author || '').toLowerCase().includes(k) ||
      (w.genre || '').toLowerCase().includes(k))
    : shelf.works
  return sortShelfWorks(base, shelf.openStats)
})
const openText = (w) => formatShelfOpenTime(shelf.openStats[w.id]?.lastOpenedAt)

/* 接续卡与开书使用同一位置解析；没有位置记录时回退首章。 */
const firstChapter = ref(null)
const glazeSelectedId = ref(null)
const originalSelectedId = ref(null)
const resumeWorkId = computed(() => ui.skin === 'original' && filtered.value.some(book => book.id === originalSelectedId.value) ? originalSelectedId.value : ui.skin === 'glaze' && filtered.value.some(book => book.id === glazeSelectedId.value)
  ? glazeSelectedId.value : filtered.value[0]?.id)
watch([resumeWorkId, () => ui.skin], ([id, skin], _previous, onCleanup) => {
  firstChapter.value = null
  if (!id || !['glaze', 'crimson', 'original'].includes(skin)) return
  const subscription = liveQuery(() => resumeChapterOf(id)).subscribe({
    next(chapter) { if (resumeWorkId.value === id && ui.skin === skin) firstChapter.value = chapter },
    error() { if (resumeWorkId.value === id && ui.skin === skin) firstChapter.value = null }
  })
  onCleanup(() => subscription.unsubscribe())
}, { immediate: true })

function openCreate() {
  if (opening.value || shelf.loading || showCreate.value) return
  editing.value = null
  form.value = { title: '', author: '', genre: '其他', status: '构思', intro: '', withVolume: true }
  showCreate.value = true
}
function openEdit(w) {
  editing.value = w
  form.value = { title: w.title, author: w.author, genre: w.genre, status: w.status, intro: w.intro, withVolume: false }
  showCreate.value = true
}
async function submitCreate(start = false) {
  if (!showCreate.value || opening.value || shelf.loading) return
  if (!form.value.title.trim()) {
    msg.warning('请填写书名')
    return
  }
  await runShelfAction(opening, async () => {
    const { title, author, genre, status, intro, withVolume } = form.value
    const fields = { title: title.trim(), author: author.trim(), genre, status, intro }
    let created
    try {
      if (editing.value) await shelf.updateWork(editing.value, fields)
      else created = await shelf.createWork({ ...fields, withVolume })
    } catch {
      msg.error(editing.value ? '作品信息未能保存，请重试' : '创建未完成，请检查书架后重试')
      return
    }
    // 作品已建成。后续打开失败时从该书重试，不再提交新建表单。
    showCreate.value = false
    if (!created) { msg.success('已保存'); return }
    if (q.value && !filtered.value.some(book => book.id === created.id)) q.value = ''
    await nextTick()
    latentShelf.value?.focusWork(created.id)
    if (start) await openBook(created, 'chapters', 'start')
    else msg.success('作品已创建')
  })
}

function onWorkClick(w, intent = 'browse') {
  return openWorkAt(w, 'chapters', intent)
}
function openWorkAt(w, tab = 'chapters', intent = 'browse') {
  if (!w?.id || shelf.loading || showCreate.value) return
  return runShelfAction(opening, () => openBook(w, tab, intent))
}
async function openBook(w, tab, intent) {
  let chapterId
  try {
    const loading = prepareWorkspaceTab(tab, isLatentSkin(ui.skin))
    await runFlowTransition(async () => {
      if (loading && !await loading) throw new Error('页面加载失败')
      chapterId = await openShelfBook(work, w.id, intent)
      ui.workbenchMode = tab === 'agent' && ui.experimentalAiEnabled ? 'agent' : 'writing'
      if (WORK_NAVIGATION.some(item => item.key === tab)) work.tab = tab
    }, {
      skin: ui.skin,
      afterCommit: async () => {
        await nextTick()
        await nextTick()
        if (!chapterId) return
        // EditorContent 在挂载后的 nextTick 才移入正文容器。
        await new Promise(resolve => requestAnimationFrame(resolve))
        if (ui.view === 'work' && ui.workbenchMode === 'writing') {
          focusShelfEditor(work, w.id, chapterId, getActiveEditor())
        }
      }
    })
  } catch {
    msg.error(intent === 'start' ? '未能开始写作，请从已创建的作品重试' : '作品未能打开，请重试')
  }
}

/* ---------- 设置：桌面版开独立面板窗口，网页版或无弹窗通道时在主窗口内就地打开 ---------- */
function openSettings() {
  void openSettingsEntry(ui)
}

/* 作者名圆印：2 字竖排 / 3-4 字两行 / 1 字单行；无作者则不盖印 */
function sealLines(author) {
  const a = (author || '').trim()
  if (!a) return []
  if (a.length <= 2) return a.split('')
  if (a.length === 3) return [a.slice(0, 2), a.slice(2)]
  return [a.slice(0, 2), a.slice(2, 4)]
}
/* 书名排版分级（畅销书封面惯例：短名竖排显书卷气，长名横排保识别）：
   ≤4 字大字竖排 / ≤8 字常规竖排 / 其余横排居中 */
function ttCls(title) {
  const n = (title || '').trim().length
  if (n <= 4) return 'tt-v1'
  if (n <= 8) return 'tt-v2'
  return 'tt-h'
}
function fmtWords(n) {
  const v = Number(n) || 0
  return v >= 10000 ? (v / 10000).toFixed(1) + ' 万字' : v + ' 字'
}

const cardMenu = (w) => [
  { label: '打开', key: 'open' },
  ...(ui.experimentalAiEnabled ? [{ label: '用恍然梦-入梦打开', key: 'agent' }] : []),
  { label: '编辑信息', key: 'edit' },
  { label: '移入回收站…', key: 'del', props: { style: { color: ui.skin === 'gravity' ? '#f18f86' : '#c2564a' } } }
]
async function onCardMenu(key, w) {
  if (key === 'open') await onWorkClick(w)
  if (key === 'agent' && ui.experimentalAiEnabled) await openWorkAt(w,'agent')
  if (key === 'edit') openEdit(w)
  if (key === 'del') {
    if (await shelf.deleteWork(w)) msg.success('作品已移入回收站')
  }
}
</script>

<template>
  <div style="display: flex; flex-direction: column; height: 100%">
    <LatentShelf ref="latentShelf" v-if="isLatentSkin(ui.skin)" v-bind="preview" :works="filtered" :total="shelf.works.length"
      :loading="shelf.loading" :busy="opening || showCreate" v-model:query="q" :open-stats="shelf.openStats"
      :menu-options="cardMenu" @select-work="selectedId = $event" @retry-progress="retryProgress++"
      @open="onWorkClick" @menu="onCardMenu" @create="openCreate" @settings="openSettings" @navigate="(tab, book) => openWorkAt(book, tab)" />
    <GravityShelf v-else-if="ui.skin === 'gravity'" :works="filtered" :total="shelf.works.length" :loading="shelf.loading" :busy="opening" v-model:query="q" :open-stats="shelf.openStats" :menu-options="cardMenu" @open="onWorkClick" @menu="onCardMenu" @create="openCreate" @settings="openSettings" @navigate="(tab, book) => openWorkAt(book, tab)" />
    <GlazeShelf @select-work="glazeSelectedId = $event" v-else-if="ui.skin === 'glaze'" :works="filtered" :total="shelf.works.length" :first-chapter="firstChapter" :loading="shelf.loading" :busy="opening" v-model:query="q" :open-stats="shelf.openStats" :menu-options="cardMenu" @open="onWorkClick" @menu="onCardMenu" @create="openCreate" @settings="openSettings" @navigate="(tab, book) => openWorkAt(book, tab)" />
    <CrimsonShelf v-else-if="ui.skin === 'crimson'" :works="filtered" :total="shelf.works.length" :first-chapter="firstChapter" :loading="shelf.loading" :busy="opening" v-model:query="q" :open-stats="shelf.openStats" :menu-options="cardMenu" @open="onWorkClick" @menu="onCardMenu" @create="openCreate" @settings="openSettings" @navigate="(tab, book) => openWorkAt(book, tab)" />
    <OriginalShelf v-else :works="filtered" :total="shelf.works.length" :loading="shelf.loading" :busy="opening" v-model:query="q" :open-stats="shelf.openStats" :first-chapter="firstChapter" :menu-options="cardMenu" @select-work="originalSelectedId = $event" @open="onWorkClick" @menu="onCardMenu" @create="openCreate" @settings="openSettings" @navigate="(tab, book) => openWorkAt(book, tab)" />
    <DreamLaunchDialog v-if="ui.experimentalAiEnabled" />
    <NModal v-model:show="showCreate" preset="card" :title="editing ? '编辑作品信息' : '新建作品'"
      :mask-closable="!opening" :close-on-esc="!opening" :closable="!opening" style="width: min(460px, 94vw)">
      <div style="display: flex; flex-direction: column; gap: 12px">
        <NInput v-model:value="form.title" placeholder="书名 *" />
        <div style="display: flex; gap: 10px">
          <NInput v-model:value="form.author" placeholder="作者（盖于封面圆印）" style="flex: 1" />
          <NSelect v-model:value="form.genre" :options="GENRES.map((g) => ({ label: g, value: g }))" style="width: 120px" />
        </div>
        <div style="display: flex; gap: 10px">
          <NSelect v-model:value="form.status" :options="STATUS.map((s) => ({ label: s, value: s }))" style="width: 130px" />
          <span v-if="!editing" class="cover-color-note">封面自动搭配颜色</span>
        </div>
        <NInput v-model:value="form.intro" type="textarea" placeholder="简介" :rows="3" />
        <NCheckbox v-if="!editing" v-model:checked="form.withVolume">默认创建「第一卷」</NCheckbox>
        <div style="display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px">
          <NButton :disabled="opening" @click="showCreate = false">取消</NButton>
          <NButton v-if="editing" type="primary" :disabled="opening" @click="submitCreate()">保存</NButton>
          <template v-else>
            <NButton :disabled="opening" @click="submitCreate()">仅创建作品</NButton>
            <NButton type="primary" :disabled="opening" @click="submitCreate(true)">创建并开始写作</NButton>
          </template>
        </div>
      </div>
    </NModal>
  </div>
</template>

<style scoped>
.shelf-toolbar { display:flex; align-items:center; gap:16px; padding:24px 40px 0; flex:none; }
.shelf-toolbar h1 { margin:0 auto 0 0; font:600 22px var(--editor-font); white-space:nowrap; }
.shelf-toolbar h1 small { margin-left:8px; color:var(--text-dim); font-size:13px; }
.shelf-toolbar .shelf-search { margin:0; }
@media(max-width:850px) { .shelf-toolbar { flex-wrap:wrap; padding:24px 16px 0; gap:12px; } .shelf-toolbar h1 { width:100%; } .shelf-toolbar .shelf-search { flex:1; min-width:120px; max-width:none; } }
.cover-color-note { align-self: center; font-size: 12px; color: var(--text-dim, currentColor); }
</style>
