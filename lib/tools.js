// The four model-facing tools.
//
// Source of truth: docs/protocol.md §7 (submit), §8 (read), §9 (edit), §10
// (advance), §17 (envelope and codes). Where this file and that document
// differ, the document wins and this file is the bug.
//
// These are raw ToolDefinition objects, with no `@deepseek-ai/dsh-tools` import:
// plugins in this profile cannot resolve harness packages
// (plugins/workflow-kit/lib/tools.js:1-14 records the same rule).
//
// One rule shapes every handler: a refusal the model can fix with another call
// is a SUCCESSFUL tool call carrying `{ok:false, code, message, details}`, never
// a thrown error (§17). Throwing is reserved for an unexpected fault in the
// plugin itself.

import {
  MAX_JUDGEMENTS,
  advanceRun,
  applyOps,
  codePointLength,
  exitList,
  findNode,
  isPlainObject,
  outgoingEdges,
  reviewRun,
  slugify,
  startNodeId,
  validateGraph,
} from './graph.js'
import { join } from 'node:path'
import { stat } from 'node:fs/promises'

const TEXT = (text) => [{ type: 'text', text }]

const OK_SCHEMA = { type: 'object', additionalProperties: true }

/** Plural helper for the tiny counts these messages carry. */
function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`
}

function cursorLine(node) {
  return `${node.id} (${node.kind})`
}

function exitsLine(exits) {
  return plural(exits.length, 'exit', 'exits')
}

/** The submit result message is fixed by §7; only the revision varies. */
function submitMessage(revision) {
  return (
    `Saved as revision ${revision}. Work has not started: the user reviews and approves ` +
    `in the plan graph overlay. plan_graph_advance is refused until then.`
  )
}

function startSummary(graph, startId) {
  const node = startId === null ? undefined : findNode(graph, startId)
  if (node === undefined) return null
  return { id: node.id, kind: node.kind, title: node.title }
}

/**
 * The record a turn card paints, projected from a result the tool already
 * returned.
 *
 * `presentationMeta` is the core's own channel for exactly this: the JSON it
 * returns is persisted on `tool/result.meta` and reaches the client, so a card
 * survives a reload and a replay of the transcript without the plugin keeping a
 * store or republishing the graph. `@deepseek-ai/dsh-client-ui-schedule` solves
 * the same problem the same way.
 *
 * It reads the canonical result and nothing else. Adding a field to §7, §9 or
 * §10 has to be earned by the protocol, and a card is not a reason.
 *
 * Two rules, both enforced by the core:
 *   - the value must be LOSSLESS JSON (`snapshotJsonValue`); `null` means
 *     "publish nothing", while `undefined`, a Map or a class instance fails the
 *     whole tool call with `ToolOutputError`, not merely the card;
 *   - a refusal is a SUCCESSFUL call here (§17), so this runs for `ok:false` too
 *     and must stay quiet rather than describe work that did not happen.
 */
function turnMeta(value, kind, where, request) {
  if (!isPlainObject(value) || value.ok !== true) return null
  /* §10's result names no graph, on purpose: the advance happens to the graph
     the session is attached to, and repeating the id would be one more place
     for it to disagree. A card still needs one, so it comes from the argument
     when the caller was explicit and from the session projection otherwise —
     the client already holds that projection, and it is the authority on which
     graph is attached. */
  const asked = isPlainObject(request) && typeof request.graphId === 'string' ? request.graphId.trim() : ''
  const graphId = typeof value.graphId === 'string' && value.graphId.length > 0 ? value.graphId : asked
  /* Where the run stands: the cursor for an advance, the start node for a fresh
     submit, nothing for an edit. `plan_graph_edit` reports `start` too, so
     reading whichever one is present would have put the start node's name on an
     edit that moved nothing. */
  const landed =
    where === 'cursor'
      ? isPlainObject(value.cursor)
        ? value.cursor
        : null
      : where === 'start'
        ? isPlainObject(value.start)
          ? value.start
          : null
        : null
  const node = landed !== null && typeof landed.title === 'string' ? landed.title : ''
  /* `seq` is how many transitions the run has taken, and §10 drops it when
     nothing was recorded — so -1, which the card renders as silence, rather
     than a "0" that would be a claim. Submit and edit do not move a run. */
  const done = Number.isSafeInteger(value.seq) && value.seq >= 0 ? value.seq : -1
  return {
    planGraph: {
      kind,
      graphId,
      node,
      done,
      total: Number.isSafeInteger(value.nodeCount) ? value.nodeCount : -1,
    },
  }
}

/** Which card an advance produces, decided by where the run ended up. */
function advanceKind(value) {
  const cursor = isPlainObject(value.cursor) ? value.cursor : null
  if (cursor !== null && cursor.kind === 'human') return 'gated'
  if (value.status === 'blocked') return 'blocked'
  return 'advanced'
}

function editMessage(revision, graph) {
  const run = graph.run
  if (run !== null && run !== undefined && (run.status === 'running' || run.status === 'blocked')) {
    return `Revision ${revision} saved. The run continues from node "${String(run.cursor)}".`
  }
  if (run !== null && run !== undefined && run.status === 'review') {
    return `Revision ${revision} saved. The graph is still in review: the user approves it in the overlay.`
  }
  return `Revision ${revision} saved.`
}

function advanceMessage({ moved, finished, step, node, graph, status }) {
  if (step !== undefined && step.outcome === 'blocked') {
    return `Recorded blocked at node "${node.id}". The cursor stays there; call plan_graph_advance again when you can continue.`
  }
  if (step !== undefined && step.outcome === 'abort') {
    return `Recorded abort at node "${node.id}". The run is aborted; a new run needs a new plan_graph_submit.`
  }
  if (finished === true) {
    const verb = status === 'completed' ? 'complete' : status === 'failed' ? 'failed' : status
    return `Node "${node.id}" has no exit for this outcome; the run is ${verb}.`
  }
  const target = moved === null || moved === undefined ? undefined : findNode(graph, moved.to)
  const head = `Moved ${moved.from} -> ${moved.to} on ${moved.kind} ${moved.edgeId}.`
  if (target === undefined) return head
  const tail = target.kind === 'human' ? ' The user releases this node.' : ''
  return `${head} Cursor: ${cursorLine(target)}.${tail}`
}

/** `{graphId, revision, dir}` → the NOT_FOUND refusal for the active read path. */
function notFound(graphId, dir) {
  return {
    ok: false,
    code: 'PLAN_GRAPH_NOT_FOUND',
    message: `No plan graph "${graphId}" in ${dir}. Nothing was changed.`,
    details: { graphId, dir },
  }
}

function noSession() {
  return {
    ok: false,
    code: 'PLAN_GRAPH_NO_SESSION',
    message: 'No workspace session: the plan graph needs a session with a working directory.',
    details: {},
  }
}

function storeWrite(path, error) {
  return {
    ok: false,
    code: 'PLAN_GRAPH_STORE_WRITE',
    message: `Could not write ${path} (${error instanceof Error ? error.message : String(error)}). The previous graph is intact and the run state is unchanged.`,
    details: { path, reason: error instanceof Error ? error.message : String(error) },
  }
}

/**
 * The cursor as the model sees it in plan_graph_read and plan_graph_advance
 * (protocol.md §8, §10): the node summary, not the bare id, so a single
 * tool result is enough to work the node without another read.
 */
function cursorView(node) {
  if (node === undefined || node === null) return null
  return {
    id: node.id,
    kind: node.kind,
    title: node.title,
    instruction: node.instruction,
    acceptance: node.acceptance ?? null,
    tools: Array.isArray(node.tools) ? [...node.tools] : null,
  }
}

function invalid(problems) {
  const lines = problems.map((problem) => `${problem.path || '/'} [${problem.code}] ${problem.detail}`)
  return {
    ok: false,
    code: 'PLAN_GRAPH_INVALID',
    message: [`The plan has ${problems.length + ' problem(s)'}. Fix them, then save or approve it.`, ...lines].join('\n'),
    details: { problems },
  }
}

function busy(graphId, status) {
  return {
    ok: false,
    code: 'PLAN_GRAPH_BUSY',
    message: `Graph "${graphId}" has a run in progress (status ${status}). Finish it, or submit under a different id.`,
    details: { graphId, status },
  }
}

/**
 * Build the tool definitions.
 *
 * `bridge` is the object index.js owns; it is the only thing these handlers know
 * about the plugin, which keeps them testable and keeps the storage/session
 * plumbing in one place:
 *
 *   bridge.storeFor(agent)          → GraphStore, or undefined when there is no cwd
 *   bridge.attached(agent)          → graph id or null
 *   bridge.attach(agent, graphId)   → record the attachment (memory + projection)
 *   bridge.setGuard(agent, graph)   → write the guard cache from this graph
 *   bridge.clearGuard(agent)        → drop the guard cache for this session
 *   bridge.drainViolations(agent)   → advisory-mode violations for this advance
 *   bridge.restoreViolations(...)   → put them back when the advance was refused
 *   bridge.effectiveMode(graph)     → 'enforce' | 'advisory' after the host override
 *   bridge.config                   → normalized host config
 *   bridge.log(message)             → one log line
 *   bridge.workspaceRoot(agent)     → absolute session cwd
 */
export function createTools(bridge) {
  const { config } = bridge

  /** Shared preamble for every handler: resolve the store or return NO_SESSION. */
  function context(agent) {
    const store = bridge.storeFor(agent)
    if (store === undefined) return { refusal: noSession() }
    return {
      store,
      workspaceRoot: bridge.workspaceRoot(agent),
      maxNodes: config.maxNodes,
      maxEdges: config.maxEdges,
      maxRunSeq: config.maxRunSeq,
    }
  }

  // ------------------------------------------------------------------ submit

  const submit = {
    name: 'plan_graph_submit',
    description:
      'Create or revise a plan graph. The graph is a flowchart of nodes (task, check, decide, delegate, human) joined by edges ' +
      '(success, failure, always, predicate, option); it is validated as a whole and every problem is returned at once. ' +
      'A saved graph starts in review and cannot be advanced until the user approves it in the plan graph overlay. ' +
      'Submitting over a graph whose run is running or blocked is refused with PLAN_GRAPH_BUSY.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        graph: {
          type: 'object',
          description:
            'The whole graph. id is optional (the host derives a slug from the title); nodes and edges are required.',
          properties: {
            id: { type: 'string', description: 'Lowercase id matching ^[a-z][a-z0-9-]{0,47}$.' },
            title: { type: 'string', description: '1..80 characters.' },
            meta: {
              type: 'object',
              description: '{ description?, start?, expectedResult?, tags?, enforcement? }. Unknown keys are rejected.',
            },
            nodes: {
              type: 'array',
              description: '1..80 nodes. The first node you list should be the start (no incoming edge).',
              items: {
                type: 'object',
                description: 'One step. id and title and instruction are what matter; the rest is optional.',
                properties: {
                  id: { type: 'string', description: 'Lowercase, ^[a-z][a-z0-9-]{0,31}$.' },
                  kind: {
                    type: 'string',
                    enum: ['task', 'check', 'decide', 'delegate', 'human'],
                    description:
                      'task does work; check proves something with a verdict; decide forks on evidence; delegate hands work to a subagent; human waits for the person.',
                  },
                  title: { type: 'string', description: '1..80 characters. Short enough to read on a card.' },
                  instruction: { type: 'string', description: '1..2000 characters. What the agent does in this step.' },
                  acceptance: {
                    type: 'string',
                    description: '0..400 characters. Required in practice for a check: the verdict that proves the step.',
                  },
                  tools: {
                    type: 'array',
                    items: { type: 'string' },
                    description:
                      'The ONLY tools allowed in this step, e.g. ["bash","read_file"]. Omit it and the step is unguarded — every tool stays callable, which is the whole difference between this plugin and a text plan. A step that says it only reads should carry only the reading tools.',
                  },
                  position: {
                    type: 'object',
                    description: 'Optional. Omit it and the host lays the graph out; supply it only to place a node deliberately.',
                    properties: { x: { type: 'integer' }, y: { type: 'integer' } },
                  },
                  note: { type: 'string', description: '0..400 characters for the reader.' },
                },
                required: ['id', 'kind', 'title', 'instruction'],
              },
            },
            edges: {
              type: 'array',
              description: '0..160 edges. Exactly one node must have no incoming edge.',
              items: {
                type: 'object',
                description: 'A transition. ids look like e1, e2, ...',
                properties: {
                  id: { type: 'string', description: '^e[0-9]{1,3}$, e.g. "e1".' },
                  from: { type: 'string', description: 'A node id.' },
                  to: { type: 'string', description: 'A node id.' },
                  kind: {
                    type: 'string',
                    enum: ['always', 'success', 'failure', 'predicate', 'option'],
                    description:
                      'success/failure are the step outcomes; predicate is judged by the host from a condition; option is one labelled branch out of a decide node.',
                  },
                  label: { type: 'string', description: 'Required for an option edge, e.g. "dumb" or "deterministic".' },
                  condition: {
                    type: 'object',
                    description: 'Required for a predicate edge and forbidden on the others.',
                    properties: {
                      tier: { type: 'string', enum: ['host', 'judged'] },
                      check: {
                        type: 'string',
                        enum: ['path_exists', 'path_missing'],
                        description: 'host tier: path_exists or path_missing. Nothing else is accepted.',
                      },
                      path: { type: 'string', description: 'host tier: workspace-relative path.' },
                      text: { type: 'string', description: 'judged tier: what evidence makes this true.' },
                    },
                  },
                },
                required: ['id', 'from', 'to', 'kind'],
              },
            },
          },
          required: ['title', 'nodes', 'edges'],
        },
      },
      required: ['graph'],
    },
    output: {
      schema: OK_SCHEMA,
      render: (request, value) => TEXT(String(value?.message ?? '')),
      presentationMeta: (request, value) => turnMeta(value, 'submitted', 'start', request),
    },
    async execute(args = {}, exec) {
      const resolved = context(exec?.agent)
      if (resolved.refusal !== undefined) return resolved.refusal
      const { store, workspaceRoot, maxNodes, maxEdges } = resolved

      const raw = args?.graph
      const checked = validateGraph(raw, { maxNodes, maxEdges, workspaceRoot })
      if (checked.problems.length > 0) return invalid(checked.problems)

      const draft = checked.graph
      const requestedId =
        typeof draft.id === 'string' && draft.id.length > 0 ? draft.id : null
      if (requestedId !== null && (await store.has(requestedId))) {
        const existing = await store.read(requestedId)
        if (existing !== undefined && (existing.run?.status === 'running' || existing.run?.status === 'blocked')) {
          return busy(requestedId, existing.run.status)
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

      try {
        await store.write(graph)
      } catch (error) {
        return storeWrite(store.pathFor(graphId), error)
      }

      bridge.attach(exec?.agent, graphId)
      bridge.clearGuard(exec?.agent)
      return {
        ok: true,
        graphId,
        revision,
        nodeCount: graph.nodes.length,
        edgeCount: graph.edges.length,
        start: startSummary(graph, startNodeId(graph)),
        review: 'pending',
        message: submitMessage(revision),
      }
    },
  }

  // -------------------------------------------------------------------- read

  const read = {
    name: 'plan_graph_read',
    description:
      'Read the plan graph attached to this session, or a named graph. Returns the whole graph, the current node with its ' +
      'instruction and acceptance line, the tools that node allows, and every outgoing edge with its condition. Used to ' +
      'look before advancing and to recover after any refusal.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        graphId: { type: 'string', description: 'Optional. Defaults to the graph attached to this session.' },
      },
    },
    output: { schema: OK_SCHEMA, render: (request, value) => TEXT(String(value?.message ?? '')) },
    async execute(args = {}, exec) {
      const resolved = context(exec?.agent)
      if (resolved.refusal !== undefined) return resolved.refusal
      const { store, workspaceRoot } = resolved

      const requested = typeof args?.graphId === 'string' && args.graphId.trim().length > 0 ? args.graphId.trim() : null
      const attachedId = bridge.attached(exec?.agent)
      const graphId = requested ?? attachedId
      if (graphId === null) {
        return {
          ok: false,
          code: 'PLAN_GRAPH_NOT_FOUND',
          message: `No plan graph is attached to this session, and no graphId was given. Nothing was changed.`,
          details: { graphId: null, dir: store.displayDir },
        }
      }

      const graph = await store.read(graphId).catch((error) => {
        bridge.log(`plan-graph: cannot read ${graphId} (${error instanceof Error ? error.message : String(error)})`)
        return undefined
      })
      if (graph === undefined) {
        // A missing file is a normal state: the mode may still be attached to an
        // id whose submit failed, and the model needs to be told plainly.
        bridge.clearGuard(exec?.agent)
        return notFound(graphId, store.displayDir)
      }

      const run = graph.run
      const status = typeof run?.status === 'string' ? run.status : 'none'
      const node = status === 'running' || status === 'blocked' ? findNode(graph, run?.cursor) : undefined
      const exits = node === undefined ? [] : exitList(graph, node)
      const path = Array.isArray(run?.path)
        ? run.path.map((step) => ({ seq: step.seq, node: step.node, via: step.via ?? null, outcome: step.outcome, by: step.by, at: step.at }))
        : []

      // Reading validates the guard cache: the file is the truth, the cache is a
      // copy of it, and a read is the cheapest moment to notice they disagree.
      if (graphId === attachedId) bridge.setGuard(exec?.agent, graph)

      let message
      if (node === undefined) {
        message =
          status === 'review'
            ? `No cursor: "${String(graph.title ?? graphId)}" is in review. The user approves it in the overlay.`
            : `No cursor: the graph is ${status}.`
      } else {
        message = `Cursor: ${node.id}. ${exitsLine(exits)}.`
      }

      return {
        ok: true,
        attached: graphId === attachedId,
        revision: Number.isSafeInteger(graph.revision) ? graph.revision : 0,
        mode: bridge.effectiveMode(graph),
        status,
        seq: Number.isSafeInteger(run?.seq) ? run.seq : 0,
        graph: {
          id: graph.id,
          title: graph.title,
          nodes: graph.nodes,
          edges: graph.edges,
          run: graph.run ?? null,
        },
        cursor: cursorView(node),
        allowedTools: node === undefined ? null : Array.isArray(node.tools) ? [...node.tools] : null,
        exits,
        path,
        message,
      }
    },
  }

  // -------------------------------------------------------------------- edit

  const edit = {
    name: 'plan_graph_edit',
    description:
      'Change a saved plan graph at a known revision with 1..40 operations applied in order (add_node, update_node, ' +
      'remove_node, add_edge, update_edge, remove_edge). Each operation is validated on the graph the previous ones ' +
      'produced. Mid-run the cursor node and the edge the run arrived on are locked. Nothing is written on a refusal.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        graphId: { type: 'string', description: 'The graph to edit.' },
        baseRevision: { type: 'integer', description: 'Must equal the current revision; read first.' },
        ops: {
          type: 'array',
          description: '1..40 operations. Each entry is { op, ... } with op one of the six names.',
          items: { type: 'object' },
        },
      },
      required: ['graphId', 'baseRevision', 'ops'],
    },
    output: {
      schema: OK_SCHEMA,
      render: (request, value) => TEXT(String(value?.message ?? '')),
      presentationMeta: (request, value) => turnMeta(value, 'edited', 'none', request),
    },
    async execute(args = {}, exec) {
      const resolved = context(exec?.agent)
      if (resolved.refusal !== undefined) return resolved.refusal
      const { store, workspaceRoot, maxNodes, maxEdges } = resolved

      const graphId = typeof args?.graphId === 'string' ? args.graphId.trim() : ''
      if (graphId === '') {
        return {
          ok: false,
          code: 'PLAN_GRAPH_NOT_FOUND',
          message: 'No graphId was given. Nothing was changed.',
          details: { graphId: null, dir: store.displayDir },
        }
      }
      const graph = await store.read(graphId).catch(() => undefined)
      if (graph === undefined) return notFound(graphId, store.displayDir)

      const revision = Number.isSafeInteger(graph.revision) ? graph.revision : 0
      if (args?.baseRevision !== revision) {
        return {
          ok: false,
          code: 'PLAN_GRAPH_STALE_REVISION',
          message: `Revision ${String(args?.baseRevision)} is no longer current; the graph is at revision ${revision}. Call plan_graph_read, then reapply the change.`,
          details: { baseRevision: args?.baseRevision ?? null, revision },
        }
      }

      const applied = applyOps(graph, args?.ops, { maxNodes, maxEdges, workspaceRoot })
      if (applied.refusal !== undefined) return applied.refusal

      const now = new Date().toISOString()
      const run = graph.run
      const active = run !== null && run !== undefined && (run.status === 'running' || run.status === 'blocked')
      // An edit changes the map, not the journey: the run block survives, with
      // its edit accounting bumped when there is a live run (§16 `save`).
      const nextRun =
        run === null || run === undefined
          ? (run ?? null)
          : active
            ? { ...run, editedAt: now, editCount: (Number.isSafeInteger(run.editCount) ? run.editCount : 0) + 1 }
            : run
      const next = {
        ...applied.graph,
        revision: revision + 1,
        updatedAt: now,
        run: nextRun,
      }

      try {
        await store.write(next)
      } catch (error) {
        return storeWrite(store.pathFor(graphId), error)
      }
      bridge.setGuard(exec?.agent, next)
      bridge.attach(exec?.agent, graphId)
      return {
        ok: true,
        graphId,
        revision: next.revision,
        applied: applied.applied,
        nodeCount: next.nodes.length,
        edgeCount: next.edges.length,
        start: startSummary(next, startNodeId(next)),
        message: editMessage(next.revision, next),
      }
    },
  }

  // ----------------------------------------------------------------- advance

  const advance = {
    name: 'plan_graph_advance',
    description:
      'Record the outcome of the current node and move the run. The host picks the exit: for success a true predicate first, ' +
      'then success, then always; for failure the failure or always edge; skipped only takes an always edge. A decide node ' +
      'needs to: one of its option targets. Judged predicate edges each need a judgement with a note. Success or failure on ' +
      'the last node finishes the run. A human node is released only by the user, never by this call.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        graphId: { type: 'string', description: 'Optional. Defaults to the attached graph.' },
        outcome: {
          type: 'string',
          enum: ['success', 'failure', 'skipped', 'blocked', 'abort'],
          description: 'What happened at the current node. blocked pauses in place; abort ends the run.',
        },
        to: { type: 'string', description: 'Required when the cursor is a decide node and the outcome is success.' },
        evidence: {
          type: 'object',
          description: 'Optional { note?, refs? } recorded verbatim and never verified.',
        },
        judgements: {
          type: 'array',
          description: 'One { edgeId, holds, note? } per judged predicate edge leaving the cursor (max 8).',
          items: { type: 'object' },
        },
        reason: { type: 'string', description: 'Required for blocked and abort (1..280 characters).' },
      },
      required: ['outcome'],
    },
    output: {
      schema: OK_SCHEMA,
      render: (request, value) => TEXT(String(value?.message ?? '')),
      presentationMeta: (request, value) => turnMeta(value, advanceKind(value), 'cursor', request),
    },
    async execute(args = {}, exec) {
      const agent = exec?.agent
      const resolved = context(agent)
      if (resolved.refusal !== undefined) return resolved.refusal
      const { store, workspaceRoot, maxRunSeq } = resolved

      const requested = typeof args?.graphId === 'string' && args.graphId.trim().length > 0 ? args.graphId.trim() : null
      const attachedId = bridge.attached(agent)
      const graphId = requested ?? attachedId
      if (graphId === null) {
        return {
          ok: false,
          code: 'PLAN_GRAPH_NOT_FOUND',
          message: 'No plan graph is attached to this session, and no graphId was given. Nothing was changed.',
          details: { graphId: null, dir: store.displayDir },
        }
      }
      const graph = await store.read(graphId).catch(() => undefined)
      if (graph === undefined) {
        bridge.clearGuard(agent)
        return notFound(graphId, store.displayDir)
      }

      const outcome = args?.outcome
      const reason = typeof args?.reason === 'string' ? args.reason.trim() : ''
      if (outcome === 'blocked' || outcome === 'abort') {
        const length = codePointLength(reason)
        if (length < 1 || length > 280) {
          return invalid([
            {
              path: '/reason',
              code: 'length',
              detail: `reason is required for ${outcome} and must be 1 to 280 characters`,
            },
          ])
        }
      } else if (reason.length > 0) {
        return invalid([{ path: '/reason', code: 'type', detail: `reason is only accepted for blocked and abort` }])
      }
      if (Array.isArray(args?.judgements) && args.judgements.length > MAX_JUDGEMENTS) {
        return invalid([
          { path: '/judgements', code: 'length', detail: `${args.judgements.length} judgements; the limit is ${MAX_JUDGEMENTS}` },
        ])
      }

      const run = graph.run
      const node = findNode(graph, run?.cursor)
      const violations = node === undefined ? [] : bridge.drainViolations(agent)
      const resolveHostCondition = await prepareConditionResolver(workspaceRoot, hostConditionsOf(graph, node))
      const engineOptions = {
        maxRunSeq,
        now: new Date().toISOString(),
        dir: store.displayDir,
        by: 'model',
        violations,
        resolveHostCondition,
      }
      const advanced = advanceRun(graph, args, engineOptions)
      if (advanced.refusal !== undefined) {
        bridge.restoreViolations(agent, violations)
        return advanced.refusal
      }

      const now = engineOptions.now
      const next = { ...advanced.graph, updatedAt: now }
      try {
        await store.write(next)
      } catch (error) {
        bridge.restoreViolations(agent, violations)
        return storeWrite(store.pathFor(graphId), error)
      }

      bridge.setGuard(agent, next)
      if (graphId === attachedId || attachedId === null) bridge.attach(agent, graphId)

      const status = next.run.status
      const cursorNow = status === 'running' || status === 'blocked' ? findNode(next, next.run.cursor) : undefined
      const exits = cursorNow === undefined ? [] : exitList(next, cursorNow)
      const advisory = bridge.effectiveMode(next) === 'advisory'
      const recorded = Number.isSafeInteger(next.run.path?.length) ? next.run.path.length : 0

      const payload = {
        ok: true,
        status,
        revision: next.revision,
        seq: next.run.seq,
        moved: advanced.moved ?? null,
        cursor: cursorView(cursorNow),
        allowedTools: cursorNow === undefined ? null : Array.isArray(cursorNow.tools) ? [...cursorNow.tools] : null,
        exits,
        message: advanceMessage({
          moved: advanced.moved ?? null,
          finished: advanced.finished === true,
          step: advanced.step,
          node: node ?? { id: String(run?.cursor ?? ''), kind: 'unknown' },
          graph: next,
          status,
        }),
      }
      // Advisory-only fields: present or absent, never `false` / `0` (§10).
      if (advisory) {
        payload.advisory = true
        payload.violations = Array.isArray(advanced.step?.violations) ? advanced.step.violations.length : 0
      }
      if (recorded === 0) delete payload.seq
      return payload
    },
  }

  return { all: [submit, read, edit, advance], submit, read, edit, advance }
}

/**
 * Answer `{tier:"host"}` conditions with `fs.stat` (§6.1): `path_exists` holds
 * for a file or a directory; `path_missing` holds when the path does not exist
 * for ANY reason, including a permission error.
 *
 * The transition engine is synchronous, so every host condition the cursor's
 * exits mention is resolved up front and the returned resolver only reads that
 * table. Resolving lazily inside the engine would make it async for no gain.
 */
export async function prepareConditionResolver(workspaceRoot, conditions) {
  const table = new Map()
  for (const condition of conditions) {
    if (!isPlainObject(condition) || condition.tier !== 'host') continue
    const key = `${condition.check}\u0000${condition.path}`
    if (table.has(key)) continue
    let observed = 'missing'
    try {
      const stats = await stat(join(workspaceRoot, condition.path))
      observed = stats.isDirectory() ? 'directory' : 'file'
    } catch {
      // Any failure — ENOENT, EACCES, a malformed path — means "does not exist"
      // for path_missing, per §6.1.
      observed = 'missing'
    }
    table.set(key, observed)
  }
  return function resolveHostCondition(condition) {
    const key = `${condition?.check}\u0000${condition?.path}`
    const observed = table.get(key) ?? 'missing'
    return {
      holds: condition?.check === 'path_exists' ? observed !== 'missing' : observed === 'missing',
      check: condition?.check,
      path: condition?.path,
      observed,
    }
  }
}

/** Every host condition mentioned by the edges leaving one node. */
export function hostConditionsOf(graph, node) {
  if (node === undefined) return []
  const found = []
  for (const edge of outgoingEdges(graph, node.id)) {
    if (edge.kind !== 'predicate') continue
    if (!isPlainObject(edge.condition) || edge.condition.tier !== 'host') continue
    found.push(edge.condition)
  }
  return found
}
