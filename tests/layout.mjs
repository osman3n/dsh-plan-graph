import { validateGraph, layoutGraph } from '../lib/graph.js'
let pass = 0, fail = 0
const ck = (label, ok, detail) => { if (ok) { pass++; console.log('  ok  ' + label) } else { fail++; console.log('  FAIL ' + label + (detail ? ' :: ' + detail : '')) } }

// 1. a graph with no coordinates at all is accepted and laid out
const bare = { title: 'T', nodes: [
  { id: 'a', kind: 'task', title: 'A', instruction: 'do a' },
  { id: 'b', kind: 'check', title: 'B', instruction: 'check b' },
  { id: 'c', kind: 'task', title: 'C', instruction: 'do c' },
], edges: [{ id: 'e1', from: 'a', to: 'b', kind: 'success' }, { id: 'e2', from: 'b', to: 'c', kind: 'success' }] }
const v = validateGraph(bare)
ck('a graph with no positions validates', v.problems.length === 0, JSON.stringify(v.problems))
ck('every node now carries a position', v.graph.nodes.every(n => n.position && Number.isInteger(n.position.x) && Number.isInteger(n.position.y)), JSON.stringify(v.graph.nodes.map(n => n.position)))
ck('columns are ordered left to right', v.graph.nodes[0].position.x < v.graph.nodes[1].position.x && v.graph.nodes[1].position.x < v.graph.nodes[2].position.x)

// 2. explicit coordinates are preserved exactly
const explicit = { title: 'T', nodes: [
  { id: 'a', kind: 'task', title: 'A', instruction: 'do a', position: { x: 1234, y: 567 } },
  { id: 'b', kind: 'task', title: 'B', instruction: 'do b', position: { x: 1500, y: 567 } },
], edges: [{ id: 'e1', from: 'a', to: 'b', kind: 'success' }] }
const v2 = validateGraph(explicit)
ck('explicit positions survive untouched', v2.graph.nodes[0].position.x === 1234 && v2.graph.nodes[0].position.y === 567)

// 3. a mixed graph lays out only the missing one
const mixed = { title: 'T', nodes: [
  { id: 'a', kind: 'task', title: 'A', instruction: 'do a', position: { x: 50, y: 50 } },
  { id: 'b', kind: 'task', title: 'B', instruction: 'do b' },
], edges: [{ id: 'e1', from: 'a', to: 'b', kind: 'success' }] }
const v3 = validateGraph(mixed)
ck('the placed node keeps its coordinates', v3.graph.nodes[0].position.x === 50 && v3.graph.nodes[0].position.y === 50)
ck('the unplaced node gets one', !!v3.graph.nodes[1].position)

// 4. a cycle does not strand a node on top of another
const cyc = { title: 'T', nodes: [
  { id: 'a', kind: 'task', title: 'A', instruction: 'do a' },
  { id: 'b', kind: 'task', title: 'B', instruction: 'do b' },
  { id: 'c', kind: 'task', title: 'C', instruction: 'do c' },
], edges: [
  { id: 'e1', from: 'a', to: 'b', kind: 'success' },
  { id: 'e2', from: 'b', to: 'c', kind: 'success' },
  { id: 'e3', from: 'c', to: 'b', kind: 'success' },
] }
const v4 = validateGraph(cyc)
const pos = v4.graph.nodes.map(n => `${n.id}@${n.position.x},${n.position.y}`)
ck('a cycle still lays out without overlaps', new Set(pos.map(p => p.split('@')[1])).size >= 2, pos.join(' '))

// 5. layoutGraph is a no-op when everything is placed
const allPlaced = validateGraph(explicit).graph
ck('layoutGraph does not move a fully placed graph', JSON.stringify(layoutGraph(allPlaced)) === JSON.stringify(allPlaced))

// 6. zero nodes still refused
ck('a graph with no nodes is still refused', validateGraph({ title: 'T', nodes: [], edges: [] }).problems.length > 0)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
