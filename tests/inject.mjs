/**
 * The bug this exists for.
 *
 * Every other harness in this directory hands `apply()` a FAKE ctx — a plain
 * object that answers any property. Against a fake ctx, an undeclared service
 * is indistinguishable from a declared one, so the plugin looked perfect while
 * the real switch did nothing at all: cordis threw `cannot get property
 * "remote" without inject` on the first click.
 *
 * So this probe runs the plugin on a REAL cordis Context with REAL services and
 * then CLICKS the launcher. It asserts the click reaches the command service.
 *
 * It has since caught a SECOND, worse version of the same class of bug: the
 * fake gateway used to carry `this.commands = {...}`, which the real gateway
 * never does. The plugin read `remote.commands` as a PROPERTY, found it in the
 * fake, and found nothing in production. The fake is now faithful (a bare
 * gateway plus a dotted-key namespace), and the two assertions at the top of
 * this file exist so it cannot drift back into being more generous than the
 * platform.
 *
 * Honest note on what the negative controls proved. Reverting the
 * `remote.commands` DECLARATION from `inject` still lets the clicks pass,
 * because `lookup` asks `ctx.get('remote.commands')` first and `ctx.get` does
 * not require a declaration. What breaks without the declaration is the
 * PROPERTY path (`ctx.remote.commands` throws `cannot get property
 * "remote.commands" without inject`) — which is precisely the path the old
 * code used. So the property read was the bug; the declaration is belt and
 * braces for the fallback. This file would rather say that plainly than claim
 * both halves were load-bearing.
 */
import { existsSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/* This is the one test that needs a real Cordis to mean anything: the whole
 * point is that `ctx.remote` throws without a declaration, and a stub cannot
 * throw the real error. Cordis is an ordinary package on npm, and this
 * checkout does not depend on it — the plugin has no dependencies at all — so
 * it is present in node_modules only after `npm i --no-save`. When it is
 * absent the test SKIPS, loudly, rather than pretending to pass; set
 * CORDIS_ENTRY to point at any copy without installing one.
 *
 * The paragraph above used to say Cordis shipped only inside the DSH app
 * bundle. That was false, and it cost this file its only real coverage:
 * `npm view @deepseek-ai/cordis version` answers 4.1.0 from the registry, so
 * the skip was a false negative that had been running for as long as the test
 * has existed. The version installed here is the version the app bundles. */
const CORDIS_PATH = process.env.CORDIS_ENTRY || './node_modules/@deepseek-ai/cordis/lib/index.js'
if (!existsSync(CORDIS_PATH)) {
  console.log('SKIP the cordis inject test: no Cordis at ' + CORDIS_PATH)
  console.log('     Install it once with: npm i --no-save @deepseek-ai/cordis')
  console.log('     or point CORDIS_ENTRY at an existing lib/index.js.')
  console.log('\nthe inject test did not run')
  // Exit 77 is the "skipped" convention, so the runner can say so instead of
  // counting a test that never executed as a pass.
  process.exit(77)
}
const CORDIS = pathToFileURL(CORDIS_PATH).href
const { Context, Service } = await import(CORDIS)

let failed = 0
const check = (name, ok, extra) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra === undefined ? '' : ' — ' + extra))
  if (!ok) failed++
}

/* ---- real services, real library --------------------------------------- */

/* A plugin must be a function/class or an object with `apply`. Passing an
 * INSTANCE is rejected ("invalid plugin ... received object"), so the three
 * services are declared as Service subclasses and installed as classes. */
const slotsHolder = { entries: [], injected: [] }
class SlotsPlugin extends Service {
  constructor(ctx) {
    super(ctx, 'slots')
    slotsHolder.entries = this.entries = []
    slotsHolder.injected = this.injected = []
  }
  inject(slot, fn) {
    this.injected.push(slot)
    fn()
  }
  register(options, Component) {
    this.entries.push({ slot: options.name, options, Component })
    return () => {}
  }
}
/* The gateway is a BARE service. It is the container the namespaces are
 * mounted into, and it does NOT expose them as properties — the real
 * `@deepseek-ai/dsh-api-gateway` registers each namespace as its own service
 * under the DOTTED key `remote.<namespace>`:
 *
 *   as createNamespace(name, descriptors) {
 *     const fiber = this.ownerCtx.plugin({
 *       name: remoteServiceKey(name),          // -> 'remote.commands'
 *       apply: (ctx) => { service = new RemoteNamespaceService(ctx, name, ...) },
 *     })
 *     await fiber
 *   }
 *
 * The old fake put `this.commands = {...}` straight on the gateway object,
 * which is friendlier than the platform will ever be. That single generous
 * line is why 22 green harnesses missed a switch that did nothing: the plugin
 * read `remote.commands`, the fake had it, the real gateway did not.
 *
 * Proved by .tmp/probe-dotted.mjs against real cordis:
 *   ctx.get('remote.commands')   -> object
 *   ctx.remote.commands          -> object  (get trap resolves the dotted key)
 *   'commands' in ctx.remote     -> false   (NOT a property of the gateway)
 */
const remoteHolder = { executed: [] }
class RemotePlugin extends Service {
  constructor(ctx) {
    super(ctx, 'remote')
  }
  async $mount() {
    return () => {}
  }
}
/* The commands namespace, registered exactly the way the gateway does it: its
 * own fiber named `remote.commands`, whose service key is the dotted name. */
const commandsFiber = {
  name: 'remote.commands',
  apply(ctx) {
    class Commands extends Service {
      constructor(c) {
        super(c, 'remote.commands')
        remoteHolder.executed = this.executed = []
      }
      async execute(sessionId, line) {
        this.executed.push([sessionId, line])
        return { ok: true, value: { kind: 'success', text: 'ok' } }
      }
    }
    new Commands(ctx)
  },
}
class LocalePlugin extends Service {
  constructor(ctx) {
    super(ctx, 'locale')
  }
  register() {
    return () => {}
  }
  bind() {
    return (key) => key
  }
}

const root = new Context()
root.plugin(SlotsPlugin)
root.plugin(RemotePlugin)
root.plugin(LocalePlugin)
/* The namespace fiber, awaited like the gateway awaits it. Without the await
 * its `apply` has not run when the launcher registers, and the probe would
 * blame the plugin for the probe's own haste. */
await root.plugin(commandsFiber)
const slots = slotsHolder
const remote = remoteHolder

/* Assert the FAKE is faithful before trusting anything the probe concludes.
 * If `commands` ever appears as a property of the gateway here, the fake has
 * drifted back to being friendlier than the platform and this probe is
 * worthless again. */
check(
  'the fake gateway does NOT carry .commands as a property',
  !('commands' in root.remote),
  String('commands' in root.remote)
)
check(
  "the fake gateway's namespace answers only to the dotted key",
  typeof (() => { try { return root.get('remote.commands') } catch (e) { return 'THREW' } })() === 'object' &&
    typeof (() => { try { return root.remote.commands } catch (e) { return 'THREW' } })() === 'object',
  'ctx.get and the get trap must both resolve it'
)

/* ---- load the real client half ----------------------------------------- */

globalThis.document = {
  activeElement: null,
  body: { appendChild() {}, removeChild() {}, style: {} },
  head: { appendChild() {} },
  documentElement: {},
  contains: () => true,
  querySelector: () => null,
  createElement: () => ({ style: {}, dataset: {}, appendChild() {} }),
  addEventListener() {},
  removeEventListener() {},
}
globalThis.window = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
  requestAnimationFrame: (fn) => setTimeout(fn, 0),
  innerWidth: 1280,
  innerHeight: 800,
  devicePixelRatio: 1,
  getComputedStyle: () => ({ getPropertyValue: () => '' }),
  addEventListener() {},
  removeEventListener() {},
}

/* A React stand-in that records what was built so the tree can be walked and a
 * handler called by hand. Element children include nested arrays, flattened. */
const hooks = new Map()
let hookSeq = 0
const flatten = (value, out) => {
  if (Array.isArray(value)) for (const item of value) flatten(item, out)
  else if (value !== null && value !== undefined && value !== false) out.push(value)
  return out
}
const React = {
  createElement(type, props, ...children) {
    return { type, props: props || {}, children: flatten(children, []) }
  },
  Fragment: 'fragment',
  useState(initial) {
    const id = hookSeq++
    if (!hooks.has(id)) hooks.set(id, typeof initial === 'function' ? initial() : initial)
    return [hooks.get(id), (next) => hooks.set(id, typeof next === 'function' ? next(hooks.get(id)) : next)]
  },
  useRef(initial) {
    const id = hookSeq++
    if (!hooks.has(id)) hooks.set(id, { current: initial })
    return hooks.get(id)
  },
  useEffect() {},
  useMemo(fn) {
    return fn()
  },
  useCallback(fn) {
    return fn
  },
  useSyncExternalStore(subscribe, get) {
    return get()
  },
}
const loaded = []
globalThis.window.__ModuleLoader__ = {
  load({ id, factory }) {
    const registration = { id, factory }
    loaded.push(registration)
    return registration
  },
}
const reactJsx = { jsx: React.createElement, jsxs: React.createElement }
globalThis.window.__ModuleLoader__.load({
  id: 'stub-jsx',
  factory: () => reactJsx,
})

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
new Function('window', 'globalThis', source)(globalThis.window, globalThis)
const entry = loaded.find((item) => item.id === '@osman3n/dsh-plan-graph')
check('the browser half registers itself', entry !== undefined)

/* ---- apply it, then read the declared inject list ---------------------- */

/* `require.async` is how the real loader pulls sibling chunks. The probe does
 * not need their contents, but a missing `async` made the plugin believe its
 * locale chunk failed — noise around the one thing being measured. */
const chunkStub = {
  NAME: 'stub',
  registerSurfaces() {},
  Canvas: () => null,
  Inspector: () => null,
  DICTS: { en: {}, zh: {} },
  NS: '@osman3n/dsh-plan-graph.canvas',
  EN: {},
  ZH: {},
}
const factoryRequire = (specifier) => {
  if (specifier === 'react') return React
  if (specifier === 'react-dom') return { createPortal: (node) => node }
  throw new Error('unexpected require: ' + specifier)
}
factoryRequire.async = async () => chunkStub
const mod = entry.factory(factoryRequire)
const declared = mod.inject || []
check('remote is declared in inject', declared.includes('remote'), JSON.stringify(declared))
check(
  'the commands namespace is NOT declared, so its absence cannot block apply',
  !declared.includes('remote.commands'),
  JSON.stringify(declared)
)
check('slots and locale are still declared', declared.includes('slots') && declared.includes('locale'))

let applyError = null
let fiber = null
try {
  fiber = root.plugin({
    name: 'plan-graph-client',
    inject: declared,
    apply: (ctx) => mod.apply(ctx),
  })
} catch (error) {
  applyError = error
}
check('applying the browser half did not throw', applyError === null, applyError && applyError.message)
/* A fiber does not run `apply` synchronously: cordis defers until every
 * declared service is committed. Without this await the slots service is
 * never called and the probe would blame the plugin for its own haste. */
try {
  await fiber
} catch (error) {
  applyError = error
}
await new Promise((resolve) => setTimeout(resolve, 60))
check('the fiber settled without error', applyError === null, applyError && applyError.message)

const launcherEntry = slots.entries.find((item) => item.options.id === 'plan-graph.launch')
check('the launcher registered against the real slots service', launcherEntry !== undefined)

/* ---- click it ---------------------------------------------------------- */

const props = {
  sessionId: 'sess-real',
  useProjection: () => ({ active: false, graphId: null, touch: 0 }),
}
hookSeq = 0
let tree = launcherEntry.Component(props)
/* The launcher's structure is span > [style, button]; find the button. */
const findButton = (node) => {
  if (!node || typeof node !== 'object') return null
  if (node.type === 'button') return node
  for (const child of node.children || []) {
    const hit = findButton(child)
    if (hit) return hit
  }
  return null
}
const button = findButton(tree)
check('the launcher renders a button', button !== null)

async function clickAndRead(armedProps, label) {
  hookSeq = 0
  const treeArmed = launcherEntry.Component(Object.assign({}, props, armedProps))
  const btn = findButton(treeArmed)
  remote.executed.length = 0
  await btn.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 40))
  return remote.executed.slice()
}

const armedOff = await clickAndRead(
  { useProjection: () => ({ active: false, graphId: null, touch: 0 }) },
  'off'
)
check(
  'clicking an unarmed switch sends /graphy',
  armedOff.length === 1 && armedOff[0][0] === 'sess-real' && armedOff[0][1] === '/graphy',
  JSON.stringify(armedOff)
)

const armedOn = await clickAndRead(
  { useProjection: () => ({ active: true, graphId: 'demo', touch: 1 }) },
  'on'
)
check(
  'clicking an armed switch sends /graphy off',
  armedOn.length === 1 && armedOn[0][1] === '/graphy off',
  JSON.stringify(armedOn)
)


/* ---- a throw inside the click must not be swallowed --------------------- *
 * A throw inside a click handler is invisible: React does not paint it, the
 * button still looks alive, and the person pressing it reads that as "this
 * does nothing". That is precisely how the dotted-namespace bug presented.
 *
 * Exercised for real on a SECOND context that has a gateway but NO commands
 * namespace. With `remote.commands` undeclared, adding `.commands` to the
 * gateway THROWS `cannot get property "remote.commands" without inject` — the
 * exact error the user's click hit. The handler must absorb it.
 */
const bareRoot = new Context()
bareRoot.plugin(SlotsPlugin)
bareRoot.plugin(RemotePlugin)
bareRoot.plugin(LocalePlugin)
const bareWarnings = []
const realWarn = console.warn
console.warn = (...args) => { bareWarnings.push(args.join(' ')) }
let bareApplyError = null
try {
  await bareRoot.plugin({
    name: 'plan-graph-client-bare',
    inject: declared,
    apply: (ctx) => mod.apply(ctx),
  })
} catch (error) {
  bareApplyError = error
}
const bareEntry = slotsHolder.entries.find((e) => e.options.id === 'plan-graph.launch' && e.slot === 'conversation.input.right')
check('the launcher registers even with no commands namespace', bareApplyError === null && bareEntry !== undefined, bareApplyError && bareApplyError.message)
hookSeq = 0
const bareButton = findButton(
  bareEntry.Component({ sessionId: 'sess-bare', useProjection: () => ({ active: false, graphId: null, touch: 0 }) })
)
let bareThrew = null
try {
  await bareButton.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 40))
} catch (error) {
  bareThrew = error
}
console.warn = realWarn
check(
  'clicking with no commands service does not throw out of the handler',
  bareThrew === null,
  bareThrew === null ? 'no throw' : String(bareThrew && bareThrew.message)
)
check(
  'that failure is reported instead of vanishing',
  /* Two honest outcomes, both fine: the service is absent and said so, or a
   * read threw and the guard caught it. What must never happen is silence. */
  bareWarnings.some(
    (line) =>
      line.indexOf('switch could not move') >= 0 ||
      line.indexOf('command service is unavailable') >= 0
  ),
  JSON.stringify(bareWarnings.slice(0, 3))
)

console.log(failed === 0 ? 'ALL CHECKS PASSED' : 'FAILED ' + failed)
process.exit(failed === 0 ? 0 : 1)
