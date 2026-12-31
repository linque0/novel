/* 设置页的纯逻辑层：字体表、偏好归一、外观历史栈、默认值与保存失败文案。
   字体表是唯一一份真源：stores/ui.js 从这里 import 后再 re-export 成 FONT_MAP/LATIN_MAP，
   既有 .vue 导入点不变——之所以把表挪出来，是设置页的归一函数要靠它校验字体 key，
   而 store 带着 pinia/dexie，node 单测加载不了，复制第二份又必然漂移。
   本文件不得引入 pinia / db / vue，保持可直接被 node --test 加载。 */

/* 素材：思源宋体/霞鹜文楷/京华老宋体/朝华标题/云游手书/Gothic One 均已本地化（src/assets/fonts） */
import { normalizeFlowBackground } from '../../../../services/latent/flow-palette.js'
import { normalizeGraphStyles } from '../../../../services/lore-graph.js'

export const CJK_FONTS = {
  song: { label: '思源宋体', stack: '"Noto Serif SC", "SimSun", serif' },
  kai: { label: '霞鹜文楷', stack: '"LXGW WenKai", "KaiTi", serif' },
  jinghua: { label: '京华老宋体', stack: '"KingHwa OldSong", "SimSun", serif' },
  zhaohua: { label: '朝华标题', stack: '"Zhaohua Title", "SimSun", serif' },
  yunyou: { label: '云游手书', stack: '"Ziyu Yunyou", "KaiTi", serif' },
  hei: { label: '系统黑体', stack: '"Microsoft YaHei", "PingFang SC", sans-serif' }
}
export const LATIN_FONTS = {
  none: { label: '跟随中文', stack: '' },
  playfair: { label: 'Playfair Display', stack: '"Playfair Display Latin"' },
  gothic: { label: 'Montenegrin Gothic One', stack: '"Montenegrin Gothic One Latin"' }
}
export const FONT_MAP = CJK_FONTS
export const LATIN_MAP = LATIN_FONTS

// 预览、主窗与独立窗都从相同的偏好生成正文样式。缺字或加载失败由 CSS 逐字回退。
export function editorTypography(prefs) {
  const { editorFont, editorLatin, fontSize } = normalizeEditorPrefs(prefs)
  const cjk = CJK_FONTS[editorFont]
  const latin = LATIN_FONTS[editorLatin]
  return {
    cjk, latin, fontSize,
    style: {
      '--editor-font': [latin.stack, cjk.stack].filter(Boolean).join(', '),
      '--editor-fs': fontSize + 'px'
    }
  }
}

// 系统字体没有对应的 @font-face，load 返回空数组也属正常。
export async function checkEditorFonts({ cjk, latin, fontSize }, load) {
  const samples = []
  if (cjk !== CJK_FONTS.hei) samples.push([cjk.stack.split(',')[0], '灯塔，“雾港”……'])
  if (latin.stack) samples.push([latin.stack, 'The light returns at 3.'])
  const faces = await Promise.all(samples.map(([family, sample]) => load(fontSize + 'px ' + family, sample)))
  return faces.every(group => group.length > 0)
}

export const PAGE_TRANSITION_MODES = {
  mist: { label: '雾幕', desc: '' },
  ink: { label: '流波', desc: '' },
  off: { label: '关闭', desc: '关闭后书架与创作模块间将瞬时切换，不影响背景流动速度' }
}

export function normalizePageTransition(value) {
  if (value === false || value === 'off') return 'off'
  if (value === 'ink') return 'ink'
  return 'mist'
}

export const UI_FONT_SCALE_MIN = 85
export const UI_FONT_SCALE_MAX = 140
export const UI_FONT_SCALE_STEP = 5
export const UI_FONT_SCALE_DEFAULT = 100
export const UI_FONT_SCALE_PRESETS = [
  { key: 'compact', label: '紧凑', value: 90 },
  { key: 'standard', label: '标准', value: 100 },
  { key: 'large', label: '偏大', value: 115 },
  { key: 'xlarge', label: '超大', value: 130 }
]

export function normalizeUiFontScale(value) {
  const n = value == null || value === '' ? NaN : Number(value)
  if (!Number.isFinite(n)) return UI_FONT_SCALE_DEFAULT
  const stepped = Math.round(n / UI_FONT_SCALE_STEP) * UI_FONT_SCALE_STEP
  return Math.max(UI_FONT_SCALE_MIN, Math.min(UI_FONT_SCALE_MAX, stepped))
}

export const SETTINGS_DEFAULTS = { editorFont: 'song', editorLatin: 'none', fontSize: 17, uiFontScale: UI_FONT_SCALE_DEFAULT, topbarAutoHide: false, pageTransitions: 'mist', flowSpeed: 1 }

/* 总稿 model.mjs:7 的 13–24px 区间与 12 步撤销窗口 */
const FONT_SIZE_MIN = 13
const FONT_SIZE_MAX = 24
export const SETTINGS_HISTORY_LIMIT = 12

export const SETTINGS_SAVE_ERROR = '改动尚未保存，当前选择仍保留。请释放存储空间后重试。'

// 仅追踪影响正文的三个字段，切换其他偏好时无需重复探测字体。
function normalizeEditorPrefs(src) {
  const size = src?.fontSize == null ? NaN : Number(src.fontSize)
  return {
    editorFont: Object.hasOwn(CJK_FONTS, src?.editorFont) ? src.editorFont : SETTINGS_DEFAULTS.editorFont,
    editorLatin: Object.hasOwn(LATIN_FONTS, src?.editorLatin) ? src.editorLatin : SETTINGS_DEFAULTS.editorLatin,
    fontSize: Number.isFinite(size) ? Math.max(FONT_SIZE_MIN, Math.min(FONT_SIZE_MAX, Math.round(size))) : SETTINGS_DEFAULTS.fontSize
  }
}

export function normalizeSettingsPrefs(p = {}) {
  const src = p && typeof p === 'object' ? p : {}
  return {
    ...normalizeEditorPrefs(src),
    uiFontScale: normalizeUiFontScale(src.uiFontScale),
    topbarAutoHide: src.topbarAutoHide === true,
    pageTransitions: normalizePageTransition(src.pageTransitions),
    loreGraphStyle: normalizeGraphStyles(src.loreGraphStyle)
  }
}

/* 外观历史栈（总稿 model.mjs:32/35）：checkpoint 入栈、undo 弹栈。
   入栈与出栈都做纯数据克隆——快照若与 store 共享引用，撤销会把改后的对象还回去。
   超过 limit 丢最旧：撤销窗口固定为最近 limit 步。 */
export function createSettingsHistory({ limit = SETTINGS_HISTORY_LIMIT } = {}) {
  const depth = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.floor(Number(limit)) : SETTINGS_HISTORY_LIMIT
  const stack = []
  const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))
  return {
    checkpoint(snapshot) {
      stack.push(clone(snapshot))
      while (stack.length > depth) stack.shift()
      return stack.length
    },
    undo() {
      const previous = stack.pop()
      return previous === undefined ? false : clone(previous)
    },
    size() {
      return stack.length
    },
    clear() {
      stack.length = 0
    }
  }
}

/* 恢复默认外观，不动作品数据与正文。 */
export function resetAppearancePrefs() {
  return { ...SETTINGS_DEFAULTS, flowBackground: normalizeFlowBackground(), loreGraphStyle: normalizeGraphStyles() }
}
