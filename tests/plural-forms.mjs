/* "1 graph", not "1 graph(s)"; "1 problem. Fix it", not "1 problems. Fix them".
 *
 * The interface learned the singular first (see tests/client.mjs). The host's
 * own English still printed a bracketed plural in the refusal it hands to a
 * tool call, in the panel's list answer and in /graphy's list: the turn card
 * read `The plan has 2 problem(s). Fix them, then save or approve it.`, a
 * single attached plan read `1 graph(s) in .dsh/plan-graph.`, and a one-step
 * row read `(revision 1, 1 nodes, review)`. The host does not go through the
 * dictionary, so the agreement lives in two functions every builder reads,
 * and this file is what keeps them reading it.
 */
import { readFileSync } from 'node:fs'
import { countNoun, invalidHeadline, validateGraph } from '../lib/graph.js'

let passed = 0
let failed = 0
const check = (name, ok, detail) => {
  if (ok) {
    passed += 1
    console.log('  PASS  ' + name)
  } else {
    failed += 1
    console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : ''))
  }
}

check('one graph is "1 graph"', countNoun(1, 'graph') === '1 graph', countNoun(1, 'graph'))
check('two graphs are "2 graphs"', countNoun(2, 'graph') === '2 graphs', countNoun(2, 'graph'))
check('no graphs are "0 graphs" — zero is plural in English', countNoun(0, 'graph') === '0 graphs', countNoun(0, 'graph'))
check('the noun is not fixed to graph', countNoun(1, 'node') === '1 node' && countNoun(4, 'problem') === '4 problems', countNoun(1, 'node') + ' / ' + countNoun(4, 'problem'))

check('one problem is refused in the singular', invalidHeadline(1) === 'The plan has 1 problem. Fix it, then save or approve it.', invalidHeadline(1))
check('two problems are refused in the plural', invalidHeadline(2) === 'The plan has 2 problems. Fix them, then save or approve it.', invalidHeadline(2))
check('zero problems keep the plural sentence', invalidHeadline(0) === 'The plan has 0 problems. Fix them, then save or approve it.', invalidHeadline(0))
check('neither sentence says problem(s)', !/\(s\)/.test(invalidHeadline(1) + invalidHeadline(2)))

/* The sentence a person sees is derived from what validation really counted. */
const single = validateGraph({
  title: 'Solo probe',
  nodes: [{ id: 'only', kind: 'task', title: '', instruction: 'Do.', position: { x: 0, y: 0 } }],
})
check('a graph with one empty title validates to exactly one problem', single.problems.length === 1, JSON.stringify(single.problems).slice(0, 200))
check('and that count produces the singular refusal', invalidHeadline(single.problems.length) === 'The plan has 1 problem. Fix it, then save or approve it.', invalidHeadline(single.problems.length))

/* A source guard: no host sentence may spell a plural with a bracketed s
 * again. Comments are stripped first, so a note explaining the old wording
 * does not trip it. */
const HOST = ['lib/graph.js', 'lib/panel.js', 'lib/tools.js', 'index.js']
const strip = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const bracketed = []
for (const file of HOST) {
  const found = strip(readFileSync(file, 'utf8')).match(/[A-Za-z]\(s\)/g)
  if (found) bracketed.push(file + ': ' + [...new Set(found)].join(', '))
}
check('no host sentence spells its plural with a bracketed s', bracketed.length === 0, bracketed.join(' | '))

/* The builders must call the helpers, not merely sit near them. */
const source = (file) => readFileSync(file, 'utf8')
check('the panel refusal counts through invalidHeadline', source('lib/panel.js').includes('invalidHeadline(problems.length)'))
check('the tool refusal counts through invalidHeadline', source('lib/tools.js').includes('invalidHeadline(problems.length)'))
check('the panel list says "1 graph" through countNoun', source('lib/panel.js').includes("countNoun(listing.graphs.length, 'graph')"))
check('the /graphy header says "1 graph" through countNoun', source('index.js').includes("countNoun(listing.graphs.length, 'graph')"))
check('the /graphy row says "1 node" through countNoun', source('index.js').includes("countNoun(entry.nodeCount, 'node')"))

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
