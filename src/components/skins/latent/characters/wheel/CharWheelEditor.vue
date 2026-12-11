<!-- 角色随机轮盘编辑器：
     - 轮盘名称、作用域（全局共享 / 仅当前作品）；
     - 默认落位配置（人物标签 / 自定义字段+字段名 / 人物小传 / 角色定位）；
     - 词条列表模式：自选颜色浮窗（18 色板 + 全色域取色器 + HEX）、权重与特效 ✨ 组合控件（默认不开启，支持 5 预设/自由混搭/自定义光色与徽标/试播动画）、启停/排序/删除；
     - 多行批量粘贴模式（保留既有词条颜色与特效不丢失）。 -->
<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import OIcon from '../../../../OIcon.vue'
import {
  WHEEL_COLOR_SWATCHES,
  WHEEL_FX_PRESETS,
  WHEEL_FX_SOUNDS,
  WHEEL_IDLE_EFFECTS,
  WHEEL_IDLE_EFFECT_MAP,
  WHEEL_PALETTE,
  WHEEL_REVEAL_EFFECTS,
  WHEEL_REVEAL_EFFECT_MAP,
  WHEEL_TARGET_SLOTS,
  clampWeight,
  formatBulkItems,
  itemHasFx,
  itemHasRevealFx,
  normalizeHexColor,
  normalizeItemFx,
  parseBulkItems,
  recolorWheelItems,
  resolveItemGlowColor
} from '../../../../../services/character-wheel-model.js'

const props = defineProps({
  wheel: { type: Object, required: true },
  workId: { type: String, default: null },
  workTitle: { type: String, default: '' },
  canDelete: { type: Boolean, default: true }
})

const emit = defineEmits(['patch', 'duplicate', 'delete', 'reset-disabled', 'preview-fx', 'close'])

const editTab = ref('list') // 'list' | 'bulk'
const bulkText = ref('')
const paletteMenuOpen = ref(false)

// 防裁切自选颜色浮窗状态（Teleport to body + fixed 视口定位）
const colorPop = ref({ open: false, index: -1, top: 0, left: 0 })
const hexDraft = ref('')

// 防裁切特效配置浮窗状态（Teleport to body + fixed 视口定位）
const fxPop = ref({ open: false, index: -1, top: 0, left: 0 })

watch(
  [() => props.wheel?.id, () => editTab.value],
  ([, tab]) => {
    closeAllPops()
    if (tab === 'bulk') {
      bulkText.value = formatBulkItems(props.wheel?.items || [])
    }
  },
  { immediate: true }
)

const disabledCount = computed(() => (props.wheel?.items || []).filter((it) => it.disabled).length)
const bulkPreviewCount = computed(() => parseBulkItems(bulkText.value, props.wheel?.items || []).length)

const colorTargetItem = computed(() => {
  if (!colorPop.value.open) return null
  return (props.wheel?.items || [])[colorPop.value.index] || null
})

const fxTargetItem = computed(() => {
  if (!fxPop.value.open) return null
  return (props.wheel?.items || [])[fxPop.value.index] || null
})

const fxTargetCurrent = computed(() => {
  const it = fxTargetItem.value
  const fx = it?.fx || {}
  return {
    preset: fx.preset || '',
    idleEffect: fx.idleEffect || 'none',
    revealEffect: fx.revealEffect || 'none',
    glowColor: fx.glowColor || '',
    badge: fx.badge || '',
    sound: fx.sound || 'auto'
  }
})

function closeAllPops() {
  colorPop.value.open = false
  fxPop.value.open = false
  paletteMenuOpen.value = false
}

function placePopover(anchorEl, popW, popH) {
  const rect = anchorEl?.getBoundingClientRect?.() || { left: 120, right: 140, top: 120, bottom: 140 }
  const vw = window.innerWidth || 1280
  const vh = window.innerHeight || 800
  let left = rect.left
  if (left + popW > vw - 12) left = Math.max(12, rect.right - popW)
  if (left + popW > vw - 12) left = Math.max(12, vw - popW - 12)

  let top = rect.bottom + 8
  if (top + popH > vh - 12) {
    top = Math.max(12, rect.top - popH - 8)
  }
  return { top: Math.round(top), left: Math.round(left) }
}

function patchWheel(patch) {
  emit('patch', patch)
}

function onNameInput(e) {
  patchWheel({ name: e.target.value })
}

function setScope(scope) {
  if (scope === 'work' && props.workId) {
    patchWheel({ scope: 'work', workId: props.workId })
  } else {
    patchWheel({ scope: 'global', workId: null })
  }
}

function setTargetSlot(slotKey) {
  patchWheel({ targetSlot: slotKey })
}

function onFieldKeyInput(e) {
  patchWheel({ fieldKey: e.target.value })
}

function updateItem(index, patch) {
  const next = (props.wheel.items || []).map((it, i) => {
    if (i !== index) return it
    const merged = { ...it, ...patch }
    if ('fx' in patch) {
      const cleaned = normalizeItemFx(patch.fx)
      if (cleaned) merged.fx = cleaned
      else delete merged.fx
    }
    return merged
  })
  patchWheel({ items: next })
}

function addItem() {
  const list = props.wheel.items || []
  const nextItem = {
    id: `it_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    text: '',
    weight: 1,
    color: WHEEL_PALETTE[list.length % WHEEL_PALETTE.length],
    disabled: false
  }
  patchWheel({ items: [...list, nextItem] })
}

function removeItem(index) {
  closeAllPops()
  const next = (props.wheel.items || []).filter((_, i) => i !== index)
  patchWheel({ items: next })
}

function moveItem(index, dir) {
  closeAllPops()
  const list = [...(props.wheel.items || [])]
  const target = index + dir
  if (target < 0 || target >= list.length) return
  const [moved] = list.splice(index, 1)
  list.splice(target, 0, moved)
  patchWheel({ items: list })
}

/* ---------- 自选颜色浮窗 ---------- */
function openColorPop(index, e) {
  paletteMenuOpen.value = false
  fxPop.value.open = false
  if (colorPop.value.open && colorPop.value.index === index) {
    colorPop.value.open = false
    return
  }
  const item = (props.wheel.items || [])[index]
  if (!item) return
  const pos = placePopover(e.currentTarget, 248, 224)
  hexDraft.value = normalizeHexColor(item.color)
  colorPop.value = { open: true, index, top: pos.top, left: pos.left }
}

function pickItemColor(hex) {
  if (!colorPop.value.open) return
  const norm = normalizeHexColor(hex, '')
  if (!norm) return
  hexDraft.value = norm
  updateItem(colorPop.value.index, { color: norm })
}

function onHexInput(e) {
  const raw = String(e.target.value || '')
  hexDraft.value = raw
  const cleaned = raw.trim().replace(/^#/, '')
  if (/^[0-9a-f]{6}$/i.test(cleaned)) {
    updateItem(colorPop.value.index, { color: `#${cleaned.toLowerCase()}` })
  }
}

function commitHexInput() {
  if (!colorTargetItem.value) return
  const norm = normalizeHexColor(hexDraft.value, '')
  if (norm) {
    hexDraft.value = norm
    updateItem(colorPop.value.index, { color: norm })
  } else {
    hexDraft.value = normalizeHexColor(colorTargetItem.value.color)
  }
}

function applyColorToAll() {
  if (!colorTargetItem.value) return
  const hex = normalizeHexColor(colorTargetItem.value.color)
  const next = (props.wheel.items || []).map((it) => ({ ...it, color: hex }))
  patchWheel({ items: next })
  colorPop.value.open = false
  window.$msg?.success('已将此颜色应用到本轮盘全部词条')
}

function applyWheelPalette(scheme) {
  paletteMenuOpen.value = false
  const next = recolorWheelItems(props.wheel.items || [], scheme)
  patchWheel({ items: next })
  const names = { jewel: '宝石釉彩', rainbow: '彩虹渐变', vivid: '随机鲜明' }
  window.$msg?.success(`已套用「${names[scheme] || '默认'}」整盘配色`)
}

/* ---------- 词条特效配置浮窗 ---------- */
function openFxPop(index, e) {
  paletteMenuOpen.value = false
  colorPop.value.open = false
  if (fxPop.value.open && fxPop.value.index === index) {
    fxPop.value.open = false
    return
  }
  const item = (props.wheel.items || [])[index]
  if (!item) return
  const pos = placePopover(e.currentTarget, 344, 438)
  fxPop.value = { open: true, index, top: pos.top, left: pos.left }
}

function patchTargetFx(partial) {
  if (!fxPop.value.open || !fxTargetItem.value) return
  const cur = fxTargetCurrent.value
  const nextFx = { ...cur, ...partial }
  // 如果用户手工改动了任意子项，清除 preset 绑定标记（除非本次调用显式传入 preset）
  if (!('preset' in partial)) {
    nextFx.preset = ''
  }
  updateItem(fxPop.value.index, { fx: nextFx })
}

function applyFxPreset(preset) {
  if (!fxPop.value.open) return
  if (!preset) {
    updateItem(fxPop.value.index, { fx: null })
    return
  }
  updateItem(fxPop.value.index, { fx: { ...preset.fx } })
}

function clearTargetFx() {
  if (!fxPop.value.open) return
  updateItem(fxPop.value.index, { fx: null })
}

function triggerPreviewFx() {
  const it = fxTargetItem.value
  if (!it) return
  if (!itemHasRevealFx(it)) {
    window.$msg?.info('请先选择一种「抽中揭晓演出」后再试播')
    return
  }
  fxPop.value.open = false
  emit('preview-fx', { item: it, wheel: props.wheel })
}

function fxTriggerStyle(item) {
  if (!itemHasFx(item)) return null
  const glow = resolveItemGlowColor(item)
  return { '--fx-dot': glow }
}

function fxSummaryTitle(item) {
  if (!itemHasFx(item)) return '词条特效（默认关闭，点击配置盘面动画与抽中闪卡）'
  const parts = []
  const fx = item.fx || {}
  if (fx.badge) parts.push(`徽标：${fx.badge}`)
  if (fx.idleEffect && fx.idleEffect !== 'none') {
    parts.push(`盘面：${WHEEL_IDLE_EFFECT_MAP[fx.idleEffect]?.label || fx.idleEffect}`)
  }
  if (fx.revealEffect && fx.revealEffect !== 'none') {
    parts.push(`抽中：${WHEEL_REVEAL_EFFECT_MAP[fx.revealEffect]?.label || fx.revealEffect}`)
  }
  return `已启用特效（${parts.join(' · ') || '已配置'}），点击编辑或试播`
}

function applyBulkText() {
  const parsed = parseBulkItems(bulkText.value, props.wheel.items || [])
  if (!parsed.length) {
    window.$msg?.warning('请至少输入一行有效词条')
    return
  }
  patchWheel({ items: parsed })
  editTab.value = 'list'
  window.$msg?.success(`已更新 ${parsed.length} 条轮盘词条（已保留原词条配色与特效）`)
}

function onDocClick(e) {
  const t = e.target
  if (paletteMenuOpen.value && !t?.closest?.('.cw-palette-wrap')) {
    paletteMenuOpen.value = false
  }
  if (colorPop.value.open && !t?.closest?.('.cw-color-pop') && !t?.closest?.('.cw-color-dot')) {
    colorPop.value.open = false
  }
  if (fxPop.value.open && !t?.closest?.('.cw-fx-pop') && !t?.closest?.('.cw-fx-trigger')) {
    fxPop.value.open = false
  }
}

function onKeydown(e) {
  if (e.key === 'Escape' && (colorPop.value.open || fxPop.value.open || paletteMenuOpen.value)) {
    e.preventDefault()
    e.stopPropagation()
    closeAllPops()
  }
}

onMounted(() => {
  document.addEventListener('click', onDocClick)
  window.addEventListener('keydown', onKeydown, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocClick)
  window.removeEventListener('keydown', onKeydown, true)
})
</script>

<template>
  <div class="cw-editor">
    <div class="cw-editor-head">
      <div>
        <h3>自定义轮盘配置</h3>
        <p>修改即时保存，支持自选词条颜色、权重、特效演出与批量粘贴</p>
      </div>
      <button type="button" class="cw-btn primary small" @click="emit('close')">
        <OIcon name="check" :size="12" />
        <span>完成编辑</span>
      </button>
    </div>

    <div class="cw-editor-scroll">
      <!-- 基础信息 + 作用域 -->
      <div class="cw-editor-grid">
        <label class="cw-field">
          <span>轮盘名称</span>
          <input
            data-field="name"
            type="text"
            :value="wheel.name"
            maxlength="24"
            placeholder="例如：性格特质、特殊能力"
            @input="onNameInput"
          />
        </label>

        <div class="cw-field">
          <span>存放范围</span>
          <div class="cw-pill-row" role="group" aria-label="轮盘存放范围">
            <button
              type="button"
              class="cw-pill"
              :class="{ on: wheel.scope !== 'work' }"
              @click="setScope('global')"
            >全局共享</button>
            <button
              type="button"
              class="cw-pill"
              :class="{ on: wheel.scope === 'work' }"
              :disabled="!workId"
              :title="workId ? '仅在《' + (workTitle || '当前作品') + '》中显示' : '当前未打开作品'"
              @click="setScope('work')"
            >仅当前作品</button>
          </div>
        </div>
      </div>

      <!-- 默认写入落位设置 -->
      <div class="cw-field">
        <span>默认写入角色落位</span>
        <div class="cw-slot-grid" role="radiogroup" aria-label="轮盘默认落位">
          <button
            v-for="slot in WHEEL_TARGET_SLOTS"
            :key="slot.key"
            type="button"
            class="cw-slot-option"
            :class="{ on: wheel.targetSlot === slot.key }"
            :aria-checked="wheel.targetSlot === slot.key"
            role="radio"
            @click="setTargetSlot(slot.key)"
          >
            <strong>{{ slot.label }}</strong>
            <small>{{ slot.hint }}</small>
          </button>
        </div>
      </div>

      <label v-if="wheel.targetSlot === 'fields'" class="cw-field">
        <span>自定义字段名称（留空则默认使用轮盘名称）</span>
        <input
          data-field="fieldKey"
          type="text"
          :value="wheel.fieldKey"
          maxlength="24"
          :placeholder="wheel.name || '例如：特殊能力'"
          @input="onFieldKeyInput"
        />
      </label>

      <!-- 词条管理区 -->
      <div class="cw-items-head">
        <span class="cw-items-title">轮盘词条（{{ (wheel.items || []).length }} 项）</span>
        <div class="cw-items-head-right">
          <!-- 整盘一键配色微菜单 -->
          <div v-if="editTab === 'list'" class="cw-palette-wrap">
            <button
              type="button"
              class="cw-link-btn subtle"
              title="一键为整盘词条重新配色"
              @click.stop="paletteMenuOpen = !paletteMenuOpen"
            >配色</button>
            <div v-if="paletteMenuOpen" class="cw-popover-menu cw-palette-menu" role="menu">
              <button type="button" role="menuitem" @click="applyWheelPalette('jewel')">宝石釉彩（默认 8 色）</button>
              <button type="button" role="menuitem" @click="applyWheelPalette('rainbow')">彩虹渐变配色</button>
              <button type="button" role="menuitem" @click="applyWheelPalette('vivid')">随机鲜明配色</button>
            </div>
          </div>

          <div class="cw-subtabs" role="tablist">
            <button type="button" role="tab" :aria-selected="editTab === 'list'" :class="{ on: editTab === 'list' }" @click="editTab = 'list'">逐条编辑</button>
            <button type="button" role="tab" :aria-selected="editTab === 'bulk'" :class="{ on: editTab === 'bulk' }" @click="editTab = 'bulk'">批量粘贴</button>
          </div>
        </div>
      </div>

      <div v-if="editTab === 'list'" class="cw-item-list">
        <div v-for="(item, idx) in wheel.items" :key="item.id" class="cw-item-row" :class="{ disabled: item.disabled }">
          <!-- 左侧自选色点 -->
          <button
            type="button"
            class="cw-color-dot"
            data-act="pick-color"
            :class="{ open: colorPop.open && colorPop.index === idx }"
            :style="{ background: item.color }"
            title="点击自选扇区颜色（色板 / 取色器 / HEX）"
            aria-label="自选扇区颜色"
            @click.stop="openColorPop(idx, $event)"
          ></button>

          <!-- 中部词条输入框 -->
          <input
            type="text"
            class="cw-item-text"
            :value="item.text"
            placeholder="输入特质或能力词条…"
            @input="updateItem(idx, { text: $event.target.value })"
          />

          <!-- 权重 + 特效统一属性组（紧邻放置，默认特效关闭） -->
          <div class="cw-item-props">
            <label class="cw-weight-box" title="出现权重（1~20，越大扇区面积越宽）">
              <span>权</span>
              <input
                type="number"
                min="1"
                max="20"
                :value="item.weight"
                @change="updateItem(idx, { weight: clampWeight($event.target.value) })"
              />
            </label>
            <button
              type="button"
              class="cw-fx-trigger"
              data-act="edit-item-fx"
              :class="{ active: itemHasFx(item), open: fxPop.open && fxPop.index === idx }"
              :style="fxTriggerStyle(item)"
              :title="fxSummaryTitle(item)"
              aria-label="配置词条特殊显示与抽中动画"
              @click.stop="openFxPop(idx, $event)"
            >
              <OIcon name="sparkle" :size="12" />
            </button>
          </div>

          <button
            type="button"
            class="cw-mini-btn"
            :class="{ muted: item.disabled }"
            :title="item.disabled ? '点击重新启用此词条' : '点击临时排除此词条'"
            @click="updateItem(idx, { disabled: !item.disabled })"
          >
            {{ item.disabled ? '已排' : '启用' }}
          </button>
          <button type="button" class="cw-icon-mini" title="上移" :disabled="idx === 0" @click="moveItem(idx, -1)">↑</button>
          <button type="button" class="cw-icon-mini" title="下移" :disabled="idx === wheel.items.length - 1" @click="moveItem(idx, 1)">↓</button>
          <button type="button" class="cw-icon-mini danger" title="删除词条" aria-label="删除词条" @click="removeItem(idx)">
            <OIcon name="close" :size="11" />
          </button>
        </div>
        <button type="button" class="cw-btn soft small cw-add-item-btn" @click="addItem">
          <OIcon name="plus" :size="12" />
          <span>添加词条</span>
        </button>
      </div>

      <div v-else class="cw-bulk-box">
        <textarea
          v-model="bulkText"
          rows="9"
          placeholder="每行输入一条词条，例如：&#10;嘴硬心软&#10;表面温和实则偏执 *3&#10;以痛觉换取绝对冷静 *2"
        ></textarea>
        <div class="cw-bulk-foot">
          <small>支持行尾 <code>*权重</code>（如 <code>傲娇 *3</code>）· 已有同名词条自动保留颜色与特效 · 已识别 {{ bulkPreviewCount }} 条</small>
          <button type="button" class="cw-btn primary small" @click="applyBulkText">应用批量词条</button>
        </div>
      </div>
    </div>

    <footer class="cw-editor-foot">
      <div class="cw-editor-foot-left">
        <button v-if="disabledCount > 0" type="button" class="cw-btn soft small" @click="emit('reset-disabled')">
          复原已排除项（{{ disabledCount }}）
        </button>
        <button type="button" class="cw-btn soft small" @click="emit('duplicate')">复制轮盘</button>
      </div>
      <button v-if="canDelete" type="button" class="cw-btn danger small" @click="emit('delete')">
        <OIcon name="trash" :size="12" />
        <span>删除轮盘</span>
      </button>
    </footer>

    <!-- ==================== 防裁切自选颜色浮窗 ==================== -->
    <Teleport to="body">
      <div
        v-if="colorPop.open && colorTargetItem"
        class="cw-float-pop cw-color-pop"
        :style="{ top: colorPop.top + 'px', left: colorPop.left + 'px' }"
        role="dialog"
        aria-label="自选扇区颜色"
        @click.stop
      >
        <div class="cw-pop-head">
          <span>自选扇区颜色</span>
          <button type="button" class="cw-icon-mini" aria-label="关闭" @click="colorPop.open = false">
            <OIcon name="close" :size="11" />
          </button>
        </div>

        <div class="cw-swatch-grid">
          <button
            v-for="sw in WHEEL_COLOR_SWATCHES"
            :key="sw.hex"
            type="button"
            class="cw-swatch-btn"
            :class="{ on: normalizeHexColor(colorTargetItem.color) === sw.hex }"
            :style="{ background: sw.hex }"
            :title="sw.label + ' ' + sw.hex"
            :aria-label="sw.label"
            @click="pickItemColor(sw.hex)"
          >
            <OIcon v-if="normalizeHexColor(colorTargetItem.color) === sw.hex" name="check" :size="11" />
          </button>
        </div>

        <div class="cw-color-custom-row">
          <label class="cw-native-color-wrap" title="打开系统全色域调色盘">
            <input
              type="color"
              :value="normalizeHexColor(colorTargetItem.color)"
              @input="pickItemColor($event.target.value)"
            />
            <span class="cw-native-color-preview" :style="{ background: normalizeHexColor(colorTargetItem.color) }"></span>
            <em>调色盘</em>
          </label>
          <input
            type="text"
            class="cw-hex-input"
            data-field="hex-color"
            :value="hexDraft"
            maxlength="7"
            spellcheck="false"
            placeholder="#e4b84b"
            @input="onHexInput"
            @blur="commitHexInput"
            @keydown.enter.prevent="commitHexInput"
          />
        </div>

        <div class="cw-pop-foot">
          <button type="button" class="cw-link-btn subtle" @click="applyColorToAll">应用此色到全部词条</button>
        </div>
      </div>
    </Teleport>

    <!-- ==================== 防裁切词条特效配置浮窗 ==================== -->
    <Teleport to="body">
      <div
        v-if="fxPop.open && fxTargetItem"
        class="cw-float-pop cw-fx-pop"
        :style="{ top: fxPop.top + 'px', left: fxPop.left + 'px' }"
        role="dialog"
        aria-label="配置词条特效"
        @click.stop
      >
        <div class="cw-pop-head">
          <div class="cw-fx-pop-title">
            <strong>词条特效</strong>
            <small>{{ fxTargetItem.text || '未命名词条' }}</small>
          </div>
          <button type="button" class="cw-icon-mini" aria-label="关闭" @click="fxPop.open = false">
            <OIcon name="close" :size="11" />
          </button>
        </div>

        <!-- 快捷预设（一键配置，仍可自由混搭） -->
        <div class="cw-fx-sec">
          <span class="cw-fx-sec-label">快捷预设</span>
          <div class="cw-fx-preset-row">
            <button
              type="button"
              class="cw-fx-chip"
              :class="{ on: !itemHasFx(fxTargetItem) }"
              @click="applyFxPreset(null)"
            >关闭</button>
            <button
              v-for="p in WHEEL_FX_PRESETS"
              :key="p.key"
              type="button"
              class="cw-fx-chip"
              :data-preset="p.key"
              :class="{ on: fxTargetCurrent.preset === p.key }"
              :style="{ '--chip-c': p.color }"
              @click="applyFxPreset(p)"
            >
              <i class="cw-fx-chip-dot" aria-hidden="true"></i>
              <span>{{ p.label }}</span>
            </button>
          </div>
        </div>

        <!-- 盘面常驻显示动画 -->
        <div class="cw-fx-sec">
          <span class="cw-fx-sec-label">盘面常驻显示动画</span>
          <div class="cw-fx-opt-grid">
            <button
              v-for="ef in WHEEL_IDLE_EFFECTS"
              :key="ef.key"
              type="button"
              class="cw-fx-opt"
              :data-idle="ef.key"
              :class="{ on: fxTargetCurrent.idleEffect === ef.key }"
              :style="{ '--opt-c': ef.color }"
              :title="ef.hint"
              @click="patchTargetFx({ idleEffect: ef.key })"
            >
              <i class="cw-fx-opt-dot" aria-hidden="true"></i>
              <span>{{ ef.label }}</span>
            </button>
          </div>
        </div>

        <!-- 抽中揭晓演出 -->
        <div class="cw-fx-sec">
          <span class="cw-fx-sec-label">抽中揭晓演出</span>
          <div class="cw-fx-opt-grid">
            <button
              v-for="rf in WHEEL_REVEAL_EFFECTS"
              :key="rf.key"
              type="button"
              class="cw-fx-opt"
              :data-reveal="rf.key"
              :class="{ on: fxTargetCurrent.revealEffect === rf.key }"
              :style="{ '--opt-c': rf.color }"
              :title="rf.hint"
              @click="patchTargetFx({ revealEffect: rf.key })"
            >
              <i class="cw-fx-opt-dot" aria-hidden="true"></i>
              <span>{{ rf.label }}</span>
              <em v-if="rf.theater" class="cw-fx-theater-tag">剧场</em>
            </button>
          </div>
        </div>

        <!-- 进阶自定义：稀有徽标 + 特效光色 + 专属音效 -->
        <div class="cw-fx-adv-grid">
          <label class="cw-fx-mini-field">
            <span>稀有徽标（可选）</span>
            <input
              type="text"
              data-field="fx-badge"
              maxlength="10"
              :value="fxTargetCurrent.badge"
              placeholder="如 SSR / 传说 / 禁术"
              @input="patchTargetFx({ badge: $event.target.value })"
            />
          </label>

          <label class="cw-fx-mini-field">
            <span>抽中音效</span>
            <select
              class="cw-fx-select"
              :value="fxTargetCurrent.sound"
              @change="patchTargetFx({ sound: $event.target.value })"
            >
              <option v-for="s in WHEEL_FX_SOUNDS" :key="s.key" :value="s.key">{{ s.label }}</option>
            </select>
          </label>
        </div>

        <div class="cw-fx-glow-row">
          <span>特效光色</span>
          <div class="cw-fx-glow-ctrls">
            <label class="cw-fx-glow-pick" title="独立自选特效光色（可搭配黑曜底色配出撞色效果）">
              <input
                type="color"
                :value="resolveItemGlowColor(fxTargetItem)"
                @input="patchTargetFx({ glowColor: $event.target.value })"
              />
              <span class="cw-fx-glow-swatch" :style="{ background: resolveItemGlowColor(fxTargetItem) }"></span>
              <em>{{ fxTargetCurrent.glowColor || '智能跟随' }}</em>
            </label>
            <button
              v-if="fxTargetCurrent.glowColor"
              type="button"
              class="cw-link-btn subtle"
              @click="patchTargetFx({ glowColor: '' })"
            >恢复跟随</button>
          </div>
        </div>

        <div class="cw-pop-foot between">
          <button type="button" class="cw-link-btn subtle" :disabled="!itemHasFx(fxTargetItem)" @click="clearTargetFx">清除特效</button>
          <button
            type="button"
            class="cw-btn primary small"
            data-act="preview-item-fx"
            :disabled="!itemHasRevealFx(fxTargetItem)"
            :title="itemHasRevealFx(fxTargetItem) ? '立即以当前形态试播抽中演出与音效' : '请先选择一种抽中揭晓演出'"
            @click="triggerPreviewFx"
          >
            <OIcon name="sparkle" :size="12" />
            <span>试播抽中效果</span>
          </button>
        </div>
      </div>
    </Teleport>
  </div>
</template>
