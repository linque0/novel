<script setup>
import { computed } from 'vue'
import { NDropdown } from 'naive-ui'
import Glyph from './OutlineGlyph.vue'
import { repeatableTool } from './outline-tool-actions.js'

const props = defineProps({
  layout: Object,
  tools: Array,
  active: String,
  repeat: Boolean,
  zoom: Number,
  chapters: Array,
  volumes: Array,
  empty: Boolean
})
const emit = defineEmits(['select', 'link', 'zoom', 'fit', 'band'])
const bandMenu = [
  { label: '新建横栏', key: 'row' },
  { label: '新建纵栏', key: 'col' },
  { type: 'divider', key: 'divider' },
  { label: '分栏管理', key: 'manage' }
]
const modules = computed(() => [
  { kind: 'select', label: '选择', icon: 'pointer' },
  { kind: 'multi', label: '多选', icon: 'multi' },
  ...props.tools.map((tool) => ({
    ...tool,
    label: tool.kind === 'anchor' ? '章节' : tool.label,
    icon: { cite: 'link', textbox: 'text' }[tool.kind] || tool.kind
  })),
  { kind: 'bands', label: '分栏', icon: 'bands' }
])
function options(kind) {
  if (kind === 'anchor') return props.chapters
  if (kind === 'volume') return props.volumes
}
const visible = computed(() => modules.value.filter((item) => props.layout.visibleTools.includes(item.kind)))
const more = computed(() =>
  modules.value
    .filter((item) => props.layout.overflowTools.includes(item.kind))
    .map(({ kind, label }) => ({ key: kind, label, children: options(kind) }))
)
function choose(key, option) {
  for (const kind of ['anchor', 'volume']) {
    if (options(kind).some((item) => item === option || item.key === key)) return emit('link', kind, key)
  }
  emit('select', key)
}
</script>
<template>
  <footer class="oc-dock-row" :class="{ 'is-compact': layout.compact }" @mousedown.stop @wheel.stop>
    <div v-if="layout.legend && !empty" class="oc-dock-legend">
      <span>因果</span><span class="foreshadow">伏笔</span><span class="conflict">冲突</span><span class="related">关联</span>
    </div>
    <div
      class="oc-dock"
      role="toolbar"
      aria-label="画布工具"
      :style="{
        '--dock-width': layout.dockWidth + 'px',
        '--zoom-space': layout.zoomWidth + 20 + 'px'
      }"
    >
      <template v-for="tool in visible" :key="tool.kind">
        <NDropdown
          v-if="tool.kind === 'bands'"
          trigger="click"
          placement="top"
          :options="bandMenu"
          @select="(key) => emit('band', key)"
        >
          <button type="button" title="新建或管理分栏" :aria-pressed="active === 'row' || active === 'col'">
            <Glyph name="bands" /><span>分栏</span>
          </button>
        </NDropdown>
        <NDropdown
          v-else-if="options(tool.kind)"
          trigger="click"
          placement="top"
          :options="options(tool.kind)"
          @select="(key) => emit('link', tool.kind, key)"
        >
          <button type="button" :title="'添加' + tool.label" :aria-pressed="active === tool.kind">
            <Glyph :name="tool.icon" /><span>{{ tool.label }}</span>
          </button>
        </NDropdown>
        <button
          v-else
          type="button"
          :title="tool.kind === 'container' ? '拖出容器，框住栏头与栏身可打包' : repeatableTool(tool.kind) ? tool.label + ' · 再次点击切换连续放置' : tool.label"
          :aria-pressed="active === tool.kind"
          @mousedown.prevent
          @click="emit('select', tool.kind)"
        >
          <Glyph :name="tool.icon" /><span>{{ repeat && active === tool.kind ? '连放中' : tool.label }}</span>
        </button>
        <i v-if="tool.kind === 'multi'"></i>
      </template>
      <NDropdown v-if="more.length" trigger="click" placement="top" :options="more" @select="choose">
        <button type="button" :aria-pressed="layout.overflowTools.includes(active)">
          <Glyph name="more" /><span>更多</span>
        </button>
      </NDropdown>
    </div>
    <div
      class="oc-dock-zoom"
      :style="{ width: layout.zoomWidth + 'px' }"
      role="group"
      aria-label="当前层视野"
    >
      <button
        type="button"
        :disabled="zoom <= 0.3"
        title="缩小"
        aria-label="缩小"
        @click="emit('zoom', Math.max(0.3, zoom - 0.15))"
      >
        −
      </button>
      <button type="button" title="恢复 100%" @click="emit('zoom', 1)">{{ Math.round(zoom * 100) }}%</button>
      <button
        type="button"
        :disabled="zoom >= 2.2"
        title="放大"
        aria-label="放大"
        @click="emit('zoom', Math.min(2.2, zoom + 0.15))"
      >
        ＋
      </button>
      <i></i>
      <button type="button" title="适应当前层" aria-label="适应当前层" @click="emit('fit')">
        <Glyph name="expand" :size="14" /><span v-if="!layout.zoomCompact">适应当前层</span>
      </button>
    </div>
  </footer>
</template>
