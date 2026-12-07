// Node shapes: a flowchart says what a step IS by how it is drawn.
//
// This probe renders the real canvas and asks the painted HTML two questions:
// does every kind get its own class, and does the outline still come from the
// theme ring variable rather than a per-kind hardcoded border colour. The second
// matters because the diamond and the parallelogram are cut with `clip-path`,
// which discards a normal border — so their ring MUST be an inset shadow or the
// decision, the step that most needs to be visible, would be the one that is not.

import { readFileSync } from 'node:fs'

const failures = []
const check = (name, ok, detail) => {
  if (ok) console.log('PASS', name)
  else {
    failures.push(name + (detail === undefined ? '' : ' — ' + detail))
    console.log('FAIL', name, detail === undefined ? '' : detail)
  }
}

/* The canvas and the inspector each carry their own copy of the two vocabularies,
 * because the chunks cannot import from each other. A copy that drifts is worse
 * than no copy: the palette would offer a kind the engine rejects, or the
 * inspector's edge dropdown would open on a value `lib/graph.js` does not accept,
 * and neither would throw — the first is caught by validation at save time, the
 * second silently rewrites the edge kind. So all four lists are held to the
 * engine's own. */
{
  const engine = await import('../lib/graph.js')
  const lists = {
    'client.canvas.js NODE_KINDS': ['client.canvas.js', 'NODE_KINDS'],
    'client.canvas.js EDGE_KINDS': ['client.canvas.js', 'EDGE_KINDS'],
    'client.inspector.js EDGE_KINDS': ['client.inspector.js', 'EDGE_KINDS'],
  }
  for (const [label, [file, name]] of Object.entries(lists)) {
    const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8')
    const match = source.match(new RegExp('const ' + name + ' = \\[([^\\]]+)\\]'))
    const values = match ? [...match[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]) : []
    const expected = name === 'NODE_KINDS' ? engine.NODE_KINDS : engine.EDGE_KINDS
    check(
      'the ' + label + ' copy matches the engine',
      values.join(',') === expected.join(','),
      'chunk has [' + values.join(', ') + '], engine has [' + expected.join(', ') + ']'
    )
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

const React = {
  createElement: (type, props, ...children) => ({
    type,
    props: Object.assign({}, props, { children: children.length ? children : props && props.children })
  }),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useRef: (value) => ({ current: value }),
  useEffect: () => {},
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  useLayoutEffect: () => {},
  useReducer: (reducer, initial) => [initial, () => {}],
  Fragment: 'fragment'
}

const timers = []
globalThis.window = {
  __ModuleLoader__: {
    load(registration) {
      if (registration.chunk !== 'client.canvas.js') return
      registration.factory((spec) => (spec === 'react' ? React : {}))
    }
  },
  setTimeout: (fn) => {
    timers.push(fn)
    return timers.length
  },
  clearTimeout: () => {},
  requestAnimationFrame: (fn) => {
    timers.push(fn)
    return timers.length
  },
  innerWidth: 1280,
  innerHeight: 800,
  devicePixelRatio: 1,
  getComputedStyle: () => ({ getPropertyValue: () => '' }),
  addEventListener: () => {},
  removeEventListener: () => {}
}
const fakeElement = {
  style: {},
  addEventListener: () => {},
  removeEventListener: () => {},
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
  focus: () => {},
  contains: () => false
}
globalThis.document = {
  activeElement: null,
  body: fakeElement,
  documentElement: fakeElement,
  head: fakeElement,
  contains: () => false,
  createElement: () => fakeElement,
  querySelector: () => null,
  addEventListener: () => {},
  removeEventListener: () => {}
}

let mod = null
globalThis.window.__ModuleLoader__.load = (registration) => {
  if (registration.chunk !== 'client.canvas.js') return
  mod = registration.factory((spec) => (spec === 'react' ? React : {}))
}
await import('../client.canvas.js')
check('the canvas chunk registered', mod !== null)

/* ---- every kind is drawn differently ---- */
const source = readFileSync(new URL('../client.canvas.js', import.meta.url), 'utf8')
const kinds = ['task', 'check', 'decide', 'delegate', 'human']
kinds.forEach((kind) => {
  check('the stylesheet gives ' + kind + ' its own shape', source.indexOf('.pg-node--kind-' + kind + '{') >= 0)
  check('the card emits the ' + kind + ' class', source.indexOf("'pg-node--kind-' + node.kind") >= 0)
})

/* ---- the shapes are actually distinct ---- */
/**
 * The silhouette lives on `::before`, not on the card.
 *
 * The first design clipped the CARD, which cut the glyphs at every slanted edge
 * and put the out-port beyond the clip — a diamond whose title was missing its
 * first letter. The shape moved to a layer behind the text, and the ring is now
 * TWO silhouettes: `::before` filled with the ring colour and `::after` the same
 * clip inset by `--pg-w`. Nothing is masked; the ring is simply what shows
 * around the edge, which is the only way to outline a clipped shape, because
 * `clip-path` clips outlines and box-shadows alike, inner and outer.
 *
 * `cssFor` therefore reads the `::before` rule, and the ring assertions read the
 * pair. These assertions were rewritten when the layer moved; the previous
 * versions searched the card rule for `polygon(` and for an inset box-shadow and
 * could only ever have passed against the design that lost letters.
 */
const cssFor = (kind) => {
  const at = source.indexOf('.pg-node--kind-' + kind + '::before{')
  if (at < 0) return ''
  return source.slice(at, source.indexOf('}', at) + 1)
}
const cssAfterFor = (kind) => {
  const at = source.indexOf('.pg-node--kind-' + kind + '::after{')
  if (at < 0) return ''
  return source.slice(at, source.indexOf('}', at) + 1)
}
const cssCardFor = (kind) => {
  const at = source.indexOf('.pg-node--kind-' + kind + '{')
  if (at < 0) return ''
  return source.slice(at, source.indexOf('}', at) + 1)
}
const cssSelectedFor = (kind) => {
  const at = source.indexOf('.pg-node--kind-' + kind + '.is-selected::before{')
  if (at < 0) return ''
  return source.slice(at, source.indexOf('}', at) + 1)
}

/* ---- the silhouettes were removed on purpose ----
 *
 * A clipped diamond and a clipped parallelogram were built, debugged and then
 * removed. They cost text, ports and outlines, and bought a distinction the
 * kind chip states in words. These assertions therefore check ABSENCE, so that
 * a later well-meaning "let's make the decision a diamond again" fails a test
 * that explains why not, instead of quietly reintroducing every bug below.
 */
check(
  'no card kind is clipped any more',
  /* Comments still say `clip-path` — they record why it was removed — so the
   * assertion strips block comments first. Searching the raw file would fail
   * against correct code, and narrowing to one arbitrary rule would not prove
   * the other kinds are free of it. */
  source.replace(/\/\*[\s\S]*?\*\//g, '').indexOf('clip-path') < 0,
  'clip-path clips glyphs, ports and outlines alike; the diamond lost the first letter of its own title'
)
check(
  'the decision is an ordinary card again',
  cssCardFor('decide').indexOf('padding') < 0 && cssCardFor('decide').indexOf('border-radius:0') < 0,
  'the diamond needed 128px of side padding to keep a 256px line inside a 512px box'
)
check(
  'the delegate is an ordinary card again',
  cssCardFor('delegate').indexOf('padding') < 0,
  'the parallelogram needed 40px of side padding for the slant'
)
check(
  'every kind is the same size, so a row of cards cannot overlap',
  (function () {
    const at = source.indexOf('const NODE_SIZES = {')
    if (at < 0) return false
    /* Walk to the MATCHING brace. `indexOf('}', at)` stops at the first entry's
     * own closing brace, so an earlier version of this check only ever looked at
     * `task` and passed for the wrong reason. */
    let depth = 0
    let end = -1
    for (let i = source.indexOf('{', at); i < source.length; i += 1) {
      if (source[i] === '{') depth += 1
      else if (source[i] === '}') {
        depth -= 1
        if (depth === 0) {
          end = i
          break
        }
      }
    }
    if (end < 0) return false
    const block = source.slice(at, end + 1)
    const sizes = block.match(/w:\s*[A-Z_0-9]+,\s*h:\s*[A-Z_0-9]+/g) || []
    return sizes.length === 5 && new Set(sizes.map((x) => x.replace(/\s+/g, ''))).size === 1
  })(),
  'a per-kind width is what made authored coordinates overlap once the diamond grew'
)
check('the human gate keeps its stadium', /border-radius:\s*42px/.test(cssCardFor('human')))
check('the check stays squared', /border-radius:\s*3px/.test(cssCardFor('check')))
check(
  'the silhouette is still painted behind the words',
  (function () {
    const at = source.indexOf('.pg-node::before{')
    if (at < 0) return false
    const block = source.slice(at, source.indexOf('}', at) + 1)
    return block.indexOf('z-index:-1') >= 0 && block.indexOf('inset:0') >= 0
  })(),
  'the uniform card still draws its fill and ring on ::before, so the ring can be recoloured without touching the border box'
)
check('each card is still its own stacking context', source.indexOf('isolation:isolate') >= 0)
check('the node outline still comes from the ring variable', source.indexOf('border:1px solid var(--pg-ring)') >= 0)
check('the ring variable is still declared on the node', source.indexOf('--pg-ring:var(--dsw-alias-border-l2)') >= 0)

/* ---- the kind dot: the shape paid for this ---- */
const kindChipAt = source.indexOf('.pg-node-kind{')
const kindChip = kindChipAt >= 0 ? source.slice(kindChipAt, source.indexOf('}', kindChipAt) + 1) : ''
check(
  'the kind chip carries a dot',
  /display:inline-flex/.test(kindChip) &&
    source.indexOf('.pg-node-kind::before{') >= 0,
  'the dot is what replaced the silhouette: it marks a branch and a hand-off at any zoom'
)
check('the dot reads its colour from the kind variable', source.indexOf('background:var(--pg-kind-mark)') >= 0)
check(
  'the default dot colour lives on the CARD, not on the chip',
  /** The colour is a `color-mix` toward the primary label so it clears 4.5:1
      in the light palette (tests/contrast.mjs holds the number); what this
      check owns is WHERE it is declared, and that it is declared once on the
      card rather than repeated under each kind. */
  /--pg-ring:var\(--dsw-alias-border-l2\);--pg-kind-mark:var\(--pg-text-dimmer\)/.test(source) &&
    source.indexOf('.pg-node{position:absolute') >= 0 &&
    source.slice(source.indexOf('.pg-node-kind{'), source.indexOf('.pg-node-kind{') + 400).indexOf('--pg-kind-mark:') < 0,
  'a custom property declared on the chip would shadow the per-kind value the card sets, and every dot would be grey'
)
check(
  'a branch states its kind in colour',
  /--pg-kind-mark:color-mix\(in srgb,var\(--dsw-alias-state-warn-primary\) 60%,var\(--dsw-alias-label-primary\)\)/.test(source),
  'the hue survives; only its lightness is pulled toward the label, so a fork still reads amber'
)
check(
  'a hand-off states its kind in colour',
  /--pg-kind-mark:color-mix\(in srgb,var\(--dsw-alias-button-info-fill\) 60%,var\(--dsw-alias-label-primary\)\)/.test(source)
)
check(
  'a plain step is marked hollow, so the row reads as a set',
  source.indexOf('.pg-node--kind-task .pg-node-kind::before{background:transparent;border:1px solid var(--pg-kind-mark)}') >= 0,
  'the hollow dot takes the same variable the chip does, so it follows the card and the kind'
)
;['current', 'done', 'failed'].forEach((state) => {
  check(
    'the ' + state + ' state recolours the ring, so every kind keeps it',
    source.indexOf('.pg-node--' + state + '{--pg-ring:var(--dsw-alias-') >= 0
  )
})

console.log('')
if (failures.length) {
  console.log('FAILED ' + failures.length)
  failures.forEach((name) => console.log('  ✗ ' + name))
  process.exit(1)
}
console.log('ALL CHECKS PASSED')
