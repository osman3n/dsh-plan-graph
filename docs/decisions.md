# Graphy Planner — decisions

One entry per choice that had a real alternative. Each entry is Context /
Decision / Consequence, and each consequence names something a reader can check
against `design.md` or `protocol.md` rather than a claim about quality.

Numbering is stable. Later entries may supersede earlier ones by saying so; none
do yet.

| ADR | Decision | Frozen in |
| --- | --- | --- |
| 001 | One cursor, no parallel fan-out | `protocol.md` §3.1, §12 |
| 002 | Graphs are files, not session events | `protocol.md` §19, §20 |
| 003 | Two tiers of conditions, no host-executed shell | `protocol.md` §6, §13 |
| 004 | The editor is an overlay, not a client route | `design.md` §9 |
| 005 | A separate mode, not a patch to `/plan` | `design.md` §1, §11 |
| 006 | Evidence is joined from the session log, not stored | `protocol.md` §10.2 |
| 007 | Name is Graphy Planner, command is `/graphy` | `protocol.md` §20 |
| 008 | `delegate` is a node kind, not an executor | `protocol.md` §2 |
| 009 | The graph file is committable; revisions stay local | `protocol.md` §19 |

## ADR-001 — One cursor, no parallel fan-out

**Context.** A plan graph is a DAG, and the tempting reading of a DAG is that
independent branches can run at once. The plugin has an execution engine next
door (`plugins/workflow-kit`) that already fans work out across subagents, and
the `delegate` node kind invites the same move. Against that: every advancement
in this design is one synchronous tool call from one agent, the tool guard is
scoped to one agent, and the human gate is one button.

**Decision.** Exactly one node is current at a time. `run.cursor` is a single
node id, `run.path` is a single sequence, and `plan_graph_advance` moves the
cursor from that node to exactly one successor.

**Consequence.** Three things become simpler and one becomes weaker.

- The transition table in `protocol.md` §12 is a total function of
  `(node, outcome, conditions)`: no join semantics, no partial-merge question,
  no ordering between two branches, no "which branch failed" reporting. A join
  node would need all of that.
- The guard can be a pure function of one node's `tools` array. With two
  concurrent cursors it would have to answer "allowed by *some* current node",
  which is strictly weaker and cannot be explained in a denial message.
- The overlay's colours are a lookup on `run.path`. With fan-out they would be a
  timeline.
- Weaker: a graph that is genuinely parallel (three independent audits) runs its
  branches in whatever order the author chained them. That is a real cost. The
  answer for v1 is a `delegate` node whose instruction tells the model to call
  the workflow tool, which fans out *inside one step*; the graph records that the
  step happened, not each subagent. `design.md` §11 lists parallel fan-out as an
  anti-goal for exactly this reason.

Reopening this requires a `run.cursors[]` field and a join-edge kind, which is a
breaking change to `protocol.md` §3.1 and would need `stateVersion` 2.

## ADR-002 — Graphs are files, not session event types

**Context.** The obvious place to keep a graph is the session log, beside the
`plan/mode` event that plan mode uses (`.tmp/dshdocs/plan-mode-index.ts`, the
`planProjectionDefinition`). The log is already durable, replayable and shipped
with the session. The blocker is a rule, not a preference:
`.tmp/dshdocs/practices.md:21` states that a plugin must never append a session
event with a new `type`, because a live `Session.append()` cannot set
`ignorable: true` and the session would then refuse to reopen. The escape hatch,
`appendPluginRecord()`, is reserved for DSH's own experimental packages.

**Decision.** The graph is a JSON file under `<cwd>/.dsh/plan-graph/<id>.json`.
The session log carries one small projection value,
`{ active, graphId, touch }`, folded from events that already exist
(`command/run` and this plugin's own `tool/call` arguments). No new event type is
written, ever.

**Consequence.**

- Sessions stay openable. The rule in `practices.md:21` is satisfied by
  construction rather than by testing for it.
- The graph survives a session that is deleted, and can be committed, diffed and
  reviewed as a file (ADR-009). Neither is possible for a log entry.
- The projection cannot carry progress, because the fold sees events and not tool
  results. `cursor`, `status` and `seq` therefore come from the file through the
  panel's `state` method, and `protocol.md` §20 documents that the wire value is
  attachment only. This is a cost paid on every session frame: the browser makes
  one `state` call after a `touch` bump instead of reading the cursor out of the
  projection.
- Two writers to one file is now a real problem, which is why `revision` plus
  `baseRevision` exists (`protocol.md` §16, §19) and why writes are temp-file plus
  rename.

## ADR-003 — Two tiers of conditions, and no host-executed shell

**Context.** A plan gate wants to be checkable. The strongest available check is
"run this command and look at the exit code", which the host could do. It would
also make the plan file executable code: a graph committed to a repository
(case 5 of `use-cases.md`) would carry a shell command that runs whenever someone
follows the recipe, chosen by whoever wrote the graph, with the following user's
permissions.

**Decision.** Two tiers only. `tier: "host"` supports exactly two checks,
`path_exists` and `path_missing`, both `fs.stat` against a path that must resolve
inside the session working directory. Everything else is `tier: "judged"`: the
model states `holds` plus a note of at least 20 characters when true, and the
note is recorded as an attestation.

**Consequence.**

- The host can refuse exactly what it can establish: that a path did or did not
  exist at the moment of the advance. `protocol.md` §13.1 shows the `observed`
  value (`file`, `directory`, `missing`) so the refusal is legible.
- A suite gate has to be expressed as a marker file written by a `check` node on
  success (`use-cases.md` case 1). That is weaker than reading an exit code, and
  it is defeatable by writing the marker early. The design says so out loud in
  `design.md` §3 and `protocol.md` §13.2 instead of adding a `verified: true`
  flag the host cannot earn.
- A judged condition is not verification, and the overlay labels it attested,
  never verified. The value it does carry is that a *false* judgement is recorded
  too (`protocol.md` §6.2 requires a judgement for every judged edge), so the
  record shows what the model considered, not only what it chose.
- Adding a third tier later (an allowlisted command, a test runner integration) is
  an additive change to the enum, so it does not break the freeze rule in
  `protocol.md` §1.

## ADR-004 — The editor is an overlay, not a client route

**Context.** The editor is a canvas with an inspector, and the natural home for a
full-page canvas is a route. A plugin has no router. The client surfaces available
are the slot list in `.tmp/dshdocs/ui-plugin.md:5` — `shell.overlay`,
`conversation.composer.dock`, and per-conversation tabs — and the plan family
already occupies `conversation.input.plan` and a `sidebar.right.pane.tab`.

**Decision.** The editor is `shell.overlay`: a full-frame surface that opens on
top of the conversation, opened by `/graphy`, by the strip, or by a submit. The
composer's `conversation.composer.dock` carries a one-row strip that is always
visible and is the way back in.

**Consequence.**

- No routing code, no URL, no history entry, and no conflict with the plan chip's
  seat (`design.md` §9 lists the slots deliberately not used).
- The conversation stays visible behind the overlay when it is dismissed, which
  matters because the model keeps working: the user watches the run in the strip
  and opens the graph when they want to change it.
- A graph cannot be linked to. "Look at graph X" is a sentence, not a URL.
- The overlay is modal by construction, so `design.md` §9 keeps
  `sidebar.right.pane.tab` as the escape hatch if the overlay proves too modal.
  That is a later slice, not a v1 fork.

## ADR-005 — A separate mode, not a patch to `/plan`

**Context.** Plan mode already has an entry command, an exit tool
(`exit_plan_mode`), a review UI with `Approve` / `Keep planning`
(`.tmp/dshdocs/plan-mode-README.md:61-63`), a `plan:policy` prompt section at
first-party order 500, and a whole-value `plan/mode` event
(`.tmp/dshdocs/plan-mode-index.ts`). The cheapest-looking integration is to hook
`exit_plan_mode`: when a plan is approved, build a graph from the markdown.

**Decision.** Graphy Planner is a separate mode with its own command (`/graphy`),
its own four tools, its own prompt section (`plangraph:policy`) and its own
projection key (`plangraph`). `@deepseek-ai/dsh-plan-mode` keeps working
unchanged. Nothing in this plugin reads or writes `plan/mode`, and nothing here
patches `exit_plan_mode`.

**Consequence.**

- No cross-package coupling on a tool another plugin owns. Its signature, its
  review verbs and its prompt text can change in any release without breaking
  this one; the only stable things relied on are the guard, the prompt-section
  API and the projection registry, which are host APIs (`.tmp/dshdocs/practices.md`
  line 10 ladder).
- No automatic conversion of an existing markdown plan into a graph. That would
  have been the hook's whole benefit, and it is genuinely lost: a user with a
  good `/plan` plan in flight has to author the graph, or ask the model to call
  `plan_graph_submit` from the plan text. `use-cases.md` closes on this as
  explicitly out of scope.
- Two modes now compete for the same moment, so `/graphy` has to be discoverable
  on its own. The strip and the turn-tail card do that; the plan chip's seat is
  not touched (ADR-004).
- If a future host version exposes a supported "plan approved" hook, converting a
  plan to a graph becomes an additive feature and does not disturb this decision.

## ADR-006 — Evidence is joined from the session log, not stored

**Context.** The overlay should show what happened on each node, not just that a
step happened. A step record could carry its own evidence — command lines, file
paths, output excerpts — which is what `run.path[].evidence` in `protocol.md`
§3.1 partially does. Storing the full record would duplicate the transcript, need
its own retention policy, and grow the committed graph file.

**Decision.** A step stores only what the model chose to say (`evidence.note`,
`evidence.refs`, `attestation`). Everything else the overlay shows per node is
derived at read time: tool calls in the session log whose timestamps fall between
`path[i].at` and `path[i+1].at` are listed under step `i`, and calls outside any
step window are grouped under "between steps".

**Consequence.**

- One record store, not two. The transcript stays the single account of what ran,
  and the graph stays small enough to commit.
- The join is best effort and can be wrong in two visible ways: a long tool call
  that started before an advance and finished after it lands in the wrong step,
  and a call made while the run is `review` or after `completed` belongs to no
  step. `protocol.md` §10.2 states this and the overlay shows those calls in the
  between-steps group rather than dropping them.
- Per-step evidence survives a transcript compaction only if the model wrote a
  note. That asymmetry is deliberate: `design.md` §3 requires that a claim be
  visible afterwards, and a note is the part of the claim the model owns.
- No new storage service, no retention question, no risk of the graph file
  becoming a log.

## ADR-007 — Name is Graphy Planner, command is `/graphy`

**Context.** The working title during design was "plan graph", which is also the
internal vocabulary: package `@osman3n/dsh-plan-graph`, directory
`plugins/plan-graph`, tools `plan_graph_submit` / `_read` / `_edit` / `_advance`,
state directory `<cwd>/.dsh/plan-graph/`. That vocabulary is load-bearing across
seven implementation files and every document in this corpus. The user-facing
name is not: it is what appears in the command, the strip and the overlay title,
and it had to be decided before the client was built.

**Decision.** The user-visible product and mode name is **Graphy Planner**. The
slash command is `/graphy`, and `/graphy off` exits the mode. Internal
identifiers do not change: the package stays `@osman3n/dsh-plan-graph`, the tools
stay `plan_graph_*`, the projection key stays `plangraph`, the service namespace
stays `plangraph`, and the state directory stays `<cwd>/.dsh/plan-graph/`. The
command's stored name is the bare string `graphy` (`protocol.md` §20), which is
what the fold matches on.

**Consequence.**

- The brand string is user-facing while the package id stays technical, so no
  path, import, tool name or file moves because of the rename. Nothing that was
  already written has to be re-verified; only prose and the command string
  changed.
- The command is brandable because it is the one thing the human types, and it is
  short enough to type. The cost is that `graphy` and `plan-graph` now name the
  same thing at different layers, so every document must be careful which one it
  is using: prose says Graphy Planner, schemas say `plan_graph_*`. `design.md`
  and `protocol.md` follow that split.
- `/graphy` is not a prefix of `/plan`, so the two commands coexist in completion
  without one shadowing the other.
- If the name changes again, only prose and the command registration change; the
  freeze rule in `protocol.md` §1 is untouched because no field moves.

## ADR-008 — `delegate` is a node kind, not an executor

**Context.** Approach C in `design.md` §4 turns each node into a subagent, which
gives the strongest guarantee: the graph becomes the program. It also makes a
twelve-node plan twelve agents, each re-deriving the context the parent already
had, and debugging means reading twelve transcripts. Some nodes genuinely are
separable — a research sweep, an independent review — and those are exactly the
ones the existing workflow engine does well.

**Decision.** `delegate` is a fifth node kind. Structurally it is `task`: same
fields, same transitions, same guard. Its instruction says that the work may be
handed to `plugins/workflow-kit` tools or a subagent tool. The host spawns
nothing, and `plan_graph_advance` treats it identically to `task`
(`protocol.md` §2, `design.md` §5).

**Consequence.**

- The runtime stays one agent with one cursor (ADR-001), so the transition table
  keeps its single-threaded total-function property.
- Delegation is visible in the graph and in the record — a reader can see which
  steps were meant to be fanned out — without the plugin owning an orchestrator,
  a concurrency limit, or a failure model for N children.
- The plugin cannot report on subagent outcomes. What the model reports when it
  advances is the step's evidence (`protocol.md` §10.2).
- Promoting `delegate` to a real executor later is a runtime change behind an
  unchanged schema: the node already exists, so no migration is needed.

## ADR-009 — The graph file is committable; revisions stay local

**Context.** ADR-002 makes the graph a file, which raises a question the file
format has to answer: is this a local working artifact or a repository asset?
Both cases are real. A single-session migration graph is scratch; a release
recipe (case 5 of `use-cases.md`) is process documentation that belongs in the
repo and should be reviewed by PR.

**Decision.** The file format is committable as-is, and the directory mixes both:
`<id>.json` may be committed, while `index.json` and `revisions/<id>/` are local
and ignored. The documented ignore rule is

```gitignore
.dsh/plan-graph/*
!.dsh/plan-graph/release.json
```

The committed file includes its `run` block, which is the author's last run.

**Consequence.**

- A recipe is reviewed, diffed and versioned like any other process document, and
  `plan_graph_read` gives the model the same shape the reviewer approved.
- The committed `run` block is noise on every re-run: a fresh submit writes
  `revision + 1` with `run` reset to `{ status: "review", cursor: null, seq: 0, … }`
  (`protocol.md` §7 step 3), so a re-run shows up as a diff of the run block.
  Stripping `run` before committing is a manual step and is not automated, because
  a hook that rewrites the file would be a second writer.
- Revision snapshots never leave the machine, so a committed graph has no
  history of its own beyond git's. That is the right history for a recipe and the
  wrong one for an audit, which is why revisions stay local rather than being
  committed alongside.
- Two people running the same committed recipe write the same `<id>.json` on
  their own machines; nothing merges, and nothing needs to, because `index.json`
  is a local cache that is rebuilt from the files (`protocol.md` §19).
