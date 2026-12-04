// Prints the `state` payload at the three interesting moments so the report can
// quote real bytes rather than a hand-written sketch.

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const plugin = await import('../index.js')

const workspace = await mkdtemp(join(tmpdir(), 'plangraph-state-'))
const registered = { tools: [], guards: [], sections: [], commands: [], events: [], provided: [] }
const projectionHandles = new Map()

const ctx = {
  logger: { info() {}, warn() {} },
  tools: {
    register(d) {
      registered.tools.push(d)
      return () => {}
    },
    guard(fn) {
      registered.guards.push(fn)
      return () => {}
    },
  },
  systemPrompt: {
    getSectionOrder: () => 40,
    section(s) {
      registered.sections.push(s)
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
        readerFor() {
          return () => ({})
        },
        async dispose() {},
      }
    },
  },
  commands: {
    register(d) {
      registered.commands.push(d)
      return () => {}
    },
  },
  on(e, h) {
    registered.events.push({ e, h })
    return () => {}
  },
  effect(f) {
    const d = f()
    return () => {
      if (typeof d === 'function') d()
    }
  },
  inject(_s, cb) {
    cb(ctx)
  },
  provide(n, s) {
    registered.provided.push({ n, s })
  },
  get(n, strict) {
    if (strict === true) throw new Error(`no ${n}`)
    return undefined
  },
  root: {},
}

await plugin.apply(ctx, {})

const session = { id: 'sess-state', header: { cwd: workspace } }
const agent = { id: session.id, session }
const panel = registered.provided.find((e) => e.n === 'plangraph').s
const exec = (name, args) => registered.tools.find((t) => t.name === name).execute(args, { agent })

const submitted = await exec('plan_graph_submit', {
  graph: {
    title: 'State Probe',
    nodes: [
      { id: 'work', kind: 'task', title: 'Work', instruction: 'Do it.', position: { x: 0, y: 0 } },
      { id: 'sign-off', kind: 'human', title: 'Sign off', instruction: 'Approve.', position: { x: 240, y: 0 } },
      { id: 'ship', kind: 'task', title: 'Ship', instruction: 'Ship it.', position: { x: 480, y: 0 } },
    ],
    edges: [
      { from: 'work', to: 'sign-off', kind: 'success' },
      { from: 'sign-off', to: 'ship', kind: 'success' },
    ],
  },
})

const strip = (payload) => {
  const { ok, message, ...rest } = payload
  return JSON.stringify(rest)
}

console.log('review   ', strip(await panel.state({ graphId: submitted.graphId })))

await panel.approve({ graphId: submitted.graphId, baseRevision: 1 })
await exec('plan_graph_advance', { outcome: 'success' })
console.log('gate     ', strip(await panel.state({ graphId: submitted.graphId })))

const released = await exec('plan_graph_advance', { outcome: 'success' })
console.log('at gate  ', JSON.stringify(released.message))

await panel.approve({ graphId: submitted.graphId, baseRevision: 1, node: 'sign-off' })
console.log('released ', strip(await panel.state({ graphId: submitted.graphId })))

await exec('plan_graph_advance', { outcome: 'success' })
for (let i = 0; i < 3; i += 1) await exec('plan_graph_advance', { outcome: 'success' })
console.log('finished ', strip(await panel.state({ graphId: submitted.graphId })))

await rm(workspace, { recursive: true, force: true })
