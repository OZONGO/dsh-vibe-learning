# 验收记录（2026-12-17）

环境：Windows，DeepSeek Harness 0.3.0-rc.3（desktop profile）。插件 `dsh-vibe-learning@0.1.0` 已通过 `plugin_manager` 的 `install_bundle` 安装到当前 desktop profile，条目 `include:vibe-learning`（`fiberPhase: active`）。

## 在真实 0.3.0-rc.3 DSH 上做的交互验证

为了在不打扰已连接的桌面窗口的情况下驱动界面，验证使用了同一个 0.3.0-rc.3 的 DSH CLI，以 `dsh --profile web --patch <临时 overlay>` 启动一个隔离的 web host（无界面），再用一个临时 user-data-dir 的无头 Edge 通过 DevTools 协议操作它的 Web UI。全程读写的 `<DSH_HOME>/data/vibe-learning` 与桌面版相同，验证后测试主题已删除。

已验证（按实际走过的顺序）：

1. 侧边栏出现「学习」入口（`sidebar.panellist` 的 occupant：registrant `dsh-vibe-learning`, id `vibe-learning`, active）。点击后进入 Vibe Learning 首页，三个 starter 和「想学什么？」输入框正常。
2. 输入一个问题回车 → `createTopic` → 背景准备（模型调用）→ 标题、范围、来源、starter 出现。
3. 输入问题 → `ask` 流式回答 → 文字 + `steps` 图（SVG 可交互，下一项/圆点切换按 data-step 显隐）写入 `topic.json`。
4. 选中文字 → 浮动工具条「问这段 / 标记」→ 输入并发送 → 生成带 anchor 的笔记页 → 数据中 `anchor: {qa,start,end,text}` 正确。
5. 「复述」→ 输入自己的话 → 得到反馈 + 两张「你讲的模型」图 → 点 ☆ → `blocks[].kept` 写入 → 首页「思维模型」出现该卡。
6. 「自测」→ 生成 4 题（选择/简答）→ 故意选错 1 道并提交 → 逐题反馈 → 只有错题 `reviewItems` 多出 1 条（kind=question）。
7. 「加入复习」→ 该回答生成 kind=answer 的 reviewItem。
8. 把该条 dueAt 调为过去 → 首页出现「今天回来看看」→「开始复习」→「显示答案」→ 三档按钮「忘记 / 模糊 / 记得」→ 点「记得」→ 排期更新（rating=good, interval=3）→「这组复习完了」。
9. 「设置」（原「主题设置」）：模型 select 列出 DSH 模型目录（DeepSeek Account / Magpie…）；权限 select 三个选项可保存（改 computer 后 `topic.permission.mode=computer`，再改回 project）。
10. 「资料」：目录里放 `notes.md` 后列表出现 1 KB 的 `notes.md`，点击 readFile 弹出内容。
11. 「地图」：打开地图弹层（空主题显示「还没有问题。」）。
12. 两个主题的「删除」都需要两次点击（删除 → 确定删除），随后目录移入 `_deleted/`，`topics/` 为空，首页回 starter。
13. 在普通对话输入 `/learn 什么是量子纠缠？` → 立即创建主题、切到学习面板、准备完成后显示标题 → 说明 host 的 `/learn` 命令链和中转 `pendingOpen` 生效。

截图：`docs/screenshots/`（home、home-settings、answer-steps、answer-steps-2、retell、review、settings、home-review-due）。

## 只在代码/单测层验证的部分

- `node --test test/*.test.mjs`：7/7 通过（parse、store 读写与文件路径、permission 边界、ask/review、自测、新建主题默认设置）。
- `node scripts/build-client.mjs --check`：client bundle 已是最新。
- 模型是否真的调用 `web.search/fetch` 未单独测（工具定义用真实 `@deepseek-ai/dsh-tools` 的 `defineTool` 构造通过）。
- 桌面窗口本身（127.0.0.1:8687 那个）没有用鼠标键盘点过：Computer Use 的授权请求超时。对它的验证是 `cordis_inspect` 的 live client slot（见第 1 条）以及同一 profile 配置、同一版本 CLI 的无头 UI 验证。桌面版当前页面可能需要刷新（F5）以加载最新客户端 bundle。

## 在验证中发现并修掉的问题

- `VibeLearningService` 缺少 `typertRemote` 绑定 → 第一次 createTopic 报 `gateway/binding-invalid`。补上 `typertRemote = {service, serviceKey, namespace}` 后通过。
- 客户端外层漏了 `vl-root` 类 → 所有 CSS 没生效。MainPanel 补 `<div className="vl-root">`。
- 答案 prompt 规定 SVG 可用 `--ink/--accent/...` 变量，但面板未定义这些别名 → 给 `.vl-root` 补了到 DSH token 的映射。
- 模型偶尔在 `style="...fill="var(--x)""` 写坏引号 → sanitizeSvg 先严格解析失败后做一次引号/裸 & 的修复重试，图恢复正常显示。
- 发送 anchored note 后 draft 没有清掉（忘传 fromCard:true）→ 补上。
- `store.writeFile/resolveFile` 对带 `..` 的路径放过 → 补上拒绝；配了单测。
- 硬编码英文（Notes、Saved to files、Auto 等）换成中英 i18n 字典。

## 2026-12-17 后续改动（用户反馈）

- 主题里的「主题设置」改名「设置」。
- 首页右上角新增「设置」按钮 → 弹窗设置「新主题的默认模型」「新主题的默认读取权限」，保存在 `<DSH_HOME>/data/vibe-learning/settings.json`；只影响之后新建的主题（`createTopic` 时带入 topic.model / topic.permission），已有主题各自「设置」不受影响。
- 用同一个临时 0.3.0-rc.3 web host + 无头 Edge 验证：首页「设置」按钮可见；弹窗可加载 DSH 模型目录；选 Magpie → DeepSeek V4.1 Flash · WorkBuddy → High、读取权限「整台电脑」→ 保存 → settings.json 写入上述值；随后新建主题的 topic.json 里 `model` 与 `permission` 与默认值一致；主题页按钮显示「设置」。截图 `home.png`、`home-settings.png`。
- 顺带修掉深色主题下 `.vl-btn.primary` / `.vl-round-send` 文字与背景同色看不见（改用 `var(--vl-bg)` 作按钮前景）；原「开始复习」按钮也受益。

## 2026-12-17 下午：首页第一句话没有回答的修复

用户反馈在首页写「我是一名没有技术背景的小白，想要学习python」后只看到背景准备后的标题/范围/starter，没看到自己的问题也没有讲解。对照原版 `vibe-learning/template.html` 的 `askFromHome()`：开新项目后页面地址带 `?ask=原话`，页面一加载就 `ask(q)`（和 `prepareTopic` 并行）——原版会立刻把那句话作为第一个问答问出去；我们的 DSH 版只做了 `createTopic`/背景准备，漏了这一步。

修复：`HomeView.start` 创建主题后把原话随 `route.ask` 传给 `TopicView`；`TopicView` 在主题加载完成且 `qas` 为空时调用已有的 `submitQuestion(initialAsk)`（显示问题 → 流式回答 → 落库）。`/learn 一句话` 同样通过 `pendingOpen.ask` → `route.ask` 走这条路。原来的 starter 点击也走 `HomeView.start`。

验证（隔离的临时 DSH_HOME，未动用户数据）：在临时 web host 复盘同一句话 → 立即看到问题文本与「在想…」→ 回答生成并写入 `qas[0].q`（blocks: text/draw/steps/text）→ 背景准备完成后标题变「零基础学 Python 编程」、问题仍在。`/learn 什么是量子纠缠？` 也立即显示问题并「在想…」。过程中新回答的两个 SVG 因模型再次写坏 `style="...;stroke-width="2"` 的引号而为空：把 `repairSvgSource` 的引号修复改为对 `style="…="value""` 反复套用（最多 5 次）后，两个图都渲染出来（DOM 中 `.vl-svg-wrap` 有内容）。截图 `initial-ask-pending.png`、`initial-ask.png`。

## 2026-12-17 晚：git 管理 + 顶栏固定 + 地图/笔记对齐原版 + 步骤记忆

- `git init -b main`，`.gitignore` 增加 `.tmp/` 和原版参考目录 `vibe-learning/`（自带 .git）。首次提交 `745af72` 为基线；本组改动另一次提交。
- 顶栏 `.vl-topic-topbar` 改为 `position: sticky; top:0; z-index:30; background:var(--vl-bg);`（`vl-toc` top 调到 58px）。实测在 `.vl-root` scrollTop 0→543 时顶栏 getBoundingClientRect().top 保持 84 不变（sticky 生效）；截图 `sticky-topbar.png`。
- 地图按原版 `openMap()` 重做：`MapModal` 现在生成按深度分列的块（root / 备注页），块内一行一个问题；`qmarks` / `marks` / 备注按 anchor 起点排序分枝，画 SVG 折线；点块头、问题行、标记分别到页/问答/标记（`navigateTo(thread, qa, {mark, in})`，QAArticle 支持 focusMark 滚到 `.vl-hl`）；当前页块高亮；右键拖动平移；页颜色给块淡底。实测有 1 条备注+1 个标记后：blocks=2、qs=2、marks=1；点标记后地图关闭且滚动到标记（rect 在窗口内）。截图 `map.png`、`map-mark.png`。
- 笔记按原版重做：`.vl-note-card` 在右栏 `position:absolute`，按 `.vl-cm[data-thread]` 的 anchor 位置量出 top（`railRef` + useEffect 布局，防挤按原版 GAP 10 逻辑）；卡片内显示引用原文、该页所有问答 blocks、卡片内继续「追问…」输入框和发送；选中文字点「问这段」出来的 draft 也是同一种 NoteCard（active 不跳页）；卡片内发送后 pending 与流式 blocks 在卡片里显示（`pending.thread===note.thread`），不再导航；成功后留在原页，点卡片进入整页。实测：1440 宽下 draft top=62px、卡片 rect top 164.39 与 anchor top 172.08 对齐（差 8）；在卡片里追问→卡片出现回答及 SVG→点 quote 展开为整页（`.vl-page-head` 出现）。截图 `note-card.png`。
- 步骤记忆（用户更正：要**不重置**）：`stepMemory = new Map()`（factory 内页面会话内存），StepsBlock 以 `stepKey = qa.id + ':' + blockIndex` 为键，`useState` 初始值读回上次的步并 `setStep` 时写入（原版 `S.stepAt` 的做法）。已撤掉上一条的 visitSeq/remount 重置。实测：advance 到 `.vl-step-dot.on=2` → 点「← 学习」回首页 → 再点主题卡片进入 → 仍是 2（不重置）。（同一次页面会话内有效；刷新整页后回到 1，与原版 `S.stepAt` 一致。）
- 单测 7/7 通过，client bundle `--check` 通过。
