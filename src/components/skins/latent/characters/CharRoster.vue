<!-- 人物名录列：外壳 .char-pane[data-pane='roster'] 的内容。
     结构对照设计稿 app.mjs:28-30 的 paneHead()/sidebar()/emptyList()（pane-top / search-box / select-filter /
     list-label / person-row / pane-foot），滚动位置的存取由外壳按 data-char-scroll="roster" 负责。 -->
<script setup>
import { computed, inject, nextTick, ref, watch } from 'vue'
import { NConfigProvider, NSelect, darkTheme } from 'naive-ui'
import OIcon from '../../../OIcon.vue'
import { useWorkStore } from '../../../../stores/work'
import { useUiStore } from '../../../../stores/ui'
import { rolesOf, primaryRole, aliasesOf, characterTagList } from '../../../../services/character-tags'
import { tagColor } from '../../../../services/tagcolors'
import { characterInitial, createRosterPositions } from './character-reading.js'

const FILTER_THEME_OVERRIDES = {
  common: {
    primaryColor: '#bad6c6',
    primaryColorHover: '#cde3d6',
    primaryColorPressed: '#9ec0ac',
    textColor1: '#f4eef7',
    textColor2: '#c9bed3',
    textColor3: '#b1a4bd',
    placeholderColor: '#b1a4bd',
    inputColor: 'rgba(255, 255, 255, 0.055)',
    popoverColor: '#272235',
    borderColor: 'rgba(255, 255, 255, 0.17)',
    hoverColor: 'rgba(255, 255, 255, 0.08)'
  }
}

const shell = inject('charShell', null)
const work = useWorkStore()
const ui = useUiStore()
const queryEl = ref(null)
const listEl = ref(null)
const restorePosition = createRosterPositions()

const narrow = computed(() => !!shell?.narrow?.value)
const view = computed(() => shell?.view?.value || (work.charView === 'graph' ? 'graph' : 'profile'))

/* 筛选候选取全部未删人物：不被当前筛选结果裁剪（原型 sidebar() 的 new Set(all.flatMap(...))） */
function filterOptions(allLabel, valuesOf) {
  const values = [...new Set(work.liveCharacters.flatMap(valuesOf))].sort((a, b) => a.localeCompare(b))
  return [{ label: allLabel, value: '' }, ...values.map(value => ({ label: value, value }))]
}
const roleOptions = computed(() => filterOptions('全部角色', rolesOf))
const tagOptions = computed(() => filterOptions('全部标签', characterTagList))
const menuOpen = { role: false, tag: false }

function handleFilterEscape(event) {
  if (menuOpen.role || menuOpen.tag) event.preventDefault()
}

const filtering = computed(() => !!(ui.charQuery || ui.charRole || ui.charTag))
/* 检索语义照原型 model.mjs:17：姓名/别名/角色/标签拼串包含；角色按多值之一；标签按标签集之一 */
const rows = computed(() => {
  const q = String(ui.charQuery || '').trim().toLowerCase()
  const role = String(ui.charRole || '')
  const tag = String(ui.charTag || '')
  return work.liveCharacters.filter((c) => {
    if (q && ![c.name, c.aliases, c.role, ...(c.tags || [])].filter(Boolean).join(' ').toLowerCase().includes(q)) return false
    if (role && !rolesOf(c).includes(role)) return false
    if (tag && !characterTagList(c).includes(tag)) return false
    return true
  })
})

// 筛选只改变名录，卷宗仍指向原人物。切回筛选时在列表更新后还原位置。
const currentInList = computed(() => rows.value.some(c => c.id === work.selCharacterId))
const filters = computed(() => [work.work?.id, ui.charQuery, ui.charRole, ui.charTag])
watch([filters, () => ui.charScroll], ([current, scroll], [previous, oldScroll]) => {
  if (!listEl.value) return
  const previousTop = listEl.value.getClientRects().length ? listEl.value.scrollTop : oldScroll.roster
  const cached = restorePosition(previous, current, previousTop)
  // loadCharState 会同时替换滚动记录和筛选条件，首次还原以外壳读到的位置为准。
  const top = scroll === oldScroll ? cached : scroll.roster
  nextTick(() => {
    if (!listEl.value || filters.value !== current || ui.charScroll !== scroll) return
    if (listEl.value.getClientRects().length) listEl.value.scrollTop = top
    else scroll.roster = top
  })
})
function locateCurrent() {
  const active = listEl.value?.querySelector('.char-person.on')
  active?.scrollIntoView({ block: 'nearest' })
  active?.focus({ preventScroll: true })
}
watch(() => shell?.drawer?.value, (open) => {
  if (!narrow.value) return
  nextTick(() => {
    const root = listEl.value?.closest('.char-shell')
    if (!root || document.querySelector('dialog[open]')) return
    const trigger = open ? '.char-roster-head button' : '.char-mobilebar button'
    root.querySelector(trigger)?.focus({ preventScroll: true })
    if (open && listEl.value) listEl.value.scrollTop = ui.charScroll.roster
  })
})

/* 头像走 assets 的 objectURL：缓存未热时 assetUrl 返回空串，先 warm 可见行 */
watch(rows, (list) => {
  const ids = list.map((c) => c.avatarAssetId).filter(Boolean)
  if (ids.length) void work.warmUrls(ids)
}, { immediate: true })

function avatarUrl(c) {
  void work.urlTick
  return c?.avatarAssetId ? work.assetUrl(c.avatarAssetId) : ''
}
/* 色标由姓名稳定 hash（services/tagcolors 的 tagColor，同名恒同色）：原型 .portrait 的 tone-* 在插件版没有对应列 */
function faceStyle(c) {
  return { '--char-tone': tagColor(c?.name || '人') }
}
function subtitle(c) {
  return [primaryRole(c), aliasesOf(c)[0]].filter(Boolean).join(' · ')
}

function persist(patch) {
  ui.saveCharState(work.work?.id, patch)
}
function onQuery(e) {
  ui.charQuery = e.target.value
  persist({ query: ui.charQuery })
}
function onRole(value) {
  ui.charRole = value
  persist({ role: ui.charRole })
}
function onTag(value) {
  ui.charTag = value
  persist({ tag: ui.charTag })
}
function clearQuery() {
  ui.charQuery = ''
  persist({ query: '' })
  nextTick(() => queryEl.value?.focus())
}
function clearFilters() {
  ui.charQuery = ''
  ui.charRole = ''
  ui.charTag = ''
  persist({ query: '', role: '', tag: '' })
}
function pick(c) {
  shell?.select?.(c.id)
}
/* 新建：清筛选并选中新行（原型 new 分支），随后由卷宗侧进入填写 */
async function create() {
  const owner = work.work?.id
  const bridge = shell?.getDraftBridge?.()
  if (bridge && !await bridge.beforeLeave()) return
  if (!owner || work.work?.id !== owner) return
  const row = work.addCharacter()
  clearFilters()
  await shell?.select?.(row.id)
  if (!narrow.value && work.selCharacterId === row.id) nextTick(locateCurrent)
}
/* 收起整列：窄档是抽屉的相反动作（原型 app.mjs:98 的 toggle-left 在 <1100 走 runtime.drawer），宽档落 charPrefs */
function collapse() {
  if (narrow.value) {
    shell?.closeDrawer?.()
    return
  }
  if (shell) return shell.toggleRoster()
  const one = ui.charPrefs[view.value] || ui.charPrefs.profile
  void ui.setPref('charPrefs', { ...ui.charPrefs, [view.value]: { ...one, leftClosed: true } })
}
</script>

<template>
  <div class="char-roster">
    <header class="char-roster-head">
      <OIcon name="user" :size="17" />
      <h2>人物名录</h2>
      <button class="char-icon-btn" type="button" title="收起人物名录" aria-label="收起人物名录" aria-expanded="true" @click="collapse">
        <OIcon name="back" :size="14" />
      </button>
    </header>

    <label class="char-search">
      <OIcon name="search" :size="14" />
      <input
        ref="queryEl"
        type="text"
        :value="ui.charQuery"
        placeholder="搜索姓名、别名、标签…"
        aria-label="搜索人物"
        autocomplete="off"
        @input="onQuery"
      />
      <button v-if="ui.charQuery" class="char-icon-btn" type="button" title="清除搜索" aria-label="清除搜索" @click="clearQuery">
        <OIcon name="close" :size="12" />
      </button>
    </label>

    <div class="char-filters" @keydown.esc.capture="handleFilterEscape">
      <NConfigProvider abstract :theme="darkTheme" :theme-overrides="FILTER_THEME_OVERRIDES">
        <NSelect
          size="small"
          filterable
          placeholder="全部角色"
          :input-props="{ 'aria-label': '按角色筛选' }"
          :value="ui.charRole"
          :options="roleOptions"
          @update:value="onRole"
          @update:show="menuOpen.role = $event"
        />
        <NSelect
          size="small"
          filterable
          placeholder="全部标签"
          :input-props="{ 'aria-label': '按标签筛选' }"
          :value="ui.charTag"
          :options="tagOptions"
          @update:value="onTag"
          @update:show="menuOpen.tag = $event"
        />
      </NConfigProvider>
    </div>

    <div class="char-roster-label">
      <span>{{ filtering ? '筛选结果' : '全部人物' }}</span>
      <button v-if="currentInList && rows.length > 1" class="char-locate" type="button" @click="locateCurrent">定位当前</button>
      <span>{{ rows.length }} 人</span>
    </div>
    <p v-if="filtering && work.activeCharacter && !currentInList" class="char-filtered-current">
      当前人物「{{ work.activeCharacter.name || '未命名' }}」不在筛选结果中
    </p>

    <div ref="listEl" class="char-roster-list" data-char-scroll="roster">
      <button
        v-for="c in rows"
        :key="c.id"
        type="button"
        class="char-person"
        :class="{ on: work.selCharacterId === c.id }"
        :aria-current="work.selCharacterId === c.id ? 'true' : undefined"
        :title="c.name || '未命名'"
        @click="pick(c)"
      >
        <span class="char-portrait" :style="faceStyle(c)" aria-hidden="true">
          <img v-if="avatarUrl(c)" :src="avatarUrl(c)" alt="" />
          <template v-else>{{ characterInitial(c.name) }}</template>
        </span>
        <span class="char-person-copy">
          <strong>{{ c.name || '未命名' }}</strong>
          <small v-if="c.role || c.aliases">{{ subtitle(c) }}</small>
        </span>
        <OIcon class="char-person-go" name="caret-right" :size="12" />
      </button>

      <div v-if="!rows.length" class="char-roster-empty">
        <template v-if="filtering">
          <p>没有找到符合条件的人物</p>
          <button class="char-btn small" type="button" @click="clearFilters(); queryEl?.focus()">清除筛选</button>
        </template>
        <template v-else>
          <p>还没有人物。</p>
        </template>
      </div>
    </div>

    <footer class="char-roster-foot has-wheel">
      <button class="char-btn" type="button" @click="create">
        <OIcon name="plus" :size="13" />
        <span>新建人物</span>
      </button>
      <button class="char-btn" type="button" data-act="open-char-wheel" title="打开角色随机轮盘" @click="shell?.openWheel?.()">
        <OIcon name="wheel" :size="13" />
        <span>随机轮盘</span>
      </button>
    </footer>
  </div>
</template>
