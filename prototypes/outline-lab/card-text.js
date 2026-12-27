import { outlineDraftCardLayout } from '../../src/components/outline/card-layout.js'

const kinds = {
  事件: 'event',
  容器: 'event',
  引用: 'cite',
  便签: 'note',
  章节: 'anchor',
  卷: 'volume',
  文本框: 'note'
}
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const cache = new Map()

export function cardTextStyle(r, body, chain = false) {
  const w = Math.floor(r.w / (r.z || 1) + 0.001),
    h = Math.floor(r.h / (r.z || 1) + 0.001)
  const { kind, name: title } = r.n
  const key = JSON.stringify([w, h, kind, title, body, chain])
  if (cache.has(key)) return cache.get(key)
  const group = kind === '容器'
  const border = group ? 2 : 0
  const reserve = chain ? 34 : 0
  const short = h < 95
  const layout = outlineDraftCardLayout(
    { w: w - border, h: h - border - reserve },
    { kind: kinds[kind], title, summary: body }
  )
  const padX = clamp(layout.padX, 8, 22),
    padY = short ? 4 : Math.min(layout.padY, 16)
  const meta = short ? 16 : clamp(layout.metaLine + 6, 19, 28)
  const gap = short ? 2 : clamp(Math.round(layout.gapTop * 0.6), 3, 8)
  const room = h - border - reserve - 2 * padY - meta - 2 * gap
  const titleWidth = Math.max(46, w - 2 * padX - (group ? 53 : 0))
  const titleSize = clamp(
    Math.min(layout.titleFont + 1.5, titleWidth / Math.min(4, Math.max(1, title.length))),
    13,
    30
  )
  const titleLine = Math.ceil(titleSize * 1.35)
  const lines = clamp(Math.min(layout.titleLines, Math.floor((room - (body ? 16 : 0)) / titleLine)), 1, 2)
  const remaining = room - lines * titleLine
  let font = clamp(layout.bodyFont, 11.5, 20)
  const widest = Math.max(
    ...(body || '')
      .trim()
      .split('\n')
      .map((s) => s.length)
  )
  const balanced = (w - 2 * padX - border - 2) / Math.max(widest, 1)
  if (balanced >= font * 0.82 && balanced >= 12.5) font = Math.min(font, Math.floor(balanced * 10) / 10)
  let line = Math.ceil(font * 1.41)
  // 摘要只画完整行。少量余量优先用于行间距，过矮时保留标题，悬停仍可读到全文。
  const expected = body
    ? body
        .trim()
        .split('\n')
        .reduce((n, s) => n + Math.max(1, Math.ceil((s.length * font) / (w - 2 * padX - 3))), 0)
    : 0
  if (expected && remaining / expected >= 15) {
    line = Math.min(line, Math.floor(remaining / expected))
    font = Math.min(font, Math.floor((line / 1.29) * 10) / 10)
  }
  const count = body ? Math.max(0, Math.floor(remaining / line)) : 0
  const style = {
    '--card-px': padX + 'px',
    '--card-py': padY + 'px',
    '--card-gap': gap + 'px',
    '--card-meta': meta + 'px',
    '--card-meta-font': clamp(layout.metaFont + 1.7, 10.5, 15) + 'px',
    '--card-title': titleSize + 'px',
    '--title-line': titleLine + 'px',
    '--title-lines': lines,
    '--card-body': font + 'px',
    '--body-line': line + 'px',
    '--body-lines': count,
    '--body-show': count ? '-webkit-box' : 'none',
    '--card-justify': !chain && (!count || remaining - expected * line > h * 0.19) ? 'center' : 'flex-start',
    '--kind-size': group && w < 164 ? '0px' : 'var(--card-meta-font)'
  }
  if (cache.size > 480) cache.clear()
  cache.set(key, style)
  return style
}
