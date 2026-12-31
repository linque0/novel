<script setup>
import { computed, onDeactivated, ref, shallowRef, triggerRef, watch, watchEffect } from 'vue'
import OIcon from '../../../OIcon.vue'
import { readerImageCount, readerImages } from '../../../../services/reader-images.js'
import ReadingViewer from './ReadingViewer.vue'
import { galleryCaption, galleryLabel, galleryPosition, galleryRange, indexGallery } from './reading-gallery.js'

const props = defineProps({
  nodes: { type: Array, required: true },
  getAllNodes: Function,
  kind: String,
  canEdit: Function,
  readonly: Boolean,
  disabled: Boolean,
  allowAdd: { type: Boolean, default: true },
  viewerOnly: Boolean
})
const emit = defineEmits(['add', 'locate', 'change'])
const expanded = ref(false)
const includeAll = ref(false)
const active = shallowRef(null)
const page = ref(0)
const pageSize = 24
const strip = ref(null)
const scanning = ref(false)
const catalog = shallowRef({ count: 0, groups: [] })
const pages = computed(() => Math.max(1, Math.ceil(catalog.value.count / pageSize)))
const tiles = computed(() => galleryRange(catalog.value, page.value * pageSize, pageSize, readerImages))
const position = computed(() => galleryPosition(catalog.value, active.value))
const showingAll = computed(() => !!props.getAllNodes && expanded.value && includeAll.value)
function editable(node) {
  return !!node && !node.deletedAt && !props.readonly && !props.disabled && (!props.canEdit || props.canEdit(node))
}
function reset() {
  active.value = null
  page.value = 0
  expanded.value = false
  includeAll.value = false
}
// 撤销会替换整行对象。同一条目保留展开状态，旧弹窗由 galleryPosition 的身份检查关闭。
watch([() => props.nodes[0]?.workId, () => props.nodes[0]?.id], reset)
onDeactivated(reset)
watch(showingAll, () => { page.value = 0 })
watch([pages, scanning], ([max, pending]) => {
  if (!pending) page.value = Math.min(page.value, max - 1)
})
watch(page, () => { if (strip.value) strip.value.scrollTop = 0 }, { flush: 'post' })
watch(position, pos => { if (pos < 0) active.value = null })

// 收起时只数本页。选择全部下级后按批次读取图片数量，换条目或收起时取消在途任务。
watchEffect(cleanup => {
  const nodes = showingAll.value ? props.getAllNodes() : props.nodes
  const index = { count: 0, groups: [] }
  let timer
  if (showingAll.value) {
    // 在同步阶段收集后续批次的响应式依赖，任何图片编辑都能使索引失效。
    for (const node of nodes) { void node.html; void node.deletedAt }
  }
  function scan(start) {
    const end = showingAll.value ? Math.min(nodes.length, start + 80) : nodes.length
    indexGallery(nodes.slice(start, end), readerImageCount, index)
    if (start === 0) catalog.value = index
    else triggerRef(catalog)
    scanning.value = end < nodes.length
    if (end < nodes.length) timer = setTimeout(() => scan(end), 16)
  }
  scan(0)
  cleanup(() => clearTimeout(timer))
})

function open(nodeId, index) {
  const group = catalog.value.groups.find(g => g.node.id === nodeId)
  const node = group?.node || props.nodes.find(n => n.id === nodeId)
  if (!node || node.deletedAt) return false
  if (!group) includeAll.value = false
  const item = readerImages(node)[index]
  if (!item) return false
  active.value = item
  return true
}
function step(delta) {
  const total = catalog.value.count
  if (position.value < 0 || total < 2) return
  const next = (position.value + delta + total) % total
  const [item] = galleryRange(catalog.value, next, 1, readerImages)
  if (item) active.value = item
}
function commit(item, patch) {
  if (item !== active.value || position.value < 0 || !editable(item.node)) return
  active.value = null
  emit('change', item, patch)
}
function locate(item) {
  if (galleryPosition(catalog.value, item) < 0) return
  active.value = null
  emit('locate', item)
}
defineExpose({ open })
</script>

<template>
  <section v-if="!viewerOnly && (catalog.count || allowAdd || getAllNodes)" class="reading-gallery"
    :class="{ expanded }" aria-label="插图图集">
    <div class="rg-bar">
      <button type="button" class="rg-toggle" :aria-expanded="expanded" @mousedown.prevent @click="expanded = !expanded">
        <OIcon name="image" :size="15" /> 图集
        <span class="rg-count">{{ catalog.count }}{{ scanning ? '+' : '' }}</span>
        <OIcon :name="expanded ? 'caret-down' : 'caret-right'" :size="13" />
      </button>
      <div v-if="expanded && getAllNodes" class="rg-scope" role="group" aria-label="图集范围">
        <button type="button" :aria-pressed="!includeAll" @click="includeAll = false">当前阅读页</button>
        <button type="button" :aria-pressed="includeAll" @click="includeAll = true">包含所有下级</button>
      </div>
      <button v-if="allowAdd && !readonly" type="button" class="rg-add" :disabled="!editable(nodes[0])"
        :title="kind === 'mubu' ? '为当前主条目添加图片' : '为当前大纲添加图片'"
        @mousedown.prevent @click="emit('add')"><OIcon name="plus" :size="14" /> 添加图片</button>
    </div>
    <template v-if="expanded">
      <div v-if="catalog.count" ref="strip" class="rg-tiles">
        <div v-for="item in tiles" :key="item.id + ':' + item.index" class="rg-tile">
          <button class="rg-view" type="button" :aria-label="(item.hidden ? '管理隐藏图片 ' : '放大查看 ') + galleryCaption(item)"
            :title="item.hidden ? '此处图片已隐藏' : item.alt || galleryCaption(item)" @click="open(item.id, item.index)">
            <span v-if="item.hidden">已隐藏</span>
            <img v-else-if="item.src" referrerpolicy="no-referrer" :src="item.src" loading="lazy" decoding="async" :alt="item.alt || '插图'" draggable="false" />
            <span v-else>暂无缩略图</span>
          </button>
          <button type="button" class="rg-locate" :title="'定位原文 · ' + galleryCaption(item)"
            :aria-label="'定位原文 · ' + galleryCaption(item)" @click="locate(item)">
            <span>{{ galleryLabel(item.node) }}</span><small>第 {{ item.index + 1 }} 张</small><OIcon name="map-pin" :size="13" />
          </button>
        </div>
      </div>
      <span v-if="scanning || !catalog.count" role="status" class="rg-status">{{ scanning ? '正在查找下级配图…' : '暂无配图' }}</span>
      <div v-if="pages > 1 && page < pages" class="rg-pages">
        <button type="button" :disabled="page === 0" aria-label="上一页图片" @click="page--"><OIcon name="back" :size="14" /></button>
        <span>{{ page + 1 }} / {{ pages }}</span>
        <button type="button" :disabled="page + 1 === pages" aria-label="下一页图片" @click="page++"><OIcon name="arrow-right" :size="14" /></button>
      </div>
    </template>
  </section>
  <ReadingViewer v-if="active" :item="active" :position="position" :count="catalog.count"
    :editable="editable(active.node)" :show-locate="!viewerOnly" @close="active = null"
    @step="step" @locate="locate" @change="commit" />
</template>

<style scoped>
.reading-gallery {
  container: reading-gallery / inline-size;
  margin-block: 8px 0;
  min-width: 0;
  flex: none;
  color: var(--panel-muted);
  font-size: 12px;
  line-height: 1.45;
  font-variant-numeric: tabular-nums;
}
.reading-gallery button {
  appearance: none;
  background: none;
  font: inherit;
  color: inherit;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 4px 7px;
  min-height: 28px;
  border: 0;
  border-radius: 7px;
  cursor: pointer;
}
.reading-gallery button:disabled { opacity: .5; cursor: default }
.reading-gallery button:enabled:hover { color: var(--panel-ink); background: var(--panel-hover) }
.reading-gallery button:focus-visible { outline: 2px solid var(--panel-accent); outline-offset: -2px }
.rg-bar, .rg-scope, .rg-pages { display: flex; align-items: center; flex-wrap: wrap; gap: 3px 8px }
.rg-count { color: var(--panel-quiet) }
.rg-add { margin-inline-start: auto }
.rg-scope { padding: 2px; gap: 0; border: 1px solid var(--panel-line); border-radius: 18px }
.rg-scope button { padding: 3px 9px; border-radius: 16px; min-height: 24px }
.rg-scope button[aria-pressed="true"] { background: var(--panel-active); color: var(--panel-accent) }
.rg-tiles {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(124px, 100%), 1fr));
  gap: 8px 12px;
  padding-block: 8px;
  max-height: clamp(154px, 27vh, 272px);
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.rg-tile { min-width: 0; display: flex; flex-direction: column }
.rg-tile .rg-view {
  box-sizing: border-box;
  height: 84px;
  padding: 0;
  background: var(--panel-hover);
  border: 1px solid var(--panel-line);
  overflow: hidden;
  border-radius: 9px;
}
.rg-tile .rg-view:hover { border-color: var(--panel-accent) }
.rg-view img { width: 100%; height: 100%; object-fit: cover }
.rg-tile .rg-locate { display: flex; padding: 4px 2px; font-size: 11px; color: var(--panel-quiet) }
.rg-locate span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left }
.rg-locate small { flex: none; font: inherit }
.rg-status { display: block; padding: 5px 8px; color: var(--panel-quiet) }
.rg-pages { justify-content: center }
@container reading-gallery (max-width: 410px) {
  .rg-scope { order: 1; flex-basis: 100%; border-radius: 10px; border: 0; padding: 0 }
}
</style>
