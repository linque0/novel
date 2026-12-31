// 草图存储的是世界坐标或相对所属卡片左上角的坐标。绘制与导出共用几何。
const free = kind=>kind==='pen'||kind==='highlighter'
export const sketchFont = row => 12 + row.width * 1.5
const round = n=>Math.round(n*100)/100
const distance2 = ([x,y],[ax,ay],[bx,by])=>{
  const dx=bx-ax, dy=by-ay
  const t=Math.max(0, Math.min(1, ((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy||1)))
  return (x-ax-dx*t)**2+(y-ay-dy*t)**2
}

// 收笔时按显示像素简化。长笔迹分块避免极端锯齿造成深度递归或大段平方扫描。
export function simplifyStroke(points, zoom=1) {
  const keep = new Set([0,points.length-1])
  const tolerance = (.75/zoom)**2
  const queue = []
  for (let i=0;i<points.length-1;i+=192) {
    keep.add(i)
    queue.push([i,Math.min(i+192,points.length-1)])
  }
  while (queue.length) {
    const [a,b] = queue.pop()
    let far = tolerance, pick = -1
    for (let i=a+1;i<b;i++) {
      const error = distance2(points[i],points[a],points[b])
      if (error>far) {far=error;pick=i}
    }
    if (pick<0) continue
    keep.add(pick)
    queue.push([a,pick],[pick,b])
  }
  const reduced=points.filter((_,i)=>keep.has(i))
  const size=Math.min(4096,reduced.length)
  return Array.from({length:size}, (_,i)=>reduced[Math.round(i*(reduced.length-1)/(size-1||1))].map(round))
}

export function shiftSketch(row,dx,dy) {
  if (!dx && !dy) return row
  return {...row,points:row.points.map(([x,y])=>[round(x+dx),round(y+dy)])}
}

export function projectSketches(rows,scopeId,positions) {
  const list=[]
  for (const row of rows || []) {
    if (!row.anchorId) {
      if (row.scopeId===scopeId) list.push(row)
      continue
    }
    const anchor=positions.get(row.anchorId)
    // 只传入本层可见模块。收起容器或分栏时，对应的内部批注也会随之隐藏。
    if (anchor) list.push(shiftSketch(row,anchor.x,anchor.y))
  }
  return list
}

export function attachSketch(row,scopeId,anchorId,positions) {
  const anchor=anchorId && positions.get(anchorId)
  if (anchorId && !anchor) return null
  return {...(anchor?shiftSketch(row,-anchor.x,-anchor.y):row),scopeId,anchorId:anchorId||null}
}

function arrowWings(row) {
  const [[x,y],[u,v]]=row.points, angle=Math.atan2(v-y,u-x)
  const length=Math.min(Math.hypot(u-x,v-y)*.6,8+2*row.width)
  return [angle-.48,angle+.48].map(a=>[u-Math.cos(a)*length,v-Math.sin(a)*length])
}

export function sketchPath(row) {
  const {kind,points}=row
  if (kind==='text') return ''
  if (points.length===1) return 'M'+points[0]+' l.01 0'
  if (free(kind)) return 'M'+points.join(' L')
  const [[x,y],[u,v]]=points
  if (kind==='rect') return 'M'+x+' '+y+'H'+u+'V'+v+'H'+x+'Z'
  if (kind==='ellipse') {
    const cy=(y+v)/2, arc='A'+Math.abs(u-x)/2+' '+Math.abs(v-y)/2+' 0 1 0 '
    return 'M'+x+' '+cy+arc+u+' '+cy+arc+x+' '+cy+'Z'
  }
  const line='M'+points[0]+' L'+points[1]
  if (kind!=='arrow') return line
  const [a,b]=arrowWings(row)
  return line+' M'+a+' L'+points[1]+' L'+b
}

export function sketchBounds(row) {
  if (row.kind==='text') {
    const [[x,y]]=row.points, em=sketchFont(row)
    const units=[...row.text].reduce((n,c)=>n+(c.charCodeAt(0)<128?.62:1),0)
    return {x,y:y-em,w:units*em,h:em*1.3}
  }
  const points=row.kind==='arrow' && row.points.length>1 ? [...row.points,...arrowWings(row)] : row.points
  let x=Infinity,y=Infinity,u=-Infinity,v=-Infinity
  for (const [a,b] of points) {x=Math.min(x,a);y=Math.min(y,b);u=Math.max(u,a);v=Math.max(v,b)}
  return {x:x-row.width/2,y:y-row.width/2,w:u-x+row.width,h:v-y+row.width}
}

function contains(row,pt,tolerance) {
  const [x,y]=pt, points=row.points
  const radius=tolerance+row.width/2
  if (row.kind==='text') return true
  if (row.kind==='rect'||row.kind==='ellipse') {
    const [[a,b],[c,d]]=points
    if (row.kind==='rect') return Math.min(Math.abs(x-a),Math.abs(x-c),Math.abs(y-b),Math.abs(y-d))<=radius
    const rx=Math.abs(a-c)/2, ry=Math.abs(b-d)/2
    const dx=x-(a+c)/2,dy=y-(b+d)/2
    return Math.hypot(dx/(rx+radius),dy/(ry+radius))<=1 &&
      (Math.min(rx,ry)<=radius||Math.hypot(dx/(rx-radius),dy/(ry-radius))>=1)
  }
  if (row.kind==='arrow' && arrowWings(row).some(p=>distance2(pt,p,points[1])<=radius*radius)) return true
  for (let i=0;i<points.length;i++) {
    if (distance2(pt,points[i],points[i+1]||points[i])<=radius*radius) return true
  }
  return false
}

export function sketchHit(items,point,tolerance,excluded) {
  const [x,y]=point
  for (let i=items.length-1;i>=0;i--) {
    const {row,bounds:b}=items[i]
    if (excluded?.has(row.id) || x<b.x-tolerance || x>b.x+b.w+tolerance ||
        y<b.y-tolerance || y>b.y+b.h+tolerance) continue
    if (contains(row,point,tolerance)) return row.id
  }
}

export function sketchLasso(items,polygon) {
  const result=new Set()
  if (polygon.length<3) return result
  for (const {row,bounds:b} of items) {
    const x=b.x+b.w/2, y=b.y+b.h/2
    let inside=false
    for(let i=0,j=polygon.length-1;i<polygon.length;j=i++) {
      const [a,c]=polygon[i], [d,f]=polygon[j]
      if ((c>y)!==(f>y) && x<(d-a)*(y-c)/(f-c)+a) inside=!inside
    }
    if (inside) result.add(row.id)
  }
  return result
}
