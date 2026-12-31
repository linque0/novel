<!-- 大纲中心（8.8.2）：文本 / 画布双视图；文本视图为 Word 式富文本编辑（text+html 双字段），右键快捷栏含关系链接 -->
<script setup>
import TaskLauncher from '../../../ai/TaskLauncher.vue'
import { computed, ref, provide, onDeactivated, watch } from 'vue'
import { useWorkStore } from '../../../../stores/work'
import { popOut } from '../../../../services/panelwindows'
import { useOutlineEditor } from './useOutlineEditor'
import OutlineRichEditor from './OutlineRichEditor.vue'
import OutlineTextLinks from './OutlineTextLinks.vue'
import OutlineNeighbor from './OutlineNeighbor.vue'
import OutlineLongEditor from './OutlineLongEditor.vue'
import OutlineCanvas from './OutlineCanvas.vue'
import OutlineWorkspace from './OutlineWorkspace.vue'
import Glyph from './OutlineGlyph.vue'
import '../../../../styles/skins/latent/outline-text.css'
/* 隐现皮肤即插件版结构：桌面构建的 __NS_PLUGIN__ 为 false，此处固定取插件分支，
   让本组件挂载 OutlineWorkspace（左树 / 画布 / 节点详情三栏）而不是 display:contents 透传。 */
const nsPlugin = true

const work = useWorkStore()
const editor = useOutlineEditor()
const longEditor = ref(null)
const textEditor = ref(null)
provide('outlineLongEditor', {
  open: id => longEditor.value?.open(id) ?? false,
  active: computed(() => !!longEditor.value?.active)
})
const canvasRef = ref(null)
/* 赤月戏：模块条上的「整理」走画布已有动作与数据 */
function tidyCanvas() {
  canvasRef.value?.tidyAll?.()
}
/* 赤月戏：模块条上的「独立窗口」走与「更多 → 拆窗」相同的真实动作 */
function popOutline() {
  popOut(work, 'outline', '', `${work.work?.title || ''} · 大纲`)
}

const cur = computed(() => editor.find(work.selOlnodeId))
const readGroup = ref(true)

// 同级按目录顺序，预览只取两条。不要随画布的折叠、坐标或搜索过滤改变顺序。
const neighbors = computed(() => {
  const node = cur.value
  if (!readGroup.value || !node || work.outlineView !== 'text') return {}
  const siblings = work.olnodes.filter(row =>
    row.workId === node.workId && !row.deletedAt && row.kind !== 'arrow' &&
    (row.parentId || null) === (node.parentId || null)
  ).sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
  const index = siblings.indexOf(node)
  return index < 0 ? {} : { previous: siblings[index - 1], next: siblings[index + 1] }
})

function textLabel(node) {
  const rows = node.kind === 'anchor' ? work.chapters : node.kind === 'volume' ? work.volumes : []
  const source = rows.find(row => !row.deletedAt && row.id === node.refId && row.workId === node.workId)
  return source?.title || node.title || node.text?.trim().slice(0, 30) || '未命名'
}

const textPath = computed(() => {
  const path = []
  const seen = new Set([cur.value?.id])
  let node = editor.find(cur.value?.parentId)
  while (node && !seen.has(node.id)) {
    seen.add(node.id)
    path.unshift({ node, label: textLabel(node) })
    node = editor.find(node.parentId)
  }
  return path
})

// 保持原编辑器挂载直到严格保存完成。等待期间切书、切页或替换目标时取消本次操作。
let navigationRevision = 0
function cancelNavigation() { navigationRevision++ }
watch([() => work.work, () => work.tab, () => work.outlineView,
  () => work.outlineView === 'text' ? cur.value : null], cancelNavigation, { flush: 'sync' })
onDeactivated(cancelNavigation)
async function leaveText(action, target) {
  const revision = navigationRevision
  const owner = work.work
  const node = cur.value
  const source = textEditor.value
  if (node && !await source?.save()) return
  if (revision !== navigationRevision || work.work !== owner || work.tab !== 'outline' || work.outlineView !== 'text' ||
      node !== cur.value || source !== textEditor.value || (target && editor.find(target.id) !== target)) return
  return action()
}
provide('outlineLeaveText', leaveText)
function toCanvas() {
  return leaveText(() => {
    // 画布挂载时恢复各层相机。仅主动定位节点时才触发 canvasFocusTick。
    work.outlineView = 'canvas'
  })
}
function navigateText(target) {
  return leaveText(() => { work.selOlnodeId = target.id }, target)
}
function beforeOpenLink() {
  return leaveText(() => true)
}
</script>

<template>
  <component :is="nsPlugin ? OutlineWorkspace : 'div'" class="outline-center-host" :style="nsPlugin ? null : {display:'contents'}">
  <TaskLauncher v-if="work.outlineView !== 'canvas'" module="outline" />
  <div class="outline-surface" style="flex: 1; display: flex; flex-direction: column; min-height: 0; padding: 16px 26px">
    <header v-if="nsPlugin && work.outlineView !== 'canvas'" class="outline-text-head">
      <nav class="ol-path" aria-label="大纲层级" :title="[work.work?.title, ...textPath.map(item => item.label)].join(' / ')">
        <span class="ol-book">{{ work.work?.title || '故事大纲' }}</span>
        <template v-if="!textPath.length"><Glyph name="chevron" :size="12" /><span>全书情节</span></template>
        <span v-else-if="textPath.length > 2">…</span>
        <template v-for="item in textPath.slice(-2)" :key="item.node.id">
          <Glyph name="chevron" :size="12" />
          <button type="button" :title="'返回上级 · ' + item.label" @click="navigateText(item.node)">{{ item.label }}</button>
        </template>
      </nav>
      <div v-if="cur" class="ol-read-mode" role="group" aria-label="大纲连读方式">
        <button type="button" :aria-pressed="!readGroup" @mousedown.prevent @click="readGroup = false">单条</button>
        <button type="button" :aria-pressed="readGroup" title="按目录顺序预览上条结尾和下条开头" @mousedown.prevent @click="readGroup = true">本组连读</button>
      </div>
      <div class="viewtoggle" role="group" aria-label="大纲视图">
        <button type="button" aria-pressed="false" @click="toCanvas">画布</button>
        <button type="button" aria-pressed="true" class="on">文本</button>
      </div>
    </header>
    <div v-if="!nsPlugin && work.outlineView !== 'canvas'" class="module-heading" style="display: flex; align-items: center; gap: 10px; margin-bottom: 10px">
      <span class="serif" style="font-size: 18px; font-weight: 700">大纲</span>
      <span style="font-size: 12px; color: var(--text-dim)">自由模块画布 · 关系链接联动 · 文本与画布双视图</span>
      <button class="om-btn" title="撤销" :disabled="!work.olUndo.length" @click="work.olnodeUndo()">↶</button>
      <button class="om-btn" title="重做" :disabled="!work.olRedo.length" @click="work.olnodeRedo()">↷</button>
      <div style="flex: 1"></div>
      <div class="ol-viewtoggle">
        <button :class="{ on: work.outlineView === 'text' }" @click="work.outlineView = 'text'">文本</button>
        <button :class="{ on: work.outlineView === 'canvas' }" @click="toCanvas" >画布</button>
      </div>
    </div>


    <div class="outline-body">
      <section class="outline-main">
        <OutlineCanvas v-if="work.outlineView === 'canvas'" ref="canvasRef" style="flex: 1; min-height: 0" />

        <template v-else>
          <div class="outline-text-body">
            <template v-if="cur">
              <OutlineNeighbor v-if="neighbors.previous" previous :node="neighbors.previous"
                :label="textLabel(neighbors.previous)" @navigate="navigateText" />
              <OutlineRichEditor :key="cur.workId + ':' + cur.id" ref="textEditor" :node="cur" @navigate="navigateText" />
              <OutlineTextLinks :node="cur" :before-open="beforeOpenLink" />
              <OutlineNeighbor v-if="neighbors.next" :node="neighbors.next"
                :label="textLabel(neighbors.next)" @navigate="navigateText" />
            </template>
            <div v-else class="empty-shelf" style="padding-top: 120px">
              <div class="big">谋定而后动</div>
              <p>从左侧选择一个条目开始编辑，或新建故事线与子条目。</p>
            </div>
          </div>
        </template>
      </section>
    </div>
    <OutlineLongEditor ref="longEditor" origin="画布" />
  </div>
  </component>
</template>
