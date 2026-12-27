import { computed, inject } from 'vue'
import { useWorkStore } from '../../../../stores/work'
import { useUiStore } from '../../../../stores/ui'
import { isPopped } from '../../../../services/panelwindows'
import { createOutlineEditor } from '../../../../services/outline-editor.js'

export function useOutlineEditor() {
  const work = useWorkStore()
  const panel = new URLSearchParams(location.search).get('panel') || ''
  return createOutlineEditor(work, useUiStore(), (type, id) => isPopped(work, type, id), panel)
}

export function useDetailEditor(props, emit) {
  const work = useWorkStore()
  const editor = useOutlineEditor()
  const long = inject('outlineLongEditor', null)
  const blocked = computed(() => editor.reason(props.node))
  function expand() {
    const node = props.node
    if (!node || editor.find(node.id) !== node) return
    if (long) return long.open(node.id)
    work.selOlnodeId = node.id
    emit('text')
  }
  function change(event, value) {
    if (!props.node || blocked.value) return
    if (event === 'title' && props.node.kind === 'anchor') return
    if ((event === 'body' || event === 'inline-edit') && props.node.html != null) return expand()
    emit(event, value)
  }
  return { editor, blocked, expand, change }
}
