<script setup>
import { nextTick, ref, watch } from 'vue'
import Glyph from './OutlineGlyph.vue'

const props = defineProps({ frames:Object, nodeById:Function, scopeTitle:String })
const dialog = ref(null)
const input = ref(null)
const title = ref('')
const edit = ref(null)
const removing = ref(null)
const status = ref('')
const focus = () => nextTick(()=>{ input.value?.focus(); input.value?.select() })
watch(() => props.frames.open, open => {
  if (!open) return
  edit.value=removing.value=null
  title.value=status.value=''
  nextTick(() => { dialog.value?.showModal(); focus() })
}, {immediate:true})
function rename(row) {
  removing.value=null
  edit.value=row.id
  title.value=row.name
  focus()
}
async function save(event) {
  if (event?.isComposing || event?.keyCode===229) return
  const rename=!!edit.value
  if (!await props.frames.change(rename?'rename':'save',edit.value,title.value)) return
  status.value=rename?'已更名':'已保存当前视角'
  title.value=''
  edit.value=null
  focus()
}
async function remove(id) {
  if (removing.value===id) {
    if (await props.frames.change('remove',id)) status.value='已移除取景框'
    removing.value=null
  } else removing.value=id
}
</script>

<template>
  <dialog v-if="frames.open" ref="dialog" class="or-frames" aria-label="取景框"
    @cancel.prevent="frames.open=false" @click.self="frames.open=false" @keydown.stop>
    <section>
      <header>
        <strong>取景框</strong>
        <small>本书 · {{ frames.saved.length }} 个</small>
        <button type="button" aria-label="关闭取景框" @click="frames.open=false"><Glyph name="close"/></button>
      </header>
      <div class="of-create">
        <input ref="input" v-model="title" maxlength="48" :disabled="frames.saving" aria-label="取景框名称"
          :placeholder="edit?'新的取景框名称':'为当前视角命名'" @keydown.enter="save">
        <button type="button" class="of-save" :disabled="frames.saving || !title.trim()" @click="save">{{ edit?'确认更名':'保存视角' }}</button>
        <button v-if="edit" type="button" @click="edit=null; title=''">取消</button>
      </div>
      <div class="of-status" role="status"><span>{{ scopeTitle }}</span><small>{{ status }}</small></div>
      <div class="of-list">
        <p v-if="!frames.saved.length">保存画布的层级、位置与缩放，按顺序回看剧情。</p>
        <div v-for="(row,i) in frames.saved" :key="row.id" class="of-row">
          <button type="button" class="of-jump" :title="row.name" :aria-current="row.id===frames.active?.id"
            :disabled="!frames.exists(row) || frames.saving" @click="frames.play(row.id)">
            <small>{{ i+1 }}</small>
            <span>
              <span>{{ row.name }}</span>
              <small>{{ !frames.exists(row)?'原容器已移除':row.scopeId?(nodeById(row.scopeId)?.title || '容器'):'全书情节' }} · {{ Math.round(row.zoom*100) }}%</small>
            </span>
          </button>
          <button type="button" aria-label="上移取景框" title="上移" :disabled="i===0 || frames.saving" @click="frames.change('up',row.id)">↑</button>
          <button type="button" aria-label="下移取景框" title="下移" :disabled="i===frames.saved.length-1 || frames.saving" @click="frames.change('down',row.id)">↓</button>
          <button type="button" :disabled="frames.saving" @click="rename(row)">更名</button>
          <button type="button" :disabled="frames.saving || edit===row.id" @click="remove(row.id)" @blur="removing=null">{{ removing===row.id?'确认移除':'移除' }}</button>
        </div>
      </div>
    </section>
  </dialog>
  <div v-else-if="frames.active" class="of-review" role="group" aria-label="按取景框复盘" @mousedown.stop @wheel.stop>
    <button type="button" aria-label="上一个取景框" title="上一个取景框" :disabled="!frames.previous" @click="frames.play(frames.previous)">‹</button>
    <button type="button" class="of-current" title="打开取景框列表" @click="frames.open=true">
      <small>{{ frames.index+1 }}/{{ frames.saved.length }}</small>
      <span>{{ frames.active.name }}</span>
    </button>
    <button type="button" aria-label="下一个取景框" title="下一个取景框" :disabled="!frames.next" @click="frames.play(frames.next)">›</button>
    <button type="button" @click="frames.returnToOrigin()">回到原处</button>
    <button type="button" aria-label="结束复盘" title="留在当前画面" @click="frames.exit()"><Glyph name="close" :size="14"/></button>
  </div>
</template>

<style scoped>
.or-frames,.of-review {
  color:var(--or-ink);
  background:var(--or-surface);
  border:1px solid var(--or-edge);
  box-shadow:0 12px 42px #180e2938;
  backdrop-filter:blur(24px);
  font-size:13px;
}
.or-frames {
  margin:auto;
  padding:0;
  border-radius:18px;
  width:min(480px,calc(100vw - 28px));
  max-height:calc(100dvh - 28px);
  overflow:hidden;
}
.or-frames::backdrop { background:rgb(17 10 30 / 23%); }
.or-frames section {
  display:flex;
  gap:10px;
  flex-direction:column;
  box-sizing:border-box;
  padding:14px;
  max-height:calc(100dvh - 28px);
}
.or-frames :is(header,button,.of-row,.of-create,.of-status),.of-review,.of-review button {
  display:flex;
  align-items:center;
  gap:5px;
}
.or-frames header { gap:12px; }
.or-frames strong { font-size:16px; }
.or-frames header button { margin-left:auto; }
.or-frames small,.of-review small { font-size:12px; color:var(--or-dim); font-variant-numeric:tabular-nums; }
.or-frames button,.of-review button {
  color:inherit;
  font:inherit;
  border:0;
  padding:6px;
  background:none;
  border-radius:8px;
  white-space:nowrap;
  cursor:pointer;
}
.or-frames button:disabled,.of-review button:disabled { opacity:.46; cursor:default; }
.or-frames :is(button:hover,button[aria-current=true]),.of-review button:hover,.of-create input { background:var(--or-hover); }
.or-frames .of-save { padding:8px 10px; background:var(--or-ink); color:var(--or-surface); }
.of-create input { min-width:0; border:1px solid var(--or-edge); padding:8px 10px; border-radius:9px; flex:1; font:inherit; color:inherit; }
.of-create input::placeholder { color:var(--or-dim); }
.of-status { color:var(--or-dim); font-size:12px; justify-content:space-between; }
.of-status small { flex:none; }
.of-list { overflow:auto; max-height:min(432px,52dvh); scrollbar-width:thin; }
.of-list p { color:var(--or-dim); margin:6px auto; line-height:1.6; }
.of-row { padding:4px 0; border-top:1px solid var(--or-edge); }
.of-jump { min-width:0; flex:1; text-align:left; }
.of-jump>small { min-width:1.5em; }
.of-jump>span { min-width:0; }
.of-jump>span>*,.of-current span,.of-status span { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.of-review {
  box-sizing:border-box;
  padding:3px;
  gap:2px;
  position:absolute;
  z-index:10;
  top:calc(var(--or-top) + 10px);
  left:50%;
  transform:translateX(-50%);
  max-width:calc(100% - 20px);
  border-radius:12px;
}
.of-review .of-current { min-width:0; max-width:184px; }
.of-review button:first-child,.of-review button:nth-child(3) { font-size:19px; line-height:1; padding-inline:10px; }
@media(max-width:390px) {
  .of-row { flex-wrap:wrap; justify-content:flex-end; }
  .of-jump { flex-basis:100%; }
}
</style>
