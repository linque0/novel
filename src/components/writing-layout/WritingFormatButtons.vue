<script setup>
// 工具栏和「更多功能」共用同一组命令及选区状态。
defineProps({ chain: Function, isActive: Function, headings: Boolean, inMenu: Boolean })
</script>

<template>
  <button type="button" class="tb" data-act="bold" :class="{ on: isActive('bold') }" title="加粗" @click="chain().toggleBold().run()"><b>B</b></button>
  <button type="button" class="tb" data-act="italic" :class="{ on: isActive('italic') }" title="斜体" @click="chain().toggleItalic().run()"><i>I</i></button>
  <button type="button" class="tb" data-act="underline" :class="{ on: isActive('underline') }" title="下划线" @click="chain().toggleUnderline().run()"><u>U</u></button>
  <button type="button" class="tb" data-act="strike" :class="{ on: isActive('strike') }" title="删除线" @click="chain().toggleStrike().run()"><s>S</s></button>
  <span v-if="!inMenu" class="tb-sep" />
  <template v-if="headings">
    <button type="button" class="tb" data-act="paragraph" :class="{ on: isActive('paragraph') }" title="正文" @click="chain().setParagraph().run()">正文</button>
    <button v-for="level in 3" :key="level" type="button" class="tb" :data-act="'h' + level"
      :class="{ on: isActive('heading', { level }) }" :title="['标题一', '标题二', '标题三'][level - 1]"
      @click="chain().toggleHeading({ level }).run()">H{{ level }}</button>
    <span v-if="!inMenu" class="tb-sep" />
  </template>
</template>
