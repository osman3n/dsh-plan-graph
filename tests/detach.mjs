// Focused probe for the captain's load-bearing rule (protocol.md §15 + §20.1):
//   * the *command handler* clears the guard cache SYNCHRONOUSLY,
//     with no session/event emission and no await in between,
//   * a missing cache entry means "no guard", not "deny everything".
// Deliberately does NOT emit `command/run`, so only the handler can be the cause.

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

const workspace = await mkdtemp(join(tmpdir(), 'plangraph-off-'))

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

const session = { id: 'sess-off', header: { cwd: workspace } }
const agent = { id: session.id, session }
const guard = registered.guards[0]
const command = registered.commands[0]

// --- build and approve a run so the cache holds a real allowlist -------------
const submit = registered.tools.find((t) => t.name === 'plan_graph_submit')
const graph = {
  title: 'Off probe',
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
check('submit accepted', submitted.ok === true, JSON.stringify(submitted).slice(0, 300))

// Approve through the panel service, which is the only way a run starts.
const panel = registered.provided.find((entry) => entry.name === 'plangraph')?.service
check('panel service provided on the plugin context', panel !== undefined)
const approved = await panel.approve({ graphId: submitted.graphId, baseRevision: 1, sessionId: session.id })
check('approve starts the run', approved.ok === true && approved.status === 'running', JSON.stringify(approved))

// The cache now denies bash — proof there is something to clear.
check('guard denies bash while running', typeof guard({ name: 'bash', agent }) === 'string', String(guard({ name: 'bash', agent })))
check('guard allows read_file while running', guard({ name: 'read_file', agent }) === undefined)

// --- the load-bearing check: handler only, no event, no tick ----------------
const detached = await command.handler({ agent, rawInput: 'off', attachments: [] })
check('/graphy off succeeds', detached.kind === 'success', detached.text)
check(
  'handler alone cleared the guard cache (no command/run emitted)',
  guard({ name: 'bash', agent }) === undefined,
  String(guard({ name: 'bash', agent })),
)
check(
  'the graph file and its run survive a plain off',
  await (async () => {
    const read = registered.tools.find((t) => t.name === 'plan_graph_read')
    const result = await read.execute({ graphId: submitted.graphId }, { agent })
    return result.ok === true && result.status === 'running' && result.cursor?.id === 'survey'
  })(),
)
check(
  'off names the node the run will resume at',
  detached.text.includes('survey') && detached.text.includes('resumes where it stopped'),
  detached.text,
)

// --- a missing entry means "no guard", never "deny everything" --------------
const stranger = { id: 'never-seen', session: { id: 'never-seen', header: { cwd: workspace } } }
check('unknown session is unguarded', guard({ name: 'bash', agent: stranger }) === undefined)
check('unknown session is unguarded for read_file too', guard({ name: 'read_file', agent: stranger }) === undefined)
check('guard survives a malformed execution', guard({}) === undefined && guard(undefined) === undefined)

await rm(workspace, { recursive: true, force: true })

console.log(`${pass} passed, ${fail} failed`)
if (fail > 0) process.exitCode = 1
