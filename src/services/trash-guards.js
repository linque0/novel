// 只有明确按下肯定按钮才放行。所有入口共享同一个待确认状态，防止按键重复触发。
let confirming = false
export async function confirmTrash(title, content, positiveText, host = globalThis.window) {
  if (confirming) return false
  confirming = true
  try {
    return await new Promise((resolve) => {
      const cancel = () => resolve(false)
      if (typeof host?.$dlg?.warning !== 'function') throw new Error('无法打开确认框')
      const dialog = host.$dlg.warning({
        title, content, positiveText, negativeText: '取消',
        positiveButtonProps: { type: 'error' },
        onPositiveClick: () => resolve(true),
        onNegativeClick: cancel, onClose: cancel, onMaskClick: cancel,
        onEsc: cancel, onAfterLeave: cancel
      })
      if (!dialog) cancel()
    })
  } catch {
    host?.$msg?.error?.('确认框不可用，已取消操作。')
    return false
  } finally {
    confirming = false
  }
}

export function canDeleteGraphCharacter(event, work, ui, canvas, doc = globalThis.document) {
  if (!['Delete', 'Backspace'].includes(event.key) || event.defaultPrevented || event.repeat ||
      event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false
  if (confirming || ui.view !== 'work' || work.tab !== 'characters' || work.charView !== 'graph' ||
      !work.selCharacterId || doc?.visibilityState !== 'visible' || !doc.hasFocus() ||
      !canvas?.getClientRects().length || canvas.closest('[inert], [aria-hidden="true"]')) return false
  if (doc.querySelector('dialog[open], [aria-modal="true"], .n-modal, .n-dialog')) return false
  const editing = node => node?.isContentEditable ||
    node?.closest?.('input, textarea, select, [role="textbox"], [role="combobox"], [contenteditable]:not([contenteditable="false"])')
  if (editing(doc.activeElement) || editing(event.target) || event.composedPath?.().some(editing)) return false
  return !doc.activeElement || doc.activeElement === doc.body || canvas.contains(doc.activeElement)
}

const moduleOf = {
  volumes: ['chapter'], chapters: ['chapter'], characters: ['character', 'characters'],
  mubu: ['lore'], lore: ['lore'], snippets: ['snippet', 'snippets']
}

export function trashLockConflict(locks, workId, table, owner = '') {
  if (!Array.isArray(locks)) return true
  const [ownType, ownBook] = owner.split(':')
  const matching = locks.filter(key => key.startsWith(workId + ':') &&
    (table === 'works' || moduleOf[table]?.some(type => key.startsWith(workId + ':' + type + ':'))))
  if (!matching.length) return false
  // 面板可能已切换当前实体；同作品、同模块的唯一编辑锁才可能是本窗口自己的锁。
  return table === 'works' || matching.length !== 1 || ownBook !== workId ||
    !matching[0].startsWith(workId + ':' + ownType + ':')
}
