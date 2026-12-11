/* Do the documents render the paragraphs they meant to write?
 *
 * Markdown joins a paragraph's lines, so the indentation of the FIRST line
 * decides whether the paragraph belongs to the list item above it or starts a
 * new block at the left margin. A paragraph whose first line is at column 0 and
 * whose second line is indented two spaces is a paragraph that was half moved:
 * it renders as a new top-level block, abutting the last bullet with no blank
 * line, which is how a finding ends up looking like it belongs to the bullet
 * before it.
 *
 * The rule here is narrow on purpose: inside a paragraph, every line has the
 * same indent as the first one. Fenced code and tables are skipped, because
 * their internal alignment is not paragraph indentation.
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

const DOCS = ['README.md', 'docs/design.md', 'docs/architecture.md', 'docs/protocol.md'];

const MARKER = /^\s*([-*+]\s|\d+\.\s|#{1,6}\s|>|!\[|\|)/;

function strayParagraphs(text) {
  const lines = text.split('\n');
  const bad = [];
  let inFence = false;
  let paragraph = null; // { indent, line }
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      paragraph = null;
      continue;
    }
    if (inFence) continue;
    if (line.trim() === '') {
      paragraph = null;
      continue;
    }
    if (MARKER.test(line)) {
      paragraph = null;
      continue;
    }
    const indent = line.length - line.replace(/^\s+/, '').length;
    if (paragraph === null) {
      paragraph = { indent, line: i + 1 };
      continue;
    }
    if (indent !== paragraph.indent) {
      bad.push(
        `${line}:${paragraph.line} starts at column ${paragraph.indent} and continues at column ${indent}`
      );
      paragraph = null;
    }
  }
  return bad;
}

for (const rel of DOCS) {
  const text = await io.readFile(join(ROOT, rel), 'utf8');
  const bad = strayParagraphs(text);
  ck(`${rel} keeps every paragraph on one margin`, bad.length === 0, bad.slice(0, 3).join('; '));
}

/* A citation that names a line number is a citation that expires. Every one of
 * the seven this repository had was already wrong when the review found it, and
 * one pointed at a `.tmp` extraction that had been deleted. The rule: cite the
 * symbol, not the line. */
const ALL_DOCS = ['README.md', 'docs/design.md', 'docs/architecture.md', 'docs/protocol.md'];
for (const rel of ALL_DOCS) {
  const text = await io.readFile(join(ROOT, rel), 'utf8');
  const lineCites = text.match(/`[^`\s]*\.(js|mjs|md):[0-9]+(?:-[0-9]+)?`/g) || [];
  ck(
    `${rel} cites symbols rather than line numbers`,
    lineCites.length === 0,
    lineCites.slice(0, 3).join(', ')
  );
  const deadPaths = text.match(/\.tmp\/[A-Za-z0-9_.-]+/g) || [];
  ck(
    `${rel} cites no working file outside the repository`,
    deadPaths.length === 0,
    deadPaths.slice(0, 3).join(', ')
  );
}

/* Every `lib/x.js` a document names must exist, or the citation is not a
 * citation. */
const fs = await import('node:fs/promises');
for (const rel of ['docs/architecture.md', 'docs/design.md']) {
  const text = await io.readFile(join(ROOT, rel), 'utf8');
  const named = new Set(text.match(/`(?:lib\/|[a-z]+\.)?[a-z-]+\.js`/g) || []);
  const missing = [];
  for (const token of named) {
    const file = token.replace(/`/g, '');
    const candidates = [join(ROOT, file), join(ROOT, 'lib', file)];
    let found = false;
    for (const candidate of candidates) {
      try {
        await fs.access(candidate);
        found = true;
        break;
      } catch {}
    }
    if (!found) missing.push(file);
  }
  ck(`${rel} names only files that exist`, missing.length === 0, missing.join(', '));
}

/* A document that counts something the scripts also count has to agree with
 * them. The demo's route list is the one number a reader can check by running
 * the thing, so the sentence and the array must match. */
const readme = await io.readFile(join(ROOT, 'README.md'), 'utf8');
const demo = await io.readFile(join(ROOT, 'scripts/demo.mjs'), 'utf8');
const routes = (demo.slice(demo.indexOf('const ROUTES = ['), demo.indexOf('const ROUTES = [') + 40000).match(/^    name: '/gm) || []);
ck(
  'the readme states the number of routes the demo really has',
  routes.length > 0 && readme.includes(`all ${routes.length} routes`),
  `scripts/demo.mjs has ${routes.length} routes and the readme does not say so`
);
/* The self-test table is a promise about what each reintroduced defect breaks.
 * The demo's `mustFail` arrays are the promise it enforces. They are two copies of
 * one list, which is exactly the seam that drifted: the table named a second code
 * for one injection, and the run treats non-first failures as collateral. */
const mustFail = [...demo.matchAll(/mustFail: \[([^\]]+)\]/g)].map((m) =>
  (m[1].match(/'([a-z.]+)'/g) || []).map((x) => x.replace(/'/g, ''))
);
ck(
  'the demo really carries the injections the readme describes',
  mustFail.length >= 6,
  `scripts/demo.mjs declares ${mustFail.length} injections`
);
const unlisted = mustFail
  .map((list, i) => ({ code: list[0], i }))
  .filter((entry) => entry.code && !readme.includes('`' + entry.code + '`'));
ck(
  'every injection names its required failure in the readme table',
  unlisted.length === 0,
  unlisted.map((entry) => `#${entry.i} ${entry.code}`).join(', ')
);

ck(
  'the readme states the number of pictures the demo writes',
  readme.includes(`regenerates the ${routes.length} PNGs`) ||
    /regenerates the (fourteen|four)teen PNGs/.test(readme),
  `the demo writes ${routes.length} pictures and the readme names a different count`
);


/* The architecture note counts the panel methods by hand. The count is the one
 * number a reader can check against `lib/panel.js`, and it drifted by two. */
const panel = await io.readFile(join(ROOT, 'lib', 'panel.js'), 'utf8');
const methodsBlock = panel.slice(panel.indexOf('const METHODS = Object.freeze(['), panel.indexOf('])', panel.indexOf('const METHODS = Object.freeze([')));
const methodCount = (methodsBlock.match(/^  '[a-z]+',$/gm) || []).length;
const WORDS = { 9: 'nine', 10: 'ten', 11: 'eleven', 12: 'twelve' };
const architectureText = await io.readFile(join(ROOT, 'docs', 'architecture.md'), 'utf8');
ck(
  'the architecture note counts the panel methods the code defines',
  methodCount > 0 && architectureText.includes(`the ${WORDS[methodCount] || methodCount} descriptors`),
  `lib/panel.js defines ${methodCount} methods and the note does not say "${WORDS[methodCount] || methodCount}"`
);

/* The install paragraph promises a green count with the optional dependency in
 * place. That number is the size of the suite, which is a directory listing. */
const testFiles = (await io.readdir(join(ROOT, 'tests'))).filter((name) => name.endsWith('.mjs'));
const passCounts = [...readme.matchAll(/(\d+)\/\1 tests/g)].map((m) => Number(m[1]));
const wrongCounts = passCounts.filter((n) => n !== testFiles.length);
ck(
  `every pass count in the readme is the number of test files`,
  passCounts.length > 0 && wrongCounts.length === 0,
  `tests/ holds ${testFiles.length} files and the readme also quotes ${wrongCounts.join(', ')}`
);

/* The narrow-window picture is captured at one width and captioned with
 * another. The caption is the only thing a reader has. */
const narrow = demo.match(/name: '11-narrow-window\.png'[\s\S]{0,600}?width: (\d+)/);
ck(
  'the narrow-window caption names the width the demo captures at',
  !!narrow && readme.includes(`A ${narrow[1]}px window with the overflow hint`),
  narrow ? `the demo captures narrow at ${narrow[1]}px and the caption names another width` : 'no narrow route'
);

process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
