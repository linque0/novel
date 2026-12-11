import assert from 'node:assert/strict'
import { connect } from './_cdp-lib.mjs'
import { VERIFY_BOOKS } from './verify-seeds.mjs'

const cdp = await connect('127.0.0.1:5173', 9222)
async function evaluate(fn, arg) {
  const result = await cdp.evalx('(' + fn + ')(' + JSON.stringify(arg) + ')')
  if (result?.PAGE_ERR) throw new Error(result.PAGE_ERR)
  return result
}
async function waitFor(fn, arg) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await evaluate(fn, arg)) return
    await cdp.sleep(100)
  }
  throw new Error('Dev 页面未进入预期状态。')
}

let configured
try {
  await waitFor(() => !!window.__ns?.getWork)
  configured = await evaluate(async () => {
    const locationInfo = await window.native?.getDataLocation()
    if (location.origin !== 'http://127.0.0.1:5173' || !/[-_]dev(?:[\\/"]|$)/i.test(JSON.stringify(locationInfo))) {
      throw new Error('仅允许连接 dev profile。')
    }
    const { useAiStore } = await import('/src/stores/ai.js')
    const ai = useAiStore()
    if (!ai.loaded) await ai.loadSettings()
    return { model: ai.model, ready: ai.ready }
  })

  await evaluate(async () => {
    const { useUiStore } = await import('/src/stores/ui.js')
    const { useShallowDraftStore } = await import('/src/stores/shallow-draft.js')
    const { autosave } = await import('/src/services/autosave.js')
    const ui = useUiStore(), work = window.__ns.getWork(), db = window.__ns.db
    const book = (await db.works.toArray()).find(w => !w.deletedAt && w.title === '批注验证书')
    if (!book) throw new Error('缺少已登记的批注验证书。')
    const chapter = (await db.chapters.where('workId').equals(book.id).toArray()).find(ch => !ch.deletedAt && ch.content?.includes('data-dl-target'))
    if (!chapter) throw new Error('批注验证书缺少含双链的章节。')
    const previous = { workId:work.work?.id, chapterId:work.selChapterId, tab:work.tab, skin:ui.skin, experimental:ui.experimentalFeatures,
      aiDrawerOpen:ui.aiDrawerOpen, focusMode:ui.focusMode, readMode:ui.readMode }
    const shallow = useShallowDraftStore()
    window.__phaseOneVerify = { ui, work, db, book, chapter, previous, shallow, autosave, touched:false }
    await ui.setSkin('dsh')
    await ui.setPref('experimentalFeatures', true)
    ui.focusMode = false
    ui.readMode = false
    ui.aiDrawerOpen = false
    if (work.work?.id !== book.id) await work.open(book.id)
    work.tab = 'chapters'
    work.selChapterId = chapter.id
    return true
  })
  await waitFor(() => window.__ns.editorTarget?.chapterId === window.__phaseOneVerify.chapter.id)

  await evaluate(async () => {
    const test = window.__phaseOneVerify
    const editor = window.__ns.editor
    const schema = editor.state.schema
    const link = editor.state.doc.firstChild.content.content.flatMap(node => node.marks).find(mark => mark.type.name === 'dlLink')
    if (!link) throw new Error('验证书现有双链未加载。')
    const annotation = schema.marks.annotation.create({ noteId:'shallow-test', color:'#e28b6a' })
    const para = schema.nodes.paragraph.create(null, [
      schema.text('走向'), schema.text('雾港', [link]), schema.text('，他把'), schema.text('铜符', [annotation]), schema.text('藏了起来。'),
    ])
    test.touched = true
    editor.commands.setContent(schema.nodes.doc.create(null, [para]).toJSON())
    await test.autosave.flushAll()
    test.anchorHtml = editor.getHTML()
    editor.commands.setTextSelection({ from:1, to:editor.state.doc.content.size-1 })
    editor.view.dom.querySelector('p').dispatchEvent(new KeyboardEvent('keydown', { key:'k', ctrlKey:true, bubbles:true, cancelable:true }))
    return true
  })
  await waitFor(() => !!document.querySelector('.inline-ai-bar'))
  await evaluate(() => {
    const button = [...document.querySelectorAll('.inline-ai-bar button')].find(el => el.textContent.trim() === '润色改写')
    button.click()
  })
  await waitFor(() => !!document.querySelector('.shallow-writing [data-shallow-instruction]') && !!document.querySelector('.shallow-writing-range'))
  console.log('PASS 从正文 Ctrl+K 发起改写，选区锁定高亮并打开选材抽屉')

  const phases = await evaluate(async () => {
    const test = window.__phaseOneVerify, { work, shallow, db } = test, { anchor } = shallow.current
    const { freezeShallowWritingContext } = await import('/src/services/ai/shallow-writing.js')
    const { runWriteReviewRepair } = await import('/src/services/ai/write-review-repair.js')
    const { withShallowRun } = await import('/src/services/ai/shallow-run-state.js')
    const phases = []
    const review = await withShallowRun(work.work.id, (signal, report) => runWriteReviewRepair(
      { anchor, style:{ bannedCliches:['时间仿佛静止'] }, core:[], instruction:'保留双链与批注文字' },
      async (stage, messages) => {
        await new Promise(resolve => setTimeout(resolve, 100))
        phases.push(document.querySelector('.shallow-progress')?.dataset.phase)
        if (stage === 'drafting') return '走向雾港，时间仿佛静止，他把铜符藏了起来。'
        if (stage === 'revision') return '{"edits":[{"quote":"时间仿佛静止，","replacement":""},{"quote":"时间仿佛静止","replacement":"雾气停在巷口"}]}'
        return '{"hard":[],"soft":[]}'
      }, { signal, onPhase:report },
    ))
    const { bookRevision } = freezeShallowWritingContext(work, anchor)
    const meta = await db.appconfig.get('mubutagmeta:' + work.work.id)
    const style = await db.aistyle.get('style_' + work.work.id)
    const card = {
      id:crypto.randomUUID(), kind:'draft', task:'rewrite', taskType:'chapter.rewrite', workId:work.work.id, anchorId:anchor.chapterId,
      complete:true, original:anchor.selection, sourceHash:anchor.sourceHash, text:review.candidate, status:'proposed', shallowReview:review,
      source:{ bookRevision, shallowStyleRevision:style?.updatedAt || 0, shallowTagMeta:JSON.stringify(meta?.value || {}),
        taskRequest:{ type:'chapter.rewrite', writingAnchor: anchor } },
    }
    test.cardId = card.id
    shallow.current.material = { core:[], related:[], supplemental:[], active:[], style:false }
    shallow.current.card = card
    return phases
  })
  assert.deepEqual(phases, ['drafting','review','revision','recheck'])
  await waitFor(() => !!document.querySelector('[data-testid=shallow-candidate] ins'))
  console.log('PASS 确定性样本展示起草、核查、修订和复核进度及逐字差异')

  await evaluate(() => document.querySelector('[data-testid=shallow-accept]').click())
  await waitFor(() => {
    const draft = window.__phaseOneVerify.shallow.current
    if (draft.error) throw new Error(draft.error)
    return draft.card.status === 'applied'
  })
  await evaluate(async () => {
    const editor = window.__ns.editor, test = window.__phaseOneVerify
    if (!editor.getHTML().includes('data-dl-target') || !editor.getHTML().includes('data-note-id') ||
      !editor.getText().includes('雾气停在巷口')) throw new Error('采纳未保留原有标记或未写入修改。')
    const { memoryJob } = await import('/src/services/ai/memory-queue-core.js')
    test.memoryJobId = memoryJob(test.work.activeChapter).id
    editor.commands.undo()
    if (editor.getHTML() !== test.anchorHtml) throw new Error('编辑历史无法一次恢复全部原文与格式。')
  })
  console.log('PASS 一键采纳保留双链与批注，编辑历史一次完整撤销')
} finally {
  await evaluate(async () => {
    const test = window.__phaseOneVerify
    if (!test) return
    const { work, ui, chapter, db, previous, autosave, shallow, cardId } = test
    await autosave.flushAll()
    if (test.touched) {
      const index = work.chapters.findIndex(ch => ch.id === chapter.id)
      work.chapters[index] = chapter
      window.__ns.editor?.commands.setContent(chapter.content, false)
      autosave.mark('chapters', chapter)
      await autosave.flushAll()
      const saved = await db.chapters.get(chapter.id)
      if (saved?.content !== chapter.content) throw new Error('验证书原正文恢复失败。')
    }
    if (cardId) {
      // Remove only this check's application receipt and its generated candidate's job.
      const rows = await db.airuns.where('workId').equals(chapter.workId).filter(row => row.cardId === cardId).toArray()
      await db.airuns.bulkDelete(rows.map(row => row.id))
      const job = test.memoryJobId && await db.airuns.get(test.memoryJobId)
      if (job?.type === 'memory-queue' && job.chapterId === chapter.id) await db.airuns.delete(job.id)
    }
    shallow.close()
    if (previous.workId && work.work?.id !== previous.workId) await work.open(previous.workId)
    if (!previous.workId) work.work = null
    if (previous.workId) { work.tab = previous.tab; work.selChapterId = previous.chapterId }
    await ui.setSkin(previous.skin)
    await ui.setPref('experimentalFeatures', previous.experimental)
    ui.aiDrawerOpen = previous.aiDrawerOpen
    ui.focusMode = previous.focusMode
    ui.readMode = previous.readMode
    delete window.__phaseOneVerify
  })
}

const expectedModel = 'deepseek/deepseek-v4.1-flash'
if (process.argv.includes('--real')) {
  if (!configured.ready || configured.model !== expectedModel) {
    console.error('INCOMPLETE 真实模型对照：dev 没有已就绪的 ' + expectedModel)
    process.exit(2)
  }
  const assessment = await evaluate(async ({ model, registered }) => {
    const { useAiStore } = await import('/src/stores/ai.js')
    const { ordered } = await import('/src/services/ai/knowledge.js')
    const { snapshotWork } = await import('/src/services/ai/contracts.js')
    const { assembleShallowContext } = await import('/src/services/ai/novel-context.js')
    const { shallowStageRequest } = await import('/src/services/ai/shallow-writing.js')
    const { runWriteReviewRepair, writingMessages } = await import('/src/services/ai/write-review-repair.js')
    const { plainChapter } = await import('/src/services/project/text.js')
    const ai = useAiStore(), { db } = window.__ns
    const endpoint = new URL(ai.activeProvider.baseURL)
    if (ai.privacy || endpoint.protocol !== 'https:' || ['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname)) throw new Error('未能确认真实 HTTPS 模型服务或隐私模式开启。')
    const { readSourceSnapshot } = await import('/src/db/project-repo.js')
    const signal = AbortSignal.timeout(120000)
    const books = (await db.works.toArray()).filter(w => !w.deletedAt && registered.includes(w.title))
    let input, fixture
    for (const work of books) {
      const book = snapshotWork(await readSourceSnapshot(work.id))
      book.mubuTagMeta = (await db.appconfig.get('mubutagmeta:' + work.id))?.value || {}
      if (!book.chapters.some(ch => ch.status === 'done' && plainChapter(ch).length >= 200)) continue
      for (const chapter of ordered(book).slice(1)) {
        const left = plainChapter(chapter)
        const context = await assembleShallowContext(book, { chapterId:chapter.id, mode:'insert', cutoff:left.length, left, selection:'', right:'' },
          { instruction:'续写约 100 字，继续当前视角，保持既有设定和人物已知信息。' }, signal)
        if (!context.style?.metrics || !context.exemplars.length || !context.core.length) continue
        input = context
        fixture = work.title
        break
      }
      if (input) break
    }
    if (!input) throw new Error('已登记样书缺少有效的定稿范段或核心设定，无法比较双轨与完整约束。')
    const { request, stages } = await shallowStageRequest(ai, ['drafting','review','revision'])
    if (Object.values(stages).some(stage => stage.model !== model || stage.providerId !== ai.activeProviderId)) throw new Error('当前阶段模型未统一使用指定服务。')
    const baselineText = await request('drafting', writingMessages(input, stages.drafting, { baseline:true }), signal)
    const baseline = await runWriteReviewRepair(input, (stage, messages, s) => stage === 'drafting' ? baselineText : request(stage,messages,s), { signal, stages })
    const enhanced = await runWriteReviewRepair(input, request, { signal, stages })
    const categories = issues => Object.fromEntries(['STYLE_SEVERE_DRIFT','LORE_VIOLATION','EPISTEMIC_LEAK'].map(type =>
      [type, issues.filter(issue => issue.type === type).length]))
    const blacklist = text => input.style.bannedCliches.filter(term => text.includes(term)).length
    return { model, fixture, task:'同章同指令续写，单次成对样本',
      baseline:{ blacklist:blacklist(baseline.draft), draft:categories(baseline.hard) },
      enhanced:{ blacklist:blacklist(enhanced.draft), draft:categories(enhanced.hard), final:categories(enhanced.residual) } }
  }, { model:expectedModel, registered:VERIFY_BOOKS.map(book => book.title) })
  console.log(JSON.stringify(assessment))
}
process.exit(0)
