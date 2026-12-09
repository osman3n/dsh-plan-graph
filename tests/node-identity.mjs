/**
 * A step has to be tellable apart from its siblings.
 *
 * Two defects made that impossible and both were silent:
 *
 *   1. Every new step of a kind was named exactly like the kind. Add five
 *      task steps and the canvas holds five steps called "Task", so the only
 *      label a person can read does not say which one they are looking at.
 *   2. The id is derived from that name through `PATTERNS.nodeId`
 *      (/^[a-z][a-z0-9-]{0,31}$/), which cannot hold a Latin-free title. Every
 *      such title returned the same constant, so a plan written in Chinese
 *      got ids "node", "node-2", "node-3" — distinct, but carrying nothing
 *      that matches what the person sees, and identical to every other
 *      non-Latin plan the agent ever reports on.
 *
 * This checks the behaviour rather than the implementation: the same inputs
 * that produced the collision must now produce distinct, pattern-valid ids.
 */
import { readFileSync } from 'node:fs'

const SOURCE = readFileSync(new URL('../client.canvas.js', import.meta.url), 'utf8')

let failures = 0
const check = (name, ok, detail) => {
  if (ok) {
    console.log('  ✓ ' + name)
    return
  }
  failures += 1
  console.log('  ✗ ' + name + (detail === undefined ? '' : ' — ' + detail))
}

/* The id pattern the host enforces, copied on purpose: a test that imported
   the implementation's idea of legality could not notice it changing. */
const NODE_ID = /^[a-z][a-z0-9-]{0,31}$/

/* ---- load the chunk the way the host does ---------------------------- */
const loader = {}
globalThis.window = {
  __ModuleLoader__: {
    load: (registration) => {
      loader[registration.chunk || registration.id] = registration
    }
  },
  setTimeout,
  clearTimeout,
  requestAnimationFrame: (fn) => setTimeout(fn, 0),
  innerWidth: 1280,
  innerHeight: 800,
  devicePixelRatio: 1,
  getComputedStyle: () => ({ getPropertyValue: () => '' })
}
globalThis.document = {
  createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
  addEventListener() {},
  removeEventListener() {},
  querySelector: () => null
}
await import('../client.canvas.js')
const chunk = loader['client.canvas.js']
if (!chunk) {
  console.log('  ✗ the canvas chunk was registered')
  process.exit(1)
}
const canvas = chunk.factory((spec) => {
  if (spec !== 'react') throw new Error('unexpected require ' + spec)
  return {
    createElement: (type, props, ...children) => ({ type, props: Object.assign({}, props, { children }) }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useRef: (value) => ({ current: value }),
    useEffect: () => {},
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    createContext: () => ({ Provider: null, Consumer: null }),
    Fragment: 'fragment'
  }
})

const slugifyTitle = canvas.slugifyTitle
const nextNodeId = canvas.nextNodeId
const nextNodeTitle = canvas.nextNodeTitle

console.log('\nnode identity')

check('the chunk exports the id helpers', typeof slugifyTitle === 'function' && typeof nextNodeId === 'function' && typeof nextNodeTitle === 'function')

/* ---- 1. a title in a script the id pattern cannot hold ---------------- */
const chinese = slugifyTitle('检查', 'check')
check('a Latin-free title falls back to the kind, not to one shared constant', chinese === 'check', chinese)
check('two different Latin-free titles of one kind are indistinguishable by stem alone', slugifyTitle('写运行卡', 'check') === chinese)

/* Numbering is what keeps them apart, so the stem is not asked to. */
const numbered = [1, 2, 3].map((n) => slugifyTitle('检查 ' + n, 'check'))
check('a numbered Latin-free title keeps its number', numbered[1] === 'check-2' && numbered[2] === 'check-3', numbered.join(', '))
check('an unnumbered title does not grow a "-1"', chinese === 'check', chinese)

/* ---- 2. every id this produces is legal ------------------------------- */
const samples = [
  ['检查', 'check'],
  ['检查 2', 'check'],
  ['写运行卡', 'task'],
  ['Task', 'task'],
  ['Task 2', 'task'],
  ['Verify the store', 'check'],
  ['2 roads', 'task'],
  ['2000 items', 'task'],
  ['', 'delegate'],
  ['!!!', 'human'],
  ['Human gate', 'human'],
  ['n-1', 'task']
]
const illegal = samples.filter(([title, kind]) => !NODE_ID.test(slugifyTitle(title, kind)))
check('every id matches the pattern the host enforces', illegal.length === 0, illegal.map(([t]) => JSON.stringify(t)).join(', '))

/* ---- 3. one kind, many steps: distinct names and distinct ids --------- */
const build = (label, kind, count) => {
  const doc = { nodes: [] }
  for (let i = 0; i < count; i += 1) {
    const title = nextNodeTitle(doc, label)
    const id = nextNodeId(doc, title, kind)
    doc.nodes.push({ id, title })
  }
  return doc.nodes
}

for (const [label, kind] of [['Task', 'task'], ['检查', 'check'], ['Decision', 'decide']]) {
  const nodes = build(label, kind, 5)
  const titles = new Set(nodes.map((node) => node.title))
  const ids = new Set(nodes.map((node) => node.id))
  check('five ' + kind + ' steps get five distinct titles', titles.size === 5, [...titles].join(' | '))
  check('five ' + kind + ' steps get five distinct ids', ids.size === 5, [...ids].join(' | '))
  check('every ' + kind + ' id is legal', nodes.every((node) => NODE_ID.test(node.id)))
  check('the first ' + kind + ' step keeps the plain name', nodes[0].title === label, nodes[0].title)
}

/* A title a person typed themselves must be respected, not renumbered.
   The helper reads `doc.nodes`, so the fixture has to be a document, not a
   bare array: passing an array silently yields an empty "taken" set and makes
   this assertion pass for the wrong reason. */
const custom = { nodes: [{ id: 'wire-the-store', title: 'Wire the store' }] }
check('an unused name is left alone', nextNodeTitle(custom, 'Task') === 'Task', nextNodeTitle(custom, 'Task'))
check('a chosen name is not renumbered', nextNodeTitle(custom, 'Wire the store') === 'Wire the store 2', nextNodeTitle(custom, 'Wire the store'))

/* A name already taken by a hand-written title still yields a free id. */
const clash = { nodes: [{ id: 'check', title: 'Something else' }] }
check('a free id is found even when the plain one is taken', nextNodeId(clash, '检查', 'check') === 'check-2', nextNodeId(clash, '检查', 'check'))

/* ---- 4. the constructor actually uses both ---------------------------- */
const createBody = SOURCE.slice(SOURCE.indexOf('const createNodeAt = useCallback('))
const createSlice = createBody.slice(0, createBody.indexOf('[commit, setSelection, t]'))
/* The name a new step takes is a NAME, not its kind: the kind is already a chip
 * on the card and the id is derived from this same string, so naming it after
 * the kind made a fresh card say "Task" three times and numbered the duplicates
 * of a word that was never a name to begin with. */
check('a new step is named by the dictionary, not by its kind', /const title = nextNodeTitle\(previous, t\('editor\.newStep'\)\)/.test(createSlice), createSlice.match(/const title = [^\n]*/)?.[0])
check('and the old kind-named constructor is gone', !/nextNodeTitle\(previous, t\('nodeKind\./.test(SOURCE))
check('a new step derives its id with the kind as the fallback stem', /const id = nextNodeId\(previous, title, want\)/.test(createSlice), createSlice.match(/const id = [^\n]*/)?.[0])
check('the constructor is the only place a step is built', (SOURCE.match(/= nextNodeId\(/g) || []).length === 1, (SOURCE.match(/= nextNodeId\(/g) || []).length + ' call sites')

if (failures > 0) {
  console.log('\nFAILED ' + failures + '\n')
  process.exit(1)
}
console.log('\nALL CHECKS PASSED\n')
