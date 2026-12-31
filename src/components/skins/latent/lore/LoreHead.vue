<!-- 设定工作区统一页头：展示历史前进/后退、常规面包屑或星系层级面包屑，
     提供视图切换（节点大纲/阅读视图/视觉导图）、引用链接面板开关及导图工具条插槽。 -->
<script setup>
import { computed } from 'vue'
import OIcon from '../../../OIcon.vue'
import LoreBreadcrumbs from './LoreBreadcrumbs.vue'
import { useWorkStore } from '../../../../stores/work'
import { useUiStore } from '../../../../stores/ui'
const props = defineProps({ compact: Boolean, galaxy: Object })
const emit = defineEmits(['view', 'new', 'navigate', 'history', 'galaxy-center'])
const work = useWorkStore(), ui = useUiStore()
const views = [
  { id: 'write', label: '节点大纲' },
  { id: 'detail', label: '阅读视图' },
  { id: 'map', label: '视觉导图' }
]
const current = computed(() => work.mubuIndex.byId.get(ui.loreView === 'write' ? ui.loreRootId : ui.loreActiveId))
const reading = computed(() => ui.loreView === 'detail')
const all = computed(() => ui.loreScope === 'all' && ui.loreView === 'write')
const title = computed(() => ui.loreView === 'map' ? '视觉导图' : all.value ? '全部条目' : current.value?.text || '世界设定')
const path = computed(() => all.value ? [] : work.mubuPath(current.value?.id).filter(n => !n.deletedAt))
// 作品名返回星系总览，「全部设定」保留原来的回大纲动作。沿用路径栏的宽度测量和折叠菜单。
const galaxyPath = computed(() => [
  { id: null, text: work.work?.title || '条目总览' },
  ...props.galaxy.path.map(({ id, title }) => ({ id, text: title }))
])
const childCount = computed(() => work.mubuChildren(current.value?.id).length)
const descendantCount = computed(() => work.mubuDescendants(current.value?.id).length)
</script>
<template>
  <header class="lore-head lore-free-head" :class="{ 'lore-head--compact': compact, 'lore-head--reading': reading, 'lore-head--galaxy': galaxy, 'lore-head--map': ui.loreView === 'map' }">
    <div class="lore-head-main">
      <div class="lore-crumbs lore-free-crumbs">
        <div class="lore-history">
          <button type="button" :disabled="!ui.loreReturn.length" aria-label="后退" title="后退 Alt+←"
            @click="emit('history', 'back')"><OIcon name="back" :size="15" /></button>
          <button type="button" :disabled="!ui.loreForward.length" aria-label="前进" title="前进 Alt+→"
            @click="emit('history', 'forward')"><OIcon name="arrow-right" :size="15" /></button>
        </div>
        <button type="button" class="lore-crumb-nav" :aria-current="all ? 'page' : undefined"
          :title="all ? '返回顶部' : '返回全部设定并定位当前节点'" @click="emit('navigate', null)">全部设定</button>
        <LoreBreadcrumbs v-if="!galaxy && path.length" :path="path" @navigate="emit('navigate', $event)" />
        <LoreBreadcrumbs v-if="galaxy" class="lore-galaxy-crumbs" aria-label="星系层级"
          :path="galaxyPath" @navigate="emit('galaxy-center', $event)" />
      </div>
      <h1 v-if="!galaxy && !reading" class="lore-h1">{{ title }}</h1>
      <div v-if="!galaxy && !reading" class="lore-meta"><template v-if="all">{{ work.mubuIndex.live.length }} 个节点</template><template v-else-if="current">{{ childCount }} 个子节点 <i>·</i> {{ descendantCount }} 个后代节点 <span v-if="current.tags?.length"><i>·</i> {{ current.tags.join(' / ') }}</span></template><template v-else>自由记录与整理你的世界</template></div>
    </div>
    <div class="lore-head-actions">
      <nav class="lore-switch" role="tablist" aria-label="设定视图">
        <button v-for="v in views" :key="v.id" role="tab" :aria-selected="ui.loreView === v.id"
          :class="{ on: ui.loreView === v.id }" :data-lore-view="v.id" @click="emit('view', v.id)">{{ v.label }}</button>
      </nav>
      <select v-if="galaxy || reading" class="lore-graph-view-picker" aria-label="设定视图" :value="ui.loreView"
        @change="emit('view', $event.target.value)">
        <option v-for="v in views" :key="v.id" :value="v.id">{{ v.label }}</option>
      </select>
      <button class="lore-icon lore-links-toggle" :class="{ active: ui.loreLinksOpen }" :aria-pressed="ui.loreLinksOpen"
        aria-label="链接与引用" title="链接与引用" @click="ui.loreLinksOpen = !ui.loreLinksOpen"><OIcon name="link" :size="15" /></button>
      <button v-if="ui.loreView === 'write'" class="lore-btn primary" aria-label="新建节点" @click="emit('new')">
        <OIcon name="plus" :size="12" /><span class="lore-new-long">新建节点</span><span class="lore-new-short">新建</span>
      </button>
      <slot v-if="reading" name="reading-tools" />
      <slot name="map-tools" />
    </div>
  </header>
</template>

<style scoped>
/* 阅读页把标题、统计移到书页，固定栏只承担导航。折叠依据主栏宽度，兼顾引用面板和字体缩放。 */
.lore-head.lore-free-head.lore-head--reading {
  container: reader-head / inline-size;
  min-height: 48px;
  height: auto;
  padding: 6px clamp(10px, 1.3vw, 20px);
  align-items: center;
  flex-wrap: nowrap;
  gap: 8px;
}
.lore-head.lore-free-head.lore-head--reading > .lore-head-main { flex: 1 1 0; min-width: 0 }
.lore-head.lore-free-head.lore-head--reading > .lore-head-actions {
  flex: none;
  width: auto;
  padding: 0;
  gap: 5px;
  flex-wrap: nowrap;
}
.lore-head.lore-free-head.lore-head--reading .lore-switch { order: 0; width: auto; flex: none }
.lore-head--reading .lore-switch button { white-space: nowrap }
@container reader-head (max-width: 630px) {
  .lore-head.lore-free-head.lore-head--reading .lore-switch { display: none }
  .lore-head--reading .lore-graph-view-picker { display: block; color: var(--lore-ink-strong); background: var(--lore-hover) }
}
@container reader-head (max-width: 350px) {
  .lore-head--reading .lore-crumb-nav { display: none }
  .lore-head--reading .lore-graph-view-picker { padding-inline: 1px }
}

/* The extra map controls are part of the header, so the header owns their height. */
.lore-head.lore-free-head.lore-head--map {
  height: auto;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 10px 16px;
  min-height: 103px;
  padding: 22px clamp(12px, 2.2vw, 25px) 12px;
  background: none;
  border: 0;
}

.lore-head.lore-free-head.lore-head--map > .lore-head-main {
  flex: 1 1 260px;
  max-width: 100%;
  min-width: 0;
}

.lore-head.lore-head--map .lore-free-crumbs {
  max-height: none;
  color: var(--canvas-muted);
}

.lore-head--map .lore-free-crumbs :is(button, .lore-galaxy-crumbs) {
  color: inherit;
}

.lore-head.lore-head--map .lore-crumb-nav {
  padding: 4px 9px;
  border: 1px solid rgb(255 255 255 / .14);
  border-radius: 999px;
}

.lore-head.lore-free-head.lore-head--galaxy {
  container: graph-head / inline-size;
  min-height: 46px;
  flex-wrap: nowrap;
  align-items: center;
  gap: 10px;
  padding: 6px clamp(12px, 1.2vw, 20px);
}
.lore-head.lore-head--galaxy > .lore-head-main { flex: 1 1 0 }
.lore-head.lore-free-head.lore-head--galaxy > .lore-head-actions { flex: none; width: auto }
.lore-graph-view-picker {
  display: none;
  grid-area: 1 / 1;
  padding: 5px 7px;
  border: 1px solid rgb(255 255 255 / .18);
  border-radius: 20px;
  font: inherit;
  font-size: 11px;
  color: var(--canvas-title);
  background: var(--canvas-control);
}
.lore-graph-view-picker option { color: CanvasText; background: Canvas }
@container graph-head (max-width: 530px) {
  .lore-head.lore-free-head.lore-head--galaxy .lore-switch { display: none }
  .lore-graph-view-picker { display: block }
}
.lore-head--galaxy .lore-galaxy-crumbs :deep(.current) { color: var(--canvas-title) }
@container graph-head (max-width: 630px) {
  .lore-head.lore-head--galaxy .lore-switch button { padding-inline: 7px }
  .lore-head.lore-head--galaxy > .lore-head-actions { column-gap: 4px }
}

.lore-head.lore-head--map .lore-h1 {
  min-height: 0;
  max-height: none;
  margin: 8px 0 0;
  color: var(--canvas-title);
  font-size: clamp(21px, 2.1vw, 24px);
  line-height: 1.25;
}

.lore-head.lore-head--map .lore-meta {
  margin: 5px 0 0;
  color: var(--canvas-muted);
  font-size: 11px;
  letter-spacing: .025em;
}

.lore-head.lore-head--map > .lore-head-actions {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  width: fit-content;
  max-width: 100%;
  min-width: 0;
  margin-left: auto;
  padding: 0;
  gap: 6px 8px;
}

.lore-head.lore-head--map .lore-switch {
  grid-area: 1 / 1;
  justify-self: end;
}

.lore-head--map .lore-links-toggle {
  grid-area: 1 / 2;
}

.lore-head--map :deep(.lore-map-subbar) {
  grid-area: 2 / 1 / 3 / -1;
  justify-content: flex-end;
  flex-wrap: wrap;
  min-width: 0;
  max-width: 100%;
  min-height: 0;
  padding: 0;
  gap: 6px 8px;
  border: 0;
}

.lore-head--map :deep(.lore-map-context) {
  flex: 0 1 auto;
  color: var(--canvas-muted);
}

.lore-head.lore-head--map :is(.lore-switch, :deep(.lore-map-modes)) {
  width: fit-content;
  max-width: 100%;
  min-width: 0;
  padding: 3px;
  border-color: rgb(255 255 255 / .14);
  border-radius: 999px;
  background: var(--canvas-control);
}

.lore-head.lore-head--map :is(.lore-switch, :deep(.lore-map-modes)) button {
  padding: 5px clamp(5px, 1.15vw, 11px);
  border-radius: 999px;
  color: var(--canvas-muted);
  white-space: nowrap;
}

.lore-head.lore-head--map :is(.lore-switch, :deep(.lore-map-modes)) button:hover:not(:disabled) {
  color: var(--canvas-title);
}

.lore-head.lore-head--map :is(.lore-switch, :deep(.lore-map-modes)) button:disabled {
  opacity: .42;
  cursor: default;
}

.lore-head.lore-head--map :is(.lore-switch, :deep(.lore-map-modes)) button.on {
  color: var(--canvas-selection-ink);
  background: var(--canvas-selection);
}

.lore-head--map .lore-links-toggle {
  color: var(--canvas-title);
  border-color: rgb(255 255 255 / .14);
}

.lore-head--map .lore-links-toggle.active {
  background: var(--canvas-control-hover);
}

@media (max-width: 559px) {
  .lore-head.lore-head--map:not(.lore-head--galaxy) > .lore-head-actions {
    flex-basis: 100%;
    width: 100%;
  }

  .lore-head.lore-head--map .lore-switch {
    justify-self: stretch;
    width: 100%;
  }

  .lore-head--map :deep(.lore-map-subbar) {
    justify-content: flex-start;
  }
}
</style>
