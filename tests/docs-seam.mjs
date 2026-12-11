/**
 * The seam between the browser and the host is one service, and it has eleven
 * methods.
 *
 * Three documents described it as seven and one as nine, for a year, because
 * the table in `protocol.md` §16 had a blank line in the middle of it: markdown
 * ends a table at a blank line, so `expand` and `frame` were a second table that
 * a reader counting rows never saw. The method count in prose is the kind of
 * number nobody re-derives, so it stayed wrong through every commit that added
 * a method — and the refusal-code count drifted the same way, twice.
 *
 * This test derives both numbers from the source of truth and compares them to
 * the sentences. It also pins the shape that caused the misreading: a blank
 * line inside the §16 table fails it, so the table cannot become two tables
 * again without someone noticing.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

let failed = 0;
let passed = 0;

function ck(label, ok, detail) {
  if (ok) {
    passed += 1;
    console.log(`PASS ${label}`);
    return;
  }
  failed += 1;
  console.log(`FAIL ${label}${detail ? ` :: ${detail}` : ''}`);
}

const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const panel = read('lib/panel.js');
const graph = read('lib/graph.js');
const protocol = read('docs/protocol.md');
const design = read('docs/design.md');
const architecture = read('docs/architecture.md');
const readme = read('README.md');

// ---------------------------------------------------------------- the source
const methodsBlock = /const METHODS = Object\.freeze\(\[([\s\S]*?)\]\)/.exec(panel);
ck(
  'the panel still declares its methods in one array this test can read',
  methodsBlock !== null,
  'const METHODS = Object.freeze([ ... ]) is gone from lib/panel.js'
);
const methods = methodsBlock === null ? [] : [...methodsBlock[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]);

const registryBlock = /const REFUSAL_MESSAGES = Object\.freeze\(\{([\s\S]*?)\n\}\)/.exec(graph);
ck(
  'the engine still declares its refusal codes in one registry this test can read',
  registryBlock !== null,
  'REFUSAL_MESSAGES is gone from lib/graph.js'
);
const codes =
  registryBlock === null ? [] : [...registryBlock[1].matchAll(/^\s{2}(PLAN_GRAPH_[A-Z_]+):/gm)].map((m) => m[1]);

const client = read('client.js');
const clientList = /const METHODS = \[([^\]]+)\]/.exec(client);
const clientMethods = clientList === null ? [] : [...clientList[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
ck(
  'the browser chunk declares the same method list as the panel',
  clientMethods.length === methods.length && clientMethods.every((m, i) => m === methods[i]),
  `client.js has [${clientMethods.join(', ')}] where lib/panel.js has [${methods.join(', ')}]`
);

ck(
  'the panel declares eleven methods',
  methods.length === 11,
  `lib/panel.js declares ${methods.length}: ${methods.join(', ')}`
);
ck(
  'the engine declares eighteen refusal codes',
  codes.length === 18,
  `lib/graph.js declares ${codes.length}: ${codes.join(', ')}`
);

// ------------------------------------------------------------- §16: the seam
const seam = protocol.slice(protocol.indexOf('## 16.'), protocol.indexOf('## 17.'));
const header = seam.indexOf('| Method |');
const body = seam.slice(header);
const bodyLines = body.split('\n');
const lastRow = bodyLines.reduce((last, line, i) => (line.startsWith('| `') ? i : last), -1);
const inner = bodyLines.slice(1, lastRow + 1);
const blankInside = inner.some((line) => line.trim() === '');
ck(
  'the §16 table has no blank line inside it',
  header > 0 && !blankInside,
  'a blank line splits the seam table in two, which is how the count went wrong'
);

const rows = inner.map((line) => (/\| `([a-z]+)` \|/.exec(line) || [])[1]).filter(Boolean);
const rowSet = new Set(rows);
const missing = methods.filter((m) => !rowSet.has(m));
const invented = rows.filter((m) => !methods.includes(m));
ck(
  '§16 gives every method a row and invents none',
  missing.length === 0 && invented.length === 0 && rows.length === methods.length,
  `missing: ${missing.join(', ') || 'none'}; invented: ${invented.join(', ') || 'none'}; rows: ${rows.length}`
);

// ------------------------------------------------ the prose that names them
function backticked(region) {
  return [...region.matchAll(/`([a-z]+)`/g)].map((m) => m[1]);
}

const designSentence = /with eleven methods[^\n]*\n[^\n]*/.exec(design);
const designNames = designSentence === null ? [] : backticked(designSentence[0]).filter((n) => methods.includes(n));
ck(
  'design.md names all eleven methods in its seam sentence',
  new Set(designNames).size === methods.length,
  `design names ${new Set(designNames).size}: ${[...new Set(designNames)].join(', ')}`
);

const archList = /same eleven methods[^\n]*\n([\s\S]*?)and the endpoint/.exec(architecture);
const archNames = archList === null ? [] : backticked(archList[1]).filter((n) => methods.includes(n));
ck(
  'architecture.md names all eleven methods in its list',
  new Set(archNames).size === methods.length,
  `architecture names ${new Set(archNames).size}: ${[...new Set(archNames)].join(', ')}`
);

const staleCounts = [
  ['README.md', readme, /\b(seven|nine) methods\b/i],
  ['docs/architecture.md', architecture, /\b(seven|nine) methods\b/i],
  ['docs/design.md', design, /\b(seven|nine) methods\b/i],
];
const stale = staleCounts.filter(([, text, re]) => re.test(text)).map(([name]) => name);
ck(
  'no document still calls the seam seven or nine methods',
  stale.length === 0,
  `still stale: ${stale.join(', ')}`
);

ck(
  'architecture.md states the count in its diagram, in digits',
  architecture.includes('PlanGraphPanelService (11 methods)'),
  'the diagram line no longer says (11 methods)'
);

// -------------------------------------------------------- the refusal codes
const codesSection = protocol.slice(protocol.indexOf('## 17.'), protocol.indexOf('## 18.'));
const codeHeader = codesSection.indexOf('| `code` |');
const codeTable = codesSection.slice(codeHeader).split('\n');
const codeEnd = codeTable.findIndex((line, i) => i > 1 && line.trim() === '');
const codeRows = [...codeTable.slice(0, codeEnd).join('\n').matchAll(/^\| `(PLAN_GRAPH_[A-Z_]+)` \|/gm)].map((m) => m[1]);
const codeRowSet = new Set(codeRows);
const codesMissing = codes.filter((c) => !codeRowSet.has(c));
const codesInvented = codeRows.filter((c) => !codes.includes(c));
ck(
  '§17.1 has a row for every code and no code that does not exist',
  codesMissing.length === 0 && codesInvented.length === 0,
  `missing: ${codesMissing.join(', ') || 'none'}; invented: ${codesInvented.join(', ') || 'none'}`
);

ck(
  'architecture.md states the code count it has',
  /eighteen of them, from\n`PLAN_GRAPH_INVALID` to `PLAN_GRAPH_RUN_ACTIVE`/.test(architecture),
  'the eighteen-of-them sentence is missing or names the wrong range'
);
ck(
  'README.md states the code count it has',
  readme.includes('eighteen engine codes') && !readme.includes('seventeen engine codes'),
  'the README still counts the engine codes as anything but eighteen'
);

// The three extension rows at the end of §17 are client vocabulary, not engine
// refusals. Their separation is deliberate and worth keeping visible.
const extensionCodes = ['PLAN_GRAPH_TOO_MANY_NODES', 'PLAN_GRAPH_TOO_MANY_EDGES', 'PLAN_GRAPH_DECIDE_NEEDS_BRANCHES'];
ck(
  'the three extension codes are documented and kept out of the engine registry',
  extensionCodes.every((c) => protocol.includes(c)) && extensionCodes.every((c) => !codes.includes(c)),
  'an extension code either lost its row or leaked into REFUSAL_MESSAGES'
);
ck(
  'the protocol says the extension codes are not engine refusals',
  /never leave the browser/.test(codesSection) && /but they are not\s+in §17\.1/.test(codesSection),
  'the protocol no longer distinguishes the extension codes from §17.1'
);

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
