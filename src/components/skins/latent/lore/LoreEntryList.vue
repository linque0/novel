<!-- 阅读侧栏的同级列表。目录切换和收起由 LoreWorkspace 统一处理。 -->
<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import OIcon from '../../../OIcon.vue'
import ReadingThumb from '../reading/ReadingThumb.vue'
import LoreWeightIcon from '../../../LoreWeightIcon.vue'
import { useWorkStore } from '../../../../stores/work'
import { useUiStore } from '../../../../stores/ui'
import { tagColor } from '../../../../services/tagcolors'

const emit = defineEmits(['pick'])
const work = useWorkStore()
const ui = useUiStore()

const tagFilter = defineModel('tagFilter', { type: String, required: true })
const list = ref(null)
const limit = ref(50)
const node = computed(() => work.mubuIndex.byId.get(ui.loreActiveId))
/** 同级：有当前条目取它的父层，没有就取设定集列表（换作 B 视图时不至于空列） */
const allSiblings = computed(() => {
  const n = node.value
  if (!n) return work.mubuRoots()
  return n.parentId ? work.mubuChildren(n.parentId) : work.mubuRoots()
})
const tagsOfSet = computed(() => {
  const seen = new Set()
  for (const s of allSiblings.value) for (const t of s.tags || []) seen.add(t)
  return [...seen].sort((a, b) => a.localeCompare(b))
})
const siblings = computed(() => (tagFilter.value ? allSiblings.value.filter((s) => (s.tags || []).includes(tagFilter.value)) : allSiblings.value))
const parentName = computed(() => {
  const n = node.value
  if (!n || !n.parentId) return '顶层条目'
  const p = work.mubuIndex.byId.get(n.parentId)
  return (p && p.text) || '父条目'
})
// 只渲染相邻的一批。打开很深处的条目时也能直接看见选中项。
const start = ref(0)
watch([siblings, () => node.value?.id], async ([rows, id]) => {
  const index = rows.findIndex(row => row.id === id)
  if (index < start.value || index >= limit.value || !list.value) {
    start.value = Math.max(0, index - 20)
    limit.value = start.value + 50
  }
  await nextTick()
  list.value?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' })
}, { immediate: true })
function relCountOf(id) {
  return work.loreLinkSummary.get('mubu:' + id)?.count || 0
}
/** 摘要：叶子正文优先——向下最多两层收集「没有子节点」的条目文字；没有叶子才退回子条目标题，再退回父级名 */
function descOf(n) {
  const leaves = []
  const titles = []
  const collect = (parentId, level) => {
    for (const c of work.mubuChildren(parentId)) {
      const text = String(c.text || '').trim()
      if (!text) continue
      if (!work.mubuChildren(c.id).length) {
        leaves.push(text)
        continue
      }
      if (level === 0) titles.push(text)
      if (level < 1) collect(c.id, level + 1)
    }
  }
  collect(n.id, 0)
  return (leaves.join(' ') || titles.join(' ')).slice(0, 90) || (n.parentId ? parentName.value : '顶层条目')
}
function tagStyle(t) {
  const c = tagColor(t)
  return {
    color: c,
    borderColor: `color-mix(in srgb, ${c} 42%, transparent)`,
    background: `color-mix(in srgb, ${c} 9%, transparent)`
  }
}
function goTo(id) {
  if (id) emit('pick', id)
}
function build() {
  const n = node.value
  if (!n) return
  work.mubuCheckpoint()
  const row = work.mubuAdd(n.parentId || null, n.id, '新节点')
  if (row) {
    tagFilter.value = ''
    goTo(row.id)
  }
}
</script>

<template>
  <div class="lore-detail-list">
    <header class="lore-detail-list-head">
      <div class="lore-detail-context">同级条目<span class="lore-detail-dot" />{{ siblings.length }} 项</div>
      <div class="lore-detail-list-title">
        <h2 :title="parentName">{{ parentName }}</h2>
      </div>
      <div class="lore-detail-filter">
        <OIcon name="rows" :size="12" />
        <select v-model="tagFilter" aria-label="筛选标签">
          <option value="">全部标签</option>
          <option v-for="t in tagsOfSet" :key="t" :value="t">{{ t }}</option>
        </select>
      </div>
    </header>
    <div ref="list" class="lore-detail-entries">
      <button v-if="start > 0" class="lore-btn block" type="button" @click="start = Math.max(0, start - 50)">查看前面的条目</button>
      <button
        v-for="s in siblings.slice(start, limit)"
        :key="s.id"
        type="button"
        class="lore-detail-entry"
        :class="{ selected: node && s.id === node.id }"
        :title="s.text"
        @click="goTo(s.id)"
      >
        <div class="lore-detail-entry-head">
          <h3>
            <LoreWeightIcon v-if="work.mubuEntryWeight(s) !== 'standard'" :weight="work.mubuEntryWeight(s)" :size="12" class="lore-inline-wi" />
            <span>{{ (s.text || '').trim() || '（空节点）' }}</span>
          </h3>
          <ReadingThumb :node="s" />
          <OIcon v-if="node && s.id === node.id" name="caret-right" :size="12" />
        </div>
        <p class="lore-detail-desc">{{ descOf(s) }}</p>
        <div class="lore-detail-entry-meta">
          <span v-for="t in (s.tags || []).slice(0, 2)" :key="t" class="lore-detail-tagchip" :style="tagStyle(t)">
            <LoreWeightIcon v-if="work.mubuTagWeight(t) !== 'standard'" :weight="work.mubuTagWeight(t)" :size="10" />
            {{ t }}
          </span>
          <span>{{ relCountOf(s.id) }} 关联</span>
        </div>
      </button>
      <button v-if="siblings.length > limit" class="lore-btn block" type="button" @click="limit += 50">查看更多条目</button>
      <p v-if="!siblings.length" class="lore-detail-tiny" style="padding: 16px 20px">这一层没有匹配的条目</p>
    </div>
    <footer class="lore-detail-list-bottom">
      <button class="lore-btn block" type="button" @click="build">＋ 新建条目</button>
    </footer>
  </div>
</template>
