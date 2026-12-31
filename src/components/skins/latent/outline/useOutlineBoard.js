import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { emptyBoard } from '../../../../services/outline-board.js'
import { relationTransaction } from '../../../outline/canvas-relations.js'
import { planGroup } from '../../../../services/outline-grouping.js'
import { pickContainer } from './outline-selection.js'
import { bandDropZone, hitBands, visibleBandRect } from './outline-bands.js'
import { packArea, areaPath, projectAreas } from './outline-areas.js'
import {
  composeScene,
  drawRect,
  previewRows,
  boardMembership,
  revealParents,
  toLocalCard
} from './outline-scene.js'

const center = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 })
const contains = (r, p) => r && p.x >= r.x && p.y >= r.y && p.x <= r.x + r.w && p.y <= r.y + r.h
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const toggle = (ids, id) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id])
const isSameLayer = (n, scope) => (n.scopeId ?? null) === scope

// 先把临时变化套在工作区副本上。节点和分栏只有在同一次确认时才交给 Store。
export function useBoardData(work, reading, scopeId, layout, live, rectOf, preview, features) {
  const current = computed(() => {
    const board = work.olBoard
    if (!reading.value || board?.version !== 1 || board.workId !== work.work?.id)
      return emptyBoard(work.work?.id)
    return board
  })
  const board = computed(() => {
    const source = preview.value?.board ?? current.value
    if (!features || features.value.areas) return source
    if (!features.value.bands) return emptyBoard(source.workId)
    return { ...source, areas: [] }
  })
  const folded = computed(() =>
    Array.isArray(work.canvasPrefs.foldedBands) ? work.canvasPrefs.foldedBands : []
  )
  const closed = computed(() =>
    Array.isArray(work.canvasPrefs.closedAreas) ? work.canvasPrefs.closedAreas : []
  )
  const cards = computed(() =>
    layout.value.layer.flatMap((n) => {
      const rect = rectOf(n)
      return rect ? [{ ...rect, id: n.id, n, open: layout.value.mini.views.has(n.id) }] : []
    })
  )
  const areas = computed(() =>
    projectAreas(board.value, scopeId.value, cards.value, closed.value, folded.value, live.value)
  )
  const bands = computed(() =>
    board.value.bands.filter((b) => isSameLayer(b, scopeId.value) && !areas.value.hiddenBands.includes(b.id))
  )
  const cells = computed(() => areas.value.cells)
  const scene = computed(() =>
    composeScene(live.value, layout.value, scopeId.value, areas.value, cells.value)
  )
  const bounds = computed(() => [
    ...areas.value.bounds,
    ...cells.value.pins,
    ...bands.value.map((b) => visibleBandRect(b, folded.value.includes(b.id)))
  ])
  return { current, board, folded, closed, cards, areas, bands, cells, scene, bounds }
}

export function useBoardRows(work, preview) {
  return computed(() => previewRows(work.liveOlnodes(), preview.value?.nodePatch))
}

export function useOutlineBoard(ctx) {
  const {
    work,
    reading,
    scopeId,
    live,
    data,
    preview,
    activeMiniId,
    picked,
    viewMulti,
    canvasPt,
    pointerGesture
  } = ctx
  const { board, closed, folded, cards, areas, scene, current, bands } = data
  const { features } = ctx
  const areaRef = ref(null),
    bandRef = ref(null)
  const source = shallowRef(null)
  const dropZone = shallowRef(null)
  const tool = ref(''),
    box = shallowRef(null),
    draft = shallowRef(null),
    multiPick = shallowRef(null)
  const disabled = computed(
    () =>
      !reading.value ||
      !features.value.containers ||
      !work.work ||
      work.olBoardReadOnly ||
      work.aiApplying ||
      ctx.isBusy() ||
      (!features.value.areas && current.value.areas.length > 0) ||
      (!features.value.bands && current.value.bands.length > 0)
  )
  const warn = (msg) => window.$msg?.warning(msg)
  // 只保留显式选中的栏和区域。点选卡由 picked 管理，随栏成员随时按当前归属重算。
  const pick = computed(() => {
    if (draft.value) return draft.value
    if (!viewMulti.value || !multiPick.value) return null
    const { bandIds, areaIds, rect } = multiPick.value
    const nodeIds = [...picked].filter((id) => !scene.value.hidden.has(id))
    const selection = pickContainer(null, { ...layer(null), bandIds, areaIds, nodeIds }, current.value)
    return selection?.kind === 'area' ? { ...selection, rect } : null
  })
  const hints = computed(() => {
    if (!tool.value) return ''
    const band = tool.value !== 'container'
    const name = band ? (tool.value === 'row' ? '横栏' : '纵栏') : '容器'
    if (source.value && !box.value) return '拖出容器，松手后连接原来的分支'
    if (!box.value) return band ? '拖出' + name + '范围' : '拖出容器 · 框住卡片收纳，连同栏头一起框可打包'
    const p = draft.value
    const rect = p?.rect || box.value
    const size = Math.round(rect.w) + ' × ' + Math.round(rect.h)
    const desc = band
      ? name
      : p?.kind === 'area'
        ? '打包 · ' +
          [
            p.areaIds.length && p.areaIds.length + ' 个区域',
            p.bandIds.length && p.bandIds.length + ' 条分栏',
            p.nodeIds.length && p.nodeIds.length + ' 个模块'
          ]
            .filter(Boolean)
            .join(' · ')
        : p?.nodeIds.length
          ? '收纳 ' + p.nodeIds.length + ' 个模块'
          : '空容器'
    return (!band && (rect.w < 96 || rect.h < 54) ? '请拖至至少 96 × 54' : desc) + '　' + size
  })
  function setFolds(patch) {
    if (!work.work) return
    Object.assign(work.canvasPrefs, patch)
    work.saveCanvasPrefs()
  }
  function reveal(id) {
    if (!reading.value) return
    const visible = revealParents(current.value, id, { closed: closed.value, folded: folded.value })
    if (visible.folded.length !== folded.value.length || visible.closed.length !== closed.value.length)
      setFolds({ closedAreas: visible.closed, foldedBands: visible.folded })
  }
  function foldBand(id) {
    setFolds({ foldedBands: toggle(folded.value, id) })
  }
  function foldArea(id) {
    const parents = areaPath(current.value, id).filter((a) => a !== id)
    setFolds({ closedAreas: toggle(closed.value, id).filter((a) => !parents.includes(a)) })
  }
  function areaAction({ action, id }) {
    if (action === 'unpack') return areaRef.value?.unpack(id)
    if (action === 'toggle') return foldArea(id)
    const parents = areaPath(current.value, id).filter((a) => a !== id)
    if (parents.some((a) => closed.value.includes(a)))
      setFolds({ closedAreas: closed.value.filter((a) => !parents.includes(a)) })
    nextTick(() => {
      const g = areas.value.areas.find((a) => a.id === id)
      if (!g) return
      ctx.locate(g.card || g.titleRect)
      if (action === 'rename') areaRef.value?.rename(id)
    })
  }
  function clear() {
    source.value = null
    tool.value = ''
    box.value = null
    draft.value = null
    multiPick.value = null
    dropZone.value = null
  }
  function begin(kind, from = null) {
    const cancel = tool.value === kind
    clear()
    if (cancel || (kind !== 'container' && !features.value.bands)) return
    if (disabled.value) return warn('当前大纲布局不可编辑')
    ctx.resetSelection()
    source.value = from
    tool.value = kind
    if (kind !== 'container') activeMiniId.value = null
  }
  function previewChange(intent) {
    if (!disabled.value && intent?.board?.workId === work.work?.id) preview.value = intent
  }
  function commit(intent) {
    preview.value = null
    if (disabled.value || !intent || !intent.board || intent.board.workId !== work.work?.id) return false
    if (
      (!features.value.areas && intent.board.areas.length) ||
      (!features.value.bands && intent.board.bands.length)
    )
      return false
    const ok = work.olnodeApplyBoard(intent.board, intent.nodePatch || [], { recordUndo: !intent.fresh })
    if (!ok) warn('布局已变化或当前不可编辑，请重新选择')
    return ok
  }
  const available = computed(() =>
    bands.value.map((b) => (folded.value.includes(b.id) ? { ...b, off: true } : b))
  )
  function dropHit(n, rect, skip) {
    if (skip || !n || !rect || !reading.value || !bands.value.length || (n.parentId || null) !== scopeId.value)
      return null
    return hitBands(available.value, center(rect), current.value.members[n.id])
  }
  function previewDrop(n, rect, skip = false) {
    const hit = dropHit(n, rect, skip || disabled.value)
    dropZone.value = hit ? bandDropZone(available.value, center(rect), hit) : null
  }
  function membership(n, rect, altKey = false) {
    const hit = dropHit(n, rect, altKey)
    return hit ? boardMembership(current.value, n.id, hit) : current.value
  }
  // 拖入已平移或缩放的自由容器时，落点中心转换到局部坐标。只提交一次父级与位置变化。
  function dropInside(n, host, rect) {
    if (disabled.value || !host || !n || !rect || (n.parentId || null) !== scopeId.value || host.id === n.id)
      return false
    const prev = current.value
    const members = { ...prev.members }
    const saved = members[n.id]
    if (saved) members[n.id] = { rowId: null, colId: null, areaId: null, manualAxes: [], saved }
    const siblings = live.value.filter((item) => item.parentId === host.id)
    const sortOrder = siblings.reduce((v, item) => Math.max(v, item.sortOrder || 0), -1000) + 1000
    const vp = ctx.miniViewport(host.id)
    const p = center(rect)
    const local = vp
      ? ctx.miniLocalPoint(host.id, {
          x: clamp(p.x, vp.x, vp.x + vp.w),
          y: clamp(p.y, vp.y, vp.y + vp.h)
        })
      : host.outlineFrame
        ? { x: p.x - host.canvasX, y: p.y - host.canvasY }
        : p
    if (!local) return false
    const patch = {
      id: n.id,
      parentId: host.id,
      sortOrder,
      canvasX: local.x - rect.w / 2,
      canvasY: local.y - rect.h / 2
    }
    if (host.outlineFrame)
      patch.outlineOrigin = { frameId: host.id, dx: 0, dy: 0, previous: n.outlineOrigin ?? null }
    return commit({ board: { ...prev, members }, nodePatch: [patch] })
  }
  function attach(n, rect) {
    const updated = membership(n, rect)
    if (updated !== current.value) commit({ board: updated, fresh: true })
  }
  function layer(host) {
    if (!host)
      return {
        workId: work.work?.id,
        scopeId: scopeId.value,
        areas: areas.value.areas,
        hiddenBands: areas.value.hiddenBands,
        foldedBands: folded.value,
        cards: cards.value.filter((c) => !scene.value.hidden.has(c.id))
      }
    return {
      workId: work.work?.id,
      scopeId: host,
      areas: [],
      hiddenBands: board.value.bands.map((b) => b.id),
      cards: scene.value.mini.items
        .filter(
          (i) =>
            i.clipId === host && i.node.parentId === host && contains(ctx.miniViewport(host), center(i.rect))
        )
        .map((i) => toLocalCard({ ...i.rect, id: i.node.id, n: i.node }, (p) => ctx.miniLocalPoint(host, p)))
    }
  }
  // 右键删栏、解除打包或收起上级后，旧 ID 不能阻止剩余对象继续多选。
  watch([current, closed], () => {
    const previous = multiPick.value
    if (!previous) return
    const bandIds = previous.bandIds.filter((id) => bands.value.some((b) => b.id === id))
    const areaIds = previous.areaIds.filter((id) => areas.value.areas.some((a) => a.id === id))
    if (bandIds.length === previous.bandIds.length && areaIds.length === previous.areaIds.length) return
    multiPick.value = bandIds.length || areaIds.length ? { bandIds, areaIds, rect: null } : null
  }, { flush: 'sync' })
  function toggleBand(id) {
    if (disabled.value || !features.value.areas || tool.value || !bands.value.some((b) => b.id === id)) return
    if (!viewMulti.value) {
      const selected = work.selOlnodeId
      ctx.resetSelection()
      if (selected && scene.value.layer.some((n) => n.id === selected)) picked.add(selected)
      viewMulti.value = true
    }
    activeMiniId.value = null
    const bandIds = toggle(multiPick.value?.bandIds || [], id)
    const areaIds = multiPick.value?.areaIds || []
    multiPick.value = bandIds.length || areaIds.length ? { bandIds, areaIds, rect: null } : null
  }
  function multi(rect, previous = null) {
    if (!features.value.areas) return
    const selected = pickContainer(rect, {
      ...layer(null), bandIds: previous?.bandIds, areaIds: previous?.areaIds
    }, current.value)
    multiPick.value = selected?.kind === 'area'
      ? { bandIds: selected.bandIds, areaIds: selected.areaIds, rect: previous ? null : selected.rect }
      : null
    return selected
  }
  function group(selection, options = {}) {
    if (disabled.value || !selection) return
    if (selection.kind === 'area') {
      if (source.value) return warn('分支只能连到故事节点，请避开栏头重新画框')
      if (!features.value.areas) return warn('当前画布不支持区域打包')
      const prev = current.value
      const next = packArea(prev, {
        ...selection, cards: cards.value, closedIds: closed.value, foldedBands: folded.value
      }, '新区域')
      if (next === prev || !commit({ board: next })) return
      const id = next.areas.at(-1).id
      ctx.resetSelection()
      clear()
      nextTick(() => areaRef.value?.rename(id, true))
      return
    }
    const result = planGroup(live.value, selection, {
      ...options,
      id: ctx.uid(),
      workId: work.work.id,
      now: Date.now(),
      board: current.value
    })
    if (!result) return warn('无法收纳这些模块，请检查选区与所属层级')
    const { container, expanded } = result
    if (!selection.nodeIds.length && !container.parentId) result.board = membership(container, selection.rect)
    if (source.value) {
      // 在副本上同时准备宿主连接点和分支。取消绘制、无效端点或跨窗冲突均不留半条线。
      const linked = relationTransaction(
        [...live.value, container],
        { type: 'connect', source: source.value, target: { nodeId: container.id } },
        { uid: ctx.uid }
      )
      if (!linked.ok) return warn(linked.error)
      const id = source.value.nodeId || source.value.ownerId
      const row = linked.nodes.find((n) => n.id === id)
      const patch = result.nodePatch.find((n) => n.id === id)
      if (patch) patch.rels = row.rels
      else result.nodePatch.push({ id, rels: row.rels })
    }
    if (!commit(result)) return
    clear()
    ctx.resetSelection()
    work.selOlnodeId = container.id
    if (expanded) ctx.setExpanded(container.id, true)
    nextTick(() => {
      const created = live.value.find((n) => n.id === container.id)
      if (!created || work.work?.id !== created.workId) return
      if (expanded && selection.nodeIds.length) ctx.fitMini(created.id)
      if (!options.title) ctx.name(created)
    })
  }
  function groupSelected(options = {}) {
    if (multiPick.value) return group(pick.value, options)
    if (picked.size < 2) return warn('请在本层多选至少两个模块')
    group(pickContainer(null, { ...layer(null), nodeIds: [...picked] }, current.value), {
      autoFrame: true,
      ...options
    })
  }
  function dissolve(id = work.selOlnodeId) {
    if (disabled.value || !id) return
    const shell = live.value.find((n) => n.id === id && n.kind === 'container')
    if (!shell || (shell.parentId || null) !== scopeId.value) return warn('请在当前层选中要解散的容器')
    const check = work.olnodeDissolvePlan(id)
    if (!check) return
    if (!work.olnodeDissolve(id)) return warn('当前容器或内部布局已变化，请重新选择')
    ctx.resetSelection()
    clear()
    window.$msg?.success(check.keepNote ? '已解散，原摘要和关联保留在同名便签中' : '已解散，保留原模块和关系')
  }

  function drawDown(e) {
    if (!tool.value || !reading.value || e.button !== 0) return false
    e.stopPropagation()
    e.preventDefault()
    if (disabled.value) {
      clear()
      return true
    }
    const mode = tool.value
    const from = canvasPt(e)
    const candidate = activeMiniId.value
    const vp = candidate && mode === 'container' && ctx.miniViewport(candidate)
    const host = contains(vp, from) ? candidate : null
    const toLocal = (r) => (host ? toLocalCard(r, (p) => ctx.miniLocalPoint(host, p)) : r)
    const under = layer(host)
    const base = current.value
    const update = (ev) => {
      const p = canvasPt(ev)
      const to = host ? { x: clamp(p.x, vp.x, vp.x + vp.w), y: clamp(p.y, vp.y, vp.y + vp.h) } : p
      box.value = drawRect(from, to)
      if (mode === 'container') draft.value = pickContainer(toLocal(box.value), under, base)
    }
    pointerGesture(
      e,
      update,
      (ev, moved) => {
        if (!moved) return warn('按住鼠标拖出范围')
        if (
          base !== current.value ||
          disabled.value ||
          tool.value !== mode ||
          (host && !ctx.miniViewport(host))
        ) {
          clear()
          return
        }
        const rect = box.value,
          selection = draft.value
        box.value = null
        draft.value = null
        if (!rect) return
        if (mode === 'container') {
          if (!selection) return warn('请重新框选同层模块')
          if (selection.rect.w < 96 || selection.rect.h < 54) return warn('请拖至至少 96 × 54')
          group(selection)
        } else {
          if (rect.w < 96 || rect.h < 54) return warn('分栏范围过小，请继续拖动')
          clear()
          bandRef.value?.create(mode, rect)
        }
      },
      clear
    )
    return true
  }
  function bandCommand(action) {
    if (action === 'manage') {
      clear()
      ctx.resetSelection()
      bandRef.value?.manage()
    } else begin(action)
  }
  watch(
    [scopeId, reading, () => work.work?.id],
    () => {
      preview.value = null
      clear()
    },
    { flush: 'sync' }
  )
  return {
    tool,
    box,
    draft,
    pick,
    hints,
    disabled,
    areaRef,
    bandRef,
    clear,
    begin,
    drawDown,
    bandCommand,
    commit,
    previewChange,
    reveal,
    foldBand,
    foldArea,
    areaAction,
    dropZone,
    previewDrop,
    membership,
    dropInside,
    attach,
    toggleBand,
    multi,
    multiPick,
    groupSelected,
    dissolve
  }
}
