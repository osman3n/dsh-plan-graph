// Second focused probe: the guard cache must be REBUILT from the projection
// after a reload / resume / fork, and a deleted file must degrade to "no guard".
//
// Simulates a fresh process by applying the plugin twice against the same
// workspace, with nothing carried over but the session log (the projection
// state, which is the only thing the session owns).

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const plugin = await import('../index.js')

let pass = 0
let fail = 0
const check = (label, ok, extra) => {
  if (ok) {
    pass += 1
  } else {
    fail += 1
    console.log(`FAIL ${label}${extra === undefined ? '' : ` :: ${extra}`}`)
  }
}

const workspace = await mkdtemp(join(tmpdir(), 'plangraph-reload-'))

/** Build a fake Cordis context; returns the registry of what the plugin wired. */
function makeContext() {
  const registered = { tools: [], guards: [], sections: [], commands: [], events: [], provided: [] }
  const handles = new Map()
  const definitionRef = { current: undefined }
  const folder = { fold: undefined }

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
        definitionRef.current = definition
        return {
          stateOf(session) {
            let state = handles.get(session.id)
            if (state === undefined) {
              state = definition.init(session.header ?? {}, 0)
              handles.set(session.id, state)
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

  return { ctx, registered, handles, definitionRef, folder }
}

const session = { id: 'sess-reload', header: { cwd: workspace } }
const agent = { id: session.id, session }

// ---------------------------------------------------------------- first boot
const first = makeContext()
await plugin.apply(first.ctx, {})

const submitA = first.registered.tools.find((t) => t.name === 'plan_graph_submit')
const submitted = await submitA.execute(
  {
    graph: {
      title: 'Reload probe',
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
    },
  },
  { agent },
)
check('submit accepted', submitted.ok === true, JSON.stringify(submitted).slice(0, 200))

const panelA = first.registered.provided.find((entry) => entry.name === 'plangraph')?.service
const approved = await panelA.approve({ graphId: submitted.graphId, baseRevision: 1, sessionId: session.id })
check('approve starts the run', approved.ok === true && approved.status === 'running')

// The session log now says "attached": a command/run for `open`, folded into a
// projection this fake keeps, exactly as the real registry would.
const projection = first.definitionRef.current
let logState = projection.init(session.header ?? {}, 0)
logState = projection.apply(logState, {
  type: 'command/run',
  data: { name: 'graphy', args: ` open ${submitted.graphId}` },
})
first.handles.set(session.id, logState)
check('session log says attached', logState.active === true && logState.graphId === submitted.graphId, JSON.stringify(logState))

// --------------------------------------------------------------- second boot
// A fresh context, the same workspace and the same session log. Nothing else
// survives: no snapshots, no guard entries, no overrides.
const second = makeContext()
await plugin.apply(second.ctx, {})
second.handles.set(session.id, logState)

const guardB = second.registered.guards[0]
check(
  'a fresh boot does not guess a guard before it has read the file',
  guardB({ name: 'bash', agent }) === undefined,
  String(guardB({ name: 'bash', agent })),
)

// Any plan_graph_* call re-reads the attached graph and rebuilds the cache.
const readB = second.registered.tools.find((t) => t.name === 'plan_graph_read')
const readResult = await readB.execute({}, { agent })
check('read finds the graph through the session log', readResult.ok === true && readResult.graph.id === submitted.graphId, JSON.stringify(readResult).slice(0, 200))
check('read reports the running cursor', readResult.status === 'running' && readResult.cursor?.id === 'survey')
check(
  'the cache is rebuilt from the file after reload',
  typeof guardB({ name: 'bash', agent }) === 'string',
  String(guardB({ name: 'bash', agent })),
)
check('the rebuilt cache still allows the node allowlist', guardB({ name: 'read_file', agent }) === undefined)

// The prompt section renders from the rebuilt snapshot, so the model gets the
// node back after a reload rather than an empty policy.
const policyText = second.registered.sections[0].text({ agent })
check('policy section renders the restored cursor', policyText.includes('"survey"') && policyText.includes('read_file'), policyText)

// ------------------------------------------- deleted file degrades to no guard
const third = makeContext()
await plugin.apply(third.ctx, {})
third.handles.set(session.id, logState)
const guardC = third.registered.guards[0]
const readC = third.registered.tools.find((t) => t.name === 'plan_graph_read')

// Warm the cache, then delete the file behind the plugin's back.
await readC.execute({}, { agent })
check('cache warm before deletion', typeof guardC({ name: 'bash', agent }) === 'string')

const store = second.registered.provided.find((entry) => entry.name === 'plangraph')?.service
const removeTarget = join(workspace, '.dsh', 'plan-graph', `${submitted.graphId}.json`)
await rm(removeTarget, { force: true })

const afterDelete = await readC.execute({}, { agent })
check('a deleted file reports NOT_FOUND', afterDelete.ok === false && afterDelete.code === 'PLAN_GRAPH_NOT_FOUND', JSON.stringify(afterDelete).slice(0, 200))
check(
  'a deleted file clears the cache instead of denying everything',
  guardC({ name: 'bash', agent }) === undefined && guardC({ name: 'read_file', agent }) === undefined,
)
check('store service is reachable for the assertion above', store !== undefined)

await rm(workspace, { recursive: true, force: true })

console.log(`${pass} passed, ${fail} failed`)
if (fail > 0) process.exitCode = 1
