// Graphy Planner v2 — document model, helpers and validation.
// Pure data + pure functions: no filesystem, no Cordis, no I/O.

export const VERSION = 2

export const LIMITS = Object.freeze({
  maxGoals: 40,
  maxFlowsPerGoal: 12,
  maxItemsPerFlow: 60,
  maxItemsPerList: 60,
  maxLoopDepth: 3,
  maxConditions: 12,
  maxIterationsCeiling: 20,
  maxTitle: 120,
  maxIntent: 4000,
  maxInstruction: 4000,
  maxNote: 2000,
  maxAcceptance: 500,
  maxConditionText: 500,
  maxReason: 1000,
  maxTools: 30,
  maxToolName: 80,
  maxOps: 40,
  revisionHistory: 20,
})

export const DEFAULT_MAX_ITERATIONS = 10
export const ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/

export const STAGES = Object.freeze(['planned', 'active', 'verify', 'achieved', 'blocked', 'dropped'])
export const TERMINAL_STAGES = Object.freeze(['achieved', 'dropped'])
export const FLOW_STATUSES = Object.freeze(['idle', 'active', 'succeeded', 'failed', 'abandoned'])
export const STEP_KINDS = Object.freeze(['task', 'check', 'human'])
export const CONDITION_KINDS = Object.freeze(['check', 'predicate', 'human'])
export const RUN_STATUSES = Object.freeze(['draft', 'active', 'done'])

export function clone(value) {
  return structuredClone(value)
}

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function nowIso(now) {
  if (now === undefined || now === null) return new Date().toISOString()
  const date = now instanceof Date ? now : new Date(now)
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString()
}

export function isTerminal(stage) {
  return TERMINAL_STAGES.includes(stage)
}

export function isTerminalGoal(goal) {
  return isTerminal(goal.stage)
}

export function goalById(doc, id) {
  return doc.goals.find((goal) => goal.id === id)
}

export function flowById(goal, id) {
  return goal.flows.find((flow) => flow.id === id)
}

export function childrenOf(doc, goalId) {
  return doc.goals.filter((goal) => goal.parent === goalId)
}

export function childrenSettled(doc, goalId) {
  return childrenOf(doc, goalId).every((goal) => isTerminal(goal.stage))
}

export function acceptKey(goalId, index) {
  return `accept:${goalId}:${index}`
}

export function untilKey(goalId, flowId, loopId, index) {
  return `until:${goalId}:${flowId}:${loopId}:${index}`
}

// ---------------------------------------------------------------------------
// Item tree helpers

/** Depth-first search by id inside one item list. Returns {item, path, list, index, parentPath}. */
export function findItem(items, id, prefix = []) {
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    const path = [...prefix, item.id]
    if (item.id === id) return { item, path, list: items, index, parentPath: prefix }
    if (item.type === 'loop') {
      const found = findItem(item.items, id, path)
      if (found) return found
    }
  }
  return null
}

/** The item list that lives at a loop-id path ([] = the flow's top list). */
export function listAt(items, loopIdPath) {
  let list = items
  for (const id of loopIdPath) {
    const loop = list.find((item) => item.id === id)
    if (!loop || loop.type !== 'loop') return null
    list = loop.items
  }
  return list
}

/** Resolve a cursor (id path) to its final item; null when the path does not resolve. */
export function resolveCursor(items, cursor) {
  if (!Array.isArray(cursor) || cursor.length === 0) return null
  let list = items
  let item = null
  for (let k = 0; k < cursor.length; k += 1) {
    if (!Array.isArray(list)) return null
    item = list.find((entry) => entry.id === cursor[k])
    if (!item) return null
    const last = k === cursor.length - 1
    if (last) return item
    if (item.type !== 'loop') return null
    list = item.items
  }
  return item
}

/** Ancestor loop ids of a cursor path (all but the final step id). */
export function cursorLoopPath(cursor) {
  return Array.isArray(cursor) ? cursor.slice(0, -1) : []
}

export function walkItems(items, visit, ancestors = []) {
  for (const item of items) {
    visit(item, ancestors)
    if (item.type === 'loop') walkItems(item.items, visit, [...ancestors, item.id])
  }
}

export function collectSteps(items, out = []) {
  walkItems(items, (item) => {
    if (item.type === 'step') out.push(item)
  })
  return out
}

export function collectLoops(items, out = [], path = []) {
  for (const item of items) {
    if (item.type === 'loop') {
      const loopPath = [...path, item.id]
      out.push({ loop: item, path: loopPath, depth: loopPath.length })
      collectLoops(item.items, out, loopPath)
    }
  }
  return out
}

export function maxIterationsOf(loop) {
  return Number.isSafeInteger(loop.maxIterations) ? loop.maxIterations : DEFAULT_MAX_ITERATIONS
}

/** Count steps in a flow (loops included). */
export function countSteps(items) {
  return collectSteps(items).length
}

// ---------------------------------------------------------------------------
// Validation

function checkKeys(raw, allowed, path, push) {
  for (const key of Object.keys(raw)) {
    if (!allowed.includes(key)) push(`${path}.${key}`, `unknown field "${key}" (allowed: ${allowed.join(', ')})`)
  }
}

function normString(value, path, push, label, { required = true, max = LIMITS.maxTitle, min = 1 } = {}) {
  if (value === undefined || value === null) {
    if (required) push(path, `${label} is required`)
    return undefined
  }
  if (typeof value !== 'string') {
    push(path, `${label} must be a string`)
    return undefined
  }
  const text = value.trim()
  if (text.length < min) {
    push(path, required ? `${label} is required` : `${label} must not be blank`)
    return undefined
  }
  if (text.length > max) push(path, `${label} must be at most ${max} characters`)
  return text
}

function normId(value, path, push, used, prefix, { required = false, seen = null } = {}) {
  if (value === undefined || value === null) {
    if (required) {
      push(path, 'id is required')
      return undefined
    }
    let n = 1
    while (used.has(`${prefix}${n}`)) n += 1
    const id = `${prefix}${n}`
    used.add(id)
    if (seen) seen.add(id)
    return id
  }
  if (typeof value !== 'string' || !ID_RE.test(value)) {
    push(path, `id must match ${ID_RE} (a letter, then letters/digits/_/-, at most 32 characters)`)
    return undefined
  }
  // `used` is pre-seeded with every explicitly declared id in the same scope so
  // that auto-allocated ids never collide; duplicates are judged on `seen`,
  // the ids actually accepted so far.
  const taken = seen ? seen.has(value) : used.has(value)
  if (taken) {
    push(path, `duplicate id "${value}" in this scope`)
    return undefined
  }
  used.add(value)
  if (seen) seen.add(value)
  return value
}

function normTools(value, path, push) {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) {
    push(path, 'tools must be an array of tool names (or omitted for no allowlist)')
    return undefined
  }
  if (value.length > LIMITS.maxTools) push(path, `tools may list at most ${LIMITS.maxTools} names`)
  const out = []
  for (let i = 0; i < value.length; i += 1) {
    const name = value[i]
    if (typeof name !== 'string' || name.trim().length === 0) {
      push(`${path}[${i}]`, 'tool name must be a non-empty string')
      continue
    }
    const trimmed = name.trim()
    if (trimmed.length > LIMITS.maxToolName) push(`${path}[${i}]`, `tool name must be at most ${LIMITS.maxToolName} characters`)
    if (!out.includes(trimmed)) out.push(trimmed)
  }
  return out
}

function normConditions(raw, path, push, label, { required = false } = {}) {
  if (raw === undefined || raw === null) {
    if (required) push(path, `${label} needs at least one condition`)
    return []
  }
  if (!Array.isArray(raw)) {
    push(path, `${label} must be an array of conditions`)
    return []
  }
  if (raw.length === 0) {
    if (required) push(path, `${label} needs at least one condition`)
    return []
  }
  if (raw.length > LIMITS.maxConditions) push(path, `${label} may hold at most ${LIMITS.maxConditions} conditions`)
  const out = []
  raw.forEach((entry, index) => {
    const p = `${path}[${index}]`
    if (!isPlainObject(entry)) {
      push(p, 'condition must be an object')
      return
    }
    checkKeys(entry, ['kind', 'text', 'ref'], p, push)
    if (!CONDITION_KINDS.includes(entry.kind)) push(`${p}.kind`, `kind must be one of: ${CONDITION_KINDS.join(', ')}`)
    const text = normString(entry.text, `${p}.text`, push, 'condition text', { max: LIMITS.maxConditionText })
    let ref
    if (entry.ref !== undefined && entry.ref !== null) {
      if (typeof entry.ref !== 'string' || entry.ref.trim().length === 0) push(`${p}.ref`, 'ref must be a step id')
      else ref = entry.ref.trim()
      if (entry.kind !== 'check') push(`${p}.ref`, 'ref is only allowed on a check condition')
    }
    if (text === undefined || !CONDITION_KINDS.includes(entry.kind)) return
    out.push(ref ? { kind: entry.kind, text, ref } : { kind: entry.kind, text })
  })
  return out
}

function scanItemIds(rawItems, used) {
  if (!Array.isArray(rawItems)) return
  for (const raw of rawItems) {
    if (!isPlainObject(raw)) continue
    if (typeof raw.id === 'string' && ID_RE.test(raw.id)) used.add(raw.id)
    if (Array.isArray(raw.items)) scanItemIds(raw.items, used)
  }
}

function buildItems(rawItems, path, push, used, depth, mode, seen) {
  if (!Array.isArray(rawItems)) {
    push(path, 'items must be an array')
    return []
  }
  if (rawItems.length === 0) push(path, 'items needs at least one step')
  if (rawItems.length > LIMITS.maxItemsPerList) push(path, `a list may hold at most ${LIMITS.maxItemsPerList} items`)
  const out = []
  rawItems.forEach((raw, index) => {
    const p = `${path}[${index}]`
    if (!isPlainObject(raw)) {
      push(p, 'item must be an object')
      return
    }
    const declared = raw.type
    if (declared !== undefined && declared !== 'step' && declared !== 'loop') {
      push(`${p}.type`, 'type must be "step" or "loop"')
    }
    const isLoop = declared === 'loop' || (declared === undefined && (raw.items !== undefined || raw.until !== undefined))
    if (isLoop) {
      checkKeys(raw, ['type', 'id', 'title', 'items', 'until', 'maxIterations'], p, push)
      if (depth + 1 > LIMITS.maxLoopDepth) push(p, `loops may nest at most ${LIMITS.maxLoopDepth} deep`)
      const id = normId(raw.id, `${p}.id`, push, used, 'l', { required: mode === 'persisted', seen })
      const title =
        raw.title === undefined || raw.title === null
          ? 'Loop'
          : normString(raw.title, `${p}.title`, push, 'loop title', { max: LIMITS.maxTitle })
      const items = buildItems(raw.items, `${p}.items`, push, used, depth + 1, mode, seen)
      let until = []
      if (raw.until === undefined) push(`${p}.until`, 'until is required (at least one condition)')
      else until = normConditions(raw.until, `${p}.until`, push, 'until', { required: true })
      let maxIterations = DEFAULT_MAX_ITERATIONS
      if (raw.maxIterations !== undefined && raw.maxIterations !== null) {
        if (!Number.isSafeInteger(raw.maxIterations) || raw.maxIterations < 1 || raw.maxIterations > LIMITS.maxIterationsCeiling) {
          push(`${p}.maxIterations`, `maxIterations must be an integer from 1 to ${LIMITS.maxIterationsCeiling}`)
        } else maxIterations = raw.maxIterations
      }
      if (id === undefined) return
      const loop = { type: 'loop', id, title: title ?? 'Loop' }
      loop.items = items
      loop.until = until
      loop.maxIterations = maxIterations
      out.push(loop)
      return
    }
    checkKeys(raw, ['type', 'id', 'kind', 'title', 'instruction', 'acceptance', 'tools', 'note'], p, push)
    const id = normId(raw.id, `${p}.id`, push, used, 's', { required: mode === 'persisted', seen })
    if (!STEP_KINDS.includes(raw.kind)) push(`${p}.kind`, `kind must be one of: ${STEP_KINDS.join(', ')}`)
    const title = normString(raw.title, `${p}.title`, push, 'step title', { max: LIMITS.maxTitle })
    const instruction =
      raw.instruction === undefined || raw.instruction === null
        ? undefined
        : normString(raw.instruction, `${p}.instruction`, push, 'instruction', { required: false, max: LIMITS.maxInstruction })
    const note =
      raw.note === undefined || raw.note === null
        ? undefined
        : normString(raw.note, `${p}.note`, push, 'note', { required: false, max: LIMITS.maxNote })
    const acceptance =
      raw.acceptance === undefined || raw.acceptance === null
        ? undefined
        : normString(raw.acceptance, `${p}.acceptance`, push, 'acceptance', { required: false, max: LIMITS.maxAcceptance })
    const tools = normTools(raw.tools, `${p}.tools`, push)
    if (id === undefined || title === undefined || !STEP_KINDS.includes(raw.kind)) return
    const step = { type: 'step', id, kind: raw.kind, title }
    if (instruction !== undefined) step.instruction = instruction
    if (acceptance !== undefined) step.acceptance = acceptance
    if (tools !== undefined) step.tools = tools
    if (note !== undefined) step.note = note
    out.push(step)
  })
  return out
}

function normResultMap(raw, path, push, stepsById, loopsById) {
  const results = {}
  if (raw === undefined || raw === null) return results
  if (!isPlainObject(raw)) {
    push(path, 'results must be an object keyed by step id')
    return results
  }
  for (const [key, value] of Object.entries(raw)) {
    const p = `${path}.${key}`
    const step = stepsById.get(key)
    if (!step) {
      push(p, 'results may only be keyed by a step id of this flow')
      continue
    }
    if (!isPlainObject(value)) {
      push(p, 'result must be an object')
      continue
    }
    checkKeys(value, ['outcome', 'evidence', 'justification', 'at'], p, push)
    if (value.outcome !== 'pass' && value.outcome !== 'fail') push(`${p}.outcome`, 'outcome must be "pass" or "fail"')
    if (value.evidence !== undefined && typeof value.evidence !== 'string') push(`${p}.evidence`, 'evidence must be a string')
    if (value.justification !== undefined && typeof value.justification !== 'string') push(`${p}.justification`, 'justification must be a string')
    if (value.at !== undefined && typeof value.at !== 'string') push(`${p}.at`, 'at must be an ISO string')
    const result = { outcome: value.outcome }
    if (typeof value.evidence === 'string' && value.evidence.trim().length > 0) result.evidence = value.evidence.trim()
    if (typeof value.justification === 'string' && value.justification.trim().length > 0) result.justification = value.justification.trim()
    if (typeof value.at === 'string') result.at = value.at
    results[key] = result
  }
  void loopsById
  return results
}

function normIterations(raw, path, push, loopsById) {
  const iterations = {}
  if (raw === undefined || raw === null) return iterations
  if (!isPlainObject(raw)) {
    push(path, 'iterations must be an object keyed by loop id')
    return iterations
  }
  for (const [key, value] of Object.entries(raw)) {
    const p = `${path}.${key}`
    const entry = loopsById.get(key)
    if (!entry) {
      push(p, 'iterations may only be keyed by a loop id of this flow')
      continue
    }
    if (!Number.isSafeInteger(value) || value < 1 || value > maxIterationsOf(entry.loop)) {
      push(p, `iterations must be an integer from 1 to ${maxIterationsOf(entry.loop)} (the loop maxIterations)`)
      continue
    }
    iterations[key] = value
  }
  return iterations
}

function buildFlow(raw, path, push, usedFlowIds, mode, seenFlowIds) {
  if (!isPlainObject(raw)) {
    push(path, 'flow must be an object')
    return null
  }
  const allowed = ['id', 'title', 'items', 'status', 'cursor', 'iterations', 'results', 'releases', 'failure']
  checkKeys(raw, allowed, path, push)
  const id = normId(raw.id, `${path}.id`, push, usedFlowIds, 'f', { required: mode === 'persisted', seen: seenFlowIds })
  const title = normString(raw.title, `${path}.title`, push, 'flow title', { max: LIMITS.maxTitle })
  const usedItems = new Set()
  scanItemIds(raw.items, usedItems)
  const items = buildItems(raw.items, `${path}.items`, push, usedItems, 0, mode, new Set())
  if (id === undefined || title === undefined) return null

  const stepsById = new Map()
  walkItems(items, (item) => {
    if (item.type === 'step') stepsById.set(item.id, item)
  })
  const loopsById = new Map()
  for (const entry of collectLoops(items)) loopsById.set(entry.loop.id, entry)

  const flow = { id, title }
  if (mode === 'submit') {
    flow.status = 'idle'
    flow.cursor = null
    flow.iterations = {}
    flow.results = {}
    flow.releases = []
    flow.items = items
    return flow
  }

  if (!FLOW_STATUSES.includes(raw.status)) push(`${path}.status`, `status must be one of: ${FLOW_STATUSES.join(', ')}`)
  const status = raw.status
  flow.status = status
  let cursor = null
  if (status === 'active') {
    if (!Array.isArray(raw.cursor) || raw.cursor.length === 0 || raw.cursor.some((id) => typeof id !== 'string')) {
      push(`${path}.cursor`, 'an active flow needs a cursor: an id path ending at its current step')
    } else {
      const resolved = resolveCursor(items, raw.cursor)
      if (!resolved || resolved.type !== 'step') push(`${path}.cursor`, 'cursor must be an id path through loops ending at a step of this flow')
      else cursor = [...raw.cursor]
    }
  } else if (raw.cursor !== null && raw.cursor !== undefined) {
    push(`${path}.cursor`, 'cursor must be null unless the flow is active')
  }
  flow.cursor = cursor
  flow.iterations = normIterations(raw.iterations, `${path}.iterations`, push, loopsById)
  flow.results = normResultMap(raw.results, `${path}.results`, push, stepsById, loopsById)
  const releases = []
  if (raw.releases !== undefined && raw.releases !== null) {
    if (!Array.isArray(raw.releases)) push(`${path}.releases`, 'releases must be an array of human step ids')
    else {
      raw.releases.forEach((stepId, index) => {
        const step = typeof stepId === 'string' ? stepsById.get(stepId) : undefined
        if (!step || step.kind !== 'human') {
          push(`${path}.releases[${index}]`, 'releases may only name a human step of this flow')
        } else if (!releases.includes(stepId)) releases.push(stepId)
      })
    }
  }
  flow.releases = releases
  if (raw.failure !== undefined && raw.failure !== null) {
    if (typeof raw.failure !== 'string' || raw.failure.trim().length === 0) push(`${path}.failure`, 'failure must be a non-empty string')
    else if (status !== 'failed') push(`${path}.failure`, 'failure is only kept on a failed flow')
    else flow.failure = raw.failure.trim()
  }
  flow.items = items
  return flow
}

function buildGoal(raw, path, push, usedGoalIds, mode, seenGoalIds) {
  if (!isPlainObject(raw)) {
    push(path, 'goal must be an object')
    return null
  }
  const allowed = ['id', 'title', 'parent', 'intent', 'accept', 'flows']
  if (mode === 'persisted') allowed.push('stage', 'blockReason', 'dropReason')
  checkKeys(raw, allowed, path, push)
  const id = normId(raw.id, `${path}.id`, push, usedGoalIds, 'g', { required: mode === 'persisted', seen: seenGoalIds })
  const title = normString(raw.title, `${path}.title`, push, 'goal title', { max: LIMITS.maxTitle })
  let intent
  if (raw.intent !== undefined && raw.intent !== null) {
    if (typeof raw.intent !== 'string') push(`${path}.intent`, 'intent must be a string')
    else {
      const trimmed = raw.intent.trim()
      if (trimmed.length > LIMITS.maxIntent) push(`${path}.intent`, `intent must be at most ${LIMITS.maxIntent} characters`)
      if (trimmed.length > 0) intent = trimmed
    }
  }
  let parent = null
  if (raw.parent !== undefined && raw.parent !== null && raw.parent !== '') {
    if (typeof raw.parent !== 'string' || !ID_RE.test(raw.parent)) push(`${path}.parent`, 'parent must be a goal id')
    else parent = raw.parent
  } else if (raw.parent === '') push(`${path}.parent`, 'parent must be a goal id or null')
  const accept = normConditions(raw.accept, `${path}.accept`, push, 'accept')

  if (!Array.isArray(raw.flows)) {
    push(`${path}.flows`, 'flows must be an array with at least one flow')
    return null
  }
  if (raw.flows.length === 0) push(`${path}.flows`, 'a goal needs at least one flow')
  if (raw.flows.length > LIMITS.maxFlowsPerGoal) push(`${path}.flows`, `a goal may hold at most ${LIMITS.maxFlowsPerGoal} flows`)
  const usedFlowIds = new Set()
  for (const f of raw.flows) if (isPlainObject(f) && typeof f.id === 'string' && ID_RE.test(f.id)) usedFlowIds.add(f.id)
  const seenFlowIds = new Set()
  const flows = []
  raw.flows.forEach((entry, index) => {
    const flow = buildFlow(entry, `${path}.flows[${index}]`, push, usedFlowIds, mode, seenFlowIds)
    if (flow) flows.push(flow)
  })

  if (id === undefined || title === undefined) return null
  const goal = { id, title, parent }
  if (intent !== undefined) goal.intent = intent

  if (mode === 'submit') {
    goal.stage = 'planned'
    goal.accept = accept
    goal.flows = flows
    return goal
  }

  if (!STAGES.includes(raw.stage)) push(`${path}.stage`, `stage must be one of: ${STAGES.join(', ')}`)
  goal.stage = raw.stage
  if (raw.blockReason !== undefined && raw.blockReason !== null) {
    if (typeof raw.blockReason !== 'string' || raw.blockReason.trim().length === 0) push(`${path}.blockReason`, 'blockReason must be a non-empty string')
    else if (raw.blockReason.length > LIMITS.maxReason) push(`${path}.blockReason`, `blockReason must be at most ${LIMITS.maxReason} characters`)
    else goal.blockReason = raw.blockReason.trim()
  }
  if (raw.dropReason !== undefined && raw.dropReason !== null) {
    if (typeof raw.dropReason !== 'string' || raw.dropReason.trim().length === 0) push(`${path}.dropReason`, 'dropReason must be a non-empty string')
    else if (raw.dropReason.length > LIMITS.maxReason) push(`${path}.dropReason`, `dropReason must be at most ${LIMITS.maxReason} characters`)
    else goal.dropReason = raw.dropReason.trim()
  }
  if (goal.stage === 'blocked' && goal.blockReason === undefined) push(`${path}.blockReason`, 'a blocked goal needs a blockReason')
  if (goal.dropReason !== undefined && goal.stage !== 'dropped') push(`${path}.dropReason`, 'dropReason is only kept on a dropped goal')
  if (goal.blockReason !== undefined && goal.stage !== 'blocked') push(`${path}.blockReason`, 'blockReason is only kept on a blocked goal')
  goal.accept = accept
  goal.flows = flows
  return goal
}

/** Semantic checks that need the whole document: parents, check refs, runtime consistency. */
function checkSemantics(doc, push) {
  const byId = new Map(doc.goals.map((goal) => [goal.id, goal]))

  // parents -----------------------------------------------------------------
  for (const goal of doc.goals) {
    if (goal.parent === null || goal.parent === undefined) continue
    if (goal.parent === goal.id) {
      push(`goals.${goal.id}.parent`, 'a goal cannot be its own parent')
      continue
    }
    if (!byId.has(goal.parent)) {
      push(`goals.${goal.id}.parent`, `parent "${goal.parent}" is not a goal of this plan`)
      continue
    }
    const seen = new Set([goal.id])
    let cursor = byId.get(goal.parent)
    while (cursor) {
      if (seen.has(cursor.id)) {
        push(`goals.${goal.id}.parent`, 'parent links form a cycle')
        break
      }
      seen.add(cursor.id)
      cursor = cursor.parent ? byId.get(cursor.parent) : undefined
    }
  }

  // check references ----------------------------------------------------------
  for (const goal of doc.goals) {
    const flowSteps = new Map() // stepId -> {kind, flowId}
    goal.flows.forEach((flow) => {
      walkItems(flow.items, (item) => {
        if (item.type === 'step') flowSteps.set(item.id, { kind: item.kind, flowId: flow.id })
      })
    })
    goal.accept.forEach((cond, index) => {
      if (cond.kind !== 'check' || cond.ref === undefined) return
      const step = flowSteps.get(cond.ref)
      if (!step || step.kind !== 'check') {
        push(`goals.${goal.id}.accept[${index}].ref`, `check ref "${cond.ref}" must name a check step of this goal's flows`)
      }
    })
    for (const flow of goal.flows) {
      for (const entry of collectLoops(flow.items)) {
        const loop = entry.loop
        const inside = new Map()
        walkItems(loop.items, (item) => {
          if (item.type === 'step') inside.set(item.id, item.kind)
        })
        loop.until.forEach((cond, index) => {
          if (cond.kind !== 'check') return
          if (cond.ref === undefined) {
            push(`goals.${goal.id}.flows.${flow.id}.${loop.id}.until[${index}].ref`, 'a check condition in until needs ref: a check step inside this loop body')
            return
          }
          if (inside.get(cond.ref) !== 'check') {
            push(`goals.${goal.id}.flows.${flow.id}.${loop.id}.until[${index}].ref`, `check ref "${cond.ref}" must name a check step inside this loop body`)
          }
        })
      }
    }
  }

  // runtime consistency -------------------------------------------------------
  const run = doc.run
  let terminalCount = 0
  for (const goal of doc.goals) {
    if (isTerminal(goal.stage)) terminalCount += 1
    for (const flow of goal.flows) {
      if (flow.status === 'active' && flow.cursor === null) {
        push(`goals.${goal.id}.flows.${flow.id}.cursor`, 'an active flow needs a cursor')
      }
    }
  }
  if (run.status === 'draft') {
    if (run.focus !== null) push('run.focus', 'a draft cannot have a focus')
  } else if (run.status === 'done') {
    if (run.focus !== null) push('run.focus', 'a finished run cannot have a focus')
    if (terminalCount !== doc.goals.length) push('run.status', 'a run is done only when every goal is achieved or dropped')
  } else if (run.status === 'active') {
    if (terminalCount === doc.goals.length) push('run.status', 'an active run must have at least one unfinished goal')
    if (run.focus !== null) {
      const goal = byId.get(run.focus.goalId)
      if (!goal) push('run.focus.goalId', 'focus names a goal that does not exist')
      else {
        if (isTerminal(goal.stage)) push('run.focus.goalId', 'focus cannot sit on an achieved or dropped goal')
        const flow = goal.flows.find((entry) => entry.id === run.focus.flowId)
        if (!flow) push('run.focus.flowId', 'focus names a flow that does not exist on that goal')
        else if (flow.status !== 'active') push('run.focus.flowId', 'focus must name an active flow')
        else {
          const step = resolveCursor(flow.items, flow.cursor)
          if (!step || step.type !== 'step') push('run.focus.flowId', 'the focused flow cursor must resolve to a step')
        }
      }
    }
  }
}

/**
 * Validate a complete persisted document. Returns {ok, issues}. Does not mutate.
 */
export function validateDoc(doc) {
  const issues = []
  const push = (path, message) => issues.push({ path, message })
  if (!isPlainObject(doc)) return { ok: false, issues: [{ path: '', message: 'document must be an object' }] }
  checkKeys(doc, ['id', 'version', 'revision', 'title', 'meta', 'createdAt', 'updatedAt', 'goals', 'run'], '', push)
  if (typeof doc.id !== 'string' || !ID_RE.test(doc.id)) push('id', `id must match ${ID_RE}`)
  if (doc.version !== VERSION) push('version', `version must be ${VERSION}`)
  if (!Number.isSafeInteger(doc.revision) || doc.revision < 1) push('revision', 'revision must be a positive integer')
  if (typeof doc.title !== 'string' || doc.title.trim().length === 0 || doc.title.length > LIMITS.maxTitle) push('title', `title must be 1..${LIMITS.maxTitle} characters`)
  if (typeof doc.createdAt !== 'string') push('createdAt', 'createdAt must be an ISO string')
  if (typeof doc.updatedAt !== 'string') push('updatedAt', 'updatedAt must be an ISO string')
  if (doc.meta !== undefined) {
    if (!isPlainObject(doc.meta)) push('meta', 'meta must be an object')
    else {
      checkKeys(doc.meta, ['description', 'enforcement'], 'meta', push)
      if (doc.meta.description !== undefined && typeof doc.meta.description !== 'string') push('meta.description', 'description must be a string')
      if (doc.meta.enforcement !== undefined && doc.meta.enforcement !== 'enforce' && doc.meta.enforcement !== 'advisory') {
        push('meta.enforcement', 'enforcement must be "enforce" or "advisory"')
      }
    }
  }

  const usedGoalIds = new Set()
  if (!Array.isArray(doc.goals)) {
    push('goals', 'goals must be an array')
    return { ok: false, issues }
  }
  if (doc.goals.length === 0) push('goals', 'a plan needs at least one goal')
  if (doc.goals.length > LIMITS.maxGoals) push('goals', `a plan may hold at most ${LIMITS.maxGoals} goals`)
  for (const raw of doc.goals) if (isPlainObject(raw) && typeof raw.id === 'string' && ID_RE.test(raw.id)) usedGoalIds.add(raw.id)
  const seenGoalIds = new Set()
  const goals = []
  doc.goals.forEach((raw, index) => {
    const goal = buildGoal(raw, `goals[${index}]`, push, usedGoalIds, 'persisted', seenGoalIds)
    if (goal) goals.push(goal)
  })

  if (!isPlainObject(doc.run)) push('run', 'run must be an object')
  else {
    const run = doc.run
    checkKeys(run, ['status', 'focus', 'seq', 'confirmations', 'judgements'], 'run', push)
    if (!RUN_STATUSES.includes(run.status)) push('run.status', `status must be one of: ${RUN_STATUSES.join(', ')}`)
    if (!Number.isSafeInteger(run.seq) || run.seq < 0) push('run.seq', 'seq must be a non-negative integer')
    if (run.focus !== null && run.focus !== undefined) {
      if (!isPlainObject(run.focus)) push('run.focus', 'focus must be null or {goalId, flowId}')
      else {
        checkKeys(run.focus, ['goalId', 'flowId'], 'run.focus', push)
        if (typeof run.focus.goalId !== 'string') push('run.focus.goalId', 'goalId must be a string')
        if (typeof run.focus.flowId !== 'string') push('run.focus.flowId', 'flowId must be a string')
      }
    } else if (run.focus === undefined) push('run.focus', 'focus must be null or {goalId, flowId}')
    if (!isPlainObject(run.confirmations)) push('run.confirmations', 'confirmations must be an object')
    else {
      for (const [key, value] of Object.entries(run.confirmations)) {
        if (value !== true) push(`run.confirmations.${key}`, 'confirmation values must be true')
      }
    }
    if (run.judgements !== undefined) {
      if (!Array.isArray(run.judgements)) push('run.judgements', 'judgements must be an array')
      else {
        run.judgements.forEach((entry, index) => {
          const p = `run.judgements[${index}]`
          if (!isPlainObject(entry)) {
            push(p, 'judgement must be an object')
            return
          }
          checkKeys(entry, ['goalId', 'flowId', 'loopId', 'index', 'text', 'at'], p, push)
          if (typeof entry.goalId !== 'string') push(`${p}.goalId`, 'goalId must be a string')
          if (entry.flowId !== null && typeof entry.flowId !== 'string') push(`${p}.flowId`, 'flowId must be a string or null')
          if (entry.loopId !== null && entry.loopId !== undefined && typeof entry.loopId !== 'string') push(`${p}.loopId`, 'loopId must be a string or null')
          if (!Number.isSafeInteger(entry.index) || entry.index < 0) push(`${p}.index`, 'index must be a non-negative integer')
          if (typeof entry.text !== 'string' || entry.text.length === 0) push(`${p}.text`, 'text must be a non-empty string')
          if (typeof entry.at !== 'string') push(`${p}.at`, 'at must be an ISO string')
        })
      }
    }
  }

  // Rebuild a normalized copy for cross-checks (runtime checks read goals/run).
  if (issues.length === 0) {
    const normalized = {
      ...doc,
      goals,
      run: { ...doc.run, focus: doc.run.focus ?? null, judgements: doc.run.judgements ?? [] },
    }
    checkSemantics(normalized, push)
    // achieved goals must have verified acceptance and settled children
    const byId = new Map(goals.map((goal) => [goal.id, goal]))
    for (const goal of goals) {
      if (goal.stage !== 'achieved') continue
      if (!goal.flows.some((flow) => flow.status === 'succeeded')) push(`goals.${goal.id}.stage`, 'an achieved goal needs a succeeded flow')
      for (const child of goals) {
        if (child.parent === goal.id && !isTerminal(child.stage)) push(`goals.${goal.id}.stage`, `child goal ${child.id} is not achieved or dropped`)
      }
      goal.accept.forEach((cond, index) => {
        if (cond.kind === 'human') {
          if (doc.run.confirmations[acceptKey(goal.id, index)] !== true) push(`goals.${goal.id}.accept[${index}]`, 'achieved goal has an unconfirmed human condition')
          return
        }
        if (cond.kind === 'predicate') {
          const recorded = (doc.run.judgements ?? []).some((j) => j.goalId === goal.id && j.flowId === null && j.index === index)
          if (!recorded) push(`goals.${goal.id}.accept[${index}]`, 'achieved goal has an unrecorded predicate condition')
          return
        }
        const flows = goal.flows
        if (cond.ref !== undefined) {
          if (!flows.some((flow) => flow.results[cond.ref]?.outcome === 'pass')) push(`goals.${goal.id}.accept[${index}]`, `achieved goal has no passed check "${cond.ref}"`)
        } else {
          let anyPass = false
          for (const flow of flows) {
            walkItems(flow.items, (item) => {
              if (item.type === 'step' && item.kind === 'check' && flow.results[item.id]?.outcome === 'pass') anyPass = true
            })
          }
          if (!anyPass) push(`goals.${goal.id}.accept[${index}]`, 'achieved goal has no passed check step')
        }
      })
      void byId
    }
  }
  return { ok: issues.length === 0, issues }
}

/**
 * Normalize a model-authored plan (submit payload) into a fresh draft document.
 * Ids are allocated, defaults filled; runtime always starts fresh.
 */
export function normalizeSubmitted(input, { existing = null, id = null, now } = {}) {
  const issues = []
  const push = (path, message) => issues.push({ path, message })
  if (!isPlainObject(input)) return { ok: false, issues: [{ path: '', message: 'plan must be an object with title and goals' }] }
  checkKeys(input, ['id', 'title', 'meta', 'goals'], '', push)
  const title = normString(input.title, 'title', push, 'plan title', { max: LIMITS.maxTitle })
  let meta
  if (input.meta !== undefined) {
    if (!isPlainObject(input.meta)) push('meta', 'meta must be an object')
    else {
      checkKeys(input.meta, ['description', 'enforcement'], 'meta', push)
      meta = {}
      if (input.meta.description !== undefined) {
        if (typeof input.meta.description !== 'string') push('meta.description', 'description must be a string')
        else meta.description = input.meta.description.trim()
      }
      if (input.meta.enforcement !== undefined) {
        if (input.meta.enforcement !== 'enforce' && input.meta.enforcement !== 'advisory') push('meta.enforcement', 'enforcement must be "enforce" or "advisory"')
        else meta.enforcement = input.meta.enforcement
      }
    }
  }
  if (!Array.isArray(input.goals)) {
    push('goals', 'goals must be an array with at least one goal')
    return { ok: false, issues }
  }
  if (input.goals.length === 0) push('goals', 'a plan needs at least one goal')
  if (input.goals.length > LIMITS.maxGoals) push('goals', `a plan may hold at most ${LIMITS.maxGoals} goals`)
  const usedGoalIds = new Set()
  for (const raw of input.goals) if (isPlainObject(raw) && typeof raw.id === 'string' && ID_RE.test(raw.id)) usedGoalIds.add(raw.id)
  const seenGoalIds = new Set()
  const goals = []
  input.goals.forEach((raw, index) => {
    const goal = buildGoal(raw, `goals[${index}]`, push, usedGoalIds, 'submit', seenGoalIds)
    if (goal) goals.push(goal)
  })

  const stamp = nowIso(now)
  const doc = {
    id: existing ? existing.id : id ?? input.id ?? 'untitled-plan',
    version: VERSION,
    revision: existing ? existing.revision + 1 : 1,
    title: title ?? 'Untitled plan',
    createdAt: existing ? existing.createdAt : stamp,
    updatedAt: stamp,
    goals,
    run: { status: 'draft', focus: null, seq: 0, confirmations: {}, judgements: [] },
  }
  if (meta !== undefined) doc.meta = meta
  if (typeof doc.id !== 'string' || !ID_RE.test(doc.id)) {
    issues.push({ path: 'id', message: 'plan id must be lowercase letters/digits/hyphen' })
    if (issues.length > 0) return { ok: false, issues }
    doc.id = 'untitled-plan'
  }
  if (issues.length === 0) {
    const checked = validateDoc(doc)
    if (!checked.ok) return { ok: false, issues: checked.issues }
  }
  if (issues.length > 0) return { ok: false, issues }
  return { ok: true, doc }
}

/** Errors from validateDoc rendered as one readable message. */
export function issuesMessage(issues, limit = 6) {
  const shown = issues.slice(0, limit).map((issue) => `${issue.path || '(root)'}: ${issue.message}`)
  const extra = issues.length > limit ? ` …and ${issues.length - limit} more` : ''
  return shown.join('; ') + extra
}
