import { innerBox, miniFit, middle } from './layout.js'
import { ownerAt } from './areas.js'
import { hitBands } from './bands.js'
const clone = (v) => JSON.parse(JSON.stringify(v))
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
export const miniTools = {
  data: () => ({
    activeMini: '',
    miniViews: {},
    limits: { w: innerWidth, h: innerHeight - 220 },
    handles: ['se', 's', 'e', 'n', 'w', 'ne', 'sw', 'nw']
  }),
  methods: {
    chainOf(id) {
      // 只显示真实的连续因果链，分叉、循环或多个起点时保留摘要。
      const children = this.kids(id).filter((n) => ['容器', '事件'].includes(n.kind))
      const ids = new Map(children.map((n) => [n.id, n]))
      const links = this.book.edges.filter((e) => e.type === '因果' && ids.has(e.a) && ids.has(e.b))
      const start = children.filter((n) => !links.some((e) => e.b === n.id))
      if (start.length !== 1 || children.length < 2 || children.length > 5) return []
      const path = [start[0]]
      while (path.length < children.length) {
        const out = links.filter((e) => e.a === path.at(-1).id)
        if (out.length !== 1 || path.includes(ids.get(out[0].b))) return []
        path.push(ids.get(out[0].b))
      }
      return links.length === path.length - 1 ? path : []
    },
    detailCount(id) {
      const kids = this.kids(id),
        count = this.desc(id).filter((c) => c.kind === '事件').length
      const parts = Object.entries(this.types)
        .map(([kind]) => [kind, kids.filter((c) => c.kind === kind).length])
        .filter(([, n]) => n)
        .map(([k, n]) => k + ' × ' + n)
      const nested = count - kids.filter((c) => c.kind === '事件').length
      return {
        label: count ? count + ' 个事件' : kids.length + ' 个模块',
        parts: [
          '本层 ' + kids.length + ' 个模块',
          parts.join('　'),
          nested ? '其中子容器内有 ' + nested + ' 个事件' : ''
        ].filter(Boolean)
      }
    },
    miniBox(r) {
      if (!r.mini) return this.boxStyle(r)
      return {
        ...this.boxStyle({ ...r, w: r.w / r.z, h: r.h / r.z }),
        transform: 'scale(' + r.z + ')',
        transformOrigin: '0 0',
        clipPath: 'inset(' + r.inset.map((v) => v + 'px').join(' ') + ')'
      }
    },
    childPoint(pt, host) {
      const { vp, cam } = host.inside
      return { x: (pt.x - vp.x - cam.x) / cam.z, y: (pt.y - vp.y - cam.y) / cam.z }
    },
    activate(r) {
      this.activeMini = r.n.id
      this.selected = []
      this.menu = null
      this.popup = null
    },
    miniZoom(r, factor, pt = middle(r.inside.vp)) {
      const { cam } = r.inside,
        p = this.childPoint(pt, r)
      this.activeMini = r.n.id
      if (!factor) this.miniViews[r.n.id] = miniFit(r.inside, r.w, r.h, true)
      else {
        const z = clamp(cam.z * factor, 0.01, 2.6)
        this.miniViews[r.n.id] = { x: cam.x + (cam.z - z) * p.x, y: cam.y + (cam.z - z) * p.y, z }
      }
      this.save()
    },
    miniDown(e, r) {
      if (e.button === 2 || this.preview) return
      if (['横栏', '纵栏'].includes(this.placing)) return this.drawBand(e)
      this.activate(r)
      if (this.placing) return this.addAt(this.placing, this.world(e), r)
      const cam = clone(r.inside.cam),
        z = this.view.z
      this.drag(
        e,
        'inside',
        (dx, dy) => {
          this.miniViews[r.n.id] = { ...cam, x: cam.x + dx / z, y: cam.y + dy / z }
        },
        (_, cancel) => {
          if (cancel) this.miniViews[r.n.id] = cam
        }
      )
    },
    miniMenu(e, r) {
      this.activate(r)
      this.menu = {
        at: this.world(e),
        host: r,
        x: Math.min(innerWidth - 206, e.clientX),
        y: Math.max(8, Math.min(innerHeight - 350, e.clientY))
      }
    },
    nodeDown(e, r) {
      if (e.button !== 0 || this.preview || e.target.closest('button,input,textarea')) return
      const n = r.n
      this.activeMini = r.insideId || ''
      this.bandSelection = []
      if (this.placing && ['横栏', '纵栏'].includes(this.placing)) return this.drawBand(e)
      if (this.multi || e.shiftKey) {
        if (r.insideId) return this.say('请进入容器后选择同层模块')
        this.multi = true
        this.toggle(this.selected, n.id)
        return
      }
      this.placing = ''
      this.selected = [n.id]
      if (n.fixed) return
      const before = this.snapshot(),
        ox = n.x,
        oy = n.y
      const z = this.view.z * (r.z || 1),
        host = this.layout.map.get(r.insideId)
      const mid = middle(r)
      this.drag(
        e,
        'move',
        (x, y, ev) => {
          if (host && !this.miniViews[r.insideId]) this.miniViews[r.insideId] = clone(host.inside.cam)
          n.x = ox + x / z
          n.y = oy + y / z
          if (!n.parent && this.prefs.lanes && !ev.altKey) {
            this.dropCell = hitBands(this.layout.bands, { x: mid.x + x / z, y: mid.y + y / z })
          } else this.dropCell = null
        },
        (moved, cancel) => {
          if (cancel) {
            Object.assign(this, before)
          } else if (moved) {
            this.remember(before)
            if (this.dropCell && (n.rowId !== this.dropCell.rowId || n.colId !== this.dropCell.colId)) {
              const old = this.layout.map.get(n.id)
              Object.assign(n, this.dropCell)
              n.areaId = ownerAt(this.book, n)
              const after = this.layout.map.get(n.id)
              if (after) {
                n.x += old.x - after.x
                n.y += old.y - after.y
              }
              const labels = [n.rowId, n.colId].filter(Boolean).map((id) => this.rawBand(id).title)
              this.say(labels.length ? '已归入 ' + labels.join(' × ') : '已移出分栏')
            }
          }
          this.dropCell = null
        }
      )
    },
    resizeNode(e, r, dir = 'se') {
      if (r.n.fixed || this.preview || e.button !== 0) return
      const n = r.n,
        group = n.kind === '容器' && !r.mini
      const before = this.snapshot(),
        z = this.view.z * (r.z || 1)
      const limits = group ? innerBox(this.book, n, this.limits) : null
      // 紧贴卡片画出的新容器，第一次拖大时保持可见，避免因旧门槛而收起。
      if (group && n.drawn && r.open) {
        limits.gateW = Math.min(limits.gateW, r.w)
        limits.gateH = Math.min(limits.gateH, r.h)
      }
      const left = dir.includes('w'),
        top = dir.includes('n'),
        hor = left || dir.includes('e'),
        ver = top || dir.includes('s')
      const ox = n.x,
        oy = n.y
      const saved = before.book.nodes.find((c) => c.id === n.id)
      this.activeMini = r.insideId || ''
      this.popup = null
      this.drag(
        e,
        'size',
        (dx, dy) => {
          let w = clamp(
            r.w / (r.z || 1) + (hor ? (left ? -dx : dx) / z : 0),
            group ? (n.drawn ? 96 : 180) : 154,
            6400
          )
          let h = clamp(
            r.h / (r.z || 1) + (ver ? (top ? -dy : dy) / z : 0),
            group ? (n.drawn ? 54 : 106) : 78,
            4800
          )
          if (group) {
            // 触发尺寸只决定内容是否可见。跨门槛时给反向拖动留少量余量。
            const tolerance = this.opened.includes(n.id) ? 8 : 0
            const show = (!hor || w >= limits.gateW - tolerance) && (!ver || h >= limits.gateH - tolerance)
            if (show !== this.opened.includes(n.id)) this.toggle(this.opened, n.id)
            if (show) {
              if (!hor && !r.open) w = Math.max(w, limits.gateW)
              if (!ver && !r.open) h = Math.max(h, limits.gateH)
              n.openW = w
              n.openH = h
              n.w = saved.w || 188
              n.h = saved.h || 116
            } else {
              n.w = w
              n.h = h
            }
          } else {
            n.w = w
            n.h = h
          }
          n.x = left ? ox + r.w / (r.z || 1) - w : ox
          n.y = top ? oy + r.h / (r.z || 1) - h : oy
        },
        (moved, cancel) => {
          if (cancel) Object.assign(this, before)
          else if (moved) {
            // 松手后的外框与最后一帧一致，包含未达到展开门槛的中间尺寸。
            if (group) delete this.restoreViews[n.id]
            this.remember(before)
          }
        }
      )
    }
  }
}
