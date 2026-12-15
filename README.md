# Graphy Planner

An editable plan graph for DeepSeek Harness: the agent plans as a flowchart, the
host refuses moves the flowchart does not allow, and you can rewire the plan while
the work is running.

![A running plan: seven steps, five done, the cursor on one, and a branch that was deliberately skipped](docs/screenshots/01-canvas-running.png)

The cursor is the whole idea. It lives in a file, not in the conversation, so the
host can point at the step being worked on and refuse a move the graph does not
allow. Every picture in this README is a real capture of the shipped browser
files, taken by `scripts/demo.mjs` and decoded after capture.

Plan mode gives you a paragraph. The agent writes "first inspect the migrations,
then add the column, then run the suite, and if it fails, roll back", you read it,
you approve it, and from that moment the paragraph is a text file in the
conversation. Nothing checks that the agent did those things in that order.
Nothing records which branch it took when the suite failed. When the plan needs to
change mid-work you send a message and the plan on screen stays as wrong as it was.
Graphy Planner replaces that paragraph with a graph: nodes with kinds and per-node
tool allowlists, edges with conditions, and a single cursor the host moves only
when the move is legal.

## The invariant

> The model must read the graph, and the host must be in a position to refuse a
> move the graph does not allow.

Both halves are load-bearing, and each is implemented three times over.

The model reads the graph from three places, all generated from one file: a
`plangraph:policy` prompt section that states the current node, its instruction,
its acceptance line, its allowed tools and every exit with its condition; the
result of `plan_graph_advance`, which returns the new legal set; and
`plan_graph_read`, which returns the whole graph on demand.

The host refuses in three places, all in the Node process: `plan_graph_advance`
validates every move against the transition table and returns one of eighteen
codes instead of moving; a `human` node cannot be advanced by the model at all;
and a synchronous tool guard denies a tool call that the current node does not
list.

What that buys is a plan that cannot be silently skipped. A node is not "done"
because the model says so in prose — the cursor is in the file, the step is in
`run.path`, and a tool the node does not allow is refused with a message naming
the node and the allowed list.

What it does not buy is described under [What it does not
do](#what-it-does-not-do), and the honest sentence is this one, from
[`docs/design.md`](docs/design.md):

> The host enforces **legality**, not **truth**. It can refuse a move the graph
> does not allow. It cannot prove the test suite passed, because it did not run
> it and does not read exit codes out of the log.

## Install

The plugin is a bundle: one package directory with a `cordis.patch.yml` that
inserts one plugin row. Current release is
[v0.2.0](https://github.com/osman3n/dsh-plan-graph/releases/tag/v0.2.0); clone it
wherever you keep checkouts.

```powershell
git clone https://github.com/osman3n/dsh-plan-graph
```

```powershell
# from a DeepSeek Harness session
plugin_manager install_bundle "<path to this checkout>"
```

The package is `@osman3n/dsh-plan-graph`. The patch inserts one plugin row
(`plan-graph`). Reload the app after installing if the tools do not appear
immediately.

If `plugin_manager` is not among your tools, point the desktop app at the same
directory instead: **Plugins** → **Add plugin**, then choose the folder that holds
this `package.json`.

The package has no dependencies, no build step and no `node_modules`. Installing
it is a copy plus one patch row; nothing is compiled.

### Seeing it without installing it

You do not need a DSH window to look at the canvas, and you do not need to trust a
screenshot:

```powershell
# from the directory that holds this package.json
node scripts/demo.mjs            # rebuild docs/screenshots/ from scratch
node scripts/demo.mjs --keep     # keep the shots that already pass, redo the rest
node scripts/demo.mjs --self-test # prove the check still has teeth
node scripts/demo.mjs --only=canvas,node
```

It needs Chrome and Node 24. The only thing you install is React's UMD builds,
which the page has to load from disk:

```powershell
npm i --no-save react@18 react-dom@18     # once; the plugin itself stays dependency-free
```

No Playwright, no Puppeteer, no test framework: Node 24 has a global `WebSocket`,
and that is the only browser automation it uses. `npm i --no-save` deliberately
does not touch `package.json`, so installing the plugin is still a copy.

One test needs a real Cordis rather than a stub — the one that proves `ctx.remote`
throws without an `inject` declaration, which is the bug that once made the switch
do nothing while every fake-ctx test stayed green. Cordis is on npm, so:

```powershell
npm i --no-save @deepseek-ai/cordis    # makes `node tests/inject.mjs` actually run
```

Without it that test skips loudly (exit 77) instead of passing, and the run
reports one skipped instead of claiming a green suite. With it, `64/64 tests
passed`.

Verified from a fresh `git clone` on a machine that had never run the demo:
`tests/` holds 64 test files, every one of them ran but the Cordis test (that
clone had no `node_modules` at all), then `npm i --no-save` and all 14 routes
capture.

The demo run regenerates the fourteen PNGs and, on the machine they were
captured on, leaves `git status` empty: the pictures in this file are what the
current code draws and not a snapshot someone forgot to refresh. The bytes are
not identical across platforms — text antialiasing differs — which is why CI
runs the demo but deliberately does not `git diff --exit-code` the screenshots. This
revision was re-measured the same way: `64/64 tests passed`, 155 checks pressed
in the browser, no file changed. Earlier revisions of this paragraph quoted
53/53 and 87/87 controls, from before the suite grew. It copies the five
browser chunks and the React UMD builds into `.demo/`, serves that folder,
drives headless Chrome over the DevTools protocol, runs the in-page check, and
captures one PNG per route.

It exits non-zero on a blank or truncated PNG, on an uncaught console error, on a
failed self-check, or on a route whose assertion count dropped — so a broken canvas
fails the build instead of shipping a picture of nothing. `.github/workflows/verify.yml`
runs this file, the test suite and the click-through on every push, so that failure
arrives with the commit rather than the release. The workflow is deliberately thin: it
calls the same commands this README tells you to run, because a CI that checks
something else is a second source of truth, and `tests/readme-counts.mjs` exists to
keep there being only one.

`--self-test` is the part worth trusting. It re-introduces the seven defects this
work existed to fix, one at a time, and fails if the check does not go red for each:

| reintroduced defect | must turn red |
| --- | --- |
| `clip-path` back on the card | `clip.ink`, `clip.ports` |
| the title box shorter than one line | `clip.truncation` |
| `run.states` and `run.cursor` taken away | `state.nodes`, `state.edges` |
| the world pinned to 30%, as if fit never ran | `fit.scale` (and `fit.anchor` falls with it) |
| two cards stacked on each other | `layout.overlap` |
| a legal scale, but pinned top-left | `fit.anchor` |
| all five kinds flattened to one silhouette | `palette.distinct` |

A code with no marker is one the injection has to break. A code the run marks
with `*` broke on the way and is not required: a defect that disturbs one property
is the point, a defect that disturbs two is still a defect, and a check that
reports the second is not making the first less true. `fit.anchor` beside
`fit.scale` is that case — the harness pins the world, and the anchor loses its
reference with it.

## Use

Type `/graphy`. The mode turns on, the policy section starts rendering, and the
result prints the five forms below. The agent now knows it is expected to plan as
a graph. The editor raises itself when a plan arrives waiting for a decision; it
does not pop open merely because the mode came on.

The command surface is five forms:

| Command | What happens |
| --- | --- |
| `/graphy` | Turns the mode on. The result prints the command list; the overlay raises itself when a plan arrives waiting for you. |
| `/graphy open <id>` | Turns the mode on and attaches the graph with that id. A missing file is an ordinary state, drawn by the overlay. |
| `/graphy list` | Turns the mode on and prints the stored plans, with the id each needs. |
| `/graphy off` | Detaches the mode: the policy section stops rendering and the tool guard stops enforcing. The graph file and its run are untouched. If a run is running or blocked, the result names the node it is paused at. |
| `/graphy off --force` | Detaches and aborts the run, writing one `abort` step so the file records that the run ended rather than simply stopping. |

`/graphy off` never deletes a file, and a run left by a plain `off` resumes at
the same node when you turn the mode back on. Only `--force` ends a live run, and
it records the ending in `run.path`.

> `/graphy status` also exists in this build — the command description and its
> input hint advertise it — although [`docs/protocol.md`](docs/protocol.md) §20.1
> freezes the five forms above. Documentation follows the code here; the sixth
> verb is an addition, not a replacement.

### The four tools the model gets

| Tool | Purpose |
| --- | --- |
| `plan_graph_submit` | Create or revise a whole graph. Validation returns every problem at once, each with a path and a code, so one round trip fixes several mistakes. A graph that fails validation is not persisted. A saved graph starts in `review`. |
| `plan_graph_read` | Read the attached graph, or a named one: current node, instruction, acceptance line, allowed tools, every exit with its condition, and the steps taken so far. This is also how the model recovers after any refusal. |
| `plan_graph_edit` | Change a saved graph at a known revision with 1–40 ordered operations (`add_node`, `update_node`, `remove_node`, `add_edge`, `update_edge`, `remove_edge`). Mid-run, the cursor node and the edge the run arrived on are locked. Nothing is written on a refusal. |
| `plan_graph_advance` | Record the outcome of the current node and move the run. The host picks the exit; the model does not choose which edge is taken except on a `decide` node, whose `option` edges are named explicitly. |

A refusal is a successful tool call carrying `ok: false`, a code and a message:
the model always gets text it can act on rather than a transport error.

### What you see at each stage

| Stage | Where | What is there |
| --- | --- | --- |
| The graph arrives | Editor overlay | The canvas opens on the new graph in `review`. Nodes are drawn by kind; the start node is the only one with no incoming edge. |
| You edit before approving | Editor overlay | Drag nodes, rewire edges, change a condition, delete a branch, edit a node's instruction, acceptance line or tool allowlist in the inspector. What gets approved is the graph as it stands, at revision N+1 if you changed anything. |
| You decide | The review row | **Approve** starts the run; **Keep planning** sends the agent back with the note typed beside it. Both buttons sit in the row that asks the question, not in the toolbar. |
| Work runs | Plan tab | The canvas shows the run: the cursor node is badged, the taken path is solid, the untaken branches dim. |
| A node needs you | Canvas toolbar | The run stops at a `human` node and the toolbar names it. The model cannot leave it — the host refuses with `PLAN_GRAPH_HUMAN_GATE` — and **Continue the run** appears in the toolbar for exactly as long as the cursor is a `human` node. The control is derived from the document on screen, so it can never appear for a graph you are not looking at. |
| A turn touched the graph | Below the turn | One card naming what happened: submitted, edited, advanced to node X, or waiting at a human gate. |
| Afterwards | Editor overlay | The taken path is drawn solid; skipped branches are dimmed. Editing and saving creates revision N+1. |

Mouse in the canvas: drag a card to move it, drag empty space to pan, drag from a
card's right-hand port to another card to rewire it, Shift-drag empty space to
select a region, and double-click a card to open the inspector.

Touch in the canvas: one finger pans, two fingers pinch to zoom, and a tap opens a
card the same way a click does.

Keyboard in the canvas: `n` adds a node, `Enter` opens the inspector, `Delete`
removes the selected node or edge, `Escape` closes the editor (or the `⋯` menu
first, if it is open), the arrow keys move between nodes, `+` and `-` zoom, `0`
fits the graph to the view, `L` lays the graph out in ranks, `Ctrl+Z` undoes,
`Ctrl+Shift+Z` redoes, `Ctrl+S` saves. `Tab` is not a canvas shortcut: it moves
between the editor's controls like it does anywhere else, and in the overlay it
wraps at both ends — the dialog says the page behind it is inert, so it keeps
that promise.

`Enter` is how the step you just selected is reached. The pane is a sibling of
the canvas, so tabbing from the top of the editor crosses nine canvas controls
before it arrives; `Enter` puts the caret in the selected step's instruction box
in one keypress, which is the path the keyboard actually uses. Measured, not
assumed: with nothing selected, `Enter` picks the first step and focuses its
instruction box in the same press.

The toolbar keeps three things: **Add step**, a `⋯` menu, and the commit group
that changes with the run (`Save` only while there is something to save, and
`Continue the run` at a human gate; the review decisions live in the row that
asks for them). The menu
holds the commands that act on the whole plan rather than on one step: undo,
redo, `Edit goal`, auto-layout, fit, zoom, the legend toggle, and `Delete` once
something is selected — the same command the `Delete` key runs. Reload sits with
them and asks once when there are unsaved changes, because re-reading the file
throws the working copy away. `Approve` has two homes — the review band and the turn
card — and both call the same handler. The overlay's `×` asks
the same question for the same reason: on a dirty plan it becomes
`Discard changes and close` and needs one more press, while `Escape` backs out of
the question rather than answering it. The composer is hidden while the Plan tab
is open, so the graph gets the whole height; closing the tab brings it back. That
rule keys on `body.pg-view-open` plus the one attribute the platform publishes
beside the composer, and the demo page used to have no composer at all — so for
as long as the rule existed, nothing measured it. The page now carries an inert
seat for it and one check reads the computed `display` in both homes.

The tab follows the same rule, which it did not always do. A tab cannot be
closed, so the editor drew no Close there at all — and `Escape` inside it left
the tab on the first press and dropped the working copy with no word: measured,
eight cards, one `Escape`, the host told to leave, and coming back painted the
seven the file still had. Both homes now ask once. On a dirty plan the head
grows one button, `Discard changes and leave`, and `Escape` arms it rather than
the leaving; a clean plan shows nothing, because there is nothing to ask.

**It takes its colours from the app, in both palettes.** Nothing here picks a
hue of its own: every surface names a `--dsw-*` token, so switching the app to
dark switches the editor with it — the card ring, the edge strokes, the chip hues
and the legend follow without a second stylesheet. Three alpha values are the
whole exception, and they are not colours: the two panel shadows and the scrim
behind the overlay need translucency the alias set does not offer, so they stay
`rgba()` literals. `tests/colours.mjs` allows exactly those three strings and
fails on any fourth, which is what a hex-only guard was missing. `docs/screenshots/13-canvas-dark.png`
is the same fixture as `01-canvas-running.png` for exactly that comparison.

One exception is deliberate. The smallest labels do not use the host's
`--dsw-alias-label-caption` or `--dsw-alias-label-tertiary` directly, because
those are meant for large or decorative text and measure 2.13:1 and 3.71:1 on
white. At the 9–13px this editor uses them for — "Done", the revision count, the
sentence telling you to select a node — that is under the WCAG AA floor. So the
canvas declares `--pg-text-dim` and `--pg-text-dimmer` once, each a `color-mix`
of the host token toward the host's primary label. One declaration darkens in
the light palette and lightens in the dark one, which is why the same two
variables hold in both themes and no rule needs to know which theme is active.
The kind chips keep their hue and lose only a step of lightness: the amber dot
is how a fork is recognised at a glance, so it stays amber.

The overlay is a `shell.overlay` surface rather than a page of its own, because a
plugin has no router. It returns nothing while closed, so the layer stays
click-through and never blocks the app underneath, and it portals its dialog to
`document.body` so the composer cannot clip it.

## Two modes

Every graph carries `meta.enforcement`, and the effective mode is what the UI
header shows.

| Mode | Behaviour |
| --- | --- |
| `enforce` (default) | The guard denies a tool the current node does not list, with a message naming the node, the refused tool and the allowed list. The refusal is visible to the model and to you. |
| `advisory` | Nothing is denied. A tool outside the node's allowlist is recorded — up to 20 violations per step — and the next advance reports `advisory: true` with the count. The overlay marks the node as outside its allowlist. |

There is one config key that overrides every file: `advisory: true` in the patch
config forces `advisory` on all graphs, whatever their `meta.enforcement` says.
The panel's `state` method reports the effective mode after that override, so a
file saying `enforce` reports `advisory` on an advisory host.

Pick `enforce` when the point is to constrain an agent you do not fully trust in a
workflow you do trust, and a denial you have to read is better than quiet drift.
Pick `advisory` while you are still writing graphs, or on a host where a denial
would strand the agent mid-task with no human watching. Advisory still produces
the record; it just does not stop anything.

## What it does not do

- **It does not verify work.** Legality, not truth. A `check` node's success edge
  is recorded in `run.path[].evidence` and nothing inspects it — exactly how a
  todo list behaves. The one condition the host can evaluate itself is a file
  predicate: `path_exists` / `path_missing` against a path in the workspace. That
  cannot be faked by a claim, but it also proves only that a path exists: a marker
  file is evidence that someone wrote the marker.
- **It does not convert an existing Markdown plan into a graph.** Keeping `/plan`
  untouched was a deliberate trade ([`docs/decisions.md`](docs/decisions.md),
  ADR-005) and this is the cost of it: if you have a prose plan today, you cannot
  import it in 0.2.0. You retype it, or the agent submits it as a graph from
  scratch.
- **It does not fan out.** One cursor, one node at a time (ADR-001). The `delegate`
  node kind records that a step is best handed to a subagent; it is a kind, not an
  executor (ADR-008), and it does not start anything.
- **It does not run shell commands as conditions.** Two tiers of condition exist:
  a host file check, and a judged predicate that requires the model to supply a
  note of at least 20 characters, copied verbatim into the file as an attestation
  (ADR-003). There is no third tier where the host executes your command.
- **It does not replace plan mode.** `/plan` still works exactly as before. The
  two modes compete for the same moment, which is why `/graphy` has to be typed
  rather than appearing on its own.
- **It is not BPMN and not multi-user.** No swimlanes, timers, message events or
  sub-process libraries; no two people moving one cursor.
- **It does not design your process for you.** The agent proposes a graph with
  `plan_graph_submit` — and with the mode armed and no graph attached, its prompt
  says to turn the work into one, which is the whole point of the switch. Two
  model calls help with the wording and nothing else: **Expand with AI** turns a
  rough note on one node into that step's instruction — the name and the kind stay
  yours — and **Draft start and result** fills the plan's framing. Neither call can add,
  remove or rewire a node, and neither one submits anything — you press
  **New plan** to start from a single blank step, or reshape an agent's proposal
  in the editor, which can add, remove, rename and rewire nodes freely.

## Opening it

The **Plan graph** button beside the model selector, in `conversation.input.right`,
is a switch and only a switch. It arms or disarms the mode for this session; it does
not open anything. While the mode is on the whole control turns green and
`aria-pressed` says so, and while it is off it stays neutral. Colour is not the only
signal: the accessible label spells the state out in words ("Plan graph — Active for
this session"), so the difference does not depend on seeing green. Clicking it runs
`/graphy` or `/graphy off` on the session.

Arming it changes what the next turn is asked to do. With the mode on and no graph
yet submitted, the model is told to turn the work into a plan graph and call
`plan_graph_submit` — one node per step a person would recognise as a step, a start,
an expected result, a branch only where the path really branches. It is also told
that submitting only proposes: nothing runs until you approve the graph, so it does
not begin the work in that turn. What you get back is a graph to preview, not a
paragraph to approve.

When a plan arrives while the switch is on, it opens by itself. The switch watches
the attached graph, and the editor opens on one it has not seen before — so a turn
that submits a plan shows you the plan instead of leaving you to go looking. The
first graph seen after a page load is only remembered, never popped, and a push that
touches the same graph does not re-open it.

That automatic reveal is the overlay, not the tab, and the difference is a platform
limit rather than a preference: a plugin cannot switch the conversation to another
View tab, because the selected view is React state inside a module-local store
(`dsh.conversation`) that is never provided as a service. A plugin can be a tab and
can repaint itself when the plan changes, but it cannot pull you over to itself. So
submission opens the dialog — the one surface this plugin owns — and the tab follows
along quietly.

A plan belongs to the chat that made it. Turning the switch off and on again later
reattaches the plan this conversation was working on, because the attachment is
rebuilt from this session's own log; a fresh chat with nothing of its own says so
and asks for a new plan rather than borrowing one. The files themselves are still
shared: `/graphy list` shows every plan in the workspace and `/graphy open <id>`
attaches one deliberately.

The editor itself lives in two other places. One is the hosted `shell.overlay` layer,
which is click-through, so the editor portals its scrim and dialog to
`document.body`; without the portal the composer's containing block traps the
overlay in its own stacking context and the panel paints under the rest of the
chrome, whatever `z-index` it asks for. The scrim closes on a click outside the
dialog, and `Escape` closes it once the canvas has taken the key.

The other is a tab of its own. In the row where **Context**, **Fleet** and
**Statistics** live, a **Plan graph** tab sits between Fleet and Statistics and shows
the identical canvas — no scrim, no dialog, nothing to close, because the tab strip
is already how you leave. It is the same component in a different frame, so an edit
made in the tab and an edit made in the dialog cannot disagree.

This is the view to work in. Selecting a node opens its fields on the right; typing
there is ordinary editing, and the model prompt is a collapsed row you open only for
the node you want more detail on. The chat is not part of this view, so nothing you
type here competes with it.

Inside the canvas, the legend in the corner names what the node and edge colours
mean. Drag its title to move it, or press `×` to fold it into a tab in the corner;
press the tab to bring it back. Where it sits is remembered by your browser, not by
the plan — moving it does not dirty the graph or create a revision.

## Reading a step

Click a node and the sidebar opens on that step. A short card names the kind and the step,
prints the verdict, the note and the tool allowlist only when the step sets them, and folds
everything it does not set into one quiet line — so the pane is a list, not a form. Under it
is the one field most edits want: the instruction, with **Submit**. Nothing is saved until
you press it, and **Revert** puts the old text back. The title, the acceptance line, the
tools and the note are behind **Step details**, which starts collapsed.

The step kind is deliberately *not* a field there. Retyping a step has rules — a `decide`
needs two branches to exist at all, and leaving one rewrites each branch — so the way to do
it is to right-click the step on the canvas, where those rules are enforced.

Nodes are drawn as a flowchart rather than a uniform list of boxes: a `task` is a rectangle, a
`check` has the doubled edges of a document, a `decide` has amber trim, a `delegate` has
blue trim and a `human` gate is a stadium with black trim. Run state and kind are separate
signals — the ring says where the run is, the kind chip (dot, border and label) says what
kind of step it is.

## Writing steps, with or without help

A step carries a title, a kind, an instruction, and an optional acceptance line
that says how you will know it is done. You can type all of them. If you would
rather not, select the node, type a few words into **Rough note**, and press
**Expand with AI**: one small model call writes the instruction, and the result
lands as a single undo step. Nothing is saved by the expansion itself, so
rejecting it costs one `Ctrl+Z` and no revision.

The model writes the instruction and nothing else. The step already has a name and
a kind that you chose, and a reply that renames the step you are reading is a
surprise, not a service — so the prompt asks for one field, and the parser returns
one field even when a model answers with three. The prompt carries a sentence per
kind, because what an instruction should say depends on what kind of step it is: a
`check` is told what verdict counts as passing, a `delegate` is asked what must
come back. The parser tolerates the wrappers models add around JSON — code fences,
"Sure! Here you go:" — because that is conversational noise, and is strict about
the instruction, because that is the plan. An over-long instruction is trimmed to
the field limit instead of failing the whole expansion: a model overshooting by a
sentence should cost a sentence.

Every plan also has a **framing**: a start line and an expected result, both
optional, both 400 characters. They live in one place — a row of two fields
directly above the canvas toolbar, so you can read a plan's intent without
clicking anything — and **Draft start and result** at the end of that row fills
both from what you have written so far. The fields commit when you leave one, so a
sentence is one undo step, and clearing one removes it rather than storing a blank.
There used to be a second, independently editable copy of the same two fields in
the inspector's empty state. Two boxes over one pair of values means the plan says
whatever you typed in last, and a screenshot of the real overlay showed both at
once, one above the other; the row is the copy that survived, because it is the one
that stays visible whether or not anything is selected.

They are informational — the entry point is still derived from the edges, and the
`Start` badge on the canvas follows a rewiring immediately — but they reach the
model through the prompt section, so the agent working step four can still see
what the plan was for. When the prose and the wiring disagree, the wiring wins and
the badge is what shows you.

## Where the files live

Everything is under the session's working directory:

```
<cwd>/.dsh/plan-graph/
  index.json                 a rebuildable cache of ids, titles and runs
  <id>.json                  the graph, the run, and the path taken so far
  revisions/<id>/r<N>.json   the newest 20 revisions of each graph
  revisions/<id>/.keep       keeps the revisions directory after r1
```

The graph file is the truth. Two other layers hold copies of pieces of it, and
neither is authoritative: a per-session in-memory cache that the synchronous tool
guard reads, and a `plangraph` session projection that carries attachment only
(`{active, graphId, touch}`). A missing cache entry means "no guard", never "deny
everything" — that distinction is what makes a plugin reload harmless.

Because the file is a plain JSON document in the workspace, it can be committed.
That is the fifth use case in [`docs/use-cases.md`](docs/use-cases.md): a team
recipe that lives in the repository and is reviewed like code. Keep the local
bookkeeping out of the commit:

```gitignore
.dsh/plan-graph/*
!.dsh/plan-graph/release.json
```

## What it looks like

These are real captures of the shipped browser files, taken by `scripts/demo.mjs`.
Every one is decoded after capture, so a blank PNG fails the run instead of being
committed.

**A plan waiting for a decision.** This is the moment the plugin exists for: the
agent has proposed a graph, nothing has run, and the top of the window says so and
asks what should change. The sentence typed there is handed to the model verbatim,
so "keep planning" is an instruction rather than a dismissal. The plan's own start
and expected result sit under it, so a plan that cannot state either is visible as
one.

![A plan in review, with the feedback field above the graph](docs/screenshots/01b-canvas-review.png)

**A running plan.** The cursor is `triage`; everything before it is `done`, the
deliberately failed branch is red and dashed, and the untouched branch from
`triage` to `report` is dim. The graph is fitted and centred — 448px above and
below it at 1926x1047, 56px either side.

![A running plan: seven cards, five done, one current, one skipped](docs/screenshots/01-canvas-running.png)

**The same plan, in the app's dark theme.** Not a second stylesheet and not a
setting: every colour is a `--dsw-*` token, so the editor is dark because the app
is. The card rings, the edge strokes, the chip hues and the legend all follow.
Compare it with the image above — same geometry, same layout, inverted palette,
which is what a token-only design should look like and had never been looked at.

![The same plan in the dark palette](docs/screenshots/13-canvas-dark.png)

**One step, opened.** Selecting a card fills the side pane: what the step is, what
it must return, which tools it may use — then the fields you edit. The model prompt
is one collapsed row, not a chat box.

![A node pane showing the instruction, acceptance and edit fields](docs/screenshots/02-node-pane.png)

**Every kind of step in one row.** Task, check, decision, delegate and human. The kind
is a coloured dot in the chip rather than a shape, because a diamond keeps only half
of its own width for text and clips the ports that make a card connectable.

![One of each node kind in a row](docs/screenshots/03-palette-kinds.png)

**Parked on a human gate.** The cursor stands on `Acknowledge the console gate`, so
the toolbar offers **Continue the run** instead of **Approve**, the smoke check to
its right is dashed red, and the delegate after it is still pending.

![A run parked on a human gate, with a failed branch beside it](docs/screenshots/04-canvas-gate.png)

**The editor as you actually meet it.** The overlay opens on the plan the session is
attached to, with the plan's framing across the top and its run state in the header,
and closes with one press of the `×` or Escape. Everything in this frame — the
canvas, the side pane, the legend, the toolbar and its overflow menu — is operated
by `npm run clickthrough`, which presses each control and asserts the host call it
produced.

![The editor overlay, opened on an attached plan](docs/screenshots/08-overlay-entry.png)

**Choosing which plan to open.** With nothing attached yet the overlay lists what is
stored: title, revision, size and the last run state, each row opening on press and
delete asking twice. **New plan** submits a fresh draft and opens it.

![The plan index listing two stored plans](docs/screenshots/09-overlay-index.png)

**The switch beside the composer.** One press turns the mode on for the session; the
dot says which way it currently stands. The tooltip names the state in words, because
a six-pixel dot is not a sentence.

![The plan-graph switch beside the composer, armed](docs/screenshots/10-launcher-pill.png)

**A narrow window that admits it.** A seven-step plan does not fit every window.
Measured on the full-window canvas: at 900x800 the viewport is 53px short and cards run
past its right edge, so the editor keeps the plan at the 55% floor where titles stay
readable and says in the corner that part of it is off screen; pressing that fits the
whole plan. By 950 the overflow is 3px and the notice is gone, and at 1024 the plan fits
with room. The embedded overlay is narrower than the window around it, so the same fixture
still clips at 1000px — which is the size `11-narrow-window.png` uses rather than the
1280px an earlier draft claimed. The notice is a statement about geometry, and geometry
makes it false again as soon as the window grows.

![A 1000px window with the overflow hint in the corner](docs/screenshots/11-narrow-window.png)

**The card the run leaves in the conversation.** After a turn that submits, edits,
advances or pauses a graph, one compact card sits under that turn: what happened, which
plan, where the run stands, and one button that opens the editor on it. It is the only
surface at chat scale, so it stays four lines — a gate is a pause rather than a failure,
and the card says so in its own words instead of borrowing the "advanced" headline.

It took a second pass to make that true. The card shipped reading a store that nothing in
the product ever wrote to: `noteTurn` existed, was exported twice, and was called only by
tests, so `lookupTurn` answered `null` for every turn of every real session and the card
declined to render — a dead feature shaped exactly like a working one, under a paragraph
promising it. The feeder is now the same one the shipped schedule plugin uses. Each
mutating tool persists a four-field record through `presentationMeta`, the core keeps it
on `tool/result.meta`, and a state-only `ConversationNodeDefinition` folds it into
`turn.data`. Nothing has to survive in memory, because the session's own events do: the
card reads the same record after a reload. `plan_graph_advance` names no graph in its
result — §10 is the wire format and a card is not a reason to change it — so the record
carries whatever the caller said, and the card finishes the sentence from the projection
that already knows which plan is attached.

![The turn card for a plan paused at a human gate](docs/screenshots/12-turn-card.png)

## The runtime loop

```mermaid
flowchart TD
  enter["/graphy"] --> draft["agent explores, calls plan_graph_submit"]
  draft --> valid{"valid?"}
  valid -->|"problems"| draft
  valid -->|"accepted"| review["run.status = review<br/>the editor opens"]
  review -->|"Keep planning"| draft
  review -->|"Approve"| run["run.status = running<br/>cursor = start node"]
  run --> work["node runs under the tool guard"]
  work --> adv["plan_graph_advance"]
  adv --> pick{"outcome"}
  pick -->|"success"| takeS["true predicate, else success, else always"]
  pick -->|"failure"| takeF["failure, else always"]
  pick -->|"skipped"| takeA["always only"]
  pick -->|"blocked"| held["run.status = blocked<br/>cursor unchanged"]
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

The edge kinds are `always`, `success`, `failure`, `predicate` and `option`; the
node kinds are `task`, `check`, `decide`, `delegate` and `human`. A `decide` node
names its target with `to:` and the run must match one of its `option` edges, so a
decision tree cannot be traversed by guessing. A `human` node is released with
`by: "user"` — **Continue the run** in the canvas toolbar, which appears whenever
`state` reports the cursor as a `human` node. The host accepts an optional note
with the release and injects it into the agent; nothing collects one on screen yet.

## Layout

| Path | Lines | What it is |
| --- | --- | --- |
| `index.js` | 1074 | Host entry: config schema, the four tools, the guard, the prompt section, the panel service, the session projection, the `/graphy` command. |
| `lib/graph.js` | 1546 | Pure model: enums, patterns, limits, the validator and the transition table. No I/O, no context. |
| `lib/store.js` | 631 | The file store: read, write, temp+rename, revisions, `index.json` rebuild and staleness check, abandoned-temp sweep. Filesystem only. |
| `lib/tools.js` | 802 | The four `ToolDefinition` objects, including the host-tier condition resolver, and the `presentationMeta` that feeds the turn card. |
| `lib/guard.js` | 200 | The synchronous tool guard and the per-session cache it reads. |
| `lib/panel.js` | 712 | The Typert panel service: eleven methods and the refusal builders with their protocol texts. |
| `lib/expand.js` | 155 | The prompts and parsers behind those two model calls, kept away from the transport so they can be tested without a model. |
| `lib/projection.js` | 172 | The `plangraph` session projection: attachment only. |
| `client.js` | 2218 | Browser entry: locale registration, the panel bridge, the overlay lifetime. |
| `client.canvas.js` | 5498 | The SVG canvas: drawing, dragging, wiring, keyboard. |
| `client.inspector.js` | 1163 | The node and edge inspector. |
| `client.surfaces.js` | 1255 | The per-turn card and the state-only `ConversationNodeDefinition` that feeds it, plus the surface store and the two decision methods (`decide`, `releaseGate`) behind it. The composer strip it used to own was deleted on request; the gate control now lives in the canvas toolbar. |
| `client.locale.js` | 496 | The dictionary the browser registers at runtime (`locale/*.json` is metadata for the plugin manager; a browser bundle cannot read it). |
| `cordis.patch.yml` | 3 | The one-row bundle patch. |
| `locale/en.json`, `locale/zh.json` | 200 each, in 199 top-level groups | User-visible strings for the plugin manager, English as the source of truth. |
| `docs/` | — | The design corpus: `concepts_brief.md`, `design.md`, `protocol.md`, `decisions.md`, `use-cases.md`, plus `architecture.md` and `prior-art.md`. |

The design corpus is the long form. [`docs/protocol.md`](docs/protocol.md) is the
frozen data contract (types, the eighteen error codes, limits, the file layout).
[`docs/decisions.md`](docs/decisions.md) records nine ADRs and why each
alternative was rejected. [`docs/architecture.md`](docs/architecture.md) explains
the seam between the Node half and the browser half.
[`docs/prior-art.md`](docs/prior-art.md) compares this against plan mode, todo
lists, LangGraph, n8n, Dify and a Markdown plan in a repository.
[`docs/use-cases.md`](docs/use-cases.md) walks five concrete graphs.

## Configuration

All keys are optional and all are validated at load; limits above the hard ceiling
are clamped with one warning line rather than rejected.

```yaml
- insert:
    - id: plan-graph
      name: '@osman3n/dsh-plan-graph'
      config:
        storageDir: .dsh/plan-graph
        maxNodes: 80
        maxEdges: 160
        maxRunSeq: 400
        revisionHistory: 20
        advisory: false
        guardAllow: []
```

| Key | Default | Effect |
| --- | --- | --- |
| `storageDir` | `.dsh/plan-graph` | Where graphs live, relative to the session working directory. |
| `maxNodes` | `80` | Ceiling `200`. Enforced at submit and edit, not at load. |
| `maxEdges` | `160` | Ceiling `400`. |
| `maxRunSeq` | `400` | Ceiling `2000`. A run that reaches it stops with `PLAN_GRAPH_RUN_TOO_LONG`, which is how a retry loop is prevented from spinning forever. |
| `revisionHistory` | `20` | Ceiling `100`. How many revisions per graph are kept on disk. |
| `advisory` | `false` | Forces `advisory` on every graph, whatever the file says. |
| `guardAllow` | `[]` | Extra tool names the guard never denies, on top of the five it always allows: the four `plan_graph_*` tools and `ask_user_question`. |

Tool names are matched as written, so a node that lists `read_file` allows
`read_file` and nothing else. The five never-denied tools exist because a guard
that blocks planning, reading or asking is a guard that traps the model.

## Chrome, and the browser gates

`npm run demo` and `npm run clickthrough` drive a real Chromium browser. The
search list covers Chrome and Edge on Windows, Chrome on macOS, and the Debian,
Google and snap packages on Linux; `CHROME_PATH` overrides all of it. A container
that runs as root usually needs two more flags before Chrome will start at all,
so `CHROME_FLAGS` appends to the argument list:

```bash
CHROME_FLAGS="--no-sandbox --disable-dev-shm-usage" npm run demo
```

Those flags are not defaults on purpose. `--no-sandbox` trades a real security
boundary for convenience, and a contributor working in a normal account should not
inherit that trade because a container once needed it.

## License

`UNLICENSED` for now: the code is public to read and to learn from, but no
licence has been granted yet. If you want to reuse it, open an issue and ask —
that is a decision for the owner, not something to infer from a public repo.

## Requirements and failure modes

DeepSeek Harness 0.2.2-rc.2 or a build with the same plugin surface: `tools`,
`systemPrompt`, `sessionProjections`, `commands`, `typert`, and the four client
slots `conversation.input.right`, `shell.overlay`, `conversation.view`,
`conversation.chat.turnTail`. The browser half also resolves `react-dom`, which
the shipped client bundle seeds; the import is guarded so a host that offers only
`react` still paints, in place rather than portalled.
No runtime import of any `@deepseek-ai/*` package appears in this plugin; harness
services are reached through the Cordis context, which is what makes it
installable as a profile bundle at all.

| Symptom | Cause | Fix |
| --- | --- | --- |
| Tools missing after install | The bundle was installed but the app was not reloaded | Reload the app. |
| The agent keeps working outside the graph | The mode is off, or the graph is `advisory` | `/graphy`, then check the header in the overlay. |
| `PLAN_GRAPH_NOT_RUNNING` on an advance | The graph is still in `review` | Approve it in the overlay. |
| `PLAN_GRAPH_JUDGEMENT_REQUIRED` | A judged predicate edge needs a note of at least 20 characters | Advance again with a note that says what was observed. |
| `PLAN_GRAPH_STALE_REVISION` | The editor or the model wrote against an old revision | Read again; the editor refetches on demand. |
| A tool is denied that the node should allow | The node's `tools` list is too narrow | Edit the node in the inspector, or switch to `advisory`. |
| `PLAN_GRAPH_NOT_FOUND` | The graph file was deleted while attached | `/graphy open <id>` another file, or submit again. The Plan tab says the graph is gone and stops at an empty canvas. |
| A run sits on one node forever | The model never advanced | Send a message; the policy section repeats the contract on the next request. |

## How this was verified

Stated plainly, because the honest boundary matters more than a green checkmark:

- **A note offered Try again and the retry could only repeat itself.** On
  `?view=launcher&launcher=error` the note said "That plan graph no longer exists on
  disk." and offered `Try again` beside `Close`; pressing it reissued the same `state` and
  `load` and painted the same note, the same detail line and the same two buttons back,
  byte for byte, because the refusal is that the file is gone. It is now the only refusal
  with no retry, and the reason is the rule rather than the removal: the other two notes
  keep theirs because there it can succeed — a chunk that failed to load can load, and a
  list that came back empty can fill up. Both halves are checked, so the guard cannot be
  satisfied by deleting every retry: the error note must carry zero `note-retry` and one
  `note-close`, and the empty list must still carry its retry and must still issue the
  `list` read when pressed.
- **Every file parses.** The host files (`index.js`, `lib/*.js`) load as ES modules;
  the browser files parse as scripts. `package.json` resolves all four `exports`
  targets and every `files` glob — `npm pack --dry-run` lists the real artifacts.
- **The strings match.** `locale/en.json` and `locale/zh.json` hold the same keys
  with the same `{placeholders}`, and the protocol's error table is compared to the engine in both
  directions: every code `lib/graph.js` can return is a row, every row is a code, every row
  documents its `details` keys, and all eighteen are rendered from one set of details with a
  failure on any that leaves a placeholder, prints `undefined`, or comes back empty. That check
  found the table short of the engine: `PLAN_GRAPH_NO_MODEL` and `PLAN_GRAPH_RUN_ACTIVE` had been
  added after §17.1 was written and never reached it, so the document a reader consults to find
  out what a refusal means was missing the code on every small model call and the one on
  **Discard**. Both are rows now, and the table carries all eighteen. Every `error.PLAN_GRAPH_*`
  code is present in both tables
  with the same `{placeholders}`, and the browser dictionary is byte-compared against them, so the runtime
  table cannot drift from the files the plugin manager reads.
- **Every subcommand of `/graphy` has now actually been typed, and one of them lied.**
  `off` was covered twice. `open`, `list`, `status` and `off --force` are the whole
  user-facing surface of the plugin — the way a person attaches a graph, lists what is
  there, asks where the run is, and aborts it — and nothing had ever called them. Driving
  them found a real defect on the first pass: `off --force` said "The run was aborted." and,
  in the same message, "The run is still at node "survey" (task) and resumes where it
  stopped." The position line was built from the guard entry and printed unconditionally;
  it is now suppressed when the abort succeeded. The test also pins the behaviours that
  look like bugs and are not: `displayDir` is deliberately workspace-relative, submitting a
  graph reattaches the session to the new graph, and a graph whose id collides with a verb
  (`open list`) is unreachable because the verb is `words[0]` — a limitation the test
  records rather than a crash.
- **A refusal that listed eight problems of thirteen, and never said so.** The validation
  banner renders a `<ul>` and that list was `slice(0, 8)` with nothing after it — no count, no
  "more", nothing. Measured by pressing **Add step** twelve times on `release-gate-review` and
  then **Save**: thirteen problems, eight on screen, and a person who fixes those eight and
  presses Save again gets the same sentence back with five problems nobody had mentioned.
  One round trip per batch, and no way to learn how many there are. The cap stays, because a
  notice floats over the plan while it is up and eight lines is already most of a short canvas;
  it now says what it stands for — `5 more not shown. Fix these first, then save or approve.` The same
  sentence was also wrong in a quieter way: the client wrote `{count} problems` while the host
  wrote `problem(s)` in all four of its own builders and in the protocol's refusal
  sentences, so a
  refusal quoted back from the host and one raised in the editor read differently.
  Both sides agree now, in the singular too — see "One problem is refused in the singular" below. The demo's
  `card=broken` stub carried the client's wording too, which is exactly why the turn-card check
  that asserted `2 problems` stayed green while the fixture and the screen were wrong in the
  same direction. `tests/refusal-text.mjs` holds the four byte-identical copies of the builder
  and the click-through now presses the truncation path rather than trusting it: it makes
  thirteen problems with real presses, checks that eight problems plus one count line are
  listed, and checks the count line names the five it stands for. Proved red by removing the
  `.concat(...)` that renders it — the banner then lists 8 lines instead of 9.
- **A menu that did not look like a menu.** Every select in the pane shares one rule
  (`appearance: none`) so it matches the text inputs beside it — and that rule is also what
  erases the arrow a browser draws to say "this opens a list". Measured on the connection pane:
  its one control was a plain grey box reading `On failure`, and the step pane's connect field
  the same, a box reading `Pick a step…` that a reader would reasonably try to type into. Both
  now sit in a `.pg-insp-select-wrap` that draws the arrow as a character (`▾`) rather than a
  background image, so it takes the theme's dim colour instead of a baked-in one, and it carries
  `pointer-events: none` so the press still reaches the select underneath. Measured after: the
  wrapper and the select are the same 276px wide, the select keeps both its 29px height and a
  24px right padding for the label, and the arrow is present on **both** panes. Proved red by
  changing the arrow's `content` to an empty string — `the connection kind menu paints no
  arrow: ""`.
- **A step's pane could add a connection and never show one.** The pane listed
  nothing about the wires a step already had, so seeing or changing one meant
  finding a 1.5px line on the canvas — and the same pane's `Connect to another
  step` field filed that neighbour under "already linked", naming a connection
  it would not show. Measured at 1280x800 on the node route: `triage` arrives
  from one step and leaves for two, and the pane mentioned none of the three.
  It now prints them under `Connections`, in both directions, each row carrying
  the direction, the neighbour's title and how the wire is taken
  (`On success` / `On failure`, plus the branch name where there is one — two
  option wires out of one decision are otherwise two controls with the same
  accessible name, which the duplicate-name check caught: `←Which tier does
  this run need?Option (wire-e2, wire-e3)`). Every row is the wire itself, so
  pressing one selects it and opens the same connection pane a click on the
  line opens; rows measure 24px tall, clearing the target floor. A step with no
  wires says so instead of showing an empty box, which is exactly what a step
  just added looks like: `Nothing is connected to this step yet.` Proved red by
  making the memo return no wires — `the pane listed 0 of the step's 3
  connections: expected 3, got 0`.
- **A refusal that moved the plan out from under the next click.** Notices were painted between
  the toolbar and the canvas, so any action that produced one pushed the whole graph down by the
  height of the sentence and left it there. Measured on `release-gate`: `.pg-body` top
  **84 → 153** on a refused save, 69px of shift and a second shift the next time anything
  cleared it. A click aimed at a card then lands 69px above it, so the failure mode is a
  mis-click rather than a stray pixel. The notice now floats inside the canvas viewport
  (`.pg-notices`, `position:absolute`, `max-height:60%`) and the graph does not move: measured
  84 → 84 before, during and after. Two things came with the move. The banner carried
  `role="status"` for both kinds, so a refused save was never announced as something that
  interrupts — a problem is now `role="alert"` and a result stays `status`. And a refusal could
  not be put down at all: the only thing that cleared it was another action, while the action
  the sentence asks for is a fix, so the notice now carries a 24×24 `notice-dismiss` control.
  Proved red by rendering a notice as a sibling of `.pg-body` again — `a notice pushed the
  canvas down: expected 131.328125, got 161.71875`.
- **A plan that could not start was told it did not exist.** `startRun` asked
  `startNodeId` where to begin, and that helper answers `null` for *two* different shapes: a
  plan with no step free of an incoming edge, and a plan with more than one. Both went to
  `PLAN_GRAPH_NOT_FOUND`, whose sentence is `No plan graph "g" in .dsh/plan-graph. Nothing was
  changed.` So an empty plan, a cyclic plan, and a plan with two roots all told the reader their
  file was missing — at the moment the engine had just read it. The three shapes need three
  different repairs, so the sentence could not simply name the code: it now speaks by shape.
  An empty plan gets `This plan has no steps, so the run has nothing to start on. Add a step,
  then approve again. Nothing was changed.`; a cycle gets `Every step in this plan has an
  incoming edge, so there is nowhere to start. Break the loop into the first step, then approve
  again.`; and two roots get `The run cannot tell where to start: "a", "b" have no incoming
  edge. Leave exactly one step without one, then approve again.` That last one names the roots
  it found, which is the whole difference between a refusal you can act on and one that makes
  you re-read your own file. Only a graph that already passed §11 reaches this branch, but a
  hand-edited file or a write from another session can, and the wrong sentence sends a person
  looking in the wrong place. `startNodeId` is now written in terms of a new `startRoots`, so
  the two derivations cannot drift apart about what a start even is; `tests/start-node.mjs`
  covers all five shapes, asserts the refusal never mentions a missing file, and fails nine
  checks if the old refusal is put back.
- **The colour claim in the architecture notes is now measured, and one clause of it was false.**
  `docs/architecture.md` said the client spends its colours on `var(--dsw-alias-*)` theme
  properties — "17 distinct ones, zero hex colours and zero non-`--dsw` custom properties".
  Two of those three were right and the third had never been true: four local custom
  properties exist. What is true is more useful than what was written, though — every one of
  the four is a local *name* whose value resolves to alias tokens, two of them through a
  `color-mix` that dims a label colour by pulling it 60% toward primary, and one of them
  (`--pg-kind-mark`) by reading `--pg-text-dimmer` rather than an alias directly. That is a
  hop of indirection, not a private palette. `tests/colours.mjs` pins the real shape: it counts
  the aliases the document counts, lists the four locals, and walks each local value
  transitively to an alias, failing on a value that never gets there. The paragraph is
  corrected in place and the test fails if the false sentence ever comes back. Proved red
  three ways: a `--pg-bad:#ff0000` in a stylesheet, the document's count changed from 17 to
  18, and the "zero non-`--dsw`" clause restored.
- **Every string in the dictionary is reachable, and fifteen were not.** A key nothing
  names is not a crash; it is a sentence a person was meant to see. Fifteen had
  accumulated: the five `command.*` strings for a `/graphy` whose description is a
  hard-coded English literal, `action.cancel` and `action.rename`, a singular
  `empty.noGraph` beside the plural that is actually rendered, and `editor.staleRevision`
  — which still read "Revision {revision} is no longer current", the inverted wording that
  had already been fixed in `error.PLAN_GRAPH_STALE_REVISION`. A dead sentence that
  contradicts a live one is worse than no sentence: it is the copy somebody reaches for
  first. All fifteen are gone from all four tables (165 strings each became 151), and
  `tests/locale-usage.mjs` now classifies every key by the evidence that it is reachable
  — a literal use, a concatenated family like `t('nodeKind.' + kind)`, or the plugin
  manager reading `meta.title` straight from the JSON. `editor.keyboard` was the one worth
  keeping: it is the only full list of the eleven shortcuts, so it is now the `title` on
  the legend's key line, corrected to mention `l` and `Ctrl+Shift+Z`. Proved red by adding
  a string nothing names, and by deleting the four `nodeKind` call sites so the family
  really goes dead. The suite also stopped rewriting the transcript it commits:
  every line carried its elapsed milliseconds, so a green run left the file
  modified and a real diff looked like timing noise. Two consecutive runs now
  produce a byte-identical file.
- **Every value an enum can take has a sentence in both languages, and the list is not hand-written.**
  The chunks build these keys by concatenation, so a new node kind or run status with no entry would
  paint `nodeKind.<new>` and nothing would catch it: the parity test compared the two dictionaries
  to each other, never to the vocabularies feeding them. It now imports the four vocabularies from
  `lib/graph.js`, reads `NODE_STATES` out of the canvas, and prints the coverage it checked
  (`nodeKind=5 edgeKind=5 runStatus=6 mode=2 nodeState=5`) so it cannot pass on an empty list.
- **The chunks' private copies of the vocabularies are pinned to the engine's.** The palette and the
  edge dropdown each carry their own `NODE_KINDS`/`EDGE_KINDS`, because the chunks cannot import from
  one another; `tests/kinds.mjs` parses all three lists out of the sources and fails when one drifts.
  Drift there is quiet — a missing `option` would not throw, it would silently rewrite an option edge
  to a kind the engine accepts.
- **The limits table is compared to the constants that enforce it.** §18's eight numbers are parsed
  out of the document and checked against `LIMIT_SPECS` and the four loose ceilings, so a table that
  promises 201 nodes while the plugin clamps at 200 fails the suite instead of failing the user.
- **The protocol's enums are compared to the engine's.** §2 spells five enums out as prose and
  `tests/shapes.mjs` parses each line back and compares it to its array. Nothing was wrong when it
  was added — all five agreed — and that is the point: `Outcome` spells its last member `abort` while
  `RunStatus` right underneath ends `aborted`, which is exactly the kind of near-miss that survives a
  careful reading and fails a comparison. The same block holds §2's semantics table to its own
  promise: every kind a graph author can pick has a row, and nothing else does.
- **The client files run against a hand-written React shim**, not a browser. That
  proves hook ordering, effect scheduling, re-render on state change and the shape
  of the returned DOM — the switch, the Plan tab, the turn card and the canvas
  all pass. It does **not** prove that real React reconciles the same tree, and it
  cannot prove anything visual.
- **The visual layer has been seen, but not in the DSH window.** In the real app the
  shell prints a process-scoped token on startup, trades it for a signed cookie and
  never repeats it, so `http://127.0.0.1:<port>` answers `dsh web authentication
  required` to anything that did not receive that URL. Rather than claim the editor
  works, `scripts/demo.mjs` runs the plugin's own chunks in headless Chrome:
  the components, the dictionary, the theme tokens and the CSS are shipped bytes,
  and only `__ModuleLoader__`, the panel bridge and `localStorage` are faked. It
  captures the screenshots in `docs/screenshots/` and decodes each PNG to prove it
  is not blank. What this still does **not** prove: that this DSH build delivers and
  mounts those chunks in its own window, and that the real host state matches the
  fixture. Those two remain unproven.
- **The composer rule is measured, not just written.** The Plan tab hides the
  composer with a stylesheet keyed on `body.pg-view-open` and
  `[data-composer-seat]`. The demo page had no composer, so the rule had nothing
  to act on and no test could tell a correct rule from a dead one. The page now
  carries an inert seat and one check reads its computed `display` in the overlay
  (`block`), inside the tab (`none`), and after leaving (`block` again).
- **The canvas tells a screen reader which step the arrow keys are on, and it did not.**
  The canvas is one focus stop and the arrows move between cards, which makes it a composite
  widget — the only way a screen reader can hear those presses is the attribute that names the
  current child. Measured in the accessibility tree (not in the DOM: `aria-activedescendant` on
  the listbox was dropped by Chrome entirely, because focus lives on the group above it) the group
  read `focusable=true focused=true` with no `activedescendant`, the cards had no ids, and there
  was no live region anywhere in the client, so every arrow press was silent. The group now names
  its current child, the cards have ids to be named, and the list of steps has a name of its own:
  a `listbox` with no name is announced as "list box" and nothing more. Two more things were wrong
  with what the cards said. Each announced only its title, so a reader could not tell a task from
  a human gate or a finished step from one the run never reached, though the card paints all
  three; the option name is now "Task step “Check the rig, not the app”, Done". And the id stayed
  out of the name, because it is an internal handle and the least prominent thing on the card.
  `check('keyboard', 'the canvas tells a screen reader which step the arrows are on', …)` reads
  the tree through `Accessibility.getFullAXTree`, resolves the relation to the named option, and
  asserts the name carries the kind, the title and the state the card is painting — so a label
  that drifts from the picture fails. Proved red three ways: the pointer removed ("one arrow
  press, and the accessibility tree still names no step"), the bare title restored ("does not say
  what kind of step it is"), and the listbox name removed ("the list of steps has no name").
- **Every stop on the tab ring draws the same ring, and one of them drew nothing.** Focus
  was measured, not assumed: `Emulation.setFocusEmulationEnabled` on the headless page, then
  `.focus()` on each of the twelve tab stops and the computed outline read back. Eleven of them
  answered with the 2px brand outline `.pg-btn:focus-visible` gives them. The twelfth is the first
  stop of all — the canvas root, the element eleven shortcuts fire from — and it had no focus rule,
  so the caret could sit on the editor, `:focus-visible` could match, and nothing on screen changed.
  Two text fields were quieter than that: their focus was a 1px border recoloured by a token that
  resolved close to the resting border, which read as "unchanged" to anyone not comparing tokens.
  All three now draw the same outline the buttons draw, and the check requires the ring rather than
  any difference at all — the weaker form passed a field whose only change was a border shade.
  Proved red four ways: deleting the root rule, deleting the field rule, restoring the 1px border,
  and widening a single control to 3px (`the ring is not one ring: {"2px solid":11,"3px solid":1}`).

- **The dialog's `aria-modal` is true, and a check now proves it.** A Tab walk over the open
  overlay found that nine presses put focus on `document.body` and a tenth walked into the demo
  page behind the scrim — the dialog claimed the rest of the page was inert and nothing made it so.
  `Frame` wraps `Tab` at both ends and pulls focus back in if it is ever found outside; the check
  drives fifteen presses forward and four backward and then asserts `Escape` still closes, which is
  what proves the handler only ever intercepted `Tab`. The same walk settled a question I had
  written down as a limitation: the inspector pane does sit after the canvas in DOM order, but
  `Enter` reaches it in one keypress even when the press has to pick a selection first, so tabbing
  forward is for the toolbar and `Enter` is for the step you just chose.

  **The plan list survives the crash it was designed around.** `index.json` is a
  cache of what is beside it, and the write order that makes a save atomic — graph
  file renamed first, index rewritten second — leaves one specific wreck: the
  graph moved, the index did not. `list()` used to trust the cache whenever its
  entry count matched the files, which is precisely that state. Measured: the
  picker answered `r1` while the file held `r2`, and it kept answering `r1` on
  every later call. It now also rebuilds when a graph file is newer than the
  index, and when a tied timestamp hides a different summary — equality is not
  evidence, so a tied file is read and compared, while a tie that agrees is left
  alone. The check costs one `stat` per graph issued together: 1.56 ms for a list
  of fifty, against 9.55 ms for comparing every file's contents. `tests/index-repair.mjs`
  also pins that a leftover `*.json.tmp` from a killed write is never read as a
  graph and is swept once it is a minute old, and that one unreadable file does
  not empty the picker. What this does not prove: two DSH processes writing one
  workspace at once.
- **A refused write leaves your plan alone, and that is now observed.** The other
  half of "atomic" is that a rename which does not happen leaves the old file in
  place — and every test in the suite made writes that succeeded, so a rename that
  never happened was invisible: nothing reads back what it did not just write.
  `tests/write-refused.mjs` makes the target read-only, which is the same shape of
  refusal as a full disk (temp written, rename refused), and holds the store to
  ten things: the refusal propagates instead of being swallowed, it names a
  permission error rather than a generic one, the old bytes are still on disk, the
  refused revision never appears, the temp file is cleaned up before the throw, the
  plan stays readable, the picker still lists it at the revision on disk, and the
  next write after the cause is gone lands. Measured on Windows: `EPERM` from
  `rename`, `r1 "First"` intact throughout, `r3` once the bit was put back. The
  test asks the filesystem whether the refusal can be provoked before it trusts the
  answer, so it cannot pass by skipping on a mount that ignores the read-only bit —
  and with the exception deliberately swallowed it fails on the first assertion.
- **Two people saving at once no longer lose one edit and call it saved.** A save
  read the file, compared `baseRevision` and wrote it back — two awaits wide, with
  nothing between the comparison and the rename. Measured with two saves that both
  carried `baseRevision: 1`: both answered `{ ok: true, revision: 2 }`, one title
  survived, and the editor whose work vanished was told "Revision 2 saved." The
  comparison now happens inside the write, under a per-store mutex, so
  `GraphStore.write(graph, { expect })` re-reads the revision it is about to
  replace and refuses if it moved. `save`, `approve`, `reject` and `submit` all
  pass `expect`; `expect: 0` means "I believe there is no file yet", which is how
  two submits racing for the same new id cannot both create it.
  `tests/lost-update.mjs` first proves the race is really lost without the guard —
  so the rest cannot pass on a store that never raced — then holds it to one
  winner and one stale-revision refusal out of two saves, one winner and nine
  refusals out of ten, and a file that advanced exactly one revision. Swallowing
  the refusal turns seven assertions red; deleting the comparison inside the write
  turns eight red. The same test caught a second defect: a save that named no base
  revision was told "Revision undefined is no longer current", which is a sentence
  about a caller's bug printed at a person — three situations now get three
  sentences, and `details.baseRevision` is `null` rather than the string
  `"undefined"`. What this does not prove: two DSH processes writing one file, since
  the mutex is per store instance.
- **A refusal arrives as a sentence, with its values filled in.** Two `.catch`
  blocks in the canvas and the pane used to build their own
  `t('error.' + code)` and call the formatter with no values. The formatter
  leaves a template alone when it is given nothing to substitute, so a stale
  revision read "Revision {revision} is no longer current." — braces, on screen,
  at the one moment the text has to carry facts. Both now go through a
  `refusalText` helper that reads the host's `details` (including `count`, which
  on an invalid graph is the length of `details.problems` rather than a field of
  its own), falls back to the host's own sentence for a code with no entry, and
  never paints the key. The overlay went further wrong: it filled `{revision}`
  with the revision the tab was on — the *stale* number — so the sentence named
  the out-of-date revision as though it were the current one, while the detail
  line beside it named the right one, and the canvas banner had a fourth variant
  that fell back to the revision on screen. There is one helper now, and the test
  fails if any surface starts spelling an error key of its own again.
  `tests/refusal-text.mjs` holds the three copies of the helper — the chunks
  cannot share code — to each other and fails if they drift; the click-through
  presses Draft start with the host refusing and reads the note beside the
  button, and reads the overlay's headline against the table's own string.
- **The Layout table's line counts are measured, not remembered.** Thirteen rows
  state how long each file is, and nothing had ever counted one. A table that is
  slightly wrong is worse than no table, because it is believed: a reader uses it
  to estimate where a change lives, and the number drifts at every commit.
  `tests/readme-counts.mjs` reads the table, reads each named file, and compares —
  failing on a row whose file is missing, a count that disagrees, or a table that
  quietly lost rows. The locale row is checked too, against the number of strings
  both files really carry rather than their line count. Editing one number turns
  it red (`lib/guard.js: table says 201, file has 200`).

- **Every advertised validation code can actually be provoked.** `docs/protocol.md`
  §11 is a table of 22 problem codes, and the verification document claimed each one had
  been "triggered with a crafted fixture" — a claim no test in the suite could rerun.
  `tests/problem-codes.mjs` compares the table to the `push()` literals in both directions and then
  hands `validateGraph()` a graph that is wrong in exactly one way for each of the 22. Fifteen are
  provoked by an otherwise-valid graph, so the code fires *because* of the single edit; the file
  records why the other seven cannot be (a duplicate id leaves the edge naming an ambiguous node,
  a collapsed self-edge strands its neighbour, the three structural codes describe one shape, and
  the two ceilings are measured against a lowered limit). Neutering one `duplicate_id` branch reads
  `codes provoked 21 / 22`; a `push()` nothing documents fails the reverse comparison.

- **The text is readable, and that is now measured rather than assumed.** A
  `color-mix` review of the stylesheet would have passed: every colour was a
  `--dsw-*` token, so the file looked theme-correct. Measured, 12 of 26 runs of
  text on one screen sat under the WCAG AA floor for their size, because the CSS
  had borrowed two host tokens meant for large text — `--dsw-alias-label-caption`
  is 2.13:1 on white, `--dsw-alias-label-tertiary` 3.71:1 — and used them for
  9–13px labels like "Done", the revision count, and the sentence that tells you
  to select a node. The `contrast` check walks eight screens in **both palettes**,
  resolves each run of text against the background actually painted behind it,
  and holds it to 4.5:1 (3:1 for large text). The fix declares `--pg-text-dim`
  and `--pg-text-dimmer` once per Frame root as a mix toward the primary label,
  so one declaration darkens in the light palette and lightens in the dark one;
  the kind chips keep their hue and only lose a step of lightness, because the
  amber dot is how a fork is recognised at a glance. What this does not prove:
  screen-reader output, and that a future host build keeps these token values.
- **A run status is stated once, and it is readable when it is stated.** Two
  findings, one afternoon, the same chip. The overlay printed the run status
  twice — `Running` in the heading at 159,48 and `Running` in the canvas bar at
  229,131, 83px apart — in a heading that already had a written rule against
  repeating the body, and which omits the plan title for exactly that reason.
  And three of the six statuses were under the contrast floor, which no demo
  route could show: `blocked` measured **2.15:1** on white, `completed`
  **2.28:1**, the failed red exactly **4.5:1** light and **4.24:1** on the dark
  canvas. They are a 60 percent mix toward the primary label now, the same mix
  the kind dots and the Start/Finish badges already use, and they read 4.95,
  5.18 and 8.94:1 light against 11.24, 10.71 and 8.66:1 dark. The check builds
  one chip per status into the bar and the overlay heading, because no route
  shows them all, measures each where it is painted in both palettes, and
  requires all six to be measured — an assertion that the heading prints no chip
  would also pass if the chip were still rendered and had simply stopped being
  handed a status, so it counts the head and the bar together and holds the sum
  to one. **The guard had the same defect it was guarding**: it parsed only
  `rgb()`, and `color-mix` resolves to `color(srgb r g b)` with channels in
  0–1, so every mixed colour came back unreadable and the row was skipped —
  **117 runs of text across the eight measured screens** had never been checked,
  including the whole dim-text scale. An unreadable colour fails the check now
  instead of passing silently, which is how the three chips were found.
  `tests/status-chip.mjs` holds the declarations and the vocabulary, proved red
  by restoring the heading's chip and by putting one raw state token back.

- **The legend folds, and folding it is what gives the canvas its height back.**
  The swatch dictionary is reference material and it was the heaviest thing on
  screen: in a 482px-tall viewport the panel measured **262px**, of which
  **149px** was rows of colour chips, while the plan underneath had barely
  300px to be drawn in. It sits behind a disclosure now and the panel is 74px.
  What is *not* behind the disclosure is the shortcut line — six chords that are
  the only visible way into a menu of view actions, and an affordance nobody can
  find is not an affordance. The check that holds this presses
  `[data-pg="legend-toggle"]` and pins three things at once: folded is the
  default, opening it paints more than 80px of rows, and the key line survives
  both directions. It was written *after* the fold shipped and would have caught
  it unguarded — `legend-toggle` was the one control in the editor that no check
  had ever pressed. Proved red twice: reopening the dictionary by default fails
  with `the legend dictionary is open by default`, and folding the key line with
  it fails with `the shortcut line was folded away with the dictionary`.

- **Every control is big enough to hit, and that is measured too.** Contrast was
  checked before size was, which is the usual order and the wrong one here: two
  controls could not be clicked comfortably and no colour test could see it. The
  `targets` check walks six screens and holds every button, link, select,
  textarea, text field and menu item to WCAG 2.2 SC 2.5.8 — 24 by 24 CSS
  pixels, or the screen-space exemption
  where a smaller control's 24px circle reaches no other control's. Measured: the
  legend's fold and close buttons were **16 by 16, six pixels apart**, so they
  failed the size rule *and* the exemption it falls through to, and the two
  centres sat 22px apart. The clipped-plan hint and the AI disclosure were 22 and
  16 pixels tall — full-width, so only the vertical axis was ever wrong, which is
  exactly the case a person notices last because the text beside it looks fine.
  All four are now 24px and the legend's gap is 2px, which puts those centres
  26px apart. What this does not prove: that the padding around a control is not
  itself clickable, and that a touch user on a phone-sized window finds them.
  Note also that a disabled control is skipped rather than measured: it cannot be
  pressed, so calling it an unreachable target would be a false report. That
  matters less than it used to, because the toolbar and the node pane no longer
  render controls in a state where nothing can be done — those two fixes are
  below, and this check is what caught the last of them.

  The sixth screen was missing until the sentence above was counted, and that
  gap is exactly why the turn card's `Open` button measured **47 by 22** while
  every other control in the product cleared 24: the floor was a rule the sweep
  enforced on the five screens it opened, not a habit the stylesheets kept. The
  card now draws a 24px button, the sweep opens that route, and it also measures
  the controls its old selector skipped — links, selects, textareas and every
  input that is not hidden — so the pane's own text box and step picker are
  covered too. Proved both ways: with the button at 22 the sweep fails with
  `the card inside the conversation, which until now was never measured:
  card-open 47x22`, and at 24 it passes on all six.

  The seventh and eighth screens came the same way, by asking which surfaces
  the sweep still never opened: the plan index, where a plan is deleted from a
  24px glyph inside a 37px row, and the composer pill, which is the only way
  into the editor from a conversation and measures 90 by 26. Both pass, and
  both are now measured on every run — the index through `.pgx-dialog` and the
  pill through `.pgl-wrap`, because the pill button *is* the root and a sweep
  that starts at the button finds nothing inside it.
- **Two Delete buttons with the same name.** The plan index holds one row per
  plan, and every row carried a `×` whose accessible name was `Delete` — twice
  in one list, so a screen-reader user heard the same word for two different
  plans and could not tell which one the next press would remove. Each control
  is now named after its row (`Delete: Monkey test the CEC release`, and
  `Delete for good: Monkey test the CEC release` once it arms), with the verb
  still coming from the dictionary and only the plan's name added. Proved red by
  removing the name: the check fails with `two rows would give a screen reader
  the same name: Delete`.
- **A wire was harder to press the further out you looked.** `.pg-edge-hit` is a
  transparent 14px stroke over the visible line, and 14px was *world* pixels, so the
  band a press could land in scaled with the view. Measured with `elementFromPoint` on
  the same wire: 9px of screen at the default zoom, 7px after two presses of `-`. The
  check measures both ends and asserts the number did not move, because a fixed band
  and a shrinking one agree at exactly one zoom — the property is equality across two
  zooms, not a width. Proved red twice: without `vector-effect` the band reads 9px and
  again 7px; with a thicker 26px stroke and no `vector-effect` it reads 17px then 13px,
  which is what the second assertion is for.
- **A port was a smaller target the further out you looked, and it is where a wire
  starts.** The out-port is a 12px dot in world units, so what a drag could start on
  measured 9px of screen at the default zoom and 6px after three presses of `-`, again
  with `elementFromPoint`. A transparent ring keeps the *grab* area at 16 screen pixels
  by writing it as `16px / var(--pg-scale)`, and the check measures the band at both
  zooms: 15px then 17px, against 7px then 7px. Proved red twice. With the ring removed
  the default zoom already fails at 9px. With a plain 22px ring it passes at the default
  zoom and fails when zoomed out at 10px, which is the case the equality assertion is
  for. The visible dot is unchanged; only the area that answers a press grew.
- **Enter in an empty feedback box spent the decision.** The review note sends its
  line to `reject` when you press Enter, and nothing checked that there was a line:
  measured, a press on a focused box with nothing typed answered the host with
  `reject ""` and sent the plan back with no reason in it. A box holding only spaces
  did the same. Enter now asks for a line instead of spending the decision, while
  pressing Keep planning still rejects without a note, because that is a labelled
  button pressed on purpose. The check presses Enter three ways, empty, spaces and a
  real line, and requires that the first two reach the host with nothing.
- **A new step was named after its own kind, and every locale was seeded in
  English.** `createNodeAt` drew the name from `t('nodeKind.' + kind)` and derived the
  id from that same string, so a fresh card read **Task** in the chip, **Task** as the
  title and `task` as its id — one word three times — and the second step of a kind was
  numbered "Task 2", which tells nobody anything. The seed of a brand-new plan had the
  mirror-image defect: `blankDraft()` filled in `Untitled plan`, `First step` and
  `Describe what happens in this step.` as English literals, so a reader of the Chinese
  build opened their first plan in a language they had not chosen. The name now comes
  from `editor.newStep` and the seed from three keys the launcher passes in, and three
  checks hold both: on a real card the new step's name must differ from the kind chip
  beside it, no default name may equal any of the five kind labels in either table, and
  `client.js` must pass the dictionary into `blankDraft`. Each was proved red first —
  reverting the call site fails two assertions, naming the default `Task` fails the
  clash check, and dropping the arguments fails the seed check.

- **Every control has been pressed, in a real browser.** `scripts/clickthrough.mjs`
  boots the same page and drives it through CDP: 155 checks that click the toolbar
  and its `⋯` menu, type in the review bar, drag a node and a port, marquee, drag
  the legend, open the context menu, walk the whole keyboard map, fill and submit
  the inspector, and then boot the plugin's real entry with a fake gateway to press
  the overlay's close, the plan index's rows, delete (twice), new plan, refresh and
  retry, and the pill beside the composer. It also proves the dialog can be left
  with the keyboard: one lap of `Tab` visits every control in it and comes back.
  Each check asserts what the DOM says
  *and* which host call it produced — `window.__DEMO_CALLS__` for the canvas props,
  `window.__DEMO_HOST_CALLS__` for the mounted gateway — because a button wired to
  the wrong callback paints exactly like one that works. A page that dies mid-run
  fails the sweep instead of leaving the rest "passing" against a blank document.
  What it does not prove: that the real gateway answers the way the fake does.
- **The claim "every control was operated" is now checked against the DOM.** The
  README has said it for a while; `tests/controls.mjs` makes it a gate. It reads
  every `data-pg` hook the four chunks paint, in all three shapes they are written
  (`'data-pg': 'x'`, `cond ? 'a' : 'b'`, and the helper's `hook: 'x'`), reads every
  hook `scripts/clickthrough.mjs` names, and fails if the two lists differ in either
  direction. It found two things. `frame-open` was the closed half of the goal row's
  toggle, and the row renders only while the edit is open, so that half could never
  be painted: a control nothing can press, now deleted rather than tested. And the
  step pane's wires are rows, each a button (`wire-<id>`, built by concatenation),
  painted on every node with an edge and pressed by nothing: the driver selected
  wires on the canvas. A check now presses `wire-f2` in the pane and the pane answers
  with `Connection details`. Red: renaming `add-node` to `add-node-x` fails both
  directions by name.

- **The demo opened a different plan from the one `New plan` had just made.** The
  fixture answered `submit` with `graphId: 'submitted-plan'` and then answered the
  `load` of that id with the seven-step graph it already held, so pressing **New
  plan** in the demo opened somebody else's plan. The check that covers the press
  could not tell, because it counted that *a* canvas had appeared. The fixture now
  keeps what it was handed and answers that id with it, and the check asserts the
  plan that opened has one step, named `New step`. Red: forcing the fallback gave
  `the editor opened a plan the person did not just make: expected 1, got 7`.
  Scripting the whole first run found it; reading the check would not have.
- **A refusal names the step, so the refusal is the way to it.** Save on a plan
  whose new step has no instruction printed `node "new-step" needs an instruction`
  and stopped there: the id was a name to hunt for in a picture you cannot search,
  and the box that clears it was two presses away behind a card. Each problem the
  canvas raises now carries the step it is about, and the banner prints those
  lines as buttons: pressing one selects that step and puts the caret in its
  instruction box. Measured from another step, the press moved the selection and
  the caret landed in a `TEXTAREA` inside the pane. Red, by turning the button
  back into a label: `the step problem is not a way to that step: expected 1, got 0`.
- **A refusal reaches the turn card as a sentence, with its values filled in.**
  The card is the one surface that lives in the conversation rather than in a
  window, and it was the only one that printed templates: a failed read showed
  `The graph was not saved: {count} problems.` and `Revision {baseRevision} is no
  longer current; the graph is at revision {revision}.` — the braces, on screen.
  Three layers had each dropped the field that fills them: `bridge.state` and
  `api.load` answered `{ok:false, code, message}` with no `details`, `readState`
  dropped it again, and `tError` returned the raw template after checking only
  that the key existed. All three now carry `details`, and `tError` is the fourth
  copy of the shared refusal builder. The copies are unavoidable — the chunks
  cannot import from one another — so `tests/refusal-text.mjs` compares all four
  byte for byte and fails when any one drifts; it was comparing three, which is
  exactly why this fourth went unnoticed. Writing the check found two more bugs
  on the same path: `surface.refusalText(slice.error)` was called without the
  dictionary and crashed the whole card with `TypeError: t is not a function`, and
  the demo's refusal stub used a flat `{ok:false, code}` envelope where the real
  gateway nests under `error`, so the route would have shown the generic line
  even with the fix in place. Pinned by `a card that reports a refusal names the
  count, not the braces`, which reads both the visible text and its `title`; making
  the card append a stray `{count}` turns it red with
  `a template reached the screen: "The graph was not saved: 2 problems.{count}"`.
- **A decision answers you, in the words the host used.** Pressing **Approve**
  reached the host and then stopped there: `onApprove` and `onReject` both threw
  the resolved value away, so the sentence the host writes for every decision —
  "Approved. The run starts at node \"brief\".", "Gate released.", "Kept in
  review." — never reached the screen. The review bar went on offering Approve
  over a run that had already started, and the only way to learn otherwise was to
  reload. Measured, the press really did reach the host (the call log reads
  `save`, `approve`, two reads), and the screen afterwards read the same as
  before it. There was a second, deeper reason it could never have shown: the
  overlay's re-read flipped its own state to `loading` on every refresh, which
  unmounts the editor and takes its notice with it — so even a confirmation that
  did get painted was wiped a few milliseconds later. Both are fixed: a re-read
  of a plan that is already on screen keeps the plan and only replaces the data,
  a success notice survives the reload it caused, and the canvas has a success
  banner (`.pg-banner--ok`) distinct from the error one. A successful Keep
  planning also clears the feedback box, which used to keep the delivered note so
  that one Enter would send the previous round's feedback again. Each half is
  pinned separately: `Approve shows the sentence the host answered with` on the
  canvas route, `Approving in the tab takes the review bar away` on the overlay
  route, and `Keep planning clears the box it just delivered`. Disabling the
  re-read fix makes the first read `(none)`; reverting the notice to
  `setNotice(null)` makes it read `(none)` again with the editor still in place,
  so neither change is decoration.

- **A caret inside the menu keeps its arrow keys.** Once focus moved into the
  menu, `ArrowDown` still stepped the canvas selection behind it — the caret sat
  on Undo while a card lit up under the popup. The menu now owns `ArrowDown` and
  `ArrowUp` (wrapping at both ends) and `Home` and `End`, stopping the key before
  the canvas root can see it; the canvas in turn declines any key whose target
  sits inside a `role="menu"`, so a second menu would inherit nothing. The check
  `the arrows move through the menu, not the graph behind it` compares the
  selected **node ids**, not the count: `cycleSelection` keeps the count at one,
  so counting agreed with a graph that was being steered. Disabling the menu's
  arrow branch turns it red.

- **The toolbar stopped offering controls that could not do anything.** A
  screenshot of the review-state canvas drew the complaint "too many button and
  un useful button", and measuring it first was worth the time: at a 482px-tall
  window the `.pg-review` band took 47px, the framing row 39px, the toolbar
  45px — and the legend took **262px**, because seven swatch rows plus an edge
  sentence were always open. The legend, not the toolbar, was the heaviest
  thing on screen, and the plan underneath had 300px to live in.
  The toolbar did carry real dead weight. `Delete` rendered always and disabled
  until something was selected; `Save` was a primary button greyed out for the
  whole life of a clean plan, which made it the loudest control in the bar and
  the least useful; `Fit to view` sat beside `Add step` at equal weight for
  something a person does occasionally. Now `Delete` is absent until there is a
  selection, `Save` appears exactly when the plan differs from the file,
  `Fit to view` lives in the overflow menu with its `0` hint on the row, the
  meta line dropped the node and edge counts that the legend and overlay both
  already state, and the legend's swatch rows fold behind a disclosure —
  262px to 74px, which hands the canvas 84px back. The **key line does not
  fold**: that one is a set of affordances somebody has to be able to find,
  and hiding it would have undone the point of printing it. In the review
  state that is eight controls (two disabled) down to five, none disabled; in
  the running state, three.
  Three checks moved with it. `Delete is disabled until something is selected`
  was reading `.disabled` off an element that no longer exists, and now asserts
  absence-then-presence. The Tab lap asserted `BUTTON[fit]` was reachable in one
  lap; it is not a top-level stop any more, so the lap asserts it is **not**, and
  the keyboard group still proves `0` works. The third one was telling me
  something real: `Tab never leaves the dialog while it is up` began failing on
  Escape after the toolbar got shorter, because the lap above it now ends on a
  text field, and Escape in a field is defined to leave the field rather than
  close the editor. The check now pins both behaviours explicitly instead of
  depending on wherever the DOM happened to leave focus.

- **A one-step plan says "1 step", not "1 steps".** Every count in the interface
  was one plural template with no singular form: `editor.nodeCount` with
  `{nodes: 1, edges: 0}` printed `1 steps, 0 connections`, and the turn card's
  `card.nodeCount` printed `1 steps`. A plan of one step is a normal plan — the
  overlay's list and the card's progress line both show it — so the dictionary
  now carries both forms for each count. The list renders each side on its own
  (`editor.stepCount` / `editor.stepCountOne`, `editor.connectionCount` /
  `editor.connectionCountOne`, joined by `editor.countPair`), and the card picks
  `card.nodeCountOne` when there is one step. Pinned in `tests/client.mjs`
  (`a plan with one step is listed as one step, not "1 steps"`, whose lookahead
  also rejects `1 connections`) and `tests/turn-card.mjs`. Forcing the plural
  again fails the first with `still says 1 steps` and the second with
  `Graphy Planner Submitted a plan graph g1 1 steps Open`.

- **One problem is refused in the singular, and it says "Fix it".** The interface learned
  "1 step" first; the host's own English went on counting in a bracketed plural: `The plan
  has 1 problem(s). Fix them, then save or approve it.` on the turn card and the banner,
  `1 graph(s) in .dsh/plan-graph.` for a single attached plan, and `(revision 1, 1 nodes,
  review)` for a one-step row in `/graphy list`. The host does not go through the dictionary,
  so the agreement lives in two functions in `lib/graph.js` — `countNoun(count, singular)` and
  `invalidHeadline(count)` — that the panel refusal, the tool refusal, `/graphy list` and the
  protocol's refusal sentence all read. The four byte-identical copies of `refusalText` pick
  the new `error.PLAN_GRAPH_INVALID_ONE` partner key when the count is one and the table
  carries it; a table that does not carry it falls back to the plural sentence rather than
  the bare key. Pinned in a new `tests/plural-forms.mjs` (sixteen checks: the helpers, a
  real validation count, and a source guard that no host sentence spells a plural with
  `(s)`), in `tests/refusal-text.mjs` (singular, plural, a notice that carries only the
  count, a missing partner), `tests/graph.mjs` (a one-problem submit and `panel.list`),
  `tests/command-verbs.mjs` ("1 graph in" and a "1 node" row), and a click-through check
  that clears one step's title and reads the banner. Proved red by making `invalidHeadline`
  always plural and the client never pick the singular: `tests/plural-forms.mjs` 14/16,
  `tests/refusal-text.mjs` 46/49, `tests/graph.mjs` 77/78, and the browser check failed with
  1 failed, 14 passed in the commit group.

- **The legend's key line breaks between pairs, never inside one.** It is one
  sentence rendered at 11px inside a 240px panel: `n add · Enter open · Del
  delete · L layout · + − zoom · 0 fit · Ctrl+Z undo`. As a single text node it
  wrapped wherever the box ran out, and at 1280 that was inside a chord — the
  first line ended `+ −` and the next began `zoom`. Each pair is its own chip
  now (`.pg-legend-key`, `white-space:nowrap`, the `·` drawn by
  `:not(:last-child)::after`), so a break can only fall between pairs. The
  panel is still 240px wide, the line is still two lines tall, and the key line
  still stays outside the fold that hides the swatch rows. Pinned by `the
  shortcut line is 7 chips, not the seven pairs it is written as`; rendering the
  sentence as one node again fails it with `the shortcut line is 0 chips, not
  the seven pairs it is written as`.

- **The node pane stopped showing actions that could not act.**
  Three complaints, one cause: controls were painted whether or not there was
  anything for them to do. `Submit` and `Revert` were always rendered and always
  disabled until the first keystroke, above a permanent `Unsaved` label that was
  lying while the box matched the plan; the `Expand with AI` header and the
  button inside it said the same four words 16px apart; and
  `Right-click a step to change its kind.` sat in a paragraph of its own between
  the disclosures and `Delete`, where it was the tallest thing in the bottom
  third of the pane and described none of the buttons near it.
  The action row now appears with the change it commits, and the label with it;
  the disclosure is titled `Expand with AI` and its button says `Write the step`;
  the right-click sentence became the `Delete` button's title, which costs no
  height and is where a reader would look for it. The pane head used to open
  with `Pending brief` and then `Task Write the release brief` 12px below it —
  two rows naming the same step, and the reader had to work out they were not
  two different things — so the state and the kind now share the name's row and
  the step id became its tooltip.
  Measured in the browser at 449×700: the pane is **390px tall where it was
  446**, and the action row is absent rather than disabled on an untouched box.
  `tests/node-pane.mjs` pins the absence, that the whole row is gated on `dirty`,
  and that `Revert` restores the draft rather than submitting it; a new
  clickthrough check presses `Revert` in a real browser, types again, and submits.
- **The loudest thing in each row was the one thing you did not have to press.**
  Three rows, one defect, found by census rather than by eye: a bordered box
  outranks a transparent one, so whatever the border was on looked like the
  point of the row. In the 47px review band the note box was 823px of border
  and the sentence it asks you to answer was 242px of plain text on its left
  (`flex:none`); the sentence is `flex:1 1 auto` now and the box is
  `flex:0 1 340px`, measured 705px of sentence beside a 360px aside, band still
  47px. In the framing row `Draft start and result` was 131px of solid border
  standing between two transparent inputs of 524px and 473px, i.e. a helper
  drawn as the row's submit; it is a borderless dim label that regains its
  border on hover. And the node pane's `Connect` was 65px of disabled button the
  moment a step was selected, because a `<select>` starts on its placeholder —
  the same "paints a control that cannot act" defect this pass is about; it now
  appears with the pick that makes it possible.
  One of these three was green in the stylesheet and wrong on screen: the first
  `Draft` rule was declared 33 lines *above* `.pg-btn`, both selectors are one
  class, so source order kept the border and the probe reported
  `borderColor: rgba(0, 0, 0, 0.1)`. The rule moved after `.pg-btn--primary` and the computed value went to
  `rgba(0, 0, 0, 0)`. A probe that reports `hasRule: true` has proved the rule
  exists, not that it wins; only the computed value says which one did.
  New check `the review decision sits beside the sentence that explains it`
  gained three assertions — the sentence is the widest thing in the band, the
  box is at most 380px, and the box does not run under the two answers.
  Proved red by restoring the old flex values:
  `FAIL ... the note box (823px) is not an aside beside the sentence (242px)`.
  A census of every route at 1280x800 puts the whole chrome at 1-12 controls per
  screen with nothing disabled (`canvas-review` 12 visible / 0 disabled,
  `canvas-running` 9 / 0, `launcher-card` 1 / 0), so what is left on screen is
  the plan rather than the editing tools.

- **The review answer sits with the question it answers.**
  A plan in review opened with a 47px band saying `Review this plan` /
  `Waiting for your decision. The run has not started.`, then the framing row,
  then the toolbar — and the two buttons that *answered* that sentence,
  `Keep planning` and `Approve`, were at the far right of the toolbar, on a
  different row from the box where the reason gets typed. Measured at 1280: the
  note box ended at x=1087 and `Approve` began at x=1201 **on the row below**,
  so sending a review back meant reading a sentence at the top of the window and
  pressing the answer to it near the bottom. The band and the decision are one
  row now: the note box, then the two answers immediately after it, at
  x=1097 and x=1201 on the *same* line as the box they belong to. The toolbar's
  commit group keeps only what changes the stored graph.
  Two smaller things fell out of it. The band said `In review` and so did the
  toolbar chip 39px below it, so the chip is suppressed while the band is up —
  the band is where the state is read, and a chip repeating a heading it sits
  under is decoration. And the band gained `flex-wrap`, because at 390px the
  answers would otherwise have been pushed off the right edge; measured there,
  the band is 85px tall with the note and both answers sharing the second line
  and `overflowing: []` at 1280, 449 and 390.
  New check `the review decision sits beside the sentence that explains it`
  asserts both answers are inside the band and neither survives in the toolbar,
  that all three controls share a line within 2px, and that the gap between the
  box and the answer is under 300px — the number that would have caught the old
  layout, where it was two rows. Proved by putting the pair back in the toolbar:
  `FAIL ... 1 failed, 2 passed`, then restored.

- **The bar said one fact twice and another that is only ever true.** Measured
  at 1280 on `release-gate-review`, the left of the toolbar was 292px: the title,
  a bordered `Enforce` chip 54px wide, and beside it 86px of `Revision 7 · Saved`.
  The mode is a *setting* — it does not change while you work — and it was drawn
  in the same box as `Running`, the one word on that row that does. Both were
  `.pg-chip` with a border, so the constant and the live fact read as the same kind
  of object, and the row moved whenever the run did. `Saved` was worse: the resting
  state, printed every time the graph is *not* dirty, on the same row as a Save
  button that only exists while it is. The mode moved into the provenance line as
  plain text (`Enforce · Revision 7`), tinted only when it is `advisory` — and that
  tint is a mix, not the raw token, because the fill colour used as 11px text
  measured **2.15:1** on the light bar against AA's 4.5; mixed 60% toward the
  primary label the way `--pg-text-dim` and the Start/Finish badges already are, it
  is **4.95:1** light and **9.68:1** dark; `Saved` stopped being printed, while `Unsaved changes` still appears
  whenever it is true. `editor.saved` left both locale tables with it, since
  nothing else could show it. Measured before and after in the same window against
  the previous chunk: lead **205.8px → 145.4px** in review and **291.8px → 231.5px**
  while running, the provenance line **86.3px → 93.7px** — 53px back, and the title
  no longer moves when the run does. The last unlabelled control in the bar went
  with it: refresh was a lone `↻` glyph (25px) whose own `title` already said
  `Refresh`, so the label says it too (61px).
  `tests/bar-lead.mjs` holds both halves — the mode is stated once, the run status
  keeps its badge, the lead carries no badge in review, and the word `saved` cannot
  reach the screen — and it was proved red four ways: the mode chip put back in the
  lead (2 failures), `Saved` put back in the provenance line (1), the glyph label
  restored (2), and the mode dropped from the line entirely (3).

- **A refusal was painted the same grey as a success, and then cut off.** The
  framing row ends in a one-line note that reports two different things: `Applied.
  Undo reverts it.` when a draft lands, and a refusal sentence when the host says
  no. Both were rendered as `className: 'pg-frame-note'` over a bare string, so
  measured in a real window a stale-revision refusal and the success message
  both came out **rgb(129,133,140)** — the same grey, one sentence saying nothing
  worked and one saying something did. `.pg-frame-note--error{color:...}` had
  been sitting in this stylesheet from the start and **was never applied to any
  element in the file**; the banner forty pixels below already distinguished its
  two states by colour, so the editor had the pattern and did not use it. The
  note is `{kind, message}` now and the renderer picks `--ok` or `--error`.
  Fixing that exposed a second layer in the same line: it carried
  `max-width:22ch; white-space:nowrap` with an ellipsis, which fits the
  25-character success sentence and showed **35% of the 80-character refusal** —
  `Revision 4 is no longer c...` at 1280px, 1600px, 960px and 390px alike. The
  one sentence a person has to read was the one sentence cut off. The note takes
  a full line of its own now and the row wraps to give it one; measured after:
  100% of the text at every width above 390, 99% at 390. **The row wrap is part
  of the fix, not incidental**: `flex:1 1 100%` inside a `nowrap` row shrinks
  its siblings to make room for the basis, and the first attempt collapsed both
  inputs to `clientWidth: 0` and painted them on top of the button —
  `frame-start` and `frame-expected` are measured at >200px in the same check.
  New check `a refusal reads as one, and it is readable in full` proved red
  twice, once per layer: restoring the single class reads `a refusal is not
  painted as one: pg-frame-note`, and restoring only the width rule reads
  `the refusal sentence is cut off on screen`.

- **The two sentences the whole plan is about could not be read in either
  field that held them.** The framing row carries the start and the expected
  result — the pair the plan is judged by — and `.pg-frame-field{flex:1 1 0}`
  made the two fields split the leftover width evenly instead of growing to fit
  their text, with a `Draft start and result` button keeping all of its label.
  Measured as the fraction of each value that is actually visible (the field's
  content box against its own text width): at 1280 the expected result showed
  93% of itself, at 1000 63%, at 760 the start 73% and the expected result 38%,
  and at 390 **the start 14%** — 79px of field for 316px of text — and the
  expected result **under two characters**. So this was not a phone problem
  with a phone fix; it was a field that never asked for the room its own value
  needed. Below 960px each field now takes the whole row
  (`.pg-frame-field{flex:1 1 100%}` inside the media query that already wrapped
  the row). Measured after, at 390: the start field 338px and the expected
  result 286px, showing 96% and 53%; at 760 both show 100%; at 1000 and 1280
  nothing moved, because above 960 there is width enough to share. New check
  `the framing row gives its two fields the width of the row` measures all of
  that in a real window and proved red by deleting the rule (`at 390px the
  start field is 79px wide`).

- **Each field now asks for the room its own sentence needs, and the phone rule
  was never the whole fix.** The bullet above gave each field the full row
  below 960px and left them at `flex:1 1 0` above it — an even 50/50 split that
  is correct for two headings and wrong for two sentences of different length.
  `Expected result` carries "The smoke run is green on the staged build and the
  run folder is handed over with its log": 90 characters. The start it was
  sharing half the row with holds 52. Measured as the px of text running past
  the field's own content box, above 960: **0px missing at 1600, but 19.7px at
  1280 and 192px at 1024** — so the long sentence was still being cut on an
  ordinary laptop, by a rule that only ever looked at phones. `@supports
  (field-sizing: content)` makes each field as wide as its value, `min-width:
  12ch` keeps an empty one from collapsing to a caret, and `max-width:100%`
  stops a long one taking the row past the window. Measured after at seven
  widths: `over: 0` on both fields at 1600, 1280, 1152, 1024, 900 and 760, and
  the row still 39px tall at ≥1280 — it only grows to a second line when the
  two sentences genuinely do not fit, which is 73px at 1024 and 107px at 900
  and below.
  Two of the numbers here cost a wrong answer each, and the check now pins both
  as separate assertions. `clientWidth` on an input sized by `field-sizing` is
  the content box, so a percentage taken from it is short by the padding and
  reported **97% for a field that held all 90 of its characters** — the measure
  is the rect minus borders and paddings, against `measureText` of the value.
  And the overflow assertion could not fail at all while the two fixtures' own
  sentences are shorter than the window: a content-sized field stops at
  `max-width:100%` and no CSS variant would push it past, so the check fills
  the field with 240 characters first. Proved red twice, once per assertion:
  replacing the `@supports` test with `(field-sizing: none)` reads `at 1280px
  the expected-result field runs 19.7px past its box (474px of text in 455px)`,
  and removing both `max-width` declarations with `flex:0 0 auto` reads `at
  1280px a 240-character value pushes pg-frame-field, pg-frame-input past the
  window edge (scrollWidth 1809 against 1280)`. The drafting button also
  stopped landing alone against the left edge when the row wraps:
  `margin-left:auto` spends the free space before it, so it is in the same
  place when the row fits and right-aligned when it does not — measured a 12px
  right margin at all seven widths.

- **The dialog heading repeated the plan title the canvas already prints.**
  Measured at 1280x800 on `view=launcher&launcher=overlay&graph=release-gate-review`:
  `.pgx-head-sub` read `Release the console gate` and `.pg-bar-title` 39px lower
  read `Release the console gate` - the same string twice on one screen, and the
  heading is 45% of the width to spend saying it. Same on `monkey-testing`. The
  heading now prints `view.dir`, the directory the plans live in, which nothing
  else on the screen says. New check `the heading says something the screen does
  not already say`, proved red by restoring the title (FAIL) and green after.

- **The plan index filled a window to show two rows, and its rows were wider
  than the list.** Both measured on `view=launcher&launcher=pick` at 1280x800.
  The dialog shell is `height:min(920px,calc(100vh - 72px))` because the canvas
  has to be handed a definite height before it can fit a plan into it — and the
  index was being given that same height for two plan rows: **730px tall for
  190px of content, with 506px blank below the buttons**. And `.pgx-row` is
  `width:100%` inside a 760px list with 11px of padding and a 1px border, which
  in content-box is a **784px** box: 24px wider than its own list, 24px past the
  panel edge at every width below 900, and 8px of real horizontal scroll spent
  on nothing. The shell is wide for the canvas too, so that 760px list sat in a
  **1514px** panel with **377px of empty panel on each side** at 1600px (217px
  at 1280), and a note saying there are no plans was given the same;
  `fit-content` is not the answer either, it collapses the list to 322px. So
  the shell takes a `compact` prop — a canvas keeps the window, a list is as
  tall as its list and only as wide as `min(792px, ...)`, the list's own 760
  maximum plus 16px of scroll padding per side — and a row is `border-box`.
  Measured after: dialog 794x241 for 241px of content, row 760px in a 760px
  list, `scrollWidth - clientWidth` exactly 0 at 1280, 900, 760, 560 and 420px.
  New check `the index is as tall as the list it shows, and its rows fit`, and each
  assertion proved red on its own number: `a row is 24px wider than the list it
  sits in`, then `the dialog is 730px tall for 240px of content, 506px of it
  blank`.

- **One gesture was drawn two ways, eight pixels apart.** The pane has exactly
  two disclosures — `Expand with AI` and `Step details` — and they sat one above the
  other in the same column, at the same rank, doing the same thing. Only one of
  them was a box: `.pg-insp-ai` painted a 1px border, an 8px radius and 9px of
  side padding around a single 24px row set at 13px and bold, while
  `.pg-insp-more-toggle` four lines down was a bare 28px row at 11px in the
  secondary label colour. Measured before the fix: the AI disclosure was 42px
  tall against 28px, with a border where the other had none. A reader has to
  decide what the box means, and there was no answer — it was the newer of the
  two styles, not the more important of the two tools. The box is gone and both
  rows now measure 28px, 0 border, 11px, weight 400, in the same colour. New
  check `the two disclosures in the pane are drawn the same way` compares the
  two rows field by field, and proved red by putting the border back (`the AI
  block still paints a box around its own row: expected 0, got 1`).

- **The pane could not be put down from inside it.** With a step open at
  1280x800 the canvas measured **979px** and two cards were off its right edge
  (`smoke` 43px, `handoff` 245px, with the honest *Part of this plan is off
  screen* hint). The only ways out were to press **Escape** with focus on the
  canvas — which, measured, left the pane open and the step selected — or to
  click empty canvas, which is a press a keyboard user cannot make. The first
  fix I wrote was the obvious one: `Escape` on the canvas clears the selection
  before it closes the editor. Two existing checks said no, and both were right.
  `Closing the dialog asks before it throws unsaved work away` failed because
  adding a step leaves it selected, so the second `Escape` cleared the selection
  instead of re-arming the discard — `Escape did not warn a second time:
  expected 1, got 0` — and `The arrow keys cycle the selection and Escape closes
  the editor` failed because the canvas's documented contract is that `Escape`
  tells the host to close. So the rule is scoped instead of global: inside the
  pane, the first `Escape` puts the pane down; anywhere else it still closes the
  editor. The pane also carries a **×** at the end of its own name row, gated on
  an `onDismiss` prop that only the canvas supplies, so the pane in a test
  harness does not grow a control that would do nothing. It took two hops to
  reach — the button renders in `NodeFields` and the canvas passes `onDismiss`
  to the `Inspector`, so the pane measured *zero* close buttons until the prop
  was forwarded. **The 24px target rule caught the first size I gave it**: at
  18x18 the driver failed with `controls under 24 by 24: the inspector pane:
  pane-close 18x18`, so the hit area grew to 24 and the glyph stayed 14. New
  check `the step pane can be put down without leaving the editor` proves the ×
  closes it on the node route and that `Escape` inside the pane closes it while
  the canvas's own `Escape` still closes the app; it went red as
  `Escape inside the pane left it open: expected 0, got 1` with the branch
  disabled. The sentence in the legend's tooltip now says both behaviours, and
  calls the thing the *step pane* rather than the *inspector*.

- **The card above the fields repeated what the fields said.** With **Step
  details** open, the pane showed `Acceptance: Build, host, two journeys, one
  stop condition.` in the read-only card and, fifty pixels below it, an
  `Acceptance` box holding the same sentence — and the same again for the note,
  the tools and the `Not set:` line. The card's own comment already said why
  that is wrong for the instruction ("the reader sees the same sentence twice
  and has to work out whether they differ"); the same rule simply had not been
  applied to the other four. While the fields are open the card now keeps the
  identity row and the **×**, and prints nothing else. Measured at 1280x800:
  the card was **99px and printed one fact** with the fields shut; with them
  open it is **44px and prints none**, and the way out stayed in place. At
  449x700, where the pane is a 172px strip under the canvas, the content went
  **719px to 680px**. New check `the card stops repeating what the open fields
  already show` presses the disclosure, asserts the facts and the missing-line
  are gone, the name row and the close control are still there, the card gave
  up at least 20px, and that closing it brings the facts back; it went red as
  `the card still repeats the open fields` when the flag was forced true.
  **This also exposed a check that had been passing by accident.** Mounting the
  pane's three states in `tests/client.mjs` reused one hook record set for all
  of them, so `the inspector renders an edge` only worked while the node tree
  and the edge tree happened to want the same kind of slot in the same order;
  one `useState` moved into `NodeFields` was enough to make the edge render
  write `.value` onto a boolean and throw. Each mount now passes
  `{ fresh: true }`, which is what a separate mount is.

- **An empty pane was taking a fifth of the window, and letting go of it
  exposed a real defect.** The side pane was painted on every screen at
  `flex: 0 0 336px`, and until something was selected all it held was one grey
  line, `Select a step to edit it.` Measured at 1280x800: the canvas was
  **1103px of a 1280px window**, and a six-step plan only fitted **five** of its
  cards; at 1440 it was 1352 of 1440. The pane now mounts when there is
  something to show, and the canvas measured **1280px** and fitted all six
  without the reader pressing **Fit to view** first. That is the whole change a
  user can see, and it is one `? :`.
  The interesting part is what it flushed out. The auto-fit was a
  `ResizeObserver` watching the viewport, so *any* width change re-fitted the
  whole plan — including the one the first click now causes by opening the pane.
  Picking a card shrank the plan under the pointer from **0.7228 to 0.55**, and
  `Dragging a step moves it` failed with
  `the step did not move horizontally: 460.75 to 455.3` while the step had in
  fact moved 166 document pixels: the re-zoom cancelled it on screen. A person
  resizing the window is asking for a new fit; a person selecting a step is not.
  The observer is now a `resize` listener plus one `requestAnimationFrame`
  settle, so a window resize still re-fits and a selection no longer does.
  Two tests were quietly measuring that dead pane and are now honest: the
  clip-hint check resized to 1280 because at that width the pane left the plan
  half off screen, and it now uses 1000x760, where the plan does not fit for a
  reason that has nothing to do with a pane; the `11-narrow-window` route said
  `a 1280px window` and now says `a 1000px window, where the plan does not fit`.
  New check `nothing selected leaves the canvas the whole window` asserts the
  pane is absent, the canvas is the whole window, and that picking a card both
  opens the pane and leaves the scale alone. Both halves were proved red —
  forcing the pane on fails `the empty pane is still taking a column:
  expected 0, got 1`, and putting the observer back fails
  `picking a card re-fitted the whole plan under the pointer
  (0.722772 -> 0.55)`.
  The first attempt at the second half used a regex inside a template literal,
  where a doubled backslash collapses to one, so the helper returned `null` on
  both reads, and `null === null` passes. It reported green against the live
  defect until the helper parsed the transform without a regex, and the check
  now asserts the read itself is a number before comparing two of them.

- **One screen had two Delete buttons, and nothing on it said which was
  which.** `view=node` mounted a contextual `Delete` in the bar at `y=94` and a
  second contextual `Delete` in the pane at `y=894`. Both called the same
  `deleteSelection`, so no check could complain: the `Delete in the pane removes
  the step` check clicked the hook, the node count dropped, and it passed. What
  no check asked was whether a person could tell the two apart — and the answer
  was no, not from the label and not from the position. The pane one is gone,
  and so is the edge pane's hook-less twin; the bar keeps it, because the bar is
  the only Delete that exists on **every** view. The `title` that came with the
  pane button was `Right-click a step to change its kind.`, a sentence about
  retyping a step sitting on a delete button — it moved to the card the
  right-click actually lands on, where it is the only place the affordance is
  ever mentioned. Two new checks hold this: `the pane offers no Delete of its
  own, and the bar one still works`, and a general one, `no two controls on one
  screen answer to the same name`, which opens six views and fails if any two
  visible buttons resolve to one accessible name. Both proved red by planting
  the duplicate back (`controls sharing one name: view=node
  graph=monkey-testing: Delete (delete, delete-node) | ...: expected 0, got
  2`). The check count went 87 to 88; the pane footer CSS went with the foot.

- **The dialog's margin is proportional, so a phone gets its width back.** The
  overlay was 88px narrower than the window at every size, and 40px of that sat
  inside a scrim that already had its own padding: measured at 360 the dialog was
  272px wide, so the canvas lost 72px and the plan name in the bar shrank to
  nothing. The margin is now `clamp(16px, 5.5vw, 88px)`, which leaves the wide
  window the same 88px and gives the phone 16, and the height follows the same
  shape. Measured dialog widths 360 to 1600: 342, 371, 426, 531, 569, 664, 853,
  1212, 1514 — the middle used to be *narrower* than the phone below it, because
  the margin stepped down at 560. The check walks five widths, requires no more
  than 12px of margin at 449 and below, at least 24px at 900 and above, and that
  the dialog only ever widens; it reported `the dialog leaves 16px on the left at
  600px` before the assertions were scoped and failed outright with the fixed
  margin restored.

- **The legend printed a keyboard guide on a screen with no keyboard.** The
  folded panel measured **218x82** at 560, 449, 390 and 360 — and 200 of those
  pixels were the shortcut sentence, the widest thing in a panel whose job at
  that size is to be a pill in the corner. It sat over a canvas that is **341px
  tall at 360**. Below 560 the key line leaves the screen and the panel is an
  **83x38** pill, which is 44px of height and 135px of width handed back; the
  swatch rows still open from it, because a touch screen can use a colour key
  and cannot press `Ctrl+Z`. At 1280 the panel is unchanged at 258x82. The key
  line is hidden, not removed: `tests/client.mjs` and `tests/shortcuts.mjs`
  both still find it in the render tree, and the check proves it is back the
  moment the window is wide again.

- **The review band said the run had not started over a run holding at a step.**
  `review.pending` is `Waiting for your decision. The run has not started.`, and
  the band printed it whenever a goal was stated without ever reading
  `run.cursor`. It is true only before step one: a plan sent back from step four
  carries the cursor that disproves it. No demo route renders that state, because
  every review fixture has `cursor: null`, so only the unit render can show it.
  The band now reads the cursor next to the status and picks `review.pendingMid`
  (`… The run is holding at this step.`) when one is set. Two checks in
  `tests/review-bar.mjs` hold both halves: `a run holding at a step is not
  described as one that never started` and `the unstarted sentence is still used
  where it is true`. Proved red by pinning the flag to `false`:
  `>review.pending<`.

- **The review band answered from the far right of a line the reader had to
  find.** Measured at 760 and 920: the sentence and the note box shared one
  line, and the two answers — the only things on the screen that act — sat
  alone on the next, right-aligned, with **366px of empty row to their left**.
  At 449 and 390 the box took a line of its own at 360px and the answers were
  **98px and 67px capsules pushed against the right edge**, so the hole moved
  behind a full-width field instead of leaving. Below 940px the sentence takes
  its own line and the answers sit beside the box they answer; below 560px the
  box and the answers each take the full width, so at 390 they measure **180px
  each starting at x=12**, where they had been pills at 207 and 311. At 1600 and
  960 nothing moved, because 941px is still wide enough for one line — the
  breakpoint is 940 and not 960 for that reason alone. New check
  `the review band answers beside the box it answers` walks 1600, 760 and 390,
  and proved red with the two rules removed: `at 760 the answers sit on their
  own line 41px below the box`.

- **A goal longer than two lines lost its tail on a phone.** Below 560 the read
  line clamped each sentence to two lines, which was honest only for the goals
  that happened to fit: measured at 390 with a 264-character start, **90px of
  sentence was painted into a 36px box** and the remaining two thirds were
  simply gone. Nothing said so — a clamped box reports no overflow, so the
  existing `cut` assertion saw a clean 0 — and a phone has no hover to fetch the
  rest. The line now wraps at that width: the same sentence reads in full at
  **185px** at 390 and 360, the desktop row is unchanged at 39px with its
  ellipsis and hover intact, and the check types the long goal in through the
  row and reads it back so the round trip is what is being measured. Proved red
  by restoring the clamp: `the long goal is cut off on a narrow window: expected
  0, got 1`.

- **No button in the goal row sits alone on its own line.** Below 960 the row
  wrapped to three lines and `Close` sat at y=120 by itself: 34px of row for a
  51x28 control, 107px of chrome above the canvas on every tablet and phone. The last
  field gave up the button's width and the button took the end of that line. That
  reserve was sized for the 51px `Close`, and when the read line's button became a
  69px `Edit goal` it stopped being enough — 698 + 8 + 69 = 775 inside a 736px row —
  so the read line wrapped anyway and measured 95px at 760 and 960 with the button
  alone on a third line. The value now takes a zero basis and lets flexbox subtract
  the button instead of reserving a guess: the read line is 67px at 760 and 960 and
  39px from 1024 up, and the edit row, whose inputs are sized by their own text, is
  unchanged. Below 560 the button keeps a line of its own on purpose: measured,
  sharing it takes a line off the goal and saves nothing at 360.
- **A label sits on the line it names, even when its value wraps.** At 390 the
  expected result is a two-line sentence, and `align-items:center` on the frame row
  centred its 68px label across both lines: measured, the label sat at y=166 while
  the value began at 156 — ten pixels down, beside the second line, reading as if it
  belonged to it. Baseline alignment puts each label on its value's first line at
  every width (390: 158 against 156; 1280 unchanged at 59 against 57) and the row
  stays 113px, so nothing was traded for it. Proved red by putting `center` back:
  `at 390 the "Expected result" label sits 10px off the first line of its value`.
- **A plan with no goal is not asked for a decision.** The first screen a person
  meets said `Waiting for your decision. The run has not started.` over a plan holding
  one placeholder step, offered a note box no action could use, and made `Approve` the
  loudest enabled control on it. The band now says `Say what this plan is for, then
  decide.` and carries no box and no answer; the decision returns with the goal, and
  with the goal row closed the band carries the button that reopens it. Measured by
  the driver on `graph=blank`, then again after both fields are written.
- **The draft button waits until a step says something.** The first screen a
  person ever sees is a plan with one step named `New step`, holding the sentence the
  host writes as a placeholder, and a button offering to draft the goal from it. It now
  appears with the first real instruction instead, on the same rule as Delete and Save.
  The demo grew a `blank` fixture for that state, so the first minute of a plan is a
  route a check can open rather than something only the code knows about.
- **Every control that opens something answers the pointer.** Swept the three
  screens a person edits on and read the rules the page actually shipped: the select
  that picks where a connection goes, the select that picks what kind it is, and the
  legend's drag handle matched no `:hover` rule at all, so the three controls that
  behave differently from a plain box were the only ones that did not look different.
  All three now answer the pointer, and the sweep fails on any pressable `data-pg`
  hook that does not.
- **Keep planning waits for the sentence it sends.** The keyboard already refused an
  empty note (`Enter in an empty box sent a rejection with no reason`), and the button did
  not: measured, the host received a reject whose note was the empty string, so the run came
  back with nothing to act on. The two paths now agree, and the disabled button carries the
  sentence it is waiting for.
- **A plan decision waits for the text the pane is holding.** Approving sends
  the document, and the instruction box in the pane keeps its text locally until
  it is committed: measured on the review route with a sentence typed into a
  step, Approve and Submit were both live and both primary, and the press sent a
  document that did not contain the sentence. The box now reports whether it is
  holding text back, and Approve and Keep planning wait while any box does, with
  the reason in their `title` (`Save the step you are editing first.`). A
  disabled primary also drops its brand fill, because a 45% veil over the
  loudest button on the row read as *the loud one* while being the one thing
  that did nothing. The check types into a box, requires both buttons disabled
  with that sentence, presses Submit and requires both released with the
  sentence gone; cutting the report fails it with `Approve could be pressed over
  text that was never written to the plan`.

- **A disclosure looks like a control, not like a heading.** Both pane toggles laid their
  words and their caret out with `space-between` across the whole 277px pane, so the caret
  sat 196px from the words it belonged to and the row read as two ends of a line; neither had
  a hover state, so a full-width button looked exactly like the plain `Connections` heading
  under it. Measured after: the caret is 5px from its word, both rows answer `pointer`, and
  both declare a hover rule.
- **The first screen named a switch and never said where it was.** The empty
  state read "Turn the mode on and ask for a plan, or open a stored graph": a
  place to turn it on that the sentence does not name, and no definition of the
  one concept the product exists to explain. It now reads "A plan is the steps
  an agent will take, in order. Turn Graphy on in the composer, or start one
  here." — the definition first, then the two ways forward, one of which is the
  button already beneath it. The Chinese table carries the same two sentences.
  A new check pins the headline, the definition and the named place; putting the
  old sentence back fails it with `the first screen says to turn the mode on
  nowhere`.
- **Folding the legend folded the only sentence about drawing a wire.** The
  drag hint lived in the panel's footer and went behind the disclosure with the
  swatch rows, so the gesture the canvas exists for was mentioned nowhere a
  reader could see it. The footer is now outside the fold, with the keys line,
  and the folded panel is 118px instead of 74 — the 44px it costs buys back the
  one affordance that was a secret. A phone still drops it: below 560 there is
  no mouse and the panel is a pill, so the chords and the drag sentence both
  leave while the swatch rows still open. The check requires the sentence on
  screen while folded, in words, and that it survives a fold-and-unfold round
  trip; restoring the old conditional fails it with `the drag sentence was
  folded away with the dictionary`.
- **The bar held one row by making the plan's name unreadable.** On a phone
  the row gives ground before any button does, and the name was the first
  thing to go: measured at 390 on a run waiting on a human gate — the state
  that most needs a name — `.pg-bar-title` was 15px of the 145px it holds,
  one character and an ellipsis, with the full text parked in `title`, which
  a touch screen never shows. Two things were taking that room: the spacer,
  which is decorative and was taking a share of the free space, and the
  saved/unsaved line, whose fact the `Save` button already carries by
  existing. The spacer no longer grows, the save state leaves a phone's bar,
  and below 560 the spacer leaves the row altogether: measured at 360 it was
  painting 80px of empty space while the name was cut from 145px to 80 — more
  width than the plan's own name. With it gone the review route shows the
  whole 145px at 360. A run waiting on a human gate carries one action more
  than the row has room for and still keeps 48px of 145 there, so the check
  pins the cause rather than promising the outcome: `the spacer takes 80px on
  the review route at 360x640` fails the moment the rule goes, and the name is
  required at no less than 45% of its text from 390 up, where every route
  holds it.
- **The control that deletes a plan printed the glyph that means close.** In
  the index, each row ended in a 24px `×` — the same character, at the same
  size, as the dialog's own corner cross on the same screen. One of them
  destroys the plan. The two-press arm was honest; what came before it said
  nothing, and the deed was named only in the accessible name and the tooltip.
  The row reads `Delete` at rest and `Delete for good: <title>` once armed, so
  the two presses differ in their words as much as in their border. The check
  requires the resting text to be the word, requires it to differ from the
  dialog's cross, keeps both states at no less than 24px, and fails when the
  glyph comes back with `the destructive row control reads "×"`.
- **An armed delete had one answer.** The plan index deletes in two presses:
  the row arms and the same control asks again with the plan's name in it. That
  part was right, and the question still had only one answer — pressing the row
  again. A reader who changed their mind could press the dialog's cross, which
  leaves the index and the list with it, or nothing. The armed row now carries
  `Cancel`, which puts the arm down and leaves everything else alone; Escape
  still closes the index, because the shell that owns the dialog answers it and
  the arm dies with the dialog, so there is no state to strand. The check arms
  the row, requires the way out at no less than 24px, presses it, and requires
  the row back to `Delete:`, both plans still listed and no `discard` sent; the
  earlier half of the same check proves the way out does not exist before the
  question does. Hiding the button fails it with `the armed row offers no way to
  put the arm down: expected 1, got 0`.
- **Three crosses on one screen were all called "Close".** With a step pane
  open and a refusal showing, the pane's cross and the notice's cross were both
  announced `Close`, and the dialog's cross made three: a screen reader listing
  the buttons says "Close, button. Close, button." and the reader has to press
  one to find out which close it is. Each names what it closes now — `Close the
  step pane`, `Dismiss this notice` — while the dialog's cross keeps `Close`,
  because it is the only thing on that screen that closes a dialog. The check
  opens the pane, types into it, presses the pane's cross to raise the refusal,
  and requires two crosses with two different names and neither of them bare
  `Close`; putting the old label back fails it with `a cross is still announced
  only as "Close": ["Dismiss this notice","Close"]`.
- **A step's kind was reachable only with a right-click.** The pane listed the
  title, the tools and the note, and the kind was deliberately left out because
  retyping a step has rules — leaving a decision rewrites its branches — and a
  select that wrote the document directly would bypass them. That reasoning was
  right about the write and wrong about the reach: the rules live in the
  canvas's `changeKind`, the select now calls it, and a reader without a mouse
  can retype a step at all. The select sits at the top of the pane's field list,
  labelled `Kind`. The first version changed nothing because `MoreFields` is its
  own component and the prop had been forwarded only to `NodeFields`: the
  handler arrived at `Inspector` and was `undefined` two levels down, which a
  temporary `typeof` log proved in one run instead of three guesses. The check
  opens a `task` step, reads the select's value and its `label[for]`, switches
  it to `check`, saves, and requires the saved document to hold the new kind;
  dropping the second forwarding fails it with `the select did not take the new
  kind: expected "check", got "task"`.
- **The pane's connections are one section, not two.** The picker that adds a
  connection and the list of connections already there were two
  `.pg-insp-field` blocks with two headings fifteen pixels apart, so the screen
  read as two unrelated topics and left the reader to work out that the picker
  belonged to the list. The picker is now the last row of the connections
  group, which is named once; its own visible label is gone and the select
  carries the name for a reader who lands on it. Because a bare `Pick a step…`
  under a list reads as a filter, the placeholder now says what the press does:
  `Pick a step to connect to…`. The check requires the picker to sit inside the
  group labelled by the connections heading, no `label[for]` of its own, and an
  accessible name that is not a locale key; putting the label back fails it with
  `the picker is not inside the connections group`.
- **The mode chip says what the mode means.** The bar printed `Enforce` or
  `Advisory` and nothing else, and the two words are promises about what a
  gate does — one denies a tool outside the step's allowlist, the other only
  records it — which no single word carries. Each mode now carries its
  sentence as the chip's tooltip, so the bar stays one word wide and a hover
  answers the question. `tests/bar-lead.mjs` pins both branches and the
  sentence on each, and its negative control no longer matches the chip's
  markup by a literal string (that string had already drifted once).
- **A first draft does not print its revision number.** The bar's provenance
  line said `Enforce · Revision 1` on every brand-new plan, where "1" is the
  only value it can hold and nothing can act on it. The revision now renders
  from the second one, so a plan the agent reworked still says which draft it
  is (`Revision 7`) and a fresh one says only `Enforce`. Measured at 1280 the
  line goes 94px to 36px on `graph=blank`, and the driver asserts both ends.
- **The review band asks for a decision once, never over an open row.** With the
  goal row open there were two ways to finish on one screen — `Done` in the row
  and `Approve` in the band — and blurring the second goal field flipped the band
  to "Waiting for your decision", note box and all, while the row was still
  being written: measured at 390 on a fresh plan, roughly 500px of chrome sat
  above a canvas that had not started. While the row is open the band keeps its
  title and offers nothing to decide; closing it brings the sentence, the box
  and both buttons back. Measured at 390 on a plan with a goal the band goes
  123px to 41px while the row is open, and back to 123px when it closes. A new
  layout check pins those three states, and the older check that asserted the
  decision arrived with the typed goal was rewritten to the new intent rather
  than deleted.
- **The empty plan shows `Add step` once.** With the last step deleted the note
  in the middle of the canvas offers the one action left, and the bar offered it
  again 400px above — measured at 1280, the bar held four controls including a
  70px copy of the very button the canvas was showing. The bar keeps its copy
  from the first step on, so the empty state reads `⋯` `Refresh` `Save` and the
  button it means sits where the person is looking. A lap of ten Tabs still
  passes through it.
- **No control on the canvas is disabled, and one marked unavailable says why.**
  The class behind the original complaint, a bar of buttons that could not act,
  was fixed surface by surface and nothing held it fixed. The layout check now
  sweeps `.pg-root` on three routes at five widths, fifteen samples, and asserts
  two things: no element carries `disabled`, and every `aria-disabled="true"`
  element carries a non-empty `title`. Measured 0 and 1; the one is
  `Keep planning` with no reason typed, whose title is the sentence it needs.
  The first draft swept only `.pg-bar` and its red proof stayed green, because
  the review band is not the bar, so the guard had to widen to the whole canvas
  before an injected `disabled` was caught.
- **A phone toolbar is one row, with or without a selection.** Below 560px the
  two action groups were blocks in a wrapping bar, so whatever did not fit
  jumped to a line of its own — always the last item. Measured at 449x700
  the bar was 81px with `Refresh` alone on the second row; at 390x844
  selecting a step adds `Delete` and pushed it there again, and a row
  holding one button costs 36px of canvas and reads as a mistake. On a
  phone the groups now dissolve into the wrap, the revision steps out of
  the provenance line (the mode and the unsaved word stay), and the title
  gives ground — 112px, or 64px once `Delete` is on the line. Measured 45px
  at 390, 449, 760 and 1280, one row at every one of them, before and after
  selecting a step. The dots between those facts are painted in CSS between
  sibling spans, so a hidden fact takes its separator with it. Proved red by
  deleting the `:has([data-pg="delete"])` rule, which reported `the bar grew
  to 81px once a step was selected`.
  A breakpoint was the wrong answer for the phone. The 385px rule was
  measured on the review route, and a running plan carries a wider status
  word: measured, the running route wrapped at 400 and 420 while the review
  route was still one line at 390. A media query cannot know how wide a chip
  it is not drawing, and the overlay's bar sits inside a dialog, so it has
  less room than the window. The bar now never wraps (`flex-wrap:nowrap`), and
  below 560px the title is what gives ground: `flex:0 1 auto` with
  `min-width:0`, shrinking to whatever is left and ellipsising. Measured one
  row at 360, 390, 449, 560, 600, 700, 900 and 1280 on the review route, a
  running plan and the overlay, before and after a selection. The check walks
  two routes at five widths from a fresh open each, and reported `the bar is
  81px on a running plan at 400x900` when `flex-wrap:wrap` was put back.
- **A stacked step pane opens on the work, not on its title.** Under 960px the
  pane stops being a column and becomes a sheet, capped at 44% of the body. At
  449x700 that was 169px of a 434px pane, and the instruction box — the field
  the pane exists for — began 130px into it and ended at 740px under a 700px
  window, with every control below it: the sheet opened on the step's name and
  nothing to press. The cap is now `min(60%, 420px)`, measured 231px at
  449x700, 250px at 760x640, 322px at 390x844 and 309px at 960x700, which puts
  the box inside the sheet at every one of them and still leaves the canvas
  152px or more. Pinned by a layout check at 449x700, which reported `the edit
  box ends at 740px under a pane that ends at 700px` when the old cap was put
  back.
- **Both sides of the height breakpoint are usable, and that is now measured.**
  A breakpoint is a cliff by construction: below 960px wide and 830px tall the
  pane is stacked above the canvas, and one pixel taller the older split
  returns, canvas above and pane below. The sweep - seven routes at 820x900,
  900x830, 900x831, 960x900 and 961x900 - found no horizontal scroll and no
  element outside the window anywhere. Measured at the seam on `view=node`: at
  900x830 the pane takes 410px above a 290px canvas, at 900x831 the canvas takes
  292px above a 409px pane. Both shapes are usable, so the numbers are pinned
  rather than the layout rebalanced - lowering the band by one pixel makes the
  check report `at 900x830 the pane is static beside the canvas, not above it`.
- **The stacked pane is a sibling of the canvas, not a sheet over it.** It was a
  sheet from the round that gave the phone a usable step, and the sheet had to
  take the canvas out of the tab order to stay honest: measured at 390x844, a
  409px step covered all 676px of canvas, 267px of the sheet was empty
  background, and the plan was invisible and untabbable at once. A half-covered
  strip was measured and rejected - it leaves controls visible that `inert`
  forbids the keyboard to reach, so it is worse than either extreme. The pane
  therefore takes the height its content needs, capped at `calc(100% - 120px)`
  so the canvas keeps a 120px floor, and the two are siblings: at 390x844 the
  canvas keeps 266px with the selected card panned into it, at 900x800 the step
  takes 410px above a 260px canvas, at 360x640 the step takes 352px above 120px
  and scrolls its own remaining 56px. Nothing is `inert` any more, the root is
  always `tabindex="0"`, and the `SHEET_QUERY` constant and the effect that
  watched it are deleted. The layout check that used to assert the sheet now
  asserts the sibling shape at two sizes plus a 14-press Tab lap that must reach
  the step and the canvas both; putting the absolute-positioned sheet back makes
  it report `the sheet still covers 279px of the canvas`.
- **A pane is capped by the canvas it has left, not by a fraction of the body.**
  The stacked pane's cap was `min(60%, 420px)`, a number chosen for one window
  shape and applied to all of them. On the review route at 900x860 the body is
  635px, so the cap was 381px for a 408px step — the connect picker was cut in
  half at the fold and the pane turned into a scrolling column for 27px. The cap
  is now `min(calc(100% - 200px), 420px)`: the canvas keeps a 200px floor and
  the pane takes the rest up to its own limit, measured 409px at the same
  window with nothing hidden, and the canvas at 226. Below 620px of body the
  fraction is the tighter bound and still wins, which is where the sheet band
  began. That band is gone with the sheet; the pane's cap is now
  `calc(100% - 120px)`, the canvas floor, measured 410px at 900x800 and 352px at
  360x640. The layout check asserts both halves of that — `the pane got 382px of
  a 635px body` when the fraction is put back.
- **A split is only a split when both halves fit.** Under 960px the pane stacks
  under the canvas, and that was taken as the answer at every height. Measured
  on `view=node` with a step open: at 900x800 the canvas got 229px and the pane
  346px with 63px of the step under the fold, at 760x700 it was 189 and 286 with
  123px hidden. Two halves that are both too small is not a split. The sheet a
  phone already had now also covers the stacked band whenever the body is under
  830px tall, so the canvas keeps its full 575px at 900x800 and the step gets
  all of it while open; at 900x900, where the pane fits its 408px of content in
  406px, nothing changed. The stacked band was then one `SHEET_QUERY` constant
  feeding both the CSS and the pan-into-view effect; both are deleted with the
  sheet, and the pan effect reads the viewport box it measures, which is the
  strip in this layout. A 900px-wide sheet keeps its text in a 560px column, because 130
  characters on one line is not a sheet. Pinned at three geometries — beside at
  1280, stacked at 820x900, covering at 820x700 — and putting the single-query
  CSS back made it report `at 820x700 the pane starts at 363 over a canvas
  starting at 140`.
- **A goal on a narrow window is a sentence you can read, not an ellipsis.** At
  390 the expected result is 474px of text in a 286px box, so two thirds of the
  plan's own objective was an ellipsis — and a phone has no hover to fetch the
  rest. Under 560px the read line wraps to two clamped lines instead: measured,
  both sentences fit, nothing overflows the window, and the row costs 18px more
  than the single line it replaced (95 → 113px). Above that width the line is
  unchanged. Proved red by deleting the rule, which put the text back over the
  side of the window.
- **A folded legend does not offer to shut itself twice.** The 74px folded bar
  carried the fold arrow and the cross that removes the panel: two dismiss
  controls 20px apart, and the corner people aim at was the one that made the
  legend vanish instead of unfolding. The cross now exists only while the rows
  do, so the folded bar went from three controls to two. Unfolding is one press,
  which keeps hiding reachable, and the check proves both states rather than the
  old one: no cross while folded, one while open, and the hide/show round trip
  still ends where it started. Proved red by painting the cross while folded.
- **A goal you already wrote down is a sentence, not two boxes.** The frame row
  painted Start and Expected result as full-width inputs on every screen whether
  or not the plan answered them. Measured at 1280 on the monkey-testing fixture,
  that was 58px of canvas, two inputs and a Draft button above a goal that had
  been stated for three revisions. Now the row reads what the plan says — both
  fields on one line, ellipsised, the empty half dimmed — and a single
  `Goal` button opens the boxes for a plan that has none; a half-filled goal
  still opens, because there is still something to collect. The inputs join the
  tab order only while they exist, and closing the row puts the sentence back.
  Measured: the band 84 → 39px, two inputs and a one-way button replaced by one
  line and one button; the palette fixture, whose goal is empty, still opens
  with both fields. A driver check drives both directions and was proved red by
  forcing the initializer open (four failures, including the frame's fields
  arriving unasked on the node screen) and closed (the empty-goal plan stopped
  asking).
- **A name that points at nothing is worse than no name.** The pane's new
  connection list was labelled `<label for="pg-wires">`, and no element carried
  that id: a sighted reader saw a heading, a screen reader saw an unnamed group,
  and every visual and functional check passed anyway. A sweep of six screens
  looking for the three things a browser itself relies on — one id per element,
  every `for` / `aria-labelledby` / `aria-describedby` resolving to an element
  that exists, every visible control nameable by its own tag's mechanism — found
  this one reference and nothing else on any screen. The heading is now a
  `span` that names the group it sits in (`role="group"` plus
  `aria-labelledby`), and the new check `every name a control points at exists,
  and every control has one` opens six screens and fails on all three rules
  (109 to 110 checks; it refuses to pass on fewer than forty controls). Proved red by putting
  the `<label>` back: `the step pane: DIV.pg-insp-field -> pg-wires` and
  `the step pane: LABEL.pg-insp-label -> pg-wires: expected 0, got 2`.

- **A menu you can only reach with the mouse is not a menu.** The right-click
  menu on the canvas carries `role="menu"`, five `role="menuitemradio"` rows and
  `aria-checked`, and it could not be opened by any key: `Shift+F10` and the
  `ContextMenu` key both did nothing, focus never entered it, and the arrow keys
  steered the graph behind it. That mattered more than a missing shortcut
  usually does — right-clicking empty canvas is the only way to place a step at
  a spot of your choosing, and right-clicking a step is the only way to change
  its kind, so both capabilities were pointer-only. `Shift+F10` and the
  `ContextMenu` key now open it at the selected step (or the middle of the view
  when nothing is selected), focus lands on the first row, the arrows and
  `Home`/`End` walk it with wrap-around, `Escape` closes it and hands the caret
  back to the canvas so the shortcuts keep working, and `Tab` dismisses it.
  Measured before: `Shift+F10 -> menu count: 0`, `focus after right-click:
  DIV inMenu=false`, `ArrowDown inside menu -> active: pg-root`. After:
  `Shift+F10 -> menu count: 1`, `focus after open: BUTTON[ctx-task]
  inMenu=true`, and the walk reads
  `ArrowDown->ctx-check,ArrowDown->ctx-decide,ArrowUp->ctx-check,End->ctx-human,Home->ctx-task,ArrowUp->ctx-human`.

- **A connection was a pointer-only kind of thing.** The arrows walked the
  steps and stopped there: ten `ArrowRight` presses selected zero connections,
  and the accessibility tree held six options and no edge anywhere — so a
  keyboard user could not select a connection, read which two steps it joins,
  change its condition, or delete it, though every one of those existed on a
  pointer. The harder half is naming it. A connection has no text of its own;
  it is a line between two cards, and two connections leaving one decision are
  indistinguishable without the label painted on the line, so the name is built
  from the two ends plus, where there is one, that label:
  `On success connection from "Write the release brief" to "Which host takes
  the smoke?"` and `Option connection "the VDI host" from "Which host takes the
  smoke?" to "Hand the run folder over"`. The ring is the steps and then the
  connections, and `aria-owns` on the listbox is what admits them — they are
  painted in a sibling `<svg>`, so there is no child relation for a reader to
  walk, and without that attribute every new `role="option"` would be
  unreachable anyway. The pane a connection opens was headed **Node details**,
  because the two kinds of selection share one component and only the node side
  had been named; it says `Connection details` now, and `editor.inspector` — dead
  ever since the node pane started naming the node itself — was deleted rather
  than left to rot. Proved red twice, on two different assertions: dropping the
  connections from the ring fails `one press past the last step landed on a
  <DIV>, not a connection`; keeping them in the ring but stripping `role`
  fails `the connection is not exposed as an option: expected "option", got
  null`.

- **A broken page now says which request broke it.** One run failed with
  `no chunk registered as client.inspector.js` — the plugin's internal symptom,
  naming no request at all — and the search for it was guesswork until the run
  was repeated. The runner keeps the page's own request log now and reports the
  URL. Two details decide whether that log is signal or noise: Chrome's
  `Network.loadingFailed` carries a `requestId` and **no URL** (so the first
  draft reported `request: Script failed (net::ERR_ABORTED) for 1234.5`, which
  names nothing a person can look up), and the demo server has never served a
  favicon, so every route's 404 would otherwise bury a real one under one
  guaranteed line per page. `requestProblems()` in `scripts/lib/browser.mjs` is
  a pure function over recorded CDP events for exactly that reason, and
  `tests/harness-requests.mjs` holds it to eleven cases including both of those.
  Proved by putting a missing chunk in `.demo/index.html`: the check now fails
  with `request: 404 Script http://127.0.0.1:8781/nope-does-not-exist.js`.

- **A plan can be finished without a mouse.** An edge could only be drawn by
  pressing the 12px dot on the right edge of a card and dragging it onto
  another card. Measured on the canvas route: `beginEdgeDraft` was bound to
  `onPointerDown` on `.pg-port--out` and to nothing else — no menu item, no
  keyboard path, no pane field. Everything else in the editor could be done
  from the keyboard, including selecting a connection, editing it and deleting
  it, but the one gesture that puts a second step on the map could not. The
  pane now carries a picker: a `select` listing every step this one does not
  already point at, and a Connect button that is disabled until a step is
  picked. It lists only unlinked steps, so it cannot offer a connection the
  editor will refuse, and when every other step is linked the row becomes the
  sentence "This step already points at every other step." instead of a select
  holding nothing but its placeholder and a button that can never enable. Both
  paths now build the edge through one `connect(fromId, toId)` owner, so the
  drag and the picker cannot disagree about ids, kinds or labels — and that
  owner gained the duplicate guard the drag never had. Two checks drive it:
  pick, press, the edge count rises by one, and the step that was just linked
  drops out of the list.
- **Enter presses the control that has focus.** The canvas listens for keys on
  its root, which is correct — a plan is one composite widget — but the Enter
  branch above it called `preventDefault()` on the way past, whoever had
  focused it. Measured with real key events: Enter on `add-node` left the node
  count at 6 and fired no click, while Space on the same button added the node;
  Enter on `expand-toggle` opened nothing, and Enter on the overflow button did
  not open the menu. Every button in the editor and the pane was dead to the
  one key a keyboard user presses to activate them. The overflow items were
  the exception, and that is what kept it hidden: they live inside
  `role="menu"`, and the menu guard returns before the Enter branch is reached.
  The canvas now declines Enter when the focused element is a button, a link, a
  summary, or anything carrying a menuitem, tab or button role, so the key
  reaches the control. Space was never the canvas's to take, which is why the
  defect could sit behind it for so long. A check presses Enter on a toolbar
  button, on the overflow button and on a pane disclosure, then puts the caret
  back on the canvas root to confirm Enter still opens the selected step there.
- **The README states the number of controls the driver presses, and that
  number is measured.** It said eighty in one sentence and eighty-five in the
  file: five checks had arrived and the prose had not moved. Both sentences are
  now read by `tests/readme-counts.mjs` and compared against the `check(`
  calls, which is the same guard the Layout table has had since it went stale.
- **The step ceiling says so instead of swallowing the press.** The canvas
  refuses a graph past eighty steps, and the server refuses the same graph
  with `too_many_nodes`, but the client's refusal was a bare `return`.
  Measured at the ceiling: the seventy-fifth press of Add step added nothing,
  painted nothing, and left the button enabled, so the only reading was that
  the editor had stopped working. The press now answers with the limit, and
  the button carries `aria-disabled` and states the limit as its title before
  it is pressed. It keeps its place in the tab ring, because a control that
  vanishes cannot be asked why. The same sentence answers the 160-connection
  ceiling, which had the same silent `return` on the drag path — and the pane's
  connection picker, which vanished at the ceiling instead, now prints it too.
  `tests/node-pane.mjs` renders the pane at `canConnect: false` to hold that.
- **The legend can be moved without a pointer.** Dragging the panel was the
  only move in the editor with no keyboard path, and the reach audit said so:
  of every element carrying a `data-pg` hook, `legend-grip` was the one no Tab
  could reach. It was a `<span>` with a drag handler, no role and no key
  handler. Hiding the legend answers "get it off my plan" but not "put it
  somewhere else", so the panel could only be placed by a gesture. It is a
  button now, 24px tall so it meets the target size, and the arrow keys nudge
  it 8px a press and 40px with Shift. The arrows had a second problem: with the
  caret inside the panel they still cycled the selection behind it, so the
  panel moved nowhere while the plan changed underfoot. Measured with real key
  events at 1280x800: `ArrowLeft` with Shift moves the box exactly 40px left
  and `ArrowDown` exactly 8px down, and the selected id is unchanged after
  both. The new place is written to storage by the same path a drag writes it,
  so a nudged panel comes back where it was put.
- **A card is tall enough to hold the largest thing it can be asked to show.**
  The fixed 104px card was shorter than its own design: a two-line title, the
  two rows of branch chips a decision can carry, and the state foot together
  need **125px** measured, so the title's second line was drawn past the card's
  bottom border and printed on top of the chips. It survived every test in this
  repository and it broke the Linux CI run, because the font there is wider and
  only a wider font made the title wrap. The card is 132px now, the title and
  the chips are `flex: 0 0 auto` so nothing is squeezed into a box that cannot
  hold it, and two assertions hold both halves of that: `clip.truncation`
  catches text crushed inside its box, and a new `clip.overflow` catches a card
  that paints past its own edge. Neither alone would have found this — the bug
  was both at once, a card too short for its content whose content was then
  allowed to shrink. Forcing the box back to 104px turns `clip.overflow` red
  with `choose pg-node-foot runs 8.75px past the card`.

- **A host that never answers says so, instead of going quiet.** A press that
  talks to the host set `busy`, disabled the controls that would race it, and
  waited for the promise to settle — and nothing in this repository gave that
  promise a deadline. Measured against a stub that returns a promise which never
  settles: 1.5s after pressing **Approve** the screen was byte-identical to the
  moment before the press — buttons greyed but still reading `Approve` and
  `Keep planning`, no banner, no sentence — and it was still identical nine
  seconds later. **Save** had always swapped its label for `Saving…`; the two
  buttons that decide a run's fate went silent at exactly the moment a person
  needed to know whether their press had landed. Each call now runs through one
  wrapper that records which call is in flight, so the button that was pressed
  names the wait (`Approving…`, `Keeping…`) within a second; past four seconds a
  banner states how long it has been, that nothing has been written, and that
  reloading the page is the way out. Four seconds is the threshold because the
  demo's own stubs answer in under 20ms and a notice that flashes on every
  ordinary save is noise, which the same check pins in both directions: nothing
  at 1.2s, the banner at 4.7s, and a fast host never sees it at all.

- **The way out it named was a button that was dead while it spoke.** The
  banner's first draft ended "reload the plan if this lasts", which is the
  refresh button's job — and that button carries `disabled` for exactly as long
  as the call is in flight, which is exactly as long as the banner is up.
  Measured: `refreshDisabled: true` at +5.2s, with the advice on screen. Every
  other control in the bar was still usable, so the sentence pointed at the one
  control it could not use and at nothing else. It names the page now, and the
  check holds both halves: `reload the page` must be present, `reload the plan`
  must be absent, and the refresh button must still be disabled at that moment —
  because if it ever becomes usable then the advice would be true and the
  assertion would be testing nothing. Proving it red also had to be aimed at the
  right file: `locale/*.json` is the source the tests read, but the page runs
  the `client.locale.js` mirror, so reverting only the JSON left the check green.

- **A wire's label was painted under the card it crossed.** The plates lived in
  the wire `<svg>`, and that layer is a sibling that paints before `.pg-world`,
  so every plate whose midpoint landed on a card was covered by it: measured on
  the release gate, `ship without a smoke` — the predicate that sends the run
  back — sat 100% under the gate card. It was drawn and unreadable. The labels
  now live in their own `<svg>` after the cards; the wires deliberately did not
  move, because a wire lifted over a card would strike a line through the title
  it connects. The cost is the letters under a plate, and it is one character's
  corner: measured as real ink through a text `Range`, 7.4 x 2.0px, not the
  284px² an element-box intersection reports. Two checks hold it — the demo's
  self-check asserts the layer order and that every plate sits in its own group,
  and `clickthrough` asserts the three siblings in that order *and* that at
  least one plate really is over a card, so it cannot go green on a layout where
  nothing overlaps. Proved red by moving the layer back: `the labels no longer
  paint after the cards, so a label can be buried again`.

- **Approve was the one press that skipped the validation every other press runs.** The
  canvas has exactly one `validateGraph` call and it lived inside `save`, so the two buttons
  disagreed about the same document. Measured on `release-gate-review`: one press of **Add
  node** grows a step with no instruction; **Save** then answers `The plan has 2 problem(s).`
  and `__DEMO_CALLS__` stays empty, while **Approve** on the identical document painted
  `Approved.` and called `onApprove(id, title, revision, nodes, edges, meta, run nodes=7)` with
  the empty step inside. `onApprove` saves before it approves (`client.js`), so the real host
  would have refused it and the refusal would have arrived as a thrown error rather than the
  bulleted list, but the demo stub answered `ok: true` and the screen said the plan was
  accepted. Approve runs the same check now and the guard is synchronous, so it costs no round
  trip. The press also stopped borrowing the Save button's sentence: `The graph was not saved:
  {count} problem(s).` is a true sentence about Save and a false one about Approve, and `{count}
  more not shown. Fix these first and press Save again.` told a person to press a button they
  had not pressed. Both read `The plan has {count} problem(s). Fix them, then save or approve
  it.` in the four locale tables, in the three host builders that write the same message
  (`lib/graph.js`, `lib/panel.js`, `lib/tools.js`) and in `docs/protocol.md`, which documents
  it. Proved red in a real browser by removing the guard: the same three presses returned
  `{"cls":"pg-banner pg-banner--ok","text":"Approved."}` with `approveCalls: 1`, and the
  click-through check that now covers it asserts `approveCalls === 0`, one `pg-banner--error`,
  zero `pg-banner--ok`, and the word `instruction` in the list under the sentence.

- **A sheet over the canvas took the canvas out of focus with it, until that pane became a sibling (see above).** The pane is
  a sheet below 560px, and below 960px of width when the window is under 830px
  tall. It covers the canvas completely in that mode, but the canvas stayed in
  the page: measured at 900x800 with a step open, sixteen Tab presses stopped
  three times on controls the sheet was covering — `clipped` at y=766,
  `legend-grip` and `legend-toggle` at y=715, each reporting `.pg-side` as the
  element at its own centre — and then once on the 800px canvas root, whose
  centre sits under the pane. Four presses of evidence that focus had vanished,
  before the pane's own close button was reached. The canvas is now `inert`
  (out of the tab order and out of the accessibility tree) and the root drops to
  `tabindex="-1"`, exactly while the sheet covers it and there is a step open to
  cover it with. In the split at 820x900 nothing is covered, the canvas is not
  inert, and every one of those stops is reachable again — the check asserts both
  halves, so it cannot be satisfied by removing focus from the canvas wholesale.
  Red twice, one half at a time: without `inert` the check fails with
  `the covered canvas is still in the page`, and with `tabindex="0"` restored it
  fails with `the canvas root is still tabbable (0)`.
- **The goal row is finished by `Done`, not by `Close`.** The row that states
  where a run starts and what it must produce has a read line and an edit form,
  and one button between them. Collapsed it says `Edit goal`; open it said
  `Close`, 12px from the end of a row that belongs to the plan, one line above a
  toolbar that holds it, and next to a dialog that has a Close of its own. The
  press does not close anything — the row stays and the sentence comes back — so
  the label says what it does. A driver check holds the pair (`Edit goal` /
  `Done`), requires that no control in the row is announced as Close, and proves
  the press restores both values; it fails with `the open fields are finished by
  "Close"` when the old string is put back, and with `a control in the goal row
  is still announced as Close: expected 0, got 1` when only the announcement
  reverts.

- **Approve asks before it leaves a typed sentence unsent.** The box in the
  review band asks "What should change?", and Approve is the press that says
  nothing should. Measured, a sentence typed there and then approved reached
  nobody: the band closed over it and the plan ran. The first press now says what
  it would do — the primary becomes `Approve without it`, with a tooltip naming
  `Keep planning` as the button that sends the text — and only the second press
  spends the approval. Typing again withdraws the question, because a new
  sentence is a new one. The check holds all four facts; putting the guard back to
  `false` fails with `the asking press says "Approve": expected "Approve without
  it", got "Approve"`, and removing the disarm fails with `a new sentence kept the
  old question: expected "Approve", got "Approve without it"`.

- **A press that takes its control away hands the focus back.** Two presses
  remove the thing that was just pressed, and both dropped the caret on
  `<body>`: measured at 1280x800, `Delete` emptied the selection its own button
  exists for, and `Keep planning` cleared the box its own button waits on — and
  a disabled button cannot hold focus, so Chrome moved it to the document. A
  keyboard user was left outside the editor, one Tab from the top of the page,
  with no way back to where they were. Both now hand focus somewhere honest:
  the empty note box after `Keep planning` (measured `review-note`, and the next
  arrow key works), and the canvas root after `Delete` (measured `pg-root`, and
  `ArrowDown` picks a step again instead of scrolling the page). The check
  `a press that takes its control away hands the focus back` pins both halves
  and is red twice: `after Delete the caret sits on "body"` and `after Keep
  planning the caret sits on "body"`.
- **A press that reveals a field puts the caret in it.** The mirror of the
  press that takes a control away. `Edit goal` swaps itself for `Done` in the
  same DOM slot, so focus stayed on the button while two empty fields opened
  beside it: measured, the caret sat on `frame-close` with `frame-start` one
  Shift+Tab away. Hiding the legend replaces the panel with a different element
  (the pill), so the caret had nowhere to land: measured `pg-root` under a real
  click and `<body>` under a bare `.click()`. `Edit goal` now moves the caret
  into the first field, so the next key types into it; hiding the legend hands
  focus to the pill that brings it back, and bringing it back hands focus to the
  fold arrow — so `Enter` on the pill reopens the panel, which the check proves
  end to end. Check `a press that reveals a field puts the caret in it`, red
  twice: `Edit goal left the caret on "frame-close"` and `hiding the legend left
  the caret on "pg-root"`.
- **Hiding the legend is a verb in the menu, not a cross in the bar.** The
  panel is folded by default, and its `×` only existed while the rows did, so
  dismissing a folded bar cost two presses — and the first one *opened* the
  thing being dismissed. That is a press that looks like it shrinks something
  and grows it instead. `Hide the legend` / `Show the legend` now live in the
  overflow menu beside fit, layout and zoom, and the same row carries both
  verbs (measured at 1280: `Hide the legend` while up, `Show the legend` while
  down). The bar keeps one control, the fold arrow, plus its drag grip, and the
  dead `.pg-legend-hide` rules are gone. The check presses the row both ways and
  is red twice: `the menu offers no way to hide the legend` and `a hidden legend
  still offers to hide itself`. The menu row survives at every width — it is the
  only way a phone can dismiss the panel, and the layout check now counts it
  among the five actions it keeps there.
- **Selecting a step does not move the toolbar.** Delete used to appear in the
  create group the moment a step was selected, and that group is anchored to
  the right edge, so its arrival pushed every control before it left: measured
  at 1280, `Add step` went from x=1099 to x=1039 and Delete landed in the
  pixels `Add step` had just vacated — the same press, aimed twice, the second
  time destructively, with no undo in front of it. The bar keeps its geometry
  now: `Add step`, the menu button and `Refresh` stay at their coordinates
  whatever is selected, and Delete is the last row of the overflow menu, only
  while a step is selected, with its `Del` hint. The check measures all three
  buttons before and after a selection and reads `1099,94,70 -> 1039,94,70`
  when the old button is put back, and the layout check's old premise ("a
  selection adds a control to the bar") is inverted into the property worth
  having: a selection changes the plan the bar talks about, not the bar.
- **A button that cannot act is still a button a keyboard can reach.**
  `Keep planning` is only meaningful once the note box holds a sentence, and the
  first fix for that disabled it — which fixed the empty write and broke
  something quieter: a disabled button leaves the tab order, so the `title` that
  says *why* ("Say what should change first.") could only be read by a mouse.
  Measured on the review route, one Tab lap read
  `review-note, approve, frame-open, add-node, more, refresh, legend-grip,
  legend-toggle`: the reason existed and nobody on a keyboard could hear it. The
  button is now `aria-disabled` instead of `disabled`, so it keeps its place in
  the lap (`review-note, keep-planning, approve, …`, in visual order) and
  announces itself as unavailable, and a press is answered instead of ignored:
  with an empty box it puts the caret in the box it is waiting for, and with an
  unsaved pane it prints `Save the step you are editing first.` rather than
  moving the caret somewhere that would not help. Nothing is sent either way —
  the same check asserts no `reject` leaves the page. With the old `disabled`
  attribute the check prints `a disabled button is not in the tab order:
  expected false, got true`.
- **Three controls on one pane were all called "Condition".**
  A predicate connection is edited through four controls — what the connection
  means, who checks it, which check, and the file path or the sentence — and
  three of them were labelled with the same word, so the pane said "Condition"
  three times and never said which control was which. Measured on a predicate
  connection: `["Condition", "Condition", "Judged by the model"]`. The labels
  are now `Kind`, `Checked by`, `Host check`, `File path` and `What must be
  true`, and the check reads the pane twice — once judged, once host — and
  requires every label to be distinct. `editor.condition` had no reader left
  and is gone from both dictionaries: a kept string that nothing renders is the
  same lie as a translated sentence about a field that no longer exists. The
  check is what caught the naming mistake worth keeping: `editor.kindLabel` was
  already a tombstone in `tests/node-pane.mjs`, a retired per-field sentence, and
  reusing the name proved the tombstone works — the new key is `editor.kindField`.
- **A sentence typed into the pane now outlives the pane.**
  The instruction box keeps its text locally until Submit, and the pane unmounts
  on every selection change, so selecting another step and coming back showed
  the document's sentence again — the typed one gone, with nothing said. The
  cause was the effect's unmount cleanup: it told the canvas the box was clean,
  and the canvas had no copy to give back. Roughly nine in ten editors keep an
  unsubmitted edit when you move to another item; this one did not. The canvas
  now holds the text and the pane reads it on mount, measured by typing,
  selecting `choose`, selecting `brief` again and finding the box unchanged. The
  other two ways the text could vanish refuse instead: the pane's `×` and
  `Refresh` both answer `Save the step you are editing first.` and neither
  closes nor reloads, and once `Revert` puts the box back both work again.
  Deleting a step drops the text held for it, so a plan cannot wait forever on a
  sentence nobody can reach. With the old code the check prints `coming back to
  the step threw the typed sentence away`.
- **The bar keeps its view actions together and its decisions apart.**
  `Refresh` was the last child of the bar's right-hand group, so a control that
  only re-reads the plan from the host sat past `Approve` in the cluster that
  decides the plan's fate: at 1280 it was the rightmost thing on the row, at
  x=1243, 71px beyond the primary, and the group read as one sentence —
  "Approve, Refresh" — about what happens to the plan. It now sits with
  `Add step` and the menu button, and the end group holds only what changes the
  stored graph, which in review is `Save` while there is something to save and
  nothing at all when there is not. The check reads both groups by their
  `data-pg` children, presses `Add step`, and requires `Save` to arrive in the
  end group and nowhere else; with the old order it prints
  `the view cluster is add-node,more: expected "add-node,more,refresh", got
  "add-node,more"`. The row's geometry is unaffected: the same check that
  measured `Refresh` at rest still reads the same coordinates before and after a
  selection.
- **The goal row is an edit, not a billboard.** The bar carried `Start` and
  `Expected result` at all times: 39px of every screen restating two sentences
  the plan's own first step already says one band lower, with an `Edit goal`
  button as the only door to changing them. `node scripts/clickthrough.mjs`
  now measures the row at rest as absent (`.pg-frame` 0 on the review route at
  1280, 390 and 360), the canvas starting at y=92 instead of 131 and 708px tall
  instead of 669, and the row as present only after the overflow menu's `Edit
  goal` — where the same check reads the two stored sentences back. A plan with
  no goal still opens the row on arrival, because there is nothing to read
  instead. Two defects surfaced while the guards were being repaired: at 390
  the second field drew 96px of input because `Done` claimed the line first
  (a 240px flex basis, and full rows below 560, put it at 286px with the label
  one pixel off its field), and the sheet check had stopped proving anything —
  the taller canvas left the 472px sheet with nothing to scroll, so it now
  opens the step's details first and measures 167px of scroll with the way out
  still inside the sheet. Proved red by forcing the row back on: `the goal is
  not on the bar until someone asks to change it` failed, 3 failed of 25.
- **A question carries its own answer, and a phone keeps every press on
  screen.** Armed for a discard, `Refresh` becomes `Discard changes and reload`
  and there was exactly one way back: Escape, a key nobody is told about. The
  question now has `Cancel` beside it while it is open, so it costs nothing at
  rest and a person never has to know a shortcut to keep their work. Measuring
  that pair found a second defect: at 390 the armed row reached 563px against a
  390px viewport, so the question and its own answer sat off the edge, and even
  the plain dirty row was 393px — 3px of sideways scroll on a phone, 379px at
  360. The row now breaks only where it must: the armed pair always, and below
  360px when the four actions cannot fit at any smaller type. The plan name is
  what gives ground first (`flex: 1 1 0`, so it shrinks rather than pushes), and
  the revision leaves the row below 560 because the save state beside it is the
  fact a person acts on. The pair travels inside one box, because a row that
  breaks between a question and its own answer is two buttons that look
  unrelated — measured at 390 before the box existed: `Cancel` ended the first
  line and the question it answers began the second. Red twice: `a control sits
  off the side of a 390px phone: expected 0, got 1`, and `the question and its
  own answer were split across two rows at 390`.
- **Approve says what is blocking it instead of going quiet.** With an unsaved
  box in the step pane, `Approve` was `disabled` and its reason lived only in a
  `title`. A disabled button is not in the tab order, so Tab went from the
  review note straight past the primary action, and the one sentence that
  explained the wait was attached to a control no keyboard could reach. It now
  keeps its place (`disabled: busy`), announces itself as unavailable
  (`aria-disabled`), and a press answers with that sentence instead of
  approving a plan the pane was still holding back — measured in the driver:
  the press sends no `approve`, paints `.pg-banner--wait`, and lifts the gate
  the moment the box is committed. That banner is the second half of the fix:
  a plain refusal used to be announced as **"Something went wrong."** — the
  app breaking, not the app declining. Refusals now carry their own kind, warn
  coloured and `role="status"`, and the sentence is the whole message. Red:
  putting `disabled` back fails with `the gate takes the button out of the tab
  order: expected false, got true`.
- **The overflow menu behaves like the menu it claims to be.** It carried
  `role="menu"` with three `role="menuitem"` rows and focus stayed on the wrapper
  `<div>`, so a screen reader announced a menu that no keyboard could enter. It
  now focuses the first enabled item when it opens, `Escape` closes it and hands
  the caret back to the button that opened it, and a press anywhere else closes
  it. That last part was listening for `mousedown`, which never arrives: the
  canvas handles presses with pointer events and calls `preventDefault()` on a
  plain background press, which suppresses the compatibility mouse events that
  would have followed — so the one gesture a person makes to dismiss the menu
  was the one gesture it could not hear. It listens for `pointerdown` now, which
  also covers pen and touch.
- **A control in the menu that the menu's own keys could not reach.** The popup
  painted eight buttons and six of them carried `role="menuitem"`: the two zoom
  steps had no role at all, so the menu reported six items, a reader never heard
  the stepper, and the walk that `ArrowDown` drives —
  `[role="menuitem"]:not([disabled])` — went from **Fit to view** straight to
  **Hide the legend**. Measured walk before: `goal-edit, auto-layout, fit,
  legend-visibility, goal-edit`; the same walk after: `goal-edit, auto-layout,
  fit, zoom-out, zoom-in, legend-visibility, goal-edit`, and the count is eight.
  The check proves the step rather than the attribute: dropping `role` from
  `zoom-in` fails with `a control in the menu carries no item role: zoom-in`,
  and narrowing the walk while leaving every role in place fails with `the arrow
  keys stepped over zoom-out, zoom-in`.

- **The shortcuts are announced, and only the ones that exist.** Ten keys ran
  and `aria-keyshortcuts` appeared nowhere in the chunk, so a screen reader was
  told nothing about any of them — and the README justified hiding undo, redo,
  layout and zoom inside the `⋯` menu with "every one of them already has a
  keyboard shortcut", which was true and undiscoverable. `Add step`, `Delete`,
  `Fit to view`, `Save` and the five menu rows now carry the key that drives
  them, and the legend footer lists the seven a sighted keyboard user has no
  other way to learn. The sentence behind `editor.keyboard` had been stale since
  the first commit — it never mentioned `L` or `Ctrl+Shift+Z` — so it was
  corrected in all four tables rather than wired as it stood. `tests/shortcuts.mjs`
  checks both directions against the handler's own branches: nothing is promised
  that nothing implements, and nothing keyboard-reachable goes unannounced. It
  also refuses `Enter` on a card, which the first draft had put there: a card is
  an option in a listbox and `Enter` opens the **selection**, not the card
  holding the caret, so the attribute claimed seven times over that each card
  owned a key it did not.

- **The fresh-clone note counted tests that no longer existed.** It read "46
  tests passed and the Cordis one skipped" beside a `tests/` directory holding
  53 files, so it described a repository three sessions old. The number was
  re-measured against a real `git clone` of the pushed branch, and it now states
  the count of test files with the one that skips named — both halves read from
  disk by `tests/readme-counts.mjs`, because a count that depends on whether an
  optional package happens to be installed is not a number a README can promise.

- **The README promised CI and there was none.** The demo section said a broken
  canvas "fails CI instead of shipping a picture of nothing" — a sentence about
  a pipeline that did not exist, in a repository with no `.github/` directory.
  The workflow now runs the same commands the README documents, which is the
  whole design: a CI that tests something else is a second source of truth, and
  the counts test exists to keep there being only one.

  Writing it surfaced two things a Linux runner would have hit immediately. The
  committed screenshots are Windows captures, so diffing them on Linux fails on
  text antialiasing alone — that step is gone, replaced by a note saying why,
  because "delete the failing check" and "the check was wrong" look identical in
  a diff. And Chrome needs `--no-sandbox` in a root container, which is a real
  security boundary to trade away, so it is an opt-in `CHROME_FLAGS` rather than
  a new default; `tests/chrome-flags.mjs` reads the argument list to prove the
  default set is unchanged and the escape hatch parses.

- **The numbers a reader trusts without running anything are the numbers a
  script reads back.** Three of them had gone wrong in the same way, so there is
  now one place that holds all three. `tests/readme-counts.mjs` already checked
  the Layout table, the locale rows and the "eighty-five controls" sentences.
  It did not check `npm run demo # 14 screenshots`, so nothing noticed that the
  sentence and the driver's `ROUTES` table were two independent facts that
  happened to agree. It also did not check `docs/verification.md`, which opened
  by describing itself against "the working tree at 12 commits, 26 tracked
  files" — true on the day it was written, and a description of a tree that had
  not existed for a hundred commits. The route count is now read out of `ROUTES`
  and must appear, unchanged, in both the command block and the prose; and the
  report must keep the section that says what it is (a dated record) and what it
  is not (a status board), with no sentence left presenting a commit count as
  today's. Both were proved red by reintroducing exactly the rot they exist to
  catch: a route count edited by one, and a "still 12 commits" sentence put back.

  The lesson generalises past this file. A document that restates a number which
  changes on every commit is wrong for most of its life; the fix is not to
  restate it more carefully, it is to stop restating it and say plainly what the
  document is a record of. Where a number genuinely belongs — a control count, a
  line count, a route count — a script should read it from the source that makes
  it true, which is what this one does.

- **The protocol document describes every refusal the editor can show, and a
  test reads both directions.** Three of the codes the canvas raises on its own
  (`PLAN_GRAPH_TOO_MANY_NODES`, `PLAN_GRAPH_TOO_MANY_EDGES`,
  `PLAN_GRAPH_DECIDE_NEEDS_BRANCHES`) shared the prefix, the sentences and the
  locale keys of the eighteen engine codes and appeared in no document, so a
  reader grepping the protocol for a message they had just seen found nothing.
  §17.2 now lists the three, with the sentence each one shows, and says which
  two of them mirror a §11 problem code and why the third is a client-only rule.
  `tests/refusal-text.mjs` reads the canvas's `setNotice` calls and holds the
  table both ways: no code raised and undocumented, none documented and
  unraised, and no code sitting in both tables. Proved red by deleting the
  `DECIDE_NEEDS_BRANCHES` row, which fails on
  `raised but undocumented: PLAN_GRAPH_DECIDE_NEEDS_BRANCHES, PLAN_GRAPH_INVALID`.

- **A wire's menu is labelled with the question it answers.** A node has a
  kind; a wire does not. The node pane and the wire pane share one `SelectField`,
  so a selected wire was asking **Kind** over a menu whose values read *Always /
  On success / On failure / When a condition holds / Option* - the question did
  not match the answers, and *On failure* read like a condition rather than a
  route. The wire's label is now **How this wire is taken** (zh: 这条连线怎么走),
  a new `editor.edgeRule` string in all four tables; the node pane still says
  **Kind**. `tests/node-pane.mjs` renders a predicate wire and asserts the pane
  carries the new label and not the node word - reverting the label makes it
  report `the select is labelled with the node word on a wire`.
- **A phone used to show one surface at a time (replaced by the sibling strip above).** Below 960px the pane stacked under
  the canvas, and below 560 that split was two crippled halves: measured at 390
  on the step route, the canvas kept 166px and the pane took 252px with a
  scrollbar of its own inside it, so the plan was a peek and the step was a
  peephole. Below 560 the pane is now a sheet over the body, the canvas keeps
  its full 563px behind it, and the whole step fits without a scroll of its own
  at 449. The 561-960 split is unchanged, and 1280 still puts the pane in its
  own column. Proved red by turning the media query into one that never
  matches: the canvas fell straight back to 224px with the sheet under it.
- **A phone cannot press Ctrl+Z, and the sheet had one way out that could scroll away.**
  Two leaks left over from the desktop, both measured at 390 and 360. The `⋯`
  menu's four rows each carried a chord in a 56px column (`Ctrl+Z`,
  `Ctrl+Shift+Z`, `0`, `L`) — 206px of menu explaining keys the device does not
  have, exactly the leak the legend had stopped doing a round earlier. The menu
  now drops the chords below 560 and keeps its four labels; at 1280 all four
  chords are back, and `aria-keyshortcuts` still names each key to a screen
  reader.
  Its fifth row went the same way: two 15% zoom steps and a percentage readout,
  28px of a 159px menu that opens over the plan, offering a finger what the
  finger already does. Below 560 the menu is 131px with four actions; `Fit to
  view` — still in that menu — is the way back out, and at 1280 all six rows
  return. And the sheet's identity row — state, kind, name and the close
  button — scrolled off the top of a 341px sheet holding 408px of step:
  measured, one page of scrolling put the close button at y=254 inside a sheet
  that starts at 299, so the only way out was the hardware back gesture. The
  row is sticky below 560; after the same scroll the button sits at 310-334 in
  a sheet running 299-640. Both checks set their own viewport, because a check
  that inherits one from the check before it is a check that passes or fails on
  its neighbour's cleanup: the first draft of the menu check read 0 chords at
  "1280" because the previous check had failed before restoring the window.
- **Every gesture the README prints has been pressed, including the one a phone uses.**
  Double-clicking a card, `L`, `Ctrl+S` and `Ctrl+Shift+Z` were all documented
  and all unoperated: the suite reached layout through the `⋯` menu and redo
  through the toolbar, so the shorthand a reader is told to use had never run.
  Pressing them found nothing broken, which is the point — a documented key
  nobody exercises can be dead for a year and no test will say so. The same walk
  through the canvas found the gesture that was missing rather than documented and
  dead: there was no pinch at all. Two fingers started the pan session twice, so
  the plan crawled sideways while the distance between the fingers was ignored, and
  the only way to zoom was the `⋯` menu's two step buttons. Two pointers are now a
  scale anchored on the point between them, one pointer is still a pan, and the
  check sends both gestures to the same viewport and reads the transform back:
  0.55 went to 1.65 on a three-times spread, a two-finger drag moved the view by
  exactly the fingers' distance, and one finger still changes the translation
  without touching the scale. Proved red by letting the pointer tracker ignore
  touches, which leaves the pinch at its fitted 0.7228 and fails on
  `a pinch did not zoom: 0.722772 stayed 0.722772`.
- **The window size is part of the design, not an afterthought.** Nothing here was
  responsive once: the side pane was a hard 336px, so at 1280px the fit bottomed out at
  its 55% legibility floor and the tail of a long plan sat behind the pane, and at 390px
  the pane filled the dialog and the canvas measured zero width. There are now media
  queries that give the canvas width back (1380px, 1100px) and then, when there is none
  left to give, stack the pane under it (960px). A seven-step plan fits the
  full-window canvas from about 950px and the embedded overlay from 1024px of window; where
  it does not fit, the editor says so in the corner rather than silently cropping, and the
  click-through pins both answers — the notice at 900 with 53px of overflow, and its
  absence at 1024 — because a stylesheet cannot tell you whether the cards are actually
  inside the viewport.
- **The canvas refuses what the host would refuse.** The editor keeps a copy of the
  host's rules so a mistake is caught while the edge is still in your hand, not
  after a save the host rejects. That copy was missing the wiring rules, so a retry
  loop closed through the first step left the plan with no start and Save went out
  silently — the Start badge stayed painted because the derivation fell back to
  "the first node". Both are fixed: the canvas now reports no start, two starts and
  an unreachable step, and the derivation can answer `null`. `tests/start-node.mjs`
  pins all four shapes (a chain, a loop through the start, a loop back to a middle
  step, two roots), and the click-through draws the loop in a real browser and
  asserts the save never reaches the host.
- **The turn card's feeder is proved on both sides of the seam.** `tests/turn-card.mjs`
  drives the real tools through a fake `ctx` and reads back what `presentationMeta`
  returns for a submit, an edit, an advance, a gate and a refusal; it then loads the
  real `client.surfaces.js` and folds the same records through the Definition, checks
  the location data it publishes, and paints the card from it — headline, node,
  progress, and the Open button. The gap it closes was invisible to every earlier
  check because both halves were tested, and nothing tested the wire between them.
  What it does not prove: that this DSH build dispatches `tool/result` to a
  registered Definition with `meta` intact. That is the schedule plugin's contract
  as read out of the shipped bundle, not something this repository can exercise.

- **The host contract is exercised directly.** The pure model in `lib/graph.js` is
  driven through the validation problems and the transition table without a runtime,
  and the panel's eleven methods are called against a real store in a temp directory,
  including a gate probe proving the release control appears for a `human` cursor
  and not for a `task` cursor.

- **The editor calls a step a step, and a wire a connection.** Sixteen GUI
  strings said "node" where sixteen said "step", and the two sat on one screen:
  the toolbar read `Add node` directly above a pane reading `Edit this step`,
  `Connect to another step`, `Pick a step…`. The wire count said
  `{nodes} nodes, {edges} edges` while the inspector's heading said
  `Connection details`, and `editor.edgeFailed` said `Failed edge` in the same
  panel. Every value a person can read now says step and connection — nineteen
  English and twenty-one Chinese replacements across the four tables, plus the
  `client.surfaces.js` mirror — and `tests/vocabulary.mjs` reads every value in
  all four, strips the `{placeholders}` first, and fails on any value that still
  names a node or an edge. Key names, payload fields and the host's own
  sentences (`Node "x" has no exit for this outcome`, `describeEntry`'s
  `node "survey" (task)`) keep their wording: they name the document, not the
  thing a person edits. Proved red three ways — putting `Add node` back failed
  three checks including *the button and the pane it opens use one word for one
  thing*, changing only the `client.locale.js` copy failed the mirror scan, and
  putting 节点 back in the Chinese table failed two.

- **One label out of 167 named nothing, and one screen folded two ways.** `scripts/clickthrough.mjs`
  and `tests/vocabulary.mjs` were already holding the words the editor uses, so the
  next question was whether any label was a word rather than a name. A scan of every
  value in both tables for `more`, `details`, `options`, `settings`, `advanced`,
  `other`, `misc`, `general`, `extras`, `configure`, `edit` and `actions` returned
  exactly one row: the step pane's disclosure said `More` and opened the step's
  title, acceptance, allowed tools and note. It now says `Step details` / `步骤详情`,
  in all four tables, with the two README sentences that quoted it. While reading
  the pane it also turned out the screen carried two fold idioms: the pane said
  `+` / `-` and the legend said a triangle, so the pane now uses the triangle at the
  same 10px, in both of its disclosures, and the checks hold the mark to the
  legend's. The scan is not satisfied with one pass: it also fails if it read fewer
  than 160 strings, so a table that stops loading cannot make it green by default.
  Both were proved red — restoring `More` fails `no label in either table is a word
  that names nothing :: [["editor.moreFields","More"]]`, restoring `更多` fails the
  same check, and putting `+` / `-` back fails
  `the pane folds with the same mark the legend folds with`.
- **The pane had a keyboard path and told nobody, then lost the one that mattered.**
  A scan of `client.inspector.js` found one `Control+Enter` branch, on the AI phrase
  box, and no `aria-keyshortcuts` anywhere in the chunk: the pane's only keyboard
  shortcut worked, silently. Worse, the box above it — the instruction, the one
  field the pane exists to edit — answered nothing, so the person editing a plan had
  to reach for the mouse while the box beside them took a key. Both boxes answer
  `Control+Enter` (or `Command+Enter`) now, the textarea carries the announcement
  itself rather than trusting the button below it, and both buttons announce it too.
  `tests/shortcuts.mjs` grew a pane section that reads the source in both
  directions, and it slices the textarea's own block rather than the component,
  because the Submit button below the box carries the same value and a
  component-wide search went green while the box said nothing. Proved red twice:
  removing the handler fails `both text areas in the pane answer Control+Enter` and
  the browser check, and removing only the announcement on the box fails
  `the instruction box carries its own key`.
- **Picking a step moves it out from under the pane.** The side pane mounts
  because a card was picked, and it takes its width out of the viewport in that
  same frame — so the plan had been fitted to a wider canvas than the one left
  behind. Measured on the step route: the selected card spanned `1155..1324` in
  a `1263`px viewport, `61`px of it behind the pane, and on the `release-gate`
  fixture `23`px. `scripts/clickthrough.mjs` presses a card at a 1280px window
  and fails with `the step the reader picked ends at 1022, the canvas at 979`
  when the pan is removed. The pan translates and never rescales —  the second
  half of that sentence is the check: the scale on the step route must equal the
  scale the same graph gets on the canvas route, because shrinking the plan
  because a pane opened is the regression this file has fought twice already
  (`0.7228 -> 0.55` on the first click). Cards that stay off screen keep the
  honest `Part of this plan is off screen` hint.

- **The bar says what the run is waiting for, not just that it runs.** A run
  standing on a human gate is `running` in the data and cannot move until a
  person says so, and the bar used to answer "is this moving?" twice on one
  line: the chip read `Running` while the primary two hundred pixels to its
  right read `Continue the run`. Measured at 1280 on `graph=release-gate`, the
  chip now reads `Waiting for you` in the run's own colour, carries the step it
  waits at as its tooltip (`Waiting at the human gate: Acknowledge the console
  gate`), and leaves the button with its own job. A run on a step the model
  owns still reads `Running` — the check fails with `a run the model owns was
  labelled as waiting for a person` if that stops being true — and review keeps
  no chip, because the band above already says it.
- **The badge that answered the phone with a collision.** The waiting chip is a
  pointer affordance twice over: its `title` names the step and no touch screen
  shows a tooltip, and its words repeat the primary beside it (`Waiting for you`
  over `Continue the run`). It also did not fit. Measured on the day it shipped:
  at 360 the chip painted 18..111 with the action group starting at 72, at 390
  the same 18..111 against 86, so the badge sat on top of `Add step`; at 449 the
  lead had 72px for a 93px chip, so the collision begins below 415 — a width no
  breakpoint can read from a chip it is not drawing. Below 560 the chip leaves
  the screen with the key line and the menu's chords, and the check fails with
  `the waiting chip is still painted at 390 (93px wide), over a group starting
  at 86` if it comes back.
- **A key written twice is a key whose sentence is silently the second one.**
  Twice a hand edit has added a second line for a key that already existed, and
  `JSON.parse`, being a dictionary, keeps the last one and says nothing. The
  first time it cost a string nobody rendered; the second time it cost a live
  one: a badge named `editor.waiting` collided with the banner that reports a
  stalled host, and the banner lost its `{seconds}` — caught by the driver's
  `a host that never answers says so instead of going quiet`, not by any test.
  `tests/locale-parity.mjs` now counts every key in all four tables and fails
  with `locale/en.json writes the same key twice: editor.waitingOnYou x2`.

- **One menu, three kinds of change.** The `⋯` menu listed Undo, Redo, Fit to
  view, Edit goal, Auto-layout, the zoom stepper and the legend toggle in one
  column with a single separator after the history pair, so a row that rewrites
  a plan's history sat directly above a row that only changes what you are
  looking at. It reads in three groups now — `Undo, Redo` | `Edit goal` (and
  `Delete step` when a step is picked) | `Auto-layout, Fit to view, zoom,
  legend` — and the stepper's buttons went from 22px to 24px, the floor the
  rest of this file meets. The phone rule is kept on purpose: below 560 the
  stepper is hidden because a phone pinches the canvas, and the check asserts
  that too. `the menu reads in groups, and its stepper clears 24px` pins the
  order as a list of tokens, proved both ways: putting `Fit to view` back above
  `Edit goal` fails with `got
  "undo,redo,sep,fit,goal-edit,auto-layout,zoom,legend-visibility"`.

  All of that is executable rather than asserted:

```powershell
npm test                # 64 tests; exit non-zero on the first one that fails
npm run demo            # 14 screenshots, each decoded and checked for content
npm run clickthrough    # 155 controls, each pressed and checked against the host
```

`tests/` holds the regression suite, one file per concern — `graph.mjs` for the
validation problems and the transition table, `layout.mjs` for the derived
coordinates, `self-guard.mjs` for the refusals that stop a run widening its own
allowlist, `client.mjs` and `surfaces.cjs` for the browser halves against a React
shim, `human-gate.mjs` for the release control, and so on.

Two of them run against a real plan rather than a synthetic one: `live-run.mjs`
walks a five-node graph through approval, three advances, a `human` gate the
model cannot pass, a user release, and completion, asserting the cursor at every
step; `live-guard.mjs` puts the real `applyOps` against that same graph with a
run standing on it and checks that widening its own allowlist, dropping it, or
changing the node's `kind` are all refused while retitling, re-noting and editing
a node the run is *not* on all succeed. The graph they use is committed as
`tests/fixtures/live-plan.json`, which is the actual file this project submitted
while the plugin was being built. Each is a plain Node
script that prints its own lines, so you can run one directly when it fails and
read the assertions instead of a summary. `tests/run-all.mjs` trusts only the exit
code, because a grep for `FAIL` once matched expected error strings inside tests
that were passing and sent a whole sweep chasing nothing.

- **The empty canvas offers the one step it asks for.** A plan reaches zero
  steps by deleting its last one, and the note that appeared then was a
  sentence pointing at a button at the far end of the toolbar:
  `This plan has no steps yet. Use Add step to start one.` The note holds the
  button itself now -- `.pg-empty` keeps `pointer-events: none` so a drag that
  starts on the board is not eaten, and the new `.pg-empty-inner` turns events
  back on for the sentence and the `Add step` button. Measured at 1280x800 the
  button sits at the centre of the canvas (x=605, w=70), and at 390x844 at
  x=160. The driver check deletes the only step on the `blank` plan and then
  presses the button in the middle of the board, not the one in the bar.
  The button is also the eighth stop of the tab ring -- after the framing
  fields and the bar -- so the check proof-reads that lap too, and then presses
  Save: the validator refuses the step the button made with `needs an
  instruction`, which is how the check knows it made a step rather than a
  node-shaped div.
- **The review box asks its question in a label, not only in a placeholder.** A
  placeholder is the weakest kind of label: it disappears the moment the first
  character arrives, so the question `What should change?` was readable exactly
  until someone started answering it. The band carries a visible
  `.pg-review-ask` beside the box now, and the driver asserts three things a
  screenshot cannot: that it takes space, that it comes before the box in the
  document, and that its text equals the box's `aria-label` -- one question,
  two audiences, not two questions. On a phone the question and the box share a
  row, which is what keeps the change free: measured at 449x700 the band is
  123px this way and 149px with the label on a line of its own. The first
  attempt cost the phone 20px and the `stacked step pane` check caught it --
  `the step still needs 20px of scrolling: 408px in 388px` -- because the band
  grows and the pane gives way. Proved red by printing a different sentence in
  the label: `the visible label and the accessible name say different things:
  expected "What should change?", got "Change what?"`.
- **The documents now cite symbols, and a check fails when one cites a line.**
  Seven citations carrying a line number were in `docs/architecture.md`, `docs/design.md`,
  `docs/protocol.md` and `README.md`, and every one of them pointed at the wrong
  place (a comment in `client.canvas.js` shows the old comment had itself
  drifted). The numbers cannot be checked cheaply and go stale silently, so they
  are gone: each citation names the function it meant, and
  `tests/docs-markdown.mjs` fails on any citation that carries a line number. The
  same sweep found five citations of extracted DSH sources that had since been deleted,
  and those now name the mechanism instead.
- **A review found six things, and the README was one of them.** One paragraph
  began at column 0 inside a list item while its continuation lines were
  indented, so a finding rendered under the bullet above it; both were
  re-indented and the test now requires every paragraph to keep one margin. The
  store section gained the part of its contract it was missing — `write(graph,
  { expect })`, the promise-chain mutex that makes the compare and the rename
  atomic, and `stored: false` with the winning revision — and the module map
  finally lists `lib/expand.js`. The self-test table claimed two codes where the
  demo only requires one: measured, `noscale` turns `fit.scale` red and takes
  `fit.anchor` with it as collateral, which the run marks with `*`; the table now
  says so explicitly, and a check reads every `mustFail` array out of
  `scripts/demo.mjs` and requires the README to name each one. Six of the
  findings came from the same review; the guard for them is eighteen checks in
  `tests/docs-markdown.mjs`, each red-proved.

- **The link port answers a press beside the dot, not only on it.** The port a
  wire drag starts on is a 12px dot, and the band a pointer could actually grab
  measured 17px of screen -- one pixel short of the 24px WCAG 2.5.8 asks for. A
  transparent `::before` disc now sits under the dot, sized
  `calc(24px / var(--pg-scale))`; measured with `elementFromPoint` at the port's
  centre, the band is 25px at the default zoom and 24px three steps out. The
  first draft wrote a fixed `24px` and measured 17px on screen (12 x 0.75),
  which is how the driver's floor caught it; the floor in
  `scripts/clickthrough.mjs` moved from 13px to 24px so the number is pinned
  rather than recorded. The two comments above the rules now say different
  things on purpose: the ring is what makes the port look pressable, the disc is
  what a pointer can find.

- **A thumb fits every control on a phone.** The canvas is the phone surface, and
  every button on it rendered 28px tall and its three crosses 24x24: 7mm and 6mm
  of glass for a thumb that needs 9. A media query at 420 now raises the chrome's
  buttons to 36, the legend's caret and the dialog's cross to 32, and the legend
  grip plus the goal fields to 32. The `⋯` button took its width from padding and
  measured 26px, and `Part of this plan is off screen` was 24px tall, so the same
  query gives every bar button a 36px floor in both directions and the hint 32.
  Measured at 390x844 the bar is one 53px row,
  the `⋯` menu still opens and the goal row costs 143px where it cost 107; 449
  and wider are untouched. 420 rather than 560 because a 36px button at 449x700
  costs the pane 22px of body and the canvas its floor -- the pane check failed
  by exactly that, so the rule is a phone, not every narrow window. The pane's
  own cross stays 24: at 449x700 the pane already sits at its max-height, so the
  8px the head gains comes straight out of the canvas. Tried, measured, reverted.
  Pinned by a layout check that reads the bar, the caret, the grip, the goal
  field and the dialog cross at 390, and asserts the 28px row and the 24px caret
  are still there at 1280. The other half of the claim is that nothing walks off
  the screen: a second check visits four routes at 390, finds all 39 controls
  inside the viewport and none under 24px, and proved red on an input forced to
  `min-width:520px` (`at 390 a control leaves the screen: ... 12..552`). The
  graph itself may still run off -- it says so with its own hint, and that hint
  is what the first check asserts.

A structural verification pass records the parse, manifest and install checks in
`docs/verification.md`, one row per claim with its verdict, including the ones that
came out false on the way. That file is the record of what was executed; the
statements above are the summary of it.

The demo is not a claim that the canvas is pretty. It is a claim that the canvas
**paints**, and the way to keep that true is that `--self-test` re-introduces the
seven defects this work was about — a cropped title, a cropped port, a measured
state colour, a scale that never fits, two cards overlapped, a graph pinned in the
corner, and five kinds flattened to one silhouette — and fails the run if the
in-page check misses any of them.

The click-through is not a claim that the product is finished. It is a claim that
each control **reaches what it says it reaches**, and the way to keep that true is
that it was written against a product that had never been operated: it found a
framing pane made unreachable by a branch one line above it, an Escape key the
typing guard swallowed, an overlay that printed `0 problems` for every refusal, and
a plan framing form painted twice over the same two values. None of those four were
visible in a screenshot until a person-shaped sequence of clicks produced them, and
the responsive work added two more the same way: an overflow hint that called the
very fit it existed to improve on, and a legend that covered that hint on a phone.
