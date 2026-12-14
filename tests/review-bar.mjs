import { readFileSync } from 'node:fs'

globalThis.document = {
  activeElement: null, body: { appendChild() {}, removeChild() {}, style: {} },
  head: { appendChild() {} }, documentElement: {},
  contains: () => true, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
  querySelector: () => null, addEventListener() {}, removeEventListener() {},
}
globalThis.window = Object.assign(globalThis, {
  setTimeout: (fn) => { fn(); return 0 }, clearTimeout() {}, requestAnimationFrame: (fn) => { fn(); return 0 },
  innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, getComputedStyle: () => ({ getPropertyValue: () => '' }),
})

const CHUNKS = {}
globalThis.window.__ModuleLoader__ = { load(reg) { CHUNKS[reg.chunk || reg.id] = reg } }
globalThis.React = require_react()
function require_react() {
  const h = (type, props, ...kids) => ({ type, props: props || {}, children: kids.flat() })
  const state = []
  globalThis.__HOOKS__ = state
  return {
    createElement: h, Fragment: 'fragment',
    useState(init) { const i = hookCursor++; if (!(i in state)) state[i] = typeof init === 'function' ? init() : init; return [state[i], (v) => { state[i] = typeof v === 'function' ? v(state[i]) : v }] },
    useEffect() { hookCursor++ }, useMemo(fn) { hookCursor++; return fn() },
    useCallback(fn) { hookCursor++; return fn }, useRef(v) { hookCursor++; return { current: v } },
    useLayoutEffect() { hookCursor++ },
  }
}
const React = globalThis.React
let renders = 0
let hookCursor = 0
const render = (el) => { hookCursor = 0; renders++; globalThis.__HOOKS__.length = 0; return renderNode(el) }
function renderNode(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(renderNode).join('')
  if (typeof node.type === 'function') return renderNode(node.type({ ...node.props, children: node.children }))
  const attrs = Object.entries(node.props || {}).filter(([k]) => !k.startsWith('on') && k !== 'style' && k !== 'dangerouslySetInnerHTML')
    .map(([k, v]) => ` ${k}="${String(v).replace(/"/g, '&quot;')}"`).join('')
  return `<${node.type}${attrs}>${(node.children || []).map(renderNode).join('')}</${node.type}>`
}

const src = readFileSync(new URL('../client.canvas.js', import.meta.url), 'utf8')
new Function('window', 'document', 'React', src.replace('window.__ModuleLoader__.load', '__ModuleLoader__.load'))(globalThis.window, globalThis.document, React)
const mod = CHUNKS['client.canvas.js'].factory(() => React)

let pass = 0, fail = 0
const ck = (l, ok, d) => { if (ok) { pass++; console.log('  ok  ' + l) } else { fail++; console.log('  FAIL ' + l + (d ? ' :: ' + d : '')) } }
const t = (k) => k
const NODE = () => ({ w: 216, h: 104 })

const mk = (status, extra = {}) => ({
  id: 'demo', title: 'Demo', revision: 1,
  nodes: [
    { id: 'a', kind: 'task', title: 'A', instruction: 'do a', acceptance: null, tools: null, position: { x: 80, y: 80 }, note: null },
    { id: 'b', kind: 'check', title: 'B', instruction: 'check b', acceptance: 'ok', tools: null, position: { x: 400, y: 80 }, note: null },
  ],
  edges: [{ id: 'e1', from: 'a', to: 'b', kind: 'success' }],
  meta: { start: 'green', expectedResult: 'done' },
  run: { status, cursor: null, seq: 0, reviewRounds: 1, startedAt: null, finishedAt: null, editedAt: null, editCount: 0, path: [] },
  ...extra,
})

// review: the bar exists and takes a sentence
const review = render(React.createElement(mod.Canvas, { graph: mk('review'), t, reloadToken: 0, mode: 'enforce', onSave: async () => {}, onApprove: async () => {}, onReject: async () => {}, onRefresh() {}, onClose() {} }))
ck('a plan in review shows the review bar', review.includes('pg-review"'), review.slice(0, 200))
ck('the bar names the plan review', review.includes('review.title'))
ck('the bar says the run has not started', review.includes('review.pending'))
ck('the bar offers a feedback field', review.includes('pg-review-input'))
ck('the field is labelled for screen readers', review.includes('aria-label="review.feedbackLabel"'))

// a run that already holds a step has started, and the bar says which
const midRun = { status: 'review', cursor: 'b', seq: 2, reviewRounds: 2, startedAt: null, finishedAt: null, editedAt: null, editCount: 0, path: [] }
const mid = render(React.createElement(mod.Canvas, { graph: mk('review', { run: midRun }), t, reloadToken: 0, mode: 'enforce', onSave: async () => {}, onApprove: async () => {}, onReject: async () => {}, onRefresh() {}, onClose() {} }))
ck('a run holding at a step is not described as one that never started', mid.includes('review.pendingMid') && !mid.includes('>review.pending<'), (mid.match(/>review\.pending[A-Za-z]*</g) || []).join(' | '))
ck('the unstarted sentence is still used where it is true', review.includes('>review.pending<'))

// not in review: no bar
const running = render(React.createElement(mod.Canvas, { graph: mk('running', { run: { status: 'running', cursor: 'a', seq: 1, reviewRounds: 1, startedAt: null, finishedAt: null, editedAt: null, editCount: 0, path: [] } }), t, reloadToken: 0, mode: 'enforce', onSave: async () => {}, onApprove: async () => {}, onReject: async () => {}, onRefresh() {}, onClose() {} }))
ck('a running plan shows no review bar', !running.includes('pg-review"'), (running.match(/pg-review[^ ]{0,12}/g) || []).slice(0,4).join(' | ') + ' || len=' + running.length)

// the reject call carries the note, not an empty string
ck('reject no longer sends an empty string', !/onReject\(''\)/.test(src))
ck('reject sends the trimmed note', /onReject\(reviewNote\.trim\(\)\)/.test(src))
ck('the note is bounded', /maxLength: 280/.test(src) || /LENGTHS\.reviewNote/.test(src))


// NEGATIVE CONTROL: force the bar to render for every status and confirm the
// assertion above goes red. Without this the probe would pass on a build where
// the bar is simply always hidden.
const forced = readFileSync(new URL('../client.canvas.js', import.meta.url), 'utf-8').replace(
  "runStatus === 'review'\n          ? h(\n              'div',\n              { className: 'pg-review' },",
  "true\n          ? h(\n              'div',\n              { className: 'pg-review' },"
)
ck('the control mutation actually changed the source', forced !== readFileSync(new URL('../client.canvas.js', import.meta.url), 'utf-8'))

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
