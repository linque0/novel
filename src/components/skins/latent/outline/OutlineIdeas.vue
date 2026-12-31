<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useWorkStore } from '../../../../stores/work'
import { uid } from '../../../../db/database'
import { ideaTree, ideaPath, materializeIdeas, shiftIdea } from './outline-ideas.js'

const props=defineProps({owner:String,board:Object,disabled:Boolean,rect:Object,rects:Array,size:Object,side:String})
const emit=defineEmits(['close','created'])
const work=useWorkStore()
const anchor=computed(()=>work.olnodes.find(n=>n.id===props.owner&&!n.deletedAt))
const rows=computed(()=>anchor.value?.storyIdeas ?? [])
const tree=computed(()=>ideaTree(rows.value))
const active=ref(null), folded=ref(new Set()), mode=ref(''), field=ref(null), input=ref(''), message=ref('')
const kind=ref('因果'), layout=ref('out'), side=ref(props.side||'after'), panel=ref(null)
const selected=computed(()=>tree.value?.byId.get(active.value))
const path=computed(()=>ideaPath(tree.value,active.value))
const visible=computed(()=>{
  const list=[],hidden=new Set()
  for(const n of tree.value?.flat||[]){
    if(hidden.has(n.parent)||folded.value.has(n.parent))hidden.add(n.id)
    else list.push(n)
  }
  return list
})
let token=''
const signature=()=>JSON.stringify([work.work?.id,anchor.value?.id,anchor.value?.parentId,anchor.value?.updatedAt,props.board.revision,rows.value])
function ready(){
  if(!anchor.value||!tree.value||props.disabled||token!==signature()||!work.olnodeCanWrite(anchor.value.id)){
    message.value='卡片已变化或暂不可写，请保留输入后重新打开。'
    return false
  }
  return true
}
function focus(){
  nextTick(()=>{
    const el=panel.value?.querySelector('[aria-current=true]')
    el?.focus({preventScroll:true})
    el?.scrollIntoView({block:'nearest'})
  })
}
function choose(id){
  active.value=id
  message.value=''
  focus()
}
function edit(next){
  if(!anchor.value || props.disabled || !tree.value)return
  mode.value=next
  message.value=''
  token=signature()
  if(next==='rename')input.value=selected.value?.title||''
  else input.value=''
  nextTick(()=>{field.value?.focus();field.value?.select()})
}
function update(ideas){
  if(!ready() || !ideaTree(ideas))return false
  if(!work.olnodeApplyBoard(props.board,[{id:props.owner,storyIdeas:ideas}])){
    message.value='未保存，请检查其他窗口中的编辑。'
    return false
  }
  mode.value=''
  input.value=''
  message.value=''
  return true
}
function apply(){
  const title=input.value.trim()
  if(!title||!ready())return
  if(mode.value==='rename'){
    if(title===selected.value?.title){mode.value='';return focus()}
    if(update(rows.value.map(n=>n.id===active.value?{...n,title}:n)))focus()
    return
  }
  const row=selected.value
  const parent=mode.value==='child'?row?.id:mode.value==='peer'?row?.parent:null
  const id=uid()
  const added={id,parent:parent||null,title,side:mode.value==='new'?side.value:row?.side||side.value}
  if(update([...rows.value,added])){
    folded.value.delete(parent)
    choose(id)
  }
}
function promote(){
  if(!ready())return
  const plan=materializeIdeas({nodes:work.olnodes,board:props.board,owner:anchor.value,id:active.value,
    kind:kind.value,uid,rect:props.rect,size:props.size,occupied:props.rects,layout:layout.value})
  if(!plan||!work.olnodeApplyBoard(props.board,plan.nodePatch)){
    message.value='当前层无法放置，推演仍完整保留。'
    return
  }
  emit('created',plan.id)
}
function move(delta){
  const next=shiftIdea(rows.value,active.value,delta)
  token=signature()
  if(next&&update(next))focus()
}
function remove(){
  if(!selected.value||tree.value.children.has(active.value))return
  const parent=selected.value.parent
  if(update(rows.value.filter(r=>r.id!==active.value)))choose(parent)
}
function toggle(id){if(folded.value.has(id))folded.value.delete(id);else folded.value.add(id)}
function keys(e){
  if(e.isComposing||e.keyCode===229)return
  if(e.key==='Escape'){
    e.preventDefault()
    if(mode.value){mode.value='';input.value='';message.value='';focus()}
    else emit('close')
    return
  }
  if(mode.value||!e.target.matches('.idea-title'))return
  const id=e.target.dataset.idea, node=tree.value.byId.get(id)
  if(!node)return
  active.value=id
  if(e.key==='Tab'&&!e.shiftKey)edit('child')
  else if(e.key==='Enter')edit('peer')
  else if(e.key==='ArrowLeft'||(e.key==='Tab'&&e.shiftKey&&node.parent))choose(node.parent)
  else if(e.key==='ArrowRight'){folded.value.delete(id);choose(tree.value.children.get(id)?.[0]?.id||id)}
  else if(e.key==='ArrowUp'||e.key==='ArrowDown'){
    const delta=e.key==='ArrowUp'?-1:1
    if(e.altKey)move(delta)
    else choose(visible.value[visible.value.findIndex(n=>n.id===id)+delta]?.id||id)
  }else return
  e.preventDefault()
}
watch(()=>[work.work?.id,props.owner],()=>emit('close'))
watch(rows,()=>{if(!mode.value&&!selected.value)active.value=visible.value[0]?.id||null})
onMounted(()=>{if(!rows.value.length||props.side)edit('new');else choose(visible.value[0]?.id)})
</script>
<template>
  <section ref="panel" class="oc-ideas" role="dialog" aria-label="剧情推演" @keydown.stop="keys" @mousedown.stop @dblclick.stop @wheel.stop @contextmenu.prevent.stop>
    <header><strong>推演</strong><span>{{anchor?.title||'事件'}} · {{rows.length}}</span><button aria-label="关闭推演" @click="emit('close')">×</button></header>
    <p v-if="!tree||!anchor">原始分支不可用，暂时停止编辑。</p>
    <template v-else>
      <div class="idea-list">
        <div v-for="n in visible" :key="n.id" class="idea-row" :style="{marginLeft:Math.min(6,n.depth)*15+'px'}">
          <button v-if="tree.children.has(n.id)" :disabled="!!mode" :aria-expanded="!folded.has(n.id)" :aria-label="folded.has(n.id)?'展开分支':'收起分支'" @click="toggle(n.id)">{{folded.has(n.id)?'▸':'▾'}}</button>
          <i v-else></i>
          <button class="idea-title" :disabled="!!mode" :data-idea="n.id" :aria-current="active===n.id" @click="choose(n.id)" @dblclick.stop="choose(n.id);edit('rename')">
            <small v-if="!n.depth">{{n.side==='before'?'前因':'后续'}}</small>{{n.title}}<small v-if="folded.has(n.id)"> · {{tree.children.get(n.id)?.length}}</small>
          </button>
        </div>
      </div>
      <div v-if="mode==='promote'" class="idea-sub">
        <p>将这条路径的 {{path.length}} 个构思转为事件，其他分支保留。可一次撤销。</p>
        <p class="idea-path">{{(selected?.side==='before'?[...path].reverse():path).map(n=>n.title).join(' → ')}}</p>
        <div class="idea-actions">
          <select aria-label="事件关系" v-model="kind"><option v-for="k in ['因果','伏笔','冲突','关联']" :key="k">{{k}}</option></select>
          <select aria-label="排列方向" v-model="layout"><option value="out">横向</option><option value="down">纵向</option></select>
          <button class="accent" @click="promote">确认转入</button>
          <button @click="mode=''">取消</button>
        </div>
      </div>
      <div v-else-if="mode==='remove'" class="idea-actions">
        <span>移除此构思？</span><button class="accent" @click="remove">移除</button><button @click="mode=''">取消</button>
      </div>
      <div v-else-if="mode" class="idea-actions">
        <select v-if="mode==='new'" v-model="side" aria-label="分支方向"><option value="after">后续</option><option value="before">前因</option></select>
        <input ref="field" v-model="input" aria-label="构思内容" :placeholder="mode==='peer'?'同级的另一种可能':mode==='child'?'接下来会怎样？':'写下一个可能性'" @keydown.enter="!$event.isComposing && $event.keyCode!==229 && apply()"/>
        <button class="accent" :disabled="!input.trim()" @click="apply">{{mode==='rename'?'修改':'记下'}}</button>
        <button @click="mode='';input='';message='';focus()">取消</button>
      </div>
      <div v-else class="idea-actions">
        <button @click="edit('new')">＋ 起始分支</button>
        <template v-if="selected">
          <button @click="edit('child')">延伸</button>
          <button @click="edit('peer')">同级</button>
          <button @click="edit('rename')">改名</button>
          <button :disabled="tree.children.has(active)" title="有下级的构思需先处理下级" @click="edit('remove')">移除</button>
          <button class="accent" @click="edit('promote')">转为事件</button>
        </template>
      </div>
      <p v-if="message" role="alert">{{message}}</p>
      <small v-else>仅作推演 · 选中分支后 Tab 延伸，回车添同级，Alt + ↑↓ 调序</small>
    </template>
  </section>
</template>
<style scoped>
.oc-ideas {position:absolute;right:14px;top:calc(var(--or-top,44px) + 10px);width:min(408px,calc(100% - 28px));max-height:calc(100% - var(--or-bottom,72px) - var(--or-top,44px) - 22px);display:flex;flex-direction:column;gap:10px;overflow:auto;padding:12px 14px;border:1px solid var(--or-edge);border-radius:15px;color:var(--or-ink);background:var(--or-surface);backdrop-filter:blur(18px);box-shadow:0 10px 32px #0002;z-index:64;font-size:13px}
header,.idea-row,.idea-actions {display:flex;align-items:center;gap:5px}
header span,.idea-title,.idea-actions input{min-width:0;flex:1}
header span {overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
header strong {font-family:var(--font-title);font-size:16px}
button,select,input {border:1px solid transparent;border-radius:7px;padding:5px 7px;color:inherit;background:transparent;font:inherit;line-height:1.4}
button:hover:not(:disabled),select,input{background:var(--or-hover)}
button:disabled{opacity:.5}
input,.accent,.idea-title[aria-current=true]{border-color:var(--or-edge);background:var(--or-hover)}
option {color:var(--text);background:var(--bg)}
.idea-row {border-left:1px dashed var(--or-edge);padding:3px 0}
.idea-title{text-align:left;overflow-wrap:anywhere}
.idea-list{overflow:auto;min-height:0}
.idea-row i{width:12px;border-top:1px solid var(--or-edge)}
.idea-actions{flex-wrap:wrap}
.idea-actions input{min-width:100px}
small,header span{color:var(--or-dim);font-size:11px}
.idea-title small{margin-right:7px}
.idea-sub p{margin:0 0 8px;overflow-wrap:anywhere}
.idea-path {max-height:96px;overflow:auto}
</style>
