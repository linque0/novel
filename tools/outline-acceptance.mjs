// node tools/outline-acceptance.mjs [--build]
// 仅运行逐项审查过的内存测试。不要用 glob 收集脚本，旧 CDP 验证器可能改写作品。
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const suites = [
  // 幻流和原版布局、实际 Vue 组件、普通容器及区域手势
  'outline-workspace', 'outline-render', 'outline-display', 'outline-containers',
  'outline-scope', 'outline-paper-size', 'outline-lore-usability', 'card-layout',
  'outline-mini-view', 'outline-grouping', 'outline-scene', 'outline-areas',
  'outline-bands', 'outline-board-integration', 'outline-move-level',
  'outline-placement', 'outline-batch', 'outline-guides',
  'outline-trace', 'outline-story-templates', 'outline-ideas',
  'outline-sketch', 'outline-cover', 'outline-scene-export',
  // 路由和跨模块引用
  'canvas-model', 'canvas-routing', 'canvas-relations', 'canvas-appearance',
  'global-search-preview', 'character-relation',
  // 两个阅读区的插图归属、原图保存、按次显示与预览
  'lore-reading-images', 'reading-gallery', 'reader-image-assets',
  // 编辑、撤销、布局事务、备份及冲突恢复
  'chapter-outline-history', 'outline-editor-compat', 'outline-text-search', 'reading-links', 'outline-board-history',
  'outline-work-guards', 'autosave-window', 'library-journal', 'library-snapshot',
  'library-recovery', 'backup-restore'
]

const args = process.argv.slice(2)
if (args.some(arg => arg !== '--build')) {
  console.error('用法  node tools/outline-acceptance.mjs [--build]')
  process.exitCode = 2
} else {
  console.log(`大纲后台验收，共 ${suites.length} 个脚本。不启动或连接 Electron，不读取作品库。`)
  const result = spawnSync(process.execPath, [
    '--experimental-vm-modules', '--test', '--test-concurrency=2', '--test-reporter=spec',
    ...suites.map(name => 'tools/' + name + '-test.mjs')
  ], { cwd: root, windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] })

  if (result.error) throw result.error
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1
    console.error('后台验收未通过，已停止后续检查。')
  } else {
    if (args.includes('--build')) {
      // 使用桌面版 Vite 配置完成打包检查，不覆盖运行中的 dist 或留下测试构建。
      const { build } = await import('vite')
      await build({
        configFile: fileURLToPath(new URL('../vite.config.mjs', import.meta.url)),
        build: { write: false, emptyOutDir: false },
        logLevel: 'warn'
      })
      console.log('桌面版内存构建通过。')
    }
    console.log('后台验收通过。未执行桌面实机、真实跨窗与系统输入法检查。')
  }
}
