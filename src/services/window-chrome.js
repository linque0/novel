/* 桌面透明通顶标题栏（titleBarOverlay）渲染层纯规则：零 DOM 依赖，可独立单测。 */
export const DESKTOP_TITLEBAR_HEIGHT = 32
const FRAMELESS_PANELS = new Set(['settings', 'writing-analysis'])

export function usesOverlayTitlebar({ isElectron = false, hasOverlayTitlebar = false, panelType = '' } = {}) {
  if (!isElectron || !hasOverlayTitlebar) return false
  if (panelType && FRAMELESS_PANELS.has(panelType)) return false
  return true
}

/**
 * 按当前窗口顶缘真实背景明暗计算 Windows titleBarOverlay 的 symbolColor（─ □ × 图标色）。
 * 返回合法的 6 位十六进制颜色，确保在各皮肤、明暗主题与拆窗状态下均保持清晰可读。
 */
export function resolveTitleBarSymbolColor({
  skinId = 'dsh',
  theme = 'xuan',
  glazeLighting = 'day',
  view = 'shelf',
  panelType = '',
  statsAnalysisOpen = false
} = {}) {
  if (statsAnalysisOpen) return '#ede9f4'

  if (skinId === 'dsh') {
    // 恍然梦预设拆窗走面板浅/深主题底色，未铺流动暗色背板
    if (panelType === 'ai-presets') {
      return theme === 'night' ? '#ede9f4' : '#242530'
    }
    // 幻流书架、主工作台、内嵌设置页与流动拆窗的顶缘均透出流动暗色艺术底板
    return '#ede9f4'
  }

  if (skinId === 'crimson') return '#f0e7d5'
  if (skinId === 'gravity') return '#e3eceb'

  if (skinId === 'glaze') {
    return glazeLighting === 'dark' ? '#e6f0f2' : '#234752'
  }

  // original 及兜底：按 xuan / parchment / night 切换
  if (view === 'settings' && theme !== 'night') return '#2e251d'
  return theme === 'night' ? '#e6dfd3' : '#2e251d'
}
