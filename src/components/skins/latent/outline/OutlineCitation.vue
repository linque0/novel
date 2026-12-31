<script setup>
import { computed, onMounted, ref } from 'vue'
import { useWorkStore } from '../../../../stores/work'
import { parseTarget, previewFor, jumpTo } from '../../../../services/doublelinks'
const props=defineProps({ request:Object })
const emit=defineEmits(['close'])
const work=useWorkStore()
const {node,board,valid}=props.request
const dialog=ref(null)
const target=parseTarget(node.refId)
const source=computed(()=>previewFor(target))
const follow=ref(node.citeDisplay?.follow ?? !node.title)
const alias=ref(node.title||'')
const mode=ref(node.citeDisplay?.mode || 'note')
const excerpt=ref(node.citeDisplay?.excerpt ?? source.value?.body?.slice(0,160) ?? '')
const warning=ref('')
const original=JSON.stringify(node)
const initial=JSON.stringify(source.value)
function save(){
  if(!valid()||!work.olnodeCanWrite(node)||original!==JSON.stringify(node)||initial!==JSON.stringify(source.value)){
    warning.value='资料、卡片或编辑权限已变化，已保留本次输入。'
    return
  }
  const patch={id:node.id,citeDisplay:{follow:follow.value,mode:mode.value,excerpt:excerpt.value}}
  if(!follow.value)patch.title=alias.value.trim()
  if(JSON.stringify(node.citeDisplay)!==JSON.stringify(patch.citeDisplay)||(!follow.value&&node.title!==patch.title)){
    if(!work.olnodeApplyBoard(board,[patch])){warning.value='保存未完成，请检查画布是否可以编辑。';return}
  }
  emit('close')
}
function open(){
  if(!valid()||!source.value||!target)return
  emit('close')
  jumpTo({...target,workId:work.work.id})
}
onMounted(()=>dialog.value.showModal())
</script>
<template>
  <dialog ref="dialog" class="or-citation" aria-label="引用展示" @cancel.prevent="emit('close')" @keydown.stop @mousedown.stop>
    <header><strong>引用展示</strong><button type="button" aria-label="关闭" @click="emit('close')">×</button></header>
    <article v-if="source"><b>{{source.kindLabel}} · {{source.title}}</b><p>{{source.body}}</p></article>
    <p v-else>来源暂不可用，原有文字仍保留。</p>
    <label><input v-model="follow" type="checkbox" /> 跟随来源标题</label>
    <input v-if="!follow" v-model="alias" type="text" aria-label="卡片别名" placeholder="卡片别名"/>
    <label>卡片内容
      <select v-model="mode" aria-label="卡片内容">
        <option value="note">本卡笔记</option><option value="title">只看标题</option>
        <option value="live">同步来源摘要</option><option value="excerpt">固定摘录</option>
      </select>
    </label>
    <textarea v-if="mode==='excerpt'" v-model="excerpt" aria-label="固定摘录" rows="4"/>
    <p v-if="warning" role="alert">{{warning}}</p>
    <footer><button type="button" :disabled="!source" @click="open">打开来源</button><button type="button" @click="emit('close')">取消</button><button type="button" class="save" @click="save">应用</button></footer>
  </dialog>
</template>
<style scoped>
.or-citation{color:var(--or-ink);background:var(--or-surface);border:1px solid var(--or-edge);width:min(418px,92vw);max-height:85vh;overflow:auto;border-radius:16px;padding:16px;box-shadow:0 12px 45px #0003;backdrop-filter:blur(20px);margin:auto;font-size:14px}
.or-citation[open]{display:flex;flex-direction:column;gap:12px}
.or-citation::backdrop{background:#15121e55}
header,footer,label{display:flex;gap:8px;align-items:center}
header strong,footer button:first-child{margin-right:auto}
article{padding:12px;border:1px solid var(--or-edge);border-radius:10px;max-height:188px;overflow:auto;overflow-wrap:anywhere}
article p{white-space:pre-wrap;line-height:1.7;color:var(--or-dim);margin:6px 0 0}
select,button,textarea,input[type=text]{color:inherit;background:var(--or-hover);font:inherit;padding:6px 10px;border:1px solid var(--or-edge);border-radius:8px}
option {color:var(--text);background:var(--bg-panel)}
button.save{background:var(--or-ink);color:var(--or-surface)}
</style>
