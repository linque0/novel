<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useWorkStore } from '../../../../stores/work'
import { uid } from '../../../../db/database'
import { builtInStories, captureStory, inspectStory, insertStory, parseStoryOutline } from './outline-story-templates.js'
import Glyph from './OutlineGlyph.vue'

const props = defineProps({ request: {type:Object,required:true} })
const emit = defineEmits(['close','inserted'])
const work = useWorkStore()
const data = props.request
const panel = ref(null)
const tab = ref(data.seed ? 'text' : data.save ? 'save' : 'library')
const selected = ref(0)
const name = ref('')
const text = ref(data.seed || '')
const message = ref('')
const removing = ref(false)
// 仅在第一次打开选区预览时冻结结构，确认保存前再次对照。
let captured
const raw = data.board.storyTemplates
const library = [...builtInStories,...(Array.isArray(raw) ? raw : [])]
const custom = computed(() => tab.value === 'library' && selected.value >= builtInStories.length)
const tabs = [
  { key:'library',label:'模板库' },{ key:'save',label:'保存选区' },{ key:'text',label:'导入文本' }
]
const preview = computed(() => {
  try {
    let story
    if (tab.value === 'save') {
      captured ??= captureStory(work.olnodes, data)
      story = captured.story
    } else if (tab.value === 'text') story = parseStoryOutline(text.value)
    else story = library[selected.value]
    return { story,...inspectStory(story) }
  } catch (e) {
    return { error:e.message }
  }
})
watch([tab,selected,name,text], () => { removing.value = false; message.value = '' })
onMounted(() => panel.value?.showModal())

async function copyOutline() {
  try {
    await navigator.clipboard.writeText(preview.value.markdown)
    message.value = '已复制标题和层级，不含连线。'
  } catch {
    message.value = '剪贴板不可用，请选中预览标题复制。'
  }
}
function apply() {
  if (!data.valid() || !work.olnodeCanWrite(data.scopeId)) {
    message.value = '画布已变更或当前不可编辑，请重新打开模板。'
    return
  }
  try {
    if (removing.value || tab.value === 'save') {
      if (raw !== undefined && !Array.isArray(raw)) throw new Error('此书模板库格式无法识别，未更改原数据')
      const storyTemplates = [...(raw || [])]
      if (removing.value) {
        if (!custom.value) return
        storyTemplates.splice(selected.value-builtInStories.length,1)
      } else {
        const title = name.value.trim()
        if (!title || !preview.value.story) return
        if (storyTemplates.some(t => t?.title === title)) throw new Error('本书已有同名模板，请另取名称')
        const current = captureStory(work.olnodes, data)
        if (JSON.stringify(current) !== JSON.stringify(captured) ||
            !current.sourceIds.every(id => work.olnodeCanWrite(id))) {
          throw new Error('选区已变更或被其他窗口锁定，请重新选择。')
        }
        storyTemplates.push({ ...current.story,title })
      }
      if (!work.olnodeApplyBoard({ ...data.board,storyTemplates })) throw new Error('模板库已变更，请重新打开。')
      window.$msg?.success(removing.value ? '已移除模板，可撤销' : '已保存到本书模板库')
      emit('close')
      return
    }
    const plan = insertStory(preview.value.story, work.olnodes, { ...data,uid })
    if (!work.olnodeApplyBoard(plan.board,plan.nodePatch)) throw new Error('当前无法插入，请重新打开。')
    emit('inserted',plan)
  } catch (e) {
    message.value = e.message
  }
}
</script>

<template>
  <dialog ref="panel" class="or-stories" aria-label="剧情结构模板" @keydown.stop @mousedown.stop @wheel.stop
    @cancel.prevent="emit('close')" @click.self="emit('close')">
    <section>
      <header>
        <strong>剧情结构模板</strong>
        <button type="button" aria-label="关闭模板" @click="emit('close')"><Glyph name="close"/></button>
      </header>
      <nav aria-label="模板操作">
        <button v-for="t in tabs" :key="t.key" type="button" :aria-pressed="tab===t.key"
          @click="tab=t.key">{{t.label}}</button>
      </nav>
      <label v-if="tab==='library'">选择模板
        <select v-model="selected">
          <option v-for="(t,i) in library" :key="i" :value="i">
            {{ i >= builtInStories.length ? '本书 · ' : '' }}{{ typeof t?.title==='string' ? t.title : '未知模板' }}
          </option>
        </select>
      </label>
      <template v-else-if="tab==='save'">
        <label>模板名称<input v-model="name" placeholder="例如，初遇与误会" maxlength="60"></label>
        <small>仅保存标题、层级、相对位置和内部连线。章节、分卷及引用换成占位便签，正文与图片不随模板保存。</small>
      </template>
      <label v-else class="entry">每行一个标题，用缩进表示下级。带下级的标题将成为容器。
        <textarea v-model="text" rows="4" placeholder="- 第一幕&#10;  - 主角登场&#10;  - 意外来信" spellcheck="false"/>
      </label>
      <template v-if="preview.story">
        <div class="summary">
          <span>预览 · {{preview.story.rows.length}} 个模块 · {{preview.story.edges.length}} 条连线</span>
          <button type="button" @click="copyOutline">复制为 Markdown</button>
        </div>
        <div class="preview">
          <div v-for="(row,i) in preview.story.rows" :key="i" class="item"
            :style="{paddingLeft:Math.min(10,preview.levels[i])*12+'px'}">
            <Glyph :name="row.kind" :size="13"/><span>{{row.title}}</span>
          </div>
          <div v-if="preview.story.edges.length" class="edges">
            <div v-for="(edge,i) in preview.story.edges" :key="i">
              {{edge.start?'分叉点':preview.story.rows[edge.from].title}}
              <small>{{edge.arrows==='--'?'—':edge.arrows==='<->'?'↔':'→'}} {{edge.kind}}</small>
              {{edge.end?'分叉点':preview.story.rows[edge.to].title}}
            </div>
          </div>
        </div>
      </template>
      <p v-else>{{preview.error}}</p>
      <small v-if="!removing && tab!=='save'">插入到{{data.scopeId?'当前容器':'全书情节'}}的空白处，保留原有模块。</small>
      <div v-if="message" role="status">{{message}}</div>
      <footer>
        <button v-if="custom && !removing && preview.story" type="button" @click="removing=true">移除模板</button>
        <span v-if="removing">仅移除模板，已插入的内容保留。</span>
        <button type="button" @click="removing ? removing=false : emit('close')">取消</button>
        <button type="button" class="primary" :disabled="!preview.story || (tab==='save' && !name.trim())" @click="apply">
          {{removing?'确认移除':tab==='save'?'保存到本书':'插入当前层'}}
        </button>
      </footer>
    </section>
  </dialog>
</template>

<style scoped>
.or-stories {
  margin:auto; padding:0; width:min(500px,calc(100vw - 24px)); max-height:calc(100dvh - 24px);
  border:1px solid var(--or-edge); border-radius:18px; background:var(--or-surface); color:var(--or-ink);
  box-shadow:0 16px 54px #180e2945; backdrop-filter:blur(26px); font-size:13px; scrollbar-width:thin;
}
.or-stories::backdrop { background:rgb(17 10 30 / 23%); }
.or-stories section { display:flex; flex-direction:column; gap:11px; padding:16px 18px; }
.or-stories :is(header,nav,.summary,footer,label,.item) { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.or-stories :is(header,.summary) { justify-content:space-between; }
.or-stories strong { font-size:16px; font-weight:500; }
.or-stories button { border:0; border-radius:9px; background:transparent; color:inherit; padding:7px 9px; font:inherit; cursor:pointer; }
.or-stories button:disabled { opacity:.5; cursor:default; }
.or-stories :is(button:hover,button[aria-pressed=true]) { background:var(--or-hover); }
.or-stories :is(button,input,select,textarea):focus-visible { outline:1px solid currentColor; }
.or-stories :is(select,input,textarea) { flex:1; min-width:0; padding:8px; background:var(--or-hover); border-radius:9px; border:1px solid var(--or-edge); color:inherit; font:inherit; }
.or-stories option { background:var(--bg-panel); color:var(--text); }
.or-stories .entry { flex-direction:column; align-items:stretch; }
.or-stories textarea { flex:auto; resize:vertical; min-height:70px; max-height:32dvh; }
.or-stories :is(small,p) { color:var(--or-dim); font-size:12px; line-height:1.6; margin:0; }
.or-stories .preview { max-height:min(34dvh,310px); overflow:auto; padding:10px 12px; background:var(--or-hover); border-radius:10px; scrollbar-width:thin; user-select:text; overflow-wrap:anywhere; }
.or-stories .item { line-height:1.9; flex-wrap:nowrap; }
.or-stories .edges { margin-top:8px; padding-top:8px; border-top:1px solid var(--or-edge); line-height:1.8; }
.or-stories footer { justify-content:flex-end; }
.or-stories footer>:first-child:nth-last-child(3) { margin-right:auto; }
.or-stories button.primary { background:var(--or-ink); color:var(--or-surface); }
</style>
