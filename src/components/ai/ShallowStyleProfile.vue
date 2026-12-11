<script setup>
import { onBeforeUnmount, ref, watch } from 'vue'
import { useAiStore } from '../../stores/ai.js'
import { useWorkStore } from '../../stores/work.js'
import { confirmedStyleSamples } from '../../services/ai/novel-context.js'
import { openStyleProfileRepository, STYLE_FIELDS, styleAnalysisMessages, styleSnapshot } from '../../services/ai/style-profile.js'
import { shallowStageRequest } from '../../services/ai/shallow-writing.js'
import { parseShallowJson } from '../../services/ai/write-review-repair.js'
import { snapshotWork } from '../../services/ai/contracts.js'
import { checkAbort } from '../../services/project/text.js'

const ai = useAiStore(), work = useWorkStore()
const emit = defineEmits(['saved'])
const profile = ref(null), chapters = ref([]), banned = ref(''), error = ref(''), running = ref(false)
let version = 0, controller

watch(() => work.work?.id, async id => {
  const token = ++version
  controller?.abort()
  profile.value = null
  error.value = ''
  if (!id) return
  const snapshot = snapshotWork(work)
  try {
    const repository = await openStyleProfileRepository()
    const [saved, samples] = await Promise.all([repository.read(id), confirmedStyleSamples(snapshot)])
    if (token !== version) return
    profile.value = saved
    chapters.value = samples
    banned.value = saved.bannedCliches.join('\n')
  } catch (e) { if (token === version) error.value = e.message }
}, { immediate: true })

onBeforeUnmount(() => { version++; controller?.abort() })
watch(() => ai.privacy, privacy => { if (privacy) controller?.abort() })

async function save(analyze = false) {
  if (!profile.value || running.value) return
  running.value = true
  error.value = ''
  const current = structuredClone(JSON.parse(JSON.stringify(profile.value)))
  const workId = current.workId
  const signal = (controller = new AbortController()).signal
  try {
    current.bannedCliches = banned.value.split(/\n+/)
    const { style, sources } = styleSnapshot(await confirmedStyleSamples(snapshotWork(work)), current)
    Object.assign(current, { metrics: style.metrics, sourceChaptersHash: style.sourceChaptersHash, status: sources.length ? 'ready' : 'draft' })
    if (analyze && current.semanticSourceHash !== style.sourceChaptersHash) {
      if (!ai.ready || ai.busy || ai.privacy) throw new Error('文风提炼需要可用模型，并且隐私模式须关闭。')
      if (!sources.length) throw new Error('请先确认至少一章包含作者手写正文的章节。')
      const { request, stages } = await shallowStageRequest(ai, ['memory'])
      checkAbort(signal)
      if (ai.privacy) throw new Error('隐私模式已开启，已停止文风提炼。')
      const semantic = parseShallowJson(await request('memory', styleAnalysisMessages(sources, style.metrics, stages.memory), signal))
      if (!Object.keys(STYLE_FIELDS).every(key => typeof semantic?.[key] === 'string')) throw new Error('模型返回的文风卡缺少必要字段。')
      current.profile = semantic
      current.semanticSourceHash = style.sourceChaptersHash
    }
    checkAbort(signal)
    const repository = await openStyleProfileRepository()
    const saved = await repository.save(workId, current, current.updatedAt)
    if (!signal.aborted && work.work?.id === workId) {
      profile.value = saved
      banned.value = saved.bannedCliches.join('\n')
      emit('saved')
    }
  } catch (e) { if (!signal.aborted) error.value = e.message }
  finally { running.value = false }
}
</script>

<template>
  <section class="shallow-style">
    <h3>作品文风</h3>
    <p v-if="error" role="alert">{{ error }}</p>
    <fieldset v-if="profile" :disabled="running">
      <legend>基准章节</legend>
      <p>留空时，按可用手写正文篇幅自动挑选最多五章。续写时仅使用当前位置之前已定稿的章节。</p>
      <label v-for="chapter in chapters" :key="chapter.id" class="shallow-material-option">
        <input v-model="profile.benchmarkChapterIds" type="checkbox" :value="chapter.id" /> {{ chapter.title }}
      </label>
      <p v-if="!chapters.length">暂无可用于学习的定稿正文。</p>
      <p v-if="profile.metrics">平均句长 {{ profile.metrics.avgSentenceLen }} 字 · 对白占比 {{ Math.round(profile.metrics.dialogueRatio * 100) }}%</p>
      <label v-for="(label, key) in STYLE_FIELDS" :key="key">{{ label }}
        <textarea v-model="profile.authoredProfile[key]" :placeholder="profile.profile[key] || '可手填或由模型提炼'" rows="2"></textarea>
      </label>
      <label>禁用词，每行一项<textarea v-model="banned" rows="4"></textarea></label>
      <label>补充写作要求<textarea v-model="profile.authorOverrideNotes" rows="2"></textarea></label>
      <div class="shallow-actions">
        <button type="button" data-testid="style-profile-save" @click="save(false)">保存文风</button>
        <button type="button" :disabled="ai.busy || ai.privacy || !ai.ready || !chapters.length" @click="save(true)">用模型提炼并保存</button>
      </div>
    </fieldset>
  </section>
</template>
