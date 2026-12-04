import { validateGraph, applyOps, startRun, advanceRun, allowedToolsOf, findNode } from '../lib/graph.js'

let pass = 0, fail = 0
const ck = (l, ok, d) => { if (ok) { pass++; console.log('  ok  ' + l) } else { fail++; console.log('  FAIL ' + l + (d ? ' :: ' + d : '')) } }

function live() {
  const raw = {
    title: 'Guard', meta: { enforcement: 'enforce' },
    nodes: [
      { id: 'a', kind: 'task', title: 'A', instruction: 'read', tools: ['read_file', 'bash'] },
      { id: 'gate', kind: 'human', title: 'Sign off', instruction: 'a person decides' },
      { id: 'z', kind: 'task', title: 'Z', instruction: 'ship' },
    ],
    edges: [
      { id: 'e1', from: 'a', to: 'gate', kind: 'success' },
      { id: 'e2', from: 'gate', to: 'z', kind: 'success' },
    ],
  }
  const v = validateGraph(raw)
  if (v.graph === null) throw new Error(JSON.stringify(v.problems))
  const withRun = { ...v.graph, run: { status: 'review', cursor: null, seq: 0, reviewRounds: 1, startedAt: null, finishedAt: null, editedAt: null, editCount: 0, path: [] } }
  const started = startRun(withRun, {}, {})
  if (started.refusal !== undefined) throw new Error(JSON.stringify(started.refusal))
  return started.graph
}

const g = live()
ck('the run starts on the task node', g.run.cursor === 'a', g.run.cursor)
ck('the task node is guarded', Array.isArray(allowedToolsOf(findNode(g, 'a'))), JSON.stringify(allowedToolsOf(findNode(g, 'a'))))

// 1. widening the cursor's own allowlist is refused
const widen = applyOps(g, [{ op: 'update_node', id: 'a', patch: { tools: ['bash', 'write_file', 'delete_file'] } }])
ck('widening the cursor allowlist is refused', widen.refusal !== undefined && widen.refusal.code === 'PLAN_GRAPH_LOCKED', JSON.stringify(widen.refusal?.details ?? widen.graph?.nodes?.[0]?.tools))
ck('the refusal explains which key', /tools/.test(JSON.stringify(widen.refusal ?? {})))

// 2. dropping the allowlist is refused
const drop = applyOps(g, [{ op: 'update_node', id: 'a', patch: { tools: null } }])
ck('dropping the cursor allowlist is refused', drop.refusal !== undefined, JSON.stringify(drop.graph?.nodes?.[0]?.tools))

// 3. the cursor cannot dissolve a gate it is standing on
const gateRun = advanceRun(g, { outcome: 'success' }, {})
ck('advancing to the gate worked', gateRun.refusal === undefined && gateRun.graph.run.cursor === 'gate', JSON.stringify(gateRun.refusal?.details ?? gateRun.graph?.run?.cursor))
const dissolve = applyOps(gateRun.graph, [{ op: 'update_node', id: 'gate', patch: { kind: 'task' } }])
ck('converting the cursor human node to a task is refused', dissolve.refusal !== undefined && dissolve.refusal.code === 'PLAN_GRAPH_LOCKED')
ck('the gate still cannot be advanced through', advanceRun(gateRun.graph, { outcome: 'success' }, {}).refusal?.code === 'PLAN_GRAPH_HUMAN_GATE')

// 4. ordinary edits on the cursor are still allowed — the lock must not overreach
const retitle = applyOps(g, [{ op: 'update_node', id: 'a', patch: { title: 'A renamed', instruction: 'read the log' } }])
ck('a cursor node can still be retitled', retitle.refusal === undefined && retitle.graph.nodes[0].title === 'A renamed')
const move = applyOps(g, [{ op: 'update_node', id: 'a', patch: { position: { x: 300, y: 300 } } }])
ck('a cursor node can still be moved', move.refusal === undefined)

// 5. a NON-cursor node keeps its freedom
const other = applyOps(g, [{ op: 'update_node', id: 'z', patch: { tools: ['bash'] } }])
ck('a non-cursor node can still change its tools', other.refusal === undefined, JSON.stringify(other.refusal?.details))

// 6. before a run, everything is editable
const pre = { ...g, run: { ...g.run, status: 'review', cursor: null } }
const preEdit = applyOps(pre, [{ op: 'update_node', id: 'a', patch: { tools: [] } }])
ck('in review a node can still change its tools', preEdit.refusal === undefined)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
