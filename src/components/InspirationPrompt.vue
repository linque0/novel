<script setup>
import { defineAsyncComponent, inject, ref, watch } from 'vue'
import { NButton, NModal } from 'naive-ui'
import { useWorkStore } from '../stores/work'
import { useAiStore } from '../stores/ai'
import { useUiStore } from '../stores/ui'
import { isPopped } from '../services/panelwindows'
const AiAssistantPanel = defineAsyncComponent(() => import('./ai/AiAssistantPanel.vue'))
const work = useWorkStore()
const ai = useAiStore()
const ui = useUiStore()
const showDialogue = ref(false)
const inPanel = new URLSearchParams(location.search).has('panel')
if (inPanel) watch(() => isPopped(work, 'ai', ''), popped => {
  if (!popped || !showDialogue.value) return
  showDialogue.value = false
  if (ai.pendingDiscussion.target) ai.handoffDiscussion(ai.pendingDiscussion)
})
const prompt = inject('inspirationPrompt', ref('把这条灵感扩展成一个场景，保留悬念。'))
function discuss() {
  const needsDialogue = inPanel && !isPopped(work, 'ai', '')
  const drawerWasOpen = ui.aiDrawerOpen
  ai.prepare(prompt.value.trim() || '请讨论这条灵感。', { snippetId: work.selSnippetId })
  if (needsDialogue) {
    ui.aiDrawerOpen = drawerWasOpen
    showDialogue.value = true
  }
}
</script>
<template>
  <aside v-if="ui.experimentalAiEnabled" class="gravity-inspiration-assistant">
    <span class="gravity-assistant-star" aria-hidden="true">✦</span><h2>恍然梦</h2><p>从一个念头开始。</p>
    <label for="gravity-inspiration-prompt">创作指令</label><textarea id="gravity-inspiration-prompt" v-model="prompt" class="rp-textarea"></textarea>
    <NButton type="primary" :disabled="!work.activeSnippet" @click="discuss">带入恍然梦 →</NButton><small>继续讨论与生成，由你确认后采用。</small>
  </aside>
  <NModal v-if="ui.experimentalAiEnabled" v-model:show="showDialogue" preset="card" title="恍然梦 · 灵感讨论" style="width:620px;max-width:94vw;height:78vh" class="glaze-inspiration-dialogue">
    <AiAssistantPanel v-if="showDialogue" />
  </NModal>
</template>
