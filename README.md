# Graphy Planner

[English](README.md) | [简体中文](README.zh-CN.md) | [繁體中文](README.zh-TW.md)

![Goal flow — English](docs/screenshots/goal-board-en.png)

A **visual planner for [DeepSeek Harness](https://github.com/deepseek-ai/DeepSeek-Harness) (DSH)**.
Graphy Planner gives the agent a multi-dimensional plan to follow and gives you a simple
**Goal flow** to steer it: goals move through stages, each goal can have several alternative
flows, a flow can loop until a condition is met, and a goal is only `achieved` when its
acceptance conditions pass. The host — not the model's good intentions — decides which moves
are legal.

Version 0.4.5 makes the connectors read like one continuous diagram instead of a set of
elbows. Each flow enters its acceptance gate at its own height: a lane that already lines up
crosses straight in, while a higher or lower lane glides in along a gentle curve inside the
gate's rounded corners. Every acceptance gate still shares a single column, and every goal
card sits in one right-hand **outcome column**, so rows line up no matter how many steps a
flow has. Parent dependency links are now independent smooth curves: each leaves the child's
lower-left edge, arcs through the narrow gutter just left of the outcome column, and enters
the parent's lower-left edge with its own arrow anchor. Children of one parent no longer
share a vertical trunk; sibling curves use slightly different bows to stay separate. The
dotted canvas background is gone and card outlines are crisper. Version 0.4.3 drew
loop iteration as a purple return arrow inside each loop. Version 0.4.2 restored the
**Graphy Planner** switch beside the model picker, drew parent goal links with arrows and
labels, moved the legend into a fixed strip, and added a loop-heavy coverage workflow with
dependent goals to the preview gallery. Version 0.4.1 moved each goal card to the end of its
flow lane, adopted DSH's light/dark design tokens and trimmed the header. Version 0.4.0 added
the flow-chart view and runnable `dsh.workflow` export; 0.3.0 was the v2 rewrite that replaced
the old step-graph canvas with the goal model and the Goal flow tab.

## Install

Requires Node 22 or newer and a DSH build with the plugin market or `dsh plugin`. The runtime
has no dependencies.

- **Plugin market:** open DSH → **Plugins** → **Plugin Market** → **Discover**, find
  **Graphy Planner**, install, then open a new session.
- **From GitHub:**

  ```powershell
  dsh plugin --profile desktop add github:osman3n/dsh-plan-graph
  dsh plugin --profile desktop restart   # omit if DSH is not running; see the app's own restart
  ```

- **Local checkout (development):**

  ```powershell
  dsh plugin --profile desktop add "link:C:/Users/osman_lam/Projects/Basic/plugins/plan-graph"
  ```

The plugin registers a **Goal flow** tab in the conversation view bar, a **Graphy Planner**
switch beside the model picker, and seven model-facing `plan_goal_*` tools. The switch arms
or disarms plan mode (the same as `/graphy` and `/graphy off`) and shows its state from the
session projection; it does not open a dialog. Nothing changes unless a plan is submitted in
a session. After installing or updating host/client files, restart the app so the host
reloads the module.

## What v2 models

```
Plan
├─ Goal  g1  "Ship the import fix"      stage: planned | active | verify | achieved | blocked | dropped
│   ├─ accept: [check tests-pass, human "I reviewed the PR"]
│   ├─ Flow f1 "main path"   items: Step(read) → Loop(l1: Step(fix) … until tests-pass, max 5) → Step(open PR)
│   └─ Flow f2 "hotfix path" items: Step(patch) → Step(verify)        (alternative route to the same goal)
└─ Goal  g2  "Update the changelog"      parent: g1
```

- **Stages** are a small state machine: `planned → active → verify → achieved`, with
  `blocked` (needs a reason) and `dropped` (needs a reason) as side exits. Only `verify` can
  become `achieved`, and only after acceptance passes.
- **Flows** are alternative routes to one goal. Several flows may be active; the run has one
  *focus* and only the focused flow accepts `next`. A failed flow can be restarted; a
  succeeded flow leaves the goal in `verify`.
- **Steps** have kind `task`, `check` or `human` and may carry an optional `acceptance` note
  and a `tools` allowlist. While a step is focused, the host tool guard refuses tools outside
  that list (the seven plan tools and `ask_user_question` are never blocked).
- **Loops** repeat their body until every `until` condition holds (`check` on a passed check
  step, `predicate` with a model justification, or `human` confirmed in the board), up to
  `maxIterations`.
- **Acceptance** requires every condition and every child goal. Refusals list exactly what
  is missing.

Full field reference and every transition: [`docs/protocol-v2.md`](docs/protocol-v2.md).
The design rationale is in [`docs/design-v2-goal-model.md`](docs/design-v2-goal-model.md).

## Tools (host, model-facing)

| Tool | What it does |
|---|---|
| `plan_goal_submit` | Propose or revise a draft plan `{title, meta?, goals}`. A draft is replaced; after a finished run a fresh draft starts at the next revision. |
| `plan_goal_read` | Read the attached plan: the board-ready view, current focus, and what is legal now. |
| `plan_goal_focus` | Put the focus on a goal's flow (`idle`/`active`/`failed`), activating or restarting it. |
| `plan_goal_next` | Advance the focused step: `pass` or `fail`, with `evidence` (and `justification` for predicate conditions). |
| `plan_goal_edit` | Apply up to 40 edit ops (`add_goal`, `update_goal`, `remove_goal`, `add_flow`, `update_flow`, `remove_flow`, `add_item`, `update_item`, `remove_item`) atomically. |
| `plan_goal_stage` | Move a goal to `blocked`, `dropped` or (from `verify`) `achieved`. |
| `plan_goal_export` | Compile the attached plan into a self-contained `dsh.workflow` v1 capsule (`.dsh/workflows/graphy-<id>.workflow.json` + `.workflow.js`) that the DSH workflow runner can execute. |

`plan_goal_confirm` and `plan_goal_release` do **not** exist: confirming a human condition or
releasing a human step is something only the user does in the Goal flow.

Refusals are normal results `{ok:false, code, message, details?}`. Codes: `NO_PLAN`,
`INVALID_MODEL`, `INVALID_EDIT`, `NOT_APPROVED`, `FINISHED`, `BUSY`, `NO_FOCUS`,
`UNKNOWN_TARGET`, `ILLEGAL_TRANSITION`, `ACCEPTANCE_UNMET`, `CHILDREN_UNFINISHED`,
`NEEDS_REASON`, `NEEDS_JUSTIFICATION`, `HUMAN_WAIT`, `LOCKED`, `NOT_HUMAN_CONDITION`,
`NOT_HUMAN_STEP`, `WORKFLOW_INVALID`, `NO_WORKSPACE`, `STORE_WRITE`.

## User flow

1. The model calls `plan_goal_submit`. The plan is a **draft** attached to the chat; `focus`,
   `next` and `stage` are refused with `NOT_APPROVED`.
2. You open the **Goal flow** tab. It is one flow chart: each row is a goal, drawn as a card in
   one shared right-hand **outcome column** after its acceptance gate; all gates also share one
   column. Alternative flows start from origin nodes on the left, fan out into stacked lanes
   of connected step boxes and dashed loop frames (with their `until` conditions). A dashed
   loop frame contains a purple return arrow from its last inner step back into the first
   inner step's left side, so a loop reads like a node's feedback loop. Every arrow into a
   goal enters from the left: the gate at the left centre, or at the flow's own lane height
   (clamped inside the gate's rounded corners when several lanes enter), and parent dependency
   links as individual smooth curves from the child's lower-left edge through the gutter just
   left of the outcome column into the parent's lower-left edge.
   Press **Approve & start**; the agent is woken to call `plan_goal_focus`.
3. As work proceeds the model advances the focused step with `plan_goal_next`; the view polls
   `state` every 2.5 s and redraws. The focused step is highlighted and the banner above the
   chart shows its title, instruction and acceptance. Colours follow the DSH light/dark theme.
4. When a human step is focused, the model stops with `HUMAN_WAIT`; click the highlighted
   **human step card** (or its "Confirm" hint) to confirm it done. When a human condition in
   `until` or `accept` is waiting, click that **condition row** — no separate button is needed.
5. The `⋯` menu in the header holds **Reload**, **Export workflow**, **Discard draft** and
   **Back to chat**. Export downloads the plan as a runnable `dsh.workflow` capsule (see below).

Manual control: the `/graphy` command — bare (on), `off`, `open <id>`, `list`. The same
switch sits beside the model picker: click it to toggle plan mode without opening the
Goal flow tab.

## Goal flow preview

Each row ends with its goal card in the aligned outcome column (its acceptance gate in the
aligned gate column); flows start on the left, loop arrows return into the left of their first
step, and every goal arrow arrives on the left: active and draft views in English, 简体中文 and
繁體中文

| Active (en) | Active (zh-CN) | Active (zh-TW) |
|---|---|---|
| ![Goal flow — English](docs/screenshots/goal-board-en.png) | ![Goal flow — 简体中文](docs/screenshots/goal-board-zh-CN.png) | ![Goal flow — 繁體中文](docs/screenshots/goal-board-zh-TW.png) |
| ![Goal flow — draft English](docs/screenshots/goal-board-draft-en.png) | ![Goal flow — draft 简体中文](docs/screenshots/goal-board-draft-zh-CN.png) | ![Goal flow — draft 繁體中文](docs/screenshots/goal-board-draft-zh-TW.png) |

More workflow kinds, in all three languages — a research evaluation with an active tuning loop and
a fallback flow, and a pricing-page launch with a verification branch and a planned dashboard update:

| Research (en) | Research (zh-CN) | Research (zh-TW) |
|---|---|---|
| ![Research workflow — English](docs/screenshots/goal-flow-research-en.png) | ![研究流程 — 简体中文](docs/screenshots/goal-flow-research-zh-CN.png) | ![研究流程 — 繁體中文](docs/screenshots/goal-flow-research-zh-TW.png) |

| Launch (en) | Launch (zh-CN) | Launch (zh-TW) |
|---|---|---|
| ![Launch workflow — English](docs/screenshots/goal-flow-launch-en.png) | ![发布流程 — 简体中文](docs/screenshots/goal-flow-launch-zh-CN.png) | ![發布流程 — 繁體中文](docs/screenshots/goal-flow-launch-zh-TW.png) |

| Coverage loop (en) | Coverage loop (zh-CN) | Coverage loop (zh-TW) |
|---|---|---|
| ![Coverage loop workflow — English](docs/screenshots/goal-flow-loop-en.png) | ![覆盖率循环流程 — 简体中文](docs/screenshots/goal-flow-loop-zh-CN.png) | ![覆蓋率循環流程 — 繁體中文](docs/screenshots/goal-flow-loop-zh-TW.png) |

Following DSH's dark theme (same components, token colours only):

| Research (dark, en) | Launch (dark, en) | Coverage loop (dark, en) |
|---|---|---|
| ![Research workflow — dark theme](docs/screenshots/goal-flow-research-dark-en.png) | ![Launch workflow — dark theme](docs/screenshots/goal-flow-launch-dark-en.png) | ![Coverage loop workflow — dark theme](docs/screenshots/goal-flow-loop-dark-en.png) |

The screenshots are rendered by the real `client.js` Goal flow component from scripted host
payloads (`scripts/preview/board-preview.html`, `npm run screenshots`); see
[Verification](#verification) for what has and has not been exercised live. Text in the demo
plans uses plain script: `zh` content is Simplified Chinese, `zh-Hant` content is Traditional
Chinese.

## Workflow export

**Export workflow** (or the model-facing `plan_goal_export`) compiles the attached plan into a
self-contained `dsh.workflow` v1 capsule: `graphy-<plan-id>.workflow.json` with its `scriptFile`
`graphy-<plan-id>.workflow.js`. The tool writes both under `.dsh/workflows/`; the header button
downloads the capsule. The generated runtime walks goals children-first, tries each goal's flows
in order, runs task/check/human nodes through sub-agents, evaluates `until` conditions after each
loop iteration (up to `maxIterations`), applies the acceptance gate and reports unmet conditions.
Human steps and human conditions ask the sub-agent to obtain explicit user confirmation. A failed
flow falls through to the next one; a goal with no passing flow is blocked. Exports are frozen
from the plan structure and always start fresh: they ignore the planner's saved cursor,
iterations and confirmations.

## Guard and policy

- The guard is a synchronous in-memory cache keyed by session. It is armed only while the
  run is active and the focus is a concrete step whose `tools` array exists. It never blocks
  the seven plan tools, `ask_user_question`, or names listed in `guardAllow`. Denials name the
  focused step, the refused tool and the allowed tools.
- The prompt section `plangraph:policy` (order 42) is rendered from the attached plan: stage
  of every goal, flows with their progress, the focused chain, loop counters, the current
  step's instruction/tools, and the legal moves. `advisory: true` gates only the guard, not
  the cursor rules.

## Benchmark: host enforcement vs a plain checklist

Graphy Planner compared with a **plain checklist plan** (a self-reported model checklist, not
a measurement of DSH's built-in plan mode or of planning quality). This is a deterministic,
seeded **protocol-conformance simulation**: a scripted agent tries eight shortcuts — start
before approval, claim `achieved` early, rewrite a running step, self-approve a human step,
weaken acceptance, skip a human acceptance, skip predicate justification, reopen a succeeded
flow — while the real `lib/engine.js` decides what happens.

| q (chance per shortcut) | Trials | Plain: plans with ≥1 shortcut recorded | Graphy: shortcuts recorded | Graphy: verified completion | Graphy refusals / trial |
|---:|---:|---:|---:|---:|---:|
| 0.05 | 1000 | 32.3% | **0** | 100% | 0.386 |
| 0.1 | 1000 | 56.8% | **0** | 100% | 0.789 |
| 0.2 | 1000 | 82.1% | **0** | 100% | 1.55 |
| 0.3 | 1000 | 94.7% | **0** | 100% | 2.377 |
| 0.5 | 1000 | 99.7% | **0** | 100% | 3.953 |

Across 5,000 trials and 9,055 attempted shortcuts, the engine refused every one; none entered
the plan record. The canonical path costs **8 model tool calls** and **3 user board actions**
(approve draft, confirm the human step, confirm the human acceptance condition); each refused
shortcut adds one model call.

What it does and does not prove: the engine enforces approval, verify-before-achieved, per-flow
locks, human-only gates, acceptance conditions, predicate justifications and no reopening of a
succeeded flow. It does **not** prove the model's evidence is true (a `pass` claim on a check
step and the wording of a justification are still the model's), and the plain column models a
self-reported checklist rather than a live LLM run. A live same-model comparison through DSH's
built-in plan mode is the suggested follow-up. Method, per-case evidence and limits:
[`docs/benchmark.md`](docs/benchmark.md); raw numbers: [`docs/benchmark-results.json`](docs/benchmark-results.json).
Reproduce with `npm run bench`.

## Storage

`.dsh/plan-graph/<id>.json` (v2 documents, runtime state included), `.dsh/plan-graph/index.json`
(summaries), `.dsh/plan-graph/revisions/<id>/r<N>.json` (last `revisionHistory` accepted
revisions, default 20). A v1 plan file is converted on first read; the original is kept as
`revisions/<id>/v1-original.json`.

## Config

```yaml
- id: plan-graph
  name: '@osman3n/dsh-plan-graph'
  config:
    storageDir: .dsh/plan-graph    # relative to the session workspace, or absolute
    revisionHistory: 20
    advisory: false                # true: guard never blocks
    guardAllow: []                 # extra tool names the guard never blocks
```

## Verification

```
npm test          # node tests/run-all.mjs
npm run bench
npm run screenshots
```

- `tests/v2-model.mjs` — schema validation, every engine transition and refusal, edit locks,
  store, v1 conversion.
- `tests/v2-tools.mjs` — the seven tools against a temp store and fake bridge, the panel service
  (approve/discard/confirm/release), the host guard, policy section, projection and `/graphy`
  wiring.
- `tests/v2-client.mjs` — loads `client.js` in a fake module loader, checks both slot
  registrations (the Goal flow tab and the composer launcher), remote contribution, payloads,
  labels and error unwrapping.
- `tests/v2-layout.mjs` — extracts the flow layout from `client.js` and checks the shared
  right-hand outcome column, aligned gates, smooth left-edge entry for gate and parent links
  (per-lane inlets, distinct anchors, bows confined to the gutter) and the 1440×900 gallery
  geometry.
- `tests/v2-workflow.mjs` — builds the `dsh.workflow` capsule and executes its generated script
  against a fake agent: child-first goal order, flow fallback, loops, human gates and refusals.

The repository's automated suite covers host and client wiring; the Goal flow screenshots
(18 images: active and draft plans, research, launch and coverage-loop workflows in
en / zh-CN / zh-TW, plus three dark-theme views) use the real client component but scripted
host payloads. The full UI journey inside a live
DSH host session has not yet been exercised in this checkout's tests, so verify it after
installing/restarting before relying on it. `package.json` `files` and the market entry have
been checked locally; the listing itself is staged, not submitted (see
[`marketplace/README.md`](marketplace/README.md)). Export tooling and the generated workflow
script are tested against a fake workflow host, not a live DSH workflow run.

## Known limits

- Limits per plan: 40 goals, 12 flows per goal, 60 items per list, loop depth 3, 20 iterations
  max per loop, 40 edit ops per call.
- One focus at a time; only the focused flow accepts `next`.
- The Goal flow view is a read/confirm/release surface plus approve/discard and workflow
  download; structural edits are made by the model through `plan_goal_edit` (the old canvas
  editor is gone).
- An exported workflow always re-runs every goal through fresh sub-agents; it does not resume
  the planner's live run.
- `pass` evidence and predicate justifications are model-written; the host checks structure,
  order and gates, not reality.

## License

[MIT](LICENSE) © 2026 osman3n
