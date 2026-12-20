# 开发方式、命令和回归清单

> 怎么装依赖、构建、测试、本地安装到 DSH；改哪类东西要动哪些文件；以及每次改动后应该过一遍的回归清单。
> 相关：[项目整体说明](./project-overview.md)、[架构与数据流](./architecture.md)、[组件相关](./component-api.md)。

## 1. 环境与前置

### 1.1 要求

| 项 | 要求 | 说明 |
| --- | --- | --- |
| pnpm | 11.x（本仓库有 `pnpm-lock.yaml`） | 只装开发 / 测试依赖 |
| DSH | `^0.3.0-rc.1`（`engines.dsh`） | 运行时由 DSH 提供 `@deepseek-ai/dsh-home-paths`、`@deepseek-ai/dsh-tools`（peerDependencies） |
| 平台 | Windows Desktop 版 DSH | 其他平台未验证 |
| 模型 | DSH 里已配置一个可用模型 | 默认跟随 DSH 当前默认模型；没有时 `runAgent` 抛 `No default DSH model is configured` |

> 插件只声明 DSH 版本要求（`engines.dsh`）；运行时 Node.js 由 DSH 自带。
> 下面的构建 / 测试命令仍由本机 `node` 执行（开发工具前置，不是插件运行要求）；此前测试记录为 Node 26.0.0，该版本低于 DSH 对 26.x 的 26.13.1 下限，不代表 DSH 支持。

### 1.2 首次准备

```powershell
pnpm install
npm install --prefix .tools     # 只装 esbuild（0.28.2）
pnpm run build
pnpm test
pnpm run check
```

两个依赖目录要分清：

- 根 `node_modules/`（`pnpm install`）：`@deepseek-ai/dsh-home-paths`、`@deepseek-ai/dsh-tools` 的 `0.3.0-rc.4` 开发副本，供单测 import 用。**运行时**不是从这里加载，而是 DSH 安装里的版本。
- `.tools/node_modules/`：`esbuild`。它**不在** `package.json` / `pnpm-lock.yaml` 里，而是 `.tools/package.json` 这个独立 npm 工程（整个 `.tools/` 已 gitignore）。[scripts/build-client.mjs](../scripts/build-client.mjs) 用 `createRequire` 从 `<root>/.tools/node_modules/esbuild` 加载它。**只跑 `pnpm install`，`pnpm run build` 会找不到 esbuild。**

**新克隆仓库**里 `.tools/` 不存在（被 gitignore），直接 `npm install --prefix .tools` 会报 `ENOENT … .tools/package.json`。先建 `.tools/package.json`：

```json
{ "dependencies": { "esbuild": "^0.28.2" } }
```

再 `npm install --prefix .tools`（本机实测装到 esbuild 0.28.2）。当前检出的 `.tools/` 已经有这份 `package.json`、lock 和 `node_modules`。

## 2. 命令速查

| 命令 | 实际执行 | 作用 |
| --- | --- | --- |
| `pnpm install` | pnpm 安装 | 根目录 devDependencies（DSH 包） |
| `npm install --prefix .tools` | npm | 安装 esbuild（构建脚本需要；新克隆先建 `.tools/package.json`，见 §1.2） |
| `pnpm run build` | `node scripts/build-client.mjs` | 把 `src/client/index.jsx` 打成 `lib/client.js` |
| `pnpm run check` | `node scripts/build-client.mjs --check` | 内存里重新构建并和现有 `lib/client.js` **逐字节比较** |
| `pnpm test` | `node --test test/*.test.mjs` | 跑 `test/core.test.mjs` + `test/client-bundle.test.mjs` + `test/view-schema.test.mjs`（当前 21 个测试） |
| `pnpm run bench -- ...` | `node scripts/bench-answers.mjs` | 答案质量 bench（dev only，要模型或 `--answers`；见 §2.3） |

### 2.1 `pnpm run build`

- 入口 `src/client/index.jsx` → 输出 `lib/client.js`。
- esbuild 选项（[scripts/build-client.mjs](../scripts/build-client.mjs)）：`bundle: true`、`format: 'iife'`、`platform: 'browser'`、`target: ['es2022']`、`external: ['react']`、`jsxFactory: 'h'`、`jsxFragment: 'React.Fragment'`、`minify: false`、`legalComments: 'none'`。
- `lib/client.js` 是产物，**不要手改**。改客户端源码后必须重新 build；DSH 页面还要刷新（F5）才会加载新 bundle。
- `--check` 不写文件：重建后与 `lib/client.js` 比较；不一致时打印 `lib/client.js is out of date; run npm run build` 并退出 1；一致时打印 `client bundle is up to date`。

### 2.2 `pnpm test`

- Node 内置 test runner，无需装测试框架。当前 **21 个测试全部通过**（`core.test.mjs` 8 个 + `client-bundle.test.mjs` 5 个 + `view-schema.test.mjs` 8 个）。
- `test/core.test.mjs` 在文件顶部先把 `process.env.DSH_HOME` 指向 `fs.mkdtempSync(path.join(os.tmpdir(), 'vl-test-'))`，然后才 **动态 import** `store.js` / `service.js`：`VibeStore` 在构造时就调用 `dshPath('data', 'vibe-learning')` 把数据根目录定下来，所以 `DSH_HOME` 要在构造之前设好。最后一个 `cleanup` 测试删除临时目录。
- `test/client-bundle.test.mjs` 在 `vm` 里执行 `lib/client.js`，断言 `window.__ModuleLoader__.load` 拿到的 `registration.id === package.json name`、`factory` 是函数；并断言 `README.md`、`README.en.md` 都带 `img.shields.io/npm/v/<包名>` 动态版本徽章（不再校验静态版本号）；还断言中英字典 key 集合一致、9 个 `topic.color.*` 在中文里是中文色名。
- README 的开发段也写了测试数（当前 21 个）；以 `pnpm test` 的输出为准。

### 2.3 答案质量 bench（`scripts/bench-answers.mjs`）

**不是 `pnpm test` 的一部分**（要调真实模型），用来量 [prompts/answer-spec.md](../prompts/answer-spec.md) 的改动。它固定 [bench/prompts.json](../bench/prompts.json) 的 12 道题（覆盖五种 view kind、备注卡片、复述），每道题用**真的 `buildAskPrompt`**（连同 `LEARN_SYSTEM_PROMPT`）生成提示词，回答用 `inspectAnswer(text)` 机械检查。

```bash
pnpm run bench -- --model <id> --base-url https://…/v1 --key-env BENCH_API_KEY
pnpm run bench -- --answers <dir>      # 不联网，只复查保存过的 <id>.txt
```

- 只读不写 key：`--key-env` 指定读哪个环境变量（默认 `BENCH_API_KEY`）；`--base-url` 是 OpenAI-compatible 端点（自动补 `/chat/completions`）。
- 其它选项：`--only id,id`、`--out <dir>`、`--concurrency`、`--max-tokens`、`--temperature`、`--timeout`。
- 输出默认 `bench-out/<model>-<stamp>/`（已 gitignore）：`answers/<id>.txt`、`answers/<id>.json`、`report.json`、`report.md`。
- 汇总：`parseClean`（有可用块、没有 dropped）、`withView`、`kindMatched`（是否有 `expect` 指定的 kind）、`specClean`（没有 issues）、`avgChars`。`issues` 来自 `inspectAnswer`：`dropped` 的原因、`steps` 页数不在 3–7、`svg >12KB`、`svgBadXml` / `svgMissingViewBox` / `svgWidthHeight` / `svgBannedTags`、`textSentences >4`、`viewsOver2`、`minDraw`。
- 它只量**可判定的合同（格式/结构）**：不评内容正确性、教学质量或 view kind 是否合适（要人评 / 另做 LLM judge），也没有截图，测不了字号和「压字」。
- 用法：**改 `answer-spec.md` 前后跑同一份题比数字**（先记基线 → 改 → 再跑；`--answers` 可复查之前的答案）。
- `bench/prompts.json` 每条：`id` / `expect`（`draw|steps|compare|instance|formula`）/ `question` / `topic{title,scope}`；可选 `card:true`、`mode:'retell'` + `sourceQa`、`minDraw`（该题期望的最少 draw 数）。`expect` 只是提示，不当硬错。

## 3. 本地开发与调试

### 3.1 安装到 DSH

- **DSH Desktop**：插件页 → 选择本地目录（或把本目录作为本地插件添加）→ 启用。启用后侧边栏出现「学习」。
- **有 `plugin_manager` 工具时**：`install_bundle`，`target` 为本目录的绝对路径。这会改当前 profile，所有 session 生效（需用户同意）。
- **npm 安装（web 等 profile）**：`dsh plugin --profile web add @ozongo/dsh-vibe-learning`。**`desktop` profile 由 Electron 应用管理**，CLI 会拒绝；桌面端请在插件页安装。
- 插件行：`id: vibe-learning`，`name: @ozongo/dsh-vibe-learning`（见 [cordis.patch.yml](../cordis.patch.yml)）。在插件页或配置里能看到这一行。

### 3.2 改代码后怎么生效

| 改了什么 | 要做什么 |
| --- | --- |
| `src/client/**`、`src/shared/**`、`src/host/remote.js`（被客户端 import） | `pnpm run build` → 刷新 DSH 页面 |
| `src/host/**` | 让 DSH 重新加载插件（重装本地插件 / 重启 DSH；以你所用 DSH 的插件重载方式为准） |
| `prompts/answer-spec.md`、`prompts/topic-spec.md` | **重载 Host**：`prompt.js` 在模块加载时 `fs.readFileSync` 读入，运行中不会自己更新 |
| `package.json`（版本 / exports / dsh 字段） | 重装插件；版本徽章动态读 npm，改版本无需动 README（测试会检查徽章仍在） |
| `cordis.patch.yml` | 重装插件 |
| `locale/*.json` | 重装插件（插件元数据） |
| `docs/**` | 无需构建 |

### 3.3 数据与调试

- 数据目录：`<DSH_HOME>/data/vibe-learning/`（通常是 `~/.dsh`；`DSH_HOME` 环境变量可改）。结构见 [架构 § 5](./architecture.md#5-数据模型)。
- 看数据：`topics/<id>/topic.json` 是 2 空格缩进的 JSON，直接看 `qas`、`quizzes`、`reviewItems`、`preparing`、`prepError`。删掉的主题在 `_deleted/`。
- 测真实提问前，**尽量不要拿有价值的主题做实验**：可以在 DSH 里新建一个临时主题，测完用界面删掉（会进 `_deleted/`）；或者用临时的 `DSH_HOME` 启动一套隔离的 DSH。
- 客户端问题看 DSH 页面 DevTools 的 Console / Network（远程调用不走网络请求，看 Console 的异常更直接）；Host 问题看 DSH 的日志与报错。
- `pnpm run check` 是判断「页面跑的是不是最新 bundle」最快的办法。
- 改完 `lib/client.js` 后如果页面没变化：先确认 `pnpm run check` 通过，再强制刷新页面（Ctrl+F5），确认 DSH 已启用最新安装的目录。

### 3.4 调试时可以直接验证的点

| 现象 | 先看哪里 |
| --- | --- |
| 首页永远空 / 无数据 | `home()` 返回了什么；`<DSH_HOME>/data/vibe-learning/topics/` 是否有目录 |
| 标题不变 | `topic.preparing` 是否还在 true；`prepError`；2 秒轮询（`TopicView` effect）是否在跑 |
| 回答没出来 | `pollJob` 的 `status` / `error`；`statusKey` 有没有动；`job.text` 是否有内容 |
| 回答出来但没图 | 浏览器 Console 有没有 `sanitizeSvg` 解析失败；`blocks[].kind` 是否在 `VIEW_KINDS` 里 |
| 选字没有工具条 | 选区是否跨了 `.vl-answer` / `.vl-question` 根；`selectionInfo()` 是否返回 null |
| 备注卡片位置不对 | `.vl-cm[data-thread]` 是否存在（anchor 是否找得到）；右栏是否处于绝对定位（>1050px 宽） |
| 设置保存不生效 | `getSettings()` / `getTopic()` 的返回；`effectiveSelection` 是否在每次 `runAgent` 时重算 |

## 4. 代码地图与改动索引

| 想改什么 | 文件 | 注意 |
| --- | --- | --- |
| 回答格式 / 画图规则 / 复述格式 | [prompts/answer-spec.md](../prompts/answer-spec.md) | Host 启动时读入；改完要重载 Host。新增 `kind` 要同步 `src/shared/view-schema.js` 的 `VIEW_SCHEMA` 与 `ViewBlock` |
| 开题格式（标题 / 底稿 / 来源 / starter） | [prompts/topic-spec.md](../prompts/topic-spec.md) | 同上；`prepareTopicJob` 的清洗字段要对应 |
| 提示词拼装 | [src/host/prompt.js](../src/host/prompt.js) | `buildAskPrompt` 的段落顺序与开关（`retellHere` / `inRetell` / `card` / `chain`） |
| 业务方法 / job / 复习算法 | [src/host/service.js](../src/host/service.js) | 20 个远程方法都在这里；新增方法记得加到 `REMOTE_METHODS` |
| 存储、文件、软删除 | [src/host/store.js](../src/host/store.js) | `loadTopic` 的缺省兜底；`writeJsonAtomic`；`MAX_FILE` / `MAX_FILES` |
| 权限 | [src/host/permissions.js](../src/host/permissions.js) | `readAllowed`、`isWritableFile`；改完补单测 |
| 隐藏子 agent / 工具 | [src/host/agents.js](../src/host/agents.js) | 只注册 4 个工具并 `tools.restrict({ allow: [] })`；不要给继承的编码工具开口子 |
| 远程方法名 / descriptor | [src/host/remote.js](../src/host/remote.js) | `REMOTE_METHODS` 是 Host 与 Client 的单一来源；改完 `pnpm run build` |
| 客户端组件 / 交互 | [src/client/index.jsx](../src/client/index.jsx) | 单文件；props 与内部约定见 [组件相关](./component-api.md) |
| 首页示例题目（100 道池、随机 3 道） | [src/shared/starters.js](../src/shared/starters.js)、[src/client/dictionary.js](../src/client/dictionary.js) | 池是 `home.starter.0–99`（zh / en 各 100 条）；`pickStarters()` 不放回抽 3；改数量同步 `STARTER_COUNT` |
| UI 文案 | [src/client/dictionary.js](../src/client/dictionary.js) | `zh` / `en` 同时加，key 集合必须一致 |
| 样式 / 主题 | `src/client/index.jsx` 的 `CSS` 模板字符串 | 颜色用 `--vl-*` / DSH token；保持 `--accent` 等 SVG 别名 |
| 插件元数据 / 图标 | [package.json](../package.json)、[icon.svg](../icon.svg)、[locale/](../locale) | 版本徽章动态读 npm，无需手动同步 |
| 构建脚本 | [scripts/build-client.mjs](../scripts/build-client.mjs) | esbuild 来自 `.tools/node_modules` |
| 答案质量 bench | [scripts/bench-answers.mjs](../scripts/bench-answers.mjs)、[bench/prompts.json](../bench/prompts.json) | dev only、不进 `pnpm test`；改 answer-spec 前后跑同一份题比数字（§2.3） |
| 文档 | `docs/*.md` | 本目录四篇 + `screenshots/` |

新增一种 `view.kind` 的最小清单：`src/shared/view-schema.js` 的 `VIEW_SCHEMA`（`VIEW_KINDS` / `viewIssue` 从它导出，`toBlocks` 用它）→ `src/client/index.jsx` 的 `ViewBlock` 分发与新组件 → `prompts/answer-spec.md` → CSS → `test/core.test.mjs` 的解析用例 → 本目录文档。`test/view-schema.test.mjs` 会查 answer-spec 是否还同步。

## 5. 测试

### 5.1 自动测试覆盖了什么

| 测试 | 断言 |
| --- | --- |
| JSON-lines parser… | `parseAnswer` 能从夹杂文字的文本里取出 `text` 和 `draw` 块，未知 `kind`（`tree`）被丢弃；`scan` 能取对象；`toBlocks` 在无有效块时用 raw 兜底 |
| store creates, saves, reads files and soft-deletes a topic | 建主题、读写 `files/` 子路径、拒绝 `../outside.md`、软删除后 `loadTopic` 为 null 且 `_deleted/` 存在 |
| permission boundary… | `project` 模式拒绝外部路径；`folders` 模式放行所列目录；`computer` 模式仍拒绝 `.env` |
| ask saves a parsed QA; review lifecycle… | stub 掉 `runAgent`：`ask` 保存 QA；`addToReview` 去重；改 `dueAt` 后 `listDue` 返回；`rateReview('good')` 后 `dueAt` 在未来 |
| self-test generation and grading… | stub 模型输出：生成 2 题；选择题答错、简答答对 → 只为错题建 `kind: question` 的复习项 |
| ask reports the reason an invalid view block was dropped | `blocks` 为空且对象被 `viewIssue` 丢弃时，错误文案带 `: view "draw": …` 的原因 |
| home default settings apply… | `setSettings` 写入的默认模型 / 权限被下一个新主题继承；重置后新主题回 `null` / `project` |
| cleanup | 删临时 `DSH_HOME` |
| client bundle registers… | `lib/client.js` 调 `window.__ModuleLoader__.load`，`id === pkg.name`，`factory` 是函数 |
| READMEs use the dynamic npm version badge… | 两个 README 都带 `img.shields.io/npm/v/<包名>` 动态徽章（不再校验静态版本号） |
| home starter pool… | `home.starter.0–99` 在 zh / en 各有 100 条且互不重复；`pickStarters()` 抽 3 个互不相同的池内下标 |
| answer-spec documents every view kind… | answer-spec 里出现的 `"kind"` 集合 === `VIEW_KINDS`，且每种 kind 至少有一个 JSON 示例能过 `toBlocks` |
| VIEW_SCHEMA field descriptions… | `VIEW_SCHEMA.fields` 与 docs/architecture.md 的「必需 / 可选字段」表一致 |
| buildAskPrompt carries the VIEW_SCHEMA field list | `buildAskPrompt` 的 Answer format 后附有由 `VIEW_SCHEMA.fields` 生成的字段速查 |
| viewIssue reports… | `viewIssue` 对坏 view 返回可读原因（不是布尔） |
| inspectAnswer counts… | `inspectAnswer` 数出 blocks / dropped / ignored / rawFallback / byKind / `stepsOutOfRange` / `svgOver12k` / 新增的 SVG、文字合同计数 |
| inspectAnswer agrees with parseAnswer… | 纯文本 raw 兜底：`parseAnswer` 有 1 个 text block，`inspectAnswer` 的 `blocks` 也 =1、`rawFallback:true`；散落的 JSON 对象计入 `ignored` 而不是 `dropped` |
| inspectAnswer flags SVG and text contract problems… | 缺 viewBox / 有 width、height / 坏 XML / 禁用标签 / 句子 >4 都能数出来 |

### 5.2 没被自动测试覆盖的

- 真实 DSH 的装载、slot 注册、typert remote 往返（`gateway/binding-invalid` 这类问题只有真装一次才会暴露）。
- 真实模型输出（SVG 质量、JSON 行是否合法、是否按要求画 `steps`）——`scripts/bench-answers.mjs` 可以量（要模型端点或 `--answers`），但不在 `pnpm test` 里。
- 流式显示、选区工具条、备注卡片定位、地图、设置弹窗、复习页、i18n、CSS 响应式等 UI 交互。
- 权限的完整敏感文件清单（单测只覆盖了 `.env` 和一种越界）。
- 并发 / 取消竞态。

这些靠下面的手工回归清单。**改了 Host 方法、提示词或 UI 的改动，至少要在真实 DSH 里走一遍对应分区。**

### 5.3 写新测试

- 用 `node:test` + `node:assert/strict`，文件名 `test/*.test.mjs`。
- 需要存储的测试：在 **import `store.js` 之前** 设 `process.env.DSH_HOME` 到 `fs.mkdtempSync(path.join(os.tmpdir(), 'vl-test-'))`，并清理。
- 不要调用真实模型或网络：像 `core.test.mjs` 那样把 `service.runAgent` 换成 stub（返回 `{ text, sessionId, selection }`，并给 `job.text` 赋值），`ctx` 只需要 `get('agentDefaultModel')` 返回 `{ currentSelection: () => ({ provider: 'p', model: 'm' }) }`，`web: {}`。
- `createTopic` 会自动起 `prepare` job；测试里要把它的 `job.cancel` 置空或等它结束，避免 stub 竞态（见 `core.test.mjs` 的 `for (const job of service.jobs.values()) ...`）。
- 新交互 / 新校验要加对应用例；涉及解析的改 `core.test.mjs`。

## 6. 手工回归清单

> 用法：按改动范围勾选。每条都能在界面上看到结果；括号里是它背后的数据或文案。
> 准备：`pnpm run build && pnpm run check && pnpm test` 全绿；DSH 里已启用本插件并刷新过页面；有一个可用的默认模型；用一个**临时主题**做测试，完成后删掉。

### 6.1 装载与入口

- [ ] 插件页能看到 `@ozongo/dsh-vibe-learning`，启用后侧边栏出现「学习」入口（刷新页面后）
- [ ] 点「学习」进入首页：标题「Vibe Learning」、输入框「想学什么？」、右上角「设置」都在
- [ ] 有到期复习项时「学习」旁出现待复习圆点（`sidebar.panellist.trailing`，`dueCount > 0`）；没有时不出现
- [ ] 在普通对话里输入 `/learn 什么是量子纠缠？` → 创建主题并切到学习面板，立即显示问题并开始回答
- [ ] 只输入 `/learn`（不带问题）→ 只打开学习面板，不建主题

### 6.2 首页与新建主题

- [ ] 首页输入框下始终显示 3 个示例题目（零主题、已有主题都显示）；每次进入 / 刷新首页随机换一组 3 道，停留时（含 2.5 秒轮询）不换，3 道互不重复
- [ ] 点一个首页示例题目：只把题目文字填进「想学什么？」输入框并聚焦，不发送、不建主题；按 Enter 或点发送才发问
- [ ] 在「想学什么？」写一句话回车 → 立刻跳到主题页并显示这句问题（「在想…」），不是空白页
- [ ] 回答结束后 `topic.qas[0].q` 等于这句话，`blocks` 非空
- [ ] 后台 `prepare` 完成后标题换成模型起的名字，`scope` / `sources` / `starters` 出现（不刷新页面）；`topic.preparing` 变为 false
- [ ] 主题页根页空状态（尚无问答）的 starter 点击只把文字填入该页输入框，不发送
- [ ] 准备失败时主题卡片显示「准备失败」，主题页有 `prepError` 横幅
- [ ] 主题卡片显示「N 个问题」、相对时间；点卡片进入主题，`Enter` 也能进
- [ ] 「删除」要两击（5 秒内）；确认后主题从首页消失、`topics/` 里没了、`_deleted/<时间>-<id>/` 出现
- [ ] 首页「设置」：能读出 DSH 模型目录（provider / model / reasoning effort）；保存后 `settings.json` 更新；重新打开弹窗能回显；之后新建的主题 `model` / `permission` 等于默认值；已有主题不变
- [ ] 有到期项时出现「今天回来看看」→「开始复习」进入复习页
- [ ] 有 `kept` 的 `draw` 块时出现「思维模型」卡片；点击跳到对应主题 / 问答
- [ ] 每 2.5 秒的 `home()` 刷新：在别处（如 `/learn`）创建主题后，首页会自己更新

### 6.3 主题页与回答

- [ ] 顶栏滚动时吸顶（`sticky-topbar.png`）；「← 学习」回首页；点标题回根页
- [ ] 目录列出根页、备注页（按嵌套缩进）、复述组；当前页高亮；有 `color` 的页行末有色点；点击可跳转
- [ ] 顶栏「地图」「资料」「设置」都能打开；`preparing` 时有提示横幅
- [ ] 页面下滑后再点「资料」/「设置」：面板展开在按钮栏下方并随顶栏吸顶，不用滚回顶部；面板内容过高时自身可滚动
- [ ] 提问后先出现 pending 的问答与流式文本（不完整的 JSON 也能边到边渲染）；状态在「在想 / 在写 / 在查资料」间切换
- [ ] 完成后新问答出现在页尾并滚到视野内；`blocks` 里有 text 与 view（或至少 text）
- [ ] 回答中按「停止」→ 不保存新问答、toast「已停止。」、输入框可用（再问一次正常）
- [ ] 回答下按钮：复述 / 自测 / 加入复习；复述页里没有「复述」和「加入复习」
- [ ] 模型报错时显示错误、输入内容被放回输入框、可重试
- [ ] 空回答（没有可用块）→ 报 `The model returned no usable answer`（有被丢弃的对象时带 `: view "draw": …` 原因），不写入空问答

### 6.4 图块与分步图

- [ ] `steps`：点 `←` / `→` 和圆点翻页；`data-step="n"` / `"n-m"` 正确显隐；`data-say` 当前步出现、过去步变淡、未来步隐藏；`steps[].md` 的 caption 跟着变
- [ ] 离开该页再回来，分步图停在刚才那一步（同一次页面会话内）；刷新页面后回到第 1 步
- [ ] `draw` 的 ☆ 只在复述页出现；点一下变 ★ → `blocks[i].kept` 写入 → 首页「思维模型」出现；再点取消
- [ ] `compare` 的表格列 / 行、`bottom` 正常；`instance` 的代码行号、`marks` 高亮与行注、`rows` 设置项正常；`formula` 的 tex / parts / read 正常
- [ ] `saved` 块点击打开文件预览（`.md` 渲染 Markdown，其它显示 `<pre>`）
- [ ] 含 `<script>` / `<style>` 标签 / `onclick` / 外链 `href` 的 SVG 被清理；坏引号 / 裸 `&` 的 SVG 能修好显示；id 加了 `vlN-` 前缀不串图
- [ ] 很宽或很高的 SVG 不会撑破布局（可横向滚动，`max-height: 620px`）

### 6.5 选字、标记与备注

- [ ] 在回答里选中文字 → 工具条有「问这段」「标记」；在问题里选中 → 只有「标记」
- [ ] 「标记」→ 文字变黄；再选与它重叠的一段 → 合并成一条；点已有标记 → 工具条显示「取消标记」→ 取消成功
- [ ] 「问这段」→ 右栏出现草稿备注卡片，对齐引用的那段原文；点「取消」草稿消失
- [ ] 在草稿卡片输入并发送 → 回答在卡片里流式出现（不跳页）；成功后草稿状态清除、`thread` + `anchor` 写入
- [ ] 点卡片正文 → 展开成整页（显示引用原文、「出自「…」」、颜色下拉、删除）；「出自「…」」能跳回原问答
- [ ] 在备注页里再选文字问 → 嵌套备注；目录缩进一层；地图多一列
- [ ] 删除备注要两击；连同子孙备注一起删；`_deleted/<时间>-<id>-notes.json` 出现；相关复习项 `active=false`
- [ ] 页面颜色 9 色可选；目录出现色点；地图块出现淡色底
- [ ] 标色下拉每项前有对应色块；中文界面显示中文色名（红色 / 橙色 / …），英文界面仍是英文
- [ ] 刷新后标记 / 备注 / 颜色都还在；`locate` 在原文被改过后能按 `text` 找回

### 6.6 复述与思维模型

- [ ] 点「复述」→ 进入新复述页（标题「复述「…」」）；页面不显示原回答，有「看原回答」链接
- [ ] 输入自己的话 → 得到「你讲的模型」+ 改对的模型等图（按 `answer-spec.md` 的复述段）
- [ ] 复述页的 `draw` 图点 ☆ → ★；首页「思维模型」出现；再点取消
- [ ] 目录里出现「复述」组；已复述过的回答再点「复述」→ 打开已有的那一页
- [ ] 复述页里继续追问可用（`thread` 仍带 `retell`）；「看原回答」回到源问答

### 6.7 自测

- [ ] 点「自测」→ 自动生成 2–4 题（生成中显示「在想 / 在写」）；失败提示「没能生成自测题。」
- [ ] 有没答的题就提交 → toast「请先回答所有题目。」
- [ ] 提交 → 批改（简答题走模型）→ 逐题「答对了 / 答错了」+ feedback；简答错题显示参考答案
- [ ] 错题进入 `reviewItems`（`kind: question`、`dueAt` 约 +1 天）；答对的不进；重复提交不重复建
- [ ] 「再考一次」生成新 quiz；「收起」关闭面板

### 6.8 复习

- [ ] 「加入复习」→ toast「已加入复习。」，按钮变「已加入复习」并禁用；再调一次不重复（`created: false`）
- [ ] 到期后首页出现「今天回来看看」+ 侧边栏圆点；点「开始复习」进入复习页
- [ ] 每题先显示问题，不显示答案；点「显示答案」才出现（answer 型渲染整个回答块；question 型显示答案 + 解释）
- [ ] 三档：忘记 → interval 1 / ease −0.2；模糊 → interval×1.5 / ease −0.05；记得 → interval×ease（3–60）/ ease +0.05；ease 限制在 1.3–3
- [ ] 一轮最多 5 条（`listDue({limit:5})`），按 `dueAt` 升序；评完显示「这组复习完了。」/「再来几道」/ 回首页
- [ ] 没有到期项时显示「现在没有到期的复习。」

### 6.9 地图

- [ ] 打开地图：按层级分列（根页、备注页、标记节点），块内是问题行；空主题显示「还没有问题。」
- [ ] 点块头 → 该页；点问题行 → 该问答；点标记节点 → 该问答并滚到对应高亮
- [ ] 当前页块高亮；带颜色的页块有淡底；右键拖动可以平移
- [ ] 关闭按钮能关；地图打开时页面其他交互不被误触

### 6.10 设置、权限与资料

- [ ] 主题「设置」：模型三列（provider / model / effort）能保存；选「跟随 DSH 默认」→ `topic.model` 变 null；下一次回答用新模型
- [ ] 权限三选一保存成功（`topic.permission.mode`）；`folders` 模式能加 / 删文件夹、输入框回车可加；有 `pickDirectory` 时 `…` 能选目录
- [ ] 权限生效：`project` 下 `vibe_read` 读外部路径报错；`folders` 只放行所列目录；`computer` 能读别的盘，但仍拒 `.env` / `.ssh` / DSH 凭据
- [ ] 设置面板能看到 `sources` 列表（url 可点，path 为文本，带 note）
- [ ] 「资料」列出 `files/` 的文件名与 KB 数；点击能预览；没有文件有提示；空文件 / 大文件错误有提示
- [ ] 改主题设置只影响这个主题；改首页默认只影响之后新建的主题

### 6.11 国际化、主题与响应式

- [ ] 切 DSH 语言为 English：按钮 / 提示 / 状态都是英文，没有残留中文 UI 文案（内容不算）
- [ ] 深色、浅色主题下文字、按钮、输入框都看得清（`--vl-*` 映射；primary 按钮用 `--vl-bg` 作前景）
- [ ] 深色 / 浅色主题下，首页输入框和主题追问输入框输入文字后，发送按钮的箭头都清晰可见（启用时 `--vl-bg` 前景压在 `--vl-accent` 底上；空输入禁用时仍可见）
- [ ] 面板宽度 ≤ 1050px：右栏落到正文下方（卡片不再绝对定位）；≤ 760px：单列、目录隐藏
- [ ] `prefers-reduced-motion` 下没有过渡动画

### 6.12 生命周期

- [ ] 刷新 DSH 页面：主题、设置、资料都还在；分步图步数回到第 1 步（预期，`stepMemory` 不持久化）
- [ ] 重启 DSH：历史主题、quizzes、reviewItems 正常；进行中的 job 和 `pendingOpen` 丢失（预期）
- [ ] 关闭 / 卸载插件后：不再显示「学习」面板，不再有模型请求；数据目录仍在
- [ ] 再次启用插件后：数据恢复可见

### 6.13 改动 → 至少跑哪些

| 改了 | 至少回归 |
| --- | --- |
| 纯文案 / 样式 | 6.11 + 相关页面 |
| `src/client/index.jsx` 的块渲染 / steps | 6.4 |
| 选字 / 标记 / 备注 / 复述 | 6.5、6.6 |
| `service.js` 的 job / ask / prompt | 6.2、6.3、6.4 |
| 自测 / 复习算法 | 6.7、6.8 |
| `permissions.js` / 设置 | 6.10 + `pnpm test` |
| `store.js` / 数据字段 | 6.2、6.12 + `pnpm test` |
| `remote.js` / 新增远程方法 | 6.1 装载 + 用到它的那一节 |
| 任何提交 | `pnpm run check`、`pnpm test`、6.1 前两条 |

**每次提交前的最小集合**：`pnpm run build` → `pnpm run check` → `pnpm test`（21/21）→ 装进 DSH 后走一遍 6.1 和改动对应的那一节。

**回归记录模板**（可写进 PR 描述）：

```text
日期 / 版本 / DSH 版本 / profile / 模型：
自动：pnpm run check ✓  pnpm test 21/21 ✓
手工：6.1 ✓  6.2 ✓  …（未跑的分区写原因）
备注：
```

## 7. 提交与发布

### 7.1 提交前

1. `pnpm run build`（改了客户端才需要）。
2. `pnpm run check`。
3. `pnpm test`（21/21）。
4. 按 § 6 走对应回归。
5. 检查 `git status`：不要提交 `.tmp/`、`test/.tmp/`、`.tools/`、`node_modules/`、`references/`（都已 gitignore）；不要把用户真实数据或个人信息带进提交。
6. 提交说明写清改了什么；设计决定写进文档。

### 7.2 版本号与 README 徽章

版本徽章用 `img.shields.io/npm/v/<包名>` 动态读取 npm 的最新发布版本，不需要随版本手动改 README。两个 README 都要保留这条徽章（`test/client-bundle.test.mjs` 会断言）。

发布新版本时：

1. 改 [package.json](../package.json) 的 `version`；
2. `pnpm run build` + `pnpm run check` + `pnpm test`（会自动校验徽章仍在）。

`package.json` 的 `files` 会把 `src`、`lib`、`prompts`、`locale`、`docs`、`cordis.patch.yml`、`icon.svg`、两个 README 和 `LICENSE` 打进 npm 包；`docs/screenshots` 在 `docs` 下也会带上。`submission/OZONGO__dsh-vibe-learning.yml` 是 dsh-market 的提交描述（英文 / 中文简介、category: tools、仓库 URL）。

### 7.3 本地 git

- 只做本地提交；推送前问用户。
- `references/` 下的 `vibe-learning/`（上游参考实现）和 `open-intelligent-ui/`（ChatGPT Intelligent UI 的开源复刻）只作参考，已被 `.gitignore` 忽略，不参与提交与构建。

## 8. 维护约定

- **加功能前先问**（上游原则）：少就是好；页面上不放操作说明，只留状态。
- **改数据字段**：同步 `store.loadTopic` 的兜底、服务、客户端与 [架构 § 5](./architecture.md#5-数据模型)。不写迁移代码时，至少保证旧数据能读。
- **不要动用户数据**：测试用临时主题 / 临时 `DSH_HOME`；要重画已有回答，先备份主题目录；不要删 `_deleted/`。
- **提示词是行为的一部分**：回答质量 / 画图质量的调整优先改 `prompts/answer-spec.md`，不要先改代码。
- **新增文案必须中英同步**（`dictionary.js` 两个字典 key 集合一致）。
- **文档跟着代码走**：`docs/` 四篇与 `docs/screenshots/` 是仓库的一部分（也会进 npm 包），改了行为就改文档。
- 依赖版本：`@deepseek-ai/dsh-home-paths`、`@deepseek-ai/dsh-tools` 的 `devDependencies` 钉在 `0.3.0-rc.4`，`peerDependencies` 用 `^0.3.0-rc.1`；升级 DSH 时两边一起看。

## 9. 常见问题与坑

| 症状 | 原因 / 处理 |
| --- | --- |
| `lib/client.js is out of date; run npm run build` | 源码比 bundle 新；`pnpm run build` 后重试 |
| `Cannot find module … .tools/node_modules/esbuild` | 没装 `.tools` 的 esbuild：新克隆先建 `.tools/package.json`（见 §1.2）再 `npm install --prefix .tools` |
| 安装后侧边栏没有「学习」 | 刷新 DSH 页面；确认插件已启用、bundle 是最新（`pnpm run check`）；确认 bundle 的 `id` 等于 `package.json` 的 `name`（测试会查） |
| 第一次远程调用报 `gateway/binding-invalid` | `VibeLearningService` 构造里少了 `this.typertRemote = { service: this, serviceKey: 'vibeLearning', namespace: 'vibeLearning' }` |
| `Learning service is not ready` | 客户端 `remote.vibeLearning` 还没挂上：`ctx.remote.$mount(createRemoteContribution())` 是否 await、`ctx.inject([... 'remote.vibeLearning' ...])` 是否写对 |
| `No default DSH model is configured` | DSH 没有当前默认模型；在 DSH 里配置，或在主题设置里指定 provider / model |
| 面板有内容但没样式 | `MainPanel` 外层是否还有 `className="vl-root"`；`installStyles` 是否执行；样式 `<style id="vl-styles">` 是否在 head |
| `The model returned no usable answer` | 模型没按 JSON 行输出；看 `job.text` 原文，调 `answer-spec.md` 或换模型 / reasoning effort |
| `The model did not return enough valid self-test questions` | 自测清洗后有效题 < 2（`kind` 不是 choice/short、缺 prompt/answer、选择题 answer 不在 choices 里等） |
| `The learning agent ended with: …` | 子 agent 的 `turn/end` 不是 completed（模型错误 / aborted）；看 DSH 日志 |
| 改了 `answer-spec.md` 没生效 | 它只在 Host 模块加载时读一次；重载 Host / 重启 DSH |
| 模型目录是空的 | `modelsApi().catalog()` 失败或 DSH 没配模型；组件会兜底 `{groups: []}` |
| 刷新页面又跳回上次 `/learn` 的主题 | `pendingOpen` 消费后不清除，客户端 `lastOpenSeq` 在内存里；刷新后归零会再消费一次（首问不会重复发，有 `asked` 判断） |
| 点「停止」偶尔没停下 | 在隐藏子 agent 还没创建好时取消的竞态：`job.cancel` 还没赋值，只置了 `cancelled`。正常（子 agent 已创建）能停 |
| 输入文字后发送按钮只剩一块纯色、箭头看不见，或主按钮白底白字 | 表单重置必须用低优先级的 `.vl-root :where(button, textarea, input, select) { color: inherit }`，不要用 `.vl-root button`；主按钮前景是 `--vl-bg`、底色是 `--vl-accent`（`.vl-root .vl-btn.primary` / `.vl-root .vl-round-send`） |
| 下滑后点「资料 / 设置」看不到面板 | 面板必须放在 `.vl-topic-header`（sticky）里、紧跟 `.vl-topic-topbar`，不要放回 `.vl-topic-grid` 前面的普通文档流 |
| 改 `package.json` 的包名后客户端加载不了 | `lib/client.js` 的 `id` 必须等于包名；`cordis.patch.yml` 的 `name` 也要改；改完 build + 重装 |
| `pnpm test` 的 README 徽章测试失败 | 两个 README 丢了 `img.shields.io/npm/v/<包名>` 动态版本徽章（被删或改回静态徽章） |
| 在 `desktop` profile 上 `dsh plugin add` 被拒 | 桌面 profile 由 Electron 管理；用桌面插件页或 dsh-market |
| 主题没出现在首页 | 看 `topics/` 是否有目录、`topic.json` 是否能 `JSON.parse`、id 是否符合 `^[a-zA-Z0-9_-]{1,80}$` |
