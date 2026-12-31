<script setup>
// 桌面宿主。场景只持有只读投影，编辑必须用持久 ID 回到当前作品。
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue'
import { useDialog, useMessage } from 'naive-ui'
import { useWorkStore } from '../../../../../stores/work'
import { useUiStore } from '../../../../../stores/ui'
import { loreGraphRepo } from '../../../../../db/repo.js'
import { createRelationHistory, relationPatch } from '../../../../../services/lore-graph-relations.js'
import { graphStyleFor } from '../../../../../services/lore-graph.js'
import { buildCrystalGraph } from './graph.js'
import { sanitizeOrbitState } from './orbit-state.js'
import { mountOrbit } from './runtime.js'
import LoreGraphBar from '../LoreGraphBar.vue'

const props = defineProps({ location: {type:Object,required:true}, focused: Boolean })
const emit = defineEmits(['navigate','locate','open-target','edit-relations','change-mode','toggle-focus'])
const ui = useUiStore(), work = useWorkStore()
const dialog = useDialog(), message = useMessage()
const owner = work.work?.id
const root = ref(null), active = ref(false), loaded = ref(false)
let saved = null, scene = null, disconnected = false, warned = false
let latest = null
const current = () => !disconnected && owner && work.work?.id === owner
const isActive = () => current() && active.value && graphStyleFor(ui.loreGraphStyle,owner) === 'crystal' &&
  ui.loreView === 'map' && ui.loreMapMode === 'relations'
const graph = computed(() => {
  if (!isActive() || !loaded.value) return null
  return buildCrystalGraph({
    work:work.work, entries:work.liveMubu(), relationships:work.liveLoreLinks,
    characters:work.liveCharacters, outlines:work.outlines, olnodes:work.olnodes,
    chapters:work.liveChapters, volumes:work.liveVolumes, snippets:work.liveSnippets
  })
})

function warn() {
  if (warned || !current()) return
  warned = true
  message.warning('琉璃视角暂时无法保存，作品内容不受影响')
}
function persist(value) {
  if (!current() || ui.autosave.restoring) return
  saved = value
  loreGraphRepo.saveView(owner,value).catch(warn)
}
function dispose() {
  if (!scene) return
  scene.dispose()
  scene = null
}
function stop() {
  if (ui.loreRelationPanel?.graph === panel || ui.loreRelationPanel?.graph?.add === panel.add) ui.loreRelationPanel = null
  dispose()
  active.value = false
  latest = null
}
onMounted(async () => {
  active.value = true
  try { saved = sanitizeOrbitState(await loreGraphRepo.readView(owner)) }
  catch { warn() }
  if (current()) loaded.value = true
})
onActivated(() => { active.value = true })
onDeactivated(stop)
onBeforeUnmount(() => { stop(); disconnected = true })

// 只保存本次图谱会话的手动关系历史。不会把 Ctrl+Z 转给正文或设定树。
const history = createRelationHistory((before,after) => work.changeGraphRelation(before,after,isActive))
async function write(op, success) {
  if (!isActive()) return false
  try {
    const result = await op()
    if (result && isActive()) message.success(success)
    return result
  } catch (error) {
    message.error(error?.message || '关系未保存')
    return false
  } finally { scene?.refreshHistory() }
}

function original(id) {
  const row = work.liveLoreLinks.find(r => r.id === id && r.workId === owner)
  return row && JSON.parse(JSON.stringify(row))
}
const panel = {
  add(data) {
    const at = Date.now()
    return write(() => history.apply(null,relationPatch({
      id:crypto.randomUUID(),workId:owner,createdAt:at,updatedAt:at,color:'',
      fromKind:data.fromKind,fromId:data.fromId,toKind:data.toKind,toId:data.toId
    },data)),'关联关系已添加')
  },
  remove(id) {
    const row = original(id)
    if (!row || !isActive()) return
    dialog.warning({
      title:'解除关联关系', content:'确认解除「' + row.label + '」？条目和双链会保留。',
      positiveText:'解除',negativeText:'取消',
      onPositiveClick:() => write(() => history.apply(row,null),'关联关系已解除')
    })
  }
}

function locate(data) {
  const branch = data.ids.get(props.location.rootId)
  return {
    branch: branch != null && data.nodes[branch].children.length ? branch : null,
    active: data.ids.get(props.location.activeId) ?? -1
  }
}

watch([root,graph], ([element,data], [,previous]) => {
  const focused = element?.contains(element.ownerDocument.activeElement)
  const intro = !previous
  dispose()
  if (!element || !data?.localCount || !isActive() || !element.isConnected) return
  const {branch,active:selection} = locate(data)
  // 目录位置可由星轨或前进/后退改变，姿态与层数始终按当前分支独立恢复。
  const scope = branch == null ? 'g' : 'b' + data.nodes[branch].key
  const poses = saved?.poses || {}
  const initial = { ...saved, scope, poses, depth:poses[scope]?.depth ?? (branch == null ? 0 : 1) }
  const originals = new Map(work.liveLoreLinks.map(row => [row.id, JSON.parse(JSON.stringify(row))]))
  latest = {rootId:props.location.rootId,activeId:props.location.activeId}
  scene = mountOrbit(element,data,{
    active:selection, saved:initial, intro, save:persist,
    blocked:() => !isActive() || !!(ui.loreRelationPanel || ui.searchOpen || ui.lorePeek || ui.autosave.restoring),
    navigate(rootIndex,activeIndex) {
      if (!isActive()) return
      const rootId = data.nodes[rootIndex]?.endpoint.id || null
      const item = data.nodes[activeIndex]
      if (item?.external) return
      latest = {rootId,activeId:item?.endpoint.id || rootId}
      emit('navigate',latest)
    },
    open(node) {
      if (!isActive()) return
      if (node.external) emit('open-target',node.endpoint)
      else emit('locate',node.endpoint.id)
    },
    add(node) {
      if (isActive() && !node.external) emit('edit-relations',node.endpoint.id,panel)
    },
    commit(id,patch) {
      const row = originals.get(id)
      if (!row) return false
      if (patch === null) return write(() => history.apply(row,null),'关系已解除，双链引用已保留')
      if (!patch || typeof patch.label !== 'string') return false
      return write(() => history.apply(row, { ...relationPatch(row,patch), updatedAt:Date.now() }), '关系已更新')
    },
    historyState:history.state,
    history:back => write(() => history.move(back),back ? '已撤销关系更改' : '已重做关系更改')
  })
  if (focused) element.focus({preventScroll:true})
}, {flush:'post'})

watch(() => props.location, value => {
  if (!scene || !isActive() || !graph.value) return
  if (latest?.rootId === value.rootId && latest.activeId === value.activeId) return
  latest = value
  const {branch,active:id} = locate(graph.value)
  scene.follow(branch,id)
}, {flush:'post'})
</script>

<template>
  <div ref="root" tabindex="0" class="rl-orbit" role="region"
    aria-label="琉璃关系图谱" :data-panel-theme="ui.theme === 'night' ? 'dark' : 'light'">
    <LoreGraphBar class="rl-og-navline" :focused="focused"
      @change="emit('change-mode', $event)" @toggle="emit('toggle-focus')">
      <div class="rl-og-controls"></div>
    </LoreGraphBar>
    <div class="rl-og-content"></div>
    <div v-if="!graph?.localCount" class="crystal-placeholder" role="status">
      {{ !loaded ? '正在读取琉璃视角…' : '还没有设定条目，请先在节点大纲中添加。' }}
    </div>
  </div>
</template>

<style scoped>
.crystal-placeholder {
  flex: 1; display: grid; place-items: center; color: var(--second); font-size: 14px;
}
</style>
