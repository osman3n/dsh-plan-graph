# Changelog

All notable changes to Graphy Planner (`@osman3n/dsh-plan-graph`) are recorded
here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- A check that the canvas paints nothing disabled, and that the one control it
  marks unavailable says why.
- A driver check that deletes the last step and presses the button the empty canvas offers.

- A test that holds the claim "every control was operated" to the DOM: every
  `data-pg` hook the chunks paint is pressed by the browser driver, and every hook
  the driver presses is painted somewhere.
- The documents cite functions instead of line numbers, and `tests/docs-markdown.mjs` holds them to it: no `file:line`, no `.tmp` path, one margin per paragraph, only files that exist, and every `mustFail` code the demo really requires. It also caught the store contract missing its compare-and-set and the module map missing `lib/expand.js`.
- `Cancel` beside an armed discard, so the question has an answer on screen
  instead of only the Escape key. The two travel inside one box: at 390 the row
  used to break between them, leaving `Cancel` at the end of the first line and
  the question it answers at the start of the second.
- **A refusal you can act on.** Each problem the canvas raises now carries the
  step it is about, and the validation banner prints those lines as buttons that
  select the step and put the caret in the instruction box that clears it.
- **A guard against a key written twice.** `JSON.parse` keeps the last of two
  identical keys and says nothing, and that has already cost one live sentence:
  a badge named `editor.waiting` collided with the banner that reports a stalled
  host, and the banner lost its `{seconds}`. `tests/locale-parity.mjs` now
  counts every key in all four tables and names the duplicate.
- **A check on the height a split starts at.** A breakpoint is a cliff; what
  matters is that both sides are usable. Seven routes at five sizes around the
  830px line are swept once here and the seam is pinned in the driver: a sheet
  at 900x830, a 199px canvas and a 407px pane at 900x831, no sideways scroll
  either side.
- **Pinch to zoom on a touch screen.** Two fingers scale the plan around the point
  between them and one finger still pans; before this the second finger started a
  second pan session and the canvas had no pinch at all.
- **A driver check that holds the plan decision to the text a pane is holding.** It types
  into a step's box, requires both decision buttons disabled with the reason, presses Submit
  and requires both released.

- A driver check that a stated goal is readable and that the fields appear only
  when asked, proved red in both directions.

- A check that every `for`, `aria-labelledby` and `aria-describedby` on six
  screens resolves, that no id appears twice, and that every visible control has
  a name.

- `Connections`, in the step pane: the wires a step already has, in both
  directions, each one pressable to open the connection itself. The pane could
  add a connection and never list one.

- A scan over both locale tables that fails on a label which is a generic word
  rather than a name for its subject, and fails too if it read fewer than 160
  strings. It found one, in both languages.

- **A test for the status chip, and a check that builds the six.** No demo
  route has ever shown `blocked`, `completed` or `failed`, so the contrast check
  had measured the status chip exactly once. `scripts/clickthrough.mjs` now
  builds one chip per status into the bar and the overlay heading, measures each
  in both palettes where it is painted, requires all six to be measured, and
  holds the head and the bar together to a single statement of the run status.
  `tests/status-chip.mjs` pins the declarations and reads the driver's
  vocabulary back against the six `runStatus.*` keys, so a status added to the
  dictionary cannot slip past the measurement.

- **A test for the shape of a plan that cannot start, and a code that names it.**
  `PLAN_GRAPH_NO_START` carries `graphId`, `nodeCount` and `roots[]`, which is
  what lets one code speak three sentences without the client branching on
  anything but the refusal it was handed. `tests/start-node.mjs` grew from 18 to
  31 checks: the five start shapes, the three sentences, and the agreement
  between `startNodeId` and `startRoots`.

### Changed
- A phone's controls are the size of a thumb now: below 420 the canvas bar's
  buttons are 36px tall instead of 28, the legend caret and the dialog cross
  32 instead of 24, and the goal fields 32 instead of 24. The `...` button, which
  was 26x36 because its width came from padding, is 36x36, and `Part of this plan
  is off screen` is 32px tall. Measured at 390x844 the bar is still one row; 449
  and wider keep the mouse row they had. A layout check now walks four phone
  routes and finds all 39 controls inside the viewport, none under 24px.
- The bar no longer prints "Revision 1" on a plan that has never been revised.

- The review band waits for the goal row to close before it offers a decision, so
  `Done` and `Approve` are never two ways to finish on one screen.

- An empty plan shows `Add step` once: the bar's copy waits for the first step.

- **The link port answers a press beside it.** A wire drag had to start on a
  12px dot; a transparent 24px disc under it now starts the same drag 10px off
  centre, measured with `elementFromPoint` (17px -> 25px of screen at the
  default zoom, and 24px three steps out).
- The empty canvas holds its own Add step button instead of naming the one in the toolbar.

- A selected wire's first menu is labelled "How this wire is taken" instead of
  "Kind". The values it offers are routes ("On success", "On failure"), which
  the node word did not describe.

- The stacked step pane is a sibling of the canvas instead of a sheet over it.
  Below 960px wide and 830px tall it takes the height its content needs, capped
  so the canvas keeps 120px, and nothing is `inert`. At 390x844 that turns a
  676px canvas hidden behind a 409px sheet into 266px of visible plan above the
  step, with the selected card panned into the strip.

- **A step's kind is a field in the pane.** It was reachable only by
  right-clicking the step; the pane now offers a `Kind` select that calls the
  same handler the menu does, so the rules that make retyping safe still run.
- The `⋯` menu reads in three groups instead of one list: history
  (`Undo`, `Redo`), then the plan (`Edit goal`, and `Delete step` when a step is
  picked), then the view (`Auto-layout`, `Fit to view`, the zoom stepper, the
  legend toggle). Its 22px stepper buttons are 24px now, the floor every other
  control in the file meets. A phone still hides the stepper below 560, where
  the canvas is pinched instead.
- `Approve` stays in the tab order while the step pane holds a sentence back,
  announces itself as unavailable, and answers a press with the reason instead
  of doing nothing. The reason lived in a `title` on a disabled button, which
  no keyboard could reach.

- The plan's `Start` and `Expected result` are no longer a band on the editor.
  The row cost 39px on every screen to restate what the first step already
  says, and its `Edit goal` button took you to the only place they could be
  changed. It now appears only while it is being edited: the overflow menu's
  `Edit goal` opens it, `Done` puts it away, and a plan with no goal still
  opens it on arrival. At 1280 the canvas starts at y=92 instead of 131 and is
  708px tall instead of 669.

- `Refresh` no longer shares a cluster with `Approve`. It was the rightmost
  control on the row, 71px past the primary, so the bar read as one sentence
  about what happens to the plan: "Approve, Refresh". The end group now holds
  only what changes the stored graph — `Save` while the plan differs from the
  host's copy, nothing when it does not — and Refresh sits with `Add step` and
  the menu button, where a view action belongs.
- Each row in the plan index names the plan its Delete removes. Every row's
  control was labelled `Delete`, so a screen reader heard the same word twice
  in one list and could not tell which plan a press would remove; it now reads
  `Delete: <plan>` (`Delete for good: <plan>` once armed).
- The 24px sweep opens two more screens: the plan index, where Delete sits
  inside a row, and the composer pill, which is the only way in from a
  conversation. Both pass and both are now measured on every run.
- The waiting badge no longer paints on a phone. Measured at 360 and 390 it
  overflowed its own lead and sat on `Add step` (the chip 18..111, the action
  group at 72 and 86); at 449 the lead had 72px for a 93px chip. Below 560 it
  leaves the screen with the key line, because its tooltip needs a pointer and
  its words repeat the primary beside it.
- The bar's badge says what a run is waiting for. `Running` sat 93px from a
  primary that read `Continue the run`, so one line answered "is this moving?"
  twice and the two answers disagreed. A run standing on a human gate now reads
  `Waiting for you` in the run's colour, with the step's name as its tooltip; a
  run the model owns still reads `Running`, and review keeps no badge.
- The goal row's labels sit on the line they name. `align-items:center` on the
  frame row centred a label across a value that wraps: measured at 390, the
  `Expected result` label sat ten pixels below its own first line, beside the
  second one. Baseline alignment puts it back, changes nothing at 1280, and
  costs no height (113px before and after).
- The goal row's second line is a line of text again, not a button by itself.
  The reserve that was meant to keep the one button beside the last field had
  been sized for the 51px `Close`; the read line's button is a 69px `Edit goal`,
  so the row wrapped anyway and measured 95px at 760 and 960 with the button
  alone on a third line. The read line's value now takes a zero basis and lets
  flexbox subtract the button: 67px at 760 and 960, 39px from 1024 up. The edit
  row, whose inputs are sized by `field-sizing`, keeps the reserve and its full
  text, and below 560 the button keeps its own line because sharing it takes a
  line off the sentence and saves nothing at 360.
- Delete left the toolbar for the overflow menu. It appeared there only once
  a step was selected, and because the group is anchored to the right edge its
  arrival slid `Add step` 60px left into the space Delete then occupied — one
  press could become the other. The bar no longer moves for a selection; the
  menu row says `Delete step` and carries the `Del` hint, and the key is
  unchanged.

- Hiding the legend moved from a cross on the panel to `Hide the legend` /
  `Show the legend` in the overflow menu. The cross only existed while the
  panel was unfolded, so dismissing a folded bar meant opening it first; the
  bar now carries the fold arrow and its grip, and the dead `.pg-legend-hide`
  styles are removed.

- **Approve asks before it leaves a typed sentence unsent.** The review band's
  box asks "What should change?", and Approve is the press that says nothing
  should: measured, a sentence typed there and then approved was neither sent nor
  mentioned, and the band closed over it. One press now turns the primary into
  `Approve without it`, naming the contradiction in the button and the tooltip;
  a second press spends the approval, and typing again withdraws the question.
  `Keep planning` is still the button that sends the sentence.
- **The goal row is finished by `Done`, not by `Close`.** Its one button
  toggles between `Edit goal` and the way back to the read line, and the way back
  said `Close` — 12px from the end of a row that belongs to the plan, one line
  above the toolbar and beside a dialog's own Close. Nothing it does closes
  anything: the row stays, the sentence comes back. Measured on a brand-new plan
  at 1280x800; the driver now holds the pair of labels and requires that no
  control in that row is announced as Close.
- A sheet that covers the canvas now takes the canvas out of the page while it
  is open. Tab used to stop on three covered controls (the clipped hint and the
  legend's two handles) and on the 800px canvas root before it ever reached the
  step drawn over them. The canvas is `inert` and its root drops to
  `tabindex="-1"` only while the sheet covers it; the split at 820x900 keeps
  every control reachable.
- **The stacked pane is capped by the canvas it leaves, not by a fraction.**
  `min(60%, 420px)` was chosen for one window shape: on the review route at
  900x860 it made the pane 381px for a 408px step, cutting the connect picker
  in half and adding 27px of scroll. It is now `min(calc(100% - 200px), 420px)`
  — the canvas keeps a 200px floor, the pane takes the rest — measured 409px
  with nothing hidden at the same window.
 Between
  561 and 960px the pane stacks under the canvas, which was fine at every
  height. It is not: at 900x800 the canvas gets 229px and the pane 346px with
  63px of the step under the fold, and at 760x700 189 and 286 with 123px hidden.
  The sheet a phone already had now also covers that band when the body is under
  830px tall — one `SHEET_QUERY` constant shared by the CSS and the
  pan-into-view effect — so the canvas keeps its full height and the open step
  gets all of it; 900px-wide sheets hold their text in a 560px column.
 Its four rows carried a
  56px column of chords — `Ctrl+Z`, `Ctrl+Shift+Z`, `0`, `L` — measured still printing
  at 390. Below 560px the chords go and the four labels stay; at 1280 they all return,
  and `aria-keyshortcuts` still names each key to a screen reader.
- **The `⋯` menu drops the zoom it can pinch.** Below 560px the menu also loses its
  fifth row — two 15% steps and a percentage readout — because a phone zooms the canvas
  it is looking at and `Fit to view` is still in the same menu. The menu measures 131px
  instead of 159px, four actions instead of six.
- **The way out of the sheet cannot be scrolled off it.** The sheet is 341px for 408px
  of step at 360, so the first page of scrolling took the identity row and its close
  button off the top (measured at y=254 in a sheet starting at 299). The row is sticky
  below 560px; after the same scroll the button sits at 310-334.
- **A phone shows the step as a sheet over the canvas, not as a split view.** At 390 the
  old split left the canvas 166px tall and the pane 252px with its own scrollbar, so the
  plan was a peek and the step was a peephole. The canvas now keeps its full height behind
  the sheet and the step fits in it; the 561-960 split and the 1280 column are unchanged.
- **The legend stops printing a keyboard guide on a screen with no keyboard.**
  Below 560px the folded panel was 218x82 with 200px of shortcut sentence in it,
  over a canvas 341px tall at 360; the key line leaves the screen and the panel is
  an 83x38 pill. The swatch rows still open from it.
- **The review band's answers no longer sit alone at the right of an empty line.**
  Below 940px the sentence takes its own line and Keep planning / Approve sit
  beside the note box they answer; below 560px the box and the answers each take
  the full width (180px each at 390, where they were 98 and 67px capsules at the
  right edge of a line nobody could see the start of).
- **The goal row no longer spends a line on one button.** Under 960 it wrapped
  to three lines with `Close` alone on the third; the row is 73px instead of 107px
  at 760, 449 and 390.
- **A plan with no goal is no longer asked for a decision.** The review band
  said the run was waiting for a verdict over a plan that had nothing to review,
  took a note no action could use, and offered Approve as its loudest control. It
  now names the missing goal and returns the decision once the goal is written.
- **The goal-drafting button waits for a step that says something.** A brand-new
  plan offered it over the placeholder sentence, where the only thing a press could
  do was fail.
- **Every control that opens something answers the pointer.** The two selects
  in the step pane and the legend's drag handle had a pointer or grab cursor and
  no hover state, so the only controls that behave differently from a box were the
  only ones that looked the same.
- **Keep planning waits for the sentence it sends.** Pressing the button with an
  empty box sent the host a rejection with no reason, while pressing Enter in the same
  box already refused; both now refuse, and the disabled button says what it wants.
- **The goal button says what pressing it does.** It is only ever on screen when the
  plan already states a goal, and it opens the two fields that change it, so it reads
  `Edit goal` rather than naming the thing it edits.
- **The pane's two disclosures look like the controls they are.** Their words and
  their caret were pushed to opposite ends of the pane, 196px apart, and neither row
  reacted to a pointer; the caret now sits beside its word and both rows answer a hover.
- **The pane's connections are one section.** The picker that adds a connection and the
  list of the ones already there were two blocks with two headings fifteen pixels apart; the
  picker is now the last row of the connections group, and its placeholder says what the
  press does instead of only naming a step.
- **The mode chip explains itself.** `Enforce` and `Advisory` are one word each
  for two different promises about what a gate does: one denies a tool outside
  the step's allowlist, the other records it and lets the run go on. The
  sentence now rides on the chip as its tooltip.

- **A phone toolbar keeps one row instead of dropping a single button onto a second one.**
  Below 560px the bar wrapped between two action groups, so the last control crowded onto
  a line of its own: measured at 449x700 the bar was 81px with `Refresh` alone, and at
  390x844 selecting a step added `Delete` and did it again. The groups dissolve into the
  wrap, the revision leaves the provenance line (the mode and `Unsaved changes` stay), and
  the title yields to 112px, or 64px with `Delete` present, keeping its full name in a
  tooltip. Measured 45px at 390, 449, 760 and 1280 in both states; the separator dots are
  painted between spans so a hidden fact cannot leave one behind.
  A breakpoint was the wrong answer for the rest of it: the 385px rule was measured on
  the review route, and a running plan carries a wider status word — measured, it wrapped
  at 400 and 420 while the review route held at 390, and the overlay's bar sits inside a
  dialog with less room than the window. The bar now never wraps, and below 560px the plan
  name is what gives ground, shrinking to whatever is left. Measured one 45px row at 360,
  390, 449, 560, 600, 700, 900 and 1280 on three routes, before and after a selection.
- **A stacked step pane opens on its edit box instead of its own title.** Under 960px the pane
  is capped at 44% of the body, which at 449x700 left it 169px of a 434px sheet: measured,
  the instruction box began at 661px and ended at 740px, so the one field the pane exists for
  sat under the fold and every control below it with it. The cap is now `min(60%, 420px)`,
  which puts the box inside the sheet at every width measured (231, 250, 309 and 322px) and
  still leaves the canvas 152px or more. A layout check pins it and failed on the old cap.
- **A folded legend carries one control, not two.** The fold arrow and the cross
  that removes the panel sat 20px apart in a 74px strip; the cross now appears
  only with the rows it closes.
- **The plan's goal reads as a sentence until you ask to change it.** The Start
  and Expected-result boxes were painted on every screen whether or not the plan
  already stated them; the row now shows what the plan says, and one `Goal`
  button opens the fields — which a plan with an empty goal still gets on
  arrival. The band went from 84px to 39px.

- The step pane said `More` where it opens a step's title, acceptance, allowed tools
  and note, so it now says `Step details`, and it folds with the triangle the legend
  already uses instead of its own `+` and `-`.

- **The editor called a step a node, on the same screen.** The toolbar read
  `Add node` above a pane that read `Edit this step`; the wire count said
  `{nodes} nodes, {edges} edges` beside a heading that said
  `Connection details`. Sixteen values said each word. Every value a person can
  read now says **step** and **connection** — 19 English and 21 Chinese
  replacements across the four tables, and the `client.surfaces.js` mirror — and
  `tests/vocabulary.mjs` fails on any value that drifts back. Host sentences
  about the document keep the word `node`.

- **The toolbar's left side stated the mode twice over and the saved state when
  there was nothing to say.** `Enforce` sat in a 54px bordered chip beside a
  59px `Running` chip — the same box for a setting and for the only word on the
  row that changes — and the provenance line spent 30px of its 86px printing
  `Saved` next to a Save button that only appears while the graph is dirty. The
  mode is plain text in the provenance line now, tinted only when it is
  `advisory` — as a `color-mix` toward the primary label, because the raw
  `state-warn-primary` measured 2.15:1 as 11px text on the light bar (4.95 light /
  9.68 dark after mixing); `Saved` is gone, `Unsaved changes` stays; `editor.saved` is gone
  from both tables. Lead 205.8px → 145.4px in review, 291.8px → 231.5px running.
  Refresh is the word rather than a `↻` glyph, since it was the last control in
  the bar with no visible label. `tests/bar-lead.mjs` (16 checks) holds it.

- **Each framing field asks for the room its own sentence needs.** `.pg-frame-field`
  was `flex:1 1 0` above 960px, so the start line and the expected result split
  the row evenly whatever they held — an even split that is correct for two
  headings and wrong for two sentences of different length. `Expected result`
  carries 90 characters against the start's 52. Measured as the px of text
  running past the field's own content box, above 960: **0px missing at 1600,
  19.7px at 1280, 192px at 1024** — the long sentence was being cut on an
  ordinary laptop by a rule that only ever looked at phones. One
  `@supports (field-sizing: content)` block makes each field as wide as its
  value, `min-width:12ch` keeps an empty one from collapsing to a caret, and
  `max-width:100%` stops a long one taking the row past the window; the row
  takes a second line rather than the text its ellipsis. Measured after at seven
  widths: 0px missing on both fields at 1600, 1280, 1152, 1024, 900 and 760,
  still one 39px row at 1152 and above, 73px at 1024, 107px at 760. The
  drafting button no longer lands alone against the left edge when the row
  wraps: `margin-left:auto` spends the free space before it, measured 12px of
  right margin at all seven widths.

- The side pane no longer takes a 336px column until there is something to put
  in it, so the canvas is the whole window: measured at 1280x800, 1103px became
  1280px, and a six-step plan fits without pressing **Fit to view**. Releasing
  the column exposed a real defect — the auto-fit was a `ResizeObserver` on the
  viewport, so the first click shrank the plan under the pointer from 0.7228 to
  0.55. It is a window `resize` listener now.

### Removed

- The read-only goal line and its CSS (`pg-frame-value`, the `:has()` sizing
  that hung off it, and the three rules that only made sense for a wrapped
  span). Both fields are edits now, so the row has one shape instead of two.

- **The panes carried their own Delete, so one screen showed three.** The node
  pane and the edge pane each painted a Delete one row under the fields, and the
  toolbar painted one too — in `view=node` two of them were on screen at once,
  at `y=94` and `y=894`, both calling the same handler. The panes keep none; the
  toolbar owns the action on every view. The `Right-click a step to change its
  kind.` title that had been sitting on the pane's Delete button now sits on the
  card, which is the thing a right-click actually hits.

### Fixed
- The host's English counted in a bracketed plural — `1 problem(s). Fix them` on a turn card,
  `1 graph(s) in` for one attached plan, `1 nodes` for a one-step row. `countNoun` and
  `invalidHeadline` in `lib/graph.js` now choose the singular, the client's four refusal
  builders read a new `error.PLAN_GRAPH_INVALID_ONE` partner, and `tests/plural-forms.mjs`
  keeps any `(s)` out of the host's sentences.

- Counts had no singular form. A plan with one step listed `1 steps, 0
  connections` in the overlay and `1 steps` on the turn card. Each count now
  picks a singular key when it is one (`editor.stepCountOne`,
  `editor.connectionCountOne`, `card.nodeCountOne`).

- The legend's shortcut line broke inside a chord: at 1280px one line ended
  `+ −` and the next began `zoom`. Each pair is its own nowrap chip now, so the
  line can only break between pairs.

- The review band told a run holding at step four that it had not started. The
  sentence was printed whenever a goal was stated and never read `run.cursor`.
- The bar was spending 80px of a phone's width on an empty spacer while the
  plan's name was cut from 145px to 80. The spacer leaves the row below 560,
  where there is no free space to distribute; the review route at 360 now
  shows the whole name. The check pins the spacer at zero rather than trusting
  the outcome.
- The plan name on a phone. The bar kept one row by squeezing the name first:
  15px of the 145px it holds at 390 on a run waiting on a human gate, with
  the full text in a `title` no touch screen shows. The spacer stopped taking
  the free space and the saved/unsaved line left the phone bar; the name now
  gets what is going.
- The goal row carried a `frame-open` half that could never be painted: the row
  renders only while the edit is open, so the toggle's closed state did not exist.
  The half is deleted, and the button always says `Done`.
- The step pane's wire rows were painted on every node with an edge and pressed
  by nothing: the driver selected wires on the canvas. One is pressed now, and the
  pane answers with that wire's connection details.
- **The README put the decision in the toolbar, where it has not been since the
  review row took it.** The stage table, the toolbar paragraph and the "three
  homes for Approve" sentence all described the older screen; `client.canvas.js`
  renders `approve` and `keep-planning` inside `.pg-review-actions` and the
  toolbar below it holds only `Save` and `Continue the run`.
- **The Use section promised an overlay that never opened.** It said typing
  `/graphy` opens the editor on the list of graphs; the command only turns the
  mode on and prints its forms, and the editor raises itself when a plan arrives
  waiting for a decision. `lib/panel.js`'s own header also called the seam seven
  methods while it declares eleven.
- **The empty state named a mode it never said where to turn on.** It now says
  what a plan is and points at the composer, in both languages.
- **The drag-to-connect sentence left the fold.** It was the only place the
  canvas said a wire can be drawn, and it was hidden with the swatch rows.
- **The armed delete in the plan index has a Cancel.** A question with one
  answer is not a question; the row now offers the other one without leaving
  the list.
- **Every cross on a screen said "Close".** The pane's, the notice's and the
  dialog's were one word apart from each other; each now names what it closes.
 **Three controls in the connection pane were all labelled "Condition".**
  The kind, the tier and the file path shared one word, so the pane never said
  which control was which; they are now Kind, Checked by, Host check, File path
  and What must be true, and `editor.condition` — unreferenced once relabelled —
  is deleted rather than left in the dictionaries.
- **The pane lost a typed sentence on every selection change.** The instruction
  box held its text locally and the pane unmounts when the selection moves, so
  the text was gone on return with no word said; the unmount cleanup told the
  canvas the box was clean. The canvas now holds the text, the pane reads it
  back on mount, and the pane's `×` and `Refresh` refuse to close or reload
  over it (`Save the step you are editing first.`) until it is submitted or
  reverted. Deleting a step drops the text held for it.

- The overflow menu painted two zoom buttons that its own arrow keys stepped over.
  They carried no `role="menuitem"`, so the menu reported six items while painting
  eight, a screen reader never heard the stepper, and `ArrowDown` went from Fit to
  view straight to the legend. Both carry the role now, and the walk is checked.
- The browser driver could crash at start-up: it read Chrome's
  `DevToolsActivePort` the moment the file appeared, and on Windows that read
  lands mid-write and throws `EBUSY`. It waits a turn now.

- The toolbar overflowed a phone: measured at 390 with a step added the row was
  393px against a 390px viewport, and with the discard armed it was 563px, so
  the question and its own answer sat off the edge. The row now breaks where it
  must, the plan name shrinks before anything else, and the revision leaves the
  narrow row.

- A refusal was announced as **"Something went wrong."** The banner prefixed the
  generic failure sentence to every plain notice, so a press the app handled
  exactly as designed read as a crash. A refusal is its own kind now: warn
  coloured, `role="status"`, and the sentence is the whole message.

- At 390px the second goal field drew 96px of input, because the row let it
  share a line with `Done` and the button took its width first. It asks for a
  240px basis now and takes a full row below 560: 338px and 286px of field at
  390, with each label one pixel off its own field.
- The sheet check that proves the way out cannot be scrolled off had stopped
  proving anything: with the goal band gone the 472px sheet had room for a
  408px step, so it scrolled 0px. It opens the step's details first now (167px
  of scroll) and still finds the close row inside the sheet.

- `Keep planning` can be reached by keyboard while it waits for a sentence. It
  was `disabled` until the note box had text, and a disabled button is not in the
  tab order, so the sentence explaining why was reachable only with a mouse. It
  now carries `aria-disabled` (focusable, announced as unavailable) and answers a
  press: focus moves to the note box when the sentence is missing, and the banner
  names the unsaved pane when that is what holds the plan back.
- **The demo opened a plan nobody asked for.** `New plan` submitted a draft, and
  the fixture answered the load of the id it returned with the seven-step graph it
  already held, so the editor opened a different plan than the one just made. The
  fixture keeps what it was handed, and the check that covers the press now asserts
  which plan opened, not merely that a canvas appeared.

- `Edit goal` opened two empty fields and left the caret on the button, and
  hiding the legend took away the panel without giving focus to the pill that
  brings it back. The goal form now focuses its first field, and the legend
  hands focus over in both directions.

- `Delete` and `Keep planning` took their own control away and left the caret on
  the document. Delete emptied the selection its button exists for; Keep
  planning cleared the box its button waits on, and a disabled button cannot
  hold focus. Delete now returns focus to the canvas (so the arrow keys still
  move between steps) and Keep planning puts the caret in the emptied note box.
- **A goal longer than two lines lost its tail on a phone.** Below 560 the read line clamped
  each sentence to two lines: with a 264-character start, 90px of sentence was painted into a
  36px box and the rest was gone, with no ellipsis and no hover to fetch it — and the check
  that watches for cut text could not see it, because a clamped box reports no overflow. The
  line wraps at that width now (185px at 390 and 360, unchanged 39px on a desktop), and the
  check types a long goal through the row and reads it back.
- **A plan decision could drop what the pane was holding.** Approve sends the document, and a
  step's instruction box keeps its text locally until it is committed: with a sentence typed
  into a step, approving sent a document that did not contain it, without a word. Approve and
  Keep planning now wait while any box holds text back, and say why in their `title`. A
  disabled primary also drops its brand fill, so it reads as waiting instead of as the loudest
  control on the row.
- **The overlay dialog no longer spends a phone's width on its own margin.** It was 88px
  narrower than the window at every size; at 360 that left a 272px dialog inside 40px of
  scrim padding, so the canvas lost 72px and the plan name shrank to nothing. The margin is
  now `clamp(16px, 5.5vw, 88px)` — the same 88px on a wide window, 16 on a phone — and the
  width only ever grows with the window.
- The turn card's one button was smaller than every other control in the
  product. `Open` measured **47 by 22** while the target-size sweep held five
  screens to 24: the card inside the conversation was simply not one of the
  screens the sweep opened, so the rule never reached it. It draws a 24px button
  now, the sweep walks that route too, and the sweep's selector covers links,
  selects, textareas and every input that is not hidden instead of buttons and
  two input types.
- The read-only card above the pane's fields repeated them. With **Step
  details** open it printed the acceptance sentence, the note and the tools that
  the editable boxes right below it already held, so the same sentence appeared
  twice in fifty pixels. While the fields are open the card now keeps the name
  of the step and the close control and prints nothing else (99px -> 44px at
  1280x800, and the whole pane 719px -> 680px at 449x700).
- The step pane could not be put down without leaving the editor. At 1280x800 it
  took 301px of the window and two cards of the plan sat off the right edge, and
  the only keyboard way out was `Escape` with focus on the canvas, which closed
  the whole editor rather than the pane. The pane now carries a **×** at the end
  of its name row, and `Escape` pressed inside the pane puts the pane down; from
  the canvas it still closes the editor, which is the documented contract two
  existing checks enforce. The tooltip sentence now says both behaviours.
  chip, **Task** as its title and `task` as its id, and the second one of a kind
  became "Task 2". The name now comes from the dictionary (`editor.newStep`), so it
  says what it is and the id is derived from a name a person chose.
- A brand-new plan was seeded in English in every language: `blankDraft()` filled in
  `Untitled plan`, `First step` and `Describe what happens in this step.` as literals.
  The launcher now passes `editor.untitledPlan`, `editor.newStep` and
  `editor.newStepInstruction`.
- Selecting a step could hide it. The pane mounts on the pick and takes its
  width out of the canvas in the same frame, so the step just clicked stayed
  behind it — measured `61`px of the selected card behind the pane on the
  seven-step fixture and `23`px on `release-gate`. The view now pans by the
  distance needed to bring that card fully in, and never rescales.

- The step pane's instruction box now saves on `Control+Enter` or `Command+Enter`,
  which the AI phrase box beside it had always answered and announced to nobody; the
  box, the Submit button and the AI button all announce it now.

- **Enter in an empty feedback box spent the decision.** The review note rejects the
  plan with its line on Enter, and nothing checked that there was a line: a press on a
  focused empty box answered the host with `reject ""` and sent the plan back with no
  reason. Enter now does nothing until there is something to send. Pressing Keep
  planning still rejects without a note.

- **A port was a smaller target the further out you looked, and a wire starts there.**
  The out-port is a 12px dot in world units, so the area a drag could start on was 9px
  of screen at the default zoom and 6px three steps out. A transparent ring written as
  `16px / var(--pg-scale)` keeps the grab area at 16 screen pixels; the dot itself is
  unchanged. Measured with `elementFromPoint`: 15px then 17px, against 7px then 7px
  before.

- **A wire was harder to press the further out you looked.** The hit path over each
  edge is a transparent 14px stroke, and 14px was in world units, so the band a press
  could land in shrank with the zoom: measured with `elementFromPoint`, 9px of screen
  at the default zoom and 7px after two steps out. `vector-effect: non-scaling-stroke`
  keeps the band at 14 screen px, and a new check measures the band at two zooms and
  requires it not to move.

- **The error note offered a retry that could only repeat itself.** When a plan graph is
  gone the overlay said so and offered `Try again`; pressing it reissued the same two host
  calls and painted the same refusal, detail line and buttons back, byte for byte. A
  transient failure gets a retry; a file that is gone does not, because reading it again
  cannot answer anything else. The empty list keeps its retry, and the check pins both
  halves so the rule cannot be satisfied by deleting every retry.

- **A run status was printed twice on the overlay, and three of the six were
  unreadable.** The editor heading carried the run status as a chip and the
  canvas bar 83px below carried the same one, in a heading whose written rule is
  to say only what the screen does not already say. And measured raw at 11px on
  its own background, `blocked` was 2.15:1 on white, `completed` 2.28:1, and the
  failed red exactly 4.5:1 light / 4.24:1 on the dark canvas — the three
  statuses a reader most needs. The chip is gone from the heading, and every
  state colour on a chip is a 60 percent mix toward the primary label now, the
  same mix the kind dots use: 4.95, 5.18 and 8.94:1 light, 11.24, 10.71 and
  8.66:1 dark.

- **The contrast check could not read a third of the screen.** It parsed `rgb()`
  only, and `color-mix` resolves to `color(srgb r g b)` with channels in 0–1, so
  mixed colours came back `null` and the row was skipped rather than failing.
  With the parser fixed, **117 runs of text across the eight measured screens**
  turned out never to have been measured, including the whole dim-text scale.
  An unreadable colour is a failure now, not a skip — which is what found the
  three chips.

- **Each row's loudest object was the one you did not have to press.** Three
  rows, one cause: a border outranks plain text, so whatever carried the border
  read as the point of the row. In the review band the note box was 823px of
  bordered box while the sentence it answers was 242px of text set `flex:none`;
  the sentence takes the row (`flex:1 1 auto`) and the box is an aside
  (`flex:0 1 340px`) — measured 705px beside 360px, band still 47px. In the
  framing row `Draft start and result` was 131px of solid border between two
  transparent inputs of 524px and 473px, a helper drawn as the row's submit; it
  is a borderless dim label that regains its border on hover. In the node pane
  `Connect` was 65px of disabled button the instant a step was selected, because
  a `<select>` starts on its placeholder; it appears with the pick that makes it
  possible, which is the rule the rest of this pass follows.
  The `Draft` fix was wrong twice: its rule sat 33 lines above `.pg-btn`, an
  equal-specificity rule loses to source order, and a probe reading
  `hasRule: true` reported success while the computed `borderColor` stayed
  `rgba(0, 0, 0, 0.1)`. The block moved after `.pg-btn--primary` and the value
  went to `rgba(0, 0, 0, 0)`.

- **Approve was the one press that skipped the check.** Measured on
  `release-gate-review`: press **Add node** and the document grows a step with
  no instruction. **Save** on that document answers `The plan has 2 problem(s).`
  and sends nothing. **Approve** on the *same* document called `onApprove` with
  all seven nodes and painted `Approved.` — the editor told a person their plan
  was accepted while its own banner said it was not savable, and `onApprove`
  saves before it approves, so the host would have refused it and returned a
  raw error instead of the bulleted list. Both presses run `validateGraph` now.
  `onApprove` was already `async`, so the guard is synchronous and costs no
  round trip. The sentence also stopped naming the Save button: the plan has
  problems whether you save it or approve it, and `{count} more not shown. Fix
  these first and press Save again.` was wrong on the Approve path for the same
  reason. `PLAN_GRAPH_INVALID` reads `The plan has {count} problem(s). Fix them,
  then save or approve it.` in all four locale tables, in the three host
  builders (`lib/graph.js`, `lib/panel.js`, `lib/tools.js`) and in
  `docs/protocol.md`, which documents the sentence.

- **A refusal and a success wore the same grey, and the refusal was cut off.**
  The framing row's note rendered `className: 'pg-frame-note'` whatever the
  outcome, so a stale-revision refusal and `Applied. Undo reverts it.` measured
  the identical `rgb(129,133,140)`; `.pg-frame-note--error` had been declared in
  that stylesheet and never applied to anything. The note is `{kind, message}`
  and picks `--ok` or `--error` now. It also no longer carries
  `max-width:22ch; white-space:nowrap`: the refusal is 80 characters and that
  cap showed 35% of it — `Revision 4 is no longer c...` — at every width from
  390 to 1600. It takes a full line and the row wraps to give it one.

- **A run that could not start said the plan did not exist.** `startRun` derived
  the start with `startNodeId`, which answers `null` both when a plan has *no*
  step without an incoming edge and when it has *several*. The refusal it
  returned in that case was `PLAN_GRAPH_NOT_FOUND`, whose sentence is `No plan
  graph "g" in .dsh/plan-graph. Nothing was changed.` — so a reader whose plan
  was a cycle, or had two roots, or was empty, was told the file was missing
  while the engine had just finished reading it. Only a graph that already
  passed `§11` reaches that branch, but a hand-edited file or a write from
  another session can, and the sentence sent them looking for the wrong thing.

  `PLAN_GRAPH_NO_START` is now its own code with three sentences chosen by its
  `details`, because the three shapes need three different fixes: no steps at
  all, every step caught in a loop, or several roots (which the message names).
  `startNodeId` is expressed in terms of a new `startRoots`, so the two
  derivations cannot disagree about what a start is. `tests/start-node.mjs`
  covers all five shapes and asserts the refusal never mentions a missing file;
  reverting the refusal alone fails nine of those checks.

- **A wire's label was painted under the card it crossed.** The plates were
  drawn inside the wire `<svg>`, which paints before `.pg-world`, so any plate
  whose midpoint landed on a card was covered by it. On the release gate the
  `ship without a smoke` plate — the predicate that sends the run back — was
  100% covered and unreadable. They now live in a second `<svg>` after the
  cards. The wires stay below on purpose: a line lifted over a card would strike
  through the title it connects. The remaining cost is one character's corner,
  7.4 x 2.0px of real ink.

- **A refusal listed eight problems and silently dropped the rest.** The
  validation banner renders a `<ul>`, and that list was `slice(0, 8)` with
  nothing after it. Measured by pressing **Add node** twelve times on
  `release-gate-review` and then **Save**: thirteen problems, eight listed,
  and no sign that five existed. Fix those eight, press Save again, and the
  same sentence returns with five problems nobody had mentioned — one round
  trip per batch, and no way to learn the total. The list is still capped at
  eight, because the banner has room for about that many before it starts
  pushing the plan off screen, but the cap now says what it stands for:
  `5 more not shown. Fix these first and press Save again.`

  Two more things were wrong in the same sentence. The client said `{count}
  problems` where the host writes `problem(s)` in all four of its own
  builders (`lib/graph.js`, `lib/panel.js`, `lib/tools.js`) and in the
  contract at `docs/protocol.md:835` — the editor was the only place that
  disagreed, so a refusal quoted back from the host and a refusal raised here
  read differently. And the demo's `card=broken` stub carried the same
  `problems` wording, which is why the test that asserted on it stayed green
  while both the fixture and the screen were wrong in the same direction.

- **The dialog heading repeated the plan title the canvas already prints.** At
  1280x800 the header subtitle and `.pg-bar-title` 39px below it both read
  `Release the console gate`. The heading prints the directory the plans live in
  now, which nothing else on the screen says.

- **The plan index was a window-sized dialog around two rows, with rows wider
  than the list they sat in.** Measured at 1280x800: 730px of dialog for 190px
  of content, 506px blank under the buttons, because the shell's height exists
  for the canvas and the index inherited it. And `.pgx-row` at `width:100%` in
  content-box was 784px inside a 760px list, overflowing the panel at every
  width below 900. It was sized for the canvas too, so the same 760px list sat
  in a 1514px panel with 377px of empty panel on each side; `fit-content`
  collapses the list to 322px. The shell takes a `compact` prop now — the list
  is as tall as its list and only as wide as 792px, the list's 760 maximum plus
  the scroll padding — and the row is `border-box`. Measured after: 794x241 for
  241px of content, row and list both 760px, no sideways scroll at any width
  from 420 to 1600.

- **The two disclosures in the node pane were drawn two different ways.** They
  sit one above the other at the same rank doing the same thing, and only
  `Expand with AI` was a bordered box: 42px tall in a 1px border at 13px bold,
  against `More` at 28px, no border, 11px in the secondary colour. Both are
  bare rows now, and a clickthrough check compares them field by field.

- **The start and the expected result were unreadable in their own fields.**
  The framing row split the leftover width evenly between its two text inputs
  and the `Draft start and result` button, so the longest values were cut off
  by the field that held them: measured fraction visible, at 1280 93% for the
  expected result, at 760 73% and 38%, and at 390 the start **14%** and the
  expected result under two characters. Below 960px each field takes the whole
  row now; at 390 they show 96% and 53%, and above 960 nothing changed because
  the row already fits. A new clickthrough check measures it.

- A notice could not be dismissed and moved the plan out from under the next click. `Save`,
  `Approve` and the controls beside them painted their answer between the toolbar and the
  canvas, so the graph moved down by the height of the sentence — measured 69px on a refused
  save — and stayed there until another action moved it again. Notices now float over the top of
  the canvas (`.pg-notices`, `max-height:60%`), a problem is announced as `role="alert"` rather
  than `status`, and every notice carries a 24×24 dismiss control.

- A menu did not look like a menu. The pane's selects share `appearance: none` with the text
  inputs beside them, which also removes the browser's arrow, so the connection pane's only
  control and the step pane's connect field both read as plain boxes. They now draw the arrow
  themselves, in the theme's dim colour, without intercepting the press.

## [0.2.0] - 2026-12-09

### Added

- **CI, because the README was already promising it.** The demo section said a
  broken canvas "fails CI instead of shipping a picture of nothing", and there
  was no CI — a sentence about a pipeline that did not exist. `.github/workflows/
  verify.yml` now runs the same commands the README tells you to run: the test
  suite, `readme-counts`, the colour gate, the demo with `--self-test`, and the
  click-through. Deliberately thin, because a workflow that checks something
  different from the documented commands is a second source of truth.

  Two things had to move for it to work on a real runner. The screenshot diff was
  dropped: the committed PNGs were captured on Windows and the runner is Linux,
  where text antialiasing differs, so `git diff --exit-code` would have failed on
  a perfectly good build — the step that already proves every route painted is
  the honest one. And `scripts/lib/browser.mjs` gained `CHROME_FLAGS`, an escape
  hatch for containers that run as root, plus three more Linux install paths
  (`google-chrome-stable`, `/opt/google/chrome/chrome`, `/snap/bin/chromium`).
  `tests/chrome-flags.mjs` holds both: the spread's position in the argument
  list, the whitespace parsing, that no `--no-sandbox` became a default, and that
  `CHROME_PATH` is still consulted first.

- **The demo's route count, the README's own numbers, and a dated report —
  measured.**
  `tests/readme-counts.mjs` already held the Layout table, the locale counts and
  the "85 controls" sentences. It did not hold the demo's route count, and it did
  not hold the verification report at all. So `npm run demo # 14 screenshots` was
  a sentence with nothing behind it, and `docs/verification.md` was still
  introducing itself as a live status board for a tree with 12 commits and 26
  tracked files. Both are guarded now: the route count is read out of the driver's
  own `ROUTES` table and must appear, the same number, in the command block and in
  the prose; and the report must keep the section that says what it is *not*, with
  its dated framing intact. Four new checks, each proved red by reintroducing the
  rot it exists to catch.

- **The connection picker explains the ceiling instead of disappearing.** At
  160 connections the field vanished from the node pane, which is the same
  defect the Add-node button had — the action becomes impossible and nothing
  says why. It now prints the sentence the banner already carries, and the
  pane's two ceiling checks are pinned by `tests/node-pane.mjs`. A one-step
  plan still shows nothing, because "you have reached 160 connections" is a lie
  about a graph with none.

- **A guard on the fresh-clone note, after finding it wrong.** The README said
  "46 tests passed and the Cordis one skipped" while `tests/` held 53 files;
  re-measured against a real clone of the pushed branch, the true figure was 52
  of 53. The sentence now states the number of test files and names the one that
  skips, because the exact count depends on whether an optional package is
  installed. `tests/readme-counts.mjs` reads both halves from disk, and also
  asserts that `tests/inject.mjs` still has the `exit(77)` branch the sentence
  describes — otherwise the note would go on describing a skip that no longer
  exists.

- **§17.2 in the protocol: the three refusals the editor raises without asking
  the host.** `PLAN_GRAPH_TOO_MANY_NODES`, `PLAN_GRAPH_TOO_MANY_EDGES` and
  `PLAN_GRAPH_DECIDE_NEEDS_BRANCHES` carry the same prefix and the same
  locale keys as the seventeen engine codes, and none of them appeared in the
  document. `tests/refusal-text.mjs` now reads the canvas's `setNotice` calls
  and holds both directions: nothing raised is undocumented, nothing
  documented is unraised, and no code sits in both tables.

- **A check that reaches a connection with the arrow keys, and proves it by deleting one.**
- `ConnectField` in the node pane: a picker and a Connect button that make an
  edge without a drag, and a sentence instead of a dead row when there is
  nothing left to connect to.
  `scripts/clickthrough.mjs` presses past the last step, reads the option the caret landed on out
  of the accessibility tree, checks its name carries no unfilled placeholder, asserts the pane that
  opens is not headed "Node details", and deletes the connection with `Delete`. Proved red twice:
  dropping the connections from the ring fails on `<DIV>, not a connection`; keeping them in the
  ring but stripping `role="option"` fails on `expected "option", got null`.

- **A test that reads recorded CDP events, because the harness has to be right when nothing else
  is.** `requestProblems()` in `scripts/lib/browser.mjs` is pure for that reason, and
  `tests/harness-requests.mjs` holds it to eleven cases: a chunk that never loaded, a 404, a 200,
  the favicon, a favicon-shaped name that is not the favicon, a navigation's own cancel, a failed
  image, a failed stylesheet, and an empty page. Each of the five guards was disabled in turn to
  confirm the matching case goes red.

- **A check that measures the focus ring instead of trusting it.** `clickthrough` turns on
  focus emulation and walks every tab stop, reading the computed outline back from the page, so a
  control that swallows the caret without painting anything fails a test instead of shipping.

- **A check that reads the accessibility tree, not the attributes.** `clickthrough`'s
  `axActive` resolves `aria-activedescendant` through `Accessibility.getFullAXTree` and
  names the option it points at, so a card the browser does not treat as an option, or an
  id that does not resolve, fails instead of passing on the attribute alone.

- **A check that presses the legend's fold, the one control nothing had pressed.**
  The disclosure shipped with the toolbar simplification and `legend-toggle` was
  not in any check: the legend's own test covered hiding, showing and dragging,
  and none of those touches the fold. It pins the folded default, the height the
  rows take when opened, and that the shortcut line stays outside the disclosure
  in both directions. Proved red by reopening the dictionary by default and,
  separately, by folding the key line with it.

- **A check that every control is big enough to hit.** `scripts/clickthrough.mjs`'s
  `targets` group holds five screens to WCAG 2.2 SC 2.5.8 in the live layout, both
  halves of the rule: the 24px minimum and the spacing exemption. It skips disabled
  controls, because a control that cannot be pressed is not an unreachable target.

- **A test that types every `/graphy` subcommand.** `tests/command-verbs.mjs` drives
  `open`, `list`, `status` and `off --force` the way a person does — raw input strings,
  a real session, a real store — and pins what each says. Four of the five verbs had no
  test at all before it.

- **A test that holds the colour claim in the architecture notes to the stylesheets.**
  `tests/colours.mjs` counts the `--dsw-alias-*` tokens the client actually uses, lists the
  four local custom properties, and walks every local value — transitively, so a local that
  names another local still resolves — to a theme alias. It also reads the document and fails
  when the number it quotes drifts from the code, which is how the false clause above was
  found and how it stays found.

- **A test that every string in the dictionary is reachable.** `tests/locale-usage.mjs`
  classifies all 151 keys by the evidence that something shows them: a literal use, a
  concatenated family (`t('nodeKind.' + kind)`), or the DSH plugin-manager detail page
  reading `meta.title` from the JSON. It fails on a key nothing names, on the two tables
  disagreeing, and on the classifier itself going blind — a scan that finds no literal
  uses or no concatenations fails rather than reporting every key dead.
- **A test that holds the announcements to the handler.** `tests/shortcuts.mjs`
  reads `client.canvas.js` in both directions: every `aria-keyshortcuts` value
  must match a branch the key handler really has, and every key a person can
  reach only by keyboard must be announced somewhere. It also pins the
  `editor.keyboard` sentence to the shortcuts it claims to describe, refuses a
  `keyshortcut` on a card, and requires the element carrying a key to be one
  with a `data-pg` hook. Proved red four ways: announcing `Control+G`, dropping
  `L`, putting `Enter` back on the cards, and restoring the stale sentence.

- **A test for the README's own line counts.** The Layout table states how long
  thirteen files are and nothing had ever counted one; six had already drifted
  (`lib/store.js` 566 → 631, `lib/panel.js` 658 → 710, `client.js` 1978 → 2085,
  `client.canvas.js` 3502 → 3599, `client.inspector.js` 750 → 787,
  `client.locale.js` 420 → 423) and the locale row claimed 167 strings where
  both files carry 164. `tests/readme-counts.mjs` fails on a missing file, a
  count that disagrees, a row that disappeared, and a locale row that does not
  match the strings actually in the two JSON files.

- **Every advertised validation code can now actually be provoked.** `docs/protocol.md` §11 is a
  table of 22 problem codes, and `docs/verification.md` claimed each had been "triggered with a
  crafted fixture" — a claim nothing in the suite could rerun, so it rested on a session the reader
  had to take on trust. `tests/problem-codes.mjs` does the two halves the claim was made of: it
  compares the table to the `push()` literals inside `lib/graph.js` **in both directions** (a
  documented code that can never fire and a live code nobody documented both fail), and then hands
  `validateGraph()` a graph that is wrong in exactly one way for each of the 22. Fifteen are
  provoked by an otherwise-valid graph, so the code fires *because* of the single edit; the file
  records why the other seven cannot be described that way rather than quietly dropping them. Two
  guards prove it bites: neutering the node-id `duplicate_id` branch reads `codes provoked 21 / 22`,
  and a `push()` no section documents fails the reverse comparison by name.

- **The limits table is compared to the constants that enforce it.** §18 lists eight numbers; the
  engine keeps them in `LIMIT_SPECS` (`maxNodes` 80/200, `maxEdges` 160/400, `maxRunSeq` 400/2000,
  `revisionHistory` 20/100) and four loose constants (`MAX_OPS` 40, `MAX_JUDGEMENTS` 8,
  `MAX_OPTIONS` 8, `MAX_VIOLATIONS_PER_STEP` 20). A number in a document goes stale silently: the
  code keeps clamping and the table keeps promising something else, and the only person who finds
  out is the one who typed the config value in the middle. `tests/shapes.mjs` now parses the eight
  rows out of the document and compares each to its constant. Editing the node ceiling to 201 turns
  it red.

- **The chunks' own copies of the two vocabularies are now held to the engine's.** `client.canvas.js`
  and `client.inspector.js` each carry a private `NODE_KINDS` / `EDGE_KINDS` because the chunks cannot
  import from each other, and nothing compared them to `lib/graph.js`. A copy that loses a value is
  quiet: the inspector's edge dropdown would simply stop offering `option`, and an existing option
  edge opened in it would be rewritten to a kind the engine does accept — no error, no refusal, just
  a different graph. `tests/kinds.mjs` now parses all three lists out of the chunk sources and fails
  when one differs from the engine's.

- **Every value an enum can take now has a sentence, and the list comes from the engine.**
  The client chunks build these keys by concatenation — `t('nodeKind.' + node.kind)`,
  `t('runStatus.' + runStatus)`, `t('mode.' + props.mode)` — so a kind, a status or a mode with no
  entry in the dictionary paints `nodeKind.<new>` at the user and no existing check notices: the
  parity test compares the two tables to each other, not to the vocabularies that feed them.
  `tests/locale-parity.mjs` now imports `NODE_KINDS`, `EDGE_KINDS`, `RUN_STATUSES` and `MODES` from
  `lib/graph.js`, reads `NODE_STATES` out of `client.canvas.js`, and fails when any value has no
  English or no Chinese sentence. It prints what it covered (`nodeKind=5 edgeKind=5 runStatus=6
  mode=2 nodeState=5`) so the guard cannot pass by reading an empty list. Deleting one Chinese
  sentence turns it red.

- **The error-code table in the protocol was missing two of the seventeen codes.**
  `docs/protocol.md` §17.1 listed fifteen. `PLAN_GRAPH_NO_MODEL` — the code every one of the
  inspector's small model calls returns when it cannot answer — and `PLAN_GRAPH_RUN_ACTIVE` — what
  `discard` says over a graph that is still running — were added to the engine afterwards and never
  reached the table, so the document a reader consults to find out what a refusal means did not list
  the two they were most likely to hit. Both are rows now, with their messages; the `details`
  paragraph gained `RUN_ACTIVE`, `NO_SESSION` (which takes none) and `NO_MODEL` (whose six `reason`
  values each carry a different sentence, and which the document now explains rather than merely
  naming). `tests/refusal-text.mjs` compares the table to `lib/graph.js` in both directions and
  renders all seventeen codes from one set of details, failing on any that leaves a placeholder,
  prints `undefined` or `NaN`, or comes back empty.

- **A refusal reached the screen as a template, braces and all.** The canvas and the pane each
  built their own `t('error.' + code)` inside a `.catch` and called the locale formatter with no
  values. A formatter given nothing to substitute returns the template untouched, so a stale
  revision read "Revision {revision} is no longer current." — braces, on screen, at the one moment
  the text has to carry facts. Both go through one `refusalText` helper now, which fills the values
  from the host's `details` (including `count`, which on an invalid graph is the length of
  `details.problems` rather than a field of its own), falls back to the host's own sentence when
  the table has no entry for the code, and never paints the key. `tests/refusal-text.mjs` holds the
  three copies of the helper to each other, since the chunks cannot share code, and the
  click-through presses Draft start against a refusing host and reads the sentence beside the
  button. The overlay had a third variant of the same bug: it filled `{revision}` with the number
  the tab was on — the stale one — so a stale-revision refusal named the out-of-date revision as
  though it were the current one, contradicting the detail line underneath it. The canvas banner
  was a fourth: it fell back to `doc.revision`, which is the same stale number. All four spellings
  are one helper now, and `tests/refusal-text.mjs` fails if any surface starts building an error
  key of its own again.

- **The plan list could report a revision the file no longer had.** `index.json` is a cache, and
  `list()` trusted it whenever its entry count matched the files beside it — which is exactly the
  state a crash leaves, because §19 orders a write as graph file first, index second. Measured: the
  picker answered `r1` while the file held `r2`, and went on doing so for every later call. It now
  also rebuilds when a graph file is newer than the index, or when a tied timestamp hides a
  different summary; a tie that agrees is left alone. One `stat` per graph, issued together:
  1.56 ms for `list()` over 50 graphs.

- **An abandoned `*.json.tmp` sat in the storage directory forever.** `atomicWrite` unlinks its own
  temp on any failure it sees, so a survivor means the process died mid-write. Files older than a
  minute are swept; younger ones may be another session's live write and are left alone.

- **The half of the atomic write that protects your plan had never been observed.** §19 promises
  that a rename which does not happen leaves the old file in place, and every test in the suite
  only ever made writes that succeeded — a rename that never happens is invisible to a test that
  reads back what it just wrote. `tests/write-refused.mjs` makes the target read-only, which is a
  real refusal of the same shape as a full disk, and holds the store to it: the exception
  propagates instead of being swallowed, the old bytes stay on disk, the refused revision never
  appears, the temp file is gone, the plan is still readable and still listed at the revision on
  disk, and the next write after the cause is gone lands. It asks the filesystem whether the
  refusal can be provoked before trusting the answer, so it cannot pass by skipping on a mount
  that ignores the read-only bit.

- **§2's five enums are now compared to the five arrays the engine exports.** The protocol writes
  `NodeKind`, `EdgeKind`, `Outcome`, `RunStatus` and `Mode` out as prose; nothing read them back, so
  the two could have drifted apart silently — and `Outcome` is the likeliest place to notice, since
  the engine spells it `abort` while `RunStatus` next to it ends `aborted`. All five agreed when this
  check was added; it exists so they keep agreeing. `tests/shapes.mjs` parses the five lines out of
  §2 and compares each to its array, and also holds the semantics table to its own promise: every
  kind a graph author can pick has a row, and the table explains nothing that is not a kind. Editing
  the document's `abort` to `aborted` turns it red.

- **The dialog traps Tab, because `aria-modal` was a claim and not a fact.** A Tab walk over the
  open overlay found that nine presses put focus on `document.body` and a tenth walked into the page
  behind the scrim. `Frame` now wraps at both ends and pulls focus back in if it is found outside; the
  inline tab keeps no trap because it is a page, not a modal. The same walk retired a limitation I had
  written down: the pane does come after the canvas in DOM order, but `Enter` reaches the selected
  step's instruction box in one keypress, so nothing needed moving.

- **The dark palette is rendered, and every label is now measured for
  contrast.** Both were listed as unproven in `docs/verification.md`, and both
  turned out to be hiding a real defect. Every screenshot ever taken was light:
  the demo page painted only the light tokens, so "it follows the theme because
  it only names `--dsw-*` tokens" was a reasonable claim nobody had checked.
  It does follow — the same fixture in dark renders correctly — and there is now
  a `13-canvas-dark.png` beside `01-canvas-running.png` to compare.
  The cost of looking was that contrast had never been measured, and 12 of 26
  runs of text on one screen were under the WCAG AA floor, because the CSS had
  borrowed `--dsw-alias-label-caption` (2.13:1 on white) and
  `--dsw-alias-label-tertiary` (3.71:1) — host tokens meant for large or
  decorative text — and painted 9–13px labels with them. `--pg-text-dim` and
  `--pg-text-dimmer` are declared once per Frame root as a `color-mix` toward
  the primary label, so the same declaration darkens in light and lightens in
  dark. The kind chips keep their hue and only lose a step of lightness, because
  the amber dot is how a fork is recognised at a glance.
  The `contrast` check guards it: eight screens, both palettes, 4.5:1 (3:1 for
  large text), and it asserts that both palettes were actually rendered so half
  the check cannot silently measure light twice.

- **The turn card is actually fed, and it says when a run stopped.** Every
  mutating tool now persists a four-field record through `presentationMeta`, a
  state-only `ConversationNodeDefinition` folds it back into `turn.data`, and
  the card reads that first. Before this the card read a store that nothing in
  the product wrote to: `noteTurn` was exported twice and called only by tests,
  so `lookupTurn` answered `null` for every real turn and the card quietly
  declined to render, under a README paragraph promising it. A blocked run also
  gets its own headline now — it used to borrow "advanced", which argued with
  the line underneath saying the run had stopped.

- **A narrow window gives the canvas its width back, then stacks the pane.**
  There were no media queries at all: the side pane was a hard 336px, so at
  1280px the fit bottomed out at its legibility floor and the last cards sat
  behind the pane, and at 390px the pane filled the dialog and the canvas
  measured zero width. Below 1380px and 1100px the pane narrows, and below
  960px it moves under the canvas.

- **A plan that does not fit says so.** Below about 1300px a seven-step plan
  cannot be shown at the 55% floor where card titles stay readable, so the
  canvas keeps the plan legible and shows a hint in the corner; pressing it
  fits past the floor, because a reader who asks for the rest of the plan has
  already chosen to trade legibility for seeing it. The hint vanishes when the
  plan does fit, since it is a statement about geometry.

- **A start and a finish you can see at a glance.** Every step that nothing
  leads out of now carries a `Finish` badge, derived from the wiring the same
  way the start already was — an edge is the only proof that a step is last, so
  a stored flag would let the badge disagree with the graph. A plan that is a
  single node reads `Start · Finish` on one badge instead of two.

- **A quieter toolbar.** Eleven controls became five: Add node, Delete, Fit to
  view, `⋯` and the commit group. Undo, redo, auto-layout and zoom moved into
  the `⋯` menu, which prints the shortcut beside each of them, and `L` was added
  so the auto-layout label is not a promise the app does not keep.

- **Plain click-drag pans the canvas.** Dragging empty space used to start a
  selection box, so the most natural way to look around a large plan did
  nothing; Shift-drag still selects a region, and a click that never moved still
  clears the selection.

- **The composer is hidden inside the Plan tab on request.** The dock is marked
  from the tab frame, never styled through another component's hashed class
  names, and the mark is always torn down.

- **A step can be built where you point, and retyped there.** Right-click on
  empty canvas offers all five kinds at that spot; right-click on a step retypes
  it in place, keeping its wiring. Both the toolbar button and the menu go
  through one constructor, so no kind is reachable from one entry point and not
  the other. A decision's branches survive leaving a decision: each label becomes
  the text of a judged predicate.

- **Every kind states itself in colour.** The kind chip's dot, border and label
  all take the kind's colour, so a column of steps reads as a shape — grey plain
  steps, amber forks, blue hand-offs, black gates. Kind colour is deliberately
  not a state colour: the ring already speaks for run state.

- **The node pane is a list again, and the AI writes only the instruction.** The
  read-only card prints the verdict, note and allowlist only when they are set and
  collapses the rest into one quiet line, instead of six labelled rows: an empty
  field now costs one word, not a line and a label. The step kind left the pane —
  it is retyped on the canvas, where the rules are enforced. **Expand with AI**
  still exists and still lands as one undo step, but it now returns the
  instruction alone, so a model reply can never rename the step you are reading.

- **Two tests that run against a real plan.** `tests/live-run.mjs` walks a
  five-node graph through approval, three advances, a `human` gate, a user
  release and completion, asserting the cursor at each step. `tests/live-guard.mjs`
  puts the real `applyOps` against the same graph with a run standing on it. The
  graph is committed as `tests/fixtures/live-plan.json`.

- **Every control, operated in a real browser.** `scripts/clickthrough.mjs` drives
  headless Chrome over CDP and presses all 56 things the product offers — the
  toolbar, the `⋯` menu, the review bar, the legend, the context menu, the whole
  keyboard map, the inspector, and now the overlay, the plan index and the pill
  beside the composer — asserting the DOM *and* the host calls each one produces.
  Screenshots prove what the product looks like; this proves what it does. It has
  already paid for itself: it found a reachable-in-theory-only framing pane, an
  Escape key that was swallowed by the typing guard, and an error banner that
  printed `0 problems` for every refusal.

- **The dialog uses the window.** The overlay was `min(1200px, 100%)` wide, so a
  1600px window spent 400px of it on scrim and the canvas inside could not fit a
  seven-step plan at a legible scale — the fit bottomed out at its 55% floor and
  the last two steps sat under the side pane. It is now
  `min(1520px, calc(100vw - 88px))`, and the auto-layout gaps went from 104/64 to
  64/44, which is still enough to clear a 40px edge arrow.

- **The review bar.** A plan waiting for a decision now says so above its own
  toolbar, and offers the sentence that explains why it is being sent back.
  `lib/panel.js` has always turned that sentence into an instruction for the
  model; the only caller had sent an empty string since the day it was written.

- **A demo harness that proves the browser half in a real browser.** `node scripts/demo.mjs`
  copies the plugin's own chunks plus React 18 into `.demo/`, serves them, drives headless
  Chrome over CDP and writes `docs/screenshots/`. Every PNG is decoded to prove it is not
  blank, and the run exits non-zero on a page error, a console error, a failed self-check or a
  dropped assertion count. No npm install, no dependency added: Node's global `WebSocket`
  speaks CDP.

- **`--self-test`, because a check that never fails is not a check.** It re-introduces each of
  the seven defects the harness was built for — `clip`, `truncate`, `state`, `noscale`,
  `overlap`, `samekind`, `squash` — and requires each one to turn a named assertion red before
  restoring it. The injections are CSS and fixture data only; they never touch the shipped
  file. This is how the label-ordering fix below was proven to matter.

- **A plan that arrives while the switch is on shows itself.** The launcher now watches the
  attached graph, and when the projection reports one this component has not seen before the
  editor opens on it. Two rules keep it from being a nuisance: the first graph seen after mount
  is only remembered (a page load must not open a dialog), and a push touching the same graph
  does not re-open it.
  This is as close to the requested "pop into the planner page" as the platform allows. A
  plugin cannot select a conversation View tab: the view state is a module-local store
  (`dsh.conversation`) that is never provided as a service, so the overlay — which this plugin
  does own — is the one surface it can raise by itself.

- **The node pane is one field you type into, and a card that tells you what the step does.**
  Selecting a node used to show seven separate inputs at once, which reads as a form to fill
  rather than a step to understand. It now opens on a read-only summary of the step as it
  stands, and exactly one editable field — the instruction — with **Submit** and **Revert**.
  Nothing commits until Submit is pressed; the remaining fields (title, kind, acceptance,
  tools, note) are behind **More fields**, which starts collapsed. An empty acceptance or
  note reads as a sentence, not as an empty box.

- **Node cards are shaped by kind, the way a flowchart is.** `task` is a rectangle, `check` is
  a document-edged rectangle, `decide` is a diamond, `delegate` is a parallelogram, `human` is
  a stadium. The cut shapes redraw the ring with an inset shadow because `clip-path` discards
  a border, and run state now recolours a `--pg-ring` custom property so shape and state
  compose instead of overwriting each other.

- **A launcher beside the model selector.** `conversation.input.right` now carries
  `plan-graph.launch`, a small always-present switch. It is always visible when the
  composer strip deliberately stays silent — the strip only speaks once a graph is
  armed, which left the mode's state impossible to see or change on a fresh session.

- **The launcher reads as an on/off switch.** While a run is armed the whole
  control turns `--dsw-alias-state-success-primary` — border, text and dot — rather
  than only tinting a 6px dot, and the background takes the green alpha companion
  `--dsw-static-green-500-a08`. `aria-pressed` carries the same state, and the
  accessible label spells it out ("Plan graph — Active for this session") so the
  difference does not depend on perceiving colour. The brand token could not serve
  here: `--dsw-alias-brand-primary` is the near-black text colour.

- **A Plan graph tab beside Context, Fleet and Statistics.** The same editor is
  registered into `conversation.view` at order 35, between `fleet` (30) and `stats`
  (40). It renders inline — `role="region"`, no scrim, no portal, no dialog role and
  deliberately no close button, because the tab strip is already the way out. The
  root carries `min-height: 320px` so a parent that does not stretch its body cannot
  collapse the editor to nothing.

- **The editor can create a graph.** The overlay's `bridge` now mirrors the host's
  existing `submit` method, and **New plan** in the empty and pick states submits a
  one-node draft. `validateGraph` accepts a single node with no edges, proven by
  `.tmp/probe-blank.mjs`, so the draft cannot fail validation for being empty. This
  closes F1.

- **A rough note becomes a whole step.** The inspector's node pane has a *Rough
  note* box and an **Expand with AI** button. The host runs one small model call
  (`expand`, the eighth panel method), parses the reply, trims anything over the
  field limits, and hands back `{title, instruction, acceptance}`; the editor
  applies it as a single undo step and saves nothing on its own. What a step should
  say depends on what kind of step it is, so the prompt carries one sentence per
  kind — a `check` step is told its acceptance must be a verdict rather than an
  activity, a `delegate` step is asked what must come back. The parser is lenient
  about the wrappers a model adds (code fences, "Sure! Here you go:") because that
  is the model talking, and strict about the three values because that is the plan.
  Refusals name what went wrong and say that nothing changed.

- **Plans have a start and an expected result.** `meta.start` and
  `meta.expectedResult` are two optional strings (400 characters each) that state
  where a run begins and what a finished run should have produced. They are shown
  in the inspector whenever nothing is selected — the framing belongs to the plan,
  not to any one step — editable by hand, and draftable with **Draft start and
  result**. The prompt section carries both, so the model working the graph sees
  the intent rather than only the current node. The canvas marks the derived start
  node with a `Start` badge; that badge follows a rewiring immediately, because the
  entry point is still computed from the edges and nothing new is stored for it.
  Both fields are also editable from a row sitting above the toolbar, so they can be
  read and set without selecting anything or opening the side pane — a plan whose
  start is invisible until you click the background would have missed the point.
  That row commits on blur so one sentence is one undo step, and an emptied field is
  deleted from `meta` rather than stored as a blank.

- **The legend can be moved and hidden.** Drag its title to put it anywhere in the
  canvas; press `×` to fold it into a small tab in the corner, and press that tab to
  bring it back. The position is remembered per browser, not per graph: it is a
  reading preference, so moving it neither dirties the document nor creates a
  revision. A documented `LEGEND_KEY` (`dsh.plan-graph.legend`) holds `{x, y, hidden}`,
  storage failures are swallowed so private mode cannot break the editor, and a
  window that shrinks pulls a stranded panel back inside the viewport.

### Changed

- The plan index deletes with a word now. Its row control printed `×`, the same
  glyph the dialog puts in its corner to close it, at the same size: one of the
  two was destructive and only the accessible name said which. It reads
  `Delete` at rest and names the plan once armed.
- The review box asks its question in a visible label instead of only in a
  placeholder, on the box's own line and equal to its accessible name.
- A plan in review offers `Keep planning` and `Approve` beside the sentence and
  the note box that explain them, instead of at the far end of a toolbar on the
  next row. The toolbar keeps only what changes the stored graph, and the chip
  that repeated `In review` 39px under the band that already says it is gone
  while the band is up. Measured at 1280: the note box ends at x=1087 and
  `Approve` begins at x=1097..1268 on that same row, where it used to start
  on the toolbar row below.
- The node pane no longer paints controls that cannot act: `Submit`, `Revert`
  and the `Unsaved` label appear together with the first change instead of
  standing there disabled (the label claimed the box was unsaved while it was
  not), `Expand with AI`'s inner button says `Write the step` instead of
  repeating the panel title, and `Right-click a step to change its kind.` moved
  from a paragraph of its own into the `Delete` button's title. The pane head
  merged into the name row, so `Pending` and `Task` sit beside the step's name
  rather than in a second line naming it again. The pane is 56px shorter at
  449×700.

- The toolbar no longer offers controls that cannot do anything. `Delete`
  appears with a selection instead of sitting disabled, `Save` appears when the
  plan differs from the file instead of sitting disabled, `Fit to view` moved
  into the overflow menu beside the other view actions, the meta line dropped
  the counts the legend already states, and the legend's swatch rows fold behind
  a disclosure (262px to 74px at a 482px-tall window). The key line still
  prints: an affordance nobody can find is not an affordance.

- **The launcher is a switch, not a door.** It arms or disarms the mode by running
  `/graphy` or `/graphy off` on the session, and no longer opens the editor. A
  control that both reports state and performs a different action cannot be read —
  pressing it to find out what it means changes something — and the editor already
  has its own home, the Plan tab. `aria-haspopup` and `aria-expanded` are gone with
  it; `aria-pressed` stays, because that is what a switch reports. A `flipping`
  guard stops two overlapping clicks from leaving the button reporting a state the
  session log disagrees with.

- **Arming with no graph now reaches the model.** The prompt section used to render
  `''` whenever no graph was attached, so switching the mode on in a fresh session
  produced silence and the button looked inert. The mode flag and the attachment are
  now separate facts: when the mode is on and nothing is attached, the section asks
  for the work to be turned into a plan graph and submitted — one node per step a
  person would recognise, a start, an expected result, a branch only where the path
  really branches — and says that submitting only proposes, so the turn ends in a
  preview rather than in the work.

- **The model prompt in the node pane is collapsed until asked for.** Typing into a
  node's fields is the ordinary way to edit it; a always-open textarea and button
  sitting beside them competed with that, and is what the user asked to stop. The
  row is now a toggle (`aria-expanded`, a `+`/`−` caret) that reveals the box for
  the one node you want expanded, and focuses it when opened.

- **The canvas toolbar is grouped, not flat.** Fourteen controls in one row became
  four groups: identity (title, mode, run status), provenance (revision · counts ·
  saved), tools (add, delete, undo, redo), view (auto-layout, fit, a single compound
  zoom control) and commit (Keep planning, Approve, Save, Refresh). Save and Approve
  are last, because they are the two actions that change the stored graph.

- **The editor chrome is flatter.** Pill badges (`border-radius: 999px`) on chips and
  edge labels became 4–5px corners; the uppercase, letter-spaced node-kind tag is now
  sentence case; the current node's inset `box-shadow` became an outline. No colours
  changed — every value is still a `--dsw-alias-*` token.

- **`docs/protocol.md` is unchanged.** Nothing in the wire contract moved: `submit`
  was always one of the frozen seven methods, and `cursorKind` was already documented
  as additive.

### Removed

- **Dead weight in the surfaces chunk, including two exports that looked like a
  contract.** `useGraphProjection` read the `plangraph` projection nothing ever
  handed it, `useResolveTitle` and `resolveTitle` warmed a title cache keyed on
  `graphId@revision#nodeId` when nothing asked for a title, `titleKey` and
  `titlesInFlight` existed only to serve that pair, and `store.clearError`
  cleared an error that `setState` and `setFailure` already replace. They were
  left behind when the composer strip was deleted and the turn card went to
  `turn.data`. `tests/surfaces.cjs` now asserts the absence, so a later reader
  cannot reintroduce them by copying an old revision.

- **The row under the chat is gone.** `plan-graph.strip` no longer registers into
  `conversation.composer.dock`; the slot id, order, 157-line component and its five
  locale keys (`strip.nodeCount`, `strip.current`, `strip.stepCount`,
  `strip.reviewPending`, `strip.notAttached`) were deleted together. It was chrome
  the user did not ask for, it could not be dismissed, and the Plan tab already
  shows the same graph larger. What it uniquely owned — releasing a `human` gate —
  moved into the canvas toolbar first, so the deletion does not strand a run; see
  **Fixed** below. The four remaining client slots are `conversation.input.right`
  (the switch), `shell.overlay` (the overlay), `conversation.view` (the Plan tab)
  and `conversation.chat.turnTail` (the turn card).

### Fixed

- **The plan's goal was cut to an ellipsis on a narrow window.** At 390 the
  expected result is 474px of sentence in a 286px box; under 560px it now wraps
  to two clamped lines, which costs 18px instead of hiding two thirds of the
  plan's own objective.

- The step pane's connection list announced itself with `aria-labelledby` and a
  `<label for="pg-wires">`, and no element carried that id. The heading names
  the group now, and a new sweep fails on any dangling name reference or any
  unnamed control.

- **A control that had been pressed went silent while the host was thinking.**
  Nothing bounded a host call, so a promise that never settled left `busy` true
  for as long as the page lived: measured 1.5s and 10.5s after pressing
  **Approve** against a stub that never answers, the screen was identical — the
  same grey buttons reading `Approve` and `Keep planning`, no banner. Each call
  now records which one is in flight, so the pressed button says `Approving…` or
  `Keeping…`, and after four seconds a banner says how long it has waited, that
  nothing was written, and that a reload is the way out.

- **That way out was a button that was disabled while the sentence offering it
  was on screen.** The banner said "reload the plan", which is the refresh
  control's job, and refresh carries `disabled` for exactly the span of the call
  it would interrupt — measured `refreshDisabled: true` at +5.2s with the advice
  visible. It names the page now, and the check asserts the page is named, the
  plan is not, and refresh is still disabled at that moment, so the assertion
  cannot quietly pass on advice that happens to be true.

- **A two-line title printed on top of the branch chips.** The card was a fixed
  104px box and its title and chips were allowed to shrink, so a title that
  needed two lines got one line's worth of height and drew the rest outside the
  card. Measured, the worst card needs 125px. It now gets 132px, the title and
  chips no longer shrink, and the foot takes the slack. Found by the first Linux
  CI run, where the wider font is what made the title wrap.
- **Two tests named the maintainer's home directory in a public repository.**
  `tests/live-guard.mjs` and `tests/live-run.mjs` both hard-coded
  `C:/Users/osman_lam/Projects/Basic/.dsh/plan-graph/...` as the path to the real
  graph the plugin was first tested against. It worked on exactly one machine,
  published a username, and made a `git clone` anywhere else fall back to the
  fixture for a reason a reader could not see. The path is derived from
  `import.meta.url` now, so it still finds the live store here and still falls
  back to `tests/fixtures/live-plan.json` everywhere else. Both tests pass either
  way, which is the point: the fixture was always sufficient, so the absolute path
  bought nothing and cost a leak.

- **The README claimed eighty-five controls in one place and eighty in
  another, and neither number was measured.** Five checks had been added over
  the session and the sentences had not moved. `tests/readme-counts.mjs` now
  reads both sentences and compares them against the `check(` calls in
  `scripts/clickthrough.mjs`, so the pair cannot drift again.
- **Adding a step past the eighty-step ceiling did nothing and said
  nothing.** The client's guard was a bare `return`; the server refuses the
  same graph with `too_many_nodes`, so the person would have learned the rule
  only by saving. The press now answers with the limit, the button carries
  `aria-disabled` and the limit as its title, and the same treatment covers
  the 160-connection ceiling.
- **The legend could only be moved by dragging it.** Its grip was a `<span>`
  with a pointer handler, no role and no key handler — the single `data-pg`
  hook in the editor that no Tab could reach. It is a button now, 24px tall,
  and the arrow keys move the panel 8px a press and 40px with Shift. The
  arrows also steered the selection behind the panel, so a keyboard user
  pressing them changed the plan instead of moving the box; the grip's handler
  stops the key before the canvas sees it. The moved place is stored by the
  same path a drag stores it.
- **A connection could be selected, edited and deleted with a pointer, and with nothing else.**
- Enter was dead on every button in the editor. The canvas handles Enter on
  its root to open the selected step in the pane, and that branch
  `preventDefault()`ed unconditionally, so a key pressed on a focused button
  bubbled in and was swallowed: measured, Enter on `add-node` added no node,
  Enter on `expand-toggle` revealed nothing and Enter on the overflow button
  opened no menu, while Space worked on all three. The canvas now declines
  Enter when the focused element is a button, a link, a summary, or anything
  with a menuitem, tab or button role.
- A plan could not be finished without dragging a port. The only way to draw
  an edge was to press the 12px dot on the right edge of a card and drag it
  onto another card, which left the one gesture that adds a second step as the
  only gesture with no keyboard path. The node pane now offers the same move as
  a picker listing the steps this one does not already point at, and both
  paths build the edge through one `connect()` owner that also refuses a
  duplicate.
  The arrow keys walked the steps and stopped: ten `ArrowRight` presses selected zero edges, and
  the accessibility tree held six options and no connections at all. A connection has no text of
  its own — it is a line between two cards — so it could not even be named. The ring now holds
  both kinds, each connection is an option with a name built from its two ends and, where it has
  one, the label painted on the line, and `aria-owns` on the listbox admits the edges painted in
  the sibling `<svg>`, which no child relation reaches. The pane a connection opens used to be
  headed "Node details"; it says "Connection details" and `editor.inspector` — dead since the node
  pane started naming the node — is gone.

- **The right-click menu could not be opened, walked or answered from the keyboard.**
  It carries `role="menu"`, five `role="menuitemradio"` rows and `aria-checked`, and every one of
  those promises was false: `Shift+F10` and the `ContextMenu` key opened nothing, focus stayed on
  the canvas root, and the arrows moved the selection behind the menu. Right-click is the only way
  to place a step where you point and the only way to change a step's kind, so two capabilities
  were pointer-only. Both gestures now open it, the first row takes the focus, the arrows and
  `Home`/`End` walk it with wrap-around, `Escape` closes it and returns the caret to the canvas,
  and `Tab` dismisses it.

- **A broken page named its symptom instead of the request that broke it.** One run booted with
  `no chunk registered as client.inspector.js` and the report could not say which URL never
  arrived. The runner now keeps the page's request log and reports failed scripts, stylesheets and
  documents by URL, plus any response at or above 400 except the favicon the demo server has never
  had. Chrome's `Network.loadingFailed` carries a request id and no URL, so the reporter joins it
  against `requestWillBeSent`; a load cancelled by a navigation is not counted, which would
  otherwise fire once per route.

- **The first tab stop of the editor showed nothing when it had the focus.**
  The canvas root is where every shortcut fires from, and it carried no focus rule at all: the
  caret could sit on the editor, `:focus-visible` could match, and the screen did not change. The
  two text fields were quieter still, answering focus with a 1px border in a token that resolved
  close to their resting border. All three now draw the 2px brand outline every button draws.

- **The canvas was silent to a screen reader, and its cards said less than they show.**
  The canvas is one focus stop with the arrow keys moving between cards, which makes it a
  composite widget — and nothing named the current child. Measured in the accessibility
  tree rather than the DOM (Chrome drops `aria-activedescendant` from the listbox entirely,
  because focus lives on the group above it): the group was `focusable=true focused=true`
  with no `activedescendant`, the cards carried no ids, and there was no `aria-live` region
  anywhere in the client, so every arrow press was silent. The group now names its current
  child, the cards have ids, and the list of steps is named — an unnamed `listbox` is
  announced as "list box" and nothing more. Each card also announced only its title, so a
  reader could not tell a task from a human gate or a finished step from one the run never
  reached; the option name is now `Task step “Check the rig, not the app”, Done`, and the
  internal id stays out of it.

- **Four controls were too small to hit, and nothing measured that.** The legend's
  fold and close buttons were 16 by 16 CSS pixels six pixels apart, so they failed
  WCAG 2.2 SC 2.5.8's 24px minimum *and* the spacing exemption that lets a smaller
  target through when nothing else is near it — the two centres sat 22px apart. The
  clipped-plan hint was 22px tall and the AI disclosure 16px, both full-width, so
  only their vertical axis was ever wrong. All four are 24px now and the legend's
  head gap is 2px. A `targets` check walks five screens and measures every button,
  menu item and text field in the live layout, because padding, gap and flex shrink
  all move the answer and a stylesheet cannot be read for it.

- **`/graphy off --force` contradicted itself.** It answered "The run was aborted." and
  then, in the same message, "The run is still at node "survey" (task) and resumes where
  it stopped." The position line was built before the abort and printed unconditionally,
  so the one sentence a person reads to learn where their work stands was false exactly
  when they had just destroyed the thing it described.

- A paragraph in `docs/architecture.md` claimed the client had "zero non-`--dsw` custom
  properties". It has four, and always did. The claim is corrected rather than deleted,
  because what the four actually are is the interesting part: each is a local name whose
  value resolves to alias tokens, one of them one hop away through another local. The
  colour claim is now measured by `tests/colours.mjs` instead of asserted in prose.

- **Every keyboard shortcut ran and none of them was announced.** Ten keys
  worked — `n`, `Delete`, `L`, `0`, `+`, `-`, `Ctrl+Z`, `Ctrl+Shift+Z`,
  `Ctrl+S` and the arrows — and `aria-keyshortcuts` appeared nowhere in the
  canvas chunk, so assistive technology was told nothing about any of them. The
  README's own justification for moving undo, redo, layout and zoom into the
  `⋯` menu was that "every one of them already has a keyboard shortcut", which
  was true and could not be discovered. The four buttons and five menu rows now
  carry the key that drives them, and the legend footer lists the seven keys a
  sighted keyboard user had no way to learn. `editor.keyboard`, the sentence
  that described them, had been stale since the first client commit — it never
  mentioned `L` or `Ctrl+Shift+Z` — so it was corrected in all four tables
  instead of being wired as it stood. A card deliberately does **not** carry
  `Enter`: the card is an option in a listbox and `Enter` opens the current
  selection, so the first draft of this fix announced a key that seven cards
  did not own.

- **The arrow keys pressed in the open overflow menu steered the graph behind
  it.** Focus had been moved into the menu, and `ArrowDown` still stepped the
  canvas selection from the canvas key handler — the caret sat on Undo while a
  card lit up behind the popup. The menu now owns the arrows: `ArrowDown` and
  `ArrowUp` move between its items and wrap, `Home` and `End` jump to the ends,
  and the canvas declines a key whose target is inside anything with
  `role="menu"`, so a second menu inherits nothing. Measured before either
  handler existed: `after ArrowDown, focus: auto-layout | selected nodes: 1`.
- **The overflow menu claimed a role it did not honour.** It rendered
  `role="menu"` with three `role="menuitem"` rows, and opening it left focus on
  the wrapper `<div>` — a screen reader announced a menu no keyboard could
  reach. It now focuses the first enabled item, `Escape` closes it and returns
  the caret to the button that opened it, and an outside press closes it. That
  last listener was on `mousedown`, which the canvas never fires for a
  background press: it handles presses with pointer events and calls
  `preventDefault()` on a plain one, which suppresses the compatibility mouse
  events. It listens for `pointerdown` now. `emptyPoint()` in the driver also
  learned to skip the floating menu and toolbar, so "click somewhere else" stops
  clicking the menu it meant to dismiss.

- **The turn card printed a refusal's template instead of its sentence.** A card
  that reported a failed read showed `The graph was not saved: {count} problems.`
  and `Revision {baseRevision} is no longer current; the graph is at revision
  {revision}.` — the two messages that take values, both painted with the braces
  still in them. Getting there took three layers of the same mistake: `bridge.state`
  and `api.load` returned `{ok:false, code, message}` with no `details`,
  `readState` dropped the field again, and `tError` returned the raw template
  after checking only that the key existed. All three now carry `details` and
  `tError` is the fourth copy of the shared refusal builder — the copies exist
  because the chunks cannot import from one another, and `tests/refusal-text.mjs`
  now compares four of them instead of three, which is why this one had gone
  unnoticed. Writing the check also found that `surface.refusalText(slice.error)`
  was being called without the dictionary and crashed the whole card
  (`TypeError: t is not a function`), and that the demo's refusal stub used a flat
  `{ok:false, code}` envelope where the real gateway nests under `error`, so the
  route would have shown the generic line even after the fix.

- **Approving a plan told nobody that it had worked.** `onApprove` and
  `onReject` both threw away the value the host resolved with, so the sentence
  the host writes for every decision — "Approved. The run starts at node
  \"brief\".", "Gate released.", "Kept in review." — never reached the screen.
  The press did reach the host; the review bar then went on offering Approve
  over a run that had already started, and the only way to find out was to
  reload. It could not have shown even a confirmation it painted: the overlay
  flipped itself to `loading` on every re-read, which unmounts the editor and
  takes its notice with it. Both are fixed — a re-read of a plan already on
  screen keeps the plan and replaces only the data, a success notice survives
  the reload it caused, and the canvas has a `.pg-banner--ok` distinct from the
  error banner. A successful Keep planning also clears the feedback box, which
  used to keep the delivered note so that one Enter resent the previous round's
  feedback. Three click-through checks hold the halves separately, each proved
  load-bearing by disabling the change it covers.

- **The committed test report changed on every green run.**
  `docs/screenshots/clickthrough.txt` records the result of all 73 browser
  checks, and every line carried its elapsed milliseconds — the one part that
  cannot repeat. A green run therefore left the file modified, so `git status`
  after a passing test was never clean and a real change was indistinguishable
  from timing noise. The timings are gone from the committed report (they are
  still printed to the console); the file is now byte-identical across runs,
  which is checked by running the suite twice and comparing a hash.
- **A dead sentence contradicted a live one.** `editor.staleRevision` still read
  "Revision {revision} is no longer current" — the inverted wording that had already
  been fixed in `error.PLAN_GRAPH_STALE_REVISION`, where `{revision}` is where the file
  *is*. Nothing rendered it, so nothing caught it; the next person to reach for a
  stale-revision sentence would have reached for that one. It and thirteen other strings
  nothing names are deleted from all four tables, and `tests/locale-usage.mjs` now fails
  on any string no code, no concatenated family and no plugin-manager read can reach.
- **Every advertised decision message was unhandled, and the demo hid it.** The
  demo's `approve` and `reject` stubs answered a bare `{ ok: true }`, so a
  client that dropped the message looked correct against them. They now answer
  with the host's real sentences and track the run status the way `lib/panel.js`
  does, and both refusal stubs send the `details` bag `stale()` really sends
  (`{ baseRevision, revision }`) instead of an invented `{ revision, current }`.

- **Markdown list continuations were rendering as separate paragraphs.**
  Thirty-five continuation lines across three bullets in the verification
  section had lost their two-space indent, so a bullet that reads as one
  paragraph on GitHub read as eighteen in the source and, worse, the
  parenthetical evidence under each claim broke away from the claim it was
  evidence for. Re-indented; no prose changed.

- **The stale-revision sentence named the revision that was still current.**
  `lib/panel.js` sends `details: { baseRevision: 3, revision: 9 }`, where
  `baseRevision` is the revision that went out of date and `revision` is where
  the file is now. The table's template was `Revision {revision} is no longer
  current`, so the filled sentence read "Revision 9 is no longer current" —
  naming the one number that was up to date. The template now carries both
  (`Revision {baseRevision} is no longer current; the graph is at revision
  {revision}`), and `refusalText` refuses to paint a template it cannot fill
  completely: a missing value hands the screen back to the host's own
  `message` rather than leaving "null" or a bare `{revision}` in a sentence.
  `tests/refusal-text.mjs` had pinned the wrong answer (it asserted the stale
  number must be absent); it now asserts the sentence names 3 as out of date
  and 9 as current, and fails on `Revision 9 is no longer current`.

- **A lost update was reported as a successful save.** `save` read the file,
  compared `baseRevision` and wrote it back, with two awaits between the
  comparison and the rename. Two saves that both carried `baseRevision: 1` both
  answered `{ ok: true, revision: 2 }`; one title survived and the author of the
  other was told "Revision 2 saved." The comparison now happens inside the write,
  under a per-store mutex, so `GraphStore.write(graph, { expect })` re-reads the
  revision it is about to replace. `save`, `approve`, `reject` and `submit` all
  pass `expect`; `expect: 0` means "no file yet", which stops two submits from
  both creating the same plan.

- **A save that named no base revision was told "Revision undefined".** Three
  situations now get three sentences — an older revision, no revision named, and
  a base revision that is not a number — and `details.baseRevision` is `null`
  rather than the string `"undefined"`.

- **The composer rule had never been measured.** The Plan tab hides the composer
  with a stylesheet keyed on `body.pg-view-open` and `[data-composer-seat]`, and
  the demo page had no composer at all — so the rule named an element that was
  never in the document. A correct stylesheet and a dead one look identical when
  nothing measures them. The page now carries an inert seat and one check reads
  its computed `display` in the overlay, inside the tab and after leaving.

- **The Plan tab dropped unsaved work on `Escape` without asking.** The overlay's
  `×` has asked since the first pass at this; the tab, which cannot be closed,
  drew no close control at all and left the first time `Escape` reached it.
  Measured: eight cards, one `Escape`, `openView` on the host, and coming back
  painted the seven the file still had. Both homes now follow one rule — leaving
  a dirty plan asks once — and the button the tab grows says what it does
  (`Discard changes and leave`, not "close"), because a tab is not a window.

- **Four gestures the README prints had never been operated.** Double-clicking a
  card to open it, `L` to lay the plan out, `Ctrl+S` to save and `Ctrl+Shift+Z`
  to redo were all documented in the keyboard paragraph and all unreachable
  from the suite: layout was driven through the `⋯` menu and redo through the
  toolbar, so the shorthands a reader is told to use were never pressed. All
  four work; the click-through now presses them, which is the difference
  between a key that works and a key nothing would miss. Measured on the way:
  `Ctrl+S` needs the canvas to hold the keyboard, because a shortcut is a key
  pressed at whoever has focus, and the check now clicks the plan first rather
  than assuming the page hands focus over.

- **A paused run's card claimed the plan had advanced.** The turn card in the
  conversation borrowed the "advanced" headline for a gated turn, so one card
  said the plan moved on and, two lines below, that it was waiting at a human
  gate. The gate has its own headline now — `Paused the plan graph` — and the
  card is the first surface with a test of its own.

- **New steps were drawn on top of each other.** Add node nudged each card by
  28px per existing node, so the sixth press landed on the first: measured,
  three presses put three cards on top of `acknowledge` in overlapping pairs.
  A card nobody can see is a card nobody can edit, so the placement now walks
  outward in rings from where it was asked to be and takes the first spot that
  clears every card already there.

- **Closing the editor threw away unsaved work without asking.** The `×` in the
  corner reads like a window control and acted like one: measured, an added step,
  eight cards, one press, zero cards, and no host call at all — the loss happened
  entirely in the client, so nothing outside the DOM could report it. The cross
  now asks once on a dirty plan, turning into a red `Discard changes and close`
  that a second press obeys; `Escape` backs out of the question instead of
  confirming it, and a clean plan still closes on one press. The two-step is the
  one the row delete and Refresh already use, so the product does not teach three
  different manners for the same question.

- **Refresh threw away unsaved work without asking.** It re-read the file and
  replaced the working copy, so a press meant "discard everything since the
  last save" — measured: one added step, eight cards, one press, seven cards,
  no banner, no request. The button now asks once when the plan is dirty,
  changing its own label to `Discard changes and reload`, and `Escape` backs
  out of that the same way it backs out of a menu. A clean plan still reloads
  on one press, because there is nothing to lose.

- **The keyboard was trapped inside the canvas.** `Tab` cycled the selection,
  and the canvas root is the only tabbable thing inside the editor dialog — so
  with the caret on the canvas, `Tab` re-selected the next card and focus never
  moved. Measured: 40 presses, focus on the canvas frame every time, with the
  eight controls after it in DOM order reachable only by walking backwards.
  The arrows cycle the selection now (a canvas is a grid; the arrows move
  through it), and `Tab` is left alone. One lap of `Tab` now visits every
  control in the dialog and comes back, which is what the click-through checks.

- **A retry loop closed through the first step was saved without a word.** Every
  node had an incoming edge, so the plan had no start and the host refuses that
  file with `no_start` — but the canvas only carried the *node* validation rules,
  not the *wiring* ones, and its start derivation fell back to "the first node".
  So the Start badge stayed painted over an unrunnable plan and Save went out
  silently. The canvas now checks the same three wiring rules the host does
  (no start, two starts, an unreachable step) and the derivation can answer
  `null`, which paints no badge. A loop back to a middle step is untouched: it
  is a retry loop, and it still runs.

- **The click-through report named no group.** It printed
  `undefined · Add node puts one step on the canvas` for all 53 lines it had
  then, because
  the report read `entry.group` off a record whose shape is `{entry, ok, ms}`.
  The name half happened to read `entry.entry`, so the only visibly wrong part
  was the word `undefined` — and a report that cannot name what failed is a
  report that will not be trusted when something does.

- **A test that never ran, and the false claim that kept it skipped.** The
  Cordis probe — the only test that proves `ctx.remote` throws without an
  `inject` declaration, which is the bug that once made the switch do nothing
  while every fake-ctx harness stayed green — skipped itself on the grounds
  that "Cordis ships inside the DSH app bundle rather than on npm". Cordis is
  on npm (`npm view @deepseek-ai/cordis version` answers 4.1.0), so on a plain
  checkout the skip was permanent. It now runs after one `npm i --no-save`,
  and the suite reports 40/40 instead of 39/39 with a skip.

- **The overflow hint promised something it did not do.** It called the ordinary
  fit, which stops at the same 55% floor the automatic fit had already reached,
  so pressing it changed nothing — a button that exists for exactly the case it
  could not handle. It now fits past the floor.

- **Two floating chips collided on a phone.** At 390px the legend grew to most
  of the canvas and covered the overflow hint by 2169px²; the hint moves to the
  top-left below 560px rather than either one shrinking.

- **The plugin's client half crashed the whole GUI on load.** The delete method
  was published as `plangraph/remove`, and the gateway installs every remote
  method as an accessor on a service that already defines `remove(kind, method,
  token)` to unmount methods — so mounting threw `client api: method
  "plangraph/remove" conflicts with its namespace service` and the contribution
  died. It is now `discard`. A regression test refuses any future method name
  the gateway reserves (`ctx`, `empty`, `invokeRemote`, `methods`, `name`,
  `namespace`, `remove`); reintroducing `remove` turns that test red.

- **The README claimed the demo installs nothing.** It needs React's UMD builds
  on disk. `npm i --no-save react@18 react-dom@18` is now stated, and the claim
  was re-tested from a fresh clone.

- **The plan's framing form was painted twice.** The inspector's empty state
  carried its own `Start` / `Expected result` fields and its own **Draft start and
  result**, over the same two `meta` keys the canvas row above the toolbar already
  owns — so the plan said whatever you had typed in last, and a screenshot of the
  real overlay showed the two forms one above the other. The row is the owner (it
  is the copy that stays visible whether or not anything is selected); the pane
  now only says how to proceed. The `editor.planFraming` key went with it.

- **Escape inside a text field did nothing.** The typing guard returned before the
  Escape branch, so the blur it guarded was unreachable, and every shortcut stayed
  dead after you had clicked into a field. Escape now blurs above the guard and
  hands focus back to the canvas — without that second half, focus lands on
  `BODY`, which is outside the pane that listens for keys.

- **The error banner printed `0 problems` for every refusal.** The overlay passed
  a literal `count: 0` into the message, so a load that named two problems read
  "The graph was not saved: 0 problems." The one number in the sentence was the
  one number it never read; it now comes from the refusal's own details.

- **The model no longer has to invent pixel coordinates.** `position` is
  optional, and `layoutGraph` places whatever arrives without one, so a plan is
  judged on its plan rather than on its arithmetic.

- **The submit schema describes the real node and edge shape.** It used to say
  `{ type: 'array', items: { type: 'object' } }` and leave the model to guess
  the three things that most often caused a refusal: the node field names, the
  `^e[0-9]{1,3}$` edge id, and the `path_exists` / `path_missing` condition
  enum.

- **A run can no longer widen its own guard.** Patching `tools` or `kind` on the
  node the run is standing on is refused with `PLAN_GRAPH_LOCKED`. Before this,
  an agent could delete its own allowlist, or turn its own `human` gate into a
  `task`, in one `plan_graph_edit` call.

- **The legend no longer lists "Failed" twice**, once for a node and once for an
  edge that did not happen.

- **`--only` that matches nothing now fails.** `node scripts/demo.mjs
  --only=canvas` selected zero routes and printed `PASSED — 0 routes`.

- **An edge label is no longer struck through by a later edge.** Each edge was its own
  later-painting sibling, so a label drawn inside edge *n*'s group had edge *n+1*'s line
  painted straight across the plate that exists to make it readable. Measured on the
  release-gate fixture: "the VDI host" crossed by edges 2 and 6, "ship without a smoke" by
  edge 6, and "dumb" by edge 2 on the palette graph. Labels now render in a second pass in
  their own group, nested inside the same transformed world group — appended to the outer
  `<svg>` they would lose the translate and scale and land off the page.

- **The switch could not move.** `toggleMode` read the commands namespace as a
  property of the gateway service (`remote.commands`), but the gateway registers
  each mounted namespace under the DOTTED service key and never as a property.
  That read throws `cannot get property "remote.commands" without inject`; the
  throw escaped the click handler, React swallowed it, and the button looked
  alive while doing nothing. Session logs proved it: across 258 recorded
  `command/run` events the shipped `plan` chip appeared 4 times and `graphy`
  never appeared once. The namespace is now resolved through
  `ctx.get('remote.commands')`, the property read is a guarded fallback, and the
  click handler can no longer throw into React. `.tmp/probe-inject.mjs` gained a
  second real cordis context with no commands namespace and asserts both that
  the click survives and that the failure is reported rather than vanishing.

- **The switch stays off when you turn it off.** A `plan_graph_submit` folded
  `active: true` unconditionally, so a submit that landed after the user pressed Off
  — or any later `/graphy` invocation from a stale client — silently turned the mode
  back on, which is exactly how the button looked stuck. A submit now attaches the
  graph without arming the mode when the mode is off: the plan is still saved and
  reachable, but power stays where the user left it.

- **A plan belongs to the chat that made it.** Re-arming replays this session's own
  log, so a chat reattaches the plan it was working on, and a chat that never had
  one says so and asks for a new one. The workspace-level "adopt the newest saved
  plan" shortcut this release first shipped was removed: it handed one chat's plan
  to another, which made the switch report somebody else's work. Files stay shared
  and `/graphy list` still lists every plan in the workspace — only the attachment
  is scoped to the conversation. The panel's session fallback likewise no longer
  guesses "whichever chat was served most recently"; it only answers with sessions
  this process has genuinely observed, so a panel action cannot land on a different
  chat's plan.

- **A run standing on a `human` node can still be released.** The only control that
  released a gate lived in the composer strip, so deleting the strip would have left
  any run on a `human` node permanently stuck. **Continue the run** now sits in the
  canvas toolbar's commit group, derived from the document on screen
  (`doc.run.cursor` → the node's `kind`), which also means it can never appear for a
  graph the editor is not showing. It reuses the existing `approve` path with
  `{graphId, baseRevision, node: cursor}`, so the host's `releaseHumanGate` stamps
  `by: "user"` exactly as before.

- **The overlay no longer paints under the rest of the app.** It is now rendered
  through `require('react-dom').createPortal(scrim, document.body)`. The docked
  composer is a containing block for fixed positioning, so the previous
  `position: fixed; inset: 0; z-index: 1200` panel was trapped inside the composer's
  stacking context and no `z-index` could escape it. `react-dom` is a platform seed
  the shipped client bundle resolves; the import is guarded, so a host that seeds
  only `react` renders in place instead of throwing.

- **The overlay is a dialog, not a takeover.** `.pgx-overlay` (full-bleed, opaque)
  is replaced by `.pgx-scrim` (explicit `rgba(15,17,21,0.34)`, since
  `--dsw-alias-bg-overlay` is a pale surface tint rather than a darkening layer)
  plus `.pgx-dialog` — a centred window with a border, a header and a close button.
  Clicking the scrim closes it; clicking the dialog does not.

- **`pointer-events: auto` survived the rewrite.** The `shell.overlay` layer is
  click-through on purpose, so an occupant that forgets this line is unusable. A
  harness assertion caught its loss during the rewrite.

- **`README.md` no longer claims the editor can create a graph.** It said "the agent
  proposes one with `plan_graph_submit`, or you build one in the editor"; the browser
  half had no `submit` path, so only the first half was true. Now both are true, and
  the sentence says so.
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
