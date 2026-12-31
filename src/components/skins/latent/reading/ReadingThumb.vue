<script setup>
import { computed } from 'vue'
import OIcon from '../../../OIcon.vue'
import { readerImageCount, readerImages } from '../../../../services/reader-images.js'

const props = defineProps({ node: Object, countOnly: Boolean })
const count = computed(() => props.node ? readerImageCount(props.node) : 0)
const first = computed(() => !props.countOnly && count.value
  ? readerImages(props.node).find(item => item.src && !item.hidden) : null)
</script>

<template>
  <span v-if="count" class="reading-thumb" :aria-label="count + ' 张插图'">
    <img v-if="first" referrerpolicy="no-referrer" :src="first.src" alt="" loading="lazy" decoding="async" draggable="false" />
    <OIcon v-else name="image" :size="13" />
    <span>{{ count }} 图</span>
  </span>
</template>

<style scoped>
.reading-thumb {
  display: inline-flex;
  align-items: center;
  flex: none;
  gap: 4px;
  font-size: 11px;
  line-height: 1.2;
  color: var(--panel-quiet);
  white-space: nowrap;
  vertical-align: middle;
  font-variant-numeric: tabular-nums;
}
.reading-thumb img {
  width: 36px;
  height: 28px;
  object-fit: cover;
  border-radius: 5px;
  border: 1px solid var(--panel-line);
}
</style>
