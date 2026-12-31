<script setup>
import { computed, onActivated, onBeforeUnmount, onDeactivated, ref, watch } from 'vue'
import { useUiStore } from '../../../../stores/ui'
import { useWorkStore } from '../../../../stores/work'
import { targetById, previewFor, jumpTo, findReferences, parseTarget } from '../../../../services/doublelinks'
import { readerImages } from '../../../../services/reader-images.js'
import { doublelinkTitle } from '../../../../services/doublelink-titles.js'
import { consumePreviewEscape } from '../../../../services/writing-preview.js'
import LoreReadingPart from './LoreReadingPart.vue'
import ReadingGallery from '../reading/ReadingGallery.vue'
import OIcon from '../../../OIcon.vue'

const props = defineProps({ peek: Object, reader: Boolean, docked: Boolean, dockTarget: Object, beforeOpen: Function })
const emit = defineEmits(['link-click', 'update:peek', 'open-detail'])
const ui = useUiStore(), work = useWorkStore()
// 大纲使用自己的临时状态，避免影响后台缓存的设定工作区。
const peek = computed({
  get: () => props.peek === undefined ? ui.lorePeek : props.peek,
  set: value => {
    if (props.peek === undefined) ui.lorePeek = value
    else emit('update:peek', value)
  }
})
const entry = computed(() => {
  const n = peek.value?.kind === 'mubu' && work.mubuIndex.byId.get(peek.value.id)
  return n && n.workId === work.work?.id ? n : null
})
const target = computed(() => {
  const t = peek.value
  if (!t || !work.work?.id || work.work.deletedAt) return null
  if (t.kind !== 'mubu') return targetById(t.kind, t.id)
  return entry.value && { kind: 'mubu', id: t.id, title: doublelinkTitle('mubu', entry.value, work) }
})
const preview = computed(() => {
  if (!entry.value) return target.value && previewFor(target.value)
  const path = work.mubuPath(entry.value.id).slice(0, -1)
  return { kindLabel: '设定', meta: path.map(n => n.text?.slice(0, 16) || '（空）').join(' / ') }
})
const heading = computed(() => {
  const t = target.value
  if (!t) return peek.value?.title || '目标不存在'
  if (t.kind === 'olnode') return work.olnodes.find(n => n.id === t.id)?.title || t.title.slice(0, 36)
  return t.title
})
const children = computed(() => entry.value ? work.mubuChildren(entry.value.id) : [])
const relations = computed(() => entry.value ? work.loreLinksOf('mubu', entry.value.id) : [])
const busy = ref(false), references = ref(null), limit = ref(16)
const referenceCount = computed(() => references.value?.length ?? findReferences(target.value).length)
const visibleChildren = computed(() => children.value.slice(0, limit.value))
const gallery = ref(null)
const outline = computed(() => target.value?.kind === 'olnode'
  ? work.olnodes.find(n => n.id === target.value.id && !n.deletedAt && n.workId === work.work?.id)
  : null)
const previewNodes = computed(() => {
  if (entry.value) return [entry.value, ...visibleChildren.value]
  return outline.value ? [outline.value] : []
})
const outlinePictures = computed(() => outline.value ? readerImages(outline.value).filter(item => !item.hidden && item.src) : [])
function viewPicture(id, index) { gallery.value?.open(id, index) }
function showReferences() {
  references.value = findReferences(target.value).map(({ kind, id, title, path }) => ({
    kind, id, title: title?.slice(0, 80) || '未命名', path
  }))
}
function close() { peek.value = null }
function escape(e) {
  if (e.key === 'Escape' && !ui.searchOpen && !ui.loreRelationPanel && !document.querySelector('dialog.reading-viewer[open]') &&
      consumePreviewEscape(e, document)) close()
}
watch(peek, (value, _, cleanup) => {
  limit.value = 16
  references.value = null
  if (!value) return
  document.addEventListener('keydown', escape, true)
  cleanup(() => document.removeEventListener('keydown', escape, true))
}, { immediate: true })
let active = true
onActivated(() => { active = true })
onDeactivated(() => {
  active = false
  if (peek.value) close()
})
onBeforeUnmount(() => { active = false })
function followLink(event) {
  if (event.target.tagName === 'IMG') return
  const link = event.target.closest?.('[data-dl-target]')
  if (!link) return
  emit('link-click', event)
  if (event.defaultPrevented) return
  const t = parseTarget(link.dataset.dlTarget)
  if (!t) return
  event.preventDefault()
  event.stopPropagation()
  peek.value = { ...t, title: link.dataset.dlTitle || link.textContent }
}
async function enter() {
  const t = target.value
  if (!t || busy.value || !work.work?.id) return
  const request = peek.value, owner = work.work, source = work.tab
  const sourceNode = work.selOlnodeId
  const isCurrent = () => active && request === peek.value && owner === work.work && source === work.tab &&
    (source !== 'outline' || sourceNode === work.selOlnodeId)
  busy.value = true
  try {
    if (props.beforeOpen && !await props.beforeOpen()) return
    if (!isCurrent() || !target.value) return
    if (props.reader && source === 'lore' && t.kind === 'mubu') {
      emit('open-detail', t.id)
      close()
      return
    }
    // 不修改选中项或强制切页。交给既有保存、窗口锁、目标存活校验，失败保留预览。
    const opened = await jumpTo({ ...t, workId: owner.id }, { reader: props.reader, isCurrent })
    if (opened && request === peek.value) close()
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Teleport :to="dockTarget || 'body'" :disabled="docked && !dockTarget">
    <aside v-if="peek" class="lore-peek-panel" :class="{ docked }" :role="docked ? 'complementary' : 'dialog'"
      :aria-label="'侧边查看 ' + heading" @click.capture="followLink">
      <header>
        <span><OIcon name="expand" :size="13" /> 侧边查看</span>
        <button class="lore-icon" aria-label="关闭侧边查看" @click="close"><OIcon name="close" :size="14" /></button>
      </header>
      <div :key="peek.kind + ':' + peek.id" class="lore-peek-scroll">
        <small>{{ preview?.meta || preview?.kindLabel }}</small>
        <template v-if="target">
          <template v-if="entry">
            <LoreReadingPart :node="entry" heading compact @preview="viewPicture" />
            <div v-for="n in visibleChildren" :key="n.id" class="lore-peek-child">
              <button :aria-label="'侧边进入' + n.text" @click="peek = { kind: 'mubu', id: n.id, title: n.text }">•</button>
              <LoreReadingPart :node="n" compact @preview="viewPicture" />
            </div>
            <button v-if="children.length > limit" class="peek-link" @click="limit += 16">查看更多子项</button>
            <template v-if="reader">
              <button v-for="r in relations" :key="r.linkId" class="peek-link"
                @click="peek = { kind: r.otherKind, id: r.otherId, title: r.otherTitle }">
                <small>{{ r.label }}</small><span>{{ r.otherTitle }}</span>
              </button>
            </template>
          </template>
          <template v-else>
            <h2>{{ heading }}</h2>
            <p v-if="preview?.body && preview.body.trim() !== heading.trim()">{{ preview.body }}</p>
            <div v-if="outlinePictures.length" class="peek-pictures">
              <button v-for="item in outlinePictures" :key="item.index" type="button"
                :aria-label="'放大查看第 ' + (item.index + 1) + ' 张插图'" @click="viewPicture(item.id, item.index)">
                <img referrerpolicy="no-referrer" :src="item.src" :alt="item.alt || '插图'" draggable="false" decoding="async" loading="lazy" />
              </button>
            </div>
          </template>
          <div class="lore-peek-refcount">
            <!-- 反链需要扫描正文。速查期间按需加载，避免作者继续写大纲时逐字重扫。 -->
            <button v-if="reader && !references" @click="showReferences">查看反向引用</button>
            <template v-else>{{ referenceCount }} 处内容引用</template>
            <span v-if="entry"> · {{ relations.length }} 条设定关系</span>
          </div>
          <template v-if="references">
            <button v-for="s in references" :key="s.kind + ':' + s.id" class="peek-link"
              @click="peek = { kind: s.kind, id: s.id, title: s.title }">
              <small>{{ s.path }}</small><span>{{ s.title }}</span>
            </button>
          </template>
        </template>
        <template v-else>
          <h2>{{ heading }}</h2>
          <p>目标节点已删除。撤销删除或从回收站恢复后，原链接会重新可用。</p>
        </template>
      </div>
      <footer>
        <button class="lore-btn primary" :disabled="!target || busy" @click="enter">
          <OIcon name="arrow-right" :size="13" />
          {{ !reader ? '进入此节点' : target?.kind === 'mubu' ? '打开完整条目' : target?.kind === 'olnode' ? '打开大纲文本' : '打开完整内容' }}
        </button>
      </footer>
    </aside>
  </Teleport>
  <ReadingGallery v-if="peek && previewNodes.length" ref="gallery" :nodes="previewNodes" viewer-only readonly />
</template>

<style scoped>
:global(body:has(.lore-peek-panel.docked) .lore-head-actions) { visibility: visible; }
.lore-peek-panel.docked {
  position: static; z-index: auto; flex: 1; width: 100%; max-width: none; height: 100%; min-height: 0;
  border: none; border-radius: 0; background: transparent; box-shadow: none; animation: none;
}
.docked .lore-peek-scroll, .docked > footer { padding: 16px; }
.docked .lore-peek-scroll h2 { font-size: 20px; }
.docked > footer > button { flex: 1; justify-content: center; }
.lore-peek-scroll :deep(img) { max-width: 100%; height: auto; }
.peek-pictures { display: flex; flex-wrap: wrap; gap: 6px; margin-block: 10px }
.peek-pictures button { display: flex; border: 0; padding: 0; cursor: zoom-in }
.peek-pictures img { width: 88px; height: 68px; border-radius: 5px; object-fit: cover }
.lore-peek-scroll > :deep(.peek-prose) { margin-block: 12px; font-size: 14px; line-height: 1.9; overflow-wrap: anywhere; }
.peek-link { display: flex; align-items: baseline; gap: 8px; width: 100%; padding: 7px 0; text-align: left; font-size: 13px; }
.peek-link small { color: var(--ink-faint); max-width: 40%; }
.peek-link span, .peek-link small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.peek-link:hover, .lore-peek-refcount button:hover { text-decoration: underline; }
</style>
