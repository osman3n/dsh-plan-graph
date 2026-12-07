// What the two model-backed panel methods do when there is no model.
// A refusal that says "nothing was changed" is only honest if nothing moved,
// so this probe also checks the file's mtime and revision after the refusal.

import { mkdtemp, rm, stat, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { refusal } from '../lib/graph.js'

const plugin = await import('../index.js')

const workspace = await mkdtemp(join(tmpdir(), 'plangraph-model-'))
const registered = { tools: [], provided: [] }
const projectionHandles = new Map()

const ctx = {
  logger: { info() {}, warn() {} },
  tools: { register(d) { registered.tools.push(d); return () => {} }, guard() { return () => {} } },
  systemPrompt: { getSectionOrder: () => 40, section() { return () => {} } },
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

const session = { id: 'sess-model', header: { cwd: workspace } }
const agent = { id: session.id, session }
const panel = registered.provided.find((e) => e.n === 'plangraph').s
const exec = (name, args) => registered.tools.find((t) => t.name === name).execute(args, { agent })

const failures = []
const check = (name, ok, detail) => {
  if (ok) console.log('PASS', name)
  else { failures.push(name + (detail === undefined ? '' : ' — ' + detail)); console.log('FAIL', name, detail === undefined ? '' : detail) }
}

const graph = {
  title: 'Model Probe',
  meta: { start: 'A checkout that runs.', expectedResult: 'A merged pull request.' },
  nodes: [
    { id: 'work', kind: 'task', title: 'Work', instruction: 'Do it.', position: { x: 0, y: 0 } },
    { id: 'ship', kind: 'task', title: 'Ship', instruction: 'Ship it.', position: { x: 240, y: 0 } },
  ],
  edges: [{ from: 'work', to: 'ship', kind: 'success' }],
}

const submitted = await exec('plan_graph_submit', { graph })
check('the plan with framing submits', submitted.ok === true, JSON.stringify(submitted).slice(0, 200))

const file = join(workspace, '.dsh', 'plan-graph', submitted.graphId + '.json')
const before = await stat(file)
const beforeText = await readFile(file, 'utf8')

/* No llm service was provided to apply(), so the expander resolves nothing. */
const expanded = await panel.expand({ phrase: 'write the tests' })
check('expand fails without a model', expanded.ok === false)
check('expand names the no-model code', expanded.code === 'PLAN_GRAPH_NO_MODEL', expanded.code)
/* The message must name the ACTUAL failure. It used to be one sentence for six
 * different reasons, which is how "no usable model reply" told the reader
 * nothing at all. */
check(
  'expand names the real reason (no llm service)',
  /does not expose the model service/i.test(String(expanded.message)),
  expanded.message,
)
check(
  'each reason gets its own sentence',
  new Set(
    ['no-llm', 'no-provider', 'model-failed', 'model-empty', 'unparsable', 'empty'].map(
      (reason) => refusal('PLAN_GRAPH_NO_MODEL', { reason }).message,
    ),
  ).size === 6,
)

const framed = await panel.frame({ title: 'Model Probe' })
check('frame fails without a model', framed.ok === false)
check('frame names the no-model code', framed.code === 'PLAN_GRAPH_NO_MODEL', framed.code)

const after = await stat(file)
const afterText = await readFile(file, 'utf8')
check('a refused expansion does not touch the file', before.mtimeMs === after.mtimeMs, before.mtimeMs + ' vs ' + after.mtimeMs)
check('a refused expansion does not change the bytes', beforeText === afterText)

const empty = await panel.expand({ phrase: '   ' })
check('an empty note is refused before any model call', empty.ok === false && empty.code === 'PLAN_GRAPH_INVALID', empty.code)
check('the empty-note refusal points at /phrase', JSON.stringify(empty.details).indexOf('/phrase') >= 0, JSON.stringify(empty.details))

const long = await panel.expand({ phrase: 'x'.repeat(2001) })
check('a 2001-character note is refused', long.ok === false && long.code === 'PLAN_GRAPH_INVALID', long.code)
check('the long-note refusal names the limit', JSON.stringify(long.details).indexOf('2000') >= 0, JSON.stringify(long.details))

const title = await panel.expand({ title: 'Ship the thing' })
check('a title alone is enough to expand', title.code === 'PLAN_GRAPH_NO_MODEL', title.code)

/* expand is a pure text transform: it reads no store, so it must not need a
 * session at all. Asserting that is stronger than asserting a refusal. */
const noSession = await panel.expand({ phrase: 'x', sessionId: 'not-a-session' })
check('expand needs no session because it touches no store', noSession.code === 'PLAN_GRAPH_NO_MODEL', noSession.code)

await rm(workspace, { recursive: true, force: true })

if (failures.length) { console.log('\n' + failures.length + ' FAILED'); process.exit(1) }
console.log('\nALL CHECKS PASSED')
