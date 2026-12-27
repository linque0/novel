// 纯布局和手势边界，不访问用户作品。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  outlineToolbarLayout,
  resizedCamera,
  focusShortcut
} from '../src/components/skins/latent/outline/outline-layout.js'
import { outlineCapabilities } from '../src/components/skins/latent/outline/outline-rollout.js'
const layout = (width, focus = false, stage = 'reading') =>
  outlineToolbarLayout({ width, height: 760, focus, capabilities: outlineCapabilities(stage) })
test('单行布局按可用空间折叠，不显示未开放的分栏工具', () => {
  assert.equal(layout(1200).headHeight, 52)
  assert.equal(layout(480).headHeight, 48)
  assert.equal(layout(1200, true).headHeight, 0)
  assert.equal(layout(1200).visibleTools.includes('bands'), false)
  assert.deepEqual(layout(1200, false, 'bands').visibleTools, [
    'select',
    'multi',
    'event',
    'note',
    'cite',
    'textbox',
    'anchor',
    'volume',
    'container',
    'bands'
  ])
  for (const width of [320, 460, 660, 814, 1099, 1100, 1440]) {
    const s = layout(width, false, 'bands')
    assert.ok(s.bottomInset <= 76)
    for (const item of ['select', 'multi', 'event', 'container', 'bands'])
      assert.ok(s.visibleTools.includes(item))
    assert.equal(new Set([...s.visibleTools, ...s.overflowTools]).size, 10)
    assert.ok(s.dockWidth + s.zoomWidth + 20 <= width)
  }
})
test('切换专注后同一世界点仍在中心，恢复不改相机', () => {
  const base = { tx: 87, ty: -42, zoom: 0.63 },
    from = { w: 744, h: 585 },
    to = { w: 1342, h: 744 }
  const focused = resizedCamera(base, from, to)
  assert.equal(focused.tx - base.tx, 299)
  assert.deepEqual(resizedCamera(focused, to, from), base)
})
test('F 避让输入、组字、弹窗和系统快捷键', () => {
  const f = { key: 'f', target: {} }
  assert.ok(focusShortcut(f))
  for (const override of [
    { key: 'a' },
    { shiftKey: true },
    { ctrlKey: true },
    { altKey: true },
    { metaKey: true },
    { isComposing: true },
    { repeat: true },
    { defaultPrevented: true },
    { target: { isContentEditable: true } },
    { target: { closest: () => true } }
  ]) {
    assert.ok(!focusShortcut({ ...f, ...override }))
  }
})
