// Host side of the plan graph panel: the Typert manifest and the service.
//
// Source of truth: docs/protocol.md §16 (the eleven methods) and §17 (the
// envelope), plus §14 for the two behaviours of `approve`. Where this file and
// those documents differ, the document wins and this file is the bug.
//
// This is the ONLY browser-to-host crossing the plugin has. The browser never
// reads a graph file; it calls one of eleven methods and gets an envelope back.
//
// The manifest is hand-rolled, exactly like plugins/workflow-kit/lib/panel.js:
// importing a harness package to build it would not resolve from a profile
// bundle, and the descriptors are duck-typed objects anyway (`{parse}` stands in
// for a zod schema, which the registry only ever calls `.parse()` on).

import {
  advanceRun,
  allowedToolsOf,
  applyOps,
  findNode,
  isPlainObject,
  refusal,
  reviewRun,
  rejectReview,
  releaseHumanGate,
  slugify,
  startNodeId,
  startRun,
  validateGraph,
} from './graph.js'
import { applyEvent, projectionDefinition } from './projection.js'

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

const METHODS = Object.freeze([
  'list',
  'load',
  'save',
  'submit',
  'approve',
  'reject',
  'state',
  'expand',
  'frame',
  /* NOT `remove`: the gateway turns every method here into an accessor on its
   * RemoteNamespaceService, and that class already defines `remove(kind,
   * method, token)` to unmount methods. A colliding name throws at mount with
   * "method \"plangraph/remove\" conflicts with its namespace service" and the
   * client dies on load. `discard` is the same operation under a free name. */
  'discard',
  'glance',
])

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

function fail(code, message, details = {}) {
  return { ok: false, code, message, details }
}

function notFound(graphId, dir) {
  return fail('PLAN_GRAPH_NOT_FOUND', `No plan graph "${graphId}" in ${dir}. Nothing was changed.`, { graphId, dir })
}

function invalid(problems) {
  const lines = problems.map((problem) => `${problem.path || '/'} [${problem.code}] ${problem.detail}`)
  return fail(
    'PLAN_GRAPH_INVALID',
    [`The plan has ${problems.length} problem(s). Fix them, then save or approve it.`, ...lines].join('\n'),
    { problems },
  )
}

function storeWrite(path, error) {
  const reason = error instanceof Error ? error.message : String(error)
  return fail('PLAN_GRAPH_STORE_WRITE', `Could not write ${path} (${reason}). The previous graph is intact and the run state is unchanged.`, {
    path,
    reason,
  })
}

/**
 * The refusal for a write whose base revision does not match the file.
 *
 * Three different situations reach this function and they are not the same
 * sentence: a caller that sent an older revision needs to re-read, a caller that
 * sent none has a bug in how it called us, and a caller that sent something that
 * is not a number sent the wrong type. A single template would have to say
 * "Revision undefined is no longer current", which is what it used to say.
 */
function stale(baseRevision, revision) {
  const shown = Number.isSafeInteger(baseRevision) ? String(baseRevision) : ''
  if (shown === '') {
    const why = baseRevision === undefined || baseRevision === null
      ? 'the save did not say which revision it was based on'
      : `the base revision was ${JSON.stringify(baseRevision)}, which is not a revision number`
    return fail(
      'PLAN_GRAPH_STALE_REVISION',
      `The graph is at revision ${revision}, but ${why}. Call plan_graph_read, then reapply the change against the revision it returns.`,
      { baseRevision: baseRevision === undefined ? null : baseRevision, revision },
    )
  }
  return fail(
    'PLAN_GRAPH_STALE_REVISION',
    `Revision ${shown} is no longer current; the graph is at revision ${revision}. Call plan_graph_read, then reapply the change.`,
    { baseRevision: Number(baseRevision), revision },
  )
}

function notRunning(status) {
  return fail('PLAN_GRAPH_NOT_RUNNING', `The plan graph is not running (status ${status}). Ask the user to approve it, then call plan_graph_read.`, {
    status,
  })
}

/**
 * The panel-facing service.
 *
 * `bridge` is the object index.js owns:
 *   bridge.storeFor(agent)         → GraphStore | undefined
 *   bridge.attached(agent)         → graphId | null
 *   bridge.attach(agent, graphId)  → record attachment
 *   bridge.setGuard(agent, graph)  → write the guard cache
 *   bridge.clearGuard(agent)       → drop the guard cache
 *   bridge.sessionFor(sessionId)   → Agent | undefined (for the note injection)
 *   bridge.inject(agent, text)     → queue one notice for the model
 *   bridge.effectiveMode(graph)    → 'enforce' | 'advisory'
 *   bridge.config                  → normalized host config
 *   bridge.log(message)            → one log line
 *   bridge.workspaceRoot(agent)    → absolute cwd
 *   bridge.agentFor(sessionId)     → the agent the caller is acting for
 */
export class PlanGraphPanelService {
  #bridge

  constructor(bridge) {
    this.#bridge = bridge
    this.typertRemote = Object.freeze({ service: this, serviceKey: SERVICE_KEY, namespace: NAMESPACE })
  }

  #store(payload) {
    const agent = this.#bridge.agentFor(payload?.sessionId)
    return { agent, store: this.#bridge.storeFor(agent) }
  }

  // --------------------------------------------------------------------- list

  async list(payload = {}) {
    const { agent, store } = this.#store(payload)
    if (store === undefined) {
      return fail('PLAN_GRAPH_NO_SESSION', 'No workspace session: the plan graph needs a session with a working directory.', {})
    }
    const listing = await store.list()
    const attached = this.#bridge.attached(agent)
    return ok(`${listing.graphs.length} graph(s) in ${listing.dir}.`, {
      dir: listing.dir,
      attached,
      graphs: listing.graphs,
    })
  }

  // --------------------------------------------------------------------- load

  async load(payload = {}) {
    const { store } = this.#store(payload)
    if (store === undefined) {
      return fail('PLAN_GRAPH_NO_SESSION', 'No workspace session: the plan graph needs a session with a working directory.', {})
    }
    const graphId = typeof payload?.graphId === 'string' ? payload.graphId.trim() : ''
    if (graphId === '') return notFound('', store.displayDir)
    const graph = await store.read(graphId).catch(() => undefined)
    if (graph === undefined) return notFound(graphId, store.displayDir)
    return ok(`Revision ${graph.revision}.`, { graph, dir: store.displayDir })
  }

  // --------------------------------------------------------------------- save

  async save(payload = {}) {
    const { agent, store } = this.#store(payload)
    if (store === undefined) {
      return fail('PLAN_GRAPH_NO_SESSION', 'No workspace session: the plan graph needs a session with a working directory.', {})
    }
    const graphId = typeof payload?.graphId === 'string' ? payload.graphId.trim() : ''
    if (graphId === '') return notFound('', store.displayDir)
    const existing = await store.read(graphId).catch(() => undefined)
    if (existing === undefined) return notFound(graphId, store.displayDir)

    const revision = Number.isSafeInteger(existing.revision) ? existing.revision : 0
    const baseRevision = payload?.baseRevision
    if (baseRevision !== revision) return stale(baseRevision, revision)

    const checked = validateGraph(payload?.graph, {
      maxNodes: this.#bridge.config.maxNodes,
      maxEdges: this.#bridge.config.maxEdges,
      workspaceRoot: this.#bridge.workspaceRoot(agent),
    })
    if (checked.problems.length > 0) return invalid(checked.problems)

    // The whole-graph save keeps the run and must respect the mid-run locks: a
    // user edit cannot delete the node the run is standing on or the edge it
    // arrived on, because the run would then point at something that is gone.
    const locked = checkMidRunLocks(existing, checked.graph)
    if (locked !== undefined) return locked

    const now = new Date().toISOString()
    const run = existing.run ?? null
    const active = run !== null && (run.status === 'running' || run.status === 'blocked')
    const nextRun = active
      ? { ...run, editedAt: now, editCount: (Number.isSafeInteger(run.editCount) ? run.editCount : 0) + 1 }
      : run
    const next = {
      ...checked.graph,
      id: graphId,
      revision: revision + 1,
      createdAt: existing.createdAt ?? now,
      updatedAt: now,
      run: nextRun,
    }
    /* The read above and this write are two awaits apart, so another save can
     * land in between. `expect` moves the comparison inside the write, where it
     * is serialised against every other writer in this process; without it two
     * saves that both read revision 1 both answered "Revision 2 saved" and one
     * of them was silently lost. A lost race is the same refusal a stale base
     * revision already produces, because it is the same fact. */
    let written
    try {
      written = await store.write(next, { expect: revision })
    } catch (error) {
      return storeWrite(store.pathFor(graphId), error)
    }
    if (written.stored === false) return stale(baseRevision, written.actual)
    if (this.#bridge.attached(agent) === graphId) this.#bridge.setGuard(agent, next)
    return ok(`Revision ${next.revision} saved.`, { revision: next.revision })
  }

  // ------------------------------------------------------------------- submit

  async submit(payload = {}) {
    const { agent, store } = this.#store(payload)
    if (store === undefined) {
      return fail('PLAN_GRAPH_NO_SESSION', 'No workspace session: the plan graph needs a session with a working directory.', {})
    }
    const checked = validateGraph(payload?.graph, {
      maxNodes: this.#bridge.config.maxNodes,
      maxEdges: this.#bridge.config.maxEdges,
      workspaceRoot: this.#bridge.workspaceRoot(agent),
    })
    if (checked.problems.length > 0) return invalid(checked.problems)

    const draft = checked.graph
    const requestedId = typeof draft.id === 'string' && draft.id.length > 0 ? draft.id : null
    if (requestedId !== null && (await store.has(requestedId))) {
      const existing = await store.read(requestedId).catch(() => undefined)
      if (existing !== undefined && (existing.run?.status === 'running' || existing.run?.status === 'blocked')) {
        return fail(
          'PLAN_GRAPH_BUSY',
          `Graph "${requestedId}" has a run in progress (status ${existing.run.status}). Finish it, or submit under a different id.`,
          { graphId: requestedId, status: existing.run.status },
        )
      }
    }
    const graphId = requestedId ?? (await store.allocateId(slugify(draft.title)))
    const previous = await store.read(graphId).catch(() => undefined)
    const now = new Date().toISOString()
    const revision = previous === undefined ? 1 : (Number.isSafeInteger(previous.revision) ? previous.revision : 0) + 1
    const graph = {
      ...draft,
      id: graphId,
      revision,
      createdAt: previous === undefined ? now : (previous.createdAt ?? now),
      updatedAt: now,
      run: reviewRun(),
    }
    /* A submit computes the next revision from a read, so two submits racing for
     * the same id would both claim the same number and one would vanish. `expect:
     * 0` says "this graph must not exist yet"; when it does, the second submit is
     * refused and the caller is told the plan is already there. */
    let written
    try {
      written = await store.write(graph, { expect: previous === undefined ? 0 : previous.revision })
    } catch (error) {
      return storeWrite(store.pathFor(graphId), error)
    }
    if (written.stored === false) {
      return fail(
        'PLAN_GRAPH_STALE_REVISION',
        `Graph "${graphId}" was created by another submit while this one was being prepared. Call plan_graph_read to see it, then submit under a different id.`,
        { graphId, revision: written.actual },
      )
    }
    this.#bridge.attach(agent, graphId)
    this.#bridge.clearGuard(agent)
    const startId = startNodeId(graph)
    const startNode = startId === null ? undefined : findNode(graph, startId)
    return ok(`Saved as revision ${revision}. The user approves it in the overlay.`, {
      graphId,
      revision,
      start:
        startNode === undefined
          ? null
          : { id: startNode.id, kind: startNode.kind, title: startNode.title },
    })
  }

  // ------------------------------------------------------------------ approve

  async approve(payload = {}) {
    const { agent, store } = this.#store(payload)
    if (store === undefined) {
      return fail('PLAN_GRAPH_NO_SESSION', 'No workspace session: the plan graph needs a session with a working directory.', {})
    }
    const graphId = typeof payload?.graphId === 'string' ? payload.graphId.trim() : ''
    if (graphId === '') return notFound('', store.displayDir)
    const graph = await store.read(graphId).catch(() => undefined)
    if (graph === undefined) return notFound(graphId, store.displayDir)

    const revision = Number.isSafeInteger(graph.revision) ? graph.revision : 0
    if (payload?.baseRevision !== revision) return stale(payload?.baseRevision, revision)

    const run = graph.run
    const status = typeof run?.status === 'string' ? run.status : 'none'

    if (status === 'review') {
      const started = startRun(graph, { now: new Date().toISOString(), dir: store.displayDir })
      if (started.refusal !== undefined) return started.refusal
      const now = new Date().toISOString()
      const next = { ...started.graph, updatedAt: now }
      /* `expect` closes the read-then-write window the same way save() does: a
       * decision that was made against revision N must not overwrite revision
       * N+1 that landed while it was being made. */
      let written
      try {
        written = await store.write(next, { expect: revision })
      } catch (error) {
        return storeWrite(store.pathFor(graphId), error)
      }
      if (written.stored === false) return stale(payload?.baseRevision, written.actual)
      if (this.#bridge.attached(agent) === graphId) this.#bridge.setGuard(agent, next)
      const startNode = findNode(next, started.cursor)
      if (startNode !== undefined) {
        this.#bridge.wake(
          agent,
          `plan-graph: graph "${graphId}" was approved at revision ${next.revision}. Start at node "${startNode.id}" ` +
            `(${startNode.kind}): ${startNode.instruction}`,
        )
      }
      return ok(`Approved. The run starts at node "${started.cursor}".`, {
        status: next.run.status,
        cursor: started.cursor,
      })
    }

    if (status === 'running') {
      const released = releaseHumanGate(graph, { node: payload?.node, note: payload?.note }, {
        now: new Date().toISOString(),
        dir: store.displayDir,
      })
      if (released.refusal !== undefined) return released.refusal
      const next = { ...released.graph, updatedAt: new Date().toISOString() }
      /* `expect` closes the read-then-write window the same way save() does: a
       * decision that was made against revision N must not overwrite revision
       * N+1 that landed while it was being made. */
      let written
      try {
        written = await store.write(next, { expect: revision })
      } catch (error) {
        return storeWrite(store.pathFor(graphId), error)
      }
      if (written.stored === false) return stale(payload?.baseRevision, written.actual)
      if (this.#bridge.attached(agent) === graphId) this.#bridge.setGuard(agent, next)
      const note = typeof payload?.note === 'string' ? payload.note.trim() : ''
      const cursorNode = released.cursor === null ? undefined : findNode(next, released.cursor)
      const target =
        cursorNode === undefined
          ? 'the run is now finished.'
          : `the run continues at node "${cursorNode.id}" (${cursorNode.kind}): ${cursorNode.instruction}`
      this.#bridge.wake(agent, `plan-graph: the user released the human gate${note === '' ? '' : ` with a note: ${note}`}. Now ${target}`)
      return ok('Gate released.', { status: next.run.status, cursor: released.cursor })
    }

    return notRunning(status)
  }

  // ------------------------------------------------------------------- reject

  async reject(payload = {}) {
    const { agent, store } = this.#store(payload)
    if (store === undefined) {
      return fail('PLAN_GRAPH_NO_SESSION', 'No workspace session: the plan graph needs a session with a working directory.', {})
    }
    const graphId = typeof payload?.graphId === 'string' ? payload.graphId.trim() : ''
    if (graphId === '') return notFound('', store.displayDir)
    const graph = await store.read(graphId).catch(() => undefined)
    if (graph === undefined) return notFound(graphId, store.displayDir)

    const revision = Number.isSafeInteger(graph.revision) ? graph.revision : 0
    if (payload?.baseRevision !== revision) return stale(payload?.baseRevision, revision)

    const rejected = rejectReview(graph)
    if (rejected.refusal !== undefined) return rejected.refusal
    const now = new Date().toISOString()
    const next = { ...rejected.graph, updatedAt: now }
    let written
    try {
      written = await store.write(next, { expect: revision })
    } catch (error) {
      return storeWrite(store.pathFor(graphId), error)
    }
    if (written.stored === false) return stale(payload?.baseRevision, written.actual)
    const note = typeof payload?.note === 'string' ? payload.note.trim() : ''
    this.#bridge.wake(
      agent,
      note === ''
        ? 'plan-graph: the user is still reviewing the graph. Do not advance; wait for approval.'
        : `plan-graph: the user is still reviewing the graph and said: ${note}`,
    )
    return ok('Kept in review.', { reviewRounds: rejected.reviewRounds })
  }

  // ------------------------------------------------------------------- remove

  /**
   * Delete a recorded graph: the file, its revision history, and its place in
   * the index. There is no undo, so the caller confirms first; the host does
   * not second-guess a delete the person already confirmed.
   *
   * A graph the session is ATTACHED to is a live fact, not a record. Deleting
   * it would leave the switch pointing at a file that no longer exists, so the
   * attachment is cleared and the guard released before the file goes — the
   * mode stays on (armed-but-empty is a real state) and simply has no plan.
   *
   * A run in flight is refused instead of being silently cancelled: the model
   * is holding a guard it believes is live, and pulling the file out from under
   * a running turn is a different operation with different consequences.
   */
  async discard(payload = {}) {
    const { agent, store } = this.#store(payload)
    if (store === undefined) {
      return fail('PLAN_GRAPH_NO_SESSION', 'No workspace session: the plan graph needs a session with a working directory.', {})
    }
    const graphId = typeof payload?.graphId === 'string' ? payload.graphId.trim() : ''
    if (graphId === '') return notFound('', store.displayDir)
    const graph = await store.read(graphId).catch(() => undefined)
    if (graph === undefined) return notFound(graphId, store.displayDir)

    const status = typeof graph?.run?.status === 'string' ? graph.run.status : 'none'
    if (status === 'running' || status === 'blocked') {
      return fail(
        'PLAN_GRAPH_RUN_ACTIVE',
        `The plan graph is ${status}, so it cannot be deleted. Finish the run, or stop it first.`,
        { graphId, status },
      )
    }
    /* A finished run is history, and history is exactly what a person may want
       to clear. Deleting it is allowed; the tool notice says so, because a
       shipped plan that vanishes without a word looks like a bug. */
    const hadRun = status === 'completed' || status === 'failed' || status === 'aborted'

    if (this.#bridge.attached(agent) === graphId) {
      this.#bridge.attach(agent, '')
      this.#bridge.clearGuard(agent)
    }

    let existed = false
    try {
      existed = await store.remove(graphId)
    } catch (error) {
      return storeWrite(store.pathFor(graphId), error)
    }
    if (!existed) return notFound(graphId, store.displayDir)
    /* Say what was lost. Deleting a shipped plan and deleting a draft look
       identical in the list afterwards, and only one of them is worth a
       sentence. */
    const message = hadRun
      ? `Deleted graph "${graphId}" and its ${status} run history.`
      : `Deleted graph "${graphId}".`
    return ok(message, { graphId, hadRun, status })
  }

  // -------------------------------------------------------------------- state

  async state(payload = {}) {
    const { agent, store } = this.#store(payload)
    if (store === undefined) {
      return fail('PLAN_GRAPH_NO_SESSION', 'No workspace session: the plan graph needs a session with a working directory.', {})
    }
    const attached = this.#bridge.attached(agent)
    const requested = typeof payload?.graphId === 'string' && payload.graphId.trim().length > 0 ? payload.graphId.trim() : attached
    if (requested === null || requested === undefined) {
      return ok('No graph attached.', {
        attached: false,
        graphId: null,
        title: null,
        status: null,
        cursor: null,
        cursorKind: null,
        seq: 0,
        revision: 0,
        mode: this.#bridge.config.advisory === true ? 'advisory' : 'enforce',
        nodeCount: 0,
      })
    }
    const graph = await store.read(requested).catch(() => undefined)
    if (graph === undefined) {
      // The strip still needs to render "graph not found" rather than nothing.
      return ok('No graph attached.', {
        attached: false,
        graphId: requested,
        title: null,
        status: null,
        cursor: null,
        cursorKind: null,
        seq: 0,
        revision: 0,
        mode: this.#bridge.config.advisory === true ? 'advisory' : 'enforce',
        nodeCount: 0,
        missing: true,
      })
    }
    const run = graph.run
    const status = typeof run?.status === 'string' ? run.status : null
    const node = status === 'running' || status === 'blocked' ? findNode(graph, run?.cursor) : undefined
    return ok(`Graph "${graph.id}" is ${status ?? 'unattached'}.`, {
      attached: requested === attached,
      graphId: graph.id ?? requested,
      title: graph.title ?? null,
      status,
      cursor: node === undefined ? null : node.id,
      cursorKind: node === undefined ? null : node.kind,
      seq: Number.isSafeInteger(run?.seq) ? run.seq : 0,
      revision: Number.isSafeInteger(graph.revision) ? graph.revision : 0,
      // The EFFECTIVE mode: a file saying "enforce" reports "advisory" on a host
      // configured advisory: true (§16).
      mode: this.#bridge.effectiveMode(graph),
      nodeCount: Array.isArray(graph.nodes) ? graph.nodes.length : 0,
    })
  }

  // ------------------------------------------------------------------- glance

  /**
   * "Is there something to look at right now?" — the one question the browser
   * cannot answer for itself.
   *
   * The session projection carries attachment only (protocol.md §20): `active`,
   * `graphId`, `touch`. It deliberately does NOT carry the run status, because a
   * status in the projection would be a second copy of the graph file that can
   * disagree with it. So when a turn ends the client knows a graph exists, but
   * not whether that graph is now waiting for its owner.
   *
   * This is that missing bit and nothing else: read the attached graph, report
   * its status. It changes nothing, and an absent or unreadable graph reports
   * `status: null` rather than an error — nothing to show is not a failure.
   */
  async glance(payload = {}) {
    const { agent, store } = this.#store(payload)
    if (store === undefined) return ok('No workspace session.', { graphId: null, status: null })
    const requested =
      typeof payload?.graphId === 'string' && payload.graphId.trim().length > 0
        ? payload.graphId.trim()
        : this.#bridge.attached(agent)
    if (requested === null || requested === undefined) return ok('No graph attached.', { graphId: null, status: null })
    const graph = await store.read(requested).catch(() => undefined)
    if (graph === undefined) return ok(`Graph "${requested}" is not on disk.`, { graphId: requested, status: null })
    return ok(`Graph "${graph.id}" is ${graph.run?.status ?? 'unattached'}.`, {
      graphId: graph.id ?? requested,
      status: typeof graph.run?.status === 'string' ? graph.run.status : null,
    })
  }

  // ------------------------------------------------------------------- expand

  /**
   * Turn a rough note into a node the plan can actually run (§22).
   *
   * The host does the model call and the parsing; the browser only has to send
   * the phrase and the step kind. Nothing is written: the caller puts the
   * result in an undo step the user can throw away.
   */
  async expand(payload = {}) {
    const phrase = typeof payload?.phrase === 'string' ? payload.phrase.trim() : ''
    const kind = typeof payload?.kind === 'string' ? payload.kind : 'task'
    const title = typeof payload?.title === 'string' ? payload.title : ''
    if (phrase.length === 0 && title.length === 0) {
      return refusal('PLAN_GRAPH_INVALID', {
        problems: [{ path: '/phrase', code: 'missing', detail: 'there is nothing to expand yet' }],
      })
    }
    if (phrase.length > 2000) {
      return refusal('PLAN_GRAPH_INVALID', {
        problems: [{ path: '/phrase', code: 'length', detail: 'a rough note is at most 2000 characters' }],
      })
    }
    const expander = this.#bridge.expand
    if (expander === undefined || typeof expander.node !== 'function') {
      return refusal('PLAN_GRAPH_NO_MODEL', { reason: 'no-llm' })
    }
    const result = await expander.node({ phrase, kind, title })
    if (result.ok !== true) return refusal('PLAN_GRAPH_NO_MODEL', { reason: result.reason })
    return ok('Expanded. Nothing was saved: the editor keeps it as an undo step.', { node: result.node })
  }

  // -------------------------------------------------------------------- frame

  /**
   * Turn a rough goal into the plan's start and expected result (§22).
   *
   * The editor has no separate goal box: the material is whatever the user has
   * already written — a `goal` if a caller sends one, otherwise the two fields
   * being drafted, otherwise just the plan title. A framing drafted from the
   * title alone is thin, but it is still more useful than a dead button, and
   * the editor shows the result as an undo step either way.
   */
  async frame(payload = {}) {
    const title = typeof payload?.title === 'string' ? payload.title : ''
    const parts = []
    if (typeof payload?.goal === 'string' && payload.goal.trim().length > 0) parts.push(payload.goal.trim())
    if (typeof payload?.start === 'string' && payload.start.trim().length > 0) parts.push(payload.start.trim())
    if (typeof payload?.expectedResult === 'string' && payload.expectedResult.trim().length > 0) {
      parts.push(payload.expectedResult.trim())
    }
    if (parts.length === 0 && title.trim().length > 0) parts.push(title.trim())
    const goal = parts.join('\n')
    if (goal.length === 0) {
      return refusal('PLAN_GRAPH_INVALID', {
        problems: [{ path: '/goal', code: 'missing', detail: 'there is no goal to frame yet' }],
      })
    }
    if (goal.length > 2000) {
      return refusal('PLAN_GRAPH_INVALID', {
        problems: [{ path: '/goal', code: 'length', detail: 'a rough goal is at most 2000 characters' }],
      })
    }
    const expander = this.#bridge.expand
    if (expander === undefined || typeof expander.framing !== 'function') {
      return refusal('PLAN_GRAPH_NO_MODEL', { reason: 'no-llm' })
    }
    const result = await expander.framing({ goal, title })
    if (result.ok !== true) return refusal('PLAN_GRAPH_NO_MODEL', { reason: result.reason })
    return ok('Framed. Nothing was saved: the editor keeps it as an undo step.', { framing: result.framing })
  }
}

/**
 * The mid-run locks of §9 applied to a whole-graph user save: the cursor node
 * and the edge the run arrived on must still exist, and no remaining node may
 * lose its path from the start.
 */
function checkMidRunLocks(existing, candidate) {
  const run = existing.run
  if (!isPlainObject(run) || (run.status !== 'running' && run.status !== 'blocked')) return undefined
  const cursor = typeof run.cursor === 'string' ? run.cursor : null
  if (cursor !== null && findNode(candidate, cursor) === undefined) {
    return fail(
      'PLAN_GRAPH_LOCKED',
      `Cannot remove the node "${cursor}": the run is standing on it. Nothing was written.`,
      { operation: 'remove a node', target: cursor, reason: 'the run is standing on that node.' },
    )
  }
  const path = Array.isArray(run.path) ? run.path : []
  const last = path[path.length - 1]
  const arrival = isPlainObject(last) && typeof last.via === 'string' ? last.via : null
  if (arrival !== null) {
    const stillThere = (Array.isArray(candidate.edges) ? candidate.edges : []).some((edge) => edge.id === arrival)
    if (!stillThere) {
      return fail(
        'PLAN_GRAPH_LOCKED',
        `Cannot remove the edge "${arrival}": the run arrived on it. Nothing was written.`,
        { operation: 'remove an edge', target: arrival, reason: 'the run arrived on that edge.' },
      )
    }
  }
  return undefined
}

export { projectionDefinition, applyEvent, allowedToolsOf, advanceRun, applyOps }
