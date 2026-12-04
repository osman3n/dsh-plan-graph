// The inspector's two new blocks, rendered through the same React shim the
// other probes use. This is the only place that proves the strings the user
// will actually read are reached: a locale key that no component calls is a
// string nobody ever sees.

import { readFileSync } from 'node:fs'

const failures = []
const check = (name, ok, detail) => {
  if (ok) console.log('PASS', name)
  else { failures.push(name + (detail === undefined ? '' : ' — ' + detail)); console.log('FAIL', name, detail === undefined ? '' : detail) }
}

const DICTS = JSON.parse(readFileSync(new URL('../locale/en.json', import.meta.url), 'utf8'))
const t = (key, params) => {
  let out = DICTS[key]
  if (out === undefined) return key
  if (params) Object.keys(params).forEach((k) => { out = out.split('{' + k + '}').join(String(params[k])) })
  return out
}

function html(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(html).join('')
  if (typeof node.type === 'function') return html(node.type(node.props || {}))
  const attrs = Object.keys(node.props || {}).map((k) => k + '="' + String(node.props[k]) + '"').join(' ')
  return '<' + node.type + ' ' + attrs + '>' + html(node.props.children) + '</' + node.type + '>'
}

const pending = []
function useState(initial) {
  const value = typeof initial === 'function' ? initial() : initial
  return [value, () => {}]
}
const React = {
  createElement: (type, props, ...children) => ({ type, props: Object.assign({}, props, { children: children.length ? children : props && props.children }) }),
  useState,
  useRef: (value) => ({ current: value }),
  useEffect: () => {},
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
}

let mod = null
globalThis.window = {
  __ModuleLoader__: {
    load(registration) {
      if (registration.chunk === 'client.inspector.js') mod = registration.factory((spec) => (spec === 'react' ? React : {}))
    },
  },
}
globalThis.document = { createElement: () => ({ style: {} }) }

await import('../client.inspector.js')
check('the inspector chunk registered', mod !== null)

const Inspector = mod.Inspector
const noop = () => {}

/* --- a node with an expand block --- */
let expandArgs = null
const nodeHtml = html(
  React.createElement(Inspector, {
    t,
    node: { id: 'work', kind: 'check', title: 'Run the suite', instruction: 'Do it.', acceptance: null, tools: null, note: null },
    edge: null,
    nodeState: 'pending',
    focusToken: 0,
    onUpdateNode: noop,
    onUpdateEdge: noop,
    onDelete: noop,
    onExpand: (payload) => { expandArgs = payload; return Promise.resolve({ node: { title: 'T', instruction: 'I', acceptance: null } }) },
  })
)
check('the node pane offers the expand action', nodeHtml.indexOf(t('action.expand')) >= 0)
/* The box is CLOSED until asked for. A node is normally edited by typing into
 * the fields above; a model prompt sitting open competes with them, which is the
 * thing the user asked to stop. So the hint and the labelled textarea must be
 * absent from the first paint, and the toggle must say it is collapsed. */
check('the rough-note box is not open before it is asked for', nodeHtml.indexOf(t('editor.phraseHint')) < 0)
check('the rough note box is not labelled before it is open', nodeHtml.indexOf(t('editor.phrase')) < 0)
check('the expand toggle reports itself collapsed', nodeHtml.indexOf('aria-expanded="false"') >= 0)
check('the tools box is still there beside it', nodeHtml.indexOf(t('editor.tools')) >= 0)
check('the expand block sits inside the AI panel', nodeHtml.indexOf('pg-insp-ai') >= 0)

/* --- nothing selected: the plan's framing --- */
let frameArgs = null
const emptyHtml = html(
  React.createElement(Inspector, {
    t,
    node: null,
    edge: null,
    nodeState: null,
    focusToken: 0,
    onUpdateNode: noop,
    onUpdateEdge: noop,
    onDelete: noop,
    onFrame: (payload) => { frameArgs = payload; return Promise.resolve({ framing: { start: 'S', expectedResult: 'E' } }) },
    onApplyFraming: noop,
    meta: { start: 'A checkout that runs.', expectedResult: 'A merged pull request.' },
    graphTitle: 'Ship it',
  })
)
check('the empty pane still names the empty selection', emptyHtml.indexOf(t('editor.emptySelection')) >= 0)
check('the empty pane shows the plan framing', emptyHtml.indexOf(t('editor.planFraming')) >= 0)
check('the framing shows the start field', emptyHtml.indexOf(t('editor.startField')) >= 0)
check('the framing shows the expected result field', emptyHtml.indexOf(t('editor.expectedResult')) >= 0)
check('the framing offers the drafting action', emptyHtml.indexOf(t('action.framing')) >= 0)
check('the framing shows the stored start', emptyHtml.indexOf('A checkout that runs.') >= 0)
check('the framing shows the stored result', emptyHtml.indexOf('A merged pull request.') >= 0)

/* --- and without a frame callback it degrades rather than exploding --- */
const bareHtml = html(React.createElement(Inspector, { t, node: null, edge: null, nodeState: null, focusToken: 0, onUpdateNode: noop, onUpdateEdge: noop, onDelete: noop }))
check('no frame callback still renders the empty pane', bareHtml.indexOf(t('editor.emptySelection')) >= 0)
check('no frame callback draws no framing block', bareHtml.indexOf(t('editor.planFraming')) < 0)

/* --- the start badge is a canvas concept --- */
const canvasSrc = readFileSync(new URL('../client.canvas.js', import.meta.url), 'utf8')
check('the canvas renders a start badge', canvasSrc.indexOf("t('editor.startBadge')") >= 0)
check('the canvas derives the start from the edges', /const startId = useMemo\(\(\) => startNodeId\(doc\)/.test(canvasSrc))
check('the badge rides on the node card', /isStart: node\.id === startId/.test(canvasSrc))
check('the framing patch merges instead of replacing meta', /const meta = Object\.assign\(\{\}, base\.meta \|\| \{\}\)/.test(canvasSrc))
check('an emptied framing field is deleted, not stored blank', /delete meta\[key\]/.test(canvasSrc))

if (failures.length) { console.log('\n' + failures.length + ' FAILED'); process.exit(1) }
console.log('\nALL CHECKS PASSED')
