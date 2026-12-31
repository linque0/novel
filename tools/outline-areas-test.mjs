// 只使用内存矩形与 BoardV1，不加载 Store、数据库或原型。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compileScript, compileStyle, parse } from '@vue/compiler-sfc'
import { createRenderer, h, nextTick, shallowRef } from 'vue'
import {
  areaPath,
  packArea,
  projectAreas,
  renameArea,
  startAreaMove,
  unpackArea
} from '../src/components/skins/latent/outline/outline-areas.js'
import { planBoardChange } from '../src/services/outline-board.js'
import { outlineSnapshot, stepOutlineHistory } from '../src/services/outline-history.js'
import { pickContainer } from '../src/components/skins/latent/outline/outline-selection.js'

const dir = new URL('../src/components/skins/latent/outline/', import.meta.url)
function pickArea(board, scopeId, cards, rect, projection = projectAreas(board, scopeId, cards)) {
  const pick = pickContainer(
    rect,
    { scopeId, cards: cards.filter((c) => !projection.hiddenIds.has(c.id)), ...projection },
    board
  )
  return { ...pick, cards, projection }
}

const rect = (x, y, w, h) => ({ x, y, w, h })
const encloses = (a, b) => a.x <= b.x && a.y <= b.y && a.x + a.w >= b.x + b.w && a.y + a.h >= b.y + b.h
function scene() {
  const band = (id, axis, r) => ({
    id,
    axis,
    scopeId: null,
    rect: r,
    title: id,
    subtitle: '',
    areaId: null,
    style: {}
  })
  const member = (rowId, colId) => ({ rowId, colId, areaId: null, manualAxes: ['row'] })
  const board = {
    version: 1,
    workId: 'w',
    revision: 9,
    areas: [],
    extra: 42,
    bands: [band('r', 'row', rect(0, 50, 500, 200)), band('c', 'col', rect(120, 0, 200, 500))],
    members: { a: member('r', 'c'), b: member('r', null), d: member(null, 'c') }
  }
  const cards = [
    ['a', 140, 100],
    ['b', 510, 110],
    ['d', 160, 320],
    ['e', 790, 530]
  ].map(([id, x, y]) => ({
    id,
    ...rect(x, y, 100, 60),
    n: {
      id,
      kind: id === 'a' ? 'container' : 'event',
      title: id,
      workId: 'w',
      parentId: null,
      canvasX: x - 19,
      canvasY: y + 7,
      refId: 'chapter',
      rels: [{ toId: 'e', route: [{ x: 3, y: 4 }] }]
    }
  }))
  const pack = (base, title, pick) => packArea(base, { scopeId: null, cards, ...pick }, title)
  return { board, cards, pack }
}

test('仅圈卡是普通容器，命中栏头及 79% × 75% 才收栏，预览含框外成员', () => {
  const { board, cards } = scene()
  const before = structuredClone({ board, cards })
  const pick = (box) => pickArea(board, null, cards, box)
  assert.equal(pick(rect(80, 50, 550, 200)).kind, 'group')
  assert.equal(pick(rect(0, 50, 394, 150)).kind, 'group')
  assert.equal(pick(rect(0, 50, 395, 149)).kind, 'group')
  const hit = pick(rect(395, 200, -395, -150))
  assert.equal(hit.kind, 'area')
  assert.deepEqual(hit.bandIds, ['r'])
  assert.deepEqual(hit.nodeIds, ['a', 'b'])
  const next = packArea(board, hit, '  序章  ')
  const area = next.areas.at(-1)
  assert.equal(area.title, '序章')
  assert.equal(next.bands[0].areaId, area.id)
  assert.equal(next.members.b.areaId, area.id)
  assert.equal(next.members.d.areaId, null)
  assert.deepEqual(unpackArea(next, area.id), board)
  assert.deepEqual({ board, cards }, before)
})

test('圈入整个闭合区域只包装一层，重复命中的栏、节点和子区域不拆散', () => {
  const { board, cards, pack } = scene()
  const inner = pack(board, '王城伏击', { bandIds: ['r'] })
  const id = inner.areas[0].id
  const closed = projectAreas(inner, null, cards, [id])
  const card = closed.areas[0].card
  const pick = pickArea(inner, null, cards, rect(card.x + 114, card.y + 49, 2, 2), closed)
  assert.deepEqual(pick.areaIds, [id])
  assert.equal(pick.kind, 'area')
  const middle = packArea(inner, pick, '序章')
  const parent = middle.areas.at(-1).id
  const whole = pack(middle, '第一幕', { areaIds: [id, parent], bandIds: ['r', 'c'], nodeIds: ['a', 'a'] })
  const root = whole.areas.at(-1).id
  assert.deepEqual(areaPath(whole, id), [root, parent, id])
  assert.equal(whole.members.a.areaId, id)
  assert.equal(whole.members.d.areaId, root)
  assert.equal(whole.bands[0].areaId, id)
  const fold = (ids) => projectAreas(whole, null, cards, ids)
  const both = fold([id, root])
  assert.deepEqual(
    both.areas.map((a) => a.id),
    [root]
  )
  assert.deepEqual(new Set(both.hiddenBands), new Set(['r', 'c']))
  assert.deepEqual(both.hiddenIds, new Set(['a', 'b', 'd']))
  assert.deepEqual(both.anchors.get('a'), { ...both.areas[0].card, id: root })
  assert.deepEqual(both.bounds, [both.areas[0].card])
  const opened = fold([id])
  assert.equal(opened.anchors.get('b').id, id)
  assert.deepEqual(opened.hiddenBands, ['r'])
  assert.equal(opened.anchors.has('d'), false)
  assert.deepEqual(opened, projectAreas(JSON.parse(JSON.stringify(whole)), null, cards, [id]))
  assert.deepEqual(unpackArea(whole, root).areas, middle.areas)
  assert.deepEqual(areaPath(unpackArea(whole, parent), id), [root, id])
})

test('同域取最近共同父级，跨域只收被选对象，未建成员保留两轴默认值', () => {
  const { board, cards, pack } = scene()
  const one = pack(board, '外层', { bandIds: ['r', 'c', 'r'] })
  const outer = one.areas[0].id
  const two = pack(one, '内层', { bandIds: ['r'], nodeIds: ['a'] })
  const inner = two.areas.at(-1).id
  assert.deepEqual(areaPath(two, inner), [outer, inner])
  const three = pack(two, '跨域', { nodeIds: ['e', 'a'], bandIds: ['c'] })
  const cross = three.areas.at(-1)
  assert.equal(cross.parentAreaId, null)
  assert.equal(three.members.b.areaId, inner)
  assert.deepEqual(three.members.e, { rowId: null, colId: null, areaId: cross.id, manualAxes: [] })
  assert.deepEqual(projectAreas(three, null, cards, [inner]).hiddenIds, new Set(['b']))
  assert.equal(three.extra, 42)
})

test('旧稿没留白仍包住卡和栏，嵌套外圈包含子标签，收起后按可见内容缩小', () => {
  const { board, cards, pack } = scene()
  const one = pack(board, '序章', { bandIds: ['r'] })
  const child = one.areas[0]
  delete child.inset
  const frame = rect(-80, -30, 820, 340)
  const pick = pickArea(one, null, cards, frame)
  assert.deepEqual(pick.areaIds, [child.id])
  const two = packArea(one, pick, '第一幕')
  const result = projectAreas(two, null, cards, [])
  const [inner, outer] = [child.id, two.areas.at(-1).id].map((id) => result.areas.find((a) => a.id === id))
  assert.ok(encloses(inner.outline, cards[1]) && encloses(inner.outline, one.bands[0].rect))
  assert.ok(encloses(outer.outline, frame) && encloses(outer.outline, inner.frame))
  assert.ok(outer.titleRect.y + outer.titleRect.h <= inner.titleRect.y)
  assert.ok(result.bounds.some((b) => encloses(b, outer.outline) && encloses(b, outer.titleRect)))
  const folded = projectAreas(two, null, cards, [child.id]).areas.find((a) => a.id === outer.id)
  assert.ok(folded.outline.w < outer.outline.w)
})

test('折叠时外圈按窄栏和可见端点计算，保留手绘留白、成员数和展开位置', () => {
  const { board, cards, pack } = scene()
  const one = pack(board, '序章', { bandIds: ['r'], foldedBands: ['r'], rect: rect(-12, 40, 524, 71) })
  const before = structuredClone({ one, cards })
  const project = (folded) => projectAreas(one, null, cards, [], folded).areas[0]
  const row = project(['r'])
  assert.deepEqual(row.box, rect(0, 50, 500, 46))
  assert.deepEqual(row.outline, rect(-12, 40, 524, 71))
  assert.equal(row.counts.nodes, 2)
  assert.deepEqual(project([]).box, rect(0, 50, 610, 200))
  assert.deepEqual({ one, cards }, before)
  // 交叉点落在本区域的分栏外，也必须收入外圈。
  one.bands[1].rect.x = 720
  assert.deepEqual(project(['r', 'c']).box, rect(0, 50, 756, 46))
})

test('整包位移从初始真实坐标重算，交叉节点一次，改名与解包不写树或关系', () => {
  const { board, cards, pack } = scene()
  const one = pack(board, '序章', { bandIds: ['r'] })
  const two = pack(one, '第一幕', { areaIds: [one.areas[0].id], bandIds: ['c'] })
  const root = two.areas.at(-1).id
  const before = structuredClone({ two, cards })
  const move = startAreaMove(two, root, cards)
  const preview = move(12, -9)
  const final = move(100, -50)
  const plan = planBoardChange({ workId: 'w', nodes: cards.map((c) => c.n), board: two }, final)
  assert.equal(plan.board.revision, 10)
  assert.deepEqual(
    plan.nodePatch,
    final.nodePatch.map((p, i) => ({ ...cards[i].n, ...p }))
  )
  assert.deepEqual(
    final.nodePatch,
    cards.slice(0, 3).map(({ id, n }) => ({ id, canvasX: n.canvasX + 100, canvasY: n.canvasY - 50 }))
  )
  assert.deepEqual(final.board.bands[0].rect, rect(100, 0, 500, 200))
  assert.deepEqual(final.board.bands[1].rect, rect(220, -50, 200, 500))
  assert.deepEqual(move(12, -9), preview)
  assert.deepEqual(move(0, 0), { board: two, nodePatch: [] })
  assert.equal(renameArea(two, root, '  '), two)
  const changed = renameArea(final.board, root, ' 新名 ')
  assert.equal(changed.areas.at(-1).title, '新名')
  assert.deepEqual(unpackArea(changed, root).members, one.members)
  assert.deepEqual({ two, cards }, before)
})

test('三层区域整包移动和解包经正式历史函数撤销重做，回读保留树、关系及局部坐标', () => {
  const { board, cards, pack } = scene()
  const one = pack(board, '王城伏击', { bandIds: ['r'] })
  const two = pack(one, '序章', { areaIds: [one.areas[0].id] })
  const three = pack(two, '第一幕', { areaIds: [two.areas[1].id], bandIds: ['c'] })
  const [leaf, middle, root] = three.areas.map((a) => a.id)
  const child = { id: 'child', kind: 'event', parentId: 'a', canvasX: 10, canvasY: 20, workId: 'w', rels: [] }
  const nodes = [...cards.map((c) => c.n), child]
  const before = structuredClone(nodes)
  const store = { work: { id: 'w' }, olnodes: nodes, olBoard: three, olUndo: [], olRedo: [] }
  const commits = []
  const memory = { restoreOutlineSnapshot: (...args) => commits.push(args) }
  function apply(intent) {
    const plan = planBoardChange({ workId: 'w', board: store.olBoard, nodes: store.olnodes }, intent)
    store.olUndo.push(outlineSnapshot(store))
    store.olBoard = plan.board
    store.olnodes = store.olnodes.map((n) => plan.nodePatch.find((p) => p.id === n.id) ?? n)
  }
  apply(startAreaMove(three, root, cards)(-75, 120))
  apply({ board: unpackArea(store.olBoard, middle) })
  assert.deepEqual(areaPath(store.olBoard, leaf), [root, leaf])
  assert.ok(stepOutlineHistory(store, 'undo', memory))
  assert.deepEqual(areaPath(store.olBoard, leaf), [root, middle, leaf])
  assert.ok(stepOutlineHistory(store, 'undo', memory))
  assert.deepEqual(store.olnodes, before)
  assert.ok(stepOutlineHistory(store, 'redo', memory))
  assert.ok(stepOutlineHistory(store, 'redo', memory))
  const saved = JSON.parse(outlineSnapshot(store))
  assert.equal(commits.length, 4)
  assert.deepEqual(areaPath(saved.board, leaf), [root, leaf])
  assert.deepEqual(saved.nodes.at(-1), child)
  assert.equal(saved.nodes[0].canvasX, before[0].canvasX - 75)
  assert.deepEqual(
    saved.nodes.map((n) => n.rels),
    before.map((n) => n.rels)
  )
  assert.deepEqual(
    saved.nodes.map((n) => n.parentId),
    before.map((n) => n.parentId)
  )
})

test('不同作用层、跨书对象及环状记录不隐藏或移动真实卡片', () => {
  const { board, cards, pack } = scene()
  const one = pack(board, '外层', { bandIds: ['r'] })
  const id = one.areas[0].id
  assert.equal(projectAreas(one, 'x', cards, [id]).areas.length, 0)
  cards[0].n.parentId = 'x'
  cards[1].n.workId = 'other'
  assert.deepEqual(startAreaMove(one, id, cards)(10, 5).nodePatch, [])
  assert.equal(projectAreas(one, null, cards, [id]).hiddenIds.size, 0)
  one.areas[0].parentAreaId = id
  assert.deepEqual(areaPath(one, id), [])
  assert.equal(projectAreas(one, null, scene().cards, [id]).hiddenIds.size, 0)
})

test('未知版本的布局完全不读写，重复卡片不能生成重复节点更新', () => {
  const { board, cards, pack } = scene()
  const one = pack(board, '一', { bandIds: ['r'] })
  const id = one.areas[0].id
  const move = startAreaMove(one, id, [...cards, cards[0]])
  assert.deepEqual(
    move(4, 3).nodePatch.map((p) => p.id),
    ['a', 'b']
  )
  const future = { version: 2, workId: 'w' }
  assert.equal(pack(future, '二', { bandIds: ['r'] }), future)
  assert.equal(unpackArea(future, id), future)
  assert.equal(renameArea(future, id, '二'), future)
  assert.deepEqual(startAreaMove(future, id, cards)(1, 2), { board: future, nodePatch: [] })
  assert.deepEqual(areaPath(future, id), [])
})

test('明暗主题的外圈样式限于本组件，缩放与高亮样式独立', () => {
  const file = new URL('OutlineAreas.vue', dir)
  const { descriptor, errors } = parse(readFileSync(file, 'utf8'))
  assert.deepEqual(errors, [])
  const style = descriptor.styles[0]
  const css = compileStyle({
    filename: file.pathname,
    source: style.content,
    scoped: style.scoped,
    id: 'data-v-areas'
  })
  assert.deepEqual(css.errors, [])
  assert.match(css.code, /body\[data-ns-panel-theme=['"]light['"]\] \.area-bound\[data-v-areas\]/)
  assert.match(css.code, /body\[data-ns-panel-theme=['"]light['"]\] \.nested\[data-v-areas\]/)
  assert.deepEqual(
    [...css.code.matchAll(/stroke-width: ([\d.]+)px/g)].map((m) => Number(m[1])),
    [1.5, 1.25, 2.25]
  )
})

// Vue 自定义内存渲染器，事件直接交给 SFC 注册的监听器。不创建浏览器窗口或 DOM。
async function renderAreas() {
  const file = new URL('OutlineAreas.vue', dir)
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file.pathname })
  const code = compileScript(descriptor, { id: 'areas', inlineTemplate: true }).content.replaceAll(
    /from ['"](vue|\.\/outline-areas.js)['"]/g,
    (_, path) =>
      'from ' + JSON.stringify(path === 'vue' ? import.meta.resolve(path) : new URL(path, dir).href)
  )
  const source = 'export const window = new EventTarget()\n' + code
  const { default: Areas, window: view } = await import(
    'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
  )
  const make = (type) => ({
    type,
    children: [],
    props: {},
    focus() {},
    select() {
      this.selected = true
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    hasPointerCapture: () => true
  })
  const { render } = createRenderer({
    createElement: make,
    createText: make,
    createComment: make,
    patchProp: (el, key, _, value) => {
      el.props[key] = value
    },
    setText() {},
    setElementText(el, text) {
      el.text = text
    },
    insert(el, parent, anchor) {
      el.parent = parent
      parent.children.splice(anchor ? parent.children.indexOf(anchor) : parent.children.length, 0, el)
    },
    remove(el) {
      el.parent.children.splice(el.parent.children.indexOf(el), 1)
    },
    parentNode: (el) => el.parent,
    nextSibling: (el) => el.parent.children[el.parent.children.indexOf(el) + 1]
  })
  const { board, cards, pack } = scene()
  const packed = pack(board, '序章', { bandIds: ['r'] })
  const root = make('root'),
    api = shallowRef(),
    events = []
  const listeners = Object.fromEntries(
    ['Preview', 'Commit', 'Toggle', 'Cancel', 'Locate'].map((k) => [
      'on' + k,
      (...args) => events.push([k, ...args])
    ])
  )
  const Host = {
    render() {
      return h(Areas, { ref: api, board: packed, cards, zoom: 2, ...listeners, ...this.$attrs })
    },
    inheritAttrs: false
  }
  const update = (props) => render(h(Host, props), root)
  update()
  function find(type, el = root) {
    if (el.type === type || el.props.class?.split(' ').includes(type)) return el
    for (const child of el.children) {
      const item = find(type, child)
      if (item) return item
    }
  }
  return { update, events, find, api, view, id: packed.areas[0].id, unmount: () => render(null, root) }
}

test('真实组件原位选名、组字、首次提交、空名、Esc 和解除', async () => {
  const { api, id, events, find, unmount } = await renderAreas()
  await api.value.rename(id, true)
  await nextTick()
  const input = find('input')
  assert.ok(input.selected)
  const key = (el, key, isComposing) =>
    el.props.onKeydown({ key, isComposing, stopPropagation() {}, preventDefault() {} })
  input.props.onInput({ target: { value: '  第一幕 ' } })
  key(input, 'Enter', true)
  assert.equal(events.filter((e) => e[0] === 'Commit').length, 0)
  key(input, 'Enter')
  input.props.onBlur()
  const commits = () => events.filter((e) => e[0] === 'Commit').map((e) => e[1])
  assert.equal(commits().length, 1)
  assert.equal(commits()[0].fresh, true)
  assert.equal(commits()[0].board.areas[0].title, '第一幕')
  await api.value.rename(id)
  find('input').props.onInput({ target: { value: '  ' } })
  find('input').props.onBlur()
  await api.value.rename(id)
  find('input').props.onInput({ target: { value: '取消' } })
  key(find('input'), 'Escape')
  assert.equal(commits().length, 1)
  api.value.unpack(id)
  assert.deepEqual(commits().at(-1).board.areas, [])
  unmount()
})

test('真实组件按缩放拖动、收起、切层和丢失捕获时取消，禁用时不提交', async () => {
  const { api, id, events, find, view, update, unmount } = await renderAreas()
  assert.equal(find('rect').props['vector-effect'], 'non-scaling-stroke')
  assert.equal(find('svg').props.style.transform, 'scale(0.5)')
  const drag = (event, x) => {
    const label = find('area-label')
    label.props[event]({
      button: 0,
      target: label,
      currentTarget: label,
      clientX: x,
      clientY: 0,
      pointerId: 1,
      stopPropagation() {},
      preventDefault() {}
    })
  }
  drag('onPointerdown', 10)
  drag('onPointermove', 11)
  assert.equal(events.length, 0)
  drag('onPointermove', 30)
  update({ board: events.at(-1)[1].board })
  drag('onPointermove', 50)
  drag('onPointerup', 50)
  assert.deepEqual(
    events.map((e) => e[0]),
    ['Preview', 'Preview', 'Commit']
  )
  assert.equal(events[1][1].nodePatch[0].canvasX, 141)
  assert.equal(events[1][1].board.bands[0].rect.x, 20)
  assert.deepEqual(events[1][1], events[2][1])
  find('area-toggle').props.onClick({ stopPropagation() {} })
  assert.deepEqual(events.at(-1), ['Toggle', id])
  update({ closedIds: [id] })
  assert.ok(find('packed') && !find('svg'))
  for (const event of [new Event('blur'), Object.assign(new Event('keydown'), { key: 'Escape' })]) {
    drag('onPointerdown', 0)
    drag('onPointermove', 10)
    view.dispatchEvent(event)
    drag('onPointerup', 10)
    assert.deepEqual(events.at(-1), ['Cancel'])
  }
  drag('onPointerdown', 0)
  drag('onPointermove', 10)
  drag('onLostpointercapture', 10)
  assert.deepEqual(events.at(-1), ['Cancel'])
  drag('onPointerdown', 0)
  drag('onPointermove', 10)
  update({ scopeId: 'other' })
  assert.deepEqual(events.at(-1), ['Cancel'])
  update({ disabled: true })
  api.value.unpack(id)
  assert.equal(events.filter((e) => e[0] === 'Commit').length, 1)
  unmount()
})

test('管理入口改名先展开祖先，菜单定位只发 ID，点外部保存一次', async () => {
  const { api, id, events, find, view, update, unmount } = await renderAreas()
  const { board, cards, pack } = scene()
  const one = pack(board, '序章', { bandIds: ['r'] })
  const leaf = one.areas[0].id
  const two = pack(one, '第一幕', { areaIds: [leaf] })
  const root = two.areas[1].id
  find('area-more').props.onClick({ stopPropagation() {} })
  await nextTick()
  find('area-menu')
    .children.find((el) => el.text === '定位区域')
    .props.onClick()
  assert.deepEqual(events.pop(), ['Locate', id])
  update({
    board: two,
    cards,
    closedIds: [root],
    onToggle: (target) => {
      events.push(['Toggle', target])
      update({ board: two, cards })
    }
  })
  await api.value.rename(leaf)
  assert.deepEqual(events.pop(), ['Toggle', root])
  find('input').props.onInput({ target: { value: '子区域新名' } })
  view.dispatchEvent(new Event('pointerdown'))
  find('input').props.onBlur()
  assert.equal(events.length, 1)
  assert.equal(events[0][1].board.areas[0].title, '子区域新名')
  assert.equal(events[0][1].fresh, undefined)
  unmount()
})
