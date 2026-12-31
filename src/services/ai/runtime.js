/**
 * runtime.js — AI 跨窗口事件分发中心与后台投射/记忆队列协调器。
 * 监听 Electron 广播事件，同步多窗口间的故事工作稿、工作流、预设与知识库状态。
 */
import { runMemoryQueue, cancelMemoryJobs, recoverMemoryQueue } from './memory-queue.js';
import { useAiStore } from "../../stores/ai";
import { useUiStore } from "../../stores/ui";
import { useWorkStore } from "../../stores/work";
import { autosave } from "../autosave";
import { readAiSourceRow } from "../../db/ai-repo.js";
import { installProjectionPipeline, queueProjection } from '../project/pipeline.js';
import { canExecuteCreativeHere } from './workbench-view.js';

let installed = false;
let timer = null;
const queue = new Map();
const isMain = () => !new URLSearchParams(location.search).has("panel");
export async function handleAiEvent({ kind, data }) {
  if(kind==='story-document-changed'&&data?.workId&&data?.chapterId){
    const {STORY_WINDOW_ORIGIN}=await import('../../db/story-repo.js');if(data.origin===STORY_WINDOW_ORIGIN)return;
    const {useStoryStore}=await import('../../stores/story.js');await useStoryStore().refreshDocument(data.workId,data.chapterId);return;
  }
  if(kind==='creative-workflow-changed'&&data?.workId){
    const {CREATIVE_WINDOW_ORIGIN}=await import('../../db/workflow-repo.js');if(data.origin===CREATIVE_WINDOW_ORIGIN)return;
    const {useCreativeWorkflowStore}=await import('../../stores/creative-workflow.js');const flow=useCreativeWorkflowStore();
    await flow.load(data.workId,data.runId);return;
  }
  if(kind==='creative-workflow-request'&&isMain()){
    const {useCreativeWorkflowStore}=await import('../../stores/creative-workflow.js');const flow=useCreativeWorkflowStore();
    if(useWorkStore().work?.id!==data?.workId)return;
    await flow.load(data.workId,data.runId);await flow.dispatch(data.action,data.index||0);return;
  }
  if(kind==='creative-workflow-pause'&&canExecuteCreativeHere(location.search)){
    const {useCreativeWorkflowStore}=await import('../../stores/creative-workflow.js');const flow=useCreativeWorkflowStore();
    if(flow.active?.id===data?.runId)flow.pause({remote:true});return;
  }
  if(kind==='memory-queue-changed'){window.dispatchEvent(new CustomEvent('memory-queue-changed',{detail:data}));return;}
  if (kind === 'memory-queue-ready' && isMain()) {
    if (!useUiStore().experimentalAiEnabled) { cancelMemoryJobs(data?.workId); return; }
    const ai=useAiStore(); if(!ai.loaded)await ai.loadSettings();
    await runMemoryQueue(ai,data); return;
  }
  if (kind === 'ai-source-changed' && data?.table === 'olboard') {
    if (data.origin !== autosave.origin) await useWorkStore().olnodeReloadSnapshot(data.workId);
    return;
  }
  if (kind === 'ai-source-changed') cancelMemoryJobs(data?.workId);
  if (kind === 'book-source-changed') { await queueProjection(data?.workId); return; }
  const ai = useAiStore();
  if (kind === "ai-preview-request" && isMain()) {
    try {
      if (useWorkStore().work?.id !== data.request.workId)
        throw new Error("关联作品未在主窗口打开，请打开该作品后预览");
      const preview = await ai.previewPreset(data.row, data.question, {
        ...data.request,
        localPreview: true,
      });
      window.native?.appBroadcast({
        kind: "ai-preview-response",
        data: {
          requestId: data.requestId,
          preview: JSON.parse(JSON.stringify(preview)),
        },
      });
    } catch (error) {
      window.native?.appBroadcast({
        kind: "ai-preview-response",
        data: { requestId: data.requestId, error: error.message },
      });
    }
    return;
  }
  if (kind === "ai-presets-changed") {
    await ai.loadPresets();
    return;
  }
  if (kind === "ai-settings-changed") {
    const wasPrivate = ai.privacy;
    await ai.loadSettings();
    if (!wasPrivate && ai.privacy) {
      cancelMemoryJobs();
      ai.cancel();
      ai.pauseKnowledge();
    }
    return;
  }
  if (kind === "ai-kb-request" && isMain()) {
    if (!useUiStore().experimentalAiEnabled) { ai.pauseKnowledge(); return; }
    if (data?.action === "pause") ai.pauseKnowledge();
    else if (data?.action === "vectors" && data.workId === ai.workId)
      await ai.embedKnowledge();
    else if (data?.workId) await ai.buildKnowledge(data);
    return;
  }
  if (kind === "kb-changed") {
    if (data?.workId === ai.workId && useUiStore().experimentalAiEnabled) await ai.refreshKnowledge({ fromSource: true });
    return;
  }
  if (kind !== "ai-source-changed" || !data?.workId) return;
  const work = useWorkStore();
  const remote = work.work?.id === data.workId && data.table &&
    !data.outlineSnapshot && data.origin !== autosave.origin;
  if (remote && data.table === 'olnodes') {
    // 单行合并会留下可覆盖拆窗新稿的旧历史。批次内的行只更新索引，等 olboard 再回读。
    await work.olnodeReloadSnapshot(data.workId);
  } else if (remote && !autosave.hasPending(data.table, data.id)) {
    const row = await readAiSourceRow(data.workId, data.table, data.id);
    if (work.work?.id !== data.workId || autosave.hasPending(data.table, data.id)) return;
    const current = data.table==='works'?work.work:work[data.table]?.find((r) => r.id === data.id);
    if (current && row) Object.assign(current, row);
    else if (row && Array.isArray(work[data.table])) work[data.table].push(row);
    else if (current && data.table === 'lorelinks' && current.workId === data.workId)
      work.lorelinks = work.lorelinks.filter(link => link.id !== data.id);
  }
  // 跨窗稿件回读和任务取消不受实验功能开关影响。
  if (!useUiStore().experimentalAiEnabled) return;
  if (work.work?.id === data.workId) await ai.refreshKnowledge({ fromSource: true });
  if (!isMain() || !useUiStore().experimentalAiEnabled) return;
  const ids = queue.get(data.workId) || new Set();
  if (data.table === "chapters") ids.add(data.id);
  else if (data.workId === ai.workId) {
    if (data.table === "volumes")
      ai.kb.metas.forEach((m) => ids.add(m.chapterId));
    ai.kb.rows
      .filter((r) => r.refId === data.id)
      .forEach((r) => {
        if (r.chapterId) ids.add(r.chapterId);
      });
  }
  if (ids.size) queue.set(data.workId, ids);
  schedule();
}
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    if (!useUiStore().experimentalAiEnabled) {
      queue.clear();
      return;
    }
    const ai = useAiStore();
    if (!ai.loaded) await ai.loadSettings();
    if (!ai.options.kb.auto || ai.privacy || !ai.ready) {
      queue.clear();
      return;
    }
    if (ai.busy || ai.kb.progress?.status === "running") {
      schedule();
      return;
    }
    const entry = queue.entries().next().value;
    if (!entry) return;
    queue.delete(entry[0]);
    await ai.buildKnowledge({
      workId: entry[0],
      onlyIds: [...entry[1]],
      auto: true,
    });
    if (queue.size) schedule();
  }, 5000);
}
export function installAiRuntime() {
  if (installed) return;
  installed = true;
  installProjectionPipeline(() => useUiStore().experimentalAiEnabled);
  if(isMain()){recoverMemoryQueue().catch(console.error);setInterval(()=>recoverMemoryQueue().catch(console.error),30000);}
  window.addEventListener('memory-queue-ready',e=>{if(isMain())handleAiEvent({kind:'memory-queue-ready',data:e.detail}).catch(console.error)});
  window.addEventListener('memory-queue-cancel',()=>cancelMemoryJobs());
  window.addEventListener("ai-source-changed", (e) => {
    handleAiEvent({ kind: "ai-source-changed", data: e.detail }).catch(
      console.error,
    );
  });
  window.addEventListener("pagehide", () => {
    cancelMemoryJobs();
    if (isMain()) useAiStore().pauseKnowledge();
  });
}
