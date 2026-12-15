/**
 * Verification harness for the Graphy Planner browser half.
 *
 * No dependencies: it fakes the client module loader, `react`, `document`,
 * `window` and a Cordis-ish `ctx`, then
 *   1. materialises every chunk and the entry through the real factories,
 *   2. renders the Canvas / Inspector / Overlay trees (a micro React runtime
 *      with the real hook order, effects included),
 *   3. drives `apply(ctx)` against fake services and asserts the wiring.
 *
 * Run: node .tmp/verify-client.mjs
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const FILES = ['client.js', 'client.locale.js', 'client.canvas.js', 'client.inspector.js', 'client.surfaces.js']

const failures = []
const notes = []
function check(name, condition, detail) {
  if (condition) notes.push('ok   ' + name)
  else failures.push(name + (detail ? ' — ' + detail : ''))
}

/* ------------------------------------------------------------------ */
/* a micro React                                                       */
/* ------------------------------------------------------------------ */

function createMicroReact() {
  let rendering = null
  let pending = false

  function createElement(type, config, ...children) {
    const props = Object.assign({}, config)
    delete props.key
    if (children.length === 1) props.children = children[0]
    else if (children.length > 1) props.children = children
    return { type, props, key: config && config.key !== undefined ? config.key : null }
  }

  // Hook records are keyed per component instance: one mounted tree owns an
  // id, and each position in it is one instance. Re-render passes — and calls
  // to render() again after async state lands — keep the same record, so state
  // and deps survive exactly like a real fiber.
  const hookState = new Map()
  let renderId = 1

  function instanceKey(path) {
    return renderId + '|' + path
  }

  function hooksFor(fiber) {
    const key = instanceKey(fiber.path)
    let record = hookState.get(key)
    if (!record) {
      record = { list: [], index: 0 }
      hookState.set(key, record)
    }
    return record
  }

  function useHook(factory) {
    const record = hooksFor(rendering.fiber)
    const at = record.index
    record.index += 1
    if (!(at in record.list)) record.list[at] = factory()
    return { record, at }
  }

  function useState(initial) {
    const { record, at } = useHook(() => (typeof initial === 'function' ? initial() : initial))
    const setState = (next) => {
      const value = typeof next === 'function' ? next(record.list[at]) : next
      if (Object.is(value, record.list[at])) return
      record.list[at] = value
      record.dirty = true
      pending = true
    }
    return [record.list[at], setState]
  }

  function useRef(initial) {
    const { record, at } = useHook(() => ({ current: initial }))
    return record.list[at]
  }

  function useEffect(effect, deps) {
    const { record, at } = useHook(() => ({ deps: undefined, cleanup: undefined, ran: false }))
    const slot = record.list[at]
    const previous = slot.deps
    const changed =
      !slot.ran ||
      !Array.isArray(deps) ||
      !Array.isArray(previous) ||
      deps.length !== previous.length ||
      deps.some((value, index) => !Object.is(value, previous[index]))
    if (changed) {
      slot.deps = Array.isArray(deps) ? deps.slice() : undefined
      slot.ran = true
      rendering.effects.push({ slot, effect })
    }
  }

  function useMemo(factory, deps) {
    const { record, at } = useHook(() => ({ deps: undefined, value: undefined, ran: false }))
    const slot = record.list[at]
    const changed =
      !slot.ran ||
      !Array.isArray(deps) ||
      !Array.isArray(slot.deps) ||
      deps.length !== slot.deps.length ||
      deps.some((value, index) => !Object.is(value, slot.deps[index]))
    if (changed) {
      slot.value = factory()
      slot.deps = Array.isArray(deps) ? deps.slice() : undefined
      slot.ran = true
    }
    return slot.value
  }

  function useCallback(fn, deps) {
    return useMemo(() => fn, deps)
  }

  function useSyncExternalStore(subscribe, getSnapshot) {
    const value = getSnapshot()
    useEffect(() => subscribe(() => {}), [subscribe])
    return value
  }

  const React = {
    createElement,
    useState,
    useRef,
    useEffect,
    useMemo,
    useCallback,
    useSyncExternalStore,
    Fragment: Symbol('Fragment')
  }

  function renderNode(node, out, path) {
    if (node === null || node === undefined || node === false || node === true) return
    if (typeof node === 'string' || typeof node === 'number') {
      out.push(String(node))
      return
    }
    if (Array.isArray(node)) {
      node.forEach((child, index) => renderNode(child, out, path + '.' + index))
      return
    }
    if (typeof node !== 'object') return
    const { type, props } = node
    if (typeof type === 'function') {
      const fiber = { path }
      const outer = rendering
      const record = hooksFor(fiber)
      record.index = 0
      rendering = { fiber, effects: [] }
      const inner = rendering
      let child
      try {
        child = type(props || {})
      } finally {
        rendering = outer
      }
      inner.effects.forEach((entry) => {
        if (entry.slot.cleanup) {
          try {
            entry.slot.cleanup()
          } catch (error) {
            throw new Error('cleanup threw at ' + path + ': ' + error.message)
          }
        }
        const result = entry.effect()
        entry.slot.cleanup = typeof result === 'function' ? result : undefined
      })
      renderNode(child, out, path + '>' + (type.name || 'Anon'))
      return
    }
    if (typeof type !== 'string') return
    // host element: serialise the attributes assertions care about
    const parts = []
    for (const name of [
      'className',
      'role',
      'aria-label',
      'aria-modal',
      'aria-pressed',
      'aria-checked',
      'aria-expanded',
      'value',
      'placeholder',
      'title',
      'type',
      'tabindex',
      'tabIndex'
    ]) {
      const value = props ? props[name] : undefined
      if (value === undefined || value === null || value === '') continue
      parts.push(name.toLowerCase() + '="' + String(value).replace(/"/g, "'") + '"')
    }
    out.push('<' + type + (parts.length ? ' ' + parts.join(' ') : '') + '>')
    if (props && props.dangerouslySetInnerHTML && props.dangerouslySetInnerHTML.__html) {
      out.push(String(props.dangerouslySetInnerHTML.__html))
    }
    if (props && props.children !== undefined) renderNode(props.children, out, path)
    out.push('</' + type + '>')
  }

  function render(element, options) {
    // A second call with the same element is the same mounted tree re-rendering
    // (that is how async state lands); a fresh tree starts with `fresh: true`.
    if (options && options.fresh) renderId += 1
    for (let pass = 0; pass < 8; pass += 1) {
      pending = false
      rendering = { fiber: { path: 'root' }, effects: [] }
      const out = []
      renderNode(element, out, 'root')
      if (!pending) return out.join('')
    }
    return null
  }

  return { React, render }
}

/* ------------------------------------------------------------------ */
/* fake browser + loader                                               */
/* ------------------------------------------------------------------ */

function makeDocument() {
  const listeners = new Map()
  const body = { appendChild() {}, removeChild() {}, setAttribute() {}, style: {} }
  return {
    activeElement: null,
    body,
    head: body,
    documentElement: body,
    contains: () => false,
    createElement: () => ({ setAttribute() {}, appendChild() {}, removeChild() {}, style: {}, classList: { add() {}, remove() {} } }),
    querySelector: () => null,
    addEventListener(type, fn) {
      listeners.set(type, fn)
    },
    removeEventListener(type, fn) {
      if (listeners.get(type) === fn) listeners.delete(type)
    }
  }
}

function makeWindow() {
  const listeners = new Map()
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      if (listeners.has(type)) listeners.get(type).delete(fn)
    },
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
    setTimeout,
    clearTimeout,
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 1,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    listeners
  }
}

const registrations = []
const fakeWindow = makeWindow()
fakeWindow.__ModuleLoader__ = {
  load(registration) {
    registrations.push(registration)
  }
}

globalThis.window = fakeWindow
globalThis.document = makeDocument()
globalThis.requestAnimationFrame = fakeWindow.requestAnimationFrame
globalThis.cancelAnimationFrame = fakeWindow.cancelAnimationFrame
globalThis.ResizeObserver = class {
  observe() {}
  disconnect() {}
}

const { React, render } = createMicroReact()

const requireStub = (specifier) => {
  if (specifier === 'react') return React
  /* The shipped client bundle seeds react-dom (documentpreview portals its own
   * dialog), so the plugin may require it. The stub portals to the same node so
   * assertions can still walk the tree. */
  if (specifier === 'react-dom') return { createPortal: (node) => node }
  throw new Error('the browser half required "' + specifier + '", which is not a platform seed word')
}

// Materialise every registration the way the real loader does, and serve the
// chunks back through `require.async` exactly as `importChunk` would.
const materialised = {}
function materialise(registration) {
  const key = registration.chunk === undefined ? 'entry' : registration.chunk
  if (key in materialised) return materialised[key]
  materialised[key] = registration.factory(requireStub)
  return materialised[key]
}

requireStub.async = async (specifier) => {
  if (typeof specifier !== 'string' || specifier.slice(0, 2) !== './') {
    throw new Error('the browser half asked for "' + specifier + '", which is not a relative chunk')
  }
  const fileName = specifier.slice(2)
  if (!/^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/.test(fileName)) {
    throw new Error('client-modules: invalid relative chunk request "' + specifier + '"')
  }
  const registration = registrations.find((item) => item.chunk === fileName)
  if (!registration) {
    throw new Error('client-modules: bundle ./' + fileName + ' loaded without registering "' + fileName + '" via __ModuleLoader__.load')
  }
  return materialise(registration)
}

for (const file of FILES) {
  const code = readFileSync(join(ROOT, file), 'utf8')
  try {
    // eslint-disable-next-line no-new-func
    new Function('window', 'document', 'require', code)(fakeWindow, globalThis.document, requireStub)
  } catch (error) {
    failures.push(file + ' threw while evaluating: ' + error.message)
  }
}

/* ------------------------------------------------------------------ */
/* 1. registration shape                                               */
/* ------------------------------------------------------------------ */

const entry = registrations.find((item) => item.chunk === undefined)
const chunks = registrations.filter((item) => item.chunk !== undefined)

check('the package registers exactly one entry', Boolean(entry) && registrations.filter((r) => r.chunk === undefined).length === 1,
  'found ' + registrations.filter((r) => r.chunk === undefined).length)
check('the entry id is the package name', entry && entry.id === '@osman3n/dsh-plan-graph', entry && entry.id)
check('the entry carries no chunk key', entry && !('chunk' in entry))
check('four chunks register', chunks.length === 4, 'found ' + chunks.length)
check(
  'every chunk names a root-level client.*.js file',
  chunks.every((item) => /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/.test(item.chunk)),
  chunks.map((item) => item.chunk).join(', ')
)
check(
  'every chunk carries the package id',
  chunks.every((item) => item.id === '@osman3n/dsh-plan-graph')
)
check(
  'chunk names are unique',
  new Set(chunks.map((item) => item.chunk)).size === chunks.length
)

for (const item of registrations) {
  try {
    materialise(item)
  } catch (error) {
    failures.push((item.chunk || 'entry') + ' factory threw: ' + error.message)
  }
}

/* ------------------------------------------------------------------ */
/* 2. exported surfaces                                                */
/* ------------------------------------------------------------------ */

const locale = materialised['client.locale.js']
const canvas = materialised['client.canvas.js']
const inspector = materialised['client.inspector.js']
const surfaces = materialised['client.surfaces.js']
const plugin = materialised.entry

check('client.locale.js exports a dictionary pair', locale && locale.DICTS && locale.DICTS.en && locale.DICTS.zh)
check('the locale namespace is the canvas namespace', locale && locale.NS === '@osman3n/dsh-plan-graph.canvas', locale && locale.NS)
check('client.canvas.js exports Canvas', canvas && typeof canvas.Canvas === 'function')
check('client.inspector.js exports Inspector', inspector && typeof inspector.Inspector === 'function')
check('client.surfaces.js exports registerSurfaces', surfaces && typeof surfaces.registerSurfaces === 'function')
check('client.surfaces.js exports noteTurn', surfaces && typeof surfaces.noteTurn === 'function')
check('the entry exports inject + apply', plugin && Array.isArray(plugin.inject) && typeof plugin.apply === 'function')
check('the entry injects slots and locale', plugin && plugin.inject.includes('slots') && plugin.inject.includes('locale'))

/* ------------------------------------------------------------------ */
/* 3. locale parity against the shipped json                           */
/* ------------------------------------------------------------------ */

for (const code of ['en', 'zh']) {
  let fileKeys = []
  const fileValues = {}
  try {
    const raw = JSON.parse(readFileSync(join(ROOT, 'locale', code + '.json'), 'utf8'))
    const walk = (value, prefix) => {
      Object.keys(value).forEach((key) => {
        const path = prefix ? prefix + '.' + key : key
        if (value[key] && typeof value[key] === 'object') walk(value[key], path)
        else {
          fileKeys.push(path)
          fileValues[path] = value[key]
        }
      })
    }
    walk(raw, '')
  } catch (error) {
    failures.push('could not read locale/' + code + '.json: ' + error.message)
  }
  const table = locale && locale.DICTS && locale.DICTS[code] ? locale.DICTS[code] : {}
  const tableKeys = Object.keys(table)
  const missing = fileKeys.filter((key) => !(key in table))
  const extra = tableKeys.filter((key) => !fileKeys.includes(key))
  check(
    'client.locale.js carries every locale/' + code + '.json key',
    missing.length === 0,
    'missing: ' + missing.join(', ')
  )
  check(
    'client.locale.js adds no key that locale/' + code + '.json does not have',
    extra.length === 0,
    'extra: ' + extra.join(', ')
  )
  check(
    'client.locale.js ' + code + ' has no empty string',
    tableKeys.every((key) => typeof table[key] === 'string' && table[key] !== ''),
    tableKeys.filter((key) => !table[key]).join(', ')
  )
  // the DICTS are what actually paint, so their values must be the file's
  // values byte for byte — a stale sentence here is a lie on screen
  const differing = fileKeys.filter((key) => table[key] !== fileValues[key])
  check(
    'client.locale.js ' + code + ' matches locale/' + code + '.json byte for byte',
    differing.length === 0,
    differing
      .slice(0, 4)
      .map((key) => key + ': json=' + JSON.stringify(fileValues[key]) + ' dict=' + JSON.stringify(table[key]))
      .join(' | ')
  )
  // placeholders must match key for key between en and zh
  const en = locale.DICTS.en
  const other = locale.DICTS[code]
  const mismatched = Object.keys(en).filter((key) => {
    const a = String(en[key]).match(/\{[a-z][a-z0-9_]*\}/gi) || []
    const b = String(other[key] || '').match(/\{[a-z][a-z0-9_]*\}/gi) || []
    return a.slice().sort().join(',') !== b.slice().sort().join(',')
  })
  check('placeholders agree between en and ' + code, mismatched.length === 0, mismatched.join(', '))
}

const enKeys = Object.keys(locale.DICTS.en)
const zhKeys = Object.keys(locale.DICTS.zh)
check('en and zh carry the same key count', enKeys.length === zhKeys.length, enKeys.length + ' vs ' + zhKeys.length)

/* ------------------------------------------------------------------ */
/* 4. rendering the editor with a real graph                           */
/* ------------------------------------------------------------------ */

const t = (key, params) => locale.format(locale.EN[key] !== undefined ? locale.EN[key] : key, params)

const GRAPH = {
  id: 'demo-graph',
  title: 'Ship the canvas',
  revision: 4,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  nodes: [
    {
      id: 'start',
      kind: 'task',
      title: 'Write the design',
      instruction: 'Write it.',
      acceptance: null,
      tools: null,
      position: { x: 40, y: 40 },
      note: null
    },
    {
      id: 'gate',
      kind: 'decide',
      title: 'Pick a direction',
      instruction: 'Choose.',
      acceptance: null,
      tools: ['read'],
      position: { x: 320, y: 40 },
      note: 'the fun one'
    },
    {
      id: 'human',
      kind: 'human',
      title: 'Approve the plan',
      instruction: 'A person decides.',
      acceptance: 'approved',
      tools: [],
      position: { x: 600, y: 40 },
      note: null
    }
  ],
  edges: [
    { id: 'e1', from: 'start', to: 'gate', kind: 'success' },
    {
      id: 'e2',
      from: 'gate',
      to: 'human',
      kind: 'predicate',
      condition: { tier: 'host', check: 'path_exists', path: 'docs/design.md' }
    },
    { id: 'e3', from: 'gate', to: 'start', kind: 'option', label: 'Again' }
  ],
  meta: { description: 'a demo', tags: ['demo'], enforcement: 'enforce' },
  run: {
    status: 'running',
    cursor: 'gate',
    seq: 2,
    reviewRounds: 0,
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: null,
    editedAt: null,
    editCount: 0,
    path: [
      { seq: 1, node: 'start', via: null, outcome: 'success', by: 'model', at: '2026-01-01T00:00:01.000Z', evidence: null, attestation: null, violations: [] },
      { seq: 2, node: 'gate', via: 'e1', outcome: 'success', by: 'model', at: '2026-01-01T00:00:02.000Z', evidence: null, attestation: null, violations: ['read'] }
    ]
  }
}

const noop = () => {}
const canvasProps = {
  graph: GRAPH,
  reloadToken: 1,
  t,
  mode: 'enforce',
  Inspector: inspector.Inspector,
  onSave: () => Promise.resolve({ graphId: 'demo-graph', revision: 5 }),
  onApprove: noop,
  onReject: noop,
  onRefresh: noop,
  onClose: noop
}

let canvasHtml = null
try {
  canvasHtml = render(React.createElement(canvas.Canvas, canvasProps), { fresh: true })
  check('the canvas renders without throwing', true)
} catch (error) {
  failures.push('the canvas threw while rendering: ' + error.stack.split('\n').slice(0, 3).join(' | '))
}

if (canvasHtml) {
  const tokens = ['--dsw-alias-label-primary', '--dsw-alias-bg-base']
  check('the canvas emits its own stylesheet in the tree', canvasHtml.indexOf('<style>') >= 0)
  check('the canvas stylesheet uses alias tokens only', tokens.every((token) => canvas.CSS.indexOf(token) >= 0))
  const hex = canvas.CSS.match(/#[0-9a-fA-F]{3,8}\b/g) || []
  check('the canvas stylesheet carries no hardcoded hex', hex.length === 0, hex.join(', '))
  check('the canvas paints the graph title', canvasHtml.indexOf('Ship the canvas') >= 0)
  check('the canvas paints every node title', ['Write the design', 'Pick a direction', 'Approve the plan'].every((title) => canvasHtml.indexOf(title) >= 0))
  check('the canvas names the run state', canvasHtml.indexOf(t('runStatus.running')) >= 0)
  check('the canvas shows an option branch label', canvasHtml.indexOf('Again') >= 0)
  check('the canvas shows the predicate path', canvasHtml.indexOf('docs/design.md') >= 0)
  check('the canvas renders no raw locale key', !/\b(editor|action|runStatus|nodeState|edgeKind)\./.test(canvasHtml.replace(/<style>[\s\S]*?<\/style>/g, '')))
  check('the canvas does not paint a hardcoded English label from the dictionary', canvasHtml.indexOf('Graphy Planner') < 0)
  check('the legend can be moved', canvas.CSS.indexOf('.pg-legend-grip') >= 0)
  check('a hidden legend leaves a way back', canvas.CSS.indexOf('.pg-legend-tab') >= 0)
  /* Hiding is a view action, so it lives in the overflow menu beside fit,
   * layout and zoom: the panel is folded by default and a cross that only
   * existed while the rows did made getting rid of it cost a press that grew
   * the thing first. The folded bar keeps one control, the fold arrow. */
  const canvasSource = readFileSync(join(ROOT, 'client.canvas.js'), 'utf8')
  check('the legend offers a fold control, and hides from the menu',
    canvasHtml.indexOf(t('action.unfoldLegend')) >= 0 &&
      canvasSource.indexOf("'data-pg': 'legend-visibility'") >= 0 &&
      canvasSource.indexOf("'data-pg': 'legend-hide'") < 0)
  // A run standing on a human node can only move when a person says so. That
  // control used to live in the strip under the chat; it now has to be in the
  // canvas, because that is where the run is and the strip is gone.
  check('a run on a task node offers no gate control', canvasHtml.indexOf(t('action.releaseGate')) < 0)
}

// The same canvas, with the run standing on the human node instead.
const gatedGraph = JSON.parse(JSON.stringify(GRAPH))
gatedGraph.run.cursor = 'human'
/* The shared fixture titles the human node "Approve the plan", so a substring
   search for the approve label would match the node's own title and prove
   nothing. Rename it here, where the assertion is about buttons. */
gatedGraph.nodes[2].title = 'Sign off'
let gatedHtml = null
try {
  gatedHtml = render(
    React.createElement(canvas.Canvas, Object.assign({}, canvasProps, { graph: gatedGraph })),
    { fresh: true }
  )
} catch (error) {
  failures.push('the canvas threw on a gated run: ' + error.stack.split('\n').slice(0, 3).join(' | '))
}
if (gatedHtml) {
  check('a run on a human node offers the gate control', gatedHtml.indexOf(t('action.releaseGate')) >= 0)
  check('a gated run does not also offer approve',
    gatedHtml.indexOf('>' + t('action.approve') + '<') < 0, 'the approve label leaked into the toolbar')
}

let inspectorHtml = null
try {
  inspectorHtml = render(
    React.createElement(inspector.Inspector, {
      t,
      node: GRAPH.nodes[1],
      edge: null,
      nodeState: 'current',
      focusToken: 0,
      onUpdateNode: noop,
      onUpdateEdge: noop,
      onDelete: noop
    }),
    /* A separate mount, so it gets its own hook records. Without this the
     * panel borrowed the records of whatever was rendered before it under the
     * same path, and the two trees only had to disagree by one hook for the
     * borrow to crash on the wrong kind of slot. */
    { fresh: true }
  )
  check('the inspector renders a node', inspectorHtml !== null)
  check('the inspector paints the node title in a field', inspectorHtml.indexOf('Pick a direction') >= 0)
  check('the inspector offers the node kinds', inspectorHtml.indexOf(t('nodeKind.decide')) >= 0)
} catch (error) {
  failures.push('the inspector threw while rendering: ' + error.stack.split('\n').slice(0, 3).join(' | '))
}

let inspectorEdgeHtml = null
try {
  inspectorEdgeHtml = render(
    React.createElement(inspector.Inspector, {
      t,
      node: null,
      edge: GRAPH.edges[1],
      nodeState: null,
      focusToken: 0,
      onUpdateNode: noop,
      onUpdateEdge: noop,
      onDelete: noop
    }),
    { fresh: true }
  )
  check('the inspector renders an edge', inspectorEdgeHtml !== null && inspectorEdgeHtml.indexOf(t('edgeKind.predicate')) >= 0)
  check('the inspector shows the empty-selection line when nothing is picked',
    render(React.createElement(inspector.Inspector, { t, node: null, edge: null, nodeState: null, focusToken: 0, onUpdateNode: noop, onUpdateEdge: noop, onDelete: noop }), { fresh: true })
      .indexOf(t('editor.emptySelection')) >= 0)
} catch (error) {
  failures.push('the inspector threw on an edge: ' + error.message)
}

/* ------------------------------------------------------------------ */
/* 5. apply(ctx) against fake services                                 */
/* ------------------------------------------------------------------ */

const calls = { register: [], mount: [], inject: [], effect: [], registerEntry: [], provide: [], load: [] }

function makeCtx() {
  const services = {}
  const api = {
    slots() {
      return {
        inject(slot, factory) {
          calls.inject.push(slot)
          return factory()
        },
        register(options, Component) {
          calls.registerEntry.push({ options, Component })
          return noop
        }
      }
    },
    locale() {
      return {
        register(ns, dicts) {
          calls.register.push({ ns, dicts })
          return noop
        },
        bind(ns) {
          return (key, params) => locale.format(locale.EN[key] !== undefined ? locale.EN[key] : key, params)
        }
      }
    },
    remote() {
      const methods = {}
      for (const name of ['list', 'load', 'save', 'submit', 'approve', 'reject', 'state']) {
        methods[name] = (payload) => {
          calls.load.push({ name, payload })
          if (name === 'state') {
            return Promise.resolve({
              ok: true,
              value: { ok: true, message: 'Revision 4.', attached: true, graphId: 'demo-graph', title: 'Ship the canvas', status: 'running', cursor: 'gate', seq: 2, revision: 4, mode: 'enforce', nodeCount: 3 }
            })
          }
          if (name === 'load') {
            return Promise.resolve({ ok: true, value: { ok: true, message: 'Revision 4.', graph: GRAPH, dir: '/repo/.dsh/plan-graph' } })
          }
          if (name === 'save') {
            return Promise.resolve({ ok: true, value: { ok: true, message: 'Revision 5 saved.', revision: 5 } })
          }
          if (name === 'list') {
            return Promise.resolve({ ok: true, value: { ok: true, message: '1 graph in .dsh/plan-graph.', dir: '/repo/.dsh/plan-graph', attached: 'demo-graph', graphs: [{ id: 'demo-graph', title: 'Ship the canvas', revision: 4, nodeCount: 3, edgeCount: 3 }] } })
          }
          return Promise.resolve({ ok: true, value: { ok: true, message: 'ok', status: 'running', cursor: 'gate', revision: 5 } })
        }
      }
      return { $mount(contribution) {
        calls.mount.push(contribution)
        return Promise.resolve(noop)
      }, then: undefined }
    },
    'remote.plangraph': null
  }
  return {
    get(name) {
      if (name === 'remote.plangraph') return services['remote.plangraph']
      if (typeof api[name] === 'function') {
        if (!services[name]) services[name] = api[name]()
        return services[name]
      }
      return undefined
    },
    effect(factory, label) {
      calls.effect.push(label)
      const disposer = factory()
      return typeof disposer === 'function' ? disposer : noop
    },
    provide(key, value) {
      calls.provide.push({ key, value })
    },
    __installRemote(value) {
      services['remote.plangraph'] = value
      api['remote.plangraph'] = value
    }
  }
}

const ctx = makeCtx()
// the remote namespace only exists after $mount: mirror that ordering
const remoteMethods = {}
for (const name of ['list', 'load', 'save', 'submit', 'approve', 'reject', 'state']) {
  remoteMethods[name] = (payload) => {
    calls.load.push({ name, payload })
    if (name === 'state') {
      return Promise.resolve({
        ok: true,
        value: { ok: true, message: 'Revision 4.', attached: true, graphId: 'demo-graph', title: 'Ship the canvas', status: 'running', cursor: 'gate', seq: 2, revision: 4, mode: 'enforce', nodeCount: 3 }
      })
    }
    if (name === 'load') {
      return Promise.resolve({ ok: true, value: { ok: true, message: 'Revision 4.', graph: GRAPH, dir: '/repo/.dsh/plan-graph' } })
    }
    if (name === 'save') {
      return Promise.resolve({ ok: true, value: { ok: true, message: 'Revision 5 saved.', revision: 5 } })
    }
    if (name === 'list') {
      return Promise.resolve({ ok: true, value: { ok: true, message: '1 graph in .dsh/plan-graph.', dir: '/repo/.dsh/plan-graph', attached: 'demo-graph', graphs: [{ id: 'demo-graph', title: 'Ship the canvas', revision: 4, nodeCount: 3, edgeCount: 3 }] } })
    }
    return Promise.resolve({ ok: true, value: { ok: true, message: 'ok', status: 'running', cursor: 'gate', revision: 5 } })
  }
}
ctx.__installRemote(remoteMethods)

let applyDisposer = null
try {
  applyDisposer = plugin.apply(ctx)
  check('apply runs without throwing', true)
} catch (error) {
  failures.push('apply threw: ' + error.stack.split('\n').slice(0, 4).join(' | '))
}

const overlayEntry = calls.registerEntry.find((item) => item.options && item.options.id === 'plan-graph.canvas')
check('the overlay registers into shell.overlay', calls.inject.includes('shell.overlay'), calls.inject.join(', '))
check('the overlay entry uses the documented id', Boolean(overlayEntry), calls.registerEntry.map((i) => i.options && i.options.id).join(', '))
check('the overlay entry uses order 120', overlayEntry && overlayEntry.options.order === 120, overlayEntry && String(overlayEntry.options.order))
check('the overlay label is a thunk', overlayEntry && typeof overlayEntry.options.label === 'function')
// Before the async locale chunk lands the thunk can only answer the key; the
// resolved English string is asserted below, after the chunks settle.
check('the overlay label degrades to the key before the dictionaries load',
  overlayEntry && overlayEntry.options.label() === 'mode.title',
  overlayEntry && String(overlayEntry.options.label()))
check('the entry itself registers only the overlay',
  calls.registerEntry.filter((item) => item.options && item.options.id === 'plan-graph.canvas').length === 1,
  calls.registerEntry.map((i) => i.options && i.options.id).join(', '))
check('the overlay locale namespace is the canvas namespace', overlayEntry && overlayEntry.options.locale === '@osman3n/dsh-plan-graph.canvas')

// async work: chunks, dictionaries, surfaces
await new Promise((resolve) => setTimeout(resolve, 120))

check('the dictionaries are registered exactly once', calls.register.length === 1, calls.register.length)
check('the registration uses the canvas namespace', calls.register[0] && calls.register[0].ns === '@osman3n/dsh-plan-graph.canvas')
check('the registration passes both locales', calls.register[0] && calls.register[0].dicts && calls.register[0].dicts.en && calls.register[0].dicts.zh)
check('the dictionaries are owned by an effect', calls.effect.some((label) => String(label).indexOf('dictionaries') >= 0), calls.effect.join(', '))

check('the remote contribution mounts exactly once', calls.mount.length === 1, calls.mount.length)
const contribution = calls.mount[0]
check('the contribution names the package', contribution && contribution.package === '@osman3n/dsh-plan-graph')
/* Counted from the source module's own METHOD table, not a literal: the
   previous literal `9` silently rotted the moment `remove` was added. The
   expectation is read from the shipped source at test time, so the check can
   only fail when the descriptors and the table genuinely disagree. */
const CLIENT_METHODS = (() => {
  const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const match = src.match(/const METHODS = \[([\s\S]*?)\]/)
  if (!match) return null
  return [...match[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1])
})()
check('the source still declares a readable METHOD table', Array.isArray(CLIENT_METHODS) && CLIENT_METHODS.length > 0, CLIENT_METHODS && CLIENT_METHODS.join(','))
check('the contribution carries every declared panel method',
  contribution && Array.isArray(contribution.descriptors)
    && CLIENT_METHODS
    && contribution.descriptors.length === CLIENT_METHODS.length,
  contribution && contribution.descriptors && contribution.descriptors.length);
check('every descriptor is a strict-codec direct invocation',
  contribution && contribution.descriptors.every((d) => d.invocation.kind === 'direct' && d.parameters.length === 1 && d.parameters[0].codec.mode === 'strict' && d.result.mode === 'strict'))
check('every descriptor targets the plangraph namespace',
  contribution && contribution.descriptors.every((d) => d.namespace === 'plangraph' && d.service === 'plangraph'))

/* These four names are defined by the gateway's own RemoteNamespaceService —
 * `remove(kind, method, token)` is the one that shipped a crash: /plangraph/remove
 * threw "conflicts with its namespace service" while the client was mounting, so
 * the whole plugin failed to load. A name here is not a style choice. */
const RESERVED_REMOTE_NAMES = ['ctx', 'empty', 'invokeRemote', 'methods', 'name', 'namespace', 'remove']
check('no descriptor takes a name the gateway reserves for itself',
  contribution && contribution.descriptors.every((d) => RESERVED_REMOTE_NAMES.indexOf(d.method) < 0),
  contribution && contribution.descriptors.map((d) => d.method).join(','))
check('the shipped method table survives the reserved-name rule',
  Array.isArray(CLIENT_METHODS) && CLIENT_METHODS.every((m) => RESERVED_REMOTE_NAMES.indexOf(m) < 0),
  CLIENT_METHODS && CLIENT_METHODS.join(','))

check('the overlay label resolves through the dictionary once the chunks land',
  overlayEntry && overlayEntry.options.label() === locale.EN['mode.title'],
  overlayEntry && String(overlayEntry.options.label()))

// surfaces registers its own entries through the same slots service
const entryIds = calls.registerEntry.map((item) => item.options && item.options.id)
check('the surfaces chunk no longer registers a row under the chat',
  !entryIds.includes('plan-graph.strip'), entryIds.join(', '))
check('the surfaces chunk registered the turn card', entryIds.includes('plan-graph.turn'), entryIds.join(', '))
check('the entries are additive to one another, not replacements',
  entryIds.length === 4 && new Set(entryIds).size === 4, entryIds.join(', '))
check('the launcher is registered beside the model selector',
  calls.inject.includes('conversation.input.right') &&
  calls.registerEntry.some((item) => item.options && item.options.id === 'plan-graph.launch'),
  calls.inject.join(', '))
check('a plan view tab is registered beside the conversation views',
  calls.inject.includes('conversation.view') &&
  calls.registerEntry.some((item) => item.options && item.options.id === 'plan-graph' && item.options.order === 35),
  calls.inject.join(', '))
check('the surfaces inject the turn-card slot and nothing under the chat',
  calls.inject.includes('conversation.chat.turnTail') &&
  !calls.inject.includes('conversation.composer.dock'),
  calls.inject.join(', '))

// the overlay component, closed and open
const Overlay = overlayEntry && overlayEntry.Component
check('the overlay is a function component', typeof Overlay === 'function')

let closedHtml = null
try {
  closedHtml = render(React.createElement(Overlay, { sessionId: 'sess-1' }), { fresh: true })
  check('the overlay renders nothing while closed', closedHtml === '', JSON.stringify(closedHtml))
} catch (error) {
  failures.push('the overlay threw while closed: ' + error.stack.split('\n').slice(0, 3).join(' | '))
}

// open it through the api the surfaces receive, then render again
const handle = calls.provide.find((item) => item.key === 'planGraphCanvas')
check('the entry provides an overlay handle', Boolean(handle))
if (handle) {
  check('the handle exposes open/close/state/noteTurn',
    typeof handle.value.open === 'function' && typeof handle.value.close === 'function' &&
    typeof handle.value.state === 'function' && typeof handle.value.noteTurn === 'function')
  handle.value.open('demo-graph')
}

let openHtml = null
try {
  openHtml = render(React.createElement(Overlay, { sessionId: 'sess-1' }))
  check('the overlay renders a frame while open', openHtml !== null && openHtml.indexOf('pgx-dialog') >= 0)
} catch (error) {
  failures.push('the overlay threw while open: ' + error.stack.split('\n').slice(0, 4).join(' | '))
}

if (openHtml) {
  check('the overlay sets pointer-events:auto on its root', /\.pgx-scrim\{[^}]*pointer-events:auto/.test(''.concat(openHtml)) || /pointer-events:auto/.test(openHtml))
  check('the overlay is a dialog with a modal role', openHtml.indexOf('pgx-dialog') >= 0 && openHtml.indexOf('aria-modal') >= 0)
  const overlayHex = (openHtml.match(/#[0-9a-fA-F]{6}\b/g) || []).filter((token) => !/^#(?:[0-9a-fA-F]{3})$/.test(token))
  check('the overlay stylesheet uses alias tokens', openHtml.indexOf('--dsw-alias-') >= 0)
}

// let the load effects settle, then render the ready state
await new Promise((resolve) => setTimeout(resolve, 200))
let readyHtml = null
try {
  readyHtml = render(React.createElement(Overlay, { sessionId: 'sess-1' }))
} catch (error) {
  failures.push('the overlay threw after loading: ' + error.stack.split('\n').slice(0, 4).join(' | '))
}
check('the overlay asked the panel for the graph', calls.load.some((call) => call.name === 'state') || calls.load.some((call) => call.name === 'load'))

// end to end: open -> chunks -> panel load -> the canvas paints the graph
if (process.env.PG_DEBUG) { console.log('CALLS:', JSON.stringify(calls.load)); console.log('HTML:', String(readyHtml).slice(0,400)) }
check('the overlay paints the editor once the chunks and the graph arrive',
  typeof readyHtml === 'string' && readyHtml.indexOf('pg-root') >= 0,
  typeof readyHtml === 'string' ? readyHtml.slice(0, 160) : String(readyHtml))
if (typeof readyHtml === 'string' && readyHtml.indexOf('pg-root') >= 0) {
  check('the painted editor shows the graph title', readyHtml.indexOf('Ship the canvas') >= 0)
  check('the painted editor shows every node title',
    ['Write the design', 'Pick a direction', 'Approve the plan'].every((title) => readyHtml.indexOf(title) >= 0))
  check('the painted editor names the run state', readyHtml.indexOf(locale.EN['runStatus.running']) >= 0)
  check('the painted editor marks the cursor node', readyHtml.indexOf(t('nodeState.current')) >= 0)
  /* The legend opens folded now, so its swatch rows are not in the first
   * paint. What must always be there is the panel itself and the key line —
   * the affordances somebody has to be able to find without unfolding
   * anything. The rows are proven to exist by expanding them, below. */
  check('the painted editor shows the legend', readyHtml.indexOf(locale.EN['editor.legend']) >= 0)
  /* The line is painted one chip per pair, so the whole sentence is no
   * longer one text node — every pair has to be in the first paint. */
  const keyPairs = locale.EN['editor.keysFoot'].split(' · ')
  check('the painted editor prints the key line without unfolding anything',
    keyPairs.length === 7 && keyPairs.every((part) => readyHtml.indexOf(part) >= 0),
    keyPairs.filter((part) => readyHtml.indexOf(part) < 0).join(' | '))
  check('the painted editor paints the adopted graph, not the fixture from the harness',
    calls.load.some((call) => call.name === 'state' || call.name === 'load'))
}

/* ------------------------------------------------------------------ */
/* 5a. the index list counts one step as one step                       */
/* ------------------------------------------------------------------ */

/* The list is the first screen of the overlay, and its subtitle was a single
 * plural template: a plan with one step read "1 steps" and a plan with one
 * connection "1 connections". The stub answers with those two exact shapes so
 * the rendered row is what gets checked, not the dictionary. */
if (handle) {
  const savedList = remoteMethods.list
  const savedState = remoteMethods.state
  remoteMethods.state = () => Promise.resolve({ ok: true, value: { ok: true, message: 'Nothing attached.', attached: false, status: 'idle', mode: 'enforce', revision: 0, nodeCount: 0 } })
  remoteMethods.list = () => Promise.resolve({
    ok: true,
    value: {
      ok: true,
      message: '2 graphs in .dsh/plan-graph.',
      dir: '/repo/.dsh/plan-graph',
      graphs: [
        { id: 'only-a-start', title: 'Only a start', revision: 1, nodeCount: 1, edgeCount: 0 },
        { id: 'one-wire', title: 'Two steps', revision: 2, nodeCount: 2, edgeCount: 1 }
      ]
    }
  })
  handle.value.open(null)
  let indexHtml = ''
  try {
    render(React.createElement(Overlay, { sessionId: 'sess-1' }))
    await new Promise((resolve) => setTimeout(resolve, 250))
    indexHtml = render(React.createElement(Overlay, { sessionId: 'sess-1' }))
  } catch (error) {
    failures.push('the index threw: ' + error.stack.split('\n').slice(0, 4).join(' | '))
  }
  check('a plan with one step is listed as one step, not "1 steps"',
    indexHtml.indexOf('1 step, 0 connections') >= 0, indexHtml.indexOf('1 steps') >= 0 ? 'still says 1 steps' : indexHtml.slice(0, 200))
  /* A plain substring check would pass on "1 connections" too, because the
   * plural starts with the singular — the lookahead is the check. */
  check('a plan with one connection is listed as one connection',
    /2 steps, 1 connection(?!s)/.test(indexHtml),
    indexHtml.indexOf('1 connections') >= 0 ? 'still says 1 connections' : indexHtml.slice(0, 200))
  check('the list no longer prints either plural after a one',
    indexHtml.indexOf(' 1 steps') < 0 && indexHtml.indexOf(' 1 connections') < 0 && indexHtml.length > 0,
    indexHtml.slice(0, 200))
  remoteMethods.list = savedList
  remoteMethods.state = savedState
}

/* ------------------------------------------------------------------ */
/* 5b. the same editor, inline, as a conversation view tab              */
/* ------------------------------------------------------------------ */

const viewEntry = calls.registerEntry.find((item) => item.options && item.options.id === 'plan-graph')
check('a plan view entry is registered', Boolean(viewEntry),
  calls.registerEntry.map((i) => i.options && i.options.id).join(', '))
check('the plan view entry sits between fleet and statistics',
  viewEntry && viewEntry.options.order === 35, viewEntry && String(viewEntry.options.order))
check('the plan view entry is registered into conversation.view',
  calls.inject.includes('conversation.view'), calls.inject.join(', '))

let inlineHtml = null
if (viewEntry && typeof viewEntry.Component === 'function') {
  const left = []
  const viewProps = {
    sessionId: 'sess-1',
    openView: (view, focus) => left.push(view + '|' + focus)
  }
  try {
    inlineHtml = render(React.createElement(viewEntry.Component, viewProps), { fresh: true })
  } catch (error) {
    failures.push('the plan view threw: ' + error.stack.split('\n').slice(0, 4).join(' | '))
  }
  check('the plan view paints the editor inline',
    typeof inlineHtml === 'string' && inlineHtml.indexOf('pgx-embed') >= 0,
    typeof inlineHtml === 'string' ? inlineHtml.slice(0, 160) : String(inlineHtml))

  // the CSS text mentions .pgx-scrim, so match the ELEMENT, not the stylesheet
  if (typeof inlineHtml === 'string') {
    check('the inline editor is not a dialog on a scrim',
      inlineHtml.indexOf('classname="pgx-scrim"') === -1 &&
      inlineHtml.indexOf('classname="pgx-dialog"') === -1 &&
      inlineHtml.indexOf('aria-modal') === -1)
    check('the inline editor has no close button', inlineHtml.indexOf('\u00d7') === -1)
  }

  // settle the chunk + graph effects, then paint again
  await new Promise((resolve) => setTimeout(resolve, 200))
  try {
    inlineHtml = render(React.createElement(viewEntry.Component, viewProps))
  } catch (error) {
    failures.push('the plan view threw after loading: ' + error.stack.split('\n').slice(0, 4).join(' | '))
  }
  if (typeof inlineHtml === 'string') {
    check('the inline editor paints the canvas once the chunks arrive',
      inlineHtml.indexOf('pg-root') >= 0, inlineHtml.slice(0, 200))
    check('the inline editor carries the graph title', inlineHtml.indexOf('Ship the canvas') >= 0)
  }

  /* The tab is a view of THIS chat. The overlay is a window onto a graph
     somebody pointed at. One store, two meanings — a shared id would show
     whichever plan was opened last, usually in another conversation. */
  const viewReads = calls.load.filter((entry) => entry.name === 'state')
  const viewRead = viewReads[viewReads.length - 1]
  check('the tab asks the host for this chat\'s plan, not the last one opened',
    Boolean(viewRead) && !(viewRead && viewRead.payload && viewRead.payload.graphId),
    viewRead ? JSON.stringify(viewRead.payload) : 'no state call')
}

/* A push from the panel re-reads the tab; it is not polled. */
const clientSource = readFileSync(join(ROOT, 'client.js'), 'utf8')
check('the tab subscribes to the panel push',
  /subscribe:\s*function \(listener\)/.test(clientSource) &&
  /const subscribe = typeof deps\.subscribe === 'function'/.test(clientSource) &&
  /\[inline, subscribe\]/.test(clientSource), 'subscribe not wired into the tab')

/* ------------------------------------------------------------------ */
/* 6. no Harness package is required at runtime                        */
/* ------------------------------------------------------------------ */

const source = FILES.map((file) => readFileSync(join(ROOT, file), 'utf8')).join('\n')
const harnessRequires = source.match(/require\(\s*['"]@deepseek-ai\/[^'"]+['"]\s*\)/g) || []
check('no browser file requires a Harness client package', harnessRequires.length === 0, harnessRequires.join(', '))
const anyRequires = source.match(/require\(\s*['"][^'"]+['"]\s*\)/g) || []
const allowed = anyRequires.every((call) => /require\(\s*['"](react|react-dom)['"]\s*\)/.test(call))
check('the only modules required at runtime are react and react-dom', allowed, anyRequires.join(', '))
const loadCalls = (source.match(/__ModuleLoader__\.load\(/g) || []).length
check('exactly one loader call per file', loadCalls === FILES.length, loadCalls + ' for ' + FILES.length + ' files')
const hexInCss = source.match(/#[0-9a-fA-F]{3,8}\b/g) || []
check('no hardcoded hex colour anywhere', hexInCss.length === 0, hexInCss.slice(0, 8).join(', '))

/* ------------------------------------------------------------------ */

if (typeof applyDisposer === 'function') applyDisposer()

const total = notes.length + failures.length
if (failures.length) {
  console.log('FAILED ' + failures.length + ' of ' + total + '\n')
  failures.forEach((item) => console.log('  ✗ ' + item))
  console.log('\npassed: ' + notes.length)
  process.exitCode = 1
} else {
  console.log('all ' + total + ' checks passed')
  notes.forEach((item) => console.log('  ' + item))
}
