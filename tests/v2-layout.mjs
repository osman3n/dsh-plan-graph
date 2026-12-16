/* Layout regression for the Goal flow diagram.
 * The layout block is extracted from client.js and run with colour constants
 * stubbed out, so this stays a pure Node test with no browser dependency.
 * It guards the two corrections that matter most to the diagram's legibility:
 * a shared right-hand outcome column, and short per-parent dependency buses.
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
    goal('outcome', null, [flow('main', 'active', [step('start'), loop, step('finish')])]),
    goal('child-a', 'outcome', [flow('fast', 'idle', [step('waiver')])]),
    goal('child-b', 'outcome', [flow('deep', 'active', [step('one'), step('two'), step('three')])]),
    goal('grandchild', 'child-a', [flow('write', 'draft', [step('draft')])]),
  ],
}
const layout = layoutFlow(doc)
const goals = layout.nodes.filter((n) => n.type === 'goal')
const gates = layout.nodes.filter((n) => n.type === 'gate')
const byGoal = Object.fromEntries(goals.map((g) => [g.goal.id, g]))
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
  check(e.to[1] === parent.y + L.goalH - L.goalArrowEntry, `dep ${e.fromGoalId} enters its parent at the lower-left anchor`)
  check(e.busX > gates[0].x + L.gateW && e.busX < goals[0].x, `dep ${e.fromGoalId} bus stays in the gate-to-goal gutter`)
  check(e.busX >= goals[0].x - L.depLead - 8 * L.depLaneGap, `dep ${e.fromGoalId} bus is on one of the short lanes beside the goal`)
  const d = edgePath(e)
  check(d === `M ${goals[0].x} ${e.from[1]} L ${e.busX} ${e.from[1]} L ${e.busX} ${e.to[1]} L ${goals[0].x} ${e.to[1]}`, `dep ${e.fromGoalId} has a short vertical-bus path`)
  check(!d.includes(String(gates[0].x + L.gateW)) && d.includes(`L ${e.busX} ${e.to[1]}`), `dep ${e.fromGoalId} avoids the old far-right rail`)
}
const shared = deps.filter((e) => e.toGoalId === 'outcome')
check(shared.length === 2 && new Set(shared.map((e) => e.busX)).size === 1, 'children of one parent share one trunk')
const nested = deps.find((e) => e.toGoalId === 'child-a')
check(nested && nested.busX !== shared[0].busX, 'overlapping parent links get separate parallel buses')
check(layout.width === goals[0].x + L.goalW + L.padRight, 'canvas width ends just after the goal column')
check(layout.height <= 900 && layout.width <= 1440, 'the sample flow fits the 1440x900 gallery frame')
check(new Set(layout.nodes.filter((n) => n.type === 'gate').map((n) => n.x + n.w)).size === 1, 'every gate-to-goal stage edge starts at the same gate column edge')

if (failures) {
  console.log(`\n${failures} layout check(s) failed`)
  process.exit(1)
}
console.log('\nlayout checks passed')
