// Host side of the Goal board panel: the Typert manifest and the service.
// The browser never reads plan files; every change goes through the engine here
// (approve is the user's gate, confirm/release are the user's confirmations).

import { approvePlan, confirmPlan, discardDraft, releasePlan, view } from './engine.js'
import { buildWorkflow } from './workflow-export.js'

export const PACKAGE_NAME = '@osman3n/dsh-plan-graph'
export const SERVICE_KEY = 'plangraph'
export const NAMESPACE = 'plangraph'

const identity = (value) => value
const strictSchema = { parse: identity }
const codec = (typeSymbol) => ({ mode: 'strict', typeSymbol, create: () => strictSchema })

const PAYLOAD = Object.freeze({
  name: 'payload',
  wire: 'payload',
  source: 'json',
  acceptsUndefined: true,
  codec: codec(`${PACKAGE_NAME}#plangraph/payload`),
})

const METHODS = Object.freeze(['list', 'load', 'state', 'approve', 'discard', 'confirm', 'release'])

export const PANEL_INVOCATIONS = Object.freeze(
  METHODS.map((method) =>
    Object.freeze({
      id: `${PACKAGE_NAME}#plangraph/${method}`,
      service: SERVICE_KEY,
      namespace: NAMESPACE,
      method,
      invocation: { kind: 'direct' },
      parameters: [PAYLOAD],
      result: codec(`${PACKAGE_NAME}#plangraph/${method}/result`),
    }),
  ),
)

export const PANEL_MANIFEST = Object.freeze({
  package: PACKAGE_NAME,
  face: 'host',
  schemas: [],
  invocations: PANEL_INVOCATIONS,
  model: { services: [], events: [], objects: [] },
})

const ok = (message, payload = {}) => ({ ok: true, message, ...payload })
const fail = (code, message, details = {}) => ({ ok: false, code, message, details })

export class PlanGraphPanelService {
  #bridge

  constructor(bridge) {
    this.#bridge = bridge
    this.typertRemote = Object.freeze({ service: this, serviceKey: SERVICE_KEY, namespace: NAMESPACE })
  }

  #ctx(payload) {
    const agent = this.#bridge.agentFor(payload?.sessionId)
    const store = this.#bridge.storeFor(agent)
    return { agent, store, attached: this.#bridge.attached(agent) }
  }

  #noSession() {
    return fail('NO_SESSION', 'No workspace session: the goal board needs a session with a working directory.')
  }

  async #open(payload) {
    const { agent, store, attached } = this.#ctx(payload)
    if (store === undefined) return { failure: this.#noSession() }
    const id = typeof payload?.graphId === 'string' && payload.graphId.length > 0 ? payload.graphId : typeof payload?.id === 'string' && payload.id.length > 0 ? payload.id : typeof attached === 'string' ? attached : null
    if (id === null) return { failure: fail('NO_PLAN', 'No goal plan is attached to this session yet.') }
    const res = await store.read(id)
    if (res.ok !== true) return { failure: fail(res.code ?? 'READ_FAILED', res.message ?? 'could not read the plan', res.issues ? { issues: res.issues } : {}) }
    return { agent, store, doc: res.doc }
  }

  async #commit(opened, res, wakeText) {
    if (res.ok !== true) return res
    const written = await opened.store.write(res.doc)
    if (written.ok !== true) return written
    this.#bridge.setDoc(opened.agent, res.doc)
    if (wakeText || res.wake === true) {
      try {
        this.#bridge.wake?.(opened.agent, res.wake === true ? res.message : wakeText)
      } catch {
        /* waking is best effort */
      }
    }
    return ok(res.message, { doc: res.doc, board: view(res.doc) })
  }

  async list(payload = {}) {
    const { agent, store, attached } = this.#ctx(payload)
    if (store === undefined) return this.#noSession()
    const graphs = Array.isArray(store.list()) ? store.list() : []
    return ok(`${graphs.length} plan(s) in this workspace`, {
      graphs: graphs.map((g) => ({ id: g.id, title: g.title ?? g.id, revision: g.revision ?? 1, updatedAt: g.updatedAt ?? null })).sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''))),
      attached: typeof attached === 'string' ? attached : null,
      dir: store.dir ?? null,
    })
  }

  async load(payload = {}) {
    const opened = await this.#open(payload)
    if (opened.failure) return opened.failure
    this.#bridge.setDoc(opened.agent, opened.doc)
    let workflow = null
    try {
      workflow = buildWorkflow(opened.doc).capsule
    } catch {
      /* the plan is readable but cannot be exported as a workflow right now */
    }
    return ok('loaded', { doc: opened.doc, board: view(opened.doc), attached: opened.doc.id, workflow })
  }

  async state(payload = {}) {
    const opened = await this.#open(payload)
    if (opened.failure) return opened.failure
    return ok('state', {
      id: opened.doc.id,
      revision: opened.doc.revision,
      run: opened.doc.run.status,
      board: view(opened.doc),
    })
  }

  async approve(payload = {}) {
    const opened = await this.#open(payload)
    if (opened.failure) return opened.failure
    const before = opened.doc
    const res = approvePlan(before, { now: new Date().toISOString() })
    if (res.ok !== true) return res
    const focus = res.ok ? res.doc.run.focus : null
    const wake = focus ? `The user approved the plan "${res.doc.title}" in the Goal board. The run is active. Next: call plan_goal_focus with goalId "${focus.goalId}" and flowId "${focus.flowId}", then follow the focused step's instruction.` : `The user approved the plan "${res.doc.title}" in the Goal board.`
    return this.#commit(opened, res, wake)
  }

  async discard(payload = {}) {
    const opened = await this.#open(payload)
    if (opened.failure) return opened.failure
    const res = discardDraft(opened.doc, { now: new Date().toISOString() })
    return this.#commit(opened, res, null)
  }

  async confirm(payload = {}) {
    const opened = await this.#open(payload)
    if (opened.failure) return opened.failure
    const res = confirmPlan(opened.doc, payload, { now: new Date().toISOString() })
    return this.#commit(opened, res, `The user confirmed a human condition of plan "${opened.doc.title}" in the Goal board. Read the plan with plan_goal_read and continue the focused step with plan_goal_next.`)
  }

  async release(payload = {}) {
    const opened = await this.#open(payload)
    if (opened.failure) return opened.failure
    const res = releasePlan(opened.doc, payload, { now: new Date().toISOString() })
    return this.#commit(opened, res, `The user confirmed the focused human step of plan "${opened.doc.title}" in the Goal board. Continue with plan_goal_next.`)
  }
}

export { fail, ok, view }
