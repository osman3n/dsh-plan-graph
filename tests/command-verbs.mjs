// `/graphy` has five verbs and four of them were never executed by any test.
//
// `off` was covered twice. `open`, `list`, `status` and `off --force` are the
// whole user-facing surface of the plugin — the way a person attaches a graph,
// lists what is there, asks where it is, and aborts a run — and nothing called
// them. That is not a coverage statistic: an untested branch is a branch whose
// message, refusal and side effects are whatever the author imagined.
//
// This drives the command the way a person would: rawInput strings, a real
// session, a real store on disk.

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const plugin = await import('../index.js')

let pass = 0
let fail = 0
const check = (label, ok, extra) => {
  if (ok) {
    pass += 1
    console.log(`  ok   ${label}`)
  } else {
    fail += 1
    console.log(`  FAIL ${label}${extra === undefined ? '' : ` :: ${extra}`}`)
  }
}

const workspace = await mkdtemp(join(tmpdir(), 'plangraph-verbs-'))

const registered = { tools: [], guards: [], sections: [], commands: [], events: [], provided: [] }
const projectionHandles = new Map()

const ctx = {
  logger: { info() {}, warn() {} },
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
  systemPrompt: {
    getSectionOrder() {
      return 40
    },
    section(section) {
      registered.sections.push(section)
      return () => {}
    },
  },
  sessionProjections: {
    async register(definition) {
      return {
        stateOf(session) {
          let state = projectionHandles.get(session.id)
          if (state === undefined) {
            state = definition.init(session.header ?? {}, 0)
            projectionHandles.set(session.id, state)
          }
          return state
        },
        readerFor(session) {
          return () => this.stateOf(session)
        },
        async dispose() {},
      }
    },
  },
  commands: {
    register(definition) {
      registered.commands.push(definition)
      return () => {}
    },
  },
  on(event, handler) {
    registered.events.push({ event, handler })
    return () => {}
  },
  effect(factory) {
    const dispose = factory()
    return () => {
      if (typeof dispose === 'function') dispose()
    }
  },
  inject(_services, callback) {
    callback(ctx)
  },
  provide(name, service) {
    registered.provided.push({ name, service })
  },
  get(name, strict) {
    if (strict === true) throw new Error(`no such service: ${name}`)
    return undefined
  },
  root: {},
}

await plugin.apply(ctx, {})

const session = { id: 'sess-verbs', header: { cwd: workspace } }
const agent = { id: session.id, session }
const command = registered.commands[0]
const submit = registered.tools.find((t) => t.name === 'plan_graph_submit')
const read = registered.tools.find((t) => t.name === 'plan_graph_read')
const panel = registered.provided.find((entry) => entry.name === 'plangraph')?.service
const guard = registered.guards[0]

/* The command's own surface, read from the registration rather than assumed. */
check('the command is /graphy', command.name === 'graphy', String(command.name))
check(
  'its hint names all five verbs',
  ['open', 'list', 'status', 'off', '--force'].every((verb) => String(command.input?.hint).includes(verb)),
  String(command.input?.hint),
)

const run = (rawInput) => command.handler({ agent, rawInput, attachments: [] })

/* --- list, on an empty workspace --------------------------------------- */
const empty = await run('list')
check('list on an empty workspace succeeds', empty.kind === 'success', empty.text)
check('and says there is nothing yet rather than printing a bare header',
  /No graphs in .* yet/.test(empty.text), empty.text)
check('naming the directory it looked in, relative to the workspace',
  empty.text.includes('.dsh/plan-graph'), empty.text)

/* --- status with nothing attached -------------------------------------- */
const idle = await run('status')
check('status with nothing attached succeeds', idle.kind === 'success', idle.text)
check('and says no graph is attached', /No graph is attached yet/.test(idle.text), idle.text)

/* --- open, with an id that does not exist ------------------------------ */
const missing = await run('open ghost-plan')
check('open <missing> succeeds: the mode is on, only the file is absent', missing.kind === 'success', missing.text)
check('and names the id it attached to', missing.text.includes('ghost-plan'), missing.text)
check('and says no file exists yet, with the directory', /no graph file exists in/.test(missing.text), missing.text)

/* --- open, with no id -------------------------------------------------- */
const noId = await run('open')
check('open with no id is refused', noId.kind === 'failure' || noId.kind === 'error', JSON.stringify(noId).slice(0, 200))
check('and the refusal is a usage line', /Usage: \/graphy open <graph-id>/.test(noId.text), noId.text)

/* --- open, with an id that breaks the pattern -------------------------- */
const badId = await run('open Not A Id')
check('open with a malformed id is refused', badId.kind === 'failure' || badId.kind === 'error', badId.text)
check('and quotes the pattern it has to match', /\^\[a-z\]\[a-z0-9-\]\{0,47\}\$/.test(badId.text), badId.text)

/* --- open an id that is 'off' or 'list' -------------------------------- */
// The verb is `words[0]`, so a graph genuinely called "list" is unreachable.
// That is a real limitation, and it should be a limitation rather than a
// surprise: `open list` attaches nothing and lists instead.
const listGraph = await run('open list')
check('a graph id that collides with a verb is treated as the verb', listGraph.kind === 'success', listGraph.text)
check('which is a limitation, not a crash', !/revision/.test(listGraph.text), listGraph.text)

/* --- submit a real graph, then list it -------------------------------- */
const graph = {
  title: 'Verb probe',
  nodes: [
    {
      id: 'survey',
      kind: 'task',
      title: 'Survey',
      instruction: 'Read only.',
      position: { x: 0, y: 0 },
      tools: ['read_file'],
    },
    { id: 'ship', kind: 'task', title: 'Ship', instruction: 'Write.', position: { x: 240, y: 0 } },
  ],
  edges: [{ from: 'survey', to: 'ship', kind: 'success' }],
}
const submitted = await submit.execute({ graph }, { agent })
check('a graph can be submitted for the rest of this test', submitted.ok === true, JSON.stringify(submitted).slice(0, 300))

const listed = await run('list')
check('list now reports one graph, in the singular', /Graphy Planner is on\. 1 graph in /.test(listed.text) && !/\(s\)/.test(listed.text), listed.text)
check('with its id, title, revision and node count on one row',
  new RegExp(`${submitted.graphId} — Verb probe \\(revision 1, 2 nodes`).test(listed.text), listed.text)
check('and reports that submitting a graph attached it, replacing the id opened earlier',
  listed.text.includes(`Attached: ${submitted.graphId}.`) && !listed.text.includes('Attached: ghost-plan.'),
  listed.text)

/* --- open the real graph ---------------------------------------------- */
const opened = await run(`open ${submitted.graphId}`)
check('open an existing graph succeeds', opened.kind === 'success', opened.text)
check('and names the id, revision and run status',
  opened.text.includes(submitted.graphId) && /revision 1, review\)/.test(opened.text), opened.text)

const listedAttached = await run('list')
check('list now names what is attached', listedAttached.text.includes(`Attached: ${submitted.graphId}.`), listedAttached.text)

/* --- status on an attached, unstarted graph --------------------------- */
const attachedStatus = await run('status')
check('status succeeds once attached', attachedStatus.kind === 'success', attachedStatus.text)
check('and reports the revision, run status and step',
  /revision 1, run review, step 0/.test(attachedStatus.text), attachedStatus.text)
check('and says the mode', /mode (enforce|advisory)/.test(attachedStatus.text), attachedStatus.text)
check('and says there is no cursor before the run starts', /No cursor\./.test(attachedStatus.text), attachedStatus.text)
check('and says what the guard allows at this node, before a node is current',
  /The guard allows every tool at this node\./.test(attachedStatus.text), attachedStatus.text)

/* --- approve, then status says where the run is ----------------------- */
const approved = await panel.approve({ graphId: submitted.graphId, baseRevision: 1, sessionId: session.id })
check('the run starts', approved.ok === true && approved.status === 'running', JSON.stringify(approved))

const runningStatus = await run('status')
check('status now reports a running run', /run running/.test(runningStatus.text), runningStatus.text)
check('naming the cursor node and its kind',
  /Cursor: node "survey" \(task\) — Survey/.test(runningStatus.text), runningStatus.text)
check('and the allowlist the guard is really enforcing',
  /The guard allows: read_file\./.test(runningStatus.text), runningStatus.text)
check('the guard refuses a tool the node does not list', typeof guard({ name: 'bash', agent }) === 'string',
  String(guard({ name: 'bash', agent })))

/* --- off without --force leaves the run alone ------------------------- */
const plain = await run('off')
check('off succeeds', plain.kind === 'success', plain.text)
check('and says the policy is gone and the guard is off',
  /The policy section is gone and the tool guard is off/.test(plain.text), plain.text)
check('and says nothing was deleted', /Nothing was deleted/.test(plain.text), plain.text)
check('and says where the run is, so it can be resumed',
  /The run is still at .* and resumes where it stopped/.test(plain.text), plain.text)
check('the guard is off afterwards', guard({ name: 'bash', agent }) === undefined, String(guard({ name: 'bash', agent })))

const afterPlain = await read.execute({ graphId: submitted.graphId }, { agent })
check('the run really is still running on disk', afterPlain.ok === true && afterPlain.status === 'running',
  JSON.stringify(afterPlain).slice(0, 200))

/* --- off --force aborts the run --------------------------------------- */
const reattach = await run(`open ${submitted.graphId}`)
check('the graph can be reattached after leaving', reattach.kind === 'success', reattach.text)

const forced = await run('off --force')
check('off --force succeeds', forced.kind === 'success', forced.text)
check('and says the run was aborted', /The run was aborted\./.test(forced.text), forced.text)
check('and does NOT say a run is still going', !/resumes where it stopped/.test(forced.text), forced.text)

const afterForce = await read.execute({ graphId: submitted.graphId }, { agent })
check('the run on disk is aborted', afterForce.ok === true && afterForce.status === 'aborted',
  JSON.stringify(afterForce).slice(0, 300))
check('and the abort is recorded on the run path',
  JSON.stringify(afterForce).includes('Detached with /graphy off --force.'),
  JSON.stringify(afterForce).slice(0, 400))
check('the graph itself was not deleted', afterForce.ok === true)

/* --- --force on a run that has already finished ----------------------- */
await run('off')
const resent = await run('open ' + submitted.graphId)
check('reattach after an aborted run succeeds', resent.kind === 'success', resent.text)
const forceAgain = await run('off --force')
check('off --force on an aborted run succeeds', forceAgain.kind === 'success', forceAgain.text)
check('and does not claim to abort anything a second time', !/The run was aborted\./.test(forceAgain.text), forceAgain.text)

/* --- off with nothing attached ---------------------------------------- */
const offIdle = await run('off')
check('off with nothing attached still succeeds', offIdle.kind === 'success', offIdle.text)
check('and does not invent a run position', !/The run is still at/.test(offIdle.text), offIdle.text)

/* --- status after a detach -------------------------------------------- */
const statusAfter = await run('status')
check('status after detaching succeeds', statusAfter.kind === 'success', statusAfter.text)
check('and says no graph is attached', /No graph is attached yet/.test(statusAfter.text), statusAfter.text)

/* --- a one-step graph is described as "1 node" --------------------- */
const oneNode = await submit.execute({
  graph: {
    title: 'Solo probe',
    nodes: [{ id: 'only', kind: 'task', title: 'Only', instruction: 'Do.', position: { x: 0, y: 0 } }],
  },
}, { agent })
check('a one-step graph can be submitted', oneNode.ok === true, JSON.stringify(oneNode).slice(0, 200))
const twoListed = await run('list')
check('a list of two graphs says "2 graphs"', /Graphy Planner is on\. 2 graphs in /.test(twoListed.text), twoListed.text)
check('and the one-step row says "1 node", not "1 nodes"', /Solo probe \(revision 1, 1 node, /.test(twoListed.text) && !/1 nodes\b/.test(twoListed.text), twoListed.text)

await rm(workspace, { recursive: true, force: true }).catch(() => {})

console.log(`${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
