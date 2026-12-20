# AGENTS.md

DeepSeek Harness（DSH）插件。动手前先读 `docs/development.md`：命令、改动索引、手工回归清单和常见坑都在那里。

## 命令

```bash
pnpm install                    # 写 node_modules/（已 gitignore）
npm install --prefix .tools     # 写 .tools/（已 gitignore）
pnpm run build                  # 重写 lib/client.js
pnpm run check                  # 内存重建并与 lib/client.js 逐字节比较
pnpm test                       # node:test
pnpm run bench -- --answers <dir>  # 答案质量 bench（dev only；要 --answers 或模型）
```

- `lib/client.js` 是 `src/client/index.jsx` 的构建产物，不要手改；改完客户端源码要 `pnpm run build`，再刷新 DSH 页面。
- `scripts/build-client.mjs` 从 `.tools/node_modules/esbuild` 加载 esbuild，`pnpm install` 不装它。`.tools/` 被 gitignore：新克隆先建 `.tools/package.json`（`{"dependencies":{"esbuild":"^0.28.2"}}`），再 `npm install --prefix .tools`；否则会 ENOENT。当前检出已有 `.tools/package.json` 和装好的 esbuild。

## 改动后怎么生效

- 客户端相关（`src/client/**`、`src/shared/**`、`src/host/remote.js`）→ `pnpm run build` → 刷新 DSH 页面。
- `src/host/**`、`prompts/answer-spec.md`、`prompts/topic-spec.md`、`cordis.patch.yml`、`package.json`、`locale/*.json` → 重载或重装插件（见 `docs/development.md` §3.2）。
- 提示词文件由 `src/host/prompt.js` 在模块加载时读一次，改了必须重载 Host；只 build 不会生效。
- 版本徽章走 `img.shields.io/npm/v/<包名>` 动态读取 npm，改 `package.json` 的 `version` 时无需改 README；两个 README 必须保留这条徽章（`test/client-bundle.test.mjs` 会断言）。

## 测试注意

- `test/core.test.mjs` 在动态 import `src/host/store.js` 之前把 `DSH_HOME` 设为 `fs.mkdtempSync` 的临时目录：`VibeStore` 构造时就调用 `dshPath('data', 'vibe-learning')` 定下数据根目录。新测试照做，否则会读写真实的 `<DSH_HOME>/data/vibe-learning/`。
- 测试不调用真实模型或网络：用 stub 替换 `runAgent`（见 `test/core.test.mjs`）。
- `pnpm run bench` 会调真实模型（或读 `--answers` 的存档），不在 `pnpm test` 里。
- 改了 Host 方法、提示词或 UI，按 `docs/development.md` §6 的清单在真实 DSH 里手工回归（自动测试覆盖不了装载和真实模型输出）。

## 硬约束

- 不要动 `<DSH_HOME>/data/vibe-learning/` 里的用户真实数据；实验用临时主题或临时 `DSH_HOME`。
- 权限只能由学习者在设置里修改：不要放宽 `src/host/permissions.js` 的边界。隐藏子 agent 只注册 4 个 `vibe_*` 工具并用 `tools.restrict({ allow: [] })` 屏蔽继承工具，不要给继承的编码工具开口子。
- 只在本地提交 git；推送前先问用户。
- 加功能前先问用户：少就是好，页面上不放操作说明，只留状态。

## 约定与指针

- 回答 / 画图质量问题优先改 `prompts/answer-spec.md`，不要先改代码。
- 新增 UI 文案同时加 `src/client/dictionary.js` 的 `zh` / `en`，两边 key 集合必须一致。
- 改数据字段前读 `docs/architecture.md` §5（数据模型）；客户端组件与远程 API 契约在 `docs/component-api.md`。
- `references/vibe-learning/` 是上游的原始参考实现（自带 `.git`，已 gitignore，不参与构建 / 测试），它的 `references/vibe-learning/AGENTS.md` 讲的是另一个产品，不适用于本插件源码。`references/open-intelligent-ui/` 是 ChatGPT Intelligent UI 的开源复刻，也只作参考。

## 文档同步

每次改动后必须同步修改受影响的文档，保证文档与代码一致——文档没跟上不算改完。按改动类型找文档：功能 / 概念 / 权限 / 范围 → `docs/project-overview.md`；架构 / 数据模型 / 数据流 / 权限边界 → `docs/architecture.md`；组件 / 远程 API / 数据契约 / 样式与 i18n → `docs/component-api.md`；命令 / 测试 / 回归清单 / 常见坑 → `docs/development.md`；使用与安装说明 → `README.md`、`README.en.md`。提交前确认这次改动的文档和代码在同一个提交里。
