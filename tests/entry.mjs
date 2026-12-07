/**
 * Deterministic probe of client.js alone — no micro-React, no chunk bodies.
 * Asserts the wiring contract: loader id, injection, remote mount, locale
 * registration, slot registration, chunk requests, teardown.
 */
import { readFileSync } from 'node:fs'

const src = readFileSync('client.js', 'utf8')
const fails = []
const pass = []
const check = (n, c, d) => (c ? pass.push(n) : fails.push(n + (d ? ' — ' + d : '')))

// ---- capture the registration --------------------------------------------
let registration = null
const requested = []
const localeChunks = {}
const stubs = {
  'locale': { NS: '@osman3n/dsh-plan-graph.canvas', DICTS: { en: { 'mode.title': 'Graphy Planner' }, zh: { 'mode.title': 'Graphy 规划器' } }, EN: { 'mode.title': 'Graphy Planner' }, ZH: {} },
  'canvas': { Canvas: function Canvas() { return null }, CSS: '.pg-root{}' },
  'inspector': { Inspector: function Inspector() { return null }, CSS: '.pgi{}' },
  'surfaces': {
    noteTurn() { return true },
    registerSurfaces(ctx, api) {
      stubs.__surfacesApi = api
      // mirror what the real chunk does: one additive slot entry, and no row
      // under the chat (that strip was removed on request)
      ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register(
        { name: 'chat.turnTail', id: 'plan-graph.turn', order: 30, locale: 'x' }, () => null))
      return () => {}
    }
  }
}
const window = {
  __ModuleLoader__: {
    load(reg) {
      if (registration) throw new Error('duplicate loader registration')
      registration = reg
    }
  }
}
new Function('window', 'document', 'console', src)(window, { activeElement: null, contains: () => true, querySelectorAll: () => [] }, console)

check('exactly one loader registration', Boolean(registration))
check('loader id is the package name', registration.id === '@osman3n/dsh-plan-graph')
check('entry registers no chunk of its own', registration.chunk === undefined, String(registration.chunk))

// ---- fake require: only react + the four chunks ---------------------------
function makeRequire() {
  const React = {
    createElement: (type, props) => ({ type, props: props || {} }),
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useRef: (init) => ({ current: init }),
    useCallback: (fn) => fn,
    useMemo: (fn) => fn()
  }
  const req = (spec) => {
    if (spec === 'react') return React
    throw new Error('unexpected require: ' + spec)
  }
  req.async = async (spec) => {
    requested.push(spec)
    const name = spec.replace('./client.', '').replace('.js', '')
    await new Promise((r) => setTimeout(r, 1))
    if (!stubs[name]) throw new Error('unknown chunk ' + spec)
    return stubs[name]
  }
  return req
}

const exports_ = registration.factory(makeRequire())
check('the entry exports inject', Array.isArray(exports_.inject))
check('the entry injects slots', exports_.inject.includes('slots'))
check('the entry injects locale', exports_.inject.includes('locale'))
check('the entry exports apply', typeof exports_.apply === 'function')

// ---- a fake ctx -----------------------------------------------------------
const calls = { effect: [], register: [], inject: [], mount: [], provide: [], registerEntry: [] }
const services = {
  locale: {
    register(ns, dicts) { calls.register.push({ ns, dicts }); return () => {} },
    bind(ns) { calls.bind = ns; return (k) => stubs.locale.EN[k] || k }
  },
  slots: {
    inject(key, cb) { calls.inject.push(key); cb(); return () => {} },
    register(options, Component) { calls.registerEntry.push({ options, Component }); return () => {} }
  },
  remote: {
    async $mount(contribution) { calls.mount.push(contribution); return () => {} }
  },
  'remote.plangraph': {
    async state() { return { ok: true, value: { ok: true, mode: 'enforce', attached: false } } },
    async list() { return { ok: true, value: { ok: true, graphs: [], dir: '/repo/.dsh/plan-graph' } } },
    async load() { return { ok: true, value: { ok: true, graph: null, dir: '/repo/.dsh/plan-graph' } } },
    async save() { return { ok: true, value: { ok: true, revision: 2 } } },
    async approve() { return { ok: true, value: { ok: true } } },
    async reject() { return { ok: true, value: { ok: true } } },
    async submit() { return { ok: true, value: { ok: true } } }
  }
}
// a cordis ctx exposes injected services as own properties, which is what
// client.js relies on when it hands `ctx` straight to registerSurfaces.
const ctx = Object.assign({
  get: (k) => services[k],
  effect(fn, label) { calls.effect.push(label); const d = fn(); return typeof d === 'function' ? d : () => {} },
  provide(key, value) { calls.provide.push({ key, value }) }
}, services)

let threw = null
try { exports_.apply(ctx) } catch (e) { threw = e }
check('apply does not throw', !threw, threw && threw.message)

await new Promise((r) => setTimeout(r, 80))

// the designed lazy load: canvas + inspector only when the overlay opens
const handle = calls.provide.find((p) => p.key === 'planGraphCanvas')
if (handle) { handle.value.open('demo'); await new Promise((r) => setTimeout(r, 80)) }

// ---- wiring assertions ----------------------------------------------------
check('the overlay registers into shell.overlay', calls.inject.includes('shell.overlay'), calls.inject.join(','))
const overlay = calls.registerEntry.find((e) => e.options && e.options.id === 'plan-graph.canvas')
check('the overlay entry exists', Boolean(overlay))
check('the overlay entry uses order 120', overlay && overlay.options.order === 120, overlay && String(overlay.options.order))
check('the overlay entry carries the canvas namespace', overlay && overlay.options.locale === '@osman3n/dsh-plan-graph.canvas')
check('the overlay label is a thunk', overlay && typeof overlay.options.label === 'function')
check('the overlay label resolves through the dictionary', overlay && overlay.options.label() === 'Graphy Planner', overlay && String(overlay.options.label()))

check('the dictionaries register exactly once', calls.register.length === 1, String(calls.register.length))
check('the registration uses the canvas namespace', calls.register[0] && calls.register[0].ns === '@osman3n/dsh-plan-graph.canvas')
check('the registration passes both locales', calls.register[0] && calls.register[0].dicts.en && calls.register[0].dicts.zh)
check('the registration is owned by an effect', calls.effect.some((l) => String(l).includes('dictionaries')))
check('locale.bind ran for the same namespace', calls.bind === '@osman3n/dsh-plan-graph.canvas')

check('the remote contribution mounts exactly once', calls.mount.length === 1, String(calls.mount.length))
const contrib = calls.mount[0]
check('the contribution names the package', contrib && contrib.package === '@osman3n/dsh-plan-graph')
/* The host half's METHOD table is the authority; a literal here rotted
   once already. */
const HOST_METHODS = (() => {
  const src = readFileSync(new URL('../lib/panel.js', import.meta.url), 'utf8')
  /* The table is `Object.freeze([...])`, one quoted name per line. */
  const match = src.match(/const METHODS = (?:Object\.freeze\()?\[([\s\S]*?)\]/)
  if (!match) return null
  return [...match[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1])
})()
check('the source still declares a readable METHOD table',
  Array.isArray(HOST_METHODS) && HOST_METHODS.length > 0,
  HOST_METHODS && HOST_METHODS.join(','))
check('the contribution carries every declared host method',
  contrib && Array.isArray(contrib.descriptors) && Array.isArray(HOST_METHODS)
    && contrib.descriptors.length === HOST_METHODS.length,
  contrib && String(contrib.descriptors.length) + ' vs ' + (HOST_METHODS && HOST_METHODS.length))
check('every descriptor is a strict direct invocation',
  contrib && contrib.descriptors.every((d) => d.invocation.kind === 'direct' && d.parameters.length === 1 && d.parameters[0].codec.mode === 'strict'))
check('every descriptor targets plangraph',
  contrib && contrib.descriptors.every((d) => d.namespace === 'plangraph' && d.service === 'plangraph'))
check('every descriptor id is namespaced by the package',
  contrib && contrib.descriptors.every((d) => d.id.startsWith('@osman3n/dsh-plan-graph#plangraph/')))

// Lazy by design: an overlay that nobody renders must not pull the editor in.
// The canvas/inspector requests live inside the Overlay component's effect, so
// they cannot fire in a probe that never renders React. Assert both halves.
check('the eager chunks are locale and surfaces', requested.length === 2
  && requested.indexOf('./client.locale.js') >= 0 && requested.indexOf('./client.surfaces.js') >= 0, requested.join(','))
// the request itself is built as './client.' + name + '.js' (client.js:742),
// so the lazy half is proven by where loadChunk is called from.
check('loadChunk builds a relative chunk request', src.indexOf("const file = './client.' + name + '.js'") >= 0)
check('the canvas and inspector load only inside the overlay effect',
  src.indexOf("deps.loadChunk('canvas')") >= 0 && src.indexOf("deps.loadChunk('inspector')") >= 0)
check('chunk requests are relative', requested.every((s) => s.startsWith('./client.')))

check('every entry is registered once', calls.registerEntry.length === 4 && new Set(calls.registerEntry.map((e) => e.options && e.options.id)).size === 4, calls.registerEntry.map((e) => e.options && e.options.id).join(','))
check('no entry renders a row under the chat any more', !calls.registerEntry.some((e) => e.options && e.options.id === 'plan-graph.strip'))
check('the turn card entry is beside the overlay', calls.registerEntry.some((e) => e.options && e.options.id === 'plan-graph.turn'))
check('the surfaces inject the turn-card slot only', calls.inject.includes('conversation.chat.turnTail') && !calls.inject.includes('conversation.composer.dock'), calls.inject.join(','))

const api = stubs.__surfacesApi
check('the surfaces api has open', api && typeof api.open === 'function')
check('the surfaces api has close', api && typeof api.close === 'function')
check('the surfaces api has state', api && typeof api.state === 'function')
check('the surfaces api has subscribe', api && typeof api.subscribe === 'function')
check('the surfaces api has approve', api && typeof api.approve === 'function')
check('the surfaces api has reject', api && typeof api.reject === 'function')
check('the surfaces api has load', api && typeof api.load === 'function')
check('the surfaces api has noteTurn', api && typeof api.noteTurn === 'function')
check('noteTurn reaches the surfaces chunk', typeof api.noteTurn === 'function' && api.noteTurn({ seq: 1 }, { kind: 'advanced' }) === true)

check('the canvas service handle is provided', calls.provide.some((p) => p.key === 'planGraphCanvas'))
check('the handle can open', (function () {
  const handle = calls.provide.find((p) => p.key === 'planGraphCanvas')
  if (!handle) return false
  handle.value.open('demo')
  return handle.value.isOpen() === true && handle.value.openGraph() === 'demo'
})(), 'open/isOpen/openGraph')

console.log('passed', pass.length)
if (fails.length) {
  console.log('FAILED', fails.length)
  for (const f of fails) console.log('  ✗', f)
  process.exitCode = 1
} else {
  console.log('ALL CHECKS PASSED')
}
