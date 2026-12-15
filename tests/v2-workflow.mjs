// Goal plan → dsh.workflow export: capsule shape, generated body execution and
// disk writing. The generated body is exercised with a fake workflow `agent`
// so these tests describe the exported run semantics without a model.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildWorkflow, goalOrder, workflowName, writeWorkflow } from '../lib/workflow-export.js'

const tests = []
let passed = 0
const failures = []
async function T(name, fn) {
  tests.push({ name, fn })
}
function AsyncFunction(...parts) {
  const AsyncFunctionCtor = Object.getPrototypeOf(async function () {}).constructor
  return new AsyncFunctionCtor(...parts)
}
function steps(...ids) {
  return ids.map((id) => ({ type: 'step', id, kind: id.includes('check') ? 'check' : 'task', title: id, instruction: 'Do ' + id }))
}

function basePlan() {
  return {
    id: 'ship-it',
    title: 'Ship the workflow export',
    revision: 3,
    goals: [
      {
        id: 'root',
        title: 'Release is ready',
        parent: null,
        intent: 'Everything is green and covered.',
        accept: [
          { kind: 'check', ref: 'check-verify', text: 'verification passed' },
          { kind: 'predicate', text: 'all requirements are covered' },
        ],
        flows: [
          {
            id: 'main',
            title: 'Main route',
            items: [
              { type: 'step', id: 'work', kind: 'task', title: 'Implement', instruction: 'Write the feature.', acceptance: 'feature exists' },
              { type: 'step', id: 'check-verify', kind: 'check', title: 'Verify', instruction: 'Run the tests.' },
              { type: 'loop', id: 'fix-loop', title: 'Fix regressions', maxIterations: 2, items: steps('patch'), until: [{ kind: 'predicate', text: 'the regression is fixed' }] },
            ],
          },
          { id: 'fallback', title: 'Fallback route', items: steps('fallback-work') },
        ],
      },
      {
        id: 'child',
        title: 'Child goal is done',
        parent: 'root',
        intent: 'Prepare the details.',
        accept: [],
        flows: [{ id: 'child-main', title: 'Child flow', items: steps('child-work', 'child-check') }],
      },
    ],
  }
}

function agentWith(handlers = {}) {
  const calls = []
  const agent = async (prompt, options = {}) => {
    calls.push({ prompt, options })
    const judge = options.schema && Array.isArray(options.schema.properties && options.schema.properties.holds && [])
    if (options.schema && options.schema.properties && options.schema.properties.holds) {
      if (handlers.judge) {
        const value = await handlers.judge(prompt, options, calls)
        if (value !== undefined) return value
      }
      return { holds: true, evidence: 'evidence', justification: 'judged' }
    }
    if (handlers.step) {
      const value = await handlers.step(prompt, options, calls)
      if (value !== undefined) return value
    }
    return { outcome: 'pass', evidence: 'did ' + options.label }
  }
  return { agent, calls }
}

function run(plan, agent) {
  const built = buildWorkflow(plan)
  const fn = AsyncFunction('args', 'agent', 'phase', 'log', built.script)
  const phases = []
  const logs = []
  return fn({}, agent, (name) => phases.push(name), (line) => logs.push(line)).then((report) => ({ report, phases, logs, built }))
}

// ---------------------------------------------------------------- capsule shape
await T('build: capsule is a dsh.workflow v1 manifest with an inline script and safe name', () => {
  const plan = basePlan()
  const built = buildWorkflow(plan)
  assert.equal(built.name, 'graphy-ship-it')
  assert.match(built.name, /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)
  assert.equal(built.capsule.kind, 'dsh.workflow')
  assert.equal(built.capsule.version, 1)
  assert.equal(built.capsule.name, built.name)
  assert.equal(built.capsule.intent, 'Ship the workflow export')
  assert.ok(built.capsule.whenToUse.includes('Graphy Planner'))
  assert.equal(built.capsule.script, built.script)
  assert.ok(built.capsule.script.length > 1000)
  assert.equal(built.capsule.scriptFile, undefined, 'inline capsule carries the body, not a dangling scriptFile')
  assert.equal(built.manifest.scriptFile, './graphy-ship-it.workflow.js')
  assert.equal(built.manifest.script, undefined)
  assert.deepEqual(built.manifest.phases.map((p) => p.title), ['child · Child goal is done', 'root · Release is ready'])
  assert.deepEqual(built.manifest.tags, ['graphy-planner', 'goal-plan'])
  assert.equal(built.manifest.inputs.length, 0)
  assert.equal(built.manifest.kind, 'dsh.workflow')
  assert.equal(built.manifest.version, 1)
  assert.equal(/\bimport\s/.test(built.script), false, 'generated body has no import statements')
  assert.equal(/\bexport\s/.test(built.script), false, 'generated body has no export statements')
})

await T('build: workflow names are sanitised and clipped to 64 characters', () => {
  assert.equal(workflowName({ id: 'a/b c' }), 'graphy-a-b-c')
  assert.equal(workflowName({ id: '.' }), 'graphy-plan')
  const long = workflowName({ id: 'x'.repeat(200) })
  assert.equal(long.length, 64)
  assert.match(long, /^graphy-x+$/)
})

await T('build: goal order puts children before parents', () => {
  const plan = basePlan()
  assert.deepEqual(goalOrder(plan).map((g) => g.id), ['child', 'root'])
})

await T('build: refuses a plan without goals or title', () => {
  assert.throws(() => buildWorkflow({ title: 'x', goals: [] }), /at least one goal/)
  assert.throws(() => buildWorkflow({ id: 'x', goals: [{ id: 'a', title: 'A', flows: [] }] }), /title/)
})

// ---------------------------------------------------------------- execution semantics
await T('run: children run first, a loop repeats until its predicate holds, acceptance passes and the fallback flow is not used', async () => {
  const plan = basePlan()
  let regressionJudges = 0
  const { agent, calls } = agentWith({
    judge: (prompt) => {
      if (prompt.includes('the regression is fixed')) {
        regressionJudges += 1
        return { holds: regressionJudges >= 2, evidence: 'run ' + regressionJudges, justification: 'the flaky test ' + (regressionJudges >= 2 ? 'passes now' : 'still fails') }
      }
      return undefined
    },
  })
  const { report, phases, logs, built } = await run(plan, agent)
  assert.equal(report.achieved, true)
  assert.deepEqual(report.goals.map((g) => g.goalId), ['child', 'root'], 'children are evaluated first')
  assert.equal(report.goals[0].status, 'achieved')
  const root = report.goals[1]
  assert.equal(root.status, 'achieved')
  assert.equal(root.flow, 'main')
  assert.equal(root.flows.length, 1, 'only the first successful flow runs')
  const main = root.flows[0]
  assert.equal(main.status, 'succeeded')
  assert.equal(main.steps.work.outcome, 'pass')
  assert.equal(main.loops.length, 1)
  assert.equal(main.loops[0].loopId, 'fix-loop')
  assert.equal(main.loops[0].iterations, 2)
  assert.equal(main.loops[0].satisfied, true)
  assert.equal(main.loops[0].until[0].holds, true)
  assert.equal(regressionJudges, 2)
  assert.deepEqual(phases, ['child · Child goal is done', 'root · Release is ready'])
  assert.ok(logs.some((line) => line.includes('root achieved via flow main')))
  assert.ok(calls.some((c) => c.options.label === 'root/main/work'))
  const judgePrompts = calls.filter((c) => c.options.schema && c.options.schema.properties.holds).map((c) => c.prompt)
  assert.ok(judgePrompts.some((p) => p.includes('all requirements are covered') && p.includes('holds=true only when the evidence')))
  assert.ok(built.capsule.script.includes("outcome === 'pass'"))
})

await T('run: a failed flow falls through to the next flow of the same goal', async () => {
  const plan = {
    id: 'alt',
    title: 'Alternative route',
    goals: [
      {
        id: 'g',
        title: 'Goal with two routes',
        accept: [],
        flows: [
          { id: 'first', title: 'First', items: [{ type: 'step', id: 'a', kind: 'task', title: 'Try first' }] },
          { id: 'second', title: 'Second', items: [{ type: 'step', id: 'b', kind: 'task', title: 'Try second' }] },
        ],
      },
    ],
  }
  const { agent } = agentWith({
    step: (prompt, options) => (options.label === 'g/first/a' ? { outcome: 'fail', evidence: 'first route is blocked by a missing credential' } : undefined),
  })
  const { report } = await run(plan, agent)
  assert.equal(report.achieved, true)
  const g = report.goals[0]
  assert.equal(g.flow, 'second')
  assert.equal(g.flows.length, 2)
  assert.equal(g.flows[0].status, 'failed')
  assert.equal(g.flows[0].failure.stepId, 'a')
  assert.ok(g.flows[0].failure.evidence.includes('missing credential'))
  assert.equal(g.flows[1].status, 'succeeded')
  assert.equal(g.status, 'achieved')
})

await T('run: a loop that never meets its until-condition stops at maxIterations and blocks the goal', async () => {
  const plan = {
    id: 'exhaust',
    title: 'Loop exhaustion',
    goals: [
      {
        id: 'g',
        title: 'Keep trying',
        accept: [],
        flows: [
          {
            id: 'main',
            title: 'Main',
            items: [
              { type: 'step', id: 'attempt', kind: 'task', title: 'Attempt a fix' },
              { type: 'loop', id: 'retry', title: 'Retry', maxIterations: 2, items: steps('patch'), until: [{ kind: 'predicate', text: 'it finally works' }] },
            ],
          },
        ],
      },
    ],
  }
  const { agent, calls } = agentWith({ judge: () => ({ holds: false, evidence: 'still red', justification: 'the test still fails' }) })
  const { report } = await run(plan, agent)
  assert.equal(report.achieved, false)
  const g = report.goals[0]
  assert.equal(g.status, 'blocked')
  assert.deepEqual(g.unmet, ['all flows failed'])
  assert.equal(g.flows[0].status, 'failed')
  assert.ok(g.flows[0].failure.loopId === 'retry')
  assert.equal(g.flows[0].loops[0].iterations, 2)
  assert.equal(g.flows[0].loops[0].satisfied, false)
  assert.equal(g.flows[0].steps.patch.outcome, 'pass')
  assert.equal(calls.filter((c) => c.options.label.includes('judge-predicate#')).length, 2)
})

await T('run: human steps and human acceptance conditions are never self-confirmed', async () => {
  const humanStepPlan = {
    id: 'human-step',
    title: 'Wait for the user',
    goals: [
      {
        id: 'g',
        title: 'Release',
        accept: [],
        flows: [{ id: 'main', title: 'Main', items: [{ type: 'step', id: 'approve-release', kind: 'human', title: 'Approve the release', instruction: 'Confirm the changelog looks right.' }] }],
      },
    ],
  }
  const { agent, calls } = agentWith({
    step: (prompt, options) => ({ outcome: 'fail', evidence: 'waiting for explicit user confirmation: Approve the release' }),
  })
  const { report } = await run(humanStepPlan, agent)
  const prompt = calls[0].prompt
  assert.ok(prompt.includes('HUMAN CHECKPOINT'))
  assert.ok(prompt.includes('explicit confirmation'))
  assert.ok(prompt.includes('Do not perform the work yourself'))
  assert.equal(report.goals[0].flows[0].failure.stepId, 'approve-release')
  assert.equal(report.achieved, false)

  const humanAcceptPlan = {
    id: 'human-accept',
    title: 'Human acceptance',
    goals: [
      {
        id: 'g',
        title: 'Goal',
        accept: [{ kind: 'human', text: 'the user has approved the design' }],
        flows: [{ id: 'main', title: 'Main', items: steps('do-it') }],
      },
    ],
  }
  const judgeCalls = []
  const humanAgent = async (prompt, options) => {
    if (options.schema.properties.holds) {
      judgeCalls.push(prompt)
      return { holds: false, evidence: '', justification: 'the user has not answered yet' }
    }
    return { outcome: 'pass', evidence: 'done' }
  }
  const { report: humanReport } = await run(humanAcceptPlan, humanAgent)
  assert.equal(humanReport.goals[0].status, 'verify')
  assert.ok(humanReport.goals[0].unmet[0].includes('the user has approved the design'))
  assert.ok(humanReport.achieved === false)
  assert.ok(judgeCalls[0].includes('HUMAN condition'))
  assert.ok(judgeCalls[0].includes('Never confirm on the user'))
  assert.equal(humanReport.goals[0].accept[0].holds, false)
})

await T('run: an agent exception becomes a failed step, not a crash', async () => {
  const plan = { id: 'boom', title: 'Agent failure', goals: [{ id: 'g', title: 'G', accept: [], flows: [{ id: 'main', title: 'Main', items: steps('first') }] }] }
  const { report } = await run(plan, async () => { throw new Error('model unavailable') })
  assert.equal(report.achieved, false)
  assert.equal(report.goals[0].status, 'blocked')
  assert.ok(report.goals[0].flows[0].failure.evidence.includes('agent call failed: model unavailable'))
})

// ---------------------------------------------------------------- disk writing
await T('write: manifest + script land in <root>/.dsh/workflows and can be parsed back', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'graphy-workflow-'))
  try {
    const res = await writeWorkflow(basePlan(), dir)
    assert.equal(res.ok, true, res.message)
    assert.equal(res.name, 'graphy-ship-it')
    assert.equal(res.relativeManifest, '.dsh/workflows/graphy-ship-it.workflow.json')
    assert.equal(res.relativeScript, '.dsh/workflows/graphy-ship-it.workflow.js')
    const manifestPath = path.join(dir, '.dsh', 'workflows', 'graphy-ship-it.workflow.json')
    const scriptPath = path.join(dir, '.dsh', 'workflows', 'graphy-ship-it.workflow.js')
    assert.ok(fs.existsSync(manifestPath))
    assert.ok(fs.existsSync(scriptPath))
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    assert.equal(manifest.kind, 'dsh.workflow')
    assert.equal(manifest.version, 1)
    assert.equal(manifest.name, 'graphy-ship-it')
    assert.equal(manifest.scriptFile, './graphy-ship-it.workflow.js')
    assert.equal(typeof manifest.script, 'undefined')
    assert.equal(fs.readFileSync(scriptPath, 'utf8'), res.script)
    assert.equal(res.capsule.script, res.script)
    assert.equal(res.capsule.scriptFile, undefined)
    // the written script is valid and executable as a workflow body
    const fn = AsyncFunction('args', 'agent', 'phase', 'log', fs.readFileSync(scriptPath, 'utf8'))
    assert.equal(typeof fn, 'function')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

await T('write: refuses missing workspace / invalid plan without writing', async () => {
  const noRoot = await writeWorkflow(basePlan(), '')
  assert.equal(noRoot.ok, false)
  assert.equal(noRoot.code, 'NO_WORKSPACE')
  const invalid = await writeWorkflow({ title: 'x', goals: [] }, os.tmpdir())
  assert.equal(invalid.ok, false)
  assert.equal(invalid.code, 'WORKFLOW_INVALID')
})

let ran = 0
for (const { name, fn } of tests) {
  ran += 1
  try {
    await fn()
    passed += 1
    console.log('ok  ' + name)
  } catch (error) {
    failures.push({ name, error })
  }
}
console.log(`\nv2-workflow: ${passed} passed, ${failures.length} failed`)
if (failures.length > 0) {
  for (const failure of failures) console.error('FAIL ' + failure.name + '\n' + (failure.error && failure.error.stack ? failure.error.stack : failure.error))
  process.exit(1)
}
void ran
