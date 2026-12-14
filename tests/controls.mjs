/* Every control the product paints is a control the click-through presses, and
 * every hook the click-through names is a hook the product paints.
 *
 * The README's loudest claim is that the driver pressed every control. It was
 * true when it was written and stayed true only because nothing new appeared
 * afterwards. Two ways it can quietly stop being true:
 *
 * - a control is added with a `data-pg` hook and no check ever touches it, so
 *   the claim becomes a memory of a past run;
 * - a hook is renamed and the driver keeps clicking the old selector, which
 *   matches nothing, so the check that names it measures absence and passes.
 *
 * This reads source on both sides, so it costs nothing and runs in the suite.
 * It cannot prove a control works — the driver does that — only that the two
 * lists are the same list.
 *
 * Hooks are written three ways and all three are collected: a string literal,
 * a ternary between two names (`refresh` / `refresh-confirm`), and a family
 * built by concatenation (`ctx-<kind>`, `wire-<id>`). The families cannot be
 * enumerated from source, so they are counted instead: exactly two exist, and
 * the driver names both.
 *
 * The reverse direction has one legitimate exception. A check may assert that a
 * hook is GONE — "the pane has no Delete of its own" reads `count(...), 0` —
 * and a selector that matches nothing is exactly what such a check wants. Those
 * occurrences are recognised by the `, 0` in the assertion rather than listed
 * here, so the exemption cannot rot when a hook is removed on purpose.
 */
import { readFileSync } from 'node:fs'

const failures = []
const check = (name, ok, detail) => {
  if (ok) console.log('PASS', name)
  else {
    failures.push(name + (detail === undefined ? '' : ' — ' + detail))
    console.log('FAIL', name, detail === undefined ? '' : detail)
  }
}

const SOURCES = ['client.canvas.js', 'client.inspector.js', 'client.js', 'client.surfaces.js']
const read = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8')

/* Every hook the product paints, with the file that paints it. */
const product = new Map()
const note = (hook, name) => {
  if (!product.has(hook)) product.set(hook, [])
  if (!product.get(hook).includes(name)) product.get(hook).push(name)
}
/* The helper that renders a surface's card passes its hook in a plain prop. */
const HELPER_HOOK = /\bhook:\s*'([A-Za-z0-9_.-]+)'/g
for (const name of SOURCES) {
  const source = read(name)
  for (const match of source.matchAll(/'data-pg':\s*'([A-Za-z0-9_.-]+)'/g)) note(match[1], name)
  for (const match of source.matchAll(/'data-pg':\s*[^,\n]*\?\s*'([A-Za-z0-9_.-]+)'\s*:\s*'([A-Za-z0-9_.-]+)'/g)) {
    note(match[1], name)
    note(match[2], name)
  }
  for (const match of source.matchAll(HELPER_HOOK)) note(match[1], name)
}

const driver = read('scripts/clickthrough.mjs')
const driverLines = driver.split('\n')
const occurrences = new Map()
driverLines.forEach((line, index) => {
  for (const match of line.matchAll(/data-pg="([A-Za-z0-9_.-]+)"/g)) {
    if (!occurrences.has(match[1])) occurrences.set(match[1], [])
    occurrences.get(match[1]).push(line)
  }
})
const pressed = new Set(occurrences.keys())
/* A hook named only in `count(...) === 0` assertions is a control the driver
 * expects to be absent. `delete-node` is the one such name today. */
const absent = [...pressed].filter((hook) =>
  occurrences.get(hook).every((line) => /\bcount\(/.test(line) && /,\s*0\s*,/.test(line))
)

/* A name ending in a dash is the literal half of a concatenated family, not a
 * control: `'data-pg': 'ctx-' + kind` paints `ctx-check`, `ctx-decide`, and so
 * on. Those are checked against their prefix below. */
const FAMILIES = ['ctx-', 'wire-']
const unPressed = [...product.keys()]
  .filter((hook) => !FAMILIES.includes(hook) && !pressed.has(hook))
  .sort()
check(
  'every control the product paints is one the driver presses',
  unPressed.length === 0,
  unPressed.length ? unPressed.join(', ') : undefined
)

/* A member of a family is painted by the family's prefix, so it is covered. */
const fromFamily = (hook) => FAMILIES.some((prefix) => hook.startsWith(prefix))
const missing = [...pressed]
  .filter((hook) => !absent.includes(hook) && !fromFamily(hook) && !product.has(hook))
  .sort()
check(
  'every hook the driver presses is one the product paints',
  missing.length === 0,
  missing.length ? missing.join(', ') : undefined
)

check(
  'a hook the driver expects to be gone is one the product really does not paint',
  absent.every((hook) => !product.has(hook) && !fromFamily(hook)),
  absent.filter((hook) => product.has(hook) || fromFamily(hook)).join(', ')
)

check(
  'the audit is looking at the real list, not an empty one',
  product.size >= 40 && pressed.size >= 40,
  'painted ' + product.size + ', pressed ' + pressed.size
)

const claims = /every control was operated/.test(driver)
check('the driver still makes the claim this test is holding it to', claims)

/* The families, checked where the product builds them: one file builds each,
 * and the driver names at least one member so the family is not a blind spot. */
for (const prefix of FAMILIES) {
  const built = SOURCES.filter((name) => read(name).includes("'data-pg': '" + prefix + "' + "))
  const members = [...pressed].filter((hook) => hook.startsWith(prefix))
  check(
    'the ' + prefix + ' family is built in one file and the driver names a member',
    built.length === 1 && members.length > 0,
    'built in ' + (built.join(', ') || 'nothing') + ', members ' + members.join(', ')
  )
}

check(
  'no third dynamic hook family exists',
  [...product.keys()].every((hook) => !hook.endsWith('-') || FAMILIES.includes(hook)),
  'a hook ends in a dash and no family check covers it'
)

if (failures.length) {
  console.log('\n' + failures.length + ' FAILED')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
console.log('\nall checks passed — every painted control is pressed, and every pressed hook is painted')
