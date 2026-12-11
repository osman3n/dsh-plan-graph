# Graphy Planner — design

Status: current, and it moves with the code. This document carries the argument;
`protocol.md` is the wire contract (frozen for 0.2.0, additive since); `use-cases.md` is
the target; `decisions.md` records the choices that were not obvious. `tests/docs-surfaces.mjs`
compares the surface table below to the slots `client.js` actually registers.

The product and mode name is Graphy Planner, entered with `/graphy` and left with
`/graphy off`. Every internal identifier stays technical and is not renamed by
that decision: package `@osman3n/dsh-plan-graph`, directory `plugins/plan-graph`,
tools `plan_graph_submit` / `plan_graph_read` / `plan_graph_edit` /
`plan_graph_advance`, state directory `<cwd>/.dsh/plan-graph/`, projection key
`plangraph`. Where this document says "the graph" it means the file; where it says
"Graphy Planner" it means the mode a user turns on (`decisions.md` ADR-007).

Every claim about the host names the mechanism and the package that provides it. Where
a claim about plan mode is quoted below, its source is `@deepseek-ai/dsh-client-ui-plan`,
the package that is installed. A sentence marked *(judgement)* is my call, not a
measurement.

## 1. Intent, and why it is buildable now

Plan mode today produces a Markdown paragraph. `/plan` enters it, and the agent
leaves through `exit_plan_mode` with a plan that "starts with a heading"
(`@deepseek-ai/dsh-client-ui-plan`'s plan prompt). The review offers exactly two verbs:
`Approve` and `Keep planning`, in the same package.

We want the plan to be one object that exists before the run, is the progress
board during it, and remains the post-mortem and the next run's recipe after it.
Concretely: a JSON graph of nodes and edges, a cursor the host controls, four
model tools, a tool guard, a file store under the workspace, and an editor drawn
in an overlay.

The pieces that make this possible already exist in the profile:

| Capability | Evidence |
| --- | --- |
| Tools registered from a bundle as plain objects with JSON-Schema parameters and an `output.render` | `plugins/workflow-kit`, the definition of its `workflow_run` tool |
| A synchronous per-agent tool denial that cannot be reordered away | The host's `ctx.tools.guard(...)` contract |
| A prompt section rendered per request from live state | `ctx.systemPrompt.section(...)`, as ui-plan uses it |
| A replayable per-session wire value folded from the log | `ctx.sessionProjections`, as ui-plan's plan index uses it |
| A slash command with a text result | `plugins/workflow-kit`, the registration of its `/workflows` command |
| Slot registration, including `shell.overlay` and `conversation.view` | `ctx.slots.inject` / `ctx.slots.register`, as `client.js` uses them |
| A browser-to-host service over the Typert gateway | `plugins/workflow-kit`, its panel-service notes; `plugins/workflow-kit/lib/panel.js` |
| Installation as a bundle with no build step | `cordis.patch.yml`, and the absence of a `build` script |

None of these is new. What is new is putting the guard and a durable graph on the
same cursor, which is the only arrangement in which the picture can refuse
something *(judgement)*.

### Why this is a separate mode, not a change to plan mode

`@deepseek-ai/dsh-plan-mode` keeps working exactly as it does today. Graphy
Planner is a second mode with its own command (`/graphy`, exit `/graphy off`), its
own four `plan_graph_*` tools, its own prompt section (`plangraph:policy`), its own
projection key (`plangraph`) and its own state directory. Nothing in this plugin
reads or writes the `plan/mode` event, and nothing here patches `exit_plan_mode`.

The tempting alternative is to hook it: plan mode already ends with an approved
Markdown plan in hand, so a plugin could listen for the approval and compile that
Markdown into a graph. That was rejected because `exit_plan_mode` is a tool that
another package owns. Its parameter shape, its "plan must start with a heading"
rule, its two review verbs (`Approve`, `Keep planning`) and its prompt text are
another package's internal decisions — its prompt text, its heading rule, its
two verbs. A hook written against them is a
cross-package dependency on an unstable surface: it breaks silently, on a version
bump, in the one flow where a user has already invested in a plan.

The cost of not hooking is real and is stated as a loss: an existing Markdown plan
is not converted. A user who already has one either re-authors the graph or asks
the model to call `plan_graph_submit` with the plan in context. Everything this
plugin depends on instead — the synchronous tool guard, `ctx.systemPrompt.section`,
`the projection registry, slots — is a host API, which is the layer that is supposed
to be stable. The ADR is `decisions.md` ADR-005.

## 2. What a paragraph plan cannot express

The brief separates three failures. They are worth keeping separate because each
one needs a different mechanism, and fixing one does not touch the others.

| Failure | What it looks like today | Why prose cannot carry it | What fixes it |
| --- | --- | --- | --- |
| **Shape** | Step 4 only runs if step 3 passes; step 5 is a choice. The reader rebuilds that graph in their head. | Prose order is the only ordering prose has. Conditions become subordinate clauses, and clauses are not checkable. | Explicit edges with kinds and conditions; a cursor that walks them. |
| **Ownership** | You can approve or reject a whole document. | The only edit channel is "keep planning" plus feedback, which costs a model round trip to express "move this before that" *(judgement: the brief's claim, still true of `exit_plan_mode`)*. | An editor that writes node and edge operations at a known revision. |
| **Afterlife** | The plan is prose in a transcript. The run either followed it or did not, and nothing says which. | A transcript records what was said, not which gate was passed, in what order, with what evidence. | A file that survives the session, a run path with one record per advance, and revision history. |

The mapping to mechanisms is one-to-one enough to be a design rule:

- Shape is fixed by `edges[]` plus the transition rules in `protocol.md` §12.
- Ownership is fixed by `plan_graph_edit` and the overlay editor, both writing
  through the same validator.
- Afterlife is fixed by `<cwd>/.dsh/plan-graph/<id>.json` plus `run.path[]`.

A graph editor without a guard gives you shape and ownership and a document that
still does not govern the run. A guard without the editor gives you control over
a plan the user could not correct. Both halves are needed, which is the next
section.

## 3. The invariant

> The model must read the graph, and the host must be in a position to refuse a
> move the graph does not allow.

### Half A — the model reads the graph

Three surfaces feed the model from the same file, and nothing else feeds it:

1. The `plangraph:policy` prompt section renders the current node, its
   instruction, its acceptance line and its eligible exits, from the stored
   graph. It renders nothing while no graph is attached.
2. Every `plan_graph_advance` result returns the legal set: the new node with its
   instruction and tool list, and each eligible edge with its kind and condition.
3. `plan_graph_read` returns the whole graph plus the cursor.

What fails without it: two sources of truth. The model plans in prose, the file
says something else, and the first disagreement is unfixable because nothing
says which one the run followed. This is the failure mode of the brief's
approach A, and it is measurable — the graph's `run.path` would stop matching
what the model actually did, and the overlay's state colours would become
decoration.

### Half B — the host can refuse

Three refusals, all in the host process:

| Refusal | Where | What it stops |
| --- | --- | --- |
| Advance validation | `plan_graph_advance` handler | Entering a node no eligible edge reaches; taking a `predicate` edge whose condition is false when nothing else is eligible; advancing out of a `human` node without the user; moving after `run.seq` reaches `maxRunSeq`. |
| Human gate | same handler, `kind === "human"` | The model self-approving a pause point. Only the panel service can release it (`protocol.md` §14). |
| Tool guard | `ctx.tools.guard()` on the agent context | Calling tools the current node does not list, while a run is active (`running` or `blocked`). |

What fails without it: it is a suggestion with better typography. The brief's
approach B lists the same three, and this design is that approach.

### The honest limit of the invariant

The host enforces **legality**, not **truth**. It can refuse a move the graph does
not allow. It cannot prove the test suite passed, because it did not run it and
does not read exit codes out of the log.

What it does instead:

- A `predicate` edge with `tier: "host"` is evaluated by the host itself
  (`protocol.md` §13). Two checks are supported: `path_exists`, `path_missing`.
  Both are `fs.stat` calls against paths inside the workspace. These cannot be
  faked by a claim, only by creating the file.
- A `predicate` edge with `tier: "judged"` requires the model to supply a
  judgement with a note of at least 20 characters. The note is copied verbatim
  into `run.path[].attestation` and the reached step is marked attested in the
  overlay. This is a record of a claim, not a verification.
- A `check` node's `success` edge is the third case: the model's claim is
  recorded in `run.path[].evidence`, and nothing verifies it. That is exactly how
  a todo list behaves. The difference is that the claim is attached to a named
  node with a timestamp and is visible afterwards.

The design does not hide this gap, and does not paper over it with a
`verified: true` flag the host cannot earn. `use-cases.md` case 1 shows both the
attested version and the file-marker version of a suite gate.

## 4. Three approaches and what each buys

The brief compares three. The table adds the cost column it left implicit.

| | Guarantee over the run | Model friction | UI work | Failure mode | Ship *(judgement)* |
| --- | --- | --- | --- | --- | --- |
| **A. Soft projector** — graph compiles to text in the prompt | None. Conditions are prose the model may ignore. | None | Editor only | Agent drifts to step 6 while the UI highlights step 3, and no mechanism could have stopped it | Days |
| **B. Cursor machine plus guard** — durable graph, four tools, host-enforced transitions | Three refusals above; the run cannot take an edge the graph does not have | One extra tool call per node | Editor plus status surfaces | A wrong per-node allowlist blocks legal work and the agent argues with the guard | Weeks |
| **C. Node-per-subagent DAG** on the workflow engine | Strongest: the graph is the program | Low per node, high in aggregate | Orchestration view | A 12-node plan becomes 12 agents re-deriving context the parent already had; debugging means N transcripts | Weeks |

**Chosen: B, with A's rendering and C's `delegate` as a node kind, not an
executor.** B alone is unreadable to the model *only if* the prompt section is
missing — with the section it is the one place the next step can come from. A
alone is theatre. C earns its place only for nodes that are genuinely separable
(a research sweep, an independent review), and in v1 those are `delegate` nodes
whose instruction tells the model to call the existing workflow tools; the host
does not spawn anything (`protocol.md` §2, `decisions.md` ADR-008).

## 5. Data model

Four types, one run block. Full field rules and limits are in `protocol.md`
§3-§6; this is the shape.

```
PlanGraph { id, title, revision, createdAt, updatedAt,
            nodes[1..80], edges[0..160],
            meta{ description?, tags?, enforcement? },
            run?{ status, cursor, seq, reviewRounds, path[], startedAt?, finishedAt?,
                  editedAt?, editCount } }

PlanNode  { id, kind, title, instruction, acceptance?,
            tools?[0..24], position?{x,y}, note? }

PlanEdge  { id, from, to, kind, condition?, label? }

PlanCondition = { tier: "host", check: "path_exists" | "path_missing", path }
              | { tier: "judged", text }
```

The rules that carry the design:

- **Five node kinds** — `task`, `check`, `decide`, `delegate`, `human`.
  `check` exists to be passed or failed. `decide` fans out to `option` edges and
  must have at least two. `human` is the only node the model cannot advance out
  of. `delegate` is `task` with a stated intent to hand the work to the workflow
  engine or a subagent tool; the host treats it identically in v1.
- **Five edge kinds** — `always`, `success`, `failure`, `predicate`, `option`.
  `predicate` requires a `condition`. `option` requires a `label`. The others
  carry neither.
- **One start node** — exactly one node with in-degree zero, or the submit is
  rejected. `start` is derived, never stored, so it cannot disagree with the
  edges.
- **`run` is host-owned.** A caller-supplied `run` is ignored. `plan_graph_submit`
  writes it in `status: "review"` with `cursor: null`, because review is a state
  of the run, not a state of the file. The first `approve` sets `cursor` to the
  start node and `status: "running"`; no `approve` means no cursor and no steps.
- **Cycles are allowed.** A retry loop is a real loop, and v1 does not add a
  back-edge flag to express it. The bound is `run.seq` (default 400,
  `maxRunSeq`), which makes an infinite loop a refusal instead of a hang
  (`protocol.md` §12).

## 6. Runtime protocol in prose

1. **Entry.** The user types `/graphy`. The command run is logged, the session
   projection sees it, `active` becomes true, and the `plangraph:policy` section
   starts rendering. No graph is attached yet.
2. **Draft.** The agent explores, then calls `plan_graph_submit` with a
   `PlanGraph`. Validation returns every problem at once, with a `path` and a
   `code` per problem, so one round trip fixes several mistakes. A graph that
   fails validation is not persisted.
3. **Review.** An accepted submit persists at `revision: 1` with
   `run.status: "review"`, attaches the graph to the session, and returns
   `{ graphId, revision, start, review: "pending" }`. The tool result tells the
   model that work has not started and that it will be told when the run is
   approved. `plan_graph_advance` before approval fails with
   `PLAN_GRAPH_NOT_RUNNING`.
4. **Editing before approval.** The user may drag nodes, rewire edges, change a
   condition, and delete a branch. What is approved is the graph as it stands at
   the moment of approval, which is revision N+1 if anything was edited. This is
   the only mechanism for "pick this branch at planning time"
   (`use-cases.md` case 3).
5. **Approve.** The panel calls `approve` with the current `baseRevision`. The
   host sets `run.status: "running"`, `run.cursor` to the start node,
   `run.startedAt`, and injects one line into the agent through `agent.inject()`:
   the graph id, the revision, and the start node's id and instruction (the host's
   `agent.inject()`).
6. **Work.** While the cursor sits on a node, the guard denies tools the node
   does not list (`protocol.md` §15). The model does the node's work.
7. **Advance.** `plan_graph_advance` with an outcome. The host validates the
   move against the transition table, appends one `run.path` step, moves the
   cursor, and returns the new legal set.
8. **Pause.** `outcome: "blocked"` keeps the cursor and sets
   `run.status: "blocked"`. The next `advance` with `success`, `failure` or
   `skipped` resumes and sets `status: "running"` as part of the move; `blocked`
   again and `abort` are recorded without resuming. This is how a run waits for a
   human note, a dependency, or a failed tool the user must fix
   (`protocol.md` §10, §12.4).
9. **Human gate.** A `human` node cannot be advanced by the model. The canvas
   toolbar shows the release control, and decides to show it from the document it
   is already displaying (`waitingOnHuman`), not from `state.cursorKind`: a control
   that appears only after a second round trip is a control that flickers on every
   reload. The panel service releases the gate with `by: "user"` and an optional
   note, which is injected into the agent.
10. **Edit mid-run.** `plan_graph_edit` is legal while running, with four
    restrictions: the cursor node cannot be removed, the edge the run arrived on
    cannot be removed, the cursor node's `tools` and `kind` cannot be changed, and
    the graph must still validate. The fourth is the one that matters for
    enforcement: without it an agent could widen its own allowlist, or turn the
    `human` gate it is standing on into a `task` and walk through it. A successful mid-run
    edit bumps `revision`, sets `run.editedAt` and increments `run.editCount`.
11. **Completion.** An `advance` with `success` on a node with no eligible
    outgoing edge sets `run.status: "completed"`, clears the cursor and stamps
    `finishedAt`. `failure` with no eligible edge sets `failed`. `abort` sets
    `aborted` from any node while the run is `running` or `blocked`; it is the
    only outcome accepted from `blocked` that does not resume.
12. **After.** The file stays. The overlay draws the taken path solid and the
    skipped branches dimmed. Editing and saving creates revision N+1, and the
    next `/graphy open` uses it.

```mermaid
flowchart TD
  enter["/graphy"] --> draft["agent explores, calls plan_graph_submit"]
  draft --> valid{"valid?"}
  valid -->|"problems"| draft
  valid -->|"accepted"| review["run.status = review, editor opens"]
  review -->|"Keep planning"| draft
  review -->|"Approve"| run["run.status = running, cursor = start"]
  run --> work["node runs under the tool guard"]
  work --> adv["plan_graph_advance"]
  adv --> pick{"outcome"}
  pick -->|"success"| takeS["true predicate, else success, else always"]
  pick -->|"failure"| takeF["take failure, else always"]
  pick -->|"skipped"| takeA["take always only"]
  pick -->|"blocked"| held["run.status = blocked, cursor unchanged"]
  pick -->|"abort"| stopped["run.status = aborted"]
  takeS --> found{"eligible edge?"}
  takeF --> found
  takeA --> found
  found -->|"yes"| work
  found -->|"no, success"| done["run.status = completed"]
  found -->|"no, failure"| failed["run.status = failed"]
  found -->|"no, skipped"| refused["refused: PLAN_GRAPH_NO_ELIGIBLE_EDGE"]
  held -->|"advance again"| work
```

## 7. How execution state is derived

There are three layers, and the rule for which one wins is the same in every
case:

| Layer | Holds | Lifetime | Who reads it | Precedence |
| --- | --- | --- | --- | --- |
| The graph file | Graph content and `run` | Until deleted | Every tool handler, the panel, `/graphy list` | **Truth.** Everything else is a view of it. |
| In-memory cache, per session | `{ graphId, revision, status, cursor, nodeKind, allowedTools, enforcement, pendingViolations }` | Process | The tool guard (synchronous by contract) | Written by the command handler on entry and exit, and by the tool handlers and the panel service after every accepted write. Never authoritative. |
| Session projection `plangraph` | `{ active, graphId, touch }` | Session log | The browser (the switch chip, for attachment only) | Decides *attachment only*. Never progress. |

Two consequences worth stating:

- **The guard never awaits.** The host's guard contract is synchronous, so it reads
  the cache instead of the file. Every accepted write
  updates the cache before the handler returns, and a rejected write updates
  neither the file nor the cache, so inside one process the cache is exact at
  every point the guard can run. The one way to make it stale is a second process
  writing the same file; v1 does not support that and lists it as a non-goal
  (§11). `baseRevision` protects the overlay against the model's writes, not
  against another machine.
- **A cold cache allows.** `entryFor` never reads a file — the guard may not
  turn a missing cache into a lockout of work it cannot see — so a session with
  no entry (a cold start, a reload before the projection has rebuilt, a session
  attached to no graph) is allowed every tool. The projection rebuilds the entry
  on mount, before the next turn runs; the cost is that the very first tool call
  after a cold start is unguarded, and the benefit is that a broken cache can
  never brick a session.
- **The projection does not carry the cursor.** A projection unit sees
  `command/run` and `command/done`, but it never sees a tool result — the same limit
  ui-plan's fold works under. So the fold reconstructs which
  graph is attached from `plan_graph_submit` arguments and bumps `touch` to make
  the client refetch; the panel's `state` method answers with the file's `run`
  block. `protocol.md` §20 has the fold table.

Why not a new session event type: the host is explicit — `Session.append()` cannot
set `ignorable: true` for a new type, so the session would refuse to reopen. `appendPluginRecord()` exists but is reserved for DSH's
own experimental packages. Graphs are files, and the log carries only the
attachment and the touch counter (`decisions.md` ADR-002).

## 8. Storage and revisions

```
<cwd>/.dsh/plan-graph/
  index.json                 cache: { version, dir, graphs[] } (shape in protocol.md §19)
  <id>.json                  one PlanGraph, including its run block
  revisions/<id>/r<N>.json   snapshots, newest 20 kept
  revisions/<id>/.keep       keeps an empty snapshot directory in git
```

- `<id>` matches `^[a-z][a-z0-9-]{0,47}$`, so a path can never escape the
  directory. The store also rejects any resolved path outside the root.
- `revision` is the **authoring** version. It starts at 1, and every accepted
  `submit` or `edit` increments it by exactly 1. A rejected write changes
  nothing, including `updatedAt`.
- `run.seq` is the **execution** step counter. Advances increment it and do not
  touch `revision`. A run of 30 advances on an unedited graph stays at revision 1
  with `seq: 30`. This separation is what makes "what did I change after last
  time" answerable: diff two revisions, not two runs.
- Writes are a temp file plus rename, with one retry. A failed write returns
  `PLAN_GRAPH_STORE_WRITE` and leaves the previous file intact.
- `save` accepts `expect`: the revision the caller believes is current. The
  comparison and the rename run under one in-process lock, so two writers cannot
  both pass the check; a mismatch writes nothing and answers `stored: false` with
  the revision actually on disk. `expect: 0` means "I believe there is no file
  yet", because a real graph starts at revision 1 — a caller that wants to create
  a file can say so instead of passing `expect: undefined`. The lock is
  in-process only; two processes writing the same file is a non-goal (§11).
- Every accepted write drops a snapshot at `revisions/<id>/r<N>.json`. The
  snapshot is written before the live file is replaced; a failure there is
  logged and does not block the write, because the live file is the contract and
  the snapshot is the history.
- `index.json` is a cache. When it disagrees with the files, the files win and
  the index is rebuilt by listing `*.json` and skipping `index.json` and the
  `revisions/` directory.

## 9. Client surface map

| Slot | What renders there | Why that surface |
| --- | --- | --- |
| `shell.overlay` | The editor: SVG canvas, step cards, the step pane, the toolbar, the plan index, the run colours | A twelve-step graph needs the frame, and an overlay keeps the conversation one press away. `client.js` registers `plan-graph.canvas` at order 120, and the same component draws the picker when nothing is attached. |
| `conversation.input.right` | One chip reading "Plan graph — On/Off", beside the model selector | The only always-on surface the plugin owns, and it is a switch rather than a door: pressing it runs `/graphy` or `/graphy off` and nothing else. It was built as a door first and corrected, because a chip that both moves a switch and opens a dialog means two things under one press. The editor is the Plan tab and `/graphy open`. A chip that also printed progress would have to read the store from inside a streaming composer, and would be wrong twice a turn. |
| `conversation.view` | The Plan tab, beside Context / Fleet / Statistics | The same `Overlay` component with `inline: true`, so the graph can sit in the conversation strip when a modal is in the way; its Close hands the user back to chat through the host's `openView` (`client.js`'s `VIEW_SLOT`, order 35). |
| `conversation.chat.turnTail` | One card after a turn whose calls submitted or advanced a graph | An additive list of per-turn cards. The fold is `client.surfaces.js`'s `turnDefinition`: it reads `tool/result.meta` out of the turn and puts it on `turn.data`, and the card renders from that. `client.js` still exposes a `noteTurn` wrapper, but the Definition is what feeds the card and the wrapper is not called by product code. |
| `conversation.composer.dock` | **Not used.** | A one-row status strip was built on this seat and then deleted (`CHANGELOG.md`, `0.2.0`). The release control lives in the canvas toolbar, which derives it from the document rather than from `state.cursorKind`. |
| `conversation.input.plan` | **Not used.** | The seat belongs to `@deepseek-ai/dsh-client-ui-plan`; a second chip there would fight the plan chip for one seat. |
| `sidebar.right.pane.tab` | **Not used.** | ui-plan owns the `plan` tab kind. The graph's tab is `conversation.view`, the strip the host actually offers, so a second pane tab would be the same surface twice. |
| `context.instructions` | **Not used.** | The prompt section carries the graph; a second text channel would be a second source of truth. |

The editor is an overlay rather than a client route because a plugin has no
router of its own; the ADR is `decisions.md` ADR-004.

Browser-to-host crossings: exactly one, the Typert service `ctx.remote.plangraph`
with eleven methods — `list`, `load`, `save`, `submit`, `approve`, `reject`, `state`,
`expand`, `frame`, `discard`, `glance` (`protocol.md` §16). The browser never reads the graph file directly.

## 10. Failure modes and what the user sees

| Trigger | Host behaviour | What the user sees | Recovery |
| --- | --- | --- | --- |
| Model never calls `plan_graph_advance` | Nothing changes; the run sits on the cursor | Nothing in the plugin: a duration counter would be a surface that lies whenever the tab is closed. The canvas draws the cursor ring the next time it is opened | Type a message; the policy section repeats the contract on the next request |
| Guard denies a tool the node should allow | Denial, one line, names the node and the allowed list | The agent's next message reports it; no surface changes | The node's `tools` cannot be edited while the run is on that node (`PLAN_GRAPH_LOCKED`); move the run on, or set `meta.enforcement: "advisory"` to record instead of deny (`protocol.md` §15) |
| Edit at a stale `baseRevision` | Nothing written | The step pane says the revision it compared against, and the editor reloads on demand | Re-open; the editor refetches with `load` |
| Graph file deleted while attached | Next tool call returns `PLAN_GRAPH_NOT_FOUND`; the cache is cleared | The canvas cannot paint a graph it cannot load, so it shows the empty state and offers the index | `/graphy open <id>` another file, or submit again |
| Submit with several invalid fields | Nothing persisted; every problem returned | The submit result lists each problem with its path | One corrected resubmit |
| `predicate` host check false and nothing else eligible | Nothing moves; `PLAN_GRAPH_CONDITION_FALSE` names the predicate and the observed value | Edge shown with a failed marker in the inspector | Do the missing step, then advance again |
| Judged predicate without a note | Refused: `PLAN_GRAPH_JUDGEMENT_REQUIRED` | Nothing; the model is told the note must be at least 20 characters | Advance again with a note |
| Two graphs in one session | The second submit replaces the attachment; the first file stays on disk | The toolbar title is the attached graph's title | `/graphy open <first-id>` |
| `/graphy off` during a run | Detaches the mode and leaves the run where it is; the command result names the cursor node | One line in the command result | `/graphy` again to reattach, or `/graphy off --force` to abort the run with a recorded step (`protocol.md` §20.1) |
| Plugin reloaded mid-run | The projection rebuilds `active` and `graphId`; the cache is rebuilt from the file | The canvas returns to the same cursor | Nothing; the run resumes |
| `run.seq` reaches `maxRunSeq` (400) | `PLAN_GRAPH_RUN_TOO_LONG`; cursor unchanged, status `running` | The toolbar's revision line is the only counter; the refusal names the node | Edit the graph to break the loop, or abort |
| Store write fails | `PLAN_GRAPH_STORE_WRITE`; previous file intact | The refusal sentence, in the notice above the canvas | Fix permissions; the run continues from the last good file |

## 11. Non-goals and anti-goals

Non-goals — deliberately out of scope, not deferred by accident:

- Not a BPMN tool. No swimlanes, timers, message events, sub-process libraries.
- Not multi-user or real-time collaborative in v1. One graph file, one editor,
  last write wins on `baseRevision` and loses otherwise.
- Not a subagent orchestrator in v1. `delegate` marks intent; the host spawns
  nothing.
- No *automatic* graph drafting in v1. Drafting itself shipped later as two
  explicit panel methods, `expand` and `frame`: a person presses a button in the
  step pane or the goal row and the model fills the fields. What is deliberately
  absent is drafting on its own, without a press.
- Not a replacement for `@deepseek-ai/dsh-plan-mode`. `/plan` keeps working
  unchanged (ADR-005).

Anti-goals — things that would make this worthless even though they are easy:

- A graph that never changes what the agent does. If the guard and the transition
  table are removed, delete the plugin instead of shipping the picture.
- Storing the graph only in plugin memory or only in the browser. It must be
  recoverable from the file, and the file must be committable.
- Parallel fan-out in v1. One cursor, one node, no exceptions. Parallelism is
  where both the transition semantics and the layout get expensive.
- A canvas that needs a mouse. Add, delete, rename, reorder and advance must work
  from the keyboard, because editing mid-run is half the value.
- A second source of truth for progress. No counter in the browser that the host
  does not own.

## 12. Staging

| Stage | Deliverable | Exit criterion |
| --- | --- | --- |
| 1. Corpus | `design.md`, `protocol.md`, `use-cases.md`, `decisions.md` | The four documents agree on names, enums and numbers (checked once by hand) |
| 2. Host | `index.js`, `lib/graph.js`, `lib/store.js`, `lib/projection.js`, `lib/tools.js`, `lib/guard.js`, `lib/panel.js`, `lib/expand.js` | Four tools callable, a graph persisted and reloaded, a run submitted, approved and advanced by a host-side harness that calls the panel service directly, and a guard that denies a named tool. No browser involved. |
| 3. Client | `client.js`, `client.canvas.js`, `client.inspector.js`, `client.surfaces.js`, `client.locale.js` | A graph edited by dragging, approved, advanced, and redrawn with the taken path — against the installed plugin, not a mock |
| 4. Install and record | Package metadata, install, one real run, `docs/verification.md` | A stranger can install from the folder and reach the editor |

Stage 2 is verifiable without any UI, which is the point of putting the guard and
the store in it. Stage 3 is not verifiable without stage 2, so it starts after.

## 13. Changes from `concepts_brief.md`

The brief was a draft waiting on a decision. Five things changed when the
contract was written down; `protocol.md` §21 repeats this table so the two
documents cannot drift.

| Brief | Frozen | Why |
| --- | --- | --- |
| Edge kinds `on_success`, `on_failure` | `success`, `failure` | Same meaning, shorter, and they read as outcomes of the advance call, which they are |
| Conditional edge `predicate{text}` | `predicate` edge with `condition.tier: "host" \| "judged"` | The split has to be explicit in the schema; a free-text predicate alone cannot be evaluated by the host |
| Tools `plan_submit`, `plan_advance`, `plan_graph_get`, `plan_edit` | `plan_graph_submit`, `plan_graph_advance`, `plan_graph_read`, `plan_graph_edit` | One prefix for the four; `read` is what it does (it does not get a node) |
| "No cycle unless explicitly allowed by a back edge" | Cycles allowed; bounded by `run.seq ≤ maxRunSeq` | A retry loop needs no extra field, and a step cap is a refusal the user can see |
| `human` node resumes by "a note or approval" | Only the panel service can release a `human` node | Otherwise a model could self-approve its own pause point and the gate would be decorative |

Three additions the brief did not have, frozen with the rest:

- **`return` semantics.** `success` or `failure` with no eligible edge finishes the
  run rather than refusing (`protocol.md` §12.2). The brief left this open, and a
  graph would otherwise be unable to end without a sentinel node.
- **`run.reviewRounds` and `reject` as a panel method.** "Keep planning" needed a
  home in the file, or the number of times a plan was sent back would live only in
  the transcript.
- **`meta.tags` and `index.json`.** `/graphy list` and the committed-recipe case
  (`use-cases.md` case 5) both need a list view that does not open every graph.
