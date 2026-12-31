<script setup>
/* 设置工作区外壳（总稿 app.mjs:21-45 的 render/status/applyPreview 那一层）。
 *
 * 侧栏和主面板参与外壳布局，抽屉遮罩、提示与桌面窗口拖拽区单独定位。
 *
 * 界面键（分类/滚动/预览/抽屉）在本组件里另存一份 ref 作为渲染真源：
 * 跨窗口 prefs-changed 时 installAppBus 会整体 loadPrefs（含 settings:* 四个键），
 * 若不这样，另一个窗口存过一次分类就会把本窗口的页面顶走。
 *
 * 外观改动一律走 ui.applyPref：先写内存、失败留 pending/dirty，可重试。 */
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { NButton, NModal } from 'naive-ui'
import { useUiStore } from '../../../../stores/ui'
import { leaveSettings } from '../../../../services/settings-entry.js'
import { mountFlowBackdrop } from '../../../../services/latent/flow.js'
import { flowPaletteKey, resolveFlowPalette } from '../../../../services/latent/flow-palette.js'
import { EXPERIMENTAL_PAGE_KEYS, SETTINGS_PAGES, SETTINGS_PAGE_KEYS, searchSettings, visibleSettingsPages } from './settings-catalog.js'
import { SETTINGS_SAVE_ERROR, createSettingsHistory, resetAppearancePrefs } from './settings-prefs.js'
import { effectiveSettingControl, keepPendingPreferences } from './settings-target.js'
import { SETTINGS_TOAST_KEY, useSettingsToast } from './settings-toast.js'
import SettingsSidebar from './SettingsSidebar.vue'
import SettingsSearchResults from './SettingsSearchResults.vue'
import SettingsAppearance from './SettingsAppearance.vue'
import SettingsAiPage from './SettingsAiPage.vue'
import SettingsKnowledgePage from './SettingsKnowledgePage.vue'
import SettingsDataPage from './SettingsDataPage.vue'
import SettingsExperimentalPage from './SettingsExperimentalPage.vue'
import SettingsAboutPage from './SettingsAboutPage.vue'
import SettingsDialog from './SettingsDialog.vue'

const APPEARANCE_KEYS = Object.keys(resetAppearancePrefs())
const NARROW_MAX = 1100
const TARGET_MS = 2200
const SCROLL_SAVE_MS = 250

const props = defineProps({ dreamMode: String })
const emit = defineEmits(['close'])
const ui = useUiStore()
const dreamOpen = ref(!!props.dreamMode)

const { message, undoVisible, show: showToast, runUndo } = useSettingsToast()
provide(SETTINGS_TOAST_KEY, { show: showToast, message, undoVisible, runUndo })

/* ---------- 界面状态 ---------- */
const visiblePages = computed(() => visibleSettingsPages(ui.experimentalAiEnabled))
const visiblePageKeys = computed(() => visiblePages.value.map((item) => item.key))
const initialPage = SETTINGS_PAGE_KEYS.includes(ui.settingsPage) && (ui.experimentalAiEnabled || !EXPERIMENTAL_PAGE_KEYS.includes(ui.settingsPage))
  ? ui.settingsPage
  : 'appearance'
const page = ref(props.dreamMode && ui.experimentalAiEnabled ? 'ai' : initialPage)
const query = ref('')
const drawer = ref(false)
const previewOpen = ref(ui.settingsPreviewOpen === true)
const narrow = ref(typeof window !== 'undefined' ? window.innerWidth < NARROW_MAX : false)

const shell = ref(null)
const scrollEl = ref(null)

const results = computed(() => searchSettings(query.value, { experimentalEnabled: ui.experimentalAiEnabled }))
/* 预览只在外观页有意义：切页复位（抽屉/预览都是「当前屏」的状态，不该跨页延续） */
const preview = computed(() => previewOpen.value && page.value === 'appearance')
const trapActive = computed(() => drawer.value && narrow.value)
const pageMeta = computed(() => visiblePages.value.find((item) => item.key === page.value) || visiblePages.value[0] || SETTINGS_PAGES[0])
const scrollKey = computed(() => (query.value ? 'search' : page.value))
const PAGE_LABELS = { appearance: '外观', ai: '模型', knowledge: '知识库', data: '数据', experimental: '实验性', about: '关于' }
const PAGE_FOOT = {
  appearance: '改动即时生效',
  ai: '预设与密钥 · 当前设备',
  knowledge: '向量模型跟随当前预设',
  data: '作品与偏好 · 当前设备',
  experimental: '默认关闭 · 本地保留配置',
  about: '空想书典 · 幻流'
}
const breadcrumb = computed(() => (query.value ? '搜索' : PAGE_LABELS[page.value] || '关于'))
const headTitle = computed(() => (query.value ? '搜索设置' : pageMeta.value.title))
const footRight = computed(() => (query.value ? '快速定位书典偏好' : PAGE_FOOT[page.value] || '空想书典 · 幻流'))

/* ---------- 界面键写回（防抖：滚动与分类切换都是高频动作） ---------- */
let uiSaveTimer = null
function scheduleSaveUi() {
  clearTimeout(uiSaveTimer)
  uiSaveTimer = setTimeout(() => ui.saveSettingsUi(), SCROLL_SAVE_MS)
}

/* ---------- 滚动记忆 ---------- */
let scrollTimer = null
function restoreScroll() {
  const el = scrollEl.value
  if (!el) return
  const top = ui.settingsScroll?.[scrollKey.value]
  el.scrollTop = Number.isFinite(top) ? top : 0
}
function onScroll(event) {
  const el = event.target
  ui.settingsScroll[scrollKey.value] = el.scrollTop
  clearTimeout(scrollTimer)
  scrollTimer = setTimeout(() => ui.saveSettingsUi(), SCROLL_SAVE_MS)
}

/* ---------- 分类 / 检索 ---------- */
function applyPage(key) {
  clearTarget()
  page.value = key
  ui.settingsPage = key
  previewOpen.value = false
  ui.settingsPreviewOpen = false
  scheduleSaveUi()
}
function setPage(key) {
  if (!visiblePageKeys.value.includes(key)) return
  query.value = ''
  drawer.value = false
  applyPage(key)
  nextTick(restoreScroll)
}
watch(() => ui.experimentalAiEnabled, (enabled) => {
  if (props.dreamMode) {
    if (!enabled) emit('close')
    return
  }
  if (!enabled && EXPERIMENTAL_PAGE_KEYS.includes(page.value)) applyPage('experimental')
})
function setQuery(value) {
  clearTarget()
  query.value = String(value ?? '')
  previewOpen.value = false
  ui.settingsPreviewOpen = false
  nextTick(restoreScroll)
}
function clearQuery() {
  setQuery('')
  nextTick(focusSearch)
}
function focusSearch() {
  const selector = narrow.value && !drawer.value ? '[data-act="search"]' : '#settings-query'
  shell.value?.querySelector(selector)?.focus({ preventScroll: true })
}
function showResults() {
  drawer.value = false
  nextTick(() => scrollEl.value?.querySelector('.search-result, [data-act="clear-search"]')?.focus())
}

/* 限定在当前分类的可见设置行，避免把焦点放到预览副本、未选的主题或步进减号上。 */
let targetRow = null
let targetTimer
function clearTarget() {
  clearTimeout(targetTimer)
  targetRow?.classList.remove('target')
  targetRow = null
}
function focusSetting(id) {
  const key = id === 'storageLocation' ? 'changeLocation' : id
  const row = scrollEl.value?.querySelector(`[data-setting="${key}"]`)
  if (!row?.getClientRects().length) return focusSearch()
  const controls = [...row.querySelectorAll('input,select,button,textarea,a[href]')]
    .filter(el => el.getClientRects().length && !el.closest('[inert]'))
  const control = effectiveSettingControl(controls, key)
  clearTarget()
  targetRow = row
  row.classList.add('target')
  if (!control) row.tabIndex = -1
  const destination = control || row
  destination.scrollIntoView({ block: 'center', inline: 'nearest' })
  destination.focus({ preventScroll: true })
  targetTimer = setTimeout(clearTarget, TARGET_MS)
}
function locate(row) {
  if (!row?.id || !visiblePageKeys.value.includes(row.page)) return
  query.value = ''
  drawer.value = false
  applyPage(row.page)
  nextTick(() => {
    if (!query.value && page.value === row.page && !drawer.value) focusSetting(row.id)
  })
}

/* ---------- 抽屉 ---------- */
let drawerTrigger = null
function openDrawer(event) {
  drawerTrigger = event?.currentTarget || null
  drawer.value = true
  nextTick(focusSearch)
}
function closeDrawer() {
  const wasOpen = drawer.value
  drawer.value = false
  if (!wasOpen) return
  nextTick(() => {
    const target = drawerTrigger?.isConnected ? drawerTrigger : shell.value?.querySelector('.mobile-tools [data-act="open-drawer"]')
    drawerTrigger = null
    target?.focus({ preventScroll: true })
  })
}

/* ---------- 预览与恢复默认 ---------- */
function togglePreview() {
  previewOpen.value = !preview.value
  ui.settingsPreviewOpen = previewOpen.value
  scheduleSaveUi()
}

/* 恢复默认要二次确认（总稿 app.mjs:80-81）：点「恢复默认」只开弹窗，
 * 确认才 checkpoint + 写默认值——否则一次误点就把作者的字形字号全换掉。
 * 撤销窗口交给 toast：只回写本次恢复默认涉及的偏好。 */
const history = createSettingsHistory()
const resetOpen = ref(false)
function currentAppearance() {
  return Object.fromEntries(APPEARANCE_KEYS.map(key => [key, ui[key]]))
}
function resetAppearance() {
  history.checkpoint(currentAppearance())
  const defaults = resetAppearancePrefs()
  // 单本作品的图谱偏好独立于全局外观。
  defaults.loreGraphStyle.byWork = { ...ui.loreGraphStyle.byWork }
  for (const key of APPEARANCE_KEYS) ui.applyPref(key, defaults[key])
  resetOpen.value = false
  showToast('外观已恢复默认。', {
    undo: () => {
      const previous = history.undo()
      if (!previous) {
        showToast('暂无可撤销的操作。')
        return
      }
      const paletteChanged = ui.flowBackground.mode !== defaults.flowBackground.mode
        || ui.flowBackground.colors.some((color, i) => color !== defaults.flowBackground.colors[i])
      for (const key of APPEARANCE_KEYS) {
        if (key === 'flowBackground' && paletteChanged) continue
        if (key === 'loreGraphStyle') {
          if (ui.loreGraphStyle.defaultStyle === defaults.loreGraphStyle.defaultStyle)
            ui.applyPref(key, { ...ui.loreGraphStyle, defaultStyle:previous[key]?.defaultStyle })
          continue
        }
        if (previous[key] !== undefined) ui.applyPref(key, previous[key])
      }
      showToast(paletteChanged ? '已撤销其余外观改动，保留新配色。' : '已撤销上一步操作。')
    }
  })
}

/* ---------- 保存态 ---------- */
const retrying = ref(false)
const saveError = computed(() => ui.prefsSave.error || (ui.prefsSave.pending ? SETTINGS_SAVE_ERROR : ''))
async function retrySave() {
  if (retrying.value) return
  const key = Object.keys(ui.prefsDirty)[0]
  const button = shell.value?.querySelector('[data-act="retry"]')
  const returnFocus = button === document.activeElement
  retrying.value = true
  try {
    if (!await ui.retryPrefs()) return
    showToast('偏好已保存')
    await nextTick()
    if (returnFocus && (document.activeElement === button || document.activeElement === document.body)) {
      if (key && !query.value && page.value === 'appearance' && !preview.value) {
        focusSetting(key === 'theme' ? 'darkMode' : key)
      } else focusSearch()
    }
  } finally {
    retrying.value = false
  }
}
/* 按键与横幅使用同一重试入口；失败时保留横幅，避免重复弹提示。 */
async function saveNow() {
  if (saveError.value || Object.keys(ui.prefsDirty).length) return retrySave()
  await ui.saveSettingsUi()
  if (!saveError.value) showToast('偏好已保存')
}

/* ---------- 退出 ---------- */
/* 设置是全屏接管：不提供书架/正文那类模块导航，退出只走右上角 × 或 Esc。
 * 两者都交给 leaveSettings —— 它按宿主决定关面板窗口还是回主窗口原视图。 */
function exitSettings() {
  leaveSettings(ui)
}

/* ---------- 键盘 ---------- */
function dialogOpen() {
  return !!shell.value?.querySelector('dialog[open]')
}
function trapTab(event) {
  const pane = shell.value?.querySelector('.side-pane')
  const items = [...(pane?.querySelectorAll('button,input,a') || [])].filter((el) => !el.disabled && el.getClientRects().length)
  if (!items.length) return
  const first = items[0]
  const last = items[items.length - 1]
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}
function onKeydown(event) {
  if (event.isComposing || ui.statsAnalysisOpen || ui.helpOpen || event.target?.closest?.('.writing-stats-fusion')) return
  const modal = dialogOpen()
  if (!modal && event.key.startsWith('Arrow') && event.target?.matches?.('.theme-segmented-opt')) {
    const group = event.target.closest('[role="radiogroup"]')
    nextTick(() => group?.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true }))
    return
  }
  if (event.key === 'Escape' && !modal) {
    if (drawer.value) {
      event.preventDefault()
      closeDrawer()
      return
    }
    if (query.value) {
      event.preventDefault()
      clearQuery()
      return
    }
    if (preview.value) {
      event.preventDefault()
      togglePreview()
      nextTick(() => shell.value?.querySelector('[data-act="toggle-preview"]')?.focus())
      return
    }
    event.preventDefault()
    leaveSettings(ui)
    return
  }
  if ((event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === 's' && !modal) {
    event.preventDefault()
    saveNow()
    return
  }
  if (event.key === 'Tab' && trapActive.value && !modal) trapTab(event)
}

/* ---------- 窗口尺寸 ----------
 * 宽屏下分类栏常驻展开（CSS 的 side-pane 默认可见），只有窄于 NARROW_MAX 才转成抽屉。
 * 因此 drawer 只表示「窄屏下抽屉被手动打开」，宽屏必须让它保持 false：
 * 否则用户把窗口拉宽后，抽屉态会残留并把 scrim 压在内容上。 */
function onResize() {
  const nextNarrow = window.innerWidth < NARROW_MAX
  if (nextNarrow !== narrow.value) {
    narrow.value = nextNarrow
    drawer.value = false
  }
}

/* ---------- 流动背板 ----------
 * 背板原本只由 Workbench / PanelHost 挂（各自带 .st-backdrop-wrap），设置视图不在它们里面，
 * 于是这里少一层底。按同一份 DOM 与同一个引擎自挂一层：
 * 本壳不是 .workbench-shell/.panel-host，flow-shell.css 的定位/尺寸规则不命中，
 * 所以包裹层（fixed 满视口）与画布（absolute 满铺）的盒子走内联；不额外加遮罩或滤镜。
 * 层级不用调：背板 0 < .settings-shell 20 < 顶栏 60（.wb-topbar-host 自带 z-index:60）。 */
const flowCanvas = ref(null)
let flowApi = null
const motionQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null

function flowStats() {
  return flowApi && typeof flowApi.stats === 'function'
    ? flowApi.stats()
    : { backend: 'cpu', renderer: '', avgFrameMs: 0, scale: 1, pixels: [0, 0], time: 0, noise: '', shaderLog: '' }
}
function onMotionChange(event) {
  flowApi?.setReducedMotion?.(Boolean(event.matches))
}
watch(() => flowPaletteKey(ui.flowBackground), () => {
  flowApi?.setPalette?.(resolveFlowPalette(ui.flowBackground), { duration: 300 })
})
watch(() => ui.effectiveFlowSpeed, speed => flowApi?.setSpeed(speed))
function mountFlow() {
  const canvas = flowCanvas.value
  if (!canvas) return
  const width = window.innerWidth || 1280
  /* 引擎起不来不该拖垮整页（PanelHost 同款兜底）：拿不到实例就保持没有底的纯平底 */
  try {
    flowApi = mountFlowBackdrop(canvas, {
      speed: ui.effectiveFlowSpeed,
      palette: resolveFlowPalette(ui.flowBackground),
      reducedMotion: Boolean(motionQuery?.matches),
      simWidth: width < 560 ? 320 : width < 900 ? 480 : 640
    })
  } catch {
    flowApi = null
  }
  motionQuery?.addEventListener?.('change', onMotionChange)
  /* 验收脚本读这个钩子：形状与 Workbench / PanelHost 的背板钩子一致（backend 只有 gpu|cpu） */
  window.__nsSettingsBackdrop = flowStats
}
function unmountFlow() {
  motionQuery?.removeEventListener?.('change', onMotionChange)
  try { flowApi?.dispose?.() } catch { /* 已销毁 */ }
  flowApi = null
  if (window.__nsSettingsBackdrop === flowStats) delete window.__nsSettingsBackdrop
}

// installAppBus 收到事件时 loadPrefs 还未完成，过早回填会被异步读出的旧值覆盖。
let stopPrefSync

onMounted(async () => {
  if (props.dreamMode) return
  document.addEventListener('keydown', onKeydown)
  window.addEventListener('resize', onResize)
  keepPendingPreferences(ui)
  stopPrefSync = ui.$onAction(({ name, after }) => {
    if (name === 'loadPrefs') after(() => keepPendingPreferences(ui))
  })
  mountFlow()
  await nextTick()
  restoreScroll()
})
onBeforeUnmount(() => {
  if (props.dreamMode) return
  document.removeEventListener('keydown', onKeydown)
  window.removeEventListener('resize', onResize)
  stopPrefSync?.()
  clearTarget()
  clearTimeout(uiSaveTimer)
  clearTimeout(scrollTimer)
  unmountFlow()
})

watch(query, () => scheduleSaveUi())
</script>

<template>
  <!-- 从创作现场只打开模型分类，不切走宿主、不改普通设置页的分类记忆。 -->
  <template v-if="dreamMode">
    <NModal v-if="ui.experimentalAiEnabled && page === 'ai'" v-model:show="dreamOpen" preset="card"
      :title="dreamMode + ' · ' + headTitle" style="width:min(980px,94vw);max-height:90vh;overflow:auto"
      @after-leave="emit('close')">
      <div class="settings-shell" style="display:block;margin:0" :data-page="page">
        <SettingsAiPage />
      </div>
      <template #footer>
        <div style="display:flex;align-items:center;justify-content:flex-end;gap:12px;flex-wrap:wrap">
          <small>模型设置即时保存，返回后可继续编辑。</small>
          <NButton @click="dreamOpen = false">取消</NButton>
          <NButton type="primary" @click="dreamOpen = false">完成并返回{{ dreamMode }}</NButton>
        </div>
      </template>
    </NModal>
  </template>
  <section v-else class="settings-workspace" aria-label="设置">
  <!-- 设置页也坐在共享的流动底上：DOM 与 Workbench 的背板逐字同构，盒子尺寸走内联见脚本注释 -->
  <div class="st-backdrop-wrap" style="position:fixed;inset:0;z-index:0;pointer-events:none;overflow:hidden">
    <canvas ref="flowCanvas" class="st-backdrop" style="position:absolute;inset:0;display:block;width:100%;height:100%"></canvas>
    <div class="st-layer vignette"></div>
  </div>

  <div ref="shell" class="settings-shell" :data-drawer="drawer ? 'open' : null" :data-preview="preview ? 'open' : null">
    <div class="settings-window-drag" aria-hidden="true"></div>
    <SettingsSidebar
      :page="page"
      :pages="visiblePages"
      :query="query"
      :result-count="results.length"
      @update:query="setQuery"
      @change-page="setPage"
      @close="closeDrawer"
      @results="showResults"
    />

    <main class="pane main-pane" :inert="trapActive">
      <header class="page-head">
        <div class="settings-heading-copy">
          <div class="breadcrumbs">
            偏好设置
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
            {{ breadcrumb }}
          </div>
          <div class="mobile-tools">
            <button type="button" data-act="open-drawer" title="设置分类" aria-label="设置分类" :aria-expanded="drawer ? 'true' : 'false'" @click="openDrawer">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" /></svg>
            </button>
            <h1>{{ headTitle }}</h1>
            <button type="button" data-act="search" title="搜索设置" aria-label="搜索设置" @click="openDrawer">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
            </button>
          </div>
          <p v-if="query" class="sub">找到 {{ results.length }} 项与「{{ query }}」相关的设置</p>
        </div>
        <div class="head-actions">
          <template v-if="query">
            <button type="button" class="btn soft" data-act="clear-search" @click="clearQuery">清除搜索</button>
          </template>
          <template v-else-if="page === 'appearance'">
            <button type="button" class="btn mobile-preview-toggle" data-act="toggle-preview" @click="togglePreview">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h6a4 4 0 0 1 3 2 4 4 0 0 1 3-2h6v16h-6a4 4 0 0 0-3 2 4 4 0 0 0-3-2H3zM12 6v16" /></svg>
              {{ preview ? '返回调整' : '排版预览' }}
            </button>
            <button type="button" class="btn soft" data-act="reset-appearance" @click="resetOpen = true">恢复默认</button>
          </template>
          <button type="button" class="close-settings" data-act="close-settings" title="关闭设置（Esc）" aria-label="关闭设置" @click="exitSettings">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </div>
      </header>

      <div :hidden="!saveError" id="save-error" class="save-error-banner" role="alert">
        <span>{{ saveError }}</span>
        <button type="button" class="btn small" data-act="retry" :aria-disabled="retrying" @click="retrySave">
          {{ retrying ? '正在重试…' : '重试保存' }}
        </button>
      </div>

      <div ref="scrollEl" class="content-scroll" @scroll="onScroll">
        <SettingsSearchResults v-if="query" :results="results" @locate="locate" @clear="clearQuery" />
        <SettingsAppearance v-else-if="page === 'appearance'" />
        <SettingsAiPage v-else-if="page === 'ai' && ui.experimentalAiEnabled" />
        <SettingsKnowledgePage v-else-if="page === 'knowledge' && ui.experimentalAiEnabled" @go-ai="setPage('ai')" />
        <SettingsDataPage v-else-if="page === 'data'" />
        <SettingsExperimentalPage v-else-if="page === 'experimental'" @go="setPage" />
        <SettingsAboutPage v-else />
      </div>

      <footer id="page-foot" class="page-foot" :class="{ error: !!saveError }">
        <span id="foot-status">{{ saveError ? '尚未保存' : '偏好保存在当前设备' }}</span>
        <span>{{ footRight }}</span>
      </footer>

      <!-- 弹窗挂在 main.pane 内（不是 .settings-shell 的直接子元素）：既让 .settings-shell dialog 选择器命中，
           原生 dialog 在 top-layer，不占用内容区高度。 -->
      <SettingsDialog v-model:open="resetOpen" title="恢复默认外观">
        <p>恢复为思源宋体、跟随中文的西文字体和 17 px 字号，关闭默认隐藏顶栏，恢复界面切换动画、流动背景配色与速度。关系图默认使用星轨，保留单本作品的选择和布局。</p>
        <p class="dialog-note">正文内容与作品数据会保留。</p>
        <template #footer>
          <button type="button" class="btn" data-act="dialog-close" @click="resetOpen = false">取消</button>
          <button type="button" class="btn primary" data-act="reset-confirm" @click="resetAppearance">恢复默认</button>
        </template>
      </SettingsDialog>
    </main>

    <button class="scrim" type="button" tabindex="-1" aria-label="关闭设置分类" @click="closeDrawer"></button>

    <div class="toast" :hidden="!message" role="status" aria-live="polite">
      <span>{{ message }}</span>
      <button v-if="undoVisible" type="button" data-act="undo" @click="runUndo">撤销</button>
    </div>
  </div>
  </section>
</template>
