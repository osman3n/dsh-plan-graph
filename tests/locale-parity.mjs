/**
 * Three-way locale parity, value-exact: client.locale.js DICTS vs locale/en.json
 * vs locale/zh.json. Key-set equality alone let a wrong value pass before, so
 * this compares every string byte for byte.
 */
import { readFileSync } from 'node:fs'

let registration = null
const window = { __ModuleLoader__: { load: (r) => { registration = r } } }
const src = readFileSync('client.locale.js', 'utf8')
new Function('window', src)(window)
const mod = registration.factory(() => { throw new Error('client.locale.js must not require anything') })
const DICTS = mod.DICTS
const en = JSON.parse(readFileSync('locale/en.json', 'utf8'))
const zh = JSON.parse(readFileSync('locale/zh.json', 'utf8'))

const fails = []
const flat = (o, p = '') => Object.entries(o).flatMap(([k, v]) =>
  v && typeof v === 'object' && !Array.isArray(v) ? flat(v, p ? p + '.' + k : k) : [[p ? p + '.' + k : k, v]])

const A = Object.fromEntries(flat(DICTS.en || {}))
const B = Object.fromEntries(flat(DICTS.zh || {}))
const E = Object.fromEntries(flat(en))
const Z = Object.fromEntries(flat(zh))

const cmp = (name, X, Y) => {
  const xk = Object.keys(X), yk = new Set(Object.keys(Y))
  const miss = xk.filter((k) => !yk.has(k))
  const extra = Object.keys(Y).filter((k) => !(k in X))
  const diff = xk.filter((k) => k in Y && X[k] !== Y[k])
  if (miss.length) fails.push(name + ': missing ' + miss.slice(0, 6).join(', '))
  if (extra.length) fails.push(name + ': extra ' + extra.slice(0, 6).join(', '))
  if (diff.length) fails.push(name + ': value differs on ' + diff.slice(0, 6).join(', ') +
    ' (' + JSON.stringify(X[diff[0]]) + ' vs ' + JSON.stringify(Y[diff[0]]) + ')')
  return Object.keys(Y).length
}

const nEn = cmp('client.locale.en vs locale/en.json', A, E)
const nZh = cmp('client.locale.zh vs locale/zh.json', B, Z)
// en vs zh differ by VALUE on purpose: compare key sets only.
{
  const ek = Object.keys(E), zk = new Set(Object.keys(Z))
  const miss = ek.filter((k) => !zk.has(k))
  const extra = Object.keys(Z).filter((k) => !(k in E))
  if (miss.length) fails.push('en vs zh key sets: missing ' + miss.slice(0, 6).join(', '))
  if (extra.length) fails.push('en vs zh key sets: extra ' + extra.slice(0, 6).join(', '))
}

// placeholders must agree per key
for (const k of Object.keys(E)) {
  const pa = (String(E[k]).match(/\{[a-zA-Z0-9_]+\}/g) || []).sort().join(',')
  const pb = (String(Z[k]).match(/\{[a-zA-Z0-9_]+\}/g) || []).sort().join(',')
  if (pa !== pb) fails.push('placeholder mismatch on ' + k + ': {' + pa + '} vs {' + pb + '}')
}

let groupsSeen = []

/* Every value an enum can take must have a sentence, derived from the engine
 * rather than hand-listed — a hand-written list is exactly what let two refusal
 * codes go undocumented for months. The client chunks build these keys by
 * concatenation (`t('nodeKind.' + node.kind)`), so a new kind would paint
 * `nodeKind.<new>` at the user and no existing check would notice. */
{
  const graph = await import('../lib/graph.js')
  const clientCanvas = readFileSync('client.canvas.js', 'utf8')
  const statesMatch = clientCanvas.match(/const NODE_STATES = \[([^\]]+)\]/)
  const states = statesMatch ? [...statesMatch[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]) : []
  const groups = [
    ['nodeKind', graph.NODE_KINDS],
    ['edgeKind', graph.EDGE_KINDS],
    ['runStatus', graph.RUN_STATUSES],
    ['mode', graph.MODES],
    ['nodeState', states],
  ]
  if (states.length < 5) fails.push('could not read NODE_STATES out of client.canvas.js')
  for (const [prefix, values] of groups) {
    const missing = values.filter((value) => !(prefix + '.' + value in E))
    if (missing.length) fails.push(prefix + ': no sentence for ' + missing.join(', '))
    const untranslated = values.filter((value) => !(prefix + '.' + value in Z))
    if (untranslated.length) fails.push(prefix + ': no Chinese sentence for ' + untranslated.join(', '))
  }
  if (groups.some(([, values]) => values.length === 0)) fails.push('an engine vocabulary read back empty')
  groupsSeen = groups.map(([prefix, values]) => prefix + '=' + values.length)
}

/* Every refusal the engine can return must have a sentence in both tables.
 *
 * `client.canvas.js` turns a notice into `t('error.' + notice.code)` with no
 * fallback, so a code with no entry paints the raw key — `error.PLAN_GRAPH_RUN_ACTIVE`
 * — straight into the error banner. That is exactly what happened: the code was
 * added to REFUSAL_MESSAGES and to the host's `discard` refusal, the two locale
 * tables were never updated, and the banner read `error.PLAN_GRAPH_RUN_ACTIVE`.
 * Key-set parity between the tables cannot catch it, because the key was missing
 * from both. This reads the vocabulary out of the engine and demands a sentence
 * for each one. */
{
  const engine = readFileSync('lib/graph.js', 'utf8')
  const table = engine.slice(engine.indexOf('const REFUSAL_MESSAGES'))
  const body = table.slice(0, table.indexOf('})'))
  const codes = [...body.matchAll(/PLAN_GRAPH_([A-Z_]+):/g)].map((m) => m[1])
  if (codes.length < 15) fails.push('could not read REFUSAL_MESSAGES out of lib/graph.js: ' + codes.length + ' codes')
  const missing = codes.filter((code) => !('error.PLAN_GRAPH_' + code in E))
  const missingZh = codes.filter((code) => !('error.PLAN_GRAPH_' + code in Z))
  if (missing.length) fails.push('refusal codes with no en sentence: ' + missing.join(', '))
  if (missingZh.length) fails.push('refusal codes with no zh sentence: ' + missingZh.join(', '))
  /* A sentence that is only the key is the same bug wearing a disguise. */
  const echoes = codes.filter((code) => E['error.PLAN_GRAPH_' + code] === 'error.PLAN_GRAPH_' + code)
  if (echoes.length) fails.push('en sentences that echo their own key: ' + echoes.join(', '))
  console.log('refusal codes', codes.length, '| all have a sentence in both tables:', missing.length === 0 && missingZh.length === 0)
}

/* A key written twice is a key whose value is silently the second one. Twice
 * now a hand edit has added a second line for a key that already existed —
 * `editor.keysFoot` and then `editor.waiting` — and JSON.parse, being a
 * dictionary, keeps the last one and says nothing. The second time the cost was
 * a live sentence: the banner that reports a stalled host lost its
 * `{seconds}` because the badge's key collided with it. */
{
  const texts = [
    ['locale/en.json', readFileSync('locale/en.json', 'utf8'), /^\s*"([^"]+)"\s*:/gm],
    ['locale/zh.json', readFileSync('locale/zh.json', 'utf8'), /^\s*"([^"]+)"\s*:/gm],
  ]
  const mirror = readFileSync('client.locale.js', 'utf8')
  const split = mirror.indexOf('\n    const ZH = {')
  const halves = split < 0 ? [] : [mirror.slice(0, split), mirror.slice(split)]
  if (halves.length !== 2) fails.push('could not split client.locale.js into its two dictionaries')
  else {
    texts.push(['client.locale.js en', halves[0], /^\s*'([^']+)'\s*:/gm])
    texts.push(['client.locale.js zh', halves[1], /^\s*'([^']+)'\s*:/gm])
  }
  for (const [name, text, re] of texts) {
    const seen = new Map()
    let m
    re.lastIndex = 0
    while ((m = re.exec(text)) !== null) {
      const key = m[1]
      seen.set(key, (seen.get(key) || 0) + 1)
    }
    const dupes = [...seen.entries()].filter(([, n]) => n > 1).map(([k, n]) => k + ' x' + n)
    if (dupes.length) fails.push(name + ' writes the same key twice: ' + dupes.slice(0, 6).join(', '))
    console.log(name, 'keys', seen.size, '| duplicates:', dupes.length)
  }
}

console.log('vocabularies', groupsSeen.join(' '))
console.log('en keys', nEn, '| zh keys', nZh)
if (fails.length) { console.log('FAILED', fails.length); fails.forEach((f) => console.log('  ✗', f)); process.exitCode = 1 }
else console.log('ALL CHECKS PASSED')
