/**
 * 角色随机轮盘纯逻辑底座（不依赖 DOM / Vue / AI）：
 * - 定义轮盘与词条数据结构、6 套开箱即用的中文创作预设；
 * - 提供加权扇区几何计算、12 点钟指针零误差角度反推与过界索引查询；
 * - 提供向角色四种落位（tags / fields / biography / role）的一键注入与可逆撤销；
 * - 提供逐盘抽选要素本地拼装角色卡、多行批量词条解析与 JSON 导入导出校验。
 */
import { rolesOf, splitTagString, uniqTags } from './character-tags.js'

export const TWO_PI = Math.PI * 2
export const POINTER_ANGLE = -Math.PI / 2 // 12 点钟方向
export const DEFAULT_DRAWER_WIDTH = 420
export const DRAWER_MIN_WIDTH = 360
export const DRAWER_MAX_WIDTH = 640
export const WHEEL_SIZE_MIN_DRAWER = 240
export const WHEEL_SIZE_MAX_DRAWER = 500
export const WHEEL_SIZE_MIN_MODAL = 280
export const WHEEL_SIZE_MAX_MODAL = 580

export function clampDrawerWidth(width) {
  const n = Number(width)
  if (!Number.isFinite(n)) return DEFAULT_DRAWER_WIDTH
  return Math.max(DRAWER_MIN_WIDTH, Math.min(DRAWER_MAX_WIDTH, Math.round(n)))
}

export function clampWheelSize(size, presentation = 'drawer') {
  if (size === null || size === undefined || size === '') return null
  const n = Number(size)
  if (!Number.isFinite(n) || n <= 0) return null
  const min = presentation === 'modal' ? WHEEL_SIZE_MIN_MODAL : WHEEL_SIZE_MIN_DRAWER
  const max = presentation === 'modal' ? WHEEL_SIZE_MAX_MODAL : WHEEL_SIZE_MAX_DRAWER
  return Math.max(min, Math.min(max, Math.round(n)))
}

export function normalizeWheelPrefs(raw) {
  const p = raw && typeof raw === 'object' ? raw : {}
  return {
    muted: Boolean(p.muted),
    noRepeat: Boolean(p.noRepeat),
    autoAdvance: p.autoAdvance !== false,
    lastMode: ['inspire', 'inject', 'generate'].includes(p.lastMode) ? p.lastMode : 'inspire',
    lastWheelId: String(p.lastWheelId || ''),
    presentation: p.presentation === 'modal' ? 'modal' : 'drawer',
    drawerWidth: clampDrawerWidth(p.drawerWidth),
    drawerWheelSize: clampWheelSize(p.drawerWheelSize, 'drawer'),
    modalWheelSize: clampWheelSize(p.modalWheelSize, 'modal')
  }
}

export const WHEEL_TARGET_SLOTS = [
  { key: 'tags', label: '人物标签', hint: '追加至角色标签列表' },
  { key: 'fields', label: '自定义字段', hint: '写入指定名称的自定义字段' },
  { key: 'biography', label: '人物小传', hint: '追加到人物主小传末尾' },
  { key: 'role', label: '角色定位', hint: '追加至角色定位（/ 分隔）' }
]

export const WHEEL_TARGET_SLOT_MAP = Object.fromEntries(WHEEL_TARGET_SLOTS.map((s) => [s.key, s]))

/** 透亮宝石釉彩 8 色色盘（星幕靛紫 / 青岚碧釉 / 绯梅绛紫 / 霁海钴蓝 / 暖珀流金 / 翠松苍绿 / 暮藤丁香 / 湖青远黛） */
export const WHEEL_PALETTE = [
  '#5e5196',
  '#377d73',
  '#8b4f73',
  '#3f6b9a',
  '#917045',
  '#497d56',
  '#745398',
  '#38768c'
]

/** 18 色精选色板（前 8 色为经典宝石釉彩 + 后 10 色覆盖鎏金/绯红/极光/淡彩/玄曜等创作高亮色） */
export const WHEEL_COLOR_SWATCHES = [
  { hex: '#5e5196', label: '星幕靛紫' },
  { hex: '#377d73', label: '青岚碧釉' },
  { hex: '#8b4f73', label: '绯梅绛紫' },
  { hex: '#3f6b9a', label: '霁海钴蓝' },
  { hex: '#917045', label: '暖珀流金' },
  { hex: '#497d56', label: '翠松苍绿' },
  { hex: '#745398', label: '暮藤丁香' },
  { hex: '#38768c', label: '湖青远黛' },
  { hex: '#e4b84b', label: '鎏金璀璨' },
  { hex: '#c9465a', label: '绯红炽焰' },
  { hex: '#d97c3a', label: '琥珀暖橙' },
  { hex: '#35a77c', label: '翡翠青玉' },
  { hex: '#2fa8bd', label: '极光天青' },
  { hex: '#467ee6', label: '蔚蓝星海' },
  { hex: '#8f5ce6', label: '幻梦紫罗兰' },
  { hex: '#d8769f', label: '樱绯蔷薇' },
  { hex: '#efe1b8', label: '象牙淡金' },
  { hex: '#242034', label: '玄曜墨玉' }
]

/** 5 种盘面常驻特种材质动画（明日方舟 × 鸣潮极简暗玻璃高定风） */
export const WHEEL_IDLE_EFFECTS = [
  { key: 'none', label: '无', hint: '普通纯色扇区', color: '#8e86a4' },
  { key: 'gold-foil', label: '辉金共鸣', hint: '暗玻璃底 + 香槟金光带与声波细弧', color: '#e8c678' },
  { key: 'cosmos-holo', label: '渊海微光', hint: '冷靛暗底 + 十字星坐标点阵与折线轨', color: '#7cd4f4' },
  { key: 'polychrome', label: '棱镜折射', hint: '石墨暗底 + 窄幅冷调玻璃棱镜光束', color: '#c7b8ff' },
  { key: 'silver-foil', label: '莱茵银铂', hint: '冷灰暗底 + 45° 工业斜线微排纹', color: '#dce8f2' },
  { key: 'arcane-ember', label: '绯红警示', hint: '炭黑暗底 + 锋利绯红光带与警示斜杠', color: '#ee4c68' }
]
export const WHEEL_IDLE_EFFECT_MAP = Object.fromEntries(WHEEL_IDLE_EFFECTS.map((e) => [e.key, e]))

/** 5 种抽中揭晓演出（致敬原神/星铁、Pokémon TCG、Balatro、炉石传说、重返未来：1999） */
export const WHEEL_REVEAL_EFFECTS = [
  { key: 'none', label: '无', hint: '常规静默揭晓', color: '#8e86a4', theater: false },
  { key: 'cinema-gold', label: '鎏金星陨', hint: '工作台流星光柱 + 鎏金闪卡', color: '#f3c753', theater: true },
  { key: 'cosmos-card', label: '全息立体投影', hint: '极简 Three.js 3D 薄晶牌 + 双纤细金属星环', color: '#9fd6e8', theater: false },
  { key: 'polychrome-card', label: '液态幻彩卡', hint: '碎箔噪点油膜虹彩 3D 闪卡', color: '#e879f9', theater: false },
  { key: 'hearth-flip', label: '秘纹翻牌', hint: '燃烧符文卡背，点击亲手翻开', color: '#fb923c', theater: false },
  { key: 'theater-1999', label: '剧场星仪', hint: 'Three.js 3D 红绒火漆信封抽出烫金棉纸邀请函', color: '#e6c88a', theater: true }
]
export const WHEEL_REVEAL_EFFECT_MAP = Object.fromEntries(WHEEL_REVEAL_EFFECTS.map((e) => [e.key, e]))

/** 专属抽中音效风格（纯 Web Audio 合成） */
export const WHEEL_FX_SOUNDS = [
  { key: 'auto', label: '跟随演出' },
  { key: 'default', label: '常规双音' },
  { key: 'chime-gold', label: '鎏金钟鸣' },
  { key: 'chime-holo', label: '琉璃全息' },
  { key: 'chime-hearth', label: '秘纹重击' },
  { key: 'chime-theater', label: '星仪八音盒' }
]
export const WHEEL_FX_SOUND_MAP = Object.fromEntries(WHEEL_FX_SOUNDS.map((s) => [s.key, s]))

/** 5 套标杆快捷特效预设（一键配置，之后仍可任意自由混搭微调） */
export const WHEEL_FX_PRESETS = [
  {
    key: 'legendary',
    label: '鎏金星陨',
    color: '#f3c753',
    fx: {
      preset: 'legendary',
      idleEffect: 'gold-foil',
      revealEffect: 'cinema-gold',
      glowColor: '#f3c753',
      badge: '传说',
      sound: 'chime-gold'
    }
  },
  {
    key: 'cosmos',
    label: '全息立体投影',
    color: '#7dd3fc',
    fx: {
      preset: 'cosmos',
      idleEffect: 'cosmos-holo',
      revealEffect: 'cosmos-card',
      glowColor: '#7dd3fc',
      badge: '全息',
      sound: 'chime-holo'
    }
  },
  {
    key: 'polychrome',
    label: '液态幻彩',
    color: '#e879f9',
    fx: {
      preset: 'polychrome',
      idleEffect: 'polychrome',
      revealEffect: 'polychrome-card',
      glowColor: '#e879f9',
      badge: '幻彩',
      sound: 'chime-holo'
    }
  },
  {
    key: 'hearth',
    label: '秘纹翻牌',
    color: '#fb923c',
    fx: {
      preset: 'hearth',
      idleEffect: 'arcane-ember',
      revealEffect: 'hearth-flip',
      glowColor: '#fb923c',
      badge: '史诗',
      sound: 'chime-hearth'
    }
  },
  {
    key: 'theater',
    label: '剧场星仪',
    color: '#e6c88a',
    fx: {
      preset: 'theater',
      idleEffect: 'silver-foil',
      revealEffect: 'theater-1999',
      glowColor: '#e6c88a',
      badge: '秘典',
      sound: 'chime-theater'
    }
  }
]
export const WHEEL_FX_PRESET_MAP = Object.fromEntries(WHEEL_FX_PRESETS.map((p) => [p.key, p]))

/** 规范化任意 HEX 色值（支持 #RGB / #RRGGBB / 无 # 前缀），非法时回退 fallback */
export function normalizeHexColor(raw, fallback = WHEEL_PALETTE[0]) {
  const s = String(raw ?? '').trim().replace(/^#/, '')
  if (/^[0-9a-f]{6}$/i.test(s)) return `#${s.toLowerCase()}`
  if (/^[0-9a-f]{3}$/i.test(s)) {
    return `#${s[0]}${s[0]}${s[1]}${s[1]}${s[2]}${s[2]}`.toLowerCase()
  }
  return fallback
}

export function parseHexRgb(hex) {
  const norm = normalizeHexColor(hex, WHEEL_PALETTE[0])
  const num = parseInt(norm.slice(1), 16)
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255
  }
}

/**
 * 基于 WCAG 2.1 sRGB 相对亮度，为任意用户自选扇区底色自动挑选最高对比度文字方案：
 * - 亮色/浅金/淡彩底（L > 0.44）→ 深墨色文字 + 柔和浅晕；
 * - 暗色/中度宝石色底 → 纯白文字 + 深影。
 */
export function pickContrastInk(hex) {
  const { r, g, b } = parseHexRgb(hex)
  const toLin = (v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  }
  const lum = 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b)
  if (lum > 0.44) {
    return {
      ink: '#181326',
      mutedInk: 'rgba(24, 19, 38, 0.86)',
      shadow: 'rgba(255, 255, 255, 0.44)',
      isLight: true,
      lum
    }
  }
  return {
    ink: '#ffffff',
    mutedInk: 'rgba(255, 255, 255, 0.95)',
    shadow: 'rgba(10, 7, 20, 0.72)',
    isLight: false,
    lum
  }
}

/** 清洗并规范化词条特效对象；所有项均为默认关闭状态时返回 null，零冗余存储 */
export function normalizeItemFx(raw) {
  if (!raw || typeof raw !== 'object') return null
  const idleEffect = WHEEL_IDLE_EFFECT_MAP[raw.idleEffect] ? raw.idleEffect : 'none'
  const revealEffect = WHEEL_REVEAL_EFFECT_MAP[raw.revealEffect] ? raw.revealEffect : 'none'
  const sound = WHEEL_FX_SOUND_MAP[raw.sound] ? raw.sound : 'auto'
  const badge = String(raw.badge ?? '').trim().slice(0, 10)
  const rawGlow = String(raw.glowColor ?? '').trim()
  const glowColor = rawGlow ? normalizeHexColor(rawGlow, '') : ''
  const preset = WHEEL_FX_PRESET_MAP[raw.preset] ? raw.preset : ''

  const hasAny =
    idleEffect !== 'none' ||
    revealEffect !== 'none' ||
    Boolean(badge) ||
    Boolean(glowColor) ||
    (sound !== 'auto' && sound !== 'default')

  if (!hasAny) return null
  return {
    preset,
    idleEffect,
    revealEffect,
    glowColor,
    badge,
    sound
  }
}

export function itemHasIdleFx(item) {
  return Boolean(item?.fx && item.fx.idleEffect && item.fx.idleEffect !== 'none')
}

export function itemHasRevealFx(item) {
  return Boolean(item?.fx && item.fx.revealEffect && item.fx.revealEffect !== 'none')
}

export function itemHasFx(item) {
  return Boolean(normalizeItemFx(item?.fx))
}

/** 解析词条的特效光色：优先自定义光色 → 揭晓/盘面招牌光色 → 词条自身底色 */
export function resolveItemGlowColor(item) {
  const fx = item?.fx
  if (fx?.glowColor) return normalizeHexColor(fx.glowColor, '#f3c753')
  if (fx?.revealEffect && fx.revealEffect !== 'none' && WHEEL_REVEAL_EFFECT_MAP[fx.revealEffect]) {
    return WHEEL_REVEAL_EFFECT_MAP[fx.revealEffect].color
  }
  if (fx?.idleEffect && fx.idleEffect !== 'none' && WHEEL_IDLE_EFFECT_MAP[fx.idleEffect]) {
    return WHEEL_IDLE_EFFECT_MAP[fx.idleEffect].color
  }
  return normalizeHexColor(item?.color, '#bad6c6')
}

/** 解析词条落定/翻卡时应播放的 Web Audio 音效风格 */
export function resolveItemFxSound(fx) {
  if (!fx) return 'default'
  if (fx.sound && fx.sound !== 'auto' && WHEEL_FX_SOUND_MAP[fx.sound]) return fx.sound
  switch (fx.revealEffect) {
    case 'cinema-gold':
      return 'chime-gold'
    case 'cosmos-card':
    case 'polychrome-card':
      return 'chime-holo'
    case 'hearth-flip':
      return 'chime-hearth'
    case 'theater-1999':
      return 'chime-theater'
    default:
      return 'default'
  }
}

/** 为整盘词条批量套用配色方案：'jewel'（默认 8 色宝石釉彩）| 'rainbow'（18 色顺滑渐变）| 'vivid'（随机鲜明配色） */
export function recolorWheelItems(items, scheme = 'jewel') {
  const list = Array.isArray(items) ? items : []
  const vividPool = WHEEL_COLOR_SWATCHES.filter((s) => s.hex !== '#242034').map((s) => s.hex)
  const rainbowOrder = [
    '#c9465a', '#d97c3a', '#e4b84b', '#497d56', '#35a77c',
    '#377d73', '#2fa8bd', '#38768c', '#3f6b9a', '#467ee6',
    '#5e5196', '#745398', '#8f5ce6', '#8b4f73', '#d8769f'
  ]
  if (scheme === 'rainbow') {
    const n = Math.max(1, list.length)
    return list.map((it, idx) => {
      const pos = Math.round((idx / Math.max(1, n - 1)) * (rainbowOrder.length - 1))
      return { ...it, color: rainbowOrder[n === 1 ? 0 : pos] }
    })
  }
  if (scheme === 'vivid') {
    const start = Math.floor(Math.random() * vividPool.length)
    return list.map((it, idx) => ({
      ...it,
      color: vividPool[(start + idx * 3) % vividPool.length]
    }))
  }
  return list.map((it, idx) => ({
    ...it,
    color: WHEEL_PALETTE[idx % WHEEL_PALETTE.length]
  }))
}

function makeId(prefix = 'cw') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

export function normalizeAngle(rad) {
  const m = rad % TWO_PI
  return m < 0 ? m + TWO_PI : m
}

export function clampWeight(w) {
  const n = Number(w)
  if (!Number.isFinite(n)) return 1
  return Math.max(1, Math.min(20, Math.round(n)))
}

export function normalizeTargetSlot(slot) {
  return WHEEL_TARGET_SLOT_MAP[slot] ? slot : 'fields'
}

export function normalizeWheelItem(raw, index = 0) {
  if (typeof raw === 'string') {
    const text = raw.trim()
    if (!text) return null
    return {
      id: makeId('it'),
      text,
      weight: 1,
      color: WHEEL_PALETTE[index % WHEEL_PALETTE.length],
      disabled: false
    }
  }
  if (!raw || typeof raw !== 'object') return null
  const text = String(raw.text ?? '').trim()
  if (!text) return null
  const item = {
    id: String(raw.id || makeId('it')),
    text,
    weight: clampWeight(raw.weight ?? 1),
    color: normalizeHexColor(raw.color, WHEEL_PALETTE[index % WHEEL_PALETTE.length]),
    disabled: Boolean(raw.disabled)
  }
  const fx = normalizeItemFx(raw.fx)
  if (fx) item.fx = fx
  return item
}

export function normalizeWheel(raw, fallbackIndex = 0) {
  if (!raw || typeof raw !== 'object') return null
  const name = String(raw.name || '').trim() || `自定义轮盘 ${fallbackIndex + 1}`
  const scope = raw.scope === 'work' ? 'work' : 'global'
  const workId = scope === 'work' && raw.workId ? String(raw.workId) : null
  const targetSlot = normalizeTargetSlot(raw.targetSlot)
  const fieldKey = String(raw.fieldKey ?? '').trim()
  const rawItems = Array.isArray(raw.items) ? raw.items : []
  const items = rawItems.map((it, idx) => normalizeWheelItem(it, idx)).filter(Boolean)
  const wheel = {
    id: String(raw.id || makeId('wh')),
    name,
    scope: workId ? 'work' : 'global',
    workId,
    targetSlot,
    fieldKey,
    items
  }
  if (raw.builtinKey) wheel.builtinKey = String(raw.builtinKey)
  return wheel
}

export function targetSlotLabel(wheel) {
  const slot = normalizeTargetSlot(wheel?.targetSlot)
  if (slot === 'fields') {
    const key = String(wheel?.fieldKey || '').trim() || String(wheel?.name || '').trim() || '设定'
    return `字段 · ${key}`
  }
  return WHEEL_TARGET_SLOT_MAP[slot]?.label || '自定义字段'
}

/** 6 套开箱即用的中文角色创作预设轮盘 */
export function createBuiltinWheels() {
  const specs = [
    {
      builtinKey: 'personality',
      name: '性格特质',
      targetSlot: 'tags',
      fieldKey: '',
      texts: [
        '嘴硬心软',
        '表面温和实则偏执',
        '极度实用主义',
        '病态礼貌与疏离',
        '傲慢的完美主义者',
        '乐天派逃避现实',
        '过度共情却不善表达',
        '冷静毒舌的观察者',
        '习惯替他人兜底',
        '嗜好冒险的赌徒心态',
        '口是心非的理想主义',
        '克制到近乎冷酷'
      ]
    },
    {
      builtinKey: 'ability',
      name: '特殊能力',
      targetSlot: 'fields',
      fieldKey: '特殊能力',
      texts: [
        '可回溯三秒内的记忆与动作',
        '能听见旧物残留的情绪回声',
        '以自身痛觉换取绝对冷静',
        '借用他人影子完成短距位移',
        '一眼看穿谎言却无法主动拆穿',
        '在雨夜中感知百步内所有心跳',
        '写下的誓言具有微弱现实约束力',
        '能短暂窃取接触者的肌肉记忆',
        '与镜中倒影交换十息视角',
        '将遗忘的往事凝成一次性器物',
        '在濒危时进入时间流速减半状态',
        '无声抹去自己曾到访的痕迹'
      ]
    },
    {
      builtinKey: 'appearance',
      name: '外貌锚点',
      targetSlot: 'fields',
      fieldKey: '外貌特征',
      texts: [
        '左眼下方一道细长旧疤',
        '总戴着一只不合时宜的单边手套',
        '墨发中藏着一缕失色银白',
        '袖口常年沾着淡墨或药草气息',
        '虹膜在强光下呈现微弱异色',
        '指节修长却布满旧茧与细纹',
        '颈侧佩一枚磨损严重的旧怀表',
        '习惯披着偏大一号的旧风衣',
        '笑时眼尾有极浅的泪痣',
        '站姿笔挺却总微微偏头听人说话'
      ]
    },
    {
      builtinKey: 'secret',
      name: '执念与秘密',
      targetSlot: 'biography',
      fieldKey: '',
      texts: [
        '曾替挚友顶罪，却被对方彻底遗忘',
        '一直在寻找一座地图上并不存在的故乡',
        '秘密保存着宿敌生前托付的一件遗物',
        '其实在多年前那场事故里早已“死过一次”',
        '每隔七日都会丢失一段最微小的日常记忆',
        '所效忠的组织正是当年覆灭其家族的元凶',
        '暗中资助着某个素未谋面的关键证人',
        '背负着一份不能向任何人复述的遗嘱',
        '害怕再度失去，因而从不真正记住他人姓名',
        '坚信自己只是某个更庞大剧本里的替身'
      ]
    },
    {
      builtinKey: 'quirk',
      name: '行为怪癖',
      targetSlot: 'fields',
      fieldKey: '习惯怪癖',
      texts: [
        '紧张时会反复擦拭眼镜或随身器物',
        '进屋绝不背对门口或窗户坐下',
        '喜欢收集毫无用处的旧车票与纸签',
        '说真话时反而像在漫不经心地开玩笑',
        '情绪波动越大，语速反而越慢越轻',
        '睡前必须把随身物件按长度排齐',
        '习惯用食物味道而不是长相来记住人',
        '遇到沉默就会不自觉地轻敲指节打拍',
        '对极端甜食毫无抵抗力却羞于承认',
        '思考难题时习惯低声自问自答'
      ]
    },
    {
      builtinKey: 'role',
      name: '身份与立场',
      targetSlot: 'role',
      fieldKey: '',
      texts: [
        '主角',
        '反派',
        '导师',
        '盟友',
        '双面间谍',
        '落魄贵族',
        '局外观察者',
        '背誓者',
        '赏金猎手',
        '守密人'
      ]
    }
  ]

  return specs.map((spec, sIdx) => ({
    id: `builtin_${spec.builtinKey}`,
    builtinKey: spec.builtinKey,
    name: spec.name,
    scope: 'global',
    workId: null,
    targetSlot: spec.targetSlot,
    fieldKey: spec.fieldKey,
    items: spec.texts.map((text, i) => ({
      id: `builtin_${spec.builtinKey}_${i + 1}`,
      text,
      weight: 1,
      color: WHEEL_PALETTE[(i + sIdx) % WHEEL_PALETTE.length],
      disabled: false
    }))
  }))
}

export function createBlankWheel({ name = '新轮盘', scope = 'global', workId = null, targetSlot = 'fields', fieldKey = '' } = {}) {
  return normalizeWheel({
    id: makeId('wh'),
    name,
    scope,
    workId,
    targetSlot,
    fieldKey,
    items: [
      { text: '特质一', weight: 1 },
      { text: '特质二', weight: 1 },
      { text: '特质三', weight: 1 },
      { text: '特质四', weight: 1 }
    ]
  })
}

export function duplicateWheel(wheel, targetWorkId = null) {
  const cloned = normalizeWheel({
    ...wheel,
    id: makeId('wh'),
    builtinKey: undefined,
    name: `${wheel.name || '轮盘'}（副本）`,
    workId: wheel.scope === 'work' ? (targetWorkId || wheel.workId) : null,
    items: (wheel.items || []).map((it) => ({
      ...it,
      id: makeId('it'),
      ...(it.fx ? { fx: { ...it.fx } } : {})
    }))
  })
  return cloned
}

/** 过滤当前作品可见的轮盘（全局 + 绑定到当前作品） */
export function visibleWheelsForWork(wheels, workId, filterScope = 'all') {
  const list = Array.isArray(wheels) ? wheels : []
  return list.filter((w) => {
    const isGlobal = w.scope !== 'work' || !w.workId
    const isCurrentWork = w.scope === 'work' && workId && w.workId === workId
    if (!isGlobal && !isCurrentWork) return false
    if (filterScope === 'global') return isGlobal
    if (filterScope === 'work') return isCurrentWork
    return true
  })
}

/**
 * 计算转盘扇区几何：
 * - excludeDisabled 为 true 时过滤掉 disabled 项（不放回模式）
 * - 每个扇区弧度严格与权重成正比，总和为 2π
 */
export function computeWheelSlices(items, { excludeDisabled = false } = {}) {
  const active = (Array.isArray(items) ? items : []).filter((it) => it && String(it.text || '').trim() && (!excludeDisabled || !it.disabled))
  if (!active.length) return []
  const totalWeight = active.reduce((sum, it) => sum + clampWeight(it.weight), 0)
  let cursor = 0
  return active.map((item, idx) => {
    const weight = clampWeight(item.weight)
    const span = (weight / totalWeight) * TWO_PI
    const startAngle = cursor
    const endAngle = idx === active.length - 1 ? TWO_PI : cursor + span
    cursor = endAngle
    return {
      index: idx,
      item,
      weight,
      startAngle,
      endAngle,
      midAngle: (startAngle + endAngle) / 2,
      span,
      color: item.color || WHEEL_PALETTE[idx % WHEEL_PALETTE.length]
    }
  })
}

/**
 * 给定当前转盘顺时针旋转角 rotation，返回 12 点钟指针（-π/2）所命中的扇区。
 */
export function sliceAtRotation(slices, rotation) {
  if (!Array.isArray(slices) || !slices.length) return null
  const local = normalizeAngle(POINTER_ANGLE - rotation)
  for (let i = 0; i < slices.length; i++) {
    const s = slices[i]
    if (local >= s.startAngle && local < s.endAngle) return s
  }
  return slices[slices.length - 1]
}

/**
 * 按权重随机抽取一个扇区，并计算精确停止角 targetRotation：
 * - 确保顺时针额外旋转 extraTurns 圈后，12 点钟指针精确落在所选扇区内部（避开边界 14% 缓冲区）
 */
export function pickWeightedSlice(slices, currentRotation = 0, { rng = Math.random, minTurns = 5, maxTurns = 7 } = {}) {
  if (!Array.isArray(slices) || !slices.length) return null
  const totalWeight = slices.reduce((sum, s) => sum + s.weight, 0)
  let r = rng() * totalWeight
  let picked = slices[slices.length - 1]
  for (const s of slices) {
    r -= s.weight
    if (r <= 0) {
      picked = s
      break
    }
  }
  const margin = Math.min(picked.span * 0.14, 0.08)
  const usable = Math.max(0, picked.span - margin * 2)
  const landLocal = picked.startAngle + margin + rng() * usable
  const desiredMod = normalizeAngle(POINTER_ANGLE - landLocal)
  const currentMod = normalizeAngle(currentRotation)
  const deltaMod = normalizeAngle(desiredMod - currentMod)
  const turns = minTurns + Math.floor(rng() * Math.max(1, maxTurns - minTurns + 1))
  const targetRotation = currentRotation + turns * TWO_PI + deltaMod
  return {
    slice: picked,
    item: picked.item,
    targetRotation
  }
}

/**
 * 将一次抽中结果写入目标角色，返回可直接交给 work.updateCharacter 的 patch 与可逆 undoPatch。
 */
export function applyDrawToCharacter(character, draw) {
  if (!character || !draw || !String(draw.text || '').trim()) {
    return { changed: false, patch: {}, undoPatch: {}, targetLabel: '', alreadyExists: false }
  }
  const text = String(draw.text).trim()
  const slot = normalizeTargetSlot(draw.targetSlot)
  const wheelName = String(draw.wheelName || '').trim() || '设定'
  const fieldKey = String(draw.fieldKey || '').trim() || wheelName

  if (slot === 'tags') {
    const before = [...(character.tags || [])]
    const after = uniqTags([...before, text])
    if (after.length === before.length) {
      return { changed: false, patch: {}, undoPatch: {}, targetLabel: '人物标签', alreadyExists: true }
    }
    return {
      changed: true,
      patch: { tags: after },
      undoPatch: { tags: before },
      targetLabel: '人物标签',
      alreadyExists: false
    }
  }

  if (slot === 'role') {
    const beforeRole = String(character.role || '')
    const beforeList = rolesOf(character)
    if (beforeList.includes(text)) {
      return { changed: false, patch: {}, undoPatch: {}, targetLabel: '角色定位', alreadyExists: true }
    }
    const afterRole = uniqTags([...beforeList, text]).slice(0, 12).join('/')
    return {
      changed: true,
      patch: { role: afterRole },
      undoPatch: { role: beforeRole },
      targetLabel: '角色定位',
      alreadyExists: false
    }
  }

  if (slot === 'biography') {
    const beforeContent = String(character.content || '')
    const line = `【${wheelName}】${text}`
    if (beforeContent.includes(line)) {
      return { changed: false, patch: {}, undoPatch: {}, targetLabel: '人物小传', alreadyExists: true }
    }
    const trimmed = beforeContent.replace(/\s+$/, '')
    const afterContent = trimmed ? `${trimmed}\n\n${line}` : line
    return {
      changed: true,
      patch: { content: afterContent },
      undoPatch: { content: beforeContent },
      targetLabel: '人物小传',
      alreadyExists: false
    }
  }

  // 默认：自定义字段 fields
  const beforeFields = { ...(character.fields || {}) }
  const prevVal = String(beforeFields[fieldKey] || '').trim()
  const parts = prevVal ? prevVal.split(/\s*\/\s*/).map((s) => s.trim()).filter(Boolean) : []
  if (parts.includes(text)) {
    return { changed: false, patch: {}, undoPatch: {}, targetLabel: `字段「${fieldKey}」`, alreadyExists: true }
  }
  const afterVal = prevVal ? `${prevVal} / ${text}` : text
  const afterFields = { ...beforeFields, [fieldKey]: afterVal }
  return {
    changed: true,
    patch: { fields: afterFields },
    undoPatch: { fields: beforeFields },
    targetLabel: `字段「${fieldKey}」`,
    alreadyExists: false
  }
}

/**
 * 适配 CharDossier 编辑态本地 draft 草稿（biographies[0].content 作为主小传）的写入与撤销补丁计算。
 */
export function applyDrawToCharacterDraft(draft, draw) {
  if (!draft || typeof draft !== 'object') {
    return { changed: false, patch: {}, undoPatch: {}, targetLabel: '', alreadyExists: false }
  }
  const primaryBio = Array.isArray(draft.biographies) && draft.biographies.length
    ? String(draft.biographies[0]?.content ?? '')
    : String(draft.content ?? '')
  return applyDrawToCharacter(
    {
      role: draft.role || '',
      tags: Array.isArray(draft.tags) ? draft.tags : [],
      fields: draft.fields && typeof draft.fields === 'object' ? draft.fields : {},
      content: primaryBio
    },
    draw
  )
}

/**
 * 将 applyDrawToCharacterDraft 产出的 patch / undoPatch 应用到 CharDossier 的 draft 草稿对象。
 */
export function applyCharacterDraftPatch(draft, patch) {
  if (!draft || !patch || typeof patch !== 'object') return false
  let touched = false
  if (patch.tags !== undefined) {
    draft.tags = [...(patch.tags || [])]
    touched = true
  }
  if (patch.role !== undefined) {
    draft.role = String(patch.role || '')
    touched = true
  }
  if (patch.fields !== undefined) {
    draft.fields = { ...(patch.fields || {}) }
    touched = true
  }
  if (patch.content !== undefined) {
    if (Array.isArray(draft.biographies) && draft.biographies.length) {
      draft.biographies[0].content = String(patch.content ?? '')
    } else {
      draft.biographies = [{ id: 'primary', title: '人物小传', content: String(patch.content ?? '') }]
    }
    touched = true
  }
  return touched
}

/**
 * 模式③：将逐盘抽选收集的要素列表本地拼装为一张完整角色草稿（离线立即可用）。
 * draws: Array<{ wheelId, wheelName, text, targetSlot, fieldKey }>
 */
export function assembleCharacterFromDraws(draws, { fallbackName = '未命名新角色' } = {}) {
  const valid = (Array.isArray(draws) ? draws : []).filter((d) => d && String(d.text || '').trim())
  const roles = []
  const tags = []
  const fields = {}
  const bioSections = []

  for (const d of valid) {
    const text = String(d.text).trim()
    const slot = normalizeTargetSlot(d.targetSlot)
    const wheelName = String(d.wheelName || '').trim() || '设定'
    const fieldKey = String(d.fieldKey || '').trim() || wheelName

    if (slot === 'role') {
      roles.push(...splitTagString(text))
    } else if (slot === 'tags') {
      tags.push(text)
    } else if (slot === 'biography') {
      bioSections.push(`【${wheelName}】${text}`)
    } else {
      const prev = String(fields[fieldKey] || '').trim()
      if (!prev) fields[fieldKey] = text
      else if (!prev.split(/\s*\/\s*/).includes(text)) fields[fieldKey] = `${prev} / ${text}`
    }
  }

  const finalRoles = uniqTags(roles)
  const finalTags = uniqTags(tags)

  // 若未抽到小传段，则基于已抽要素生成一个清晰可读的小传骨架，方便作者继续扩写
  let content = bioSections.join('\n\n')
  if (!content && valid.length) {
    const lines = valid.map((d) => `· ${d.wheelName || '要素'}：${String(d.text).trim()}`)
    content = `由角色随机轮盘生成的初始设定骨架：\n${lines.join('\n')}`
  }

  return {
    name: String(fallbackName || '').trim() || '未命名新角色',
    aliases: '',
    role: finalRoles.length ? finalRoles.slice(0, 12).join('/') : '配角',
    tags: finalTags,
    fields,
    content
  }
}

/**
 * 批量多行文本解析为词条列表：
 * - 每行一条，自动忽略空行；
 * - 支持行尾权重语法：`词条文案 *3` 或 `词条文案 x3`（兼容中文乘号 ×）。
 */
export function parseBulkItems(rawText, existingItems = []) {
  const byText = new Map()
  for (const it of existingItems || []) {
    if (it && it.text && !byText.has(it.text)) byText.set(it.text, it)
  }
  const lines = String(rawText || '').split(/\r?\n/)
  const out = []
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim()
    if (!raw) continue
    let text = raw
    let weight = 1
    const m = raw.match(/^(.*?)\s*[*x×]\s*(\d+)\s*$/i)
    if (m && m[1].trim()) {
      text = m[1].trim()
      weight = clampWeight(m[2])
    }
    const prev = byText.get(text)
    const nextItem = {
      id: prev?.id || makeId('it'),
      text,
      weight,
      color: prev?.color ? normalizeHexColor(prev.color, WHEEL_PALETTE[out.length % WHEEL_PALETTE.length]) : WHEEL_PALETTE[out.length % WHEEL_PALETTE.length],
      disabled: prev ? Boolean(prev.disabled) : false
    }
    const prevFx = normalizeItemFx(prev?.fx)
    if (prevFx) nextItem.fx = prevFx
    out.push(nextItem)
  }
  return out
}

export function formatBulkItems(items) {
  return (Array.isArray(items) ? items : [])
    .filter((it) => it && String(it.text || '').trim())
    .map((it) => (clampWeight(it.weight) > 1 ? `${it.text} *${clampWeight(it.weight)}` : it.text))
    .join('\n')
}

/** JSON 导出（单盘或多盘统一数组结构） */
export function serializeWheelsExport(wheels) {
  const list = (Array.isArray(wheels) ? wheels : [wheels]).map((w, idx) => normalizeWheel(w, idx)).filter(Boolean)
  return JSON.stringify(
    {
      schema: 'reverie-fiction.char-wheels',
      version: 1,
      exportedAt: new Date().toISOString(),
      wheels: list
    },
    null,
    2
  )
}

/** JSON 导入解析与清洗：兼容单对象、数组或标准包装格式 */
export function parseWheelsImport(jsonText, { defaultWorkId = null } = {}) {
  let parsed
  try {
    parsed = JSON.parse(String(jsonText || ''))
  } catch {
    throw new Error('JSON 格式无效，请检查文件内容')
  }
  let rawList = []
  if (Array.isArray(parsed)) rawList = parsed
  else if (parsed && Array.isArray(parsed.wheels)) rawList = parsed.wheels
  else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.items)) rawList = [parsed]
  else throw new Error('未在 JSON 中找到有效的轮盘列表')

  const imported = rawList
    .map((raw, idx) => {
      const w = normalizeWheel(
        {
          ...raw,
          id: makeId('wh'),
          builtinKey: undefined,
          workId: raw?.scope === 'work' ? (defaultWorkId || raw.workId || null) : null
        },
        idx
      )
      if (!w || !w.items.length) return null
      w.items = w.items.map((it) => ({ ...it, id: makeId('it'), disabled: false }))
      return w
    })
    .filter(Boolean)

  if (!imported.length) throw new Error('导入的轮盘中没有可用词条')
  return imported
}
