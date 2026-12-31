import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRenderer, nextTick } from 'vue'
import { compileScript, compileStyle, parse } from 'vue/compiler-sfc'
import { flattenRelations } from '../src/components/skins/latent/outline/canvas-relations.js'
import { routeEdge, shapePorts, sideBetween } from '../src/components/skins/latent/outline/canvas-model.js'
import { composeScene, previewRows } from '../src/components/skins/latent/outline/outline-scene.js'
import { projectRelations } from '../src/components/skins/latent/outline/outline-scope.js'
import { planBoardChange } from '../src/services/outline-board.js'
import {
  addBand,
  assignBandAxes,
  bandStyle,
  editBand,
  hitBands,
  previewBandTransform,
  projectFoldedCells,
  releaseBand
} from '../src/components/skins/latent/outline/outline-bands.js'

function scene() {
  const board = { version: 1, workId: 'book', revision: 7, bands: [], areas: [], members: {} }
  const band = (id, axis, x, y, w, h) => ({
    id,
    scopeId: null,
    axis,
    rect: { x, y, w, h },
    title: id,
    subtitle: '',
    style: {},
    areaId: null
  })
  const cards = []
  for (let c = 0; c < 5; c++) board.bands.push(band('c' + c, 'col', 120 + 260 * c, 0, 260, 820))
  for (let r = 0; r < 3; r++) {
    board.bands.push(band('r' + r, 'row', 0, 80 + 250 * r, 1420, 240))
    for (let c = 0; c < 5; c++) {
      const id = String(r) + c,
        x = 140 + 260 * c,
        y = 110 + 250 * r
      const n = {
        id,
        workId: 'book',
        title: '事件' + id,
        kind: 'event',
        canvasX: x,
        canvasY: y,
        parentId: null,
        rels: [],
        refId: 'chapter',
        sortOrder: r * 5 + c
      }
      cards.push({ id, x, y, w: 220, h: 160, n })
      board.members[id] = { rowId: 'r' + r, colId: 'c' + c, areaId: null, manualAxes: [] }
    }
  }
  cards[7].n.kind = 'container'
  cards[7].open = true
  const nodes = cards.map((c) => c.n)
  nodes.push({
    id: 'child',
    workId: 'book',
    kind: 'event',
    parentId: '12',
    title: '内部事件',
    canvasX: 17,
    canvasY: 29,
    rels: []
  })
  nodes[5].rels.push({ id: 'a', toId: '11', label: '遇见', kind: '因果', route: [{ x: 20, y: 70 }] })
  nodes[6].rels.push({
    id: 'b',
    toId: 'child',
    kind: '伏笔',
    junctions: [{ id: 'j', label: '岔路' }],
    _out: [{ id: 'branch', fromJunction: { ownerId: '11', relId: 'b', junctionId: 'j' }, toId: '24' }]
  })
  return { board, cards, nodes, scopeId: null }
}

test('拖行只移动五张直属卡，移动列不写入内部坐标，预览从同一快照重算', () => {
  const s = scene(),
    before = structuredClone(s)
  const drag = (bandId) => previewBandTransform(s, { bandId, dx: 100, dy: -50 })
  assert.deepEqual(
    drag('r1').nodePatch,
    [0, 1, 2, 3, 4].map((c) => ({ id: '1' + c, canvasX: 240 + c * 260, canvasY: 310 }))
  )
  assert.equal(drag('r1').board.bands[6].rect.y, 280)
  assert.deepEqual(
    drag('c2').nodePatch.map((p) => p.id),
    ['02', '12', '22']
  )
  assert.deepEqual(previewBandTransform(s, { bandId: 'r1', dx: 0, dy: 0 }), { board: s.board, nodePatch: [] })
  assert.deepEqual(s, before)
})

test('正式布局规划器接收混合批次，同栏两端同步、跨栏另一端不动，折叠后仍只有三条真线', () => {
  const s = scene()
  const intent = previewBandTransform(s, { bandId: 'r1', dx: 100, dy: -50 })
  const batch = planBoardChange({ ...s, workId: 'book' }, intent)
  assert.equal(batch.board.revision, 8)
  assert.equal(batch.nodePatch.length, 5)
  const nodes = previewRows(s.nodes, intent.nodePatch)
  const layout = {
    layer: nodes.filter((n) => !n.parentId),
    visibleIds: new Set(s.cards.map((c) => c.id)),
    mini: { items: [], byId: new Map() }
  }
  const relations = flattenRelations(nodes)
  const coords = (id) => {
    const { canvasX, canvasY } = nodes.find((n) => n.id === id)
    return [canvasX, canvasY]
  }
  const lines = projectRelations(relations, nodes, null, layout).groups
  assert.deepEqual(
    [coords(lines[0].from), coords(lines[0].to)],
    [
      [240, 310],
      [500, 310]
    ]
  )
  assert.deepEqual(coords(lines.find((l) => l.to === '24').to), [1180, 610])
  const cells = projectFoldedCells(intent.board, null, s.cards, ['r1', 'c1'], nodes)
  const sceneLayout = composeScene(nodes, layout, null, { anchors: new Map() }, cells)
  const projected = projectRelations(relations, sceneLayout.nodes, null, sceneLayout)
  assert.deepEqual(projected.groups.flatMap((g) => g.relations.map((e) => e.rel.id)).sort(), [
    'a',
    'b',
    'branch'
  ])
  assert.equal(projected.groups.find((g) => g.label === '遇见').to, sceneLayout.hidden.get('11'))
  assert.equal(projected.groups.find((g) => g.to === '24').from, sceneLayout.hidden.get('11'))
  assert.deepEqual(nodes[5].rels[0].route, [{ x: 20, y: 70 }])
})

test('八向缩放仅改变拖动轴，反向缩到可读下限，固定卡和旧位置不变', () => {
  const s = scene()
  s.cards[1].n.pin = true
  for (const dir of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) {
    const resize = (k) =>
      previewBandTransform(s, {
        bandId: 'r0',
        dir,
        dx: dir.includes('w') ? -k : k,
        dy: dir.includes('n') ? -k : k
      })
    const { board, nodePatch } = resize(100)
    assert.equal(nodePatch.length, 4)
    assert.ok(!nodePatch.some((p) => p.id === '01'))
    assert.deepEqual(board.bands[5].rect, {
      x: dir.includes('w') ? -100 : 0,
      y: dir.includes('n') ? -20 : 80,
      w: /[ew]/.test(dir) ? 1520 : 1420,
      h: /[ns]/.test(dir) ? 340 : 240
    })
    const p = nodePatch[0]
    assert.equal(p.w > 220, /[ew]/.test(dir))
    assert.equal(p.h > 160, /[ns]/.test(dir))
    const small = resize(-10000)
    for (const card of small.nodePatch) {
      assert.ok((card.w ?? 220) >= 116 && (card.h ?? 160) >= 57)
      if (card.w) assert.ok(card.canvasX >= small.board.bands[5].rect.x + 119)
    }
    assert.deepEqual(resize(0), { board: s.board, nodePatch: [] })
  }
})

test('重叠取原栏再取上层，手动锁轴和 Alt 保留有效归属，失效轴释放', () => {
  const { board } = scene()
  const bands = [...board.bands, { ...board.bands[5], id: 'over' }]
  const pt = { x: 180, y: 110 }
  assert.deepEqual(hitBands(bands, pt), { rowId: 'over', colId: 'c0' })
  assert.deepEqual(hitBands(bands, pt, board.members['00']), { rowId: 'r0', colId: 'c0' })
  assert.deepEqual(hitBands(bands, pt, { ...board.members['11'], manualAxes: ['col'] }), {
    rowId: 'over',
    colId: 'c1'
  })
  assert.deepEqual(hitBands(bands, pt, { rowId: 'r2', colId: 'gone', altKey: true }), {
    rowId: 'r2',
    colId: null
  })
})

test('新建只接收空轴，手动指定与删除不动另一轴、区域或内容，样式不透传 CSS', () => {
  const s = scene()
  s.board.members['00'] = { rowId: null, colId: 'c0', areaId: 'area', manualAxes: [] }
  const b = addBand(s, 'row', s.board.bands[5].rect, 'new')
  assert.equal(b.members['00'].rowId, 'new')
  assert.equal(b.members['01'].rowId, 'r0')
  const edited = editBand(b, 'new', {
    title: '地点',
    subtitle: '城门',
    note: '黎明',
    axis: 'col',
    style: { font: 'url(any)', fill: 'var(--x)', color: '#abcdef', opacity: 999, cssText: 'position:fixed' }
  })
  const last = edited.bands.at(-1)
  assert.equal(last.note, '黎明')
  assert.equal(last.axis, 'row')
  assert.equal(last.style.color, '#abcdef')
  assert.ok(last.style.opacity <= 100 && !JSON.stringify(last.style).includes('url('))
  assert.equal(last.style.fill, bandStyle('row').fill)
  assert.ok(!('cssText' in last.style))
  const assigned = assignBandAxes(b, null, '00', { rowId: 'r2', colId: 'c1', manualAxes: ['row', 'col'] })
  assert.deepEqual(releaseBand(assigned, 'r2').members['00'], {
    rowId: null,
    colId: 'c1',
    areaId: 'area',
    manualAxes: ['col']
  })
  assert.equal(s.board.members['00'].rowId, null)
})

test('删除外层分栏也释放进入普通容器时暂存的该轴，不改其他层归属', () => {
  const { board } = scene()
  const saved = { ...board.members['11'], manualAxes: ['row', 'col'] }
  board.members.child = { rowId: 'inside', colId: null, areaId: null, manualAxes: ['row'], saved }
  const m = releaseBand(board, 'r1').members.child
  assert.equal(m.rowId, 'inside')
  assert.deepEqual(m.saved, { rowId: null, colId: 'c1', areaId: null, manualAxes: ['col'] })
  assert.equal(saved.rowId, 'r1')
})

test('改格跟随所在分栏的区域，保留作者独立打包的区域，拒绝跨层指定', () => {
  const { board } = scene()
  board.bands[0].areaId = 'part'
  board.bands[1].areaId = 'old'
  board.areas = [{ id: 'part' }, { id: 'old' }, { id: 'independent' }]
  board.members['11'].areaId = 'old'
  board.members['21'].areaId = 'independent'
  const form = { rowId: null, colId: 'c0', manualAxes: ['col'] }
  assert.equal(assignBandAxes(board, null, '11', form).members['11'].areaId, 'part')
  assert.equal(assignBandAxes(board, null, '21', form).members['21'].areaId, 'independent')
  assert.equal(assignBandAxes(board, '12', 'child', form), board)
})

test('单折独立读线，双折同格合并，实际分支和子节点可追溯，展开无残留', () => {
  const { board, cards, nodes } = scene()
  board.members['13'].colId = 'c1'
  const before = structuredClone({ board, cards, nodes })
  const project = (...f) => projectFoldedCells(board, null, cards, f, nodes)
  const row = project('r1')
  assert.equal(row.pins.length, 5)
  assert.equal(row.anchors.get('10').y, row.anchors.get('14').y)
  assert.equal(project('c0').anchors.get('00').x, project('c0').anchors.get('20').x)
  const both = project('r1', 'c1')
  assert.deepEqual(both, project('c1', 'r1'))
  assert.equal(both.pins.length, 6)
  assert.equal(both.anchors.get('11'), both.anchors.get('13'))
  const pin = both.pins.find((p) => p.id === both.anchors.get('11').id)
  assert.deepEqual(
    pin.members.map((n) => n.id),
    ['11', '13']
  )
  assert.deepEqual(
    pin.links.map((l) => [l.fromId, l.toId, l.kind]),
    [
      ['10', '11', '因果'],
      ['11', 'child', '伏笔'],
      ['11', '24', '关联']
    ]
  )
  assert.equal(pin.links[2].fromJunction, '岔路')
  assert.equal(row.pins.find((p) => p.members[0].id === '12').links[0].toId, 'child')
  assert.equal(project().hiddenIds.size, 0)
  assert.deepEqual({ board, cards, nodes }, before)
})

test('紧凑横栏、纵栏中的真实双向线留得下两端箭头，断开的事件不补线', () => {
  const { board, cards, nodes } = scene()
  board.bands[5].rect.w = 540
  board.bands[0].rect.h = 300
  const layout = { layer: cards.map((c) => c.n), visibleIds: new Set(cards.map((c) => c.id)), mini: { items: [] } }
  for (const n of nodes) n.rels = []
  for (const [id, toId, side] of [['r0', '01', 'right'], ['c0', '10', 'bottom']]) {
    const rel = { id: 'pair', toId, arrows: '<->', kind: '关联' }
    nodes[0].rels = [rel]
    const cells = projectFoldedCells(board, null, cards, [id], nodes)
    const s = composeScene(nodes, layout, null, { anchors: new Map() }, cells)
    const { groups } = projectRelations(flattenRelations(nodes), s.nodes, null, s)
    assert.equal(groups.length, 1)
    assert.equal(groups[0].relations[0].rel, rel)
    const a = s.proxies.get(groups[0].from).renderRect, b = s.proxies.get(groups[0].to).renderRect
    const { from, to } = sideBetween(a, b)
    assert.equal(from, side)
    const line = routeEdge(shapePorts(a)[from], from, shapePorts(b)[to], to)
    assert.ok(line.length > 14, '双向箭头各占约 7px，当前间距 ' + line.length)
  }
})

test('隐藏栏、外层栏、已丢失的成员不投影，独立横栏多张卡保留各自端点', () => {
  const { board, cards, nodes } = scene()
  for (const id of ['10', '11', '12', '13', '14']) board.members[id].colId = null
  board.members['10'].rowId = 'missing'
  const project = (scope, hidden) => projectFoldedCells(board, scope, cards, ['r1'], nodes, hidden)
  assert.equal(project(null, ['r1']).pins.length, 0)
  assert.equal(project('12').pins.length, 0)
  assert.equal(project(null).pins.length, 4)
  assert.ok(!project(null).hiddenIds.has('10'))
})

test('区域收起优先，另一轴仍折叠时不重复渲染区域里的卡片', () => {
  const { board, cards, nodes } = scene()
  board.bands[0].areaId = 'packed'
  board.members['10'].areaId = 'packed'
  cards[6].areaHidden = true
  const cells = projectFoldedCells(board, null, cards, ['r1', 'c0'], nodes, ['c0'])
  assert.deepEqual([...cells.hiddenIds], ['12', '13', '14'])
})

test('容器收起尺寸和打开尺寸独立，预览不写入临时让位，旧版布局禁止修改', () => {
  const s = scene(),
    card = s.cards[7]
  card.n.containerLayout = 'free'
  card.open = false
  // 可见左留白 30 放大到 45，原坐标 660 只加 15，不固化 10 的临时让位。
  card.x += 10
  const resize = () => previewBandTransform(s, { bandId: 'c2', dir: 'e', dx: 130 }).nodePatch[1]
  assert.deepEqual(resize(), { id: '12', canvasX: 675, collapsedW: 330 })
  card.open = true
  assert.deepEqual(resize(), { id: '12', canvasX: 675, w: 330, manualW: true, freeW: 330 })
  s.board.version = 2
  assert.deepEqual(previewBandTransform(s, { bandId: 'r1', dx: 10 }), { board: s.board, nodePatch: [] })
})

// 只在内存里编译并挂载真实 SFC，无浏览器、应用、文件输出或存储连接。
async function mountBands(props) {
  const file = new URL('../src/components/skins/latent/outline/OutlineBands.vue', import.meta.url)
  const { descriptor, errors } = parse(readFileSync(file, 'utf8'))
  assert.deepEqual(errors, [])
  for (const style of descriptor.styles) {
    const css = compileStyle({
      id: 'data-v-bands',
      source: style.content,
      scoped: style.scoped,
      filename: file.pathname
    })
    assert.deepEqual(css.errors, [])
  }
  const { content } = compileScript(descriptor, { id: 'bands', inlineTemplate: true })
  const js = content
    .replace(/from ['"]vue['"]/g, 'from ' + JSON.stringify(import.meta.resolve('vue')))
    .replace(
      /from ['"]\.\/outline-bands.js['"]/g,
      'from ' + JSON.stringify(new URL('outline-bands.js', file))
    )
  const component = (await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64')))
    .default
  const view = new EventTarget()
  const el = (tag) =>
    Object.assign(new EventTarget(), {
      tag,
      children: [],
      props: {},
      options: [],
      ownerDocument: { defaultView: view },
      setPointerCapture() {},
      showModal() {},
      close() {}
    })
  function insert(node, parent, before) {
    node.parent = parent
    parent.children.splice(before ? parent.children.indexOf(before) : parent.children.length, 0, node)
    if (node.tag === 'option') parent.options.push(node)
  }
  const renderer = createRenderer({
    insert,
    createElement: el,
    createText: el,
    createComment: el,
    patchProp(node, k, old, val) {
      node.props[k] = val
      if (k === 'value') node.value = val
    },
    setText(node, s) {
      node.text = s
    },
    setElementText(node, s) {
      node.text = s
    },
    remove(node) {
      node.parent.children.splice(node.parent.children.indexOf(node), 1)
    },
    parentNode: (n) => n.parent,
    nextSibling: (n) => n.parent.children[n.parent.children.indexOf(n) + 1],
    insertStaticContent(s, parent, before) {
      const node = el(s)
      insert(node, parent, before)
      return [node, node]
    }
  })
  const host = el('root'),
    events = []
  const app = renderer.createApp(component, {
    ...props,
    zoom: 2,
    point: (e) => ({ x: e.clientX / 2, y: e.clientY / 2 }),
    onPreview: (p) => events.push(['preview', p]),
    onCommit: (p) => events.push(['commit', p]),
    onCancel: () => events.push(['cancel']),
    onPickBand: (id) => events.push(['pick-band', id]),
    onAreaAction: (p) => events.push(['area-action', p])
  })
  const exposed = app.mount(host)
  function find(match, n = host) {
    if (match(n)) return n
    for (const child of n.children) {
      const found = find(match, child)
      if (found) return found
    }
  }
  return { find, events, view, exposed, unmount: () => app.unmount() }
}

test('操作层按世界坐标预览，Esc 取消后松手无提交，第二次拖动只提交一次', async () => {
  const ui = await mountBands(scene())
  const head = ui.find((n) => n.props['data-band-head'] === 'r1')
  const layer = ui.find((n) => n.props.onPointermove && n.props.onPointerup)
  const event = (x, y) => ({
    pointerId: 5,
    button: 0,
    clientX: x,
    clientY: y,
    currentTarget: head,
    preventDefault() {},
    stopPropagation() {}
  })
  const drag = () => {
    head.props.onPointerdown(event(10, 10))
    layer.props.onPointermove(event(210, -90))
  }
  drag()
  assert.deepEqual(ui.events[0][1].nodePatch[0], { id: '10', canvasX: 240, canvasY: 310 })
  ui.view.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
  layer.props.onPointerup(event(210, -90))
  assert.deepEqual(
    ui.events.map((e) => e[0]),
    ['preview', 'cancel']
  )
  drag()
  layer.props.onPointerup(event(210, -90))
  assert.equal(ui.events.filter((e) => e[0] === 'commit').length, 1)
  assert.deepEqual(ui.events.at(-1)[1], ui.events[0][1])
  drag()
  ui.view.dispatchEvent(new Event('blur'))
  assert.equal(ui.events.at(-1)[0], 'cancel')
  drag()
  layer.props.onLostpointercapture(event(210, -90))
  assert.equal(ui.events.at(-1)[0], 'cancel')
  drag()
  ui.unmount()
  assert.equal(ui.events.at(-1)[0], 'cancel')
})

test('多选或修饰键点栏头只切换选择，普通点击编辑，折叠箭头独立', async () => {
  for (const multi of [false, true]) {
    const ui = await mountBands({ ...scene(), multi, onFold: (id) => ui.events.push(['fold', id]) })
    const head = ui.find((n) => n.props['data-band-head'] === 'r1')
    const layer = ui.find((n) => n.props.onPointerup)
    const click = async (key) => {
      const e = { pointerId: 1, button: 0, currentTarget: head, clientX: 1, clientY: 1,
        [key]: true, preventDefault() {}, stopPropagation() {} }
      head.props.onPointerdown(e)
      layer.props.onPointerup(e)
      await nextTick()
    }
    for (const key of multi ? [''] : ['shiftKey', 'ctrlKey', 'metaKey']) {
      await click(key)
      assert.deepEqual(ui.events.pop(), ['pick-band', 'r1'])
      assert.ok(!ui.find((n) => n.tag === 'dialog'))
    }
    ui.find((n) => n.props.class === 'ob-toggle', head).props.onClick({ stopPropagation() {} })
    assert.deepEqual(ui.events, [['fold', 'r1']])
    let stopped = false
    layer.props.onKeydown({ key: 'g', ctrlKey: true, stopPropagation() { stopped = true } })
    assert.equal(stopped, !multi)
    if (!multi) {
      await click('')
      assert.ok(ui.find((n) => n.tag === 'dialog'))
    }
    ui.unmount()
  }
})

test('目标格按世界范围渲染，拖边时尺寸跟随指针并反馈可读下限', async () => {
  const ui = await mountBands({ ...scene(), dropZone: { x: 120, y: 80, w: 260, h: 240 } })
  const zone = ui.find((n) => n.props.class === 'ob-drop-zone')
  assert.deepEqual(zone?.props.style, { left: '120px', top: '80px', width: '260px', height: '240px' })
  const grip = ui.find((n) => n.props['data-dir'] === 'e' && n.parent.props['data-band-id'] === 'r0')
  const layer = ui.find((n) => n.props.onPointermove && n.props.onPointerup)
  const event = (x) => ({ pointerId: 3, button: 0, currentTarget: grip, clientX: x, clientY: 400,
    preventDefault() {}, stopPropagation() {} })
  grip.props.onPointerdown(event(2840))
  layer.props.onPointermove(event(3040))
  await nextTick()
  assert.ok(layer.props.class.includes('ob-sizing'))
  const readout = () => ui.find((n) => n.tag === 'output')
  assert.match(readout().text, /1520 × 240/)
  assert.equal(readout().props.style.left, '1520px')
  layer.props.onPointermove(event(900))
  await nextTick()
  assert.match(readout().text, /下限/)
  assert.equal(readout().props.style.left, '450px')
  layer.props.onPointerup(event(900))
  await nextTick()
  assert.ok(!layer.props.class.includes('ob-sizing'))
  assert.ok(!readout())
  assert.equal(ui.events.filter(([type]) => type === 'commit').length, 1)
  ui.unmount()
})

test('公开创建、管理与改格，隐藏栏不挂载，分栏容器操作发给画布', async () => {
  const s = scene()
  s.board.areas.push({ id: 'area', scopeId: null, title: '第一幕', parentAreaId: null })
  s.cards[6].x = 700 // 整栏曾经越过相邻栏，另一轴不应因手动改行被重新判定。
  const ui = await mountBands({ ...s, hiddenBands: ['r0'] })
  assert.ok(!ui.find((n) => n.props['data-band-head'] === 'r0'))
  ui.exposed.create('col', { x: 10, y: 20, w: 220, h: 700 })
  assert.equal(ui.events[0][1].board.bands.length, 9)
  ui.exposed.manage()
  await nextTick()
  ui.find((n) => n.props['data-area-action'] === 'locate').props.onClick()
  assert.deepEqual(ui.events.at(-1), ['area-action', { action: 'locate', id: 'area' }])
  ui.exposed.assign('11')
  await nextTick()
  const select = ui.find((n) => n.tag === 'select')
  select.options.find((o) => o.value === 'r0').selected = true
  select.dispatchEvent(new Event('change'))
  ui.find((n) => n.text?.trim() === '保存').props.onClick()
  assert.deepEqual(ui.events.at(-1)[1].board.members['11'], {
    rowId: 'r0',
    colId: 'c1',
    manualAxes: ['row'],
    areaId: null
  })
  ui.unmount()
})

test('只读时不能通过公开入口绕过禁写', async () => {
  const ui = await mountBands({ ...scene(), disabled: true })
  ui.exposed.create('row', { x: 10, y: 20, w: 220, h: 700 })
  ui.exposed.manage()
  ui.exposed.assign('00')
  await nextTick()
  assert.ok(!ui.find((n) => n.tag === 'dialog'))
  assert.deepEqual(ui.events, [])
  ui.unmount()
})
