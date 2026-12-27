// 从当前行的可见控件中选择实际值。缩放处于两档之间时，滑杆才代表当前值。
export function effectiveSettingControl(controls, key) {
  const enabled = controls.filter(control => !control.disabled && control.getAttribute('aria-disabled') !== 'true')
  return enabled.find(control => control.getAttribute('data-pref') === key)
    || enabled.find(control => control.getAttribute('aria-checked') === 'true')
    || enabled.find(control => control.getAttribute('aria-pressed') === 'true')
    || enabled.find(control => control.type === 'range')
    || enabled.find(control => control.tabIndex >= 0)
}

// 跨窗更新会异步重读偏好。只在重读结束后恢复仍待写的选择，不碰其他工作区的草稿。
export function keepPendingPreferences(ui) {
  for (const [key, value] of Object.entries(ui.prefsDirty)) ui[key] = value
}
