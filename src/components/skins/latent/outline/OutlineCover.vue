<script setup>
import { computed } from 'vue'
import Glyph from './OutlineGlyph.vue'
import { coverOf, cropStyle } from './outline-cover.js'

const props = defineProps({ node:Object, title:String })
defineEmits(['show','edit'])
const cover = computed(() => coverOf(props.node))
</script>

<template>
  <div v-if="cover" class="or-cover" :class="'cover-'+node.shape">
    <img :src="cover.src" :alt="cover.alt" :style="cropStyle(cover)" loading="lazy" decoding="async"
      draggable="false" referrerpolicy="no-referrer">
    <div class="ocover-caption">
      <span>{{title || cover.alt}}</span>
      <button type="button" title="查看原图" aria-label="查看原图" @mousedown.stop @dblclick.stop @click.stop="$emit('show')">
        <Glyph name="expand" :size="14"/>
      </button>
      <button type="button" title="调整画布图片" aria-label="调整画布图片" @mousedown.stop @dblclick.stop @click.stop="$emit('edit')">
        <Glyph name="more" :size="14"/>
      </button>
    </div>
  </div>
</template>

<style scoped>
.or-cover { position:absolute; inset:1px; isolation:isolate; overflow:hidden; border-radius:inherit; }
.or-cover img { display:block; width:100%; height:100%; object-fit:cover; pointer-events:none; }
.ocover-caption {
  position:absolute; inset:auto 0 0; display:flex; align-items:center; gap:1px; padding:8px 4px 4px 10px;
  font-size:13px; line-height:1.3; color:#fff; background:linear-gradient(transparent,rgba(16,13,24,.83));
  text-shadow:0 1px 3px #1b1224;
}
.ocover-caption span { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.ocover-caption button { display:grid; place-items:center; width:23px; height:23px; cursor:pointer;
  padding:0; color:inherit; background:rgba(15,14,24,.48); border:none; border-radius:7px; }
.ocover-caption button:hover { background:rgba(15,14,24,.8); }
.cover-diamond { clip-path:polygon(50% 0,100% 50%,50% 100%,0 50%); }
.cover-para { clip-path:polygon(13.6% 0,100% 0,86.4% 100%,0 100%); }
.cover-ellipse { border-radius:50%; }
.cover-para .ocover-caption { padding-right:16%; }
.cover-diamond .ocover-caption,.cover-ellipse .ocover-caption {
  inset:50% 10% auto; padding:2px 4px; transform:translateY(-50%); background:rgba(15,14,24,.6);
}
</style>
