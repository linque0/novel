<script>
// 位图与封面配色都只依赖作品 ID，跨书架挂载复用，WebGL 上下文随组件释放。
const coverCache = new Map()
</script>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { NDropdown } from 'naive-ui'
import AppTopbar from '../../AppTopbar.vue'
import { shelfShortcut, shelfWritingAction } from '../../../services/shelf-writing.js'
import { formatShelfOpenTime } from '../../../services/shelf-sort'
import { createCoverPainter, latentContexts } from '../../../services/latent/latent-gl.js'
import { accentOf, cssGradientOf, hashString, paletteOf } from '../../../services/latent/palette.js'
import { mountFlowBackdrop } from '../../../services/latent/flow.js'
import { coverTitleLayout, shelfCoverLayout, shelfSlots } from '../../../services/latent/shelf-layout.js'
import { flowPaletteKey, resolveFlowPalette } from '../../../services/latent/flow-palette.js'
import { useUiStore } from '../../../stores/ui'

const ui = useUiStore()

const props = defineProps({
  works: { type: Array, default: () => [] },
  total: { type: Number, default: 0 },
  loading: Boolean,
  busy: Boolean,
  query: { type: String, default: '' },
  openStats: { type: Object, default: () => ({}) },
  workId: { type: String, default: null },
  firstChapter: { type: Object, default: null },
  chapterCount: { type: Number, default: null },
  chapterRank: { type: Number, default: 0 },
  progressFailed: Boolean,
  menuOptions: { type: Function, default: () => [] }
})
const emit = defineEmits(['update:query', 'select-work', 'retry-progress', 'open', 'menu', 'create', 'settings', 'navigate'])

/* 创作状态筛选只收窄本地列表：props.works 的顺序归父组件所有；配色只跟 work.id 走，
   所以同一本书过滤前后拿到同一个色板，聚焦键也不会因为列表换序而飘。 */
const STATUSES = ['全部', '连载', '完结', '构思', '搁置']
const status = ref('全部')
const filterOptions = STATUSES.map((item) => ({ label: item, key: item }))
const list = computed(() => (status.value === '全部' ? props.works : props.works.filter((w) => w.status === status.value)))

const focusId = ref(null)
const focusIndex = computed(() => {
  const index = list.value.findIndex((w) => w.id === focusId.value)
  return index < 0 ? 0 : index
})
const focused = computed(() => list.value[focusIndex.value] || null)

/* 删除聚焦作品后落到原索引的邻居：用上一轮 id 序列算位置，不看 DOM 顺序。
   prev 里 focusId 已消失，ids 在同一位置是它后面那本；越界退回前一本，再退第一张。 */
watch(() => list.value.map((w) => w.id), (ids, prev) => {
  if (!ids.length) { focusId.value = null; return }
  if (ids.includes(focusId.value)) return
  const at = prev ? prev.indexOf(focusId.value) : -1
  focusId.value = ids[Math.min(Math.max(at, 0), ids.length - 1)] || ids[0]
}, { immediate: true })

const rowEl = ref(null)
const layout = ref(shelfCoverLayout(0, 0))
const trackPosition = ref(0)
const trackCards = computed(() => shelfSlots(list.value, focusIndex.value, layout.value.radius, trackPosition.value))
let rowObserver
function sizeCovers() {
  const row = rowEl.value
  if (row) layout.value = shelfCoverLayout(row.clientWidth, row.clientHeight)
}
function cardStyle(work, offset) {
  return { '--x': offset * layout.value.step + 'px', '--accent': accentOf(work), '--flat': cssGradientOf(work) }
}
function authorOf(work) {
  return String(work.author || '').trim() || '未署名'
}
function latinOf(work) {
  return String(work.id || '').replace(/-/g, '').slice(-6).toUpperCase() + ' · ' + captionCount(work) + ' CH'
}
function fmtWords(value) {
  const n = Number(value) || 0
  return n >= 10000 ? (n / 10000).toFixed(1) + ' 万字' : n + ' 字'
}
function captionCount(work) {
  if (props.workId === work.id && props.chapterCount != null) return props.chapterCount
  return Number(work.chapterCount) || 0
}
function cardLabel(work) {
  return '《' + work.title + '》，' + authorOf(work) + '，' + (work.status || '未分类') + '，' + captionCount(work) + ' 章'
}

/* 切书时不沿用上一本的章名或空书状态。读取失败只能重试，不能当作零章。 */
const primary = computed(() => shelfWritingAction(focused.value?.id, props))
const ready = computed(() => primary.value.intent === 'start' || primary.value.intent === 'resume')
const actionDisabled = computed(() => props.busy || props.loading || !primary.value.intent)
const dockCountText = computed(() => {
  if (!ready.value) return ''
  return props.chapterRank ? '第 ' + props.chapterRank + ' 章 / 共 ' + props.chapterCount + ' 章' : '共 0 章'
})
const trackWidth = computed(() => ready.value && props.chapterCount
  ? Math.round(props.chapterRank / props.chapterCount * 100) + '%' : '0%')
const openedText = computed(() => {
  const at = props.openStats?.[focused.value?.id]?.lastOpenedAt
  return at ? '上次打开 ' + formatShelfOpenTime(at) : '尚未打开'
})

/* ---------- 背景：GPU 优先、退化走 CPU 底；引擎在 flow.js，主窗口各页共用同一份 ---------- */
const motionQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null
const canvasEl = ref(null)
let backdrop = null
let painter = null

function simWidth() {
  const width = rowEl.value?.clientWidth || window.innerWidth
  return width < 560 ? 320 : width < 900 ? 480 : 640
}
function onMotionChange(event) {
  backdrop?.setReducedMotion?.(event.matches)
}
/* 切页回来重挂时引擎自己换画布：碰过 WebGL 的画布取不到 2D 上下文。 */
watch(() => ui.effectiveFlowSpeed, speed => backdrop?.setSpeed(speed))
function buildBackdrop() {
  backdrop?.dispose?.()
  backdrop = mountFlowBackdrop(canvasEl.value, {
    transitionSurface: true,
    speed: ui.effectiveFlowSpeed,
    palette: resolveFlowPalette(ui.flowBackground, focused.value),
    reducedMotion: Boolean(motionQuery?.matches),
    simWidth: simWidth()
  })
}

/* 只为进入可见范围的新画布上色。画笔不可用或单次绘制失败时露出同色板的渐变。 */
const painted = new WeakSet()
function bindCover(work, canvas, state) {
  // 离场时保留原画面直到渐隐结束，尚未进场的透明卡无需绘制。
  if (!canvas || state === 'out' || painted.has(canvas)) return
  const { id } = work
  let image = coverCache.get(id)
  if (!image) {
    painter ||= createCoverPainter()
    if (!painter.supported) return
    image = painter.paint(paletteOf(work), (hashString(id) % 997) / 997, 112, 168)
    if (!image) return
    if (coverCache.size >= 32) coverCache.delete(coverCache.keys().next().value)
    coverCache.set(id, image)
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.putImageData(image, 0, 0)
  painted.add(canvas)
}

/* ---------- 交互 ---------- */
function moveFocus(delta) {
  const total = list.value.length
  if (!delta || total < 2 || props.busy || props.loading) return
  const next = (focusIndex.value + delta + total) % total
  trackPosition.value += delta
  focusId.value = list.value[next].id
}
function focusWork(workId) {
  const work = props.works.find((item) => item.id === workId)
  if (!work) return
  if (status.value !== '全部' && status.value !== work.status) status.value = '全部'
  focusId.value = work.id
}
defineExpose({ focusWork })

function pickCover(offset) {
  if (props.busy || props.loading) return
  moveFocus(offset)
  stageEl.value?.focus({ preventScroll: true })
}
function openFocused() {
  if (!focused.value || actionDisabled.value) return
  if (primary.value.intent === 'retry') { emit('retry-progress'); return }
  emit('open', focused.value, primary.value.intent)
}
function browseCover(work) {
  if (!props.busy && !props.loading && work.id === focused.value?.id) emit('open', work)
}
function pickStatus(key) {
  if (!props.busy && !props.loading) status.value = key
}
function resetSearch() {
  status.value = '全部'
  emit('update:query', '')
  stageEl.value?.focus({ preventScroll: true })
}
function menuFor(work) { return typeof props.menuOptions === 'function' ? props.menuOptions(work) : [] }
function onMenu(key) {
  if (!props.busy && !props.loading && focused.value) emit('menu', key, focused.value)
}
function onTopbarNavigate(key) {
  if (key === 'shelf') return
  if (key === 'settings') { emit('settings'); return }
  if (focused.value) emit('navigate', key, focused.value)
}

let wheelLock = 0
function onWheel(event) {
  if (props.busy || props.loading || list.value.length < 2 || event.ctrlKey || event.defaultPrevented || overlayOpen()) return
  const stage = event.currentTarget
  if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && stage.scrollHeight > stage.clientHeight) return
  const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
  if (Math.abs(delta) < 6) return
  event.preventDefault()
  const now = Date.now()
  if (now - wheelLock < 200) return
  wheelLock = now
  moveFocus(delta > 0 ? 1 : -1)
}

const stageEl = ref(null)
const searchEl = ref(null)
function overlayOpen() {
  const layers = document.querySelectorAll('dialog[open], [aria-modal="true"], [role="dialog"], [role="alertdialog"], .n-modal, .n-dialog, .n-dropdown-menu, .n-base-select-menu, [role="menu"], [role="listbox"]')
  return [...layers].some(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
}
function restoreShelfFocus() {
  if (!overlayOpen()) stageEl.value?.focus({ preventScroll: true })
}
let lastArrowAt = -Infinity
async function onKeydown(event) {
  const key = shelfShortcut(event, props.busy || props.loading)
  if (!key || overlayOpen()) return
  if (key === '/') {
    event.preventDefault()
    if (searchEl.value?.closest('[inert]')) {
      searchEl.value.closest('.wb-topbar-host')?.querySelector('.wb-topbar-edge')?.focus()
      await nextTick()
    }
    searchEl.value?.focus()
  } else if (focused.value) {
    event.preventDefault()
    if (key === 'Enter') openFocused()
    else {
      // 长按可连续翻书，限制系统高速连发，避免跳过两端的过渡位。
      if (event.repeat && event.timeStamp - lastArrowAt < 160) return
      lastArrowAt = event.timeStamp
      moveFocus(key === 'ArrowRight' ? 1 : -1)
    }
  }
}
function onResize() {
  sizeCovers()
  backdrop?.resize?.()
}

/* 验收脚本读这个钩子：后端与全站 WebGL 上下文数一次给全；
   __nsFlowBackdrop 是同一个函数的别名，主窗口各页的统计形状因此一致。 */
function latentStats() {
  const base = backdrop && typeof backdrop.stats === 'function' ? backdrop.stats() : {}
  return { ...base, contexts: latentContexts.count }
}

watch(() => focused.value?.id, (id) => {
  emit('select-work', id ?? null)
}, { immediate: true })

watch(() => flowPaletteKey(ui.flowBackground, focused.value), () => {
  backdrop?.setPalette?.(resolveFlowPalette(ui.flowBackground, focused.value), { duration: 300 })
})

onMounted(() => {
  sizeCovers()
  if (typeof ResizeObserver === 'function') {
    rowObserver = new ResizeObserver(sizeCovers)
    rowObserver.observe(rowEl.value)
  }
  if (document.activeElement === document.body && !overlayOpen()) stageEl.value?.focus({ preventScroll: true })
  window.addEventListener('resize', onResize)
  motionQuery?.addEventListener?.('change', onMotionChange)
  buildBackdrop()
  window.__nsFlowBackdrop = latentStats
  window.__nsLatentStats = latentStats
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize)
  motionQuery?.removeEventListener?.('change', onMotionChange)
  /* 只撤自己那面旗：切到主窗口时钩子已被 Workbench 接管 */
  if (window.__nsFlowBackdrop === latentStats) delete window.__nsFlowBackdrop
  if (window.__nsLatentStats === latentStats) delete window.__nsLatentStats
  try { backdrop?.dispose?.() } catch { /* 已销毁 */ }
  backdrop = null
  rowObserver?.disconnect()
  painter?.dispose()
  painter = null
})
</script>

<template>
  <section class="latent-shelf">
    <div class="ls-backdrop-wrap" aria-hidden="true">
      <canvas ref="canvasEl" class="ls-backdrop"></canvas>
      <div class="ls-layer vignette"></div>
    </div>

    <AppTopbar active="shelf" :busy="busy || loading" :has-work="!!focused" :target-title="focused?.title" :target-work-id="focused?.id" @search-close="restoreShelfFocus" @navigate="onTopbarNavigate" @create="emit('create')">
      <template #search>
        <input ref="searchEl" class="ls-search" type="search" :value="query" placeholder="搜索书名 / 作者" aria-label="搜索作品" @input="emit('update:query', $event.target.value)" />
      </template>
    </AppTopbar>

    <div ref="stageEl" class="ls-stage" role="region" tabindex="0" aria-label="作品轮播" :aria-busy="busy || loading"
      aria-keyshortcuts="ArrowLeft ArrowRight Enter /" @keydown.self="onKeydown" @wheel="onWheel">
      <div class="ls-filter-wrap">
        <NDropdown trigger="click" :disabled="busy || loading" :options="filterOptions" :value="status" @select="pickStatus">
          <button class="ls-count" type="button" :disabled="busy || loading" :aria-label="'按创作状态筛选，当前' + status + '，共 ' + list.length + ' 本'">{{ status }} · {{ list.length }} / {{ total }}</button>
        </NDropdown>
      </div>

      <div ref="rowEl" class="ls-row" :style="{ '--ls-card-w': layout.card + 'px' }">
        <div v-if="loading" class="ls-skeletons" aria-busy="true"><span v-for="n in 5" :key="n" class="ls-skeleton"></span></div>
        <template v-else-if="list.length">
          <button
            v-for="{ work, offset, state, slotKey } in trackCards"
            :key="slotKey"
            class="ls-card"
            :class="'is-' + state"
            type="button"
            :data-work-id="state === 'out' ? undefined : work.id"
            :inert="state === 'out'"
            :data-state="state"
            :style="cardStyle(work, offset)"
            :aria-label="cardLabel(work)"
            :aria-pressed="state === 'focus'"
            tabindex="-1"
            :disabled="busy"
            @mousedown.prevent
            @click="pickCover(offset)"
            @dblclick="browseCover(work)"
          >
            <span class="ls-plate">
              <span class="ls-glass">
                <canvas :ref="(el) => bindCover(work, el, state)" class="ls-cover-art" width="112" height="168"></canvas>
                <span class="ls-glyph-top"><span>{{ work.genre || '其他' }}</span><span>{{ work.status || '构思' }}</span></span>
                <span class="ls-glyph-rule"></span>
                <span class="ls-glyph-latin">{{ latinOf(work) }}</span>
                <span class="ls-glyph-title" :class="coverTitleLayout(work.title)">{{ work.title }}</span>
                <span class="ls-glyph-foot"><span class="ls-colophon"></span><span class="ls-colophon-char">记</span><span class="ls-rule"></span><span class="ls-glyph-author">{{ authorOf(work) }}</span></span>
              </span>
            </span>
          </button>
        </template>
        <div v-else class="ls-empty">
          <span class="ls-empty-mark" aria-hidden="true">册</span>
          <h2>{{ total ? '没有找到作品' : '第一本书，从这里开始。' }}</h2>
          <p>{{ total ? '换个关键词或创作状态，看看别的故事。' : '写下第一行，让故事在这里慢慢成书。' }}</p>
          <button class="ls-empty-action" type="button" :disabled="busy" @click="total ? resetSearch() : emit('create')">{{ total ? '清除全部筛选' : '新书上架' }}</button>
        </div>
      </div>

      <div v-if="focused && !loading" class="ls-focus">
        <h1 class="ls-title" :title="focused.title" aria-live="polite">{{ focused.title }}</h1>
        <div class="ls-meta">
          <b :title="authorOf(focused)">{{ authorOf(focused) }}</b><i>·</i>
          <span class="ls-genre" :title="focused.genre">{{ focused.genre || '其他' }}</span><i>·</i>
          <span>{{ focused.status || '构思' }}</span><i>·</i>
          <template v-if="ready"><span>{{ chapterCount }} 章</span><i>·</i></template>
          <span>{{ fmtWords(focused.totalWords) }}</span>
        </div>
        <div class="ls-actions">
          <button class="ls-primary" type="button" :disabled="actionDisabled" aria-describedby="ls-resume" @click="openFocused">{{ primary.label }}</button>
        </div>
      </div>

      <div class="ls-footer">
        <div v-if="focused && !loading" class="ls-dock" :class="{ 'is-error': primary.intent === 'retry' }">
          <div id="ls-resume" class="ls-dock-line" aria-live="polite">
            <span :title="primary.title">{{ primary.title }}</span>
            <span v-if="ready">{{ dockCountText }}</span>
          </div>
          <div class="ls-track" aria-hidden="true"><i :style="{ width: trackWidth }"></i></div>
          <div class="ls-dock-line"><span>{{ openedText }}</span><span>{{ focused.genre || '其他' }}</span></div>
        </div>
        <div class="ls-dock-right">
          <button class="ls-round" type="button" :disabled="busy || loading" aria-label="新建作品" @click="emit('create')">＋</button>
          <NDropdown v-if="focused" trigger="click" :disabled="busy || loading" :options="menuFor(focused)" @select="onMenu">
            <button class="ls-round" type="button" :disabled="busy || loading" aria-label="更多操作">⋯</button>
          </NDropdown>
          <button v-else class="ls-round" type="button" aria-label="更多操作" disabled>⋯</button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped src="../../../styles/skins/latent/latent-shelf.css"></style>
