/**
 * Demo fixtures: real graphs, in the host's own wire shape.
 *
 * These are DATA, not drawing instructions. Every pixel on the page comes from
 * the plugin's own `Canvas` / `Inspector` components rendering one of these
 * documents; nothing here knows what a node looks like.
 *
 * Two things make a fixture honest:
 *
 *   1. It passes the product's own `validateGraph` — titles, instructions,
 *      option labels, one `always`/`success`/`failure` edge per node, decide
 *      nodes that only have option edges. A fixture that the editor would
 *      refuse to save proves nothing about the editor.
 *
 *   2. It carries an `expect` oracle written by hand, not derived from the
 *      renderer. The self-check compares what the browser painted against
 *      these tables, so a renderer that stops honouring `run.path`, `run.states`
 *      or `run.cursor` is caught instead of silently agreeing with itself.
 *
 * The run shape is the host's, not the canvas's: `run.path` is a list of step
 * objects `{seq, node, via, outcome, by, at, evidence, attestation, violations}`
 * where `via` is the edge the step ARRIVED on (lib/graph.js `makeStep` /
 * `lastArrival`). `path.length === seq`. Blocked and abort are not moves, so a
 * blocked step leaves the cursor where it is.
 */
(function () {
  'use strict'

  /* ------------------------------------------------------------------ */
  /* the state contract, spelled out once                               */
  /* ------------------------------------------------------------------ */
  /*
   * `client.canvas.js deriveNodeStates` reads three sources, strongest first:
   *
   *   (1) `run.path[]` steps with `{node, outcome}` — success=done,
   *       failure|abort=failed, skipped=skipped, blocked=current.
   *   (2) `run.states` — a map that only fills nodes the path left `pending`.
   *   (3) `run.cursor` + `run.status` — running|blocked|review paints the
   *       cursor `current`; completed paints a still-pending cursor `done`.
   *
   * `deriveEdgeStates` mirrors it: `run.path[].via` (failure|abort=failed,
   * anything else=taken), then `run.edges` for edges still `untaken`, then the
   * cursor node's untaken out-edges as `candidate` while running|blocked.
   *
   * Both fixtures below are split so all three layers are visible in one
   * screenshot and distinguishable from each other: if the renderer only ever
   * read one of them, at least two nodes would paint the wrong state and the
   * self-check would say so. `monkey-testing` splits them evenly; `release-gate`
   * adds the `run.edges` fallback and a genuinely failed branch.
   */

  const MONKEY_STARTED = '2026-12-01T02:12:00.000Z'

  function step(seq, node, via, outcome, at, extra) {
    return Object.assign(
      {
        seq: seq,
        node: node,
        via: via,
        outcome: outcome,
        by: 'model',
        at: at,
        evidence: null,
        attestation: null,
        violations: []
      },
      extra || {}
    )
  }

  /* ------------------------------------------------------------------ */
  /* 1. the seven-step plan that was on screen when the defects appeared */
  /* ------------------------------------------------------------------ */

  const monkeyTesting = {
    id: 'monkey-testing',
    title: 'Monkey test the CEC release',
    revision: 3,
    createdAt: '2026-12-01T02:10:00.000Z',
    updatedAt: '2026-12-01T02:41:00.000Z',
    meta: {
      enforcement: 'enforce',
      start: 'CEC v9.0 is built, the VDI window is open, and the gate is acknowledged.',
      expectedResult:
        'Every finding has a replay that fails 3/3, or a recorded reason it could not be reproduced.'
    },
    nodes: [
      {
        id: 'preflight',
        kind: 'task',
        title: 'Check the rig, not the app',
        instruction:
          'Confirm the CEC build number, that the VDI window is the one under test, and that the gate is acknowledged. Stop here if any of those is wrong: a finding from the wrong rig is worse than no finding.',
        acceptance: 'Build, window and gate state are all recorded in one line.',
        tools: ['terminal_open', 'ego_navigate'],
        position: { x: 40, y: 40 },
        note: null
      },
      {
        id: 'pick-tier',
        kind: 'decide',
        title: 'Which tier does this run need?',
        instruction:
          'Choose the tier from what the last release actually broke. A crash hunt is Dumb. A route that regressed under navigation is Smart. A journey a person would take is Brilliant. Anything that must be reproduced later is Deterministic.',
        acceptance: null,
        tools: null,
        position: { x: 320, y: 40 },
        note: 'This is where the run gets its budget and stop condition.'
      },
      {
        id: 'scope',
        kind: 'task',
        title: 'Write the run card',
        instruction:
          'One tier, one action allow-list, one oracle set, one budget in actions, and one stop condition. If two of those are undecided the run will wander and the log will be unreadable.',
        acceptance: 'The run card fits on one screen and names a stop condition.',
        tools: null,
        position: { x: 600, y: 40 },
        note: null
      },
      {
        id: 'acknowledge',
        kind: 'human',
        title: 'Acknowledge the gate',
        instruction:
          'The console gate has to be acknowledged by a person before any keystroke is sent to the VDI. Say what will be exercised and wait. This step is the reason the run cannot start itself.',
        acceptance: null,
        tools: null,
        position: { x: 600, y: 210 },
        note: 'Never automate this one.'
      },
      {
        id: 'loop',
        kind: 'task',
        title: 'Run the action loop',
        instruction:
          'Capture, find controls, choose exactly one action, send it at the OS level, wait, capture again, append to the action log. One action per iteration is what makes the log replayable.',
        acceptance: 'Every iteration in the log has a before and after capture.',
        tools: ['ego_snapshot', 'ego_click', 'ego_screenshot'],
        position: { x: 880, y: 40 },
        note: null
      },
      {
        id: 'triage',
        kind: 'check',
        title: 'Triage what came back',
        instruction:
          'Dedupe the observations, replay each candidate three times, and shrink the sequence to its smallest failing form. A finding that cannot be replayed is a note, not a finding.',
        acceptance:
          'PASS only when each finding either replays 3/3 or is recorded as unreproducible with its log path.',
        tools: null,
        position: { x: 1160, y: 40 },
        note: null
      },
      {
        id: 'report',
        kind: 'delegate',
        title: 'Hand the report over',
        instruction:
          'Write findings, reproduction, severity, evidence path, coverage and the stop reason. Do not fix anything: the report is the deliverable and the fix is a separate decision.',
        acceptance: null,
        tools: null,
        position: { x: 1160, y: 210 },
        note: null
      }
    ],
    edges: [
      { id: 'e1', from: 'preflight', to: 'pick-tier', kind: 'success', label: null, condition: null },
      {
        id: 'e2',
        from: 'pick-tier',
        to: 'scope',
        kind: 'option',
        label: 'deterministic',
        condition: {
          tier: 'judged',
          text: 'the last release broke something that has to be reproduced'
        }
      },
      {
        id: 'e3',
        from: 'pick-tier',
        to: 'scope',
        kind: 'option',
        label: 'dumb',
        condition: { tier: 'judged', text: 'we only need crashes and blank screens' }
      },
      { id: 'e4', from: 'scope', to: 'acknowledge', kind: 'always', label: null, condition: null },
      {
        id: 'e5',
        from: 'acknowledge',
        to: 'loop',
        kind: 'success',
        label: null,
        condition: { tier: 'host', check: 'path_exists', path: '.dsh/gate-ack' }
      },
      { id: 'e6', from: 'loop', to: 'triage', kind: 'success', label: null, condition: null },
      {
        id: 'e7',
        from: 'triage',
        to: 'loop',
        kind: 'failure',
        label: null,
        condition: {
          tier: 'judged',
          text: 'the budget still has room and the last action opened something new'
        }
      },
      {
        id: 'e8',
        from: 'triage',
        to: 'report',
        kind: 'success',
        label: null,
        condition: { tier: 'judged', text: 'every finding replays 3/3 or the budget is spent' }
      }
    ],
    run: {
      status: 'running',
      cursor: 'triage',
      seq: 5,
      reviewRounds: 1,
      startedAt: MONKEY_STARTED,
      finishedAt: null,
      editedAt: null,
      editCount: 0,
      /* LAYER 1 — the path alone decides these five: `done`. */
      path: [
        step(1, 'preflight', null, 'success', '2026-12-01T02:12:30.000Z'),
        step(2, 'pick-tier', 'e1', 'success', '2026-12-01T02:14:00.000Z'),
        step(3, 'scope', 'e2', 'success', '2026-12-01T02:18:00.000Z'),
        step(4, 'acknowledge', 'e4', 'success', '2026-12-01T02:19:10.000Z'),
        step(5, 'loop', 'e5', 'success', '2026-12-01T02:41:00.000Z')
      ],
      /* LAYER 2 — nothing in the path mentions `report`, so only this map can
       * paint it, and it can only fill a node the path left pending. */
      states: { report: 'skipped' },
      /* The run arrived at the cursor on e6, but a step is only written when an
       * outcome is declared — so the arrival is recorded at the edge level.
       * This is the host's own split (`lastArrival` reads the previous step),
       * not a demo special case. */
      edges: { e6: 'taken' }
      /* LAYER 3 — `triage` is painted `current` by the cursor alone. The path
       * does not mention it and `run.states` deliberately does not either. */
    },
    expect: {
      nodes: {
        preflight: 'done',
        'pick-tier': 'done',
        scope: 'done',
        acknowledge: 'done',
        loop: 'done',
        triage: 'current',
        report: 'skipped'
      },
      edges: { taken: 5, candidate: 2, untaken: 1, failed: 0 }
    }
  }

  /* ------------------------------------------------------------------ */
  /* 2. a run standing on a human gate, with a failed branch behind it    */
  /* ------------------------------------------------------------------ */

  const releaseGate = {
    id: 'release-gate',
    title: 'Release the console gate',
    revision: 7,
    createdAt: '2026-12-01T09:02:00.000Z',
    updatedAt: '2026-12-01T10:26:00.000Z',
    meta: {
      enforcement: 'enforce',
      start: 'Build 4412 is staged on the VDI host and the console is idle.',
      expectedResult:
        'The smoke run is green on the staged build and the run folder is handed over with its log.'
    },
    nodes: [
      {
        id: 'brief',
        kind: 'task',
        title: 'Write the release brief',
        instruction:
          'Name the build, the host it is staged on, the two journeys the release was meant to fix, and the stop condition. A brief that lists everything is a brief nobody reads.',
        acceptance: 'Build, host, two journeys, one stop condition.',
        tools: null,
        position: { x: 40, y: 40 },
        note: null
      },
      {
        id: 'choose',
        kind: 'decide',
        title: 'Which host takes the smoke?',
        instruction:
          'The VDI host has the console gate and the real OS-level input path. The model host is faster but cannot press a hardware key. Pick from what the smoke has to prove, not from what is convenient.',
        acceptance: null,
        tools: null,
        position: { x: 320, y: 40 },
        note: null
      },
      {
        id: 'stage',
        kind: 'task',
        title: 'Stage the build on the VDI',
        instruction:
          'Copy build 4412 to the staging share, restart the console, and leave the window in the state the brief describes. Record the window title: a smoke against the wrong window is a false green.',
        acceptance: 'Window title and build number recorded in the run log.',
        tools: ['terminal_open', 'ego_navigate'],
        position: { x: 600, y: 40 },
        note: null
      },
      {
        id: 'gate',
        kind: 'human',
        title: 'Acknowledge the console gate',
        instruction:
          'A person acknowledges the gate before any keystroke reaches the console. Say which journeys will be exercised, then release the run. This node is the reason the release cannot ship itself.',
        acceptance: null,
        tools: null,
        position: { x: 880, y: 40 },
        note: 'The gate is a person, not a checkbox.'
      },
      {
        id: 'smoke',
        kind: 'check',
        title: 'Smoke the staged build',
        instruction:
          'Walk the two journeys from the brief, capture before and after each action, and replay every failure three times. A red smoke is a reason to stage the next build, not a reason to edit the test.',
        acceptance:
          'PASS only when both journeys complete and every failure replays 3/3 from its log.',
        tools: ['ego_snapshot', 'ego_click'],
        position: { x: 1160, y: 40 },
        note: null
      },
      {
        id: 'handoff',
        kind: 'delegate',
        title: 'Hand the run folder over',
        instruction:
          'Package the log, the captures, the replay commands and the stop reason. Hand it to the release owner; do not ship anything yourself.',
        acceptance: null,
        tools: null,
        position: { x: 1440, y: 40 },
        note: null
      }
    ],
    edges: [
      { id: 'f1', from: 'brief', to: 'choose', kind: 'success', label: null, condition: null },
      {
        id: 'f2',
        from: 'choose',
        to: 'stage',
        kind: 'option',
        label: 'the VDI host',
        condition: { tier: 'judged', text: 'the smoke has to press a real key' }
      },
      {
        id: 'f3',
        from: 'choose',
        to: 'handoff',
        kind: 'option',
        label: 'ship without a smoke',
        condition: { tier: 'judged', text: 'the release owner accepted the risk in writing' }
      },
      { id: 'f4', from: 'stage', to: 'gate', kind: 'success', label: null, condition: null },
      {
        id: 'f5',
        from: 'gate',
        to: 'smoke',
        kind: 'success',
        label: null,
        condition: { tier: 'host', check: 'path_exists', path: '.dsh/gate-ack' }
      },
      { id: 'f6', from: 'smoke', to: 'handoff', kind: 'success', label: null, condition: null },
      {
        id: 'f7',
        from: 'smoke',
        to: 'stage',
        kind: 'failure',
        label: null,
        condition: { tier: 'judged', text: 'the smoke went red on a journey the release touches' }
      }
    ],
    run: {
      status: 'running',
      cursor: 'gate',
      seq: 3,
      reviewRounds: 2,
      startedAt: '2026-12-01T09:04:00.000Z',
      finishedAt: null,
      editedAt: null,
      editCount: 0,
      /* LAYER 1 — three steps, three `done` nodes. */
      path: [
        step(1, 'brief', null, 'success', '2026-12-01T09:05:00.000Z'),
        step(2, 'choose', 'f1', 'success', '2026-12-01T09:09:00.000Z'),
        step(3, 'stage', 'f2', 'success', '2026-12-01T09:21:00.000Z')
      ],
      /* LAYER 2 — the previous smoke went red: the node is `failed` even though
       * this run has never stood on it, because the evidence is still on disk. */
      states: { smoke: 'failed' },
      /* The run arrived on `gate` via f4, but arriving is not a declared
       * outcome, so no step records it. Edge-level fallback again — plus the
       * genuinely failed f7, which is the red dashed branch on screen. */
      edges: { f4: 'taken', f7: 'failed' }
      /* LAYER 3 — `gate` is painted `current` by the cursor alone. It is also a
       * human node, so the canvas has to show the release control. */
    },
    expect: {
      nodes: {
        brief: 'done',
        choose: 'done',
        stage: 'done',
        gate: 'current',
        smoke: 'failed',
        handoff: 'pending'
      },
      /* f1 and f2 are `taken` from the path's `via`; f4 and f7 come from the
       * map; f5 is the cursor's own out-edge, so it is `candidate`; f3 and f6
       * are the two genuinely untaken ones. Seven edges: 3 + 1 + 1 + 2. */
      edges: { taken: 3, candidate: 1, untaken: 2, failed: 1 }
    }
  }

  /* ------------------------------------------------------------------ */
  /* 3. one of every node kind, in a row, for shape regressions           */
  /* ------------------------------------------------------------------ */
  /*
   * Authored positions on purpose: `palette` is not a graph, it is a specimen
   * sheet, so the harness renders it with `layout=raw`. Everything else runs
   * through the product's own `autoLayout`.
   *
   * The titles are the ones that used to be cut by the slanted silhouettes.
   * The diamond was then dropped entirely in favour of a labelled chip, so the
   * cards are all the same width now — but the titles stay long on purpose:
   * they are what a future silhouette change would clip first.
   */

  /* One row means one line of centres. Every kind is now the same 216x104
   * card — the diamond and the parallelogram were dropped, so nothing is
   * taller than anything else any more and the card tops line up directly.
   * The self-check still asserts the CENTRES, not the tops, so a future kind
   * that is taller again does not silently make this sheet crooked. */
  const rowY = 40

  /* Distinctness is CONTRACT, not taste: t1's brief says kinds must stay
   * visually distinct, but the way that got satisfied changed — the diamond
   * and the parallelogram were removed and replaced by a labelled chip plus a
   * coloured dot. So the specimen sheet does not assert "a diamond"; it
   * asserts that the five kinds are DISTINGUISHABLE from each other on the
   * properties that actually survive a screenshot: card silhouette, the kind
   * chip's text, and the chip's mark colour. Expressing it that way means a
   * future shape change is free as long as kinds stay apart, and an accidental
   * collapse to five identical rectangles fails here instead of needing a
   * human to squint at palette.png. */
  const KINDS = ['task', 'check', 'decide', 'delegate', 'human']
  const palette = {
    id: 'node-palette',
    title: 'Node palette',
    revision: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    meta: { enforcement: 'enforce', start: '', expectedResult: '' },
    expect: {
      /* Five cards, all pending: this sheet is a specimen, not a run. Listing
       * them by id rather than a bare count means a missing node is named in
       * the failure message instead of only changing a number. */
      nodes: {
        'task-example': 'pending',
        'check-example': 'pending',
        'decide-example': 'pending',
        'delegate-example': 'pending',
        'human-example': 'pending'
      },
      edges: { taken: 0, candidate: 0, untaken: 3, failed: 0 },
      row: true,
      kinds: KINDS
    },
    nodes: [
      {
        id: 'task-example',
        kind: 'task',
        title: 'Check the rig, not the app',
        instruction: 'A task: plain rectangle, title, state line.',
        acceptance: null,
        tools: null,
        position: { x: 40, y: rowY },
        note: null
      },
      {
        id: 'check-example',
        kind: 'check',
        title: 'Triage what came back',
        instruction: 'A check: doubled left and right edges, like a document.',
        acceptance: null,
        tools: null,
        position: { x: 296, y: rowY },
        note: null
      },
      {
        id: 'decide-example',
        kind: 'decide',
        title: 'Which tier does this run need?',
        instruction: 'A decide: diamond, wide enough for its own title and branch chips.',
        acceptance: null,
        tools: null,
        position: { x: 552, y: rowY },
        note: null
      },
      {
        id: 'delegate-example',
        kind: 'delegate',
        title: 'Hand the report over',
        instruction: 'A delegate: parallelogram, short edges slanted.',
        acceptance: null,
        tools: null,
        position: { x: 1104, y: rowY },
        note: null
      },
      {
        id: 'human-example',
        kind: 'human',
        title: 'Acknowledge the gate',
        instruction: 'A human: stadium, the only kind a person has to release.',
        acceptance: null,
        tools: null,
        position: { x: 1408, y: rowY },
        note: null
      }
    ],
    /* Only so the decide can show its branch chips: `branchesFor` reads option
     * edges, and the chips were the other thing the clip-path cut. */
    edges: [
      {
        id: 'p1',
        from: 'decide-example',
        to: 'task-example',
        kind: 'option',
        label: 'deterministic',
        condition: { tier: 'judged', text: 'it has to be reproduced later' }
      },
      {
        id: 'p2',
        from: 'decide-example',
        to: 'delegate-example',
        kind: 'option',
        label: 'dumb',
        condition: { tier: 'judged', text: 'crashes and blank screens only' }
      },
      {
        id: 'p3',
        from: 'decide-example',
        to: 'human-example',
        kind: 'option',
        label: 'brilliant',
        condition: { tier: 'judged', text: 'a journey a person would take' }
      }
    ],
    run: { status: 'review', cursor: null, seq: 0, path: [], states: {}, edges: {} }
  }

  /* The state the user actually meets first: a plan the agent proposed and
   * nobody has approved. Same graph as release-gate, run reset to `review`, so
   * the screenshot proves the review bar and the feedback field render against
   * a real seven-node plan rather than a toy.
   */
  const inReview = Object.assign({}, releaseGate, {
    id: 'release-gate-review',
    title: 'Release the console gate',
    run: { status: 'review', cursor: null, seq: 0, reviewRounds: 1, startedAt: null, finishedAt: null, editedAt: null, editCount: 0, path: [], states: {}, edges: {} }
  })

  /* The first minute of a new plan. `blankDraft()` on the host seeds exactly
   * this shape — one step named from the dictionary, no edges, no run — and it
   * had never been on a screenshot, because every other fixture carries a
   * history that a brand-new plan does not have yet.
   */
  const blank = {
    id: 'blank',
    title: 'Untitled plan',
    revision: 1,
    meta: { enforcement: 'enforce', start: '', expectedResult: '' },
    nodes: [
      {
        id: 'start',
        kind: 'task',
        title: 'New step',
        instruction: 'Describe what happens in this step.',
        position: { x: 96, y: 96 }
      }
    ],
    edges: [],
    run: { status: 'review', cursor: null, seq: 0, reviewRounds: 1, startedAt: null, finishedAt: null, editedAt: null, editCount: 0, path: [], states: {}, edges: {} }
  }

  window.__DEMO_FIXTURES__ = {
    'monkey-testing': monkeyTesting,
    'release-gate': releaseGate,
    'release-gate-review': inReview,
    blank: blank,
    palette: palette
  }
})()
