// 这些操作只影响手势和视野，不参与稿件白板的编辑历史。
export function repeatableTool(kind) {
  return kind === 'event' || kind === 'note' || kind === 'textbox'
}

export function canvasToolShortcut(event) {
  if (event.isComposing || event.keyCode === 229 || event.defaultPrevented ||
      event.altKey || event.ctrlKey || event.metaKey || event.target?.isContentEditable ||
      event.target?.closest?.('input,textarea,select,[contenteditable=true],[role=textbox],[role=dialog],.n-modal,.n-dropdown-menu')) return null
  if (event.key === '?' && !event.repeat) return 'help'
  if ((event.key === ' ' || event.code === 'Space') && !event.shiftKey &&
      !event.target?.closest?.('button:focus-visible,a:focus-visible,[role=button]:focus-visible')) return 'pan'
  return null
}

export function miniWheelAction(event, unified, zoom) {
  if (unified && !event.ctrlKey) {
    return {dx: -event.deltaX / zoom, dy: -event.deltaY / zoom}
  }
  return event.deltaY ? {factor: event.deltaY < 0 ? 1.12 : 1 / 1.12} : null
}

export function zoomAtCenter(camera, viewport, zoom) {
  const ratio = zoom / camera.zoom
  return {
    tx: viewport.w / 2 - (viewport.w / 2 - camera.tx) * ratio,
    ty: viewport.h / 2 - (viewport.h / 2 - camera.ty) * ratio
  }
}

// 仅在打开选择框时建立标题索引，避免读取章节正文。
export function chapterChoices(chapters, volumes) {
  const titles = new Map(volumes.map(v => [v.id, v.title || '未命名卷']))
  return chapters.map((chapter, index) => {
    const volume = titles.get(chapter.volumeId) || '未分卷'
    const title = chapter.title || '未命名章节'
    const number = index + 1
    return {
      id:chapter.id, volume, title, number,
      search: (number + ' 第' + number + '章 ' + volume + ' ' + title).toLowerCase()
    }
  })
}

export function findChapterChoices(choices, query) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  if (!terms.length) return choices
  const hits = choices.filter(row => terms.every(q => row.search.includes(q)))
  const number = Number(terms[0])
  const exact = hits.findIndex(row => row.number === number)
  if (exact > 0) hits.unshift(...hits.splice(exact, 1))
  return hits
}
