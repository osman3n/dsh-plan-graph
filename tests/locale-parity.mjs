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

console.log('en keys', nEn, '| zh keys', nZh)
if (fails.length) { console.log('FAILED', fails.length); fails.forEach((f) => console.log('  ✗', f)); process.exitCode = 1 }
else console.log('ALL CHECKS PASSED')
