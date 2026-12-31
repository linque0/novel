// 在指针附近找空位。先试原点，再试相邻卡片的四个边缘，避免沿同一行一路把新卡推到屏外。
export function nearPointer(point, size, occupied, bounds) {
  const { w, h } = size
  const gap = 14
  const clamp = (v, lo, hi) => hi < lo ? v : Math.min(hi,Math.max(lo,v))
  const fit = (x,y) => ({
    x: Math.round(clamp(x,bounds.x,bounds.x+bounds.w-w)),
    y: Math.round(clamp(y,bounds.y,bounds.y+bounds.h-h)), w,h
  })
  const base = fit(point.x-w/2,point.y-h/2)
  const overlaps = (a,b) => a.x < b.x+b.w+gap && a.x+w+gap > b.x && a.y < b.y+b.h+gap && a.y+h+gap > b.y
  const close = occupied.filter(b=>overlaps(base,b))
  if (!close.length) return base
  const candidates = []
  for (const b of close.slice(0,16)) {
    const xs = [base.x,b.x+b.w+gap,b.x-w-gap], ys = [base.y,b.y+b.h+gap,b.y-h-gap]
    for (const x of xs) for (const y of ys) candidates.push(fit(x,y))
  }
  const d = p => (p.x-base.x)**2+(p.y-base.y)**2
  return candidates.sort((a,b)=>d(a)-d(b)).find(p=>!occupied.some(b=>overlaps(p,b))) ||
    { x: Math.round(Math.max(...close.map(b=>b.x+b.w))+gap), y:base.y,w,h }
}

export function canPlaceDraft(draft, workId, scope, revision) {
  return !!workId && draft?.owner === workId && draft.scope === scope && draft.revision === revision &&
    Number.isFinite(draft.px) && Number.isFinite(draft.py)
}
