const path = require('path')
const fs = require('fs')
const esbuild = require('esbuild')
if (!process.argv[2] || path.extname(process.argv[2]) !== '.html') throw Error('请给出单独的 .html 导出路径')
const root = __dirname
const project = path.resolve(root, '../..')
const output = path.resolve(process.argv[2])
if (output === path.join(root, 'index.html')) throw Error('请将导出与源码分开')
process.chdir(project)
const read = (file) => fs.readFileSync(file, 'utf8')
const inlineFile = (dir, url, mime) =>
  'data:' + mime + ';base64,' + fs.readFileSync(path.join(dir, url)).toString('base64')
const fontcss = read('src/assets/fonts/fonts.css')
const fonts = fontcss
  .match(/@font-face\s*\{[^}]*\}/g)
  .filter((rule) => rule.includes('Noto Serif SC') && rule.includes('font-weight: 600;'))
  .join('\n')
  .replaceAll('font-weight: 600;', 'font-weight: 400 800;')
  .replace(/url\(([^)]+)\)/g, (_, url) => 'url(' + inlineFile('src/assets/fonts', url, 'font/woff2') + ')')
const css = read(root + '/lab.css').replace(
  /url\(([^)]+)\)/g,
  (_, url) => 'url(' + inlineFile(root, url, 'image/webp') + ')'
)
const bundle = esbuild.buildSync({
  entryPoints: [root + '/lab.js'],
  bundle: true,
  platform: 'browser',
  charset: 'utf8',
  write: false,
  format: 'iife',
  target: 'chrome116',
  legalComments: 'inline'
}).outputFiles[0].text
const script = (js) => '<script>' + js.replace(/<\/script/gi, '<\\/script') + '</script>'
const html = read(root + '/index.html')
  .replace(
    /<link rel="stylesheet".*\r?\n.*<link rel="stylesheet".*/,
    () => '<style>' + fonts + '\n' + css + '</style>'
  )
  .replace(
    /<script src=[\s\S]*?<\/body>/,
    () => script(read('node_modules/vue/dist/vue.global.prod.js')) + '\n' + script(bundle) + '\n</body>'
  )
fs.writeFileSync(output, html)
console.log(fs.statSync(output).size + ' bytes')
