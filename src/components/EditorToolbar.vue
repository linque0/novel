<script setup>
import { useOriginalAppearance } from '../composables/useOriginalAppearance'
const { originalOverlayClass }=useOriginalAppearance()
import { useGlazeMuseum } from '../composables/useGlazeMuseum'
const { museumPopoverClass, museumLight } = useGlazeMuseum()
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { NButton, NSelect, NPopover, NColorPicker, NDropdown } from 'naive-ui'
import { useEditorMode } from '../composables/useEditorMode.js'
import WritingFormatButtons from './writing-layout/WritingFormatButtons.vue'
import { foldWritingFormats } from './writing-layout/layout.mjs'
import OIcon from './OIcon.vue'
import { useUiStore } from '../stores/ui'
import { useWorkStore } from '../stores/work'
import { useAiStore } from '../stores/ai'
import { isLatentSkin } from '../skins/registry'

const props = defineProps({ editor: { type: Object, required: true }, compact: Boolean, compactHeading: Boolean, paperControls: Boolean, bookmarkControl: Boolean })
const emit = defineEmits(['toggle-heading'])
const ui=useUiStore()
/* 隐现按实际稿宽收放格式命令，其他皮肤保留各自的工具栏。 */
const latent = computed(() => isLatentSkin(ui.skin))
/* 原版与赤月戏：窄栏弹层同样按右键去重（对齐/列表/引用/清除已在右键）；引力、琉光已弃用，不改。 */
const slimMore = computed(() => ui.skin === 'original' || ui.skin === 'crimson')
/* 「更多功能」弹层开合：点导入/导出/阅读模式后要主动收起，否则弹层会压在模态框上 */
const moreShow = ref(false)
const toolbar=ref(null),toolbarWidth=ref(0)
const isCompact=computed(()=>props.compact||(props.paperControls||ui.skin==='original'&&ui.workbenchMode==='writing')&&toolbarWidth.value<1100)
const paperInMore=computed(()=>props.paperControls&&toolbarWidth.value<720)
let widthObserver
const work = useWorkStore()
const ai = useAiStore()

const tick = ref(0)
const onTr = () => tick.value++
props.editor.on('transaction', onTr)
onBeforeUnmount(() => props.editor.off('transaction', onTr))
onBeforeUnmount(()=>widthObserver?.disconnect())

const SIZES = ['12', '14', '15', '16', '18', '20', '24', '28', '32', '40'].map((s) => ({ label: s + ' 号', value: s }))
const HIGHLIGHTS = ['#fff3a3', '#ffd6a5', '#ffa8a8', '#b8f2c9', '#a8d8ff', '#e0c3fc']
const COLORS = ['#3c3427', '#8c6f4e', '#c0392b', '#d35400', '#27ae60', '#2980b9', '#8e44ad', '#7f8c8d']

/* 正文字号（原在设置页，现移入正文工具栏主行，共用 ui.fontSize 13–24px） */
const EDITOR_FS_MIN = 13
const EDITOR_FS_MAX = 24
const EDITOR_FS_DEFAULT = 17
const fsPopShow = ref(false)
function setEditorFontSize(val) {
  const n = Math.round(Number(val))
  if (!Number.isFinite(n)) return
  const next = Math.max(EDITOR_FS_MIN, Math.min(EDITOR_FS_MAX, n))
  if (next !== ui.fontSize) ui.applyPref('fontSize', next)
}
function stepEditorFontSize(delta) {
  setEditorFontSize((Number(ui.fontSize) || EDITOR_FS_DEFAULT) + delta)
}

const sizeVal = computed(() => {
  void tick.value
  return String(props.editor.getAttributes('textStyle')?.fontSize || '')
})
const curColor = computed(() => {
  void tick.value
  return props.editor.getAttributes('textStyle')?.color || '#3c3427'
})

/* 不带 focus() 的命令链（失焦确定性）；点击后由 refocus 恢复编辑器光标 */
const chain = () => props.editor.chain()
function refocus() {
  try {
    props.editor.view.focus()
  } catch {
    /* 后台窗口下允许失败 */
  }
}

function applySize(v) {
  if (!v) chain().unsetFontSize().run()
  else chain().setFontSize(Number(v)).run()
}

/* 书签（当前章节） */
const bmOn = computed(() => {
  const ch = work.activeChapter
  return !!ch && work.isChapterBookmarked(ch.id)
})
function toggleBm() {
  const ch = work.activeChapter
  if (!ch) return
  const added = work.toggleChapterBookmark(ch.id)
  window.$msg?.success(added ? '已加入书签' : '已移除书签')
}

const { mode, modeSave, switchMode, canEnterMode } = useEditorMode(ui, work)
const modeOptions = [
  { label: '阅读模式', key: 'read' },
  { label: '沉浸写作', key: 'focus' }
]
function chooseMode(next) {
  moreShow.value = false
  switchMode(next)
}

/* 正文导入 / 导出：弹层只负责开对话框，具体流程仍走 ui.importOpen / ui.exportOpen
 * 与各自已有的 ImportDialog / ExportDialog，不在这里另起一套。 */
function openImport() {
  moreShow.value = false
  ui.importOpen = true
}
function openExport() {
  if (!work.work) return window.$msg?.warning('请先打开一部作品')
  moreShow.value = false
  ui.exportOpen = true
}

/* 超链接 */
const showLink = ref(false)
const linkHref = ref('https://')
function openLink() {
  linkHref.value = props.editor.getAttributes('link')?.href || 'https://'
  showLink.value = true
}

/* 发送给恍然梦（方案 §五.1）：锚点 = 当前章，编辑器有选中文本时一并作为补充指令透传 */
const AI_UNSET_HINT = '恍然梦未配置：请先在设置中完成恍然梦配置'
function aiPlotBranch() {
  if (!ai.ready) return window.$msg?.warning(AI_UNSET_HINT)
  const ch = work.activeChapter
  if (!ch) return
  const s = props.editor.state.selection
  const sel = s && !s.empty ? props.editor.state.doc.textBetween(s.from, s.to, '\n').trim() : ''
  ai.prepare('请基于当前章节帮助我创作。', {chapterId:ch.id,selection:sel})
}

onMounted(() => {
  if(props.paperControls||ui.skin==='original'){widthObserver=new ResizeObserver(entries=>{toolbarWidth.value=entries[0].contentRect.width});widthObserver.observe(toolbar.value)}
  if (!ai.loaded) ai.loadSettings() // 保障入口置灰判定基于已装载的配置（幂等）
})
function applyLink() {
  const href = linkHref.value.trim()
  let ok = false
  try {
    const u = new URL(href)
    const h = u.hostname.toLowerCase()
    const privateHost =
      h === 'localhost' ||
      h === '0.0.0.0' ||
      h === '::1' ||
      /^127\.|^10\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\./.test(h)
    ok = (u.protocol === 'http:' || u.protocol === 'https:') && !privateHost
  } catch {
    ok = false
  }
  if (!ok) {
    window.$msg?.warning('仅支持公网 http/https 链接')
    return
  }
  chain().extendMarkRange('link').setLink({ href, target: '_blank', rel: 'noopener noreferrer' }).run()
  showLink.value = false
}
function removeLink() {
  chain().extendMarkRange('link').unsetLink().run()
  showLink.value = false
}

const isActive = (name, attrs) => {
  void tick.value
  return props.editor.isActive(name, attrs)
}
const foldFormats = computed(() => latent.value && foldWritingFormats(toolbarWidth.value, ui.uiFontScale))
function finishFormat(event) {
  if (!event.target.closest('button')) return
  moreShow.value = false
  refocus()
}
</script>

<template>
  <div ref="toolbar" class="editor-toolbar" :class="{ compact: isCompact, 'has-paper-controls': paperControls, 'is-narrow': toolbarWidth < 560 }" @click="refocus">
    <div v-if="mode === 'edit' && ui.workbenchMode !== 'agent'" class="ed-mode-controls" @click.stop>
      <NDropdown trigger="click" :options="modeOptions" @select="chooseMode">
        <button type="button" class="tb ed-mode-picker" :disabled="!canEnterMode" data-act="editor-mode"
          aria-label="编辑模式，切换正文模式" aria-haspopup="menu" title="切换正文模式">编辑 ⌄</button>
      </NDropdown>
      <template v-if="compactHeading">
        <b class="ed-compact-title" :title="work.activeChapter.title">{{ work.activeChapter.title || '未命名章节' }}</b>
        <span class="ed-mode-save" role="status" :data-save-state="modeSave.state" :title="modeSave.title">{{ modeSave.label }}</span>
      </template>
      <button type="button" class="tb ed-heading-toggle" data-act="toggle-heading" :aria-expanded="!compactHeading"
        @click="emit('toggle-heading')">{{ compactHeading ? '展开章头' : '收起章头' }}</button>
    </div>
    <button class="tb" data-act="undo" title="撤销" @click="chain().undo().run()">↶</button>
    <button class="tb" data-act="redo" title="重做" @click="chain().redo().run()">↷</button>
    <span class="tb-sep" />

    <WritingFormatButtons v-if="!foldFormats" :chain="chain" :is-active="isActive" :headings="!isCompact || latent" />

    <!-- 正文字号（从设置页移至正文工具栏主行：紧凑徽标 + 点击弹出「− / 滑杆 / ＋」精调浮层） -->
    <NPopover
      :class="[museumPopoverClass, originalOverlayClass]"
      :data-glaze-light="museumLight"
      trigger="click"
      :show-arrow="false"
      placement="bottom-start"
      :show="fsPopShow"
      @update:show="(v) => (fsPopShow = v)"
    >
      <template #trigger>
        <button
          type="button"
          class="tb tb-editor-fs"
          :class="{ on: fsPopShow }"
          data-act="editor-font-size"
          title="正文字号：调整正文编辑与阅读文字大小（13–24px）"
          @click.stop
        ><span>字号</span><b>{{ ui.fontSize }}px</b></button>
      </template>
      <div class="tb-fs-pop" @click.stop @mousedown.stop>
        <div class="tb-fs-head">
          <span>正文字号</span>
          <button
            v-if="ui.fontSize !== EDITOR_FS_DEFAULT"
            type="button"
            class="tb-fs-reset"
            title="恢复默认 17px"
            @click="setEditorFontSize(EDITOR_FS_DEFAULT)"
          >默认 17px</button>
        </div>
        <div class="tb-fs-stepper">
          <button type="button" data-act="editor-fs-down" aria-label="减小正文字号" :disabled="ui.fontSize <= EDITOR_FS_MIN" @click="stepEditorFontSize(-1)">−</button>
          <output>{{ ui.fontSize }}<small>px</small></output>
          <button type="button" data-act="editor-fs-up" aria-label="增大正文字号" :disabled="ui.fontSize >= EDITOR_FS_MAX" @click="stepEditorFontSize(1)">＋</button>
        </div>
        <div class="tb-fs-range">
          <span>{{ EDITOR_FS_MIN }}</span>
          <input
            type="range"
            :min="EDITOR_FS_MIN"
            :max="EDITOR_FS_MAX"
            step="1"
            aria-label="正文字号"
            :value="ui.fontSize"
            @input="setEditorFontSize($event.target.value)"
          />
          <span>{{ EDITOR_FS_MAX }}</span>
        </div>
        <p class="tb-fs-note">调整正文编辑与阅读呈现大小，不改动文档格式</p>
      </div>
    </NPopover>
    <span class="tb-sep" />

    <!-- 隐现皮肤：主行不放字号/颜色/底色/链接（这些与右键快捷栏重合，弹层里也不再重复）。
         旧皮肤保持桌面原有平铺结构。 -->
    <template v-if="!latent">
    <NSelect :menu-props="{ class: [museumPopoverClass,originalOverlayClass].filter(Boolean).join(' ') }"
      size="tiny"
      :value="sizeVal || null"
      :options="SIZES"
      placeholder="字号"
      style="width: 88px"
      clearable
      @update:value="applySize"
    />

    <NPopover :class="[museumPopoverClass,originalOverlayClass]" :data-glaze-light="museumLight" trigger="click" :show-arrow="false">
      <template #trigger>
        <button class="tb" title="字体颜色">
          <span :style="{ borderBottom: '3px solid ' + curColor, lineHeight: '13px' }">A</span>
        </button>
      </template>
      <div style="width: 208px">
        <NColorPicker
          :value="curColor"
          :swatches="COLORS"
          :show-alpha="false"
          :modes="['hex']"
          size="small"
          @update:value="(c) => chain().setColor(c).run()"
        />
        <button type="button" class="ob-swatch-reset" style="margin-top: 6px" title="仅恢复默认字体颜色，保留其他格式" @click="chain().unsetColor().run()">恢复默认颜色</button>
      </div>
    </NPopover>

    <NPopover :class="[museumPopoverClass,originalOverlayClass]" :data-glaze-light="museumLight" trigger="click" :show-arrow="false">
      <template #trigger>
        <button class="tb" :class="{ on: isActive('highlight') }" title="突出显示">底色</button>
      </template>
      <div style="display: flex; gap: 6px; align-items: center">
        <button
          v-for="c in HIGHLIGHTS"
          :key="c"
          class="tb"
          :style="{ background: c, width: '22px', height: '22px' }"
          :title="'底色 ' + c"
          @click="chain().setHighlight({ color: c }).run()"
        />
        <button class="tb" title="清除底色" @click="chain().unsetHighlight().run()"><OIcon name="close" :size="11" /></button>
      </div>
    </NPopover>

    <NPopover :class="[museumPopoverClass,originalOverlayClass]" :data-glaze-light="museumLight" trigger="click" :show-arrow="false" :show="showLink" @update:show="(v) => (showLink = v)">
      <template #trigger>
        <button class="tb" :class="{ on: isActive('link') }" title="超链接" @click="openLink"><OIcon name="link" :size="14" /></button>
      </template>
      <div style="display: flex; gap: 6px; width: 300px">
        <input v-model="linkHref" class="rp-input" placeholder="https://…" style="flex: 1" @keyup.enter="applyLink" />
        <NButton size="small" type="primary" @click="applyLink">确定</NButton>
        <NButton v-if="isActive('link')" size="small" @click="removeLink">移除</NButton>
      </div>
    </NPopover>
    </template>

    <!-- 隐现：窄栏和紧凑章头的格式命令随「更多功能」展开。 -->
    <NPopover v-if="latent" :class="[museumPopoverClass,originalOverlayClass]" :data-glaze-light="museumLight" trigger="click" :show-arrow="false" placement="bottom-start" :show="moreShow" @update:show="(v) => (moreShow = v)">
      <template #trigger>
        <button type="button" class="tb" data-act="more-features" :aria-expanded="moreShow"
          :title="foldFormats ? '更多功能：文字与段落格式、书签、导入导出及章节管理' : '更多功能：书签、阅读模式、导入与导出正文、章节状态与历史'">更多功能 ⌄</button>
      </template>
      <div class="tb-more tb-more-features">
        <div v-if="foldFormats" class="tb-writing-formats" role="group" aria-label="文字与段落格式" @click="finishFormat">
          <WritingFormatButtons :chain="chain" :is-active="isActive" headings in-menu />
        </div>
        <button
          v-if="bookmarkControl"
          class="tb"
          data-action="bookmark"
          data-act="bookmark"
          :class="{ on: bmOn }"
          :title="bmOn ? '移除书签' : '收藏本书签'"
          @click="toggleBm"
        ><OIcon :name="bmOn ? 'star-filled' : 'star'" :size="14" /><span>{{ bmOn ? '移除书签' : '收藏书签' }}</span></button>
        <button type="button" class="tb tb-read" data-act="reading-mode" title="阅读模式：隐藏工具栏与侧栏，限宽只读" @click.stop="chooseMode('read')"><OIcon name="books" :size="14" /><span>阅读模式</span></button>
        <button type="button" class="tb" data-act="focus-mode" @click.stop="chooseMode('focus')">沉浸写作</button>
        <span class="tb-sep" />
        <button class="tb" data-act="import" title="导入正文：txt / md / docx / pdf / epub / 图片，可分章导入" @click="openImport"><OIcon name="upload" :size="14" /><span>导入正文…</span></button>
        <button class="tb" data-act="export" title="导出正文：TXT / Markdown / Word，可按章节勾选" @click="openExport"><OIcon name="download" :size="14" /><span>导出正文…</span></button>
        <div v-if="$slots['more-end']" class="tb-more-chapter" @click.stop @mousedown.stop>
          <slot name="more-end" />
        </div>
      </div>
    </NPopover>
    <!-- 旧皮肤窄栏折叠的「更多功能」；隐现已有上面的弹层，这里必须让位，否则主行出现第二个入口 -->
    <NPopover :class="[museumPopoverClass,originalOverlayClass]" :data-glaze-light="museumLight" v-if="isCompact && !latent" trigger="click" :show-arrow="false" placement="bottom-start" :show="moreShow" @update:show="(v) => (moreShow = v)">
      <template #trigger>
        <button class="tb" :title="paperInMore ? (ui.experimentalAiEnabled ? '更多功能：纸面、段落、导入与导出正文、恍然梦' : '更多功能：纸面、段落、导入与导出正文') : (ui.experimentalAiEnabled ? '更多功能：段落、导入与导出正文、恍然梦' : '更多功能：段落、导入与导出正文')">更多功能 ⌄</button>
      </template>
      <div class="tb-more tb-more-features">
        <span v-if="paperInMore" class="tb-paper-in-more" @click.stop><slot name="paper" /></span>
        <button class="tb" :class="{ on: isActive('paragraph') }" title="正文" @click="chain().setParagraph().run()">正文</button>
        <button class="tb" :class="{ on: isActive('heading', { level: 1 }) }" title="标题一" @click="chain().toggleHeading({ level: 1 }).run()">H1</button>
        <button class="tb" :class="{ on: isActive('heading', { level: 2 }) }" title="标题二" @click="chain().toggleHeading({ level: 2 }).run()">H2</button>
        <button class="tb" :class="{ on: isActive('heading', { level: 3 }) }" title="标题三" @click="chain().toggleHeading({ level: 3 }).run()">H3</button>
        <!-- 对齐/列表/引用/清除格式与右键快捷栏完全重合：原版与赤月戏不再重复一遍。
             引力、琉光已弃用，保持原有平铺结构不动。 -->
        <template v-if="!slimMore">
          <span class="tb-sep" />
          <button class="tb" :class="{ on: isActive({ textAlign: 'left' }) }" title="左对齐" @click="chain().setTextAlign('left').run()">左</button>
          <button class="tb" :class="{ on: isActive({ textAlign: 'center' }) }" title="居中" @click="chain().setTextAlign('center').run()">中</button>
          <button class="tb" :class="{ on: isActive({ textAlign: 'right' }) }" title="右对齐" @click="chain().setTextAlign('right').run()">右</button>
          <button class="tb" :class="{ on: isActive({ textAlign: 'justify' }) }" title="两端对齐" @click="chain().setTextAlign('justify').run()">齐</button>
          <span class="tb-sep" />
          <button class="tb" :class="{ on: isActive('bulletList') }" title="无序列表" @click="chain().toggleBulletList().run()">•≡</button>
          <button class="tb" :class="{ on: isActive('orderedList') }" title="有序列表" @click="chain().toggleOrderedList().run()">1≡</button>
          <button class="tb" :class="{ on: isActive('blockquote') }" title="引用" @click="chain().toggleBlockquote().run()">引</button>
          <button class="tb" title="清除格式" @click="chain().unsetAllMarks().clearNodes().run()">清除</button>
        </template>
        <span class="tb-sep" />
        <button class="tb" data-act="import" title="导入正文：txt / md / docx / pdf / epub / 图片，可分章导入" @click="openImport">导入正文…</button>
        <button class="tb" data-act="export" title="导出正文：TXT / Markdown / Word，可按章节勾选" @click="openExport">导出正文…</button>
        <template v-if="ui.experimentalAiEnabled">
          <span class="tb-sep" />
          <button class="tb" :disabled="!ai.ready" :title="ai.ready ? '发送给恍然梦（锚点为当前章节，选中文本一并参考）' : AI_UNSET_HINT" @click="aiPlotBranch">发送给恍然梦</button>
        </template>
      </div>
    </NPopover>
    <template v-if="!isCompact && !latent">
      <span class="tb-sep" />
      <button class="tb" :class="{ on: isActive({ textAlign: 'left' }) }" title="左对齐" @click="chain().setTextAlign('left').run()">左</button>
      <button class="tb" :class="{ on: isActive({ textAlign: 'center' }) }" title="居中" @click="chain().setTextAlign('center').run()">中</button>
      <button class="tb" :class="{ on: isActive({ textAlign: 'right' }) }" title="右对齐" @click="chain().setTextAlign('right').run()">右</button>
      <button class="tb" :class="{ on: isActive({ textAlign: 'justify' }) }" title="两端对齐" @click="chain().setTextAlign('justify').run()">齐</button>
      <span class="tb-sep" />
      <button class="tb" :class="{ on: isActive('bulletList') }" title="无序列表" @click="chain().toggleBulletList().run()">•≡</button>
      <button class="tb" :class="{ on: isActive('orderedList') }" title="有序列表" @click="chain().toggleOrderedList().run()">1≡</button>
      <button class="tb" :class="{ on: isActive('blockquote') }" title="引用" @click="chain().toggleBlockquote().run()">引</button>
      <span class="tb-sep" />
      <button class="tb" title="清除格式" @click="chain().unsetAllMarks().clearNodes().run()">清除</button>
      <span class="tb-sep" />
    </template>
    <button
      class="tb"
      v-if="bookmarkControl && !latent"
      data-action="bookmark"
      :class="{ on: bmOn }"
      :title="bmOn ? '移除书签' : '收藏本书签'"
      @click="toggleBm"
    ><OIcon :name="bmOn ? 'star-filled' : 'star'" :size="14" /></button>
    <template v-if="ui.experimentalAiEnabled && (!isCompact || latent)">
      <span class="tb-sep" />
      <button class="tb" data-act="send-ai" :disabled="!ai.ready" :title="ai.ready ? '发送给恍然梦（锚点为当前章节，选中文本一并参考）' : AI_UNSET_HINT" @click="aiPlotBranch">发送给恍然梦</button>
    </template>

    <!-- 纸面选择器只给旧皮肤：隐现下纸面模式不再提供，主行与弹层都不渲染 #paper -->
    <span v-if="!latent && paperControls && !paperInMore" class="tb-paper-direct" @click.stop><slot name="paper" /></span>
    <!-- 顶栏右端：章节状态 / 字数 / 历史（编辑皮肤由 EditorPane 注入；原版留在自己的 .editor-head） -->
    <slot name="bar-end" />
  </div>
</template>
