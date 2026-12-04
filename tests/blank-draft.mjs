/* The blank draft the launcher submits must pass the host's own validator. */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const graph = await import('../lib/graph.js')
const src = readFileSync('./client.js', 'utf8')

/* lift blankDraft out of the browser half verbatim */
const start = src.indexOf('function blankDraft(')
const end = src.indexOf('\n    }', start)
const body = src.slice(start, end + 6)
const str = (v) => (typeof v === 'string' ? v : '')
const blankDraft = new Function('str', body + '\nreturn blankDraft;')(str)

const draft = blankDraft()
const checked = graph.validateGraph(draft, { maxNodes: 80, maxEdges: 160, workspaceRoot: process.cwd() })

console.log('draft:', JSON.stringify(draft))
console.log('problems:', JSON.stringify(checked.problems))
console.log('graph id:', checked.graph && checked.graph.id)

let failed = 0
function check(name, ok, extra) {
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (extra === undefined ? '' : ' — ' + extra))
  if (!ok) failed++
}

check('a blank draft is a valid graph', checked.problems.length === 0, JSON.stringify(checked.problems))
check('a blank draft has no id yet', checked.graph && checked.graph.id === null)
check('a blank draft has one node', draft.nodes.length === 1)
check('a blank draft has no edges', draft.edges.length === 0)
check('one node with no edges is legal', checked.problems.every((p) => !/at least 1 node/.test(JSON.stringify(p))))

console.log(failed === 0 ? 'ALL CHECKS PASSED' : 'FAILED ' + failed)
process.exit(failed === 0 ? 0 : 1)
