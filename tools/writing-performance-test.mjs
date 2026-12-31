// 只在内存中运行，不连接应用或作者库。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { computed, ref, watch } from 'vue'
import { createPinia, defineStore } from 'pinia'
import { babelParse } from '@vue/compiler-sfc'
import { catalog, byOrder } from '../src/services/recycle-core.js'
import { projectBook, planProjectionRows } from '../src/services/project/normalize.js'
import { projectGraph } from '../src/services/project/graph.js'
import { chunkText } from '../src/services/project/chunker.js'
import { tokens } from '../src/services/project/text.js'

const source = file => readFileSync(new URL('../src/' + file, import.meta.url), 'utf8')
function declarations(file, names, env) {
  const text = source(file)
  const lines = []
  for (const stmt of babelParse(text, { sourceType: 'module' }).program.body) {
    const node = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt
    const name = node?.id?.name || node?.declarations?.[0]?.id?.name
    if (name && names.includes(name)) lines.push(text.slice(node.start, node.end))
  }
  return new Function(...Object.keys(env), lines.join('\n') + '\nreturn {' + names + '}')(...Object.values(env))
}

test('开书仅跳过迁移后会重读的资料，缺失附件的章节仍保留原关联', async () => {
  const reads = []
  const links = [{id:'link',entityType:'chapter',entityId:'c',assetId:'missing'}]
  const db = { works:{ get: async id => ({id}) }, links:{toArray:async()=>links} }
  for (const table of ['volumes','chapters','outlines','characters','relations','lorecats','lore','snippets',
    'assets','mubu','annotations','lorelinks']) {
    db[table] = { where: () => ({ equals: workId => ({ toArray: async () => {
      reads.push(table)
      return table === 'assets' ? [] : [{id:'c',workId}]
    } }) }) }
  }
  const {loadWorkBundle} = declarations('db/repo.js',['loadWorkBundle'], {
    db, readOutlineBundle: async () => { reads.push('board'); return {olnodes:[{id:'n'}]} }
  })
  const open = await loadWorkBundle('w',{forOpen:true})
  assert.equal(reads.some(t => ['mubu','annotations','board'].includes(t)),false)
  assert.deepEqual(open.links,links)
  assert.equal(open.chapters[0].id,'c')
  reads.length = 0
  const full = await loadWorkBundle('w')
  assert.equal(['mubu','annotations','board'].every(t=>reads.includes(t)),true)
  assert.deepEqual(full.links,links)
  assert.equal(full.olnodes[0].id,'n')
})

test('只在空闲时准备相邻页，输入中、取消或换书后不会继续加载', async () => {
  const { WORK_NAVIGATION } = await import('../src/components/app-navigation.js')
  const calls = [], frames = new Map()
  let allowed = true, next = 0, resume
  const { scheduleAdjacentViews } = declarations('components/workspace-views.js', ['scheduleAdjacentViews'], {
    WORK_NAVIGATION,
    window: {
      requestIdleCallback(fn) { frames.set(++next,fn); return next },
      cancelIdleCallback(id) { frames.delete(id) }
    },
    prepareWorkspaceTab(key, latent) {
      calls.push([key,latent])
      if (key === 'characters') return new Promise(done => { resume = done })
      return null
    }
  })
  function idle() {
    const [id, run] = [...frames][0]
    frames.delete(id)
    return run()
  }
  const first = scheduleAdjacentViews('chapters',true,()=>allowed)
  assert.equal(calls.length,0)
  await idle()
  assert.deepEqual(calls,[['outline',true]])
  assert.equal(frames.size,0)
  first()
  const stop = scheduleAdjacentViews('lore',false,()=>allowed)
  const waiting = idle()
  assert.deepEqual(calls.at(-1),['characters',false])
  stop()
  resume(true)
  await waiting
  assert.equal(frames.size,0)
  const cancel = scheduleAdjacentViews('outline',true,()=>allowed)
  cancel()
  assert.equal(frames.size,0)
  allowed = false
  scheduleAdjacentViews('snippets',true,()=>allowed)
  await idle()
  assert.equal(calls.length,2)
  assert.equal(frames.size,0)
})

test('正文改字复用树、行和章序，空标题书签、移动、软删除与未分卷均保持正确', () => {
  const repo = declarations('db/repo.js', ['collectExportChapters'], { catalog })
  const { useWorkStore } = declarations('stores/work.js', ['useWorkStore'], { defineStore, byOrder, catalog, repo })
  const work = useWorkStore(createPinia())
  work.volumes = [{ id: 'v2', title: '后', sortOrder: 1 }, { id: 'v1', title: '前', sortOrder: 0 }]
  work.chapters = [{ id: 'a', volumeId: 'v1', title: '', wordCount: 0 },
    { id: 'b', volumeId: 'v2', title: '乙', wordCount: 4 }, { id: 'c', volumeId: 'missing', title: '丙' }]
  work.bookmarks = [{ id: 's', targetId: 'a' }, { id: 't', targetId: 'b', deletedAt: 1 }]
  const text = source('components/ChapterTree.vue')
  const tree = new Function('work','computed',text.slice(text.indexOf('const treeData ='), text.indexOf('const bookmarkedSet =')) + '\nreturn treeData')(work, computed)
  const first = tree.value, row = first[0].children[0], ord = work.chapterOrdinal
  const suffix = computed(() => tree.value[0].children[0].suffix)
  assert.equal(suffix.value, '')
  assert.equal(row.label, '★ ')
  assert.equal(first[1].children[0].label, '乙')
  assert.equal(first[2].key, 'v:orphans')
  assert.equal(ord('c'), 3)
  work.chapters[0].wordCount = 3
  assert.equal(tree.value, first)
  assert.equal(tree.value[0].children[0], row)
  assert.equal(suffix.value, '3字')
  assert.equal(work.chapterOrdinal, ord)
  assert.equal(work.totalWords, 7)
  work.chapters[0].title = '甲'
  assert.equal(tree.value[0].children[0].label, '★ 甲')
  work.bookmarks[0].deletedAt = 1
  work.bookmarks[1].deletedAt = null
  assert.equal(tree.value[0].children[0].label, '甲')
  assert.equal(tree.value[1].children[0].label, '★ 乙')
  work.chapters[0].volumeId = null
  assert.equal(work.chapterOrdinal('b'), 1)
  work.chapters[1].deletedAt = 123
  assert.equal(work.chapterOrdinal('b'), null)
  assert.equal(work.chapterOrdinal('a'), 1)
  assert.deepEqual(work.liveBookmarks, [])
})

test('切片累计权重保留 Unicode、预算、重叠范围、重复段落与定位', () => {
  for (const cost of [4, 7, 37, 128, 640]) {
    const text = ('甲𠮷。a!我🙂abc。\n\n' + 'xyz'.repeat(33)).repeat(9)
    const chunks = chunkText(text, { budget: cost, overlap: 96 })
    assert.equal(chunks.map(c => c.text.slice(c.headLen)).join(''), text)
    for (const [i, part] of chunks.entries()) {
      assert.equal(tokens(part.text), part.tokenEstimate)
      assert.ok(part.tokenEstimate <= cost)
      assert.equal(part.text, text.slice(part.contextStart, part.coreEnd))
      assert.equal(part.coreStart, i ? chunks[i - 1].coreEnd : 0)
      const allowed = Math.min(96, Math.floor(cost / 3))
      assert.ok(tokens(part.text.slice(0, part.headLen)) <= allowed)
      if (i && part.contextStart > chunks[i - 1].coreStart) {
        const prev = [...text.slice(0, part.contextStart)].at(-1)
        assert.ok(tokens(prev + part.text.slice(0, part.headLen)) > allowed)
      }
    }
  }
})

test('索引差异只写变化项，保留同代未改行，修订与删除不遗漏', () => {
  const items = [{id:'a', text:'甲'}, {id:'b', note:'乙', updatedAt:3}, {id:'c'}, {id:'d'}]
  const first = planProjectionRows(items, 'g')
  assert.deepEqual(first.rows, first.puts)
  const next = planProjectionRows([first.rows[0], {note:'乙',id:'b',updatedAt:4}, {id:'c',text:'改'}, {id:'e'}], 'g', first.rows)
  assert.equal(next.rows[0], first.rows[0])
  assert.deepEqual(next.puts.map(r => r.id), ['c','e'])
  assert.deepEqual(next.deletes, ['g:d'])
  assert.equal(planProjectionRows(first.rows, 'new').rows[0].rowKey, 'new:a')
})

test('同代复用对齐完整投影，改字、改名、移卷、重排、依赖、软删除与恢复不串用旧版本', () => {
  const book = {
    work: { id: 'w', title: '书' },
    volumes: [{ id: 'v', title: '卷' }],
    chapters: [{ id: 'a', title: '甲', volumeId: 'v', content: '张三来了。'.repeat(400), fmt: 'text' },
      { id: 'b', title: '乙', volumeId: 'v', content: '没有变化', fmt: 'text' }],
    annotations: [{ id: 'n', chapterId: 'a', text: '张三', note: '提及' }],
    mubu: [{ id: 'p', text: '设定' }, { id: 'leaf', parentId: 'p', text: '地点' }],
    characters: [{ id: 'a1', name: '张三' }], snippets: [{ id: 's', content: '片段', aiLinks: [{ type: 'chapter', id: 'a' }] }]
  }
  let old = projectBook(book)
  function check() {
    const before = structuredClone(old)
    const next = projectBook(book, old.docs, { previousChunks: old.chunks.slice().reverse() })
    const full = projectBook(book, old.docs)
    const stable = result => ({ ...result, docs: result.docs.map(({ updatedAt, ...d }) => d) })
    assert.deepEqual(stable(next), stable(full))
    assert.deepEqual(projectGraph(book, next.docs), projectGraph(book, full.docs))
    assert.deepEqual(old, before)
    old = next
  }
  const kept = old.docs.find(d => d.sourceId === 'b')
  book.chapters[0].content += '尾'
  check()
  assert.equal(old.docs.find(d => d.sourceId === 'b'), kept)
  book.volumes[0].title = '改卷名'
  check()
  assert.notEqual(old.docs.find(d => d.sourceId === 'b'), kept)
  for (const update of [{ title: '改名' }, { status: 'done' }, { sortOrder: 10 }, { volumeId: 'other' }, { deletedAt: 3 }, { deletedAt: null }]) {
    Object.assign(book.chapters[0], update)
    check()
  }
  book.mubu[0].text = '新名称'
  book.characters[0].name = '李四'
  check()
  old.chunks.splice(old.chunks.findIndex(c => c.idx === 1), 1)
  check()
  old.chunks[0].workId = 'other'
  check()
  old.chunks[0].text = '错误'
  check()
})

test('关闭实验功能只标脏，恢复后去重，已刷新作品不重建，恢复备份期间不调度', async () => {
  const state = ref(false), dirty = new Set(), reads = [], timers = new Map()
  let id = 0
  const db = { aiindex: {
    get: async key => ({ status: dirty.has(key) ? 'dirty' : 'ready' }),
    where: () => ({ equals: () => ({ primaryKeys: async () => [...dirty] }) })
  } }
  const api = declarations('services/project/pipeline.js', ['installed','enabled','queue','main','queueProjection','drain',
    'resetQueue','resumeDirty','installProjectionPipeline','projectionRestoreBegin','projectionRestored'], {
    watch, db, window: { addEventListener() {} }, setTimeout(fn) { timers.set(++id, fn); return id },
    clearTimeout(key) { timers.delete(key) }, markProjectionDirty: async key => dirty.add(key),
    ensureProjection: async key => { reads.push(key); dirty.delete(key) },
    suspendProjection() {}, resumeProjection() {}
  })
  api.installProjectionPipeline(() => state.value)
  await api.queueProjection('a')
  assert.ok(dirty.has('a'))
  assert.equal(timers.size, 0)
  state.value = true
  await Promise.resolve()
  await api.queueProjection('a')
  await api.queueProjection('b')
  dirty.delete('b')
  assert.equal(timers.size, 1)
  await api.drain()
  assert.deepEqual(reads, ['a'])
  await api.queueProjection('c')
  api.projectionRestoreBegin()
  assert.equal(timers.size, 0)
  await api.drain()
  assert.deepEqual(reads, ['a'])
  api.projectionRestored()
  await Promise.resolve()
  state.value = false
  assert.equal(timers.size, 0)
})
