<script setup>
import { computed, onMounted, ref } from 'vue'
import { arrangements, planArrangement } from './outline-containers.js'

const props = defineProps({ lanes: Array, entries: Array, ranks: Map })
const emit = defineEmits(['close', 'apply'])
const modal = ref(null)
const mode = ref('grid')
const parallel = ref(false)
const selection = computed(() => mode.value === 'chapter' && parallel.value
  ? props.lanes.slice().sort((a,b) => a.node.canvasY - b.node.canvasY)
  : props.lanes.slice(0, 1))
const matched = computed(() => selection.value.reduce((sum,lane) =>
  sum + lane.cards.filter(card => props.ranks.has(card.id)).length, 0))
const arranged = computed(() => {
  if (!selection.value.length) return null
  if (mode.value === 'chapter' && !matched.value) {
    return { error: '请先在画布上把事件连到章节锚点，再按章节整理。' }
  }
  return planArrangement(selection.value, mode.value, props.entries, props.ranks)
})
const preview = computed(() => {
  const frames = arranged.value?.frames
  if (!frames?.length) return null
  const { x, y } = frames[0]
  const last = frames[frames.length - 1]
  return [x - 10, y - 10, frames[0].w + 20, last.y + last.h - y + 20].join(' ')
})
const connections = computed(() => {
  const cards = new Map()
  for (const frame of arranged.value?.frames || []) {
    for (const card of frame.cards) cards.set(card.id, card)
  }
  const visible = []
  for (const { owner, rel } of props.entries) {
    const a = cards.get(owner.id), b = cards.get(rel.toId)
    if (!a || !b || a === b) continue
    visible.push({ key: rel.id, x1: a.x + a.w / 2, y1: a.y + a.h / 2, x2: b.x + b.w / 2, y2: b.y + b.h / 2 })
  }
  return visible
})
onMounted(() => modal.value.showModal())
</script>

<template>
  <dialog ref="modal" class="arrange" aria-labelledby="arrange-title" @cancel.prevent="emit('close')"
    @keydown.stop @mousedown.stop @click.stop @wheel.stop>
    <h3 id="arrange-title">整理「{{ lanes[0]?.node.title || '容器' }}」</h3>
    <div class="choices" role="group" aria-label="排布方式">
      <button v-for="[key,name] in arrangements" :key="key" type="button" :aria-pressed="mode === key"
        @click="mode = key">{{ name }}</button>
    </div>
    <label v-if="mode === 'chapter' && lanes.length > 1">
      <input v-model="parallel" type="checkbox"> 按章节对齐本层有内容的 {{ lanes.length }} 个分区
    </label>
    <div class="preview">
      <svg v-if="preview" :viewBox="preview" role="img" aria-label="整理后的卡片位置预览">
        <line v-for="edge in connections" v-bind="edge" stroke="currentColor" stroke-width="1.6" opacity=".55"/>
        <g v-for="frame in arranged.frames" :key="frame.id">
          <rect :x="frame.x" :y="frame.y" :width="frame.w" :height="frame.h" rx="20" fill="var(--preview-frame)" stroke="var(--map-mint)" stroke-opacity=".55" stroke-width="1"/>
          <text :x="frame.x+22" :y="frame.y+23" font-size="14" fill="currentColor">{{ frame.title.slice(0,16) }}</text>
          <g v-for="card in frame.cards" :key="card.id">
            <rect :x="card.x" :y="card.y" :width="card.w" :height="card.h" rx="12" fill="var(--panel-card, var(--panel-raised))" stroke="var(--map-rule)"/>
            <rect :x="card.x" :y="card.y+10" width="3" :height="card.h-20" rx="1.5" :fill="card.pin?'var(--map-note)':'var(--map-mint)'"/>
            <text :x="card.x+card.w/2" :y="card.y+card.h/2" dominant-baseline="middle" text-anchor="middle"
              fill="currentColor" :font-size="Math.min(14,(card.w-12)/Math.max(1,Math.min(15,card.title.length)),card.h*.6)">{{ card.title.slice(0,15) }}</text>
          </g>
        </g>
      </svg>
      <p v-else role="status">{{ arranged?.error || '没有可整理的内容' }}</p>
    </div>
    <p v-if="mode === 'chapter'">已关联 {{ matched }} 个模块，未关联的排在末尾。应用后可撤销。</p>
    <p v-else>{{ mode === 'tree' ? '按单向剧情连线分列，伏笔不影响顺序。' : '保留卡片大小、连线和固定位置。' }}应用后可撤销。</p>
    <footer>
      <button type="button" @click="emit('close')">取消</button>
      <button type="button" class="apply" :disabled="!preview" @click="emit('apply', arranged.frames)">应用排布</button>
    </footer>
  </dialog>
</template>

<style scoped>
.arrange {
  --preview-frame: color-mix(in srgb, var(--map-mint) 7%, transparent);
  color: var(--panel-ink, #f8f5ef); background: var(--panel-base, #242330);
  border: 1px solid var(--panel-line); border-radius: 20px; width: min(640px, 92vw);
  max-height: 90vh; overflow: auto; margin: auto; padding: 20px; box-sizing: border-box;
  box-shadow: 0 24px 80px rgb(0 0 0 / .35); font: 12px/1.5 'Microsoft YaHei', sans-serif;
}
.arrange::backdrop { background: rgb(12 10 23 / .42); }
h3 { margin: 0 0 14px; font-size: 15px; overflow-wrap: anywhere; }
.choices, footer { display: flex; flex-wrap: wrap; gap: 6px; }
button { background: transparent; color: inherit; border: 1px solid var(--panel-line); border-radius: 9px; padding: 7px 14px; cursor: pointer; font: inherit; }
button:hover { background: var(--panel-hover); }
button[aria-pressed=true], button.apply { background: var(--map-mint); color: var(--panel-base); border-color: transparent; }
button:disabled { opacity: .45; cursor: default; }
.choices button { flex: 1 0 auto; padding-inline: 8px; }
label { display: block; margin-top: 12px; }
.preview { display: grid; place-items: center; margin-top: 12px; height: clamp(140px, 36vh, 340px); border-radius: 14px; background: var(--map-hover); color: var(--map-ink); padding: 16px; }
svg { width: 100%; height: 100%; min-height: 0; }
p { font-size: 12px; margin: 12px 0; }
footer { justify-content: flex-end; }
</style>
