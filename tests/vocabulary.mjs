/**
 * One name per thing.
 *
 * A plan is made of steps joined by connections. The pane and the errors have
 * always said "step"; the toolbar, the empty state, the legend hint and eleven
 * other sentences said "node", and the wire count said "edges" while the
 * inspector said "Connection details". Measured before this test: 16 English
 * strings said node or edge where 16 said step or connection, and the two
 * words sat on one screen — the toolbar read "Add node" above a pane that read
 * "Edit this step".
 *
 * So this holds all four tables to the two words the product uses. It reads
 * every value, strips the {placeholders} first (a placeholder is not prose),
 * and fails on a value that names a node or an edge. Key names, payload field
 * names and the host's own messages keep their wording; only what a person
 * reads inside the editor is measured here.
 *
 * `client.surfaces.js` keeps a fifth copy of the card strings, which is not
 * read here: `tests/surfaces.cjs` already holds it byte-identical to
 * `locale/en.json`, so it inherits this rule through that equality.
 */
import { readFileSync } from 'node:fs'

let registration = null
const window = { __ModuleLoader__: { load: (r) => { registration = r } } }
new Function('window', readFileSync('client.locale.js', 'utf8'))(window)
const DICTS = registration.factory(() => {
  throw new Error('client.locale.js must not require anything')
}).DICTS

const flat = (o, p = '') =>
  Object.entries(o).flatMap(([k, v]) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? flat(v, p ? p + '.' + k : k)
      : [[p ? p + '.' + k : k, String(v)]]
  )

const files = {
  'locale/en.json': flat(JSON.parse(readFileSync('locale/en.json', 'utf8'))),
  'client.locale.js en': flat(DICTS.en || {}),
  'locale/zh.json': flat(JSON.parse(readFileSync('locale/zh.json', 'utf8'))),
  'client.locale.js zh': flat(DICTS.zh || {})
}

const en = Object.fromEntries(files['locale/en.json'])
const zh = Object.fromEntries(files['locale/zh.json'])

let passed = 0
const fails = []
const check = (name, ok, detail) => {
  if (ok) {
    passed += 1
    console.log('PASS  ' + name)
  } else {
    fails.push(name + (detail ? ' :: ' + detail : ''))
    console.log('FAIL  ' + name + (detail ? ' :: ' + detail : ''))
  }
}

const prose = (value) => value.replace(/\{[a-zA-Z0-9_]+\}/g, ' ')

const NODE_WORD = /\b(nodes?|edges?)\b/i
const CN_NODE_WORD = /节点|边/

for (const [label, table] of Object.entries(files)) {
  const english = label.indexOf('zh') < 0
  const word = english ? NODE_WORD : CN_NODE_WORD
  const hits = table
    .filter(([, value]) => word.test(prose(value)))
    .map(([key, value]) => key + ' = ' + JSON.stringify(value))
  check(
    'every string in ' + label + ' says step or connection, never node or edge',
    hits.length === 0,
    hits.slice(0, 5).join(' | ')
  )
}

/* A scan that reads nothing passes everything, so pin what it read and that
 * the words it allows are really there. */
const scanned = Object.keys(en).length
check(
  'the scan reads the whole table, not an empty one',
  scanned >= 140 && Object.keys(zh).length === scanned,
  'read ' + scanned + ' strings from each table'
)

const enValues = Object.values(en).map(prose)
const zhValues = Object.values(zh).map(prose)
check(
  'the words it allows are really in the prose, so the pattern is not dead',
  enValues.filter((v) => /\bsteps?\b/i.test(v)).length >= 10 &&
    enValues.filter((v) => /\bconnections?\b/i.test(v)).length >= 3 &&
    zhValues.filter((v) => /步骤/.test(v)).length >= 8 &&
    zhValues.filter((v) => /连接/.test(v)).length >= 3,
  'en steps ' + enValues.filter((v) => /\bsteps?\b/i.test(v)).length +
    ', en connections ' + enValues.filter((v) => /\bconnections?\b/i.test(v)).length +
    ', zh 步骤 ' + zhValues.filter((v) => /步骤/.test(v)).length +
    ', zh 连接 ' + zhValues.filter((v) => /连接/.test(v)).length
)

/* The two words that shared a screen: the button, and the pane it opens. */
check(
  'the button and the pane it opens use one word for one thing',
  /\bsteps?$/i.test(en['action.addNode']) && /\bsteps?\b/i.test(en['editor.editInstruction']),
  en['action.addNode'] + ' / ' + en['editor.editInstruction']
)
check(
  'the empty state names the button exactly as the button is named',
  en['editor.emptyGraph'].indexOf(en['action.addNode']) >= 0,
  JSON.stringify(en['editor.emptyGraph'])
)
check(
  'the wire count and the wire inspector use one word for one thing',
  /\bconnections?\b/i.test(en['editor.connectionCount']) && /\bconnections?\b/i.test(en['editor.edgeInspector']),
  en['editor.connectionCount'] + ' / ' + en['editor.edgeInspector']
)
check(
  'the Chinese table carries the same two words',
  /步骤/.test(zh['action.addNode']) && /步骤|这一步/.test(zh['editor.editInstruction']) &&
    /连接/.test(zh['editor.edgeInspector']) && /连接/.test(zh['editor.connectionCount']),
  zh['action.addNode'] + ' / ' + zh['editor.editInstruction'] + ' / ' + zh['editor.connectionCount']
)
/* The keyboard sentence is the one string that lists the whole editor, so it is
 * the one most likely to slip back to the old word. */
check(
  'the keyboard sentence speaks the same two words as everything else',
  /\ba step\b/i.test(en['editor.keyboard']) && /\bconnection\b/i.test(en['editor.keyboard']),
  en['editor.keyboard'].slice(0, 120)
)

/* The one label in the whole UI that named nothing. A scan of every string in
 * both tables found exactly one value that was a generic word rather than a
 * name for its subject: the step pane's disclosure, which said `More` and
 * opened the step's title, acceptance, allowed tools and note. It now says
 * what it opens, and this check keeps the next label from forgetting. */
const GENERIC_EN = /^(more|details|options|settings|advanced|other|others|misc|general|miscellaneous|extras|additional|configure|edit|actions?)$/i
const GENERIC_ZH = /^(更多|详情|详细|设置|高级|其他|操作)$/
const generic =
  Object.entries(en).filter(([, v]) => typeof v === 'string' && GENERIC_EN.test(v.trim()))
    .concat(Object.entries(zh).filter(([, v]) => typeof v === 'string' && GENERIC_ZH.test(v.trim())))
check(
  'no label in either table is a word that names nothing',
  generic.length === 0,
  JSON.stringify(generic)
)
check(
  'the scan that proves it really read both tables',
  Object.keys(en).length >= 160 && Object.keys(zh).length >= 160,
  Object.keys(en).length + ' en, ' + Object.keys(zh).length + ' zh'
)
check(
  'the step-details disclosure names what it opens',
  /\bsteps?\b/i.test(en['editor.moreFields']) && /步骤/.test(zh['editor.moreFields']),
  en['editor.moreFields'] + ' / ' + zh['editor.moreFields']
)

/* A default name must not be the kind's own label. A fresh card shows the kind
 * as a chip and the name as the title, so a name equal to the chip prints the
 * same word twice — which is what a new step used to be: "Task" in the chip,
 * "Task" as the title and "task" as the id, three times on one card. */
const KINDS = ['task', 'check', 'decide', 'human', 'delegate']
const clashes = []
for (const kind of KINDS) {
  for (const [code, table] of [['en', en], ['zh', zh]]) {
    if (table['editor.newStep'] === table['nodeKind.' + kind]) clashes.push(code + ':' + kind)
  }
}
check('no default name is the same word as a kind', clashes.length === 0, clashes.join(', '))
check('the seed of a new plan comes from the dictionary', /blankDraft\(t\('editor\.untitledPlan'\), t\('editor\.newStep'\), t\('editor\.newStepInstruction'\)\)/.test(readFileSync('./client.js', 'utf8')), 'client.js')
check('and it really read five kinds in both tables', KINDS.length === 5 && Object.keys(en).length > 100 && Object.keys(zh).length > 100, KINDS.length + ' kinds')

console.log('\n' + passed + ' passed, ' + fails.length + ' failed')
if (fails.length) {
  for (const failure of fails) console.log('  ! ' + failure)
  process.exit(1)
}
