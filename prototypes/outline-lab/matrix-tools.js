import { ownerAt } from './areas.js'
import { uid, band, axes, keyOf, startBandMove, startBandResize } from './bands.js'
import { bounds, cardW, cardH, middle, contains } from './layout.js'
let hidePinTimer
const clone = (v) => JSON.parse(JSON.stringify(v))
const member = (n, ids) => !n.parent && (ids.includes(n.rowId) || ids.includes(n.colId))
const boxOf = (n) => ({ x: n.x, y: n.y, w: n.w || cardW, h: n.h || cardH })
const colors = ['#efc991', '#9cdccf', '#f1a798', '#bdb3ee', '#9fcceb', '#e5bada']
function matchGrid(all, n) {
  return all.find((b) => b.id === n?.rowId || b.id === n?.colId)?.matrix
}
export const matrixTools = {
  data: () => ({
    bandSelection: [],
    dropCell: null,
    drawing: null,
    popup: null,
    bandAction: null,
    lastBand: ''
  }),
  computed: {
    matrices() {
      const list = this.book.bands
      return [...new Set(list.map((b) => b.matrix).filter(Boolean))]
        .map((id) => ({
          id,
          rows: axes(list, id, 'row'),
          cols: axes(list, id, 'col')
        }))
        .filter((g) => g.rows.length && g.cols.length)
    },
    bandReadout() {
      const action = this.bandAction
      if (!action?.dir) return null
      const b = this.layout.byId.get(action.id)
      if (!b) return null
      return {
        text: Math.round(b.w) + ' × ' + Math.round(b.h),
        style: { left: action.left + 'px', top: action.top + 'px' }
      }
    },
    bandTargets() {
      return this.layout.bands.filter((b) => this.bandSelection.includes(b.id))
    },
    gridOfCurrent() {
      return matchGrid(this.book.bands, this.current)
    },
    dropZone() {
      if (!this.dropCell) return null
      const a = this.layout.byId.get(this.dropCell.rowId),
        b = this.layout.byId.get(this.dropCell.colId)
      if (!a || !b) return a || b
      return { x: b.x, y: a.y, w: b.w, h: a.h }
    }
  },
  methods: {
    rawBand(id) {
      return this.book.bands.find((b) => b.id === id)
    },
    bandStyle(b) {
      const tint = b.color
      const border = b.weight + 'px ' + b.style + ' color-mix(in srgb,' + b.stroke + ' 32%, transparent)'
      const style = {
        ...this.boxStyle(b),
        '--tint': tint,
        '--bs': b.size + 'px',
        '--bf': b.font === 'serif' ? 'var(--serif)' : 'inherit',
        '--edge': border,
        borderRadius: b.radius + 'px',
        background: 'color-mix(in srgb,' + b.fill + ' ' + b.opacity + '%,transparent)'
      }
      if (b.axis === 'row' || !b.matrix) style.border = border
      return style
    },
    bandTip(b) {
      return [b.title, b.sub, b.note, '拖动栏头自由移动 · 拖边缘调整尺寸', '单击设置 · 箭头收展']
        .filter(Boolean)
        .join(' · ')
    },
    hud(e, title, lines) {
      const box = e.currentTarget.getBoundingClientRect()
      this.popup = {
        title,
        lines,
        x: Math.max(8, Math.min(innerWidth - 296, box.x + box.width / 2 - 126)),
        y: box.bottom + 10,
        above: box.bottom > innerHeight - Math.min(310, 60 + lines.length * 26),
        top: box.y - 9
      }
    },
    keepPin() {
      clearTimeout(hidePinTimer)
    },
    hidePin() {
      const previous = this.popup
      this.keepPin()
      hidePinTimer = setTimeout(() => {
        if (this.popup === previous) {
          this.popup = null
          this.hoverId = ''
        }
      }, 140)
    },
    showPin(e, p) {
      this.keepPin()
      const box = e.currentTarget.getBoundingClientRect()
      const paths = pinPaths(this.book, p)
      const width = Math.min(534, innerWidth - 20)
      this.hoverId = p.n.id
      this.popup = {
        title: [p.row?.title, p.col?.title].filter(Boolean).join(' × '),
        paths,
        width,
        x: Math.min(innerWidth - width - 10, Math.max(10, box.x + box.width / 2 - width / 2)),
        y: box.bottom + 9,
        above: box.y > innerHeight / 2,
        top: box.y - 9,
        maxH: Math.max(100, Math.max(box.y, innerHeight - box.bottom) - 18)
      }
    },
    revealPin(p) {
      this.popup = null
      this.hoverId = ''
      this.remember()
      this.folded = this.folded.filter((id) => id !== p.row?.id && id !== p.col?.id)
      this.reveal(p.members[0].id)
    },
    foldBand(b) {
      this.remember()
      this.toggle(this.folded, b.id)
      this.clearSelection()
      this.activeMini = ''
      this.popup = null
      if (this.autoFit) this.$nextTick(this.fitAll)
    },
    editBand(b) {
      this.form = { ...clone(this.rawBand(b.id)) }
      this.show(b.axis === 'row' ? '横栏设置' : '纵栏设置')
    },
    commitBand() {
      const b = this.rawBand(this.form.id),
        f = this.form
      if (!b) return
      this.remember()
      for (const [k, min, max] of [
        ['size', 11, 36],
        ['weight', 0, 6],
        ['radius', 0, 38]
      ]) {
        f[k] = Math.min(max, Math.max(min, Number(f[k]) || 0))
      }
      Object.assign(b, clone(f))
      this.closeModal()
      this.bandSelection = []
      if (this.autoFit) this.$nextTick(this.fitAll)
    },
    chooseBand(b) {
      this.toggle(this.bandSelection, b.id)
      this.placing = ''
      this.menu = null
    },
    labelOverlaps(b) {
      // 栏头拖到另一张卡片上也能重新抓住。只给重叠的区域加底色。
      const row = b.axis === 'row'
      const x = b.x,
        y = b.y
      const w = row ? 119 : b.w,
        h = row ? b.h : 50
      return this.layout.rects.some(
        (r) => !r.mini && r.x < x + w && x < r.x + r.w && r.y < y + h && y < r.y + r.h
      )
    },
    labelShift(b) {
      if (this.bandAction?.id === b.id) return this.bandAction.shift
      const row = b.axis === 'row'
      return Math.max(
        0,
        Math.min(
          row ? b.w - 116 : b.h - 46,
          row ? -this.view.x / this.view.z - b.x : -this.view.y / this.view.z - b.y
        )
      )
    },
    bandDown(e, b, dir = '') {
      if (e.button !== 0 || this.preview || this.gesture) return
      if (this.placing) return this.stageDown(e)
      const fold = !!e.target.closest('.axis-fold')
      if (!dir && !fold && (e.shiftKey || e.ctrlKey || e.metaKey || this.multi)) return this.chooseBand(b)
      const before = this.snapshot(),
        z = this.view.z,
        raw = this.rawBand(b.id)
      const shift = this.labelShift(b)
      const apply = dir ? startBandResize(raw, b, dir, this.book, this.layout) : startBandMove(this.book, raw)
      const ids = [b.id]
      this.popup = null
      this.hoverId = ''
      this.activeMini = ''
      this.menu = null
      this.lastBand = b.id
      const stage = this.$refs.stage.getBoundingClientRect()
      const target = e.currentTarget
      target.setPointerCapture?.(e.pointerId)
      this.drag(
        e,
        dir ? 'band-size' : 'band',
        (x, y, ev) => {
          if (!this.bandAction) this.bandAction = { id: b.id, ids, shift, dir }
          if (dir) {
            const px = ev.clientX - stage.left
            const py = ev.clientY - stage.top
            this.bandAction.left = Math.min(stage.width - 72, Math.max(72, px))
            this.bandAction.top = Math.min(stage.height - 23, Math.max(23, py < 58 ? py + 35 : py - 35))
          }
          apply(x / z, y / z)
        },
        (moved, cancel, ev) => {
          this.bandAction = null
          if (cancel) {
            if (moved) Object.assign(this, before)
            return
          }
          if (moved) {
            // 指针移出窗口后再松开时，也以最终落点为准。
            apply((ev.clientX - e.clientX) / z, (ev.clientY - e.clientY) / z)
            this.remember(before)
            this.autoFit = false
          } else if (fold) this.foldBand(b)
          else if (!dir) this.editBand(b)
        }
      )
    },
    movingMember(n) {
      const action = this.bandAction
      return action && !action.dir && member(n, action.ids)
    },
    manage() {
      this.show('分栏管理')
    },
    bandMenu(e) {
      if (this.menu?.bands) {
        this.menu = null
        return
      }
      const r = e.currentTarget.getBoundingClientRect()
      this.menu = { bands: true, x: Math.max(8, Math.min(innerWidth - 215, r.x - 56)), y: r.top - 225 }
    },
    startBand(kind) {
      this.closeModal()
      this.prefs.lanes = true
      this.activeMini = ''
      this.place(kind)
    },
    drawBand(e) {
      const start = this.world(e),
        kind = this.placing
      const size = kind === '横栏' ? [690, 164] : [238, 480]
      const box = { ...start, w: size[0], h: size[1] }
      this.drag(
        e,
        'draw',
        (x, y, ev) => {
          const p = this.world(ev)
          Object.assign(box, {
            x: Math.min(p.x, start.x),
            y: Math.min(p.y, start.y),
            w: Math.max(144, Math.abs(p.x - start.x)),
            h: Math.max(88, Math.abs(p.y - start.y))
          })
          this.drawing = { ...box }
        },
        (m, cancel) => {
          this.drawing = null
          if (cancel) return
          this.placeBand(kind, box)
        }
      )
    },
    placeBand(kind, box) {
      this.remember()
      this.clearSelection()
      const { x, y, w, h } = box
      const i = this.book.bands.filter((b) => b.axis === (kind === '横栏' ? 'row' : 'col')).length
      const b = band(
        kind === '横栏' ? 'row' : 'col',
        kind + ' ' + (i + 1),
        x,
        y,
        w,
        h,
        '',
        colors[i % colors.length]
      )
      // 新画分栏只接收该方向尚无归属的卡片，保留作者手动指定的格子。
      const hit = this.layout.rects.filter((r) => !r.mini && !r.n[keyOf(b)] && contains(b, middle(r)))
      this.book.bands.push(b)
      for (const r of hit) r.n[keyOf(b)] = b.id
      this.editBand(b)
    },
    removeBand(id) {
      const b = this.rawBand(id)
      if (!b) return
      this.remember()
      for (const n of this.kids('')) if (n[keyOf(b)] === id) n[keyOf(b)] = ''
      this.book.bands = this.book.bands.filter((c) => c.id !== id)
      this.folded = this.folded.filter((k) => k !== id)
      this.clearSelection()
      this.closeModal()
      if (this.autoFit) this.$nextTick(this.fitAll)
      this.say('已移除分栏，保留模块与连线')
    },
    assignment(n) {
      this.form = {
        id: n.id,
        rowId: n.rowId || '',
        colId: n.colId || ''
      }
      this.show('分栏归属')
    },
    choices(axis) {
      return this.book.bands.filter((b) => b.axis === axis)
    },
    setAssignment() {
      const { id, rowId, colId } = this.form
      const n = this.get(id),
        r = this.layout.map.get(id)
      this.remember()
      Object.assign(n, { rowId, colId })
      n.areaId = ownerAt(this.book, n)
      if (r) {
        const d = this.layout.offset(n, r)
        n.x = r.x - d.x
        n.y = r.y - d.y
      }
      this.closeModal()
      this.say('已更新归属，位置与章节关联保留')
    },
    tidyMatrix(id) {
      const grid = this.matrices.find((g) => g.id === id)
      if (!grid) return
      const snapshot = this.snapshot(),
        { rows, cols } = grid
      const box = bounds([...rows, ...cols])
      for (const b of [...rows, ...cols]) {
        delete b.slot
        delete b.cross
      }
      let x = box.x + 119,
        y = box.y + 64
      const all = this.kids('').filter((n) => matchGrid(this.book.bands, n) === id)
      const list = (row, col) =>
        all.filter((n) => n.rowId === row.id && n.colId === col.id).sort((a, b) => a.y - b.y)
      for (const col of cols) {
        col.w = Math.max(col.w, ...all.filter((n) => n.colId === col.id).map((n) => boxOf(n).w + 50))
        col.x = x
        col.y = box.y
        x += col.w
      }
      for (const row of rows) {
        row.h = Math.max(
          row.h,
          ...cols.map((col) => 22 + list(row, col).reduce((h, n) => h + boxOf(n).h + 22, 0))
        )
        row.x = box.x
        row.y = y
        row.w = x - box.x
        y += row.h + 26
        for (const col of cols) {
          const members = list(row, col)
          const total = members.reduce((h, n) => h + boxOf(n).h + 22, 0)
          let top = row.y + (row.h - total + 22) / 2
          for (const n of members) {
            if (!n.fixed) {
              n.x = col.x + (col.w - boxOf(n).w) / 2
              n.y = top
            }
            top += boxOf(n).h + 22
          }
        }
      }
      for (const col of cols) col.h = y - 26 - box.y
      const changes = [...rows, ...cols, ...all].filter((n) => {
        const old = [...snapshot.book.nodes, ...snapshot.book.bands].find((c) => c.id === n.id)
        return ['x', 'y', 'w', 'h'].some((k) => old[k] !== n[k])
      }).length
      this.closeModal()
      this.preview = { snapshot, changes }
      this.fitAll(true)
    }
  }
}
// 依真实边的方向分配前因、后续和旁支。容器保留子事件名，多卡格按卡片拆开。
export function pinPaths(book, p) {
  const nodes = new Map(book.nodes.map((n) => [n.id, n]))
  const owners = new Set(p.members.map((n) => n.id))
  const paths = new Map(p.members.map((n) => [n.id, { id: n.id, title: n.name, prev: [], next: [] }]))
  function owner(id) {
    let n = nodes.get(id)
    while (n && !owners.has(n.id)) n = nodes.get(n.parent)
    return n?.id
  }
  for (const edge of book.edges) {
    const a = owner(edge.a),
      b = owner(edge.b)
    if (a === b) continue
    const item = (endpoint, peer) => ({
      id: edge.id,
      type: edge.type,
      peer: nodes.get(peer)?.name,
      via: owners.has(endpoint) ? '' : nodes.get(endpoint)?.name
    })
    if (a) paths.get(a).next.push(item(edge.a, edge.b))
    if (b) paths.get(b).prev.push(item(edge.b, edge.a))
  }
  return [...paths.values()]
}
