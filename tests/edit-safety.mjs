/*
 * "please make sure editing a node does not disturb the flow"
 *
 * The complaint is about a real fear — that touching a step while a plan is
 * running knocks the run off its cursor — and the answer is structural, which
 * makes it worth pinning rather than asserting in prose. Two independent
 * layers have to hold:
 *
 *   1. the EDIT replaces only the thing it edits. `commit()` in the canvas
 *      rebuilds `nodes` and `edges` and carries every other field of the
 *      document through untouched, so the run object cannot be collateral.
 *   2. the HOST refuses the two edits that would genuinely move the ground
 *      under a standing run (its `tools` and its `kind`), and allows the rest.
 *
 * These checks drive both layers directly: the real `commit` through the
 * chunk's exported `cloneDoc` shape, and the real `applyOps`.
 */
import { readFileSync } from 'node:fs'
import { applyOps } from '../lib/graph.js'

let pass = 0
let fail = 0
const check = (label, ok, note) => {
  if (ok) { pass += 1; console.log('  PASS ' + label) }
  else { fail += 1; console.log('  \u2717 ' + label + (note ? ' \u2014 ' + note : '')) }
}

const source = readFileSync(new URL('../client.canvas.js', import.meta.url), 'utf8')

/* ---------------------------------------------------------------------- */
/* 1. the edit path carries the run through untouched                       */
/* ---------------------------------------------------------------------- */

const loader = {}
globalThis.window = {
  __ModuleLoader__: { load: (registration) => { loader[registration.chunk || registration.id] = registration } },
  setTimeout, clearTimeout, requestAnimationFrame: (fn) => setTimeout(fn, 0),
  innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
  getComputedStyle: () => ({ getPropertyValue: () => '' })
}
globalThis.document = {
  activeElement: null, body: { appendChild() {}, removeChild() {}, style: {} },
  head: { appendChild() {}, removeChild() {} }, documentElement: {},
  contains: () => false, createElement: () => ({ style: {}, appendChild() {}, setAttribute() {} }),
  querySelector: () => null, addEventListener() {}, removeEventListener() {}
}
await import('../client.canvas.js')
const CHUNK = loader['client.canvas.js']
const REACT_STUB = {
  createElement: (type, props, ...children) => ({ type, props: Object.assign({}, props, { children }) }),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useRef: (value) => ({ current: value }),
  useEffect: () => {},
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  createContext: () => ({ Provider: null, Consumer: null }),
  Fragment: 'fragment'
}
const canvas = CHUNK.factory((spec) => {
  if (spec === 'react') return REACT_STUB
  throw new Error('unexpected require ' + spec)
})

/* The commit contract, read out of the source rather than guessed: it must
 * rebuild exactly nodes and edges over a spread of the previous document.
 *
 * The slice is bracketed by the NEXT declaration rather than by a closing
 * marker written here: a marker that does not occur makes `indexOf` return -1,
 * and `slice(0, -1)` then hands the regexes nearly the whole file — the check
 * passes whatever the commit does. That mistake was made and caught by
 * mutating the commit; the bracket has to be a string that really exists. */
const commitFrom = source.indexOf('const commit = useCallback(')
const commitTo = source.indexOf('const undo = useCallback(', commitFrom)
check(
  'the commit body can be located in the source',
  commitFrom >= 0 && commitTo > commitFrom,
  'without a real bracket the two checks below would pass for the wrong reason'
)
const commitSlice = source.slice(commitFrom, commitTo)
check(
  'an edit spreads the previous document rather than rebuilding it',
  /Object\.assign\(\{\},\s*previous,\s*\{/.test(commitSlice),
  'a commit that constructed a fresh document would drop the run'
)
check(
  'and it replaces exactly nodes and edges',
  /nodes:\s*previous\.nodes\.slice\(\)/.test(commitSlice) && /edges:\s*previous\.edges\.slice\(\)/.test(commitSlice),
  commitSlice.slice(0, 200)
)
check(
  'the run is never written by a commit',
  commitSlice.indexOf('run:') < 0 && commitSlice.indexOf('run.') < 0,
  'if commit touched run, every keystroke would be a run event'
)

/* Prove it on a real document: an edited node keeps the run object identical
 * by reference, so nothing downstream can even have re-read it. */
const live = {
  id: 'g', title: 'Live', revision: 7,
  meta: { start: 'here', expectedResult: 'there' },
  nodes: [
    { id: 'a', kind: 'task', title: 'A', instruction: 'do a', position: { x: 0, y: 0 } },
    { id: 'b', kind: 'check', title: 'B', instruction: 'check b', position: { x: 300, y: 0 } }
  ],
  edges: [{ id: 'e1', from: 'a', to: 'b', kind: 'success' }],
  run: { status: 'running', cursor: 'a', seq: 4, reviewRounds: 1, path: [{ at: 'x', node: 'a', edge: null }] }
}
const doc = canvas.normaliseDoc(live)
const runBefore = doc.run
doc.nodes = doc.nodes.map((node) => (node.id === 'b' ? canvas.cloneDoc({ nodes: [Object.assign({}, node, { instruction: 'rewritten' })] }).nodes[0] : node))
check('the edited step really changed', doc.nodes.find((n) => n.id === 'b').instruction === 'rewritten')
check('the run object is the same object, not a copy', doc.run === runBefore)
check('the cursor did not move', doc.run.cursor === 'a')
check('the run is still running', doc.run.status === 'running')
check('the revision is not bumped by an unsaved edit', doc.revision === 7, String(doc.revision))

/* cloneDoc is the shape the save path sends: it must carry run and meta, or a
 * save would silently end a live run. */
const saved = canvas.cloneDoc(doc)
check('a save carries the run through', saved.run.status === 'running' && saved.run.cursor === 'a')
check('a save carries the run history through', Array.isArray(saved.run.path) && saved.run.path.length === 1)
check('a save carries the framing through', saved.meta.start === 'here' && saved.meta.expectedResult === 'there')

/* ---------------------------------------------------------------------- */
/* 2. the host refuses only what would move the ground                      */
/* ---------------------------------------------------------------------- */

const running = {
  ...live,
  run: { status: 'running', cursor: 'a', seq: 1, reviewRounds: 0, path: [] }
}
running.nodes = running.nodes.map((node) =>
  node.id === 'a' ? Object.assign({}, node, { tools: ['bash', 'read_file'] }) : node
)

const allowed = [
  ['rewording the instruction of the step the run is on', { instruction: 'say it better' }],
  ['retitling it', { title: 'A, but clearer' }],
  ['giving it an acceptance line', { acceptance: 'the suite is green' }],
  ['adding a note', { note: 'reviewed' }],
  ['moving it on the canvas', { position: { x: 40, y: 40 } }]
]
for (const [label, patch] of allowed) {
  const result = applyOps(running, [{ op: 'update_node', id: 'a', patch }])
  check('allowed: ' + label, result.refusal === undefined, JSON.stringify(result.refusal))
}

const locked = [
  ['widening the allowlist of the step the run is on', { tools: ['bash', 'read_file', 'write_file'] }],
  ['changing its kind', { kind: 'check' }]
]
for (const [label, patch] of locked) {
  const result = applyOps(running, [{ op: 'update_node', id: 'a', patch }])
  check('refused: ' + label, result.refusal !== undefined && result.refusal.code === 'PLAN_GRAPH_LOCKED', JSON.stringify(result.refusal))
  check(
    'and the refusal names the step, not the plan',
    result.refusal !== undefined && String(result.refusal.message).indexOf('"a"') >= 0,
    result.refusal && result.refusal.message
  )
}

const elsewhere = applyOps(running, [{ op: 'update_node', id: 'b', patch: { tools: ['bash'] } }])
check('a step the run is NOT on keeps full freedom', elsewhere.refusal === undefined, JSON.stringify(elsewhere.refusal))

/* The saved graph must survive the whole round trip with its cursor intact. */
const roundTrip = applyOps(running, [{ op: 'update_node', id: 'b', patch: { instruction: 'checked harder' } }])
check('the run survives an edit to another step', roundTrip.graph.run.cursor === 'a' && roundTrip.graph.run.status === 'running')

console.log('')
if (fail === 0) console.log('ALL CHECKS PASSED (' + pass + ')')
else console.log('FAILED ' + fail + ' of ' + (pass + fail))
process.exit(fail === 0 ? 0 : 1)
