/* A run status is stated once, and it is readable when it is stated.
 *
 * Two facts, and both of them were false on the same afternoon.
 *
 * The first: the editor overlay printed the run status twice, once in its
 * heading and once in the canvas bar 83px below. Measured on
 * `?view=launcher&launcher=overlay&graph=monkey-testing`, the head carried
 * `Running` at 159,48 and the bar carried `Running` at 229,131. The heading
 * already had a rule against this -- it says where the plan lives on disk
 * precisely because the canvas prints the title 39px lower -- and the chip was
 * the same duplication in a different shape.
 *
 * The second: three of the six statuses were under the contrast floor, and no
 * demo route has ever drawn one. Measured raw, at 11px on the chip's own
 * background: `blocked` 2.15:1 on white, `completed` 2.28:1, and the failed red
 * exactly 4.5:1 light and 4.24:1 on the dark canvas. Those are the three a
 * person most needs to read. They are a 60 percent mix toward the primary label
 * now -- the same mix the canvas's kind dots and Start/Finish badges use.
 *
 * This file holds the declarations and the vocabulary. The pixels are measured
 * where they are painted by `scripts/clickthrough.mjs`, which builds one chip
 * per status into the bar and the head because no route shows them all.
 */
import { readFileSync } from 'node:fs'

const read = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8')
const client = read('client.js')
const canvas = read('client.canvas.js')
const driver = read('scripts/clickthrough.mjs')
const en = JSON.parse(read('locale/en.json'))

let pass = 0
let fail = 0
const ck = (label, ok, detail) => {
  if (ok) {
    pass += 1
    console.log('  ok  ' + label)
  } else {
    fail += 1
    console.log('  FAIL ' + label + (detail ? ' :: ' + detail : ''))
  }
}

/* One slice of source, so an assertion cannot be satisfied by the same words
 * somewhere else in the file. */
const between = (text, from, to) => {
  const a = text.indexOf(from)
  if (a < 0) return ''
  const b = text.indexOf(to, a + from.length)
  return text.slice(a, b < 0 ? undefined : b)
}

/* --- the overlay heading says nothing the canvas bar already says ---------- */

const head = between(client, "className: 'pgx-head'", "className: 'pgx-head-sub'")
ck('the overlay heading is still there', /pgx-head-title/.test(head), head.slice(0, 80))
ck('the heading does not print the run status', head.indexOf('Chip') < 0, head.replace(/\s+/g, ' ').slice(0, 160))
ck('the heading still says where the plan lives', /props\.subtitle/.test(between(client, "className: 'pgx-head'", 'pgx-head-close')), 'the subtitle is the heading\'s own fact')
ck('the frame is no longer handed a status to print', !/^\s+status: status,$/m.test(client), (client.match(/^\s+status: status,$/m) || ['none'])[0])

/* The chip is not dead code: a plan's state still belongs beside the plan, and
 * the index is where plans sit beside each other. */
ck('the plan index still states each plan\'s state', /h\(Chip, \{ status: str\(graph && graph\.lastStatus\) \}\)/.test(client), 'the index row lost its chip')
ck('the chip component still refuses to render an empty status', /if \(!status\) return null;/.test(between(client, 'function Chip(props)', 'function ')), 'Chip no longer guards an empty status')

/* --- every state colour on a chip is a mix, not the raw fill --------------- */

const MIX = (token) => `color-mix(in srgb,var(--dsw-alias-state-${token}-primary) 60%,var(--dsw-alias-label-primary))`

const overlayRules = [
  ['blocked', 'warn'],
  ['failed', 'error'],
  ['completed', 'success']
]
for (const [status, token] of overlayRules) {
  const rule = (client.match(new RegExp('\\.pgx-chip--' + status + '[^\\n]*')) || ['missing'])[0]
  ck(`the overlay "${status}" chip is tinted, not the raw fill`, rule.indexOf(MIX(token)) >= 0, rule.slice(0, 120))
}
ck(
  'the aborted chip shares the failed rule',
  /\.pgx-chip--failed,\.pgx-chip--aborted\{color:color-mix/.test(client),
  (client.match(/\.pgx-chip--failed[^\n]*/) || ['missing'])[0].slice(0, 120)
)

for (const [status, token] of [
  ['blocked', 'warn'],
  ['failed', 'error'],
  ['completed', 'success']
]) {
  const rule = (canvas.match(new RegExp('\\.pg-chip--' + status + '\\{[^\\n]*')) || ['missing'])[0]
  ck(`the bar's "${status}" chip is tinted too`, rule.indexOf(MIX(token)) >= 0, rule.slice(0, 120))
}

/* A raw state token as a chip's text colour is the defect this pins shut. The
 * badge borders may still take it -- a border is not read at 11px. */
const rawTextColour = (source, prefix) => {
  const found = []
  const lines = source.split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].indexOf(prefix) < 0 || lines[i].indexOf('color:var(--dsw-alias-state-') < 0) continue
    if (lines[i].indexOf('border-color') >= 0) continue
    found.push(lines[i].trim().slice(0, 100))
  }
  return found
}
const overlayRaw = rawTextColour(client, '.pgx-chip--')
const barRaw = rawTextColour(canvas, '.pg-chip--')
ck('no chip anywhere takes a raw state token as its text colour', overlayRaw.length + barRaw.length === 0, (overlayRaw.concat(barRaw))[0])

/* --- the vocabulary the check measures is the vocabulary the editor has ---- */

const statuses = Object.keys(en).filter((key) => key.indexOf('runStatus.') === 0).map((key) => key.slice('runStatus.'.length))
const declared = (driver.match(/const ALL_STATUSES = \[([^\]]*)\]/) || [null, ''])[1]
  .split(',')
  .map((part) => part.trim().replace(/^'|'$/g, ''))
  .filter(Boolean)
ck('the driver measures every status the editor can print', statuses.length > 0 && statuses.every((s) => declared.indexOf(s) >= 0), statuses.join(',') + ' measured: ' + declared.join(','))
ck('the driver measures nothing that is not a status', declared.every((s) => statuses.indexOf(s) >= 0), declared.join(','))
ck('every status has words the chip can print', statuses.every((s) => typeof en['runStatus.' + s] === 'string' && en['runStatus.' + s].length > 0), statuses.join(','))

/* A check that names itself is one a person can find from a failure message. */
ck(
  'the browser check is the one that measures these chips',
  driver.indexOf("every run status is readable, including the ones no screen shows") > 0,
  'the check was renamed or removed'
)
ck(
  'and it requires every status to be measured, not merely some',
  /chips\.length,[\s\S]{0,200}ALL_STATUSES\.length/.test(driver) && /measured >= 24/.test(driver),
  'the count guard is gone'
)

console.log('')
console.log(pass + ' passed, ' + fail + ' failed')
process.exit(fail === 0 ? 0 : 1)
