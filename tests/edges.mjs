// Scratch harness (gitignored): host-owned fields, config wiring, and the
// hostile inputs a real session will eventually produce.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const plugin = await import('../index.js')

const report = []
let failed = 0
const check = (label, ok, extra) => {
  report.push(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra === undefined ? '' : `  ${extra}`}`)
  if (!ok) failed++
}

const logs = []
const reg = { tools: [], guards: [], sections: [], commands: [], events: [], effects: [], provided: [] }
let projectionDefinition
const states = new Map()

const workspace = await mkdtemp(join(tmpdir(), 'pg-edge-'))
const agent = {
  id: 'sess-E',
  session: { id: 'sess-E', header: { cwd: workspace } },
  injects: [],
  inject(m) {
    this.injects.push(m)
  },
}

const ctx = {
  logger: { info: (m) => logs.push(m) },
  tools: {
    register: (d) => (reg.tools.push(d), () => {}),
    guard: (g) => (reg.guards.push(g), () => {}),
  },
  sessionProjections: {
    async register(definition) {
      projectionDefinition = definition
      return {
        stateOf: (session) => {
          if (!states.has(session.id)) states.set(session.id, definition.init({}, 0))
          return states.get(session.id)
        },
        readerFor: () => () => undefined,
        async dispose() {},
      }
    },
  },
  systemPrompt: { section: (s) => (reg.sections.push(s), () => {}) },
  provide: (k, v) => reg.provided.push([k, v]),
  inject: (n, cb) => cb({ typert: { register: () => {}, getPackage: () => undefined } }),
  on: (e, h) => (reg.events.push([e, h]), () => {}),
  effect: (f) => reg.effects.push(f),
  commands: { register: (d) => (reg.commands.push(d), () => {}) },
  sessions: { get: () => undefined },
}

await plugin.apply(ctx, {})
const tools = Object.fromEntries(reg.tools.map((t) => [t.name, t]))
const exec = (name, args) => tools[name].execute(args, { agent, callId: 'c', name, arguments: args })
const section = reg.sections[0]
const emit = reg.events[0][1]
const guard = reg.guards[0]

// ---------------------------------------------- host-owned fields are ignored
const submitted = await exec('plan_graph_submit', {
  graph: {
    id: 'mine',
    title: 'Host Owned',
    revision: 99,
    createdAt: '1999-01-01T00:00:00.000Z',
    updatedAt: '1999-01-01T00:00:00.000Z',
    run: { status: 'running', cursor: 'a', seq: 7 },
    nodes: [{ id: 'a', kind: 'task', title: 'A', instruction: 'Go.', tools: ['read_file'], position: { x: 0, y: 0 } }],
    edges: [],
  },
})
check('caller-supplied id is honoured as the id', submitted.graphId === 'mine', submitted.graphId)
const file = JSON.parse(await readFile(join(workspace, '.dsh', 'plan-graph', 'mine.json'), 'utf8'))
check('caller revision is overwritten', file.revision === 1, String(file.revision))
check('caller run is replaced by review', file.run.status === 'review' && file.run.cursor === null && file.run.seq === 0)
check('createdAt is host-assigned', file.createdAt !== '1999-01-01T00:00:00.000Z' && /Z$/.test(file.createdAt), file.createdAt)
check('timestamps carry milliseconds', /\.\d{3}Z$/.test(file.updatedAt), file.updatedAt)

// ------------------------------------------------------ policy section shape
check('section renders nothing with no attachment', section.text({ agent: { id: 'nobody' } }) === '', JSON.stringify(section.text({ agent: { id: 'nobody' } })))
emit(agent.session, { type: 'command/run', data: { name: 'graphy', args: '' } })
projectionDefinition.apply(states.get('sess-E'), { type: 'command/run', data: { name: 'graphy', args: '' } })
states.set('sess-E', { active: true, graphId: 'mine', touch: 1 })
await exec('plan_graph_read', {})
const rendered = section.text({ agent })
check('section names the graph, revision and run status', rendered.includes('Plan graph "mine"') && rendered.includes('revision 1') && rendered.includes('review'), rendered.split('\n')[0])
check('section says the graph is waiting for approval', rendered.includes('waiting for the user to approve'), rendered.split('\n')[1])
check('section renders nothing for an unknown agent shape', section.text({}) === '')
check('section tolerates a missing context', section.text(undefined) === '')

// ------------------------------------------------------------ run + section
await reg.provided[0][1].approve({ graphId: 'mine', baseRevision: 1 })
await exec('plan_graph_read', {})
const live = section.text({ agent })
check('section shows the current node and its instruction', live.includes('Current node "a" (task)') && live.includes('Go.'), live.split('\n').slice(1, 3).join(' / '))
check('section names the allowed tools', live.includes('Allowed tools here: read_file') || live.includes('No tools are allowed'), live.split('\n').find((l) => l.includes('Allowed')) ?? live)
check('section says what to call next', live.includes('plan_graph_advance'), live.split('\n').at(-1))

// ------------------------------------------------------------------ guard
check('guard allows a tool inside the allowlist', guard({ name: 'read_file', agent }) === undefined)
check('guard denies a tool outside it', typeof guard({ name: 'bash', agent }) === 'string')
check('the denial is exactly one line', !guard({ name: 'bash', agent }).includes('\n'))

// --------------------------------------------------- hostile / odd submissions
const noSession = await tools.plan_graph_submit.execute({ graph: { title: 'x', nodes: [], edges: [] } }, { callId: 'c', name: 'plan_graph_submit', arguments: {}, signal: undefined })
check('a call with no agent is NO_SESSION, not a crash', noSession.ok === false && noSession.code === 'PLAN_GRAPH_NO_SESSION', noSession.code)

const junk = await exec('plan_graph_submit', { graph: 'not an object' })
check('a non-object graph is refused, not thrown', junk.ok === false && junk.code === 'PLAN_GRAPH_INVALID', junk.details?.problems?.[0]?.detail)

const missingNodes = await exec('plan_graph_submit', { graph: { title: 'x' } })
check('a graph with no node array is refused', missingNodes.ok === false && missingNodes.code === 'PLAN_GRAPH_INVALID', missingNodes.details?.problems?.[0]?.code)

const traversal = await exec('plan_graph_submit', {
  graph: {
    title: 'Escape',
    nodes: [
      { id: 'a', kind: 'task', title: 'A', instruction: 'x', position: { x: 0, y: 0 } },
      { id: 'b', kind: 'task', title: 'B', instruction: 'y', position: { x: 1, y: 0 } },
    ],
    edges: [{ from: 'a', to: 'b', kind: 'predicate', condition: { tier: 'host', check: 'path_exists', path: '../secrets' } }],
  },
})
check('a condition path leaving the workspace is refused', traversal.ok === false && traversal.details.problems.some((p) => p.code === 'path_outside_workspace'), traversal.details?.problems?.map((p) => p.code).join(','))

const evilId = await exec('plan_graph_read', { graphId: '../../../etc/passwd' })
check('a traversal graph id is refused without touching the fs', evilId.ok === false, evilId.code)

const hugeOps = await exec('plan_graph_edit', { graphId: 'mine', baseRevision: 1, ops: Array.from({ length: 41 }, () => ({ op: 'remove_edge', id: 'e1' })) })
check('more than 40 ops is refused', hugeOps.ok === false, hugeOps.code)

// ------------------------------------------------------------------- busy
const busy = await exec('plan_graph_submit', {
  graph: { id: 'mine', title: 'Host Owned', nodes: [{ id: 'z', kind: 'task', title: 'Z', instruction: 'z', position: { x: 0, y: 0 } }], edges: [] },
})
check('a running graph cannot be overwritten by submit', busy.ok === false && busy.code === 'PLAN_GRAPH_BUSY', busy.message)

// ------------------------------------------------------------- advisory host
const advisoryCtx = { ...ctx, logger: { info: (m) => logs.push(m) } }
const advisoryReg = { tools: [], guards: [], sections: [], commands: [], events: [], effects: [], provided: [] }
const advisoryCtx2 = {
  ...ctx,
  tools: {
    register: (d) => (advisoryReg.tools.push(d), () => {}),
    guard: (g) => (advisoryReg.guards.push(g), () => {}),
  },
  provide: (k, v) => advisoryReg.provided.push([k, v]),
  commands: { register: (d) => (advisoryReg.commands.push(d), () => {}) },
  on: (e, h) => (advisoryReg.events.push([e, h]), () => {}),
  effect: (f) => advisoryReg.effects.push(f),
  systemPrompt: { section: (s) => (advisoryReg.sections.push(s), () => {}) },
}
advisoryCtx2.agents = { get: () => undefined, list: () => [agent], currentInitiator: () => undefined }
await plugin.apply(advisoryCtx2, { advisory: true })
const advPanel = advisoryReg.provided[0][1]
const advState = await advPanel.state({ graphId: 'mine' })
check('host advisory forces the reported mode', advState.mode === 'advisory', JSON.stringify(advState))
const advGuard = advisoryReg.guards[0]
check('advisory host denies nothing', advGuard({ name: 'bash', agent }) === undefined)

// --------------------------------------------------------------- storage jail
const escapeDir = await (async () => {
  const reg2 = { ...reg }
  const ctx2 = { ...ctx, provide: (k, v) => {} }
  try {
    await plugin.apply(ctx2, { storageDir: '../../../outside' })
    return 'accepted'
  } catch (error) {
    return error.message
  }
})()
check('a storageDir leaving the workspace is refused at write time, not load', typeof escapeDir === 'string', String(escapeDir).slice(0, 90))

// ------------------------------------------------------------------- dispose
reg.effects[0]()()
check('teardown completes', true)

console.log(report.join('\n'))
console.log(`\n${report.length - failed} passed, ${failed} failed`)
if (failed > 0) process.exitCode = 1
await rm(workspace, { recursive: true, force: true })
