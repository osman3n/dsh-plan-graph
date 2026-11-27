# Graphy Planner — targeted use cases

Five cases, each a graph that a paragraph plan cannot express. Every diagram is a
valid `mermaid` flowchart and every diagram is a `PlanGraph` you could paste into
`plan_graph_submit` after adding `instruction` text and `position` values.

Reading the shapes: a rectangle is a `task`, `check` or `delegate` node (the kind
is named in the label); a rhombus is a `decide` node; a stadium is a `human` node.
An edge label is the edge's `kind`, and for a `predicate` edge it is the condition.

Three failures are named throughout, from `design.md` §2:

- **shape** — a paragraph has no branch, so the failure path is improvised.
- **ownership** — a paragraph has no cursor, so the model may start any step.
- **afterlife** — a paragraph has no per-step record, so nobody can tell which
  path ran.

Cases are ordered by how much of the graph they need, not by importance.

## Case 1 — Migration with a suite-verified gate

A token format changes. Two cuts, a test suite between them, and a deploy that
must not happen on a red suite. The suite is the one gate in this document the
host can actually check, because the check node writes a marker file and the gate
edge is a `path_exists` condition on that marker.

```mermaid
flowchart TD
  inventory["inventory<br/>task: list every v1 call site"] --> cut["cut-writer<br/>task: v2 writer behind TOKEN_V2_WRITE"]
  cut --> suite["run-suite<br/>check: pnpm test, write the marker only on green"]
  suite -->|"failure"| rollback["rollback<br/>task: revert the flag"]
  rollback -->|"success"| cut
  suite -->|"predicate host path_exists .dsh/plan-graph/evidence/suite-green"| ship(["ship<br/>human: release the deploy"])
```

**Why a linear plan fails.** Written as prose this is four lines: inventory, cut
the writer, run the suite, ship. Nothing in those four lines says what happens at
line 3 when the suite is red, so the model chooses at the worst possible moment
and its three reachable choices are all bad: continue to line 4 and ship on a red
suite, stop and ask a question that the plan already had an answer for, or invent
a rollback step that nobody reviewed. The second failure is subtler: a paragraph
cannot show that the run went back to line 2 and how many times, so a migration
that looped four times reads exactly like one that passed first try.

**What the host enforces here.**

- `run-suite` carries `"tools": ["bash", "read_file"]`. The guard denies
  `edit_file` while the cursor is there, so the fix cannot be applied inside the
  node that is supposed to be measuring it.
- The `ship` edge is `predicate`/`host`/`path_exists` on
  `.dsh/plan-graph/evidence/suite-green`. If the model advances with
  `outcome: "success"` and the marker is absent, the advance fails with
  `PLAN_GRAPH_CONDITION_FALSE` and the message names the edge, the check, the path
  and what was observed. The gate is not a claim the model can talk past.
- `rollback` and the `failure` edge out of `run-suite` make the retry an object in
  the file. `run.path` records each pass, and `run.seq` caps the loop at
  `maxRunSeq`.
- `ship` is `human` and has no exit, so releasing it completes the run. Deploying
  is the user's act, recorded as a step with `by: "user"`.

**The residual risk, stated plainly.** `path_exists` proves a path exists, not that
the suite passed. A check node whose instruction says "write the marker" but whose
`tools` allow `bash` could write it before running the tests. The host cannot
detect that; the overlay shows the resolved path on the edge at review time,
which is the moment the mistake is cheap to catch. See `protocol.md` §13.2.

## Case 2 — Incident triage as a decision tree, with a human gate before anything destructive

An alert fires. The first ten minutes are tests, not steps: which signal, which
cause, and whether anything is safe to change. Two nodes are `human`: paging a
person, and approving a revert.

```mermaid
flowchart TD
  triage["triage<br/>task: alert, 30 min of logs, recent deploys"] --> pick{"pick<br/>decide: what does the signal say"}
  pick -->|"5xx above budget"| errs["errs<br/>task: top signature, error budget"]
  pick -->|"p99 only"| lat["lat<br/>task: saturation or leak"]
  pick -->|"unrecognised"| page(["page<br/>human: hand the incident to the on-call"])
  errs --> cause{"cause<br/>decide: what changed"}
  lat --> cause
  cause -->|"bad deploy"| rollback(["rollback<br/>human: approve the revert"])
  cause -->|"upstream dependency"| page
  rollback --> drain["drain<br/>task: shift traffic, revert, watch"]
  drain --> postmortem["postmortem<br/>task: timeline and follow-ups"]
```

**Why a linear plan fails.** Triage is a sequence of measurements whose outcomes
are unknown when the plan is written, so a linear triage plan can only be written
by pre-committing to one path or by writing "if the signal is X, do Y" in prose.
The first version is wrong for every incident except the one it was written for.
The second version is a decision tree drawn with words: the model picks the branch
it believes it is in, at speed, under pressure, and no one can see afterwards
which branch it picked or whether it considered the other two. The destructive
part is worse than the shape part. Prose like "if it was a bad deploy, revert"
hands the model the authority to revert, and the sentence reads identically to
"if it was a bad deploy, ask about reverting".

**What the host enforces here.**

- `pick` and `cause` are `decide` nodes. A `success` advance out of one refuses
  without `to` (`PLAN_GRAPH_CHOICE_REQUIRED`), so the model must publish which
  branch it is on before acting. The choice is in `run.path`, so the postmortem
  starts from the recorded diagnosis rather than from memory.
- `rollback` is a `human` node and `drain` — traffic shift, revert, watch — is the
  node after it. An advance out of `rollback` fails with
  `PLAN_GRAPH_HUMAN_GATE`; only the panel's `approve` releases it, and the step is
  recorded with `by: "user"`. The model has no path to `drain` that does not pass
  through a human.
- `page` is also `human` and has no exit, so releasing it completes the run. That
  is deliberate: paging is where the run should stop and the human takes over, not
  a checkpoint the model walks through.
- The tree shape is exhaustive by construction. Every `decide` node has 2 to 8
  `option` edges and no other kind (`protocol.md` §5), so "we did not think of that
  signal" is a validation problem, not a surprise at 03:00.

## Case 3 — A research spike whose branch depends on the finding

A team needs to know whether a pinned dependency can replace an internal module.
The answer decides whether the next month is measurement or implementation, and
the answer is not available when the plan is written.

```mermaid
flowchart TD
  frame["frame<br/>task: the question and the decision it feeds"] --> probe["probe<br/>task: smallest throwaway probe"]
  probe --> route{"route<br/>decide: what did the probe show"}
  route -->|"supported by the pinned version"| measure["measure<br/>task: cost on the real workload"]
  route -->|"missing, needs work"| spike["spike<br/>task: timeboxed, record what it took"]
  route -->|"inconclusive"| escalate(["escalate<br/>human: spend more time?"])
  measure --> report["report<br/>task: finding and recommendation"]
  spike --> report
  escalate --> report
```

**Why a linear plan fails.** This plan cannot be written before the probe runs,
and the probe exists to buy the information the plan needs. Prose resolves the
contradiction with a hedge: "investigate; if the library supports it, measure;
otherwise spike". A hedge is a branch with three defects the graph removes. The
model decides which branch it is in at the moment of execution, so the decision is
never reviewed. The hedged text stays in the plan after the probe has settled the
question, so a session resumed a day later reads the same three-way fork as if it
were still open. And the third branch — inconclusive — has no home in the prose,
which is exactly the branch where an agent left alone will spend an hour.

**What the host enforces here.**

- `probe` carries `"tools": ["read_file", "bash"]`. No `edit_file`, so the run
  cannot start changing the real tree while it is supposed to be measuring it. The
  probe writes under `scratch/`.
- `route` is a `decide` node with three options, one of them `inconclusive`. The
  three branches are the plan, so "the probe was ambiguous" is a branch the model
  can take and name rather than an excuse.
- `escalate` is `human`. The branch most likely to consume unbounded time is the
  one that needs a person, and the run waits there with `PLAN_GRAPH_HUMAN_GATE`
  rather than continuing.
- All three branches converge on `report`. Convergence is not a join node — the
  paths are alternatives and only one is ever taken — so `report` simply has three
  incoming edges and the run arrives on one of them, with `via` naming which
  (`decisions.md` ADR-001).

## Case 4 — A multi-file feature with one review checkpoint

One change across storage, command wiring and tests, reviewed once as a whole.
The shape is a straight line and that is correct here; the graph earns its place
by holding the stop.

```mermaid
flowchart TD
  contract["contract<br/>task: types and call sites in one diff"] --> implA["impl-a<br/>task: storage layer"]
  implA --> implB["impl-b<br/>task: command wiring"]
  implB --> implC["impl-c<br/>task: tests and fixtures"]
  implC --> review(["review<br/>human: one checkpoint for the whole change"])
  review --> close["close<br/>task: changelog, PR body"]
```

**Why a linear plan fails.** The plan is linear and the prose version of it is
accurate, which is the point: shape is not the failure here, ownership is. Prose
step 4 is "open the PR", and by the time the model reaches it, it has held
continuous authority from the first edit to the push. The checkpoint lives in the
user's attention instead of in the run: the user has to notice that the work has
finished, and the model has to choose to stop, which is a choice a model under
"keep going" pressure reliably does not make. There is a second, quieter failure.
A session resumed an hour later has the transcript but not the position: the model
re-derives where it was from the last few messages, and re-deriving is how a step
gets done twice or skipped.

**What the host enforces here.**

- `impl-a` through `impl-c` have no path to `close` that avoids `review`. The
  cursor is a node id in the file, so it survives a session restart, a compaction
  and a context loss. `plan_graph_read` returns it in one call.
- An advance out of `review` fails with `PLAN_GRAPH_HUMAN_GATE` until the user
  releases the gate in the overlay; the step records `by: "user"`.
- A reviewer who wants changes does not get a second kind of edge, because a
  `human` node has exactly one exit (`protocol.md` §14). The objection is handled
  by editing the graph, which the protocol allows while the run is `running`:
  `add_node fix`, `add_edge fix → close`, then `update_edge` the
  `review → close` edge to point at `fix`. Three ops, `run.editCount` increments,
  `revision` increments, and the cursor has not moved.

```json
{
  "graphId": "feature-x",
  "baseRevision": 1,
  "ops": [
    { "op": "add_node", "node": { "id": "fix", "kind": "task", "title": "Address review", "instruction": "Apply the review comments.", "position": { "x": 240, "y": 600 } } },
    { "op": "add_edge", "edge": { "from": "fix", "to": "close", "kind": "success" } },
    { "op": "update_edge", "id": "e5", "patch": { "to": "fix" } }
  ]
}
```

## Case 5 — A shared team recipe committed to the repository

The release process, written once, committed, reviewed by PR and followed by
whoever runs it — human or agent. The gate is a host check; the retry loop is an
object in the file.

```mermaid
flowchart TD
  preflight["preflight<br/>task: clean tree, main, up to date"] --> changelog["changelog<br/>task: entry from the range"]
  changelog --> checks["checks<br/>check: run the gate, write the marker only on green"]
  checks -->|"failure"| rework["rework<br/>task: fix the failure, not the marker"]
  rework -->|"success"| checks
  checks -->|"predicate host path_exists .dsh/plan-graph/evidence/release-gate"| review(["review<br/>human: a second person signs off"])
  review --> tag["tag<br/>task: signed tag, push"]
  tag --> publish["publish<br/>task: pnpm publish"]
  publish --> announce["announce<br/>task: release note in the channel"]
```

**Why a linear plan fails.** A recipe's value is that it runs the same way every
time, and a prose recipe in `CONTRIBUTING.md` does not. Step 4 says "make sure CI
is green"; a model reads "make sure" as an instruction it can satisfy with a
sentence, and a hurried human reads it the same way. The prose form also cannot
express the retry: when the gate fails, the checklist either stops the release or
gets skipped, because there is no line saying "go back and fix it, then re-check".
Finally, a prose recipe is not data. It cannot be diffed by PR as a process change,
its steps cannot be counted, and an agent reading it gets a paragraph to interpret
rather than a shape to obey.

**What the host enforces here.**

- `checks` has a `failure` edge to `rework` and a `predicate`/`host` gate to
  `review`. Failure goes to `rework`; success is checked against the marker and
  otherwise stops with `PLAN_GRAPH_CONDITION_FALSE`. The two outcomes are separate
  objects, so skipping the retry requires deleting an edge, which is a visible
  diff.
- `rework` exists to make the retry explicit and to name its own failure mode: the
  node that fixes a red gate is the node most tempted to weaken the gate.
- `review` is `human`. The release does not proceed on the model's judgement of
  its own work.

**Committing it.** The graph is a file at `<cwd>/.dsh/plan-graph/release.json`,
so the recipe is committed with the repo and everything else in that directory
stays local:

```gitignore
.dsh/plan-graph/*
!.dsh/plan-graph/release.json
```

Two consequences of committing a file that also holds the run (`decisions.md`
ADR-009): the committed `run` block is the author's last run, which is harmless
but noisy, and re-running the recipe is a fresh `plan_graph_submit` of the same
graph, which writes `revision + 1` with a cleared `run`
(`protocol.md` §7 step 3). `index.json` and `revisions/` are local: they describe
one machine's history, not the team's process. The committed file is what a
reviewer reads, and `plan_graph_read` on it shows the model the same shape the
reviewer approved.

## What the five cases cover

| Case | Failure it addresses | Host mechanism it depends on | Stage it first works at |
| --- | --- | --- | --- |
| 1 Migration gate | shape + afterlife | `check` node, host `path_exists` predicate, `failure` edge, `run.path` | 2, host |
| 2 Incident triage | shape + ownership | two `decide` nodes, two `human` gates, `PLAN_GRAPH_CHOICE_REQUIRED` | 3, client — a human gate is only real when a human can press it |
| 3 Research spike | shape | `decide` with an `inconclusive` branch, per-node `tools` | 2, host |
| 4 Review checkpoint | ownership | `human` gate, `run.cursor` in the file, mid-run `edit` from the inspector | 3, client |
| 5 Team recipe | afterlife + shape | committed file, host predicate, retry loop, `maxRunSeq` | 2 for the run; the committed-file story lands at 4, because a recipe is committed once someone has finished it |

Staging is `design.md` §12 and nothing else: stage 1 is this corpus, stage 2 is
the host (four tools, store, revisions, projection, guard, and the panel service
driven by a harness with no browser), stage 3 is the client (overlay editor,
approve, human gate release, after-run redraw), stage 4 is install and record (a
stranger installs from the folder and reaches the editor). A case that needs a
human to click cannot be demonstrated before stage 3, which is why cases 2 and 4
list stage 3 rather than the stage their file format would allow.

What none of these cases need, and what the plugin therefore does not build:
parallel branches (`decisions.md` ADR-001), converting an existing `/plan` markdown
plan into a graph (ADR-005), and host-executed shell conditions (ADR-003).
