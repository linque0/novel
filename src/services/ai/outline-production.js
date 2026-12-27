import { planPointsByChapter, validateScenes } from './outline-route.js'
import { chapterHash, plainChapter } from '../project/text.js'
import { validateOutlineGraph } from './outline-layout.js'

export const scenePrompt = '按照本章路线安排 3–5 个场景。只输出 JSON {"scenes":[{"goal":"本场目标","pov":"视角人物名","characters":"以顿号分隔的人名","hints":"伏笔埋设与回收","pointIds":["本章纲点id"],"targetWords":600}]}。每个必达纲点至少分配一次。前文已发生的情节不要重复，下游禁止事项不得提前兑现。'
export const coveragePrompt = '核验每一个必达纲点，按实际正文判断。只输出 JSON {"rows":[{"id":"纲点id","status":"已完成或部分完成或未完成或发生偏离","quote":"能唯一定位的连续原文"}]}。每个纲点只列一次。未完成可以空引句，其余必须逐字引用。'
const extractPrompt = '仅提取本页已经写出的事件、转折、冲突及伏笔，按出现顺序排列。计划仅用于比对，不得把计划当作事实。只输出 JSON {"events":[{"title":"事件","points":"情节摘要","quote":"本页内唯一的连续原文","planIds":["已对应的计划纲点id"]}]}。计划外事件的 planIds 为空数组。每条引句不超过 300 字，无法唯一定位时给出页内 UTF-16 start。'
const linkPrompt = '找出事件间有正文依据的因果、伏笔埋设与回收、冲突或关联，重点关注跨章关系。只输出 JSON {"edges":[{"from":0,"to":1,"kind":"因果","label":"说明"}]}，from 和 to 使用事件编号且从前指向后。没有依据时返回空数组。'

export async function writeRouteChapter(run, generate, save) {
  const current = run.route[run.index]
  if (run.receipt) throw new Error('本章已确认，请手动进入下一章。')
  validateScenes(run.scenes,current.must_hit)
  while (run.completed.length < run.scenes.length) {
    const i = run.completed.length
    const scene = run.scenes[i]
    const instruction = [
      run.instruction, '只写本章第'+(i+1)+'场，共'+run.scenes.length+'场，约'+scene.targetWords+'字。承接前文，不重复已有内容，不输出场景标题。',
      '本场任务 '+JSON.stringify(scene),
      '本场必达 '+JSON.stringify(current.must_hit.filter(p => scene.pointIds.includes(p.id))),
      '后续场景保留 '+JSON.stringify(run.scenes.slice(i+1).map(s => s.goal)),
    ].filter(Boolean).join('\n')
    const result = await generate({
      instruction, routePlan:current, parentText:run.text ? run.text + '\n\n' : '', resumeCard:run.pending,
      operation:'按大纲逐场续写',
    }, async ({card}) => {
      run.pending = card
      await save()
    })
    const card = result.card
    if (!card.complete) throw new Error('本场审修尚未完成。')
    run.text = card.text
    run.completed.push({id:card.id, residual:card.shallowReview.residual, soft:card.shallowReview.soft})
    run.card = card
    run.pending = null
    await save()
  }
}

export async function extractWrittenOutline(work, chapterIds, readPage, ask) {
  const nodes = [], comparison = []
  const plans = planPointsByChapter(work)
  for (const chapterId of chapterIds) {
    const chapter = work.chapters.find(c => c.id === chapterId && !c.deletedAt)
    const original = plainChapter(chapter)
    if (!original) throw new Error('请选择已有正文的章节。')
    const plan = plans.get(chapterId) || []
    const matched = new Set(), added = [], first = nodes.length
    const hash = chapterHash(chapter)
    let cursor = 0
    while (cursor !== null) {
      const base = cursor
      let text = ''
      for (let i = 0; i < 4 && cursor !== null; i++) {
        const page = readPage(chapterId,cursor)
        if (page.error || page.sourceHash !== hash || !page.text || !original.startsWith(page.text,cursor) ||
            (page.nextCursor !== null && page.nextCursor !== cursor + page.text.length)) {
          throw new Error('章节分页中断或来源版本已变化。')
        }
        text += page.text
        cursor = page.nextCursor
      }
      if (cursor === null && base + text.length !== original.length) throw new Error('章节未完整读取。')
      const result = await ask(extractPrompt,{chapter:chapter.title, text, plan})
      if (!Array.isArray(result?.events)) throw new Error('缺失事件清单。')
      for (const event of result.events) {
        const quote = String(event.quote || '').trim()
        const start = Number.isInteger(event.start) ? event.start : text.indexOf(quote)
        if (!quote || start < 0 || text.slice(start,start+quote.length) !== quote ||
            (!Number.isInteger(event.start) && text.indexOf(quote,start+1) !== -1)) throw new Error('事件引句无法在本页唯一定位。')
        if (!event.title?.trim() || !event.points?.trim() || !Array.isArray(event.planIds) ||
            event.planIds.some(id => !plan.some(point => point.id === id))) throw new Error('事件或关联纲点无效。')
        for (const id of event.planIds) matched.add(id)
        if (!event.planIds.length) added.push(event.title)
        nodes.push({chapterId, title:event.title, points:event.points, children:[],
          evidence:[{sourceType:'chapter',sourceId:chapterId,sourceHash:hash,quote,start:base+start}]})
      }
    }
    if (nodes.length === first) throw new Error('「'+chapter.title+'」未提取到有引句的事件，请重试。')
    comparison.push({chapterId,title:chapter.title, missing:plan.filter(p => !matched.has(p.id)), added})
  }
  const events = nodes.map(({chapterId,title,points},index) => ({index,chapterId,title,points}))
  const edges = []
  // 跨批次保留相邻事件，限制长卷的单次输入大小。
  for (let i = 0; i < events.length; i += 32) {
    const group = events.slice(Math.max(0,i-6),i+32)
    if (group.length < 2) continue
    const links = await ask(linkPrompt,{events:group})
    if (!Array.isArray(links?.edges)) throw new Error('反推连线清单无效。')
    for (const edge of links.edges) {
      if (!group.some(e => e.index === edge.from) || !group.some(e => e.index === edge.to)) throw new Error('连线超出本批事件。')
      if (edge.to >= i) edges.push(edge)
    }
  }
  return {nodes, comparison, graph:validateOutlineGraph({edges},nodes,chapterIds), evidence:nodes[0].evidence}
}
