/*
 * The turn card had no feeder.
 *
 * `PlanGraphTurnCard` reads a record through `surface.lookupTurn`, which reads
 * a store only `noteTurn` wrote — and nothing in the product ever called
 * `noteTurn`. The card returned null for every turn of every real session, so
 * the one surface that lives in the conversation could not appear, while the
 * README promised it would.
 *
 * It is fed now the way the shipped schedule plugin is fed: the tool persists a
 * small record on `tool/result.meta` through `presentationMeta`, and a
 * ConversationNodeDefinition folds that back into `turn.data`, which the card
 * reads first. This test proves both halves and the seam between them.
 *
 * Node only, no dependencies. Run: node tests/turn-card.mjs
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import vm from 'node:vm'

const plugin = await import('../index.js')

let pass = 0
let fail = 0
const check = (label, ok, detail) => {
  if (ok) pass += 1
  else fail += 1
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${ok || detail === undefined ? '' : `  — ${detail}`}`)
}

/* --------------------------------------------------------------- host half */

const registered = { tools: [], provided: [] }
const agent = { id: 'sess-t', session: { id: 'sess-t', header: { cwd: '' } }, inject() {} }
const ctx = {
  logger: { info: () => {} },
  tools: { register: (d) => (registered.tools.push(d), () => {}), guard: () => () => {} },
  sessionProjections: {
    async register() {
      return { stateOf: () => ({ active: false }), readerFor: () => () => undefined, async dispose() {} }
    },
  },
  systemPrompt: { section: () => () => {} },
  provide: (key, value) => registered.provided.push([key, value]),
  inject: (names, cb) => cb({ typert: { register: () => {}, getPackage: () => undefined } }),
  on: () => () => {},
  effect: () => {},
  commands: { register: () => () => {} },
  sessions: { get: () => undefined },
}
const workspace = await mkdtemp(join(tmpdir(), 'pg-turn-'))
agent.session.header.cwd = workspace
await plugin.apply(ctx, {})

const tools = Object.fromEntries(registered.tools.map((tool) => [tool.name, tool]))
const panel = registered.provided.find(([key]) => key === 'plangraph')[1]
const exec = (name, args) => tools[name].execute(args, { agent, callId: 'c', name, arguments: args })

/* what the core does with `presentationMeta` — the same call, in the same order */
const project = (name, args, value) => tools[name].output.presentationMeta(args, value)

const graph = {
  title: 'Turn Card Check',
  nodes: [
    { id: 'a', kind: 'task', title: 'Write the plan', instruction: 'Write it.' },
    { id: 'b', kind: 'task', title: 'Read it back', instruction: 'Read it.' },
    { id: 'gate', kind: 'human', title: 'Approve the plan', instruction: 'Approve.', acceptance: 'It is approved.' },
  ],
  edges: [
    { from: 'a', to: 'b', kind: 'success' },
    { from: 'b', to: 'gate', kind: 'success' },
  ],
}

const submitted = await exec('plan_graph_submit', { graph })
check('the submit worked', submitted.ok === true, JSON.stringify(submitted).slice(0, 200))
const submittedMeta = project('plan_graph_submit', { graph }, submitted)
check('submit publishes a record', !!submittedMeta && !!submittedMeta.planGraph, JSON.stringify(submittedMeta))
check('the record names the new graph', submittedMeta.planGraph.graphId === submitted.graphId, JSON.stringify(submittedMeta.planGraph))
check('the record is a submit', submittedMeta.planGraph.kind === 'submitted', submittedMeta.planGraph.kind)
check('the record names the start node', submittedMeta.planGraph.node === 'Write the plan', submittedMeta.planGraph.node)
check('the record counts the nodes', submittedMeta.planGraph.total === 3, String(submittedMeta.planGraph.total))
check('a submit has not moved the run, so it claims no steps', submittedMeta.planGraph.done === -1, String(submittedMeta.planGraph.done))

const read = await exec('plan_graph_read', {})
check('read does not publish a record — it changes nothing', tools.plan_graph_read.output.presentationMeta === undefined)

const edited = await exec('plan_graph_edit', {
  graphId: submitted.graphId,
  baseRevision: submitted.revision,
  ops: [{ op: 'update_node', id: 'b', patch: { note: 'read aloud' } }],
})
const editedMeta = project('plan_graph_edit', {}, edited)
check('edit publishes a record', !!editedMeta && !!editedMeta.planGraph, JSON.stringify(editedMeta))
check('the record says edited', editedMeta.planGraph.kind === 'edited', editedMeta.planGraph.kind)
check('an edit names no node, because it moved nothing', editedMeta.planGraph.node === '', JSON.stringify(editedMeta.planGraph.node))

await panel.approve({ graphId: submitted.graphId, baseRevision: edited.revision })
const advanced = await exec('plan_graph_advance', { outcome: 'success' })
const advancedMeta = project('plan_graph_advance', {}, advanced)
check('advance publishes a record', !!advancedMeta && !!advancedMeta.planGraph, JSON.stringify(advancedMeta))
check('the record says advanced', advancedMeta.planGraph.kind === 'advanced', advancedMeta.planGraph.kind)
check('the record names the node the cursor reached', advancedMeta.planGraph.node === 'Read it back', advancedMeta.planGraph.node)
check('the record counts the steps taken', advancedMeta.planGraph.done === 1, String(advancedMeta.planGraph.done))
/* §10's result names no graph, so an advance that never said which one must not
 * claim a name it cannot know — and must still publish, because the card has
 * other ways to find the graph. */
check('an unnamed advance publishes no guessed graph id', advancedMeta.planGraph.graphId === '', JSON.stringify(advancedMeta.planGraph.graphId))
const namedAdvance = project('plan_graph_advance', { graphId: submitted.graphId }, advanced)
check('an advance that named its graph carries it through', namedAdvance.planGraph.graphId === submitted.graphId, JSON.stringify(namedAdvance.planGraph.graphId))

const gatedEnvelope = await exec('plan_graph_advance', { outcome: 'success' })
const gatedMeta = project('plan_graph_advance', {}, gatedEnvelope)
check('a human cursor publishes a gated record', gatedMeta.planGraph.kind === 'gated', gatedMeta.planGraph.kind)
check('the gated record names the gate', gatedMeta.planGraph.node === 'Approve the plan', gatedMeta.planGraph.node)

/* A refusal is a successful call, so the projector runs for it too. It must
 * stay quiet: a card that describes work the tool refused is worse than none. */
const refused = await exec('plan_graph_advance', { outcome: 'success' })
check('the refused advance really was refused', refused.ok === false, JSON.stringify(refused).slice(0, 160))
check('a refusal publishes nothing', project('plan_graph_advance', {}, refused) === null)

/* The core snapshots the value as lossless JSON; `undefined` would fail the
 * whole tool call, so every branch has to return null or plain data. */
const lossless = (value) => {
  try {
    JSON.stringify(value)
    return true
  } catch (error) {
    return false
  }
}
for (const [label, meta] of [
  ['submit', submittedMeta],
  ['edit', editedMeta],
  ['advance', advancedMeta],
  ['gated', gatedMeta],
]) {
  check(`the ${label} record is plain, lossless JSON`, lossless(meta) && meta.planGraph.done !== undefined, JSON.stringify(meta))
}

/* -------------------------------------------------------------- client half */

const container = { get: () => undefined }
const loaded = []
const registeredSlots = []
const definitions = []

const makeStubReact = () => ({
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  useRef: (value) => ({ current: value }),
  useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
})

const source = readFileSync(new URL('../client.surfaces.js', import.meta.url), 'utf8')
const sandbox = {
  console,
  window: {
    __ModuleLoader__: {
      load(registration) {
        loaded.push(registration)
        container.__exports = registration.factory(() => makeStubReact())
      },
    },
  },
}
vm.createContext(sandbox)
vm.runInContext(source, sandbox, { filename: 'client.surfaces.js' })

const surfaces = container.__exports
const slots = {
  inject(slot, factory) {
    const handle = factory()
    registeredSlots.push({ slot, options: handle.options, Component: handle.component })
    return () => {}
  },
  register: (options, Component) => ({ options, component: Component }),
}
const conversation = {
  events: {
    register(definition) {
      definitions.push(definition)
      return () => {}
    },
  },
}
const host = (key) => (key === 'uiConversation' ? conversation : key === 'slots' ? slots : undefined)

/* One surface, registered once. The panel's cheap read is stubbed here because
 * the card schedules one, and the identity assertions below depend on what it
 * answers. */
const surface = surfaces.registerSurfaces({ get: host, locale: undefined }, {
  open() {},
  close() {},
  state: () => ({
    ok: true,
    attached: true,
    graphId: 'from-projection',
    title: 'Named by the projection',
    status: 'running',
    nodeCount: 3,
  }),
  load: () => ({ ok: true, graph: { revision: 1, nodes: [] } }),
  subscribe: () => () => {},
})

check('the surface registered its turn card', registeredSlots.length >= 1, String(registeredSlots.length))
check('exactly one Definition was registered', definitions.length === 1, String(definitions.length))
check('the surface exposes a refresh', typeof surface.refresh === 'function', typeof surface)
check('the surface registers through ctx, never a hard import', !/from\s+['"]@deepseek-ai\//.test(source))
check('the definition is registered from install', source.indexOf('registerDefinition()') >= 0)
check(
  'a missing uiConversation is warned about, not thrown',
  source.indexOf("warn('uiConversation unavailable; the turn card has no feeder')") >= 0,
)

const definition = definitions[0]
check('the Definition declares a kind', typeof definition.kind === 'string' && definition.kind.length > 0, String(definition.kind))
check('the Definition owns no view of its own', definition.target === undefined && definition.buildViewNode === undefined)

/* match: only a turn boundary and a settled result belong to it */
const match = (event) => definition.match(event)
const turnStart = { type: 'turn/start', data: { turn: 4 } }
const toolResult = {
  type: 'tool/result',
  data: { turn: 4, step: 1, message: { source: { callId: 'c1' } }, meta: { planGraph: { kind: 'advanced', graphId: 'g1', node: 'b', done: 1, total: 3 } } },
}
const bareResult = { type: 'tool/result', data: { turn: 4, step: 1, message: { source: { callId: 'c2' } } } }
const otherEvent = { type: 'assistant/message', data: { turn: 4 } }

check('a turn start opens a context', match(turnStart) && match(turnStart).role === 'start', JSON.stringify(match(turnStart)))
check('a turn start is keyed by the turn', match(turnStart) && match(turnStart).id === '4', match(turnStart) && match(turnStart).id)
check('a result with a plan graph record updates it', match(toolResult) && match(toolResult).role === 'update', JSON.stringify(match(toolResult)))
check('a result from some other tool is ignored', match(bareResult) === null)
check('an unrelated event is ignored', match(otherEvent) === null)
check('a context without a turn number is ignored', match({ type: 'turn/start', data: {} }) === null)

/* start / update / buildLocationData */
const context = { key: 'k', kind: definition.kind, id: '4', matches: [], start: { event: turnStart, role: 'start' }, state: undefined, current: new Map() }
const started = definition.start(context, { event: turnStart, role: 'start', location: { kind: 'turn' } })
check('a fresh turn starts with no record', started && started.record === null, JSON.stringify(started))

const withState = { ...context, state: started }
const updated = definition.update(withState, { event: toolResult, role: 'update', location: { kind: 'turn' } })
check('the settled result lands in the state', updated.record && updated.record.graphId === 'g1', JSON.stringify(updated.record))
check('the record keeps its kind', updated.record && updated.record.kind === 'advanced', updated.record && updated.record.kind)
check('the record keeps its node', updated.record && updated.record.node === 'b', updated.record && updated.record.node)

const untouched = definition.update(withState, { event: bareResult, role: 'update', location: { kind: 'turn' } })
check('an unrelated result leaves the state identical', untouched === started)

const published = definition.buildLocationData({ ...context, state: updated }, 'turn', null)
check('the record is published for the turn', published && published.kind === 'turn' && published.turn === 4, JSON.stringify(published))
check('it is published under its own kind', published && published.key === definition.kind, published && published.key)
check('it carries the record', published && published.value === updated.record)
check('republishing unchanged data reuses the previous location', definition.buildLocationData({ ...context, state: updated }, 'turn', published) === published)
check('a step scope publishes nothing', definition.buildLocationData({ ...context, state: updated }, 'step', published) === null)
check('a turn with no record publishes nothing', definition.buildLocationData({ ...context, state: started }, 'turn', null) === null)

/* the card reads it before the old store */
const card = registeredSlots.find((entry) => entry.slot === 'conversation.chat.turnTail')
check('the card is still registered into the turn tail', !!card)

const textOf = (node) => {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (typeof node === 'object') {
    if (node.type === 'style') return ''
    return textOf(node.children)
  }
  return ''
}
const flat = (value) => textOf(value).replace(/\s+/g, ' ').trim()

const turnLocation = (record) => ({
  turn: 4,
  status: 'closed',
  steps: [],
  data: { get: (key) => (key === definition.kind ? record : undefined) },
})

const painted = card.Component({ turn: turnLocation(published.value), seq: 3, sessionId: 's1', openFile() {} })
check('the card paints from the turn it was given', !!painted, flat(painted).slice(0, 160))
check('it says the run advanced', /advanced/i.test(flat(painted)), flat(painted).slice(0, 160))
check('it names the node the run reached', /Moved to b/.test(flat(painted)), flat(painted).slice(0, 160))
check('it shows the progress that came with the record', /1 \/ 3/.test(flat(painted)), flat(painted).slice(0, 160))

/* One step is "1 step". The card's whole-step count is the first thing a
 * submitted plan says about its size, and it read "1 steps". */
const oneStepPaint = card.Component({
  turn: turnLocation({ kind: 'submitted', graphId: 'g1', node: '', done: -1, total: 1 }),
  seq: 3,
  sessionId: 's1',
  openFile() {},
})
check('a plan of one step says one step, not "1 steps"',
  /\b1 step\b/.test(flat(oneStepPaint)) && !/1 steps/.test(flat(oneStepPaint)), flat(oneStepPaint).slice(0, 160))

const gatedPaint = card.Component({
  turn: turnLocation({ kind: 'gated', graphId: 'g1', node: 'Approve the plan', done: 2, total: 3 }),
  seq: 3,
  sessionId: 's1',
  openFile() {},
})
check('a gated record says it paused', /paused/i.test(flat(gatedPaint)), flat(gatedPaint).slice(0, 160))
check('a gated record names the gate', /human gate: Approve the plan/.test(flat(gatedPaint)), flat(gatedPaint).slice(0, 160))

const blockedPaint = card.Component({
  turn: turnLocation({ kind: 'blocked', graphId: 'g1', node: 'Write the plan', done: 1, total: 3 }),
  seq: 3,
  sessionId: 's1',
  openFile() {},
})
check('a blocked record says it stopped', /stopped/i.test(flat(blockedPaint)), flat(blockedPaint).slice(0, 160))
check('a blocked record says where it stopped', /Blocked at Write the plan/.test(flat(blockedPaint)), flat(blockedPaint).slice(0, 160))
check('a blocked record does not claim it advanced', !/advanced/i.test(flat(blockedPaint)), flat(blockedPaint).slice(0, 160))

check('a turn with no record paints nothing', card.Component({ turn: { turn: 9, data: { get: () => undefined } }, seq: 1, openFile() {} }) === null)
check('a turn with a half-written record paints nothing', card.Component({ turn: turnLocation({ kind: 'advanced' }), seq: 1, openFile() {} }) === null)
check('an unknown kind paints nothing', card.Component({ turn: turnLocation({ kind: 'teleported', graphId: 'g1' }), seq: 1, openFile() {} }) === null)

/* the old channel still works: a harness may hand a record in */
surfaces.noteTurn(11, { kind: 'submitted', graphId: 'g9', title: 'Pushed by hand', done: 0, total: 2 })
const byHand = card.Component({ turn: 11, seq: 2, sessionId: 's1', openFile() {} })
check('a record handed in by the store still paints', !!byHand && /submitted/i.test(flat(byHand)), flat(byHand).slice(0, 120))

/* and the definition wins when both exist, because it is the one the log rebuilt */
const both = card.Component({
  turn: Object.assign(turnLocation({ kind: 'edited', graphId: 'g-from-log', title: 'From the log', done: -1, total: 4 }), { turn: 11 }),
  seq: 2,
  sessionId: 's1',
  openFile() {},
})
check('the turn data wins over the store', /From the log/.test(flat(both)), flat(both).slice(0, 160))

/* ---------------------------------------------- identity from the projection */

/* §10's advance result carries no graph id, so an advance record can arrive
 * without one. The card finishes the sentence from the session projection,
 * which is the same source the strip reads. Without that fallback the Open
 * button reached for an empty id and opened nothing, which is worse than no
 * card at all — and a card whose record and session both name nothing has no
 * subject, so it stays away rather than painting a headline about nothing. */
const subjectless = card.Component({
  turn: turnLocation({ kind: 'advanced', graphId: '', node: 'Read it back', done: 1, total: 3 }),
  seq: 3,
  sessionId: 's1',
  openFile() {},
})
check('a record with no subject anywhere paints nothing', subjectless === null, flat(subjectless).slice(0, 120))

/* The stub React does not run effects, so the refresh the card schedules in
 * `useRefresh` is made here — the same call, in the same order. */
await surface.refresh({}, false, 's1')

const filled = card.Component({
  turn: turnLocation({ kind: 'advanced', graphId: '', node: 'Read it back', done: 1, total: 3 }),
  seq: 3,
  sessionId: 's1',
  openFile() {},
})
check('a record with no graph id still paints once the projection answers', !!filled, flat(filled).slice(0, 140))
check('the card takes its subject from the projection', /Named by the projection/.test(flat(filled)), flat(filled).slice(0, 140))

const findButton = (node) => {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findButton(child)
      if (hit) return hit
    }
    return null
  }
  if (node.props && node.props['data-pg'] === 'card-open') return node
  return findButton(node.children)
}
const openButton = findButton(filled)
check('the card still offers Open', !!openButton, JSON.stringify(openButton && openButton.props))

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
