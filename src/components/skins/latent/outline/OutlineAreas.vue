<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { areaPath, projectAreas, renameArea, startAreaMove, unpackArea } from './outline-areas.js'

const props = defineProps({
  board: Object,
  scopeId: { type: String, default: null },
  cards: { type: Array, default: () => [] },
  closedIds: { type: Array, default: () => [] },
  projection: Object,
  pickedIds: { type: [Array, Set], default: () => [] },
  disabled: Boolean,
  zoom: { type: Number, default: 1 }
})
const emit = defineEmits(['preview', 'commit', 'cancel', 'toggle', 'locate'])
const view = computed(
  () => props.projection ?? projectAreas(props.board, props.scopeId, props.cards, props.closedIds)
)
const picked = computed(() => new Set(props.pickedIds))
const hover = ref(null),
  moving = ref(null),
  editing = ref(null),
  menu = ref(null)
const lit = (id) =>
  picked.value.has(id) || [hover.value, moving.value, editing.value?.id, menu.value].includes(id)
const position = (r) => ({ left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' })
// non-scaling-stroke 只抵消 SVG 内部缩放，外层 .om-inner 的 CSS 缩放在这里抵消。
function rimStyle(r) {
  const z = props.zoom || 1
  return { ...position(r), width: r.w * z + 'px', height: r.h * z + 'px', transform: 'scale(' + 1 / z + ')' }
}
const localArea = (id) => props.board?.areas.find((a) => a.id === id && (a.scopeId ?? null) === props.scopeId)
const stats = ({ rows, cols, nodes, children }) =>
  [rows && rows + ' 横栏', cols && cols + ' 纵栏', nodes && nodes + ' 模块', children && children + ' 子区域']
    .filter(Boolean)
    .join(' · ')

let editor, drag
function finishName() {
  const draft = editing.value
  if (!draft || draft.composing) return
  editing.value = null
  if (props.disabled || !localArea(draft.id)) return
  const board = renameArea(props.board, draft.id, draft.text)
  if (board !== props.board) emit('commit', { board, nodePatch: [], ...(draft.fresh ? { fresh: true } : {}) })
}
function nameKey(event) {
  if (event.isComposing || event.keyCode === 229 || editing.value?.composing) return
  if (event.key === 'Enter') {
    event.preventDefault()
    finishName()
  } else if (event.key === 'Escape') {
    event.preventDefault()
    editing.value = null
  }
}
async function rename(id, fresh = false) {
  menu.value = null
  if (props.disabled || drag) return
  if (editing.value?.id !== id) finishName()
  // 创建命令可在父组件更新 props 前调用。
  if (!localArea(id)) await nextTick()
  const area = localArea(id)
  if (!area || props.disabled) return
  const parents = areaPath(props.board, id).slice(0, -1)
  for (const parent of parents) if (props.closedIds.includes(parent)) emit('toggle', parent)
  editing.value = { id, text: area.title, fresh, composing: false }
  await nextTick()
  if (editing.value?.id !== id) return
  if (!editor) {
    editing.value = null
    return
  }
  editor.focus({ preventScroll: true })
  editor.select()
}
function unpack(id) {
  menu.value = null
  if (props.disabled || drag || !localArea(id)) return
  editing.value = null
  const board = unpackArea(props.board, id)
  if (board !== props.board) emit('commit', { board, nodePatch: [] })
}
defineExpose({ rename, unpack })

function showMenu(id) {
  if (!props.disabled && !drag) menu.value = menu.value === id ? null : id
}
function action(type, id) {
  menu.value = null
  if (!props.disabled && !drag) emit(type, id)
}
function down(e, id) {
  if (props.disabled || drag || editing.value || e.button !== 0 || !localArea(id)) return
  e.preventDefault()
  const el = e.currentTarget
  el.setPointerCapture(e.pointerId)
  drag = {
    id,
    el,
    pointer: e.pointerId,
    x: e.clientX,
    y: e.clientY,
    zoom: props.zoom || 1,
    move: startAreaMove(props.board, id, props.cards)
  }
}
function release() {
  const snapshot = drag
  drag = null
  moving.value = null
  if (snapshot.el.hasPointerCapture(snapshot.pointer)) snapshot.el.releasePointerCapture(snapshot.pointer)
  return snapshot
}
function track(e, end = false) {
  if (!drag || e.pointerId !== drag.pointer) return
  const dx = e.clientX - drag.x,
    dy = e.clientY - drag.y
  if (!moving.value && Math.hypot(dx, dy) < 4) {
    if (end) rename(release().id)
    return
  }
  moving.value = drag.id
  const result = drag.move(dx / drag.zoom, dy / drag.zoom)
  if (!end) return emit('preview', result)
  release()
  if (!dx && !dy) emit('cancel')
  else emit('commit', result)
}
function cancelDrag(e) {
  if (!drag || (e && e.pointerId !== drag.pointer)) return
  release()
  emit('cancel')
}
function reset() {
  cancelDrag()
  menu.value = hover.value = editing.value = null
}
function outside(e) {
  if (editing.value && e.target !== editor) finishName()
  if (!e.target.closest?.('.area-menu, .area-more')) menu.value = null
}
function escape(e) {
  if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229 || editing.value?.composing) return
  if (!drag && !menu.value && !editing.value) return
  e.stopPropagation()
  e.preventDefault()
  reset()
}
watch(
  [() => props.board?.workId, () => props.board?.revision, () => props.scopeId, () => props.disabled],
  reset
)
watch(
  () => view.value.areas,
  (areas) => {
    const visible = (id) => areas.some((a) => a.id === id)
    if (drag && !visible(drag.id)) cancelDrag()
    if (editing.value && !visible(editing.value.id)) editing.value = null
    if (menu.value && !visible(menu.value)) menu.value = null
  }
)
onMounted(() => {
  if (typeof window === 'undefined') return
  window.addEventListener('pointerdown', outside, true)
  window.addEventListener('keydown', escape, true)
  window.addEventListener('blur', reset)
})
onBeforeUnmount(() => {
  reset()
  if (typeof window === 'undefined') return
  window.removeEventListener('pointerdown', outside, true)
  window.removeEventListener('keydown', escape, true)
  window.removeEventListener('blur', reset)
})
</script>

<template>
  <template v-for="g in view.areas" :key="g.id">
    <svg
      v-if="!g.card"
      aria-hidden="true"
      class="area-bound"
      :data-bound="g.id"
      :class="{ nested: g.depth, lit: lit(g.id) }"
      :style="rimStyle(g.outline)"
      :viewBox="[0, 0, g.outline.w, g.outline.h].join(' ')"
    >
      <rect
        :width="g.outline.w"
        :height="g.outline.h"
        :rx="g.depth ? 15 : 19"
        vector-effect="non-scaling-stroke"
      />
    </svg>
    <div
      class="area-label"
      :data-area-id="g.id"
      :style="position(g.card || g.titleRect)"
      :class="{
        nested: g.depth,
        lit: lit(g.id),
        packed: g.card,
        disabled,
        active: menu === g.id || editing?.id === g.id
      }"
      @pointerenter="hover = g.id"
      @pointerleave="hover = null"
      @pointerdown.stop="down($event, g.id)"
      @pointermove="track($event)"
      @pointerup="track($event, true)"
      @lostpointercapture="cancelDrag"
      @pointercancel="cancelDrag"
      @mousedown.stop
      @click.stop
      @dblclick.stop
      @contextmenu.stop.prevent="showMenu(g.id)"
    >
      <div class="area-head">
        <button
          class="area-toggle"
          type="button"
          :disabled="disabled"
          :aria-expanded="!g.card"
          :aria-label="(g.card ? '展开' : '收起') + g.title"
          @pointerdown.stop
          @click.stop="action('toggle', g.id)"
        >
          <span aria-hidden="true"></span>
        </button>
        <input
          v-if="editing?.id === g.id"
          :ref="(el) => (editor = el)"
          class="area-name"
          aria-label="区域名称"
          :value="editing.text"
          @input="editing.text = $event.target.value"
          @compositionstart="editing.composing = true"
          @compositionend="editing.composing = false"
          @keydown.stop="nameKey"
          @blur="finishName"
          @pointerdown.stop
          @contextmenu.stop
        />
        <strong
          v-else
          :title="g.title"
          role="button"
          :tabindex="disabled ? -1 : 0"
          @keydown.enter.stop.prevent="rename(g.id)"
          @keydown.space.stop.prevent="rename(g.id)"
          @keydown.f2.stop.prevent="rename(g.id)"
          >{{ g.title }}</strong
        >
        <button
          class="area-more"
          type="button"
          :disabled="disabled"
          :aria-label="g.title + '的更多操作'"
          :aria-expanded="menu === g.id"
          @pointerdown.stop
          @click.stop="showMenu(g.id)"
        >
          ⋯
        </button>
      </div>
      <template v-if="g.card">
        <small v-if="g.counts">{{ stats(g.counts) }}</small>
        <div class="area-story">{{ g.description }}</div>
      </template>
      <div
        v-if="menu === g.id"
        class="area-menu"
        :style="{ transform: 'scale(' + 1 / (zoom || 1) + ')' }"
        @pointerdown.stop
        @contextmenu.stop.prevent
      >
        <button type="button" @click="rename(g.id)">重命名</button>
        <button type="button" @click="action('locate', g.id)">定位区域</button>
        <button type="button" @click="unpack(g.id)">解除这一层打包</button>
      </div>
    </div>
  </template>
</template>

<style scoped>
.area-bound,
.area-label {
  position: absolute;
  --area-tone: #f5ca89;
  --area-ink: #ffe2b1;
  --area-surface: #342d39;
}
.nested {
  --area-tone: #88ddce;
  --area-ink: #b7ece0;
}
body[data-ns-panel-theme='light'] .area-bound,
body[data-ns-panel-theme='light'] .area-label {
  --area-tone: #956020;
  --area-ink: #694b2e;
  --area-surface: #fff9ed;
}
body[data-ns-panel-theme='light'] .nested {
  --area-tone: #217c72;
  --area-ink: #205e57;
  --area-surface: #edf9f5;
}
.area-bound {
  overflow: visible;
  transform-origin: 0 0;
  z-index: -1;
  pointer-events: none;
}
.area-bound rect {
  stroke: var(--area-tone);
  stroke-width: 1.5px;
  stroke-opacity: 0.76;
  fill: var(--area-tone);
  fill-opacity: 0.032;
  pointer-events: none;
  transition:
    stroke-width 140ms,
    stroke-opacity 140ms,
    fill-opacity 140ms;
}
.area-bound.nested rect {
  stroke-width: 1.25px;
  stroke-opacity: 0.72;
  fill-opacity: 0.018;
}
.area-bound.lit rect {
  stroke-width: 2.25px;
  stroke-opacity: 1;
  fill-opacity: 0.065;
}
.area-label {
  box-sizing: border-box;
  z-index: 8;
  touch-action: none;
  user-select: none;
  cursor: grab;
  background: color-mix(in srgb, var(--area-surface) 88%, transparent);
  backdrop-filter: blur(12px);
  color: var(--area-ink);
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--area-tone) 54%, transparent);
  box-shadow: 0 3px 9px #1b121e16;
  font: 600 15px/1.25 var(--serif, 'Noto Serif SC', SimSun, serif);
}
.area-label:active {
  cursor: grabbing;
}
.area-label.active {
  z-index: 35;
}
.area-label.disabled {
  pointer-events: none;
}
.area-label.lit,
.area-label:focus-within {
  border-color: var(--area-tone);
  outline: 2px solid color-mix(in srgb, var(--area-tone) 20%, transparent);
}
.area-head {
  display: flex;
  align-items: center;
  gap: 4px;
  padding-inline: 4px;
  height: 100%;
}
.area-label button {
  border: 0;
  background: transparent;
  cursor: pointer;
  color: inherit;
  padding: 0;
  border-radius: 6px;
  font: inherit;
}
.area-head button {
  flex: none;
  width: 20px;
  height: 21px;
  display: grid;
  place-items: center;
}
.area-label button:hover {
  background: color-mix(in srgb, var(--area-tone) 18%, transparent);
}
.area-toggle span {
  width: 6px;
  height: 6px;
  border: solid currentColor;
  border-width: 0 1.6px 1.6px 0;
  transform: translateY(-2px) rotate(45deg);
}
.packed .area-toggle span {
  transform: rotate(-45deg);
}
.area-head strong,
.area-head input {
  min-width: 0;
  flex: 1;
  font: inherit;
}
.area-head strong,
.area-label small,
.area-story {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.area-head .area-name {
  padding: 0 2px;
  border: 0;
  border-radius: 3px;
  background: color-mix(in srgb, var(--area-tone) 14%, transparent);
  outline: 1px solid var(--area-tone);
  color: inherit;
  user-select: text;
}
.area-label.packed {
  font-size: 18px;
  padding: 7px 10px;
  border-radius: 14px;
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--area-surface) 86%, var(--area-tone)),
    var(--area-surface)
  );
  box-shadow:
    0 -5px 0 -2px color-mix(in srgb, var(--area-surface) 72%, var(--area-tone)),
    0 -8px 0 -4px var(--area-surface),
    0 5px 18px #120e162f;
}
.packed .area-head {
  height: 32px;
  padding: 0;
  gap: 8px;
}
.area-label small,
.area-story {
  display: block;
  font: 13px/22px var(--sans, sans-serif);
  padding-inline: 2px;
}
.area-label small {
  opacity: 0.84;
  font-size: 12px;
}
.area-menu {
  position: absolute;
  top: calc(100% + 5px);
  right: 0;
  transform-origin: top right;
  width: 148px;
  padding: 5px;
  border: 1px solid color-mix(in srgb, var(--area-tone) 46%, transparent);
  border-radius: 10px;
  background: var(--area-surface);
  box-shadow: 0 6px 20px #120e1636;
  font: 13px/1.5 var(--sans, sans-serif);
}
.area-menu button {
  display: block;
  text-align: left;
  width: 100%;
  padding: 6px 9px;
}
</style>
