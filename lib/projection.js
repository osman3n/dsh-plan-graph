// The session projection (v2): whether the goal planner is armed for this
// session, which plan it is attached to, and a refetch counter. Attachment lives
// in the session log; the plan itself lives in the workspace store.

export const PROJECTION_KEY = 'plangraph'
export const STATE_VERSION = 1
export const COMMAND_NAME = 'graphy'

const passthrough = Object.freeze({ parse: (value) => value })
const stateSchema = passthrough
const viewSchema = passthrough

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const ID_RE = /^[a-z][a-z0-9-]{0,47}$/

function slugify(text) {
  const slug = String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '')
  return slug.length >= 1 && ID_RE.test(slug) ? slug : null
}

export function initState() {
  return { active: false, graphId: null, touch: 0 }
}

const touchOf = (state) => (Number.isSafeInteger(state.touch) && state.touch >= 0 ? state.touch : 0)
const stringOrNull = (v) => (typeof v === 'string' && v.length > 0 ? v : null)
const bump = (state) => ({ ...state, touch: touchOf(state) + 1 })

export function submittedGraphId(plan) {
  if (!isPlainObject(plan)) return null
  if (typeof plan.id === 'string' && ID_RE.test(plan.id)) return plan.id
  return slugify(plan.title)
}

function callArguments(event) {
  const raw = event?.data?.arguments
  if (isPlainObject(raw)) return raw
  if (typeof raw !== 'string' || raw.length === 0) return undefined
  try {
    const parsed = JSON.parse(raw)
    return isPlainObject(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

export function applyEvent(state, event) {
  const type = event?.type
  const data = event?.data
  if (type === 'command/run') {
    if (data?.name !== COMMAND_NAME) return state
    const words = typeof data.args === 'string' ? data.args.trim().split(/\s+/).filter(Boolean) : []
    const verb = words[0]
    if (verb === 'off') return state.active === false ? state : { ...state, active: false }
    if (verb === 'open' && typeof words[1] === 'string' && words[1].length > 0) {
      return { active: true, graphId: words[1], touch: touchOf(state) + 1 }
    }
    if (state.active === true) return state
    return { ...state, active: true }
  }
  if (type === 'tool/call') {
    const name = data?.name
    if (name === 'plan_goal_submit') {
      const args = callArguments(event)
      const plan = isPlainObject(args?.plan) ? args.plan : undefined
      if (plan === undefined) return state
      const graphId = submittedGraphId(plan)
      const base = state.active === true ? state : { ...state, graphId: graphId ?? state.graphId }
      return { ...base, graphId: graphId ?? base.graphId, touch: touchOf(state) + 1 }
    }
    if (
      name === 'plan_goal_edit' || name === 'plan_goal_next' || name === 'plan_goal_focus' ||
      name === 'plan_goal_stage' || name === 'plan_goal_confirm' || name === 'plan_goal_release'
    ) {
      return bump(state)
    }
    return state
  }
  return state
}

export function viewState(state) {
  return {
    active: state?.active === true,
    graphId: stringOrNull(state?.graphId),
    touch: touchOf(state ?? {}),
  }
}

export function projectionDefinition() {
  return {
    key: PROJECTION_KEY,
    stateVersion: STATE_VERSION,
    stateSchema,
    init: () => initState(),
    apply: (state, event) => applyEvent(isPlainObject(state) ? state : initState(), event),
    wire: { viewSchema, view: (state) => viewState(state) },
  }
}
