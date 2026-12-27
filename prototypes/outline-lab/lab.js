import { mountFlowBackdrop } from '../../src/services/latent/flow.js'
import { outlineGlyphs } from '../../src/components/skins/latent/outline/outline-glyphs.js'
import { APP_NAVIGATION } from '../../src/components/app-navigation.js'
import { setupBook, hitBands } from './bands.js'
import { areaTools } from './area-tools.js'
import { areaPath, ownerAt } from './areas.js'
import { cardTextStyle } from './card-text.js'
import { matrixTools } from './matrix-tools.js'
import { miniTools } from './mini-tools.js'
import { miniMotion } from './mini-motion.js'
import { makeStory } from './story.js'
import {
  cardW,
  cardH,
  pitch,
  rowH,
  middle,
  bounds,
  contains,
  trail,
  depthList,
  makeLayout,
  relations,
  relationColors,
  blankView,
  fit
} from './layout.js'

const icons = {
  ...outlineGlyphs,
  leftPanel: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>',
  rightPanel: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M15 4v16"/>',
  back: '<path d="M20 12H4m6-6-6 6 6 6"/>',
  redo: '<path d="m16 5 5 5-5 5m5-5H9a6 6 0 0 0 0 12"/>',
  stack: '<path d="m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5"/>',
  lanes: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 4v16M3 9h18M3 15h18"/>',
  rowIcon: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 14h18"/>',
  colIcon: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>',
  fold: '<rect x="4" y="9" width="16" height="6" rx="2"/><path d="M5 5h14M5 19h14"/>',
  pin: '<path d="m9 3 12 12-5 1-4 4-8-8 4-4Z M8 16l-6 6"/>',
  flask: '<path d="M9 3h6m-5 0v7L4 19q-1 2 2 2h12q3 0 2-2l-6-9V3M8 14h8"/>',
  select: '<path d="M8 3H4v4m8-4h3m4 0h2v4m-18 4v4m0 3v3h4m4 0h3m-3-11 11 5-5 2-2 5Z"/>',
  enter: '<path d="M6 18 18 6M7 6h11v11"/>',
  chart: '<path d="M5 19v-6m7 6V4m7 15V9"/>',
  minus: '<path d="M5 12h14"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/>',
  moon: '<path d="M20 14A9 9 0 0 1 10 3a9 9 0 1 0 10 11Z"/>'
}
const Glyph = {
  props: { name: String, size: { default: 18 } },
  setup(props) {
    return () =>
      Vue.h('svg', {
        width: props.size,
        height: props.size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': 1.7,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'aria-hidden': 'true',
        innerHTML: icons[props.name]
      })
  }
}
const storageKey = 'reverie-fiction:lab:zhaoye:v2'
const clone = (v) => JSON.parse(JSON.stringify(v))
const uid = () => crypto.randomUUID()
const clamp = (v, min, max) => Math.max(min, Math.min(max, v))
const preferences = () => ({
  light: false,
  lanes: true,
  dots: true,
  ortho: false,
  still: matchMedia('(prefers-reduced-motion:reduce)').matches
})
function initial() {
  return {
    book: setupBook(makeStory()),
    miniViews: {},
    prefs: preferences(),
    scope: '',
    opened: [],
    folded: [],
    cams: {},
    view: blankView(),
    selected: []
  }
}
function restore() {
  try {
    const state = JSON.parse(localStorage.getItem(storageKey))
    if (state?.book.nodes && state.view.z) {
      state.book.areas ??= []
      return state
    }
  } catch {}
  return initial()
}
function safeRich(raw) {
  const doc = new DOMParser().parseFromString(raw, 'text/html')
  const out = document.createElement('div')
  function copy(node, into) {
    if (node.nodeType === 3) {
      into.append(node.textContent)
      return
    }
    if (!['B', 'I', 'STRONG', 'EM', 'U', 'BR', 'P', 'DIV', 'SPAN', 'MARK'].includes(node.tagName)) {
      into.append(node.textContent)
      return
    }
    const next = document.createElement(node.tagName)
    if (node.style.backgroundColor) next.style.backgroundColor = node.style.backgroundColor
    for (const c of node.childNodes) copy(c, next)
    into.append(next)
  }
  for (const n of doc.body.childNodes) copy(n, out)
  return out.innerHTML
}
let flow, timer, observer, cancelDrag, saveFrame
const app = Vue.createApp({
  components: { Glyph },
  mixins: [matrixTools, miniTools, miniMotion, areaTools],
  data() {
    return {
      ...restore(),
      navigation: APP_NAVIGATION.filter((m) => m.key !== 'settings'),
      colors: relationColors,
      types: {
        事件: 'event',
        便签: 'note',
        引用: 'link',
        文本框: 'text',
        章节: 'anchor',
        卷: 'volume',
        容器: 'container'
      },
      dirs: ['left', 'right', 'top', 'bottom'],
      numbers: ['一', '二', '三', '四', '五'],
      switches: [
        ['light', '浅色面板'],
        ['dots', '画布点阵'],
        ['ortho', '直角连线'],
        ['lanes', '显示分栏'],
        ['still', '静止背景']
      ],
      tips: [
        ['浏览', '拖动空白平移，滚轮缩放。F 进入专注，Esc 退出。'],
        ['分栏', '底部「分栏」可画横栏和纵栏。拖动栏头自由移动，拖边缘时卡片同步适配。'],
        ['打包', '用「容器」框住栏头和内容，保留整组分栏。点击标签改名，箭头收展，拖动标签移动整体。'],
        ['归属', '拖放后按中心点归栏。右键卡片修正归属，按住 Alt 拖动可保持原归属。'],
        ['小画布', '单击框内激活，滚轮缩放，拖空白平移。右键新增、双击编辑，拖动外框自动收展。'],
        ['容器', '选择「容器」后拖出范围，框住卡片中心即可收纳。点右上角斜箭头进入，点路径返回。'],
        ['编辑', '双击标题改名，双击摘要编辑内容。右键打开菜单。'],
        ['分组', '多选后框选同层事件，Ctrl+G 成组，Ctrl+Shift+G 解散。'],
        ['连线', '从四边圆点拖到另一张卡，点击连线查看关系。'],
        ['查找', 'Ctrl+K 跨层搜索，Ctrl+Z 撤销，Ctrl+Y 重做。']
      ],
      formats: [
        ['bold', '加粗'],
        ['italic', '斜体'],
        ['underline', '下划线'],
        ['hiliteColor', '高亮']
      ],
      narrow: innerWidth < 1100,
      shortWindow: innerHeight < 830,
      side: { left: false, right: false },
      pins: { left: true, right: true },
      widths: { left: 222, right: 308 },
      restoreViews: {},
      multi: false,
      placing: '',
      focusMode: false,
      hoverId: '',
      gesture: '',
      modal: '',
      menu: null,
      toast: '',
      preview: null,
      form: {},
      query: '',
      treeQuery: '',
      treeFold: [],
      editing: null,
      marquee: null,
      linkDraft: '',
      chapter: 0,
      relationsToView: [],
      undoStack: [],
      redoStack: [],
      saveLabel: '已保存',
      autoFit: true
    }
  },
  computed: {
    layout() {
      return makeLayout(
        this.book,
        this.scope,
        this.opened,
        this.folded,
        this.prefs.lanes,
        this.miniViews,
        this.shortWindow,
        this.limits
      )
    },
    graph() {
      return relations(this.book, this.layout, this.scope, this.prefs.ortho ? 'ortho' : 'bezier')
    },
    peers() {
      return this.graph.outside.filter(
        (c, i, all) => c.peer && all.findIndex((v) => v.peer?.id === c.peer.id) === i
      )
    },
    lineList() {
      return this.book.edges.filter((e) => this.relationsToView.includes(e.id))
    },
    crumbs() {
      return [{ id: '', name: '全书情节' }, ...trail(this.book.nodes, this.scope)]
    },
    worldTransform() {
      const v = this.view
      return 'translate(' + v.x + 'px,' + v.y + 'px) scale(' + v.z + ')'
    },
    current() {
      return this.selected.length === 1 ? this.get(this.selected[0]) : null
    },
    keepNote() {
      const n = this.current
      return n && (n.text || n.html || n.bound || this.book.edges.some((e) => e.a === n.id || e.b === n.id))
    },
    connected() {
      if (!this.current) return []
      const ids = new Set([this.current.id, ...this.desc(this.current.id).map((n) => n.id)])
      return this.book.edges
        .filter((e) => ids.has(e.a) !== ids.has(e.b))
        .map((e) => ({
          type: e.type,
          id: ids.has(e.a) ? e.b : e.a,
          dir: ids.has(e.a) ? '→' : '←'
        }))
    },
    results() {
      return this.searchNodes(this.query)
    },
    treeRows() {
      const list = []
      if (this.treeQuery.trim()) return this.searchNodes(this.treeQuery).map((n) => ({ ...n, depth: 0 }))
      const visit = (n, depth) => {
        list.push({ ...n, depth })
        if (!this.treeFold.includes(n.id)) this.kids(n.id).forEach((c) => visit(c, depth + 1))
      }
      const top = this.kids('')
      const rows = this.book.bands.filter((b) => b.axis === 'row')
      for (const t of [...rows, { id: 'other', title: '其他情节', color: '#c5bdcc' }]) {
        const nodes = top
          .filter((n) => (t.id === 'other' ? !n.rowId : n.rowId === t.id))
          .sort((a, b) => a.x - b.x)
        if (nodes.length)
          list.push({ id: t.id, heading: [t.title, t.sub].filter(Boolean).join(' · '), color: t.color })
        nodes.forEach((n) => visit(n, 0))
      }
      return list
    },
    archive() {
      if (this.modal === '人物')
        return this.book.tracks.map((t, i) => ({ ...t, target: this.laneNodes(i)[0]?.id }))
      if (this.modal === '设定')
        return [
          {
            name: '西仓',
            text: '王城以西的军粮仓。开仓须将两张骑缝盖印的凭票合在一起。',
            target: this.get('open')?.id
          },
          {
            name: '缺角朱印',
            text: '转运使的私印在三年前摔缺一角，伪造的粮票和追杀令上都留有同一道缺口。',
            target: this.get('edict')?.id
          }
        ]
      return this.book.nodes.filter((n) => n.kind === '便签').map((n) => ({ ...n, target: n.id }))
    }
  },
  watch: {
    'prefs.still'(v) {
      flow?.setReducedMotion(v)
    },
    'prefs.lanes'() {
      this.$nextTick(this.fitAll)
    },
    prefs: {
      deep: true,
      handler() {
        this.save()
      }
    },
    view: {
      deep: true,
      handler() {
        this.save()
      }
    },
    opened: {
      deep: true,
      handler() {
        this.save()
      }
    },
    folded: {
      deep: true,
      handler() {
        this.save()
      }
    },
    scope() {
      this.save()
    }
  },
  mounted() {
    flow = mountFlowBackdrop(document.getElementById('flow'), {
      palette: { a: [0.4, 0.32, 0.53], b: [0.88, 0.49, 0.32], c: [0.12, 0.09, 0.18] },
      speed: 0.45,
      reducedMotion: this.prefs.still,
      simWidth: 480
    })
    this.autoFit = !this.cams[this.scope] || this.savedWidth !== innerWidth
    let prev
    observer = new ResizeObserver(() => {
      this.narrow = innerWidth < 1100
      this.shortWindow = innerHeight < 830
      const el = this.$refs.stage
      this.limits = { w: el.clientWidth, h: el.clientHeight }
      if (this.autoFit && (!prev || prev.window !== innerWidth || prev.height !== innerHeight)) this.fitAll()
      else if (prev && el.clientWidth !== prev.w) {
        this.view.x += (el.clientWidth - prev.w) / 2
        this.view.y += (el.clientHeight - prev.h) / 2
        if (this.current) this.keepVisible(this.current.id)
      }
      prev = { w: el.clientWidth, h: el.clientHeight, window: innerWidth, height: innerHeight }
    })
    observer.observe(this.$refs.stage)
    window.addEventListener('keydown', this.keys)
    window.addEventListener('pagehide', this.persist)
  },
  methods: {
    get(id) {
      return this.book.nodes.find((n) => n.id === id)
    },
    kids(id) {
      return this.book.nodes.filter((n) => n.parent === id)
    },
    desc(id) {
      return depthList(this.book.nodes, id)
    },
    laneNodes(i) {
      return this.kids('')
        .filter((n) => n.lane === i)
        .sort((a, b) => a.x - b.x)
    },
    pathOf(n) {
      return ['全书情节', ...trail(this.book.nodes, n.parent).map((c) => c.name)].join('  ›  ')
    },
    searchNodes(query) {
      return this.book.nodes.filter((n) =>
        [n.name, n.text, n.kind, this.pathOf(n)].join(' ').includes(query.trim())
      )
    },
    boxStyle(r) {
      return { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' }
    },
    cardText(r) {
      if (r.open) return {}
      const chain = r.n.kind === '容器' && !r.mini && r.w >= 268 && r.h >= 158 && this.chainOf(r.n.id).length
      return cardTextStyle(r, this.summary(r), !!chain)
    },
    summary(r) {
      const n = r.n
      if (n.kind !== '容器') return n.text
      const kids = this.kids(n.id)
      if (!kids.length) return n.text || '进入后添加情节'
      return (
        n.text ||
        '含 · ' +
          kids
            .slice(0, 2)
            .map((k) => k.name)
            .join('、')
      )
    },
    highlight(g) {
      return [g.a.n.id, g.b.n.id].some((id) => id === this.hoverId || this.selected.includes(id))
    },
    toggle(list, id) {
      const index = list.indexOf(id)
      if (index < 0) list.push(id)
      else list.splice(index, 1)
    },
    say(msg) {
      clearTimeout(timer)
      this.toast = msg
      timer = setTimeout(() => (this.toast = ''), 2300)
    },
    snapshot() {
      const { book, scope, selected, cams, view, opened, folded, miniViews } = this
      return clone({ book, scope, selected, cams, view, opened, folded, miniViews })
    },
    persist() {
      if (this.preview || this.gesture) return
      try {
        const state = this.snapshot()
        state.cams[this.scope] = state.view
        state.selected = []
        localStorage.setItem(
          storageKey,
          JSON.stringify({ ...state, prefs: this.prefs, savedWidth: innerWidth })
        )
        this.saveLabel = '已保存'
      } catch {
        this.saveLabel = '本次会话'
      }
    },
    save() {
      cancelAnimationFrame(saveFrame)
      saveFrame = requestAnimationFrame(this.persist)
    },
    remember(prev = this.snapshot()) {
      this.undoStack.push(prev)
      if (this.undoStack.length > 45) this.undoStack.shift()
      this.redoStack = []
      this.save()
    },
    history(direction) {
      if (this.preview) return this.cancelPreview()
      const from = direction < 0 ? this.undoStack : this.redoStack
      const to = direction < 0 ? this.redoStack : this.undoStack
      if (!from.length) return
      to.push(this.snapshot())
      this.editing = null
      this.clearSelection()
      this.activeMini = ''
      this.popup = null
      Object.assign(this, from.pop())
      this.multi = this.selected.length > 1
      this.menu = null
      this.say(direction < 0 ? '已撤销' : '已重做')
      this.save()
    },
    clearSelection() {
      this.areaSelection = null
      this.areaFocus = ''
      this.bandSelection = []
      this.popup = null
      this.activeMini = ''
      this.selected = []
      this.multi = false
      this.placing = ''
      this.menu = null
      this.hoverId = ''
    },
    toggleMulti() {
      this.bandSelection = []
      this.areaSelection = null
      this.multi = !this.multi
      this.selected = []
      this.placing = ''
      this.menu = null
    },
    openSide(k) {
      this.side[k] = !this.side[k]
      if (this.narrow) this.side[k === 'left' ? 'right' : 'left'] = false
    },
    inspect(id) {
      this.selected = [id]
      this.multi = false
      this.menu = null
      if (this.focusMode) this.focusMode = false
      if (this.narrow) this.side.left = false
      this.side.right = true
    },
    dismissOutside(e) {
      if (this.activeMini && !e.target.closest('.mini,.open,.menu,.shade,.dock')) this.activeMini = ''
      if (!e.target.closest('.hud-source,.path-pop')) this.popup = null
      if (!e.target.closest('.menu')) this.menu = null
      if (!e.target.closest('aside,.work-head,.shade')) {
        for (const k of ['left', 'right']) if (!this.pins[k] || this.narrow) this.side[k] = false
      }
    },
    focus() {
      this.focusMode = !this.focusMode
    },
    toggleLanes() {
      this.prefs.lanes = !this.prefs.lanes
    },
    centerPoint() {
      const stage = this.$refs.stage
      return {
        x: (stage.clientWidth / 2 - this.view.x) / this.view.z,
        y: (stage.clientHeight / 2 - this.view.y) / this.view.z
      }
    },
    world(e) {
      const r = this.$refs.stage.getBoundingClientRect()
      return {
        x: (e.clientX - r.x - this.view.x) / this.view.z,
        y: (e.clientY - r.y - this.view.y) / this.view.z
      }
    },
    zoomAt(factor, pt = this.centerPoint()) {
      const z = clamp(this.view.z * factor, 0.25, 2.2)
      this.autoFit = false
      this.view = { x: this.view.x + pt.x * (this.view.z - z), y: this.view.y + pt.y * (this.view.z - z), z }
    },
    wheel(e) {
      if (this.gesture) return
      const r = this.layout.map.get(this.activeMini)
      if (r?.inside && contains(r.inside.vp, this.world(e))) {
        return this.miniZoom(r, Math.exp(-e.deltaY * 0.0014), this.world(e))
      }
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        this.autoFit = false
        this.view.x -= e.deltaX || e.deltaY
      } else this.zoomAt(Math.exp(-e.deltaY * 0.0014), this.world(e))
    },
    fitAll(explicit = false) {
      const el = this.$refs.stage
      if (!el) return
      this.autoFit = true
      const width = el.clientWidth
      const floor = explicit === true ? 0.08 : width < 510 ? 0.94 : width < 900 ? 0.85 : 0.8
      this.view = fit(this.layout.box, width, el.clientHeight, floor, this.scope ? 1.25 : 1.24)
    },
    overview() {
      this.closeModal()
      this.opened = this.opened.filter((id) => this.get(id)?.parent !== this.scope)
      this.clearSelection()
      this.$nextTick(() => this.fitAll(true))
    },
    keepVisible(id, center = false) {
      const r = this.layout.map.get(id)
      if (!r) return
      const el = this.$refs.stage
      const z = this.view.z,
        pt = middle(r)
      for (const [axis, w, d] of [
        ['x', el.clientWidth, 'w'],
        ['y', el.clientHeight, 'h']
      ]) {
        const lo = this.view[axis] + r[axis] * z
        const hi = lo + r[d] * z
        const padding = this.layout.tracks.length ? 48 : 18
        if (center || r[d] * z > w - padding - 18) this.view[axis] = w / 2 - pt[axis] * z
        else if (lo < padding) this.view[axis] += padding - lo
        else if (hi > w - 18) this.view[axis] += w - 18 - hi
      }
    },
    fold(id) {
      const node = this.get(id)
      if (node.parent !== this.scope) return this.go(id)
      const old = this.layout.map.get(id)
      const closing = this.opened.includes(id)
      if (!closing) this.restoreViews[id] = clone(this.view)
      this.clearSelection()
      this.toggle(this.opened, id)
      this.$nextTick(() => {
        const next = this.layout.map.get(id)
        if (!next) return
        if (closing && this.restoreViews[id]) {
          this.view = this.restoreViews[id]
          delete this.restoreViews[id]
          return
        }
        if (old) {
          const stage = this.$refs.stage
          const x = middle(old).x * this.view.z + this.view.x
          const cx = stage.clientWidth / 2
          // 在视窗中部展开时，给两侧各留一张故事卡的位置。
          const target = Math.abs(x - cx) < stage.clientWidth * 0.17 ? cx + 10 : x
          this.view.x = target - middle(next).x * this.view.z
        }
        this.keepVisible(id)
      })
    },
    go(id) {
      this.closeModal()
      if (this.preview) this.cancelPreview()
      if (this.scope === id) {
        this.fitAll()
        return
      }
      const old = this.scope
      this.cams[old] = clone(this.view)
      this.scope = id
      this.clearSelection()
      if (this.get(old)?.parent === id) this.selected = [old]
      if (this.narrow) this.side.left = this.side.right = false
      this.$nextTick(() => {
        if (this.cams[id]) {
          this.view = clone(this.cams[id])
          this.autoFit = false
        } else this.fitAll()
      })
    },
    back() {
      this.go(this.get(this.scope)?.parent || '')
    },
    reveal(id) {
      const n = this.get(id)
      if (!n) return
      this.closeModal()
      const top = trail(this.book.nodes, n.id)[0] || n
      for (const a of areaPath(this.book, top.areaId)) this.areaById(a).closed = false
      this.save()
      this.folded = this.folded.filter((k) => k !== n.rowId && k !== n.colId)
      this.clearSelection()
      if (n.parent !== this.scope) this.go(n.parent)
      if (this.narrow) this.side.left = false
      this.selected = [id]
      this.multi = false
      this.$nextTick(() => {
        if (this.view.z < 0.69) this.zoomAt(0.92 / this.view.z)
        this.keepVisible(id, this.$refs.stage.clientWidth < 800 || this.view.x < 0)
        document.querySelector('.tree-line.active')?.scrollIntoView({ block: 'nearest' })
      })
    },
    navigate(name) {
      if (name === '大纲') this.go('')
      else this.show(name)
    },
    show(title) {
      this.popup = null
      this.menu = null
      this.toast = ''
      this.modal = title
    },
    searchAll() {
      this.query = ''
      this.show('跨层搜索')
      this.$nextTick(() => this.$refs.search?.focus())
    },
    readChapter(index) {
      this.chapter = index
      this.show('正文')
    },
    closeModal() {
      this.modal = ''
      this.menu = null
    },
    inspectLine(group) {
      this.relationsToView = group.edges.map((e) => e.id)
      this.show('故事关系')
    },
    removeEdge(edge) {
      this.remember()
      this.book.edges = this.book.edges.filter((e) => e.id !== edge.id)
      this.closeModal()
    },
    setField(n, key, value) {
      if (!n) return
      if (key === 'name') value = value.trim() || n.name
      if (n[key] === value) return
      this.remember()
      if (key === 'text' && n.html) delete n.html
      if (key === 'col') n.bound = value !== -1
      n[key] = value
    },
    editField(n, key, e) {
      if (this.multi || this.placing || e.target.closest('button,.inline')) return
      if (key === 'text') return this.write(n.id)
      this.selected = [n.id]
      this.beginName(n)
    },
    beginName(n, fresh = false, area = false) {
      this.editing = { id: n.id, key: 'name', value: n.name, fresh, area }
      this.$nextTick(() => {
        const input = document.querySelector('input.inline')
        input?.focus({ preventScroll: true })
        input?.select()
      })
    },
    nameKey(e) {
      if (e.isComposing || e.keyCode === 229) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && this.editing?.fresh && !e.shiftKey) {
        const { area, id, value } = this.editing
        if (value === (area ? this.areaById(id) : this.get(id))?.name) {
          e.preventDefault()
          return this.history(-1)
        }
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        this.commitInline()
      } else if (e.key === 'Escape') this.editing = null
    },
    commitInline() {
      if (!this.editing) return
      const { id, value, fresh, area } = this.editing
      const n = area ? this.areaById(id) : this.get(id)
      this.editing = null
      const name = value.trim()
      if (!n || !name || name === n.name) return
      if (!fresh) this.remember()
      n.name = name
      if (area) n.sample = false
      this.save()
    },
    write(id) {
      const n = this.get(id)
      this.form = { id, name: n.name }
      this.show('展开编辑')
      this.$nextTick(() => {
        const el = this.$refs.rich
        if (n.html) el.innerHTML = safeRich(n.html)
        else el.innerText = n.text
        el.focus()
      })
    },
    format(cmd) {
      const el = this.$refs.rich
      el.focus()
      if (cmd === 'link') {
        const val = window.getSelection().toString() || '情节名称'
        document.execCommand('insertText', false, '[[' + val + ']]')
      } else document.execCommand(cmd, false, cmd === 'hiliteColor' ? '#ffde93' : null)
    },
    paste(e) {
      document.execCommand('insertText', false, e.clipboardData.getData('text/plain'))
    },
    followLink(e) {
      if (!e.ctrlKey) return
      const pos = document.caretRangeFromPoint(e.clientX, e.clientY)
      if (!pos) return
      const body = pos.startContainer.textContent
      for (const match of body.matchAll(/\[\[([^\]]+)\]\]/g)) {
        if (pos.startOffset < match.index || pos.startOffset > match.index + match[0].length) continue
        const peer = this.book.nodes.find((n) => n.name === match[1])
        if (!peer) return this.say('找不到同名情节')
        this.saveText()
        this.reveal(peer.id)
        break
      }
    },
    saveText() {
      const n = this.get(this.form.id),
        el = this.$refs.rich
      this.remember()
      n.name = this.form.name.trim() || n.name
      n.text = el.innerText
      n.html = safeRich(el.innerHTML)
      this.closeModal()
    },
    place(kind) {
      const host = kind === '容器' ? this.activeMini : ''
      const cancel = kind === '容器' && this.drawingContainer
      this.clearSelection()
      if (cancel) return
      this.activeMini = host
      this.placing = kind
    },
    addAt(kind, pt, host = null) {
      if (this.preview || this.gesture || !this.types[kind]) return
      if (kind === '容器') {
        this.activeMini = host?.n.id || ''
        return this.place(kind)
      }
      this.remember()
      const target = host ? this.childPoint(pt, host) : pt
      if (host) this.miniViews[host.n.id] = clone(host.inside.cam)
      const parent = host?.n.id || this.scope
      const tags = parent ? {} : hitBands(this.layout.bands, pt)
      const n = {
        id: uid(),
        kind,
        name: '新' + kind,
        text: '',
        parent,
        ...tags,
        col: -1,
        lane: this.get(parent)?.lane ?? 0
      }
      const off = this.layout.offset(n)
      n.x = target.x - cardW / 2 - off.x
      n.y = target.y - (kind === '文本框' ? 78 : cardH) / 2 - off.y
      if (!parent) n.areaId = ownerAt(this.book, n)
      this.book.nodes.push(n)
      this.clearSelection()
      if (host) this.activeMini = host.n.id
      this.selected = [n.id]
      this.beginName(n, true)
    },
    group(prompts) {
      const nodes = this.selected.map(this.get)
      if (nodes.length < 2 || nodes.some((n) => !n || n.parent !== this.scope))
        return this.say('请选择当前层的至少两个模块')
      if (prompts) {
        this.form = { name: '', text: '' }
        this.show('命名并收起')
        this.$nextTick(() => this.$refs.groupName.select())
      } else this.makeGroup(false)
    },
    makeGroup(collapsed) {
      const title = collapsed ? this.form.name.trim() : '未命名容器'
      if (!title) return this.say('请填写容器名称')
      const group = this.selected.map((id) => this.layout.map.get(id))
      if (group.some((r) => !r || r.insideId)) return this.say('请重新选择当前层的模块')
      const b = bounds(group)
      this.wrapNodes(group, { x: b.x - 19, y: b.y - 61, w: b.w + 38, h: b.h + 72 }, title, collapsed)
      this.say(collapsed ? '已收起这段情节' : '已原地成组 · 双击标题可命名')
    },
    drawGroup(frame, ids, host) {
      const plane = host ? host.inside.items : this.layout.rects
      const group = plane.filter((r) => ids.includes(r.n.id))
      const compact = !!host || frame.w < 220 || frame.h < 124
      const n = this.wrapNodes(group, frame, '新容器', compact, true, host)
      this.beginName(n, true)
    },
    wrapNodes(group, frame, name, collapsed, drawn = false, host = null) {
      this.remember()
      const first = group[0]?.n
      const parentId = host?.n.id || this.scope
      const parent = {
        id: uid(),
        kind: '容器',
        name,
        text: !drawn && collapsed ? this.form.text : '',
        parent: parentId,
        lane: first?.lane ?? this.get(parentId)?.lane ?? 0,
        col: first?.col ?? -1,
        x: frame.x,
        y: frame.y,
        free: true
      }
      if (drawn && collapsed) Object.assign(parent, { w: frame.w, h: frame.h })
      else Object.assign(parent, { openW: frame.w, openH: frame.h })
      if (drawn) parent.drawn = true
      if (!parentId) {
        if (first) {
          for (const key of ['areaId', 'rowId', 'colId']) {
            if (group.every((r) => r.n[key] === first[key])) parent[key] = first[key] || ''
          }
        } else {
          Object.assign(parent, hitBands(this.layout.bands, middle(frame)))
          parent.areaId = ownerAt(this.book, parent)
        }
      }
      if (host) this.miniViews[parentId] = clone(host.inside.cam)
      for (const r of group) {
        r.n.savedBands = { rowId: r.n.rowId || '', colId: r.n.colId || '' }
        r.n.rowId = r.n.colId = ''
        r.n.parent = parent.id
        r.n.x = r.x - frame.x - (drawn ? 0 : 19)
        r.n.y = r.y - frame.y - (drawn ? 0 : 61)
      }
      // 用成员转入后的分栏偏移校准。展开过的成员离开时，原栏可能回到常规宽度。
      const d = this.layout.offset(parent)
      parent.x -= d.x
      parent.y -= d.y
      this.book.nodes.push(parent)
      if (!drawn) this.miniViews[parent.id] = { x: 17, y: 11, z: 1 }
      if (!collapsed) {
        this.opened.push(parent.id)
        if (drawn && first) {
          const b = bounds(this.layout.map.get(parent.id).inside.items)
          // 有余量就保留屏幕上的原位，否则仅缩放小画布，外框始终按框选尺寸。
          const fits = b.x >= 6 && b.y >= 54 && b.x + b.w <= frame.w - 6 && b.y + b.h <= frame.h - 6
          this.miniViews[parent.id] = fits
            ? { x: -2, y: -50, z: 1 }
            : fit(b, frame.w - 4, frame.h - 52, 0.01, 1)
        }
      }
      this.autoFit = false
      this.clearSelection()
      if (host) this.activeMini = parentId
      this.selected = [parent.id]
      this.closeModal()
      return parent
    },
    askDissolve() {
      if (this.current?.kind !== '容器') return
      if (this.current.parent !== this.scope) return this.say('请先进入所属层再解散')
      if (this.keepNote) this.show('解散容器')
      else this.dissolve()
    },
    dissolve() {
      const n = this.current
      const kids = this.kids(n.id)
      const keep = this.keepNote
      this.remember()
      const minX = Math.min(0, ...kids.map((c) => c.x)),
        minY = Math.min(0, ...kids.map((c) => c.y))
      const outer = this.layout.map.get(n.id)
      for (const k of kids) {
        k.parent = n.parent
        if (!k.parent && !k.areaId) k.areaId = n.areaId
        if (k.savedBands) {
          for (const key of ['rowId', 'colId'])
            k[key] = this.rawBand(k.savedBands[key]) ? k.savedBands[key] : ''
          delete k.savedBands
        }
        k.x += outer.x + (n.drawn ? 0 : 19 - minX)
        k.y += outer.y + (n.drawn ? 0 : 61 - minY)
      }
      delete this.miniViews[n.id]
      this.opened = this.opened.filter((id) => id !== n.id)
      if (keep) {
        n.kind = '便签'
        n.y -= cardH + 14
        delete n.w
        delete n.h
        delete n.free
      } else this.book.nodes = this.book.nodes.filter((k) => k.id !== n.id)
      // 先让所有成员回到原栏，再一次性扣除实际让位。展开的子容器会改变整行与整列的宽高。
      const restored = this.layout
      for (const k of kids) {
        const r = restored.map.get(k.id)
        if (r) {
          k.x -= r.x - k.x
          k.y -= r.y - k.y
        }
      }
      this.clearSelection()
      this.closeModal()
      this.say('已解散，内部模块与关系已保留')
    },
    confirmAction() {
      if (this.modal === '恢复初始故事') {
        Object.assign(this, initial(), { restoreViews: {}, editing: null })
        this.undoStack = []
        this.redoStack = []
        this.preview = null
        this.side = { left: false, right: false }
        this.$nextTick(this.fitAll)
      } else {
        this.remember()
        const ids = new Set([this.current.id, ...this.desc(this.current.id).map((n) => n.id)])
        this.book.nodes = this.book.nodes.filter((n) => !ids.has(n.id))
        this.book.edges = this.book.edges.filter((e) => !ids.has(e.a) && !ids.has(e.b))
        this.opened = this.opened.filter((id) => !ids.has(id))
      }
      this.clearSelection()
      this.closeModal()
      this.save()
    },
    previewTidy() {
      if (this.preview) return this.cancelPreview()
      if (!this.scope && this.matrices.length && this.selected.length <= 1) {
        const m = this.bandTargets[0]?.matrix || this.gridOfCurrent
        if (!m && this.matrices.length > 1) return this.manage()
        return this.tidyMatrix(m || this.matrices[0].id)
      }
      const snapshot = this.snapshot()
      const only = this.selected.length > 1 ? this.selected : []
      const nodes = this.kids(this.scope)
      const fixed = nodes.filter(
        (n) => n.fixed || (only.length && !only.includes(n.id)) || (!this.scope && (n.rowId || n.colId))
      )
      const taken = fixed.map((n) => ({ x: n.x, y: n.y }))
      let changes = 0
      for (const [i, n] of nodes.entries()) {
        if (fixed.includes(n)) continue
        const x = (i % 4) * pitch
        let y = Math.floor(i / 4) * rowH
        while (taken.some((p) => Math.abs(p.x - x) < cardW && Math.abs(p.y - y) < cardH)) y += rowH
        taken.push({ x, y })
        if (n.x !== x || n.y !== y) {
          changes++
          n.x = x
          n.y = y
        }
      }
      this.preview = { snapshot, changes }
      this.fitAll()
    },
    cancelPreview() {
      if (!this.preview) return
      Object.assign(this, this.preview.snapshot)
      this.preview = null
    },
    applyPreview() {
      this.remember(this.preview.snapshot)
      this.preview = null
      this.clearSelection()
      this.say('整理已应用，可撤销')
    },
    nodeMenu(e, n) {
      if (this.preview) return
      this.clearSelection()
      this.selected = [n.id]
      this.menu = {
        node: n,
        x: Math.min(innerWidth - 206, e.clientX),
        y: Math.max(8, Math.min(innerHeight - 280, e.clientY))
      }
    },
    blankMenu(e) {
      if (this.preview) return
      this.menu = {
        at: this.world(e),
        x: Math.min(innerWidth - 206, e.clientX),
        y: Math.max(8, Math.min(innerHeight - 390, e.clientY))
      }
    },
    // 拖动过程留在内存中。仅在松手时保存一次，可用 Esc 恢复原状态。
    drag(e, mode, onMove, onEnd) {
      cancelDrag?.()
      const id = e.pointerId
      const start = { x: e.clientX, y: e.clientY }
      let moved = false
      const move = (ev) => {
        if (ev.pointerId !== id) return
        const x = ev.clientX - start.x,
          y = ev.clientY - start.y
        if (!moved && Math.hypot(x, y) < 4) return
        moved = true
        this.gesture = mode
        onMove(x, y, ev)
      }
      const finish = (ev, cancel = false) => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', finish)
        window.removeEventListener('pointercancel', cancelNow)
        window.removeEventListener('blur', cancelNow)
        cancelDrag = null
        this.gesture = ''
        onEnd?.(moved, cancel, ev)
        this.save()
      }
      const cancelNow = () => finish(e, true)
      cancelDrag = cancelNow
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', finish)
      window.addEventListener('pointercancel', cancelNow)
      window.addEventListener('blur', cancelNow)
    },
    resizePane(e, key) {
      const w = this.widths[key]
      this.drag(
        e,
        'pane',
        (x) => (this.widths[key] = clamp(w + (key === 'left' ? x : -x), key === 'left' ? 192 : 264, 420))
      )
    },
    stageDown(e) {
      if (e.button === 2 || this.preview) return
      this.lastBand = ''
      if (['横栏', '纵栏'].includes(this.placing)) return this.drawBand(e)
      if (this.placing) {
        this.addAt(this.placing, this.world(e))
        return
      }
      this.bandSelection = []
      if (this.multi || e.shiftKey) {
        this.multi = true
        this.areaSelection = null
        const start = this.world(e),
          prior = e.shiftKey ? [...this.selected] : []
        this.drag(
          e,
          'select',
          (x, y, ev) => {
            const p = this.world(ev)
            const box = {
              x: Math.min(start.x, p.x),
              y: Math.min(start.y, p.y),
              w: Math.abs(p.x - start.x),
              h: Math.abs(p.y - start.y)
            }
            this.marquee = box
            const hits = this.layout.rects
              .filter((r) => !r.insideId && contains(box, middle(r)))
              .map((r) => r.n.id)
            this.selected = [...new Set([...prior, ...hits])]
          },
          (moved, cancel) => {
            const picked = this.areaDraft
            this.marquee = null
            if (!moved || cancel) this.selected = prior
            else if (picked && (picked.bands.length || picked.groups.length)) {
              this.bandSelection = picked.bands
              this.areaSelection = picked
            }
          }
        )
      } else {
        this.clearSelection()
        const v = clone(this.view)
        this.drag(
          e,
          'pan',
          (x, y) => {
            this.autoFit = false
            this.view.x = v.x + x
            this.view.y = v.y + y
          },
          (_, cancel) => {
            if (cancel) this.view = v
          }
        )
      }
    },
    startLink(e, r, dir) {
      if (this.preview) return
      const pt = this.world(e)
      this.drag(
        e,
        'link',
        (x, y, ev) => {
          const p = this.world(ev)
          this.linkDraft = 'M' + pt.x + ' ' + pt.y + ' L' + p.x + ' ' + p.y
        },
        (moved, cancel, ev) => {
          this.linkDraft = ''
          if (!moved || cancel) return
          const target = document.elementFromPoint(ev.clientX, ev.clientY)
          const id = target?.closest('[data-id]')?.dataset.id
          if (!id || r.n.id === id) return this.say('请将连线拖至另一张卡片')
          const to = this.dirs.find((d) => target.classList.contains(d)) || ''
          const edge = { id: uid(), a: r.n.id, b: id, from: dir, to, type: '因果', label: '' }
          this.remember()
          this.book.edges.push(edge)
          this.inspectLine({ edges: [edge] })
        }
      )
    },
    escape() {
      if (this.popup?.paths && !this.gesture) {
        this.popup = null
        this.hoverId = ''
        return
      }
      if (cancelDrag) return cancelDrag()
      if (this.modal) return this.closeModal()
      if (this.menu) {
        this.menu = null
        return
      }
      if (this.preview) return this.cancelPreview()
      if (this.activeMini || this.bandSelection.length || this.multi || this.placing)
        return this.clearSelection()
      if (this.focusMode) return this.focus()
      if (this.side.right) {
        this.side.right = false
        return
      }
      if (this.selected.length) return this.clearSelection()
      if (this.scope) this.back()
    },
    keys(e) {
      if (e.key === 'Escape') {
        if (!e.target.closest('#lab')) this.escape()
        return
      }
      if (this.modal || this.gesture || e.target.closest('input,textarea,select,[contenteditable=true]'))
        return
      if (this.preview) return
      if (e.ctrlKey || e.metaKey) {
        const key = e.key.toLowerCase()
        if (!['g', 'k', 'y', 'z'].includes(key)) return
        e.preventDefault()
        if (key === 'k') this.searchAll()
        else if (key === 'g') {
          if (!e.shiftKey && (this.areaSelection || this.bandSelection.length)) this.packSelection()
          else e.shiftKey ? this.askDissolve() : this.group(false)
        } else this.history(key === 'y' || e.shiftKey ? 1 : -1)
      } else if (e.key.toLowerCase() === 'f') this.focus()
      else if (e.key === 'Delete' && this.current) this.show('移除模块')
    }
  }
})
app.mount('#root')
