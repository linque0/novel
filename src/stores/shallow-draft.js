import { defineStore } from 'pinia'
import { useWorkStore } from './work.js'
import { useAiStore } from './ai.js'
import { useUiStore } from './ui.js'
import { captureWritingAnchor, validateWritingAnchor } from '../services/ai/writing-anchor.js'
import { applyProposal, undoApplication } from '../services/ai/application.js'
import { chapterHash } from '../services/project/text.js'
import { generateShallowWriting } from '../services/ai/shallow-writing.js'
import { shallowRun, stopShallowRun } from '../services/ai/shallow-run-state.js'
import { buildProsePatch } from '../services/ai/prose-patch.js'
import { saveShallowCheckpoint } from '../db/writing-repo.js'

export const SHALLOW_OPERATIONS = ['智能续写', '润色改写', '扩写细节', '换种说法']

export const useShallowDraftStore = defineStore('shallow-draft', {
  state: () => ({ byWork: {}, editorRevision: 0 }),
  getters: {
    current: state => state.byWork[useWorkStore().work?.id],
    progress: () => { const run = shallowRun.value; return run?.workId === useWorkStore().work?.id ? run : null },
    highlight: state => {
      const current = state.byWork[useWorkStore().work?.id]
      return !current?.card || current.card.status !== 'applied' ? current?.anchor : null
    },
  },
  actions: {
    open(operation, instruction = '') {
      const work = useWorkStore(), editor = window.__ns?.editor, chapter = work.activeChapter
      if (!chapter || work.tab !== 'chapters' || window.__ns?.editorTarget?.chapterId !== chapter.id) throw new Error('请先打开可编辑的正文章节')
      if (shallowRun.value || this.current?.applying) throw new Error('请先结束当前浅眠任务')
      const mode = operation !== SHALLOW_OPERATIONS[0] ? 'replace' : editor?.state.selection.empty ? 'insert' : 'afterSelection'
      const anchor = captureWritingAnchor(editor, { workId:work.work.id, chapterId:chapter.id, chapter, mode })
      const linkIds = new Set()
      editor.state.doc.nodesBetween(0, anchor.from, node => {
        for (const mark of node.marks || []) {
          const target = mark.attrs.target || ''
          if (mark.type.name === 'dlLink' && target.startsWith('mubu:')) linkIds.add(target.slice(5))
        }
      })
      this.byWork[work.work.id] = {
        anchor, operation, instruction, linkIds:[...linkIds], material: null, card: null, error: '', applying: false,
        lockedLore: [], excludedLore: [], lockedCharacters: [], excludedCharacters: [], povId: '', useStyle: true,
      }
      const ui = useUiStore()
      ui.focusMode = false
      ui.aiDrawerOpen = true
    },
    restore(saved) {
      if (this.current || shallowRun.value || saved.card.workId !== useWorkStore().work?.id) return
      this.byWork[saved.card.workId] = saved
    },
    async generate() {
      const work = useWorkStore(), ai = useAiStore(), draft = this.current
      if (!draft || shallowRun.value || draft.applying || (draft.card && !draft.card.shallowReview?.pendingStage)) return
      draft.error = ''
      try {
        if (work.selChapterId !== draft.anchor.chapterId) throw new Error('请回到选区所在章节')
        validateWritingAnchor(window.__ns?.editor, draft.anchor, { allowProtected: true })
        const { card, material } = await generateShallowWriting(work, ai, draft.anchor, {
          ...draft, resumeCard:draft.card,
        }, async checkpoint => {
          Object.assign(draft, checkpoint)
          try {
            await saveShallowCheckpoint(draft)
          } catch (e) {
            throw new Error('本次稿件未能暂存，请先复制稿件。' + e.message)
          }
        })
        draft.applying = true
        try {
          if (draft.checkpointVersion) await saveShallowCheckpoint(draft, { remove:true })
          draft.card = card
          draft.material = material
        } finally { draft.applying = false }
      } catch (e) {
        draft.error = e.name === 'AbortError' ? (draft.card ? '已停止，保留上一步稿件。' : '本轮已停止，可重新开始。') : e.message
      }
    },
    stop() { stopShallowRun() },
    async discard() {
      const draft = this.current
      if (!draft || this.progress || draft.applying) return
      draft.applying = true
      try {
        if (draft.checkpointVersion) await saveShallowCheckpoint(draft, { remove:true })
        if (this.current === draft) delete this.byWork[draft.card.workId]
      } catch (e) { draft.error = e.message }
      finally { draft.applying = false }
    },
    close() {
      if (this.progress || this.current?.applying) return
      delete this.byWork[useWorkStore().work?.id]
    },
    changed() { this.editorRevision++ },
    patchReason(text) {
      const draft = this.current, work = useWorkStore(), editor = window.__ns?.editor
      if (!draft || draft.card?.status === 'applied') return ''
      if (work.selChapterId !== draft.anchor.chapterId) return '请回到候选对应章节'
      try { validateWritingAnchor(editor, draft.anchor, { allowProtected: true }) }
      catch (e) { return e.message }
      if (!text?.trim()) return '候选不能为空'
      const result = buildProsePatch(editor.state, draft.anchor, text)
      return result.reason || (!result.transaction.docChanged ? '候选与原文相同' : '')
    },
    async accept(text) {
      const draft = this.current
      if (!draft?.card?.complete || this.progress || draft.applying || draft.card.status === 'applied') return
      draft.error = this.patchReason(text)
      if (draft.error) return
      draft.applying = true
      const card = { ...draft.card, editText: text }
      try {
        await applyProposal(useWorkStore(), card, { action: draft.anchor.mode === 'replace' ? 'replace' : 'insert' })
        draft.card = card
      } catch (e) { draft.error = e.message }
      finally { draft.applying = false }
    },
    async undo() {
      const work = useWorkStore(), draft = this.current
      if (!draft?.card?.auditId || draft.applying) return
      draft.applying = true
      draft.error = ''
      try {
        await undoApplication(work, draft.card.auditId)
        draft.card = { ...draft.card, status: 'undone', auditId: null, appliedActions: [] }
      } catch (e) { draft.error = e.message }
      finally { draft.applying = false }
    },
    async reconcile() {
      const draft = this.current, work = useWorkStore()
      if (!draft || draft.applying || draft.card?.status !== 'applied' || work.selChapterId !== draft.anchor.chapterId ||
        chapterHash(work.activeChapter) !== draft.anchor.sourceHash) return
      const { autosave } = await import('../services/autosave.js')
      await autosave.flushAll()
      if (this.current !== draft || draft.applying || chapterHash(work.activeChapter) !== draft.anchor.sourceHash) return
      const { db } = await import('../db/database.js')
      const auditId = draft.card.auditId
      const persisted = await db.chapters.get(draft.anchor.chapterId)
      if (chapterHash(persisted) !== draft.anchor.sourceHash) return
      await db.airuns.update(auditId, { status: 'undone', updatedAt: Date.now() })
      if (draft.card.auditId === auditId) draft.card = { ...draft.card, status: 'undone', auditId: null, appliedActions: [] }
    },
  },
})
