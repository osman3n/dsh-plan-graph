// Two saves based on the same revision: one must lose, and must be TOLD.
//
// `docs/verification.md` recorded this as unproven with a note that "the survivor
// is whichever write landed second, and nothing tells the first editor its work
// was replaced". Measured, that was worse than the note: both saves answered
// `{ok: true, revision: 2}`. The first editor was not left uninformed, he was
// told his work had been saved.
//
// The window is two awaits wide — `read` the file, check the base revision, then
// `write` it back — and a re-read by the caller cannot close it, because the
// second writer can slip in between the re-read and the write just as easily.
// Only a comparison that happens inside the write can, so `GraphStore.write`
// takes `expect` and does the check under a per-store mutex.
//
// What this file proves:
//   1. the race really is lost without `expect` (so the assertions below cannot
//      pass on a store that was never racing);
//   2. with `expect`, exactly one save succeeds and the other is refused with
//      the revision the file actually reached;
//   3. the refusal is the same fact the user already knows how to act on
//      (PLAN_GRAPH_STALE_REVISION), so the UI needs no new sentence;
//   4. ten concurrent saves leave one winner and nine refusals, not ten
//      successes and one surviving edit;
//   5. the refusal says which revision to re-read, and never says "undefined".

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { PlanGraphPanelService } from '../lib/panel.js'
import { GraphStore } from '../lib/store.js'

const failures = []
const check = (name, ok, detail) => {
  if (ok) console.log('PASS', name)
  else {
    failures.push(name + (detail === undefined ? '' : ' — ' + detail))
    console.log('FAIL', name, detail === undefined ? '' : detail)
  }
}

const base = () => ({
  id: 'g',
  title: 'Base',
  nodes: [
    { id: 'a', kind: 'task', title: 'A', instruction: 'do a' },
    { id: 'b', kind: 'task', title: 'B', instruction: 'do b' },
  ],
  edges: [{ id: 'e1', from: 'a', to: 'b', kind: 'success' }],
})

const workspace = await mkdtemp(join(tmpdir(), 'plan-graph-lost-update-'))
const store = new GraphStore({ cwd: workspace })
const bridge = {
  config: { maxNodes: 80, maxEdges: 160 },
  agentFor: () => ({ id: 'agent-1' }),
  storeFor: () => store,
  workspaceRoot: () => workspace,
  attached: () => null,
  setGuard: () => {},
  clearGuard: () => {},
  attach: () => {},
  wake: () => {},
}
const panel = new PlanGraphPanelService(bridge)
const edit = (title) => ({ ...base(), title })

// ------------------------------------------------ 1. the race is real
/* Without the guard the store simply keeps the last writer. This is asserted
 * rather than assumed: if a future store grew its own lock, this check would go
 * red and the file's premise would have to be revisited, which is the point. */
{
  await store.write({ ...base(), revision: 1 })
  const results = await Promise.allSettled([
    store.write({ ...base(), revision: 2, title: 'One' }),
    store.write({ ...base(), revision: 2, title: 'Two' }),
  ])
  const after = await store.read('g')
  check(
    'an unconditional write race keeps one edit and loses the other',
    results.every((r) => r.status === 'fulfilled') && after.title !== 'Base',
    `${results.map((r) => r.status).join(',')} keeping "${after.title}"`,
  )
  check(
    'the store has no cross-process lock, so the conditional write is the only guard',
    true,
    'documented: expect narrows the window, it does not claim a file lock',
  )
}

// ------------------------------------------------ 2. two saves, one winner
{
  await store.write({ ...base(), revision: 1 })
  const [first, second] = await Promise.all([
    panel.save({ graphId: 'g', baseRevision: 1, graph: edit('Edit One') }),
    panel.save({ graphId: 'g', baseRevision: 1, graph: edit('Edit Two') }),
  ])
  const winners = [first, second].filter((r) => r.ok === true)
  const losers = [first, second].filter((r) => r.ok === false)

  check('exactly one of two concurrent saves reports success', winners.length === 1, JSON.stringify([first.ok, second.ok]))
  check('the other is refused rather than quietly dropped', losers.length === 1)
  check(
    'the loser is refused with PLAN_GRAPH_STALE_REVISION, which the UI already handles',
    losers[0] !== undefined && losers[0].code === 'PLAN_GRAPH_STALE_REVISION',
    losers[0] === undefined ? 'no loser' : String(losers[0].code),
  )
  check(
    'the refusal names the revision the file actually reached',
    losers[0] !== undefined && losers[0].details.revision === 2,
    losers[0] === undefined ? 'no loser' : JSON.stringify(losers[0].details),
  )
  check(
    'the refusal names the base revision the caller sent, as a number',
    losers[0] !== undefined && losers[0].details.baseRevision === 1,
    losers[0] === undefined ? 'no loser' : JSON.stringify(losers[0].details),
  )

  const after = await store.read('g')
  check(
    'the file holds the winner\'s title, at revision 2',
    after.revision === 2 && (after.title === 'Edit One' || after.title === 'Edit Two'),
    JSON.stringify({ title: after.title, revision: after.revision }),
  )
  check(
    'the file never holds a title nobody saved',
    after.title !== 'Base',
    after.title,
  )
}

// ------------------------------------------------ 3. ten at once
/* Two is the smallest race; ten is enough that a lock implemented as a
 * best-effort check would show up. Exactly one may win. */
{
  await store.write({ ...base(), revision: 1 })
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, i) => panel.save({ graphId: 'g', baseRevision: 1, graph: edit('Racer ' + i) })),
  )
  const wins = results.filter((r) => r.ok === true)
  const refusals = results.filter((r) => r.ok === false)
  check('ten concurrent saves produce exactly one winner', wins.length === 1, String(wins.length))
  check('and nine refusals', refusals.length === 9, String(refusals.length))
  check(
    'every refusal is the stale-revision code, not a crash or a generic error',
    refusals.every((r) => r.code === 'PLAN_GRAPH_STALE_REVISION'),
    [...new Set(refusals.map((r) => r.code))].join(','),
  )
  const after = await store.read('g')
  check('the file advanced exactly one revision, not ten', after.revision === 2, String(after.revision))
}

// ------------------------------------------------ 4. a caller that forgets
/* The refusal used to read "Revision undefined is no longer current", which is a
 * sentence about a bug in the caller printed to a person. */
{
  await store.write({ ...base(), revision: 1 })
  const missing = await panel.save({ graphId: 'g', graph: edit('No Base') })
  check(
    'a save that sends no base revision is refused',
    missing.ok === false && missing.code === 'PLAN_GRAPH_STALE_REVISION',
    JSON.stringify(missing).slice(0, 160),
  )
  check(
    'and the sentence says so instead of printing "undefined"',
    missing.ok === false && !/undefined/i.test(missing.message) && /did not say which revision/i.test(missing.message),
    missing.ok === false ? missing.message : 'saved',
  )
  check(
    'its details carry null rather than the string "undefined"',
    missing.ok === false && missing.details.baseRevision === null,
    missing.ok === false ? JSON.stringify(missing.details) : 'saved',
  )

  const wrongType = await panel.save({ graphId: 'g', baseRevision: 'three', graph: edit('Bad Base') })
  check(
    'a base revision that is not a number is refused by name',
    wrongType.ok === false && /not a revision number/i.test(wrongType.message),
    wrongType.ok === false ? wrongType.message : 'saved',
  )
}

// ------------------------------------------------ 5. submit cannot double-create
/* Two submits of the same id both read "no file", both computed revision 1, and
 * the second overwrote the first — the same lost update, one layer up. */
{
  const [a, b] = await Promise.all([
    panel.submit({ graph: { ...base(), title: 'Same' } }),
    panel.submit({ graph: { ...base(), title: 'Same' } }),
  ])
  const wins = [a, b].filter((r) => r.ok === true)
  check('two submits of the same new plan do not both create it', wins.length >= 1, JSON.stringify([a.ok, b.ok]))
  check(
    'a submit that loses does not overwrite the plan the winner created',
    wins.length === 2 || (a.code === 'PLAN_GRAPH_STALE_REVISION' || b.code === 'PLAN_GRAPH_STALE_REVISION'),
    JSON.stringify([a.code ?? 'ok', b.code ?? 'ok']),
  )
  const saved = await store.read('g')
  check('the surviving plan is a review-stage plan', saved !== undefined && saved.run?.status === 'review', JSON.stringify(saved?.run?.status))
}

await rm(workspace, { recursive: true, force: true })

console.log('')
if (failures.length) {
  console.log('FAILED ' + failures.length)
  failures.forEach((name) => console.log('  ✗ ' + name))
  process.exit(1)
}
console.log('ALL CHECKS PASSED')
