/**
 * The surface map in `docs/design.md` §9 names the slots the plugin occupies.
 *
 * It described a composer strip that had been deleted, called the shipping Plan
 * tab "a later slice", and had no row at all for two of the four slots the code
 * registers — because nothing compared the table to the registrations. A table
 * of host surfaces is a list of places where the plugin can break quietly: a
 * slot that is renamed upstream leaves a row that reads perfectly and a surface
 * that never appears.
 *
 * This test reads the four slot constants out of `client.js` and
 * `client.surfaces.js`, reads §9's rows, and requires them to agree in both
 * directions. A row may name a slot the plugin does not use, but only if it says
 * so and says why.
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

const client = read('client.js');
const surfaces = read('client.surfaces.js');
const design = read('docs/design.md');

// ------------------------------------------------- what the code registers
const registered = [...`${client}\n${surfaces}`.matchAll(/const [A-Z]+_SLOT = '([A-Za-z.]+)';/g)].map((m) => m[1]);
const uniqueRegistered = [...new Set(registered)];

ck(
  'the plugin registers four slots and this test can find them',
  uniqueRegistered.length === 4,
  `found ${uniqueRegistered.length}: ${uniqueRegistered.join(', ')}`
);

// ------------------------------------------------------ what the map claims
const section = design.slice(design.indexOf('## 9. Client surface map'), design.indexOf('## 10.'));
const rows = [...section.matchAll(/^\| `([A-Za-z.]+)` \| ([\s\S]*?)$/gm)].map((m) => ({
  slot: m[1],
  cells: m[2],
}));
const rowBySlot = new Map(rows.map((r) => [r.slot, r]));

ck(
  '§9 has a row for every slot the code registers',
  uniqueRegistered.every((slot) => rowBySlot.has(slot)),
  `missing: ${uniqueRegistered.filter((slot) => !rowBySlot.has(slot)).join(', ') || 'none'}`
);

const unusedRows = rows.filter((r) => /\*\*Not used\.\*\*/.test(r.cells));
const usedRows = rows.filter((r) => !/\*\*Not used\.\*\*/.test(r.cells));

ck(
  'every registered slot is documented as used',
  uniqueRegistered.every((slot) => usedRows.some((r) => r.slot === slot)),
  `not documented as used: ${uniqueRegistered.filter((slot) => !usedRows.some((r) => r.slot === slot)).join(', ') || 'none'}`
);

ck(
  'no slot is documented as used unless the code registers it',
  usedRows.every((r) => uniqueRegistered.includes(r.slot)),
  `documented but unregistered: ${usedRows.filter((r) => !uniqueRegistered.includes(r.slot)).map((r) => r.slot).join(', ') || 'none'}`
);

const reasonOf = (row) => row.cells.split('**Not used.**')[1] || '';
ck(
  'every unused row says why',
  unusedRows.every((r) => reasonOf(r).replace(/[\s|]/g, '').length >= 40),
  `a row is marked unused without a reason: ${unusedRows
    .filter((r) => reasonOf(r).replace(/[\s|]/g, '').length < 40)
    .map((r) => r.slot)
    .join(', ') || 'none'}`
);

ck(
  'the deleted composer strip is documented as deleted, not as a surface',
  (rowBySlot.get('conversation.composer.dock') || { cells: '' }).cells.indexOf('**Not used.**') >= 0 &&
    /deleted/.test((rowBySlot.get('conversation.composer.dock') || { cells: '' }).cells),
  'the composer dock row no longer records that the strip was deleted'
);

ck(
  'the Plan tab is described as shipping, not as a later slice',
  !/later slice/.test(section),
  '§9 still calls the Plan tab a later slice'
);

ck(
  'the release control is described as living on the canvas, not on a strip',
  /release control lives in the canvas toolbar/.test(section),
  '§9 no longer says where the release control lives'
);

// The header promises this test exists, so the promise is checked too.
ck(
  'the design header points at the test that holds this table',
  design.includes('`tests/docs-surfaces.mjs`'),
  'the header no longer names tests/docs-surfaces.mjs'
);

const stalePaths = section.match(/\.tmp\/dshdocs|conversation\.composer\.dock \| One-row/);
ck(
  'the surface map cites no dead path and no deleted strip',
  stalePaths === null,
  `found: ${stalePaths === null ? 'none' : stalePaths[0]}`
);

/* -------- where the decision actually lives -------- */

/* The stage table said the decision was in the toolbar long after the two
 * buttons moved into the row that asks the question, and the same document
 * said `Approve` had three homes. Measured in client.canvas.js: `approve` and
 * `keep-planning` render inside `.pg-review-actions`, and the toolbar's bar
 * starts further down the file, so the sentence was describing a screen that
 * no longer existed. The check binds the prose to the source: if either moves,
 * the other has to be edited to match. */
const readme = read('README.md');
const canvas = read('client.canvas.js');
const approveAt = canvas.indexOf("'data-pg': 'approve'");
const actionsAt = canvas.indexOf("className: 'pg-review-actions'");
const barAt = canvas.indexOf("className: 'pg-bar'");
ck(
  'the source renders Approve inside the review row, above the toolbar',
  approveAt > actionsAt && actionsAt > 0 && approveAt < barAt,
  `approve at ${approveAt}, review actions at ${actionsAt}, toolbar at ${barAt}`
);
/* The Where column is the claim: the sentence after it may mention the toolbar
 * only to say the buttons are not there. */
const decideWhere = (readme.match(/^\| You decide \|([^|]*)\|/m) || ['', ''])[1].trim();
ck(
  'the stage table puts the decision in the review row, not the toolbar',
  decideWhere === 'The review row',
  decideWhere || 'no "You decide" row'
);
ck(
  'the README counts two homes for Approve, which is how many the code has',
  readme.includes('`Approve` has two homes') && !readme.includes('`Approve` has three homes'),
  'the README still counts the homes differently'
);

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
