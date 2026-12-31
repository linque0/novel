<!-- 每一段持有自己的原始节点和图片序号。阅读区、侧边速查复用同一份只读排版。 -->
<script setup>
import { computed } from 'vue'
import { loreContentHtml } from '../../../../services/lore-editor-dom.js'
import { readerImageIndex } from '../../../../services/reader-images.js'
import { isReadingTitle } from './lore-reader.js'

const props = defineProps({ node: { type: Object, required: true }, heading: Boolean, compact: Boolean })
const emit = defineEmits(['preview'])
const content = computed(() => {
  const node = props.node
  const html = loreContentHtml(node)
  const canTitle = props.heading && isReadingTitle(node)
  if (!/<img\b/i.test(html)) return { title: canTitle ? html : '', body: canTitle ? '' : html }

  // 只在展示副本上加懒加载、键盘操作和标题分隔。旧插图保持原有顺序。
  const fragment = document.createElement('template')
  fragment.innerHTML = html
  const hidden = []
  fragment.content.querySelectorAll('img').forEach((image, index) => {
    image.referrerPolicy = 'no-referrer'
    image.loading = 'lazy'
    image.decoding = 'async'
    image.draggable = false
    image.tabIndex = 0
    image.setAttribute('role', 'button')
    image.setAttribute('aria-label', '放大查看第 ' + (index + 1) + ' 张插图')
    if (image.dataset.loreImageHidden === 'true') hidden.push(index)
  })
  if (props.heading && node.text?.trim() && node.text.trim().length <= 48) {
    const pictures = []
    while (fragment.content.lastChild?.matches?.('img[data-reader-image]')) {
      const img = fragment.content.lastChild
      pictures.push(img.outerHTML)
      img.remove()
    }
    if (pictures.length) {
      const title = fragment.innerHTML
      const body = pictures.reverse().join('')
      if (isReadingTitle({ text: node.text, html: title })) return { title, body, hidden }
      return { body: title + body, hidden }
    }
  }
  return { body: fragment.innerHTML, hidden }
})
function open(event) {
  if (event.target.tagName !== 'IMG') return
  event.preventDefault()
  event.stopPropagation()
  const index = readerImageIndex(event.target, event.currentTarget)
  if (index >= 0) emit('preview', props.node.id, index)
}
</script>

<template>
  <component v-if="content.title || (heading && !content.body)" :is="compact ? 'h2' : 'h1'"
    :class="{ 'lore-detail-title': !compact }" v-html="content.title || '（空节点）'" />
  <slot />
  <div v-if="content.body" :class="compact ? 'peek-prose' : 'lore-detail-body lore-embedded-images'"
    @click="open" @keydown.enter="open" @keydown.space="open" v-html="content.body" />
  <template v-if="!compact">
    <button v-for="index in content.hidden" :key="index" type="button" class="lore-image-hidden-notice"
      :title="'查看第 ' + (index + 1) + ' 张插图的恢复选项'" @click.stop="emit('preview', node.id, index)">
      第 {{ index + 1 }} 张图片已隐藏
    </button>
  </template>
</template>

<style scoped>
.lore-detail-body :deep(img), .peek-prose :deep(img) { max-width: 100%; height: auto; cursor: zoom-in; }
.lore-detail-body :deep(img:focus-visible), .peek-prose :deep(img:focus-visible) {
  outline: 2px solid var(--lore-green);
  outline-offset: 2px;
}
.lore-detail-body :deep(img[data-reader-image]) { display: block; margin-block: 10px; }
.lore-detail-body :deep(img[data-lore-image-hidden=true]), .peek-prose :deep(img[data-lore-image-hidden=true]) { display: none; }
.peek-prose :deep(img) { max-height: 140px; object-fit: contain; }
</style>
