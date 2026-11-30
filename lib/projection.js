// The session projection: one unit, one wire value, no new event types.
//
// Source of truth: docs/protocol.md §20 and §20.1 and docs/design.md §7. Where
// this file and those documents differ, the document wins and this file is the
// bug.
//
// Wire value (§20):
//   { "active": true, "graphId": "migrate-auth", "touch": 4 }
//
// What this unit is FOR: attachment. It answers "is the mode on, and which graph
// is attached" so the browser can mount the strip and the editor. It does NOT
// carry the cursor, the status or the sequence number: those live in the graph
// file and reach the browser through the panel's `state` and `load` methods.
//
// What it deliberately does NOT do: read `command/done` or any tool result. The
// fold only looks at `command/run` (and its `args`) plus this plugin's own
// `tool/call` arguments (§20.1). Enforcement is not the projection's job — the
// command handler clears the guard cache synchronously in the same call.
//
// Why no new event type (design.md §7, `.tmp/dshdocs/practices.md:21`): a live
// `Session.append()` cannot set `ignorable: true` for a type the session does
// not already know, so a session carrying one such event would refuse to reopen.
// The graph is a file; the log carries attachment and a refetch counter.

import { PATTERNS, isPlainObject, slugify } from './graph.js'

/** The projection key. Stable: it is part of the plugin's public wire shape. */
export const PROJECTION_KEY = 'plangraph'

/**
 * Bumped whenever the fold changes shape. 1 is the first frozen version
 * (protocol.md §20); re-registering the same key at a different version throws.
 */
export const STATE_VERSION = 1

/** The stored command name. A literal, never a config key (§18). */
export const COMMAND_NAME = 'graphy'

/** Duck-typed stand-ins for the zod schemas the registry expects to `parse`. */
const passthrough = Object.freeze({ parse: (value) => value })
const stateSchema = passthrough
const viewSchema = passthrough

/** The empty state: no mode, no attachment, no refetch pressure. */
export function initState() {
  return { active: false, graphId: null, touch: 0 }
}

function touchOf(state) {
  return Number.isSafeInteger(state.touch) && state.touch >= 0 ? state.touch : 0
}

function stringOrNull(value) {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** `args` is the raw text after the command name, leading space included. */
function wordsOf(args) {
  if (typeof args !== 'string') return []
  return args.trim().split(/\s+/).filter((word) => word.length > 0)
}

/**
 * Which graph id does a submit call claim? The explicit `graph.id` when it is a
 * legal id, otherwise the slug the host would derive from the title (§7). The
 * fold cannot know whether the submit will be accepted, so it predicts the same
 * way the host decides: this is why `touch` is described as "refetch", not as
 * "saved successfully" (§20.1 accepted consequence).
 */
export function submittedGraphId(graph) {
  if (!isPlainObject(graph)) return null
  const explicit = stringOrNull(graph.id)
  if (explicit !== null && PATTERNS.graphId.test(explicit)) return explicit
  const title = typeof graph.title === 'string' ? graph.title.trim() : ''
  if (title.length === 0) return null
  return slugify(title)
}

/** Parse `tool/call` arguments, which the log stores as a JSON string. */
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

/**
 * The fold. PURE and SYNCHRONOUS: no I/O, no clock, no context. Returns the SAME
 * state reference for every event it ignores, which is what lets the projection
 * registry skip downstream work on unrelated traffic.
 */
export function applyEvent(state, event) {
  const type = event?.type
  const data = event?.data

  if (type === 'command/run') {
    if (data?.name !== COMMAND_NAME) return state
    const words = wordsOf(data?.args)
    const verb = words[0]
    if (verb === 'off') {
      if (state.active === false) return state
      return { ...state, active: false }
    }
    if (verb === 'open' && typeof words[1] === 'string' && words[1].length > 0) {
      return { active: true, graphId: words[1], touch: touchOf(state) + 1 }
    }
    // Every other argument, including none, enters the mode without moving the
    // attachment: `/graphy` and `/graphy list` keep what was already attached.
    if (state.active === true) return state
    return { ...state, active: true }
  }

  if (type === 'tool/call') {
    const name = data?.name
    if (name === 'plan_graph_submit') {
      // §20 applies this rule only when `arguments.graph` is an object; a submit
      // that carried no graph is a malformed call and moves nothing here.
      const args = callArguments(event)
      if (!isPlainObject(args?.graph)) return state
      const graphId = submittedGraphId(args.graph)
      // A submit is not a power switch. When the mode is OFF, a graph that was
      // proposed by a turn started before the user disarmed it must not silently
      // turn the mode back on — that is exactly how the switch appeared stuck on.
      // The graph is still attached (so it is saved and reachable), but `active`
      // stays false until the user arms the mode again.
      if (state.active !== true) {
        return { ...state, graphId: graphId ?? state.graphId, touch: touchOf(state) + 1 }
      }
      return { active: true, graphId, touch: touchOf(state) + 1 }
    }
    if (name === 'plan_graph_edit' || name === 'plan_graph_advance') {
      return { ...state, touch: touchOf(state) + 1 }
    }
    return state
  }

  return state
}

/** The wire value. Plain JSON, never the state object itself. */
export function viewState(state) {
  return {
    active: state?.active === true,
    graphId: stringOrNull(state?.graphId),
    touch: touchOf(state ?? {}),
  }
}

/**
 * The `ProjectionDefinition` handed to `ctx.sessionProjections.register()`.
 *
 * `init` ignores the header: attachment is not derivable from it, and the fold
 * replays the session's own events to rebuild whatever was there.
 */
export function projectionDefinition() {
  return {
    key: PROJECTION_KEY,
    stateVersion: STATE_VERSION,
    stateSchema,
    init: () => initState(),
    apply: (state, event) => applyEvent(isPlainObject(state) ? state : initState(), event),
    wire: {
      viewSchema,
      view: (state) => viewState(state),
    },
  }
}
