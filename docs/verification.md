# Verification report — Graphy Planner (`@osman3n/dsh-plan-graph` 0.1.0, 27 November 2026)

Written by the `verifier` member of team `plan-graph`. Everything below was run against the
working tree the report was written against — **12 commits, 26 tracked files, clean**
(`git log --oneline | wc -l` → `12`, `git ls-files | wc -l` → `26`, `git status --porcelain`
→ empty). It is not the tree you are reading it in: the repository has moved on a great deal since,
and the report is left as the dated record it is rather than quietly edited to look current. Section
[What this report does and does not describe](#what-this-report-does-and-does-not-describe) says how
far it has drifted.

The brief for this report said: *find what is wrong, not what is right*. So each section below
states the command, the literal observed output, and a verdict; the defects are collected in
[Findings](#findings) rather than buried in prose. Nothing is marked `PASS` that was not executed
in this session. Anything unexecuted is marked `NOT CHECKED` with the reason.

Normative document: `docs/protocol.md`. Where the code and that document disagreed, the document
won and the disagreement is a finding.

Environment: Windows, `node v24.19.0`, pnpm 11.28.5 (used by `plugin_manager`), Python 3 with
PyYAML 6.0.3 (no `yaml`/`js-yaml` Node module exists on this host, so YAML was validated with
PyYAML, a real parser, rather than a hand-rolled one).

---

## 1. Parse everything

### 1a. Every host file is a loadable ES module and exports what it claims

```
cd plugins/plan-graph
node --input-type=module -e "await import(pathToFileURL('<file>').href)"
```

Observed (all seven imported, zero throws):

| file | exports | first names |
| --- | --- | --- |
| `index.js` | 4 | `Config`, `apply`, `inject`, `name` |
| `lib/graph.js` | 45 | `ACTIVE_RUN_STATUSES`, `EDGE_KINDS`, `EDGE_PATCH_KEYS`, `LENGTHS`, `LIMIT_SPECS`, `MAX_JUDGEMENTS`, … |
| `lib/store.js` | 7 | `DEFAULT_STORAGE_DIR`, `GraphStore`, `createStoreCache`, `dirname`, `displayDirOf`, `posix`, … |
| `lib/projection.js` | 8 | `COMMAND_NAME`, `PROJECTION_KEY`, `STATE_VERSION`, `applyEvent`, `initState`, `projectionDefinition`, … |
| `lib/tools.js` | 3 | `createTools`, `hostConditionsOf`, `prepareConditionResolver` |
| `lib/guard.js` | 5 | `GuardCache`, `NEVER_BLOCKED`, `createGuard`, `denialMessage`, `describeEntry` |
| `lib/panel.js` | 11 | `NAMESPACE`, `PACKAGE_NAME`, `PANEL_INVOCATIONS`, `PANEL_MANIFEST`, `PlanGraphPanelService`, `SERVICE_KEY`, … |

Plus: `index.name` = `"plan-graph"`, `index.inject` = `["tools","systemPrompt","sessionProjections","commands"]`,
`typeof index.apply` = `function`, `Object.keys(index.Config)` = `["~standard"]` (Standard-Schema shape).

**Verdict: PASS.**

### 1b. Every `.js` file parses — including the classic-script client half

```
node --check index.js lib/*.js client.js client.locale.js client.canvas.js client.inspector.js client.surfaces.js
```

Observed: `OK` for all 12 files (`index.js`, `lib/{graph,store,projection,tools,guard,panel}.js`,
`client.js`, `client.locale.js`, `client.canvas.js`, `client.inspector.js`, `client.surfaces.js`).

Additionally each client file was parsed with `new Function(source)` before being executed in the
sandbox in §3c — no file threw a `SyntaxError`.

**Verdict: PASS.**

### 1c. Every JSON file parses

```
node -e "require('./<file>')"
```

Observed: `package.json` 10 keys, `locale/en.json` 120 keys, `locale/zh.json` 120 keys. All parse.

(The key count is 120 at the top level and 121 once nested objects are flattened to dotted keys —
both numbers are correct; the files nest `meta`/`mode`/`command`/`action` groups, while
`client.locale.js` uses flat tables. That is a representation difference, not a defect.)

**Verdict: PASS.**

### 1d. `cordis.patch.yml` is exactly the three-line insert shape

```
od -c cordis.patch.yml
wc -c cordis.patch.yml ; wc -l cordis.patch.yml
python -c "import yaml,json; ..."
```

Observed bytes: `- insert:\n    - id: plan-graph\n      name: '@osman3n/dsh-plan-graph'\n`
— **69 bytes, 3 lines**, no trailing whitespace, no comment lines.

PyYAML parse result:

```
parsed:   [{"insert": [{"id": "plan-graph", "name": "@osman3n/dsh-plan-graph"}]}]
top keys: [["insert"]]
rows:     1
row keys: [["id", "name"]]
```

Exactly one insert row, exactly the two keys `id`/`name`, no extra keys. Sibling local bundles
(`workflow-kit`, `spell-suggestions`) use the same comment-free three-line shape, so this matches
the established bundle convention as well as the brief.

**Verdict: PASS.**

---

## 2. Package integrity

Command: `node -e "…require('./package.json')…"` and `npm pack --dry-run`.

Observed manifest:

```
name                  : @osman3n/dsh-plan-graph
version               : 0.1.0
type                  : module
exports["."]          : ./index.js        -> exists: true
exports["./client"]   : ./client.js       -> exists: true
dsh.bundle.patch      : ./cordis.patch.yml
dsh.client.platform   : web
dsh.client.inject     : ["@deepseek-ai/dsh-client-locale","@deepseek-ai/dsh-api-remotes"]
dependencies          : null
devDependencies       : null
files                 : ["index.js","client.js","client.*.js","lib/*.js","locale/*.json",
                         "cordis.patch.yml","docs","README.md","CHANGELOG.md","package.json"]
```

`npm pack --dry-run` output resolved **every** glob in `files`:

```
npm notice package size:  161.2 kB
npm notice unpacked size: 576.3 kB
npm notice shasum:        3be809ecf86256508000d03a1ab462c1bcabcc24
npm notice total files:   25
```

Shipped: `CHANGELOG.md`, `README.md`, five `client*.js` **at the package root**, `cordis.patch.yml`,
seven `docs/*.md`, `index.js`, six `lib/*.js`, `locale/{en,zh}.json`, `package.json`.
Not shipped: `.tmp/` (scratch harnesses), `.git/`, `node_modules/`. No `.tgz` was written
(`ls *.tgz` → `none`), so the working tree was not disturbed.

Chunk naming — the brief's rule was *chunks at the package root*, because a chunk in a
subdirectory is unaddressable by the loader:

```
client.canvas.js     matches /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/  -> true
client.inspector.js  -> true
client.locale.js     -> true
client.surfaces.js   -> true
client.js            -> false (correct: this is the ENTRY, not a chunk)
client chunks in any subdirectory: 0
```

Dependency-free requirement: `dependencies` and `devDependencies` are both absent/null, and no
`scripts` or `engines` block exists. Nothing needs installing for the plugin to run.

**Verdict: PASS.**

---

## 3. Forbidden patterns

All greps were run over the 25 shipped files only (`.tmp/` excluded, because it is not shipped).

### 3a. Zero runtime imports of `@deepseek-ai/*`

```
grep -nE "^\s*(import|const|let|var)[^;]*@deepseek-ai|require\(['\"]@deepseek-ai" <shipped files>
```

Observed: `NONE`.

Every textual mention of the scope, by file and nature:

| location | nature |
| --- | --- |
| `index.js:13`, `index.js:261`, `lib/tools.js:7` | comments stating that no such import exists |
| `package.json:32-33` | the two legitimate `dsh.client.inject` entries (metadata, not an import) |
| `README.md`, `docs/*.md` | prose about DSH's own packages |

**Verdict: PASS.**

### 3b. Exactly one `__ModuleLoader__.load` call per client file

A textual grep reports `2` for `client.js`, `client.locale.js` and `client.surfaces.js`. That
count is misleading: in each case the second hit is a **header comment** that mentions the API.
Verified by listing the actual lines:

```
client.js:4:          * This is the ONLY `__ModuleLoader__.load` entry for the package. The other
client.js:38:         window.__ModuleLoader__.load({            <- the real call
client.locale.js:6:   * client module loader requires: one `__ModuleLoader__.load` call carrying the
client.locale.js:18:  window.__ModuleLoader__.load({            <- the real call
client.surfaces.js:8: * one `__ModuleLoader__.load` call carrying the package id and the `chunk` name.
client.surfaces.js:67:window.__ModuleLoader__.load({           <- the real call
```

The definitive check is execution, not grep: each file was run in a sandbox whose
`window.__ModuleLoader__.load` records calls (§3c below). **Every file records exactly 1 call.**

**Verdict: PASS** (one real call per file; grep count of 2 is the comment).

### 3c. Executing the client half: one call each, correct chunk names, `react` the only require

```
node  (vm sandbox; fake window.__ModuleLoader__; new Function(src) parse first)
```

Observed:

| file | load calls | chunk | id | factory |
| --- | --- | --- | --- | --- |
| `client.js` | 1 | `null` (entry) | `@osman3n/dsh-plan-graph` | ok, 2 keys |
| `client.locale.js` | 1 | `"client.locale.js"` | `@osman3n/dsh-plan-graph` | ok, 7 keys |
| `client.canvas.js` | 1 | `"client.canvas.js"` | `@osman3n/dsh-plan-graph` | ok, 16 keys |
| `client.inspector.js` | 1 | `"client.inspector.js"` | `@osman3n/dsh-plan-graph` | ok, 3 keys |
| `client.surfaces.js` | 1 | `"client.surfaces.js"` | `@osman3n/dsh-plan-graph` | ok, 7 keys |

Each chunk name equals its own filename; the entry declares no chunk; the only module ever
requested from the loader is `'react'` (`client.locale.js` requires nothing at all).

**Verdict: PASS.**

### 3d. No hardcoded hex colours, no `rgb()`/`rgba()` literals

```
grep -nEi "#[0-9a-f]{3,8}\b|rgba?\(" client{,.locale,.canvas,.inspector,.surfaces}.js
```

Observed: `NONE`. The client half colours exclusively through `--dsw-alias-*` theme tokens
(17 distinct tokens; most used: `brand-primary`, `border-l2`, `state-error-primary`,
`label-primary`, `label-tertiary`, `label-secondary`). This is what makes the surfaces follow
light/dark themes instead of pinning colours.

**Verdict: PASS.**

### 3e. No DOM writes outside React, no new session event type

```
grep -nE "document\.body\.appendChild|insertAdjacentHTML|document\.write|document\.head\.|createPortal|session\.append" client*.js index.js lib/*.js
```

Observed: `NONE` for every alternative.

Note on `createPortal`: the brief's exemption was "outside a portal comment". There is **no
`createPortal` anywhere in the package**, so nothing needs exempting — the surfaces render in the
slot tree React gives them. `window`/`document` do appear at runtime
(`client.js:475/480/484` `document.activeElement` and `node.contains(active)` in the dialog's focus
helper, `client.js:908` `window.addEventListener('keydown', onKeyDown, true)`,
`client.canvas.js` pointer handlers), but all of those are inside components/effects, not at
module scope. A `Proxy`-trapped `window`/`document` was used while evaluating each file and
recorded **zero** top-level touches, so loading the module has no global side effects.

For the projection (§20), the fold reads only `command/run` and this plugin's own `tool/call`
(proved in §4f). No `session.append` exists anywhere, so the plugin introduces no new session
event type.

**Verdict: PASS.**

### 3f. No dependency on `dsh-client-ui-primitives`

```
grep -rn "dsh-client-ui-primitives" <shipped files>
```

Observed: `NONE`. The package builds its own components with `react` alone, which is consistent
with the dependency-free requirement in §2.

**Verdict: PASS.**

---

## 4. Contract consistency against `docs/protocol.md`

### 4a. The four tool names

Extracted from the document's own section headings (`## 7. \`plan_graph_submit\`` etc.) and
compared to what `createTools(...)` actually returns:

```
protocol headings : ["plan_graph_advance","plan_graph_edit","plan_graph_read","plan_graph_submit"]
createTools().all : ["plan_graph_advance","plan_graph_edit","plan_graph_read","plan_graph_submit"]
identical         : true
```

No tool is declared but unimplemented; none is implemented but undeclared.

**Verdict: PASS.**

### 4b. The 17 `PLAN_GRAPH_*` refusal codes

```
code17 = INVALID, NOT_FOUND, NOT_RUNNING, STALE_REVISION, NO_ELIGIBLE_EDGE, CONDITION_FALSE,
         JUDGEMENT_REQUIRED, AMBIGUOUS_EDGE, CHOICE_REQUIRED, HUMAN_GATE, LOCKED, BUSY,
         RUN_TOO_LONG, STORE_WRITE, NO_SESSION, NO_MODEL, RUN_ACTIVE
```

Observed:

```
lib/graph.js       : 17 /17     (as PLAN_GRAPH_<CODE>: keys in REFUSAL_MESSAGES)
docs/protocol.md   : 17 /17     (§17.1 table)
locale/en.json     : 17 /17     (as error.PLAN_GRAPH_<CODE>)
locale/zh.json     : 17 /17
client.locale.js   : 17 /17     (both mirrors — the chunks cannot read the host's tables)
MISSING ANYWHERE   : []
```

> The count was 15 when this was first measured. `NO_MODEL` and `RUN_ACTIVE` were added to the
> engine later — the first is what every small-model button on the pane says when there is no model,
> the second is what `discard` says over a running graph — and neither reached §17.1, so the two
> codes a user is most likely to meet were the two the protocol did not describe. Both are rows now,
> and `tests/refusal-text.mjs` compares the table to the engine in both directions and renders all
> seventeen, so the next one cannot go missing quietly.

**Verdict: PASS.**

> Process note, recorded because it is the kind of thing this report exists to prevent: my first
> run of this check reported `0/15` and I nearly wrote it up as a defect. The cause was my probe
> matching bare `INVALID:` while the code keys are `PLAN_GRAPH_INVALID:`. The plugin was correct;
> the probe was wrong. Re-measuring it for this revision produced a second false negative of the
> same kind — the client mirror showed `0/17` because the probe looked for `"error.PLAN_GRAPH_X"`
> with a leading double quote and the mirror is written single-quoted. Both times the number was
> wrong and the file was right, which is why every count here is worth re-running before it is
> believed.

### 4c. The 22 §11 validator problem codes

Codes were extracted from §11's own table (first column, header row excluded) and each was
matched against a quoted literal in `lib/graph.js`:

```
§11 table rows (excl header): 22
each quoted in lib/graph.js : 22 / 22
MISSING                    : []
```

The 22: `not_object`, `unknown_key`, `missing`, `type`, `length`, `pattern`, `duplicate_id`,
`unknown_endpoint`, `self_edge`, `duplicate_edge_kind`, `condition_required`,
`condition_forbidden`, `label_required`, `label_forbidden`, `option_outside_decide`,
`decide_shape`, `no_start`, `multiple_starts`, `unreachable`, `too_many_nodes`, `too_many_edges`,
`path_outside_workspace`.

That measurement is now a test rather than a claim. `tests/problem-codes.mjs` compares the
table to the `push()` literals **in both directions** — a documented code that can never fire and a
live code nobody documented are both failures — and then **provokes every one of the 22 through
`validateGraph()`** with a graph that is wrong in exactly one way:

```
codes provoked 22 / 22
ALL CHECKS PASSED
```

15 of the 22 are provoked by a fixture that is otherwise valid, so the code fires *because* of the
single edit rather than because the graph is broken all over. The seven that cannot be are honest
about it in the file's own comments:

- `duplicate_id` also reports `unknown_endpoint`, because two nodes sharing an id leave the edge
  naming an ambiguous one — a genuinely different fixture was not available;
- `self_edge` also reports `unreachable`, because collapsing an edge onto its own source leaves the
  other node with no way in;
- `no_start`, `multiple_starts` and `unreachable` are structural — the shape that makes one true can
  make another true — so they are compared by their own first detail instead: `no_start` needs a
  two-node cycle, and `unreachable` needs a **detached two-node cycle beside a real start** (the
  obvious isolated node is a second start, so the graph complains about starts instead);
- `too_many_nodes` and `too_many_edges` fire against a lowered limit, because building 81 nodes
  proves nothing the smaller number does not.

Two guards prove the test bites rather than passing on an empty table: neutering the node-id
`duplicate_id` branch turns it red with `codes provoked 21 / 22`, and adding a `push()` no section
documents turns the reverse comparison red with `every code lib/graph.js emits is documented in
§11 — brand_new_code`.

**Verdict: PASS — and now re-runnable, which is the part that was missing.**

### 4d. The `state` payload, including the additive `cursorKind`

`docs/protocol.md:760` freezes
`{ attached, graphId, title, status, cursor, cursorKind, seq, revision, mode, nodeCount }`.

Observed in `lib/panel.js`: **10 / 10** of those fields are present, in that order, and the method
does **not** return `nodes` or `edges` (the document says it never does — correct).

`cursorKind` (`lib/panel.js:400`, `:416`, `:433`) satisfies the §16 rule *"`null` exactly when
`cursor` is `null`"*:

- `:400` and `:416` are the two early-return branches (nothing attached / graph file missing) and
  emit `cursorKind: null`, where `cursor` is also `null`;
- `:433` is `cursorKind: node === undefined ? null : node.kind`, and `node` is only resolved when
  the status is `running` or `blocked` — i.e. exactly when a cursor exists.

**Verdict: PASS.**

### 4e. Enums, condition tiers, modes

```
NODE_KINDS : ["task","check","decide","delegate","human"]
EDGE_KINDS : ["always","success","failure","predicate","option"]
OUTCOMES   : ["success","failure","skipped","blocked","abort"]
RUN_STATUS : ["review","running","blocked","completed","failed","aborted"]
MODES      : ["enforce","advisory"]
HOST_CHECKS: 'path_exists', 'path_missing'
```

All five match protocol §2 exactly. The three edge-condition tiers are all accepted and enforced:
`host` with `path_exists`/`path_missing`, and `judged` with a `text` the model must attest.
A misspelled host check is refused (`condition.check must be one of path_exists, path_missing`),
and paths that escape the workspace (`../secrets`, `C:/Windows/win.ini`) are refused with
`path_outside_workspace` — so the tier enum is not merely documented, it is enforced.

**Verdict: PASS.**

### 4f. §20 projection — pure fold, no new event type

`projectionDefinition()` is a factory function; calling it yields `{key,stateVersion,stateSchema,
init,apply,wire}` with `key='plangraph'`, `stateVersion=1`, and
`wire.view(init()) === {"active":false,"graphId":null,"touch":0}` — exactly the three wire fields
§20 freezes, nothing more.

Fold table observed (a `same ref` row proves the fold returned the identical object, which is the
purity contract for ignored events):

| event | result | wire state |
| --- | --- | --- |
| `command/run` `graphy` (bare) | CHANGED | `{"active":true,"graphId":null,"touch":0}` |
| `command/run` `graphy open my-graph` | CHANGED | `{"active":true,"graphId":"my-graph","touch":1}` |
| `command/run` `graphy list` | **same ref** | keeps attachment |
| `command/run` `graphy off` | CHANGED | `{"active":false,"graphId":"my-graph","touch":1}` |
| `command/run` foreign `plan` | **same ref** | ignored |
| `tool/call` `plan_graph_submit` with `{"graph":{"id":"gg",…}}` | CHANGED | `graphId:"gg"`, touch 2 |
| `tool/call` `plan_graph_submit` with title only | CHANGED | `graphId:"migrate-auth-now"` (derived slug), touch 3 |
| `tool/call` `plan_graph_edit` | CHANGED | touch 4 |
| `tool/call` `plan_graph_advance` | CHANGED | touch 5 |
| `tool/call` `plan_graph_read` | **same ref** | correctly not folded |
| `tool/call` foreign `bash` | **same ref** | ignored |
| `message/user` | **same ref** | ignored |

The fold reads only `command/run` and this plugin's own `tool/call`, and never inspects tool
results. No new session event type is registered anywhere in the package.

**Verdict: PASS.**

### 4g. §15 guard denies with the documented bytes

```
denialMessage('cut-a','task','bash',['read_file','edit_file'])
→ plan-graph: the cursor is on node "cut-a" (task), which does not allow "bash".
  Allowed tools here: read_file, edit_file. Finish this node with an allowed tool,
  or call plan_graph_advance.

denialMessage('pick-target','decide','bash',[])
→ plan-graph: the cursor is on node "pick-target" (decide), which allows no tools.
  Call plan_graph_advance with to and the chosen option.
```

Both strings are present **verbatim** in `docs/protocol.md` §15 (`doc.includes(...)` → `true`,
`true`). `NEVER_BLOCKED` = `["plan_graph_submit","plan_graph_read","plan_graph_edit",
"plan_graph_advance","ask_user_question"]`, matching §15's never-blocked list.

**Verdict: PASS.**

### 4h. The five command forms

| form | implemented at | verdict |
| --- | --- | --- |
| `/graphy` (bare, enters the mode) | `index.js:803-811` fall-through | PASS |
| `/graphy open <id>` | `index.js:732`, usage error at `:734` | PASS |
| `/graphy list` | `index.js:759` | PASS |
| `/graphy off` | `index.js:630` | PASS |
| `/graphy off --force` | `index.js:697` | PASS |

All five frozen forms exist and behave as §20.1 describes; `/graphy off` folds to `active:false`
while keeping `graphId`, and `/graphy list` keeps the attachment (§4f).

**Verdict: PASS**, with the sixth-verb deviation noted as finding **F2** — `/graphy status` is
implemented (`index.js:776-798`) and advertised (`index.js:678-679`) although §20.1 freezes only
five forms. It is documented, not hidden.

---

## 5. Locale parity (three-way, value-level)

The brief's standing rule was explicit: a key-only check has passed a wrong value before, so this
compares **values**, not just keys. `client.locale.js` was executed in a sandbox to read its own
tables.

```
key counts en.json/zh.json/clientEN/clientZH : 121 121 121 121
keys only in en.json                       : []
keys only in zh.json                       : []
keys en.json not in clientEN               : []
keys clientEN not in en.json               : []
clientEN values != en.json                 : []
clientZH values != zh.json                 : []
placeholder diffs en vs zh                 : []
```

`{placeholder}` sets were extracted per key with `/\{([A-Za-z0-9_]+)\}/g` and compared sorted.

**Verdict: PASS.**

> Process note: an earlier run of this check reported ~118 "value differences" between
> `en.json` and `zh.json`. That comparison was nonsense — those files hold *different languages*.
> The correct comparison (translation files against the bundled dictionaries, per language) is
> the one above, and it is clean.

---

## 6. Install attempt and activation

### 6a. Exactly one `plugin_manager` call

```
plugin_manager { action: "install_bundle",
                 target: "<path to this checkout>",
                 enabled: true }
```

Observed, literally:

```
stage:         "enable"
target:        "@osman3n/dsh-plan-graph"
enabled:       true
changed:       true
application:   "restart-required"
packageResult: exitCode 0
  "✓ Lockfile passes supply-chain policies (573 entries in 2.3s)"
  "[WARN] Issues with peer dependencies found."
  "Packages: -44"
  "dependencies:
   + @osman3n/dsh-plan-graph 0.1.0 <- ..\\..\\..\\Projects\\Basic\\plugins\\plan-graph"
  "Done in 3.5s using pnpm v11.28.5"
bundle:        "@osman3n/dsh-plan-graph"  version "0.1.0"  warnings []
restartReason: "package-moved"
nextStep:      "Tell the user to restart DSH to apply this change…"
logPath:       <profile>\.plugin-manager\logs\operation-YSMmNf\pnpm.log
```

The install **succeeded** — no approval block, no error. The profile was wired consistently:
`~/.dsh/profiles/desktop/package.json:14` gained
`"@osman3n/dsh-plan-graph": "link:<path to this checkout>"` and the
bundle is listed in the bundle array. The profile's own `cordis.patch.yml` deliberately has no
plan-graph row, because the bundle's own `cordis.patch.yml` (§1d) supplies it at activation.
`dsh_safe_status` reports 5 local bundles including `@osman3n/dsh-plan-graph`.

The plugin repository was untouched by the install: `git status --porcelain` still empty, and the
commit count had not moved since the start of that session.

**Verdict: PASS (installation mechanics).**

### 6b. Activation in the running process — NEGATIVE

The install returned `application: "restart-required"` with `restartReason: "package-moved"`, and
this agent must not restart DSH (`dsh_safe_status` reports the app running). The three probes that
the brief asked for, run against the **live** process, are honestly negative:

| probe | command | observed |
| --- | --- | --- |
| four tools registered? | `cordis_inspect_query(platform:"host", provider:"Tool", method:"listTools")` | **zero** `plan_graph_*` entries. The result was 504,008 bytes of harness built-ins (`dsh_safe_*`, `session_*`, `terminal_*`, `ops_*`, `agent_teams_*`, …), spilled to `…\dsh-spill-a718dH\session-e91a15cca29a\e6dafec54888-cordis_inspect_query.txt`; `grep -c plan_graph` on that file → `0` |
| Config entry present? | `cordis_inspect_query(platform:"host", provider:"Config", method:"listConfigs", input:{"name":"@osman3n/dsh-plan-graph"})` | `{"entries":[],"total":0,"nextOffset":null}` |
| `plangraph` service present? | `cordis_inspect_query(platform:"host", provider:"Service", method:"listService", input:{"service":"plangraph"})` | `Error: no catalogued Service named "plangraph"` |

This was re-run after a gap of several hours without a restart, with the same three results.

**Verdict: NOT CHECKED — activation cannot be verified without a DSH restart, which is the user's
action, not this agent's.** The install is on disk and wired; the running process predates it.
See "What this does not prove" and finding **F3**.

---

## Findings

### F1 — CLOSED — the browser half could not create a graph, although `README.md:174` said it could

> Kept as written history, with its line citations re-checked against the current tree. The
> resolution note at the end is what the code does today.

**Problem.** `README.md:174` tells the reader "The agent proposes one with `plan_graph_submit`, or
you build one in the editor." The first half is true. The second half is not: there is no path
from the browser that persists a *new* graph.

Evidence, each line verified:

- `client.js:1580` — the `bridge` object the overlay talks through exposes
  `loadView`, `save`, `approve`, `reject`, `state`, `load`, `notify`. **There is no `submit`.** As
  written, the builder could not start a graph, because `save` needs an id and only `submit` mints
  one.
- `client.js:64` — `const METHODS = ['list','load','save','submit','approve','reject','state',
  'expand','frame','discard','glance']` mounts all eleven descriptors (the finding said seven; the
  list has since grown); `lib/panel.js:244 async submit(payload = {})` implements the host side. So
  `submit` existed on both the mount table and the host — but not on the bridge.
- Every `callRemote(...)` site at the time: `state`, `list`, `load`, `save`, `approve`, `reject`,
  `state`, `load`. The string `'submit'` never appeared as an argument.
- `client.js:1630` — `save(graphId, baseRevision, doc, sessionId)` begins
  `const id = str(graphId); if (!id) throw makeError('PLAN_GRAPH_NOT_FOUND', 'this graph has no id
  yet; submit it first');`
- `lib/panel.js:192` — even if a caller reached `save`, the host refuses a graph that is not
  already on disk: `const graphId = …; if (graphId === '') return notFound('', store.displayDir);
  const existing = await store.read(graphId)…; if (existing === undefined)
  return notFound(graphId, store.displayDir)`.
- The overlay's states were only `error` / `loading` / `pick` / `empty` / `ready`
  (`client.js:839`/`:859`/`:1611`/`:1148`/`:1160`, assigned at `:1593`), and
  `grep -niE "onCreate|newGraph|createGraph|action\.create|addGraph"` over all five client files
  returned **no hits**. The `empty` state shows
  `empty.noGraphsBody` = *"Turn the mode on and ask for a plan, or open a stored graph."* — which
  is accurate, and is itself the admission.

**Why it matters.** It is not a crash and not a data-loss risk, but it makes a headline README
sentence false and leaves the panel's `submit` method dead code. A user who reads that line and
opens the editor expecting to start a graph from scratch finds an empty state that tells them to
ask the agent instead.

**Smallest honest fix — either one, not both.**

1. *Make the sentence true:* add `submit(payload, sessionId)` to the bridge next to `save`
   (one line mirroring `save`, calling `callRemote('submit', withSession(payload, sessionId))`),
   and have the editor call it when the document has no `id` — then a draft can be created from
   the canvas and the existing "this graph has no id yet; submit it first" error disappears.
2. *Make the sentence accurate:* change `README.md:174` to say the editor edits and saves a graph
   that already exists, and that a new graph is created by the agent's `plan_graph_submit`.

I did not fix either; `docs/verification.md` is the only file I may write.

**Resolved — route 1 was taken.** The bridge now carries
`submit(doc, sessionId)` (`client.js`, next to `save`), and the overlay's **New plan**
control in both the `empty` and `pick` states submits `blankDraft()` — one `task`
node, no edges, `position` present. `validateGraph` accepts exactly that shape, which
is now asserted by `.tmp/probe-blank.mjs` (5 checks) rather than argued: the draft
validates with zero problems, no id, one node, no edges, and no complaint about the
node count. The `empty` state therefore no longer dead-ends, and
`client.js`'s "this graph has no id yet; submit it first" is now reachable only as a
genuine internal error.

One correction to the finding as written: the `empty.noGraphsBody` string it quotes
was not the whole truth either — it said "Turn the mode on and ask for a plan, or open
a stored graph", which was accurate then and is now one option among three. The string
itself was left as it is; the primary action sits above it.

*Superseded — see `5pa`: the string has since been reworded so that it names the
composer and defines a plan; the check that follows the copy lives in the browser
driver.*

### F2 — LOW — `/graphy status` is a sixth command form, outside the frozen five

`index.js:982` implements `status`, and the registered description (`index.js:884`) and input hint
(`index.js:885`, `'[open <id>|list|status|off [--force]]'`) advertise it. Protocol §20.1 freezes
five forms and does not include `status`.

This is a **documented deviation, not undisclosed drift**: `README.md:149` carries a blockquote
naming it, `docs/architecture.md:875` lists it as known gap #1, and `CHANGELOG.md:588` records it.
Its fold behaviour is that of `list` (keeps the attachment), which matches the code's intent.

Smallest honest fix: none required for correctness. If strict conformance is wanted, either add the
sixth form to §20.1 or drop it from the advertised hint; if not, this report is the disclosure.

### F3 — CLOSED — activation was pending, and has since been observed

The install was correct on disk (§6a) while the running process had not yet loaded it (§6b), because
`application: "restart-required"` is the expected answer for a profile dependency change and DSH
must not be restarted by an agent mid-session. After the restart this finding is closed by reading
the live process, not by inference:

- `cordis_inspect_query(platform:"host", provider:"Tool", method:"listTools")` lists all four —
  `plan_graph_submit`, `plan_graph_edit`, `plan_graph_advance`, `plan_graph_read` — among the tools
  actually callable in this session.
- `cordis_inspect_query(platform:"client", provider:"Slots", method:"listSubTree",
  root:"conversation.chat.turnTail")` shows `plan-graph.turn` as an occupant of the real
  `conversation.chat.turnTail` slot at `order: 30`, alongside the shipped entries, `active: true`.

Both halves of the plugin are therefore loaded in the process that is running this session. What
this still does not prove is a fresh install on a machine that has never had the plugin: that path
is §6a plus the restart, and it stays a human procedure.

---

## What this does not prove

Some of these are still things a human must check; several have since been closed by an automated
check and say so at the top of their entry. Read the struck-through opening line before treating an
entry as open.

1. **Visual behaviour of the canvas, the inspector, the Plan tab and the turn card.**
   ~~Nothing in this report was rendered.~~ **This is now the best-covered area instead.**
   `scripts/demo.mjs` serves the client chunks beside a harness and drives headless Chrome over the
   DevTools protocol, capturing fourteen screens and refusing any PNG that is blank or truncated:
   the canvas mid-run, the review bar, the node pane, all five node kinds, the gate, the three
   self-check screens, the overlay's entry and index, the narrow window, the turn card, and the same
   running plan in the dark palette beside its light twin. `scripts/clickthrough.mjs` boots the real
   entry, presses eighty controls, and asserts what each one did. What neither can tell you is
   whether a person finds it pleasant. The dark-palette screenshot is still checked by eyes rather
   than by a rule, and the plugin only names `--dsw-*` tokens so it should follow any theme the app
   grows.
   *How to check:* look at `docs/screenshots/` and compare `01-canvas-running.png` with
   `13-canvas-dark.png`.

2. **Real model compliance with the four tools.** The protocol was verified as a *contract*
   (§4a-4h) and the transition engine was probed directly, but no language model was asked to
   submit a graph. Whether a model reliably produces a valid graph, honours `judgements`, and
   stops at a human gate is untested.
   *How to check:* run a real planning task end to end and count how often `plan_graph_submit`
   comes back with `PLAN_GRAPH_INVALID` and how many problems it reports. A model that needs three
   attempts per graph is a prompt problem, not an engine problem, and this report cannot tell you
   which you have.

3. **Install and first boot on a clean profile.** The install ran against an existing desktop
   profile with 43 bundles and 573 lockfile entries. A fresh profile has no lockfile warm, no
   sibling plugins, and a different `cordis.patch.yml`.
   *How to check:* `dsh-safe snapshot` first, then a throwaway profile, install from the same
   absolute path, restart, and confirm `plan_graph_submit` appears in the tool list.

4. ~~**That activation succeeds at all.**~~ **Closed.** §6b was a negative result against a
   process that predated the install. After the restart the four tools are in the callable list
   (`cordis_inspect_query(host, Tool, listTools)` → `plan_graph_submit`, `plan_graph_edit`,
   `plan_graph_advance`, `plan_graph_read`) and `plan-graph.turn` occupies the real
   `conversation.chat.turnTail` slot at `order: 30` with `active: true`. Both halves are loaded in
   the running process.

5. **A packaged install taking the chunk-loader path.** `require.async('./client.<name>.js')`
   (`client.js:1471`) is correct against the loader's source, the chunk files are at the package
   root (§2), and `scripts/clickthrough.mjs` boots the real entry so the *files* and the *call
   shape* are exercised. What is still unproven is the packaged profile resolving those chunks at
   runtime: no other package in this profile uses that path, and the demo harness copies the chunks
   beside itself rather than loading them the way an install does.
   *How to check:* in an installed DSH, run `/graphy`, press **Open**, and watch the browser console;
   a chunk-resolution failure surfaces there and as the overlay's `loading`/`error` state.

6. **The store under long use.** Revision pruning was probed with `revisionHistory: 2`
   (`revisions/demo` → `[".keep","r3.json","r4.json"]`), and `index.json` was deleted and rebuilt
   from the snapshot files.
   ~~What was not exercised is a crash between the temp write and the rename.~~
   **The window a crash leaves is now covered by `tests/index-repair.mjs`.** §19 orders a write as
   graph file first, index second, so the state to reason about is not a half-written file (that is
   what the rename prevents) but a renamed graph whose index update never happened. Measured before
   the fix: the picker answered revision 1 while the file on disk held 2, and it went on doing that
   for every later call, because `list()` compared only entry count and ids — the one case §19
   named. `list()` now also rebuilds when any graph file is newer than `index.json` (proof the
   index never caught up, straight from the write order) or when a file and the index share a
   timestamp and their summaries differ (equality proves nothing, so a tied file is read and
   compared; a tie that agrees is left alone). The cost of the check is one `stat` per graph issued
   together — 0.82 ms for 50 graphs against 9.55 ms for comparing every file's contents, and 1.56 ms
   for `list()` end to end. The same test also covers a leftover `*.json.tmp` from a killed
   process: it is not a graph, and it is swept away once it is a minute old, while a younger one is
   left alone because it may be another session's live write.
   **A failed write is now covered by `tests/write-refused.mjs`.** §19's other promise is that a
   rename which does not happen leaves the old file in place, and that half had never been
   observed: every write in every other test succeeds, and a rename that does not happen is
   invisible to a test that reads back what it just wrote. The test makes the target read-only,
   which is a real refusal of the same shape as a full disk — temp written, rename refused — and
   then asserts ten things: the first write landed, the filesystem really does refuse a rename
   onto the read-only target (so the rest cannot pass vacuously), the refusal propagates instead
   of being swallowed, it names a permission error rather than a generic one, the old bytes are
   still on disk, the refused revision never appears, the temp file is cleaned up before the
   throw, the plan stays readable, the picker still lists it at the revision on disk, and the
   next write after the cause is gone lands. Measured on Windows: `EPERM` from `rename`, r1
   "First" intact throughout, r3 once the bit is put back. The test asks the filesystem the same
   question before it trusts the answer, so a store that swallowed the error and a mount that
   ignored the read-only bit cannot both look like a skip — with the error swallowed it fails, and
   on a filesystem that does not enforce the bit it skips (exit 77) rather than passing for the
   wrong reason.
   **Two writers are now covered by `tests/lost-update.mjs`, and finding out why was worse than
   the note that predicted it.** This file used to say "the survivor is whichever write landed
   second, and nothing tells the first editor its work was replaced". Measured, both saves answered
   `{ok: true, revision: 2}`: the first editor was not left uninformed, he was told his work had
   been saved. The window is two awaits wide — `read` the file, compare `baseRevision`, `write` it
   back — and a re-read by the caller cannot close it, because the second writer slips between the
   re-read and the write just as easily. `GraphStore.write(graph, { expect })` now re-reads the
   revision while holding a per-store mutex, so the compare and the rename are one step; `save`,
   `approve`, `reject` and `submit` all pass `expect` (`0` meaning "no file yet", which is how a
   double-created graph is refused). Twenty assertions: the race really is lost without the guard
   (so the rest cannot pass on a store that was never racing), one of two concurrent saves wins and
   the other is refused with `PLAN_GRAPH_STALE_REVISION`, ten concurrent saves give exactly one
   winner and nine refusals rather than ten successes, the file advances exactly one revision, and
   two submits of the same new plan do not both create it. Swallowing the refusal turns seven of
   them red; deleting the compare inside the write turns eight red.
   The same test caught a second, separate defect: a save that sends **no** `baseRevision` was told
   "Revision undefined is no longer current" — a sentence about a caller's bug, printed at a person.
   Three situations now get three sentences (an older revision, no revision named, a base revision
   that is not a number), and `details.baseRevision` is `null` rather than the string `"undefined"`.
   What is **still** unproven is a second DSH process writing the same file: the mutex is per store
   instance, so it closes the plugin's own window and not a window between processes.
   *How to check:* run two DSH windows on one workspace, save from both within the same second, and
   confirm one of them reports the stale revision rather than both reporting success.

7. **Accessibility and keyboard operation of the new surfaces.** ~~No automated check ran on
   focus order, ARIA roles, or contrast.~~ **Contrast is now measured on every run.** The
   `contrast` check in `scripts/clickthrough.mjs` walks eight screens in both palettes, resolves
   each run of text against the background actually painted behind it, and asserts WCAG AA
   (4.5:1, or 3:1 for large text). It found what a stylesheet review could not: 12 of 26 text runs
   on the running-plan screen were under the floor, because the CSS had borrowed
   `--dsw-alias-label-caption` (2.13:1 on white) and `--dsw-alias-label-tertiary` (3.71:1) for its
   9-13px labels. Both are host tokens intended for large or decorative text. The fix declares
   `--pg-text-dim` / `--pg-text-dimmer` once per Frame root as a `color-mix` toward the primary
   label, which darkens in the light palette and lightens in the dark one, so the same declaration
   holds in both themes.
   **Focus order** was probed with a real Tab walk, twice. The first walk measured the frame order
   and nothing else: the inspector pane comes after the canvas in DOM order, so a keyboard user
   tabbing from the top reaches nine canvas controls before the pane's first field. That reads like
   a limitation and is not one, because `Enter` is the way into the pane — it was probed with the
   same walk and focus lands in the selected step's instruction box in one keypress, on the first
   press even when the press also had to pick a selection. Tabbing forward is for reaching the
   toolbar; reaching the step you just selected is `Enter`, and the README says so.
   The second walk found the opposite problem: with `aria-modal="true"` on the overlay, nine
   presses of `Tab` put focus on `document.body` and a tenth walked into the demo page behind the
   scrim. The dialog claimed the rest of the page was inert and nothing made it so. `Frame` now
   wraps at both ends — `Tab` off the last control goes to the first, `Shift+Tab` off the first
   goes to the last, and focus found outside the dialog is pulled back in — and the new
   `Tab never leaves the dialog while it is up` check drives fifteen presses forward and four
   backward, then asserts `Escape` still closes (which proves the handler skipped every key but
   `Tab`). The inline tab has no trap on purpose: it is a page, not a modal, and `Tab` must be able
   to leave it.
   **ARIA roles** are exercised where a role carries behaviour: the dialog is `role="dialog"`
   `aria-modal="true"`, the inline tab is `role="region"` with a label, and the keyboard checks
   drive `Escape`, `Enter`, `Tab` and the four documented shortcuts. What is still unproven is
   screen-reader output, which no automated check here can measure.

---

## Summary

| # | check | verdict |
| --- | --- | --- |
| 1a | host ESM modules import and export as claimed | PASS |
| 1b | all 12 `.js` files parse | PASS |
| 1c | all `.json` files parse | PASS |
| 1d | `cordis.patch.yml` is the exact 3-line insert | PASS |
| 2 | package integrity, `npm pack`, chunks at root, dependency-free | PASS |
| 3a | no runtime `@deepseek-ai/*` import | PASS |
| 3b/3c | one `__ModuleLoader__.load` per client file, correct chunks, `react` only | PASS |
| 3d | no hardcoded hex colours, tokens only | PASS |
| 3e | no DOM writes outside React, no new session event type | PASS |
| 3f | no `dsh-client-ui-primitives` dependency | PASS |
| 4a | four tool names identical to the document | PASS |
| 4b | 17 refusal codes in graph.js, the protocol table and both locales | PASS |
| 4c | 22 §11 problem codes, each provoked through `validateGraph()` | PASS |
| 4d | `state` payload incl. additive `cursorKind` | PASS |
| 4e | enums, three condition tiers, two modes | PASS |
| 4f | §20 projection fold matches the document | PASS |
| 4g | §15 denial strings byte-exact | PASS |
| 4h | five command forms | PASS (+ F2 sixth verb) |
| 5 | locale parity, key **and** value level | PASS |
| 5d | the protocol's error table matches the engine, both directions, all 17 rendered | PASS |
| 5a | the index recovers from a crash between graph rename and index write | PASS |
| 5b | a refused write keeps the old plan and throws | PASS |
| 5c | two concurrent saves lose no update silently | PASS (one wins, the loser is told the revision to re-read) |
| 5e | text contrast, 8 screens × 2 palettes, WCAG AA | PASS |
| 5f | a decision's sentence reaches the screen, on both surfaces | PASS |
| 5g | a refusal's template is filled on the turn card, not printed | PASS |
| 5h | the overflow menu takes focus, answers Escape, and closes on an outside press | PASS |
| 5i | the arrows move through the open menu and leave the graph alone | PASS |
| 5j | every announced shortcut is implemented, and every keyboard-reachable one is announced | PASS |
| 5k | every string in the dictionary is reachable from code, from a concatenated family, or from the plugin manager | PASS (15 were not; they are deleted) |
| 5l | every colour traces to a theme alias, and the architecture note quotes the real count | PASS (one clause of that note was false: four local properties exist) |
| 5m | every `/graphy` subcommand is driven and its answer pinned | PASS (`off --force` said the run was both aborted and resumable) |
| 5n | the toolbar offers no control that cannot act | PASS (8 controls with 2 disabled became 5, none disabled; the folded legend returns 84px to the canvas) |
| 5A | a refusal looks like a refusal and can be read in full | PASS (both outcomes were rgb(129,133,140); the 80-character refusal showed 35% of itself at four widths) |
| 5B | no press sends a plan the editor itself calls unsavable | PASS (Approve sent all 7 nodes of a 2-problem plan and painted `Approved.`; the guard is proved red in a browser) |
| 5o | the node pane offers no control that cannot act | PASS (pane 446px -> 390px at 449x700; the action row appears with the change it commits) |
| 5p1 | a sentence typed into the pane survives a selection change, and the two exits that would drop it refuse | PASS (the unmount cleanup was what lost it; before, the box showed the document's sentence again) |
| 5pc | the stage table and the homes sentence agree with where the buttons render | PASS |
| 5pb | the Use section says what `/graphy` does, and the panel header counts its own methods | PASS |
| 5pa | the first screen defines a plan and names where the switch is | PASS |
| 5p9 | the legend still says how a connection is made when it is folded | PASS |
| 5p8 | an armed delete offers both answers, and the second one costs nothing | PASS |
| 5p7 | the crosses on a screen name what each one closes | PASS |
| 5p6 | a step's kind can be changed from the pane, not only by right-click | PASS |
| 5p5 | no two controls in the connection pane carry the same label | PASS (a predicate connection showed "Condition" three times; the four labels are distinct and the dead string is gone) |
| 7m | no control in the goal row sits alone on its own line | PASS (below 960 the row wrapped to 107px with `Close` alone; 73px now, 39px unchanged at 1600) |
| 7o | the legend drops its key line where no keyboard can press it | PASS (at 390 the folded panel was 218x82 and is 83x38; unchanged at 1280) |
| 7n | the review band's answers sit beside the box they answer | PASS (at 760 they were alone on a second line with 366px empty to their left; 180px each at 390 now) |
| 7r | a phone shows the step as a sheet over the canvas, and the canvas keeps its height | PASS (the split left 166px of canvas and 252px of pane at 390; the sheet is 563px over a 563px canvas, the step fits at 449, and the 561-960 split is unchanged) |
| 7q | two fingers pinch the canvas, and one finger still pans it | PASS (there was no pinch: a second finger started a second pan session; 0.55 -> 1.65 on a 3x spread, a two-finger drag moved the view by the fingers' distance, one finger still only translates) |
| 7p | a long goal is read in full on a phone, not cut at the second line | PASS (90px of a 264-character sentence was painted into a 36px clamped box with no ellipsis, invisible to the overflow assertion; it wraps to 185px at 390 and 360, 39px unchanged at 1280) |
| 7l | the review band waits for a goal before it asks for a decision | PASS (on `graph=blank` it claimed to await a verdict, took a note, and offered Approve over one placeholder step) |
| 7k | the draft button appears only once a step says something | PASS (on a brand-new plan it sat over the placeholder sentence and could only fail; the demo now carries a `blank` fixture to prove it) |
| 7j | every pressable control answers the pointer, on every editing screen | PASS (three controls had `cursor: pointer` and no `:hover` rule; the sweep reads the shipped rules, not the source) |
| 7i | Keep planning refuses an empty note, and Enter already did | PASS (the button sent `reject('')` while the key refused it; both refuse, and the button names the field) |
| 7h | the goal button names the action it performs | PASS (it only renders once a goal exists, so `Edit goal` is right in every state it appears in) |
| 7g | both pane disclosures read as the controls they are | PASS (the caret sat 196px from its word with no hover state; it is 5px away and both rows answer the pointer) |
| 7f | the pane's connections are one section | PASS (two headings 15px apart became one group; the picker keeps an accessible name without a visible label) |
| 6i | the loudest object in each row is the one you have to press | PASS (the note box was 823px of border beside a 242px sentence; `Draft start and result` was 131px of border between two inputs; `Connect` was 65px of disabled button) |
| 5p4 | a plan that cannot start says why, and never that the file is missing | PASS (empty, cyclic and two-root plans all claimed the graph was gone; the refusal now names the shape and, for several roots, the roots) |
| 6j | each framing field shows the whole sentence it holds, and asks for no more room than the window has | PASS (19.7px of the expected result was cut at 1280 and 192px at 1024 by a rule that only looked at phones; measured 0px at six widths after) |
| 5p3 | a wire label paints above the cards, and the wires stay below them | PASS (`ship without a smoke` was 100% under a card; ink cost 7.4 x 2.0px) |
| 5p2 | a refusal longer than the banner is truncated and says how many it dropped | PASS (13 problems listed 8 + `5 more not shown`; the check fails if the count line is removed) |
| 5p | a card is sized to the largest thing it can be asked to show | PASS (125px of content in a 104px box was drawn over the chips; the card is 132px and two assertions hold both halves) |
| 5ad | an empty side pane does not take a column, and selecting does not re-fit the plan | PASS (canvas 1103px -> 1280px of 1280; the viewport observer it exposed dropped the world 0.7228 -> 0.55 on the first click) |
| 5aa | a connection can be made without a pointer, and the picker cannot offer one it will refuse | PASS (drag-only port replaced by a select; the row becomes a sentence when nothing is left to link) |
| 5q | Enter activates the control that has focus, and still opens the step from the canvas | PASS (before the guard, Enter on Add step added nothing while Space added one) |
| 5y | the review answer sits on the same row as the sentence it answers | PASS (measured at 1280: the answer moved from the toolbar's next row to the note box's own row; the duplicated `In review` chip is suppressed) |
| 5ai | the heading says something the screen does not already say | PASS (it read the plan title the toolbar prints 39px lower; it reads the plan directory now) |
| 5ah | a dialog is as tall and as wide as what it holds, and its rows fit inside it | PASS (the plan index was 730px tall for 190px of content with 506px blank, 1514px wide for a 760px list with 377px empty on each side, and its rows were 784px in that list; 794x241 for 241px of content now, and no sideways scroll at 1280, 900, 760, 560 or 420) |
| 5ag | the two disclosures in one pane are drawn the same way | PASS (`Expand with AI` was a bordered box, 42px, 13px and bold, above a bare `More` row, 28px, 11px, no border; one gesture drawn two ways 8px apart, now both 28px bare rows) |
| 5af | a field is wide enough to read the sentence it exists to hold | PASS (the framing row split its width evenly instead of by need: at 390px the start field showed 14% of its value and the expected result under two characters; each takes the whole row below 960px, measured 96% and 53% after) |
| 5ae | one screen names one control once, and the pane carries no Delete of its own | PASS (`view=node` painted two buttons both reading Delete, at y=94 and y=894, wired to the same handler; the pane's are gone and a six-route sweep now fails on any two buttons sharing one name) |
| 5z | every control is at least 24px, or far enough from its neighbour | PASS (the legend's fold and close buttons were 16x16 with centres 22px apart, failing SC 2.5.8 and its spacing exemption at once; all four undersized controls are 24px now, and `targets` measures five screens in the live layout) |
| 5u | the legend can be moved from the keyboard, and the arrows stop steering the plan | PASS (the grip was a `<span>` with no role and no key handler, and the arrows still cycled the selection from inside the panel; it is a 24px button now, 8px a press and 40px with Shift, and the place is written down the way a drag writes it) |
| 5g9 | the eighty-step ceiling states the limit instead of swallowing the press | PASS (measured at the ceiling: the press added nothing, painted nothing and left the button enabled; it now answers with `80 steps`, and the button carries `aria-disabled` and the limit as its title) |
| 5g10 | the README's two control counts are measured, not remembered | PASS (both said 80 while the driver carried 85; `tests/readme-counts.mjs` now compares each sentence to the `check(` calls) |
| 5r | the legend folds, and the shortcut line survives the fold | PASS (the disclosure shipped unguarded: `legend-toggle` was the one control in the editor no check had pressed; folded the panel is 74px against 262px open, and the key line is deliberately outside the fold) |
| 5s | the canvas names the current step to a screen reader, and each step says what it is | PASS (the tree read `focused=true` with no `activedescendant` and no live region anywhere, so every arrow press was silent; an unnamed `listbox` was announced as "list box"; the cards announced only their title) |
| 5t | every stop on the tab ring draws the focus ring, and it is one ring | PASS (the canvas root painted nothing at all before; two fields only recoloured a 1px border) |
| 5v | the right-click menu can be opened, walked and answered from the keyboard | PASS (`Shift+F10` and the `ContextMenu` key opened nothing and focus never entered a `role="menu"`; right-click was the only way to place or retype a step) |
| 5x | a connection is reachable from the keyboard, named, editable and deletable | PASS (ten arrow presses reached zero connections and the tree held no edge; a connection now reads as an option named from its two ends, opens a pane headed "Connection details", and `Delete` removes it) |
| 5w | a page that cannot load a chunk names the request, not the plugin's symptom | PASS (`no chunk registered as client.inspector.js` named no URL; `Network.loadingFailed` carries a request id and no URL, so the reporter joins it against `requestWillBeSent`) |
| 5ab | the protocol document lists every refusal the editor can raise, checked in both directions | PASS (three client-only codes were in no document; §17.2 now carries them and the test reads `setNotice` to hold the table) |
| 6a | a host call that never settles names the wait and then says so | PASS (1.5s and 10.5s after the press the screen was identical; the pressed button now reads `Approving…` and a banner counts the wait past 4s, while a host that answers in 20ms never sees either) |
| 6g | the banner's escape hatch is something the reader can actually do | PASS (it said "reload the plan", i.e. the refresh button, which is `disabled` for exactly as long as the banner is up: measured `refreshDisabled: true` at +5.2s with the advice on screen; it names the page now, and the check holds both halves plus the disabled state so it cannot pass on advice that is true) |
| 6h | every row of the summary table can be cited by an id that names only it | PASS (four ids had been reused and one carried three unrelated PASS rows: `6a` x3, `5p`/`5y`/`5z` x2; each later row is renumbered and `readme-counts.mjs` reads the ids back) |
| 5al | the bar's one-row rule is a measured constraint, not a preference | PASS (a chip moved into the bar grew it 45 -> 79px at 360 and failed four phone checks; Refresh stays outside the menu because its cluster is pinned) |
| 5an | the empty canvas offers its own button, not a reference to the toolbar one | PASS (button centred at 1280x800 x=605 and 390x844 x=160; the driver deletes the only step, then presses it) |
| 5am | every control the client paints is one the driver presses, and the reverse | PASS (a `frame-open` branch that could not be painted, and a `wire-` row family nothing pressed, were found by it) |
| 5ak | a wire's menu is labelled with the question its values answer | PASS (renders `editor.edgeRule` on a predicate wire and not `editor.kindField`; red: `the select is labelled with the node word on a wire`) |
| 5aj | the stacked step pane is a sibling of the canvas, and neither surface is inert | PASS (390x844: 266px of canvas visible with `share 0`; red with the sheet restored: `the sheet still covers 279px of the canvas`) |
| 5ao | the review box's question is a visible label, and the label and the accessible name are the same sentence | PASS (449x700: band 123px with the label sharing the box row, 149px on its own; red: `the visible label and the accessible name say different things`) |
| 5ap | a row control that destroys a plan says so, and does not borrow the cross that closes the dialog | PASS: it printed the same 24px `×` as the dialog's close and reads `Delete` at rest, the plan's name once armed |
| 5aq | the bar holds one row and still leaves the plan's name readable | PASS: one row on three shapes at five widths, and the name went from 15px of 145px to 72px at 390 on a gated run, full from 449 up |
| 5ar | the link port answers a press beside the dot, not only on it | PASS: a port's grab band went from 17px to 25px of screen at the default zoom, and the first draft of the rule measured 17px because it forgot the zoom division |
| 5ac | every count the README states is read back from disk | PASS (the fresh-clone note said 46 tests beside a `tests/` holding 53; the control count said 80 beside a driver holding 85) |
| 5au | a phone's bar spends no width on an empty spacer | PASS (the spacer painted 80px while the name was cut to 80; the review route at 360 now shows the whole 145px) |
| 5aw | no control on the canvas is disabled, and one marked unavailable says why | PASS (15 samples over 3 routes x 5 widths: 0 disabled, 1 soft-disabled control carrying its reason) |
| 5ax | a first draft does not print its revision number | PASS (measured 94px -> 36px at 1280 on graph=blank; the driver asserts both ends) |
| 5ay | the review band asks for the decision once, and never over an open goal row | PASS (measured ~500px of chrome at 390 on a fresh plan; the new layout check pins all three states) |
| 5az | an empty plan shows Add step once | PASS (measured at 1280: the bar held 4 controls / 222px with the copy, 3 without; the button the empty note offers is 70px in the middle of the canvas) |
| 5ba | the canvas is a phone surface, and every control fits a thumb | PASS (measured at 390x844: 28px buttons and 24px crosses became 36 and 32, and the 26px icon button and 24px off-screen hint followed them; the bar still one row; 449x700 and up unchanged, and the pane's cross stays 24 because the pane is already at its max-height) |
| 5bb | no control runs off the edge of a phone | PASS (four routes at 390: 39 controls, none outside the viewport and none under 24px; the graph may run off and carries its own hint. Proved red on an input forced to min-width 520) |
| 5bc | the legend's key line breaks between pairs, not inside one | PASS (one text node wrapped inside `+ −` at 1280; seven nowrap chips in the same 240px panel and two lines. Proved red by rendering one node again: "the shortcut line is 0 chips") |
| 5bd | a one-step plan is counted as one step, not `1 steps` | PASS (list and turn card carried one plural template; singular keys added, pinned in `tests/client.mjs` and `tests/turn-card.mjs`, both proved red) |
| 5be | a rule that counts one thing says one thing | PASS (the host wrote `1 graph(s)` and `1 problem(s)`: `countNoun`/`invalidHeadline` in `lib/graph.js`, a new `PLAN_GRAPH_INVALID_ONE` partner key, pinned by `tests/plural-forms.mjs`, `tests/refusal-text.mjs`, `tests/graph.mjs`, `tests/command-verbs.mjs` and a browser check; all four went red when the singular was removed) |
| 5av | a plan sent back mid-run is not described as one that never started | PASS (the band never read `run.cursor`; every review fixture has `cursor: null`, so only the unit render reaches the state) |
| 6e | both ceilings refuse out loud, in the bar and in the pane | PASS (`createNodeAt` returned silently at 80 with the button still enabled and no banner; the connection picker vanished at 160) |
| 6c | three numbers a reader trusts are read back from their source | PASS (the demo's route count was unguarded and this report called itself a status board for a 12-commit tree; both are checks now, each proved red) |
| 6d | the commands CI runs are the commands the README documents | PASS (no `.github/` existed while the demo section promised "fails CI"; the workflow is those commands, plus `tests/chrome-flags.mjs` for the runner differences) |
| 6f | install mechanics | PASS |
| 6b | activation in the running process | PASS (F3 closed: all four tools and `plan-graph.turn` live) |
| 6k | the bar states the mode once, and says nothing about the saved state while there is nothing to say | PASS (the mode chip and `Saved` shared a row with the run state: 53px of lead reclaimed, `Saved` no longer printed, refresh labelled; `tests/bar-lead.mjs` proved red four ways) |
| 6p | Enter in an empty feedback box sends no decision | PASS (it used to answer the host with `reject ""`; it now sends nothing until a line is typed) |
| 6r | every label names something, and the pane folds like the legend | PASS (one of 167 strings was a generic word; the pane said `+` where the legend said a triangle) |
| 6s | the pane's keys work and the box that takes them says so | PASS (the instruction box answered nothing while the AI box beside it answered `Control+Enter` silently; both answer it and both announce it) |
| 6aa | a step's pane lists the wires it already has, and a row opens the connection | PASS (3 rows on the node route; a step just added says "Nothing is connected to this step yet.") |
| 6ab | every name a control points at exists, and every control has a name | PASS (one dangling reference on the step pane; six screens, 54 controls audited) |
| 6ac | a stated goal reads as a sentence, and the fields appear when asked | PASS (band 84px -> 39px; forcing the initializer either way fails the check) |
| 6ad | a folded legend offers the fold, and the hide only once it is open | PASS (folded bar three controls -> two; proved red by painting the cross while folded) |
| 6ae | a stated goal is readable at 390px, not an ellipsis | PASS (474px of sentence in a 286px box; two clamped lines cost 18px; deleting the rule puts it back over the window) |
| 6z | a menu in the pane looks like a menu, in both panes | PASS (both selects rendered as plain boxes; each now draws its own arrow at the same 276px width and 29px height) |
| 7s | a phone is told neither keys it cannot press nor a way out that scrolls away | PASS (menu chords 4 -> 0 below 560, 4 at 1280; the zoom row leaves a 159px menu at 131px; the sheet's close button stays in a 341px sheet) |
| 6y | a notice floats over the canvas and can be put down | PASS (a refused save moved `.pg-body` from 84 to 153; it now stays at 84, the notice covers the top of the canvas, and Dismiss clears it) |
| 6x | the target-size sweep measures the card inside the conversation too | PASS (that screen was missing from the sweep, which is why its only button sat at 47x22 while every other control in the product cleared 24) |
| 6w | the card above the fields stops printing what the open fields already show | PASS (with the fields open the card held the acceptance sentence 50px above a box holding the same one; now 99px -> 44px, and the pane 719px -> 680px at 449x700) |
| 6v | the step pane can be put down from inside it, and `Escape` from the canvas still closes the editor | PASS (with a step open at 1280x800 the canvas was 979px and two cards sat off its right edge; the pane now carries a 24px × and a pane-scoped Escape, and the canvas contract two existing checks enforce is unchanged) |
| 6u | a new step is named by the dictionary, and a new plan is seeded in the reader's language | PASS (a fresh card read `Task` in the chip, the title and the id, and a second one became "Task 2"; `blankDraft()` seeded English in the Chinese build. Guards: the driver compares the new card's name with its chip, and `tests/vocabulary.mjs` fails when a default name equals any kind label in either table) |
| 6t | picking a step brings it out from under the pane, without rescaling | PASS (61px of the picked card was behind the pane on the step route; the pan is a translation, and the scale still matches the canvas route) |
| 6q | the editor calls a step a step and a wire a connection | PASS (16 GUI strings said node where 16 said step, and `Add node` sat above a pane saying `Edit this step`; 19 EN and 21 ZH values changed, and a guard fails on any that drifts back) |
| 6o | a port keeps a grab area you can hit at any zoom | PASS (7px of screen at the default zoom and 7px zoomed out became 15px and 17px) |
| 6n | a wire keeps the same press band at every zoom | PASS (14 world px measured 9px of screen at the default zoom and 7px two steps out; `non-scaling-stroke` makes it 15px at both) |
| 6m | a refusal that cannot change offers no retry, and the one that can still does | PASS (`launcher=error` reissued `state, load` and repainted the identical note; the empty list still retries and still issues `list`) |
| 6l | a run status is stated once, and every one of the six is readable | PASS (the overlay head and the bar both printed `Running`, 83px apart; raw chips measured 2.15:1, 2.28:1, 4.5:1 and 4.24:1; the contrast guard itself could not parse `color-mix`, so 117 runs had never been measured) |
| 7a | a stacked step pane opens on its edit box, not on its own title | PASS (the sheet was 169px of a 434px pane at 449x700, so the instruction box ended at 740px under a 700px window; 60% brings it to 231px and the box inside it, while the canvas keeps 152px) |
| 7b | a narrow toolbar keeps one row, with and without a selection | PASS (81px with `Refresh` alone at 449; then a 385px breakpoint fixed the review route but a running plan still wrapped at 400 and 420, so the bar no longer wraps and the plan name gives ground instead; 45px at 360/390/449/560/600/700/900/1280 on the review route, a running plan and the overlay) |
| 7c | the mode chip carries the sentence its one word stands for | PASS |
| 7e | a plan decision waits for the text a step's box is holding | PASS (Approve and Keep planning disabled while the box is dirty, with the reason in `title`; a disabled primary drops its brand fill) |
| 7d | the overlay dialog gives a phone its width and a desktop its margin | PASS (272px dialog at 360 before, 342px after; widths 342/371/426/531/569/664/853/1212/1514 never step down) |
| 7t | the stacked band is a split only when both halves fit | PASS (900x800: canvas 229 -> 575, pane 346 with 63px hidden -> the sheet; 900x900 and 960x1000 keep the split; red: `at 820x700 the pane starts at 363 over a canvas starting at 140`) |
| 7u | the stacked pane is capped by the canvas floor, not by a fraction | PASS (900x860 review route: pane 381 -> 409 for a 408px step, 27px of scroll -> 0, canvas 226; red: `the pane got 382px of a 635px body`) |
| 7v | both sides of the height breakpoint leave a usable canvas | PASS (seven routes at five sizes: no sideways scroll, nothing outside the window; 900x830 sheet over 605px, 900x831 split with a 199px canvas and a 407px pane) |
| 7w | a sheet that covers the canvas takes it out of the tab order | PASS (900x800: three covered stops and the canvas root gone from a 14-press lap; 820x900 split keeps every stop; red twice: `the covered canvas is still in the page`, `the canvas root is still tabbable (0)`) |
| 7x | the goal row is finished by Done, not by Close | PASS (the pair is `Edit goal`/`Done`; no control in the row is announced as Close; red twice: `the open fields are finished by "Close"`, `a control in the goal row is still announced as Close: expected 0, got 1`) |
| 8c | Selecting a step changes the plan, not the toolbar | PASS (Add step, the menu button and Refresh keep their coordinates; with the old gated button put back the check reads `1099,94,70 -> 1039,94,70`) |
| 8b | Hiding the legend is one verb in the menu, from any state | PASS (the row reads `Hide the legend` while up and `Show the legend` while down; the bar carries no cross; red twice: `the menu offers no way to hide the legend`, `a hidden legend still offers to hide itself`) |
| 8e | The goal row's labels sit on the line they name, and its second line holds text rather than a button | PASS (390: label 166 -> 158 against a value at 156; the read line 95px -> 67px at 760 and 960; red twice: `at 390 the "Expected result" label sits 10px off the first line of its value`, `at 760 the read line grew to 95px, past the 67px it needs`) |
| 8h | Each row's Delete says which plan it removes | PASS (two rows gave a screen reader the same name `Delete`; now `Delete: Monkey test the CEC release` and `Delete for good: …`; red: `two rows would give a screen reader the same name: Delete`) |
| 8j | **New plan** opens the plan it just made | PASS (the fixture answered `submitted-plan` with the seven-step graph; red: `the editor opened a plan the person did not just make: expected 1, got 7`) |
| 8k | the bar's view actions and its decisions are two clusters | PASS (`Refresh` was the rightmost control on the row at x=1243, 71px past `Approve`, inside the cluster that decides the plan) |
| 8l | a decision that cannot act is still reachable, and says why | PASS (the lap read `review-note, approve, …` with the reason in a `title` no keyboard could reach; it now reads `review-note, keep-planning, approve, …`) |
| 8i | The 24px floor covers the plan index and the composer pill | PASS (the index's Delete is a 24px glyph inside a 37px row and the pill is 90x26; both routes are opened every run, the pill through `.pgl-wrap` because the button is the root) |
| 8g | The waiting badge does not paint where it cannot fit | PASS (at 360 the chip painted 18..111 over a group starting at 72, at 390 the same over 86; below 560 it leaves with the key line; red: `the waiting chip is still painted at 390 (93px wide), over a group starting at 86`) |
| 8f | The bar's badge says what the run is waiting for, not just that it runs | PASS (at 1280 the chip read `Running` beside a primary reading `Continue the run`; now `Waiting for you` with the step in its tooltip, `Running` still on a step the model owns; red: `the bar claimed a run was moving while it stood on a human gate`) |
| 8a | A press that opens a field puts the caret in it, and a press that swaps a panel for a pill hands focus over | PASS (Edit goal → `frame-start`; hide → `legend-show`, and `Enter` there reopens the panel → `legend-toggle`; red twice: `Edit goal left the caret on "frame-close"`, `hiding the legend left the caret on "pg-root"`) |
| 7z | Two presses that remove their own control hand the focus back | PASS (Delete → `pg-root` with the arrow keys working; Keep planning → the emptied `review-note`; red twice: `after Delete the caret sits on \"body\"`, `after Keep planning the caret sits on \"body\"`) |
| 7C | a question carries its own answer, and a phone keeps every press on screen | PASS (an armed discard brings `Cancel` beside it and that press keeps the work and the host alone; measured before the fix: 393px of row at 390, 379 at 360, 563 with the discard armed, so the question sat off the edge; after: no control outside the window and no sideways scroll at 390 or 360, one row at 390, two only where four actions cannot fit, and the armed pair shares a row at both widths; red twice: `a control sits off the side of a 390px phone: expected 0, got 1`, `the question and its own answer were split across two rows at 390`) |
| 7B | Approve keeps its place and says what is blocking it, and a refusal is not painted as a crash | PASS (with the pane dirty: `disabled` false, `aria-disabled` true, a press sends no `approve` and paints `.pg-banner--wait`, which no longer opens with "Something went wrong."; saving the step lifts it and the same press reaches the host; red: `the gate takes the button out of the tab order: expected false, got true`) |
| 7A | the goal row is an edit, not a band on every screen | PASS (row 39px off the canvas at rest, canvas 92..800 instead of 131..800; the menu's `Edit goal` is the way in and `Done` the way out; red: `the goal is not on the bar until someone asks to change it`, 3 of 25 failed) |
| 7y | Approve asks before it leaves a typed sentence unsent | PASS (the first press renames the primary to `Approve without it` and sends nothing; typing withdraws it; the second press approves with no reject; red twice: `the asking press says "Approve"`, `a new sentence kept the old question`) |
| 8m | the menu's rows are grouped by what they change, and its stepper is a real target | PASS (one flat list of eight rows became history / plan / view, `undo,redo,sep,goal-edit,sep,auto-layout,fit,zoom,legend-visibility`; the 22px stepper became 24px; the phone still hides the stepper and keeps both separators; red twice: `the menu rows are not in the order the groups claim: expected "undo,redo,sep,goal-edit,sep,auto-layout,fit,zoom,legend-visibility", got "undo,redo,sep,fit,goal-edit,auto-layout,zoom,legend-visibility"`, and with the 560 rule restored `the zoom row is still hidden on a phone`) |
| 8n | every control the menu paints is one its own keys can reach | PASS (eight buttons, six menuitems: the two zoom steps were stepped over; `[role="menuitem"]` 6 -> 8 and the walk now reads `goal-edit, auto-layout, fit, zoom-out, zoom-in, legend-visibility`; red twice — removing a role fails `a control in the menu carries no item role: zoom-in`, narrowing the walk fails `the arrow keys stepped over zoom-out, zoom-in`) |
| 8o | the documents cite symbols, keep one margin, and name only files that exist | PASS (seven `file.js:NNNN` citations all pointed at the wrong place, five `.tmp/dshdocs` files had been deleted, two paragraphs began at column 0 inside a list; the store contract lacked `expect`/the mutex and the module map lacked `lib/expand.js`; the self-test table named a second code the demo does not require. Guard: `tests/docs-markdown.mjs` 18 checks, red-proved four ways) |

One medium finding (F1: no browser create path, contradicting the README — **since closed**, the
canvas has a New plan path), two low findings (F2, the documented sixth command verb, remains as a
disclosed deviation; F3, activation pending restart, is **closed** by reading the live process), and
the remaining unproven areas listed above with a human procedure for each.

**Status of those findings since this file was written.** F1 is closed by route 1 (bridge
`submit` + **New plan**), and F3 is closed: the plugin activated after a restart, with the four
`plan_graph_*` tools in the host list and `plan-graph.launch`, `plan-graph`,
`plan-graph.turn` and `plan-graph.canvas` all reporting `active: true` in their slots
(the composer strip, `plan-graph.strip`, was later deleted on request). F2 stands
as documented. Of the seven areas this file called unproven, the one that mattered most at the time
was *no visual evidence*, because the editor was restructured after the report was written. That is
now the best-covered area instead: `scripts/demo.mjs` captures fourteen screens from a real headless
Chrome (including the same plan in both palettes), `scripts/clickthrough.mjs` presses eighty
controls in a real browser and checks what each one did, and the `contrast` group measures every run
of text against the background actually painted behind it. What remains unproven is listed above,
and it is narrower than it was: a real model behind `expand` and `frame`, two DSH processes on one
workspace, a packaged install taking the chunk-loader path, screen-reader output, and a future host
build changing its tokens.

---

*This file is the only file the verifier wrote. No plugin source was modified: `git diff --stat`
is empty for every tracked source file, and the only change this verification made to the
repository is the addition of this report.*

*Provenance note: the checks above ran against the tree at 12 commits with a clean working tree.
While this report was being written, someone else committed an identical copy of it as `6f4184f`
("docs: record what the verification actually proved and what it did not"), which is why that tree
then showed 13 commits and this file as tracked. The correction you are reading — that the closing
sentences describe git state accurately — was the only difference from that commit. Every count in
this paragraph is dated: 12 and 13 were the numbers on the day, not today's.*

## What this report does and does not describe

This report is a **dated record of one verification session**, not a live status board, and the
distinction is worth being blunt about. It was written when the repository held 12 commits and 26
tracked files; it has since grown by an order of magnitude in both, and it will keep growing. No
number in this file is a claim about today, and deliberately so: a document that restates the commit
count on every change is a document that is wrong between changes. The sections below are kept
because the *method* and the *literal observations* are the evidence — rewriting them to match today
would destroy the only record of what was actually run on that day.

What is live is the gates, not this file: `npm test`, `npm run demo` and `npm run clickthrough` are
re-run on every change, and the count each one prints is asserted against the README by
`tests/readme-counts.mjs`. If you want the current state of the plugin, run those three commands;
if you want to know what was measured on one particular day and how, read on.
