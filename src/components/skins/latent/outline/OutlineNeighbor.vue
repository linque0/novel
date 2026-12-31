<script setup>
import { computed } from 'vue'
import Glyph from './OutlineGlyph.vue'
import ReadingThumb from '../reading/ReadingThumb.vue'

const props = defineProps({ node: { type: Object, required: true }, label: String, previous: Boolean })
defineEmits(['navigate'])
const excerpt = computed(() => {
  const text = props.node.text || ''
  // 截取后再解析，长篇邻项也只处理视口附近的文字。显示纯文本，避免挂载额外编辑器。
  const part = props.previous ? text.slice(-480) : text.slice(0, 480)
  const plain = part.replace(/\[\[([^\[\]|\n]+)(?:\|([^\[\]\n]+))?\]\]/g, (_, title, alias) => alias || title)
    .replace(/\s+/g, ' ').trim()
  return plain === props.label ? '' : plain
})
</script>

<template>
  <button type="button" class="ol-neighbor" :class="{ previous }" :title="label" @click="$emit('navigate', node)">
    <span class="ol-neighbor-head">
      <small>{{ previous ? '上一条' : '下一条' }}</small>
      <strong>{{ label }}</strong>
      <ReadingThumb :node="node" count-only />
      <Glyph name="chevron" :size="14" />
    </span>
    <span v-if="excerpt" class="ol-excerpt"><span>{{ excerpt }}</span></span>
  </button>
</template>
