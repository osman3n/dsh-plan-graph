/* Chrome starts with a fixed set of flags, and a container that runs as root
 * needs two more of them before it starts at all. The escape hatch is
 * CHROME_FLAGS, and an escape hatch nobody has read is how it ends up accepting
 * anything -- an empty string is fine, a stray `--` is not, and a variable that
 * silently swallows the process is worse than no variable.
 *
 * The list itself is not re-typed here. This reads the real `launchChrome` and
 * checks the shape of the spread, so a future edit that drops it or moves it
 * after `about:blank` fails here instead of in a container nobody can see.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')

let passed = 0
let failed = 0

function check(name, ok, detail) {
  if (ok) {
    passed += 1
    console.log('PASS  ' + name)
  } else {
    failed += 1
    console.log('FAIL  ' + name + (detail ? '\n      ' + detail : ''))
  }
}

const source = readFileSync(join(ROOT, 'scripts', 'lib', 'browser.mjs'), 'utf8')
const start = source.indexOf('const args = [')
const end = source.indexOf('about:blank', start)
const block = start >= 0 && end > start ? source.slice(start, end) : ''

check('the Chrome argument list was found', block.length > 200, `got ${block.length} chars`)

/* The spread has to come before `about:blank`: flags after the URL are read as
 * page arguments by some Chrome builds and silently ignored by others. */
const spreadAt = block.indexOf('process.env.CHROME_FLAGS')
check('CHROME_FLAGS is read into the argument list', spreadAt > 0, 'no spread of CHROME_FLAGS')
check('and it is placed before the URL, not after it', spreadAt > 0 && spreadAt < block.length)

/* Whitespace splitting is the whole parsing rule, so it has to be exactly that:
 * splitting on nothing, or on commas, would turn one flag into a broken one. */
check(
  'it is split on whitespace',
  /\.split\(\/\\s\+\/\)/.test(block) || /\.split\(\/\\s\+\/\)/.test(source),
  'the split expression is not a whitespace split'
)
check('empty pieces are dropped', /\.filter\(Boolean\)/.test(block), 'no .filter(Boolean)')

/* And the defaults must survive: the four that make it headless, mute, and
 * sandboxed are the reason the demo is reproducible at all. */
for (const flag of ['--headless=new', '--disable-gpu', '--mute-audio', '--remote-debugging-port=0']) {
  check(`the default ${flag} is still there`, block.includes(`'${flag}'`), 'missing')
}
check(
  'no --no-sandbox is baked in as a default',
  !block.includes("'--no-sandbox'"),
  'the escape hatch was made a default'
)

/* Container images do not all put Chrome in /usr/bin/google-chrome. The two
 * that matter and were missing are the Debian package's -stable name and the
 * snap, which is what `apt install chromium` gives you on Ubuntu. A search list
 * that misses the standard install is a search list that fails exactly where CI
 * runs it. */
for (const path of ['/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome', '/snap/bin/chromium']) {
  check(`the search list knows about ${path}`, source.includes(`'${path}'`), 'missing')
}
check(
  'and CHROME_PATH is still consulted first',
  source.indexOf('process.env.CHROME_PATH') < source.indexOf("'C:/Program Files/Google/Chrome"),
  'CHROME_PATH is not the first candidate'
)

/* The two flags a root container needs must actually work through the variable.
 * Re-implements the one line of parsing the spread uses, because a test that
 * spawns Chrome cannot run everywhere. */
const parse = (raw) => String(raw || '').split(/\s+/).filter(Boolean)
const parsed = parse('  --no-sandbox   --disable-dev-shm-usage ')
check('two flags with stray spaces parse to exactly two', parsed.length === 2, JSON.stringify(parsed))
check('the first one is intact', parsed[0] === '--no-sandbox', parsed[0])
check('and the second one too', parsed[1] === '--disable-dev-shm-usage', parsed[1])
check('an unset variable adds nothing', parse(undefined).length === 0, JSON.stringify(parse(undefined)))
check('an empty variable adds nothing', parse('').length === 0, JSON.stringify(parse('')))
check('a whitespace-only variable adds nothing', parse('   \n  ').length === 0, JSON.stringify(parse('   \n  ')))

/* A port file that is one byte into being written is not a failed launch. The
 * read has to survive a locked file, or a Windows sharing violation ends a run
 * that was about to start. Proven red by removing the `try`. */
const readBlock = source.slice(
  source.indexOf('if (existsSync(activePortFile))'),
  source.indexOf('const port = Number(')
)
check('the port file is read inside a guard', /try\s*\{\s*text = readFileSync\(activePortFile/.test(readBlock),
  readBlock.slice(0, 200))
check('a locked read leaves the loop running rather than throwing', /catch \(error\)/.test(readBlock),
  readBlock.slice(0, 200))
check('and an unreadable file is not parsed as port zero', /text = ''/.test(readBlock),
  readBlock.slice(0, 200))

console.log(`${passed} passed, ${failed} failed`)
if (failed) process.exitCode = 1
