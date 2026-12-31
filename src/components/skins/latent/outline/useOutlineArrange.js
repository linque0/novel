import { computed, shallowRef } from 'vue'
import { batchPositions, planCopy, planPositions } from './outline-batch.js'
import { guideDrag, selectionBox } from './outline-guides.js'
import { settleDrag } from './outline-display.js'

const choices = [
  ['left','左对齐'], ['centerX','水平居中'], ['right','右对齐'],
  ['top','顶对齐'], ['centerY','垂直居中'], ['bottom','底对齐'],
  ['gapX','横向等距'], ['gapY','纵向等距']
]

export function useOutlineArrange(ctx) {
  const { work, picked, viewMulti, scopeId, rawPosition, rectOf, visNodes, zoom, layerLayout,
    frozenOffsets, dragPos, draggingId, canMoveCard, nodeById, boardData, composition } = ctx
  const guides = shallowRef([])
  const options = computed(() => choices.map(([key,label])=>({
    key, label, disabled: picked.size < (key.startsWith('gap') ? 3 : 2)
  })))
  const warn = text => window.$msg?.warning(text)
  const marked = () => viewMulti.value ? [...picked] : work.selOlnodeId ? [work.selOlnodeId] : []
  function snapshot() {
    const ids = marked()
    if (!ids.length || composition.multiPick.value || composition.disabled.value) return null
    const visible = new Set(visNodes.value.map(n => n.id))
    const cards = [], shown = [], originals = []
    for (const id of ids) {
      const n = nodeById(id)
      if (!visible.has(id) || !canMoveCard(n) || (n.parentId || null) !== scopeId.value) return null
      const p = rawPosition(n), r = rectOf(n)
      if (!p || !r) return null
      cards.push({ id, x:p.x, y:p.y, w:r.w, h:r.h })
      shown.push({ id, ...r })
      originals.push([n, n.canvasX, n.canvasY, n.parentId, n.updatedAt])
    }
    const board = boardData.current.value, owner = work.work, scope = scopeId.value
    const valid = () => owner === work.work && board === boardData.current.value && scope === scopeId.value &&
      !composition.disabled.value && !composition.multiPick.value &&
      originals.every(([n,x,y,p,at])=>canMoveCard(n) && n.canvasX===x && n.canvasY===y && n.parentId===p && n.updatedAt===at)
    return { ids, cards, shown, board, scopeId: scope, valid }
  }

  function commit(plan) {
    if (!plan || !plan.sourceIds.every(id=>canMoveCard(nodeById(id))) ||
        !work.olnodeApplyBoard(plan.board, plan.nodePatch)) {
      warn('选区已变化或包含不可编辑的模块，未更改大纲')
      return false
    }
    return true
  }

  function command(action, delta) {
    if (ctx.busy()) return
    const s = snapshot()
    if (!s) return warn('请在当前层选择可编辑的模块')
    if (action === 'fit') return ctx.fit(selectionBox(s.shown))
    if (action === 'copy') {
      const plan = planCopy(work.olnodes, s.ids, { ...s, uid:ctx.uid, dx:48, dy:48 })
      if (!commit(plan)) return
      if (viewMulti.value) {
        picked.clear()
        for (const id of plan.ids) picked.add(id)
      } else work.selOlnodeId = plan.ids[0]
      return
    }
    const targets = batchPositions(s.shown, action, delta)
    const positions = new Map()
    s.cards.forEach((card,i) => {
      const to = targets.get(card.id), pos = s.shown[i]
      if (to && (to.x!==pos.x || to.y!==pos.y)) {
        positions.set(card.id, { x:card.x + (to.x - pos.x), y:card.y + (to.y - pos.y) })
      }
    })
    if (!positions.size) return
    commit(planPositions(work.olnodes, positions, s))
  }

  function key(e) {
    if (ctx.busy() || composition.multiPick.value || !marked().length) return false
    if (e.ctrlKey || e.metaKey) {
      if (e.key.toLowerCase() !== 'd' || e.shiftKey) return false
      e.preventDefault()
      if (!e.repeat) command('copy')
      return true
    }
    if (!viewMulti.value || !['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) return false
    e.preventDefault()
    const step = e.shiftKey ? 24 : 8
    command('move', {
      dx: e.key==='ArrowLeft' ? -step : e.key==='ArrowRight' ? step : 0,
      dy: e.key==='ArrowUp' ? -step : e.key==='ArrowDown' ? step : 0
    })
    return true
  }

  function magnetic(box, exclude) {
    const refs = []
    if (work.canvasPrefs.objectSnap !== false) {
      const el = ctx.canvasEl.value, z = zoom.value
      const x = -ctx.tx.value / z, y = -ctx.ty.value / z
      const endX = x + el.clientWidth / z, endY = y + el.clientHeight / z
      for (const n of visNodes.value) {
        if (exclude.has(n.id)) continue
        const r = rectOf(n)
        if (r && r.x + r.w >= x && r.x <= endX && r.y + r.h >= y && r.y <= endY) refs.push(r)
      }
    }
    const calc = guideDrag(box, refs, zoom.value, ctx.snap)
    return (dx, dy) => {
      const result = calc(dx,dy)
      guides.value = result.guides
      return result
    }
  }

  function start(e, node) {
    if (!picked.has(node.id) || composition.multiPick.value || ctx.busy()) return ctx.togglePick(node.id)
    const s = snapshot()
    if (!s) return ctx.togglePick(node.id)
    const z = zoom.value
    const calc = magnetic(selectionBox(s.shown), picked)
    const clear = () => {
      dragPos.clear()
      guides.value = []
      draggingId.value = null
      frozenOffsets.value = null
    }
    ctx.pointerGesture(e, ev=>{
      if (!frozenOffsets.value) frozenOffsets.value = layerLayout.value.offsets
      draggingId.value = node.id
      const { dx,dy } = calc((ev.clientX-e.clientX)/z, (ev.clientY-e.clientY)/z)
      for (const r of s.cards) dragPos.set(r.id, { x:r.x+dx, y:r.y+dy })
    }, (_, moved)=>{
      if (!moved) return ctx.togglePick(node.id)
      try {
        if (!s.valid() || !viewMulti.value || picked.size !== s.ids.length || !s.ids.every(id=>picked.has(id))) {
          return warn('选区已变化，移动已取消')
        }
        const frozen = frozenOffsets.value
        frozenOffsets.value = null
        const final = layerLayout.value.offsets
        const positions = new Map()
        for (const r of s.cards) {
          const p = settleDrag(dragPos.get(r.id), frozen?.get(r.id), final.get(r.id))
          if (p.x !== r.x || p.y !== r.y) positions.set(r.id, p)
        }
        // 选区只作空间移动，不改写容器、分栏或区域归属。
        if (positions.size) commit(planPositions(work.olnodes, positions, s))
      } finally { clear() }
    }, clear)
  }
  return { guides, options, start, magnetic, command, key }
}
