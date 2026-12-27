// 仅在 Node 内存中渲染真实 SFC。拦截 Store 与数据库导入，不连接桌面或用户数据。
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { compileScript, parse } from '@vue/compiler-sfc'
import { createSSRApp, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'

async function renderShell(dev, { expanded = false, focused = false, stage, preview, composition, legacy = false } = {}) {
  const dir = './src/components/skins/latent/outline'
  const result = await build({
    stdin: {
      contents: `export {default as Canvas} from '${dir}/OutlineCanvas.vue'
      export { OUTLINE_LAYOUT_KEY as key } from '${dir}/outline-layout.js'`,
      resolveDir: process.cwd()
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['vue'],
    define: { 'import.meta.env': JSON.stringify({ DEV: dev, VITE_OUTLINE_STAGE: stage }) },
    loader: { '.webp': 'empty', '.css': 'empty' },
    plugins: [
      {
        name: 'isolated-canvas',
        setup(ctx) {
          ctx.onResolve(
            { filter: /stores\/(work|ui|ai)$|services\/doublelinks$|db\/database$|^naive-ui$/ },
            () => ({ path: 'dependencies', namespace: 'test' })
          )
          ctx.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
            contents: `
        import {inject} from 'vue'
        export const useWorkStore=()=>inject('work'),useAiStore=()=>({loaded:true}),useUiStore=()=>({})
        export const uid=()=>{throw Error('unexpected write')}
        export const parseTokens=()=>[],findByTitle=()=>null,targetById=()=>null,parseTarget=()=>null,jumpTo=()=>{},KIND_LABEL={}
        export const NDropdown=(_,ctx)=>ctx.slots.default?.(),NPopover=NDropdown,NSlider=NDropdown
      `
          }))
          ctx.onLoad({ filter: /\.vue$/ }, ({ path }) => {
            if (
              !/\b(OutlineCanvas|OutlineAreas|OutlineBands|OutlineDock|OutlineGlyph|OutlineCardText|OutlinePlacementGhost)\.vue$/.test(
                path
              )
            )
              return { contents: 'export default ()=>null' }
            const { descriptor } = parse(readFileSync(path, 'utf8'), { filename: path })
            return { contents: compileScript(descriptor, { id: path, inlineTemplate: true }).content }
          })
        }
      }
    ]
  })
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    createRequire(import.meta.url),
    mod,
    mod.exports
  )
  const { Canvas, key } = mod.exports
  const app = createSSRApp({ render: () => h(Canvas) })
  const cards = [
    { kind: 'container', id: 'box', canvasX: 0, canvasY: 0, title: '第一幕', rels: [] },
    { kind: 'event', id: 'start', title: '开场', parentId: 'box', canvasX: 0, canvasY: 0, rels: [] }
  ]
  if (legacy) cards[0].textboxes = [{text:'旧稿注释'}]
  let olBoard=null
  if (composition) {
    cards.forEach(n=>n.workId='test')
    cards[1].rels=[{id:'r',kind:'伏笔',toId:'outside',label:'真实去向',arrows:'->'}]
    cards.push({workId:'test',id:'outside',kind:'event',canvasX:740,canvasY:30,title:'后续事件',rels:[]})
    olBoard={workId:'test',version:1,revision:1,
      bands:[{id:'row',scopeId:null,axis:'row',areaId:'a',rect:{x:-140,y:-90,w:570,h:300},title:'自定义故事线',style:{}}],
      areas:[{id:'a',scopeId:null,title:'序章',parentAreaId:null}],
      members:{box:{rowId:'row',areaId:'a',colId:null,manualAxes:[]}}}
  }
  const before = structuredClone(cards)
  app.provide('work', {
    work: { id: 'test', title: '样书' },
    liveOlnodes: () => cards,
    olnodes: cards, olBoard,
    canvasPrefs: { closedAreas:composition==='closed'?['a']:[], foldedBands:composition==='pin'?['row']:[], scopeId: legacy ? 'box' : null, expanded: expanded ? ['box'] : [], cameras: {} },
    olUndo: [],
    olRedo: [],
    liveChapters: [],
    liveVolumes: [],
    characters: [],
    lore: [],
    links: []
  })
  app.provide(key, {
    preview:ref(preview),
    focused: ref(focused),
    detailTarget: ref(null),
    leftVisible: ref(false),
    rightVisible: ref(false),
    activeDrawer: ref(null)
  })
  const rendered = await renderToString(app)
  assert.deepEqual(cards,before)
  return rendered
}

test('幻流开发界面显示单行工具、双视图入口和容器数量，保留原布局回退路径', async () => {
  const baseline = await renderShell(true)
  assert.ok(baseline.includes('oc-cprogress'))
  const first = await renderShell(true, { stage: 'reading' })
  assert.ok(first.includes('oc-dock-zoom') && !first.includes('新建或管理分栏'))
  const html = await renderShell(true, { stage: 'areas' })
  for (const label of ['故事结构', '撤销', '重做', '专注模式', '多选', '适应当前层', '1 个事件', '分栏'])
    assert.ok(html.includes(label), label)
  assert.ok(!html.includes('oc-cprogress') && !html.includes('新建事件') && !html.includes('分栏管理'))
  const opened = await renderShell(true, { stage: 'reading', expanded: true, focused: true })
  assert.ok(opened.includes('退出专注') && opened.includes('开场') && opened.includes('oc-dock-zoom'))
  const old = await renderShell(false)
  assert.ok(old.includes('oc-cprogress') && old.includes('新建事件') && !old.includes('oc-dock-zoom'))
})

test('工作区手动开关优先于开发默认值，旧文本框在原层仍可阅读', async () => {
  const html = await renderShell(true, { preview:true, legacy:true })
  assert.ok(html.includes('旧稿注释') && html.includes('oc-dock-zoom'))
  const closed = await renderShell(true, { preview:false, stage:'reading' })
  assert.ok(closed.includes('oc-cprogress') && !closed.includes('oc-dock-zoom'))
})

test('同一场景渲染分栏、折叠交点和区域卡，三种状态均能看到真实连线', async () => {
  for (const composition of ['open','pin','closed']) {
    const html=await renderShell(true,{preview:true,composition})
    assert.ok(html.includes('data-area-id="a"'),composition)
    assert.equal(html.includes('data-bound="a"'),composition!=='closed')
    assert.equal(html.includes('data-band-id="row"'),composition!=='closed')
    assert.equal(html.includes('class="ob-pin'),composition==='pin')
    assert.ok(html.includes('后续事件'))
    assert.ok(html.includes('真实去向'),composition)
    assert.ok(html.includes('oc-edge-hit'),composition)
  }
})
