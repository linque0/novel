<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, toRaw, watch } from 'vue'
import { useWorkStore } from '../stores/work'
import { useUiStore } from '../stores/ui'
import { getActiveEditor } from '../services/annotations'
import { KIND_LABEL } from '../services/doublelinks'
import { findTermOccurrences } from '../services/chapter-search.js'
import { resolveReference } from '../services/global-search.js'
import { unavailableReason } from '../services/search-navigation.js'
import { bindWritingPreview, captureWritingOrigin, consumePreviewEscape, referenceChoices, returnToWriting } from '../services/writing-preview.js'
import { isPopped } from '../services/panelwindows.js'

const props = defineProps({ panel: String, hovering: Boolean })
const work = useWorkStore()
const ui = useUiStore()
const writing = computed(() => work.tab === 'chapters' && !!work.activeChapter && !ui.readMode)
const target = shallowRef(null)
const current = computed(() => resolveReference(work, target.value))
const history = shallowRef([])
const opening = ref(false)
const fromSearch = ref(false)
const root = ref(null), page = ref(null), marker = ref(null)
const media = window.matchMedia('(max-width: 960px)')
const narrow = ref(media.matches)
const resize = () => { narrow.value = media.matches }
const blocked = computed(() => unavailableReason(current.value, props.panel, (type, id) => isPopped(work, type, id)))
const picker = ref(''), filter = ref(''), input = ref(null)
const choices = computed(() => picker.value ? referenceChoices(work, current.value, picker.value, filter.value) : [])
const sections = { chapter: '前文', character: '人物', mubu: '设定' }
let origin = null, trigger = null, unbind
const editor = () => toRaw(getActiveEditor())

function remember() {
  trigger = document.activeElement
  if (!writing.value) return
  const ed = editor()
  if (!ed || ed.isDestroyed) return
  const owner = window.__ns?.editorTarget
  if (owner && (owner.workId !== work.work?.id || owner.chapterId !== work.selChapterId)) return
  const dom = ed.view.dom
  const host = dom.closest('.crimson-page')?.querySelector('.rich-inner') || dom.closest('.rich-host')
  origin = captureWritingOrigin(work, ed, host)
}

const passage = computed(() => {
  const item = current.value
  if (!item) return null
  const { body, terms, anchor } = item
  const hit = anchor || findTermOccurrences(body, terms)[0]
  if (!hit) return { before: body || '（暂无内容）' }
  const end = hit.start + hit.term.length
  return { before: body.slice(0, hit.start), match: body.slice(hit.start, end), after: body.slice(end) }
})

async function display(next, scrollTop) {
  picker.value = ''
  target.value = next
  await nextTick()
  if (target.value !== next || ui.searchOpen || !page.value) return
  root.value?.focus({ preventScroll: true })
  const box = page.value
  box.scrollTop = scrollTop ?? (marker.value ? marker.value.offsetTop - box.clientHeight / 3 : 0)
}

function show(next) {
  // 旧大纲没有可编辑的画布节点。独立窗也只能编辑自己的模块。
  if (!writing.value && !next.readOnly && !props.panel &&
      !(next.kind === 'outline' && resolveReference(work, next)?.readOnly)) return false
  if (!writing.value && props.panel && !next.readOnly) {
    const item = resolveReference(work, next)
    if (!unavailableReason(item, props.panel)) return false
  }
  if (opening.value) return true
  if (target.value) history.value = [...history.value.slice(-15), { item: target.value, top: page.value?.scrollTop }]
  else if (!origin) remember()
  if (ui.searchOpen) fromSearch.value = true
  display(next)
  ui.searchOpen = false
  return true
}

function back() {
  const last = history.value.at(-1)
  history.value = history.value.slice(0, -1)
  if (last) display(last.item, last.top)
}

function clear() {
  target.value = null
  history.value = []
  picker.value = ''
  fromSearch.value = false
  opening.value = false
  origin = trigger = null
}

async function close() {
  const saved = origin, previous = trigger
  clear()
  await nextTick()
  if (target.value || ui.searchOpen) return
  if (!saved) {
    if (previous?.isConnected) previous.focus({ preventScroll: true })
    return
  }
  const status = returnToWriting(saved, work, editor(), ui.readMode || isPopped(work, 'chapter', saved.chapterId))
  if (status === 'readonly') window.$msg?.warning('原章节当前只读，未恢复选区。')
  if (status === 'changed') window.$msg?.info('原文或编辑位置已变化，已保留当前选区。')
}

async function edit() {
  if (blocked.value || opening.value) return
  const requested = target.value
  opening.value = true
  try {
    const opened = await work.navTo(requested, { isCurrent: () => target.value === requested })
    if (opened && target.value === requested) clear()
  } finally {
    if (target.value === requested) opening.value = false
  }
}

function togglePicker(kind) {
  picker.value = picker.value === kind ? '' : kind
  filter.value = ''
  if (picker.value) nextTick(() => input.value?.focus({ preventScroll: true }))
}

function onKey(e) {
  if (!target.value || ui.searchOpen || props.hovering || e.target?.closest?.('.n-modal, .n-dialog, .n-dropdown-menu')) return
  if (consumePreviewEscape(e, document)) {
    if (picker.value) {
      picker.value = ''
      root.value?.focus({ preventScroll: true })
    } else close()
  }
  if (e.key !== 'Tab' || !narrow.value || !root.value) return
  const controls = root.value.querySelectorAll('button:not(:disabled), input, [tabindex="0"]')
  const first = controls[0], last = controls[controls.length - 1]
  if (e.shiftKey ? e.target === first || e.target === root.value : e.target === last) {
    e.preventDefault()
    const destination = e.shiftKey ? last : first
    destination?.focus()
  }
}

watch(() => work.work?.id, clear, { flush: 'sync' })
watch([() => work.tab, () => work.selChapterId, () => ui.readMode], () => {
  if (target.value && !opening.value) clear()
})
watch(() => ui.searchOpen, open => {
  // 在搜索框取得焦点前取快照，在搜索和旁查之间往返始终沿用同一份原句。
  if (open && !target.value) remember()
  if (!open && !target.value) origin = trigger = null
  if (!open && target.value) nextTick(() => root.value?.focus({ preventScroll: true }))
}, { flush: 'sync' })

onMounted(() => {
  unbind = bindWritingPreview(work, show)
  media.addEventListener('change', resize)
  window.addEventListener('keydown', onKey, true)
})
onBeforeUnmount(() => {
  unbind?.()
  media.removeEventListener('change', resize)
  window.removeEventListener('keydown', onKey, true)
  clear()
})
</script>

<template>
  <Teleport to="body">
    <div v-if="target" v-show="!ui.searchOpen" class="reference-layer" :class="{ drawer: narrow }" @click.self="close">
      <aside ref="root" data-editor-preview tabindex="-1" :role="narrow ? 'dialog' : 'complementary'"
        :aria-modal="narrow || undefined" aria-label="只读旁查" class="reference-sheet">
        <header>
          <strong>只读旁查</strong>
          <button v-if="history.length" type="button" :disabled="opening" @click="back">上条资料</button>
          <button v-if="fromSearch" type="button" :disabled="opening" @click="ui.searchOpen = true">搜索结果</button>
          <button class="dismiss" type="button" aria-label="关闭旁查" title="关闭旁查 (Esc)" @click="close">×</button>
        </header>
        <nav v-if="writing" aria-label="切换旁查资料">
          <button v-for="(label, kind) in sections" :key="kind" type="button" :disabled="opening"
            :aria-expanded="picker === kind" @click="togglePicker(kind)">{{ label }}</button>
        </nav>
        <div v-if="picker" class="chooser">
          <input ref="input" v-model="filter" :aria-label="'查找' + sections[picker]" :placeholder="picker === 'chapter' ? '按章名查找，前文优先' : '输入名称或标签查找'">
          <div class="choices">
            <button v-for="item in choices" :key="item.id" type="button" @click="show(item)">
              <small v-if="item.related">相关</small>{{ item.title }}
            </button>
            <p v-if="!choices.length">没有匹配的资料</p>
          </div>
        </div>
        <article ref="page" tabindex="0" aria-label="资料内容">
          <template v-if="current">
            <small>{{ KIND_LABEL[current.kind] }} · {{ current.path }}</small>
            <h2>{{ current.title }}</h2>
            <p class="passage">{{ passage.before }}<mark v-if="passage.match" ref="marker">{{ passage.match }}</mark>{{ passage.after }}</p>
          </template>
          <p v-else role="alert">{{ blocked }}</p>
        </article>
        <small v-if="current && blocked" role="status">{{ blocked }}</small>
        <footer>
          <button type="button" @click="close">{{ writing ? '返回原句' : '关闭旁查' }}</button>
          <button v-if="current && !blocked" class="to-edit" type="button" :disabled="opening" @click="edit">
            {{ opening ? '正在打开…' : '到这里编辑' }}
          </button>
        </footer>
      </aside>
    </div>
  </Teleport>
</template>

<style scoped>
.reference-layer {
  position: fixed; inset: 0; pointer-events: none; z-index: 1900; color: var(--text);
  display: flex; justify-content: flex-end; padding: 60px 14px 14px; box-sizing: border-box;
}
.reference-sheet {
  pointer-events: auto; display: flex; flex-direction: column; gap: 12px; box-sizing: border-box;
  width: clamp(336px, 30vw, 460px); max-width: 100%; padding: 14px; background: var(--bg-panel);
  border: 1px solid var(--border); border-radius: 10px; box-shadow: var(--shadow-pop, var(--shadow));
  overflow-wrap: anywhere; outline: none; -webkit-app-region: no-drag;
}
.drawer { padding: 0; pointer-events: auto; background: rgb(0 0 0 / 30%); }
.drawer .reference-sheet { width: min(100%, 460px); border-radius: 0; }
header, nav, footer { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 13px; }
header strong { margin-right: auto; }
footer { justify-content: space-between; }
button, input {
  font: inherit; color: inherit; background: transparent; border: 1px solid var(--border);
  border-radius: 6px; padding: 6px 10px;
}
button { cursor: pointer; }
button:hover, button[aria-expanded=true] { color: var(--accent); background: var(--bg-hover); }
button:disabled { opacity: .6; cursor: wait; }
button:focus-visible, input:focus-visible, article:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.dismiss { border: 0; font-size: 20px; line-height: 1; }
.to-edit { color: var(--accent); border-color: currentColor; }
nav button { flex: 1; }
.chooser { font-size: 13px; }
input { width: 100%; box-sizing: border-box; }
.choices { max-height: 22vh; overflow: auto; overscroll-behavior: contain; }
.choices button { width: 100%; text-align: left; border: none; }
.choices small { color: var(--accent); padding-right: 8px; }
article {
  position: relative; padding: 12px; flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain;
  background: var(--bg-editor); border-radius: 6px; user-select: text;
}
small { color: var(--text-dim); font-size: 12px; }
h2 { margin: 8px 0 12px; font-size: 18px; line-height: 1.5; }
.passage { white-space: pre-wrap; line-height: 1.85; margin: 0; }
mark { background: var(--accent-soft, var(--bg-hover)); color: var(--accent); font-weight: 700; }
@media (max-height: 490px) {
  .reference-layer { padding-block: 0; }
  .reference-sheet { gap: 6px; padding: 8px; overflow-y: auto; }
  article { min-height: 90px; }
}
</style>
