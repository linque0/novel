<script setup>
/* 正文实时预览（总稿 app.mjs:38 preview()）：字号与字体都读 store，写回也走 applyPref，
 * 所以它既能反映外观页的改动，也能在窄屏独立成屏时自己调（.preview-mode-buttons）。
 * 正文取当前作品首章的前三段纯文本；没有作品或空章时回落到总稿的演示文本，
 * 保证右侧永远有东西可看——预览空着就失去了「即时看到效果」的意义。 */
import { computed, inject, ref, watch } from 'vue'
import { useUiStore } from '../../../../stores/ui'
import { useWorkStore } from '../../../../stores/work'
import { stripTags } from '../../../../services/wordcount.js'
import {
  CJK_FONTS,
  checkEditorFonts,
  editorTypography,
  UI_FONT_SCALE_MIN,
  UI_FONT_SCALE_MAX,
  UI_FONT_SCALE_STEP,
  normalizeUiFontScale
} from './settings-prefs.js'
import { SETTINGS_TOAST_KEY } from './settings-toast.js'

const FALLBACK_WORK = '长夜将明'
const FALLBACK_CHAPTER = '第一章 · 雾港的灯'
const FALLBACK_BODY = [
  '林照记得每一艘进港的船，却不记得父亲离开那夜的潮汐。',
  '黄昏时分，他照例擦拭灯塔的透镜。海面上的雾比往日更浓，远处的船鸣像是从另一个年代传来。'
]
const FALLBACK_LATIN = '“三点……” The light returns at 3:00.'

const ui = useUiStore()
const work = useWorkStore()
const toast = inject(SETTINGS_TOAST_KEY, null)

const firstChapter = computed(() => work.liveChapters?.[0] || null)
const hasWork = computed(() => !!work.work?.id && !!firstChapter.value)
const runningTitle = computed(() => (hasWork.value ? work.work.title || FALLBACK_WORK : FALLBACK_WORK))
const runningIndex = computed(() => {
  if (!hasWork.value) return '01'
  return String(work.liveChapters.indexOf(firstChapter.value) + 1).padStart(2, '0')
})
const chapterTitle = computed(() => {
  if (!hasWork.value) return FALLBACK_CHAPTER
  const title = String(firstChapter.value.title || '').trim()
  return title || `第 ${Number(runningIndex.value)} 章`
})
const paragraphs = computed(() => {
  if (!hasWork.value) return FALLBACK_BODY
  const text = stripTags(String(firstChapter.value.content ?? ''))
  const rows = text.split(/\n+/).map((row) => row.trim()).filter(Boolean).slice(0, 3)
  return rows.length ? rows : FALLBACK_BODY
})

const type = computed(() => editorTypography(ui))
const uiScale = computed(() => normalizeUiFontScale(ui.uiFontScale))
const fontName = computed(() => {
  const { cjk, latin } = type.value
  return cjk.label + (latin.stack ? ' / ' + latin.label : '')
})
const sizeName = computed(() => `全局 ${uiScale.value}% · 正文 ${type.value.fontSize} px`)

const caption = ref('随设置即时变化')
watch(type, async (current, previous, onCleanup) => {
  if (typeof document === 'undefined' || !document.fonts?.load) return
  let stale = false
  onCleanup(() => { stale = true })
  caption.value = '正在载入字体…'
  const loaded = await checkEditorFonts(current, (font, sample) => document.fonts.load(font, sample)).catch(() => false)
  if (stale) return
  caption.value = loaded ? '随设置即时变化' : '部分字体未载入，已用备用字体'
  if (!loaded && previous) toast?.show('部分字体未载入，正文和预览将使用备用字体。')
}, { immediate: true })

/* ---------- 全局字体大小：窄屏预览里直接调，边界与外观页一致 ---------- */
function stepScale(delta) {
  const next = normalizeUiFontScale(uiScale.value + delta * UI_FONT_SCALE_STEP)
  if (next !== uiScale.value) ui.applyPref('uiFontScale', next)
}
function onPickFont(event) {
  ui.applyPref('editorFont', event.target.value)
}
</script>

<template>
  <aside class="preview-column" aria-label="正文实时预览">
    <div class="preview-label">
      <span>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h6a4 4 0 0 1 3 2 4 4 0 0 1 3-2h6v16h-6a4 4 0 0 0-3 2 4 4 0 0 0-3-2H3zM12 6v16" /></svg>
        正文预览
      </span>
      <small id="preview-caption" role="status">{{ caption }}</small>
    </div>

    <div class="preview-mode-buttons">
      <select id="preview-editor-font" class="select" data-pref="editorFont" aria-label="预览中文字体" :value="ui.editorFont" @change="onPickFont">
        <option v-for="(font, key) in CJK_FONTS" :key="key" :value="key">{{ font.label }}</option>
      </select>
      <div class="size-stepper">
        <button type="button" data-act="ui-scale-down" aria-label="减小全局字体大小" title="减小全局字体大小" :disabled="uiScale <= UI_FONT_SCALE_MIN" @click="stepScale(-1)">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14" /></svg>
        </button>
        <output id="preview-mobile-size">{{ uiScale }}<small>%</small></output>
        <button type="button" data-act="ui-scale-up" aria-label="增大全局字体大小" title="增大全局字体大小" :disabled="uiScale >= UI_FONT_SCALE_MAX" @click="stepScale(1)">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        </button>
      </div>
    </div>

    <div id="preview-window" class="preview-window" :class="{ 'is-hidden': ui.topbarAutoHide }">
      <div class="preview-chrome">
        <span>{{ runningTitle }}</span>
        <span>正文</span>
      </div>
      <article class="preview-paper">
        <div class="preview-running">
          <span>{{ runningTitle }}</span>
          <span>·</span>
          <span>{{ runningIndex }}</span>
        </div>
        <h3>{{ chapterTitle }}</h3>
        <div id="preview-copy" class="preview-copy" :style="type.style">
          <p class="latin-line">{{ FALLBACK_LATIN }}</p>
          <p v-for="(line, index) in paragraphs" :key="index">{{ line }}</p>
        </div>
      </article>
    </div>

    <div class="preview-meta">
      <span id="preview-font-name">{{ fontName }}</span>
      <span id="preview-size-name">{{ sizeName }}</span>
    </div>
  </aside>
</template>
