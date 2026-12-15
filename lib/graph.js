/**
 * The plan-graph contract in one pure module: enums, limits, the refusal
 * vocabulary, the single validator, and the transition engine.
 *
 * Source of truth: docs/protocol.md (§2 enums, §3–§6 shapes, §11 validation,
 * §12 transitions, §17.1 refusals). Where this file and that document differ,
 * the document wins and this file is the bug.
 *
 * Nothing here touches the filesystem, the session, or the plugin context, so
 * every rule below can be exercised by calling it directly.
 */

/** Node kinds (protocol.md §2). `delegate` is deliberately identical to `task`. */
export const NODE_KINDS = Object.freeze(['task', 'check', 'decide', 'delegate', 'human'])

/** Edge kinds (protocol.md §2). Frozen names: success/failure, never on_success/on_failure. */
export const EDGE_KINDS = Object.freeze(['always', 'success', 'failure', 'predicate', 'option'])

/** Advance outcomes (protocol.md §2). `blocked` and `abort` are not moves. */
export const OUTCOMES = Object.freeze(['success', 'failure', 'skipped', 'blocked', 'abort'])

/** Run statuses (protocol.md §2, §12.4). */
export const RUN_STATUSES = Object.freeze(['review', 'running', 'blocked', 'completed', 'failed', 'aborted'])

/** The two statuses that own a cursor and therefore a guard allowlist. */
export const ACTIVE_RUN_STATUSES = Object.freeze(['running', 'blocked'])

/** Enforcement modes (protocol.md §2, §15). */
export const MODES = Object.freeze(['enforce', 'advisory'])

/** Frozen regular expressions and the literal pattern text used in problem details. */
export const PATTERNS = Object.freeze({
  graphId: /^[a-z][a-z0-9-]{0,47}$/,
  nodeId: /^[a-z][a-z0-9-]{0,31}$/,
  edgeId: /^e[0-9]{1,3}$/,
  toolName: /^[a-z][a-z0-9_]{0,63}$/,
  tag: /^[a-z0-9-]{1,24}$/,
})

const PATTERN_TEXT = Object.freeze({
  graphId: '^[a-z][a-z0-9-]{0,47}$',
  nodeId: '^[a-z][a-z0-9-]{0,31}$',
  edgeId: '^e[0-9]{1,3}$',
  toolName: '^[a-z][a-z0-9_]{0,63}$',
  tag: '^[a-z0-9-]{1,24}$',
})

/** Field limits with the protocol defaults and the hard ceilings of §18. */
export const LIMIT_SPECS = Object.freeze({
  maxNodes: Object.freeze({ fallback: 80, ceiling: 200 }),
  maxEdges: Object.freeze({ fallback: 160, ceiling: 400 }),
  maxRunSeq: Object.freeze({ fallback: 400, ceiling: 2000 }),
  revisionHistory: Object.freeze({ fallback: 20, ceiling: 100 }),
})

/** Fixed limits that have no config key (protocol.md §18). */
export const MAX_OPS = 40
export const MAX_JUDGEMENTS = 8
export const MAX_OPTIONS = 8
export const MAX_VIOLATIONS_PER_STEP = 20

/** Field length limits (protocol.md §3, §4, §6). */
export const LENGTHS = Object.freeze({
  graphTitle: [1, 80],
  description: [0, 400],
  planStart: [0, 400],
  expectedResult: [0, 400],
  instruction: [1, 2000],
  acceptance: [0, 400],
  note: [0, 400],
  conditionText: [1, 280],
  optionLabel: [1, 40],
  evidenceNote: [0, 400],
  reason: [1, 280],
  attestationNoteTrue: [20, 280],
  attestationNoteFalse: [0, 280],
  conditionPath: [1, 240],
  judgementNote: [0, 280],
  judgementNoteTrue: [20, 280],
  reviewNote: [1, 1000],
  maxTools: [0, 24],
  maxRefs: [0, 16],
  ref: [1, 240],
  maxTags: [0, 8],
  maxJudgedPredicates: [0, 8],
})

const GRAPH_KEYS = new Set(['id', 'title', 'revision', 'createdAt', 'updatedAt', 'nodes', 'edges', 'meta', 'run'])
const META_KEYS = new Set(['description', 'start', 'expectedResult', 'tags', 'enforcement'])
const NODE_KEYS = new Set(['id', 'kind', 'title', 'instruction', 'acceptance', 'tools', 'position', 'note'])
const EDGE_KEYS = new Set(['id', 'from', 'to', 'kind', 'condition', 'label'])
const CONDITION_KEYS = new Set(['tier', 'check', 'path', 'text'])
const POSITION_KEYS = new Set(['x', 'y'])
const HOST_CHECKS = Object.freeze(['path_exists', 'path_missing'])
const TIERS = Object.freeze(['host', 'judged'])

/** Keys a caller may not patch on an existing node/edge (protocol.md §9). */
export const NODE_PATCH_KEYS = Object.freeze(['title', 'kind', 'instruction', 'acceptance', 'tools', 'position', 'note'])
export const EDGE_PATCH_KEYS = Object.freeze(['to', 'kind', 'condition', 'label'])

export const isPlainObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const q = (value) => JSON.stringify(value)

/** Count Unicode code points, which is what every documented length means. */
export function codePointLength(text) {
  return [...text].length
}

/** Trimmed text, or the value itself when it is not a string. */
function trimmedText(value) {
  return typeof value === 'string' ? value.trim() : value
}

/** ISO-8601 with milliseconds and `Z`, the only timestamp shape the contract allows. */
export function nowIso() {
  return new Date().toISOString()
}

/** Derive a graph id from a title: lowercase, runs of non-alphanumerics to `-`, max 48. */
export function slugify(title) {
  const base = String(typeof title === 'string' ? title : '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '')
  return base.length > 0 ? base : 'graph'
}

/** The lowest free `eN` id (protocol.md §5). */
export function nextEdgeId(edges) {
  const used = new Set()
  for (const edge of edges) {
    if (isPlainObject(edge) && typeof edge.id === 'string') used.add(edge.id)
  }
  for (let n = 1; n <= 999; n += 1) {
    const candidate = `e${n}`
    if (!used.has(candidate)) return candidate
  }
  return 'e999'
}

/** Give every edge without an id the lowest free one, leaving given ids untouched. */
export function assignEdgeIds(edges) {
  const used = new Set()
  for (const edge of edges) {
    if (isPlainObject(edge) && typeof edge.id === 'string' && edge.id.length > 0) used.add(edge.id)
  }
  let cursor = 1
  return edges.map((edge) => {
    if (!isPlainObject(edge) || (typeof edge.id === 'string' && edge.id.length > 0)) return edge
    while (cursor <= 999 && used.has(`e${cursor}`)) cursor += 1
    const id = cursor <= 999 ? `e${cursor}` : 'e999'
    used.add(id)
    return { ...edge, id }
  })
}

/** Outgoing edges of one node, in stored order. */
export function outgoingEdges(graph, nodeId) {
  return (graph?.edges ?? []).filter((edge) => isPlainObject(edge) && edge.from === nodeId)
}

/** Incoming edges of one node, in stored order. */
export function incomingEdges(graph, nodeId) {
  return (graph?.edges ?? []).filter((edge) => isPlainObject(edge) && edge.to === nodeId)
}

/** The node object with this id, or `undefined`. */
export function findNode(graph, nodeId) {
  return (graph?.nodes ?? []).find((node) => isPlainObject(node) && node.id === nodeId)
}

/** The edge object with this id, or `undefined`. */
export function findEdge(graph, edgeId) {
  return (graph?.edges ?? []).find((edge) => isPlainObject(edge) && edge.id === edgeId)
}

/** Node ids reachable from `startId` following stored edges. */
export function reachableFrom(graph, startId) {
  const seen = new Set()
  if (typeof startId !== 'string') return seen
  const queue = [startId]
  while (queue.length > 0) {
    const id = queue.shift()
    if (seen.has(id)) continue
    seen.add(id)
    for (const edge of outgoingEdges(graph, id)) {
      if (isPlainObject(edge) && typeof edge.to === 'string' && !seen.has(edge.to)) queue.push(edge.to)
    }
  }
  return seen
}

/** Every node with no incoming edge, in document order. §5 wants exactly one. */
export function startRoots(graph) {
  const nodes = (graph?.nodes ?? []).filter((node) => isPlainObject(node) && typeof node.id === 'string')
  const withIncoming = new Set()
  for (const edge of graph?.edges ?? []) {
    if (isPlainObject(edge) && typeof edge.to === 'string') withIncoming.add(edge.to)
  }
  return nodes.filter((node) => !withIncoming.has(node.id)).map((node) => node.id)
}

/**
 * The start node: the single node with no incoming edge (protocol.md §5, §7).
 * Derived from the edges on every read; never stored. Written in terms of
 * `startRoots` so the two can never disagree about what a start is.
 */
export function startNodeId(graph) {
  const roots = startRoots(graph)
  return roots.length === 1 ? roots[0] : null
}

/** Human-readable condition text for reads and for the prompt section. */
export function conditionText(condition) {
  if (!isPlainObject(condition)) return null
  if (condition.tier === 'host') return `${condition.check} ${condition.path}`
  if (condition.tier === 'judged') return `judged: ${condition.text}`
  return null
}

/** A run that has not been approved yet (protocol.md §7). */
export function reviewRun() {
  return {
    status: 'review',
    cursor: null,
    seq: 0,
    reviewRounds: 0,
    startedAt: null,
    finishedAt: null,
    editedAt: null,
    editCount: 0,
    path: [],
  }
}

/** True while the run owns a cursor and the guard therefore applies. */
export function isActiveRun(run) {
  return isPlainObject(run) && ACTIVE_RUN_STATUSES.includes(run.status)
}

/** The node the cursor stands on, or `undefined`. */
export function cursorNode(graph) {
  if (!isActiveRun(graph?.run)) return undefined
  return findNode(graph, graph.run.cursor)
}

/** A path segment that resolves inside the workspace root, or `null`. */
export function outsideWorkspace(relativePath, workspaceRoot) {
  if (typeof relativePath !== 'string' || relativePath.length === 0) return true
  if (relativePath.startsWith('/') || relativePath.startsWith('\\')) return true
  if (/^[A-Za-z]:/.test(relativePath)) return true
  const segments = relativePath.split(/[\\/]+/)
  if (segments.includes('..')) return true
  if (workspaceRoot === undefined || workspaceRoot === null) return false
  return false
}

// --------------------------------------------------------------- refusals
//
// protocol.md §17: a refusal the model can fix with another call is a
// successful tool call carrying `ok:false`. Throwing is reserved for a fault
// in the plugin itself, so every refusal below is a value, never an exception.

/* A count and its noun, agreeing in English: "1 graph", "3 graphs". The host
 * writes its own sentences for tool results, the panel's list and the
 * /graphy command; they do not go through the dictionary, so the singular
 * has to be written here too. One helper keeps them from drifting back
 * into a bracketed plural. */
export function countNoun(count, singular) {
  const n = Number.isSafeInteger(count) ? count : 0
  return `${n} ${n === 1 ? singular : singular + 's'}`
}

/* The first line of every INVALID refusal. The editor's dictionary carries
 * the same pair of sentences (error.PLAN_GRAPH_INVALID and its _ONE
 * partner), so a host answer quoted in the editor and one raised by the
 * editor read alike. One problem is "Fix it", not "Fix them". */
export function invalidHeadline(count) {
  const n = Number.isSafeInteger(count) ? count : 0
  return n === 1
    ? 'The plan has 1 problem. Fix it, then save or approve it.'
    : `The plan has ${countNoun(n, 'problem')}. Fix them, then save or approve it.`
}

const INVALID = (details) => invalidHeadline(details.problems.length)
const NO_START = (details) => {
  const roots = Array.isArray(details.roots) ? details.roots : []
  if (details.nodeCount === 0) {
    return 'This plan has no steps, so the run has nothing to start on. Add a step, then approve again. Nothing was changed.'
  }
  if (roots.length === 0) {
    return 'Every step in this plan has an incoming edge, so there is nowhere to start. Break the loop into the first step, then approve again. Nothing was changed.'
  }
  const listed = roots.map((id) => '"' + id + '"').join(', ')
  return `The run cannot tell where to start: ${listed} have no incoming edge. Leave exactly one step without one, then approve again. Nothing was changed.`
}

const NOT_FOUND = (details) =>
  details.cursorNodeId === undefined
    ? `No plan graph "${details.graphId}" in ${details.dir}. Nothing was changed.`
    : `The plan graph "${details.graphId}" has no node "${details.cursorNodeId}" for its cursor. Nothing was changed.`
const NOT_RUNNING = (details) =>
  `The plan graph is not running (status ${details.status}). Ask the user to approve it, then call plan_graph_read.`
const STALE_REVISION = (details) =>
  `Revision ${details.baseRevision} is no longer current; the graph is at revision ${details.revision}. Call plan_graph_read, then reapply the change.`
const NO_ELIGIBLE_EDGE = (details) =>
  `Node "${details.nodeId}" has no ${details.outcome} exit. ${details.detail} The run did not move.`
const CONDITION_FALSE = (details) =>
  `Edge "${details.edgeId}" needs ${details.check} on ${details.path}, which is ${details.observed}. The run did not move.`
const JUDGEMENT_REQUIRED = (details) =>
  `Edge "${details.edgeId}" is a judged condition and needs a judgement. Pass judgements: [{ edgeId: "${details.edgeId}", holds: true, note: "<at least 20 characters>" }] or holds: false.`
const AMBIGUOUS_EDGE = (details) =>
  `Two predicate exits from "${details.nodeId}" are true (${details.edgeIds.join(', ')}). Mark all but one hold: false. The run did not move.`
const CHOICE_REQUIRED = (details) =>
  `Node "${details.nodeId}" is a decision. Pass to: one of ${details.targets.join(', ')}.`
const HUMAN_GATE = (details) =>
  `Node "${details.nodeId}" is a human gate; only the user releases it. Say what you need and stop. You will be told when it clears.`
const LOCKED = (details) =>
  `Cannot ${details.operation} "${details.target}": ${details.reason} Nothing was written.`
const BUSY = (details) =>
  `Graph "${details.graphId}" has a run in progress (status ${details.status}). Finish it, or submit under a different id.`
const RUN_TOO_LONG = (details) =>
  `The run reached ${details.maxRunSeq} steps at node "${details.nodeId}". Edit the graph to break the loop, or abort.`
const STORE_WRITE = (details) =>
  `Could not write ${details.path} (${details.reason}). The previous graph is intact and the run state is unchanged.`
const NO_SESSION = () =>
  'No workspace session: the plan graph needs a session with a working directory.'
const RUN_ACTIVE = (details) =>
  `Graph "${details.graphId}" is ${details.status}, so it cannot be deleted. Finish the run, or stop it first.`

/**
 * One sentence per failure, because "no usable model reply" covered six
 * different situations and told the reader nothing. Each of these names the
 * thing that is actually missing and says what to do about it; none of them
 * claims a model produced anything.
 */
const NO_MODEL_REASONS = Object.freeze({
  'no-llm': 'This host does not expose the model service, so a rough note cannot be expanded. Write the step by hand.',
  'no-provider': 'No model is selected in this session, so a rough note cannot be expanded. Pick a model first, or write the step by hand.',
  'model-failed':
    'The model call failed before it returned anything (the provider adapter reported an error). Nothing was changed; the log has the error.',
  'model-empty': 'The model answered with no text at all. Nothing was changed; try again or write the step by hand.',
  unparsable: 'The model answered, but not as the JSON this button expects. Nothing was changed; try again, or write the step by hand.',
  empty: 'The model answered with an empty step, so there was nothing to apply. Nothing was changed.',
})

const NO_MODEL = (details) =>
  NO_MODEL_REASONS[details.reason] ??
  'The model call did not return usable text. The node was left as it was.'

const REFUSAL_MESSAGES = Object.freeze({
  PLAN_GRAPH_INVALID: INVALID,
  PLAN_GRAPH_NOT_FOUND: NOT_FOUND,
  PLAN_GRAPH_NO_START: NO_START,
  PLAN_GRAPH_NOT_RUNNING: NOT_RUNNING,
  PLAN_GRAPH_STALE_REVISION: STALE_REVISION,
  PLAN_GRAPH_NO_ELIGIBLE_EDGE: NO_ELIGIBLE_EDGE,
  PLAN_GRAPH_CONDITION_FALSE: CONDITION_FALSE,
  PLAN_GRAPH_JUDGEMENT_REQUIRED: JUDGEMENT_REQUIRED,
  PLAN_GRAPH_AMBIGUOUS_EDGE: AMBIGUOUS_EDGE,
  PLAN_GRAPH_CHOICE_REQUIRED: CHOICE_REQUIRED,
  PLAN_GRAPH_HUMAN_GATE: HUMAN_GATE,
  PLAN_GRAPH_LOCKED: LOCKED,
  PLAN_GRAPH_BUSY: BUSY,
  PLAN_GRAPH_RUN_TOO_LONG: RUN_TOO_LONG,
  PLAN_GRAPH_STORE_WRITE: STORE_WRITE,
  PLAN_GRAPH_NO_SESSION: NO_SESSION,
  PLAN_GRAPH_NO_MODEL: NO_MODEL,
  PLAN_GRAPH_RUN_ACTIVE: RUN_ACTIVE,
})

/** Build one §17 refusal envelope. The message is derived from §17.1. */
export function refusal(code, details = {}) {
  const build = REFUSAL_MESSAGES[code]
  const message = build === undefined ? 'The plan graph refused the request.' : build(details)
  return { ok: false, code, message, details }
}

// ------------------------------------------------------------- validation
//
// protocol.md §11: one pure function, every problem reported, ordered by node
// then edge then field. `path` is a JSON pointer into the submitted object.

const escapePointer = (segment) => String(segment).replace(/~/g, '~0').replace(/\//g, '~1')
const intOr = (value, fallback) => (Number.isSafeInteger(value) ? value : fallback)

function checkUnknownKeys(target, allowed, pointer, label, push) {
  for (const key of Object.keys(target)) {
    if (!allowed.has(key)) push(`${pointer}/${escapePointer(key)}`, 'unknown_key', `unknown key "${key}" in ${label}`)
  }
}

function checkText(value, pointer, label, range, push) {
  const [min, max] = range
  if (value === undefined) {
    if (min > 0) push(pointer, 'missing', `${label} is required`)
    return undefined
  }
  if (typeof value !== 'string') {
    push(pointer, 'type', `${label} must be a string`)
    return undefined
  }
  const length = codePointLength(value.trim())
  if (length < min) {
    push(pointer, 'length', `${label} is ${length} characters; the minimum is ${min}`)
    return value
  }
  if (length > max) {
    push(pointer, 'length', `${label} is ${length} characters; the limit is ${max}`)
    return value
  }
  return value
}

function checkNullableText(value, pointer, label, range, push) {
  if (value === null) return null
  return checkText(value, pointer, label, range, push)
}

function checkPattern(value, pointer, label, kind, push) {
  if (typeof value !== 'string') return
  if (!PATTERNS[kind].test(value)) {
    push(pointer, 'pattern', `${label} "${value}" must match ${PATTERN_TEXT[kind]}`)
  }
}

function checkEnum(value, pointer, label, allowed, push) {
  if (value === undefined) {
    push(pointer, 'missing', `${label} is required`)
    return
  }
  if (typeof value !== 'string') {
    push(pointer, 'type', `${label} must be a string`)
    return
  }
  if (!allowed.includes(value)) {
    push(pointer, 'type', `${label} must be one of ${allowed.join(', ')}`)
  }
}

function checkInteger(value, pointer, label, min, max, push) {
  if (value === undefined) {
    push(pointer, 'missing', `${label} is required`)
    return
  }
  if (!Number.isSafeInteger(value)) {
    push(pointer, 'type', `${label} must be an integer`)
    return
  }
  if (value < min || value > max) {
    push(pointer, 'length', `${label} is ${value}; it must be between ${min} and ${max}`)
  }
}

function validatePosition(node, pointer, push) {
  const position = node.position
  /* `position` is OPTIONAL. A model that has to invent pixel coordinates is a
   * model that gets rejected for arithmetic instead of for its plan, and the
   * grid is not information the caller has: it is the renderer's job. A node
   * without a position is laid out by `layoutGraph` below, after validation, so
   * the file on disk still carries concrete integers (§5: position is part of
   * the stored shape, not part of what a submitter must know). */
  if (position === undefined || position === null) return null
  if (!isPlainObject(position)) {
    push(`${pointer}/position`, 'type', 'node.position must be an object')
    return null
  }
  checkUnknownKeys(position, POSITION_KEYS, `${pointer}/position`, 'position', push)
  checkInteger(position.x, `${pointer}/position/x`, 'position.x', -20000, 20000, push)
  checkInteger(position.y, `${pointer}/position/y`, 'position.y', -20000, 20000, push)
  return { x: position.x, y: position.y }
}

function validateTools(node, pointer, push) {
  const tools = node.tools
  if (tools === undefined || tools === null) return null
  if (!Array.isArray(tools)) {
    push(`${pointer}/tools`, 'type', 'node.tools must be an array or null')
    return null
  }
  const [min, max] = LENGTHS.maxTools
  if (tools.length < min || tools.length > max) {
    push(`${pointer}/tools`, 'length', `tools is ${tools.length} entries; the limit is ${max}`)
    return tools
  }
  const seen = new Set()
  tools.forEach((tool, index) => {
    const toolPointer = `${pointer}/tools/${index}`
    if (typeof tool !== 'string') {
      push(toolPointer, 'type', 'tool must be a string')
      return
    }
    checkPattern(tool, toolPointer, 'tool name', 'toolName', push)
    if (seen.has(tool)) push(toolPointer, 'duplicate_id', `tool "${tool}" appears twice`)
    seen.add(tool)
  })
  return tools
}

function validateCondition(edge, pointer, push, workspaceRoot) {
  const condition = edge.condition
  if (!isPlainObject(condition)) {
    push(`${pointer}/condition`, 'type', 'edge.condition must be an object')
    return null
  }
  checkUnknownKeys(condition, CONDITION_KEYS, `${pointer}/condition`, 'condition', push)
  checkEnum(condition.tier, `${pointer}/condition/tier`, 'condition.tier', TIERS, push)
  if (condition.tier === 'host') {
    checkEnum(condition.check, `${pointer}/condition/check`, 'condition.check', HOST_CHECKS, push)
    checkText(condition.path, `${pointer}/condition/path`, 'condition.path', LENGTHS.conditionPath, push)
    if (typeof condition.path === 'string' && outsideWorkspace(condition.path, workspaceRoot)) {
      push(`${pointer}/condition/path`, 'path_outside_workspace', `condition path "${condition.path}" leaves the workspace`)
    }
    if (condition.text !== undefined && condition.text !== null) {
      push(`${pointer}/condition/text`, 'unknown_key', 'unknown key "text" in host condition')
    }
  } else if (condition.tier === 'judged') {
    checkText(condition.text, `${pointer}/condition/text`, 'condition.text', LENGTHS.conditionText, push)
    for (const key of ['check', 'path']) {
      if (condition[key] !== undefined && condition[key] !== null) {
        push(`${pointer}/condition/${key}`, 'unknown_key', `unknown key "${key}" in judged condition`)
      }
    }
  }
  return { tier: condition.tier, check: condition.check, path: condition.path, text: condition.text }
}

function validateNode(raw, index, push) {
  const pointer = `/nodes/${index}`
  if (!isPlainObject(raw)) {
    push(pointer, 'not_object', 'node must be an object')
    return null
  }
  checkUnknownKeys(raw, NODE_KEYS, pointer, 'node', push)
  const node = { id: raw.id, kind: raw.kind, title: raw.title, instruction: raw.instruction }
  if (raw.id === undefined) push(`${pointer}/id`, 'missing', 'node.id is required')
  else if (typeof raw.id !== 'string') push(`${pointer}/id`, 'type', 'node.id must be a string')
  else {
    checkPattern(raw.id, `${pointer}/id`, 'node id', 'nodeId', push)
    node.id = raw.id
  }
  checkEnum(raw.kind, `${pointer}/kind`, 'node.kind', NODE_KINDS, push)
  node.kind = typeof raw.kind === 'string' ? raw.kind : null
  node.title = checkText(raw.title, `${pointer}/title`, 'node.title', LENGTHS.graphTitle, push) ?? ''
  node.instruction = checkText(raw.instruction, `${pointer}/instruction`, 'node.instruction', LENGTHS.instruction, push) ?? ''
  node.acceptance = checkNullableText(raw.acceptance, `${pointer}/acceptance`, 'node.acceptance', LENGTHS.acceptance, push) ?? null
  node.tools = validateTools(raw, pointer, push)
  node.position = validatePosition(raw, pointer, push)
  node.note = checkNullableText(raw.note, `${pointer}/note`, 'node.note', LENGTHS.note, push) ?? null
  return node
}

function validateEdge(raw, index, push, workspaceRoot) {
  const pointer = `/edges/${index}`
  if (!isPlainObject(raw)) {
    push(pointer, 'not_object', 'edge must be an object')
    return null
  }
  checkUnknownKeys(raw, EDGE_KEYS, pointer, 'edge', push)
  const edge = { id: raw.id, from: raw.from, to: raw.to, kind: raw.kind }
  if (raw.id === undefined) push(`${pointer}/id`, 'missing', 'edge.id is required')
  else if (typeof raw.id !== 'string') push(`${pointer}/id`, 'type', 'edge.id must be a string')
  else {
    checkPattern(raw.id, `${pointer}/id`, 'edge id', 'edgeId', push)
    edge.id = raw.id
  }
  if (raw.from === undefined) push(`${pointer}/from`, 'missing', 'edge.from is required')
  else if (typeof raw.from !== 'string') push(`${pointer}/from`, 'type', 'edge.from must be a string')
  if (raw.to === undefined) push(`${pointer}/to`, 'missing', 'edge.to is required')
  else if (typeof raw.to !== 'string') push(`${pointer}/to`, 'type', 'edge.to must be a string')
  checkEnum(raw.kind, `${pointer}/kind`, 'edge.kind', EDGE_KINDS, push)
  edge.kind = typeof raw.kind === 'string' ? raw.kind : null
  if (edge.kind === 'predicate') {
    if (raw.condition === undefined || raw.condition === null) {
      push(`${pointer}/condition`, 'condition_required', `edge ${edge.id} is a predicate and needs a condition`)
    } else {
      edge.condition = validateCondition(raw, pointer, push, workspaceRoot)
    }
  } else if (raw.condition !== undefined && raw.condition !== null) {
    push(`${pointer}/condition`, 'condition_forbidden', `edge ${edge.id} is ${edge.kind} and must not carry a condition`)
  }
  if (edge.kind === 'option') {
    if (raw.label === undefined || raw.label === null) {
      push(`${pointer}/label`, 'label_required', `edge ${edge.id} is an option and needs a label`)
    } else {
      edge.label = checkText(raw.label, `${pointer}/label`, 'edge.label', LENGTHS.optionLabel, push) ?? null
    }
  } else if (raw.label !== undefined && raw.label !== null) {
    push(`${pointer}/label`, 'label_forbidden', `edge ${edge.id} is ${edge.kind} and must not carry a label`)
  }
  return edge
}

/**
 * Lay out nodes that arrived without a position.
 *
 * The renderer already knows how to do this (`client.canvas.js` `autoLayout`),
 * but the browser half is not the only way a graph enters the store: a model
 * calls `plan_graph_submit` directly, and it should not have to invent pixel
 * coordinates to describe a plan. The rule is deliberately the same as the
 * client's so a graph submitted without coordinates and then hit with
 * "Auto-layout" does not move:
 *
 *   1. Depth-first walk collecting back edges, so a cycle does not strand its
 *      members at depth 0 (that was a real defect: the `check` node of a loop
 *      landed on top of the start node).
 *   2. Longest path over the remaining DAG gives the column.
 *   3. Columns are packed left to right, rows top to bottom.
 *
 * Only nodes whose position is genuinely absent are moved. A node that carries
 * coordinates keeps them exactly, because a person may have placed it.
 */
export function layoutGraph(graph, sizes = {}) {
  const width = Number.isFinite(sizes.w) && sizes.w > 0 ? sizes.w : 216
  const height = Number.isFinite(sizes.h) && sizes.h > 0 ? sizes.h : 104
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : []
  if (nodes.length === 0) return graph
  const needs = nodes.some((node) => !isPlainObject(node.position))
  if (!needs) return graph

  const order = nodes.map((node) => node.id)
  const known = new Set(order)
  const edges = (Array.isArray(graph.edges) ? graph.edges : []).filter(
    (edge) => edge && edge.from !== edge.to && known.has(edge.from) && known.has(edge.to),
  )

  const adjacency = new Map()
  order.forEach((id) => adjacency.set(id, []))
  edges.forEach((edge) => {
    const list = adjacency.get(edge.from)
    if (list.indexOf(edge.to) < 0) list.push(edge.to)
  })

  // 1. back edges, by DFS colouring.
  const colour = new Map()
  order.forEach((id) => colour.set(id, 0))
  const back = new Set()
  order.forEach((rootId) => {
    if (colour.get(rootId) !== 0) return
    const stack = [{ id: rootId, index: 0 }]
    colour.set(rootId, 1)
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]
      const next = adjacency.get(frame.id) ?? []
      if (frame.index >= next.length) {
        colour.set(frame.id, 2)
        stack.pop()
        continue
      }
      const target = next[frame.index]
      frame.index += 1
      const seen = colour.get(target) ?? 0
      if (seen === 1) {
        back.add(frame.id + '\u0000' + target)
        continue
      }
      if (seen === 0) {
        colour.set(target, 1)
        stack.push({ id: target, index: 0 })
      }
    }
  })

  // 2. longest path over the acyclic remainder.
  const forward = new Map()
  const indegree = new Map()
  order.forEach((id) => {
    forward.set(id, [])
    indegree.set(id, 0)
  })
  edges.forEach((edge) => {
    if (back.has(edge.from + '\u0000' + edge.to)) return
    forward.get(edge.from).push(edge.to)
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1)
  })
  const depth = new Map()
  order.forEach((id) => depth.set(id, 0))
  const queue = order.filter((id) => (indegree.get(id) ?? 0) === 0)
  const settled = new Set()
  let steps = 0
  while (queue.length > 0 && steps < 4000) {
    steps += 1
    const id = queue.shift()
    if (settled.has(id)) continue
    settled.add(id)
    const base = depth.get(id) ?? 0
    forward.get(id).forEach((next) => {
      if ((depth.get(next) ?? 0) < base + 1) depth.set(next, base + 1)
      indegree.set(next, (indegree.get(next) ?? 0) - 1)
      if ((indegree.get(next) ?? 0) <= 0) queue.push(next)
    })
  }

  // 3. pack.
  const layers = new Map()
  order.forEach((id) => {
    const level = depth.get(id) ?? 0
    if (!layers.has(level)) layers.set(level, [])
    layers.get(level).push(id)
  })
  const placed = new Map()
  let x = 80
  Array.from(layers.keys())
    .sort((a, b) => a - b)
    .forEach((level) => {
      let y = 80
      layers.get(level).forEach((id) => {
        placed.set(id, { x, y })
        y += height + 64
      })
      x += width + 104
    })

  return {
    ...graph,
    nodes: nodes.map((node) =>
      isPlainObject(node.position) ? node : { ...node, position: placed.get(node.id) ?? { x: 80, y: 80 } },
    ),
  }
}

export function validateGraph(input, context = {}) {
  const maxNodes = intOr(context.maxNodes, LIMIT_SPECS.maxNodes.fallback)
  const maxEdges = intOr(context.maxEdges, LIMIT_SPECS.maxEdges.fallback)
  const workspaceRoot = context.workspaceRoot
  const problems = []
  const push = (path, code, detail) => problems.push({ path, code, detail })

  if (!isPlainObject(input)) {
    push('', 'not_object', 'graph must be an object')
    return { graph: null, problems }
  }
  checkUnknownKeys(input, GRAPH_KEYS, '', 'graph', push)

  const title = checkText(input.title, '/title', 'graph.title', LENGTHS.graphTitle, push) ?? ''
  if (input.id !== undefined && input.id !== null) {
    if (typeof input.id !== 'string') push('/id', 'type', 'graph.id must be a string')
    else checkPattern(input.id, '/id', 'graph id', 'graphId', push)
  }
  const rawNodes = input.nodes === undefined ? [] : input.nodes
  const rawEdges = input.edges === undefined ? [] : input.edges
  if (!Array.isArray(rawNodes)) push('/nodes', 'type', 'nodes must be an array')
  if (!Array.isArray(rawEdges)) push('/edges', 'type', 'edges must be an array')

  const nodeList = Array.isArray(rawNodes) ? rawNodes : []
  const edgeList = assignEdgeIds(Array.isArray(rawEdges) ? rawEdges : [])

  if (nodeList.length > maxNodes) push('/nodes', 'too_many_nodes', `${nodeList.length} nodes; the limit is ${maxNodes}`)
  if (edgeList.length > maxEdges) push('/edges', 'too_many_edges', `${edgeList.length} edges; the limit is ${maxEdges}`)
  if (nodeList.length === 0 && rawNodes !== undefined) push('/nodes', 'length', 'the graph needs at least 1 node')

  const nodes = nodeList.map((raw, index) => validateNode(raw, index, push))
  const edges = edgeList.map((raw, index) => validateEdge(raw, index, push, workspaceRoot))

  // Meta
  let meta = null
  if (input.meta !== undefined && input.meta !== null) {
    if (!isPlainObject(input.meta)) push('/meta', 'type', 'meta must be an object')
    else {
      checkUnknownKeys(input.meta, META_KEYS, '/meta', 'meta', push)
      const description = checkText(input.meta.description, '/meta/description', 'meta.description', LENGTHS.description, push)
      const planStart = checkText(input.meta.start, '/meta/start', 'meta.start', LENGTHS.planStart, push)
      const expectedResult = checkText(
        input.meta.expectedResult,
        '/meta/expectedResult',
        'meta.expectedResult',
        LENGTHS.expectedResult,
        push,
      )
      const enforcement = input.meta.enforcement
      if (enforcement !== undefined) checkEnum(enforcement, '/meta/enforcement', 'meta.enforcement', MODES, push)
      let tags = []
      if (input.meta.tags !== undefined) {
        if (!Array.isArray(input.meta.tags)) push('/meta/tags', 'type', 'meta.tags must be an array')
        else {
          const [, maxTags] = LENGTHS.maxTags
          if (input.meta.tags.length > maxTags) push('/meta/tags', 'length', `meta.tags is ${input.meta.tags.length} entries; the limit is ${maxTags}`)
          const seen = new Set()
          input.meta.tags.forEach((tag, index) => {
            const pointer = `/meta/tags/${index}`
            if (typeof tag !== 'string') return push(pointer, 'type', 'tag must be a string')
            checkPattern(tag, pointer, 'tag', 'tag', push)
            if (seen.has(tag)) push(pointer, 'duplicate_id', `tag "${tag}" appears twice`)
            seen.add(tag)
          })
          tags = input.meta.tags.filter((tag) => typeof tag === 'string')
        }
      }
      meta = {
        ...(description === undefined ? {} : { description }),
        ...(planStart === undefined ? {} : { start: planStart }),
        ...(expectedResult === undefined ? {} : { expectedResult }),
        ...(tags.length === 0 ? {} : { tags }),
        enforcement: enforcement === 'advisory' ? 'advisory' : 'enforce',
      }
    }
  }

  const validNodes = nodes.filter((node) => node !== null)
  const validEdges = edges.filter((edge) => edge !== null)
  const nodeIds = new Set(validNodes.map((node) => node.id).filter((id) => typeof id === 'string'))

  // Duplicate ids
  const nodeSeen = new Set()
  nodes.forEach((node, index) => {
    if (node === null || typeof node.id !== 'string') return
    if (nodeSeen.has(node.id)) push(`/nodes/${index}/id`, 'duplicate_id', `node id "${node.id}" appears twice`)
    nodeSeen.add(node.id)
  })
  const edgeSeen = new Set()
  edges.forEach((edge, index) => {
    if (edge === null || typeof edge.id !== 'string') return
    if (edgeSeen.has(edge.id)) push(`/edges/${index}/id`, 'duplicate_id', `edge id "${edge.id}" appears twice`)
    edgeSeen.add(edge.id)
  })

  const nodeById = new Map(validNodes.map((node) => [node.id, node]))
  const outgoing = new Map(validNodes.map((node) => [node.id, []]))
  const incomingCount = new Map(validNodes.map((node) => [node.id, 0]))
  const kindCounts = new Map()

  edges.forEach((edge, index) => {
    if (edge === null) return
    const pointer = `/edges/${index}`
    for (const side of ['from', 'to']) {
      const value = edge[side]
      if (typeof value !== 'string') continue
      if (!nodeIds.has(value)) {
        push(`${pointer}/${side}`, 'unknown_endpoint', `edge ${edge.id}.${side} "${value}" is not a node`)
      }
    }
    if (typeof edge.from === 'string' && edge.from === edge.to && edge.kind !== 'always') {
      push(pointer, 'self_edge', `edge ${edge.id} is a ${edge.kind} self-edge`)
    }
    if (typeof edge.from === 'string' && nodeIds.has(edge.from) && typeof edge.kind === 'string') {
      outgoing.get(edge.from)?.push(edge)
      const bucket = kindCounts.get(edge.from) ?? new Map()
      const list = bucket.get(edge.kind) ?? []
      list.push(edge.id)
      bucket.set(edge.kind, list)
      kindCounts.set(edge.from, bucket)
      const fromKind = nodeById.get(edge.from)?.kind
      if (edge.kind === 'option' && fromKind !== undefined && fromKind !== 'decide') {
        push(pointer, 'option_outside_decide', `edge ${edge.id} leaves "${edge.from}" (${fromKind}), which cannot have options`)
      }
    }
    if (typeof edge.to === 'string' && incomingCount.has(edge.to)) {
      incomingCount.set(edge.to, incomingCount.get(edge.to) + 1)
    }
  })

  const idsSound =
    !problems.some((problem) => problem.code === 'duplicate_id' && problem.path.startsWith('/nodes/')) &&
    !problems.some((problem) => problem.code === 'pattern' && problem.path.endsWith('/id') && problem.path.startsWith('/nodes/')) &&
    !problems.some((problem) => problem.code === 'missing' && problem.path === '/nodes/id')

  // At most one success / failure / always per node.
  for (const [nodeIdValue, bucket] of kindCounts) {
    for (const kind of ['success', 'failure', 'always']) {
      const list = bucket.get(kind) ?? []
      if (list.length > 1) {
        const second = edges.findIndex((edge) => edge !== null && edge.id === list[1])
        push(`/edges/${second === -1 ? 0 : second}`, 'duplicate_edge_kind', `node "${nodeIdValue}" has two ${kind} edges: ${list.join(', ')}`)
      }
    }
    const options = bucket.get('option') ?? []
    const others = [...bucket.keys()].filter((kind) => kind !== 'option').length
    const nodeValue = nodeById.get(nodeIdValue)
    const nodeIndex = () => nodes.findIndex((node) => node !== null && node.id === nodeIdValue)
    if (idsSound && nodeValue?.kind === 'decide') {
      const at = nodeIndex()
      if (options.length < 2 || options.length > MAX_OPTIONS) {
        push(`/nodes/${at === -1 ? 0 : at}`, 'decide_shape', `node "${nodeIdValue}" (decide) has ${options.length} option${options.length === 1 ? '' : 's'}; it needs 2 to 8`)
      }
      if (others > 0) {
        push(`/nodes/${at === -1 ? 0 : at}`, 'decide_shape', `node "${nodeIdValue}" (decide) may only have option edges`)
      }
    }
    const predicates = bucket.get('predicate') ?? []
    if (predicates.length > MAX_OPTIONS) {
      push(`/nodes/${nodeIndex() === -1 ? 0 : nodeIndex()}`, 'length', `node "${nodeIdValue}" has ${predicates.length} predicate edges; the limit is ${MAX_OPTIONS}`)
    }
  }

  // Start node, reachability.
  const roots = validNodes.filter((node) => (incomingCount.get(node.id) ?? 0) === 0).map((node) => node.id)
  let startId = null
  if (validNodes.length > 0 && idsSound) {
    if (roots.length === 0) {
      push('/nodes', 'no_start', 'every node has an incoming edge; one node must start the graph')
    } else if (roots.length > 1) {
      push('/nodes', 'multiple_starts', `${roots.slice(0, -1).join(', ')} and ${roots[roots.length - 1]} both have no incoming edge`)
    } else {
      startId = roots[0]
      const reachable = reachableFrom({ nodes: validNodes, edges: validEdges }, startId)
      validNodes.forEach((node, index) => {
        if (typeof node.id !== 'string') return
        if (!reachable.has(node.id)) {
          const nodeIndex = nodes.indexOf(node)
          push(`/nodes/${nodeIndex === -1 ? index : nodeIndex}`, 'unreachable', `node "${node.id}" is unreachable from "${startId}"`)
        }
      })
    }
  }

  const graph =
    problems.length > 0
      ? null
      : layoutGraph({
          id: typeof input.id === 'string' ? input.id : null,
          title,
          nodes: validNodes,
          edges: validEdges,
          ...(meta === null ? {} : { meta }),
        })
  return { graph, problems, startId }
}

// ------------------------------------------------------------- conditions
//
// protocol.md §6/§13. `resolver` is supplied by the caller so this module stays
// pure: it returns `{ check, path, observed, holds }` for a host condition and
// `{ check: "judged", path: text, observed, holds }` for a judged one.

export function conditionHolds(condition, resolver) {
  if (!isPlainObject(condition)) return { holds: false, check: 'unknown', path: '', observed: 'unknown' }
  if (condition.tier === 'judged') {
    const judgement = resolver?.judged?.(condition) ?? { holds: false }
    return {
      holds: judgement.holds === true,
      check: 'judged',
      path: condition.text,
      observed: judgement.holds === true ? 'attested true' : 'declared false',
      attestation: judgement.attestation,
    }
  }
  return resolver?.host?.(condition) ?? { holds: false, check: condition.check, path: condition.path, observed: 'missing' }
}

// -------------------------------------------------------------- transitions
//
// protocol.md §12. Given the cursor node and an outcome, decide which edge is
// taken, or that the run finishes, or that the move is refused.

const CANDIDATES = Object.freeze({
  success: ['predicate', 'success', 'always'],
  failure: ['failure', 'always'],
  skipped: ['always'],
  blocked: [],
  abort: [],
})

export function evaluateExit(graph, node, options = {}) {
  const outcome = options.outcome
  const resolver = options.resolver
  const to = options.to
  const exits = outgoingEdges(graph, node.id)
  const candidates = CANDIDATES[outcome] ?? []

  // §12.1 special case: every edge out of a decide node is an option.
  if (node.kind === 'decide') {
    if (outcome !== 'success') {
      const eligible = candidates.filter((kind) => exits.some((edge) => edge.kind === kind))
      return { kind: 'none', eligible }
    }
    const targets = exits.filter((edge) => edge.kind === 'option').map((edge) => edge.to)
    const chosen = exits.find((edge) => edge.kind === 'option' && edge.to === to)
    if (chosen === undefined) {
      return {
        kind: 'refuse',
        refusal: refusal('PLAN_GRAPH_CHOICE_REQUIRED', { nodeId: node.id, targets }),
      }
    }
    return { kind: 'edge', edge: chosen, attestation: null }
  }

  const present = candidates.filter((kind) => exits.some((edge) => edge.kind === kind))
  if (present.length === 0) return { kind: 'none', eligible: [] }

  if (outcome === 'success') {
    const predicates = exits.filter((edge) => edge.kind === 'predicate')
    const trueEdges = []
    const evaluated = []
    for (const edge of predicates) {
      const result = conditionHolds(edge.condition, resolver)
      evaluated.push({ edge, result })
      if (result.holds) trueEdges.push({ edge, result })
    }
    if (trueEdges.length > 1) {
      return {
        kind: 'refuse',
        refusal: refusal('PLAN_GRAPH_AMBIGUOUS_EDGE', {
          nodeId: node.id,
          edgeIds: trueEdges.map((entry) => entry.edge.id),
        }),
      }
    }
    if (trueEdges.length === 1) {
      const { edge, result } = trueEdges[0]
      return { kind: 'edge', edge, attestation: result.attestation ?? null, observed: result }
    }
    if (predicates.length > 0) {
      const falseEntry = evaluated.find((entry) => entry.result.holds !== true)
      if (falseEntry !== undefined) {
        const fallback = exits.find((edge) => edge.kind === 'success') ?? exits.find((edge) => edge.kind === 'always')
        if (fallback === undefined) {
          return {
            kind: 'refuse',
            refusal: refusal('PLAN_GRAPH_CONDITION_FALSE', {
              edgeId: falseEntry.edge.id,
              check: falseEntry.result.check,
              path: falseEntry.result.path,
              observed: falseEntry.result.observed,
            }),
          }
        }
      }
    }
    const next = exits.find((edge) => edge.kind === 'success') ?? exits.find((edge) => edge.kind === 'always')
    if (next === undefined) return { kind: 'none', eligible: present }
    return { kind: 'edge', edge: next, attestation: null }
  }

  const next = candidates.map((kind) => exits.find((edge) => edge.kind === kind)).find((edge) => edge !== undefined)
  if (next === undefined) return { kind: 'none', eligible: present }
  return { kind: 'edge', edge: next, attestation: null }
}

/** Every outgoing edge in the §8/§10 read shape. */
export function exitList(graph, node) {
  return outgoingEdges(graph, node.id).map((edge) => {
    const target = findNode(graph, edge.to)
    return {
      edgeId: edge.id,
      kind: edge.kind,
      to: edge.to,
      toKind: target?.kind ?? null,
      label: edge.label ?? null,
      condition: isPlainObject(edge.condition) ? edge.condition : null,
    }
  })
}

/** The allowed-tool projection of one node: `null` unrestricted, `[]` nothing. */
export function allowedToolsOf(node) {
  if (node === undefined || node === null) return null
  return Array.isArray(node.tools) ? [...node.tools] : null
}

/** One-line cursor description used by read/advance messages. */
export function cursorSummary(node) {
  return `${node.id} (${node.kind})`
}

// ---------------------------------------------------------------- run steps
//
// protocol.md §3.1, §10, §12.2 and §14: one advance is one step, and the step
// records the node the outcome was declared on plus the edge the run ARRIVED
// on. `path.length` always equals `seq`.

function lastArrival(run) {
  const path = Array.isArray(run.path) ? run.path : []
  const last = path[path.length - 1]
  return isPlainObject(last) && typeof last.via === 'string' ? last.via : null
}

function makeStep(run, nodeId, outcome, by, at, evidence, extra = {}) {
  const path = Array.isArray(run.path) ? run.path : []
  return {
    seq: path.length + 1,
    node: nodeId,
    via: lastArrival(run),
    outcome,
    by,
    at,
    evidence: evidence ?? null,
    attestation: extra.attestation ?? null,
    violations: Array.isArray(extra.violations) ? extra.violations.slice(0, MAX_VIOLATIONS_PER_STEP) : [],
  }
}

function withStep(run, step, patch) {
  return {
    ...run,
    ...patch,
    seq: step.seq,
    path: [...(Array.isArray(run.path) ? run.path : []), step],
  }
}

/** Every node id an option edge of this decide node points at. */
export function optionTargets(graph, node) {
  return outgoingEdges(graph, node.id)
    .filter((edge) => edge.kind === 'option')
    .map((edge) => edge.to)
}

/**
 * Judge one advance request against the §10 preconditions and apply the §12
 * transition. Returns `{ refusal }` or `{ graph, moved, finished, step }`.
 *
 * `options.resolver` answers host conditions (`{host(condition)}`) and carries
 * the judgements (`{judged(condition)}`); both are injected so this module stays
 * free of filesystem access.
 */
export function advanceRun(graph, request = {}, options = {}) {
  const maxRunSeq = intOr(options.maxRunSeq, LIMIT_SPECS.maxRunSeq.fallback)
  const at = options.now ?? nowIso()
  const run = graph?.run
  const outcome = request.outcome

  // (2) the run must be live.
  if (!isPlainObject(run) || !ACTIVE_RUN_STATUSES.includes(run.status)) {
    return { refusal: refusal('PLAN_GRAPH_NOT_RUNNING', { status: run?.status ?? 'none' }) }
  }
  // (3) bounded run.
  if (!Number.isSafeInteger(run.seq) || run.seq >= maxRunSeq) {
    return { refusal: refusal('PLAN_GRAPH_RUN_TOO_LONG', { nodeId: String(run.cursor ?? ''), maxRunSeq }) }
  }
  // (4) the cursor must name a node.
  const node = findNode(graph, run.cursor)
  if (node === undefined) {
    return {
      refusal: refusal('PLAN_GRAPH_NOT_FOUND', {
        graphId: graph.id,
        dir: options.dir ?? '',
        cursorNodeId: String(run.cursor ?? ''),
      }),
    }
  }
  // (5) a human node is released only by the panel.
  if (node.kind === 'human') {
    return { refusal: refusal('PLAN_GRAPH_HUMAN_GATE', { nodeId: node.id }) }
  }
  // (6) `to` exactly for a decide node completing successfully.
  const decides = node.kind === 'decide'
  const wantsTo = request.to !== undefined && request.to !== null
  if (decides && outcome === 'success') {
    if (!wantsTo) {
      return { refusal: refusal('PLAN_GRAPH_CHOICE_REQUIRED', { nodeId: node.id, targets: optionTargets(graph, node) }) }
    }
    if (!optionTargets(graph, node).includes(request.to)) {
      return { refusal: refusal('PLAN_GRAPH_CHOICE_REQUIRED', { nodeId: node.id, targets: optionTargets(graph, node) }) }
    }
  } else if (wantsTo) {
    return {
      refusal: refusal('PLAN_GRAPH_INVALID', {
        problems: [
          {
            path: '/to',
            code: 'type',
            detail: 'to is only accepted when the cursor node is a decide node and the outcome is success',
          },
        ],
      }),
    }
  }
  // (7) every judged predicate edge out of the cursor needs a judgement.
  const judged = new Map()
  for (const entry of Array.isArray(request.judgements) ? request.judgements : []) {
    if (isPlainObject(entry) && typeof entry.edgeId === 'string') judged.set(entry.edgeId, entry)
  }
  for (const edge of outgoingEdges(graph, node.id)) {
    if (edge.kind !== 'predicate' || !isPlainObject(edge.condition) || edge.condition.tier !== 'judged') continue
    const judgement = judged.get(edge.id)
    if (judgement === undefined || typeof judgement.holds !== 'boolean') {
      return { refusal: refusal('PLAN_GRAPH_JUDGEMENT_REQUIRED', { edgeId: edge.id }) }
    }
    if (judgement.holds === true && codePointLength(String(judgement.note ?? '').trim()) < LENGTHS.judgementNoteTrue[0]) {
      return { refusal: refusal('PLAN_GRAPH_JUDGEMENT_REQUIRED', { edgeId: edge.id }) }
    }
  }

  const by = run.seq === 0 || options.by === 'user' ? 'user' : 'model'
  const violations = Array.isArray(options.violations) ? options.violations : []

  // `blocked` and `abort` are not moves (protocol.md §10.1).
  if (outcome === 'blocked') {
    const step = makeStep(run, node.id, 'blocked', by, at, request.evidence ?? null, { violations })
    const next = withStep(run, step, { status: 'blocked' })
    return { graph: { ...graph, run: next }, moved: null, finished: false, step }
  }
  if (outcome === 'abort') {
    const step = makeStep(run, node.id, 'abort', by, at, request.evidence ?? null, { violations })
    const next = withStep(run, step, { status: 'aborted', cursor: null, finishedAt: at })
    return { graph: { ...graph, run: next }, moved: null, finished: true, step }
  }

  const resolver = {
    host: (condition) => options.resolveHostCondition?.(condition) ?? { holds: false, check: condition.check, path: condition.path, observed: 'missing' },
    judged: (condition) => {
      const edge = outgoingEdges(graph, node.id).find(
        (candidate) =>
          candidate.kind === 'predicate' &&
          isPlainObject(candidate.condition) &&
          candidate.condition.tier === 'judged' &&
          candidate.condition.text === condition.text,
      )
      const judgement = edge === undefined ? undefined : judged.get(edge.id)
      if (judgement === undefined) return { holds: false }
      return {
        holds: judgement.holds === true,
        attestation: { edgeId: edge.id, holds: judgement.holds === true, note: String(judgement.note ?? '') },
      }
    },
  }

  const decision = evaluateExit(graph, node, { outcome, to: request.to, resolver })
  if (decision.kind === 'refuse') return { refusal: decision.refusal }
  if (decision.kind === 'none') {
    if (outcome === 'skipped') {
      return {
        refusal: refusal('PLAN_GRAPH_NO_ELIGIBLE_EDGE', {
          nodeId: node.id,
          outcome,
          eligible: [],
          detail: `No always edge leaves it, and a skipped node is never recorded as a success.`,
        }),
      }
    }
    const finalStatus = outcome === 'success' ? 'completed' : 'failed'
    const step = makeStep(run, node.id, outcome, by, at, request.evidence ?? null, { violations })
    const next = withStep(run, step, { status: finalStatus, cursor: null, finishedAt: at })
    return { graph: { ...graph, run: next }, moved: null, finished: true, step }
  }

  const edge = decision.edge
  const attestation = decision.attestation ?? null
  const step = makeStep(run, node.id, outcome, by, at, request.evidence ?? null, {
    attestation: attestation === null ? null : {
      edgeId: attestation.edgeId,
      holds: attestation.holds === true,
      note: String(attestation.note ?? '').slice(0, LENGTHS.attestationNoteFalse[1]),
    },
    violations,
  })
  const next = withStep(run, step, { status: 'running', cursor: edge.to })
  return {
    graph: { ...graph, run: next },
    moved: { edgeId: edge.id, kind: edge.kind, from: node.id, to: edge.to },
    finished: false,
    step,
  }
}

/** `review` -> `running` (protocol.md §16 `approve`). Records no step. */
export function startRun(graph, options = {}) {
  const at = options.now ?? nowIso()
  const run = graph?.run
  if (!isPlainObject(run) || run.status !== 'review') {
    return { refusal: refusal('PLAN_GRAPH_NOT_RUNNING', { status: run?.status ?? 'none' }) }
  }
  const roots = startRoots(graph)
  if (roots.length !== 1) {
    /* Reached only by a graph that could not have passed §11: a file written by
     * another writer, or one hand-edited on disk. The refusal used to be
     * `PLAN_GRAPH_NOT_FOUND`, which told the reader the graph was not there at
     * the moment it had just been read - so a plan with two starting steps, or
     * a loop that leaves none, was reported as a missing file. */
    const nodeCount = Array.isArray(graph?.nodes) ? graph.nodes.length : 0
    return { refusal: refusal('PLAN_GRAPH_NO_START', { graphId: graph.id, nodeCount, roots }) }
  }
  const startId = roots[0]
  return {
    graph: {
      ...graph,
      run: { ...run, status: 'running', cursor: startId, startedAt: run.startedAt ?? at, finishedAt: null },
    },
    cursor: startId,
  }
}

/** `review` -> `review` with one more round (protocol.md §16 `reject`). */
export function rejectReview(graph) {
  const run = graph?.run
  if (!isPlainObject(run) || run.status !== 'review') {
    return { refusal: refusal('PLAN_GRAPH_NOT_RUNNING', { status: run?.status ?? 'none' }) }
  }
  const reviewRounds = (Number.isSafeInteger(run.reviewRounds) ? run.reviewRounds : 0) + 1
  return { graph: { ...graph, run: { ...run, reviewRounds } }, reviewRounds }
}

/** Release a human gate: the §12 success transition, recorded `by: "user"`. */
export function releaseHumanGate(graph, request = {}, options = {}) {
  const at = options.now ?? nowIso()
  const run = graph?.run
  if (!isPlainObject(run) || run.status !== 'running') {
    return { refusal: refusal('PLAN_GRAPH_NOT_RUNNING', { status: run?.status ?? 'none' }) }
  }
  const node = findNode(graph, run.cursor)
  if (node === undefined) {
    return { refusal: refusal('PLAN_GRAPH_NOT_FOUND', { graphId: graph.id, dir: options.dir ?? '', cursorNodeId: String(run.cursor ?? '') }) }
  }
  if (node.kind !== 'human') {
    return {
      refusal: refusal('PLAN_GRAPH_LOCKED', {
        operation: 'release',
        target: node.id,
        reason: `node "${node.id}" is a ${node.kind}, not a human gate.`,
      }),
    }
  }
  if (request.node !== undefined && request.node !== node.id) {
    return {
      refusal: refusal('PLAN_GRAPH_LOCKED', {
        operation: 'release',
        target: String(request.node),
        reason: `the cursor is on "${node.id}".`,
      }),
    }
  }
  const evidence =
    typeof request.note === 'string' && request.note.trim().length > 0 ? { note: request.note.slice(0, LENGTHS.evidenceNote[1]) } : null
  const decision = evaluateExit(graph, node, {
    outcome: 'success',
    resolver: {
      host: (condition) => options.resolveHostCondition?.(condition) ?? { holds: false, check: condition.check, path: condition.path, observed: 'missing' },
      judged: () => ({ holds: false }),
    },
  })
  if (decision.kind === 'refuse') return { refusal: decision.refusal }
  if (decision.kind === 'none') {
    // A human gate with no exit finishes the run: the user released it and
    // there is nowhere to go, which is the §12.2 completion case.
    const step = makeStep(run, node.id, 'success', 'user', at, evidence)
    const next = withStep(run, step, { status: 'completed', cursor: null, finishedAt: at })
    return { graph: { ...graph, run: next }, cursor: null, finished: true, moved: null }
  }
  const step = makeStep(run, node.id, 'success', 'user', at, evidence)
  const next = withStep(run, step, { status: 'running', cursor: decision.edge.to })
  return {
    graph: { ...graph, run: next },
    cursor: decision.edge.to,
    moved: { edgeId: decision.edge.id, kind: decision.edge.kind, from: node.id, to: decision.edge.to },
    finished: false,
  }
}

// ------------------------------------------------------------------- editing
//
// protocol.md §9: operations applied in order, each validated on the graph the
// previous one produced. A structural problem is `PLAN_GRAPH_INVALID`; a
// mid-run lock is `PLAN_GRAPH_LOCKED`.

const LOCKED_OPS = Object.freeze({
  add_node: 'add a node',
  update_node: 'update a node',
  remove_node: 'remove a node',
  add_edge: 'add an edge',
  update_edge: 'update an edge',
  remove_edge: 'remove an edge',
})

function locked(op, target, reason) {
  return refusal('PLAN_GRAPH_LOCKED', { operation: LOCKED_OPS[op] ?? op, target: String(target ?? ''), reason })
}

function withoutNode(graph, nodeId) {
  return {
    ...graph,
    nodes: graph.nodes.filter((node) => node.id !== nodeId),
    edges: graph.edges.filter((edge) => edge.from !== nodeId && edge.to !== nodeId),
  }
}

function applyOneOp(graph, op, options) {
  if (!isPlainObject(op)) {
    return { refusal: refusal('PLAN_GRAPH_INVALID', { problems: [{ path: '/ops', code: 'not_object', detail: 'op must be an object' }] }) }
  }
  const kind = op.op
  const run = graph.run
  const active = isPlainObject(run) && ACTIVE_RUN_STATUSES.includes(run.status)
  const cursor = active ? run.cursor : null
  const arrival = active ? lastArrival(run) : null

  if (!(kind in LOCKED_OPS)) {
    return {
      refusal: refusal('PLAN_GRAPH_INVALID', {
        problems: [{ path: '/ops', code: 'unknown_key', detail: `unknown op "${String(kind)}"` }],
      }),
    }
  }

  if (kind === 'add_node') {
    const node = op.node
    if (!isPlainObject(node)) return { refusal: locked(kind, '', 'the node must be an object.') }
    if (typeof node.id === 'string' && findNode(graph, node.id) !== undefined) {
      return { refusal: locked(kind, node.id, 'a node with that id already exists.') }
    }
    const nodes = [...graph.nodes, node]
    if (nodes.length > intOr(options.maxNodes, LIMIT_SPECS.maxNodes.fallback)) {
      return {
        refusal: refusal('PLAN_GRAPH_INVALID', {
          problems: [{ path: '/nodes', code: 'too_many_nodes', detail: `${nodes.length} nodes; the limit is ${intOr(options.maxNodes, LIMIT_SPECS.maxNodes.fallback)}` }],
        }),
      }
    }
    return { graph: { ...graph, nodes } }
  }

  if (kind === 'update_node') {
    const node = findNode(graph, op.id)
    if (node === undefined) return { refusal: locked(kind, op.id, 'no such node.') }
    const patch = isPlainObject(op.patch) ? op.patch : {}
    for (const key of Object.keys(patch)) {
      if (!NODE_PATCH_KEYS.includes(key)) return { refusal: locked(kind, op.id, `"${key}" cannot be patched.`) }
    }
    /* The CURSOR's own constraints are not editable by the party they
     * constrain. Without this, the guard is decoration: an agent standing on a
     * node could patch its own `tools` array away and then call anything, or
     * change its own `kind` from `human` to `task` and walk through the gate
     * the plan put in front of it. Both were ACCEPTED before this check, which
     * is exactly the "the host refuses until the model edits the rule" failure.
     *
     * Two keys are frozen while the run stands on the node, and only those:
     * `tools` (what may be called) and `kind` (whether a person must speak).
     * Everything a person would reasonably fix mid-run — a title, an
     * instruction, an acceptance line, a note, even where it sits — stays
     * editable. To widen a step's permissions, stop the run; the moment to
     * decide what a step may do is before it starts, which is what approval
     * means. */
    if (active && cursor !== null && node.id === cursor) {
      for (const key of ['tools', 'kind']) {
        if (key in patch) {
          return { refusal: locked(kind, op.id, `the run is standing on that node, so its "${key}" cannot change.`) }
        }
      }
    }
    const nodes = graph.nodes.map((entry) => (entry.id === node.id ? { ...entry, ...patch } : entry))
    return { graph: { ...graph, nodes } }
  }

  if (kind === 'remove_node') {
    const node = findNode(graph, op.id)
    if (node === undefined) return { refusal: locked(kind, op.id, 'no such node.') }
    if (active && node.id === cursor) {
      return { refusal: locked(kind, op.id, 'the run is standing on that node.') }
    }
    const next = withoutNode(graph, node.id)
    if (active) {
      const remaining = next.nodes.map((entry) => entry.id)
      const startId = startNodeId(next)
      const reachable = startId === null ? new Set() : reachableFrom(next, startId)
      const orphan = remaining.find((id) => !reachable.has(id))
      if (orphan !== undefined) {
        return { refusal: locked(kind, op.id, `node "${orphan}" would become unreachable from the start node.`) }
      }
    }
    return { graph: next }
  }

  if (kind === 'add_edge') {
    const edge = op.edge
    if (!isPlainObject(edge)) return { refusal: locked(kind, '', 'the edge must be an object.') }
    for (const side of ['from', 'to']) {
      if (typeof edge[side] !== 'string' || findNode(graph, edge[side]) === undefined) {
        return { refusal: locked(kind, String(edge[side] ?? ''), `"${String(edge[side] ?? '')}" is not a node.`) }
      }
    }
    const id = typeof edge.id === 'string' && edge.id.length > 0 ? edge.id : nextEdgeId(graph.edges)
    if (findEdge(graph, id) !== undefined) return { refusal: locked(kind, id, 'an edge with that id already exists.') }
    const edges = [...graph.edges, { ...edge, id }]
    if (edges.length > intOr(options.maxEdges, LIMIT_SPECS.maxEdges.fallback)) {
      return {
        refusal: refusal('PLAN_GRAPH_INVALID', {
          problems: [{ path: '/edges', code: 'too_many_edges', detail: `${edges.length} edges; the limit is ${intOr(options.maxEdges, LIMIT_SPECS.maxEdges.fallback)}` }],
        }),
      }
    }
    return { graph: { ...graph, edges } }
  }

  if (kind === 'update_edge') {
    const edge = findEdge(graph, op.id)
    if (edge === undefined) return { refusal: locked(kind, op.id, 'no such edge.') }
    const patch = isPlainObject(op.patch) ? op.patch : {}
    for (const key of Object.keys(patch)) {
      if (!EDGE_PATCH_KEYS.includes(key)) return { refusal: locked(kind, op.id, `"${key}" cannot be patched.`) }
    }
    if (typeof patch.to === 'string' && findNode(graph, patch.to) === undefined) {
      return { refusal: locked(kind, op.id, `"${patch.to}" is not a node.`) }
    }
    const edges = graph.edges.map((entry) => (entry.id === edge.id ? { ...entry, ...patch } : entry))
    return { graph: { ...graph, edges } }
  }

  // remove_edge
  const edge = findEdge(graph, op.id)
  if (edge === undefined) return { refusal: locked(kind, op.id, 'no such edge.') }
  if (active && edge.id === arrival) {
    return { refusal: locked(kind, op.id, 'the run arrived on that edge and it cannot be removed mid-run.') }
  }
  return { graph: { ...graph, edges: graph.edges.filter((entry) => entry.id !== edge.id) } }
}

/**
 * Apply `1..40` ops in order. Each op is validated on the graph the previous
 * ones produced, so an op that is legal alone but illegal after its
 * predecessor is refused at that predecessor's shape.
 */
export function applyOps(graph, ops, options = {}) {
  if (!Array.isArray(ops) || ops.length === 0) {
    return { refusal: refusal('PLAN_GRAPH_INVALID', { problems: [{ path: '/ops', code: 'missing', detail: 'ops is required' }] }) }
  }
  if (ops.length > MAX_OPS) {
    return {
      refusal: refusal('PLAN_GRAPH_INVALID', {
        problems: [{ path: '/ops', code: 'length', detail: `ops is ${ops.length} entries; the limit is ${MAX_OPS}` }],
      }),
    }
  }
  let current = { ...graph }
  for (let index = 0; index < ops.length; index += 1) {
    const applied = applyOneOp(current, ops[index], options)
    if (applied.refusal !== undefined) return { refusal: applied.refusal, applied: index }
    current = applied.graph
    const checked = validateGraph(
      {
        id: current.id,
        title: current.title,
        nodes: current.nodes,
        edges: current.edges,
        ...(current.meta === undefined || current.meta === null ? {} : { meta: current.meta }),
      },
      { maxNodes: options.maxNodes, maxEdges: options.maxEdges, workspaceRoot: options.workspaceRoot },
    )
    if (checked.problems.length > 0) {
      return {
        refusal: refusal('PLAN_GRAPH_INVALID', {
          problems: checked.problems.map((problem) => ({ ...problem, path: `/ops/${index}${problem.path}` })),
        }),
        applied: index,
      }
    }
    current = {
      ...current,
      nodes: checked.graph.nodes,
      edges: checked.graph.edges,
      ...(checked.graph.meta === undefined ? {} : { meta: checked.graph.meta }),
    }
  }
  return { graph: current, applied: ops.length }
}
