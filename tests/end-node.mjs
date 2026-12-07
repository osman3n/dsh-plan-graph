/*
 * The finish must be derived from the wiring, exactly like the start.
 *
 * "Where does this plan end" was the one fact the canvas never drew, and the
 * temptation is to store an `end: true` flag on a node. That would be a second
 * copy of what the edges already prove, and the two copies would eventually
 * disagree — a badge on a node that still has an outgoing edge. These checks
 * pin the derivation, including the branchy and degenerate shapes.
 */
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../client.canvas.js', import.meta.url), 'utf8')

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

const NODE = (id, x) => ({ id, kind: 'task', title: id, instruction: 'x', position: { x, y: 100 } })
const EDGE = (from, to) => ({ id: from + '-' + to, from, to, kind: 'always' })
const graph = (nodes, edges) => ({ id: 'g', revision: 1, nodes, edges })

let pass = 0
let fail = 0
const check = (label, ok, note) => {
  if (ok) { pass += 1; console.log('  PASS ' + label) }
  else { fail += 1; console.log('  \u2717 ' + label + (note ? ' \u2014 ' + note : '')) }
}
const sorted = (set) => Array.from(set).sort().join(',')

/* ---- a straight line has exactly one finish ---- */
const line = graph([NODE('a', 0), NODE('b', 300), NODE('c', 600)], [EDGE('a', 'b'), EDGE('b', 'c')])
const lineEnds = canvas.endNodeIds(line)
check('a straight line finishes at its last node', sorted(lineEnds) === 'c', 'got ' + sorted(lineEnds))
check('the line starts where it finished before', canvas.startNodeId(line) === 'a')

/* ---- a branch finishes in more than one place ---- */
const branch = graph(
  [NODE('a', 0), NODE('b', 300), NODE('c', 300)],
  [EDGE('a', 'b'), EDGE('a', 'c')]
)
const branchEnds = canvas.endNodeIds(branch)
check('a branch keeps every leaf as a finish', sorted(branchEnds) === 'b,c', 'got ' + sorted(branchEnds))
check('the branch start is the shared root', canvas.startNodeId(branch) === 'a')

/* ---- a diamond joins back, so only the join is a finish ---- */
const diamond = graph(
  [NODE('a', 0), NODE('b', 300), NODE('c', 300), NODE('d', 600)],
  [EDGE('a', 'b'), EDGE('a', 'c'), EDGE('b', 'd'), EDGE('c', 'd')]
)
check('a diamond has one finish, the join', sorted(canvas.endNodeIds(diamond)) === 'd', 'got ' + sorted(canvas.endNodeIds(diamond)))

/* ---- one node is the whole plan: start and finish at once ---- */
const alone = graph([NODE('only', 0)], [])
check('a lone node finishes at itself', sorted(canvas.endNodeIds(alone)) === 'only')
check('a lone node starts at itself', canvas.startNodeId(alone) === 'only')

/* ---- a dead branch that leads nowhere still counts as a finish ---- */
const dangling = graph([NODE('a', 0), NODE('b', 300), NODE('c', 300)], [EDGE('a', 'b')])
check('an unwired node is still a finish', sorted(canvas.endNodeIds(dangling)) === 'b,c', 'got ' + sorted(canvas.endNodeIds(dangling)))

/* ---- a cycle cannot finish; it must still paint something ---- */
const cycle = graph([NODE('a', 0), NODE('b', 300)], [EDGE('a', 'b'), EDGE('b', 'a')])
const cycleEnds = canvas.endNodeIds(cycle)
check('a cycle marks one node rather than nothing', cycleEnds.size === 1, 'got ' + cycleEnds.size)
check('the cycle fallback is the last node', sorted(cycleEnds) === 'b', 'got ' + sorted(cycleEnds))

/* ---- an empty editor is not a crash ---- */
check('an empty graph has no finish', canvas.endNodeIds(graph([], [])).size === 0)
check('an empty graph has no start', canvas.startNodeId(graph([], [])) === null)
check('a missing graph is not a crash', canvas.endNodeIds(null).size === 0 && canvas.endNodeIds(undefined).size === 0)

/* ---- the badge is wired to the derivation, not to a stored flag ---- */
check('the card is told which node is a finish', /isEnd: endIds\.has\(node\.id\)/.test(source))
check('the finish id set is derived per document', /const endIds = useMemo\(\(\) => endNodeIds\(doc\), \[doc\]\)/.test(source))

if (fail) console.log('\n' + fail + ' FAILED')
else console.log('\nALL CHECKS PASSED')
process.exit(fail ? 1 : 0)
