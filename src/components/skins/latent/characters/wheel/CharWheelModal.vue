<!-- 角色随机轮盘 · 幻流星仪双形态工作台：
     - drawer（首次默认）：右侧无遮罩悬浮抽屉，极简两行顶栏（轮盘下拉快切 + 无框底线模式 Tab）
       + 大留白星仪主角与宋体结果揭晓 + 底部可丝滑展开的「静默托盘」；
     - modal：居中双区画廊构图（左 ~68% 巨幅暗场星仪舞台 + 顶部轻盈轮盘横条 | 右 328px 去盒化安静单栏）；
     - 完整支持三种模式（灵感抽选 / 加入当前角色[含卷宗编辑态草稿实时同步] / 逐盘生成角色[本地拼装 + 桌面版可选 AI]）。 -->
<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import OIcon from '../../../../OIcon.vue'
import CharWheelCanvas from './CharWheelCanvas.vue'
import CharWheelEditor from './CharWheelEditor.vue'
import CharWheelPreview from './CharWheelPreview.vue'
import CharWheelRevealFx from './CharWheelRevealFx.vue'
import { useWorkStore } from '../../../../../stores/work'
import {
  DEFAULT_DRAWER_WIDTH,
  WHEEL_SIZE_MAX_DRAWER,
  WHEEL_SIZE_MAX_MODAL,
  WHEEL_SIZE_MIN_DRAWER,
  WHEEL_SIZE_MIN_MODAL,
  WHEEL_TARGET_SLOTS,
  applyDrawToCharacter,
  applyDrawToCharacterDraft,
  assembleCharacterFromDraws,
  clampDrawerWidth,
  clampWheelSize,
  computeWheelSlices,
  createBlankWheel,
  createBuiltinWheels,
  duplicateWheel,
  itemHasRevealFx,
  normalizeTargetSlot,
  parseWheelsImport,
  resolveItemFxSound,
  resolveItemGlowColor,
  serializeWheelsExport,
  targetSlotLabel,
  visibleWheelsForWork
} from '../../../../../services/character-wheel-model.js'
import { playWheelLand } from '../../../../../services/character-wheel-audio.js'
import { loadCharWheelConfig, saveCharWheelConfig } from '../../../../../services/character-wheel-store.js'
import { primaryRole } from '../../../../../services/character-tags.js'

const props = defineProps({
  open: { type: Boolean, default: false },
  initialMode: { type: String, default: '' },
  /** 桌面版由 CharactersWorkspace 注入可选 AI 适配器；DSH 插件版不传，自动隐藏 AI 入口 */
  aiAdapter: { type: Object, default: null }
})

const emit = defineEmits(['close'])

const shell = inject('charShell', null)
const work = useWorkStore()

const MODES = [
  { key: 'inspire', label: '灵感抽选', short: '灵感' },
  { key: 'inject', label: '加入当前角色', short: '注入' },
  { key: 'generate', label: '逐盘生成角色', short: '生成' }
]

const modalEl = ref(null)
const canvasRef = ref(null)
const revealFxRef = ref(null)
const wheelNavListEl = ref(null)
const importFileEl = ref(null)
const navFade = reactive({ left: false, right: false })

const loaded = ref(false)
const wheels = ref([])
const prefs = reactive({
  muted: false,
  noRepeat: false,
  autoAdvance: true,
  lastMode: 'inspire',
  lastWheelId: '',
  presentation: 'drawer', // 'drawer' | 'modal'
  drawerWidth: DEFAULT_DRAWER_WIDTH,
  drawerWheelSize: null,
  modalWheelSize: null
})

const mode = ref('inspire')
const scopeFilter = ref('all') // 'all' | 'global' | 'work'
const activeWheelId = ref('')
const editing = ref(false)
const switchDir = ref('')
let switchAnimTimer = 0

// 抽屉交互状态：轮盘下拉快切菜单 & 底部静默托盘展开态
const wheelPickerOpen = ref(false)
const trayOpen = ref(false)

// 抽屉左缘拖拽调宽状态
const drawerResizing = ref(false)
let resizeMoveHandler = null
let resizeUpHandler = null

// 拖拽排序状态（大工作台顶部轮盘横条）
const dragWheelId = ref('')
const dragOverWheelId = ref('')

// 最新单次抽中结果 & 特殊抽中演出浮层状态
const lastDraw = ref(null) // { id, wheelId, wheelName, itemId, text, color, fx, targetSlot, fieldKey, time }
const activeReveal = ref(null)
const pendingAutoAdvanceWheelId = ref('')
let revealDelayTimer = 0

// 模式①：灵感抽选历史
const history = ref([])
const selectedHistoryIds = ref([])

// 模式②：目标角色 + 临时落位覆盖 + 注入撤销栈
const injectCharId = ref('')
const injectSlotOverride = ref('') // '' 表示跟随当前轮盘默认配置
const injectFieldKeyOverride = ref('')
const injectLogs = ref([]) // { id, charId, charName, text, targetLabel, undoPatch, viaDraft, undone }

// 模式③：逐盘抽选队列、结果收集盘、锁定态与生成预览
const queueIds = ref([])
const collected = reactive({}) // { [wheelId]: { wheelId, wheelName, itemId, text, targetSlot, fieldKey, locked } }
const chainSpinning = ref(false)
let chainCancel = false
const previewOpen = ref(false)
const previewDraft = ref(null)
const previewSourceLabel = ref('本地要素拼装')
const aiBusy = ref(false)
const aiStatusText = ref('')
const aiError = ref('')
let aiAbort = null

// JSON 菜单开关
const ioMenuOpen = ref(false)

const isDrawer = computed(() => prefs.presentation !== 'modal')
const drawerStyle = computed(() =>
  isDrawer.value ? { '--cw-drawer-w': `${clampDrawerWidth(prefs.drawerWidth)}px` } : null
)
const currentWheelSize = computed(() => (isDrawer.value ? prefs.drawerWheelSize : prefs.modalWheelSize))
const wheelMinSize = computed(() => (isDrawer.value ? WHEEL_SIZE_MIN_DRAWER : WHEEL_SIZE_MIN_MODAL))
const wheelMaxSize = computed(() => (isDrawer.value ? WHEEL_SIZE_MAX_DRAWER : WHEEL_SIZE_MAX_MODAL))

const currentWorkId = computed(() => work.work?.id || null)
const currentWorkTitle = computed(() => work.work?.title || '未命名作品')

const visibleWheels = computed(() => visibleWheelsForWork(wheels.value, currentWorkId.value, scopeFilter.value))
const activeWheel = computed(() => {
  const list = visibleWheels.value
  return list.find((w) => w.id === activeWheelId.value) || list[0] || null
})
const activeWheelIndex = computed(() => {
  if (!activeWheel.value) return -1
  return visibleWheels.value.findIndex((w) => w.id === activeWheel.value.id)
})
const activeSlices = computed(() => {
  if (!activeWheel.value) return []
  return computeWheelSlices(activeWheel.value.items, { excludeDisabled: prefs.noRepeat })
})
const activeDisabledCount = computed(() => (activeWheel.value?.items || []).filter((it) => it.disabled).length)
const isSpinning = computed(() => !!canvasRef.value?.spinning || chainSpinning.value)

const injectTargetChar = computed(() => {
  const list = work.liveCharacters
  return list.find((c) => c.id === injectCharId.value) || work.activeCharacter || list[0] || null
})

const injectTargetIsEditing = computed(() => {
  const target = injectTargetChar.value
  if (!target) return false
  return Boolean(shell?.getDraftBridge?.()?.isEditingChar?.(target.id))
})

const effectiveInjectSlot = computed(() => {
  if (injectSlotOverride.value) return normalizeTargetSlot(injectSlotOverride.value)
  return normalizeTargetSlot(activeWheel.value?.targetSlot)
})

const effectiveInjectFieldKey = computed(() => {
  if (effectiveInjectSlot.value !== 'fields') return ''
  if (injectSlotOverride.value === 'fields' && injectFieldKeyOverride.value.trim()) {
    return injectFieldKeyOverride.value.trim()
  }
  return String(activeWheel.value?.fieldKey || '').trim() || String(activeWheel.value?.name || '').trim() || '设定'
})

const effectiveInjectLabel = computed(() => {
  if (effectiveInjectSlot.value === 'fields') return `字段 · ${effectiveInjectFieldKey.value}`
  return WHEEL_TARGET_SLOTS.find((s) => s.key === effectiveInjectSlot.value)?.label || '自定义字段'
})

const queuedWheels = computed(() => {
  const idSet = new Set(queueIds.value)
  return visibleWheels.value.filter((w) => idSet.has(w.id))
})

const collectedList = computed(() =>
  queuedWheels.value
    .map((w) => {
      const entry = collected[w.id]
      return entry && String(entry.text || '').trim() ? entry : null
    })
    .filter(Boolean)
)

const activeUndoCount = computed(() => injectLogs.value.filter((l) => !l.undone).length)

const aiAvailable = computed(() => {
  try {
    return Boolean(props.aiAdapter?.canUse?.())
  } catch {
    return false
  }
})

let saveTimer = 0
function schedulePersist() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    void saveCharWheelConfig({
      version: 1,
      wheels: wheels.value,
      prefs: {
        ...prefs,
        lastMode: mode.value,
        lastWheelId: activeWheelId.value,
        presentation: isDrawer.value ? 'drawer' : 'modal',
        drawerWidth: clampDrawerWidth(prefs.drawerWidth),
        drawerWheelSize: clampWheelSize(prefs.drawerWheelSize, 'drawer'),
        modalWheelSize: clampWheelSize(prefs.modalWheelSize, 'modal')
      }
    })
  }, 160)
}

async function flushPersist() {
  clearTimeout(saveTimer)
  if (!loaded.value) return
  await saveCharWheelConfig({
    version: 1,
    wheels: wheels.value,
    prefs: {
      ...prefs,
      lastMode: mode.value,
      lastWheelId: activeWheelId.value,
      presentation: isDrawer.value ? 'drawer' : 'modal',
      drawerWidth: clampDrawerWidth(prefs.drawerWidth)
    }
  })
}

async function hydrate() {
  const cfg = await loadCharWheelConfig()
  wheels.value = cfg.wheels
  Object.assign(prefs, cfg.prefs)
  mode.value = props.initialMode && MODES.some((m) => m.key === props.initialMode)
    ? props.initialMode
    : cfg.prefs.lastMode || 'inspire'

  const vis = visibleWheelsForWork(wheels.value, currentWorkId.value, 'all')
  activeWheelId.value = vis.some((w) => w.id === cfg.prefs.lastWheelId)
    ? cfg.prefs.lastWheelId
    : (vis[0]?.id || '')

  if (!queueIds.value.length) {
    queueIds.value = vis.map((w) => w.id)
  } else {
    const validIds = new Set(vis.map((w) => w.id))
    queueIds.value = queueIds.value.filter((id) => validIds.has(id))
    if (!queueIds.value.length) queueIds.value = vis.map((w) => w.id)
  }

  injectCharId.value = work.selCharacterId || work.liveCharacters[0]?.id || ''
  loaded.value = true
}

watch(
  () => props.open,
  async (isOpen) => {
    if (isOpen) {
      ioMenuOpen.value = false
      wheelPickerOpen.value = false
      trayOpen.value = false
      editing.value = false
      previewOpen.value = false
      clearTimeout(revealDelayTimer)
      activeReveal.value = null
      pendingAutoAdvanceWheelId.value = ''
      aiError.value = ''
      await hydrate()
      await nextTick()
      scrollActiveNavIntoView(false)
      modalEl.value?.focus?.({ preventScroll: true })
    } else {
      chainCancel = true
      clearTimeout(revealDelayTimer)
      activeReveal.value = null
      pendingAutoAdvanceWheelId.value = ''
      aiAbort?.abort?.()
      stopDrawerResize()
      void flushPersist()
    }
  }
)

watch(
  () => work.selCharacterId,
  (id) => {
    if (id) injectCharId.value = id
  }
)

watch(activeWheel, (w) => {
  if (!w) return
  if (activeWheelId.value !== w.id) activeWheelId.value = w.id
  injectSlotOverride.value = ''
  injectFieldKeyOverride.value = ''
  nextTick(() => scrollActiveNavIntoView(true))
})

watch(
  () => [visibleWheels.value.length, editing.value, isDrawer.value],
  () => {
    nextTick(() => scrollActiveNavIntoView(false))
  }
)

function updateNavFade() {
  const list = wheelNavListEl.value
  if (!list) {
    navFade.left = false
    navFade.right = false
    return
  }
  navFade.left = list.scrollLeft > 4
  navFade.right = list.scrollLeft + list.clientWidth < list.scrollWidth - 4
}

function scrollActiveNavIntoView(smooth = true) {
  const list = wheelNavListEl.value
  if (!list || isDrawer.value) return
  const activeEl = list.querySelector('.cw-wheel-nav-item.on')
  if (activeEl) {
    const listRect = list.getBoundingClientRect()
    const itemRect = activeEl.getBoundingClientRect()
    const delta = (itemRect.left + itemRect.width / 2) - (listRect.left + listRect.width / 2)
    const targetLeft = Math.max(0, Math.min(list.scrollWidth - list.clientWidth, list.scrollLeft + delta))
    if (typeof list.scrollTo === 'function') {
      list.scrollTo({ left: targetLeft, behavior: smooth ? 'smooth' : 'auto' })
    } else {
      list.scrollLeft = targetLeft
    }
  }
  updateNavFade()
}

function onWheelNavScroll(e) {
  const list = wheelNavListEl.value
  if (!list) return
  const raw = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
  if (!raw) return
  const step = e.deltaMode === 1 ? raw * 28 : raw
  list.scrollLeft = Math.max(0, Math.min(list.scrollWidth - list.clientWidth, list.scrollLeft + step))
  updateNavFade()
}

function togglePresentation() {
  wheelPickerOpen.value = false
  trayOpen.value = false
  prefs.presentation = isDrawer.value ? 'modal' : 'drawer'
  schedulePersist()
  nextTick(() => modalEl.value?.focus?.({ preventScroll: true }))
}

/* ---------- 抽屉左缘拖拽调宽 ---------- */
function stopDrawerResize() {
  if (resizeMoveHandler) {
    window.removeEventListener('pointermove', resizeMoveHandler)
    resizeMoveHandler = null
  }
  if (resizeUpHandler) {
    window.removeEventListener('pointerup', resizeUpHandler)
    window.removeEventListener('pointercancel', resizeUpHandler)
    resizeUpHandler = null
  }
  if (drawerResizing.value) {
    drawerResizing.value = false
    document.body.style.userSelect = ''
  }
}

function startDrawerResize(e) {
  if (!isDrawer.value) return
  e.preventDefault()
  const startX = e.clientX
  const startW = clampDrawerWidth(prefs.drawerWidth)
  drawerResizing.value = true
  document.body.style.userSelect = 'none'

  resizeMoveHandler = (ev) => {
    const delta = startX - ev.clientX
    prefs.drawerWidth = clampDrawerWidth(startW + delta)
  }
  resizeUpHandler = () => {
    stopDrawerResize()
    schedulePersist()
  }
  window.addEventListener('pointermove', resizeMoveHandler)
  window.addEventListener('pointerup', resizeUpHandler)
  window.addEventListener('pointercancel', resizeUpHandler)
}

function resetDrawerWidth() {
  prefs.drawerWidth = DEFAULT_DRAWER_WIDTH
  schedulePersist()
}

/* ---------- 轮盘圆形外缘拖拽缩放（抽屉态拉大时自动同步撑宽抽屉） ---------- */
function onWheelResize(nextSize) {
  if (isDrawer.value) {
    const clamped = clampWheelSize(nextSize, 'drawer')
    prefs.drawerWheelSize = clamped
    // 轮盘拉大超过抽屉净宽时自动撑宽抽屉（为两侧切换箭头留出 100px 呼吸空间）
    if (clamped && clamped + 100 > prefs.drawerWidth) {
      prefs.drawerWidth = clampDrawerWidth(clamped + 100)
    }
  } else {
    prefs.modalWheelSize = clampWheelSize(nextSize, 'modal')
  }
}

function onWheelResizeEnd() {
  void flushPersist()
}

function onWheelSizeReset() {
  if (isDrawer.value) prefs.drawerWheelSize = null
  else prefs.modalWheelSize = null
  void flushPersist()
  window.$msg?.success('已复位默认轮盘大小')
}

function selectMode(nextMode) {
  if (chainSpinning.value) return
  mode.value = nextMode
  previewOpen.value = false
  if (nextMode === 'generate' && !queueIds.value.length) {
    queueIds.value = visibleWheels.value.map((w) => w.id)
  }
  schedulePersist()
}

function selectWheel(id, direction = '') {
  wheelPickerOpen.value = false
  if (!id || id === activeWheelId.value || chainSpinning.value) return
  if (direction) {
    switchDir.value = direction
    clearTimeout(switchAnimTimer)
    switchAnimTimer = setTimeout(() => { switchDir.value = '' }, 220)
  }
  clearTimeout(revealDelayTimer)
  activeWheelId.value = id
  editing.value = false
  schedulePersist()
}

function stepWheel(delta) {
  const list = visibleWheels.value
  if (list.length <= 1 || isSpinning.value) return
  const idx = activeWheelIndex.value
  const nextIdx = (idx + delta + list.length) % list.length
  selectWheel(list[nextIdx].id, delta > 0 ? 'next' : 'prev')
}

let wheelSwitchLock = 0
function onStageWheelScroll(e) {
  if (isDrawer.value || editing.value || previewOpen.value || isSpinning.value) return
  if (Math.abs(e.deltaY) < 18) return
  const nowTs = Date.now()
  if (nowTs - wheelSwitchLock < 240) return
  wheelSwitchLock = nowTs
  stepWheel(e.deltaY > 0 ? 1 : -1)
}

/* ---------- 轮盘增删改与排序 ---------- */
function createWheel() {
  wheelPickerOpen.value = false
  trayOpen.value = false
  const next = createBlankWheel({
    name: `自定义轮盘 ${wheels.value.length + 1}`,
    scope: scopeFilter.value === 'work' && currentWorkId.value ? 'work' : 'global',
    workId: scopeFilter.value === 'work' ? currentWorkId.value : null,
    targetSlot: 'fields'
  })
  wheels.value = [...wheels.value, next]
  activeWheelId.value = next.id
  queueIds.value = [...queueIds.value, next.id]
  editing.value = true
  schedulePersist()
}

function openEditor() {
  if (!activeWheel.value || isSpinning.value) return
  openEditorFor(activeWheel.value.id)
}

function openEditorFor(wheelId) {
  if (!wheelId || isSpinning.value) return
  activeWheelId.value = wheelId
  wheelPickerOpen.value = false
  trayOpen.value = false
  previewOpen.value = false
  editing.value = true
  schedulePersist()
}

function patchActiveWheel(patch) {
  const id = activeWheel.value?.id
  if (!id || !patch) return
  let updated = null
  wheels.value = wheels.value.map((w) => {
    if (w.id !== id) return w
    updated = { ...w, ...patch }
    return updated
  })
  if (updated && collected[id]) {
    collected[id].wheelName = updated.name
    collected[id].targetSlot = updated.targetSlot
    collected[id].fieldKey = updated.fieldKey
  }
  schedulePersist()
}

function onDuplicateActiveWheel() {
  if (!activeWheel.value) return
  const copy = duplicateWheel(activeWheel.value, currentWorkId.value)
  const idx = wheels.value.findIndex((w) => w.id === activeWheel.value.id)
  const next = [...wheels.value]
  next.splice(idx + 1, 0, copy)
  wheels.value = next
  activeWheelId.value = copy.id
  queueIds.value = [...queueIds.value, copy.id]
  schedulePersist()
  window.$msg?.success(`已复制轮盘「${copy.name}」`)
}

function onDeleteActiveWheel() {
  if (!activeWheel.value || wheels.value.length <= 1) return
  const doomed = activeWheel.value
  wheels.value = wheels.value.filter((w) => w.id !== doomed.id)
  queueIds.value = queueIds.value.filter((id) => id !== doomed.id)
  delete collected[doomed.id]
  editing.value = false
  const vis = visibleWheelsForWork(wheels.value, currentWorkId.value, scopeFilter.value)
  activeWheelId.value = vis[0]?.id || ''
  schedulePersist()
  window.$msg?.success(`已删除轮盘「${doomed.name}」`)
}

function resetDisabledItems(wheelId = activeWheel.value?.id) {
  if (!wheelId) return
  wheels.value = wheels.value.map((w) =>
    w.id === wheelId
      ? { ...w, items: w.items.map((it) => ({ ...it, disabled: false })) }
      : w
  )
  schedulePersist()
  window.$msg?.success('已复原本轮盘全部排除词条')
}

function restoreBuiltinPresets() {
  ioMenuOpen.value = false
  const builtins = createBuiltinWheels()
  const byKey = new Map(builtins.map((b) => [b.builtinKey, b]))
  const customOnly = wheels.value.filter((w) => !w.builtinKey || !byKey.has(w.builtinKey))
  wheels.value = [...builtins, ...customOnly]
  scopeFilter.value = 'all'
  activeWheelId.value = builtins[0].id
  queueIds.value = builtins.map((b) => b.id)
  editing.value = false
  schedulePersist()
  window.$msg?.success('已恢复 6 套内置默认轮盘（自定义轮盘已保留）')
}

// 顶部轮盘横条拖拽排序
function onDragStart(id, e) {
  dragWheelId.value = id
  e.dataTransfer?.setData('text/plain', id)
}
function onDragOver(id, e) {
  if (!dragWheelId.value || dragWheelId.value === id) return
  e.preventDefault()
  dragOverWheelId.value = id
}
function onDrop(targetId) {
  const fromId = dragWheelId.value
  dragWheelId.value = ''
  dragOverWheelId.value = ''
  if (!fromId || fromId === targetId) return
  const list = [...wheels.value]
  const fromIdx = list.findIndex((w) => w.id === fromId)
  const toIdx = list.findIndex((w) => w.id === targetId)
  if (fromIdx === -1 || toIdx === -1) return
  const [moved] = list.splice(fromIdx, 1)
  list.splice(toIdx, 0, moved)
  wheels.value = list
  schedulePersist()
}
function onDragEnd() {
  dragWheelId.value = ''
  dragOverWheelId.value = ''
}

/* ---------- 抽取事件处理 ---------- */
function triggerSpin() {
  if (editing.value) editing.value = false
  if (previewOpen.value) previewOpen.value = false
  if (trayOpen.value) trayOpen.value = false
  void canvasRef.value?.spin()
}

function handleSpinStart() {
  if (trayOpen.value) trayOpen.value = false
  wheelPickerOpen.value = false
  clearTimeout(revealDelayTimer)
  activeReveal.value = null
  pendingAutoAdvanceWheelId.value = ''
}

function closeActiveReveal() {
  clearTimeout(revealDelayTimer)
  activeReveal.value = null
  const nextId = pendingAutoAdvanceWheelId.value
  pendingAutoAdvanceWheelId.value = ''
  if (nextId && props.open && mode.value === 'generate' && !chainSpinning.value && !editing.value) {
    setTimeout(() => {
      if (props.open && mode.value === 'generate' && !chainSpinning.value && !editing.value) {
        selectWheel(nextId, 'next')
      }
    }, 260)
  }
}

function onPreviewItemFx({ item, wheel }) {
  if (!item) return
  clearTimeout(revealDelayTimer)
  if (!prefs.muted) {
    playWheelLand(resolveItemFxSound(item.fx))
  }
  activeReveal.value = {
    id: `prev_${Date.now().toString(36)}`,
    wheelId: wheel?.id || activeWheel.value?.id || '',
    wheelName: wheel?.name || activeWheel.value?.name || '预览轮盘',
    itemId: item.id,
    text: String(item.text || '').trim() || '示例稀有词条',
    color: item.color,
    fx: item.fx ? { ...item.fx } : null,
    isPreview: true
  }
}

function handleSpinEnd({ item }) {
  const wheel = activeWheel.value
  if (!wheel || !item) return

  const drawRecord = {
    id: `dr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    wheelId: wheel.id,
    wheelName: wheel.name,
    itemId: item.id,
    text: item.text,
    color: item.color,
    fx: item.fx ? { ...item.fx } : null,
    targetSlot: wheel.targetSlot,
    fieldKey: wheel.fieldKey,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  }
  lastDraw.value = drawRecord

  const willShowReveal = !chainSpinning.value && itemHasRevealFx(item)
  if (willShowReveal) {
    // 保留 240ms 呼吸定格：让 12 点钟菱针与中奖扇区的落定弧光先亮起再丝滑切入特效演出
    clearTimeout(revealDelayTimer)
    revealDelayTimer = setTimeout(() => {
      if (props.open && !chainSpinning.value && lastDraw.value?.id === drawRecord.id) {
        activeReveal.value = { ...drawRecord, isPreview: false }
      }
    }, 240)
  }

  if (prefs.noRepeat) {
    wheels.value = wheels.value.map((w) =>
      w.id === wheel.id
        ? { ...w, items: w.items.map((it) => (it.id === item.id ? { ...it, disabled: true } : it)) }
        : w
    )
    schedulePersist()
  }

  history.value = [drawRecord, ...history.value].slice(0, 60)

  if (mode.value === 'generate') {
    if (!queueIds.value.includes(wheel.id)) {
      queueIds.value = [...queueIds.value, wheel.id]
    }
    collected[wheel.id] = {
      wheelId: wheel.id,
      wheelName: wheel.name,
      itemId: item.id,
      text: item.text,
      targetSlot: wheel.targetSlot,
      fieldKey: wheel.fieldKey,
      locked: Boolean(collected[wheel.id]?.locked)
    }

    if (!chainSpinning.value && prefs.autoAdvance) {
      const q = queuedWheels.value
      const curPos = q.findIndex((w) => w.id === wheel.id)
      const nextUnspun = q
        .slice(curPos + 1)
        .concat(q.slice(0, Math.max(0, curPos)))
        .find((w) => !collected[w.id]?.text)
      if (nextUnspun) {
        if (willShowReveal) {
          pendingAutoAdvanceWheelId.value = nextUnspun.id
        } else {
          setTimeout(() => {
            if (props.open && mode.value === 'generate' && !chainSpinning.value && !editing.value) {
              selectWheel(nextUnspun.id, 'next')
            }
          }, 720)
        }
      }
    }
  }
}

/* ---------- 模式①：复制与转存灵感卡片 ---------- */
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(String(text || ''))
    window.$msg?.success('已复制到剪贴板')
  } catch {
    window.$msg?.warning('无法访问剪贴板')
  }
}

function saveSingleToSnippet(record) {
  if (!record || !work.work?.id) return
  const content = `【角色轮盘 · ${record.wheelName}】${record.text}`
  work.addSnippet(content, { switchTab: false, tags: ['角色轮盘', record.wheelName] })
  window.$msg?.success('已存入当前作品的灵感卡片')
}

function toggleHistorySelect(id) {
  if (selectedHistoryIds.value.includes(id)) {
    selectedHistoryIds.value = selectedHistoryIds.value.filter((x) => x !== id)
  } else {
    selectedHistoryIds.value = [...selectedHistoryIds.value, id]
  }
}

function saveSelectedHistoryToSnippet() {
  if (!work.work?.id) return
  const picked = history.value.filter((h) => selectedHistoryIds.value.includes(h.id))
  if (!picked.length) return
  const lines = picked.map((h) => `· ${h.wheelName}：${h.text}`)
  const content = `【角色轮盘灵感组合】\n${lines.join('\n')}`
  work.addSnippet(content, { switchTab: false, tags: ['角色轮盘'] })
  selectedHistoryIds.value = []
  window.$msg?.success(`已合并 ${picked.length} 条抽选记录存入灵感卡片`)
}

/* ---------- 模式②：一键加入当前选中角色（编辑态自动同步草稿） & 撤销 ---------- */
function injectDrawToCharacter(draw = lastDraw.value) {
  const target = injectTargetChar.value
  if (!target) {
    window.$msg?.warning('请先新建或选择一个人物')
    return
  }
  if (!draw || !draw.text) {
    window.$msg?.warning('请先转动轮盘抽取一个要素')
    return
  }

  const drawSpec = {
    wheelName: draw.wheelName,
    text: draw.text,
    targetSlot: effectiveInjectSlot.value,
    fieldKey: effectiveInjectFieldKey.value
  }

  const bridge = shell?.getDraftBridge?.()
  const viaDraft = Boolean(bridge?.isEditingChar?.(target.id))
  const res = viaDraft
    ? applyDrawToCharacterDraft(bridge.getDraftSnapshot(), drawSpec)
    : applyDrawToCharacter(target, drawSpec)

  if (!res.changed) {
    window.$msg?.info(`「${target.name || '未命名'}」的${res.targetLabel}中已包含该项`)
    return
  }

  if (viaDraft) {
    bridge.applyDraftPatch(res.patch)
  } else {
    work.updateCharacter(target.id, res.patch)
  }

  injectLogs.value = [
    {
      id: `inj_${Date.now().toString(36)}`,
      charId: target.id,
      charName: target.name || '未命名',
      text: draw.text,
      targetLabel: res.targetLabel,
      undoPatch: res.undoPatch,
      viaDraft,
      undone: false
    },
    ...injectLogs.value
  ].slice(0, 20)

  window.$msg?.success(
    viaDraft
      ? `已同步至「${target.name || '未命名'}」编辑表单的${res.targetLabel}`
      : `已加入「${target.name || '未命名'}」的${res.targetLabel}`
  )
}

function undoInject(log) {
  if (!log || log.undone) return
  const bridge = shell?.getDraftBridge?.()
  if (bridge?.isEditingChar?.(log.charId)) {
    bridge.applyDraftPatch(log.undoPatch)
  } else {
    work.updateCharacter(log.charId, log.undoPatch)
  }
  log.undone = true
  window.$msg?.success(`已撤销写入「${log.charName}」的${log.targetLabel}`)
}

/* ---------- 模式③：队列、一键按序连抽、锁定重抽、本地/AI 成卡 ---------- */
function toggleQueueWheel(wheelId) {
  if (queueIds.value.includes(wheelId)) {
    queueIds.value = queueIds.value.filter((id) => id !== wheelId)
  } else {
    queueIds.value = [...queueIds.value, wheelId]
  }
}

function toggleLock(wheelId) {
  if (!collected[wheelId]) return
  collected[wheelId].locked = !collected[wheelId].locked
}

function clearCollectedEntry(wheelId) {
  delete collected[wheelId]
}

function clearAllCollected() {
  for (const key of Object.keys(collected)) {
    if (!collected[key]?.locked) delete collected[key]
  }
}

async function rerollSingleWheel(wheelId) {
  if (isSpinning.value) return
  trayOpen.value = false
  selectWheel(wheelId, 'next')
  await nextTick()
  await canvasRef.value?.spin({ durationMs: 1800 })
}

async function spinAllQueued() {
  if (chainSpinning.value) {
    chainCancel = true
    canvasRef.value?.quickFinish?.()
    return
  }
  const targets = queuedWheels.value.filter((w) => {
    const entry = collected[w.id]
    if (entry?.locked && entry?.text) return false
    return computeWheelSlices(w.items, { excludeDisabled: prefs.noRepeat }).length > 0
  })
  if (!targets.length) {
    window.$msg?.info('队列中所有轮盘已锁定或暂无可用词条')
    return
  }

  editing.value = false
  previewOpen.value = false
  trayOpen.value = false
  chainSpinning.value = true
  chainCancel = false
  try {
    for (const w of targets) {
      if (chainCancel || !props.open) break
      activeWheelId.value = w.id
      await nextTick()
      const res = await canvasRef.value?.spin({ durationMs: 1150 })
      if (!res || chainCancel || !props.open) break
      await new Promise((r) => setTimeout(r, 240))
    }
  } finally {
    chainSpinning.value = false
    chainCancel = false
  }
}

function openLocalPreview() {
  if (!collectedList.value.length) {
    window.$msg?.warning('请先至少抽取一个轮盘要素')
    return
  }
  trayOpen.value = false
  aiError.value = ''
  previewSourceLabel.value = '本地要素拼装'
  previewDraft.value = assembleCharacterFromDraws(collectedList.value)
  previewOpen.value = true
}

async function runAiFusion() {
  if (!aiAvailable.value) {
    window.$msg?.warning('请先在桌面版设置中配置 AI 模型')
    return
  }
  if (!collectedList.value.length) {
    window.$msg?.warning('请先至少抽取一个轮盘要素')
    return
  }
  if (!previewDraft.value) {
    previewDraft.value = assembleCharacterFromDraws(collectedList.value)
  }
  trayOpen.value = false
  previewOpen.value = true
  aiBusy.value = true
  aiError.value = ''
  aiStatusText.value = '正在连接模型并融合抽选要素…'
  aiAbort?.abort?.()
  aiAbort = new AbortController()

  try {
    let chars = 0
    const res = await props.aiAdapter.generate({
      work,
      draws: collectedList.value,
      signal: aiAbort.signal,
      onDelta: (delta) => {
        chars += String(delta || '').length
        aiStatusText.value = `正在生成完整人物档案（已接收 ${chars} 字）…`
      }
    })
    previewDraft.value = res.draft
    previewSourceLabel.value = res.model ? `AI 融合塑形 · ${res.model}` : 'AI 融合塑形'
    window.$msg?.success('AI 人物档案已生成，可微调后确认入库')
  } catch (e) {
    if (e?.name === 'AbortError') {
      aiError.value = '已中止 AI 生成，可继续编辑下方本地拼装结果'
    } else {
      aiError.value = e?.message || 'AI 融合生成失败，已保留本地拼装结果'
    }
  } finally {
    aiBusy.value = false
    aiStatusText.value = ''
    aiAbort = null
  }
}

function cancelAiFusion() {
  aiAbort?.abort?.()
}

function confirmCreateCharacter(finalDraft) {
  if (!work.work?.id) {
    window.$msg?.warning('当前未打开作品，无法创建人物')
    return
  }
  const row = work.createCharacterFromDraft(finalDraft)
  previewOpen.value = false
  window.$msg?.success(`已创建人物「${row.name || '未命名'}」`)
  emit('close')
}

/* ---------- JSON 导入与导出 ---------- */
function exportWheelsJson(onlyActive = false) {
  ioMenuOpen.value = false
  const list = onlyActive && activeWheel.value ? [activeWheel.value] : wheels.value
  const json = serializeWheelsExport(list)
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = onlyActive && activeWheel.value
    ? `角色轮盘-${activeWheel.value.name}.json`
    : '角色随机轮盘库.json'
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  window.$msg?.success(`已导出 ${list.length} 个轮盘配置`)
}

function triggerImportJson() {
  ioMenuOpen.value = false
  importFileEl.value?.click?.()
}

async function onImportFileChange(e) {
  const file = e.target?.files?.[0]
  if (e.target) e.target.value = ''
  if (!file) return
  try {
    const text = await file.text()
    const imported = parseWheelsImport(text, { defaultWorkId: currentWorkId.value })
    wheels.value = [...wheels.value, ...imported]
    activeWheelId.value = imported[0].id
    queueIds.value = [...queueIds.value, ...imported.map((w) => w.id)]
    schedulePersist()
    window.$msg?.success(`成功导入 ${imported.length} 个轮盘`)
  } catch (err) {
    window.$msg?.error(err?.message || '导入轮盘失败')
  }
}

/* ---------- 键盘快捷键（抽屉态严格做焦点隔离，绝不抢占左侧卷宗编辑框） ---------- */
function onKeydown(e) {
  if (!props.open) return
  if (e.isComposing || e.defaultPrevented) return
  const target = e.target
  const tag = (target?.tagName || '').toLowerCase()
  const inInput = tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable
  const focusInModal = Boolean(modalEl.value && modalEl.value.contains(target))

  if (activeReveal.value && (e.key === 'Escape' || (!inInput && (e.code === 'Space' || e.key === 'Enter')))) {
    if (revealFxRef.value?.handleKey?.(e.key, e.code)) {
      e.preventDefault()
      return
    }
  }

  if (e.key === 'Escape') {
    if (isDrawer.value && !focusInModal) return
    e.preventDefault()
    if (wheelPickerOpen.value) { wheelPickerOpen.value = false; return }
    if (ioMenuOpen.value) { ioMenuOpen.value = false; return }
    if (trayOpen.value) { trayOpen.value = false; return }
    if (editing.value) { editing.value = false; return }
    if (previewOpen.value && !aiBusy.value) { previewOpen.value = false; return }
    emit('close')
    return
  }

  if (inInput || editing.value || previewOpen.value) return
  if (isDrawer.value && !focusInModal) return

  if (e.code === 'Space') {
    e.preventDefault()
    triggerSpin()
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault()
    stepWheel(-1)
  } else if (e.key === 'ArrowRight') {
    e.preventDefault()
    stepWheel(1)
  }
}

function onDocClick(e) {
  if (ioMenuOpen.value && !e.target?.closest?.('.cw-io-wrap')) {
    ioMenuOpen.value = false
  }
  if (wheelPickerOpen.value && !e.target?.closest?.('.cw-picker-wrap')) {
    wheelPickerOpen.value = false
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  document.addEventListener('click', onDocClick)
})
onBeforeUnmount(() => {
  clearTimeout(saveTimer)
  clearTimeout(switchAnimTimer)
  clearTimeout(revealDelayTimer)
  stopDrawerResize()
  aiAbort?.abort?.()
  window.removeEventListener('keydown', onKeydown)
  document.removeEventListener('click', onDocClick)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="cw-host"
      :class="isDrawer ? 'is-drawer' : 'is-modal'"
      @mousedown.self="!isDrawer && emit('close')"
    >
      <section
        ref="modalEl"
        class="cw-modal"
        :class="{ 'is-drawer': isDrawer, resizing: drawerResizing, 'tray-open': isDrawer && trayOpen }"
        :style="drawerStyle"
        role="dialog"
        :aria-modal="isDrawer ? 'false' : 'true'"
        aria-label="角色随机轮盘工作台"
        tabindex="-1"
      >
        <!-- 抽屉态左缘拖拽调宽手柄 -->
        <div
          v-if="isDrawer"
          class="cw-drawer-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="拖拽调节轮盘抽屉宽度，双击复位"
          title="拖拽调节宽度，双击复位"
          @pointerdown="startDrawerResize"
          @dblclick="resetDrawerWidth"
        ></div>

        <!-- ==================== 极简顶栏 ==================== -->
        <header class="cw-topbar">
          <!-- 抽屉态左上：直接是可展开的轮盘下拉快切器 -->
          <div v-if="isDrawer" class="cw-picker-wrap">
            <button
              type="button"
              class="cw-picker-trigger"
              data-act="wheel-picker"
              :aria-expanded="wheelPickerOpen"
              title="切换或新建轮盘"
              @click.stop="wheelPickerOpen = !wheelPickerOpen"
            >
              <span class="cw-picker-name">{{ activeWheel?.name || '角色轮盘' }}</span>
              <OIcon name="caret-down" :size="13" />
            </button>

            <div v-if="wheelPickerOpen" class="cw-picker-pop" role="listbox" aria-label="切换轮盘">
              <div class="cw-picker-head">
                <div class="cw-scope-links" role="group" aria-label="按范围筛选">
                  <button type="button" :class="{ on: scopeFilter === 'all' }" @click="scopeFilter = 'all'">全部</button>
                  <button type="button" :class="{ on: scopeFilter === 'global' }" @click="scopeFilter = 'global'">全局</button>
                  <button type="button" :class="{ on: scopeFilter === 'work' }" @click="scopeFilter = 'work'">本书</button>
                </div>
                <button type="button" class="cw-link-btn" data-act="create-wheel" @click="createWheel">+ 新建</button>
              </div>
              <div class="cw-picker-list">
                <div
                  v-for="w in visibleWheels"
                  :key="w.id"
                  class="cw-picker-row"
                  :class="{ on: activeWheel?.id === w.id }"
                  role="option"
                  :aria-selected="activeWheel?.id === w.id"
                  @click="selectWheel(w.id, 'next')"
                >
                  <input
                    v-if="mode === 'generate'"
                    type="checkbox"
                    :checked="queueIds.includes(w.id)"
                    title="勾选参与逐盘抽选"
                    @click.stop
                    @change="toggleQueueWheel(w.id)"
                  />
                  <div class="cw-picker-row-copy">
                    <strong>{{ w.name }}<em v-if="w.scope === 'work'">本书</em></strong>
                    <small>{{ targetSlotLabel(w) }} · {{ w.items.length }} 项</small>
                  </div>
                  <i v-if="mode === 'generate' && collected[w.id]?.text" class="cw-dot-live" aria-hidden="true"></i>
                  <button
                    type="button"
                    class="cw-picker-edit"
                    data-act="edit-wheel-row"
                    :data-wheel-id="w.id"
                    :disabled="isSpinning"
                    :title="'编辑「' + w.name + '」'"
                    :aria-label="'编辑' + w.name"
                    @click.stop="openEditorFor(w.id)"
                  >
                    <OIcon name="edit" :size="13" />
                  </button>
                </div>
                <p v-if="!visibleWheels.length" class="cw-picker-empty">当前筛选下暂无轮盘</p>
              </div>
            </div>
          </div>

          <!-- 大工作台左上：宋体标题 + 当前选中轮盘同步显示 -->
          <div v-else class="cw-brand">
            <h2>角色星仪</h2>
            <span v-if="activeWheel" class="cw-brand-active" data-field="active-wheel-title" :title="'当前轮盘：' + activeWheel.name">
              <i aria-hidden="true">·</i>
              <strong>{{ activeWheel.name }}</strong>
            </span>
          </div>

          <!-- 大工作台中央：无边框底线三模式切换 -->
          <nav v-if="!isDrawer" class="cw-mode-tabs" role="tablist" aria-label="轮盘工作模式">
            <button
              v-for="m in MODES"
              :key="m.key"
              type="button"
              role="tab"
              :aria-selected="mode === m.key"
              :class="{ on: mode === m.key }"
              @click="selectMode(m.key)"
            >{{ m.label }}</button>
          </nav>

          <!-- 右侧安静图标动作 -->
          <div class="cw-top-actions">
            <button
              v-if="isDrawer && !editing && !previewOpen"
              type="button"
              class="cw-ghost-icon"
              data-act="edit-wheel"
              :disabled="!activeWheel || isSpinning"
              title="编辑当前轮盘"
              aria-label="编辑当前轮盘"
              @click="openEditor"
            >
              <OIcon name="edit" :size="14" />
            </button>

            <button
              type="button"
              class="cw-ghost-icon"
              :class="{ labeled: !isDrawer }"
              data-act="toggle-presentation"
              :title="isDrawer ? '展开居中大工作台' : '收为右侧悬浮抽屉，边看角色边改'"
              :aria-label="isDrawer ? '展开居中大工作台' : '收为右侧悬浮抽屉'"
              @click="togglePresentation"
            >
              <OIcon :name="isDrawer ? 'expand' : 'dock-right'" :size="14" />
              <span v-if="!isDrawer">侧面抽屉</span>
            </button>

            <div class="cw-io-wrap">
              <button
                type="button"
                class="cw-ghost-icon"
                title="导入 / 导出 / 恢复预设"
                aria-label="更多操作"
                :aria-expanded="ioMenuOpen"
                @click.stop="ioMenuOpen = !ioMenuOpen"
              >
                <OIcon name="dots" :size="15" />
              </button>
              <div v-if="ioMenuOpen" class="cw-popover-menu" role="menu">
                <button type="button" role="menuitem" @click="triggerImportJson">
                  <OIcon name="upload" :size="12" />
                  <span>导入轮盘 JSON</span>
                </button>
                <button type="button" role="menuitem" :disabled="!activeWheel" @click="exportWheelsJson(true)">
                  <OIcon name="download" :size="12" />
                  <span>导出当前轮盘</span>
                </button>
                <button type="button" role="menuitem" @click="exportWheelsJson(false)">
                  <OIcon name="download" :size="12" />
                  <span>导出全部轮盘</span>
                </button>
                <hr />
                <button type="button" role="menuitem" @click="restoreBuiltinPresets">
                  <OIcon name="refresh" :size="12" />
                  <span>恢复 6 套默认预设</span>
                </button>
              </div>
            </div>

            <button type="button" class="cw-ghost-icon" title="关闭（Esc）" aria-label="关闭角色随机轮盘" @click="emit('close')">
              <OIcon name="close" :size="15" />
            </button>
          </div>
          <input ref="importFileEl" type="file" accept=".json,application/json" hidden @change="onImportFileChange" />
        </header>

        <!-- 抽屉态第 2 行：无边框底线三模式切换 -->
        <nav v-if="isDrawer" class="cw-mode-tabs drawer-tabs" role="tablist" aria-label="轮盘工作模式">
          <button
            v-for="m in MODES"
            :key="m.key"
            type="button"
            role="tab"
            :aria-selected="mode === m.key"
            :class="{ on: mode === m.key }"
            @click="selectMode(m.key)"
          >{{ m.short }}</button>
        </nav>

        <!-- ==================== 主体区域（大工作台双区画廊 / 抽屉单列） ==================== -->
        <div class="cw-body">
          <!-- 主舞台（大工作台占 ~68% 宽；抽屉态占满主体） -->
          <main class="cw-stage" @wheel="onStageWheelScroll">
            <!-- 子视图 A：模式③ 角色档案预览 -->
            <CharWheelPreview
              v-if="previewOpen && previewDraft"
              :draft="previewDraft"
              :source-label="previewSourceLabel"
              :ai-available="aiAvailable"
              :ai-busy="aiBusy"
              :ai-status-text="aiStatusText"
              :ai-error="aiError"
              @back="previewOpen = false"
              @confirm="confirmCreateCharacter"
              @ai-generate="runAiFusion"
              @ai-cancel="cancelAiFusion"
            />

            <!-- 子视图 B：轮盘自定义编辑 -->
            <CharWheelEditor
              v-else-if="editing && activeWheel"
              :wheel="activeWheel"
              :work-id="currentWorkId"
              :work-title="currentWorkTitle"
              :can-delete="wheels.length > 1"
              @patch="patchActiveWheel"
              @duplicate="onDuplicateActiveWheel"
              @delete="onDeleteActiveWheel"
              @reset-disabled="resetDisabledItems(activeWheel.id)"
              @preview-fx="onPreviewItemFx"
              @close="editing = false"
            />

            <!-- 子视图 C：星仪大舞台 -->
            <div v-else class="cw-stage-inner">
              <!-- 大工作台专属：舞台顶部轻盈横向轮盘导航条（悬停滚轮专属横向滚动，不冒泡切盘） -->
              <div v-if="!isDrawer" class="cw-wheel-nav" @wheel.prevent.stop="onWheelNavScroll">
                <div
                  ref="wheelNavListEl"
                  class="cw-wheel-nav-list"
                  :class="{ 'fade-left': navFade.left, 'fade-right': navFade.right }"
                  role="listbox"
                  aria-label="轮盘列表"
                  @scroll="updateNavFade"
                >
                  <div
                    v-for="w in visibleWheels"
                    :key="w.id"
                    class="cw-wheel-nav-item"
                    :class="{
                      on: activeWheel?.id === w.id,
                      'drag-over': dragOverWheelId === w.id
                    }"
                    role="option"
                    :aria-selected="activeWheel?.id === w.id"
                    draggable="true"
                    @dragstart="onDragStart(w.id, $event)"
                    @dragover="onDragOver(w.id, $event)"
                    @drop="onDrop(w.id)"
                    @dragend="onDragEnd"
                    @click="selectWheel(w.id, 'next')"
                  >
                    <input
                      v-if="mode === 'generate'"
                      type="checkbox"
                      :checked="queueIds.includes(w.id)"
                      title="勾选参与逐盘抽选"
                      @click.stop
                      @change="toggleQueueWheel(w.id)"
                    />
                    <span>{{ w.name }}</span>
                    <i v-if="mode === 'generate' && collected[w.id]?.text" class="cw-dot-live" aria-hidden="true"></i>
                    <button
                      type="button"
                      class="cw-nav-edit"
                      data-act="edit-wheel-row"
                      :data-wheel-id="w.id"
                      :disabled="isSpinning"
                      :title="'编辑「' + w.name + '」'"
                      :aria-label="'编辑' + w.name"
                      @click.stop="openEditorFor(w.id)"
                    >
                      <OIcon name="edit" :size="11" />
                    </button>
                  </div>
                </div>
                <div class="cw-wheel-nav-right">
                  <div class="cw-scope-links" role="group" aria-label="按范围筛选">
                    <button type="button" :class="{ on: scopeFilter === 'all' }" @click="scopeFilter = 'all'">全部</button>
                    <button type="button" :class="{ on: scopeFilter === 'global' }" @click="scopeFilter = 'global'">全局</button>
                    <button type="button" :class="{ on: scopeFilter === 'work' }" @click="scopeFilter = 'work'">本书</button>
                  </div>
                  <button type="button" class="cw-link-btn" data-act="create-wheel" @click="createWheel">+ 新建</button>
                </div>
              </div>

              <!-- 柔和眉标（顺序索引 · 轮盘落位 · 有效项数） -->
              <div class="cw-stage-eyebrow">
                <template v-if="activeWheel && visibleWheels.length > 1">
                  <span class="cw-eyebrow-idx">{{ activeWheelIndex + 1 }} / {{ visibleWheels.length }}</span>
                  <i>·</i>
                </template>
                <span>{{ activeWheel ? targetSlotLabel(activeWheel) : '暂无轮盘' }}</span>
                <template v-if="activeWheel">
                  <i>·</i>
                  <span>{{ activeSlices.length }} / {{ activeWheel.items.length }} 项</span>
                </template>
              </div>

              <!-- 星仪核心画布（双形态常驻左右按序切换箭头 + 外缘拖拽调大小） -->
              <div class="cw-stage-canvas-wrap" :class="switchDir ? 'switch-' + switchDir : ''">
                <button
                  v-if="visibleWheels.length > 1"
                  type="button"
                  class="cw-step-arrow prev"
                  data-act="prev-wheel"
                  title="上一个轮盘（←）"
                  aria-label="上一个轮盘"
                  :disabled="isSpinning"
                  @click="stepWheel(-1)"
                >
                  <OIcon name="back" :size="14" />
                </button>

                <CharWheelCanvas
                  ref="canvasRef"
                  :slices="activeSlices"
                  :wheel-key="activeWheel?.id || ''"
                  :muted="prefs.muted"
                  :disabled="!activeWheel || chainSpinning"
                  :landed-item-id="lastDraw && activeWheel && lastDraw.wheelId === activeWheel.id ? lastDraw.itemId : ''"
                  :min-size="wheelMinSize"
                  :max-size="wheelMaxSize"
                  :custom-size="currentWheelSize"
                  @spin-start="handleSpinStart"
                  @spin-end="handleSpinEnd"
                  @resize="onWheelResize"
                  @resize-end="onWheelResizeEnd"
                  @reset-size="onWheelSizeReset"
                />

                <button
                  v-if="visibleWheels.length > 1"
                  type="button"
                  class="cw-step-arrow next"
                  data-act="next-wheel"
                  title="下一个轮盘（→）"
                  aria-label="下一个轮盘"
                  :disabled="isSpinning"
                  @click="stepWheel(1)"
                >
                  <OIcon name="arrow-right" :size="14" />
                </button>
              </div>

              <!-- 静默微控件栏（不抢星仪主角） -->
              <div class="cw-quiet-tools">
                <button
                  type="button"
                  class="cw-quiet-btn"
                  :class="{ on: prefs.noRepeat }"
                  title="不放回抽取：抽中后临时排除避免重复"
                  @click="prefs.noRepeat = !prefs.noRepeat; schedulePersist()"
                >不放回</button>

                <button
                  v-if="prefs.noRepeat && activeDisabledCount > 0"
                  type="button"
                  class="cw-quiet-btn on"
                  title="复原本轮盘已排除词条"
                  @click="resetDisabledItems(activeWheel?.id)"
                >复原 ({{ activeDisabledCount }})</button>

                <button
                  type="button"
                  class="cw-quiet-btn icon"
                  :title="prefs.muted ? '已静音，点击开启拨片音效' : '点击静音'"
                  :aria-label="prefs.muted ? '开启音效' : '静音'"
                  @click="prefs.muted = !prefs.muted; schedulePersist()"
                >
                  <OIcon :name="prefs.muted ? 'volume-mute' : 'volume'" :size="13" />
                </button>

                <button
                  v-if="!isDrawer"
                  type="button"
                  class="cw-quiet-btn"
                  data-act="edit-wheel"
                  :disabled="!activeWheel || isSpinning"
                  @click="openEditor"
                >编辑本盘</button>

                <button
                  v-if="mode === 'generate'"
                  type="button"
                  class="cw-quiet-btn accent"
                  :disabled="!queuedWheels.length"
                  @click="spinAllQueued"
                >
                  <OIcon name="sparkle" :size="12" />
                  <span>{{ chainSpinning ? '停止连抽' : '一键按序连抽' }}</span>
                </button>
              </div>

              <!-- 无边框大号思源宋体结果揭晓区 + 单一清晰主动作 -->
              <div class="cw-reveal" :class="{ empty: !lastDraw }">
                <template v-if="lastDraw">
                  <div :key="lastDraw.id" class="cw-reveal-body">
                    <span class="cw-reveal-kicker">
                      <em
                        v-if="lastDraw.fx?.badge"
                        class="cw-reveal-badge"
                        :style="{ '--rb-c': resolveItemGlowColor(lastDraw) }"
                      >{{ lastDraw.fx.badge }}</em>
                      <span>{{ lastDraw.wheelName }}</span>
                    </span>
                    <strong class="cw-reveal-text">{{ lastDraw.text }}</strong>
                  </div>

                  <div class="cw-reveal-actions">
                    <template v-if="mode === 'inspire'">
                      <button
                        type="button"
                        class="cw-btn primary pill"
                        :disabled="!work.work?.id"
                        @click="saveSingleToSnippet(lastDraw)"
                      >存为灵感卡</button>
                      <button type="button" class="cw-link-btn subtle" @click="copyText(lastDraw.text)">复制</button>
                    </template>

                    <template v-else-if="mode === 'inject'">
                      <button
                        type="button"
                        class="cw-btn primary pill"
                        data-act="inject-primary"
                        :disabled="!injectTargetChar"
                        @click="injectDrawToCharacter(lastDraw)"
                      >
                        加入「{{ injectTargetChar?.name || '未选人物' }}」
                      </button>
                      <button
                        v-if="isDrawer"
                        type="button"
                        class="cw-link-btn subtle"
                        title="调整目标角色或临时落位"
                        @click="trayOpen = true"
                      >{{ effectiveInjectLabel }}</button>
                    </template>

                    <template v-else>
                      <button
                        v-if="collectedList.length"
                        type="button"
                        class="cw-btn primary pill"
                        :disabled="isSpinning"
                        @click="openLocalPreview"
                      >生成角色预览（{{ collectedList.length }}）</button>
                      <span v-else class="cw-reveal-hint">已收录至要素收集盘</span>
                    </template>
                  </div>
                </template>
                <p v-else class="cw-reveal-idle">
                  点击盘心「启」或按 <kbd>Space</kbd> 转动星仪
                </p>
              </div>
            </div>
          </main>

          <!-- ==================== 大工作台右侧安静单栏（去卡片盒） ==================== -->
          <aside v-if="!isDrawer" class="cw-side" aria-label="轮盘结果与角色联动">
            <!-- 模式①：抽选时间线 -->
            <template v-if="mode === 'inspire'">
              <div class="cw-side-head">
                <div>
                  <h3>抽选记录</h3>
                  <small>{{ history.length }} 条灵感</small>
                </div>
                <button v-if="history.length" type="button" class="cw-link-btn subtle" @click="history = []; selectedHistoryIds = []">清空</button>
              </div>

              <div class="cw-side-scroll">
                <div v-for="item in history" :key="item.id" class="cw-flat-row" :class="{ picked: selectedHistoryIds.includes(item.id) }">
                  <label class="cw-flat-check">
                    <input
                      type="checkbox"
                      :checked="selectedHistoryIds.includes(item.id)"
                      @change="toggleHistorySelect(item.id)"
                    />
                  </label>
                  <div class="cw-flat-copy">
                    <p>{{ item.text }}</p>
                    <small>{{ item.wheelName }} · {{ item.time }}</small>
                  </div>
                  <div class="cw-flat-acts">
                    <button type="button" class="cw-icon-mini" title="复制" @click="copyText(item.text)">复</button>
                    <button type="button" class="cw-icon-mini" title="存为灵感卡片" :disabled="!work.work?.id" @click="saveSingleToSnippet(item)">存</button>
                  </div>
                </div>
                <p v-if="!history.length" class="cw-side-empty">
                  转动星仪后，抽出的灵感会静默归档在此，支持多选合并存入作品灵感。
                </p>
              </div>

              <footer v-if="selectedHistoryIds.length" class="cw-side-foot">
                <button
                  type="button"
                  class="cw-btn primary full"
                  :disabled="!work.work?.id"
                  @click="saveSelectedHistoryToSnippet"
                >合并已选（{{ selectedHistoryIds.length }}）存为灵感卡</button>
              </footer>
            </template>

            <!-- 模式②：目标注入与撤销 -->
            <template v-else-if="mode === 'inject'">
              <div class="cw-side-head">
                <div>
                  <h3>注入目标</h3>
                  <small v-if="injectTargetIsEditing" class="cw-draft-live-hint">左侧正在编辑此角色 · 写入将实时同步表单</small>
                  <small v-else>抽中后在舞台下方一键加入</small>
                </div>
              </div>

              <div class="cw-side-scroll">
                <label class="cw-field compact">
                  <span>目标角色</span>
                  <select v-model="injectCharId" class="cw-select" :disabled="!work.liveCharacters.length">
                    <option v-for="ch in work.liveCharacters" :key="ch.id" :value="ch.id">
                      {{ ch.name || '未命名' }} · {{ primaryRole(ch) || '未定角色' }}
                    </option>
                  </select>
                </label>

                <label class="cw-field compact">
                  <span>写入落位</span>
                  <select v-model="injectSlotOverride" class="cw-select">
                    <option value="">跟随本轮盘（{{ activeWheel ? targetSlotLabel(activeWheel) : '自定义字段' }}）</option>
                    <option v-for="s in WHEEL_TARGET_SLOTS" :key="s.key" :value="s.key">临时改为：{{ s.label }}</option>
                  </select>
                </label>

                <label v-if="injectSlotOverride === 'fields'" class="cw-field compact">
                  <span>临时字段名称</span>
                  <input
                    v-model="injectFieldKeyOverride"
                    type="text"
                    class="cw-inline-input"
                    :placeholder="activeWheel?.fieldKey || activeWheel?.name || '输入字段名'"
                  />
                </label>

                <div v-if="injectLogs.length" class="cw-inject-logs">
                  <h4>本次注入记录</h4>
                  <div v-for="log in injectLogs" :key="log.id" class="cw-flat-row cw-inject-log-row" :class="{ undone: log.undone }">
                    <div class="cw-flat-copy">
                      <p>{{ log.text }}</p>
                      <small>{{ log.charName }} · {{ log.targetLabel }}<em v-if="log.viaDraft">（草稿）</em></small>
                    </div>
                    <button v-if="!log.undone" type="button" class="cw-link-btn" @click="undoInject(log)">撤销</button>
                    <span v-else class="cw-undone-tag">已撤销</span>
                  </div>
                </div>
                <p v-else-if="injectTargetChar" class="cw-side-empty">
                  转动星仪抽中要素后，点击舞台下方主按钮即可写入「{{ injectTargetChar.name || '未命名' }}」，支持随时撤销。
                </p>
                <p v-else class="cw-side-empty">当前作品还没有人物，请先新建人物或切换到「逐盘生成角色」。</p>
              </div>
            </template>

            <!-- 模式③：要素收集清单 -->
            <template v-else>
              <div class="cw-side-head">
                <div>
                  <h3>要素收集</h3>
                  <small>{{ collectedList.length }} / {{ queuedWheels.length }} 项就绪</small>
                </div>
                <button v-if="collectedList.length" type="button" class="cw-link-btn subtle" @click="clearAllCollected">清空未锁</button>
              </div>

              <div class="cw-queue-opts">
                <label class="cw-check-inline">
                  <input type="checkbox" :checked="prefs.autoAdvance" @change="prefs.autoAdvance = $event.target.checked; schedulePersist()" />
                  <span>抽完自动切到下一盘</span>
                </label>
              </div>

              <div class="cw-side-scroll">
                <div v-for="w in queuedWheels" :key="w.id" class="cw-collect-row" :class="{ filled: collected[w.id]?.text, locked: collected[w.id]?.locked }">
                  <div class="cw-collect-top">
                    <button type="button" class="cw-collect-wheel-btn" @click="selectWheel(w.id, 'next')">
                      <strong>{{ w.name }}</strong>
                      <small>{{ targetSlotLabel(w) }}</small>
                    </button>
                    <div class="cw-collect-acts">
                      <button
                        v-if="collected[w.id]?.text"
                        type="button"
                        class="cw-icon-mini"
                        :class="{ accent: collected[w.id].locked }"
                        :title="collected[w.id].locked ? '解锁' : '锁定（连抽保留）'"
                        @click="toggleLock(w.id)"
                      >
                        <OIcon :name="collected[w.id].locked ? 'lock' : 'unlock'" :size="11" />
                      </button>
                      <button
                        type="button"
                        class="cw-icon-mini"
                        title="单独重抽这一盘"
                        :disabled="isSpinning"
                        @click="rerollSingleWheel(w.id)"
                      >
                        <OIcon name="refresh" :size="11" />
                      </button>
                      <button
                        v-if="collected[w.id]?.text"
                        type="button"
                        class="cw-icon-mini danger"
                        title="清除"
                        @click="clearCollectedEntry(w.id)"
                      >
                        <OIcon name="close" :size="11" />
                      </button>
                    </div>
                  </div>
                  <input
                    v-if="collected[w.id]"
                    v-model="collected[w.id].text"
                    type="text"
                    class="cw-collect-input"
                    placeholder="已抽要素（可直接微调）"
                  />
                  <p v-else class="cw-collect-empty">待抽取</p>
                </div>
              </div>

              <footer class="cw-side-foot stack">
                <button
                  type="button"
                  class="cw-btn primary full"
                  :disabled="!collectedList.length || isSpinning"
                  @click="openLocalPreview"
                >本地一键拼装角色卡</button>
                <button
                  v-if="aiAvailable"
                  type="button"
                  class="cw-btn soft full"
                  :disabled="!collectedList.length || isSpinning || aiBusy"
                  @click="runAiFusion"
                >
                  <OIcon name="sparkle" :size="13" />
                  <span>AI 融合生成完整角色</span>
                </button>
              </footer>
            </template>
          </aside>
        </div>

        <!-- ==================== 抽屉态底部可展开「静默托盘（Bottom Sheet）」 ==================== -->
        <section
          v-if="isDrawer && !editing && !previewOpen"
          class="cw-tray"
          :class="{ open: trayOpen }"
          aria-label="轮盘辅助清单托盘"
        >
          <button
            type="button"
            class="cw-tray-handle"
            data-act="toggle-tray"
            :aria-expanded="trayOpen"
            @click="trayOpen = !trayOpen"
          >
            <span class="cw-tray-summary">
              <template v-if="mode === 'inspire'">
                <strong>抽选记录</strong>
                <small>{{ history.length }} 条</small>
              </template>
              <template v-else-if="mode === 'inject'">
                <i v-if="injectTargetIsEditing" class="cw-dot-live" aria-hidden="true"></i>
                <strong>{{ injectTargetChar?.name || '未选人物' }}</strong>
                <small v-if="injectTargetIsEditing" class="cw-draft-live-hint">草稿实时同步</small>
                <small v-else>{{ effectiveInjectLabel }}</small>
                <small v-if="activeUndoCount">· {{ activeUndoCount }} 条可撤</small>
              </template>
              <template v-else>
                <strong>要素收集</strong>
                <small>{{ collectedList.length }} / {{ queuedWheels.length }} 项</small>
              </template>
            </span>
            <span class="cw-tray-caret">
              <span>{{ trayOpen ? '收起' : '展开' }}</span>
              <OIcon name="caret-down" :size="12" />
            </span>
          </button>

          <div v-if="trayOpen" class="cw-tray-body">
            <!-- 抽屉托盘 · 模式① 历史 -->
            <template v-if="mode === 'inspire'">
              <div class="cw-tray-scroll">
                <div v-for="item in history" :key="item.id" class="cw-flat-row" :class="{ picked: selectedHistoryIds.includes(item.id) }">
                  <label class="cw-flat-check">
                    <input type="checkbox" :checked="selectedHistoryIds.includes(item.id)" @change="toggleHistorySelect(item.id)" />
                  </label>
                  <div class="cw-flat-copy">
                    <p>{{ item.text }}</p>
                    <small>{{ item.wheelName }} · {{ item.time }}</small>
                  </div>
                  <div class="cw-flat-acts">
                    <button type="button" class="cw-icon-mini" title="复制" @click="copyText(item.text)">复</button>
                    <button type="button" class="cw-icon-mini" title="存为灵感卡片" :disabled="!work.work?.id" @click="saveSingleToSnippet(item)">存</button>
                  </div>
                </div>
                <p v-if="!history.length" class="cw-side-empty">暂无抽选记录</p>
              </div>
              <div v-if="selectedHistoryIds.length" class="cw-tray-foot">
                <button type="button" class="cw-btn primary full small" :disabled="!work.work?.id" @click="saveSelectedHistoryToSnippet">
                  合并已选（{{ selectedHistoryIds.length }}）存为灵感卡
                </button>
              </div>
            </template>

            <!-- 抽屉托盘 · 模式② 目标切换、落位微调与撤销记录 -->
            <template v-else-if="mode === 'inject'">
              <div class="cw-tray-scroll">
                <p v-if="injectTargetIsEditing" class="cw-draft-live-hint cw-tray-live-note">
                  左侧正在编辑此角色 · 写入将实时同步表单
                </p>
                <div class="cw-tray-form-pair">
                  <label class="cw-field compact">
                    <span>目标角色</span>
                    <select v-model="injectCharId" class="cw-select" :disabled="!work.liveCharacters.length">
                      <option v-for="ch in work.liveCharacters" :key="ch.id" :value="ch.id">
                        {{ ch.name || '未命名' }}
                      </option>
                    </select>
                  </label>
                  <label class="cw-field compact">
                    <span>写入落位</span>
                    <select v-model="injectSlotOverride" class="cw-select">
                      <option value="">默认（{{ activeWheel ? targetSlotLabel(activeWheel) : '字段' }}）</option>
                      <option v-for="s in WHEEL_TARGET_SLOTS" :key="s.key" :value="s.key">{{ s.label }}</option>
                    </select>
                  </label>
                </div>

                <label v-if="injectSlotOverride === 'fields'" class="cw-field compact">
                  <span>临时字段名称</span>
                  <input v-model="injectFieldKeyOverride" type="text" class="cw-inline-input" :placeholder="activeWheel?.fieldKey || activeWheel?.name || '输入字段名'" />
                </label>

                <div v-if="injectLogs.length" class="cw-inject-logs">
                  <div v-for="log in injectLogs" :key="log.id" class="cw-flat-row cw-inject-log-row" :class="{ undone: log.undone }">
                    <div class="cw-flat-copy">
                      <p>{{ log.text }}</p>
                      <small>{{ log.charName }} · {{ log.targetLabel }}<em v-if="log.viaDraft">（草稿）</em></small>
                    </div>
                    <button v-if="!log.undone" type="button" class="cw-link-btn" @click="undoInject(log)">撤销</button>
                    <span v-else class="cw-undone-tag">已撤销</span>
                  </div>
                </div>
                <p v-else class="cw-side-empty">抽中要素后点击上方主按钮加入，注入记录与撤销会显示在此。</p>
              </div>
            </template>

            <!-- 抽屉托盘 · 模式③ 要素收集盘与本地/AI 生成 -->
            <template v-else>
              <div class="cw-tray-opts">
                <label class="cw-check-inline">
                  <input type="checkbox" :checked="prefs.autoAdvance" @change="prefs.autoAdvance = $event.target.checked; schedulePersist()" />
                  <span>抽完自动切下一盘</span>
                </label>
                <button v-if="collectedList.length" type="button" class="cw-link-btn subtle" @click="clearAllCollected">清空未锁</button>
              </div>
              <div class="cw-tray-scroll">
                <div v-for="w in queuedWheels" :key="w.id" class="cw-collect-row" :class="{ filled: collected[w.id]?.text, locked: collected[w.id]?.locked }">
                  <div class="cw-collect-top">
                    <button type="button" class="cw-collect-wheel-btn" @click="selectWheel(w.id, 'next')">
                      <strong>{{ w.name }}</strong>
                      <small>{{ targetSlotLabel(w) }}</small>
                    </button>
                    <div class="cw-collect-acts">
                      <button
                        v-if="collected[w.id]?.text"
                        type="button"
                        class="cw-icon-mini"
                        :class="{ accent: collected[w.id].locked }"
                        :title="collected[w.id].locked ? '解锁' : '锁定'"
                        @click="toggleLock(w.id)"
                      >
                        <OIcon :name="collected[w.id].locked ? 'lock' : 'unlock'" :size="11" />
                      </button>
                      <button type="button" class="cw-icon-mini" title="重抽" :disabled="isSpinning" @click="rerollSingleWheel(w.id)">
                        <OIcon name="refresh" :size="11" />
                      </button>
                      <button v-if="collected[w.id]?.text" type="button" class="cw-icon-mini danger" title="清除" @click="clearCollectedEntry(w.id)">
                        <OIcon name="close" :size="11" />
                      </button>
                    </div>
                  </div>
                  <input v-if="collected[w.id]" v-model="collected[w.id].text" type="text" class="cw-collect-input" />
                  <p v-else class="cw-collect-empty">待抽取</p>
                </div>
              </div>
              <div class="cw-tray-foot stack">
                <button type="button" class="cw-btn primary full small" :disabled="!collectedList.length || isSpinning" @click="openLocalPreview">
                  本地一键拼装角色卡
                </button>
                <button v-if="aiAvailable" type="button" class="cw-btn soft full small" :disabled="!collectedList.length || isSpinning || aiBusy" @click="runAiFusion">
                  <OIcon name="sparkle" :size="12" />
                  <span>AI 融合生成完整角色</span>
                </button>
              </div>
            </template>
          </div>
        </section>

        <!-- ==================== 标杆级 3D 全息闪卡与剧场出金揭晓层 ==================== -->
        <CharWheelRevealFx
          ref="revealFxRef"
          :reveal="activeReveal"
          :presentation="isDrawer ? 'drawer' : 'modal'"
          :mode="mode"
          :inject-target-name="injectTargetChar?.name || ''"
          :can-save-snippet="!!work.work?.id"
          :muted="prefs.muted"
          @close="closeActiveReveal"
          @save-snippet="saveSingleToSnippet(lastDraw)"
          @copy="copyText(activeReveal?.text)"
          @inject="injectDrawToCharacter(lastDraw)"
        />
      </section>
    </div>
  </Teleport>
</template>
