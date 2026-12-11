# InkOS 与恍然梦小说续写对比调研报告与源码参考手册

> **文档性质**：空想书典（Reverie Fiction）桌面端「恍然梦 Agent」架构演进调研、竞品源码精读手册与五阶段落地对照方案  
> **更新日期**：2026-12-03  
> **适用边界**：遵循仓库 [AGENTS.md](file:///f:/deepseek%20workplace/novel-studio/AGENTS.md) 与 [开发流程](file:///f:/deepseek%20workplace/novel-studio/docs/%E5%BC%80%E5%8F%91%E6%B5%81%E7%A8%8B.md)，本文所有机制分析与改造设计**仅面向桌面端恍然梦 Agent**，不同步至 `dsh-novel-studio` 插件版。

---

## 一、核心结论与版本基线

### 1.1 总体定位对比

InkOS（`@actalk/inkos`）与空想书典内置的「恍然梦（浅眠 / 入梦）」代表了长篇小说 AI 协同领域的两条典型工程路线：

1. **控制哲学差异：「受控连续流水线」 vs 「作者现场共写闭环」**
   - **InkOS** 本质上是一个 **Agent-First 的多入口生产编排系统（Harness）**。通过显式指令（CLI/TUI）或确认闸门（Studio）授权后，系统按「规划 Intent → 分层编译 Context → 起草 Writer → 定性审稿 ContinuityAuditor → 事实结算 Settler → 原子文件集落盘」顺序自动推进并保存正文章节与状态快照，审稿问题作为可追溯的 `observation` 附着在章节记录上，修订则以独立授权 Action 触发。这使其在**连续多章批产、旧稿导入续跑、跨断点状态恢复**上极为强悍。
   - **恍然梦** 本质上是嵌入在 **Electron + TipTap 富文本工作台 + 自由大纲画布 + 设定幕布树** 中的 **写作现场共写协作者**。作者处于绝对主导权中心：浅眠阶段一在作者点击「生成」后先在后台强制走完「双轨文风学习 → 三层约束装配 → 写—审—修闭环（硬冲突上限 1 轮局部自动修复）」，**所有结果仅以候选态交付**，经作者审阅与 ProseMirror 选区/双链/批注边界核验后再无损写回正式正文；此外还有独立的「整章工作流（[creative-workflow.js](file:///f:/deepseek%20workplace/novel-studio/src/stores/creative-workflow.js#L112)）」与「入梦（[story.js](file:///f:/deepseek%20workplace/novel-studio/src/stores/story.js#L75)）」负责整章编排与交互创作。

2. **恍然梦最应吸收与反哺的三项 InkOS 核心机制**
   - **白盒章级输入编译与轨迹持久化（`Intent + Context + Trace`）**：明确区分 `protected` 与 `compressible` 材料边界，持久化每轮「作者选定 / 检索候选 / 实际入模 / 压缩丢弃」清单，彻底消除“不知道 AI 到底看了什么、为什么没生效”的黑盒感。
   - **审稿降级解耦与状态断点（`Observation` 独立于成稿 + `pendingStateProjection`）**：草稿生成后不因下游审稿/状态提取暂时失败而丢弃文本；一旦出现未结算章或上游旧章被修改，显式阻断或警告后续依赖章节，并支持从已有正文重放恢复。
   - **可重放状态账本与旧稿顺次冷启动（`Time-scoped Facts + Hook Arbiter + Import Replay`）**：为阶段四注入「按章节区间生效/失效的事实账本、防重名伏笔仲裁器、单文件/多章分章导入 + 按章顺序状态回放向导」。

### 1.2 核对版本与证据口径

| 对比对象 | 核对版本 / 基线 | 源码来源与范围 |
|---|---|---|
| **InkOS 开发版（主线）** | `master` 提交 [`21bc2d2a9cde9cdbb31a40b970cd96229d35cf71`](https://github.com/Narcooo/inkos/commit/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71)（2026-11-30，`v2.0.0`） | 全仓完整检出并逐文件精读长篇核心链路（`packages/core`、`packages/cli`、`packages/studio`）。 |
| **InkOS 正式发布版（对照）** | `v1.8.0` 标签（commit `52075bb97422a07315a27094c666dd87e60506b7`） | 用于核对从 `1.x` 到 `2.0.0` 的架构转型（自动打分审修循环与本地统计文风指纹的废弃原因）。 |
| **恍然梦桌面端（本地底座）** | `novel-studio` `v1.2.11`，分支 `codex/shallow-dream-phase-one`（HEAD `61fac7e` + 工作区阶段一源码） | 包含已落地的浅眠阶段一正文创作闭环代码、新版幻流抽屉 UI（`ShallowDreamPanel.vue`），以及阶段二～五规划文档。 |

### 1.3 InkOS `v1.8.0` → `v2.0.0` 关键架构演进与取舍（避坑前车之鉴）

调研 InkOS 时最大的认知陷阱是把 `v1.8.0` 的机制误当成 `2.0.0` 的默认实现。对比两个版本源码 diff 可以清晰看到 InkOS 在工程踩坑后的关键转向：

| 机制维度 | `v1.8.0`（`52075bb`）旧实现 | `v2.0.0`（`21bc2d2`）现行架构 | 演进动因与对恍然梦的启示 |
|---|---|---|---|
| **入口与权限架构** | 多套并行逻辑（CLI 命令直接拼调 Pipeline 与独立 Agent） | 收敛为统一 **Pi-Agent Harness**：`WorkProfile` 规定能力边界、`Capability` 定义动作与风险等级、宿主统一负责授权、队列、锁和落盘。 | 恍然梦目前存在「浅眠快速写入 / 整章工作流 / 入梦故事稿」多入口，亟需统一事件、取消信号与运行状态信封。 |
| **审稿与修订闭环** | [`chapter-review-cycle.ts`](https://github.com/Narcooo/inkos/blob/52075bb97422a07315a27094c666dd87e60506b7/packages/core/src/pipeline/chapter-review-cycle.ts) 自动跑分（`PASS_SCORE_THRESHOLD = 85`、`NET_IMPROVEMENT_EPSILON = 3`），低于阈值自动触发修订循环。 | **取消自动打分循环**，改为 [`ContinuityAuditor`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agents/continuity.ts#L25) 产出可追溯行号的定性 `Observation`；修订改为显式调用带权限范围校验的 [`ReviserAgent`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agents/reviser.ts#L39)。 | **打分黑盒不可靠，且主观润色重写容易把有灵气的正文改死板**。恍然梦阶段一采取了更折中的合理路线：**硬冲突 1 轮有界局部修 + 主观建议只留 `soft` 永不触发自动重写**。 |
| **文风分析策略** | [`style-analyzer.ts`](https://github.com/Narcooo/inkos/blob/52075bb97422a07315a27094c666dd87e60506b7/packages/core/src/agents/style-analyzer.ts#L30) 纯本地正则统计（句长方差、词汇丰富度 TTR、比喻/排比等固定修辞频次）。 | 移除旧 `style-analyzer.ts`，改为 [`style-guide.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agents/style-guide.ts#L7) 搭配 `inkos-long-story-analysis` + `inkos-imitation-writing` Skill，生成**带原文观察依据的可执行操作指南（`style_guide.md`）**。 | 纯数值指纹对大模型的指导效力弱，而恍然梦现行「本地量化统计（含人称/对白密度）+ LLM 语义画像 + 原文动态场景 Few-Shot」双轨方案正好兼具可编辑性与语感锚定。 |
| **状态一致性与容错** | 状态校验失败易直接阻断整章保存 | 即使状态提取/校验失败，仍允许先保留有价值的正文并打标 `pendingStateProjection`，同时用 `firstPendingChapterProjection` 拦截盲目写下一章，通过重放修复。 | 非常值得恍然梦阶段四与 `memory-queue.js` 直接吸收：**正文资产第一，状态追平单独可重放**。 |

### 1.4 非长篇续写生态模块横向概览

> 按调研边界，本节仅对长篇续写核心之外的延伸形态作架构级速览，不作逐行源码拆解。

InkOS `2.0.0` 在 `packages/core` 下通过统一的 `WorkProfile` + 领域 `SKILL.md` + `CreativeHarnessRuntime` 支撑了多条非长篇产品线：
- **商业短篇与红果竖屏短剧（`short-fiction` / `short-drama`）**：共享工作区生命周期与 `action` 确认机制，复用字数遥测与审稿 `Observation` 结构，按 `shorts/<故事名>/final/` 输出销售卖点包与分集剧本，提示词完全隔离于独立的 `skills/inkos-short-writing` 与 `skills/inkos-script-writing`。
- **互动影游与开放世界（`interactive-film` / `play`）**：`interactive-film` 维护有向分支剧情图、条件评估器与 HTML/Ink 导出；`play` 则实现了一套基于自然语言世界契约（如侦探证据、物品耐久）的回合状态机与 HUD/自动配图生成循环，其回合状态驱动思路对恍然梦「入梦」独立场景具间接参考性。
- **同人番外（`fanfic` / `spinoff`）**：通过 `importCanon` 把母本正典静态投影为只读 `parent_canon.md` 并固定溯源谱系 `WorkLineage`，配合 `canon / au / ooc / cp` 四模式限制二创发散边界。
- **长文翻译、守护进程与通知（`translation` / `daemon` / `notify`）**：长文双语翻译复用分块编译与独立审校协议；`inkos up` 守护进程在后台连载并向飞书、企业微信、Telegram 或 HMAC 签名 Webhook 推送章节进度与异常观察。

---

## 二、InkOS 长篇小说续写源码精讲与模块手册

以下按长篇小说单章/多章续写与局部修订的实际运行时调用链，分七个核心子系统进行源码级剖析（所有路径与行号均锁定到 InkOS [`21bc2d2`](https://github.com/Narcooo/inkos/tree/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71)）。

```mermaid
flowchart TB
    subgraph Entry["1. 控制面与 Harness 底座"]
        CLI["CLI / Studio / TUI\nwrite.ts · server.ts"] --> RT["CreativeHarnessRuntime\nharness/runtime.ts"]
        RT -->|"风险与权限判定"| REG["CapabilityRegistry\nproduction-capabilities.ts"]
        RT -->|"SQLite 事件日志 / PID 恢复"| EP["CreativeEpisodeStore\nepisode-store.ts"]
        RT -->|"书级互斥锁 + 心跳"| LOCK["StateManager.acquireBookLock\nstate/manager.ts"]
        RT -.->|"回合终态验收"| DONE["TurnArtifactDeliveries\nturn-completion.ts"]
    end

    subgraph Prepare["2. 意图与上下文编译链"]
        REG -->|"write_chapters"| RUN["PipelineRunner\npipeline/runner.ts"]
        RUN -->|"先检查未结算断点"| GAP["firstPendingChapterProjection\nchapter-state-recovery"]
        GAP --> PLAN["PlannerAgent\nagents/planner.ts"]
        PLAN --> COMP["ComposerAgent\nagents/composer.ts"]
        COMP -->|"检索记忆 & 快照重建"| RET["LocalSearchIndex (FTS5/BM25)\nmemory-retrieval.ts"]
        COMP -->|"保护/可压缩预算编译"| CC["compileContext + Trace\ncontext-compiler.ts"]
    end

    subgraph Produce["3. 写作、审稿、结算与原子落盘"]
        CC --> WRI["WriterAgent.writeChapter\nagents/writer.ts"]
        WRI -->|"候选断点头保存"| CAND["chapterRevisionCandidate\nchapter-revision-candidate.ts"]
        WRI -->|"超字数边界调用修订"| REV["ReviserAgent + SourceLocator\nreviser.ts · source-locator.ts"]
        WRI --> AUD["ContinuityAuditor\nagents/continuity.ts"]
        AUD -->|"降级容错 review-unavailable"| SETT["WriterAgent.settleChapterState\n& StateValidatorAgent"]
        SETT -->|"Hook 仲裁 + 状态归约"| RED["hook-arbiter.ts\nstate-reducer.ts"]
        RED --> AFS["commitAtomicFileSet + syncWorkSourceArtifacts\natomic-file-set.ts · source-sync.ts"]
    end
```

### 2.1 控制面与 Harness 底座（Runtime / Episode / Locks / AtomicFileSet）

| 模块路径 | 核心符号与行号 | 职责与核心机制 |
|---|---|---|
| [`harness/runtime.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/harness/runtime.ts#L44) | `CreativeHarnessRuntime`、`isActionAuthorized`（L224） | **统一执行中枢**。`startEpisode` 先清扫崩溃残留的运行中 Episode；`executeAction` 强制校对 Profile 白名单与动作风险（`read` / `recoverable-write` / `destructive-write`），由 `isActionAuthorized` 决定是否抛出 `ActionConfirmationRequiredError` 挂起等待前端确认卡；所有写操作经 `runInWorkMutationQueue` 内存排队后再夺取进程级与文件级双锁。 |
| [`harness/capability-registry.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/harness/capability-registry.ts#L56) | `CapabilityRegistry`、`defineCapabilityAction`（L38） | **强类型能力注册表**。每个 Action 使用 `@sinclair/typebox` 校验入参（`Value.Decode`），出参使用 `ActionResultSchema.parse` 兜底（返回 `status`、`summary`、`artifacts`、`observations`、`operationReceipts`），保证上层 UI 与外部 Agent 拿到的回执结构 100% 确定。 |
| [`harness/production-capabilities.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/harness/production-capabilities.ts#L153) | `CONFIRMED_CAPABILITY_BINDINGS`、`createProductionCapabilityRegistry`（L191） | **意图与授权空间同源约束**。`CONFIRMED_CAPABILITY_BINDINGS` 把 17 类高影响操作（如 `write_next`、`fanfic_init`、`continuation_import`）固定映射到具体能力与风险策略；`createProposeActionTool` 暴露给模型的可确认动作列表直接从同一份策略推导，避免模型提议无权限执行的动作。 |
| [`harness/episode-store.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/harness/episode-store.ts#L21) | `CreativeEpisodeStore`、`recoverInterruptedEpisodes`（L286）、`lastOperationRecovery`（L252） | **SQLite WAL 事件账本**。表 `creative_episodes` 记录 `owner_pid`；服务重启时通过 `process.kill(pid, 0)` 检测非 `ESRCH` 判定原进程是否已死，自动将孤儿 `running` 回合置为 `episode-failed` 并记录 `studio-process-restarted`。此外支持通过 JSON SQLite 查询最近一次 `action-failed` 的 `recovery.bounds` 与 `resumeOperationId`，避免跨重启失忆。 |
| [`agent/turn-completion.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agent/turn-completion.ts#L30) | `TurnArtifactDeliveries`、`createTurnCompletionTool`（L207） | **宿主硬核终态守卫**。模型在回复结束前必须调用 `finish_turn` 工具；宿主在工具内校验 `TurnArtifactDeliveries`：1) 请求的审稿/导出是否均已针对**当前最新 `revisionId`** 完成（否则抛 `TURN_REQUIRED_OPERATIONS_INCOMPLETE` 或 `TURN_DELIVERY_STALE`）；2) 若正文有字数硬约束，检查是否全部达标（否则 `TURN_DELIVERY_CHECKS_FAILED`）；3) 若存在未解决的越界改动问题（`scopeIssues`），阻断宣称交付（`TURN_REVISION_SCOPE_UNRESOLVED`）。 |
| [`state/manager.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/state/manager.ts#L129) | `StateManager.acquireBookLock` | **心跳与陈旧锁清理**。`.write.lock` 锁文件每 `30_000ms` 刷新心跳、租约 `180_000ms`；同进程内用 `processBookLocks` `Map` 同步占坑再创建文件，消除同一 Node 进程内两个并发请求在 `await` 间隙误判对方为陈旧锁的竞态。 |
| [`utils/atomic-file-set.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/utils/atomic-file-set.ts#L141) | `commitAtomicFileSet`、`recoverAtomicFileSets`（L96） | **多文件目录级两阶段提交**。1) 在临时事务目录 `.inkos-file-txn-*` 的 `staged/` 下写齐所有新文件；2) 用 `fsync` 落盘 `journal.json (phase: "prepared", pid)`；3) 将现存目标文件移入 `backup/`，再从 `staged/` 移入目标位置；4) 失败或重启发现 dead pid 且仍处于 `prepared` 时从 `backup/` 自动全量回滚。 |
| [`harness/source-sync.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/harness/source-sync.ts#L69) | `syncWorkSourceArtifacts` | **工作产物版本登记与候选隔离**。在 `work.json` 中为每个文件维护 `ArtifactManifest` 与 SHA-256 `revisionId`、`parentRevisionId` 和 `status: "current" \| "candidate"` 快照路径，做到读路径只认已采纳版本，候选态不污染下游读者。 |

### 2.2 规划、分层编译与混合记忆检索（Planner / Composer / ContextCompiler / LocalSearch）

InkOS 在「长篇上下文组装」上投入了最多的治理代码，解决的核心问题是：**既要给模型足够的前情与约束，又要防止随着章节突破百章而上下文爆炸、Token 失控或静默丢设定**。

1. **章前规划器：[`agents/planner.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agents/planner.ts#L41)（`PlannerAgent.planChapter`）**
   - 从 `story/` 读取作者长期控制文件 `author_intent.md`、近期聚焦 `current_focus.md`、建书简报 `brief.md`（通过 [`planning-materials.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/utils/planning-materials.ts#L53)），拼接当前指令与上一章末尾原文。
   - 调用 `ComposerAgent.selectTaskContext` 先获取规划所需的任务上下文包，随后调用 `submit_chapter_memo` Typed Tool 生成包含 `goal`（一句话目标）、`body`（详细章内节奏与避坑备忘）、`threadRefs`（本章要推进或避开的真实 `hookId` 列表）的 `ChapterMemo`，写入 `story/runtime/chapter-XXXX.intent.md`。

2. **智能编排器：[`agents/composer.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agents/composer.ts#L308)（`ComposerAgent`）**
   - **半窗零开销直通优化（`completeContextWithinBudget`，L370）**：当 `contextWindowTokens` 足够大，把全部相关候选装入后的总 Token 不超过 `(contextWindowTokens - reservedOutputTokens) / 2` 时，**直接跳过所有中间选材模型调用（`modelCalls: 0`）**，全量保留并在 `trace.retrieval.selectionMode` 记为 `"complete"`。
   - **编号索引白名单防篡改（`submitSelectedSources`，L470）**：当需要语义筛选角色卡（`story/roles/主要角色|次要角色/*.md`）、现状事实（`current_state.json`）、卷纲章节段落或记忆候选时，InkOS **不让模型直接输出文件名或字符串 ID**，而是由宿主构造 `[{ number: 1, sourceId }]` 索引表，令模型仅返回整数数组 `selectedIndices`（`uniqueItems: true, minimum: 1, maximum: allowedIds.length`），杜绝幻觉编造来源 ID。
   - **伏笔溯源拼接（`buildReferencedHookEntries`，L842）**：对 `ChapterMemo.threadRefs` 引用的每条伏笔，自动到 `chapter_summaries` 中反查「种下该伏笔的原章摘要」与「最近一次推进章摘要」，合成为带可追溯来源的 `protected` 条目。

3. **二元分层上下文编译器与 Trace：[`harness/context-compiler.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/harness/context-compiler.ts#L99) & [`models/input-governance.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/models/input-governance.ts#L35)**
   - **硬不可裁边界（`protected` vs `compressible`）**：
     - `protected` 固定包含：`runtime/chapter_memo`、`story/current_focus.md`、`story/author_intent.md`、`story/style_guide.md`、`runtime/current_state#*`、`story/outline/*`、`parent_canon.md` / `fanfic_canon.md`、`story/roles/*`、`runtime/referenced_hook#*`、`runtime/previous_chapter#*`。一旦仅 `protected` 项就超出模型输入预算，直接抛出 `ProtectedContextOverflowError`，**绝不静默截断作者意图、核心规则或当前状态**。
     - `compressible` 包含检索出来的历史章摘要（`chapter_summaries.md#*`）、非显式引用的未结伏笔（`pending_hooks.md#*`）和早期卷摘要（`volume_summaries.md#*`）。仅当总预算超标时，交由 [`SemanticContextCompilerAgent`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agents/semantic-context-compiler.ts#L14) 分块压缩至 `compileBudget` 内，并且强制验证回传的来源引用 ID 全部来自原 `compressibleFragments`（若仍超预算或返回未知 ID 则明确报错）。
   - **可审计运行时产物（`ChapterTraceSchema`）**：每章落盘 `chapter-XXXX.context.json` 与 `chapter-XXXX.trace.json`，精确保存 `plannerInputs`、`selectedSources`、`contextTiers`（protected/compressible 列表）、`tokenBudget`、`compression`（被压缩清单及前后预算）和 `retrieval`（BM25 候选分数与语义二次筛选 ID）。

4. **本地混合记忆检索引擎：[`retrieval/local-search.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/retrieval/local-search.ts#L32) & [`utils/memory-retrieval.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/utils/memory-retrieval.ts#L59)**
   - **纯标准库 SQLite FTS5 + 中文友好分词**：使用 Node 内置 `node:sqlite` (`DatabaseSync`) 建表 `retrieval_documents` 与虚表 `retrieval_documents_fts`，采用 `bm25(retrieval_documents_fts, 5.0, 1.0)` 给标题 5 倍权重。针对中文环境，`tokenizeSearchText`（L226）先用 `Intl.Segmenter(undefined, { granularity: "word" })` 分词，再对相邻单字汉字额外生成 **连续汉字二元组（Han bigrams）** 并保留连字符/下划线复合词，避免中文短词被切碎导致 BM25 漏召回。
   - **增量作用域替换（`replaceScope`）**：按 `content_hash` 比对，仅对内容变化的文档执行 upsert/delete，索引始终可从权威 JSON/MD 原件重建。
   - **两阶段召回与防剧透快照隔离（`retrieveMemorySelection`）**：先从 `LocalSearchIndex` 最多取 200 条 BM25 命中，再把未命中的剩余候选项以极低分 `-1_000_000` 排到末尾一并交给 `MemorySemanticSelector`（大模型按语境分批语义挑出最终 ID，能理解别名、因果修正而不只靠字面关键词）。**更精妙的是**：当传入 `checkpointChapter` 回溯历史章节时，它不读实时 `story/memory.db`，而是从 `story/snapshots/<N>/` 在内存中开一个临时 `:memory:` 库重建索引，从根本上杜绝未来章节信息泄漏到旧章复审。

### 2.3 生产流水线、写手起草与状态结算机（PipelineRunner / Writer / Settler / StateReducer）

1. **长篇编排主循环：[`pipeline/runner.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/pipeline/runner.ts#L1255)**
   - `writeChapters` 先校验 `startChapterNumber === nextChapterNumber`（防跳章或覆写已有章节），在单本书写锁下逐章串行执行 `_writeNextChapterLocked`；每完成一章就立即调用 `syncWorkSourceArtifacts` 登记产物，即使后续第 4 章失败，前 3 章的正文、状态、索引与 Work revision 均已安全生效，并把精确的续跑参数（`startChapterNumber: next, chapterCount: remaining`）附在错误的 `recovery` 对象上返回。
   - `_executeNextChapterLocked`（L1382）严格按如下顺序推进：
     1. 检查 `firstPendingChapterProjection`：若前面任意一章标记了未完成状态投影，拒绝继续盲写新章，报错 `STATE_PROJECTION_GAP` 并给出恢复 Action；
     2. 准备上下文与 `lengthSpec`（区分中文按 `zh_chars` 非空白字符、英文按 `en_words`）；
     3. 初始化候选断点器 `chapterRevisionCandidate`（见 2.4）；
     4. 调用 `WriterAgent.writeChapter` 起草并实时回调 `onCandidate` 落盘；若触发审稿则调用 `reviewChapterDraft`；
     5. 调用 `validateChapterTruthPersistence`（`StateValidatorAgent` 校验状态增量与正文及规则的一致性，不通过时触发 `reconcileChapterStateAfterReview` 重算 1 次状态结算）；
     6. 若结算仍未收敛，降级把章节标注 `pendingStateProjection: { status: "degraded", ... }` 仍原子保存正文与章索引，并在 `draftCandidate.complete()` 清理临时候选。

2. **写手与状态结算分离：[`agents/writer.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agents/writer.ts#L104)**
   - **Phase 1（起草）**：使用 [`writer-prompts.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agents/writer-prompts.ts#L7) 固化权威优先级（用户指令与 `chapter memo` > 既成事实、显式禁忌、真实 `hookId` > 卷纲兜底），提交 `submit_chapter_draft`。若作者设了硬字数区间（`minChapterLength` / `maxChapterLength`）且初稿越界，Writer 不自己重写，而是复用 `ReviserAgent.reviseChapter` 做受控篇幅微调，并在回调中拦截损坏字符 `\uFFFD`（`CHAPTER_REPAIR_TEXT_DAMAGED`）。
   - **Phase 2（Settler 独立结算）**：带着上一章确定的状态快照基线（`baselineSnapshot`），调用支持 `supportingTools` 的多轮结构化工具提交 `submit_runtime_state_delta`（只提交**有正文直接证据**的增量变化，章节号强行由宿主填入）。

3. **不可变状态机、时态区间与伏笔仲裁器**
   - **状态模型（[`models/runtime-state.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/models/runtime-state.ts#L5)）**：
     - `CurrentStateFact` 为带生命期三元组：`{ subject, predicate, object, validFromChapter, validUntilChapter, sourceChapter }`；变更以 `{ upsert, expire }` 显式表达。
     - `HookRecord` 严格锁定五种枚举状态：`open | progressing | deferred | resolved | superseded`，并记录 `startChapter`、`lastAdvancedChapter`、`expectedPayoff`、`dependsOn` 与 `paysOffInArc`。
     - `ChapterSummaryRow` 结构化保存 `characters` / `events` / `stateChanges` / `hookActivity` / `mood` / `chapterType`。
   - **伏笔防漂移仲裁（[`utils/hook-arbiter.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/utils/hook-arbiter.ts#L17)）**：模型若试图在 `hookOps.upsert` 中自己编造不存在的 `hookId`，代码直接抛出异常要求其走 `newHookCandidates` 通道；新伏笔必须有非空 `type` 与 `expectedPayoff`，再由宿主按递增序号生成规范 ID（`hook`、`hook-2`…）；若是导入回放等不允许私开新坑的场景可置 `allowNewHooks = false`。
   - **纯函数归约与约束校验（[`state/state-reducer.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/state/state-reducer.ts#L23) & [`state/state-validator.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/state/state-validator.ts#L14)）**：
     - 校验 `delta.chapter` 必须紧接 `lastAppliedChapter + 1`（除非 `allowReapply` 重算当前章）；
     - 推迟（`defer`）伏笔绝不伪造推进 `lastAdvancedChapter`；已解决（`resolved`）伏笔不能被撤销为 `superseded`，撤销未结伏笔必须给出理由；
     - 同 `(subject, predicate)` 写入新值时自动把旧 `object` 的 `validUntilChapter` 闭合为 `delta.chapter - 1`；
     - 最终由 [`runtime-state-store.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/state/runtime-state-store.ts#L28) 同时生成 `story/state/*.json`、`story/*.md` 和 `story/snapshots/<chapter>/` 七件套一起由 `commitAtomicFileSet` 原子提交。

### 2.4 审稿观察、授权行域修订与状态恢复（ContinuityAuditor / Reviser / SourceLocator / Recovery）

1. **证据行审稿与降级（[`agents/continuity.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agents/continuity.ts#L25)、[`models/observation.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/models/observation.ts#L29)、[`pipeline/chapter-review.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/pipeline/chapter-review.ts#L24)）**
   - 宿主把上下文和目标章文本通过 `numberReviewSource` 逐行编号后喂给模型。模型必须提交 `sourceRefs`（引用具体 `sourceId` + 原文摘录或精确 `startLine/endLine`）。`validateObservationSources` 验证该片段必须**原文出现在对应 `sourceId` 中**，不匹配则把所有候选匹配来源提示给模型让其自纠，严防伪造引文。
   - 对已有修订历史的工作章，`ContinuityAuditor` 自动加载修订前基准版本（`episode_start` 或 `parent_revision`）并计算 `changedSourceRegion`，明确区分 `quality`（内容质量）、`scope`（是否未经授权改了保护区，要求同时引用改前与改后两份文本）与 `execution`（执行层面问题）。
   - 如果审稿模型超时/不可用，`reviewChapterDraft` 捕获异常并返回 `{ unavailable: true, observations: [{ code: "review-unavailable", ... }] }`，**正文照常落盘不丢稿**。

2. **两阶段授权行域锁定（[`agents/source-locator.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agents/source-locator.ts#L33)、[`agents/author-edit-scope.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agents/author-edit-scope.ts#L36)）**
   - 面对「把第 3 章某处人名和倒数第二段台词改一下」这类自然语言局部改稿指令，InkOS **先隔离开改写内容，单独让 `SourceLocatorAgent` 只看作者原始要求（`authorRequest`）和带稳定地址编码（`p1` / `p1.l1`）的原文做边界定位**（不让下游协调者的改写压力污染边界判定）。
   - 支持三种权限等级：`none`（拒绝修改）、`document`（全文放开）、`paragraphs` / `reference`（仅允许修改精确命中的段落、行或行内子串，周围一律物理只读）。
   - 当对已有审稿计划复核时，还支持 `selectReviewedLines` 逐行做出 `edit / retain / denied` 判决，并把词法片段编码进不可变权限契约；`ReviserAgent` 在 `spot-fix` 模式下仅可对允许区做替换，且任何越界或损坏在落盘前即被拦截。

3. **候选断点缓存与跨章重放（[`chapter-revision-candidate.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/pipeline/chapter-revision-candidate.ts#L20)、[`chapter-projection-replay.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/pipeline/chapter-projection-replay.ts#L53)）**
   - **`chapterRevisionCandidate`**：在 `.inkos/chapter-revision-candidates/<bookId>/<ch>.json` 以输入指纹 `identity` 持久化写入过程中产生的候选正文，按与字数硬边界的距离 `distance` 择优保留；若生成通过了字数与权限核查但后续状态结算崩溃，`prepareSettlement` 会把已校验结果记为 `settlementInput`。下次重试检测到同一个 `authorityHash`，直接跳过重新写稿直接重跑结算（*Never regenerate prose just to retry state projection*）。
   - **旧章改写标记下游过期 & 连续重放**：在 [`runner.ts` (`reviseDraft` L1185)](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/pipeline/runner.ts#L1185) 中，若修改的不是最新章（`!isLatestChapter`），系统**不回滚当前全书实时状态**，而是将本意改写章标记 `STATE_PROJECTION_SOURCE_CHANGED`，并给之后每一章的 `observations` 自动插入 `code: "upstream-revision"` 提醒；当作者调用 `resyncChapterStateAndAudit` 时，`replayChapterProjections` 取改写章的前一章快照作为 `baseline`，按章顺次调用 `settleChapterState + validate` 重算整条状态链直到最新章，且会比对 `projectionFingerprint` 避免重复无意义重放。

### 2.5 旧稿续写导入与断点重放（Splitter / ImportContext / Sequential Replay）

- **智能分章（[`utils/chapter-splitter.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/utils/chapter-splitter.ts#L9)）**：内置支持简体/繁体大小写数字「第零一二…万章/回」、英文阿拉伯与罗马数字 `Chapter IV` 以及用户自定义正则 `splitPattern`；若连续出现同一章号的别名标题且中间无正文，自动合并防空章；[`chapter-import-source.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agent/chapter-import-source.ts#L89) 使用自然数字排序（`03_` 排在 `10_` 前），如果源是库内已有 Work 产物还会钉死每个文件的 `sourceRevisionId` 写入 `WorkLineage`。
- **超长旧稿语义压缩建库（[`agents/import-context.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agents/import-context.ts#L24)）**：若导入几十万字全文超出模型输入预算，自动按预算切片分块提炼并保留完整章节目录后再喂给 `ArchitectAgent.generateFoundationFromImport` 生成初始设定与骨架（若中途失败再次从 `startFrom === 1` 重试会自动复用已有 foundation）。
- **逐章逆向状态重放（[`pipeline/runner.ts#importChapters`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/pipeline/runner.ts#L1700)）**：重置 `chapter 0` 状态快照后，从 `resumeFrom` 逐章调用 `settleChapterState` 分析每章事实与伏笔，同时原封不动落盘原作者传入的 `ch.content`，在索引中记 `provenance: "imported"` 且用源章实际字数作 `lengthSpec`——**绝对不用新章节设定反向删改导入的原著文本**。

### 2.6 文风体系与 Skill 解耦（`style-guide.ts` + `SKILL.md`）

- 2.0 版把文风提取收敛进 [`agents/style-guide.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agents/style-guide.ts#L7)（`compileStyleGuide`）：强制加载内置的 `inkos-long-story-analysis` 与 [`inkos-imitation-writing`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/skills/inkos-imitation-writing/SKILL.md) 两个 Skill，把参考文本提炼为带观测依据的「可迁移工艺操作指南（`story/style_guide.md`）」，明确规定参考作品只供应语感距离/节奏/对话密度/感官取舍等技巧，绝不复用人名、特殊措辞或桥段。
- 去 AI 味同理交由 [`inkos-story-deslop`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/skills/inkos-story-deslop/SKILL.md) Skill 负责语义诊断，只在 `revise --mode anti-detect` 时按作者意图调用，强调区别「坏 AI 腔」与「作者刻意复沓节奏」。

### 2.7 剧情多线推演（`forecast` 模块）

- 对应 [`forecast/runner.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/forecast/runner.ts#L38) 与 [`forecast/context-builder.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/forecast/context-builder.ts#L100)：在当前正史状态不改动的前提下，根据分叉点描述 `divergence` 生成 2–5 条、跨度 N 章的多线方案（含节拍、核心选择、预计状态变更、风险），并将当前书级输入计算为 `contextFingerprint` 一同保存至 `story/runtime/narrative-forecasts/<forecastId>/`。
- 读取与选用前均执行 `isForecastStale` 比对指纹：一旦正史推进或设定修改，旧推演立刻标 `stale` 提醒重演；作者点击选用某一分支（`selectNarrativeBranch`），也仅生成非侵入式的 `selected-branch-plan.md` 供规划阶段参考，彻底隔绝「推演脑洞」对「已证实正史」的反向污染。

---

## 三、InkOS 与恍然梦逐维度优缺点深度对照

### 3.1 写作流程哲学对比

```mermaid
flowchart LR
    subgraph INK["InkOS 长篇续写流（授权即批产，状态驱动）"]
        I1["写手指令 / 批量范围"] --> I2["Planner Intent\n+ Composer 编译 (Trace)"]
        I2 --> I3["Writer 起草\n+ 字数越界局部修"]
        I3 --> I4["Continuity 审稿观察\n(失败可降级保留正文)"]
        I4 --> I5["Settler 增量结算\n+ Validator 校验/断点"]
        I5 --> I6["原子落盘正文+快照\n作者事后审查或显式 revise"]
    end

    subgraph SHAL["恍然梦浅眠流（现场共写，先修后交，作者定稿）"]
        S1["光标锚点 / 选区冻结\n+ 手工锁/排设定与人物"] --> S2["双轨文风 (aistyle+范段)\n+ 三层权重与知情隔离"]
        S2 --> S3["Drafting 按前缀缓存起草"]
        S3 --> S4["隔离 Review 预检+核查\n(5类硬冲突 vs 软建议)"]
        S4 -->|">=1硬冲突 (上限1轮)"| S5["Revision 局部最小修正\n+ 轻量终验"]
        S4 -->|"0硬冲突"| S6["候选卡与逐字 Diff 交付\n(未进入正式正文/知识库)"]
        S5 --> S6
        S6 -->|"作者点击采纳"| S7["ProsePatch 无损写回 TipTap\n+ 记忆队列异步抽取"]
    end
```

### 3.2 十二大关键工程维度对比

| 维度 | InkOS 开发版（`21bc2d2`） | 恍然梦桌面端（阶段一 `61fac7e` + 五阶段规划） | 双方真实优缺点评价 |
|---|---|---|---|
| **1. 入口与运行架构** | CLI、TUI、Web Studio 与外部 Agent 共享同一套 Pi-Agent Harness、能力策略表与 SQLite `CreativeEpisodeStore`。 | Electron 多窗口工坊：右侧幻流浮岛抽屉（`ShallowDreamPanel`）、行内浮条（`InlineAiBar`）、独立整章流（`creative-workflow.js`）、入梦故事稿（`story.js`）并存。 | **InkOS 胜在跨端一致性与脚本自动化**；**恍然梦更贴近原生富文本写作桌面现场**，但多入口之间尚缺统一动作信封与回合事件总线。 |
| **2. 写作颗粒度与改稿精度** | 以整章/多章为主生产单位；局部改写靠 `SourceLocator` 对 Markdown 按 `p.l` 段落行编址后再用行域 `spot-fix`。 | 光标插入、章末续写、自由选区改写、整章/多章工作流并行；改稿通过 [`prose-patch.js`](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/prose-patch.js#L36) 做字符级 Diff 最小补丁。 | **局部实时改稿体验恍然梦明显更优**；长线章节批产吞吐与断点控制则是 InkOS 更成熟。 |
| **3. 富文本保真与写回安全** | 纯 Markdown 文件落盘 + 原子文件集与版本目录快照，无富文本标注概念。 | [`writing-anchor.js`](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/writing-anchor.js#L6) 冻结 TipTap 文档哈希与选区；[`prose-diff.js`](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/prose-diff.js#L2) + `buildProsePatch` 精准保护 `[[双链]]`（`dl`）与批注（`note`/`annotation`）Mark，禁止无意跨区销毁标注。 | **这是恍然梦的核心护城河**，直接移植 InkOS 的纯文本覆写模式反而会倒退破坏富文本生态。 |
| **4. 确认权与产物边界** | 聊天重动作需确认卡，但显式 `write next` 直接落盘正式章节，审稿标观察而不拦截落盘。 | 浅眠所有产出均止步于候选草稿与 Diff；必须通过 `application.js` 三重防呆（版本锁 / 窗口锁 / 原文不变校验）由作者手动采纳进库，支持 `Ctrl+Z` 与审计回退。 | **恍然梦对作者原稿零污染保障最强**；连续铺纲起草时，InkOS 的批量直出与事后批注审改效率更高。 |
| **5. 大纲与分支推演** | 纯文本 `story_frame.md` + `volume_map.md` + `chapter.intent.md`；独立 `forecast` 推演包支持指纹防陈旧与选枝不改正史。 | 原生可视化大纲画布（自由拖放、容器、因果/伏笔/冲突/关联四类语义连线、`outlineNature: plan/written` 区分）。阶段一已读当前纲点与未来禁止提前兑现项；拓扑路由与分支推演在阶段二落地。 | **恍然梦作者可视化构思体验领先一代**；InkOS 的 `ChapterMemo` 持久化契约与带指纹防呆的 `Forecast` 多线比较值得直接引入阶段二。 |
| **6. 设定体系与权重治理** | `book_rules` 硬规则 + 基于目录的设定/参考文件，在运行时按 `protected/compressible` 分层，缺少细粒度条目权重图谱。 | 幕布树 + 五级权重（[`lore-weights.js`](file:///f:/deepseek%20workplace/novel-studio/src/services/lore-weights.js#L10)：`core > key > standard > accent > trivial`）+ 显式 `[[双链]]` + `lorelinks` **两跳关系图谱**，T1 常驻、T2 图激活、T3 预算召回、`trivial` 默认静默。 | **恍然梦的设定组织精度与图谱结构显著强于 InkOS**；InkOS 在「压缩阶段不破坏来源 ID 与预算超标透明告警」上工程更细致。 |
| **7. 人物档案与动态账本** | `roles/*.md` 角色卡 + `current_state.json` 三元组（`validFromChapter / validUntilChapter`）+ `hooks.json` 伏笔独立状态机；缺点是三元组偏向通用事实，未专门建模角色主观知情域。 | 阶段一 [`shallow-constraints.js`](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/shallow-constraints.js#L91) 已构造四维人物卡（声线底线 / 动态状态 / 物品 / **POV 视角已知与仅叙述者已知物理隔离**）+ 带生效章区间过滤的 `relations`。短板在于动态账本仍依赖现有证据卡拼装，阶段四 Dexie `v13` 账本尚未落地。 | **恍然梦的视角知情边界设计比 InkOS 更深入文学真实感**；但 InkOS 的 **时态三元组区间 + 伏笔状态机/防重名仲裁 + 断点阻断** 是阶段四急需补齐的账本硬核能力。 |
| **8. 检索与上下文预算** | SQLite FTS5 + `Intl.Segmenter` 汉字 Bigram + 语义二次编号精选；支持 `checkpointChapter` 历史快照内存检索防剧透。 | 书库读模型 `projectBook` + 章节光标截止线防剧透 + 词法/可选混合向量检索（`kbQuery`）+ 固定前缀与动态后缀分装（利于 Prefix Caching）。 | **恍然梦省去外部推理且利于前缀缓存复用**；InkOS 在**无向量模型时的离线 BM25 可解释候选轨迹**及**多轮 `Trace` 审计落盘**上明显更完善。 |
| **9. 文风学习与去 AI 味** | `2.0.0` 通过 `style-guide.ts` + `SKILL.md` 从参考文本归纳可操作工艺指南；`deslop` Skill 语义修辞清理。 | 阶段一实现 **双轨学习**：[`style-metrics.js`](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/style-metrics.js#L12) 通过段落指纹剔除 AI 段落（防近亲繁殖文风塌缩）+ 乐观锁可编辑 `aistyle` 画像与禁用词 + [`style-exemplars.js`](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/style-exemplars.js#L14) 微场景 Few-Shot 原文范段。 | **恍然梦对作者「自己写出来的文风」保真度更胜一筹**；短板是新书冷启动/跨作品风格迁移不如 InkOS 的参考指南，且微场景分类目前还是简单正则规则。 |
| **10. 审稿、修稿与失败恢复** | 审稿降级容错（审稿挂了正文仍在）、行号引用防幻觉、`candidate` 过审保留避免重复生成、状态未平前阻塞新章并可全链重放。 | 阶段一 [`write-review-repair.js`](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/write-review-repair.js#L99) 本地秒级预检（禁用词/人称/字数）+ 隔离 Review 核查 5 类硬冲突 + 至多 1 轮局部替换；整章工作流绑定 [`review-cycle.js`](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/review-cycle.js#L19) 不可变哈希协议。 | **恍然梦写-审-修拦截力极强**，但阶段一快速写作中 Review 模型一旦格式崩溃或超时会**直接抛错丢掉刚写好的初稿**，且缺少跨旧章修改后的级联提示。 |
| **11. 旧稿冷启动导入** | 单文件多格式章节切分 + 按章顺序逆向回放生成设定、事实与伏笔快照，支持 `resumeFrom` 断点续跑且保留原稿 `provenance: imported`。 | 具备 TXT/MD/DOCX 分章导入基础（`importers.js`）与异步抽取队列（`memory-queue.js`），但缺乏统一的「一键旧稿分析 + 逐章逆向建档与断点恢复」流水线。 | **这是 InkOS 相比恍然梦最显著的完整功能优势**，作者拿几十万字存稿开续写时的体验落差最大。 |
| **12. 外部资料考据** | 具备 `createResearchWebTool` 与雷达扫描 `radar`，能服务灵感与风向。 | 阶段一至四以本地零泄露资料为主；多源脱敏联网考据规划在阶段五（`research-ipc` + 百科/多引擎 + 考据卡）。 | 两边路线侧重不同：InkOS 面向开书风向扫描，恍然梦阶段五聚焦创作现场的「脱敏词抽取与可信出处沉淀」。 |

---

## 四、InkOS 核心代码模式与开发思路精粹（可移植源码参考）

本节从 InkOS `21bc2d2` 源码中提炼出 **7 个高价值工程模式**，对照其在 InkOS 中的真实写法与在 `novel-studio`（ES Module + Dexie + Vue + Pinia）中的等效设计思路。

### 模式 1：编号索引精选 + 保护分级编译（杜绝模型编造 ID 与静默裁设定）

- **InkOS 源码位置**：[`composer.ts` (`submitSelectedSources` L470)](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agents/composer.ts#L470) · [`context-compiler.ts` (`compileContext` L99)](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/harness/context-compiler.ts#L99)
- **源码精髓**：
  1. 给模型传候选列表时不让它复述字符串 ID，而是由宿主映射为整数编号 `1..N`，Schema 限制 `Type.Integer({ minimum: 1, maximum: N })` + `uniqueItems: true`，返回后宿主直接查数组下标还原精确 ID；
  2. 上下文强制二分：`protected` 绝不压缩、超预算即抛出带明晰数字的 `ProtectedContextOverflowError`；只有 `compressible` 才允许调用压缩编译器，且压缩输出必须显式携带其涵盖的 `sourceIds` 并经过宿主集合校验。
- **恍然梦对照与可抄思路**：恍然梦 `shallow-constraints.js` 已做了 `core / related / supplemental` 分层，但超 `inputBudget` 时 [`write-review-repair.js#L136`](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/write-review-repair.js#L136) 目前只是笼统报错「请缩短改写范围」。在阶段二/三可将预算裁剪逻辑与「编号精选 + 溢出归因清单」合并，直接告诉作者「是哪几条核心设定或超长人物卡占满了预算」。

### 模式 2：白盒输入编译轨迹 `Trace`（让“AI 看到了什么”可审计、可比对）

- **InkOS 源码位置**：[`input-governance.ts` (`ChapterTraceSchema` L35)](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/models/input-governance.ts#L35) · [`context-assembly.ts` (`buildGovernedTrace` L11)](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/utils/context-assembly.ts#L11)
- **源码精髓**：每一次写章都在 `runtime/` 独立落盘 `context.json`（实际文本包）与 `trace.json`（摘要轨迹），把「规划输入、实际入选源、保护/可压缩分层、Token 分项统计、BM25 候选分数与筛选结果」结构化存下来。
- **恍然梦迁移思路（阶段一立即补强）**：不必像 InkOS 那样把大文本反复写盘，可以在 `assembleShallowContext` 返回的 `material` 对象上扩充一个纯 ID + Hash 结构的 `trace` 字段并存入 `db.airuns`，记录：`locked/excluded` 列表、两跳命中的 `lorelinks` 边、因预算落选的 `droppedLoreIds`、`prefixHash`（前缀缓存指纹）以及阶段路由使用的实际模型名。点击 `ShallowDreamPanel` 顶部胶囊即可展开审计明细并点击 ID 直跳原条目。

### 模式 3：审美观察降级 + 状态投影断点（正文资产永不陪葬，防盲目续写）

- **InkOS 源码位置**：[`chapter-review.ts` (`reviewChapterDraft` L24)](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/pipeline/chapter-review.ts#L24) · [`runner.ts` (`STATE_PROJECTION_GAP` L1395)](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/pipeline/runner.ts#L1395) · [`chapter-state-recovery.ts` (L53)](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/pipeline/chapter-state-recovery.ts#L53)
- **源码精髓**：
  - 将「写作生成成功」彻底解耦于「审稿成功」和「状态结算成功」：Review 报错就落 `{ unavailable: true, code: "review-unavailable" }`；Settler 对账重算仍未平就把章节标 `pendingStateProjection: { status: "degraded", lastAppliedChapter, code }` 照常保存正文；
  - 写下一章前先调 `firstPendingChapterProjection` 检查，只要发现前文存在未补齐章节（或某旧章改写后下游未重算），硬性拦住盲续并吐出精准恢复命令与参数。
- **恍然梦迁移思路**：
  1. 在 `write-review-repair.js` 中，将 `review()` 调用的 JSON 解析失败或网络超时从「直接终止并丢弃 `draft`」改为**保留 `draft` 交付候选（标为 `reviewStatus: 'unavailable'`）**，并在界面卡片提供「单独重试核查」按钮；
  2. 在 `memory-queue.js` 与阶段四账本之间建立类似 `pendingStateProjection` 的章级水位检查：当某章定稿后后台提取失败或作者改了前文旧章，在阶段一发起续写时给出非阻塞提示或一键先追平前文状态。

### 模式 4：不可变状态归约 + 时态区间 + 宿主 HookId 仲裁

- **InkOS 源码位置**：[`models/runtime-state.ts` (L15)](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/models/runtime-state.ts#L15) · [`state/state-reducer.ts` (L23)](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/state/state-reducer.ts#L23) · [`utils/hook-arbiter.ts` (L17)](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/utils/hook-arbiter.ts#L17)
- **源码精髓**：
  - 所有变化按章归约为不可变快照：新事实写入 `(subject, predicate, newObject)` 时，旧事实不直接 `DELETE`，而是自动打上 `validUntilChapter = delta.chapter - 1` 闭环失效，这样在任意历史章时间旅行查询时都能完美复原当时的世界切片；
  - 伏笔严格区分「推进既有 `hookId`」和「申请创建 `newHookCandidates`」，**由宿主确定性代码生成并分配规范 ID**，阻止大模型靠编造同义词重复开坑或私改历史伏笔编号。

### 模式 5：审稿证据行编号 + 引用原串实证校验

- **InkOS 源码位置**：[`models/observation.ts` (`resolveObservationSources` L29, `validateObservationSources` L56)](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/models/observation.ts#L29) · [`agents/continuity.ts` (L50)](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agents/continuity.ts#L50)
- **源码精髓**：把传入给审稿员的所有上下文及目标正文按行号打包（`1: 正文第一句...`），审稿模型既可以引用行区间 `startLine/endLine`，也可以引用原文字串 `quote`；宿主校验不过（比如只引用了空行、或者引用文字与对应 `sourceId` 不匹配）时，直接抛出含 `nearbyLines` 与 `matchingSourceIds` 的结构化错误反馈给模型进行自修正。
- **恍然梦对照**：恍然梦的 [`review-cycle.js` (`normalizeReview` L42)](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/review-cycle.js#L42) 已有非常严谨的引文字符区间及证据核验；浅眠阶段一的 [`write-review-repair.js`](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/write-review-repair.js#L64) 仅校验 `draft.includes(issue.quote)` 而不检查冲突依据来源 `sourceRefs` 的行号/证据实证，在阶段二/三对齐时可把两者协议打通。

### 模式 6：`SourceLocator` 权限与内容分离（防指令越权扩展改写范围）

- **InkOS 源码位置**：[`agents/source-locator.ts` (L33)](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agents/source-locator.ts#L33) · [`agents/author-edit-scope.ts` (`sourceUnits` L36)](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agents/author-edit-scope.ts#L36)
- **源码精髓**：当作者说「把这章中关于王五受贿的那两句改自然点」但未在编辑器手动拖选范围时，InkOS 把段落与行编址成 `p2.l1`，单独由权限定位器根据原始作者指令锁定精确字节/子串边界，**不让“写得好不好/顺便润色整段”的诱惑扩大写回范围**；如果协调指令试图触碰未授权行，直接报错 `ARTIFACT_EDIT_OPERATION_BOUNDARY`。
- **恍然梦结合点**：对于作者用光标选中整段文字、但指令其实只要求「把这段里的几句对白语气改硬一点」的场景，可先让轻量选区定位器收窄 `buildProsePatch` 的可改区间，进一步减少对周围完好文字及双链/批注的误触风险。

### 模式 7：纯标准库 SQLite FTS5 + `Intl.Segmenter` 中文 Bigram + 候选断点恢复

- **InkOS 源码位置**：[`retrieval/local-search.ts` (`tokenizeSearchText` L226)](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/retrieval/local-search.ts#L226) · [`chapter-revision-candidate.ts` (L20)](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/pipeline/chapter-revision-candidate.ts#L20)
- **源码精髓**：零第三方 C++ 原生分词包，直接利用 Chromium / Electron / Node 内置的国际化分词器 `Intl.Segmenter` + 汉字两两组合 Bigram，在浏览器（纯 JS 倒排 + BM25 评分，或 Electron 主进程 `node:sqlite`）里即可做出远优于简单 `includes` / 朴素 2-gram 的中文专有名词与别名召回；同时 `chapterRevisionCandidate` 按 `distance` 保存中间最优候选的设计，能让长篇批量生成和整章重修在断网/限流重启后实现「零浪费断点续跑」。

---

## 五、恍然梦五阶段移植与架构升级落地方案

按既定技术路线：**保留并巩固恍然梦已落地优势底座（TipTap 无损 Patch、双链批注保护、双轨文风与 AI 段落屏蔽、5 级权重图谱、视角知情隔离）**，基于本地阶段一工作区逐阶段精准移植 InkOS 精华能力。

### 5.1 阶段一底座补强（正文核心闭环：`novel-studio` 现有阶段一代码）

| 补强点 | 对应改造文件 | 具体实施方案（对接 InkOS 机制） |
|---|---|---|
| **1. 白盒 `ContextTrace` 审计** | [novel-context.js](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/novel-context.js#L29)<br>[shallow-writing.js](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/shallow-writing.js#L48)<br>[ShallowDreamPanel.vue](file:///f:/deepseek%20workplace/novel-studio/src/components/skins/latent/ai/ShallowDreamPanel.vue) | 在 `assembleShallowContext` 的返回 `material` 中增加轻量 `trace` 账本：`prefixHash`、`coreIds` / `activatedTwoHop`（记录由哪条 `lorelinks` 边触发）/ `droppedByBudget`（记算 Token 预算淘汰原因）/ `povStatus`。存入 `db.airuns` 后，用户在 `ShallowDreamPanel` 选材胶囊可直接看到「哪条设定被因超预算裁剪」，不用盲猜。 |
| **2. 审稿异常降级与独立重核** | [write-review-repair.js](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/write-review-repair.js#L99) | 对 `review()` 与 `applyRepairs()` 增加分级容错：当 Step 2 核查超时、限流或返回非法 JSON 时，不再抛出致命异常丢弃已写好的 `draft`，而是返回 `{ draft, candidate: draft, reviewStatus: 'unavailable', reviewError, hard: [], soft: [], residual: [] }`；允许作者查看初稿并在候选卡上单独点击「仅重新核查」，彻底避免为重试核查而重复烧钱起草。 |
| **3. 指令驱动收窄局部写回范围** | [writing-anchor.js](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/writing-anchor.js#L22)<br>[prose-patch.js](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/prose-patch.js#L36) | 借鉴 `SourceLocator`：当在整段选区或整章内做局部精准修改（如「只改第 2 句的动作描写」）时，允许模型先提交/由 `buildProsePatch` 校验仅在允许文本片段内做替换；若未选区而纯凭指令触发局部改稿，强制返回精确原文摘录范围后再二次校对双链保护区。 |

### 5.2 阶段二落地（大纲模块：画布拓扑 × 章级 `Intent/Memo` × 分支推演）

1. **画布拓扑编译为标准 `ChapterMemo`（借鉴 InkOS `Planner`）**
   - 新增 `src/services/ai/outline-route.js`：遍历选中大纲节点沿 `因果` / `伏笔` / `冲突` / `关联` 连线收集上游输入与下游 `do_not_spoil`，生成类比 InkOS `ChapterMemoSchema` 的强结构化任务单：`{ chapterId, goal, beats[], mustKeepIds[], threadRefs[], doNotSpoil[] }`。
   - **对接阶段一**：[shallow-constraints.js#shallowOutline](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/shallow-constraints.js#L68) 目前仅按 `owner(node) === chapterId` 找归属节点，阶段二上线后直接优先消费 `outline-route.js` 编译出的多跳拓扑任务单与未回收伏笔溯源。
2. **每章强制暂停的半自动路线 + 纲点对账**
   - 复用并扩展 [creative-workflow.js](file:///f:/deepseek%20workplace/novel-studio/src/stores/creative-workflow.js#L112)：跑通「可编辑场景表 → 逐场叠加阶段一闭环 → **章末强制暂停 + 纲点覆盖对账表（引用正文证据段落）** → 作者点确认后再推进下一章」，同时复用 InkOS 式 `settlementInput` 断点恢复思想：已生成且过审的段落不在重跑结算时丢弃。
3. **非正史多分支推演器（移植 InkOS `forecast`）**
   - 新增 `src/services/ai/outline-forecast.js`，在 Dexie `airuns` 保存 `forecast` 记录并绑定当前 `sourceManifest(work).hash` 指纹。
   - 每次对同一分叉点生成 2–3 条可比分支（含节拍、人物抉择、预期状态变化、伏笔风险）；正文或核心设定一变即标 `stale`；作者点「采纳进大纲」仅写入 `outlineNature: 'plan'` 的分支节点，绝不碰正文与已证实事实库。

### 5.3 阶段三落地（设定模块：五级权重治理 × 预算编译 × 正文/题材扩写）

1. **预算编译与精确溢出告警（借鉴 `context-compiler.ts`）**
   - 升级 [constraints.js](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/constraints.js) 与 `loreConstraintAdapter`：将 `core` 标记为不可裁剪 `protected`，将 `standard / accent` 标为可压缩 `compressible`。当 `core` 自身越过模型窗口上限时抛出精确条目与 Token 占用报告；当 `related/supplemental` 总量超预算时，可按预算安全汇总但**必须校验返回引用的设定条目 ID 均存在于原输入集**，防止压缩幻觉篡改名词。
2. **可控设定扩写与核心公理扫描**
   - 设定正向扩写与从正文提取设定更新提案时，借鉴 InkOS `style-guide.ts` 的「操作指南与依据绑定」思路，要求模型在提出新设定的同时给出：`推荐权重档位（core~trivial）`、`建议挂载的 lorelinks 关联边` 以及 `与既有 core 公理的兼容性冲突自检结果`。

### 5.4 阶段四落地（人物模块：`Dexie v13` 状态账本 × 伏笔仲裁 × 旧稿接续向导）

阶段四是与 InkOS 状态工程最同构、借鉴收益最大的一环，建议直接把 InkOS `state-reducer.ts`、`hook-arbiter.ts`、`chapter-state-recovery.ts` 与 `importChapters` 的核心设计落进现有架构：

1. **Dexie `v13` 实体状态与伏笔账本设计（[database.js](file:///f:/deepseek%20workplace/novel-studio/src/db/database.js#L186) 演进）**
   - 新增 `entity_state_snapshots`（每 N 章全量基准）与 `entity_state_patches`（按章增量 Patch + 来源原文引句），并在人物与全局真相维度对齐以下关键不变量：
     - **时态生命周期区间**：每条动态属性（身份、位置、伤势、持有物品、记忆）均携带 `{ validFromChapterOrder, validUntilChapterOrder, sourceChapterId, evidenceQuote, reviewStatus }`。当在后续章发生替代（如主角剑断了、境界突破、搬离雾港）时，纯函数 Reducer 不删历史，而是闭合旧记录的 `validUntilChapterOrder = currentOrder - 1`，实现精准的时间轴滑块回放。
     - **伏笔状态机与宿主仲裁**：为伏笔节点引入 `open / progressing / deferred / resolved / superseded` 五态与 `expectedPayoff`；AI 在章节抽取阶段只能通过 `newHookCandidates` 申请开新伏笔，**禁止直接自造 ID 覆盖既有伏笔**；已解决伏笔拒绝被悄悄撤回。
     - **知情边界扩展**：除了事实本身存在的时间区间，保留恍然梦独有的 `knownBy: characterId[]` 字段，与角色背包/状态一起经由 `characterConstraintAdapter` 无缝喂入阶段一 `ShallowWriting` 的四维人物约束卡。

2. **状态断点守卫与异步重放（改造 [memory-queue.js](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/memory-queue.js#L38)）**
   - 当某章正文确认后异步入队抽取人物与事实增量时，借鉴 InkOS `pendingStateProjection`：
     - 抽取结果先进待审队列（不静默直接修改正式档案），由作者在人物面板角标处批量或逐条核准入账；
     - 若前序章存在未提取/未确认/抽取失败的缺口（`STATE_PROJECTION_GAP`），或者作者回头改动了某个早期历史章节正文，自动给后续受影响章贴上 `upstream-revision` 提醒，在浅眠续写启动时提示作者「前第 X 章状态尚未同步/已过时，建议一键从该章重算账本或勾选忽略继续」。

3. **旧稿续写一键接续向导（扩展 [importers.js](file:///f:/deepseek%20workplace/novel-studio/src/services/importers.js)）**
   - 借鉴 `importChapters`：保留空想书典已有的 TXT/MD/DOCX 分章导入与 `library-sync.js` 同步机制，新增「导入即建档续写向导」：
     - 第一步：对齐中英文大小写与罗马数字章回解析，若全书超窗则分块蒸馏全书目录与核心骨架，生成初始世界观 `mubu` 设定草稿与人物静态卡供作者审阅；
     - 第二步：**支持指定续写起点（`resumeFrom`）与断点恢复**，逐章顺次提交至后台记忆与账本抽取流水线，按章顺序累积人物物品、关系生效章节、伏笔与章摘要；**原始正文严格标注仅作已有事实与文风基线，绝不修改用户原稿文字**。

### 5.5 阶段五落地（灵感模块：本地可解释 BM25 检索 + 脱敏外部考据）

1. **升级本地检索层 [retrieval.js](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/retrieval.js#L25)**
   - 在不强制引入外部重型依赖的前提下，直接移植 InkOS [`tokenizeSearchText`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/retrieval/local-search.ts#L226) 的 **`Intl.Segmenter` 词切分 + 相邻汉字 Bigram** 逻辑，为现有词法检索引入标准 BM25 评分字段与可回放候选列表，并严格对齐 `asOfChapterId` 截止边界（类似 `checkpointChapter` 隔离历史检索，确保查历史设定与灵感不串出未来情节）。
2. **脱敏外部考据与证据卡闭环**
   - 坚持「本地先查、出站脱敏」：灵感考据检索词仅从单条灵感卡片摘要提炼，不夹带作品未公开设定与正文片段；生成的 `research_cards` 保留精确 URL 出处，一键转为 `mubu` 参考设定或钉入阶段一浅眠的 `Trace` 选材条，确保所有引用来源像 InkOS 的 `referenceContext` 一样可追踪到具体依据。

### 5.6 总体改造路线优先级总表

| 阶段 & 优先级 | 目标事项 | 主要关联文件（`novel-studio`） | 核心可验收标准 |
|---|---|---|---|
| **阶段一 · P0** | **补齐 `ContextTrace` 与审稿降级容错** | `novel-context.js`、`shallow-writing.js`、`write-review-repair.js`、`ShallowDreamPanel.vue` | 1. 选材与入模 Trace 随任务落库并在 UI 胶囊可查（含 `prefixHash` 与超预算淘汰项）；<br>2. Review 超时/解析异常时保留初稿候选且支持单独重跑核查。 |
| **阶段一 · P1** | **指令驱动局部范围收窄 + `proseEdits` 无损兼容** | `writing-anchor.js`、`prose-patch.js`、`application.js` | 自然语言指向整段内特定句式改稿时能收敛替换区间，双链/批注完整保留。 |
| **阶段二 · P0** | **大纲画布拓扑 `ChapterMemo` + 暂停式纲点对账** | 新增 `outline-route.js`、`creative-workflow.js`、`shallow-constraints.js` | 选中路线生成场景单与必达/禁剧透清单；每章写完自动暂停展示纲点完成度对账表。 |
| **阶段二 · P1** | **非正史多分支推演器（指纹标旧）** | 新增 `outline-forecast.js`、`OutlineCanvas.vue` | 生成 2–3 条分支并绑定 `bookRevision` 指纹；修改前文后旧推演自动标 `stale`，采纳仅写入 `plan` 节点。 |
| **阶段三 · P1** | **保护层/可压缩层设定预算编译器与扩写自检** | `constraints.js`、`book-memory.js`、`lore-weights.js` | `core` 永不静默丢弃；可压缩设定聚合严格校验返回条目 ID 白名单；扩写同步产出 `lorelinks` 与公理兼容检查。 |
| **阶段四 · P0** | **Dexie `v13` 实体状态/伏笔账本 + 断点守卫重放** | `database.js`、`memory-queue.js`、`state.js`、新增 `entity-ledger.js` | 动态状态具备生效/失效章区间；伏笔经宿主仲裁禁止重名新建；缺口与旧章变更标脏可一键顺次重算追平。 |
| **阶段四 · P1** | **旧稿导入顺次状态回放向导（支持 `resumeFrom`）** | `importers.js`、`library-sync.js`、`memory-queue.js` | 导入长篇文本可暂停与从指定章恢复抽取状态卡，不改写原始导入正文。 |
| **阶段五 · P1** | **升级 `Intl.Segmenter`+汉字 Bigram BM25 检索 + 脱敏考据卡** | `retrieval.js`、新增 `electron/research-ipc.js`、`SnippetCenter.vue` | 无向量模型时中文别名召回率显著提升且边界严格按章隔离；外部考据零泄露正文原文。 |

---

## 六、验证基线、同条件对照设计及开源合规边界

### 6.1 确定性验证核实状态

1. **恍然梦本地工作区（本轮实际执行确认）**
   在 `codex/shallow-dream-phase-one`（`61fac7e` + 工作区阶段一源码）直接运行以下 4 个 Node 验证脚本，全部退出码为 0（合计 **30/30** 项确定性检查通过）：
   - [`shallow-dream-phase-one-verify.mjs`](file:///f:/deepseek%20workplace/novel-studio/tools/shallow-dream-phase-one-verify.mjs)：**8/8** 通过（覆盖稳定前缀与受控 1 轮局部修、软建议不触发修复与中断丢弃迟到结果、`core/两跳图谱/trivial` 权重逻辑、作者样本排除 AI 段落与光标后续内容、`aistyle` 并发乐观锁、视角知情与关系章节过滤、ProseMirror 补丁保护双链/批注及不相交双选段合并）。
   - [`review-cycle-unit-verify.mjs`](file:///f:/deepseek%20workplace/novel-studio/tools/review-cycle-unit-verify.mjs)：**10/10** 通过（不可变草稿哈希、引文唯一/精确位置定位、证据校验、作者确认筛选及复核版本继承）。
   - [`writing-application-race-verify.mjs`](file:///f:/deepseek%20workplace/novel-studio/tools/writing-application-race-verify.mjs)：**2/2** 通过（保存期间切章与同章继续输入防覆盖）。
   - [`creative-workflow-unit-verify.mjs`](file:///f:/deepseek%20workplace/novel-studio/tools/creative-workflow-unit-verify.mjs)：**10/10** 通过（阶段检查点防篡改、批产边界、候选谱系与 Token 限额守卫）。
2. **InkOS `21bc2d2` 基线说明**
   上一轮针对 InkOS `21bc2d2` 检出副本运行了 9 个核心 Vitest 套件（覆盖 [`longform-harness.flow.test.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/__tests__/longform-harness.flow.test.ts)、[`chapter-review-scope.flow.test.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/__tests__/chapter-review-scope.flow.test.ts)、[`chapter-import-source.test.ts`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/__tests__/chapter-import-source.test.ts) 等，**50 项确定性流测通过**）；本轮聚焦源码精读未重新安装依赖跑单测，所有源码引用均以检出副本实际文件行号为准。
3. **成稿文学质量待测说明**
   以上确定性测试均使用可控 Stub / 契约断言，尚未开展同模型、同素材条件下的真实成稿盲评对照，当前结论聚焦于**工程架构优劣与质量守门机制覆盖度**。

### 6.2 建议的同条件真实模型对照实验设计

按 [开发流程 §5.1.2](file:///f:/deepseek%20workplace/novel-studio/docs/%E5%BC%80%E5%8F%91%E6%B5%81%E7%A8%8B.md#L202) 规范，后续开展长篇续写质量评测时应拆分两组对照：
- **整章续写组 vs 局部选段编辑组**：同一部已建档验证书在相同第 N 章边界出发，整章组对比连贯性与伏笔/状态追踪准确率；选段组对比未授权文本保留率、禁用词命中率与双链/批注 0 破坏率；
- **固定同底座模型（DeepSeek 默认配置）+ 盲评**：区分「相同授权材料下的编排效果差异」与「各自原生默认策略差异」，分别记录总 Token 消耗、端到端时延、一次成稿采纳率、作者手改字数占比，以及关键陷阱（如已丢失道具、视角人物未获知秘密、未生效伏笔与已撤销关系）的拦截率。

### 6.3 开源许可证边界与项目同步约束

- **AGPL-3.0 传染性红线**：InkOS 根包 [`package.json`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/package.json#L21) 与 [`LICENSE`](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/LICENSE) 均声明为 **`AGPL-3.0-only`**。**严禁**直接复制、粘贴或静态打包 InkOS 源码进入空想书典仓库；本报告提炼的架构设计、算法思路与状态契约必须在 `novel-studio` 自有数据结构（Dexie / TipTap / Electron IPC）内独立实现。
- **桌面端专属隔离红线**：依照仓库 [AGENTS.md](file:///f:/deepseek%20workplace/novel-studio/AGENTS.md) 与 [开发流程](file:///f:/deepseek%20workplace/novel-studio/docs/%E5%BC%80%E5%8F%91%E6%B5%81%E7%A8%8B.md#L11) 规则，本文涉及的所有「恍然梦」Agent 移植改造均仅针对桌面版，**不要同步至 `dsh-novel-studio` 插件版**。
