// A plan belongs to the conversation that made it.
//
// The switch and the prompt section are per-session, but "per-session" is easy to
// claim and easy to lose: an earlier revision adopted the newest file in the
// workspace when a chat had nothing attached, which handed one chat's plan to
// another. This probe drives the REAL command handler and the REAL projection fold
// for TWO sessions in one workspace and asserts they never see each other's plans.

import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const plugin = await import('../index.js')

const workspace = await mkdtemp(join(tmpdir(), 'plangraph-scope-'))

const registered = { tools: [], sections: [], commands: [] }
const projectionState = new Map()
let projectionDefinition = null

const ctx = {
  logger: { info() {}, warn() {} },
  tools: { register(d) { registered.tools.push(d); return () => {} }, guard() { return () => {} } },
  systemPrompt: { getSectionOrder: () => 40, section(s) { registered.sections.push(s); return () => {} } },
  sessionProjections: {
    async register(definition) {
      projectionDefinition = definition
      return {
        stateOf(session) {
          let state = projectionState.get(session.id)
          if (state === undefined) {
            state = definition.init(session.header ?? {}, 0)
            projectionState.set(session.id, state)
          }
          return state
        },
        readerFor() { return () => ({}) },
        async dispose() {},
      }
    },
  },
  commands: { register(c) { registered.commands.push(c); return () => {} } },
  on() { return () => {} },
  effect(f) { const d = f(); return () => { if (typeof d === 'function') d() } },
  inject(_s, cb) { cb(ctx) },
  provide() {},
  get() { return undefined },
  root: {},
}

await plugin.apply(ctx, {})

const failures = []
const check = (name, ok, detail) => {
  if (ok) console.log('PASS', name)
  else { failures.push(name); console.log('FAIL', name, detail === undefined ? '' : detail) }
}

const section = registered.sections.find((s) => s.name === 'plangraph:policy')
const command = registered.commands.find((c) => c.name === 'graphy')

const mk = (id) => {
  const session = { id, header: { cwd: workspace } }
  return { session, agent: { id, session } }
}
const chatA = mk('chat-a')
const chatB = mk('chat-b')

const fold = (chat, event) => {
  const current = projectionState.get(chat.session.id) ?? projectionDefinition.init({}, 0)
  projectionState.set(chat.session.id, projectionDefinition.apply(current, event))
}
const renderOnce = (chat) => {
  if (typeof section.text === 'function') return String(section.text({ agent: chat.agent }) ?? '')
  return String(section.render?.({ agent: chat.agent }) ?? '')
}
const ticks = () => new Promise((resolve) => setTimeout(resolve, 25))
const render = async (chat) => {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const text = renderOnce(chat)
    if (text.length > 0) return text
    await ticks()
  }
  return renderOnce(chat)
}

/* A workspace that already holds a saved plan is the trap: the old code reached
 * into the store for the newest one, so chat B would have adopted this. Write a
 * decoy plan file the way the store does, then confirm nothing adopts it. */
const graphDir = join(workspace, '.dsh', 'plan-graph')
await mkdir(graphDir, { recursive: true })
const decoy = {
  id: 'someone-elses-plan',
  title: 'Somebody else wrote this',
  revision: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  nodes: [{ id: 'start', kind: 'task', title: 'Their step', instruction: 'Their work.', acceptance: null, tools: null, position: { x: 0, y: 0 }, note: null }],
  edges: [],
  meta: { enforcement: 'advisory' },
  run: { status: 'running', cursor: 'start', seq: 0, reviewRounds: 0, startedAt: '2026-01-01T00:00:00.000Z', finishedAt: null, editedAt: null, editCount: 0, path: [] },
}
await writeFile(join(graphDir, 'someone-elses-plan.json'), JSON.stringify(decoy, null, 2), 'utf8')
await writeFile(
  join(graphDir, 'index.json'),
  JSON.stringify({ version: 1, dir: '.dsh/plan-graph', graphs: [{ id: decoy.id, title: decoy.title, revision: 1, nodeCount: 1, edgeCount: 0, updatedAt: decoy.updatedAt, lastStatus: 'running' }] }, null, 2),
  'utf8'
)

/* 1. Chat B arms with nothing of its own, in a workspace that has a saved plan. */
const bArmed = await command.handler({ agent: chatB.agent, rawInput: '' })
fold(chatB, { seq: 1, type: 'command/run', data: { name: 'graphy', args: '' } })

check(
  'a chat with no plan of its own is told so, not given a stranger\'s',
  /This chat has no plan attached yet/.test(String(bArmed.text ?? '')),
  JSON.stringify(bArmed).slice(0, 300)
)
check(
  'arming never adopts the workspace\'s newest plan',
  !/someone-elses-plan/.test(String(bArmed.text ?? '')),
  JSON.stringify(bArmed).slice(0, 300)
)
const bState = projectionState.get(chatB.session.id)
check('chat B is armed with no attachment', bState.active === true && bState.graphId === null, JSON.stringify(bState))

const bText = await render(chatB)
check('chat B is asked to build its own plan', /Graphy Planner is ON for this session/.test(bText), JSON.stringify(bText.slice(0, 200)))
check('chat B\'s prompt never names the stranger\'s plan', !/someone-elses-plan/.test(bText), JSON.stringify(bText.slice(0, 400)))
check('chat B\'s prompt has no current node from another chat', !/Current node/.test(bText))

/* 2. Chat B submits its own plan; chat A must stay untouched. */
const bGraph = {
  title: 'Chat B plan',
  nodes: [{ id: 'start', kind: 'task', title: 'B step', instruction: 'Do the B work.', position: { x: 80, y: 80 } }],
  edges: [],
  meta: { enforcement: 'advisory' },
}
const submitted = await registered.tools.find((d) => d.name === 'plan_graph_submit').execute(
  { graph: bGraph },
  { agent: chatB.agent }
)
/* The tool returns a structured result, not a text block: `{ok, graphId, revision,
 * ..., message}`. Asserting on `.content` here would only have proved that a
 * property name does not exist. */
check(
  'chat B can submit its own plan',
  submitted?.ok === true && submitted?.graphId === 'chat-b-plan' && /Saved as revision/.test(String(submitted?.message ?? '')),
  JSON.stringify(submitted).slice(0, 300)
)

fold(chatB, {
  seq: 2,
  type: 'tool/call',
  data: { name: 'plan_graph_submit', arguments: JSON.stringify({ graph: bGraph }) },
})

const bAfter = projectionState.get(chatB.session.id)
check('chat B is attached to the plan it submitted', bAfter.graphId === 'chat-b-plan', JSON.stringify(bAfter))

const aState = projectionState.get(chatA.session.id)
check('chat A never saw an arm event, so it is still off', aState === undefined || aState.active !== true, JSON.stringify(aState))
const aText = await render(chatA)
check('chat A\'s prompt is silent about a plan it does not own', aText.length === 0, JSON.stringify(aText.slice(0, 200)))

/* 3. The attachment is per session even when the file lives in one shared dir. */
const bPrompt = await render(chatB)
check('chat B\'s prompt names its own plan', /chat-b-plan/.test(bPrompt), JSON.stringify(bPrompt.slice(0, 300)))
check('chat B\'s prompt does not name chat A (nothing to name)', !/chat-a/.test(bPrompt))

/* 4. Disarming chat B leaves the file on disk: graphs are shared, attachment is not. */
await command.handler({ agent: chatB.agent, rawInput: 'off' })
fold(chatB, { seq: 3, type: 'command/run', data: { name: 'graphy', args: 'off' } })
const offText = await render(chatB)
check('disarming chat B silences its prompt', offText.length === 0, JSON.stringify(offText.slice(0, 160)))

const { access } = await import('node:fs/promises')
const kept = await access(join(graphDir, 'chat-b-plan.json')).then(() => true, () => false)
check('the plan file survives the dismount', kept)

/* 5. Re-arming chat B reattaches ITS plan from its own log, not the newest file. */
await command.handler({ agent: chatB.agent, rawInput: '' })
fold(chatB, { seq: 4, type: 'command/run', data: { name: 'graphy', args: '' } })
const rearmed = projectionState.get(chatB.session.id)
check('re-arming replays the attachment from this chat\'s own log', rearmed.active === true && rearmed.graphId === 'chat-b-plan', JSON.stringify(rearmed))
const rearmedText = await render(chatB)
check('the re-armed prompt is about chat B\'s plan again', /chat-b-plan/.test(rearmedText), JSON.stringify(rearmedText.slice(0, 300)))

await rm(workspace, { recursive: true, force: true })

if (failures.length === 0) console.log('\nALL CHECKS PASSED')
else { console.log('\nFAILED ' + failures.length); process.exitCode = 1 }
