import { autosave } from '../autosave.js'
import { db } from '../../db/database.js'
import { readSourceSnapshot } from '../../db/project-repo.js'
import { sourceManifest } from '../project/normalize.js'
import { checkAbort, tokens } from '../project/text.js'
import { snapshotWork } from './contracts.js'
import { assembleShallowContext } from './novel-context.js'
import { freezeStage, loadStageConfig } from './stage-config.js'
import { chatStream } from './provider.js'
import { kbQuery } from './retrieval.js'
import { normalizeWritingAnchor } from './writing-anchor.js'
import { assertShallowPromptBudget, runWriteReviewRepair } from './write-review-repair.js'
import { withShallowRun } from './shallow-run-state.js'

export function freezeShallowWritingContext(work, anchor) {
  const snapshot = snapshotWork(work)
  snapshot.mubuTagMeta = JSON.parse(JSON.stringify(work.mubuTagMeta || {}))
  return { snapshot, anchor: normalizeWritingAnchor(anchor, snapshot, anchor.chapterId), bookRevision: sourceManifest(snapshot).hash }
}

export async function shallowStageRequest(ai, phaseNames) {
  const config = await loadStageConfig()
  const selection = { providers: ai.providers, presets: ai.presets, currentProviderId: ai.activeProviderId, currentModel: ai.model }
  const stages = Object.fromEntries(phaseNames.map(phase => [phase, freezeStage(config, phase, selection)]))
  const configs = Object.fromEntries(await Promise.all(phaseNames.map(async phase => [phase, await ai.buildOpts(stages[phase])])))
  const request = async (phase, messages, signal) => {
    checkAbort(signal)
    const opts = configs[phase]
    assertShallowPromptBudget(messages, opts)
    const result = await chatStream({ ...opts, signal, messages })
    ai.addUsage(result.usage || { total_tokens: messages.reduce((n, message) => n + tokens(message.content), 0) + tokens(result.text), estimated: true })
    if (['length', 'max_tokens', 'tool_calls', 'tool_use', 'content_filter'].includes(result.finishReason)) {
      throw new Error('模型未完整交付此阶段结果，请缩小目标或提高模型输出预算。')
    }
    return result.text
  }
  const vectorLookup = async (work, anchor, query, signal) => {
    const opts = configs.drafting
    if (!opts?.embeddings?.enabled) return {}
    const { cards, vectorStatus } = await kbQuery({ work, query, task:'lore', kind:'loreterm', limitTokens:1000,
      asOfChapterId:anchor.chapterId, writingBoundary:{ chapterId:anchor.chapterId, end:anchor.cutoff }, opts:{ ...opts, signal }, embeddings:opts.embeddings })
    if (vectorStatus.mode !== 'hybrid') return {}
    return Object.fromEntries(cards.filter(card => card.refType === 'lore').map((card, rank) => [card.refId, Math.max(.75, 1-rank*.04)]))
  }
  return { stages, request, vectorLookup }
}

export async function generateShallowWriting(work, ai, anchor, options = {}, onCheckpoint) {
  if (ai.busy) throw new Error('请等待当前任务结束')
  if (!ai.ready) throw new Error('请先配置可用的模型')
  if (ai.privacy) throw new Error('隐私模式已开启，浅眠正文任务需要发送原文材料')
  const { snapshot, bookRevision, anchor: frozenAnchor } = freezeShallowWritingContext(work, anchor)
  const workId = snapshot.work.id
  const previous = options.resumeCard
  if (previous && (!previous.shallowReview?.pendingStage || !previous.shallowResume ||
      previous.workId !== workId || previous.anchorId !== anchor.chapterId || previous.source.bookRevision !== bookRevision ||
      JSON.stringify(previous.source.taskRequest.writingAnchor) !== JSON.stringify(frozenAnchor))) {
    throw new Error('作品资料或写作位置已变化，已保留原稿，请重新定位后生成。')
  }
  const frozenOptions = JSON.parse(JSON.stringify(Object.fromEntries(
    ['instruction','operation','parentText','lockedLore','excludedLore','lockedCharacters','excludedCharacters','povId','linkIds','useStyle','taskRequest','routePlan']
      .map(key => [key, options[key]]),
  )))
  const checkCurrent = () => {
    if (work.work?.id !== workId || ai.privacy) throw new Error('作品或隐私设置已切换，任务已停止')
  }
  return withShallowRun(workId, async (signal, report) => {
    await autosave.flushAll()
    checkCurrent()
    if (sourceManifest(await readSourceSnapshot(workId)).hash !== bookRevision) throw new Error('正文或作品资料已变化，请重新从编辑器启动')
    checkAbort(signal)
    if (previous) await assertShallowSources(previous)
    const phases = previous ? ['review'] : ['drafting', 'review']
    if (previous?.shallowReview.pendingStage !== 'recheck') phases.push('revision')
    const { stages, request, vectorLookup } = await shallowStageRequest(ai, phases)
    checkAbort(signal)
    const input = previous?.shallowResume.input ?? await assembleShallowContext(snapshot, frozenAnchor, { ...frozenOptions, vectorLookup }, signal)
    const parentText = previous?.shallowResume.parentText ?? frozenOptions.parentText ?? ''
    const resume = previous && { ...previous.shallowReview, draft:previous.shallowReview.draft.slice(parentText.length) }
    const op = anchor.mode === 'replace' ? 'chapter.rewrite' : 'chapter.continue'
    const id = previous?.id ?? crypto.randomUUID()
    const source = previous?.source ?? { bookRevision, shallowStyleRevision: input.styleRevision, shallowTagMeta: input.tagMeta,
      taskRequest: { ...frozenOptions.taskRequest, type: op, writingAnchor: frozenAnchor } }
    // 只保存重试审修所用的写作材料。模型配置与凭据在重试时重新读取。
    const { instruction, operation, core, related, characters, outline, material } = input
    const reviewInput = { instruction, operation, core, related, characters, outline, material,
      anchor:{ left:input.anchor.left, right:input.anchor.right },
      style:{ metrics:{ pov:input.style?.metrics?.pov }, bannedCliches:input.style?.bannedCliches } }
    function result(review) {
      const text = parentText + review.candidate
      const card = {
        id, kind: 'draft', task: anchor.mode === 'replace' ? 'rewrite' : 'plot', taskType: op,
        workId, anchorId: anchor.chapterId, sourceHash: anchor.sourceHash, original: anchor.selection, text, opening: text, editText: text,
        complete: !review.pendingStage, status: 'proposed', source,
        shallowReview: { ...review, draft:parentText + review.draft },
      }
      if (review.pendingStage) card.shallowResume = { parentText, input:reviewInput }
      return { card, material }
    }
    const review = await runWriteReviewRepair(input, (...args) => {
      checkCurrent()
      return request(...args)
    }, { signal, stages, resume, onPhase:report, onCheckpoint: state => onCheckpoint?.(result(state)) })
    checkCurrent()
    return result(review)
  })
}

export async function assertShallowSources(card) {
  if (!card.shallowReview) return
  const [style, meta] = await Promise.all([
    db.aistyle.get('style_' + card.workId), db.appconfig.get('mubutagmeta:' + card.workId),
  ])
  if ((style?.updatedAt || 0) !== card.source.shallowStyleRevision || card.source.shallowTagMeta !== JSON.stringify(meta?.value || {})) {
    throw new Error('本轮文风或设定权重已更新，请重新生成候选')
  }
}
