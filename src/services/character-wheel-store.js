/**
 * 角色随机轮盘持久化层：
 * - 统一存放在 db.appconfig['charwheel:v1']（无需升级 Dexie schema，自动随全库 JSON 备份恢复）；
 * - 写入前做 plain JSON 纯化，规避 Vue Proxy 导致的 Dexie DataCloneError；
 * - 写入后广播 'charwheel-changed' 事件，保持多窗口状态一致。
 */
import { db } from '../db/database'
import { broadcastAppEvent } from './appbus'
import { createBuiltinWheels, normalizeWheel, normalizeWheelPrefs } from './character-wheel-model.js'

export const CHAR_WHEEL_CONFIG_KEY = 'charwheel:v1'

function plainClone(value) {
  return JSON.parse(JSON.stringify(value))
}

export function normalizeWheelConfig(raw) {
  const prefs = normalizeWheelPrefs(raw?.prefs)

  let wheels = []
  if (raw && Array.isArray(raw.wheels) && raw.wheels.length) {
    wheels = raw.wheels.map((w, idx) => normalizeWheel(w, idx)).filter(Boolean)
  }
  if (!wheels.length) {
    wheels = createBuiltinWheels()
  }

  return {
    version: 1,
    wheels,
    prefs
  }
}

export async function loadCharWheelConfig() {
  try {
    const row = await db.appconfig.get(CHAR_WHEEL_CONFIG_KEY)
    return normalizeWheelConfig(row?.value)
  } catch {
    return normalizeWheelConfig(null)
  }
}

export async function saveCharWheelConfig(config) {
  const normalized = normalizeWheelConfig(config)
  await db.appconfig.put({
    key: CHAR_WHEEL_CONFIG_KEY,
    value: plainClone(normalized)
  })
  broadcastAppEvent('charwheel-changed')
  return normalized
}
