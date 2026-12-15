// The system-prompt section for v2. It is rendered from the current plan file;
// the host keeps a snapshot per session and refreshes it after every read/write.

import { activeFocus as focusOf } from './engine.js'
import { collectSteps, TERMINAL_STAGES } from './model.js'

export const EMPTY_POLICY =
  'Goal planner (Graphy Planner) is ON for this session and no plan is attached yet. ' +
  'Before doing the work, describe it as a goal plan and call plan_goal_submit with { plan: { title, goals: [...] } }. ' +
  'A plan has goals in stages (planned, active, verify, achieved, blocked, dropped), each goal has one or more flows ' +
  '(alternative routes to achieve it), and a flow is a list of items: steps (task, check, human) and loops ' +
  '(items plus until conditions and maxIterations). Nothing runs until the user approves the draft in the Goal board.'

function stageLine(goal) {
  let line = `- ${goal.id} "${goal.title}" — ${goal.stage}`
  if (goal.parent) line += ` (parent ${goal.parent})`
  if (goal.stage === 'blocked' && goal.blockReason) line += `: ${goal.blockReason}`
  if (goal.stage === 'dropped' && goal.dropReason) line += `: ${goal.dropReason}`
  return line
}

function flowLine(flow) {
  const steps = collectSteps(flow.items)
  const cursor = flow.cursor && flow.cursor.length > 0 ? ` cursor=${flow.cursor.join('/')}` : ''
  const failure = flow.failure ? ` reason=${JSON.stringify(flow.failure)}` : ''
  return `    · ${flow.id} "${flow.title}" — ${flow.status}${cursor}${failure} (${steps.length} step${steps.length === 1 ? '' : 's'})`
}

export function renderPolicy(doc, { guardNote = '', sessionId } = {}) {
  const run = doc.run
  const lines = []
  lines.push(`Graphy Planner (goal model v2) is ON. Attached plan "${doc.title}" (${doc.id}), revision ${doc.revision}, run ${run.status}.`)
  lines.push('')
  const focus = focusOf(doc)
  if (run.status === 'draft') {
    lines.push(
      'This plan is a DRAFT awaiting the user: nothing runs until they press Approve in the Goal board. ' +
        'You may refine it with plan_goal_edit, replace it with plan_goal_submit, or wait for the approval notice. ' +
        'Do not start the work.',
    )
  } else if (run.status === 'done') {
    lines.push('The run is done (every goal achieved or dropped). plan_goal_next and plan_goal_focus are refused; a new plan may be submitted.')
  } else if (!focus) {
    lines.push(
      'No flow is focused. Pick an idle flow with plan_goal_focus({goalId, flowId}) — or answer the pending prerequisite in the Goal board.',
    )
  } else {
    const { goal, flow, step } = focus
    const allowed = Array.isArray(step.tools) ? step.tools : null
    lines.push('How this planner works:')
    lines.push(`- CURRENT FOCUS: goal ${goal.id} "${goal.title}" → flow ${flow.id} "${flow.title}" → step ${step.id} (${step.kind}) "${step.title}"${step.until ? ' (loop condition)' : ''}.`)
    if (step.instruction) lines.push(`- Do exactly this now: ${step.instruction}`)
    if (step.acceptance) lines.push(`- Acceptance for this step: ${step.acceptance}`)
    if (step.kind === 'human') lines.push('- This is a HUMAN step: if it is not confirmed yet, ask the person in your reply and end the turn; the board resumes it.')
    lines.push(`- Tools allowed on this step: ${allowed === null ? 'any' : allowed.length === 0 ? 'none (finish the step)' : allowed.join(', ')}.`)
    lines.push('- When the step is done (or failed), call plan_goal_next { outcome: "pass"|"fail", evidence: "..." }. A failed step fails the whole flow; another flow can be focused for the same goal.')
    lines.push('- Loop conditions: predicate conditions are judged by you and must be justified; check conditions use the last passing check step of the flow; human conditions wait for the person.')
    lines.push('- plan_goal_edit changes structure only (it is refused for running steps, finished flows and terminal goals).')
    lines.push('- plan_goal_stage { goalId, stage: "blocked"|"dropped"|"achieved", reason?, justification?, evidence? } records a stage outcome; achieved needs the goal in verify or acceptance already met.')
    lines.push('- plan_goal_read returns the live board (goals, flows, focus, conditions, confirmations).')
  }
  lines.push('')
  lines.push('All tools: plan_goal_submit, plan_goal_read, plan_goal_focus, plan_goal_next, plan_goal_edit, plan_goal_stage (plus the user-side plan_goal_confirm/plan_goal_release used by the board).')
  lines.push('')
  lines.push('Goals:')
  for (const goal of doc.goals) {
    lines.push(stageLine(goal))
    for (const flow of goal.flows) lines.push(flowLine(flow))
    if (goal.accept.length > 0) {
      lines.push(
        '    acceptance: ' +
          goal.accept
            .map((c, i) => `#${i} ${c.kind}${c.kind === 'human' ? (doc.run.confirmations[`${goal.id}:${i}`] ? ' (confirmed)' : ' (waiting)') : ''}${c.text ? ` — ${c.text}` : ''}`)
            .join(' | '),
      )
    }
  }
  if (guardNote) {
    lines.push('')
    lines.push(guardNote)
  }
  void sessionId
  return lines.join('\n')
}

export function terminalCount(doc) {
  return doc.goals.filter((g) => TERMINAL_STAGES.includes(g.stage)).length
}
