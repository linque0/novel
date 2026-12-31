<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { chapterChoices, findChapterChoices } from './outline-tool-actions.js'
import Glyph from './OutlineGlyph.vue'

const props = defineProps({ mode: String, chapters: Array, volumes: Array, unified: Boolean })
const emit = defineEmits(['close','chapter'])
const chaptersMode = computed(() => props.mode === 'chapters')
const panel = ref(null)
const input = ref(null)
const query = ref('')
const limit = ref(32)
const active = ref(0)
const choices = computed(() => chapterChoices(props.chapters, props.volumes))
const filtered = computed(() => findChapterChoices(choices.value, query.value))
const list = ref(null)
const shown = computed(() => filtered.value.slice(0,limit.value))
const keys = computed(() => [
  ['空格 + 拖动','临时抓手，松开恢复原工具'],
  ['滚轮','平移画布' + (props.unified ? '，包括激活的小画布' : '，在激活的小画布内缩放')],
  ['Ctrl + 滚轮','以指针位置为中心缩放'],
  ['双击空白','就地创建事件'],
  ['再次点选工具','连续放置事件、便签或文本框'],
  ['右键空白处','草图批注、添加参考图或新建模块'],
  ['从卡片端口拖到空白处','选择关系并建卡'],
  ['Ctrl + D','复制模块或同层选区'],
  ['推演中 Tab / Enter','从当前构思延伸 / 添加同级'],
  ['方向键 / Shift + 方向键','微移 / 大步移动'],
  ['Alt + 拖动','移动卡片时保留分栏归属'],
  ['Ctrl + G / Ctrl + Shift + G','成组 / 解散容器'],
  ['Ctrl + K','搜索全部层级'],
  ['Alt + ← / →','返回上个画布视角 / 前进'],
  ['Ctrl + Z / Ctrl + Y','撤销 / 重做'],
  ['F / Esc','专注 / 退出当前操作'],
  ['?','快捷键速查']
])
onMounted(() => {
  panel.value.showModal()
  input.value?.focus()
})
watch(filtered, () => {
  active.value = 0
  limit.value = 32
  if (list.value) list.value.scrollTop = 0
})
function navigate(e) {
  if (e.isComposing || e.keyCode === 229 || !filtered.value.length) return
  if (e.key === 'Enter') {
    e.preventDefault()
    emit('chapter', filtered.value[active.value].id)
    return
  }
  if (!['ArrowDown','ArrowUp'].includes(e.key)) return
  e.preventDefault()
  active.value = Math.max(0,Math.min(filtered.value.length-1,active.value+(e.key==='ArrowDown'?1:-1)))
  if (active.value >= limit.value) limit.value += 32
}
watch(active, () => list.value?.querySelector('[aria-current=true]')?.scrollIntoView({block:'nearest'}), {flush:'post'})
</script>

<template>
  <dialog ref="panel" class="or-quick" :aria-label="chaptersMode ? '搜索全书章节' : '快捷键速查'"
    @cancel.prevent="emit('close')" @keydown.stop @click.self="emit('close')">
    <section>
      <header>
        <strong>{{ chaptersMode ? '搜索全书章节' : '快捷键速查' }}</strong>
        <button type="button" aria-label="关闭" @click="emit('close')"><Glyph name="close"/></button>
      </header>
      <template v-if="chaptersMode">
        <label>
          <Glyph name="search"/>
          <input ref="input" v-model="query" type="search" aria-label="搜索章节" placeholder="章节名称、全书序号或卷名" @keydown="navigate">
          <small>{{ filtered.length }} 章</small>
        </label>
        <div ref="list" class="or-quick-list">
          <p v-if="!filtered.length">没有匹配的章节</p>
          <button v-for="(row,i) in shown" :key="row.id" class="or-choice" type="button"
            :aria-current="i===active" @click="emit('chapter', row.id)">
            <small>{{ row.number }}</small>
            <span :title="row.title">{{ row.title }}</span>
            <small :title="row.volume">{{ row.volume }}</small>
          </button>
          <button v-if="limit < filtered.length" type="button" @click="limit += 32">显示更多章节</button>
        </div>
      </template>
      <div v-else class="or-quick-list">
        <div v-for="[key,text] in keys" :key="key" class="or-key"><kbd>{{ key }}</kbd><span>{{ text }}</span></div>
      </div>
    </section>
  </dialog>
</template>

<style scoped>
.or-quick {
  margin: auto;
  padding: 0;
  border-radius: 18px;
  width: min(452px, calc(100vw - 28px));
  max-height: calc(100dvh - 28px);
  overflow: hidden;
  border: 1px solid var(--or-edge);
  color: var(--or-ink);
  background: var(--or-surface);
  box-shadow: 0 16px 54px #180e2945;
  backdrop-filter: blur(26px);
}
.or-quick::backdrop { background: rgb(17 10 30 / 23%); }
.or-quick section { padding: 14px 16px; display:flex; flex-direction:column; gap:10px; max-height:calc(100dvh - 28px); box-sizing:border-box; }
.or-quick :is(header,label,button,.or-key) { display:flex; align-items:center; gap:10px; }
.or-quick header { justify-content:space-between; }
.or-quick button { background:transparent; color:inherit; border:0; border-radius:9px; cursor:pointer; padding:8px; font-size:13px; }
.or-quick :is(button:hover, button[aria-current=true], kbd, label) { background:var(--or-hover); }
.or-quick :is(label:focus-within,button:focus-visible) { outline:1px solid currentColor; }
.or-quick label { padding:8px 10px; border-radius:10px; font-size:13px; }
.or-quick input { flex:1; min-width:0; color:inherit; font:inherit; background:none; border:0; outline:0; }
.or-quick input::placeholder { color:var(--or-dim); }
.or-quick-list { overflow:auto; max-height:min(480px,64dvh); scrollbar-width:thin; }
.or-choice { width:100%; }
.or-choice span { flex:1; text-align:left; }
.or-choice :is(small,span) { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.or-quick small { font-size:12px; color:var(--or-dim); max-width:30%; font-variant-numeric:tabular-nums; }
.or-key { padding:6px 2px; justify-content:space-between; font-size:13px; }
.or-key kbd { padding:3px 8px; border-radius:6px; font-family:inherit; font-size:12px; line-height:1.5; flex-shrink:0; max-width:49%; }
.or-key span { text-align:right; }
</style>
