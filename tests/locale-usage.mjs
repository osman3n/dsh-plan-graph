import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/* Every string in the dictionaries has to be reachable.
 *
 * A key nothing names is not a crash; it is a sentence a person was meant to see
 * and does not. Fifteen of them had accumulated, one of them still carrying the
 * inverted "Revision 9 is no longer current" wording that had already been fixed
 * in the live key — a decoy that would have been copied back the next time
 * somebody reached for it. Deleting them is the fix; this is the guard that keeps
 * the next one from settling in.
 *
 * Reachability is not the same as a literal quotation. The client builds keys by
 * concatenation — t('nodeKind.' + node.kind) — so a scan for the full string
 * reports those families as dead. Three kinds of evidence count:
 *
 *   literal   the quoted key appears somewhere that is not its own definition
 *   prefix    a quoted string ending in '.' is concatenated with something
 *   manager   the DSH plugin-manager detail page reads it straight from
 *             locale/*.json; there is no call site to find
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

const CHUNKS = readdirSync(join(ROOT, '.')).filter((file) => /^client.*\.js$/.test(file))
const OTHER = ['index.js', ...readdirSync(join(ROOT, 'lib')).map((file) => 'lib/' + file)]
const FILES = [...CHUNKS, ...OTHER]

const sources = FILES.map((file) => ({
  file,
  lines: readFileSync(join(ROOT, file), 'utf8').split('\n'),
}))

/* A dictionary entry is not a use of itself. */
const isDefinition = (line) => /^\s*'[A-Za-z][\w.]*':/.test(line) || /^\s*"[A-Za-z][\w.]*":/.test(line)

const PREFIXES = new Set()
for (const { lines } of sources) {
  for (const line of lines) {
    if (isDefinition(line)) continue
    for (const match of line.matchAll(/'([A-Za-z][\w.]*\.)'\s*\+/g)) PREFIXES.add(match[1])
    for (const match of line.matchAll(/"([A-Za-z][\w.]*\.)"\s*\+/g)) PREFIXES.add(match[1])
  }
}

const readTable = (path) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'))
const en = readTable('locale/en.json')
const zh = readTable('locale/zh.json')

const leafKeys = (table, prefix = '') => {
  const out = []
  for (const [key, value] of Object.entries(table)) {
    const full = prefix ? `${prefix}.${key}` : key
    if (value && typeof value === 'object' && !Array.isArray(value)) out.push(...leafKeys(value, full))
    else out.push(full)
  }
  return out
}

const whereUsed = (key) => {
  for (const { file, lines } of sources) {
    for (let index = 0; index < lines.length; index++) {
      if (isDefinition(lines[index])) continue
      if (lines[index].includes(`'${key}'`) || lines[index].includes(`"${key}"`)) return `${file}:${index + 1}`
    }
  }
  const dot = key.lastIndexOf('.')
  if (dot > 0 && PREFIXES.has(key.slice(0, dot + 1))) return 'prefix:' + key.slice(0, dot + 1)
  /* The plugin manager's detail page is the only consumer that reads the JSON
   * directly; there is no code in this repo to point at. */
  if (key === 'meta.title' || key === 'meta.description') return 'plugin-manager'
  return ''
}

const keys = leafKeys(en)
const dead = keys.filter((key) => whereUsed(key) === '')

/* `meta` is the one nested object in the table, so the two manager strings are
 * leaves at meta.title / meta.description, not flat keys. */
check('the dictionary still has its two manager strings',
  typeof en.meta === 'object' && typeof en.meta.title === 'string' && typeof en.meta.description === 'string',
  `meta keys: ${Object.keys(en.meta || {}).join(',')}`)
check('every string in en.json is reachable from code', dead.length === 0,
  dead.length ? `${dead.length} unreachable: ${dead.join(', ')}` : '')

/* A guard that passes on an empty list is not a guard. */
check('the scan actually looked at something', keys.length > 100 && PREFIXES.size >= 6,
  `keys ${keys.length}, prefixes ${[...PREFIXES].join(' ')}`)

/* The three evidence kinds must each still be found, or the classifier has
 * quietly stopped recognising one of them and every key looks dead. */
const literal = keys.filter((key) => whereUsed(key).startsWith('client') || whereUsed(key).startsWith('lib/') || whereUsed(key).startsWith('index'))
const prefixed = keys.filter((key) => whereUsed(key).startsWith('prefix:'))
check('literal uses are still recognised', literal.length > 90, `literal ${literal.length}`)
check('concatenated families are still recognised', prefixed.length >= 30, `prefixed ${prefixed.length}`)

/* Both tables answer to the same list, or one of them has a string the other
 * cannot show. */
const zhKeys = leafKeys(zh)
const missingInZh = keys.filter((key) => !zhKeys.includes(key))
check('the two dictionaries carry the same strings', missingInZh.length === 0 && zhKeys.length === keys.length,
  missingInZh.length ? `only in en: ${missingInZh.join(', ')}` : `en ${keys.length}, zh ${zhKeys.length}`)

/* No dead entry may still carry a template placeholder: a deleted string with a
 * {brace} in it is a sentence somebody meant to fill in. */
const deadWithPlaceholder = dead.filter((key) => /\{[A-Za-z0-9_]+\}/.test(String(en[key])))
check('no unreachable string is hiding a placeholder', deadWithPlaceholder.length === 0, deadWithPlaceholder.join(', '))

console.log(`${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
