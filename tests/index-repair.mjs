// What `list()` does when the index is behind the files.
//
// §19 says `index.json` is a cache and that the picker rebuilds it when "its
// entry count disagrees with the number of `*.json` files beside it". That was
// once the only case it named, and it is not the only one a crash can produce:
// the graph file is renamed into place first and the index is rewritten after,
// so a process killed in that window leaves the same number of files and a
// summary of an older revision. Measured before the fix: the picker reported
// revision 1 while the file on disk held 2, and it did so forever, because
// nothing compared the two. §19 now names the newer-file and tied-timestamp
// cases too; this file is what keeps that sentence honest.

import { mkdtemp, readFile, readdir, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GraphStore } from '../lib/store.js'

let failures = 0
const check = (name, ok, detail) => {
  if (!ok) failures += 1
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : '  ->  ' + detail}`)
}

const workspace = await mkdtemp(join(tmpdir(), 'plangraph-index-'))
const store = new GraphStore({ cwd: workspace, storageDir: join(workspace, '.dsh', 'plan-graph'), log: () => {} })

const makeGraph = (title, revision, updatedAt) => ({
  id: 'stale-one',
  title,
  revision,
  nodes: [{ id: 'a', kind: 'task', title: 'A', instruction: 'do it', acceptance: 'done' }],
  edges: [],
  run: { status: 'review' },
  updatedAt
})

/* --- a healthy write keeps the index honest ------------------------------- */
await store.write(makeGraph('First title', 1, '2026-01-01T00:00:00.000Z'))
const fresh = await store.list()
check('a fresh write is what the picker reports', fresh.graphs[0].revision === 1 && fresh.graphs[0].title === 'First title', JSON.stringify(fresh.graphs[0]))

/* --- the crash window: file renamed, index update lost -------------------- */
await store.atomicWrite(join(store.dir, 'stale-one.json'), JSON.stringify(makeGraph('Second title', 2, '2026-02-02T00:00:00.000Z'), null, 2))

// What the cache still says once the file has moved on. Read before `list`, so
// the message reports the disagreement instead of the repaired answer.
const staleEntry = JSON.parse(await readFile(join(store.dir, 'index.json'), 'utf8')).graphs[0]

const listed = await store.list()
const readBack = await store.read('stale-one')
check(
  'a stale index is not served as the truth',
  listed.graphs[0].revision === readBack.revision && listed.graphs[0].title === readBack.title,
  `index.json said r${staleEntry.revision} "${staleEntry.title}", the file held r${readBack.revision} "${readBack.title}", list() answered r${listed.graphs[0].revision} "${listed.graphs[0].title}"`
)

/* The index on disk is repaired, not merely answered around: the next read
 * without the store must already agree. */
const onDisk = JSON.parse(await readFile(join(store.dir, 'index.json'), 'utf8'))
check('the repair is written back to index.json', onDisk.graphs[0].revision === 2, JSON.stringify(onDisk.graphs[0]))
const second = await store.list()
check('a second list agrees with the first', second.graphs[0].revision === 2, JSON.stringify(second.graphs[0]))

/* --- a graph file that is not valid JSON is skipped, not fatal ------------- */
await writeFile(join(store.dir, 'broken-one.json'), '{ not json')
const withBroken = await store.list()
check('one unreadable file does not empty the picker', withBroken.graphs.length === 1 && withBroken.graphs[0].id === 'stale-one', JSON.stringify(withBroken.graphs.map((g) => g.id)))

/* --- leftover temp files from a killed write are not graphs --------------- */
// A survivor of a killed process is old; one written a moment ago may be a live
// save by another session, which must not be deleted out from under it.
const longAgo = new Date(Date.now() - 10 * 60_000)
await writeFile(join(store.dir, 'stale-one.json.tmp'), '{ half written')
await utimes(join(store.dir, 'stale-one.json.tmp'), longAgo, longAgo)
await writeFile(join(store.dir, 'index.json.tmp'), '{ half written')
await utimes(join(store.dir, 'index.json.tmp'), longAgo, longAgo)
await writeFile(join(store.dir, 'fresh-save.json.tmp'), '{ being written right now')
const withTemps = await store.list()
check('a leftover .tmp file is not a graph', withTemps.graphs.length === 1 && withTemps.graphs[0].id === 'stale-one', JSON.stringify(withTemps.graphs.map((g) => g.id)))
const names = await readdir(store.dir)
check('an abandoned temp file is swept away', names.indexOf('stale-one.json.tmp') < 0 && names.indexOf('index.json.tmp') < 0, names.join(', '))
check('a temp file young enough to be a live write is left alone', names.indexOf('fresh-save.json.tmp') >= 0, names.join(', '))

/* --- a tie the filesystem cannot settle is read, not guessed --------------- */
// The ordering §19 promises (graph first, index second) makes a newer graph file
// proof that the index is behind. On a coarse-timestamp filesystem a crash can
// leave both in the same tick, and equality proves nothing either way, so those
// files have to be read. Forced here by stamping both to one instant, in a
// directory of its own: the checks above deliberately leave a broken file and a
// live temp behind, and either would send `list` into a rebuild for its own
// good reason.
const tieRoot = await mkdtemp(join(tmpdir(), 'plangraph-tie-'))
const tieStore = new GraphStore({ cwd: tieRoot, storageDir: join(tieRoot, '.dsh', 'plan-graph'), log: () => {} })
await tieStore.write(makeGraph('Third title', 3, '2026-03-03T00:00:00.000Z'))
const indexFile = join(tieStore.dir, 'index.json')
const graphFile = join(tieStore.dir, 'stale-one.json')
const tied = new Date('2026-06-06T06:06:06.000Z')
await utimes(indexFile, tied, tied)

// One case where the tie hides a real difference, one where it hides nothing.
await tieStore.atomicWrite(graphFile, JSON.stringify(makeGraph('Tied title', 5, '2026-04-04T00:00:00.000Z'), null, 2))
await utimes(graphFile, tied, tied)
const tiedList = await tieStore.list()
check(
  'a tied timestamp is settled by reading, not by ordering',
  tiedList.graphs[0].revision === 5 && tiedList.graphs[0].title === 'Tied title',
  `list() answered r${tiedList.graphs[0].revision} "${tiedList.graphs[0].title}"`
)

/* The other half: reading a tie and finding agreement must NOT rewrite the
 * index. Without this, "rebuild whenever the timestamps tie" would pass the
 * check above and quietly rebuild on every call of a coarse-timestamp
 * filesystem, which is the cost the tie test exists to avoid. */
await tieStore.write(makeGraph('Tied title', 5, '2026-04-04T00:00:00.000Z'))
await utimes(indexFile, tied, tied)
await utimes(graphFile, tied, tied)
const before = (await stat(indexFile)).mtimeMs
const agreeing = await tieStore.list()
const after = (await stat(indexFile)).mtimeMs
check(
  'a tie that already agrees does not rewrite the index',
  agreeing.graphs[0].revision === 5 && after === before,
  `index mtime ${before} -> ${after}, answer r${agreeing.graphs[0].revision}`
)

/* --- an empty directory is a valid answer -------------------------------- */
const emptyRoot = await mkdtemp(join(tmpdir(), 'plangraph-empty-'))
const empty = new GraphStore({ cwd: emptyRoot, log: () => {} })
const nothing = await empty.list()
check('an untouched directory lists nothing', Array.isArray(nothing.graphs) && nothing.graphs.length === 0, JSON.stringify(nothing.graphs))

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`)
process.exit(failures === 0 ? 0 : 1)
