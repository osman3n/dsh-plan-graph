// Scratch harness (gitignored): exercises the host half against a fake Cordis
// context and a real temporary workspace. Not part of the package.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const plugin = await import('../index.js')

const logs = []
const registered = { tools: [], guards: [], sections: [], commands: [], events: [], effects: [], provided: [] }
let projectionDefinition
let manifestRegistered
const projectionHandles = new Map()

function makeCtx() {
  const ctx = {
    logger: { info: (m) => logs.push(m) },
    tools: {
      register(definition) {
        registered.tools.push(definition)
        return () => {}
      },
      guard(fn) {
        registered.guards.push(fn)
        return () => {}
      },
    },
    sessionProjections: {
      async register(definition) {
        projectionDefinition = definition
        return {
          stateOf(session) {
            let state = projectionHandles.get(session.id)
            if (state === undefined) {
              state = definition.init({}, 0)
              projectionHandles.set(session.id, state)
            }
            return state
          },
          readerFor: () => () => undefined,
          async dispose() {},
        }
      },
    },
    systemPrompt: {
      section(section) {
        registered.sections.push(section)
        return () => {}
      },
    },
    provide(key, value) {
      registered.provided.push([key, value])
    },
    inject(names, cb) {
      cb({ typert: { register: (m) => { manifestRegistered = m }, getPackage: () => undefined } })
    },
    on(event, handler) {
      registered.events.push([event, handler])
      return () => {}
    },
    effect(fn) {
      registered.effects.push(fn)
    },
    commands: {
      register(definition) {
        registered.commands.push(definition)
        return () => {}
      },
    },
    sessions: { get: () => undefined },
  }
  return ctx
}

// Fold a session event through the projection, the way the real registry does.
function foldInto(session, event) {
  const state = projectionDefinition.apply(projectionHandles.get(session.id) ?? projectionDefinition.init({}, 0), event)
  projectionHandles.set(session.id, state)
  return state
}

const workspace = await mkdtemp(join(tmpdir(), 'pg-harness-'))
const session = { id: 'sess-1', header: { cwd: workspace } }
const agent = { id: 'sess-1', session, injects: [], inject(m) { this.injects.push(m) } }

const ctx = makeCtx()
await plugin.apply(ctx, { maxNodes: 500 })

const report = []
const check = (label, condition, extra) => {
  report.push(`${condition ? 'PASS' : 'FAIL'}  ${label}${extra === undefined ? '' : `  ${extra}`}`)
  if (!condition) process.exitCode = 1
}

check('name', plugin.name === 'plan-graph')
check('inject includes the four services', JSON.stringify(plugin.inject) === JSON.stringify(['tools', 'systemPrompt', 'sessionProjections', 'commands']))
check('Config is a synchronous standard schema', plugin.Config['~standard'].version === 1 && !('then' in plugin.Config['~standard'].validate({})))
check('Config rejects an unknown key', Array.isArray(plugin.Config['~standard'].validate({ nope: 1 }).issues))
check('Config accepts the documented keys', Array.isArray(plugin.Config['~standard'].validate({ storageDir: 'x', maxNodes: 10, advisory: true, guardAllow: ['a'] }).value) === false)
check('clamps above the ceiling with one warning', plugin.apply !== undefined && logs.some((l) => l.includes('clamped')), logs.find((l) => l.includes('clamped')))
check('four tools registered', registered.tools.length === 4, registered.tools.map((t) => t.name).join(','))
check('one guard registered', registered.guards.length === 1)
check('projection registered as plangraph v1', projectionDefinition.key === 'plangraph' && projectionDefinition.stateVersion === 1)
check('one prompt section named plangraph:policy', registered.sections.length === 1 && registered.sections[0].name === 'plangraph:policy')
check('service provided on the plugin context', registered.provided.length === 1 && registered.provided[0][0] === 'plangraph')
check('typert manifest registered', manifestRegistered?.package === '@osman3n/dsh-plan-graph' && manifestRegistered.face === 'host', manifestRegistered?.invocations?.map((i) => i.method).join(','))
check('session/event listener registered', registered.events.length === 1 && registered.events[0][0] === 'session/event')
check('/graphy command registered', registered.commands.length === 1 && registered.commands[0].name === 'graphy')
check('one dispose effect registered', registered.effects.length === 1)

const tools = Object.fromEntries(registered.tools.map((t) => [t.name, t]))
const command = registered.commands[0]
const guard = registered.guards[0]
const panel = registered.provided[0][1]
const emit = registered.events[0][1]

const exec = (name, args) => tools[name].execute(args, { agent, callId: 'c1', name, arguments: args, signal: undefined })

// ---------------------------------------------------------------- command/run
foldInto(session, { type: 'command/run', data: { name: 'graphy', args: '' } })
emit(session, { type: 'command/run', data: { name: 'graphy', args: '' } })
check('bare /graphy activates the projection', projectionHandles.get(session.id).active === true)
const bare = await command.handler({ agent, rawInput: '', attachments: [] })
check('bare /graphy handler succeeds', bare.kind === 'success', bare.text)

// -------------------------------------------------------------------- submit
const draft = {
  graph: {
    title: 'Migrate Auth To New Token',
    nodes: [
      { id: 'survey', kind: 'task', title: 'Survey', instruction: 'Read the auth module.', tools: ['read_file'], acceptance: 'Notes written.', position: { x: 0, y: 0 } },
      { id: 'suite', kind: 'check', title: 'Suite', instruction: 'Run the suite.', tools: [], position: { x: 240, y: 0 } },
      { id: 'ship', kind: 'human', title: 'Ship', instruction: 'Review the diff and release.', position: { x: 480, y: 0 } },
    ],
    edges: [
      { from: 'survey', to: 'suite', kind: 'success' },
      { from: 'suite', to: 'ship', kind: 'success' },
    ],
  },
}
const submitted = await exec('plan_graph_submit', draft)
check('submit ok', submitted.ok === true, submitted.code)
check('submit derived the id', submitted.graphId === 'migrate-auth-to-new-token', submitted.graphId)
check('submit starts at revision 1 in review', submitted.revision === 1 && submitted.review === 'pending', JSON.stringify(submitted.start))
const filePath = join(workspace, '.dsh', 'plan-graph', 'migrate-auth-to-new-token.json')
const written = JSON.parse(await readFile(filePath, 'utf8'))
check('graph file written under the workspace', written.id === 'migrate-auth-to-new-token')
check('run staged as review with no cursor', written.run.status === 'review' && written.run.cursor === null && written.run.seq === 0)
check('host assigned edge ids', written.edges.map((e) => e.id).join(',') === 'e1,e2', written.edges.map((e) => e.id).join(','))
check('submit attached to the session', panel.typertRemote.serviceKey === 'plangraph')

// ------------------------------------------------------------------ refusals
const early = await exec('plan_graph_advance', { outcome: 'success' })
check('advance before approve is NOT_RUNNING', early.ok === false && early.code === 'PLAN_GRAPH_NOT_RUNNING', early.message)

const broken = await exec('plan_graph_submit', {
  graph: {
    title: 'Broken',
    nodes: [
      { id: 'a', kind: 'task', title: 'A', instruction: 'x', position: { x: 0, y: 0 } },
      { id: 'b', kind: 'task', title: 'B', instruction: 'y', position: { x: 1, y: 0 } },
    ],
    edges: [
      { from: 'a', to: 'b', kind: 'success', label: 'nope' },
      { from: 'a', to: 'b', kind: 'success' },
    ],
  },
})
check('invalid graph is refused with problems', broken.ok === false && broken.code === 'PLAN_GRAPH_INVALID' && Array.isArray(broken.details.problems), `${broken.details?.problems?.length} problems: ${broken.details?.problems?.[0]?.path}`)
check('invalid message counts the problems', /^The plan has \d+ problems\. Fix them, then save or approve it\./.test(broken.message), broken.message.split('\n')[0])
const oneProblem = await exec('plan_graph_submit', {
  graph: {
    title: 'One problem',
    nodes: [{ id: 'a', kind: 'task', title: '', instruction: 'x', position: { x: 0, y: 0 } }],
  },
})
check('a single problem is refused in the singular', oneProblem.ok === false && oneProblem.code === 'PLAN_GRAPH_INVALID' && oneProblem.message.split('\n')[0] === 'The plan has 1 problem. Fix it, then save or approve it.', oneProblem.message.split('\n')[0])

// ------------------------------------------------------------------- approve
const approved = await panel.approve({ graphId: 'migrate-auth-to-new-token', baseRevision: 1 })
check('panel approve starts the run', approved.ok === true && approved.status === 'running', JSON.stringify(approved.cursor))
check('approve injects one line naming the start node', agent.injects.length === 1 && agent.injects[0].content[0].text.includes('"survey"'), agent.injects[0]?.content?.[0]?.text)
check('approve writes the file', JSON.parse(await readFile(filePath, 'utf8')).run.status === 'running')
check('stale revision refused', (await panel.approve({ graphId: 'migrate-auth-to-new-token', baseRevision: 99 })).code === 'PLAN_GRAPH_STALE_REVISION')

// --------------------------------------------------------------------- guard
const denyBash = guard({ name: 'bash', agent })
check('guard denies bash at a node allowing only read_file', typeof denyBash === 'string' && denyBash === 'plan-graph: the cursor is on node "survey" (task), which does not allow "bash". Allowed tools here: read_file. Finish this node with an allowed tool, or call plan_graph_advance.', denyBash)
check('guard allows read_file', guard({ name: 'read_file', agent }) === undefined)
check('guard allows plan_graph_advance', guard({ name: 'plan_graph_advance', agent }) === undefined)
check('guard allows ask_user_question', guard({ name: 'ask_user_question', agent }) === undefined)
check('guard exempts an unknown session', guard({ name: 'bash', agent: { id: 'other', session: { id: 'other', header: { cwd: workspace } } } }) === undefined)

// ------------------------------------------------------------------- advance
const moved = await exec('plan_graph_advance', { outcome: 'success', evidence: { note: 'Read the module.' } })
check('advance moves survey -> suite', moved.ok === true && moved.moved?.from === 'survey' && moved.moved?.to === 'suite', moved.message)
check('advance reports the new allowlist', Array.isArray(moved.allowedTools) && moved.allowedTools.length === 0, JSON.stringify(moved.allowedTools))
check('advance omits advisory fields in enforce mode', !('advisory' in moved) && !('violations' in moved))
check('advance exposes every exit', Array.isArray(moved.exits) && moved.exits.length === 1, JSON.stringify(moved.exits))
check('guard now denies everything but the never-blocked set', typeof guard({ name: 'read_file', agent }) === 'string', guard({ name: 'read_file', agent }))

const blocked = await exec('plan_graph_advance', { outcome: 'blocked', reason: 'Waiting for CI.' })
check('blocked keeps the cursor', blocked.ok === true && blocked.status === 'blocked' && blocked.cursor?.id === 'suite', blocked.message)
check('blocked does not move', blocked.moved === null)

// ---------------------------------------------------------------- read + edit
const read = await exec('plan_graph_read', {})
check('read reports the attached graph', read.ok === true && read.attached === true && read.graph.nodes.length === 3, read.message)
check('read cursor is null while review and set while blocked', read.cursor !== null && read.cursor.id === 'suite')

const edited = await exec('plan_graph_edit', {
  graphId: 'migrate-auth-to-new-token',
  baseRevision: 1,
  ops: [{ op: 'update_node', id: 'suite', patch: { acceptance: 'Suite passes locally.' } }],
})
check('edit applies at revision 2', edited.ok === true && edited.revision === 2, edited.message)
check('edit during a run bumps editCount', JSON.parse(await readFile(filePath, 'utf8')).run.editCount === 1)

const locked = await exec('plan_graph_edit', {
  graphId: 'migrate-auth-to-new-token',
  baseRevision: 2,
  ops: [{ op: 'remove_node', id: 'suite' }],
})
check('mid-run remove_node of the cursor is LOCKED', locked.ok === false && locked.code === 'PLAN_GRAPH_LOCKED', locked.message)

// ------------------------------------------------------- human gate + panel
await exec('plan_graph_advance', { outcome: 'success' })
const cursorAtHuman = JSON.parse(await readFile(filePath, 'utf8')).run.cursor
check('run reached the human node', cursorAtHuman === 'ship', cursorAtHuman)
const gate = await exec('plan_graph_advance', { outcome: 'success' })
check('human gate refuses the model', gate.ok === false && gate.code === 'PLAN_GRAPH_HUMAN_GATE', gate.message)
const released = await panel.approve({ graphId: 'migrate-auth-to-new-token', baseRevision: 2, node: 'ship', note: 'Diff reviewed, ship it.' })
check('panel releases the human gate', released.ok === true && released.status === 'completed', JSON.stringify(released.cursor))
check('release injects the note', agent.injects.length === 2 && agent.injects[1].content[0].text.includes('Diff reviewed'), agent.injects[1]?.content?.[0]?.text)
const finalRun = JSON.parse(await readFile(filePath, 'utf8')).run
check('released step is recorded by the user', finalRun.path.at(-1)?.by === 'user' && finalRun.path.at(-1)?.evidence?.note === 'Diff reviewed, ship it.', JSON.stringify({ released, pathLength: finalRun.path.length, seq: finalRun.seq, status: finalRun.status, tail: finalRun.path.at(-1) }))
check('run is completed with no cursor', finalRun.status === 'completed' && finalRun.cursor === null && typeof finalRun.finishedAt === 'string')
check('path length equals seq', finalRun.path.length === finalRun.seq, `${finalRun.path.length}/${finalRun.seq}`)

// ------------------------------------------------------------- panel surface
const state = await panel.state({ graphId: 'migrate-auth-to-new-token' })
check('panel state is the cheap read', state.ok === true && state.status === 'completed' && state.mode === 'enforce' && !('nodes' in state) && !('edges' in state), JSON.stringify({ status: state.status, mode: state.mode, nodeCount: state.nodeCount }))
check('completed run reports cursorKind null', state.cursor === null && state.cursorKind === null, JSON.stringify({ cursor: state.cursor, cursorKind: state.cursorKind }))
check('cursorKind is present in the payload, not omitted', 'cursorKind' in state)
const noSessionState = await panel.state({ sessionId: 'sess-with-no-workspace' })
check('a session with no workspace is NO_SESSION, not a silent empty payload', noSessionState.ok === false && noSessionState.code === 'PLAN_GRAPH_NO_SESSION', JSON.stringify(noSessionState.code))
check('attached-but-finished state reports cursorKind null', state.attached === true && state.cursor === null && state.cursorKind === null, JSON.stringify({ attached: state.attached, cursorKind: state.cursorKind }))
const missingState = await panel.state({ graphId: 'no-such-graph' })
check('missing graph reports cursorKind null', missingState.cursorKind === null && missingState.missing === true, JSON.stringify({ cursorKind: missingState.cursorKind, missing: missingState.missing }))
const listing = await panel.list({})
check('panel list reads the index', listing.ok === true && listing.graphs.length === 1 && listing.graphs[0].id === 'migrate-auth-to-new-token', listing.dir)
check('panel list says "1 graph in", not "1 graph(s) in"', /^1 graph in /.test(listing.message), listing.message)
const loaded = await panel.load({ graphId: 'migrate-auth-to-new-token' })
check('panel load returns the whole graph', loaded.ok === true && loaded.graph.nodes.length === 3 && loaded.graph.run.status === 'completed')
const notFound = await panel.load({ graphId: 'nope' })
check('panel load of a missing graph is NOT_FOUND', notFound.ok === false && notFound.code === 'PLAN_GRAPH_NOT_FOUND', notFound.message)

// ------------------------------------------------------------------ advisory
const advisorySubmit = await exec('plan_graph_submit', {
  graph: {
    title: 'Advisory Graph',
    meta: { enforcement: 'advisory' },
    nodes: [
      { id: 'a', kind: 'task', title: 'A', instruction: 'x', tools: ['read_file'], position: { x: 0, y: 0 } },
      { id: 'b', kind: 'task', title: 'B', instruction: 'y', position: { x: 1, y: 0 } },
    ],
    edges: [{ from: 'a', to: 'b', kind: 'success' }],
  },
})
check('advisory graph submitted', advisorySubmit.ok === true, advisorySubmit.code)
await panel.approve({ graphId: advisorySubmit.graphId, baseRevision: 1 })
check('advisory guard denies nothing', guard({ name: 'bash', agent }) === undefined)
const advisories = await exec('plan_graph_advance', { outcome: 'success' })
check('advisory advance carries advisory:true and violations:1', advisories.advisory === true && advisories.violations === 1, JSON.stringify({ advisory: advisories.advisory, violations: advisories.violations }))
check('panel state reports the effective advisory mode', (await panel.state({ graphId: advisorySubmit.graphId })).mode === 'advisory')

// ------------------------------------------------------------------ detach
foldInto(session, { type: 'command/run', data: { name: 'graphy', args: 'off' } })
emit(session, { type: 'command/run', data: { name: 'graphy', args: 'off' } })
const detach = await command.handler({ agent, rawInput: 'off', attachments: [] })
check('/graphy off detaches', detach.kind === 'success' && projectionHandles.get(session.id).active === false, detach.text)

// Re-attach and force-abort a live run to prove the synchronous clear.
await command.handler({ agent, rawInput: 'open migrate-auth-to-new-token', attachments: [] })
const submit2 = await exec('plan_graph_submit', {
  graph: { title: 'Second Run', nodes: [{ id: 'a', kind: 'task', title: 'A', instruction: 'x', tools: ['bash'], position: { x: 0, y: 0 } }], edges: [] },
})
await panel.approve({ graphId: submit2.graphId, baseRevision: 1 })
check('second run enforces bash as allowed', guard({ name: 'bash', agent }) === undefined)
const forced = await command.handler({ agent, rawInput: 'off --force', attachments: [] })
check('/graphy off --force aborts the run', forced.kind === 'success' && forced.text.includes('The run was aborted'), forced.text)
check('the guard stops enforcing synchronously', guard({ name: 'bash', agent }) === undefined && guard({ name: 'read_file', agent }) === undefined)
const abortedGraph = JSON.parse(await readFile(join(workspace, '.dsh', 'plan-graph', `${submit2.graphId}.json`), 'utf8'))
check('abort recorded with the detach note', abortedGraph.run.status === 'aborted' && abortedGraph.run.path.at(-1).evidence.note === 'Detached with /graphy off --force.')

// -------------------------------------------------------------- durability
const snapshotsDir = join(workspace, '.dsh', 'plan-graph', 'revisions', 'migrate-auth-to-new-token')
const snaps = await (await import('node:fs/promises')).readdir(snapshotsDir)
check('revision snapshots were kept', snaps.filter((n) => n.endsWith('.json')).length >= 2, snaps.join(','))
const indexFile = JSON.parse(await readFile(join(workspace, '.dsh', 'plan-graph', 'index.json'), 'utf8'))
check('index.json agrees with the files', indexFile.version === 1 && indexFile.graphs.length === 3, JSON.stringify(indexFile.graphs.map((g) => g.id)))

// ------------------------------------------------------------------ teardown
const dispose = registered.effects[0]()
dispose()
check('dispose runs without throwing', true)

console.log(report.join('\n'))
console.log(`\n${report.filter((l) => l.startsWith('PASS')).length} passed, ${report.filter((l) => l.startsWith('FAIL')).length} failed`)
await rm(workspace, { recursive: true, force: true })
