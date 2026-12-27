import assert from 'node:assert/strict'
import { test } from 'node:test'

for (const failedStage of ['review', 'revision', 'recheck']) {
  test('a saved candidate resumes at ' + failedStage + ' without repeating earlier calls', async () => {
    const { runWriteReviewRepair } = await import('../src/services/ai/write-review-repair.js')
    const input = { style: { bannedCliches: ['静止'] } }
    const calls = []
    let saved, phase, fail = true
    const options = {
      onPhase: name => { phase = name },
      onCheckpoint: async state => { saved = JSON.parse(JSON.stringify(state)) },
    }
    const request = async () => {
      calls.push(phase)
      if (phase === 'drafting') return '时间静止。'
      assert.equal(saved.pendingStage, phase)
      if (fail && phase === failedStage) throw new Error('模拟超时')
      if (phase === 'revision') return '{"edits":[{"quote":"静止","replacement":"流逝"}]}'
      return '{"hard":[],"soft":[]}'
    }
    await assert.rejects(runWriteReviewRepair(input, request, options), /模拟超时/)
    assert.equal(saved.draft, '时间静止。')
    assert.equal(saved.candidate, failedStage === 'recheck' ? '时间流逝。' : saved.draft)
    assert.equal(saved.pendingStage, failedStage)
    fail = false
    const result = await runWriteReviewRepair(input, request, { ...options, resume: saved })
    assert.deepEqual(calls, ['drafting', 'review', 'revision', 'recheck'].flatMap(name => name === failedStage ? [name, name] : [name]))
    assert.equal(result.draft, '时间静止。')
    assert.equal(result.candidate, '时间流逝。')
    assert.ok(!result.pendingStage)
    assert.deepEqual(result.residual, [])
  })
}

test('bad review JSON, invalid repairs and cancellation retain the last completed stage', async () => {
  const { runWriteReviewRepair } = await import('../src/services/ai/write-review-repair.js')
  let saved
  const input = { style: { bannedCliches: ['静止'] } }
  const onCheckpoint = async state => { saved = structuredClone(state) }
  await assert.rejects(runWriteReviewRepair(input, async stage => stage === 'drafting' ? '静止。' : 'oops', { onCheckpoint }), /结构化/)
  assert.equal(saved.pendingStage, 'review')
  await assert.rejects(runWriteReviewRepair(input, async stage => stage === 'review' ? '{"hard":[],"soft":[]}' : '{}',
    { onCheckpoint, resume: saved }), /局部修改/)
  assert.equal(saved.pendingStage, 'revision')
  const ctrl = new AbortController()
  await assert.rejects(runWriteReviewRepair(input, async () => {
    ctrl.abort()
    return '{"edits":[{"quote":"静止","replacement":"流逝"}]}'
  }, { signal: ctrl.signal, onCheckpoint, resume: saved }), { name: 'AbortError' })
  assert.equal(saved.candidate, '静止。')
  assert.equal(saved.pendingStage, 'revision')
})

test('inline checkpoints are isolated by book, survive reload and reject stale updates and deletion', async t => {
  const { db } = await import('../src/db/database.js')
  const { pendingShallowDrafts, saveShallowCheckpoint } = await import('../src/db/writing-repo.js')
  const rows = new Map()
  t.mock.method(db, 'transaction', async (mode, table, fn) => fn())
  t.mock.method(db.airuns, 'put', async row => rows.set(row.id, structuredClone(row)))
  t.mock.method(db.airuns, 'get', async id => structuredClone(rows.get(id)))
  t.mock.method(db.airuns, 'delete', async id => rows.delete(id))
  t.mock.method(db.airuns, 'where', index => {
    assert.equal(index, '[workId+type]')
    return { equals: ([workId, type]) => ({
      sortBy: async () => structuredClone([...rows.values()].filter(row => row.workId === workId && row.type === type)),
    }) }
  })
  const draft = { card:{ id:'c', workId:'book', text:'初稿' }, error:'请求失败', applying:false }
  await saveShallowCheckpoint(draft)
  assert.deepEqual(await pendingShallowDrafts('other'), [])
  const [saved] = await pendingShallowDrafts('book')
  assert.equal(saved.draft.error, '')
  draft.card.text = '修订稿'
  await saveShallowCheckpoint(draft)
  await assert.rejects(saveShallowCheckpoint(saved.draft), /另一窗口/)
  await assert.rejects(saveShallowCheckpoint(saved.draft, { remove:true }), /另一窗口/)
  const [latest] = await pendingShallowDrafts('book')
  assert.equal(latest.draft.card.text, '修订稿')
  await saveShallowCheckpoint(latest.draft, { remove:true })
  await assert.rejects(saveShallowCheckpoint(draft), /另一窗口/)
  assert.deepEqual(await pendingShallowDrafts('book'), [])
})

test('writer receives a stable prefix; review is isolated and repair is bounded', async () => {
  const { writingMessages, runWriteReviewRepair } = await import('../src/services/ai/write-review-repair.js')
  const { hashContent } = await import('../src/services/project/text.js')
  const input = { style: { bannedCliches: ['时间仿佛静止'] }, core: [{ text: '月光不可伤人' }], history: [],
    outline: {}, anchor: { left: '雾中', selection: '', right: '' }, instruction: '续写' }
  const a = writingMessages(input, { skill: { text: '保持视角' } })
  const b = writingMessages({ ...input, instruction: '再续写' }, { skill: { text: '保持视角' } })
  assert.deepEqual(a.slice(0, -1), b.slice(0, -1))
  assert.equal(hashContent(a[0].content), hashContent(b[0].content))
  assert.notDeepEqual(a.at(-1), b.at(-1))
  const phases = []
  const result = await runWriteReviewRepair(input, async (stage, messages) => {
    phases.push(stage)
    if (stage === 'review') {
      assert.equal(messages.length, 2)
      assert(!messages[0].content.includes('保持视角'))
      return '{"hard":[],"soft":[]}'
    }
    if (stage === 'revision') return '{"edits":[]}'
    return '时间仿佛静止。'
  }, { stages: { drafting: { skill: { text: '保持视角' } } } })
  assert.deepEqual(phases, ['drafting', 'review', 'revision', 'review'])
  assert.equal(result.residual[0].type, 'STYLE_SEVERE_DRIFT')
})

test('soft notes never invoke repair and stopping drops an in-flight result', async () => {
  const { runWriteReviewRepair } = await import('../src/services/ai/write-review-repair.js')
  const calls = []
  const input = { anchor:{ left:'雾中' }, instruction:'续写' }
  const pass = await runWriteReviewRepair(input, async stage => {
    calls.push(stage)
    return stage === 'drafting' ? '他走进雾里。' : '{"hard":[],"soft":["可少一点描写"]}'
  })
  assert.deepEqual(calls, ['drafting','review'])
  assert.equal(pass.candidate, pass.draft)
  const ctrl = new AbortController()
  await assert.rejects(runWriteReviewRepair(input, async stage => {
    assert.equal(stage, 'drafting')
    ctrl.abort()
    return '迟到的模型结果'
  }, { signal:ctrl.signal }), { name:'AbortError' })
})

test('core rules are mandatory, lore graph stops after two hops, and trivial needs explicit selection', async () => {
  const { loreConstraintAdapter } = await import('../src/services/ai/shallow-constraints.js')
  const mubu = ['core', 'key', 'standard', 'accent', 'trivial'].map((weight, i) => ({ id: String(i), weight, text: ['铁律','雾港','守灯人','宵禁','闲谈'][i] }))
  const lorelinks = [[1,2], [2,3], [3,4]].map(([a,b]) => ({ fromKind:'mubu', toKind:'mubu', fromId:String(a), toId:String(b) }))
  const pack = loreConstraintAdapter({ mubu, lorelinks }, { query: '[[雾港]]有动静', exclude: ['0'] })
  assert.deepEqual(pack.core.map(x => x.id), ['0'])
  assert.deepEqual(pack.related.map(x => x.id), ['1','2','3'])
  assert(loreConstraintAdapter({ mubu, lorelinks }, { query: '[[闲谈]]' }).related.some(x => x.id === '4'))
})

test('confirmed author samples omit AI paragraphs and all text beyond the cursor', async () => {
  const { authorSamples, styleMetrics, trackAiParagraphs } = await import('../src/services/ai/style-metrics.js')
  const prior = { id:'a', status:'done', content:'守灯人停在檐下。', fmt:'text' }
  const chapter = { ...prior, content:'守灯人停在檐下。\n\n模型生成的话。\n\n未来的秘密。' }
  chapter.aiStyleParagraphs = trackAiParagraphs(prior, chapter, '模型生成的话。')
  const rows = authorSamples([chapter], { chapterId:'a', cutoff: 17 })
  assert.deepEqual(rows[0].paragraphs, ['守灯人停在檐下。'])
  assert.equal(styleMetrics(rows[0].paragraphs).shortSentenceRatio, 1)
})

test('aistyle saves by work, preserves author edits, and rejects stale simultaneous writes', async () => {
  const { styleProfileRepository, styleSnapshot } = await import('../src/services/ai/style-profile.js')
  const rows = new Map()
  const repository = styleProfileRepository({
    get: async id => structuredClone(rows.get(id)),
    put: async row => { rows.set(row.id, structuredClone(row)) },
  }, fn => fn())
  const draft = await repository.read('book')
  assert(draft.bannedCliches.includes('时间仿佛静止'))
  const saved = await repository.save('book', { ...draft, authoredProfile:{ dialogueStyle:'克制' }, bannedCliches:[] }, draft.updatedAt)
  assert.equal(rows.get('style_book').workId, 'book')
  assert.equal(styleSnapshot([], await repository.read('book')).style.profile.dialogueStyle, '克制')
  assert.deepEqual(saved.bannedCliches, [])
  await assert.rejects(repository.save('book', draft, draft.updatedAt), /其他窗口/)
  assert.equal((await repository.read('other')).authoredProfile.dialogueStyle, '')
})

test('POV separates only evidenced knowledge and relations outside the chapter are omitted', async () => {
  const { characterConstraintAdapter } = await import('../src/services/ai/shallow-constraints.js')
  const work = { characters:[{ id:'a', name:'阿青' },{ id:'b', name:'阿洛' }], relations:[
    { fromId:'a', toId:'b', label:'同 road', effectiveChapterId:'before' },
    { fromId:'a', toId:'b', label:'背叛', effectiveChapterId:'after' },
  ] }
  const pack = characterConstraintAdapter(work, { query:'阿青看到阿洛。', povId:'a', chapterId:'current', order:['before','current','after'],
    previous:[{ summary:'找到铜符', knownBy:['a'] }, { summary:'铜符有主人', knownBy:['b'] }] })
  assert.deepEqual(pack.contacts.map(x => x.label), ['同 road'])
  assert.deepEqual(pack.perspective.known.map(x => x.summary), ['找到铜符'])
  assert.deepEqual(pack.perspective.narratorOnly.map(x => x.summary), ['铜符有主人'])
})

test('rich text patch preserves untouched protected marks and refuses edits inside a link', async () => {
  const { Schema } = await import('@tiptap/pm/model')
  const { EditorState } = await import('@tiptap/pm/state')
  const { buildProsePatch } = await import('../src/services/ai/prose-patch.js')
  const schema = new Schema({ nodes:{ doc:{content:'paragraph+'}, paragraph:{content:'text*'}, text:{} }, marks:{ dl:{} } })
  const doc = schema.node('doc',{},[schema.node('paragraph',{},[schema.text('到'),schema.text('雾港',[schema.mark('dl')]),schema.text('等人。')])])
  const state = EditorState.create({ doc })
  const { transaction } = buildProsePatch(state, { from:1, to:doc.content.size-1 }, '在雾港等待。')
  assert.equal(transaction.doc.textContent, '在雾港等待。')
  assert.equal(transaction.doc.firstChild.child(1).marks[0].type.name, 'dl')
  assert.match(buildProsePatch(state, { from:1, to:doc.content.size-1 }, '到雾城等人。').reason, /双链/)
})

test('a long edit preserves an unchanged region between disjoint replacements', async () => {
  const { proseEdits } = await import('../src/services/ai/prose-diff.js')
  const anchor = '秋分那天，旅人把从海岸拾来的八枚黑石放上窗台，一直等到钟声停下。故事从这里转向，北来的驿使刚好也抵达了城门。'
  const before = '甲'.repeat(1100) + anchor + '乙'.repeat(1100)
  const after = '丙'.repeat(1100) + anchor + '丁'.repeat(1100)
  const edits = proseEdits(before, after)
  assert.deepEqual(edits.map(edit => [edit.from, edit.to, edit.text.length]), [
    [0,1100,1100], [1100 + anchor.length,before.length,1100],
  ])
  assert.deepEqual(edits, [
    { from:0, to:1100, text:'丙'.repeat(1100) },
    { from:1100 + anchor.length, to:before.length, text:'丁'.repeat(1100) },
  ])
})
