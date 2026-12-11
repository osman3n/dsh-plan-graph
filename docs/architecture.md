# Architecture

Graphy Planner is one package with two halves that run in different processes. The
Node half is where authority lives. The browser half is a viewer and an editor
with no authority at all. Everything that makes the plugin real happens on the
Node side; everything that makes it usable happens on the browser side; and the
whole design is about keeping those two statements from blurring.

## The two halves

| | Node half | Browser half |
| --- | --- | --- |
| Entry | `index.js` (`apply(ctx, config)`) | `client.js` (`window.__ModuleLoader__.load(...)`) |
| Files | `index.js`, `lib/graph.js`, `lib/store.js`, `lib/tools.js`, `lib/guard.js`, `lib/panel.js`, `lib/projection.js`, `lib/expand.js` | `client.js`, `client.canvas.js`, `client.inspector.js`, `client.surfaces.js`, `client.locale.js` |
| Owns | the graph file, the validator, the transition table, the four tools, the tool guard, the prompt section, the `/graphy` command | the SVG canvas, the inspector, the per-turn card, the dictionaries, the mode switch |
| Can refuse | a tool call, an invalid graph, an illegal move, a human gate | nothing — it can only render what the host reports |
| Durability | `.dsh/plan-graph/*.json` and the session log | none; every piece of state is a render of a host answer |

The split is not a layering preference. It follows from one constraint: the only
component that can stop a tool call from executing is the host, synchronously,
before the call runs. A browser surface that draws a lock on a node is notation; a
Node guard that returns a denial is enforcement. Everything the browser appears to
decide — approve, reject, save, release a gate — is a request to the host, and the
host is free to refuse it.

The half boundary is also where the packaging boundary sits. `index.js` and
`client.js` are separate entry points declared in `package.json`
(`exports["."]` and `exports["./client"]`), and neither can import the other.

## Node side: the pieces

```
apply(ctx, config)
  ├─ Config      a hand-rolled Standard Schema (7 keys, unknown keys rejected)
  ├─ GraphStore  lib/store.js   — one store per workspace, filesystem only
  ├─ GuardCache  lib/guard.js   — per-session copy of {cursor, allowedTools, mode}
  ├─ bridge      closure in index.js — the only object the panel and tools call
  ├─ four tools  lib/tools.js   — submit / read / edit / advance
  ├─ one guard   lib/guard.js   — ctx.tools.guard(createGuard(cache))
  ├─ one section plangraph:policy, order 42
  ├─ one command /graphy
  ├─ two prompts lib/expand.js — the expander and the framing draft
  ├─ one service ctx.provide('plangraph', PlanGraphPanelService)
  └─ one projection plangraph {active, graphId, touch}
```

`lib/graph.js` is deliberately inert: it exports the enums, the id patterns, the
limit table, `validateGraph`, `applyOps` and `advanceRun`, and it imports nothing
but its own constants. Every rule about what a graph may contain and how a run may
move is in that one file, so the submit path, the edit path and the advance path
cannot drift apart. The store, the tools and the panel are all callers of it.

### Three layers of state and which one wins

| Layer | Where | Holds | Authoritative? |
| --- | --- | --- | --- |
| Graph file | `.dsh/plan-graph/<id>.json` | everything: nodes, edges, `run`, `run.path` | **yes** |
| Guard cache | memory, per session | `{graphId, revision, status, cursor, nodeKind, allowedTools, enforcement, pendingViolations}` | no — a copy, always rebuildable |
| Session projection | the session log | `{active, graphId, touch}` | no — attachment only |

Two consequences follow, and both are load-bearing:

**The guard never awaits.** `ctx.tools.guard` is a synchronous hook: it gets one
`execution` object and returns a denial or nothing. It cannot read a file, and it
cannot ask the user. So it reads the in-memory cache, which is written by every
place that changes the answer — the command handler, an accepted write, a fold
from the projection after a reload. The cache is never consulted for anything but
the current cursor's allowlist, and **a missing entry means "no guard", never "deny
everything"**. That rule is what makes a plugin reload, a fresh session, or a
corrupt cache a non-event instead of a lockout.

**The projection does not carry the cursor.** A session projection is a fold over
the session log, and the log does not contain tool *results* — only calls. So the
projection can see that `plan_graph_submit` was called and with which arguments,
but it cannot see what the run did afterwards. Carrying `cursor` in the projection
would therefore mean carrying a value that is stale the moment a node moves. It
carries `{active, graphId, touch}` instead, where `touch` is a counter the browser
watches to know when to refetch from the host.

### Why there is no new session event type

The obvious design would append a `plan-graph/step` event per advance, giving a
free audit trail. It does not work: `Session.append()` cannot set
`ignorable: true`, and a session containing an event type the log does not know is
refused on reopen. `appendPluginRecord()` exists but is reserved for DeepSeek
Harness's own experimental packages. So the run path lives in the graph file, and
the session log keeps only what it can already hold: the tool calls and their
arguments. That is why the turn card is built from `presentationMeta`: a tool answer
carries a small, host-authored record of what it changed (the step it moved to, the
verdict it got), the projection hands that record to the next turn, and
`noteTurn` in `client.js` turns it into the card. The card never re-derives a
verdict from the log, which is the point — two readers of the same log would
eventually disagree.

`lib/panel.js` exports the engine's rules (`projectionDefinition`, `applyEvent`,
`allowedToolsOf`, `advanceRun`, `applyOps`) so every host-side caller shares one
implementation. The browser chunk does not import them: it carries its own copies
of the two helpers it needs to render a refusal, and `tests/refusal-text.mjs`
pins the copies to each other and to the sentences the locale table holds.

### The file store

`lib/store.js` is filesystem-only, with no context and no clock of its own. Its
whole contract is:

```
<storageDir>/index.json                cache of {version, dir, graphs[]}
<storageDir>/<id>.json                 the graph as it stands (2-space JSON)
<storageDir>/revisions/<id>/r<N>.json  the graph as it was at revision N
<storageDir>/revisions/<id>/.keep      keeps the snapshot directory after r1
```

Writes are temp-file + `fsync` where the platform allows it + `rename` over the
target, with one retry after 50 ms. A failed rename leaves the previous file
untouched, which is why `PLAN_GRAPH_STORE_WRITE` can honestly say nothing changed.

`write(graph, { expect })` is the only way a graph is written, and `expect` is what
makes two editors on one file safe: the store compares it with the revision on
disk under a promise-chain mutex (`#writeLock`), so the comparison and the rename
cannot interleave with another write; a mismatch answers `{ stored: false,
actual }` with the revision that won, which the tool returns as
`PLAN_GRAPH_STALE_REVISION`; `expect: 0` means "no file yet". Without that pair the
read-then-write in a tool call is a lost-update bug waiting for two sessions to
save at once.
`index.json` is a rebuildable cache: if it is missing or unreadable, it is rebuilt
from the files on disk, and a failure to write it never fails a caller. The newest
20 revisions per graph are kept.

The id pattern (`^[a-z][a-z0-9-]{0,47}$`) is validated before any path is built, so
a graph id cannot escape the storage directory. `revision` is an authoring
counter — it increments on every accepted submit and edit. `run.seq` is an
execution counter — it only increases, and it is what `maxRunSeq` bounds.

### The tools

`lib/tools.js` builds four plain `ToolDefinition` objects. They are registered with
`ctx.tools.register`, which means the model sees ordinary tools with JSON schemas
and text results, and no transport error is involved in a refusal: a refusal is
`{ok: false, code, message, details}` returned from a successful call, rendered to
the model as text. The point is that the model can act on a refusal — reread, fix,
retry — instead of seeing an opaque failure.

The one place the host reaches outside its own process during a tool call is the
host-tier condition resolver (`prepareConditionResolver`, `hostConditionsOf`):
before an advance is evaluated, every `path_exists` / `path_missing` condition
leaving the current node is resolved with `fs.stat` against the workspace root and
handed to `advanceRun` as a map. `advanceRun` itself stays pure — it is given the
answers, it does not fetch them.

### The guard

`lib/guard.js` denies when all four hold: there is a cache entry for the session;
the entry's `allowedTools` is an array; the tool being called is not in it; and the
tool is not one of the never-denied five (`plan_graph_submit`, `plan_graph_read`,
`plan_graph_edit`, `plan_graph_advance`, `ask_user_question`). `ask_user_question`
is in that list because a guard that blocks asking is a guard that traps the model
with no way to say so.

In `advisory` mode the guard denies nothing. It pushes the violation onto the
entry's `pendingViolations` (capped at 20 per step), the next advance drains them
into the step it writes, and the result reports `advisory: true` with the count. A
guard that throws returns `undefined` — allow — because a crash in a cache read
must not become an unexplained tool failure.

## The seam: one browser-to-host crossing

```
browser                                          node
──────────────────────────────────────────────   ─────────────────────────────────
client.js  ctx.remote.$mount(CONTRIBUTION)  ──▶   PlanGraphPanelService (11 methods)
  descriptors: PACKAGE#plangraph/<method>          lib/panel.js
  service/namespace: 'plangraph'                   ctx.provide('plangraph', …)
                                                   typert.register(PANEL_MANIFEST)
```

Both sides declare the same eleven methods —
`list`, `load`, `save`, `submit`, `approve`, `reject`, `state`, `expand`,
`frame`, `discard`, `glance` — and the endpoint
id `` `${PACKAGE}#plangraph/${method}` `` is what routes a call to the host face.
The browser never reads a graph file, never writes one, and has no copy of the
validator.

`ctx.provide` happens **on the plugin context**, not inside `ctx.inject`'s child
context: a service donated inside a child context stays scoped to the plugin and is
invisible to the Typert gateway. `typert.register(PANEL_MANIFEST)` is skipped when
`typert.getPackage(PACKAGE, 'host')` already returns something, because
registration is application-global and a reload must be a no-op rather than a
duplicate error.

Each method returns an envelope: `{ok: true, ...payload}` or
`{ok: false, code, message, details}`. The codes and their English texts are
copied verbatim from `docs/protocol.md` §17.1 — eighteen of them, from
`PLAN_GRAPH_INVALID` to `PLAN_GRAPH_RUN_ACTIVE` — so a user reading a message in
the UI and a developer reading the protocol see the same sentence.

Two methods are worth calling out because their behaviour is not obvious from
their names:

- **`approve`** does two different things depending on the run's status. In
  `review` it starts the run (sets `status: "running"`, `cursor` to the start node,
  `startedAt`) and injects one line into the agent with the graph id, revision and
  start instruction. On a `running` run whose cursor is a `human` node it releases
  the gate with `by: "user"` and an optional note, and injects that note. The
  browser's Approve button saves first, then approves, so what is approved is
  always what is on screen.
- **`state`** is the cheap read surfaces poll. It returns the run summary —
  `{attached, graphId, title, status, cursor, cursorKind, seq, revision, mode,
  nodeCount}` —
  and never `nodes` or `edges`. It reports the **effective** mode, after the host's
  `advisory` override, which is why a file saying `enforce` reports `advisory` on an
  advisory host. When the file is gone it still returns `ok: true` with
  `missing: true`, so a surface can say "graph not found" instead of rendering
  nothing.

Reaching the model is the other direction, and it goes through `agent.inject()`:
approval, gate release and rejection each queue one notice. The notice is built
inline (`{role: 'user', id: randomUUID(), content: [{type: 'text', text}], source:
{kind: 'plan-graph', form: 'notice', summary: text}}`) because
`@deepseek-ai/dsh-llm`, which owns that helper, cannot be imported from a profile
bundle.

## Browser side

```
client.js (one __ModuleLoader__.load)
  ├─ locale.register(NS, DICTS)                 exactly once, from here
  ├─ ctx.remote.$mount(CONTRIBUTION)            the eleven descriptors
  ├─ shell.overlay / plan-graph.canvas / 120    the editor, via slots.inject
  ├─ conversation.input.right / plan-graph.launch / 40   the on/off button
  ├─ conversation.view / plan-graph / 35        the same editor, inline
  ├─ require.async('./client.locale.js')        the dictionaries as a chunk
  ├─ require.async('./client.canvas.js')        the SVG canvas
  ├─ require.async('./client.inspector.js')     the inspector
  └─ require.async('./client.surfaces.js')      turn card, then
                                                mod.registerSurfaces(ctx, api)
```

`client.js` is the only loader entry in the package. The other four browser files
are package-local chunks beside it: each registers itself with
`chunk: 'client.<name>.js'`, and the single `require.async` call site fetches them
on demand. The Harness loader resolves a chunk only for a relative `./` specifier
whose file name matches `client.*.js`, and the host serves `/plugins/<id>/<file>`
only for a file sitting in the same directory as the built `client.js` — which is
why they are at the package root and why `package.json`'s `files` list says
`client.*.js` rather than `client/*.js`.

**Chunk delivery is contract-verified, not runtime-proven in this repository.** The
loader source and the host route both support it, and other installed packages ship
such chunks, but no GUI has opened this plugin's editor and been observed to
receive one. The architecture does not depend on chunking for correctness: the
single loader entry is what matters, and the chunks are lazily fetched, so a
delivery failure is a visible UI failure rather than a broken install.

### Slots

| Slot | id | order | What it renders |
| --- | --- | --- | --- |
| `conversation.input.right` | `plan-graph.launch` | 40 | An on/off switch beside the model selector, and only a switch: it arms or disarms the mode and never opens the editor. It never returns null. While the mode is on the whole control — border, text and dot — turns `--dsw-alias-state-success-primary`, and `aria-pressed` carries the same state for assistive tech. |
| `shell.overlay` | `plan-graph.canvas` | 120 | The editor: SVG canvas, inspector, toolbar, run colours. Returns nothing while closed, so the layer stays click-through. Portalled to `document.body`. |
| `conversation.chat.turnTail` | `plan-graph.turn` | 30 | One card when a turn's calls submitted, edited or advanced a graph. |
| `conversation.view` | `plan-graph` | 35 | The same editor inline, as a tab between **fleet** (30) and **stats** (40). No scrim, no portal, no dialog role, no close button — the tab is the way out. |

All four are registered through the deferred form
`slots.inject(slot, () => slots.register(options, Component))`. The deferred form
waits for the slot to be declared, so this plugin does not need load order, does
not need the slot's owning package in `dsh.client.inject`, and cannot break when
that owner changes. The overlay was chosen over a dedicated route because a plugin
has no router (ADR-004). `conversation.input.plan` is deliberately untouched: that
seat belongs to the shipped plan-mode UI, and a second chip there would fight it.
`conversation.input.right` was chosen over `conversation.input.model` because the
latter is a `single` slot that would REPLACE the shipped model selector, and over
`conversation.input.activity` for the same reason.

### The switch is a switch

The launcher does one thing: it runs `/graphy` or `/graphy off` on the session and
shows which state that session is in. It does not open the editor.

It was built the other way first — clicking it toggled an overlay — and that was
wrong for two reasons the user named. A control that both reports state and
performs a different action cannot be read: pressing it to find out what it means
changes something. And the editor already has a place of its own, the Plan tab, so
a button that also opens a dialog is a second door onto the same room.

The click path is `ctx.get('remote.commands') → commands.execute(sessionId, line, [])`,
the same call the shipped plan UI makes for `/plan off`. Three details matter:

- The line is `'/' + COMMAND_NAME` when arming and `'/' + COMMAND_NAME + ' off'` when
  disarming. It is the command, not a plugin-internal state write, so the session
  log records it and the projection folds it like any other invocation — the switch
  and `/graphy` typed by hand produce byte-identical events.
- A `flipping` flag guards re-entry and is exposed as `busy()`, because a command
  round trip takes long enough for a second click to arrive and two overlapping
  flips would leave the button reporting a state the log disagrees with.
- The namespace is reached by its DOTTED service key, not as a property. The
  gateway mounts each namespace by running `ownerCtx.plugin({ name:
  'remote.commands', apply })`, so `remote.commands` is a service key in its own
  right and is never a property of the `remote` service object. Reading
  `remote.commands` as a property throws `cannot get property "remote.commands"
  without inject`; that throw escaped the click handler and React swallowed it,
  so the button stayed alive and did nothing. Session logs measured it: across
  258 recorded `command/run` events the shipped `plan` chip had fired 4 times and
  `graphy` never once. `ctx.get('remote.commands')` needs no `inject` entry, and
  the namespace is deliberately **not** declared — cordis withholds `apply` until
  every declared service commits, so declaring it would cost the whole browser
  half (overlay, Plan tab, canvas) whenever the commands namespace was missing.
  Measured, not assumed: with the declaration in place and no commands namespace,
  the launcher never registered at all. The click handler is also wrapped so a
  throw becomes a log line rather than a dead button.

### Arming without a graph now says something

`attachedIdOf` returns a graph id only when the projection is active AND a graph is
attached. That is the right answer to "which graph governs this session" and the
wrong answer to "is the mode on", and flattening the two meant that arming the
switch on a fresh session produced **silence**: the prompt section rendered `''`
because there was nothing attached, so the model was told nothing at all and the
switch appeared inert.

`modeStateOf(sessionId)` now separates the two facts. When the mode is active and
nothing is attached, the section renders `renderEmptyPolicy()`, which asks for one
thing: turn the work into a plan graph and call `plan_graph_submit`, one node per
step a person would recognise as a step, with a start, an expected result, a branch
only where the path really branches, and a `check` node whose acceptance is
verifiable.

It also states that submitting only proposes — nothing runs until the user approves
the graph — so the turn ends in a preview rather than in the work. Two constraints
on that text are deliberate: it names the tool and asks for one call instead of
describing the schema (the schema is already on the tool, and a second copy in the
prompt is a copy that can drift), and it says submission is not permission (the
failure it prevents is an agent that submits a graph and then starts executing it
before anyone has approved).

### A plan belongs to the conversation, not to the directory

`attachedIdOf(sessionId)` is founded on the session projection, and the projection
replays *that session's own* events: every `plan_graph_submit` and every
`/graphy open` is folded from the session log, so after a reload — or after
disarming and re-arming later — a chat reattaches exactly the plan it was working
on. A chat that never had one gets `null` and says so.

This release shipped, for a few hours, a shortcut that broke exactly that: when a
chat armed with nothing attached, it adopted the newest plan in the workspace
(`store.list()` is newest-first by `updatedAt`). It looked helpful and it was
wrong. The files are shared, so "newest in the directory" is very often another
conversation's plan, and the switch would then report somebody else's work —
worse, an edit or an approval would land on it. The shortcut is gone; the
empty-state message names `/graphy open <id>` and `/graphy list` instead, so a
person who really does mean the other plan can still attach it deliberately.

The same reasoning narrowed the panel's session fallback. `bridge.agentFor()` used
to end with `lastSessionId ?? [...knownSessions.keys()].at(-1)` — "whichever chat
this process served most recently". That is a disposition across conversations: a
panel opened in a fresh chat could save or approve against a different chat's
graph. `lastSessionId` was removed outright rather than left unset, because a
written-but-unread variable is an invitation to wire it back in.

Files stay shared and `store.list()` still lists everything in the workspace; only
the *attachment* is scoped. `tests/scopes.mjs` drives two sessions through the
real command handler and the real fold in one workspace and asserts they never
name each other's plans — including the negative control that reintroducing the
adoption makes five of its checks fail, so the probe is not passing vacuously.

### Why the overlay is a portal

The composer is a containing block for fixed positioning, so a `position: fixed`
overlay rendered inside it is trapped in the composer's stacking context — no
`z-index` escapes that. Every `conversation.input.*` slot's own catalogue text says
so: *"fixed overlays must portal to the document body because the docked composer
contains them."* The editor therefore renders through
`require('react-dom').createPortal(scrim, document.body)`, exactly as
`@deepseek-ai/dsh-client-ui-sidebar-documentpreview` does for its font panel.

`react-dom` is a platform seed the shipped bundle resolves, but the import is
**guarded**: if a host seeds only `react`, `createPortal` is `null` and the overlay
renders in place rather than throwing. The visible consequence of the failure mode
is an overlay that is clipped by the composer again — bad, but it still paints.

The portal also changed the shape of the panel: it is a scrim plus a centred
dialog, not a full-bleed takeover with an opaque background. A full-bleed
`inset: 0` panel inside a floating layer reads as "the app broke", which is what
users reported. The scrim colour is an explicit `rgba(15,17,21,0.34)` because
`--dsw-alias-bg-overlay` is a pale surface tint, not a darkening layer.

### One editor, two homes

The editor is registered twice: once in `shell.overlay` as a portalled dialog, and
once in `conversation.view` as an inline tab. Both render the same `Editor`
component, which is why there is no second canvas, no second set of effects and no
way for the two to drift apart.

`Frame` takes `inline` and chooses its chrome from it:

- **dialog** (default): scrim, portal target, `role="dialog"`, `aria-modal`, a `×`
  close button, Escape closes.
- **inline**: a `div.pgx-embed` with `role="region"`, inside the tab body. No
  scrim, no portal, no dialog role, and deliberately **no close button** — the tab
  strip is already the way out, and a second affordance that closes something you
  would then have to find again is worse than none. The root carries
  `min-height: 320px` because a parent that does not stretch its body would
  otherwise collapse the editor to nothing.

Five behaviours fork on `inline`, and each fork exists because the obvious shared
version is wrong:

| Behaviour | Dialog | Inline | Why the fork |
| --- | --- | --- | --- |
| `open` | from the store | always true | A tab body is only mounted while its tab is showing — the tab IS the open state. |
| close | `store.close()` | call `props.onLeave()` → `openView('chat','')` | Closing a tab means going back to the chat, not hiding the overlay state nothing is reading. |
| create | `store.open(newId)` | bump a nonce and reload | Opening the store from inside a tab would open a dialog behind the tab the user is looking at. |
| which graph | `store.graphId` | the session's own attachment | The dialog is a window onto a graph somebody *pointed at*; the tab is a view of *this chat*. A shared id showed whichever plan was opened last, usually in another conversation. |
| freshness | read once on open | re-read on a panel push | The tab outlives many turns. `Editor` subscribes through `api.subscribe` and bumps `nonce`, which is already a dependency of the read effect, so a submit or an advance repaints without polling. |


The inline tab is registered at order 35, between `fleet` (30) and `stats` (40),
because that is the row the user asked for: *"the tab near context, fleet,
statistics"*. It takes the shipped `conversation.view` seat rather than a right
sidebar pane: `sidebar.right.pane.tab` is a **keyed** slot requiring
`ctx.sidebarRightTabs.register(...)` plus two keyed seats, `sidebarRightTabs` is
not in the client service catalogue at all, and it would have put the planner
among file and terminal panes instead of beside the three tabs named.

The fourth fork is the one that took a bug report to see. `loadView` is called with an
empty id by the tab and with the store's id by the dialog. An empty id makes the host
answer `state`, and the host resolves `attached(agent)` for *that* session — so the tab
shows what this conversation is attached to, and nothing else. Files stay shared (a plan
somebody else wrote is `a-3.json` on the same disk, and `/graphy open` still reaches it);
what is per-chat is the attachment.

**The closest thing to a pop-up the platform allows.** Since a tab cannot be selected from
inside the plugin, the launcher watches the projection's `graphId` instead: when it changes
to a graph the component has not seen, the editor opens on it. Two guards keep that from
becoming a nuisance — the first graph observed after mount is only recorded (a page load must
not throw a dialog at a reader who was not asking for one), and a push that leaves the id
unchanged is not a change. So a turn that submits a plan reveals it, and nothing else does.

**What the browser cannot do, by construction:** nothing that runs in the browser half can
switch the conversation to another View tab. The View selection lives in a closure over
`createConversationStore`, the store is never `provide`d, and the client service catalogue
(`layout`, `locale`, `sessions`, `slots`, `theme`, `timer`, `uiWorkspace`, `workspaces`)
has no entry that reaches it. A plugin can therefore *be* a tab and can react to the plan
changing, but it cannot pull the user over to itself. Submission opens the dialog — the
plugin's own surface, which it does own — and the tab is where the run is read.

### The locale pattern

`locale/en.json` and `locale/zh.json` exist for the plugin manager — its detail
page reads `meta.title` and `meta.description` from them. The browser bundle cannot
read a JSON file, so the runtime dictionaries live in `client.locale.js` and are
registered once by `client.js`. The two are kept identical key for key, and the
build's own parity check compares values byte for byte; a string that drifts between
the JSON and the dictionary is a hard failure, because the alternative is a screen
that disagrees with the file it claims to describe.

Every visible string is a key, with one deliberate exception: `/graphy`'s
description is a hard-coded English literal in `index.js`, because the commands
service takes a plain string and offers no locale indirection. Its five
`command.*` strings were written for a mechanism that was never built and are now
deleted; `tests/locale-usage.mjs` keeps the rest honest by failing on any string
no call site, concatenated family or plugin-manager read can reach.

Colours are `var(--dsw-alias-*)` theme properties — 17 distinct ones across
the client, and zero hex colours anywhere. There are four custom properties
that are not theme tokens (`--pg-text-dim`, `--pg-text-dimmer`, `--pg-ring`,
`--pg-kind-mark`), and an earlier version of this paragraph claimed there were
none. That was wrong, and the wrongness was interesting: every one of the four
is only a local *name* whose value is computed from alias tokens — two are
`color-mix`s that pull a label colour 60% of the way toward primary so dimmed
text still tracks the theme, and `--pg-kind-mark` reads `--pg-text-dimmer`
rather than an alias directly. It is one hop of indirection, not a palette.
`tests/colours.mjs` pins it that way: the walk is transitive and fails on a
value that never reaches an alias. Six of the seventeen fall outside the
fourteen-token alias core the Theme provider guarantees
(`--dsw-alias-label-tertiary`, `-label-caption`, `-border-l3`,
`-interactive-bg-hover`, `-interactive-bg-active`, `-button-info-fill`); those
are app-level tokens, which is legitimate for a plugin that has to colour a
node by run state, but it means the guaranteed alias list is a floor rather
than the whole palette. The honest claim is "no hard-coded colours", not "only
alias tokens".

### Two browser-side patterns worth explaining

**`lookup()`, not property access.** The client entry's `inject` is
`['slots', 'locale']` — `remote` is not in it. Cordis 4.x throws
`cannot get property "remote" without inject` on a plain `ctx.remote` read, but
`ctx.get('remote')` is inject-free by contract. So `client.js` has:

```js
function lookup(key) {
  try {
    const direct = typeof ctx.get === 'function' ? ctx.get(key) : undefined;
    if (direct !== undefined && direct !== null) return direct;
  } catch (error) { /* fall through */ }
  try { return ctx[key]; } catch (error) { return undefined; }
}
```

The service is read at call time, is optional, and its absence produces a handled
rejection (`the client api gateway is unavailable; the plan graph panel is offline`)
rather than a crash. Declaring `remote` in `inject` would also work and would also
be wrong for this case: it would make the whole client entry wait for a service it
can live without. A reviewer scanning for inject parity with the services a file
touches will read this as a bug; it is the reason the entry still loads on a host
where the gateway is missing.

**The canvas toolbar releases a human gate.** A `human` node is released from the
editor's own toolbar, not from a row under the chat. The host refuses a model
attempt to advance off the node (`PLAN_GRAPH_HUMAN_GATE`); the
release only happens when a user presses **Continue the run**, which sends the same
`approve` method that starts a run with `{graphId, baseRevision, node: cursor}`, and
`releaseHumanGate` in `lib/graph.js` then stamps `by: "user"`. The host also
accepts a `note` with the release and injects it into the agent; no surface
collects one yet, so in practice a gate is released without a message.

This control used to live in a composer strip on `conversation.composer.dock`.
That strip was deleted on request — a row under the chat is chrome the user did not
ask for and cannot dismiss. The control had to survive the deletion, so it moved to
the only place the run already is. The canvas derives it from the document on
screen:

```js
const cursorNode = doc.run && doc.run.cursor ? nodeMap.get(doc.run.cursor) || null : null
const onGate = runStatus === 'running' || runStatus === 'blocked'
const waitingOnHuman = onGate && cursorNode !== null && cursorNode.kind === 'human'
```

Nothing is asked of the host for this. The canvas already holds `nodes` and the
cursor, so it can name the node's kind without a `state` call, and the button
cannot appear for a graph the editor is not showing — which a strip reading a
cached `state` for a *different* graph could. The `cursorKind` field stays in
`state` (`docs/protocol.md` §16) because it is part of the frozen panel contract
and an older surface may still read it; this plugin's browser half no longer
needs it.

One control, in the commit group beside **Save**, replaced by **Keep planning** and
**Approve** when the run is in review. A gated run shows **Continue the run** and
never **Approve**: approving is the decision that *starts* a run, and a run already
standing on a gate has been started.

**Edge labels are painted in a second pass.** Every edge is its own `<g>` inside the
transformed world group, and later siblings paint over earlier ones. A label drawn inside
edge *n*'s group therefore had edge *n+1*'s line painted across the plate whose entire job
is to make the label readable over a line. It was invisible on a short graph and obvious on
the release-gate fixture: "the VDI host" crossed by edges 2 and 6, "ship without a smoke" by
edge 6. `edgeLabelNode` in `client.canvas.js` renders a label and nothing else; the edge
group now holds only the line, the arrowhead and the invisible 14px `pg-edge-hit` stroke, and
a second `doc.edges.map` after the edge map emits every label group.

Two details are load-bearing:

- The second pass must be nested INSIDE the transformed world `<g>`. Appending it to the
  outer `<svg>` loses the `translate(...) scale(...)` and scatters the labels off the page.
- `pg-edge-hit` is *not* part of the ordering guarantee. It is `stroke: transparent` with
  `stroke-width: 14` and `pointer-events: stroke`: it exists to be clicked, paints nothing,
  and is correctly on top. A check that counts it fails a working feature — which is exactly
  what the first version of `clip.labels` did.

The self-check asserts this **structurally** rather than by sampling pixels, because the
plates are 18px tall and the lines are 1.5–2px: four corner samples essentially never land on
a crossing, so a pixel-based version passed with the defect deliberately restored. It now
walks the world group's children and requires that every label group comes after every
visible edge path — an observable property of the tree rather than an inference from
appearance.

### The plan a person approves is the plan that runs

Four pieces have to line up for this plugin to be plan mode rather than a
diagram generator, and each of them was missing at some point:

1. **The model can propose a plan without being rejected for arithmetic.**
   `position` is optional (`lib/graph.js` `validatePosition` returns `null` for
   an absent one) and `layoutGraph` places whatever arrived without coordinates
   after validation. The stored file still carries concrete integers, so the
   renderer keeps one code path; the submitter never has to guess a grid. The
   layout rule is deliberately the same shape as the client's `autoLayout`
   (back-edge collection, longest-path depths, column packing) so a graph
   submitted without coordinates does not jump when someone presses
   **Auto-layout**.
2. **The model is told what a valid plan looks like where it reads.**
   `plan_graph_submit`'s schema describes the real node and edge shape —
   including that `tools` is the guard and that omitting it leaves the step
   unguarded — and `renderEmptyPolicy` repeats the three rules that most often
   cause a refusal: give task nodes an allowlist, leave `position` out, name
   edges `e1`, `e2`.
3. **A rejection carries the reason back.** `lib/panel.js` `reject()` has always
   turned `payload.note` into `plan-graph: the user is still reviewing the graph
   and said: …` and injected it for the model. Until this pass the browser half
   sent `''` at the only call site, so the loop was open at exactly the point
   where a person has the most to say. The review bar now collects that
   sentence, using the `review.*` keys that had been dead since they were
   written.
4. **The party the plan constrains cannot rewrite the constraint.** While a run
   stands on a node, `applyOps` refuses a patch to that node's `tools` or
   `kind` (`PLAN_GRAPH_LOCKED`, `lib/graph.js` `update_node`). Everything a
   person would want to fix mid-run — a title, an instruction, an acceptance
   line, a note, a position — stays editable, and nodes the run is not standing
   on keep full freedom. The trade is deliberate: widening a step's permissions
   means stopping the run, because the moment to decide what a step may do is
   before it starts, which is what approval means.

What is still open at the time of writing: **no language model has ever been
asked to submit a graph through this plugin.** Every claim above is proven
against the real modules by a probe, and the browser half is proven by a
headless Chrome run of its own chunks (`scripts/demo.mjs`), but the one thing
that would settle whether the *concept* works — a model proposing a plan a
person then edits and approves — has not happened yet in this workspace.

**A refusal must survive the re-read that follows it.** The surface store
(`client.surfaces.js`) folds a decision envelope into its cache without a
re-read (`applyDecision`), which is what makes Approve and Continue-the-run
feel instant. Both `decide` and `releaseGate` then issue a
follow-up `refresh()` — and a *successful* `state` read patches `error: null` as
part of the new state, which would erase a refusal the user has not read yet, one
microtask after it was painted. Both callers therefore re-apply the refusal after
the refresh resolves:

```js
store.applyDecision(raw, session);
return refresh({ graphId: data.graphId }, true, session).then(function () {
  /* A successful re-read must not erase a refusal the user has not read yet. */
  if (!disposed && refused) store.applyDecision(raw, session);
  return raw;
});
```

This is safe because the error path patches only `{ error, busy: false }` and never
touches `data`, so the fresh state survives underneath the message. It is also
easy to reintroduce: any future decision path that awaits a refresh after painting
a refusal must re-apply it, or the failure becomes silent — the same class of bug
as a control that is never rendered at all.

### A reading aid is not part of the plan

The legend names what the node and edge colours mean. Where it sits is stored in
the browser (`localStorage` under `dsh.plan-graph.legend`) rather than in the graph
document, and that is a deliberate boundary rather than an implementation
convenience:

- the graph file has a frozen key set (`GRAPH_KEYS`, `NODE_KEYS`, `EDGE_KEYS`, and
  `META_KEYS` limited to `description`, `start`, `expectedResult`, `tags` and
  `enforcement`), and
  `checkUnknownKeys` refuses anything else, so a position has nowhere legal to live
  inside the document;
- even if it did, every drag would mark the document dirty, bump the revision and
  require a save — so moving a note-to-self would demand the same ceremony as
  rewiring a branch, and a save is exactly what `protocol.md` locks during a live
  run;
- the position is per-viewer, not per-plan. Two people reading the same committed
  recipe should be able to disagree about which corner the legend belongs in.

Losing the stored position costs one drag, so every storage access is wrapped: a
private-mode or full-quota `localStorage` must make the legend fall back to its
default corner, never throw out of the editor.

Two rules keep a movable panel from becoming lost furniture. `clampLegendPlace`
(a pure function, tested in `tests/legend.mjs` without a browser) lets the
panel leave the viewport by at most 48px horizontally and 32px vertically — the
asymmetry is deliberate, because the title bar *is* the grip, so a panel whose top
edge is off-screen cannot be dragged back. And the hide control folds the panel into
a labelled tab in the corner instead of removing it, because a hide with no way back
is a bug a user only discovers by losing something.

There is a second reason the `×` writes `{x: null, y: null, hidden: true}` rather
than `{x: 0, y: 0, hidden: true}` for a legend that was never moved: `Number(null)`
is `0` and `0` is finite, so a reader that trusts `Number.isFinite` would silently
convert "never placed" into "top-left corner" and the panel would not return to its
default corner when shown again. `tests/legend.mjs` covers exactly that.

### Where a plan states its intent, and why it is two strings

`meta.start` and `meta.expectedResult` are optional strings of at most 400
characters each. They are the plan's own answer to two questions a node cannot
answer: where the run begins, and what a finished run should have produced.

They live in `meta` rather than anywhere else because `meta` is already the home of
run-independent prose, and because the key set there is validated by
`checkUnknownKeys`, so the whole contract change is two names in `META_KEYS` plus
two `LENGTHS` entries. They are *not* new node fields, because the framing belongs
to no step in particular — the empty-selection pane edits it for that reason. And
there is deliberately no stored `start` node: `startNodeId(graph)` already derives
the entry point as the single node with no incoming edge, and a second source of
truth for the same fact is the kind of thing that drifts the first time somebody
rewires an edge and forgets there were two places to change.

The badge the canvas paints on that derived node is therefore not decoration: it is
how a disagreement between the edges and the prose becomes visible. Rewire the graph
and the badge moves on the next render, while `meta.start` — if it was written as a
description of a specific step — stays where it was. The disagreement is the useful
signal, not a bug to be reconciled automatically.

Both strings reach the model. `renderPolicy` prints them as `Start: …` and
`Expected result: …` above the current node, so an agent working step four still
knows what the run is for. When either is absent the line is omitted rather than
printed empty: a blank `Start:` label would claim a start the plan does not have.
`tests/policy-section.mjs` asserts both the presence and the absence.

They are editable from two places — the row above the toolbar and the inspector's
empty-selection pane — because a framing you can only see after clicking the
background is one you forget to write. Two surfaces editing one value is where this
kind of feature usually rots, so neither owns it: `doc.meta` does, and the row keeps
only what is currently on screen. A draft follows the document whenever the caret is
outside both fields (`framingFocusRef` counts focused inputs and the sync yields
while it is non-zero), which is what stops a half-typed sentence from being
overwritten by a save happening on the other surface, and what makes an edit made in
the side pane appear in the row.

Both paths go through `updateMeta`, which **deletes** a key whose value is empty
rather than storing `""`, because validation would accept the blank and the toolbar
would then render a field holding a start that does not exist. Committing happens on
blur, so a sentence is one undo step and a save is not demanded once per character —
and a blur that changed nothing returns early rather than dirtying the document,
because otherwise clicking into a field and back out would demand a save, which
during a live run would hit the save lock for a no-op.

## Sequence: submit → review → approve → advance → done
```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant M as Model
  participant H as Host (index.js)
  participant F as Graph file
  participant B as Browser

  U->>H: /graphy
  H->>H: projection active = true
  Note over H: plangraph:policy starts rendering

  M->>H: plan_graph_submit {graph}
  H->>H: validateGraph — every problem, once
  alt invalid
    H-->>M: PLAN_GRAPH_INVALID (path + code per problem)
  else accepted
    H->>F: write revision 1, run.status = review
    H->>H: attach + bump projection touch
    H-->>M: {graphId, revision, start, review: "pending"}
    B->>H: state() — the Plan tab shows "in review"
    U->>B: reviews / edits the canvas
    U->>B: Approve
    B->>H: save(baseRevision) then approve()
    H->>F: run.status = running, cursor = start, startedAt
    H-->>M: agent.inject("graph X approved, start at node Y: …")
  end

  loop each node
    M->>H: ordinary tool calls
    H->>H: guard: is the tool in the cursor node's allowlist?
    alt not allowed and mode = enforce
      H-->>M: denial naming the node and the allowed list
    else allowed or advisory
      H->>H: proceed (advisory records a violation)
    end
    M->>H: plan_graph_advance {outcome}
    H->>H: advanceRun — transition table, eligibility, ambiguity
    alt refused
      H-->>M: PLAN_GRAPH_* with the reason
    else legal
      H->>F: append one run.path step, move cursor
      H-->>M: new cursor, allowed tools, exits
    end
  end

  Note over M,H: success with no eligible edge
  H->>F: run.status = completed, finishedAt
  B->>H: canvas dims the untaken branches
```

The two refusals that can happen before any work is done are worth naming: an
advance on a graph still in `review` returns `PLAN_GRAPH_NOT_RUNNING`, and an
advance onto a `human` node is not refused — the run simply arrives there and
stops, because only the user moves it.

## Sequence: a mid-run hold, and a mid-run edit

```mermaid
sequenceDiagram
  autonumber
  participant M as Model
  participant H as Host
  participant F as Graph file
  actor U as User
  participant B as Browser

  M->>H: plan_graph_advance {outcome: "blocked", reason: "…"}
  H->>F: run.status = blocked, cursor unchanged, one step
  Note over M: the run is paused, not moved
  H-->>M: blocked; the policy section says the next advance resumes here

  M->>H: plan_graph_advance {outcome: "success"}
  H->>F: run.status = running, move the cursor
  Note over H: blocked pauses in place; the next success/failure/skipped resumes

  Note over U: the plan itself is wrong — one step was missed
  U->>B: edit the canvas: add a node, wire it in
  B->>H: save {baseRevision, graph}
  H->>H: checkMidRunLocks — cursor node and arrival edge must survive
  alt locked
    H-->>B: PLAN_GRAPH_LOCKED, nothing written
  else legal
    H->>F: revision + 1, run.editedAt, run.editCount + 1
    H-->>B: {revision}
    Note over H: the run block survives — an edit changes the map,<br/>not the journey
  end

  M->>H: plan_graph_edit {baseRevision, ops[1..40]}
  H->>H: applyOps — each op validated on the graph the previous ones made
  H->>F: revision + 1
  H-->>M: {revision, applied, start}

  M->>H: plan_graph_advance {outcome: "success"} — stale view
  H-->>M: PLAN_GRAPH_STALE_REVISION (revision N is no longer current)
```

A mid-run edit is legal by design, and it is the answer to the "ownership" failure
that motivates the plugin: when the plan turns out to be wrong, the fix is an edit
and a new revision, not a paragraph of apology. The two locks exist so the edit
cannot delete the ground the run is standing on: the cursor node, and the edge the
run arrived on.

## The extension points, and why each one is the weakest that works

The shipped DSH documentation ranks extension
points from weakest to strongest:
`ctx.tools.restrict()` < `ctx.tools.guard()` < waterfall listeners <
`system-prompt/assemble`. The stronger the mechanism, the more of other plugins'
contributions you have to preserve. Each choice below is the weakest one that still
does the job.

| Point | Used for | Why not the weaker option |
| --- | --- | --- |
| `ctx.tools.register` | The four `plan_graph_*` tools | A tool is the only way the model can *ask* the host to validate something and get a structured answer back. Nothing weaker communicates. |
| `ctx.tools.guard` | Denying an off-allowlist tool at the cursor | `ctx.tools.restrict()` can only remove a tool from an agent's catalogue for good; the allowlist changes per node, several times per turn. A guard denies per call and is order-independent. `tools/pre-execute` could also ask the user, but a prompt per tool call would make the mode unusable. |
| `ctx.systemPrompt.section` | `plangraph:policy`, order 42 | `system-prompt/assemble` replaces the whole assembly and would have to preserve every other contributor's text. A section is additive and its absence is invisible. Order 42 places it near the plan-mode section at 500 without colliding with it. |
| `ctx.commands.register` | `/graphy` | The mode has to be enterable by a human in one keystroke. There is no weaker way to add a slash command. |
| `ctx.sessionProjections.register` | `plangraph {active, graphId, touch}` | The alternative was a new session event type, which `Session.append()` cannot mark ignorable — the session would refuse to reopen (ADR-002). A projection is derived state over events that already exist. |
| `ctx.provide` + `typert.register` | `PlanGraphPanelService` and its manifest | The only sanctioned browser-to-host crossing. A plugin cannot serve HTTP from inside the host process, and the browser cannot read the filesystem. The panel service is the seam. |
| `ctx.inject(['typert'], …)` | Registering the manifest late | `typert` is an optional service; hard-injecting it would make the whole plugin fail to activate on a host without a browser half. |
| `ctx.on('session/event', …)` | Noticing `/graphy` runs and this plugin's own tool calls | Observing is additive. A waterfall listener would put this plugin in the path of every event and would have to forward correctly. |

Registrations are effects: every one of them is returned to a disposer list, and
`ctx.effect` covers the ones that are not. Reloading the plugin disposes all of
them, which is why a reload is a no-op rather than a duplicate registration —
`typert.getPackage` is consulted before `typert.register` for exactly that reason.

## What the browser cannot do, by construction

- It cannot validate a graph. `validateGraph` is imported only by host modules.
- It cannot move the cursor. There is no client method that writes `run`.
- It cannot release a human gate from the canvas (see above): the release still goes
  through the host's approve, which re-checks revision and cursor.
- It cannot read `locale/*.json`; the dictionaries are compiled into the bundle.
- It cannot mount a node outside the declared slots, and it cannot render an
  iframe: a plugin surface is a React component inside the host's tree.

## How the screenshots were taken, and what they do not prove

`docs/screenshots/` is produced by `node scripts/demo.mjs`, which loads **this plugin's
own chunk files** into a real Chrome. It is a harness, not a mock of the plugin.

What is real: the bytes of `client.canvas.js`, `client.inspector.js` and
`client.locale.js`; the dictionary they register; the theme token values, copied
verbatim out of the host theme bundle rather than invented; and every style rule that
paints a node, an edge or a legend swatch.

What is faked, and why it has to be:

- **The module loader.** `window.__ModuleLoader__` is reimplemented in `.demo/harness.js`.
  In the product the host serves it; here three `<script>` tags do the same job, because
  each chunk self-registers by calling `load({id, chunk, factory})` at its own top level.
- **The panel bridge.** There is no host process, so `requireAsync` reads the chunk
  factories off the registry and the fixtures are static JSON in the host wire shape.
- **The fixtures themselves.** They are hand-written, with `expect` oracles that are
  deliberately *not* derived from the renderer — an oracle computed from the thing under
  test agrees with its bugs.

So the screenshots prove that the browser half renders correctly: text fits inside its
card, run state reaches the paint, the view fits the graph, kinds stay distinguishable,
and edge labels are painted after the edges. They do **not** prove DSH runtime
activation. Two separate facts keep that unproven, and they are not the same fact:
`docs/verification.md` recorded activation as **NOT CHECKED** until the DSH restart
happened; after it, `cordis_inspect_query` and a real tool call closed that finding,
and this document was corrected rather than left standing; and the real shell is auth-gated
behind a process-scoped token (`dsh web:`) that is written once to the terminal and never
re-printed, so no screenshot of the DSH window is obtainable from inside it either.

`--self-test` is the part worth keeping. It re-introduces each of the seven defects the
harness was built for — `clip`, `truncate`, `state`, `noscale`, `overlap`, `samekind`,
`squash` — and requires each one to turn a named assertion red before restoring it. The
injections are CSS and fixture data only; the shipped file is never touched. One exchange
is worth recording, because it is the general lesson: `clip.labels` was first written to
sample four corners of each label plate for a crossing line. It passed **with the defect
deliberately restored**, because the plates are 18px tall and the lines 1.5–2px, so four
corner samples essentially never land on a crossing. It is now a structural assertion
over the world group's children — every label group's index must exceed every visible
edge path's index — which is an observable property of the tree rather than an inference
from appearance. The same rule applies to `.pg-edge-hit`: it is `stroke: transparent`
with `pointer-events: stroke`, it paints nothing, and a check that counts it as an
overlap fails a working feature.

## Known gaps between the code and the documents

Recorded here rather than smoothed over. Every entry names what was actually
observed, because the earlier version of this list still said "no screenshot
exists" long after `scripts/demo.mjs` was capturing fourteen of them and
`scripts/clickthrough.mjs` was pressing sixty-six controls in a real browser. A
document that undersells the work is as wrong as one that oversells it, and it is
harder to notice.

1. **`/graphy status` exists in code, not in the frozen command surface.**
   `index.js` registers a description and an input hint that
   both advertise `status`, and the handler implements it, returning the attached
   graph's run summary. `docs/protocol.md` §20.1 freezes five forms without it. The
   README documents all six and marks the extra one. Left as a disclosed deviation
   rather than removed: the verb is useful and the protocol is the thing that
   should decide, not the code.
2. **The chunk loader is only proven against the loader's source.** Behaviour of
   the client files is checked two ways now — a hand-written React shim for hook
   ordering and returned DOM, and real Chrome for anything visual — but
   `require.async('./client.<name>.js')` in `client.js` resolves through a
   loader no other package in this profile exercises. `scripts/demo.mjs` copies
   the chunks beside the harness and `scripts/clickthrough.mjs` boots the real
   entry, so the *files* and the *call shape* are exercised; the packaged install
   taking that path is not.
3. **Two DSH processes on one workspace.** Two crash-shaped failures are now
   observed rather than argued. `tests/index-repair.mjs` covers the write order's
   own window — a graph renamed while the index still describes the old revision —
   and proves the cache repairs itself from the files. `tests/write-refused.mjs`
   provokes a real refused rename (a read-only target: `EPERM` on Windows,
   `EACCES` elsewhere) and proves the half of §19's promise that turns a failed
   write into a lost plan: the exception propagates instead of being swallowed,
   the old bytes are still on disk, the refused revision never appears, the temp
   file is cleaned up before the throw, the plan stays readable and listed at the
   revision on disk, and the next write after the cause is gone lands.
   Two editors of one graph inside one process are now handled too, and this entry
   previously described the opposite of what happened: it said "nothing tells the
   first editor its work was replaced", but measured, the loser was told
   `{ ok: true, revision: 2 }` — an affirmative claim that its work had been saved.
   `save` read the file, compared `baseRevision` and wrote it back with two awaits
   in between. `GraphStore.write(graph, { expect })` now re-reads the revision under
   a per-store mutex, so the comparison and the rename are one step, and `save`,
   `approve`, `reject` and `submit` all pass `expect` (`0` meaning "no file yet").
   `tests/lost-update.mjs` proves the race is lost without the guard, then that two
   saves give exactly one winner and ten give exactly one. What is still unobserved
   is two **processes** writing the same file: the mutex is per store instance, so
   it closes the window inside the plugin and not the one between windows.
4. **The two model-backed methods have never seen a real model.** `expand` and
   `frame` in `lib/panel.js` reach `ctx.llm` through
   `createExpander` in `index.js` and are exercised end to end only for their
   *refusal* path, against a context with no `llm` service (14 checks: correct
   code, honest message, and a graph file whose mtime and bytes are unchanged).
   `lib/expand.js` — the prompts and both parsers — is covered by 26 offline checks
   including a round trip through the real `validateGraph`, but a parser test
   cannot tell you whether a given provider's model emits the JSON the parser
   wants. If a provider streams reasoning deltas, ignores `temperature`, or answers
   in prose, the user sees `PLAN_GRAPH_NO_MODEL` and nothing is written — the
   intended failure, but one nobody has watched happen against a live route.
5. **Screen-reader output.** Roles are exercised where a role carries behaviour
   (the dialog is `role="dialog" aria-modal="true"` and Tab is trapped inside it;
   the inline tab is `role="region"` with a label), keyboard operation is driven
   key by key, and text contrast is measured on eight screens in both palettes.
   What no check here can measure is what a screen reader actually announces.
6. **Future host builds.** The stylesheet names only `--dsw-*` tokens, with one
   deliberate exception (`--pg-text-dim` / `--pg-text-dimmer`, declared per Frame
   root as a `color-mix` toward the primary label, because two host tokens are
   below WCAG AA at 9–13px). If a future build changes those token values, the
   contrast check is what would catch it — but only in a build where the demo page
   is run again.
7. **The `human`-gate release control is the least-travelled path.** For most of
   the build the host implemented `releaseHumanGate` in `lib/graph.js` (called from
   `lib/panel.js`) and refused model advances while every rendered Approve button sat inside the
   `review` branch, so a run that reached a `human` node had no way out from the
   UI. The control landed in a composer strip, moved into the canvas toolbar when
   that strip was deleted, and now has a clickthrough check of its own:
   `'Continue the run appears only when the run waits on a person'` proves the
   control is absent on a plan in `review`, present on a run parked at a `human`
   node, and that pressing it reaches the host as `approve`. Its payload is not
   asserted beyond the verb, the note it accepts is collected by no surface, and
   the paused-run turn card's "Paused" line is pinned separately by
   `tests/turn-card.mjs`. Treat it as covered but thinner than the canvas.
