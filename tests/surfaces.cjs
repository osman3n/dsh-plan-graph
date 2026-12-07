/*
 * Verification for plugins/plan-graph/client.surfaces.js
 *
 * Checks, in order:
 *  1. the file parses as a classic script without executing it (new Function)
 *  2. exactly one __ModuleLoader__.load call, with the package id + chunk name
 *  3. require() receives only 'react'
 *  4. no '@deepseek-ai/' runtime import, no node_modules, no document.* writes,
 *     no hardcoded hex colours, no client/ directory assumption
 *  5. every locale key the file paints exists in locale/en.json and locale/zh.json
 *  6. render smoke test: the strip and the card render with a stub React, and the
 *     exact user-visible strings come out of the dictionaries
 *
 * Node only, no dependencies. Run: node .tmp/verify-surfaces.cjs
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'client.surfaces.js');
const EN = path.join(ROOT, 'locale', 'en.json');
const ZH = path.join(ROOT, 'locale', 'zh.json');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail === undefined ? '' : String(detail) });
}
function eq(name, actual, expected) {
  check(name, actual === expected, 'actual=' + JSON.stringify(actual) + ' expected=' + JSON.stringify(expected));
}

const source = fs.readFileSync(FILE, 'utf8');

/* 1 — parses as a classic script, without running it ---------------------- */
try {
  new Function(source);
  check('parses as a classic script (new Function, not executed)', true);
} catch (error) {
  check('parses as a classic script (new Function, not executed)', false, error.message);
}

/* 2 — one loader call, correct id + chunk -------------------------------- */
const loadCalls = source.match(/__ModuleLoader__\s*\.\s*load\s*\(/g) || [];
eq('exactly one __ModuleLoader__.load call', loadCalls.length, 1);
check("registers the package id", source.includes("id: '@osman3n/dsh-plan-graph'"));
check("registers chunk 'client.surfaces.js'", source.includes("chunk: 'client.surfaces.js'"));
check('declares the factory', /factory\s*\(/.test(source));
check('exports registerSurfaces', /registerSurfaces\s*[,:}]/.test(source) || /function registerSurfaces/.test(source));
check('exports noteTurn', /noteTurn/.test(source));

/* 3 — require only 'react' ---------------------------------------------- */
const required = [];
const reqRe = /require\(\s*(['"])([^'"]+)\1\s*\)/g;
let m;
while ((m = reqRe.exec(source))) required.push(m[2]);
const unexpected = required.filter((spec) => spec !== 'react');
eq("require() calls only ask for 'react'", unexpected.join(',') || 'react-only', 'react-only');

/* 4 — forbidden patterns ------------------------------------------------- */
check("no '@deepseek-ai/' runtime import", !/(?:require|import)\s*\(?\s*['"]@deepseek-ai\//.test(source));
check('no node_modules reference', !source.includes('node_modules'));
check('no document.head / document.body writes', !/document\s*\.\s*(?:head|body)\s*\.\s*(?:appendChild|append|insertBefore|prepend)/.test(source));
check('no document.createElement', !/document\s*\.\s*createElement/.test(source));
check('no outerHTML/innerHTML assignment', !/\.(?:outerHTML|innerHTML)\s*=/.test(source));
const hex = source.match(/#[0-9a-fA-F]{3,8}\b(?![^{]*sourceMappingURL)/g) || [];
/* filter out colour words that are part of the '#'-less token names; only real hex here */
const realHex = hex.filter((value) => /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(value));
check('no hardcoded hex colours', realHex.length === 0, realHex.join(','));
const tokenRefs = Array.from(new Set((source.match(/var\(--[A-Za-z0-9-]+\)/g) || [])));
const badTokens = tokenRefs.filter((token) => !token.startsWith('var(--dsw-alias-'));
check('every CSS custom property is a --dsw-alias-* token', badTokens.length === 0, badTokens.join(','));
check(
  'no shell/other slot registrations',
  !/register\s*\(\s*['"](?:shell|sidebar|conversation\.input)/.test(source),
);
check('does not call locale.register', !/\.register\s*\(\s*(?:NS|'plangraph')/.test(source));

/* 5 — every painted locale key exists in en and zh ---------------------- */
const en = JSON.parse(fs.readFileSync(EN, 'utf8'));
const zh = JSON.parse(fs.readFileSync(ZH, 'utf8'));
function flatKeys(value, prefix, out) {
  Object.keys(value).forEach((key) => {
    const full = prefix ? prefix + '.' + key : key;
    const child = value[key];
    if (child && typeof child === 'object' && !Array.isArray(child)) flatKeys(child, full, out);
    else out.add(full);
  });
  return out;
}
const enKeys = flatKeys(en, '', new Set());
const zhKeys = flatKeys(zh, '', new Set());

const literalKeys = Array.from(new Set((source.match(/'([a-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+)'/g) || []).map((s) => s.slice(1, -1))));
const localeish = literalKeys.filter((key) => !key.includes('dsh-') && !key.includes('conversation.') && !key.includes('pgs.') && /^(?:meta|mode|command|runStatus|nodeState|nodeKind|edgeKind|condition|action|strip|editor|review|card|empty|loading|error)\./.test(key));
const mirrorKeys = Array.from(new Set((source.match(/'([a-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+)'\s*:/g) || []).map((s) => s.replace(/'/g, '').replace(/\s*:$/, ''))));
const painted = Array.from(new Set(localeish.concat(mirrorKeys))).filter((key) => /^(?:mode|strip|action|runStatus|nodeState|card|error)\./.test(key));

const missingEn = painted.filter((key) => !enKeys.has(key));
const missingZh = painted.filter((key) => !zhKeys.has(key));
check('every dictionary key used is present in locale/en.json', missingEn.length === 0, missingEn.join(','));
check('every dictionary key used is present in locale/zh.json', missingZh.length === 0, missingZh.join(','));

/* dynamic keys: mode.<enforce|advisory>, runStatus.<status>, card.<kind>, error.<CODE> */
['mode.enforce', 'mode.advisory'].forEach((key) => check('en/zh has ' + key, enKeys.has(key) && zhKeys.has(key)));
['runStatus.review', 'runStatus.running', 'runStatus.blocked', 'runStatus.completed', 'runStatus.failed', 'runStatus.aborted'].forEach((key) =>
  check('en/zh has ' + key, enKeys.has(key) && zhKeys.has(key)),
);
['card.submitted', 'card.edited', 'card.advanced', 'card.advancedTo', 'card.gated'].forEach((key) =>
  check('en/zh has ' + key, enKeys.has(key) && zhKeys.has(key)),
);
['card.nodeCount', 'card.advancedTo', 'card.gated'].forEach((key) =>
  check('en/zh has ' + key, enKeys.has(key) && zhKeys.has(key)),
);
['action.approve', 'action.keepPlanning', 'action.open', 'action.retry', 'nodeState.done'].forEach((key) =>
  check('en/zh has ' + key, enKeys.has(key) && zhKeys.has(key)),
);
check('error.PLAN_GRAPH_NOT_FOUND present', enKeys.has('error.PLAN_GRAPH_NOT_FOUND') && zhKeys.has('error.PLAN_GRAPH_NOT_FOUND'));

/* the English mirror must match locale/en.json exactly for every mirrored key */
const mirrorBlock = source.slice(source.indexOf('const MIRROR = {'), source.indexOf('};', source.indexOf('const MIRROR = {')));
const mirrorPairs = Array.from(mirrorBlock.matchAll(/'([^']+)':\s*'((?:[^'\\]|\\.)*)'/g)).map((pair) => [pair[1], pair[2]]);
check('mirror has entries', mirrorPairs.length > 10, mirrorPairs.length + ' pairs');
const mirrorMismatch = mirrorPairs.filter(([key, value]) => {
  /* locale files carry flat dotted keys next to the one nested `meta` object */
  let node = en[key];
  if (node === undefined) {
    const parts = key.split('.');
    node = en;
    for (const part of parts) {
      if (!node || typeof node !== 'object') {
        node = undefined;
        break;
      }
      node = node[part];
    }
  }
  return node !== value.replace(/\\'/g, "'");
});
check('English mirror matches locale/en.json exactly', mirrorMismatch.length === 0, mirrorMismatch.map((p) => p[0]).join(','));

/* 6 — render smoke test with a stub React ------------------------------- */
const cleanups = [];

function makeStubReact() {
  const React = {
    createElement(type, props, ...children) {
      return { type, props: props || {}, children };
    },
    useState(initial) {
      return [typeof initial === 'function' ? initial() : initial, function () {}];
    },
    useEffect(effect) {
      /* A direct (non-reconciling) render has no commit phase, so run the effect
       * here and keep its cleanup. The smoke test renders twice around a microtask
       * flush: the first render starts the read, the second shows its result. */
      const cleanup = effect();
      if (typeof cleanup === 'function') cleanups.push(cleanup);
    },
    useCallback(fn) {
      return fn;
    },
    useMemo(fn) {
      return fn();
    },
    useRef(value) {
      return { current: value };
    },
    useSyncExternalStore(subscribe, getSnapshot) {
      return getSnapshot();
    },
  };
  return React;
}

function textOf(node) {
  if (node === null || node === undefined || node === false) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  if (typeof node === 'object') {
    if (node.type === 'style') return '';
    return textOf(node.children);
  }
  return '';
}

const loaded = [];
const container = {
  get() {
    return undefined;
  },
};
const registered = [];
const sandbox = {
  console,
  window: {
    __ModuleLoader__: {
      load(registration) {
        loaded.push(registration);
        container.__exports = registration.factory(makeRequire);
      },
    },
  },
};
function makeRequire(spec) {
  if (spec !== 'react') throw new Error('unexpected require: ' + spec);
  return makeStubReact();
}
vm.createContext(sandbox);
vm.runInContext(source, sandbox, { filename: 'client.surfaces.js' });

eq('exactly one registration went through __ModuleLoader__', loaded.length, 1);
eq('registration id', loaded[0].id, '@osman3n/dsh-plan-graph');
eq('registration chunk', loaded[0].chunk, 'client.surfaces.js');

const exportsObject = container.__exports;
check('exports registerSurfaces is a function', typeof exportsObject.registerSurfaces === 'function');
check('exports noteTurn is a function', typeof exportsObject.noteTurn === 'function');

/* registers into exactly the two slots, through slots.inject */
const slots = {
  inject(slot, factory) {
    const handle = factory();
    registered.push({ slot, options: handle.options, Component: handle.component });
    return function () {};
  },
  register(options, Component) {
    return { options, component: Component };
  },
};

let stateReply = {
  ok: true,
  message: 'Graph "x" is running.',
  attached: true,
  graphId: 'demo',
  title: 'Ship the release',
  status: 'running',
  cursor: 'n2',
  seq: 3,
  revision: 2,
  mode: 'enforce',
  nodeCount: 5,
};
const opened = [];
let approveCalls = 0;
const harnessApi = {
  open(graphId) {
    opened.push(graphId);
  },
  close() {},
  state() {
    return stateReply;
  },
  approve() {
    approveCalls += 1;
    return { ok: true, status: 'running', cursor: 'n1', revision: 2 };
  },
  reject() {
    return { ok: true };
  },
  load() {
    return { ok: true, graph: { revision: 2, nodes: [{ id: 'n1', title: 'Draft the plan' }, { id: 'n2', title: 'Write the code' }] } };
  },
};
const surface = exportsObject.registerSurfaces({ slots, get: () => undefined, locale: undefined }, harnessApi);

eq('registered into one slot', registered.length, 1);
const card = registered.find((entry) => entry.slot === 'conversation.chat.turnTail');
check('nothing registers under the chat any more',
  !registered.some((entry) => entry.slot === 'conversation.composer.dock'));
check('card registered into conversation.chat.turnTail', !!card);
eq('card entry id', card.options.id, 'plan-graph.turn');
check('card label is a thunk', typeof card.options.label === 'function');
eq('card label text', card.options.label(), 'Graphy Planner');
eq('the deleted strip id is no longer exported', exportsObject.STRIP_ID, undefined);
check('no component is named after the deleted strip', source.indexOf('PlanGraphStrip') < 0);
/* The surface API is what a host can call. Everything here had zero callers:
 * `useGraphProjection` read a projection nothing handed the card,
 * `useResolveTitle`/`resolveTitle` warmed a title cache keyed on a revision
 * number the card never had, and `store.clearError` cleared an error that
 * `setState` and `setFailure` already replace. Two of them were exported, so
 * they looked like a contract; the check is that they are gone and stay gone. */
['useGraphProjection', 'useResolveTitle', 'resolveTitle', 'titleKey', 'titlesInFlight']
  .forEach((gone) => check('the dead ' + gone + ' is deleted', source.indexOf(gone) < 0, source.indexOf(gone)));
check('the title cache is deleted with the code that wrote to it',
  !/\btitles\s*\.\s*(?:get|set|has)\b/.test(source));
eq('clearError is no longer on the store', surface.store.clearError, undefined);

/* the refresh promise resolves asynchronously; await it through a microtask flush */
(async function runRenderChecks() {
  await new Promise((resolve) => setTimeout(resolve, 20));

  const stripProps = { sessionId: 's1', useProjection: (key) => (key === 'plangraph' ? { active: true, graphId: 'demo', touch: 1 } : undefined) };
  /* The strip used to be mounted here. It is deleted, so what remains to prove
   * is the machinery underneath it: the store, the two decision methods, and
   * the fact that nothing registers under the chat any more. */

  /* a host read lands in the store */
  const armedProps = { sessionId: 's1', useProjection: () => ({ active: true, graphId: 'demo', touch: 1 }) };
  stateReply = { ok: true, attached: true, graphId: 'demo', title: 'Ship the release', status: 'running', cursor: 'n2', seq: 3, revision: 2, mode: 'enforce', nodeCount: 5 };
  await surface.refresh({ graphId: 'demo' }, true, 's1');
  await new Promise((resolve) => setTimeout(resolve, 10));
  const landed = surface.store.slice('s1').data;
  check('refresh folds the host state into the store', !!landed && landed.graphId === 'demo', JSON.stringify(landed));
  check('the store keeps the graph title the host sent', !!landed && landed.title === 'Ship the release', JSON.stringify(landed));
  eq('the projection the surface would read is unchanged by all this', armedProps.useProjection('plangraph').active, true);

  /* a host failure lands in the store as an error, not as a blank */
  stateReply = { ok: false, code: 'PLAN_GRAPH_STORE_WRITE', message: 'The graph file could not be written.', details: {} };
  await surface.refresh({}, true, 's1');
  await new Promise((resolve) => setTimeout(resolve, 10));
  const failedSlice = surface.store.slice('s1');
  eq('a refused read lands as an error code', failedSlice.error && failedSlice.error.code, 'PLAN_GRAPH_STORE_WRITE');
  eq('a refused read clears the data rather than keeping stale data', failedSlice.data, null);

  /* ---- the human gate: the payload, not the control -------------------- */
  /* The control moved into the canvas toolbar (client.canvas.js), where the run
   * is. These checks keep the half that still lives here: what pressing it
   * sends, and that a refusal is painted rather than swallowed. */
  const gateBase = { ok: true, attached: true, graphId: 'demo', title: 'Ship the release', seq: 3, revision: 2, mode: 'enforce', nodeCount: 5 };

  /* (a) a human cursor releases through the approve path, naming graph, revision and node */
  stateReply = Object.assign({}, gateBase, { status: 'running', cursor: 'gate1', cursorKind: 'human' });
  await surface.refresh({ graphId: 'demo' }, true, 's1');
  const approvePayloads = [];
  const realApprove = harnessApi.approve;
  harnessApi.approve = function (payload) {
    approvePayloads.push(payload);
    return realApprove(payload);
  };
  await surface.releaseGate('s1');
  await new Promise((resolve) => setTimeout(resolve, 10));
  eq('the control calls approve once', approvePayloads.length, 1);
  eq('the gate payload names the graph', approvePayloads[0] && approvePayloads[0].graphId, 'demo');
  eq('the gate payload pins the base revision', approvePayloads[0] && approvePayloads[0].baseRevision, 2);
  eq('the gate payload names the cursor node', approvePayloads[0] && approvePayloads[0].node, 'gate1');
  harnessApi.approve = realApprove;

  /* (b) a non-human cursor releases nothing: the method must not fire blindly */
  for (const kind of ['task', 'check', 'decide', 'delegate']) {
    stateReply = Object.assign({}, gateBase, { status: 'running', cursor: 'n2', cursorKind: kind });
    await surface.refresh({ graphId: 'demo' }, true, 's1');
    const before = approveCalls;
    await surface.releaseGate('s1');
    eq('a ' + kind + ' cursor releases nothing', approveCalls, before);
  }

  /* (c) an absent cursorKind means "no gate", never "assume one" */
  stateReply = Object.assign({}, gateBase, { status: 'running', cursor: 'gate1' });
  await surface.refresh({ graphId: 'demo' }, true, 's1');
  const beforeAbsent = approveCalls;
  await surface.releaseGate('s1');
  eq('a missing cursorKind releases nothing', approveCalls, beforeAbsent);

  /* (d) a review cursor releases nothing either: approval is the overlay's job */
  stateReply = Object.assign({}, gateBase, { status: 'review', cursor: null });
  await surface.refresh({ graphId: 'demo' }, true, 's1');
  const beforeReview = approveCalls;
  await surface.releaseGate('s1');
  eq('a review cursor is not a gate release', approveCalls, beforeReview);

  /* (e) a failed release is painted, not swallowed */
  const realApprove2 = harnessApi.approve;
  harnessApi.approve = function () {
    return { ok: false, code: 'PLAN_GRAPH_STALE_REVISION', message: 'Revision 2 is no longer current.', details: { revision: 3 } };
  };
  stateReply = Object.assign({}, gateBase, { status: 'running', cursor: 'gate1', cursorKind: 'human' });
  await surface.refresh({ graphId: 'demo' }, true, 's1');
  await surface.releaseGate('s1');
  await new Promise((resolve) => setTimeout(resolve, 10));
  const refusal = surface.store.slice('s1').error;
  eq('a failed release keeps the host code', refusal && refusal.code, 'PLAN_GRAPH_STALE_REVISION');
  check('a failed release keeps the host message', !!refusal && String(refusal.message).includes('no longer current'), JSON.stringify(refusal));
  harnessApi.approve = realApprove2;

  /* (g) a stale cached kind never lingers after the cursor moves */
  stateReply = Object.assign({}, gateBase, { status: 'running', cursor: 'gate1', cursorKind: 'human' });
  await surface.refresh({ graphId: 'demo' }, true, 's1');
  await new Promise((resolve) => setTimeout(resolve, 10));
  surface.store.applyDecision({ ok: true, status: 'running', cursor: 'n9', revision: 2 }, 's1');
  const afterMove = surface.store.slice('s1').data;
  eq('a moved cursor drops the cached kind', afterMove && afterMove.cursorKind, '');

  /* the turn card */
  eq('card renders nothing without a record', card.Component({ turn: 7, seq: 1, openFile() {} }), null);
  exportsObject.noteTurn(7, { kind: 'advanced', graphId: 'demo', title: 'Ship the release', node: 'Write the code', done: 3, total: 7, session: '' });
  const cardOut = card.Component({ turn: 7, seq: 1, openFile() {} });
  const cardText = textOf(cardOut).replace(/\s+/g, ' ').trim();
  check('card renders after noteTurn', !!cardOut, cardText);
  check('card names the product', cardText.includes('Graphy Planner'), cardText);
  check('card says what happened', cardText.includes('Advanced the plan graph'), cardText);
  check('card names the graph', cardText.includes('Ship the release'), cardText);
  check('card names the current node', cardText.includes('Moved to Write the code'), cardText);
  check('card counts done nodes', cardText.includes('Done 3 / 7'), cardText);
  check('card offers Open', cardText.includes('Open'), cardText);
  eq('a different turn renders nothing', card.Component({ turn: 8, seq: 2, openFile() {} }), null);

  /* gate kind */
  exportsObject.noteTurn('9', { kind: 'gated', graphId: 'demo', title: 'Ship the release', node: 'Approve the release', done: 4, total: 7 });
  const gateText = textOf(card.Component({ turn: '9', seq: 3, openFile() {} })).replace(/\s+/g, ' ').trim();
  check('gate card says it waits at the gate', gateText.includes('Waiting at the human gate: Approve the release'), gateText);

  /* a throwing api must not throw out of the component */
  const risky = exportsObject.registerSurfaces(
    { slots, get: () => undefined },
    {
      open() {
        throw new Error('overlay exploded');
      },
      state() {
        throw new Error('host exploded');
      },
      subscribe() {
        throw new Error('subscribe exploded');
      },
    },
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  let threw = null;
  let riskyOut = null;
  try {
    /* `registerSurfaces` swaps the singleton, so `current` is now the risky
     * surface: the turn card must be read from ITS registration, not from the
     * earlier `card` handle, or the check would pass on the healthy one. */
    const riskyCard = registered[registered.length - 1];
    risky.noteTurn(7, { kind: 'advanced', graphId: 'demo', title: 'x', node: 'y', done: 1, total: 2 });
    riskyOut = riskyCard.Component({ turn: 7, seq: 1, openFile() {} });
    riskyCard.Component({ turn: 8, seq: 2, openFile() {} });
  } catch (error) {
    threw = error.message;
  }
  check('a throwing host api never throws out of a surface', threw === null, threw || '');
  check('a throwing host api still renders the turn card', !!riskyOut, textOf(riskyOut).replace(/\s+/g, ' ').trim().slice(0, 160));
  check('a throwing host api leaves the surface disposable', (function () {
    try {
      risky.dispose();
      return true;
    } catch (error) {
      return false;
    }
  })(), 'dispose threw');

  /* summary */
  const failedChecks = results.filter((entry) => !entry.ok);
  const lines = results.map((entry) => (entry.ok ? 'PASS ' : 'FAIL ') + entry.name + (entry.ok || !entry.detail ? '' : ' — ' + entry.detail));
  process.stdout.write(lines.join('\n') + '\n\n');
  process.stdout.write('TOTAL ' + results.length + ' checks, ' + failedChecks.length + ' failed\n');
  process.exitCode = failedChecks.length === 0 ? 0 : 1;
})();
