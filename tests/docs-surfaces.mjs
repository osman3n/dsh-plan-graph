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

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
