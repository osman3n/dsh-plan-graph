# Changelog

All notable changes to Graphy Planner (`@osman3n/dsh-plan-graph`) are recorded
here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- **`README.md` no longer claims the editor can create a graph.** It said "the agent
  proposes one with `plan_graph_submit`, or you build one in the editor"; the browser
  half has no `submit` path, so only the first half was true. The line now says what
  the editor actually does — free node-level editing of a graph that exists — and names
  the gap. Recorded as F1 in `docs/verification.md` and as known gap 5 in
  `docs/architecture.md`.

## [0.1.0]

The first version that installs and runs. Everything below is new.

### Added

- **A plan graph as a file.** Nodes and edges are a JSON document at
  `<cwd>/.dsh/plan-graph/<id>.json`, with the run and the path taken so far in the
  same file. The graph file is the source of truth; the id pattern is validated
  before any path is built.
- **Five node kinds** — `task`, `check`, `decide`, `delegate`, `human` — and **five
  edge kinds** — `always`, `success`, `failure`, `predicate`, `option`. Exactly one
  start node, derived as the only node with no incoming edge, never stored.
- **Four tools** for the model: `plan_graph_submit`, `plan_graph_read`,
  `plan_graph_edit`, `plan_graph_advance`. Refusals are successful calls carrying
  `ok: false`, a code and a message, so the model always gets text it can act on.
- **A transition table that validates moves.** For a `success` outcome the host
  prefers a true `predicate` edge, then `success`, then `always`; for `failure`, a
  `failure` or `always` edge; `skipped` only takes `always`. A `decide` node names
  its target with `to:` and must match one of its `option` edges.
- **Two tiers of conditions.** A host tier that evaluates `path_exists` /
  `path_missing` with `fs.stat` against the workspace, and a judged tier that
  requires a note of at least 20 characters, copied verbatim into
  `run.path[].attestation`. No host-executed shell condition exists.
- **A synchronous tool guard** that denies a tool the current node does not list —
  with a message naming the node, the refused tool and the allowed list — and
  records violations instead in `advisory` mode. Five tools are never denied: the
  four `plan_graph_*` tools and `ask_user_question`.
- **A `plangraph:policy` prompt section** (order 42) that states the current node,
  its instruction, its acceptance line, its allowed tools and every exit with its
  condition. It renders only while a graph is attached.
- **A human gate.** A `human` node cannot be advanced by the model; the host
  refuses with `PLAN_GRAPH_HUMAN_GATE`. The user releases it with **Continue the
  run** in the composer strip, which carries `by: "user"`. `state` reports
  `cursorKind` (additive) so the strip can recognise a gate from the summary it
  already polls, instead of loading the graph to find out.
- **An editor overlay** on `shell.overlay` (`plan-graph.canvas`, order 120): an SVG
  canvas with drag, wire, add, delete, undo, redo, zoom and fit; a node and edge
  inspector; and a legend that distinguishes taken from untaken paths. It returns
  nothing while closed, so the layer stays click-through.
- **A composer strip** on `conversation.composer.dock` (`plan-graph.strip`, order
  40) showing graph title, node count and the current node, with **Approve** /
  **Keep planning** while in review, an **Open** button whenever a graph is
  attached, and **Continue the run** when the cursor is a `human` node.
- **A per-turn card** on `conversation.chat.turnTail` (`plan-graph.turn`, order 30)
  naming what a turn did to the graph: submitted, edited, advanced, or waiting at a
  gate.
- **`/graphy`** and its forms: `/graphy`, `/graphy open <id>`, `/graphy list`,
  `/graphy off`, `/graphy off --force`. Plain `off` detaches and leaves the run;
  `--force` writes one `abort` step so the file records that the run ended.
- **A Typert panel service** (`plangraph`, seven methods: `list`, `load`, `save`,
  `submit`, `approve`, `reject`, `state`) as the only browser-to-host crossing, with
  the fifteen `PLAN_GRAPH_*` error codes and their protocol texts.
- **Seven config keys**: `storageDir`, `maxNodes`, `maxEdges`, `maxRunSeq`,
  `revisionHistory`, `advisory`, `guardAllow`. Limits above the hard ceiling are
  clamped at load with one warning line rather than rejected.
- **Bilingual strings** in `locale/en.json` and `locale/zh.json`, kept byte-identical
  to the runtime dictionaries in `client.locale.js`.

### Known limitations

- **The host enforces legality, not truth.** A `check` node's success edge is
  recorded in `run.path[].evidence` and nothing inspects it. A file predicate proves
  a path exists, not that the work happened.
- **No conversion from a Markdown plan.** `/plan` is untouched (ADR-005) and an
  existing prose plan cannot be imported. The design corpus records this as a real
  loss, not a deferral.
- **One cursor.** No parallel branches (ADR-001). `delegate` is a node kind that
  records an intent to hand work to a subagent; it does not start one (ADR-008).
- **Browser chunk delivery is contract-verified but not runtime-proven** in this
  repository. The loader and the host route both support package-local chunks and
  other installed bundles ship them, but no GUI session has opened this editor.
- **The client verification harness shims React.** It proves hook ordering, effect
  scheduling, re-render and DOM shape; it does not prove reconciliation and proves
  nothing visual.
- **`/graphy status` exists in code** (the command description and input hint
  advertise it, and the handler implements it) while `docs/protocol.md` §20.1
  freezes five forms without it.
- **No screenshots or recordings.** No GUI has been observed running this plugin.

### Decisions

Nine architecture decision records live in [`docs/decisions.md`](docs/decisions.md):
one cursor (ADR-001), graphs as files rather than session events (ADR-002), two
condition tiers and no host-executed shell (ADR-003), an overlay rather than a route
(ADR-004), a separate mode rather than a patch to `/plan` (ADR-005), evidence joined
from the session log rather than stored (ADR-006), the name split — Graphy Planner
the product, `/graphy` the command (ADR-007), `delegate` as a kind (ADR-008), and
the graph file committable while revisions stay local (ADR-009).
