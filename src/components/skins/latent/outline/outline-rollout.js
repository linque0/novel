// 保留各阶段的纯布局契约，用于独立挂载和兼容测试。
export function outlineCapabilities(stage = 'legacy') {
  const level = ['legacy', 'reading', 'containers', 'bands', 'areas'].indexOf(stage)
  return Object.freeze({ reading: level >= 1, containers: level >= 2, bands: level >= 3, areas: level >= 4 })
}

// 桌面幻流默认启用完整工具，界面能力不隐式创建任何分栏或区域。
export const capabilities = outlineCapabilities('areas')
