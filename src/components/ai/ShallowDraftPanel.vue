<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useAiStore } from '../../stores/ai.js'
import { useWorkStore } from '../../stores/work.js'
import { useShallowDraftStore, SHALLOW_OPERATIONS } from '../../stores/shallow-draft.js'
import { loreConstraintAdapter, characterConstraintAdapter, shallowOutline } from '../../services/ai/shallow-constraints.js'
import { ordered } from '../../services/ai/knowledge.js'
import { proseEdits } from '../../services/ai/prose-diff.js'
import { pendingStageLabels } from '../../services/ai/write-review-repair.js'
import { pendingShallowDrafts } from '../../db/writing-repo.js'
import ShallowStyleProfile from './ShallowStyleProfile.vue'

const emit = defineEmits(['close'])
const ai = useAiStore(), work = useWorkStore(), shallow = useShallowDraftStore()
const styleOpen = ref(false), root = ref(null), display = ref('diff'), version = ref('final'), edited = ref('')
const draft = computed(() => shallow.current)
const card = computed(() => draft.value?.card)
const progress = computed(() => shallow.progress)
const pending = computed(() => pendingStageLabels[card.value?.shallowReview?.pendingStage])
const savedDrafts = ref([])
const busy = computed(() => !!progress.value || !!draft.value?.applying)
const phases = {
  assembling: '正在整理本轮资料…', drafting: '正在按本轮文风起草…', review: '正在核查设定与人物一致性…',
  revision: '正在定向修正硬冲突…', recheck: '正在复核修订稿…',
}
const stageIndex = { assembling:0, drafting:1, review:2, revision:3, recheck:3 }
const lore = computed(() => {
  if (!draft.value) return { options:[] }
  const d = draft.value
  const plan = shallowOutline(work, d.anchor.chapterId, ordered(work).map(ch => ch.id))
  return loreConstraintAdapter(work, {
    query: [d.anchor.left, d.instruction, ...plan.current.map(node => node.title + '\n' + (node.text || ''))].join('\n'),
    linkIds:d.linkIds, locked:d.lockedLore, exclude:d.excludedLore,
  })
})
const characters = computed(() => !draft.value ? { options:[] } : characterConstraintAdapter(work, {
  query:draft.value.anchor.left.slice(-2000), locked:draft.value.lockedCharacters, exclude:draft.value.excludedCharacters, povId:draft.value.povId,
  outlineIds:shallowOutline(work, draft.value.anchor.chapterId, ordered(work).map(ch => ch.id)).characterIds,
}))
const material = computed(() => draft.value?.material || {
  style:draft.value?.useStyle && work.chapters.some(ch => ch.status === 'done' && !ch.deletedAt),
  core:(lore.value.core || []).map(row => row.id), related:(lore.value.related || []).map(row => row.id),
  supplemental:(lore.value.supplemental || []).map(row => row.id), active:(characters.value.dynamic || []).map(row => row.id),
})
const initial = computed(() => version.value === 'initial')
const raw = computed(() => initial.value ? card.value?.shallowReview.draft || '' : card.value?.text || '')
const candidate = computed(() => edited.value)
const reason = computed(() => {
  if (!card.value || pending.value) return ''
  void shallow.editorRevision
  return shallow.patchReason(candidate.value)
})
const segments = computed(() => {
  const original = draft.value?.anchor.selection || '', result = []
  let from = 0
  for (const edit of proseEdits(original, candidate.value)) {
    if (from < edit.from) result.push({ tag:'span', value:original.slice(from, edit.from) })
    if (edit.to > edit.from) result.push({ tag:'del', value:original.slice(edit.from, edit.to) })
    if (edit.text) result.push({ tag:'ins', value:edit.text })
    from = edit.to
  }
  if (from < original.length) result.push({ tag:'span', value:original.slice(from) })
  return result
})
const issues = computed(() => {
  const review = card.value?.shallowReview
  if (initial.value) return review?.hard
  return review?.pendingStage === 'recheck' ? [] : review?.residual
})
const labels = {
  LORE_VIOLATION:'设定冲突', CHARACTER_OOC:'人物偏离', STATE_INVENTORY_MISMATCH:'状态或物品冲突',
  EPISTEMIC_LEAK:'知情或剧透冲突', STYLE_SEVERE_DRIFT:'文风硬冲突',
}
watch(() => card.value?.id, () => { version.value = 'final'; display.value = 'diff'; edited.value = raw.value })
watch(raw, text => { edited.value = text }, { immediate:true })
watch(() => draft.value?.anchor, async anchor => {
  if (!anchor) return
  await nextTick()
  root.value?.querySelector('textarea[data-shallow-instruction]')?.focus()
}, { immediate:true })
function onChanged() {
  shallow.changed()
  void shallow.reconcile().catch(() => {})
}
onMounted(() => window.addEventListener('writing-document-changed', onChanged))
onBeforeUnmount(() => window.removeEventListener('writing-document-changed', onChanged))

const error = ref('')
watch([() => work.work?.id, draft], async ([workId, current], _, onCleanup) => {
  savedDrafts.value = []
  error.value = ''
  if (!workId || current) return
  let stale = false
  onCleanup(() => { stale = true })
  try {
    const rows = await pendingShallowDrafts(workId)
    if (!stale) savedDrafts.value = rows
  } catch (e) { if (!stale) error.value = e.message }
}, { immediate:true })
function retry() {
  version.value = 'final'
  shallow.generate()
}
async function copyCandidate() {
  try {
    await navigator.clipboard.writeText(candidate.value)
    window.$msg?.success('已复制稿件')
  } catch (e) { error.value = e.message }
}
function start(operation) {
  error.value = ''
  try { shallow.open(operation) }
  catch (e) { error.value = e.message }
}
function materialMode(id, kind) {
  const target = kind === 'Lore' ? 'Lore' : 'Characters'
  const d = draft.value
  return d['locked'+target].includes(id) ? 'lock' : d['excluded'+target].includes(id) ? 'exclude' : 'auto'
}
function setMaterial(id, kind, mode) {
  const d = draft.value
  d['locked'+kind] = d['locked'+kind].filter(item => item !== id)
  d['excluded'+kind] = d['excluded'+kind].filter(item => item !== id)
  if (mode === 'lock') d['locked'+kind].push(id)
  if (mode === 'exclude') d['excluded'+kind].push(id)
}
function close() { shallow.close(); emit('close') }
</script>

<template>
  <section ref="root" class="shallow-writing" aria-label="浅眠正文创作">
    <header class="shallow-actions">
      <strong>正文创作</strong>
      <button type="button" aria-controls="shallow-style" :aria-expanded="styleOpen" :disabled="busy" @click="styleOpen = !styleOpen">文风设置</button>
      <button type="button" :disabled="busy" @click="close">返回对话</button>
    </header>
    <ShallowStyleProfile v-if="styleOpen" id="shallow-style" />
    <div v-if="!draft" class="shallow-actions">
      <button v-for="operation in SHALLOW_OPERATIONS" :key="operation" type="button" :disabled="ai.busy" @click="start(operation)">{{ operation }}</button>
    </div>
    <details v-if="!draft && savedDrafts.length" open>
      <summary>待审稿件（{{ savedDrafts.length }}）</summary>
      <p v-for="row in savedDrafts" :key="row.id">
        <button type="button" :disabled="busy" @click="shallow.restore(row.draft)">
          {{ work.chapters.find(ch => ch.id === row.draft.card.anchorId)?.title || '原章节' }} · 待{{ pendingStageLabels[row.draft.card.shallowReview.pendingStage] }}
          · {{ row.draft.card.text.slice(0, 24) }}
        </button>
      </p>
    </details>
    <p v-if="error" role="alert">{{ error }}</p>
    <template v-if="draft">
      <details class="shallow-material">
        <summary aria-label="本轮选材">
          <span>{{ !draft.useStyle ? '文风 · 本轮停用' : material.style ? '文风画像' : '文风 · 待学习' }}</span>
          <span>铁律 {{ material.core.length }} · 相关设定 {{ material.related.length + material.supplemental.length }}</span>
          <span>人物 {{ material.active.length }}</span>
        </summary>
        <fieldset :disabled="busy || !!card">
          <label><input v-model="draft.useStyle" type="checkbox" /> 使用作品文风与原文范段</label>
          <p v-if="card && material.exemplarCount">本轮使用 {{ material.exemplarCount }} 段同类原文。</p>
          <details v-if="lore.options.length">
            <summary>设定条目</summary>
            <label v-for="item in lore.options" :key="item.id" class="shallow-material-option"
              :data-included="[...material.core,...material.related,...material.supplemental].includes(item.id)">
              <span>{{ item.path }}</span>
              <span v-if="item.weight === 'core'">常驻铁律</span>
              <select v-else :value="materialMode(item.id,'Lore')" @change="setMaterial(item.id,'Lore',$event.target.value)">
                <option value="auto">自动</option><option value="lock">锁定</option><option value="exclude">本轮排除</option>
              </select>
            </label>
          </details>
          <details v-if="characters.options.length">
            <summary>人物资料</summary>
            <label class="shallow-material-option">视角人物
              <select v-model="draft.povId"><option value="">由正文判断</option><option v-for="item in characters.options" :key="item.id" :value="item.id">{{ item.name }}</option></select>
            </label>
            <label v-for="item in characters.options" :key="item.id" class="shallow-material-option" :data-included="material.active.includes(item.id)">
              <span>{{ item.name }}</span>
              <select :disabled="draft.povId === item.id" :value="materialMode(item.id,'Characters')" @change="setMaterial(item.id,'Characters',$event.target.value)">
                <option value="auto">自动</option><option value="lock">锁定</option><option value="exclude">本轮排除</option>
              </select>
            </label>
          </details>
        </fieldset>
      </details>

      <form v-if="!card" @submit.prevent="shallow.generate()">
        <p>{{ draft.operation }} · {{ draft.anchor.label }}</p>
        <textarea v-model="draft.instruction" data-shallow-instruction :disabled="busy" rows="2" aria-label="正文创作要求" placeholder="本轮写作要求"></textarea>
        <div class="shallow-actions">
          <button v-if="progress" type="button" @click="shallow.stop()">停止</button>
          <button v-else type="submit" data-testid="shallow-generate" :disabled="ai.busy || !ai.ready || ai.privacy">开始写作</button>
          <span v-if="!ai.ready">请先配置模型</span><span v-else-if="ai.privacy">隐私模式已开启</span>
        </div>
      </form>
      <div v-if="progress" class="shallow-progress" role="status" :data-phase="progress.phase">
        <progress :value="stageIndex[progress.phase]" max="3" aria-label="起草、核查、修订进度"></progress>
        <span>{{ phases[progress.phase] }}<template v-if="progress.count">（{{ progress.count }} 处）</template></span>
        <button v-if="card" type="button" @click="shallow.stop()">停止</button>
      </div>
      <p v-if="draft.error" role="alert">{{ draft.error }}</p>

      <article v-if="card" class="shallow-candidate" data-testid="shallow-candidate">
        <div class="shallow-actions">
          <strong>{{ pending ? '待' + pending : card.status === 'applied' ? '已采纳' : issues?.length ? '有待判断的问题' : '核查通过' }}</strong>
          <button v-if="pending && !progress" type="button" :disabled="busy || ai.busy || ai.privacy || !ai.ready" @click="retry">重试{{ pending }}</button>
          <button v-if="pending" type="button" @click="copyCandidate">复制稿件</button>
          <button v-if="card.shallowReview.hard.length && card.shallowReview.pendingStage !== 'revision'" type="button" :aria-pressed="initial" :disabled="busy || card.status === 'applied'"
            @click="version = initial ? 'final' : 'initial'">{{ initial ? '返回候选' : '查看初稿对照' }}</button>
        </div>
        <details v-if="card.shallowReview.hard.length || card.shallowReview.soft.length" :open="!!issues?.length">
          <summary>核查与自动修正</summary>
          <p v-if="card.shallowReview.repairError">{{ card.shallowReview.repairError }}</p>
          <ul v-if="issues?.length" class="shallow-issues">
            <li v-for="(issue, index) in issues" :key="index">{{ labels[issue.type] }} · {{ issue.reason }}<q>{{ issue.quote }}</q></li>
          </ul>
          <p v-else-if="card.shallowReview.repaired && !pending">已完成一轮定向修正与复核。</p>
          <ul v-if="card.shallowReview.soft.length"><li v-for="note in card.shallowReview.soft" :key="note">{{ note }}</li></ul>
        </details>
        <div class="shallow-actions" aria-label="候选显示方式">
          <button v-for="option in [['diff','逐字对照'],['preview','纯净预览'],['edit','手动调整']]" :key="option[0]" type="button"
            :disabled="!!pending && option[0] === 'edit'" :aria-pressed="display === option[0]" @click="display = option[0]">{{ option[1] }}</button>
        </div>
        <pre v-if="display === 'diff'" aria-label="逐字改动"><component v-for="(part,i) in segments" :key="i" :is="part.tag">{{ part.value }}</component></pre>
        <pre v-else-if="display === 'preview'">{{ candidate }}</pre>
        <textarea v-else v-model="edited" rows="7" aria-label="调整候选正文" :disabled="busy || card.status === 'applied'"></textarea>
        <p v-if="edited !== raw">核查记录对应模型原候选。</p>
        <p v-if="reason" role="status">{{ reason }}</p>
        <div class="shallow-actions">
          <button v-if="card.status === 'applied'" type="button" :disabled="busy" @click="shallow.undo()">撤销采纳</button>
          <button v-else-if="!pending" type="button" data-testid="shallow-accept" :disabled="busy || !!reason" @click="shallow.accept(candidate)">{{ initial ? '采纳初稿' : '采纳候选' }}</button>
          <details v-if="pending">
            <summary>丢弃待审稿</summary>
            <button type="button" :disabled="busy" @click="shallow.discard()">确认丢弃本轮稿件</button>
          </details>
          <button v-else type="button" :disabled="busy" @click="shallow.close()">结束本轮</button>
        </div>
      </article>
    </template>
  </section>
</template>

<style scoped>
.shallow-writing { flex: 1; min-height: 0; overflow: auto; padding: 12px; font-size: .87rem; line-height: 1.55; }
.shallow-actions, summary { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.shallow-actions strong { margin-inline-end: auto; }
.shallow-writing > *, .shallow-candidate > *, .shallow-style > * { margin-block: 0 9px; }
.shallow-writing :deep(button), .shallow-writing :deep(select), .shallow-writing :deep(textarea) {
  font: inherit; color: inherit; background: var(--sd-surface, var(--agent-raised, transparent));
  border: 1px solid var(--sd-line-strong, var(--agent-line, var(--border))); border-radius: 8px; padding: 4px 7px;
}
.shallow-writing :deep(button:not(:disabled)), summary { cursor: pointer; }
.shallow-writing :deep(button:disabled) { opacity: .46; }
.shallow-writing :deep(select option) { background: var(--sd-popover-bg, var(--agent-raised, var(--surface))); }
.shallow-writing :deep(textarea) { display: block; width: 100%; box-sizing: border-box; resize: vertical; }
.shallow-writing :deep(fieldset) { border: 0; padding: 4px 0; margin: 0; min-inline-size: 0; }
summary span { border: 1px solid var(--sd-line-strong, var(--agent-line, var(--border))); padding: 2px 7px; border-radius: 20px; }
.shallow-writing :deep(.shallow-material-option) { display:flex; gap:8px; justify-content:space-between; align-items:center; margin:5px 0; }
.shallow-material-option[data-included="true"] { color: var(--sd-accent, var(--agent-accent, inherit)); }
.shallow-progress { display: grid; gap: 5px; }
progress { width: 100%; accent-color: var(--sd-accent, var(--agent-accent)); }
pre { min-height: 60px; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; }
del { color: var(--sd-danger, #b84844); background: color-mix(in srgb, currentColor 15%, transparent); }
ins { color: var(--panel-success, #208259); background: color-mix(in srgb, currentColor 15%, transparent); text-decoration: none; }
.shallow-issues, [role="alert"] { color: var(--sd-danger, var(--panel-danger, #b84844)); }
q { display: block; }
</style>
