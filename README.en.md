# Dsh-Vibe-Learning

**Start learning in [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) with a question you actually have.**

English | [中文](README.md)

**dsh-vibe-learning** is a native learning plugin for DeepSeek Harness (DSH): it adds a **Learning** panel to the sidebar and turns "ask → illustrated explanation → ask about a passage and take notes → retell → self-test → spaced review" into one continuous flow. Everything stays inside DSH.

## Credits

This project is a port of [Tasihi89/vibe-learning](https://github.com/Tasihi89/vibe-learning) (MIT License), adapted for DeepSeek Harness. The original copyright belongs to Tasihi89; see [LICENSE](LICENSE).

[![npm version](https://img.shields.io/npm/v/@ozongo/dsh-vibe-learning.svg)](https://www.npmjs.com/package/@ozongo/dsh-vibe-learning)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

`DSH ^0.3.0-rc.1` · `中文 / English` · `no separate service required`

![Vibe Learning home](docs/screenshots/home.png)

## What you get

- **One sentence opens a topic.** Type a question into 「想学什么？」 ("What do you want to learn?"), or run `/learn <question>` in any conversation. That sentence becomes the first question: it is shown and answered immediately, while the topic's title, scope, summary and sources are prepared in the background.
- **Explanations with drawings.** Answers can include interactive figure blocks in addition to text: `draw` (a single figure), `steps` (revealed step by step, with ‹ › or the dots), `compare`, `instance`, and `formula`.
- **Ask about this / notes / marks.** Selecting text brings up a toolbar. **Ask about this** opens a note card beside the passage it quotes, where you can keep asking; the card shows the Q&A and expands to a full page on click. **Mark** leaves a highlight like a highlighter pen.
- **Map.** One block per page, connected left to right by hierarchy: question rows, marks and the notes that grew out of them. Click any item to jump back to its place.
- **Retell.** Explain the answer in your own words; the model draws the model you described and points out what you missed or got wrong. A figure you are happy with can be saved with ★ to the home page's **mental models**.
- **Self-test.** Each answer produces 2–4 multiple-choice or short-answer questions with per-question feedback and explanation. Wrong answers enter review automatically; correct ones do not.
- **Light spaced review.** When items are due, the home page shows 「今天回来看看」 ("Come back today") → **Start review**, with up to 5 due items per round (continue with another batch when done). The answer is shown first, then you rate it 忘记 / 模糊 / 记得 (Forgot / Vague / Remembered); FSRS-6 schedules the next review. Items you do not want to review now can be paused and later resumed from the paused list. No dashboards, no streak counters.
- **Settings.** The home page's **Settings** sets default model and default read permission for new topics; each topic also has **Settings** to override that topic's model (provider / model / reasoningEffort) and read permission.

## Screenshots

| Home | Illustrated answer (step-by-step figure) |
| --- | --- |
| ![Home](docs/screenshots/home.png) | ![Illustrated answer](docs/screenshots/answer-steps.png) |
| **Map** | **Note card** |
| ![Map](docs/screenshots/map.png) | ![Note card](docs/screenshots/note-card.png) |
| **Retell** | **Review** |
| ![Retell](docs/screenshots/retell.png) | ![Review](docs/screenshots/review.png) |
| **Review reminder (home)** | **Topic settings** |
| ![Come back today](docs/screenshots/home-review-due.png) | ![Topic settings](docs/screenshots/settings.png) |

## Install

### dsh-market Plugin Market (recommended)

If the dsh-market plugin is installed, search for **dsh-vibe-learning** in Plugin Market and install it. Once enabled, a **Learning** entry appears in the sidebar.

### DSH Web/Desktop

Open DSH Desktop's **Plugins** page, click Add plugin, search for **@ozongo/dsh-vibe-learning** and install it.

### Via npm / dsh CLI

Install the plugin:

```bash
dsh plugin --profile web add @ozongo/dsh-vibe-learning
```

Update the plugin:

```bash
dsh plugin --profile web update @ozongo/dsh-vibe-learning
```

Replace `web` with the target profile name.

**The `desktop` profile of DSH Desktop is managed by the Electron app itself**: install from the desktop plugin page (or dsh-market); the npm-installed `dsh` command refuses to manage the `desktop` profile.

### Requirements

- DeepSeek Harness `^0.3.0-rc.1` (`engines.dsh`)
- So far verified only on **Windows Desktop** builds of DSH
- A working model already configured in DSH (by default it follows DSH's current default model)

## Quick start (30 seconds)

1. Click **Learning** in the sidebar → type one sentence into **「想学什么？」** and press Enter.
2. Your question appears immediately and starts being answered → text and step-by-step figures appear (use ‹ › or the dots to move between steps).
3. To dig deeper: select a passage → **Ask about this** or **Mark**. Keep asking in the note card on the right; click the card to expand it to a full page.
4. When done, click **Retell** to explain it in your own words, or **Self-test** to answer a few questions. Wrong answers go to review automatically.
5. Later, open the home page and click **「今天回来看看」** when items are due; each item has only three buttons: Forgot / Vague / Remembered. Items you do not want to review now can be paused.
6. Click **Map** at the top for the big picture, or **Settings** to change the model or read permission.

The top bar (**← Learning · topic name · Map Materials Settings**) stays fixed while scrolling. A step-by-step figure remembers which step you reached: leaving and re-entering the same page does not reset it within one page session.

## Permissions, data and privacy

### Read permissions (set per topic)

- **This topic's files only** (default): reads only that topic's own `files/`.
- **Specific folders**: folder paths you add manually.
- **Entire computer**: can read the whole disk, but still blocks secrets, credentials, private keys, `.ssh` / `.aws` and other sensitive locations, as well as DSH's own credential files.

Read permissions can only be granted or revoked by you in **Settings**; the model cannot expand them on its own. Files may only be written to the current topic's `files/` directory. The plugin runs no shell commands and executes no code.

### Network access

The model may call DSH's existing `web.search` / `web.fetch` tools when needed (using the search / fetch provider you configured in DSH).

### Writes and storage

Data lives in `<DSH_HOME>/data/vibe-learning/` (`DSH_HOME` is DSH's data directory, usually `~/.dsh`):

| Path | Contents |
| --- | --- |
| `topics/<id>/topic.json` | One topic: title, scope, background, sources, Q&A, self-tests, review records |
| `topics/<id>/files/` | The topic's materials (the only place the model may write) |
| `settings.json` | Default model and default read permission for new topics, saved from home-page Settings |
| `_deleted/<time>-<id>/` | Soft-deleted copies (can be recovered or removed from disk) |

**Hidden sub-agent session logs**: every answer, preparation, self-test and grading run creates a temporary hidden sub-agent. Since v0.2.2 it uses in-memory session data and writes no `.zstd` log under `<DSH_HOME>/sessions/`; only older versions (v0.2.0 / v0.2.1) or the fallback path on hosts without in-memory sessions leave logs behind. Legacy logs live at `<DSH_HOME>/sessions/<encoded cwd>/<sessionId>/session.v4.jsonl.zstd`. The plugin never deletes them automatically, and uninstalling does not remove them. To clean them up, **fully quit DSH first**, then run `pnpm run clean:legacy-sessions` from the repository (dry-run by default — it only previews); add `--apply` to actually delete. `--dsh-home <dir>` overrides the data directory and `--help` shows usage.

### Model requests and external connections

- Background preparation, every answer, retell feedback, self-test generation and grading call **DSH's current default model** (or the model specified for the topic in Settings). This produces requests billed according to your DSH model setup.
- After disabling or uninstalling the plugin: no further model requests are made and the Learning panel is no longer shown; topics you already created remain in the directory above.

## Development

```text
src/host/index.js          DSH plugin entry: registers /learn and mounts the remote service
src/host/service.js        business methods of the learning service (remote call implementation)
src/host/store.js          reads/writes <DSH_HOME>/data/vibe-learning
src/host/prompt.js         prompts for answers, preparation, self-tests and grading
src/host/agents.js         hidden sub-agents + vibe_read / vibe_search / vibe_fetch / vibe_write
src/host/permissions.js    read-permission boundaries
src/host/session-logs.js   read-only scan and safe cleanup of legacy hidden-session logs
src/client/index.jsx       client panel (React on DSH Slot)
src/client/dictionary.js   Chinese / English UI strings
src/shared/view-schema.js  the view-kind schema (VIEW_SCHEMA / viewIssue)
src/shared/parse.js        answer JSON-lines parsing, answerText and inspectAnswer
src/shared/fsrs.js         FSRS-6 review-scheduling kernel (pure functions)
lib/client.js              client bundle generated by pnpm run build
scripts/build-client.mjs   esbuild bundling script
scripts/bench-answers.mjs  answer-quality bench (dev only)
scripts/clean-legacy-sessions.mjs  legacy hidden-session log cleanup (dry-run by default)
bench/prompts.json         the bench's fixed prompts
test/core.test.mjs         node:test unit tests for pure logic
test/fsrs.test.mjs         FSRS-6 golden snapshots against ts-fsrs 5.4.0 and legacy migration
test/lifecycle.test.mjs    cancellation / terminal states, watchJob / watchChanges, FSRS, permissions
```

```bash
pnpm install       # installs dev/test copies of the DSH packages (DSH supplies them at runtime)
pnpm run build     # esbuild -> lib/client.js
pnpm test          # node --test (49 unit tests)
pnpm run check     # verify lib/client.js is up to date
pnpm run bench -- --answers <dir>   # answer-quality bench (offline recheck; or --model --base-url to call a model)
pnpm run clean:legacy-sessions      # preview legacy hidden-session logs (add --apply to delete; quit DSH first)
```

For local development, hand this directory to DSH's plugin manager to install (`install_bundle` in `plugin_manager`, with the absolute path of this directory as the target), or select a local directory in the DSH Desktop plugin page. After changing the client source, run `pnpm run build` and refresh the DSH page.
