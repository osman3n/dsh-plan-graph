// Tool guard for v2. Synchronous, reads an in-memory per-session entry written
// whenever this process reads or writes a plan. No entry = no restriction.
// Restriction applies only while a concrete step is focused: its `tools` array,
// when present, is the allowlist. `null`/missing means unrestricted.

import { isTerminal } from './model.js'
import { activeFocus as focusOf } from './engine.js'

export const NEVER_BLOCKED = Object.freeze([
  'plan_goal_submit',
  'plan_goal_read',
  'plan_goal_edit',
  'plan_goal_focus',
  'plan_goal_next',
  'plan_goal_stage',
  'plan_goal_confirm',
  'plan_goal_release',
  'ask_user_question',
])

export function denialMessage(goal, flow, step, toolName, allowed) {
  const who = `goal "${goal.id}" / flow "${flow.id}" step "${step.id}" (${step.kind}) "${step.title}"`
  if (!Array.isArray(allowed) || allowed.length === 0) {
    return `plan-graph: ${who} allows no other tool. Finish it with plan_goal_next, or widen its tools with plan_goal_edit.`
  }
  return `plan-graph: ${who} does not allow "${toolName}". Allowed here: ${allowed.join(', ')}. Use an allowed tool, or widen tools with plan_goal_edit.`
}

export class GuardCache {
  constructor(options = {}) {
    this.entries = new Map()
    this.extraAllowed = Array.isArray(options.guardAllow) ? options.guardAllow.filter((n) => typeof n === 'string') : []
    this.defaultAdvisory = options.advisory === true
  }

  get neverBlocked() {
    return this.extraAllowed.length === 0 ? NEVER_BLOCKED : [...NEVER_BLOCKED, ...this.extraAllowed]
  }

  entryFor(sessionId) {
    return typeof sessionId === 'string' ? this.entries.get(sessionId) : undefined
  }

  clear(sessionId) {
    return typeof sessionId === 'string' ? this.entries.delete(sessionId) : false
  }

  clearAll() {
    this.entries.clear()
  }

  /** Write or clear the entry from a doc this process just read or wrote. */
  setFromDoc(sessionId, doc) {
    if (typeof sessionId !== 'string' || !doc) {
      this.entries.delete(sessionId)
      return false
    }
    const focus = focusOf(doc)
    const enforced = doc.run?.status === 'active' && doc.meta?.enforcement !== 'advisory' && !this.defaultAdvisory
    if (!focus || !enforced) {
      this.entries.delete(sessionId)
      return false
    }
    const { goal, flow, step } = focus
    this.entries.set(sessionId, {
      graphId: doc.id,
      revision: doc.revision,
      goalId: goal.id,
      flowId: flow.id,
      stepId: step.id,
      stepKind: step.kind,
      allowedTools: Array.isArray(step.tools) ? step.tools : null,
      advisory: false,
    })
    return true
  }

  check(execution) {
    if (!execution || typeof execution.name !== 'string') return undefined
    const toolName = execution.name
    if (this.neverBlocked.includes(toolName)) return undefined
    const entry = this.entryFor(execution.agent?.id)
    if (!entry || !Array.isArray(entry.allowedTools)) return undefined
    if (entry.allowedTools.includes(toolName)) return undefined
    return `plan-graph: the focused step "${entry.stepId}" (${entry.stepKind}) in ${entry.flowId} does not allow "${toolName}". Allowed here: ${
      entry.allowedTools.length === 0 ? '(none)' : entry.allowedTools.join(', ')
    }. Use an allowed tool, or widen tools with plan_goal_edit.`
  }

  describe(sessionId) {
    const e = this.entryFor(sessionId)
    if (!e) return 'The guard allows every tool right now.'
    if (!Array.isArray(e.allowedTools)) return `Focused step ${e.stepId}: every tool allowed.`
    return `Focused step ${e.stepId}: guard allows ${e.allowedTools.length === 0 ? 'no tools' : e.allowedTools.join(', ')}.`
  }
}

export function createGuard(cache) {
  return function planGoalGuard(execution) {
    try {
      return cache.check(execution)
    } catch {
      return undefined
    }
  }
}

const activeFocus = focusOf
export { activeFocus, isTerminal }
