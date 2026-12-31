// 图谱只允许修改作者建立的关系。投影、汇总线、双链和自动提及没有写入入口。
// 新建要求 before === null，解除要求 after === null。漏传参数不等同于解除。
export function assertRelationChange(before, after) {
  const valid = row => row === null || (row && typeof row === 'object' && !Array.isArray(row))
  if ((!before && !after) || !valid(before) || !valid(after)) throw Error('关系操作参数不完整')
}

export function relationPatch(row, edits) {
  const clean = (key, max) => {
    const value = String(edits[key] ?? row[key] ?? '').trim()
    if (value.length > max || (key === 'label' && !value)) throw Error('请检查关系名称或描述的长度')
    return value
  }
  return { ...row, label:clean('label',12), reverseLabel:clean('reverseLabel',12), description:clean('description',120) }
}

export function createRelationHistory(write) {
  const past = [], future = []
  let pending = false
  const state = () => ({ canUndo:!pending && !!past.length, canRedo:!pending && !!future.length })
  async function commit(before, after, success) {
    if (pending) throw Error('正在保存关系，请稍后操作')
    pending = true
    try {
      await write(before, after)
      success()
      return true
    } finally { pending = false }
  }
  return {
    state,
    async apply(before, after) {
      assertRelationChange(before, after)
      const copy = row => row ? JSON.parse(JSON.stringify(row)) : null
      const change = { before:copy(before), after:copy(after) }
      return commit(change.before, change.after, () => {
        past.push(change)
        if (past.length > 50) past.shift()
        future.length = 0
      })
    },
    async move(undo) {
      const from = undo ? past : future, to = undo ? future : past
      const entry = from.at(-1)
      if (!entry) return false
      return commit(undo ? entry.after : entry.before, undo ? entry.before : entry.after, () => to.push(from.pop()))
    }
  }
}
