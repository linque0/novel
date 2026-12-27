import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { loreRowAtOffset, loreViewportIndices } from '../services/lore-core.js'

function scrollDuration(screens) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return 0
  if (screens <= 1) return 150
  if (screens <= 3) return 250
  return screens <= 10 ? 380 : 500
}

export function useLoreRowWindow(editor, surface, rows, pinnedKeys) {
  const sizes = shallowRef(new Map())
  const elements = new Map()
  const top = ref(0)
  const height = ref(600)
  const expanded = ref(false)
  const dragActive = ref(false)
  const dragPinnedKey = ref(null)
  const destinationKey = ref(null)
  let navigation = null
  const hiddenBranch = ref(null) // { start, end } indices in rows.value to collapse visually during drag
  let origin = 0
  let width = 0
  let observer
  let mountSync = null

  const activeRows = computed(() => {
    const all = rows.value
    const hide = hiddenBranch.value
    if (!hide || hide.start >= hide.end) return all
    return all.slice(0, hide.start).concat(all.slice(hide.end))
  })

  const windowed = computed(() => activeRows.value.length > 80 && !expanded.value)

  const layout = computed(() => {
    const list = activeRows.value
    const offsets = [0]
    const keys = []
    const indices = new Map()
    const sizeMap = sizes.value
    for (let index = 0; index < list.length; index++) {
      const row = list[index]
      const key = row.node.key
      const estimate = row.depth === 0 ? 54 : 39
      keys.push(key)
      indices.set(key, index)
      offsets.push(offsets[index] + (sizeMap.get(key) ?? estimate))
    }
    return { offsets, keys, indices }
  })

  const entries = computed(() => {
    const all = activeRows.value
    if (!windowed.value) return all
    const { offsets, indices } = layout.value
    const pinned = pinnedKeys.value.map(key => indices.get(key) ?? -1)
    if (destinationKey.value) pinned.push(indices.get(destinationKey.value) ?? -1)
    if (dragPinnedKey.value) {
      const dragIdx = indices.get(dragPinnedKey.value)
      if (dragIdx != null) pinned.push(dragIdx)
    }
    const visible = loreViewportIndices(offsets, top.value, height.value, 320, pinned)
    const result = []
    let cursor = 0
    function gap(end, key) {
      if (end > cursor) result.push({ gapKey: key, height: offsets[end] - offsets[cursor] })
    }
    for (const index of visible) {
      const row = all[index]
      gap(index, 'before:' + row.node.key)
      result.push(row)
      cursor = index + 1
    }
    gap(all.length, 'end')
    return result
  })

  function updateScroll() {
    if (editor.value) top.value = Math.max(0, editor.value.scrollTop - origin)
  }
  function updateViewport() {
    const scroller = editor.value, content = surface.value
    if (!scroller?.clientHeight || !content) return
    const rect = scroller.getBoundingClientRect()
    origin = content.getBoundingClientRect().top - rect.top + scroller.scrollTop - scroller.clientTop
    height.value = scroller.clientHeight
    updateScroll()
  }

  // 各分支的缩进、折行和已测量行不同。用视口首行及行内偏移恢复阅读位置。
  function captureScroll() {
    const scroll = editor.value?.scrollTop || 0
    if (!windowed.value || scroll <= origin) return { scroll, anchor: null }
    const { offsets, keys } = layout.value
    const index = loreRowAtOffset(offsets, scroll - origin)
    const anchor = keys[index] ? { key: keys[index], offset: scroll - origin - offsets[index] } : null
    return { scroll, anchor }
  }
  function restoreScroll({ scroll = 0, anchor }) {
    const scroller = editor.value
    if (!scroller) return
    updateViewport()
    // 改宽后旧行高可能已失效。固定首行，等它实际挂载再应用行内偏移。
    if (anchor && windowed.value && layout.value.indices.has(anchor.key)) {
      return scrollToRow(anchor.key, anchor.offset)
    }
    scroller.scrollTop = scroll
    updateScroll()
  }

  function measure(changes) {
    const scroller = editor.value
    if (!scroller?.clientHeight) return
    const next = scroller.clientWidth === width ? new Map(sizes.value) : new Map()
    let changed = scroller.clientWidth !== width
    width = scroller.clientWidth
    if (changes.some(entry => entry.target === scroller)) updateViewport()
    for (const { target, borderBoxSize } of changes) {
      const key = target.dataset.loreWindowKey
      if (!key || elements.get(key) !== target) continue
      const size = borderBoxSize?.[0]?.blockSize || target.offsetHeight
      if (size && next.get(key) !== size) {
        next.set(key, size)
        changed = true
      }
    }
    if (!changed) return
    sizes.value = next
  }

  watch(layout, (next, previous) => {
    // 定位中由目标行独占滚动。到达后若图片或折叠改变行高，只在布局变化时校准。
    if (navigation) {
      if (!navigation.frame) navigation.frame = requestAnimationFrame(alignDestination)
      return
    }
    const scroller = editor.value
    if (!windowed.value || dragActive.value || !scroller?.clientHeight || top.value === 0) return
    const oldIndex = loreRowAtOffset(previous.offsets, top.value)
    const newIndex = next.indices.get(previous.keys[oldIndex])
    if (newIndex == null) return
    const shift = next.offsets[newIndex] - previous.offsets[oldIndex]
    if (!shift) return
    const scroll = scroller.scrollTop
    nextTick(() => {
      if (navigation || !windowed.value || dragActive.value || editor.value !== scroller || !scroller.clientHeight) return
      const clamped = Math.min(scroll, scroller.scrollHeight - scroller.clientHeight)
      if (Math.abs(scroller.scrollTop - clamped) > 1) return
      scroller.scrollTop = scroll + shift
      updateScroll()
    })
  })

  function bind(key, el) {
    const old = elements.get(key)
    if (old === el) return
    if (old) {
      observer?.unobserve(old)
      const oldRow = old.firstElementChild
      if (oldRow && dragActive.value) {
        oldRow.removeAttribute('data-chapter-sort-shifting')
        oldRow.removeAttribute('data-chapter-sort-source')
        oldRow.removeAttribute('data-chapter-sort-target')
        oldRow.style.removeProperty('--chapter-sort-shift')
      }
    }
    if (!el) elements.delete(key)
    else {
      elements.set(key, el)
      observer?.observe(el)
      if (mountSync && el.firstElementChild) mountSync(key, el.firstElementChild)
    }
  }

  function cancelScroll() {
    if (!navigation) return
    cancelAnimationFrame(navigation.frame)
    navigation.resolve?.(null)
    navigation = null
    destinationKey.value = null
  }

  function alignDestination(now) {
    const move = navigation
    if (!move) return
    move.frame = 0
    const scroller = editor.value
    const toTop = destinationKey.value === null
    const restoring = move.anchorOffset != null
    const row = toTop ? null : getMountedRowEl(destinationKey.value)
    if (!scroller?.clientHeight || (!toTop && !row?.isConnected) || dragActive.value) return cancelScroll()

    // 已选行可能早已挂载，但沿途行从估算高度换成实测高度时，它的坐标仍会移动。
    const height = scroller.clientHeight
    const current = scroller.scrollTop
    let end = 0
    if (row) {
      const rect = (restoring ? elements.get(destinationKey.value) : row).getBoundingClientRect()
      const offset = rect.top - scroller.getBoundingClientRect().top - scroller.clientTop
      const inset = restoring ? Math.min(move.anchorOffset, Math.max(0, rect.height - 1)) : -height * .35
      end = Math.max(0, Math.min(scroller.scrollHeight - height, current + offset + inset))
    }
    if (move.start == null) {
      move.start = now
      move.duration = restoring ? 0 : scrollDuration(Math.abs(end - current) / height)
    }
    const progress = move.duration ? Math.min(1, (now - move.start) / move.duration) : 1
    // 剩余路程按剩余时间减速，测量修正终点时不重启动画。
    const fraction = progress === 1 ? 1 : 1 - ((1 - progress) / (1 - move.progress)) ** 3
    move.progress = progress
    if (Math.abs(end - current) > 0.5 || (toTop && current !== 0)) {
      scroller.scrollTo({ top: current + (end - current) * fraction, behavior: 'instant' })
      updateScroll()
    }
    // 缩放后 scrollHeight 和 clientHeight 被分别取整，实际能滚到的末尾可能相差数个像素。
    // 连续两帧对准最新目标后滚动位置已不再变化，才完成定位。
    move.stable = progress === 1 && scroller.scrollTop === current ? move.stable + 1 : 0
    if (move.stable < 2) {
      move.frame = requestAnimationFrame(alignDestination)
    } else if (move.resolve) {
      move.resolve(row || scroller)
      move.resolve = null
      if (toTop || restoring) cancelScroll()
    }
  }

  function scrollToRow(key, anchorOffset = null) {
    cancelScroll()
    destinationKey.value = key
    return new Promise(resolve => {
      navigation = { resolve, anchorOffset, progress: 0, stable: 0, frame: requestAnimationFrame(alignDestination) }
    })
  }

  function reveal(key) {
    cancelScroll()
    const scroller = editor.value
    if (!windowed.value || !scroller || elements.has(key)) return
    const { offsets, indices } = layout.value
    const index = indices.get(key)
    if (index == null) return
    updateViewport()
    scroller.scrollTop = origin + offsets[index] - height.value / 3
    updateScroll()
  }

  function getMountedRowEl(key) {
    return elements.get(key)?.firstElementChild || null
  }

  function forEachMountedRow(fn) {
    for (const [key, slot] of elements) {
      const el = slot?.firstElementChild
      if (el) fn(key, el)
    }
  }

  function setMountSync(fn) {
    mountSync = fn || null
  }

  /**
   * 拖拽开始时保持虚拟滚动开启，仅固定源节点并在视觉上临时折叠源节点的展开子孙，
   * 避免将成百上千行全量渲染进 DOM，同时让父节点拖动与章节栏一样按单行高度优雅让位。
   */
  function beginVirtualDrag(sourceEl) {
    const sourceId = sourceEl?.dataset?.loreSortRow
    if (!sourceId) return null
    const all = rows.value
    const sourceKey = 'm:' + sourceId
    const origFrom = all.findIndex(r => r.node.key === sourceKey)
    if (origFrom < 0) return null
    const sourceDepth = all[origFrom].depth
    let origEnd = origFrom + 1
    while (origEnd < all.length && all[origEnd].depth > sourceDepth) origEnd++
    const descendantCount = origEnd - origFrom - 1
    dragActive.value = true
    dragPinnedKey.value = sourceKey
    hiddenBranch.value = descendantCount > 0 ? { start: origFrom + 1, end: origEnd } : null
    return {
      descendantCount,
      ready: nextTick(() => {
        updateViewport()
      }),
      release() {
        mountSync = null
        hiddenBranch.value = null
        dragPinnedKey.value = null
        dragActive.value = false
        nextTick(updateViewport)
      }
    }
  }

  /**
   * 纯数学 O(N) 生成全量虚拟行几何表（不遍历 DOM 调用 getBoundingClientRect），
   * 仅采样源行 1 次来校准缩进步长与基准偏移。
   */
  function snapshotVirtualRows(list, listTop, sourceEl) {
    updateViewport()
    const listRows = activeRows.value
    const { offsets, indices } = layout.value
    if (!listRows.length) return { rows: [] }

    const sourceKey = sourceEl?.dataset?.node || (sourceEl?.dataset?.loreSortRow ? 'm:' + sourceEl.dataset.loreSortRow : null)
    const fromIdx = sourceKey ? (indices.get(sourceKey) ?? 0) : 0
    const sourceRow = listRows[fromIdx]
    const sourceDepth = sourceRow ? sourceRow.depth : 0
    const sourceRect = sourceEl.getBoundingClientRect()
    // 叶子行仍保留折叠按钮的占位。取它的中心作为竖线轴，圆点另作落位基准。
    const style = getComputedStyle(sourceEl)
    const indentStep = parseFloat(style.getPropertyValue('--lore-indent-step')) || 22
    const indentLimit = parseInt(style.getPropertyValue('--lore-indent-limit'), 10) || Infinity
    const indent = Math.min(sourceDepth, indentLimit) * indentStep
    const fold = sourceEl.querySelector('.ob-fold-toggle').getBoundingClientRect()
    const bullet = sourceEl.querySelector('.ob-bullet').getBoundingClientRect()
    const baseGuideX = fold.left + fold.width / 2 - indent
    const baseBulletX = bullet.left + bullet.width / 2 - indent

    // 校准虚拟偏移基准（与源行真实视口位置对齐至亚像素）
    const actualSourceTop = sourceRect.top - listTop + list.scrollTop
    const baseTop = actualSourceTop - (offsets[fromIdx] ?? 0)

    const out = new Array(listRows.length)
    let maxParentDepth = 0
    for (let i = 0; i < listRows.length; i++) {
      const item = listRows[i]
      const key = item.node.key
      const depth = item.depth
      if (i !== fromIdx) maxParentDepth = Math.max(maxParentDepth, depth)
      const rowTop = baseTop + offsets[i]
      const rowHeight = offsets[i + 1] - offsets[i]
      out[i] = {
        id: item.node.id,
        key,
        depth,
        top: rowTop,
        bottom: rowTop + rowHeight,
        height: rowHeight,
        node: elements.get(key)?.firstElementChild || null,
        el: elements.get(key)?.firstElementChild || null,
        shift: 0,
        end: listRows.length
      }
    }
    const open = []
    for (let index = 0; index < out.length; index++) {
      const depth = out[index].depth
      while (open.length && out[open[open.length - 1]].depth >= depth) {
        out[open.pop()].end = index
      }
      open.push(index)
    }
    return { rows: out, meta: { indentStep, indentLimit, baseGuideX, baseBulletX, maxParentDepth } }
  }

  onMounted(() => {
    observer = new ResizeObserver(measure)
    if (editor.value) observer.observe(editor.value)
    for (const el of elements.values()) observer.observe(el)
    updateViewport()
  })
  onBeforeUnmount(() => {
    cancelScroll()
    observer?.disconnect()
  })

  return {
    entries,
    windowed,
    bind,
    reveal,
    scrollToRow,
    scrollToTop: () => scrollToRow(null),
    cancelScroll,
    isScrolling: () => Boolean(navigation?.resolve),
    captureScroll,
    restoreScroll,
    updateScroll,
    updateViewport,
    beginVirtualDrag,
    expandForDrag: beginVirtualDrag,
    snapshotVirtualRows,
    getMountedRowEl,
    forEachMountedRow,
    setMountSync
  }
}
