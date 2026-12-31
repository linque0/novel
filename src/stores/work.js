/**
 * 作品核心状态 Pinia Store（useWorkStore）：
 * 统一托管当前打开作品的卷/章、旧大纲、自由画布节点（olnodes）、人物与关系、
 * 幕布设定（mubu）、条目级关联关系（lorelinks）、灵感、批注与资产链接。
 *
 * 约定：所有变更通过 autosave.mark() 纳入防抖落库管线；大纲节点与设定树自带历史撤销栈，
 * AI 提案写回统一经 applyAiProposal / undoAiApplication 审计执行。
 */
import { planLoreMove } from '../services/lore-move.js'
import { beginEditing, endEditing } from '../services/library-editors.js'
import { normalizeCanvasOpacity } from '../services/canvas-appearance.js'
import { relationTransaction, flattenRelations } from '../components/outline/canvas-relations.js'
import { defineStore } from 'pinia'
import { db, uid, now } from '../db/database'
import * as repo from '../db/repo'
import { byOrder, catalog, visibleRelations, volumePlan } from '../services/recycle-core.js'
import { confirmTrash } from '../services/trash-guards.js'
import { withTrashWrite, mergeTrashChanges, trashAction } from '../services/trash-sync.js'
import { outlineSnapshot, stepOutlineHistory } from '../services/outline-history.js'
import { planBoardChange, sameBoard, validateBoard } from '../services/outline-board.js'
import { planDissolve, planFrameDrop, planMoveUpOne } from '../services/outline-grouping.js'
import { readOutlineBundle } from '../db/outline-board.js'
import { isPopped } from '../services/panelwindows.js'
import { autosave, installWordLogHook, registerFlushHook, notifySource } from '../services/autosave'
import { stableStringify } from '../services/project/text.js'
import { countWords, stripTags } from '../services/wordcount'
import { tagColor } from '../services/tagcolors'
import { scanNoteMarks, removeNoteMark, normalizeNoteColor, noteKindOf, DEFAULT_NOTE_COLOR } from '../services/annotations'
import { useUiStore } from './ui'
import { queueProjection } from '../services/project/pipeline.js'
import { outlinePlanByRef } from '../services/project/outline-connections.js'
import { useShelfStore } from './shelf'
import { applyProposal, undoApplication } from '../services/ai/application'
import { useAiStore } from './ai'
import { chapterHash, plainChapter } from '../services/ai/contracts'
import { nextTick, watch } from 'vue'
import { searchWork, searchWorkPage } from '../services/global-search.js'
import { openReference } from '../services/search-navigation.js'
import { readWritingPosition } from '../services/writing-position.js'
import { resolveWritingChapter } from '../services/writing-position-core.js'
import { indexLoreTree, loreDescendants, lorePath, createLoreHistory, checkpointLore, stepLoreHistory } from '../services/lore-core.js'
import {
  DEFAULT_ENTRY_WEIGHT,
  isValidEntryWeight,
  normalizeEntryWeight,
  resolveEntryWeight,
  tagMetaCreatedAt,
  tagMetaWeight,
  tagWeightOf
} from '../services/lore-weights.js'
import { pickSnipCardColor } from '../components/skins/latent/snippets/snippet-model.js'

import { createWorkAssetUrls } from '../services/work-asset-urls.js'

const urlCache = createWorkAssetUrls(repo.getAssetBlob)

// 写入入口留在模块内，外部只能调用各自受确认保护的删除动作。
async function applyDirectoryChange(work, request) {
  const { workId, table } = request
  const result = await withTrashWrite(workId, table, () => {
    if (workId !== work.work?.id || work.aiApplying) throw new Error('作品已切换或正在写入，请稍后重试。')
    return request.arrange
      ? repo.trashRepo.arrange(workId, request.arrange)
      : repo.trashRepo.remove(request)
  })
  if (!Object.keys(result.saved).length) return false
  mergeTrashChanges(work, result)
  return true
}

/* 人物关系图相机的最小归一：x/y 取有限数（缺省 0），z 必须为正（缺省 1）；非法输入返回 null。 */
function normalizeCamera(cam) {
  if (!cam || typeof cam !== 'object') return null
  const x = Number(cam.x)
  const y = Number(cam.y)
  const z = Number(cam.z)
  return {
    x: Number.isFinite(x) ? x : 0,
    y: Number.isFinite(y) ? y : 0,
    z: Number.isFinite(z) && z > 0 ? z : 1
  }
}

export const useWorkStore = defineStore('work', {
  state: () => ({
    loaded: false,
    aiApplying: false,
    work: null,
    volumes: [],
    chapters: [],
    outlines: [],
    characters: [],
    relations: [],
    lorecats: [],
    lore: [],
    snippets: [],
    assets: [],
    links: [],
    mubu: [],
    mubuRevision: 0,
    loreHistories: {},
    mubuSetId: null, // 当前设定集（顶层 mubu 节点）id；appconfig mubucoll:<workId> 按作品记忆
    bookmarks: [],
    olnodes: [],
    olBoard: null,
    olBoardReadOnly: false,
    olReadEpoch: 0,
    annotations: [],
    outlineView: 'text', // 大纲视图：text 文本 | canvas 画布
    selOlnodeId: null,
    canvasFocusTick: 0, // 侧边栏请求画布居中定位的信号
    canvasFocusHandled: 0, // 首次按需加载时，搜索跳转可能早于画布挂载
    canvasPrefs: { snap: true, density: 'detail', edgeStyle: 'bezier', edgeWidth: 1.8, arrowSize: 1, showDots: true }, // 画布偏好（appconfig 按作品隔离）
    wordGoal: 0, // 每章字数目标（0 = 未设；appconfig wordgoal:<workId> 按作品隔离）
    mubuTagMeta: {}, // 设定标签创建时间 { [name]: createdAt }（appconfig mubutagmeta:<workId>；标签面板选择栏排序依据）
    lorelinks: [], // 条目级关联关系（关系链接）：设定↔设定 / 设定↔人物（Dexie v12 lorelinks 表，随作品全量载入）
    loreGraph: {}, // 关联关系图谱布局 { '<kind:id>'(中心): { '<kind:id>'(邻居): { x, y } } }（appconfig loreGraph:<workId>）
    olTypes: [], // 自定义模块类型（8.8.2-G2）：[{ name, color }]，节点以 mtype 引用
    olTagColors: {}, // 大纲卡片自定义标签色覆盖 { [name]: hex }（appconfig olTagColors:<workId>）
    olUndo: [],
    olRedo: [],
    olUndoAt: 0,
    charView: 'list', // 人物视图：list 列表 | graph 关系图
    charFocusId: null, // 关系图定位的人物 id
    charFocusTick: 0,
    charFocusHandled: 0, // 关系图已处理的定位信号（组件未挂载时请求不丢）
    prevCounts: new Map(),
    tab: 'chapters', // chapters | outline | characters | lore | snippets
    selChapterId: null,
    writingRestore: null,
    selCharacterId: null,
    selSnippetId: null,
    selOutlineId: null,
    selVolumeId: null,
    urlTick: 0
  }),

  getters: {
    mubuIndex: (state) => indexLoreTree(state.mubu),
    mubuPathIndex: (state) => new Map(state.mubu.map(node => [node.id, node])),
    liveVolumes: (s) => s.volumes.filter(v => !v.deletedAt).sort(byOrder),
    liveChapters: (s) => repo.collectExportChapters(s.volumes, s.chapters).map(item => item.ch),
    liveRelations: (s) => visibleRelations(s.characters, s.relations),
    bookmarkTargets: (s) => new Set(s.bookmarks.filter(b => !b.deletedAt).map(b => b.targetId)),
    liveBookmarks(s) {
      const titles = new Map(s.chapters.filter(c => !c.deletedAt).map(c => [c.id, c.title]))
      return s.bookmarks.filter(b => !b.deletedAt && titles.get(b.targetId))
        .map(b => ({ ...b, title: titles.get(b.targetId) }))
    },
    liveCharacters: (s) => s.characters.filter((c) => !c.deletedAt).sort((a, b) => (a.name || '').localeCompare(b.name || '')),
    liveSnippets: (s) => s.snippets.filter((x) => !x.deletedAt).sort((a, b) => b.createdAt - a.createdAt),
    liveAnnotations: (s) => s.annotations.filter((a) => !a.deletedAt).sort((a, b) => a.createdAt - b.createdAt),
    activeChapter() {
      return this.liveChapters.find((c) => c.id === this.selChapterId) || null
    },
    activeCharacter: (s) => s.characters.find((c) => c.id === s.selCharacterId && !c.deletedAt) || null,
    activeSnippet: (s) => s.snippets.find((x) => x.id === s.selSnippetId && !x.deletedAt) || null,
    chapterCount() {
      return this.liveChapters.length
    },
    /** 断线检测（8.8.2-G3）：仅统计事件节点间连线——无出边=烂尾情节，无入边=缺铺垫 */
    olBroken() {
      const evs = this.liveOlnodes().filter((n) => n.kind === 'event')
      if (evs.length < 2) return { tails: [], missing: [] }
      const hasIn = new Set()
      const hasOut = new Set()
      for (const n of evs) {
        for (const rel of this.olnodeRelsOf(n.id)) {
          if (evs.some((e) => e.id === rel.toId)) {
            hasOut.add(n.id)
            hasIn.add(rel.toId)
          }
        }
      }
      return {
        tails: evs.filter((n) => !hasOut.has(n.id)),
        missing: evs.filter((n) => !hasIn.has(n.id))
      }
    },
    totalWords() {
      return this.liveChapters.reduce((sum, c) => sum + (c.wordCount || 0), 0)
    },
    /** 当前章字数目标进度（正文字数目标底栏）：goal=0 未设目标；percent 不钳制，done 用于达标样式 */
    goalProgress() {
      const goal = this.wordGoal || 0
      const current = this.activeChapter?.wordCount || 0
      return {
        current,
        goal,
        percent: goal > 0 ? (current / goal) * 100 : 0,
        done: goal > 0 && current >= goal
      }
    },
    /** 设定标签池（由节点派生）：[{ name, color, count, createdAt, weight }]，同名恒同色；
     *  按创建时间升序（历史标签无记录视为最早），某标签从所有节点移除后自动消失 */
    mubuTags() {
      const map = new Map()
      for (const n of this.liveMubu()) {
        for (const t of n.tags || []) {
          if (!t) continue
          const hit = map.get(t)
          if (hit) hit.count++
          else map.set(t, {
            name: t,
            color: tagColor(t),
            count: 1,
            createdAt: tagMetaCreatedAt(this.mubuTagMeta[t]),
            weight: tagMetaWeight(this.mubuTagMeta[t])
          })
        }
      }
      return [...map.values()].sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name))
    },
    /** 关联关系（关系链接）可见边：两端条目仍存活（软删端点随回收站隐藏，还原即恢复） */
    liveLoreLinks: (s) => {
      const mb = new Set(s.mubu.filter((n) => !n.deletedAt).map((n) => n.id))
      const ch = new Set(s.characters.filter((c) => !c.deletedAt).map((c) => c.id))
      const alive = (kind, id) => (kind === 'mubu' ? mb.has(id) : kind === 'character' ? ch.has(id) : false)
      return s.lorelinks
        .filter((l) => alive(l.fromKind, l.fromId) && alive(l.toKind, l.toId))
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
    },
    /** 行尾关系卡片摘要：'kind:id' → { count, label, color }（label 取该侧首个关系的展示口径：
     *  出向用本体类型名，入向用反向名；color 空 = 调用侧按类型 hash 取色） */
    loreLinkSummary() {
      const m = new Map()
      const bump = (key, label, color) => {
        const hit = m.get(key)
        if (hit) hit.count++
        else m.set(key, { count: 1, label, color })
      }
      for (const l of this.liveLoreLinks) {
        bump(l.fromKind + ':' + l.fromId, l.label || '关联', l.color || '')
        bump(l.toKind + ':' + l.toId, l.reverseLabel || l.label || '关联', l.color || '')
      }
      return m
    },
    treeData() {
      const chapterNode = (c) => ({
        key: 'c:' + c.id,
        label: c.title,
        // 由正在渲染的目录行读取，正文输入不会使整棵树失效。
        get suffix() { return c.wordCount > 0 ? `${c.wordCount}字` : '' },
        type: 'chapter',
        isLeaf: true
      })
      const groups = new Map(this.liveVolumes.map(v => [v.id, []]))
      const orphans = []
      for (const c of this.liveChapters) (groups.get(c.volumeId) || orphans).push(chapterNode(c))
      const nodes = this.liveVolumes.map((v) => ({
        key: 'v:' + v.id,
        label: v.title,
        type: 'volume',
        isLeaf: false,
        children: groups.get(v.id)
      }))
      if (orphans.length) {
        nodes.push({ key: 'v:orphans', label: '未分卷', type: 'volume', isLeaf: false, children: orphans })
      }
      return nodes
    },
    /** 某章在全书的序号（依 treeData 平坦序：卷序 + 卷内序 + 未分卷；找不到返回 null 供阅读模式巨排章号用） */
    chapterOrdinal() {
      const positions = new Map(this.liveChapters.map((c, index) => [String(c.id), index + 1]))
      return id => positions.get(String(id)) ?? null
    }
  },

  actions: {
    /* ---------- 打开 / 关闭 ---------- */
    async open(workId, { chapterId = null, restorePosition = true } = {}) {
      await autosave.flushStrict()
      await beginEditing(workId)
      useAiStore().switchWork(workId)
      const b = await repo.loadWorkBundle(workId, { forOpen: true }).catch(async error => {
        if (this.work?.id) await beginEditing(this.work.id)
        else endEditing()
        throw error
      })
      useUiStore().clearChapterSearch()
      this.olBoard = null
      this.olBoardReadOnly = true
      this.olReadEpoch++
      if (this.work?.id && this.work.id !== workId) urlCache.clear()
      this.work = b.work
      this.volumes = b.volumes
      this.chapters = b.chapters
      this.outlines = b.outlines
      this.characters = b.characters
      this.relations = b.relations
      this.lorelinks = b.lorelinks
      this.lorecats = b.lorecats
      this.lore = b.lore
      this.snippets = b.snippets
      this.assets = b.assets
      this.links = b.links
      await this.migrateMubu(workId)
      if (this.work?.id !== workId) return
      const [mubu, bookmarks, annotations] = await Promise.all(
        [db.mubu, db.bookmarks, db.annotations].map(table => table.where('workId').equals(workId).toArray())
      )
      if (this.work?.id !== workId) return
      await this.migrateOlnodes(workId, b)
      if (this.work?.id !== workId) return
      const outline = await readOutlineBundle(workId)
      if (this.work?.id !== workId) return
      this.mubu = mubu
      this.bookmarks = bookmarks
      this.annotations = annotations
      this.olnodes = outline.olnodes
      this.olBoard = outline.olBoard
      this.olBoardReadOnly = outline.olBoardReadOnly
      this.olUndo = []; this.olRedo = []; this.olUndoAt = 0
      await this.loadCanvasPrefs()
      await this.loadOlTypes()
      await this.loadOlTagColors()
      await this.loadWordGoal()
      await this.loadMubuTagMeta()
      await this.loadMubuSet()
      this.ensureMubuSet()
      this.prevCounts = new Map(this.liveChapters.map((c) => [c.id, c.wordCount || 0]))
      installWordLogHook(this.prevCounts)
      this.tab = 'chapters'
      const position = restorePosition && !chapterId ? await readWritingPosition(workId) : null
      const selected = resolveWritingChapter(this, position, chapterId)
      this.selChapterId = selected?.id || null
      this.selVolumeId = selected?.volumeId || this.liveVolumes[0]?.id || null
      this.writingRestore = selected?.id === position?.chapterId ? position : null
      this.loaded = true
      await useShelfStore().recordOpen(workId)
      const ui = useUiStore()
      if (ui.experimentalAiEnabled) queueProjection(workId).catch(console.error)
      ui.view = 'work'
      ui.focusMode = false
      ui.readMode = false
    },

    async closeWork() {
      const id = this.work?.id
      try {
        if (autosave.composing) throw new Error('请先完成输入法组字，再离开作品')
        document.activeElement?.blur?.()
        const result = await autosave.flushStrict()
        if (this.work?.id !== id) return false
        if (!autosave.isCurrent(result)) throw new Error('有新的修改尚未保存，请重试')
      } catch (error) {
        useUiStore().autosave.notice = error.message
        return false
      }
      useAiStore().switchWork(null)
      endEditing()
      useUiStore().clearChapterSearch()
      const histories = this.loreHistories
      urlCache.clear()
      this.$reset()
      this.loreHistories = histories
      useUiStore().view = 'shelf'
      await useShelfStore().refresh()
    },

    /* ---------- 章节 / 卷 ---------- */
    async addVolume(title = '新卷') {
      const maxSort = this.liveVolumes.reduce((m, v) => Math.max(m, v.sortOrder), -1000)
      const vol = { id: uid(), workId: this.work.id, title, sortOrder: maxSort + 1000, createdAt: now(), updatedAt: now(), deletedAt: null }
      this.volumes.push(vol)
      autosave.mark('volumes', vol)
      const o = { id: uid(), workId: this.work.id, level: 'volume', refId: vol.id, content: '', createdAt: now(), updatedAt: now(), deletedAt: null }
      this.outlines.push(o)
      autosave.mark('outlines', o)
      this.selVolumeId = vol.id
      return vol
    },

    renameVolume(id, title) {
      const v = this.volumes.find((x) => x.id === id)
      if (!v) return
      v.title = title
      autosave.mark('volumes', v)
    },

    async deleteVolume(id) {
      const workId = this.work?.id
      if (!workId || !this.liveVolumes.some(v => v.id === id)) return false
      const plan = volumePlan(this, id)
      const ok = await confirmTrash('删除整卷和章节',
        '将「' + plan.title + '」和其中 ' + plan.members.length + ' 章一起移入回收站？如需保留章节，请取消并选择“解散分卷”。',
        '删除整卷和章节')
      if (!ok || this.work?.id !== workId) return false
      return trashAction(() => applyDirectoryChange(this, {
        workId, table: 'volumes', id, action: 'delete', stamp: plan.stamp
      }))
    },

    async dissolveVolume({ workId, id, target, position, stamp }) {
      if (workId !== this.work?.id) return false
      return trashAction(() => applyDirectoryChange(this, {
        workId, table: 'volumes', id, action: 'dissolve', target, position, stamp
      }))
    },

    reorderVolumes(volumes) {
      return trashAction(() => applyDirectoryChange(this, {
        workId: this.work.id, table: 'volumes', arrange: { volumes }
      }))
    },

    async addChapter(volumeId, title = '新章节') {
      let vid = volumeId
      if (!vid) vid = this.selVolumeId || this.liveVolumes[0]?.id
      if (!vid) vid = (await this.addVolume('第一卷')).id
      if (vid === 'orphans') vid = null
      const siblings = this.liveChapters.filter((c) => c.volumeId === vid)
      const maxSort = siblings.reduce((m, c) => Math.max(m, c.sortOrder), -1000)
      const ch = {
        id: uid(),
        workId: this.work.id,
        volumeId: vid,
        title,
        content: '',
        wordCount: 0,
        status: 'draft',
        sortOrder: maxSort + 1000,
        createdAt: now(),
        updatedAt: now(),
        deletedAt: null
      }
      this.chapters.push(ch)
      autosave.mark('chapters', ch)
      this.prevCounts.set(ch.id, 0)
      const o = { id: uid(), workId: this.work.id, level: 'chapter', refId: ch.id, content: '', createdAt: now(), updatedAt: now(), deletedAt: null }
      this.outlines.push(o)
      autosave.mark('outlines', o)
      this.tab = 'chapters'
      this.selChapterId = ch.id
      this.selVolumeId = vid
      return ch
    },

    renameChapter(id, title) {
      const c = this.chapters.find((x) => x.id === id)
      if (!c) return
      c.title = title
      autosave.mark('chapters', c)
    },

    setChapterStatus(id, status) {
      const c = this.chapters.find((x) => x.id === id)
      if (!c) return
      c.status = status
      autosave.mark('chapters', c)
    },

    setChapterContent(id, content, fmt) {
      const c = this.chapters.find((x) => x.id === id)
      if (!c) return
      c.content = content
      if (fmt) c.fmt = fmt
      c.wordCount = countWords(c.fmt === 'html' ? stripTags(content) : content)
      autosave.mark('chapters', c)
    },

    moveChapter(id, dir) {
      const chapter = this.liveChapters.find(c => c.id === id)
      if (!chapter || ![-1, 1].includes(dir)) return false
      const { groups } = catalog(this)
      const target = groups.has(chapter.volumeId) ? chapter.volumeId : null
      const siblings = groups.get(target)
      const other = siblings[siblings.indexOf(chapter) + dir]
      if (!other) return false
      return this.moveChapterTo(id, target, dir < 0 ? 'before' : 'after', other.id)
    },

    async moveChapterTo(id, targetVolumeId, mode, refChapterId = null) {
      return trashAction(() => applyDirectoryChange(this, {
        workId: this.work.id, table: 'chapters',
        arrange: { id, target: targetVolumeId, mode, reference: refChapterId }
      }))
    },

    async deleteChapter(id) {
      const row = this.liveChapters.find(c => c.id === id)
      if (!row) return false
      const { workId, title } = row
      if (!await confirmTrash('删除章节', '将「' + (title || '未命名章节') + '」移入回收站？', '删除章节')) return false
      if (this.work?.id !== workId) return false
      return trashAction(() => applyDirectoryChange(this, { workId, table: 'chapters', id, name: title }))
    },

    /* ---------- 人物 ---------- */
    /** 新建人物：内容全部留空待用户填写（name 空时列表/画布显示「未命名」兜底） */
    addCharacter(name = '') {
      const row = {
        id: uid(),
        workId: this.work.id,
        name,
        aliases: '',
        role: '配角',
        tags: [],
        fields: {},
        avatarAssetId: null,
        content: '',
        createdAt: now(),
        updatedAt: now(),
        deletedAt: null
      }
      this.characters.push(row)
      autosave.mark('characters', row)
      this.tab = 'characters'
      this.selCharacterId = row.id
      return row
    },

    /** 由角色随机轮盘等向导直接创建带完整字段的人物档案 */
    createCharacterFromDraft(draft = {}) {
      const row = {
        id: uid(),
        workId: this.work.id,
        name: String(draft.name || '').trim() || '未命名新角色',
        aliases: String(draft.aliases || '').trim(),
        role: String(draft.role || '').trim() || '配角',
        tags: Array.isArray(draft.tags) ? draft.tags.map((t) => String(t || '').trim()).filter(Boolean) : [],
        fields: draft.fields && typeof draft.fields === 'object' ? { ...draft.fields } : {},
        avatarAssetId: null,
        content: String(draft.content || ''),
        createdAt: now(),
        updatedAt: now(),
        deletedAt: null
      }
      this.characters.push(row)
      autosave.mark('characters', row)
      this.tab = 'characters'
      this.selCharacterId = row.id
      return row
    },

    updateCharacter(id, patch) {
      const c = this.characters.find((x) => x.id === id)
      if (!c) return
      Object.assign(c, patch)
      autosave.mark('characters', c)
    },

    async deleteCharacter(id) {
      const row = this.liveCharacters.find(c => c.id === id)
      if (!row) return false
      const { workId, name } = row
      const count = this.liveRelations.filter(r => r.fromId === id || r.toId === id).length
      if (!await confirmTrash('删除人物', '将「' + (name || '未命名人物') + '」移入回收站？' +
        count + ' 条可见人物关系会隐藏，关系和坐标保留到彻底删除。', '删除人物')) return false
      if (this.work?.id !== workId) return false
      const ok = await trashAction(() => applyDirectoryChange(this, { workId, table: 'characters', id, name }))
      if (ok) window.$msg?.success?.('人物已移入回收站')
      return ok
    },

    /** 新建人物关系：label 关系名；color 线色（空=主题色）；style 线型 dashed/dotted/'' 实线 */
    addRelation(fromId, toId, label, extra = {}) {
      const row = { id: uid(), workId: this.work.id, fromId, toId, label, color: '', style: '', ...extra }
      this.relations.push(row)
      autosave.mark('relations', row)
    },

    updateRelation(id, patch) {
      const r = this.relations.find((x) => x.id === id)
      if (!r) return
      Object.assign(r, patch)
      autosave.mark('relations', r)
    },

    async removeRelation(id) {
      const workId = this.work?.id
      return trashAction(async () => {
        await autosave.flushStrict()
        if (!workId || this.work?.id !== workId) return false
        const index = this.relations.findIndex(r => r.id === id && r.workId === workId)
        if (index < 0) return false
        const [row] = this.relations.splice(index, 1)
        try {
          await repo.removeRelationRow(workId, id)
        } catch (error) {
          if (this.work?.id === workId && !this.relations.some(r => r.id === id)) this.relations.splice(index, 0, row)
          throw error
        }
        return true
      })
    },

    /* ---------- 灵感 ---------- */
    addSnippet(content = '', options = {}) {
      const tags = Array.isArray(options?.tags) ? options.tags.map((t) => String(t || '').trim()).filter(Boolean) : []
      const row = { id: uid(), workId: this.work.id, content, tags, cardColor: pickSnipCardColor(), createdAt: now(), updatedAt: now(), deletedAt: null }
      this.snippets.push(row)
      autosave.mark('snippets', row)
      if (options?.switchTab !== false) {
        this.tab = 'snippets'
        this.selSnippetId = row.id
      }
      return row
    },

    updateSnippet(id, patch) {
      const s = this.snippets.find((x) => x.id === id)
      if (!s) return
      Object.assign(s, patch)
      autosave.mark('snippets', s)
    },

    async deleteSnippet(id) {
      const row = this.liveSnippets.find(s => s.id === id)
      if (!row) return false
      return trashAction(() => applyDirectoryChange(this, { table: 'snippets', workId: row.workId, id }))
    },

    /* ---------- 资产（图片等） ---------- */
    async addAssetBlob(blob, name = 'image') {
      const meta = await repo.addAssetRow(this.work.id, name, blob.type || 'application/octet-stream', blob)
      this.assets.push(meta)
      return meta
    },

    assetUrl(id) {
      return urlCache.get(id)
    },

    async warmUrls(ids) {
      const workId = this.work?.id
      if (workId && await urlCache.warm(ids, workId) && this.work?.id === workId) this.urlTick++
    },

    async linkAsset(entityType, entityId, assetId) {
      const row = await repo.addLink(entityType, entityId, assetId)
      this.links.push(row)
      return row
    },

    async unlinkAsset(linkId) {
      await repo.removeLink(linkId)
      this.links = this.links.filter((l) => l.id !== linkId)
    },

    linksFor(entityType, entityId) {
      return this.links.filter((l) => l.entityType === entityType && l.entityId === entityId)
    },

    /* ---------- 回收站 ---------- */
    recycleItems() {
      return {
        volumes: this.volumes.filter(v => v.deletedAt),
        chapters: this.chapters.filter((c) => c.deletedAt),
        characters: this.characters.filter((c) => c.deletedAt),
        lore: [],
        mubu: this.mubu.filter((n) => n.deletedAt),
        snippets: this.snippets.filter((s) => s.deletedAt)
      }
    },

    async previewRestore(table, row) {
      const record = { ...row, table, workId: table === 'works' ? row.id : row.workId }
      return repo.trashRepo.preview(record)
    },

    async restoreItem(table, row, review) {
      const record = { ...row, table, workId: table === 'works' ? row.id : row.workId }
      if (this.work?.id === record.workId && this.aiApplying) throw new Error('此作品正在写入，请稍后重试。')
      const result = await withTrashWrite(record.workId, table, () => repo.trashRepo.restore(record, review))
      if (result.review) return result.review
      await this.refreshAfterTrash(result)
      return null
    },

    async purgeItem(table, row) {
      const record = { ...row, table }
      if (this.work?.id === record.workId && this.aiApplying) throw new Error('此作品正在写入，请稍后重试。')
      const result = await withTrashWrite(record.workId, table, () => repo.trashRepo.purge(record))
      await this.refreshAfterTrash(result)
    },

    async refreshAfterTrash(result) {
      mergeTrashChanges(this, result)
      try {
        await useShelfStore().refresh()
      } catch {
        window.$msg?.warning?.('更改已保存，书架刷新失败，请重新打开书架。')
      }
    },

    /* ---------- 幕布节点体系（设定库） ---------- */

    /**
     * 旧「分类/条目」数据一次性迁移为幕布节点：分类→节点（保留嵌套），
     * 条目标题→节点，其大纲/正文→子节点。迁移后删除旧行。
     */
    async migrateMubu(workId) {
      const flagKey = 'mubu-mig:' + workId
      const flag = await db.appconfig.get(flagKey)
      if (flag) return
      const cats = (await db.lorecats.where('workId').equals(workId).toArray())
        .filter((c) => !c.deletedAt)
        .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
      const lores = (await db.lore.where('workId').equals(workId).toArray()).filter((l) => !l.deletedAt)
      if (cats.length || lores.length) {
        const catMap = new Map()
        let order = 0
        for (const c of cats) {
          const id = uid()
          catMap.set(c.id, id)
          await db.mubu.add({
            id, workId, parentId: c.parentId ? catMap.get(c.parentId) || null : null,
            sortOrder: order++ * 1000, text: c.name || '未命名分类', html: null, fold: false,
            deletedAt: null, createdAt: now(), updatedAt: now()
          })
        }
        const fromTextLines = (text) =>
          String(text || '').split('\n').filter((x) => x.trim()).map((x) => ({ text: x.trim() }))
        for (const l of lores) {
          const id = uid()
          const pid = l.categoryId ? catMap.get(l.categoryId) || null : null
          await db.mubu.add({
            id, workId, parentId: pid, sortOrder: order++ * 1000,
            text: l.title || '未命名条目', html: null, fold: false,
            deletedAt: null, createdAt: now(), updatedAt: now()
          })
          let outline = []
          if (l.fmt === 'outline') {
            try { outline = JSON.parse(l.content || '[]') } catch { outline = [] }
          } else if ((l.content || '').trim()) {
            outline = fromTextLines(l.content).map((x) => ({ ...x, children: [] }))
          }
          let childOrder = 0
          const walkAdd = async (list, parent) => {
            for (const n of list) {
              const cid = uid()
              await db.mubu.add({
                id: cid, workId, parentId: parent, sortOrder: childOrder++ * 1000,
                text: n.text || '', html: n.html || null, fold: !!n.fold,
                deletedAt: null, createdAt: now(), updatedAt: now()
              })
              await walkAdd(n.children || [], cid)
            }
          }
          await walkAdd(outline, id)
        }
        await db.lore.where('workId').equals(workId).delete()
        await db.lorecats.where('workId').equals(workId).delete()
      }
      await db.appconfig.put({ key: flagKey, value: 1 })
    },

    liveMubu() {
      return this.mubuIndex.live.slice()
    },

    mubuPath(id) { return lorePath(this.mubuPathIndex, id) },
    mubuHistory() {
      const id = this.work?.id || ''
      return this.loreHistories[id] || (this.loreHistories[id] = createLoreHistory())
    },
    mubuCheckpoint(group = null) {
      const ui = useUiStore()
      checkpointLore(this.mubuHistory(), this.mubu, { group, selection: { selectedId: ui.mubuSelectedId, location: ui.loreWorkId === this.work?.id ? ui.captureLoreLocation() : null } })
    },
    async mubuUndo(direction = 'undo') {
      const ui = useUiStore(), state = stepLoreHistory(this.mubuHistory(), this.mubu, direction, { selectedId: ui.mubuSelectedId, location: ui.captureLoreLocation() })
      if (!state) return false
      await this.mubuSyncTree(state.nodes)
      if (state.selection?.location) ui.applyLoreLocation(state.selection.location)
      const selectedId = typeof state.selection === 'string' ? state.selection : state.selection?.selectedId
      if (selectedId && this.mubu.some(n => n.id === selectedId && !n.deletedAt)) ui.mubuSelectedId = selectedId
      return true
    },

    mubuChildren(parentId) {
      return this.mubuIndex.children.get(parentId || null)?.slice() || []
    },

    /* ---------- 设定集：每个顶层节点即一个设定集，条目都在集内 ---------- */
    mubuRoots() {
      return this.mubuChildren(null)
    },
    /** 节点所属设定集根（沿 parentId 上溯；节点不存在返回 null） */
    mubuRootOf(id) {
      const byId = this.mubuIndex.byId
      let cur = byId.get(id)
      let guard = 0
      while (cur?.parentId && guard++ < 100) {
        cur = byId.get(cur.parentId)
      }
      return cur && !cur.parentId ? cur : null
    },
    currentMubuRoot() {
      const live = this.liveMubu()
      return live.find((n) => n.id === this.mubuSetId && !n.parentId) || live.find((n) => !n.parentId) || null
    },
    async loadMubuSet() {
      try {
        const row = await db.appconfig.get('mubucoll:' + this.work?.id)
        this.mubuSetId = row?.value || null
      } catch {
        this.mubuSetId = null
      }
    },
    async saveMubuSet() {
      if (!this.work) return
      await db.appconfig.put({ key: 'mubucoll:' + this.work.id, value: this.mubuSetId || null })
    },
    setMubuSet(id) {
      const next = id || null
      if (next === this.mubuSetId) return
      this.mubuSetId = next
      void this.saveMubuSet()
    },
    /** 当前集失效（被删 / 换作品）时切到第一个设定集 */
    ensureMubuSet() {
      const live = this.liveMubu()
      if (this.mubuSetId && live.some((n) => n.id === this.mubuSetId && !n.parentId)) return
      const next = live.find((n) => !n.parentId)?.id || null
      if (next !== this.mubuSetId) {
        this.mubuSetId = next
        void this.saveMubuSet()
      }
    },
    /** 新建设定集并切换过去 */
    createMubuSet(text = '新设定集') {
      const row = this.mubuAdd(null, null, text)
      this.setMubuSet(row.id)
      return row
    },
    /** 在当前设定集内新建一条设定（无设定集时自动先建一个） */
    mubuAddInCurrentSet(text = '', html = null) {
      if (useUiStore().skin === 'dsh') return this.mubuAdd(null, null, text, html)
      const root = this.currentMubuRoot() || this.createMubuSet()
      return this.mubuAdd(root.id, null, text, html)
    },

    mubuAdd(parentId, afterId = null, text = '', html = null) {
      const siblings = this.mubuChildren(parentId)
      const row = {
        id: uid(), workId: this.work.id, parentId: parentId || null,
        sortOrder: 0, text, html, fold: false, deletedAt: null,
        createdAt: now(), updatedAt: now()
      }
      if (afterId) {
        const i = siblings.findIndex((s) => s.id === afterId)
        row.sortOrder = i >= 0 ? siblings[i].sortOrder + 500 : siblings.length * 1000
        this.mubu.push(row)
        this.mubuNormalize(parentId)
      } else {
        row.sortOrder = siblings.reduce((m, s) => Math.max(m, s.sortOrder || 0), -1000) + 1000
        this.mubu.push(row)
      }
      this.mubuRevision++
      autosave.mark('mubu', row)
      return row
    },

    mubuAddTree(parentId, afterId, treeNodes) {
      // 幕布顺序（DFS）扁平插入：lastAt[d] 记录最近创建的深度 d 节点，作为下一层（d+1）的挂载父
      const flat = []
      const walk = (list, depth) => {
        for (const n of list) {
          flat.push({
            depth,
            text: n.text || '',
            html: n.html ?? null,
            heading: Number(n.heading) || 0,
            fold: !!n.fold
          })
          walk(n.children || [], depth + 1)
        }
      }
      walk(treeNodes || [], 0)
      const lastAt = []
      let prevId = afterId
      const created = []
      const insertAfter = Boolean(afterId)
      for (const item of flat) {
        lastAt.length = item.depth // 回到浅层时丢弃更深层记录，防旧层级残留误挂
        const parent = item.depth === 0 ? parentId || null : lastAt[item.depth - 1]
        const useAfter = insertAfter && item.depth === 0 ? prevId : null
        const r = this.mubuAdd(parent, useAfter, item.text, item.html)
        if (item.heading) {
          r.heading = item.heading
          autosave.mark('mubu', r)
        }
        if (item.fold) {
          r.fold = true
          autosave.mark('mubu', r)
        }
        lastAt[item.depth] = r.id
        created.push(r)
        if (item.depth === 0) prevId = r.id
      }
      return created[0]
    },

    mubuNormalize(parentId) {
      const siblings = this.mubuChildren(parentId)
      siblings.forEach((s, i) => {
        if (s.sortOrder !== i * 1000) {
          s.sortOrder = i * 1000
          autosave.mark('mubu', s)
        }
      })
    },

    mubuSetText(id, text, html = undefined) {
      const n = this.mubu.find((x) => x.id === id)
      if (!n) return
      n.text = text
      if (html !== undefined) n.html = html
      this.mubuRevision++
      autosave.mark('mubu', n)
    },

    /** 设置节点标签（即时落库）：清洗 trim / 去空 / 去重 / 单个 ≤20 字 / 每节点 ≤12 个 */
    mubuSetTags(id, tags) {
      const n = this.mubu.find((x) => x.id === id)
      if (!n) return
      this.mubuCheckpoint()
      n.tags = [...new Set(
        (Array.isArray(tags) ? tags : [])
          .map((t) => String(t ?? '').trim().slice(0, 20))
          .filter(Boolean)
      )].slice(0, 12)
      this.mubuRevision++
      autosave.mark('mubu', n)
    },

    /** 查询设定标签权重（缺省或历史旧数据一律回退 'standard'） */
    mubuTagWeight(name) {
      return tagWeightOf(this.mubuTagMeta, name)
    },

    /** 查询设定条目最终生效权重（条目显式 weight 优先，否则按绑定标签推导，默认 'standard'） */
    mubuEntryWeight(nodeOrId) {
      const n = typeof nodeOrId === 'string'
        ? this.mubu.find((x) => x.id === nodeOrId && !x.deletedAt)
        : nodeOrId
      return resolveEntryWeight(n, this.mubuTagMeta)
    },

    /** 直接设置/清除设定条目的显式权重（传 null 表示清除覆盖、自动跟随绑定标签权重） */
    mubuSetWeight(id, weight) {
      const n = this.mubu.find((x) => x.id === id)
      if (!n) return
      const next = weight == null ? undefined : normalizeEntryWeight(weight)
      if ((n.weight ?? undefined) === next) return
      this.mubuCheckpoint()
      if (next === undefined) delete n.weight
      else n.weight = next
      this.mubuRevision++
      autosave.mark('mubu', n)
    },

    mubuToggleFold(id) {
      const n = this.mubu.find((x) => x.id === id)
      if (!n) return
      n.fold = !n.fold
      this.mubuRevision++
      autosave.mark('mubu', n)
    },

    mubuFoldAll(v) {
      let changed = false
      for (const n of this.liveMubu()) {
        if (!this.mubuChildren(n.id).length) continue
        if (n.fold !== v) {
          n.fold = v
          autosave.mark('mubu', n)
          changed = true
        }
      }
      if (changed) this.mubuRevision++
    },

    mubuSetFoldMap(foldedIds, scopeIds = null) {
      let changed = false
      for (const n of this.liveMubu()) {
        if (scopeIds && !scopeIds.has(n.id)) continue
        if (!this.mubuChildren(n.id).length) continue
        const next = foldedIds.has(n.id)
        if (!!n.fold !== next) {
          n.fold = next
          autosave.mark('mubu', n)
          changed = true
        }
      }
      if (changed) this.mubuRevision++
    },

    mubuDescendants(id) {
      return loreDescendants(this.mubuIndex.children, id)
    },

    mubuDrop(id, targetId, mode, checkpoint = () => this.mubuCheckpoint(), placement) {
      const nodes = this.liveMubu()
      const changes = planLoreMove(nodes, id, targetId, mode, placement)
      if (!changes.length) return false
      const byId = new Map(nodes.map(node => [node.id, node]))
      checkpoint()
      for (const { id, parentId, sortOrder } of changes) {
        const node = byId.get(id)
        Object.assign(node, { parentId, sortOrder })
        autosave.mark('mubu', node)
      }
      this.mubuRevision++
      return true
    },

    mubuPlace(id, targetId, mode, placement, checkpoint) {
      if (!this.mubuDrop(id, targetId, mode, checkpoint, { ...placement, allowRoot: true })) return false
      const path = this.mubuPath(id)
      for (const ancestor of path.slice(0, -1)) {
        if (ancestor.fold) this.mubuToggleFold(ancestor.id)
      }
      const ui = useUiStore()
      ui.loreNavFold = ui.loreNavFold.filter(key => !path.some(node => node.id === key))
      if (ui.loreScope !== 'all' && ui.loreRootId && !path.some(node => node.id === ui.loreRootId) &&
          !(ui.loreView === 'map' && ui.loreMapMode === 'relations')) {
        ui.navigateLore({ rootId: null, rootPath: [], scope: 'all', activeId: id, selectedId: id })
      }
      ui.loreActiveId = id
      ui.mubuSelectedId = id
      this.setMubuSet(path[0]?.id)
      return true
    },

    mubuMove(id, targetId, zone) {
      if (id === targetId) return
      if (this.mubuDescendants(id).some((n) => n.id === targetId)) return
      const n = this.mubu.find((x) => x.id === id)
      const t = this.mubu.find((x) => x.id === targetId)
      if (!n || !t) return
      if (zone === 'inside') {
        const oldParent = n.parentId
        n.parentId = t.id
        autosave.mark('mubu', n)
        this.mubuNormalize(t.id)
        if (oldParent !== (t.id)) this.mubuNormalize(oldParent)
      } else {
        const targetParent = t.parentId || null
        const wasParent = n.parentId
        n.parentId = targetParent
        /* 同层排序也须先把被移动节点剔除再插回——否则数组出现重复项，末次赋值让排序错乱
         * （v1.0.22 修复；对照 olnodeMoveTo 的同名处理） */
        const siblings = this.mubuChildren(targetParent).filter((s) => s.id !== id)
        const ti = siblings.findIndex((s) => s.id === targetId)
        siblings.splice(ti + (zone === 'after' ? 1 : 0), 0, n)
        siblings.forEach((s, i) => {
          if (s.sortOrder !== i * 1000) {
            s.sortOrder = i * 1000
            autosave.mark('mubu', s)
          }
        })
        if (wasParent !== targetParent) this.mubuNormalize(wasParent)
      }
      this.mubuRevision++
    },

    mubuMoveOrder(id, dir) {
      const n = this.mubu.find((x) => x.id === id)
      if (!n) return
      const siblings = this.mubuChildren(n.parentId)
      const i = siblings.findIndex((s) => s.id === id)
      const j = i + dir
      if (j < 0 || j >= siblings.length) return
      const tmp = siblings[i].sortOrder
      siblings[i].sortOrder = siblings[j].sortOrder
      siblings[j].sortOrder = tmp
      this.mubuRevision++
      autosave.mark('mubu', siblings[i])
      autosave.mark('mubu', siblings[j])
    },

    async mubuRemove(id) {
      const row = this.mubu.find(x => x.id === id && !x.deletedAt)
      if (!row) return false
      const ids = [id, ...this.mubuDescendants(id).filter(n => !n.deletedAt).map(n => n.id)]
      return trashAction(() => applyDirectoryChange(this, { table: 'mubu', workId: row.workId, id, ids }))
    },

    async mubuRestore(id, review) {
      const row = this.mubu.find(x => x.id === id && x.deletedAt)
      if (!row) throw new Error('该设定已不在回收站中。')
      return this.restoreItem('mubu', row, review)
    },

    async mubuPurge(id) {
      const row = this.mubu.find(x => x.id === id && x.deletedAt)
      if (!row) throw new Error('该设定已不在回收站中。')
      await this.purgeItem('mubu', row)
    },

    /** 撤销/重做：用快照同步整棵树（增/删/改差异落库） */
    async mubuSyncTree(flatNodes) {
      const current = new Map(this.mubu.map((n) => [n.id, n]))
      const want = new Map(flatNodes.map((n) => [n.id, n]))
      const t = now()
      for (const [id, w] of want) {
        const cur = current.get(id)
        if (!cur) {
          const row = {
            id, workId: this.work.id, parentId: w.parentId || null, sortOrder: w.sortOrder || 0,
            text: w.text || '', html: w.html ?? null, fold: !!w.fold, deletedAt: null,
            createdAt: t, updatedAt: t
          }
          if (Array.isArray(w.tags)) row.tags = [...w.tags]
          if (isValidEntryWeight(w.weight)) row.weight = w.weight
          if (w.heading) row.heading = w.heading
          if (w.kind) row.kind = w.kind
          this.mubu.push(row)
          await db.mubu.put(JSON.parse(JSON.stringify(row)))
        } else if (
          cur.parentId !== (w.parentId || null) || cur.sortOrder !== w.sortOrder ||
          cur.text !== (w.text || '') || (cur.html ?? null) !== (w.html ?? null) ||
          !!cur.fold !== !!w.fold || !!cur.deletedAt !== !!w.deletedAt ||
          JSON.stringify(cur.tags || []) !== JSON.stringify(w.tags || []) ||
          (cur.weight ?? null) !== (w.weight ?? null)
        ) {
          cur.parentId = w.parentId || null
          cur.sortOrder = w.sortOrder || 0
          cur.text = w.text || ''
          cur.html = w.html ?? null
          cur.fold = !!w.fold
          cur.deletedAt = w.deletedAt ?? null
          cur.trashBatchId = w.trashBatchId ?? null
          if (Array.isArray(w.tags)) cur.tags = [...w.tags]
          else delete cur.tags
          if (isValidEntryWeight(w.weight)) cur.weight = w.weight
          else delete cur.weight
          cur.updatedAt = t
          await db.mubu.put(JSON.parse(JSON.stringify(cur)))
        }
      }
      for (const [id, cur] of current) {
        if (!want.has(id) && !cur.deletedAt) {
          cur.deletedAt = t
          cur.updatedAt = t
          await db.mubu.put(JSON.parse(JSON.stringify(cur)))
        }
      }
      this.mubuRevision++; this.ensureMubuSet()
    },

    /* ---------- 大纲节点树（8.8 思维导图方向） ---------- */

    /* ---------- 大纲自由模块画布（8.8.2） ---------- */

    /**
     * 大纲节点迁移（两段式）：
     * - v1（≤v0.4.0 老数据）：仅当存在非空旧大纲内容时，导入为容器 + 条目节点（保留用户文本）；
     * - v2（本次，v0.4.1）：固定组语义降级为普通容器（可编辑可删除），卷节点保留 refId 联动，
     *   章节点转为章节锚点（anchor）；注意此阶段 this.olnodes 尚未装载，需直接读库。
     * - 全新作品：空画布，不预置任何结构（骨架模板见 OutlineCanvas 的「快速开始」）。
     * outlines 旧表保留不删（回滚安全）。
     */
    async migrateOlnodes(workId, source = this) {
      // 首次 await 前绑定该书的数据。切书后不能再通过 Store getter 读取另一书的卷章。
      if (!workId || source.work?.id !== workId) return
      const { outlines, volumes, chapters } = source
      const v1Flag = await db.appconfig.get('olnodes-mig:' + workId)
      const v2Flag = await db.appconfig.get('olnodes-mig2:' + workId)
      if (v2Flag) return
      if ([outlines, volumes, chapters].some(list => list.some(row => row.workId !== workId))) {
        throw new Error('旧大纲数据与作品不匹配，已停止迁移')
      }
      const hasLegacy = outlines.some((o) => !o.deletedAt && (o.content || '').trim())
      const rows = await db.olnodes.where('workId').equals(workId).toArray()
      const put = (row) => db.olnodes.put(JSON.parse(JSON.stringify(row)))

      if (!v1Flag && hasLegacy) {
        const mk = async (fields) => {
          const row = {
            id: uid(), workId, parentId: null, refId: null, kind: 'event', title: '',
            text: '', html: null, fold: false, sortOrder: 0, deletedAt: null,
            canvasX: null, canvasY: null, shape: 'process', rels: [],
            createdAt: now(), updatedAt: now(), ...fields
          }
          await db.olnodes.add(JSON.parse(JSON.stringify(row)))
          return row
        }
        const contentOf = (refId) => outlines.find((o) => o.refId === refId && !o.deletedAt)?.content || ''
        let order = 0
        await mk({ kind: 'container', title: '总纲', text: contentOf(workId), sortOrder: order++ * 1000 })
        const vg = await mk({ kind: 'container', title: '卷纲', sortOrder: order++ * 1000 })
        for (const v of volumes.filter(v => !v.deletedAt).sort(byOrder)) {
          await mk({ kind: 'volume', refId: v.id, parentId: vg.id, title: v.title, text: contentOf(v.id), sortOrder: order++ * 1000 })
        }
        const cg = await mk({ kind: 'container', title: '章纲', sortOrder: order++ * 1000 })
        for (const { ch: c } of repo.collectExportChapters(volumes, chapters)) {
          await mk({ kind: 'anchor', refId: c.id, parentId: cg.id, title: c.title, text: contentOf(c.id), sortOrder: order++ * 1000 })
        }
        await mk({ kind: 'container', title: '故事线', sortOrder: order++ * 1000 })
      } else if (v1Flag || rows.length) {
        // v1 已迁移（或存在任意旧节点数据）：固定组降级、章节点转为锚点
        for (const n of rows) {
          if (['master', 'volumes', 'chapters', 'lines'].includes(n.kind)) {
            n.kind = 'container'
            await put(n)
          } else if (n.kind === 'line' || n.kind === 'note') {
            n.kind = 'event'
            await put(n)
          } else if (n.kind === 'chapter') {
            n.kind = 'anchor'
            await put(n)
          }
          if (n.canvasX == null && n.rels === undefined) {
            n.rels = []
            await put(n)
          }
        }
      }
      await db.appconfig.put({ key: 'olnodes-mig2:' + workId, value: 1 })
    },

    liveOlnodes() {
      /* v1.0.13 起连接点不再作为画布模块（改为钉在宿主连线 rel.junctions 上）；
       * 旧版本创建的 kind:'arrow' 模块一律按已删除处理，不进渲染与统计 */
      return this.olnodes
        .filter((n) => !n.deletedAt && n.kind !== 'arrow')
        .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
    },

    olnodeChildren(parentId) {
      return this.liveOlnodes().filter((n) => (n.parentId || null) === (parentId || null))
    },

    olnodeByRef(refId) {
      return outlinePlanByRef(this.olnodes, refId)
    },

    // 预览、弹窗和异步保存期间都可能换书或移交编辑权。提交前重新核对当前行。
    olnodeCanWrite(target = null, { aiPlan = false } = {}) {
      const ui = useUiStore()
      if (!this.work?.id || this.work.deletedAt || this.olBoardReadOnly || ui.readMode ||
          ui.autosave?.restoring || (this.aiApplying && !aiPlan) || isPopped(this, 'outline', '') ||
          (this.olBoard && (this.olBoard.version !== 1 || this.olBoard.workId !== this.work.id))) return false
      if (target == null) return true
      const row = typeof target === 'string' ? this.olnodes.find(n => n.id === target) : target
      return !!row?.id && !row.deletedAt && row.kind !== 'arrow' && row.workId === this.work.id &&
        (typeof target === 'string' || this.olnodes.includes(row)) &&
        !isPopped(this, 'outline', row.id) && !(row.parentId && isPopped(this, 'outline', row.parentId))
    },

    // 旧画布与布局命令共用同一行基线。null 表示新行，必须在首次重排之前登记。
    // 连线和分叉点会原地修改，不能让保存队列的旧值引用活动对象。
    olnodeWrite(row, change, options) {
      if (!row || !this.olnodeCanWrite(row, options)) return false
      const mutate = typeof change === 'function'
      if (!mutate && change !== null) {
        if (typeof change !== 'object' || ('id' in change && change.id !== row.id) ||
            ('workId' in change && change.workId !== row.workId)) return false
        if (Object.keys(change).every(key => row[key] === change[key] || (typeof change[key] === 'object' &&
            JSON.stringify(row[key]) === JSON.stringify(change[key])))) return false
      }
      const outlineBefore = change === null ? null : mutate ? JSON.parse(JSON.stringify(row)) : { ...row }
      if (mutate) change()
      else if (change !== null) Object.assign(row, change)
      autosave.mark('olnodes', row, { outlineBefore })
      return true
    },

    olnodeAdd(parentId, fields = {}, afterId = null) {
      if (!this.olnodeCanWrite(parentId) || fields.deletedAt || fields.kind === 'arrow') return null
      const siblings = this.olnodeChildren(parentId)
      const cleanTags = Array.isArray(fields.tags)
        ? [...new Set(fields.tags.map((t) => String(t || '').trim().slice(0, 16)).filter(Boolean))]
        : []
      const row = {
        id: uid(), workId: this.work.id, parentId: parentId || null, refId: null,
        kind: 'event', title: '', text: '', html: null, fold: false, sortOrder: 0,
        canvasX: null, canvasY: null, w: null, h: null, shape: 'process', status: '', pin: false, rels: [],
        deletedAt: null, createdAt: now(), updatedAt: now(), ...fields,
        tags: cleanTags,
        ...(fields.kind === 'event' && !fields.status ? { status: 'planned' } : {})
      }
      if (!row.id || row.workId !== this.work.id || (row.parentId || null) !== (parentId || null) ||
          this.olnodes.some(n => n.id === row.id) || isPopped(this, 'outline', row.id)) return null
      if (afterId) {
        const i = siblings.findIndex((s) => s.id === afterId)
        if (i < 0 || siblings.some(n => !this.olnodeCanWrite(n))) return null
        row.sortOrder = (siblings[i].sortOrder || 0) + 500
      } else {
        row.sortOrder = siblings.reduce((m, s) => Math.max(m, s.sortOrder || 0), -1000) + 1000
      }
      this.olnodePushUndo(true)
      this.olnodes.push(row)
      this.olnodeWrite(row, null)
      if (afterId) this.olnodeNormalize(parentId)
      return row
    },

    olnodeNormalize(parentId) {
      const siblings = this.olnodeChildren(parentId)
      if (siblings.some((s, i) => s.sortOrder !== i * 1000 && !this.olnodeCanWrite(s))) return false
      siblings.forEach((s, i) => {
        if (s.sortOrder !== i * 1000) {
          this.olnodeWrite(s, { sortOrder: i * 1000 })
        }
      })
      return true
    },

    olnodeSetTitle(id, title, { recordUndo = false } = {}) {
      const n = this.olnodes.find((x) => x.id === id)
      // 独立改名与前后的连续输入分开。画布行内编辑和长文仍由调用方合并历史。
      if (recordUndo) {
        if (!n || n.title === title || !this.olnodeCanWrite(n)) return false
        this.olnodePushUndo(true)
        this.olUndoAt = 0
      }
      return this.olnodeWrite(n, { title })
    },

    olnodeSetRich(id, text, html = undefined) {
      const n = this.olnodes.find((x) => x.id === id)
      if (!this.olnodeWrite(n, html === undefined ? { text } : { text, html })) return false
      this.mubuRevision++
      return true
    },

    // 仅提升直接子项。关系指向外框或外框有摘要时，沿用原 ID 作为便签，避免断线。
    olnodeDissolvePlan(id) {
      const nodes = this.liveOlnodes()
      const shell = nodes.find(n => n.id === id && n.kind === 'container')
      if (!shell || !this.olnodeCanWrite(shell)) return null
      const descendants = this.olnodeDescendants(id)
      if (shell.parentId === id || descendants.some(n => n.id === shell.parentId)) return null
      const keepNote = !!(shell.text?.trim() || shell.html || shell.chapter || shell.refId || shell.rels?.length ||
        flattenRelations(nodes).some(({ rel }) => rel.toId === id || rel.toJunction?.ownerId === id || rel.fromJunction?.ownerId === id))
      return { count: descendants.length, keepNote }
    },

    olnodeDissolve(id) {
      const plan = this.olnodeDissolvePlan(id)
      if (!plan) return false
      const shell = this.olnodes.find(n => n.id === id)
      // 内层布局要与直属子项同时提升。先改节点再清理失效归属会把整层布局删除。
      const embedded = Array.isArray(shell.textboxes) ? shell.textboxes : []
      if (this.olBoard || shell.outlineFrame || embedded.length) {
        const change = planDissolve(this.olnodes, id, {
          workId: this.work.id, board: this.olBoard, keepNote: plan.keepNote, now: now()
        })
        if (!change) return false
        // 解散才提升旧内嵌文本框。保留所有可读内容，和父级变更共用一次校验、撤销及保存。
        if (embedded.length) {
          const shellPatch = change.nodePatch.find(row => row.id === id)
          if (plan.keepNote) shellPatch.textboxes = []
          let sortOrder = this.olnodeChildren(shell.parentId || null).reduce((m,n)=>Math.max(m,n.sortOrder || 0),0)
          for (const [i, box] of embedded.entries()) {
            if (!box || typeof box.text !== 'string') return false
            sortOrder += 1000
            change.nodePatch.push({
              id: uid(), workId: shell.workId, parentId: shell.parentId || null, kind: 'textbox',
              title: '', text: box.text, html: null, rels: [], sortOrder, opacity: box.opacity ?? 1,
              w: box.w || 180, h: box.h || 64,
              canvasX: (shell.canvasX ?? 0) + (box.x ?? 10 + i % 2 * 180),
              canvasY: (shell.canvasY ?? 0) + (box.y ?? 44 + Math.floor(i / 2) * 80),
              createdAt: now(), updatedAt: now(), deletedAt: null
            })
          }
        }
        return this.olnodeApplyBoard(change.board, change.nodePatch, { preserveLayout: true })
      }
      // 无布局的旧封装沿用原排序和尺寸字段清理规则。
      const parent = shell.parentId || null
      const siblings = this.olnodeChildren(parent)
      const children = this.olnodeChildren(id)
      const index = siblings.indexOf(shell)
      if (index < 0 || [...siblings, ...children].some(n => !this.olnodeCanWrite(n))) return false
      this.olnodePushUndo(true)
      siblings.splice(index, 1, ...(plan.keepNote ? [shell] : []), ...children)
      this.olnodeWrite(shell, () => {
        if (plan.keepNote) {
          shell.kind = 'note'
          for (const key of ['w','h','freeW','freeH','manualW','manualH','collapsedW','collapsedH','laneHeader','containerLayout','containerPreset']) delete shell[key]
        } else shell.deletedAt = now()
      })
      siblings.forEach((row, i) => {
        if ((row.parentId || null) === parent && row.sortOrder === i * 1000) return
        this.olnodeWrite(row, { parentId: parent, sortOrder: i * 1000 })
      })
      return true
    },

    olnodeRemove(id) {
      const root = this.olnodes.find(n => n.id === id)
      if (!root || !this.olnodeCanWrite(root)) return false
      // 先在副本上找出整棵子树以及因断线而改动的宿主，避免锁冲突时只删一半。
      const children = this.olnodeDescendants(id)
      if (root.parentId === id || children.some(n => n.id === root.parentId || !this.olnodeCanWrite(n))) return false
      const removed = new Set([root, ...children])
      const t = now()
      const draft = this.olnodes.map(n => removed.has(n) ? { ...n, deletedAt: t } : n)
      const cleaned = relationTransaction(draft, { type: 'prune' })
      const changed = cleaned.nodes.filter((n, i) => !n.deletedAt && JSON.stringify(n.rels) !== JSON.stringify(draft[i].rels))
      if (changed.some(n => !this.olnodeCanWrite(n.id))) return false
      this.olnodePushUndo(true)
      for (const n of removed) this.olnodeWrite(n, { deletedAt: t })
      for (const row of changed) this.olnodeWrite(this.olnodes.find(n => n.id === row.id), { rels: row.rels })
      this.olnodeReconcileBoard()
      return true
    },

    olnodeDescendants(id) {
      // 删除和解散确认都要读旧稿。按原顺序迭代，深层或成环的父级不能导致递归溢出。
      const children = new Map()
      for (const n of this.liveOlnodes()) {
        const key = n.parentId || null
        if (!children.has(key)) children.set(key, [])
        children.get(key).push(n)
      }
      const out = []
      const seen = new Set([id])
      const stack = (children.get(id || null) || []).reverse()
      while (stack.length) {
        const n = stack.pop()
        if (seen.has(n.id)) continue
        seen.add(n.id)
        out.push(n)
        if (children.has(n.id)) stack.push(...children.get(n.id).reverse())
      }
      return out
    },

    olnodeToggleFold(id) {
      const n = this.olnodes.find((x) => x.id === id)
      if (!n) return
      this.olnodeWrite(n, { fold: !n.fold })
    },

    olnodeSetCanvas(id, x, y) {
      const n = this.olnodes.find((x2) => x2.id === id)
      if (!n) return
      this.olnodeWrite(n, { canvasX: Math.round(x), canvasY: Math.round(y) })
    },

    /** 骨架模板批量创建：调用方先 olnodePushUndo(true)，本动作不再逐条压栈；_parent 为 rows 序号（创建后回填父级） */
    olnodeBulkAdd(rows) {
      if (!Array.isArray(rows) || !rows.length) return []
      // applyProposal 已压栈，随后在 aiApplying 内向同一锚点追加事件。模板没有这项例外。
      const aiPlan = this.aiApplying && !!rows[0]?.parentId && rows.every(r =>
        r?.kind === 'event' && r.parentId === rows[0].parentId && r._parent == null)
      if (!this.olnodeCanWrite(null, { aiPlan }) || rows.some(r => !r ||
          (r.workId != null && r.workId !== this.work.id) || r.kind === 'arrow' ||
          (r.parentId && !this.olnodeCanWrite(r.parentId, { aiPlan })) ||
          (r._parent != null && (!Number.isInteger(r._parent) || !rows[r._parent])))) {
        if (aiPlan) throw new Error('大纲已只读或提案目标已变化，请重新确认')
        return []
      }
      if (aiPlan && this.olUndo.at(-1) !== outlineSnapshot(this)) return []
      // 模板允许父项排在子项后面；先检查所有回填路径，不改变输入顺序。
      const checked = new Set()
      for (const start of rows.keys()) {
        const path = new Set()
        for (let i = start; i != null && !checked.has(i); i = rows[i]._parent) {
          if (path.has(i)) return []
          path.add(i)
        }
        for (const i of path) checked.add(i)
      }
      const t = now()
      const created = []
      for (const r of rows) {
        const row = {
          id: uid(), workId: this.work.id, parentId: r.parentId || null, refId: r.refId || null,
          kind: r.kind || 'event', title: r.title || '', text: r.text || '', html: null,
          fold: false, sortOrder: r.sortOrder || 0, canvasX: r.canvasX ?? null, canvasY: r.canvasY ?? null,
          shape: r.shape || 'process', w: r.w ?? null, h: r.h ?? null, rels: [], deletedAt: null, createdAt: t, updatedAt: t
        }
        created.push(row)
      }
      const ids = new Set(this.olnodes.map(n => n.id))
      for (const [i, row] of created.entries()) {
        if (ids.has(row.id) || isPopped(this, 'outline', row.id)) {
          if (aiPlan) throw new Error('大纲节点已存在或被锁定，请重试')
          return []
        }
        ids.add(row.id)
        if (rows[i]._parent != null) row.parentId = created[rows[i]._parent].id
      }
      this.olnodes.push(...created)
      for (const row of created) this.olnodeWrite(row, null, { aiPlan })
      return created
    },

    olnodeSetShape(id, shape) {
      const n = this.olnodes.find((x) => x.id === id)
      if (!n) return
      const patch = { shape }
      /* 换形状就换几何：没手动定过的边交回 effSize 按形状设计尺寸出盒（矩形以外的形状有各自的
       * 设计比例，钉死旧宽高会把纸面拉扁、正文内距也错位）；manualW/manualH 的边保留，不能静默丢掉作者拖过的尺寸。 */
      if (n.kind === 'event') {
        if (!n.manualW) patch.w = null
        if (!n.manualH) patch.h = null
      }
      this.olnodeWrite(n, patch)
    },

    /** 自定义尺寸（v0.4.1 界面优化）：只写入被拖拽的轴；manualW/manualH 让分层布局尊重手动尺寸 */
    olnodeSetSize(id, w, h, opts = {}) {
      const n = this.olnodes.find((x) => x.id === id)
      if (!n) return
      const isFree = n.kind === 'container' && n.containerLayout !== 'compact'
      const patch = {}
      if (isFree && opts.collapsed) {
        if (w != null) patch.collapsedW = Math.round(w)
        if (h != null) patch.collapsedH = Math.round(h)
        return this.olnodeWrite(n, patch)
      }
      if (w != null) {
        patch.w = Math.round(w)
        patch.manualW = true
        if (isFree) patch.freeW = patch.w
      }
      if (h != null) {
        patch.h = Math.round(h)
        patch.manualH = true
        if (isFree) patch.freeH = patch.h
      }
      this.olnodeWrite(n, patch)
    },

    /** 清除容器/节点手动尺寸锁，使其恢复自适应展开或默认折叠尺寸 */
    olnodeClearSize(id) {
      const n = this.olnodes.find((x) => x.id === id)
      if (!n) return
      if (n.w == null && n.h == null && !n.manualW && !n.manualH) return
      this.olnodeWrite(n, () => {
        n.w = null
        n.h = null
        delete n.manualW
        delete n.manualH
      })
    },

    /** 容器内 PPT 式文本框（v0.4.2）：textboxes = [{ id, x, y, w, h, text, opacity }]，坐标相对容器正文区 */
    olnodeTextboxesSet(id, list) {
      const n = this.olnodes.find((x) => x.id === id)
      if (!n) return
      this.olnodeWrite(n, { textboxes: JSON.parse(JSON.stringify(list)) })
    },

    /** 容器颜色（v0.4.2 右键快捷栏）：color 为调色板色值，null 恢复按序自动配色 */
    olnodeSetColor(id, color) {
      const n = this.olnodes.find((x) => x.id === id)
      if (!n) return
      this.olnodeWrite(n, { color: color || '' })
    },

    /** 事件写作状态（设计稿分层画布）：done / writing / revise / planned；空值=未标记。 */
    olnodeSetStatus(id, status) {
      const n = this.olnodes.find((x) => x.id === id)
      if (!n) return
      this.olnodeWrite(n, { status: ['done', 'writing', 'revise', 'planned'].includes(status) ? status : '' })
    },

    /** 容器章节标签（如「第 1—3 章」），只用于层级卡显示。 */
    olnodeSetChapter(id, chapter) {
      const n = this.olnodes.find((x) => x.id === id)
      if (!n) return
      this.olnodeWrite(n, { chapter: String(chapter || '').trim() })
    },

    /** 容器视图模式：'free'（默认原尺寸自由画框）或 'compact'（可选迷你卡紧凑预览）。 */
    olnodeSetContainerLayout(id, layout, opts = {}) {
      const n = this.olnodes.find((x) => x.id === id && x.kind === 'container')
      if (!n || !this.olnodeCanWrite(n)) return false
      const outlineBefore = { ...n }
      const next = layout === 'compact' ? 'compact' : 'free'
      if (next === 'free') {
        n.containerLayout = 'free'
        if (opts.containerPreset === 'box' || opts.containerPreset === 'lane-h' || opts.containerPreset === 'lane-v') {
          n.containerPreset = opts.containerPreset
        } else if (!n.containerPreset) {
          n.containerPreset = opts.laneHeader === 'top' ? 'lane-v' : opts.laneHeader === 'left' ? 'lane-h' : 'box'
        }
        if (n.containerPreset === 'lane-v') n.laneHeader = 'top'
        else if (n.containerPreset === 'lane-h') n.laneHeader = 'left'
        else if (opts.laneHeader === 'top' || opts.laneHeader === 'left') n.laneHeader = opts.laneHeader
        const p = n.containerPreset
        const defW = p === 'lane-v' ? 420 : p === 'lane-h' ? 1080 : 760
        const defH = p === 'lane-v' ? 680 : p === 'lane-h' ? 340 : 480
        const targetW = Math.round(Number(opts.w) || Number(n.freeW) || defW)
        const targetH = Math.round(Number(opts.h) || Number(n.freeH) || defH)
        n.w = Math.max(320, Math.min(4800, targetW))
        n.h = Math.max(220, Math.min(2400, targetH))
        n.freeW = n.w
        n.freeH = n.h
        n.manualW = true
        n.manualH = true
      } else {
        if (Number(n.freeW) <= 0 && Number(n.w) >= 320) n.freeW = Math.round(Number(n.w))
        if (Number(n.freeH) <= 0 && Number(n.h) >= 220) n.freeH = Math.round(Number(n.h))
        n.containerLayout = 'compact'
        n.w = null
        n.h = null
        delete n.manualW
        delete n.manualH
      }
      if (JSON.stringify(n) === JSON.stringify(outlineBefore)) return false
      autosave.mark('olnodes', n, { outlineBefore })
      return true
    },

    /** 容器显示形态：'box'（常规容器）| 'lane-h'（横向泳道）| 'lane-v'（纵向分栏）；不强制改写自由/紧凑视图。 */
    olnodeSetContainerPreset(id, preset) {
      const n = this.olnodes.find((x) => x.id === id && x.kind === 'container')
      if (!n) return
      const next = preset === 'lane-h' || preset === 'lane-v' ? preset : 'box'
      const patch = { containerPreset: next }
      if (next === 'lane-v') patch.laneHeader = 'top'
      else if (next === 'lane-h') patch.laneHeader = 'left'
      if (n.containerLayout !== 'compact') patch.containerLayout = 'free'
      this.olnodeWrite(n, patch)
    },

    /** 自由泳道标题栏方位：'left'（横向泳道）或 'top'（纵向分栏）。 */
    olnodeSetLaneHeader(id, pos) {
      const n = this.olnodes.find((x) => x.id === id && x.kind === 'container')
      if (!n) return
      const next = pos === 'top' ? 'top' : 'left'
      this.olnodeWrite(n, { laneHeader: next, containerPreset: next === 'top' ? 'lane-v' : 'lane-h' })
    },

    olnodeSetRels(id, rels) {
      const n = this.olnodes.find((x) => x.id === id)
      if (!n) return
      this.olnodeWrite(n, { rels })
    },

    olnodeSetPin(id, pin) {
      const n = this.olnodes.find((x) => x.id === id)
      if (!n) return
      this.olnodeWrite(n, { pin: !!pin })
    },

    /** 引用卡设目标（8.8.2-G2）：refId 存 "kind:id"，标题随目标预填 */
    olnodeSetCite(id, target) {
      const n = this.olnodes.find((x) => x.id === id)
      if (!n || !target) return
      this.olnodeWrite(n, { refId: target.kind + ':' + target.id, title: target.title || '' })
    },

    /** 画布偏好读写（appconfig 按作品隔离） */
    async loadCanvasPrefs() {
      const workId = this.work?.id
      this.canvasPrefs = {
        snap: true,
        density: 'detail',
        edgeStyle: 'bezier',
        edgeWidth: 1.6,
        arrowSize: 1,
        textures: true,
        canvasOpacity: 100,
        showDots: true,
        scopeId: null,
        expanded: [],
        cameras: {}
      }
      try {
        const row = await db.appconfig.get('olcanvas:' + workId)
        if (this.work?.id === workId && row?.value) this.canvasPrefs = { ...this.canvasPrefs, ...row.value }
      } catch { /* 已重置为旧作品的兼容默认值 */ }
      /* 分层状态自检：作品切换/容器删除后不能停留在失效层级。 */
      const nodes = this.liveOlnodes()
      const byId = new Map(nodes.map((n) => [n.id, n]))
      const scope = this.canvasPrefs.scopeId
      if (scope && byId.get(scope)?.kind !== 'container') this.canvasPrefs.scopeId = null
      const expanded = Array.isArray(this.canvasPrefs.expanded) ? this.canvasPrefs.expanded : []
      this.canvasPrefs.expanded = expanded.filter((id) => byId.get(id)?.kind === 'container')
      if (!this.canvasPrefs.cameras || typeof this.canvasPrefs.cameras !== 'object') this.canvasPrefs.cameras = {}
      /* 材质入口已移除：旧作品里关闭过纹理也统一回到默认材质。 */
      this.canvasPrefs.textures = true
      this.canvasPrefs.canvasOpacity = normalizeCanvasOpacity(this.canvasPrefs.canvasOpacity)
    },
    async saveCanvasPrefs() {
      if (!this.work) return
      await db.appconfig.put({ key: 'olcanvas:' + this.work.id, value: JSON.parse(JSON.stringify(this.canvasPrefs)) })
    },

    /** 每章字数目标读写（appconfig 按作品隔离；0 = 未设目标） */
    async loadWordGoal() {
      try {
        const row = await db.appconfig.get('wordgoal:' + this.work?.id)
        this.wordGoal = Math.max(0, Math.round(Number(row?.value) || 0))
      } catch {
        this.wordGoal = 0
      }
    },
    async setWordGoal(n) {
      this.wordGoal = Math.max(0, Math.round(Number(n) || 0))
      if (!this.work) return
      await db.appconfig.put({ key: 'wordgoal:' + this.work.id, value: this.wordGoal })
    },

    /** 设定标签创建时间表读写（appconfig 按作品隔离；创建栏新建标签时记时，标签面板选择栏按其排序） */
    async loadMubuTagMeta() {
      try {
        const row = await db.appconfig.get('mubutagmeta:' + this.work?.id)
        this.mubuTagMeta = row?.value && typeof row.value === 'object' ? row.value : {}
      } catch {
        this.mubuTagMeta = {}
      }
    },
    async saveMubuTagMeta() {
      if (!this.work) return
      await db.appconfig.put({ key: 'mubutagmeta:' + this.work.id, value: JSON.parse(JSON.stringify(this.mubuTagMeta)) })
    },
    /** 新建标签（标签面板创建栏入口）：支持附带权重（默认 standard）；返回清洗后的标签名（空串 = 无效输入） */
    async mubuCreateTag(name, weight = DEFAULT_ENTRY_WEIGHT) {
      const t = String(name ?? '').trim().slice(0, 20)
      if (!t) return ''
      const normalized = normalizeEntryWeight(weight)
      const prev = this.mubuTagMeta[t]
      const createdAt = tagMetaCreatedAt(prev) || now()
      const prevWeight = tagMetaWeight(prev)
      if (!prev || prevWeight !== normalized) {
        const nextEntry = normalized === DEFAULT_ENTRY_WEIGHT ? { createdAt, weight: DEFAULT_ENTRY_WEIGHT } : { createdAt, weight: normalized }
        this.mubuTagMeta = { ...this.mubuTagMeta, [t]: nextEntry }
        this.mubuRevision++
        await this.saveMubuTagMeta()
      }
      return t
    },
    /** 编辑已有标签的权重并即时持久化 */
    async mubuSetTagWeight(name, weight) {
      const t = String(name ?? '').trim().slice(0, 20)
      if (!t) return
      const normalized = normalizeEntryWeight(weight)
      const prev = this.mubuTagMeta[t]
      const createdAt = tagMetaCreatedAt(prev) || now()
      if (prev && tagMetaWeight(prev) === normalized) return
      this.mubuTagMeta = { ...this.mubuTagMeta, [t]: { createdAt, weight: normalized } }
      this.mubuRevision++
      await this.saveMubuTagMeta()
    },

    /* ---------- 关联关系（关系链接）：条目级「设定↔设定 / 设定↔人物」关系 ---------- */

    /** 某条目的全部关系（出向在前）：dir / 本侧展示标签（入向取反向名）/ 对端 / 描述 / 颜色 */
    loreLinksOf(kind, id) {
      const titleOf = (k, oid) => {
        if (k === 'mubu') return ((this.mubu.find((n) => n.id === oid && !n.deletedAt) || {}).text || '（空节点）').slice(0, 40)
        return (this.characters.find((c) => c.id === oid && !c.deletedAt) || {}).name || '未命名'
      }
      const out = []
      for (const l of this.liveLoreLinks) {
        if (l.fromKind === kind && l.fromId === id) {
          out.push({ linkId: l.id, dir: 'out', label: l.label || '关联', reverseLabel: l.reverseLabel || '', otherKind: l.toKind, otherId: l.toId, otherTitle: titleOf(l.toKind, l.toId), description: l.description || '', color: l.color || '' })
        } else if (l.toKind === kind && l.toId === id) {
          out.push({ linkId: l.id, dir: 'in', label: l.reverseLabel || l.label || '关联', reverseLabel: l.label || '', otherKind: l.fromKind, otherId: l.fromId, otherTitle: titleOf(l.fromKind, l.fromId), description: l.description || '', color: l.color || '' })
        }
      }
      out.sort((a, b) => (a.dir === b.dir ? 0 : a.dir === 'out' ? -1 : 1))
      return out
    },

    /** 新建关联关系（清洗 + 去重 + 禁止自连）；无效输入返回 null，重复（同向同类型）返回既有行并顺带更新描述 */
    addLoreLink({ fromKind, fromId, toKind, toId, label, reverseLabel = '', description = '', color = '' }) {
      if (!this.work) return null
      const okKind = (k) => k === 'mubu' || k === 'character'
      if (!okKind(fromKind) || !okKind(toKind) || !fromId || !toId) return null
      if (fromKind === toKind && fromId === toId) return null
      const cleanLabel = String(label ?? '').trim().slice(0, 12)
      if (!cleanLabel) return null
      const cleanReverse = String(reverseLabel ?? '').trim().slice(0, 12)
      const cleanDesc = String(description ?? '').trim().slice(0, 120)
      const dup = this.lorelinks.find((l) => l.fromKind === fromKind && l.fromId === fromId && l.toKind === toKind && l.toId === toId && (l.label || '') === cleanLabel)
      if (dup) {
        if (dup.description !== cleanDesc || dup.reverseLabel !== cleanReverse) this.updateLoreLink(dup.id, { description: cleanDesc, reverseLabel: cleanReverse })
        return dup
      }
      const row = { id: uid(), workId: this.work.id, fromKind, fromId, toKind, toId, label: cleanLabel, reverseLabel: cleanReverse, description: cleanDesc, color: String(color || ''), createdAt: now(), updatedAt: now() }
      this.lorelinks.push(row)
      autosave.mark('lorelinks', row)
      return row
    },

    updateLoreLink(id, patch) {
      const l = this.lorelinks.find((x) => x.id === id)
      if (!l) return
      if (patch.label !== undefined) {
        const v = String(patch.label).trim().slice(0, 12)
        if (v) l.label = v
      }
      if (patch.reverseLabel !== undefined) l.reverseLabel = String(patch.reverseLabel).trim().slice(0, 12)
      if (patch.description !== undefined) l.description = String(patch.description).trim().slice(0, 120)
      if (patch.color !== undefined) l.color = String(patch.color || '')
      autosave.mark('lorelinks', l)
    },

    // 琉璃图谱编辑的是打开弹窗时的版本。先完成在途保存，再核对窗口、端点和磁盘版本。
    async changeGraphRelation(before, after, isActive) {
      const owner = this.work, ui = useUiStore()
      const row = before || after
      const allowed = () => {
        if (!row || !owner?.id || owner !== this.work || owner.id !== row.workId || owner.deletedAt ||
            !isActive() || ui.readMode || ui.autosave.restoring || this.aiApplying || autosave.composing) return false
        const available = (kind,id) => {
          const table = kind === 'mubu' ? this.mubu : this.characters
          return table.some(r => r.id === id && r.workId === owner.id && !r.deletedAt) &&
            !isPopped(this, kind === 'mubu' ? 'lore' : 'characters', id)
        }
        return available(row.fromKind,row.fromId) && available(row.toKind,row.toId)
      }
      if (!allowed()) throw Error('条目已变化或正在其他窗口编辑')
      const saved = await autosave.flushStrict()
      const unchanged = () => allowed() && autosave.isCurrent(saved) &&
        stableStringify(this.lorelinks.find(r => r.id === row.id) ?? null) === stableStringify(before)
      if (!unchanged()) throw Error('关系已变化，请重新打开核对')
      await repo.loreGraphRepo.change(owner.id,before,after,unchanged)
      if (this.work === owner && !autosave.hasPending('lorelinks',row.id)) {
        const index = this.lorelinks.findIndex(r => r.id === row.id)
        if (index < 0 && after) this.lorelinks.push({ ...after })
        else if (index >= 0 && after) this.lorelinks.splice(index,1,{ ...after })
        else if (index >= 0) this.lorelinks.splice(index,1)
      }
      notifySource('lorelinks',row)
    },

    async removeLoreLink(id) {
      await db.lorelinks.delete(id)
      this.lorelinks = this.lorelinks.filter((x) => x.id !== id)
    },

    /** 端点条目被彻底删除时清理其关系（软删不清理：回收站还原后关系保留） */
    async purgeLoreLinksFor(kind, ids) {
      const set = new Set(ids)
      const dead = this.lorelinks.filter((l) => (l.fromKind === kind && set.has(l.fromId)) || (l.toKind === kind && set.has(l.toId)))
      if (!dead.length) return
      await db.lorelinks.bulkDelete(dead.map((l) => l.id))
      const deadIds = new Set(dead.map((l) => l.id))
      this.lorelinks = this.lorelinks.filter((l) => !deadIds.has(l.id))
    },

    /** 关联关系图谱布局读写（appconfig 按作品隔离；结构 { '<kind:id>'(中心): { '<kind:id>': { x, y } } }） */
    async loadLoreGraph() {
      const row = await db.appconfig.get('loreGraph:' + this.work?.id)
      this.loreGraph = row?.value && typeof row.value === 'object' ? row.value : {}
      return this.loreGraph
    },
    async saveLoreGraph(map) {
      if (!this.work) return
      /* 落库必须用纯快照：IndexedDB 无法克隆 Vue 响应式代理（直接传 store 态会抛 DataCloneError，
         布局静默丢失）——与 saveMubuTagMeta / saveOlTypes 同口径 */
      const plain = JSON.parse(JSON.stringify(map || {}))
      this.loreGraph = plain
      await db.appconfig.put({ key: 'loreGraph:' + this.work.id, value: plain })
    },

    /** 自定义模块类型注册表（8.8.2-G2）：appconfig 按作品隔离，节点以 mtype 名称引用 */
    async loadOlTypes() {
      try {
        const row = await db.appconfig.get('olTypes:' + this.work?.id)
        this.olTypes = Array.isArray(row?.value) ? row.value : []
      } catch {
        this.olTypes = []
      }
    },
    async saveOlTypes() {
      if (!this.olnodeCanWrite()) return
      await db.appconfig.put({ key: 'olTypes:' + this.work.id, value: JSON.parse(JSON.stringify(this.olTypes)) })
    },
    olTypeAdd(name) {
      const nameTrim = String(name || '').trim()
      if (!nameTrim || this.olTypes.some((t) => t.name === nameTrim) || !this.olnodeCanWrite()) return null
      const palette = ['#c0392b', '#2980b9', '#27ae60', '#8e44ad', '#d35400', '#16a085', '#b8860b']
      const t = { name: nameTrim, color: palette[this.olTypes.length % palette.length] }
      this.olTypes.push(t)
      this.saveOlTypes()
      return t
    },
    olTypeRemove(name) {
      if (!this.olnodeCanWrite() || !this.olTypes.some(t => t.name === name)) return
      this.olTypes = this.olTypes.filter((t) => t.name !== name)
      this.saveOlTypes()
    },
    olnodeSetMtype(id, mtype) {
      const n = this.olnodes.find((x) => x.id === id)
      if (!n) return
      this.olnodeWrite(n, { mtype: String(mtype || '') })
    },

    /** 大纲卡片自定义标签配色表（按作品隔离，未覆盖的标签自动按 tagColor(name) 散列配色） */
    async loadOlTagColors() {
      try {
        const row = await db.appconfig.get('olTagColors:' + this.work?.id)
        this.olTagColors = row?.value && typeof row.value === 'object' && !Array.isArray(row.value) ? { ...row.value } : {}
      } catch {
        this.olTagColors = {}
      }
    },
    async saveOlTagColors() {
      if (!this.olnodeCanWrite()) return
      await db.appconfig.put({ key: 'olTagColors:' + this.work.id, value: JSON.parse(JSON.stringify(this.olTagColors || {})) })
    },
    olTagColorOf(name) {
      const key = String(name || '').trim()
      if (!key) return tagColor('')
      return this.olTagColors?.[key] || tagColor(key)
    },
    olTagSetColor(name, color) {
      const key = String(name || '').trim().slice(0, 16)
      if (!key || !this.olnodeCanWrite()) return
      const hex = String(color || '').trim()
      const next = { ...(this.olTagColors || {}) }
      if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) next[key] = hex
      else delete next[key]
      if (next[key] === this.olTagColors?.[key]) return
      this.olTagColors = next
      this.saveOlTagColors()
    },
    olAllTags() {
      const counts = new Map()
      for (const n of this.liveOlnodes()) {
        if (!Array.isArray(n.tags)) continue
        for (const raw of n.tags) {
          const name = String(raw || '').trim()
          if (!name) continue
          counts.set(name, (counts.get(name) || 0) + 1)
        }
      }
      return [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
        .map(([name, count]) => ({ name, count, color: this.olTagColorOf(name), customColor: Boolean(this.olTagColors?.[name]) }))
    },
    olnodeSetTags(id, tags) {
      const n = this.olnodes.find((x) => x.id === id)
      if (!n || !this.olnodeCanWrite(n)) return false
      const next = [...new Set(
        (Array.isArray(tags) ? tags : [])
          .map((t) => String(t || '').trim().slice(0, 16))
          .filter(Boolean)
      )]
      if (JSON.stringify(n.tags || []) === JSON.stringify(next)) return false
      this.olnodePushUndo()
      return this.olnodeWrite(n, { tags: next })
    },

    /**
     * 章节锚点懒挂载（8.8.2-G1）：首次在右栏输入本章速记时才创建锚点节点，
     * refId 关联章节（显示状态点与字数、可跳正文），不再预生成。
     */
    ensureChapterAnchor(chapterId) {
      const exist = this.olnodeByRef(chapterId)
      if (exist) return this.olnodeCanWrite(exist) ? exist : null
      const ch = this.chapters.find((x) => x.id === chapterId && !x.deletedAt)
      if (!ch || !this.work || (ch.workId && ch.workId !== this.work.id)) return null
      return this.olnodeAdd(null, { kind: 'anchor', refId: chapterId, title: ch.title, text: '' })
    },

    /* ---------- 人物关系图（8.8.3） ---------- */

    /** 人物关系图布局持久化（appconfig 按作品隔离） */
    async loadCharGraph() {
      const row = await db.appconfig.get('charGraph:' + this.work?.id)
      return row?.value || {}
    },
    async saveCharGraph(layout) {
      if (!this.work) return
      const creating = this.characters.filter(c => autosave.hasPending('characters', c.id)).map(c => c.id)
      await repo.trashRepo.saveGraph(this.work.id, layout, undefined, creating)
    },

    /* 相机单独存一个按作品的 key（charCamera:<workId>）：人物视图的每档相机
       （key = 'scope:layout'，如 'local:wide'）与节点坐标无关，也不覆盖旧皮肤仍在用的
       charGraph:<workId> 平铺坐标文档，旧皮肤的读写语义完全不变。 */
    /** 读某一档的相机；没记录返回 null */
    async loadCharCamera(key) {
      if (!key || !this.work) return null
      try {
        const row = await db.appconfig.get('charCamera:' + this.work.id)
        const doc = row?.value && typeof row.value === 'object' ? row.value : {}
        return normalizeCamera(doc[key])
      } catch { return null }
    },
    /** 存某一档的相机；cam 传 null 表示清掉这一档（其余档位不动） */
    async saveCharCamera(key, cam) {
      if (!this.work || !key) return
      let doc = {}
      try {
        const row = await db.appconfig.get('charCamera:' + this.work.id)
        if (row?.value && typeof row.value === 'object') doc = { ...row.value }
      } catch { /* 读不到就当作没有记录，下面整份写回 */ }
      const next = normalizeCamera(cam)
      if (next) doc[key] = next
      else delete doc[key]
      await db.appconfig.put({ key: 'charCamera:' + this.work.id, value: JSON.parse(JSON.stringify(doc)) })
    },

    /* 人物视图切换：值域固定 'list' | 'graph'（services/doublelinks.js:255 依赖它）。
       人物外壳与 D2/D3/D4 一律走这里，避免写入非法值把关系剧场视图锁死。 */
    setCharView(next) {
      this.charView = next === 'graph' ? 'graph' : 'list'
    },

    /** 关系链接引用卡点选人物 → 跳人物模块并定位关系图 */
    jumpToCharGraph(charId) {
      const c = this.characters.find((x) => x.id === charId && !x.deletedAt)
      if (!c) return false
      this.tab = 'characters'
      this.selCharacterId = charId
      this.charView = 'graph'
      this.charFocusId = charId
      this.charFocusTick++
      return true
    },

    /** 人物节点「发送为大纲画布引用卡」（跨模块人物动线） */
    sendCharToOutline(charId) {
      const c = this.characters.find((x) => x.id === charId && !x.deletedAt)
      if (!c || (c.workId && c.workId !== this.work?.id)) return null
      const row = this.olnodeAdd(null, { kind: 'cite', refId: 'character:' + c.id, title: c.name || '未命名', text: '' })
      if (!row) return null
      this.tab = 'outline'
      this.outlineView = 'canvas'
      this.selOlnodeId = row.id
      this.canvasFocusTick++
      return row
    },

    /** 拖拽重挂接（8.8 专业导图交互）：把节点移动到目标父级下（afterId 为 null 时追加到末尾；
     *  beforeId 用于插到指定兄弟之前——容器内迷你卡拖动排序需要插到第一位）。 */
    olnodeMoveTo(id, targetParentId, afterId = null, beforeId = null, { recordUndo = true } = {}) {
      const n = this.olnodes.find((x) => x.id === id)
      if (!n || id === targetParentId || !this.olnodeCanWrite(n) ||
          (targetParentId != null && !this.olnodeCanWrite(targetParentId))) return false
      // 不能挂到自己的后代下
      if (this.olnodeDescendants(id).some((d) => d.id === targetParentId)) return false
      const oldParent = n.parentId || null
      const patch = { parentId: targetParentId || null }
      const sibs = this.olnodeChildren(targetParentId || null).filter((s) => s.id !== id)
      if (afterId) {
        const i = sibs.findIndex((s) => s.id === afterId)
        patch.sortOrder = i >= 0 ? sibs[i].sortOrder + 500 : sibs.length * 1000
      } else if (beforeId) {
        const i = sibs.findIndex((s) => s.id === beforeId)
        if (i > 0) patch.sortOrder = ((sibs[i - 1].sortOrder || 0) + (sibs[i].sortOrder || 0)) / 2
        else patch.sortOrder = i === 0 ? (sibs[0].sortOrder || 0) - 1000 : sibs.length * 1000
      } else {
        patch.sortOrder = sibs.reduce((m, s) => Math.max(m, s.sortOrder || 0), -1000) + 1000
      }
      // 两侧都可能重排序。压栈前核实相关节点，避免锁冲突只完成换层的一半。
      if (sibs.some(row => !this.olnodeCanWrite(row)) ||
          (oldParent !== patch.parentId && this.olnodeChildren(oldParent).some(row => !this.olnodeCanWrite(row)))) return false
      if (n.parentId === patch.parentId && n.sortOrder === patch.sortOrder) return true
      if (recordUndo) this.olnodePushUndo(true)
      if (!this.olnodeWrite(n, patch)) return false
      if (oldParent !== (targetParentId || null)) this.olnodeNormalize(oldParent)
      this.olnodeNormalize(targetParentId || null)
      this.olnodeReconcileBoard()
      return true
    },

    // 单项只移到父容器所在层，原版跨框拖放才指定落点。
    olnodeMoveUpOne(id) {
      return this.olnodeMoveLevel(id)
    },

    // 原层和目标层都须可写。节点与分栏归属一起保存、撤销。
    olnodeMoveLevel(id, drop = null) {
      const n = this.olnodes.find(row => row.id === id)
      if (!this.work || !n || (n.parentId && isPopped(this, 'outline', n.parentId))) return false
      const options = { workId: this.work.id, board: this.olBoard, now: now() }
      const change = drop
        ? planFrameDrop(this.olnodes, id, drop.parentId, drop.point, options)
        : planMoveUpOne(this.olnodes, id, options)
      if (!change) return false
      const target = change.nodePatch[0].parentId
      if (target && isPopped(this, 'outline', target)) return false
      return this.olnodeApplyBoard(change.board, change.nodePatch)
    },

    /** 多选封装：同层至少两个节点 → 新建容器并迁移，整段只压一次 undo。 */
    olnodeWrap(ids, fields = {}) {
      const unique = [...new Set((ids || []).filter(Boolean))]
      if (unique.length < 2) return null
      const rows = unique.map((id) => this.olnodes.find((n) => n.id === id && !n.deletedAt)).filter(Boolean)
      if (rows.length !== unique.length) return null
      const parentId = rows[0].parentId || null
      if (rows.some((n) => (n.parentId || null) !== parentId)) return null
      const title = String(fields.title || '').trim()
      if (!title || !this.olnodeCanWrite(parentId)) return null
      const siblings = this.olnodeChildren(parentId)
      if (siblings.some(n => !this.olnodeCanWrite(n)) || rows.some(n => n.kind === 'arrow')) return null
      const order = new Map(siblings.map((n, i) => [n.id, i]))
      const picked = new Set(unique)
      rows.sort((a, b) => (order.get(a.id) || 0) - (order.get(b.id) || 0))
      const firstIdx = order.get(rows[0].id) || 0
      const beforeCount = siblings.slice(0, firstIdx).filter((n) => !picked.has(n.id)).length
      const minX = Math.min(...rows.map((n) => n.canvasX ?? 0))
      const minY = Math.min(...rows.map((n) => n.canvasY ?? 0))
      const row = {
        id: uid(),
        workId: this.work.id,
        parentId,
        refId: null,
        kind: 'container',
        title,
        text: String(fields.summary || '').trim(),
        html: null,
        fold: false,
        sortOrder: beforeCount * 1000 + 500,
        canvasX: Math.round(fields.x ?? minX),
        canvasY: Math.round(fields.y ?? minY),
        w: fields.w ? Math.max(340, Number(fields.w)) : null,
        h: null,
        shape: 'process',
        pin: false,
        rels: [],
        color: fields.color || '',
        chapter: String(fields.chapter || '').trim(),
        deletedAt: null,
        createdAt: now(),
        updatedAt: now()
      }
      if (this.olnodes.some(n => n.id === row.id) || isPopped(this, 'outline', row.id)) return null
      this.olnodePushUndo(true)
      this.olnodes.push(row)
      this.olnodeWrite(row, null)
      rows.forEach((n, i) => {
        this.olnodeWrite(n, { parentId: row.id, sortOrder: i * 1000 })
      })
      this.olnodeNormalize(parentId)
      this.olnodeNormalize(row.id)
      this.olnodeReconcileBoard()
      return row
    },

    // 拆窗只传作品 ID，节点和布局必须从同一个本地事务重新读取。
    async olnodeReloadSnapshot(workId) {
      const book = this.work
      const active = () => workId && book === this.work && book.id === workId &&
        !this.aiApplying && !autosave.hasPendingOutline(workId)
      if (!book || !active()) return false
      const epoch = ++this.olReadEpoch
      const snapshot = await readOutlineBundle(workId)
      if (!active() || epoch !== this.olReadEpoch) return false
      this.olnodes = snapshot.olnodes
      this.olBoard = snapshot.olBoard
      this.olBoardReadOnly = snapshot.olBoardReadOnly
      this.olUndo = []; this.olRedo = []; this.olUndoAt = 0
      if (!this.olnodes.some(n => n.id === this.selOlnodeId && !n.deletedAt)) this.selOlnodeId = null
      return true
    },

    // 旧画布已压栈并登记节点，失效的分栏引用随原动作一起提交。
    olnodeReconcileBoard() {
      const previous = this.olBoard
      if (!previous || this.olBoardReadOnly || previous.workId !== this.work?.id) return
      const board = validateBoard(previous, this.work.id, this.olnodes, true)
      if (sameBoard(previous, board)) return
      board.revision++
      this.olBoard = board
      autosave.markOutlineBoard({ workId: this.work.id, previous, board, expectedRevision: previous.revision })
    },

    // 布局与历史都可能只改归属，或恢复当前已不存在的节点。检查新旧两侧涉及的实体。
    olnodeBatchLocked(rows, board) {
      const locked = id => id && isPopped(this, 'outline', id)
      const ids = new Set(rows.map(n => n.id))
      const old = this.olBoard
      if (old !== board) {
        for (const id of new Set([...Object.keys(old?.members || {}), ...Object.keys(board?.members || {})])) {
          if (JSON.stringify(old?.members[id]) !== JSON.stringify(board?.members[id])) ids.add(id)
        }
      }
      if (rows.some(n => locked(n.parentId)) || [...ids].some(locked) ||
          (ids.size && this.olnodes.some(n => ids.has(n.id) && (n.workId !== this.work.id || locked(n.parentId))))) return true
      if (old === board) return false
      const scoped = b => [...(b?.bands || []), ...(b?.areas || []), ...(b?.sketches || [])]
        .filter(item => locked(item.scopeId) || locked(item.anchorId))
      return JSON.stringify(scoped(old)) !== JSON.stringify(scoped(board))
    },

    olnodeApplyBoard(board, nodePatch = [], { recordUndo = true, preserveLayout = false } = {}) {
      if (!this.olnodeCanWrite() || !Array.isArray(nodePatch)) return false
      const previous = this.olBoard
      const workId = this.work.id
      let plan
      try {
        plan = planBoardChange({ workId, board: previous, nodes: this.olnodes }, { board, nodePatch })
        // 节点与栏一起换层时，成员 ID 和手动轴可以完全不变。通用换层清理按旧栏
        // 判定它失效，解散则必须用最终节点严格验证完整计划，失败时不允许部分提交。
        if (preserveLayout && plan?.board && !sameBoard(plan.board, board)) {
          const after = new Map(this.olnodes.map(n => [n.id, n]))
          for (const row of plan.nodePatch) after.set(row.id, row)
          const layout = validateBoard(board, workId, [...after.values()])
          plan.board = { ...JSON.parse(JSON.stringify(layout)), revision: plan.board.revision }
        }
      } catch { return false }
      if (!plan || this.olnodeBatchLocked(plan.nodePatch, plan.board)) return false
      if (recordUndo) this.olnodePushUndo(true, !!plan.board)
      else this.olRedo = []
      this.olUndoAt = 0
      const byId = new Map(this.olnodes.map(n => [n.id, n]))
      for (const row of plan.nodePatch) {
        const node = byId.get(row.id)
        const outlineBefore = node ? { ...node } : null
        if (node) Object.assign(node, row)
        else this.olnodes.push(row)
        if (row.deletedAt && this.selOlnodeId === row.id) this.selOlnodeId = null
        autosave.mark('olnodes', node || row, { outlineHistory: 'put', outlineBefore })
      }
      this.olBoard = plan.board
      autosave.markOutlineBoard({ workId, previous, board: plan.board, expectedRevision: plan.expectedRevision })
      return true
    },

    /* 撤销 / 重做（快照栈）：结构操作前 force 快照，连续文本编辑按 1.2s 合并 */
    olnodePushUndo(force = false, includeBoard = !!this.olBoard) {
      if (!this.olnodeCanWrite()) return false
      const t = Date.now()
      if (!force && this.olUndo.length && t - this.olUndoAt < 1200) {
        this.olUndoAt = t
        return
      }
      const snapshot = outlineSnapshot(this, includeBoard)
      if (snapshot === this.olUndo.at(-1)) return false
      this.olUndo.push(snapshot)
      if (this.olUndo.length > 60) this.olUndo.shift()
      this.olRedo = []
      this.olUndoAt = t
      return true
    },

    // 先让历史服务在独立栈上计算实际差异。若拆窗锁拦下任意一行，指针、选择和保存队列均不动。
    olnodeStepHistory(direction) {
      if (!this.olnodeCanWrite()) return false
      const draft = {
        work: this.work, olnodes: this.olnodes, olBoard: this.olBoard, selOlnodeId: this.selOlnodeId,
        olUndo: [...this.olUndo], olRedo: [...this.olRedo]
      }
      let batch
      const changed = stepOutlineHistory(draft, direction, { restoreOutlineSnapshot: (...args) => { batch = args } })
      if (!changed) {
        const stack = direction === 'undo' ? 'olUndo' : 'olRedo'
        if (!draft[stack].length) this[stack].length = 0
        return false
      }
      if (this.olnodeBatchLocked([...batch[0], ...batch[1]], draft.olBoard)) return false
      this.olnodes = draft.olnodes
      this.olBoard = draft.olBoard
      this.selOlnodeId = draft.selOlnodeId
      this.olUndo = draft.olUndo
      this.olRedo = draft.olRedo
      this.olUndoAt = draft.olUndoAt
      autosave.restoreOutlineSnapshot(...batch)
      return true
    },

    olnodeUndo() {
      return this.olnodeStepHistory('undo')
    },

    olnodeRedo() {
      return this.olnodeStepHistory('redo')
    },

    /* ---------- 统一关系层（8.8.2-G3）：边存储于源节点 rels 数组 [{ id, toId, label, kind, arrows, style }] ----------
     * 连接点（v1.0.13 推倒重建）：不再作为画布模块节点，直接挂在宿主连线上——
     * rel.junctions = [{ id, t }]（t 为宿主连线路径参数 0–1）；
     * 连线可以接到连接点上：rel.toJunction = { ownerId, relId, junctionId }，
     * 连接点屏幕位置由宿主连线路径实时派生，节点挪位/整理布局后仍在原线上。 */
    olnodeRelsOf(id) {
      const n = this.olnodes.find((x) => x.id === id)
      const arr = n && Array.isArray(n.rels) ? n.rels : []
      return arr.map((r) => ({ arrows: '->', style: '', label: '', kind: '关联', junctions: [], ...r }))
    },
    /** One validated command = one undo snapshot and one autosave commit. */
    olnodeRelGesture(command) {
      // 提案在同一同步批次内为刚创建的事件连线，不开放已有关系的编辑。
      const denied = { ok: false, error: '大纲只读或节点已变化' }
      const aiPlan = this.aiApplying && command.type === 'connect' && this.olUndo.length > 0
      if (aiPlan) {
        let snapshot
        try { snapshot = JSON.parse(this.olUndo.at(-1)) } catch { return denied }
        const previous = Array.isArray(snapshot) ? snapshot : snapshot?.nodes
        if (!Array.isArray(previous) || [command.source, command.target].some(p => !p?.nodeId || previous.some(n => n.id === p.nodeId) ||
            !autosave.hasPending('olnodes', p.nodeId))) return denied
      }
      if (!this.olnodeCanWrite(null, { aiPlan })) return denied
      for (const p of [command.source, command.target, command.endpoint]) {
        if (p && !this.olnodeCanWrite(p.nodeId || p.ownerId, { aiPlan })) return denied
      }
      const result = relationTransaction(this.olnodes, command, { uid, now: () => Date.now() })
      if (!result.ok) return result
      const changes = result.nodes.filter((n, i) => JSON.stringify(n.rels || []) !== JSON.stringify(this.olnodes[i].rels || []))
      if (changes.some(n => !this.olnodeCanWrite(n.id, { aiPlan }))) return denied
      if (!changes.length) return result
      this.olnodePushUndo(true)
      for (const draft of changes) {
        const n = this.olnodes.find(n => n.id === draft.id)
        this.olnodeWrite(n, { rels: draft.rels }, { aiPlan })
      }
      return result
    },
    olnodeRelAdd(fromId, toId, fields = {}) {
      const result = this.olnodeRelGesture({ type: 'connect', source: { nodeId: fromId, side: fields.fromSide }, target: { nodeId: toId, side: fields.toSide }, fields })
      return result.ok ? result.rel : null
    },
    /** 通用 rel 补丁（v1.0.16 塑形用）：目标可以是节点 rels 中的连线，也可以是宿主 rel._out 中的引出连线 */
    olnodeRelPatchAny(ownerId, relId, patch) {
      const e = flattenRelations(this.olnodes).find(e => e.owner.id === ownerId && e.rel.id === relId)
      if (!e || !this.olnodeCanWrite(e.owner)) return null
      if (JSON.stringify(e.rel) === JSON.stringify({ ...e.rel, ...patch })) return e.rel
      this.olnodeWrite(e.owner, () => Object.assign(e.rel, patch))
      return e.rel
    },
    olnodeRelRemove(ownerId, relId) {
      return this.olnodeRelGesture({ type: 'remove', ownerId, relId })
    },

    /* ---------- 连接点（挂在宿主连线上，v1.0.13） ---------- */
    /** 在宿主连线 (ownerId, relId) 的路径参数 t 处创建连接点，返回 { id, t, label, bornAt }；
     * bornAt 用于创建后短暂高亮（方便确认位置），随后转为常驻分叉点态 */
    olnodeJunctionAdd(ownerId, relId, t, opts = {}) {
      const n = this.olnodes.find((x) => x.id === ownerId)
      if (!n || !Array.isArray(n.rels) || !this.olnodeCanWrite(n)) return null
      const rel = flattenRelations([n]).find(e => e.rel.id === relId)?.rel
      if (!rel) return null
      this.olnodePushUndo(true)
      const tv = Number.isFinite(t) ? Math.max(0.04, Math.min(0.96, t)) : 0.5
      const j = { id: uid(), t: tv, label: String(opts?.label || '').trim().slice(0, 24), bornAt: Date.now() }
      this.olnodeWrite(n, () => { rel.junctions = [...(rel.junctions || []), j] })
      return j
    },
    olnodeJunctionPatch(ownerId, relId, junctionId, patch = {}) {
      return this.olnodeRelGesture({ type: 'junction-patch', ownerId, relId, junctionId, patch })
    },
    olnodeJunctionRemove(ownerId, relId, junctionId) {
      return this.olnodeRelGesture({ type: 'junction-remove', ownerId, relId, junctionId })
    },
    olnodeRelAddFromJunction(host, toId, fields = {}) {
      const result = this.olnodeRelGesture({ type: 'connect', source: host, target: { nodeId: toId, side: fields.toSide }, fields })
      return result.ok ? result.rel : null
    },
    olnodeRelAddJunctionToJunction(fromHost, toHost, fields = {}) {
      const result = this.olnodeRelGesture({ type: 'connect', source: fromHost, target: toHost, fields })
      return result.ok ? result.rel : null
    },
    /* ---------- 书签（章节快捷收藏） ---------- */
    isChapterBookmarked(id) {
      return this.bookmarkTargets.has(id)
    },

    toggleChapterBookmark(id) {
      const ch = this.chapters.find((x) => x.id === id)
      if (!ch) return false
      const existing = this.bookmarks.find((b) => !b.deletedAt && b.targetId === id)
      if (existing) {
        this.bookmarks = this.bookmarks.filter((b) => b.id !== existing.id)
        db.bookmarks.delete(existing.id)
        return false
      }
      const row = {
        id: uid(), workId: this.work.id, targetType: 'chapter', targetId: id,
        title: ch.title || '', createdAt: now()
      }
      this.bookmarks.push(row)
      db.bookmarks.put(JSON.parse(JSON.stringify(row)))
      return true
    },

    /* ---------- 正文批注 ----------
     * 正文 HTML 只存锚点（span[data-note-id]）与用途色，批注正文/用途元信息存本表；
     * 文字被整段删除时锚点消失，批注转为「已失效」（由侧栏判定与清理），改字不丢批注。 */

    /** 本章批注（含已失效的，按正文出现顺序排列；失效的排最后）
     *  引用文字以正文实时锚点为准（改字后侧栏跟着变），无锚点时回落到建档时的快照。
     *  无批注的章节直接返回，不做 HTML 解析——本 getter 依赖正文内容，每次输入都会重算。 */
    annotationsForChapter(chapterId) {
      const list = this.liveAnnotations.filter((a) => a.chapterId === chapterId)
      if (!list.length) return []
      const ch = this.chapters.find((x) => x.id === chapterId)
      const { ids, texts, order } = scanNoteMarks(ch?.content || '')
      const rank = new Map(order.map((id, i) => [id, i]))
      return list
        .map((a) => {
          const orphan = !ids.has(a.noteId)
          return { ...a, text: orphan ? a.text : texts.get(a.noteId) || a.text, orphan }
        })
        .sort((a, b) => {
          const ra = rank.has(a.noteId) ? rank.get(a.noteId) : 1e9
          const rb = rank.has(b.noteId) ? rank.get(b.noteId) : 1e9
          return ra !== rb ? ra - rb : a.createdAt - b.createdAt
        })
    },

    addAnnotation({ chapterId, noteId, text = '', note = '', color = DEFAULT_NOTE_COLOR, kind = '' }) {
      const row = {
        id: uid(),
        workId: this.work.id,
        chapterId,
        noteId,
        text: String(text || '').slice(0, 400),
        note: String(note || ''),
        color: normalizeNoteColor(color),
        kind: kind || noteKindOf(color)?.key || '',
        createdAt: now(),
        updatedAt: now(),
        deletedAt: null
      }
      this.annotations.push(row)
      autosave.mark('annotations', row)
      return row
    },

    updateAnnotation(id, patch = {}) {
      const a = this.annotations.find((x) => x.id === id)
      if (!a) return
      if (patch.note != null) a.note = String(patch.note)
      if (patch.text != null) a.text = String(patch.text).slice(0, 400)
      if (patch.color != null) {
        a.color = normalizeNoteColor(patch.color)
        a.kind = noteKindOf(a.color)?.key || ''
      }
      autosave.mark('annotations', a)
      return a
    },

    /** 删除批注：先摘正文标记再落库软删（正文标记失败也照删记录，避免残留条目） */
    deleteAnnotation(id) {
      const a = this.annotations.find((x) => x.id === id)
      if (!a) return
      removeNoteMark(a.noteId)
      a.deletedAt = now()
      autosave.mark('annotations', a)
    },

    /** 清理本章全部已失效批注（正文里锚点已不存在的） */
    pruneOrphanAnnotations(chapterId) {
      const ch = this.chapters.find((x) => x.id === chapterId)
      const { ids } = scanNoteMarks(ch?.content || '')
      let n = 0
      for (const a of this.annotations) {
        if (a.deletedAt || a.chapterId !== chapterId) continue
        if (ids.has(a.noteId)) continue
        a.deletedAt = now()
        autosave.mark('annotations', a)
        n++
      }
      return n
    },

    /** 章节彻底删除时一并清理其批注（软删除保留，随章节可恢复） */
    async purgeAnnotationsForChapter(chapterId) {
      const rows = this.annotations.filter((a) => a.chapterId === chapterId)
      if (!rows.length) return
      for (const r of rows) await repo.purgeRow('annotations', r)
      this.annotations = this.annotations.filter((a) => a.chapterId !== chapterId)
    },

    /* ---------- 搜索 ---------- */
    search(q, scopes) {
      return searchWork(this, q, scopes)
    },

    searchPage(q, scopes, limit) {
      return searchWorkPage(this, q, scopes, limit)
    },

    navTo(type, id) {
      if (type && typeof type === 'object') return openReference(this, useUiStore(), type, {
        nextTick, watch, autosave, isCurrent: id?.isCurrent, reader: id?.reader === true,
        panel: new URLSearchParams(location.search).get('panel')?.split(':')[0],
        locked: (panel, entity) => isPopped(this, panel, entity),
        notify: message => window.$msg?.warning(message)
      })
      if (type === 'outlines') type = 'outline'
      this.tab = type
      if (type === 'chapters') {
        this.selChapterId = id
        const c = this.chapters.find((x) => x.id === id)
        if (c) this.selVolumeId = c.volumeId
      }
      if (type === 'lore') {
        useUiStore().loreFocusId = id
      }
      if (type === 'characters') this.selCharacterId = id
      if (type === 'snippets') this.selSnippetId = id
      useUiStore().searchOpen = false
    },

    /* ---------- 版本快照 ---------- */
    async applyAiProposal(card, options = {}) {
      return applyProposal(this, card, options)
    },
    async undoAiApplication(auditId) {
      await undoApplication(this, auditId)
      for (const message of useAiStore().chat) for (const card of [...(message.cards || []),...(message.candidates || []).flatMap(c=>c.cards || [])]) {
        if (card.auditId === auditId) { card.status='undone';card.appliedActions=[];card.auditId=null }
      }
    },

    async revisionsFor(chapterId) {
      if (autosave.hasPending('chapters', chapterId)) await autosave.flushAll()
      return repo.listRevisions('chapter', chapterId)
    },

    async rollbackChapter(chapterId, revisionId) {
      const chapter = this.activeChapter
      if (!chapter || chapter.id !== chapterId) throw new Error('请先打开要恢复的章节')
      const { workId, content, fmt } = chapter
      const assertCurrent = () => {
        if (this.work?.id !== workId || this.activeChapter !== chapter || chapter.deletedAt ||
            chapter.content !== content || chapter.fmt !== fmt || autosave.hasPending('chapters', chapterId)) {
          throw new Error('章节已变化，请重新查看版本')
        }
        if (useUiStore().readMode || this.aiApplying || autosave.composing || isPopped(this, 'chapter', chapterId)) {
          throw new Error('章节暂不可编辑，请返回正文编辑状态后再试')
        }
      }
      return autosave.withChapterRestore(async () => {
        assertCurrent()
        const writing = repo.restoreChapterRevision(
          { id: chapterId, workId, content, fmt }, revisionId, assertCurrent
        )
        const unregister = registerFlushHook(() => writing)
        try {
          const { snapshot, ...body } = await writing
          Object.assign(chapter, body)
          this.prevCounts.set(chapterId, body.wordCount)
          autosave.chapterRestored(chapter, snapshot)
          return snapshot
        } finally {
          unregister()
        }
      })
    }
  }
})
