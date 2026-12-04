// What the model is actually told. The prompt section is the ONLY place the
// framing reaches an agent working a node, so it is worth asserting the exact
// lines rather than trusting that renderPolicy "includes meta".

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const plugin = await import('../index.js')

const workspace = await mkdtemp(join(tmpdir(), 'plangraph-policy-'))
const registered = { tools: [], sections: [], provided: [], guards: [] }
const projectionHandles = new Map()

const ctx = {
  logger: { info() {}, warn() {} },
  tools: { register(d) { registered.tools.push(d); return () => {} }, guard(f) { registered.guards.push(f); return () => {} } },
  systemPrompt: { getSectionOrder: () => 40, section(s) { registered.sections.push(s); return () => {} } },
  sessionProjections: {
    async register(definition) {
      return {
        stateOf(session) {
          let state = projectionHandles.get(session.id)
          if (state === undefined) { state = definition.init(session.header ?? {}, 0); projectionHandles.set(session.id, state) }
          return state
        },
        readerFor() { return () => ({}) },
        async dispose() {},
      }
    },
  },
  commands: { register() { return () => {} } },
  on() { return () => {} },
  effect(f) { const d = f(); return () => { if (typeof d === 'function') d() } },
  inject(_s, cb) { cb(ctx) },
  provide(n, s) { registered.provided.push({ n, s }) },
  get(n, strict) { if (strict === true) throw new Error('no ' + n); return undefined },
  root: {},
}

await plugin.apply(ctx, {})
checkOk()

function checkOk() {}

const session = { id: 'sess-policy', header: { cwd: workspace } }
const agent = { id: session.id, session }
const panel = registered.provided.find((e) => e.n === 'plangraph').s
const exec = (name, args) => registered.tools.find((t) => t.name === name).execute(args, { agent })

const failures = []
const check = (name, ok, detail) => {
  if (ok) console.log('PASS', name)
  else { failures.push(name); console.log('FAIL', name, detail === undefined ? '' : detail) }
}

const section = registered.sections.find((s) => s.name === 'plangraph:policy')
check('a prompt section is registered', section !== undefined)
check('the section renders text from a context', typeof section.text === 'function')

/**
 * The section is synchronous and its input is a file, so the first call kicks
 * off a background read and honestly returns "". Waking it means calling again
 * — which is exactly what prompt assembly does on the next turn. Rendering once
 * and asserting on that empty string would have "proven" the opposite of the
 * truth.
 */
const renderOnce = (s) => {
  /* The section's input is the prompt-assembly context, and the agent is how it
   * finds the session and the workspace. Handing it a bare id proves nothing. */
  if (typeof s.text === 'function') return String(s.text({ agent }) ?? '')
  if (typeof s.render === 'function') return String(s.render({ agent }) ?? '')
  if (typeof s.content === 'function') return String(s.content({ agent }) ?? '')
  return ''
}
const ticks = () => new Promise((resolve) => setTimeout(resolve, 25))
const render = async (s) => {
  const first = renderOnce(s)
  if (first.length > 0) return first
  await ticks()
  const second = renderOnce(s)
  if (second.length > 0) return second
  await ticks()
  return renderOnce(s)
}

const work = {
  title: 'Policy Probe',
  meta: { start: 'The suite runs green on main.', expectedResult: 'The old path still serves traffic.' },
  nodes: [
    { id: 'work', kind: 'task', title: 'Do the work', instruction: 'Move the reader.', position: { x: 0, y: 0 } },
    { id: 'ship', kind: 'task', title: 'Ship', instruction: 'Ship it.', position: { x: 240, y: 0 } },
  ],
  edges: [{ from: 'work', to: 'ship', kind: 'success' }],
}

const submitted = await exec('plan_graph_submit', { graph: work })
check('the plan submits', submitted.ok === true, JSON.stringify(submitted).slice(0, 160))

const review = await render(section)
check('the review prompt carries the start', review.indexOf('The suite runs green on main.') >= 0, review.slice(0, 300))
check('the review prompt carries the expected result', review.indexOf('The old path still serves traffic.') >= 0)
check('the start is labelled', /^Start: /m.test(review))
check('the expected result is labelled', /^Expected result: /m.test(review))
check('the review prompt says the run has not started', /waiting for the user to approve/.test(review))
check('the review prompt carries no cursor node', review.indexOf('Current node') < 0)

await panel.approve({ graphId: submitted.graphId, baseRevision: 1 })
const running = await render(section)
check('the running prompt still carries the start', running.indexOf('The suite runs green on main.') >= 0)
check('the running prompt names the node', running.indexOf('Current node "work"') >= 0)
check('the running prompt carries the instruction', running.indexOf('Move the reader.') >= 0)
check('the running prompt lists the exit', /Exits: success e1 -> ship/.test(running), running)

/* Framing absent: the two lines must disappear rather than render empty labels. */
const bare = {
  title: 'No Framing',
  nodes: [{ id: 'only', kind: 'task', title: 'Only', instruction: 'Go.', position: { x: 0, y: 0 } }],
  edges: [],
}
const bareSubmitted = await exec('plan_graph_submit', { graph: bare })
const bareReview = await render(section)
check('a plan without framing still renders', bareReview.length > 0)
check('a plan without framing has no Start line', bareReview.indexOf('Start: ') < 0, bareReview)
check('a plan without framing has no Expected line', bareReview.indexOf('Expected result: ') < 0)

await rm(workspace, { recursive: true, force: true })

if (failures.length) { console.log('\n' + failures.length + ' FAILED'); process.exit(1) }
console.log('\nALL CHECKS PASSED')
