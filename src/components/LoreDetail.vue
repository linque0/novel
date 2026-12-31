<!-- 设定详情页（全屏页，ui.loreDetailId 驱动；App 主窗口与 PanelHost 各挂一份）：
     面包屑（根→当前，点击祖先就地切换）/ 大标题 + 标签卡片 /
     关联关系列表（图二样式，点击：设定切换详情·人物跳转；↗ 跳原位置）/
     关系图谱（LoreGraph：可拖动 + 位置记忆 + 悬停联动列表高亮）/ 子条目树（点击切换）；
     Esc 或「返回」退出，「幕布中定位」关闭页面并闪烁定位原条目 -->
<script setup>
import { useGlazeMuseum } from '../composables/useGlazeMuseum'
const { museumPopoverClass, museumLight } = useGlazeMuseum()
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { NButton } from 'naive-ui'
import OIcon from './OIcon.vue'
import LoreImageHiddenNotice from './LoreImageHiddenNotice.vue'
import LoreRelRows from './LoreRelRows.vue'
import LoreGraph from './LoreGraph.vue'
import views from './workspace-views.js'
import { useWorkStore } from '../stores/work'
import { useUiStore } from '../stores/ui'
import { jumpTo } from '../services/doublelinks'
import { loreImageHtml } from '../services/lore-editor-dom'
import { tagColor } from '../services/tagcolors'

const MubuView = defineAsyncComponent(views.MubuView)
const work = useWorkStore()
const ui = useUiStore()

const node = computed(() => (ui.loreDetailId ? work.mubu.find((n) => n.id === ui.loreDetailId && !n.deletedAt) || null : null))
const nodeImages = computed(() => loreImageHtml(node.value?.html))
const entries = computed(() => (node.value ? work.loreLinksOf('mubu', node.value.id) : []))
const hoverLink = ref(null)
const relatedOpen = ref(false)
/* 层级面包屑悬停时展示同级节点（根节点则展示其他设定集） */
const siblings = computed(() => {
  const n = node.value
  if (!n) return []
  return n.parentId ? work.mubuChildren(n.parentId) : work.mubuRoots()
})
const directChildren = computed(() => node.value ? work.mubuChildren(node.value.id) : [])
function descendantContent(parentId, depth = 0) {
  return work.mubuChildren(parentId).flatMap(child => [
    { ...child, depth }, ...descendantContent(child.id, depth + 1)
  ])
}

/** 面包屑：根 → …… → 当前（祖先可点，就地切换详情页） */
const crumbs = computed(() => {
  const out = []
  let cur = node.value
  let guard = 0
  while (cur && guard++ < 30) {
    out.unshift({ id: cur.id, text: (cur.text || '（空节点）').slice(0, 24) })
    cur = cur.parentId ? work.mubu.find((n) => n.id === cur.parentId && !n.deletedAt) || null : null
  }
  return out
})
/** 子条目（递归展开为缩进列表） */
const kids = computed(() => {
  const out = []
  if (!node.value) return out
  const walk = (list, depth) => {
    for (const n of list) {
      out.push({ id: n.id, text: (n.text || '').trim() || '（空节点）', depth, hasChildren: work.mubuChildren(n.id).length > 0 })
      walk(work.mubuChildren(n.id), depth + 1)
    }
  }
  walk(work.mubuChildren(node.value.id), 0)
  return out
})
function tagStyle(t) {
  const c = tagColor(t)
  return {
    color: c,
    borderColor: `color-mix(in srgb, ${c} 42%, transparent)`,
    background: `color-mix(in srgb, ${c} 9%, transparent)`
  }
}

function close() {
  ui.loreDetailId = null
}
function goTo(id) {
  if (id) ui.loreDetailId = id
}
/** 关系行点击：目标为设定 → 切换详情页；人物 → 关闭页面并跳人物模块 */
function pickRel(e) {
  if (e.otherKind === 'mubu') {
    const root = work.mubuRootOf(e.otherId)
    if (root) work.setMubuSet(root.id)
    ui.loreDetailId = e.otherId
    return
  }
  close()
  jumpTo({ kind: 'character', id: e.otherId })
}
function locate() {
  const id = node.value?.id
  close()
  if (id) jumpTo({ kind: 'mubu', id })
}
function openRelPanel() {
  if (!node.value) return
  ui.loreRelationPanel = { kind: 'mubu', id: node.value.id, x: Math.max(8, window.innerWidth / 2 - 170), y: 110 }
}
function filterTag(t) {
  ui.loreDetailId = null
  ui.mubuQuery = t
}
function onHoverRel(e) {
  hoverLink.value = e ? e.linkId : null
}
function onKey(e) {
  if (e.key !== 'Escape' || !ui.loreDetailId) return
  if (document.querySelector('.n-modal')) return
  if (document.querySelector('.ob-ctx')) return // 节点操作菜单先收
  if (ui.mubuTagPanel || ui.loreRelationPanel) return // 浮层先收（各自处理 Esc）
  close()
}
/* 节点被删除 / 换作品：自动收起；打开条目时把左侧设定集切换到它所属的集 */
watch(node, (n) => {
  if (ui.loreDetailId && !n) ui.loreDetailId = null
  if (n) {
    const root = work.mubuRootOf(n.id)
    if (root) work.setMubuSet(root.id)
  }
})
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div v-if="node" class="ldt-page" :class="[museumPopoverClass, { 'ldt-crimson': ui.skin === 'crimson' }]" :data-glaze-light="museumLight" data-module="lore">
    <template v-if="ui.skin === 'crimson'">
      <div class="crimson-detail-bar">
        <nav class="crimson-crumbs" aria-label="节点层级">
          <template v-for="(c, i) in crumbs" :key="c.id">
            <span v-if="i" class="crimson-crumb-sep">/</span>
            <span class="crimson-crumb-item" :class="{ current: i === crumbs.length - 1 }">
              <button type="button" class="crimson-crumb" :title="c.text" @click="goTo(c.id)">{{ c.text }}</button>
              <div v-if="i === crumbs.length - 1" class="crimson-crumb-menu">
                <button
                  v-for="sib in siblings"
                  :key="sib.id"
                  type="button"
                  :class="{ active: sib.id === node.id }"
                  @click="goTo(sib.id)"
                >{{ sib.text || '（空节点）' }}</button>
              </div>
            </span>
          </template>
        </nav>
        <div class="crimson-detail-actions">
          <div id="crimson-detail-tools" class="crimson-bar-tools"></div>
          <button class="crimson-bar-button" type="button" @click="close">← 回到设定集</button>
          <button class="crimson-bar-button" type="button" @click="locate">定位节点</button>
        </div>
      </div>
      <!-- 详情页 = 同一个大纲的聚焦视图：标题为当前节点，纸面是其子条目 -->
      <MubuView :focus-node-id="node.id" bar-target="#crimson-detail-tools">
        <template #paper-footer>
          <div class="crimson-related">
            <button type="button" class="crimson-related-toggle" :aria-expanded="relatedOpen" @click="relatedOpen = !relatedOpen">
              <span>关联内容</span><b>{{ entries.length }}</b><i>{{ relatedOpen ? '收起 ▴' : '展开 ▾' }}</i>
            </button>
            <div v-if="relatedOpen" class="crimson-related-body">
              <LoreRelRows v-if="entries.length" :entries="entries" :hover-link="hoverLink" @pick="pickRel" @hover="onHoverRel" />
              <div v-else class="ldt-empty">暂无关联关系</div>
              <div class="ldt-graph">
                <LoreGraph :node-id="node.id" :entries="entries" @pick="pickRel" @hover="onHoverRel" />
              </div>
              <NButton size="small" class="crimson-detail-add" @click="openRelPanel"><OIcon name="plus" :size="11" /> 添加关系</NButton>
            </div>
          </div>
        </template>
      </MubuView>
    </template>
    <template v-else>
    <div class="ldt-top">
      <button class="ldt-back" type="button" title="返回（Esc）" @click="close"><OIcon name="back" :size="14" /> 返回</button>
      <nav class="ldt-crumbs">
        <template v-for="(c, i) in crumbs" :key="c.id">
          <span v-if="i" class="ldt-crumb-sep">/</span>
          <button class="ldt-crumb" :class="{ cur: i === crumbs.length - 1 }" type="button" :title="c.text" @click="goTo(c.id)">{{ c.text }}</button>
        </template>
      </nav>
      <span style="flex: 1"></span>
      <NButton size="small" @click="locate"><OIcon name="map-pin" :size="12" /> 幕布中定位</NButton>
    </div>

    <div class="ldt-body">
      <div v-if="ui.isStudioSkin" class="gravity-detail-orbit" aria-hidden="true"><i></i><i></i><i></i><b></b></div>
      <h1 class="ldt-title">{{ (node.text || '').trim() || (nodeImages ? '（图片）' : '（空节点）') }}</h1>
      <div v-if="(node.tags || []).length" class="ldt-tags">
        <button v-for="t in node.tags" :key="t" class="ob-tag" type="button" :style="tagStyle(t)" :title="`筛选标签「${t}」`" @click="filterTag(t)">{{ t }}</button>
      </div>

      <div v-if="nodeImages" class="lore-embedded-images" v-html="nodeImages" />
      <LoreImageHiddenNotice :node-id="node.id" :html="node.html" />
      <section v-if="ui.isStudioSkin && directChildren.length" class="ldt-sec gravity-detail-content">
        <article v-for="child in directChildren" :key="child.id" class="gravity-detail-article">
          <div class="ldt-sec-head"><h2>{{ child.text || '（空节点）' }}</h2><NButton size="tiny" @click="goTo(child.id)">查看条目 ↗</NButton></div>
          <div v-if="loreImageHtml(child.html)" class="lore-embedded-images" v-html="loreImageHtml(child.html)" />
          <LoreImageHiddenNotice :node-id="child.id" :html="child.html" />
          <div v-for="descendant in descendantContent(child.id)" :key="descendant.id" :style="{ paddingLeft: descendant.depth * 16 + 'px' }">
            <p>{{ descendant.text }}</p>
            <div v-if="loreImageHtml(descendant.html)" class="lore-embedded-images" v-html="loreImageHtml(descendant.html)" />
            <LoreImageHiddenNotice :node-id="descendant.id" :html="descendant.html" />
          </div>
        </article>
      </section>

      <div class="ldt-sec ldt-relations">
        <div class="ldt-sec-head">
          <span class="ldt-sec-title">关联关系</span>
          <span class="ldt-sec-sub">{{ entries.length }} 条</span>
          <span style="flex: 1"></span>
          <NButton size="tiny" @click="openRelPanel"><OIcon name="plus" :size="11" /> 添加关系</NButton>
        </div>
        <LoreRelRows
          v-if="entries.length"
          :entries="entries"
          :hover-link="hoverLink"
          @pick="pickRel"
          @hover="onHoverRel"
        />
        <div v-else class="ldt-empty">暂无关联关系——点右上「添加关系」，或在幕布条目上右键「设置关系…」</div>
      </div>

      <div class="ldt-sec ldt-graph-section">
        <div class="ldt-sec-head">
          <span class="ldt-sec-title">关系图谱</span>
          <span class="ldt-sec-sub">拖动邻居调整布局（自动记忆）</span>
        </div>
        <div class="ldt-graph">
          <LoreGraph :node-id="node.id" :entries="entries" @pick="pickRel" @hover="onHoverRel" />
        </div>
      </div>

      <div class="ldt-sec ldt-children">
        <div class="ldt-sec-head">
          <span class="ldt-sec-title">子条目</span>
          <span class="ldt-sec-sub">{{ kids.length }} 项</span>
        </div>
        <div v-if="kids.length" class="ldt-kids">
          <div
            v-for="(k, index) in kids"
            :key="k.id"
            class="ldt-kid"
            :style="{ paddingLeft: 6 + k.depth * 20 + 'px' }"
            :title="k.text"
            role="button"
            tabindex="0"
            @click="goTo(k.id)"
            @keydown.enter="goTo(k.id)"
          >
            <span class="ldt-kid-dot" :class="{ 'has-children': k.hasChildren }" />
            <span v-if="ui.isStudioSkin" class="gravity-child-number">{{ String(index + 1).padStart(2, '0') }}</span>
            <span class="ldt-kid-text">{{ k.text }}</span>
          </div>
        </div>
        <div v-else class="ldt-empty">暂无子条目</div>
      </div>
    </div>
    </template>
  </div>
</template>
