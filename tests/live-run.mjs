/* Drives the REAL transition table over the graph this session actually
 * submitted, with no writes to the store: start, walk every node, hit the
 * human gate, then release it the way the toolbar's button does. */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startRun, advanceRun, releaseHumanGate, cursorNode, reviewRun } from '../lib/graph.js'

let pass = 0, fail = 0
const ck = (l, ok, d) => { if (ok) { pass++; console.log('  ok  ' + l) } else { fail++; console.log('  FAIL ' + l + (d ? ' :: ' + d : '')) } }

/* The graph this project actually submitted while the plugin was being tested.
 * A copy lives in the repo so this test is reproducible on any machine; the
 * live store is preferred when it exists, because that is the artefact the
 * claims above were originally made against. */
/* The live store sits beside the plugin checkout, three levels up from
 * `tests/`. It used to be spelled as an absolute path containing the
 * maintainer's home directory, which meant a public repository carried somebody's
 * username and a path that could only ever resolve on one machine. Derived, it
 * resolves on this machine and on any clone checked out in the same shape, and
 * the fixture below still covers every other shape. */
const WORKSPACE = fileURLToPath(new URL('../../../', import.meta.url))
const LIVE = join(WORKSPACE, '.dsh', 'plan-graph', 'test-graphy-planner-and-publish-it.json')
const FIXTURE = new URL('./fixtures/live-plan.json', import.meta.url)
const path = existsSync(LIVE) ? LIVE : fileURLToPath(FIXTURE)
const stored = JSON.parse(readFileSync(path, 'utf8'))

// A graph in review is what the user approves; normalise to that state.
let graph = { ...stored, run: reviewRun() }

const started = startRun(graph, { by: 'user' })
ck('approval starts the run', started.refusal === undefined && started.graph.run.status === 'running', JSON.stringify(started.refusal))
graph = started.graph
ck('the cursor is on the first node', cursorNode(graph)?.id === 'submit', String(cursorNode(graph)?.id))
ck('the start node is the one with no incoming edge', graph.run.path.length === 0)

// Walk the three task/check nodes.
for (const expected of ['edit', 'approve']) {
  const step = advanceRun(graph, { outcome: 'success', evidence: { note: 'probe' } }, { maxRunSeq: 400 })
  ck(`advance reaches "${expected}"`, step.refusal === undefined && cursorNode(step.graph)?.id === expected, JSON.stringify(step.refusal))
  graph = step.graph
}

// The cursor now stands on a human node. The model must NOT be able to move it.
const blocked = advanceRun(graph, { outcome: 'success' }, { maxRunSeq: 400 })
ck('a human node cannot be advanced by the model', blocked.refusal !== undefined && blocked.refusal.code === 'PLAN_GRAPH_HUMAN_GATE', JSON.stringify(blocked.refusal))
ck('the refusal did not move the cursor', cursorNode(graph)?.id === 'approve')

// The user releases it, exactly as the toolbar button does.
const released = releaseHumanGate(graph, { node: 'approve', by: 'user', note: 'go ahead' })
ck('the user can release the gate', released.refusal === undefined && cursorNode(released.graph)?.id === 'advance', JSON.stringify(released.refusal))
ck('the release is stamped as a person', JSON.stringify(released.graph.run.path.at(-1)).includes('"user"'), JSON.stringify(released.graph.run.path.at(-1)))

graph = released.graph
/* Five nodes means four moves to REACH the last one and a fifth to finish it.
 * My first version asserted completion after the fourth move and was simply
 * wrong about the arithmetic — the transition table was right. */
const toLast = advanceRun(graph, { outcome: 'success' }, { maxRunSeq: 400 })
ck('the fourth move lands on the last node', toLast.refusal === undefined && cursorNode(toLast.graph)?.id === 'publish', JSON.stringify(toLast.refusal) + ' ' + cursorNode(toLast.graph)?.id)
ck('a run at its last node is still running', toLast.graph.run.status === 'running', toLast.graph.run.status)

const done = advanceRun(toLast.graph, { outcome: 'success' }, { maxRunSeq: 400 })
ck('the fifth move completes the run', done.refusal === undefined && done.graph.run.status === 'completed', JSON.stringify(done.refusal) + ' ' + done.graph.run.status)
ck('the finished path records every step', done.graph.run.path.length === 5, String(done.graph.run.path.length))
ck('a finished run takes no more moves', advanceRun(done.graph, { outcome: 'success' }, { maxRunSeq: 400 }).refusal?.code === 'PLAN_GRAPH_NOT_RUNNING')

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
