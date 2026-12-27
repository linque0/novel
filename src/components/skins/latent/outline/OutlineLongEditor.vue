<script setup>
import { computed, inject, onDeactivated, ref, watch } from 'vue'
import { NModal } from 'naive-ui'
import { useWorkStore } from '../../../../stores/work'
import { OUTLINE_LAYOUT_KEY } from './outline-layout'
import { useOutlineEditor } from './useOutlineEditor'
import OutlineRichEditor from './OutlineRichEditor.vue'

const props = defineProps({ origin: { type: String, required: true } })
const work = useWorkStore()
const editor = useOutlineEditor()
const workspace = inject(OUTLINE_LAYOUT_KEY, null)
const currentId = ref(null)
const current = computed(() => editor.find(currentId.value))
const active = computed(() => !!current.value)
const rich = ref(null)
let drawer = null

// 局部导航，不改变正文选择、画布作用层、镜头和选中项。
function open(id) {
  if (active.value || !editor.find(id)) return false
  drawer = workspace?.activeDrawer.value
  if (drawer) workspace.activeDrawer.value = null
  currentId.value = id
  return true
}
function reset() {
  currentId.value = null
  drawer = null
}
function go(id) {
  if (id) {
    if (editor.find(id)) currentId.value = id
    return
  }
  if (drawer && workspace.narrow.value) workspace.open(drawer)
  reset()
}
watch([() => work.work, () => work.tab, () => work.outlineView,
  () => props.origin === '正文' ? work.selChapterId : work.canvasPrefs.scopeId], reset, { flush: 'sync' })
watch(current, node => { if (!node) reset() })
onDeactivated(reset)
defineExpose({ open, active })
</script>

<template>
  <NModal :show="active" :mask-closable="false" :close-on-esc="false" :auto-focus="true">
    <section class="outline-long" role="dialog" aria-modal="true" aria-label="大纲长文"
      @keydown.esc.stop="rich?.escape($event)" @keydown.ctrl.s.stop.prevent="rich?.save()"
      @keydown.ctrl.shift.f.stop.prevent @mousedown.stop>
      <OutlineRichEditor v-if="current" :key="current.id" ref="rich" :node="current" :origin="origin" @go="go" />
    </section>
  </NModal>
</template>

<style scoped>
.outline-long {
  box-sizing: border-box;
  width: min(1040px, calc(100vw - 36px));
  height: min(900px, calc(100dvh - 48px));
  display: flex;
  flex-direction: column;
  padding: clamp(14px, 3vw, 32px);
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--bg-panel);
  color: var(--text);
  box-shadow: 0 18px 72px #0004;
}
</style>
