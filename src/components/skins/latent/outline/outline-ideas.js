import { planLinkedNode } from './outline-batch.js'
import { freeSpotFor } from './canvas-model.js'

// 推演只附在起点卡上，局部 ID 不进入正式事件、章节或语义关系的索引。
export function ideaTree(rows = []) {
  if (!Array.isArray(rows)) return null
  const byId = new Map(), children = new Map()
  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || !row.id || byId.has(row.id) ||
      typeof row.title !== 'string' || !row.title.trim() || !['before','after'].includes(row.side)) return null
    byId.set(row.id,row)
    if (!children.has(row.parent)) children.set(row.parent,[])
    children.get(row.parent).push(row)
  }
  const flat = [], stack = (children.get(null) || []).map(n=>[n,0]).reverse()
  while (stack.length) {
    const [n,depth]=stack.pop()
    flat.push({ ...n,depth })
    const sub=children.get(n.id)||[]
    for(let i=sub.length-1;i>=0;i--) {
      if(sub[i].side!==n.side)return null
      stack.push([sub[i],depth+1])
    }
  }
  return flat.length===rows.length?{byId,children,flat}:null
}
export function ideaPath(tree, id) {
  const path=[]
  for(let row=tree?.byId.get(id);row;row=tree.byId.get(row.parent))path.unshift(row)
  return path
}
export function shiftIdea(rows,id,delta) {
  const tree=ideaTree(rows),row=tree?.byId.get(id)
  if(!row)return null
  const peers=tree.children.get(row.parent)
  const other=peers[peers.indexOf(row)+delta]
  if(!other)return null
  return rows.map(r=>r.id===id?other:r.id===other.id?row:r)
}

// 只将被确认的路径转为事件。未选到的分支保留在最近的起点，不复制资料和正文。
export function materializeIdeas({nodes,board,owner,id,kind,uid,rect,size,occupied,layout='out'}) {
  if (!owner || owner.deletedAt || owner.workId!==board?.workId ||
      !['关联','因果','冲突','伏笔'].includes(kind) || !rect || !size) return null
  const tree=ideaTree(owner.storyIdeas),path=ideaPath(tree,id)
  if (!path.length) return null
  const fresh = new Map(path.map(item=>[item.id,uid()]))
  const perNode = new Map([[owner.id,[]]])
  for(const key of fresh.values())perNode.set(key,[])
  const belongs=new Map([[null,owner.id]])
  for(const row of tree.flat){
    const host = fresh.get(row.id) || belongs.get(row.parent)
    belongs.set(row.id,host)
    if(!fresh.has(row.id))perNode.get(host).push({...tree.byId.get(row.id),parent:fresh.has(row.parent)?null:row.parent})
  }
  const patch=[{id:owner.id, storyIdeas:perNode.get(owner.id)}],spots=occupied.slice()
  const ids=new Set(nodes.map(n=>n.id))
  let pos=rect, last=patch[0]
  let rank=nodes.reduce((m,n)=>!n.deletedAt && (n.parentId||null)===(owner.parentId||null)?Math.max(m,n.sortOrder||0):m,0)
  for(const idea of path){
    const newId=fresh.get(idea.id)
    if(!newId || ids.has(newId))return null
    ids.add(newId)
    const before=idea.side==='before', down=layout==='down'
    const x=down?pos.x:before?pos.x-size.w-66:pos.x+pos.w+66
    const y=down?(before?pos.y-size.h-52:pos.y+pos.h+52):pos.y
    const spot=freeSpotFor(spots,size,x,y,40,x+360)
    pos={...spot,...size}
    spots.push(pos)
    const node=planLinkedNode([],{
      id:newId, title:idea.title,parentId:null,canvasX:spot.x,canvasY:spot.y
    },null,{board,uid})?.nodePatch[0]
    if(!node)return null
    node.parentId=owner.parentId||null
    node.sortOrder=(rank+=1000)
    node.storyIdeas=perNode.get(newId)
    const from=before?node:last,to=before?last:node
    from.rels=[...(from===patch[0]?owner.rels||[]:from.rels),{
      id:uid(),toId:to.id,kind,arrows:'->',label:'',style:'',junctions:[],
      fromSide:down?'bottom':'right',toSide:down?'top':'left'
    }]
    patch.push(node)
    last=node
  }
  return {nodePatch:patch,id:last.id}
}
