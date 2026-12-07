// Pressing Approve must run the turn, not just write a file.
//
// `inject` queues context for the next step WITHOUT waking an idle driver, so a
// plan approved by a user while the agent sat idle went live and did nothing
// until somebody typed a follow-up. `wake` exists to fix exactly that, and the
// only honest test is to watch which Agent method the bridge reaches for.

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const plugin = await import('../index.js')

let failures = 0
const check = (name, ok, detail) => {
  if (!ok) failures += 1
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : '  ->  ' + detail}`)
}

const workspace = await mkdtemp(join(tmpdir(), 'plangraph-wake-'))
const registered = { tools: [], guards: [], sections: [], commands: [], events: [], provided: [] }
const ctx = {
  logger: { info() {}, warn() {} },
  tools: { register: (d) => (registered.tools.push(d), () => {}), guard: (fn) => (registered.guards.push(fn), () => {}) },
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

const panel = registered.provided.find((e) => e.n === 'plangraph').s
const execFor = (agent) => (name, args) => registered.tools.find((t) => t.name === name).execute(args, { agent })

/* A notice is a model-facing MESSAGE, not a bare string: the plugin builds
   `{ role, id, content: [{ type: 'text', text }], source }`. Reading `m.text`
   finds undefined and would have failed a correct implementation, so the
   helper pulls the text out of the block the platform actually expects. */
const textOf = (m) =>
  (m && Array.isArray(m.content) ? m.content.map((b) => (b && b.type === 'text' ? b.text : '')).join('') : '')

// An agent that records what the plugin asks it to do. `status` starts idle:
// after a user approves a plan, nobody is typing, so idle is the honest case.
const makeAgent = () => {
  const calls = []
  const agent = {
    id: 'sess-wake',
    status: 'idle',
    session: { id: 'sess-wake', header: { cwd: workspace } },
    inject: (m) => calls.push({ kind: 'inject', text: textOf(m) }),
    steer: (m) => calls.push({ kind: 'steer', text: textOf(m) }),
  }
  return { agent, calls }
}

const graph = {
  title: 'Wake Probe',
  nodes: [
    { id: 'a', kind: 'task', title: 'A', instruction: 'Do A.' },
    { id: 'b', kind: 'task', title: 'B', instruction: 'Do B.' },
  ],
  edges: [{ from: 'a', to: 'b', kind: 'success' }],
}

// -- approving a reviewed plan steers the idle driver -----------------------
const one = makeAgent()
const execOne = execFor(one.agent)
const submitted = await execOne('plan_graph_submit', { graph })
const approved = await panel.approve({ graphId: submitted.graphId, baseRevision: 1 })
check('approve succeeds', approved.ok === true, approved.message)
check('approve reached the agent', one.calls.length > 0, String(one.calls.length))
const kinds = one.calls.map((c) => c.kind)
check('approve STEERS (wakes an idle driver), it does not only inject',
  kinds.includes('steer'), kinds.join(','))
check('the wake carries a message the model can act on',
  one.calls.some((c) => c.kind === 'steer' && /plan-graph/i.test(c.text)),
  (one.calls[0] && one.calls[0].text || '').slice(0, 90))

// -- a host that has no steer() still gets the notice, not a crash ----------
const two = makeAgent()
delete two.agent.steer
const execTwo = execFor(two.agent)
const sub2 = await execTwo('plan_graph_submit', { graph })
const approved2 = await panel.approve({ graphId: sub2.graphId, baseRevision: 1 })
check('without steer() the approval still succeeds', approved2.ok === true, approved2.message)
check('and it falls back to inject()', two.calls.some((c) => c.kind === 'inject'), two.calls.map((c) => c.kind).join(','))

// -- releasing a human gate must also wake, or the run hangs forever --------
const three = makeAgent()
const execThree = execFor(three.agent)
const gated = {
  title: 'Gated',
  nodes: [
    { id: 'a', kind: 'task', title: 'A', instruction: 'Do A.' },
    { id: 'gate', kind: 'human', title: 'Approve', instruction: 'Sign off.' },
    { id: 'c', kind: 'task', title: 'C', instruction: 'Do C.' },
  ],
  edges: [
    { from: 'a', to: 'gate', kind: 'success' },
    { from: 'gate', to: 'c', kind: 'success' },
  ],
}
const sub3 = await execThree('plan_graph_submit', { graph: gated })
await panel.approve({ graphId: sub3.graphId, baseRevision: 1 })
three.calls.length = 0
await execThree('plan_graph_advance', { outcome: 'success' })
const blocked = await execThree('plan_graph_advance', { outcome: 'success' })
check('the human gate refuses the model', blocked.ok === false && blocked.code === 'PLAN_GRAPH_HUMAN_GATE', blocked.code)
check('a refused advance does not pretend to wake anything', three.calls.length === 0, three.calls.map((c) => c.kind).join(','))

three.calls.length = 0
const released = await panel.approve({ graphId: sub3.graphId, baseRevision: 1, node: 'gate' })
check('releasing the gate succeeds', released.ok === true, released.message)
check('releasing the gate STIRS the run', three.calls.some((c) => c.kind === 'steer' || c.kind === 'inject'), three.calls.map((c) => c.kind).join(','))

await rm(workspace, { recursive: true, force: true })
console.log('')
console.log(failures === 0 ? 'WAKE: ALL CHECKS PASSED' : `WAKE: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
