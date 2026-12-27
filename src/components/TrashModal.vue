<script setup>
import { useGlazeMuseum } from '../composables/useGlazeMuseum'
const { museumPopoverClass, museumLight } = useGlazeMuseum()
import { useOriginalAppearance } from '../composables/useOriginalAppearance.js'
const { originalOverlayClass } = useOriginalAppearance()
import { computed, watch } from 'vue'
import { NModal, NTabs, NTabPane, NButton, NEmpty, NPopconfirm } from 'naive-ui'
import { useUiStore } from '../stores/ui'
import { useTrashReview } from '../composables/useTrashReview.js'
import { TRASH_KINDS, purgeTrashRow } from './skins/latent/settings/settings-data-actions.js'
import TrashReview from './TrashReview.vue'

const ui = useUiStore()
const { work, rows, busy, review, error, start, check, cancel, confirm, reload } =
  useTrashReview(() => window.$msg?.success('条目已恢复'), () => ui.trashOpen)
const tabs = computed(() => TRASH_KINDS.map(kind => ({
  ...kind, rows: rows.value.filter(row => row.kind === kind.kind)
})).filter(tab => tab.rows.length))
const fmt = t => new Date(t).toLocaleString('zh-CN')
watch(() => ui.trashOpen, open => {
  cancel()
  if (open) void reload()
})

async function purge(row) {
  if (busy.value) return false
  busy.value = true
  error.value = ''
  try {
    await purgeTrashRow(work, row)
    await reload()
    window.$msg?.success('条目已彻底删除')
  } catch (err) {
    error.value = String(err?.message || err)
    return false
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <NModal :class="[museumPopoverClass, originalOverlayClass]" :data-glaze-light="museumLight" v-model:show="ui.trashOpen" :mask-closable="!busy" :close-on-esc="!busy" :closable="!busy" preset="card" title="回收站" style="width: 640px">
    <p v-if="originalOverlayClass && rows.length" class="original-dialog-note">共 {{ rows.length }} 条已删除资料。恢复后可继续编辑；彻底删除需要确认且无法撤销。</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <div v-if="review" style="max-height:62vh;overflow:auto">
      <TrashReview :entry="review.row" :plan="review.plan" :busy="busy" @check="check" />
      <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:16px">
        <NButton :disabled="busy" @click="cancel">取消</NButton>
        <NButton type="primary" :loading="busy" @click="confirm">确认恢复</NButton>
      </div>
    </div>
    <NEmpty v-else-if="!rows.length" description="回收站是空的" style="margin: 30px 0" />
    <NTabs v-else type="line" size="small">
      <NTabPane v-for="tab in tabs" :key="tab.kind" :name="tab.kind" :tab="tab.label + ' (' + tab.rows.length + ')'">
        <div style="max-height:55vh;overflow:auto">
          <div v-for="row in tab.rows" :key="row.table + ':' + row.id" class="trash-row">
            <div style="flex:1;min-width:0;overflow-wrap:anywhere">
              <strong>{{ row.name }}</strong> · {{ row.childCount }} 个子项
              <div class="dim">{{ row.work }} / {{ row.path }}</div>
              <div class="dim">{{ fmt(row.deletedAt) }} · {{ row.trashBatchId ? '批次 ' + row.trashBatchId.slice(0, 8) : '旧记录' }}</div>
              <div v-if="row.blocked" class="dim">请先恢复所属作品。</div>
            </div>
            <NButton size="tiny" :disabled="busy || row.blocked" @click="start(row)">恢复</NButton>
            <NPopconfirm v-if="row.canPurge" :class="[museumPopoverClass, originalOverlayClass]" :data-glaze-light="museumLight" positive-text="彻底删除" negative-text="取消" @positive-click="purge(row)">
              <template #trigger>
                <NButton size="tiny" :disabled="busy || row.blocked" quaternary type="error">彻底删除</NButton>
              </template>
              彻底删除「{{ row.name }}」{{ row.childCount ? '及同批 ' + row.childCount + ' 个子项' : '' }}？此操作无法撤销。
            </NPopconfirm>
          </div>
        </div>
      </NTabPane>
    </NTabs>
  </NModal>
</template>

<style scoped>
.trash-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 4px;
  border-bottom: 1px solid var(--border);
  font-size: 13px;
}
.trash-row .dim {
  color: var(--text-dim);
  font-size: 11px;
  margin-left: 8px;
}
</style>
