<script setup>
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import {
  ROW_HEAD,
  COL_HEAD,
  visibleBandRect,
  addBand,
  assignBandAxes,
  bandStyle,
  editBand,
  hitBands,
  previewBandTransform,
  projectFoldedCells,
  releaseBand
} from './outline-bands.js'

const props = defineProps({
  board: { type: Object, required: true },
  scopeId: { type: String, default: null },
  cards: { type: Array, required: true },
  nodes: { type: Array, required: true },
  zoom: { type: Number, default: 1 },
  multi: Boolean,
  dropZone: Object,
  folded: { type: Array, default: () => [] },
  pickedIds: { type: Array, default: () => [] },
  hiddenBands: { type: Array, default: () => [] },
  point: { type: Function, required: true },
  disabled: Boolean
})
const emit = defineEmits(['preview', 'commit', 'fold', 'reveal', 'cancel', 'area-action', 'pick-band'])
const directions = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']
const axes = { row: '横栏', col: '纵栏' }
const fonts = { serif: 'SimSun, serif', sans: '"Microsoft YaHei", sans-serif', mono: 'monospace' }
const areaActions = { locate: '定位', rename: '改名', toggle: '收展', unpack: '解除打包' }
const blocked = computed(() => props.disabled || props.board?.version !== 1)
const local = (b) => b.scopeId === props.scopeId
const managerBands = computed(() => props.board?.bands?.filter(local) || [])
const areas = computed(() => props.board?.areas?.filter(local) || [])
const folded = computed(() => new Set(props.folded))
const hidden = computed(() => new Set(props.hiddenBands))
const current = shallowRef(null)
const hot = ref('')
const board = computed(() => current.value?.board ?? props.board)
const visible = computed(() => (board.value?.bands || []).filter((b) => local(b) && !hidden.value.has(b.id)))
const pins = computed(
  () =>
    projectFoldedCells(board.value, props.scopeId, props.cards, props.folded, props.nodes, props.hiddenBands)
      .pins
)
const names = computed(() => new Map(props.nodes.map((n) => [n.id, label(n)])))
function label(n) {
  return n?.title?.trim() || n?.text?.trim().slice(0, 32) || '未命名模块'
}
function box(r) {
  return { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' }
}
function paint(b) {
  const s = bandStyle(b.axis, b.style)
  return {
    '--ink': s.color,
    '--font': fonts[s.font],
    '--size': s.size + 'px',
    '--fill': 'color-mix(in srgb, ' + s.fill + ' ' + s.opacity + '%, transparent)',
    '--rule': s.weight + 'px ' + s.line + ' color-mix(in srgb, ' + s.stroke + ' 58%, transparent)',
    '--radius': s.radius + 'px'
  }
}
function bandBox(b) {
  return [box(visibleBandRect(b, folded.value.has(b.id))), paint(b)]
}

let drag = null
const moving = ref('')
const readout = shallowRef(null)
function finishDrag() {
  const d = drag
  drag = null
  current.value = null
  moving.value = ''
  readout.value = null
  if (d) {
    d.listeners.abort()
    if (d.target.hasPointerCapture?.(d.pointer)) d.target.releasePointerCapture(d.pointer)
  }
  return d
}
function cancelDrag() {
  if (finishDrag()?.moved) emit('cancel')
}
function selectHead(e, b) {
  if (!props.multi && !e.shiftKey && !e.ctrlKey && !e.metaKey) return false
  if (!blocked.value) emit('pick-band', b.id)
  return true
}
function layerKey(e) {
  if (!panel.value && !drag && props.multi &&
      (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g'))) return
  e.stopPropagation()
}
function begin(e, b, dir = '') {
  if (blocked.value || drag || e.button !== 0 || e.isPrimary === false) return
  e.preventDefault()
  closeTrace()
  if (!dir && selectHead(e, b)) return
  const target = e.currentTarget
  const listeners = new AbortController()
  const view = target.ownerDocument.defaultView
  hot.value = b.id
  drag = {
    b,
    dir,
    target,
    pointer: e.pointerId,
    listeners,
    moved: false,
    start: props.point(e),
    folded: folded.value.has(b.id),
    viewport: dir && target.closest?.('.oc-canvas')?.getBoundingClientRect(),
    x: e.clientX,
    y: e.clientY,
    snapshot: {
      board: props.board,
      scopeId: props.scopeId,
      cards: props.cards.map((c) => ({ ...c, n: { ...c.n } }))
    }
  }
  target.setPointerCapture(e.pointerId)
  view.addEventListener('blur', cancelDrag, { signal: listeners.signal })
  view.addEventListener(
    'keydown',
    (ev) => {
      if (ev.key === 'Escape' && !ev.isComposing) {
        ev.preventDefault()
        ev.stopImmediatePropagation()
        cancelDrag()
      }
    },
    { capture: true, signal: listeners.signal }
  )
}

function move(e) {
  const d = drag
  if (!d || d.pointer !== e.pointerId) return
  if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return
  const point = props.point(e)
  const dx = point.x - d.start.x,
    dy = point.y - d.start.y
  if (dx === d.dx && dy === d.dy) return
  d.dx = dx
  d.dy = dy
  d.moved = true
  moving.value = d.b.id
  const { board, nodePatch, limited } = previewBandTransform(d.snapshot, {
    bandId: d.b.id,
    dir: d.dir,
    dx,
    dy
  })
  if (d.dir) {
    const r = board.bands.find((b) => b.id === d.b.id).rect
    // 读数贴近拖动边，在画布边缘向内让位，保持屏幕字号。
    const z = props.zoom || 1
    const v = d.viewport
    const pad = limited ? 106 : 64
    const x = v ? Math.max(v.left + pad, Math.min(v.right - pad, e.clientX)) : e.clientX
    const y = v && e.clientY < v.top + 54 ? 34 : -34
    readout.value = {
      text: Math.round(r.w) + ' × ' + Math.round(r.h) + (limited ? ' · 已到可读下限' : ''),
      style: {
        left: point.x + (x - e.clientX) / z + 'px',
        top: point.y + y / z + 'px',
        transform: 'translate(-50%, -50%) scale(' + 1 / z + ')'
      }
    }
  }
  current.value = { board, nodePatch }
  emit('preview', current.value)
}
function end(e) {
  if (!drag || drag.pointer !== e.pointerId) return
  move(e)
  const result = current.value
  const d = finishDrag()
  if (!d) return
  if (!d.moved && !d.dir) edit(d.b)
  else if (d.moved) {
    if (blocked.value || result.board === d.snapshot.board) emit('cancel')
    else emit('commit', result)
  }
}
function lost(e) {
  if (drag?.pointer === e.pointerId) cancelDrag()
}

const dialog = ref(null)
const panel = ref('')
const draft = ref({})
const selectedCard = computed(() => props.cards.find((c) => c.id === draft.value.id))
const headings = { manage: '分栏管理', edit: '文字与外观', assign: '分栏归属', remove: '删除分栏' }
function show(page, data = {}) {
  if (blocked.value) return
  cancelDrag()
  closeTrace()
  draft.value = data
  panel.value = page
  nextTick(() => {
    if (dialog.value && !dialog.value.open) dialog.value.showModal()
    dialog.value?.querySelector?.('[autofocus]')?.focus()
  })
}
function close() {
  dialog.value?.close()
  panel.value = ''
  draft.value = {}
}
function manage() {
  show('manage')
}
function edit(b) {
  show('edit', {
    id: b.id,
    axis: b.axis,
    title: b.title,
    subtitle: b.subtitle,
    note: b.note || '',
    style: bandStyle(b.axis, b.style)
  })
}
function assign(nodeId) {
  if (blocked.value || !props.cards.some((c) => c.id === nodeId)) return
  const m = props.board.members[nodeId]
  const form = { id: nodeId }
  for (const axis of Object.keys(axes)) {
    const key = axis + 'Id'
    form[key] = m?.manualAxes?.includes(axis) ? m[key] || '' : null
  }
  show('assign', form)
}
function commit(next) {
  if (blocked.value || next === props.board) return
  emit('commit', { board: next, nodePatch: [] })
}
function create(axis, rect) {
  if (blocked.value) return
  cancelDrag()
  const id = crypto.randomUUID()
  const next = addBand(props, axis, rect, id)
  if (next === props.board) return
  commit(next)
  nextTick(() => {
    const b = managerBands.value.find((b) => b.id === id)
    if (b && !panel.value) edit(b)
  })
  return id
}
function save() {
  if (blocked.value) return
  const form = draft.value
  let next = props.board
  if (panel.value === 'assign') {
    const c = selectedCard.value
    if (!c) return close()
    const manualAxes = Object.keys(axes).filter((axis) => form[axis + 'Id'] != null)
    const old = props.board.members[c.id]
    const prior = { ...old, manualAxes }
    for (const a of manualAxes) prior[a + 'Id'] = form[a + 'Id'] || null
    const ids = hitBands(managerBands.value, { x: c.x + c.w / 2, y: c.y + c.h / 2 }, prior)
    for (const axis of Object.keys(axes)) {
      if (!manualAxes.includes(axis) && !old?.manualAxes?.includes(axis))
        ids[axis + 'Id'] = old?.[axis + 'Id'] || null
    }
    next = assignBandAxes(next, props.scopeId, form.id, { ...ids, manualAxes })
  } else if (panel.value === 'edit') next = editBand(next, form.id, form)
  else if (panel.value === 'remove') next = releaseBand(next, form.id)
  close()
  commit(next)
}
function areaAction(action, id) {
  if (blocked.value) return
  close()
  emit('area-action', { action, id })
}
function fold(id) {
  if (!blocked.value && !drag) emit('fold', id)
}
defineExpose({ manage, assign, create })

const trace = ref(null)
const traceId = ref('')
const activePin = computed(() => pins.value.find((p) => p.id === traceId.value))
let leaveTimer
function keepTrace() {
  clearTimeout(leaveTimer)
}
function closeTrace() {
  keepTrace()
  trace.value?.hidePopover?.()
  traceId.value = ''
}
function leaveTrace() {
  keepTrace()
  leaveTimer = setTimeout(closeTrace, 240)
}
async function inspect(e, pin) {
  if (drag || blocked.value) return
  keepTrace()
  const rect = e.currentTarget.getBoundingClientRect()
  traceId.value = pin.id
  await nextTick()
  const el = trace.value
  if (!el) return
  el.showPopover()
  const x = Math.min(window.innerWidth - el.offsetWidth - 10, rect.left + rect.width / 2 - el.offsetWidth / 2)
  const y =
    rect.bottom + 6 + el.offsetHeight < window.innerHeight ? rect.bottom + 6 : rect.top - el.offsetHeight - 6
  el.style.left = Math.max(8, x) + 'px'
  el.style.top = Math.max(8, y) + 'px'
}
function reveal(id) {
  closeTrace()
  if (!blocked.value) emit('reveal', id)
}
function direction(pin, link) {
  if (link.fromPin === link.toPin) return '格内'
  if (link.arrows === '--') return '关联'
  if (link.arrows === '<->') return '双向'
  return pin.id === link.fromPin ? '后续' : '前因'
}
function reset() {
  cancelDrag()
  closeTrace()
  close()
  hot.value = ''
}
watch([() => props.board?.workId, () => props.scopeId, () => props.board?.revision, blocked], reset)
watch([hidden, folded], () => {
  if (drag && (hidden.value.has(drag.b.id) || folded.value.has(drag.b.id) !== drag.folded)) cancelDrag()
  if (!activePin.value) closeTrace()
})
onBeforeUnmount(reset)
</script>

<template>
  <div
    class="ob-layer"
    :class="{ blocked, multi, 'ob-sizing': !!readout }"
    :style="{
      '--handle': Math.min(22, Math.max(6, 10 / zoom)) + 'px',
      '--head-w': ROW_HEAD + 'px',
      '--head-h': COL_HEAD + 'px'
    }"
    @pointerdown.stop
    @mousedown.stop
    @click.stop
    @dblclick.stop
    @pointermove.stop="move"
    @pointerup.stop="end"
    @pointercancel.stop="lost"
    @lostpointercapture="lost"
    @contextmenu.prevent.stop
    @keydown="layerKey"
    @keyup.stop
    @wheel="(drag || panel || activePin) && $event.stopPropagation()"
  >
    <div
      v-for="b in visible"
      :key="b.id"
      class="ob-band"
      :data-band-id="b.id"
      :class="[
        b.axis,
        {
          enclosed: pickedIds.includes(b.id),
          folded: folded.has(b.id),
          hot: hot === b.id,
          moving: moving === b.id
        }
      ]"
      :style="bandBox(b)"
    >
      <div
        class="ob-head"
        :data-band-head="b.id"
        :title="[b.title, b.subtitle, b.note, multi ? '单击选择或取消 · Ctrl+G 打包' : '拖动移动 · 单击编辑 · Shift/Ctrl 单击多选'].filter(Boolean).join('\n')"
        @pointerenter="!moving && (hot = b.id)"
        @pointerdown="begin($event, b)"
        @contextmenu.prevent.stop="edit(b)"
      >
        <button
          type="button"
          class="ob-toggle"
          :aria-expanded="!folded.has(b.id)"
          :aria-label="(folded.has(b.id) ? '展开' : '收起') + b.title"
          @pointerdown.stop
          @click.stop="fold(b.id)"
        >
          {{ folded.has(b.id) ? '▸' : '▾' }}
        </button>
        <button
          type="button"
          class="ob-caption"
          :aria-pressed="multi ? pickedIds.includes(b.id) : undefined"
          @click="!$event.detail && !selectHead($event, b) && edit(b)"
        >
          <strong>{{ b.title || axes[b.axis] }}</strong>
          <small v-if="b.subtitle">{{ b.subtitle }}</small>
        </button>
      </div>
      <template v-if="!folded.has(b.id)">
        <i
          v-for="dir in directions"
          :key="dir"
          class="ob-grip"
          :class="dir"
          :data-dir="dir"
          @pointerdown="begin($event, b, dir)"
          @contextmenu.prevent.stop="edit(b)"
        />
      </template>
    </div>
    <div v-if="dropZone && !blocked" class="ob-drop-zone" :style="box(dropZone)" aria-hidden="true" />
    <output v-if="readout" class="ob-size" :style="readout.style">{{ readout.text }}</output>

    <button
      v-for="p in pins"
      :key="p.id"
      type="button"
      class="ob-pin"
      :style="box(p)"
      :class="{ vertical: p.vertical, joint: p.both }"
      :aria-label="p.members.map(label).join('、')"
      @pointerenter="inspect($event, p)"
      @pointerleave="leaveTrace"
      @focus="inspect($event, p)"
      @blur="leaveTrace"
      @keydown.esc="closeTrace"
      @click="p.members.length === 1 ? reveal(p.members[0].id) : inspect($event, p)"
    >
      {{ p.both ? (p.members.length > 1 ? p.members.length : '◆') : label(p.members[0]) }}
    </button>
    <section
      v-if="activePin"
      ref="trace"
      class="ob-trace"
      popover="manual"
      aria-label="追溯真实关系"
      @pointerenter="keepTrace"
      @pointerleave="leaveTrace"
      @focusin="keepTrace"
      @focusout="leaveTrace"
      @keydown.esc="closeTrace"
    >
      <header><b>关系追溯</b><button type="button" @click="closeTrace">关闭</button></header>
      <div class="ob-members">
        <button v-for="n in activePin.members" :key="n.id" type="button" @click="reveal(n.id)">
          {{ label(n) }}
        </button>
      </div>
      <p v-if="!activePin.links.length">暂无连线</p>
      <div v-for="l in activePin.links" :key="l.id" class="ob-relation">
        <small>{{ direction(activePin, l) }} · {{ l.kind }}{{ l.label ? ' · ' + l.label : '' }}</small>
        <div>
          <button type="button" @click="reveal(l.fromId)">
            {{ names.get(l.fromId) }}{{ l.fromJunction ? ' / ' + l.fromJunction : '' }}
          </button>
          {{ l.arrows === '--' ? '—' : l.arrows === '<->' ? '↔' : '→' }}
          <button type="button" @click="reveal(l.toId)">
            {{ names.get(l.toId) }}{{ l.toJunction ? ' / ' + l.toJunction : '' }}
          </button>
        </div>
      </div>
    </section>

    <dialog
      v-if="panel"
      ref="dialog"
      class="ob-dialog"
      :aria-label="headings[panel]"
      @cancel.prevent="close"
      @keydown.esc="!$event.isComposing && close()"
    >
      <header>
        <h2>{{ headings[panel] }}</h2>
        <button type="button" @click="close">关闭</button>
      </header>
      <template v-if="panel === 'manage'">
        <h3>分栏容器 · {{ areas.length }}</h3>
        <p v-if="!areas.length">当前层还没有分栏容器。</p>
        <div v-for="area in areas" :key="area.id" class="ob-item">
          <span>{{ area.parentAreaId ? '↳ ' : '' }}{{ area.title }}</span>
          <button
            v-for="(name, action) in areaActions"
            :key="action"
            type="button"
            :data-area-action="action"
            @click="areaAction(action, area.id)"
          >
            {{ name }}
          </button>
        </div>
        <template v-for="(name, axis) in axes" :key="axis">
          <h3>{{ name }}</h3>
          <p v-if="!managerBands.some((b) => b.axis === axis)">当前层还没有{{ name }}。</p>
          <div v-for="b in managerBands.filter((b) => b.axis === axis)" :key="b.id" class="ob-item">
            <button type="button" class="ob-title" @click="edit(b)">
              {{ b.title || name }} <small>{{ b.subtitle }}</small>
            </button>
            <small v-if="hidden.has(b.id)">容器已收起</small>
            <button v-else type="button" @click="fold(b.id)">{{ folded.has(b.id) ? '展开' : '收起' }}</button>
            <button type="button" @click="edit(b)">编辑</button>
            <button type="button" class="danger" @click="show('remove', b)">删除</button>
          </div>
        </template>
        <h3>模块归属</h3>
        <select aria-label="选择要调整归属的模块" @change="assign($event.target.value)">
          <option value="">选择当前层模块…</option>
          <option v-for="c in cards" :key="c.id" :value="c.id">{{ label(c.n) }}</option>
        </select>
      </template>

      <template v-if="panel === 'edit'">
        <div class="ob-sample" :style="paint(draft)">
          <strong>{{ draft.title || axes[draft.axis] }}</strong>
          <small>{{ draft.subtitle }}</small>
        </div>
        <div class="ob-fields">
          <label>标题<input v-model="draft.title" autofocus /></label>
          <label>副标题<input v-model="draft.subtitle" /></label>
          <label class="wide"
            >说明<textarea v-model="draft.note" rows="2" placeholder="悬停栏头时显示" />
          </label>
          <label
            >字体<select v-model="draft.style.font">
              <option value="serif">宋体</option>
              <option value="sans">黑体</option>
              <option value="mono">等宽</option>
            </select></label
          >
          <label
            >字号 · {{ draft.style.size }} px<input
              v-model.number="draft.style.size"
              type="range"
              min="10"
              max="36"
          /></label>
          <label>文字色<input v-model="draft.style.color" type="color" /></label>
          <label>背景色<input v-model="draft.style.fill" type="color" /></label>
          <label
            >背景不透明度 · {{ draft.style.opacity }}%<input
              v-model.number="draft.style.opacity"
              type="range"
              min="0"
              max="100"
          /></label>
          <label>描边色<input v-model="draft.style.stroke" type="color" /></label>
          <label
            >描边<select v-model="draft.style.line">
              <option value="solid">实线</option>
              <option value="dashed">虚线</option>
              <option value="dotted">点线</option>
              <option value="none">无</option>
            </select></label
          >
          <label
            >线宽 · {{ draft.style.weight }} px<input
              v-model.number="draft.style.weight"
              type="range"
              min="0"
              max="6"
              step="0.5"
          /></label>
          <label class="wide"
            >圆角 · {{ draft.style.radius }} px<input
              v-model.number="draft.style.radius"
              type="range"
              min="0"
              max="48"
          /></label>
        </div>
      </template>

      <template v-if="panel === 'assign'">
        <h3>{{ label(selectedCard?.n) }}</h3>
        <div class="ob-fields">
          <label v-for="(name, axis) in axes" :key="axis"
            >{{ name }}
            <select v-model="draft[axis + 'Id']">
              <option :value="null">自动 · 按模块中心</option>
              <option value="">不归属</option>
              <option v-for="b in managerBands.filter((b) => b.axis === axis)" :key="b.id" :value="b.id">
                {{ b.title || name }} {{ b.subtitle }}
              </option>
            </select>
          </label>
        </div>
        <p>手动指定后，拖动模块会保留该轴归属。选「自动」恢复按位置判断。</p>
      </template>
      <p v-if="panel === 'remove'">
        删除「{{ draft.title }}」并释放该栏归属？模块、另一轴归属、章节关联和连线都会保留。
      </p>
      <footer v-if="panel !== 'manage'">
        <button v-if="panel === 'edit'" type="button" class="danger" @click="show('remove', draft)">
          删除分栏
        </button>
        <button type="button" @click="close">取消</button>
        <button type="button" :class="panel === 'remove' ? 'danger' : 'primary'" @click="save">
          {{ panel === 'remove' ? '确认删除' : '保存' }}
        </button>
      </footer>
    </dialog>
  </div>
</template>

<style scoped>
.ob-layer,
.ob-band,
.ob-band::before,
.ob-head,
.ob-grip,
.ob-pin,
.ob-drop-zone,
.ob-size {
  position: absolute;
  box-sizing: border-box;
}
.ob-layer {
  inset: 0;
  pointer-events: none;
  user-select: none;
  color: var(--text, #393329);
}
/* 拖边时仅关闭本画布卡片的尺寸过渡，避免卡片晚于连线到达端点。 */
#app .ob-layer.ob-sizing:deep(~ .oc-node) {
  transition-property: box-shadow, opacity;
}
.ob-layer button,
.ob-dialog :is(select, input, textarea) {
  color: inherit;
  font: inherit;
}
.ob-layer button {
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}
.ob-layer button:focus-visible {
  outline: 2px solid var(--accent, #987547);
  outline-offset: 2px;
}
.ob-band::before {
  content: '';
  inset: 0;
  border: var(--rule);
  border-radius: var(--radius);
  background: var(--fill);
}
.ob-band.enclosed::before {
  outline: 2px solid var(--accent, #a47039);
  background: color-mix(in srgb, var(--accent, #a47039) 12%, var(--fill));
}
.ob-drop-zone {
  z-index: 1;
  pointer-events: none;
  border-radius: 12px;
  outline: 2px dashed var(--accent, #a47039);
  background: color-mix(in srgb, var(--accent, #a47039) 14%, transparent);
}
.ob-band.moving::before {
  outline: 1.5px solid var(--ink);
}
.ob-head,
.ob-grip,
.ob-layer .ob-pin,
.ob-dialog,
.ob-trace {
  pointer-events: auto;
}
.ob-layer.blocked * {
  pointer-events: none;
}
.ob-head {
  z-index: 4;
  display: flex;
  align-items: center;
  gap: 3px;
  padding: 5px 7px;
  cursor: grab;
  touch-action: none;
  color: var(--ink);
  font: var(--size) / 1.25 var(--font);
}
.row .ob-head {
  width: var(--head-w);
  height: 100%;
}
.col .ob-head {
  width: 100%;
  height: var(--head-h);
  justify-content: center;
}
.hot .ob-head,
.ob-head:hover {
  z-index: 7;
}
.ob-head:hover,
.moving .ob-head {
  border-radius: 10px;
  background: color-mix(in srgb, var(--ink) 10%, var(--bg-panel, #fffdf8));
}
.moving .ob-head {
  cursor: grabbing;
}
.multi .ob-head {
  cursor: pointer;
}
.ob-head .ob-toggle {
  flex: 0 0 21px;
  height: 24px;
  font: 17px/1 sans-serif;
  border-radius: 6px;
}
.ob-toggle:hover {
  background: color-mix(in srgb, currentColor 14%, transparent);
}
.ob-head .ob-caption {
  min-width: 0;
  max-height: 100%;
  cursor: inherit;
  overflow: hidden;
  text-align: left;
}
.ob-caption strong,
.ob-caption small {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ob-caption small {
  font-size: 12px;
  opacity: 0.86;
}
.folded .ob-caption small {
  display: none;
}
.folded.col .ob-head {
  flex-direction: column;
  height: var(--head-h);
  padding: 2px;
  gap: 0;
}
.folded.col .ob-caption {
  max-width: 100%;
  font-size: 13px;
}
.ob-grip {
  z-index: 1;
  width: var(--handle);
  height: var(--handle);
  touch-action: none;
}
.ob-grip:is(.n, .s) {
  width: 100%;
}
.ob-grip:is(.e, .w) {
  height: 100%;
}
.ob-grip:is(.nw, .w, .sw) {
  left: calc(var(--handle) / -2);
}
.ob-grip:is(.ne, .e, .se) {
  right: calc(var(--handle) / -2);
}
.ob-grip:is(.nw, .n, .ne) {
  top: calc(var(--handle) / -2);
}
.ob-grip:is(.sw, .s, .se) {
  bottom: calc(var(--handle) / -2);
}
.ob-grip:is(.nw, .se) {
  cursor: nwse-resize;
}
.ob-grip:is(.ne, .sw) {
  cursor: nesw-resize;
}
.ob-grip:is(.n, .s) {
  cursor: ns-resize;
}
.ob-grip:is(.w, .e) {
  cursor: ew-resize;
}
.ob-grip:is(.e, .w) {
  top: 0;
}
.ob-grip:is(.n, .s) {
  left: 0;
}
.ob-band:hover .ob-grip,
.ob-band.moving .ob-grip {
  z-index: 4;
}
.ob-band.hot .ob-grip {
  z-index: 8;
}
.ob-grip::after {
  display: none;
  content: '';
  position: absolute;
  left: 50%;
  top: 50%;
  width: calc(var(--handle) * 0.75);
  height: calc(var(--handle) * 0.75);
  transform: translate(-50%, -50%);
  background: var(--bg-panel, #fff);
  border: 1px solid var(--ink);
  border-radius: 30%;
}
.ob-band:hover .ob-grip::after,
.moving .ob-grip::after {
  display: block;
}
.ob-grip:hover::after {
  background: var(--ink);
}
.ob-size {
  z-index: 64;
  pointer-events: none;
  font-variant-numeric: tabular-nums;
  padding: 5px 10px;
  border-radius: 6px;
  background: var(--text, #393329);
  color: var(--bg-panel, white);
  font-size: 13px;
  white-space: nowrap;
}
.ob-layer .ob-pin {
  z-index: 5;
  padding: 2px 6px;
  border: 1px solid var(--border-strong, #b8ad9c);
  border-radius: 16px;
  background: var(--bg-panel, #fffdf8);
  box-shadow: var(--shadow-node);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}
.ob-layer .ob-pin.vertical {
  writing-mode: vertical-rl;
  padding: 6px 3px;
}
.ob-layer .ob-pin.joint {
  padding: 0;
  font-size: 12px;
}
.ob-layer .ob-pin:hover {
  color: var(--accent);
  border-color: currentColor;
}

/* 原生顶层保持主题继承，避免面板随画布缩放或被视口裁剪。 */
.ob-dialog,
.ob-trace {
  box-sizing: border-box;
  position: fixed;
  width: min(480px, calc(100vw - 24px));
  max-height: calc(100vh - 32px);
  padding: 20px;
  color: var(--text, #393329);
  background: var(--bg-panel, #fffdf8);
  border: 1px solid var(--border, #ded6ca);
  border-radius: 14px;
  box-shadow: var(--shadow-pop, 0 8px 30px #22160e24);
  font:
    14px/1.5 'Microsoft YaHei',
    sans-serif;
  overflow: auto;
  overscroll-behavior: contain;
  user-select: text;
  overflow-wrap: anywhere;
}
.ob-dialog {
  margin: auto;
}
.ob-dialog::backdrop {
  background: rgb(26 23 20 / 28%);
}
.ob-trace {
  inset: auto;
  margin: 0;
  width: min(360px, calc(100vw - 20px));
  max-height: min(420px, calc(100vh - 20px));
  padding: 14px;
}
.ob-layer header,
.ob-layer footer,
.ob-item,
.ob-members {
  display: flex;
  align-items: center;
  gap: 6px;
}
.ob-layer header {
  justify-content: space-between;
}
.ob-layer footer {
  justify-content: flex-end;
  margin-top: 18px;
}
.ob-dialog h2 {
  margin: 0;
  font-size: 18px;
}
.ob-dialog h3 {
  margin: 18px 0 6px;
  font-size: 14px;
}
.ob-dialog p,
.ob-trace p,
.ob-relation small,
.ob-item small {
  color: var(--text-dim, #786958);
  font-size: 13px;
}
.ob-dialog button,
.ob-trace button {
  padding: 5px 8px;
  border-radius: 6px;
  font-size: 13px;
}
.ob-dialog button:hover,
.ob-trace button:hover {
  background: var(--bg-hover, #eee5d6);
}
.ob-dialog button.primary {
  color: var(--bg-panel, white);
  background: var(--accent, #936f43);
  padding-inline: 18px;
}
.ob-dialog button.danger {
  color: var(--danger, #ac3932);
}
.ob-dialog footer .danger:first-child {
  margin-right: auto;
}
.ob-members {
  margin-top: 6px;
  flex-wrap: wrap;
}
.ob-members button {
  color: var(--accent);
  background: var(--accent-soft);
}
.ob-relation,
.ob-item {
  padding: 6px 0;
  border-top: 1px solid var(--border, #ded6ca);
}
.ob-relation {
  margin-top: 8px;
}
.ob-relation button {
  text-align: left;
}
.ob-item {
  flex-wrap: wrap;
}
.ob-item > span,
.ob-item .ob-title {
  flex: 1 1 90px;
  text-align: left;
}
.ob-sample {
  padding: 12px;
  margin: 14px 0;
  color: var(--ink);
  font: var(--size) / 1.3 var(--font);
  background: var(--fill);
  border: var(--rule);
  border-radius: var(--radius);
}
.ob-sample small {
  display: block;
  font-size: 13px;
}
.ob-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 16px;
  font-size: 13px;
}
.ob-fields .wide {
  grid-column: 1 / -1;
}
.ob-dialog :is(input, select, textarea) {
  display: block;
  box-sizing: border-box;
  width: 100%;
  min-height: 30px;
  margin: 4px 0 0;
  padding: 4px 6px;
  border: 1px solid var(--border-strong, #cec4b1);
  border-radius: 6px;
  background: var(--bg-editor, #fff);
  accent-color: var(--accent);
}
.ob-dialog textarea {
  resize: vertical;
}
.ob-dialog input[type='range'] {
  padding: 0;
}
.ob-dialog input[type='color'] {
  padding: 2px;
}
</style>
