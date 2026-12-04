/* The legend's placement rules, exercised as pure functions. */
import { readFileSync } from 'node:fs'

let failed = 0
const check = (n, ok, e) => { console.log((ok?'PASS':'FAIL')+' '+n+(e===undefined?'':' — '+e)); if(!ok) failed++ }

const src = readFileSync('./client.canvas.js', 'utf8')
const registrations = []
globalThis.window = { __ModuleLoader__: { load: (r) => registrations.push(r) } }
const React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
  useEffect: () => {}, useRef: (init) => ({ current: init }),
  useCallback: (fn) => fn, useMemo: (fn) => fn(),
  useSyncExternalStore: (s, g) => g()
}
const req = (spec) => {
  if (spec === 'react') return React
  throw new Error('unexpected require: ' + spec)
}
req.async = async () => ({})
new Function('window', 'document', 'console', src)(
  globalThis.window,
  { body: null, addEventListener(){}, removeEventListener(){}, createElement(){ return {} } },
  console
)
const canvas = registrations[0].factory(req)
const clampLegendPlace = canvas.clampLegendPlace

// ---- pure clamping ----
const box = { width: 800, height: 600 }
check('a sane place is returned unchanged', JSON.stringify(clampLegendPlace(100, 200, box)) === '{"x":100,"y":200}')
check('a negative x is pulled to the left edge', clampLegendPlace(-40, 100, box).x === 0)
check('a negative y is pulled to the top edge', clampLegendPlace(100, -40, box).y === 0)
check('x cannot hide the panel past the right edge', clampLegendPlace(5000, 100, box).x === 800 - 48)
check('y cannot hide the panel past the bottom edge', clampLegendPlace(100, 5000, box).y === 600 - 32)
check('a fractional drag lands on whole pixels', Number.isInteger(clampLegendPlace(12.7, 33.2, box).x))
check('a missing box falls back instead of throwing', clampLegendPlace(10, 10, null).x === 10)
check('a NaN coordinate becomes 0, not NaN', clampLegendPlace(NaN, NaN, box).x === 0)

// ---- persistence: round-trip through a fake localStorage ----
const store = new Map()
globalThis.window.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k)
}

registrations.length = 0
new Function('window', 'document', 'console', src)(
  globalThis.window,
  { body: null, addEventListener(){}, removeEventListener(){}, createElement(){ return {} } },
  console
)
const canvas2 = registrations[0].factory(req)

check('the storage key is namespaced to this plugin', String(canvas2.LEGEND_KEY).indexOf('plan-graph') >= 0, canvas2.LEGEND_KEY)

check('nothing stored reads as the default corner', JSON.stringify(canvas2.readLegendPlace()) === '{"x":null,"y":null,"hidden":false}' || canvas2.readLegendPlace() === null, JSON.stringify(canvas2.readLegendPlace()))

store.set(canvas2.LEGEND_KEY, JSON.stringify({ x: 120, y: 90, hidden: false }))
const restored = canvas2.readLegendPlace()
check('a stored place comes back with its coordinates', restored && restored.x === 120 && restored.y === 90, JSON.stringify(restored))

store.set(canvas2.LEGEND_KEY, JSON.stringify({ x: 120, y: 90, hidden: true }))
check('a stored hidden flag comes back set', canvas2.readLegendPlace().hidden === true)

store.set(canvas2.LEGEND_KEY, JSON.stringify({ x: null, y: null, hidden: true }))
const unplaced = canvas2.readLegendPlace()
check('hiding a legend that was never moved stays saveable', unplaced && unplaced.hidden === true)
check('hiding a legend that was never moved keeps no coordinates', unplaced.x === null && unplaced.y === null, JSON.stringify(unplaced))

store.set(canvas2.LEGEND_KEY, '{not json')
let threw = false
let corrupt = null
try { corrupt = canvas2.readLegendPlace() } catch (e) { threw = true }
check('a corrupt stored value does not throw', !threw)
check('a corrupt stored value falls back to no placement', corrupt === null || corrupt.hidden === false, JSON.stringify(corrupt))

store.set(canvas2.LEGEND_KEY, JSON.stringify({ x: 'left', y: {}, hidden: 'yes' }))
let wrongTypes = null
try { wrongTypes = canvas2.readLegendPlace() } catch (e) { wrongTypes = 'threw' }
check('wrongly typed fields do not throw', wrongTypes !== 'threw')
check('wrongly typed coordinates are not trusted as a placement', !wrongTypes, JSON.stringify(wrongTypes))

canvas2.writeLegendPlace({ x: 44, y: 55, hidden: false })
check('a written place is read back verbatim', JSON.parse(store.get(canvas2.LEGEND_KEY)).x === 44)
canvas2.writeLegendPlace(null)
check('writing null clears the stored place', store.has(canvas2.LEGEND_KEY) === false)

console.log(failed===0?'ALL CHECKS PASSED':'FAILED '+failed)
process.exit(failed===0?0:1)
