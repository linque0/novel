import {
  areaPath,
  areaSelection,
  containerSelection,
  frameInset,
  packArea,
  unpackArea,
  areaMove,
  areaContents
} from './areas.js'
import { contains, middle } from './layout.js'

export const areaTools = {
  data: () => ({ areaMoving: '', areaFocus: '', areaSelection: null }),
  computed: {
    drawingContainer() {
      return this.placing === '容器'
    },
    drawHost() {
      return this.drawingContainer && this.activeMini ? this.layout.map.get(this.activeMini) : null
    },
    areaDraft() {
      if (this.marquee && this.drawingContainer)
        return containerSelection(this.book, this.layout, this.marquee, this.drawHost?.n.id || this.scope)
      if (this.scope) return null
      if (this.marquee && this.multi) return areaSelection(this.book, this.layout, this.marquee)
      return this.areaSelection
    },
    drawFrame() {
      const box = this.marquee
      if (!this.drawingContainer || !box) return null
      const host = this.drawHost
      if (!host) return box
      const z = host.inside.cam.z
      return { ...this.childPoint(box, host), w: box.w / z, h: box.h / z }
    },
    drawReadout() {
      const frame = this.drawFrame
      if (!frame) return null
      const { bands, nodes, groups } = this.areaDraft
      const packed = !!(bands.length || groups.length)
      const valid = frame.w >= 96 && frame.h >= 54
      const rows = this.book.bands.filter((b) => bands.includes(b.id) && b.axis === 'row').length
      const cols = bands.length - rows
      const counts = [
        rows && rows + ' 横栏',
        cols && cols + ' 纵栏',
        !bands.length && groups.length && groups.length + ' 区域',
        nodes.length && nodes.length + ' 模块'
      ].filter(Boolean)
      const label = packed
        ? '打包 · ' + counts.join(' · ')
        : nodes.length
          ? '收纳 ' + nodes.length + ' 个模块'
          : '空容器'
      const size = Math.round(frame.w) + ' × ' + Math.round(frame.h)
      return { valid, packed, label: valid ? label : '请拉至至少 96 × 54', size }
    },
    groupList() {
      return this.book.areas.map((a) => ({
        ...a,
        depth: areaPath(this.book, a.id).length - 1,
        contents: areaContents(this.book, a.id)
      }))
    }
  },
  methods: {
    areaById(id) {
      return this.book.areas.find((a) => a.id === id)
    },
    areaStats(g) {
      const { bands, nodes, children } = g.contents
      const rows = bands.filter((b) => b.axis === 'row').length
      return (
        [
          rows && rows + ' 横栏',
          bands.length - rows && bands.length - rows + ' 纵栏',
          nodes.length && nodes.length + ' 模块',
          children.length && children.length + ' 子区域'
        ]
          .filter(Boolean)
          .join(' · ') || '空区域'
      )
    },
    areaDesc(g) {
      const list = g.contents.nodes
      const names = list
        .filter((n) => n.lane === list[0]?.lane)
        .sort((a, b) => a.x - b.x)
        .map((n) => n.name)
      return names.length > 1
        ? names[0] + ' … ' + names.at(-1)
        : names[0] || g.contents.bands.map((b) => b.title).join(' · ')
    },
    containerDown(e) {
      if (!this.drawingContainer || this.preview || e.button !== 0) return
      e.stopPropagation()
      e.preventDefault()
      this.$refs.stage.setPointerCapture(e.pointerId)
      const start = this.world(e)
      if (this.drawHost && !contains(this.drawHost.inside.vp, start)) this.activeMini = ''
      const host = this.drawHost
      const update = (ev) => {
        const p = this.world(ev)
        if (host) {
          const vp = host.inside.vp
          p.x = Math.min(vp.x + vp.w, Math.max(vp.x, p.x))
          p.y = Math.min(vp.y + vp.h, Math.max(vp.y, p.y))
        }
        this.marquee = {
          x: Math.min(start.x, p.x),
          y: Math.min(start.y, p.y),
          w: Math.abs(p.x - start.x),
          h: Math.abs(p.y - start.y)
        }
      }
      this.drag(
        e,
        'container',
        (_, __, ev) => update(ev),
        (moved, cancel, ev) => {
          if (cancel) {
            this.marquee = null
            return this.clearSelection()
          }
          update(ev)
          const frame = this.drawFrame,
            picked = this.areaDraft,
            info = this.drawReadout
          this.marquee = null
          if (!info.valid) return this.say(moved ? '请拉至至少 96 × 54' : '按住鼠标拖出容器范围')
          if (info.packed) this.packSelection(picked, frame)
          else this.drawGroup(frame, picked.nodes, host)
        }
      )
    },
    packSelection(selection = null, frame = null) {
      const picked =
        selection ||
        this.areaSelection ||
        areaSelection(this.book, this.layout, null, { bands: this.bandSelection, nodes: this.selected })
      if (!picked.ids.length) return this.say('请先选择分栏或模块')
      this.remember()
      const area = packArea(this.book, { ...picked, keepExample: true }, '新区域')
      this.clearSelection()
      this.autoFit = false
      if (frame) {
        const projected = this.layout.areas.find((g) => g.id === area.id)
        if (projected) this.areaById(area.id).inset = frameInset(projected.box, frame)
      }
      this.editArea(area, true)
    },
    editArea(g, fresh = false) {
      if (this.preview) return
      const locate = !!this.modal
      this.closeModal()
      for (const id of areaPath(this.book, g.areaId)) this.areaById(id).closed = false
      this.beginName(g, fresh, true)
      if (locate || fresh) this.$nextTick(() => this.ensureArea(g.id))
    },
    areaMenu(e, g) {
      if (this.preview) return
      const r = e.currentTarget.getBoundingClientRect()
      this.menu = {
        area: g,
        x: Math.max(8, Math.min(innerWidth - 202, r.left)),
        y: Math.max(8, Math.min(innerHeight - 104, r.bottom + 5))
      }
    },
    unpack(id) {
      this.remember()
      unpackArea(this.book, id)
      this.clearSelection()
      this.closeModal()
      this.say('已解除这一层打包，保留分栏、卡片与连线')
    },
    revealArea(id) {
      this.closeModal()
      for (const parent of areaPath(this.book, id)) if (parent !== id) this.areaById(parent).closed = false
      this.save()
      this.$nextTick(() => this.ensureArea(id, true))
    },
    ensureArea(id, center = false) {
      const g = this.layout.areas.find((item) => item.id === id)
      if (!g) return
      const r = g.card || g.title
      const stage = this.$refs.stage,
        v = this.view
      // 只有操作目标确实出界才移动视图，防止贴近边缘创建或收展时跳动。
      for (const [axis, length, size] of [
        ['x', stage.clientWidth, 'w'],
        ['y', stage.clientHeight, 'h']
      ]) {
        const p = v[axis] + v.z * r[axis],
          end = p + r[size] * v.z
        if (center) v[axis] = length / 2 - middle(g.frame)[axis] * v.z
        else if (p < 0) v[axis] += 12 - p
        else if (end > length) v[axis] -= end - length + 12
      }
    },
    toggleArea(g) {
      if (this.preview) return
      this.remember()
      this.clearSelection()
      this.closeModal()
      const a = this.areaById(g.id)
      a.closed = !a.closed
      for (const id of areaPath(this.book, a.areaId)) this.areaById(id).closed = false
      this.$nextTick(() => this.ensureArea(a.id))
    },
    moveArea(e, g) {
      if (e.button !== 0 || this.preview || e.target.closest('button,input')) return
      if (this.editing) this.commitInline()
      if (this.placing) return this.stageDown(e)
      this.clearSelection()
      const snap = this.snapshot(),
        apply = areaMove(this.book, g.id),
        z = this.view.z
      e.currentTarget.setPointerCapture(e.pointerId)
      this.drag(
        e,
        'area',
        (dx, dy) => {
          this.areaMoving = g.id
          apply(dx / z, dy / z)
        },
        (m, cancel) => {
          this.areaMoving = ''
          if (cancel) Object.assign(this, snap)
          else if (m) {
            this.remember(snap)
            this.autoFit = false
          } else this.editArea(g)
        }
      )
    }
  }
}
