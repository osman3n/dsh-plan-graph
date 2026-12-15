# Graphy Planner — v2 goal model

A DeepSeek Harness plugin that gives the agent a **multi-dimensional plan** to follow and the
user a **Goal board** to steer it.

v2 replaces the old step-graph canvas. The unit of planning is no longer a chain of nodes:
it is a **goal** with a **stage**, reachable through one or more **flows**, where a flow is a
sequence of **steps** and **loops** and a goal can only be declared achieved when its
**acceptance conditions** are met.

- Host code: `index.js`, `lib/` (model, engine, store, tools, guard, policy, projection, convert, panel)
- Client code: `client.js` (one file, registers a **Goal board** tab in the conversation's view bar)
- Design: [`docs/design-v2-goal-model.md`](docs/design-v2-goal-model.md)
- Contract the code implements: [`docs/protocol-v2.md`](docs/protocol-v2.md)

## Model in one screen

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
- **Flows** are alternative paths to one goal. Several flows may be active at once; the run
  has one *focus* and only the focused flow accepts `next`. A failed flow can be restarted;
  a succeeded flow leaves the goal in `verify`.
- **Steps** have kind `task`, `check` or `human`. A step may carry a `tools` allowlist; while
  it is the focused step the host tool guard refuses other tools (except plan tools).
- **Loops** (`until` + `maxIterations`) repeat their body until every condition holds.
  Conditions can be `check` (a passed check step), `predicate` (the model supplies a
  justification) or `human` (the user confirms in the board). Exhausting `maxIterations`
  fails the flow.
- **Acceptance** works the same way: `achieved` requires every accept condition, and every
  child goal, to be satisfied. Refusals list exactly what is missing.

Full field reference and every transition: [`docs/protocol-v2.md`](docs/protocol-v2.md).

## Tools (host, model-facing)

| Tool | What it does |
|---|---|
| `plan_goal_submit` | Propose or revise a draft plan `{title, meta?, goals}`. A draft is replaced; after a finished run a fresh draft starts at the next revision. |
| `plan_goal_read` | Read the attached plan: the board-ready view, current focus, and what is legal now. |
| `plan_goal_focus` | Put the focus on a goal's flow (`idle`/`active`/`failed`), activating or restarting it. |
| `plan_goal_next` | Advance the focused step: `pass` or `fail`, with `evidence` (and `justification` for predicate conditions). |
| `plan_goal_edit` | Apply up to 40 edit ops (`add_goal`, `update_goal`, `remove_goal`, `add_flow`, `update_flow`, `remove_flow`, `add_item`, `update_item`, `remove_item`) atomically. |
| `plan_goal_stage` | Move a goal to `blocked`, `dropped` or (from `verify`) `achieved`. |

`plan_goal_confirm` and `plan_goal_release` do **not** exist: confirming a human condition or
releasing a human step is something only the user does, in the Goal board.

Refusals are normal results `{ok:false, code, message, details?}`. Codes: `NO_PLAN`,
`INVALID_MODEL`, `INVALID_EDIT`, `NOT_APPROVED`, `FINISHED`, `BUSY`, `NO_FOCUS`,
`UNKNOWN_TARGET`, `ILLEGAL_TRANSITION`, `ACCEPTANCE_UNMET`, `CHILDREN_UNFINISHED`,
`NEEDS_REASON`, `NEEDS_JUSTIFICATION`, `HUMAN_WAIT`, `LOCKED`, `NOT_HUMAN_CONDITION`,
`NOT_HUMAN_STEP`, `STORE_WRITE`.

## User flow

1. The model calls `plan_goal_submit`. The plan is a **draft** attached to the chat; the
   policy prompt tells the model it awaits approval, and `focus`/`next`/`stage` are refused
   with `NOT_APPROVED`.
2. The user opens the **Goal board** tab, reads goals as columns by stage (planned / active /
   verify / achieved / blocked / dropped), flows as chains of step chips with loop brackets,
   and presses **Approve & start**. The agent is woken to call `plan_goal_focus`.
3. As work proceeds the model advances the focused step with `plan_goal_next`; the board
   polls `state` every 2.5 s and shows the current step, instruction, acceptance, loop
   counters and confirmations.
4. When a human step is focused, the model stops with `HUMAN_WAIT`; the user presses
   **Confirm done**. When a human condition in `until` or `accept` is checked during a
   `plan_goal_next`/`plan_goal_stage` call, the model gets `HUMAN_WAIT` and the user presses
   **Confirm** next to that condition.
5. **Discard** drops a draft; **Back to chat** returns to the conversation.

Manual control: the `/graphy` command — bare (on), `off`, `open <id>`, `list`.

## Guard and policy

- The guard is a synchronous in-memory cache keyed by session. It is armed only while the
  run is active and the focus is a concrete step whose `tools` array exists. It never blocks
  the six plan tools, `ask_user_question`, or names listed in `guardAllow`. Denials name the
  focused step, the refused tool and the allowed tools.
- The prompt section `plangraph:policy` (order 42) is rendered from the attached plan: stage
  of every goal, flows with their progress, the focused chain, loop counters, the current
  step's instruction/tools, and the legal moves. `advisory: true` gates only the guard, not
  the cursor rules.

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

The plugin is already linked into the desktop profile via the `cordis.patch.yml` bundle patch;
after changing host or client files, restart the app so the host reloads the module.

## Verification

```
node tests/run-all.mjs
```

- `tests/v2-model.mjs` — schema validation, every engine transition and refusal, edit locks,
  store, v1 conversion.
- `tests/v2-tools.mjs` — the six tools end to end against a temp store and fake bridge, the
  panel service (approve/discard/confirm/release), the host guard, policy section, projection
  and `/graphy` wiring.
- `tests/v2-client.mjs` — loads `client.js` in a fake module loader, checks the slot
  registration, the remote contribution matches the host manifest, payloads and error
  unwrapping.

The browser UI has not yet been exercised in a live host session in this repository's test
suite; the client test covers wiring and payloads only.

## Known limits

- Limits per plan: 40 goals, 12 flows per goal, 60 items per list, loop depth 3, 20 iterations
  max per loop, 40 edit ops per call.
- One focus at a time; only the focused flow accepts `next`.
- The Goal board is a read/confirm/release surface plus approve/discard; structural edits are
  made by the model through `plan_goal_edit` (the old canvas editor is gone).
