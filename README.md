# Dsh-Vibe-Learning

**在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 里，从一个真正想问的问题开始学。**

中文 | [English](README.en.md)

**dsh-vibe-learning** 是 DeepSeek Harness(DSH)的原生学习插件：侧边栏多出一个 **「学习」** 面板，把「提问 → 图文讲解 → 追问记笔记 → 复述 → 自测 → 间隔复习」串成一条线，所有内容都留在 DSH 里。

## 来源与致谢

本项目移植自 [Tasihi89/vibe-learning](https://github.com/Tasihi89/vibe-learning)（MIT License），在其基础上适配 DeepSeek Harness。原始版权归 Tasihi89 所有，详见 [LICENSE](LICENSE)。

[![npm version](https://img.shields.io/npm/v/@ozongo/dsh-vibe-learning.svg)](https://www.npmjs.com/package/@ozongo/dsh-vibe-learning)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

`DSH ^0.3.0-rc.1` · `中文 / English` · `无需独立服务`

![Vibe Learning 首页](docs/screenshots/home.png)

## 核心体验

- **一句话开一个主题**：在「想学什么？」里写下问题，或在任意对话里输入 `/learn 一句话`。你写的这句话就是第一个问题，会立刻被显示并开始回答；后台同时准备主题的标题、范围、简述和来源。
- **会画图的讲解**：回答除了文字，还能包含可交互的图块——`draw`（一张图）、`steps`（分步揭示，‹ › 或圆点翻步）、`compare`、`instance`、`formula`。
- **问这段 / 笔记 / 标记**：选中文字会弹出工具条。「问这段」会在右侧出现对齐原文的笔记卡片，可以直接在卡片里追问；卡片里看得到问答，点一下展开成整页。「标记」像荧光笔一样留下高亮。
- **地图**：一页一块，从左到右按从属关系连线：问题行、标记、由此长出的备注。点任意一项就跳回对应位置。
- **复述**：用自己的话讲一遍，模型会画出「你讲的模型」，指出漏掉或讲错的地方；满意的图可以 ★ 收进首页的「思维模型」。
- **自测**：针对一条回答生成 2–4 道选择题/简答题，逐题反馈并讲解；答错的题自动进入复习（答对不会）。
- **轻量间隔复习**：首页出现「今天回来看看」→「开始复习」，每轮最多 5 条到期项目（评完可以「再来几道」继续）；先显示答案，再给「忘记 / 模糊 / 记得」三档评价，排期由 FSRS-6 计算。不想现在复习的条目可以暂停，之后在「已暂停的复习」里恢复。没有统计看板，没有连续打卡。
- **设置**：首页右上角「设置」可设新主题的默认模型和新主题的默认读取权限；每个主题里也有「设置」，可单独覆盖该主题的模型（provider / model / reasoningEffort）和读取权限。

## 截图

| 首页 | 图文讲解（分步图） |
| --- | --- |
| ![首页](docs/screenshots/home.png) | ![图文讲解](docs/screenshots/answer-steps.png) |
| **地图** | **笔记卡片** |
| ![地图](docs/screenshots/map.png) | ![笔记卡片](docs/screenshots/note-card.png) |
| **复述** | **复习** |
| ![复述](docs/screenshots/retell.png) | ![复习](docs/screenshots/review.png) |
| **复习提醒（首页）** | **主题设置** |
| ![今天回来看看](docs/screenshots/home-review-due.png) | ![主题设置](docs/screenshots/settings.png) |

## 安装

### dsh-market 插件市场（推荐）

若安装了 dsh-market 插件，在插件市场页面搜索 **dsh-vibe-learning** 安装。安装启用后，侧边栏会出现「学习」入口。

### DSH Web/Desktop

打开 DSH Desktop 的 **插件** 页，点击添加插件，搜索 **@ozongo/dsh-vibe-learning** 并安装。

### 通过 npm / dsh CLI

安装插件：

```bash
dsh plugin --profile web add @ozongo/dsh-vibe-learning
```

更新插件：

```bash
dsh plugin --profile web update @ozongo/dsh-vibe-learning
```

把 `web` 换成目标 profile 名。

**DSH Desktop 的 `desktop` profile 由 Electron 应用自己管理**：请在桌面端的插件页（或 dsh-market）里安装；用 npm 安装的 `dsh` 命令会拒绝管理 `desktop` profile。

### 环境要求

- DeepSeek Harness `^0.3.0-rc.1`（`engines.dsh`）
- 目前只在 **Windows Desktop** 的 DSH 上验证过
- 需要一个在 DSH 里已经配置好、可用的模型（默认跟随 DSH 的当前默认模型）


## 怎么用（30 秒版）

1. 侧边栏点 **「学习」** → 在 **「想学什么？」** 里写一句话，回车。
2. 页面立刻显示你的问题并开始回答 → 文字和分步图出来（点 ‹ › 或圆点翻步）。
3. 想深挖：选中一段 → **「问这段」** 或 **「标记」**。右边笔记卡片里可以继续追问；点卡片展开成整页。
4. 读完点 **「复述」** 用自己的话讲一遍，或 **「自测」** 做几道题。答错的题会自动进复习。
5. 以后打开首页，有到期项目就点 **「今天回来看看」**；每条只给「忘记 / 模糊 / 记得」三个按钮，不想看的可以先暂停。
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

**隐藏子代理的会话日志**：每次回答、准备、自测、批改都会临时创建一个隐藏子代理。v0.2.2 起它使用内存里的会话数据，不在 `<DSH_HOME>/sessions/` 下写 `.zstd` 日志；只有旧版本（v0.2.0 / v0.2.1）或 Host 不支持内存会话时的回退路径才会留下日志。历史遗留日志位于 `<DSH_HOME>/sessions/<cwd 编码>/<sessionId>/session.v4.jsonl.zstd`，插件不会自动删除，卸载也不删。需要清理时先**完全退出 DSH**，再在仓库里运行 `pnpm run clean:legacy-sessions`（默认只预览、不删）；确认后加 `--apply` 才真正删除。`--dsh-home <dir>` 可指定数据目录，`--help` 看用法。

### 模型请求与外部连接

- 背景准备、每个回答、复述反馈、自测生成与批改都会调用 **DSH 当前默认模型**（或在「设置」里为该主题指定的模型）。这会按你 DSH 模型的计费方式产生请求。
- 关闭或卸载插件后：不再发起模型请求，也不再显示「学习」面板；已经创建的主题仍保存在上述目录。

## 开发

```text
src/host/index.js          DSH 插件入口：注册 /learn 命令，挂载远程服务
src/host/service.js        学习服务的业务方法（Remote 调用的实现）
src/host/store.js          <DSH_HOME>/data/vibe-learning 的读写
src/host/prompt.js         回答 / 准备 / 自测 / 批改提示词
src/host/agents.js         隐藏子 agent + vibe_read / vibe_search / vibe_fetch / vibe_write
src/host/permissions.js    读取权限边界
src/host/session-logs.js   历史隐藏会话日志的只读扫描与安全清理
src/client/index.jsx       客户端面板（React on DSH Slot）
src/client/dictionary.js   中 / 英 UI 文案
src/shared/view-schema.js  view kind 的 schema（VIEW_SCHEMA / viewIssue）
src/shared/parse.js        回答 JSON 行解析、answerText 与 inspectAnswer
src/shared/fsrs.js         FSRS-6 复习排期内核（纯函数）
lib/client.js              由 pnpm run build 生成的客户端 bundle
scripts/build-client.mjs   esbuild 打包脚本
scripts/bench-answers.mjs  答案质量 bench（dev only）
scripts/clean-legacy-sessions.mjs  清理历史隐藏会话日志（默认 dry-run）
bench/prompts.json         bench 的固定题
test/core.test.mjs         node:test 纯逻辑单测
test/fsrs.test.mjs         FSRS-6 对拍 ts-fsrs 5.4.0 的黄金快照与旧数据迁移
test/lifecycle.test.mjs    取消 / 终态、watchJob / watchChanges、FSRS、权限等生命周期测试
```

```bash
pnpm install       # 安装开发/测试依赖（运行时 DSH 包用 DSH 安装里的版本）
pnpm run build     # esbuild -> lib/client.js
pnpm test          # node --test（78 个单测）
pnpm run check     # 校验 lib/client.js 是最新构建
pnpm run bench -- --answers <dir>   # 答案质量 bench（离线复查；或 --model --base-url 调模型）
pnpm run clean:legacy-sessions      # 预览历史隐藏会话日志（加 --apply 才删，先退出 DSH）
```

本地开发时，把该目录交给 DSH 的 plugin manager 安装（`plugin_manager` 的 `install_bundle`，target 为本目录绝对路径），或在 DSH Desktop 的插件页选择本地目录。修改客户端源码后需 `pnpm run build` 并刷新 DSH 页面。
