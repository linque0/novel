<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { NPopover } from 'naive-ui'
import { hiddenLoreAncestors } from './lore-layout'

const props = defineProps({ path: { type: Array, required: true } })
const emit = defineEmits(['navigate'])
const track = ref(null), ruler = ref(null), trigger = ref(null), menu = ref(null)
const hidden = ref(0), open = ref(false)
const steps = computed(previous => {
  // 编辑其他条目也可能重建树索引，路径不变时不重新测量。
  const path = props.path
  if (previous?.length === path.length && path.every((node, i) =>
    node.id === previous[i].id && (node.text || '空节点') === previous[i].text
  )) return previous
  return path.map((node, index) => ({
    id: node.id, text: node.text || '空节点', current: index === path.length - 1
  }))
})
const ancestors = computed(() => steps.value.slice(0, hidden.value))
const visible = computed(() => steps.value.slice(hidden.value))

// 尺子不参与排版，折叠后仍能测量完整路径，侧栏拖宽、字体缩放也能恢复层级。
function measure() {
  if (!track.value || !ruler.value) return
  const [more, ...widths] = Array.from(ruler.value.children, el => el.getBoundingClientRect().width)
  hidden.value = hiddenLoreAncestors(widths, track.value.getBoundingClientRect().width, more)
}
let observer
onMounted(() => {
  measure()
  observer = new ResizeObserver(measure)
  observer.observe(track.value)
  observer.observe(ruler.value)
})
onBeforeUnmount(() => observer?.disconnect())
watch(steps, measure, { flush: 'post' })
watch([steps, hidden], () => { open.value = false })

function focusItem(index) {
  const items = menu.value?.children
  if (items?.length) items[(index + items.length) % items.length].focus()
}
watch(open, shown => {
  if (shown) nextTick(() => focusItem(0))
})
function closeMenu() {
  open.value = false
  trigger.value?.focus({ preventScroll: true })
}
function navigate(id) {
  if (open.value) closeMenu()
  emit('navigate', id)
}
</script>

<template>
  <nav ref="track" class="lore-path" aria-label="设定路径">
    <div class="path-measure" aria-hidden="true">
      <div ref="ruler">
        <span class="step"><i>›</i><span class="label more">…</span></span>
        <span v-for="item in steps" :key="item.id" class="step">
          <i>›</i><span class="label" :class="{ current: item.current }">{{ item.text }}</span>
        </span>
      </div>
    </div>
    <span v-if="hidden" class="step">
      <i aria-hidden="true">›</i>
      <NPopover v-model:show="open" trigger="click" placement="bottom-start" :show-arrow="false" :style="{ padding: '4px' }">
        <template #trigger>
          <button ref="trigger" type="button" class="label more" aria-haspopup="menu" :aria-expanded="open"
            :aria-label="'显示隐藏的 ' + hidden + ' 级路径'" title="显示上级路径" @keydown.down.prevent="open = true">…</button>
        </template>
        <div ref="menu" class="path-menu" role="menu" aria-label="上级路径" @keydown.esc.stop.prevent="closeMenu"
          @keydown.home.prevent="focusItem(0)" @keydown.end.prevent="focusItem(-1)" @keydown.tab="closeMenu">
          <button v-for="(item, index) in ancestors" :key="item.id" type="button" role="menuitem"
            tabindex="-1" :title="item.text" @click="navigate(item.id)" @keydown.up.prevent="focusItem(index - 1)"
            @keydown.down.prevent="focusItem(index + 1)">
            <small>第 {{ index + 1 }} 级</small><span>{{ item.text }}</span>
          </button>
        </div>
      </NPopover>
    </span>
    <span v-for="item in visible" :key="item.id" class="step" :class="{ last: item.current }">
      <i aria-hidden="true">›</i>
      <button type="button" class="label" :class="{ current: item.current }" :title="item.text"
        :aria-current="item.current ? 'page' : undefined" @click="navigate(item.id)">{{ item.text }}</button>
    </span>
  </nav>
</template>

<style scoped>
.lore-path, .path-measure > div, .step {
  display: flex;
  align-items: center;
}
.lore-path { flex: 1; position: relative; min-width: 0; overflow: hidden; }
.path-measure { position: absolute; inset: 0; visibility: hidden; overflow: hidden; }
.path-measure > div { width: max-content; }
.step { flex: none; }
.step.last { flex: 0 1 auto; min-width: 0; }
.step i { width: 1.2em; flex: none; text-align: center; }
.step .label {
  box-sizing: border-box;
  padding: 0 .42em;
  font: inherit;
  line-height: 2;
  border-radius: 5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.step .more { min-width: 2em; text-align: center; }
.step .current { font-weight: 600; color: var(--lore-ink-strong); }
.step button:hover, .step button[aria-expanded="true"] { background: color-mix(in srgb, currentColor 10%, transparent); }
@container lore-crumbs (max-width: 285px) {
  .lore-path { font-size: min(1em, 6.5cqi); }
  .step i { width: .8em; }
  .step .label { padding-inline: .2em; }
  .step .more { min-width: 1.55em; }
}
.path-menu { min-width: 170px; max-width: min(360px, 80vw); max-height: min(340px, 55vh); overflow-y: auto; }
.path-menu button {
  display: flex;
  align-items: baseline;
  gap: 12px;
  padding: 7px 10px;
  width: 100%;
  font: inherit;
  font-size: 13px;
  text-align: left;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.path-menu small { flex: none; opacity: .72; min-width: 4em; }
.path-menu span { overflow-wrap: anywhere; }
.path-menu button:is(:hover, :focus) { outline: none; background: color-mix(in srgb, currentColor 10%, transparent); }
</style>
