// 只计算显示尺寸，不改写记忆宽度或画布坐标。
export const OUTLINE_LAYOUT_KEY = Symbol('outline-workspace')
export function normalizeOutlineWidth(side, value) {
  const fallback=side==='left'?220:318, min=side==='left'?180:260, max=side==='left'?420:480
  const number=value==null||value===''?NaN:Number(value)
  return Math.round(Math.max(min,Math.min(max,Number.isFinite(number)?number:fallback)))
}
export function outlineLayout({width=0,leftWidth=220,rightWidth=318,leftOpen=false,rightOpen=false}={}) {
  const narrow=width<1100, available=Math.max(0,width-56)
  if(narrow)return {narrow,left:0,right:0,canvas:available}
  const leftChrome=leftOpen?16:40,rightChrome=rightOpen?16:40
  const budget=available-480-leftChrome-rightChrome
  const left=leftOpen?Math.min(normalizeOutlineWidth('left',leftWidth),budget-(rightOpen?260:0)):0
  const right=rightOpen?Math.min(normalizeOutlineWidth('right',rightWidth),budget-left):0
  return {narrow,left,right,canvas:available-left-right-leftChrome-rightChrome}
}
export function initialExpandedContainers(nodes, saved) {
  const containers=new Set(nodes.filter(n=>n.kind==='container'&&!n.deletedAt).map(n=>n.id))
  if(Array.isArray(saved))return saved.filter(id=>containers.has(id))
  return nodes.filter(n=>containers.has(n.id)&&!n.parentId).map(n=>n.id)
}

// 主工具居中，遇到缩放组时向左让位。极窄窗口仅工具条自身可横向滚动。
export function outlineToolbarLayout({width, height, focus, capabilities}) {
  const all = ['select','multi','event','note','cite','textbox','anchor','volume','container']
  if (capabilities.bands) all.push('bands')
  const compact = width < 900 || height < 660
  const zoomCompact = width < 945
  const overflowTools = width < 630 ? ['note','cite','textbox','anchor','volume'] : []
  const visibleTools = all.filter(k => !overflowTools.includes(k))
  const zoomWidth = zoomCompact ? 136 : 216
  const count = visibleTools.length + Number(overflowTools.length > 0)
  const dockWidth = Math.min(count * (compact ? 44 : 54) + 25, Math.max(80,width-zoomWidth-28))
  const dockLeft = Math.max(8, Math.min((width-dockWidth)/2,width-zoomWidth-dockWidth-19))
  return {compact, headHeight:focus ? 0 : compact ? 48 : 52, zoomCompact, dockWidth, zoomWidth,
    bottomInset: compact ? 62 : 72, dockLeft, visibleTools, overflowTools, legend: dockLeft >= 220}
}

export function resizedCamera(camera, from, to) {
  return {...camera, tx: camera.tx + (to.w - from.w)/2, ty: camera.ty + (to.h - from.h)/2}
}

export function focusShortcut(event) {
  return event.key?.toLowerCase() === 'f' && !event.repeat && !event.defaultPrevented && !event.isComposing &&
    !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !event.target?.isContentEditable &&
    !event.target?.closest?.('input,textarea,select,[contenteditable=true],[role=textbox],[role=dialog],.n-modal')
}
