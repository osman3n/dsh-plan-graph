/* Does the documentation take the edge the engine takes?
 *
 * Both diagrams in `README.md` and `docs/design.md` said a successful outcome
 * tries the `success` edge before any `predicate` edge. `lib/graph.js` tries a
 * true predicate first, and only then the unconditional exits: a guarded exit
 * is more specific than an unguarded one, so the guard has to be asked first.
 * The protocol has said the right order since §12.1 was written, which is how
 * the two prose copies drifted away from it unnoticed.
 *
 * This test reads the order out of the engine source, reads the claim out of
 * each document, and requires the document to state the engine's order. It also
 * pins the one edge case both diagrams used to omit: a `skipped` outcome with
 * no `always` edge is refused, not recorded as success.
 */
import io from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

let passed = 0;
let failed = 0;
function ck(name, ok, detail) {
  if (ok) {
    passed += 1;
    process.stdout.write('PASS ' + name + '\n');
    return;
  }
  failed += 1;
  process.stdout.write('FAIL ' + name + (detail === undefined ? '' : ' :: ' + detail) + '\n');
}

const graph = await io.readFile(join(ROOT, 'lib/graph.js'), 'utf8');
const protocol = await io.readFile(join(ROOT, 'docs/protocol.md'), 'utf8');
const readme = await io.readFile(join(ROOT, 'README.md'), 'utf8');
const design = await io.readFile(join(ROOT, 'docs/design.md'), 'utf8');

/* --- the engine's order, read from the source ---------------------------- */
const successBranch = graph.slice(
  graph.indexOf("if (outcome === 'success') {"),
  graph.indexOf("const next = candidates.map((kind) =>")
);
const predicateAt = successBranch.indexOf("edge.kind === 'predicate'");
const successAt = successBranch.indexOf("edge.kind === 'success'");
const alwaysAt = successBranch.indexOf("edge.kind === 'always'");
ck(
  'the engine asks the predicate edges before the success edge',
  predicateAt >= 0 && successAt > predicateAt && alwaysAt > successAt,
  `predicate@${predicateAt} success@${successAt} always@${alwaysAt}`
);
ck(
  'the engine takes a failing predicate to the success edge, then always',
  /exits\.find\(\(edge\) => edge\.kind === 'success'\) \?\? exits\.find\(\(edge\) => edge\.kind === 'always'\)/.test(
    successBranch
  )
);

/* --- the protocol's table ------------------------------------------------ */
/* The edge-kind table in §5 also has a `success` row ("Exit for a positive
 * outcome"), so the order has to be read out of §12.1 specifically. */
const candidateSection = protocol.slice(protocol.indexOf('### 12.1'));
const row = /^\| `success` \| ([^|]+) \|/m.exec(candidateSection);
const order = row === null ? [] : [...row[1].matchAll(/`(predicate|success|always)`/g)].map((m) => m[1]);
ck(
  'the protocol lists predicate, then success, then always',
  order.join(',') === 'predicate,success,always',
  `order was ${order.join(',')}`
);
ck(
  'the protocol refuses a skipped advance rather than faking a success',
  /`skipped` advance that would have to take a `success` edge is refused/.test(protocol) &&
    /\| `skipped` \| Refused: `ok: false`, `code: "PLAN_GRAPH_NO_ELIGIBLE_EDGE"`/.test(protocol)
);

/* --- the two diagrams --------------------------------------------------- */
function diagramOf(text) {
  const start = text.indexOf('```mermaid');
  return start < 0 ? '' : text.slice(start, text.indexOf('```', start + 10));
}

const truth = 'true predicate, else success, else always';
for (const [name, text] of [
  ['README', readme],
  ['the design note', design],
]) {
  const diagram = diagramOf(text);
  ck(`${name} draws the success outcome in that order`, diagram.includes(truth), diagram.slice(0, 0) || 'label missing');
  ck(
    `${name} no longer draws the order the engine does not use`,
    !diagram.includes('success, else a true predicate') && !diagram.includes('take success, else always')
  );
  ck(
    `${name} shows the skipped advance that finds no edge being refused`,
    diagram.includes('no, skipped') && diagram.includes('PLAN_GRAPH_NO_ELIGIBLE_EDGE')
  );
}

process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
