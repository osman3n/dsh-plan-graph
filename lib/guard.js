// The tool guard: the only part of this plugin that can refuse a tool call.
//
// Source of truth: docs/protocol.md §15 and docs/design.md §7. Where this file
// and those documents differ, the document wins and this file is the bug.
//
// The load-bearing constraint: a guard is SYNCHRONOUS (`.tmp/dshdocs/practices.md`
// "a guard is synchronous"), so it cannot stat, read or parse a graph file per
// tool call. It reads an in-memory cache that is:
//
//   written  by the command handler on entry, by every accepted tool write and
//            by every accepted panel write,
//   folded   from the `plangraph` session projection when a session first shows
//            up after a reload, a resume or a fork,
//   cleared  synchronously by `/graphy off`, by `abort` and by a finished run.
//
// A missing cache entry means "no guard", never "deny everything": a stale
// allowlist is worse than no allowlist, because it silently breaks tools the
// user never restricted. Only a *present* entry with an array `tools` list
// denies anything.

import { ACTIVE_RUN_STATUSES, allowedToolsOf, isPlainObject } from './graph.js'

/**
 * The five names the guard never denies (protocol.md §15). `plan_graph_*` stay
 * callable so the model can always read, edit or advance the graph it is stuck
 * on; `ask_user_question` stays callable because a guard that blocks asking is a
 * guard that traps the model.
 */
export const NEVER_BLOCKED = Object.freeze([
  'plan_graph_submit',
  'plan_graph_read',
  'plan_graph_edit',
  'plan_graph_advance',
  'ask_user_question',
])

/** One line, no trailing newline (protocol.md §15). */
export function denialMessage(nodeId, nodeKind, toolName, allowed) {
  const head = `plan-graph: the cursor is on node "${nodeId}" (${nodeKind})`
  // `to` is only accepted from a decide node (protocol.md §10.1), so a decide
  // cursor is told to pass it and every other kind is not. The two documented
  // example sentences are reproduced verbatim.
  const next =
    nodeKind === 'decide'
      ? 'Call plan_graph_advance with to and the chosen option.'
      : 'Call plan_graph_advance.'
  if (allowed.length === 0) {
    return `${head}, which allows no tools. ${next}`
  }
  const tail = nodeKind === 'decide' ? next : 'Finish this node with an allowed tool, or call plan_graph_advance.'
  return `${head}, which does not allow "${toolName}". Allowed tools here: ${allowed.join(', ')}. ${tail}`
}

/**
 * The per-session guard cache.
 *
 * Entries are plain objects so they can be inspected from a test or a log line
 * without reaching into a class:
 *   { graphId, revision, status, cursor, nodeKind, allowedTools, enforcement,
 *     pendingViolations }
 */
export class GuardCache {
  constructor(options = {}) {
    this.entries = new Map()
    this.extraAllowed = Array.isArray(options.guardAllow) ? options.guardAllow.filter((name) => typeof name === 'string') : []
    this.defaultAdvisory = options.advisory === true
  }

  /** The exempt set: the five names plus whatever host config added. */
  get neverBlocked() {
    return this.extraAllowed.length === 0 ? NEVER_BLOCKED : [...NEVER_BLOCKED, ...this.extraAllowed]
  }

  entryFor(sessionId) {
    if (typeof sessionId !== 'string') return undefined
    return this.entries.get(sessionId)
  }

  /** Drop an entry: the session is detached, aborted, or its graph is gone. */
  clear(sessionId) {
    if (typeof sessionId !== 'string') return false
    return this.entries.delete(sessionId)
  }

  clearAll() {
    this.entries.clear()
  }

  /**
   * Write the entry from a graph the caller has just read or written.
   *
   * A graph whose run is not `running`/`blocked` has no cursor, so there is
   * nothing to enforce and the entry is cleared instead of written: this is the
   * one place where "not running" and "not attached" collapse into the same
   * action, because the guard only ever asks about the cursor.
   *
   * Returns `true` when an entry now exists.
   */
  setFromGraph(sessionId, graph) {
    if (typeof sessionId !== 'string') return false
    const run = isPlainObject(graph) ? graph.run : undefined
    if (!isPlainObject(run) || !ACTIVE_RUN_STATUSES.includes(run.status) || typeof run.cursor !== 'string') {
      this.entries.delete(sessionId)
      return false
    }
    const nodes = Array.isArray(graph.nodes) ? graph.nodes : []
    const node = nodes.find((candidate) => isPlainObject(candidate) && candidate.id === run.cursor)
    if (node === undefined) {
      this.entries.delete(sessionId)
      return false
    }
    const declared = isPlainObject(graph.meta) ? graph.meta.enforcement : undefined
    const enforcement = this.defaultAdvisory || declared === 'advisory' ? 'advisory' : 'enforce'
    const previous = this.entries.get(sessionId)
    this.entries.set(sessionId, {
      graphId: String(graph.id ?? ''),
      revision: Number.isSafeInteger(graph.revision) ? graph.revision : 0,
      status: run.status,
      cursor: run.cursor,
      nodeKind: String(node.kind ?? ''),
      allowedTools: allowedToolsOf(node),
      enforcement,
      pendingViolations: Array.isArray(previous?.pendingViolations) ? previous.pendingViolations : [],
    })
    return true
  }

  /**
   * The guard itself. Returns `undefined` to allow, a one-line string to deny.
   *
   * Denial needs ALL of (protocol.md §15): an entry exists, the cursor is a
   * node, that node's `tools` is an ARRAY (`null` is unrestricted), and the
   * called tool is neither in that array nor in the exempt set.
   */
  check(execution) {
    if (execution === undefined || execution === null) return undefined
    const toolName = execution.name
    if (typeof toolName !== 'string' || toolName.length === 0) return undefined
    if (this.neverBlocked.includes(toolName)) return undefined
    const sessionId = execution.agent?.id
    const entry = this.entryFor(sessionId)
    if (entry === undefined) return undefined
    if (!Array.isArray(entry.allowedTools)) return undefined
    if (entry.allowedTools.includes(toolName)) return undefined

    if (entry.enforcement === 'advisory') {
      // Advisory mode denies nothing; it records what it would have denied on
      // the current step, so the next plan_graph_advance can report it.
      if (entry.pendingViolations.length < 20) {
        entry.pendingViolations.push({ tool: toolName, at: new Date().toISOString() })
      }
      return undefined
    }
    return denialMessage(entry.cursor, entry.nodeKind, toolName, entry.allowedTools)
  }

  /** Take the violations recorded since the last advance (advisory mode). */
  drainViolations(sessionId) {
    const entry = this.entryFor(sessionId)
    if (entry === undefined) return []
    const taken = entry.pendingViolations
    entry.pendingViolations = []
    return taken
  }

  /** Keep the violations: the advance they belonged to was refused. */
  restoreViolations(sessionId, violations) {
    const entry = this.entryFor(sessionId)
    if (entry === undefined || !Array.isArray(violations) || violations.length === 0) return
    entry.pendingViolations = [...violations, ...entry.pendingViolations].slice(0, 20)
  }
}

/**
 * Build the `ToolGuard` callback handed to `ctx.tools.guard()`.
 *
 * Kept separate from the cache so the cache can be exercised without a Cordis
 * context, and so the guard's only dependency is an object it does not own.
 */
export function createGuard(cache) {
  return function planGraphGuard(execution) {
    try {
      return cache.check(execution)
    } catch {
      // A guard that throws would fail the whole tool call with an unexplained
      // error. A guard that allows is the honest failure: the mode is advisory
      // about a cache it could not read, and the advance validation still holds.
      return undefined
    }
  }
}

/**
 * The message the panel/command layer shows for an entry, used by `/graphy off`
 * to name the cursor node before detaching (protocol.md §20.1).
 */
export function describeEntry(entry) {
  if (entry === undefined) return ''
  return `node "${entry.cursor}" (${entry.nodeKind})${entry.status === 'blocked' ? ', blocked' : ''}`
}
