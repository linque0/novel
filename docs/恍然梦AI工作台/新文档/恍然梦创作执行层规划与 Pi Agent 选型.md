# 恍然梦创作执行层规划与 Pi Agent 选型

2026-12-03 · 桌面版后续计划讨论稿

**建议先让桌面按钮和外部 Agent 共用一次完整的续写动作，再用同一动作比较 Pi 和恍然梦现有工具循环。** 这能分别回答两个问题：书典的创作能力能否跨入口复用，以及引入 Pi 是否值得。前者可以独立交付，后者应由对照结果决定。

本文补充 [InkOS 与恍然梦小说续写对比调研报告](InkOS%20与恍然梦小说续写对比调研报告.md) 和 [浅眠五阶段方案](恍然梦-浅眠五阶段详细实现方案.md)。源码基线为 InkOS 开发版提交 `21bc2d2`，以及空想书典 `61fac7e` 之上含浅眠阶段一的桌面工作区。下文的动作名、状态字段与里程碑均为规划建议。

> 🧠 **From Hindsight memory (小说工坊内置恍然梦写作 Agent)** — 浅眠先生成候选，由作者确认后写入正式正文。正文采纳和后续知识更新有各自的版本与证据边界。

## 一、InkOS 的外部委托是怎样实现的

以「从第八章续写，主角仍不知道信的内容」为例，InkOS 提供两条入口。

| 入口 | 谁决定执行什么 | 实际路径 |
|---|---|---|
| `inkos interact --book fog-harbor --session ch08 --json --message "续写下一章，保留信件秘密"` | 外部调用方给出自然语言要求，内部主 Agent 根据上下文和允许的工具决定下一步 | CLI 加载项目模型配置、创建客户端和 PipelineRunner，再调用 runAgentSession。返回会话标识、回复和可能的错误。 |
| `inkos write next fog-harbor --count 1 --context "保留信件秘密"` | 调用方已选好动作，直接绑定长篇写作能力 | CLI 将动作交给 executeExplicitCapabilityTool，再进入共用运行时。此处节约的是意图识别这一轮。 |

这两个命令说明的是仓库提供的入口，示例书名是占位符。外部 Agent 可以读项目提供的 Skill 来学习命令和完成判据。外部发出委托后，InkOS 读取自己的模型配置。外层的会话、订阅和模型不会随一条命令自动传入。 [对外 Skill](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/skills/SKILL.md) · [自然语言入口](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/cli/src/commands/interact.ts#L58) · [模型选择及响应](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/cli/src/commands/interact.ts#L89) · [显式命令](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/cli/src/commands/write.ts#L64)

```mermaid
flowchart TD
    A["外部 Agent 或作者"] --> B["自然语言 interact"]
    A --> C["显式动作 write next"]
    B --> D["Pi 主 Agent 选择当前作品允许的工具"]
    D --> E["InkOS 宿主核对动作、参数和授权"]
    C --> E
    E --> F["PipelineRunner 按章规划、选材和生成"]
    F --> G["审稿观察与状态结算"]
    G --> H["保存章节、状态与索引，登记产物版本"]
```

**工具从哪里来。** InkOS 的 `createCapabilityPiTools` 读取当前 Work Profile 的能力，生成 Pi 可见的工具名、说明、参数 Schema 和执行回调。下面是工具名构造函数的实际源码。长篇能力 `longform` 加动作 `write_chapters`，产生 `longform__write_chapters`。 [工具包装与命名](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/harness/pi-tools.ts#L32)

```ts
export function capabilityToolName(capabilityId: string, actionId: string): string {
  return `${capabilityId}__${actionId}`;
}
```

**调用如何落到作品。** 模型给出书籍、起始章、章数、篇幅和指令。宿主检查能力范围与授权，注册表验证参数，写作工具把指令映射为 `externalContext`，将任务交给 `pipeline.writeChapters`。管线按当前未写章校验目标，持书级锁顺序写作，逐章回报完成情况。当前提交默认记录审稿观察，显式修订走独立动作。状态结算失败可以留下待补标记，下次续写会检查更早的状态缺口。 [动作授权](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/harness/runtime.ts#L85) · [续写工具](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/harness/tools/longform-production.ts#L189) · [章序与批量恢复](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/pipeline/runner.ts#L1276) · [实际写盘](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agents/writer.ts#L406)

## 二、Pi 在其中扮演什么角色

InkOS Core 固定使用 `@mariozechner/pi-agent-core@0.67.1` 和 `@mariozechner/pi-ai@0.67.1`。前者提供有状态的 Agent、工具执行循环和事件流；后者提供模型、消息、工具结果与流式调用等底层抽象。InkOS 在这些抽象上接入自己的模型配置、工具目录、上下文变换和作品运行记录。 [InkOS 依赖声明](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/package.json) · [Pi Agent 发布版本说明](https://www.npmjs.com/package/@mariozechner/pi-agent-core/v/0.67.1) · [Pi AI 发布版本说明](https://www.npmjs.com/package/@mariozechner/pi-ai/v/0.67.1)

| 运行位置 | Pi 实际提供的能力 | InkOS 实际承担的职责 |
|---|---|---|
| 主会话 | 接收提示和已有消息，将工具交给模型，执行选中的工具，回送结果，继续生成；发出中间事件 | 绑定作品和会话，选择模型、可见工具及 Skill，构造系统提示，设置顺序执行，记录本轮基线与真实产物 |
| 专业 worker | 在给定模型、消息和工具集合上运行一次任务，支持流式响应和取消 | 为写手、审稿员、结算过程设置独立输入，定义结构化提交工具，核验输出是否完整、是否合法 |
| 完成与恢复 | 提供本次模型／工具循环的事件及结果 | 验证章节已保存、登记候选与当前修订、检查章序、恢复中断任务、确认哪些事实可以进入下章 |

例如写手通过 `submit_chapter_draft` 提交草稿，结算过程通过 `submit_runtime_state_delta` 提交增量。Pi 提供「调用一个工具并把结果送回模型」的机制；草稿和状态增量的含义、有效字段及写入位置都由 InkOS 定义。用这条分界判断一个组件该归谁负责，比按“是不是 AI 功能”拆模块更准确。 [主 Agent 实例化](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agent/agent-session.ts#L1207) · [结构化 worker](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agent/worker-agent.ts#L323) · [写手提交草稿](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agents/writer.ts#L156) · [提交状态增量](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/agents/writer.ts#L359)

## 三、Pi 能不能替代

**可以。对尚未引入 Pi 的恍然梦，选型空间很大。对已经使用 Pi 的 InkOS，替换是一项运行时迁移。** 在固定提交的 `packages/core/src` 下排除 `__tests__` 目录，以包名字面量检索，分别有 36 个文件引用 pi-agent-core、18 个文件引用 pi-ai；两个集合有重叠。这是耦合范围的线索。迁移估算还要核对实际使用的类型、回调和事件语义。

| 候选路径 | 适用条件 | 要承担的工作与代价 |
|---|---|---|
| 采用 Pi | 恍然梦想拥有可由多个入口调用的内部自然语言 Agent 和多个专业 worker | 适配已有 provider、工具 Schema、上下文预算、取消与用量统计。Pi 执行模型循环，书典仍需提供持久化、授权和编辑器集成。 |
| 继续使用现有 `runDialogue` | 近期主要目标是浅眠、入梦和外部委托共用创作动作 | 现有实现已经有工具回合、流式输出、取消与预算。需要抽出入口依赖，并自行维护重试、事件兼容和跨模型适配。 |
| 采用其他支持工具调用的 Agent SDK | 候选 SDK 在目标模型、桌面打包、事件控制或维护成本上有明显收益 | 要验证同一工具能否保持参数类型、事件顺序和取消语义，能否隔离 worker 历史，以及失败后能否恢复。只换模型供应商通常先评估模型适配层。 |
| 由 Codex 或 Antigravity 直接起草 | 产品明确希望使用外部当前会话的模型，作者愿意由外部会话主持任务 | 书典提供带范围的材料读取和候选提交接口。任务协调及模型选择转移到外部。此模式与 InkOS 式整任务委托可并存，但需要分别定义谁生成、谁审稿、哪里记录数据发送范围。 |

**建议的决策规则。** 先用现有引擎交付完整动作。待桌面和 CLI 能产生同样的候选回执，再用 Pi 接一条自然语言任务，保留现有引擎作为对照。比较同模型、同资料、同工具下的成功率、额外模型调用、候选可用延迟、取消后迟到写入、恢复后重复生成、维护所需的适配代码，以及 Electron 打包结果。如果 Pi 只简化对话循环，就只替换这一层；若统一专业 worker 也有实测收益，再扩大采用范围。 [书典现有对话循环](../../../src/services/ai/dialogue.js) · [阶段模型配置](../../../src/services/ai/stage-config.js)

许可也应按组件核对。所查两个 Pi 包的发布元数据均标为 MIT，InkOS 根包声明 AGPL-3.0-only。直接依赖 Pi 与移入 InkOS 的宿主、提示词或工作流源码是两种不同的复用决策。 [Pi Agent 版本元数据](https://registry.npmjs.org/@mariozechner/pi-agent-core/0.67.1) · [Pi AI 版本元数据](https://registry.npmjs.org/@mariozechner/pi-ai/0.67.1) · [InkOS 许可证](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/LICENSE)

## 四、恍然梦的最小实施方案

首个场景选「作者在当前章节放置光标，从浅眠按钮或外部 Agent 委托续写，候选回到桌面抽屉」。首版限于已打开作品和有编辑权的目标章，使未保存的编辑内容、选区和富文本状态有唯一解释。后续再设计后台指定章节的无界面运行。

1. **桌面端捕获写作现场。** 由编辑器生成作品 ID、章节 ID、版本和选区锚点，返回短期引用。外部调用用这份引用指定落笔位置。现有 `captureWritingAnchor` 与 `freezeShallowWritingContext` 已能提供主要依据。 [选区锚点](../../../src/services/ai/writing-anchor.js) · [浅眠写作入口](../../../src/services/ai/shallow-writing.js)
2. **统一执行续写动作。** 新动作 `chapter.continue` 接受现场引用、写作要求和调用请求 ID。由持有作品会话的桌面服务检查权限、版本和隐私设置，复用 `assembleShallowContext` 与 `runWriteReviewRepair`。现有阶段一仍由独立上下文核查，硬冲突触发最多一次局部修订。 [上下文](../../../src/services/ai/novel-context.js) · [写审修](../../../src/services/ai/write-review-repair.js)
3. **任务与候选落到作品。** 建议受理时返回 `runId`，完成时记录 `proposalId`、来源版本、模型与阶段结果。相同请求 ID 和相同输入应返回原运行，同 ID 不同输入报冲突。起草后先保存候选，核查中断可按候选哈希重审。现有浅眠运行状态在内存中，现有写作会话和工作流持久化可提供实现参照。 [浅眠运行状态](../../../src/services/ai/shallow-run-state.js) · [写作会话仓](../../../src/db/writing-repo.js) · [工作流仓](../../../src/db/workflow-repo.js)
4. **作者在书典完成采纳。** 外部调用方可以查询进度、读取结果和请求取消。桌面根据 `proposalId` 呈现候选差异。采纳时再次校验稿件和选区版本，沿用 `applyProposal`、富文本小步补丁和撤销审计。返回给外部的状态应清楚区分「候选已保存」与「作者已采纳」。 [采纳与撤销](../../../src/services/ai/application.js) · [富文本补丁](../../../src/services/ai/prose-patch.js)

建议的第一批动作是 `chapter.continue`、`run.get`、`run.cancel` 和 `proposal.get`。桌面内按钮直接调用动作，CLI／本地 MCP 作为薄适配器调用同一入口。外部委托模式使用作品模型配置，无需把模型凭据送给外部调用方。读取作品正文则需要按本次授权范围返回；本地连接和模型推理所在地是两个独立条件。

## 五、里程碑与验收

| 顺序 | 交付物 | 通过条件 |
|---|---|---|
| M1 统一桌面动作 | 当前章续写动作、请求 ID、版本锚点、可查询候选 | Ctrl+K 与动作接口使用相同的选材和审修规则。重复提交只产生一次运行。切章或改稿后，旧候选仍可查看，写回时识别版本冲突。 |
| M2 打通外部委托 | 为已打开的桌面会话提供一种外部入口，配一份介绍工具语义的 Skill | 从一个真实外部客户端提交并查询任务。关闭该客户端后，桌面能查看候选。取消后不出现迟到写回，采纳保留双链和批注，一次撤销恢复原稿。 |
| M3 对照选型 | 为同一个动作实现 Pi 自然语言入口，与现有对话循环跑同一组样例 | 明确意图、纯讨论、审稿超时、用户取消、重复调用、版本过期均产生预期结果。分别记录工程指标和真实模型的盲评结果，据此决定是否扩大 Pi 使用范围。 |
| M4 扩到五阶段 | 按需接入整章、大纲路线、设定与人物增量、灵感资料，以及入梦工作稿 | 各入口共用动作授权、作品版本与运行回执。计划、候选、正式正文和已证实事实可区分；来源变化后能够定位受影响任务。 |

**后续计划首先需要定的产品选择**是首批面向「外部委托给恍然梦写」还是「外部模型写完交回书典」。按本次讨论，建议把前者作为 M2 的验收目标。Pi 选型放到 M3，首批兼容一个外部客户端即可。桌面 Agent 遵循项目的桌面专属边界。 [项目工作规则](../../../AGENTS.md) · [验收流程](../../开发流程.md)

**证据边界。** 此文引用的 InkOS 长篇流程此前在固定提交上实际跑过 9 个受控模型测试，覆盖已完成章的保留、修订后状态续跑和按来源复审等行为。本文完成的是源码梳理与设计建议。Pi 在书典里的兼容性、成本、速度及文学质量都是 M3 待验证项目。 [InkOS 长篇流程测试](https://github.com/Narcooo/inkos/blob/21bc2d2a9cde9cdbb31a40b970cd96229d35cf71/packages/core/src/__tests__/longform-harness.flow.test.ts)
