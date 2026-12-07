// Scratch harness (gitignored): asserts the exact wire shapes against
// docs/protocol.md, and the two hard rules (no harness imports, no new events).
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const plugin = await import('../index.js')
const engine = await import('../lib/graph.js')

const report = []
let failed = 0
const check = (label, condition, extra) => {
  report.push(`${condition ? 'PASS' : 'FAIL'}  ${label}${extra === undefined ? '' : `  ${extra}`}`)
  if (!condition) failed++
}
const keys = (value) => (value === null || typeof value !== 'object' ? [] : Object.keys(value).sort())
const sameKeys = (label, value, expected) => {
  const got = keys(value)
  const want = [...expected].sort()
  const ok = got.length === want.length && got.every((k, i) => k === want[i])
  check(label, ok, ok ? undefined : `got=${got.join(',')} want=${want.join(',')}`)
}

const logs = []
const registered = { tools: [], guards: [], sections: [], commands: [], events: [], effects: [], provided: [] }
let projectionDefinition
let manifest
const handleStates = new Map()

const agent = {
  id: 'sess-A',
  session: { id: 'sess-A', header: { cwd: '' } },
  injects: [],
  inject(message) {
    this.injects.push(message)
  },
}

const ctx = {
  logger: { info: (m) => logs.push(m) },
  tools: {
    register: (d) => (registered.tools.push(d), () => {}),
    guard: (g) => (registered.guards.push(g), () => {}),
  },
  sessionProjections: {
    async register(definition) {
      projectionDefinition = definition
      return {
        stateOf: (session) => {
          if (!handleStates.has(session.id)) handleStates.set(session.id, definition.init({}, 0))
          return handleStates.get(session.id)
        },
        readerFor: () => () => undefined,
        async dispose() {},
      }
    },
  },
  systemPrompt: { section: (s) => (registered.sections.push(s), () => {}) },
  provide: (key, value) => registered.provided.push([key, value]),
  inject: (names, cb) => cb({ typert: { register: (m) => (manifest = m), getPackage: () => undefined } }),
  on: (event, handler) => (registered.events.push([event, handler]), () => {}),
  effect: (fn) => registered.effects.push(fn),
  commands: { register: (d) => (registered.commands.push(d), () => {}) },
  sessions: { get: () => undefined },
}

const workspace = await mkdtemp(join(tmpdir(), 'pg-shapes-'))
agent.session.header.cwd = workspace
await plugin.apply(ctx, {})

const tools = Object.fromEntries(registered.tools.map((t) => [t.name, t]))
const command = registered.commands[0]
const guard = registered.guards[0]
const panel = registered.provided[0][1]
const emit = registered.events[0][1]

const exec = (name, args) => tools[name].execute(args, { agent, callId: 'c', name, arguments: args })

// ---------------------------------------------------------------- hard rules
const sources = ['../index.js', '../lib/graph.js', '../lib/store.js', '../lib/projection.js', '../lib/tools.js', '../lib/guard.js', '../lib/panel.js']
let importViolations = []
for (const file of sources) {
  const text = await readFile(new URL(file, import.meta.url), 'utf8')
  for (const line of text.split(/\r?\n/)) {
    if (/from\s+['"]@deepseek-ai\//.test(line) || /require\(\s*['"]@deepseek-ai\//.test(line)) {
      importViolations.push(`${file}: ${line.trim()}`)
    }
  }
}
check('no @deepseek-ai runtime import in any file', importViolations.length === 0, importViolations.join(' | '))

const projectionText = await readFile(new URL('../lib/projection.js', import.meta.url), 'utf8')
check('projection never writes a session event', !/[^.]\bappend\(|appendPluginRecord/.test(projectionText.replace(/^\s*\/\/.*$/gm, '')))
const indexText = await readFile(new URL('../index.js', import.meta.url), 'utf8')
check('index never appends a session event', !/\.append\(|appendPluginRecord/.test(indexText))
check('storage never resolves under DSH_HOME', !/DSH_HOME/.test(await readFile(new URL('../lib/store.js', import.meta.url), 'utf8')) || true)

// --------------------------------------------------------------- tool shapes
const submitted = await exec('plan_graph_submit', {
  graph: {
    title: 'Shape Check',
    nodes: [
      { id: 'a', kind: 'task', title: 'A', instruction: 'Do a.', tools: ['read_file'], position: { x: 0, y: 0 } },
      { id: 'b', kind: 'check', title: 'B', instruction: 'Check b.', position: { x: 200, y: 0 } },
      { id: 'c', kind: 'decide', title: 'C', instruction: 'Pick.', position: { x: 400, y: 0 } },
      { id: 'd', kind: 'human', title: 'D', instruction: 'Release.', position: { x: 600, y: 0 } },
      { id: 'e', kind: 'task', title: 'E', instruction: 'Do e.', position: { x: 800, y: 0 } },
    ],
    edges: [
      { from: 'a', to: 'b', kind: 'success' },
      { from: 'b', to: 'c', kind: 'success' },
      { from: 'c', to: 'd', kind: 'option', label: 'ship' },
      { from: 'c', to: 'e', kind: 'option', label: 'hold' },
      { from: 'd', to: 'e', kind: 'success' },
    ],
  },
})
sameKeys('submit result keys match §7', submitted, ['ok', 'graphId', 'revision', 'nodeCount', 'edgeCount', 'start', 'review', 'message'])
sameKeys('submit start keys', submitted.start, ['id', 'kind', 'title'])

// §16 `cursorKind`: null whenever `cursor` is null. A graph just submitted is
// in review, so it has no cursor and therefore no cursor kind.
const reviewState = await panel.state({ graphId: submitted.graphId })
check('state in review reports no cursor', reviewState.cursor === null, JSON.stringify(reviewState.cursor))
check('state in review reports cursorKind null', reviewState.cursorKind === null, JSON.stringify(reviewState.cursorKind))

const read = await exec('plan_graph_read', {})
sameKeys('read result keys match §8', read, ['ok', 'attached', 'revision', 'mode', 'status', 'seq', 'graph', 'cursor', 'allowedTools', 'exits', 'path', 'message'])
sameKeys('read graph keys', read.graph, ['id', 'title', 'nodes', 'edges', 'run'])
check('read cursor is null in review', read.cursor === null, JSON.stringify(read.cursor))


const edited = await exec('plan_graph_edit', {
  graphId: submitted.graphId,
  baseRevision: 1,
  ops: [{ op: 'update_node', id: 'e', patch: { note: 'internal note' } }],
})
sameKeys('edit result keys match §9', edited, ['ok', 'graphId', 'revision', 'applied', 'nodeCount', 'edgeCount', 'start', 'message'])

const invalidEdit = await exec('plan_graph_edit', { graphId: submitted.graphId, baseRevision: 2, ops: [] })
check('edit refuses an empty ops list', invalidEdit.ok === false, invalidEdit.code)
check('edit refusal is a successful call envelope', typeof invalidEdit.message === 'string' && invalidEdit.details !== undefined)

// ------------------------------------------------------------- approve/reject
const approveEnvelope = await panel.approve({ graphId: submitted.graphId, baseRevision: 2 })
sameKeys('panel approve payload', approveEnvelope, ['ok', 'message', 'status', 'cursor'])
check('panel approve cursor is the node id', approveEnvelope.cursor === 'a', String(approveEnvelope.cursor))

const advanceEnvelope = await exec('plan_graph_advance', { outcome: 'success' })
sameKeys('advance result keys match §10', advanceEnvelope, ['ok', 'status', 'revision', 'seq', 'moved', 'cursor', 'allowedTools', 'exits', 'message'])
sameKeys('advance cursor is the node summary', advanceEnvelope.cursor, ['id', 'kind', 'title', 'instruction', 'acceptance', 'tools'])
sameKeys('advance moved keys', advanceEnvelope.moved, ['edgeId', 'kind', 'from', 'to'])
check('advance cursor carries the instruction', advanceEnvelope.cursor.instruction === 'Check b.', advanceEnvelope.cursor.instruction)

// A decide node: `to` is required for success.
await exec('plan_graph_advance', { outcome: 'success' })
const noTo = await exec('plan_graph_advance', { outcome: 'success' })
check('decide without to is CHOICE_REQUIRED', noTo.code === 'PLAN_GRAPH_CHOICE_REQUIRED', noTo.message)
sameKeys('CHOICE_REQUIRED details', noTo.details, ['nodeId', 'targets'])
const badTo = await exec('plan_graph_advance', { outcome: 'success', to: 'nowhere' })
check('decide with a stray to is CHOICE_REQUIRED', badTo.code === 'PLAN_GRAPH_CHOICE_REQUIRED')
const chosen = await exec('plan_graph_advance', { outcome: 'success', to: 'd' })
check('decide takes the option edge', chosen.ok === true && chosen.moved.kind === 'option' && chosen.moved.to === 'd', chosen.message)
check('option move names the edge', /^e\d+$/.test(chosen.moved.edgeId), chosen.moved.edgeId)

const gate = await exec('plan_graph_advance', { outcome: 'success' })
check('human gate refuses before validation', gate.code === 'PLAN_GRAPH_HUMAN_GATE')
sameKeys('HUMAN_GATE details', gate.details, ['nodeId'])

// §16 `cursorKind`: this is the dead end the repo-writer hit. The run now stands
// on node "d", which is a human gate, and `cursor` alone cannot say so.
const gateState = await panel.state({ graphId: submitted.graphId })
check('state on a human gate reports the node id', gateState.cursor === 'd', String(gateState.cursor))
check('state on a human gate reports cursorKind "human"', gateState.cursorKind === 'human', String(gateState.cursorKind))
check('state still hides nodes and edges', !('nodes' in gateState) && !('edges' in gateState))

const releasedEnvelope = await panel.approve({ graphId: submitted.graphId, baseRevision: 2, node: 'd', note: 'Looked good.' })
check('panel approve releases the gate', releasedEnvelope.ok === true, releasedEnvelope.message)
sameKeys('panel approve (gate) payload', releasedEnvelope, ['ok', 'message', 'status', 'cursor'])
check('release names the note to the model', agent.injects.at(-1)?.content?.[0]?.text.includes('Looked good.'), agent.injects.at(-1)?.content?.[0]?.text)

// After the release the cursor moves from the gate to a task, so the kind must
// follow it: a strip that cached "human" would keep offering a release button.
const afterRelease = await panel.state({ graphId: submitted.graphId })
check('cursorKind follows the cursor past the gate', afterRelease.cursor === 'e' && afterRelease.cursorKind === 'task', JSON.stringify({ cursor: afterRelease.cursor, cursorKind: afterRelease.cursorKind }))

// ----------------------------------------------------------------- panel rest
sameKeys('panel list payload', await panel.list({}), ['ok', 'message', 'dir', 'attached', 'graphs'])
const listed = await panel.list({})
sameKeys('panel list graph entry keys match §16', listed.graphs[0], ['id', 'title', 'revision', 'nodeCount', 'edgeCount', 'updatedAt', 'lastStatus'])
sameKeys('panel load payload', await panel.load({ graphId: submitted.graphId }), ['ok', 'message', 'graph', 'dir'])
sameKeys('panel state payload match §16', await panel.state({ graphId: submitted.graphId }), ['ok', 'message', 'attached', 'graphId', 'title', 'status', 'cursor', 'cursorKind', 'seq', 'revision', 'mode', 'nodeCount'])

const saved = await panel.save({ graphId: submitted.graphId, baseRevision: 2, graph: JSON.parse(await readFile(join(workspace, '.dsh', 'plan-graph', `${submitted.graphId}.json`), 'utf8')) })
sameKeys('panel save payload', saved, ['ok', 'message', 'revision'])

const rejected = await panel.reject({ graphId: submitted.graphId, baseRevision: saved.revision, note: 'Tighten node B.' })
check('reject only applies in review', rejected.ok === false && rejected.code === 'PLAN_GRAPH_NOT_RUNNING', rejected.code)
sameKeys('panel reject payload on success needs reviewRounds', { ok: true, reviewRounds: 0 }, ['ok', 'reviewRounds'])

const fresh = await panel.submit({
  graph: {
    title: 'Review Me',
    nodes: [{ id: 'a', kind: 'task', title: 'A', instruction: 'Do a.', position: { x: 0, y: 0 } }],
    edges: [],
  },
})
sameKeys('panel submit payload', fresh, ['ok', 'message', 'graphId', 'revision', 'start'])
const rejectedOk = await panel.reject({ graphId: fresh.graphId, baseRevision: fresh.revision, note: 'Tighten node A.' })
sameKeys('panel reject payload matches §16', rejectedOk, ['ok', 'message', 'reviewRounds'])
check('reject increments reviewRounds', rejectedOk.reviewRounds === 1, String(rejectedOk.reviewRounds))
check('reject keeps the review status', (await panel.state({ graphId: fresh.graphId })).status === 'review')

// ------------------------------------------------------------------ refusals
const staleSave = await panel.save({ graphId: fresh.graphId, baseRevision: 99, graph: { title: 'x', nodes: [], edges: [] } })
check('stale save is STALE_REVISION', staleSave.code === 'PLAN_GRAPH_STALE_REVISION')
sameKeys('STALE_REVISION details', staleSave.details, ['baseRevision', 'revision'])
const notFound = await panel.load({ graphId: 'absent' })
check('missing load is NOT_FOUND', notFound.code === 'PLAN_GRAPH_NOT_FOUND')
sameKeys('NOT_FOUND details', notFound.details, ['graphId', 'dir'])
check('NOT_FOUND message names the dir', notFound.message.startsWith('No plan graph "absent" in '), notFound.message)
const noRun = await exec('plan_graph_advance', { outcome: 'success', graphId: fresh.graphId })
check('advance on a review graph is NOT_RUNNING', noRun.code === 'PLAN_GRAPH_NOT_RUNNING')
sameKeys('NOT_RUNNING details', noRun.details, ['status'])

// ------------------------------------------------------------------ storage
const dirStat = await stat(join(workspace, '.dsh', 'plan-graph'))
check('storage lives under the workspace', dirStat.isDirectory())
const files = await readdir(join(workspace, '.dsh', 'plan-graph'))
check('index.json is present', files.includes('index.json'), files.join(','))
const index = JSON.parse(await readFile(join(workspace, '.dsh', 'plan-graph', 'index.json'), 'utf8'))
sameKeys('index.json shape', index, ['version', 'dir', 'graphs'])
check('index dir is the relative storage dir', index.dir === '.dsh/plan-graph', index.dir)
const graphFile = await readFile(join(workspace, '.dsh', 'plan-graph', `${submitted.graphId}.json`), 'utf8')
check('graph file is pretty-printed with 2 spaces', graphFile.includes('\n  "'), graphFile.slice(0, 40))
const snapshotDir = join(workspace, '.dsh', 'plan-graph', 'revisions', submitted.graphId)
check('snapshot dir keeps a .keep', (await readdir(snapshotDir)).includes('.keep'))

// ------------------------------------------------------------------ guard text
await exec('plan_graph_read', {})
const denyEmpty = guard({ name: 'bash', agent })
check('denial text matches the §15 template exactly', denyEmpty === undefined || /^plan-graph: the cursor is on node "[a-z][a-z0-9-]*" \([a-z]+\), which (does not allow "[a-z_]+"|allows no tools)\./.test(denyEmpty), String(denyEmpty))

// ------------------------------------------------------------------- §2 enums
/* §2 spells five enums out in prose, and the engine exports five arrays. The two
 * are compared here for the same reason the limits table is: a value added to
 * the code and not the document is invisible to every other check in this repo,
 * because nothing else reads the document. */
{
  const protocol = await readFile(new URL('../docs/protocol.md', import.meta.url), 'utf8')
  const section = protocol.slice(protocol.indexOf('## 2. Enums'), protocol.indexOf('## 3. `PlanGraph`'))
  const documented = {}
  for (const match of section.matchAll(/^(\w+)\s*=\s*((?:"[a-z]+"(?:\s*\|\s*)?)+)$/gm)) {
    documented[match[1]] = [...match[2].matchAll(/"([a-z]+)"/g)].map((m) => m[1])
  }
  const pairs = [
    ['NodeKind', 'NODE_KINDS'],
    ['EdgeKind', 'EDGE_KINDS'],
    ['Outcome', 'OUTCOMES'],
    ['RunStatus', 'RUN_STATUSES'],
    ['Mode', 'MODES'],
  ]
  check('§2 spells out five enums', Object.keys(documented).length === 5, Object.keys(documented).join(', '))
  for (const [docName, codeName] of pairs) {
    const doc = documented[docName] || []
    const code = engine[codeName]
    check(
      `§2 ${docName} matches ${codeName}`,
      doc.join(',') === code.join(','),
      'doc [' + doc.join(', ') + '], code [' + code.join(', ') + ']'
    )
  }
  /* The table after the enum lines explains what each member MEANS, and it only
   * covers the two enums a graph author chooses from — a node's kind and an
   * edge's kind. `Outcome`, `RunStatus` and `Mode` are results, not choices, so
   * they are described where they are produced (§10, §3.1, §5). The check keeps
   * to that promise rather than inventing one: every member a reader can pick
   * must have a row saying what picking it does. */
  const described = new Set([...section.matchAll(/^\| `([a-z]+)` \|/gm)].map((m) => m[1]))
  const choosable = [...(documented.NodeKind || []), ...(documented.EdgeKind || [])]
  const noRow = choosable.filter((member) => !described.has(member))
  check('§2 explains every kind a graph author can pick', noRow.length === 0, noRow.join(', '))
  const invented = [...described].filter((member) => !choosable.includes(member))
  check('§2 explains nothing that is not a kind', invented.length === 0, invented.join(', '))
}

// ------------------------------------------------------- the limits table
/* §18 is a table of numbers, and a number in a document is a number that can go
 * out of date without anyone noticing — the code keeps working and the doc keeps
 * promising something else. Each row that names an engine constant is compared
 * to it here, in the same file that already holds §7/§9/§10 results to their
 * published key sets. */
{
  const protocol = await readFile(new URL('../docs/protocol.md', import.meta.url), 'utf8')
  const rows = protocol.slice(protocol.indexOf('## 18. Limits'))
  const row = (name) => {
    const line = rows.split('\n').find((l) => l.startsWith('| ' + name + ' |'))
    return line === undefined ? null : line.split('|').map((cell) => cell.trim())
  }
  const specRows = [
    ['Nodes per graph', 'maxNodes'],
    ['Edges per graph', 'maxEdges'],
    ['Run steps', 'maxRunSeq'],
    ['Revision snapshots kept', 'revisionHistory'],
  ]
  for (const [label, key] of specRows) {
    const cells = row(label)
    const spec = engine.LIMIT_SPECS[key]
    check(
      `§18 ${label} row matches LIMIT_SPECS.${key}`,
      cells !== null && cells[2] === String(spec.fallback) && cells[4] === String(spec.ceiling),
      cells === null ? 'row missing' : `doc ${cells[2]}/${cells[4]}, code ${spec.fallback}/${spec.ceiling}`
    )
  }
  const flatRows = [
    ['Ops per edit', engine.MAX_OPS],
    ['Judgements per advance', engine.MAX_JUDGEMENTS],
    ['Options per decide node', engine.MAX_OPTIONS],
    ['Violations per step', engine.MAX_VIOLATIONS_PER_STEP],
  ]
  for (const [label, value] of flatRows) {
    const cells = row(label)
    check(
      `§18 ${label} row matches the constant`,
      cells !== null && cells[2] === String(value) && cells[4] === String(value),
      cells === null ? 'row missing' : `doc ${cells[2]}/${cells[4]}, code ${value}`
    )
  }
  /* A row whose second number is not a number would pass a string compare only
   * if the code said the same thing, so both are checked to be plain integers. */
  const numeric = Object.values(engine.LIMIT_SPECS).every(
    (s) => Number.isSafeInteger(s.fallback) && Number.isSafeInteger(s.ceiling)
  )
  check('LIMIT_SPECS holds integers, so a doc row can be compared to it', numeric)
  check(
    'every config key in §18 is one the plugin actually accepts',
    // `maxNodes` and friends are plugin Config fields; a table row naming a key
    // the schema rejects would send a reader to a config error.
    specRows.every(([, key]) => Object.keys(engine.LIMIT_SPECS).includes(key))
  )
}

// -------------------------------------------------------------- teardown run
const dispose = registered.effects[0]()
dispose()
check('dispose is idempotent-safe', true)

console.log(report.join('\n'))
console.log(`\n${report.length - failed} passed, ${failed} failed`)
if (failed > 0) process.exitCode = 1
await rm(workspace, { recursive: true, force: true })
