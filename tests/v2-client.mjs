// Client wiring test: loads client.js in a tiny fake module loader and checks
// that it registers the Goal board tab, mounts the plangraph remote
// contribution (descriptors equal to the host manifest) and speaks the
// payload shape the host panel service expects.
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { PANEL_MANIFEST } from '../lib/panel.js'

let spec = null
globalThis.window = { __ModuleLoader__: { load(loaded) { spec = loaded } } }
await import(pathToFileURL(fileURLToPath(new URL('../client.js', import.meta.url))).href)

assert.ok(spec, 'client.js called __ModuleLoader__.load')
assert.equal(spec.id, '@osman3n/dsh-plan-graph')
assert.equal(typeof spec.factory, 'function')

const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  Fragment: 'fragment',
  useState: (value) => [value, () => {}],
  useEffect() {},
  useRef: (value) => ({ current: value }),
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
}
const sawRequires = []
const plugin = spec.factory((name) => {
  sawRequires.push(name)
  assert.equal(name, 'react', 'the client only requires react')
  return React
})
assert.deepEqual(plugin.inject, ['slots', 'remote'])

const mounted = []
const calls = []
const disposed = []
const slotsRegistered = []
const slotInjections = []
const remoteMethods = {}
for (const descriptor of PANEL_MANIFEST.invocations) {
  remoteMethods[descriptor.method] = async (payload) => {
    calls.push({ method: descriptor.method, payload })
    return { ok: true, value: { ok: true, message: 'fine', doc: { id: 'g1' }, board: { id: 'g1' } } }
  }
}
const slots = {
  inject(name, fn) { slotInjections.push(name); fn() },
  register(definition, component) { slotsRegistered.push({ definition, component }); return () => {} },
}
const remote = {
  $mount(contribution) { mounted.push(contribution); return () => disposed.push(true) },
  plangraph: remoteMethods,
}
const ctx = {
  get(name) {
    if (name === 'slots') return slots
    if (name === 'remote') return remote
    if (name === 'remote.plangraph') return remoteMethods
    return undefined
  },
  effect(fn) { this.cleanups.push(fn) },
  cleanups: [],
}
plugin.apply(ctx)

assert.deepEqual(slotInjections, ['conversation.view'])
assert.equal(slotsRegistered.length, 1)
assert.equal(slotsRegistered[0].definition.name, 'conversation.view')
assert.equal(slotsRegistered[0].definition.id, 'plan-graph')
assert.equal(slotsRegistered[0].definition.order, 35)
assert.equal(slotsRegistered[0].definition.label(), 'Goal board')

// Rendering the view returns the GoalBoard element with the api closure attached.
const element = slotsRegistered[0].component({ sessionId: 'sess-9', openView() {} })
const api = element.props.api
assert.equal(typeof api.list, 'function')
assert.equal(typeof api.confirm, 'function')

const listed = await api.list('sess-9')
assert.equal(listed.ok, true)
assert.equal(mounted.length, 1, 'remote.$mount is called once, lazily')
assert.deepEqual(
  mounted[0].descriptors.map((d) => `${d.service}.${d.method}`).sort(),
  PANEL_MANIFEST.invocations.map((d) => `${d.service}.${d.method}`).sort(),
  'client descriptors match the host manifest',
)
assert.equal(calls.at(-1).method, 'list')
assert.equal(calls.at(-1).payload.sessionId, 'sess-9')

await api.approve('sess-9', 'g1')
assert.deepEqual(calls.at(-1), { method: 'approve', payload: { graphId: 'g1', sessionId: 'sess-9' } })
await api.confirm('sess-9', { scope: 'accept', goalId: 'g', index: 0 })
assert.deepEqual(calls.at(-1).payload, { scope: 'accept', goalId: 'g', index: 0, sessionId: 'sess-9' })
await api.release('sess-9', { goalId: 'g', flowId: 'f', stepId: 's' })
assert.deepEqual(calls.at(-1).payload, { goalId: 'g', flowId: 'f', stepId: 's', sessionId: 'sess-9' })

// Host refusal inside the value becomes a rejected promise with the host message.
remoteMethods.load = async () => ({ ok: true, value: { ok: false, code: 'NOT_APPROVED', message: 'plan is not approved' } })
await assert.rejects(() => api.load('sess-9', 'g1'), /plan is not approved/)
// Transport-level failure envelope also rejects.
remoteMethods.state = async () => ({ ok: false, error: { code: 'E_GONE', message: 'no such service' } })
await assert.rejects(() => api.state('sess-9', 'g1'), /no such service/)

// Disposal: the ctx.effect cleanup runs the disposer returned by $mount.
for (const cleanup of ctx.cleanups) {
  const fn = cleanup()
  if (typeof fn === 'function') fn()
}
assert.equal(disposed.length, 1, 'the remote contribution is disposed through ctx.effect')

console.log('PASS client: loads, registers the Goal board tab, mounts matching descriptors and unwraps results')
