<!-- 大纲侧边栏（8.8.2）：模块条目列表——搜索 / 类型筛选 / 新建（事件·便签·引用卡·分组）/ 定位画布 / 删除；
     断线检测列表；条目点击选中并让画布居中 -->
<script setup>
import OIcon from '../../../OIcon.vue'
import Glyph from './OutlineGlyph.vue'
import { computed, ref, onMounted, watch, inject, nextTick } from 'vue'
import { NButton, NModal, NInput, NDropdown } from 'naive-ui'
import { useWorkStore } from '../../../../stores/work'
import { useUiStore } from '../../../../stores/ui'
import { useAiStore } from '../../../../stores/ai'
import { targetById } from '../../../../services/doublelinks'
import { STATUS } from './outline-paper'
import { scopeStats, nodeStats, scopePathIds } from './outline-scope.js'
import { useOutlineEditor } from './useOutlineEditor'
import { searchOutlineRows } from './outline-search.js'

import { OUTLINE_LAYOUT_KEY } from './outline-layout.js'
const outlineWorkspace=inject(OUTLINE_LAYOUT_KEY,null)
const leaveText = inject('outlineLeaveText', null)
const work = useWorkStore()
const editor = useOutlineEditor()
const ui = useUiStore()
const ai = useAiStore()
const canvasQuery = ref('')
const textQuery = outlineWorkspace?.textQuery || ref('')
const textMode = computed(() => outlineWorkspace && work.outlineView === 'text')
const q = computed({
  get: () => textMode.value ? textQuery.value : canvasQuery.value,
  set: value => { if (textMode.value) textQuery.value = value; else canvasQuery.value = value }
})
const searchingText = computed(() => textMode.value && !!textQuery.value.trim())
const searchInput = ref(null)
const resultsList = ref(null)
const pageSize = 40
const resultLimit = ref(pageSize)
const typeFilter = ref('全部')
const showBroken = ref(false)
const typeManage = ref(false)
const newTypeName = ref('')
const advancedOpen = ref(false)
const treeState = ref(new Map())
const bookStats = computed(() => scopeStats(work.liveOlnodes(), null))
const nodes = computed(() => work.liveOlnodes())
const nodeCount = computed(() => nodes.value.length)
const bookMark = computed(() => Array.from(work.work?.title || '故事').filter(c => /[\p{L}\p{N}]/u.test(c)).slice(0,2))
const bookSubtitle = computed(() => work.liveVolumes.find(v => v.id === work.selVolumeId)?.title || work.liveVolumes[0]?.title || '故事大纲')
const treeIsOpen = n => treeState.value.has(n.id) ? treeState.value.get(n.id) : !n.fold
function toggleTree(n) { const next = new Map(treeState.value); next.set(n.id, !treeIsOpen(n)); treeState.value = next }
function navigate(action, target) {
  if (work.outlineView === 'text' && leaveText) return leaveText(action, target)
  return action()
}
function home() {
  return navigate(() => {
    work.outlineView = 'canvas'
    work.selOlnodeId = null
    work.canvasFocusTick++
  })
}
watch(() => work.work?.id, () => { treeState.value = new Map(); canvasQuery.value = textQuery.value = ''; typeFilter.value = '全部' })
const statsOf = n => nodeStats(work.liveOlnodes(), n.id)

const customTypes = computed(() => work.olTypes)
/* 分层画布：侧栏新建/定位跟随当前层；进入容器后不会把模块误加到根层。 */
const canvasScopeId = computed(() => {
  const id = work.canvasPrefs.scopeId
  if (!id) return null
  return work.liveOlnodes().some((n) => n.id === id && n.kind === 'container') ? id : null
})
const readOnly = computed(() => !!editor.reason())
const addBlocked = computed(() => readOnly.value || !!editor.reason(editor.find(canvasScopeId.value)))
/* 当前层直接子项已包含在故事结构树里：进入容器时自动展开当前容器及其祖先。 */
watch([canvasScopeId, () => work.work?.id], ([id]) => {
  if (!id) return
  const next = new Map(treeState.value)
  for (const pid of scopePathIds(work.liveOlnodes(), id)) next.set(pid, true)
  next.set(id, true)
  treeState.value = next
}, { immediate: true })
function addType(event) {
  if (readOnly.value || event?.isComposing || event?.keyCode === 229) return
  const t = work.olTypeAdd(newTypeName.value)
  if (t) newTypeName.value = ''
}
function relsCount(n) {
  return (Array.isArray(n.rels) ? n.rels.length : 0) + work.liveOlnodes().filter((o) => (o.rels || []).some((r) => r.toId === n.id)).length
}

const TYPE_META = {
  event: { icon: 'diamond', label: '事件' },
  note: { icon: 'edit', label: '便签' },
  cite: { icon: 'link', label: '引用' },
  textbox: { icon: 'textbox', label: '文本框' },
  container: { icon: 'container', label: '容器' },
  volume: { icon: 'rows', label: '卷' },
  anchor: { icon: 'anchor', label: '章节' }
}
const TYPES = computed(() => ['全部', '事件', '便签', '引用', '文本框', '容器', '章节', '卷', ...customTypes.value.map((t) => t.name)])

const chapters = computed(() => new Map(work.chapters.filter(c => !c.deletedAt).map(c => [c.id, c])))
const volumes = computed(() => new Map(work.volumes.filter(v => !v.deletedAt).map(v => [v.id, v])))
const chapterOf = n => n.kind === 'anchor' ? chapters.value.get(n.refId) : null
const volumeOf = n => n.kind === 'volume' ? volumes.value.get(n.refId) : null
function labelOf(n) {
  if (n.kind === 'anchor') return chapterOf(n)?.title || '（已删章节）'
  if (n.kind === 'volume') return volumeOf(n)?.title || n.title || '（已删卷）'
  if (n.kind === 'cite') {
    const t = /^(\w+):(.+)$/.exec(n.refId || '')
    const target = t ? targetById(t[1], t[2]) : null
    return (n.citeDisplay?.follow && target?.title) || n.title || target?.title || '（未选择目标）'
  }
  return n.title || n.text?.trimStart().split('\n', 1)[0].trim().slice(0, 20) || '（空模块）'
}
function typeLabel(n) {
  if (n.kind === 'anchor') return '章节'
  return TYPE_META[n.kind]?.label || '事件'
}
function typeIcon(n) {
  if (n.kind === 'anchor') return '⚓'
  return TYPE_META[n.kind]?.icon || '◆'
}

const summaryOf = n => ({
  n, label: labelOf(n), type: typeLabel(n), mtype: n.mtype || '',
  tags: Array.isArray(n.tags) ? n.tags : []
})

// 桌面故事树不展示逐行诊断与关系计数，避免在筛选时反复扫描全书。
const metaOf = (n, depth) => {
  if (outlineWorkspace) return { ...summaryOf(n), depth }
  const ch = chapterOf(n)
  const broken = work.olBroken
  const isTail = broken.tails.some((t) => t.id === n.id)
  const isMissing = broken.missing.some((t) => t.id === n.id)
  const rels = relsCount(n)
  const mtype = n.mtype || ''
  const parent = n.parentId ? work.olnodes.find((x) => x.id === n.parentId && !x.deletedAt) : null
  return {
    n,
    depth,
    hasKids: n.kind === 'container' && work.olnodeChildren(n.id).length > 0,
    icon: typeIcon(n),
    type: typeLabel(n),
    label: labelOf(n),
    parentLabel: parent ? parent.title || '容器' : '',
    badge: [n.kind === 'event' && n.status ? STATUS[n.status] : '', ch ? `${ch.wordCount || 0}字` : '', n.kind === 'container' ? `${work.olnodeChildren(n.id).length}项` : '', rels ? `↔${rels}` : ''].filter(Boolean).join(' '),
    mtype,
    mcolor: mtype ? work.olTypes.find((t) => t.name === mtype)?.color || 'var(--text-dim)' : '',
    tags: Array.isArray(n.tags) ? n.tags : [],
    broken: showBroken.value && (isTail || isMissing),
    brokenTip: isTail ? '烂尾情节（无后继）' : isMissing ? '缺铺垫（无来源）' : ''
  }
}

const modules = computed(() => {
  const kw = q.value.trim().toLowerCase()
  const match = (m) =>
    (typeFilter.value === '全部' || m.type === typeFilter.value || m.mtype === typeFilter.value) &&
    (!kw || m.label.toLowerCase().includes(kw) || m.tags.some((t) => t.toLowerCase().includes(kw)))
  const byParent = new Map()
  for (const n of nodes.value) {
    const p = n.parentId || null
    if (!byParent.has(p)) byParent.set(p, [])
    byParent.get(p).push(n)
  }
  for (const list of byParent.values()) list.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
  const out = []
  const walk = (pid, depth) => {
    for (const n of byParent.get(pid) || []) {
      const m = metaOf(n, depth)
      if (match(m)) out.push(m)
      if (n.kind === 'container' && treeIsOpen(n)) walk(n.id, depth + 1)
    }
  }
  walk(null, 0)
  // 搜索 / 筛选时补充被折叠容器隐藏的匹配项（平铺呈现，带所属容器前缀）
  if (kw || typeFilter.value !== '全部') {
    const seen = new Set(out.map((m) => m.n.id))
    for (const n of nodes.value) {
      if (seen.has(n.id)) continue
      const m = metaOf(n, 0)
      if (match(m)) out.push(m)
    }
  }
  return out
})

const brokenCount = computed(() => work.olBroken.tails.length + work.olBroken.missing.length)

const searchRows = computed(() => {
  const rows = nodes.value.map(summaryOf)
  const titles = new Map(rows.map(row => [row.n.id, row.label]))
  for (const row of rows) row.parentLabel = titles.get(row.n.parentId)
  return rows
})
const results = computed(() => searchOutlineRows(searchRows.value, textQuery.value, typeFilter.value, resultLimit.value))
watch([textQuery, typeFilter], () => {
  resultLimit.value = pageSize
  if (resultsList.value) resultsList.value.scrollTop = 0
})
function clearQuery() {
  textQuery.value = ''
  searchInput.value?.focus()
}
function searchKey(event) {
  if (!searchingText.value || event.isComposing || event.keyCode === 229) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    return clearQuery()
  }
  if (event.key === 'Enter' && event.target === searchInput.value) {
    event.preventDefault()
    if (results.value.hits.length) return pick(results.value.hits[0])
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  event.preventDefault()
  const items = [...resultsList.value.querySelectorAll('.ol-text-hit .tree-name, .ol-text-more')]
  const current = items.indexOf(event.target)
  const next = current + (event.key === 'ArrowDown' ? 1 : -1)
  if (next < 0) searchInput.value.focus()
  else items[next]?.focus()
}

function pick(m) {
  const fromSearch = searchingText.value
  return navigate(() => {
    work.selOlnodeId = m.n.id
    // 文本搜索只滚动编辑器。主动点击普通目录仍保留原有的画布定位行为。
    if (fromSearch) outlineWorkspace.textLocate.value++
    else work.canvasFocusTick++
    if (textMode.value && outlineWorkspace.narrow?.value) outlineWorkspace.close('left')
    if(!outlineWorkspace)work.outlineView = 'canvas'
  }, m.n)
}
function rowOptions(m, withAi = false) {
  const disabled = !!editor.reason(m.n) || !work.olnodeCanWrite(m.n)
  return [
    { key: 'rename', label: '重命名', disabled: disabled || m.n.kind === 'anchor' },
    ...(withAi && ui.experimentalAiEnabled ? [{ key: 'ai', label: '发送给恍然梦', disabled: !ai.ready }] : []),
    { key: 'remove', label: '删除', disabled }
  ]
}
function rename(m) {
  if (m.n.kind === 'anchor' || editor.reason(m.n) || !work.olnodeCanWrite(m.n)) return
  /* Electron 不支持 window.prompt（实测抛异常），改用弹窗输入 */
  renameState.value = { show: true, owner: work.work, node: m.n, title: m.n.title, label: m.label, value: m.label }
}
function confirmRename(event) {
  const r = renameState.value
  if (!r.show || event?.isComposing || event?.keyCode === 229 || renameBlocked.value) return
  const title = r.value.trim()
  if (!title) return
  if (title !== r.title && title !== r.label.trim()) {
    work.olnodeSetTitle(r.node.id, title, { recordUndo: true })
  }
  r.show = false
}
function remove(m) {
  if (editor.reason(m.n)) return
  const hasKids = work.olnodeChildren(m.n.id).length
  if (hasKids && !window.confirm(`删除「${m.label}」及其 ${hasKids} 个子条目？`)) return
  if (!hasKids && !window.confirm(`删除「${m.label}」？`)) return
  return navigate(() => {
    if (editor.reason(m.n)) return
    if (work.olnodeRemove(m.n.id) === false) window.$msg?.warning('无法删除，请检查子项和关联模块是否已在其他窗口打开')
  }, m.n)
}

/* 附带选中大纲节点并打开对话。 */
const AI_UNSET_HINT = '恍然梦未配置：请先在设置中完成恍然梦配置'
function aiPlan(m) {
  if (!ai.ready) return window.$msg?.warning(AI_UNSET_HINT)
  ai.prepare('请讨论这个大纲节点的后续安排。', {outlineId:m.n.id})
}

const structuralModules = computed(()=>modules.value.filter(m=>!['note','cite','anchor'].includes(m.n.kind)))
const auxiliaryModules = computed(()=>modules.value.filter(m=>['note','cite','anchor'].includes(m.n.kind)))
const draftAddOptions = computed(()=>[
 ...['event','note','cite','textbox','anchor','volume','container'].map(key=>({key,disabled:addBlocked.value,label:'添加'+({event:'事件',note:'便签',cite:'引用',textbox:'文本框',anchor:'章节',volume:'卷',container:'容器'})[key]})),
 {type:'divider',key:'divider'},{key:'filters',label:'类型筛选与管理'},{key:'broken',label:'断线检查 · '+brokenCount.value},{key:'collapse',label:'收起故事结构'}
])
async function draftAction(key){
 if(key==='collapse')outlineWorkspace.close('left')
 else if(key==='filters')advancedOpen.value=!advancedOpen.value
 else if(key==='broken')showBroken.value=!showBroken.value
 else if (!addBlocked.value) return navigate(async () => {
  if (addBlocked.value) return
  const owner = work.work
  if(work.outlineView!=='canvas'){work.outlineView='canvas';await nextTick()}
  if (work.work !== owner || work.tab !== 'outline' || work.outlineView !== 'canvas' || addBlocked.value) return
  outlineWorkspace.actions.value?.add(key)
 })
}

const renameState = ref({ show: false, value: '' })
const renameBlocked = computed(() => {
  const r = renameState.value
  if (!r.show) return ''
  if (work.work !== r.owner || r.node.title !== r.title || r.node.kind === 'anchor') return '模块已变化，请重新打开'
  return editor.reason(r.node) || (!work.olnodeCanWrite(r.node) ? '当前模块只读' : '')
})
watch(() => work.work, () => { renameState.value = { show: false, value: '' } })

onMounted(() => {
  if (!ai.loaded) ai.loadSettings() // 保障入口置灰判定基于已装载的配置（幂等）
})
</script>

<template>

  <div v-if="outlineWorkspace" class="draft-tree b-tree">
   <div class="tree-heading">
     <button type="button" class="ol-side-toggle" aria-label="收起故事结构" title="收起故事结构" aria-expanded="true" @click="outlineWorkspace.close('left')">
       <Glyph name="tree" :size="16"/> 故事结构 <OIcon name="back" :size="14"/>
     </button>
     <NDropdown trigger="click" :options="draftAddOptions" @select="draftAction"><button type="button" aria-label="添加模块"><Glyph name="plus" :size="16"/></button></NDropdown>
   </div>
   <div v-if="nodeCount || searchingText" class="tree-search" :class="{ 'ol-text-search': textMode }" @keydown="searchKey" @click.self="searchInput?.focus()">
     <Glyph name="search" :size="14"/>
     <input ref="searchInput" v-model="q" :placeholder="textMode ? '搜索标题、正文、标签…' : '搜索事件、标签、章节…'" aria-label="侧栏搜索模块"/>
     <button v-if="searchingText" class="ol-text-clear" type="button" aria-label="清除大纲搜索" title="清除搜索（Esc）" @click="clearQuery"><OIcon name="close" :size="12"/></button>
   </div>
   <div v-if="advancedOpen" class="draft-tree-filters"><button v-for="t in TYPES" :key="t" type="button" :aria-pressed="typeFilter===t" @click="typeFilter=t">{{t}}</button><input v-model="newTypeName" :disabled="readOnly" placeholder="新类型名称" @keydown.enter="addType"/><button type="button" :disabled="readOnly" @click="addType">添加类型</button><button v-for="t in customTypes" :key="t.name" type="button" :disabled="readOnly" @click="work.olTypeRemove(t.name)">移除 {{t.name}}</button></div>
   <button v-if="nodeCount" type="button" class="tree-topline" @click="home">全书情节 <span class="count">{{nodeCount}}</span></button>
   <div v-if="searchingText" ref="resultsList" class="draft-tree-scroll ol-text-results" aria-label="大纲搜索结果" @keydown="searchKey">
     <p class="ol-text-count" role="status">{{ results.count ? '找到 ' + results.count + ' 项' : '没有匹配的模块' }}</p>
     <div v-for="m in results.hits" :key="m.n.id" class="tree-item ol-text-hit" :class="{selected: work.selOlnodeId === m.n.id}" :data-story-id="m.n.id">
       <button type="button" class="tree-name" :title="'定位：' + m.label" @click="pick(m)">
         <small>{{ m.parentLabel ? m.type + ' · ' + m.parentLabel : m.type }}</small>
         <span><template v-for="(part,i) in m.heading" :key="i"><mark v-if="part.mark">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></span>
         <span v-if="m.excerpt.length" class="ol-text-excerpt"><template v-for="(part,i) in m.excerpt" :key="i"><mark v-if="part.mark">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></span>
       </button>
       <NDropdown trigger="click" :options="rowOptions(m)" @select="key=>key==='rename'?rename(m):remove(m)"><button class="tree-row-more" type="button" :aria-label="m.label+'的操作'">⋯</button></NDropdown>
     </div>
     <button v-if="results.count > resultLimit" type="button" class="ol-text-more" @click="resultLimit += pageSize">显示更多结果</button>
   </div>
   <div v-else class="draft-tree-scroll" aria-label="故事结构树">
    <div v-for="m in structuralModules" :key="m.n.id" class="tree-item" :class="{selected:work.selOlnodeId===m.n.id,'tree-container':m.n.kind==='container'}" :data-story-id="m.n.id" :style="{'--depth':m.depth}">
     <button v-if="m.n.kind==='container'" type="button" class="tree-fold" :aria-label="(treeIsOpen(m.n)?'收起':'展开')+m.label+'结构'" :aria-expanded="treeIsOpen(m.n)" @click="toggleTree(m.n)"><Glyph name="chevron" :size="11"/></button><Glyph v-else :name="m.n.kind==='event'?'event':m.n.kind==='textbox'?'text':m.n.kind" :size="12"/>
     <button type="button" class="tree-name" :title="'定位：'+m.label" @click="pick(m)">{{m.label}}</button>
     <NDropdown trigger="click" :options="rowOptions(m)" @select="key=>key==='rename'?rename(m):remove(m)"><button class="tree-row-more" type="button" :aria-label="m.label+'的操作'">⋯</button></NDropdown>
    </div>
    <p v-if="!structuralModules.length && !auxiliaryModules.length" class="draft-tree-empty">{{ nodeCount ? '没有匹配的模块' : '暂无故事模块' }}</p>
    <template v-if="auxiliaryModules.length">
     <div class="divider"></div><div class="tree-bottom"><Glyph name="note" :size="14"/><span>便签与引用</span><span>{{auxiliaryModules.length}}</span></div><div class="tree-tags"><button v-for="m in auxiliaryModules" :key="m.n.id" type="button" @click="pick(m)">{{m.label}}</button></div>
    </template>
   </div>
   <div v-if="nodeCount" class="tree-foot"><Glyph name="container" :size="14"/>容器可自由嵌套</div>
  </div>
  <div v-else class="ol-side-root ol-paper-sidebar">
    <div class="ol-side-scroll">
      <div class="ol-side-head">
        <button class="ol-book-root" type="button" title="返回全书画布" @click="home">
          <span class="ol-book-mark" aria-hidden="true"><span v-for="(c,i) in bookMark" :key="i">{{ c }}</span></span>
          <span class="ol-book-text"><strong>{{ work.work?.title || '未命名作品' }}</strong><small>{{ bookSubtitle }}</small></span>
        </button>
        <button class="ol-side-toggle" type="button" title="收起故事结构" aria-label="收起故事结构" @click="outlineWorkspace ? outlineWorkspace.close('left') : ui.setPref('outlineSideOpen', false)"><OIcon name="back" :size="12" /></button>
      </div>
      <div class="ol-side-section"><span>故事结构</span><span>{{ bookStats.total ? bookStats.done + ' / ' + bookStats.total : '0' }} 事件</span></div>
      <label class="ol-story-search"><OIcon name="search" :size="13" /><input v-model="q" placeholder="查找模块…" aria-label="侧栏搜索模块" /><button type="button" :aria-expanded="advancedOpen" title="类型筛选与管理" @click.prevent="advancedOpen = !advancedOpen"><OIcon name="gear" :size="13" /></button></label>
      <div v-if="advancedOpen" class="ol-story-filters">
        <div class="ol-typefilter"><button v-for="t in TYPES" :key="t" type="button" class="om-chip" :class="{on:typeFilter===t}" :aria-pressed="typeFilter===t" @click="typeFilter=t">{{ t }}</button><button class="om-chip" type="button" title="管理自定义类型" :disabled="readOnly" :aria-expanded="typeManage && !readOnly" @click="typeManage=!typeManage"><OIcon name="plus" :size="11" /> 类型</button></div>
        <div v-if="typeManage && !readOnly" class="ol-type-manage">
          <div v-for="t in customTypes" :key="t.name" class="ol-type-row"><span class="om-mtype" :style="{color:t.color,borderColor:t.color}">{{ t.name }}</span><button class="ol-op" :title="'删除类型 '+t.name" @click="work.olTypeRemove(t.name)"><OIcon name="close" :size="11" /></button></div>
          <div class="ol-type-row"><input v-model="newTypeName" class="rp-input" placeholder="新类型名…" @keydown.enter="addType" /><button class="ol-op" title="添加类型" @click="addType"><OIcon name="plus" :size="11" /></button></div>
        </div>
      </div>
      <div class="ol-story-tree" aria-label="故事结构树">
        <div v-for="m in modules" :key="m.n.id" class="ol-story-row" :class="{active:work.selOlnodeId===m.n.id,current:canvasScopeId===m.n.id,'ol-broken-item':m.broken}" :data-story-id="m.n.id" :style="{'--depth':m.depth}" :title="m.brokenTip || m.label">
          <button v-if="m.hasKids" type="button" class="ol-tree-toggle" :aria-label="(treeIsOpen(m.n)?'收起':'展开')+m.label+'结构'" :aria-expanded="treeIsOpen(m.n)" @click="toggleTree(m.n)"><OIcon :name="treeIsOpen(m.n)?'caret-down':'caret-right'" :size="10" /></button><span v-else class="ol-tree-dot" aria-hidden="true"></span>
          <button class="ol-tree-name" type="button" :title="'定位：'+m.label" @click="pick(m)">{{ m.label }}</button>
          <span v-if="canvasScopeId===m.n.id" class="ol-tree-current">本层</span>
          <span v-if="m.n.kind==='container'" class="ol-tree-count">{{ statsOf(m.n).total }}</span><i v-else class="ol-tree-state" :class="m.n.status || ''" :title="STATUS[m.n.status] || m.type"></i>
          <NDropdown trigger="click" :options="rowOptions(m, true)" @select="key=>key==='rename'?rename(m):key==='ai'?aiPlan(m):remove(m)"><button class="ol-tree-more" type="button" :aria-label="m.label+'的操作'" @click.stop>⋯</button></NDropdown>
        </div>
        <p v-if="!modules.length" class="ol-side-empty">{{ q || typeFilter!=='全部'?'没有匹配的模块。':'使用画布工具条添加模块，开始搭建故事。' }}</p>
      </div>
    </div>
    <div class="ol-paper-side-footer"><span class="ol-paper-stamp" aria-hidden="true">PAPER<br>STORIES</span><button type="button" :class="{on:showBroken}" title="断线检测：烂尾 / 缺铺垫" @click="showBroken=!showBroken">断线 {{ brokenCount }}</button></div>

  </div>
    <NModal v-model:show="renameState.show" preset="dialog" title="重命名模块">
      <NInput v-model:value="renameState.value" :readonly="!!renameBlocked" placeholder="模块名称" @keydown.enter.stop="confirmRename" />
      <p v-if="renameBlocked" role="status">{{ renameBlocked }}</p>
      <template #action>
        <NButton size="small" @click="renameState.show = false">取消</NButton>
        <NButton size="small" type="primary" :disabled="!!renameBlocked || !renameState.value.trim()" @click="confirmRename">确定</NButton>
      </template>
    </NModal>
</template>

<style>
#app .draft-tree .ol-text-search:focus-within { border-color: var(--accent); }
#app .draft-tree .ol-text-clear { flex: none; display: grid; place-items: center; padding: 3px; }
#app .draft-tree .ol-text-clear:hover { color: var(--accent); }
#app .draft-tree .ol-text-count { margin: 0 0 6px; color: var(--text-dim); font-size: 12px; }
#app .draft-tree .ol-text-hit { height: auto; padding-block: 7px; gap: 4px; }
#app .draft-tree .ol-text-hit .tree-name { display: grid; grid-template-columns: minmax(0, 1fr); gap: 3px; }
#app .draft-tree .ol-text-hit .tree-name > * { overflow: hidden; text-overflow: ellipsis; line-height: 1.5; }
#app .draft-tree .ol-text-hit .tree-name:focus-visible { outline: 1px solid var(--accent); outline-offset: 2px; }
#app .draft-tree .ol-text-hit small { color: var(--text-dim); font-size: 11px; }
#app .draft-tree .ol-text-excerpt {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  white-space: normal;
  overflow-wrap: anywhere;
  font-size: 12px;
  color: var(--text-dim);
}
#app .draft-tree .ol-text-hit mark {
  background: color-mix(in srgb, var(--accent) 28%, transparent);
  color: var(--text);
  border-radius: 2px;
}
#app .draft-tree .ol-text-more { width: 100%; padding: 8px; color: var(--text-dim); font-size: 12px; }
</style>
