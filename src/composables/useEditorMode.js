import { computed, onMounted, onBeforeUnmount } from 'vue'
import { autosave, SAVE_LABEL } from '../services/autosave.js'
import { editorEscapeAction, editorMode, switchEditorMode } from '../services/editor-mode.js'
import { isPopped } from '../services/panelwindows.js'

export function useEditorMode(ui, work) {
  const mode = computed(() => editorMode(ui))
  const modeSave = computed(() => {
    const state = autosave.state
    return { state, title: SAVE_LABEL[state], label: state === 'local' ? '待同步' : SAVE_LABEL[state] }
  })
  const canEnterMode = computed(() => work.tab === 'chapters' && !!work.activeChapter &&
    !isPopped(work, 'chapter', work.activeChapter.id))

  function switchMode(next) {
    if (autosave.composing || (next !== 'edit' && !canEnterMode.value)) return
    switchEditorMode(ui, work, next)
  }

  return { mode, modeSave, canEnterMode, switchMode }
}

export function hasEditorOverlay(doc) {
  const overlays = doc.querySelectorAll(
    'dialog[open], [aria-modal="true"], .n-modal, .n-dialog, .n-drawer, .n-base-select-menu, ' +
    '.n-popover, .n-dropdown-menu, .ctx-menu, .dl-pop, [data-editor-preview]'
  )
  return Array.from(overlays).some(el => !el.matches('.ed-read-drawer') &&
    el.getClientRects().length && !el.closest('[inert], [aria-hidden="true"]'))
}

export function useEditorEscape({ editorWrap, mode, switchMode, drawer, search, closeSearch }) {
  const actions = new WeakMap()
  // 弹窗可能在 document 的 keydown 就已卸载，需按按键发生时的层级判断。
  function capture(event) {
    if (event.key !== 'Escape' || !editorWrap.value?.getClientRects().length) return
    const action = editorEscapeAction(event, {
      mode: mode.value, composing: autosave.composing, overlay: hasEditorOverlay(document),
      drawer: drawer.value, search: search.value && !event.target?.closest?.('.ct-search')
    })
    if (action) actions.set(event, action)
  }
  function bubble(event) {
    const action = actions.get(event)
    if (!action || event.defaultPrevented) return
    const current = mode.value
    // 给旁查和其他后挂载的 Esc 监听器优先权，避免同一次按键又退出模式。
    setTimeout(() => {
      if (event.defaultPrevented || current !== mode.value || !editorWrap.value?.getClientRects().length) return
      if (action === 'drawer') drawer.value = false
      else if (action === 'search') closeSearch()
      else switchMode('edit')
    }, 0)
  }
  onMounted(() => {
    window.addEventListener('keydown', capture, true)
    window.addEventListener('keydown', bubble)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('keydown', capture, true)
    window.removeEventListener('keydown', bubble)
  })
}
