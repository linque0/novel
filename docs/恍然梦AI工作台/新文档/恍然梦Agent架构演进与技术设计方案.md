# 恍然梦 Agent 架构演进与详细技术设计方案

> **文档类型**：正式架构演进与详细技术设计规范（RFC / Design Spec）
> **基线版本**：空想书典（Reverie Fiction）`v1.2.11`（Dexie `v12`，Electron 33 + Vue 3 + Pinia + TipTap + ECharts）
> **覆盖范围**：「恍然梦-浅眠」五模块深度协同增强 + 「恍然梦-入梦」SillyTavern 双引擎生态兼容与全量实时双向同步 + 统一实体状态账本与可视化

---

## 零、核心产品目标与对齐决策

本方案旨在将 **恍然梦 Agent** 打造为空想书典的统一智能创作与叙事中枢，同时满足「结构化长篇写作」与「酒馆式 RP / 跑团生态复用」两大核心场景，避免重复造轮子：

1. **恍然梦-浅眠（人机共写与五模块协同）**：
   - **正文**：在作者要求下完成精准修改、续写与扩写，支持显式选材与富文本无损保护。
   - **大纲**：支持历史正文自动总结成大纲（含分层排版与语义连线），也支持沿已编排的大纲路线拓扑生成正文。
   - **设定**：读取整体设定集并分层遵循世界观与五级权重规则，支持基于正文与题材扩写、修订设定。
   - **人物**：根据正文出场表现与历程，自动增量总结**身份属性、剧情定位、携带/拥有物品、剧情发展中的角色记忆与知情边界**。
   - **灵感**：提供**多源可插拔外部资料联网检索**（历史背景、专业领域考据），强制检索词脱敏并沉淀为带来源引用的考据卡。
2. **恍然梦-入梦（SillyTavern 双引擎兼容与实时可视化舞台）**：
   - **无酒馆小白（托管无感模式）**：提供**自带整合包**与**官方地址一键拉取**两种分发形态并自动配齐运行环境；底层静默托管完整 SillyTavern 运行时，前台由空想书典**自建现代化极简 UI** 隐藏酒馆晦涩配置，让零经验用户零门槛用满完整酒馆生态（角色卡、世界书、预设、EJS、MVU、跑团插件）。
   - **已有酒馆老玩家（一键直连模式）**：一键连接本机已有酒馆，实现**正文、世界书、总结、人物、变量、预设的全量实时双向同步修改**，并提供**章节 ↔ 酒馆会话回合的双向锚定切换跳转**。
3. **统一底层数据模型**：浅眠自动总结的人物属性/物品/记忆与入梦同步的酒馆 RP 变量，底层彻底统一为一套 **「实体状态账本（Entity State Ledger）」**，共用同一套「快照 + JSONPatch 增量」存储引擎与可视化仪表盘。

---

## 一、总体演进架构全景

```mermaid
flowchart TB
    subgraph UI["前台交互层（Vue 3 + Pinia + TipTap + ECharts）"]
        direction LR
        U1["恍然梦-浅眠\n正文/大纲/设定/人物/灵感\n五模块智能协同"]
        U2["恍然梦-入梦 · 自建友好舞台\n（无酒馆小白：极简 RP 书页 / 卡片管理）"]
        U3["恍然梦-入梦 · 伴生/嵌入舞台\n（老玩家：原生酒馆 + 书典实时侧栏）"]
        U4["统一状态可视化中心\n背包资产 / 数值折线 / 角色记忆轴 / 变量 Diff"]
    end

    subgraph Core["书典智能与同步中枢（src/services/ai + sync）"]
        direction LR
        C1["浅眠任务编排层\n稳定前缀装配 · 路线解析 · 权重分层 · 增量角色总结"]
        C2["酒馆全量双向同步引擎\n内容清洗 · Echo 防回环 · 章节↔回合锚定跳转"]
        C3["多生态变量适配器\nMVU(JSONPatch) · ACU 表格 · ST-Variables · 正则模板"]
        C4["灵感外部考据引擎\n检索词脱敏 · 多源路由 · 考据卡生成"]
    end

    subgraph Electron["Electron 33 主进程特权层（electron/）"]
        direction LR
        E1["ST 托管运行时管理器\n复用内置 Node 启停 + 离屏隐身 ST 前端宿主"]
        E2["本地桥接服务（127.0.0.1 WS/HTTP）\n对接 st-reverie-bridge 扩展"]
        E3["外部考据抓取服务\nnet.fetch + Readability + Turndown"]
    end

    subgraph External["外部 / 托管运行时"]
        direction LR
        X1["托管 SillyTavern 实例\n（整合包 / 官方拉取 + 预装扩展）"]
        X2["用户已有 SillyTavern\n（安装 st-reverie-bridge 扩展）"]
        X3["公开百科 / 模型联网 / 可选搜索 API"]
    end

    subgraph DB["本地持久化底座（Dexie v13 + packages/novel-core）"]
        D1["五模块源表\nchapters / olnodes / mubu / characters / relations / snippets"]
        D2["新增状态与桥接表\nentity_state_snapshots / entity_state_patches\nst_turn_anchors / st_variable_mappings / research_cards"]
        D3["AI 读模型与审计表\naidoc / aichunk / aikb / airuns / aipresets"]
    end

    U1 --> C1
    U1 --> C4
    U2 --> C2
    U3 --> C2
    U4 --> D2

    C1 --> D1
    C1 --> D2
    C1 --> D3
    C2 <--> E2
    C2 <--> C3
    C2 <--> D1
    C3 <--> D2
    C4 <--> E3

    E1 --- X1
    E2 <--> X1
    E2 <--> X2
    E3 <--> X3
```

---

## 二、入梦模式详细设计：SillyTavern 双引擎生态兼容

### 2.1 关键技术前提：为什么必须桥接「ST 前端运行时」？

SillyTavern 的架构中，Node.js 后端仅负责静态文件读写、用户数据存取与上游 LLM API 反向代理；**真正决定社区生态能力的全部核心引擎——包括 Prompt Manager 编译、World Info 递归关键词触发、正则替换、`JS-Slash-Runner`（酒馆助手）、`ST-Prompt-Template`（EJS）、MVU/JSONPatch 变量更新、ACU 表格记忆与总结扩展——全部运行在 SillyTavern 的浏览器前端上下文中。**

因此，若只调用 ST 后端 REST API，社区 80% 的高级角色卡都无法正常运行。本方案的核心突破在于：
- **所有生态执行全部交由真实 SillyTavern 前端运行时**（通过轻量官方扩展 `st-reverie-bridge` 挂载到 ST 的 `eventSource` 事件总线与全局上下文 `SillyTavern.getContext()`）。
- **「托管无感模式」与「一键直连模式」底层共用 100% 同一套桥接协议与同步引擎**，唯一区别在于 ST 运行时由谁托管以及前端是否直接展示 ST 原生界面。

### 2.2 双模式运行架构

#### 模式 A：无酒馆小白 ——「隐身托管内核 + 书典自建友好 UI」
1. **双通道分发与零环境配置**：
   - **整合包形态（`reverie-fiction-bundle-<版本>.exe`）**：内置经精简校验的 SillyTavern 核心文件与推荐基础扩展包（`st-reverie-bridge` + 常用变量/正则/总结扩展），离线解压即用。
   - **官方在线初始化形态（轻装版按需拉取）**：轻装安装包保持轻量；用户首次进入「托管入梦」时，引导弹窗提供「从官方镜像/GitHub 下载并自动配置托管内核」或「选择本地已有整合压缩包导入」，完成后校验 SHA-256 并解压至独立数据目录（`%APPDATA%\小说工坊\st-runtime\`）。
2. **复用 Electron 内置 Node 运行时**：
   - 不要求用户安装外部 Node.js。Electron 主进程通过 `utilityProcess.fork()`（或 `spawn(process.execPath, [stServerEntry], { env: { ELECTRON_RUN_AS_NODE: '1' } })`）在独立子进程中拉起 ST 后端，动态分配空闲 `127.0.0.1` 端口，主进程退出时发送优雅关闭信号防止孤儿进程残留。
3. **离屏隐身前端宿主（Headless ST Host）**：
   - Electron 主进程创建一个隐藏的 `BrowserWindow({ show: false, webPreferences: { partition: 'persist:st-managed' } })` 自动加载托管 ST 地址。
   - 预装的 `st-reverie-bridge` 扩展在隐身页就绪后自动向主进程本地 WebSocket 注册会话，暴露统一 RPC 指令（切换角色卡、加载预设、发送用户行动、触发生成/流式回传、换一版 Swipe、修改世界书条目、读写变量、触发总结）。
4. **空想书典自建现代化「入梦」友好界面**：
   - 用户完全看不到酒馆繁杂的菜单与术语，取而代之的是书典风格的可视化舞台：
     - **一键导入中心**：拖入任意社区 `.png` 角色卡 / 世界书 `.json` / 预设 `.json`，自动解析并预览包含的角色、开场白、内嵌世界书与扩展依赖。
     - **沉浸故事书页**：流式呈现已清洗的纯净正文，保留可选的美化状态卡片预览区，顶部提供开场白切换、换一版、模型/预设快捷下拉。
     - **可视化世界书与变量侧栏**：将晦涩的 World Info 与 MVU 变量转化为直观的「世界设定开关卡」「角色背包/金币编辑器」「好感度/属性面板」「记忆时间轴」，所有改动实时下发给隐身 ST 宿主生效。
     - **高级入口兜底**：若用户确实需要调试底层插件设置，提供「展开原生酒馆调试视图」高级按钮按需唤出。

#### 模式 B：已有酒馆老玩家 ——「一键直连 + 全量实时双向同步」
1. **一键发现与接入**：
   - 在空想书典「入梦 → 连接已有酒馆」向导中，自动探测本机常见 ST 端口（`8000` 等）或由用户选择本机 SillyTavern 安装目录。
   - **一键安装桥接扩展**：若选择本机目录，书典可直接将 `st-reverie-bridge` 复制到 `<ST根目录>/data/<user>/extensions/third-party/st-reverie-bridge/`（或给出 ST 内「Install Extension」本地路径），自动生成一次性配对 Token 并写入配置。
2. **双形态窗口协同**：
   - **内置融合形态**：利用 Electron 33 的 `WebContentsView`（独立 `partition: 'persist:st-external'`）将用户已有酒馆嵌入空想书典左侧，右侧直接展开空想书典的设定树、大纲画布、人物卷宗与实时变量可视化面板。
   - **外联伴生形态**：老玩家继续在自己习惯的浏览器里开酒馆，空想书典在副屏或后台实时双向同步内容，随时切过来更快捷地编辑设定、整理大纲与修改变量。

### 2.3 全量实时双向同步协议（`st-reverie-bridge`）

Electron 主进程启动仅绑定 `127.0.0.1` 的本地 WebSocket 服务（随机空闲端口 + 随机 32 字节配对 Token，拒绝任何非本机 `Origin` 连接），采用 **JSON-RPC 2.0 + 双向事件流** 协议。

#### 核心消息协议示例
```json
{
  "jsonrpc": "2.0",
  "id": "evt_20261202_0018",
  "method": "st.sync.message_upsert",
  "params": {
    "origin": "sillytavern",
    "syncEpoch": 42,
    "sessionId": "st_chat_sha256_prefix",
    "chatFile": "LinZhao - 2026-12-02@20h30m.jsonl",
    "characterId": "char_avatar_filename.png",
    "mesIndex": 27,
    "swipeId": 1,
    "swipesCount": 3,
    "isUser": false,
    "isSystem": false,
    "rawText": "<thinking>...</thinking>\n正文本段内容...\n<UpdateVariable>...</UpdateVariable>",
    "variablesSnapshot": { "stat_data": { "林昭": { "金币": 120, "背包": ["铜符"] } } },
    "timestamp": 1796215400000
  }
}
```

#### 双向同步事件矩阵
| 方向 | 协议方法 | 触发时机与动作 |
| :--- | :--- | :--- |
| **ST → 书典** | `st.sync.handshake` | 建连握手，交换酒馆版本、已安装扩展列表、当前打开会话、绑定世界书与角色清单 |
| **ST → 书典** | `st.sync.stream_delta` | 流式生成逐 token 推送（驱动托管模式自建 UI 实时打字机渲染） |
| **ST → 书典** | `st.sync.message_upsert` / `message_swiped` / `message_deleted` | 新楼层生成、编辑、换版或删除，触发内容清洗、章节正文同步与状态变量账本更新 |
| **ST → 书典** | `st.sync.worldinfo_updated` | 酒馆世界书条目增删改或开关变化，实时同步到空想书典 `mubu` 节点 |
| **ST → 书典** | `st.sync.summary_updated` | 酒馆总结扩展/总结世界书/ACU 纪要更新，同步映射到大纲画布节点 |
| **ST → 书典** | `st.sync.character_updated` | 角色卡或群聊角色修改，同步到空想书典人物卷宗 |
| **ST → 书典** | `st.sync.turn_focused` | 用户在酒馆滚动/选中某个历史回合，通知书典侧高亮对应章节与当时的变量快照 |
| **书典 → ST** | `rf.cmd.generate` / `swipe` / `edit_message` / `stop` | 托管模式下由书典自建 UI 驱动隐身酒馆生成、换版、改楼层、停止 |
| **书典 → ST** | `rf.cmd.push_worldinfo` | 在书典设定树编辑内容/权重/触发词，秒级回写到酒馆对应世界书并触发 ST 刷新 |
| **书典 → ST** | `rf.cmd.push_variable_patch` | 在书典可视化背包/数值面板改金币、增删物品、调好感度，通过 JSONPatch 实时回写酒馆当前楼层 `variables` |
| **书典 → ST** | `rf.cmd.push_chapter_text` | 在书典正文编辑器精修正文后，定位对应楼层范围反向同步回酒馆 `mes` |
| **书典 → ST** | `rf.cmd.jump_to_turn` | **切章触发跳转**：指令酒馆加载指定 `chatFile`、平滑滚动定位到目标 `mesIndex` 并切换对应 `swipeId` |

#### 防回环（Echo Suppression）与防丢稿保障
- **源头指纹去重**：每条写入均携带 `origin: 'sillytavern' | 'reverie'` + `mutationId` + `contentHash`。当书典推回酒馆触发 ST 保存钩子时，桥接扩展命中近期 `mutationId` 集合（LRU 缓存 5 秒窗口）即直接吞掉回声事件，彻底杜绝双端无限乒乓写回。
- **全量同步下的安全兜底**：虽然遵循「全量实时双向同步」以保证极速流畅体验，但书典侧在每次接收外部覆写前，自动复用现有 `revisions` 表（每章 30 份版本快照）+ `st_sync_journal` 留存变更前指纹，任何时候支持一键回退，严守「永不丢稿」底线。
- **并发编辑冲突**：每条记录维护单调递增的 `syncRevision`。若在弱网/长耗时操作期间双端几乎同时改动同一楼层或同一世界书条目，自动暂停该条目自动合并并在顶部弹出轻量冲突对比条（保留书典版 / 采用酒馆版 / 并排合并）。

### 2.4 章节 ↔ 酒馆会话回合双向锚定与跳转机制

为了满足「在空想书典切换章节时，直接触发酒馆跳转到对应的历史对话回合，方便来往查看」，建立**章节—回合映射表（`st_turn_anchors`）**：

```mermaid
sequenceDiagram
    actor User as 创作者
    participant RF as 空想书典（正文工作台）
    participant Anchor as 回合锚点索引（st_turn_anchors）
    participant Bridge as Electron 本地 WS 桥接
    participant ST as SillyTavern 扩展（st-reverie-bridge）

    User->>RF: 在卷章树点击切换到「第 4 章」
    RF->>Anchor: 查询 chapterId="ch_04" 的锚点记录
    Anchor-->>RF: 返回 { chatFile, startMesIndex: 38, endMesIndex: 51, focusMesIndex: 38, swipeId: 0 }
    RF->>Bridge: 发送 rf.cmd.jump_to_turn（带目标 chatFile 与楼层号）
    Bridge->>ST: WS 推送跳转指令
    alt 当前酒馆打开的不是目标 chatFile
        ST->>ST: 调用 openCharacterChat(chatFile) 切换会话
    end
    alt 目标楼层已被酒馆分页折叠（未加载进 DOM）
        ST->>ST: 调用 showMoreMessages() 增量展开至目标楼层
    end
    ST->>ST: scrollIntoView(mes[38]) + 施加瞬时金色脉冲高亮框
    ST-->>Bridge: 回执 jump_ack（含该楼层完整 variables 快照）
    Bridge-->>RF: 同步状态仪表盘回放到「第 38 回合」时的背包与角色属性
```

- **自动分段与手工微调**：系统支持按「每 N 轮自动切章」「检测到章节标题/剧情阶段切换切章」或「用户在回合流中一键插入分章线」维护章节与楼层区间的对应关系。
- **历史正文分段锚点**：不仅支持章级跳转，在正文中每个由酒馆楼层同步而来的段落区间还可携带轻量隐藏元数据（`data-st-mes="38"`），右键任意段落即可「定位到酒馆第 38 回合查看原对话与思考链」。

### 2.5 五条酒馆数据的清洗与无损转换管道

1. **正文清洗管道（多路分流）**：
   - 输入：酒馆单条 `mes` 原始文本 + `extra` + `variables`。
   - 流水线：
     1. 过滤 `is_system: true` 隐藏消息（保留在日志供回溯，不混入小说正文）；
     2. 在独立 Web Worker（复用现有 [regex-worker.js](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/regex-worker.js)）中依次执行：① 思考块剥离（`<thinking>` / `<thought>` → 归档日志）；② 变量指令提取（`<UpdateVariable>` / `JSONPatch` / `<status>` → 送入变量适配器）；③ HTML 美化状态栏分离（通过 DOM 解析识别带样式的状态卡片 div → 保留为可选展示挂件，剥离出纯净叙事文本）；④ 用户自定义酒馆「仅显示/导出正则」清洗。
     3. 输出纯净富文本 HTML 写入章节正文，同时留存 `rawMesHash` 以便书典精修后精准拼装回写酒馆（精修时只替换正文区间，**完整保留该楼层原有的 `<UpdateVariable>` 与状态栏 HTML 块，不破坏酒馆后续运转！**）。
2. **世界书 ↔ 设定树无损双向映射**：
   - 在 `mubu` 节点新增可选字段 `stWorldInfoMeta`：`{ bookName, uid, keys, secondaryKeys, selectiveLogic, constant, position, depth, order, enabled, probability, group, scanDepth, preventRecursion }`。
   - 导入时按 `group` 或条目命名斜杠/前缀自动聚合成书典多级树目录；同步设置书典五级权重（`constant: true` 自动映射为高权重核心规则）。修改节点正文或触发属性后，可直接增量更新酒馆对应 `world_info` JSON。
3. **总结 ↔ 大纲画布映射**：
   - 自动适配三类总结源：① ST 官方 `Summarize`（`chat_metadata.summary`）；② 总结世界书（识别标题含「总结/大总结/纪要」及楼层范围如 `47-66楼`）；③ ACU / 剧情规划字段（`qrf_plot`、`纪要` 表格）。
   - 小段总结转为大纲画布 `event` 节点（标 `outlineNature: 'written'`），大总结封装为 `container` 容器，利用 DAG 布局算法自动生成不重叠坐标及顺序因果连线，并绑定对应章节 `refId`。
4. **角色卡与动态 NPC ↔ 人物模块映射**：
   - 支持 **Character Card V2（`chara`）与 V3（`ccv3`）PNG/JSON** 无损解析与反向打包导出：头像写入 `assets` 并关联人物；`description`/`personality`/`scenario` 映射为人物小传与自定义字段；`character_book` 自动拆入设定模块并建立与该人物的 `lorelinks` 关联。
   - 游玩中通过 ACU 表格、MVU `NPC` 字段或正文抽取出现的新人物，进入「待确认人物池」，一键建卡并自动接入人物关系图。
5. **RP 变量 ↔ 实体状态账本映射**：
   - 提供内置模板适配器（**MVU `stat_data` + JSONPatch**、**ACU `TavernDB_ACU_IsolatedData`**、**ST 原生 `chat_metadata.variables`**、**自定义正则/JSONPath 抽取规则**），将任意嵌套变量映射为统一实体状态账本，详见第三章。

---

## 三、统一数据底座：实体状态账本（Entity State Ledger）与 Dexie v13 设计

### 3.1 设计理念：打通浅眠与入梦的「世界状态总线」

无论是 **浅眠模式** 下 AI 从正文自动总结出的角色属性、剧情定位、持有物品与角色记忆，还是 **入梦模式** 下酒馆 MVU / ACU / 跑团插件产生的金钱、背包、好感度、生命值、任务进度，**本质上都是「某实体在某时间点（章节/回合）的状态演变」**。

因此底层统一建立 **实体状态账本（Entity State Ledger）**，核心采用 **「关键点全量快照 + 逐章/逐回合 RFC 6902 JSONPatch 增量」** 架构：
- **彻底解决膨胀**：避免像酒馆原生存档那样每楼复制整份数 MB 状态（调研中单会话变量快照可达 4–6 MB、ACU 扩展数据达 24 MB），200 轮长篇仅占用数百 KB。
- **任意时间点 O(1) 回放**：任意章节或回合只需取最近一个检查点快照并按序回放少量 Patch，即可瞬间还原当时状态。
- **浅眠与入梦完全互通**：用入梦跑团打出的装备和好感度，切回浅眠手写续写时 AI 直接读得到；浅眠手写消耗掉的物品，回入梦时也能实时反映回酒馆变量。

### 3.2 `db.version(13)` 增量表结构设计

在现有 [database.js](file:///f:/deepseek%20workplace/novel-studio/src/db/database.js) `v12` 基础上平滑升级至 `v13`（完全向后兼容，不改动旧表主键）：

```js
db.version(13).stores({
  // 1. 实体状态检查点快照（每隔 N 章/回合或手动存档点存一份全量状态）
  entity_state_snapshots:
    'id, workId, [workId+timelineType+seq], [workId+branchId+seq], chapterId, createdAt',

  // 2. 实体状态增量补丁（每章/每回合仅存 RFC 6902 JSONPatch 变更 + 来源证据）
  entity_state_patches:
    'id, workId, snapshotId, [workId+branchId+seq], [workId+chapterId], [workId+entityType+entityId], origin, createdAt',

  // 3. 章节 <-> 酒馆会话回合双向锚点表（驱动切章自动跳转与双向同步）
  st_turn_anchors:
    'id, workId, chapterId, [workId+chapterId], [workId+chatFile+startMesIndex], updatedAt',

  // 4. 酒馆异构变量 <-> 书典标准视图映射模板（支持 MVU/ACU/自定义卡路径映射）
  st_variable_mappings:
    'id, workId, [workId+adapterType], updatedAt',

  // 5. 灵感外部考据资料卡（沉淀脱敏联网检索结果与出处溯源）
  research_cards:
    'id, workId, snippetId, [workId+deletedAt], [workId+snippetId], createdAt'
})
```

同时，对既有源表采用**无破坏性可选扩展字段**（无需迁移旧记录）：
- `mubu` 节点新增可选 `stWorldInfoMeta`（酒馆世界书触发元数据）；
- `olnodes` 节点新增可选 `stSummaryMeta`（对应酒馆总结来源与楼层范围）与 `routeWeight`（路线主次标记）；
- `snippets` 灵感条目新增可选 `researchCardIds`（关联外部考据卡 ID 列表）。

### 3.3 标准实体状态 JSON Schema（四维统一结构）

每一份还原后的世界/角色状态快照遵循如下规范结构，兼顾小说写作与 RP 跑团：

```json
{
  "schemaVersion": 1,
  "worldState": {
    "time": "深秋 · 永夜历 412 年十月初七夜",
    "location": "雾港 · 旧灯塔底层",
    "quests": [
      { "id": "q_01", "title": "查明沉船黑匣去向", "status": "active", "updatedAtSeq": 42 }
    ],
    "factions": {
      "守灯人协会": { "stance": "警惕", "reputation": -15 }
    }
  },
  "characters": {
    "char_linzhao": {
      "identity": { "title": "流亡绘星师", "faction": "无归属", "tier": "三阶" },
      "narrativeRole": { "position": "主角 / 调查推动者", "currentGoal": "在日出前取回铜符" },
      "attributes": { "生命": { "current": 78, "max": 100 }, "理智": { "current": 64, "max": 100 }, "好感度": 45 },
      "currencies": { "银币": 120, "星屑": 3 },
      "inventory": [
        { "id": "item_01", "name": "裂纹铜符", "qty": 1, "tags": ["关键道具", "诅咒"], "acquiredChapterId": "ch_02", "loreNodeId": "mubu_88" }
      ],
      "memories": [
        { "id": "mem_12", "chapterId": "ch_04", "kind": "secret_known", "summary": "亲眼见到港口执事销毁船单", "evidenceQuote": "火舌舔过那张泛黄的舱单" }
      ]
    }
  },
  "rawExtras": {
    "stVendorNamespace": {}
  }
}
```

> **反向回写保真设计**：`st_variable_mappings` 记录每个标准字段对应的酒馆原始路径（例如 `characters.char_linzhao.currencies.银币` ↔ `stat_data.林昭.资产.银币`），未能映射到标准域的自定义变量保留在 `rawExtras` 中，保证在书典可视化界面修改任何数值或增删物品时，都能精确生成合法的 JSONPatch 实时推送回酒馆！

### 3.4 状态可视化界面体系

- **人物卷宗内嵌三张新标签页**：
  1. **属性与定位**：展示当前阶段身份、剧情定位、关键属性条/ECharts 雷达图与跨章节演变折线图。
  2. **背包与资产**：网格/列表展示持有物品卡片（点击直跳关联设定节点）、货币钱包与按章收支流向流水。
  3. **角色记忆与知情轴**：按章节倒序/正序呈现角色亲历事件与已知秘密（支持标记「已遗忘/被误导」），并在右侧预览「AI 续写时该角色的知情隔离范围」。
- **入梦实时伴生仪表盘**：在酒馆舞台右侧常驻可折叠面板，实时以 Diff 徽章提示本回合变化（如 `银币 -20`、`获得物品：旧船票 ×1`、`苏叶好感 +5`），支持作者直接点击数值微调并即时反写酒馆。
- **任意 JSON 自由变量树兜底**：面对社区千奇百怪的自定义变量卡，自动渲染可搜索、可编辑、带本轮高亮的树形变量编辑器，并支持一键保存为该作品的可视化映射模板。

---

## 四、浅眠模式详细技术设计（五模块深度增强）

### 4.1 正文模块：精准改写续写与缓存前缀优化

1. **显式选材参照条**：在浅眠输入框上方新增轻量上下文胶囊栏，展示本轮自动命中的「章纲 / 核心规则 / 出场人物状态 / 固定设定」，作者可勾选增删或一键点开「材料覆盖报告」。
2. **稳定前缀 Prompt 编排器**：
   - 将现有 [novel-context.js](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/novel-context.js) 的动态拼接重构为两段式：
     - **稳定前缀段（Prefix-Cacheable）**：系统指令 + 高权重常驻世界观规则 + 已确认前情稳定摘要 + 核心人物静态档案（按固定 ID 排序，跨多轮续写字节级不变）；
     - **动态后缀段（Dynamic Tail）**：当前章动态工作稿 + 按需检索出的局部设定/角色动态状态 + 本轮选区与作者临时指导。
   - 既保留预算账本的精细控制，又大幅提高 DeepSeek / Anthropic / OpenAI 等模型的自动前缀缓存命中率，降低长篇续写成本与首字延迟。
3. **ProseMirror 颗粒度富文本无损补丁**：
   - 升级现有 [application.js](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/application.js) 的 `locateEditorPatch`：当改稿选段内包含 `[[关系链接]]` 或批注标记时，先做字符级 LCS Diff，将替换拆分为不触及受保护 `Mark` 边界的最小局部 Transaction；仅当 AI 主动改写了被批注或双链包裹的词句本身时，才高亮提醒由作者在并排视图确认。

### 4.2 大纲模块：画布路线拓扑驱动与正文反推成图

1. **大纲路线拓扑解析器（`outline-route.js`）**：
   - 现有大纲画布支持 7 类模块与 4 类有向连线（因果 / 伏笔 / 冲突 / 关联）。新增图遍历服务，从用户选定的起始节点或目标章节节点出发，执行拓扑排序与前驱回溯：
     - 提取 **「主线必经事件序列」**（`must`）、**「前置铺垫与未回收伏笔」**（`foreshadow_open`）、**「禁止提前兑现的后续节点」**（`forbidden_future`）。
   - 将解析出的路线注入 `chapter.plan` / `chapter.draft`，逐场生成正文，并在整章完成后生成 **「纲点覆盖对账表」**（逐项标出已完成 / 部分完成 / 未完成 / 偏离，附正文引句坐标，严禁模型擅自改纲掩盖偏离）。
2. **正文反推大纲自动成图**：
   - 增强 `outline.summarize`：支持选定多章/整卷范围，按章顺序完整分页读取后，输出标准图结构提案（`volumes` 容器 + `chapters` 已写事件卡 + 跨章因果/伏笔连线）。
   - 引入轻量级有向无环图布局器（`@dagrejs/dagre`），在画布空白安全区域自动计算不重叠坐标与连线锚点，并支持与既有「未来计划纲」并排对比差异。

### 4.3 设定模块：五级权重分层注入与双向扩写维护

1. **打通设定五级权重（v1.2.8 已有字段）与世界书触发语义**：
   - **L5（核心公理 / 铁律）**：取代现有 [book-memory.js](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/book-memory.js) 粗糙的正则词筛，直接作为**硬规则常驻注入层**进入每一轮创作与审稿的稳定前缀；
   - **L4（重要设定）**：结合主/次关键词、实体别名与 `lorelinks` 关联图谱两跳自动激活；
   - **L1–L3（局部背景 / 补充细则）**：走混合检索（中文词法 + 可选向量 RRF 融合）按预算动态召回。
2. **基于正文与题材的设定扩写与修订**：
   - 强化 `lore.create` / `lore.extract` / `lore.revise` 提案流：扩写新设定时自动带上父节点路径、同级兄弟节点摘要与 L5 核心公理，防止新设定与底层世界观自相矛盾；写回支持联合创建子节点 + 自动补建 `lorelinks` 关联边。

### 4.4 人物模块：全生命周期自动增量总结

1. **单章增量角色账本流水线**：
   - 每当一章正文在「浅眠」或「入梦」确认后（或作者主动点击「总结本章人物变化」），在后台记忆队列中触发增强版提取任务，针对本章出场角色输出结构化增量提案：
     - **身份属性更新**（新头衔、实力变化、受伤/痊愈）；
     - **剧情定位演变**（人物弧光推进、当前目标变更）；
     - **物品清单变动**（获得/消耗/遗失/转交，支持一键关联设定树物品）；
     - **角色主观记忆新增**（亲历事件、知晓的秘密、对他人态度变化，均附本章原文引句）。
   - 作者在统一差异卡中一键确认后，生成一条 `entity_state_patches` 增量记录落入**实体状态账本**，静态档案与动态演变彻底清晰分离。
2. **视角知情边界强制注入**：
   - 写作与独立审稿阶段，通过统一账本查询 `stateAt(work, { asOfChapterId, characterIds })`，将每个在场角色的当前背包、属性与「截至上一章为止的记忆清单」精准注入上下文，显著降低长篇人物失忆、道具凭空消失与上帝视角串台问题。

### 4.5 灵感模块：多源可插拔外部资料联网考据

1. **三层安全检索架构（Electron 主进程独立执行）**：
   - **第一层 · 检索词脱敏闸门**：用户选中一条灵感（如「想写一场宋代夜间漕运走私的冲突，不清楚古代水军夜巡和船只规制」）点「查资料」时，模型仅基于该灵感句生成 2–4 个**纯粹的通用公开检索词**（如 `宋代 漕运 夜巡 制度`、`宋代 漕船 规制`），展示给作者确认（也可直接手改检索词），**绝不把小说正文、人物名或未公开大纲发送给任何搜索引擎**。
   - **第二层 · 多源可插拔 Provider 路由**：
     - **零配置免 Key 默认源**：① 公开百科 REST API（维基百科 / 中文百科公开摘要接口）；② 复用用户已配置的大模型自带联网搜索能力（如 DeepSeek 联网 / Gemini Grounding / Perplexity 等支持原生搜索的模型通道）。
     - **专业深度检索源（用户可选配 Key / 自建）**：Tavily API、博查（Bocha，中文优化）、Brave Search、自建 SearXNG 实例。
   - **第三层 · 正文抓取清洗与考据卡沉淀**：
     - Electron 主进程通过 `net.fetch` 抓取高相关网页（带严格超时、大小上限与仅允许 `http/https` 协议的安全校验），经 `@mozilla/readability` 去广告提取正文并用 `turndown` 转为干净 Markdown。
     - 由 LLM 基于抓取到的原始片段汇总生成 **考据灵感卡（`research_cards`）**：包含「核心背景速览」「可直接化用于小说的细节要素」「注意事项/常见误区」「原始来源链接与摘录时间」，关联到原灵感条目，支持一键「转为设定节点」或「加入正文参考」。

---

## 五、技术栈选型与 Electron IPC 扩展清单

### 5.1 增量依赖与技术选型（严格克制体积）

| 模块 | 新增 / 复用技术 | 选型理由 |
| :--- | :--- | :--- |
| **本地桥接通信** | `ws`（Electron 主进程 WebSocket Server）+ 独立轻量 ST 扩展（原生 ES Module，零打包依赖） | 体积极小、延迟极低，原生支持双向流式推送与 RPC |
| **酒馆嵌入与隐身宿主** | Electron 33 原生 `WebContentsView` + 隐身 `BrowserWindow` + `utilityProcess.fork` | 零新增三方依赖，直接复用 Electron 内置 Node 与 Chromium |
| **PNG 角色卡解析** | 纯 JS PNG Chunk 读写器（约 80 行，无原生二进制依赖）+ `JSONL` 流式行解析 | 零 `node-gyp` 编译风险，完美支持 Character Card V2/V3 |
| **状态差分引擎** | `fast-json-patch`（RFC 6902 标准） | 与酒馆 MVU 原生补丁标准 100% 同构，直接校验与应用 |
| **大纲自动布局** | `@dagrejs/dagre` | 轻量成熟的分层 DAG 排版算法，适配现有大纲自由画布 |
| **网页考据正文提取** | `@mozilla/readability` + `linkedom` + `turndown` | 业界标准网页阅读提取组合，纯 JS 无头运行、不启额外浏览器 |
| **状态可视化** | `echarts`（项目已内置）+ Vue 3 动态表单组件 | 零新增图表依赖，统一幻流视觉风格 |

### 5.2 Electron `window.native` 新增 IPC 契约

沿用 [preload.cjs](file:///f:/deepseek%20workplace/novel-studio/electron/preload.cjs) 现有命名规范，新增两组受控 IPC 命名空间：

```js
// 1. SillyTavern 托管运行时与实时桥接命名空间
window.native.st = {
  // 运行时管理（整合包 / 官方拉取 / 进程生命周期）
  runtimeStatus: () => ipcRenderer.invoke('st:runtime:status'),
  runtimeInstall: (opts) => ipcRenderer.invoke('st:runtime:install', opts), // { source: 'official' | 'archive', archivePath? }
  runtimeStart: (opts) => ipcRenderer.invoke('st:runtime:start', opts),
  runtimeStop: () => ipcRenderer.invoke('st:runtime:stop'),
  // 老玩家已有酒馆探测与扩展部署
  detectLocal: () => ipcRenderer.invoke('st:detect:local'),
  installBridgeExt: (stDir) => ipcRenderer.invoke('st:ext:install', { stDir }),
  // 桥接服务与 RPC 转发
  bridgeStatus: () => ipcRenderer.invoke('st:bridge:status'),
  bridgeConnect: (opts) => ipcRenderer.invoke('st:bridge:connect', opts), // { mode: 'managed' | 'external', url?, token? }
  bridgeDisconnect: () => ipcRenderer.invoke('st:bridge:disconnect'),
  rpc: (method, params) => ipcRenderer.invoke('st:bridge:rpc', { method, params }),
  onEvent: (cb) => { /* 订阅 ST 推送事件与流式 delta */ },
  // 嵌入式 WebContentsView 布局同步
  embedAttach: (bounds) => ipcRenderer.invoke('st:embed:attach', bounds),
  embedResize: (bounds) => ipcRenderer.invoke('st:embed:resize', bounds),
  embedDetach: () => ipcRenderer.invoke('st:embed:detach')
}

// 2. 灵感外部资料考据命名空间（主进程隔离网络请求）
window.native.research = {
  search: (payload) => ipcRenderer.invoke('research:search', payload), // { queries, provider, options }
  fetchPage: (url) => ipcRenderer.invoke('research:fetchPage', { url }),
  testProvider: (cfg) => ipcRenderer.invoke('research:test', cfg)
}
```

---

## 六、对比当前代码库（v1.2.11）的现有不足与差距审计

下表逐项核对当前仓库真实代码状态与本方案目标之间的差距，作为研发立项的精确基线：

| 差距域 | 当前项目已有实现（已核实） | 现有核心不足（待补齐） | 影响优先级 |
| :--- | :--- | :--- | :---: |
| **1. 统一实体状态账本** | [database.js](file:///f:/deepseek%20workplace/novel-studio/src/db/database.js)（v12）仅有静态 `characters`/`relations`；[state.js](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/state.js) 仅按章回放扁平文本 `charstate`。 | 缺少 `entity_state_snapshots` / `entity_state_patches` 表；无**物品/背包、货币、数值属性、角色主观记忆与知情账本**的一等数据模型与可视化面板。 | **P0** |
| **2. SillyTavern 双引擎桥接与资产兼容** | [presets.js](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/presets.js) 仅兼容 ST 1.15 Chat Completion 预设编译与基础宏。 | 无 `st-reverie-bridge` 扩展；无本地 WS 桥接服务与隐身 ST 托管宿主；不支持 PNG 角色卡 V2/V3、World Info 双向无损同步、Chat `.jsonl` 正文清洗、MVU/ACU 变量解析及整合包/官方拉取环境管理。 | **P0** |
| **3. 章节 ↔ 会话回合锚定跳转** | 仅支持书典内部卷章切换与工作稿保存。 | 无 `st_turn_anchors` 映射表，切章无法联动酒馆跳转历史回合，也无法按楼层区间做正向/反向精准正文同步。 | **P0** |
| **4. 灵感外部联网考据能力** | [task-profiles.js](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/task-profiles.js) 仅有纯模型脑补发散的 `snippet.generate`。 | **完全空白**：Electron 主进程无搜索 Provider、无公开百科/网页正文抽取管道、无 `research_cards` 表及检索词脱敏闸门。 | **P1** |
| **5. 设定五级权重与规则治理** | v1.2.8 设定树已支持五级权重，但 [book-memory.js](file:///f:/deepseek%20workplace/novel-studio/src/services/ai/book-memory.js) 仍靠简单正则匹配「必须/不得/代价」抽规则。 | AI 上下文装配尚未消费五级权重做分层注入（L5 常驻 + L4 图谱/关键词触发）；设定节点缺少酒馆 World Info 触发元数据字段。 | **P1** |
| **6. 大纲路线拓扑执行与自动成图** | 支持大纲分层画布、四类连线、`outline.summarize` 与 `chapter.plan/draft`。 | 生成正文未沿画布有向连线构建因果/伏笔路线图，缺「纲点覆盖对账表」；反推大纲尚未实现自动分层排版与自动建连线。 | **P1** |
| **7. 浅眠增量人物总结与四模块联动** | 有批量 `character.extract` 与 [四模块联动产品与实施方案-20261028.md](file:///f:/deepseek%20workplace/novel-studio/docs/%E6%81%8D%E7%84%B6%E6%A2%A6AI%E5%B7%A5%E4%BD%9C%E5%8F%B0/%E5%9B%9B%E6%A8%A1%E5%9D%97%E8%81%94%E5%8A%A8%E4%BA%A7%E5%93%81%E4%B8%8E%E5%AE%9E%E6%96%BD%E6%96%B9%E6%A1%88-20261028.md) 草案（未实施）。 | 缺乏章末自动触发的「属性/定位/物品/记忆」轻量增量提案；故事/浅眠现场尚无法原位编辑与显式勾选四模块参考资料。 | **P1** |
| **8. 缓存效率、富文本 Diff 与并发锁** | 有上下文冻结、预算账本、受保护标记探测与整书正文窗口锁。 | 每轮动态裁剪重排导致 Prefix Caching 命中率偏低；含双链/批注选段无法颗粒度无损替换；会话历史在内存刷新即失；多窗编辑锁尚未收敛到单章文档粒度。 | **P2** |

---

## 七、分阶段实施路线图与验收标准

按「**先通数据底座与离线资产 → 再通酒馆双向实时桥接与可视化 → 补齐浅眠五模块缺口 → 收敛托管分发与正式开放**」四期递进推进：

| 阶段 | 核心交付内容 | 关键验收指标 |
| :--- | :--- | :--- |
| **第一期：数据底座与离线酒馆资产互通**（约 2–3 周） | 1. 上线 Dexie `v13` 增量表（实体状态快照/补丁、回合锚点、变量映射、考据卡）；<br>2. 实现 PNG 角色卡 V2/V3、World Info JSON、Chat `.jsonl`（含正文清洗管道与 MVU/ACU 状态抽取）双向导入导出；<br>3. 落地人物卷宗「属性/定位/背包/角色记忆」三张基础可视化面板与时间轴回放。 | 导入本地 1.19 真实长对话 `.jsonl`（含 200+ 楼层与 MVU 变量）后，正文纯净无残留 HTML/指令标签，状态库体积压缩 > 85%，时间轴回放任意楼层延迟 < 50ms。 |
| **第二期：酒馆实时双向桥接与切章回合跳转**（约 3–4 周） | 1. 开发 `st-reverie-bridge` 官方扩展与 Electron 本地 WS/HTTP 桥接服务（含 Token 鉴权与 Echo 防回环）；<br>2. 实现老玩家「一键直连已有酒馆」全量实时双向同步（正文/世界书/总结/人物/变量/预设）；<br>3. 实现「章节 ↔ 酒馆会话回合」双向锚定跳转（含跨 Chat 文件自动切换与楼层高亮）及嵌入式 `WebContentsView` 伴生布局。 | 双端连续修改世界书、变量（如改金币/物品）与正文无死循环回声；在书典切换 5 个不同章节时，酒馆端 100% 准确跳转至对应历史楼层并同步刷新书典变量仪表盘。 |
| **第三期：浅眠五模块全链路增强**（约 3–4 周） | 1. 落地灵感**多源可插拔外部考据引擎**（免 Key 百科/模型联网 + 可选 API + 主进程 Readability 清洗 + 脱敏考据卡）；<br>2. 打通设定五级权重分层注入与扩写冲突检查；<br>3. 上线大纲画布路线拓扑解析器、纲点对账表与正文反推自动成图排版；<br>4. 上线单章确认后自动增量总结角色（属性/定位/物品/记忆）写入统一账本。 | 灵感联网检索经抓包核验绝不外发正文原文；大纲路线生成整章产出可定位纲点覆盖表；单章确认后可一键合并新增物品与角色记忆并在下一章续写中生效。 |
| **第四期：小白托管无感入梦与 GA 收口**（约 3–4 周） | 1. 落地 Electron 托管 ST 运行时管理器（复用内置 Node 启停 + 离屏隐身 ST 前端宿主）；<br>2. 交付空想书典**自建极简「入梦」原生 UI** 与「官方在线拉取 + 自带整合包」双构建产物；<br>3. 优化稳定前缀缓存编排、颗粒度富文本无损 Diff、单章文档级窗口锁，完成真实主流模型长篇与 RP 基准评测，推动解除实验性功能门控。 | 零酒馆环境全新 Windows 机器安装整合包或一键初始化后，3 分钟内导入任意含 EJS/MVU 的复杂角色卡流畅开玩，全程不暴露原生酒馆复杂界面；核心回归测试 100% 通过。 |
