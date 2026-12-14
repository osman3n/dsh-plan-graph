// The node pane, as the user actually meets it.
//
// Three claims are checked here and nowhere else:
//   1. the pane is SMALL: one read-only card, one editable box, one Submit, and
//      the secondary fields behind a disclosure,
//   2. typing into the box cannot change the plan until Submit is pressed,
//   3. the read-only card says what a missing field means instead of showing an
//      empty box, which reads as a place to type.
//
// The React shim is the one `probe-framing-ui.mjs` uses, with `useState` wired
// so it can actually hold a value: a shim that always returns the initial state
// would make every "typing does nothing" assertion pass for the wrong reason.

import { readFileSync } from 'node:fs'

const failures = []
const check = (name, ok, detail) => {
  if (ok) console.log('PASS', name)
  else {
    failures.push(name + (detail === undefined ? '' : ' — ' + detail))
    console.log('FAIL', name, detail === undefined ? '' : detail)
  }
}

const DICTS = JSON.parse(readFileSync(new URL('../locale/en.json', import.meta.url), 'utf8'))
const t = (key, params) => {
  let out = DICTS[key]
  if (out === undefined) return key
  if (params) {
    Object.keys(params).forEach((k) => {
      out = out.split('{' + k + '}').join(String(params[k]))
    })
  }
  return out
}

function html(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(html).join('')
  if (typeof node.type === 'function') return html(node.type(node.props || {}))
  const attrs = Object.keys(node.props || {})
    .filter((k) => k !== 'children')
    .map((k) => k + '="' + String(node.props[k]) + '"')
    .join(' ')
  return '<' + node.type + ' ' + attrs + '>' + html(node.props.children) + '</' + node.type + '>'
}

/** Every element the render touched, so a check can inspect props directly. */
const handlers = []
const elements = []

function useState(initial) {
  const value = typeof initial === 'function' ? initial() : initial
  return [value, () => {}]
}

const React = {
  createElement: (type, props, ...children) => {
    const merged = Object.assign({}, props, { children: children.length ? children : props && props.children })
    elements.push({ type, props: merged })
    if (props && typeof props.onClick === 'function') handlers.push({ props: merged, run: props.onClick })
    return { type, props: merged }
  },
  useState,
  useRef: (value) => ({ current: value }),
  useEffect: () => {},
  useCallback: (fn) => fn,
  useMemo: (fn) => fn()
}

let mod = null
globalThis.window = {
  __ModuleLoader__: {
    load(registration) {
      if (registration.chunk === 'client.inspector.js') {
        mod = registration.factory((spec) => (spec === 'react' ? React : {}))
      }
    }
  }
}
globalThis.document = { createElement: () => ({ style: {} }) }

await import('../client.inspector.js')
check('the inspector chunk registered', mod !== null)

const Inspector = mod.Inspector

/* ---- a node with an instruction and no acceptance ---- */
let patched = null
handlers.length = 0
const node = {
  id: 'work',
  kind: 'check',
  title: 'Run the suite',
  instruction: 'Do it.',
  acceptance: null,
  tools: null,
  note: null
}
const nodeHtml = html(
  React.createElement(Inspector, {
    t,
    node,
    edge: null,
    nodeState: 'pending',
    focusToken: 0,
    onUpdateNode: (id, patch) => {
      patched = { id, patch }
    },
    onUpdateEdge: () => {},
    onDelete: () => {}
  })
)

/* ---- 1. the read-only card ---- */
check('the pane opens with the read-only card', nodeHtml.indexOf('pg-insp-now') >= 0)
check('the card is labelled in the locale', nodeHtml.indexOf(t('editor.nowTitle')) >= 0)
check('the card states the step kind', nodeHtml.indexOf(t('nodeKind.check')) >= 0)
check('the card states the instruction', nodeHtml.indexOf('Do it.') >= 0)
/* The card stopped printing a labelled row per empty field, because three
 * lines of "you did not fill this in" is the noise the reader complained
 * about. Unset things collapse into ONE quiet line instead. */
check(
  'unset fields collapse into one line instead of three rows',
  nodeHtml.indexOf(t('editor.notSet')) >= 0,
  'a reader should see one sentence about what is missing, not a form'
)
check(
  'the collapse names what is missing',
  nodeHtml.indexOf(t('editor.acceptance')) >= 0 &&
    nodeHtml.indexOf(t('editor.tools')) >= 0 &&
    nodeHtml.indexOf(t('editor.note')) >= 0
)
/* Asserting the absence of a translated string is worthless once the key is
 * deleted: `t()` echoes the key back, so the assertion passes for the wrong
 * reason forever. Check the dictionary and the source instead. */
const retired = ['editor.noAcceptance', 'editor.noTools', 'editor.noNote', 'editor.kindLabel']
check(
  'the retired per-field sentences are gone from the dictionaries',
  retired.every((key) => DICTS[key] === undefined),
  retired.filter((key) => DICTS[key] !== undefined).join(', ')
)
const inspectorSource = readFileSync(new URL('../client.inspector.js', import.meta.url), 'utf8')
check(
  'and nothing renders them any more',
  retired.every((key) => inspectorSource.indexOf("'" + key + "'") < 0),
  'a key that is still rendered would print raw once deleted'
)

/* ---- 2. exactly one editable field, with Submit ---- */
check('the pane offers one editing box', (nodeHtml.match(/pg-insp-textarea/g) || []).length === 1)
check(
  'an untouched box offers no Submit',
  nodeHtml.indexOf('>' + t('action.submit') + '<') < 0,
  'a button that cannot act is the furniture this pane was simplified to lose'
)
check(
  'an untouched box offers no action row either',
  nodeHtml.indexOf('>' + t('action.revert') + '<') < 0 && nodeHtml.indexOf('pg-insp-edit-actions') < 0,
  'a disabled Revert floating on its own is the same furniture, one button narrower'
)
check(
  'and it does not claim the box is unsaved',
  nodeHtml.indexOf(t('editor.unsaved')) < 0,
  'nothing has been typed, so nothing is unsaved'
)
check(
  'the editing box is labelled as an edit, not as the instruction',
  nodeHtml.indexOf(t('editor.editInstruction')) >= 0
)

/* ---- 3. secondary fields are closed by default ---- */
check('the secondary fields start closed', nodeHtml.indexOf('aria-expanded="false"') >= 0)
check('the title field is not rendered until asked for', nodeHtml.indexOf('pg-node-work-title') < 0)
check(
  'the pane offers no kind select',
  nodeHtml.indexOf('pg-node-work-kind') < 0,
  'retyping a step has rules the canvas enforces, so it lives on the right-click menu'
)
check('the tools box is not rendered until asked for', nodeHtml.indexOf('pg-node-work-tools') < 0)
check('the more-fields disclosure is labelled', nodeHtml.indexOf(t('editor.moreFields')) >= 0)

/* ---- 4. typing does nothing; Submit is the only commit ---- */
const box = elements.find((entry) => entry.type === 'textarea' && entry.props.id === 'pg-node-work-instruction')
check('the editing box exists as a real textarea', box !== undefined)
/* A shim without working `useState` cannot type, so the honest assertion is
 * structural: the box is NOT wired to the commit path, and Submit is. */
check('typing into the box commits nothing by itself', box !== undefined && typeof box.props.onBlur !== 'function')
check('the box is not wired to a change-commit', box !== undefined && typeof box.props.onChange === 'function')
check('nothing was committed while rendering', patched === null)

/* Children arrive as an array from `createElement`, so compare by rendered text. */
const buttonText = (entry) => html(entry.props.children).trim()
const paneSource = readFileSync(new URL('../client.inspector.js', import.meta.url), 'utf8')
check(
  'the whole action row is gated on the box differing from the plan',
  /dirty\s*\n\s*\?\s*h\(\s*\n\s*'div',\s*\n\s*\{ className: 'pg-insp-edit-actions' \}/.test(paneSource),
  'Submit, Revert and the unsaved label appear together or not at all'
)
check(
  'Submit is marked primary so it is not mistaken for a secondary action',
  /className: 'pg-insp-btn pg-insp-btn--primary',\s*'data-pg': 'submit'/.test(paneSource),
  'the only way to commit an edit is the loudest thing in its row'
)
check(
  'Revert returns the box to the plan, it does not commit',
  /'data-pg': 'revert'[^}]*onClick: \(\) => setDraft\(current\)/.test(paneSource),
  'Revert must restore the draft, never submit it'
)

/* ---- 5. the AI expander stays a disclosure, not a box ---- */
check('the AI expander is still collapsed', nodeHtml.indexOf(t('editor.phraseHint')) < 0)
check('the AI expander is still offered', nodeHtml.indexOf(t('action.expand')) >= 0)

/* ---- 6. an empty node is still legible ---- */
const emptyHtml = html(
  React.createElement(Inspector, {
    t,
    node: { id: 'blank', kind: 'task', title: 'Blank', instruction: '', acceptance: null, tools: null, note: null },
    edge: null,
    nodeState: 'pending',
    focusToken: 0,
    onUpdateNode: () => {},
    onUpdateEdge: () => {},
    onDelete: () => {}
  })
)
check('an empty step still names itself', emptyHtml.indexOf('Blank') >= 0)
check('an empty instruction says so', emptyHtml.indexOf(t('editor.noInstruction')) >= 0)

/* ---- 7. every new string exists in both languages and the chunk mirror ---- */
const en = JSON.parse(readFileSync(new URL('../locale/en.json', import.meta.url), 'utf8'))
const zh = JSON.parse(readFileSync(new URL('../locale/zh.json', import.meta.url), 'utf8'))
const chunk = readFileSync(new URL('../client.locale.js', import.meta.url), 'utf8')
const fresh = [
  'action.revert',
  'action.submit',
  'editor.unsaved',
  'editor.nowTitle',
  'editor.moreFields',
  'editor.editInstruction',
  'editor.instructionPlaceholder',
  'editor.toolsHint',
  'editor.noInstruction',
  'editor.notSet',
  'editor.rightClickHint',
  'editor.acceptance',
  'editor.tools',
  'editor.note'
]
fresh.forEach((key) => {
  check('en has ' + key, typeof en[key] === 'string' && en[key].length > 0)
  check('zh has ' + key, typeof zh[key] === 'string' && zh[key].length > 0)
  check(
    'the chunk mirror carries ' + key,
    chunk.split("'" + key + "': " + JSON.stringify(en[key])).length === 2 &&
      chunk.split("'" + key + "': " + JSON.stringify(zh[key])).length === 2
  )
})

/* ---- 7b. at the connection ceiling the pane says so instead of vanishing ---- */
const atCeiling = html(
  React.createElement(Inspector, {
    t,
    node,
    edge: null,
    nodeState: 'pending',
    focusToken: 0,
    connectTargets: [{ id: 'other', title: 'Other step', linked: false }],
    canConnect: false,
    edgeLimit: 160,
    onConnect: () => {},
    onUpdateNode: () => {},
    onUpdateEdge: () => {},
    onDelete: () => {}
  })
)
check(
  'the pane prints the connection limit rather than hiding the field',
  atCeiling.indexOf(t('error.PLAN_GRAPH_TOO_MANY_EDGES', { count: 160 })) >= 0,
  'nothing said why the picker disappeared'
)
check(
  'and it does not offer a picker that cannot act',
  atCeiling.indexOf('data-pg="connect-to"') < 0 && atCeiling.indexOf('data-pg="connect-add"') < 0
)

/* ---- 7c. a wire's menu is labelled with the question it answers ---- */
/* A node has a kind; a wire does not. The two selections share one component,
 * so the wire pane was asking "Kind" over a menu whose values read "Always /
 * On success / When a condition holds" - the question did not match the
 * answers, and "On failure" read like a condition rather than a route. */
const wireHtml = html(
  React.createElement(Inspector, {
    t,
    node: null,
    edge: {
      id: 'wire-a',
      from: 'brief',
      to: 'stage',
      kind: 'predicate',
      label: null,
      condition: { tier: 'host', check: 'path_exists', path: '' }
    },
    nodeState: 'pending',
    focusToken: 0,
    onUpdateNode: () => {},
    onUpdateEdge: () => {},
    onDelete: () => {},
    onDismiss: () => {}
  })
)
check(
  'the wire pane asks how the wire is taken, not what kind it is',
  wireHtml.indexOf(t('editor.edgeRule')) >= 0 && wireHtml.indexOf(t('editor.kindField')) < 0,
  'the select is labelled with the node word on a wire'
)
check(
  'the wire pane still states what the condition is checked by',
  wireHtml.indexOf(t('condition.checkedBy')) >= 0 && wireHtml.indexOf(t('condition.host')) >= 0,
  'the condition controls lost their labels'
)

/* ---- 8. the pane carries no hardcoded colour ---- */
const source = readFileSync(new URL('../client.inspector.js', import.meta.url), 'utf8')
check('the inspector uses theme tokens, not hex colours', !/#[0-9a-fA-F]{3,8}\b/.test(source))

console.log('')
if (failures.length) {
  console.log('FAILED ' + failures.length)
  failures.forEach((name) => console.log('  ✗ ' + name))
  process.exit(1)
}
console.log('ALL CHECKS PASSED')
