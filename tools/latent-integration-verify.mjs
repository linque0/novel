/* 幻流（dsh）皮肤接线验证：纯 Node，读源码做静态断言。
 * 不启动 Electron——它证明的是「接线存在且形态正确」，不证明视觉正确。
 * 用法：node tools/latent-integration-verify.mjs（目标根下）
 */
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { resolveLoreGalaxy } from '../src/services/lore-core.js'
import { entryWeightMeta, ENTRY_WEIGHT_ORDER } from '../src/services/lore-weights.js'
import { characterBiographies, characterBiographyText, createCharacterDraft, characterDraftPatch } from '../src/services/character-biographies.js'
import { fingerprint, matchesSnippetContent, snippetContentFingerprint } from '../src/services/snippet-history.js'
import { moveBefore, normalizeSnipState, noteView, pickSnipCardColor, snippetDropPlacement, snippetNavGroups, tagsAfterGroupMove } from '../src/components/skins/latent/snippets/snippet-model.js'
import {
  cameraPose, cameraView, centeredPan, makeCamera, networkModel, orbitDragPoint, orbitPoint, orbitPosition,
  overviewView, planetRadius, rotation, scaleOrbitRadius, spacePlanets, stepCamera, TUNING, withOrbitSpacingReference
} from '../src/components/skins/latent/lore/planets/planet-scene.js'
import { galaxyFraming, galaxyProjection, paintNetwork } from '../src/components/skins/latent/lore/planets/draw-planets.js'
import * as terrain from '../src/components/skins/latent/lore/planets/galaxy-terrain.js'
import { entryCircleGlyphs, entryCircleScale, entryDisplayRadius, entryRadiusLimit, entryReferenceRadius, layoutEntryCircleText } from '../src/components/skins/latent/lore/planets/entry-circles.js'
import {
  advanceCenterGlow,
  blendCenterSpectrum,
  CENTER_GLOW_COLOR_MODES,
  CENTER_GLOW_COLOR_SOURCES,
  CENTER_GLOW_EFFECTS,
  centerGlowEdge,
  centerGlowPulse,
  centerGlowSample,
  centerGlowWave,
  CLASSIC_PRISM_SPECTRUM,
  DEFAULT_CENTER_GLOW,
  deriveAccentHex,
  deriveBackdropSpectrum,
  hasCenterColorModes,
  hueDiff,
  normalizeCenterGlow,
  resolveCenterSpectrum,
  rgbToHex,
  rgbToHsl,
  samplePrismColor
} from '../src/components/skins/latent/lore/planets/center-glow.js'

const ROOT = process.cwd()
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const exists = (rel) => fs.existsSync(path.join(ROOT, rel))

const checks = []
const check = (name, fn) => {
  try {
    fn()
    checks.push({ name, ok: true })
  } catch (error) {
    checks.push({ name, ok: false, reason: error.message })
  }
}

check('灵感：编辑正文时修改标签和关联不触发正文冲突', () => {
  const row = { id: 'snippet', content: '标题\n\n正文', tags: [], links: [], deletedAt: null }
  const bases = [fingerprint(row), snippetContentFingerprint(row)]
  for (const base of bases) {
    assert.ok(matchesSnippetContent({ ...row, tags: ['标签'], links: [{ kind: 'mubu', id: 'note' }] }, base))
    assert.equal(matchesSnippetContent({ ...row, content: '外部改写' }, base), false)
    assert.equal(matchesSnippetContent({ ...row, deletedAt: 123 }, base), false)
    assert.equal(matchesSnippetContent(null, base), false)
  }
})

check('灵感：标题正文、标签和关联显示在同一详情面板', () => {
  const panel = read('src/components/skins/latent/snippets/SnipInspector.vue')
  assert.match(panel, /v-if="!note\.deletedAt"\s+class="snip-edit-form"/)
  assert.doesNotMatch(panel, /!note\.deletedAt && !editing|编辑片段/)
  assert.match(panel, /name="title"[\s\S]*name="body"[\s\S]*已有关联/)
})

check('灵感：跨组移动只替换来源标签，兼容已有目标标签与未标记组', () => {
  assert.deepEqual(tagsAfterGroupMove(['场景', '伏笔'], '场景', '对白'), ['对白', '伏笔'])
  assert.deepEqual(tagsAfterGroupMove(['场景', '伏笔', '对白'], '场景', '对白'), ['伏笔', '对白'])
  assert.deepEqual(tagsAfterGroupMove([], null, '对白'), ['对白'])
  assert.deepEqual(tagsAfterGroupMove(['场景', '伏笔'], '场景', null), [])
  assert.equal(tagsAfterGroupMove(['人物', '对白'], '场景', '对白'), null)
  assert.equal(tagsAfterGroupMove(['人物'], null, '对白'), null)
})

check('灵感：拖拽插入线对应提交位置，跨组已有副本保留原位', () => {
  const notes = ['source', 'first', 'last'].map(id => ({ id }))
  const order = notes.map(note => note.id)
  const before = snippetDropPlacement(notes, 'source', 'last', false, true)
  assert.deepEqual(before, { beforeId: 'last', markerId: 'last', edge: 'before' })
  assert.deepEqual(moveBefore(order, 'source', before.beforeId), ['first', 'source', 'last'])
  const after = snippetDropPlacement(notes, 'source', 'last', true, true)
  assert.deepEqual(after, { beforeId: '', markerId: 'last', edge: 'after' })
  assert.deepEqual(moveBefore(order, 'source', after.beforeId), ['first', 'last', 'source'])
  assert.deepEqual(snippetDropPlacement(notes, 'source', undefined, false, false), after)
  assert.deepEqual(snippetDropPlacement([], 'source', undefined, false, false), { ...after, markerId: '' })
  assert.equal(snippetDropPlacement(notes, 'source', 'source', false, true), null)
  assert.equal(snippetDropPlacement(notes, 'source', 'first', false, true), null)
  assert.equal(snippetDropPlacement(notes, 'last', undefined, false, true), null)
  assert.deepEqual(snippetDropPlacement(notes, 'source', 'source', false, false), { ...after, markerId: 'source', edge: 'existing' })
})

check('灵感：旧手札设置仍保留筛选，异常的拼板显示设置回退到有效值', () => {
  const legacy = normalizeSnipState({ view: 'journal', tag: '场景', sort: 'manual' })
  assert.equal(legacy.tag, '场景')
  assert.equal(legacy.sort, 'manual')
  assert.equal(legacy.cardSize, 100)
  assert.equal(legacy.sidebarWidth, 220)
  assert.deepEqual(legacy.expandedGroups, [])
  const saved = normalizeSnipState({ cardSize: 'large', sidebarWidth: 500, expandedGroups: ['all', 'all', null, 'tag:场景'] })
  assert.equal(saved.cardSize, 125)
  assert.equal(saved.sidebarWidth, 420)
  assert.deepEqual(saved.expandedGroups, ['all', 'tag:场景'])
  assert.equal(normalizeSnipState({ cardSize: 'small' }).cardSize, 80)
  assert.equal(normalizeSnipState({ cardSize: 112 }).cardSize, 112)
  assert.equal(normalizeSnipState({ cardSize: 0 }).cardSize, 80)
  assert.equal(normalizeSnipState({ cardSize: 150 }).cardSize, 125)
})

check('灵感：分组目录列出全部未删除卡片，保留颜色与排序', () => {
  const notes = [
    noteView({ id: 'a', tags: ['场景', '对白'], createdAt: 2, cardColor: 'moss' }),
    noteView({ id: 'b', createdAt: 1, cardColor: 'invalid' }),
    noteView({ id: 'c', tags: ['场景'], deletedAt: 3 })
  ]
  const groups = snippetNavGroups(notes, ['对白', '场景'], 'old', [])
  assert.deepEqual(groups.map(group => [group.id, group.notes.map(note => note.id)]), [
    ['all', ['b', 'a']], ['untagged', ['b']], ['linked', []], ['tag:对白', ['a']], ['tag:场景', ['a']]
  ])
  assert.equal(groups[0].notes[0].cardColor, 'default')
  assert.equal(groups[0].notes[1].cardColor, 'moss')
})

check('灵感：新建卡片随机取色，默认色留给已有卡片和手动设置', () => {
  const colors = [0, 0.25, 0.5, 0.75, 0.99].map(pickSnipCardColor)
  assert.deepEqual(colors, ['rose', 'amber', 'moss', 'blue', 'lilac'])
  assert.equal(noteView({ id: 'legacy' }).cardColor, 'default')
})

check('写作分析：独立窗口复用通用顶栏和流动背景，筛选使用主题菜单', () => {
  const dialog = read('src/components/skins/latent/stats/WritingStatsDialog.vue')
  const styles = read('src/styles/skins/latent/writing-stats-fusion.css')
  const app = read('src/App.vue')
  const select = read('src/components/skins/latent/stats/WritingStatsSelect.vue')
  const panels = read('electron/panels.js')
  assert.match(app, /analysisPanel \? panelSpec\[2\] \|\| '' : null/)
  assert.match(app, /:inert="ui\.statsAnalysisOpen"/)
  assert.match(dialog, /<section\s+v-if="expanded"\s+ref="full"\s+class="writing-stats-full"/)
  assert.match(dialog, /<AppTopbar active="writing-analysis"/)
  assert.match(dialog, /panelOpen\(\{type:'writing-analysis',workId:'app',entityId:params\.toString\(\)/)
  assert.match(panels, /'writing-analysis': \{ label: '写作分析'[^\n]+frame: false/)
  assert.match(panels, /sendAnalysisEntry\(existed, spec\.entityId\)/)
  assert.match(select, /<NSelect[\s\S]+stats-select-menu/)
  assert.doesNotMatch(dialog, /<select\b/)
  assert.match(dialog, /<StatsFlowBackdrop v-if="expanded && ui\.statsOpen" :work-id="s\.work"/)
  const backdrop = read('src/components/skins/latent/stats/StatsFlowBackdrop.vue')
  assert.match(backdrop, /mountFlowBackdrop\(canvas\.value,/)
  assert.match(backdrop, /effectiveFlowSpeed/)
  assert.match(backdrop, /resolveFlowPalette/)
  assert.doesNotMatch(styles, /writing-stats-backdrop\.webp|writing-stats-ambient/)
})

check('写作分析：完整内容填满窗口，速览与明细保留弹窗尺寸', () => {
  const styles = read('src/styles/skins/latent/writing-stats-fusion.css')
  assert.doesNotMatch(styles, /(?:^|\n)\.writing-stats-fusion\s*\{[^}]*\bwidth:/)
  assert.match(styles, /\.writing-stats-fusion:where\(dialog\)\s*\{\s*width:\s*min\(/)
  assert.match(styles, /\.writing-stats-full\s*>\s*\.writing-stats-scroll\s*\{[^}]*flex:\s*1/)
})

check('写作分析：右侧滚动条默认透明，靠近边缘显示并保留滚动区域', () => {
  const dialog = read('src/components/skins/latent/stats/WritingStatsDialog.vue')
  const styles = read('src/styles/skins/latent/writing-stats-fusion.css')
  assert.match(dialog, /@pointermove\.passive="updateScrollbarHover"/)
  assert.match(dialog, /@pointerleave="clearScrollbarHover"/)
  assert.match(styles, /\.writing-stats-scroll::-webkit-scrollbar-thumb:vertical\s*\{[^}]*background:\s*transparent/)
  assert.match(styles, /\[data-scrollbar-visible\]::-webkit-scrollbar-thumb:vertical\s*\{[^}]*background-color:/)
})

check('写作分析：窗口操作使用通用顶栏的专用入口', () => {
  const dialog = read('src/components/skins/latent/stats/WritingStatsDialog.vue')
  const topbar = read('src/components/AppTopbar.vue')
  assert.match(dialog, /<template #window-controls>[\s\S]+?@click="collapse"[\s\S]+?@click="close\(\)"/)
  assert.match(topbar, /class="app-topbar-window-controls">\s*<slot name="window-controls"/)
})

check('写作分析：常驻速览和完整分析订阅提交，关闭或切换范围时取消订阅', () => {
  const dialog = read('src/components/skins/latent/stats/WritingStatsDialog.vue')
  const template = dialog.split('</script>')[1]
  assert.match(dialog, /liveQuery\(async \(\) => readWritingStats\([^)]*\)\)\.subscribe\(/)
  assert.match(dialog, /onCleanup\(\(\) => \{[\s\S]*?subscription\?\.unsubscribe\(\)/)
  assert.match(dialog, /quick\.value\?\.show\(\)/)
  assert.match(dialog, /if\(opened\?\.ok\)return/)
  assert.doesNotMatch(dialog, /quick\.value\?\.showModal\(\)|addEventListener\('pointerdown',outside/)
  assert.doesNotMatch(template, /stats-refresh|@click="refresh"|重试读取/)
})

check('人物小传：兼容旧正文，独立标题及草稿确认', () => {
  const legacy = { name: '旧姓名', content: '旧正文\n[[旧链接]]', fields: { 一句话: '原文' }, tags: ['旧标签'] }
  const original = createCharacterDraft(legacy)
  const draft = createCharacterDraft(legacy)
  assert.equal(original.biographies[0].title, '人物小传')
  draft.name = '新姓名'
  draft.fields.一句话 = '修改'
  draft.tags.push('新标签')
  draft.biographies[0].title = '经历'
  draft.biographies.push({ id: 'extra', title: ' 动机 ', content: '新增正文\n[[新链接]]' })
  assert.equal(legacy.name, '旧姓名')
  assert.deepEqual(legacy.tags, ['旧标签'])
  assert.equal(legacy.fields.一句话, '原文')
  assert.deepEqual(characterDraftPatch(original, createCharacterDraft(legacy)), {})
  const saved = { ...legacy, ...characterDraftPatch(original, draft) }
  assert.equal(saved.content, legacy.content)
  assert.deepEqual(characterBiographies(saved).map(({ title, content }) => [title, content]),
    [['经历', legacy.content], ['动机', '新增正文\n[[新链接]]']])
  assert.ok(characterBiographyText(saved).includes('动机\n新增正文\n[[新链接]]'))
  const reopened = createCharacterDraft(saved)
  reopened.biographies.shift()
  const promoted = characterDraftPatch(createCharacterDraft(saved), reopened)
  assert.equal(promoted.content, '新增正文\n[[新链接]]')
  assert.equal(promoted.biographyTitle, '动机')
  assert.deepEqual(promoted.biographies, [])
})

/* ── 1. 注册层 ── */
check('registry：dsh 对桌面可见，label 为「幻流」', async () => {})
const registrySrc = read('src/skins/registry.js')
check('registry 含 dsh 条目且 audience 为 desktop', () => {
  assert.match(registrySrc, /id:\s*'dsh'/, '缺少 dsh 条目')
  const dshLine = registrySrc.split('\n').find((l) => l.includes("id: 'dsh'"))
  assert.ok(dshLine, '找不到 dsh 行')
  assert.match(dshLine, /audience:\s*'desktop'/, 'dsh 未对桌面开放：' + dshLine.trim())
  assert.match(dshLine, /label:\s*'幻流'/, 'dsh 的 label 不是「幻流」：' + dshLine.trim())
})

check('registry 导出 isLatentSkin 且只认 dsh', () => {
  assert.match(registrySrc, /export function isLatentSkin/, '缺少 isLatentSkin 导出')
  assert.match(registrySrc, /return value === 'dsh'/, 'isLatentSkin 判断不是 dsh')
})

check('四套旧皮肤仍在，默认回落幻流（dsh）', () => {
  for (const id of ['original', 'gravity', 'glaze', 'crimson']) {
    assert.ok(registrySrc.includes(`id: '${id}'`), '缺少旧皮肤 ' + id)
  }
  /* 默认皮肤已改为幻流：回落值走 DEFAULT_SKIN 常量，不再字面量写 'original'。 */
  assert.match(registrySrc, /DEFAULT_SKIN = 'dsh'/, 'DEFAULT_SKIN 不是 dsh')
  assert.match(registrySrc, /normalizeSkin[\s\S]{0,100}return DEFAULT_SKIN/, 'normalizeSkin 未回落 DEFAULT_SKIN')
  /* 引力书舱与琉光画境保留注册但不出现在选择器里（老存档仍可选中它们）。 */
  for (const id of ['gravity', 'glaze']) {
    const line = registrySrc.split('\n').find((l) => l.includes(`id: '${id}'`))
    assert.ok(line, '缺少注册 ' + id)
    assert.ok(line.includes('selector: false'), id + ' 应标注 selector: false')
  }
})

/* ── 2. 主题 ── */
check('仅启用幻流，外观页不提供皮肤切换', async () => {
  const { visibleSkins, normalizeSkin } = await import('../src/skins/registry.js')
  assert.deepEqual(visibleSkins('desktop').map(skin => skin.id), ['dsh'])
  for (const old of ['original', 'gravity', 'glaze', 'crimson']) assert.equal(normalizeSkin(old), 'dsh')
  const appearance = read('src/components/skins/latent/settings/SettingsAppearance.vue')
  assert.doesNotMatch(appearance, /setting-skin|ui\.setSkin/)
  const { searchSettings } = await import('../src/components/skins/latent/settings/settings-catalog.js')
  assert.ok(!searchSettings('皮肤').some(entry => entry.id === 'skin'))
})

check('theme-latent.js 存在且导出 useLatentTheme', () => {
  assert.ok(exists('src/skins/theme-latent.js'), '缺少 theme-latent.js')
  const src = read('src/skins/theme-latent.js')
  assert.match(src, /export function useLatentTheme/, '缺少 useLatentTheme 导出')
  /* 断言代码而非注释：去掉注释行后再查宿主依赖 */
  const code = src
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n')
  assert.ok(!code.includes('ns-theme-changed'), '仍在监听插件宿主的 ns-theme-changed 事件')
  assert.ok(!code.includes('data-ns-dark'), '仍在读插件宿主的 data-ns-dark')
})

check('App.vue 接入幻流主题与 settings→work 的 surface 映射', () => {
  const src = read('src/App.vue')
  assert.match(src, /useLatentTheme/, 'App.vue 未使用 useLatentTheme')
  assert.match(src, /isLatentSkin/, 'App.vue 未使用 isLatentSkin')
  assert.match(src, /view === 'settings' \? 'work'/, 'settings 未映射为 work surface')
})

/* ── 3. 书架与模块工作区接线 ── */
check('Bookshelf 按 isLatentSkin 渲染 LatentShelf', () => {
  const src = read('src/components/Bookshelf.vue')
  assert.match(src, /LatentShelf/, 'Bookshelf 未引入 LatentShelf')
  assert.match(src, /isLatentSkin\(ui\.skin\)/, 'Bookshelf 未按 isLatentSkin 分派')
  /* 四套旧书架必须都还在 */
  for (const c of ['OriginalShelf', 'GravityShelf', 'GlazeShelf', 'CrimsonShelf']) {
    assert.ok(src.includes(c), '旧书架被移除：' + c)
  }
})

check('Workbench 在幻流下渲染四个完整工作区，旧皮肤仍走 Center', () => {
  const src = read('src/components/Workbench.vue')
  for (const c of ['LatentOutlineCenter', 'CharactersWorkspace', 'LoreWorkspace', 'SnippetsWorkspace']) {
    assert.ok(src.includes(c), 'Workbench 缺少 ' + c)
  }
  for (const c of ['OutlineCenter', 'CharacterCenter', 'MubuView', 'SnippetCenter']) {
    assert.ok(src.includes(c), '旧模块组件被移除：' + c)
  }
  assert.match(src, /isLatentSkin\(ui\.skin\)/, 'Workbench 未按 isLatentSkin 分派')
})

check('Workbench 幻流下让位外置目录栏（避免双层目录）', () => {
  const src = read('src/components/Workbench.vue')
  assert.match(src, /latentSidebarOwned/, '缺少 latentSidebarOwned 判断')
  assert.match(src, /\['lore', 'characters', 'snippets'\]/, '未排除自带侧栏的三个模块')
})

check('PanelHost 内容窗同样按 isLatentSkin 分派', () => {
  const src = read('src/components/PanelHost.vue')
  assert.match(src, /isLatentSkin/, 'PanelHost 未引入 isLatentSkin')
  assert.match(src, /<PanelBackdrop v-if="latentContent"/, '幻流独立面板未挂载共享背板')
  for (const c of ['LatentOutlineCenter', 'CharactersWorkspace', 'LoreWorkspace', 'SnippetsWorkspace']) {
    assert.ok(src.includes(c), 'PanelHost 缺少 ' + c)
  }
})

/* ── 4. 样式层 ── */
check('latent 样式索引存在且按插件版顺序导入', () => {
  assert.ok(exists('src/styles/skins/latent/index.js'), '缺少样式索引')
  const src = read('src/styles/skins/latent/index.js')
  const order = ["'./dsh.css'", "'./language.css'", "'./flow-shell.css'"]
  let last = -1
  for (const item of order) {
    const at = src.indexOf(item)
    assert.ok(at > last, '样式顺序错误：' + item)
    last = at
  }
  assert.ok(read('src/main.js').includes('styles/skins/latent/index.js'), 'main.js 未导入幻流样式')
})

check('幻流样式里不存在隐藏模块助手的规则', () => {
  const dir = path.join(ROOT, 'src/styles/skins/latent')
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.css'))) {
    const raw = fs.readFileSync(path.join(dir, f), 'utf8')
    /* 去掉注释，只查真正的 CSS 规则 */
    const code = raw.replace(/\/\*[\s\S]*?\*\//g, '')
    assert.ok(
      !/\.module-agent\s*\{[^}]*display\s*:\s*none/.test(code),
      f + ' 仍在隐藏模块助手（桌面版必须保留该入口）'
    )
  }
})

/* ── 5. 宿主隔离 ── */
check('未注入 window.__NS_AGENT__，未把 nsPlugin 写死为 true', () => {
  const walk = (dir, out = []) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) walk(full, out)
      else if (/\.(js|vue|mjs)$/.test(e.name)) out.push(full)
    }
    return out
  }
  for (const file of walk(path.join(ROOT, 'src'))) {
    const src = fs.readFileSync(file, 'utf8')
    /* 只禁「赋值注入」。database.js 里读取 window.__NS_AGENT__ 选库名是插件构建的原有行为，
       桌面构建没有任何地方赋值，该分支永不命中，不算违规。 */
    assert.ok(
      !/window\.__NS_AGENT__\s*=(?!=)/.test(src),
      path.relative(ROOT, file) + ' 注入了 __NS_AGENT__'
    )
  }
  const vite = read('vite.config.mjs')
  assert.match(vite, /__NS_PLUGIN__:\s*JSON\.stringify\(false\)/, '__NS_PLUGIN__ 不是 false')
})

/* ── 6. 数据服务 ── */
check('doublelinks 已合并幻流需要的身份引用接口', () => {
  const src = read('src/services/doublelinks.js')
  for (const fn of ['referenceSources', 'findReferences', 'findOutgoingReferences']) {
    assert.match(src, new RegExp('export function ' + fn), '缺少导出 ' + fn)
  }
  assert.ok(src.includes("olnode"), '未支持 olnode 目标类型')
  assert.ok(src.includes("from './lore-core.js'"), '未接入 lore-core')
})

check('迁入模块全部在位', () => {
  const dirs = [
    'src/components/skins/latent/LatentShelf.vue',
    'src/components/skins/latent/characters/CharactersWorkspace.vue',
    'src/components/skins/latent/lore/LoreWorkspace.vue',
    'src/components/skins/latent/outline/OutlineWorkspace.vue',
    'src/components/skins/latent/snippets/SnippetsWorkspace.vue',
    'src/components/skins/latent/settings/SettingsWorkspace.vue',
    'src/components/skins/latent/stats/WritingStatsDialog.vue',
    'src/services/latent/flow.js',
    'src/services/lore-core.js',
    'src/services/writing-stats-core.js'
  ]
  for (const d of dirs) assert.ok(exists(d), '缺少 ' + d)
})

check('设置界面：无应用顶栏、有 × 退出、分类栏宽屏常驻', () => {
  const src = read('src/components/skins/latent/settings/SettingsWorkspace.vue')

  /* 设置是全屏接管，不该再借用书架/正文那根顶栏 */
  assert.ok(!/<AppTopbar/.test(src), '设置界面仍在渲染 AppTopbar')
  assert.ok(!/onTopbarNavigate/.test(src), '仍残留顶栏导航处理')

  /* 除 Esc 之外的直观退出方式 */
  assert.match(src, /data-act="close-settings"/, '缺少右上角 × 关闭按钮')
  assert.match(src, /function exitSettings/, '缺少 exitSettings')
  assert.match(src, /leaveSettings\(ui\)/, '× 未走 leaveSettings')

  /* 分类栏：抽屉态只在窄屏成立，宽屏必须复位，否则拉宽后遮罩残留 */
  assert.match(src, /if \(nextNarrow !== narrow\.value\)/, 'onResize 未按断点变化复位抽屉')

  /* 外观页要能切皮肤与暗色 */
  const appearance = read('src/components/skins/latent/settings/SettingsAppearance.vue')
  assert.doesNotMatch(appearance, /id="setting-skin"/)
})

/* 插件版与桌面版共用同一套设置界面：构建配置只切 __NS_PLUGIN__ 与产物目录，
 * 因此两版行为一致；这里守住「两版都真的产出」这一条，避免只打了一版。 */
check('桌面版与插件版构建目标都在', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.ok(pkg.scripts.build, '缺桌面版 build')
  assert.ok(pkg.scripts['build:plugin'], '缺插件版 build:plugin')
  const pluginCfg = read('vite.config.plugin.mjs')
  assert.match(pluginCfg, /__NS_PLUGIN__/, '插件构建未定义 __NS_PLUGIN__')
  assert.match(pluginCfg, /outDir: 'dist-plugin'/, '插件产物目录不是 dist-plugin')
})

check('关系星图：条目定位、移动和缺失节点回退', () => {
  const nodes = [{ id: 'set' }, { id: 'other' }, { id: 'branch', parentId: 'set' }, { id: 'leaf', parentId: 'branch' }]
  const location = resolveLoreGalaxy(nodes, { rootId: 'branch', activeId: 'leaf' })
  assert.deepEqual(location, { rootId: 'branch', rootPath: ['set', 'branch'], activeId: 'leaf', selectedId: 'leaf', scope: 'set' })
  const moved = nodes.map(node => node.id === 'leaf' ? { ...node, parentId: 'other' } : node)
  assert.equal(resolveLoreGalaxy(moved, location).rootId, 'other')
  const deleted = nodes.map(node => ['branch', 'leaf'].includes(node.id) ? { ...node, deletedAt: 1 } : node)
  assert.equal(resolveLoreGalaxy(deleted, location).activeId, 'set')
  assert.equal(resolveLoreGalaxy([], location).scope, 'all')
})

check('关系星图：跨集关系与集内路线保留', () => {
  const graph = networkModel([{ id: 'set' }, { id: 'other' }], [
    { id: 'branch', setId: 'set', parentId: 'set' }, { id: 'leaf', setId: 'set', parentId: 'branch' }
  ], [{ id: 'local', from: 'branch', to: 'leaf' }, { id: 'cross', from: 'leaf', to: 'other' }])
  assert.equal(graph.system('branch').routes[0].id, 'local')
  assert.equal(graph.system('').bridges[0].links[0].id, 'cross')
  assert.equal(graph.byBody.get('leaf').links.length, 2)
  const merged = spacePlanets(graph.system('').planets, {}, 100, { joins: { other: 'set' }, independent: true })
  assert.deepEqual(merged.map(body => body.orbitId), ['set', 'set'])
  assert.equal(merged[0].orbitRadius, merged[1].orbitRadius)
})

check('关系星图：高度场随世界几何变化，镜头改变只投影', () => {
  const scope = []
  const wells = [{ id: 'ridge', u: 3, v: 0, radius: 1.22, depth: .8, inverseVariance: 1.6 }]
  const field = terrain.galaxyTerrain(scope, 5.2, wells, 0)
  assert.ok(field.vertices instanceof Float32Array)
  assert.ok(field.contours instanceof Float32Array)
  const oldHeight = terrain.terrainDepth(field, 3, 0)
  let exponentialCalls = 0
  const exp = Math.exp
  try {
    Math.exp = x => { exponentialCalls++; return exp(x) }
    assert.equal(terrain.galaxyTerrain(scope, 5.2, wells, 0), field)
    const camera = makeCamera(1440, 800, 1.1, 5.2, { panX: 15 }, overviewView())
    camera.projectWorldBuffer(field.vertices, field.screen)
    assert.equal(exponentialCalls, 0)
    // terrainDepth 独立采样中心和每个引力井的解析深度，不能把采样开销归给相机或缓存。
    assert.equal(terrain.terrainDepth(field, 3, 0), oldHeight)
    assert.equal(exponentialCalls, wells.length + 1)
    exponentialCalls = 0
    wells[0].u += .2
    terrain.galaxyTerrain(scope, 5.2, wells, 0)
    assert.ok(exponentialCalls > 0)
    assert.ok(terrain.terrainDepth(field, 3, 0) < oldHeight)
  } finally {
    Math.exp = exp
  }
})

check('关系星图：宽屏取景、八条目与四条目疏密、文字缓存', () => {
  const size = { width: 1440, height: 810 }
  const view = overviewView()
  const sets = Array.from({ length: 11 }, (_, i) => ({ id: 'set' + i, title: '星域' + i }))
  const nodes = [8, 4, 9, 11, 13, 14].flatMap((count, i) => Array.from({ length: count }, (_, j) =>
    ({ setId: 'set' + i, id: `entry-${i}-${j}`, title: `晶体条目${i}号${j}` })))
  const system = networkModel(sets, nodes, []).system('')
  const planets = spacePlanets(system.planets, {})
  const data = { ...system, planets }
  const framing = galaxyFraming(size, data, {}, view)
  const scene = { view, zoom: 1, time: 0, framing }
  const texts = []
  let measurements = 0
  const ctx = new Proxy({
    measureText: value => { measurements++; return { width: Array.from(value).length * 6.5 } },
    fillText: (value, x, y) => texts.push({ value, x, y }),
    createRadialGradient: () => ({ addColorStop() {} })
  }, { get: (target, key) => target[key] ?? (() => {}) })
  const render = () => paintNetwork(ctx, size, data, scene, { positions: {}, reduced: true })
  const initial = render()
  const count = measurements
  render()
  assert.equal(measurements, count)
  assert.ok(planets.every(planet => planet.orbitAspect === 1.06 && planet.orbitAspectZ === .96))
  assert.equal(planetRadius(0), .27)
  assert.ok(planetRadius(8) > planetRadius(4) * 1.3)
  // 取景包含外圈的空星域。横向或纵向任一轴先触及留白上限即可，不能强行拉伸。
  const core = [initial.work, ...initial.hits.filter(hit => hit.rimRadius)]
  assert.equal(core.length, sets.length + 1)
  assert.ok(core.every(p => p.x >= p.radius && p.y >= p.radius &&
    p.x + p.radius <= size.width && p.y + p.radius <= size.height))
  const share = (key, span) => (Math.max(...core.map(point => point[key] + point.radius))
    - Math.min(...core.map(point => point[key] - point.radius))) / span
  const coverage = Math.max(share('x', size.width) / .85, share('y', size.height) / .80)
  assert.ok(coverage >= .90 && coverage <= 1)
  for (const id of ['set0', 'set1']) {
    const domain = initial.hits.find(hit => hit.id === id && hit.rimRadius)
    const crystals = [...initial.projected.values()].filter(point => point.planetId === id)
    for (const [i, a] of crystals.entries()) {
      assert.ok(a.glyphRadius <= domain.radius * ({ core: .24, key: .20 }[a.node.weight] || .17))
      for (const b of crystals.slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > a.glyphRadius + b.glyphRadius)
    }
    const names = texts.filter(text => text.value.startsWith('晶体条目' + id.at(-1)))
    assert.ok(new Set(names.map(text => text.value)).size <= 1)
    assert.ok(names.every(text => Math.hypot(text.x - domain.x, text.y - domain.y) > domain.radius))
  }
})

check('关系星图：方案 B 镜头阻尼、平移与屏幕坐标', () => {
  const target = cameraPose({ yaw: .5, pitch: .82, panX: 65, panY: -28, zoom: 1.52 })
  const simulate = hz => {
    const current = cameraPose()
    const desired = { ...target }
    const velocity = { yaw: .002, pitch: .001 }
    for (let i = 0; i < hz; i++) stepCamera(current, desired, velocity, 1000 / hz)
    return current
  }
  const [normal, fast] = [60, 120].map(simulate)
  for (const key of Object.keys(normal)) assert.ok(Math.abs(normal[key] - fast[key]) < .001)
  assert.equal(normal.panX, 65)
  assert.equal(normal.panY, -28)
  assert.ok(normal.pitch <= 1.15)
  const view = cameraView(normal)
  const world = orbitPoint(2.8, 1.2, .45)
  const camera = makeCamera(1621, 780, normal.zoom, 8, normal, view)
  const point = camera.projectWorld(world)
  const ray = camera.worldRay(point.x, point.y, point.z)
  assert.ok(ray.origin.distanceTo(world) < 1e-9)
  const offset = centeredPan(camera, point, 2.2 / normal.zoom)
  const centered = makeCamera(1621, 780, 2.2, 8, offset, view).projectWorld(world)
  assert.ok(Math.hypot(centered.x - 1621 / 2, centered.y - 780 * .51) < 1e-9)
  const size = { width: 1621, height: 780 }
  const data = { planets: [] }
  const framing = galaxyFraming(size, data, {}, overviewView())
  const scaleAtOrigin = point => point.projectWorld(world.clone().set(0, 0, 0)).scale
  const scales = []
  for (const pitch of [-1.15, -.44, 0, .001, .44, 1.15]) {
    const pose = cameraPose({ yaw: .4, pitch, panX: 65, panY: -28 })
    const projected = galaxyProjection(size, { ...pose, view: cameraView(pose), framing })
    const anchor = projected.projectWorld(world)
    const captured = orbitDragPoint(projected, anchor.x, anchor.y, anchor.z, world.y)
    assert.ok(captured.distanceTo(world) < 1e-9)
    const moved = orbitDragPoint(projected, anchor.x + 15, anchor.y - 10, anchor.z, world.y)
    assert.ok(moved.distanceTo(world) < 2)
    const mapped = projected.projectWorld(moved)
    assert.ok(Math.hypot(mapped.x - (anchor.x + 15), mapped.y - (anchor.y - 10)) < 1e-9)
    scales.push(scaleAtOrigin(projected))
  }
  assert.ok(scales.every(scale => scale === scales[0]))
})

check('关系星图：方案 B 等比透视与高密度默认布局', () => {
  const camera = makeCamera(1200, 720, 1)
  const point = orbitPoint(1, 1).applyQuaternion(overviewView())
  const screen = camera.project(point)
  assert.ok(camera.unproject(screen.x, screen.y, screen.z).distanceTo(point) < 1e-9)
  assert.ok(Math.abs((screen.x - 600) / point.x - (720 * .51 - screen.y) / point.y) < 1e-9)
  const sets = Array.from({ length: 11 }, (_, i) => ({ id: 'set' + i, color: '#CD7028' }))
  const nodes = Array.from({ length: 59 }, (_, i) => ({ id: 'entry' + i, setId: 'set' + (i % 6) }))
  const layout = spacePlanets(networkModel(sets, nodes, []).system('').planets, {})
  const [filled, empty] = [layout.slice(0, 6), layout.slice(6)]
  assert.ok(empty.every(body => body.orbitRadius > Math.max(...filled.map(item => item.orbitRadius))))
  assert.ok(layout.every(body => body.orbitRadius - body.shellRadius >= TUNING.workRadius + TUNING.workClearance + TUNING.orbitGap))
  assert.ok(filled.every(body => body.color !== '#CD7028' && body.entries.filter(node => node.tier === 1).length <= 2))
  for (const [i, a] of layout.entries()) {
    for (const b of layout.slice(i + 1)) {
      const pa = orbitPosition(a, 0), pb = orbitPosition(b, 0)
      assert.ok(Math.hypot(pa.x - pb.x, pa.z - pb.z) >= a.shellRadius + b.shellRadius + .45 - 1e-6)
    }
  }
  const canvas = new Proxy({
    measureText: value => ({ width: Array.from(value).length * 7 }),
    createRadialGradient: () => ({ addColorStop() {} })
  }, { get: (target, key) => target[key] ?? (() => {}) })
  const data = { ...networkModel(sets, nodes, []).system(''), planets: layout }
  const render = view => paintNetwork(canvas, { width: 1440, height: 810 }, data, { view, zoom: 1, time: 0 },
    { reduced: true, positions: {}, names: new Map() })
  const initial = render(overviewView())
  const domains = initial.hits.filter(hit => hit.kind === 'planet' && hit.radius > 0)
  for (const [i, a] of domains.entries()) {
    for (const b of domains.slice(i + 1)) {
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) - a.radius - b.radius >= 23)
    }
  }
  for (const view of [overviewView(), rotation(.22, 1.2), rotation(1.1, -.9), rotation(-.45, 2)]) {
    const labels = render(view).hits.filter(hit => hit.kind === 'planet' && hit.halfWidth)
    assert.ok(labels.length >= 8)
    for (const [i, a] of labels.entries()) {
      for (const b of labels.slice(i + 1)) {
        assert.ok(Math.abs(a.x - b.x) >= a.halfWidth + b.halfWidth - 1e-9
          || Math.abs(a.y - b.y) >= a.halfHeight + b.halfHeight - 1e-9)
      }
    }
  }
  for (const point of initial.projected.values()) {
    const weight = entryWeightMeta(point.node.weight)
    assert.equal(point.node.tier, weight.tier)
    const domain = domains.find(d => d.id === point.planetId)
    const expected = Math.min(domain.radius * .17, 6 * weight.scale * (.78 + .42 * point.depthNorm))
    assert.ok(Math.abs(point.radius - expected) < 1e-8)
    assert.ok(point.local.length() <= TUNING.detailRadius * .85 + 1e-9)
  }
  const saved = spacePlanets(data.planets, {}, 100, {
    topology: true, ellipse: true, independent: true, radii: { set0: 8 }, phases: { set0: 1.5 }
  })
  assert.equal(saved[0].orbitRadius, 8)
  assert.equal(saved[0].orbitPhase, 1.5)
  // 自动并轨的同组星域跟随主轨，独立的其他轨道保持原位。
  for (const [i, body] of saved.entries()) {
    assert.equal(body.orbitRadius, body.orbitId === 'set0' ? 8 : layout[i].orbitRadius)
  }
})

check('关系星图：轨道间距直接调整自动轨道留白，保留手动半径和并轨', () => {
  const sets = ['a', 'b', 'c', 'd'].map(id => ({ id, title: id }))
  const entries = Array.from({ length: 20 }, (_, index) => ({ id: 'entry' + index, setId: 'b' }))
  const { planets } = networkModel(sets, entries, []).system('')
  const spans = []
  for (const spacing of [0, 100, 250]) {
    const layout = spacePlanets(planets, {}, spacing)
    const populated = layout.find(body => body.total)
    assert.ok(layout.every(body => body.orbitRadius - body.shellRadius >= TUNING.workRadius))
    assert.ok(layout.every(body => Math.abs(body.orbitRadius - body.defaultOrbitRadius) < 1e-9))
    spans.push(Math.max(...layout.map(body => body.orbitRadius)) - populated.orbitRadius)
    const edited = spacePlanets(planets, {}, spacing, { independent: true, radii: { b: 7 }, joins: { c: 'b' } })
    assert.deepEqual(edited.slice(1, 3).map(body => [body.orbitId, body.orbitRadius]), [['b', 7], ['b', 7]])
  }
  assert.ok(spans[0] < spans[1] && spans[1] < spans[2])
})

check('关系星图：手动布局在原百分比保持原位，改变百分比后整组轨道伸缩', () => {
  const sets = Array.from({ length: 10 }, (_, index) => ({ id: String(index), title: String(index) }))
  const { planets } = networkModel(sets, [], []).system('')
  const radii = Object.fromEntries(sets.slice(0, 9).map(({ id }, index) => [id, 2.8 + index * .62]))
  const legacy = { independent: true, radii, joins: { 9: '8' } }
  const settings = withOrbitSpacingReference(legacy, 268)
  assert.equal(settings.spacingReference, 268)
  assert.equal(withOrbitSpacingReference(settings, 450), settings)
  const layout = spacing => spacePlanets(planets, {}, spacing, settings)
  const [compact, original, loose] = [100, 268, 450].map(layout)
  assert.deepEqual(original.slice(0, 9).map(body => body.orbitRadius), Object.values(radii))
  assert.ok(original.every((body, index) => compact[index].orbitRadius < body.orbitRadius && loose[index].orbitRadius > body.orbitRadius))
  for (const result of [compact, original, loose]) {
    assert.equal(result[9].orbitId, '8')
    assert.equal(result[8].orbitRadius, result[9].orbitRadius)
    const firstGap = result[1].orbitRadius - result[0].orbitRadius
    const outerGap = result[8].orbitRadius - result[7].orbitRadius
    assert.ok(Math.abs(firstGap - outerGap) < 1e-9)
  }
  const editedRadius = loose[0].orbitRadius + .6
  const edited = { ...settings, radii: { ...radii, 0: scaleOrbitRadius(editedRadius, 450, settings.spacingReference) } }
  const reopened = spacePlanets(planets, {}, 450, edited)
  assert.ok(Math.abs(reopened[0].orbitRadius - editedRadius) < 1e-9)
  assert.equal(reopened[1].orbitRadius, loose[1].orbitRadius)
})

check('关系星图：紧凑和宽松改变屏幕上的轨道间距', () => {
  const sets = Array.from({ length: 6 }, (_, index) => ({ id: String(index), title: String(index) }))
  const system = networkModel(sets, [{ id: 'entry', setId: '0' }], []).system('')
  const positions = {}
  const layout = spacing => ({ ...system, planets: spacePlanets(system.planets, positions, spacing) })
  const baseline = layout(100)
  const scene = { view: overviewView(), zoom: 1, time: 0 }
  const canvas = new Proxy({
    measureText: () => ({ width: 8 }),
    createRadialGradient: () => ({ addColorStop() {} })
  }, { get: (target, key) => target[key] ?? (() => {}) })
  function gap(data) {
    const frame = paintNetwork(canvas, { width: 960, height: 600 }, data, scene,
      { names: new Map(), positions, framingPositions: positions, spacingFramingData: baseline, reduced: true })
    const inner = frame.camera.project(orbitPoint(data.planets[0].orbitRadius, 0)).x
    const outer = frame.camera.project(orbitPoint(data.planets.at(-1).orbitRadius, 0)).x
    return outer - inner
  }
  const normal = gap(baseline)
  assert.ok(gap(layout(0)) < normal)
  assert.ok(gap(layout(300)) > normal)
})

check('关系星图：中心星体配色来源、原稿欧泊默认与旧存档兼容', () => {
  assert.deepEqual(normalizeCenterGlow(), DEFAULT_CENTER_GLOW)
  assert.equal(DEFAULT_CENTER_GLOW.colorSource, 'backdrop')
  assert.equal(DEFAULT_CENTER_GLOW.colorMode, 'opal')
  assert.equal(DEFAULT_CENTER_GLOW.effect, 'ripple')
  assert.deepEqual(Object.keys(CENTER_GLOW_COLOR_SOURCES), ['backdrop', 'classic', 'custom'])
  assert.deepEqual(Object.keys(CENTER_GLOW_COLOR_MODES), ['opal', 'flow', 'layered', 'prism', 'solid'])
  assert.deepEqual(Object.keys(CENTER_GLOW_EFFECTS), ['ripple', 'breathe', 'pulse', 'sweep'])
  assert.equal(CENTER_GLOW_COLOR_MODES.opal, '欧泊三彩')
  assert.equal(CENTER_GLOW_EFFECTS.ripple, '谐波')
  assert.deepEqual(Object.keys(CENTER_GLOW_EFFECTS).filter(hasCenterColorModes), ['ripple', 'breathe', 'pulse', 'sweep'])

  // 旧存档显式保存过非默认单色时自动保留为 custom 并派生副色；默认色或空对象升级为 backdrop + opal
  const migratedCustom = normalizeCenterGlow({ color: '#33BBCC', brightness: 500, speed: -1, effect: 'bad' })
  assert.deepEqual(migratedCustom, {
    colorSource: 'custom',
    color: '#33bbcc',
    accentColor: deriveAccentHex('#33bbcc'),
    brightness: 150,
    speed: 0,
    effect: 'ripple',
    colorMode: 'opal'
  })
  const migratedTwinkle = normalizeCenterGlow({ color: '#349abc', brightness: 65, speed: 75, effect: 'twinkle', colorMode: 'solid' })
  assert.deepEqual(migratedTwinkle, {
    colorSource: 'custom',
    color: '#349abc',
    accentColor: deriveAccentHex('#349abc'),
    brightness: 65,
    speed: 75,
    effect: 'pulse',
    colorMode: 'solid'
  })
  // 旧 rainbow / cycle / zones 迁移到新版 3D 棱镜色彩方式
  const migratedRainbow = normalizeCenterGlow({ effect: 'rainbow' })
  assert.equal(migratedRainbow.colorSource, 'backdrop')
  assert.equal(migratedRainbow.effect, 'sweep')
  assert.equal(migratedRainbow.colorMode, 'prism')
  assert.equal(normalizeCenterGlow({ colorMode: 'cycle' }).colorMode, 'flow')
  assert.equal(normalizeCenterGlow({ colorMode: 'zones' }).colorMode, 'layered')
  assert.equal(normalizeCenterGlow({ colorMode: 'invalid' }).colorMode, 'opal')
  assert.equal(normalizeCenterGlow({ colorSource: 'classic' }).colorSource, 'classic')

  assert.equal(advanceCenterGlow(420, 32, 0), 420)
  assert.equal(advanceCenterGlow(420, 32, 200), 484)
  assert.equal(advanceCenterGlow(420, 2000, 100), 460)
  for (const effect of ['ripple', 'breathe', 'pulse', 'sweep']) {
    const edge = centerGlowEdge(effect, -.8 / 7, 1.8)
    assert.ok(edge >= 0 && edge <= 1)
    assert.notEqual(edge, centerGlowEdge(effect, -.8 / 7, 0))
  }
})

check('关系星图：珠宝级三元色板、邻近色张力校正与星仪原色 1:1 锁定', () => {
  // 星仪原色 1:1 锁定设计稿 #47d7e8 / #8c7bff / #eaf3ff
  const classic = resolveCenterSpectrum({ colorSource: 'classic', colorMode: 'opal' })
  assert.equal(rgbToHex(classic.primary), '#47d7e8')
  assert.equal(rgbToHex(classic.accent), '#8c7bff')
  assert.equal(rgbToHex(classic.platinum), '#eaf3ff')
  assert.deepEqual(classic.primary, [...CLASSIC_PRISM_SPECTRUM.primary])

  // 深暗封面经珠宝级光学曲线映射：保持中明高饱和，不被洗白发粉
  const darkSpectrum = deriveBackdropSpectrum({ a: [0.12, 0.16, 0.24], b: [0.22, 0.14, 0.18], c: [0.05, 0.06, 0.10] })
  const darkPrimaryHsl = rgbToHsl(darkSpectrum.primary)
  assert.ok(darkPrimaryHsl.l >= 0.52 && darkPrimaryHsl.l <= 0.65, `primary l=${darkPrimaryHsl.l}`)
  assert.ok(darkPrimaryHsl.s >= 0.72, `primary s=${darkPrimaryHsl.s}`)
  assert.ok(rgbToHsl(darkSpectrum.platinum).l >= 0.92)

  // 邻近色背景（如落日余晖、松林薄雾、同色自定义）自动拉开 >= 48° 欧泊折射张力
  const adjacentCases = [
    { a: [185 / 255, 104 / 255, 82 / 255], b: [220 / 255, 165 / 255, 107 / 255], c: [60 / 255, 36 / 255, 40 / 255] },
    { a: [53 / 255, 106 / 255, 96 / 255], b: [128 / 255, 173 / 255, 146 / 255], c: [28 / 255, 48 / 255, 44 / 255] },
    { a: [0.3, 0.5, 0.7], b: [0.3, 0.5, 0.7], c: [0.1, 0.15, 0.25] }
  ]
  for (const pal of adjacentCases) {
    const s = deriveBackdropSpectrum(pal)
    const span = Math.abs(hueDiff(rgbToHsl(s.primary).h, rgbToHsl(s.accent).h))
    assert.ok(span >= 48, `expected hue span >= 48, got ${span}`)
  }

  // 色板插值与五种色彩方式采样均输出合法 RGB
  const warmSpectrum = resolveCenterSpectrum(DEFAULT_CENTER_GLOW, { a: [0.72, 0.40, 0.32], b: [0.88, 0.68, 0.44], c: [0.26, 0.16, 0.18] })
  const midSpectrum = blendCenterSpectrum(darkSpectrum, warmSpectrum, 0.5)
  assert.ok(Math.abs(midSpectrum.primary[0] - (darkSpectrum.primary[0] + warmSpectrum.primary[0]) / 2) < 1e-6)

  for (const colorMode of Object.keys(CENTER_GLOW_COLOR_MODES)) {
    const c0 = samplePrismColor(warmSpectrum, colorMode, 'ripple', 0.2, { role: 'primary', slot: 0, angle: 0, layer: 0.2 })
    const c1 = samplePrismColor(warmSpectrum, colorMode, 'sweep', 1.6, { role: 'accent', slot: 2, angle: 1.4, layer: 0.85 })
    assert.equal(c0.length, 3)
    assert.ok(c0.every(v => Number.isFinite(v) && v >= 0 && v <= 255))
    assert.ok(c1.every(v => Number.isFinite(v) && v >= 0 && v <= 255))
  }
  // 欧泊三彩下三角色（platinum / primary / accent）彼此清晰区分
  const opalPlat = samplePrismColor(classic, 'opal', 'ripple', 0, { role: 'platinum', slot: 0 })
  const opalPrim = samplePrismColor(classic, 'opal', 'ripple', 0, { role: 'primary', slot: 1 })
  const opalAcc = samplePrismColor(classic, 'opal', 'ripple', 0, { role: 'accent', slot: 2 })
  assert.ok(Math.hypot(opalPrim[0] - opalAcc[0], opalPrim[1] - opalAcc[1], opalPrim[2] - opalAcc[2]) > 80)
  assert.ok(rgbToHsl(opalPlat).l > rgbToHsl(opalPrim).l + 0.22)

  for (const [effect, period] of [['breathe', 3.8], ['pulse', 2.8]]) {
    const sample = (turn, mode = 'flow', angle = 0) => centerGlowSample(effect, mode, period * turn, angle)
    assert.ok(sample(.5).mix > sample(0).mix)
    assert.equal(sample(.5, 'solid').mix, 0)
    const [first, second] = [0, Math.PI / 2].map(angle => sample(.5, 'layered', angle))
    assert.notEqual(first.phase, second.phase)
  }
  assert.ok(centerGlowPulse(.5) > centerGlowPulse(0))
  assert.equal(centerGlowWave(0), 0)
  assert.ok(centerGlowWave(.4) > 0)
  assert.equal(centerGlowWave(.86), 0)
})

check('关系星图：紧凑名称和手动扩容排版', () => {
  const text = entryCircleGlyphs('  星图观测记录\n' + '界'.repeat(70) + '  ')
  assert.equal(text.join('').startsWith('星图观测记录 '), true)
  assert.equal(entryRadiusLimit(900, 40), 16)
  const measure = str => Array.from(str).length * 8
  const auto = layoutEntryCircleText(measure, text, 30, false, 10)
  assert.equal(auto.length, 1)
  assert.ok(auto.join('').endsWith('…'))
  const resized = layoutEntryCircleText(measure, text, 55, true, 10)
  assert.ok(resized.length > 3)
  assert.ok(Array.from(resized.join('')).length > 15)
  assert.equal(layoutEntryCircleText(measure, entryCircleGlyphs('银湾'), 18, false, 10).join(''), '银湾')
})

check('关系星图：自动圆上限、手动圆无上限及拖拽换算', () => {
  const zooms = [3, 1.57, 1, .8, .65]
  for (const overview of [false, true]) {
    const capped = overview ? 9 : 17
    const radii = zooms.map(zoom => entryRadiusLimit(900, 500, zoom, overview))
    const expected = [1.5, 3.14 / 2.57, 1, .8 ** 1.5, .65 ** 1.5]
    assert.ok(radii.every((radius, index) => Math.abs(radius - capped * expected[index]) < 1e-8))
    for (const zoom of zooms) {
      const scale = entryCircleScale(zoom)
      for (const base of [1, 6, capped, 480]) {
        const displayed = entryDisplayRadius(base, scale)
        assert.equal(displayed, base * scale)
        assert.ok(Math.abs(entryReferenceRadius(displayed, scale) - base) < 1e-8)
      }
    }
  }
  const measure = text => Array.from(text).length * 8
  assert.deepEqual(layoutEntryCircleText(measure, entryCircleGlyphs('星图观测站'), 8, false, 9.6, 8), ['星'])
  assert.deepEqual(layoutEntryCircleText(measure, entryCircleGlyphs('星图观测站'), 4, false, 9.6, 8), [])
})

check('关系星图：自动圆和手动圆随倍率缩小，小圆收起文字', () => {
  const sets = [{ id: 'root', title: '设定', color: '#bcc7c5' }]
  const canvas = new Proxy({
    measureText: text => ({ width: Array.from(text).length * 8 }),
    createRadialGradient: () => ({ addColorStop() {} })
  }, { get: (target, key) => target[key] ?? (() => {}) })
  function render(title, detail, zoom, entryRadii) {
    const data = networkModel(sets, [{ id: 'node', setId: 'root', title, summary: title + '。' + '概要'.repeat(20) }], [])
      .system(detail ? 'root' : '')
    const names = new Map()
    const painted = paintNetwork(canvas, { width: 960, height: 600 },
      { ...data, planets: spacePlanets(data.planets, {}, 100, {}) },
      { view: rotation(.24, -.15), zoom, time: 0 },
      { positions: {}, framingPositions: {}, names, entryRadii, reduced: true, workTitle: '作品' })
    const hit = painted.hits.find(item => item.id === 'node')
    assert.ok(hit)
    return { radius: hit.radius, lines: names.get('node').lines }
  }
  for (const detail of [false, true]) {
    for (const entryRadii of [undefined, { node: 60 }]) {
      const zooms = [3, 1.57, 1, .8, .65, 1]
      const sequence = zooms.map(zoom => render('星图观测记录'.repeat(10), detail, zoom, entryRadii))
      assert.ok(sequence.slice(1, 5).every((point, index) => point.radius < sequence[index].radius))
      assert.equal(sequence[5].radius, sequence[2].radius)
      if (entryRadii) {
        assert.ok(sequence.every((point, index) => Math.abs(point.radius / sequence[2].radius - entryCircleScale(zooms[index])) < 1e-8))
      } else {
        // 自动圆使用低倍率压缩曲线，在总览中还受所在星体的屏幕尺寸限制。
        for (const [i, point] of sequence.entries()) {
          const scaled = sequence[2].radius * Math.max(.82, Math.min(1.35, zooms[i] ** .28))
          if (detail || zooms[i] >= 1) assert.ok(Math.abs(point.radius - scaled) < 1e-8)
          else assert.ok(point.radius <= scaled + 1e-8 && point.radius >= sequence[2].radius * zooms[i])
        }
      }
      assert.ok(sequence[4].lines.length <= 1)
      assert.equal(render('星', detail, .65, entryRadii).radius, sequence[4].radius)
      if (!detail && !entryRadii) assert.ok(sequence[2].radius >= 6 * .78 && sequence[2].radius <= 6 * 1.2)
    }
  }
  assert.deepEqual(render('星', false, .65).lines, [])
  for (const detail of [false, true]) {
    assert.equal(render('星', detail, 1, { node: 480 }).radius, 480)
    assert.equal(render('星', detail, 1, { node: 1 }).radius, 1)
  }
})

check('关系星图：五级权重影响自动尺寸，检查视觉上限与手动半径独立', () => {
  const canvas = new Proxy({
    measureText: text => ({ width: Array.from(text).length * 7 }),
    createRadialGradient: () => ({ addColorStop() {} })
  }, { get: (target, key) => target[key] ?? (() => {}) })
  const nodes = ENTRY_WEIGHT_ORDER.map(weight => ({ id: weight, weight, setId: 'set', title: weight }))
  const graph = networkModel([{ id: 'set' }], nodes, []).system('')
  const data = { ...graph, planets: spacePlanets(graph.planets, {}) }
  const paint = entryRadii => paintNetwork(canvas, { width: 1440, height: 900 }, data,
    { view: overviewView(), zoom: 1, time: 0 }, { reduced: true, positions: {}, entryRadii, names: new Map() })
  const initial = paint(), manual = paint(Object.fromEntries(nodes.map(row => [row.id, 24])))
  const domain = initial.hits.find(hit => hit.id === 'set' && hit.rimRadius)
  assert.equal(initial.projected.size, 5)
  for (const { id } of nodes) {
    const point = initial.projected.get(id)
    const weight = entryWeightMeta(id)
    assert.equal(point.node.tier, weight.tier)
    const limit = domain.radius * ({ core: .24, key: .20 }[id] || .17)
    const auto = Math.min(limit, 6 * weight.scale * (.78 + .42 * point.depthNorm))
    assert.ok(Math.abs(point.radius - (id === 'trivial' ? Math.max(4, auto) : auto)) < 1e-8)
    assert.equal(manual.projected.get(id).radius, 24)
    assert.ok(manual.projected.get(id).glyphRadius <= limit)
  }
})

check('关系星图：四个条目构成正四面体', () => {
  const graph = networkModel([{ id: 'set' }], Array.from({ length: 4 }, (_, index) => ({
    id: String(index), setId: 'set'
  })), [])
  const { entries, weave } = graph.bySet.get('set')
  const expectedEdge = Math.sqrt(8 / 3)
  assert.equal(weave.length, 6)
  for (const [index, a] of entries.entries()) {
    assert.ok(Math.abs(a.position.length() - 1) < 1e-10)
    for (const b of entries.slice(index + 1)) {
      assert.ok(Math.abs(a.position.distanceTo(b.position) - expectedEdge) < 1e-10)
    }
  }
})

check('关系星图：星体尺寸变化同步更新球面、命中和中心星体', () => {
  const sets = [{ id: 'set', title: '设定' }]
  const nodes = [{ id: 'entry', setId: 'set', title: '条目' }]
  const graph = networkModel(sets, nodes, [])
  const canvas = new Proxy({
    measureText: () => ({ width: 8 }),
    createRadialGradient: () => ({ addColorStop() {} })
  }, { get: (target, key) => target[key] ?? (() => {}) })
  function render(planetSizes, center = '', entryRadii) {
    const system = graph.system(center)
    const data = { ...system, planets: spacePlanets(system.planets, {}, 100, {}) }
    return paintNetwork(canvas, { width: 960, height: 600 }, data,
      { view: rotation(.24, -.15), zoom: 1, time: 0 },
      { planetSizes, entryRadii, positions: {}, framingPositions: {}, names: new Map(), reduced: true })
  }
  const standard = render({})
  const enlarged = render({ set: 175, '': 125 })
  const current = enlarged.projected.get('entry')
  const original = standard.projected.get('entry')
  assert.equal(current.sphereRadius, original.sphereRadius * 1.75)
  assert.ok(current.center.equals(original.center))
  assert.ok(Math.abs(current.world.distanceTo(current.center) / original.world.distanceTo(original.center) - 1.75) < 1e-9)
  assert.ok(enlarged.hits.find(hit => hit.kind === 'planet' && hit.radius).radius >
    standard.hits.find(hit => hit.kind === 'planet' && hit.radius).radius)
  assert.equal(enlarged.work.radius, standard.work.radius * 1.25)
  const leaf = frame => frame.hits.find(hit => hit.id === 'entry' && hit.resizable)
  assert.equal(leaf(render({ entry: 50 }, 'set')).radius, leaf(render({}, 'set')).radius / 2)
  assert.equal(leaf(render({ entry: 50 }, 'set', { entry: 12 })).radius, 6)
})

check('关系星图：重叠时保留投影，按深度绘制和命中', () => {
  const sets = [{ id: 'set', title: '设定' }]
  const nodes = ['near', 'far'].map(id => ({ id, setId: 'set', title: id }))
  const base = networkModel(sets, nodes, []).system('')
  const data = { ...base, planets: spacePlanets(base.planets, {}, 100, {}) }
  const scene = { view: rotation(0, 0), zoom: 1, time: 0 }
  const canvas = new Proxy({
    measureText: () => ({ width: 8 }),
    createRadialGradient: () => ({ addColorStop() {} })
  }, { get: (target, key) => target[key] ?? (() => {}) })
  const render = (positions, nodeId) => paintNetwork(canvas, { width: 720, height: 420 }, data, scene,
    { positions, framingPositions: {}, names: new Map(), reduced: true, nodeId })
  const initial = render({})
  const anchor = initial.bodyPoints.get('set')
  const orientation = initial.projected.get('near').orientation.clone().invert()
  const ray = initial.camera.unproject(anchor.x, anchor.y, anchor.z + 1).sub(anchor.world).normalize()
  const local = ray.applyQuaternion(orientation).multiplyScalar(TUNING.detailRadius)
  const positions = { set: { near: local.toArray(), far: local.clone().negate().toArray() } }
  const frame = render(positions, 'far')
  const hits = frame.hits.filter(hit => hit.kind === 'node')
  assert.deepEqual(hits.map(hit => hit.id), ['far', 'near'])
  assert.ok(Math.hypot(hits[0].x - hits[1].x, hits[0].y - hits[1].y) < 1e-8)
  for (const hit of hits) {
    const expected = frame.camera.project(frame.projected.get(hit.id).world)
    assert.equal(hit.x, expected.x)
    assert.equal(hit.y, expected.y)
  }
})

/* ── 输出 ── */
let failed = 0
for (const c of checks) {
  if (c.ok) console.log('PASS ' + c.name)
  else {
    failed++
    console.log('FAIL ' + c.name)
    console.log('     ' + c.reason)
  }
}
console.log('')
console.log(failed ? failed + ' 项未通过（共 ' + checks.length + ' 项）' : '全部 ' + checks.length + ' 项通过')
process.exit(failed ? 1 : 0)
