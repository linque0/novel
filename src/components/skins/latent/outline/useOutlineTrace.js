import { computed, onDeactivated, shallowRef, watch } from 'vue'
import { traceEdgeMatches, traceGraph, tracePath, traceResult } from './outline-trace.js'

export function useOutlineTrace({work, live, relationEntries, labelOf, revealNode}) {
  const intent = shallowRef(null)
  // 关闭后不跟踪正文、人物和连线变化，不参与画布缩放、路由或撤销。
  const enabled = computed(()=>!!intent.value)
  const graph = computed(() => enabled.value ? traceGraph(live.value, relationEntries.value) : null)
  const characters = computed(() => {
    if (!enabled.value) return []
    return (work.liveCharacters || work.characters || []).filter(c=>!c.deletedAt)
  })
  const state = computed(() => {
    if (!intent.value) return null
    const {mode, seedId, actorId, mentions} = intent.value
    const seed = graph.value.byId.get(seedId)
    const people = characters.value
    const actor = people.find(c=>c.id===actorId) || people[0]
    return {
      mode, seedId:seed?.id, seedTitle:seed ? labelOf(seed) : '',
      actorId:actor?.id, mentions
    }
  })
  const result = computed(() => {
    const s = state.value
    if (!s) return null
    return traceResult(graph.value,s,s.mode==='人物'?characters.value:[])
  })
  const matches = computed(() => result.value ? [...result.value.found].map(([id,reason])=>({id,reason})) : [])
  const panel = computed(() => {
    if (!state.value) return null
    const {found,relationIds} = result.value
    const {byId} = graph.value
    const active = byId.get(work.selOlnodeId)
    return {
      ...state.value, people:characters.value, count:found.size, relations:relationIds.size,
      activeId:active?.id, activeTitle:active ? labelOf(active) : '',
      rows:matches.value,
      title:id=>labelOf(byId.get(id)),
      path:id=>tracePath(byId,id)
    }
  })
  function close() { intent.value=null }
  function open(mode, id = work.selOlnodeId) {
    const node = live.value.find(n=>n.id===id)
    const actorId = node?.kind==='cite' && node.refId?.startsWith('character:') ? node.refId.slice(10) : null
    intent.value = {mode:mode || (actorId?'人物':node?'局部':'伏笔'), seedId:node?.id, actorId, mentions:true}
  }
  function change(patch) {
    if (intent.value) intent.value = {...intent.value,...patch}
  }
  function locate(id) {
    if (graph.value?.byId.has(id)) revealNode(id)
  }
  function dimNode(id) {
    const r=result.value
    return r?.found.size && !r.visibleNodes.has(id) ? true : null
  }
  function dimEdge(edge) {
    const r=result.value
    return r?.found.size && !traceEdgeMatches(r,edge) ? true : null
  }
  function dimJunction(relId) {
    const r=result.value
    return r?.found.size && !r.visibleEdges.has(relId) ? true : null
  }
  watch(()=>work.work?.id,close,{flush:'sync'})
  onDeactivated(close)
  return {panel,open,change,locate,close,dimNode,dimEdge,dimJunction}
}
