// 在内存里逐帧测量虚拟列表，模拟未挂载行的估高和可见行的真实高度差。
import assert from 'node:assert/strict'
import { createRenderer, nextTick, shallowRef } from 'vue'
import { useLoreRowWindow } from '../src/composables/useLoreRowWindow.js'

const frames = new Map()
let nextId = 0
let time = 0
let measure
let reducedMotion = false
globalThis.requestAnimationFrame = fn => {
  frames.set(++nextId, fn)
  return nextId
}
globalThis.cancelAnimationFrame = id => frames.delete(id)
globalThis.matchMedia = () => ({ matches: reducedMotion })
globalThis.ResizeObserver = class {
  constructor(callback) { measure = callback }
  observe() {}
  unobserve() {}
  disconnect() {}
}

const rows = shallowRef(Array.from({ length: 1000 }, (_, i) => ({ node: { key: 'm:' + i }, depth: i % 7 })))
const heights = rows.value.map((_, i) => 31 + i % 9 * 13)
const mounted = new Map()
let contentHeight = 0
const editor = {
  clientHeight: 371, clientWidth: 760, clientTop: 0, scrollTop: 0, dataset: {},
  getBoundingClientRect: () => ({ top: 0 }),
  // 取整后的滚动范围略大于实际可达范围。
  get scrollHeight() { return Math.round(contentHeight) + 1 },
  scrollTo({ top }) {
    this.scrollTop = Math.max(0, Math.min(Math.round(top * 1.25) / 1.25, contentHeight - this.clientHeight))
  }
}
const surface = { getBoundingClientRect: () => ({ top: -editor.scrollTop }) }
let rowWindow
const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {} })
const app = renderer.createApp({
  setup() {
    rowWindow = useLoreRowWindow(shallowRef(editor), shallowRef(surface), rows, shallowRef([]))
    return () => null
  }
})

async function renderRows() {
  await nextTick()
  const active = new Set()
  const changes = []
  contentHeight = 0
  for (const entry of rowWindow.entries.value) {
    if (!entry.node) {
      contentHeight += entry.height
      continue
    }
    const key = entry.node.key
    active.add(key)
    if (!mounted.has(key)) {
      const slot = {
        dataset: { loreWindowKey: key },
        getBoundingClientRect: () => ({ top: slot.top - editor.scrollTop, height: slot.offsetHeight })
      }
      slot.firstElementChild = {
        key, isConnected: true,
        getBoundingClientRect: () => ({ top: slot.top - editor.scrollTop })
      }
      mounted.set(key, slot)
      rowWindow.bind(key, slot)
    }
    const slot = mounted.get(key)
    slot.top = contentHeight
    const height = heights[Number(key.slice(2))]
    if (height !== slot.offsetHeight) {
      slot.offsetHeight = height
      changes.push({ target: slot })
    }
    contentHeight += height
  }
  for (const key of mounted.keys()) {
    if (active.has(key)) continue
    mounted.delete(key)
    rowWindow.bind(key, null)
  }
  assert.ok(mounted.size < 60, '定位时仍只挂载视口、预渲染区和固定行')
  if (changes.length) measure(changes)
  await nextTick()
}

async function tick() {
  await renderRows()
  const callbacks = [...frames.values()]
  frames.clear()
  time += 16
  for (const fn of callbacks) fn(time)
  await renderRows()
}

async function navigate(index) {
  const key = 'm:' + index
  const result = rowWindow.scrollToRow(key)
  for (let i = 0; i < 70 && frames.size; i++) await tick()
  assert.equal(frames.size, 0, '到达边界后应停止校准')
  assert.equal(rowWindow.isScrolling(), false)
  assert.equal((await result).key, key)
  const desired = mounted.get(key).top - editor.clientHeight * .35
  const expected = Math.max(0, Math.min(contentHeight - editor.clientHeight, desired))
  assert.ok(Math.abs(editor.scrollTop - expected) <= 1, '定位到 ' + key)
}

app.mount({})
try {
  await renderRows()
  assert.ok(rowWindow.windowed.value)
  for (const index of [941, 26, 999, 0]) await navigate(index)

  const earlier = rowWindow.scrollToRow('m:809')
  await tick()
  await tick()
  await navigate(491)
  assert.equal(await earlier, null)
  heights[490] += 700
  for (let i = 0; i < 6; i++) await tick()
  assert.ok(Math.abs(mounted.get('m:491').top - editor.scrollTop - editor.clientHeight * .35) <= 1)

  const saved = rowWindow.captureScroll()
  const anchor = saved.anchor.key
  const previousTop = mounted.get(anchor).top - editor.scrollTop
  const toTop = rowWindow.scrollToTop()
  await tick()
  await tick()
  assert.ok(editor.scrollTop > 0 && editor.scrollTop < saved.scroll, '平滑回顶')
  for (let i = 0; i < 70 && frames.size; i++) await tick()
  assert.equal(await toTop, editor)
  assert.equal(editor.scrollTop, 0)
  assert.equal(rowWindow.captureScroll().anchor, null)
  heights[0] += 370
  await tick()
  rowWindow.restoreScroll(saved)
  for (let i = 0; i < 5; i++) await tick()
  assert.ok(Math.abs(mounted.get(anchor).top - editor.scrollTop - previousTop) <= 1, '历史定位保留首行及行内偏移')

  await navigate(491)
  rowWindow.cancelScroll()
  editor.scrollTop = mounted.get('m:490').top + 490
  rowWindow.updateScroll()
  const insideTallRow = rowWindow.captureScroll()
  assert.equal(insideTallRow.anchor.key, 'm:490')
  await navigate(0)
  rowWindow.cancelScroll()
  editor.clientWidth -= 80
  measure([{ target: editor }])
  await tick()
  rowWindow.restoreScroll(insideTallRow)
  for (let i = 0; i < 10; i++) await tick()
  assert.equal(rowWindow.captureScroll().anchor?.key, 'm:490', '宽度变化使旧行高失效，仍应回到同一长条目')
  assert.ok(Math.abs(mounted.get('m:490').top - editor.scrollTop + 490) <= 1)

  const interrupted = rowWindow.scrollToTop()
  await tick()
  await navigate(890)
  assert.equal(await interrupted, null, '新定位能中断回顶')

  const cancelled = rowWindow.scrollToRow('m:876')
  await tick()
  rowWindow.cancelScroll()
  assert.equal(await cancelled, null)
  assert.equal(frames.size, 0)
  reducedMotion = true
  await navigate(896)
  const instant = rowWindow.scrollToTop()
  await tick()
  assert.equal(editor.scrollTop, 0)
  await tick()
  await tick()
  assert.equal(await instant, editor)
} finally {
  app.unmount()
}
assert.equal(frames.size, 0)
console.log('千行虚拟定位、平滑回顶、历史位置恢复、首尾边界、连续改选、行高修正和中断通过')
