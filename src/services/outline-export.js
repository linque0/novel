import { EVENT_ROLES } from '../components/skins/latent/outline/canvas-model.js'
import { saveTextFile } from './fileio.js'

const KIND_LABELS = {
  event: '事件',
  note: '便签',
  cite: '引用',
  anchor: '章节',
  volume: '卷',
  container: '容器',
  textbox: '文本'
}

const SHAPE_PALETTE = {
  process: { fill: '#f5f7f6', stroke: '#b8c9cb' },
  diamond: { fill: '#f6f1e4', stroke: '#c8ba99' },
  para: { fill: '#edf3f5', stroke: '#aebfc9' },
  ellipse: { fill: '#edf2e9', stroke: '#b3c2aa' }
}

const KIND_PALETTE = {
  note: { fill: '#f3ead5', stroke: '#d6c59d', ink: '#292d35', muted: '#5c584e' },
  cite: { fill: '#e7e9f1', stroke: '#bfc6d9', ink: '#292d35', muted: '#53575f' },
  anchor: { fill: '#e7ede8', stroke: '#b7cbbd', ink: '#292d35', muted: '#53575f' },
  volume: { fill: '#294c48', stroke: '#395a50', ink: '#f7f5e7', muted: '#c8d6cd' },
  textbox: { fill: 'transparent', stroke: '#8ea095', ink: '#292d35', muted: '#5b6069' }
}

const STATUS_LABELS = {
  done: '已完成',
  writing: '进行中',
  revise: '待修改',
  planned: '待展开'
}

const STATUS_COLORS = {
  done: '#78977b',
  writing: '#b29a65',
  revise: '#b58f86',
  planned: '#b8bfa9'
}

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function hexToRgb(hex, fallback = [110, 140, 121]) {
  const m = String(hex || '').trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (!m) return fallback
  const raw = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1]
  return [parseInt(raw.slice(0, 2), 16), parseInt(raw.slice(2, 4), 16), parseInt(raw.slice(4, 6), 16)]
}

function rgba(hex, alpha, fallback) {
  const [r, g, b] = hexToRgb(hex, fallback)
  return `rgba(${r},${g},${b},${alpha})`
}

function charWidthUnits(ch) {
  const code = ch.charCodeAt(0)
  if (code <= 0x20) return 0.34
  if (code < 0x7f) return /[A-ZMW@]/.test(ch) ? 0.68 : /[ilI1.,:;|!'` ]/.test(ch) ? 0.34 : 0.56
  return 1.0
}

/**
 * 纯 JS CJK/英文混排自动折行：不依赖 DOM 测量，SVG/PNG/PDF 跨端一致。
 */
export function wrapTextLines(text, maxWidthPx, fontSize = 12, maxLines = 6) {
  const clean = String(text || '').replace(/\r\n/g, '\n').trim()
  if (!clean || maxWidthPx <= 12 || maxLines <= 0) return []
  const limit = Math.max(2, maxWidthPx / Math.max(8, fontSize))
  const lines = []
  const paragraphs = clean.split('\n')
  for (let p = 0; p < paragraphs.length; p++) {
    const para = paragraphs[p].trim()
    if (!para) continue
    let cur = ''
    let units = 0
    for (const ch of para) {
      const w = charWidthUnits(ch)
      if (units + w > limit && cur) {
        lines.push(cur)
        if (lines.length >= maxLines) break
        cur = ch === ' ' ? '' : ch
        units = ch === ' ' ? 0 : w
      } else {
        cur += ch
        units += w
      }
    }
    if (lines.length >= maxLines) break
    if (cur) {
      lines.push(cur)
      if (lines.length >= maxLines) break
    }
  }
  if (lines.length > maxLines) lines.length = maxLines
  const totalNonEmpty = paragraphs.filter((x) => x.trim()).join('')
  const joinedLen = lines.join('').length
  if (lines.length === maxLines && totalNonEmpty.length > joinedLen + 1) {
    const last = lines[maxLines - 1]
    lines[maxLines - 1] = last.length > 1 ? `${last.slice(0, -1)}…` : '…'
  }
  return lines
}

function computeExportBounds(nodes, edges, junctions, padding = 48) {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  const eat = (x, y, w = 0, h = 0) => {
    if (![x, y, w, h].every(Number.isFinite)) return
    x0 = Math.min(x0, x)
    y0 = Math.min(y0, y)
    x1 = Math.max(x1, x + w)
    y1 = Math.max(y1, y + h)
  }
  for (const n of nodes) {
    if (n?.rect) eat(n.rect.x, n.rect.y, n.rect.w, n.rect.h)
  }
  for (const e of edges) {
    if (e.a) eat(e.a.x - 10, e.a.y - 10, 20, 20)
    if (e.b) eat(e.b.x - 10, e.b.y - 10, 20, 20)
    for (const p of e.pts || []) eat(p.x - 8, p.y - 8, 16, 16)
    for (const p of e.samples || []) eat(p.x - 8, p.y - 8, 16, 16)
    if (e.c1) eat(e.c1.x - 8, e.c1.y - 8, 16, 16)
    if (e.c2) eat(e.c2.x - 8, e.c2.y - 8, 16, 16)
    if (e.mid && (e.label || e.status === 'blocked')) {
      const text = e.status === 'blocked' ? '路径受阻' : e.label
      const lw = Math.max(64, text.length * 13 + 24)
      eat(e.mid.x - lw / 2, e.mid.y - 34, lw, 30)
    }
  }
  for (const j of junctions) {
    eat(j.x - 12, j.y - 12, 24, 24)
    if (j.label) {
      const lw = Math.max(48, j.label.length * 12 + 24)
      eat(j.x - lw / 2, j.y - 34, lw, 28)
    }
  }
  if (!Number.isFinite(x0)) return { x: 0, y: 0, w: 800, h: 500 }
  return {
    x: Math.floor(x0 - padding),
    y: Math.floor(y0 - padding),
    w: Math.max(240, Math.ceil(x1 - x0 + padding * 2)),
    h: Math.max(180, Math.ceil(y1 - y0 + padding * 2))
  }
}

function renderSectionNode(n, dark) {
  const { x, y, w, h } = n.rect
  const section = n.kind === 'container'
  const open = section && n.expanded
  const role = EVENT_ROLES[n.shape] || EVENT_ROLES.process
  const color = dark ? 'dark' : 'light'
  const accent = section ? rgba(n.color, 1) : n.kind === 'event' ? role[color] :
    ({ note: dark ? '#e5be76' : '#96621a', cite: dark ? '#8ca7e0' : '#4b6396',
      anchor: dark ? '#79bfa3' : '#36735a', volume: dark ? '#d9cfc0' : '#796345' })[n.kind]
  const ink = dark ? '#f6f3fc' : '#2d2a36'
  const muted = dark ? '#c5bfce' : '#514d5c'
  const fill = dark ? '#201d2d' : '#fcfaf6'
  const rule = dark ? '#494356' : '#d6d1cb'
  const rows = []
  function text(value, left, baseline, size, paint, weight = 400) {
    if (value && baseline <= h - 4) {
      rows.push(`<text x="${left}" y="${baseline}" font-size="${size}" font-weight="${weight}" fill="${paint}">${esc(value)}</text>`)
    }
  }
  const line = (s, width, size) => wrapTextLines(s, width, size, 1)[0]
  if (n.kind === 'textbox') {
    const lines = wrapTextLines(n.summary || n.title, w - 24, 17, Math.floor(h / 22))
    lines.forEach((s, i) => text(s, 12, 21 + 22 * i, 17, ink, 500))
  } else if (open) {
    rows.push(`<rect width="${w}" height="${h}" rx="16" fill="${accent}" fill-opacity=".09" stroke="${accent}" stroke-opacity=".65"/>`)
    rows.push(`<path d="M0 34H${w}" stroke="${rule}"/><circle cx="16" cy="17" r="4" fill="${accent}"/>`)
    text(line(n.title, w - 105, 13), 28, 22, 13, ink, 500)
    text(`${n.progress?.done || 0}/${n.progress?.total || 0}`, w - 66, 22, 11, muted)
  } else {
    rows.push(`<rect width="${w}" height="${h}" rx="12" fill="${fill}" fill-opacity=".94" stroke="${rule}"/>`)
    if (n.kind === 'volume') {
      rows.push(`<rect x="4" y="4" width="${w - 8}" height="${h - 8}" rx="9" fill="none" stroke="${rule}"/>`)
    } else if (n.kind === 'note') {
      rows.push(`<rect x="14" width="${w - 28}" height="2" rx="1" fill="${accent}"/>`)
    } else {
      rows.push(`<rect y="12" width="3" height="${h - 24}" rx="1.5" fill="${accent}"/>`)
    }
    const label = section ? `${n.progress?.done || 0}/${n.progress?.total || 0} 事件` :
      n.kind === 'event' ? role.label : KIND_LABELS[n.kind]
    text(label, 13, 19, 11, section ? muted : accent, 500)
    if (n.kind === 'event' || n.kind === 'anchor') {
      rows.push(`<circle cx="45" cy="15" r="3" fill="${STATUS_COLORS[n.status] || '#b8bfa9'}"/>`)
      text(line(n.association || STATUS_LABELS[n.status], w - 68, 10), 56, 19, 10, muted)
    }
    let cursor = h < 50 ? 18 : 39
    if (h < 50) rows.splice(2)
    const titles = wrapTextLines(n.title, w - 24, 13.5, h < 80 || section ? 1 : 2)
    for (const title of titles) {
      text(title, 13, cursor, 13.5, ink, 500)
      cursor += 18
    }
    const tags = n.tags?.length && h >= 96 ? n.tags.join('  ·  ') : ''
    const count = Math.max(0, Math.floor((h - cursor + (tags ? 0 : 12)) / 17))
    const lines = wrapTextLines(n.summary, w - 25, 11.5, section ? 1 : count)
    lines.forEach((s, i) => text(s, 13, cursor + 17 * i, 11.5, muted))
    if (tags) text(line(tags, w - 26, 10), 13, h - 8, 10, muted)
    if (section && n.progress?.pct) {
      rows.push(`<rect x="12" y="${h - 2}" width="${(w - 24) * n.progress.pct / 100}" height="2" fill="${accent}"/>`)
    }
  }
  return `<g transform="translate(${x},${y})" data-kind="${esc(n.kind)}">${rows.join('')}</g>`
}

function renderFreeLaneSvg(n, theme) {
  const { x, y, w, h } = n.rect
  const color = n.color || '#6e8c79'
  const preset = n.containerPreset || (n.laneHeader === 'top' ? 'lane-v' : n.laneHeader === 'box' ? 'box' : 'lane-h')
  if (preset !== 'lane-h') {
    return renderGridContainerSvg(n, theme)
  }
  const dark = theme.dark !== false
  const fill = dark ? 'rgba(28,24,41,0.88)' : rgba(color, 0.06, [110, 140, 121])
  const sideFill = dark ? 'rgba(255,255,255,0.025)' : rgba(color, 0.09)
  const stroke = dark ? 'rgba(255,255,255,0.18)' : rgba(color, 0.45)
  const divider = dark ? 'rgba(255,255,255,0.11)' : rgba(color, 0.28)
  const titleColor = dark ? '#ffffff' : '#24352f'
  const mutedColor = dark ? '#d2c6dd' : '#5e6f68'
  const clipId = `clip-lane-${esc(n.id)}`
  const title = n.title || '容器'
  const progress = n.progress || { total: 0, done: 0, pct: 0 }
  const countText = progress.total ? `${progress.done}/${progress.total}` : (n.chapter || '')
  const rx = n.expanded ? 22 : 16
  const out = []

  out.push(`<g data-export-node="${esc(n.id)}" data-lane-free="1"${n.expanded ? '' : ' data-lane-collapsed="1"'}>`)
  out.push(`<defs><clipPath id="${clipId}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" ry="${rx}"/></clipPath></defs>`)
  out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" ry="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="1.25"/>`)

  if (!n.expanded) {
    out.push(`<g clip-path="url(#${clipId})">`)
    out.push(`<rect x="${x}" y="${y + 12}" width="3.5" height="${Math.max(12, h - 24)}" rx="1.75" fill="${esc(color)}"/>`)
    out.push(`<text x="${x + 22}" y="${y + h / 2 + 5}" font-size="16" font-weight="500" font-family="'Noto Serif SC','Songti SC',serif" fill="${titleColor}">${esc(title)}</text>`)
    if (countText) {
      out.push(`<text x="${x + w - 22}" y="${y + h / 2 + 4}" text-anchor="end" font-size="11" fill="${mutedColor}">${esc(countText)}</text>`)
    }
    out.push('</g></g>')
    return out.join('')
  }

  const sw = 216
  out.push(`<g clip-path="url(#${clipId})">`)
  out.push(`<rect x="${x}" y="${y}" width="${sw}" height="${h}" fill="${sideFill}"/>`)
  out.push(`<rect x="${x}" y="${y + 14}" width="3.5" height="${Math.max(18, h - 28)}" rx="1.75" fill="${esc(color)}"/>`)
  out.push(`<line x1="${x + sw}" y1="${y}" x2="${x + sw}" y2="${y + h}" stroke="${divider}" stroke-width="1"/>`)
  out.push(`<text x="${x + 18}" y="${y + 28}" font-size="10.5" fill="${mutedColor}">容器${n.chapter ? ' · ' + esc(n.chapter) : ''}</text>`)
  out.push(`<text x="${x + 18}" y="${y + 56}" font-size="18" font-weight="500" font-family="'Noto Serif SC','Songti SC',serif" fill="${titleColor}">${esc(title)}</text>`)
  const sumLines = wrapTextLines(n.summary || '', sw - 36, 11.5, 3)
  sumLines.forEach((line, i) => {
    out.push(`<text x="${x + 18}" y="${y + 80 + i * 17}" font-size="11.5" fill="${mutedColor}">${esc(line)}</text>`)
  })
  const barY = y + h - 48
  const barW = Math.max(40, sw - 76)
  out.push(`<rect x="${x + 18}" y="${barY}" width="${barW}" height="3" rx="1.5" fill="${dark ? 'rgba(255,255,255,0.14)' : rgba(color, 0.18)}"/>`)
  if (progress.pct > 0) {
    out.push(`<rect x="${x + 18}" y="${barY}" width="${Math.round((barW * Math.min(100, progress.pct)) / 100)}" height="3" rx="1.5" fill="${esc(color)}"/>`)
  }
  out.push(`<text x="${x + sw - 18}" y="${barY + 4}" text-anchor="end" font-size="10" fill="${mutedColor}">${progress.total ? `${progress.done}/${progress.total}` : '待添加'}</text>`)
  out.push('</g></g>')
  return out.join('')
}

function renderGridContainerSvg(n, theme) {
  const { x, y, w, h } = n.rect
  const color = n.color || '#6e8c79'
  const dark = theme.dark !== false
  const fill = dark ? 'rgba(28,24,41,0.88)' : rgba(color, 0.06, [110, 140, 121])
  const baseFill = dark ? fill : '#fdfcf8'
  const stroke = dark ? 'rgba(255,255,255,0.2)' : rgba(color, 0.45)
  const titleColor = dark ? '#ffffff' : '#273d38'
  const mutedColor = dark ? '#d2c6dd' : '#6b7a6c'
  const progress = n.progress || { total: 0, done: 0, pct: 0 }
  const out = []

  out.push(`<g data-export-node="${esc(n.id)}">`)
  out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="18" ry="18" fill="${baseFill}" stroke="${stroke}" stroke-width="1.3"/>`)
  if (!dark) {
    out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="18" ry="18" fill="${fill}"/>`)
  }
  out.push(`<rect x="${x}" y="${y + 12}" width="3.5" height="${Math.max(18, h - 24)}" rx="2" fill="${esc(color)}"/>`)
  out.push(`<text x="${x + 22}" y="${y + 28}" font-size="10.5" fill="${mutedColor}">容器${n.chapter ? ' · ' + esc(n.chapter) : ''}</text>`)
  out.push(`<text x="${x + 22}" y="${y + 58}" font-size="19" font-weight="600" font-family="'Noto Serif SC','Songti SC',serif" fill="${titleColor}">${esc(n.title || '容器')}</text>`)
  const sumLines = wrapTextLines(n.summary || '', w - 44, 12, 2)
  sumLines.forEach((line, i) => {
    out.push(`<text x="${x + 22}" y="${y + 82 + i * 17}" font-size="11.5" fill="${mutedColor}">${esc(line)}</text>`)
  })
  const barY = y + 118
  const barW = Math.max(60, w - 120)
  out.push(`<rect x="${x + 22}" y="${barY}" width="${barW}" height="3" rx="1.5" fill="${dark ? 'rgba(255,255,255,0.14)' : rgba(color, 0.18)}"/>`)
  if (progress.pct > 0) {
    out.push(`<rect x="${x + 22}" y="${barY}" width="${Math.round((barW * Math.min(100, progress.pct)) / 100)}" height="3" rx="1.5" fill="${esc(color)}"/>`)
  }
  out.push(`<text x="${x + w - 22}" y="${barY + 4}" text-anchor="end" font-size="10" fill="${mutedColor}">${progress.total ? `${progress.done}/${progress.total}` : '待添加'}</text>`)
  out.push('</g>')
  return out.join('')
}

function renderCardNodeSvg(n, theme) {
  const { x, y, w, h } = n.rect
  const shape = n.kind === 'event' ? (n.shape || 'process') : 'process'
  const dark = theme.dark !== false
  const out = []
  out.push(`<g data-export-node="${esc(n.id)}"${n.isMini ? ' data-export-mini="1"' : ''}>`)

  if (n.kind === 'textbox') {
    const textInk = dark ? '#f0e9f7' : '#3a4b43'
    out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" ry="8" fill="none" stroke="${dark ? 'rgba(255,255,255,0.18)' : 'rgba(60,80,70,0.22)'}" stroke-dasharray="4 3" stroke-width="1"/>`)
    const lines = wrapTextLines(n.summary || n.title || '', w - 24, 14, Math.max(1, Math.floor((h - 16) / 21)))
    lines.forEach((line, idx) => {
      out.push(`<text x="${x + 12}" y="${y + 24 + idx * 21}" font-size="14" fill="${textInk}">${esc(line)}</text>`)
    })
    out.push('</g>')
    return out.join('')
  }

  const pal = n.kind === 'event'
    ? { ...(SHAPE_PALETTE[shape] || SHAPE_PALETTE.process), ink: '#292d35', muted: '#53575f' }
    : (KIND_PALETTE[n.kind] || { fill: '#f3f3ef', stroke: '#d6d8d4', ink: '#292d35', muted: '#53575f' })

  if (shape === 'diamond') {
    const pts = `${x + w / 2},${y + 2} ${x + w - 2},${y + h / 2} ${x + w / 2},${y + h - 2} ${x + 2},${y + h / 2}`
    out.push(`<polygon points="${pts}" fill="${pal.fill}" stroke="${pal.stroke}" stroke-width="1.6"/>`)
  } else if (shape === 'para') {
    const dx = w * 0.12
    const pts = `${x + dx},${y + 2} ${x + w - 2},${y + 2} ${x + w - dx},${y + h - 2} ${x + 2},${y + h - 2}`
    out.push(`<polygon points="${pts}" fill="${pal.fill}" stroke="${pal.stroke}" stroke-width="1.6"/>`)
  } else if (shape === 'ellipse') {
    out.push(`<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${Math.max(10, w / 2 - 2)}" ry="${Math.max(10, h / 2 - 2)}" fill="${pal.fill}" stroke="${pal.stroke}" stroke-width="1.6"/>`)
  } else {
    out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" ry="10" fill="${pal.fill}" stroke="${pal.stroke}" stroke-width="1.2"/>`)
  }

  const isCentered = shape === 'diamond' || shape === 'ellipse'
  const padX = shape === 'diamond' ? Math.round(w * 0.2) : shape === 'para' ? Math.round(w * 0.15) : shape === 'ellipse' ? Math.round(w * 0.16) : 14
  const innerW = Math.max(40, w - padX * 2)
  const titleText = String(n.title || '').trim()
  const bodyText = String(n.summary || '').trim()

  if (isCentered) {
    const titleSize = n.isMini ? 13 : 15
    const bodySize = n.isMini ? 10.5 : 11.5
    const tLines = titleText ? wrapTextLines(titleText, innerW, titleSize, 2) : []
    const bLines = bodyText ? wrapTextLines(bodyText, innerW, bodySize, tLines.length ? 2 : 3) : []
    const totalH = tLines.length * (titleSize + 5) + bLines.length * (bodySize + 5)
    let curY = y + h / 2 - totalH / 2 + titleSize
    tLines.forEach((line) => {
      out.push(`<text x="${x + w / 2}" y="${curY}" text-anchor="middle" font-size="${titleSize}" font-weight="600" font-family="'Noto Serif SC','Songti SC',serif" fill="${pal.ink}">${esc(line)}</text>`)
      curY += titleSize + 5
    })
    if (tLines.length && bLines.length) curY += 2
    bLines.forEach((line) => {
      out.push(`<text x="${x + w / 2}" y="${curY}" text-anchor="middle" font-size="${bodySize}" fill="${pal.muted}">${esc(line)}</text>`)
      curY += bodySize + 5
    })
    out.push('</g>')
    return out.join('')
  }

  const padY = n.isMini ? 10 : 13
  let curY = y + padY
  const showMeta = h >= 82
  if (showMeta) {
    const kindText = `${KIND_LABELS[n.kind] || '模块'}${n.mtype ? ' / ' + n.mtype : ''}`
    out.push(`<text x="${x + padX}" y="${curY + 9}" font-size="10" fill="${pal.muted}">${esc(kindText)}</text>`)
    if (n.kind === 'event' && n.status && STATUS_LABELS[n.status]) {
      const sc = STATUS_COLORS[n.status] || '#b8bfa9'
      out.push(`<circle cx="${x + w - padX - 42}" cy="${curY + 6}" r="3" fill="${sc}"/>`)
      out.push(`<text x="${x + w - padX}" y="${curY + 9}" text-anchor="end" font-size="9.5" fill="${pal.muted}">${esc(STATUS_LABELS[n.status])}</text>`)
    }
    curY += 19
  }

  const footerReserve = n.kind === 'event' && h >= 110 && n.association ? 18 : 8
  const availH = Math.max(18, y + h - padY - footerReserve - curY)
  const titleSize = n.isMini ? 13.5 : 15
  const titleStep = titleSize + 5
  const tLines = titleText ? wrapTextLines(titleText, innerW, titleSize, Math.min(2, Math.max(1, Math.floor(availH / titleStep)))) : []
  tLines.forEach((line) => {
    curY += titleSize
    out.push(`<text x="${x + padX}" y="${curY}" font-size="${titleSize}" font-weight="600" font-family="'Noto Serif SC','Songti SC',serif" fill="${pal.ink}">${esc(line)}</text>`)
    curY += 5
  })
  if (tLines.length) curY += 2
  const remainH = Math.max(0, y + h - padY - footerReserve - curY)
  const bodySize = n.isMini ? 11 : 12
  const bodyStep = bodySize + 6
  const maxBodyLines = Math.floor(remainH / bodyStep)
  if (bodyText && maxBodyLines > 0) {
    const bLines = wrapTextLines(bodyText, innerW, bodySize, maxBodyLines)
    bLines.forEach((line) => {
      curY += bodySize
      out.push(`<text x="${x + padX}" y="${curY}" font-size="${bodySize}" fill="${pal.muted}">${esc(line)}</text>`)
      curY += 6
    })
  }
  if (n.kind === 'event' && h >= 110 && n.association) {
    out.push(`<text x="${x + padX}" y="${y + h - 11}" font-size="9.5" fill="${pal.muted}">${esc(n.association)}</text>`)
  }
  out.push('</g>')
  return out.join('')
}

/**
 * 根据画布实时投影数据生成自包含矢量 SVG 字符串（零外部图片/字体依赖，Canvas 绘制不会污染）。
 */
export function buildOutlineExportSvg({
  title = '故事大纲',
  nodes = [],
  edges = [],
  decor = { heads: [], fills: [] },
  junctions = [],
  theme = {}
} = {}) {
  const dark = theme.dark !== false
  const bg = theme.bg || (dark ? '#191624' : '#f0f3e9')
  const dot = theme.dot || (dark ? 'rgba(218,203,229,0.22)' : 'rgba(130,148,125,0.26)')
  const bounds = computeExportBounds(nodes, edges, junctions, 48)
  const latent = theme.skin === 'latent'
  const freeLanes = nodes.filter((n) => n.kind === 'container' && n.containerLayout !== 'compact')
  const gridContainers = nodes.filter((n) => n.kind === 'container' && n.containerLayout === 'compact')
  const cards = nodes.filter((n) => n.kind !== 'container')

  const parts = []
  parts.push(`<?xml version="1.0" encoding="UTF-8"?>`)
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${bounds.w}" height="${bounds.h}" viewBox="${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}" font-family="'Microsoft YaHei','PingFang SC','Noto Sans SC',system-ui,sans-serif">`)
  parts.push(`<title>${esc(title)}</title>`)
  parts.push(`<defs><pattern id="oc-export-dots" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="12" cy="12" r="0.9" fill="${dot}"/></pattern></defs>`)
  parts.push(`<rect x="${bounds.x}" y="${bounds.y}" width="${bounds.w}" height="${bounds.h}" fill="${bg}"/>`)
  if (theme.showDots !== false) parts.push(`<rect x="${bounds.x}" y="${bounds.y}" width="${bounds.w}" height="${bounds.h}" fill="url(#oc-export-dots)"/>`)

  // 1. 自由泳道底框
  if (latent) {
    for (const n of nodes) if (n.kind === 'container' && n.expanded) parts.push(renderSectionNode(n, dark))
  } else {
    for (const lane of freeLanes) parts.push(renderFreeLaneSvg(lane, { dark }))
    for (const box of gridContainers) parts.push(renderGridContainerSvg(box, { dark }))
  }
  // 3. 节点之间的连线与箭头（置于容器之上、卡片之下）
  parts.push('<g data-export-layer="edges">')
  for (const e of edges) {
    const pathD = e.dTrim || e.d
    if (!pathD) continue
    const dash = e.status === 'blocked' ? '4 6' : e.dashed
    const dashAttr = dash ? ` stroke-dasharray="${esc(dash)}"` : ''
    const opAttr = e.status === 'blocked' ? ' stroke-opacity="0.45"' : ' stroke-opacity="0.9"'
    parts.push(`<path d="${esc(pathD)}" fill="none" stroke="${esc(e.color || '#9cc7be')}" stroke-width="${Number(e.width) || 1.8}" stroke-linecap="round" stroke-linejoin="round"${dashAttr}${opAttr}/>`)
  }
  const heads = decor?.heads || []
  const fills = decor?.fills || []
  for (let i = 0; i < heads.length; i++) {
    parts.push(`<polygon points="${esc(heads[i])}" fill="${esc(fills[i] || '#9cc7be')}"/>`)
  }
  parts.push('</g>')

  // 4. 全部非容器节点与迷你卡
  parts.push('<g data-export-layer="cards">')
  if (latent) {
    for (const n of nodes) if (n.kind !== 'container' || !n.expanded) parts.push(renderSectionNode(n, dark))
  } else {
    for (const card of cards) parts.push(renderCardNodeSvg(card, { dark }))
  }
  parts.push('</g>')

  // 5. 连线标签与分叉连接点（始终置顶清晰可读）
  parts.push('<g data-export-layer="labels">')
  for (const j of junctions) {
    const fill = j.branchCount > 0 ? (j.color || '#9cc7be') : (dark ? '#201a2a' : '#ffffff')
    const stroke = j.branchCount > 0 ? (dark ? '#1b1624' : '#ffffff') : (j.color || '#9cc7be')
    parts.push(`<circle cx="${j.x}" cy="${j.y}" r="${j.branchCount > 0 ? 4.5 : 3.8}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="2"/>`)
    if (j.label) {
      const lw = Math.max(44, j.label.length * 12 + 22)
      const lx = j.x - lw / 2
      const ly = j.y - 30
      parts.push(`<rect x="${lx}" y="${ly}" width="${lw}" height="22" rx="11" fill="${dark ? 'rgba(28,23,37,0.92)' : '#fafbf3'}" stroke="${esc(j.color || '#9cc7be')}" stroke-width="1"/>`)
      parts.push(`<text x="${j.x}" y="${ly + 14.5}" text-anchor="middle" font-size="11" fill="${dark ? '#f4effa' : '#2f3d36'}">◆ ${esc(j.label)}</text>`)
    }
  }
  for (const e of edges) {
    const labelText = e.status === 'blocked' ? '路径受阻' : (e.label || '')
    if (!labelText || !e.mid) continue
    const lw = Math.max(48, labelText.length * 12 + 22)
    const lx = e.mid.x - lw / 2
    const ly = e.mid.y - 28
    const lbg = e.labelBg || (dark ? '#221d2c' : '#fafbf3')
    const lstroke = e.color || (dark ? 'rgba(255,255,255,0.28)' : '#dbe3d2')
    const ltext = e.labelBg ? (e.labelLight ? '#1b1824' : '#f7f4fc') : (dark ? '#f7f4fc' : '#4a5d47')
    parts.push(`<rect x="${lx}" y="${ly}" width="${lw}" height="22" rx="11" fill="${esc(lbg)}" stroke="${esc(lstroke)}" stroke-width="1"/>`)
    parts.push(`<text x="${e.mid.x}" y="${ly + 14.5}" text-anchor="middle" font-size="11.5" font-weight="500" fill="${esc(ltext)}">${esc(labelText)}</text>`)
  }
  parts.push('</g>')
  parts.push('</svg>')
  return { svg: parts.join(''), bounds }
}

function uint8ToBase64(bytes) {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

/**
 * 零依赖单页 PDF 封装器：将 JPEG 图像流嵌入 PDF 1.4 /DCTDecode XObject，生成精确字节偏移的 xref。
 */
export function buildSinglePagePdf({ jpegBytes, pixelWidth, pixelHeight }) {
  if (!(jpegBytes instanceof Uint8Array) || !jpegBytes.length) {
    throw new Error('无效的 JPEG 图像数据')
  }
  // 将像素尺寸换算为合理 PDF 点数（保持纵横比，兼容 PDF 14400pt 上限）
  const rawW = Math.max(120, Math.round((pixelWidth * 0.75) / 2))
  const rawH = Math.max(90, Math.round((pixelHeight * 0.75) / 2))
  const clampRatio = Math.min(1, 14000 / Math.max(rawW, rawH))
  const pageW = Math.max(120, Math.round(rawW * clampRatio))
  const pageH = Math.max(90, Math.round(rawH * clampRatio))

  const enc = new TextEncoder()
  const chunks = []
  let offset = 0
  const offsets = [0]

  const pushBytes = (u8) => {
    chunks.push(u8)
    offset += u8.length
  }
  const pushStr = (s) => pushBytes(enc.encode(s))
  const startObj = (id) => {
    offsets[id] = offset
    pushStr(`${id} 0 obj\n`)
  }

  pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))

  startObj(1)
  pushStr('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')

  startObj(2)
  pushStr('<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n')

  startObj(3)
  pushStr(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`)

  startObj(4)
  pushStr(`<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`)
  pushBytes(jpegBytes)
  pushStr('\nendstream\nendobj\n')

  const contentStream = `q\n${pageW} 0 0 ${pageH} 0 0 cm\n/Im0 Do\nQ\n`
  startObj(5)
  pushStr(`<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`)

  const xrefOffset = offset
  pushStr(`xref\n0 6\n0000000000 65535 f \n`)
  for (let id = 1; id <= 5; id++) {
    pushStr(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`)
  }
  pushStr(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`)

  const total = new Uint8Array(offset)
  let pos = 0
  for (const c of chunks) {
    total.set(c, pos)
    pos += c.length
  }
  return total
}

async function svgToCanvas(svg, bounds, { scale = 2, background = '#191624' } = {}) {
  const maxDim = 8192
  const maxPixels = 36_000_000
  let s = scale
  if (bounds.w * s > maxDim || bounds.h * s > maxDim) {
    s = Math.min(s, maxDim / Math.max(bounds.w, bounds.h))
  }
  if (bounds.w * s * bounds.h * s > maxPixels) {
    s = Math.min(s, Math.sqrt(maxPixels / Math.max(1, bounds.w * bounds.h)))
  }
  const cw = Math.max(1, Math.round(bounds.w * s))
  const ch = Math.max(1, Math.round(bounds.h * s))

  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image()
      image.onload = () => resolve(image)
      image.onerror = () => reject(new Error('SVG 图像渲染失败'))
      image.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = cw
    canvas.height = ch
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = background
    ctx.fillRect(0, 0, cw, ch)
    ctx.drawImage(img, 0, 0, cw, ch)
    return canvas
  } finally {
    URL.revokeObjectURL(url)
  }
}

function sanitizeFilename(name) {
  return String(name || '大纲画布')
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim() || '大纲画布'
}

export async function exportOutlineCanvas({
  format = 'png',
  fileName = '大纲画布',
  title = '故事大纲',
  nodes = [],
  edges = [],
  decor = { heads: [], fills: [] },
  junctions = [],
  theme = {}
} = {}) {
  const safeName = sanitizeFilename(fileName)
  const { svg, bounds } = buildOutlineExportSvg({ title, nodes, edges, decor, junctions, theme })
  if (format === 'svg') {
    return saveTextFile(`${safeName}.svg`, svg)
  }
  const bg = theme.bg || (theme.dark === false ? '#f0f3e9' : '#191624')
  const canvas = await svgToCanvas(svg, bounds, { scale: 2, background: bg })
  if (format === 'png') {
    const base64 = canvas.toDataURL('image/png').split(',')[1]
    return saveTextFile(`${safeName}.png`, base64, { isBase64: true, mime: 'image/png' })
  }
  if (format === 'pdf') {
    const jpegBase64 = canvas.toDataURL('image/jpeg', 0.94).split(',')[1]
    const raw = atob(jpegBase64)
    const jpegBytes = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) jpegBytes[i] = raw.charCodeAt(i)
    const pdfBytes = buildSinglePagePdf({ jpegBytes, pixelWidth: canvas.width, pixelHeight: canvas.height })
    return saveTextFile(`${safeName}.pdf`, uint8ToBase64(pdfBytes), { isBase64: true, mime: 'application/pdf' })
  }
  throw new Error(`不支持的导出格式：${format}`)
}
