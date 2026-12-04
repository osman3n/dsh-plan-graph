/* The plan's start and expected result: accepted, validated, and absent when unset. */
import { validateGraph } from '../lib/graph.js'

let failed = 0
const check = (n, ok, e) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (e === undefined ? '' : ' — ' + e)); if (!ok) failed++ }

const node = { id: 'start', kind: 'task', title: 'First', instruction: 'Do it.', position: { x: 10, y: 10 } }
const codes = (r) => r.problems.map((p) => p.code)
const pointers = (r) => r.problems.map((p) => p.path)

const both = validateGraph({
  title: 'With a start and a result',
  meta: { start: 'A failing test', expectedResult: 'The suite is green' },
  nodes: [node], edges: []
}, {})
check('a plan with a start and an expected result validates', both.problems.length === 0, JSON.stringify(both.problems))
check('the start is kept', both.graph.meta.start === 'A failing test')
check('the expected result is kept', both.graph.meta.expectedResult === 'The suite is green')

const neither = validateGraph({ title: 'No meta', nodes: [node], edges: [] }, {})
check('both fields are optional', neither.problems.length === 0, JSON.stringify(neither.problems))
/* With no meta at all the validator leaves the key absent rather than
 * inventing an empty object; the browser half therefore has to tolerate
 * `graph.meta` being undefined. */
const noMeta = neither.graph.meta;
check('an unset start is not invented', !noMeta || noMeta.start === undefined, JSON.stringify(noMeta))
check('an unset expected result is not invented', !noMeta || noMeta.expectedResult === undefined, JSON.stringify(noMeta))

const wrongType = validateGraph({ title: 'Bad', meta: { start: 42 }, nodes: [node], edges: [] }, {})
check('a non-string start is refused', codes(wrongType).includes('type'), JSON.stringify(codes(wrongType)))
check('the refusal names the field', pointers(wrongType).includes('/meta/start'), JSON.stringify(pointers(wrongType)))

const unknown = validateGraph({ title: 'Bad', meta: { goal: 'x' }, nodes: [node], edges: [] }, {})
check('a near-miss key is still refused', codes(unknown).includes('unknown_key'), JSON.stringify(codes(unknown)))

const tooLong = validateGraph({ title: 'Bad', meta: { expectedResult: 'x'.repeat(401) }, nodes: [node], edges: [] }, {})
check('an over-long expected result is refused', codes(tooLong).includes('length'), JSON.stringify(codes(tooLong)))

const emptyOk = validateGraph({ title: 'Empty', meta: { start: '', expectedResult: '' }, nodes: [node], edges: [] }, {})
check('an empty string is allowed because these are optional', emptyOk.problems.length === 0, JSON.stringify(emptyOk.problems))

const onlyStart = validateGraph({ title: 'Only a start', meta: { start: 'A failing test' }, nodes: [node], edges: [] }, {})
check('the two fields are independent', onlyStart.problems.length === 0 && onlyStart.graph.meta.start === 'A failing test' && onlyStart.graph.meta.expectedResult === undefined)

console.log(failed === 0 ? 'ALL CHECKS PASSED' : 'FAILED ' + failed)
process.exit(failed === 0 ? 0 : 1)
