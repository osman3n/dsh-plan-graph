/* A host that seeds only `react` must still paint the editor.
   This runs client.js with a require that throws for react-dom. */
import { readFileSync } from 'node:fs'

let failed = 0
const check = (n, ok, e) => { console.log((ok?'PASS':'FAIL')+' '+n+(e===undefined?'':' — '+e)); if(!ok) failed++ }

const registrations = []
globalThis.window = {
  __ModuleLoader__: { load: (registration) => registrations.push(registration) }
}

const React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
  useEffect: () => {},
  useRef: (init) => ({ current: init }),
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  useSyncExternalStore: (subscribe, get) => get()
}

const requested = []
function makeRequire() {
  const req = (spec) => {
    if (spec === 'react') return React
    if (spec === 'react-dom') throw new Error('not a seed word here')
    throw new Error('unexpected require: ' + spec)
  }
  req.async = async (spec) => { requested.push(spec); return {} }
  return req
}

const src = readFileSync('./client.js', 'utf8')
const loader = new Function('window', 'document', 'console', src)
loader(globalThis.window, { body: null, addEventListener(){}, removeEventListener(){} }, console)

check('the entry registered even without react-dom', registrations.length === 1)
const registration = registrations[0]
check('the registration is the package entry', registration && registration.id === '@osman3n/dsh-plan-graph')

/* the factory must not throw: the guarded import degrades to null */
let mod = null
try {
  mod = registration.factory(makeRequire())
  check('the factory did not throw when react-dom was absent', true)
} catch (error) {
  check('the factory did not throw when react-dom was absent', false, error.message)
}

check('the module still exposes inject and apply',
  mod && Array.isArray(mod.inject) && typeof mod.apply === 'function',
  mod ? JSON.stringify(mod.inject) : 'null')

/* and applying it must still register the slots and the handle */
const provided = []
const registered = []
const ctx = {
  get: (key) => (key === 'slots' ? {
    inject: (slot, fn) => fn(),
    register: (options, Component) => { registered.push({ slot: options.name, id: options.id }); return () => {} }
  } : key === 'locale' ? { register: () => () => {}, bind: () => (k) => k } : null),
  provide: (key, value) => provided.push({ key, value }),
  effect: (fn) => { try { fn() } catch (e) {} return () => {} }
}
try {
  mod.apply(ctx)
  check('apply() survived a require that never resolved chunks', true)
} catch (error) {
  check('apply() survived a require that never resolved chunks', false, error.message)
}

check('the overlay slot was still registered', registered.some((r) => r.id === 'plan-graph.canvas'), JSON.stringify(registered))
check('the launcher slot was still registered', registered.some((r) => r.id === 'plan-graph.launch'), JSON.stringify(registered))
check('the handle was still provided', provided.some((p) => p.key === 'planGraphCanvas'))

console.log(failed===0?'ALL CHECKS PASSED':'FAILED '+failed)
process.exit(failed===0?0:1)
