// Graph storage: one JSON file per graph under <cwd>/.dsh/plan-graph.
//
// Source of truth: docs/protocol.md §19 (files and revisions) and §18
// (revisionHistory). Where this file and that document differ, the document wins
// and this file is the bug.
//
// Layout:
//   <cwd>/.dsh/plan-graph/
//     index.json                cache of { version, dir, graphs[] }
//     <id>.json                 one PlanGraph, pretty-printed with 2 spaces
//     revisions/<id>/r<N>.json  the graph as it was at revision N
//     revisions/<id>/.keep      keeps an empty snapshot directory in git
//
// Every function here is filesystem-only. Nothing in this module knows what a
// tool call is, which session asked, or what the guard should do; that keeps the
// validator (lib/graph.js) and the store the two halves of one write path
// (protocol.md §1: no second path into the file).

import { constants as fsConstants } from 'node:fs'
import { access, mkdir, open, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

import { PATTERNS } from './graph.js'

/** Default location, relative to a session's working directory (§18). */
export const DEFAULT_STORAGE_DIR = '.dsh/plan-graph'

/** One retry after 50 ms, per §19. */
const WRITE_RETRY_MS = 50
const WRITE_ATTEMPTS = 2

/**
 * How old a `*.json.tmp` must be before it counts as abandoned. `atomicWrite`
 * unlinks its own temp on any failure it sees, so a survivor means the process
 * died mid-write; anything younger might be another session's live write and is
 * left alone.
 */
const TEMP_STALE_MS = 60_000

const posix = (text) => text.split(sep).join('/')

/** The fields one `index.json` entry carries (§19). A tied timestamp compares exactly these. */
const INDEX_ENTRY_KEYS = ['title', 'revision', 'nodeCount', 'edgeCount', 'updatedAt', 'lastStatus']

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

async function exists(path) {
  try {
    await access(path, fsConstants.F_OK)
    return true
  } catch {
    return false
  }
}

const delay = (ms) => new Promise((done) => setTimeout(done, ms))

/**
 * Resolve a session's working directory without assuming the published `Agent`
 * type carries a `session` (it does not: it is `{ readonly id }`). The same
 * defensive order as plugins/workflow-kit/index.js:210-229.
 */
export function resolveSessionCwd(ctx, agent) {
  const candidate = (value) => {
    if (typeof value !== 'string') return undefined
    const text = value.trim()
    return text.length > 0 && isAbsolute(text) ? text : undefined
  }
  const direct = candidate(agent?.session?.header?.cwd) ?? candidate(agent?.header?.cwd)
  if (direct !== undefined) return direct
  try {
    const sessions = serviceOf(ctx, 'sessions')
    return candidate(sessions?.get?.(agent?.id)?.header?.cwd)
  } catch {
    return undefined
  }
}

function serviceOf(ctx, name) {
  if (ctx === undefined || ctx === null) return undefined
  if (typeof ctx.get === 'function') {
    try {
      const found = ctx.get(name)
      if (found !== undefined && found !== null) return found
    } catch {
      // fall through to the direct property
    }
  }
  return ctx[name]
}

/** Refuse a storage directory that resolves outside the workspace root (§19). */
function resolveStorageDir(cwd, storageDir) {
  const root = resolve(cwd)
  const requested = typeof storageDir === 'string' && storageDir.trim().length > 0 ? storageDir.trim() : DEFAULT_STORAGE_DIR
  const dir = isAbsolute(requested) ? resolve(requested) : resolve(root, requested)
  const rel = relative(root, dir)
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`plan-graph: storageDir "${requested}" leaves the workspace root ${root}`)
  }
  return { root, dir }
}

/**
 * A per-session-directory graph store.
 *
 * The instance is cheap and stateless between calls: every method reads the
 * files it needs. Callers may hold one instance per working directory for the
 * lifetime of the plugin; nothing is cached here (the guard's cache lives in
 * lib/guard.js and is deliberately not this module's business).
 */
export class GraphStore {
  constructor(options = {}) {
    const cwd = typeof options.cwd === 'string' && options.cwd.trim().length > 0 ? options.cwd.trim() : undefined
    if (cwd === undefined) throw new Error('plan-graph: a graph store needs a working directory')
    const { root, dir } = resolveStorageDir(cwd, options.storageDir)
    this.cwd = root
    this.dir = dir
    this.revisionHistory = Number.isSafeInteger(options.revisionHistory) && options.revisionHistory > 0 ? options.revisionHistory : 20
    this.log = typeof options.log === 'function' ? options.log : () => {}
  }

  /** The display form of the directory, relative to the working directory. */
  get displayDir() {
    const rel = posix(relative(this.cwd, this.dir))
    return rel.length === 0 ? '.' : rel
  }

  pathFor(graphId) {
    return join(this.dir, `${graphId}.json`)
  }

  snapshotDirFor(graphId) {
    return join(this.dir, 'revisions', graphId)
  }

  snapshotPathFor(graphId, revision) {
    return join(this.snapshotDirFor(graphId), `r${revision}.json`)
  }

  /** Both the id pattern and the resolved-path test, before any read or write. */
  assertSafeId(graphId) {
    if (typeof graphId !== 'string' || !PATTERNS.graphId.test(graphId)) {
      throw new Error(`plan-graph: "${String(graphId)}" is not a graph id`)
    }
    const path = this.pathFor(graphId)
    const rel = relative(this.dir, path)
    if (rel.startsWith('..') || isAbsolute(rel)) {
      throw new Error(`plan-graph: refusing a graph path outside ${this.displayDir}`)
    }
    return graphId
  }

  // ------------------------------------------------------------------ reading

  /** Every graph file beside `index.json`, newest `updatedAt` first. */
  async ids() {
    let entries
    try {
      entries = await readdir(this.dir, { withFileTypes: true })
    } catch (error) {
      if (error?.code === 'ENOENT') return []
      throw error
    }
    const found = []
    for (const entry of entries) {
      if (!entry.isFile()) continue
      if (!entry.name.endsWith('.json')) continue
      if (entry.name === 'index.json') continue
      const id = entry.name.slice(0, -'.json'.length)
      if (PATTERNS.graphId.test(id)) found.push(id)
    }
    return found.sort()
  }

  /** One graph, or `undefined` when the file is missing. Throws on bad JSON. */
  async read(graphId) {
    this.assertSafeId(graphId)
    const path = this.pathFor(graphId)
    let text
    try {
      text = await readFile(path, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') return undefined
      throw error
    }
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch (error) {
      throw new Error(`plan-graph: ${this.displayDir}/${graphId}.json is not valid JSON (${messageOf(error)})`)
    }
    if (!isPlainObject(parsed)) throw new Error(`plan-graph: ${this.displayDir}/${graphId}.json is not a graph object`)
    return parsed
  }

  /** The `index.json` summary of one graph, derived from the file itself. */
  summaryOf(graph) {
    return {
      id: String(graph.id ?? ''),
      title: String(graph.title ?? ''),
      revision: Number.isSafeInteger(graph.revision) ? graph.revision : 0,
      nodeCount: Array.isArray(graph.nodes) ? graph.nodes.length : 0,
      edgeCount: Array.isArray(graph.edges) ? graph.edges.length : 0,
      updatedAt: typeof graph.updatedAt === 'string' ? graph.updatedAt : '',
      lastStatus: typeof graph.run?.status === 'string' ? graph.run.status : null,
    }
  }

  /**
   * `list` for the panel (protocol.md §16). Reads `index.json`; when it is
   * missing, disagrees with the files beside it, or is simply out of date, it
   * rebuilds from those files (§19 "Rebuild") and returns the rebuilt list.
   *
   * Why "newer" is a separate test from "right shape": §19 orders a write as
   * graph file first, index second, so a process killed between the two leaves
   * the same number of files as entries and a summary of an older revision.
   * Measured on this repo: the picker answered r1 while the file held r2, and
   * went on doing that for every later call, because nothing compared the two.
   */
  async list() {
    const ids = await this.ids()
    await this.sweepTemps()
    const cached = await this.readIndex()
    if (cached !== undefined && Array.isArray(cached.graphs) && cached.entryCount === ids.length) {
      const known = new Set(cached.graphs.map((entry) => entry.id))
      if (ids.every((id) => known.has(id)) && (await this.indexIsCurrent(ids))) {
        const graphs = [...cached.graphs].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        return { dir: this.displayDir, graphs }
      }
    }
    return this.rebuildIndex(ids)
  }

  /**
   * Is `index.json` newer than every graph file beside it?
   *
   * §19 orders a write as graph file first, index second, so an index at least
   * as new as all the graphs it summarises cannot be behind them. A killed
   * process leaves the graph renamed and the index untouched, which makes the
   * graph strictly newer and this answers NO. Measured on this repo: the picker
   * answered r1 while the file held r2, and went on doing that for every later
   * call, because nothing compared the two.
   *
   * Stats rather than reads: comparing the entries against the files would cost
   * one read plus one parse per graph (9.55 ms for 50 graphs, 263 KB). This is
   * one stat per graph, issued together — 0.82 ms for the same answer, because
   * the ordering the protocol already promises is the evidence. A cache that
   * lies is not cheaper than one that does not; a cache that has to re-read its
   * sources to be trustworthy is not a cache at all.
   */
  async indexIsCurrent(ids) {
    let indexTime
    try {
      indexTime = (await stat(join(this.dir, 'index.json'))).mtimeMs
    } catch {
      return false
    }
    let times
    try {
      times = await Promise.all(ids.map((id) => stat(this.pathFor(id))))
    } catch {
      // A file we cannot stat may have just been deleted; rebuilding costs one
      // pass and answers with what is actually there.
      return false
    }
    // Newer than the index means the index never caught up: rebuild.
    if (times.some((info) => info.mtimeMs > indexTime)) return false
    // Equal is not evidence either way — on a coarse-timestamp filesystem a
    // crash can leave both in the same tick — so the tied files are read and
    // compared. Measured here: 0 of 20 normal writes tie, so this costs nothing
    // in practice and closes the window exactly where it exists.
    const tied = []
    for (let i = 0; i < times.length; i += 1) {
      if (times[i].mtimeMs === indexTime) tied.push(ids[i])
    }
    if (tied.length === 0) return true
    const entries = await this.readIndex()
    if (entries === undefined) return false
    const byId = new Map(entries.graphs.map((entry) => [String(entry.id), entry]))
    for (const id of tied) {
      const entry = byId.get(id)
      if (entry === undefined) return false
      let parsed
      try {
        parsed = JSON.parse(await readFile(this.pathFor(id), 'utf8'))
      } catch {
        return false
      }
      if (!isPlainObject(parsed)) return false
      const fresh = this.summaryOf(parsed)
      for (const key of INDEX_ENTRY_KEYS) {
        if (entry[key] !== fresh[key]) return false
      }
    }
    return true
  }

  async readIndex() {
    const path = join(this.dir, 'index.json')
    try {
      const text = await readFile(path, 'utf8')
      const parsed = JSON.parse(text)
      if (!isPlainObject(parsed)) return undefined
      const graphs = Array.isArray(parsed.graphs) ? parsed.graphs.filter(isPlainObject) : []
      return { ...parsed, graphs, entryCount: graphs.length }
    } catch {
      return undefined
    }
  }

  /**
   * Remove `*.json.tmp` files a killed process left behind. `atomicWrite` deletes
   * its own temp whenever it sees the failure, so a survivor means the process
   * died between `open` and `rename`; measured on this repo, two such files sat
   * in the storage directory forever because nothing ever looked. Only files
   * older than `TEMP_STALE_MS` go: a younger temp may be another session's
   * write in progress, and deleting that would corrupt a live save.
   */
  async sweepTemps() {
    let entries
    try {
      entries = await readdir(this.dir, { withFileTypes: true })
    } catch {
      return
    }
    const now = Date.now()
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.tmp')) continue
      const path = join(this.dir, entry.name)
      try {
        const info = await stat(path)
        if (now - info.mtimeMs < TEMP_STALE_MS) continue
        await unlink(path)
        this.log(`plan-graph: removed the abandoned temp file ${this.displayDir}/${entry.name}`)
      } catch (error) {
        // Another process may have finished its rename, or the file may be
        // locked; either way the sweep is a courtesy, never a failure (§19).
        this.log(`plan-graph: cannot remove ${entry.name} (${messageOf(error)})`)
      }
    }
  }

  /** Rewrite `index.json` from the files on disk and return the fresh list. */
  async rebuildIndex(ids = undefined) {
    const found = ids ?? (await this.ids())
    await this.sweepTemps()
    const graphs = []
    for (const id of found) {
      try {
        const graph = await this.read(id)
        if (graph === undefined) continue
        graphs.push(this.summaryOf(graph))
      } catch (error) {
        this.log(`plan-graph: skipping ${id}.json while rebuilding the index (${messageOf(error)})`)
      }
    }
    graphs.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    const index = { version: 1, dir: this.displayDir, graphs }
    try {
      await mkdir(this.dir, { recursive: true })
      await writeFile(join(this.dir, 'index.json'), `${JSON.stringify(index, null, 2)}\n`, 'utf8')
    } catch (error) {
      // index.json is a cache; a failure here never fails a caller (§19).
      this.log(`plan-graph: cannot write index.json (${messageOf(error)})`)
    }
    return { dir: this.displayDir, graphs }
  }

  /**
   * Pick a free graph id from a title (§7): the slug, then `-2`, `-3`, … while
   * the derived id already exists on disk.
   */
  async allocateId(base) {
    const slug = PATTERNS.graphId.test(base) ? base : 'graph'
    if (!(await exists(this.pathFor(slug)))) return slug
    for (let suffix = 2; suffix < 1000; suffix += 1) {
      const candidate = `${slug.slice(0, 48 - String(suffix).length - 1)}-${suffix}`
      if (PATTERNS.graphId.test(candidate) && !(await exists(this.pathFor(candidate)))) return candidate
    }
    throw new Error(`plan-graph: cannot find a free graph id for "${slug}"`)
  }

  // ------------------------------------------------------------------ writing

  /**
   * Persist one graph: snapshot first, then the live file, then the index
   * (§19). Returns `{ graph, path }`; throws when the live file cannot be
   * written, leaving the previous file intact.
   *
   * `expect` makes the write CONDITIONAL: pass the revision the caller believes
   * is on disk and the write is abandoned when the file has moved on. Callers
   * that read the file and then write it need this, because between those two
   * awaits anything else may have written — the caller's own re-read cannot
   * close that window, only the check inside the write can. The window is not
   * theoretical: two saves that both read revision 1 both reported "Revision 2
   * saved" and one of them was lost.
   *
   * `#writeLock` serialises the check and the rename against other writes in
   * this process. That covers the plugin's own panel and tools; a second DSH
   * process writing the same file is still last-rename-wins, which is why this
   * narrows the window rather than claiming a cross-process lock.
   */
  async write(graph, options = {}) {
    const graphId = this.assertSafeId(String(graph.id ?? ''))
    const revision = Number.isSafeInteger(graph.revision) && graph.revision > 0 ? graph.revision : 1
    await mkdir(this.dir, { recursive: true })
    if (options.expect !== undefined) {
      return this.#writeIfCurrent(graph, graphId, revision, options.expect)
    }

    if (!(await this.writeSnapshot(graphId, revision, graph))) {
      this.log(`plan-graph: no snapshot for ${graphId} r${revision}; the live file is still written`)
    }

    const path = this.pathFor(graphId)
    await this.atomicWrite(path, `${JSON.stringify(graph, null, 2)}\n`)
    await this.pruneSnapshots(graphId)
    await this.refreshIndexEntry(graph)
    return { graph, path, dir: this.displayDir }
  }

  async writeSnapshot(graphId, revision, graph) {
    const dir = this.snapshotDirFor(graphId)
    try {
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, '.keep'), '', 'utf8')
      await this.atomicWrite(this.snapshotPathFor(graphId, revision), `${JSON.stringify(graph, null, 2)}\n`)
      return true
    } catch (error) {
      this.log(`plan-graph: cannot snapshot ${graphId} r${revision} (${messageOf(error)})`)
      return false
    }
  }

  /**
   * Temp file, fsync where the platform allows it, rename over the target, one
   * retry after 50 ms (§19). A failed rename leaves the old file in place.
   */
  async atomicWrite(path, text) {
    const temp = `${path}.tmp`
    let lastError
    for (let attempt = 1; attempt <= WRITE_ATTEMPTS; attempt += 1) {
      let handle
      try {
        handle = await open(temp, 'w')
        await handle.writeFile(text, 'utf8')
        try {
          await handle.sync()
        } catch {
          // fsync is best effort: some platforms and some mounted filesystems
          // refuse it, and the rename is what makes the write atomic anyway.
        }
        await handle.close()
        handle = undefined
        await rename(temp, path)
        return path
      } catch (error) {
        lastError = error
        if (handle !== undefined) {
          try {
            await handle.close()
          } catch {
            // the write already failed; the close error adds nothing
          }
        }
        await unlink(temp).catch(() => {})
        if (attempt < WRITE_ATTEMPTS) await delay(WRITE_RETRY_MS)
      }
    }
    throw lastError ?? new Error(`plan-graph: cannot write ${path}`)
  }

  /** Keep the highest `N` snapshots, delete lower ones by ascending N (§19). */
  async pruneSnapshots(graphId) {
    const dir = this.snapshotDirFor(graphId)
    let entries
    try {
      entries = await readdir(dir)
    } catch {
      return
    }
    const numbered = []
    for (const name of entries) {
      const match = /^r(\d+)\.json$/.exec(name)
      if (match === null) continue
      numbered.push({ name, revision: Number.parseInt(match[1], 10) })
    }
    if (numbered.length <= this.revisionHistory) return
    numbered.sort((a, b) => a.revision - b.revision)
    const excess = numbered.length - this.revisionHistory
    for (const entry of numbered.slice(0, excess)) {
      await unlink(join(dir, entry.name)).catch((error) => {
        this.log(`plan-graph: cannot prune ${graphId} r${entry.revision} (${messageOf(error)})`)
      })
    }
  }

  /** Update one entry in `index.json` in place, or rebuild when unreadable. */
  async refreshIndexEntry(graph) {
    const cached = await this.readIndex()
    if (cached === undefined) {
      await this.rebuildIndex()
      return
    }
    const summary = this.summaryOf(graph)
    const graphs = cached.graphs.filter((entry) => entry.id !== summary.id)
    graphs.push(summary)
    graphs.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    const index = { version: 1, dir: this.displayDir, graphs }
    try {
      await this.atomicWrite(join(this.dir, 'index.json'), `${JSON.stringify(index, null, 2)}\n`)
    } catch (error) {
      this.log(`plan-graph: cannot update index.json (${messageOf(error)})`)
    }
  }

  /** Delete a graph file and its revision history (§19). No undo. */
  async remove(graphId) {
    this.assertSafeId(graphId)
    let existed = false
    if (await exists(this.pathFor(graphId))) {
      await rm(this.pathFor(graphId), { force: true })
      existed = true
    }
    if (await exists(this.snapshotDirFor(graphId))) {
      await rm(this.snapshotDirFor(graphId), { recursive: true, force: true })
      existed = true
    }
    await this.rebuildIndex()
    return existed
  }

  /** True when a graph file exists for this id. */
  async has(graphId) {
    try {
      this.assertSafeId(graphId)
    } catch {
      return false
    }
    return exists(this.pathFor(graphId))
  }

  /** The revision number currently on disk, or `undefined` when absent. */
  async revisionOf(graphId) {
    const graph = await this.read(graphId)
    return graph === undefined ? undefined : Number.isSafeInteger(graph.revision) ? graph.revision : 0
  }

  /**
   * The conditional half of `write`. The read, the compare and the rename all
   * happen while holding `#writeLock`, so no other write in this process can
   * land between them.
   *
   * Returns `{ stored: false, actual }` when the file has moved on, rather than
   * throwing: a lost race is an ordinary answer a caller must handle, not an
   * exceptional one. The caller turns it into the refusal the user reads.
   */
  async #writeIfCurrent(graph, graphId, revision, expect) {
    const release = await this.#acquireWriteLock()
    try {
      /* `expect: 0` means "I believe there is no file yet", because a real graph
       * is always written at revision 1 or higher and revisionOf() answers
       * `undefined` for an absent one. Without that convention a caller that
       * wants to create a file could only pass `expect: undefined`, which is
       * exactly the value that means "do not check". */
      const actual = (await this.revisionOf(graphId)) ?? 0
      if (actual !== expect) return { stored: false, actual }
      if (!(await this.writeSnapshot(graphId, revision, graph))) {
        this.log(`plan-graph: no snapshot for ${graphId} r${revision}; the live file is still written`)
      }
      const path = this.pathFor(graphId)
      await this.atomicWrite(path, `${JSON.stringify(graph, null, 2)}\n`)
      await this.pruneSnapshots(graphId)
      await this.refreshIndexEntry(graph)
      return { stored: true, graph, path, dir: this.displayDir }
    } finally {
      release()
    }
  }

  /**
   * A promise-chain mutex. `#writeLock` is the tail of the chain; each caller
   * awaits the previous tail and installs its own, so writers queue in arrival
   * order without a dependency on any library.
   */
  #writeLock = Promise.resolve()

  async #acquireWriteLock() {
    const previous = this.#writeLock
    let release = () => {}
    this.#writeLock = new Promise((resolve) => {
      release = resolve
    })
    await previous
    return release
  }
}

/**
 * A tiny per-session store factory: one `GraphStore` per (working directory,
 * storageDir, revisionHistory) key, so repeated tool calls in one session reuse
 * one object without any cross-session state.
 */
export function createStoreCache(options = {}) {
  const dirKey = typeof options.storageDir === 'string' ? options.storageDir : DEFAULT_STORAGE_DIR
  const revisionHistory = Number.isSafeInteger(options.revisionHistory) ? options.revisionHistory : 20
  const log = typeof options.log === 'function' ? options.log : () => {}
  const cache = new Map()
  return function storeFor(cwd) {
    const key = `${cwd}\u0000${dirKey}\u0000${revisionHistory}`
    const found = cache.get(key)
    if (found !== undefined) return found
    const store = new GraphStore({ cwd, storageDir: dirKey, revisionHistory, log })
    cache.set(key, store)
    return store
  }
}

/** The absolute directory a graph file would live in, for error text. */
export function displayDirOf(store) {
  return store === undefined ? DEFAULT_STORAGE_DIR : store.displayDir
}

export { dirname, posix }
