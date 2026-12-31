import { buildSinglePagePdf, svgToCanvas, uint8ToBase64, wrapTextLines } from '../../../../services/outline-export.js'
import { sketchBounds, sketchFont, sketchPath } from './outline-sketch.js'

const esc = value => String(value??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g,'')
  .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const hex = (v,fallback) => typeof v==='string' && /^#(?:[\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.test(v) ? v : fallback
const valid = r => r && [r.x,r.y,r.w,r.h].every(Number.isFinite) && r.w>0 && r.h>0
const position = r => 'x="'+r.x+'" y="'+r.y+'" width="'+r.w+'" height="'+r.h+'"'
const box = (r,attr) => '<rect '+position(r)+' '+attr+'/>'
const text = (x,y,size,ink,s,extra='') => '<text x="'+Number(x)+'" y="'+Number(y)+'" font-size="'+Number(size)+'" fill="'+ink+'" '+extra+'>'+esc(s)+'</text>'
const clamp = (n,min,max) => Math.max(min,Math.min(max,Number(n)||0))
function intersect(r,clip) {
  if (!valid(r)) return null
  if (!clip) return r
  const x = Math.max(r.x,clip.x), y = Math.max(r.y,clip.y)
  const w = Math.min(r.x+r.w,clip.x+clip.w)-x, h = Math.min(r.y+r.h,clip.y+clip.h)-y
  return w>0 && h>0 ? {x,y,w,h} : null
}
function extent(rects, pad) {
  let x=Infinity,y=Infinity,u=-Infinity,v=-Infinity
  for (const r of rects) {
    if (!valid(r)) continue
    x=Math.min(x,r.x); y=Math.min(y,r.y)
    u=Math.max(u,r.x+r.w); v=Math.max(v,r.y+r.h)
  }
  return Number.isFinite(x)?{x:x-pad,y:y-pad,w:u-x+2*pad,h:v-y+2*pad}:null
}

export function exportSize(b) {
  if (!valid(b) || b.w>1e7 || b.h>1e7) throw Error('画布范围过大，请缩小导出范围')
  const scale=Math.min(2,8192/Math.max(b.w,b.h),Math.sqrt(16e6/b.w/b.h))
  return {w:Math.max(1,Math.floor(b.w*scale)),h:Math.max(1,Math.floor(b.h*scale))}
}

export function viewBounds({x,y,zoom},{w,h}) {
  return {x:x-w/zoom/2,y:y-h/zoom/2,w:w/zoom,h:h/zoom}
}

function shape(n,style) {
  const {x,y,w,h}=n.rect
  if (n.shape==='ellipse') return '<ellipse cx="'+(x+w/2)+'" cy="'+(y+h/2)+'" rx="'+w/2+'" ry="'+h/2+'" '+style+'/>'
  if (n.shape==='diamond'||n.shape==='para') {
    const points=n.shape==='diamond'?[[x+w/2,y],[x+w,y+h/2],[x+w/2,y+h],[x,y+h/2]]:[[x+w*.12,y],[x+w,y],[x+w*.88,y+h],[x,y+h]]
    return '<polygon points="'+points.join(' ')+'" '+style+'/>'
  }
  return box(n.rect,'rx="11" '+style)
}

// 只接纳本机栅格缩略图。重新绘制裁切后的可见部分，避免在 SVG 内夹带外链、EXIF 或未显示的原图。
export function localArtwork(src) {
  if (typeof src!=='string'||src.length>2_000_000||!/^data:image\/(?:png|jpeg|gif|bmp|webp|avif);base64,[a-z0-9+/]+=*$/i.test(src)) return false
  try {
    const h=atob(src.slice(src.indexOf(',')+1,src.indexOf(',')+17))
    return h.startsWith('\x89PNG\r\n\x1a\n') || h.startsWith('\xff\xd8\xff') || h.startsWith('GIF8') ||
      h.startsWith('BM') || h.startsWith('RIFF') && h.slice(8)==='WEBP' || /^ftypavi[fs]$/.test(h.slice(4))
  } catch { return false }
}
async function thumbnail(cover,card,area) {
  const image = new Image()
  image.src=cover.src
  await image.decode()
  const scale=Math.min(2,1024/Math.max(area.w,area.h))
  const canvas=document.createElement('canvas')
  canvas.width=Math.max(1,Math.round(area.w*scale))
  canvas.height=Math.max(1,Math.round(area.h*scale))
  const ctx=canvas.getContext('2d')
  const s=Math.max(card.w/image.naturalWidth,card.h/image.naturalHeight)*clamp(cover.zoom,1,3)
  const w=image.naturalWidth*s, h=image.naturalHeight*s
  ctx.scale(canvas.width/area.w,canvas.height/area.h)
  ctx.drawImage(image,card.x-area.x+(card.w-w)*clamp(cover.x,0,100)/100,
    card.y-area.y+(card.h-h)*clamp(cover.y,0,100)/100,w,h)
  return canvas.toDataURL('image/webp',.91)
}

function edgeBounds(e) {
  const points=[e.a,e.b,e.c1,e.c2,...(e.pts||[])]
  return extent(points.filter(Boolean).map(p=>({x:p.x-8,y:p.y-8,w:16,h:16})),0)
}
const labels={event:'事件',note:'便签',volume:'卷',anchor:'章节',cite:'引用',container:'容器',textbox:'文本框'}
const tooLarge=()=>Error('当前内容太多，请改用取景框或缩小选区')
export async function buildSceneExport(scene,{region='layer',sketches=false,images=false}={},current=()=>true) {
  const {viewport,selection}=scene
  const selected=region==='selection'
  const frame=region==='view'?scene.view:scene.frames.find(f=>'frame:'+f.id===region)
  if (!frame && !selected && region!=='layer') throw Error('这个取景框已失效')
  const crop=frame?viewBounds(frame,viewport):null
  const drawings=sketches?scene.sketches.filter(s=>!selected || selection.has(s.anchorId)):[]
  const blocks=selected?[]:scene.blocks.filter(b=>intersect(b.rect,crop))
  const cards=scene.nodes.filter(n=>(!selected || selection.has(n.id) || selection.has(n.clipId)) &&
    (!n.cover?.reference || images) && intersect(intersect(n.rect,n.clip),crop))
  const ids=new Set(cards.map(n=>n.id))
  if (!selected) for (const id of scene.proxies) ids.add(id)
  const lines=scene.edges.filter(e=>ids.has(e.fromId)&&ids.has(e.toId))
  const marks=drawings.map(row=>({row,r:sketchBounds(row)})).filter(item=>intersect(item.r,crop))
  if (!(cards.length+blocks.length+marks.length)) throw Error('范围内没有可导出的内容')
  if (cards.length+lines.length+marks.length+blocks.length>18000) throw tooLarge()
  const bounds=crop||extent([...blocks.map(b=>b.rect),...cards.map(n=>intersect(n.rect,n.clip)),
    ...lines.map(e=>intersect(edgeBounds(e),e.clip)),...marks.map(m=>m.r)],42)
  const size=exportSize(bounds)
  const dark=scene.dark!==false
  const bg=dark?'#1c192b':'#f2f2f6', surface=dark?'#332e43':'#ffffff'
  const ink=dark?'#fff8ef':'#282331', muted=dark?'#d3cadf':'#585164'
  const accent=dark?'#a7d6ca':'#317765'
  const defs=[], parts=[]
  let missing=0, embedded=0, bytes=0
  function clip(shape,content) {
    const id='c'+defs.length
    defs.push('<clipPath id="'+id+'">'+shape+'</clipPath>')
    return '<g clip-path="url(#'+id+')">'+content+'</g>'
  }
  function push(content) {
    bytes+=content.length
    if (bytes>24e6) throw tooLarge()
    parts.push(content)
  }
  function label(p,value,color) {
    if (!p||!value||!Number.isFinite(p.x)||!Number.isFinite(p.y)) return ''
    const width=clamp([...String(value)].length*12+18,44,188)
    const r={x:p.x-width/2,y:p.y-27,w:width,h:21}
    if (!intersect(r,crop)) return ''
    return box(r,'rx="9" fill="'+surface+'" stroke="'+color+'"')+
      text(p.x,p.y-12,11,ink,wrapTextLines(value,width-14,11,1)[0],'text-anchor="middle"')
  }
  push(box(bounds,'fill="'+bg+'"'))
  if (scene.dots) {
    defs.push('<pattern id="dots" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="12" cy="12" r=".8" fill="'+ink+'" opacity=".13"/></pattern>')
    push(box(bounds,'fill="url(#dots)"'))
  }
  for (const {rect:r,title,color,pin} of blocks) {
    const stroke=hex(color,accent)
    push(box(r,'rx="10" fill="'+stroke+'" fill-opacity=".07" stroke="'+stroke+'" stroke-opacity=".7" stroke-dasharray="6 4"'))
    const y=r.y+Math.min(r.h/2+5,24)
    if (intersect({x:r.x,y:y-16,w:r.w,h:18},crop))
      push(text(r.x+r.w/2,y,pin?11:14,ink,wrapTextLines(title,r.w-6,pin?11:14,1)[0],'text-anchor="middle"'))
  }
  const over=[], connectors=[]
  for (const e of lines) {
    const color=hex(e.color,accent)
    if (!e.d) continue
    const dash=e.blocked?'4 6':e.dashed
    let d='<path fill="none" stroke="'+color+'" stroke-width="'+clamp(e.width,.5,8)+'" d="'+esc(e.d)+'"'+(dash?' stroke-dasharray="'+esc(dash)+'"':'')+'/>'
    for (const pts of e.heads) d+='<polygon fill="'+color+'" points="'+esc(pts)+'"/>'
    let front=label(e.mid,e.blocked?'路径受阻':e.label,color)
    for (const j of e.junctions) {
      front+='<circle cx="'+Number(j.x)+'" cy="'+Number(j.y)+'" r="4" fill="'+color+'"/>'+label(j,j.label,color)
    }
    connectors.push(e.clip?clip(box(e.clip,''),d):d)
    if (front) over.push(e.clip?clip(box(e.clip,''),front):front)
  }
  async function drawCard(n) {
    const {x,y,w,h}=n.rect
    const area=intersect(intersect(n.rect,n.clip),crop)
    const stroke=hex(n.color,accent)
    const expanded=n.expanded
    const contour=shape(n,'fill="'+surface+'" fill-opacity="'+(expanded ? .25 : .97)+'" stroke="'+stroke+'" stroke-width="1.3"')
    let body=''
    let photo=false
    if (images && n.cover) {
      if (localArtwork(n.cover.src)) {
        if (++embedded>160) throw tooLarge()
        try {
          const url=await thumbnail(n.cover,n.rect,area)
          body='<image '+position(area)+' preserveAspectRatio="none" href="'+url+'"/>'
          photo=true
        } catch { missing++ }
      } else missing++
    }
    const unit=Math.min(1,w/122,h/60)
    const pad=w*(n.shape==='diamond' ? .24 : n.shape==='para'||n.shape==='ellipse' ? .16 : 0)+9*unit
    const available=w-2*pad
    const font=15*unit
    const centered=['diamond','ellipse'].includes(n.shape)
    const caption=photo&&!n.cover.reference
    const header=expanded?Math.min(h,35):h
    const showKind=!expanded&&!centered&&header>84*unit&&!photo
    let Y=y+(centered?h*.46:caption?h-10*unit:23*unit)
    const place=(s,top,size,color,extra='')=>{
      if (top<=y+header&&intersect({x:x+pad,y:top-size,w:available,h:size+2},area))
        body+=text(x+pad,top,size,color,s,extra)
    }
    if (caption) body+=box({x,y:y+h-34*unit,w,h:34*unit},'fill="#161122" fill-opacity=".72"')
    if (!photo||caption) {
      if (showKind) {place(labels[n.kind],Y,10*unit,muted);Y+=20*unit}
      for (const line of wrapTextLines(n.title,available,font,caption||expanded?1:2)) {
        place(line,Y,font,caption?'#ffffff':ink,'font-weight="600"')
        Y+=19*unit
      }
      if (!caption&&!expanded) for (const line of wrapTextLines(n.summary,available,12*unit,Math.min(20,Math.floor((y+h-Y)/(16*unit))+1))) {
        place(line,Y,12*unit,muted)
        Y+=16*unit
      }
    }
    const card=contour+clip(shape(n,''),body)
    push(n.clip?clip(box(n.clip,''),card):card)
  }
  for (const n of cards) if (n.expanded) await drawCard(n)
  for (const content of connectors) push(content)
  for (const n of cards) if (!n.expanded) {
    if (!current()) throw Error('预览已取消')
    await drawCard(n)
  }
  for (const content of over) push(content)
  for (const {row} of marks) {
    const color=hex(row.color,accent)
    const opacity=clamp(row.opacity,.05,1)
    if (row.kind==='text') {
      push(text(row.points[0][0],row.points[0][1],sketchFont(row),color,row.text,'opacity="'+opacity+'"'))
    } else {
      push('<path d="'+esc(sketchPath(row))+'" fill="none" stroke="'+color+'" stroke-width="'+clamp(row.width,1,32)+'" opacity="'+opacity+'"/>')
    }
  }
  const svg='<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="'+size.w+'" height="'+size.h+'" viewBox="'+
    [bounds.x,bounds.y,bounds.w,bounds.h].join(' ')+'" font-family="Microsoft YaHei,PingFang SC,sans-serif" stroke-linecap="round" stroke-linejoin="round">'+
    '<defs>'+defs.join('')+'</defs>'+parts.join('')+'</svg>'
  if (svg.length>26e6) throw tooLarge()
  return {svg,size,bg,missing,count:cards.length,marks:marks.length}
}

export async function encodeSceneExport(preview,format) {
  if (format==='svg') return {content:preview.svg,isBase64:false,mime:'image/svg+xml'}
  if (format!=='png'&&format!=='pdf') throw Error('不支持的导出格式')
  const canvas=await svgToCanvas(preview.svg,preview.size,{scale:1,background:preview.bg})
  try {
    const mime=format==='png'?'image/png':'image/jpeg'
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,mime,.94))
    if (!blob) throw Error('图像编码失败，请缩小导出范围')
    const data=new Uint8Array(await blob.arrayBuffer())
    const bytes=format==='pdf'?buildSinglePagePdf({jpegBytes:data,pixelWidth:canvas.width,pixelHeight:canvas.height}):data
    return {content:uint8ToBase64(bytes),isBase64:true,mime:format==='png'?mime:'application/pdf'}
  } finally {
    canvas.width=canvas.height=0
  }
}
