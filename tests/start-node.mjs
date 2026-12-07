/*
 * The start must be derived, and it must be able to say "there is none".
 *
 * The canvas carries a copy of the host's start rules so a person finds out
 * while the edge is still in their hand, instead of after a save the host
 * refuses. The rule that mattered: a loop closed through the first step leaves
 * every node with an incoming edge. The derivation used to fall back to "the
 * first node" in that case, so the Start badge kept pointing at a plan that
 * cannot run — the one visual signal, wrong, on a plan the editor had already
 * agreed to save.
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

let pass = 0
let fail = 0
const check = (label, ok, note) => {
  if (ok) { pass += 1; console.log('  PASS ' + label) }
  else { fail += 1; console.log('  \u2717 ' + label + (note ? ' \u2014 ' + note : '')) }
}

const NODE = (id) => ({ id, kind: 'task', title: id, instruction: 'x', position: { x: 0, y: 0 } })
const EDGE = (from, to) => ({ id: from + '-' + to, from, to, kind: 'always' })
const graph = (nodes, edges) => ({ id: 'g', revision: 1, title: 'Graph', nodes, edges })
const has = (problems, fragment) => problems.some((problem) => problem.indexOf(fragment) >= 0)

/* ---- the ordinary shapes are untouched ---- */
const chain = graph([NODE('a'), NODE('b'), NODE('c')], [EDGE('a', 'b'), EDGE('b', 'c')])
check('a chain starts at its root', canvas.startNodeId(chain) === 'a')
check('a chain has no problems', canvas.validateGraph(chain).length === 0, JSON.stringify(canvas.validateGraph(chain)))

/* ---- the defect: a loop closed through the first step ---- */
const looped = graph([NODE('a'), NODE('b')], [EDGE('a', 'b'), EDGE('b', 'a')])
check('a loop through the start leaves no start', canvas.startNodeId(looped) === null,
  'got ' + canvas.startNodeId(looped))
check('the canvas refuses a plan with no start',
  has(canvas.validateGraph(looped), 'one node must start the graph'), JSON.stringify(canvas.validateGraph(looped)))

/* ---- a loop back to a MIDDLE step is a retry loop, and stays legal ---- */
const retry = graph([NODE('a'), NODE('b'), NODE('c')], [EDGE('a', 'b'), EDGE('b', 'c'), EDGE('c', 'b')])
check('a retry loop keeps its start', canvas.startNodeId(retry) === 'a')
check('a retry loop is not refused', canvas.validateGraph(retry).length === 0, JSON.stringify(canvas.validateGraph(retry)))

/* ---- two roots: the host says `multiple_starts`, so must the canvas ---- */
const split = graph([NODE('a'), NODE('b'), NODE('c'), NODE('d')], [EDGE('a', 'b'), EDGE('c', 'd')])
check('two roots are refused', has(canvas.validateGraph(split), 'both have no incoming edge'),
  JSON.stringify(canvas.validateGraph(split)))

/* ---- an unreachable step is a problem the host names, so name it here ---- */
const joined = graph([NODE('a'), NODE('b')], [EDGE('a', 'b'), EDGE('b', 'a')])
check('an unreachable step is refused', has(canvas.validateGraph(joined), 'must start the graph'))

/* ---- the degenerate cases ---- */
check('an empty plan has no start and no crash', canvas.startNodeId(graph([], [])) === null)
check('an empty plan is refused for being empty',
  has(canvas.validateGraph(graph([], [])), 'the graph has no nodes'))
check('a lone step starts at itself', canvas.startNodeId(graph([NODE('only')], [])) === 'only')
check('a lone step is accepted', canvas.validateGraph(graph([NODE('only')], [])).length === 0,
  JSON.stringify(canvas.validateGraph(graph([NODE('only')], []))))
check('a missing graph is not a crash', canvas.startNodeId(null) === null && canvas.validateGraph(null).length === 1)

/* ---- a broken id is diagnosed once, not twice ---- */
const broken = graph([NODE('a'), NODE('a')], [])
const brokenProblems = canvas.validateGraph(broken)
check('a duplicate id is reported exactly once',
  brokenProblems.filter((problem) => problem.indexOf('duplicate node id') === 0).length === 1,
  JSON.stringify(brokenProblems))
check('a duplicate id does not also report a start problem',
  !has(brokenProblems, 'incoming edge'), JSON.stringify(brokenProblems))

/* ---- the badge is wired to the derivation, and the derivation can say null ---- */
check('the card is told which node is the start', /isStart: node\.id === startId/.test(source))
check('the derivation has no first-node fallback', !/return nodes\.length \? nodes\[0\]\.id : null/.test(source),
  'the first-node fallback is still in the source')

console.log(pass + ' passed, ' + fail + ' failed')
process.exit(fail === 0 ? 0 : 1)
