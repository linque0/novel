<script setup>
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { SHALLOW_OPERATIONS, useShallowDraftStore } from '../../stores/shallow-draft.js'
import OIcon from '../OIcon.vue'

const props = defineProps({ editor: Object })
const shallow = useShallowDraftStore()
const toolbar = ref(null), instruction = ref(''), visible = ref(false), location = ref({}), selected = ref(false)
let timer

async function open(focus = false) {
  const editor = props.editor
  if (!editor?.isEditable || editor.isDestroyed || shallow.progress) return false
  const sel = editor.state.selection
  const rect = editor.view.coordsAtPos(sel.to)
  selected.value = !sel.empty
  visible.value = true
  await nextTick()
  const el = toolbar.value
  if (el) {
    const { offsetWidth:width, offsetHeight:height } = el
    location.value = { left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) + 'px',
      top: Math.max(8, rect.top - height - 8 > 8 ? rect.top - height - 8 : Math.min(window.innerHeight - height - 8, rect.bottom + 8)) + 'px' }
    if (focus) el.querySelector('input')?.focus()
  }
  return true
}
function close() {
  clearTimeout(timer)
  visible.value = false
}
function onSelection() {
  close()
  if (!props.editor?.state.selection.empty) timer = setTimeout(() => open(), 380)
}
function onOutside(event) {
  if (!toolbar.value?.contains(event.target)) close()
}
function submit(operation) {
  try {
    shallow.open(operation, instruction.value.trim())
    instruction.value = ''
    close()
  } catch (e) { window.$msg?.warning(e.message) }
}

watch(() => props.editor, (editor, _, cleanup) => {
  close()
  editor?.on('selectionUpdate', onSelection)
  cleanup(() => editor?.off('selectionUpdate', onSelection))
}, { immediate: true })
document.addEventListener('pointerdown', onOutside, true)
window.addEventListener('resize', close)
onBeforeUnmount(() => {
  close()
  document.removeEventListener('pointerdown', onOutside, true)
  window.removeEventListener('resize', close)
})
defineExpose({ open })
</script>

<template>
  <Teleport to="body">
    <form v-if="visible" ref="toolbar" class="inline-ai-bar" :style="location" aria-label="浅眠正文快捷操作"
      @submit.prevent="submit(selected ? SHALLOW_OPERATIONS[1] : SHALLOW_OPERATIONS[0])" @keydown.esc.stop.prevent="close">
      <div class="inline-ai-actions">
        <OIcon name="sparkle" :size="14" />
        <button v-for="(operation, index) in SHALLOW_OPERATIONS" :key="operation" type="button"
          :disabled="index > 0 && !selected" @pointerdown.prevent @click="submit(operation)">{{ operation }}</button>
      </div>
      <input v-model="instruction" placeholder="补充本次写作要求" aria-label="本次写作要求" />
    </form>
  </Teleport>
</template>

<style scoped>
.inline-ai-bar {
  position: fixed; z-index: 1300; max-width: calc(100vw - 16px); padding: 8px;
  border: 1px solid var(--border); border-radius: 12px; background: var(--ls-glass-bg, var(--surface, #f7f3ec));
  color: var(--text, #272624); box-shadow: 0 8px 28px rgb(0 0 0 / .21); backdrop-filter: blur(24px);
}
.inline-ai-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 3px; margin-bottom: 4px; }
button, input { color: inherit; font: inherit; background: transparent; border: 1px solid transparent; border-radius: 6px; padding: 4px 6px; }
button:hover:not(:disabled), input { border-color: var(--border); }
button:disabled { opacity: .46; }
input { box-sizing: border-box; width: 100%; }
</style>
