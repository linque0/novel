/* 幻流画布沿用纸面尺寸与事件形状，另验共用画布导出引擎。 */
import assert from 'node:assert/strict'
import { effSize, SHAPE_LABEL } from '../src/components/skins/latent/outline/canvas-model.js'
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

check('纸面卡片尺寸和四种事件形状匹配旧画布', () => {
  const event = {kind: 'event', shape: 'process'}
  assert.deepEqual(effSize(event, 'draft'), { w: 204, h: 141 })
  assert.deepEqual(SHAPE_LABEL, { process: '矩形', para: '平行四边形', diamond: '菱形', ellipse: '椭圆' })
  for (const shape of ['diamond', 'ellipse', 'para']) {
    assert.notDeepEqual(effSize({ ...event, shape }, 'draft'), effSize(event, 'draft'))
    assert.deepEqual(effSize({ ...event, shape, w: 300, h: 145 }, 'draft'), { w: 300, h: 145 })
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
