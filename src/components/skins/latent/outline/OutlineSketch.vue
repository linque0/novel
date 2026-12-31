<script setup>
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useWorkStore } from '../../../../stores/work'
import { uid } from '../../../../db/database'
import {
  attachSketch, shiftSketch, simplifyStroke, sketchBounds, sketchFont, sketchHit, sketchLasso, sketchPath
} from './outline-sketch.js'
import Glyph from './OutlineGlyph.vue'

const props=defineProps({
  active:Boolean, disabled:Boolean, rows:Array, board:Object, positions:Map,
  scope:String, zoom:Number, tx:Number, ty:Number, names:Array
})
const emit=defineEmits(['close','pref'])
const work=useWorkStore()
const tools=[
  ['select','选择'],['lasso','套索'],['pen','画笔'],['highlighter','荧光笔'],['line','直线'],
  ['arrow','箭头'],['rect','矩形'],['ellipse','椭圆'],['text','文字'],['erase','橡皮']
]
const tool=ref('pen'), color=ref('#ef9c70'), width=ref(3), opacity=ref(1), anchor=ref('')
const hidden=computed(()=>!!work.canvasPrefs.sketchHidden)
const locked=computed(()=>!!work.canvasPrefs.sketchLocked)
const allowed=computed(()=>props.active&&!props.disabled&&!locked.value&&!hidden.value)
const chosen=shallowRef(new Set())
const items=computed(()=>props.rows.map(row=>({row,bounds:sketchBounds(row),path:sketchPath(row)})))
const selected=computed(()=>props.rows.filter(r=>chosen.value.has(r.id)))
const pending=shallowRef(null)
const editing=shallowRef(null), input=ref(null)
const note=ref('')
let gesture=null, frame=0
const fail=()=>window.$msg?.warning('批注或画布已变化，请重新选择，未覆盖现有内容')

function stamp() {
  return {owner:work.work,board:props.board,scope:props.scope,revision:props.board.revision}
}
function apply(previous,rows,affected) {
  if (!allowed.value || previous.owner!==work.work || previous.board!==props.board ||
      previous.scope!==props.scope || previous.revision!==props.board.revision ||
      previous.board.workId!==work.work?.id || !work.olnodeCanWrite(props.scope) ||
      !affected.every(r=>r&&(!r.anchorId || work.olnodeCanWrite(r.anchorId)))) {
    fail()
    return false
  }
  if (work.olnodeApplyBoard({...props.board,sketches:rows})) return true
  fail()
  return false
}
function add(previous,drawn) {
  const row=attachSketch({...drawn,id:uid()},props.scope,anchor.value,props.positions)
  if (!row) {fail();return false}
  return apply(previous,[...(props.board.sketches||[]),row],[row])
}
function update(ids,fn,previous=stamp()) {
  if (!ids.size) return
  const affected=[],rows=[]
  for (const row of props.board.sketches||[]) {
    if (!ids.has(row.id)) {rows.push(row);continue}
    const next=fn(row)
    affected.push(row)
    if (next) {affected.push(next);rows.push(next)}
  }
  if (affected.length && apply(previous,rows,affected)) return true
}
function choose(ids) {
  chosen.value=ids
  const row=selected.value[0]
  if (row) {
    color.value=row.color
    width.value=row.width
    opacity.value=row.opacity
    anchor.value=row.anchorId || ''
  }
}
function changeStyle(key,value) {
  if (key==='width') width.value=value
  else if (key==='opacity') opacity.value=value
  else color.value=value
  if (selected.value.some(r=>r[key]!==value)) update(chosen.value,r=>({...r,[key]:value}))
}
function attach(id) {
  if (id && !props.positions.has(id)) return
  const rebase=new Map()
  for (const row of selected.value) {
    if ((row.anchorId||'')===id) continue
    const next=attachSketch(row,props.scope,id,props.positions)
    if (!next) return fail()
    rebase.set(row.id,next)
  }
  if (rebase.size && !update(new Set(rebase.keys()),r=>rebase.get(r.id))) return
  anchor.value=id
}
function drop() {
  if (allowed.value && update(chosen.value,()=>null)) choose(new Set())
}
function activate(kind) {
  cancel()
  if (kind!=='select') choose(new Set())
  if (kind==='highlighter' && tool.value!=='highlighter') {
    color.value='#f4cc50'; width.value=20; opacity.value=.35
  } else if (tool.value==='highlighter') {
    width.value=3; opacity.value=1; color.value='#ef9c70'
  }
  tool.value=kind
}

function cancel() {
  if (frame) cancelAnimationFrame(frame)
  frame=0
  gesture=null
  pending.value=null
  window.removeEventListener('blur',cancel)
}
function close() {
  cancel()
  editing.value=null
  choose(new Set())
}
function shortcut(e) {
  if (!props.active) return false
  if (e.key==='Escape') {
    if (gesture || editing.value) close()
    else if (chosen.value.size) choose(new Set())
    else emit('close')
  } else if (e.key==='Delete'||e.key==='Backspace') {
    if (!gesture && !editing.value) drop()
  } else return false
  e.preventDefault()
  return true
}
defineExpose({shortcut, cancel, busy:()=>!!gesture||!!editing.value})
watch(()=>props.active,active=>{if(!active)close()})
watch(()=>props.board,()=>{
  if (gesture) cancel()
  const remain=new Set(selected.value.map(r=>r.id))
  if (remain.size!==chosen.value.size) choose(remain)
})
watch(allowed,ok=>{if(!ok)close()})
onBeforeUnmount(cancel)

function point(g,e) {
  return [(e.clientX-g.x)/g.zoom,(e.clientY-g.y)/g.zoom]
}
function sync() {
  frame=0
  const g=gesture
  if (!g) return
  if (g.kind==='erase') pending.value={removed:new Set(g.removed)}
  else if (g.kind==='select') pending.value={offset:'translate('+g.dx+' '+g.dy+')'}
  else if (g.kind==='lasso') pending.value={lasso:sketchPath(g.drawn)}
  else pending.value={path:sketchPath(g.drawn)}
}
function inputText(g) {
  const text=note.value.trim()
  if (!g || !text) {editing.value=null;return}
  if (add(g,{...g.drawn,text})) editing.value=null
}
function down(e) {
  if (!allowed.value || e.button!==0 || !e.isPrimary || gesture || editing.value) return
  const rect=e.currentTarget.getBoundingClientRect()
  const g={...stamp(),kind:tool.value,pointer:e.pointerId,x:rect.left+props.tx,y:rect.top+props.ty,zoom:props.zoom}
  const p=point(g,e)
  g.drawn={kind:g.kind==='lasso'?'pen':g.kind,points:[p],color:color.value,width:width.value,opacity:opacity.value}
  if (g.kind==='text') {
    editing.value=g
    note.value=''
    nextTick(()=>input.value?.focus())
    return
  }
  if (g.kind==='select') {
    const id=sketchHit(items.value,p,6/g.zoom)
    if (!id) {choose(new Set());return}
    if (!chosen.value.has(id)) choose(new Set([id]))
    g.dx=0;g.dy=0
  }
  if (g.kind==='erase') {
    g.removed=new Set()
    const id=sketchHit(items.value,p,9/g.zoom)
    if (id) g.removed.add(id)
  }
  e.currentTarget.setPointerCapture(e.pointerId)
  gesture=g
  window.addEventListener('blur',cancel)
  sync()
}
function move(e) {
  const g=gesture
  if (!g || e.pointerId!==g.pointer) return
  const p=point(g,e), points=g.drawn.points
  if (g.kind==='erase') {
    const id=sketchHit(items.value,p,9/g.zoom,g.removed)
    if (id) g.removed.add(id)
  } else if (g.kind==='select') {
    g.dx=p[0]-points[0][0]
    g.dy=p[1]-points[0][1]
  } else if (g.drawn.kind==='pen'||g.kind==='highlighter') {
    const prev=points.at(-1)
    if (Math.hypot(prev[0]-p[0],prev[1]-p[1])*g.zoom<.8) return
    if (points.length>=8192) g.drawn.points=points.filter((_,i)=>i%2===0)
    g.drawn.points.push(p)
  } else points[1]=p
  if (!frame) frame=requestAnimationFrame(sync)
}
function up(e) {
  const g=gesture
  if (!g || g.pointer!==e.pointerId) return
  move(e)
  cancel()
  const row=g.drawn
  if (g.kind==='lasso') {
    choose(sketchLasso(items.value,simplifyStroke(row.points,g.zoom)))
    tool.value='select'
    return
  }
  if (g.kind==='erase') return update(g.removed,()=>null,g)
  if (g.kind==='select') {
    if (Math.hypot(g.dx,g.dy)*g.zoom>=2) update(chosen.value,r=>shiftSketch(r,g.dx,g.dy),g)
    return
  }
  if (row.kind==='pen'||row.kind==='highlighter') row.points=simplifyStroke(row.points,g.zoom)
  else {
    const [[x,y],[u,v]]=row.points
    if (Math.hypot(u-x,v-y)*g.zoom<2) return
    if ((row.kind==='ellipse'||row.kind==='rect') && (x===u||y===v)) return
  }
  add(g,row)
}
</script>

<template>
  <div class="or-sketch" :class="{drawing:active}" @mousedown.stop @dblclick.stop @contextmenu.prevent.stop>
    <svg class="os-sheet" :data-pen="tool" :class="{blocked:!allowed}" aria-label="草图批注层"
      @pointerdown.prevent="down" @pointermove="move" @pointerup="up" @pointercancel="cancel" @lostpointercapture="cancel">
      <g :transform="'translate('+tx+' '+ty+') scale('+zoom+')'">
        <g v-for="{row,path,bounds:b} in items" :key="row.id" :data-sketch="row.id" :data-kind="row.kind"
          :transform="chosen.has(row.id) ? pending?.offset : null" :visibility="pending?.removed?.has(row.id)?'hidden':null">
          <text v-if="row.kind==='text'" :x="row.points[0][0]" :y="row.points[0][1]" :font-size="sketchFont(row)"
            :fill="row.color" :opacity="row.opacity">{{ row.text }}</text>
          <path v-else :d="path" :stroke="row.color" :stroke-width="row.width" :opacity="row.opacity"/>
          <rect v-if="chosen.has(row.id)" :x="b.x-3" :y="b.y-3" :width="b.w+6" :height="b.h+6" class="os-dash" />
        </g>
        <path v-if="pending?.path" :d="pending.path" :stroke="color" :stroke-width="width" :opacity="opacity"/>
        <path v-if="pending?.lasso" :d="pending.lasso + 'Z'" class="os-dash"/>
      </g>
    </svg>
    <input v-if="editing" ref="input" v-model="note" class="os-text" placeholder="输入批注，回车确认" maxlength="500" aria-label="批注文字"
      :style="{left:'clamp(4px,'+(editing.drawn.points[0][0]*zoom+tx)+'px,100% - 206px)',top:'clamp(4px,'+(editing.drawn.points[0][1]*zoom+ty-24)+'px,100% - 44px)'}"
      @keydown.stop @keydown.enter="!$event.isComposing && inputText(editing)" @keydown.esc.prevent="editing=null" @blur="inputText(editing)" />
    <section v-if="active" class="os-tools" aria-label="草图批注工具" @wheel.stop>
      <div>
        <button v-for="[key,title] in tools" :key="key" type="button" :aria-pressed="tool===key" :disabled="!allowed"
          :title="key==='lasso'?'圈住批注中心即可多选':key==='erase'?'只擦除批注':title" @click="activate(key)">{{title}}</button>
      </div>
      <div>
        <template v-if="allowed">
          <input type="color" aria-label="批注颜色" title="批注颜色" :value="color" @change="changeStyle('color',$event.target.value)">
          <label>粗细<input type="range" min="1" max="32" aria-label="批注粗细" :value="width" @change="changeStyle('width',+$event.target.value)"></label>
          <label>不透明度<input type="range" min=".05" max="1" step=".05" aria-label="批注不透明度" :value="opacity" @change="changeStyle('opacity',+$event.target.value)"></label>
          <select :value="anchor" aria-label="附着卡片" title="选择批注跟随的卡片" @change="attach($event.target.value)">
            <option value="">固定在画布</option>
            <option v-for="n in names" :key="n.id" :value="n.id">附着 · {{n.title}}</option>
          </select>
          <button v-if="chosen.size" type="button" @click="drop">删除 {{ chosen.size }} 笔</button>
        </template>
        <span v-else>{{hidden?'批注已隐藏':locked?'批注已锁定':'当前画布只读'}}</span>
        <button type="button" @click="emit('pref','sketchHidden',!hidden)">{{hidden?'显示':'隐藏'}}</button>
        <button type="button" @click="emit('pref','sketchLocked',!locked)">{{locked?'解锁':'锁定'}}</button>
        <button type="button" title="退出草图 · Esc" @click="emit('close')"><Glyph name="check" :size="13"/>完成</button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.or-sketch { position:absolute; inset:0; z-index:28; pointer-events:none; }
.or-sketch.drawing { z-index:48; pointer-events:auto; }
.os-sheet { width:100%; height:100%; display:block; touch-action:none; cursor:crosshair; }
.os-sheet[data-pen=select]{cursor:default}
.os-sheet.blocked {cursor:not-allowed}
.os-sheet g { pointer-events:none; fill:none; stroke-linejoin:round; stroke-linecap:round; }
.os-sheet .os-dash { stroke:var(--or-ink); stroke-dasharray:5 4; vector-effect:non-scaling-stroke; }
.os-tools,.os-text {
  position:absolute; border:1px solid var(--or-edge); border-radius:14px;
  color:var(--or-ink); background:var(--or-surface); box-shadow:0 4px 20px #180e2935;
  backdrop-filter:blur(20px); font:13px/1.5 inherit;
}
.os-text {width:min(200px,95%);padding:9px;box-sizing:border-box}
.os-tools {bottom:10px;left:50%;transform:translateX(-50%);padding:5px 8px;box-sizing:border-box;
  max-width:calc(100% - 16px);width:max-content;max-height:55%;overflow:auto;scrollbar-width:thin}
.os-tools div,.os-tools label,.os-tools button {display:flex;align-items:center;gap:4px}
.os-tools div {flex-wrap:wrap;justify-content:center;gap:2px 4px}
.os-tools div+div {border-top:1px solid var(--or-edge);margin-top:4px;padding-top:3px}
.os-tools button,.os-tools select {
  border:0;background:transparent;color:inherit;border-radius:7px;cursor:pointer;font-size:12px;
  padding:5px 7px;white-space:nowrap;
}
.os-tools button:hover,.os-tools select { background:var(--or-hover) }
.os-tools button:disabled {opacity:.45}
.os-tools button[aria-pressed=true] {background:var(--or-ink);color:var(--or-surface)}
.os-tools :is(button,input,select):focus-visible {outline:1px solid currentColor}
.os-tools select {max-width:112px;min-width:0}
.os-tools option {color:var(--or-ink);background:var(--or-surface)}
.os-tools label,.os-tools span {font-size:12px;margin-inline:3px}
.os-tools input[type=range]{width:56px; accent-color:var(--or-ink)}
.os-tools input[type=color]{background:none; padding:0; width:26px; height:24px; border:none; cursor:pointer}
</style>
