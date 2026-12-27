// 与原版 OutlineCanvas.vue 和 outline-paper.css 的出现、离开节奏保持一致。
// 画布中的卡片与 SVG 连线是兄弟节点，收起时把旧视口的内容留在无交互的过渡层。
const interior = (world, id) =>
  [...world.querySelectorAll('[data-inside]')].filter((el) => el.dataset.inside === id)
const active = new Map()
function cancel(id) {
  const entry = active.get(id)
  if (!entry) return
  clearTimeout(entry.timer)
  entry.layer?.remove()
  entry.animations?.forEach((a) => a.cancel())
  active.delete(id)
}
function clear() {
  for (const id of active.keys()) cancel(id)
}
function appear(world, id) {
  const animations = []
  let i = 0
  for (const el of interior(world, id)) {
    const card = el.classList.contains('mini')
    // 使用独立的 translate 与 scale，保留小画布自身的缩放。
    const frames = card
      ? [
          { opacity: 0, translate: '0 8px', scale: '.97' },
          { opacity: 1, translate: '0 0', scale: '1' }
        ]
      : [{ opacity: 0 }, { opacity: 1 }]
    animations.push(
      el.animate(frames, {
        duration: 210,
        delay: card ? Math.min(i++, 6) * 24 : 48,
        easing: 'cubic-bezier(.22,1,.36,1)',
        fill: 'backwards'
      })
    )
  }
  active.set(id, { animations, timer: setTimeout(() => cancel(id), 380) })
}
function vanish(world, effects, id, vp) {
  const children = interior(world, id)
  if (!children.length) return
  const layer = document.createElement('div'),
    clip = document.createElement('div'),
    origin = document.createElement('div')
  layer.className = 'mini-ghost'
  layer.style.transform = world.style.transform
  Object.assign(clip.style, {
    position: 'absolute',
    overflow: 'hidden',
    transformOrigin: 'center top',
    left: vp.x + 'px',
    top: vp.y + 'px',
    width: vp.w + 'px',
    height: vp.h + 'px'
  })
  Object.assign(origin.style, { position: 'absolute', left: -vp.x + 'px', top: -vp.y + 'px' })
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('class', 'wires')
  svg.setAttribute('width', 1)
  svg.setAttribute('height', 1)
  origin.append(svg)
  for (const el of children) {
    const copy = el.cloneNode(true)
    copy.removeAttribute('data-inside')
    copy.removeAttribute('data-id')
    copy.removeAttribute('clip-path')
    copy.classList.remove('chosen')
    if (el instanceof SVGElement) svg.append(copy)
    else origin.append(copy)
  }
  clip.append(origin)
  layer.append(clip)
  effects.append(layer)
  clip.animate(
    [
      { opacity: 1, transform: 'none' },
      { opacity: 0, transform: 'translateY(6px) scale(.97)' }
    ],
    { duration: 180, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' }
  )
  active.set(id, { layer, timer: setTimeout(() => cancel(id), 190) })
}
export const miniMotion = {
  computed: {
    visibleMini() {
      return {
        scope: this.scope,
        frames: new Map(this.layout.rects.filter((r) => r.open).map((r) => [r.n.id, r.inside.vp]))
      }
    }
  },
  watch: {
    visibleMini(next, prev) {
      const { world, effects } = this.$refs
      if (
        !world ||
        !effects ||
        next.scope !== prev.scope ||
        matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        clear()
        return
      }
      for (const [id, vp] of prev.frames) {
        if (next.frames.has(id)) continue
        cancel(id)
        if (this.get(id)?.kind === '容器') vanish(world, effects, id, vp)
      }
      for (const id of next.frames.keys()) {
        if (prev.frames.has(id)) continue
        cancel(id)
        this.$nextTick(() => {
          if (this.visibleMini.frames.has(id) && this.$refs.world === world) {
            cancel(id)
            appear(world, id)
          }
        })
      }
    }
  },
  beforeUnmount: clear
}
