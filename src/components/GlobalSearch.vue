<script setup>
import { useGlazeMuseum } from '../composables/useGlazeMuseum'
const { museumPopoverClass, museumLight } = useGlazeMuseum()
import { useOriginalAppearance } from '../composables/useOriginalAppearance.js'
const { originalOverlayClass } = useOriginalAppearance()
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { NModal, NInput, NCheckbox, NButton, NEmpty } from 'naive-ui'
import { useWorkStore } from '../stores/work'
import { useUiStore } from '../stores/ui'
import { findCharacterAliasSuggestion, highlightChapterSegments } from '../services/chapter-search.js'
import { jumpTo, KIND_LABEL } from '../services/doublelinks'
import { consumePreviewEscape } from '../services/writing-preview.js'

const work = useWorkStore()
const ui = useUiStore()
const q = ref('')
const results = shallowRef([])
const total = ref(0)
const ran = ref(false)
const opening = shallowRef(null)
const pageSize = 60
const limit = ref(pageSize)
const scopes = reactive({ chapters: true, outline: true, characters: true, lore: true, snippets: true, includeAliases: false })
const alias = computed(() => scopes.chapters && findCharacterAliasSuggestion(q.value, work.liveCharacters))
const writing = computed(() => work.tab === 'chapters' && work.activeChapter && !ui.readMode)

function run(event, count = pageSize) {
  if (event?.isComposing || event?.keyCode === 229 || !q.value.trim() || !work.work) return
  opening.value = null
  limit.value = count
  const page = work.searchPage(q.value, scopes, count)
  results.value = page.results
  total.value = page.total
  ran.value = true
}

function clearResults() {
  opening.value = null
  ran.value = false
  results.value = []
  total.value = 0
  scopes.includeAliases = false
}

watch(q, clearResults, { flush: 'sync' })
watch(scopes, () => { if (ran.value) run() }, { flush: 'sync' })
watch(() => work.work?.id, () => {
  clearResults()
  q.value = ''
  ui.searchOpen = false
}, { flush: 'sync' })

watch(() => ui.searchOpen, open => {
  if (!open) opening.value = null
  else if (ran.value) run(null, limit.value)
}, { flush: 'sync' })

function releaseResults() {
  if (!ui.searchOpen) results.value = []
}

async function go(result) {
  if (opening.value || !ui.searchOpen || result.workId !== work.work?.id) return
  opening.value = result
  try {
    await jumpTo(result, { isCurrent: () => opening.value === result && ui.searchOpen })
  } finally {
    if (opening.value === result) opening.value = null
  }
}

function onKey(event) {
  if (ui.searchOpen && consumePreviewEscape(event)) ui.searchOpen = false
}
onMounted(() => window.addEventListener('keydown', onKey, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey, true))
</script>

<template>
  <NModal :class="[museumPopoverClass, originalOverlayClass]" :data-glaze-light="museumLight" :show="ui.searchOpen" preset="card" title="全局搜索"
    :close-on-esc="false" style="width: min(680px, 95vw)" @update:show="ui.searchOpen = $event" @after-leave="releaseResults">
    <div class="original-search-controls">
      <NInput v-model:value="q" placeholder="搜索当前作品…" aria-label="搜索关键词" autofocus clearable @keydown.enter="run" />
      <NButton type="primary" :disabled="!q.trim()" @click="run">搜索</NButton>
    </div>
    <div class="original-search-scopes" aria-label="搜索范围">
      <NCheckbox v-model:checked="scopes.chapters" size="small">正文</NCheckbox>
      <NCheckbox v-model:checked="scopes.outline" size="small">大纲</NCheckbox>
      <NCheckbox v-model:checked="scopes.characters" size="small">人物</NCheckbox>
      <NCheckbox v-model:checked="scopes.lore" size="small">设定</NCheckbox>
      <NCheckbox v-model:checked="scopes.snippets" size="small">灵感</NCheckbox>
      <NCheckbox v-if="alias" v-model:checked="scopes.includeAliases" size="small">正文同时查找{{ alias.extraTerms.join('、') }}</NCheckbox>
    </div>
    <p class="original-dialog-note" role="status">
      {{ ran ? '“' + q.trim() + '” · ' + total + ' 条结果' : '输入关键词后按 Enter 搜索' }}
      <template v-if="writing"> · 选中结果先只读旁查</template>
    </p>
    <div class="original-search-results">
      <button v-for="r in results" :key="[r.kind, r.id, r.matchIndex].join(':')"
        class="search-hit" type="button" :disabled="!!opening" @click="go(r)">
        <span class="hit-location">{{ KIND_LABEL[r.kind] }} · {{ r.path }}</span>
        <strong>{{ r.title }}<small v-if="r.matchIndex != null">第 {{ r.matchIndex + 1 }} 处</small></strong>
        <span class="search-hit-line"><span v-for="(part, i) in highlightChapterSegments(r.excerpt, r.terms)"
          :key="i" :class="{ hl: part.mark }">{{ part.text }}</span></span>
      </button>
      <NButton v-if="total > limit" block :disabled="!!opening" @click="run($event, limit + pageSize)">查看更多结果</NButton>
      <NEmpty v-if="ran && !results.length" description="没有找到匹配内容" style="margin: 30px 0" />
    </div>
  </NModal>
</template>

<style scoped>
.original-search-controls { display: flex; gap: 8px; margin-bottom: 10px; }
.original-search-scopes { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 14px; font-size: 12px; }
.original-dialog-note, .hit-location, .search-hit-line { font-size: 12px; color: var(--text-dim); line-height: 1.7; }
.original-search-results { max-height: min(54vh, 490px); overflow: auto; overscroll-behavior: contain; }
.search-hit {
  width: 100%; display: grid; gap: 3px; color: inherit; background: transparent; border: 0;
  text-align: left; font: inherit; overflow-wrap: anywhere;
}
.search-hit:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.search-hit small { color: var(--accent); margin-left: 10px; font-size: 12px; font-weight: normal; }
</style>
