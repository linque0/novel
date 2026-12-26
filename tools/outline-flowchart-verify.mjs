/* 幻流大纲的旧容器兼容、分区投影、事件角色、导出与真实尺寸。 */
import assert from 'node:assert/strict'
import {
  SCOPE_METRICS,
  isFreeContainer,
  freeExpandedSize,
  freeContentBox,
  containerCardSize,
  buildLayerLayout,
  projectRelations,
} from '../src/components/skins/latent/outline/outline-scope.js'
import {
  wrapTextLines,
  buildOutlineExportSvg,
  buildSinglePagePdf
} from '../src/services/outline-export.js'

const results = []
const check = (name, fn) => {
  try {
    fn()
    results.push(true)
    console.log('PASS ' + name)
  } catch (err) {
    results.push(false)
    console.error('FAIL ' + name + ' —— ' + (err?.stack || err))
  }
}

const mk = (id, kind, extra = {}) => ({
  id,
  kind,
  parentId: null,
  canvasX: 0,
  canvasY: 0,
  shape: 'process',
  pin: false,
  sortOrder: 0,
  rels: [],
  ...extra
})

import { effSize, SHAPE_LABEL } from '../src/components/skins/latent/outline/canvas-model.js'
import { outlineLayout } from '../src/components/skins/latent/outline/outline-layout.js'

check('默认全幅，钉住侧栏占用宽度并保留画布最小空间', () => {
  assert.equal(outlineLayout({ width: 1440 }).canvas, 1440)
  assert.equal(outlineLayout({ width: 1440, leftOpen: true, rightOpen: true }).canvas, 844)
  assert.equal(outlineLayout({ width: 830, leftOpen: true, rightOpen: true }).canvas, 830)
})

check('七类尺寸与四种事件角色保持矩形端口', () => {
  for (const [kind, w, h] of [['event',176,104], ['note',164,94], ['cite',168,86], ['anchor',164,66],
    ['volume',184,80], ['textbox',200,68], ['container',236,82]]) {
    assert.deepEqual(effSize({ kind }, 'draft'), { w, h })
  }
  for (const shape of Object.keys(SHAPE_LABEL)) {
    const event = { kind:'event', shape }
    assert.deepEqual(effSize(event,'draft'), { w:176, h:104 })
    assert.deepEqual(effSize({ ...event, w:300, h:145 },'draft'), { w:300, h:145 })
  }
})

check('旧分区含 compact 按原始子卡显示', () => {
  const stdBox = mk('g0', 'container', { title: '标准容器' })
  const e0 = mk('ge0', 'event', { parentId: 'g0', title: '原尺寸事件', canvasX: 40, canvasY: 140 })
  assert.equal(isFreeContainer(stdBox), true)
  assert.deepEqual(containerCardSize([stdBox, e0], stdBox, new Set()), { w: SCOPE_METRICS.cardW, h: SCOPE_METRICS.collapsedH })
  assert.deepEqual(containerCardSize([stdBox, e0], stdBox, new Set(['g0'])), { w: SCOPE_METRICS.freeBoxDefaultW, h: SCOPE_METRICS.freeBoxDefaultH })
  const boxLayout = buildLayerLayout([stdBox, e0], null, new Set(['g0']))
  assert.equal(boxLayout.freeChildren.length, 1)
  assert.deepEqual(freeContentBox(stdBox, {x:100,y:200,w:760,h:480}), {x:100,y:234,w:760,h:446})

  const compactC = mk('g1', 'container', { title: '紧凑预览容器', containerLayout: 'compact', w: 1600, h: 400, manualW: true })
  const e1 = mk('ge1', 'event', { parentId: 'g1', title: '子事件1' })
  assert.ok(isFreeContainer(compactC))
  const layout = buildLayerLayout([compactC, e1], null, new Set(['g1']))
  assert.equal(layout.sizes.get('g1').w, 1600)
  assert.equal(layout.freeChildren[0].node, e1)
})

check('不同预设统一小尺寸折叠，展开保留存量大图尺寸', () => {
  const freeL = mk('f1', 'container', { containerLayout: 'free', w: 1500, h: 360, freeW: 1500, freeH: 360 })
  const freeT = mk('f2', 'container', { containerLayout: 'free', laneHeader: 'top', w: 5000, h: 120 })
  const freeSmall = mk('f3', 'container', { containerLayout: 'free', w: 100, h: 40 })
  assert.equal(isFreeContainer(freeL), true)
  assert.deepEqual(freeExpandedSize(freeSmall), {w:260,h:160})
  assert.deepEqual(containerCardSize([freeL], freeL, new Set(['f1'])), { w: 1500, h: 360 })
  assert.deepEqual(containerCardSize([freeT], freeT, new Set(['f2'])), { w: 5000, h: 160 })
  for (const lane of [freeL, freeT]) {
    assert.deepEqual(containerCardSize([lane],lane,new Set()), {w:236,h:82})
    assert.deepEqual(freeContentBox(lane,{x:100,y:200,w:1080,h:340}), {x:100,y:234,w:1080,h:306})
  }
})

check('展开态自由泳道收集 freeChildren 并天然支持跨泳道直连', () => {
  const lane1 = mk('l1', 'container', { containerLayout: 'free', title: '泳道A', w: 1500, h: 340, canvasX: 0, canvasY: 0 })
  const lane2 = mk('l2', 'container', { containerLayout: 'free', title: '泳道B', w: 1500, h: 340, canvasX: 0, canvasY: 400 })
  const n1 = mk('n1', 'event', { parentId: 'l1', title: '起点', canvasX: 120, canvasY: 80, shape: 'process', rels: [{ id: 'r1', toId: 'n2', kind: '因果', arrows: '->', label: '触发' }] })
  const n2 = mk('n2', 'event', { parentId: 'l2', title: '判定', canvasX: 520, canvasY: 480, shape: 'diamond' })
  const nodes = [lane1, lane2, n1, n2]
  const expanded = new Set(['l1', 'l2'])
  const layout = buildLayerLayout(nodes, null, expanded)
  assert.equal(layout.freeChildren.length, 2)
  assert.ok(layout.visibleIds.has('n1') && layout.visibleIds.has('n2'))

  const rels = projectRelations([{ owner: n1, rel: n1.rels[0] }], nodes, null, layout)
  assert.equal(rels.groups.length, 1)
  assert.equal(rels.groups[0].from, 'n1')
  assert.equal(rels.groups[0].to, 'n2')
  assert.equal(rels.groups[0].projected, false)

  // 折叠泳道 B 后，跨泳道连线自动投影回泳道 B 容器本身
  const collapsedLayout = buildLayerLayout(nodes, null, new Set(['l1']))
  const collapsedRels = projectRelations([{ owner: n1, rel: n1.rels[0] }], nodes, null, collapsedLayout)
  assert.equal(collapsedRels.groups.length, 1)
  assert.equal(collapsedRels.groups[0].from, 'n1')
  assert.equal(collapsedRels.groups[0].to, 'l2')
  assert.equal(collapsedRels.groups[0].projected, true)
  assert.equal(collapsedRels.groups[0].projectedTo, true)
})

check('幻流导出使用矩形角色卡、分区标题和深浅色', () => {
  for (const dark of [true, false]) {
    const { svg } = buildOutlineExportSvg({
      nodes: [
        { kind:'container', title:'旧容器', containerLayout:'compact', expanded:true, rect:{x:0,y:0,w:540,h:280} },
        { kind:'event', title:'转机 & 答案', shape:'diamond', summary:'选择', rect:{x:50,y:50,w:176,h:104} }
      ], theme: {dark,skin:'latent'}
    })
    assert.match(svg,/转折/)
    assert.match(svg,/转机 &amp; 答案/)
    assert.match(svg,/M0 34H540/)
    assert.ok(svg.includes(dark ? '#e2b670' : '#a66d1f'))
    assert.ok(!svg.includes('<polygon'))
  }
})

check('SVG 导出引擎生成自包含矢量图（含中文折行、菱形、泳道与 XML 转义）', () => {
  const lines = wrapTextLines('主角在雨夜潜入灯塔并发现隐藏密室 & 机关线索', 140, 12, 3)
  assert.ok(lines.length >= 2 && lines.length <= 3)

  const { svg, bounds } = buildOutlineExportSvg({
    title: '测试流程图 <A&B>',
    nodes: [
      { id: 'l1', kind: 'container', containerLayout: 'free', laneHeader: 'left', expanded: true, title: '主角泳道', color: '#6e8c79', rect: { x: 0, y: 0, w: 1200, h: 320 } },
      { id: 'l2', kind: 'container', containerLayout: 'free', laneHeader: 'left', expanded: false, title: '收起泳道', color: '#a08455', rect: { x: 0, y: 332, w: 1200, h: 54 } },
      { id: 'n1', kind: 'event', shape: 'diamond', title: '关键抉择 & 分岔', summary: '是否开启密室？', status: 'writing', rect: { x: 160, y: 60, w: 220, h: 160 } },
      { id: 'n2', kind: 'note', shape: 'process', title: '线索便签', summary: '记录灯塔守卫换班时间', rect: { x: 520, y: 80, w: 190, h: 120 } }
    ],
    edges: [
      { d: 'M 380 140 L 520 140', color: '#a2d8cd', width: 2, dashed: '5 4', a: { x: 380, y: 140 }, b: { x: 520, y: 140 }, mid: { x: 450, y: 140 }, label: '引发' }
    ],
    decor: { heads: ['520,140 510,135 510,145'], fills: ['#a2d8cd'] },
    junctions: [{ x: 450, y: 140, label: '选择点', color: '#a2d8cd', branchCount: 1 }],
    theme: { dark: true }
  })
  assert.ok(svg.startsWith('<?xml version="1.0"'))
  assert.ok(svg.includes('data-lane-free="1"'))
  assert.ok(svg.includes('data-lane-collapsed="1"'))
  assert.ok(svg.includes('<polygon points="'))
  assert.ok(svg.includes('关键抉择 &amp; 分岔'))
  assert.ok(svg.includes('stroke-dasharray="5 4"'))
  assert.ok(svg.includes('◆ 选择点'))
  assert.equal(bounds.w, 1200 + 96)
  assert.equal(bounds.h, 386 + 96)
})

check('零依赖单页 PDF 封装器生成合法 PDF 1.4 字节流与 xref 表', () => {
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9])
  const pdf = buildSinglePagePdf({ jpegBytes: fakeJpeg, pixelWidth: 1600, pixelHeight: 900 })
  const text = new TextDecoder('latin1').decode(pdf)
  assert.ok(text.startsWith('%PDF-1.4\n'))
  assert.ok(text.includes('/Subtype /Image /Width 1600 /Height 900'))
  assert.ok(text.includes('/Filter /DCTDecode /Length 12'))
  assert.ok(text.includes('xref\n0 6\n'))
  assert.ok(text.endsWith('%%EOF\n'))
})

const passed = results.filter(Boolean).length
console.log(`==== ${passed}/${results.length} 通过 ====`)
if (passed !== results.length) process.exit(1)
