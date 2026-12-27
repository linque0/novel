import { computed, ref, toRaw, watch } from 'vue'
import { useAiStore } from '../stores/ai.js'
import { useUiStore } from '../stores/ui.js'
import { useWorkStore } from '../stores/work.js'
import { getActiveEditor } from '../services/annotations.js'
import { editorSelection, resolveDiscussion } from '../services/ai/shallow-reference.js'

// 两套桌面输入区共用。选区变更只影响跟随状态或「替换」备选，不在提交时再抓取一次。
export function useShallowDiscussion() {
  const ai = useAiStore(), ui = useUiStore(), work = useWorkStore()
  const draft = computed({
    get: () => ai.pendingDiscussion.text,
    set: text => { ai.pendingDiscussion.text = text },
  })
  const selection = ref('')
  watch([getActiveEditor, () => work.work?.id, () => work.selChapterId, () => work.tab, () => ui.aiDrawerOpen],
    ([active], _, cleanup) => {
      const editor = toRaw(active)
      const editorTarget = window.__ns?.editorTarget
      const sync = () => { selection.value = editorSelection(work, { editor, editorTarget }) }
      sync()
      if (!editor || editor.isDestroyed || work.tab !== 'chapters' ||
          editorTarget?.workId !== work.work?.id || editorTarget?.chapterId !== work.selChapterId) return
      editor.on('selectionUpdate', sync)
      editor.on('update', sync)
      cleanup(() => {
        editor.off('selectionUpdate', sync)
        editor.off('update', sync)
      })
    }, { immediate: true })

  const discussion = computed(() => resolveDiscussion(work, ai.pendingDiscussion, selection.value, ai.privacy))
  return { draft, discussion, selection }
}
