<script setup>
defineProps({ mode: { type: String, required: true } })
const emit = defineEmits(['change'])
</script>

<template>
  <div class="lore-map-modes" role="tablist" aria-label="导图模式">
    <button v-for="item in [{ id: 'hierarchy', label: '层级导图' }, { id: 'relations', label: '关系星系' }]"
      :key="item.id" type="button" role="tab" :class="{ on: mode === item.id }" :aria-selected="mode === item.id"
      @click="emit('change', item.id)">{{ item.label }}</button>
  </div>
</template>
