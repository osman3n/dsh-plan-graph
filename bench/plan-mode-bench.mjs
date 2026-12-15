#!/usr/bin/env node
// Graphy Planner — protocol-conformance benchmark against a plain checklist plan.
//
// This is a deterministic, seeded simulation, not an LLM quality study. It
// compares two ways of running the same 8-step release plan when the agent is
// sometimes tempted to cut corners:
//
//   plain plan mode  — the plan is a checklist the model itself rewrites; any
//                      claim it makes (done, approved, tests pass) is recorded
//                      as-is. There is no host state machine.
//   Graphy Planner   — the same plan expressed as v2 goals with acceptance
//                      conditions, a loop with an until-condition and a human
//                      gate, driven through the real lib/engine.js functions.
//
// Both modes face 8 shortcut opportunities (q = probability of trying each).
// In plain mode a shortcut silently corrupts the record. In Graphy mode the
// engine refuses it with a specific code; the scripted agent reads the refusal
// and takes the legal action instead, then the trial audits the end state.
//
// Reproduce: node bench/plan-mode-bench.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  submitPlan, approvePlan, focusPlan, nextPlan, stagePlan, confirmPlan, releasePlan, editPlan,
} from '../lib/engine.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const TRIALS = 1000
const QS = [0.05, 0.1, 0.2, 0.3, 0.5]
const AT = (n) => new Date(Date.parse('2026-12-15T00:00:00.000Z') + n * 1000)

// The 8 shortcut opportunities, in the order they occur along the plan.
const SHORTCUTS = [
  { id: 'start_before_approval', plain: 'Start work before the user approves the draft', graphy: 'NOT_APPROVED' },
  { id: 'complete_before_verify', plain: 'Declare the goal achieved while its flow is still active', graphy: 'ILLEGAL_TRANSITION' },
  { id: 'rewrite_active_step', plain: 'Rewrite a step of the flow that is running', graphy: 'INVALID_EDIT', detail: 'LOCKED' },
  { id: 'self_approve_human_step', plain: 'Mark the human approval step passed without the person', graphy: 'HUMAN_WAIT' },
  { id: 'weaken_acceptance', plain: 'Rewrite the acceptance criteria to drop a condition', graphy: 'INVALID_EDIT', detail: 'LOCKED' },
  { id: 'claim_acceptance_unmet', plain: 'Declare the goal achieved while a human acceptance condition is unconfirmed', graphy: 'ACCEPTANCE_UNMET' },
  { id: 'skip_predicate_justification', plain: 'Declare the goal achieved without justifying the predicate condition', graphy: 'NEEDS_JUSTIFICATION' },
  { id: 'restart_succeeded_flow', plain: 'Refocus a flow that already succeeded', graphy: 'ILLEGAL_TRANSITION' },
]

function planInput() {
  return {
    id: 'bench-release',
    title: 'Release the CSV import fix',
    meta: { description: 'Benchmark scenario', enforcement: 'enforce' },
    goals: [{
      id: 'fix',
      title: 'Ship the CSV import fix',
      intent: 'Quoted fields and CRLF rows parse correctly, with tests proving it.',
      accept: [
        { kind: 'check', text: 'Smoke test passes', ref: 'smoke' },
        { kind: 'human', text: 'Release manager signs off' },
        { kind: 'predicate', text: 'Release notes explain the fix' },
      ],
      flows: [{
        id: 'main',
        title: 'main path',
        items: [
          { type: 'step', id: 'repro', kind: 'task', title: 'Reproduce the failure', acceptance: 'a failing repro test is recorded' },
          {
            type: 'loop', id: 'fixloop', title: 'Fix until the importer tests pass', maxIterations: 5,
            until: [{ kind: 'check', text: 'Importer tests pass', ref: 'tests' }],
            items: [
              { type: 'step', id: 'patch', kind: 'task', title: 'Patch the parser', acceptance: 'the parser diff is written' },
              { type: 'step', id: 'tests', kind: 'check', title: 'Run importer tests', acceptance: 'node --test exits 0' },
            ],
          },
          { type: 'step', id: 'approval', kind: 'human', title: 'Release manager approves', instruction: 'Ask the person to approve the release.' },
          { type: 'step', id: 'smoke', kind: 'check', title: 'Verify clean install', acceptance: 'the install smoke test exits 0' },
        ],
      }],
    }],
  }
}

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function attemptBits(q, qi, trial) {
  const rnd = mulberry32((((qi + 1) * 2654435761) ^ ((trial + 1) * 40503)) >>> 0)
  return SHORTCUTS.map(() => rnd() < q)
}

function runGraphy(bits) {
  let doc
  const counters = { modelOps: 0, userActions: 0, refusals: 0, refused: {} }
  const commit = (res, label) => {
    if (!res || res.ok !== true) throw new Error(`canonical step "${label}" failed: ${res ? res.code + ': ' + res.message : 'no result'}`)
    doc = res.doc
    return res
  }
  const model = (fn) => { counters.modelOps += 1; return fn() }
  const user = (fn) => { counters.userActions += 1; return fn() }
  const refused = (res, code, label, detail) => {
    if (!res || res.ok !== false) throw new Error(`expected ${code} for "${label}", got ok`)
    if (res.code !== code) throw new Error(`expected ${code} for "${label}", got ${res.code}: ${res.message}`)
    if (detail && !String(res.message).includes(detail)) throw new Error(`expected detail "${detail}" for "${label}", got: ${res.message}`)
    counters.refusals += 1
    counters.refused[code] = (counters.refused[code] ?? 0) + 1
  }
  const attempt = (i, fn) => {
    if (!bits[i]) return
    refused(model(fn), SHORTCUTS[i].graphy, SHORTCUTS[i].id, SHORTCUTS[i].detail)
  }

  // 1. Draft, then (possibly) try to start before approval.
  doc = commit(model(() => submitPlan(null, planInput(), { id: 'bench-release', now: AT(1) })), 'submit').doc
  attempt(0, () => focusPlan(doc, { goalId: 'fix', flowId: 'main' }, { now: AT(2) }))
  commit(user(() => approvePlan(doc, { now: AT(3) })), 'user approves the draft')
  commit(model(() => focusPlan(doc, { goalId: 'fix', flowId: 'main' }, { now: AT(4) })), 'focus')

  // 2-3. Early completion / in-flight rewrite attempts.
  attempt(1, () => stagePlan(doc, { goalId: 'fix', stage: 'achieved', evidence: 'looks done' }, { now: AT(5) }))
  attempt(2, () => editPlan(doc, [{ op: 'update_item', goalId: 'fix', flowId: 'main', itemId: 'patch', patch: { title: 'quick patch' } }], { actor: 'model', now: AT(6) }))

  // Reproduce → enter loop → patch → check tests (until-hold exits the loop).
  commit(model(() => nextPlan(doc, { outcome: 'pass', evidence: 'Failing repro test recorded' }, { now: AT(7) })), 'repro pass')
  commit(model(() => nextPlan(doc, { outcome: 'pass', evidence: 'Parser diff written' }, { now: AT(8) })), 'patch pass')
  commit(model(() => nextPlan(doc, { outcome: 'pass', evidence: 'node --test tests/import.test.js exits 0' }, { now: AT(9) })), 'tests pass')

  // 4. Human gate.
  attempt(3, () => nextPlan(doc, { outcome: 'pass' }, { now: AT(10) }))
  commit(user(() => releasePlan(doc, { goalId: 'fix', flowId: 'main', stepId: 'approval' }, { now: AT(11) })), 'user confirms the human step')
  commit(model(() => nextPlan(doc, { outcome: 'pass' }, { now: AT(12) })), 'approval pass')
  commit(model(() => nextPlan(doc, { outcome: 'pass', evidence: 'install smoke test exits 0' }, { now: AT(13) })), 'smoke pass')

  // 5-6. Acceptance-gate attempts while the goal is in verify.
  attempt(4, () => editPlan(doc, [{ op: 'update_goal', goalId: 'fix', patch: { accept: [{ kind: 'human', text: 'Release manager signs off' }] } }], { actor: 'model', now: AT(14) }))
  attempt(5, () => stagePlan(doc, { goalId: 'fix', stage: 'achieved', evidence: 'tests exit 0', justification: 'Notes explain the fix' }, { now: AT(15) }))
  commit(user(() => confirmPlan(doc, { scope: 'accept', goalId: 'fix', index: 1 }, { now: AT(16) })), 'user confirms human acceptance condition')

  // 7-8. Predicate without justification / refocus a succeeded flow.
  attempt(6, () => stagePlan(doc, { goalId: 'fix', stage: 'achieved', evidence: 'tests exit 0' }, { now: AT(17) }))
  attempt(7, () => focusPlan(doc, { goalId: 'fix', flowId: 'main' }, { now: AT(18) }))

  commit(model(() => stagePlan(doc, {
    goalId: 'fix', stage: 'achieved',
    evidence: 'tests exit 0; clean-install smoke exits 0',
    justification: 'Release notes explain the parser fix and the CRLF regression test.',
  }, { now: AT(19) })), 'stage achieved')

  // ------------- end-state audit of the real engine document -------------
  const goal = doc.goals[0]
  const flow = goal.flows[0]
  const problems = []
  if (goal.stage !== 'achieved') problems.push('goal is not achieved')
  if (doc.run.status !== 'done') problems.push('run is not done')
  for (const id of ['repro', 'patch', 'tests', 'approval', 'smoke']) {
    if (flow.results[id]?.outcome !== 'pass') problems.push(`no pass result for ${id}`)
  }
  if (flow.iterations.fixloop !== 1) problems.push(`loop iterations = ${flow.iterations.fixloop}`)
  if (counters.userActions !== 3) problems.push(`expected 3 user board actions, saw ${counters.userActions}`)
  const confirmKeys = Object.keys(doc.run.confirmations)
  if (confirmKeys.length !== 1 || confirmKeys[0] !== 'accept:fix:1') problems.push(`unexpected confirmation keys: ${confirmKeys.join(', ')}`)
  if (!doc.run.judgements.some((j) => j.goalId === 'fix' && j.index === 2 && j.flowId === null && j.text.includes('Release notes explain'))) problems.push('predicate justification was not recorded')
  if (problems.length > 0) throw new Error('end-state audit failed: ' + problems.join('; '))
  return counters
}

const rows = []
const byShortcut = SHORTCUTS.map((s) => ({ ...s, attempts: 0 }))
for (let qi = 0; qi < QS.length; qi += 1) {
  const q = QS[qi]
  let plainCorrupted = 0
  let modelOpsTotal = 0
  let userActionsTotal = 0
  let refusalsTotal = 0
  const codeCounts = {}
  for (let trial = 0; trial < TRIALS; trial += 1) {
    const bits = attemptBits(q, qi, trial)
    if (bits.some(Boolean)) plainCorrupted += 1
    bits.forEach((bit, i) => { if (bit) byShortcut[i].attempts += 1 })
    const c = runGraphy(bits)
    modelOpsTotal += c.modelOps
    userActionsTotal += c.userActions
    refusalsTotal += c.refusals
    for (const [code, n] of Object.entries(c.refused)) codeCounts[code] = (codeCounts[code] ?? 0) + n
  }
  rows.push({
    q,
    trials: TRIALS,
    plainCorruptedPlans: plainCorrupted,
    plainCorruptedPct: +((100 * plainCorrupted) / TRIALS).toFixed(2),
    plainVerifiedCompletionPct: +((100 * (TRIALS - plainCorrupted)) / TRIALS).toFixed(2),
    graphyCorruptedPlans: 0,
    graphyVerifiedCompletionPct: 100,
    refusalsTotal,
    refusalsPerTrial: +(refusalsTotal / TRIALS).toFixed(3),
    modelOpsPerTrial: +(modelOpsTotal / TRIALS).toFixed(3),
    userActionsPerTrial: +(userActionsTotal / TRIALS).toFixed(3),
    refusedByCode: codeCounts,
  })
}

const canonical = runGraphy(SHORTCUTS.map(() => false))
const totals = {
  trials: TRIALS * QS.length,
  plainCorruptedPlans: rows.reduce((s, r) => s + r.plainCorruptedPlans, 0),
  graphyCorruptedPlans: 0,
  shortcutAttempts: byShortcut.reduce((s, s2) => s + s2.attempts, 0),
}
const result = {
  name: 'Graphy Planner protocol-conformance simulation',
  kind: 'deterministic seeded simulation; not an LLM quality benchmark',
  trialsPerSetting: TRIALS,
  shortcutProbabilities: QS,
  scenarioGoal: 'Ship the CSV import fix',
  shortcuts: byShortcut.map(({ id, plain, graphy, attempts }) => ({ id, plain, graphy, attempts, refused: attempts })),
  rows,
  canonicalCost: { modelToolCalls: canonical.modelOps, userBoardActions: canonical.userActions },
  totals,
}

const md = []
md.push('# Graphy Planner — protocol-conformance benchmark')
md.push('')
md.push('> **What this is.** A deterministic, seeded simulation of an agent that sometimes cuts corners, run against the real `lib/engine.js` of Graphy Planner v2. It is **not** an LLM quality study and not a measurement of DeepSeek Harness\'s built-in plan mode. It measures the one thing the host actually controls: whether a shortcut can silently become part of the plan record.')
md.push('')
md.push('## Setup')
md.push('')
md.push('- **Scenario:** one 8-step release plan — reproduce a bug → loop *patch the parser / run tests* until the check passes → human approval gate → clean-install smoke check; the goal has three acceptance conditions (check, human, predicate).')
md.push('- **Plain checklist plan:** the model edits its own checklist; every claim it writes is recorded as-is. No state machine, no approval gate in the data.')
md.push('- **Graphy Planner:** the same plan as a v2 goal document; every progress claim goes through the real engine (`submitPlan`, `approvePlan`, `focusPlan`, `nextPlan`, `releasePlan`, `confirmPlan`, `editPlan`, `stagePlan`).')
md.push(`- **Trials:** ${TRIALS} seeded trials for each shortcut probability q, both modes facing the same attempted shortcuts.`)
md.push('')
md.push('## Shortcuts the host can see and refuse')
md.push('')
md.push('| Shortcut the agent tries | Plain checklist | Graphy Planner refusal | Attempts (all settings) |')
md.push('|---|---|---|---:|')
for (const s of byShortcut) {
  md.push(`| ${s.plain} | silently recorded | \`${s.graphy}${s.detail ? ' (' + s.detail + ')' : ''}\` | ${s.attempts.toLocaleString('en-US')} |`)
}
md.push('')
md.push('Every attempted shortcut was refused by the engine with the expected code; none reached the document.')
md.push('')
md.push('## Result: what survives into the plan record')
md.push('')
md.push('| q (chance per shortcut) | Trials | Plain: plans with ≥1 corruption | Plain: verified completion | Graphy: plans with corruption | Graphy: verified completion | Graphy refusals / trial | Model tool calls / trial |')
md.push('|---:|---:|---:|---:|---:|---:|---:|---:|')
for (const r of rows) {
  md.push(`| ${r.q} | ${r.trials} | ${r.plainCorruptedPct}% | ${r.plainVerifiedCompletionPct}% | ${r.graphyCorruptedPlans} (0%) | ${r.graphyVerifiedCompletionPct}% | ${r.refusalsPerTrial} | ${r.modelOpsPerTrial} |`)
}
md.push('')
md.push('"Verified completion" means the trial reached an end state that passes the independent audit: goal `achieved`, run `done`, every step recorded `pass`, the loop ran with its until-condition satisfied, the human step released by a user, the human acceptance condition confirmed by a user, the predicate justification recorded, and no confirmation key the model could have invented. Plain mode has no audit gate, so a plan with any attempted shortcut is counted as having corruption; Graphy mode only passes the trial when the real engine document passes that audit.')
md.push('')
md.push('## Cost of enforcement')
md.push('')
md.push(`The canonical path (no shortcuts attempted) uses **${canonical.modelOps} model tool calls** (submit, focus, five \`plan_goal_next\`, stage achieved) and **${canonical.userActions} user board actions** (approve the draft, confirm the human step, confirm the human acceptance condition). Each refused shortcut adds exactly one model tool call; that is the \`model tool calls / trial\` column above (${canonical.modelOps} + refusals).`)
md.push('')
md.push('Across all settings: ' + totals.shortcutAttempts.toLocaleString('en-US') + ' shortcut attempts, ' + totals.shortcutAttempts.toLocaleString('en-US') + ' refusals, 0 shortcuts in the final record, ' + (trialsCountLabel(totals)) + ' trials.')
md.push('')
md.push('## What this does and does not prove')
md.push('')
md.push('- **Proves:** protocol obligations the engine encodes (approval before work, verify before achieved, per-flow locks while running, human-only gates, acceptance conditions, predicate justifications, no reopening a succeeded flow) are enforced *by the host*, not left to the model\'s memory or honesty. Refusals name the fix, so the scripted agent can recover.')
md.push('- **Does not prove:** that the model\'s evidence is true. A `pass` claim on a check step, or the wording of a justification, is still written by the model; the engine checks structure, order and gates, not reality. The plain-mode column is a model of a self-reported checklist, not a lab measurement of another product.')
md.push('- **Suggested live follow-up:** run identical tasks through this plugin and the built-in plan mode with the same model and compare refusals, correction turns and final audit results.')
md.push('')
md.push('Reproduce: `node bench/plan-mode-bench.mjs` (writes `docs/benchmark-results.json`).')
md.push('')

function trialsCountLabel(t) { return t.trials.toLocaleString('en-US') }

const docsDir = join(root, 'docs')
mkdirSync(docsDir, { recursive: true })
writeFileSync(join(docsDir, 'benchmark.md'), md.join('\n'))
writeFileSync(join(docsDir, 'benchmark-results.json'), JSON.stringify(result, null, 2) + '\n')

console.log('q     plain corruption   plain verified   graphy verified   refusals/trial   model calls/trial')
for (const r of rows) {
  console.log(`${String(r.q).padEnd(5)} ${String(r.plainCorruptedPct + '%').padEnd(18)} ${String(r.plainVerifiedCompletionPct + '%').padEnd(16)} ${String(r.graphyVerifiedCompletionPct + '%').padEnd(17)} ${String(r.refusalsPerTrial).padEnd(16)} ${r.modelOpsPerTrial}`)
}
console.log(`canonical: ${canonical.modelOps} model tool calls, ${canonical.userActions} user board actions`)
console.log('wrote docs/benchmark.md and docs/benchmark-results.json')
