<!-- 模式③ 角色生成预览与微调卡：
     - 支持本地要素一键拼装预览，以及桌面版可选 AI 融合塑形预览；
     - 所有字段均可直接编辑微调，确认后写入 work.characters 并跳转人物卷宗。 -->
<script setup>
import { computed, ref, watch } from 'vue'
import OIcon from '../../../../OIcon.vue'
import { splitTagString, uniqTags } from '../../../../../services/character-tags.js'

const props = defineProps({
  draft: { type: Object, required: true },
  sourceLabel: { type: String, default: '本地要素拼装' },
  aiAvailable: { type: Boolean, default: false },
  aiBusy: { type: Boolean, default: false },
  aiStatusText: { type: String, default: '' },
  aiError: { type: String, default: '' }
})

const emit = defineEmits(['back', 'confirm', 'ai-generate', 'ai-cancel'])

const ROLE_PRESETS = ['主角', '配角', '反派', '导师', '盟友', '旁观者', '龙套']

const local = ref({
  name: '',
  aliases: '',
  role: '配角',
  tagsText: '',
  fields: [],
  content: ''
})

function syncFromProp(d) {
  if (!d) return
  local.value = {
    name: String(d.name || ''),
    aliases: String(d.aliases || ''),
    role: String(d.role || '配角'),
    tagsText: (d.tags || []).join(' / '),
    fields: Object.entries(d.fields || {}).map(([key, value], idx) => ({
      id: `f_${idx}_${key}`,
      key,
      value: String(value ?? '')
    })),
    content: String(d.content || '')
  }
}

watch(() => props.draft, syncFromProp, { immediate: true, deep: true })

const roleList = computed(() => uniqTags(splitTagString(local.value.role)))

function toggleRole(r) {
  const list = roleList.value.includes(r)
    ? roleList.value.filter((x) => x !== r)
    : [...roleList.value, r]
  local.value.role = list.join('/')
}

function addField() {
  local.value.fields.push({
    id: `f_${Date.now().toString(36)}`,
    key: `设定${local.value.fields.length + 1}`,
    value: ''
  })
}

function removeField(idx) {
  local.value.fields.splice(idx, 1)
}

function confirmCreate() {
  const fieldsObj = {}
  for (const row of local.value.fields) {
    const k = String(row.key || '').trim()
    if (!k || k === '一句话') continue
    fieldsObj[k] = String(row.value ?? '').trim()
  }
  emit('confirm', {
    name: String(local.value.name || '').trim() || '未命名新角色',
    aliases: String(local.value.aliases || '').trim(),
    role: uniqTags(splitTagString(local.value.role)).slice(0, 12).join('/') || '配角',
    tags: uniqTags(splitTagString(local.value.tagsText)),
    fields: fieldsObj,
    content: String(local.value.content || '').trim()
  })
}
</script>

<template>
  <div class="cw-preview">
    <div class="cw-preview-head">
      <div>
        <span class="cw-preview-badge">{{ sourceLabel }}</span>
        <h3>角色档案预览</h3>
      </div>
      <div class="cw-preview-head-actions">
        <button
          v-if="aiAvailable && !aiBusy"
          type="button"
          class="cw-btn soft small"
          title="用当前已配置的 AI 模型将抽中要素深度融合为完整人设"
          @click="emit('ai-generate')"
        >
          <OIcon name="sparkle" :size="12" />
          <span>AI 融合生成</span>
        </button>
        <button
          v-else-if="aiBusy"
          type="button"
          class="cw-btn danger small"
          @click="emit('ai-cancel')"
        >
          <span>中止生成</span>
        </button>
      </div>
    </div>

    <div v-if="aiBusy" class="cw-ai-banner">
      <span class="cw-spinner" aria-hidden="true"></span>
      <span>{{ aiStatusText || '正在调用模型融合抽选要素，塑形人物档案…' }}</span>
    </div>
    <div v-else-if="aiError" class="cw-ai-error">
      <span>{{ aiError }}</span>
    </div>

    <div class="cw-preview-scroll" :inert="aiBusy">
      <label class="cw-field">
        <span>人物姓名</span>
        <input v-model="local.name" type="text" class="cw-preview-name" placeholder="为这个角色起名" />
      </label>

      <div class="cw-preview-pair">
        <div class="cw-field">
          <span>角色定位</span>
          <input v-model="local.role" type="text" placeholder="主角 / 导师" />
          <div class="cw-chip-wrap">
            <button
              v-for="r in ROLE_PRESETS"
              :key="r"
              type="button"
              class="cw-chip"
              :class="{ on: roleList.includes(r) }"
              @click="toggleRole(r)"
            >{{ r }}</button>
          </div>
        </div>
        <label class="cw-field">
          <span>别名 / 称呼</span>
          <input v-model="local.aliases" type="text" placeholder="多个用 / 分隔" />
        </label>
      </div>

      <label class="cw-field">
        <span>人物标签</span>
        <input v-model="local.tagsText" type="text" placeholder="用 / 或空格分隔" />
      </label>

      <div class="cw-field">
        <div class="cw-field-head">
          <span>自定义字段</span>
          <button type="button" class="cw-btn soft tiny" @click="addField">
            <OIcon name="plus" :size="11" />
            <span>添加字段</span>
          </button>
        </div>
        <div v-if="local.fields.length" class="cw-preview-fields">
          <div v-for="(row, idx) in local.fields" :key="row.id" class="cw-preview-field-row">
            <input v-model="row.key" type="text" class="cw-pf-key" placeholder="字段名" />
            <input v-model="row.value" type="text" class="cw-pf-val" placeholder="设定内容" />
            <button type="button" class="cw-icon-mini danger" title="移除字段" @click="removeField(idx)">
              <OIcon name="close" :size="11" />
            </button>
          </div>
        </div>
        <p v-else class="cw-tiny-note">暂无自定义字段</p>
      </div>

      <label class="cw-field">
        <span>人物小传</span>
        <textarea v-model="local.content" rows="7" placeholder="写下角色的来历、执念与故事张力……"></textarea>
      </label>
    </div>

    <footer class="cw-preview-foot">
      <button type="button" class="cw-btn soft" :disabled="aiBusy" @click="emit('back')">返回调整要素</button>
      <button type="button" class="cw-btn primary" :disabled="aiBusy" @click="confirmCreate">
        <OIcon name="check" :size="13" />
        <span>确认创建并打开卷宗</span>
      </button>
    </footer>
  </div>
</template>
