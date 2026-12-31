# Reverie Fiction · 空想书典

[简体中文](README.md) · English

[![GitHub release](https://img.shields.io/github/v/release/linque0/novel?label=release)](https://github.com/linque0/novel/releases) [![License](https://img.shields.io/github/license/linque0/novel)](LICENSE)

**Reverie Fiction** (formerly Novel Studio) is a desktop writing app for novelists. Draft a chapter alongside your outline, character profiles, and worldbuilding notes. Your work stays on your device by default. You can write offline without an account.

**[Download for Windows x64](https://github.com/linque0/novel/releases/latest)** · [User manual (Chinese)](docs/使用手册.md) · [Changelog](CHANGELOG.md) · [Development](#development-and-build)

Download `reverie-fiction-setup-<version>.exe` from the latest release. If you already have the app, check for updates under **Settings → Help & About** (设置 → 帮助与关于).

![Manuscript editor with chapters on the left and chapter notes on the right](docs/01-产品展示与品牌_20261126/项目展示文档_20261119/项目展示图例/正文.png)

## What you can do

- **Draft and revise** — Organize chapters into volumes and annotate selected passages. Compare chapter snapshots and preserve the current text before restoring. Choose where the chapters go when dissolving a volume.
- **Plan the story** — Switch between a text outline and a layered canvas. Connect events to track causes and foreshadowing. Browse worldbuilding notes as a tree or a relationship map. In the 幻流 theme, insert images in the text outline or worldbuilding reader, zoom in, and use the collapsible gallery to jump back to each image in context. Under **Settings → Appearance & Typography → Relationship Map Style** (设置 → 外观与排版 → 关系图样式), choose Orbit (星轨) or Crystal (琉璃) for all books or a single book. Extend events from a card port and move, duplicate or align a selection. Explore alternatives, trace characters and clues, and reuse story structures. Attach annotations, add covers or reference images, and preview a region before export.
  In development builds, enable the compact outline in Canvas Settings. Press F to focus on the canvas and Esc to return. Preview layout changes before applying them. Drag with the Container tool to group cards. Include lane headers and their lanes to create a collapsible act.
- **Develop characters and ideas** — Write biographies, map relationships, and collect snippets and images on a pinboard. Turn an idea into a chapter or a worldbuilding entry.
- **Look up details and track progress** — Type `[[` to insert a link or press `Ctrl+Shift+F` to search the book. Open reference material in separate windows and explore writing and revision trends.
- **Import and export** — Import TXT, Markdown, DOCX, PDF, or EPUB files. Preview filenames and export TXT, Markdown, or Word as a single document, chapter files, or a ZIP archive. The desktop app numbers duplicate filenames to preserve existing files.

| Outline canvas | Worldbuilding map |
| --- | --- |
| ![Plot events connected on the outline canvas](docs/01-产品展示与品牌_20261126/项目展示文档_20261119/项目展示图例/大纲.png) | ![An orbital view of related worldbuilding entries](docs/01-产品展示与品牌_20261126/项目展示文档_20261119/项目展示图例/设定-视觉.png) |

[Browse more screenshots](docs/01-产品展示与品牌_20261126/项目展示文档_20261119/项目展示图例/). These examples use a fictional project. Some show the previous app name.

## Data and backups

Use **Settings → Backup & Data → Create backup** (设置 → 备份与数据 → 生成备份) to export a full JSON snapshot. Keep a copy on another device. **Restoring a backup replaces the works and preferences in the current workspace.** Check the backup summary before confirming.

When the top bar says the draft is saved locally and library sync is pending, you can close the app. Sync resumes on the next launch. If a conflict appears, close the affected panels and use the conflict notice on the bookshelf to compare the versions. If saving fails, keep the window open and retry or save a separate copy.

The experimental AI assistant (恍然梦) is off by default. If you enable it and use an online model, the app may send relevant passages and context to your configured model provider.

## Development and build

The desktop app uses Electron, Vue, and Vite. We recommend Node.js 24 and npm. In a fresh clone, install dependencies and start the desktop app from the repository root.

```sh
npm ci
npm run dev
```

Development mode uses a separate data directory. Reuse an existing dev instance if one is running. Run `npm run build` separately to build the frontend into `dist/`.

- The [development workflow (Chinese)](docs/开发流程.md) covers architecture, testing, commits, and releases. Read the [dev instance and data protection rules](docs/开发流程.md#51-运行时验收) before running verification scripts.
- [DSH plugin](https://github.com/linque0/dsh-novel-studio) development is [on hold](docs/开发流程.md#4-dsh-插件暂停开发). Skip plugin sync, builds and testing for desktop changes. The AI assistant is desktop-only.
- Contributions are welcome through [Issues](https://github.com/linque0/novel/issues) and pull requests. Include your app version, steps to reproduce, and expected behavior. Remove private manuscript text and credentials from reports.

## License and acknowledgements

Reverie Fiction is developed with AI assistance and released under the [AGPL-3.0](LICENSE). Thanks to the maintainers of Tiptap, Pinia, Naive UI, Dexie, ECharts, Three.js, and the other open-source projects we use.

The bundled [shaders](public/paper-shaders-LICENSE.txt) and [fonts](public/licenses/) retain their own licenses. See the notices for [Noto Serif SC](public/licenses/Noto-Serif-OFL.txt) and [LXGW WenKai](public/licenses/LXGW-WenKai-OFL.txt).
