<!-- 阅读页文字保持只读，插图归属对应的节点。叶子段落和多层条目共用历史导航。 -->
<script setup>
import { readingSections } from './lore-reader.js'
import { readerImageAccept } from '../../../../services/reader-images.js'
import { useLoreReadingImages } from './useLoreReadingImages.js'
import LoreReadingPart from './LoreReadingPart.vue'
import ReadingGallery from '../reading/ReadingGallery.vue'
import ReadingThumb from '../reading/ReadingThumb.vue'
import { computed, ref } from 'vue'
import OIcon from '../../../OIcon.vue'
import LoreRelRows from '../../../LoreRelRows.vue'
import LoreWeightIcon from '../../../LoreWeightIcon.vue'
import { kindOf } from './lore-kinds.js'
import { entryWeightMeta } from '../../../../services/lore-weights.js'
import { useWorkStore } from '../../../../stores/work'
import { useUiStore } from '../../../../stores/ui'
import { useLoreOutlineReferences } from './useOutlineLoreTargets.js'
import { tagColor } from '../../../../services/tagcolors'

const emit = defineEmits(['locate', 'map', 'open', 'tag'])
const work = useWorkStore()
const ui = useUiStore()

const hoverLink = ref(null)

const node = computed(() => work.mubuIndex.byId.get(ui.loreActiveId))
const outlineRefs = useLoreOutlineReferences(node, work)
const entries = computed(() => (node.value ? work.loreLinksOf('mubu', node.value.id) : []))
const children = computed(() => node.value ? work.mubuChildren(node.value.id) : [])
const sections = computed(() => readingSections(children.value, id => work.mubuChildren(id)))
const kids = computed(() => sections.value.branches)
const proseList = computed(() => sections.value.paragraphs)
const {
  reader, gallery, fileInput, pageNodes, descendants, getAllNodes,
  busy, selectedId, dragId, canEdit, choose, selectPart, onFiles, onPaste, onDrag, onDrop, change, locate, onKey
} = useLoreReadingImages(work, ui, node, proseList, emit)
function preview(id, index) {
  gallery.value?.open(id, index)
}
function tagStyle(t) {
  const c = tagColor(t)
  return {
    color: c,
    borderColor: `color-mix(in srgb, ${c} 42%, transparent)`,
    background: `color-mix(in srgb, ${c} 9%, transparent)`
  }
}
function goTo(id) {
  if (id) emit('open', id)
}
function pickRel(e) {
  if (e) ui.lorePeek = { kind: e.otherKind, id: e.otherId, title: e.otherTitle }
}
function onHoverRel(e) {
  hoverLink.value = e ? e.linkId : null
}
function openRelPanel() {
  if (!node.value) return
  ui.loreRelationPanel = { kind: 'mubu', id: node.value.id, x: Math.max(8, window.innerWidth / 2 - 170), y: 110 }
}
function addChild() {
  const n = node.value
  if (!n) return
  work.mubuCheckpoint()
  const row = work.mubuAdd(n.id, null, '新节点')
  if (row) goTo(row.id)
}
</script>

<template>
  <div v-if="node" class="lore-detail">
    <div class="lore-detail-main">
      <div ref="reader" class="lore-detail-reader" tabindex="0" aria-label="条目正文"
        @paste="onPaste" @keydown="onKey" @drop.prevent="dragId = null" @dragend="dragId = null">
        <article class="lore-detail-article">
          <input ref="fileInput" class="reader-image-input" type="file" hidden multiple :accept="readerImageAccept" @change="onFiles" />
          <div class="read-owner" :data-read-part="node.id"
            :class="{ 'read-target': selectedId === node.id, 'read-dropping': dragId === node.id }"
            @click="selectPart($event, node)" @dragover="onDrag($event, node)"
            @dragleave="dragId = null" @drop.stop.prevent="onDrop($event, node)">
            <div class="lore-detail-menu">
              <div class="lore-detail-context">
                <OIcon :name="kindOf(node).icon" :size="13" />
                {{ kindOf(node).label }}
                <span v-if="children.length">{{ children.length }} 个子节点 · {{ descendants.length }} 个后代节点</span>
                <span v-if="work.mubuEntryWeight(node) !== 'standard'" class="lore-weight-pill" :class="`is-${work.mubuEntryWeight(node)}`">
                  <LoreWeightIcon :weight="work.mubuEntryWeight(node)" :size="12" />
                  {{ entryWeightMeta(work.mubuEntryWeight(node)).label }}
                </span>
              </div>
              <div class="lore-detail-menu-actions">
                <button class="lore-icon read-main-add" type="button" title="给当前条目添加图片（也可点击标题后粘贴）"
                  aria-label="给当前条目添加图片" :disabled="busy || !canEdit(node)" @click="choose(node)">
                  <OIcon name="image" :size="15" />
                </button>
                <button class="lore-icon" type="button" title="查看层级导图" aria-label="查看层级导图" @click="emit('map')"><OIcon name="container" :size="14" /></button>
                <button class="lore-icon" type="button" title="在节点大纲中定位并编辑" aria-label="定位并编辑" @click="emit('locate', node.id)"><OIcon name="edit" :size="13" /></button>
                <button class="lore-icon" type="button" title="添加关联关系" @click="openRelPanel"><OIcon name="link" :size="13" /></button>
              </div>
            </div>
            <LoreReadingPart :node="node" heading @preview="preview">
              <div v-if="(node.tags || []).length" class="lore-detail-tags">
                <button v-for="t in node.tags" :key="t" class="lore-detail-tag" type="button" :style="tagStyle(t)" :title="`筛选标签「${t}」`" @click="emit('tag', t)">
                  <LoreWeightIcon v-if="work.mubuTagWeight(t) !== 'standard'" :weight="work.mubuTagWeight(t)" :size="11" />
                  {{ t }}
                </button>
              </div>
            </LoreReadingPart>
          </div>
          <div :class="{ 'read-dropping': dragId === node.id }" @click="selectPart($event, node)"
            @dragover="onDrag($event, node)" @dragleave="dragId = null" @drop.stop.prevent="onDrop($event, node)">
            <ReadingGallery ref="gallery" kind="mubu" :nodes="pageNodes" :get-all-nodes="getAllNodes"
              :disabled="busy" :readonly="!canEdit(node)" :can-edit="canEdit"
              @add="choose(node)" @change="change" @locate="locate" />
          </div>
          <div v-for="p in proseList" :key="p.id" class="lore-detail-childprose" :data-read-part="p.id"
            :class="{ 'read-target': selectedId === p.id, 'read-dropping': dragId === p.id }"
            @click="selectPart($event, p)" @dragover="onDrag($event, p)"
            @dragleave="dragId = null" @drop.stop.prevent="onDrop($event, p)">
            <button type="button" class="lore-icon read-paragraph" title="打开此段所属条目" aria-label="打开此段所属条目" @click="goTo(p.id)"><OIcon name="caret-right" :size="14" /></button>
            <button type="button" class="lore-icon read-part-add" title="给这段添加图片（也可点击段落后粘贴）"
              aria-label="给这段添加图片" :disabled="busy || !canEdit(p)" @click="choose(p)">
              <OIcon name="image" :size="14" />
            </button>
            <LoreReadingPart :node="p" @preview="preview" />
          </div>

          <section v-if="outlineRefs.length" class="lore-detail-section">
            <h3 class="lore-detail-section-head">大纲引用 <small>{{ outlineRefs.length }}</small></h3>
            <button v-for="item in outlineRefs" :key="item.id" class="reader-outline-ref" type="button"
              :title="item.excerpt || item.title" @click="ui.lorePeek = { kind: item.kind, id: item.id, title: item.title }">
              <OIcon name="link" :size="13" /><span>{{ item.title }}</span><OIcon name="caret-right" :size="13" />
            </button>
          </section>
          <section class="lore-detail-section">
            <h3 class="lore-detail-section-head">
              关联关系 <small>{{ entries.length }}</small>
              <button class="lore-icon" type="button" title="添加关联关系" @click="openRelPanel"><OIcon name="plus" :size="12" /></button>
            </h3>
            <div class="lore-detail-relgrid">
              <LoreRelRows
                v-if="entries.length"
                :entries="entries"
                :hover-link="hoverLink"
                @pick="pickRel"
                @hover="onHoverRel"
              />
              <p v-else class="lore-detail-tiny" title="点右上「＋」，或在条目编写里右键「设置关系…」">尚未建立关联关系</p>
            </div>
          </section>

          <section class="lore-detail-section">
            <h3 class="lore-detail-section-head">
              分支与子条目 <small>{{ kids.length }}</small>
              <button class="lore-icon" type="button" title="添加子条目" @click="addChild"><OIcon name="plus" :size="12" /></button>
            </h3>
            <p v-if="!kids.length" class="lore-detail-tiny">{{ proseList.length ? `直属的 ${proseList.length} 个条目已在正文中展示` : '没有更深的条目层级' }}</p>
            <div v-for="k in kids" :key="k.id" class="lore-detail-child">
              <span class="lore-detail-child-no">{{ k.no }}</span>
              <ReadingThumb :node="work.mubuIndex.byId.get(k.id)" />
              <button type="button" :title="k.text" @click="goTo(k.id)">
                <strong>{{ k.text }}</strong>
                <p>{{ k.desc || '暂无内容' }}</p>
              </button>
              <OIcon name="caret-right" :size="12" />
            </div>
          </section>
        </article>
      </div>
    </div>
  </div>
</template>

<style scoped>
.lore-detail .lore-detail-reader {
  padding: clamp(18px, 2.2vw, 32px) clamp(24px, 4.2vw, 64px) 56px;
  scrollbar-gutter: stable;
}
.lore-detail .lore-detail-article { max-width: min(46em, 820px); font-size: 16px; overflow-wrap: anywhere }
.lore-detail :deep(.lore-detail-title) { margin: 8px 0 16px; font-size: clamp(23px, 2vw, 30px); line-height: 1.45 }
.lore-detail .lore-detail-menu { margin-bottom: 10px }
.lore-detail .lore-detail-context { flex-wrap: wrap; row-gap: 2px }
.lore-detail .lore-detail-tags { margin-bottom: 20px }
.lore-detail :deep(.lore-detail-body) { font-size: 1em; line-height: 1.95 }
.lore-detail .lore-detail-childprose { margin: 12px 0; padding-right: 0 }
.lore-detail .read-paragraph { position: absolute; right: 100%; top: 2px; width: 22px; opacity: .36 }
.lore-detail-childprose:is(:focus-within, :hover) .read-paragraph { opacity: 1; color: var(--lore-green) }
.lore-detail .lore-detail-section { border-top: 1px solid var(--lore-line); margin-top: 22px; padding-top: 14px }
.lore-detail .lore-detail-section-head { font-size: 14px }
.lore-detail .lore-detail-child { padding: 9px 0 }
.lore-detail .lore-detail-child strong { white-space: pre-wrap }
.lore-detail .read-part-add { position: absolute; left: 100%; top: 2px; opacity: .45 }
.lore-detail .lore-detail-childprose:is(:hover, :focus-within, .read-target) .read-part-add,
.lore-detail .read-target .read-main-add { color: var(--lore-green); opacity: 1; background: var(--lore-hover) }
.lore-detail :is(.read-part-add, .read-main-add):disabled { cursor: default; opacity: .28 }
.lore-detail .read-dropping {
  outline: 2px dashed var(--lore-green);
  outline-offset: 3px;
  background: var(--lore-hover);
  border-radius: 6px;
}
.lore-detail .read-target { position: relative }
.lore-detail .read-target::after {
  content: '';
  position: absolute;
  inset: 0 auto 0 -3px;
  width: 2px;
  pointer-events: none;
  background: color-mix(in srgb, var(--lore-green) 62%, transparent);
}
.lore-detail .reader-image-input { display: none }
.reader-outline-ref {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 0;
  width: 100%;
  border: 0;
  background: none;
  font: inherit;
  font-size: 14px;
  color: var(--lore-ink);
  text-align: left;
  cursor: pointer;
}
.reader-outline-ref:hover { color: var(--lore-green) }
.reader-outline-ref span { flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis }
</style>
