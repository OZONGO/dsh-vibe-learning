# Vibe Learning

**在 DeepSeek Harness 里，从一个真正想问的问题开始学。**

Vibe Learning 是 DeepSeek Harness（DSH）的原生学习插件：侧边栏多出一个「学习」面板，把「提问 → 图文讲解 → 追问记笔记 → 复述 → 自测 → 间隔复习」串成一条线，所有内容都留在 DSH 里。

[![npm version](https://img.shields.io/npm/v/dsh-vibe-learning.svg)](https://www.npmjs.com/package/dsh-vibe-learning)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

`DSH ^0.3.0-rc.3` · `Windows Desktop` · `中文 / English` · 无需独立服务

![Vibe Learning 首页](docs/screenshots/home.png)

## 核心体验

- **一句话开一个主题**：在「想学什么？」里写下问题，或在任意对话里输入 `/learn 一句话`。你写的这句话就是第一个问题，会立刻被显示并开始回答；后台同时准备主题的标题、范围、简述、来源和 starter 问题。
- **会画图的讲解**：回答除了文字，还能包含可交互的图块——`draw`（一张图）、`steps`（分步揭示，‹ › 或圆点翻步）、`compare`、`instance`、`formula`。
- **问这段 / 笔记 / 标记**：选中文字会弹出工具条。「问这段」会在右侧出现对齐原文的笔记卡片，可以直接在卡片里追问；卡片里看得到问答，点一下展开成整页。「标记」像荧光笔一样留下高亮。
- **地图**：一页一块，从左到右按从属关系连线：问题行、标记、由此长出的备注。点任意一项就跳回对应位置。
- **复述**：用自己的话讲一遍，模型会画出「你讲的模型」，指出漏掉或讲错的地方；满意的图可以 ★ 收进首页的「思维模型」。
- **自测**：针对一条回答生成 2–4 道选择题/简答题，逐题反馈并讲解；答错的题自动进入复习（答对不会）。
- **轻量间隔复习**：首页出现「今天回来看看」→「开始复习」，每天最多 5 条到期项目；先显示答案，再给「忘记 / 模糊 / 记得」三档评价。没有统计看板，没有连续打卡。
- **设置**：首页右上角「设置」可设新主题的默认模型和新主题的默认读取权限；每个主题里也有「设置」，可单独覆盖该主题的模型（provider / model / reasoningEffort）和读取权限。

## 截图

| 首页 | 图文讲解（分步图） |
| --- | --- |
| ![首页](docs/screenshots/home.png) | ![图文讲解](docs/screenshots/answer-steps.png) |
| **地图** | **笔记卡片** |
| ![地图](docs/screenshots/map.png) | ![笔记卡片](docs/screenshots/note-card.png) |
| **复述** | **复习** |
| ![复述](docs/screenshots/retell.png) | ![复习](docs/screenshots/review.png) |

更多截图：`docs/screenshots/`（主题「设置」`settings.png`、首页「设置」`home-settings.png`、滚动后固定的顶栏 `sticky-topbar.png`）。

## 安装

### DSH Desktop / dsh-market（推荐）

打开 DSH Desktop 的 **插件** 页，搜索 **Vibe Learning**（包名 `dsh-vibe-learning`）并安装；也可以在 [dsh-market](https://dshmarket.com/) 搜索后一键安装。安装启用后，侧边栏会出现「学习」入口（看不到就刷新一下 DSH 页面）。

### 通过 npm / dsh CLI（web 等 profile）

```bash
dsh plugin --profile web add dsh-vibe-learning
```

把 `web` 换成目标 profile 名（如 `tui`）。**DSH Desktop 的 `desktop` profile 由 Electron 应用自己管理**：请在桌面端的插件页（或 dsh-market）里安装；用 npm 安装的 `dsh` 命令会拒绝管理 `desktop` profile。

### 环境要求

- DeepSeek Harness `^0.3.0-rc.3`（`engines.dsh`），Node.js `>=24.22.3`
- 目前只在 **Windows Desktop** 的 DSH 上验证过
- 需要一个在 DSH 里已经配置好、可用的模型（默认跟随 DSH 的当前默认模型）

### 需要填哪些配置或密钥

**不用填。** 这个插件没有自己的账号、API Key 或服务器：模型调用走你已经在 DSH 里配好的模型 provider，联网也只走 DSH 自带的 `web.search` / `web.fetch`。装好就能用。

## 怎么用（30 秒版）

1. 侧边栏点 **「学习」** → 在 **「想学什么？」** 里写一句话，回车。
2. 页面立刻显示你的问题并开始回答 → 文字和分步图出来（点 ‹ › 或圆点翻步）。
3. 想深挖：选中一段 → **「问这段」** 或 **「标记」**。右边笔记卡片里可以继续追问；点卡片展开成整页。
4. 读完点 **「复述」** 用自己的话讲一遍，或 **「自测」** 做几道题。答错的题会自动进复习。
5. 以后打开首页，有到期项目就点 **「今天回来看看」**；每条只给「忘记 / 模糊 / 记得」三个按钮。
6. 想看全局，点顶上的 **「地图」**。想换模型或收放读取权限，点 **「设置」**。

顶栏（**← 学习 · 主题名 · 地图 资料 设置**）滚动时固定在上面。分步图会记住你看到了第几步：离开再进入同一页不会重置（同一次页面会话内）。

## 权限、数据与隐私

### 读取权限（每个主题单独设置）

- **仅本项目资料**（默认）：只读该主题自己的 `files/`。
- **指定文件夹**：你手动加入的文件夹路径。
- **整台电脑**：可读整个磁盘，但仍会屏蔽密钥、凭据、私钥、`.ssh` / `.aws` 等敏感位置，以及 DSH 自己的凭据文件。

读取权限只能由你在「设置」里授予或撤销，模型不能自行扩大。写文件只允许写到当前主题的 `files/` 目录。插件不运行 shell 命令、不执行代码。

### 联网

模型可以按需调用 DSH 现有的 `web.search` / `web.fetch` 工具查资料（使用你在 DSH 中配置的网络搜索 / 抓取提供方）。

### 写入与存储

数据位于 `<DSH_HOME>/data/vibe-learning/`（`DSH_HOME` 是 DSH 的数据目录，通常是 `~/.dsh`）：

| 路径 | 内容 |
| --- | --- |
| `topics/<id>/topic.json` | 一个主题：标题、范围、背景、来源、问答、自测、复习记录 |
| `topics/<id>/files/` | 该主题的「资料」文件（模型只可写这里） |
| `settings.json` | 首页「设置」保存的新主题默认模型、默认读取权限 |
| `_deleted/<时间>-<id>/` | 删除的软删除副本（可在磁盘上找回或删掉） |

除此之外不写任何地方。没有导出 / 导入。

### 模型请求与外部连接

- 背景准备、每个回答、复述反馈、自测生成与批改都会调用 **DSH 当前默认模型**（或在「设置」里为该主题指定的模型）。这会按你 DSH 模型的计费方式产生请求。
- 没有独立于 DSH 的模型调用，没有自己的后端，没有遥测或统计上报。
- 关闭或卸载插件后：不再发起模型请求，也不再显示「学习」面板；已经创建的主题仍保存在上述目录。

## 已知边界（第一版）

不做跨主题搜索；不做课程/视频；不做旧版的 tree/web/flow 图式；不做导出/导入；不给主 agent 增加学习工具。目前只支持 Windows Desktop 的 DSH。

## 开发

```text
src/host/index.js          DSH 插件入口：注册 /learn 命令，挂载远程服务
src/host/service.js        学习服务的业务方法（Remote 调用的实现）
src/host/store.js          <DSH_HOME>/data/vibe-learning 的读写
src/host/prompt.js         回答 / 准备 / 自测 / 批改提示词
src/host/agents.js         隐藏子 agent + vibe_read / vibe_search / vibe_fetch / vibe_write
src/host/permissions.js    读取权限边界
src/client/index.jsx       客户端面板（React on DSH Slot）
src/client/dictionary.js   中 / 英 UI 文案
lib/client.js              由 npm run build 生成的客户端 bundle
scripts/build-client.mjs   esbuild 打包脚本
test/core.test.mjs         node:test 纯逻辑单测
```

```bash
npm install        # 安装两个 DSH 运行时依赖
npm run build      # esbuild -> lib/client.js
npm test           # node --test（7 个单测）
npm run check      # 校验 lib/client.js 是最新构建
```

本地开发时，把该目录交给 DSH 的 plugin manager 安装（`plugin_manager` 的 `install_bundle`，target 为本目录绝对路径），或在 DSH Desktop 的插件页选择本地目录。修改客户端源码后需 `npm run build` 并刷新 DSH 页面。验证记录见 [docs/VERIFICATION.md](docs/VERIFICATION.md)。

## License

[MIT](LICENSE)

---

## English

**Vibe Learning is a native learning plugin for DeepSeek Harness (DSH).** It adds a **学习 / Learning** panel to the sidebar and brings one complete loop into DSH: ask a question → get an illustrated explanation → ask about a passage and keep notes → retell it in your own words → take a self-test → review it later.

### What you get

- **One sentence opens a topic.** Type in 「想学什么？」 or run `/learn <a question>` in a conversation. That sentence is the first question and is answered immediately, while the topic is prepared in the background.
- **Illustrated answers** with optional `draw`, interactive `steps` (‹ › or dots), `compare`, `instance`, and `formula` blocks.
- **Ask about this + notes + highlights.** Select text to get a floating toolbar; note cards sit beside the passage they quote, hold the Q&A and a follow-up box, and expand to a full page on click.
- **Map.** One block per page, growing left to right; question rows, marks and notes are connected by lines and clickable.
- **Retell** the answer in your own words and get a corrected model drawn from it (★ saves it to the home page's mental models).
- **Self-test**: 2–4 choice/short questions per answer with per-question feedback. Wrong answers enter review automatically.
- **Light spaced review**: the home page shows 「今天回来看看」 when items are due — at most 5 a day, reveal answer first, then rate 忘记 / 模糊 / 记得.
- **Settings**: home-level defaults for new topics (model, read permission) and per-topic model overrides and read permissions.

### Install

- **DSH Desktop / dsh-market (recommended):** open the **Plugins** page in DSH Desktop, search for **Vibe Learning** (package `dsh-vibe-learning`) and install — or install it from [dsh-market](https://dshmarket.com/).
- **DSH CLI (web and other profiles):**

  ```bash
  dsh plugin --profile web add dsh-vibe-learning
  ```

  The `desktop` profile is managed by the Electron app itself — use the Desktop Plugins page or dsh-market for it.

**Requirements:** DeepSeek Harness `^0.3.0-rc.3`, Node.js `>=24.22.3`, Windows Desktop (the only platform tested so far), and a model configured in DSH. **No API keys or extra configuration are needed:** model calls use your configured DSH model provider, and web access uses DSH's own `web.search` / `web.fetch`.

### Permissions & data

Each topic has its own read permission: **this topic's files only** (default), **selected folders**, or **the whole computer** (credentials, private keys, `.ssh`/`.aws` and DSH credential files stay blocked). Only you can grant or change it in Settings. Writes go only to `topics/<id>/files/` inside `<DSH_HOME>/data/vibe-learning/`; nothing else is written. Soft-deleted topics go to `_deleted/`.

Answers, retells, self-tests and grading call your current DSH default model (or the per-topic override). There is no separate backend, no telemetry, and no model calls outside DSH. Turn the plugin off and it stops making requests; saved topics stay on disk. See the Chinese section above for the full details.

### Development

`npm install && npm run build && npm test` (7 unit tests). Source layout: `src/host/*` (DSH Host plugin, remote service, storage, prompts, permissions), `src/client/*` (React panel plus zh/en copy), generated bundle at `lib/client.js`. Verification notes: [docs/VERIFICATION.md](docs/VERIFICATION.md).

### License

[MIT](LICENSE)
