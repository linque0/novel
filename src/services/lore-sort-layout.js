// 竖线对准父项折叠键，拖动副本的圆点对准目标子项。两者共享同一套缩进。
export function loreSortColumns(metrics, left) {
  const { baseGuideX, baseBulletX, indentStep, indentLimit, maxParentDepth } = metrics
  let origin = baseGuideX
  let guideStep = indentStep
  const compact = maxParentDepth >= indentLimit
  if (compact) {
    // 窄窗深层缩进封顶时，将可选列均分在折叠键左侧，给按钮留半级空隙。
    const right = baseGuideX + (indentLimit - .5) * indentStep
    guideStep = Math.min(indentStep, (right - left) / maxParentDepth)
    origin = Math.min(baseGuideX, right - maxParentDepth * guideStep)
  }
  return {
    compact,
    childOf(depth) {
      const x = origin + depth * guideStep
      const indent = Math.min(depth + 1, indentLimit) * indentStep
      return { x, bulletX: baseBulletX + indent }
    }
  }
}
