/* A refusal has to reach the screen as a sentence, not as a template.
 *
 * Two call sites — the inspector's phrase failure and the canvas's framing
 * failure — used to build their own `t('error.' + code)`. That was wrong twice:
 * the entries that take values came back with the braces still in them, because
 * the locale formatter leaves a template alone when it is handed no values, and
 * a code with no sentence in the table painted the key. Both now go through a
 * `refusalText` helper. The chunks cannot share code, so the helper exists twice
 * and this file holds the two copies to each other.
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

let pass = 0;
let fail = 0;
function ck(label, ok, detail) {
  if (ok) {
    pass += 1;
    console.log('  ok  ' + label);
  } else {
    fail += 1;
    console.log('  FAIL ' + label + (detail ? '\n       ' + detail : ''));
  }
}

/* The real tables, so a sentence that changes shape is still the one tested. */
const en = JSON.parse(readFileSync('locale/en.json', 'utf8'));

/* The real formatter's contract: no values, no substitution. */
function t(key, values) {
  const template = en[key];
  if (template === undefined) return key;
  if (values == null) return template;
  return String(template).replace(/\{([A-Za-z0-9_]+)\}/g, (match, name) => {
    const value = values[name];
    return value === undefined || value === null ? match : String(value);
  });
}

function extract(file) {
  const source = readFileSync(file, 'utf8');
  const start = source.indexOf('function refusalText(error, t) {');
  if (start < 0) return null;
  let depth = 0;
  let i = source.indexOf('{', start);
  const from = i;
  for (; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  /* One copy sits inside a `useCallback`-heavy closure and is indented four
   * spaces further than the other. The comparison is about the body, so the
   * common indent comes off before anyone looks at it. */
  const block = source.slice(start, i + 1);
  const lines = block.split('\n').slice(1);
  const indents = lines.filter((line) => line.trim()).map((line) => line.match(/^ */)[0].length);
  const common = indents.length ? Math.min(...indents) : 0;
  const body = lines.map((line) => (line.length >= common ? line.slice(common) : line));
  return 'function refusalText(error, t) {' + '\n' + body.join('\n');
}

/* The protocol is the spec these sentences come from, so it is checked against
 * the code rather than trusted. Two codes — `NO_MODEL` and `RUN_ACTIVE` — were
 * added to the engine after §17.1 was written and never reached the table,
 * which meant the document a reader would consult to find out what a refusal
 * means did not list the two most common ones on the editor's own buttons. */
const protocol = readFileSync('docs/protocol.md', 'utf8');
{
  /* Scoped to §17.1. The document now carries a second table — §17.2, the three
   * refusals the editor raises without asking the host — whose rows share the
   * `PLAN_GRAPH_` prefix but are not engine codes, so a whole-file scan would
   * read them as "listed but not implemented". */
  const engineSection = protocol.slice(
    protocol.indexOf('### 17.1'),
    protocol.indexOf('### 17.2'),
  );
  const table = new Set([...engineSection.matchAll(/^\| `PLAN_GRAPH_([A-Z_]+)` \|/gm)].map((m) => m[1]));
  const clientSection = protocol.slice(
    protocol.indexOf('### 17.2'),
    protocol.indexOf('## 18.'),
  );
  /* Captured with the prefix here, because these are compared against the
   * canvas, which writes the whole code; §17.1 above drops it because the
   * engine block is keyed by the bare name. */
  const clientTable = new Set(
    [...clientSection.matchAll(/^\| `(PLAN_GRAPH_[A-Z_]+)` \|/gm)].map((m) => m[1]),
  );
  const graphjs = readFileSync('lib/graph.js', 'utf8');
  const start = graphjs.indexOf('const REFUSAL_MESSAGES');
  const block = graphjs.slice(start, graphjs.indexOf('})', start));
  const codes = [...block.matchAll(/PLAN_GRAPH_([A-Z_]+):/g)].map((m) => m[1]);
  ck('the protocol table is readable', table.size >= 15, 'found ' + table.size + ' rows');
  ck('every refusal code the engine can return is in §17.1', codes.every((c) => table.has(c)),
    'missing from the table: ' + codes.filter((c) => !table.has(c)).join(', '));
  ck('the table lists nothing the engine cannot return', [...table].every((c) => codes.includes(c)),
    'listed but not implemented: ' + [...table].filter((c) => !codes.includes(c)).join(', '));

  /* §17.2 states the three codes the canvas raises on its own. The other half of
   * that claim is the interesting one: no engine code may hide in there, and no
   * client code may be missing from it, or the two tables drift into two
   * vocabularies for one kind of answer. */
  const canvas = readFileSync('client.canvas.js', 'utf8');
  const clientRaised = new Set(
    [...canvas.matchAll(/setNotice\(\{\s*(?:kind: '[a-z]+',\s*)?code: '(PLAN_GRAPH_[A-Z_]+)'/g)].map(
      (m) => m[1],
    ),
  );
  /* The canvas also raises `PLAN_GRAPH_INVALID` for its own pre-save check —
   * the same code, the same sentence, just caught before the round trip — so it
   * belongs in §17.1, not here. What must hold is that every canvas code is
   * documented somewhere, and that the two tables do not both list one code as
   * if they were different things. */
  const enginePrefixed = new Set([...table].map((c) => 'PLAN_GRAPH_' + c));
  ck('every code the canvas raises is documented',
    [...clientRaised].every((c) => clientTable.has(c) || enginePrefixed.has(c)),
    'raised but undocumented: ' + [...clientRaised].filter((c) => !clientTable.has(c) && !table.has(c)).join(', '));
  ck('§17.2 lists nothing the canvas does not raise',
    [...clientTable].every((c) => clientRaised.has(c)),
    'documented but not raised: ' + [...clientTable].filter((c) => !clientRaised.has(c)).join(', '));
  ck('§17.2 lists only codes §17.1 does not', [...clientTable].every((c) => !enginePrefixed.has(c)),
    'in both tables: ' + [...clientTable].filter((c) => enginePrefixed.has(c)).join(', '));
  /* The `details` paragraph is the other half of the contract: a code whose
   * keys are not written down is a code a client has to guess at. */
  const detailsLine = protocol.slice(protocol.indexOf('`details` keys per code:'));
  const documented = detailsLine.slice(0, detailsLine.indexOf('\n\n'));
  const undocumented = codes.filter((c) => !detailsLine.includes('`' + c + '`'));
  ck('every code documents its details keys', undocumented.length === 0, undocumented.join(', '));

  /* The table states the sentence; the engine builds it. This renders every
   * code from one plausible set of details and reads what comes out, because a
   * template promising a value the builder never fills prints braces at the
   * user — which is the defect the rest of this file exists for, one layer
   * further down. */
  const DETAILS = {
    problems: ['a', 'b'], count: 2, graphId: 'g', dir: '/d', status: 'running',
    baseRevision: 2, revision: 4, nodeId: 'n', outcome: 'success', detail: 'x',
    edgeId: 'e', check: 'path_exists', path: 'a.txt', observed: 'missing',
    edgeIds: ['e1', 'e2'], targets: ['a', 'b'], operation: 'remove_node',
    target: 'n', reason: 'no-llm', maxRunSeq: 40,
  };
  const graph = await import('../lib/graph.js');
  const broken = [];
  for (const code of codes) {
    let message;
    try {
      message = graph.refusal('PLAN_GRAPH_' + code, DETAILS).message;
    } catch (error) {
      broken.push(code + ' threw ' + error.message);
      continue;
    }
    if (/\{[A-Za-z0-9_]+\}/.test(message)) broken.push(code + ' left a placeholder in: ' + message);
    if (/\b(?:undefined|NaN)\b/.test(message)) broken.push(code + ' printed undefined: ' + message);
    if (typeof message !== 'string' || message.trim() === '') broken.push(code + ' has no message');
  }
  ck('every code renders a sentence with no holes in it', broken.length === 0, broken.join('\n       '));
}

/* Four files, because there are four surfaces and each needs the builder in its
 * own bundle. Three were compared and the fourth — the turn card — went on
 * painting `The graph was not saved: {count} problems.` for as long as nobody
 * listed it here. */
const COPIES = ['client.js', 'client.canvas.js', 'client.inspector.js', 'client.surfaces.js'];
const bodies = {};
for (const file of COPIES) {
  ck(`${file} has the helper`, typeof extract(file) === 'string');
  bodies[file] = extract(file);
}
ck(
  'all four copies are identical',
  COPIES.every((file) => bodies[file] === bodies['client.js']),
  'the copies drifted apart; they are kept in step on purpose — ' +
    COPIES.filter((file) => bodies[file] !== bodies['client.js']).join(', ')
);
const canvasSource = bodies['client.canvas.js'];

function load(source) {
  const sandbox = { t };
  vm.createContext(sandbox);
  return vm.runInContext('(' + source + ')', sandbox);
}
const refusalText = load(canvasSource);

/* ---- the two failures the old code got wrong --------------------------- */
const invalid = refusalText(
  { code: 'PLAN_GRAPH_INVALID', message: 'The plan has 2 problems. Fix them, then save or approve it.', details: { problems: ['a', 'b'] } },
  t
);
ck('an INVALID refusal names the count, not the braces', /\b2\b/.test(invalid), invalid);
ck('and no template survives', !/\{[A-Za-z0-9_]+\}/.test(invalid), invalid);

const stale = refusalText({ code: 'PLAN_GRAPH_STALE_REVISION', message: 'old', details: { baseRevision: 3, revision: 7 } }, t);
ck('a stale revision names the revision the graph is at', /\b7\b/.test(stale), stale);
ck('and no template survives', !/\{[A-Za-z0-9_]+\}/.test(stale), stale);

/* A sentence with no placeholders is left exactly as written. */
const missing = refusalText({ code: 'PLAN_GRAPH_NOT_FOUND', message: 'x' }, t);
ck('a plain refusal is the table sentence', missing === en['error.PLAN_GRAPH_NOT_FOUND'], missing);

/* ---- the shapes that must not regress ---------------------------------- */
const unknown = refusalText({ code: 'PLAN_GRAPH_NOT_A_CODE', message: 'The host said this.' }, t);
ck('an unknown code falls back to what the host said', unknown === 'The host said this.', unknown);
ck('never the key', !/^error\./.test(unknown), unknown);

const bare = refusalText({}, t);
ck('an error with nothing on it gets a generic sentence', bare === en['error.generic'], bare);

const nothing = refusalText(null, t);
ck('a non-error does not throw', nothing === en['error.generic'], nothing);

/* values that are not strings still read as text */
const numeric = refusalText({ code: 'PLAN_GRAPH_STALE_REVISION', details: { baseRevision: 0, revision: 7 }, message: 'm' }, t);
ck('a zero revision is printed, not swallowed', /Revision 0/.test(numeric) && !/\{/.test(numeric), numeric);

/* A template with a placeholder the refusal cannot fill is abandoned rather
 * than printed half-substituted: the host writes a complete sentence for every
 * refusal it can send, and "{baseRevision} is no longer current" is worse than
 * the sentence it replaced. Measured before the rule: a details bag missing one
 * field painted "Revision {baseRevision} is no longer current; the graph is at
 * revision 9." — a brace on screen at the moment the text must carry facts. */
const partial = refusalText(
  { code: 'PLAN_GRAPH_STALE_REVISION', message: 'The graph moved on; reload.', details: { revision: 9 } },
  t
);
ck('an unfillable placeholder falls back to the host sentence', partial === 'The graph moved on; reload.', partial);
ck('and never leaves a brace on screen', !/\{/.test(partial), partial);

/* The stale-revision case, with the host's real envelope. `stale(baseRevision,
 * revision)` in `lib/panel.js` sends `{baseRevision, revision}`, and the overlay
 * used to fill `{revision}` with the number the tab was on — the STALE one — so
 * the sentence named the revision that was no longer current as though it were
 * the current one. */
const staleEnvelope = {
  code: 'PLAN_GRAPH_STALE_REVISION',
  message: 'Revision 3 is no longer current; the graph is at revision 9.',
  details: { baseRevision: 3, revision: 9 }
};
const staleNow = refusalText(staleEnvelope, t);
ck('the stale sentence names the revision that went out of date', /revision 3 is no longer current/i.test(staleNow), staleNow);
ck('and says where the graph is now', /graph is at revision 9/i.test(staleNow), staleNow);
ck('with no template left over', !/\{[A-Za-z0-9_]+\}/.test(staleNow), staleNow);
/* The defect this replaces: `{revision}` was filled from `details.revision`,
 * which is the CURRENT revision, so the sentence read "Revision 9 is no longer
 * current" — naming the one number that was up to date as the out-of-date one.
 * The template calls its placeholder `revision` while meaning the base
 * revision, so the two are pinned apart here and in the locale files. */
ck('it does not call the current revision out of date', !/Revision 9 is no longer current/.test(staleNow), staleNow);

/* An INVALID refusal carries the list, not a count. */
const fromList = refusalText(
  { code: 'PLAN_GRAPH_INVALID', details: { problems: [{ path: 'a' }, { path: 'b' }, { path: 'c' }] } },
  t
);
ck('an invalid refusal counts the problems it was sent', /\b3\b/.test(fromList), fromList);

/* One problem is a sentence of its own. The host writes "1 problem. Fix it"
 * and the dictionary carries that sentence beside the plural one; the helper
 * picks it by the count it was sent. Before the partner key the singular read
 * "The plan has 1 problem(s). Fix them, then save or approve it." */
const one = refusalText({ code: 'PLAN_GRAPH_INVALID', details: { problems: [{ path: '/nodes/0/title' }] } }, t);
ck('one problem is refused in the singular', one === 'The plan has 1 problem. Fix it, then save or approve it.', one);
ck('and does not say problem(s), 1 problems or Fix them', !/problem\(s\)|1 problems|Fix them/.test(one), one);
const two = refusalText({ code: 'PLAN_GRAPH_INVALID', details: { problems: ['a', 'b'] } }, t);
ck('two problems stay plural', two === 'The plan has 2 problems. Fix them, then save or approve it.', two);
/* The canvas raises its own INVALID notice as {count, problems} with no
 * details bag; the count alone must be enough to pick the singular. */
const countedOnly = refusalText({ kind: 'error', code: 'PLAN_GRAPH_INVALID', count: 1, problems: ['a'] }, t);
ck('a notice that only carries the count still picks the singular', countedOnly === 'The plan has 1 problem. Fix it, then save or approve it.', countedOnly);
const olderTable = (key, values) => (key === 'error.PLAN_GRAPH_INVALID_ONE' ? key : t(key, values));
const noPartner = refusalText({ code: 'PLAN_GRAPH_INVALID', details: { problems: ['a'] } }, olderTable);
ck('a table without the partner falls back to the plural sentence, never the key', noPartner === 'The plan has 1 problems. Fix them, then save or approve it.', noPartner);

/* ---- the banner, which had a fourth copy --------------------------- */
/* `notice` is the canvas's own shape: `{kind, code, message, details, count?,
 * problems?}`, not a thrown Error. It carries the same four fields, so it goes
 * through the same helper. A stale-revision notice used to fill `{revision}`
 * with `doc.revision` — the number on screen, which is the one the host just
 * refused. */
const banner = refusalText(
  { kind: 'error', code: 'PLAN_GRAPH_STALE_REVISION', message: 'm', details: { baseRevision: 3, revision: 9 } },
  t
);
ck('a stale revision notice names the stale revision and the current one', /revision 3 is no longer current/i.test(banner) && /graph is at revision 9/i.test(banner), banner);

const bannerInvalid = refusalText(
  { kind: 'error', code: 'PLAN_GRAPH_INVALID', count: 2, problems: ['a', 'b'] },
  t
);
ck('an invalid notice counts its problems', /\b2\b/.test(bannerInvalid), bannerInvalid);

/* ---- the call sites ------------------------------------------------ */
for (const [file, name] of [
  ['client.inspector.js', 'inspector'],
  ['client.canvas.js', 'canvas'],
  ['client.js', 'overlay'],
  ['client.surfaces.js', 'turn card']
]) {
  const source = readFileSync(file, 'utf8');
  /* The helper is the one place allowed to spell the key. A second one is a
   * `.catch` that forgot to ask it, which is the defect this file exists for. */
  const spellings = source.split("t('error.' + code)").length - 1;
  ck(`${name}: the key is spelled in exactly one place`, spellings === 1, `found ${spellings}`);
  /* A surface that still runs its own `t('error.' + something, {...})` is the
   * defect this file exists for; the helper is the only place allowed to take
   * the key apart. */
  const templated = source.split("t('error.' + ").length - 1;
  ck(`${name}: nothing else spells an error key`, templated === 1, `found ${templated} sites`);
  ck(`${name}: the catch routes through the helper`, source.includes('refusalText(error,'));
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail === 0 ? 0 : 1);
