/* Layout regression for the Goal flow diagram.
 * The layout block is extracted from client.js and run with colour constants
 * stubbed out, so this stays a pure Node test with no browser dependency.
 * It guards the dependency-column layout:
 * - prerequisite goals sit in a column left of the goal they support;
 * - each goal's acceptance gate stays in the same column, directly before it;
 * - every dependency arrow leaves its prerequisite's right edge, bends into a
 *   vertical lane inside the parent's gate -> goal gutter, and enters the
 *   parent goal's left edge from the left.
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
const STAGE_COLORS = { active: '#6', verify: '#7', planned: '#8', achieved: '#9' }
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
const gateEdges = layout.edges.filter((e) => e.kind === 'gate')
const ranks = { 'child-b': 0, grandchild: 0, 'child-a': 1, outcome: 2 }

check(goals.length === 4, 'one goal card per goal')
check(gates.length === 4, 'one acceptance gate per goal')
check(Object.keys(ranks).every((id) => byGoal[id] && gateByGoal[id]), 'every goal and gate is present')

const goalXs = new Set(goals.map((g) => g.x))
check(goalXs.size === 3, 'dependency depth produces three distinct goal columns (not one shared column)')
for (const id of Object.keys(ranks)) {
  const g = byGoal[id]
  const gate = gateByGoal[id]
  const peers = goals.filter((x) => ranks[x.goal.id] === ranks[id])
  check(peers.every((x) => x.x === g.x), `${id} shares its goal column with peers at the same depth`)
  check(gate.x + gate.w + L.goalColumnGap === g.x, `${id} keeps its acceptance gate directly before its goal in the same column`)
  check(gate.cy === g.cy, `${id} acceptance gate stays vertically centered on its goal`)
}
const sortedByX = Array.from(goalXs).sort((a, b) => a - b)
const rankOrder = sortedByX.map((x) => goals.find((g) => g.x === x).goal.id)
check(rankOrder.join(',') === 'child-b,child-a,outcome', 'columns run left to right from leaf prerequisites to the root goal')
for (let i = 1; i < sortedByX.length; i++) {
  const prev = goals.find((g) => g.x === sortedByX[i - 1])
  const nextGateX = gates.filter((g) => g.x === sortedByX[i] - L.gateW - L.goalColumnGap).map((g) => g.x)[0]
  check(nextGateX >= prev.x + prev.w + L.goalColumnSpacing, `column ${i} leaves room after the previous goal column`)
}

check(deps.length === 3, 'one dependency arrow per child goal with a parent')
const expectedDep = (e) => {
  const [x1, y1] = e.from
  const [x2, y2] = e.to
  const r = e.corner || 8
  const laneX = e.laneX
  const corridorY = e.corridorY
  const horizontal = laneX - x1
  const c1x = x1 + Math.max(8, Math.min(horizontal - 2, horizontal * 0.55))
  const c2y = y1 + (corridorY - y1) * 0.55
  const approachY = y2 + (corridorY >= y2 ? 1 : -1) * r
  let d = `M ${x1} ${y1} C ${c1x} ${y1}, ${laneX} ${c2y}, ${laneX} ${corridorY}`
  if (Math.abs(approachY - corridorY) > 0.5) d += ` L ${laneX} ${approachY}`
  return d + ` Q ${laneX} ${y2}, ${laneX + r} ${y2} L ${x2} ${y2}`
}
for (const e of deps) {
  const child = byGoal[e.fromGoalId]
  const parent = byGoal[e.toGoalId]
  const parentGate = gateByGoal[e.toGoalId]
  check(!!child && !!parent && !!parentGate, `dep ${e.fromGoalId} -> ${e.toGoalId} has both goals`)
  check(child.x < parent.x, `dep ${e.fromGoalId} -> ${e.toGoalId} points from a left column to the right-hand parent`)
  check(e.from[0] === child.x + L.goalW, `dep ${e.fromGoalId} leaves the prerequisite goal from its right edge`)
  check(e.from[1] === child.y + L.goalH - L.depAnchorInset, `dep ${e.fromGoalId} leaves at the lower-right anchor`)
  check(e.to[0] === parent.x, `dep ${e.fromGoalId} -> ${e.toGoalId} ends at the parent goal's LEFT edge`)
  check(e.to[1] > parent.y + L.goalH / 2 && e.to[1] <= parent.y + L.goalH - L.depAnchorInset, `dep ${e.fromGoalId} enters the parent on the lower half of its left edge`)
  check(e.from[0] < e.laneX && e.laneX + e.corner <= parent.x, `dep ${e.fromGoalId} turns inside the gate-to-goal gutter`)
  check(e.laneX > parentGate.x + parentGate.w + 2, `dep ${e.fromGoalId} lane stays right of the parent's acceptance gate`)
  check(e.busX === undefined, `dep ${e.fromGoalId} has no shared bus or far-right rail`)
  check(e.corridorY > parentGate.y + parentGate.h || e.corridorY < parentGate.y, `dep ${e.fromGoalId} corridor clears the parent's gate vertically`)
  const d = edgePath(e)
  check(d === expectedDep(e), `dep ${e.fromGoalId} is a smooth cubic that turns and enters horizontally from the left`)
  check(d.endsWith(`L ${e.to[0]} ${e.to[1]}`), `dep ${e.fromGoalId} finishes with a left-to-right approach into the goal`)
  check(e.color === STAGE_COLORS.active, `dep ${e.fromGoalId} carries the prerequisite stage colour`)
}
const shared = deps.filter((e) => e.toGoalId === 'outcome')
check(shared.length === 2 && new Set(shared.map((e) => e.to[1])).size === 2, 'children of one parent get distinct entry anchors on its left edge')
check(shared.length === 2 && new Set(shared.map((e) => e.laneX)).size === 2, 'sibling dependency curves get distinct vertical lanes')
check(shared.every((e) => e.laneX === e.to[0] - L.depLaneInset - (shared.indexOf(e)) * Math.min(L.depLaneStep, (L.goalColumnGap - L.depLaneInset - L.depLaneClear) / 1)), 'sibling lanes fan out by the fixed inset spacing')
const nested = deps.find((e) => e.toGoalId === 'child-a')
check(!!nested && nested.laneX < byGoal['child-a'].x, 'a nested dependency also turns inside its own parent gutter')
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
for (const e of gateEdges) {
  const gate = gateByGoal[e.goalId]
  if (e.goalId === 'outcome') continue
  check(gate && e.to[1] === gate.cy && edgePath(e).includes(' L '), 'a single flow enters its gate straight across the centre')
  check(e.to[0] === gate.x, 'the gate connector ends on the acceptance gate left edge')
}
const furthestRight = goals.reduce((m, g) => Math.max(m, g.x + g.w), 0)
check(layout.width === furthestRight + L.padRight, 'canvas width ends just after the rightmost goal column')
const lowest = Math.max(...goals.map((g) => g.y + g.h), ...gates.map((g) => g.y + g.h), ...layout.boxes.map((b) => b.y + b.h))
check(layout.height === Math.max(lowest + L.padY, 160), 'canvas height ends just after the lowest node or loop box')

if (failures) {
  console.log(`\n${failures} layout check(s) failed`)
  process.exit(1)
}
console.log('\nlayout checks passed')
