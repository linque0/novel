/**
 * 角色随机轮盘 · 桌面版可选 AI 融合生成服务（仅限桌面版，不同步到 DSH 插件版）：
 * - 复用软件设置中已配置的模型供应商（useAiStore().buildOpts() + chatStream）；
 * - 将逐个轮盘抽选出的零散要素融合塑形为一份结构化、有张力的原创人物档案预览。
 */
import { chatStream, AI_ERROR_CODES, AiProviderError } from './ai/provider.js'
import { assembleCharacterFromDraws, targetSlotLabel } from './character-wheel-model.js'
import { splitTagString, uniqTags } from './character-tags.js'

export function isDesktopWheelAiHost() {
  if (typeof __NS_PLUGIN__ !== 'undefined' && __NS_PLUGIN__) return false
  return typeof window !== 'undefined' && typeof window.native?.credentialDecrypt === 'function'
}

export function canUseWheelAi(aiStore) {
  if (!isDesktopWheelAiHost() || !aiStore) return false
  const p = aiStore.activeProvider
  return !!(p && String(p.baseURL || '').trim() && String(p.activeModel || '').trim())
}

function extractJsonObject(rawText) {
  const text = String(rawText || '').trim()
  if (!text) return null
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1].trim() : text
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) return null
  try {
    return JSON.parse(candidate.slice(start, end + 1))
  } catch {
    return null
  }
}

function sanitizeAiDraft(parsed, fallbackDraft) {
  if (!parsed || typeof parsed !== 'object') return fallbackDraft
  const name = String(parsed.name || '').trim() || fallbackDraft.name
  const aliases = String(parsed.aliases || '').trim()
  const roleParts = Array.isArray(parsed.role)
    ? parsed.role.flatMap((x) => splitTagString(x))
    : splitTagString(parsed.role)
  const role = uniqTags(roleParts).slice(0, 8).join('/') || fallbackDraft.role
  const tags = uniqTags(
    Array.isArray(parsed.tags)
      ? parsed.tags.flatMap((x) => splitTagString(x))
      : splitTagString(parsed.tags)
  ).slice(0, 12)
  const fields = { ...fallbackDraft.fields }
  if (parsed.fields && typeof parsed.fields === 'object' && !Array.isArray(parsed.fields)) {
    for (const [k, v] of Object.entries(parsed.fields)) {
      const key = String(k || '').trim()
      const val = String(v ?? '').trim()
      if (key && key !== '一句话' && val) fields[key] = val
    }
  }
  const content = String(parsed.biography || parsed.content || '').trim() || fallbackDraft.content
  return {
    name,
    aliases,
    role,
    tags: tags.length ? tags : fallbackDraft.tags,
    fields,
    content
  }
}

export async function generateCharacterWithAi({ aiStore, work, draws, signal, onDelta } = {}) {
  if (!isDesktopWheelAiHost()) {
    throw new AiProviderError(AI_ERROR_CODES.NOT_CONFIGURED, 'AI 融合生成仅在桌面版可用')
  }
  if (!aiStore) {
    throw new AiProviderError(AI_ERROR_CODES.NOT_CONFIGURED, 'AI 配置尚未就绪')
  }
  if (!aiStore.loaded && typeof aiStore.loadSettings === 'function') {
    await aiStore.loadSettings()
  }

  const fallbackDraft = assembleCharacterFromDraws(draws)
  const opts = await aiStore.buildOpts()

  const workTitle = String(work?.work?.title || '').trim()
  const workGenre = String(work?.work?.genre || '').trim()
  const workSummary = String(work?.work?.summary || work?.work?.description || '').trim().slice(0, 400)
  const existingNames = (work?.liveCharacters || [])
    .map((c) => String(c.name || '').trim())
    .filter(Boolean)
    .slice(0, 24)

  const elementLines = (draws || [])
    .filter((d) => d && String(d.text || '').trim())
    .map((d, i) => `${i + 1}. 【${d.wheelName}】（建议落位：${targetSlotLabel(d)}）：${String(d.text).trim()}`)
    .join('\n')

  const systemPrompt = [
    '你是一位擅长塑造立体小说人物的资深编剧与设定师。',
    '用户刚刚通过「角色随机轮盘」抽出一组性格、能力、外貌、怪癖或秘密要素，请你把这些零散要素有机融合成一位鲜活、有内在因果与戏剧张力的原创角色。',
    '严格以纯 JSON 对象输出，不要附加任何解释或额外文本，JSON 结构如下：',
    '{',
    '  "name": "契合作品气质的角色姓名（不要与已有角色重名）",',
    '  "aliases": "1~2个自然贴合的别名或称呼，用 / 分隔，可为空",',
    '  "role": "角色定位，多个用 / 分隔，如 配角/导师",',
    '  "tags": ["3~6个精炼标签"],',
    '  "fields": { "字段名": "凝练设定内容（保留并润色用户抽中要素对应的字段）" },',
    '  "biography": "220~380字的人物小传，分2~3个自然段，自然串联所有抽中要素，展现人物的来历、矛盾与行动动机"',
    '}'
  ].join('\n')

  const userLines = []
  if (workTitle) userLines.push(`作品名：《${workTitle}》`)
  if (workGenre) userLines.push(`题材/类型：${workGenre}`)
  if (workSummary) userLines.push(`作品简介：${workSummary}`)
  if (existingNames.length) userLines.push(`已有角色名（请避开重名）：${existingNames.join('、')}`)
  userLines.push('本次轮盘抽中的全部角色要素：')
  userLines.push(elementLines || '（无具体要素，请自由构思一位令人印象深刻的新角色）')
  userLines.push('请严格按要求返回 JSON。')

  const result = await chatStream({
    ...opts,
    temperature: Math.max(0.75, Math.min(1.05, Number(opts.temperature) || 0.85)),
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userLines.join('\n') }
    ],
    signal,
    onDelta
  })

  const parsed = extractJsonObject(result?.text)
  if (!parsed) {
    throw new Error('模型返回内容未能解析为结构化角色数据，请重试或改用本地拼装')
  }
  return {
    draft: sanitizeAiDraft(parsed, fallbackDraft),
    model: opts.model,
    usage: result?.usage || null
  }
}
