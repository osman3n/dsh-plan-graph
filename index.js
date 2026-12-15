// Graphy Planner v2 — host half.
//
// Goal-model planner: goals have stages, goals decompose into sub-goals, each
// goal may be reached through several alternative flows, and flows may repeat
// until conditions hold. The model works through plan_goal_* tools under a
// guard that enforces the focused step's optional tool allowlist.
//
// Three layers of state: the plan FILE is the truth; the guardCache is a
// synchronous per-session copy; the `plangraph` session projection carries
// attachment only (/graphy on|off|open). The Goal board (Plan tab) is served by
// the PlanGraphPanelService through Typert; the browser never reads files.

import { randomUUID } from 'node:crypto'

import { createTools } from './lib/tools.js'
import { GuardCache, createGuard } from './lib/guard.js'
import { createStoreCache, resolveSessionCwd } from './lib/store.js'
import { projectionDefinition } from './lib/projection.js'
import { EMPTY_POLICY, renderPolicy } from './lib/policy.js'
import { PANEL_MANIFEST, PlanGraphPanelService, SERVICE_KEY } from './lib/panel.js'
import { view } from './lib/engine.js'
import { LIMITS } from './lib/model.js'

export const name = 'plan-graph'
export const inject = ['tools', 'systemPrompt', 'sessionProjections', 'commands']

const COMMAND_NAME = 'graphy'
const POLICY_ORDER = 42

const DEFAULTS = Object.freeze({ storageDir: '.dsh/plan-graph', revisionHistory: LIMITS.revisionHistory, advisory: false, guardAllow: [] })

export const Config = {
  '~standard': {
    version: 1,
    vendor: 'dsh-plan-graph',
    validate(value) {
      const input = value === undefined || value === null ? {} : value
      if (typeof input !== 'object' || Array.isArray(input)) return { issues: [{ message: 'config must be an object', path: [] }] }
      return { value: input }
    },
  },
}

function normalizeConfig(raw) {
  const input = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  return {
    storageDir: typeof input.storageDir === 'string' && input.storageDir.trim().length > 0 ? input.storageDir.trim() : DEFAULTS.storageDir,
    revisionHistory: Number.isSafeInteger(input.revisionHistory) && input.revisionHistory > 0 ? input.revisionHistory : DEFAULTS.revisionHistory,
    advisory: input.advisory === true,
    guardAllow: Array.isArray(input.guardAllow) ? input.guardAllow.filter((x) => typeof x === 'string' && x.length > 0) : [],
  }
}

function createLog(ctx) {
  return function log(message) {
    const text = `plan-graph: ${String(message).replace(/^plan-graph:\s*/, '')}`
    try {
      if (typeof ctx?.logger?.info === 'function') ctx.logger.info(text)
      else console.log(text)
    } catch {
      /* logging must never break the plugin */
    }
  }
}

function serviceOf(ctx, serviceName) {
  if (ctx === undefined || ctx === null) return undefined
  if (typeof ctx.get === 'function') {
    try {
      const found = ctx.get(serviceName)
      if (found !== undefined && found !== null) return found
    } catch {
      /* fall through to the direct property */
    }
  }
  try {
    return ctx[serviceName]
  } catch {
    return undefined
  }
}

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
  const config = normalizeConfig(rawConfig)
  const guardCache = new GuardCache({ guardAllow: config.guardAllow })
  const storeForCwd = createStoreCache({ storageDir: config.storageDir, revisionHistory: config.revisionHistory, log })

  const snapshots = new Map()
  const attachedOverrides = new Map()
  const knownSessions = new Map()
  const liveAgents = new Map()
  const refreshing = new Map()
  let projectionHandle

  function noteSession(agent) {
    const sessionId = typeof agent?.id === 'string' ? agent.id : undefined
    if (sessionId === undefined) return sessionId
    const session = agent?.session
    if (session !== undefined && session !== null && !knownSessions.has(sessionId)) knownSessions.set(sessionId, session)
    if (typeof agent?.inject === 'function' && liveAgents.get(sessionId) !== agent) liveAgents.set(sessionId, agent)
    return sessionId
  }

  function modeStateOf(sessionId) {
    if (typeof sessionId !== 'string' || projectionHandle === undefined) return { active: false, graphId: null }
    const session = knownSessions.get(sessionId)
    if (session === undefined) return { active: false, graphId: null }
    try {
      const state = projectionHandle.stateOf(session)
      if (state?.active !== true) return { active: false, graphId: null }
      return { active: true, graphId: typeof state.graphId === 'string' && state.graphId.length > 0 ? state.graphId : null }
    } catch {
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

  /** Record a doc this process just read or wrote: snapshot, guard, attachment. */
  function setDoc(agent, doc) {
    const sessionId = noteSession(agent)
    if (sessionId === undefined || !doc || typeof doc.id !== 'string') return
    snapshots.set(sessionId, doc)
    attachedOverrides.set(sessionId, doc.id)
    if (config.advisory) guardCache.clear(sessionId)
    else guardCache.setFromDoc(sessionId, doc)
  }

  function clearGuard(agent) {
    const sessionId = typeof agent?.id === 'string' ? agent.id : undefined
    if (sessionId === undefined) return
    guardCache.clear(sessionId)
    snapshots.delete(sessionId)
  }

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
        const res = await store.read(target).catch(() => undefined)
        if (res === undefined || res.ok !== true) {
          guardCache.clear(sessionId)
          snapshots.delete(sessionId)
          return
        }
        snapshots.set(sessionId, res.doc)
        if (!config.advisory) guardCache.setFromDoc(sessionId, res.doc)
      } catch (error) {
        log(error instanceof Error ? error.message : String(error))
      } finally {
        refreshing.delete(sessionId)
      }
    })()
    refreshing.set(sessionId, run)
    return run
  }

  function inject(agent, text) {
    try {
      const live = liveAgents.get(agent?.id)
      const target = typeof agent?.inject === 'function' ? agent : live
      if (typeof target?.inject === 'function') {
        target.inject(noticeMessage(text))
        return true
      }
    } catch (error) {
      log(`cannot inject a notice: ${error instanceof Error ? error.message : String(error)}`)
    }
    return false
  }

  function wake(agent, text) {
    try {
      const live = liveAgents.get(agent?.id)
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
    setDoc,
    clearGuard,
    refresh,
    config,
    log,
    attached(agent) {
      return attachedIdOf(noteSession(agent))
    },
    attach(agent, graphId) {
      const sessionId = noteSession(agent)
      if (sessionId === undefined) return
      attachedOverrides.set(sessionId, graphId)
      void refresh(sessionId, agent)
    },
    workspaceRoot(agent) {
      return resolveSessionCwd(ctx, agent) ?? process.cwd()
    },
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
      const fallbackId = [...knownSessions.keys()].at(-1)
      if (fallbackId !== undefined) {
        const live = liveAgents.get(fallbackId)
        if (live !== undefined) return live
        return { id: fallbackId, session: knownSessions.get(fallbackId) }
      }
      try {
        const listed = agents?.list?.()
        const candidate = Array.isArray(listed) ? listed.at(-1) : undefined
        if (candidate !== undefined && candidate !== null) {
          noteSession(candidate)
          return candidate
        }
      } catch {
        /* none */
      }
      return undefined
    },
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
            if (modeStateOf(sessionId).active !== true) return ''
            return EMPTY_POLICY
          }
          const doc = snapshots.get(sessionId)
          if (doc === undefined || doc.id !== attached) {
            void refresh(sessionId, agent)
            return ''
          }
          const guardNote = guardCache.describe ? guardCache.describe(sessionId) : ''
          return renderPolicy(doc, { guardNote: guardNote ?? '', sessionId })
        } catch {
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
          if (typeof typert.getPackage === 'function' && typert.getPackage(PANEL_MANIFEST.package, 'host')) return
          typert.register(PANEL_MANIFEST)
        } catch (error) {
          log(`cannot register the Goal board manifest: ${error instanceof Error ? error.message : String(error)}`)
        }
      })
    } catch (error) {
      log(`cannot wait for typert: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // --------------------------------------------------------- session events
  if (typeof ctx.on === 'function') {
    try {
      const dispose = ctx.on('session/event', (session, event) => {
        try {
          const sessionId = typeof session?.id === 'string' ? session.id : undefined
          if (sessionId === undefined) return
          if (!knownSessions.has(sessionId)) knownSessions.set(sessionId, session)
          const type = event?.type
          const data = event?.data
          if (type === 'command/run' && data?.name === COMMAND_NAME) {
            const words = String(data.args ?? '').trim().split(/\s+/).filter(Boolean)
            const verb = words[0] ?? ''
            if (verb === 'off') {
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
          } else if (type === 'tool/call') {
            const callName = data?.name
            if (typeof callName === 'string' && callName.startsWith('plan_goal_')) void refresh(sessionId)
          }
        } catch {
          /* diagnostics must never break the session log */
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
        description: 'Graphy Planner — goal-model planning. /graphy to activate and show the attached plan, /graphy open <id>, /graphy list, /graphy status, /graphy off. Open the Goal board in the Plan tab.',
        input: { hint: '[open <id>|list|status|off]' },
        async handler(invocation) {
          const good = (text) => ({ kind: 'success', text })
          const bad = (text) => ({ kind: 'error', text })
          try {
            const agent = invocation?.agent
            const sessionId = noteSession(agent)
            if (sessionId === undefined) return bad('No workspace session: the goal planner needs a session with a working directory.')
            const store = storeFor(agent)
            if (store === undefined) return bad('No workspace session with a working directory.')
            const words = String(invocation?.rawInput ?? '').trim().split(/\s+/).filter(Boolean)
            const verb = words[0] ?? ''

            if (verb === 'off') {
              guardCache.clear(sessionId)
              attachedOverrides.delete(sessionId)
              snapshots.delete(sessionId)
              return good('Left Graphy Planner. Nothing was deleted. The plan keeps its state; re-attach with /graphy open <id>.')
            }
            if (verb === 'list') {
              const graphs = store.list()
              if (graphs.length === 0) return good('No plans in this workspace yet. Ask the model to propose one with plan_goal_submit.')
              return good(['Plans in this workspace:', ...graphs.map((g) => `  ${g.id} — ${g.title} (rev ${g.revision}, ${g.status ?? '?'})`)].join('\n'))
            }
            if (verb === 'open') {
              const id = words[1]
              if (id === undefined) return bad('Usage: /graphy open <id>')
              const res = await store.read(id)
              if (res.ok !== true) return bad(res.message ?? `cannot open "${id}"`)
              attachedOverrides.set(sessionId, res.doc.id)
              snapshots.set(sessionId, res.doc)
              if (!config.advisory) guardCache.setFromDoc(sessionId, res.doc)
              return good(`Attached "${res.doc.id}" — ${res.doc.title} (run ${res.doc.run.status}, rev ${res.doc.revision}). The Goal board in the Plan tab shows it.`)
            }
            const attached = attachedIdOf(sessionId)
            if (attached === null) {
              const graphs = store.list()
              return good(`Graphy Planner is on. No plan is attached to this chat yet: propose one with plan_goal_submit, or /graphy open <id>.` + (graphs.length > 0 ? ` Plans here: ${graphs.map((g) => g.id).join(', ')}.` : ''))
            }
            const res = await store.read(attached)
            if (res.ok !== true) return bad(res.message ?? `cannot read "${attached}"`)
            snapshots.set(sessionId, res.doc)
            if (!config.advisory) guardCache.setFromDoc(sessionId, res.doc)
            const board = view(res.doc)
            return good(`Graphy Planner is on. Attached "${res.doc.id}" — ${res.doc.title} (run ${res.doc.run.status}, rev ${res.doc.revision}).\nGoals: ${board.goals.map((g) => `${g.id} [${g.stage}]`).join(', ')}.`)
          } catch (error) {
            return bad(error instanceof Error ? error.message : String(error))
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
          /* keep disposing the rest */
        }
      }
      guardCache.clearAll()
      snapshots.clear()
      attachedOverrides.clear()
      knownSessions.clear()
      liveAgents.clear()
      refreshing.clear()
      if (projectionHandle !== undefined) {
        const handle = projectionHandle
        projectionHandle = undefined
        void Promise.resolve().then(() => handle.dispose()).catch((error) => log(`cannot dispose the projection: ${error instanceof Error ? error.message : String(error)}`))
      }
    })
  }

  log('host half loaded (v2 goal model)')
}
