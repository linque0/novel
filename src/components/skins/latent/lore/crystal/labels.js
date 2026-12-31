// 透视投影连续改变字号。在固定字号下测量字形，用画布变换按实际尺寸绘制，
// 以免每次微小转动都触发中文字体匹配。缓存随场景销毁，异步字体就绪时清空。
const base = 16
export function createGraphLabels(ctx) {
  const cache = new Map()
  function width(font, text, size) {
    const key = font + '\n' + text
    let value = cache.get(key)
    if (value == null) {
      ctx.font = font
      value = ctx.measureText(text).width
      if (cache.size >= 4096) cache.delete(cache.keys().next().value)
      cache.set(key, value)
    }
    return value * size / base
  }
  function paint(font, text, size, x, y) {
    ctx.font = font
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(size / base, size / base)
    ctx.fillText(text, 0, 0)
    ctx.restore()
  }
  return { width, paint, clear: () => cache.clear() }
}
