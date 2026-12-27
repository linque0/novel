import { makeStory } from './story.js'
import { setupBook, hitBands, startBandMove, startBandResize } from './bands.js'
import {
  areaSelection,
  containerSelection,
  frameInset,
  packArea,
  unpackArea,
  areaMove,
  areaContents
} from './areas.js'
import { cardTextStyle } from './card-text.js'
import { pinPaths } from './matrix-tools.js'
import { makeLayout, relations, innerBox, miniFit, contains, middle } from './layout.js'
import { miniTools } from './mini-tools.js'
import { strict as assert } from 'node:assert'

const book = setupBook(makeStory())
const { nodes, edges } = book
const get = (id) => nodes.find((n) => n.id === id)
const limits = { w: 1324, h: 567 }
const layout = (opened = [], folded = []) => makeLayout(book, '', opened, folded, true, {}, false, limits)
const clue = edges.find((e) => e.a === 'edict' && e.b === 'chase')
const { rowId, colId } = get('ambush')
const route = (l, e) => relations(book, l, '', 'bezier').lines.find((g) => g.edges.includes(e))
assert.equal(route(layout(), clue).a.n.id, 'ambush')
assert.equal(route(layout(['ambush']), clue).a.n.id, 'edict')
const folded = layout(['ambush'], [rowId, colId])
assert.equal(folded.pins.length, 7)
assert.equal(folded.pins.filter((p) => p.members.includes(get('ambush'))).length, 1)
assert.deepEqual(folded.pins, layout(['ambush'], [colId, rowId]).pins)
assert.equal(route(folded, clue).a.n.id, folded.anchors.get('ambush').n.id)
assert.equal(clue.a, 'edict')
const orig = layout()
const col = orig.byId.get(colId)
const y = middle(orig.map.get('ambush')).y
assert.equal(hitBands(orig.bands, { x: col.x + col.w - 1, y }).colId, colId)
assert.equal(hitBands(orig.bands, { x: col.x + col.w + 1, y }).colId, get('chase').colId)
// 同一格只有一个可见端点，按原始方向画出前因与后续。
const rowPin = layout([], [rowId]).anchors.get('chase')
const colPin = layout([], [colId]).anchors.get('ambush')
assert.ok(rowPin.w > rowPin.h && colPin.h > colPin.w)
assert.equal(folded.anchors.get('ambush').both, true)
const [chase] = pinPaths(book, rowPin)
assert.deepEqual(
  chase.prev.map((e) => e.peer),
  ['遗落密令']
)
assert.deepEqual(
  chase.next.map((e) => [e.type, e.peer]),
  [
    ['因果', '开仓雪冤'],
    ['冲突', '夜焚官簿']
  ]
)
assert.equal(pinPaths(book, colPin)[0].next.find((e) => e.id === clue.id).via, '遗落密令')

// 栏头可沿任意方向连续拖动。穿过其他行时，卡片与连接点的位置仍以按下时为准。
const moved = structuredClone(book)
const after = (id) => moved.nodes.find((n) => n.id === id)
const movedBand = (id) => moved.bands.find((b) => b.id === id)
const render = (fold = []) => makeLayout(moved, '', ['ambush'], fold, true, {}, true, limits)
const base = render()
const beforePin = render([rowId]).anchors.get('chase')
const moveRow = startBandMove(moved, movedBand(rowId))
for (const [dx, dy] of [
  [121, 8],
  [55, 240],
  [91, -35]
]) {
  moveRow(dx, dy)
  const current = render()
  for (const id of ['arrive', 'ambush', 'edict', 'order', 'chase', 'open']) {
    const old = base.map.get(id),
      now = current.map.get(id)
    assert.ok(Math.abs(now.x - old.x - dx) < 0.01 && Math.abs(now.y - old.y - dy) < 0.01)
  }
  const wire = relations(moved, current, '', 'bezier').lines.find((g) =>
    g.edges.some((e) => e.id === clue.id)
  )
  assert.equal(wire.a.n.id, 'edict')
  assert.equal(wire.b.n.id, 'chase')
  assert.ok(Math.abs(wire.p.x - route(base, clue).p.x - dx) < 0.01)
  assert.ok(Math.abs(wire.q.y - route(base, clue).q.y - dy) < 0.01)
  assert.equal(current.map.get('send').y, base.map.get('send').y)
  const pin = render([rowId]).anchors.get('chase')
  assert.equal(pin.x, beforePin.x + dx)
  assert.equal(pin.y, beforePin.y + dy)
}
startBandMove(moved, movedBand(colId))(-34, 64)
assert.equal(after('ambush').x, get('ambush').x + 91 - 34)
assert.equal(after('ambush').y, get('ambush').y - 35 + 64)
assert.equal(after('send').y, get('send').y + 64)
assert.equal(after('ambush').col, get('ambush').col)
assert.deepEqual(after('edict'), get('edict'))
assert.deepEqual(moved.edges, book.edges)
// 同一手势区分空白、同层模块和分栏。不把穿过框的整条横栏或小画布内的孙节点带进来。
const draw = (box, view = orig, parent = '') => containerSelection(book, view, box, parent)
assert.deepEqual(draw({ x: -400, y: -200, w: 180, h: 120 }).ids, [])
const first = orig.map.get('leave'),
  second = orig.map.get('arrive')
assert.deepEqual(draw({ x: first.x, y: first.y, w: second.x + second.w - first.x, h: first.h }).ids, [
  'leave',
  'arrive'
])
const strip = orig.byId.get(rowId)
const noHead = { ...strip, x: strip.x + 110, w: strip.w - 110 }
assert.equal(draw(noHead).bands.length, 0)
assert.equal(draw(noHead).nodes.length, 5)
assert.deepEqual(draw(strip).bands, [rowId])
assert.deepEqual(draw(col).bands, [colId])
const openedView = layout(['ambush'])
const miniChild = openedView.map.get('order')
assert.deepEqual(draw(miniChild, openedView, 'ambush').nodes, ['order'])
assert.ok(!draw(miniChild, openedView).nodes.includes('order'))
const packageBook = setupBook(makeStory())
const reproject = () => makeLayout(packageBook, '', [], [], true, {}, false, limits)
const regionBox = { x: -11, y: 0, w: 1340, h: 625 }
const innerAct = packageBook.areas[0]
// 初始样书、手画和多选打包共用外框。显示边界不挤占原来画布的适应范围。
function surrounds(outer, inner) {
  return (
    outer.x < inner.x &&
    outer.y < inner.y &&
    outer.x + outer.w > inner.x + inner.w &&
    outer.y + outer.h > inner.y + inner.h
  )
}
const mainArea = reproject().areas[0]
assert.ok(surrounds(mainArea.rim, mainArea.box))
assert.deepEqual(reproject().box, mainArea.frame)
innerAct.closed = true
assert.equal(reproject().areas[0].rim, undefined)
const compactRange = { x: -2, y: 2, w: 238, h: 164 }
const compactSelection = containerSelection(packageBook, reproject(), compactRange)
const outerAct = packArea(packageBook, { ...compactSelection, keepExample: true }, '外层')
const outerLayout = () => reproject().areas.find((g) => g.id === outerAct.id)
outerAct.inset = frameInset(outerLayout().box, compactRange)
assert.deepEqual(outerLayout().outline, compactRange)
const smallRim = outerLayout().rim
assert.ok(surrounds(smallRim, reproject().cards[0]))
innerAct.closed = false
assert.ok(surrounds(outerLayout().rim, reproject().areas.find((g) => g.id === innerAct.id).rim))
assert.ok(outerLayout().outline.w >= 1309 && outerLayout().outline.h >= 608)
innerAct.closed = true
assert.deepEqual(outerLayout().rim, smallRim)
assert.deepEqual(outerLayout().outline, compactRange)
unpackArea(packageBook, outerAct.id)
innerAct.closed = false
const rangeSelection = containerSelection(packageBook, reproject(), regionBox)
assert.deepEqual(rangeSelection.bands.length, 8)
assert.deepEqual(rangeSelection.nodes.length, 15)
const wrapper = packArea(packageBook, { ...rangeSelection, keepExample: true }, '上卷')
const wrapperLayout = () => reproject().areas.find((g) => g.id === wrapper.id)
wrapper.inset = frameInset(wrapperLayout().box, regionBox)
assert.deepEqual(wrapperLayout().outline, regionBox)
const initialRim = wrapperLayout().rim
areaMove(packageBook, wrapper.id)(31, -12)
assert.deepEqual(wrapperLayout().rim, { ...initialRim, x: initialRim.x + 31, y: initialRim.y - 12 })
assert.deepEqual(wrapperLayout().outline, { ...regionBox, x: 20, y: -12 })
wrapper.closed = true
assert.equal(reproject().rects.length, 0)
wrapper.closed = false
unpackArea(packageBook, wrapper.id)
assert.equal(packageBook.areas.length, 1)
assert.equal(reproject().rects.length, 15)
// 按照示例框选整幅，再打包一条故事线和一个普通容器。跨层连线只改变可见端点。
const work = setupBook(makeStory())
const at = (id) => work.nodes.find((n) => n.id === id)
const paint = () => makeLayout(work, '', [], [], true, {}, false, limits)
const all = areaSelection(work, paint(), paint().box)
assert.equal(all.bands.length, 8)
assert.equal(all.nodes.length, 15)
const act = packArea(work, all, '第一幕')
const firstRow = work.bands[0]
const picked = areaSelection(work, paint(), firstRow)
assert.equal(picked.bands.length, 1)
assert.equal(picked.nodes.length, 5)
const opening = packArea(work, picked, '序章')
assert.equal(opening.areaId, act.id)
assert.equal(areaContents(work, act.id).nodes.length, 15)
const single = areaSelection(work, paint(), paint().map.get('ambush'))
const inner = packArea(work, single, '伏击', true)
assert.equal(inner.areaId, opening.id)
const external = () =>
  relations(work, paint(), '', 'bezier').lines.find((g) => g.edges.some((e) => e.id === clue.id))
assert.equal(external().a.n.id, inner.id)
assert.equal(external().b.n.id, 'chase')
opening.closed = true
assert.equal(paint().cards.length, 1)
assert.ok(!external())
act.closed = true
assert.equal(paint().rects.length, 0)
assert.equal(paint().cards.length, 1)
assert.equal(paint().bands.length, 0)
assert.equal(relations(work, paint(), '', 'bezier').lines.length, 0)
const childX = at('edict').x,
  startX = at('ambush').x
areaMove(work, act.id)(28, 20)
assert.equal(at('ambush').x, startX + 28)
assert.equal(at('edict').x, childX)
act.closed = false
assert.equal(paint().cards[0].n.id, opening.id)
unpackArea(work, opening.id)
assert.equal(inner.areaId, act.id)
assert.equal(external().a.n.id, inner.id)
unpackArea(work, inner.id)
assert.equal(external().a.n.id, 'ambush')
assert.deepEqual(work.edges, book.edges)

// 拖动四边和四角，卡片同步变化，固定的对边和节点归属不变。
for (const bandId of [rowId, colId]) {
  for (const dir of ['n', 's', 'w', 'e', 'nw', 'ne', 'se', 'sw']) {
    const current = structuredClone(book)
    const build = () => makeLayout(current, '', [], [], true, {}, false, limits)
    const b = current.bands.find((x) => x.id === bandId)
    const before = build().byId.get(bandId)
    const adjust = startBandResize(b, before, dir, current, build())
    adjust(dir.includes('w') ? -18 : 18, dir.includes('n') ? -18 : 18)
    const now = build().byId.get(bandId)
    const r = build().map.get('ambush')
    assert.equal(now.x, before.x - (dir.includes('w') ? 18 : 0))
    assert.equal(now.y, before.y - (dir.includes('n') ? 18 : 0))
    assert.equal(now.w, before.w + (/[ew]/.test(dir) ? 18 : 0))
    assert.equal(now.h, before.h + (/[ns]/.test(dir) ? 18 : 0))
    if (/[ew]/.test(dir)) assert.ok(r.w > 188)
    if (/[ns]/.test(dir)) assert.ok(r.h > 116)
    assert.equal(r.n.rowId, rowId)
    assert.equal(r.n.colId, colId)
    assert.equal(r.n.col, 2)
    adjust(0, 0)
    const back = build().map.get('ambush')
    assert.equal(back.w, 188)
    assert.equal(back.h, 116)
    assert.deepEqual(current.edges, book.edges)
  }
}
for (const h of [57, 78, 88, 100, 116, 150, 180, 240]) {
  const styles = cardTextStyle({ w: 188, h, n: get('arrive') }, get('arrive').text)
  const px = (key) => parseFloat(styles['--' + key])
  const used =
    2 * px('card-py') +
    px('card-meta') +
    2 * px('card-gap') +
    px('title-line') * px('title-lines') +
    px('body-line') * px('body-lines')
  assert.ok(used <= h)
}

// 模拟半展开时松开手柄，并检查相邻卡片让位。
const preview = structuredClone(book)
const resizeContext = {
  book: preview,
  limits,
  opened: [],
  view: { z: 1 },
  restoreViews: {},
  snapshot: () => ({ book: structuredClone(preview) }),
  remember() {},
  drag(event, mode, move, end) {
    move(150, 97)
    end(true, false)
  }
}
const ambush = preview.nodes.find((n) => n.id === 'ambush')
miniTools.methods.resizeNode.call(resizeContext, { button: 0 }, { n: ambush, w: 188, h: 116 })
assert.deepEqual([ambush.w, ambush.h], [338, 213])
const held = makeLayout(preview, '', [], [], true, {}, false, limits).map
assert.ok(held.get('ambush').x + 338 < held.get('chase').x)
assert.ok(held.get('ambush').y + 213 < held.get('send').y)
const send = get('send')
send.colId = get('burn').colId
assert.ok(layout([], [colId]).map.has('send'))
assert.ok(!layout([], [send.colId]).map.has('send'))
assert.equal(send.col, 2)
assert.equal(get('ambush').x, orig.map.get('ambush').x)

const group = get('ambush')
const small = innerBox(book, get('burn'), limits)
const normal = innerBox(book, group, limits)
assert.equal(normal.items.length, 8)
for (let i = 0; i < 26; i++)
  nodes.push({ id: 'stress-' + i, parent: group.id, kind: '事件', x: 1000 + i * 396, y: 896 + (i % 5) * 206 })
const large = innerBox(book, group, limits)
assert.equal(large.items.filter((r) => r.n.kind === '事件').length, 30)
assert.ok(small.gateH < large.gateH && small.gateW < large.gateW)
assert.ok(large.gateW <= 434 && large.gateH <= 274 && large.gateW <= large.w && large.gateH <= large.h)
const zoom = miniFit(large, large.w, large.h, true)
const frame = { x: 0, y: 0, w: large.w - 4, h: large.h - 52 }
for (const r of large.items)
  assert.ok(contains(frame, { x: zoom.x + middle(r).x * zoom.z, y: zoom.y + middle(r).y * zoom.z }))
const mock = {
  kids: (id) => nodes.filter((n) => n.parent === id),
  desc(id) {
    return this.kids(id).flatMap((n) => [n, ...this.desc(n.id)])
  },
  types: { 事件: 1, 容器: 1, 便签: 1, 引用: 1 }
}
const count = (id) => miniTools.methods.detailCount.call(mock, id).label
assert.equal(count('ambush'), '30 个事件')
assert.equal(count('burn'), '5 个事件')
nodes.push({ id: 'n', parent: 'sources', kind: '便签' }, { id: 'cite', parent: 'sources', kind: '引用' })
assert.equal(count('sources'), '2 个模块')
console.log(
  '已通过容器框选分流、原尺寸与随动、同层收纳、中间尺寸保持、自由拖栏、八向适配、整行排版、区域嵌套与解包、折叠分支、归属修正、章节独立、嵌套伏笔、30 事件尺寸封顶及适应、三类计数检查。'
)
