// Deleting a recorded graph, against real files in a real temp workspace.
//
// The interesting cases are the two refusals: a running plan must not lose its
// file, and an unknown id must say so instead of pretending. A delete that only
// returned ok:true would pass a weaker test and leave the file behind, so this
// one reads the directory back off disk.

import { existsSync, readdirSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const plugin = await import('../index.js')

let failures = 0
const check = (name, ok, detail) => {
  if (!ok) failures += 1
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : '  ->  ' + detail}`)
}

const workspace = await mkdtemp(join(tmpdir(), 'plangraph-remove-'))
const registered = { tools: [], guards: [], sections: [], commands: [], events: [], provided: [] }
const ctx = {
  logger: { info() {}, warn() {} },
  tools: {
    register: (d) => (registered.tools.push(d), () => {}),
    guard: (fn) => (registered.guards.push(fn), () => {}),
  },
  systemPrompt: { getSectionOrder: () => 40, section: (s) => (registered.sections.push(s), () => {}) },
  sessionProjections: {
    async register(definition) {
      const map = new Map()
      return {
        stateOf(session) {
          if (!map.has(session.id)) map.set(session.id, definition.init(session.header ?? {}, 0))
          return map.get(session.id)
        },
        readerFor: () => () => ({}),
        async dispose() {},
      }
    },
  },
  commands: { register: (d) => (registered.commands.push(d), () => {}) },
  on(e, h) { registered.events.push({ e, h }); return () => {} },
  effect(f) { const d = f(); return () => { if (typeof d === 'function') d() } },
  inject: (_s, cb) => cb(ctx),
  provide: (n, s) => registered.provided.push({ n, s }),
  get: () => undefined,
  root: {},
}

await plugin.apply(ctx, {})

const session = { id: 'sess-remove', header: { cwd: workspace } }
const agent = { id: session.id, session }
const panel = registered.provided.find((e) => e.n === 'plangraph').s
const exec = (name, args) => registered.tools.find((t) => t.name === name).execute(args, { agent })

const twoNode = (title) => ({
  title,
  nodes: [
    { id: 'a', kind: 'task', title: 'A', instruction: 'Do A.' },
    { id: 'b', kind: 'task', title: 'B', instruction: 'Do B.' },
  ],
  edges: [{ from: 'a', to: 'b', kind: 'success' }],
})

const dir = join(workspace, '.dsh', 'plan-graph')
const files = () => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'index.json') : [])

// -- a review graph deletes cleanly, index and all --------------------------
const doomed = await exec('plan_graph_submit', { graph: twoNode('Doomed') })
check('the graph was written to disk before deleting', files().some((f) => f.includes(doomed.graphId)), files().join(','))
const removed = await panel.discard({ graphId: doomed.graphId })
check('remove reports ok', removed.ok === true, removed.message)
check('the file is actually gone', !files().some((f) => f.includes(doomed.graphId)), files().join(','))
const listed = await panel.list({})
check('a deleted graph is no longer listed', !(listed.graphs || []).some((g) => g.id === doomed.graphId), (listed.graphs || []).map((g) => g.id).join(','))

// -- deleting twice is "not found", not a second success --------------------
const again = await panel.discard({ graphId: doomed.graphId })
check('deleting an unknown id refuses', again.ok === false && again.code === 'PLAN_GRAPH_NOT_FOUND', again.code)

// -- a RUNNING graph must keep its file -------------------------------------
const live = await exec('plan_graph_submit', { graph: twoNode('Live') })
await panel.approve({ graphId: live.graphId, baseRevision: 1 })
const state = await panel.state({ graphId: live.graphId })
/* `state` puts the run status at the TOP level (`status`, `cursor`), not under
   a `run` key — the first draft of this test read `state.run` and measured
   undefined against undefined. */
check('the live graph really is running', state.status === 'running', state.status)
const refused = await panel.discard({ graphId: live.graphId })
check('a running graph refuses to be deleted', refused.ok === false && refused.code === 'PLAN_GRAPH_RUN_ACTIVE', refused.code)
check('the refusal names the status', /running/i.test(refused.message || ''), refused.message)
check('the running file is still on disk', files().some((f) => f.includes(live.graphId)), files().join(','))

// -- and the same graph deletes once its run is over ------------------------
await exec('plan_graph_advance', { outcome: 'success' })
await exec('plan_graph_advance', { outcome: 'success' })
const done = await panel.state({ graphId: live.graphId })
check('the run finished', done.status === 'completed', done.status)
const afterDone = await panel.discard({ graphId: live.graphId })
check('a finished graph deletes', afterDone.ok === true, afterDone.message)
check('the delete says the run history went with it',
  /completed run history/.test(afterDone.message || ''), afterDone.message)
check('its file is gone too', !files().some((f) => f.includes(live.graphId)), files().join(','))

await rm(workspace, { recursive: true, force: true })

console.log('')
console.log(failures === 0 ? 'REMOVE: ALL CHECKS PASSED' : `REMOVE: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
