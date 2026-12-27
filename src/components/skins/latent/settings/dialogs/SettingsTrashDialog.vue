<script setup>
/* 回收站（总稿 app.mjs:56-59,90-95 trashBody/showTrash）。
 *
 * 列表读全库软删条目：右栏写的是「此设备上的内容 N 项」，弹窗里的「全部 N」必须是同一个数，
 * 否则作者会以为还有条目没显示。还原/彻底删除仍走 work store 的既有动作（不直连 IndexedDB）。
 * 彻底删除的二次确认由页面换成另一个弹窗（openDialog 的语义就是替换），这里只上报请求。 */
import { computed, inject, onMounted, ref, watch } from 'vue'
import { useTrashReview } from '../../../../../composables/useTrashReview.js'
import TrashReview from '../../../../../components/TrashReview.vue'
import { kindLabel, TRASH_KINDS, formatStamp } from '../settings-data-actions.js'
import { SETTINGS_TOAST_KEY } from '../settings-toast.js'
import SettingsDialog from '../SettingsDialog.vue'

const props = defineProps({
  filter: { type: String, default: 'all' }
})
const emit = defineEmits(['close', 'changed', 'purge', 'update:filter'])

const toast = inject(SETTINGS_TOAST_KEY, null)

const visible = ref(false)
const { rows, counts, error, busy, review, reload, cancel, start, check, confirm } = useTrashReview(row => {
  toast?.show('已恢复「' + row.name + '」。')
  emit('changed')
})

const tabs = computed(() => {
  const list = [{ kind: 'all', label: '全部', count: counts.value.all || 0 }]
  for (const item of TRASH_KINDS) {
    const count = counts.value[item.kind] || 0
    if (count > 0) list.push({ kind: item.kind, label: item.label, count })
  }
  return list
})
const filtered = computed(() => (props.filter === 'all' ? rows.value : rows.value.filter((row) => row.kind === props.filter)))

function close() {
  if (busy.value) return
  visible.value = false
  setTimeout(() => emit('close'), 0)
}

watch(counts, data => {
  if (props.filter !== 'all' && !data[props.filter]) emit('update:filter', 'all')
})

function pick(kind) {
  emit('update:filter', kind)
}

function stamp(row) {
  const text = formatStamp(row.deletedAt)
  return text ? `${kindLabel(row.kind)} · ${text}` : kindLabel(row.kind)
}

function requestPurge(row) {
  emit('purge', row)
  visible.value = false
}

onMounted(async () => {
  visible.value = true
  await reload()
})
</script>

<template>
  <SettingsDialog :open="visible" :closable="!busy" :title="review ? '恢复清单' : '回收站'" wide @update:open="close">
    <TrashReview v-if="review" :entry="review.row" :plan="review.plan" :busy="busy" @check="check" />
    <div v-if="!review" class="trash-tabs" role="group" aria-label="按内容筛选回收站">
      <button
        v-for="tab in tabs"
        :key="tab.kind"
        type="button"
        data-act="trash-filter"
        :data-kind="tab.kind"
        :class="{ on: props.filter === tab.kind }"
        @click="pick(tab.kind)"
      >
        {{ tab.label }} {{ tab.count }}
      </button>
    </div>

    <div v-if="!review">
      <div v-for="row in filtered" :key="row.table + ':' + row.id" class="trash-row">
        <div>
          <strong>{{ row.name }}</strong>
          <small>{{ row.work }} · {{ row.path }} · {{ row.childCount }} 个子项</small>
          <small>{{ stamp(row) }} · {{ row.trashBatchId ? '批次 ' + row.trashBatchId.slice(0, 8) : '旧记录' }}</small>
          <small v-if="row.action === 'dissolve'">解散时移至「{{ row.target }}」</small>
          <small v-if="row.legacy && row.table === 'volumes'">缺少原成员记录，只能恢复空卷。</small>
          <small v-if="row.legacy && row.table === 'characters'">旧版已物理删除的关系和坐标无法自动重建。</small>
          <small v-if="row.blocked">请先恢复所属作品。</small>
        </div>
        <button type="button" class="btn small" data-act="trash-restore" :data-id="row.id" :disabled="busy || row.blocked" @click="start(row)">恢复</button>
        <button type="button" class="btn soft small" v-if="row.canPurge" data-act="trash-purge" :data-id="row.id" :disabled="busy || row.blocked" @click="requestPurge(row)">彻底删除</button>
      </div>
      <div v-if="!filtered.length" class="empty">
        <h2>回收站是空的</h2>
        <p>删除的条目会先保留在这里。</p>
      </div>
    </div>

    <template #footer>
      <template v-if="review">
        <button type="button" class="btn" :disabled="busy" @click="cancel">取消</button>
        <button type="button" class="btn primary" :disabled="busy" data-act="trash-confirm-restore" @click="confirm">确认恢复</button>
      </template>
      <button v-else type="button" class="btn" data-act="dialog-close" :disabled="busy" @click="close">完成</button>
    </template>
    <template #error>{{ error }}</template>
  </SettingsDialog>
</template>
