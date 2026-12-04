// The switch has to do something. This probe answers the one question the green
// pill cannot answer by itself: when the mode is armed and NO graph exists yet,
// does the model actually get told to build one?
//
// It is deliberately run through the real plugin entry — real command handler,
// real projection fold, real prompt section — because the bug it guards against
// was a silent early return in `text(context)`, which every unit-level test of
// `renderPolicy` would have missed.

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const plugin = await import('../index.js')

const workspace = await mkdtemp(join(tmpdir(), 'plangraph-armed-'))

const registered = { tools: [], sections: [], provided: [], commands: [] }
const projectionState = new Map()
/* The real definition, kept so the probe can fold events the same way the host
 * does instead of setting a flag and then asserting the flag. */
let projectionDefinition = null

const ctx = {
  logger: { info() {}, warn() {} },
  tools: {
    register(d) { registered.tools.push(d); return () => {} },
    guard() { return () => {} },
  },
  systemPrompt: {
    getSectionOrder: () => 40,
    section(s) { registered.sections.push(s); return () => {} },
  },
  sessionProjections: {
    async register(definition) {
      projectionDefinition = definition
      return {
        stateOf(session) {
          let state = projectionState.get(session.id)
          if (state === undefined) {
            state = definition.init(session.header ?? {}, 0)
            projectionState.set(session.id, state)
          }
          return state
        },
        readerFor() { return () => ({}) },
        async dispose() {},
      }
    },
  },
  commands: {
    register(command) { registered.commands.push(command); return () => {} },
  },
  on() { return () => {} },
  effect(f) { const d = f(); return () => { if (typeof d === 'function') d() } },
  inject(_s, cb) { cb(ctx) },
  provide(n, s) { registered.provided.push({ n, s }) },
  get() { return undefined },
  root: {},
}

await plugin.apply(ctx, {})

const failures = []
const check = (name, ok, detail) => {
  if (ok) console.log('PASS', name)
  else { failures.push(name); console.log('FAIL', name, detail === undefined ? '' : detail) }
}

const section = registered.sections.find((s) => s.name === 'plangraph:policy')
const command = registered.commands.find((c) => c.name === 'graphy')

check('a prompt section is registered', section !== undefined)
check('the /graphy command is registered', command !== undefined)

const session = { id: 'sess-armed', header: { cwd: workspace } }
const agent = { id: session.id, session }

/*
 * Replaying the projection is how the switch state becomes real: the host folds
 * the same `command/run` event the button causes when it calls
 * `commands.execute(sessionId, '/graphy', [])`. Folding it here means the probe
 * exercises the fold rather than asserting a flag the test itself set.
 */
const fold = (event) => {
  const current = projectionState.get(session.id) ?? projectionDefinition.init({}, 0)
  projectionState.set(session.id, projectionDefinition.apply(current, event))
}

const renderOnce = () => {
  if (typeof section.text === 'function') return String(section.text({ agent }) ?? '')
  return String(section.render?.({ agent }) ?? '')
}
const ticks = () => new Promise((resolve) => setTimeout(resolve, 25))
const render = async () => {
  const first = renderOnce()
  if (first.length > 0) return first
  await ticks()
  const second = renderOnce()
  if (second.length > 0) return second
  await ticks()
  return renderOnce()
}

/* 1. Nothing armed, no graph: silence is correct — an off planner has no
 *    business writing into every prompt. */
const quiet = await render()
const armedState = projectionDefinition.init({}, 0)
projectionState.set(session.id, armedState)
check('an unarmed session is told nothing', quiet.length === 0, JSON.stringify(quiet.slice(0, 120)))

/* 2. The command handler runs for real, and the fold the client causes is
 *    applied exactly as the host applies it. */
const armed = await command.handler({ agent, rawInput: '' })
check('the bare command reports it is on', /Graphy Planner is on/.test(String(armed.text ?? '')), JSON.stringify(armed).slice(0, 200))
check('the bare command does not claim a graph is attached', !/Attached "/.test(String(armed.text ?? '')))

fold({ seq: 1, type: 'command/run', data: { name: 'graphy', args: '' } })
const state = projectionState.get(session.id)
check('folding the command turns the mode on', state.active === true, JSON.stringify(state))
check('folding the command attaches no graph', state.graphId === null, JSON.stringify(state))

/* 3. With the mode on and no graph, the model must be told to build one. */
const armedText = await render()

check(
  'an armed session with no graph is told the planner is on',
  /Graphy Planner is ON for this session/.test(armedText),
  JSON.stringify(armedText.slice(0, 200))
)
check(
  'it names the tool that proposes a plan',
  /plan_graph_submit/.test(armedText),
  JSON.stringify(armedText.slice(0, 400))
)
check(
  'it asks for one node per step, not per file',
  /One node per step/.test(armedText)
)
check(
  'it asks for the start and the expected result',
  /meta\.start/.test(armedText) && /meta\.expectedResult/.test(armedText)
)
check(
  'it teaches that a tools array is the guard',
  /tools` array/.test(armedText) && /unguarded/.test(armedText)
)
check(
  'it tells the model to omit position',
  /Leave `position` out/.test(armedText)
)
check(
  'it names the edge-id shape',
  /`e1`, `e2`/.test(armedText)
)
check(
  'it warns that nothing runs before approval',
  /Nothing runs until the user approves/.test(armedText)
)
check(
  'it does not pretend a graph is attached',
  !/Attached "/.test(armedText) && !/Current node/.test(armedText)
)

/* 4. Disarming returns the prompt to silence — the section must not keep talking
 *    after the user turned the planner off. Note the fold: the handler clears the
 *    attachment, but `active` is the projection's business, so the probe has to
 *    fold the event the same way the host does or it would be testing nothing. */
await command.handler({ agent, rawInput: 'off' })
fold({ seq: 2, type: 'command/run', data: { name: 'graphy', args: 'off' } })
const offState = projectionState.get(session.id)
check('folding off turns the mode off', offState.active === false, JSON.stringify(offState))
const offText = await render()
check('turning the planner off returns the prompt to silence', offText.length === 0, JSON.stringify(offText.slice(0, 160)))

await rm(workspace, { recursive: true, force: true })

if (failures.length === 0) console.log('\nALL CHECKS PASSED')
else { console.log('\nFAILED ' + failures.length); process.exitCode = 1 }
