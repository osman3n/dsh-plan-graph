// Graphy Planner v2 — execution engine.
// Pure functions over a cloned document. Every mutation returns:
//   { ok: true, doc, message, ... }  or  { ok: false, code, message, details? }
// Nothing here touches the filesystem, Cordis, or a model provider.

import {
  LIMITS,
  clone,
  isPlainObject,
  nowIso,
  isTerminal,
  goalById,
  flowById,
  childrenOf,
  childrenSettled,
  acceptKey,
  untilKey,
  findItem,
  listAt,
  resolveCursor,
  walkItems,
  collectSteps,
  collectLoops,
  maxIterationsOf,
  normalizeSubmitted,
  validateDoc,
  issuesMessage,
  ID_RE,
  DEFAULT_MAX_ITERATIONS,
  STEP_KINDS,
  CONDITION_KINDS,
} from './model.js'

const EDIT_OPS = [
  'add_goal',
  'update_goal',
  'remove_goal',
  'add_flow',
  'update_flow',
  'remove_flow',
  'add_item',
  'update_item',
  'remove_item',
]

function fail(code, message, details) {
  const out = { ok: false, code, message }
  if (details !== undefined) out.details = details
  return out
}

function succeed(doc, message, extra = {}) {
  return { ok: true, doc, message, ...extra }
}

function trimText(value, max) {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (text.length === 0) return undefined
  return max && text.length > max ? text.slice(0, max) : text
}

function isDone(doc) {
  return doc.goals.every((goal) => isTerminal(goal.stage))
}

// ---------------------------------------------------------------------------
// Derived facts

export function activeFocus(doc) {
  const focus = doc?.run?.focus
  if (!focus) return null
  const goal = goalById(doc, focus.goalId)
  if (!goal) return null
  const flow = flowById(goal, focus.flowId)
  if (!flow || flow.status !== 'active' || !Array.isArray(flow.cursor)) return null
  const step = resolveCursor(flow.items, flow.cursor)
  if (!step || step.type !== 'step') return null
  return { goal, flow, step }
}

export function stepPosition(flow, step) {
  const steps = collectSteps(flow.items)
  const index = steps.findIndex((entry) => entry.id === step.id)
  return { index: index + 1, total: steps.length }
}

export function describeFocus(doc) {
  const focus = activeFocus(doc)
  if (!focus) return 'no focus'
  const pos = stepPosition(focus.flow, focus.step)
  return `${focus.goal.id}/${focus.flow.id} step ${pos.index}/${pos.total} "${focus.step.title}" (${focus.step.kind})`
}

/** Flows that plan_goal_focus may legally pick right now. */
export function focusableFlows(doc) {
  const out = []
  for (const goal of doc.goals) {
    if (isTerminal(goal.stage)) continue
    for (const flow of goal.flows) {
      if (['idle', 'failed', 'active'].includes(flow.status)) out.push({ goalId: goal.id, flowId: flow.id, status: flow.status, title: flow.title })
    }
  }
  return out
}

function focusableText(doc) {
  const list = focusableFlows(doc)
  if (list.length === 0) return 'none (every flow has succeeded, been abandoned, or its goal is terminal)'
  return list.map((entry) => `${entry.goalId}/${entry.flowId} (${entry.status}) "${entry.title}"`).join(', ')
}

function goalStageText(goal) {
  return `${goal.id} "${goal.title}" is ${goal.stage}`
}

function bump(doc, at) {
  doc.revision += 1
  doc.updatedAt = at
  doc.run.seq = (doc.run.seq ?? 0) + 1
}

function settleRun(doc) {
  if (doc.run.status === 'active' && isDone(doc)) {
    doc.run.status = 'done'
    doc.run.focus = null
    return true
  }
  return false
}

/** Extra sentence when the run just finished. */
function runTail(doc, finished) {
  if (finished || doc.run.status === 'done') return ' Every goal is achieved or dropped: the run is done.'
  return ''
}

// ---------------------------------------------------------------------------
// Submit / approve / discard

export function submitPlan(existing, input, { id, now } = {}) {
  if (existing && existing.run.status === 'active') {
    return fail('BUSY', `plan "${existing.id}" already has an active run; finish it or have the user drop goals before submitting a new plan`)
  }
  const normalized = normalizeSubmitted(input, { existing, id, now })
  if (!normalized.ok) {
    return fail('INVALID_MODEL', `the plan is invalid — ${issuesMessage(normalized.issues)}`, { issues: normalized.issues })
  }
  const doc = normalized.doc
  return succeed(
    doc,
    `Submitted "${doc.title}" (rev ${doc.revision}) as a draft with ${doc.goals.length} goal(s). The user approves it in the Goal board (Plan tab); nothing runs until then.`,
    { status: 'draft' },
  )
}

export function approvePlan(doc, { now } = {}) {
  if (!doc) return fail('NO_PLAN', 'no plan is attached to this session')
  if (doc.run.status !== 'draft') {
    return fail('ILLEGAL_TRANSITION', `plan "${doc.id}" is "${doc.run.status}"; only a draft can be approved`)
  }
  const valid = validateDoc(doc)
  if (!valid.ok) return fail('INVALID_MODEL', `plan "${doc.id}" is not a valid goal plan: ${issuesMessage(valid.issues)}`, { issues: valid.issues })
  const at = nowIso(now)
  doc.run.status = 'active'
  doc.run.focus = null
  bump(doc, at)
  return succeed(
    doc,
    `Approved "${doc.title}" (rev ${doc.revision}). Pick the first flow with plan_goal_focus — focusable now: ${focusableText(doc)}.`,
    { wake: true },
  )
}

export function discardDraft(doc, { now } = {}) {
  if (!doc) return fail('NO_PLAN', 'no plan is attached to this session')
  if (doc.run.status !== 'draft') {
    return fail('ILLEGAL_TRANSITION', `plan "${doc.id}" is "${doc.run.status}"; only a draft can be discarded`)
  }
  const at = nowIso(now)
  for (const goal of doc.goals) {
    goal.stage = 'dropped'
    delete goal.blockReason
    goal.dropReason = 'Draft discarded by the user.'
    for (const flow of goal.flows) {
      if (flow.status === 'idle' || flow.status === 'active') {
        flow.status = 'abandoned'
        flow.cursor = null
      }
    }
  }
  doc.run.status = 'done'
  doc.run.focus = null
  bump(doc, at)
  return succeed(doc, `The user discarded the draft "${doc.title}". Propose a revised plan with plan_goal_submit if needed.`, { wake: true })
}

// ---------------------------------------------------------------------------
// Focus

function pruneUntilConfirmations(doc, goalId, flowId) {
  const prefix = `until:${goalId}:${flowId}:`
  for (const key of Object.keys(doc.run.confirmations ?? {})) {
    if (key.startsWith(prefix)) delete doc.run.confirmations[key]
  }
}

function descendItem(item, basePath, iterations) {
  const path = [...basePath, item.id]
  if (item.type === 'step') return path
  iterations[item.id] = (iterations[item.id] ?? 0) + 1
  return descendItem(item.items[0], path, iterations)
}

function descendInto(items, basePath, iterations) {
  return descendItem(items[0], basePath, iterations)
}

function activateFlow(doc, goal, flow) {
  flow.status = 'active'
  flow.iterations = {}
  flow.results = {}
  flow.releases = []
  delete flow.failure
  flow.cursor = descendInto(flow.items, [], flow.iterations)
  pruneUntilConfirmations(doc, goal.id, flow.id)
}

export function focusPlan(doc, args = {}, { now } = {}) {
  if (!doc) return fail('NO_PLAN', 'no plan is attached to this session; propose one with plan_goal_submit first')
  if (doc.run.status === 'draft') return fail('NOT_APPROVED', 'the draft awaits user approval in the Goal board; nothing can be focused before that')
  if (doc.run.status === 'done') return fail('FINISHED', `plan "${doc.id}" is done (every goal achieved or dropped); focus is refused. Submit a new plan to run again.`)
  const { goalId, flowId } = args ?? {}
  if (typeof goalId !== 'string' || typeof flowId !== 'string') {
    return fail('INVALID_ARGUMENT', `goalId and flowId are required strings; focusable flows: ${focusableText(doc)}`)
  }
  const goal = goalById(doc, goalId)
  if (!goal) return fail('UNKNOWN_TARGET', `unknown goalId "${goalId}"; goals are: ${doc.goals.map((g) => g.id).join(', ')}`)
  if (isTerminal(goal.stage)) {
    return fail('ILLEGAL_TRANSITION', `goal ${goal.id} is ${goal.stage} (terminal); choose a flow of a planned/active/verify/blocked goal: ${focusableText(doc)}`)
  }
  const flow = flowById(goal, flowId)
  if (!flow) return fail('UNKNOWN_TARGET', `goal ${goal.id} has no flow "${flowId}"; its flows are: ${goal.flows.map((f) => f.id).join(', ')}`)
  if (flow.status === 'succeeded') {
    return fail('ILLEGAL_TRANSITION', `flow ${goal.id}/${flow.id} already succeeded; its goal is ${goal.stage}. ${goal.stage === 'verify' ? 'Check acceptance with plan_goal_stage achieved, or focus another idle flow.' : 'Pick another flow: ' + focusableText(doc)}`)
  }
  if (flow.status === 'abandoned') {
    return fail('ILLEGAL_TRANSITION', `flow ${goal.id}/${flow.id} was abandoned; focusable flows: ${focusableText(doc)}`)
  }
  const at = nowIso(now)
  const restarted = flow.status === 'failed'
  const activated = flow.status === 'idle' || restarted
  if (activated) activateFlow(doc, goal, flow)
  goal.stage = 'active'
  delete goal.blockReason
  doc.run.focus = { goalId: goal.id, flowId: flow.id }
  bump(doc, at)
  const step = resolveCursor(flow.items, flow.cursor)
  const pos = stepPosition(flow, step)
  const clause = restarted ? ' (restarted as a fresh attempt)' : activated ? ' (activated)' : ''
  const toolsNote = step.kind === 'task' || step.kind === 'check' ? '' : ''
  void toolsNote
  return succeed(
    doc,
    `Focus set to ${goal.id}/${flow.id}${clause} — step ${pos.index}/${pos.total} "${step.title}" (${step.kind}).${step.tools ? ` Tool allowlist: ${step.tools.length === 0 ? 'empty (no tools)' : step.tools.join(', ')}.` : ''}`,
  )
}

// ---------------------------------------------------------------------------
// Next

function failFlow(doc, goal, flow, reason) {
  flow.status = 'failed'
  flow.cursor = null
  flow.failure = trimText(reason, 600) ?? 'failed'
  if (doc.run.focus && doc.run.focus.goalId === goal.id && doc.run.focus.flowId === flow.id) doc.run.focus = null
  if (goal.stage === 'achieved') return
  if (goal.flows.some((entry) => entry.status === 'succeeded')) {
    goal.stage = 'verify'
    delete goal.blockReason
  } else if (goal.flows.some((entry) => entry.status === 'active')) {
    goal.stage = 'active'
    delete goal.blockReason
  } else if (goal.flows.some((entry) => entry.status === 'idle')) {
    goal.stage = 'planned'
    delete goal.blockReason
  } else {
    goal.stage = 'blocked'
    goal.blockReason = 'all flows failed'
  }
}

function evaluateUntil(doc, goal, flow, loop, justification) {
  let nonHumanHold = true
  const humanUnconfirmed = []
  const predicateIndexes = []
  loop.until.forEach((cond, index) => {
    if (cond.kind === 'human') {
      if (doc.run.confirmations[untilKey(goal.id, flow.id, loop.id, index)] !== true) humanUnconfirmed.push(index)
      return
    }
    if (cond.kind === 'check') {
      const result = flow.results[cond.ref]
      if (!result || result.outcome !== 'pass') nonHumanHold = false
      return
    }
    predicateIndexes.push(index)
    if (typeof justification !== 'string' || justification.trim().length === 0) nonHumanHold = false
  })
  if (nonHumanHold && humanUnconfirmed.length > 0) return { humanWaiting: true, humanUnconfirmed, predicateIndexes }
  const holds = nonHumanHold && humanUnconfirmed.length === 0
  if (holds) return { holds: true, predicateIndexes }
  return { holds: false, predicateIndexes }
}

function advanceAfterPass(doc, goal, flow, justification, at) {
  let path = flow.cursor.slice(0, -1)
  let lastId = flow.cursor[flow.cursor.length - 1]
  for (;;) {
    const list = listAt(flow.items, path)
    if (!list) throw new Error(`graphy planner: cursor ${JSON.stringify(flow.cursor)} left the document`)
    const index = list.findIndex((item) => item.id === lastId)
    if (index < 0) throw new Error(`graphy planner: cursor item ${lastId} is not in its list`)
    const next = list[index + 1]
    if (next) {
      flow.cursor = descendItem(next, path, flow.iterations)
      return { kind: 'moved', enteredLoop: next.type === 'loop' ? next : null }
    }
    if (path.length === 0) return { kind: 'flow_finished' }

    const loopPath = path.slice()
    const parentList = listAt(flow.items, loopPath.slice(0, -1))
    const loopItem = parentList.find((item) => item.id === loopPath[loopPath.length - 1])
    const ev = evaluateUntil(doc, goal, flow, loopItem, justification)
    if (ev.humanWaiting) {
      return { kind: 'human_wait', loopItem, humanUnconfirmed: ev.humanUnconfirmed }
    }
    if (ev.holds) {
      for (const index of ev.predicateIndexes) {
        doc.run.judgements.push({
          goalId: goal.id,
          flowId: flow.id,
          loopId: loopItem.id,
          index,
          text: justification.trim(),
          at,
        })
      }
      path = loopPath.slice(0, -1)
      lastId = loopPath[loopPath.length - 1]
      continue
    }
    const iteration = flow.iterations[loopItem.id] ?? 1
    const max = maxIterationsOf(loopItem)
    if (iteration >= max) return { kind: 'exhausted', loopItem, iteration, max }
    flow.iterations[loopItem.id] = iteration + 1
    flow.cursor = descendInto(loopItem.items, loopPath, flow.iterations)
    return { kind: 'looped', loopItem, iteration: iteration + 1, max }
  }
}

function humanUntilText(doc, goal, flow, loopItem, indexes) {
  return indexes
    .map((index) => `#${index} "${loopItem.until[index].text}" (loop ${loopItem.id})`)
    .join(', ')
}

export function nextPlan(doc, args = {}, { now } = {}) {
  if (!doc) return fail('NO_PLAN', 'no plan is attached to this session; propose one with plan_goal_submit first')
  if (doc.run.status === 'draft') return fail('NOT_APPROVED', 'the draft awaits user approval in the Goal board; nothing can advance before that')
  if (doc.run.status === 'done') return fail('FINISHED', `plan "${doc.id}" is done; plan_goal_next is refused. Submit a new plan to run again.`)
  const { outcome } = args ?? {}
  if (outcome !== 'pass' && outcome !== 'fail') {
    return fail('INVALID_ARGUMENT', 'outcome must be "pass" or "fail"')
  }
  const evidence = args.evidence === undefined || args.evidence === null ? undefined : trimText(String(args.evidence), 4000)
  const justification = args.justification === undefined || args.justification === null ? undefined : trimText(String(args.justification), 4000)

  const focus = activeFocus(doc)
  if (!focus) {
    return fail('NO_FOCUS', `no active focus; call plan_goal_focus {goalId, flowId} first. Focusable flows: ${focusableText(doc)}`)
  }
  const { goal, flow, step } = focus
  if (step.kind === 'human' && !flow.releases.includes(step.id)) {
    return fail(
      'HUMAN_WAIT',
      `Human step "${step.title}" (${goal.id}/${flow.id} step ${step.id}) waits for a person to confirm it in the Goal board. Tell the user what you need and end your turn; their confirmation resumes it.`,
    )
  }
  if (outcome === 'fail' && step.kind === 'human') {
    return fail('INVALID_ARGUMENT', `step "${step.title}" is a human step and can only pass after the person confirms it`)
  }

  const at = nowIso(now)
  // Work on a clone: refusals (e.g. HUMAN_WAIT inside a loop) must change nothing.
  const next = clone(doc)
  const nGoal = goalById(next, goal.id)
  const nFlow = flowById(nGoal, flow.id)
  const nStep = resolveCursor(nFlow.items, nFlow.cursor)
  nFlow.results[nStep.id] = { outcome, ...(evidence ? { evidence } : {}), ...(justification ? { justification } : {}), at }
  nFlow.releases = nFlow.releases.filter((id) => id !== nStep.id)

  if (outcome === 'fail') {
    failFlow(next, nGoal, nFlow, `step_failed: ${nStep.id} "${nStep.title}"${evidence ? ` — ${evidence}` : ''}`)
    bump(next, at)
    const finished = settleRun(next)
    return succeed(
      next,
      `Step ${nStep.id} "${nStep.title}" recorded fail → flow ${nGoal.id}/${nFlow.id} failed. Goal ${goalStageText(nGoal)}.${nFlow.id ? ` Focus is now ${describeFocus(next)}.` : ''}${runTail(next, finished)}`,
      { outcome: 'failed', stage: nGoal.stage },
    )
  }

  const result = advanceAfterPass(next, nGoal, nFlow, justification, at)
  if (result.kind === 'human_wait') {
    const text = humanUntilText(next, nGoal, nFlow, result.loopItem, result.humanUnconfirmed)
    return fail(
      'HUMAN_WAIT',
      `Loop ${result.loopItem.id} can be evaluated now, but its human condition is not confirmed: ${text}. Nothing was consumed; ask the user to confirm it in the Goal board, then call plan_goal_next {outcome:"pass"} again.`,
    )
  }
  if (result.kind === 'exhausted') {
    failFlow(next, nGoal, nFlow, `loop_exhausted: loop ${result.loopItem.id} reached ${result.max} iteration(s)`)
    bump(next, at)
    const finished = settleRun(next)
    return succeed(
      next,
      `Loop ${result.loopItem.id} ran ${result.max}/${result.max} iterations and its until condition still does not hold → flow ${nGoal.id}/${nFlow.id} failed (loop_exhausted). Goal ${goalStageText(nGoal)}. Focus is now ${describeFocus(next)}.${runTail(next, finished)}`,
      { outcome: 'failed', stage: nGoal.stage },
    )
  }
  if (result.kind === 'flow_finished') {
    nFlow.status = 'succeeded'
    nFlow.cursor = null
    if (next.run.focus && next.run.focus.goalId === nGoal.id && next.run.focus.flowId === nFlow.id) next.run.focus = null
    const childrenOk = childrenSettled(next, nGoal.id)
    let tail
    if (nGoal.accept.length === 0 && childrenOk) {
      nGoal.stage = 'achieved'
      delete nGoal.blockReason
      tail = `Goal ${nGoal.id} "${nGoal.title}" is achieved.`
    } else {
      nGoal.stage = 'verify'
      delete nGoal.blockReason
      const parts = []
      if (nGoal.accept.length > 0) parts.push(`acceptance: ${nGoal.accept.map((c, i) => `#${i} [${c.kind}] "${c.text}"`).join('; ')}`)
      if (!childrenOk) parts.push(`child goals not settled: ${childrenOf(next, nGoal.id).filter((g) => !isTerminal(g.stage)).map((g) => `${g.id} (${g.stage})`).join(', ')}`)
      tail = `Goal ${nGoal.id} "${nGoal.title}" is now in verify — ${parts.join(' · ')}. Check acceptance, then call plan_goal_stage {goalId:"${nGoal.id}", stage:"achieved"} with justification for any predicate condition.`
    }
    bump(next, at)
    const finished = settleRun(next)
    return succeed(
      next,
      `Step ${nStep.id} "${nStep.title}" recorded pass; flow ${nGoal.id}/${nFlow.id} finished (succeeded). ${tail}${runTail(next, finished)}`,
      { outcome: 'succeeded', stage: nGoal.stage },
    )
  }
  bump(next, at)
  const finished = settleRun(next)
  if (result.kind === 'looped') {
    const cur = resolveCursor(nFlow.items, nFlow.cursor)
    return succeed(
      next,
      `Step ${nStep.id} recorded pass. Loop ${result.loopItem.id} until does not hold yet → iteration ${result.iteration}/${result.max} started at step "${cur.title}" (${cur.id}). Focus is ${describeFocus(next)}.${runTail(next, finished)}`,
      { outcome: 'pass', looped: result.loopItem.id },
    )
  }
  const cur = resolveCursor(nFlow.items, nFlow.cursor)
  const pos = stepPosition(nFlow, cur)
  const extra = result.enteredLoop ? ` (entered loop ${result.enteredLoop.id}: iteration ${nFlow.iterations[result.enteredLoop.id]}/${maxIterationsOf(result.enteredLoop)})` : ''
  return succeed(
    next,
    `Step ${nStep.id} "${nStep.title}" recorded pass. Next: ${cur.id} "${cur.title}" (${cur.kind}) — step ${pos.index}/${pos.total} of ${nGoal.id}/${nFlow.id}${extra}.${cur.instruction ? ` Instruction: ${cur.instruction}` : ''} Legal: plan_goal_next {outcome:"pass"|"fail", evidence?, justification?}.${runTail(next, finished)}`,
    { outcome: 'pass' },
  )
}

// ---------------------------------------------------------------------------
// Stage

function acceptStatus(doc, goal) {
  const unmet = []
  const predicateMissing = []
  for (let index = 0; index < goal.accept.length; index += 1) {
    const cond = goal.accept[index]
    if (cond.kind === 'human') {
      if (doc.run.confirmations[acceptKey(goal.id, index)] !== true) {
        unmet.push(`#${index} human "${cond.text}" — the user must confirm it in the Goal board`)
      }
    } else if (cond.kind === 'predicate') {
      predicateMissing.push(index)
    } else if (cond.ref !== undefined) {
      if (!goal.flows.some((flow) => flow.results[cond.ref]?.outcome === 'pass')) {
        unmet.push(`#${index} check "${cond.text}" — no passed result for check step ${cond.ref}`)
      }
    } else {
      let passed = false
      for (const flow of goal.flows) {
        walkItems(flow.items, (item) => {
          if (item.type === 'step' && item.kind === 'check' && flow.results[item.id]?.outcome === 'pass') passed = true
        })
      }
      if (!passed) unmet.push(`#${index} check "${cond.text}" — no check step of this goal has passed`)
    }
  }
  return { unmet, predicateMissing }
}

export function stagePlan(doc, args = {}, { now } = {}) {
  if (!doc) return fail('NO_PLAN', 'no plan is attached to this session; propose one with plan_goal_submit first')
  if (doc.run.status === 'draft') return fail('NOT_APPROVED', 'the draft awaits user approval in the Goal board; nothing can change stage before that')
  if (doc.run.status === 'done') return fail('FINISHED', `plan "${doc.id}" is done; plan_goal_stage is refused. Submit a new plan to run again.`)
  const { goalId, stage } = args ?? {}
  if (typeof goalId !== 'string' || typeof stage !== 'string') {
    return fail('INVALID_ARGUMENT', 'goalId and stage are required; stage is one of blocked, dropped, achieved')
  }
  const goal = goalById(doc, goalId)
  if (!goal) return fail('UNKNOWN_TARGET', `unknown goalId "${goalId}"; goals are: ${doc.goals.map((g) => g.id).join(', ')}`)
  if (stage === 'planned' || stage === 'active') {
    return fail('ILLEGAL_TRANSITION', `plan_goal_stage accepts blocked, dropped or achieved only. "${stage}" is not set by hand: planned goals start with plan_goal_focus, and blocked goals resume by focusing one of their flows: ${focusableText(doc)}`)
  }
  if (!['blocked', 'dropped', 'achieved'].includes(stage)) {
    return fail('ILLEGAL_TRANSITION', `unknown stage "${stage}"; plan_goal_stage accepts blocked, dropped or achieved`)
  }
  if (isTerminal(goal.stage)) {
    return fail('ILLEGAL_TRANSITION', `goal ${goal.id} is ${goal.stage}; achieved and dropped are terminal`)
  }
  const at = nowIso(now)
  const reason = trimText(args.reason, LIMITS.maxReason)
  const justification = args.justification === undefined || args.justification === null ? undefined : trimText(String(args.justification), 4000)
  const evidence = trimText(args.evidence, 4000)

  if (stage === 'blocked') {
    if (goal.stage === 'blocked') return fail('ILLEGAL_TRANSITION', `goal ${goal.id} is already blocked (${goal.blockReason ?? 'no reason recorded'}); resume it by focusing a flow`)
    if (!['planned', 'active', 'verify'].includes(goal.stage)) {
      return fail('ILLEGAL_TRANSITION', `goal ${goal.id} is ${goal.stage}; it cannot become blocked`)
    }
    if (!reason) return fail('NEEDS_REASON', 'blocking a goal needs reason: the concrete blocker in one line')
    goal.stage = 'blocked'
    goal.blockReason = reason
    if (doc.run.focus && doc.run.focus.goalId === goal.id) doc.run.focus = null
    bump(doc, at)
    return succeed(doc, `Goal ${goal.id} "${goal.title}" is blocked: ${reason}. Resume it by focusing a flow: ${focusableText(doc)}. Focus is now ${describeFocus(doc)}.`, { stage })
  }

  if (stage === 'dropped') {
    if (!reason) return fail('NEEDS_REASON', 'dropping a goal needs reason: why it is abandoned')
    for (const flow of goal.flows) {
      if (flow.status === 'active' || flow.status === 'idle') {
        flow.status = 'abandoned'
        flow.cursor = null
      }
    }
    goal.stage = 'dropped'
    goal.dropReason = reason
    delete goal.blockReason
    if (doc.run.focus && doc.run.focus.goalId === goal.id) doc.run.focus = null
    bump(doc, at)
    const finished = settleRun(doc)
    return succeed(doc, `Goal ${goal.id} "${goal.title}" is dropped: ${reason}.${runTail(doc, finished)}`, { stage })
  }

  // achieved
  if (goal.stage !== 'verify') {
    return fail('ILLEGAL_TRANSITION', `goal ${goal.id} is ${goal.stage}; achieved is only legal from verify (after a flow succeeds). ${goal.stage === 'active' ? 'Finish the focused flow first.' : 'Focus and finish a flow first.'}`)
  }
  const unsettled = childrenOf(doc, goal.id).filter((child) => !isTerminal(child.stage))
  if (unsettled.length > 0) {
    return fail(
      'CHILDREN_UNFINISHED',
      `goal ${goal.id} cannot be achieved while child goal(s) ${unsettled.map((g) => `${g.id} (${g.stage}) "${g.title}"`).join(', ')} are not achieved or dropped`,
    )
  }
  const { unmet, predicateMissing } = acceptStatus(doc, goal)
  if (unmet.length > 0) {
    return fail('ACCEPTANCE_UNMET', `goal ${goal.id} acceptance is not met: ${unmet.join('; ')}`)
  }
  const missingJustification = predicateMissing.filter((index) => !justification)
  if (missingJustification.length > 0) {
    return fail(
      'NEEDS_JUSTIFICATION',
      `goal ${goal.id} has predicate acceptance condition(s) that need justification in this call: ${missingJustification.map((i) => `#${i} "${goal.accept[i].text}"`).join('; ')}. Call plan_goal_stage {goalId:"${goal.id}", stage:"achieved", justification:"…"}.`,
    )
  }
  for (const index of predicateMissing) {
    doc.run.judgements.push({
      goalId: goal.id,
      flowId: null,
      loopId: null,
      index,
      text: justification,
      at,
    })
  }
  void evidence
  goal.stage = 'achieved'
  delete goal.blockReason
  if (doc.run.focus && doc.run.focus.goalId === goal.id) doc.run.focus = null
  bump(doc, at)
  const finished = settleRun(doc)
  const predicateNote = predicateMissing.length > 0 ? ` Predicate justification recorded: ${justification}` : ''
  return succeed(doc, `Goal ${goal.id} "${goal.title}" is achieved.${predicateNote}${runTail(doc, finished)}`, { stage })
}

// ---------------------------------------------------------------------------
// Confirm / release (goal board)

export function confirmPlan(doc, args = {}, { now } = {}) {
  if (!doc) return fail('NO_PLAN', 'no plan is attached to this session')
  if (doc.run.status === 'draft') return fail('NOT_APPROVED', 'the draft awaits user approval; nothing to confirm yet')
  if (doc.run.status === 'done') return fail('FINISHED', 'this plan is done; nothing to confirm')
  const { scope, goalId } = args
  const index = args.index
  if (!Number.isSafeInteger(index) || index < 0) return fail('INVALID_ARGUMENT', 'index must be a non-negative integer')
  const goal = goalById(doc, goalId)
  if (!goal) return fail('UNKNOWN_TARGET', `unknown goalId "${goalId}"`)
  const at = nowIso(now)

  if (scope === 'accept') {
    const cond = goal.accept[index]
    if (!cond) return fail('UNKNOWN_TARGET', `goal ${goal.id} has ${goal.accept.length} accept condition(s); there is no #${index}`)
    if (cond.kind !== 'human') return fail('NOT_HUMAN_CONDITION', `accept condition #${index} of goal ${goal.id} is a ${cond.kind} condition; only human conditions are confirmed by the user`)
    if (doc.run.confirmations[acceptKey(goal.id, index)] === true) {
      return succeed(doc, `Acceptance condition #${index} "${cond.text}" of goal ${goal.id} was already confirmed.`, { wake: false })
    }
    doc.run.confirmations[acceptKey(goal.id, index)] = true
    bump(doc, at)
    const wake = goal.stage === 'verify'
    const message = wake
      ? `User confirmed acceptance condition #${index} "${cond.text}" of goal ${goal.id}. When the other conditions are verified, call plan_goal_stage {goalId:"${goal.id}", stage:"achieved"}.`
      : `User confirmed acceptance condition #${index} "${cond.text}" of goal ${goal.id} (goal is ${goal.stage}).`
    return succeed(doc, message, { wake })
  }

  if (scope === 'until') {
    const { flowId, loopId } = args
    const focus = doc.run.focus
    if (!focus || focus.goalId !== goalId || focus.flowId !== flowId) {
      return fail('NO_FOCUS', `until confirmations apply to the focused flow; current focus is ${focus ? `${focus.goalId}/${focus.flowId}` : 'none'}`)
    }
    const flow = flowById(goal, flowId)
    if (!flow || flow.status !== 'active') return fail('ILLEGAL_TRANSITION', `flow ${goal.id}/${flowId} is not active`)
    const loopIds = flow.cursor.slice(0, -1)
    if (!loopIds.includes(loopId)) {
      return fail('UNKNOWN_TARGET', `loop "${loopId}" is not on the focused cursor path (${loopIds.join(' › ') || 'top level'})`)
    }
    const found = findItem(flow.items, loopId)
    if (!found || found.item.type !== 'loop') return fail('UNKNOWN_TARGET', `"${loopId}" is not a loop of flow ${goal.id}/${flowId}`)
    const cond = found.item.until[index]
    if (!cond) return fail('UNKNOWN_TARGET', `loop ${loopId} has ${found.item.until.length} until condition(s); there is no #${index}`)
    if (cond.kind !== 'human') return fail('NOT_HUMAN_CONDITION', `until condition #${index} of loop ${loopId} is a ${cond.kind} condition; only human conditions are confirmed by the user`)
    const key = untilKey(goal.id, flow.id, loopId, index)
    if (doc.run.confirmations[key] === true) {
      return succeed(doc, `Loop ${loopId} condition #${index} "${cond.text}" was already confirmed.`, { wake: false })
    }
    doc.run.confirmations[key] = true
    bump(doc, at)
    return succeed(
      doc,
      `User confirmed loop ${loopId} condition #${index} "${cond.text}" for ${goal.id}/${flow.id}. Call plan_goal_next {outcome:"pass"} again to continue the focused step.`,
      { wake: true },
    )
  }
  return fail('INVALID_ARGUMENT', 'scope must be "accept" or "until"')
}

export function releasePlan(doc, args = {}, { now } = {}) {
  if (!doc) return fail('NO_PLAN', 'no plan is attached to this session')
  if (doc.run.status === 'draft') return fail('NOT_APPROVED', 'the draft awaits user approval; there is no human step to release')
  if (doc.run.status === 'done') return fail('FINISHED', 'this plan is done; there is no human step to release')
  const focus = activeFocus(doc)
  if (!focus) return fail('NO_FOCUS', 'there is no focused step; a human step can be confirmed only while it is the focused step')
  const { goal, flow, step } = focus
  if (args.goalId !== undefined && args.goalId !== goal.id) return fail('UNKNOWN_TARGET', `the focused goal is ${goal.id}, not "${args.goalId}"`)
  if (args.flowId !== undefined && args.flowId !== flow.id) return fail('UNKNOWN_TARGET', `the focused flow is ${flow.id}, not "${args.flowId}"`)
  if (args.stepId !== undefined && args.stepId !== step.id) return fail('UNKNOWN_TARGET', `the focused step is ${step.id}, not "${args.stepId}"`)
  if (step.kind !== 'human') return fail('NOT_HUMAN_STEP', `focused step ${step.id} "${step.title}" is a ${step.kind} step; only human steps are confirmed by the user`)
  if (flow.releases.includes(step.id)) {
    return succeed(doc, `Human step ${step.id} "${step.title}" was already confirmed.`, { wake: false })
  }
  flow.releases.push(step.id)
  bump(doc, nowIso(now))
  return succeed(
    doc,
    `User confirmed human step ${step.id} "${step.title}" at ${goal.id}/${flow.id}. Call plan_goal_next {outcome:"pass"} to continue.`,
    { wake: true },
  )
}

// ---------------------------------------------------------------------------
// Edit ops

function autoId(prefix, used) {
  let n = 1
  while (used.has(`${prefix}${n}`)) n += 1
  const id = `${prefix}${n}`
  used.add(id)
  return id
}

function collectRawItemIds(rawItems, set) {
  if (!Array.isArray(rawItems)) return
  for (const raw of rawItems) {
    if (!isPlainObject(raw)) continue
    if (typeof raw.id === 'string' && ID_RE.test(raw.id)) set.add(raw.id)
    if (Array.isArray(raw.items)) collectRawItemIds(raw.items, set)
  }
}

function flowItemIds(flow) {
  const set = new Set()
  walkItems(flow.items, (item) => set.add(item.id))
  return set
}

function shapeItem(raw, used, push) {
  if (!isPlainObject(raw)) {
    push('item must be an object')
    return null
  }
  const declared = raw.type ?? (raw.items !== undefined || raw.until !== undefined ? 'loop' : 'step')
  if (declared === 'loop') {
    const out = { ...raw, type: 'loop' }
    if (typeof out.id !== 'string') out.id = autoId('l', used)
    else if (used.has(out.id)) push(`item id "${out.id}" is already used in this flow`)
    else if (!ID_RE.test(out.id)) push(`item id "${out.id}" must match ${ID_RE}`)
    else used.add(out.id)
    if (out.title === undefined || out.title === null) out.title = 'Loop'
    if (out.maxIterations === undefined) out.maxIterations = DEFAULT_MAX_ITERATIONS
    if (out.until === undefined) {
      push(`loop "${out.id}" needs until conditions`)
      out.until = []
    }
    if (!Array.isArray(out.items) || out.items.length === 0) {
      push(`loop "${out.id}" needs a non-empty items array`)
      out.items = []
    } else {
      out.items = out.items.map((child) => shapeItem(child, used, push)).filter(Boolean)
    }
    return out
  }
  const out = { ...raw, type: 'step' }
  delete out.items
  delete out.until
  delete out.maxIterations
  if (typeof out.id !== 'string') out.id = autoId('s', used)
  else if (used.has(out.id)) push(`item id "${out.id}" is already used in this flow`)
  else if (!ID_RE.test(out.id)) push(`item id "${out.id}" must match ${ID_RE}`)
  else used.add(out.id)
  return out
}

function pruneFlowRuntime(flow) {
  const stepIds = new Set()
  const humanIds = new Set()
  const loops = new Set()
  for (const entry of collectLoops(flow.items)) loops.add(entry.loop.id)
  walkItems(flow.items, (item) => {
    if (item.type === 'step') {
      stepIds.add(item.id)
      if (item.kind === 'human') humanIds.add(item.id)
    }
  })
  for (const key of Object.keys(flow.results ?? {})) if (!stepIds.has(key)) delete flow.results[key]
  for (const key of Object.keys(flow.iterations ?? {})) if (!loops.has(key)) delete flow.iterations[key]
  flow.releases = (flow.releases ?? []).filter((id) => humanIds.has(id))
}

function cursorTouches(flow, itemId) {
  return flow.status === 'active' && Array.isArray(flow.cursor) && flow.cursor.includes(itemId)
}

function applyOne(doc, op, { actor, runActive, now, push }) {
  if (!isPlainObject(op) || typeof op.op !== 'string') {
    push('each op must be an object with an "op" name')
    return
  }
  const model = actor === 'model' && runActive

  const findGoal = (goalId, name = 'goalId') => {
    if (typeof goalId !== 'string') {
      push(`${name} is required`)
      return null
    }
    const goal = goalById(doc, goalId)
    if (!goal) push(`unknown goalId "${goalId}"`)
    return goal ?? null
  }
  const findFlow = (goal, flowId) => {
    if (typeof flowId !== 'string') {
      push('flowId is required')
      return null
    }
    const flow = flowById(goal, flowId)
    if (!flow) push(`goal ${goal.id} has no flow "${flowId}"`)
    return flow ?? null
  }

  switch (op.op) {
    case 'add_goal': {
      if (!isPlainObject(op.goal)) {
        push('add_goal needs goal: {title, parent?, intent?, accept?}')
        return
      }
      const raw = op.goal
      for (const key of Object.keys(raw)) {
        if (!['id', 'title', 'parent', 'intent', 'accept'].includes(key)) push(`add_goal.goal.${key} is not a goal field (use add_flow afterwards)`)
      }
      if (doc.goals.length >= LIMITS.maxGoals) push(`a plan may hold at most ${LIMITS.maxGoals} goals`)
      const used = new Set(doc.goals.map((goal) => goal.id))
      let id
      if (raw.id !== undefined) {
        if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) push(`goal id must match ${ID_RE}`)
        else if (used.has(raw.id)) push(`goal id "${raw.id}" is already used`)
        else id = raw.id
      } else id = autoId('g', used)
      const title = typeof raw.title === 'string' ? raw.title.trim() : ''
      if (!title) push('add_goal.goal.title is required')
      else if (title.length > LIMITS.maxTitle) push(`goal title must be at most ${LIMITS.maxTitle} characters`)
      let parent = null
      if (raw.parent !== undefined && raw.parent !== null) {
        if (typeof raw.parent !== 'string' || !goalById(doc, raw.parent)) push(`add_goal.goal.parent "${raw.parent}" is not an existing goal`)
        else parent = raw.parent
      }
      if (raw.intent !== undefined && raw.intent !== null && typeof raw.intent !== 'string') push('add_goal.goal.intent must be a string')
      if (raw.accept !== undefined && !Array.isArray(raw.accept)) push('add_goal.goal.accept must be an array of conditions')
      if (!id || !title) return
      const goal = { id, title, parent, stage: 'planned', accept: Array.isArray(raw.accept) ? clone(raw.accept) : [], flows: [] }
      const intent = trimText(raw.intent ?? '', LIMITS.maxIntent)
      if (intent) goal.intent = intent
      doc.goals.push(goal)
      return
    }

    case 'update_goal': {
      const goal = findGoal(op.goalId)
      if (!goal) return
      if (!isPlainObject(op.patch)) {
        push('update_goal needs patch: {title?, intent?, parent?, accept?}')
        return
      }
      const patch = op.patch
      for (const key of Object.keys(patch)) {
        if (!['title', 'intent', 'parent', 'accept'].includes(key)) push(`update_goal.patch.${key} is not an editable goal field`)
      }
      if (model && ('accept' in patch || 'parent' in patch)) {
        push(`LOCKED: goal ${goal.id}'s accept list and parent are frozen while the run is active; change them in the Goal board or in a new draft`)
        return
      }
      if ('title' in patch) {
        const title = typeof patch.title === 'string' ? patch.title.trim() : ''
        if (!title) push('update_goal.patch.title must be a non-empty string')
        else goal.title = title
      }
      if ('intent' in patch) {
        if (patch.intent === null || patch.intent === '') delete goal.intent
        else if (typeof patch.intent !== 'string') push('update_goal.patch.intent must be a string or null')
        else {
          const intent = patch.intent.trim()
          if (intent.length > LIMITS.maxIntent) push(`goal intent must be at most ${LIMITS.maxIntent} characters`)
          goal.intent = intent
        }
      }
      if ('parent' in patch) {
        if (patch.parent === null || patch.parent === '') goal.parent = null
        else if (typeof patch.parent !== 'string') push('update_goal.patch.parent must be a goal id or null')
        else if (patch.parent === goal.id) push('a goal cannot be its own parent')
        else if (!goalById(doc, patch.parent)) push(`parent "${patch.parent}" is not an existing goal`)
        else goal.parent = patch.parent
        if (isTerminal(goal.stage)) {
          // terminal goals keep their parent relationship; re-check achieved children below through validation
        }
      }
      if ('accept' in patch) {
        if (!Array.isArray(patch.accept)) push('update_goal.patch.accept must be an array of conditions')
        else {
          goal.accept = clone(patch.accept)
          for (const key of Object.keys(doc.run.confirmations)) {
            if (key.startsWith(`accept:${goal.id}:`)) delete doc.run.confirmations[key]
          }
        }
      }
      return
    }

    case 'remove_goal': {
      const goal = findGoal(op.goalId)
      if (!goal) return
      if (goal.flows.some((flow) => flow.status === 'active' || flow.status === 'succeeded')) {
        push(`goal ${goal.id} has an active or succeeded flow; it cannot be removed`)
        return
      }
      if (doc.run.focus && doc.run.focus.goalId === goal.id) {
        push(`goal ${goal.id} is focused; it cannot be removed`)
        return
      }
      const kids = childrenOf(doc, goal.id)
      if (kids.length > 0) {
        push(`goal ${goal.id} has child goal(s) ${kids.map((g) => g.id).join(', ')}; remove or re-parent them first`)
        return
      }
      if (model && isTerminal(goal.stage)) {
        push(`LOCKED: achieved or dropped goal ${goal.id} cannot be removed while the run is active`)
        return
      }
      doc.goals = doc.goals.filter((entry) => entry.id !== goal.id)
      for (const key of Object.keys(doc.run.confirmations)) {
        if (key.startsWith(`accept:${goal.id}:`) || key.startsWith(`until:${goal.id}:`)) delete doc.run.confirmations[key]
      }
      doc.run.judgements = (doc.run.judgements ?? []).filter((j) => j.goalId !== goal.id)
      if (doc.goals.length === 0) push('a plan needs at least one goal')
      return
    }

    case 'add_flow': {
      const goal = findGoal(op.goalId)
      if (!goal) return
      if (isTerminal(goal.stage)) {
        push(`goal ${goal.id} is ${goal.stage} (terminal); flows cannot be added to it`)
        return
      }
      if (!isPlainObject(op.flow)) {
        push('add_flow needs flow: {id?, title, items?}')
        return
      }
      const raw = op.flow
      for (const key of Object.keys(raw)) {
        if (!['id', 'title', 'items'].includes(key)) push(`add_flow.flow.${key} is not a flow field`)
      }
      if (goal.flows.length >= LIMITS.maxFlowsPerGoal) push(`a goal may hold at most ${LIMITS.maxFlowsPerGoal} flows`)
      const used = new Set(goal.flows.map((flow) => flow.id))
      let id
      if (raw.id !== undefined) {
        if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) push(`flow id must match ${ID_RE}`)
        else if (used.has(raw.id)) push(`flow id "${raw.id}" is already used in goal ${goal.id}`)
        else id = raw.id
      } else id = autoId('f', used)
      const title = typeof raw.title === 'string' ? raw.title.trim() : ''
      if (!title) push('add_flow.flow.title is required')
      const itemsRaw = raw.items === undefined ? [] : raw.items
      if (!Array.isArray(itemsRaw)) push('add_flow.flow.items must be an array')
      const itemUsed = new Set()
      collectRawItemIds(itemsRaw, itemUsed)
      const items = Array.isArray(itemsRaw) ? itemsRaw.map((entry) => shapeItem(entry, itemUsed, push)).filter(Boolean) : []
      if (!id || !title) return
      goal.flows.push({ id, title, status: 'idle', cursor: null, iterations: {}, results: {}, releases: [], items })
      return
    }

    case 'update_flow': {
      const goal = findGoal(op.goalId)
      if (!goal) return
      const flow = findFlow(goal, op.flowId)
      if (!flow) return
      if (!isPlainObject(op.patch)) {
        push('update_flow needs patch: {title}')
        return
      }
      for (const key of Object.keys(op.patch)) {
        if (key !== 'title') push(`update_flow.patch.${key} is not an editable flow field`)
      }
      if (model && (flow.status === 'active' || flow.status === 'succeeded')) {
        push(`LOCKED: flow ${goal.id}/${flow.id} is ${flow.status}; the model may not edit it while the run is active (use the Goal board)`)
        return
      }
      if ('title' in op.patch) {
        const title = typeof op.patch.title === 'string' ? op.patch.title.trim() : ''
        if (!title) push('update_flow.patch.title must be a non-empty string')
        else flow.title = title
      }
      return
    }

    case 'remove_flow': {
      const goal = findGoal(op.goalId)
      if (!goal) return
      const flow = findFlow(goal, op.flowId)
      if (!flow) return
      if (flow.status === 'active' || flow.status === 'succeeded') {
        push(`flow ${goal.id}/${flow.id} is ${flow.status}; it cannot be removed`)
        return
      }
      if (doc.run.focus && doc.run.focus.goalId === goal.id && doc.run.focus.flowId === flow.id) {
        push(`flow ${goal.id}/${flow.id} is focused; it cannot be removed`)
        return
      }
      if (goal.flows.length <= 1) {
        push(`goal ${goal.id} needs at least one flow`)
        return
      }
      goal.flows = goal.flows.filter((entry) => entry.id !== flow.id)
      pruneUntilConfirmations(doc, goal.id, flow.id)
      return
    }

    case 'add_item': {
      const goal = findGoal(op.goalId)
      if (!goal) return
      const flow = findFlow(goal, op.flowId)
      if (!flow) return
      if (isTerminal(goal.stage)) {
        push(`goal ${goal.id} is ${goal.stage} (terminal); its flows cannot change`)
        return
      }
      if (model && (flow.status === 'active' || flow.status === 'succeeded')) {
        push(`LOCKED: flow ${goal.id}/${flow.id} is ${flow.status}; the model may not edit it while the run is active. Add a new flow to this goal or use the Goal board.`)
        return
      }
      if (!isPlainObject(op.item)) {
        push('add_item needs item: a step or loop object')
        return
      }
      const parentPath = op.parent === undefined ? [] : op.parent
      if (!Array.isArray(parentPath) || parentPath.some((id) => typeof id !== 'string')) {
        push('parent must be an array of loop ids')
        return
      }
      const list = listAt(flow.items, parentPath)
      if (!list) {
        push(`parent ${parentPath.join(' › ')} is not a loop path of flow ${goal.id}/${flow.id}`)
        return
      }
      const used = flowItemIds(flow)
      if (isPlainObject(op.item) && typeof op.item.id === 'string' && used.has(op.item.id)) {
        push(`item id "${op.item.id}" is already used in flow ${goal.id}/${flow.id}`)
        return
      }
      const item = shapeItem(op.item, used, push)
      if (!item) return
      let index = list.length
      if (op.index !== undefined && op.index !== null) {
        if (!Number.isSafeInteger(op.index) || op.index < 0 || op.index > list.length) {
          push(`index must be an integer from 0 to ${list.length}`)
          return
        }
        index = op.index
      }
      list.splice(index, 0, item)
      return
    }

    case 'update_item': {
      const goal = findGoal(op.goalId)
      if (!goal) return
      const flow = findFlow(goal, op.flowId)
      if (!flow) return
      if (typeof op.itemId !== 'string') {
        push('itemId is required')
        return
      }
      const found = findItem(flow.items, op.itemId)
      if (!found) {
        push(`flow ${goal.id}/${flow.id} has no item "${op.itemId}"`)
        return
      }
      if (!isPlainObject(op.patch)) {
        push('update_item needs patch')
        return
      }
      if (model && (flow.status === 'active' || flow.status === 'succeeded')) {
        push(`LOCKED: flow ${goal.id}/${flow.id} is ${flow.status}; the model may not edit it while the run is active (use the Goal board)`)
        return
      }
      const patch = op.patch
      const item = found.item
      if (item.type === 'step') {
        for (const key of Object.keys(patch)) {
          if (!['title', 'kind', 'instruction', 'tools', 'note'].includes(key)) push(`update_item.patch.${key} is not an editable step field`)
        }
        if (model && 'tools' in patch) {
          push(`LOCKED: tools allowlist of step ${item.id} is the user's guardrail; change it in the Goal board or in a new draft`)
          return
        }
        if ('kind' in patch) {
          if (!STEP_KINDS.includes(patch.kind)) push(`step kind must be one of: ${STEP_KINDS.join(', ')}`)
          else if (patch.kind !== item.kind) {
            if (flow.status === 'active' || flow.status === 'succeeded') push(`step ${item.id} belongs to a ${flow.status} flow; its kind cannot change`)
            else {
              item.kind = patch.kind
              if (item.kind !== 'human') flow.releases = flow.releases.filter((id) => id !== item.id)
            }
          }
        }
        if ('title' in patch) {
          const title = typeof patch.title === 'string' ? patch.title.trim() : ''
          if (!title) push(`step ${item.id} title must be a non-empty string`)
          else item.title = title
        }
        if ('instruction' in patch) {
          if (patch.instruction === null || patch.instruction === '') delete item.instruction
          else if (typeof patch.instruction !== 'string') push('instruction must be a string or null')
          else item.instruction = patch.instruction.trim()
        }
        if ('note' in patch) {
          if (patch.note === null || patch.note === '') delete item.note
          else if (typeof patch.note !== 'string') push('note must be a string or null')
          else item.note = patch.note.trim()
        }
        if ('tools' in patch) {
          if (patch.tools === null) delete item.tools
          else if (!Array.isArray(patch.tools) || patch.tools.some((name) => typeof name !== 'string' || name.trim().length === 0)) {
            push('tools must be an array of non-empty tool names, or null to remove the allowlist')
          } else {
            const cleaned = []
            for (const name of patch.tools) {
              const trimmed = name.trim()
              if (!cleaned.includes(trimmed)) cleaned.push(trimmed)
            }
            item.tools = cleaned
          }
        }
        return
      }
      // loop
      for (const key of Object.keys(patch)) {
        if (!['title', 'until', 'maxIterations', 'items'].includes(key)) push(`update_item.patch.${key} is not an editable loop field`)
      }
      if ('title' in patch) {
        const title = typeof patch.title === 'string' ? patch.title.trim() : ''
        if (!title) push(`loop ${item.id} title must be a non-empty string`)
        else item.title = title
      }
      if ('until' in patch) {
        if (!Array.isArray(patch.until)) push('until must be an array of conditions')
        else item.until = clone(patch.until)
      }
      if ('maxIterations' in patch) {
        if (!Number.isSafeInteger(patch.maxIterations) || patch.maxIterations < 1 || patch.maxIterations > LIMITS.maxIterationsCeiling) {
          push(`maxIterations must be an integer from 1 to ${LIMITS.maxIterationsCeiling}`)
        } else item.maxIterations = patch.maxIterations
      }
      if ('items' in patch) {
        if (!Array.isArray(patch.items) || patch.items.length === 0) {
          push(`loop ${item.id} needs a non-empty items array`)
          return
        }
        const before = new Set()
        walkItems(item.items, (entry) => before.add(entry.id))
        if (flow.status === 'active' && Array.isArray(flow.cursor) && flow.cursor.some((id) => before.has(id) && id !== item.id)) {
          push(`cannot replace loop ${item.id}'s items while the cursor is inside it (${flow.cursor.join(' › ')})`)
          return
        }
        const used = flowItemIds(flow)
        for (const oldId of before) used.delete(oldId)
        const shaped = patch.items.map((entry) => shapeItem(entry, used, push)).filter(Boolean)
        item.items = shaped
        pruneFlowRuntime(flow)
      }
      return
    }

    case 'remove_item': {
      const goal = findGoal(op.goalId)
      if (!goal) return
      const flow = findFlow(goal, op.flowId)
      if (!flow) return
      if (typeof op.itemId !== 'string') {
        push('itemId is required')
        return
      }
      const found = findItem(flow.items, op.itemId)
      if (!found) {
        push(`flow ${goal.id}/${flow.id} has no item "${op.itemId}"`)
        return
      }
      if (model && (flow.status === 'active' || flow.status === 'succeeded')) {
        push(`LOCKED: flow ${goal.id}/${flow.id} is ${flow.status}; the model may not edit it while the run is active (use the Goal board)`)
        return
      }
      // the cursor lists every ancestor loop id and the current step id, so one include test covers ancestors
      if (cursorTouches(flow, op.itemId)) {
        push(`cannot remove ${found.item.type} ${op.itemId}: it is the focused step or a loop on its path`)
        return
      }
      found.list.splice(found.index, 1)
      pruneFlowRuntime(flow)
      return
    }

    default:
      push(`unknown op "${op.op}" (allowed: ${EDIT_OPS.join(', ')})`)
  }
}

export function editPlan(doc, ops, { actor = 'model', now } = {}) {
  if (!doc) return fail('NO_PLAN', 'no plan is attached to this session')
  if (doc.run.status === 'done') return fail('FINISHED', `plan "${doc.id}" is done; it cannot be edited. Submit a new plan to run again.`)
  if (!Array.isArray(ops) || ops.length === 0) return fail('INVALID_EDIT', 'plan_goal_edit needs ops: a non-empty array of edit operations')
  if (ops.length > LIMITS.maxOps) return fail('INVALID_EDIT', `at most ${LIMITS.maxOps} ops per call`)
  const at = nowIso(now)
  const next = clone(doc)
  const issues = []
  const runActive = doc.run.status === 'active'
  ops.forEach((op, index) => {
    const before = issues.length
    applyOne(next, op, { actor, runActive, now: at, push: (msg) => issues.push(`op #${index + 1} (${isPlainObject(op) && typeof op.op === 'string' ? op.op : '?'}): ${msg}`) })
    void before
  })
  if (issues.length > 0) {
    const shown = issues.slice(0, 8).join('; ') + (issues.length > 8 ? ` …and ${issues.length - 8} more` : '')
    return fail('INVALID_EDIT', `edit refused, nothing changed — ${shown}`, { issues })
  }
  const checked = validateDoc(next)
  if (!checked.ok) return fail('INVALID_EDIT', `edit refused, nothing changed — ${issuesMessage(checked.issues, 8)}`, { issues: checked.issues })
  next.revision = doc.revision + 1
  next.updatedAt = at
  next.run.seq = (doc.run.seq ?? 0) + 1
  return succeed(next, `Applied ${ops.length} edit(s); revision is now ${next.revision}.`)
}

/** Board-ready projection of the document (no secrets, plain JSON). */
export function view(doc) {
  if (!doc) return null
  const focus = activeFocus(doc)
  return {
    id: doc.id,
    title: doc.title,
    revision: doc.revision,
    updatedAt: doc.updatedAt,
    meta: doc.meta ?? null,
    run: clone(doc.run),
    goals: clone(doc.goals),
    focused: focus ? { goalId: focus.goal.id, flowId: focus.flow.id, stepId: focus.step.id, cursor: [...focus.flow.cursor] } : null,
  }
}
