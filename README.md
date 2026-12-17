# Vibe Learning · DSH 原生学习插件

在 DeepSeek Harness（DSH）里围绕**自己的问题**学一样东西。一个主题从一句话开始：先做背景准备，再给你图文解释；你可以追问、选中文字记笔记、用自己的话复述、做自测，让错题按间隔回到你面前。

本插件是原 vibe-learning 思路的 **DSH 原生版**：不是独立网页，也不依赖 Claude Code CLI；模型、工具、界面文案、存储都在 DSH 内。

## 现在就能用

- 侧边栏点 **「学习」**（图标是一本书）打开 Vibe Learning 首页，在 **「想学什么？」** 里输入一句话回车创建主题。
- 或在一个普通对话里输入 **`/learn 一句话`**：会自动创建主题并切到学习面板。`/learn` 不带内容时只打开面板。
- 第一次创建主题时，你在首页写的那句话就是**第一个问题**：页面会立刻把它显示出来并开始回答；同时后台做一次**背景准备**（标题、范围、简述、来源、引导问题）。之后每个问题都按学习者的上下文生成回答。
- 回答里的图使用 DSH 内的可交互块：`draw`（一张图）、`steps`（分步揭示）、`compare`、`instance`、`formula`。图是 SVG，点击 ‹ › 或圆点翻步。
- 选中回答或问题里的文字会弹出工具条：**「问这段」**（锚定追问）、**「标记」**。右侧 **笔记** 栏的卡片对齐它引用的那段文字：卡片里能看到问答、可以继续「追问…」，点卡片展开成整页，也可以删除；笔记页里可以继续追问、再画备注。**「地图」** 一页一块，从左往右按从属关系用线连起来（问题、标记、备注），点一行就跳过去。
- 顶栏（**← 学习 · 主题名 · 地图 资料 设置**）滚动时固定在顶部。分步图会记住你看到第几步：离开再进入同一页不会重置（同一次页面会话内）。
- 每条回答下面有 **「复述」**、**「自测」**、**「加入复习」**：
  - 「复述」：你用自己的话讲一遍，模型会画出“你讲的模型”并指出漏掉或讲错的地方；带 ★ 的图可以收进首页的 **思维模型**。
  - 「自测」：根据该回答生成 2–4 道选择/简答题，提交后逐题批改讲解。**答错的题自动进入复习**；答对不会。
  - 「加入复习」：手动把该回答加入复习。
- 首页有到期复习时出现 **「今天回来看看」/「开始复习」**；侧边栏的学习图标旁只有一个小圆点，没有数量、没有通知。**每天最多 5 条**到期项目，先显示答案再给 **忘记 / 模糊 / 记得** 三档评价。没有统计看板、没有连续打卡。
- 首页右上角有 **「设置」**：可设**新主题的默认模型**和**新主题的默认读取权限**，只影响之后新建的主题。每个主题的右上角也有 **「设置」**，改的是这个主题自己的模型覆盖和读取权限。

## 权限与数据

- 每个主题有独立的读取授权：**仅本项目资料**（默认，只读主题自己的资料）、**指定文件夹**、**整台电脑**（仍会屏蔽密钥、凭据、私钥、`.ssh`/`.aws` 等敏感位置和 DSH 自己的凭据文件）。授权只能由你在「设置」里授予或撤销，模型不会自行扩大权限。写文件只限主题的 `files/`。
- 联网：模型可以调用 DSH 的 `web.search` / `web.fetch` 查资料（用现有 DSH 网络工具）。
- 数据保存在 DSH 数据目录：`<DSH_HOME>/data/vibe-learning/`（主题 `topics/<id>/topic.json`、资料 `files/`；首页默认设置 `settings.json`；删除会移到 `_deleted/` 软删除）。不另起服务。
- **新增的模型请求**：背景准备、每个回答、复述反馈、自测生成与批改都会调用当前 DSH 默认模型；也可在主题的「设置 → 模型」给该主题覆盖 provider / model / reasoningEffort（只影响之后的回答），首页「设置」还能为新主题设默认模型。没有独立于 DSH 的模型调用。
- 关闭或卸载插件后：不再发起模型请求，不再显示「学习」面板；已经创建的主题仍保存在上述目录。

## 没做的事（第一版范围）

不做跨主题搜索；不做课程/视频；不做旧版的 tree/web/flow 图式；不做导出/导入；不给主 agent 增加学习工具；只支持 Windows Desktop 的 DSH（`engines.dsh: ^0.3.0-rc.3`）。

## 开发

```text
src/host/index.js      DSH 插件入口：注册 /learn 命令，挂载远程服务
src/host/service.js    学习服务的业务方法（Remote 调用的实现）
src/host/store.js      <DSH_HOME>/data/vibe-learning 的读写
src/host/prompt.js     回答/准备/自测/批改提示词
src/host/agents.js     隐藏子 agent + vibe_read / vibe_search / vibe_fetch / vibe_write
src/host/permissions.js读取权限边界
src/client/index.jsx   客户端面板（React on DSH Slot）
src/client/dictionary.js  中/英 UI 文案
lib/client.js          由 npm run build 生成的客户端 bundle
```

```powershell
npm install          # 仅装两个 DSH 运行时依赖
npm run build        # esbuild 生成 lib/client.js
npm test             # node --test（纯逻辑单测）
```

安装到当前 DSH 桌面 profile（已在本次交付中安装并启用）：

```powershell
# 在 DSH 的 plugin_manager：action=install_bundle, target=<本目录绝对路径>
```

安装后条目 id 为 `include:vibe-learning`，在 DSH 的插件管理里显示为 `dsh-vibe-learning`。修改客户端源码后需 `npm run build` 并刷新 DSH 页面。
