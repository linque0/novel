# 空想书典 · Reverie Fiction

简体中文 · [English](README.en.md)

[![GitHub release](https://img.shields.io/github/v/release/linque0/novel?label=release)](https://github.com/linque0/novel/releases) [![License](https://img.shields.io/github/license/linque0/novel)](LICENSE)

**空想书典**（原名「小说工坊」）是一款面向长篇小说作者的桌面写作软件。你可以一边写正文，一边对照大纲、人物和设定。作品保存在本机，日常写作无需登录或联网。

**[下载 Windows x64 版](https://github.com/linque0/novel/releases/latest)** · [使用手册](docs/使用手册.md) · [更新记录](CHANGELOG.md) · [本地开发](#本地开发与构建)

在最新版发布页下载 `reverie-fiction-setup-<版本>.exe`。已安装的用户可在「设置 → 帮助与关于」检查更新。

![正文写作台，左侧是卷章目录，右侧是随章资料栏](docs/01-产品展示与品牌_20261126/项目展示文档_20261119/项目展示图例/正文.png)

## 核心能力

- **写作与修订**　按卷章组织书稿，选中文字添加批注。用章节快照对照旧稿，恢复前会保留当前正文。解散分卷时可以指定章节去向。
- **大纲与设定**　在文本大纲和分层画布间切换，用连线标出因果与伏笔。设定支持树形整理和关系星系视图。
  幻流开发版可在大纲的「画布设置」中开启「紧凑大纲」。按 F 专注查看画布，按 Esc 返回。整理前可预览移动范围。用底部「容器」框住卡片即可成组，连同栏头和栏身一起框住即可打包成一幕。详见[大纲操作说明](docs/使用手册.md)。
- **人物与灵感**　为角色撰写小传、绘制关系图。在拼板收集片段和图片，将选中的灵感转为章节或设定。
- **查阅与复盘**　输入 `[[` 插入关系链接，用 `Ctrl+Shift+F` 搜索全书。拆出独立窗口对照资料，查看写作趋势和改稿记录。
- **导入与导出**　可从 TXT、Markdown、DOCX、PDF 或 EPUB 导入书稿。导出 TXT、Markdown 或 Word 时可预览文件名，选择合并、逐章或 ZIP。桌面版会为同名文件顺延编号。

| 大纲画布 | 设定关系星系 |
| --- | --- |
| ![用连线编排剧情节点](docs/01-产品展示与品牌_20261126/项目展示文档_20261119/项目展示图例/大纲.png) | ![查看设定条目间的关系](docs/01-产品展示与品牌_20261126/项目展示文档_20261119/项目展示图例/设定-视觉.png) |

[查看更多界面截图](docs/01-产品展示与品牌_20261126/项目展示文档_20261119/项目展示图例/)（使用示例作品，部分画面沿用旧名称）

## 数据与备份

在「设置 → 备份与数据 → 生成备份」导出完整 JSON 快照，建议另存一份到其他设备。**恢复备份会替换当前工作区的作品和偏好**，确认前请核对预览。

写作时看顶栏保存状态。「已存到本机，作品库待同步」时可以关闭，重新打开会自动重试。若出现冲突，先关闭相关独立窗口，回书架点击冲突提示，对照两版再选择。若显示「保存失败」，请保留窗口，重试保存或另存副本。

桌面版的「恍然梦」AI 助手属于实验性功能，默认关闭。启用后，使用在线模型时，相关稿件和上下文可能发送到你配置的模型服务。

## 本地开发与构建

桌面版使用 Electron、Vue 和 Vite。建议使用 Node.js 24 和 npm。首次开发时，在新克隆的仓库根目录安装依赖并启动开发版。

```sh
npm ci
npm run dev
```

开发模式使用独立的 dev 数据目录。已有开发实例时直接复用。单独运行 `npm run build` 可将前端资源构建到 `dist/`。

- [开发流程](docs/开发流程.md)涵盖代码边界、验收、提交与发布。运行验收脚本前先核对[开发实例和数据保护规则](docs/开发流程.md#51-运行时验收)。
- [DSH 插件](https://github.com/linque0/dsh-novel-studio)已[暂停开发](docs/开发流程.md#4-dsh-插件暂停开发)。桌面改动无需同步、构建或验收插件。恍然梦仅限桌面版。
- 欢迎通过 [Issues](https://github.com/linque0/novel/issues) 或 Pull Request 参与开发。报告问题时请附版本、复现步骤和预期结果，隐去私人稿件和凭据。

## 许可与致谢

本项目使用 AI 辅助开发，按 [AGPL-3.0](LICENSE) 开源。感谢 Tiptap、Pinia、Naive UI、Dexie、ECharts 和 Three.js 等开源项目。

随附的 [着色器](public/paper-shaders-LICENSE.txt)和[字体等资源](public/licenses/)适用各自的许可，包括[思源宋体](public/licenses/Noto-Serif-OFL.txt)和[霞鹜文楷](public/licenses/LXGW-WenKai-OFL.txt)。
