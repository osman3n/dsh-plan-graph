/* Do the contracts say what the engine enforces?
 *
 * Two claims had drifted away from `lib/graph.js`:
 *
 *   - `protocol.md` called `position` required and said the host never rewrites
 *     it. The validator returns `null` for a node without one and `layoutGraph`
 *     assigns rows after validation, so a submitter never has to invent pixels.
 *   - The mid-run freeze listed three restrictions. The engine has a fourth:
 *     the cursor node's `tools` and `kind` cannot be patched, because the party
 *     the guard constrains is the party holding the edit tool.
 *
 * This test reads each rule out of the engine and requires the documents to
 * state it. It also requires the documents not to reclaim the old, wrong
 * wording — a sentence that comes back is how this drift started.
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
const design = await io.readFile(join(ROOT, 'docs/design.md'), 'utf8');

/* --- position is optional, and the host lays out what is missing ---------- */
ck(
  'the validator accepts a node with no position',
  /if \(position === undefined \|\| position === null\) return null/.test(graph),
  'validatePosition no longer returns early for a missing position'
);
ck(
  'the host lays out the nodes that arrived without one',
  /layoutGraph/.test(graph) && /position` is OPTIONAL/.test(graph)
);

const positionRow = /^\| `position` \| [^|]*\| ([^|]+) \|/m.exec(protocol);
ck(
  'the protocol calls position optional and says who fills it in',
  positionRow !== null && /^Optional\./.test(positionRow[1]) && /layoutGraph/.test(positionRow[1]),
  positionRow === null ? 'the position row is missing' : positionRow[1].slice(0, 80)
);
ck(
  'no document still calls position required and never rewritten',
  !/Required\. `x` and `y` are integers in `-20000\.\.20000`\. The host never rewrites/.test(protocol),
  'the old wording is back'
);
ck(
  'the design shape marks position optional',
  /position\?\{x,y\}/.test(design),
  'PlanNode still shows position without a ?'
);

/* --- the fourth mid-run restriction -------------------------------------- */
ck(
  "the engine freezes exactly the cursor node's tools and kind",
  /for \(const key of \['tools', 'kind'\]\)/.test(graph),
  'the frozen-key loop moved or widened'
);
ck(
  'the protocol lists the fourth restriction',
  /^4\. The cursor node's `tools` and `kind` cannot be patched\./m.test(protocol),
  'the numbered list stops at three'
);
ck(
  'the protocol tells a caller what the refusal is about',
  new RegExp("\\| `PLAN_GRAPH_LOCKED` \\| [^|]*patch the cursor node's `tools` or `kind`").test(protocol),
  "the LOCKED row does not name tools/kind"
);
ck(
  'the design note keeps the mid-run freeze where a person will look',
  /cannot be edited while the run is on that node/.test(design),
  'the failure table lost the freeze'
);

/* --- the write protocol and the cold cache ------------------------------- */
const store = await io.readFile(join(ROOT, 'lib/store.js'), 'utf8');
const guard = await io.readFile(join(ROOT, 'lib/guard.js'), 'utf8');

ck(
  'the store can write conditionally on a revision',
  /if \(options\.expect !== undefined\)/.test(store) && /#writeIfCurrent/.test(store),
  'save no longer takes expect'
);
ck(
  'the store serialises the comparison and the rename',
  /#writeLock = Promise\.resolve\(\)/.test(store) && /const previous = this\.#writeLock/.test(store),
  'the promise-chain mutex is gone'
);
ck(
  'the design note documents the conditional write and expect: 0',
  /accepts `expect`: the revision the caller believes/.test(design) && /`expect: 0` means/.test(design)
);
ck(
  'the guard allows when it has no entry to judge with',
  /if \(entry === undefined\) return undefined/.test(guard),
  'a missing entry no longer allows'
);
ck(
  'the design note says which way the cold cache fails',
  /\*\*A cold cache allows\.\*\*/.test(design) && /entryFor` never reads a file/.test(design),
  'the fail-open rule is undocumented'
);

process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
