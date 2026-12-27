/**
 * 书架（Bookshelf）Pinia 状态管理：维护作品列表、最近打开统计与新建/改名/软删操作。
 * updateWork 采用先 flushAll 再 refresh，避免防抖定时器未落盘时被旧库数据回盖。
 */
import { defineStore } from 'pinia'
import { listWorks, createWorkRow, seedWorkDefaults, trashRepo } from '../db/repo'
import { confirmTrash } from '../services/trash-guards.js'
import { withTrashWrite, trashAction } from '../services/trash-sync.js'
import { db } from '../db/database'
import { autosave } from '../services/autosave'
import { useUiStore } from './ui'

export const useShelfStore = defineStore('shelf', {
  state: () => ({
    works: [],
    loading: false,
    openStats: {} // { [workId]: { lastOpenedAt, openCount } }，存在 appconfig
  }),
  actions: {
    async refresh() {
      this.loading = true
      try {
        if (import.meta.env.VITE_WEB_DEMO === 'true') {
          const { ensureWebDemoSeeded } = await import('../services/web-demo')
          await ensureWebDemoSeeded()
        }
        const [works, statsRow] = await Promise.all([
          listWorks(),
          db.appconfig.get('shelf:openStats')
        ])
        this.works = works
        this.openStats = statsRow?.value && typeof statsRow.value === 'object' ? statsRow.value : {}
      } finally {
        this.loading = false
      }
    },
    /** 每次真正打开作品时调用：记录最近打开时间并累加次数（不写 works 表） */
    async recordOpen(workId) {
      if (!workId) return
      try {
        /* 先读最新表再合并：面板独立窗口也会记打开，避免用旧内存覆盖别的窗口的计数 */
        const row = await db.appconfig.get('shelf:openStats')
        const latest = row?.value && typeof row.value === 'object' ? row.value : {}
        const prev = latest[workId] || {}
        const next = {
          ...latest,
          [workId]: {
            lastOpenedAt: Date.now(),
            openCount: (Number(prev.openCount) || 0) + 1
          }
        }
        this.openStats = next
        await db.appconfig.put({ key: 'shelf:openStats', value: next })
      } catch (err) {
        console.warn('[shelf] 记录作品打开信息失败', err)
      }
    },
    async createWork(payload) {
      const work = await createWorkRow(payload)
      await seedWorkDefaults(work.id, { withVolume: payload.withVolume !== false, freeLoreEntries: useUiStore().skin === 'dsh' })
      await this.refresh()
      return work
    },
    async updateWork(work, patch) {
      Object.assign(work, patch)
      autosave.mark('works', work)
      /* 防抖写有 1s 延迟：若直接 refresh 会把库里的旧行读回来、覆盖刚做的修改
       * （编辑切换封面/标题不生效的根因）——先flush再refresh */
      await autosave.flushAll()
      await this.refresh()
    },
    async deleteWork(work) {
      if (!work?.id || work.deletedAt) return false
      const id = work.id
      return trashAction(async () => {
        const impact = await trashRepo.impact(id)
        if (!await confirmTrash('删除作品', '确认将《' + impact.title + '》移入回收站？作品包含 ' +
          impact.text + '。此前单独删除的内容仍会保留在回收站。', '删除这部作品')) return false
        await withTrashWrite(id, 'works', () => {
          if (useUiStore().view === 'work') throw new Error('请先关闭正在编辑的作品。')
          return trashRepo.remove({ table: 'works', id, workId: id, name: impact.title, impact: impact.text })
        })
        await this.refresh()
        return true
      })
    }
  }
})
