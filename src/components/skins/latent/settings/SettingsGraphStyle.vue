<script setup>
import { computed, onMounted, ref } from 'vue'
import { useUiStore } from '../../../../stores/ui'
import { loreGraphRepo } from '../../../../db/repo.js'
import { changeGraphStyle, graphStyleFor } from '../../../../services/lore-graph.js'

const ui = useUiStore()
const books = ref([])
const scope = ref('')
const unavailable = ref(false)
const current = computed(() => graphStyleFor(ui.loreGraphStyle, scope.value))
const custom = computed(() => !!scope.value && Object.hasOwn(ui.loreGraphStyle.byWork, scope.value))
const choices = [
  { id:'orbit', title:'星轨', note:'星域与公转轨道' },
  { id:'crystal', title:'琉璃', note:'层级晶体与关系路径' }
]
function select(style) {
  const next = changeGraphStyle(ui.loreGraphStyle, scope.value, style)
  return ui.applyPref('loreGraphStyle', next)
}
onMounted(async () => {
  try { books.value = await loreGraphRepo.listBooks() }
  catch { unavailable.value = true }
})
</script>

<template>
  <section class="setting-group graph-style" data-setting="loreGraphStyle">
    <div class="section-title">
      <h2 id="graph-style-title">关系图样式</h2>
      <select v-model="scope" aria-label="关系图样式应用范围" class="select graph-scope">
        <option value="">所有作品的默认样式</option>
        <option v-for="book in books" :key="book.id" :value="book.id">
          {{ book.title || '未命名作品' }}{{ ui.loreGraphStyle.byWork[book.id] ? ' · 已单独设置' : '' }}
        </option>
      </select>
    </div>
    <div class="graph-choices" role="group" aria-labelledby="graph-style-title">
      <button v-for="choice in choices" :key="choice.id" type="button" :data-graph-style="choice.id"
        :aria-pressed="current === choice.id" @click="select(choice.id)">
        <svg viewBox="0 0 150 60" aria-hidden="true" fill="none" class="graph-swatch">
          <template v-if="choice.id === 'orbit'">
            <defs>
              <radialGradient id="gs-orbit-halo"><stop stop-color="#84d2ff" stop-opacity=".48" /><stop offset="1" stop-color="#303568" stop-opacity="0" /></radialGradient>
            </defs>
            <ellipse cx="75" cy="30" rx="53" ry="36" fill="url(#gs-orbit-halo)"/>
            <g stroke="#8cdfea" stroke-width=".65" transform="rotate(-14 75 30)">
              <ellipse cx="75" cy="30" rx="60" ry="18" opacity=".5" />
              <ellipse cx="75" cy="30" rx="36" ry="12" opacity=".85" />
              <circle cx="39" cy="30" r="3.5" fill="#193657" /><circle cx="111" cy="30" r="2" fill="#b7feff" />
              <circle cx="128" cy="38" r="4" fill="#1d345b"/><circle cx="128" cy="38" r="7.5" stroke-dasharray="4 2"/>
            </g>
            <path d="M75 13 86 30 75 46 64 30Z" fill="#6976bd" stroke="#d3d6ff" stroke-width=".85"/>
            <path d="M75 13 75 46 86 30 64 30Z" fill="#ccdfff"/><circle cx="75" cy="30" r="2.5" fill="white"/>
          </template>
          <template v-else>
            <path d="M9 49Q56 6 117 22L139 48M38 30 88 46 117 22M117 22 95 8" stroke="#8a96a9" stroke-width=".8"/>
            <g v-for="[x,y,r,c] in [[38,30,18,'#dc882b'],[117,22,12,'#159e94'],[88,46,9,'#9172cc'],[137,47,6,'#cd6856'],[95,8,5,'#5594d5']]" :key="x"
              :transform="'translate('+x+' '+y+') scale('+(r/20)+')'" :stroke="c" :fill="c" stroke-width="1">
              <path d="M-19 -6 -9 -18 7 -19 18 -9 20 6 9 18 -7 20 -18 10Z" fill-opacity=".43"/>
              <path d="M-19 -6 -8 -10 9 -9 18 -9 12 4 9 18 -7 20 -9 9 -18 10Z" fill-opacity=".36"/>
              <path d="M-19 -6 -9 -18 7 -19 9 -9 -8 -10 -9 9 12 4 20 6" fill="white" fill-opacity=".26"/>
              <path d="M-18 10 -9 9 9 18 12 4 9 -9" fill-opacity=".17"/>
            </g>
          </template>
        </svg>
        <span class="graph-label">{{ choice.title }}<i v-if="choice.id === current" aria-hidden="true">✓</i></span>
        <span class="graph-note">{{ choice.note }}</span>
      </button>
    </div>
    <p class="section-note" aria-live="polite">
      <template v-if="unavailable">作品列表暂时无法读取，仍可选择默认样式。</template>
      <template v-else-if="custom">本书已单独设置。<button class="graph-inherit" type="button" @click="select('inherit')">恢复跟随默认</button></template>
      <template v-else-if="scope">本书跟随默认。选择一种样式即可单独设置。</template>
      <template v-else>用于「设定 → 视觉导图 → 关系星系」。两种样式共用条目，分别保留布局。</template>
    </p>
  </section>
</template>

<style scoped>
.graph-style { scroll-margin-top: 20px }
.graph-style .graph-scope { max-width: 55%; text-overflow: ellipsis }
.graph-choices { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-top: 15px }
.graph-choices button {
  display: grid; align-content: start; gap: 3px; min-width: 0; color: inherit; text-align: left; cursor: pointer;
  padding: 5px 5px 11px; border-radius: 13px; border: 1px solid var(--panel-line); background: transparent;
}
.graph-choices button:hover { background: var(--panel-hover) }
.graph-choices button[aria-pressed=true] { border-color: var(--panel-accent); box-shadow: inset 0 0 0 1px var(--panel-accent) }
.graph-swatch { width: 100%; height: 66px; border-radius: 8px; margin-bottom: 4px; background: #141f36 }
[data-graph-style=crystal] .graph-swatch { background: linear-gradient(130deg,#e0eeed,#f6f4ef 55%,#f6e7d8) }
.graph-label,.graph-note { padding: 0 7px }
.graph-label { font-size: 14px; font-weight: 550; display: flex; justify-content: space-between; align-items: center }
.graph-label i { color: var(--panel-accent); font: inherit }
.graph-note { font-size: 12px; color: var(--set-faint); line-height: 1.5 }
.graph-inherit { color: var(--panel-accent); font: inherit; text-decoration: underline; cursor: pointer; border: none; background: none }
</style>
