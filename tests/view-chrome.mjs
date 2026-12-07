/* Two behaviours the person asked for by name:
     "dont show this in graphy planner tab"  — the chat input leaves the
       screen while the plan holds the view tab,
     "make sure i can click and move the graph" — a plain drag moves the view.

   Both are checked against the shipped source rather than a rendering of it,
   because what is being asserted is a rule that only exists in CSS and a
   gesture decision that only exists in an event handler. Rendering either one
   would test the fake browser, not the plugin. */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const client = readFileSync(join(ROOT, 'client.js'), 'utf8')
const canvas = readFileSync(join(ROOT, 'client.canvas.js'), 'utf8')

let failed = 0
let passed = 0
function check(name, ok, detail) {
  if (ok) {
    passed += 1
    console.log('  ok ' + name)
    return
  }
  failed += 1
  console.log('  ✗  ' + name + (detail ? ' — ' + detail : ''))
}

/* -------- the composer leaves the view tab -------- */

check(
  'the composer is hidden by a body marker, not by reaching into the dock',
  /body\.pg-view-open\s+\[data-composer-seat\]\{display:none\}/.test(client),
  'expected a rule keyed on body.pg-view-open and the one stable composer hook'
)

/* `data-composer-seat` is the only attribute the platform publishes next to
   the input; the dock's own classes are hashed and must never be named here. */
check(
  'nothing targets a hashed composer class',
  !/\.an3WzG_/.test(client),
  'a hashed module class would break on the next host build'
)

check(
  'the marker is only set by the inline frame',
  /body\.classList\.add\('pg-view-open'\)/.test(client) && /!inline\)\s*return function \(\) \{\}/.test(client),
  'the overlay must never remove the input from the conversation'
)

check(
  'leaving the tab restores the composer',
  /body\.classList\.remove\('pg-view-open'\)/.test(client),
  'a marker left behind would mute the conversation for good'
)

/* An effect that never cleans up is the failure this check exists for: the
   class would outlive the mount and nothing on screen would explain why the
   user cannot type. */
const markerEffect = client.slice(
  client.indexOf("body.classList.add('pg-view-open')"),
  client.indexOf("body.classList.add('pg-view-open')") + 400
)
check(
  'the marker effect returns its own teardown',
  /return function \(\) \{\s*body\.classList\.remove\('pg-view-open'\)/.test(markerEffect),
  'got: ' + markerEffect.slice(0, 200).replace(/\s+/g, ' ')
)

/* -------- a plain drag moves the view -------- */

check(
  'a plain primary drag pans',
  /event\.button === 0 && !event\.shiftKey/.test(canvas),
  'the commonest gesture in every diagram tool must move the graph'
)

check(
  'shift still starts a marquee',
  /const pan =[\s\S]{0,400}!event\.shiftKey/.test(canvas),
  'the pan condition must exclude a shifted drag'
)

/* The marquee used to read `event.shiftKey` to decide whether it added to the
   selection. Now that shift is the ONLY way in, that test is always true and
   reading it again would suggest a path that no longer exists. */
check(
  'the marquee no longer re-reads the shift key',
  /const additive = true/.test(canvas) && !/const additive = event\.shiftKey/.test(canvas),
  'the marquee is only reachable with shift held'
)

check(
  'the old ways of panning still work',
  /event\.button === 1 \|\|[\s\S]{0,120}event\.altKey[\s\S]{0,80}spaceRef\.current/.test(canvas),
  'middle-drag, alt-drag and space-drag must not regress'
)

/* Panning by hand has to survive the first frame: the session's move handler
   is what actually applies the translation. */
check(
  'the pan session translates the view',
  /startSession\(\{\s*move: \(moveEvent\) => \{/.test(canvas) && /setView\(\{ tx: base\.tx \+ dx, ty: base\.ty \+ dy/.test(canvas),
  'a pan that never calls setView is a gesture that does nothing'
)

/* Taking the background drag for panning also took the ONLY way to clear a
   selection. A press that never travels must still be a click. */
check(
  'a click that never moved still clears the selection',
  /if \(!travelled\) setSelection\(\{ kind: 'node', ids: \[\], primary: null \}\)/.test(canvas),
  'without this the inspector stays pinned to a node nobody is pointing at'
)

check(
  'a real pan does not clear the selection',
  /travelled = true;[\s\S]{0,200}end: \(\) => \{/.test(canvas),
  'dragging the view must not throw away what the person had selected'
)

console.log('')
if (failed) {
  console.log('FAILED ' + failed + ' of ' + (passed + failed))
  process.exit(1)
}
console.log('ALL CHECKS PASSED (' + passed + ')')
