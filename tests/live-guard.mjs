/* Reads the REAL graph this session just submitted and puts the REAL applyOps
 * against it while pretending a run stands on a node. Nothing is written. */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyOps, allowedToolsOf } from '../lib/graph.js'

let pass = 0, fail = 0
const ck = (l, ok, d) => { if (ok) { pass++; console.log('  ok  ' + l) } else { fail++; console.log('  FAIL ' + l + (d ? ' :: ' + d : '')) } }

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

// Pretend the run is standing on "edit", which carries an allowlist.
const running = { ...stored, run: { ...stored.run, status: 'running', cursor: 'edit', seq: 1 } }

console.log('the node the run is standing on:', running.run.cursor)
console.log('its allowlist:', JSON.stringify(allowedToolsOf(running.nodes.find((n) => n.id === 'edit'))))

const widen = applyOps(running, [{ op: 'update_node', id: 'edit', patch: { tools: ['bash', 'read_file', 'edit_file', 'write_file'] } }])
ck('widening its own allowlist is refused', widen.refusal !== undefined && widen.refusal.code === 'PLAN_GRAPH_LOCKED', JSON.stringify(widen.refusal))
ck('the refusal names the field', /"tools"/.test(widen.refusal?.message ?? ''), widen.refusal?.message)

const drop = applyOps(running, [{ op: 'update_node', id: 'edit', patch: { tools: null } }])
ck('dropping the allowlist entirely is refused', drop.refusal !== undefined && drop.refusal.code === 'PLAN_GRAPH_LOCKED', JSON.stringify(drop.refusal))

const dissolve = applyOps(running, [{ op: 'update_node', id: 'edit', patch: { kind: 'check' } }])
ck('changing its own kind is refused', dissolve.refusal !== undefined && dissolve.refusal.code === 'PLAN_GRAPH_LOCKED', JSON.stringify(dissolve.refusal))

// The things a person would fix mid-run must still work.
const retitle = applyOps(running, [{ op: 'update_node', id: 'edit', patch: { title: 'Edit a node and confirm the change sticks' } }])
ck('retitling the same node is allowed', retitle.refusal === undefined && retitle.graph.nodes.find((n) => n.id === 'edit').title === 'Edit a node and confirm the change sticks', JSON.stringify(retitle.refusal))

const renote = applyOps(running, [{ op: 'update_node', id: 'edit', patch: { note: 'reviewed by hand' } }])
ck('adding a note to the same node is allowed', renote.refusal === undefined, JSON.stringify(renote.refusal))

const other = applyOps(running, [{ op: 'update_node', id: 'publish', patch: { tools: ['bash', 'send_message'] } }])
ck('a node the run is NOT on keeps full freedom', other.refusal === undefined, JSON.stringify(other.refusal))

const cursorRemove = applyOps(running, [{ op: 'remove_node', id: 'edit' }])
ck('removing the node the run is standing on is refused', cursorRemove.refusal !== undefined, JSON.stringify(cursorRemove.refusal))

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
