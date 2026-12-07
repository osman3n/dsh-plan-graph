// What happens to a plan when the write cannot land.
//
// §19 calls the write atomic: a temp file is written, fsynced where the platform
// allows it, and renamed over the target, so a reader sees either the whole old
// file or the whole new one. The second half of that promise — the old file is
// still there when the write fails — had never been observed. Every write in
// every other test succeeds, and a rename that does not happen is invisible to a
// test that only reads back what it just wrote.
//
// A read-only target is a real failure of the same shape as a full disk: the temp
// file is written, the rename is refused, and the caller has to cope. On Windows
// rename onto a read-only file fails with EPERM; elsewhere it is EACCES. Measured
// before this file existed: revision 1 stayed on disk, the title stayed "First",
// no `*.json.tmp` survived, and the next write after `chmod` went through as r3.
//
// The read-only trick depends on the filesystem honouring it — a root-owned or
// FAT mount silently ignores `chmod`, so the probe proves nothing there and the
// test SKIPS (exit 77) rather than passing for the wrong reason.

import { chmod, mkdtemp, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GraphStore } from '../lib/store.js'

let failures = 0
const check = (name, ok, detail) => {
  if (!ok) failures += 1
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : '  ->  ' + detail}`)
}

const root = await mkdtemp(join(tmpdir(), 'plangraph-refused-'))
const store = new GraphStore({ cwd: root, log: () => {} })
const file = store.pathFor('refused-one')

const makeGraph = (revision, title) => ({
  id: 'refused-one',
  title,
  revision,
  stateVersion: 1,
  nodes: [
    { id: 'start', kind: 'task', title: 'Begin', instruction: 'go', position: { x: 0, y: 0 } },
  ],
  edges: [],
  run: { status: 'draft', path: [], cursor: null },
  review: { status: 'pending' },
})

const readBack = async () => JSON.parse(await readFile(file, 'utf8'))

try {
  await store.write(makeGraph(1, 'First'))
  const before = await readBack()
  check('the first write landed', before.revision === 1 && before.title === 'First', `r${before.revision} ${before.title}`)

  await chmod(file, 0o444)

  /* Ask the filesystem the same question the store is about to ask it, so the
     two answers can be told apart. Without this, a store that swallowed the
     rename error and a filesystem that ignored the read-only bit both surface
     as "no exception", and a broken store would be reported as a skip. */
  const probe = join(store.dir, 'perm-probe.tmp')
  await writeFile(probe, 'probe')
  let enforced = false
  try {
    await rename(probe, file)
  } catch {
    enforced = true
  }
  await unlink(probe).catch(() => {})
  if (!enforced) {
    console.log('ok   skipped: this filesystem renames over a read-only file, so the refusal cannot be provoked')
    console.log('\n1 SKIPPED (the filesystem does not enforce the read-only bit here)')
    process.exit(77)
  }

  let refusal = null
  try {
    await store.write(makeGraph(2, 'Second'))
  } catch (error) {
    refusal = error
  }
  check(
    'a rename the filesystem refuses is not reported as a successful write',
    refusal !== null,
    refusal === null ? 'store.write() returned normally after the rename failed' : refusal.code
  )
  if (refusal === null) {
    /* Everything below reads the file back; with the write wrongly accepted the
       target may already be gone, so stop here with the one finding that matters. */
    console.log(`\n${failures} CHECK(S) FAILED`)
    process.exit(1)
  }

  const codes = ['EPERM', 'EACCES']
  check('the refused write throws rather than reporting success', refusal instanceof Error)
  check(
    'the refusal names a permission error, not a generic one',
    codes.includes(refusal.code),
    `${refusal.code || '(no code)'}: ${String(refusal.message).split('\n')[0].slice(0, 80)}`
  )

  const after = await readBack()
  check('the old bytes are still on disk', after.revision === 1 && after.title === 'First', `r${after.revision} ${after.title}`)
  check('the refused revision never appears', after.revision !== 2, `r${after.revision}`)

  const temps = (await readdir(store.dir)).filter((name) => name.endsWith('.tmp'))
  check(
    'the write cleans up its own temp file before it throws',
    temps.length === 0,
    temps.length === 0 ? 'no *.json.tmp' : JSON.stringify(temps)
  )

  const readable = await store.read('refused-one')
  check(
    'the plan is still readable after a refused write',
    readable !== null && readable.ok !== false && readable.revision === 1,
    readable === null ? 'read returned nothing' : `r${readable.revision} ${readable.title}`
  )

  const listed = await store.list()
  check(
    'the picker still lists it at the revision on disk',
    listed.graphs.length === 1 && listed.graphs[0].revision === 1,
    JSON.stringify(listed.graphs.map((g) => `r${g.revision}`))
  )

  await chmod(file, 0o666)
  await store.write(makeGraph(3, 'Third'))
  const healed = await readBack()
  check('the next write after the cause is gone lands', healed.revision === 3 && healed.title === 'Third', `r${healed.revision} ${healed.title}`)
} finally {
  await chmod(file, 0o666).catch(() => {})
  await rm(root, { recursive: true, force: true })
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`)
process.exit(failures === 0 ? 0 : 1)
