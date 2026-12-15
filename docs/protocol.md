# Graphy Planner — wire contract (frozen for 0.2.0)

Graphy Planner is the mode; `/graphy` enters it and `/graphy off` leaves it. Every
identifier in this file is technical and stays technical: package
`@osman3n/dsh-plan-graph`, tools `plan_graph_submit`, `plan_graph_read`,
`plan_graph_edit`, `plan_graph_advance`, state directory `<cwd>/.dsh/plan-graph/`,
projection key `plangraph` (`decisions.md` ADR-007). Prose says Graphy Planner;
schemas say `plan_graph_*`.

This file is normative. Where `design.md` and this file differ, this file wins and
`design.md` is the bug. Every name, enum value, limit and string here is what the
host must implement and what the client may rely on.

Conventions used below:

- `A | B` means exactly one of the two.
- `?` marks an optional field. A field that is absent is not the same as a field
  that is present and empty; where that difference matters it is stated.
- All lengths are Unicode code points after trimming leading and trailing
  whitespace. A field documented as `1..80` and given as `"   "` fails.
- All ids are ASCII, lowercase, and never contain a dot, so no id can express a
  path.
- JSON examples are the literal payloads; comments are not part of the JSON.

## 1. Scope and the two freeze rules

Two rules make the contract safe to build against in parallel:

1. **Additive only.** A 0.1.x patch may add an optional field, a new error code,
   or a new `run.status` value. It may not rename a field, change an enum member,
   tighten a limit, or change the meaning of an existing code. A breaking change
   requires a new `stateVersion` (for the projection) or a new storage directory
   name, and a `design.md` note.
2. **Every write is validated by one validator.** `plan_graph_submit`,
   `plan_graph_edit`, the panel's `save` and the panel's `submit` all call the
   same pure function and all persist through the same store. There is no second
   path into the file.

## 2. Enums

```
NodeKind  = "task" | "check" | "decide" | "delegate" | "human"
EdgeKind  = "always" | "success" | "failure" | "predicate" | "option"
Outcome   = "success" | "failure" | "skipped" | "blocked" | "abort"
RunStatus = "review" | "running" | "blocked" | "completed" | "failed" | "aborted"
Mode      = "enforce" | "advisory"
```

Semantics that are part of the contract, not advice:

| Member | Meaning | Host consequence |
| --- | --- | --- |
| `task` | Ordinary work. | None beyond the guard. |
| `check` | A node that exists to be passed or failed. | Its `success` edge is a model claim, recorded and not verified (`§13`). |
| `decide` | A branching point. | Must have at least two `option` edges and no other kind. Advancing with `success` requires `to` (`§12`). |
| `delegate` | Work handed to the workflow engine or a subagent tool. | Treated exactly like `task` in 0.2.0. Spawns nothing. |
| `human` | A pause point. | The model cannot advance out of it (`§14`). |
| `always` | Unconditional exit. | Taken when no more specific edge applies, and the only exit for `skipped`. |
| `success` | Exit for a positive outcome. | At most one per node. |
| `failure` | Exit for a negative outcome. | At most one per node. |
| `predicate` | Exit guarded by a condition. | Requires `condition` (`§6`). |
| `option` | A named choice out of a `decide` node. | Requires `label`. Only legal from `decide`. |

## 3. `PlanGraph`

```json
{
  "id": "migrate-auth",
  "title": "Migrate auth to the new token format",
  "revision": 1,
  "createdAt": "2026-11-27T09:12:04.000Z",
  "updatedAt": "2026-11-27T09:12:04.000Z",
  "nodes": [],
  "edges": [],
  "meta": {
    "description": "Two cuts, a suite gate, then ship.",
    "start": "The auth suite runs green on main.",
    "expectedResult": "The new token store is live behind a flag, with the old path still serving traffic.",
    "tags": ["migration", "auth"],
    "enforcement": "enforce"
  },
  "run": { "status": "review", "cursor": null, "seq": 0, "path": [] }
}
```

The example abbreviates `nodes`, `edges` and `run`: a real file has at least one
node, and `§3.1` lists every `run` field.

| Field | Type | Rule |
| --- | --- | --- |
| `id` | string | `^[a-z][a-z0-9-]{0,47}$`. Assigned by the caller on submit or derived from `title` by the host when absent (`§7`). |
| `title` | string | `1..80`. |
| `revision` | integer | `>= 1`. Host-assigned. Ignored if supplied by the caller. |
| `createdAt` | string | ISO 8601 with milliseconds and `Z`. Host-assigned. |
| `updatedAt` | string | ISO 8601 with milliseconds and `Z`. Host-assigned; changes on every accepted write. |
| `nodes` | `PlanNode[]` | `1..maxNodes` (default 80). Ids unique. |
| `edges` | `PlanEdge[]` | `0..maxEdges` (default 160). Ids unique. |
| `meta` | object | Optional. Unknown keys are rejected. |
| `meta.description` | string | `0..400`. |
| `meta.start` | string | `0..400`. Where the run begins, in the author's words. Optional. Informational: the entry point is still **derived** from the edges — the single node with no incoming edge — and nothing about run behaviour depends on this string, so a plan whose prose disagrees with its wiring still runs on its wiring. Both the prompt section and the editor's `Start` badge prefer the derived fact, and the badge is what makes the disagreement visible. |
| `meta.expectedResult` | string | `0..400`. What a finished run should have produced. Optional and informational, like `meta.start`; it reaches the model through the prompt section so the step it is working has something to aim at. |
| `meta.tags` | string[] | `0..8` entries, each `^[a-z0-9-]{1,24}$`, unique. |
| `meta.enforcement` | `Mode` | Default `"enforce"`. `"advisory"` disables the tool guard for this graph and records instead of denying (`§15`). Host config `advisory: true` forces `"advisory"` on every graph. |
| `run` | object \| null | Host-owned. A caller-supplied `run` is always ignored. `null` only describes a graph object that has not been persisted yet; every file written by `plan_graph_submit` has a `run` block in `status: "review"` with `cursor: null` (`§7` step 4, `§3.1`). |

### 3.1 `run`

```json
{
  "status": "running",
  "cursor": "cut-a",
  "seq": 4,
  "reviewRounds": 1,
  "startedAt": "2026-11-27T09:20:00.000Z",
  "finishedAt": null,
  "editedAt": null,
  "editCount": 0,
  "path": [
    {
      "seq": 1,
      "node": "inventory",
      "via": null,
      "outcome": "success",
      "by": "model",
      "at": "2026-11-27T09:20:41.000Z",
      "evidence": { "note": "Listed 14 call sites.", "refs": ["grep", "src/auth/token.ts"] },
      "attestation": null,
      "violations": []
    }
  ]
}
```

| Field | Rule |
| --- | --- |
| `status` | `RunStatus`. Transitions in `§12.4`. |
| `cursor` | Node id, or `null` when `status` is `review`, `completed`, `failed` or `aborted`. |
| `seq` | Integer `0..maxRunSeq` (default 400). Incremented by exactly 1 per recorded step. `0` before the first step. |
| `reviewRounds` | Integer `>= 0`. Incremented by each `reject`. |
| `startedAt` | ISO 8601, set once by the first `approve`. `null` before. |
| `finishedAt` | ISO 8601, set when `status` becomes `completed`, `failed` or `aborted`. `null` otherwise. |
| `editedAt` | ISO 8601 of the last accepted write while `status === "running"` or `"blocked"`. `null` otherwise. |
| `editCount` | Integer `>= 0`, incremented by every accepted write while running or blocked. |
| `path` | Array of steps, length equals `seq`. Appended, never rewritten. |
| `path[].seq` | `1..maxRunSeq`. |
| `path[].node` | The node the step happened on. |
| `path[].via` | The edge id the run arrived on, or `null` for the start node. |
| `path[].outcome` | `Outcome`. |
| `path[].by` | `"model"` or `"user"`. `"user"` only for a released `human` gate and for the first step after `approve`. |
| `path[].at` | ISO 8601. |
| `path[].evidence` | `null` or `{ note?: 0..400, refs?: 0..16 × 1..240 }`. Stored verbatim. Not verified (`§13`). |
| `path[].attestation` | `null` or `{ edgeId, holds: boolean, note: string }`. Present when the step was taken through a judged predicate. `note` is `20..280` when `holds` is true, `0..280` otherwise. |
| `path[].violations` | Array `0..20` of `{ tool: string, at: string }`. Advisory-mode only (`§15`). |

Because `seq` is capped at `maxRunSeq`, `path` never exceeds `maxRunSeq` entries.
No pruning rule is needed and none exists.

## 4. `PlanNode`

```json
{
  "id": "cut-a",
  "kind": "task",
  "title": "Cut the writer",
  "instruction": "Add the v2 writer behind TOKEN_V2_WRITE. Keep the v1 reader.",
  "acceptance": "The suite passes with the flag on.",
  "tools": ["read_file", "edit_file", "bash"],
  "position": { "x": 240, "y": 120 },
  "note": null
}
```

| Field | Type | Rule |
| --- | --- | --- |
| `id` | string | `^[a-z][a-z0-9-]{0,31}$`. Unique among nodes. |
| `kind` | `NodeKind` | Required. |
| `title` | string | `1..80`. Rendered on the node card and in the policy section. |
| `instruction` | string | `1..2000`. What the model must do while the cursor is here. |
| `acceptance` | string \| null | `0..400`. Rendered as the node's exit line. `null` and absent are equivalent. |
| `tools` | string[] \| null | `0..24`, each `^[a-z][a-z0-9_]{0,63}$`, unique. `null` means **unrestricted**; `[]` means **nothing is allowed**. This distinction is load-bearing for the guard (`§15`). |
| `position` | object | Optional. When present, `x` and `y` are integers in `-20000..20000`, and the host never rewrites them. When absent, `layoutGraph` assigns rows after validation, so a stored document always carries concrete integers. A submitter that has to invent pixel coordinates is being rejected for arithmetic rather than for its plan. |
| `note` | string \| null | `0..400`. Free space for the author; never sent to the model through the policy section. |

`node.tools` naming a tool that does not exist is not a validation error. It is a
guard that allows nothing by that name, which is the correct behaviour when a
tool is renamed.

## 5. `PlanEdge`

```json
{
  "id": "e7",
  "from": "suite",
  "to": "ship",
  "kind": "predicate",
  "condition": { "tier": "host", "check": "path_exists", "path": ".dsh/plan-graph/evidence/suite-green" },
  "label": null
}
```

| Field | Type | Rule |
| --- | --- | --- |
| `id` | string | `^e[0-9]{1,3}$`. Unique among edges. Host-assigned as the lowest free `e1..e999` when absent. |
| `from` | string | A node id in the same graph. |
| `to` | string | A node id in the same graph. `from === to` is allowed only for `kind === "always"` (a retry that returns to the same node is expressed as `from → other → from`, not as a self-edge). |
| `kind` | `EdgeKind` | Required. |
| `condition` | `PlanCondition` | Required when `kind === "predicate"`; rejected when present on any other kind. |
| `label` | string \| null | Required (`1..40`) when `kind === "option"`; rejected when present on any other kind. |

Structural rules checked at validation time:

- At most one `success`, one `failure` and one `always` edge leaving any node.
- `option` edges leave `decide` nodes only; a `decide` node has `2..8` `option`
  edges and no other kind.
- `predicate` edges leaving one node: `0..8`. More than one may exist; at most one
  may evaluate true at advance time (`§12.3`).
- Every node must be reachable from the start node along the edges' direction.
  Unreachable nodes make the graph invalid rather than silently dead.

## 6. `PlanCondition`

```
{ "tier": "host",    "check": "path_exists" | "path_missing", "path": "<workspace-relative>" }
{ "tier": "judged",  "text": "<1..280>" }
```

### 6.1 Host tier

| Field | Rule |
| --- | --- |
| `check` | `"path_exists"` holds when the path exists as a file **or** a directory. `"path_missing"` holds when it does not exist for any reason, including a permission error. |
| `path` | `1..240`. Relative. Must not start with `/` or a drive letter. Must not contain a `..` segment. The host resolves it against the session working directory and refuses the graph if the resolved path leaves that directory. |

Two checks only, on purpose: `fs.stat` is the one fact the host can establish
without trusting a claim and without running anything. There is no shell check and
no exit-code check in 0.2.0, because both require the host to execute code the
graph author chose, which would make the plan file a script (`design.md` §3).

### 6.2 Judged tier

`text` is a claim, phrased so that true or false is answerable: `"The suite is
green"`, not `"the suite"`. It is never evaluated by the host.

To take a judged predicate edge, the advance call must carry a judgement for
**every** judged predicate edge leaving the cursor node, including the ones the
model wants to exclude (`§10.3`). A judgement is:

```json
{ "edgeId": "e9", "holds": true, "note": "Ran pnpm test at step 12: 214 passed, 0 failed." }
```

`note` is `20..280` when `holds` is `true`. It is the attestation: it is copied
into `run.path[].attestation` and shown on the edge in the overlay. A `holds:
false` judgement needs no note and is recorded as `{ holds: false, note: "" }`.

## 7. `plan_graph_submit`

Creates or advances a graph file from a full graph object. This is the model's
authoring call.

```json
{
  "graph": {
    "id": "migrate-auth",
    "title": "Migrate auth to the new token format",
    "meta": { "description": "Two cuts, a suite gate, then ship.", "enforcement": "enforce" },
    "nodes": [
      { "id": "inventory", "kind": "task", "title": "Inventory", "instruction": "List every call site of the v1 token.", "position": { "x": 0, "y": 0 } },
      { "id": "cut-a", "kind": "task", "title": "Cut the writer", "instruction": "Add the v2 writer behind TOKEN_V2_WRITE.", "tools": ["read_file", "edit_file"], "position": { "x": 0, "y": 120 } },
      { "id": "suite", "kind": "check", "title": "Suite", "instruction": "Run the suite. Report the exact command and counts.", "tools": ["bash"], "position": { "x": 0, "y": 240 } },
      { "id": "ship", "kind": "human", "title": "Ship", "instruction": "Ship after the gate.", "position": { "x": 0, "y": 360 } }
    ],
    "edges": [
      { "id": "e1", "from": "inventory", "to": "cut-a", "kind": "success" },
      { "id": "e2", "from": "cut-a", "to": "suite", "kind": "success" },
      { "id": "e3", "from": "suite", "to": "ship", "kind": "predicate", "condition": { "tier": "judged", "text": "The suite is green" } }
    ]
  }
}
```

Request fields:

| Field | Type | Rule |
| --- | --- | --- |
| `graph` | object | Required. `{ id?, title, nodes, edges, meta? }`. Extra keys are rejected. |
| `graph.id` | string? | `^[a-z][a-z0-9-]{0,47}$`. When absent the host derives a slug from `title` (lowercase, non-alphanumerics to `-`, collapse runs, trim `-`, truncate to 48) and appends `-2`, `-3`… while the derived id exists. |

Behaviour:

1. Validate (`§11`). On failure: `ok: false`, `code: "PLAN_GRAPH_INVALID"`, and
   `problems[]` with **every** problem, not the first.
2. If `<id>.json` exists and its `run.status` is `"running"` or `"blocked"`:
   `ok: false`, `code: "PLAN_GRAPH_BUSY"`. Nothing is written.
3. Otherwise write. If the file exists, `revision` becomes old `revision + 1` and
   `run` is reset to `null`; if not, `revision` is `1` and `createdAt` is now.
4. Set `run = { status: "review", cursor: null, seq: 0, reviewRounds: 0, startedAt: null, finishedAt: null, editedAt: null, editCount: 0, path: [] }`.
   A graph in review has a `run` block; the cursor is still `null` because no node
   is current until approval.
5. Attach the graph to the calling session and open the editor.

Result:

```json
{
  "ok": true,
  "graphId": "migrate-auth",
  "revision": 1,
  "nodeCount": 4,
  "edgeCount": 3,
  "start": { "id": "inventory", "kind": "task", "title": "Inventory" },
  "review": "pending",
  "message": "Saved as revision 1. Work has not started: the user reviews and approves in the plan graph overlay. plan_graph_advance is refused until then."
}
```

`start` is the single node with in-degree zero. It is derived from `edges`, never
stored, so it cannot disagree with them.

## 8. `plan_graph_read`

The model's only way to look at the graph. It never writes.

```json
{ "graphId": "migrate-auth" }
```

| Field | Rule |
| --- | --- |
| `graphId` | Optional. Absent means "the graph attached to this session". Present but not the attached graph is allowed and reads that file. |

Result:

```json
{
  "ok": true,
  "attached": true,
  "revision": 1,
  "mode": "enforce",
  "status": "running",
  "seq": 2,
  "graph": { "id": "migrate-auth", "title": "…", "nodes": [], "edges": [], "run": {} },
  "cursor": {
    "id": "suite",
    "kind": "check",
    "title": "Suite",
    "instruction": "Run the suite. Report the exact command and counts.",
    "acceptance": null,
    "tools": ["bash"]
  },
  "allowedTools": ["bash"],
  "exits": [
    { "edgeId": "e3", "kind": "predicate", "to": "ship", "toKind": "human", "label": null, "condition": { "tier": "judged", "text": "The suite is green" } }
  ],
  "path": [
    { "seq": 1, "node": "inventory", "via": null, "outcome": "success", "by": "model", "at": "2026-11-27T09:20:41.000Z" },
    { "seq": 2, "node": "cut-a", "via": "e1", "outcome": "success", "by": "model", "at": "2026-11-27T09:24:10.000Z" }
  ],
  "message": "Cursor: suite. 1 exit."
}
```

`cursor` is `null` when `status` is `"review"`, `"completed"`, `"failed"` or
`"aborted"`. `allowedTools` is `null` when `node.tools` is `null` (unrestricted)
and `[]` when it is `[]`. `exits` lists every outgoing edge with its condition
text, so the model never has to guess what is available.

## 9. `plan_graph_edit`

The model's structural edit, expressed as operations at a known revision. The
user's whole-graph edit is the panel's `save` (`§16`); both run the same
validator, so an edit and a save cannot produce different file shapes.

```json
{
  "graphId": "migrate-auth",
  "baseRevision": 1,
  "ops": [
    { "op": "add_node", "node": { "id": "notify", "kind": "task", "title": "Notify", "instruction": "Post the change in #eng.", "tools": [], "position": { "x": 240, "y": 360 } } },
    { "op": "add_edge", "edge": { "from": "ship", "to": "notify", "kind": "always" } },
    { "op": "update_node", "id": "cut-a", "patch": { "tools": ["read_file", "edit_file", "bash"] } },
    { "op": "update_edge", "id": "e3", "patch": { "condition": { "tier": "host", "check": "path_exists", "path": ".dsh/plan-graph/evidence/suite-green" } } },
    { "op": "remove_edge", "id": "e2" },
    { "op": "remove_node", "id": "inventory" }
  ]
}
```

| Field | Rule |
| --- | --- |
| `graphId` | Required. |
| `baseRevision` | Required integer. Must equal the file's current `revision`. |
| `ops` | `1..40` operations, applied in order. Each op is validated on the graph produced by the previous ones. |

Ops:

| `op` | Fields | Rule |
| --- | --- | --- |
| `add_node` | `node` (a full `PlanNode`) | Id must be free. Node caps apply. |
| `update_node` | `id`, `patch` | Patch may contain `title`, `kind`, `instruction`, `acceptance`, `tools`, `position`, `note`. Absent keys are unchanged. `id` cannot be patched. |
| `remove_node` | `id` | Also removes every edge touching it. Refused for the cursor node and for a node that would leave another node unreachable. |
| `add_edge` | `edge` (a `PlanEdge`; `id` optional) | Endpoints must exist. Structural rules of `§5` apply. |
| `update_edge` | `id`, `patch` | Patch may contain `to`, `kind`, `condition`, `label`. `from` and `id` cannot be patched. The result must still satisfy `§5`. |
| `remove_edge` | `id` | Refused for the edge the cursor arrived on while running. |

Mid-run restrictions, checked when `run.status` is `"running"` or `"blocked"`:

1. The cursor node cannot be removed.
2. The edge named by `run.path[run.path.length - 1].via` cannot be removed.
3. `remove_node` cannot remove a node whose removal would make a remaining node
   unreachable from the start node.
4. The cursor node's `tools` and `kind` cannot be patched. An agent standing on
   a node could otherwise widen its own guard or turn a `human` gate into a
   `task` and walk through it. Every other field on that node stays editable.

A violation returns `ok: false`, `code: "PLAN_GRAPH_LOCKED"`, and `details` with
`operation`, `target` and `reason` (`§17.1`). Nothing is written.

Result:

```json
{
  "ok": true,
  "graphId": "migrate-auth",
  "revision": 2,
  "applied": 6,
  "nodeCount": 4,
  "edgeCount": 3,
  "start": { "id": "cut-a", "kind": "task", "title": "Cut the writer" },
  "message": "Revision 2 saved. The run continues from node \"suite\"."
}
```

## 10. `plan_graph_advance`

The only way the run moves. One call, one step.

```json
{
  "graphId": "migrate-auth",
  "outcome": "success",
  "to": null,
  "evidence": { "note": "Suite green: 214 passed, 0 failed.", "refs": ["bash", "pnpm test"] },
  "judgements": [
    { "edgeId": "e3", "holds": true, "note": "Ran pnpm test at step 2: 214 passed, 0 failed." }
  ],
  "reason": null
}
```

| Field | Type | Rule |
| --- | --- | --- |
| `graphId` | string? | Defaults to the attached graph. |
| `outcome` | `Outcome` | Required. |
| `to` | string? | Node id. Allowed only when the cursor node's kind is `decide`, and **required** when that node's outcome is `success`; rejected on a non-`decide` node. Must be the `to` of one of that node's `option` edges. |
| `evidence` | object? | `{ note?: 0..400, refs?: 0..16 × 1..240 }`. Stored on the step. Never verified. |
| `judgements` | array? | `0..8` entries `{ edgeId, holds: boolean, note?: 0..280 }`. Required whenever the cursor node has judged predicate edges, and must cover every one of them (`§6.2`, `§10.3`). `note` is `20..280` when `holds` is `true`; a `holds: true` with a shorter note is `PLAN_GRAPH_JUDGEMENT_REQUIRED`. |
| `reason` | string? | `1..280`. Required for `blocked` and `abort`; rejected otherwise. Shown to the user on the turn card. |

Preconditions, in this order, each failing closed with nothing written:

1. A graph is attached and readable → else `PLAN_GRAPH_NOT_FOUND`.
2. `run.status` is `"running"` or `"blocked"` → else `PLAN_GRAPH_NOT_RUNNING`
   with `details.status`. A `blocked` run accepts a resuming advance: `success`,
   `failure` and `skipped` set `status: "running"` as part of the move
   (`§12.4`). `blocked` and `abort` are recorded without resuming.
3. `run.seq < maxRunSeq` → else `PLAN_GRAPH_RUN_TOO_LONG`.
4. The cursor node exists in `nodes` → else `PLAN_GRAPH_NOT_FOUND` with detail
   `"cursor"`.
5. The cursor node's kind is not `human` → else `PLAN_GRAPH_HUMAN_GATE`.
6. `to` is present iff the cursor node's kind is `decide` and `outcome` is
   `success` → else `PLAN_GRAPH_CHOICE_REQUIRED` (a `decide` with no `to` on a
   `success` advance) or `PLAN_GRAPH_INVALID` (a `to` supplied when the node is
   not `decide`, or when the outcome is not `success`, `details.path` `"/to"`).
   A `to` that names no option target of that node is also
   `PLAN_GRAPH_CHOICE_REQUIRED` (`§12.3`).
7. Every judged predicate edge out of the cursor node has a judgement → else
   `PLAN_GRAPH_JUDGEMENT_REQUIRED`, naming the first edge without one.

Result:

```json
{
  "ok": true,
  "status": "running",
  "revision": 2,
  "seq": 3,
  "moved": { "edgeId": "e3", "kind": "predicate", "from": "suite", "to": "ship" },
  "cursor": { "id": "ship", "kind": "human", "title": "Ship", "instruction": "Ship after the gate.", "acceptance": null, "tools": null },
  "allowedTools": null,
  "exits": [],
  "message": "Moved suite -> ship on predicate e3. Cursor: ship (human). The user releases this node."
}
```

`moved` is `null` for `blocked` and `abort`. `cursor` is `null` when the run
finished. `message` is one line, English, and always names the new state or the
refusal (`§17`).

Two optional fields appear only when the graph runs in advisory mode (`§15`):
`advisory: true` and `violations: <integer>`, the count of would-be guard denials
recorded on the step just finished. Neither appears in enforcing mode; both are
absent rather than `false` and `0`.

### 10.1 `blocked` and `abort` are not moves

- `blocked` records a step with `outcome: "blocked"`, sets `status: "blocked"`,
  keeps the cursor on the same node, and increments `seq`. `revision` is
  **unchanged**. The next `success`/`failure`/`skipped` advance resumes from the
  same node and sets `status: "running"`.
- `abort` records a step with `outcome: "abort"`, sets `status: "aborted"`,
  `cursor: null`, `finishedAt`, and clears the attachment's guard.

### 10.2 What counts as evidence

`evidence.note` and `evidence.refs` are the model's own record, stored verbatim
and never checked. Everything else the overlay shows per node is derived at read
time: the session log's tool calls whose timestamps fall between
`path[i].at` and `path[i+1].at` are listed under step `i`. That join is best
effort; a tool call outside any step window is shown under "between steps"
(`design.md` §7, `decisions.md` ADR-006).

### 10.3 Why every judged edge needs a judgement

If the model only had to attest the edge it wants to take, forgetting the edge
that would have blocked it would look identical to that edge being false. Making
every judged edge explicit turns an omission into `PLAN_GRAPH_JUDGEMENT_REQUIRED`
and puts the false claims in the record too.

## 11. Validation

One pure function. Input: a graph object and a context of
`{ maxNodes, maxEdges, workspaceRoot, existingGraph? }`. Output:
`{ graph, problems }`, where `problems` is ordered by node then edge then field
and each problem is `{ path, code, detail }`.

`path` is a JSON pointer into the submitted object, e.g.
`/nodes/2/tools/5` or `/edges/0/condition/path`.

Problem codes:

| `code` | Trigger | `detail` example |
| --- | --- | --- |
| `not_object` | The graph, a node or an edge is not a plain object. | `"node must be an object"` |
| `unknown_key` | A key not in the schema. | `"unknown key \"colour\" in node"` |
| `missing` | A required field is absent. | `"node.kind is required"` |
| `type` | Wrong JSON type. | `"position.x must be an integer"` |
| `length` | Outside the declared range. | `"instruction is 2410 characters; the limit is 2000"` |
| `pattern` | Fails the declared regex. | `"node id \"Cut A\" must match ^[a-z][a-z0-9-]{0,31}$"` |
| `duplicate_id` | Two nodes, two edges or two tags share a value. | `"node id \"suite\" appears twice"` |
| `unknown_endpoint` | `from` or `to` names no node. | `"edge e4.to \"shipp\" is not a node"` |
| `self_edge` | `from === to` on a non-`always` edge. | `"edge e4 is a success self-edge"` |
| `duplicate_edge_kind` | A second `success`, `failure` or `always` leaves one node. | `"node \"suite\" has two success edges: e3, e8"` |
| `condition_required` | `predicate` without `condition`. | `"edge e3 is a predicate and needs a condition"` |
| `condition_forbidden` | `condition` on a non-`predicate` edge. | `"edge e5 is always and must not carry a condition"` |
| `label_required` | `option` without `label`. | `"edge e6 is an option and needs a label"` |
| `label_forbidden` | `label` on a non-`option` edge. | `"edge e7 is success and must not carry a label"` |
| `option_outside_decide` | An `option` edge leaves a non-`decide` node. | `"edge e6 leaves \"suite\" (check), which cannot have options"` |
| `decide_shape` | A `decide` node has fewer than 2 or more than 8 options, or any non-`option` edge. | `"node \"pick\" (decide) has 1 option; it needs 2 to 8"` |
| `no_start` | No node has in-degree zero. | `"every node has an incoming edge; one node must start the graph"` |
| `multiple_starts` | More than one node has in-degree zero. | `"inventory and notify both have no incoming edge"` |
| `unreachable` | A node cannot be reached from the start node. | `"node \"notify\" is unreachable from \"inventory\""` |
| `too_many_nodes` | Beyond `maxNodes`. | `"84 nodes; the limit is 80"` |
| `too_many_edges` | Beyond `maxEdges`. | `"163 edges; the limit is 160"` |
| `path_outside_workspace` | A `condition.path` resolves outside the session working directory, is absolute, or contains `..`. | `"condition path \"../secrets\" leaves the workspace"` |

Every problem is reported. The tool does not stop at the first, because a single
corrected resubmit is cheaper for the model than five.

## 12. Transitions

### 12.1 Candidate edges by outcome

The cursor node is `c`, the outcome is `o`. Candidate kinds are considered in the
order shown and the **first kind with an eligible edge wins**; edges of later kinds
are not considered. A `predicate` edge is eligible only when its condition
evaluates true; `success`, `failure` and `always` edges are always eligible.

| `o` | Candidate kinds, in order | Notes |
| --- | --- | --- |
| `success` | `predicate` (true) → `success` → `always` | `predicate` before `success` because a guarded exit is more specific than an unguarded one. A false predicate falls through to `success`, then `always`. |
| `failure` | `failure` → `always` | A failure edge outranks the unconditional exit. |
| `skipped` | `always` | Only `always`. Skipping is not success; a `skipped` advance that would have to take a `success` edge is refused rather than silently recorded as success. |
| `blocked` | none | No move (`§10.1`). |
| `abort` | none | No move (`§10.1`). |

Special case — `c.kind === "decide"`. All of its edges are `option`
(`§5`), so the table above produces no candidates. Instead:

- `o` must be `success`; `failure`, `skipped`, `blocked` and `abort` behave as
  usual except that `failure`/`skipped` find no candidate (see 12.2).
- `to` is required for `success`. The taken edge is the `option` edge whose `to`
  equals `to`. No other edge is considered. `to` is not accepted for `failure`,
  `skipped`, `blocked` or `abort`, which cannot take an `option` edge.

### 12.2 No eligible edge

"No eligible edge" means the cursor node has **no outgoing edge of any candidate
kind at all** — not that a predicate evaluated false. A node whose only exits are
`predicate` edges that all evaluate false is the `PLAN_GRAPH_CONDITION_FALSE` case
in `§12.3`, not this one. A node with zero outgoing edges has no candidates and
falls here.

| `o` | Result |
| --- | --- |
| `success` | `status: "completed"`, `cursor: null`, `finishedAt` set, and one step appended: `node` is the cursor node, `outcome: "success"`, `via` is the edge the run arrived on (unchanged from the previous step), `evidence` is whatever the call carried. `moved: null`, `message` names completion. |
| `failure` | `status: "failed"`, `cursor: null`, `finishedAt` set, one step recorded. |
| `skipped` | Refused: `ok: false`, `code: "PLAN_GRAPH_NO_ELIGIBLE_EDGE"`. Nothing moves. |
| `blocked` | Not applicable: no edge is sought. |
| `abort` | Not applicable. |

### 12.3 Ambiguity and refusals inside a successful evaluation

| Situation | Result |
| --- | --- |
| More than one `predicate` edge evaluates true | Refused: `PLAN_GRAPH_AMBIGUOUS_EDGE`, `details.edgeIds` lists them. Nothing moves, no step recorded. |
| Every `predicate` edge evaluates false, and a `success` or `always` edge exists | The `success`, then `always`, edge is taken (`§12.1`). No error. |
| Every `predicate` edge evaluates false and no `success` or `always` edge exists | Refused: `PLAN_GRAPH_CONDITION_FALSE`, `details` names one false edge with its `check`, `path` and `observed`. Nothing moves. |
| `to` is given and matches no option edge | `PLAN_GRAPH_CHOICE_REQUIRED`, `details.targets` lists the option targets (`§17.1`). Nothing moves. |
| The cursor node has judged predicate edges and one has no judgement | `PLAN_GRAPH_JUDGEMENT_REQUIRED` (`§6.2`). |
| The cursor node is `human` | `PLAN_GRAPH_HUMAN_GATE` (`§14`). |

A refusal never writes: `revision`, `seq`, `path` and `status` are unchanged.

### 12.4 `run.status` transitions

```mermaid
stateDiagram-v2
  [*] --> review: submit accepted
  review --> review: reject
  review --> running: approve
  running --> blocked: advance blocked
  blocked --> running: advance resumes
  running --> completed: success with no exit
  running --> failed: failure with no exit
  running --> aborted: abort
  blocked --> aborted: abort
  completed --> [*]
  failed --> [*]
  aborted --> [*]
```

No other transition exists. In particular a `completed` graph is never resumed: a
new run is a new `submit`, which creates revision N+1 with a cleared `run`
(`§7` step 3).

## 13. Conditions: what the host checks and what it takes on faith

### 13.1 The two tiers

| Tier | Who decides | What is recorded | What it proves |
| --- | --- | --- | --- |
| `host` / `path_exists` | The host, by `fs.stat` at advance time | `holds` plus `observed: "file" \| "directory" \| "missing"` | That a path existed when the advance happened. Nothing about whether it should. |
| `host` / `path_missing` | The host | Same | That the path did not exist then. |
| `judged` | The model | The note verbatim, in `attestation` | That the model claimed it, in those words, at that time. |

### 13.2 What neither tier proves

Three consequences the implementation must not soften:

1. A `check` node's `success` edge is a model claim even when the node's
   instruction says "run the suite". The host does not read exit codes. If a
   graph needs a suite gate the host can enforce it must use a path marker, which
   the check node creates (`use-cases.md` case 1).
2. `path_exists` says nothing about content. A marker file that is written before
   the suite instead of after defeats the gate. That is an authoring mistake the
   host cannot detect; the overlay shows the resolved path on the edge so the
   mistake is visible at review time.
3. A judged predicate with `holds: true` is never "verified" anywhere. The overlay
   labels it attested. `design.md` §3 states the same limit; the two documents
   must not drift on this point.

## 14. The human gate

A `human` node blocks the model in three ways:

1. `plan_graph_advance` fails with `PLAN_GRAPH_HUMAN_GATE` before any validation
   of the move. The result tells the model to state what it needs and stop.
2. The node's `tools` list is enforced by the guard like any other node's. A
   `human` node with `"tools": []` therefore leaves the model able to call only
   the four `plan_graph_*` tools and `ask_user_question`.
3. Only the panel's `approve` releases it, and the recorded step carries
   `by: "user"`.

Release requirements: `run.status === "running"`, the cursor's kind is `human`,
and the panel passes `node` equal to the cursor. The release performs the `success`
transition of `§12` and stores the optional `note` as the step's
`evidence.note`. The note is injected into the agent together with the new node,
so the model learns the gate cleared and why. A surface learns that the cursor is
a gate from `state.cursorKind` (`§16`), not by loading the graph and reading
`nodes`.

The first step after an approved review is also `by: "user"`, because a human
authorised it.

## 15. The tool guard

Registered with `ctx.tools.guard()` on the agent's context — a synchronous check
that runs before the call. It denies when **all** of these hold:

1. The session holds a guard cache entry, which exists only while the mode is
   active (`plangraph` projection `active: true`) and the attached graph's
   `run.status` is `"running"` or `"blocked"` — the two statuses that have a
   cursor. `/graphy off` clears the entry synchronously in the command handler,
   so the guard stops enforcing on the next tool call (`§20.1`). A `blocked` run
   keeps its cursor (`§10.1`), so the same node's allowlist still applies; the
   model escapes the node by advancing, and `plan_graph_advance` is never
   blocked.
2. `run.cursor` is a node in the graph.
3. The node's `tools` is an array (`null` means unrestricted, and allows
   everything).
4. The called tool is not in that array and not in the never-blocked set.

Never blocked, in every state:

```
plan_graph_submit  plan_graph_read  plan_graph_edit  plan_graph_advance  ask_user_question
```

plus every name in the host config `guardAllow` (default `[]`). Nothing else is
exempt. A graph that wants `bash` must list it.

Denial text, tool list non-empty (one line, no trailing newline):

```
plan-graph: the cursor is on node "cut-a" (task), which does not allow "bash". Allowed tools here: read_file, edit_file. Finish this node with an allowed tool, or call plan_graph_advance.
```

Denial text, node allows nothing:

```
plan-graph: the cursor is on node "pick-target" (decide), which allows no tools. Call plan_graph_advance with to and the chosen option.
```

The message names the node id, its kind, the refused tool, the allowed set, and
the next call. It is English and is not localised, matching the host's
error-surface policy (the built-in plan index states its errors the same way).

Advisory mode — `graph.meta.enforcement === "advisory"`, or host config
`advisory: true`:

- The guard denies nothing.
- Each would-be denial is appended to the current step's `violations` (up to 20)
  with the tool name and timestamp.
- The next `plan_graph_advance` result carries `advisory: true` and
  `violations: n`, so the model is told, one step late, that it went outside the
  node.
- The overlay draws the node with an "outside allowlist" marker.

Advisory mode exists so a badly authored allowlist can be diagnosed instead of
blocking the work. It is per-graph, so one graph can be strict while another is
being repaired.

## 16. The panel service (`ctx.remote.plangraph`)

The only browser-to-host crossing. Host methods, all returning the envelope of
`§17`:

| Method | Params | Result payload | Notes |
| --- | --- | --- | --- |
| `list` | `{}` | `{ dir, graphs: [{ id, title, revision, nodeCount, edgeCount, updatedAt, lastStatus }] }` | Reads `index.json`, rebuilds it from files when it disagrees. |
| `load` | `{ graphId }` | `{ graph }` | The full graph including `run`. |
| `save` | `{ graphId, baseRevision, graph }` | `{ revision }` | Whole-graph user edit from the overlay. Validates like `submit`; keeps the existing `run`; applies the mid-run restrictions of `§9`; sets `run.editedAt` and increments `run.editCount` when running or blocked. |
| `submit` | `{ graph }` | `{ graphId, revision, start }` | The user-authored path with no model involvement. Same rules as `§7`. Sets `run.status: "review"`, cursor `null`. |
| `approve` | `{ graphId, baseRevision, node?, note? }` | `{ status, cursor }` | Two behaviours by state: with `run.status === "review"` it approves and starts the run at the start node; while running with a `human` cursor it releases that gate (`§14`, `node` required). Requires `baseRevision` equal to the file's revision. |
| `reject` | `{ graphId, baseRevision, note? }` | `{ reviewRounds }` | "Keep planning". Requires `run.status === "review"`. Keeps the status, increments `reviewRounds`, injects `note` (1..1000) into the agent. |
| `state` | `{ graphId? }` | `{ attached, graphId, title, status, cursor, cursorKind, seq, revision, mode, nodeCount }` | The cheap read a surface uses. Never returns `nodes` or `edges`. `cursorKind` is `string \| null`: the `kind` of the cursor node (`task` \| `check` \| `decide` \| `delegate` \| `human`), and `null` exactly when `cursor` is `null`. `mode` is the **effective** `Mode`: `meta.enforcement` after the host override of `§18` is applied, so a graph whose file says `"enforce"` reports `"advisory"` on a host configured with `advisory: true`. |
| `discard` | `{ graphId }` | `{ graphId, hadRun, status }` | Deletes the file. Refuses `PLAN_GRAPH_RUN_ACTIVE` while the run is running or blocked, `PLAN_GRAPH_NOT_FOUND` for an empty id or an id with no file, and `PLAN_GRAPH_STORE_WRITE` when the unlink fails; a graph attached to this session is detached first. `hadRun` is true when the deleted graph carried a finished run, and the notice says which history went with it. Named `discard`, not `remove`, because the gateway turns every method into an accessor on its `RemoteNamespaceService` and that class already defines `remove(kind, method, token)`. |
| `glance` | `{ graphId? }` | `{ graphId, status }` | The composer switch's one-line read: an id and a run status, never `nodes`, `edges` or a title. The only method that does not fail — no session, no attached graph, and an id that names no file all answer `{ok: true}` with `status: null` and a sentence saying which, because its caller draws a word of status and cannot repair a refusal. |
| `expand` | `{ phrase?, title?, kind? }` | `{ node: { title, instruction, acceptance } }` | One small model call that turns a rough note into a whole step. Requires either `phrase` or `title`; `phrase` is at most 2000 characters. `kind` selects the sentence the prompt gives the model (`task` \| `check` \| `decide` \| `delegate` \| `human`) and defaults to `task`. Writes nothing: the caller holds the result as an undo step. Refuses `PLAN_GRAPH_INVALID` for a missing or oversized note and `PLAN_GRAPH_NO_MODEL` when no model is selected or the reply cannot be parsed. |
| `frame` | `{ goal?, start?, expectedResult?, title? }` | `{ framing: { start, expectedResult } }` | The same call for the plan's framing. The material is `goal` when given, otherwise the two fields being drafted, otherwise the plan title. Values over 400 characters are trimmed rather than refused. Writes nothing. |

Eleven methods in one seam, and nothing else crosses. `discard` and `glance` arrived after the first nine and are additive in the sense of `§1` rule 1: a client that ignores them loses a delete button and a status line, and nothing it already relied on changes. The full list is `lib/panel.js`'s `METHODS`, and the seam is pinned in both directions by `tests/docs-seam.mjs`.

`expand` and `frame` are the only methods that can consume model quota, so they
are also the only ones that read `ctx.llm` at all. Both return
`PLAN_GRAPH_NO_MODEL` with `details.reason` set to `no-provider`, `no-llm`,
`model-failed`, `model-empty`, `unparsable`, or `empty`, and neither ever falls
back to a different provider — choosing a different model to write somebody's
plan is not a decision a plugin should make for them. Neither method needs
`graphId`: `expand` is a pure text transform and touches no store, which is why
it works in a session that has never submitted anything.

`cursorKind` is **additive**, in the sense of `§1` rule 1. A client written
against the earlier payload keeps working unchanged, because every field it read
is still there and still means the same thing; a client that ignores
`cursorKind` simply has no release control and behaves as it did before. A client
must not read absence as "this is not a gate": on a host that does not send the
field, the only safe fallback is to offer no release control at all. The failure
mode of the fallback is a missing button that `approve` would have honoured; the
failure mode of guessing is a button on every node that returns
`PLAN_GRAPH_HUMAN_GATE` on all but the `human` ones.

The field exists because `cursor` is a node id and a kind cannot be recovered
from it. Without `cursorKind`, a surface would have to call `load` — which
returns `nodes` and `edges`, the two things `state` exists to avoid — on every
frame to learn whether the cursor is a gate, and a control that guessed instead
would show a release button on every node (`§14`).

`save`, `approve` and `reject` all require `baseRevision`, because each one
writes a whole graph computed from what the caller read a moment earlier: a save
rebuilds the document, approval starts the run, and rejection records the round.
A stale `baseRevision` fails with `PLAN_GRAPH_STALE_REVISION` and writes nothing;
the overlay reloads.

The comparison happens **inside the write**, not between an earlier read and this
call. `GraphStore.write(graph, { expect })` re-reads the revision while holding a
per-store mutex, so a write that landed during the caller's own work cannot be
overwritten. This is not decoration: two saves that both read revision 1 both
answered `{ok: true, revision: 2}` and only one title survived, which made the
loser's message a false report rather than a missing one. `expect: 0` means "I
believe there is no file yet", which is how `submit` avoids creating a graph twice
when two submits race for the same id.

## 17. Result envelope and error codes

Every tool result and every panel method returns:

```json
{ "ok": true, "message": "…", "...": "payload fields" }
```

or

```json
{ "ok": false, "code": "PLAN_GRAPH_HUMAN_GATE", "message": "…", "details": { "nodeId": "ship" } }
```

A refusal that the model can fix with another call is a **successful tool call
carrying `ok: false`**, not a thrown tool error, so the model reliably sees
`code`, `message` and every `details` field. A thrown error is reserved for an
unexpected fault in the plugin itself.

### 17.1 Codes and exact user-facing text

Templates use `{name}` for substitution. The text is what the tool result and a
surface show; it is English and not localised.

| `code` | When | `message` |
| --- | --- | --- |
| `PLAN_GRAPH_INVALID` | Validation found problems | `The plan has {count} problems. Fix them, then save or approve it.` when the count is 1: `The plan has 1 problem. Fix it, then save or approve it.` Both followed by one `{path} [{code}] {detail}` line per problem |
| `PLAN_GRAPH_NOT_FOUND` | No attached graph, or the requested id has no file | `No plan graph "{graphId}" in {dir}. Nothing was changed.` |
| `PLAN_GRAPH_NO_START` | `approve` over a graph with no single start node (no nodes, a cycle, or several roots) | One of three sentences, chosen by `details`: `This plan has no steps, so the run has nothing to start on. Add a step, then approve again. Nothing was changed.` — `Every step in this plan has an incoming edge, so there is nowhere to start. Break the loop into the first step, then approve again. Nothing was changed.` — `The run cannot tell where to start: {roots} have no incoming edge. Leave exactly one step without one, then approve again. Nothing was changed.` |
| `PLAN_GRAPH_NOT_RUNNING` | Advance outside a running run | `The plan graph is not running (status {status}). Ask the user to approve it, then call plan_graph_read.` |
| `PLAN_GRAPH_STALE_REVISION` | `baseRevision` is not the current revision, or the write lost a race with another writer | `Revision {baseRevision} is no longer current; the graph is at revision {revision}. Call plan_graph_read, then reapply the change.` Two other sentences exist for the same code: a save that named no base revision is told so, and one whose base revision is not a number is told that. |
| `PLAN_GRAPH_NO_ELIGIBLE_EDGE` | No candidate edge, and the outcome cannot finish the run | `Node "{nodeId}" has no {outcome} exit. {detail} The run did not move.` |
| `PLAN_GRAPH_CONDITION_FALSE` | A host predicate is false and nothing else is eligible | `Edge "{edgeId}" needs {check} on {path}, which is {observed}. The run did not move.` |
| `PLAN_GRAPH_JUDGEMENT_REQUIRED` | A judged predicate edge has no judgement, or `holds: true` with a short note | `Edge "{edgeId}" is a judged condition and needs a judgement. Pass judgements: [{ edgeId: "{edgeId}", holds: true, note: "<at least 20 characters>" }] or holds: false.` |
| `PLAN_GRAPH_AMBIGUOUS_EDGE` | Two predicate edges are true | `Two predicate exits from "{nodeId}" are true ({edgeIds}). Mark all but one hold: false. The run did not move.` |
| `PLAN_GRAPH_CHOICE_REQUIRED` | A `success` advance out of a `decide` node with `to` absent, or `to` naming no option target | `Node "{nodeId}" is a decision. Pass to: one of {targets}.` |
| `PLAN_GRAPH_HUMAN_GATE` | Advance out of a `human` node | `Node "{nodeId}" is a human gate; only the user releases it. Say what you need and stop. You will be told when it clears.` |
| `PLAN_GRAPH_LOCKED` | A mid-run edit would remove the cursor node or the arrival edge, patch the cursor node's `tools` or `kind`, or release names the wrong node | `Cannot {operation} "{target}": {reason} Nothing was written.` |
| `PLAN_GRAPH_BUSY` | Submit over a graph whose run is running or blocked | `Graph "{graphId}" has a run in progress (status {status}). Finish it, or submit under a different id.` |
| `PLAN_GRAPH_RUN_TOO_LONG` | `run.seq` reached `maxRunSeq` | `The run reached {maxRunSeq} steps at node "{nodeId}". Edit the graph to break the loop, or abort.` |
| `PLAN_GRAPH_STORE_WRITE` | A file write failed | `Could not write {path} ({reason}). The previous graph is intact and the run state is unchanged.` |
| `PLAN_GRAPH_NO_SESSION` | No session or no working directory | `No workspace session: the plan graph needs a session with a working directory.` |
| `PLAN_GRAPH_NO_MODEL` | A small model call was needed and none could produce text | One sentence per reason, chosen by `details.reason`; see the paragraph after this table |
| `PLAN_GRAPH_RUN_ACTIVE` | `discard` over a graph whose run is running or blocked | `Graph "{graphId}" is {status}, so it cannot be deleted. Finish the run, or stop it first.` |

`details` keys per code: `INVALID` → `problems[]`; `NOT_FOUND` → `graphId`,
`dir`; `NOT_RUNNING` → `status`; `NO_START` → `graphId`, `nodeCount`, `roots[]`; `STALE_REVISION` → `baseRevision`, `revision`;
`NO_ELIGIBLE_EDGE` → `nodeId`, `outcome`, `eligible[]`;
`CONDITION_FALSE` → `edgeId`, `check`, `path`, `observed`; `JUDGEMENT_REQUIRED` →
`edgeId`; `AMBIGUOUS_EDGE` → `nodeId`, `edgeIds[]`; `CHOICE_REQUIRED` → `nodeId`,
`targets[]`; `HUMAN_GATE` → `nodeId`; `LOCKED` → `operation`, `target`, `reason`;
`BUSY` → `graphId`, `status`; `RUN_TOO_LONG` → `nodeId`, `maxRunSeq`;
`STORE_WRITE` → `path`, `reason`; `RUN_ACTIVE` → `graphId`, `status`;
`NO_SESSION` → none; `NO_MODEL` → `reason`, one of `no-llm`, `no-provider`,
`model-failed`, `model-empty`, `unparsable`, `empty`.

`PLAN_GRAPH_NO_MODEL` carries a different sentence per `reason` rather than one
sentence for all six, because "no usable model reply" covered six situations and
told the reader nothing: `no-llm` means this host never exposed the model service,
`no-provider` means none is selected for the session, and the other four mean a
call was made and came back wrong, so only those four are worth retrying.

`PLAN_GRAPH_CONDITION_FALSE` is only reachable when the failing predicate is the
sole candidate. When a `success` or `always` edge also exists it is taken and no
error is raised; the step's `moved.kind` shows which edge won.

### 17.2 Codes the editor raises without asking the host

Three refusals never leave the browser: the canvas can see that a step cannot be
added, that a connection cannot be added, and that a step cannot become a
decision, all before a save is worth attempting. They carry the same
`PLAN_GRAPH_` prefix and the same `error.*` locale keys as the eighteen above,
which is the point — one vocabulary for one kind of answer — but they are not
in §17.1 because no tool result ever contains them. A reader who greps for a
code and finds nothing here now gets a sentence instead of nothing.

| `code` | When | `message` |
| --- | --- | --- |
| `PLAN_GRAPH_TOO_MANY_NODES` | Add node pressed at `maxNodes` (also a §11 problem code) | `This plan already has {count} steps, which is the limit. Delete one to add another.` |
| `PLAN_GRAPH_TOO_MANY_EDGES` | A connection drawn at `maxEdges` | `This plan already has {count} connections, which is the limit. Delete one to add another.` |
| `PLAN_GRAPH_DECIDE_NEEDS_BRANCHES` | A step turned into a decision with fewer than two exits | `A decision needs at least two branches. Add them first.` |

Two of the three mirror a rule the engine also holds — `too_many_nodes` and
`too_many_edges` are validation problem codes in §11 — so the editor refusing
early is convenience, not authority. The third is a rule only the editor holds:
`lib/graph.js` permits a `decide` node with one exit and lets `advance` refuse it
later, while the canvas will not let you create one in the first place. That
asymmetry is deliberate: a graph loaded from a file keeps its shape, and a
person editing on the canvas is stopped at the moment the mistake is one press
old rather than at the next save.

## 18. Limits

| Name | Default | Config key | Hard ceiling |
| --- | --- | --- | --- |
| Nodes per graph | 80 | `maxNodes` | 200 |
| Edges per graph | 160 | `maxEdges` | 400 |
| Run steps | 400 | `maxRunSeq` | 2000 |
| Ops per edit | 40 | — | 40 |
| Judgements per advance | 8 | — | 8 |
| Options per decide node | 8 | — | 8 |
| Revision snapshots kept | 20 | `revisionHistory` | 100 |
| Violations per step | 20 | — | 20 |

A config value above the hard ceiling is clamped at plugin load with one warning
line, not rejected: a user who typed `maxNodes: 500` gets 200 and a log line
saying so.

Host config, complete (`export const Config` validates this object and rejects
unknown keys):

| Key | Type | Default | Effect |
| --- | --- | --- | --- |
| `storageDir` | string | `.dsh/plan-graph` | Relative to the session working directory. The store refuses a resolved path that leaves the workspace root. |
| `maxNodes` | integer | `80` | Per graph. Clamped to 200. |
| `maxEdges` | integer | `160` | Per graph. Clamped to 400. |
| `maxRunSeq` | integer | `400` | Run steps per run. Clamped to 2000. |
| `revisionHistory` | integer | `20` | Snapshots kept per graph. Clamped to 100. |
| `advisory` | boolean | `false` | Forces `meta.enforcement: "advisory"` on every graph. |
| `guardAllow` | string[] | `[]` | Extra tool names the guard never denies, on top of the five built-ins. |

The command name is not a config key. The projection fold matches the literal
string `graphy` (the pattern the built-in plan mode uses for `plan`), and a
projection cannot read plugin config, so a
configured name would register a command whose runs no fold recognises: the mode
would never mount. `plugins/workflow-kit` exposes a `commandName`, and that is why
this document says so out loud rather than leaving it to be discovered.

## 19. Files and revisions

```
<cwd>/.dsh/plan-graph/
  index.json                  cache of { version, dir, graphs[] }; shape below
  <id>.json                   one PlanGraph, pretty-printed with 2 spaces
  revisions/<id>/r<N>.json    the graph as it was at revision N
  revisions/<id>/.keep        keeps an empty directory out of git's way
```

| Rule | Detail |
| --- | --- |
| Path safety | `<id>` matches `^[a-z][a-z0-9-]{0,47}$`, so it cannot contain `/`, `\`, `..` or a drive letter. The store additionally refuses any resolved path outside `<cwd>/.dsh/plan-graph`. |
| Atomic write | Write `<id>.json.tmp`, `fsync` where the platform allows it, then rename over `<id>.json`. One retry after 50 ms. A failed rename leaves the old file. |
| Conditional write | `GraphStore.write(graph, { expect })` re-reads the revision of the file it is about to replace **inside** a per-store mutex, and answers `{ stored: false, actual }` rather than writing when it moved. `expect` is the revision the caller read; `expect: 0` means "I believe there is no file yet". `save`, `approve`, `reject` and `submit` pass it, so a read-then-write cannot lose a concurrent edit. The mutex serialises one store instance: two DSH processes on one workspace are not covered by it, and the file stays the truth for them. |
| Snapshot order | Snapshot first, then the live file. A failed snapshot is logged and does not block the write: the live file is the contract, the snapshot is history. |
| Snapshot pruning | After a successful write, keep the 20 highest `N` in `revisions/<id>/`; delete lower ones by ascending `N`. |
| `revision` vs `run.seq` | `revision` counts authoring writes (`submit`, `edit`, `save`); `run.seq` counts execution steps. A 30-step run on an unedited graph is revision 1, seq 30. |
| Rebuild | Rebuild `index.json` by reading each graph's `id`, `title`, `revision`, `nodes.length`, `edges.length`, `updatedAt` and `run?.status ?? null` when it is missing, when its entry count disagrees with the number of `*.json` files beside it, when any graph file is newer than `index.json`, or when a file and the index share a timestamp and their summaries differ. The last two follow from the write order above: the graph file is renamed first and the index is rewritten second, so a graph newer than the index means the process died between the two and the entry describes an older revision. Equal timestamps are not evidence either way, so a tied file is read and compared; a tie that agrees is left alone, because a coarse-timestamp filesystem would otherwise rebuild on every call. |
| Delete | Deleting a graph deletes `<id>.json` and `revisions/<id>/`. `index.json` is rewritten. There is no undo; the snapshot history is what makes that acceptable. |
| Abandoned temps | A `*.json.tmp` file is swept away once it is a minute old. `atomicWrite` unlinks its own temp on any failure it sees, so a survivor means the process died between `open` and `rename`; a younger one may be another session's live write and is left alone. Sweeping is a courtesy and never fails a caller. |
| Unknown fields | A file written by a newer 0.1.x keeps its unknown fields in memory and writes them back unchanged. Dropping them would silently lose data on a downgrade. |

`index.json` shape:

```json
{
  "version": 1,
  "dir": ".dsh/plan-graph",
  "graphs": [
    { "id": "migrate-auth", "title": "Migrate auth to the new token format", "revision": 3, "nodeCount": 7, "edgeCount": 8, "updatedAt": "2026-11-27T10:02:11.000Z", "lastStatus": "completed" }
  ]
}
```

## 20. The session projection

Key `plangraph`, owned by this plugin, registered through
`ctx.sessionProjections` the way `plan` is.

```json
{ "active": true, "graphId": "migrate-auth", "touch": 4 }
```

`stateVersion: 1`. The fold is pure and synchronous, and returns the same state
reference for any event it ignores.

| Event | Condition | Effect |
| --- | --- | --- |
| `command/run` | `name === "graphy"` and the first whitespace-separated word of `args` is `off` | `{ ...state, active: false }` |
| `command/run` | `name === "graphy"` and the first word of `args` is `open`, with a second word `<id>` | `{ active: true, graphId: "<id>", touch: touch + 1 }` |
| `command/run` | `name === "graphy"` and any other argument, including none | `{ ...state, active: true }` |
| `tool/call` | `name === "plan_graph_submit"` and `arguments.graph` is an object | `{ active: true, graphId: <graph.id or derived slug>, touch: touch + 1 }` |
| `tool/call` | `name` is `plan_graph_edit` or `plan_graph_advance` | `{ ...state, touch: touch + 1 }` |
| anything else | — | the same reference |

### 20.1 Command surface

The fold below uses only `command/run` (and its `args`) plus this plugin's own
`tool/call` arguments. It does not read `command/done` or any tool result.
That is a deliberate reduction, not a claim that those events are unreadable:
`@deepseek-ai/dsh-plan-mode` reads `command/done` and commits a command only when
`kind === "success"`, which is the
two-phase pattern this design chose not to copy *(judgement)*. The reason it is
not needed here: enforcement is not the projection's job. The command handler
clears the session's guard cache synchronously in the same call, and the surfaces
reads progress from the file through `state`, so the projection is a mount
trigger and nothing hangs on it succeeding.

| Command | Effect | Why it is not a refusal |
| --- | --- | --- |
| `/graphy` | Enters the mode. The result prints the five verbs and the id list; the overlay is raised by the client when a plan arrives in `review` or `blocked`, not by this command. | Nothing to refuse. |
| `/graphy open <id>` | Enters the mode and attaches `<id>`. A missing file is reported in the command result; `load` then returns `PLAN_GRAPH_NOT_FOUND` and the overlay renders the error state. | A missing file is a normal state: the graph may have been deleted in another session, or `/graphy open` may name a graph that was never submitted. The fold has no file access, so it cannot tell "missing" from "not written yet"; the overlay must render that state anyway, and `list` sits in the same overlay to recover. |
| `/graphy list` | Enters the mode and prints the stored plans with their ids. The overlay is not opened by the command. | Same as above. |
| `/graphy off` | Detaches the mode: `active: false`, the `plangraph:policy` section stops rendering, the guard stops enforcing, the switch turns off and the Plan tab empties. The graph file and its `run` are untouched. If a run is `running` or `blocked`, the command result names the cursor node and says the run will resume where it stopped. | This is the case that forced the rule. A refusal would flip `active` to false anyway, because `command/run` is logged and folded before any handler runs, and the model would then be working under no policy section while the guard still denied tools. Detaching is what the user asked for and is honest about what it does. |
| `/graphy off --force` | Same detach, plus an `abort` step is written to the run (`outcome: "abort"`, `status: "aborted"`, `cursor: null`, `finishedAt`), and the step's `evidence.note` is `"Detached with /graphy off --force."` | The abort is a file write by the command handler, not a projection event, so the fold needs no rule for `--force`. |

`/graphy off` never deletes a file and never requires `baseRevision`. The only way
to lose a run is `--force`, which records that it was lost.

Because the fold never reads a result, three consequences are accepted rather
than fixed:

1. A failed `plan_graph_submit` still sets `graphId`. The surfaces mount, `load`
   returns `PLAN_GRAPH_NOT_FOUND`, and they render nothing. The next successful
   submit or `/graphy open` corrects it.
2. `touch` increments on a failed advance too. `touch` only says "refetch", and a
   refetch after a failed advance returns the same state. It is a counter, not a
   claim.
3. The projection never carries `cursor`, `status` or `seq`. Those live in the
   file and reach the browser through `state`/`load`. The wire value is small
   because it is re-serialised on every session frame.

What the projection does *not* do is why `design.md` §7 lists three layers rather
than one: attachment is a session fact, progress is a file fact, and the guard is
a process fact. Mixing them is how a plugin ends up with a counter the host does
not own.

## 21. Changes from `concepts_brief.md`

The brief was a draft; this is the contract. `design.md` §13 carries the same
table, so a reader who checks one against the other finds them identical.

| Brief | Frozen | Why |
| --- | --- | --- |
| Edge kinds `on_success`, `on_failure` | `success`, `failure` | Same meaning, shorter, and they read as outcomes of the advance call, which they are |
| Conditional edge `predicate{text}` | `predicate` edge with `condition.tier: "host" \| "judged"` | The split has to be explicit in the schema; a free-text predicate alone cannot be evaluated by the host |
| Tools `plan_submit`, `plan_advance`, `plan_graph_get`, `plan_edit` | `plan_graph_submit`, `plan_graph_advance`, `plan_graph_read`, `plan_graph_edit` | One prefix for the four; `read` is what it does (it does not get a node) |
| "No cycle unless explicitly allowed by a back edge" | Cycles allowed; bounded by `run.seq ≤ maxRunSeq` | A retry loop needs no extra field, and a step cap is a refusal the user can see |
| `human` node resumes by "a note or approval" | Only the panel service can release a `human` node | Otherwise a model could self-approve its own pause point and the gate would be decorative |

Three additions the brief did not have, recorded here because they are part of the
frozen shape:

- `return` semantics: `success` or `failure` with no eligible edge finishes the
  run rather than refusing (`§12.2`). The brief left this open.
- `run.reviewRounds` and `reject` as a first-class panel method. "Keep planning"
  needed a home in the file, or the count of times a plan was sent back would live
  only in the transcript.
- `meta.tags` and `index.json`, so `/graphy list` and the repo-level recipe case
  (`use-cases.md` case 5) do not need to open every graph to show a list.
