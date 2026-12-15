# Graphy Planner v2 — the goal model

Status: **proposal, awaiting approval** (2026-12-15)
Supersedes `docs/design.md` (the v1 flow-graph model) once approved.

## 1. Why the v1 logic is wrong

v1 built a **flowchart runner**: one plan, one cursor, one path, edges decide the next node.
That is a fine workflow engine, but the wrong planning model:

- **A plan is not one path.** A goal can be reached by more than one flow; v1 buries the
  alternatives in condition edges that appear only after you draw them.
- **Progress is not a cursor.** A goal has a **stage** (planned, active, verify, achieved,
  blocked, dropped). Several goals can sit in different stages at the same time.
- **Repetition is not a cycle of nodes.** "Do this until X" is a **loop with a stop condition**;
  in v1 it is a back edge whose condition hides in edge data.
- **"Several goals" has no representation at all.** One cursor serializes everything into one flow.
- The canvas makes you position nodes by hand for a graph the layout can compute.

What v1 got right and v2 keeps:

- the invariant: the model must read the plan, and the host must be able to refuse a move the plan does not allow;
- per-step tool allowlists enforced with `ctx.tools.guard()`;
- the policy section rendered from the same durable state the UI shows (one source of truth);
- durable workspace files with revisions; human pause points; zero external dependencies.

## 2. The model

Two dimensions, three nouns. **Goals** are the what; **flows** are the how. A goal may be
reached by one or several flows. A flow is an ordered list of **steps** with optional **loops**.
There are no edges and no cursor in the file, and no `x, y` coordinates.

```
GoalModel { id, title, revision, version: 2, goals: Goal[] }
Goal  { id, title, parent?, intent, accept: Condition[], stage, flows: Flow[] }
Flow  { id, title, status, items: Item[] }
Item  = Step | Loop
Step  { id, kind: task | check | human, title, instruction, tools?, accept: Condition[] }
Loop  { id, title, items: Item[], until: Condition, maxIterations: 10 }
Condition { kind: check | predicate | human, text }
```

- **Goal** — `stage` is its lifecycle position; `accept` is the acceptance checklist that must
  hold before the goal can be called achieved; `intent` states the goal in one sentence.
  Goals form a tree via `parent` (a goal may have sub-goals).
- **Flow** — one way to achieve the goal: `idle | active | succeeded | failed | abandoned`.
  A goal has one or more flows: alternatives to choose between, or pursued side by side.
- **Step** — the unit of work. `task` does work, `check` is a gate whose outcome is recorded,
  `human` is a pause point waiting for a person. A step may carry a `tools` allowlist and its
  own `accept` conditions.
- **Loop** — repeats its items until `until` holds; a counted stop (`maxIterations`).
- **Decision points are flow selection**, not nodes inside a flow. Branching is choosing
  another flow; it never needs an edge.

### 2.1 Goal stages

| stage | meaning | entered when (host-checked) |
|---|---|---|
| `planned` | defined, not currently being worked on | initial stage; or a flow failed and another idle flow exists |
| `active` | at least one flow is being pursued | `plan_goal_focus` activates an idle flow |
| `verify` | a flow finished; acceptance is being checked | the last step of a flow completes; skipped if `accept` is empty (straight to `achieved`) |
| `achieved` | done and accepted (terminal) | `plan_goal_stage achieved` with every `accept` condition verified |
| `blocked` | waiting on a stated blocker | `plan_goal_stage blocked` with a reason; or every flow has failed |
| `dropped` | abandoned (terminal) | `plan_goal_stage dropped` with a reason |

- `active → blocked → active` by focus; `achieved` and `dropped` are terminal.
- A parent goal cannot become `achieved` while any child goal is not `achieved` or `dropped`.
- Only legal transitions are accepted; anything else is a refused tool call with the reason and
  the legal list.

### 2.2 Flows

- `plan_goal_focus` on an `idle` flow activates it and puts its goal in `active`.
- Focusing a flow that is already `active` just moves attention; its progress is kept.
- Focus on a `failed` flow may restart it (new attempt: cursor reset, loop counters reset).
- A succeeded flow cannot be focused again (its goal is in `verify`/`achieved`).
- A flow ends when its last item completes (`succeeded`) or a `check` step records `fail` /
  a loop runs out of iterations (`failed`).
- A failed flow sends the goal back to `planned` when another `idle` flow exists, otherwise
  to `blocked` with "all flows failed".
- Several flows (even of several goals) may be `active` at once; only the focused one accepts
  the next move.

### 2.3 Loops and conditions

- The loop body runs first; `until` is evaluated when the body finishes (do-while).
  - holds → leave the loop, continue after it;
  - not holds and iteration < `maxIterations` → the body runs again, counter +1;
  - `maxIterations` reached → the enclosing flow fails with `loop_exhausted`.
- Iteration counters live in runtime state, per loop per flow attempt; loops may nest.
- Three condition kinds, used by `until` and by `accept`:
  - `check` — host-verifiable: the recorded result of a `check` step (pass/fail, exit code, evidence);
  - `predicate` — free text the model may satisfy only with a justification in the advance call; recorded;
  - `human` — a person confirms in the UI.
- `accept` is a conjunction: every condition must hold.

## 3. Runtime state and focus

```
run   { status: draft | active | done, focus: { goalId, flowId } | null }
flow  { status, cursor: Item path inside the flow, iterations: { loopId: n } }
goal  { stage }   // plus accept verification results
```

- The agent has exactly one focus: the flow (hence the step) it is allowed to move.
- The focus step's `tools` allowlist is enforced with `ctx.tools.guard()`; a `human` step
  refuses agent advances until a person resolves it.
- Focus changes only through `plan_goal_focus`. Anything else is refused with the legal moves.
- Multiple active flows/goals are allowed but interleaved through explicit focus switches.

## 4. Tools

`plan_graph_*` names are replaced by goal vocabulary (the old names go away).

| tool | purpose | host refusals (examples) |
|---|---|---|
| `plan_goal_read` | model, stages, focus, what is legal now | — |
| `plan_goal_submit` | validate the draft, send it for human approval | invalid model, no goals, flow without steps |
| `plan_goal_focus {goalId, flowId}` | pick the flow to work on; activates an idle flow | unknown id, terminal goal, succeeded flow |
| `plan_goal_next {outcome, evidence?, justification?}` | finish the focused step; host resolves loop / next / flow end / verify | no focus, human step, missing evidence or justification |
| `plan_goal_stage {goalId, stage, reason?, evidence?, justification?}` | blocked / dropped / achieved / resume | illegal transition, acceptance unmet, unfinished children, missing reason |
| `plan_goal_edit {ops[]}` | add, update, remove goals, flows, steps, loops; revision++ | invalid structure, deleting the focused step |

## 5. Policy section

One section rendered from the same state, e.g.:

```
GOALS rev 3 · run active · focus G2/F1 step 2
G1 Ship the import fix              [verify]   accept: tests exit 0
G2 Rewrite the planner              [active]
   F1 goal model   ● active  step 2/4: "write validator"   -> focus
   F2 patch v1     ○ idle
   F1: [✓] read docs → [▶] write validator → ⟳ until predicate "tests green" 0/5 (3 steps) → [ ] review
```

`plan_goal_next` returns the new focus and what is legal next; the prompt section and the UI
render the same facts.

## 6. UI — the goal board

One overlay panel, auto layout, no freeform canvas.

- **Columns are stages**: Planned · Active · Verify · Achieved · Blocked · Dropped. A goal card
  sits in its stage column; sub-goals are nested inside the parent card.
- A card shows title, intent, `accept` checklist, and its **flows** as rows. Each row shows the
  step chips in order; the focused step is highlighted; a loop is drawn as a bracketed group
  labelled `⟳ until … · i/max`. Clicking a step, loop, flow or goal opens an inspector to edit
  its fields in place.
- Buttons: `+ Goal`, `+ Flow`, `+ Step`, `+ Loop`, `Approve draft` (a submitted draft shows an
  approval banner), human confirm on `human` steps/conditions.
- Keyboard-first: Tab/arrow traversal, Enter to edit, Esc to close — the board never needs a mouse.

## 7. Files, revisions, migration

- `.dsh/plan-graph/<slug>.json` stores the model with `"version": 2`; `index.json` lists
  graphs with stage summary; every accepted change writes `revisions/<slug>/rN.json`.
- **v1 files are converted on first open** (the original stays in revisions): one goal takes
  the plan title; each walk from the start to an end becomes a flow; a back edge becomes a loop
  with `until` taken from its edge condition (max 10); branches become separate flows. The
  workspace's one-node demo becomes one goal → one flow → one step.
- Runtime state (focus, cursors, counters) is persisted with the model so a reload resumes
  exactly where it was.

## 8. Slices and verification

1. Model + validator + v2 store + v1 conversion — unit tests.
2. Engine: stage machine, flows, loops, acceptance, revisions — pure tests including every
   refusal (illegal transition, unmet acceptance, exhausted loop, missing justification).
3. Tools + policy section + guard wiring — tool-level tests; guard denial message names the fix.
4. Goal-board UI + inspector + approve/confirm — overlay tests and screenshot dogfooding.
5. Dogfood a real multi-goal model with a loop in the Graphy Planner workspace; update README
   and docs; bump to 0.3.0.

Verification stays the repo's own standard: `node tests/run-all.mjs` and a browser click-through
against the installed plugin.

## 9. Non-goals (v2)

Parallel execution inside one flow (subagents), timers/timeouts, multi-user editing, automatic
LLM drafting, arbitrary edges inside a flow.

## 10. Decisions to approve

1. Stages `planned → active → verify → achieved` with `blocked` / `dropped`; sub-goals allowed.
2. Flows are linear + loops; alternatives are separate flows (no edges or `decide` nodes).
3. Several flows/goals may be active; one explicit focus at a time drives the guard and the advance.
4. Loops are do-while with `until` + `maxIterations`; conditions are `check` / `predicate` / `human`.
5. Simple goal-board UI, auto layout, no freeform coordinates.
6. Tool names `plan_goal_*`, schema version 2, automatic v1 conversion; version 0.3.0.
