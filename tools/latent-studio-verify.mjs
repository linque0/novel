/* 隐现正文界面验证：静态样式、内存模板和选区命令。不启动应用。
 * 用法：node tools/latent-studio-verify.mjs（目标根下）
 */
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { isStudioSkin } from '../src/skins/registry.js'
import { foldWritingFormats } from '../src/components/writing-layout/layout.mjs'
import * as Vue from 'vue'
import { parse } from 'vue/compiler-sfc'
import { compile } from '@vue/compiler-dom'
import postcss from 'postcss'
import { LATIN_FONTS } from '../src/components/skins/latent/settings/settings-prefs.js'
import { CommandManager, extensions, getSchema, isActive } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Underline from '@tiptap/extension-underline'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { history } from '@tiptap/pm/history'

const ROOT = process.cwd()
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const exists = (rel) => fs.existsSync(path.join(ROOT, rel))

const results = []
function check(name, fn) {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (e) {
    results.push({ name, ok: false, reason: e.message })
  }
}

/* ── 1. 样式挂载方式（插件版挂在组件上，不是全局） ── */
check('latent-studio.css 由 Workbench 组件挂载（保证排在其他样式之后）', () => {
  const wb = read('src/components/Workbench.vue')
  assert.match(wb, /<style src="\.\.\/styles\/skins\/latent\/latent-studio\.css"><\/style>/,
    'Workbench 未以 <style src> 挂载 latent-studio.css')
})

check('latent-studio.css 不再由全局 index.js 导入（避免被后续样式覆盖）', () => {
  const idx = read('src/styles/skins/latent/index.js')
  assert.ok(!/^import '\.\/latent-studio\.css'/m.test(idx),
    'index.js 仍在导入 latent-studio.css，会与组件级挂载重复且顺序更早')
})

/* ── 2. 流动背板 ── */
check('Workbench 渲染流动背板并保留可读性遮罩', () => {
  const wb = read('src/components/Workbench.vue')
  assert.match(wb, /class="st-backdrop-wrap"/, '缺背板容器')
  assert.match(wb, /class="st-backdrop" ref="flowCanvas"/, '缺 flowCanvas 画布')
  assert.match(wb, /st-layer vignette/, '缺可读性遮罩')
  assert.doesNotMatch(wb, /st-layer (dots|grain)/, '背板重复叠加点阵或噪点')
})

check('背板在隐现皮肤下才挂载，并随皮肤/模块/模式重建', () => {
  const wb = read('src/components/Workbench.vue')
  assert.match(wb, /v-if="latentSkin" class="st-backdrop-wrap"/, '背板未按 latentSkin 条件渲染')
  assert.match(wb, /if \(!isLatentSkin\(ui\.skin\)\) return/, 'mountFlow 未守卫皮肤')
  assert.match(wb, /ui\.workbenchMode !== 'writing'/, 'mountFlow 未守卫写作模式')
  assert.match(wb, /watch\(\(\) => ui\.skin/, '切皮肤时未重建背板')
  assert.match(wb, /watch\(\(\) => work\.tab/, '切模块时未重建背板')
  assert.match(wb, /watch\(\(\) => ui\.workbenchMode/, '切工作台模式时未重建背板')
})

check('root 元素带 latent-studio 类与 data-flow', () => {
  const wb = read('src/components/Workbench.vue')
  assert.match(wb, /'latent-studio': latentSkin && work\.tab === 'chapters'/, '缺 latent-studio 类条件')
  assert.match(wb, /:data-flow="latentSkin \? 'on' : undefined"/, '缺 data-flow 属性')
})

/* ── 3. 正文 DOM 契约 ── */
check('正文样式依赖的 DOM 类名在组件中存在', () => {
  const css = read('src/styles/skins/latent/latent-studio.css')
  /* 从映射注释里取目标类名，逐个确认它们实际出现在源码里 */
  const targets = [
    ['EditorPane.vue', ['editor-head', 'title-input', 'rich-host', 'rich-inner', 'tiptap']],
    ['EditorToolbar.vue', ['editor-toolbar']],
    ['ChapterTree.vue', ['side-head', 'side-list']],
    ['RightPanel.vue', ['right-panel', 'rp-head', 'rp-title']]
  ]
  for (const [file, classes] of targets) {
    const src = read('src/components/' + file)
    for (const c of classes) {
      assert.ok(src.includes(c), file + ' 缺类名 ' + c)
      assert.ok(css.includes('.' + c), 'latent-studio.css 未针对 .' + c + ' 写规则')
    }
  }
  /* .side-panel 由 Workbench 提供（章节栏容器），不在 ChapterTree 内 */
  assert.ok(read('src/components/Workbench.vue').includes('class="side-panel"'), '缺 .side-panel 容器')
  assert.ok(css.includes('.side-panel'), 'latent-studio.css 未针对 .side-panel 写规则')
})

/* ── 4. 皮肤判断不误伤 ── */
check('isStudioSkin 未把 dsh 算进去（旧皮肤路径不受影响）', () => {
  assert.equal(isStudioSkin('dsh'), false)
  for (const skin of ['gravity', 'glaze', 'crimson']) assert.equal(isStudioSkin(skin), true)
})

check('正文容器的显隐在隐现下只保留正文页', () => {
  const wb = read('src/components/Workbench.vue')
  assert.match(wb, /!latentSkin \|\| work\.tab === 'chapters'/, '正文容器缺少隐现下的显隐条件')
})

/* ── 5. 资源与依赖 ── */
check('背板依赖的服务与样式齐备', () => {
  assert.ok(exists('src/services/latent/flow.js'), '缺 flow.js')
  assert.ok(exists('src/services/latent/latent-gl.js'), '缺 latent-gl.js')
  assert.ok(exists('src/services/latent/palette.js'), '缺 palette.js')
  assert.ok(exists('src/styles/skins/latent/latent-studio.css'), '缺 latent-studio.css')
  const flow = read('src/services/latent/flow.js')
  assert.match(flow, /export function mountFlowBackdrop/, 'flow.js 缺 mountFlowBackdrop')
})

/* ── 6. 工具栏：隐现折叠布局 ── */
check('工具栏在隐现下把格式控件收进「更多功能」弹层', () => {
  const src = read('src/components/EditorToolbar.vue')
  assert.match(src, /const latent = computed\(\(\) => isLatentSkin\(ui\.skin\)\)/, '缺 latent 判断')
  /* 主行的字号/颜色/底色/链接被 !latent 包住 */
  assert.match(src, /<template v-if="!latent">/, '主行格式控件未被 !latent 包裹')
  /* 检查隐现专属弹层，下方用实际模板验证折叠和命令。 */
  assert.match(src, /v-if="latent"[^>]*trigger="click"/, '缺隐现专用更多功能弹层')
  assert.match(src, /data-act="more-features"/, '更多功能按钮缺 data-act')
  for (const act of ['bookmark', 'reading-mode', 'import', 'export']) {
    assert.ok(src.includes(`data-act="${act}"`), '更多功能弹层缺 data-act=' + act)
  }
})

// 只编译已核查的模板片段，不运行组件 setup 或挂载应用。弹层插槽按 show 状态展开。
function template(file) {
  return parse(read('src/components/' + file)).descriptor.template.content
}
function renderFragment(source) {
  const { code } = compile(source, { mode: 'function', prefixIdentifiers: true })
  const render = new Function('Vue', code)({
    ...Vue, resolveComponent: name => ({ name }), renderSlot: () => null
  })
  return context => render(context, [])
}
const formats = renderFragment(template('writing-layout/WritingFormatButtons.vue'))
const toolbar = renderFragment(template('EditorToolbar.vue'))

function controls(root) {
  const nodes = []
  function visit(node, menu = false) {
    if (Array.isArray(node)) return node.forEach(item => visit(item, menu))
    if (!node?.type) return
    const { type, props, children } = node
    if (type.name === 'WritingFormatButtons') {
      return visit(formats({ ...props, isActive: props['is-active'], headings: props.headings === '' || props.headings === true,
        inMenu: props['in-menu'] === '' }), menu)
    }
    if (type.name === 'NPopover') {
      const trigger = children.trigger()
      nodes.push({ type, props, trigger })
      visit(trigger, menu)
      if (props.show) visit(children.default(), true)
      return
    }
    nodes.push({ type, props: props || {}, menu })
    if (Array.isArray(children)) visit(children, menu)
    else if (type.name === 'NDropdown') visit(children.default(), menu)
  }
  visit(root)
  return nodes
}

function action(nodes, act) {
  const matches = nodes.filter(node => node.type === 'button' && node.props['data-act'] === act)
  assert.equal(matches.length, 1, '应有且只有一个按钮 ' + act)
  assert.ok(matches[0].props.disabled == null || matches[0].props.disabled === false, act + ' 不可用')
  return matches[0]
}

function openPopup(nodes, trigger) {
  const popup = nodes.find(n => n.trigger?.some(child => child.props === trigger.props))
  assert.equal(popup?.props.trigger, 'click', '缺少可点击的弹层触发器')
  popup.props['onUpdate:show'](true)
}

const formatActs = ['bold', 'italic', 'underline', 'strike', 'paragraph', 'h1', 'h2', 'h3']
const toolbarCases = [
  { width: 880, compactHeading: false, folded: false },
  { width: 660, compactHeading: false, folded: true },
  { width: 880, compactHeading: true, folded: false },
  { width: 320, compactHeading: true, folded: true },
  { width: 880, compactHeading: false, scale: 140, folded: true }
]

check('同一组格式按钮随实际稿宽和界面缩放移入更多功能，主操作保持直达', () => {
  const src = read('src/components/EditorToolbar.vue')
  assert.match(src, /latent\.value && foldWritingFormats\(toolbarWidth\.value, ui\.uiFontScale\)/)
  assert.match(src, /widthObserver\.observe\(toolbar\.value\)/)
  assert.match(src, /const chain = \(\) => props\.editor\.chain\(\)/)
  assert.match(src, /class="tb-writing-formats"[^>]*@click="finishFormat"/)
  assert.match(src, /function finishFormat\(event\)[^}]*moreShow\.value = false\s+refocus\(\)/)
  const css = read('src/styles/skins/latent/latent-studio.css')
  for (const act of ['paragraph', 'h1', 'h2', 'h3']) assert.ok(css.includes("[data-act='" + act + "']"))
  for (const { width, compactHeading, scale, folded } of toolbarCases) {
    const ctx = toolbarContext(width, compactHeading, scale)
    const row = controls(toolbar(ctx))
    for (const act of ['editor-mode', 'toggle-heading', 'undo', 'redo', 'editor-font-size', 'more-features']) {
      assert.equal(action(row, act).menu, false, act)
    }
    assert.equal(action(row, 'toggle-heading').props['aria-expanded'], !compactHeading)
    assert.equal(row.some(n => n.props.class === 'ed-compact-title'), compactHeading)
    for (const act of formatActs) assert.equal(row.some(n => n.props['data-act'] === act), !folded, act)
    openPopup(row, action(row, 'more-features'))
    const opened = controls(toolbar(ctx))
    assert.equal(action(opened, 'more-features').props['aria-expanded'], true)
    for (const act of formatActs) assert.equal(action(opened, act).menu, folded, act)
    for (const act of ['bookmark', 'reading-mode', 'focus-mode', 'import', 'export']) assert.ok(action(opened, act).menu)
  }
})

// Tiptap 只创建 schema 和内存事务，选中 BCD；没有 EditorView、真实文稿或保存钩子。
function manuscript() {
  const kit = StarterKit.configure({ heading: { levels: [1, 2, 3] } })
  const plugins = [...kit.config.addExtensions.call(kit), Underline]
  const schema = getSchema(plugins)
  const doc = schema.node('doc', null, [schema.node('paragraph', null, schema.text('ABCDE'))])
  const commands = extensions.Commands.config.addCommands()
  for (const extension of plugins) {
    if (extension.config.addCommands) Object.assign(commands, extension.config.addCommands.call(extension))
  }
  const editor = {
    state: EditorState.create({ doc, selection: TextSelection.create(doc, 2, 5), plugins: [history()] }),
    extensionManager: { commands },
    view: { dispatch(tr) { editor.state = editor.state.apply(tr) } }
  }
  return { editor, chain: new CommandManager({ editor }).chain }
}

function toolbarContext(width, compactHeading, scale = 100) {
  const { editor, chain } = manuscript()
  return {
    editor, chain, isActive: (name, attrs) => isActive(editor.state, name, attrs),
    mode: 'edit', modeSave: { state: 'saved' }, canEnterMode: true,
    work: { tab: 'chapters', activeChapter: { id: 'a', title: 'Chapter' } },
    ui: { uiFontScale: scale }, $slots: {}, latent: true, isCompact: true, bookmarkControl: true,
    toolbarWidth: width, compactHeading, moreShow: false, foldFormats: foldWritingFormats(width, scale)
  }
}

check('平铺与折叠入口均可对选区执行四种标记、撤销重做、正文和 H1–H3', () => {
  for (const { width, compactHeading, folded } of toolbarCases.slice(0, 3)) {
    const ctx = toolbarContext(width, compactHeading)
    const buttons = () => controls(toolbar(ctx))
    function click(act) {
      const row = buttons()
      if (folded && formatActs.includes(act)) openPopup(row, action(row, 'more-features'))
      const button = action(buttons(), act)
      assert.equal(button.props.onClick(), true, act + ' 命令失败')
      const { doc, selection } = ctx.editor.state
      assert.equal(doc.textContent, 'ABCDE')
      assert.deepEqual([selection.from, selection.to], [2, 5])
      if (formatActs.includes(act)) assert.match(action(buttons(), act).props.class, /\bon\b/, act)
      ctx.moreShow = false
      return doc.firstChild
    }
    for (const mark of ['bold', 'italic', 'underline', 'strike']) {
      const paragraph = click(mark)
      assert.equal(paragraph.childCount, 3)
      assert.equal(paragraph.child(1).text, 'BCD')
      assert.ok(paragraph.child(1).marks.some(m => m.type.name === mark))
      assert.equal(paragraph.firstChild.marks.length + paragraph.lastChild.marks.length, 0)
      if (mark === 'bold') {
        assert.equal(click('undo').firstChild.marks.length, 0)
        assert.equal(click('redo').child(1).marks[0].type.name, 'bold')
      }
    }
    for (const level of [1, 2, 3]) {
      const heading = click('h' + level)
      assert.equal(heading.type.name, 'heading')
      assert.equal(heading.attrs.level, level)
      assert.equal(click('paragraph').type.name, 'paragraph')
    }
  }
})

/* ── 7. 顶栏：隐现不再叠两套控件 ── */
check('隐现顶栏只保留恍然梦入口，不重复保存态/搜索/更多', () => {
  const src = read('src/components/Workbench.vue')
  const block = /<template v-if="latentSkin">[\s\S]*?<\/template>/.exec(src)
  assert.ok(block, 'Workbench 的 actions 缺 latentSkin 分支')
  const latentActions = block[0]
  assert.ok(latentActions.includes('DreamModeEntries'), '隐现下丢了恍然梦入口')
  assert.ok(!latentActions.includes('save-badge'), '隐现下仍渲染了 save-badge（与圆钮簇重复）')
  assert.ok(!latentActions.includes('ui.searchOpen = true'), '隐现下仍渲染了搜索按钮（与圆钮簇重复）')
})

/* ── 8. 章头版式 ── */
check('展开章头常显英文章号、朱线和字数行，点击字数仅设置目标', () => {
  const src = read('src/components/EditorPane.vue')
  const pane = template('EditorPane.vue')
  const start = pane.indexOf('<div v-if="latentSkin" class="ed-head-latent">')
  assert.ok(start >= 0, '缺隐现章头容器')
  const heading = renderFragment(pane.slice(start, pane.indexOf('<template v-else>', start)))
  for (const wordGoal of [0, 3000]) {
    const ctx = {
      latentSkin: true, work: { wordGoal, activeChapter: { id: 'a', title: 'Chapter' }, work: { id: 'w' } },
      ui: {}, headLatin: 'CHAPTER ONE', goalShow: false, goalFill: '10%', headWords: '300',
      goalAction: wordGoal ? '修改每章字数目标' : '设定每章字数目标',
      toggleGoal(visible) { ctx.goalShow = visible }, saveGoal() {}, clearGoal() {}
    }
    const row = controls(heading(ctx))
    const has = cls => row.some(n => n.props.class === cls)
    assert.ok(row.some(n => n.type.name === 'ChapterTitleField' && n.props.class === 'title-input'))
    assert.ok(!has('ed-word-count'))
    assert.ok(has('ed-goal') && has('goal-track'))
    assert.ok(row.some(n => n.type === 'i' && n.props.style.width === ctx.goalFill))
    const sequence = row.map(n => n.props.class).filter(c => ['title-input', 'ed-latin', 'ed-rule', 'ed-goal'].includes(c))
    assert.deepEqual(sequence, ['title-input', 'ed-latin', 'ed-rule', 'ed-goal'])
    const count = row.find(n => n.type === 'button' && n.props.class === 'goal-text')
    assert.equal(count.props['aria-label'], ctx.headWords + '，' + ctx.goalAction)
    assert.equal(count.props['aria-expanded'], false)
    openPopup(row, count)
    const opened = controls(heading(ctx))
    for (const cls of ['ed-latin', 'ed-rule']) assert.ok(!opened.some(n => n.menu && n.props.class === cls))
    assert.ok(opened.some(n => n.menu && n.type.name === 'NInputNumber' && n.props.onKeydown))
    assert.ok(opened.some(n => n.menu && n.props.onClick === ctx.saveGoal))
    assert.equal(opened.some(n => n.menu && n.props.onClick === ctx.clearGoal), !!wordGoal)
  }
  assert.match(src, /LATIN_ORDINALS/, '缺拉丁序数表')
  assert.match(src, /const headLatin = computed/, '缺 headLatin 计算属性')
  /* 设计里没有章序号轨：DOM 与样式都不许再出现 .ed-ordinal */
  assert.ok(!src.includes('ed-ordinal'), '章头仍渲染了设计里没有的章序号轨')
  const css = read('src/styles/skins/latent/latent-studio.css')
  for (const cls of ['ed-head-latent', 'ed-head-main', 'ed-latin', 'ed-rule', 'ed-goal']) {
    assert.ok(css.includes('.' + cls), '样式缺 .' + cls)
  }
  assert.ok(!css.includes('.ed-ordinal'), '样式里仍残留 .ed-ordinal 规则')
})

/* ── 9. 字体来源与字形覆盖（只检查声明，实际字体由运行时另验） ── */
check('两种窗口和正文预览均接入字号及字体偏好，标题仍为宋体', () => {
  for (const file of ['src/App.vue', 'src/components/PanelHost.vue']) assert.match(read(file), /:style="ui\.rootStyle"/)
  assert.match(read('src/stores/ui.js'), /rootStyle\(state\)\s*\{\s*return editorTypography\(state\)\.style/)
  const preview = template('skins/latent/settings/SettingsPreview.vue')
  assert.match(preview, /class="preview-copy" :style="type\.style"/)
  const css = postcss.parse(read('src/styles/skins/latent/latent-studio.css'))
  const settings = postcss.parse(read('src/styles/skins/latent/settings-fusion.css'))
  function declarations(sheet, target) {
    const result = {}
    sheet.walkRules(rule => {
      if (rule.selectors.some(s => s.endsWith(target))) {
        rule.walkDecls(d => { result[d.prop] = d.value })
      }
    })
    return result
  }
  for (const value of [declarations(css, '.rich-host .rich-inner .tiptap'), declarations(settings, '.preview-copy')]) {
    assert.match(value['font-family'], /^var\(--editor-font[,)]/)
    assert.match(value['font-size'], /^var\(--editor-fs[,)]/)
    assert.equal(value['line-height'], '1.95')
  }
  for (const selector of ['.title-input', '.ed-read-title', '.ed-compact-title']) {
    const title = declarations(css, selector)
    assert.equal(title['font-family'], 'var(--ls-serif)')
    assert.equal(title['overflow-wrap'], 'anywhere')
  }
})

check('西文正文子集有本地资源，半角标点随西文，中文标点留给中文字体', () => {
  const css = postcss.parse(read('src/assets/fonts/fonts-user.css'))
  for (const font of [LATIN_FONTS.playfair, LATIN_FONTS.gothic]) {
    const ranges = []
    css.walkAtRules('font-face', rule => {
      const face = Object.fromEntries(rule.nodes.map(d => [d.prop, d.value]))
      if (face['font-family'].replaceAll("'", '"') !== font.stack) return
      assert.equal(face['font-display'], 'swap')
      const file = /url\(['"]?([^'")]+)['"]?\)/.exec(face.src)[1]
      assert.ok(exists('src/assets/fonts/' + file), file)
      for (const span of face['unicode-range'].split(/,\s*/)) {
        ranges.push(span.slice(2).split('-').map(value => parseInt(value, 16)))
      }
    })
    const covers = char => ranges.some(([low, high = low]) => char.codePointAt(0) >= low && char.codePointAt(0) <= high)
    for (const char of 'AZ09.,?!') assert.ok(covers(char), font.label + ' 缺 ' + char)
    for (const char of '稿，。！？“”‘’—…·') assert.ok(!covers(char), font.label + ' 抢占 ' + char)
  }
})

const failed = results.filter((r) => !r.ok)
for (const r of results) {
  console.log((r.ok ? 'PASS ' : 'FAIL ') + r.name)
  if (!r.ok) console.log('     ' + r.reason)
}
console.log('')
console.log(failed.length ? failed.length + ' 项未通过（共 ' + results.length + ' 项）' : '全部 ' + results.length + ' 项通过')
process.exit(failed.length ? 1 : 0)
