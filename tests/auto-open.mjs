/* The editor should open itself when a plan ARRIVES and is waiting for the
   person — and stay shut otherwise.

   This is the one place the plugin interrupts somebody without being asked, so
   the rules are worth pinning: the first graph seen after mount never pops
   (otherwise every page load opens a dialog), an executing plan never pops, and
   a reply that lands after the component is gone never pops. */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const client = readFileSync(join(ROOT, 'client.js'), 'utf8')
const panel = readFileSync(join(ROOT, 'lib', 'panel.js'), 'utf8')
const projection = readFileSync(join(ROOT, 'lib', 'projection.js'), 'utf8')

let failed = 0
function check(name, ok, detail) {
  if (ok) { console.log('  ok ' + name); return }
  failed += 1
  console.log('  ✗  ' + name + (detail ? ' — ' + detail : ''))
}

/* -------- the host can answer the question at all -------- */

/* The projection carries attachment only. If that ever grew a status, the
   glance call would be a second source of truth — this check fails loudly on
   that day so the two are collapsed instead of drifting. */
check(
  'the projection still carries attachment only',
  !/status/.test(projection.slice(projection.indexOf('export function project'), projection.indexOf('export function project') + 800)),
  'a status in the projection would duplicate the graph file'
)

check('the host declares a status read', /'glance'/.test(panel))
check('the read is wired as a method, not a new namespace', /async glance\(payload = \{\}\)/.test(panel))
check(
  'the read reports status and nothing else',
  /return ok\(`Graph "\$\{graph\.id\}" is \$\{graph\.run\?\.status \?\? 'unattached'\}\.`/.test(panel),
  'glance must not grow into a second `state`'
)
check(
  'an absent graph is not an error',
  /if \(graph === undefined\) return ok\(`Graph "\$\{requested\}" is not on disk\.`, \{ graphId: requested, status: null \}\)/.test(panel),
  'nothing to show is not a failure'
)
/* Both faces enumerate the same methods; one writes them one per line and the
   other on a single line, so the assertion tolerates either layout. */
check(
  'both faces declare the same method table',
  /'discard',\s*'glance'/.test(panel) && /'discard',\s*'glance'/.test(client)
)

/* -------- the client gates the pop on that answer -------- */

const effect = client.slice(
  client.indexOf('if (seenRef.current === attached) return;'),
  client.indexOf('/* The label states which way the switch points')
)

check('a newly attached plan is checked before it is shown', /deps\.glance\(wanted/.test(effect))
check('only a plan waiting on a person pops', /status !== 'review' && status !== 'blocked'/.test(effect))
check(
  'an unreadable plan falls back to showing it',
  /if \(status === null\) \{/.test(effect),
  'a missed interruption is cheaper than a wrong one, but silence is not free either'
)
check('a reply after unmount is dropped', /aliveRef\.current !== true\) return/.test(effect))
check('the fallback path still exists when glance is absent', /typeof deps\.glance !== 'function'/.test(effect))

/* The guard that keeps a page load quiet has to survive; it is the reason this
   effect is not simply "pop on every projection". */
check('the first graph after mount is only remembered', /seenRef\.current === null/.test(client))

console.log('')
if (failed) { console.log('FAILED ' + failed); process.exit(1) }
console.log('ALL CHECKS PASSED')
