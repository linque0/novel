<script setup>
import LoreMapModes from './LoreMapModes.vue'
defineProps({ focused: Boolean })
const emit = defineEmits(['change', 'toggle'])
</script>

<template>
  <header class="lore-graph-bar" :class="{ 'is-focused': focused }" aria-label="关系星系工具栏">
    <template v-if="!focused">
      <LoreMapModes mode="relations" @change="emit('change', $event)" />
      <select class="lore-graph-mode-picker" aria-label="导图模式" value="relations"
        @change="emit('change', $event.target.value)">
        <option value="hierarchy">层级导图</option>
        <option value="relations">关系星系</option>
      </select>
    </template>
    <slot />
    <button class="lore-graph-expand" type="button" :aria-label="focused ? '退出专注' : '专注看图'"
      :title="focused ? '退出专注（Esc）' : '专注看图'" @click="emit('toggle')">
      <svg viewBox="0 0 24 24" width="17" height="17" stroke="currentColor" stroke-width="1.6" fill="none"
        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path :d="focused ? 'M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5' : 'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5'" />
      </svg>
      <span v-if="focused">退出专注</span>
    </button>
  </header>
</template>

<style scoped>
.lore-graph-bar {
  display: flex;
  align-items: center;
  flex: none;
  min-width: 0;
  min-height: 40px;
  padding: 4px 12px;
  gap: 10px;
  cursor: default;
  color: var(--second, var(--canvas-muted));
}
.lore-graph-bar :deep(.lore-map-modes[role=tablist]) {
  flex: none;
  gap: 1px;
  padding: 2px;
  border: 1px solid var(--rule, rgb(255 255 255 / .15));
  border-radius: 999px;
  background: var(--well, var(--canvas-control));
}
.lore-graph-bar :deep(.lore-map-modes[role=tablist] button[role=tab]) {
  min-height: 25px;
  padding: 4px 11px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 1.3;
  white-space: nowrap;
  color: inherit;
}
.lore-graph-bar :deep(.lore-map-modes[role=tablist] button[role=tab]:hover) {
  background: var(--lit, var(--canvas-control-hover));
}
.lore-graph-bar :deep(.lore-map-modes[role=tablist] button[role=tab].on) {
  background: var(--ink, var(--canvas-selection));
  color: var(--shell, var(--canvas-selection-ink));
}
.lore-graph-bar button.lore-graph-expand {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 7px;
  min-width: 30px;
  min-height: 30px;
  font: inherit;
  font-size: 11px;
  white-space: nowrap;
  color: inherit;
  background: transparent;
  border: 0;
  border-radius: 7px;
  cursor: pointer;
  margin-left: auto;
}
.lore-graph-bar button.lore-graph-expand:hover, .lore-graph-bar.is-focused button.lore-graph-expand {
  color: var(--ink, var(--canvas-title));
  background: var(--well, var(--canvas-control));
}
@container (max-width: 760px) {
  .lore-graph-bar button.lore-graph-expand span { display: none }
  .lore-graph-bar :deep(.lore-map-modes[role=tablist] button[role=tab]) { padding-inline: 7px }
}
.lore-graph-bar select.lore-graph-mode-picker { display: none }
@container (max-width: 550px) {
  .lore-graph-bar :deep(.lore-map-modes[role=tablist]) { display: none }
  .lore-graph-bar select.lore-graph-mode-picker {
    display: block;
    appearance: auto;
    flex: none;
    padding: 5px 3px;
    font: inherit;
    font-size: 11px;
    color: inherit;
    background: var(--well, var(--canvas-control));
    border: 1px solid var(--rule, rgb(255 255 255 / .15));
    border-radius: 8px;
  }
  .lore-graph-mode-picker option { color: CanvasText; background: Canvas }
}
</style>
