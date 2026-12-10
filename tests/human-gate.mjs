/**
 * The human-gate dead end, asserted where the control now lives.
 *
 * It used to be in the composer strip. The strip is deleted, so the control is
 * a toolbar button in the canvas, and the question is the same one: does a run
 * standing on a human node render a release control, and ONLY then?
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

/* The canvas measures its viewport and schedules a fit on mount, so it needs
   the same fake browser .tmp/verify-client.mjs gives it. A bare object is not
   enough: `window.setTimeout` is called directly. */
const listeners = new Map()
const element = () => ({ setAttribute() {}, appendChild() {}, removeChild() {}, style: {}, classList: { add() {}, remove() {} } })
globalThis.document = {
  activeElement: null,
  body: element(),
  head: element(),
  documentElement: element(),
  contains: () => false,
  createElement: element,
  querySelector: () => null,
  addEventListener() {},
  removeEventListener() {}
}
globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  requestAnimationFrame: (fn) => setTimeout(fn, 0),
  cancelAnimationFrame: (id) => clearTimeout(id),
  setTimeout,
  clearTimeout,
  innerWidth: 1280,
  innerHeight: 800,
  devicePixelRatio: 1,
  getComputedStyle: () => ({ getPropertyValue: () => '' })
}

let registration = null
globalThis.window.__ModuleLoader__ = { load: (r) => { registration = r } }
new Function('window', 'document', readFileSync('client.canvas.js', 'utf8'))(globalThis.window, globalThis.document)

const cleanups = []
const React = {
  createElement: (type, props, ...kids) => ({ type, props: props || {}, kids: kids.flat(9) }),
  useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
  /* A direct render has no commit phase, so run the effect where it is written
     and keep its cleanup — the same shape .tmp/verify-surfaces.cjs uses. */
  useEffect: (effect) => { const c = effect(); if (typeof c === 'function') cleanups.push(c) },
  useMemo: (f) => f(), useCallback: (f) => f, useRef: (v) => ({ current: v }),
  useSyncExternalStore: (sub, get) => get()
}
const flush = () => new Promise((r) => setTimeout(r, 30))
const mod = registration.factory((spec) => {
  if (spec === 'react') return React
  throw new Error('unexpected require: ' + spec)
})

const failures = []
const check = (name, cond, extra) => {
  if (cond) return
  failures.push(name + (extra === undefined ? '' : ' — ' + extra))
}

function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  return textOf(node.kids)
}

/* A run standing on a node of the given kind, rendered through the real
   canvas with a stub React. The button labels come from the dictionary. */
const labels = { releaseGate: 'Continue the run', approve: 'Approve', keepPlanning: 'Keep planning' }
const t = (key) => {
  const tail = String(key).split('.').pop()
  return labels[tail] !== undefined ? labels[tail] : tail
}

function graphAt(kind, status) {
  return {
    id: 'g',
    title: 'G',
    revision: 3,
    nodes: [
      { id: 'start', kind: 'task', title: 'First step', instruction: 'A', position: { x: 0, y: 0 } },
      { id: 'gate', kind: kind, title: 'Sign off', instruction: 'B', position: { x: 240, y: 0 } }
    ],
    edges: [{ id: 'e1', from: 'start', to: 'gate', kind: 'success' }],
    meta: { enforcement: 'enforce', start: 'the suite is green', expectedResult: 'a release' },
    run: { status: status, cursor: kind === null ? null : 'gate', seq: 2, path: [] }
  }
}

function paintCanvas(graph) {
  const props = {
    graph: graph,
    t: t,
    mode: 'enforce',
    reloadToken: 0,
    onSave: () => Promise.resolve({ graphId: 'g', revision: 4 }),
    onApprove: () => Promise.resolve({ ok: true }),
    onReject: () => Promise.resolve({ ok: true }),
    onRefresh: () => {},
    onClose: () => {}
  }
  return textOf(mod.Canvas(props))
}

/* 1. a human cursor offers the release control, and not approve */
{
  const text = paintCanvas(graphAt('human', 'running'))
  check('a human cursor renders the release label', text.indexOf(labels.releaseGate) >= 0, text.slice(0, 300))
  check('a human cursor does not also render approve', text.indexOf(labels.approve) < 0, text.slice(0, 300))
}

/* 2. every other node kind offers none */
for (const kind of ['task', 'check', 'decide', 'delegate']) {
  const text = paintCanvas(graphAt(kind, 'running'))
  check('a ' + kind + ' cursor offers no release control', text.indexOf(labels.releaseGate) < 0, text.slice(0, 300))
}

/* 3. a cursor the document does not contain offers none */
{
  const graph = graphAt('human', 'running')
  graph.run.cursor = 'gone'
  const text = paintCanvas(graph)
  check('an unknown cursor offers no release control', text.indexOf(labels.releaseGate) < 0, text.slice(0, 300))
}

/* 4. a review run offers approve, and never the gate control */
{
  const graph = graphAt('human', 'review')
  graph.run.cursor = null
  const text = paintCanvas(graph)
  check('review still offers approve', text.indexOf(labels.approve) >= 0, text.slice(0, 300))
  check('review never offers the gate control', text.indexOf(labels.releaseGate) < 0, text.slice(0, 300))
  check('review offers keep planning', text.indexOf(labels.keepPlanning) >= 0, text.slice(0, 300))
}

/* 4b. a review whose plan states no goal offers no decision: the band has
 * nothing to decide and says so instead (the driver checks the same state on
 * the real page, through the real textarea and the real blur commit). */
{
  const graph = graphAt('human', 'review')
  graph.run.cursor = null
  graph.meta = { enforcement: 'enforce' }
  const text = paintCanvas(graph)
  check('a review with no stated goal offers no approve', text.indexOf(labels.approve) < 0, text.slice(0, 300))
  check('a review with no stated goal offers no keep planning', text.indexOf(labels.keepPlanning) < 0, text.slice(0, 300))
  check('a review with no stated goal says what is missing', text.indexOf('noGoal') >= 0, text.slice(0, 300))
}

/* 5. a finished run offers neither */
{
  const graph = graphAt('human', 'completed')
  graph.run.cursor = null
  const text = paintCanvas(graph)
  check('a finished run offers no gate control', text.indexOf(labels.releaseGate) < 0, text.slice(0, 300))
  check('a finished run offers no approve', text.indexOf(labels.approve) < 0, text.slice(0, 300))
}

if (failures.length) {
  console.log('FAILED ' + failures.length)
  failures.forEach((f) => console.log('  ✗ ' + f))
  process.exitCode = 1
} else {
  console.log('ALL CHECKS PASSED')
}
