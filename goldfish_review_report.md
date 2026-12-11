# Goldfish review — consolidated report

Target: `README.md` (2,646 lines), `docs/design.md` (458), `docs/architecture.md` (961), whole files.
Reviewers: design_critic, structural, implementation_readiness, codebase_details, comprehension, zoom_out — six fresh read-only contexts, round 1.
Host: DeepSeek Harness 0.3.0-0. Limits of a young host were excluded by instruction; each reviewer named them separately.
Date: 2026-12-11.

All six reviewers returned a report. None is recorded as not run.

Tally across the six reports: **15 Blockers, 33 Majors, 26 Nits**, heavily duplicated across reviewers. After merging duplicates by finding (same scope, same defect) the set is **9 distinct Blockers, 17 distinct Majors, 12 distinct Nits**.

Two claims were re-verified against the tree while consolidating, because they are the ones that decide whether the documents describe the shipped contract:

- `lib/panel.js:48-65` declares **eleven** methods — `list, load, save, submit, approve, reject, state, expand, frame, discard, glance`. Every document says seven or nine.
- `lib/graph.js:334-351` defines **eighteen** refusal codes. `architecture.md:174` says sixteen; `README.md:2396` says seventeen; `protocol.md:880` says eighteen.

## Blockers

### B1 — The panel seam is eleven methods; the documents say seven or nine (all six reviewers)
`design.md:376` (seven), `architecture.md:152` (seven), `architecture.md:158` (nine), `README.md:619` (nine), `protocol.md:757-767` (nine). The two missing everywhere are `discard` (the plan-index delete) and `glance` (the launcher's "is this waiting for me" read); `discard` appears only as the cause of `PLAN_GRAPH_RUN_ACTIVE`, `glance` in no document at all. `docs/verification.md:590` already records "all eleven descriptors". A client built from design.md mounts seven and cannot delete a plan; a host built from protocol §16 cannot answer the launcher.
Ledger origin: §16's blank line ends the table before the two model-backed rows, which is where "seven" comes from.

### B2 — `design.md` §9 is a surface map of a deleted product (all six reviewers)
`design.md:363-370` gives `conversation.composer.dock` a row as "the only always-on surface", with the human-gate release control on it. `README.md:625` and `architecture.md:498-516` say that strip was deleted, the gate moved to the canvas toolbar, and the canvas derives it from the document (`waitingOnHuman`). The table also has no row for `conversation.input.right` (the switch) or `conversation.view` (the Plan tab) — two of the four slots the code registers (`client.js:1870`, `:2000`, `:2038`). `design.md:369` calls the tab "a later slice" though it ships. `design.md`'s header says "frozen for 0.2.0".

### B3 — Both runtime diagrams state the success transition backwards (four reviewers)
`README.md:588` — `success, else a true predicate, else always`; `design.md:284` — `take success, else always`, no predicates at all. `protocol.md:576-580` and `lib/graph.js:962-1003` do the opposite: every predicate is evaluated first, one true predicate is taken, ambiguity is refused, then success, then always. This is the rule the product exists to enforce; a reader tracing a graph with a guarded exit beside a success edge predicts the wrong branch.

### B4 — The mid-run edit contract omits the lock that keeps the guard honest (design_critic)
`architecture.md:575-582` records a fourth restriction: `applyOps` refuses a patch to the **cursor node's `tools` or `kind`** (`PLAN_GRAPH_LOCKED`), because otherwise "a node could patch its own `tools` array away and then call anything". `protocol.md:406-414` and `design.md:260-263,384` list only three restrictions (no removing the cursor node, no removing the arrival edge, still valid) — and `design.md:384` advises "Edit the node's `tools` in the inspector" as a recovery path, which the guard refuses. As frozen, the protocol permits the model to widen its own allowlist or turn a `human` gate into a `task` mid-run.

### B5 — The submit schema contradicts itself on `position` and `meta` (design_critic, implementation_readiness)
`position`: `design.md:184` writes it required; `protocol.md:181` says "Required. The host never rewrites a position."; `architecture.md:553-560` says "optional … `layoutGraph` places whatever arrived without coordinates"; `README.md:431-436` tells the model to "leave `position` out" to avoid a refusal. One side has to be wrong, and it is the first code path an implementer writes.
`meta`: `design.md:184` lists `{description, tags, enforcement}`; `META_KEYS` includes `start` and `expectedResult`, which the framing row writes and the model returns. A validator built from design.md rejects the shipped framing keys.

### B6 — The turn card's feeder is described two incompatible ways (design_critic)
`architecture.md:81-90` says the card "joins the log's tool calls against the file"; `README.md:560-571` says each mutating tool persists a four-field record through `presentationMeta` → `tool/result.meta` → a state-only `ConversationNodeDefinition` → `turn.data`, and that the store-based card never rendered because nothing wrote to it. Following architecture.md recreates a dead card. The same paragraph (`:89`) also says `lib/panel.js` re-exports rules "so the browser never needs its own copy", which cannot cross the process boundary.

### B7 — The refusal vocabulary is counted 16, 17 and 18 (five reviewers)
`architecture.md:174` — "sixteen of them, from `PLAN_GRAPH_INVALID` to `PLAN_GRAPH_NO_SESSION`"; `README.md:2396` — "seventeen engine codes"; `protocol.md:880`, `README.md:39`, `README.md:632` — eighteen. `README.md:741` tells the arithmetic story as fifteen + two = "both are rows now", which does not reach eighteen. The two codes outside architecture.md's range are `PLAN_GRAPH_NO_MODEL` and `PLAN_GRAPH_RUN_ACTIVE` — the ones a user meets first.

### B8 — The trust boundary of the run record is unstated (implementation_readiness)
`README.md:288-289` recommends `enforce` for "an agent you do not fully trust", while the run record is a plain JSON file under the workspace (`README.md:451-459`). Nothing states whether the agent's own file tools are excluded from `.dsh/plan-graph/`. If they are not, an allowlisted write or shell tool can set `run.status`, rewrite `run.path`, or flip `meta.enforcement` to `advisory` — and the approval gate becomes advisory. The guard constrains tool names, not what an allowed tool writes.
Status: the reviewer's own recommendation is to state the boundary, not to build a new mechanism. Verified as an omission in all three documents.

### B9 — The guard cache in `design.md` is missing the fields advisory mode needs (design_critic, codebase_details)
`design.md:306` — `{active, graphId, cursor, node, allowedTools, enforcement}`; `architecture.md:57-69` and `lib/guard.js:59-60` — `{graphId, revision, status, cursor, nodeKind, allowedTools, enforcement, pendingViolations}`. Design omits `pendingViolations` (the advisory-mode record), `revision` and `status`, and says `node` where the guard reads `nodeKind`. `lib/guard.js:3` says "`design.md` §7 wins if the two differ" — so the code's own header points at the stale copy. The fail-open rule (no cache entry means no guard, not deny-all) is in neither document.

## Majors (distinct)

1. **README's "Use" section teaches a toolbar that no longer exists.** `README.md:227-231` lists `Delete` in the bar; `README.md:2210-2221` records that Delete moved into the overflow menu. `README.md:607` describes the gate control as appearing "whenever `state` reports a human cursor", which `README.md:200` and `architecture.md:504-516` explicitly reject in favour of deriving it from the displayed document.
2. **The approve control has three documented homes**: composer strip (`design.md`), toolbar commit group (`README.md:198`, `architecture.md:518-521`), review band (`README.md:1374-1386`, which asserts "neither survives in the toolbar").
3. **README closes by saying `docs/verification.md` does not exist** (`:2627-2629`) while quoting it at `:2375`; the file is 1,000 lines and dated 0.1.0. `architecture.md:863` cites `verification.md:525` for "activation NOT CHECKED"; line 525 is an install block and `verification.md:566`/`:653` record F3 as CLOSED with all four tools observed.
4. **`design.md` forbids a shipped feature**: "No automatic graph drafting by an LLM in v1" (`:405-406`) against `expand`/`frame` and both AI buttons; no ADR records the reversal.
5. **The store's "whole contract" omits the conditional write.** `architecture.md:94-109` lists layout, temp+fsync+rename, index rebuild and revisions, but not `write(graph, {expect})` or the per-store mutex that `protocol.md:951`, `design.md:351` and `README.md:987-1007` describe; without `expect` two saves at one revision both return `{ok:true, revision:2}` and one edit is lost.
6. **Architecture's `file:line` citations have drifted** — `releaseHumanGate` cited at `lib/graph.js:1071` and `:1238`, defined at `:1266`; `expand/frame` at `panel.js:562/596`, actually `:614/:648`; `edgeLabelNode` at `client.canvas.js:1102`, actually `:1905`; `verification.md:525` vs `:566`. README's line counts are guarded by `tests/readme-counts.mjs`; nothing guards these.
7. **README's counts stale in one paragraph**: `:123-127` still says "53/53 … 54/54 … 87/87 controls" beside a current 57 tests and 142 checks. The guard checks the 57/142 sentences and not this one.
8. **"Nothing hardcodes a colour" is false.** `client.js:315` is the scrim `rgba(15,17,21,0.34)`; `client.canvas.js` carries three more rgba values (shadows). `tests/colours.mjs` matches only `#hex`, so it cannot catch them, and `architecture.md:944` calls the scrim "one deliberate exception" while the README claims none.
9. **README's narrow-window claim is stale**: `:546-552` says the plan cannot be shown below ~1300px and captions the shot "A 1280px window"; the demo route is 1000×760 (`scripts/demo.mjs:151-159`) and `README.md:1625-1627` says so.
10. **`/graphy` both opens and does not open the overlay**: `:157-159` says the editor opens on the list; `:331-337` says the switch "is a switch and only a switch"; no command-result path raises the overlay.
11. **Design stage-3 file list points at `client/*.js`**, which does not exist; the shipped chunks are root-level `client.*.js` and `architecture.md:220-227` says the loader requires it.
12. **The module map omits `lib/expand.js`** in both `architecture.md:14,32-44` and `design.md:428`, though README lists it (155 lines) and architecture discusses it at `:933`.
13. **README's tests of the completeness claim disagree with the script**: the self-test table lists seven injections in one vocabulary, `scripts/demo.mjs:234-251` in another (`squash` vs the anchor row).
14. **The published ceilings have no cost evidence** (implementation_readiness): the policy section can carry 2,000 characters plus 24 tools plus two 400-character framing strings on every request; no document measures its size, and every fixture is six or seven nodes.

## Nits

- `README.md:957` begins at column 0 inside a list, so an index-repair finding renders under an `aria-modal` finding.
- `architecture.md:420` and `:828` use the same sentence as a lead-in and as an H2.
- Three H1 templates across three documents; architecture does not name the product.
- `design.md:162` — a comparison table with an unlabeled first column.
- The same screenshot embedded twice with two different captions (`README.md:7`, `:497`).
- One list mixes tight and loose spacing (`README.md:946`, `:1036`, `:1087`, `:1192`, `:1269`, `:2598`).
- `README.md:854-862` — "Fifteen had accumulated", nine keys named, "165 → 151" (a drop of fourteen).
- README's locale row puts a **string** count under a `Lines` column (`:628`; 191 lines, 187 strings).
- `design.md:15-16` cites `.tmp/dshdocs/` and `plugins/workflow-kit/`, neither shipped in the package.
- `architecture.md:816` — "near … at 500" with no rule for "near".
- `README.md:96` — "the only thing you install" followed by a second install.

## Checked and correct (codebase_details, verified independently)

- Every Layout line count matches the tree: `index.js 1074`, `lib/graph.js 1525`, `lib/store.js 631`, `lib/tools.js 801`, `lib/guard.js 200`, `lib/panel.js 710`, `lib/expand.js 155`, `lib/projection.js 172`, `client.js 2172`, `client.canvas.js 5333`, `client.inspector.js 1105`, `client.surfaces.js 1247`, `client.locale.js 470`, `cordis.patch.yml 3`.
- `tests/` holds 57 scripts; `scripts/clickthrough.mjs` has 142 checks; `scripts/demo.mjs` has 14 routes; `docs/screenshots/` has 14 PNGs; the README's 57/142/14 are true.
- `docs/decisions.md` has nine ADRs; `.github/workflows/verify.yml` exists and runs the documented gates; every screenshot the README embeds exists; the six `/graphy` forms exist at `index.js:884-991`.
- No heading-level skips, no unclosed fences, every relative `docs/*.md` link resolves.

## Host limitations (not defects)

- A plugin cannot switch the conversation to another View tab (module-local React state): `README.md:353-359`, `architecture.md:420-426`.
- `dsh web` is auth-gated, so no screenshot of the real window: `README.md:898-908`.
- The composer is a containing block, so the overlay portals: `architecture.md:347-366`.
- Packaged chunk delivery unproven: `architecture.md:229-234`.

## What this means

The set is three documents at three revisions. The README's first 330 lines are a product description; lines 718-2646 are a fix ledger whose entries contradict the product description above them (B3, Majors 1-3). `design.md` is frozen at a pre-refactor client (B2, B5, B9). `architecture.md` is the closest to current but drifts in counts and line citations (B1, B7, Major 6). The frozen protocol is the only document that is right about the transition rule and wrong about the eleventh method and the fourth mid-run lock.

The two defects to fix first, because everything else inherits from them: the panel seam (B1) and the surface map (B2). Both are one table each.

## Contested / deferred by the driver

- "The README is 73% a fix log" — a curation decision, not a false statement. Proposal: keep the ledger, move it to `docs/verification-log.md`, leave a summary and a pointer. Needs the owner's call.
- "`index.json` is a cache you do not need" — a design argument, not a documentation defect. Deferred to an ADR.
- "Publish a cost budget for the ceilings" — requires a synthetic 80-node run; out of this round.
