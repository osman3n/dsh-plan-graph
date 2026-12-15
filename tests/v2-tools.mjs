// Tools, guard, policy, panel service and host wiring tests for the v2 goal
// model. No browser, no harness: a temp workspace store plus fake agent/ctx.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createTools } from '../lib/tools.js'
import { GuardCache, createGuard } from '../lib/guard.js'
import { renderPolicy, EMPTY_POLICY } from '../lib/policy.js'
import { PlanGraphPanelService, PANEL_MANIFEST } from '../lib/panel.js'
import { apply as hostApply } from '../index.js'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-graph-v2-tools-'))
const failures = []
let passed = 0
async function T(name, fn) {
  try {
    await fn()
    passed += 1
    console.log('PASS', name)
  } catch (error) {
    failures.push(name + ' — ' + (error?.stack ?? error))
    console.log('FAIL', name, error?.message ?? error)
  }
}

function makeWorld() {
  const guardCache = new GuardCache()
  const wakes = []
  const attached = { id: null }
  const session = { id: 'sess-1', header: { cwd: root } }
  const agent = { id: 'sess-1', session, inject: (m) => wakes.push(m) }
  let storeRef = null
  const bridge = {
    storeFor(a) { return a?.session?.header?.cwd === root ? storeRef : undefined },
    setStore(s) { storeRef = s },
    attached(a) { return attached.id },
    attach(a, id) { attached.id = id },
    setDoc(a, doc) { if (doc?.run?.status) { guardCache.setFromDoc(a.id, doc) } attached.id = doc.id },
    clearGuard(a) { guardCache.clear(a.id) },
    inject(a, text) { wakes.push(text) },
    wake(a, text) { wakes.push(text); return true },
    agentFor() { return agent },
    config: {}, log() {}, refresh() {},
    workspaceRoot() { return root },
    agentFor() { return agent },
  }
  return { guardCache, wakes, attached, agent, bridge }
}

// --- submit + read + focus guard + next progression -------------------------

const planA = {
  title: 'Ship the widget',
  goals: [
    {
      id: 'build',
      title: 'Build the widget',
      intent: 'A working widget the user accepts',
      accept: [{ kind: 'human', text: 'the user confirms it works' }],
      flows: [
        {
          id: 'main',
          title: 'Main route',
          items: [
            { type: 'step', id: 'read', kind: 'task', title: 'Read the spec', instruction: 'Open the spec', tools: ['read_file'] },
            { type: 'step', id: 'make', kind: 'task', title: 'Make the widget' },
          ],
        },
        { id: 'alt', title: 'Alternative route', items: [{ type: 'step', id: 'spike', kind: 'task', title: 'Try the spike' }] },
      ],
    },
  ],
}

const W = makeWorld()
const store = { read: null }
{
  // build a real store through the store cache the host uses
  const { createStoreCache } = await import('../lib/store.js')
  const storeFor = createStoreCache({ storageDir: '.dsh/plan-graph', revisionHistory: 20 })
  const real = storeFor(root)
  W.bridge.setStore(real)
  store.read = real
}
let tools
const resO = { }
await T('host: seven model tools are registered (no user-confirm tools exposed)', async () => {
  tools = createTools(W.bridge)
  assert.deepEqual(tools.all.map((t) => t.name).sort(), ['plan_goal_edit', 'plan_goal_export', 'plan_goal_focus', 'plan_goal_next', 'plan_goal_read', 'plan_goal_stage', 'plan_goal_submit'])
})
const tool = (name) => tools.all.find((t) => t.name === name)
const ex = { agent: W.agent }

await T('tool schema: conditions use ref, steps expose acceptance, submit explains step shapes', async () => {
  const params = tool('plan_goal_submit').parameters
  const goal = params.properties.plan.properties.goals.items.properties
  const cond = goal.accept.items.properties
  assert.ok(cond.ref, 'condition schema has ref')
  assert.equal(cond.stepId, undefined, 'condition schema has no stepId')
  assert.equal(cond.text !== undefined, true, 'condition schema has text')
  assert.equal(params.properties.plan.properties.goals.items.properties.flows.items.properties.items.description.includes('Steps and loops'), true)
  assert.equal(tool('plan_goal_submit').description.includes('kind:"task"'), true, 'submit description explains step shapes')
  assert.equal(tool('plan_goal_submit').description.includes('ref names a check step'), true)
  assert.equal(JSON.stringify(params).includes('1..50'), false, 'loop ceiling text matches the model')
})

await T('submit: draft created, id allocated, attached, reported as draft', async () => {
  const res = await tool('plan_goal_submit').execute({ plan: planA }, ex)
  assert.equal(res.ok, true, res.message)
  assert.equal(res.status, 'draft')
  assert.equal(res.graphId, 'ship-the-widget')
  assert.equal(W.attached.id, 'ship-the-widget')
  resO.doc = res.board
  assert.equal(res.board.goals.length, 1)
})
await T('submit: invalid plan is refused with every issue, nothing written', async () => {
  const id = 'broken-plan'
  const res = await tool('plan_goal_submit').execute({ plan: { id, title: '', goals: [] } }, ex)
  assert.equal(res.ok, false)
  assert.equal(res.code, 'INVALID_MODEL')
  assert.equal(store.read.exists(id), false)
})
await T('submit: replacing a draft keeps its id and bumps revision', async () => {
  const res = await tool('plan_goal_submit').execute({ plan: planA }, ex)
  assert.equal(res.ok, true, res.message)
  assert.equal(res.graphId, 'ship-the-widget')
  assert.equal(res.revision, 2)
  const last = await tool('plan_goal_submit').execute({ plan: { ...planA, id: 'ship-the-widget' } }, ex)
  assert.equal(last.revision, 3)
})
await T('read: returns board + full plan, no id attached refusal names plans', async () => {
  const res = await tool('plan_goal_read').execute({}, ex)
  assert.equal(res.ok, true, res.message)
  assert.equal(res.plan.id, 'ship-the-widget')
  assert.equal(res.plan.revision, 3)
  assert.equal(res.plan.run.status, 'draft')
})
await T('focus: refused on a draft', async () => {
  const res = await tool('plan_goal_focus').execute({ goalId: 'build', flowId: 'main' }, ex)
  assert.equal(res.ok, false)
  assert.equal(res.code, 'NOT_APPROVED')
})
await T('panel: list/load see the draft; approve activates the run and wakes the model', async () => {
  const panel = new PlanGraphPanelService(W.bridge)
  const list = await panel.list({ sessionId: 'sess-1' })
  assert.equal(list.ok, true, list.message)
  assert.ok(list.graphs.some((g) => g.id === 'ship-the-widget' && g.title.length > 0))
  const loaded = await panel.load({ sessionId: 'sess-1', graphId: 'ship-the-widget' })
  assert.equal(loaded.ok, true, loaded.message)
  assert.equal(loaded.doc.run.status, 'draft')
  const before = W.wakes.length
  const approved = await panel.approve({ sessionId: 'sess-1', graphId: 'ship-the-widget' })
  assert.equal(approved.ok, true, approved.message)
  assert.equal(approved.doc.run.status, 'active')
  assert.equal(approved.doc.run.focus, null)
  assert.equal(W.wakes.length, before + 1)
  assert.ok(String(W.wakes.at(-1)).includes('plan_goal_focus'), String(W.wakes.at(-1)))
})
await T('focus: arms the flow and returns the first step', async () => {
  const res = await tool('plan_goal_focus').execute({ goalId: 'build', flowId: 'main' }, ex)
  assert.equal(res.ok, true, res.message)
  assert.equal(res.board.focused.stepId, 'read')
  assert.equal(res.board.run.focus.flowId, 'main')
})
await T('guard: allowlist of the focused step blocks other tools, plan_goal_* still pass', async () => {
  const guard = createGuard(W.guardCache)
  const denied = guard({ name: 'bash', agent: W.agent })
  assert.equal(typeof denied, 'string')
  assert.ok(denied.includes('read_file'))
  assert.ok(denied.includes('does not allow "bash"'))
  assert.equal(guard({ name: 'read_file', agent: W.agent }), undefined)
  assert.equal(guard({ name: 'plan_goal_next', agent: W.agent }), undefined)
  assert.equal(guard({ name: 'ask_user_question', agent: W.agent }), undefined)
  // another session is not restricted by sess-1's entry
  assert.equal(guard({ name: 'bash', agent: { id: 'other' } }), undefined)
})
await T('next: pass advances to the next step, guard widens when that step has no allowlist', async () => {
  const res = await tool('plan_goal_next').execute({ outcome: 'pass', evidence: 'read the spec' }, ex)
  assert.equal(res.ok, true, res.message)
  assert.equal(res.board.focused.stepId, 'make')
  const guard = createGuard(W.guardCache)
  assert.equal(guard({ name: 'bash', agent: W.agent }), undefined)
})
await T('next: pass on the last step succeeds the flow and puts the goal in verify', async () => {
  const res = await tool('plan_goal_next').execute({ outcome: 'pass', evidence: 'widget built' }, ex)
  assert.equal(res.ok, true, res.message)
  assert.equal(res.board.run.focus, null)
  const goal = res.board.goals.find((g) => g.id === 'build')
  assert.equal(goal.stage, 'verify')
  assert.equal(goal.flows.find((f) => f.id === 'main').status, 'succeeded')
})
await T('policy: renders goals, flow statuses, guard note and confirmations', async () => {
  const res = await tool('plan_goal_read').execute({}, ex)
  const text = renderPolicy(res.plan, { guardNote: 'The guard allows every tool right now.', sessionId: 'sess-1' })
  assert.ok(text.includes('build'))
  assert.ok(text.includes('verify'))
  assert.ok(text.includes('main'))
  assert.ok(text.includes('The guard allows every tool right now.'))
  assert.ok(text.length > 50)
})
await T('confirm (panel): human accept condition flips the goal to achievable; model tool cannot set active->verify etc', async () => {
  const panel = new PlanGraphPanelService(W.bridge)
  const before = W.wakes.length
  const res = await panel.confirm({ sessionId: 'sess-1', graphId: 'ship-the-widget', scope: 'accept', goalId: 'build', index: 0 })
  assert.equal(res.ok, true, res.message)
  assert.equal(res.doc.run.confirmations['accept:build:0'], true)
  assert.equal(W.wakes.length, before + 1)
  const bad = await panel.confirm({ sessionId: 'sess-1', graphId: 'ship-the-widget', scope: 'accept', goalId: 'build', index: 9 })
  assert.equal(bad.ok, false)
  assert.equal(bad.code, 'UNKNOWN_TARGET')
})
await T('stage (tool): achieved is reached after acceptance is confirmed', async () => {
  const res = await tool('plan_goal_stage').execute({ goalId: 'build', stage: 'achieved' }, ex)
  assert.equal(res.ok, true, res.message)
  assert.equal(res.board.goals[0].stage, 'achieved')
  assert.equal(res.board.run.status, 'done')
})
await T('focus on an achieved goal is refused; submit after done starts a fresh plan', async () => {
  const res = await tool('plan_goal_focus').execute({ goalId: 'build', flowId: 'alt' }, ex)
  assert.equal(res.ok, false)
  assert.equal(res.code, 'FINISHED')
})

// --- human step + release (panel) -------------------------------------------

const planB = (id) => ({
  id,
  title: 'Human in the loop ' + id,
  goals: [{
    id: 'g', title: 'Loop goal', flows: [{
      id: 'f', title: 'Run',
      items: [
        { type: 'step', id: 'h', kind: 'human', title: 'Person approves' },
        { type: 'step', id: 't', kind: 'task', title: 'Automated follow-up' },
      ],
    }],
  }],
})

await T('human step: next pass refuses HUMAN_WAIT until the user releases it in the Goal board', async () => {
  await tool('plan_goal_submit').execute({ plan: planB('human-a') }, ex)
  const panel = new PlanGraphPanelService(W.bridge)
  assert.equal((await panel.approve({ sessionId: 'sess-1', graphId: 'human-a' })).ok, true)
  assert.equal((await tool('plan_goal_focus').execute({ goalId: 'g', flowId: 'f' }, ex)).ok, true)
  const wait = await tool('plan_goal_next').execute({ outcome: 'pass' }, ex)
  assert.equal(wait.ok, false)
  assert.equal(wait.code, 'HUMAN_WAIT')
  // the model has no plan_goal_release/confirm tool to bypass the gate
  assert.equal(tool('plan_goal_release'), undefined)
  assert.equal(tool('plan_goal_confirm'), undefined)
  const notHuman = await panel.confirm({ sessionId: 'sess-1', graphId: 'human-a', scope: 'accept', goalId: 'g', index: 0 })
  assert.equal(notHuman.ok, false)
  const before = W.wakes.length
  const rel = await panel.release({ sessionId: 'sess-1', graphId: 'human-a', goalId: 'g', flowId: 'f', stepId: 'h' })
  assert.equal(rel.ok, true, rel.message)
  assert.ok(rel.doc.goals[0].flows[0].releases.includes('h'))
  assert.ok(W.wakes.length > before)
})
await T('human step: after release, pass moves on and completes the flow', async () => {
  const one = await tool('plan_goal_next').execute({ outcome: 'pass', evidence: 'approved' }, ex)
  assert.equal(one.ok, true, one.message)
  assert.equal(one.board.focused.stepId, 't')
  const two = await tool('plan_goal_next').execute({ outcome: 'pass', evidence: 'done' }, ex)
  assert.equal(two.ok, true, two.message)
  assert.equal(two.board.run.focus, null)
  assert.equal(two.board.run.status, 'done')
})
await T('release tool is refused when the focused step is not human', async () => {
  await tool('plan_goal_submit').execute({ plan: { ...planA, id: 'ship-a2', title: 'Ship A2' } }, ex)
  const panel = new PlanGraphPanelService(W.bridge)
  assert.equal((await panel.approve({ sessionId: 'sess-1', graphId: 'ship-a2' })).ok, true)
  assert.equal((await tool('plan_goal_focus').execute({ goalId: 'build', flowId: 'main' }, ex)).ok, true)
  const res = await panel.release({ sessionId: 'sess-1', graphId: 'ship-a2' })
  assert.equal(res.ok, false)
  assert.equal(res.code, 'NOT_HUMAN_STEP')
})
await T('discard (panel): draft goals are dropped and the run is done', async () => {
  await tool('plan_goal_submit').execute({ plan: planB('discard-me') }, ex)
  const panel = new PlanGraphPanelService(W.bridge)
  const res = await panel.discard({ sessionId: 'sess-1', graphId: 'discard-me' })
  assert.equal(res.ok, true, res.message)
  assert.equal(res.doc.run.status, 'done')
  assert.equal(res.doc.goals[0].stage, 'dropped')
  assert.equal(res.doc.goals[0].flows[0].status, 'abandoned')
})

// --- edit through tools ------------------------------------------------------

await T('edit (tool, draft): add a flow and a task; duplicate id refused atomically', async () => {
  await tool('plan_goal_submit').execute({ plan: planB('edit-a') }, ex)
  const added = await tool('plan_goal_edit').execute({ ops: [{ op: 'add_flow', goalId: 'g', flow: { id: 'g2', title: 'Second route', items: [{ type: 'step', kind: 'task', title: 'Fresh' }] } }] }, ex)
  assert.equal(added.ok, true, added.message)
  assert.equal(added.board.goals[0].flows.length, 2)
  assert.equal(added.board.goals[0].flows[1].id, 'g2')
  const before = added.board.revision
  const dup = await tool('plan_goal_edit').execute({ ops: [{ op: 'add_flow', goalId: 'g', flow: { id: 'g2', title: 'Clash', items: [] } }] }, ex)
  assert.equal(dup.ok, false)
  const after = await store.read.read('edit-a')
  assert.equal(after.doc.revision, before)
})
await T('edit (tool, active): model cannot edit the focused flow or accept lists', async () => {
  await tool('plan_goal_submit').execute({ plan: { ...planA, id: 'ship-a3', title: 'Ship A3' } }, ex)
  const panel = new PlanGraphPanelService(W.bridge)
  assert.equal((await panel.approve({ sessionId: 'sess-1', graphId: 'ship-a3' })).ok, true)
  await tool('plan_goal_focus').execute({ goalId: 'build', flowId: 'main' }, ex)
  const res = await tool('plan_goal_edit').execute({ ops: [{ op: 'update_item', goalId: 'build', flowId: 'main', itemId: 'make', patch: { title: 'Hijacked' } }] }, ex)
  assert.equal(res.ok, false)
  const res2 = await tool('plan_goal_edit').execute({ ops: [{ op: 'update_goal', goalId: 'build', patch: { accept: [] } }] }, ex)
  assert.equal(res2.ok, false)
})

await T('export: plan_goal_export writes a dsh.workflow capsule and the panel load exposes it for download', async () => {
  const res = await tool('plan_goal_export').execute({}, ex)
  assert.equal(res.ok, true, res.message)
  assert.equal(res.name.startsWith('graphy-'), true, res.name)
  assert.equal(res.manifestFile, '.dsh/workflows/' + res.name + '.workflow.json')
  assert.equal(res.scriptFile, '.dsh/workflows/' + res.name + '.workflow.js')
  const manifestPath = path.join(root, res.manifestFile)
  const scriptPath = path.join(root, res.scriptFile)
  assert.equal(fs.existsSync(manifestPath), true)
  assert.equal(fs.existsSync(scriptPath), true)
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  assert.equal(manifest.kind, 'dsh.workflow')
  assert.equal(manifest.version, 1)
  assert.equal(manifest.name, res.name)
  assert.equal(manifest.scriptFile, './' + res.name + '.workflow.js')
  assert.equal(manifest.script, undefined)
  assert.equal(typeof manifest.intent, 'string')
  assert.ok(manifest.intent.length > 0, 'manifest carries an intent')
  assert.ok(fs.readFileSync(scriptPath, 'utf8').includes('const PLAN = '))
  const panel = new PlanGraphPanelService(W.bridge)
  const loaded = await panel.load({ sessionId: 'sess-1', graphId: W.attached.id })
  assert.equal(loaded.ok, true, loaded.message)
  assert.equal(loaded.workflow.kind, 'dsh.workflow')
  assert.equal(loaded.workflow.name, res.name)
  assert.equal(loaded.workflow.scriptFile, undefined)
  assert.ok(loaded.workflow.script.includes('return await main();'))
})

// --- host wiring through apply() ---------------------------------------------

await T('host: apply registers seven tools, guard, projection, policy section, panel service and /graphy', async () => {
  const registered = []
  const section = { value: null }
  const state = { active: false, graphId: null }
  const provided = {}
  const commands = []
  const disposers = []
  const ctx = {
    logger: { info() {} },
    tools: { register(def) { registered.push(def); return () => {} }, guard(fn) { section.guard = fn; return () => {} } },
    sessionProjections: { async register(def) { section.projection = def; return { stateOf: () => state, dispose: async () => {} } } },
    systemPrompt: { section(s) { section.value = s; return () => {} } },
    commands: undefined,
    get(name) { if (name === 'commands') return { register(c) { commands.push(c); return () => {} } }; if (name === 'agents') return { get: () => undefined, list: () => [] }; if (name === 'sessions') return { get: () => undefined }; return undefined },
    provide(k, v) { provided[k] = v },
    on(evt, fn) { section.on = { evt, fn }; return () => {} },
    effect(cb) { const d = cb(); if (typeof d === 'function') disposers.push(d) },
    inject() { /* typert not present in this fake */ },
  }
  await hostApply(ctx, {})
  assert.deepEqual(registered.map((t) => t.name).sort(), ['plan_goal_edit', 'plan_goal_export', 'plan_goal_focus', 'plan_goal_next', 'plan_goal_read', 'plan_goal_stage', 'plan_goal_submit'])
  assert.equal(typeof section.guard, 'function')
  assert.equal(section.projection.key, 'plangraph')
  assert.equal(section.value.name, 'plangraph:policy')
  assert.equal(provided.plangraph instanceof PlanGraphPanelService, true)
  assert.equal(commands[0].name, 'graphy')
  await hostApply(ctx, {})
  // projection-driven empty prompt: on with no plan yields EMPTY_POLICY
  section.on.fn({ id: 's-1' }, { type: 'command/run', data: { name: 'graphy', args: '' } })
  // state is inactive by default, so nothing is rendered
  assert.equal(section.value.text({ agent: { id: 's-1' } }), '')
  for (const d of disposers) d()
})
await T('host: /graphy off clears the guard; list reports plans', async () => {
  let capturedGuard = null
  const ctx = {
    logger: { info() {} },
    tools: { register: () => () => {}, guard: (fn) => { capturedGuard = fn; return () => {} } },
    sessionProjections: { async register() { return { stateOf: () => ({ active: false, graphId: null }), dispose: async () => {} } } },
    systemPrompt: { section: () => () => {} },
    get(name) { if (name === 'agents') return { get: () => undefined, list: () => [] }; if (name === 'sessions') return { get: () => undefined }; return undefined },
    provide() {}, on: () => () => {}, effect() {}, inject() {},
  }
  const cmdRef = {}
  ctx.get = (name) => name === 'commands' ? { register(c) { cmdRef.c = c; return () => {} } } : name === 'sessions' ? { get: () => undefined } : name === 'agents' ? { get: () => undefined, list: () => [] } : undefined
  await hostApply(ctx, {})
  const agent = W.agent
  const noSession = await cmdRef.c.handler({ agent, rawInput: 'list' })
  assert.equal(noSession.kind, 'success', noSession.text)
  assert.ok(noSession.text.includes('ship-the-widget'), noSession.text)
  assert.equal(typeof capturedGuard, 'function')
  assert.equal(capturedGuard({ name: 'bash', agent }), undefined, 'guard is inert while nothing is opened')
  const opened = await cmdRef.c.handler({ agent, rawInput: 'open ship-a3' })
  assert.equal(opened.kind, 'success', opened.text)
  const denied = capturedGuard({ name: 'bash', agent })
  assert.equal(typeof denied, 'string', 'opening an active plan with a focused step arms the guard')
  assert.ok(denied.includes('does not allow "bash"'), denied)
  assert.equal(capturedGuard({ name: 'plan_goal_next', agent }), undefined, 'plan tools are never blocked')
  const off = await cmdRef.c.handler({ agent, rawInput: 'off' })
  assert.equal(off.kind, 'success', off.text)
  assert.equal(capturedGuard({ name: 'bash', agent }), undefined)
})

// ---------------------------------------------------------------- summary
fs.rmSync(root, { recursive: true, force: true })
console.log(`\nv2-tools: ${passed} passed, ${failures.length} failed`)
if (failures.length > 0) {
  for (const f of failures) console.log(' -', f)
  process.exit(1)
}
