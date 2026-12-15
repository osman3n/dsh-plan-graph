// v2 plan store: one JSON document per plan under the configured storage
// directory. v1 documents are converted on first read; the original bytes are
// kept in revisions/<id>/v1-original.json.

import fs from 'node:fs'
import path from 'node:path'
import { LIMITS, ID_RE, clone, nowIso, validateDoc, issuesMessage } from './model.js'
import { convertV1 } from './convert.js'

function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  fs.writeFileSync(tmp, text, 'utf8')
  try {
    fs.renameSync(tmp, file)
  } catch {
    try {
      fs.copyFileSync(tmp, file)
    } finally {
      try {
        fs.unlinkSync(tmp)
      } catch {
        // best effort
      }
    }
  }
}

function summarize(id, raw) {
  if (!raw || typeof raw !== 'object') return null
  if (raw.version === 2 && Array.isArray(raw.goals)) {
    const done = raw.goals.every((g) => ['achieved', 'dropped', 'blocked'].includes(g?.stage))
    return {
      id,
      title: typeof raw.title === 'string' ? raw.title : id,
      revision: Number.isSafeInteger(raw.revision) ? raw.revision : 1,
      status: typeof raw.run?.status === 'string' ? raw.run.status : 'draft',
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
      goalCount: raw.goals.length,
      goalTitles: raw.goals.slice(0, 3).map((g) => (typeof g?.title === 'string' ? g.title.slice(0, 80) : '')).filter(Boolean),
      allTerminal: done && raw.run?.status === 'done',
    }
  }
  if (Array.isArray(raw.nodes)) {
    return {
      id,
      title: typeof raw.title === 'string' ? raw.title : id,
      revision: Number.isSafeInteger(raw.revision) ? raw.revision : 1,
      status: typeof raw.run?.status === 'string' ? raw.run.status : 'draft',
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
      goalCount: 1,
      legacy: true,
      nodeCount: raw.nodes.length,
      edgeCount: Array.isArray(raw.edges) ? raw.edges.length : 0,
    }
  }
  return null
}

export function createStore({ dir, revisionHistory = LIMITS.revisionHistory, now } = {}) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new Error('createStore: dir must be an absolute path')

  const docFile = (id) => path.join(dir, `${id}.json`)
  const revisionsDir = (id) => path.join(dir, 'revisions', id)

  function snapshot(id, doc) {
    const file = path.join(revisionsDir(id), `r${doc.revision}.json`)
    try {
      atomicWrite(file, `${JSON.stringify(doc, null, 2)}\n`)
    } catch {
      return
    }
    prune(id)
  }

  function prune(id) {
    const folder = revisionsDir(id)
    let names
    try {
      names = fs.readdirSync(folder)
    } catch {
      return
    }
    const numbered = names
      .map((name) => /^r(\d+)\.json$/.exec(name))
      .filter(Boolean)
      .map((m) => ({ name: m[0], n: Number(m[1]) }))
      .sort((a, b) => b.n - a.n)
    for (const entry of numbered.slice(Math.max(1, revisionHistory))) {
      try {
        fs.unlinkSync(path.join(folder, entry.name))
      } catch {
        // best effort
      }
    }
  }

  function writeIndex() {
    const graphs = []
    let names = []
    try {
      names = fs.readdirSync(dir)
    } catch {
      names = []
    }
    for (const name of names.sort()) {
      if (!name.endsWith('.json')) continue
      const id = name.slice(0, -5)
      if (id === 'index' || !ID_RE.test(id)) continue
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))
        const s = summarize(id, raw)
        if (s) graphs.push(s)
      } catch {
        // unreadable documents are skipped in the index; read() reports them
      }
    }
    graphs.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
    try {
      atomicWrite(path.join(dir, 'index.json'), `${JSON.stringify({ version: 2, dir: '.dsh/plan-graph', graphs }, null, 2)}\n`)
    } catch {
      // index is a convenience; the documents are the source of truth
    }
  }

  function readRaw(id) {
    let text
    try {
      text = fs.readFileSync(docFile(id), 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') return { ok: false, code: 'NOT_FOUND', message: `no plan with id "${id}" in this workspace` }
      return { ok: false, code: 'STORE_READ', message: `could not read plan "${id}": ${error?.message ?? error}` }
    }
    let raw
    try {
      raw = JSON.parse(text)
    } catch (error) {
      return { ok: false, code: 'INVALID_MODEL', message: `plan "${id}" is not valid JSON: ${error?.message ?? error}` }
    }
    return { ok: true, raw, text }
  }

  function read(id) {
    if (typeof id !== 'string' || !ID_RE.test(id)) return { ok: false, code: 'UNKNOWN_TARGET', message: `"${String(id)}" is not a valid plan id` }
    const got = readRaw(id)
    if (!got.ok) return got
    const { raw, text } = got
    if (raw && raw.version === 2) {
      const check = validateDoc(raw)
      if (!check.ok) return { ok: false, code: 'INVALID_MODEL', message: `plan "${id}" is not a valid v2 document:\n${issuesMessage(check.issues)}`, issues: check.issues }
      return { ok: true, doc: raw, converted: false }
    }
    if (raw && Array.isArray(raw.nodes) && raw.edges !== undefined) {
      const converted = convertV1(raw, { id, now: nowIso(now ?? Date.now()) })
      if (!converted.ok) return { ok: false, code: 'INVALID_MODEL', message: `legacy plan "${id}" could not be converted: ${converted.reason}` }
      const doc = converted.doc
      const check = validateDoc(doc)
      if (!check.ok) return { ok: false, code: 'INVALID_MODEL', message: `legacy plan "${id}" converted to an invalid v2 goal model:\n${issuesMessage(check.issues)}`, issues: check.issues }
      try {
        fs.mkdirSync(revisionsDir(id), { recursive: true })
        const original = path.join(revisionsDir(id), 'v1-original.json')
        if (!fs.existsSync(original)) fs.writeFileSync(original, text, 'utf8')
        atomicWrite(docFile(id), `${JSON.stringify(doc, null, 2)}\n`)
        snapshot(id, doc)
        writeIndex()
      } catch (error) {
        return { ok: false, code: 'STORE_WRITE', message: `could not persist converted plan "${id}": ${error?.message ?? error}` }
      }
      return { ok: true, doc, converted: true, legacyRevision: typeof raw.revision === 'number' ? raw.revision : 1 }
    }
    return { ok: false, code: 'INVALID_MODEL', message: `plan "${id}" is neither a v2 goal model nor a v1 graph` }
  }

  function write(doc) {
    const check = validateDoc(doc)
    if (!check.ok) return { ok: false, code: 'INVALID_MODEL', message: `refusing to store an invalid goal plan:\n${issuesMessage(check.issues)}`, issues: check.issues }
    try {
      atomicWrite(docFile(doc.id), `${JSON.stringify(doc, null, 2)}\n`)
      snapshot(doc.id, doc)
      writeIndex()
    } catch (error) {
      return { ok: false, code: 'STORE_WRITE', message: `could not write plan "${doc.id}": ${error?.message ?? error}` }
    }
    return { ok: true }
  }

  function list() {
    let names = []
    try {
      names = fs.readdirSync(dir)
    } catch {
      names = []
    }
    const graphs = []
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      const id = name.slice(0, -5)
      if (id === 'index' || !ID_RE.test(id)) continue
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))
        const s = summarize(id, raw)
        if (s) graphs.push(s)
      } catch {
        graphs.push({ id, title: id, revision: 0, status: 'invalid', updatedAt: null, goalCount: 0, invalid: true })
      }
    }
    graphs.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
    return graphs
  }

  function exists(id) {
    try {
      return fs.existsSync(docFile(id))
    } catch {
      return false
    }
  }

  function allocateId(title) {
    const slug = String(title ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 28)
    const base = ID_RE.test(slug) ? slug : 'goal-plan'
    let candidate = base
    let n = 2
    while (exists(candidate)) {
      candidate = `${base}-${n}`
      n += 1
    }
    return candidate
  }

  function discard(id) {
    try {
      fs.rmSync(docFile(id), { force: true })
      writeIndex()
      return { ok: true }
    } catch (error) {
      return { ok: false, code: 'STORE_WRITE', message: `could not remove plan "${id}": ${error?.message ?? error}` }
    }
  }

  return { dir, read, readRaw, write, list, exists, allocateId, discard, writeIndex, clone }
}

// --- per-workspace store cache and session cwd resolution -------------------
// The store is rooted at the session working directory; storageDir is always
// confined to that root. Nothing is cached inside the store itself.

import { isAbsolute, relative, resolve } from 'node:path'

function serviceOf(ctx, name) {
  if (ctx === undefined || ctx === null) return undefined
  if (typeof ctx.get === 'function') {
    try {
      const found = ctx.get(name)
      if (found !== undefined && found !== null) return found
    } catch {
      /* fall through to the direct property */
    }
  }
  return ctx[name]
}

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

export function createStoreCache(options = {}) {
  const storageDir = typeof options.storageDir === 'string' && options.storageDir.trim().length > 0 ? options.storageDir.trim() : '.dsh/plan-graph'
  const revisionHistory = Number.isSafeInteger(options.revisionHistory) ? options.revisionHistory : LIMITS.revisionHistory
  const log = typeof options.log === 'function' ? options.log : () => {}
  const cache = new Map()
  return function storeFor(cwd) {
    const key = `${cwd}\u0000${storageDir}\u0000${revisionHistory}`
    const found = cache.get(key)
    if (found !== undefined) return found
    const root = resolve(cwd)
    const dir = isAbsolute(storageDir) ? resolve(storageDir) : resolve(root, storageDir)
    const rel = relative(root, dir)
    if (rel.startsWith('..') || isAbsolute(rel)) {
      throw new Error(`plan-graph: storageDir "${storageDir}" leaves the workspace root ${root}`)
    }
    const store = createStore({ dir, revisionHistory, storageDir, log })
    store.root = root
    cache.set(key, store)
    return store
  }
}
