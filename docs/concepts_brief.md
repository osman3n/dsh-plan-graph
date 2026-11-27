# Visible Plan Graph — concepts brief

Author: captain (with recon from `@deepseek-ai/dsh-plan-mode`, `@deepseek-ai/dsh-client-ui-plan`, `@osman3n/dsh-workflow-kit`)
Date: 2026-11-27
Status: draft, waiting on a human decision between three approaches

## The complaint, stated precisely

Plan mode today hands you a paragraph. It is one-dimensional in three separate ways, and they are worth separating because they need different fixes:

1. **Shape.** A paragraph cannot show that step 4 only happens if step 3 passes, or that step 5 is where you get to choose. Sequence is implied by prose order, so the reader reconstructs the graph in their head.
2. **Ownership.** You approve or reject. You cannot add a step, delete a step, or rewire a condition. The only edit channel is "keep planning" plus feedback, which costs a whole model round trip to express "move this before that".
3. **Afterlife.** Once approved, the plan is prose in a transcript. The run either followed it or did not, and nothing tells you which. Next week the same work is planned again from scratch.

The proposal: the plan is an **editable graph** that is the same object before, during, and after the run. Before, it is the plan. During, it is the progress board. After, it is the post-mortem and the editable recipe for next time.

## The invariant that decides whether this is real

A visual plan is worth building only if the picture is load-bearing:

> The model must read the graph, and the host must be in a position to refuse a move the graph does not allow.

If the graph is rendered but the model still receives prose, the graph is decoration and will rot the first time it disagrees with the prose. If the graph drives the model but nothing can refuse a move, it is a suggestion with better typography. Both halves are required.

## Three approaches, and what each one is actually buying

### A. Soft projector — graph compiles to text

The graph is the authoring surface; a renderer flattens it to an indented outline or Mermaid block that enters the prompt as a section. Nodes can carry conditions, but the model is trusted to honour them. No new tool, no state machine, works with any model, ships in days.

- Buys: shape and ownership at approval time; the plan document is now structured and diffable.
- Does not buy: any guarantee about execution. Conditions are prose the model may ignore. The "after the run" story is a static document.
- Honest failure mode: the agent drifts to step 6 while the UI still highlights step 3, and there is no mechanism that could have stopped it.

### B. Cursor state machine plus per-node tool policy — host-enforced

The graph is durable host state with a cursor. The agent gets four tools (`plan_graph_get`, `plan_advance`, `plan_edit`, `plan_submit`) and must advance explicitly. The host validates every transition: you cannot enter a node whose predecessor is unresolved, and you cannot take an edge whose condition is false. While the cursor sits on a node, `ctx.tools.guard()` on that agent's context denies tools the node does not allow. Conditions split into two tiers: host-evaluable (exit code, file exists, tool returned X) and model-judged (free-text predicate the model must justify in the advance call). The prompt section renders the graph from the graph itself, with the cursor marked, so there is exactly one source of truth.

- Buys: real control. The refusal is a tool denial with an actionable message, not a wish. Progress is observable because the cursor is projection state, not a UI guess.
- Costs: model friction (an extra tool call per node), a guard that can be annoying when a node's allowlist is wrong, and one more projection to keep replayable.
- Honest failure mode: a badly authored allowlist blocks the work, and the agent spends turns arguing with the guard instead of doing the task. Mitigation is config (a `strictNodes` switch, default off for `human` nodes) and a one-key "widen this node" in the editor.

### C. Node-per-subagent DAG on the workflow engine

Each node spawns a child agent with a scoped task; edges route on the child's structured result. The host owns the whole run, determinism is highest, and the graph is literally the program.

- Buys: the strongest possible guarantee, plus natural parallelism on fan-out edges.
- Costs: it stops being one conversation. Continuity, cost, latency, and the "edit the flowchart afterwards to change behaviour" story all become template engineering rather than one living artifact. Debugging a failure means reading N transcripts.
- Honest failure mode: a 12-node plan becomes 12 agents, most of them re-deriving context the parent already had.

### Recommendation

**B is the base, A is its mouth, C is an opt-in node kind.** B without A is unreadable to the model; A without B is theatre. C earns its place only for nodes that are genuinely separable (a research sweep, an independent review pass) and should be marked as `delegate` in the graph rather than being the default shape of everything.

## Data model (sketch, to be finalised in the design doc)

```
PlanGraph { id, title, revision, createdAt, nodes[], edges[], meta }
Node { id, kind: task | check | decide | delegate | human,
       title, instruction, tools?[], acceptance?, position{x,y} }
Edge { id, from, to, when: always | on_success | on_failure | predicate{text} | option{label} }
```

- `check` nodes exist to be passed or failed; they are where deterministic edges attach.
- `decide` nodes fan out to `option` edges. Resolving a decision can be the human's job at approval time — that is the one place where picking a branch is cheaper than describing it.
- `human` nodes are pause points: the run stops, the overlay opens, and a note or approval resumes it.
- Every node accumulates **evidence** — the tool calls and file writes from the session log whose step range belongs to that node. This is the feature a plain todo list cannot have, and it is nearly free: the session log already holds the calls.

## Runtime loop

1. Agent explores, then calls `plan_submit` with the graph (or the user draws it first and the agent plans inside it — both directions must work).
2. Host validates, persists, opens the editor overlay, and holds the approval. The user may edit nodes and rewire edges **before** approving; what gets approved is the graph as it stands at that moment, not the graph that was submitted.
3. On approval the cursor moves to the first node and the policy section activates. Each `plan_advance` result tells the agent exactly what is now legal: the node's instruction, its tool allowlist, and the outgoing edges with their conditions.
4. Conditions are evaluated on advance. A failed deterministic condition forwards to the failure edge if one exists, otherwise the advance is rejected with the reason.
5. Optional "hold": the user pauses at the cursor, edits a downstream node, resumes. The graph revision increments and the agent is told the change.

## After the run

- The executed path is drawn over the planned graph: taken edges solid, skipped branches dimmed, failed conditions marked at the edge, evidence attached per node.
- Editing the finished graph is the same editor. Saving creates revision N+1 and the next run uses it. A "compare revisions" view answers "what did I change after last time, and did it help" — the graph becomes a durable macro, not a transcript.
- Graphs live under the workspace (`.dsh/plan-graph/<slug>.json`) so they can be committed with the repository and shared, which is the only version of "reusable workflow" that survives a machine.

## Use cases this is actually for

1. **A migration with a verification gate.** Nodes: inventory, cut A, cut B, run the suite, ship. The edge from "run the suite" to "ship" is a deterministic predicate, so a red suite cannot reach the ship node. This is the case where a paragraph plan demonstrably fails today.
2. **Incident triage as a decision tree.** `decide` nodes on "is it the proxy or the app", each branch a short task chain, a human node before anything destructive. Reused verbatim next incident, with the previous run's evidence still attached.
3. **A research spike whose branch depends on the finding.** Two option edges out of the investigation node; the human picks the branch at approval time rather than reading a paragraph and hoping.
4. **A feature across many files with one checkpoint.** Linear task nodes, one `human` node after the diff exists, one `check` node before commit.
5. **A team recipe.** The same graph file handed to a colleague or to a subagent, because it is JSON in the repo.

## Non-goals

- Not a general BPMN/Visio tool. No swimlanes, no timers, no message events, no sub-process library.
- Not multi-user or real-time collaborative in v1.
- Not a subagent orchestrator in v1 — `delegate` nodes are a later slice, or a thin wrapper on the existing workflow engine.
- No automatic graph generation from a paragraph by an LLM in v1. Drafting can come later; the editor is the product first.
- Not a replacement for the built-in plan mode package. The built-in `/plan` keeps working; this is a separate mode with its own command and tool, which is also the safe way to avoid fighting an installed first-party plugin.

## Anti-goals

- A graph that never changes what the agent does.
- Storing the graph only in plugin memory or only in the browser. It must be durable, replayable, and recoverable from the session log plus the plan file.
- Parallel fan-out in v1. One cursor, one node at a time, no exceptions — parallelism is where the semantics get expensive and the UI gets unreadable.
- A canvas that needs a mouse. Keyboard add/delete/reorder must work, because half the value is editing a plan mid-run.

## Risks

1. **Model compliance.** A model that never calls `plan_advance` stalls the run. Mitigation: the prompt section states the contract, the first node's advance is trivial, and the guard's denial message names the exact tool to call. Fallback config: `advisory: true` downgrades the guard to a warning.
2. **Graph authoring effort.** Drawing twelve nodes is slower than typing a paragraph. Mitigation: plan mode drafts the graph; the human edits. Both directions matter.
3. **Surface constraints.** The Web client is a slot-based UI; a full-frame canvas is an overlay, not a new route. The design must commit to one slot strategy early or the work stalls.
4. **Two plan-ish modes confusing users.** Mitigation: one command, one chip, and the graph editor declares whether it is driving (`enforced`) or merely rendering (`advisory`) in its header.

## Staging

1. Idea and design documents, criticised, and approved by the human. Nothing else starts before that.
2. Host half: storage, projection, tools, guard, command. Verifiable with no UI at all.
3. Client half: node canvas in an overlay, add/delete/connect, condition editor, state colours. Verified against the installed plugin, never a mock page.
4. Install, exercise, and capture evidence. Then the repository: README, design docs, screenshots, commits.
