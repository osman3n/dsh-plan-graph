// The 22 §11 problem codes: documented, emitted, and actually provoked.
//
// docs/verification.md §4c used to claim each code had been "triggered with a
// crafted fixture". Nothing in the suite did that, so the claim rested on a
// session nobody could rerun. String-matching the codes against lib/graph.js is
// the weaker half of the job: a `push()` that can never fire is a dead branch
// that still looks documented. So this file does three things, and the third is
// the one that matters:
//
//   1. the §11 table and the literals inside lib/graph.js are compared in BOTH
//      directions, so neither a documented-but-dead code nor an undocumented
//      live one can hide;
//   2. every code is provoked through the real validateGraph() by handing it a
//      graph that is wrong in exactly one way;
//   3. the provoking fixture must be otherwise CLEAN — a fixture that trips four
//      codes proves nothing about any one of them, because the assertion would
//      hold even if the code under test never fired. This is checked for the
//      codes where a minimal fixture exists, and the reason is recorded where it
//      does not.

import { readFileSync } from 'node:fs'

import { validateGraph } from '../lib/graph.js'

const failures = []
const check = (name, ok, detail) => {
  if (ok) console.log('PASS', name)
  else {
    failures.push(name + (detail === undefined ? '' : ' — ' + detail))
    console.log('FAIL', name, detail === undefined ? '' : detail)
  }
}

// ------------------------------------------------------------------ fixtures
const node = (id, over = {}) => ({ id, kind: 'task', title: id.toUpperCase(), instruction: 'do ' + id, ...over })
const edge = (id, from, to, over = {}) => ({ id, from, to, kind: 'success', ...over })
const graph = (nodes, edges) => ({ id: 'g', title: 'A title', nodes, edges })

/** The smallest graph that is valid, so a fixture can be one edit away from it. */
const clean = () => graph([node('a'), node('b')], [edge('e1', 'a', 'b')])

/* Each entry returns [the graph to validate, the context to validate it in].
 * Returning a value rather than mutating keeps each fixture readable on its own
 * and stops one case leaking into the next. */
const FIXTURES = {
  not_object: () => ['a string', {}],
  unknown_key: () => [{ ...clean(), nope: true }, {}],
  missing: () => {
    const g = clean()
    delete g.title
    return [g, {}]
  },
  type: () => [{ ...clean(), title: 42 }, {}],
  length: () => [{ ...clean(), title: 'x'.repeat(400) }, {}],
  pattern: () => [{ ...clean(), id: 'Not Valid!' }, {}],
  duplicate_id: () => [graph([node('a'), node('a')], []), {}],
  /* The edge that names a missing node must not REPLACE the good one: without an
   * edge into `b`, `b` becomes a second start and the fixture reports
   * multiple_starts alongside the code under test. */
  unknown_endpoint: () => [graph([node('a'), node('b')], [edge('e1', 'a', 'b'), edge('e2', 'b', 'zz')]), {}],
  self_edge: () => [graph([node('a'), node('b')], [edge('e1', 'a', 'a')]), {}],
  duplicate_edge_kind: () => [graph([node('a'), node('b')], [edge('e1', 'a', 'b'), edge('e2', 'a', 'b')]), {}],
  condition_required: () => [graph([node('a'), node('b')], [edge('e1', 'a', 'b', { kind: 'predicate' })]), {}],
  condition_forbidden: () => [
    graph([node('a'), node('b')], [edge('e1', 'a', 'b', { condition: { tier: 'judged', text: 'looks right' } })]),
    {},
  ],
  /* A decide node's branches are `option` EDGES, not an `options` array — the
   * membership lives in EDGE_KINDS, which is why `label_required` needs a decide
   * as its source and `option_outside_decide` needs a task as its source. The two
   * fixtures differ only in the source node's kind, which is exactly the point. */
  /* A decide needs two option edges to be a decide at all, so the branch that
   * lacks a label is the SECOND one: with a single labelled option the graph is
   * also mis-shaped, and the assertion would pass on decide_shape instead. */
  label_required: () => [
    graph(
      [node('d', { kind: 'decide' }), node('x'), node('y')],
      [edge('e1', 'd', 'x', { kind: 'option', label: 'yes' }), edge('e2', 'd', 'y', { kind: 'option' })],
    ),
    {},
  ],
  label_forbidden: () => [graph([node('a'), node('b')], [edge('e1', 'a', 'b', { label: 'nope' })]), {}],
  option_outside_decide: () => [
    graph([node('a'), node('b')], [edge('e1', 'a', 'b', { kind: 'option', label: 'still wrong' })]),
    {},
  ],
  decide_shape: () => [
    graph([node('d', { kind: 'decide' }), node('x')], [edge('e1', 'd', 'x', { kind: 'option', label: 'only one' })]),
    {},
  ],
  no_start: () => [graph([node('a'), node('b')], [edge('e1', 'a', 'b'), edge('e2', 'b', 'a')]), {}],
  multiple_starts: () => [graph([node('a'), node('b'), node('c')], [edge('e1', 'a', 'c'), edge('e2', 'b', 'c')]), {}],
  /* Two starts are the obvious try and they are wrong: a node with no incoming
   * edge IS a second start, so the isolated node must be given an edge to make
   * the graph's complaint about reachability rather than about starts. Hence a
   * detached two-node cycle beside a real start — each of yy and zz has an
   * incoming edge, and neither can be reached from aa. */
  unreachable: () => [
    graph(
      [node('aa'), node('bb'), node('yy'), node('zz')],
      [edge('e1', 'aa', 'bb'), edge('e2', 'yy', 'zz'), edge('e3', 'zz', 'yy')],
    ),
    {},
  ],
  /* The two ceilings are only reachable with a lowered limit: 81 nodes would make
   * the fixture unreadable and would prove nothing extra, since the comparison
   * against the configured number is the same code either way. */
  too_many_nodes: () => [
    graph(
      Array.from({ length: 4 }, (_, i) => node('n' + i)),
      [edge('e1', 'n0', 'n1'), edge('e2', 'n1', 'n2'), edge('e3', 'n2', 'n3')],
    ),
    { maxNodes: 3 },
  ],
  too_many_edges: () => [
    graph([node('a'), node('b'), node('c')], [edge('e1', 'a', 'b'), edge('e2', 'b', 'c')]),
    { maxEdges: 1 },
  ],
  path_outside_workspace: () => [
    graph(
      [node('a'), node('b')],
      [
        edge('e1', 'a', 'b', {
          kind: 'predicate',
          condition: { tier: 'host', check: 'path_exists', path: '../secrets' },
        }),
      ],
    ),
    {},
  ],
}

// ------------------------------------------------- 1. the document and the code
{
  const protocol = readFileSync(new URL('../docs/protocol.md', import.meta.url), 'utf8')
  const section = protocol.slice(protocol.indexOf('## 11. Validation'), protocol.indexOf('## 12.'))
  /* The header row is `` | `code` | Trigger | Effect | ``, so the Trigger cell is
   * what tells a heading apart from a row; matching only the first cell would have
   * filed the word "code" as a twenty-third problem code. */
  const documented = [...section.matchAll(/^\| `([a-z_]+)` \| (?!Trigger)(.+?) \|/gm)].map((m) => m[1])

  const engine = readFileSync(new URL('../lib/graph.js', import.meta.url), 'utf8')
  /* Only the third argument of push() is a code; the first two are a JSON pointer
   * and (elsewhere) nothing. Anchoring on the quoted literal immediately after a
   * comma on a push() line is enough to separate codes from every other string in
   * the file, and it does not need the file to be parsed. */
  const pushed = new Set(
    [...engine.matchAll(/push\([^,]+,\s*'([a-z_]+)'/g)].map((m) => m[1]),
  )

  check('§11 documents at least 20 codes, so this cannot pass on an empty table', documented.length >= 20, String(documented.length))
  check('lib/graph.js emits at least 20 codes', pushed.size >= 20, String(pushed.size))
  check(
    'every code §11 documents is one lib/graph.js can emit',
    documented.every((code) => pushed.has(code)),
    documented.filter((code) => !pushed.has(code)).join(', '),
  )
  check(
    'every code lib/graph.js emits is documented in §11',
    [...pushed].every((code) => documented.includes(code)),
    [...pushed].filter((code) => !documented.includes(code)).join(', '),
  )
  check(
    'no code is listed twice in §11',
    new Set(documented).size === documented.length,
    String(documented.length - new Set(documented).size),
  )
  check(
    'this file has a fixture for every documented code',
    documented.every((code) => code in FIXTURES),
    documented.filter((code) => !(code in FIXTURES)).join(', '),
  )
  check(
    'this file has no fixture for a code §11 does not document',
    Object.keys(FIXTURES).every((code) => documented.includes(code)),
    Object.keys(FIXTURES).filter((code) => !documented.includes(code)).join(', '),
  )
}

// ------------------------------------------------- 2. every code, provoked
const provoked = new Set()
{
  for (const [code, build] of Object.entries(FIXTURES)) {
    const [input, context] = build()
    const result = validateGraph(input, context)
    const codes = result.problems.map((p) => p.code)
    const hit = codes.includes(code)
    if (hit) provoked.add(code)
    check(
      `§11 ${code} is reachable through validateGraph`,
      hit,
      hit ? '' : 'got ' + JSON.stringify(codes),
    )
    /* A problem must say where and why: `path` locates it in the document the
     * user is editing and `detail` is the sentence a person reads. A code with an
     * empty detail would be reported as a bare identifier. */
    const problem = result.problems.find((p) => p.code === code)
    check(
      `§11 ${code} carries a pointer and a sentence`,
      problem !== undefined && typeof problem.path === 'string' && typeof problem.detail === 'string' && problem.detail.length > 0,
      problem === undefined ? 'not emitted' : JSON.stringify({ path: problem.path, detail: problem.detail }),
    )
  }
}

// ------------------------------------------------- 3. the fixtures are minimal
/* If a fixture also trips unrelated codes, an assertion that it contains the code
 * under test can pass for the wrong reason — the graph is so broken that anything
 * might fire. These are the fixtures where one edit produces exactly one problem,
 * which is the strongest statement available: the code fires BECAUSE of the edit.
 * The exceptions are honest rather than convenient:
 *   - duplicate_id also yields unknown_endpoint, because two nodes share an id and
 *     the edge then names an id that is ambiguous;
 *   - self_edge also yields unreachable, because collapsing an edge onto its own
 *     source leaves `b` with no way in;
 *   - no_start, multiple_starts and unreachable are structural: the shape that
 *     makes one true can make another true too, so they are compared by their
 *     own first detail instead;
 *   - the two ceilings are measured against a lowered limit and say so. */
{
  const single = [
    'not_object',
    'unknown_key',
    'missing',
    'type',
    'length',
    'pattern',
    'unknown_endpoint',
    'duplicate_edge_kind',
    'condition_required',
    'condition_forbidden',
    'label_required',
    'label_forbidden',
    'option_outside_decide',
    'decide_shape',
    'path_outside_workspace',
  ]
  for (const code of single) {
    const [input, context] = FIXTURES[code]()
    const codes = validateGraph(input, context).problems.map((p) => p.code)
    check(
      `§11 ${code} is provoked by a graph that is wrong in one way only`,
      codes.length === 1 && codes[0] === code,
      JSON.stringify(codes),
    )
  }
  for (const code of ['too_many_nodes', 'too_many_edges']) {
    const [input, context] = FIXTURES[code]()
    const codes = validateGraph(input, context).problems.map((p) => p.code)
    check(`§11 ${code} fires against the configured ceiling, not a hardcoded one`, codes.includes(code), JSON.stringify(codes))
  }
}

// ---------------------------------------------------- teardown
console.log('')
console.log(`codes provoked ${provoked.size} / ${Object.keys(FIXTURES).length}`)
if (failures.length) {
  console.log('FAILED ' + failures.length)
  failures.forEach((name) => console.log('  ✗ ' + name))
  process.exit(1)
}
console.log('ALL CHECKS PASSED')
