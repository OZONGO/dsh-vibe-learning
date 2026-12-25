# 项目整体说明

> 本文面向第一次接触这个仓库的开发者：它是什么、用户怎么用、数据放在哪里、哪些事不做，以及仓库各目录的职责。
> 实现细节见 [架构与数据流](./architecture.md)，客户端组件与接口契约见 [组件相关](./component-api.md)，构建、测试和回归见 [开发方式、命令和回归清单](./development.md)。
> 对应版本：`0.2.3`（见 [package.json](../package.json)）。

## 1. 这是什么

**Vibe Learning 是 DeepSeek Harness（DSH）的原生学习插件。** 它往侧边栏加一个「学习」面板，把

> 提问 → 图文讲解 → 选中追问 / 标记 → 复述 → 自测 → 间隔复习

串成一条线，所有内容留在 DSH 和本机数据目录里。

| 项目 | 值 |
| --- | --- |
| npm 包名 | `@ozongo/dsh-vibe-learning` |
| 当前版本 | `0.2.3` |
| 许可 | MIT（见 [LICENSE](../LICENSE)） |
| 来源 | 移植自 [Tasihi89/vibe-learning](https://github.com/Tasihi89/vibe-learning)（MIT），原版权归 Tasihi89 所有 |
| 运行环境 | DeepSeek Harness `^0.3.0-rc.1` |
| 已验证平台 | Windows Desktop 版 DSH（其他平台未验证） |
| 界面语言 | 中文 / English |
| 独立服务 | 不需要。Host 代码跑在 DSH 进程里，页面是 DSH Web 客户端里的一个 slot |

### 与上游 `vibe-learning` 的关系

仓库里的 [`references/vibe-learning/`](../references/vibe-learning/) 是上游的原始参考实现，**只作对照，不参与构建**（已被 `.gitignore` 忽略，自带 `.git`）。本插件是把它重新做成 DSH 原生插件，不是给上游套壳：

| 上游 vibe-learning | 本插件（dsh-vibe-learning） |
| --- | --- |
| 浏览器页面 + `serve.mjs`（127.0.0.1:4178）+ `claude -p` | DSH Client 的 slot + Host 服务（typert remote）+ DSH 隐藏子 agent |
| `~/.vibe-learning/<项目>/topic.json`、`data/qa/<id>.json` | `<DSH_HOME>/data/vibe-learning/topics/<主题>/topic.json`（问答、自测、复习都在里面） |
| 单个 `settings.json` 的 `readAnywhere` 开关 | 每个主题独立 `permission`：`project` / `folders` / `computer` |
| 浏览器 `localStorage` 等页面状态 | 全部经 Host 读写磁盘；页面状态（如分步图的步数）只在当前页面会话里 |
| 回答模型写死为 Claude Code 的 Opus | 跟随 DSH 当前默认模型，或该主题「设置」里指定的 provider / model / reasoningEffort |
| 课程项目（`course` / `lesson` / `img` / `fold`）等上游字段 | 未移植，不读取也不写入 |

## 2. 学习闭环

```
首页「想学什么？」写一句话（或在任意对话里 /learn 一句话）
        │
        ▼
createTopic ──► 后台 prepare：标题 / 范围 / 底稿 / 来源（不再要求 starter 问题）
        │
        ▼
这句话就是第一个问题，立刻 ask：文字 + 图（draw / steps / compare / instance / formula）
        │
        ├── 选中回答里的一段 →「问这段」→ 右侧备注卡片（可继续追问；点开是整页；还能再长备注）
        ├── 选中文字 →「标记」（荧光笔，问题里也能标）
        ├──「复述」→ 用自己的话讲 → AI 画「你讲的模型」并纠正 → ★ 收进首页「思维模型」
        ├──「自测」→ 2–4 道选择/简答题 → 逐题反馈；答错的自动进复习
        └──「加入复习」→ 把一条回答加入复习
        │
        ▼
首页「今天回来看看」→ 开始复习 → 显示答案 → 忘记 / 模糊 / 记得（FSRS-6 排期；可暂停 / 恢复）
```

几个关键点：

- **一句话开一个主题。** 你写的那句话就是第一个问题，会立刻显示并开始回答；标题、范围、底稿、来源由另一个后台任务同时准备，写好后页面上的标题自动换掉，不用刷新（`topic.starters` 只在旧数据或模型仍返回时才有；`topic-spec.md` 已不再要求）。
- **准备状态只在内存里。** `preparing` 不落盘：服务用内存计数统计运行中的 `prepare` job，`getTopic` / `home` 等返回时现算；DSH 重启后不会永久停在「正在准备」。
- **每个回答都要画图。** 图是模型的外化：`draw` 是一张图；讲的是有先后的事就用 `steps`，一页一个变化（`data-step` / `data-say`）；另外还有 `compare`、`instance`、`formula` 三种现成格式。回答格式的完整说明在 [prompts/answer-spec.md](../prompts/answer-spec.md)。
- **笔记是一页。** `thread` 相同的一串问答组成一页；第一问带 `anchor`（从哪个回答的哪一段长出来）或 `retell`（复述哪个回答）的，就是备注页 / 复述页。首问和失败后的重试都会带草稿里的 `anchor`；同一个 thread 只有第一条带 `anchor` / `retell`。备注页里还能再选文字继续问，所以备注可以一层层嵌套。
- **没有记忆的模型 + 每次重新拼上下文。** 每次 `ask` 都新建一个隐藏子 agent，把学习者、主题、底稿、回答格式、这一页的来路、最近 5 个问答和这次的问题拼成一条提示词；回答是 JSON 行，边流边解析。隐藏子 agent 用内存 `ArraySessionData`，不写 `<DSH_HOME>/sessions/` 下的会话日志（旧版本遗留日志见 §6.1）。
- **复习是轻量的。** 没有统计看板、没有连续打卡；一轮最多 5 条到期项（评完可「再来几道」继续），只有「忘记 / 模糊 / 记得」三档，排期由 FSRS-6 计算；当前卡片可暂停，暂停的条目可在「已暂停的复习」里恢复。

## 3. 功能清单

| 功能 | 用户入口 | 说明 | 主要数据 |
| --- | --- | --- | --- |
| 新主题 + 立即回答 | 首页输入框 / 随机 3 道示例题目 / `/learn 一句话` | 建主题、带默认设置、起 `prepare` 任务，同时立刻问第一句 | `topic.json`、`pendingOpen` |
| 首页示例题目 | 首页输入框下（有主题也显示） | 100 道池每次进入 / 刷新随机抽 3 道；点击只填入输入框，不发送 | `home.starter.0–99` |
| 后台准备 | 新建主题时自动 | 生成 `title`、`scope`、`brief`、`sources`（不再要求 `starters`；旧数据 / 模型多给的仍兼容） | 同上 |
| 图文讲解 | 主题页输入框 | `text` 块 + `view` 块：`draw`、`steps`、`compare`、`instance`、`formula` | `qas[].blocks` |
| 问这段（备注） | 选中回答文字 → 工具条「问这段」 | 右侧卡片对齐引用的段落，可继续追问；点开成整页；可嵌套 | `thread`、`anchor` |
| 标记 | 选中文字 → 工具条「标记」 | 回答里是 `marks`，问题里是 `qmarks`；可取消，重叠会合并 | `marks` / `qmarks` |
| 复述 | 回答下「复述」 | 用自己的话讲；得到对比图；★ 收进首页「思维模型」（`kept` 只能由学习者点 ★ 写，模型不能写） | `retell`、`blocks[].kept` |
| 自测 | 回答下「自测」 | 2–4 道题，逐题反馈；错题自动进复习 | `quizzes`、`reviewItems` |
| 间隔复习 | 首页「今天回来看看」/ 回答下「加入复习」 | 每轮最多取 5 条到期项（`listDue` 的 limit）；FSRS-6 排期；忘记 / 模糊 / 记得 三档评价 | `reviewItems`、`reviewItems[].fsrs` |
| 暂停 / 恢复复习 | 复习页「暂停」/ 顶栏「已暂停的复习」→「恢复」 | 暂停后到期也不提醒；`active: false`；列表按 `updatedAt` 降序 | `reviewItems[].active` |
| 地图 | 主题页顶栏「地图」 | 一页一块，按层级从左到右；问题行、标记、备注都能点 | 由 `topic` 现算 |
| 资料 | 主题页顶栏「资料」 | 列出 `files/`，点击预览（Markdown 渲染，其它按纯文本） | `topics/<id>/files/` |
| 设置 | 首页右上角「设置」；主题页「设置」 | 首页设新主题默认模型 / 默认权限；主题里单独覆盖 | `settings.json`、`topic.model`、`topic.permission` |
| 目录 | 主题页左侧 | 页列表，嵌套缩进；当前页高亮；有色页带色点 | 由 `topic` 现算 |
| 待复习圆点 | 侧边栏「学习」旁 | `dueCount > 0` 时出现 | `home().dueCount` |

## 4. 界面截图

截图都在 [`docs/screenshots/`](./screenshots/)。README 里用的是一部分，下面这些记录了更完整的状态。

| 首页 | 首页「设置」弹窗 |
| --- | --- |
| ![首页](./screenshots/home.png) | ![首页设置](./screenshots/home-settings.png) |
| **图文讲解（分步图）** | **笔记卡片** |
| ![分步讲解](./screenshots/answer-steps.png) | ![笔记卡片](./screenshots/note-card.png) |
| **地图** | **地图（标记节点）** |
| ![地图](./screenshots/map.png) | ![地图标记](./screenshots/map-mark.png) |
| **复述** | **复习** |
| ![复述](./screenshots/retell.png) | ![复习](./screenshots/review.png) |
| **首页「今天回来看看」** | **主题设置** |
| ![复习提醒](./screenshots/home-review-due.png) | ![主题设置](./screenshots/settings.png) |

其他截图：

- [answer-steps-2.png](./screenshots/answer-steps-2.png)：分步图翻到后面一页
- [initial-ask-pending.png](./screenshots/initial-ask-pending.png)、[initial-ask.png](./screenshots/initial-ask.png)：首页首问进行中 / 完成
- [sticky-topbar.png](./screenshots/sticky-topbar.png)：顶栏吸顶

## 5. 核心概念

| 术语 | 含义 | 存在哪里 / 怎么认 |
| --- | --- | --- |
| 主题（topic） | 一个学习项目，一次学习会话的容器 | `topics/<id>/topic.json`，id 形如 `t...` |
| 页（page / thread） | 一串共享 `thread` 的问答。根页 `thread` 为空；备注页、复述页各有自己的 `thread` | `qas[].thread` |
| 问答（QA） | 一次提问 + 回答块 | `topic.qas[]`，id 形如 `q...` |
| 块（block） | 回答的组成：`text` / `view` / `saved` | `qas[].blocks` |
| 图块（view） | `kind` 为 `draw` / `steps` / `compare` / `instance` / `formula` 的块 | `blocks[]` |
| 锚点（anchor） | 备注的第一问引用的原文：`{ qa, start, end, text }` | `qas[].anchor` |
| 标记（mark / qmark） | 高亮范围 `{ start, end, text }`；回答里叫 `marks`，问题里叫 `qmarks` | `qas[].marks` / `qas[].qmarks` |
| 复述（retell） | 一页复述的第一问：`{ qa }` 指向被复述的回答 | `qas[].retell` |
| 思维模型（kept） | 复述页里被 ★ 收进首页的 `draw` 块：`blocks[].kept` 是收进时间。只能由学习者点 ★ 通过 `updateQA` 写；模型输出里的 `kept` 会被白名单剥离 | `home().models` |
| 自测（quiz） | 针对一条回答生成的 2–4 道题及批改结果 | `topic.quizzes[quizId]`，id 形如 `z...` |
| 复习项（reviewItem） | 一条到期要复习的东西：`kind` 是 `answer` 或 `question`；`fsrs` 存 FSRS-6 记忆状态，`active: false` 表示暂停 | `topic.reviewItems[itemId]`，id 形如 `r...` |
| FSRS-6 | 复习排期内核（`src/shared/fsrs.js`）：根据三档评分更新稳定性、难度、状态与下次到期 | `reviewItems[].fsrs` |
| 准备中（preparing） | 后台 `prepare` 任务还在跑。**不落盘**：服务内存 `prepareCounts` 现算；`topic.prepError` 仍落盘 | 内存（`prepareCounts`）、`topic.prepError` |
| 作业（job） | Host 内存里的一次异步模型调用：`prepare` / `ask` / `self-test` / `grade`；`settleJob` 唯一终态、可取消，终态最多留 50 条 | `service.jobs`，id 形如 `j...`，不落盘 |
| 隐藏子 agent | 每次模型调用临时创建的 DSH 子 agent，用完即弃；v0.2.2 起用内存 `ArraySessionData`，不落盘 | 内存（`ctx.agents.createFromData`；旧 Host 回退 `create`） |
| `pendingOpen` | Host 内存里「打开这个主题 / 面板」的一次性请求；客户端消费后调 `consumeOpen`，**消费即清** | `home().pendingOpen`，客户端按 `seq` 去重 |
| 默认设置（settings） | 新主题的默认模型、默认读取权限 | `<DSH_HOME>/data/vibe-learning/settings.json` |

## 6. 数据、权限与隐私

### 6.1 存储位置

数据根目录是 `<DSH_HOME>/data/vibe-learning/`（`DSH_HOME` 通常是 `~/.dsh`，由 `@deepseek-ai/dsh-home-paths` 的 `dshPath('data', 'vibe-learning')` 解析）。

| 路径 | 内容 |
| --- | --- |
| `topics/<id>/topic.json` | 一个主题的全部数据：标题、范围、底稿、来源、问答、自测、复习项、模型、权限 |
| `topics/<id>/files/` | 该主题的「资料」文件。**模型唯一能写的地方** |
| `settings.json` | 首页「设置」保存的新主题默认模型与默认读取权限 |
| `_deleted/<时间>-<id>/` | 删除的主题（整个目录挪过来；软删除，可手动找回；同毫秒重名时加随机后缀） |
| `_deleted/<时间>-<id>-<随机>-notes.json` | 删除的备注问答副本（`{ topicId, at, qas }`）；带随机后缀，避免同毫秒覆盖 |
| `profile.json` | 可选，手工放：`{"learner":"学习者是谁、喜欢怎么学"}`；没有就用默认的一段 |

字段级的格式见 [架构与数据流 § 数据模型](./architecture.md#5-数据模型)。

**隐藏会话日志**：v0.2.2 起隐藏子 agent 使用内存会话数据，不再往 `<DSH_HOME>/sessions/` 写 `.zstd` 日志；v0.2.0 / v0.2.1（以及 Host 不支持 `createFromData` 时的回退路径）留下的历史日志位于 `<DSH_HOME>/sessions/<cwd 编码>/<sessionId>/session.v4.jsonl.zstd`。插件不自动删除，卸载也不删；需要时先完全退出 DSH，再运行 `pnpm run clean:legacy-sessions`（默认只预览，`--apply` 才删；`--dsh-home <dir>` 指定数据目录，`--help` 看用法）。

### 6.2 读取权限（每个主题单独设置）

| 模式 | 可读范围 |
| --- | --- |
| `project`（默认，界面写「仅本项目资料」） | 只读该主题的目录 `topics/<id>/`（`files/` 与 `topic.json` 等） |
| `folders`（「指定文件夹」） | 主题目录 + 你在设置里加入的文件夹（最多 12 个，支持 `~`） |
| `computer`（「整台电脑」） | 整个磁盘，但始终屏蔽敏感位置（见下） |

- 无论哪种模式，**DSH 自己的凭据文件始终不可读**（`<DSH_HOME>` 下的 `.env*`、`.credentials.yaml` / `.yml`、`profiles/*/.env*`，以及 `credentials` / `secrets` / `tokens` / `auth` 开头的路径）；判断同时用词法路径和 realpath，并覆盖 `DSH_HOME` 的 junction / 短路径别名。
- `computer` 模式还屏蔽路径段 `.ssh`、`.gnupg`、`.aws`、`.azure`、`.kube`、`.docker`、`credentials`、`secrets`、`tokens`、`auth`、`cookies`，以及文件名像 `.env*`、`id_rsa*`、`*.pem`、`*.key`、`*.p12`、`*.pfx`、`*.jks`、`*.keystore`、含 `credential` / `secret` / `token` / `cookie` / `auth` 的文件。
- 路径校验同时比较**词法路径**与 `realpath`（允许根也取 `realpath`，文件必须存在）：`project` / `folders` 下两者都要落在允许根内，`computer` 下两者都做敏感段 / 敏感文件名检查——指向外部的 symlink 不能逃出允许根，指向密钥的 symlink 也会被拦下。
- 读取还有硬限制：单文件 ≤ 512 KiB，拒绝二进制（含 NUL 字节），超长输出截断。
- 权限**只能由学习者在设置里改**；模型没有修改权限的工具。权限在下一次 `runAgent` 时生效（每次调用都重新读主题）。

### 6.3 写入与联网

- **写入**只允许当前主题的 `files/`（`vibe_write`，且只有 `ask` 任务带这个工具）。文件名不允许 `..`、Windows 非法字符（`<>:"|?*`、控制字符）、尾随点/空格或设备保留名（`CON` / `NUL` 等），单文件 ≤ 512 KiB，`listFiles` 最多列 300 个文件，隐藏文件不列。`writeFile` 用唯一临时名 + rename 的原子写，并校验 `files/` 的 `realpath` 包含关系。
- **联网**：模型可以按需调用 DSH 现有的 `ctx.web.search` / `ctx.web.fetch`（使用你在 DSH 里配置的搜索 / 抓取提供方）。网页内容被当作不可信材料。
- **不运行 shell 命令、不执行代码**：隐藏子 agent 只拿到 `vibe_read` / `vibe_search` / `vibe_fetch`（+ `ask` 时的 `vibe_write`）四个工具，DSH 继承来的编码工具被 `tools.restrict({ allow: [] })` 隐藏。

### 6.4 模型请求与外部连接

- 后台准备、每个回答、复述反馈、自测生成与批改，都会调用**该主题指定的模型**；没指定时跟随 **DSH 当前默认模型**。费用按你在 DSH 里的模型配置计算。插件本身不保存任何 API key。
- 插件代码没有自己的遥测、账号系统或云同步；数据只在本机，以及你配置的模型提供方和模型主动调用 `web.search` / `web.fetch` 时访问的地址。
- 关闭或卸载插件后：不再发起模型请求，也不再显示「学习」面板；已经创建的主题仍保存在上述目录。

## 7. 安装与要求

### dsh-market 插件市场（推荐）

若安装了 dsh-market 插件，在插件市场页面搜索 **dsh-vibe-learning** 安装。启用后侧边栏会出现「学习」入口。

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

### 本地开发

把本目录交给 DSH 的 plugin manager 安装（`plugin_manager` 的 `install_bundle`，target 为本目录绝对路径），或在 DSH Desktop 的插件页选择本地目录。修改客户端源码后要 `pnpm run build` 并刷新 DSH 页面。完整步骤见 [开发方式、命令和回归清单](./development.md)。

## 8. 不做什么（范围边界）

- 不做跨主题搜索、导出 / 导入、统计看板、连续打卡。
- 不启动独立服务、不监听端口；不是浏览器扩展，也不是独立网页应用。
- 不运行 shell 命令、不执行代码；模型不能改权限，不能写 `files/` 以外的地方。
- 没有云端同步、账号或遥测。
- 模型没有跨请求记忆：每次调用都是新子 agent，上下文全靠 `buildAskPrompt` 现拼。
- 上游的「课程项目」相关字段与工具（`course`、`lesson`、`img`、`fold`、视频）没有移植。
- 只在 Windows Desktop 版 DSH 上验证过。

## 9. 仓库结构

| 路径 | 作用 |
| --- | --- |
| [package.json](../package.json) | 包元数据：入口、`exports`、`dsh.bundle` / `dsh.client`、engines、脚本 |
| [cordis.patch.yml](../cordis.patch.yml) | DSH 的 bundle patch：插入 `id: vibe-learning`、`name: '@ozongo/dsh-vibe-learning'` 的插件行 |
| [src/host/index.js](../src/host/index.js) | Host 入口：`name` / `inject` / `apply`，监听流、挂 remote、注册 `/learn` |
| [src/host/service.js](../src/host/service.js) | 业务核心 `VibeLearningService`：24 个远程方法（22 unary + 2 stream）、job、子 agent 调用、FSRS 复习、变更总线 |
| [src/host/store.js](../src/host/store.js) | `VibeStore`：`topic.json`、`settings.json`、`files/`、软删除、`pendingOpen`（单调 `openSeq`）、原子写、`isValidWriteName` |
| [src/host/prompt.js](../src/host/prompt.js) | 提示词拼装：`buildAskPrompt` / `buildTopicPrompt` / 自测 / 批改 |
| [src/host/agents.js](../src/host/agents.js) | 隐藏子 agent（内存会话，不落盘）与 4 个工具：`vibe_read` / `vibe_search` / `vibe_fetch` / `vibe_write` |
| [src/host/permissions.js](../src/host/permissions.js) | 读取权限边界（`readAllowed`、`isWritableFile`） |
| [src/host/remote.js](../src/host/remote.js) | `REMOTE_METHODS`（22）/ `REMOTE_STREAM_METHODS`（2）/ `ALL_REMOTE_METHODS` / `REMOTE_DESCRIPTORS` / `createClientRemoteContribution` / `mountVibeLearningRemote` |
| [src/host/session-logs.js](../src/host/session-logs.js) | 历史隐藏会话日志的只读扫描与安全清理：`isLearningHiddenSessionHeader` / `findLegacyLearningSessions` / `cleanLegacyLearningSessions` |
| [src/shared/parse.js](../src/shared/parse.js) | 回答 JSON 行解析：`scan` / `repair` / `toBlocks` / `parseAnswer` / `answerText` / `inspectAnswer` |
| [src/shared/fsrs.js](../src/shared/fsrs.js) | FSRS-6 排期内核（零依赖纯函数）：`FSRS_DEFAULT_OPTIONS` / `newReviewCard` / `scheduleReview` / `cardFromReviewItem` / `applyFsrsRating` |
| [src/shared/view-schema.js](../src/shared/view-schema.js) | view kind 的单一 schema：`VIEW_SCHEMA` / `VIEW_KINDS` / `viewIssue` |
| [src/shared/starters.js](../src/shared/starters.js) | 首页示例题目池的随机抽取：`STARTER_COUNT` / `pickStarters` |
| [src/shared/job-wait.js](../src/shared/job-wait.js) / [change-stream.js](../src/shared/change-stream.js) / [marks.js](../src/shared/marks.js) | 客户端共用纯逻辑：`waitForJob` 硬超时与轮询重试、`watchChanges` 游标、标记定位 / 合并 |
| [src/client/index.jsx](../src/client/index.jsx) | 客户端全部 React 组件与注册逻辑（单个大文件，约 2870 行） |
| [src/client/dictionary.js](../src/client/dictionary.js) | 中 / 英 UI 文案（268 个 key，两种语言一一对应；含 100 道首页示例题目） |
| [prompts/answer-spec.md](../prompts/answer-spec.md) | 回答格式（模型每次都会读到的全文） |
| [prompts/topic-spec.md](../prompts/topic-spec.md) | 开题格式（标题 / 范围 / 底稿 / 来源；不再要求 starter） |
| [locale/zh.json](../locale/zh.json)、[locale/en.json](../locale/en.json) | 插件在 DSH 插件页里的标题与描述 |
| [lib/client.js](../lib/client.js) | `pnpm run build` 生成的客户端 bundle（别手改） |
| [scripts/build-client.mjs](../scripts/build-client.mjs) | esbuild 打包脚本（`--check` 只比较） |
| [scripts/clean-legacy-sessions.mjs](../scripts/clean-legacy-sessions.mjs) | 历史隐藏会话日志清理脚本（默认 dry-run；`--apply`、`--dsh-home`、`--help`） |
| [scripts/bench-answers.mjs](../scripts/bench-answers.mjs)、[bench/prompts.json](../bench/prompts.json) | 答案质量 bench（dev only，不进 npm 包）：固定题 → 真 `buildAskPrompt` → 机械检查 → `report.md` |
| [test/core.test.mjs](../test/core.test.mjs) | 10 个 Host / 纯逻辑单测 |
| [test/client-bundle.test.mjs](../test/client-bundle.test.mjs) | 5 个 bundle、README 徽章、字典与示例题目池校验 |
| [test/view-schema.test.mjs](../test/view-schema.test.mjs) | 16 个 view schema 与 answer-spec 同步、`inspectAnswer` 诊断、白名单拷贝、`answerText`、截断 JSON、重同步与严格 XML 校验 |
| [test/fsrs.test.mjs](../test/fsrs.test.mjs) | 8 个 FSRS-6 黄金快照（对拍 ts-fsrs 5.4.0）、旧数据迁移、确定性与非法评分校验 |
| [test/lifecycle.test.mjs](../test/lifecycle.test.mjs) | 21 个取消 / 终态、隐藏子代理 UserMessage、删除备注竞态、watchJob reset / watchChanges、`pendingOpen` 单调序号、历史日志安全清理、descriptor 与 symlink / junction 权限测试 |
| [test/svg-source.test.mjs](../test/svg-source.test.mjs) / [job-wait.test.mjs](../test/job-wait.test.mjs) / [marks.test.mjs](../test/marks.test.mjs) / [change-stream.test.mjs](../test/change-stream.test.mjs) / [bench.test.mjs](../test/bench.test.mjs) | 8 + 4 + 3 + 2 + 1 个：SVG 修复与 style 清洗、job 等待硬超时 / 重试、标记定位合并、失效流游标、bench content-part |
| `docs/` | 这四篇文档 + `screenshots/` 截图 |
| [submission/](../submission/) | dsh-market 提交描述（`OZONGO__dsh-vibe-learning.yml`） |
| [references/vibe-learning/](../references/vibe-learning/) | 上游原始实现，只作参考（已 gitignore，不参与构建） |
| [references/open-intelligent-ui/](../references/open-intelligent-ui/) | ChatGPT Intelligent UI 的开源复刻，只作参考（已 gitignore，不参与构建） |
| `.tools/` | 独立的 npm 工程，只装 esbuild（已 gitignore；新克隆需自建 `.tools/package.json`，见 [开发方式 §1.2](./development.md#12-首次准备)） |

## 10. 设计取向

来自上游的设计记录（[vibe-learning/docs/design.md](../references/vibe-learning/docs/design.md)），移植时保持不变：

- **少就是好。** 加功能前先想能不能不加；不做统计看板、打卡、学习路径。
- **页面上不放操作说明。** 只留状态（正在准备、在想、在写、在查资料、已停止）；新用户怎么用写在 README。
- **每个回答都画图，图由模型自己设计。** 形式不限；文字说答案，图上的字讲图上那样东西，同一件事不讲两遍。
- **有先后的事，一步步翻。** 一页一个变化；话写在图里、挨着那个变化；翻到最后就是完整讲解。
- **真术语 + 大白话。** 不拿比喻顶替术语；图上的字写成完整句子，不写成暗号。
- **数据留本机，权限由学习者授予。** 模型不能扩大权限，不能执行命令。
- **从一个真正想问的问题开始。** 首页那句话就是第一个问题，不是「先建课程再学」。

## 11. 版本沿革

| 版本 | 变更 |
| --- | --- |
| 0.1.0 | 首个可用的 DSH 移植（初始提交） |
| 0.1.1 | 中英文 README 整理、标题调整 |
| 0.1.2 | 改用 DSH peer dependencies（`dsh-home-paths`、`dsh-tools`） |
| 0.1.3 | bundle patch 改用带 scope 的包名 |
| 0.1.4 | 客户端模块按带 scope 的包名注册（`@ozongo/dsh-vibe-learning`）；新增 bundle 校验测试 |
| 0.1.5 | 标色选项中文化并在选项前显示色块；修复输入后发送箭头不可见（浅 / 深色主题）；主题页的设置 / 资料面板固定在顶栏下方、不随滚动消失 |
| 0.2.0 | 答案质量 bench（`scripts/bench-answers.mjs`、`bench/prompts.json`、`inspectAnswer`，含 SVG / 文字合同检查与复述 `minDraw`）；view schema 单一来源（`src/shared/view-schema.js` 的 `VIEW_SCHEMA.fields` 生成进 `buildAskPrompt`）；被丢弃的 view 的原因带进 `ask` 的错误文案 |
| 0.2.2 | 学习断链修复（anchor 段落 + 首问 / 重试带草稿 anchor、`[card]` / `[retell]` 标记、`vibe_write`、不再要求 starters）；任务终态与取消闭环（`settleJob` / `commitJobResult` / AbortController、`preparing` 内存态、jobs 50 上限）；安全与渲染护栏（`sanitizeSvg` / `viewIssue` 加严、白名单拷贝、严格实体、`VlErrorBoundary`、防乱序、realpath 权限、原子写）；FSRS-6 内核与复习暂停 / 恢复；Typert `watchJob` / `watchChanges` 流式 + `consumeOpen` + 隐藏子代理不落盘会话日志（含历史日志清理脚本） |
| 0.2.3 | 修复隐藏子代理 `followup` 缺少 `id` / `role` 导致模型回合失败；修复删除备注与晚到回答竞态、`pendingOpen.seq` 重置、`watchChanges` 重连漏事件、`watchJob` 文本替换未重置、`waitForJob` 流静默不超时与轮询瞬时失败放弃、简答批改静默降级；修复 JSONL 解析误吞 / 误判、SVG 属性大小写与未加引号修复、SVG 安全 `style` 清洗与严格 XML 校验；加固 `DSH_HOME` junction 别名权限、历史会话清理只删已校验日志并流式读 zstd、Windows 非法文件名、bench content-part / 失败退出码；修复备注草稿 / 删除确认 / 标记合并 / 停止时序 / 设置缺失选项 / 复习加载乱序等客户端交互 |

## 12. 文档地图

| 文档 | 内容 |
| --- | --- |
| [项目整体说明](./project-overview.md) | 本文件：定位、功能、概念、数据与边界 |
| [架构与数据流](./architecture.md) | 模块分工、装载过程、job 与子 agent、数据模型、各条数据流、权限边界 |
| [组件相关](./component-api.md) | 客户端组件 props、`deps` / store、远程 API 契约、块渲染契约、i18n / CSS |
| [开发方式、命令和回归清单](./development.md) | 环境、构建 / 测试命令、本地安装调试、改动索引、手工回归清单、发布 |
