// Graphy Planner — host half.
//
// A DSH plugin that turns plan mode into an editable, executable plan graph:
// a flowchart of nodes the model walks one node at a time, under a tool guard
// that only lets it call what the current node allows.
//
// Source of truth: docs/protocol.md. Where this file and that document differ,
// the document wins and this file is the bug. Every wire shape (tool request
// and result, panel method, projection value, command surface, config keys,
// storage layout, refusal codes) is specified there; this file implements it
// and does not re-specify it.
//
// No `@deepseek-ai/*` import appears anywhere in this package: plugins loaded
// as a profile bundle cannot resolve harness packages, so services are reached
// through the Cordis context and everything else is a plain node builtin.
//
// Three layers of state, and their precedence (design.md §7):
//   1. the graph FILE is the truth — every tool handler, the panel and /graphy
//      read it, and nothing else is authoritative;
//   2. `guardCache` is a per-session copy of just what the tool guard needs,
//      because a guard cannot await (protocol.md §15);
//   3. the `plangraph` session projection carries attachment only.
// The cache is rebuilt from the file whenever the session log says attachment
// may have changed, so a crash, a resume or a plugin reload cannot leave the
// model working under a stale allowlist: a missing entry means "no guard".

import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'

import { createTools } from './lib/tools.js'
import { GuardCache, createGuard, describeEntry } from './lib/guard.js'
import { createStoreCache, resolveSessionCwd } from './lib/store.js'
import { projectionDefinition } from './lib/projection.js'
import { PANEL_MANIFEST, PlanGraphPanelService, SERVICE_KEY } from './lib/panel.js'
import { advanceRun, countNoun, findNode, isPlainObject, LIMIT_SPECS } from './lib/graph.js'
import { buildExpandPrompt, buildFramingPrompt, parseExpandReply, parseFramingReply } from './lib/expand.js'

export const name = 'plan-graph'

// `commands` is a hard dependency because the mode is entered through /graphy,
// and `sessionProjections` because the projection is the only durable record of
// which graph a session is attached to (protocol.md §20).
export const inject = ['tools', 'systemPrompt', 'sessionProjections', 'commands']

/** The literal the projection fold matches (protocol.md §18: not configurable). */
const COMMAND_NAME = 'graphy'

/** Where the policy section sits among the other prompt sections. */
const POLICY_ORDER = 42

/** The one line `/graphy off --force` records on the aborted run (§20.1). */
const DETACH_NOTE = 'Detached with /graphy off --force.'

const CONFIG_KEYS = Object.freeze([
  'storageDir',
  'maxNodes',
  'maxEdges',
  'maxRunSeq',
  'revisionHistory',
  'advisory',
  'guardAllow',
])

const DEFAULTS = Object.freeze({
  storageDir: '.dsh/plan-graph',
  maxNodes: LIMIT_SPECS.maxNodes.fallback,
  maxEdges: LIMIT_SPECS.maxEdges.fallback,
  maxRunSeq: LIMIT_SPECS.maxRunSeq.fallback,
  revisionHistory: LIMIT_SPECS.revisionHistory.fallback,
  advisory: false,
  guardAllow: Object.freeze([]),
})

/**
 * `Config` is a Standard Schema, the only shape Cordis accepts (`resolveConfig`
 * reads `Config['~standard'].validate` and requires a synchronous result). zod
 * is not available from a profile bundle, so this is hand-rolled: it validates
 * the seven keys of protocol.md §18 and rejects unknown ones. It never clamps —
 * clamping happens once in `normalizeConfig`, so the operator gets one warning
 * line instead of a failed activation.
 */
export const Config = {
  '~standard': {
    version: 1,
    vendor: 'dsh-plan-graph',
    validate(value) {
      const issues = []
      const input = value === undefined || value === null ? {} : value
      if (typeof input !== 'object' || Array.isArray(input)) {
        return { issues: [{ message: 'config must be an object', path: [] }] }
      }
      for (const key of Object.keys(input)) {
        if (!CONFIG_KEYS.includes(key)) issues.push({ message: `unknown config key "${key}"`, path: [key] })
      }
      if (input.storageDir !== undefined && typeof input.storageDir !== 'string') {
        issues.push({ message: 'storageDir must be a string', path: ['storageDir'] })
      }
      for (const key of ['maxNodes', 'maxEdges', 'maxRunSeq', 'revisionHistory']) {
        if (input[key] !== undefined && !Number.isSafeInteger(input[key])) {
          issues.push({ message: `${key} must be an integer`, path: [key] })
        }
      }
      if (input.advisory !== undefined && typeof input.advisory !== 'boolean') {
        issues.push({ message: 'advisory must be a boolean', path: ['advisory'] })
      }
      if (input.guardAllow !== undefined) {
        if (!Array.isArray(input.guardAllow) || input.guardAllow.some((entry) => typeof entry !== 'string')) {
          issues.push({ message: 'guardAllow must be an array of strings', path: ['guardAllow'] })
        }
      }
      return issues.length > 0 ? { issues } : { value: input }
    },
  },
}

/**
 * Merge the row's config over the defaults and clamp every limit at its hard
 * ceiling (protocol.md §18: clamped at load with ONE warning line, not
 * rejected — an operator who writes 500 does not get a broken profile).
 */
function normalizeConfig(raw, log) {
  const input = isPlainObject(raw) ? raw : {}
  const clamped = []
  const limit = (key) => {
    const spec = LIMIT_SPECS[key]
    const given = input[key]
    if (!Number.isSafeInteger(given) || given < 1) return spec.fallback
    if (given > spec.ceiling) {
      clamped.push(`${key} ${given} clamped to ${spec.ceiling}`)
      return spec.ceiling
    }
    return given
  }
  const config = {
    storageDir:
      typeof input.storageDir === 'string' && input.storageDir.trim().length > 0
        ? input.storageDir.trim()
        : DEFAULTS.storageDir,
    maxNodes: limit('maxNodes'),
    maxEdges: limit('maxEdges'),
    maxRunSeq: limit('maxRunSeq'),
    revisionHistory: limit('revisionHistory'),
    advisory: input.advisory === true,
    guardAllow: Array.isArray(input.guardAllow)
      ? input.guardAllow.filter((entry) => typeof entry === 'string' && entry.length > 0)
      : [],
  }
  if (clamped.length > 0) log(`config limits clamped at load — ${clamped.join('; ')}`)
  return config
}

/** Log through the Cordis logger when there is one, otherwise the console. */
function createLog(ctx) {
  return function log(message) {
    const text = `plan-graph: ${String(message).replace(/^plan-graph:\s*/, '')}`
    try {
      if (ctx?.logger?.info) {
        ctx.logger.info(text)
        return
      }
    } catch {
      // fall through to the console
    }
    try {
      console.warn(text)
    } catch {
      // a failure to log is not a failure to work
    }
  }
}

/**
 * Resolve a service through every path Cordis offers. A profile-bundle plugin
 * can reach a service by property while `ctx.get` reports nothing, so the
 * property is tried first (the same order as workflow-kit's `resolveService`).
 */
function serviceOf(ctx, serviceName) {
  if (ctx === undefined || ctx === null) return undefined
  try {
    const direct = ctx[serviceName]
    if (direct !== undefined && direct !== null) return direct
  } catch {
    // a required-but-inactive service throws on property access
  }
  if (typeof ctx.get === 'function') {
    for (const strict of [true, false]) {
      try {
        const found = ctx.get(serviceName, strict)
        if (found !== undefined && found !== null) return found
      } catch {
        // try the next strategy
      }
    }
  }
  return undefined
}

function describeCondition(condition) {
  if (condition.tier === 'judged') return `judged: ${String(condition.text ?? '')}`
  return `${String(condition.check ?? '')} ${String(condition.path ?? '')}`
}

/**
 * The policy section: the current node, its instruction, its acceptance line and
 * its legal exits, rendered from the graph the plugin last read or wrote
 * (design.md §3 half A). Renders NOTHING when no graph is attached, so the mode
 * says nothing at all until it has something true to say.
 *
 * This is the only place the graph reaches the model as prose; tool results
 * carry the same facts machine-readably. `node.note` is deliberately absent:
 * protocol.md §4 says it never reaches the model through this section.
 */
/**
 * One small model call, made by the host itself.
 *
 * The plugin needs a model in exactly two places — expanding a rough node note
 * into instruction and acceptance, and framing a whole plan with a start and an
 * expected result — and neither is worth a subagent, a new session or a tool
 * round-trip. The `llm` service can do it directly with `stream()`.
 *
 * Which model: `agentDefaultModel.currentSelection()` is the route the session
 * already uses, so the expansion reads like the rest of the conversation and
 * the user does not configure it twice. Nothing here retries, caches, or picks
 * a fallback provider: a failed expansion is reported as a refusal the user can
 * act on, because silently choosing a different model to write their plan is
 * not a decision a plugin should make for them.
 *
 * Returns `{ok: true, text}` or `{ok: false, reason}`; it never throws.
 */
function createExpander(ctx, log) {
  const collect = async (system, user, signal) => {
    const llm = serviceOf(ctx, 'llm')
    if (llm === undefined || typeof llm.stream !== 'function') return { ok: false, reason: 'no-llm' }
    const picker = serviceOf(ctx, 'agentDefaultModel')
    let selection
    try {
      selection = typeof picker?.currentSelection === 'function' ? picker.currentSelection() : undefined
    } catch {
      selection = undefined
    }
    const provider = typeof selection?.provider === 'string' ? selection.provider : ''
    const model = typeof selection?.model === 'string' ? selection.model : ''
    if (provider === '' || model === '') return { ok: false, reason: 'no-provider' }

    // `content` is typed content blocks, NOT a bare string. The platform's own
    // readers do `content.some(block => ...)`, so a string makes the adapter
    // throw before the request is ever sent — which surfaced to the user as
    // "no usable model reply". See docs/architecture.md "One model call".
    const options = {
      provider,
      model,
      system,
      messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
      temperature: 0.2,
      // A step description is short; without a cap a reasoning model can
      // spend its whole budget thinking and emit no text at all.
      maxTokens: 1200,
      purpose: 'plan-graph.expand',
    }
    if (typeof selection.reasoningEffort === 'string' && selection.reasoningEffort.length > 0) {
      options.reasoningEffort = selection.reasoningEffort
    }
    if (signal !== undefined) options.signal = signal

    let text = ''
    try {
      for await (const chunk of llm.stream(options)) {
        if (chunk === null || typeof chunk !== 'object') continue
        if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
        else if (chunk.type === 'finish') {
          const reason = chunk.reason
          if (reason !== undefined && reason !== null && (reason.kind === 'error' || reason.kind === 'aborted')) {
            return { ok: false, reason: 'model-failed' }
          }
        }
      }
    } catch (error) {
      log(`expansion call failed: ${error instanceof Error ? error.message : String(error)}`)
      return { ok: false, reason: 'model-failed' }
    }
    // An empty stream is a failure, not an empty plan: a node with no
    // instruction would be refused by validation anyway.
    if (text.trim().length === 0) return { ok: false, reason: 'model-empty' }
    return { ok: true, text }
  }

  return {
    /** A rough note plus a step becomes `{instruction}` — nothing else. */
    async node(input, signal) {
      const prompt = buildExpandPrompt(input)
      const reply = await collect(prompt.system, prompt.user, signal)
      if (reply.ok !== true) return reply
      const parsed = parseExpandReply(reply.text)
      return parsed.ok === true ? { ok: true, node: parsed.node } : { ok: false, reason: parsed.reason }
    },
    /** A rough goal becomes `{start, expectedResult}` for `meta`. */
    async framing(input, signal) {
      const prompt = buildFramingPrompt(input)
      const reply = await collect(prompt.system, prompt.user, signal)
      if (reply.ok !== true) return reply
      const parsed = parseFramingReply(reply.text)
      return parsed.ok === true ? { ok: true, framing: parsed.framing } : { ok: false, reason: parsed.reason }
    },
  }
}

/**
 * What the model is told when the switch is on but no plan exists yet.
 *
 * This is the whole difference between a mode that does something and a mode
 * that is a green dot. The user turned planning on and then kept talking; the
 * next thing that happens should be that their request arrives as a graph they
 * can look at, not as a paragraph they have to trust.
 *
 * Two constraints shape the wording. It must ask for ONE call (`plan_graph_submit`)
 * rather than describing the format in prose, because the format is already in
 * that tool's schema. And it must say that nothing runs until the user approves,
 * because otherwise the model may treat its own proposal as permission.
 */
function renderEmptyPolicy() {
  return [
    'Graphy Planner is ON for this session, and no plan graph is attached yet.',
    '',
    'Before doing the work, turn it into a plan graph and call plan_graph_submit:',
    '- One node per step a person would recognize as a step, not per file edited.',
    '- The first node is the start; give it no incoming edge.',
    '- Set meta.start to where the work begins and meta.expectedResult to what a finished run must produce, in one sentence each.',
    '- Use an `option` or `predicate` edge where the path really branches; do not invent branches to look thorough.',
    '- Add a `check` node whose acceptance is a result you can verify, not an activity.',
    '- Add a `human` node before anything destructive or irreversible.',
    '- Give every `task` and `delegate` node a `tools` array naming the only tools that step may call. That array is',
    '  the guard: a step with no `tools` is unguarded, and a plan where every step is unguarded is a picture of a plan.',
    '- Leave `position` out. The host lays the graph out; supply coordinates only to place a node deliberately.',
    '- Name edges `e1`, `e2`, ... A `predicate` edge needs `condition`; an `option` edge needs `label`; the other three',
    '  kinds must carry neither.',
    '',
    'Submitting only proposes. Nothing runs until the user approves the graph in',
    'the Plan tab, so do not begin the work in this turn.',
  ].join('\n')
}

function renderPolicy(graph, sessionId, guardCache) {
  const run = graph.run
  const status = typeof run?.status === 'string' ? run.status : 'review'
  const lines = [`Plan graph "${graph.id}" (revision ${graph.revision ?? 0}), run ${status}, step ${run?.seq ?? 0}.`]
  const meta = isPlainObject(graph.meta) ? graph.meta : {}
  if (typeof meta.start === 'string' && meta.start.trim().length > 0) {
    lines.push(`Start: ${meta.start.trim()}`)
  }
  if (typeof meta.expectedResult === 'string' && meta.expectedResult.trim().length > 0) {
    lines.push(`Expected result: ${meta.expectedResult.trim()}`)
  }
  const node = status === 'running' || status === 'blocked' ? findNode(graph, run?.cursor) : undefined
  if (node === undefined) {
    lines.push(
      status === 'review'
        ? 'No node is active: the graph is waiting for the user to approve it.'
        : 'No node is active: the run has finished. Submit a new graph to run again.',
    )
    return lines.join('\n')
  }
  lines.push(`Current node "${node.id}" (${node.kind}): ${node.title}`)
  lines.push(node.instruction)
  if (typeof node.acceptance === 'string' && node.acceptance.trim().length > 0) {
    lines.push(`Acceptance: ${node.acceptance.trim()}`)
  }
  const entry = guardCache.entryFor(sessionId)
  if (entry !== undefined && Array.isArray(entry.allowedTools)) {
    lines.push(
      entry.allowedTools.length === 0
        ? 'No tools are allowed at this node.'
        : `Allowed tools here: ${entry.allowedTools.join(', ')}.`,
    )
  }
  const exits = (Array.isArray(graph.edges) ? graph.edges : []).filter((edge) => edge.from === node.id)
  if (exits.length === 0) {
    lines.push('This node has no outgoing edge: advancing finishes the run.')
  } else {
    const rendered = exits.map((edge) => {
      const label = typeof edge.label === 'string' && edge.label.length > 0 ? ` "${edge.label}"` : ''
      const condition = isPlainObject(edge.condition) ? `; ${describeCondition(edge.condition)}` : ''
      return `${edge.kind}${label} ${edge.id} -> ${edge.to}${condition}`
    })
    lines.push(`Exits: ${rendered.join('; ')}.`)
  }
  if (node.kind === 'human') {
    lines.push('Only the user releases a human node. Say what you need and stop; you will be told when it clears.')
  } else if (node.kind === 'decide') {
    lines.push('Advance with plan_graph_advance, outcome success and to set to the chosen option.')
  } else {
    lines.push('Finish this node with an allowed tool, then call plan_graph_advance.')
  }
  if (status === 'blocked') lines.push('The run is blocked: the next advance resumes from this node.')
  return lines.join('\n')
}

/**
 * One user message, built inline. `@deepseek-ai/dsh-llm` cannot be imported
 * here, so this is the same literal `createUserMessage` would build: the agent
 * loop only requires `role`, `content` and a `source` describing where it came
 * from (plan-mode uses `source: {kind, form, summary}` the same way).
 */
function noticeMessage(text) {
  return {
    role: 'user',
    id: randomUUID(),
    content: [{ type: 'text', text }],
    source: { kind: 'plan-graph', form: 'notice', summary: text },
  }
}

export async function apply(ctx, rawConfig) {
  const log = createLog(ctx)
  const config = normalizeConfig(rawConfig, log)
  const guardCache = new GuardCache({ guardAllow: config.guardAllow, advisory: config.advisory })
  const storeForCwd = createStoreCache({
    storageDir: config.storageDir,
    revisionHistory: config.revisionHistory,
    log,
  })

  /** sessionId -> the graph the plugin last read or wrote for it (layer 2). */
  const snapshots = new Map()
  /** sessionId -> the graph id this process knows the session is attached to. */
  const attachedOverrides = new Map()
  /** sessionId -> the Session object, so the projection can be asked about it. */
  const knownSessions = new Map()
  /** sessionId -> in-flight refresh, so a burst of events reads the file once. */
  const refreshing = new Map()
  /**
   * sessionId -> the live agent object, when this process has one.
   *
   * The panel reaches the model only through `agent.inject`, and a plain
   * `{id, session}` stand-in cannot do that. Tool executions and command
   * invocations hand over the real agent, so remember it here and let a later
   * panel call (which has no agent of its own) reuse it.
   */
  const liveAgents = new Map()

  let projectionHandle

  function noteSession(agent) {
    const sessionId = typeof agent?.id === 'string' ? agent.id : undefined
    if (sessionId === undefined) return sessionId
    const session = agent?.session
    if (session !== undefined && session !== null && !knownSessions.has(sessionId)) {
      knownSessions.set(sessionId, session)
    }
    // Only a real agent can queue a notice for the model; a stand-in cannot, so
    // never let one overwrite the live object once it is known.
    if (typeof agent?.inject === 'function' && liveAgents.get(sessionId) !== agent) {
      liveAgents.set(sessionId, agent)
    }
    return sessionId
  }

  /**
   * The graph id the session is attached to, from the projection (§20), with an
   * in-process override for the one case the fold cannot know: `submit` may
   * allocate a different id than the draft carried (`-2`, `-3`…).
   */
  /**
   * The mode flag and the attachment are two different facts, and the switch on
   * the composer only owns the first. `active` says the planner is on for this
   * session; `graphId` says which plan it is following. Armed-but-empty is a
   * real state — it is the state in which the agent is supposed to build a plan
   * — so it must not be flattened into "off".
   */
  function modeStateOf(sessionId) {
    if (typeof sessionId !== 'string') return { active: false, graphId: null }
    if (projectionHandle === undefined) return { active: false, graphId: null }
    const session = knownSessions.get(sessionId)
    if (session === undefined) return { active: false, graphId: null }
    try {
      const state = projectionHandle.stateOf(session)
      if (state?.active !== true) return { active: false, graphId: null }
      const graphId = typeof state.graphId === 'string' && state.graphId.length > 0 ? state.graphId : null
      return { active: true, graphId }
    } catch {
      // A projection that cannot answer is the same as a mode that is off.
      return { active: false, graphId: null }
    }
  }

  function attachedIdOf(sessionId) {
    if (typeof sessionId !== 'string') return null
    const override = attachedOverrides.get(sessionId)
    if (override !== undefined) return override
    return modeStateOf(sessionId).graphId
  }

  function storeFor(agent) {
    const cwd = resolveSessionCwd(ctx, agent)
    if (cwd === undefined) return undefined
    try {
      return storeForCwd(cwd)
    } catch (error) {
      log(error instanceof Error ? error.message : String(error))
      return undefined
    }
  }

  /** Write the guard cache from a graph this process just read or wrote. */
  function setGuard(agent, graph) {
    const sessionId = noteSession(agent)
    if (sessionId === undefined) return
    snapshots.set(sessionId, graph)
    guardCache.setFromGraph(sessionId, graph)
  }

  function clearGuard(agent) {
    const sessionId = typeof agent?.id === 'string' ? agent.id : undefined
    if (sessionId === undefined) return
    guardCache.clear(sessionId)
    snapshots.delete(sessionId)
  }

  /**
   * Rebuild the cache and the policy snapshot from the file. Called when the
   * session log says attachment may have changed, so a crash, a resume or a
   * plugin reload lands on the file's current state rather than on stale memory.
   */
  function refresh(sessionId, agent) {
    const existing = refreshing.get(sessionId)
    if (existing !== undefined) return existing
    const run = (async () => {
      try {
        const target = attachedIdOf(sessionId)
        if (target === null) return
        const sessionAgent = agent ?? { id: sessionId, session: knownSessions.get(sessionId) }
        const store = storeFor(sessionAgent)
        if (store === undefined) return
        const graph = await store.read(target).catch(() => undefined)
        if (graph === undefined) {
          // A missing file is a normal state, and it means "no guard".
          guardCache.clear(sessionId)
          snapshots.delete(sessionId)
          return
        }
        snapshots.set(sessionId, graph)
        guardCache.setFromGraph(sessionId, graph)
      } catch (error) {
        log(error instanceof Error ? error.message : String(error))
      } finally {
        refreshing.delete(sessionId)
      }
    })()
    refreshing.set(sessionId, run)
    return run
  }

  function effectiveMode(graph) {
    if (config.advisory === true) return 'advisory'
    return isPlainObject(graph?.meta) && graph.meta.enforcement === 'advisory' ? 'advisory' : 'enforce'
  }

  function inject(agent, text) {
    try {
      // Prefer the live agent: a panel call arrives with a stand-in that has no
      // `inject`, and the notice has to reach the session that is actually
      // awake. Fall back to whatever object the caller passed.
      const sessionId = typeof agent?.id === 'string' ? agent.id : undefined
      const live = sessionId === undefined ? undefined : liveAgents.get(sessionId)
      const target = typeof agent?.inject === 'function' ? agent : live
      if (typeof target?.inject === 'function') {
        target.inject(noticeMessage(text))
        return true
      }
    } catch (error) {
      log(`cannot reach the agent: ${error instanceof Error ? error.message : String(error)}`)
    }
    return false
  }

  const expander = createExpander(ctx, log)

  /**
   * Hand the model a notice AND wake it, when waking is the point.
   *
   * `inject()` queues model-facing context WITHOUT waking the driver — that is
   * the whole difference between it and `steer()` (dsh-agent README: "inject()
   * adds model-facing context without waking the driver, so it lands in the
   * next admitted step"). Queued context with nobody to admit it sits in the
   * inbox until something else starts a turn.
   *
   * That is why pressing Approve did not start the task: the approval wrote the
   * run state, stamped the guard and queued the "start at node X" notice, and
   * then waited for a turn that the press itself had not asked for. The graph
   * was running and the model was asleep. `steer()` is the method whose
   * contract is "an idle driver starts a turn; a running driver consumes it at
   * its next step boundary", which is exactly the semantics of a person
   * pressing Approve or releasing a gate.
   *
   * Falls back to `inject` so a host that predates `steer` still gets the
   * notice — degraded to the old behaviour rather than losing it.
   */
  function wake(agent, text) {
    try {
      const sessionId = typeof agent?.id === 'string' ? agent.id : undefined
      const live = sessionId === undefined ? undefined : liveAgents.get(sessionId)
      const target = typeof agent?.inject === 'function' ? agent : live
      if (typeof target?.steer === 'function') {
        target.steer(noticeMessage(text))
        return true
      }
      if (typeof target?.inject === 'function') {
        target.inject(noticeMessage(text))
        return false
      }
    } catch (error) {
      log(`cannot wake the agent: ${error instanceof Error ? error.message : String(error)}`)
    }
    return false
  }

  const bridge = {
    storeFor,
    inject,
    wake,
    attached(agent) {
      return attachedIdOf(noteSession(agent))
    },
    attach(agent, graphId) {
      const sessionId = noteSession(agent)
      if (sessionId === undefined) return
      attachedOverrides.set(sessionId, graphId)
      // The projection bump is what makes the browser refetch; it comes from the
      // tool/call the model just made, so there is nothing to append here.
      refresh(sessionId, agent)
    },
    setGuard,
    clearGuard,
    drainViolations(agent) {
      return guardCache.drainViolations(agent?.id)
    },
    restoreViolations(agent, violations) {
      guardCache.restoreViolations(agent?.id, violations)
    },
    effectiveMode,
    config,
    log,
    workspaceRoot(agent) {
      return resolveSessionCwd(ctx, agent) ?? process.cwd()
    },
    /**
     * Which agent a panel call is acting for.
     *
     * The frozen §16 payload carries no session id, so the panel resolves, in
     * order: an explicit `sessionId` (used by the bound client), the agent
     * that initiated this turn, then the last session this process has actually
     * seen hold a working directory. That last resort exists because a Typert
     * remote call arrives outside any agent's initiator scope, and a panel that
     * could not name a session would answer NO_SESSION on every click.
     *
     * What it must NOT do is guess "whatever was served most recently": a plan
     * belongs to the conversation that made it, and a stale disposition is how
     * one chat ends up saving, approving or attaching against another chat's
     * plan. Every candidate here is derived from a session this process has
     * genuinely observed, never from arrival order.
     */
    agentFor(sessionId) {
      const agents = serviceOf(ctx, 'agents')
      if (typeof sessionId === 'string' && sessionId.length > 0) {
        const found = agents?.get?.(sessionId)
        if (found !== undefined && found !== null) {
          noteSession(found)
          return found
        }
        const live = liveAgents.get(sessionId)
        if (live !== undefined) return live
        return { id: sessionId, session: knownSessions.get(sessionId) }
      }
      const initiator = agents?.currentInitiator?.()
      if (initiator !== undefined && initiator !== null) {
        noteSession(initiator)
        return initiator
      }
      /* Deliberately not "whichever chat was served most recently". That guess
       * let a panel opened in a fresh chat attach, save or approve against
       * ANOTHER chat's plan. Only sessions this process has genuinely observed
       * are candidates. */
      const fallbackId = [...knownSessions.keys()].at(-1)
      if (fallbackId !== undefined) {
        const live = liveAgents.get(fallbackId)
        if (live !== undefined) return live
        return { id: fallbackId, session: knownSessions.get(fallbackId) }
      }
      // Nothing has been seen yet — a panel opened before this process served a
      // tool call or a command. Ask the agents service for a session rather than
      // answering NO_SESSION to every click until the model happens to run.
      try {
        const listed = agents?.list?.()
        const candidate = Array.isArray(listed) ? listed.at(-1) : undefined
        if (candidate !== undefined && candidate !== null) {
          noteSession(candidate)
          return candidate
        }
      } catch {
        // fall through to "no session"
      }
      return undefined
    },
    inject,
    refresh,
    /** The two model calls the editor can make. Never throws; see createExpander. */
    expand: expander,
  }

  // ------------------------------------------------------------------- tools

  const tools = createTools(bridge)
  const disposers = []
  for (const definition of tools.all) {
    try {
      const dispose = ctx.tools.register(definition)
      if (typeof dispose === 'function') disposers.push(dispose)
    } catch (error) {
      log(`cannot register ${definition.name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // ------------------------------------------------------------------- guard

  // Registered on the plugin context, so it sees every tool call in every
  // session; it denies only when that session has a cache entry, and entries
  // exist only while the mode is active on a running or blocked run (§15).
  try {
    const dispose = ctx.tools.guard(createGuard(guardCache))
    if (typeof dispose === 'function') disposers.push(dispose)
  } catch (error) {
    log(`cannot register the tool guard: ${error instanceof Error ? error.message : String(error)}`)
  }

  // -------------------------------------------------------------- projection

  try {
    projectionHandle = await ctx.sessionProjections.register(projectionDefinition())
  } catch (error) {
    log(`cannot register the plangraph projection: ${error instanceof Error ? error.message : String(error)}`)
  }

  // ----------------------------------------------------------------- section

  try {
    const dispose = ctx.systemPrompt.section({
      name: 'plangraph:policy',
      order: POLICY_ORDER,
      text(context) {
        try {
          const agent = context?.agent ?? context?.scope?.agent ?? undefined
          const sessionId = typeof agent?.id === 'string' ? agent.id : undefined
          if (sessionId === undefined) return ''
          if (agent?.session !== undefined) noteSession(agent)
          const attached = attachedIdOf(sessionId)
          if (attached === null) {
            // The switch is on but nothing is attached yet. That is the state in
            // which this plugin has work to do: say so, instead of staying
            // silent. A silent section here is why the mode used to look inert.
            if (modeStateOf(sessionId).active !== true) return ''
            return renderEmptyPolicy()
          }
          const graph = snapshots.get(sessionId)
          if (graph === undefined) {
            // The section is synchronous and the graph is a file: read it once
            // in the background so the next assembly has something to say.
            void refresh(sessionId, agent)
            return ''
          }
          if (graph.id !== attached) {
            void refresh(sessionId, agent)
            return ''
          }
          return renderPolicy(graph, sessionId, guardCache)
        } catch {
          // Prompt assembly must not throw because a plugin's data changed
          // shape; an empty section is the honest degradation.
          return ''
        }
      },
    })
    if (typeof dispose === 'function') disposers.push(dispose)
  } catch (error) {
    log(`cannot register the policy section: ${error instanceof Error ? error.message : String(error)}`)
  }

  // ------------------------------------------------------------------- panel

  let panelService
  try {
    panelService = new PlanGraphPanelService(bridge)
    // ON THE PLUGIN CONTEXT: a service donated inside ctx.inject's child Context
    // stays scoped to the plugin and is invisible to the Typert gateway.
    ctx.provide(SERVICE_KEY, panelService)
  } catch (error) {
    log(`cannot provide the plangraph service: ${error instanceof Error ? error.message : String(error)}`)
    panelService = undefined
  }

  if (panelService !== undefined && typeof ctx.inject === 'function') {
    try {
      ctx.inject(['typert'], (typertCtx) => {
        try {
          const typert = typertCtx.typert ?? (typeof typertCtx.get === 'function' ? typertCtx.get('typert') : undefined)
          if (typert === undefined || typert === null) return
          // Registration is application-global, so a reload that re-registers
          // the same package must be a no-op rather than a duplicate error.
          if (typeof typert.getPackage === 'function' && typert.getPackage(PANEL_MANIFEST.package, 'host')) return
          typert.register(PANEL_MANIFEST)
        } catch (error) {
          log(`cannot register the plan graph panel manifest: ${error instanceof Error ? error.message : String(error)}`)
        }
      })
    } catch (error) {
      log(`cannot wait for typert: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // --------------------------------------------------------- session events

  // The log is the only durable record of attachment, so it is also the place to
  // notice that the cache may be stale: a /graphy run or one of this plugin's own
  // tool calls both change what the guard should be enforcing.
  if (typeof ctx.on === 'function') {
    try {
      const dispose = ctx.on('session/event', (session, event) => {
        try {
          const sessionId = typeof session?.id === 'string' ? session.id : undefined
          if (sessionId === undefined) return
          if (!knownSessions.has(sessionId)) knownSessions.set(sessionId, session)
          const type = event?.type
          if (type === 'command/run') {
            const data = event.data
            if (data?.name === COMMAND_NAME) {
              const words = String(data.args ?? '').trim().split(/\s+/).filter(Boolean)
              const verb = words[0] ?? ''
              if (verb === 'off') {
                // Synchronous, in the same tick the command is logged: the guard
                // must stop enforcing before any handler or tool call follows.
                guardCache.clear(sessionId)
                attachedOverrides.delete(sessionId)
                snapshots.delete(sessionId)
              } else if (verb === 'open' && words.length > 1) {
                attachedOverrides.set(sessionId, words[1])
                snapshots.delete(sessionId)
                void refresh(sessionId)
              } else {
                void refresh(sessionId)
              }
            }
            return
          }
          if (type === 'tool/call') {
            const callName = event.data?.name
            if (
              callName === 'plan_graph_submit' ||
              callName === 'plan_graph_read' ||
              callName === 'plan_graph_edit' ||
              callName === 'plan_graph_advance'
            ) {
              void refresh(sessionId)
            }
          }
        } catch {
          // Diagnostics must never break the session log.
        }
      })
      if (typeof dispose === 'function') disposers.push(dispose)
    } catch (error) {
      log(`cannot watch session events: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // ---------------------------------------------------------------- command

  try {
    const commands = serviceOf(ctx, 'commands')
    if (commands === undefined || typeof commands.register !== 'function') {
      log('cannot register /graphy: the commands service is not available')
    } else {
      const dispose = commands.register({
        name: COMMAND_NAME,
        description:
          'Graphy Planner — turn planning into an editable, executable plan graph. ' +
          'Use /graphy to open it, /graphy open <id> to attach a graph, /graphy list, /graphy status, /graphy off to leave.',
        input: { hint: '[open <id>|list|status|off [--force]]' },
        async handler(invocation) {
          const ok = (text) => ({ kind: 'success', text })
          const fail = (text) => ({ kind: 'error', text })
          try {
            const agent = invocation?.agent
            const sessionId = noteSession(agent)
            if (sessionId === undefined) {
              return fail('No workspace session: the plan graph needs a session with a working directory.')
            }
            const store = storeFor(agent)
            if (store === undefined) {
              return fail('No workspace session: the plan graph needs a session with a working directory.')
            }
            const words = String(invocation?.rawInput ?? '').trim().split(/\s+/).filter(Boolean)
            const verb = words[0] ?? ''

            if (verb === 'off') {
              const force = words.includes('--force')
              // Detach. The cache is cleared here, synchronously, so the guard
              // stops enforcing on the very next tool call (§20.1); the graph
              // file and its run are untouched unless --force was passed.
              const entry = guardCache.entryFor(sessionId)
              const graphId = attachedIdOf(sessionId)
              guardCache.clear(sessionId)
              attachedOverrides.delete(sessionId)
              snapshots.delete(sessionId)
              let suffix = ''
              let aborted = false
              if (force && graphId !== null) {
                const graph = await store.read(graphId).catch(() => undefined)
                if (graph !== undefined && (graph.run?.status === 'running' || graph.run?.status === 'blocked')) {
                  const stopped = advanceRun(
                    graph,
                    { outcome: 'abort', evidence: { note: DETACH_NOTE } },
                    { now: new Date().toISOString(), dir: store.displayDir, maxRunSeq: config.maxRunSeq },
                  )
                  if (stopped.refusal === undefined) {
                    try {
                      await store.write({ ...stopped.graph, updatedAt: new Date().toISOString() })
                      suffix = ' The run was aborted.'
                      aborted = true
                    } catch (error) {
                      suffix = ` The run could not be aborted (${error instanceof Error ? error.message : String(error)}).`
                    }
                  }
                }
              }
              /* `at` is only true while the run is really still going. It used to
               * be printed unconditionally, so `off --force` said the run "resumes
               * where it stopped" in the same breath as "The run was aborted" —
               * two sentences, one of them false, about the same run. */
              const at =
                entry === undefined || aborted
                  ? ''
                  : ` The run is still at ${describeEntry(entry)} and resumes where it stopped.`
              return ok(
                `Left Graphy Planner. The policy section is gone and the tool guard is off.${at}` +
                  ` Nothing was deleted.${force ? '' : ' A run in progress is kept until you resume it or pass --force.'}${suffix}`,
              )
            }

            if (verb === 'open') {
              const graphId = words[1]
              if (graphId === undefined) return fail('Usage: /graphy open <graph-id>')
              if (!/^[a-z][a-z0-9-]{0,47}$/.test(graphId)) {
                return fail(`"${graphId}" is not a graph id: ids match ^[a-z][a-z0-9-]{0,47}$.`)
              }
              attachedOverrides.set(sessionId, graphId)
              const graph = await store.read(graphId).catch(() => undefined)
              if (graph === undefined) {
                // A missing file is a normal state: the mode is on and the
                // overlay will show NOT_FOUND until a graph is submitted.
                guardCache.clear(sessionId)
                snapshots.delete(sessionId)
                return ok(
                  `Graphy Planner is on, attached to "${graphId}", but no graph file exists in ${store.displayDir} yet. ` +
                    'Submit a graph or open another id.',
                )
              }
              snapshots.set(sessionId, graph)
              guardCache.setFromGraph(sessionId, graph)
              const node = graph.run?.cursor === undefined ? undefined : findNode(graph, graph.run.cursor)
              return ok(
                `Graphy Planner is on. Attached "${graph.id}" (revision ${graph.revision}, ${graph.run?.status ?? 'review'})` +
                  `${node === undefined ? '' : ` at node "${node.id}" (${node.kind})`}.`,
              )
            }

            if (verb === 'list') {
              const listing = await store.list()
              if (listing.graphs.length === 0) {
                return ok(`Graphy Planner is on. No graphs in ${listing.dir} yet — submit one to start.`)
              }
              const rows = listing.graphs.map(
                (entry) =>
                  `${entry.id} — ${entry.title} (revision ${entry.revision}, ${countNoun(entry.nodeCount, 'node')}, ${entry.lastStatus ?? 'no run'})`,
              )
              const attached = attachedIdOf(sessionId)
              return ok(
                [`Graphy Planner is on. ${countNoun(listing.graphs.length, 'graph')} in ${listing.dir}:`, ...rows]
                  .concat(attached === null ? [] : [`Attached: ${attached}.`])
                  .join('\n'),
              )
            }

            if (verb === 'status') {
              const graphId = attachedIdOf(sessionId)
              if (graphId === null) return ok('Graphy Planner is on. No graph is attached yet.')
              const graph = await store.read(graphId).catch(() => undefined)
              if (graph === undefined) {
                return ok(`Graphy Planner is on, attached to "${graphId}", but that graph is no longer in ${store.displayDir}.`)
              }
              const run = graph.run
              const node = run?.cursor === undefined ? undefined : findNode(graph, run.cursor)
              const entry = guardCache.entryFor(sessionId)
              return ok(
                [
                  `Graph "${graph.id}" — ${graph.title}`,
                  `revision ${graph.revision}, run ${run?.status ?? 'review'}, step ${run?.seq ?? 0}, mode ${effectiveMode(graph)}`,
                  node === undefined ? 'No cursor.' : `Cursor: node "${node.id}" (${node.kind}) — ${node.title}`,
                  entry === undefined || !Array.isArray(entry.allowedTools)
                    ? 'The guard allows every tool at this node.'
                    : entry.allowedTools.length === 0
                      ? 'The guard allows no tools at this node.'
                      : `The guard allows: ${entry.allowedTools.join(', ')}.`,
                ].join('\n'),
              )
            }

            // Bare `/graphy` and any unrecognised verb: enter the mode. The
            // projection has already flipped `active` (§20.1), so refusing here
            // would leave the model under no section while the guard still ran.
            const graphId = attachedIdOf(sessionId)
            if (graphId === null) {
              // Nothing is adopted here, on purpose. A plan belongs to the chat
              // that made it: this session's own log already replays every
              // `plan_graph_submit` and every `/graphy open`, so re-arming
              // reattaches the plan this chat was working on, and a chat that
              // never had one starts empty. Reaching into the store for "the
              // newest plan in the workspace" would hand one chat's plan to
              // another — the switch would then be reporting someone else's work.
              // The files stay shared and `/graphy list` still lists them; only
              // the attachment is scoped to this conversation.
              return ok(
                'Graphy Planner is on. This chat has no plan attached yet: describe the work as a graph and ' +
                  'call plan_graph_submit, or attach an existing one with /graphy open <id> (/graphy list shows them).',
              )
            }
            void refresh(sessionId, agent)
            return ok(`Graphy Planner is on. Attached "${graphId}".`)
          } catch (error) {
            return fail(error instanceof Error ? error.message : String(error))
          }
        },
      })
      if (typeof dispose === 'function') disposers.push(dispose)
    }
  } catch (error) {
    log(`cannot register /${COMMAND_NAME}: ${error instanceof Error ? error.message : String(error)}`)
  }

  // -------------------------------------------------------------- tear down

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      for (const dispose of disposers.splice(0)) {
        try {
          dispose()
        } catch {
          // a disposer that throws must not keep the others alive
        }
      }
      guardCache.clearAll()
      snapshots.clear()
      attachedOverrides.clear()
      knownSessions.clear()
      liveAgents.clear()
      refreshing.clear()
      if (projectionHandle !== undefined) {
        void Promise.resolve()
          .then(() => projectionHandle.dispose())
          .catch((error) => log(`cannot dispose the projection: ${error instanceof Error ? error.message : String(error)}`))
        projectionHandle = undefined
      }
    })
  }

  log('host half loaded')
}
