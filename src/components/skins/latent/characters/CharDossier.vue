<!-- 主区·人物卷宗：外壳 .char-pane[data-pane='main'] 的内容（视图为 profile 时渲染）。
     结构对照设计稿 app.mjs:31 moduleHead()、app.mjs:32 profile()、app.mjs:33 editForm()、app.mjs:37 footer()，
     滚动位置的存取由外壳按 data-char-scroll="dossier" 负责。 -->
<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import OIcon from '../../../OIcon.vue'
import DLinkTextMenu from '../../../DLinkTextMenu.vue'
import LoreRelRows from '../../../LoreRelRows.vue'
import { useWorkStore } from '../../../../stores/work'
import { useUiStore } from '../../../../stores/ui'
import { popOut } from '../../../../services/panelwindows'
import { pickFiles, arrayBufferToBlob, imageMime, IMAGE_EXTS } from '../../../../services/fileio'
import { jumpTo } from '../../../../services/doublelinks'
import { rolesOf, primaryRole, aliasesOf, splitTagString, uniqTags } from '../../../../services/character-tags'
import { tagColor } from '../../../../services/tagcolors'
import { createCharacterDraft } from '../../../../services/character-biographies.js'
import { appearanceChapters, characterInitial, characterRelations, LEGACY_NOTE_KEY, profileBiographies, profileFields } from './character-reading.js'
import { editorDrafts, publishAssets } from '../../../../services/editor-drafts.js'
import { fingerprint } from '../../../../services/snippet-history.js'
import { autosave } from '../../../../services/autosave.js'
import { applyCharacterDraftPatch } from '../../../../services/character-wheel-model.js'

const shell = inject('charShell', null)
const work = useWorkStore()
const ui = useUiStore()

const c = computed(() => work.activeCharacter)
const narrow = computed(() => !!shell?.narrow?.value)
const view = computed(() => shell?.view?.value || (work.charView === 'graph' ? 'graph' : 'profile'))
const workTitle = computed(() => work.work?.title || '未命名作品')

const draft = ref(null)
const editing = computed(() => !!draft.value)
const profile = computed(() => draft.value || c.value)
const saving = ref(false)
const { characters, attachments, preview } = editorDrafts(ui)
const draftStatus = ref({})
const reading = ref(false)
const readError = ref('')
const readRetryEl = ref(null)
const tagsDraft = ref('')
const fieldNames = ref({})
const avatarPreview = ref('')
const originalDraft = shallowRef(null)
let session = null
let request = 0
const menuOpen = ref(false)
const moreEl = ref(null)
const editEl = ref(null)
const scrollEl = ref(null)
const editError = ref('')
let readingTop = 0
const nameEl = ref(null)
const dlMenu = ref(null)

const customFields = computed(() => profileFields(profile.value?.fields, editing.value))
const roles = computed(() => rolesOf(profile.value))
const roleText = computed(() => primaryRole(c.value) || '未定角色')
const otherRoles = computed(() => roles.value.slice(1).join(' / '))
const aliases = computed(() => aliasesOf(c.value))
const biographies = computed(() => profileBiographies(c.value))
const relEntries = computed(() => c.value ? [
  ...characterRelations(c.value.id, work.liveCharacters, work.liveRelations),
  ...work.loreLinksOf('character', c.value.id)
] : [])
const appearances = computed(() => appearanceChapters(c.value, work.liveChapters))
const showAllChapters = ref(false)
const chapterLimit = 6
const visibleChapters = computed(() => showAllChapters.value ? appearances.value : appearances.value.slice(0, chapterLimit))
const avatarUrl = computed(() => {
  void work.urlTick
  return avatarPreview.value || (profile.value?.avatarAssetId ? work.assetUrl(profile.value.avatarAssetId) : '')
})
const faceStyle = computed(() => ({ '--char-tone': tagColor(profile.value?.name || '人') }))
const initial = computed(() => characterInitial(profile.value?.name))

watch([() => profile.value?.avatarAssetId, () => work.work?.id, editing], async ([id, workId], _, onCleanup) => {
  avatarPreview.value = ''
  if (!id || !workId) return
  let active = true
  onCleanup(() => { active = false })
  try {
    const url = await preview(workId, id)
    if (!active) return
    if (url) avatarPreview.value = url
    else await work.warmUrls([id])
  } catch { if (active) window.$msg?.error('暂时无法读取头像，请重试') }
}, { immediate: true, flush: 'sync' })

const changedFields = computed(() => {
  if (!editing.value || !c.value || !originalDraft.value) return []
  const current = createCharacterDraft(c.value)
  return Object.keys(current).filter(key => fingerprint(current[key]) !== fingerprint(originalDraft.value[key]))
})
const fieldLabels = { name: '姓名', aliases: '别名', role: '角色定位', tags: '标签', fields: '自定义字段', avatarAssetId: '头像', biographies: '人物小传' }
watch(() => c.value?.avatarAssetId, id => {
  if (id && editing.value) void work.warmUrls([id])
})
function compareField(key) {
  const value = createCharacterDraft(c.value)[key]
  if (key === 'biographies') return value.map(b => b.title + '\n' + b.content).join('\n\n')
  if (key === 'fields') return Object.entries(value).map(([k,v]) => k + '：' + v).join('\n')
  return Array.isArray(value) ? value.join(' / ') : value
}
function acceptComparison() {
  const current = createCharacterDraft(c.value)
  for (const key of changedFields.value) {
    if (fingerprint(draft.value[key]) === fingerprint(originalDraft.value[key])) {
      draft.value[key] = current[key]
      if (key === 'tags') tagsDraft.value = current.tags.join(' / ')
    }
  }
  originalDraft.value = createCharacterDraft(c.value)
  stageDraft()
}

function stageDraft() {
  if (!session || !draft.value || !originalDraft.value) return
  characters.change(session, {
    base: originalDraft.value, form: draft.value, tagsText: tagsDraft.value, fieldNames: fieldNames.value
  })
}
watch([draft, tagsDraft, fieldNames], stageDraft, { deep: true, flush: 'sync' })

async function loadDraft() {
  const token = ++request
  if (session) characters.close(session)
  session = null
  resetForm()
  readingTop = 0
  showAllChapters.value = false
  menuOpen.value = false
  saving.value = false
  readError.value = ''
  draftStatus.value = {}
  const workId = work.work?.id, id = c.value?.id
  reading.value = !!(workId && id && c.value.workId === workId)
  if (!reading.value) return
  try {
    const opened = await characters.open(workId, id, status => {
      if (request === token) draftStatus.value = status
    }, () => request === token)
    if (!opened || request !== token) return
    const value = opened.value
    if (value) {
      originalDraft.value = value.base
      tagsDraft.value = value.tagsText ?? value.form.tags.join(' / ')
      fieldNames.value = { ...value.fieldNames }
      draft.value = JSON.parse(JSON.stringify(value.form))
    }
    session = opened
  } catch {
    if (request === token) readError.value = '人物草稿读取失败，请重试后编辑'
  } finally {
    if (request === token) reading.value = false
  }
}
watch([() => work.work?.id, () => c.value?.id], loadDraft, { immediate: true, flush: 'sync' })

async function retryDraftRead() {
  const id = c.value?.id
  await loadDraft()
  await nextTick()
  if (id !== c.value?.id || document.activeElement !== document.body) return
  const target = readRetryEl.value || nameEl.value || editEl.value
  target?.focus()
}

const ROLE_PRESETS = ['主角', '配角', '反派', '导师', '盟友', '旁观者', '龙套']
const hasRole = (r) => roles.value.includes(r)

function patch(p) {
  if (draft.value) Object.assign(draft.value, p)
}
function onText(e, key) {
  patch({ [key]: e.target.value })
}
function toggleRoleChip(r) {
  const list = hasRole(r) ? roles.value.filter((x) => x !== r) : [...roles.value, r]
  patch({ role: uniqTags(list).slice(0, 12).join('/') })
}
function onTags(e) {
  tagsDraft.value = e.target.value
  patch({ tags: uniqTags(splitTagString(e.target.value)) })
}
function addField() {
  const f = { ...draft.value.fields }
  let i = 1
  while (f['字段' + i] !== undefined) i++
  f['字段' + i] = ''
  patch({ fields: f })
}
function validFieldName(oldKey) {
  if (!Object.hasOwn(fieldNames.value, oldKey)) return true
  const next = String(fieldNames.value[oldKey] ?? oldKey).trim()
  return next === oldKey || !!(next && next !== LEGACY_NOTE_KEY && draft.value.fields[next] === undefined)
}
function renameField(oldKey) {
  if (!validFieldName(oldKey)) return false
  const next = String(fieldNames.value[oldKey] ?? oldKey).trim()
  const f = { ...draft.value.fields }
  delete fieldNames.value[oldKey]
  if (next === oldKey) return true
  f[next] = f[oldKey] ?? ''
  delete f[oldKey]
  patch({ fields: f })
  return true
}
function setFieldValue(k, e) {
  patch({ fields: { ...draft.value.fields, [k]: e.target.value } })
}
function removeField(k) {
  delete fieldNames.value[k]
  const f = { ...draft.value.fields }
  delete f[k]
  patch({ fields: f })
}

function addBiography() {
  draft.value.biographies.push({ id: crypto.randomUUID(), title: '', content: '' })
}
function removeBiography(index) {
  if (draft.value.biographies.length <= 1) return
  dlMenu.value?.close()
  draft.value.biographies.splice(index, 1)
}
function onBioContext(e, biography) {
  dlMenu.value?.open(e, {
    get: () => biography.content,
    set: value => { if (draft.value?.biographies.includes(biography)) biography.content = value }
  })
}

async function changeAvatar() {
  const current = draft.value
  if (!current) return
  const files = await pickFiles(IMAGE_EXTS)
  if (!files.length || draft.value !== current || saving.value) return
  const f = files[0]
  const blob = arrayBufferToBlob(f.data, imageMime(f.ext))
  patch({ avatarAssetId: attachments.stage(session.workId, blob, f.name).assetId })
}
function removeAvatar() {
  patch({ avatarAssetId: null })
}

function startEdit() {
  if (!session || !c.value || editing.value || saving.value) return
  readingTop = scrollEl.value?.scrollTop || 0
  const base = createCharacterDraft(c.value)
  tagsDraft.value = base.tags.join(' / ')
  draft.value = createCharacterDraft(c.value)
  originalDraft.value = base
  menuOpen.value = false
  nextTick(() => {
    if (scrollEl.value) scrollEl.value.scrollTop = 0
    nameEl.value?.focus({ preventScroll: true })
  })
}
function resetForm() {
  dlMenu.value?.close()
  editError.value = ''
  draft.value = null
  originalDraft.value = null
  fieldNames.value = {}
}
function returnToProfile() {
  const id = c.value?.id
  resetForm()
  nextTick(() => {
    if (c.value?.id !== id || !editEl.value) return
    if (scrollEl.value) scrollEl.value.scrollTop = readingTop
    editEl.value.focus({ preventScroll: true })
  })
}
async function settleEdit(discard) {
  if (!session || !draft.value || !c.value || saving.value || (!discard && changedFields.value.length)) return
  if (!discard && !Object.keys(fieldNames.value).every(renameField)) {
    editError.value = '请补全字段名称，避免与已有名称重复。'
    nextTick(() => scrollEl.value?.querySelector('.char-custom-field input[aria-invalid="true"]')?.focus())
    return
  }
  editError.value = ''
  const current = session
  if (!current.value) return returnToProfile()
  saving.value = true
  try {
    if (!discard) await autosave.flushStrict()
    if (session !== current) return
    const result = await characters.settle(current, discard)
    if (work.work?.id !== current.workId) return
    const target = work.liveCharacters.find(row => row.id === current.id)
    if (target && result && !autosave.hasPending('characters', current.id)) {
      Object.assign(target, result.saved || result.conflict)
      publishAssets(work, result.assets)
    }
    if (result?.conflict) return window.$msg?.warning('人物档案已变化，请先比较两份内容')
    if (session === current) returnToProfile()
    window.$msg?.success(discard ? '已放弃本次草稿' : '档案修改已确认')
  } catch (error) {
    if (session === current && !draftStatus.value.error) {
      editError.value = error.message || '操作未完成，草稿仍保留，请重试。'
    }
  } finally {
    if (session === current) saving.value = false
  }
}
const finishEdit = () => settleEdit(false)
const discardDraft = () => settleEdit(true)
async function beforeLeave() {
  if (saving.value) return false
  if (!session?.dirty) return true
  try {
    await autosave.flushStrict()
    return !session?.dirty
  } catch (error) {
    ui.autosave.notice = error.message
    return false
  }
}

function pickRel(e) {
  jumpTo({ kind: e.otherKind, id: e.otherId })
}
function addRel() {
  if (!c.value) return
  menuOpen.value = false
  ui.loreRelationPanel = { kind: 'character', id: c.value.id, x: Math.max(8, Math.min(420, window.innerWidth - 380)), y: 140 }
}

async function splitOut() {
  const row = c.value
  menuOpen.value = false
  if (!row) return
  await popOut(work, 'character', row.id, `${workTitle.value} · ${row.name || '未命名'}`)
}
function sendToOutline() {
  const row = c.value
  menuOpen.value = false
  if (!row) return
  work.sendCharToOutline(row.id)
  window.$msg?.success('已发送为大纲画布引用卡')
}
async function removeCharacter() {
  const row = c.value
  menuOpen.value = false
  if (row) await work.deleteCharacter(row.id)
}

/* 视图切换与两列收起：外壳下发的 toggleRoster/toggleContext + closed 优先；
   外壳未提供时回退到 charPrefs（宽档）与抽屉 / 第二屏（窄档）。 */
function switchView(next) {
  shell?.setView?.(next)
}
const closedLeft = computed(() => shell?.closed?.value?.left ?? !!(ui.charPrefs[view.value] || {}).leftClosed)
const closedRight = computed(() => shell?.closed?.value?.right ?? !!(ui.charPrefs[view.value] || {}).rightClosed)
function setClosed(side, closed) {
  const one = ui.charPrefs[view.value] || ui.charPrefs.profile
  void ui.setPref('charPrefs', { ...ui.charPrefs, [view.value]: { ...one, [side]: closed } })
}
function toggleLeft() {
  if (shell?.toggleRoster) return shell.toggleRoster()
  if (narrow.value) return shell?.openDrawer?.()
  setClosed('leftClosed', !closedLeft.value)
}
function toggleRight() {
  if (shell?.toggleContext) return shell.toggleContext()
  if (narrow.value) return shell?.showContext?.()
  setClosed('rightClosed', !closedRight.value)
}

function onDocClick(e) {
  if (!menuOpen.value) return
  if (!e.target?.closest?.('.char-foot-more')) menuOpen.value = false
}
function closeMenu() {
  menuOpen.value = false
  moreEl.value?.focus({ preventScroll: true })
}
const draftBridge = {
  beforeLeave,
  isEditingChar: (charId) => Boolean(editing.value && c.value?.id && c.value.id === charId),
  getDraftSnapshot: () => (draft.value ? JSON.parse(JSON.stringify(draft.value)) : null),
  applyDraftPatch: (patch) => {
    if (!draft.value || !patch) return false
    const touched = applyCharacterDraftPatch(draft.value, patch)
    if (touched && patch.tags !== undefined) {
      tagsDraft.value = (draft.value.tags || []).join(' / ')
    }
    return touched
  }
}

onMounted(() => {
  document.addEventListener('click', onDocClick)
  shell?.registerDraftBridge?.(draftBridge)
})
onBeforeUnmount(() => {
  document.removeEventListener('click', onDocClick)
  shell?.registerDraftBridge?.(null)
  request++
  if (session) characters.close(session)
  session = null
  resetForm()
})
</script>

<template>
  <div class="char-dossier-wrap">
    <header class="char-module-head">
      <div>
        <div class="char-crumbs">
          <span>{{ workTitle }}</span>
          <OIcon name="caret-right" :size="10" />
          <span>人物</span>
        </div>
        <h1>人物卷宗</h1>
      </div>
      <div class="char-head-actions">
        <button
          class="char-icon-btn char-head-toggle"
          data-act="toggle-left"
          type="button"
          :title="closedLeft ? '展开人物名录' : '收起人物名录'"
          :aria-label="closedLeft ? '展开人物名录' : '收起人物名录'"
          :aria-expanded="!closedLeft"
          @click="toggleLeft"
        >
          <OIcon :name="closedLeft ? 'arrow-right' : 'back'" :size="14" />
        </button>
        <span class="char-segmented" role="group" aria-label="人物视图">
          <button type="button" :class="{ on: view === 'profile' }" :aria-pressed="view === 'profile'" @click="switchView('profile')">人物卷宗</button>
          <button type="button" :class="{ on: view === 'graph' }" :aria-pressed="view === 'graph'" @click="switchView('graph')">关系剧场</button>
        </span>
        <button
          class="char-wheel-head-btn"
          type="button"
          data-act="open-char-wheel"
          title="唤出角色随机轮盘"
          @click="shell?.openWheel?.()"
        >
          <OIcon name="wheel" :size="13" />
          <span>随机轮盘</span>
        </button>
        <button
          class="char-icon-btn char-head-toggle"
          data-act="toggle-right"
          type="button"
          :title="closedRight ? '展开关系与设定' : '收起关系与设定'"
          :aria-label="closedRight ? '展开关系与设定' : '收起关系与设定'"
          :aria-pressed="closedRight"
          @click="toggleRight"
        >
          <OIcon name="arrow-right" :size="14" />
        </button>
      </div>
    </header>

    <div ref="scrollEl" class="char-content-scroll" data-char-scroll="dossier">
      <!-- 空态：app.mjs:36 blank() -->
      <div v-if="!c" class="char-blank">
        <div class="char-blank-inner">
          <OIcon name="user" :size="34" />
          <h2>众生有相</h2>
          <p>从名录选择或新建一个人物。</p>
        </div>
      </div>

      <!-- 编辑态：app.mjs:33 editForm() -->
      <div v-else-if="readError" class="char-blank" role="alert">
        {{ readError }}
        <button ref="readRetryEl" class="char-btn" type="button" @click="retryDraftRead">重试</button>
      </div>
      <form v-else-if="editing" class="char-edit" :inert="saving" @input="editError = ''" @submit.prevent="finishEdit">
        <div class="char-editing-label">
          <OIcon name="edit" :size="14" />
          <span>正在编辑 · {{ draft.name || '未命名' }}</span>
          <small v-if="!draftStatus.error" role="status">{{ draftStatus.pending ? '暂存中…' : draftStatus.saved ? '草稿已暂存' : '' }}</small>
        </div>
        <section v-if="changedFields.length" class="char-section" role="alert">
          <p>其他位置已修改档案。下方保留你的草稿，请先比较当前档案。</p>
          <details v-for="key in changedFields" :key="key" open>
            <summary>当前档案 · {{ fieldLabels[key] }}</summary>
            <span v-if="key === 'avatarAssetId'" class="char-portrait">
              <img v-if="c.avatarAssetId" :src="work.assetUrl(c.avatarAssetId)" alt="当前头像">
              <template v-else>无</template>
            </span>
            <p v-else style="white-space: pre-wrap; overflow-wrap: anywhere">{{ compareField(key) || '未填写' }}</p>
          </details>
          <button type="button" class="char-btn small" @click="acceptComparison">已核对，继续编辑</button>
        </section>

        <div class="char-avatar-edit">
          <span class="char-portrait" :style="faceStyle">
            <img v-if="avatarUrl" :src="avatarUrl" alt="" />
            <template v-else>{{ initial }}</template>
          </span>
          <div>
            <button class="char-btn small" type="button" @click="changeAvatar">
              <OIcon name="upload" :size="12" />
              <span>更换头像</span>
            </button>
            <button v-if="avatarUrl" class="char-btn small soft" type="button" @click="removeAvatar">移除</button>
          </div>
        </div>

        <label class="char-edit-field">
          <span>人物姓名</span>
          <input
            ref="nameEl"
            class="char-name-input"
            type="text"
            :value="draft.name"
            placeholder="为这个人物起名"
            autocomplete="off"
            @input="onText($event, 'name')"
          />
        </label>

        <div class="char-form-pair">
          <div class="char-edit-field">
            <span>角色定位</span>
            <input type="text" aria-label="角色定位" :value="draft.role" placeholder="主角 / 守护者" @input="onText($event, 'role')" />
            <small>多个角色用 / 分隔</small>
            <span class="char-role-chips">
              <button
                v-for="r in ROLE_PRESETS"
                :key="r"
                class="char-tag"
                :class="{ on: hasRole(r) }"
                type="button"
                @click="toggleRoleChip(r)"
              >{{ r }}</button>
            </span>
          </div>
          <label class="char-edit-field">
            <span>别名</span>
            <input type="text" :value="draft.aliases" placeholder="别名 / 称呼" @input="onText($event, 'aliases')" />
          </label>
        </div>

        <label class="char-edit-field">
          <span>人物标签</span>
          <input type="text" :value="tagsDraft" placeholder="雾港 / 灯塔" @input="onTags" />
        </label>

        <section aria-label="人物小传">
          <div class="char-field-editor-title">
            <span>人物小传</span>
            <button class="char-btn small soft" type="button" @click="addBiography">
              <OIcon name="plus" :size="11" />
              <span>添加小传</span>
            </button>
          </div>
          <div v-for="(biography, index) in draft.biographies" :key="biography.id" class="char-edit-field char-biography-edit">
            <div class="char-biography-title">
              <input v-model="biography.title" type="text" :aria-label="'第 ' + (index + 1) + ' 篇小传标题'"
                :placeholder="index ? '小传 ' + (index + 1) : '人物小传'">
              <button v-if="draft.biographies.length > 1" class="char-icon-btn" type="button" title="移除这篇小传"
                :aria-label="'移除第 ' + (index + 1) + ' 篇小传'" @click="removeBiography(index)">
                <OIcon name="trash" :size="13" />
              </button>
            </div>
            <textarea v-model="biography.content" class="char-bio" :aria-label="'第 ' + (index + 1) + ' 篇小传正文'"
              placeholder="写下这个人的经历、动机与秘密……" @contextmenu="onBioContext($event, biography)"></textarea>
          </div>
        </section>

        <div class="char-field-editor-title">
          <span>自定义字段</span>
          <button class="char-btn small soft" type="button" @click="addField">
            <OIcon name="plus" :size="11" />
            <span>添加字段</span>
          </button>
        </div>
        <div v-for="[k, v] in customFields" :key="k" class="char-custom-field">
          <input type="text" :value="fieldNames[k] ?? k" :aria-label="'字段名称：' + k" :aria-invalid="!validFieldName(k)"
            @input="fieldNames[k] = $event.target.value" @change="renameField(k)" />
          <textarea :value="v" :aria-label="k + '的内容'" @input="setFieldValue(k, $event)"></textarea>
          <button class="char-icon-btn" type="button" :title="'移除字段 ' + k" :aria-label="'移除字段 ' + k" @click="removeField(k); editError = ''">
            <OIcon name="close" :size="11" />
          </button>
        </div>

      </form>

      <!-- 阅读态：app.mjs:32 profile() -->
      <article v-else class="char-dossier">
        <div class="char-identity">
          <span class="char-portrait" :style="faceStyle" aria-hidden="true">
            <img v-if="avatarUrl" :src="avatarUrl" alt="" />
            <template v-else>{{ initial }}</template>
          </span>
          <div class="char-identity-copy">
            <div class="char-identity-meta">
              <span class="char-role-mark">{{ roleText }}</span>
              <span v-if="otherRoles">{{ otherRoles }}</span>
            </div>
            <h2>{{ c.name || '未命名' }}</h2>
            <p v-if="aliases.length" class="char-aliases">{{ aliases.join(' / ') }}</p>
            <div v-if="(c.tags || []).length" class="char-tags">
              <button
                v-for="t in c.tags"
                :key="t"
                class="char-tag"
                :class="{ on: ui.charTag === t }"
                type="button"
                :title="ui.charTag === t ? '取消标签筛选' : '按「' + t + '」筛选名录'"
                @click="ui.charTag = ui.charTag === t ? '' : t"
              >{{ t }}</button>
            </div>
          </div>
        </div>

        <section class="char-section">
          <div class="char-section-head">
            <span class="char-section-index" aria-hidden="true"></span>
            <h3>人物小传</h3>
            <button class="char-icon-btn" type="button" title="编辑人物档案" aria-label="编辑人物档案" :disabled="reading || !!readError" @click="startEdit">
              <OIcon name="edit" :size="13" />
            </button>
          </div>
          <div v-if="biographies.length" class="char-biography-list">
            <div v-for="biography in biographies" :key="biography.id">
              <h4 v-if="biographies.length > 1 || biography.title !== '人物小传'" class="char-biography-heading">{{ biography.title }}</h4>
              <div v-if="biography.paragraphs.length" class="char-prose">
                <p v-for="(p, i) in biography.paragraphs" :key="i">{{ p }}</p>
              </div>
            </div>
          </div>
          <template v-else>
            <p class="char-tiny-empty">还没有写下这个人的故事。</p>
            <button class="char-btn small" type="button" :disabled="reading || !!readError" @click="startEdit">
              <OIcon name="edit" :size="11" />
              <span>开始写小传</span>
            </button>
          </template>
        </section>

        <section class="char-section">
          <div class="char-section-head">
            <span class="char-section-index" aria-hidden="true"></span>
            <h3>自定义字段</h3>
            <button class="char-icon-btn" type="button" title="编辑自定义字段" aria-label="编辑自定义字段" :disabled="reading || !!readError" @click="startEdit">
              <OIcon name="edit" :size="13" />
            </button>
          </div>
          <dl v-if="customFields.length" class="char-field-grid">
            <div v-for="[k, v] in customFields" :key="k" class="char-field-item">
              <dt>{{ k }}</dt>
              <dd>{{ v }}</dd>
            </div>
          </dl>
          <p v-else class="char-tiny-empty">暂无自定义字段</p>
        </section>

        <section class="char-section">
          <div class="char-section-head">
            <span class="char-section-index" aria-hidden="true"></span>
            <h3>人物与设定关系</h3>
            <small>{{ relEntries.length }}</small>
            <button class="char-icon-btn" type="button" title="添加关联关系" aria-label="添加关联关系" @click="addRel">
              <OIcon name="plus" :size="13" />
            </button>
          </div>
          <LoreRelRows v-if="relEntries.length" :entries="relEntries" dossier @pick="pickRel" />
          <p v-else class="char-tiny-empty">暂无关联关系（如：人物「属于」某地点）</p>
        </section>

        <section v-if="appearances.length" class="char-section">
          <div class="char-section-head char-appearance-head">
            <span class="char-section-index" aria-hidden="true"></span>
            <h3>出场章节</h3>
            <small>按姓名和别名匹配 · {{ appearances.length }} 章</small>
            <button v-if="appearances.length > chapterLimit" type="button" class="char-btn small"
              :aria-expanded="showAllChapters" @click="showAllChapters = !showAllChapters">
              {{ showAllChapters ? '收起' : '查看全部' }}
            </button>
          </div>
          <ol class="char-appearances">
            <li v-for="chapter in visibleChapters" :key="chapter.id">
              <button type="button" class="char-btn" @click="jumpTo({ kind: 'chapter', id: chapter.id })">
                {{ chapter.title || '未命名章节' }}
              </button>
            </li>
          </ol>
        </section>
      </article>
    </div>

    <div v-if="editing && (draftStatus.error || editError)" class="char-edit-error" role="alert">
      <span>{{ draftStatus.error || editError }}</span>
      <button v-if="draftStatus.error" type="button" class="char-btn small" :disabled="saving" @click="autosave.saveNow()">重试暂存</button>
    </div>
    <footer class="char-pane-foot">
      <span class="char-foot-path">{{ workTitle }} / {{ c?.name || '人物' }}</span>
      <div v-if="editing" class="char-edit-buttons">
        <button class="char-btn" type="button" :disabled="saving" @click="discardDraft">{{ draftStatus.saved || draftStatus.pending ? '放弃草稿' : '取消' }}</button>
        <button class="char-btn primary" type="button" :disabled="saving || !!changedFields.length" @click="finishEdit">
          <OIcon name="check" :size="13" />
          <span>{{ saving ? '保存中…' : '完成' }}</span>
        </button>
      </div>
      <template v-else-if="c">
        <button class="char-icon-btn" type="button" title="删除人物" aria-label="删除人物" @click="removeCharacter">
          <OIcon name="trash" :size="13" />
        </button>
        <div class="char-foot-more" @keydown.esc.stop.prevent="closeMenu">
          <button
            ref="moreEl"
            class="char-icon-btn"
            type="button"
            title="更多"
            aria-label="更多"
            :aria-expanded="menuOpen"
            @click.stop="menuOpen = !menuOpen"
          >
            <OIcon name="dots" :size="14" />
          </button>
          <div v-if="menuOpen" class="char-foot-menu" role="menu">
            <button type="button" role="menuitem" @click="splitOut">
              <OIcon name="split" :size="12" />
              <span>拆分窗口查看</span>
            </button>
            <button type="button" role="menuitem" @click="sendToOutline">
              <OIcon name="bookmark" :size="12" />
              <span>发送为大纲引用卡</span>
            </button>
          </div>
        </div>
        <button ref="editEl" class="char-btn primary" type="button" :disabled="reading || !!readError" @click="startEdit">
          <OIcon name="edit" :size="12" />
          <span>编辑档案</span>
        </button>
      </template>
    </footer>

    <DLinkTextMenu ref="dlMenu" />
  </div>
</template>
