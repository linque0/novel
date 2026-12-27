import assert from 'node:assert/strict'
import test from 'node:test'
import {
  arrangeWritingPanels, normalizeWritingLayout, placeWritingRect,
  preferredWritingWidth, resizeWritingPanel, writingPanelPatch, writingPanelPriority, writingSpace
} from '../src/components/writing-layout/layout.mjs'
import {
  CJK_FONTS, LATIN_FONTS, checkEditorFonts, editorTypography
} from '../src/components/skins/latent/settings/settings-prefs.js'

const both = Object.freeze({ directory: true, notes: true })
const short = { w: 820 - 24, h: 585 - 12, fontSize: 18 }
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.001, a + ' ≠ ' + b)

function checkSpace(size, panels, minimum) {
  const paper = writingSpace(size, panels)
  near(paper.left + paper.width + paper.right, size.w)
  assert.ok(paper.width >= minimum - 0.001)
  const rects = Object.values(panels)
  for (const r of rects) {
    assert.ok(r.w > 0 && r.h > 0 && r.x >= 0 && r.y >= 0)
    assert.ok(r.x + r.w <= size.w + 0.001 && r.y + r.h <= size.h + 0.001)
    assert.ok(r.x + r.w + 9.99 <= paper.left || r.x >= paper.left + paper.width + 9.99 ||
      r.y + r.h + 9.99 <= paper.top, '浮栏或拖动把手进入了正文列')
  }
  const [a, b] = rects
  if (b) assert.ok(a.x + a.w + 9.99 <= b.x || b.x + b.w + 9.99 <= a.x ||
    a.y + a.h + 9.99 <= b.y || b.y + b.h + 9.99 <= a.y, '浮栏相交')
  return paper
}

test('820 × 585、18px 时先留出正文列，点任一胶囊都能展开', () => {
  const collapsed = arrangeWritingPanels(short, {}, both)
  assert.deepEqual([collapsed.directory.open, collapsed.notes.open], [false, false])
  const paper = checkSpace(short, collapsed, 620)
  assert.equal(paper.width, 712)
  for (const key of Object.keys(both)) {
    const opened = arrangeWritingPanels(short, {}, both, key)
    assert.ok(opened[key].open && !opened[key].drawer)
    checkSpace(short, opened, 344)
  }
})

test('820px 窗口中可手动拉宽两侧浮栏，保存后保持指定宽度和正文底线', () => {
  for (const key of Object.keys(both)) {
    const other = key === 'directory' ? 'notes' : 'directory'
    const opened = arrangeWritingPanels(short, {}, both, key)
    const before = opened[key]
    const reserve = Math.min(writingSpace(short, opened).width, preferredWritingWidth(short, {}, 'x'))
    assert.equal(reserve, 344)
    assert.equal(preferredWritingWidth(short, {}, 'move'), 620)
    const direction = key === 'directory' ? 1 : -1
    const after = resizeWritingPanel(before, opened[other], short, 'w', 60 * direction, reserve)
    assert.equal(after.w, before.w + 60)
    const pref = { [key]: writingPanelPatch(before, after, short, 'x') }
    const saved = arrangeWritingPanels(short, pref, both, key)
    assert.equal(saved[key].w, after.w)
    checkSpace(short, saved, 344)
    const max = resizeWritingPanel(after, saved[other], short, 'w', 800 * direction, reserve)
    checkSpace(short, { ...saved, [key]: max }, 344)
  }
})

test('窄窗顶部抽屉与正文分区，未选章和零尺寸时不生成虚假面板', () => {
  const size = { w: 354, h: 560 }
  for (const key of Object.keys(both)) {
    const drawer = arrangeWritingPanels(size, {}, both, key)
    assert.ok(drawer[key].drawer)
    const paper = checkSpace(size, drawer, size.w)
    assert.ok(paper.top > 0 && paper.top < size.h / 2)
  }
  const single = arrangeWritingPanels(short, {}, { directory: true, notes: null })
  assert.deepEqual(Object.keys(single), ['directory'])
  assert.deepEqual(arrangeWritingPanels({ w: 0, h: 0 }, {}, both), {})
})

test('手动位置、宽高与开合偏好在旁查占宽、缩窗和放大后保留', () => {
  const input = {
    paper: { w: 690, h: 452 }, directory: { x: 0.07, y: 0.4, w: 251, h: 360 },
    notes: { x: 0.95, y: 0.2, w: 280, h: 315 }, notesCapsule: { x: 0.97, y: 0.7 }
  }
  const saved = normalizeWritingLayout(input)
  const size = { w: 1576, h: 745 }
  const initial = arrangeWritingPanels(size, saved, both)
  assert.ok(initial.directory.open && initial.notes.open)
  near(initial.directory.x, (size.w - 251) * 0.07)
  near(initial.notes.y, (size.h - 315) * 0.2)
  checkSpace(size, initial, 714)
  const reference = { ...size, w: size.w - 460 - 20 }
  const beside = arrangeWritingPanels(reference, saved, both)
  assert.ok(beside.directory.open && !beside.notes.open)
  checkSpace(reference, beside, 714)
  const narrow = arrangeWritingPanels(short, saved, both)
  assert.ok(!narrow.directory.open && !narrow.notes.open)
  assert.deepEqual(arrangeWritingPanels(size, saved, both), initial)
  const folded = arrangeWritingPanels(size, saved, { directory: true, notes: false })
  assert.equal(folded.notes.open, false)
  near(folded.notes.x, (size.w - folded.notes.w) * 0.97)
  assert.deepEqual(saved, input)
})

test('显式展开的栏在缩窗时让位并恢复，单轴调节不回写被挤压的另一轴', () => {
  const request = { key: 'notes', ...short }
  const before = arrangeWritingPanels(short, {}, both, writingPanelPriority(short, request))
  const small = { w: 340, h: 400 }
  const temporary = arrangeWritingPanels(small, {}, both, writingPanelPriority(small, request))
  assert.ok(before.notes.open && !temporary.notes.open)
  assert.deepEqual(arrangeWritingPanels(short, {}, both, writingPanelPriority(short, request)), before)
  const rect = { x: 0, y: 0, w: 200, h: 200 }
  assert.equal(writingPanelPatch(rect, rect, short, 'move'), null)
  assert.deepEqual(writingPanelPatch(rect, { ...rect, y: 8 }, short, 'move'), { y: 8 / (short.h - 200) })
  assert.deepEqual(writingPanelPatch(rect, { ...rect, x: 32 }, short, 'move'), { x: 32 / (short.w - 200) })
  assert.deepEqual(writingPanelPatch(rect, { ...rect, w: 232 }, short, 'x'), { x: 0, w: 232 })
  assert.deepEqual(writingPanelPatch(rect, { ...rect, h: short.h }, short, 'y'), { h: short.h })
})

test('同侧上下叠放不被重置，旧版小数宽度在临界点也能避开正文', () => {
  const size = { w: 1360, h: 720 }
  const saved = { directory: { x: 0, y: 0, h: 270 }, notes: { x: 0, y: 1, h: 370 } }
  const stacked = arrangeWritingPanels(size, saved, both)
  assert.equal(stacked.directory.x, stacked.notes.x)
  checkSpace(size, stacked, 1000)
  const old = { notes: { w: 242.97934306924202, x: 0.64 }, directoryCapsule: { x: 0.637 } }
  const edge = { w: 789, h: 205, fontSize: 18 }
  checkSpace(edge, arrangeWritingPanels(edge, old, both, 'notes'), 494)
})

test('移动、方向键微调、极限拉伸和多字号下始终留出连续正文区域', () => {
  for (const w of [316, 480, 481, 565, 596, 796, 852, 990, 1020, 1276, 1660]) {
    for (const fontSize of [13, 18, 24]) for (const x of [0, 0.27, 0.5, 0.94, 1]) {
      const size = { w, h: 685, fontSize }
      const saved = {
        directory: { x, y: 0.33, w: 254, h: 240 }, notes: { x: 1 - x, y: 0.8, w: 340, h: 310 },
        directoryCapsule: { x: 1 - x }, notesCapsule: { x }
      }
      const reserve = Math.min(w - (w <= 480 ? 64 : 84), preferredWritingWidth(size, saved))
      const panels = arrangeWritingPanels(size, saved, both)
      checkSpace(size, panels, reserve)
      for (const rect of Object.values(panels)) {
        const other = rect === panels.directory ? panels.notes : panels.directory
        for (const delta of [-2000, -8, 32, 2000]) {
          const next = placeWritingRect({ ...rect, x: rect.x + delta, y: rect.y - delta }, other, size, reserve)
          assert.ok(next)
          checkSpace(size, [next, other], reserve)
          if (!rect.open) continue
          for (const axis of ['w', 'h']) checkSpace(size, [resizeWritingPanel(rect, other, size, axis, delta, reserve), other], reserve)
        }
      }
    }
  }
})

test('预览与正文共用中西文字体、字号和坏偏好回退，界面倍率不改变正文', () => {
  for (const editorFont of Object.keys(CJK_FONTS)) for (const editorLatin of Object.keys(LATIN_FONTS)) {
    const { style } = editorTypography({ editorFont, editorLatin, fontSize: 18, uiFontScale: 140 })
    assert.equal(style['--editor-fs'], '18px')
    assert.equal(style['--editor-font'], [LATIN_FONTS[editorLatin].stack, CJK_FONTS[editorFont].stack].filter(Boolean).join(', '))
  }
  const fallback = editorTypography({ editorFont: 'constructor', editorLatin: 'invalid', fontSize: NaN })
  assert.deepEqual(fallback.style, { '--editor-font': CJK_FONTS.song.stack, '--editor-fs': '17px' })
})

test('内置字体按实际字号探测，区分系统字体、缺失和载入异常', async () => {
  const selection = editorTypography({ editorFont: 'kai', editorLatin: 'playfair', fontSize: 18 })
  const requested = []
  assert.equal(await checkEditorFonts(selection, (font, sample) => { requested.push([font, sample]); return [{}] }), true)
  assert.deepEqual(requested.map(([font]) => font), ['18px "LXGW WenKai"', '18px "Playfair Display Latin"'])
  assert.match(requested[0][1], /“.*”/)
  assert.match(requested[1][1], /3\./)
  assert.equal(await checkEditorFonts(selection, () => []), false)
  await assert.rejects(checkEditorFonts(selection, async () => { throw Error('unavailable') }), /unavailable/)
  assert.equal(await checkEditorFonts(editorTypography({ editorFont: 'hei' }), () => assert.fail()), true)
})
