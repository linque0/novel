/* 设置页的分类与检索目录：分类三项照总稿 app.mjs:14，条目十二项照 model.mjs:4-17。
   唯一改写的是 import / export 两项的 desc 与 terms——总稿写的是「TXT 或 Markdown」，
   而工坊真实能力是导入 TXT/Markdown/DOCX/PDF/EPUB/图片、按作品与章节导出 TXT/Markdown/Word
   （app/src/services/importers.js:317-348 的 DOC_EXTS / IMAGE_EXTS，exporter.js 的 txt/md/docx），
   页内说明必须按真实能力写，否则用户会以为 docx 不能导入。 */

/* 分类五项：外观 / 数据 / 关于来自插件版三个页面；模型设置 / 知识库模型是桌面版专有分区
   （面板窗口 SettingsWindow.vue 的 PAGES 里本来就有），按同一套隐现语言并入左侧分类。
   导航图标只认 SettingsSidebar 已渲染的两个键（'type' 字形、'storage' 数据），
   该组件不在本次改动范围内，所以两项分别复用它们、不自造第三个键。 */
export const EXPERIMENTAL_PAGE_KEYS = ['ai', 'knowledge']

export const SETTINGS_PAGES = [
  { key: 'appearance', title: '外观与排版', desc: '字体、字号与写作空间', icon: 'type', sub: '让文字呈现为你习惯的样子' },
  { key: 'ai', title: '模型设置', desc: '预设、模型与生成参数', icon: 'type', sub: '接上你自己的模型服务' },
  { key: 'knowledge', title: '知识库模型', desc: '向量模型与语义检索', icon: 'storage', sub: '让检索读懂你的设定' },
  { key: 'data', title: '备份与数据', desc: '导入导出、备份与回收站', icon: 'storage', sub: '整理作品，备份每一次创作' },
  { key: 'experimental', title: '实验性功能', desc: '恍然梦助手与实验特性', icon: 'sparkle', sub: '按需开启仍在持续演进的新能力' },
  { key: 'about', title: '帮助与关于', desc: '常用操作、手册与版本', icon: 'book', sub: '了解书典，也找到顺手的用法' }
]

export const SETTINGS_PAGE_KEYS = ['appearance', 'ai', 'knowledge', 'data', 'experimental', 'about']

export function visibleSettingsPages(experimentalEnabled = false) {
  return experimentalEnabled
    ? SETTINGS_PAGES
    : SETTINGS_PAGES.filter((item) => !EXPERIMENTAL_PAGE_KEYS.includes(item.key))
}

export const SETTINGS_CATALOG = [
  { id: 'flowBackground', page: 'appearance', title: '流动背景', desc: '跟随作品封面或自定义两色', terms: '背景 配色 RGB 色板 颜色 推荐 封面' },
  { id: 'flowSpeed', page: 'appearance', title: '流动速度', desc: '调节背景动画速度', terms: '背景 动画 速度 静止' },
  { id: 'loreGraphStyle', page: 'appearance', title: '关系图样式', desc: '为设定中的关系星系选择星轨或琉璃', terms: '设定 视觉导图 关系星系 关系星图 关系图谱 星轨 琉璃 玻璃 层级 节点' },
  { id: 'editorFont', page: 'appearance', title: '中文正文字体', desc: '选择正文中的中文字形', terms: '思源宋体 文楷 京华老宋 朝华 云游 黑体 字体 font' },
  { id: 'editorLatin', page: 'appearance', title: '西文字体', desc: '英文与数字的字形搭配', terms: '英文 拉丁 Playfair Gothic 字体' },
  { id: 'uiFontScale', page: 'appearance', title: '全局字体大小', desc: '在 85%–140% 之间调整全站界面、导航、菜单与弹窗文字大小', terms: '全局 字体 大小 缩放 大字 清晰 视力 界面 UI UX 字号' },
  { id: 'darkMode', page: 'appearance', title: '主题切换', desc: '在浅色与深色面板之间切换，流动背景继续使用当前配色', terms: '深色 浅色 主题 面板 夜间 日间 明暗 切换 dark light' },
  { id: 'topbarAutoHide', page: 'appearance', title: '默认隐藏顶栏', desc: '移至顶部展开，让写作空间更安静', terms: '自动收起 导航 沉浸 界面' },
  { id: 'pageTransitions', page: 'appearance', title: '界面切换动画', desc: '选择雾幕、流波或关闭切换转场', terms: '动画 转场 切换 雾幕 流波 液态 过渡 瞬切 性能' },
  { id: 'aiModelSettings', page: 'ai', title: '供应商预设与模型', desc: '连接地址、密钥、模型列表与该预设参数', terms: 'AI 大模型 供应商 预设 Base URL API 密钥 Key 模型 选用 拉取 温度 上下文窗口 token 隐私模式 自动记忆 连接测试 停用' },
  { id: 'knowledgeModel', page: 'knowledge', title: '知识库模型', desc: '语义检索开关与向量模型', terms: '知识库 向量 embedding 语义检索 索引 bge text-embedding 跟随预设 关键词回落' },
  { id: 'storageLocation', page: 'data', title: '作品数据存储位置', desc: '把作品库搬到别的文件夹', terms: '路径 目录 移动 迁移 存储位置 数据目录 磁盘 library 备份盘' },
  { id: 'backup', page: 'data', title: '备份全部数据', desc: '下载作品、章节、人物与设定的完整快照', terms: 'JSON 安全 导出' },
  { id: 'restore', page: 'data', title: '恢复备份', desc: '检查备份内容后，替换当前工作区', terms: 'JSON 覆盖 导入' },
  { id: 'import', page: 'data', title: '导入文本作品', desc: '从 TXT、Markdown、Word、PDF、EPUB 或图片导入正文', terms: 'TXT MD DOCX Word PDF EPUB 图片 png jpg 文本 迁入' },
  { id: 'export', page: 'data', title: '导出正文', desc: '按作品与章节导出 TXT、Markdown 或 Word', terms: 'TXT MD Word 章节 作品 下载' },
  { id: 'trash', page: 'data', title: '回收站', desc: '找回删除的条目，或彻底移除', terms: '恢复 删除 还原 清理' },
  { id: 'experimentalFeatures', page: 'experimental', title: '显示并启用实验性功能', desc: '包含恍然梦入口、助手、模型设置与知识库模型', terms: '实验性 实验 恍然梦 AI Agent 助手 入梦 浅眠 模型 知识库 隐藏 开关' },
  { id: 'help', page: 'about', title: '帮助与快捷键', desc: '了解常用操作与键盘入口', terms: '手册 使用 操作 Escape Tab Ctrl S' },
  { id: 'stats', page: 'about', title: '写作概览', desc: '查看作品、章节与正文的规模', terms: '统计 字数 数据' },
  { id: 'version', page: 'about', title: '关于空想书典', desc: '当前版本、项目仓库与软件更新', terms: '版本 更新 升级 检查 GitHub 关于 幻流 DSH 空想书典' }
]

/* 检索口径同总稿 model.mjs:18：trim + 小写，命中 title/desc/terms 任一段即算；空查询不返回全表。
   实验性功能关闭时过滤掉隐藏页（ai / knowledge）条目，避免搜出不可达页；实验开关条目自身保留以便引导开启。 */
export function searchSettings(query, { experimentalEnabled = false } = {}) {
  const q = String(query || '').trim().toLocaleLowerCase()
  if (!q) return []
  return SETTINGS_CATALOG.filter((item) => {
    if (!experimentalEnabled && EXPERIMENTAL_PAGE_KEYS.includes(item.page)) return false
    return [item.title, item.desc, item.terms].join(' ').toLocaleLowerCase().includes(q)
  })
}
