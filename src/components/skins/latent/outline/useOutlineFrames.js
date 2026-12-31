import { computed, reactive, ref, shallowRef, watch } from 'vue'

// 保存取景中心的世界坐标，换窗口大小或开合侧栏后仍以同一点为中心。
export function frameAt(workId, scopeId, {tx, ty, zoom}, {w,h}) {
  if (!workId || !(w>0 && h>0) || ![tx,ty,zoom].every(Number.isFinite) || zoom <= 0) return null
  return {workId, scopeId:scopeId||null, x:(w/2-tx)/zoom, y:(h/2-ty)/zoom, zoom}
}

export function frameCamera(frame, {w,h}) {
  const zoom = Math.max(.3, Math.min(2.2, frame.zoom))
  return {zoom, tx:w/2-frame.x*zoom, ty:h/2-frame.y*zoom}
}

function sameView(a,b) {
  return !!a && !!b && a.scopeId === b.scopeId && a.zoom === b.zoom &&
    Math.abs(a.x-b.x)<.001 && Math.abs(a.y-b.y)<.001
}

export function useOutlineFrames({work, uid, nodeById, capture, visit, blocked, warn}) {
  const open = ref(false)
  const saving = ref(false)
  const back = shallowRef([])
  const forward = shallowRef([])
  const origin = shallowRef(null)
  const playing = ref(null)
  const saved = computed(() => {
    const items = work.canvasPrefs.frames
    return Array.isArray(items) ? items.filter(item => item?.workId === work.work?.id &&
      typeof item.id === 'string' && typeof item.name === 'string' &&
      (item.scopeId === null || (typeof item.scopeId === 'string' && item.scopeId)) &&
      [item.zoom,item.x,item.y].every(Number.isFinite) && item.zoom > 0) : []
  })
  const exists = frame => frame?.workId === work.work?.id && (frame.scopeId === null ||
    nodeById(frame.scopeId)?.kind === 'container')
  const index = computed(() => playing.value ? saved.value.findIndex(row=>row.id===playing.value) : -1)
  const active = computed(() => saved.value[index.value])
  function exit() {
    origin.value = null
    playing.value = null
  }
  watch(() => work.work?.id, () => {
    back.value=[]
    forward.value=[]
    open.value=false
    saving.value=false
    exit()
  }, {flush:'sync'})

  // 后退/前进只是本次浏览轨迹。只有明确命名的取景框写入当前作品的本机偏好。
  function push(stack, frame) {
    if (frame && !sameView(frame,stack.value.at(-1))) stack.value = [...stack.value.slice(-39),frame]
  }
  function remember(leave=true) {
    if (leave) exit()
    const current = capture()
    if (!current) return
    push(back,current)
    forward.value=[]
  }
  function travel(direction) {
    if (blocked()) return false
    const [from,to] = direction==='back' ? [back,forward] : [forward,back]
    const current = capture()
    const i = from.value.findLastIndex(frame => exists(frame) && !sameView(current,frame))
    const dest = from.value[i]
    from.value = from.value.slice(0,Math.max(0,i))
    if (!dest) {
      warn('没有可返回的画布位置')
      return false
    }
    push(to,current)
    exit()
    visit(dest)
    return true
  }
  function play(id) {
    if (blocked()) return
    const target = saved.value.find(row=>row.id===id)
    if (!target || !exists(target)) return warn('取景框对应的容器已移除')
    if (!origin.value) origin.value=capture()
    remember(false)
    open.value=false
    playing.value=id
    visit(target)
  }
  function previousOrNext(step) {
    for (let i=index.value+step;i>=0&&i<saved.value.length;i+=step) {
      if (exists(saved.value[i])) return saved.value[i].id
    }
    return null
  }
  function returnToOrigin() {
    if (blocked()) return
    const start=origin.value
    if (start && exists(start)) {
      remember(false)
      visit(start)
    } else warn('复盘起点已失效，请通过层级路径返回')
    exit()
  }
  async function change(action, id, value) {
    if (saving.value || !work.work || blocked()) return false
    const owner=work.work.id, prefs=work.canvasPrefs
    const previous=prefs.frames
    // 不覆盖不认识的偏好格式或其他作品的记录。
    if (previous!=null && (!Array.isArray(previous) || previous.length!==saved.value.length)) {
      warn('取景框数据需要检查，已保留原记录')
      return false
    }
    const items=saved.value.slice()
    const i=items.findIndex(row=>row.id===id)
    const name=String(value||'').trim().slice(0,48)
    if (action==='save') {
      const current=capture()
      if (!current || !name) return false
      items.push({...current,name,id:uid()})
    } else if (i<0) return false
    else if (action==='remove') items.splice(i,1)
    else if (action==='rename' && name) items[i]={...items[i],name}
    else if (action==='up' && i>0) items.splice(i-1,0,...items.splice(i,1))
    else if (action==='down' && i<items.length-1) items.splice(i+1,0,...items.splice(i,1))
    else return false
    saving.value=true
    prefs.frames=items
    const assigned=prefs.frames
    const current=()=>work.work?.id===owner && work.canvasPrefs===prefs
    try {
      await work.saveCanvasPrefs()
      if (!current()) return false
      if (action==='remove' && playing.value===id) exit()
      return true
    } catch {
      if (current() && prefs.frames===assigned) {
        if (previous===undefined) delete prefs.frames
        else prefs.frames=previous
        warn('取景框保存失败，请重试')
      }
      return false
    } finally {
      if (current()) saving.value=false
    }
  }
  return reactive({
    open,saving,saved,active,index,exists,play,remember,travel,change,exit,returnToOrigin,
    canBack:computed(()=>!!back.value.length),canForward:computed(()=>!!forward.value.length),
    previous:computed(()=>previousOrNext(-1)),next:computed(()=>previousOrNext(1))
  })
}
