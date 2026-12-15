// v1 → v2 goal-model conversion.
// v1: nodes + edges with arbitrary back edges and branches.
// v2: every walk from a start node to an end (or a back edge) becomes a flow;
//     a back edge wraps the repeated segment in a loop; branches become flows.

import { LIMITS, ID_RE, DEFAULT_MAX_ITERATIONS, nowIso } from './model.js'

function slugNodeId(raw, used) {
  let id = typeof raw === 'string' ? raw : 'node'
  if (!ID_RE.test(id)) {
    id = id.replace(/[^A-Za-z0-9_-]/g, '_')
    if (!/^[A-Za-z]/.test(id)) id = `n_${id}`
    id = id.slice(0, 32)
  }
  let candidate = id
  let n = 1
  while (used.has(candidate)) {
    n += 1
    candidate = `${id.slice(0, 28)}_${n}`
  }
  used.add(candidate)
  return candidate
}

function stepFromNode(node, id) {
  const kind = node.kind === 'check' || node.kind === 'human' ? node.kind : 'task'
  const step = { type: 'step', id, kind, title: typeof node.title === 'string' && node.title.trim() ? node.title.trim().slice(0, LIMITS.maxTitle) : id }
  const instruction = typeof node.instruction === 'string' && node.instruction.trim() ? node.instruction.trim().slice(0, LIMITS.maxInstruction) : ''
  if (instruction && instruction !== step.title) step.instruction = instruction
  if (Array.isArray(node.tools)) {
    const tools = []
    for (const tool of node.tools) {
      if (typeof tool === 'string' && tool.trim() && !tools.includes(tool.trim())) tools.push(tool.trim())
    }
    if (tools.length > 0) step.tools = tools
  }
  if (typeof node.note === 'string' && node.note.trim()) step.note = node.note.trim().slice(0, LIMITS.maxNote)
  return step
}

function conditionFromEdge(edge) {
  const cond = edge?.condition
  if (cond && typeof cond === 'object') {
    if (cond.tier === 'judged' && typeof cond.text === 'string' && cond.text.trim()) {
      return { kind: 'predicate', text: cond.text.trim().slice(0, LIMITS.maxConditionText) }
    }
    if (cond.tier === 'host') {
      const check = typeof cond.check === 'string' ? cond.check : 'condition'
      const path = typeof cond.path === 'string' ? cond.path : ''
      return { kind: 'predicate', text: `host condition (${edge.kind}): ${check}${path ? ` ${path}` : ''}`.slice(0, LIMITS.maxConditionText) }
    }
  }
  if (edge?.kind === 'predicate' && typeof edge.condition?.text === 'string' && edge.condition.text.trim()) {
    return { kind: 'predicate', text: edge.condition.text.trim().slice(0, LIMITS.maxConditionText) }
  }
  if (typeof edge?.label === 'string' && edge.label.trim()) return { kind: 'predicate', text: edge.label.trim().slice(0, LIMITS.maxConditionText) }
  return { kind: 'predicate', text: `edge ${edge?.from ?? '?'} → ${edge?.to ?? '?'} (${edge?.kind ?? 'back'}) fires`.slice(0, LIMITS.maxConditionText) }
}

/**
 * Convert a v1 graph document into a v2 draft. Deterministic. Returns
 * {ok:true, doc, omittedWalks} or {ok:false, reason}.
 */
export function convertV1(raw, { id, now } = {}) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.nodes)) return { ok: false, reason: 'v1 document has no nodes array' }
  const stamp = nowIso(now ?? raw.updatedAt ?? Date.now())
  const flows = []
  const omitted = { count: 0 }
  const nodeById = new Map()
  const usedIds = new Set()
  for (const node of raw.nodes) {
    if (!node || typeof node !== 'object' || typeof node.id !== 'string') return { ok: false, reason: 'v1 node without an id' }
    nodeById.set(node.id, node)
  }
  for (const node of raw.nodes) {
    const id2 = nodeById.get(node.id) ? slugNodeId(node.id, usedIds) : null
    if (id2) nodeById.get(node.id).__v2id = id2
  }
  const edges = (Array.isArray(raw.edges) ? raw.edges : []).filter(
    (edge) => edge && typeof edge.from === 'string' && typeof edge.to === 'string' && nodeById.has(edge.from) && nodeById.has(edge.to) && edge.from !== edge.to,
  )
  const outEdges = new Map()
  for (const edge of edges) {
    if (!outEdges.has(edge.from)) outEdges.set(edge.from, [])
    outEdges.get(edge.from).push(edge)
  }
  const inCount = new Map()
  for (const node of raw.nodes) inCount.set(node.id, 0)
  for (const edge of edges) inCount.set(edge.to, (inCount.get(edge.to) ?? 0) + 1)

  let loopCounter = 0
  function stepOf(nodeId) {
    const node = nodeById.get(nodeId)
    return stepFromNode(node, node.__v2id)
  }

  function emitFrom(startId) {
    const visited = new Set()
    const walk = (items, ids) => {
      if (flows.length >= LIMITS.maxFlowsPerGoal) {
        omitted.count += 1
        return
      }
      const current = ids[ids.length - 1]
      visited.add(current)
      const outgoing = outEdges.get(current) ?? []
      if (outgoing.length === 0) {
        flows.push(makeFlow(walkTitle(items, ids), items.map(cloneStep)))
        return
      }
      for (const edge of outgoing) {
        if (ids.includes(edge.to)) {
          // back edge → loop over the segment from the ancestor to the current node
          const k = ids.indexOf(edge.to)
          loopCounter += 1
          const loop = {
            type: 'loop',
            id: `l${loopCounter}`,
            title: `Repeat until ${conditionFromEdge(edge).text}`.slice(0, LIMITS.maxTitle),
            items: items.slice(k).map(cloneStep),
            until: [conditionFromEdge(edge)],
            maxIterations: DEFAULT_MAX_ITERATIONS,
          }
          flows.push(makeFlow(walkTitle(items.slice(0, k), ids.slice(0, k)), [...items.slice(0, k).map(cloneStep), loop]))
          continue
        }
        walk([...items, stepOf(edge.to)], [...ids, edge.to])
      }
    }
    walk([stepOf(startId)], [startId])
    return visited
  }

  function walkTitle(items, ids) {
    if (items.length === 0) return 'Path'
    const first = items[0]?.title ?? ids[0]
    const last = items[items.length - 1]?.title ?? ids[ids.length - 1]
    if (items.length === 1) return String(first).slice(0, LIMITS.maxTitle)
    return `${first} → ${last}`.slice(0, LIMITS.maxTitle)
  }

  function cloneStep(step) {
    return JSON.parse(JSON.stringify(step))
  }

  function makeFlow(title, items) {
    return {
      id: `f${flows.length + 1}`,
      title,
      items,
      status: 'idle',
      cursor: null,
      iterations: {},
      results: {},
      releases: [],
    }
  }

  // start nodes: in-degree 0 first, then any remaining node
  const starts = raw.nodes.filter((node) => (inCount.get(node.id) ?? 0) === 0)
  const covered = new Set()
  const orderedStarts = [...starts, ...raw.nodes.filter((node) => !starts.includes(node))]
  for (const node of orderedStarts) {
    if (flows.length >= LIMITS.maxFlowsPerGoal) break
    if (covered.has(node.id) && starts.includes(node)) continue
    if (covered.has(node.id)) continue
    const visited = emitFrom(node.id)
    for (const idv of visited) covered.add(idv)
  }
  if (flows.length === 0) {
    // no nodes: cannot happen for a valid v1 doc, but keep the conversion total
    return { ok: false, reason: 'v1 document has no walkable nodes' }
  }
  // cover components that were not reached from any start
  for (const node of raw.nodes) {
    if (flows.length >= LIMITS.maxFlowsPerGoal) {
      omitted.count += 1
      break
    }
    if (covered.has(node.id)) continue
    const visited = emitFrom(node.id)
    for (const idv of visited) covered.add(idv)
  }

  let goalTitle = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : 'Goal'
  goalTitle = goalTitle.slice(0, LIMITS.maxTitle)
  const goal = { id: 'g1', title: goalTitle, parent: null, stage: 'planned', accept: [], flows }
  if (typeof raw.meta?.description === 'string' && raw.meta.description.trim()) goal.intent = raw.meta.description.trim().slice(0, LIMITS.maxIntent)
  else if (typeof raw.title === 'string' && raw.title.trim() && raw.title.trim() !== goalTitle) goal.intent = raw.title.trim()

  const doc = {
    id: typeof id === 'string' && ID_RE.test(id) ? id : typeof raw.id === 'string' && ID_RE.test(raw.id) ? raw.id : 'untitled-plan',
    version: 2,
    revision: Number.isSafeInteger(raw.revision) && raw.revision >= 1 ? raw.revision : 1,
    title: `${goalTitle}`.slice(0, LIMITS.maxTitle),
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : stamp,
    updatedAt: stamp,
    meta: { description: 'Converted from Graphy Planner v1 (nodes + edges). Branches became flows, back edges became loops. Review the goal model before approving.' },
    goals: [goal],
    run: { status: 'draft', focus: null, seq: 0, confirmations: {}, judgements: [] },
  }
  return { ok: true, doc, omittedWalks: omitted.count }
}

void nowIso
