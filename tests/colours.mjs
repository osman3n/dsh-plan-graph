import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/* Pin the architecture document's colour claim to the stylesheets.
 *
 * docs/architecture.md states a measured fact — "17 distinct alias tokens,
 * zero hex colours, zero non---dsw custom properties" — and nothing checked it.
 * The third clause was not true even when it was written: four local custom
 * properties do exist. What is true is that each of them is a local *name* for
 * an alias token, never a colour in its own right. That distinction is the
 * whole point of the design, so it is checked rather than narrated.
 */

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

let passed = 0
let failed = 0
function check(name, ok, detail = '') {
  if (ok) {
    passed++
    console.log(`  ok   ${name}`)
  } else {
    failed++
    console.log(`  FAIL ${name}${detail ? '  ->  ' + detail : ''}`)
  }
}

const CHUNKS = readdirSync(ROOT).filter((file) => /^client.*\.js$/.test(file))
const css = CHUNKS.map((file) => readFileSync(join(ROOT, file), 'utf8')).join('\n')

const HEX = /#[0-9a-fA-F]{3,8}\b/g
const hex = css.match(HEX) || []
check('no chunk stylesheet carries a hex colour', hex.length === 0, [...new Set(hex)].join(' '))

/* Hex is one way to write a colour. `rgba()` is another, and a hex-only guard
 * waved three of them through: the two panel shadows and the overlay scrim. They
 * are alpha values rather than hues, which is why they survive, but "which ones
 * survive" has to be a list the test holds, not a hole in the regex. */
const CODE = css.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ')
const FUNCTIONAL = /(?:rgba?|hsla?|oklch|lab)\([^)]*\)/g
const ALLOWED_LITERALS = new Set(['rgba(0,0,0,0.16)', 'rgba(15,17,21,0.34)'])
const literals = [...new Set(CODE.match(FUNCTIONAL) || [])]
const unlisted = literals.filter((value) => !ALLOWED_LITERALS.has(value))
check('the only colour literals are the three alpha values with no token', unlisted.length === 0,
  unlisted.join(' '))

const README_TEXT = readFileSync(join(ROOT, 'README.md'), 'utf8')
check('the readme names the exception next to the claim', /Three alpha values are the/.test(README_TEXT),
  'the colour paragraph claims every surface names a token without allowing for the three literals')

const ALIAS = new Set([...css.matchAll(/var\((--dsw-alias-[a-z0-9-]+)\)/g)].map((m) => m[1]))
check('the aliases used are the ones the document counts', ALIAS.size === 17,
  `${ALIAS.size} distinct: ${[...ALIAS].sort().join(' ')}`)

/* A non-alias custom property is allowed only if every one of its definitions
 * resolves to alias tokens. `--pg-ring` is assigned in several rules, so all of
 * them are collected.
 *
 * The declaration must start a declaration position — right after `{` or `;` —
 * or `.pg-node--current:before` parses as a property named `--current` whose
 * value is `before{outline:…`. Ten of those showed up on the first run. */
const DECLARED = [...css.matchAll(/[;{]\s*(--(?!dsw)[a-z0-9-]+)\s*:\s*([^;}]+)/g)]
const local = new Map()
for (const [, name, value] of DECLARED) {
  if (!local.has(name)) local.set(name, [])
  local.get(name).push(value.trim())
}
check('the local custom properties are the four the document names', local.size === 4,
  `${local.size}: ${[...local.keys()].sort().join(' ')}`)

/* One local property may name another — `--pg-kind-mark: var(--pg-text-dimmer)`
 * — so "resolves to an alias" has to be transitive. A cycle would be a real
 * mistake, so the walk is depth-limited and a chain that never reaches an alias
 * is a failure, not a shrug. */
const reachesAlias = (name, seen = new Set()) => {
  if (seen.has(name)) return false
  seen.add(name)
  const values = local.get(name) || []
  return values.every((value) => {
    if (/var\(--dsw-alias-/.test(value)) return true
    const next = [...value.matchAll(/var\((--(?!dsw)[a-z0-9-]+)\)/g)].map((m) => m[1])
    return next.length > 0 && next.some((inner) => reachesAlias(inner, seen))
  })
}
const opaque = [...local.keys()].filter((name) => !reachesAlias(name))
check('every local custom property resolves to an alias token, directly or by one hop',
  opaque.length === 0,
  opaque.map((name) => `${name}=${local.get(name)[0]}`).join(' | '))

/* The document must actually say what the code does, in both directions: the
 * number it quotes has to be the number measured here. */
const doc = readFileSync(join(ROOT, 'docs/architecture.md'), 'utf8')
const stated = Number((doc.match(/(\d+) distinct ones across/) || [])[1])
check('the document quotes the real alias count', stated === ALIAS.size,
  `document says ${stated}, code has ${ALIAS.size}`)
check('and no longer claims there are zero local properties',
  !/zero non-`--dsw` custom properties/.test(doc),
  'the sentence that was false is still there')

console.log(`${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
