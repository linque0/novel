<script setup>
import { ref, watch } from 'vue'
import Glyph from './OutlineGlyph.vue'

const props = defineProps({ panel: { type:Object,required:true } })
const emit = defineEmits(['change','locate','close'])
const collapsed = ref(false), limit = ref(32), list = ref(null)
watch(()=>[props.panel.mode,props.panel.actorId,props.panel.seedId,props.panel.mentions].join('/'),()=>{
  limit.value=32
  if(list.value) list.value.scrollTop=0
})
function show(mode) {
  const seedId = props.panel.seedId || (mode==='局部' ? props.panel.activeId : null)
  emit('change',{mode,seedId})
}
</script>

<template>
  <section class="or-trace" aria-label="剧情追踪" @mousedown.stop @wheel.stop @dblclick.stop @contextmenu.prevent.stop
    @keydown.stop @keydown.esc.prevent="emit('close')">
    <header>
      <strong>剧情追踪</strong>
      <small aria-live="polite">{{panel.count}} 项 · {{panel.relations}} 条线</small>
      <button type="button" :aria-expanded="!collapsed" :aria-label="collapsed ? '展开追踪列表' : '收起追踪列表'"
        @click="collapsed=!collapsed"><Glyph :name="collapsed?'expand':'fold'" :size="15"/></button>
      <button type="button" aria-label="退出剧情追踪" title="退出剧情追踪 · Esc" @click="emit('close')"><Glyph name="close"/></button>
    </header>
    <template v-if="!collapsed">
      <nav aria-label="追踪范围">
        <button v-for="mode in ['局部','伏笔','因果','人物']" :key="mode" type="button"
          :aria-pressed="mode===panel.mode" @click="show(mode)">{{mode}}</button>
      </nav>
      <div v-if="panel.mode==='人物' && panel.people.length" class="tr-scope">
        <select aria-label="追踪人物" :value="panel.actorId" @change="emit('change',{actorId:$event.target.value})">
          <option v-for="c in panel.people" :key="c.id" :value="c.id">{{c.name || '未命名人物'}}</option>
        </select>
        <label><input type="checkbox" :checked="panel.mentions" @change="emit('change',{mentions:$event.target.checked})">含文字提及</label>
      </div>
      <div v-else-if="panel.mode!=='人物'" class="tr-scope">
        <span :title="panel.seedTitle">{{panel.seedTitle || (panel.mode==='局部'?'未选起点':'全书情节')}}</span>
        <button v-if="panel.activeId && panel.activeId!==panel.seedId" type="button" :title="'以「'+panel.activeTitle+'」为起点'"
          @click="emit('change',{seedId:panel.activeId})">以所选为起点</button>
        <button v-if="panel.seedId && panel.mode!=='局部'" type="button" @click="emit('change',{seedId:null})">看全书</button>
      </div>
      <div ref="list" class="tr-list">
        <button v-for="row in panel.rows.slice(0,limit)" :key="row.id" type="button" :data-trace-target="row.id"
          :aria-current="row.id===panel.activeId" @click="emit('locate',row.id)">
          <span :title="panel.title(row.id)">{{panel.title(row.id)}}</span>
          <small :title="row.reason+' · '+panel.path(row.id)">{{row.reason}} · {{panel.path(row.id)}}</small>
        </button>
        <button v-if="limit<panel.count" type="button" @click="limit+=32">显示更多</button>
        <p v-if="panel.mode==='局部' && !panel.seedId">选中事件后可查看相邻情节。</p>
        <p v-else-if="panel.mode==='人物' && !panel.people.length">尚无人物档案。</p>
        <p v-else-if="!panel.count">没有匹配的{{panel.mode==='人物'?'人物线索':panel.mode+'连线'}}。</p>
        <p v-else-if="panel.mode!=='人物' && !panel.relations">起点没有{{panel.mode==='局部'?'相邻':panel.mode}}连线。</p>
      </div>
    </template>
  </section>
</template>

<style scoped>
.or-trace {
  position:absolute;
  right:10px;
  top:10px;
  z-index:35;
  display:flex;
  flex-direction:column;
  width:min(272px,calc(100% - 20px));
  max-height:min(428px,calc(100% - 20px));
  padding:10px;
  box-sizing:border-box;
  overflow:auto;
  overscroll-behavior:contain;
  gap:8px;
  border-radius:15px;
  border:1px solid var(--or-edge);
  color:var(--or-ink);
  background:var(--or-surface);
  box-shadow:0 10px 34px #180e292c;
  backdrop-filter:blur(18px);
  font-size:13px;
  line-height:1.45;
}
.or-trace :is(header,nav,.tr-scope,label){display:flex;align-items:center;gap:4px;flex:none}
.or-trace header strong {font-family:var(--oc-serif);font-size:15px;margin-inline:3px auto}
.or-trace button,.or-trace select {
  color:inherit; font:inherit; border:0; border-radius:8px; cursor:pointer; padding:5px 7px; background:transparent;
}
.or-trace header button {display:flex;padding:5px}
.or-trace :is(button:hover,button[aria-current=true],select) {background:var(--or-hover)}
.or-trace button:focus-visible {outline:1px solid currentColor;outline-offset:-1px}
.or-trace nav {background:var(--or-hover);border-radius:10px;padding:2px;gap:1px}
.or-trace nav button {flex:1;white-space:nowrap}
.or-trace nav button[aria-pressed=true] {background:var(--or-ink);color:var(--or-surface);font-weight:600}
.tr-scope :is(select,span){flex:1;min-width:0}
.tr-scope option {color:var(--or-ink);background:var(--or-surface)}
.tr-scope :is(label,button) {flex:none;font-size:12px}
.tr-scope button {border:1px solid var(--or-edge)}
.tr-list {overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;min-height:56px}
.tr-list button{display:block;width:100%;text-align:left}
.or-trace :is(small,span){display:block;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.or-trace :is(p,small){color:var(--or-dim);font-size:12px}
.or-trace p {margin:7px}
</style>

<style>
#app .oc-reading [data-trace-dim]:not(:hover, :focus-within, .selected, .sel, .editing, .flash) {
  opacity: .23;
}
</style>
