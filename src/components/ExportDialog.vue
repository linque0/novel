<!-- 正文导出与设置窗口共用选章、命名、预览与写入结果。 -->
<script setup>
import { computed, watch } from 'vue'
import { NModal, NButton, NCheckbox, useMessage } from 'naive-ui'
import { useGlazeMuseum } from '../composables/useGlazeMuseum'
import { useOriginalAppearance } from '../composables/useOriginalAppearance.js'
import { useChapterExport } from '../composables/useChapterExport.js'
import { isLatentSkin } from '../skins/registry'
import { useWorkStore } from '../stores/work'
import { useUiStore } from '../stores/ui'
import { EXPORT_FORMATS, EXPORT_MODES } from '../services/export-plan.js'
import ExportPreview from './ExportPreview.vue'
import OIcon from './OIcon.vue'

const work = useWorkStore()
const ui = useUiStore()
const msg = useMessage()
const { museumPopoverClass, museumLight } = useGlazeMuseum()
const { originalOverlayClass } = useOriginalAppearance()
const latent = computed(() => isLatentSkin(ui.skin))

const {
  format, mode, picked, rows, groups, allOn, plan, busy, report, canStop, stopping, exportLabel,
  toggleAll, groupOn, groupPartial, toggleChapters, reset, stop, run
} = useChapterExport(() => work.work, () => work.volumes, () => work.chapters)

watch(() => ui.exportOpen, (open) => {
  if (open) reset()
}, { immediate: true })

async function doExport() {
  try {
    const result = await run()
    if (!result?.complete) return
    if (result.browser) msg.info(result.message)
    else msg.success(result.message)
    ui.exportOpen = false
  } catch (e) {
    msg.error('导出失败，' + (e.message || e))
  }
}
</script>

<template>
  <NModal
    :class="['export-dialog', museumPopoverClass, originalOverlayClass, { 'latent-export-dialog': latent }]"
    :data-glaze-light="museumLight"
    :show="ui.exportOpen"
    :mask-closable="!busy"
    :close-on-esc="!busy"
    :closable="!busy"
    preset="card"
    :title="latent ? undefined : '导出正文'"
    aria-label="导出正文"
    close-focusable
    :style="{ width: latent ? 'min(620px, calc(100vw - 32px))' : 'min(520px, calc(100vw - 32px))' }"
    @update:show="(v) => (ui.exportOpen = v)"
  >
    <template v-if="latent" #header>
      <div class="exp-heading">
        <span class="exp-heading-icon" aria-hidden="true"><OIcon name="download" :size="20" /></span>
        <div class="exp-heading-text">
          <h2>导出正文</h2>
          <p v-if="work.work" :title="work.work.title">{{ work.work.title || '未命名作品' }}</p>
        </div>
      </div>
    </template>
    <p v-if="originalOverlayClass" class="original-dialog-note">选择需要导出的章节，按卷序与章序生成文件。已选 {{ plan.entries.length }} / {{ rows.length }} 章。</p>
    <fieldset class="original-export-options exp-options" :disabled="busy">
      <div class="exp-tree">
        <div class="exp-all">
          <NCheckbox :checked="allOn" :disabled="busy || !rows.length" :indeterminate="plan.entries.length > 0 && !allOn" @update:checked="toggleAll">
            全选章节<span v-if="!latent">（{{ rows.length }}）</span>
          </NCheckbox>
          <span v-if="latent" class="exp-count">共 {{ rows.length }} 章</span>
        </div>
        <div v-for="g in groups" :key="g.id ?? '__loose__'" class="exp-group">
          <div class="exp-vol">
            <NCheckbox :checked="groupOn(g)" :disabled="busy || !g.chapters.length" :indeterminate="groupPartial(g)" @update:checked="(v) => toggleChapters(g.chapters, v)">
              <span class="exp-title" :title="g.label">{{ g.label }}</span>
              <span class="exp-vol-count">（{{ g.chapters.length }}）</span>
            </NCheckbox>
          </div>
          <div class="exp-chs">
            <NCheckbox
              v-for="c in g.chapters"
              :key="c.id"
              class="exp-ch"
              :checked="picked.has(c.id)"
              :disabled="busy"
              @update:checked="(v) => toggleChapters([c], v)"
            >
              <span class="exp-title" :title="c.title || '未命名章节'">{{ c.title || '未命名章节' }}</span>
            </NCheckbox>
          </div>
        </div>
        <p v-if="!rows.length" class="original-dialog-note exp-empty" role="status">当前作品没有可导出的正文。</p>
      </div>
      <div class="exp-fmt" role="group" aria-label="文件格式">
        <span class="exp-fmt-label">格式</span>
        <button
          v-for="item in EXPORT_FORMATS" :key="item.value" type="button" class="om-chip"
          :class="{ on: format === item.value }" :aria-pressed="format === item.value" @click="format = item.value"
        >{{ item.label }}</button>
      </div>
      <div class="exp-fmt" role="group" aria-label="导出方式">
        <span class="exp-fmt-label">方式</span>
        <button
          v-for="item in EXPORT_MODES" :key="item.value" type="button" class="om-chip"
          :class="{ on: mode === item.value }" :aria-pressed="mode === item.value" @click="mode = item.value"
        >{{ item.label }}</button>
      </div>
      <ExportPreview :plan="plan" :report="report" />
    </fieldset>
    <template #footer>
      <div class="original-dialog-actions exp-actions">
        <span v-if="latent || busy" class="exp-selection" role="status">
          {{ stopping ? '正在停止…' : busy ? `正在导出 ${plan.entries.length} 章…` : `已选 ${plan.entries.length} / ${rows.length} 章` }}
        </span>
        <NButton size="small" :disabled="busy && !canStop" @click="busy ? stop() : (ui.exportOpen = false)">
          {{ busy ? '停止导出' : '取消' }}
        </NButton>
        <NButton size="small" type="primary" :loading="busy" :disabled="busy || !plan.entries.length" @click="doExport">
          {{ exportLabel }}
        </NButton>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
.exp-options { border: 0; padding: 0; margin: 0; min-width: 0; }
.exp-tree {
  max-height: 320px;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: var(--space-2);
}
.exp-all {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: var(--space-2);
  border-bottom: 1px solid var(--border);
  margin-bottom: var(--space-2);
}
.exp-vol {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  font-size: var(--fs-sm);
  cursor: pointer;
  padding: 3px 0;
}
.exp-chs {
  padding-left: 18px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 2px 10px;
}
.exp-ch { min-width: 0; font-size: var(--fs-sm); }
.exp-vol :deep(.n-checkbox) { min-width: 0; max-width: 100%; }
.exp-ch :deep(.n-checkbox__label), .exp-vol :deep(.n-checkbox__label) {
  min-width: 0;
  display: flex;
  align-items: center;
}
.exp-title {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.exp-vol-count { flex: none; }
.exp-fmt {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-top: var(--space-3);
}
.exp-fmt-label {
  font-size: var(--fs-sm);
  color: var(--text-dim);
}
.exp-fmt .om-chip { background: transparent; font-family: inherit; }
.exp-empty { padding: 8px 0; }
.exp-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }

</style>

<style>
.export-dialog:not(.latent-export-dialog).n-card { max-height: calc(100dvh - 48px); }
.export-dialog:not(.latent-export-dialog) > .n-card-content { min-height: 0; overflow: auto; }

body[data-skin='dsh'] .n-modal-container:has(.latent-export-dialog) > .n-modal-mask {
  background-color: rgb(25 16 33 / .3);
}

body[data-skin='dsh'] .latent-export-dialog.n-modal.n-card {
  transition-property: opacity, transform, box-shadow;
  --export-list: var(--panel-hover);
  --export-list-head: var(--panel-base);
  --export-wash: var(--panel-hover);
  --export-line: var(--panel-line);
  --export-control-line: var(--panel-control);
  --export-scroll: var(--panel-control);
  --export-ink: var(--panel-ink);
  --export-quiet: var(--panel-quiet);
  --export-accent: var(--panel-accent);
  --export-accent-wash: var(--panel-active);
  --export-check: var(--panel-accent);
  --export-check-mark: var(--panel-base);
  --export-primary: var(--panel-accent);
  --export-on-primary: var(--panel-base);
  --n-close-icon-color: var(--export-quiet) !important;
  --n-close-icon-color-hover: var(--export-ink) !important;
  --n-close-icon-color-pressed: var(--export-ink) !important;
  --n-close-color-hover: var(--export-wash) !important;
  --n-close-color-pressed: var(--export-accent-wash) !important;
  max-height: calc(100dvh - 28px);
  overflow: hidden;
}
/* 控件放在与侧栏共用的反光层上方。 */
.latent-export-dialog > :is(.n-card-header, .n-card-content, .n-card__footer) {
  position: relative;
  z-index: 2;
}
body[data-skin='dsh'] .latent-export-dialog .n-card-header {
  padding: 17px 22px 14px;
  border-bottom: 1px solid var(--export-line);
}
.latent-export-dialog .n-card-content {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: auto;
  padding: 16px 22px;
}
.latent-export-dialog .exp-options {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
}
.latent-export-dialog .n-card__footer {
  padding: 12px 22px;
  border-top: 1px solid var(--export-line);
  background: linear-gradient(180deg, transparent, var(--export-wash));
}
.latent-export-dialog .exp-heading { display: flex; align-items: center; gap: 12px; min-width: 0; }
.latent-export-dialog .exp-heading-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 38px;
  height: 38px;
  border: 1px solid var(--export-line);
  border-radius: 12px;
  color: var(--export-accent);
  background: var(--export-wash);
}
.latent-export-dialog .n-card-header__close {
  --n-border-radius: 50% !important;
}
.latent-export-dialog .exp-heading-text { min-width: 0; }
.latent-export-dialog .exp-heading h2 { margin: 0; color: var(--export-ink); font: 600 23px/1.35 var(--nsx-serif, serif); }
.latent-export-dialog .exp-heading p {
  margin: 2px 0 0;
  color: var(--export-quiet);
  font: 400 12px/1.5 var(--nsx-sans, sans-serif);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.latent-export-dialog .exp-tree {
  flex: 0 1 auto;
  min-height: 40px;
  max-height: min(340px, 43vh);
  padding: 0;
  border-color: var(--export-line);
  border-radius: 12px;
  background: var(--export-list);
  box-shadow: inset 0 1px 4px var(--export-list);
  scroll-padding-block-start: 42px;
}
.latent-export-dialog :is(.exp-tree, .n-card-content) {
  scrollbar-width: thin;
  scrollbar-color: var(--export-scroll) transparent;
}
.latent-export-dialog .exp-all {
  position: sticky;
  z-index: 1;
  top: 0;
  margin: 0;
  padding: 9px 12px;
  border-color: var(--export-line);
  background: var(--export-list-head);
  backdrop-filter: blur(6px);
}
.latent-export-dialog .exp-group { padding: 8px 12px; }
.latent-export-dialog .exp-group + .exp-group { border-top: 1px solid var(--export-line); }
.latent-export-dialog .exp-vol { padding: 2px 0; }
.latent-export-dialog .exp-vol .exp-title { font-weight: 600; }
.latent-export-dialog .exp-vol-count { color: var(--export-quiet); font-weight: 400; }
.latent-export-dialog .exp-chs { padding-inline-start: 18px; gap: 2px 10px; }
.latent-export-dialog .exp-ch { padding: 3px 4px; border-radius: 6px; }
.latent-export-dialog .exp-ch:hover { background: var(--export-wash); }
.latent-export-dialog .exp-empty { padding: 0 12px; color: var(--export-quiet); }
.latent-export-dialog .n-checkbox {
  --n-text-color: var(--export-ink) !important;
  --n-border: 1px solid var(--export-control-line) !important;
  --n-color-checked: var(--export-check) !important;
  --n-border-checked: 1px solid var(--export-check) !important;
  --n-border-focus: 1px solid var(--export-accent) !important;
  --n-box-shadow-focus: 0 0 0 2px var(--export-accent-wash) !important;
  --n-check-mark-color: var(--export-check-mark) !important;
}
.latent-export-dialog .n-checkbox__label { color: var(--export-ink); }
.latent-export-dialog .exp-count,
.latent-export-dialog .exp-selection,
.latent-export-dialog .exp-fmt-label,
.latent-export-dialog .export-preview { color: var(--export-quiet); font-size: 12px; }
.latent-export-dialog .exp-fmt { flex: none; gap: 6px; margin-top: 12px; }
.latent-export-dialog .exp-fmt-label { margin-inline-end: 4px; }
.latent-export-dialog .exp-fmt .om-chip {
  border: 1px solid var(--export-line);
  border-radius: var(--nsx-pill, 999px);
  background: var(--export-wash);
  color: var(--export-ink);
  font-size: 12px;
  line-height: 1.4;
  padding: 6px 10px;
}
.latent-export-dialog .exp-fmt .om-chip:hover { border-color: var(--export-quiet); }
.latent-export-dialog .exp-fmt .om-chip.on {
  background: var(--export-accent-wash);
  border-color: var(--export-accent);
  color: var(--export-accent);
}
.latent-export-dialog .exp-selection { margin-inline-end: auto; }
.latent-export-dialog .exp-actions .n-button {
  --n-border-radius: var(--nsx-pill, 999px) !important;
  --n-height: 32px !important;
}
.latent-export-dialog .exp-actions .n-button--default-type {
  --n-text-color: var(--export-ink) !important;
  --n-text-color-hover: var(--export-accent) !important;
  --n-text-color-focus: var(--export-accent) !important;
  --n-text-color-pressed: var(--export-accent) !important;
  --n-color: var(--export-wash) !important;
  --n-color-hover: var(--export-wash) !important;
  --n-color-focus: var(--export-wash) !important;
  --n-color-pressed: var(--export-accent-wash) !important;
  --n-border: 1px solid var(--export-line) !important;
  --n-border-hover: 1px solid var(--export-control-line) !important;
  --n-border-focus: 1px solid var(--export-accent) !important;
  --n-border-pressed: 1px solid var(--export-accent) !important;
}
.latent-export-dialog .exp-actions .n-button--primary-type {
  --n-text-color: var(--export-on-primary) !important;
  --n-text-color-hover: var(--export-on-primary) !important;
  --n-text-color-pressed: var(--export-on-primary) !important;
  --n-text-color-focus: var(--export-on-primary) !important;
  --n-color: var(--export-primary) !important;
  --n-color-hover: color-mix(in srgb, var(--export-primary), var(--export-accent) 20%) !important;
  --n-color-pressed: var(--export-primary) !important;
  --n-color-focus: var(--export-primary) !important;
  --n-border: 1px solid transparent !important;
  --n-border-hover: 1px solid transparent !important;
  --n-border-pressed: 1px solid transparent !important;
  --n-border-focus: 1px solid transparent !important;
}
.latent-export-dialog .om-chip:focus-visible,
.latent-export-dialog .n-button:focus-visible,
.latent-export-dialog .n-checkbox:focus-visible,
.latent-export-dialog .n-card-header__close:focus-visible {
  outline: 2px solid var(--export-accent);
  outline-offset: 2px;
}
@media (max-width: 860px) {
  .latent-export-dialog .exp-chs { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 540px), (max-height: 530px) {
  body[data-skin='dsh'] .latent-export-dialog .n-card-header,
  .latent-export-dialog .n-card-content,
  .latent-export-dialog .n-card__footer { padding: 10px 14px; }
}
</style>
