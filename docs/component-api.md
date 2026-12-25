# 组件相关

> 客户端组件、它们之间的数据与回调契约，以及组件依赖的远程 API 和数据形状。
> 客户端代码全部在 [src/client/index.jsx](../src/client/index.jsx) 的一个模块工厂闭包里，**没有对外导出**：这是一份内部参考，不是可复用的公共组件库。
> 整体背景见 [项目整体说明](./project-overview.md)，Host 侧实现见 [架构与数据流](./architecture.md)。

## 1. 定位与约定

- 文件后缀是 `.jsx`，但源码里**没有 JSX 语法**，全部是 `h(Component, props, ...children)`（`h = React.createElement`）。esbuild 仍配置了 `jsxFactory: 'h'` / `jsxFragment: 'React.Fragment'` 兜底。
- React 由 DSH 页面提供：`factory(require)` 里 `require('react')`，bundle 把 `react` 标为 external。
- 所有组件都渲染在 `MainPanel` 的 `<div className="vl-root">` 里，CSS 也全部以 `.vl-root` 为作用域（见 § 8）。
- 组件命名大写；每个组件的第一参数是 props 对象。用到 hooks：`useState`、`useEffect`、`useRef`、`useMemo`、`useCallback`、`useSyncExternalStore`、`Fragment`。
- 读代码时请以本文件的「props 表」为准；字段名大小写敏感。

## 2. 模块外壳与注册

```js
window.__ModuleLoader__.load({
  id: '@ozongo/dsh-vibe-learning',       // 必须 === package.json 的 name（test/client-bundle.test.mjs 校验）
  factory(require) {
    const React = require('react')
    const { useState, useEffect, useRef, useMemo, useCallback, useSyncExternalStore, Fragment } = React
    const h = React.createElement
    const NS = 'vibeLearning'
    let tr = (key) => key                    // 供非组件辅助函数用的 t，apply 时赋值为 ctx.locale.bind(NS)
    const stepMemory = new Map()             // 分步图步数：key = `${qa.id}:${blockIndex}`，只在当前页面会话
    // …辅助函数、组件…
    const inject = ['slots', 'locale', 'remote', 'layout']
    return { apply, inject, name: 'dsh-vibe-learning' }
  },
})
```

`apply(ctx)`（async）：

| 步骤 | 代码要点 |
| --- | --- |
| 文案 | `const t = ctx.locale.bind(NS)`；`tr = t`；`ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'vibe-learning: dictionaries')` |
| 样式 | `ctx.effect(() => installStyles(), 'vibe-learning: styles')`（`<style id="vl-styles">`，cleanup 时移除） |
| UI store | `const store = createUiStore()`；`window.__vlStore = store`（cleanup 时若仍指向它则删除） |
| 远程 | `const unmountRemote = await ctx.remote.$mount(createClientRemoteContribution())`（来自 `src/host/remote.js`，与 Host 注册的是同一份 `REMOTE_DESCRIPTORS`） |
| 依赖注入 | `ctx.inject(['remote.vibeLearning', 'remote.models', 'slots', 'locale', 'layout'], (child) => { ... })` |
| 刷新与失效流 | 进入 inject 回调后 `refreshHome()` 一次。`api().watchChanges` 存在时接入失效流（断线退避重连、带 `since`）：`hello.reset` 或 `scope === 'home'` 时 `refreshHome()`，`hello.reset` 与任何 change 经 `subscribeTopic` 通知 `TopicView`；游标只在收到 change 或 `hello.reset: true` 后推进（`nextChangeCursor`），连续失败 3 次后也 `refreshHome()` + 通知当前主题；没有流（旧 Host）时才 `setInterval(refreshHome, 2500)` 兜底 |

`ctx.inject` 回调里构建的 `deps` 见 § 3.1，然后注册三个 slot：

| slot | options | 组件 | 说明 |
| --- | --- | --- | --- |
| `main` | `{ name: 'main', key: 'vibe-learning', locale: NS }` | `MainPanel` | 学习面板主体；渲染时再注入 `deps` / `store` / `t` |
| `sidebar.panellist` | `{ name: 'sidebar.panellist', id: 'vibe-learning', order: 2, label: () => t('nav'), locale: NS }` | `SidebarIcon` | 侧边栏「学习」入口 |
| `sidebar.panellist.trailing` | `{ name: 'sidebar.panellist.trailing', id: 'vibe-learning', order: 2, locale: NS }` | `SidebarDot` | 「学习」右侧的待复习圆点 |

注册方式：`child.slots.inject(slotName, () => child.slots.register(options, Component))`，返回注销函数；cleanup 里三个都调，并清 fallback 定时器、`changeHandle?.dispose?.()`、`topicListeners.clear()`，以及删除 `window.__vlStore`（仍指向本实例时）。`apply` 失败时 `ui.dispose()` + `unmountRemote()` 后抛出；成功返回 async cleanup（先 `ui.dispose()` 再 `unmountRemote()`）。

`createClientRemoteContribution()`（`src/host/remote.js` 导出）直接返回 `{ package: REMOTE_PACKAGE, descriptors: REMOTE_DESCRIPTORS }`：Host 的 `typert.register` 与客户端 `ctx.remote.$mount` 消费的是**同一份** descriptor，客户端不再手抄第二份方法表。

- `REMOTE_METHODS`：22 个 unary（`home` … `consumeOpen`）。
- `REMOTE_STREAM_METHODS`：2 个 stream（`watchJob`、`watchChanges`），descriptor 额外带 `mode: 'stream'` 与 `cancellation: { parameter: 'signal' }`。
- `ALL_REMOTE_METHODS`：共 24 个；`REMOTE_DESCRIPTORS` 是全部 descriptor 的冻结数组。

unary descriptor 的形状（stream 只多 `mode` / `cancellation`）：

```js
{
  id: 'dsh-vibe-learning#vibeLearning/<method>',
  service: 'vibeLearning', namespace: 'vibeLearning', method,
  invocation: { kind: 'direct' },
  result: { mode: 'strict', typeSymbol: 'dsh-vibe-learning#Result', create: () => ({ parse: (v) => v }) },
  parameters: [{ name: 'input', wire: 'input', source: 'json',
                 codec: { mode: 'strict', typeSymbol: 'dsh-vibe-learning#Input',
                          create: () => ({ parse: (v) => { if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error('vibeLearning input must be an object'); return v } }) } }],
}
```

两个小工具：

- `unwrap(response)`：`null` / `undefined` → 抛 `The learning service returned no response`；`response.ok === false` → 抛 `response.error?.message || 'The learning service refused the request'`；否则返回 `response.value`。
- `waitForJob(api, jobId, onTick, options?)`（[src/shared/job-wait.js](../src/shared/job-wait.js)）：优先 `api().watchJob({ jobId })` 流式增量——`open` 帧给初始 `job`（已终态直接结束），`delta` 帧按 `reset` 整段替换或追加并累积 `text`、更新 `statusKey`，`done` / `error` 帧收尾；流异常、提前结束或旧 Host 没有 `watchJob` 时退回每 **380 ms** `api().pollJob({ jobId })` 轮询兜底。`status === 'done'` 返回 `job.result`；`status === 'error'` 抛 `Error(job.error || 'cancelled')` 并设 `err.code = job.error || 'error'`。**硬超时**（默认 15 分钟；流静默也会触发）到点先释放流句柄、调 `api().cancelJob({ jobId })`（防止 Host 后台跑完写库），再抛 `err.code = 'timeout'` 的 `Timed out waiting for the model`。`pollJob` 单次瞬时失败不立即放弃，连续失败达到 `maxPollFailures`（默认 5）才先 `cancelJob` 再抛最后错误。`options` 的 `timeoutMs` / `pollIntervalMs` / `maxPollFailures` 仅用于测试调小。**关闭 / 放弃 watchJob 流不会取消 Host 的 job**；要取消必须 `cancelJob`。

## 3. 运行时依赖对象

### 3.1 deps

`ctx.inject` 回调里构造，传给 `MainPanel` 及所有视图：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `api` | `() => remote.vibeLearning` | 原始远程对象（`waitForJob` / `watchChanges` 用；含 unary 与 stream 方法） |
| `modelsApi` | `() => remote.models` | 模型目录；`modelsApi().catalog()` 返回 `{ ok, value: { groups } }` 的 envelope |
| `call` | `async (method, input = {}) => value` | 调 `api()[method]`（传入 input）再 `unwrap`；方法不存在抛 `Learning service is not ready` |
| `refreshHome` | `async () => void` | 调 `home()` → 写 store；处理 `pendingOpen`（路由后调 `consumeOpen({ seq })`）；`refreshing` 重入保护 + `refreshQueued` 合并（进行中再来通知结束后补刷）；失败静默保留旧快照 |
| `pickDirectory` | `() => Promise<string\|undefined>` 或 `undefined` | 来自 `child.get?.('uiWorkspace')?.pickDirectory`；没有它时 UI 不显示文件夹选择按钮 |
| `subscribeTopic` | `(fn) => () => void` | 注册主题失效监听；Host 的 `change` 帧（`topicId` 为空或匹配）调用 `fn(topicId)`，`TopicView` 用它 `refreshTopic()` |
| `hasChangeStream` | `boolean` | 构造 deps 时 `typeof api()?.watchChanges === 'function'`；为 true 时首页不做 2.5 s 轮询、`TopicView` 不做 `preparing` 兜底轮询 |

`modelsApi().catalog()` 的 value 形状（组件只读这些字段）：

```js
{ groups: [{ id, name, models: [{ id, name, reasoning: { efforts: [{ id, name }], defaultEffort } }] }] }
```

### 3.2 UI store

`createUiStore()` 返回 `{ getSnapshot, subscribe, set }`：

```js
{
  route: { kind: 'home' }
       | { kind: 'topic', topicId, page?: '', focusQa?: '', ask?: '' }
       | { kind: 'review' },
  homeData: null | { topics, models, dueCount, pendingOpen },   // home() 的返回值
  dueCount: 0,
  lastOpenSeq: 0,
}
```

- `set(patch)` 浅合并后通知所有 listener；`subscribe(fn)` 返回取消函数。
- `useUiStore(store)` = `useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)`。
- `window.__vlStore` 是同一个 store；`SidebarDot` 直接用它（不经过 props）。
- `refreshHome()` 写 `homeData` / `dueCount`；遇到 `pendingOpen.seq !== lastOpenSeq` 时写 `lastOpenSeq`、`route`（`topicId` 为空则是 `home`），调 `child.layout?.selectPanel?.('vibe-learning')`，并调 `consumeOpen({ seq })` 让 Host 清掉 `pendingOpen`（只消费一次，刷新页面不会再次跳回）。
- 视图用 `store.set({ route: ... })` 导航：首页 → 主题 → 复习。

### 3.3 t 与 locale

- `t = ctx.locale.bind('vibeLearning')`；`t(key, params?)` 用 `params` 填 `{name}` 占位符（例如 `t('home.questionCount', { n })`、`t('topic.retellOf', { q })`、`t('topic.savedFiles', { name })`、`t('review.source', { title })`）。
- 字典在 [src/client/dictionary.js](../src/client/dictionary.js)：`zh` 与 `en` 各 268 个 key，key 集合必须一致（当前一致）。key 命名：`home.*`、`topic.*`、`review.*`、`common.*`、`toast.*`、`settings.*`、`sidebar.*`，另有 `nav`、`title`。9 个颜色名称用 `topic.color.<key>`（与 `PALETTE` 的 key 对应）。`home.starter.0–99` 是 100 道首页示例题目（中英各 100 条）。v0.2.2 新增 `common.crash`、`topic.correctAnswer` 与 `review.pause` / `resume` / `paused` / `showPaused` / `hidePaused` / `noPaused` / `pausedHint`；本次新增 `topic.modelUnavailableOption`。
- `locale/zh.json` / `locale/en.json` 是**插件元数据**（插件页的标题与描述），与 UI 字典无关。
- 非组件辅助函数（如 `InstanceBlock` 里的行注、`Blocks` 里的 saved 按钮）用模块级 `tr`，它在 `apply` 里被赋值为同一个 `t`。

## 4. 组件总览

| 组件 | props（简写） | 一句话 |
| --- | --- | --- |
| `MainPanel` | `{ t, deps, store }` | 读 store，按 `route.kind` 渲染三种视图，外层包 `.vl-root`，内容再包 `VlErrorBoundary` |
| `VlErrorBoundary` | `{ t, children }` | class 错误边界：子组件渲染失败时显示 `common.crash` + 重试按钮（点击清错误重渲染） |
| `HomeView` | `{ deps, t, snap, store }` | 首页：提问框、starter、主题卡片、复习提醒、思维模型、设置弹窗 |
| `HomeSettingsDialog` | `{ t, deps, onClose }` | 新主题默认模型 / 默认权限弹窗 |
| `ModelCard` | `{ model, onOpen, t }` | 一张「思维模型」卡 |
| `TopicView` | `{ topicId, initialPage, initialFocus, initialAsk, deps, t, store }` | 主题页：顶栏、目录、主栏、备注栏、输入框、地图、设置、资料 |
| `QAArticle` | `{ qa, topic, t, deps, activeNote, isRetellPage, focus, focusMark, focusToken, draftAnchor, onRefresh, onToast, onOpenFile }` | 一条问答（问题 + blocks + 操作按钮 + 自测面板） |
| `SelfTestPanel` | `{ open, qa, topic, t, deps, onRefresh, onToast, onClose }` | 自测的生成、作答、批改 |
| `SettingsPanel` | `{ topic, t, deps, onRefresh, onToast }` | 主题模型 / 权限 / 来源 |
| `FilesPanel` | `{ open, topic, t, deps, onOpenFile }` | 资料文件列表 |
| `MapModal` | `{ open, topic, t, currentPage, onClose, onNavigate }` | 地图全屏弹层 |
| `ColorSelect` | `{ value, onChange, t }` | 页面标色下拉：色块 + 本地化颜色名；`value` 是 `PALETTE` key 或空串 |
| `NoteCard` | `{ note, qas, pending, active, isDraft, t, onOpen, onActivate, onDelete, onAsk, onCancel, onOpenFile }` | 右侧备注卡片（也用于草稿） |
| `ReviewView` | `{ deps, t, store }` | 复习页 |
| `SidebarIcon` | `{ size = 16 }` | 侧边栏「学习」图标 |
| `SidebarDot` | `{ wide, t }` | 待复习圆点（`dueCount > 0` 才渲染） |
| `Blocks` | `{ blocks, onOpenFile, keepable = false, onKeep = () => {}, stepKey = '' }` | 渲染 `text` / `view` / `saved` 块列表 |
| `ViewBlock` | `{ block, onOpenFile, keepable, onKeep, stepKey }` | 按 `block.kind` 分发到五个图块组件 |
| `StepsBlock` | `{ block, onOpenFile, keepable, onKeep, kept, stepKey }` | `steps` 分步图 |
| `CompareBlock` | `{ block }` | `compare` 对比表 |
| `InstanceBlock` | `{ block }` | `instance` 代码 / 设置项 |
| `FormulaBlock` | `{ block }` | `formula` 公式 |

## 5. 组件参考

### 5.1 MainPanel、HomeView、ModelCard、HomeSettingsDialog

**`MainPanel({ t, deps, store })`**

- `const snap = useUiStore(store)`；`route = snap.route || { kind: 'home' }`。
- `route.kind === 'topic'` → `h(TopicView, { key: route.topicId, topicId, initialPage: route.page || '', initialFocus: route.focusQa || '', initialAsk: route.ask || '', deps, t, store })`；`review` → `h(ReviewView, { deps, t, store })`；其余 → `h(HomeView, { deps, t, snap, store })`。
- 外层 `<div className="vl-root">{content}</div>`（CSS 生效的前提，别删）；`content` 包在 `h(VlErrorBoundary, { key: route.kind + ':' + (route.topicId || ''), t }, content)` 里，换页 / 换主题时重置错误状态。

**`HomeView({ deps, t, snap, store })`**

本地 state：`q`、`starterIds`、`busy`、`error`、`settingsOpen`、`delArm`、`deleting`；refs：`delTimer`、`areaRef`。`starterIds` 由 `useState(() => pickStarters())` 只在进入首页时抽一次（`pickStarters()` 来自 `src/shared/starters.js`：从 100 道池里不放回抽 3 个下标；后台 `home()` 刷新重渲染不重抽）。

- 挂载时 `!data` → `deps.refreshHome()`；`q` 变时把 textarea 高度自适应到最多 180px。
- 数据：`topics = data?.topics ?? []`、`models = data?.models ?? []`、`due = data?.dueCount ?? 0`。
- `start(text)`：trim 后为空或 busy 直接返回；`deps.call('createTopic', { q: value })` → 清空 `q` → `store.set({ route: { kind: 'topic', topicId: res.topicId, page: '', focusQa: '', ask: value } })` → `deps.refreshHome()`；失败设 `error` 并解除 busy。
- 删除是两击：`armDelete(id)` 记 `delArm` 并 5 秒后复位；`deleteTopic(id)` 在已 arm 时 `deps.call('deleteTopic', { topicId })` 再 `refreshHome()`。删除按钮 `e.stopPropagation()`，不会触发行点击。
- 渲染顺序：标题 `t('title')` + 右上角「设置」；`.vl-home-ask` 表单（textarea：`Enter` 且非 Shift、非输入法组合 → `start(q)`；`Shift+Enter` 换行；`aria-label` = placeholder；圆形提交按钮，busy 时显示 `…`，空或 busy 时 disabled）；输入框下始终显示 `starterIds` 这 3 个 `home.starter.N` 按钮（无主题 / 有主题都显示；点击只 `setQ(t('home.starter.' + i))` 并 `areaRef.current?.focus()`，不发送；`busy` 时 disabled）；错误行；`due > 0` 时 `.vl-review-banner`（点「开始复习」→ `store.set({ route: { kind: 'review' } })`）；「我的学习」卡片网格；「思维模型」`ModelCard` 网格（点击 → `store.set` 到 `{ kind:'topic', topicId, page: m.thread || '', focusQa: m.qaId }`）；`settingsOpen` 时的 `HomeSettingsDialog`。
- 主题卡片：标题、副标题（`preparing` → `home.preparing`；`prepError` → `home.prepError · scope`；否则 `last || scope`）、meta（`questionCount` · preparing · `ago(at)`）、删除按钮；卡片 role=button tabIndex=0，`Enter` 打开。
- `ago(iso, t)`：<60 s → `common.today`；<1 h → `Nm`；<24 h → `Nh`；<48 h → `1d`；否则 `M/D`。

**`ModelCard({ model, onOpen, t })`**

- `useMemo(() => sanitizeSvg(model.svg), [model.svg])`；`role="button"`、`tabIndex=0`、`Enter` 也能打开。
- 显示 SVG、`model.title || t('home.models')`、`[model.topicTitle, ago(model.at, t)]`。

**`HomeSettingsDialog({ t, deps, onClose })`**

- state：`catalog`、`loaded`、`provider`、`modelId`、`effort`、`mode`、`folders`、`folderInput`、`busy`、`saved`、`error`。
- 挂载时 `Promise.all([deps.call('getSettings').catch(() => null), deps.modelsApi().catalog().then(unwrap).catch(() => ({ groups: [] }))])`，回填六个值后 `loaded = true`。
- 派生：`groups = catalog.groups`、`group = groups.find(id === provider)`、`models = group.models`、`efforts = modelInfo.reasoning.efforts`；若已保存的 `provider` / `modelId` / `effort` 不在目录里，各自补一个 `topic.modelUnavailableOption` 的当前值 option（避免视觉显示成首项、保存却仍提交隐藏旧值）。
- `chooseProvider(value)`：清空时清 modelId / effort；否则取该 provider 第一个 model 的 id 和 `reasoning.defaultEffort`。
- `addFolder(v)` 去重；`pickFolder()` 只在 `deps.pickDirectory` 存在时渲染 `…` 按钮。
- `save()`：`defaultModel = provider && modelId ? { provider, model: modelId, ...(effort ? { reasoningEffort: effort } : {}) } : null`；`deps.call('setSettings', { defaultModel, defaultPermission: { mode, folders } })`；成功后显示 `settings.saved`，不自动关闭。
- 结构：`.vl-modal-mask`（点遮罩 `onClose`）→ `.vl-modal[role=dialog][aria-modal=true][aria-label=t('topic.settings')]`（点内部 `stopPropagation`）→ 标题 + 关闭按钮 → 提示 `settings.defaultsHint` → 模型三个 select（provider 含空选项 `topic.modelDefault`；effort 含空选项 `topic.auto`）→ 读取权限 select（`topic.perm.project` / `folders` / `computer`）→ `mode === 'folders'` 时的文件夹 chips 和输入 → 错误 → 保存按钮（busy 时 `common.saving`）。

### 5.2 TopicView

`TopicView({ topicId, initialPage = '', initialFocus = '', initialAsk = '', deps, t, store })` —— 最大的组件。

**state**：`topic`、`loading`、`error`、`page`、`focusQa`、`focusMark`、`focusSeq`、`pending`、`input`、`retellDraft`、`draft`、`activeNote`、`settingsOpen`、`filesOpen`、`mapOpen`、`fileModal`、`toolbar`、`toast`、`noteDelArm`。
**refs**：`toastTimer`、`noteDelTimer`、`mainRef`、`railRef`、`composerRef`、`pageRef`、`pendingRef`、`initialAskRef`、`cancelRequestedRef`、`refreshSeq`、`activeTopicRef`。

**效果（useEffect）**

1. `topicId` 变：初始 `getTopic` 也走同一个单调递增 `refreshSeq`：`const seq = ++refreshSeq.current` → 响应回来时 `seq` 不匹配或 `activeTopicRef.current !== topicId` 就丢弃，否则 `setTopic` / `loading=false` / `error`。
2. `topicId` / `initialPage` / `initialFocus` 变：重置 `page`、`focusQa`、`activeNote`、`retellDraft`、`draft`、`toolbar`。
3. `topic.preparing` 为真且 `!deps.hasChangeStream`：每 **3 秒** `refreshTopic()`（`getTopic`，`FALLBACK_PREPARING_POLL_MS`），结束后自动停；有失效流时不做这个兜底轮询，靠 `subscribeTopic` 推送刷新。
4. `page` 变：清 `toolbar`，把真正滚动容器 `mainRef.current?.closest?.('.vl-root')` 的 `scrollTop` 归零。
5. `initialAsk`：`initialAskRef` 保证一次；`topic.qas` 里没有「无 thread、无 retell、无 anchor 且 `q === initialAsk`」的问答时 `submitQuestion(initialAsk)`。
6. `deps.subscribeTopic`：Host 的 change 帧（`topicId` 为空或匹配当前主题）→ `refreshTopic()`。
7. 备注卡片定位：`railRef` 里每个 `[data-note-thread]` 按主栏 `.vl-cm[data-thread]` 的 top 对齐；`position: absolute` 才做；按高度防重叠（间距 10），被选中的卡片往上推；写 `rail.style.minHeight`。
8. 选中/工具条：`main` 的 `onMouseUp` / `onKeyUp`（Shift）/ `onClick` 驱动（见下）。
9. `input` 变：正文输入框高度自适应到最多 160px（与首页一致）。
10. `.vl-root` 滚动：清空 `toolbar`，避免固定定位的工具条悬空；`page` 变：复位 `noteDelArm` 并清计时器；`fileModal` 打开时 `Escape` 关闭；卸载时清计时器。

**派生值**：`currentQAs = pageQAs(topic, page)`、`currentRetell = retellFor(page)`、`currentAnchor = anchorFor(page)`、`currentHead = currentQAs.find(q => q.anchor || q.retell)`、`isRetell = !!currentRetell`、`railNotes`（当前页所有 `notesOn` + 仅当草稿的 `anchor.qa` 属于当前页时才加入的 `draft`）、`tocKids/tocItem`、`rootStarters`（`!page && !currentQAs.length && !pending` 时的 `topic.starters`；点击只 `setInput(starter)` 并 `composerRef.current?.focus()`，不发送）、`pageTitle`、`placeholder`（复述页用 `topic.placeholderRetell`）、`composerDisabled = !!pending || page === '~r'`、`pendingHere`。

**useCallback 辅助**：`retellFor(thread)`（先 `retellOf(topic, thread)`，再 `retellDraft`）、`anchorFor(thread)`、`parentFor(thread)`、`pathFor(thread)`、`labelFor(thread)`。

**动作**

| 函数 | 行为 |
| --- | --- |
| `refreshTopic()` | `const seq = ++refreshSeq.current` → `deps.call('getTopic', { topicId })`；仅当 `seq === refreshSeq.current && activeTopicRef.current === topicId` 才 `setTopic` / `setError`；过期响应一律丢弃 |
| `navigateTo(thread, focus = '', mark = null)` | 设 `page` / `focusQa` / `focusMark`，递增 `focusSeq`（同一问答重复跳转也会重新滚动），清 `noteDelArm` / `activeNote` / `toolbar` |
| `submitQuestion(rawText, opts = {})` | 见下 |
| `stopPending()` | 有 `pending.jobId` → `deps.call('cancelJob', { jobId })`（失败忽略）；`jobId` 尚未返回时置 `cancelRequestedRef.current = true`，`ask` 返回后立即补发 `cancelJob`，不会静默无效 |
| `openRetell(qaId)` | 已有复述页 → 跳过去；有同 qa 的 `retellDraft` → 跳过去；否则新 `thread`、`setRetellDraft({ thread, retell: { qa: qaId } })`、`navigateTo(thread)`、60 ms 后聚焦输入框 |
| `openFile(name)` | `readFile` → `setFileModal({ name, text })`；失败 toast |
| `setPageColor(value)` | `ColorSelect` 的 `onChange`：该页第一个带 `anchor` / `retell` 的问答 `updateQA({ patch: { color: value } })`（空值传 `null`）→ `refreshTopic()` |
| `deleteCurrentNote(thread)` | `notePages(topic, thread)` 收集所有子孙 thread → 所有 qaId → `deleteNote` → 回父页（`~r` → `''`）→ 刷新 → toast `toast.noteDeleted`。备注整页页头的删除按钮也走两击确认（`noteDelArm` 5 秒复位，第一次点击显示 `common.confirmDelete`） |
| `checkSelection()` | 见下 |
| `toolbarAction(action)` | `'note'` / `'mark'` / `'unmark'`，见下 |

`submitQuestion(rawText, opts)`：

```js
opts = { thread?, anchor?, retell?, card?, fromCard? }
```

- `question = String(rawText ?? '').trim()`；空或 `pendingRef.current` 存在 → 返回 `false`；`thread === '~r'` → 返回 `false`。成功返回 `true`，失败/取消返回 `false`（供 `NoteCard` 决定是否清空追问草稿）。
- `thread = opts.thread != null ? opts.thread : pageRef.current`；**`anchor = opts.anchor || anchorFor(thread) || null`**（首问 / 重试也能带草稿 anchor）；`retell = opts.retell || retellFor(thread) || null`。
- 清 toolbar / error；非 `fromCard` 时清 `input`；非 fromCard 且换页 → `navigateTo(thread)`。
- `pending = { question, thread, anchor, retell, jobId: '', text: '', statusKey: 'thinking' }`。
- `await deps.call('ask', { topicId, question, thread, anchor, retell, card: !!opts.card })` → 写 `pending.jobId`；若等待 RPC 返回期间点过停止（`cancelRequestedRef`）立即 `cancelJob` → `waitForJob(deps.api, jobId, onTick)`：`onTick` 把 `job.text` / `job.statusKey` 写进 pending。
- 成功：`setPending(null)` → **此时才**清属于该 thread 的 `draft` / `retellDraft`（`fromCard` 时 `setDraft(null)` 也在这一步）→ `refreshTopic()` → `deps.refreshHome()` → 非 fromCard 且有 `qaId` → `setFocusQa(qaId)`。
- 失败 / 取消：`cancelled = (e.code || e.message) === 'cancelled'`；`setPending(null)`；**`draft` / `retellDraft` 保留**（重试不会写孤儿 thread）；非取消时设 `error`，且只有非 `fromCard` 才把问题放回主页 `input`（备注卡片的追问由 `NoteCard` 保留在卡片自己的输入框里）；`showToast(cancelled ? t('common.cancelled') : …)`。

`checkSelection()`（工具条）：

- `selectionInfo()` 给出 `{ qaId, in: 'q'|'a', start, end, full, rect }`（只在同一个 `.vl-answer` / `.vl-question` 根里且属于 `[data-qa-id]` 时有效）；`trimRange` 后为空 → 清工具条。
- 找与该区间重叠的第一个标记 `markIndex`，并计算 `canMerge`（有重叠且不是与选区完全相同的标记）；`toolbar = { info: { ...info, start, end, text: full.slice(a,b) }, markIndex, canMerge, top: max(8, rect.top − 44), left: max(8, min(window.innerWidth − 220, rect.left + rect.width/2 − 80)) }`。工具条：有重叠显示「取消标记」；无重叠或 `canMerge` 时同时显示「标记」（完全相同的选区只显示「取消标记」）。
- `onMainMouseUp`：`setTimeout(0)` 后：有选区 → `checkSelection()`；否则若点中 `.vl-hl` → 用该标记构造工具条（`markIndex = Number(dataset.mark)`）；否则清空。
- `onMainClick`：点在 `.vl-cm`（anchor 高亮）且选区折叠 → `setActiveNote(thread)`；否则选区折叠时清工具条。
- `toolbarAction('note')`：只在 `info.in === 'a'` 时有效 → 新 `thread = newId()` → `setDraft({ thread, anchor: { qa, start, end, text } })` → `setActiveNote(thread)`（不跳页，右栏出草稿卡片）。
- `toolbarAction('mark')`：用 `mergeMarks(marks, full, a, b)`（[src/shared/marks.js](../src/shared/marks.js)）把与新区间重叠的旧标记合并（旧标记先经 `locateMark` 解析为当前文本偏移，重复短语取离原偏移最近的一处），按 `start` 排序 → `updateQA({ patch: { marks | qmarks: next } })` → `refreshTopic` → toast。
- `toolbarAction('unmark')`：删掉 `markIndex` 那条 → 同样 `updateQA` → toast。

**渲染骨架**

```
.vl-shell
├─ .vl-topic-header   ← sticky，吸在滚动容器顶部
│  ├─ .vl-topic-topbar   ← 学习 · 标题按钮（→ navigateTo('')） · 地图 / 资料 / 设置
│  └─ .vl-topic-panel?   ← FilesPanel / SettingsPanel 展开在顶栏下方，随顶栏一起吸顶
├─ 准备中 banner / prepError banner / error banner
├─ .vl-topic-grid
│  ├─ nav.vl-toc      ← tocItem('') + 复述组 tocItem('~r')
│  ├─ main.vl-main    ← onMouseUp / onKeyUp / onClick
│  │   └─ .vl-main-box
│  │       ├─ 页头（复述页：标题 + 看原回答；备注页：引用原文 + 出自「…」 + ColorSelect + 删除）
│  │       ├─ 空状态（root 且无问答且无 pending）：标题、scope、starter 按钮（点击只填入输入框）
│  │       ├─ currentQAs.map(QAArticle)
│  │       ├─ pendingHere ? pending article（partialBlocks + 状态）
│  │       └─ .vl-composer（textarea + 停止 / 发送）
│  └─ aside.vl-rail   ← railNotes.map(NoteCard)
├─ MapModal（mapOpen）
├─ .vl-toolbar（toolbar）   ← 「问这段」只在 in==='a'；「取消标记」/「标记」
├─ fileModal（.vl-modal-mask → .vl-modal；.md 渲染 Markdown，其余 pre）
└─ .vl-toast（toast，3.2 秒后自动消失）
```

### 5.3 QAArticle 与 SelfTestPanel

**`QAArticle({ qa, topic, t, deps, activeNote, isRetellPage, focus, focusMark, focusToken, draftAnchor, onRefresh, onToast, onOpenFile })`**

- `deps` 由 TopicView 传入 `{ ...deps, openRetell }`。
- `notes = notesOn(topic, qa.id)`；若 `draftAnchor.anchor.qa === qa.id` 且该 thread 还不在列表里，追加草稿项。
- `hasReview = Object.values(topic.reviewItems || {}).some(item => item && item.kind === 'answer' && item.qaId === qa.id && item.active !== false)`（只认未暂停的复习项）。
- 两个 effect：
  - 画装饰：问题根 `qRef` 里按 `qa.qmarks` 包 `<mark class="vl-hl" data-mark=i data-in="q">`；回答根 `aRef` 上 `applyDecorations(aRef, qa, notes, activeNote, true)`（`marks` + 所有 note 的 anchor 包 `span.vl-cm[data-thread]`，当前 activeNote 加 `on`）。
  - `focus` 为真时 80 ms 后滚到 `focusMark` 对应的 `.vl-hl`（`data-mark` + `data-in`），否则 `scrollIntoView` 到整条问答；effect 还依赖 `focusToken`（每次 `navigateTo` 递增），所以重复点同一问答也会再次滚动。
- `toggleKeep(blockIndex)`：把 `qa.blocks` map 一遍：有 `kept` 就解构去掉，没有就 `{ ...block, kept: new Date().toISOString() }` → `updateQA({ patch: { blocks } })` → toast `toast.keepOn/keepOff` → `onRefresh()`。Host 只接受对已有 `draw` 块切换 `kept`，patch 里其它字段 / 内容被忽略。
- `addReview()`：`deps.call('addToReview', { topicId: topic.id, qaId: qa.id })` → toast `toast.reviewAdded` → `onRefresh()` + `deps.refreshHome()`；若该项之前被暂停，Host 会重新激活（`reactivated: true`），按钮恢复禁用状态。
- 结构：`article.vl-qa[data-qa-id]` → `.vl-question`（纯文本 `qa.q`）→ `.vl-answer`（`Blocks`：`blocks=qa.blocks`、`onOpenFile`、`keepable=!!isRetellPage`、`onKeep=toggleKeep`、`stepKey=qa.id`；`qa.interrupted` 时一行提示）→ `.vl-answer-actions`：`复述`（`!isRetellPage`）、`自测`（切换 `quizOpen`）、`加入复习`（`!isRetellPage`，已加入则 disabled + `topic.inReview`）→ `SelfTestPanel`（`open=quizOpen`）。
- `qa.q` 是纯文本渲染（不走 Markdown）；`qmarks` 的偏移按问题根 `textContent` 算。

**`SelfTestPanel({ open, qa, topic, t, deps, onRefresh, onToast, onClose })`**

- state：`quiz`、`answers`、`results`、`loading`、`error`、`statusKey`、`grading`；ref `startedRef`。
- `open` 变为 true 且还没开始 → 自动 `generate()`：`deps.call('generateSelfTest', { topicId, qaId })` → `waitForJob(..., job => setStatusKey(job.statusKey))` → `setQuiz(out.quiz)`；失败显示本地化 `topic.quizFailed`，并在无 quiz 的错误态旁提供「重试」按钮（直接再调 `generate()`）。
- `submit()`：任一题 `answers[q.id]` 为空 → toast `topic.quizNeedAnswer` 并返回；`deps.call('submitSelfTest', { topicId, quizId, answers })` → `waitForJob` → `setResults(out.results)`、`setQuiz(out.quiz)`；**全对**时 toast `topic.quizNoWrong`（不再误报错题加入复习），否则 toast `topic.quizSubmitted`；`await onRefresh()`。
- 渲染：标题 + 收起；`topic.selfTestIntro`；生成中状态（`topic.jobThinking/Writing/Researching`）；错误；每题：prompt、选择题 radio（`name = quiz.id + '-' + q.id`，批改后 disabled）或简答 textarea；有结果时 `.vl-quiz-feedback.ok/.bad` + `feedback`（简答错题再显示 `topic.modelAnswer: q.answer`；选择题错题额外显示 `topic.correctAnswer: <正确选项文本>`）；无结果时提交按钮（`grading` → `topic.grading`）；有结果时「再考一次」→ `generate()`。
- `!open` 时返回 `null`。`generate()` 会清空 quiz / results / answers 重新来。

### 5.4 NoteCard、MapModal、SettingsPanel、FilesPanel

**`NoteCard({ note, qas, pending, active, isDraft, t, onOpen, onActivate, onDelete, onAsk, onCancel, onOpenFile })`**

- `note = { thread, anchor }`；`qas` 是该 thread 已保存的问答；`pending` 是同一 thread 正在进行的提问（可为 null）。
- 本地 state：`arm`（删除确认，4 秒复位）、`follow`（输入框）、`sending`（等待 `onAsk` 结果）。
- 发送：`onAsk(follow.trim())`（空、pending 或 sending 时禁用）；`Enter`（非 Shift、非输入法组合）发送。`onAsk` 返回 `false`（失败/取消）时**保留 `follow`** 文本，只有成功才清空；`sending` 期间输入框与发送按钮禁用。
- 点击卡片正文（`e.target.closest('textarea,button,select,a,input')` 之外）→ `onActivate?.()`；`qas.length` 时 `onOpen()`（展开整页）。
- 渲染：`.vl-note-card[data-note-thread]`（`active` 时加 `on`）→ `.vl-note-quote`（`note.anchor.text`）→ `.vl-note-body`（`qas.map`：`.vl-cq` 问题 + `Blocks`（`stepKey=qa.id`）；`pending` 时：问题 + `partialBlocks(pending.text)` + 状态行）→ textarea（`placeholder=topic.placeholderNote`）→ `.vl-note-foot`：`发送`（非 pending 时）、`取消`（isDraft 且非 pending）、`删除`（非草稿；两击确认）。
- 卡片在窄屏（容器 ≤1050px）改为静态排布（CSS），不依赖绝对定位。

**`MapModal({ open, topic, t, currentPage = '', onClose, onNavigate })`**

- `!open` 直接返回 `null`。
- 布局常量：块宽 240、列距 48、表头 40、问题行 46、标记宽 170 / 高 30、行距 14、圆角 8。
- `block(thread, depth, top)` 递归：为每个问答建一行，行内子节点 = `q.qmarks` + `q.marks` + `notesOn(q.id)` 按 `start` 排序；标记节点放在下一列（`colX(depth + 1)`）并画虚线；备注页递归到 `depth + 1`。返回这一块的总高度。
- `onNavigate` 的参数：块头 → `onNavigate(thread, '')`；问题行 → `onNavigate(thread, q.id)`；标记节点 → `onNavigate(thread, qaId, { mark: index, in: 'q' | 'a' })`。
- 交互：`.vl-map-scroll` 上仅右键（`e.button === 2`）开始拖动平移（`setPointerCapture`，`scrollLeft/Top`）；`onPointerUp` / `onPointerCancel` / `onLostPointerCapture` 都会复位拖动状态；`onContextMenu` 阻止默认菜单；`Escape` 关闭；当前页块 `vl-mcur`；根块 `vl-mroot`；有颜色的页给块加淡底（`colorOfThread` 找该页第一个带 `color` 的问答）。
- 没有问答时显示 `topic.mapEmpty`。
- 渲染 `.vl-mapview`（fixed 全屏）→ `.vl-map-head`（标题 + 关闭）→ `.vl-map-scroll` → `.vl-mm`（宽高按布局）→ `<svg>`（`pathDs` 折线，标记线 `vl-pm` 虚线）→ 各块（`.vl-mblock` 内 `.vl-mb-h` 块头 + `.vl-mb-q` 问题行）→ 标记节点 `.vl-mn.vl-mmark`。

**`SettingsPanel({ topic, t, deps, onRefresh, onToast })`**

- state：`catalog`、`provider`、`modelId`、`effort`、`mode`、`folders`、`folderInput`、`busy`（`'' | 'model' | 'permission'`）。
- `modelKey` / `permKey` 把 `topic.model` / `topic.permission` 摊成原始值字符串；`useEffect` 依赖 `[topic.id, modelKey, permKey]` 回填本地状态（不再依赖对象引用——后台 `refreshTopic` 返回新对象时不会冲掉未保存的编辑）。
- `useEffect` 调 `deps.modelsApi().catalog()` → `unwrap` → `catalog`（失败 `{ groups: [] }`）。
- `saveModel()`：`next = provider && modelId ? { provider, model: modelId, ...(effort ? { reasoningEffort: effort } : {}) } : null`；`deps.call('setTopicModel', { topicId: topic.id, model: next })` → toast `toast.modelSaved` → `onRefresh()`。
- `savePermission()`：`deps.call('setTopicPermission', { topicId: topic.id, mode, folders })` → toast `toast.permissionSaved` → `onRefresh()`。
- 渲染：标题；模型行（provider / model / effort 三个 select + 保存；目录里找不到当前已配置值时补 `topic.modelUnavailableOption` option）；权限行（mode select + 保存）+ 提示 `topic.permissionHint`；`mode === 'folders'` 时文件夹 chips + 输入 + `…`（`deps.pickDirectory` 存在才显示）；`topic.sources` 列表（`url` 用 `safeUrl` 过滤后渲染 `<a target=_blank rel=noopener noreferrer>`，`path` 用 span，`note` 跟在后面）。
- `provider` 为空表示 `topic.modelDefault`（跟随 DSH 默认），此时没有 model / effort 下拉。

**`FilesPanel({ open, topic, t, deps, onOpenFile })`**

- `open` 为真时 `deps.call('listFiles', { topicId: topic.id })` → `files`（数组）或 `error`；依赖 `open`、`topic.id`、`topic.updatedAt`。
- `!open` 返回 `null`。
- 渲染：标题、错误、加载中、空（`topic.noFiles`）或文件按钮列表（`file.name` + `Math.max(1, Math.round(size / 1024)) + ' KB'`；点击 → `onOpenFile(file.name)`）。

**`ColorSelect({ value, onChange, t })`**

- 自绘下拉（不用原生 `<select>`）：按钮显示当前色块 + `topic.noColor` 或 `topic.color.<key>`，点开后的 `role="listbox"` 里「不标色」和 9 个颜色每项前都有一个 `.vl-color-swatch` 色块。
- 选中某项 → 关闭菜单，值变化时调 `onChange(key)`（空串表示不标色）；点外部或按 Escape 关闭。`TopicView` 用 `key: page` 让它切页时重置展开状态。

### 5.5 ViewBlock 与五个图块组件

字段说明和硬校验的单一来源是 [src/shared/view-schema.js](../src/shared/view-schema.js) 的 `VIEW_SCHEMA`：每条有 `kind`、`fields`、`check`（`viewIssue(o)` 返回 '' 或一条原因）；`VIEW_KINDS` 也从它导出。`buildAskPrompt` 的 Answer format 后会附上由 `VIEW_SCHEMA.fields` 生成的 View fields 速查。`inspectAnswer(text)` 的 `dropped[].reason` 就是 `viewIssue` 的原因。

**`Blocks({ blocks, onOpenFile, keepable = false, onKeep = () => {}, stepKey = '' })`**

`arr(blocks).map((block, i) => ...)`：

- `block.t === 'text'` → `<div className="vl-md">{renderMarkdown(block.md, 'b' + i)}</div>`
- `block.t === 'view'` → 每个 `ViewBlock` 外面包 `VlErrorBoundary`（`key: i, t: tr`），并传 `stepKey: stepKey ? stepKey + ':' + i : ''`
- `block.t === 'saved'` → `<button className="vl-saved-btn" onClick={() => onOpenFile(name)}>`，`name = block.path.replace(/^\.?\/?files\//, '')`，文案 `t('topic.savedFiles', { name })`，`block.note` 用 `<small>` 显示
- 其它返回 `null`。

**`ViewBlock({ block, onOpenFile, keepable, onKeep, stepKey })`**

- `const drawSafe = useMemo(() => (block && block.kind === 'draw' ? sanitizeSvg(block.svg) : ''), [block && block.kind, block && block.svg])` **无条件调用**（所有 kind 都走同一个 hooks 顺序；修掉了之前 `draw` 分支里才调 `useMemo` 的 hooks 顺序违规）。

| `block.kind` | 渲染 |
| --- | --- |
| `draw` | 用上面的 `drawSafe` → `.vl-view.vl-figure-host`：title、`.vl-svg-wrap`（`dangerouslySetInnerHTML`）、`keepable` 时右上角 ★/☆ 按钮（`kept = !!block.kept`，点击 `onKeep`） |
| `steps` | `StepsBlock`（`keepable: false`） |
| `compare` | `CompareBlock` |
| `instance` | `InstanceBlock` |
| `formula` | `FormulaBlock` |
| 其它 | `null` |

**`StepsBlock({ block, onOpenFile, keepable, onKeep, kept, stepKey })`**

- `steps = arr(block.steps)`；`layer = typeof block.svg === 'string'`（一张完整的图 + `data-step` 显隐）或每页自带 `step.svg`。
- `index` 初始值：`stepMemory.get(stepKey)` 是整数就用它，否则 0；`setStep(n)` 夹到 `0..total−1` 并写回 `stepMemory`（**同一次页面会话内，离开再回来保持**；刷新页面重置）。
- `total = Math.max(1, steps.length)`；`current = clamp(index)`。
- effect（依赖 `current, safe, layer`）：在 `rootRef` 内——
  - `[data-step]`：值匹配 `/^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/`；`current + 1 < start` 或 `> end` → 加 `vl-step-off`（隐藏），否则去掉。
  - `[data-say]`：`parseInt` 为 n；`current + 1 < n` → `vl-step-off`；`current + 1 > n` → `vl-step-said`（变淡）；否则去掉两个类。
- 显示：title；有任一 `step.md` 时显示当前步的 `.vl-step-caption`（`renderMarkdown`）；`layer` → 一个 `<div className="vl-svg-wrap" ref={rootRef} dangerouslySetInnerHTML={safe}>`；否则显示当前步的 `sanitizeSvg(step.svg)`；翻页条：`←`（到 0 禁用）、每页一个 `.vl-step-dot`（`on` 当前；`aria-label = i + 1`）、`→`（到最后禁用）；`keepable` 时还有 ★/☆（从 `ViewBlock` 调用时 `keepable: false`，所以 `steps` 不能收藏）。
- 说明：`data-step` 可写 `"2"` 或 `"2-3"`；不标的东西从第 1 页起一直在。`steps[].say` 是给提示词和目录用的纯文字，页面不显示（`md` 才会显示在图上方的 caption 里）。

**`CompareBlock({ block })`**

`items = arr(block.items).slice(0, 4)`、`rows = arr(block.rows).slice(0, 8)`；表格 `thead` 第一格空 + 各 `item.name`；`tbody` 每行 `th = row.aspect`、`td = arr(row.values)[j] ?? ''`；`block.title` 显示在 `.vl-view-title`；`block.bottom` 显示为一段。文本都是纯文本（不渲染 Markdown）。

**`InstanceBlock({ block })`**

- 有非空 `block.code`：按行拆（最多 60 行），`marks` 中 `Number.isInteger(line)` 的建 `Map<line, 序号>`；每行 `span.vl-instance-line`（命中时加 `mk`），行号放在 `<i>`，行尾显示序号；下方 `<ol class="vl-instance-notes">` 用 `tr('topic.lineNote', { n, note })`。
- 否则：`block.rows.slice(0, 12)` 渲染成 `<dl class="vl-parts">`（`dt = label`，`dd = value`）。
- `block.title` 都会显示。

**`FormulaBlock({ block })`**

`block.title`、`.vl-formula` 里的 `block.tex` 原文、`block.parts`（`dt = sym`，`dd = means`）、`block.read` 段落。**不渲染 LaTeX**（纯文本显示 tex）。

### 5.6 ReviewView

`ReviewView({ deps, t, store })`

- state：`data`、`pausedData`、`showPaused`、`index`、`revealed`、`loading`、`error`、`ratingBusy`、`done`、`fileModal`。
- `load()`：并行 `deps.call('listDue', { limit: 5 })` 与 `deps.call('listDue', { limit: 50, paused: true })` → `setData(res)` / `setPausedData(paused)`；重置 `done=false`、`index=0`、`revealed=false`。用 `loadSeq` ref 防乱序（过期响应丢弃），`finally` 只由最新请求清 `loading`；挂载时调一次，顶栏「重试」在 `loading || ratingBusy` 时禁用。
- `items = arr(data?.items)`；`item = items[index] || null`；`answerQA = item?.kind === 'answer' ? data?.qas?.[item.qaId] : null`；`pausedItems = arr(pausedData?.items)`、`pausedCount = pausedData?.pausedCount ?? pausedItems.length`。
- `rate(rating)`：`deps.call('rateReview', { itemId: item.id, rating, expectedDueAt: item.dueAt })`（幂等防重）→ `deps.refreshHome()` → 还有下一条则 `index + 1`、`revealed=false`；最后一条 → `setDone(true)` → `await load()` → `setDone(true)`。
- `pauseCurrent()` / `resumeItem(itemId)`：`deps.call('setReviewActive', { itemId, active: false | true })` → `deps.refreshHome()` → `await load()`；失败设 `error`。
- `openFile(name)`：`deps.call('readFile', { topicId: item.topicId, name })` → `fileModal`。
- 渲染：顶栏（← 学习、标题 `review.title`、暂停列表切换 `review.showPaused` / `review.hidePaused`（带 `(N)`）、重试 `common.retry` → `load`）；错误 banner；加载中；`showPaused` 时显示暂停列表卡片（`review.pausedHint`；每条 prompt + 「恢复」`review.resume`；空列表 `review.noPaused`），其余卡片分支在 `showPaused` 时隐藏：
  - `done && !items.length`：`review.done` + `review.nothingDue` + 回首页；
  - `done && items.length`：`review.done` + 「再来几道」→ `load()`；
  - `!done && !item`：`review.nothingDue` + 回首页；
  - `!done && item`：来源 `review.source`（topicTitle）、进度 `review.progress`（n）、`item.prompt`；未揭示 → 若 `question` 型有 `choices` 先列出选项（`ul.vl-review-choices`，揭示前展示），再 `review.answerHint` + 「显示答案」；已揭示 → `.vl-review-answer`（answer 型：`Blocks` 渲染 `answerQA.blocks`；question 型：`topic.modelAnswer` + 答案文本（选择题取正确 choice 的 text）/ explanation）+ 三个评分按钮 `review.again / hard / good` + 「暂停」`review.pause`（`ratingBusy` 时都 disabled）。
- 顶栏返回 → `store.set({ route: { kind: 'home' } })`。

### 5.7 侧边栏：SidebarIcon、SidebarDot

- **`SidebarIcon({ size = 16 })`**：一个 24×24 viewBox 的线框书本 SVG（`stroke="currentColor"`、`strokeWidth 1.7`、`aria-hidden`），只负责显示。
- **`SidebarDot({ wide, t: slotT })`**：`useUiStore(window.__vlStore)`；`!snap.dueCount` → `null`；否则 `<span className="vl-sidebar-dot" title={slotT('sidebar.dot')} aria-label={slotT('sidebar.dot')}>`。`wide` 未使用。

### 5.8 辅助函数（非组件）

| 函数 | 说明 |
| --- | --- |
| `cls(...parts)` | 过滤假值后 `join(' ')` |
| `sleep(ms)` / `unwrap(response)` | 从 [src/shared/job-wait.js](../src/shared/job-wait.js) 导入；延时 / 拆远程 envelope |
| `newId()` | `Date.now().toString(36) + Math.random().toString(36).slice(2, 6)`（客户端 thread id） |
| `plain(text)` / `short(text, n)` | `plain` 来自 [src/shared/marks.js](../src/shared/marks.js) 的 `plainText`（压缩空白）；`short` 截断加 `…` |
| `arr(value)` | 不是数组就 `[]` |
| `safeUrl(url)` | 只放行 `http(s)://` 的 URL（来源链接用） |
| `ago(iso, t)` | 相对时间：今天 / Nm / Nh / 1d / M/D |
| `pageQAs`、`qaById`、`anchorOf`、`retellOf`、`parentOf`、`retellPages`、`notesOn`、`notePages` | 见 § 7；其中与 Host `prompt.js` 同名的规则一致，`notesOn` / `notePages` / `retellPages` 是客户端独有 |
| `pathTo`、`pageLabel`、`allPages` | 旧辅助函数，**目前没有调用**（`pathTo` / `pageLabel` 与 TopicView 里的 `pathFor` / `labelFor` 重复；见 § 10） |
| `partialBlocks(text)` | 流式回答的局部解析：`scan` 出完整对象 → `toBlocks`；`tail >= 0` 时 `repair(text.slice(tail))`，识别为 text / view 就追加 |
| `parseSvgDocument` / `repairSvgSource` / `sanitizeSvg` | SVG 清理（见 § 8） |
| `renderInline` / `renderMarkdown` | 极简 Markdown 渲染（见 § 8） |
| `installStyles()` | 创建 `<style id="vl-styles">`，返回移除函数 |
| `textOffset` / `locate` / `wrapRange` / `clearDecorations` / `applyDecorations` | 选区偏移、锚点定位（`locate` = `locateMark`，重复短语取离原偏移最近的一处）、把范围包成 `<mark>` / `<span>` / `<tspan>`、清装饰 |
| `selectionInfo` / `trimRange` | 读当前选区并归一化为 `{qaId, in, start, end, full, rect}` / 去两端空白（`trimRange` 与 `mergeMarks` 来自 `marks.js`） |
| `useUiStore(store)` / `createUiStore()` | 见 § 3.2 |

## 6. 远程 API 契约

共 **24 个方法**：22 个 unary + 2 个 stream（`watchJob`、`watchChanges`）。unary 调用方式：`deps.call('<method>', input)` → `child.remote.vibeLearning[method]`（传入 input）→ `unwrap`。成功得到 `value`；同步方法失败会抛 `Error(message)`；异步 job 的失败从流终态帧或 `pollJob` 的 `error` 得到（`waitForJob` 抛 `Error`，并带 `code`）。stream 方法不能用 `call`（没有 envelope）：用 `deps.api().watchJob(input)` / `watchChanges(input)` 得到异步迭代器，`for await` 消费（见 6.3）。入参必须是普通对象（数组 / null 会触发 codec 错误）。

### 6.1 方法表

| 方法 | 入参 | 返回 `value` | 主要错误 |
| --- | --- | --- | --- |
| `home()` | `{}` | `{ topics, models, dueCount, pendingOpen }`（见 6.2） | — |
| `getTopic` | `{ topicId }` | `{ topic }`（`qas` 按 `at` 升序） | `Topic not found` |
| `createTopic` | `{ q }` | `{ topicId }`；同步起 `prepare` | `Question must be between 1 and 4000 characters` |
| `deleteTopic` | `{ topicId }` | `{ ok: true }`；取消该主题运行中的 job，目录软删除 | `Topic not found` |
| `setTopicModel` | `{ topicId, model }`：`null` 或 `{ provider, model, reasoningEffort? }` | `{ topic }` | `Topic not found`；非法 model 被 `cleanModel` 变成 `null`（不报错） |
| `setTopicPermission` | `{ topicId, mode, folders }` | `{ topic }` | `Topic not found`、`Invalid permission mode` |
| `getSettings` | `{}` | `{ defaultModel, defaultPermission }` | — |
| `setSettings` | `{ defaultModel, defaultPermission }`（`defaultModel` 缺省按 `null`） | 保存后的 settings | `Invalid default model`、`Invalid permission mode` |
| `ask` | `{ topicId, question, thread?, anchor?, retell?, card? }` | `{ jobId }` | `Topic not found`、`Question is required` |
| `pollJob` | `{ jobId }` | `{ id, type, topicId, status, text, statusKey, result, error }`；取消后立即是 `status: 'error', error: 'cancelled'` | `Job not found` |
| `cancelJob` | `{ jobId }` | `{ ok: true }`；立即结算为 `error: 'cancelled'` 并 abort 子 agent | `Job not found` |
| `updateQA` | `{ topicId, qaId, patch }` | `{ qa }`；`marks` / `qmarks` / `color` 清洗；`blocks` 只能切换已有 `draw` 块的 `kept` | `Topic not found`、`Answer not found` |
| `deleteNote` | `{ topicId, ids: string[] }` | `{ topic }` | `Topic not found` |
| `listFiles` | `{ topicId }` | `{ files: [{ name, size, mtime }] }` | `Topic not found` |
| `readFile` | `{ topicId, name }` | `{ file: { name, text, mtime } }` | `Topic not found`、`File not found`、`Not a file`、`File is too large` |
| `generateSelfTest` | `{ topicId, qaId }` | `{ jobId }`；job 结果 `{ quiz }` | `Topic not found`、`Answer not found` |
| `submitSelfTest` | `{ topicId, quizId, answers }` | `{ jobId }`；job 结果 `{ results, quiz }` | `Topic not found`、`Self-test not found` |
| `addToReview` | `{ topicId, qaId }` | `{ item, created, reactivated? }`；已暂停的同类项会重新激活并返回 `reactivated: true` | `Topic not found`、`Answer not found` |
| `listDue` | `{ limit?, paused? }`（默认 5，夹到 1–50；`paused: true` 返回暂停项） | `{ items, qas, dueCount, pausedCount }` | — |
| `rateReview` | `{ itemId, rating, expectedDueAt? }`：`again` / `hard` / `good` | `{ item, dueCount, alreadyRated? }`；`expectedDueAt` 与当前 `dueAt` 不等时返回 `alreadyRated: true` 且不推进 | `Invalid review rating`、`Review item not found`、`Review item is not active` |
| `setReviewActive` | `{ itemId, active }`（`active` 必须是 boolean） | `{ item, dueCount }` | `Invalid active flag`、`Review item not found` |
| `consumeOpen` | `{ seq? }` | `{ pendingOpen, current }`；`seq` 匹配（或未传）才返回并清空 | — |
| `watchJob`（stream） | `{ jobId }` | 异步迭代器，帧见 6.3 | `Job not found` |
| `watchChanges`（stream） | `{ since? }` | 异步迭代器，帧见 6.3 | — |

### 6.2 返回值形状（客户端实际读取的字段）

```js
// home()
{
  topics: [{ id, title, scope, count, last, at, preparing, prepError }],
  models: [{ topicId, topicTitle, qaId, thread, index, title, alt, svg, at }],
  dueCount: 3,
  pendingOpen: null | { topicId: string | null, ask?: string, at: number, seq: number },
}

// getTopic → topic（完整结构见 architecture.md § 5）
// pollJob
{ id, type: 'prepare'|'ask'|'self-test'|'grade', topicId, status: 'running'|'done'|'error',
  text, statusKey: ''|'thinking'|'writing'|'researching', result, error }

// listDue（paused: true 时 items 是暂停项，按 updatedAt 降序）
{ items: [{ ...reviewItem, topicTitle }], qas: { [qaId]: QA }, dueCount, pausedCount }

// rateReview
{ item, dueCount, alreadyRated?: true }

// addToReview
{ item, created, reactivated?: true }

// setReviewActive
{ item, dueCount }

// consumeOpen
{ pendingOpen: null | { topicId, ask?, at, seq }, current: null | { topicId, ask?, at, seq } }

// watchJob 帧
{ type: 'open', job }
{ type: 'delta', delta, offset, reset, statusKey }
{ type: 'done', status: 'done', result, error: null, offset }
{ type: 'error', status: 'error', result: null, error, offset }

// watchChanges 帧
{ type: 'hello', seq, reset }
{ type: 'change', seq, scope: 'home' | 'topic', topicId?, at }

// listFiles
{ files: [{ name, size, mtime }] }

// readFile
{ file: { name, text, mtime } }
```

各 job 的 `result`：

| job | `result` |
| --- | --- |
| `prepare` | `{}` |
| `ask` | `{ qaId }` |
| `self-test` | `{ quiz }` |
| `grade` | `{ results: [{ id, correct, feedback }], quiz }` |

`patch` 里客户端实际用到的 key：`marks`、`qmarks`（数组）、`color`（字符串或 `null`）、`blocks`（完整数组，用于 `kept`）。`updateQA` 会清洗这些字段：`marks` / `qmarks` 最多 500 条（`start` / `end` 取非负整数，`text` ≤4000）；`color` trim 后 ≤32（空串 / `null` 删除）；`blocks` 只能对已有 `draw` 块切换 `kept`，不能替换 svg 或其它块内容。

`pendingOpen`：见 [架构 § 5.6](./architecture.md#56-settingsjsonprofilejsonpendingopen)。

### 6.3 流式方法（`watchJob` / `watchChanges`）

两个 stream 方法的 descriptor 带 `mode: 'stream'` 与 `cancellation: { parameter: 'signal' }`。调用 `deps.api().watchJob({ jobId })` / `watchChanges({ since? })` 得到异步迭代器（可 `handle.dispose?.()`）；没有 `unwrap` / envelope。

**`watchJob({ jobId })`** 的帧：

- `{ type: 'open', job }`：初始快照（`publicJob`，字段同 `pollJob`）；job 已终态时随后直接发终态帧并结束。
- `{ type: 'delta', delta, offset, reset, statusKey }`：增量文本；`reset: true` 时 `delta` 是完整当前文本（整段替换），否则追加到客户端已收文本；`offset` 是当前字符偏移。
- `{ type: 'done', status: 'done', result, error: null, offset }` 或 `{ type: 'error', status: 'error', result: null, error, offset }`：终态帧，发完即结束。
- **断流不等于取消**：关闭 / `dispose()` 流、signal abort 只取消订阅，Host 的 job 继续跑；要取消必须显式 `cancelJob({ jobId })`。客户端 `waitForJob` 在流异常时退回 `pollJob` 轮询，15 分钟超时会调 `cancelJob` 再抛 `code: 'timeout'`。

**`watchChanges({ since? })`** 的帧：

- `{ type: 'hello', seq, reset }`：`seq` 是当前序号；`reset: true` 表示没传 `since` 或 `since` 已不在 256 条环形缓冲内，客户端应重读 `home()`。
- `{ type: 'change', seq, scope: 'home' | 'topic', topicId?, at }`：失效令牌，不携带业务数据。`since` 在环内时先回放漏掉的 change（`reset: false`）。
- 客户端重连：800 ms 起、每次 +800 ms、上限 8 s，带最后的 `since`；`hello.reset` / `scope === 'home'` 时 `refreshHome()`，任何 change 都经 `subscribeTopic` 通知 `TopicView`。

## 7. 数据契约（客户端视角）

完整字段与校验见 [架构与数据流 § 5](./architecture.md#5-数据模型)。客户端读写这些字段：

| 对象 | 客户端读 / 写 |
| --- | --- |
| `topic` | 读 `id`、`title`、`scope`、`sources`、`starters`（可能为空）、`preparing`（Host 现算，不落盘）、`prepError`、`model`、`permission`、`qas`、`reviewItems`、`updatedAt`；`quizzes` 不直接读（经自测 job 结果）；`learner` 只由 Host 使用。写通过服务方法 |
| `qa` | 读 `id`、`q`、`blocks`、`thread`、`anchor`、`retell`、`marks`、`qmarks`、`color`、`interrupted`；新 QA 由 Host 创建（`at`、`model`、`sessionId` 客户端不读） |
| `anchor` | `{ qa, start, end, text }`；`start/end` 是相对回答根 `textContent` 的字符偏移（`trimRange` 后的） |
| `mark` / `qmark` | `{ start, end, text }`，相对回答 / 问题根 `textContent` |
| `block` | `{ t: 'text', md }` / `{ t: 'view', kind, ... }` / `{ t: 'saved', path, note? }`；`draw` 可带 `kept`（只能由学习者点 ★ 写；模型写的会被白名单剥离） |
| `quiz` | 读 `id`、`questions[]`（`id`、`kind`、`prompt`、`choices?`、`answer`、`explanation`）；`results` 来自 job 结果。`qaId`、`status`、`answers`、`gradedAt` 由 Host 维护 |
| `reviewItem` | 客户端读 `id`、`topicId`、`kind`、`qaId`、`prompt`、`choices?`、`answer?`、`explanation?`、`active`、`dueAt`（`listDue` 还给每项加 `topicTitle`）；`fsrs`（FSRS-6 状态：`due`、`stability`、`difficulty`、`elapsed_days`、`scheduled_days`、`reps`、`lapses`、`learning_steps`、`state`、`last_review`）、`interval`、`ease`（旧字段，不再驱动排期）、`quizId`、`questionId`、`lastRating?`、`lastReviewedAt?` 等由 Host 维护 |
| `settings` | `defaultModel`、`defaultPermission: { mode, folders }` |
| `catalog` | `{ groups: [{ id, name, models: [{ id, name, reasoning: { efforts, defaultEffort } }] }] }` |
| `homeData` | `home()` 的返回（见 6.2） |

**页面 / thread 的规则（客户端与 Host 一致）**

- `pageQAs(topic, thread)`：`(qa.thread || '') === (thread || '')`。
- `anchorOf(topic, thread)`：该 thread 里第一个带 `anchor` 的问答的 anchor。
- `retellOf(topic, thread)`：该 thread 里第一个带 `retell` 的问答的 retell（`thread === '~r'` 或空 → null）。
- `parentOf(topic, thread)`：复述页 → `'~r'`；备注页 → `anchor.qa` 所在问答的 thread；否则 `''`。
- `notesOn(topic, qaId)`：所有 `anchor.qa === qaId` 的 thread（去重、按 `anchor.start` 排序）。
- `notePages(topic, thread)`：从该 thread 出发，广度优先收集它以及挂在它下面所有子孙备注页的 thread（删备注时用）。
- `retellPages(topic)`：所有带 `retell` 的 thread（去重、保持 `qas` 顺序）。
- 复述页的 `thread` 和备注页的 `thread` 都是客户端 `newId()` 生成的；根页是 `''`；`~r` 只是目录里的伪分组，不是真正的 thread。

**客户端对块内容的渲染上限**

| 块 | 上限 / 行为 |
| --- | --- |
| `compare` | `items.slice(0, 4)`、`rows.slice(0, 8)` |
| `instance`（code） | 最多 60 行；`marks[].line` 必须是整数 |
| `instance`（rows） | 最多 12 行 |
| `steps` | 页数按 `steps.length`；无上限截断；当前步 index 夹在 `0..total−1` |
| `draw` / `steps` 的 svg | 经 `sanitizeSvg`；解析失败 → 空字符串（不显示图） |
| `draw` 的 `kept` | 只由学习者点 ★ 经 `updateQA` 写入；`toBlocks` 解析时剥离模型自写的 `kept` |
| `saved` | 点击 → `onOpenFile(name)`；`name` 去掉开头的 `files/` |

## 8. 样式、主题与国际化

### 8.1 CSS

- 整个样式是一个模板字符串 `CSS`；`installStyles()` 往 `document.head` 插入 `<style id="vl-styles">`（只插一次；返回移除函数）。改样式改 `CSS` 字符串，不需要单独文件。
- 类名前缀统一 `vl-`；状态类有 `on`（激活）、`now`（当前目录项）、`arm`（删除待确认）、`mk`（instance 命中行）、`vl-mcur`（地图当前页）、`vl-step-off` / `vl-step-said`（分步图）等。
- 主要布局：
  - `.vl-root`：`height: 100%; overflow: auto; container-type: inline-size;`，顶部留 `--dsh-frame-top-clearance`。
  - `.vl-topic-header`：`position: sticky; top: 0; z-index: 30; background: var(--vl-bg)`，包住 `.vl-topic-topbar` 与展开的 `.vl-topic-panel`（`max-height: 55vh; overflow: auto`）；主题页里 `.vl-topic-topbar` 改为 `position: static`，所以资料 / 设置面板固定在按钮栏下方、不随页面滚动跑出视野。复习页的 `.vl-topic-topbar` 仍是 `position: sticky`。`.vl-toc` 也 sticky（top 58px）。
  - `.vl-topic-grid`：`190px minmax(0, 1fr) 290px`（目录 / 主栏 / 备注栏）。
  - `@container (max-width: 1050px)`：两列（目录 + 主栏），备注栏落到主栏下面并改为静态排布；`@container (max-width: 760px)`：单列，隐藏目录。
  - `@media (prefers-reduced-motion: reduce)`：禁用 transition / animation / smooth scroll。
- 主题变量（`.vl-root` 上把 DSH token 映射成 `--vl-*`，缺省值兜底）：

  | `--vl-*` | 来源 DSH token | 用途 |
  | --- | --- | --- |
  | `--vl-bg` | `--dsw-alias-bg-base` | 页面底 |
  | `--vl-surface` | `--dsw-alias-bg-layer-1` | 卡片 / 输入框底 |
  | `--vl-surface-2` | `--dsw-alias-bg-layer-2` | 次层 |
  | `--vl-border` / `--vl-border-2` | `--dsw-alias-border-l1` / `-l2` | 边框 |
  | `--vl-text` / `--vl-text-2` | `--dsw-alias-label-primary` / `-secondary` | 文字 |
  | `--vl-accent` | `--dsw-alias-brand-primary` | 主色 |
  | `--vl-ok` / `--vl-warn` / `--vl-error` | `--dsw-alias-state-success-primary` / `warn` / `error` | 状态色 |

  另外给模型画的 SVG 定义了回答格式里约定的别名：`--ink`、`--ink-2`、`--ink-3`、`--rule`、`--sheet`、`--paper`、`--code-bg`、`--accent`、`--accent-soft`、`--marker`、`--ok`、`--r-causes`、`--r-contrast`。**改主题 token 映射时，这些别名必须一起保持可用**，否则模型写的 `fill:var(--accent)` 之类会失效。
- 页面颜色 `PALETTE`（9 个，供 `color` 字段）：`red #fca5a5`、`orange #fdba74`、`yellow #fde68a`、`green #86efac`、`teal #5eead4`、`blue #93c5fd`、`purple #c4b5fd`、`pink #f9a8d4`、`gray #cbd5e1`。目录色点、地图块淡底、`ColorSelect` 的 value 都用这个 key；下拉里每个选项前有对应色块（`.vl-color-swatch`），名称用 `t('topic.color.<key>')`，中文界面显示中文色名。
- 表单控件重置用 `.vl-root :where(button, textarea, input, select) { font: inherit; color: inherit; }`（`:where` 不抬高优先级），这样 `.vl-btn` / `.vl-btn.primary` / `.vl-round-send` 等类选择器的颜色不会被 `color: inherit` 盖掉。主按钮（`.vl-root .vl-btn.primary`、`.vl-root .vl-round-send`）统一是 `background: var(--vl-accent); color: var(--vl-bg)`：深色主题下白底深字，浅色主题下黑底白字。

### 8.2 SVG 清理（`sanitizeSvg`）

模型生成的 SVG 是不可信内容，进 DOM 前必须过 `sanitizeSvg`：

1. 不是以 `<svg` 开头、或没有 `DOMParser` → 返回 `''`。
2. 解析前 `svgWithNamespace`（[src/shared/svg-source.js](../src/shared/svg-source.js)）在根 `<svg>` 缺小写 `xmlns` 时补上 `xmlns="http://www.w3.org/2000/svg"`（`XMLNS` 大写不算声明；模型按 answer-spec 示例不带 xmlns；否则解析后元素 `namespaceURI` 为 `null`，会被第 4 步的命名空间检查删光）。`DOMParser().parseFromString(source, 'image/svg+xml')`；有 `parsererror` 时用 `repairSvgSource` 修一遍再解析：**只把 `amp|lt|gt|quot|apos|#\d+|#x…;` 视为已知实体**，裸 `&` 与 `&nbsp;` 等未知命名实体都转义成字面文本（`&amp;…`），把 `style="…="value""` 这类坏引号折叠回 `:value`（最多 5 轮），给未加引号的属性值补双引号（`fill=red` → `fill="red"`），并按**区分大小写**的属性名去重（保留第一个值，如 `data-step="2-2" data-step="2"` → `data-step="2-2"`；`viewbox` 与 `viewBox` 是两个属性，不互相覆盖）。仍失败 → `''`。
3. **根 `<svg>` 本身也参与** id 前缀与属性清理（`[svg, ...svg.querySelectorAll('*')]`，以前 `querySelectorAll('*')` 漏掉根）：给所有 `[id]` 加前缀 `vl<序号>-`（`svgSeq` 自增），记录 `idMap`；之后把 `url(#id)`（大小写不敏感）与整值 `#id`（trim 后）重写为新 id。
4. 禁用标签统一小写比较并扩充：`script`、`style`、`foreignobject`、`image`、`a`、`iframe`、`object`、`embed`、`audio`、`video`、`link`、`meta`、`base`、`form`、`input`、`button`、`textarea`、`select`、`option`、`template`、`portal`、`frame`、`frameset`、`applet`；非 SVG / XLink 命名空间的元素也删掉（第 2 步已给缺 xmlns 的模型 SVG 补上 SVG 命名空间，所以这条不会误删；显式声明为其他命名空间的元素仍删掉）。
5. `style` 属性先经 `sanitizeSvgStyle`（[src/shared/svg-source.js](../src/shared/svg-source.js)）：只保留绘图相关声明，删除 `position` / `inset` / `top/left/right/bottom` / `z-index` / `width/height/min/max` / `overflow` / `background*` / `content` 等属性，以及 `@import`、`expression(`、`image-set(`、`cross-fade(`、`javascript:`、`vbscript:`、`behavior:`、`-moz-binding`、`element(` 等危险值。再删 `on*` 属性与禁用属性 `src` / `srcset` / `srcdoc` / `formaction` / `action` / `background` / `poster` / `dynsrc` / `lowsrc` / `ping` / `xml:base`；`href` / `xlink:href` 只允许以 `#` 开头；值里以协议位置出现的 `javascript:` / `data:` / `vbscript:`（不误伤 `metadata:` 这类子串）、非 `#` 的 `url(...)` 或 `expression(` 的属性删除。
6. 去掉根 `<svg>` 的 `width` / `height`；补 `preserveAspectRatio="xMidYMid meet"` 和 `role="img"`；`XMLSerializer().serializeToString(svg)`。
7. 用 `dangerouslySetInnerHTML` 插入 `.vl-svg-wrap`（CSS 限制 `max-height: 620px`、`width: 100%`、`height: auto`）。

### 8.3 Markdown

`renderMarkdown(md, keyPrefix)` 是手写的小渲染器（不引库、输出 React 元素所以无需 HTML 转义）：

- 用 ``` 分块：奇数段是代码块（取第一行换行后的内容，`<pre class="vl-code-block"><code>`）。
- 其它段按空行分段：单行且以 1–4 个 `#` 开头 → `h3`–`h6`（`level = # 数 + 2`）；每行都以 `- ` / `* ` 开头 → `<ul class="vl-md-list">`；否则 `<p class="vl-md-p">`，行间用 `<br>`。
- 行内（`renderInline`）：`**粗体**`、`` `行内代码` ``、`[文字](https://…)`（`target=_blank rel=noopener noreferrer`）、`*斜体*`。
- **不支持**表格、图片、嵌套列表、引用块；`text` 块的 md 才走它，`compare` / `instance` / `formula` 的文本是纯文本。

### 8.4 i18n

- 命名空间 `vibeLearning`；`t = ctx.locale.bind(NS)`。
- 新文案必须**同时**加到 `dictionary.js` 的 `zh` 和 `en`（当前各 268 个 key，必须保持集合一致）。
- 带参数的 key 用 `{n}`、`{q}`、`{name}`、`{title}` 这类占位符，调用处传第二个参数（`t('home.questionCount', { n })`）。
- 组件内通过 `t` prop 取；组件外的辅助函数通过模块级 `tr`。

## 9. 扩展指南

| 想做的事 | 要改的地方 |
| --- | --- |
| 新增一种 `view.kind` | ① [src/shared/view-schema.js](../src/shared/view-schema.js) 的 `VIEW_SCHEMA`（`VIEW_KINDS` / `viewIssue` 从它导出，`toBlocks` 用它）；② `ViewBlock` 的分发与一个新组件；③ [prompts/answer-spec.md](../prompts/answer-spec.md) 里告诉模型怎么写；④ CSS；⑤ 单测（`toBlocks` 能通过校验，`test/view-schema.test.mjs` 会查 answer-spec 同步）；⑥ 本文件与架构文档 |
| 新增远程方法 | ① 在 [src/host/remote.js](../src/host/remote.js) 的 `REMOTE_METHODS`（unary）或 `REMOTE_STREAM_METHODS`（stream）里加名字——`REMOTE_DESCRIPTORS` 会自动生成，Host 与 Client 都从 `createClientRemoteContribution()` 消费同一份；② 在 `VibeLearningService` 里实现同名方法（stream 用 `async *method(input, signal)`）；③ 客户端 unary 用 `deps.call('method', input)`，stream 用 `deps.api().method(input)` 异步迭代。typert 的 schema 目前是空数组，不需要另写 schema |
| 新增 UI 文案 | `dictionary.js` 的 `zh` 与 `en` 同时加 key；用 `t('key')` / `t('key', { n })` |
| 新增主题字段 | ① `VibeStore.createTopic` 与 `loadTopic` 的兜底；② 相关 service 方法；③ 客户端读取点；④ 文档 § 5 |
| 新增或改样式 | 改 `CSS` 模板字符串；颜色走 `--vl-*` 映射；不要写死浅色 / 深色 |
| 改 `/learn` 行为 | [src/host/index.js](../src/host/index.js) 的 `commands.register` handler（改完记得 `publishChange('home')`）；`pendingOpen` 的消费在客户端 `refreshHome` 里调 `consumeOpen({ seq })` |
| 改模型 / 权限设置 UI | `SettingsPanel`（主题）与 `HomeSettingsDialog`（默认）；后端 `setTopicModel` / `setTopicPermission` / `setSettings` |
| 改回答格式 | [prompts/answer-spec.md](../prompts/answer-spec.md)（Host 启动时读入，改完要重载 Host）；可能同步 `view-schema.js` 的 `VIEW_SCHEMA` |

## 10. 已知的重复与遗留

读代码时会碰到、但不影响当前行为的东西：

- `allPages`、`pathTo`、`pageLabel` 只有定义，没有调用（`TopicView` 内有等价的 `pathFor`、`labelFor`）。可以删，或让 TopicView 复用它们。
- Host 的 `buildReviewAnswerPrompt`（prompt.js）与 `displayPath`（permissions.js）没有调用方。
- `SidebarDot` 的 `wide` prop 未使用；`StepsBlock` / `ViewBlock` 的 `onOpenFile` 参数目前没有实际使用（`saved` 块在 `Blocks` 里直接处理）。
- `topic.schema` 只写不读；`qa.interrupted` 客户端会显示提示但 Host 目前不写这个字段。
- `waitForJob` 默认 15 分钟硬超时；`timeoutMs` / `pollIntervalMs` / `maxPollFailures` 是仅供测试覆盖的 options 参数，UI 不暴露配置。
