<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import OIcon from '../../../OIcon.vue'
import { useWorkStore } from '../../../../stores/work'
import { useUiStore } from '../../../../stores/ui'
import { readerImageSource } from '../../../../services/reader-images.js'
import { galleryCaption } from './reading-gallery.js'

const props = defineProps({
  item: { type: Object, required: true },
  position: Number, count: Number, editable: Boolean, showLocate: Boolean
})
const emit = defineEmits(['close', 'step', 'locate', 'change'])
const work = useWorkStore(), ui = useUiStore()
const dialog = ref(null), stage = ref(null), photo = ref(null), widthInput = ref(null)
const source = ref(''), failed = ref(false), mode = ref(''), displayWidth = ref(360)
const zoom = ref(1), x = ref(0), y = ref(0)
const imageStyle = computed(() => ({ transform: `translate(${x.value}px, ${y.value}px) scale(${zoom.value})` }))
const widthValid = computed(() => Number.isInteger(displayWidth.value) && displayWidth.value >= 40 && displayWidth.value <= 1600)
let drag = null

function fit() {
  drag = null
  x.value = y.value = 0
  zoom.value = 1
}
function move(left, top) {
  const el = photo.value, pane = stage.value
  if (!el || !pane) return
  const maxX = Math.max(0, (el.clientWidth * zoom.value - pane.clientWidth) / 2)
  const maxY = Math.max(0, (el.clientHeight * zoom.value - pane.clientHeight) / 2)
  x.value = Math.max(-maxX, Math.min(maxX, left))
  y.value = Math.max(-maxY, Math.min(maxY, top))
}
function scale(factor, event) {
  if (!photo.value) return
  const before = zoom.value
  zoom.value = Math.max(.25, Math.min(8, before * factor))
  const ratio = zoom.value / before
  const rect = stage.value.getBoundingClientRect()
  const px = event ? event.clientX - rect.left - rect.width / 2 : 0
  const py = event ? event.clientY - rect.top - rect.height / 2 : 0
  move(px + (x.value - px) * ratio, py + (y.value - py) * ratio)
}
function startDrag(event) {
  if (event.button !== 0 || zoom.value <= 1) return
  event.currentTarget.setPointerCapture(event.pointerId)
  drag = { id: event.pointerId, x: event.clientX - x.value, y: event.clientY - y.value }
}
function dragPhoto(event) {
  if (drag?.id === event.pointerId) move(event.clientX - drag.x, event.clientY - drag.y)
}

watch(() => props.item, async (item, _, cleanup) => {
  let stale = false
  cleanup(() => { stale = true })
  mode.value = ''
  failed.value = false
  source.value = ''
  fit()
  if (item.hidden) return
  try {
    const url = await readerImageSource(item, work)
    if (!stale) {
      source.value = url || ''
      failed.value = !url
    }
  } catch {
    if (!stale) failed.value = true
  }
}, { immediate: true })

function resize() {
  mode.value = 'width'
  displayWidth.value = props.item.width || Math.max(40, Math.min(800, photo.value?.naturalWidth || 360))
  nextTick(() => widthInput.value?.select())
}
function step(delta) {
  if (props.count > 1) emit('step', delta)
}
function close() {
  dialog.value?.close()
  emit('close')
}
function commit(patch) {
  if (!props.editable || props.position < 0 || (patch.width != null && !widthValid.value)) return
  dialog.value?.close()
  emit('change', props.item, patch)
}
function locate() {
  dialog.value?.close()
  emit('locate', props.item)
}
function escape() {
  if (mode.value) mode.value = ''
  else close()
}
// 先于设定侧栏和工作台的快捷键处理。对话框内的 Tab、按钮和数值输入仍使用原生行为。
function onKey(event) {
  if (!dialog.value?.open || (event.target !== document.body && !dialog.value.contains(event.target))) return
  event.stopImmediatePropagation()
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Escape') {
    event.preventDefault()
    if (!event.repeat) escape()
    return
  }
  if (mode.value || event.altKey || event.ctrlKey || event.metaKey) return
  if (event.key === 'ArrowLeft') step(-1)
  else if (event.key === 'ArrowRight') step(1)
  else if (event.key === '+' || event.key === '=') scale(1.25)
  else if (event.key === '-') scale(.8)
  else if (event.key === '0') fit()
  else return
  event.preventDefault()
}
onMounted(() => {
  dialog.value.showModal()
  window.addEventListener('keydown', onKey, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey, true)
  dialog.value?.close()
})
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="reading-viewer" :style="ui.rootStyle" aria-label="查看插图"
      @cancel.prevent="escape" @click.self="close">
      <header>
        <OIcon name="image" :size="16" />
        <span class="rv-source" :title="galleryCaption(item)">{{ galleryCaption(item) }}</span>
        <span class="rv-index" aria-live="polite">{{ position + 1 }} / {{ count }}</span>
        <button v-if="showLocate && !item.hidden" type="button" class="rv-locate" title="定位原文" aria-label="定位原文" @click="locate">
          <OIcon name="map-pin" /><span>定位原文</span>
        </button>
        <button type="button" autofocus class="rv-close" aria-label="关闭图片预览" title="关闭图片预览（Esc）" @click="close">
          <OIcon name="close" :size="19" />
        </button>
      </header>
      <div class="rv-stage">
        <div ref="stage" class="rv-media" @wheel.prevent="scale($event.deltaY > 0 ? .86 : 1 / .86, $event)" @click.self="close">
          <img v-if="source && !failed" :key="source" ref="photo" referrerpolicy="no-referrer" :src="source" :alt="item.alt || galleryCaption(item)"
            :class="{ pannable: zoom > 1 }" :style="imageStyle" draggable="false" @error="failed = true"
            @pointerdown="startDrag" @pointermove="dragPhoto" @lostpointercapture="drag = null"
            @dblclick="zoom === 1 ? scale(2, $event) : fit()" />
          <p v-else role="status">{{ item.hidden ? '此处图片已隐藏' : failed ? '图片暂时不可用' : '正在载入图片…' }}</p>
        </div>
        <template v-if="count > 1">
          <button type="button" class="rv-prev" title="上一张（←）" aria-label="上一张图片" @click="step(-1)"><OIcon name="back" :size="20" /></button>
          <button type="button" class="rv-next" title="下一张（→）" aria-label="下一张图片" @click="step(1)"><OIcon name="arrow-right" :size="20" /></button>
        </template>
      </div>
      <footer>
        <form v-if="editable && mode === 'width'" @submit.prevent="commit({ width: displayWidth })">
          <label>正文宽度 <input ref="widthInput" v-model.number="displayWidth" type="number" min="40" max="1600" step="1" required /> px</label>
          <button type="submit" class="rv-apply" :disabled="!widthValid">应用尺寸</button>
          <button v-if="item.width" type="button" @click="commit({ width: null })">默认尺寸</button>
          <button type="button" @click="mode = ''">取消</button>
        </form>
        <div v-else-if="editable && mode === 'remove'" class="rv-tools">
          <span>仅移除此处插图</span>
          <button type="button" @click="mode = ''">取消</button>
          <button type="button" class="rv-remove" @click="commit({ remove: true })">确认移除</button>
        </div>
        <template v-else>
          <div v-if="source && !failed" class="rv-tools">
            <button type="button" aria-label="缩小预览" :disabled="zoom <= .25" @click="scale(.8)"><OIcon name="minus" /></button>
            <button type="button" class="rv-fit" title="适应窗口（0）" @click="fit"><OIcon name="fit" />{{ Math.round(zoom * 100) }}%</button>
            <button type="button" aria-label="放大预览" :disabled="zoom >= 8" @click="scale(1.25)"><OIcon name="plus" /></button>
          </div>
          <div v-if="editable" class="rv-tools">
            <button v-if="!item.hidden && !failed" type="button" class="rv-width" @click="resize">正文尺寸</button>
            <button type="button" class="rv-hide" @click="commit({ hidden: !item.hidden })">{{ item.hidden ? '恢复显示' : '隐藏' }}</button>
            <button type="button" class="rv-remove" @click="mode = 'remove'"><OIcon name="trash" :size="14" />移除</button>
          </div>
        </template>
      </footer>
    </dialog>
  </Teleport>
</template>

<style scoped>
.reading-viewer {
  box-sizing: border-box;
  position: fixed;
  inset: 0;
  width: min(1440px, calc(100vw - 48px));
  height: calc(100dvh - 72px);
  max-height: none;
  max-width: none;
  margin: auto;
  padding: 0;
  border: 1px solid var(--panel-line);
  border-radius: 18px;
  color: var(--panel-ink);
  background: var(--panel-raised);
  font: 13px/1.5 var(--ui-font, sans-serif);
  font-variant-numeric: tabular-nums;
  box-shadow: var(--panel-shadow);
  overflow: hidden;
  overscroll-behavior: contain;
  -webkit-app-region: no-drag;
}
.reading-viewer[open] { display: flex; flex-direction: column }
.reading-viewer::backdrop { background: rgb(9 8 15 / .76) }
.reading-viewer :is(header, footer, form, .rv-tools, label) {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex: none;
}
.reading-viewer :is(header, footer) { padding: 9px 14px; gap: 12px }
.reading-viewer :is(footer, form, .rv-tools) { flex-wrap: wrap; max-width: 100% }
.reading-viewer footer:empty { display: none }
.rv-source { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.rv-index { color: var(--panel-quiet); white-space: nowrap }
.reading-viewer button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-width: 32px;
  min-height: 32px;
  padding: 5px 9px;
  border-radius: 9px;
  background: transparent;
  border: 0;
  font: inherit;
  color: inherit;
  cursor: pointer;
}
.reading-viewer button:enabled:hover { background: var(--panel-hover) }
.reading-viewer button:focus-visible { outline: 2px solid var(--panel-accent); outline-offset: -2px }
.reading-viewer button:disabled { opacity: .4; cursor: default }
.reading-viewer .rv-apply { background: var(--panel-active); color: var(--panel-accent) }
.reading-viewer .rv-remove { color: var(--panel-danger) }
.reading-viewer input {
  width: 86px;
  padding: 5px;
  border: 1px solid var(--panel-line);
  border-radius: 7px;
  font: inherit;
  color: inherit;
  background: var(--panel-base);
}
.rv-stage { position: relative; flex: 1; min-height: 0 }
.rv-media {
  display: grid;
  place-items: center;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  overflow: hidden;
  position: absolute;
  inset: 0;
  background: var(--panel-base);
}
.rv-media img { max-width: 100%; max-height: 100%; object-fit: contain; touch-action: none; user-select: none; cursor: zoom-in }
.rv-media img.pannable { cursor: grab }
.rv-media img.pannable:active { cursor: grabbing }
.rv-stage button {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  background: var(--panel-card);
  color: var(--panel-ink);
  border-radius: 50%;
  width: 38px;
  height: 38px;
  padding: 0;
  border: 1px solid var(--panel-line);
  box-shadow: var(--panel-shadow);
}
.rv-stage button:enabled:hover { background: var(--panel-raised) }
.rv-prev { left: 14px }
.rv-next { right: 14px }
.rv-fit { min-width: 70px }
@media (max-width: 600px) {
  .reading-viewer { width: calc(100vw - 16px); height: calc(100dvh - 40px); border-radius: 12px }
  .reading-viewer :is(header, footer) { padding: 7px; gap: 5px }
  .rv-locate span { display: none }
  .rv-stage button { width: 32px; height: 32px }
  .rv-prev { left: 6px }
  .rv-next { right: 6px }
}
</style>
