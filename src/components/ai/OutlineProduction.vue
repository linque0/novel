<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { NModal } from 'naive-ui'
import { useWorkStore } from '../../stores/work.js'
import { useOutlineProduction } from '../../composables/useOutlineProduction.js'
import { assertRouteOrder, buildOutlineRoute } from '../../services/ai/outline-route.js'
import { shallowRun } from '../../services/ai/shallow-run-state.js'
import { plainChapter } from '../../services/project/text.js'
import { workflowProposal } from '../../services/ai/task-proposals.js'
import { sourceManifest } from '../../services/project/normalize.js'

const props = defineProps({selection:{type:Array,required:true}})
const emit = defineEmits(['close'])
const work = useWorkStore()
const { run, current, chapters, original, whole, checked, history, busy, phase, error, preview,
  execute, stop, refresh, start, save, plan, write, coverage, adopt, approveState, undoState, next, undo, reverse } = useOutlineProduction()
const mode = ref('route'), from = ref(''), to = ref(''), binding = ref('')
const selected = ref([...props.selection]), instruction = ref(''), editor = ref(null)
const selectionMode = ref(selected.value.length ? 'nodes' : 'chapters')
const plans = computed(() => work.olnodes.filter(n => !n.deletedAt && n.outlineNature !== 'written'))
const ids = ref(work.selChapterId ? [work.selChapterId] : [])
const volume = ref(''), queue = ref([]), newPlanChapter = ref(''), suggestion = ref('')
const phaseNames = { drafting:'起草',review:'核查',revision:'局部修订',recheck:'复核' }
const pending = computed(() => run.value?.pending)
const finished = computed(() => run.value?.scenes.length > 0 && run.value.completed.length === run.value.scenes.length)
const graphRows = computed(() => preview.value?.rows || [])
const maps = computed(() => graphRows.value.filter(n => n.kind === 'container').map(group => {
  const nodes = graphRows.value.filter(n => n.parentId === group.id)
  const byId = new Map(nodes.map(node => [node.id,node]))
  const paths = []
  for (const node of nodes) for (const edge of node.rels) {
    const target = byId.get(edge.toId)
    if (!target) continue
    const x = node.canvasX + node.w, y = node.canvasY + node.h/2
    const end = target.canvasY + target.h/2
    paths.push({id:edge.id,kind:edge.kind,d:'M'+x+' '+y+' C'+(x+60)+' '+y+' '+(target.canvasX-60)+' '+end+' '+target.canvasX+' '+end})
  }
  return {group,nodes,paths,width:Math.max(...nodes.map(n=>n.canvasX+n.w))+32,height:Math.max(...nodes.map(n=>n.canvasY+n.h))+32}
}))
const closeFailed = ref(false)
const name = n => n.title || n.text?.slice(0,35) || '未命名节点'
function build() {
  error.value = ''
  try {
    const options = selectionMode.value === 'nodes' ? {nodeIds:selected.value,bindChapterId:binding.value}
      : selectionMode.value === 'path' ? {start:from.value,end:to.value,bindChapterId:binding.value} : {chapterIds:ids.value}
    queue.value = buildOutlineRoute(work,options)
  } catch (e) { queue.value = []; error.value = e.message }
}
onMounted(() => {
  if (selected.value.length) build()
  refresh().catch(e => { error.value = e.message })
})
watch([selectionMode,selected,ids,from,to,binding], () => { queue.value = []; error.value = '' }, {deep:true})
watch(ids, () => {
  if (preview.value?.card.status !== 'applied') preview.value = null
}, {deep:true})
function chooseVolume() {
  ids.value = chapters.value.filter(ch => (!volume.value || ch.volumeId === volume.value) &&
    (mode.value !== 'reverse' || plainChapter(ch))).map(ch => ch.id)
}
function move(index, delta) {
  const order = [...queue.value]
  const [item] = order.splice(index,1)
  order.splice(index+delta,0,item)
  try {
    assertRouteOrder(order)
    queue.value = order
    error.value = ''
  } catch (e) { error.value = e.message }
}
function close() {
  if (busy.value) return
  execute(async () => {
    if (run.value) {
      try { await save() }
      catch (e) { closeFailed.value = true; throw e }
    }
    emit('close')
  })
}
function locate(row) {
  if (!checked.value || row.start == null) return
  const field = editor.value
  field.focus()
  field.setSelectionRange(row.start,row.start+row.quote.length)
  // 在相同宽度的文本框中测量自动折行后的实际偏移。
  const measure = field.cloneNode()
  measure.style.cssText = 'position:absolute;visibility:hidden;height:0;min-height:0;width:'+field.offsetWidth+'px;overflow-y:scroll'
  field.after(measure)
  measure.value = whole.value.slice(0,row.start)
  field.scrollTop = Math.max(0,measure.scrollHeight-field.clientHeight/2)
  measure.remove()
}
async function applyGraph() {
  const {card} = preview.value
  const result = await work.applyAiProposal(card,{action:'apply'})
  work.navTo('outline')
  work.outlineView = 'canvas'
  work.canvasPrefs.scopeId = null
  work.selOlnodeId = result.affected[0]
  work.canvasFocusTick++
}
async function undoGraph() {
  const card = preview.value.card
  await work.undoAiApplication(card.auditId)
  card.status = 'undone'
  card.auditId = null
}
async function addPlan() {
  const chapterId = newPlanChapter.value
  const source = {workId:work.work.id,bookRevision:sourceManifest(work).hash,allowedIds:[chapterId],taskRequest:{type:'outline.plan'}}
  const card = workflowProposal({nodes:[{chapterId,title:suggestion.value.trim(),points:'承接已写支线'}]},work,source,crypto.randomUUID())
  await work.applyAiProposal(card,{action:'apply'})
  suggestion.value = ''
  window.$msg?.success('已新增后续计划纲点')
}
</script>

<template>
  <NModal :show="true" preset="card" title="浅眠 · 大纲协同" style="width:min(940px,96vw)" :mask-closable="false"
    :closable="!busy" :close-on-esc="!busy" @update:show="value => !value && close()">
    <section class="outline-production">
      <div class="bar" v-if="!run">
        <button v-for="item in [['route','沿大纲创作'],['reverse','正文反推成图'],['history','已保存路线']]" :key="item[0]"
          :aria-pressed="mode === item[0]" :disabled="busy" @click="mode=item[0];error=''">{{ item[1] }}</button>
      </div>
      <div v-if="busy" class="bar" role="status">
        {{ phase || '正在处理' }} {{ phaseNames[shallowRun?.phase] }}
        <button v-if="phase" @click="stop">停止</button>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
      <div v-if="closeFailed" class="bar">
        <span>修改尚未保存，可先复制工作稿或重试保存。</span>
        <button :disabled="busy" @click="emit('close')">放弃未保存的修改并关闭</button>
      </div>
      <fieldset :disabled="busy">
        <template v-if="!run && mode==='history'">
          <p v-if="!history.length">尚无保存的创作路线。</p>
          <button v-for="item in history" :key="item.id" class="history" @click="run=item;error=''">
            {{ item.route[item.index].title }} · 第 {{ item.index+1 }} / {{ item.route.length }} 章 ·
            {{ item.receipt ? '已确认' : '完成 '+item.completed.length+' 场' }} · {{ new Date(item.updatedAt).toLocaleString() }}
          </button>
        </template>
        <template v-if="!run && mode==='route'">
          <div class="bar">
            <label>路线来源
              <select v-model="selectionMode"><option value="nodes">画布节点</option><option value="path">起点到终点</option><option value="chapters">指定章节</option></select>
            </label>
            <label v-if="selectionMode!=='chapters'">未绑定事件的落笔章
              <select v-model="binding"><option value="">按画布关联</option><option v-for="ch in chapters" :key="ch.id" :value="ch.id">{{ ch.title }}</option></select>
            </label>
          </div>
          <div v-if="selectionMode==='nodes'" class="choices">
            <label v-for="n in plans" :key="n.id"><input v-model="selected" type="checkbox" :value="n.id">{{ name(n) }}</label>
            <p v-if="!plans.length">请先在画布添加章纲或事件。</p>
          </div>
          <div v-if="selectionMode==='path'" class="bar">
            <label>起点 <select v-model="from"><option v-for="n in plans" :key="n.id" :value="n.id">{{ name(n) }}</option></select></label>
            <label>终点 <select v-model="to"><option v-for="n in plans" :key="n.id" :value="n.id">{{ name(n) }}</option></select></label>
          </div>
        </template>
        <template v-if="!run && (mode==='reverse' || (mode==='route' && selectionMode==='chapters'))">
          <div class="bar">
            <select v-model="volume" aria-label="分卷"><option value="">全书</option><option v-for="v in work.liveVolumes" :key="v.id" :value="v.id">{{ v.title }}</option></select>
            <button @click="chooseVolume">选中{{ volume ? '整卷' : '全书' }}</button><button @click="ids=[]">清空选择</button>
          </div>
          <div class="choices">
            <label v-for="ch in chapters" :key="ch.id"><input type="checkbox" v-model="ids" :value="ch.id">{{ ch.title }}</label>
          </div>
        </template>
        <template v-if="!run && mode==='route'">
          <button @click="build">解析路线</button>
          <article v-for="(ch,i) in queue" :key="ch.chapterId">
            <div class="bar"><strong>{{ ch.title }}</strong>
              <button :disabled="!i" @click="move(i,-1)">上移</button><button :disabled="i===queue.length-1" @click="move(i,1)">下移</button>
              <button @click="queue.splice(i,1)">移除</button>
            </div>
            <p>必达 · {{ ch.must_hit.map(name).join('、') || '请补充章纲' }}</p>
            <p v-if="ch.open_foreshadows.length">待回收 · {{ ch.open_foreshadows.map(p=>p.label || name(p)).join('、') }}</p>
            <p v-if="ch.do_not_spoil.length">保留到后章 · {{ ch.do_not_spoil.map(name).join('、') }}</p>
          </article>
          <template v-if="queue.length">
            <textarea v-model="instruction" rows="2" aria-label="路线要求" placeholder="补充整条路线的写作要求"></textarea>
            <button class="primary" @click="execute(async()=>{ await start(queue,instruction); await plan() })">生成首章场景表</button>
          </template>
        </template>
        <template v-if="run">
          <div class="bar">
            <strong>{{ current.title }} · 第 {{ run.index+1 }} / {{ run.route.length }} 章</strong>
            <button @click="execute(async()=>{await save();await refresh();run=null;mode='history'})">保存并返回</button>
          </div>
          <p>{{ run.route.map(ch=>ch.title).join(' → ') }}</p>
          <details :open="!run.scenes.length">
            <summary>章纲与场景安排 · 已完成 {{ run.completed.length }} / {{ run.scenes.length }} 场</summary>
            <p v-if="current.open_foreshadows.length">前章伏笔 · {{ current.open_foreshadows.map(p=>p.label || name(p)).join('、') }}</p>
            <p v-if="current.do_not_spoil.length">本章保留 · {{ current.do_not_spoil.map(name).join('、') }}</p>
            <fieldset :disabled="!!run.completed.length || !!pending || !!run.receipt">
              <article v-for="(scene,i) in run.scenes" :key="i">
                <label>场景 {{ i+1 }} · 目标<input v-model="scene.goal"></label>
                <div class="columns">
                  <label>视角<input v-model="scene.pov"></label>
                  <label>出场人物<input v-model="scene.characters"></label>
                  <label>目标字数<input type="number" v-model.number="scene.targetWords" min="1" max="10000"></label>
                </div>
                <label>伏笔安排<input v-model="scene.hints"></label>
                <div class="bar"><span>必达纲点</span><label v-for="p in current.must_hit" :key="p.id"><input v-model="scene.pointIds" type="checkbox" :value="p.id">{{ name(p) }}</label></div>
              </article>
            </fieldset>
          </details>
          <div class="bar" v-if="!run.receipt && !finished">
            <button v-if="!run.completed.length && !pending" @click="execute(plan)">{{ run.scenes.length ? '重新规划' : '生成场景表' }}</button>
            <button class="primary" v-if="run.scenes.length" @click="execute(write)">{{ pending ? '重试本场审修' : run.completed.length ? '继续起草本章' : '确认场景并起草本章' }}</button>
          </div>
          <details v-if="pending" open><summary>本场待审稿</summary><pre>{{ pending.shallowReview.candidate }}</pre><details v-if="pending.shallowReview.repaired"><summary>初稿</summary><pre>{{ pending.shallowReview.draft }}</pre></details></details>
          <template v-for="(scene,i) in run.completed" :key="scene.id">
            <p v-for="item in scene.residual" :key="item.quote" role="alert">第 {{ i+1 }} 场 · {{ item.reason }}「{{ item.quote }}」</p>
          </template>
          <template v-if="run.receipt">
            <p role="status">本章已确认并写入正文。</p>
            <article v-if="run.coverage?.state">
              <strong>{{ work.characters.find(c=>c.id===run.coverage.state.character)?.name }} · {{ run.coverage.state.dimension }}</strong>
              <p>{{ run.coverage.state.change }}</p>
              <q>{{ run.coverage.state.quote }}</q>
              <div class="bar">
                <button v-if="run.stateAuditId" @click="execute(undoState)">撤销人物状态</button>
                <button v-else @click="execute(approveState)">核准本章人物状态</button>
              </div>
            </article>
            <div class="bar">
              <button :disabled="!!run.stateAuditId" @click="execute(undo)">撤销本章采纳</button>
              <button class="primary" v-if="run.index+1 < run.route.length" @click="execute(next)">继续推进路线下一章</button>
            </div>
          </template>
          <template v-else-if="run.text">
            <label>本章新增工作稿
              <textarea v-model="run.text" rows="8" :readonly="!finished"></textarea>
            </label>
            <template v-if="finished">
              <div class="bar"><strong>纲点覆盖对账</strong><button @click="execute(coverage)">重新对账</button></div>
              <p v-if="!checked">请对当前版本重新核对纲点。</p>
              <template v-else>
                <div class="bar"><button v-for="(row,i) in run.coverage.rows" :key="row.id" :disabled="row.start==null" @click="locate(row)">{{ row.status }} · {{ name(current.must_hit[i]) }}</button></div>
                <label>整章预览 · 点击有引句的纲点定位<textarea ref="editor" readonly :value="whole" rows="7"></textarea></label>
                <button class="primary" @click="execute(adopt)">确认本章并{{ original ? '追加到章末' : '写入正文' }}</button>
              </template>
            </template>
          </template>
        </template>
        <template v-if="!run && mode==='reverse'">
          <button class="primary" :disabled="!ids.length" @click="execute(()=>reverse(ids))">从所选 {{ ids.length }} 章反推大纲</button>
          <template v-if="preview">
            <h3>计划与已写正文对照</h3>
            <article v-for="ch in preview.comparison" :key="ch.chapterId">
              <strong>{{ ch.title }}</strong>
              <div class="comparison">
                <div>计划有，正文未写<p v-for="p in ch.missing" :key="p.id">{{ name(p) }}</p><p v-if="!ch.missing.length">无</p>
                  <button v-else @click="work.navTo('chapters',ch.chapterId);emit('close')">回到正文补写</button></div>
                <div>正文新增支线<p v-for="(title,i) in ch.added" :key="i">{{ title }} <button v-if="preview.card.status==='applied'" @click="suggestion=title">转为后续计划</button></p><p v-if="!ch.added.length">无</p></div>
              </div>
            </article>
            <template v-if="preview.card.status!=='applied'">
              <h3>画布预览</h3>
              <div v-for="map in maps" :key="map.group.id">
                <strong>{{ map.group.title }}</strong>
                <div class="map">
                  <svg :width="map.width" :height="map.height" aria-hidden="true">
                    <defs><marker :id="'arrow-'+map.group.id" markerWidth="7" markerHeight="7" refX="7" refY="3.5" orient="auto"><path d="M0 0L7 3.5L0 7Z" fill="currentColor"/></marker></defs>
                    <path v-for="line in map.paths" :key="line.id" :d="line.d" fill="none" stroke="currentColor" stroke-width="1.5"
                      :marker-end="'url(#arrow-'+map.group.id+')'" :stroke-dasharray="line.kind==='伏笔'?'5 4':undefined" />
                  </svg>
                  <article v-for="node in map.nodes" :key="node.id"
                    :style="{left:node.canvasX+'px',top:node.canvasY+'px',width:node.w+'px',height:node.h+'px'}">
                    <small>{{ node.chapter }}</small><strong>{{ node.title }}</strong>
                    <p>{{ node.text }}</p><q>{{ node.evidence[0].quote }}</q>
                  </article>
                </div>
              </div>
              <p v-for="(edge,i) in preview.card.payload.graph.edges" :key="i">{{ preview.card.payload.nodes[edge.from].title }} → {{ preview.card.payload.nodes[edge.to].title }} · {{ edge.kind }} {{ edge.label }}</p>
              <button class="primary" @click="execute(applyGraph)">整批添加到画布</button>
            </template>
            <template v-else>
              <p>已添加独立的已写内容纲。</p>
              <div v-if="suggestion" class="bar">
                <input v-model="suggestion" aria-label="后续计划纲点">
                <select v-model="newPlanChapter" aria-label="后续章节"><option value="">选择后续章节</option><option v-for="ch in chapters" :key="ch.id" :value="ch.id">{{ ch.title }}</option></select>
                <button :disabled="!newPlanChapter || !suggestion.trim()" @click="execute(addPlan)">新增计划纲点</button>
              </div>
              <button @click="execute(undoGraph)">撤销本批已写纲</button>
            </template>
          </template>
        </template>
      </fieldset>
    </section>
  </NModal>
</template>

<style scoped>
.outline-production { max-height:72vh; overflow:auto; padding:0 10px 12px 0; color:var(--text,inherit); line-height:1.65; }
fieldset { min-width:0; padding:0; margin:0; border:0 }
.bar,.choices { display:flex; align-items:center; flex-wrap:wrap; gap:8px; margin:10px 0 }
.choices { max-height:160px; overflow:auto }
.choices label { flex:1 0 180px; overflow-wrap:anywhere }
article { margin:12px 0; padding:14px; border:1px solid var(--border,#8885); border-radius:12px; overflow-wrap:anywhere }
label { display:block; min-width:0 }
input:not([type=checkbox]),textarea,select,button { box-sizing:border-box; font:inherit; color:inherit; padding:6px 10px; border:1px solid var(--border,#8885); background:var(--surface,transparent); border-radius:8px; max-width:100% }
input:not([type=checkbox]),textarea { width:100%; margin:4px 0 8px }
textarea { line-height:1.75; resize:vertical }
button { cursor:pointer }
button:hover:not(:disabled),button[aria-pressed=true] { border-color:var(--accent,#98764d) }
button.primary { background:var(--accent,#916942); color:var(--on-accent,#fff) }
button:disabled { opacity:.6; cursor:default }
.columns,.comparison { display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:14px; margin-top:8px }
.history { display:block; margin:8px 0 }
.map { position:relative; height:320px; overflow:auto; border-radius:12px; background:var(--bg,#8881) }
.map article { position:absolute; margin:0; overflow:auto; box-sizing:border-box; background:var(--surface,#8881) }
.map small { display:block }
p { margin:6px 0 }
pre { white-space:pre-wrap; user-select:text }
[role=alert] { color:var(--panel-danger,#c45645); overflow-wrap:anywhere }
</style>
