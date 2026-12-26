<!-- 画布独占工作区。浮层不参与宽度计算，钉住的侧栏才保留停靠空间。 -->
<script setup>
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, provide, ref, shallowRef, watch } from 'vue'
import { useUiStore } from '../../../../stores/ui'
import { useWorkStore } from '../../../../stores/work'
import OIcon from '../../../OIcon.vue'
import OutlineSidebar from './OutlineSidebar.vue'
import { OUTLINE_LAYOUT_KEY, normalizeOutlineWidth, outlineLayout } from './outline-layout.js'

const ui=useUiStore(),work=useWorkStore()
const root=ref(null),detailTarget=ref(null),width=ref(0),activeDrawer=ref(null),actions=shallowRef(null)
const liveNodes=computed(()=>work.liveOlnodes())
const hasDetails=computed(()=>work.outlineView==='canvas'&&liveNodes.value.length>0)
const narrow = computed(() => width.value < 980)
const selected = computed(() => liveNodes.value.some(n => n.id === work.selOlnodeId))
const prefKey = side => side === 'left' ? 'outlineLeftPinned' : 'outlineRightPinned'
const docked = side => !narrow.value && ui[prefKey(side)]
const leftVisible = computed(() => docked('left') || activeDrawer.value === 'left')
const rightVisible = computed(() => hasDetails.value && (docked('right') || activeDrawer.value === 'right'))
const layout = computed(() => outlineLayout({
  width: width.value, leftWidth: ui.outlineLeftWidth, rightWidth: ui.outlineRightWidth,
  leftOpen: docked('left'), rightOpen: hasDetails.value && docked('right')
}))
function panelWidth(side) {
  return docked(side) ? layout.value[side] : Math.min(side === 'left' ? 260 : 320, Math.max(0, width.value - 24))
}
let returnFocus = null
function open(side) {
  if ((side === 'right' && !hasDetails.value) || docked(side)) return
  if (!activeDrawer.value) returnFocus = document.activeElement
  activeDrawer.value = side
}
function close(side) {
  if (docked(side)) ui.setPref(prefKey(side), false)
  if (activeDrawer.value === side) activeDrawer.value = null
}
function pin(side) {
  const wasDocked = docked(side)
  ui.setPref(prefKey(side), !wasDocked)
  activeDrawer.value = wasDocked ? side : null
}
function toggle(side) {
  if (side === 'left' ? leftVisible.value : rightVisible.value) close(side)
  else open(side)
}
function dismiss(event) {
  if (!activeDrawer.value || event.target.closest('.ow-left, .ow-right, button, .oc-node, .oc-ctx, .oc-selection-tools')) return
  if (event.target.closest('.ow-main')) activeDrawer.value = null
}
provide(OUTLINE_LAYOUT_KEY, { detailTarget, narrow, open, close, pin, docked, actions, toggle, leftVisible, rightVisible })
function reset(side) {
  ui.setPref(side === 'left' ? 'outlineLeftWidth' : 'outlineRightWidth', side === 'left' ? 260 : 320)
}
function keyboard(side,e){
  if(!['ArrowLeft','ArrowRight','Home'].includes(e.key))return
  e.preventDefault();e.stopPropagation()
  if(e.key==='Home')return reset(side)
  const key=side==='left'?'outlineLeftWidth':'outlineRightWidth'
  const delta=(e.key==='ArrowRight'?1:-1)*(side==='left'?1:-1)*(e.shiftKey?40:10)
  ui.setPref(key,normalizeOutlineWidth(side,layout.value[side]+delta))
}
let cleanupDrag=null,observer=null
function startResize(side,e){
  if(narrow.value||e.button!==0)return
  e.preventDefault();e.stopPropagation();cleanupDrag?.(true)
  const key=side==='left'?'outlineLeftWidth':'outlineRightWidth',startX=e.clientX,startWidth=layout.value[side],remembered=ui[key]
  const previousSelect=document.body.style.userSelect,previousCursor=document.body.style.cursor
  document.body.style.userSelect='none';document.body.style.cursor='col-resize'
  root.value.classList.add('is-resizing')
  function move(ev) {
    if (ev.pointerId !== e.pointerId) return
    const other = side === 'left' ? layout.value.right : layout.value.left
    const maximum = width.value - 440 - 8 - (other ? other + 8 : 0)
    ui[key] = normalizeOutlineWidth(side, Math.min(maximum, startWidth + (ev.clientX-startX) * (side === 'left' ? 1 : -1)))
  }
  function finish(cancel=false){
    window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);window.removeEventListener('pointercancel',cancelled);window.removeEventListener('blur',up)
    document.body.style.userSelect=previousSelect;document.body.style.cursor=previousCursor;root.value?.classList.remove('is-resizing');cleanupDrag=null
    if(cancel)ui[key]=remembered;else ui.setPref(key,ui[key])
  }
  const up=()=>finish(false),cancelled=()=>finish(true)
  cleanupDrag=finish
  window.addEventListener('pointermove',move);window.addEventListener('pointerup',up);window.addEventListener('pointercancel',cancelled);window.addEventListener('blur',up)
}
function drawerControls(){return [...(root.value?.querySelectorAll(`.ow-${activeDrawer.value} button,.ow-${activeDrawer.value} input,.ow-${activeDrawer.value} textarea,.ow-${activeDrawer.value} select,[role="dialog"] [tabindex="0"]`)||[])].filter(el=>!el.disabled&&el.getClientRects().length)}
function escape(e){
  if(ui.statsAnalysisOpen||e.target?.closest?.('.writing-stats-fusion')||!activeDrawer.value)return
  if (e.target?.closest?.('input,textarea,[contenteditable=true],.n-dropdown-menu')) return
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    activeDrawer.value = null
  }
  if (narrow.value && e.key === 'Tab') {
    const controls=drawerControls(),first=controls[0],last=controls.at(-1)
    if(!first){e.preventDefault();return}
    if(e.shiftKey&&(document.activeElement===first||!controls.includes(document.activeElement))){e.preventDefault();last.focus()}
    else if(!e.shiftKey&&(document.activeElement===last||!controls.includes(document.activeElement))){e.preventDefault();first.focus()}
  }
}
watch(activeDrawer, async (side, previous) => {
  await nextTick()
  if (side && narrow.value) drawerControls()[0]?.focus()
  if (!side && previous && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true })
})
watch(narrow,()=>{cleanupDrag?.(true);activeDrawer.value=null})
watch(() => work.outlineView, () => { activeDrawer.value = null })
watch(hasDetails, (available) => {
  if (!available && activeDrawer.value === 'right') activeDrawer.value = null
})
function measureWorkspace() { if (root.value) width.value = root.value.clientWidth }
let workspaceListenersBound = false
function bindWorkspaceListeners() {
  if (workspaceListenersBound) return
  workspaceListenersBound = true
  window.addEventListener('resize', measureWorkspace)
  window.addEventListener('keydown', escape, true)
}
function unbindWorkspaceListeners() {
  if (!workspaceListenersBound) return
  workspaceListenersBound = false
  window.removeEventListener('resize', measureWorkspace)
  window.removeEventListener('keydown', escape, true)
}
onMounted(() => {
  measureWorkspace()
  observer = new ResizeObserver(measureWorkspace)
  observer.observe(root.value)
  bindWorkspaceListeners()
})
onActivated(() => {
  measureWorkspace()
  bindWorkspaceListeners()
})
onDeactivated(() => {
  activeDrawer.value = null
  cleanupDrag?.(true)
  unbindWorkspaceListeners()
})
onBeforeUnmount(() => {
  cleanupDrag?.(true)
  observer?.disconnect()
  unbindWorkspaceListeners()
})
</script>

<template>
  <div ref="root" class="ow-workspace" :class="{'is-narrow':narrow, 'ow-text':work.outlineView!=='canvas'}"
       :data-layout="narrow?'drawer':'canvas'" @mousedown.capture="dismiss">
    <button v-if="work.outlineView!=='canvas' && !leftVisible" type="button" class="ow-text-tree" @click="open('left')"><OIcon name="rows" :size="14"/> 目录</button>
    <button v-if="narrow&&activeDrawer" class="ow-scrim" type="button" aria-label="关闭侧栏" @click="activeDrawer=null"></button>
    <aside v-show="leftVisible" class="ow-left" :class="{ 'ow-overlay': !docked('left') }" :style="{width:panelWidth('left')+'px'}" :role="narrow?'dialog':undefined" :aria-modal="narrow?'true':undefined" aria-label="故事结构"><OutlineSidebar/></aside>
    <div v-if="docked('left')" class="ow-resizer ow-left-resizer" role="separator" tabindex="0" aria-label="调整故事结构宽度" aria-orientation="vertical" :aria-valuenow="layout.left" aria-valuemin="180" aria-valuemax="420" title="拖动调宽，双击复位" @pointerdown="startResize('left',$event)" @dblclick.prevent="reset('left')" @keydown="keyboard('left',$event)"></div>
    <section class="ow-main"><slot/></section>
    <div v-if="docked('right') && rightVisible" class="ow-resizer ow-right-resizer" role="separator" tabindex="0" aria-label="调整详情宽度" aria-orientation="vertical" :aria-valuenow="layout.right" aria-valuemin="260" aria-valuemax="480" title="拖动调宽，双击复位" @pointerdown="startResize('right',$event)" @dblclick.prevent="reset('right')" @keydown="keyboard('right',$event)"></div>
    <aside v-show="rightVisible" class="ow-right" :class="{ 'ow-overlay': !docked('right') }" :style="{width:panelWidth('right')+'px'}" :role="narrow?'dialog':undefined" :aria-modal="narrow?'true':undefined" aria-label="节点详情">
      <div v-if="!selected" class="ow-detail-empty"><header>节点详情<button type="button" aria-label="收起详情" @click="close('right')"><OIcon name="close" :size="14"/></button></header><div><OIcon name="diamond" :size="28"/><h2>让情节逐渐清晰</h2><p>选择一个事件、便签或容器，<br>在这里编辑内容与故事关系。</p></div></div>
      <div ref="detailTarget" class="ow-detail-target"></div>
    </aside>
  </div>
</template>
