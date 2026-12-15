# Graphy Planner v2 — implementation protocol

This is the contract the host (`lib/model.js`, `lib/engine.js`), the tools, the panel
service and the UI all share. The rationale lives in `design-v2-goal-model.md`; where the
two differ, this file is what the code does.

## Document

```jsonc
{
  "id": "ship-import-fix", "version": 2, "revision": 3,
  "title": "Ship the import fix",
  "meta": { "description": "optional", "enforcement": "enforce" | "advisory" },
  "createdAt": "ISO", "updatedAt": "ISO",
  "goals": [Goal],
  "run": Run
}
```

### Goal

```jsonc
{
  "id": "g1", "title": "Ship the import fix",
  "parent": null,                      // another goal id, or null
  "intent": "why this goal exists",
  "stage": "planned" | "active" | "verify" | "achieved" | "blocked" | "dropped",
  "blockReason": "…", "dropReason": "…",
  "accept": [Condition],
  "flows": [Flow]
}
```

### Flow (runtime state lives on the flow, so a reload resumes exactly where it was)

```jsonc
{
  "id": "f1", "title": "main path", "status": "idle" | "active" | "succeeded" | "failed" | "abandoned",
  "cursor": ["l1", "s2"],   // id path from the flow's top list to the current step; null when not active
  "iterations": { "l1": 2 }, // body runs so far, per loop, per flow attempt
  "results": { "s2": { "outcome": "pass" | "fail", "evidence": "…", "justification": "…", "at": "ISO" } },
  "releases": ["s9"],       // human steps a person has confirmed for this attempt
  "failure": "check_failed: …",
  "items": [Step | Loop]
}
```

### Step and Loop

```jsonc
Step { "type": "step", "id": "s1", "kind": "task" | "check" | "human", "title": "…",
       "instruction": "…", "acceptance": "what evidence makes this step pass",
       "tools": ["read", "edit"], "note": "…" }
Loop { "type": "loop", "id": "l1", "title": "…", "items": [Step | Loop],
       "until": [Condition], "maxIterations": 10 }
```

- `acceptance` is optional (max 500 chars) and shown on the board, in the focused-step
  banner and in the policy section.
- `tools` is optional; absent means "no allowlist for this step". An array (even empty) is an
  allowlist enforced by `ctx.tools.guard()` while this step is the focused step.
- `maxIterations` defaults to 10, range 1..20. Loops may nest up to 3 deep.

### Condition

```jsonc
{ "kind": "check" | "predicate" | "human", "text": "tests exit 0", "ref": "s3" }
```

- `check` — host-verifiable through the recorded result of a `check` step. `ref` names the
  step (the property is `ref`, not `stepId`; `text` is always required). Inside `until`, `ref`
  is required and must be a check step of that loop body
  (any depth). In goal `accept`, `ref` is optional; without it any `check` step of the goal
  that passed counts.
- `predicate` — free text. Holds only when the advancing call carries a non-empty
  `justification`. Each satisfied predicate is recorded in `run.judgements`.
- `human` — a person confirms in the goal board. Confirmations are recorded in
  `run.confirmations` under:
  - accept: `accept:<goalId>:<index>`
  - until:  `until:<goalId>:<flowId>:<loopId>:<index>` (stable across iterations of that loop)

### Run

```jsonc
{ "status": "draft" | "active" | "done", "focus": { "goalId": "g1", "flowId": "f1" } | null,
  "seq": 0, "confirmations": { "accept:g1:0": true },
  "judgements": [ { "goalId": "g1", "flowId": "f1", "loopId": "l1", "index": 0, "text": "…", "at": "ISO" } ] }
```

- `draft`: submitted, waiting for the user's approval in the goal board. Every mutating
  tool call (focus/next/stage) is refused with `NOT_APPROVED`. `edit` is allowed on a draft.
- `active`: approved. When every goal is terminal (`achieved` or `dropped`) the engine sets
  `status: "done"` and clears the focus. `done` refuses focus/next/stage/edit.

## Engine rules

### Focus (`plan_goal_focus {goalId, flowId}`)

- Requires `run.status === "active"`; unknown ids refuse with the list of valid ids.
- Terminal goal refuses. `succeeded`/`abandoned` flow refuses.
- `idle` flow: becomes `active`; cursor descends from the first item (entering a loop counts
  its first iteration); `iterations`, `results`, `releases` reset; goal becomes `active`.
- `active` flow: attention moves; nothing else changes; goal becomes `active` (a blocked or
  verify goal resumes this way).
- `failed` flow: restart as a fresh attempt (same reset as idle), goal becomes `active`.
- `run.focus` is the only focus; several flows may be active at once, only the focused one
  accepts `next`.

### Next (`plan_goal_next {outcome: "pass" | "fail", evidence?, justification?}`)

- Requires `active` run and a focus whose flow is `active`. No focus → `NO_FOCUS` naming the
  flows that can be focused.
- Current step = item at `flow.cursor`.
- `human` step without a release → `HUMAN_WAIT` (say what you need and stop).
- `fail` records the result and fails the flow (`failure: "step_failed: …"`). `human` steps
  accept only `pass`.
- `pass` records the result, then walks the cursor:
  - next sibling step → cursor there;
  - next sibling loop → cursor descends into its first item (loop entry: iterations +1);
  - body of a loop finished → evaluate `until` (conjunction):
    - non-human conditions not satisfied → not holds;
    - holds when every condition holds: check = referenced result is `pass`, predicate = the
      call carried a non-empty `justification`, human = confirmation key present. A held
      predicate is appended to `run.judgements`.
    - not holds and `iterations < maxIterations` → iterations +1, cursor back at the body's
      first item; nested loops are entered again (their counters are per attempt, cumulative).
    - not holds and `iterations >= maxIterations` → flow fails with `loop_exhausted`.
    - a human `until` condition unconfirmed while every other condition of that `until`
      holds → `HUMAN_WAIT`, state unchanged (nothing is consumed, no iteration is spent).
    - holds → leave the loop and continue after it in the parent list.
  - end of the flow's top list → flow `succeeded`; focus cleared; goal:
    - `accept` empty and every child goal achieved/dropped → `achieved`;
    - else → `verify`.
- Flow failure: focus cleared. Goal stage becomes `verify` if another flow already succeeded;
  else `active` if another flow is active; else `planned` if another flow is idle; else
  `blocked` with `blockReason: "all flows failed"`.
- When every goal is terminal the run becomes `done`.

### Stage (`plan_goal_stage {goalId, stage, reason?, evidence?, justification?}`)

- Requires an active, approved run. `stage` must be `blocked`, `dropped` or `achieved`.
  `planned`/`active` are refused: idle flows start with `plan_goal_focus`, a blocked goal
  resumes through focus.
- `blocked`: from planned/active/verify; needs `reason`; clears the focus if it was in this
  goal; flows keep their status.
- `dropped`: from planned/active/verify/blocked; needs `reason`; clears focus in this goal;
  its active/idle flows become `abandoned`.
- `achieved`: only from `verify`; needs every child goal achieved/dropped and every `accept`
  condition verified: check via a passed check step, human via confirmation, predicate via a
  non-empty `justification` in this call (recorded in `run.judgements` with flowId/loopId
  null). Anything unmet refuses (`ACCEPTANCE_UNMET`, `NEEDS_JUSTIFICATION`,
  `CHILDREN_UNFINISHED`) and lists what is missing.
- `achieved` and `dropped` are terminal; every transition on them refuses.

### Confirm and release (goal board only)

- `confirm {scope: "accept", goalId, index}` / `{scope: "until", goalId, flowId, loopId, index}`:
  the named condition must be `human`. For `until` the loop must be on the focused flow's
  current cursor path. Records the confirmation; wakes the agent with a notice.
- `release {goalId, flowId, stepId}` (defaults to the focus): the step must be the focused
  `human` step. Adds it to `flow.releases`; wakes the agent.

### Edit (`plan_goal_edit {ops: [...]}`)

Ops (applied in order, max 40 per call):

| op | fields |
|---|---|
| `add_goal` | `goal: {id?, title, parent?, intent?, accept?}` |
| `update_goal` | `goalId, patch: {title?, intent?, parent?, accept?}` |
| `remove_goal` | `goalId` |
| `add_flow` | `goalId, flow: {id?, title, items?}` |
| `update_flow` | `goalId, flowId, patch: {title?}` |
| `remove_flow` | `goalId, flowId` |
| `add_item` | `goalId, flowId, item: Step|Loop (id optional), parent?: [loopId…], index?` |
| `update_item` | `goalId, flowId, itemId, patch` (step: title, kind, instruction, tools, note; loop: title, until, maxIterations, items) |
| `remove_item` | `goalId, flowId, itemId` (a loop takes its subtree) |

- Ids match `^[A-Za-z][A-Za-z0-9_-]{0,31}$`, unique in scope (goals: document, flows: goal,
  items: flow). Omitted ids are generated (`g1…`, `f1…`, `s1…`, `l1…`).
- The whole document is re-validated after the batch; a failure changes nothing.
- Removing items prunes their results/releases and any loop counters; a document whose
  `until`/`accept` check reference dangles is invalid.
- Locks:
  - every actor: cannot remove the focused item or an ancestor loop, the focused flow, or a
    flow with status `active`/`succeeded`; cannot remove a goal that has an `active` or
    `succeeded` flow. Cannot change a step's `kind` while that flow is active.
  - model edits while `run.status === "active"`: no item edits inside `active`/`succeeded`
    flows; no `tools` changes on existing steps (guardrails belong to the user, via the
    board); no `accept`/`parent` changes on existing goals; terminal goals and
    active/succeeded flows cannot be removed. New goals/flows/items carry whatever policy
    the model writes (visible in the next revision).
  - the engine accepts a `user` actor that bypasses the model-only locks while still keeping
    the document valid; the v0.3 Goal board exposes no structural edit method yet.

### Approve and discard (goal board only)

- `approve`: `draft → active`; wakes the agent to call `plan_goal_focus`.
- `discard`: only on a draft: every goal becomes `dropped` with reason
  `"Draft discarded by the user."`, run becomes `done`; wakes the agent.

### Submit (`plan_goal_submit {title, meta?, goals}`)

- Refused with `BUSY` while the attached plan has an `active` run.
- A draft is replaced; a finished run starts a new draft (revision + 1, fresh runtime).
- Normalizes ids, defaults, rejects invalid structure (list of `issues: {path, message}`).
- The model never edits runtime fields in submit; everything starts `planned`, flows
  `idle`, cursor null, empty runtime maps.

## Tool results

Success: `{ ok: true, message, ...payload }`. Refusal: `{ ok: false, code, message, details? }`.
Refusals are normal tool results, never thrown. Codes: `NO_PLAN`, `INVALID_MODEL`,
`INVALID_EDIT`, `NOT_APPROVED`, `FINISHED`, `BUSY`, `NO_FOCUS`, `UNKNOWN_TARGET`,
`ILLEGAL_TRANSITION`, `ACCEPTANCE_UNMET`, `CHILDREN_UNFINISHED`, `NEEDS_REASON`,
`NEEDS_JUSTIFICATION`, `HUMAN_WAIT`, `LOCKED`, `NOT_HUMAN_CONDITION`, `NOT_HUMAN_STEP`,
`STORE_WRITE`.

Every row in `plan_goal_read` carries what is legal now, e.g. `legal: ["pass", "fail"]`.

## Guard

`ctx.tools.guard()` consults the cache entry written whenever this process reads or writes a
plan: present only when the run is active and the focus resolves to a step. `allowedTools = null`
if the step has no `tools` array, else the array. Never blocked: the six `plan_goal_*`
tools, `ask_user_question`, and configured `guardAllow`. The denial names the step, the tool
and how to fix it (`plan_goal_next` / `plan_goal_focus`).

## Policy section

One prompt section (`plangraph:policy`, order 42) rendered from the attached document:
header line `GOALS rev N · run <status> · focus <goal>/<flow> step i/n "<title>"`, goals with
stage and accept list, each goal's flows (active marker, current step, progress), the
focused flow's chain with ✓/▶/⟳ markers, loop counters `i/max`, the current step's
instruction/tools, and the legal moves. Draft: one warning line that it awaits approval.

## Panel service (`plangraph`) and projection

- Methods: `list`, `load`, `state`, `approve`, `discard`, `confirm`, `release` (the client
  mounts exactly these descriptors; a model never calls `confirm` or `release`).
  Payloads carry `sessionId`. Envelope `{ok:true,message,...}` / `{ok:false,code,message,details}`.
- `list` → `{graphs: [{id,title,revision,status,updatedAt,goalCount,invalid}], attached, dir}`.
  `load` → `{doc, board}` (edits go through `plan_goal_edit`, not a panel method).
  `state` → `{id, revision, run, board}` where `board` is the board-ready shape from `engine.view`.
- Client: one file `client.js`; registers slot `conversation.view`, id `plan-graph`, order 35,
  label `Goal board`; mounts the `plangraph` remote contribution from the client manifest.
- Projection key `plangraph`, state version 1: `{active, graphId, touch}`; folds
`/graphy` command runs and the `plan_goal_*` tool calls. Command `/graphy` verbs:
bare (on), `off`, `open <id>`, `list`; `status` is accepted as a verb and behaves like bare.

## Store

`.dsh/plan-graph/<id>.json` (v2), `.dsh/plan-graph/index.json` (array of summaries),
`.dsh/plan-graph/revisions/<id>/r<N>.json` per accepted change. A v1 file is converted on
first read: the v2 document is written, the original is kept at
`revisions/<id>/v1-original.json`. Runtime state is part of the document and is never
stripped.
