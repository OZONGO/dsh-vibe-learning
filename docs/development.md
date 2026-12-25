# 开发方式、命令和回归清单

> 怎么装依赖、构建、测试、本地安装到 DSH；改哪类东西要动哪些文件；以及每次改动后应该过一遍的回归清单。
> 相关：[项目整体说明](./project-overview.md)、[架构与数据流](./architecture.md)、[组件相关](./component-api.md)。

## 1. 环境与前置

### 1.1 要求

| 项 | 要求 | 说明 |
| --- | --- | --- |
| pnpm | 11.x（本仓库有 `pnpm-lock.yaml`） | 只装开发 / 测试依赖 |
| DSH | `^0.3.0-rc.1`（`engines.dsh`） | 运行时由 DSH 提供 `@deepseek-ai/dsh-home-paths`、`@deepseek-ai/dsh-session`、`@deepseek-ai/dsh-session-data`、`@deepseek-ai/dsh-tools`（peerDependencies） |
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

- 根 `node_modules/`（`pnpm install`）：`@deepseek-ai/dsh-home-paths`、`@deepseek-ai/dsh-session`、`@deepseek-ai/dsh-session-data`、`@deepseek-ai/dsh-tools` 的 `0.3.0-rc.4` 开发副本，供单测 import 用。**运行时**不是从这里加载，而是 DSH 安装里的版本。后两个（`dsh-session` / `dsh-session-data`）用于隐藏子代理的内存会话（`buildSessionHeader` / `checkSessionLog` / `ArraySessionData`）。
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
| `pnpm test` | `node --test test/*.test.mjs` | 跑 10 个测试文件：`core` 10 + `client-bundle` 5 + `view-schema` 16 + `fsrs` 8 + `lifecycle` 21 + `svg-source` 8 + `job-wait` 4 + `marks` 3 + `change-stream` 2 + `bench` 1（当前 78 个测试） |
| `pnpm run clean:legacy-sessions` | `node scripts/clean-legacy-sessions.mjs` | 预览 / 清理 v0.2.0 / v0.2.1（及回退模式）遗留的隐藏子代理会话日志；默认 dry-run，`--apply` 才删（先完全退出 DSH），`--dsh-home <dir>` 覆盖数据目录，`--help` 看用法 |
| `pnpm run bench -- ...` | `node scripts/bench-answers.mjs` | 答案质量 bench（dev only，要模型或 `--answers`；见 §2.3） |

### 2.1 `pnpm run build`

- 入口 `src/client/index.jsx` → 输出 `lib/client.js`。
- esbuild 选项（[scripts/build-client.mjs](../scripts/build-client.mjs)）：`bundle: true`、`format: 'iife'`、`platform: 'browser'`、`target: ['es2022']`、`external: ['react']`、`jsxFactory: 'h'`、`jsxFragment: 'React.Fragment'`、`minify: false`、`legalComments: 'none'`。
- `lib/client.js` 是产物，**不要手改**。改客户端源码后必须重新 build；DSH 页面还要刷新（F5）才会加载新 bundle。
- `--check` 不写文件：重建后与 `lib/client.js` 比较；不一致时打印 `lib/client.js is out of date; run npm run build` 并退出 1；一致时打印 `client bundle is up to date`。

### 2.2 `pnpm test`

- Node 内置 test runner，无需装测试框架。当前 **78 个测试全部通过**：`core.test.mjs` 10 个 + `client-bundle.test.mjs` 5 个 + `view-schema.test.mjs` 16 个 + `fsrs.test.mjs` 8 个 + `lifecycle.test.mjs` 21 个 + `svg-source.test.mjs` 8 个 + `job-wait.test.mjs` 4 个 + `marks.test.mjs` 3 个 + `change-stream.test.mjs` 2 个 + `bench.test.mjs` 1 个。
- `test/core.test.mjs` 在文件顶部先把 `process.env.DSH_HOME` 指向 `fs.mkdtempSync(path.join(os.tmpdir(), 'vl-test-'))`，然后才 **动态 import** `store.js` / `service.js`：`VibeStore` 在构造时就调用 `dshPath('data', 'vibe-learning')` 把数据根目录定下来，所以 `DSH_HOME` 要在构造之前设好。最后一个 `cleanup` 测试删除临时目录。另含 Windows 非法文件名拒绝、简答批改缺结果时 job 失败（不静默降级为字符串精确比对）。
- `test/client-bundle.test.mjs` 在 `vm` 里执行 `lib/client.js`，断言 `window.__ModuleLoader__.load` 拿到的 `registration.id === package.json name`、`factory` 是函数；并断言 `README.md`、`README.en.md` 都带 `img.shields.io/npm/v/<包名>` 动态版本徽章（不再校验静态版本号）；还断言中英字典 key 集合一致、9 个 `topic.color.*` 在中文里是中文色名。
- `test/view-schema.test.mjs` 16 个：answer-spec 与 `VIEW_KINDS` 同步、`VIEW_SCHEMA.fields` 与架构表逐字一致、`buildAskPrompt` 带字段速查、`viewIssue` 拒绝原因、`inspectAnswer` 诊断、raw 兜底 / 截断 JSON / 文本 salvage 的一致性、`toBlocks` 白名单剥离模型写的 `kept`、`viewIssue` 加严后的 steps / compare / instance、`answerText` 全类型投影、严格 XML 实体与根外文本检查；另有说明文字里的未闭合 `{` 后仍能解析 JSONL、普通 Markdown 的 `"steps":` 示例不误杀 raw 兜底、未加引号属性 / 标签大小写不一致 / 非法数字字符引用计入 `svgBadXml`。
- `test/fsrs.test.mjs` 8 个：默认选项；56 条 ts-fsrs 5.4.0 黄金快照（`scheduleReview` 的 10 个字段全部 `===`）；首评学习步（Good 后落在 1h 学习步而不是 3 天）；Again 的 30m 重学步与 24h 到期；JSON 往返确定性；旧数据迁移；`newReviewCard + applyFsrsRating` 确定性；非法评分 / 不支持卡片报错。
- `test/lifecycle.test.mjs` 21 个：取消 / 终态（同步认领、晚到结果不能覆盖或写库、创建中取消不 `followup`）、隐藏子代理 `followup` 消息必须带 `id` 与 `role: 'user'`、删除备注会取消在跑 `ask` 且晚到回答不能复活已删 thread（即使 job 丢了 thread 元数据也由同步提交守卫拦住）、`createHiddenAgent` 优先内存 `ArraySessionData` 并传 signal / 回退、anchor 首问提示词与只写一次、`watchJob` 文本被更长新文本替换时发 `reset: true`、`watchChanges`、`pendingOpen` 消费后序号仍递增、FSRS 评分 + `expectedDueAt` 幂等 + 暂停 / 恢复、`consumeOpen`、`updateQA` 白名单、`preparing` 自愈、历史日志只读扫描 + 只删已校验会话文件且保留 sidecar / 目录内未匹配日志、descriptor 单一来源、symlink 与 `DSH_HOME` junction 别名权限。
- `test/svg-source.test.mjs` 8 个：模型 SVG 无 xmlns 时根上补 `xmlns`（已有默认 xmlns 不动、只有 `xmlns:xlink` 也会补、大写 `XMLNS` 不算声明）；根标签属性里带引号 `>` 的扫描；`repairSvgSource` 去重复属性（首值胜、属性名区分大小写）、仍转义裸 `&` / 折坏引号、给未加引号属性补引号；注释、CDATA、引号内值不被误改；`sanitizeSvgStyle` 保留绘图样式、去掉全屏遮挡 / 外链 CSS。
- `test/job-wait.test.mjs` 4 个：`waitForJob` 在 `watchJob` 静默时硬超时并取消 Host job、流断后退回轮询并容忍一次瞬时失败、轮询连续失败达阈值后取消并报错、delta 累积与 reset/done 帧。
- `test/marks.test.mjs` 3 个：重复短语按原偏移取最近、`trimRange`、重叠标记合并（含过期偏移）。
- `test/change-stream.test.mjs` 2 个：`hello` 回放时不能提前把 `since` 推到最高序号、`hello.reset` 推进游标并要求主题刷新。
- `test/bench.test.mjs` 1 个：bench 兼容字符串与 OpenAI content-part 数组。
- README 的开发段也写了测试数（当前 78 个）；以 `pnpm test` 的输出为准。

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
- 看数据：`topics/<id>/topic.json` 是 2 空格缩进的 JSON，直接看 `qas`、`quizzes`、`reviewItems`（含 `fsrs`）、`prepError`。`preparing` **不落盘**（`loadTopic` 一律归零），运行中状态看服务内存 `prepareCounts` / `home()` / `getTopic()` 的返回。删掉的主题在 `_deleted/`。
- 隐藏子代理默认不写会话日志：v0.2.2 起走 `ctx.agents.createFromData` + 内存 `ArraySessionData`，`<DSH_HOME>/sessions/` 下没有新的 `.zstd`。旧版本 / 回退模式留下的日志用 `pnpm run clean:legacy-sessions` 查看（默认 dry-run）；`--apply` 会真删，先完全退出 DSH。
- 测真实提问前，**尽量不要拿有价值的主题做实验**：可以在 DSH 里新建一个临时主题，测完用界面删掉（会进 `_deleted/`）；或者用临时的 `DSH_HOME` 启动一套隔离的 DSH。
- 客户端问题看 DSH 页面 DevTools 的 Console / Network（远程调用不走网络请求，看 Console 的异常更直接）；Host 问题看 DSH 的日志与报错。
- `pnpm run check` 是判断「页面跑的是不是最新 bundle」最快的办法。
- 改完 `lib/client.js` 后如果页面没变化：先确认 `pnpm run check` 通过，再强制刷新页面（Ctrl+F5），确认 DSH 已启用最新安装的目录。

### 3.4 调试时可以直接验证的点

| 现象 | 先看哪里 |
| --- | --- |
| 首页永远空 / 无数据 | `home()` 返回了什么；`<DSH_HOME>/data/vibe-learning/topics/` 是否有目录 |
| 标题不变 | `home()` / `getTopic()` 返回的 `preparing` 是否还在 true（内存 `prepareCounts`）；`prepError`；有失效流时看 `subscribeTopic` 是否触发 `refreshTopic`，无流时看 `TopicView` 的 3 秒兜底轮询是否在跑 |
| 回答没出来 | `watchJob` 流有没有帧（`open` / `delta` / 终态）或退回的 `pollJob` 的 `status` / `error`；`statusKey` 有没有动；`job.text` 是否有内容；15 分钟超时会自动 `cancelJob` 并抛 `timeout` |
| 回答出来但没图 | 浏览器 Console 有没有 `sanitizeSvg` 解析失败；`blocks[].kind` 是否在 `VIEW_KINDS` 里 |
| 首页 / 主题不自动更新 | `hasChangeStream` 是否为 true；`watchChanges` 是否连上 / 重连；`publishChange` 有没有在对应方法里调用；旧 Host 无流时才会 2.5 s / 3 s 轮询 |
| 刷新又跳回上次 `/learn` 的主题 | `home().pendingOpen` 是否已被 `consumeOpen({ seq })` 清空；旧 Host 没有 `consumeOpen` 时会退回旧行为 |
| 点「停止」没停住 / 取消后仍保存 | `cancelJob` 后 `pollJob` 应立即是 `error: 'cancelled'`；看 `settleJob` / `commitJobResult` 是否只在 `running` 时认领；`runAgent` 创建前后是否检查取消 |
| 隐藏子代理又写会话日志 | Host 是否支持 `ctx.agents.createFromData` 与 `ctx.get('sessionData')`；不支持时回退 `ctx.agents.create` 会落盘；用 `clean:legacy-sessions` 预览确认 |
| 复习排期不对 / 旧数据不复习 | `reviewItems[].fsrs` 是否存在；`FSRS_DEFAULT_OPTIONS`；旧数据由 `cardFromReviewItem` 在读取时迁移；评分是否带对了 `expectedDueAt` |
| 选字没有工具条 | 选区是否跨了 `.vl-answer` / `.vl-question` 根；`selectionInfo()` 是否返回 null |
| 备注卡片位置不对 | `.vl-cm[data-thread]` 是否存在（anchor 是否找得到）；右栏是否处于绝对定位（>1050px 宽） |
| 设置保存不生效 | `getSettings()` / `getTopic()` 的返回；`effectiveSelection` 是否在每次 `runAgent` 时重算 |

## 4. 代码地图与改动索引

| 想改什么 | 文件 | 注意 |
| --- | --- | --- |
| 回答格式 / 画图规则 / 复述格式 | [prompts/answer-spec.md](../prompts/answer-spec.md) | Host 启动时读入；改完要重载 Host。新增 `kind` 要同步 `src/shared/view-schema.js` 的 `VIEW_SCHEMA` 与 `ViewBlock` |
| 开题格式（标题 / 范围 / 底稿 / 来源） | [prompts/topic-spec.md](../prompts/topic-spec.md) | 同上；**不再要求 `starters`**（`prepareTopicJob` 仍兼容解析模型多给的 `out.starters`）；清洗字段要对应 |
| 提示词拼装 | [src/host/prompt.js](../src/host/prompt.js) | `buildAskPrompt` 的段落顺序与开关（`retellHere` / `inRetell` / `selectedPassageBrief` / `card` / `chain`）；`[card]` / `[retell]` 标记与 `answer-spec.md` 对应；`chainTo` 跳过同文 anchor；`retellBrief` 的 SVG 8000 字符截断 |
| 业务方法 / job / 复习 | [src/host/service.js](../src/host/service.js) | 24 个远程方法（22 unary + 2 stream）；`settleJob` / `commitJobResult` / `cancelJobRecord` 是终态与取消的唯一入口；`watchJob` / `watchChanges`；新增方法记得加到 `REMOTE_METHODS` 或 `REMOTE_STREAM_METHODS` |
| 复习排期内核（FSRS-6） | [src/shared/fsrs.js](../src/shared/fsrs.js) | 纯函数、零依赖；`FSRS_DEFAULT_OPTIONS` / `newReviewCard` / `scheduleReview` / `cardFromReviewItem` / `applyFsrsRating`；改算法必须过 `test/fsrs.test.mjs` 的 ts-fsrs 5.4.0 黄金快照 |
| 存储、文件、软删除 | [src/host/store.js](../src/host/store.js) | `loadTopic` 的缺省兜底（含 `preparing` 归零）；`writeJsonAtomic` / `writeTextAtomic`（唯一临时名 + Windows 退避重试）；`readJson` 只收普通对象；`deleteQas` 清理孤儿 quizzes；`consumeOpen`；`MAX_FILE` / `MAX_FILES` |
| 权限 | [src/host/permissions.js](../src/host/permissions.js) | `readAllowed`（词法 + realpath 双路径校验、`isDshSecret` 双查、computer 双查）、`isWritableFile`；`store.readFile` / `writeFile` 也做 `files/` realpath 包含检查；改完补单测 |
| 隐藏子 agent / 工具 | [src/host/agents.js](../src/host/agents.js) | `createFromData` + 内存 `ArraySessionData`（不落盘），`signal` 透传；旧 Host 回退 `ctx.agents.create`；只注册 4 个工具并 `tools.restrict({ allow: [] })`，`vibe_read` 支持 `offset` / `limit`；不要给继承的编码工具开口子 |
| 历史隐藏会话日志 | [src/host/session-logs.js](../src/host/session-logs.js)、[scripts/clean-legacy-sessions.mjs](../scripts/clean-legacy-sessions.mjs) | 只读扫描 + 显式清理；只匹配 `origin:'subagent'`、无 `parentSession`、`cwd` 恰为 `topics/<topicId>` 的会话；`apply:false` 默认只统计；删除前 realpath 复核 |
| 远程方法名 / descriptor | [src/host/remote.js](../src/host/remote.js) | `REMOTE_METHODS`（22 unary）+ `REMOTE_STREAM_METHODS`（2 stream）→ `REMOTE_DESCRIPTORS` 是 Host 与 Client 的单一来源（客户端 `createClientRemoteContribution()`）；改完 `pnpm run build` |
| 客户端组件 / 交互 | [src/client/index.jsx](../src/client/index.jsx) | 单文件；props 与内部约定见 [组件相关](./component-api.md) |
| 首页示例题目（100 道池、随机 3 道） | [src/shared/starters.js](../src/shared/starters.js)、[src/client/dictionary.js](../src/client/dictionary.js) | 池是 `home.starter.0–99`（zh / en 各 100 条）；`pickStarters()` 不放回抽 3；改数量同步 `STARTER_COUNT` |
| SVG 清理与容错 | [src/shared/svg-source.js](../src/shared/svg-source.js)、`src/client/index.jsx` 的 `sanitizeSvg` | 模型 SVG 常不带 xmlns：解析前 `svgWithNamespace` 在根 `<svg>` 补 `xmlns`（小写 `xmlns` 才算声明；否则 `namespaceURI === null` 会被命名空间检查删光）；`repairSvgSource` 还转义裸 `&`、折坏引号、给未加引号属性补引号、按区分大小写的属性名去重（首值胜）；`sanitizeSvgStyle` 删除 `position/inset/z-index/background*` 等可遮挡页面的 CSS 与 `image-set(` 等外链值 |
| 客户端 job 等待 / 失效流游标 / 标记偏移 | [src/shared/job-wait.js](../src/shared/job-wait.js)、[src/shared/change-stream.js](../src/shared/change-stream.js)、[src/shared/marks.js](../src/shared/marks.js) | `waitForJob` 硬超时 + 轮询重试；`watchChanges` 只在 change 或 `hello.reset` 后推进 `since`；重复短语取离原偏移最近的匹配、重叠标记用 `mergeMarks` 合并 |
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
| fsrs：默认选项 / 黄金快照 / 首评学习步 / Again 重学步 / JSON 往返 / 旧数据迁移 / 确定性 / 非法评分 | `FSRS_DEFAULT_OPTIONS` 与 ts-fsrs 5.4.0 对齐；56 条黄金快照的 10 个字段全部 `===`；新卡 Good 后落在 1h 学习步；Again 走 30m 重学步；旧项（无 `fsrs`）迁移后保留进度；非法 rating / 坏卡片报错 |
| lifecycle：取消与终态 | `cancelJob` 同步认领 `error: 'cancelled'`；晚到的 runner 结果不能覆盖或写库；创建中取消不 `followup`；done 不能翻回 cancelled |
| lifecycle：内存隐藏会话 / 提示词 / 流 / FSRS / 白名单 / preparing / 历史日志 / descriptor / symlink | 优先 `ArraySessionData` 且透传 signal，回退 `create`；`followup` 消息带 `id` 和 `role: 'user'`；首问带 anchor 段且 anchor 只写一次；`watchJob` 文本替换发 `reset` / `watchChanges` 帧与回放；`pendingOpen` 消费后序号递增；`rateReview` 幂等 + 暂停 / 恢复；`consumeOpen` 只消费一次；`updateQA` 只切 `kept`；`preparing` 现算且取消不写 `prepError`；删除备注取消在跑 `ask` 且晚到回答不能复活；历史日志只匹配目标子代理并只删已校验会话文件；24 个 descriptor 单一来源；symlink 与 `DSH_HOME` junction 别名逃逸被拒 |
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
| toBlocks / parseAnswer strip model-written kept… | 模型自写的 `kept` 与未知字段被白名单剥离；只有已知字段进入 blocks |
| viewIssue rejects malformed compare, instance and steps… | 空 steps / 非对象 step / 缺 svg；compare 缺 name / values；instance 空 code 与空 rows 都带原因 |
| answerText projects every kind… | `text` / `steps` / `formula` / `compare` / `instance` 都进纯文本，`draw` 不含 SVG 源码 |
| parseAnswer and inspectAnswer agree on truncated JSON… | 截断 JSON 残片 → `blocks: []`、`rawFallback: false`；已有完整对象时只 salvage text 块；说明文字里的未闭合 `{` 不吞后续 JSONL；普通 Markdown 的 `"steps":` 示例不误关 raw 兜底 |
| job-wait / marks / change-stream / bench | `waitForJob` 静默硬超时并 `cancelJob`、瞬时轮询失败重试、持续失败取消；标记最近匹配与重叠合并；`hello` 不提前推进回放游标、`hello.reset` 刷新主题；bench 兼容 content-part 数组 |
| inspectAnswer checks strict XML entities… | `&nbsp;` / `&AMP;` 与根外文本 / 第二根都计入 `svgBadXml` |

### 5.2 没被自动测试覆盖的

- 真实 DSH 的装载、slot 注册、typert remote 往返（`gateway/binding-invalid` 这类问题只有真装一次才会暴露）。
- 真实 DSH 的 Typert stream 传输（`watchJob` / `watchChanges` 的断线重连、页面关闭时的取消订阅）——单测只直接调生成器。
- 真实模型输出（SVG 质量、JSON 行是否合法、是否按要求画 `steps`）——`scripts/bench-answers.mjs` 可以量（要模型端点或 `--answers`），但不在 `pnpm test` 里。
- 流式显示、选区工具条、备注卡片定位、地图、设置弹窗、复习页、i18n、CSS 响应式等 UI 交互。
- 权限的完整敏感文件清单（单测只覆盖了 `.env` 和一种越界）。

这些靠下面的手工回归清单。**改了 Host 方法、提示词或 UI 的改动，至少要在真实 DSH 里走一遍对应分区。**

### 5.3 写新测试

- 用 `node:test` + `node:assert/strict`，文件名 `test/*.test.mjs`。
- 需要存储的测试：在 **import `store.js` 之前** 设 `process.env.DSH_HOME` 到 `fs.mkdtempSync(path.join(os.tmpdir(), 'vl-test-'))`，并清理。
- 不要调用真实模型或网络：像 `core.test.mjs` 那样把 `service.runAgent` 换成 stub（返回 `{ text, sessionId, selection }`，并给 `job.text` 赋值），`ctx` 只需要 `get('agentDefaultModel')` 返回 `{ currentSelection: () => ({ provider: 'p', model: 'm' }) }`，`web: {}`。
- 测隐藏子 agent 本身（`createHiddenAgent`）时用假的 `ctx.agents.createFromData` / `ctx.agents.create` 和 `ctx.get('sessionData')`；不传真实 DSH 服务。测 `watchJob` / `watchChanges` 直接用 `for await (const frame of service.watchJob(...))` 并手动 `cancelJob` / `settleJob` 收尾。
- `createTopic` 会自动起 `prepare` job；测试里要把它的 `job.cancel` 置空或等它结束，避免 stub 竞态（见 `core.test.mjs` 的 `for (const job of service.jobs.values()) ...`）。
- 新交互 / 新校验要加对应用例；涉及解析的改 `core.test.mjs`。

## 6. 手工回归清单

> 用法：按改动范围勾选。每条都能在界面上看到结果；括号里是它背后的数据或文案。
> 准备：`pnpm run build && pnpm run check && pnpm test` 全绿；DSH 里已启用本插件并刷新过页面；有一个可用的默认模型；用一个**临时主题**做测试，完成后删掉。

### 6.1 装载与入口

- [ ] 插件页能看到 `@ozongo/dsh-vibe-learning`，启用后侧边栏出现「学习」入口（刷新页面后）
- [ ] 点「学习」进入首页：标题「Vibe Learning」、输入框「想学什么？」、右上角「设置」都在
- [ ] 有到期复习项时「学习」旁出现待复习圆点（`sidebar.panellist.trailing`，`dueCount > 0`）；没有时不出现
- [ ] 在普通对话里输入 `/learn 什么是量子纠缠？` → 创建主题并切到学习面板，立即显示问题并开始回答；消费后再输入一次 `/learn`（带或不带问题）也必须再次跳转 / 打开面板（`pendingOpen.seq` 单调递增）
- [ ] 只输入 `/learn`（不带问题）→ 只打开学习面板，不建主题

### 6.2 首页与新建主题

- [ ] 首页输入框下始终显示 3 个示例题目（零主题、已有主题都显示）；每次进入 / 刷新首页随机换一组 3 道，停留时（含后台 `home()` 刷新）不换，3 道互不重复
- [ ] 点一个首页示例题目：只把题目文字填进「想学什么？」输入框并聚焦，不发送、不建主题；按 Enter 或点发送才发问
- [ ] 在「想学什么？」写一句话回车 → 立刻跳到主题页并显示这句问题（「在想…」），不是空白页
- [ ] 回答结束后 `topic.qas[0].q` 等于这句话，`blocks` 非空
- [ ] 后台 `prepare` 完成后标题换成模型起的名字，`scope` / `sources` 出现（不刷新页面）；`home()` / `getTopic()` 的 `preparing` 现算为 false（`topic.json` 里不存这个状态）；`starters` 不再要求，旧数据 / 模型仍返回时才有
- [ ] 主题页根页空状态（尚无问答）且 `topic.starters` 非空时，starter 点击只把文字填入该页输入框，不发送；为空时不显示 starter 按钮
- [ ] 准备失败时主题卡片显示「准备失败」，主题页有 `prepError` 横幅
- [ ] 主题卡片显示「N 个问题」、相对时间；点卡片进入主题，`Enter` 也能进
- [ ] 「删除」要两击（5 秒内）；确认后主题从首页消失、`topics/` 里没了、`_deleted/<时间>-<id>/` 出现
- [ ] 首页「设置」：能读出 DSH 模型目录（provider / model / reasoning effort）；保存后 `settings.json` 更新；重新打开弹窗能回显；之后新建的主题 `model` / `permission` 等于默认值；已有主题不变
- [ ] 有到期项时出现「今天回来看看」→「开始复习」进入复习页
- [ ] 有 `kept` 的 `draw` 块时出现「思维模型」卡片；点击跳到对应主题 / 问答
- [ ] 失效推送：在别处（如 `/learn`）创建 / 删除 / 更新主题后，首页和当前主题自己更新（有 `watchChanges` 流时不再每 2.5 s 轮询；旧 Host 无流时才退回 2.5 s 轮询）
- [ ] 准备中被取消 / DSH 重启后：`preparing` 不再卡在 true，`prepError` 不出现 `cancelled`
- [ ] `/learn 一句话` 打开主题后刷新页面：不再跳回上次 `/learn` 的主题（`pendingOpen` 已被 `consumeOpen` 消费清空）

### 6.3 主题页与回答

- [ ] 顶栏滚动时吸顶（`sticky-topbar.png`）；「← 学习」回首页；点标题回根页
- [ ] 目录列出根页、备注页（按嵌套缩进）、复述组；当前页高亮；有 `color` 的页行末有色点；点击可跳转
- [ ] 顶栏「地图」「资料」「设置」都能打开；`preparing` 时有提示横幅
- [ ] 页面下滑后再点「资料」/「设置」：面板展开在按钮栏下方并随顶栏吸顶，不用滚回顶部；面板内容过高时自身可滚动
- [ ] 提问后先出现 pending 的问答与流式文本（不完整的 JSON 也能边到边渲染）；状态在「在想 / 在写 / 在查资料」间切换
- [ ] 完成后新问答出现在页尾并滚到视野内；`blocks` 里有 text 与 view（或至少 text）
- [ ] 回答中按「停止」→ 立即停止（`pollJob` 马上是 `error: 'cancelled'`）、不保存新问答、toast「已停止。」、输入框可用；在子 agent 还没创建好时按停止，或在 `ask` 还没返回 `jobId` 时按停止，也不会再 `followup` 或保存；再问一次正常
- [ ] 回答下按钮：复述 / 自测 / 加入复习；复述页里没有「复述」和「加入复习」
- [ ] 模型报错时显示错误、输入内容被放回输入框、可重试
- [ ] 空回答（没有可用块）→ 报 `The model returned no usable answer`（有被丢弃的对象时带 `: view "draw": …` 原因），不写入空问答
- [ ] 渲染异常（如人为制造坏块）时显示 `common.crash` 文案 + 重试按钮，不整页白屏；切换页面后错误状态重置

### 6.4 图块与分步图

- [ ] `steps`：点 `←` / `→` 和圆点翻页；`data-step="n"` / `"n-m"` 正确显隐；`data-say` 当前步出现、过去步变淡、未来步隐藏；`steps[].md` 的 caption 跟着变
- [ ] 离开该页再回来，分步图停在刚才那一步（同一次页面会话内）；刷新页面后回到第 1 步
- [ ] `draw` 的 ☆ 只在复述页出现；点一下变 ★ → `blocks[i].kept` 写入 → 首页「思维模型」出现；再点取消；模型自己输出 `kept` 不生效（解析时被白名单剥离）
- [ ] `compare` 的表格列 / 行、`bottom` 正常；`instance` 的代码行号、`marks` 高亮与行注、`rows` 设置项正常；`formula` 的 tex / parts / read 正常
- [ ] `saved` 块点击打开文件预览（`.md` 渲染 Markdown，其它显示 `<pre>`）
- [ ] 含 `<script>` / `<style>` / `<foreignObject>` / `<form>` / `<input>` 等禁用标签、`onclick`、`src` / `srcset`、外链 `href`、`javascript:` / `data:` / 非 `#` 的 `url(...)` / `expression(` 的 SVG 被清理；根 `<svg>` 上的 `id` 也加 `vlN-` 前缀不串图
- [ ] 坏引号 / 裸 `&` 的 SVG 能修好显示；`&nbsp;` 等非 XML 命名实体显示成字面文本（不整张图消失）；`&amp;` / `&lt;` 等正常保留；根外有文本 / 第二个根时 `inspectAnswer` 计入 `svgBadXml`
- [ ] 不带 `xmlns` 的 `<svg viewBox=…>`（模型按 answer-spec 示例的写法）能显示图；同一属性重复写（如 `data-step="2-2" data-step="2"`）也能显示（首值胜）
- [ ] 很宽或很高的 SVG 不会撑破布局（可横向滚动，`max-height: 620px`）

### 6.5 选字、标记与备注

- [ ] 在回答里选中文字 → 工具条有「问这段」「标记」；在问题里选中 → 只有「标记」
- [ ] 「标记」→ 文字变黄；再选与它重叠的一段 → 合并成一条；点已有标记 → 工具条显示「取消标记」→ 取消成功
- [ ] 「问这段」→ 右栏出现草稿备注卡片，对齐引用的那段原文；点「取消」草稿消失
- [ ] 在草稿卡片输入并发送 → 回答在卡片里流式出现（不跳页）；成功后草稿状态清除、`thread` + `anchor` 写入；失败 / 取消后草稿保留，重试仍带同一个 `anchor`（只写一次，后续追问不再重复写）
- [ ] 点卡片正文 → 展开成整页（显示引用原文、「出自「…」」、颜色下拉、删除）；「出自「…」」能跳回原问答
- [ ] 在备注页里再选文字问 → 嵌套备注；目录缩进一层；地图多一列
- [ ] 删除备注要两击；连同子孙备注一起删；`_deleted/<时间>-<id>-<随机>-notes.json` 出现；相关复习项 `active=false`，`qaId` 被删的 `quizzes` 一并消失
- [ ] `updateQA` 只接受清洗后的 `marks` / `qmarks` / `color` 和已有 `draw` 块的 `kept` 切换；手工塞 `patch.blocks` 改 svg / 文字不生效
- [ ] 页面颜色 9 色可选；目录出现色点；地图块出现淡色底
- [ ] 标色下拉每项前有对应色块；中文界面显示中文色名（红色 / 橙色 / …），英文界面仍是英文
- [ ] 刷新后标记 / 备注 / 颜色都还在；`locate` 在原文被改过后能按 `text` 找回

### 6.6 复述与思维模型

- [ ] 点「复述」→ 进入新复述页（标题「复述「…」」）；页面不显示原回答，有「看原回答」链接
- [ ] 输入自己的话 → 得到「你讲的模型」+ 改对的模型等图（按 `answer-spec.md` 的复述段）
- [ ] 复述页的 `draw` 图点 ☆ → ★；首页「思维模型」出现；再点取消
- [ ] 目录里出现「复述」组；已复述过的回答再点「复述」→ 打开已有的那一页
- [ ] 复述页里继续追问可用（`thread` 仍带 `retell`）；「看原回答」回到源问答
- [ ] 复述首问失败 / 取消后重试仍带 `retell`（`retellDraft` 保留）；成功后清掉草稿

### 6.7 自测

- [ ] 点「自测」→ 自动生成 2–4 题（生成中显示「在想 / 在写」）；失败提示「没能生成自测题。」并可点「重试」；简答批改模型没返回有效结果时整个批改 job 失败、不把答案静默判错
- [ ] 有没答的题就提交 → toast「请先回答所有题目。」
- [ ] 提交 → 批改（简答题走模型）→ 逐题「答对了 / 答错了」+ feedback；简答错题显示参考答案，选择题错题显示「正确答案: <选项文本>」；选择题的 feedback 只来自 explanation（不再带固定前缀）
- [ ] 全部答对 → toast「都答对了。」（不再说错题已加入复习）；有错 → 错题已加入复习
- [ ] 错题进入 `reviewItems`（`kind: question`、`dueAt` 约 +1 天、带 `fsrs`）；答对的不进；重复提交不重复建
- [ ] 「再考一次」生成新 quiz；「收起」关闭面板

### 6.8 复习

- [ ] 「加入复习」→ toast「已加入复习。」，按钮变「已加入复习」并禁用；再调一次不重复（`created: false`）；暂停过的同类项再次加入会重新激活（`reactivated: true`）
- [ ] 到期后首页出现「今天回来看看」+ 侧边栏圆点；点「开始复习」进入复习页
- [ ] 每题先显示问题，不显示答案；question 型选择题在揭示前就列出选项；点「显示答案」才出现（answer 型渲染整个回答块；question 型显示答案 + 解释）
- [ ] 三档用 FSRS-6 排期：忘记 / 模糊 / 记得分别对应 rating 1 / 2 / 3，写回 `fsrs`（`state`、`stability`、`difficulty`、`due` 等）、`dueAt = fsrs.due`、`interval = fsrs.scheduled_days`、`lastRating` / `lastReviewedAt`；`ease` 原值保留但不再变化；重复点击 / 重试不会二次推进（`expectedDueAt` 不匹配时 `alreadyRated: true`）
- [ ] 当前卡片「暂停」→ 该条从到期列表消失、`dueCount` 减少、`pausedCount` 增加；顶栏「已暂停的复习 (N)」列出暂停项，每条「恢复」后重新按 `dueAt` 判断是否到期；暂停项评分报 `Review item is not active`
- [ ] 旧数据（无 `fsrs` 字段）第一次评分不报错：`state=2`、`stability=clamp(interval,1,365)`、`ease` 映射成 `difficulty`、`last_review` 取 `lastReviewedAt` 否则 `dueAt − interval`
- [ ] 一轮最多 5 条（`listDue({limit:5})`），按 `dueAt` 升序；评完显示「这组复习完了。」/「再来几道」/ 回首页；`listDue` 的 `limit` 夹在 1–50
- [ ] 没有到期项时显示「现在没有到期的复习。」；没有暂停项时暂停列表显示「没有已暂停的复习项。」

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
- [ ] 重启 DSH：历史主题、quizzes、reviewItems 正常；进行中的 job 和 `pendingOpen` 丢失（预期）；准备中的主题不再永久显示「正在准备」（`preparing` 是内存态，`loadTopic` 归零）
- [ ] 旧数据（无 `fsrs` 的 `reviewItems`）能正常打开复习页，第一次评分后写回 `fsrs`
- [ ] v0.2.2 下做一轮回答 / 准备 / 自测 / 批改：`<DSH_HOME>/sessions/` 下没有新增隐藏子代理的 `.zstd` 日志（`createFromData` 路径）
- [ ] 运行 `pnpm run clean:legacy-sessions`：默认只统计、不删（dry-run）；先完全退出 DSH 再加 `--apply` 只删匹配的遗留日志；`--dsh-home <dir>` 可指向测试目录，`--help` 有用法
- [ ] 关闭 / 卸载插件后：不再显示「学习」面板，不再有模型请求；数据目录仍在
- [ ] 再次启用插件后：数据恢复可见

### 6.13 改动 → 至少跑哪些

| 改了 | 至少回归 |
| --- | --- |
| 纯文案 / 样式 | 6.11 + 相关页面 |
| `src/client/index.jsx` 的块渲染 / steps | 6.4 |
| 选字 / 标记 / 备注 / 复述 | 6.5、6.6 |
| `service.js` 的 job / ask / prompt | 6.2、6.3、6.4、6.12 |
| `src/shared/fsrs.js` / 复习算法 | 6.8 + `pnpm test`（`fsrs.test.mjs` 黄金快照） |
| 自测 / 复习 / 暂停 | 6.7、6.8 |
| `permissions.js` / 设置 | 6.10 + `pnpm test` |
| `store.js` / 数据字段 | 6.2、6.12 + `pnpm test` |
| 隐藏子代理 / 会话日志 / 清理脚本 | 6.12 + `pnpm test`（`lifecycle.test.mjs`） |
| `remote.js` / 新增远程方法 / 流式推送 | 6.1 装载 + 用到它的那一节 |
| 任何提交 | `pnpm run check`、`pnpm test`、6.1 前两条 |

**每次提交前的最小集合**：`pnpm run build` → `pnpm run check` → `pnpm test`（78/78）→ 装进 DSH 后走一遍 6.1 和改动对应的那一节。

**回归记录模板**（可写进 PR 描述）：

```text
日期 / 版本 / DSH 版本 / profile / 模型：
自动：pnpm run check ✓  pnpm test 78/78 ✓
手工：6.1 ✓  6.2 ✓  …（未跑的分区写原因）
备注：
```

## 7. 提交与发布

### 7.1 提交前

1. `pnpm run build`（改了客户端才需要）。
2. `pnpm run check`。
3. `pnpm test`（78/78）。
4. 按 § 6 走对应回归。
5. 检查 `git status`：不要提交 `.tmp/`、`test/.tmp/`、`.tools/`、`node_modules/`、`references/`（都已 gitignore）；不要把用户真实数据或个人信息带进提交。
6. 提交说明写清改了什么；设计决定写进文档。

### 7.2 版本号与 README 徽章

版本徽章用 `img.shields.io/npm/v/<包名>` 动态读取 npm 的最新发布版本，不需要随版本手动改 README。两个 README 都要保留这条徽章（`test/client-bundle.test.mjs` 会断言）。

发布新版本时：

1. 改 [package.json](../package.json) 的 `version`；
2. `pnpm run build` + `pnpm run check` + `pnpm test`（会自动校验徽章仍在）。

`package.json` 的 `files` 会把 `src`、`lib`、`prompts`、`locale`、`docs`、`cordis.patch.yml`、`icon.svg`、两个 README、`LICENSE` 和 `scripts/clean-legacy-sessions.mjs` 打进 npm 包（bench 脚本不进包）；`docs/screenshots` 在 `docs` 下也会带上。`submission/OZONGO__dsh-vibe-learning.yml` 是 dsh-market 的提交描述（英文 / 中文简介、category: tools、仓库 URL）。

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
- 依赖版本：`@deepseek-ai/dsh-home-paths`、`@deepseek-ai/dsh-session`、`@deepseek-ai/dsh-session-data`、`@deepseek-ai/dsh-tools` 的 `devDependencies` 钉在 `0.3.0-rc.4`，`peerDependencies` 用 `^0.3.0-rc.1`；升级 DSH 时两边一起看。`dsh-session` / `dsh-session-data` 用于隐藏子代理的内存 `ArraySessionData`（不落盘）。

## 9. 常见问题与坑

| 症状 | 原因 / 处理 |
| --- | --- |
| `lib/client.js is out of date; run npm run build` | 源码比 bundle 新；`pnpm run build` 后重试 |
| `Cannot find module … .tools/node_modules/esbuild` | 没装 `.tools` 的 esbuild：新克隆先建 `.tools/package.json`（见 §1.2）再 `npm install --prefix .tools` |
| 安装后侧边栏没有「学习」 | 刷新 DSH 页面；确认插件已启用、bundle 是最新（`pnpm run check`）；确认 bundle 的 `id` 等于 `package.json` 的 `name`（测试会查） |
| 第一次远程调用报 `gateway/binding-invalid` | `VibeLearningService` 构造里少了 `this.typertRemote = { service: this, serviceKey: 'vibeLearning', namespace: 'vibeLearning' }` |
| `Learning service is not ready` | 客户端 `remote.vibeLearning` 还没挂上：`ctx.remote.$mount(createClientRemoteContribution())` 是否 await、`ctx.inject([... 'remote.vibeLearning' ...])` 是否写对 |
| `No default DSH model is configured` | DSH 没有当前默认模型；在 DSH 里配置，或在主题设置里指定 provider / model |
| 面板有内容但没样式 | `MainPanel` 外层是否还有 `className="vl-root"`；`installStyles` 是否执行；样式 `<style id="vl-styles">` 是否在 head |
| `The model returned no usable answer` | 模型没按 JSON 行输出；看 `job.text` 原文，调 `answer-spec.md` 或换模型 / reasoning effort |
| `The model did not return enough valid self-test questions` | 自测清洗后有效题 < 2（`kind` 不是 choice/short、缺 prompt/answer、选择题 answer 不在 choices 里等） |
| `The learning agent ended with: …` | 子 agent 的 `turn/end` 不是 completed（模型错误 / aborted）；看 DSH 日志 |
| 改了 `answer-spec.md` 没生效 | 它只在 Host 模块加载时读一次；重载 Host / 重启 DSH |
| 模型目录是空的 | `modelsApi().catalog()` 失败或 DSH 没配模型；组件会兜底 `{groups: []}` |
| 刷新页面又跳回上次 `/learn` 的主题 | v0.2.2 已修：客户端路由后调 `consumeOpen({ seq })`，Host 匹配才清空 `pendingOpen`。若仍出现：确认 Host 有 `consumeOpen`（旧 Host 会退回旧行为）、`pendingOpen.seq` 是否被新请求覆盖 |
| 点「停止」偶尔没停下 / 取消后仍保存 | v0.2.2 已修：`cancelJobRecord` 同步 `settleJob` 并 abort；signal 透传到创建，创建后再次检查取消；`commitJobResult` 同步认领 + 落盘。排查看 `pollJob` 是否立即 `error: 'cancelled'`、子 agent 是否收到 `agent.cancel({ kind: 'user' })` |
| 重启后主题一直「正在准备」 | v0.2.2 已修：`preparing` 不落盘（`loadTopic` 归零），接口用内存 `prepareCounts` 现算；旧数据里残留的 `preparing: true` 会被忽略 |
| 复习项没有 `fsrs` / 排期仍按旧算法 | 旧数据由 `cardFromReviewItem` 在读取时迁移（`state=2`、`stability=clamp(interval,1,365)`、`ease`→`difficulty`），第一次评分后写回 `fsrs`；确认 `rateReview` 走的是 `applyFsrsRating` |
| 老 Host 没有 `watchJob` / 流断开 | `waitForJob` 自动退回 380 ms 的 `pollJob`；`watchChanges` 缺失时首页退回 2.5 s 轮询、`TopicView` 退回 3 s 兜底。**关闭流不会取消 job**，取消要调 `cancelJob`；15 分钟超时会自动取消 |
| 隐藏子代理还在写 `.zstd` 会话日志 | 检查 Host 是否支持 `ctx.agents.createFromData` / `ctx.get('sessionData')`；不支持时回退 `ctx.agents.create` 仍会落盘。历史遗留日志用 `pnpm run clean:legacy-sessions` 预览；先完全退出 DSH，`--apply` 才删；`--dsh-home <dir>` 可覆盖数据目录 |
| 输入文字后发送按钮只剩一块纯色、箭头看不见，或主按钮白底白字 | 表单重置必须用低优先级的 `.vl-root :where(button, textarea, input, select) { color: inherit }`，不要用 `.vl-root button`；主按钮前景是 `--vl-bg`、底色是 `--vl-accent`（`.vl-root .vl-btn.primary` / `.vl-root .vl-round-send`） |
| 下滑后点「资料 / 设置」看不到面板 | 面板必须放在 `.vl-topic-header`（sticky）里、紧跟 `.vl-topic-topbar`，不要放回 `.vl-topic-grid` 前面的普通文档流 |
| 改 `package.json` 的包名后客户端加载不了 | `lib/client.js` 的 `id` 必须等于包名；`cordis.patch.yml` 的 `name` 也要改；改完 build + 重装 |
| `pnpm test` 的 README 徽章测试失败 | 两个 README 丢了 `img.shields.io/npm/v/<包名>` 动态版本徽章（被删或改回静态徽章） |
| 在 `desktop` profile 上 `dsh plugin add` 被拒 | 桌面 profile 由 Electron 管理；用桌面插件页或 dsh-market |
| 主题没出现在首页 | 看 `topics/` 是否有目录、`topic.json` 是否能 `JSON.parse`、id 是否符合 `^[a-zA-Z0-9_-]{1,80}$` |
