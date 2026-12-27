/* 桌面版幻流书架界面完整度验证，静态检查渲染链路。
 * 不启动 Electron —— 它证明接线与资源都在，不证明像素级观感。
 * 用法：node tools/latent-shelf-verify.mjs（目标根下）
 */
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { parse } from '@vue/compiler-sfc'
import postcss from 'postcss'

const ROOT = process.cwd()
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const exists = (rel) => fs.existsSync(path.join(ROOT, rel))
const files = (rel) => (exists(rel) ? fs.readdirSync(path.join(ROOT, rel)) : [])

const results = []
function check(name, fn) {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (e) {
    results.push({ name, ok: false, reason: e.message })
  }
}

/* ── 1. 注册与主题 ── */
check('dsh 皮肤对桌面可见且 isLatentSkin 成立', () => {
  const src = read('src/skins/registry.js')
  const line = src.split('\n').find((l) => l.includes("id: 'dsh'"))
  assert.ok(line, '缺 dsh 条目')
  assert.match(line, /audience:\s*'desktop'/, 'dsh 未对桌面开放')
  assert.match(line, /label:\s*'幻流'/, 'dsh 标签不是幻流')
  assert.match(src, /export function isLatentSkin/, '缺 isLatentSkin')
})

/* ── 2. 背景引擎 ── */
check('背景引擎五件套齐备', () => {
  for (const f of ['blue-noise.js', 'cpu-backdrop.js', 'flow.js', 'latent-gl.js', 'palette.js']) {
    assert.ok(exists('src/services/latent/' + f), '缺 src/services/latent/' + f)
  }
  assert.match(read('src/services/latent/latent-gl.js'), /export function createCoverPainter/, '缺 createCoverPainter')
  assert.match(read('src/services/latent/flow.js'), /export function mountFlowBackdrop/, '缺 mountFlowBackdrop')
  assert.match(read('src/services/latent/palette.js'), /export function cssGradientOf/, '缺 cssGradientOf')
})

/* ── 3. 书架组件 ── */
check('LatentShelf 已接入 Bookshelf 且保留四套旧书架', () => {
  const src = read('src/components/Bookshelf.vue')
  assert.match(src, /LatentShelf/, '未引入 LatentShelf')
  assert.match(src, /isLatentSkin\(ui\.skin\)/, '未按 isLatentSkin 分派')
  for (const c of ['OriginalShelf', 'GravityShelf', 'GlazeShelf', 'CrimsonShelf']) {
    assert.ok(src.includes(c), '旧书架被移除：' + c)
  }
})

check('LatentShelf 接受作品进度并提供重试和导航事件', () => {
  const src = read('src/components/skins/latent/LatentShelf.vue')
  for (const p of ['works', 'total', 'loading', 'busy', 'query', 'openStats', 'workId', 'firstChapter', 'chapterCount', 'chapterRank', 'progressFailed', 'menuOptions']) {
    assert.ok(src.includes(p + ':'), '缺 prop ' + p)
  }
  for (const e of ['select-work', 'retry-progress', 'open', 'menu', 'create', 'settings', 'navigate']) {
    assert.ok(src.includes("'" + e + "'"), '缺 emit ' + e)
  }
})

check('LatentShelf 的书架样式已就位', () => {
  assert.ok(exists('src/styles/skins/latent/latent-shelf.css'), '缺 latent-shelf.css')
  const src = read('src/components/skins/latent/LatentShelf.vue')
  assert.match(src, /latent\/latent-shelf\.css/, '未引用书架样式')
})

/* ── 4. 顶栏 ── */
check('顶栏在幻流下提供完整圆钮簇', () => {
  const src = read('src/components/AppTopbar.vue')
  assert.match(src, /app-topbar-cluster/, '缺右簇容器')
  for (const cls of ['app-topbar-save', 'app-topbar-search-toggle', 'app-topbar-settings', 'app-topbar-pin']) {
    assert.ok(src.includes(cls), '缺圆钮 ' + cls)
  }
  assert.match(src, /WritingStatsEntry/, '缺统计圆钮')
})

check('幻流主顶栏共用透明品牌、居中玻璃导航、独立圆钮和保存提示', () => {
  const css = postcss.parse(read('src/styles/skins/latent/topbar.css'))
  const main = css.nodes.find(rule => rule.selector?.includes('header.app-topbar[data-topbar-page]'))
  assert.ok(main && !main.selector.includes("='shelf'"), '书架和工作台需要共用顶栏')
  // 只取共用层的样式，不把窄窗和写作分析的独立覆盖算进来。
  function value(selector, property) {
    return main.nodes.filter(rule => rule.selector?.includes(selector))
      .flatMap(rule => rule.nodes).findLast(decl => decl.prop === property)?.value
  }
  for (const name of ['.app-topbar-brand', '.app-topbar-cluster']) {
    assert.equal(value(name, 'background'), 'none')
    assert.equal(value(name, 'border'), '0')
  }
  assert.equal(value('& .app-topnav', 'justify-self'), 'center')
  assert.equal(value('& .app-topnav', 'backdrop-filter'), 'blur(24px) saturate(1.6)')
  assert.equal(value('.app-topnav-item.active', 'background'), '#fff')
  assert.equal(value('.app-topnav-item.active', 'color'), '#17181c')
  assert.equal(value('& .app-topbar-cluster', 'gap'), '10px')
  for (const dim of ['width', 'height']) assert.equal(value('& .app-topbar-round', dim), '40px')
  assert.equal(value('& .app-topbar-round', 'border-radius'), '50%')
  assert.equal(value(".app-topbar-save[data-save-state='saved']", 'padding'), '0')
  assert.equal(value(".app-topbar-save[data-save-state='error']", 'color'), 'var(--panel-danger)')
  assert.equal(value('.library-conflict-alert', 'color'), 'var(--panel-danger)')
})

check('幻流导航排除设置项（设置改由齿轮承担）', () => {
  const src = read('src/components/AppTopbar.vue')
  assert.match(src, /item\.key !== 'settings'/, '导航未排除设置项')
  assert.match(src, /const navItems/, '缺 navItems 计算属性')
})

check('顶栏圆钮样式在幻流 skin 下生效（不再依赖 data-ns-host）', () => {
  const css = read('src/styles/skins/latent/dsh.css')
  assert.ok(!/\[data-ns-host\]\s*\.app-topbar-shell/.test(css), '仍有依赖 data-ns-host 的顶栏规则')
  assert.match(css, /\.app-topbar-round/, '缺圆钮样式')
  assert.match(css, /--nsx-topbar-h/, '缺顶栏高度令牌')
})

/* ── 5. 样式层导入 ── */
check('幻流基础样式先于排版和流动背景导入', () => {
  const idx = read('src/styles/skins/latent/index.js')
  const order = ["'./dsh.css'", "'./language.css'", "'./flow-shell.css'"]
  let last = -1
  for (const item of order) {
    const at = idx.indexOf(item)
    assert.ok(at > last, '样式顺序错误：' + item)
    last = at
  }
  assert.ok(read('src/main.js').includes('styles/skins/latent/index.js'), 'main.js 未导入幻流样式')
})

/* ── 6. 主窗结构（模块可见性根因） ── */
check('四个工作区和正文在 .wb-body 下并列，含 KeepAlive 动态组件', () => {
  const { descriptor, errors } = parse(read('src/components/Workbench.vue'))
  assert.deepEqual(errors, [])
  const seen = new Set()
  const names = ['LatentOutlineCenter', 'CharactersWorkspace', 'LoreWorkspace', 'SnippetsWorkspace']
  // template、KeepAlive 均不生成额外的 DOM 容器，动态组件检查实际的 :is 绑定。
  function visit(node, inBody = false) {
    if (!node.tag) return
    const classes = node.props.find(p => p.name === 'class')?.value?.content.split(/\s+/) || []
    if (inBody && classes.includes('center-pane') && classes.includes('paper-texture')) seen.add('paper')
    const binding = node.tag === 'component'
      ? node.props.find(p => p.name === 'bind' && p.arg?.content === 'is')?.exp?.content || ''
      : ''
    for (const name of names) {
      if (node.tag !== name && !binding.split(/\W+/).includes(name)) continue
      assert.ok(inBody, name + ' 应直接位于 .wb-body 中')
      seen.add(name)
    }
    const direct = classes.includes('wb-body') || (inBody && ['template','KeepAlive'].includes(node.tag))
    for (const child of node.children) visit(child, direct)
  }
  for (const child of descriptor.template.ast.children) visit(child)
  for (const name of [...names, 'paper']) assert.ok(seen.has(name), '未在 .wb-body 找到 ' + name)
})

/* ── 7. 统计入口 ── */
check('statsWorkId 状态已定义（WritingStatsEntry 依赖）', () => {
  assert.match(read('src/stores/ui.js'), /statsWorkId/, 'ui store 缺 statsWorkId')
})

/* ── 输出 ── */
let failed = 0
for (const r of results) {
  if (r.ok) console.log('PASS ' + r.name)
  else {
    failed++
    console.log('FAIL ' + r.name)
    console.log('     ' + r.reason)
  }
}
console.log('')
console.log(failed ? failed + ' 项未通过（共 ' + results.length + ' 项）' : '全部 ' + results.length + ' 项通过')
process.exit(failed ? 1 : 0)
