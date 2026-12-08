/*
 * Two edges that share both endpoints must not print two labels in one place.
 *
 * This is a regression guard for a defect the harnesses could not see and a
 * screenshot could: a decision with two option edges into the SAME next step
 * drew one curve with "deterministic" and "dumb" on top of each other, which
 * read as "de dumb tie". The fix bows the curves apart and slides the labels
 * along the bow; these checks make that behaviour a contract.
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
/* The geometry helpers are pure arithmetic, so the shim only has to be enough
 * for the module to evaluate — no component is rendered by this probe. */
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
const a = NODE('a', 0)
const b = NODE('b', 400)
const offsetNode = NODE('c', 400)

let pass = 0
let fail = 0
const check = (label, ok, note) => {
  if (ok) { pass += 1; console.log('  PASS ' + label) }
  else { fail += 1; console.log('  \u2717 ' + label + (note ? ' \u2014 ' + note : '')) }
}

/* ---- one edge keeps the plain midpoint ---- */
const solo = canvas.edgeGeometry(a, b, { index: 0, count: 1 })
check('a lone edge still has geometry', solo !== null && typeof solo.d === 'string')
/* A lone edge has nothing to be separated from, so its label must sit on the
 * straight line between the ports. The bound is the curve's own sag, not an
 * arbitrary tolerance: with both control points at y=0 on a horizontal run the
 * cubic stays at y=0, so the midpoint is exactly on the axis. */
/* The port sits at the card's vertical centre, so the axis is half a card
 * below the top. It reads the exported constant rather than restating it: the
 * literal 52 here was half of the old 104px card, and raising the card made
 * this guard fail on geometry that was still perfectly straight. */
const HALF = canvas.NODE_H / 2
const soloMid = (solo.label.y - (a.position.y + HALF)) - ((b.position.y + HALF) - (a.position.y + HALF)) / 2
check(
  'a lone edge is not bowed',
  Math.abs(soloMid) < 0.001,
  'a lone edge must stay on the axis; the label was off it by ' + soloMid
)

/* ---- two parallel edges separate ---- */
const first = canvas.edgeGeometry(a, b, { index: 0, count: 2 })
const second = canvas.edgeGeometry(a, b, { index: 1, count: 2 })
check('both parallel edges have geometry', first !== null && second !== null)
check(
  'parallel edges label at different heights',
  Math.abs(first.label.y - second.label.y) > 20,
  'labels were printing on top of each other: got ' + first.label.y + ' and ' + second.label.y
)
check(
  'parallel edges do not share a label point',
  first.label.x !== second.label.x || first.label.y !== second.label.y
)
check('parallel edges have different paths', first.d !== second.d)
check(
  'parallel edges still land on the same port',
  first.d.slice(first.d.lastIndexOf(' ')) === second.d.slice(second.d.lastIndexOf(' ')),
  'the separation must live in the control points, not in a detached endpoint'
)
check(
  'parallel edges keep the same arrowhead',
  first.arrow === second.arrow,
  'both edges arrive at the same input port, so the arrowhead cannot move'
)

/* ---- three and four still separate, symmetrically ---- */
const three = [0, 1, 2].map((i) => canvas.edgeGeometry(a, b, { index: i, count: 3 }))
check(
  'three parallel edges are all distinct',
  new Set(three.map((g) => g.label.y)).size === 3,
  'got ' + three.map((g) => g.label.y).join(', ')
)
check(
  'three parallel edges are centred on the straight line',
  Math.abs(three[1].label.y - (three[0].label.y + three[2].label.y) / 2) < 0.001,
  'the middle edge must sit on the axis so a pair reads as symmetric'
)
const four = [0, 1, 2, 3].map((i) => canvas.edgeGeometry(a, b, { index: i, count: 4 }))
check('four parallel edges are all distinct', new Set(four.map((g) => g.label.y)).size === 4)

/* ---- the source actually passes a fan ---- */
check(
  'the canvas computes parallel groups',
  source.indexOf('parallelGroups') >= 0 && source.indexOf('parallelOf') >= 0
)
check(
  'the canvas passes the fan into the geometry',
  /edgeGeometry\(\s*nodeMap\.get\(edge\.from\),\s*nodeMap\.get\(edge\.to\),\s*parallelOf\(edge\)\s*\)/.test(source)
)
check(
  'a missing fan degrades to a lone edge, not a crash',
  (function () {
    try {
      const g = canvas.edgeGeometry(a, b)
      return g !== null && typeof g.d === 'string'
    } catch (error) {
      return false
    }
  })(),
  'the third argument is optional everywhere it is documented'
)
check('parallel grouping keys on both endpoints', source.indexOf("edge.from + '\\u0000' + edge.to") >= 0)

/* ---- a self edge keeps its own shape ---- */
const self = canvas.edgeGeometry(a, a, { index: 0, count: 1 })
check('a self edge still loops', self !== null && self.d.indexOf('C') >= 0)
const selfPair = canvas.edgeGeometry(a, a, { index: 1, count: 2 })
check('two self edges separate too', selfPair.label.x !== self.label.x || selfPair.label.y !== self.label.y)

console.log('')
if (fail === 0) console.log('ALL CHECKS PASSED')
else console.log('FAILED ' + fail)
process.exit(fail === 0 ? 0 : 1)
