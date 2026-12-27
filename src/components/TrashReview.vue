<script setup>
defineProps({ entry: { type: Object, required: true }, plan: { type: Object, required: true }, busy: Boolean })
const emit = defineEmits(['check'])
</script>

<template>
  <section class="trash-review" aria-label="恢复清单">
    <strong>恢复「{{ entry.name }}」</strong>
    <small>{{ entry.work }} · {{ entry.path }}</small>
    <p v-if="plan.note">{{ plan.note }}</p>
    <p v-if="entry.table === 'mubu'">同时恢复同批删除的 {{ plan.ids.length - 1 }} 个子项。</p>
    <p v-if="plan.conflict" role="alert">{{ plan.conflict }}</p>
    <p v-if="entry.table === 'volumes'" aria-live="polite">已选 {{ plan.choices.filter(c => c.checked).length }} / {{ plan.choices.length }} 章</p>
    <label v-for="(choice, i) in plan.choices" :key="choice.id" :class="{ changed: choice.changed }">
      <input type="checkbox" :checked="choice.checked" :disabled="busy || choice.disabled"
        @change="emit('check', choice, $event.target.checked)" />
      <span>{{ i + 1 }}. {{ choice.title }}
        <small>{{ choice.current ? choice.current + ' · ' : '' }}{{ choice.reason }}</small>
      </span>
    </label>
  </section>
</template>

<style scoped>
.trash-review { display: grid; gap: 8px; overflow-wrap: anywhere; line-height: 1.5; }
.trash-review p { margin: 0; }
.trash-review small { display: block; color: var(--set-muted, var(--text-dim, inherit)); }
.trash-review label { display: flex; gap: 10px; align-items: center; padding: 8px 4px; border-top: 1px solid var(--panel-line, var(--border)); }
.trash-review input { flex-shrink: 0; width: 16px; height: 16px; }
.trash-review .changed, .trash-review [role=alert] { font-weight: 600; }
</style>
