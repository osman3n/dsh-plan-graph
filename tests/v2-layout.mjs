/* Layout regression for the Goal flow diagram.
 * The layout block is extracted from client.js and run with colour constants
 * stubbed out, so this stays a pure Node test with no browser dependency.
 * It guards the corrections that matter most to the diagram's legibility:
 * a shared right-hand outcome column, and smooth connectors that enter each
 * goal or acceptance gate from its left edge without crossing other nodes.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, '..', 'client.js'), 'utf8')
const start = source.indexOf('    // ------------------------------------------------------------- flow layout')
const end = source.indexOf('    // ------------------------------------------------------------ flow render')
if (start === -1 || end === -1 || end <= start) {
  console.log('FAIL could not find the flow layout block in client.js')
  process.exit(1)
}
const layoutSource = source.slice(start, end)
const V = { purple: '#8b5cf6', muted: '#999999', border: '#cccccc', accent: '#0066cc' }
const FLOW_EDGE = { active: '#1', draft: '#2', failed: '#3', idle: '#4', succeeded: '#5' }
const STAGE_COLORS = { active: '#6' }
let code
try {
  code = new Function('V', 'FLOW_EDGE', 'STAGE_COLORS', layoutSource + '\nreturn { L, layoutFlow, edgePath, gateHeight }\n')
} catch (err) {
  console.log('FAIL layout block does not compile:', err.message)
  process.exit(1)
}
const { L, layoutFlow, edgePath } = code(V, FLOW_EDGE, STAGE_COLORS)

let failures = 0
const check = (ok, message) => {
  if (ok) console.log('ok  ', message)
  else { console.log('FAIL', message); failures++ }
}
const step = (id, title) => ({ type: 'step', id, kind: 'task', title: title || id })
const flow = (id, status, items) => ({ id, title: id, status, items, until: [], iterations: {} })
const goal = (id, parent, flows) => ({
  id, title: id, parent: parent || null, stage: 'active',
  accept: [{ kind: 'check', text: 'accepted', ref: id + '-accept' }],
  flows: flows || [flow('main', 'active', [step(id + '-a')])],
})
const loop = { type: 'loop', id: 'fix', title: 'Fix loop', maxIterations: 3, items: [step('inside-1'), step('inside-2')], until: [{ kind: 'check', text: 'passes', ref: 'inside-2' }] }

const doc = {
  goals: [
    goal('outcome', null, [flow('main', 'active', [step('start'), loop, step('finish')]), flow('fast', 'idle', [step('waiver')])]),
    goal('child-a', 'outcome', [flow('fast', 'idle', [step('waiver')])]),
    goal('child-b', 'outcome', [flow('deep', 'active', [step('one'), step('two'), step('three')])]),
    goal('grandchild', 'child-a', [flow('write', 'draft', [step('draft')])]),
  ],
}
const layout = layoutFlow(doc)
const goals = layout.nodes.filter((n) => n.type === 'goal')
const gates = layout.nodes.filter((n) => n.type === 'gate')
const byGoal = Object.fromEntries(goals.map((g) => [g.goal.id, g]))
const gateByGoal = Object.fromEntries(gates.map((g) => [g.goal.id, g]))
const deps = layout.edges.filter((e) => e.kind === 'dep')

check(goals.length === 4, 'one goal card per goal')
check(new Set(goals.map((g) => g.x)).size === 1, 'all goal cards share one right-hand outcome column')
check(new Set(gates.map((g) => g.x)).size === 1, 'all acceptance gates share one column')
check(new Set(gates.map((g) => g.x + g.w)).size === 1, 'gate column has a single right edge')
check(deps.length === 3, 'one parent link per child goal with a parent')
for (const e of deps) {
  const child = byGoal[e.fromGoalId]
  const parent = byGoal[e.toGoalId]
  check(!!child && !!parent, `dep ${e.fromGoalId} -> ${e.toGoalId} has both goals`)
  check(e.from[0] === goals[0].x && e.to[0] === goals[0].x, `dep ${e.fromGoalId} enters and leaves the goal card left edge`)
  check(e.from[1] === child.y + L.goalH - L.goalArrowEntry, `dep ${e.fromGoalId} leaves its child at the lower-left anchor`)
  check(e.to[1] > parent.y + L.goalH / 2 && e.to[1] <= parent.y + L.goalH - L.goalArrowEntry, `dep ${e.fromGoalId} enters its parent on the lower half of the left edge`)
  const d = edgePath(e)
  check(d === `M ${e.from[0]} ${e.from[1]} C ${e.from[0] - e.bow} ${e.from[1]}, ${e.to[0] - e.bow} ${e.to[1]}, ${e.to[0]} ${e.to[1]}`, `dep ${e.fromGoalId} is one smooth cubic curve`)
  const deepest = goals[0].x - 0.75 * e.bow
  check(deepest > gates[0].x + L.gateW + 2 && deepest < goals[0].x, `dep ${e.fromGoalId} bows only within the gate-to-goal gutter`)
  check(e.busX === undefined && !d.includes(' L '), `dep ${e.fromGoalId} has no shared bus or far-right rail`)
}
const shared = deps.filter((e) => e.toGoalId === 'outcome')
check(shared.length === 2 && new Set(shared.map((e) => e.to[1])).size === 2, 'children of one parent get distinct entry anchors')
check(shared.length === 2 && new Set(shared.map((e) => e.bow)).size === 2, 'sibling dependency curves have distinct bows')
const nested = deps.find((e) => e.toGoalId === 'child-a')
check(nested && nested.bow > 0, 'a nested parent link also gets its own bow')
const gateEdges = layout.edges.filter((e) => e.kind === 'gate')
check(gateEdges.length === 5, 'each flow reaches its acceptance gate')
const multiGate = gateByGoal.outcome
const multi = gateEdges.filter((e) => e.goalId === 'outcome')
check(multi.length === 2 && new Set(multi.map((e) => e.to[1])).size === 2, 'flows of one goal enter its gate at separate heights')
check(multi.every((e) => e.to[1] >= multiGate.y + 12 && e.to[1] <= multiGate.y + multiGate.h - 12), 'gate inlets sit inside the rounded gate corners')
check(multi.every((e) => {
  const dx = Math.abs(e.to[0] - e.from[0])
  const d = edgePath(e)
  if (Math.abs(e.to[1] - e.from[1]) < 0.5) return d === `M ${e.from[0]} ${e.from[1]} L ${e.to[0]} ${e.to[1]}`
  const bend = Math.max(8, Math.min(72, dx * 0.45))
  return d === `M ${e.from[0]} ${e.from[1]} C ${e.from[0] + bend} ${e.from[1]}, ${e.to[0] - bend} ${e.to[1]}, ${e.to[0]} ${e.to[1]}`
}), 'gate connectors are smooth cubic curves')
check(multi.every((e) => {
  const dx = Math.abs(e.to[0] - e.from[0])
  const bend = Math.max(8, Math.min(72, dx * 0.45))
  return e.from[0] + bend <= e.to[0] - bend + 0.01
}), 'gate connector control points never cross backwards')
for (const e of gateEdges) {
  const gate = gateByGoal[e.goalId]
  if (e.goalId === 'outcome') continue
  check(gate && e.to[1] === gate.cy && edgePath(e).includes(' L '), 'a single flow enters its gate straight across the centre')
}
check(layout.width === goals[0].x + L.goalW + L.padRight, 'canvas width ends just after the goal column')
check(layout.height <= 900 && layout.width <= 1440, 'the sample flow fits the 1440x900 gallery frame')
check(new Set(layout.nodes.filter((n) => n.type === 'gate').map((n) => n.x + n.w)).size === 1, 'every gate-to-goal stage edge starts at the same gate column edge')

if (failures) {
  console.log(`\n${failures} layout check(s) failed`)
  process.exit(1)
}
console.log('\nlayout checks passed')
