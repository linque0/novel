// 在内存中渲染真实设定页头和图谱工具栏，不打开作品库或启动 Electron。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { build } from 'esbuild'
import { parse, compileScript } from '@vue/compiler-sfc'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'

const result = await build({
  stdin: {
    contents: `export {default as Head} from './LoreHead.vue'
               export {default as Bar} from './LoreGraphBar.vue'
               export {default as Modes} from './LoreMapModes.vue'`,
    resolveDir: process.cwd() + '/src/components/skins/latent/lore'
  },
  bundle: true, write: false, platform: 'node', format: 'cjs', external: ['vue'],
  plugins: [{
    name: 'lore-header',
    setup(ctx) {
      ctx.onResolve({filter:/stores\/(work|ui)$|^naive-ui$/}, () => ({path:'store', namespace:'mock'}))
      ctx.onLoad({filter:/.*/, namespace:'mock'}, () => ({
        contents: `import {inject} from 'vue'
          export const useUiStore = () => inject('ui')
          export const useWorkStore = () => ({work:{title:'沉星港'}, mubuIndex:{byId:new Map(), live:[]}, mubuPath:()=>[]})
          export const NPopover = () => null`
      }))
      ctx.onLoad({filter:/\.vue$/}, ({path}) => {
        if (path.endsWith('OIcon.vue')) return {contents:'export default () => null'}
        const { descriptor } = parse(readFileSync(path,'utf8'), {filename:path})
        return {contents:compileScript(descriptor, {id:path, inlineTemplate:true}).content}
      })
    }
  }]
})
const mod = {exports:{}}
new Function('require','module','exports',result.outputFiles[0].text)(createRequire(import.meta.url),mod,mod.exports)
const {Head,Bar,Modes} = mod.exports

function renderHead(loreView,galaxy) {
  const app = createSSRApp({render:()=>h(Head,{galaxy})})
  app.provide('ui',{loreView,loreScope:'all',loreReturn:[],loreForward:[]})
  return renderToString(app)
}

test('关系星系只显示导航路径、视图与链接入口，不重复堆叠标题和统计',async()=>{
  const markup = await renderHead('map',{title:'设定集总览',stats:'琉璃图谱',path:[{id:'n',title:'旧钟塔'}]})
  assert.doesNotMatch(markup, /<h1|lore-meta|设定集总览|琉璃图谱/)
  assert.match(markup,/全部设定.*沉星港.*旧钟塔/s)
  assert.match(markup,/后退.*前进.*链接与引用/s)
  assert.equal(markup.match(/data-lore-view=/g).length,3)
  assert.match(await renderHead('map',null),/<h1[^>]*>视觉导图/)
  assert.match(await renderHead('write',null),/<h1[^>]*>全部条目/)
})

test('阅读页把标题和统计移入正文，紧凑路径仍提供视图切换、链接和历史', async () => {
  const markup = await renderHead('detail', null)
  assert.match(markup, /lore-head--reading/)
  assert.doesNotMatch(markup, /<h1|lore-meta/)
  assert.match(markup, /后退.*前进.*全部设定.*阅读视图.*链接与引用/s)
  assert.match(markup, /<select[^>]*aria-label="设定视图"/)
})

test('两种关系图共用模式切换和专注入口，专注期间保留工具和退出按钮',async()=>{
  const render = focused=>renderToString(h(Bar,{focused},()=>h('span','图谱工具')))
  const normal = await render(false), focused = await render(true)
  assert.equal(normal.match(/role="tablist"/g).length,1)
  assert.match(normal,/aria-selected="true">关系星系/)
  assert.match(normal,/层级导图.*图谱工具.*专注看图/s)
  assert.doesNotMatch(focused,/role="tablist"/)
  assert.match(focused,/图谱工具.*退出专注/s)
  assert.match(await renderToString(h(Modes,{mode:'hierarchy'})),/aria-selected="true">层级导图/)
})
