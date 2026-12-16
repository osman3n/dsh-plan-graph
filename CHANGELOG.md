# Changelog

## 0.4.7 — 2026-12-16 — flowchart-style dependency connectors

### UI

- Dependency arrows are now **solid, flowchart-style connectors**. Each arrow leaves the
  prerequisite goal's **right-edge centre** in that goal's stage colour, runs horizontally to
  its own vertical lane in the gutter just left of the parent's card, bends through rounded
  right-angle elbows (up or down), and enters the parent goal's left edge horizontally with an
  arrowhead. A prerequisite level with its parent connects straight across.
- Sibling prerequisites use **nested lanes** that never cross: sources above the parent
  (`moving up`) take lanes farthest from the parent first, while sources below the parent
  (`moving down`) take lanes nearest to it first. Both upward and downward parent cases are
  covered.
- The parent-goal legend key is now a solid muted stroke, and rendered dependency arrows are
  solid rather than dashed.
- `tests/v2-layout.mjs` now checks the rounded orthogonal path (`Q` elbows, no cubic `C`),
  the horizontal exit, the horizontal approach into the arrowhead, the vertical lane, nested
  lanes in both directions, level straight links, right-edge-centre sources, and the absence
  of `strokeDasharray` on dependency arrows.
- Regenerates all 18 gallery screenshots (en / zh-CN / zh-TW, light / dark); the
  coverage-loop view now shows the orange, grey and green prerequisites entering the active
  blue goal through three nested solid lanes.

## 0.4.6 — 2026-12-16 — dependency goal columns, stage-coloured arrows

### UI

- Goal cards now form **dependency columns** instead of a single right-hand outcome
  column. A goal's column is the longest chain of goals that feed it: goals with no
  prerequisites sit on the left, every parent sits one column to the right of its
  prerequisites, and goals without dependents remain in the leftmost column. Each column
  keeps its own acceptance gate immediately before its goal card, with the flows still
  entering from the left.
- Dependency arrows now leave the prerequisite goal's **right** edge instead of its
  lower-left edge. They are drawn in the prerequisite's stage colour — grey `planned`,
  blue `active`, amber `verify`, green `achieved`, red `blocked`, dim `dropped` — and enter
  the parent's left edge through a dedicated lane in the gutter between the parent's gate
  and card. Every prerequisite keeps its own lane and arrow anchor; sibling arrows spread
  across different lanes instead of sharing a vertical trunk.
- The coverage-loop demo gains an achieved `guard-parser` goal ("Lock parser regressions
  into CI") alongside the planned `coverage-docs` goal and the verifying `nightly-watch`
  goal, so three differently coloured dependency arrows now feed the active blue
  `raise-coverage` goal. Regenerates all 18 gallery screenshots (en / zh-CN / zh-TW,
  light / dark).
- `tests/v2-layout.mjs` now checks the dependency-column stairs, per-column gate and goal
  pairing, right-edge dependency sources, left-edge destinations, gutter-confined lanes,
  distinct sibling anchors and prerequisite stage colours.

## 0.4.5 — 2026-12-16 — smooth left-edge connectors, natural dependency curves

### UI

- Acceptance-gate connectors are now natural curves. Each flow enters its gate at its own
  lane height (clamped inside the gate's rounded corners); a lane that already lines up runs
  straight across, while a higher or lower lane glides in with a cubic curve whose control
  points never cross backwards.
- Parent dependency links are individual smooth curves instead of a shared vertical bus and
  trunk. Each leaves the child's lower-left edge, bows through the gate-to-goal gutter, and
  enters the parent's lower-left edge at its own anchor. Sibling curves use slightly
  different bows and distinct arrow anchors; non-sibling links keep the narrower base bow.
- Tightens the left padding to widen the connector gutter by 8 px while keeping the gallery
  at 1440×900. Regenerates all 18 gallery screenshots (en / zh-CN / zh-TW, light / dark).
- `tests/v2-layout.mjs` now covers smooth dependency cubics, distinct sibling anchors,
  in-gutter bows, per-lane gate inlets and non-overshooting gate control points.

## 0.4.4 — 2026-12-16 — aligned outcome column, short dependency buses

### UI

- Every acceptance gate now shares one column, and every goal card sits in one shared
  right-hand **outcome column**. Rows line up regardless of how many steps a flow has, and
  each flow's final connector runs straight to its aligned gate.
- Parent dependency links no longer detour around a far-right rail or run along the canvas
  bottom. Each leaves the child's left edge, drops into a short vertical bus in the gutter
  just before the outcome column, shares one trunk per parent, and enters the parent goal at
  its lower-left edge. Acceptance-gate arrows still enter at the left centre; every arrow
  into a goal therefore arrives from the left-hand side.
- Removes the dotted canvas background, uses the stronger border token for cards, and keeps
  the dependency styling to a light dashed line with a small arrowhead.
- Regenerates all 18 gallery screenshots (en / zh-CN / zh-TW, light / dark).

## 0.4.3 — 2026-12-16 — node-style loop return arrows, left-entry goal links

### UI

- Loop frames now draw a solid purple **return arrow** from the last inner step's bottom
  centre, down around the `until` conditions, and back into the left side of the first inner
  step. The return lane gets dedicated space so it never crosses the conditions, and the
  legend uses `↻` for loops.
- Parent dependency links now leave the child goal's right edge, run through the right-hand
  rail, turn along the gap below the parent goal's row, and enter the parent goal at its
  **lower-left** edge. Acceptance-gate arrows still enter at the left centre; every arrow
  into a goal therefore arrives from the left-hand side.
- Regenerates all 18 gallery screenshots (en / zh-CN / zh-TW, light / dark).

## 0.4.2 — 2026-12-16 — planner switch, parent goal arrows, loop gallery

### UI

- Brings back the **Graphy Planner** switch beside the model picker (slot
  `conversation.input.right`, id `plan-graph.launch`, order 40). It reads the `plangraph`
  session projection, shows the armed state on the pill, and flips by executing `/graphy`
  or `/graphy off` through the remote command service — the same path a typed command
  takes. A single in-flight guard prevents double dispatch.
- Flowchart polish: goal cards remain at the end of each row; each child goal now shows a
  `↳ parent title` line, and dashed dependency edges use a clearer arrowhead and colour.
  The legend is a fixed strip above the (still scrollable) canvas, and the header shows goal
  and flow counts.
- Tightens layout constants (goal/gate widths, gaps, padding) so a three-goal coverage
  workflow still fits a 1440×900 preview without clipping the goal card.
- Adds the `loop` preview workflow (raise test coverage through a loop, a nightly-watch
  child in verify, and a policy-docs child still planned) in en / zh-CN / zh-TW plus dark
  mode, bringing the gallery to 18 screenshots. The preview harness now selects the
  `conversation.view` registration explicitly since two slots are registered.

### Documentation

- README files (en / zh-CN / zh-TW), screenshots manifest (18 images) and marketplace
  staging notes updated.

## 0.4.1 — 2026-12-16 — goal at the end, DSH themes, more workflows

### UI

- Goal cards now sit at the **end** of each flow chart row, after the acceptance gate and the
  incoming arrows; a flow starts at an origin node on the left, runs through connected step
  and loop nodes, then merges at its goal's acceptance gate before pointing at the goal card.
  Child goals are linked to their parent by a rail on the right.
- The header is reduced to the primary action plus a `⋯` overflow menu (Reload, Export
  workflow, Discard draft, Back to chat). Human conditions and focused human steps are
  confirmed by clicking the row or card itself; no separate Confirm buttons sit in the canvas.
- All canvas, card, chart and panel colours come from DSH design tokens
  (`--dsw-alias-bg-*`, `--dsw-alias-label-*`, `--dsw-alias-border-*`, `--dsw-alias-brand-*`,
  `--dsw-alias-state-*`), so the view follows DSH's light/dark setting automatically.
- The preview harness gains light/dark token sets and `research` (vector-store evaluation,
  active loop, fallback) and `launch` (pricing page, price verification, announcement tone,
  planned dashboard update) sample workflows; screenshots follow the goal wording
  and cover English, 简体中文, 繁體中文 plus dark mode.

### Documentation

- README files (en / zh-CN / zh-TW), screenshots manifest (14 images), marketplace staging
  entry and package description updated to Goal flow wording.

## 0.4.0 — 2026-12-15 — flow chart view & workflow export

### UI

- The **Goal flow** view replaces the stage-column Goal board: one flow chart where each goal
  is a row, its alternative flows fan out into stacked lanes, steps and loops are connected
  nodes, and lanes converge on the acceptance gate and the stage badge. Focus highlight,
  current-step banner and human confirm buttons remain; layout fits a 1440×900 viewport
  without horizontal scrolling.
- Locale strings updated for en / zh (Simplified) / zh-Hant (Traditional), including the new
  tab title "Goal flow" / "目标流程" / "目標流程". This is still a dark-only theme.

### Workflow export

- New `lib/workflow-export.js`: builds a self-contained `dsh.workflow` v1 capsule
  (`graphy-<plan-id>.workflow.json` + `.workflow.js`) from a v2 plan; goals run children-first,
  each goal tries its flows in order, loops re-check `until` conditions up to `maxIterations`,
  acceptance gates report unmet conditions, and a goal whose flows all fail is blocked. Human
  gates require explicit user confirmation in the prompt. Exported runs always start fresh and
  ignore saved planner progress.
- New host tool `plan_goal_export` writes the capsule under `.dsh/workflows/`; the panel
  `load` result carries the capsule; the Goal flow header gains an **Export workflow** download
  button. Now seven model-facing tools.
- `tests/v2-workflow.mjs` covers capsule shape, name safety, goal ordering, flow fallback,
  loops, human gates, error handling and disk writing; `tests/v2-tools.mjs` covers the export
  tool and panel load.
- Preview harness renders real SVG edges in a fake host; market screenshots regenerated.

## 0.3.0 — 2026-12-15 — goal-model v2 rewrite

A clean rewrite of the plugin around a goal model; the v1 step-graph canvas and its tests,
demo harness and docs were removed.

### Model

- Plans are now **goals** with a stage (`planned`, `active`, `verify`, `achieved`, `blocked`,
  `dropped`), optional parent, intent and **acceptance conditions**.
- A goal is reached through one or more **flows**; each flow is a list of **steps**
  (`task` / `check` / `human`) and **loops** (`until` conditions + `maxIterations`, nested).
- Conditions are `check`, `predicate` or `human`; human confirmations are recorded by the
  user in the board; model justifications are recorded per satisfied predicate.
- Runtime state lives on the document (`run`, per-flow cursor/iterations/results/releases),
  so reloads resume exactly where the run was.

### Engine and tools

- New pure host engine (`lib/engine.js`): focus, next, stage, edit, confirm, release,
  approve, discard, submit; every refusal is a structured code with a message.
- Six model-facing tools: `plan_goal_submit`, `plan_goal_read`, `plan_goal_focus`,
  `plan_goal_next`, `plan_goal_edit`, `plan_goal_stage`.
- Confirming human conditions and releasing human steps are user-only (Goal board /
  `plangraph.confirm` and `plangraph.release`).
- Model edit locks while a run is active (focused/running flows, tools allowlists, accept
  lists, parent links, terminal goals).
- `lib/convert.js`: v1 plan files convert on read; original kept under revisions.

### Host wiring

- `lib/guard.js` (synchronous session cache guard, never blocks plan tools or
  ask_user_question), `lib/policy.js` (prompt section `plangraph:policy`, order 42),
  `lib/projection.js` (key `plangraph`), `lib/tools.js`, `lib/panel.js` (Typert manifest and
  service with seven invocations), `lib/store.js` (v2 store, index, revisions).
- `index.js`: registers the six tools, the guard, the projection, the policy section, the
  panel service, and `/graphy` (on/off/open/list).

### UI

- New single-file `client.js` (no build step, no chunks, no runtime locale service; the
  package `locale/*.json` files only supply Plugin Manager / market metadata): a **Goal
  board** view (`conversation.view` slot, id `plan-graph`, order 35) with stage columns, flow
  chains, loop brackets, focused-step banner, acceptance checklist, approve / discard /
  confirm / release actions and 2.5 s polling.

### Tests

- `tests/v2-model.mjs`, `tests/v2-tools.mjs`, `tests/v2-client.mjs`, run by
  `tests/run-all.mjs`; no dependencies.

### Market preparation (2026-12-15)

- Market metadata: `icon.png`, MIT `LICENSE`, `locale/en.json`, `zh.json`, `zh-Hans.json`,
  `zh-Hant.json`, `zh-TW.json`, `screenshots.json` (six repo-relative images). No `meta.detail`
  declared: Plugin Manager falls back to the README.
- READMEs in English, Simplified Chinese and Traditional Chinese.
- `scripts/preview/board-preview.html` + `scripts/capture-screenshots.mjs`: offline harness
  rendering the real `client.js` Goal board from scripted host payloads; `npm run screenshots`
  produced `docs/screenshots/goal-board{,-draft}-{en,zh-CN,zh-TW}.png` (1440×900).
- `bench/plan-mode-bench.mjs` + `docs/benchmark.md` + `docs/benchmark-results.json`: seeded
  protocol-conformance simulation comparing host-enforced v2 with a plain checklist
  (5,000 trials, 9,055 attempted shortcuts, 9,055 refusals, 0 shortcuts recorded).
- Market entry staged (not submitted) at `marketplace/osman3n__dsh-plan-graph.yml`, validated
  against a fresh clone of the catalog (`entry ok`), with release steps in `marketplace/README.md`.

## 0.2.0 and earlier

The v1 canvas planner (node/edge graph, click-through demo, ~64 tests). Superseded; history is
in git.
