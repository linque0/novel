<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, watchEffect } from 'vue'
import { useUiStore } from '../../stores/ui'
import { useWorkStore } from '../../stores/work'
import {
  arrangeWritingPanels, placeWritingRect, preferredWritingWidth, resizeWritingPanel,
  writingPanelPatch, writingPanelPriority, writingPanels, writingSpace
} from './layout.mjs'
import WritingLayoutHandle from './WritingLayoutHandle.vue'
import './writing-layout.css'

const props = defineProps({ directory: Boolean, notes: Boolean, directoryId: String, notesId: String })
const ui = useUiStore()
const work = useWorkStore()
const chapterCount = computed(() => work.liveChapters.length)
const layer = ref(null)
const size = shallowRef({ w: 0, h: 0 })
// 缩窗时临时放弃手动展开的优先级，恢复原可用空间时再还原。
const requested = shallowRef(null)
const priority = computed(() => writingPanelPriority(size.value, requested.value))
const preview = shallowRef(null)
const visible = computed(() => ({
  directory: props.directory ? ui.sidePanelOpen : null,
  notes: props.notes ? ui.rightPanelOpen : null
}))
const viewport = computed(() => ({ ...size.value, fontSize: ui.fontSize }))
const arranged = computed(() => arrangeWritingPanels(viewport.value, ui.latentWritingLayout, visible.value, priority.value, ui.sideWidth))
const panels = computed(() => preview.value ? { ...arranged.value, [preview.value.key]: preview.value } : arranged.value)
const otherKey = key => key === 'directory' ? 'notes' : 'directory'
const pref = (key, open) => open ? key : key + 'Capsule'
const id = key => key === 'directory' ? props.directoryId : props.notesId
const style = rect => rect && { left: rect.x + 'px', top: rect.y + 'px', width: rect.w + 'px', height: rect.h + 'px' }
const axes = ['move', 'x', 'y']
const dimension = axis => axis === 'x' ? 'w' : 'h'
const name = (key, axis) => axis === 'move' ? '移动' + writingPanels[key].label
  : '调整' + writingPanels[key].label + (axis === 'x' ? '宽度' : '高度')
const capsuleLabel = key => key === 'directory' ? `展开章节栏，共 ${chapterCount.value} 章，可拖动位置`
  : '展开批注栏，可拖动位置'
const round = value => Math.round(value)
let start
let observer

// 主窗和独立窗均由同一个父容器承载浮栏与编辑器。只移动正文列，测量层自身不受影响。
watchEffect(onCleanup => {
  const host = layer.value?.parentElement
  if (!host) return
  const space = writingSpace(size.value, panels.value)
  const axes = ['left', 'right', 'top']
  for (const axis of axes) host.style.setProperty('--writing-' + axis, space[axis] + 'px')
  onCleanup(() => {
    for (const axis of axes) host.style.removeProperty('--writing-' + axis)
  })
})

function measure() {
  const { width, height } = layer.value.getBoundingClientRect()
  const w = Math.floor(width), h = Math.floor(height)
  if (w === size.value.w && h === size.value.h) return
  cancel()
  size.value = { w, h }
}
function begin(key, axis) {
  measure()
  const rect = arranged.value[key]
  if (!rect || rect.drawer) return
  const area = writingSpace(size.value, arranged.value)
  const reserve = Math.min(area.width, preferredWritingWidth(viewport.value, ui.latentWritingLayout, axis))
  start = { rect, other: arranged.value[otherKey(key)], axis, reserve }
}
function move(delta) {
  if (!start) return
  const { rect, other, axis, reserve } = start
  if (axis === 'move') {
    const next = placeWritingRect({ ...rect, x: rect.x + delta.x, y: rect.y + delta.y }, other, size.value, reserve)
    if (next) preview.value = { ...rect, ...next }
  } else preview.value = resizeWritingPanel(rect, other, size.value, dimension(axis), delta[axis], reserve)
}
function cancel() {
  start = null
  preview.value = null
}
function end() {
  const rect = preview.value
  if (rect && start) {
    const patch = writingPanelPatch(start.rect, rect, size.value, start.axis)
    if (patch) {
      if (start.axis === 'x') requested.value = { key: rect.key, ...size.value }
      const pending = preview.value
      start = null
      ui.saveLatentWritingLayout(pref(rect.key, rect.open), patch).finally(() => {
        if (preview.value === pending) preview.value = null
      })
      return
    }
  }
  cancel()
}
function nudge(key, axis, delta) {
  begin(key, axis)
  move(delta)
  end()
}
function reset(key, axis, open) {
  const patch = axis === 'move' ? { x: undefined, y: undefined }
    : axis === 'x' ? { w: undefined, x: undefined } : { h: undefined, y: undefined }
  ui.saveLatentWritingLayout(pref(key, open), patch)
}
async function open(key) {
  requested.value = { key, ...size.value }
  const setting = key === 'directory' ? 'sidePanelOpen' : 'rightPanelOpen'
  if (!ui[setting]) await ui.setPref(setting, true)
  await nextTick()
  layer.value?.querySelector('#' + id(key) + ' .side-fold, #' + id(key) + ' .rp-fold')?.focus({ preventScroll: true })
}

function dismissDrawer(event) {
  if (event.defaultPrevented || event.isComposing || !panels.value[priority.value]?.drawer) return
  event.preventDefault()
  const key = priority.value
  requested.value = null
  nextTick(() => layer.value?.querySelector('[aria-controls="' + id(key) + '"]')?.focus({ preventScroll: true }))
}

watch(visible, (next, previous) => {
  if (!next[requested.value?.key]) requested.value = null
  for (const key of Object.keys(writingPanels)) {
    if (next[key] && previous[key] === false) requested.value = { key, ...size.value }
  }
  if (next.directory !== previous.directory || next.notes !== previous.notes) cancel()
})
onMounted(() => {
  observer = new ResizeObserver(measure)
  observer.observe(layer.value)
  window.addEventListener('resize', measure)
  measure()
})
onBeforeUnmount(() => {
  observer?.disconnect()
  window.removeEventListener('resize', measure)
})
</script>

<template>
  <div ref="layer" class="writing-float-layer" @keydown.esc="dismissDrawer">
    <template v-for="(meta, key) in writingPanels" :key="key">
      <!-- 临时收起时保留批注草稿、目录检索和滚动位置。 -->
      <div v-if="visible[key]" v-show="panels[key]?.open" :id="id(key)" class="writing-float-panel"
        :class="{ 'is-drawer': panels[key]?.drawer }" :style="style(panels[key])">
        <div v-if="panels[key]?.open && !panels[key].drawer" class="writing-float-chrome">
          <WritingLayoutHandle v-for="axis in axes" :key="axis" :axis="axis" :label="name(key, axis)"
            :controls="id(key)" :value="axis === 'move' ? undefined : round(panels[key][dimension(axis)])"
            :min="axis === 'move' ? undefined : Math.min(panels[key][dimension(axis)], axis === 'x' ? meta.minW : meta.minH)"
            :max="axis === 'move' ? undefined : size[dimension(axis)]"
            @start="begin(key, axis)" @move="move" @end="end" @cancel="cancel"
            @nudge="nudge(key, axis, $event)" @reset="reset(key, axis, true)" />
        </div>
        <slot :name="key" />
      </div>
      <WritingLayoutHandle v-if="panels[key] && !panels[key].open" axis="move" capsule class="writing-float-capsule"
        :style="style(panels[key])" :controls="id(key)" :label="capsuleLabel(key)"
        @start="begin(key, 'move')" @move="move" @end="end" @cancel="cancel"
        @nudge="nudge(key, 'move', $event)" @reset="reset(key, 'move', false)" @activate="open(key)">
        <span class="writing-capsule-text">{{ meta.capsule }}</span>
        <span v-if="key === 'directory'" class="writing-capsule-count">{{ chapterCount }}</span>
      </WritingLayoutHandle>
    </template>
  </div>
</template>
