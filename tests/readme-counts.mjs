/**
 * The Layout table in README.md states a line count for thirteen files.
 *
 * Nothing measured it. Line counts are the cheapest kind of documentation to
 * write and the cheapest to let rot: every commit that adds a function makes
 * the table wrong somewhere, and the reader has no way to tell a stale table
 * from a carefully maintained one. A table nobody checks is a table that is
 * usually wrong, and being slightly wrong is worse than being absent, because
 * it is believed.
 *
 * This test reads the table, reads each named file, and compares. It fails if a
 * row names a file that does not exist, if a file in the table has a count that
 * disagrees, or if the table loses rows — a table that quietly shrank would
 * otherwise pass.
 */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

let failed = 0;
let passed = 0;

function ck(label, ok, detail) {
  if (ok) {
    passed += 1;
    return;
  }
  failed += 1;
  console.log(`FAIL ${label}${detail ? `  ->  ${detail}` : ''}`);
}

const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
const lines = readme.split('\n');

/** The table under "## Layout", as `{ path, stated }` rows. */
function layoutRows() {
  const start = lines.findIndex((line) => line.trim() === '## Layout');
  if (start < 0) return [];
  const rows = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.startsWith('## ')) break;
    const m = line.match(/^\|\s*`([^`]+)`(?:\s*,\s*`[^`]+`)?\s*\|\s*(\d+)\s*\|/);
    if (m) rows.push({ path: m[1], stated: Number(m[2]) });
  }
  return rows;
}

const rows = layoutRows();

ck('the Layout table was found and it still has its rows', rows.length >= 12, `found ${rows.length} rows with a line count`);

const wrong = [];
const missing = [];
for (const row of rows) {
  const file = join(ROOT, row.path);
  if (!existsSync(file)) {
    missing.push(row.path);
    continue;
  }
  const actual = readFileSync(file, 'utf8').split('\n').length - (readFileSync(file, 'utf8').endsWith('\n') ? 1 : 0);
  if (actual !== row.stated) wrong.push(`${row.path}: table says ${row.stated}, file has ${actual}`);
}

ck('every file the table names exists', missing.length === 0, missing.join(', '));
ck(
  'every line count in the table matches the file',
  wrong.length === 0,
  wrong.length ? `${wrong.length} wrong:\n    ${wrong.join('\n    ')}` : ''
);

/* The locale row counts strings, not lines, so it is checked separately rather
 * than skipped: an unchecked row is how the rest of this table went wrong. */
const en = JSON.parse(readFileSync(join(ROOT, 'locale/en.json'), 'utf8'));
const zh = JSON.parse(readFileSync(join(ROOT, 'locale/zh.json'), 'utf8'));
const flat = (object) =>
  Object.entries(object).flatMap(([key, value]) =>
    value && typeof value === 'object' ? Object.keys(value).map((inner) => `${key}.${inner}`) : [key]
  );
const localeRow = lines.find((line) => line.includes('`locale/en.json`, `locale/zh.json`'));
const statedLocale = localeRow ? Number((localeRow.match(/\|\s*(\d+) each/) || [])[1]) : NaN;
ck(
  'the locale row states the number of strings both files really carry',
  statedLocale === flat(en).length && flat(en).length === flat(zh).length,
  `table says ${statedLocale}, en has ${flat(en).length}, zh has ${flat(zh).length}`
);

/* The row makes a second claim in the same cell — "in N top-level groups" — and
 * nothing checked it. It said 163 for a long time while the truth was 164: the
 * first check above reads the string count and stops, so half of a sentence went
 * unverified. A cell with two numbers needs two checks. */
const statedGroups = localeRow ? Number((localeRow.match(/in (\d+) top-level/) || [])[1]) : NaN;
ck(
  'and the number of top-level groups that sentence also names',
  statedGroups === Object.keys(en).length && Object.keys(en).length === Object.keys(zh).length,
  `table says ${statedGroups}, en has ${Object.keys(en).length}, zh has ${Object.keys(zh).length}`
);

/* The README states the number of controls the browser driver presses, in two
 * places, and nothing measured either one. It said 80 while the file carried
 * 85 -- five checks had been added and the sentence had not moved, which is the
 * same rot the Layout table suffers. Both sentences are read here and compared
 * against the check calls in the driver, so the number cannot drift again. */
const driver = readFileSync(join(ROOT, 'scripts/clickthrough.mjs'), 'utf8');
const realChecks = (driver.match(/^check\(/gm) || []).length;

const proseClaim = Number((readme.match(/drives it through CDP: (\d+) checks/) || [])[1]);
ck(
  'the README states how many checks the browser driver runs',
  proseClaim === realChecks,
  `README says ${proseClaim}, the driver has ${realChecks}`
);

const commandClaim = Number((readme.match(/clickthrough +# (\d+) controls/) || [])[1]);
ck(
  'the command block states the same number, and it is the same number',
  commandClaim === realChecks,
  `README says ${commandClaim}, the driver has ${realChecks}`
);

/* The same rot, one paragraph down: the fresh-clone note said how many tests a
 * clone with no `node_modules` runs. It said 46 while `tests/` held 53 files and
 * 52 of them ran there, so the sentence described a repository three sessions
 * old. The exact count depends on whether Cordis happens to be installed, which
 * is not something a README can promise, so the sentence now states the number
 * of test files — a fact read from disk — and names the one that skips. Both
 * halves are checked. */
const testFiles = readdirSync(join(ROOT, 'tests')).filter(
  (name) => (name.endsWith('.mjs') || name.endsWith('.cjs')) && name !== 'run-all.mjs'
);
const cloneClaim = Number((readme.match(/`tests\/` holds (\d+) test files/) || [])[1]);
ck(
  'the fresh-clone note states how many test files there are',
  cloneClaim === testFiles.length,
  `README says ${cloneClaim}, tests/ holds ${testFiles.length}`
);
/* And it must still name the one test a bare clone cannot run. If the Cordis
 * test is ever made unconditional, the sentence becomes a lie nobody notices. */
const cordisOptional = /process\.exit\(77\)/.test(
  readFileSync(join(ROOT, 'tests', 'inject.mjs'), 'utf8')
);
ck(
  'the note names the test a bare clone skips, and that test still skips',
  cordisOptional && /every one of them ran but the Cordis test/.test(readme),
  `inject.mjs ${cordisOptional ? 'still skips' : 'no longer skips'}`
);

/* The same rot a third time, in the command block: `npm run demo` claimed 14
 * screenshots and nothing counted the routes. A route added to the driver and
 * not to the sentence would leave the README describing a smaller demo than the
 * one that runs -- and a route REMOVED while the sentence kept its number would
 * leave it describing screenshots that no longer exist. Both directions are
 * read from the route table itself. */
const demo = readFileSync(join(ROOT, 'scripts/demo.mjs'), 'utf8');
const routeTable = demo.slice(demo.indexOf('const ROUTES = ['), demo.indexOf('];', demo.indexOf('const ROUTES = [')));
const realRoutes = (routeTable.match(/^\s+name: '[^']+\.png',$/gm) || []).length;
ck(
  'the demo route table was found and it holds the routes',
  realRoutes >= 10,
  `found ${realRoutes} named routes in ROUTES`
);
const demoProseClaim = Number((readme.match(/all (\d+) routes\s*\n?capture/) || [])[1]);
const demoCommandClaim = Number((readme.match(/npm run demo +# (\d+) screenshots/) || [])[1]);
ck(
  'the README states how many routes the demo captures, in the prose',
  demoProseClaim === realRoutes,
  `README says ${demoProseClaim}, ROUTES holds ${realRoutes}`
);
ck(
  'and the command block states the same number',
  demoCommandClaim === realRoutes,
  `README says ${demoCommandClaim}, ROUTES holds ${realRoutes}`
);

/* docs/verification.md is a dated record, and it used to read like a live status
 * board: the header said "the working tree at 12 commits, 26 tracked files" and a
 * closing note said the repository "now shows 13 commits". Both were true on the
 * day and became false within a week -- the repository is past a hundred commits,
 * so the sentences aged into claims about a tree that no longer exists. The fix
 * was to stop restating a number that moves, and say plainly that the numbers are
 * dated. Nothing guarded that, so it could be "helpfully" updated back into rot.
 * These two checks hold the shape: a section that says what the report is not
 * (a live board, today's counts), and no sentence presenting a commit count as
 * the current one. */
const verification = readFileSync(join(ROOT, 'docs', 'verification.md'), 'utf8');
ck(
  'the verification report says it is a dated record rather than a live status board',
  /## What this report does and does not describe/.test(verification) &&
    /No\s+\n?number in this file is a claim about today/.test(verification),
  'the "what this report does and does not describe" section is missing or lost its point'
);
ck(
  'and nothing in it presents a commit count as the current one',
  !/working tree at \*\*12 commits/.test(verification) &&
    !/repository now shows 13 commits/.test(verification) &&
    !/still\s*\n?12 commits/.test(verification),
  'a sentence still states a live commit count'
);

/* Every row in the summary table is cited by its id -- "5z" in an issue, a
 * commit message or a reply -- so an id that names two findings, or three,
 * cannot be followed. The table had grown four collisions this way, one id
 * carrying three unrelated PASS rows: each was added beside its neighbour and
 * nobody renumbered. Reading the ids back is the only way to notice. */
const summaryIds = [...verification.matchAll(/^\| ([0-9][A-Za-z0-9]*) \|/gm)].map((m) => m[1]);
const idCounts = new Map();
for (const id of summaryIds) idCounts.set(id, (idCounts.get(id) || 0) + 1);
const collisions = [...idCounts].filter(([, n]) => n > 1).map(([id, n]) => `${id} x${n}`);
ck(
  'every row in the verification summary can be cited by an id that names only it',
  summaryIds.length >= 50 && collisions.length === 0,
  `the summary table has ${summaryIds.length} rows and these ids name more than one: ${collisions.join(', ') || 'none'}`
);

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
