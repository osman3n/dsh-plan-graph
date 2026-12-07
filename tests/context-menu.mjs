/*
 * "right click can easily create new node (different kind of node)"
 * "please easily to change the node type"
 *
 * Both requests are one question asked of one place: what kind of step goes
 * HERE? So they share one menu, and this checks that it is built that way —
 * the menu lists every kind, marks the current one when the press landed on a
 * step, and reports the choice back through a single callback. The wiring that
 * puts it on screen is checked in the source, because it is a gesture decision
 * (which press opens it) rather than a rendering.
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

/* Walk the h() tree the chunk builds: it is plain objects, so a menu is data. */
function walk(node, out) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    node.forEach((child) => walk(child, out))
    return out
  }
  out.push(node)
  const children = node.props && node.props.children
  if (children !== undefined) walk(children, out)
  return out
}
function textOf(node) {
  return walk(node, [])
    .map((entry) => entry.props && entry.props.children)
    .flat(Infinity)
    .filter((value) => typeof value === 'string')
    .join(' ')
}

const t = (key) => {
  const table = { 'editor.addHere': 'Add a step here', 'editor.changeKind': 'Change this step' }
  if (table[key]) return table[key]
  if (key.indexOf('nodeKind.') === 0) return key.slice(9).toUpperCase()
  return key
}
const itemsFor = (menu) => canvas.ctxMenuItems(menu, t)

/* ---- no selection: the menu CREATES ---- */
const emptyMenu = { x: 10, y: 20, world: { x: 10, y: 20 }, nodeId: null, nodeKind: null }
const empty = canvas.CtxMenu({ menu: emptyMenu, t, items: itemsFor(emptyMenu), onPick: () => {} })
const emptyButtons = walk(empty, []).filter((n) => n.props && n.props.role === 'menuitemradio')
check('an empty-canvas press offers every kind', emptyButtons.length === 5, 'got ' + emptyButtons.length)
check(
  'no kind is marked current when nothing was pointed at',
  emptyButtons.every((n) => n.props['aria-checked'] === 'false')
)
check('the menu says what a choice does', textOf(empty).indexOf('Add a step here') >= 0, textOf(empty).slice(0, 80))

/* ---- on a node: the menu RETYPES, and marks the kind it is now ---- */
const picked = []
const nodeMenu = { x: 0, y: 0, world: { x: 0, y: 0 }, nodeId: 'a', nodeKind: 'check' }
const onNode = canvas.CtxMenu({
  menu: nodeMenu,
  t,
  items: itemsFor(nodeMenu),
  onPick: (kind) => picked.push(kind)
})
const nodeButtons = walk(onNode, []).filter((n) => n.props && n.props.role === 'menuitemradio')
check('a step press offers the same five kinds', nodeButtons.length === 5)
check(
  'the kind the step already is gets marked',
  nodeButtons.filter((n) => n.props['aria-checked'] === 'true').length === 1 &&
    walk(onNode, []).some((n) => n.props && n.props['aria-checked'] === 'true')
)
check('the menu heading changes with the question', textOf(onNode).indexOf('Change this step') >= 0, textOf(onNode).slice(0, 80))

/* One callback, so the caller cannot forget to close the menu for one kind. */
const choice = nodeButtons.find((n) => n.props && n.props.children && JSON.stringify(n.props.children).indexOf('DECIDE') >= 0)
if (choice && choice.props.onClick) choice.props.onClick()
check('a choice is reported once, with its kind', picked.join(',') === 'decide', 'got ' + picked.join(','))
check('no menu is rendered when there is none', canvas.CtxMenu({ menu: null, t, items: [], onPick: () => {} }) === null)

/* ---- the gesture that opens it ---- */
const ctxHandler = source.slice(source.indexOf('const onContextMenu = useCallback('), source.indexOf('const closeCtxMenu'))
check('the right button opens the menu', source.indexOf('onContextMenu: onContextMenu') >= 0)
check(
  'it resolves the point in the plan, not just on screen',
  ctxHandler.indexOf('worldPoint(event)') >= 0 && ctxHandler.indexOf('hitTest(point)') >= 0,
  'a menu that only knew the pixel would always create the step at the origin'
)
check(
  'it remembers which step was pointed at, if any',
  /nodeId:\s*node \? node\.id : null/.test(ctxHandler) && /nodeKind:\s*node \? node\.kind : null/.test(ctxHandler)
)
check(
  'the browser menu is suppressed, or two menus would open',
  ctxHandler.indexOf('event.preventDefault()') >= 0 && ctxHandler.indexOf('event.stopPropagation()') >= 0
)
check(
  'a press anywhere else dismisses it',
  /if \(event\.button === 2\) return;\s*\n\s*\/\*[\s\S]*?\*\/\s*\n\s*setCtxMenu\(null\);/.test(source)
)
check('Escape dismisses it before anything else', /if \(ctxMenu\) \{\s*\n\s*setCtxMenu\(null\);\s*\n\s*return;/.test(source))

/* ---- creation and retyping come through one constructor ---- */
check(
  'both entry points build the step the same way',
  /const createNodeAt = useCallback\(/.test(source) &&
    /createNodeAt\(center, 'task'\)/.test(source) &&
    /createNodeAt\(menu\.world, kind\)/.test(source),
  'the toolbar button and the menu must reach every kind, not just task'
)
check(
  'the retype keeps the wiring',
  /const changeKind = useCallback\(/.test(source) &&
    ctxHandler !== null &&
    /kind === 'decide' && exits\.length < 2/.test(source),
  'a decision with one branch is not a decision, so that one change is refused'
)
check(
  'leaving a decision keeps each branch as a judged predicate',
  /condition: \{ tier: 'judged', text: label \}/.test(source)
)

console.log('')
if (fail === 0) console.log('ALL CHECKS PASSED (' + pass + ')')
else console.log('FAILED ' + fail + ' of ' + (pass + fail))
process.exit(fail === 0 ? 0 : 1)
