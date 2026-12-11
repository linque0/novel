<!--
  ShallowDreamPanel.vue — 「恍然梦-浅眠」全新幻流基础界面骨架。
  完全同源空想书典·幻流（Latent）深色暗流玻璃 / 浅色暖霜毛玻璃材质与全局字号缩放，
  保留可用基础对话、流式输出与模型选择，为浅眠五阶段能力预留清晰可扩展视觉插槽。
-->
<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useAiStore } from '../../../../stores/ai'
import { useWorkStore } from '../../../../stores/work'
import { useUiStore } from '../../../../stores/ui'
import { renderChat, plainChat } from '../../../../services/ai/chat-text'
import OIcon from '../../../OIcon.vue'
import ShallowDraftPanel from '../../../ai/ShallowDraftPanel.vue'
import StageSettings from '../../../ai/StageSettings.vue'
import { NModal } from 'naive-ui'
import { useShallowDraftStore } from '../../../../stores/shallow-draft.js'

const props = defineProps({
  standalone: { type: Boolean, default: false }
})
const emit = defineEmits(['split', 'close'])

const ai = useAiStore()
const work = useWorkStore()
const ui = useUiStore()
const shallow = useShallowDraftStore()
const writingOpen = ref(false), stageSettings = ref(false)
const writingVisible = computed(() => writingOpen.value || !!shallow.current)

const rootEl = ref(null)
const stageEl = ref(null)
const inputEl = ref(null)
const draft = ref(ai.pendingPrompt || '')
const pendingRefs = ref({ ...(ai.pendingRefs || {}) })
const uiError = ref('')
const modelMenuOpen = ref(false)
const nearBottom = ref(true)
const hasUnread = ref(false)
const copiedId = ref('')
const selectionLen = ref(0)
const selectionSnippet = ref('')

const MODULE_META = {
  chapters: { label: '正文', icon: 'manuscript' },
  outline: { label: '大纲', icon: 'network' },
  lore: { label: '设定', icon: 'layers' },
  characters: { label: '人物', icon: 'user' },
  snippets: { label: '灵感', icon: 'note' }
}

const STARTER_CHIPS = [
  { key: 'chapters', icon: 'manuscript', tag: '正文', title: '续写与润色', prompt: '请结合当前章节前文与整体文风，帮我构思接下来一段的衔接与描写方向：' },
  { key: 'outline', icon: 'network', tag: '大纲', title: '推演与反推', prompt: '请帮我梳理当前章节的核心事件脉络，并提出下一阶段的剧情推进建议：' },
  { key: 'lore', icon: 'layers', tag: '设定', title: '遵循与扩写', prompt: '请对照已有世界观设定，帮我检查并补充这一处的背景规则细节：' },
  { key: 'characters', icon: 'user', tag: '人物', title: '历程与梳理', prompt: '请结合已有正文表现，帮我梳理当前出场角色的动机、状态与性格一致性：' },
  { key: 'snippets', icon: 'note', tag: '灵感', title: '构思与考据', prompt: '围绕我现在的创作想法，帮我发散几个有张力的切入角度与需要考据的背景要点：' }
]

const currentModule = computed(() => MODULE_META[work.tab] || MODULE_META.chapters)
const activeEntityTitle = computed(() => {
  if (work.tab === 'chapters') return work.activeChapter?.title || '未选章节'
  if (work.tab === 'characters') return work.activeCharacter?.name || ''
  if (work.tab === 'lore') {
    const first = String(work.activeMubu?.text || '').split('\n')[0].trim()
    return first.slice(0, 18)
  }
  if (work.tab === 'snippets') return work.activeSnippet?.title || ''
  return work.work?.title || ''
})

const enabledProviders = computed(() => (ai.providers || []).filter(p => p.enabled !== false))
const enabledModels = computed(() => (ai.modelRows || []).filter(m => m.enabled !== false))
const shortModelName = computed(() => {
  const m = String(ai.model || '').trim()
  if (!m) return '选择模型'
  const parts = m.split('/')
  return parts[parts.length - 1]
})
const sessionTokenLabel = computed(() => {
  const n = Number(ai.usage?.session?.total_tokens || 0)
  if (!n) return ''
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k tok` : `${n} tok`
})
const canSend = computed(() => !!draft.value.trim() && ai.ready && !ai.busy)
const visibleError = computed(() => uiError.value || ai.error?.message || '')

function syncSelection() {
  const ed = window.__ns?.editor
  if (!ed || ed.isDestroyed || work.tab !== 'chapters') {
    selectionLen.value = 0
    selectionSnippet.value = ''
    return
  }
  const s = ed.state?.selection
  if (!s || s.empty) {
    selectionLen.value = 0
    selectionSnippet.value = ''
    return
  }
  const text = ed.state.doc.textBetween(s.from, s.to, '\n').trim()
  selectionLen.value = text.length
  selectionSnippet.value = text
}

function autoResizeInput() {
  const el = inputEl.value
  if (!el) return
  el.style.height = 'auto'
  const next = Math.min(168, Math.max(44, el.scrollHeight))
  el.style.height = next + 'px'
}

function onStageScroll() {
  const el = stageEl.value
  if (!el) return
  nearBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 64
  if (nearBottom.value) hasUnread.value = false
}

function scrollToBottom(smooth = false) {
  const el = stageEl.value
  if (!el) return
  el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
  nearBottom.value = true
  hasUnread.value = false
}

watch(() => ai.pendingPrompt, (val) => {
  if (!val) return
  draft.value = val
  pendingRefs.value = { ...(ai.pendingRefs || {}) }
  nextTick(() => {
    autoResizeInput()
    inputEl.value?.focus()
  })
})

watch(() => work.work?.id, (id) => {
  uiError.value = ''
  if (id) ai.switchWork(id)
}, { immediate: true })

watch(draft, () => nextTick(autoResizeInput))

watch(
  () => [ai.chat.length, ai.chat.at(-1)?.content?.length || 0, ai.busy],
  async () => {
    const pinned = nearBottom.value
    await nextTick()
    if (pinned) scrollToBottom(false)
    else if (ai.chat.length) hasUnread.value = true
  }
)

function applyStarter(chip) {
  if (chip.key === 'chapters' && work.tab === 'chapters' && !props.standalone) {
    writingOpen.value = true
    return
  }
  draft.value = chip.prompt
  nextTick(() => {
    autoResizeInput()
    const el = inputEl.value
    if (el) {
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    }
  })
}

async function submit() {
  if (!canSend.value) return
  const text = draft.value.trim()
  uiError.value = ''
  modelMenuOpen.value = false
  syncSelection()
  const contextRefs = { ...pendingRefs.value }
  if (!contextRefs.chapterId && work.selChapterId) contextRefs.chapterId = work.selChapterId
  if (!contextRefs.selection && selectionSnippet.value) contextRefs.selection = selectionSnippet.value
  draft.value = ''
  pendingRefs.value = {}
  ai.pendingPrompt = ''
  ai.pendingRefs = {}
  nearBottom.value = true
  nextTick(autoResizeInput)
  try {
    await ai.send(text, { contextRefs })
  } catch (e) {
    uiError.value = e?.message || String(e)
  }
}

function onInputKeydown(e) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault()
    submit()
  }
}

function onGlobalPointerDown(e) {
  if (modelMenuOpen.value && !e.target?.closest?.('.sd-model-picker')) {
    modelMenuOpen.value = false
  }
}

function onRootKeydown(e) {
  if (e.key === 'Escape' && modelMenuOpen.value) {
    e.stopPropagation()
    modelMenuOpen.value = false
  }
}

async function copyMessage(msg) {
  try {
    await navigator.clipboard.writeText(plainChat(msg.content || ''))
    copiedId.value = msg.id || String(msg.ts)
    setTimeout(() => {
      if (copiedId.value === (msg.id || String(msg.ts))) copiedId.value = ''
    }, 1500)
  } catch (e) {
    uiError.value = e?.message || '复制失败'
  }
}

async function clearMessages() {
  if (ai.busy || !ai.chat.length) return
  uiError.value = ''
  try {
    await ai.clearChat()
  } catch (e) {
    uiError.value = e?.message || String(e)
  }
}

async function switchProvider(id) {
  try {
    await ai.setActiveProvider(id)
  } catch (e) {
    uiError.value = e?.message || String(e)
  }
}

async function chooseModel(name) {
  try {
    await ai.selectModel(name)
    modelMenuOpen.value = false
  } catch (e) {
    uiError.value = e?.message || String(e)
  }
}

async function openModelSettings() {
  modelMenuOpen.value = false
  if (window.native?.panelOpen) {
    try {
      const r = await window.native.panelOpen({
        type: 'settings',
        workId: work.work?.id || '__global__',
        entityId: 'ai'
      })
      if (r?.ok) return
    } catch {
      /* 回退到主窗口设置抽屉 */
    }
  }
  ui.settingsTab = 'ai'
  ui.settingsOpen = true
}

let selTimer = null
onMounted(async () => {
  document.addEventListener('pointerdown', onGlobalPointerDown, true)
  document.addEventListener('selectionchange', syncSelection)
  selTimer = setInterval(syncSelection, 800)
  if (work.work?.id) ai.switchWork(work.work.id)
  if (!ai.loaded) {
    await ai.loadSettings().catch(() => {})
  }
  await ai.loadPresets().catch(() => {})
  nextTick(autoResizeInput)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onGlobalPointerDown, true)
  document.removeEventListener('selectionchange', syncSelection)
  if (selTimer) clearInterval(selTimer)
})
</script>

<template>
  <section
    ref="rootEl"
    class="sd-root"
    :class="{ 'is-standalone': standalone }"
    aria-label="恍然梦 · 浅眠"
    @keydown="onRootKeydown"
  >
    <!-- 顶栏：衬线身份标识 + 极简圆形玻璃微按钮 -->
    <header class="sd-head">
      <div class="sd-brand">
        <span class="sd-brand-mark" aria-hidden="true">
          <OIcon name="sparkle" :size="15" />
        </span>
        <div class="sd-brand-text">
          <div class="sd-brand-row">
            <h2 class="sd-title">恍然梦</h2>
            <span class="sd-mode-pill">浅眠</span>
          </div>
          <span v-if="standalone && work.work?.title" class="sd-book-sub">{{ work.work.title }}</span>
        </div>
      </div>

      <div class="sd-head-actions">
        <button v-if="!standalone && work.tab === 'chapters'" type="button" class="sd-icon-btn" title="正文创作" aria-label="正文创作" @click="writingOpen = true">
          <OIcon name="edit" :size="14" />
        </button>
        <button v-if="writingVisible" type="button" class="sd-icon-btn" title="阶段模型与写作 Skill" aria-label="阶段模型与写作 Skill" :disabled="ai.busy" @click="stageSettings = true">
          <OIcon name="gear" :size="14" />
        </button>
        <button
          type="button"
          class="sd-icon-btn"
          :disabled="ai.busy || !ai.chat.length"
          title="清空当前对话"
          aria-label="清空当前对话"
          @click="clearMessages"
        >
          <OIcon name="trash" :size="14" />
        </button>
        <button
          v-if="!standalone"
          type="button"
          class="sd-icon-btn"
          title="拆出为独立窗口"
          aria-label="拆出为独立窗口"
          @click="emit('split')"
        >
          <OIcon name="split" :size="14" />
        </button>
        <button
          type="button"
          class="sd-icon-btn"
          :title="standalone ? '关闭独立窗口' : '收起恍然梦-浅眠'"
          :aria-label="standalone ? '关闭独立窗口' : '收起恍然梦-浅眠'"
          @click="emit('close')"
        >
          <OIcon name="close" :size="14" />
        </button>
      </div>
    </header>

    <!-- 模块上下文与未来五阶段选材槽位条 -->
    <div class="sd-context-bar" aria-label="当前创作上下文">
      <span class="sd-ctx-chip" :title="currentModule.label + (activeEntityTitle ? ' · ' + activeEntityTitle : '')">
        <OIcon :name="currentModule.icon" :size="12" />
        <span class="sd-ctx-module">{{ currentModule.label }}</span>
        <span v-if="activeEntityTitle" class="sd-ctx-entity">{{ activeEntityTitle }}</span>
      </span>

      <span v-if="selectionLen > 0" class="sd-ctx-chip is-accent" title="已捕获正文选区，发送时自动随上下文附带">
        <OIcon name="edit" :size="11" />
        <span>已选 {{ selectionLen }} 字</span>
      </span>

      <!-- 预留给阶段一（显式选材参照 / 文风画像胶囊）的扩展插槽 -->
      <slot name="context-extra" />
    </div>

    <!-- 中区：通透对话流与五阶段功能舞台 -->
    <ShallowDraftPanel v-if="writingVisible" @close="writingOpen = false" />
    <NModal v-model:show="stageSettings" preset="card" title="阶段模型与写作 Skill" style="width:min(860px,94vw);max-height:85vh;overflow:auto">
      <StageSettings />
    </NModal>
    <div v-show="!writingVisible" ref="stageEl" class="sd-stage" role="log" aria-label="浅眠对话与协同记录" @scroll.passive="onStageScroll">
      <!-- 空态：星芒徽标 + 衬线迎宾语 + 五阶段模块引导胶囊 -->
      <div v-if="!ai.chat.length" class="sd-empty">
        <div class="sd-empty-halo" aria-hidden="true">
          <OIcon name="sparkle" :size="24" />
        </div>
        <h3 class="sd-empty-title">伏案浅眠，与君共叙</h3>
        <p class="sd-empty-desc">
          随侍当前作品，在正文、大纲、设定、人物与灵感之间轻声协作。
        </p>

        <div class="sd-starter-grid" role="group" aria-label="创作起点建议">
          <button
            v-for="chip in STARTER_CHIPS"
            :key="chip.key"
            type="button"
            class="sd-starter-chip"
            :class="{ 'is-current': work.tab === chip.key }"
            @click="applyStarter(chip)"
          >
            <span class="sd-starter-icon"><OIcon :name="chip.icon" :size="13" /></span>
            <span class="sd-starter-copy">
              <strong>{{ chip.tag }} · {{ chip.title }}</strong>
            </span>
            <OIcon name="caret-right" :size="12" class="sd-starter-arrow" />
          </button>
        </div>
      </div>

      <!-- 对话消息流 -->
      <div v-else class="sd-messages">
        <article
          v-for="msg in ai.chat"
          :key="msg.id || msg.ts"
          class="sd-msg"
          :class="msg.role === 'user' ? 'is-user' : 'is-assistant'"
        >
          <div v-if="msg.role === 'assistant'" class="sd-msg-head">
            <span class="sd-msg-sigil" aria-hidden="true"><OIcon name="sparkle" :size="12" /></span>
            <span class="sd-msg-author">恍然梦</span>
            <span v-if="msg.streaming" class="sd-msg-state">生成中</span>
            <div v-if="!msg.streaming" class="sd-msg-tools">
              <button
                type="button"
                class="sd-mini-btn"
                :title="copiedId === (msg.id || String(msg.ts)) ? '已复制' : '复制回复'"
                @click="copyMessage(msg)"
              >
                <OIcon v-if="copiedId === (msg.id || String(msg.ts))" name="check" :size="12" />
                <span v-else>复制</span>
              </button>
              <button
                type="button"
                class="sd-mini-btn"
                :disabled="ai.busy"
                title="重新生成"
                @click="ai.regenerateMessage(msg)"
              >
                <OIcon name="refresh" :size="12" />
              </button>
            </div>
          </div>

          <div
            v-if="msg.displayText ?? msg.content"
            class="sd-msg-body"
            v-html="renderChat(msg.displayText ?? msg.content)"
          ></div>

          <p v-if="msg.error" class="sd-msg-error" role="alert">{{ msg.error.message }}</p>

          <details v-if="!msg.streaming && (msg.reasoning?.rawText || msg.context?.report?.length)" class="sd-disclosure">
            <summary>参考脉络与思考过程</summary>
            <div v-if="msg.reasoning?.rawText" class="sd-disclosure-block">
              <div class="sd-disclosure-label">思考记录</div>
              <div class="sd-disclosure-text" v-html="renderChat(msg.reasoning.displayText ?? msg.reasoning.rawText)"></div>
            </div>
            <ul v-if="msg.context?.report?.length" class="sd-report-list">
              <li v-for="(line, idx) in msg.context.report" :key="idx">{{ line }}</li>
            </ul>
          </details>
        </article>
      </div>

      <!-- 预留插槽：供后续五阶段挂载写—审—修三段进度条 / 差异提案卡 / 考据卡 -->
      <slot name="stage-pipeline" />

      <!-- 流式进行中呼吸态 -->
      <div v-if="ai.busy" class="sd-live-status" role="status">
        <span class="sd-pulse-dot" aria-hidden="true"></span>
        <span>{{ ai.phase === 'assembling' ? '正在整理作品上下文…' : '恍然梦正在落笔…' }}</span>
      </div>
    </div>

    <!-- 底区：错误/未配置提示 + 悬浮磨砂输入盒 -->
    <footer v-show="!writingVisible" class="sd-compose-wrap">
      <button v-if="hasUnread" type="button" class="sd-jump-pill" @click="scrollToBottom(true)">
        <span>有新内容</span>
        <OIcon name="caret-down" :size="12" />
      </button>

      <div v-if="visibleError" class="sd-banner is-error" role="alert">
        <span class="sd-banner-text">{{ visibleError }}</span>
        <button type="button" class="sd-banner-close" aria-label="收起提示" @click="uiError = ''">
          <OIcon name="close" :size="12" />
        </button>
      </div>

      <div v-if="!ai.ready" class="sd-banner is-setup">
        <span class="sd-banner-text">配置模型服务后即可开启浅眠对话</span>
        <button type="button" class="sd-banner-link" @click="openModelSettings">
          <span>模型设置</span>
          <OIcon name="external" :size="11" />
        </button>
      </div>

      <div class="sd-composer">
        <textarea
          ref="inputEl"
          v-model="draft"
          class="sd-textarea"
          rows="2"
          :placeholder="ai.ready ? '向恍然梦描述你的想法…（Enter 发送，Shift+Enter 换行）' : '请先在设置中配置可用模型…'"
          aria-label="向恍然梦发送内容"
          @keydown="onInputKeydown"
        ></textarea>

        <div class="sd-composer-bar">
          <!-- 模型选择毛玻璃浮层 -->
          <div class="sd-model-picker">
            <button
              type="button"
              class="sd-pill-btn"
              :aria-expanded="modelMenuOpen"
              :title="ai.model || '选择模型'"
              @click="modelMenuOpen = !modelMenuOpen"
            >
              <span class="sd-model-dot" :class="{ 'is-ready': ai.ready }"></span>
              <span class="sd-pill-label">{{ shortModelName }}</span>
              <OIcon name="caret-down" :size="11" />
            </button>

            <div v-if="modelMenuOpen" class="sd-popover" role="dialog" aria-label="选择模型">
              <div class="sd-popover-head">
                <span>模型服务</span>
                <button type="button" class="sd-popover-link" @click="openModelSettings">
                  <OIcon name="gear" :size="12" />
                  <span>管理</span>
                </button>
              </div>

              <div v-if="enabledProviders.length > 1" class="sd-provider-tabs">
                <button
                  v-for="p in enabledProviders"
                  :key="p.id"
                  type="button"
                  class="sd-provider-tab"
                  :class="{ 'is-active': p.id === ai.activeProviderId }"
                  :disabled="ai.busy"
                  @click="switchProvider(p.id)"
                >
                  {{ p.name }}
                </button>
              </div>

              <div class="sd-model-list">
                <button
                  v-for="m in enabledModels"
                  :key="m.name"
                  type="button"
                  class="sd-model-item"
                  :class="{ 'is-active': m.name === ai.model }"
                  :disabled="ai.busy"
                  @click="chooseModel(m.name)"
                >
                  <span class="sd-model-name">{{ m.name }}</span>
                  <OIcon v-if="m.name === ai.model" name="check" :size="13" />
                </button>
                <div v-if="!enabledModels.length" class="sd-model-empty">
                  当前供应商暂无已启用模型
                </div>
              </div>
            </div>
          </div>

          <!-- 预留给后续五阶段快捷能力入口的插槽 -->
          <slot name="composer-tools" />

          <span class="sd-bar-spacer"></span>

          <span v-if="sessionTokenLabel" class="sd-usage-whisper">{{ sessionTokenLabel }}</span>

          <button
            v-if="ai.busy"
            type="button"
            class="sd-send-btn is-stop"
            title="停止生成"
            aria-label="停止生成"
            @click="ai.cancel()"
          >
            <span class="sd-stop-glyph" aria-hidden="true"></span>
          </button>
          <button
            v-else
            type="button"
            class="sd-send-btn"
            :disabled="!canSend"
            title="发送"
            aria-label="发送"
            @click="submit"
          >
            <OIcon name="arrow-up" :size="15" />
          </button>
        </div>
      </div>
    </footer>
  </section>
</template>
