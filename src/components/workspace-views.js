import { WORK_NAVIGATION } from './app-navigation.js'

// 保留正文编辑器同步挂载。书架和工作区共用相同的模块入口，转场开始即可并行加载。
const views = {
  OutlineCenter: () => import('./OutlineCenter.vue'),
  CharacterCenter: () => import('./CharacterCenter.vue'),
  MubuTree: () => import('./MubuTree.vue'),
  MubuView: () => import('./MubuView.vue'),
  SnippetCenter: () => import('./SnippetCenter.vue'),
  LatentOutlineCenter: () => import('./skins/latent/outline/OutlineCenter.vue'),
  CharactersWorkspace: () => import('./skins/latent/characters/CharactersWorkspace.vue'),
  LoreWorkspace: () => import('./skins/latent/lore/LoreWorkspace.vue'),
  SnippetsWorkspace: () => import('./skins/latent/snippets/SnippetsWorkspace.vue')
}

const original = {
  outline: [views.OutlineCenter],
  characters: [views.CharacterCenter],
  lore: [views.MubuTree, views.MubuView],
  snippets: [views.SnippetCenter]
}
const latent = {
  outline: [views.LatentOutlineCenter],
  characters: [views.CharactersWorkspace],
  lore: [views.LoreWorkspace],
  snippets: [views.SnippetsWorkspace]
}
const prepared = new Set()
const pending = new Map()

export function prepareWorkspaceTab(tab, isLatent) {
  const loaders = (isLatent ? latent : original)[tab]
  if (!Array.isArray(loaders) || prepared.has(loaders)) return null
  if (pending.has(loaders)) return pending.get(loaders)
  const task = Promise.all(loaders.map(load => load())).then(() => {
    prepared.add(loaders)
    return true
  }, () => false).finally(() => pending.delete(loaders))
  pending.set(loaders, task)
  return task
}

// 一次空闲只准备一个相邻模块，不创建组件或读取作品内容。正在输入时让出主线程。
export function scheduleAdjacentViews(tab, isLatent, canLoad) {
  const index = WORK_NAVIGATION.findIndex(item => item.key === tab)
  if (index < 0 || !window.requestIdleCallback) return () => {}
  const adjacent = [WORK_NAVIGATION[index + 1], WORK_NAVIGATION[index - 1]]
    .filter(item => item && item.key !== 'chapters')
  let idle, cancelled = false
  function schedule() {
    if (cancelled || !adjacent.length) return
    idle = window.requestIdleCallback(async () => {
      if (cancelled || !canLoad()) return
      await prepareWorkspaceTab(adjacent.shift().key, isLatent)
      schedule()
    })
  }
  schedule()
  return () => {
    cancelled = true
    if (idle != null) window.cancelIdleCallback(idle)
  }
}

export default views
