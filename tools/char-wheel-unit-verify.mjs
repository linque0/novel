/**
 * 角色随机轮盘纯逻辑自动化单元测试（Node 直接运行，零桌面进程依赖）：
 * 验证预设完整性、加权扇区几何与 12 点钟指针零误差映射、不放回排除、
 * 四种角色落位注入与可逆撤销、逐盘拼装成卡、批量文本解析及 JSON 导入导出往返。
 */
import assert from 'node:assert/strict'
import {
  DEFAULT_DRAWER_WIDTH,
  DRAWER_MAX_WIDTH,
  DRAWER_MIN_WIDTH,
  TWO_PI,
  WHEEL_COLOR_SWATCHES,
  WHEEL_FX_PRESETS,
  WHEEL_SIZE_MAX_DRAWER,
  WHEEL_SIZE_MAX_MODAL,
  WHEEL_SIZE_MIN_DRAWER,
  WHEEL_SIZE_MIN_MODAL,
  applyCharacterDraftPatch,
  applyDrawToCharacter,
  applyDrawToCharacterDraft,
  assembleCharacterFromDraws,
  clampDrawerWidth,
  clampWheelSize,
  computeWheelSlices,
  createBuiltinWheels,
  formatBulkItems,
  itemHasFx,
  itemHasRevealFx,
  normalizeHexColor,
  normalizeItemFx,
  normalizeWheelPrefs,
  parseBulkItems,
  parseWheelsImport,
  pickContrastInk,
  pickWeightedSlice,
  recolorWheelItems,
  resolveItemFxSound,
  resolveItemGlowColor,
  serializeWheelsExport,
  sliceAtRotation,
  targetSlotLabel,
  visibleWheelsForWork
} from '../src/services/character-wheel-model.js'

let passed = 0
function test(name, fn) {
  fn()
  passed++
  console.log(`  ✓ ${name}`)
}

console.log('Running character-wheel-model unit tests...')

test('1. 6 套内置预设完整且落位配置合法', () => {
  const builtins = createBuiltinWheels()
  assert.equal(builtins.length, 6)
  const slots = new Set(builtins.map((w) => w.targetSlot))
  assert.ok(slots.has('tags'))
  assert.ok(slots.has('fields'))
  assert.ok(slots.has('biography'))
  assert.ok(slots.has('role'))
  for (const w of builtins) {
    assert.ok(w.id && w.name && w.items.length >= 10, `preset ${w.name} should have >=10 items`)
    assert.ok(targetSlotLabel(w).length > 0)
  }
})

test('2. 加权扇区弧度总和严格等于 2π，且不放回模式正确排除 disabled 项', () => {
  const items = [
    { id: 'a', text: '甲', weight: 1, disabled: false },
    { id: 'b', text: '乙', weight: 3, disabled: false },
    { id: 'c', text: '丙', weight: 6, disabled: true }
  ]
  const all = computeWheelSlices(items, { excludeDisabled: false })
  assert.equal(all.length, 3)
  assert.ok(Math.abs(all[2].endAngle - TWO_PI) < 1e-10)
  assert.ok(Math.abs(all[1].span / all[0].span - 3) < 1e-10)

  const filtered = computeWheelSlices(items, { excludeDisabled: true })
  assert.equal(filtered.length, 2)
  assert.deepEqual(filtered.map((s) => s.item.id), ['a', 'b'])
  assert.ok(Math.abs(filtered[1].endAngle - TWO_PI) < 1e-10)
})

test('3. 500 次随机抽取：12 点钟指针反查结果与目标扇区 100% 一致', () => {
  const items = [
    { id: 'w1', text: '极低权重', weight: 1 },
    { id: 'w2', text: '中权重', weight: 4 },
    { id: 'w3', text: '高权重', weight: 10 },
    { id: 'w4', text: '普通项A', weight: 2 },
    { id: 'w5', text: '普通项B', weight: 3 }
  ]
  const slices = computeWheelSlices(items)
  let rot = 0.37
  let seed = 42
  const seededRng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  const hits = { w1: 0, w3: 0 }
  for (let i = 0; i < 500; i++) {
    const picked = pickWeightedSlice(slices, rot, { rng: seededRng })
    assert.ok(picked && picked.targetRotation > rot)
    const landed = sliceAtRotation(slices, picked.targetRotation)
    assert.equal(landed.item.id, picked.item.id, `iteration ${i} landed mismatch`)
    if (picked.item.id === 'w1') hits.w1++
    if (picked.item.id === 'w3') hits.w3++
    rot = picked.targetRotation
  }
  assert.ok(hits.w3 > hits.w1 * 4, `weighted pick should favor weight=10 (${hits.w3}) over weight=1 (${hits.w1})`)
})

test('4. 四种落位（tags / fields / biography / role）一键注入、防重与精确撤销', () => {
  const baseChar = {
    id: 'c1',
    name: '沈砚',
    role: '配角',
    tags: ['冷静'],
    fields: { 特殊能力: '听见回声' },
    content: '他曾住在北岸旧钟楼。'
  }

  // tags
  const rTag = applyDrawToCharacter(baseChar, { wheelName: '性格特质', text: '嘴硬心软', targetSlot: 'tags' })
  assert.equal(rTag.changed, true)
  assert.deepEqual(rTag.patch.tags, ['冷静', '嘴硬心软'])
  assert.deepEqual(rTag.undoPatch.tags, ['冷静'])
  const rTagDup = applyDrawToCharacter({ ...baseChar, ...rTag.patch }, { wheelName: '性格特质', text: '嘴硬心软', targetSlot: 'tags' })
  assert.equal(rTagDup.changed, false)
  assert.equal(rTagDup.alreadyExists, true)

  // fields (append with ' / ' and custom key)
  const rField = applyDrawToCharacter(baseChar, { wheelName: '特殊能力', text: '回溯三秒', targetSlot: 'fields', fieldKey: '特殊能力' })
  assert.equal(rField.changed, true)
  assert.equal(rField.patch.fields['特殊能力'], '听见回声 / 回溯三秒')
  assert.equal(rField.undoPatch.fields['特殊能力'], '听见回声')

  // biography
  const rBio = applyDrawToCharacter(baseChar, { wheelName: '执念与秘密', text: '替挚友顶罪', targetSlot: 'biography' })
  assert.equal(rBio.changed, true)
  assert.ok(rBio.patch.content.includes('他曾住在北岸旧钟楼。'))
  assert.ok(rBio.patch.content.includes('【执念与秘密】替挚友顶罪'))
  assert.equal(rBio.undoPatch.content, baseChar.content)

  // role
  const rRole = applyDrawToCharacter(baseChar, { wheelName: '身份与立场', text: '导师', targetSlot: 'role' })
  assert.equal(rRole.changed, true)
  assert.equal(rRole.patch.role, '配角/导师')
  assert.equal(rRole.undoPatch.role, '配角')
})

test('5. 模式③ 逐盘抽选要素本地拼装角色卡', () => {
  const draws = [
    { wheelName: '性格特质', text: '嘴硬心软', targetSlot: 'tags' },
    { wheelName: '性格特质2', text: '病态礼貌', targetSlot: 'tags' },
    { wheelName: '特殊能力', text: '借用影子位移', targetSlot: 'fields', fieldKey: '特殊能力' },
    { wheelName: '执念与秘密', text: '寻找不存在的故乡', targetSlot: 'biography' },
    { wheelName: '身份与立场', text: '守密人', targetSlot: 'role' }
  ]
  const draft = assembleCharacterFromDraws(draws, { fallbackName: '临渊' })
  assert.equal(draft.name, '临渊')
  assert.equal(draft.role, '守密人')
  assert.deepEqual(draft.tags, ['嘴硬心软', '病态礼貌'])
  assert.equal(draft.fields['特殊能力'], '借用影子位移')
  assert.ok(draft.content.includes('【执念与秘密】寻找不存在的故乡'))
})

test('6. 全局与单书作用域过滤正确', () => {
  const list = [
    { id: 'g1', name: '全局盘', scope: 'global', workId: null },
    { id: 'w1', name: 'A书专属', scope: 'work', workId: 'work-A' },
    { id: 'w2', name: 'B书专属', scope: 'work', workId: 'work-B' }
  ]
  assert.deepEqual(visibleWheelsForWork(list, 'work-A', 'all').map((w) => w.id), ['g1', 'w1'])
  assert.deepEqual(visibleWheelsForWork(list, 'work-A', 'work').map((w) => w.id), ['w1'])
  assert.deepEqual(visibleWheelsForWork(list, 'work-B', 'all').map((w) => w.id), ['g1', 'w2'])
})

test('7. 批量多行词条解析（含 *权重 语法）与 JSON 导入导出往返', () => {
  const parsed = parseBulkItems('嘴硬心软\n极度理智 *4\n神秘怪癖 ×2\n\n  ')
  assert.equal(parsed.length, 3)
  assert.equal(parsed[0].weight, 1)
  assert.equal(parsed[1].text, '极度理智')
  assert.equal(parsed[1].weight, 4)
  assert.equal(parsed[2].text, '神秘怪癖')
  assert.equal(parsed[2].weight, 2)
  assert.equal(formatBulkItems(parsed), '嘴硬心软\n极度理智 *4\n神秘怪癖 *2')

  const builtins = createBuiltinWheels().slice(0, 2)
  const json = serializeWheelsExport(builtins)
  const imported = parseWheelsImport(json, { defaultWorkId: 'work-X' })
  assert.equal(imported.length, 2)
  assert.equal(imported[0].name, builtins[0].name)
  assert.equal(imported[0].items.length, builtins[0].items.length)
  assert.notEqual(imported[0].id, builtins[0].id)
})

test('8. 卷宗编辑态本地草稿（draft）四种落位注入与精确回滚', () => {
  const draft = {
    name: '沈砚',
    role: '配角',
    tags: ['冷静'],
    fields: { 特殊能力: '听见回声' },
    biographies: [{ id: 'primary', title: '人物小传', content: '原初小传正文。' }]
  }

  const rTag = applyDrawToCharacterDraft(draft, { wheelName: '性格特质', text: '毒舌', targetSlot: 'tags' })
  assert.equal(rTag.changed, true)
  applyCharacterDraftPatch(draft, rTag.patch)
  assert.deepEqual(draft.tags, ['冷静', '毒舌'])
  applyCharacterDraftPatch(draft, rTag.undoPatch)
  assert.deepEqual(draft.tags, ['冷静'])

  const rBio = applyDrawToCharacterDraft(draft, { wheelName: '执念与秘密', text: '寻找旧钟楼', targetSlot: 'biography' })
  assert.equal(rBio.changed, true)
  applyCharacterDraftPatch(draft, rBio.patch)
  assert.ok(draft.biographies[0].content.includes('【执念与秘密】寻找旧钟楼'))
  applyCharacterDraftPatch(draft, rBio.undoPatch)
  assert.equal(draft.biographies[0].content, '原初小传正文。')

  const rField = applyDrawToCharacterDraft(draft, { wheelName: '外貌锚点', text: '左眼旧疤', targetSlot: 'fields', fieldKey: '外貌特征' })
  assert.equal(rField.changed, true)
  applyCharacterDraftPatch(draft, rField.patch)
  assert.equal(draft.fields['外貌特征'], '左眼旧疤')
  applyCharacterDraftPatch(draft, rField.undoPatch)
  assert.equal(draft.fields['外貌特征'], undefined)
})

test('9. 抽屉形态与宽度偏好归一化及边界夹紧', () => {
  const def = normalizeWheelPrefs(null)
  assert.equal(def.presentation, 'drawer')
  assert.equal(def.drawerWidth, DEFAULT_DRAWER_WIDTH)

  const modalPref = normalizeWheelPrefs({ presentation: 'modal', drawerWidth: 999 })
  assert.equal(modalPref.presentation, 'modal')
  assert.equal(modalPref.drawerWidth, DRAWER_MAX_WIDTH)

  assert.equal(clampDrawerWidth(120), DRAWER_MIN_WIDTH)
  assert.equal(clampDrawerWidth(500), 500)
})

test('10. 轮盘自定义盘径夹紧与默认值归一化', () => {
  const def = normalizeWheelPrefs(null)
  assert.equal(def.drawerWheelSize, null)
  assert.equal(def.modalWheelSize, null)

  assert.equal(clampWheelSize(100, 'drawer'), WHEEL_SIZE_MIN_DRAWER)
  assert.equal(clampWheelSize(900, 'drawer'), WHEEL_SIZE_MAX_DRAWER)
  assert.equal(clampWheelSize(100, 'modal'), WHEEL_SIZE_MIN_MODAL)
  assert.equal(clampWheelSize(900, 'modal'), WHEEL_SIZE_MAX_MODAL)
  assert.equal(clampWheelSize(360, 'drawer'), 360)
  assert.equal(clampWheelSize(null, 'modal'), null)
})

test('11. 18 色色板、HEX 规范化与 WCAG 亮暗文字自动适配', () => {
  assert.equal(WHEEL_COLOR_SWATCHES.length, 18)
  assert.equal(normalizeHexColor('#ABC'), '#aabbcc')
  assert.equal(normalizeHexColor('FFE066'), '#ffe066')
  assert.equal(normalizeHexColor('invalid', '#5e5196'), '#5e5196')

  // 极亮金黄/象牙白应自动切换深墨色字；深紫/玄曜应保持纯白字
  const brightGold = pickContrastInk('#ffe066')
  assert.equal(brightGold.isLight, true)
  assert.equal(brightGold.ink, '#181326')

  const deepViolet = pickContrastInk('#5e5196')
  assert.equal(deepViolet.isLight, false)
  assert.equal(deepViolet.ink, '#ffffff')

  const recolored = recolorWheelItems([{ id: '1', text: 'a' }, { id: '2', text: 'b' }], 'rainbow')
  assert.equal(recolored.length, 2)
  assert.ok(recolored[0].color.startsWith('#') && recolored[1].color.startsWith('#'))
})

test('12. 词条特效归一化、默认关闭、预设与自定义光色解析', () => {
  // 6 套内置轮盘全部词条默认不开启特效
  const builtins = createBuiltinWheels()
  for (const w of builtins) {
    for (const it of w.items) {
      assert.equal(itemHasFx(it), false, `builtin ${w.name}/${it.text} should default fx off`)
    }
  }

  // 全默认项自动归约为 null
  assert.equal(normalizeItemFx({ idleEffect: 'none', revealEffect: 'none', badge: '   ', sound: 'auto' }), null)

  // 5 套标杆预设均合法有效
  assert.equal(WHEEL_FX_PRESETS.length, 5)
  for (const p of WHEEL_FX_PRESETS) {
    const norm = normalizeItemFx(p.fx)
    assert.ok(norm && norm.idleEffect !== 'none' && norm.revealEffect !== 'none', `preset ${p.key} valid`)
    assert.ok(resolveItemFxSound(norm) !== 'default', `preset ${p.key} sound`)
  }

  // 自定义光色优先级：glowColor > 特效招牌色 > 词条底色
  const contrastItem = {
    color: '#242034',
    fx: normalizeItemFx({ idleEffect: 'gold-foil', revealEffect: 'cinema-gold', glowColor: '#ff55aa', badge: '绝世' })
  }
  assert.equal(itemHasRevealFx(contrastItem), true)
  assert.equal(resolveItemGlowColor(contrastItem), '#ff55aa')
})

test('13. 批量粘贴与 JSON 导入导出完整保留自选颜色与特效', () => {
  const existing = [
    {
      id: 'it_1',
      text: '时间停滞',
      weight: 1,
      color: '#ffe066',
      fx: normalizeItemFx({ preset: 'legendary', idleEffect: 'gold-foil', revealEffect: 'cinema-gold', badge: '传说', sound: 'chime-gold' })
    }
  ]
  const parsed = parseBulkItems('时间停滞 *2\n普通词条', existing)
  assert.equal(parsed[0].color, '#ffe066')
  assert.equal(parsed[0].weight, 2)
  assert.equal(parsed[0].fx?.revealEffect, 'cinema-gold')
  assert.equal(parsed[0].fx?.badge, '传说')
  assert.equal(parsed[1].fx, undefined)

  const json = serializeWheelsExport([{ id: 'w_fx', name: '特效盘', scope: 'global', targetSlot: 'fields', items: parsed }])
  const imported = parseWheelsImport(json)
  assert.equal(imported[0].items[0].color, '#ffe066')
  assert.equal(imported[0].items[0].fx?.idleEffect, 'gold-foil')
  assert.equal(imported[0].items[0].fx?.revealEffect, 'cinema-gold')
  assert.equal(imported[0].items[0].fx?.badge, '传说')
})

console.log(`ALL ${passed} UNIT TESTS PASSED!`)
