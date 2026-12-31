<script setup>
import { computed, defineAsyncComponent, inject, onDeactivated, ref, watch } from 'vue'
import { useWorkStore } from '../../../../stores/work'
import { useOutlineLoreTargets } from '../lore/useOutlineLoreTargets'
import { OUTLINE_LAYOUT_KEY } from './outline-layout'
import Glyph from './OutlineGlyph.vue'

const LorePeek = defineAsyncComponent(() => import('../lore/LorePeek.vue'))
const props = defineProps({ node: { type: Object, required: true }, beforeOpen: { type: Function, required: true } })
const work = useWorkStore()
const layout = inject(OUTLINE_LAYOUT_KEY)
const dock = computed(() => layout && !layout.narrow.value && layout.leftVisible.value ? layout.leftPanel.value : null)
const links = useOutlineLoreTargets(computed(() => props.node), work)
const peek = ref(null)
watch(() => props.node, () => { peek.value = null })
onDeactivated(() => { peek.value = null })
</script>

<template>
  <nav v-if="links.length" class="ol-text-links" aria-label="关联设定">
    <Glyph name="link" :size="14" />
    <button v-for="target in links" :key="target.id" type="button"
      :title="'侧边查看 · ' + target.title" :aria-pressed="peek?.kind === target.kind && peek.id === target.id"
      @mousedown.prevent @click="peek = target">{{ target.title }}</button>
  </nav>
  <LorePeek v-if="peek" v-model:peek="peek" reader :dock-target="dock" :docked="!!dock" :before-open="beforeOpen" />
</template>
