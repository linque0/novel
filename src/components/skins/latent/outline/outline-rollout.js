// 开关不写入作品或用户偏好。未知阶段一律回到原有布局。
export function outlineCapabilities(stage = 'legacy') {
  const level = ['legacy', 'reading', 'containers', 'bands', 'areas'].indexOf(stage)
  return Object.freeze({ reading: level >= 1, containers: level >= 2, bands: level >= 3, areas: level >= 4 })
}

const env = import.meta.env
export const capabilities = outlineCapabilities(env?.DEV ? env.VITE_OUTLINE_STAGE : 'legacy')
