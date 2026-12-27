<!-- 大纲中心（8.8.2）：文本 / 画布双视图；文本视图为 Word 式富文本编辑（text+html 双字段），右键快捷栏含关系链接 -->
<script setup>
import TaskLauncher from '../../../ai/TaskLauncher.vue'
import { computed, ref, provide, nextTick } from 'vue'
import { useWorkStore } from '../../../../stores/work'
import { popOut } from '../../../../services/panelwindows'
import { useOutlineEditor } from './useOutlineEditor'
import OutlineRichEditor from './OutlineRichEditor.vue'
import OutlineLongEditor from './OutlineLongEditor.vue'
import OutlineCanvas from './OutlineCanvas.vue'
import OutlineWorkspace from './OutlineWorkspace.vue'
import Glyph from './OutlineGlyph.vue'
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

const titleValue = computed(() => {
  const n = cur.value
  if (!n) return ''
  if (n.kind === 'anchor') return work.chapters.find((c) => c.id === n.refId)?.title || work.volumes.find((v) => v.id === n.refId)?.title || '（已删）'
  return n.title
})

// 保持原编辑器挂载直到严格保存完成。等待期间切书、切页或替换目标时取消本次操作。
async function leaveText(action, target) {
  const owner = work.work
  const node = cur.value
  const source = textEditor.value
  if (node && !await source?.save()) return
  if (work.work !== owner || work.tab !== 'outline' || work.outlineView !== 'text' ||
      node !== cur.value || source !== textEditor.value || (target && editor.find(target.id) !== target)) return
  return action()
}
provide('outlineLeaveText', leaveText)
function toCanvas() {
  return leaveText(() => {
    work.outlineView = 'canvas'
    nextTick(() => work.canvasFocusTick++)
  })
}
function selectNode(id) {
  if (editor.find(id)) work.selOlnodeId = id
}
</script>

<template>
  <component :is="nsPlugin ? OutlineWorkspace : 'div'" class="outline-center-host" :style="nsPlugin ? null : {display:'contents'}">
  <TaskLauncher v-if="work.outlineView !== 'canvas'" module="outline" />
  <div class="outline-surface" style="flex: 1; display: flex; flex-direction: column; min-height: 0; padding: 16px 26px">
    <div v-if="nsPlugin && work.outlineView!=='canvas'" class="draft-canvas-head"><div class="bookline">{{work.work?.title}}<Glyph name="chevron" :size="11"/>全书情节</div><h1>故事大纲</h1><p class="subtitle">{{cur?titleValue:'选择一个条目开始编辑'}}</p><div class="draft-head-tools"><div class="viewtoggle"><button type="button" @click="toCanvas">画布</button><button type="button" class="on">文本</button></div></div></div>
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
            <OutlineRichEditor v-if="cur" :key="cur.workId + ':' + cur.id" ref="textEditor" :node="cur" @go="selectNode" />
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
