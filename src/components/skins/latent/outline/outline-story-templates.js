import { flattenRelations, relationTransaction } from '../../../outline/canvas-relations.js'
import { ARROWS, REL_KINDS, SHAPES, effSize } from './canvas-model.js'

// 模板只存局部序号和显式允许的结构数据。不能把节点原文、附件或绑定复制进布局。
const check = (ok, error = '模板结构不完整，无法使用') => { if (!ok) throw new Error(error) }
const MAX_ROWS = 240
const MAX_DEPTH = 20
const MAX_EDGES = 720
const kindOf = value => REL_KINDS.some(k => k.key === value) ? value : '关联'
const order = n => n.sortOrder || 0
const index = (i, rows) => Number.isInteger(i) && i >= 0 && i < rows.length
const layoutNumber = n => Number.isFinite(n) && Math.abs(n) < 10000000
const plain = value => String(value || '').replace(/\s+/g, ' ').trim()
const cardKind = n => n.kind === 'container' ? 'container' : n.kind === 'event' ? 'event' : 'note'
const blank = { anchor:'章节占位', volume:'分卷占位', cite:'引用占位', textbox:'文本占位' }

function titleOf(n) {
  if (Object.hasOwn(blank, n.kind)) return blank[n.kind]
  return plain(n.title) || ({event:'新事件',container:'新容器',note:'新便签'})[cardKind(n)]
}

// 缩进只表示收纳关系，不能把每行文字推断为真实因果。
export function parseStoryOutline(text) {
  check(typeof text === 'string' && text.length <= 100000, '大纲过长，请分段导入')
  const rows = [], stack = []
  let base = null, unit = null
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue
    const spaces = line.match(/^\s*/)[0].replace(/\t/g, '  ').length
    base ??= spaces
    if (spaces > base) unit ??= spaces - base
    const depth = (spaces - base) / (unit || 1)
    check(Number.isInteger(depth) && depth >= 0 && depth <= stack.length && depth < MAX_DEPTH,
      '第 ' + (i + 1) + ' 行缩进不连续，最多支持 ' + MAX_DEPTH + ' 层')
    const title = line.trimStart().replace(/^(?:[-*+]|\d+[.)])\s+/, '').trim()
    check(title && title.length <= 200, '请将第 ' + (i + 1) + ' 行标题控制在 1 至 200 字')
    check(rows.length < MAX_ROWS, '每次最多导入 ' + MAX_ROWS + ' 个模块')
    stack.length = depth
    const parent = stack.at(-1) ?? null
    if (parent !== null) rows[parent].kind = 'container'
    stack.push(rows.length)
    rows.push({ kind:'event', title, parent })
  }
  check(rows.length, '请粘贴缩进文本或 Markdown 列表')
  return { version:1, rows, edges:[] }
}

function sequence(title, labels, kinds, extras = []) {
  const story = parseStoryOutline(labels.join('\n'))
  const edges = kinds.map((kind,i) => ({ from:i, to:i+1, kind }))
  return { ...story, title, edges:edges.concat(extras) }
}

export const builtInStories = [
  sequence('伏笔与回收', ['埋下线索','制造误导','揭示真相'], ['因果','因果'], [{from:0,to:2,kind:'伏笔'}]),
  sequence('悬疑推理', ['谜面','证词矛盾','关键证据','还原现场'], ['冲突','关联','因果']),
  sequence('英雄之旅', ['召唤','跨越门槛','考验','至暗时刻','蜕变','归来'], Array(5).fill('因果')),
  { ...parseStoryOutline('第一幕\n  日常\n  契机\n第二幕\n  对抗\n  转折\n第三幕\n  高潮\n  余波'),
    title:'三幕式', edges:[{from:2,to:4,kind:'因果'},{from:5,to:7,kind:'因果'}] },
  { ...parseStoryOutline('明线\n  追寻\n  相遇\n暗线\n  密谋\n  揭晓'),
    title:'双线叙事', edges:[{from:1,to:2,kind:'因果'},{from:4,to:5,kind:'因果'},{from:2,to:5,kind:'伏笔'}] }
]

// 分叉依附于宿主连线，不能简单丢掉 toId 为空的线。先剪去跨选区边，再把端点转为局部序号。
function selectedEdges(selected) {
  const source = selected.map(n => ({ id:n.id, rels:n.rels || [] }))
  const edges = flattenRelations(relationTransaction(source, { type:'prune' }).nodes)
  check(edges.length <= MAX_EDGES, '选区连线较多，请分组保存')
  const ids = new Map(selected.map((n,i) => [n.id,i]))
  const hosts = new Map(edges.map(({owner,rel},i) => [JSON.stringify([owner.id,rel.id]),i]))
  function endpoint(ref) {
    if (!ref) return null
    const edge = hosts.get(JSON.stringify([ref.ownerId,ref.relId]))
    const slot = edges[edge].rel.junctions.findIndex(j => j.id === ref.junctionId)
    return {edge,slot}
  }
  return edges.map(({owner,rel}) => ({
    from:ids.get(owner.id), to:ids.get(rel.toId) ?? null,
    kind:kindOf(rel.kind), label:plain(rel.label), arrows:rel.arrows || '->', style:rel.style || '',
    start:endpoint(rel.fromJunction), end:endpoint(rel.toJunction),
    points:(rel.junctions || []).map(j => ({t:j.t,label:plain(j.label)}))
  }))
}

export function captureStory(nodes, { ids, workId, scopeId, cards }) {
  check(ids.length, '请先在画布上选择模块')
  const roots = new Set(ids), byParent = new Map(), boxes = new Map(cards.map(c => [c.id,c]))
  for (const n of nodes) {
    if (n.deletedAt || n.workId !== workId || n.kind === 'arrow') continue
    const key = n.parentId || null
    if (!byParent.has(key)) byParent.set(key, [])
    byParent.get(key).push(n)
  }
  const selected = [], rows = [], seen = new Set()
  function visit(group, parent, depth) {
    check(depth < MAX_DEPTH, '选区层级过深，请分组保存')
    check(group.length+selected.length <= MAX_ROWS, '选区超过 ' + MAX_ROWS + ' 个模块，请分组保存')
    const siblings = [...group].sort((a,b) => order(a)-order(b))
    const points = siblings.map(n => parent === null ? boxes.get(n.id) : {x:n.canvasX,y:n.canvasY})
    const located = points.every(p => layoutNumber(p?.x) && layoutNumber(p.y))
    const left = located ? Math.min(...points.map(p => p.x)) : 0
    const top = located ? Math.min(...points.map(p => p.y)) : 0
    siblings.forEach((n,i) => {
      check(!seen.has(n.id) && selected.length < MAX_ROWS, '选区异常或超过 ' + MAX_ROWS + ' 个模块')
      seen.add(n.id)
      selected.push(n)
      const children = byParent.get(n.id)
      const row = { kind:children?.length ? 'container' : cardKind(n), title:titleOf(n), parent }
      if (SHAPES.includes(n.shape)) row.shape = n.shape
      if (located) Object.assign(row,{ x:points[i].x-left, y:points[i].y-top })
      rows.push(row)
      if (children?.length) visit(children, rows.length-1, depth+1)
    })
  }
  const group = (byParent.get(scopeId) || []).filter(n => roots.has(n.id))
  check(group.length === roots.size && group.every(n => boxes.has(n.id)), '选区已变化，请重新选择同层模块')
  visit(group,null,0)
  const story = {version:1,rows,edges:selectedEdges(selected)}
  return {story,sourceIds:[...seen]}
}

export function inspectStory(story) {
  check(story?.version === 1 && Array.isArray(story.rows) && Array.isArray(story.edges))
  const { rows,edges } = story
  check(rows.length && rows.length <= MAX_ROWS && edges.length <= MAX_EDGES)
  const levels = [], paths = []
  for (const [i,row] of rows.entries()) {
    check(row && ['event','container','note'].includes(row.kind) &&
      typeof row.title === 'string' && row.title.trim() && row.title.length <= 200, '标题需为 1 至 200 字')
    check((row.x == null && row.y == null) || (layoutNumber(row.x) && layoutNumber(row.y)))
    const level = row.parent === null ? 0 : levels[row.parent] + 1
    check(level < MAX_DEPTH && (level === 0 || (row.parent === paths[level-1] && rows[row.parent].kind === 'container')))
    paths.length = level
    paths.push(i)
    levels.push(level)
  }
  const visited = new Set(), active = new Set()
  function validate(i, depth = 0) {
    if (visited.has(i)) return
    const edge = edges[i]
    check(depth < 64 && !active.has(i) && index(edge?.from, rows) &&
      (edge.end ? edge.to === null : index(edge.to, rows)))
    active.add(i)
    check(!edge.points || (Array.isArray(edge.points) && edge.points.length <= 100 &&
      edge.points.every(p => Number.isFinite(p?.t) && p.t >= 0 && p.t <= 1)))
    for (const ref of [edge.start,edge.end]) {
      if (!ref) continue
      check(index(ref.edge, edges) && index(ref.slot, edges[ref.edge]?.points || []))
      if (ref === edge.start) check(edge.from === edges[ref.edge].from)
      validate(ref.edge,depth+1)
    }
    active.delete(i)
    visited.add(i)
  }
  for (const i of edges.keys()) validate(i)
  return { levels, markdown:rows.map((r,i) => '  '.repeat(levels[i])+'- '+plain(r.title)).join('\n') }
}

function planCards(rows) {
  const cursors = new Map()
  return rows.map(r => {
    const i = cursors.get(r.parent) || 0
    cursors.set(r.parent,i+1)
    const inset = r.parent === null ? 0 : 24
    const size = r.kind === 'container' ? {w:308,h:184} : effSize(r,'draft')
    return { ...size, x:(r.x ?? i%4*338) + inset, y:(r.y ?? Math.floor(i/4)*226) + inset }
  })
}

// 只在当前层找空位，跳过已有矩形。不会为插入模板而移动原来的卡片。
function freeSpace(cards, center, roots) {
  const w = Math.max(...roots.map(c => c.x+c.w)), h = Math.max(...roots.map(c => c.y+c.h))
  const y = Math.round(center.y-h/2)
  let x = Math.round(center.x-w/2)
  for (const c of [...cards].sort((a,b) => a.x-b.x)) {
    if (x < c.x+c.w+28 && x+w+28 > c.x && y < c.y+c.h+28 && y+h+28 > c.y) x = Math.ceil(c.x+c.w+28)
  }
  return {x,y,w,h}
}

export function insertStory(story, nodes, { board, scopeId, cards, center, uid, now = Date.now() }) {
  inspectStory(story)
  const {rows,edges} = story
  const used = new Set(nodes.map(n => n.id))
  const fresh = () => {
    const id = uid()
    check(id && !used.has(id), '节点编号冲突，请重试')
    used.add(id)
    return id
  }
  check(!scopeId || nodes.some(n => n.id === scopeId && !n.deletedAt && n.kind === 'container' && n.workId === board.workId))
  const boxes = planCards(rows)
  const bounds = freeSpace(cards,center,boxes.filter((b,i) => rows[i].parent === null))
  const ids = rows.map(fresh)
  const orders = new Map([[scopeId,nodes.reduce((max,n) => !n.deletedAt && (n.parentId || null) === scopeId
    ? Math.max(max,order(n)+1000) : max,0)]])
  const nodePatch = rows.map((r,i) => {
    const root = r.parent === null
    const parentId = root ? scopeId : ids[r.parent]
    const sortOrder = orders.get(parentId) || 0
    orders.set(parentId,sortOrder+1000)
    const frame = r.kind === 'container'
    return {
      id:ids[i],workId:board.workId,parentId,sortOrder,refId:null,kind:r.kind,title:plain(r.title),
      text:'',html:null,tags:[],rels:[],fold:false,pin:false,status:r.kind === 'event' ? 'planned' : '',
      shape:SHAPES.includes(r.shape) ? r.shape : 'process',
      canvasX:boxes[i].x+(root ? bounds.x : 0), canvasY:boxes[i].y+(root ? bounds.y : 0),
      ...(frame ? { containerLayout:'free',containerPreset:'box',outlineFrame:true,w:boxes[i].w,h:boxes[i].h } : {}),
      createdAt:now,updatedAt:now,deletedAt:null
    }
  })
  const links = edges.map(edge => ({
    id:fresh(),kind:kindOf(edge.kind),label:plain(edge.label).slice(0,120),
    arrows:ARROWS.includes(edge.arrows) ? edge.arrows : '->',
    style:['solid','dashed','dotted'].includes(edge.style) ? edge.style : '',
    junctions:(edge.points || []).map(p=>({id:fresh(),t:p.t,label:plain(p.label).slice(0,24)}))
  }))
  const ref = ({edge,slot}) => ({
    ownerId:ids[edges[edge].from], relId:links[edge].id, junctionId:links[edge].junctions[slot].id
  })
  for (const [i,edge] of edges.entries()) {
    const link = links[i]
    if (edge.start) {
      link.fromJunction = ref(edge.start)
      ;(links[edge.start.edge]._out ??= []).push(link)
    } else nodePatch[edge.from].rels.push(link)
    link.toId = edge.end ? null : ids[edge.to]
    if (edge.end) link.toJunction = ref(edge.end)
  }
  return { board,nodePatch,bounds,ids:ids.filter((id,i)=>rows[i].parent === null) }
}
