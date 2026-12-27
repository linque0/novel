<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import {
  applyBackupJson, COUNT_LABELS, downloadRestoreCopy, formatCount, formatStamp, verifyRestoreCopy
} from '../settings-data-actions.js'
import SettingsDialog from '../SettingsDialog.vue'

const props = defineProps({ candidate: { type: Object, required: true } })
const emit = defineEmits(['close'])
const visible = ref(false)
const agree = ref(false)
const busy = ref(false)
const error = ref('')
const copyStep = ref('')
let pendingCopy

function close() {
  if (busy.value) return
  visible.value = false
  setTimeout(() => emit('close'), 0)
}

// 浏览器下载和选文件分别由一次主动点击触发。关闭或离开页面视作取消。
function requestCopy(json) {
  return new Promise((resolve, reject) => {
    pendingCopy = { json, resolve, reject }
    copyStep.value = 'download'
  })
}

function endCopy(ok, failure) {
  const copy = pendingCopy
  pendingCopy = null
  copyStep.value = ''
  if (failure) copy?.reject(failure)
  else copy?.resolve(ok)
}

async function handleCopy() {
  const copy = pendingCopy
  if (!copy || copyStep.value === 'reading') return
  const download = copyStep.value === 'download'
  copyStep.value = 'reading'
  try {
    if (download) {
      await downloadRestoreCopy(copy.json)
      if (copy === pendingCopy) copyStep.value = 'verify'
    } else {
      const ok = await verifyRestoreCopy(copy.json)
      if (copy === pendingCopy) endCopy(ok)
    }
  } catch (err) {
    if (copy === pendingCopy) endCopy(false, err)
  }
}

async function confirm() {
  if (!agree.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await applyBackupJson(props.candidate, requestCopy)
  } catch (err) {
    error.value = String(err?.message || err)
    busy.value = false
    agree.value = false
  }
}

onMounted(() => { visible.value = true })
onBeforeUnmount(() => endCopy(false))
</script>

<template>
  <SettingsDialog :open="visible" wide :closable="!busy" title="确认恢复备份" @update:open="close">
    <p>备份创建于 {{ formatStamp(candidate.createdAt) }}，格式 v{{ candidate.version }}。</p>
    <p style="overflow-wrap: anywhere">将替换作品库 {{ candidate.target }} 中的作品、回收站、草稿、历史、附件和偏好。密钥需重新配置，检索索引将重建。</p>
    <p>数量对比（当前 → 备份）</p>
    <div class="restore-summary">
      <div v-for="(label, key) in COUNT_LABELS" :key="key">
        <span>{{ label }}</span>
        <strong>{{ formatCount(candidate.current[key]) }} → {{ formatCount(candidate.library[key]) }}</strong>
      </div>
    </div>
    <p v-if="candidate.missing.length" class="dialog-note">
      旧版备份缺少{{ candidate.missing.join('、') }}。恢复将清空这些项目，无法补回文件中没有的记录。
    </p>
    <template v-if="copyStep">
      <p role="status">临时副本过大或空间不足。请下载恢复前副本，再选择刚下载的 JSON 文件核验。核验通过后继续恢复，日后可用该文件退回。</p>
    </template>
    <template v-else>
      <p class="dialog-note">临时副本可在本窗口的数据页撤销，有效期 10 分钟。超过 4 MB 或空间不足时，须另存并验证副本，之后可用文件退回。</p>
      <label class="confirm-line">
        <input id="restore-agree" v-model="agree" type="checkbox" :disabled="busy" />
        <span>我已核对目标和内容，同意替换整个作品库。</span>
      </label>
    </template>

    <template #footer>
      <template v-if="copyStep">
        <button type="button" class="btn" @click="endCopy(false)">取消恢复</button>
        <button type="button" class="btn" :disabled="copyStep === 'reading'" @click="handleCopy">
          {{ copyStep === 'download' ? '下载恢复前副本' : copyStep === 'verify' ? '选择副本并核验' : '正在读取…' }}
        </button>
      </template>
      <template v-else>
        <button type="button" class="btn" data-act="dialog-close" :disabled="busy" @click="close">取消</button>
        <button type="button" class="btn danger" data-act="restore-confirm" :disabled="!agree || busy" @click="confirm">
          {{ busy ? '正在确认保存并恢复…' : '恢复备份' }}
        </button>
      </template>
    </template>
    <template #error>{{ error }}</template>
  </SettingsDialog>
</template>
