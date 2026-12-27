<script setup>
defineProps({
  plan: { type: Object, required: true },
  report: Object
})
</script>

<template>
  <div class="export-preview">
    <template v-if="plan.paths.length">
      <details>
        <summary>
          预览 · {{ plan.browser ? '将发起' : '将生成' }} {{ plan.paths.length }} {{ plan.browser ? '次下载' : '个文件' }}
          <template v-if="plan.mode === 'zip'">（ZIP 内含 {{ plan.entries.length }} 个文件）</template>
          <template v-if="plan.renamedFolders"> · {{ plan.renamedFolders }} 个同名卷已顺延编号</template>
        </summary>
        <div class="export-paths" tabindex="0" aria-label="预计文件名">
          <div v-for="path in plan.paths" :key="path">{{ path }}</div>
          <template v-if="plan.mode === 'zip'">
            <div v-for="entry in plan.entries" :key="entry.path" class="zip-entry">{{ entry.path }}</div>
          </template>
        </div>
      </details>
      <p v-if="plan.browser">
        <template v-if="plan.mode === 'chapters'">逐章下载不分目录，浏览器可能拦截多次下载。可用 ZIP 保留卷目录。</template>
        <template v-if="plan.mode === 'zip'">压缩包按卷分目录，按章序编号。</template>
        同名下载由浏览器处理，请在下载列表确认结果。
      </p>
      <p v-else>
        <template v-if="plan.mode !== 'merge'">按卷分目录，按章序编号。</template>
        保留已有文件，重名时在新文件名后加上 (2)、(3)…
      </p>
    </template>
    <p v-else>请选择要导出的章节。</p>
    <div v-if="report" role="alert" class="export-report">
      <p>{{ report.message }}</p>
      <details v-if="report.pending.length > 1">
        <summary>查看未完成文件</summary>
        <div class="export-paths" tabindex="0" aria-label="未完成文件名">
          <div v-for="path in report.pending" :key="path">{{ path }}</div>
        </div>
      </details>
    </div>
  </div>
</template>

<style scoped>
.export-preview {
  flex: none;
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.export-preview summary { cursor: pointer; font-weight: 600; }
.export-preview p { margin: 3px 0 0; }
.export-paths { max-height: min(140px, 20vh); overflow: auto; padding: 4px 0; }
.zip-entry { padding-inline-start: 14px; }
.export-report { margin-top: 6px; color: var(--warning, currentColor); }
</style>
