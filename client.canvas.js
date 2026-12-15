/**
 * Graphy Planner — canvas editor.
 *
 * A package-local lazy chunk. `client.js` loads it with
 * `require.async('./client.canvas.js')` the first time the overlay opens, so a
 * session that never opens the plan graph never pays for this file. It is not a
 * package entry: the loader resolves it by `chunk` name and caches whatever the
 * factory returns.
 *
 * Controls:
 *   pointer   drag a card to move it (a multi-selection moves together), drag
 *             from a card's link port to another card to connect them, drag the
 *             background for a marquee, middle-drag / alt-drag / space-drag the
 *             background to pan, wheel to zoom (shift+wheel pans).
 *   keyboard  n add node, Enter focus the inspector, Delete remove, Escape
 *             close, arrows cycle the selection, Ctrl/Cmd+Z undo,
 *             Ctrl/Cmd+Shift+Z or Ctrl+Y redo, Ctrl/Cmd+S save, + - 0 zoom.
 *             Tab is deliberately left alone: it belongs to the browser, and
 *             taking it away trapped the keyboard inside the canvas.
 *
 * Colours are `--dsw-alias-*` tokens only, so the editor follows the host theme
 * in light and dark. Nothing here reads the graph file: the caller passes the
 * graph it loaded through the panel service and receives callbacks for save,
 * approve and reject.
 */

window.__ModuleLoader__.load({
  id: '@osman3n/dsh-plan-graph',
  chunk: 'client.canvas.js',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useRef, useEffect, useMemo, useCallback } = React;

    const NODE_W = 216;
    /* Tall enough for the most a card can be asked to show: a two-line title,
     * two rows of branch chips on a decision, and the state foot. Measured in a
     * browser at 125px of content and raised from 104, which was shorter than
     * its own design: a two-line title alone left no room for the chips, so the
     * second title line was drawn through them. `tests/card-fit.mjs` measures
     * the real worst case and fails if this constant falls below it. */
    const NODE_H = 132;
    /* Horizontal gap between columns, and vertical gap between the cards of one
     * column. Both used to be larger (104/64) and the effect was that a long
     * plan was too wide to fit at a legible scale: seven cards needed 2248px of
     * canvas for a 1200px dialog, so "fit to view" bottomed out at 55% and the
     * last two cards sat under the side pane. The gaps only have to clear the
     * edge arrows, which are 40px long. */
    const COL_GAP = 64;
    const ROW_GAP = 44;
    /**
     * Every kind is one card of one size, and the kind is told by the label chip
     * in its head plus a small glyph — not by the silhouette.
     *
     * A diamond was tried and removed. The shape cost more than it carried: a
     * diamond of `w x h` keeps only a centred `w/2 x h/2` block of usable text,
     * so a readable title forced a 512x200 card, which in turn widened every
     * column (a 7-node chain grew to ~3.7k and fit-to-view fell to 41%), made
     * overlapping columns the default when coordinates were authored for the
     * old width, and made the shape itself the hardest thing on screen to keep
     * correct — `clip-path` clips glyphs, ports and outlines alike. The label
     * chip says "Decision" in words, which is smaller, legible at any zoom, and
     * costs nothing in layout.
     */
    const NODE_SIZES = {
      task: { w: NODE_W, h: NODE_H },
      check: { w: NODE_W, h: NODE_H },
      decide: { w: NODE_W, h: NODE_H },
      delegate: { w: NODE_W, h: NODE_H },
      human: { w: NODE_W, h: NODE_H }
    };
    const GRID = 24;
    const ZOOM_MIN = 0.3;
    /**
     * The smallest scale auto-fit will choose. Not a hard zoom limit — the
     * minus button still reaches `ZOOM_MIN` — but the floor below which "fit"
     * stops being useful, because card text at 41% is a grey smear.
     */
    const FIT_MIN = 0.55;
    const ZOOM_MAX = 2.5;
    const MAX_NODES = 80;
    const MAX_EDGES = 160;
    /* One query, two places: the sheet's CSS and the pan-into-view effect that
     * must not run under it. They were separate strings once, and the effect
     * kept panning a card into a sliver that a phone does not have. */
    const NODE_KINDS = ['task', 'check', 'decide', 'delegate', 'human'];
    const EDGE_KINDS = ['always', 'success', 'failure', 'predicate', 'option'];
    const MIN = -20000;
    const MAX = 20000;

    /* ------------------------------------------------------------------ */
    /* small helpers                                                      */
    /* ------------------------------------------------------------------ */

    function cx() {
      const parts = [];
      for (let i = 0; i < arguments.length; i += 1) {
        const value = arguments[i];
        if (typeof value === 'string' && value) parts.push(value);
        else if (value && typeof value === 'object') {
          Object.keys(value).forEach((key) => {
            if (value[key]) parts.push(key);
          });
        }
      }
      return parts.join(' ');
    }

    /* A refusal arrives as a thrown Error carrying the host's `code`.
     *
     * Building the sentence at each call site, as four copies once did, is wrong
     * three ways: the values handed over were literals rather than the refusal's
     * own; a template with nothing to substitute comes back with its braces still
     * on; and a code with no sentence in the table painted the key.
     *
     * Two rules keep this honest. A placeholder is filled from the host's
     * `details`, never from a guess at the call site: a template's `{revision}`
     * and the host's `details.revision` can mean different revisions, and when
     * they do, the template is describing the older one. And when a placeholder
     * cannot be filled the template is abandoned for the host's own `message`,
     * because the host writes a complete sentence for every refusal it can send
     * and half a template with "null" in it is worse than the sentence it replaced.
     *
     * The chunks cannot share code, so this function exists three times — here,
     * in `client.canvas.js` and in `client.inspector.js`. `tests/refusal-text.mjs`
     * holds the copies to each other and fails if they drift. */
    function refusalText(error, t) {
      const code = error && error.code ? String(error.code) : '';
      const details = error && error.details && typeof error.details === 'object' ? error.details : null;
      const template = code ? t('error.' + code) : '';
      /* One problem reads "The plan has 1 problem. Fix it", not "1 problems. Fix
       * them": the dictionary carries the singular beside the plural for this
       * one code, and the count the host sent picks between them. An older
       * table without the partner keeps the plural sentence, never its key. */
      const problems = details && Array.isArray(details.problems) ? details.problems.length : error && error.count;
      const singular = code === 'PLAN_GRAPH_INVALID' && problems === 1 ? t('error.PLAN_GRAPH_INVALID_ONE') : '';
      const sentence = singular && singular !== 'error.PLAN_GRAPH_INVALID_ONE' ? singular : template;
      const fallback = (error && error.message ? String(error.message) : '') || t('error.generic');
      if (!sentence || sentence === 'error.' + code) return fallback;
      let complete = true;
      const filled = sentence.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name) => {
        let value = details ? details[name] : undefined;
        if (name === 'count' && !Number.isSafeInteger(value)) {
          value = details && Array.isArray(details.problems) ? details.problems.length : (error && error.count);
        }
        if (value === undefined || value === null) {
          complete = false;
          return match;
        }
        return String(value);
      });
      return complete ? filled : fallback;
    }



    function clamp(value, low, high) {
      if (!Number.isFinite(value)) return low;
      return value < low ? low : value > high ? high : value;
    }

    function toInt(value, fallback) {
      const number = typeof value === 'number' ? value : Number(value);
      return Number.isFinite(number) ? Math.round(number) : fallback;
    }

    function isPlainObject(value) {
      return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
    }

    function unique(list) {
      const seen = Object.create(null);
      const out = [];
      list.forEach((value) => {
        if (typeof value !== 'string' || seen[value]) return;
        seen[value] = true;
        out.push(value);
      });
      return out;
    }

    function cloneNode(node) {
      const source = isPlainObject(node) ? node : {};
      const position = isPlainObject(source.position) ? source.position : { x: 0, y: 0 };
      return {
        id: typeof source.id === 'string' ? source.id : '',
        kind: NODE_KINDS.indexOf(source.kind) >= 0 ? source.kind : 'task',
        title: typeof source.title === 'string' ? source.title : '',
        instruction: typeof source.instruction === 'string' ? source.instruction : '',
        acceptance: typeof source.acceptance === 'string' ? source.acceptance : null,
        tools: Array.isArray(source.tools) ? source.tools.slice(0, 24) : null,
        position: {
          x: clamp(toInt(position.x, 0), MIN, MAX),
          y: clamp(toInt(position.y, 0), MIN, MAX)
        },
        note: typeof source.note === 'string' ? source.note : null
      };
    }

    function cloneEdge(edge) {
      const source = isPlainObject(edge) ? edge : {};
      const copy = {
        id: typeof source.id === 'string' ? source.id : '',
        from: typeof source.from === 'string' ? source.from : '',
        to: typeof source.to === 'string' ? source.to : '',
        kind: EDGE_KINDS.indexOf(source.kind) >= 0 ? source.kind : 'always'
      };
      if (copy.kind === 'predicate' && isPlainObject(source.condition)) {
        const condition = source.condition;
        if (condition.tier === 'host') {
          copy.condition = {
            tier: 'host',
            check: condition.check === 'path_missing' ? 'path_missing' : 'path_exists',
            path: typeof condition.path === 'string' ? condition.path : ''
          };
        } else {
          copy.condition = {
            tier: 'judged',
            text: typeof condition.text === 'string' ? condition.text : ''
          };
        }
      }
      if (copy.kind === 'option') copy.label = typeof source.label === 'string' ? source.label : '';
      return copy;
    }

    /** The editor's working copy. `run` is carried for colouring only. */
    function cloneDoc(doc) {
      const source = isPlainObject(doc) ? doc : {};
      return {
        id: typeof source.id === 'string' ? source.id : null,
        title: typeof source.title === 'string' ? source.title : '',
        revision: toInt(source.revision, 0),
        nodes: (Array.isArray(source.nodes) ? source.nodes : []).map(cloneNode),
        edges: (Array.isArray(source.edges) ? source.edges : []).map(cloneEdge),
        meta: isPlainObject(source.meta) ? Object.assign({}, source.meta) : {},
        run: isPlainObject(source.run)
          ? source.run
          : { status: 'review', cursor: null, seq: 0, reviewRounds: 0, path: [] }
      };
    }

    /** Defensive read of whatever the panel service returned. */
    function normaliseDoc(graph) {
      const doc = cloneDoc(graph);
      if (!Array.isArray(doc.run.path)) {
        doc.run = Object.assign({}, doc.run, { path: [] });
      }
      return doc;
    }

    /* ------------------------------------------------------------------ */
    /* legend placement                                                   */
    /*                                                                    */
    /* A view preference, so it lives in the browser and never touches the  */
    /* saved graph: dragging the legend must not mark the document dirty or  */
    /* create a revision. Losing it (private mode, storage disabled) only    */
    /* costs the reader a drag.                                            */
    /* ------------------------------------------------------------------ */

    const LEGEND_KEY = 'dsh.plan-graph.legend';

    function legendStorage() {
      try {
        return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
      } catch (error) {
        return null;
      }
    }

    /** → `{ x, y, hidden }` or `null` for "never moved, never hidden". */
    function readLegendPlace() {
      const store = legendStorage();
      if (!store) return null;
      try {
        const raw = store.getItem(LEGEND_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!isPlainObject(parsed)) return null;
        /* `Number(null)` is 0 and 0 is finite, so null has to be rejected
         * before the conversion or "never placed" silently becomes the
         * top-left corner. */
        const place = {
          x: parsed.x === null || parsed.x === undefined ? null : Math.round(Number(parsed.x)),
          y: parsed.y === null || parsed.y === undefined ? null : Math.round(Number(parsed.y)),
          hidden: parsed.hidden === true
        };
        if (!Number.isFinite(place.x) || !Number.isFinite(place.y)) {
          /* A hidden legend needs no position, and refusing one would make
           * "hide" unsaveable. `null` coordinates mean "was never placed", so
           * showing it again returns to the default corner instead of
           * stranding it in the top-left. */
          if (!place.hidden) return null;
          place.x = null;
          place.y = null;
        }
        return place;
      } catch (error) {
        return null;
      }
    }

    function writeLegendPlace(place) {
      const store = legendStorage();
      if (!store) return;
      try {
        if (!place) store.removeItem(LEGEND_KEY);
        else store.setItem(LEGEND_KEY, JSON.stringify(place));
      } catch (error) {
        /* a full or forbidden storage must not break the editor */
      }
    }

    /**
     * Keep a dragged panel reachable inside its viewport. Pure, so the
     * clamping can be tested without a browser: give it a box and a wanted
     * corner and it returns the nearest corner that still shows enough of
     * the panel to grab again.
     *
     * The margin is deliberately generous in x and mean in y: a panel whose
     * title bar is off-screen cannot be dragged back, and the title bar is
     * the grip.
     */
    const LEGEND_GRAB_X = 48;
    const LEGEND_GRAB_Y = 32;

    function clampLegendPlace(x, y, box) {
      const width = box && Number.isFinite(box.width) ? box.width : 800;
      const height = box && Number.isFinite(box.height) ? box.height : 600;
      return {
        x: clamp(Math.round(Number(x) || 0), 0, Math.max(0, Math.round(width) - LEGEND_GRAB_X)),
        y: clamp(Math.round(Number(y) || 0), 0, Math.max(0, Math.round(height) - LEGEND_GRAB_Y))
      };
    }

    function nodeById(doc, id) {
      if (!doc || !Array.isArray(doc.nodes)) return null;
      for (let i = 0; i < doc.nodes.length; i += 1) {
        if (doc.nodes[i] && doc.nodes[i].id === id) return doc.nodes[i];
      }
      return null;
    }

    function edgeById(doc, id) {
      if (!doc || !Array.isArray(doc.edges)) return null;
      for (let i = 0; i < doc.edges.length; i += 1) {
        if (doc.edges[i] && doc.edges[i].id === id) return doc.edges[i];
      }
      return null;
    }

    /* ------------------------------------------------------------------ */
    /* geometry                                                           */
    /* ------------------------------------------------------------------ */

    function nodeSize(node) {
      const kind = node && typeof node.kind === 'string' ? node.kind : 'task';
      return NODE_SIZES[kind] || NODE_SIZES.task;
    }

    /* Where a new card fits. The old rule offset each new card by 28px per
     * existing node, so the sixth card landed on the first: measured, four
     * consecutive presses of Add node put three cards on top of `acknowledge`
     * — 162x40, then 138x65 and 162x65, then three more pairs. A step nobody
     * can see is a step nobody can edit, so this walks outward from where it
     * was asked to be and stops at the first place that clears every card
     * already on the canvas. */
    function freeSpot(nodes, wanted) {
      const gap = GRID;
      const taken = (x, y) =>
        nodes.some((node) => {
          const other = nodeSize(node);
          return (
            x < node.position.x + other.w + gap &&
            x + NODE_W + gap > node.position.x &&
            y < node.position.y + other.h + gap &&
            y + NODE_H + gap > node.position.y
          );
        });
      const snap = (value) => Math.round(value / GRID) * GRID;
      const startX = snap(wanted.x);
      const startY = snap(wanted.y);
      if (!taken(startX, startY)) return { x: startX, y: startY };
      /* Rings, not a ray: a plan grows sideways and downwards, and the closest
       * free place is usually beside or below rather than further along one
       * arbitrary direction. The bound stops a pathological document from
       * spending the whole click searching for a hole that may not exist. */
      const stepX = NODE_W + gap * 2;
      const stepY = NODE_H + gap * 2;
      for (let ring = 1; ring <= 24; ring += 1) {
        for (let i = -ring; i <= ring; i += 1) {
          for (let j = -ring; j <= ring; j += 1) {
            if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
            const x = startX + i * stepX;
            const y = startY + j * stepY;
            if (x < MIN || y < MIN || x > MAX || y > MAX) continue;
            if (!taken(x, y)) return { x: x, y: y };
          }
        }
      }
      return { x: startX, y: startY };
    }

    function outPort(node) {
      const size = nodeSize(node);
      return { x: node.position.x + size.w, y: node.position.y + size.h / 2 };
    }

    function inPort(node) {
      const size = nodeSize(node);
      return { x: node.position.x, y: node.position.y + size.h / 2 };
    }

    function topPort(node) {
      const size = nodeSize(node);
      return { x: node.position.x + size.w / 2, y: node.position.y };
    }

    function cubicAt(p0, p1, p2, p3, t) {
      const mt = 1 - t;
      const a = mt * mt * mt;
      const b = 3 * mt * mt * t;
      const c = 3 * mt * t * t;
      const d = t * t * t;
      return {
        x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
        y: a * p0.y + b * p1.y + c * p2.y + d * p3.y
      };
    }

    /**
     * Path data for one edge plus the arrowhead and the point a label sits on.
     * A self-edge loops out of the right port and back into the top port, which
     * is the only shape the host permits to leave and re-enter one node.
     */
    /**
     * `fan` separates edges that share both endpoints.
     *
     * Two option edges from one decision to the same next step are a legal
     * graph — "either way, continue here" — and they have identical endpoints,
     * so identical geometry. Before this they drew as one curve with two labels
     * printed on top of each other, which read as garbage ("de dumb tie") and
     * hid the fact that there were two edges at all.
     *
     * `fan` is `{ index, count }` over the parallel group. The curves bow apart
     * and the labels slide along the same bow, so each edge stays individually
     * selectable and readable.
     */
    function edgeGeometry(fromNode, toNode, fan) {
      if (!fromNode || !toNode) return null;
      const groupIndex = fan && Number.isFinite(fan.index) ? fan.index : 0;
      const groupCount = fan && Number.isFinite(fan.count) ? fan.count : 1;
      /* Centred offsets: -1, 0, +1 for three, -0.5 and +0.5 for two. */
      const spread = groupCount > 1 ? groupIndex - (groupCount - 1) / 2 : 0;
      const bow = spread * 34;
      if (fromNode.id === toNode.id) {
        const p = outPort(fromNode);
        const t = topPort(fromNode);
        const up = { x: p.x + 44 + bow, y: t.y - 40 };
        const d =
          'M ' + p.x + ' ' + p.y +
          ' C ' + (p.x + 44) + ' ' + p.y + ' ' + up.x + ' ' + (up.y + 22) + ' ' + up.x + ' ' + up.y +
          ' L ' + (t.x + 16) + ' ' + up.y +
          ' C ' + (t.x + 6) + ' ' + up.y + ' ' + t.x + ' ' + (up.y + 14) + ' ' + t.x + ' ' + t.y;
        return {
          d: d,
          arrow:
            'M ' + t.x + ' ' + t.y +
            ' L ' + (t.x - 6) + ' ' + (t.y - 10) +
            ' L ' + (t.x + 6) + ' ' + (t.y - 10) + ' Z',
          label: { x: up.x - 6, y: up.y + 14 }
        };
      }
      const p = outPort(fromNode);
      const q = inPort(toNode);
      const reach = Math.max(56, Math.abs(q.x - p.x) * 0.45);
      /* The endpoints stay put — they are the ports — and the control points
       * carry the separation, which is what makes two edges bow apart instead
       * of one of them detaching from its port. */
      const c1 = { x: p.x + reach, y: p.y + bow };
      const c2 = { x: q.x - reach, y: q.y + bow };
      /* The label rides the midpoint of the curve. It is NOT nudged along the
       * curve to dodge a card: the label is painted on an opaque plate, so the
       * only thing that ever made it unreadable was two labels landing on each
       * other, and that is what `bow` above fixes. */
      const mid = cubicAt(p, c1, c2, q, 0.5);
      return {
        d: 'M ' + p.x + ' ' + p.y + ' C ' + c1.x + ' ' + c1.y + ' ' + c2.x + ' ' + c2.y + ' ' + q.x + ' ' + q.y,
        arrow:
          'M ' + q.x + ' ' + q.y +
          ' L ' + (q.x - 10) + ' ' + (q.y - 5) +
          ' L ' + (q.x - 10) + ' ' + (q.y + 5) + ' Z',
        label: mid
      };
    }

    function viewToWorld(point, view) {
      const k = view && Number.isFinite(view.k) && view.k > 0 ? view.k : 1;
      return { x: (point.x - view.tx) / k, y: (point.y - view.ty) / k };
    }

    function rectsOverlap(a, b) {
      return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    }

    function nodeRect(node) {
      const size = nodeSize(node);
      return { x: node.position.x, y: node.position.y, w: size.w, h: size.h };
    }

    /* ------------------------------------------------------------------ */
    /* run state derivation                                               */
    /* ------------------------------------------------------------------ */

    const NODE_STATES = ['pending', 'current', 'done', 'failed', 'skipped'];
    const EDGE_STATES = ['untaken', 'taken', 'candidate', 'failed'];

    /**
     * One of the five states the dictionaries name. The graph file is the only
     * source of progress; nothing here counts anything on its own.
     *
     * Two file shapes are honoured, because both already exist in the wild:
     *
     *  1. `run.path` entries that carry `{node, outcome}` — what the host writes
     *     when it appends a step. Authoritative: an outcome here always wins.
     *  2. `run.states`, an explicit `nodeId -> state` map — what a hand-written
     *     fixture (and any host that snapshots progress instead of replaying the
     *     path) publishes. Read only for nodes the path did not settle, so a
     *     graph carrying both can never disagree with itself in favour of the
     *     weaker source.
     *
     * `run.cursor` then wins over both for the node the run is standing on, so
     * a stale state map still paints a live cursor correctly.
     */
    function deriveNodeStates(graph) {
      const states = new Map();
      const doc = isPlainObject(graph) ? graph : {};
      const nodes = Array.isArray(doc.nodes) ? doc.nodes : [];
      nodes.forEach((node) => {
        if (node && typeof node.id === 'string') states.set(node.id, 'pending');
      });
      const run = isPlainObject(doc.run) ? doc.run : null;
      const path = run && Array.isArray(run.path) ? run.path : [];
      path.forEach((step) => {
        if (!isPlainObject(step) || typeof step.node !== 'string') return;
        if (!states.has(step.node)) return;
        if (step.outcome === 'success') states.set(step.node, 'done');
        else if (step.outcome === 'failure' || step.outcome === 'abort') states.set(step.node, 'failed');
        else if (step.outcome === 'skipped') states.set(step.node, 'skipped');
        else if (step.outcome === 'blocked') states.set(step.node, 'current');
      });
      const explicit = run && isPlainObject(run.states) ? run.states : null;
      if (explicit) {
        Object.keys(explicit).forEach((id) => {
          if (!states.has(id)) return;
          if (states.get(id) !== 'pending') return;
          const value = explicit[id];
          if (NODE_STATES.indexOf(value) >= 0) states.set(id, value);
        });
      }
      const cursor = run && typeof run.cursor === 'string' ? run.cursor : null;
      const status = run && typeof run.status === 'string' ? run.status : null;
      if (cursor && states.has(cursor)) {
        if (status === 'running' || status === 'blocked' || status === 'review') {
          states.set(cursor, 'current');
        } else if (status === 'completed' && states.get(cursor) === 'pending') {
          states.set(cursor, 'done');
        }
      }
      return states;
    }

    /** taken | failed | candidate | untaken — what the edges are drawn as. */
    function deriveEdgeStates(graph) {
      const states = new Map();
      const doc = isPlainObject(graph) ? graph : {};
      const edges = Array.isArray(doc.edges) ? doc.edges : [];
      edges.forEach((edge) => {
        if (edge && typeof edge.id === 'string') states.set(edge.id, 'untaken');
      });
      const run = isPlainObject(doc.run) ? doc.run : null;
      const path = run && Array.isArray(run.path) ? run.path : [];
      path.forEach((step) => {
        if (!isPlainObject(step) || typeof step.via !== 'string') return;
        if (!states.has(step.via)) return;
        states.set(step.via, step.outcome === 'failure' || step.outcome === 'abort' ? 'failed' : 'taken');
      });
      const explicit = run && isPlainObject(run.edges) ? run.edges : null;
      if (explicit) {
        Object.keys(explicit).forEach((id) => {
          if (!states.has(id)) return;
          if (states.get(id) !== 'untaken') return;
          const value = explicit[id];
          if (EDGE_STATES.indexOf(value) >= 0) states.set(id, value);
        });
      }
      const cursor = run && typeof run.cursor === 'string' ? run.cursor : null;
      const status = run && typeof run.status === 'string' ? run.status : null;
      if (cursor && (status === 'running' || status === 'blocked')) {
        edges.forEach((edge) => {
          if (edge && edge.from === cursor && states.get(edge.id) === 'untaken') {
            states.set(edge.id, 'candidate');
          }
        });
      }
      return states;
    }

    function violationNodes(graph) {
      const flagged = new Set();
      const run = isPlainObject(graph) && isPlainObject(graph.run) ? graph.run : null;
      const path = run && Array.isArray(run.path) ? run.path : [];
      path.forEach((step) => {
        if (!isPlainObject(step)) return;
        if (Array.isArray(step.violations) && step.violations.length && typeof step.node === 'string') {
          flagged.add(step.node);
        }
      });
      return flagged;
    }

    /* ------------------------------------------------------------------ */
    /* ids and layout                                                     */
    /* ------------------------------------------------------------------ */

    /**
     * A node id from a title. The id must match `PATTERNS.nodeId`
     * (`/^[a-z][a-z0-9-]{0,31}$/`), so a title written in a script this
     * pattern cannot hold has no latin stem at all — and returning one
     * constant for every such title made them indistinguishable in the file,
     * in the plan readout and in anything the agent reports back.
     *
     * `fallback` is the kind the caller is building, which is a latin word the
     * pattern always accepts: a step titled 检查 in a Chinese UI therefore gets
     * the same id it would have had if the person had built the same plan in
     * English, because the plan file is the same artifact either way.
     */
    function slugifyTitle(title, fallback) {
      const raw = String(title || '');
      const base = raw
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 24);
      if (/^[a-z]/.test(base)) return base;
      // No latin stem at all: the title is written in a script the id pattern
      // cannot hold. Fall back to the kind, keeping any trailing number so
      // "检查 2" and "检查 3" stay distinct rather than collapsing together.
      const stem = fallback || 'node';
      const tail = (raw.match(/(\d{1,4})\s*$/) || [])[1];
      return tail && tail !== '1' ? stem + '-' + tail : stem;
    }

    /**
     * The name a new step is born with. Every step of one kind used to be
     * called exactly "Task", so five of them read as five identical steps and
     * the only way to tell them apart was the id — which is derived from that
     * same name and therefore also collapsed. Numbering the name means the
     * canvas itself says which one you are looking at, and the id inherits it.
     */
    function nextNodeTitle(doc, label) {
      const taken = new Set(((doc && doc.nodes) || []).map((node) => node.title));
      if (!taken.has(label)) return label;
      for (let i = 2; i < 500; i += 1) {
        const candidate = label + ' ' + i;
        if (!taken.has(candidate)) return candidate;
      }
      return label + ' ' + String(Date.now()).slice(-4);
    }

    function nextNodeId(doc, title, fallback) {
      const taken = new Set(((doc && doc.nodes) || []).map((node) => node.id));
      const base = slugifyTitle(title, fallback);
      if (!taken.has(base)) return base;
      for (let i = 2; i < 500; i += 1) {
        const candidate = base + '-' + i;
        if (!taken.has(candidate)) return candidate;
      }
      return base + '-' + String(Date.now()).slice(-4);
    }

    function nextEdgeId(doc) {
      const taken = new Set(((doc && doc.edges) || []).map((edge) => edge.id));
      for (let i = 1; i <= 999; i += 1) {
        const candidate = 'e' + i;
        if (!taken.has(candidate)) return candidate;
      }
      return 'e999';
    }

    /**
     * Layered left-to-right layout. A cycle cannot be ordered, so its nodes
     * keep the depth reached before the loop closed; that is stable across
     * repeated presses, which is what an auto-layout button has to be.
     */
    /**
     * Lay a graph out left to right by longest path, then space the columns by
     * the widths they actually contain.
     *
     * Three things this has to get right, each learned from a rendered graph:
     *
     * 1. A cycle must not collapse to column zero. A plain Kahn sweep leaves
     *    every node in a loop with a permanent indegree, so it is never settled
     *    and keeps the default depth of 0 — which put a loop's `check` node in
     *    the same column as the start node, on top of it. Back edges (an edge
     *    pointing at a node still on the DFS stack) are removed before the sweep,
     *    which leaves a DAG for the depths and keeps the loop drawn as a loop.
     * 2. A column is as wide as its widest member, not as wide as the widest
     *    kind the plugin knows. One diamond used to widen EVERY column to 616px,
     *    which made a seven-node graph 3.7k wide and forced "fit to view" down
     *    to 38% — a fitted graph nobody can read.
     * 3. Rows must clear the tallest silhouette in that column, for the same
     *    reason: a 200px diamond in a row pitched for 104px cards overlaps the
     *    row beneath it.
     */
    function autoLayout(doc) {
      const source = isPlainObject(doc) ? doc : {};
      const nodes = Array.isArray(source.nodes) ? source.nodes : [];
      const edges = Array.isArray(source.edges) ? source.edges : [];
      if (!nodes.length) return Object.assign({}, source, { nodes: [] });

      const byId = new Map();
      nodes.forEach((node) => byId.set(node.id, node));
      const order = nodes.map((node) => node.id);
      const adjacency = new Map();
      order.forEach((id) => adjacency.set(id, []));
      edges.forEach((edge) => {
        if (!edge || edge.from === edge.to) return;
        if (!adjacency.has(edge.from) || !byId.has(edge.to)) return;
        if (adjacency.get(edge.from).indexOf(edge.to) >= 0) return;
        adjacency.get(edge.from).push(edge.to);
      });

      /* Depth-first walk to find the edges that close a cycle. 0 = unseen,
       * 1 = on the current stack, 2 = finished. An edge into a node that is
       * still on the stack is a back edge and is dropped for layout purposes
       * only; `source.edges` is untouched. */
      const colour = new Map();
      order.forEach((id) => colour.set(id, 0));
      const back = new Set();
      const visit = (rootId) => {
        const stack = [{ id: rootId, index: 0 }];
        colour.set(rootId, 1);
        while (stack.length) {
          const frame = stack[stack.length - 1];
          const next = adjacency.get(frame.id) || [];
          if (frame.index >= next.length) {
            colour.set(frame.id, 2);
            stack.pop();
            continue;
          }
          const target = next[frame.index];
          frame.index += 1;
          const seen = colour.get(target) || 0;
          if (seen === 1) {
            back.add(frame.id + '\u0000' + target);
            continue;
          }
          if (seen === 0) {
            colour.set(target, 1);
            stack.push({ id: target, index: 0 });
          }
        }
      };
      order.forEach((id) => {
        if (colour.get(id) === 0) visit(id);
      });

      const forward = new Map();
      const indegree = new Map();
      order.forEach((id) => {
        forward.set(id, []);
        indegree.set(id, 0);
      });
      order.forEach((from) => {
        (adjacency.get(from) || []).forEach((to) => {
          if (back.has(from + '\u0000' + to)) return;
          forward.get(from).push(to);
          indegree.set(to, indegree.get(to) + 1);
        });
      });

      /* Longest path over the now-acyclic graph. */
      const depth = new Map();
      order.forEach((id) => depth.set(id, 0));
      const queue = order.filter((id) => indegree.get(id) === 0);
      const settled = new Set();
      let steps = 0;
      while (queue.length && steps < 4000) {
        steps += 1;
        const id = queue.shift();
        if (settled.has(id)) continue;
        settled.add(id);
        const base = depth.get(id) || 0;
        (forward.get(id) || []).forEach((next) => {
          if ((depth.get(next) || 0) < base + 1) depth.set(next, base + 1);
          indegree.set(next, indegree.get(next) - 1);
          if (indegree.get(next) <= 0) queue.push(next);
        });
      }

      const layers = new Map();
      order.forEach((id) => {
        const level = depth.get(id) || 0;
        if (!layers.has(level)) layers.set(level, []);
        layers.get(level).push(id);
      });
      const levels = Array.from(layers.keys()).sort((a, b) => a - b);

      /* A column is as wide as its widest card, and a row as tall as the
       * tallest card in that column. */
      const columnW = new Map();
      levels.forEach((level) => {
        let widest = NODE_W;
        layers.get(level).forEach((id) => {
          widest = Math.max(widest, nodeSize(byId.get(id)).w);
        });
        columnW.set(level, widest);
      });

      const placed = new Map();
      let x = 80;
      levels.forEach((level) => {
        let y = 80;
        layers.get(level).forEach((id) => {
          const size = nodeSize(byId.get(id));
          placed.set(id, { x: clamp(x, MIN, MAX), y: clamp(y, MIN, MAX) });
          y += size.h + ROW_GAP;
        });
        x += columnW.get(level) + COL_GAP;
      });

      return Object.assign({}, source, {
        nodes: nodes.map((node) =>
          Object.assign({}, node, { position: placed.get(node.id) || node.position })
        )
      });
    }

    /* ------------------------------------------------------------------ */
    /* local pre-save validation                                          */
    /* ------------------------------------------------------------------ */

    /**
     * A subset of the host's rules, checked before a round trip so a missing
     * label is caught where the field is, not by the server. The strings are
     * technical details in the same shape the host returns in
     * `details.problems`; the headline the user reads is the localised
     * `error.PLAN_GRAPH_INVALID`.
     */
    /* The banner has room for a few lines before it starts pushing the graph
     * off screen, so the list is capped. It used to cap silently: the list was
     * `slice(0, 8)` and nothing followed it, so a graph with twenty problems
     * showed eight, the person fixed those eight, pressed Save again, and was
     * refused with the same sentence and four problems nobody had mentioned. */
    const BANNER_PROBLEMS = 8;

    /**
     * One bullet in the validation banner. The two producers disagree on shape:
     * the canvas pushes plain strings, while the host returns §17 problems as
     * `{path, code, detail}`. Rendering the object directly would print
     * "[object Object]", so the structured form is spelled out.
     */
    function problemLabel(problem) {
      if (typeof problem === 'string') return problem;
      if (!problem || typeof problem !== 'object') return String(problem);
      if (typeof problem.message === 'string') return problem.message;
      const detail = typeof problem.detail === 'string' ? problem.detail : '';
      const path = typeof problem.path === 'string' ? problem.path : '';
      if (!detail) return path;
      return path ? path + ' — ' + detail : detail;
    }

    function validateGraph(doc) {
      const problems = [];
      /* A problem carries the step it is about.
       *
       * The banner used to print plain sentences, so a refusal that named
       * three steps by id gave a person three names to hunt for in a picture
       * they could not search. Now the sentence travels with the id it is
       * about, and the banner offers the step itself: pressing the line
       * selects it and puts the caret in its box. Problems the host sends
       * already carry `path`; these carry `message` and an optional `nodeId`. */
      const fail = (message, nodeId) => {
        problems.push({ message: message, nodeId: nodeId || null });
      };
      const nodes = doc && Array.isArray(doc.nodes) ? doc.nodes : [];
      const edges = doc && Array.isArray(doc.edges) ? doc.edges : [];
      if (!nodes.length) fail('the graph has no nodes');
      const seenNodes = new Set();
      const seenEdges = new Set();
      nodes.forEach((node) => {
        if (seenNodes.has(node.id)) fail('duplicate node id "' + node.id + '"', node.id);
        seenNodes.add(node.id);
        if (!node.title) fail('node "' + node.id + '" needs a title', node.id);
        if (!node.instruction) fail('node "' + node.id + '" needs an instruction', node.id);
        if (node.tools && node.tools.length > 24) {
          fail('node "' + node.id + '" allows more than 24 tools', node.id);
        }
      });
      const byFrom = new Map();
      edges.forEach((edge) => {
        if (seenEdges.has(edge.id)) fail('duplicate edge id "' + edge.id + '"');
        seenEdges.add(edge.id);
        if (!seenNodes.has(edge.from)) fail('edge "' + edge.id + '" starts at an unknown node');
        if (!seenNodes.has(edge.to)) fail('edge "' + edge.id + '" ends at an unknown node');
        if (edge.from === edge.to && edge.kind !== 'always') {
          fail('edge "' + edge.id + '" loops and is not "always"');
        }
        if (edge.kind === 'predicate') {
          if (!edge.condition) fail('edge "' + edge.id + '" needs a condition');
          else if (edge.condition.tier === 'host' && !edge.condition.path) {
            fail('edge "' + edge.id + '" needs a path');
          } else if (edge.condition.tier === 'judged' && !edge.condition.text) {
            fail('edge "' + edge.id + '" needs condition text');
          }
        }
        if (edge.kind === 'option' && !edge.label) fail('edge "' + edge.id + '" needs a label');
        if (!byFrom.has(edge.from)) byFrom.set(edge.from, []);
        byFrom.get(edge.from).push(edge);
      });
      nodes.forEach((node) => {
        const outgoing = byFrom.get(node.id) || [];
        const counts = { always: 0, success: 0, failure: 0, predicate: 0, option: 0 };
        outgoing.forEach((edge) => {
          counts[edge.kind] = (counts[edge.kind] || 0) + 1;
        });
        if (counts.always > 1) fail('node "' + node.id + '" has more than one "always" edge', node.id);
        if (counts.success > 1) fail('node "' + node.id + '" has more than one "success" edge', node.id);
        if (counts.failure > 1) fail('node "' + node.id + '" has more than one "failure" edge', node.id);
        if (counts.predicate > 8) fail('node "' + node.id + '" has more than 8 conditions', node.id);
        if (node.kind === 'decide') {
          if (counts.option < 2) fail('decision "' + node.id + '" needs at least 2 options', node.id);
          if (outgoing.length !== counts.option) {
            fail('decision "' + node.id + '" may only have option edges', node.id);
          }
        } else if (counts.option > 0) {
          fail('node "' + node.id + '" has option edges but is not a decision', node.id);
        }
      });
      /* Where the run starts, and whether every step can be reached from it.
       *
       * These are the host's own rules, and the reason they belong here is a
       * loop closed through the first step. Before this the canvas accepted
       * one, painted the Start badge anyway (the derivation fell back to "the
       * first node"), saved, and let the host refuse the file afterwards —
       * nothing on screen had said a word until the save came back with a
       * problem the person could not connect to the edge they had just drawn.
       * Checked here, the refusal names the rule while the edge is still the
       * obvious suspect.
       *
       * The rules are skipped when node ids are already broken: "which node is
       * the start" is meaningless while two nodes claim the same id, and piling
       * a second, wrong diagnosis on top of the first is worse than one. */
      const idsSound = !problems.some((problem) => problem.message.indexOf('duplicate node id') === 0);
      if (idsSound && nodes.length) {
        const incoming = new Map();
        nodes.forEach((node) => {
          if (typeof node.id === 'string' && node.id.length) incoming.set(node.id, 0);
        });
        edges.forEach((edge) => {
          if (incoming.has(edge.from) && incoming.has(edge.to)) {
            incoming.set(edge.to, incoming.get(edge.to) + 1);
          }
        });
        const roots = [];
        incoming.forEach((count, id) => {
          if (count === 0) roots.push(id);
        });
        if (roots.length === 0) {
          fail('every node has an incoming edge; one node must start the graph');
        } else if (roots.length > 1) {
          fail(
            roots.slice(0, -1).join(', ') + ' and ' + roots[roots.length - 1] + ' both have no incoming edge'
          );
        } else {
          const seen = new Set();
          const queue = [roots[0]];
          while (queue.length > 0) {
            const id = queue.shift();
            if (seen.has(id)) continue;
            seen.add(id);
            for (let i = 0; i < edges.length; i += 1) {
              if (edges[i].from === id && !seen.has(edges[i].to)) queue.push(edges[i].to);
            }
          }
          incoming.forEach((count, id) => {
            if (!seen.has(id)) fail('node "' + id + '" is unreachable from "' + roots[0] + '"', id);
          });
        }
      }
      return problems;
    }

    /**
     * The one node with no incoming edge, or null when the wiring proves none.
     *
     * This used to fall back to "the first node" whenever every node had an
     * incoming edge, which is exactly the shape a loop through the start
     * makes. The fallback kept the Start badge painted over a plan that cannot
     * run, so the one visual signal a person had was the one lying to them.
     * Nothing is a truthful answer: with no start, no card claims to be one.
     */
    function startNodeId(doc) {
      const nodes = doc && Array.isArray(doc.nodes) ? doc.nodes : [];
      const edges = doc && Array.isArray(doc.edges) ? doc.edges : [];
      const targets = new Set();
      for (let i = 0; i < edges.length; i += 1) {
        if (edges[i] && typeof edges[i].to === 'string') targets.add(edges[i].to);
      }
      for (let i = 0; i < nodes.length; i += 1) {
        if (nodes[i] && typeof nodes[i].id === 'string' && !targets.has(nodes[i].id)) return nodes[i].id;
      }
      return null;
    }

    /**
     * Where the plan finishes: every node with no outgoing edge.
     *
     * Derived the same way the start is, and for the same reason — an edge is
     * the only thing that can prove a step is last, so storing an "end" flag
     * would let the badge disagree with the wiring on screen. This returns a
     * SET because a plan may legitimately branch into several finishes, and a
     * `decide` with a `failure` edge out of it may have none at all; the caller
     * decides whether to draw one or several. A single node with no edges is
     * both the start and the finish, and is marked as such.
     */
    /* What the right-click menu offers, derived from what was pointed at: an
       empty spot asks "which kind of step goes here?", a step asks "what else
       could it be?". Pure, so the answers are checkable without a browser. */
    function ctxMenuItems(menu, t) {
      if (!menu) return [];
      const retyping = Boolean(menu.nodeId);
      return NODE_KINDS.map((kind) => ({
        key: (retyping ? 'kind-' : 'new-') + kind,
        label: t('nodeKind.' + kind),
        kind: kind,
        on: retyping && kind === menu.nodeKind
      }));
    }

    function endNodeIds(doc) {
      const nodes = doc && Array.isArray(doc.nodes) ? doc.nodes : [];
      const edges = doc && Array.isArray(doc.edges) ? doc.edges : [];
      const sources = new Set(edges.map((edge) => edge.from));
      const ids = new Set();
      for (let i = 0; i < nodes.length; i += 1) {
        if (!sources.has(nodes[i].id)) ids.add(nodes[i].id);
      }
      /* A graph whose every node has an outgoing edge is a cycle: the host
       * refuses to run it, but it must still paint, so fall back to the node
       * the start would have chosen rather than marking nothing. */
      if (!ids.size && nodes.length) ids.add(nodes[nodes.length - 1].id);
      return ids;
    }

    /** The edge kind a fresh connection should start with. */
    function defaultEdgeKind(doc, fromNode) {
      const outgoing = ((doc && doc.edges) || []).filter((edge) => edge.from === fromNode.id);
      if (fromNode.kind === 'decide') return 'option';
      const has = (kind) => outgoing.some((edge) => edge.kind === kind);
      if (!has('success')) return 'success';
      if (!has('failure')) return 'failure';
      if (!has('always')) return 'always';
      if (outgoing.filter((edge) => edge.kind === 'predicate').length < 8) return 'predicate';
      return 'always';
    }

    /* ------------------------------------------------------------------ */
    /* styles                                                             */
    /* ------------------------------------------------------------------ */

    const CSS = [
      /* Secondary and tertiary text, tuned for contrast rather than copied
         from a token.
         `--dsw-alias-label-caption` measures 2.13:1 on white and
         `--dsw-alias-label-tertiary` 3.71:1 — both under the 4.5:1 WCAG AA
         floor for their 9-12px size, and 3.71:1 is what every "Done",
         "Pending", revision count and empty-pane sentence was painted at.
         Those two tokens are meant for large or non-essential text in the
         host, so borrowing them for the smallest labels this plugin owns was
         the mistake.
         `color-mix` toward the primary label is the fix: one declaration that
         darkens in the light palette and lightens in the dark one, so it
         holds in both without a second rule, and the hue still belongs to the
         theme. 60% clears 4.84:1 on white and 6.70:1 on the dark layer, which
         leaves headroom for the surfaces below. */
      '.pg-root{position:absolute;inset:0;display:flex;flex-direction:column;color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.45;outline:none;background:var(--dsw-alias-bg-base);--pg-text-dim:color-mix(in srgb,var(--dsw-alias-label-tertiary) 60%,var(--dsw-alias-label-primary));--pg-text-dimmer:color-mix(in srgb,var(--dsw-alias-label-caption) 60%,var(--dsw-alias-label-primary))}',
      '.pg-bar{position:relative;display:flex;align-items:center;gap:8px;flex-wrap:nowrap;padding:8px 12px;border-bottom:0.5px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}',
      '.pg-bar-lead{display:flex;align-items:center;gap:6px;min-width:0}',
      '.pg-bar-meta{font-size:11px;color:var(--pg-text-dim);white-space:nowrap;',
      'overflow:hidden;text-overflow:ellipsis;max-width:44ch}',
      '.pg-group{display:flex;align-items:center;gap:4px}',
      '.pg-group--end{margin-left:auto}',
      '.pg-armed{display:flex;gap:4px;flex:none}',
      '.pg-zoomctl{display:flex;align-items:center;border:1px solid var(--dsw-alias-border-l2);',
      'border-radius:7px;overflow:hidden}',
      '.pg-zoomctl__step{width:22px;height:22px;display:inline-flex;align-items:center;',
      'justify-content:center;padding:0;border:0;background:transparent;cursor:pointer;',
      'color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1}',
      '.pg-zoomctl__step:hover{background:var(--dsw-alias-interactive-bg-hover);',
      'color:var(--dsw-alias-label-primary)}',
      /* The canvas is the first tab stop and every shortcut fires from here,
         so it has to say when it is holding the keyboard. It had no rule at
         all: measured with focus emulation on, the root held focus and painted
         nothing, while all eleven controls after it painted a ring. A person
         tabbing in had no way to tell the editor was listening — which is
         exactly the moment every shortcut becomes dead. Inset, because the
         root is the whole window and a ring outside it would be clipped. */
      '.pg-root:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);',
      'outline-offset:-2px}',
      '.pg-zoomctl__step:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);',
      'outline-offset:-2px}',
      '.pg-bar-title{font-weight:600;font-size:13px;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.pg-bar-gap{flex:1 1 auto;min-width:0}',
      '.pg-bar-meta>span+span::before{content:" · "}',
      /* The framing row: where the run starts and what it must produce.
       * It is plan-level, so it belongs to no node and lives above them. */
      '.pg-frame{display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding:5px 12px;',
      'border-bottom:0.5px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}',
      /* A label sits on the line it names, not in the middle of the sentence.
       * Measured at 390: the expected result wraps to two lines, and
       * `align-items:center` put its label at y=166 while the value started at
       * 156 — ten pixels down, beside the second line, reading as if it
       * belonged to it. Baseline alignment puts both labels on their first
       * line at every width (1280 is unchanged: 58 against 57). */
      '.pg-frame-field{display:flex;align-items:baseline;gap:6px;flex:1 1 0;min-width:0}',
      '.pg-frame-label{flex:none;font-size:11px;color:var(--pg-text-dim)}',
      /* On a phone the read line has ~340px and a goal is written as a
       * sentence, so it wraps. It used to be clamped to two lines, which was
       * honest only for goals that happened to fit in two: measured at 390
       * with a longer one, 90px of sentence was painted into a 36px box and
       * the remaining two thirds were simply gone, with no ellipsis and no
       * hover to fetch them. The goal is the one sentence this row exists to
       * show, so it takes the height it needs. */
      '.pg-frame-input{flex:1 1 auto;min-width:0;font:inherit;font-size:12px;line-height:18px;',
      'padding:2px 8px;border-radius:6px;border:1px solid transparent;background:transparent;',
      'color:var(--dsw-alias-label-primary);text-overflow:ellipsis}',
      '.pg-frame-input::placeholder{color:var(--dsw-alias-label-tertiary)}',
      '.pg-frame-input:hover{border-color:var(--dsw-alias-border-l2)}',
      /* Focus was a 1px border in the SAME token the resting state already
         resolves to, so tabbing into a field changed its box from 1px to 1px
         and the only visible difference was the faint background tint. Every
         button draws a 2px ring; a text field typed into for the first time is
         a better place to be obvious, not a worse one. */
      '.pg-frame-input:focus{outline:2px solid var(--dsw-alias-brand-primary);',
      'outline-offset:-1px;border-color:var(--dsw-alias-brand-primary);',
      'background:var(--dsw-alias-bg-base)}',
      /* Two outcomes share this line, so they cannot share one colour: a
       * refusal in the same grey as "Applied" reads as a change that
       * happened. The `--error` modifier was declared here from the start and
       * never once applied to an element. */
      /* The note takes a line of its own when it has one. It used to be
       * capped at 22ch and ellipsised, which was fine while it only ever
       * carried "Applied. Undo reverts it." — 25 characters. A refusal is
       * 80, so the one line a person has to read was the one line cut to
       * 35% of itself: measured at four widths, `Revision 4 is no longer
       * c...` was all 1280px, 1600px, 960px and 390px ever showed. */
      '.pg-frame-note{flex:1 1 100%;font-size:11px;color:var(--dsw-alias-label-tertiary);',
      'line-height:1.45;white-space:normal;overflow-wrap:anywhere}',
      '.pg-frame-note--error{color:var(--dsw-alias-state-error-primary)}',
      '.pg-frame-note--ok{color:var(--dsw-alias-state-success-primary)}',
      /* Both fields shared the row evenly, which is right for two headings and
       * wrong for two sentences of different length: `Expected result` carries
       * "The smoke run is green on the staged build and the run folder is
       * handed over with it" and got the same 552px as a 36-character start
       * line. Measured before: the long value showed 96% of itself at 1280,
       * 69% at 1024 and 57% at 390 — cut off at exactly the widths where a
       * person cannot scroll the field with a glance. Content-sized fields
       * give each sentence the width it needs; `max-width:100%` keeps a long
       * one from pushing the drafting button off the edge, and the row is
       * allowed to take a second line rather than the text its ellipsis.
       * Measured after: 100% at 1280, 1200 and 1152 (row still 39px), and
       * 100% at 1024 where the row becomes 73px instead of cutting to 69%. */
      '@supports (field-sizing: content){',
      '.pg-frame-field{flex:0 1 auto;min-width:0;max-width:100%}',
      '.pg-frame-input{field-sizing:content;min-width:12ch;max-width:100%}}',
      /* The drafting button is the row's last item, so the moment the row
       * wraps it landed alone against the left edge under two fields it has
       * nothing to do with. `margin-left:auto` spends the free space before it
       * instead: same place when the row fits, right-aligned when it does not.
       * Outside the @supports test above on purpose — a rule about margin has
       * no business behind a test about how wide a box may be. */
      '.pg-frame-draft{margin-left:auto}',
      /* The review bar. Amber, not red: nothing is wrong, a person simply has
         not answered yet. It sits above the framing row so a plan in review
         says so before it shows its fields. */
      '.pg-review{display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding:6px 12px;',
      'border-bottom:1px solid var(--dsw-alias-border-l1);',
      'background:var(--dsw-alias-bg-layer-2)}',
      '.pg-review-text{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1 1 auto}',
      '.pg-review-title{font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.pg-review-pending{font-size:11px;color:var(--pg-text-dim)}',
      /* The box had only a placeholder, and a placeholder is gone the moment
         the first character arrives: the question stayed where nobody could
         read it. It is a visible label now, on the same row as the box it
         names. */
      '.pg-review-ask{flex:none;font-size:11px;color:var(--pg-text-dim);white-space:nowrap}',
      '.pg-review-input{flex:0 1 340px;min-width:0;height:26px;padding:0 9px;',
      'font:inherit;font-size:12px;color:var(--dsw-alias-label-primary);',
      'background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);',
      'border-radius:7px;outline:none}',
      '.pg-review-input:focus{outline:2px solid var(--dsw-alias-brand-primary);',
      'outline-offset:-1px;border-color:var(--dsw-alias-brand-primary)}',
      '.pg-review-input::placeholder{color:var(--dsw-alias-label-caption)}',
      '.pg-review-input:hover{border-color:var(--dsw-alias-border-l3)}',
      '.pg-review-input:focus{border-color:var(--dsw-alias-brand-primary)}',
      '.pg-review-actions{display:flex;align-items:center;gap:6px;flex:none;margin-left:auto}',
      '.pg-chip{display:inline-flex;align-items:center;gap:4px;padding:1px 8px;border-radius:5px;font-size:11px;line-height:18px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);white-space:nowrap}',
      /* The warn token is a fill, not a text colour: measured raw on the bar it
         came out 2.15:1 on white. Mixed 60% toward the primary label, the same
         way --pg-text-dim and the Start/Finish badges already are, it reads
         4.95:1 in the light palette and 9.68:1 in the dark one. */
      '.pg-bar-mode--advisory{color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 60%,var(--dsw-alias-label-primary))}',
      '.pg-chip--running{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}',
      /* The same colour on purpose: a gate is not a failure state, it is the
         run's own colour and it is asking for a person. */
      '.pg-chip--waiting{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}',
      /* The same fix the overlay's chips carry: these three statuses are reaches
         of a real run, and none of them is in any demo route, so the contrast
         group never measured them. Raw, `blocked` was 2.15:1 on the bar's light
         surface and `completed` 2.28:1; `failed` was 4.5:1 on white and 4.24:1
         on the dark canvas, under the floor. Mixed at 60 percent they read 4.95,
         5.18 and 8.94:1 light, 8.59, 8.19 and 6.61:1 dark. */
      '.pg-chip--blocked{color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 60%,var(--dsw-alias-label-primary));border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 60%,var(--dsw-alias-label-primary))}',
      '.pg-chip--failed{color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 60%,var(--dsw-alias-label-primary));border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 60%,var(--dsw-alias-label-primary))}',
      '.pg-chip--completed{color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 60%,var(--dsw-alias-label-primary));border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 60%,var(--dsw-alias-label-primary))}',
      '.pg-meta{font-size:11px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}',
      '.pg-btn{appearance:none;font:inherit;font-size:12px;line-height:20px;padding:3px 10px;border-radius:6px;border:0.5px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary);cursor:pointer;white-space:nowrap}',
      '.pg-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.pg-btn:active{background:var(--dsw-alias-interactive-bg-active)}',
      '.pg-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.pg-btn[disabled],.pg-btn[aria-disabled="true"]{opacity:0.45;cursor:default}',
      '.pg-btn--primary{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}',
      /* A primary that cannot be pressed kept its brand fill under a 45% veil,
       * which read as "the loud one" while being the one thing on the row that
       * did nothing. Waiting is a ghost, not a dimmed promise. */
      '.pg-btn--primary[disabled]{background:transparent;border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary)}',
      /* The drafting helper is the only bordered box in a row of two
         invisible inputs, so it drew the eye first and the fields it
         drafts from second. Measured in the row: 131x28 of solid border
         beside 524px and 473px of transparent input. It is a helper,
         not the row's action, so it loses the box and keeps the press.
         This has to sit AFTER `.pg-btn`, not before it: both selectors
         are one class, so source order decides, and the first draft put
         it 33 lines too high — measured, the border was still
         `rgba(0,0,0,0.1)` and the label still `rgb(15,17,21)`. */
      '.pg-frame-draft{border-color:transparent;color:var(--pg-text-dim);background:transparent}',
      '.pg-frame-draft:hover{border-color:var(--dsw-alias-border-l2);',
      'color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}',
      '.pg-btn--icon{padding:3px 7px}',
      '.pg-btn.is-on{background:var(--dsw-alias-interactive-bg-hover);border-color:var(--dsw-alias-border-l3)}',
      /* The second press of a destructive control: it stops looking like a
       * button you pressed and starts looking like the thing that will happen. */
      '.pg-btn--danger{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary);padding:3px 9px}',
      /* The overflow menu. Absolute so it drops over the canvas instead of
         pushing the toolbar taller, and capped so a zoomed-in window cannot
         push it off screen. */
      '.pg-menu{position:absolute;right:12px;top:calc(100% - 2px);z-index:20;display:flex;flex-direction:column;min-width:196px;max-height:70vh;overflow:auto;padding:4px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 8px 24px rgba(0,0,0,0.16)}',
      '.pg-menu-item{appearance:none;font:inherit;font-size:12px;line-height:22px;padding:3px 8px;border-radius:5px;border:none;background:transparent;color:var(--dsw-alias-label-primary);cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:12px;text-align:left}',
      '.pg-menu-item:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.pg-menu-item:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-1px}',
      '.pg-menu-item[disabled]{opacity:0.45;cursor:default}',
      '.pg-menu-key{font-size:10px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}',
      '.pg-menu-sep{height:1px;margin:4px 2px;background:var(--dsw-alias-border-l1)}',
      '.pg-menu-row{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:3px 6px}',
      '.pg-menu-step{width:24px;height:24px;display:inline-flex;align-items:center;justify-content:center;appearance:none;font:inherit;font-size:13px;line-height:1;border-radius:5px;border:0.5px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary);cursor:pointer}',
      '.pg-menu-step:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.pg-menu-step:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.pg-menu-zoom{font-size:11px;color:var(--dsw-alias-label-caption);min-width:34px;text-align:center}',
      '@media (max-width:560px){.pg-menu-row{display:none}}',
      '.pg-banner{display:flex;align-items:flex-start;gap:8px;padding:6px 12px;font-size:12px;border-bottom:0.5px solid var(--dsw-alias-border-l1)}',
      '.pg-banner--error{color:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-bg-layer-1)}',
      /* A success banner is the same shape in the palette's ordinary
       * label colour. It exists because `approve` and `reject` used to
       * discard the host's own sentence and repaint nothing at all, which
       * left the review bar sitting over a graph the host had already
       * accepted. */
      '.pg-banner--ok{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1)}',
      '.pg-banner--wait{border-color:var(--dsw-alias-state-warn-primary);background:var(--dsw-alias-bg-layer-2)}',
      /* One row of the ladder above the canvas and below the context menu
       * (z-index 30), so a right-click still opens over a notice. */
      '.pg-notices{position:absolute;top:0;left:0;right:0;z-index:10;display:grid;max-height:60%;overflow:auto}',
      '.pg-banner-close{flex:none;margin-left:auto;width:24px;height:24px;display:inline-flex;align-items:center;justify-content:center;padding:0;border:0;border-radius:4px;background:transparent;cursor:pointer;color:var(--pg-text-dim);font-size:14px;line-height:1}',
      '.pg-banner-close:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.pg-banner-close:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.pg-banner-list{margin:4px 0 0;padding-left:16px;color:var(--dsw-alias-label-secondary)}',
      '.pg-banner-jump{appearance:none;font:inherit;font-size:12px;line-height:1.45;padding:0;border:0;background:transparent;color:var(--dsw-alias-brand-primary);cursor:pointer;text-align:left;text-decoration:underline;text-underline-offset:2px}',
      '.pg-banner-jump:hover{text-decoration-thickness:2px}',
      '.pg-banner-jump:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;border-radius:2px}',
      '.pg-body{flex:1 1 auto;display:flex;min-height:0}',
      '.pg-viewport{position:relative;flex:1 1 auto;min-width:0;overflow:hidden;background:var(--dsw-alias-bg-base);touch-action:none;cursor:default}',
      /* The right-click menu: built where the pointer is, so a person points
         at the place a step belongs instead of dropping one in the middle and
         dragging it somewhere. Absolute inside the viewport for that reason. */
      '.pg-ctx{position:absolute;z-index:30;display:flex;flex-direction:column;gap:1px;min-width:168px;padding:4px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 8px 24px rgba(0,0,0,0.16)}',
      '.pg-ctx-head{font-size:10px;letter-spacing:0.04em;text-transform:uppercase;color:var(--dsw-alias-label-caption);padding:2px 8px 4px}',
      '.pg-ctx-item{appearance:none;font:inherit;font-size:12px;line-height:22px;padding:3px 8px;border-radius:5px;border:none;background:transparent;color:var(--dsw-alias-label-primary);cursor:pointer;display:flex;align-items:center;gap:8px;text-align:left}',
      '.pg-ctx-item:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.pg-ctx-item:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-1px}',
      '.pg-ctx-item.is-on{background:var(--dsw-alias-interactive-bg-active)}',
      '.pg-ctx-mark{width:5px;height:5px;border-radius:50%;flex:none;background:var(--pg-kind-mark,var(--dsw-alias-label-caption))}',
      '.pg-ctx-item .pg-ctx-mark--task{background:transparent;border:1px solid var(--dsw-alias-label-caption)}',
      '.pg-ctx-check{margin-left:auto;font-size:11px;color:var(--dsw-alias-label-tertiary)}',
      '.pg-ctx-sep{height:1px;margin:4px 2px;background:var(--dsw-alias-border-l1)}',
      '.pg-viewport.is-panning{cursor:grabbing}',
      '.pg-grid{position:absolute;inset:0;pointer-events:none}',
      '.pg-edges{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible}',
      /* Above `.pg-world` in paint order: a label the reader cannot see is not
         a label. Sits after it in the DOM (see the render tree) and takes no
         pointer events, so grabbing a card under a plate still works. */
      '.pg-edge-labels{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible}',
      '.pg-edge-line{fill:none;stroke:var(--dsw-alias-border-l2);stroke-width:1.5}',
      '.pg-edge-arrow{fill:var(--dsw-alias-border-l2);stroke:none}',
      /* The hit band is in screen pixels, not world units. Measured with
         `elementFromPoint`: the 14px stroke was 14 *world* px, so the band a
         press could land in was 9px at the default zoom and 7px after two
         presses of `-` -- a wire you had to aim at within 3px, and needing
         more aim the further out you looked. `non-scaling-stroke` keeps the
         band at 14 screen px at every zoom, which is what the number was
         always meant to say. */
      '.pg-edge-hit{fill:none;stroke:transparent;stroke-width:14;vector-effect:non-scaling-stroke;pointer-events:stroke;cursor:pointer}',
      '.pg-edge--taken .pg-edge-line{stroke:var(--dsw-alias-brand-primary);stroke-width:2}',
      '.pg-edge--taken .pg-edge-arrow{fill:var(--dsw-alias-brand-primary)}',
      '.pg-edge--failed .pg-edge-line{stroke:var(--dsw-alias-state-error-primary);stroke-width:2;stroke-dasharray:5 3}',
      '.pg-edge--failed .pg-edge-arrow{fill:var(--dsw-alias-state-error-primary)}',
      '.pg-edge--candidate .pg-edge-line{stroke:var(--dsw-alias-state-warn-primary);stroke-width:2;stroke-dasharray:2 3}',
      '.pg-edge--candidate .pg-edge-arrow{fill:var(--dsw-alias-state-warn-primary)}',
      '.pg-edge--selected .pg-edge-line{stroke:var(--dsw-alias-button-info-fill);stroke-width:2.5}',
      '.pg-edge--selected .pg-edge-arrow{fill:var(--dsw-alias-button-info-fill)}',
      '.pg-edge--draft .pg-edge-line{stroke:var(--dsw-alias-brand-primary);stroke-width:1.75;stroke-dasharray:6 4}',
      '.pg-edge-label{font-size:11px;text-anchor:middle;dominant-baseline:middle;pointer-events:none;fill:var(--dsw-alias-label-secondary)}',
      '.pg-edge-label-bg{fill:var(--dsw-alias-bg-base);stroke:var(--dsw-alias-border-l1);stroke-width:0.5}',
      '.pg-world{position:absolute;inset:0;transform-origin:0 0;pointer-events:none}',
      /* The card paints NOTHING. Every silhouette lives on the `::before` layer
       * behind the text, because `clip-path` cuts an element's whole box: its
       * glyphs and its absolutely positioned port dots included. A cut card
       * loses letters at the slanted edges and the out-port outside the clip
       * cannot be grabbed, so the cut belongs on a layer nothing sits inside. */
      '.pg-node{position:absolute;box-sizing:border-box;pointer-events:auto;isolation:isolate;--pg-ring:var(--dsw-alias-border-l2);--pg-kind-mark:var(--pg-text-dimmer);border-radius:10px;background:transparent;padding:8px 10px;display:flex;flex-direction:column;gap:2px;cursor:grab;user-select:none}',
      '.pg-node::before{content:"";position:absolute;inset:0;z-index:-1;box-sizing:border-box;pointer-events:none;border:1px solid var(--pg-ring);border-radius:inherit;background:var(--dsw-alias-bg-layer-1)}',
      '.pg-node:hover{--pg-ring:var(--dsw-alias-border-l3)}',
      '.pg-node.is-selected::before{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.pg-node--current{--pg-ring:var(--dsw-alias-brand-primary)}',
      '.pg-node--current::before{outline:1px solid var(--dsw-alias-brand-primary);outline-offset:-1px}',
      '.pg-node--kind-decide.pg-node--current::before,.pg-node--kind-delegate.pg-node--current::before{outline:0}',
      '.pg-node--done{--pg-ring:var(--dsw-alias-state-success-primary)}',
      '.pg-node--failed{--pg-ring:var(--dsw-alias-state-error-primary)}',
      '.pg-node--failed::before{border-style:dashed}',
      '.pg-node--skipped{--pg-ring:var(--dsw-alias-label-caption)}',
      '.pg-node--skipped::before{border-style:dashed}',
      '.pg-node--kind-task{border-radius:8px}',
      /* A check is a predefined process in a flowchart: side bars on a plain box. */
      '.pg-node--kind-check{--pg-kind-mark:var(--dsw-alias-label-secondary);border-radius:3px}',
      '.pg-node--kind-check::before{border-left-width:3px;border-right-width:3px;border-left-style:double;border-right-style:double}',
      /* A decision and a delegate keep the ordinary card. Their shape used to be
       * a clipped diamond and parallelogram; both were removed because a cut
       * silhouette costs text, ports and outline, and buys a distinction the
       * kind chip already states in words. The chip's dot is the glanceable
       * part: amber where the path forks, blue where work leaves this graph. */
      '.pg-node--kind-decide{--pg-kind-mark:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 60%,var(--dsw-alias-label-primary))}',
      '.pg-node--kind-delegate{--pg-kind-mark:color-mix(in srgb,var(--dsw-alias-button-info-fill) 60%,var(--dsw-alias-label-primary))}',
      /* A human gate is a terminal in a flowchart: it stops the line. */
      '.pg-node--kind-human{--pg-kind-mark:var(--dsw-alias-brand-primary);border-radius:42px;padding:8px 20px}',
      '.pg-node-head{display:flex;align-items:center;gap:6px;min-width:0}',
      '.pg-node-start{font-size:10px;line-height:15px;padding:0 5px;border-radius:4px;border:1px solid var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary);flex:none;white-space:nowrap}',
      /* The finish is stated in words for the same reason the start is: the
       * shape of a node already means its KIND (task/check/decide/…), so a
       * second meaning for shape would be ambiguous. A solid badge where the
       * start is outlined, because "done" is the stronger statement. */
      /* Both badges are fixed-size chips; the id is the only thing in this row
         allowed to shrink, and it truncates with an ellipsis when it must.
         Without `flex:none` on the chips the row squeezed the id instead and a
         long id overhung the card. */
      '.pg-node-end{font-size:10px;line-height:15px;padding:0 5px;border-radius:4px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-success-primary) 60%,var(--dsw-alias-label-primary));color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 60%,var(--dsw-alias-label-primary));flex:none;white-space:nowrap}',
      '.pg-node-start.pg-node-end{background:var(--dsw-alias-bg-layer-1);border-color:var(--dsw-alias-border-l3);color:var(--dsw-alias-label-secondary)}',
      /* Every kind answers "which one is this" in colour as well as in words,
         because a plan is scanned before it is read. The chip carries it: dot
         and label both take the kind's colour, so one colour can be followed
         down a column to see where the plan forks, hands off, or stops.
         Deliberately NOT a state colour: the ring already speaks for state,
         and a green chip on a pending step would read as "done". */
      '.pg-node-kind{display:inline-flex;align-items:center;gap:4px;font-size:10px;color:var(--pg-kind-mark);border:1px solid var(--pg-kind-mark);border-radius:4px;padding:0 5px;line-height:15px;white-space:nowrap}',
      '.pg-node-kind::before{content:"";width:5px;height:5px;border-radius:50%;flex:none;background:var(--pg-kind-mark)}',
      '.pg-node--kind-task .pg-node-kind::before{background:transparent;border:1px solid var(--pg-kind-mark)}',
      '.pg-node-id{margin-left:auto;font-size:9px;line-height:1;color:var(--pg-text-dimmer);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:0 1 auto}',
      /* Neither the title nor the chips may shrink. They used to be flexible
       * children of a fixed-height column, so a title that needed two lines was
       * given one line's worth of box and painted its second line over the
       * chips below it. The card is sized to fit them now, so they hold their
       * height and the foot (margin-top:auto) absorbs the slack instead. */
      '.pg-node-title{flex:0 0 auto;font-size:13px;font-weight:600;line-height:1.3;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}',
      /* Two rows of chips at most. A decision carries up to three options and they
       * wrap, so the box is sized for the wrapped case; capping it keeps a long
       * option from pushing the foot out of the card. */
      '.pg-node-branches{flex:0 0 auto;display:flex;flex-wrap:wrap;gap:3px;overflow:hidden;max-height:37px}',
      '.pg-branch{font-size:10px;line-height:15px;padding:0 6px;border-radius:4px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.pg-node-foot{margin-top:auto;display:flex;align-items:center;gap:5px;font-size:10px;color:var(--pg-text-dim)}',
      '.pg-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-border-l3);flex:none}',
      '.pg-node--current .pg-dot{background:var(--dsw-alias-brand-primary)}',
      '.pg-node--done .pg-dot{background:var(--dsw-alias-state-success-primary)}',
      '.pg-node--failed .pg-dot{background:var(--dsw-alias-state-error-primary)}',
      '.pg-port{position:absolute;width:12px;height:12px;border-radius:50%;border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-base)}',
      /* The dot is 12 world px and drew 9px of screen at the default zoom,
         which is smaller than the handle it stands for. This ring is the
         VISIBLE part of the handle: 16px of screen, written divided by the
         zoom so it does not shrink with the world. It is not the grab area --
         `::before` below is a 24px disc a pointer can find -- it is what makes
         the port look pressable. The price of either is that the outer edge of
         a card now starts a wire instead of a card drag, on the side where the
         handle is drawn, which is the side a person aims at anyway. */
      '.pg-port--out::after{content:"";position:absolute;left:50%;top:50%;width:calc(16px / var(--pg-scale, 1));height:calc(16px / var(--pg-scale, 1));transform:translate(-50%,-50%);border-radius:50%}',
      /* The dot is 12px because a 24px dot reads as a balloon on a 189px
       * card, but 12px is half the 24px a pointer target needs on a trackpad,
       * let alone a finger. The hit area is a transparent disc under the dot:
       * nothing moves, nothing grows, and a press that lands beside the dot
       * still starts the wire. `::after` above is the visual ring; this is the
       * part a pointer can actually find. Divided by `--pg-scale` because the
       * port sits inside the zoomed world: a fixed 24px here measured 17px on
       * screen at the default zoom (12 * 0.75), which is how the band came out
       * one pixel short of the floor the driver asserts. */
      '.pg-port--out::before{content:"";position:absolute;left:50%;top:50%;width:calc(24px / var(--pg-scale, 1));height:calc(24px / var(--pg-scale, 1));transform:translate(-50%,-50%);border-radius:50%}',
      '.pg-port--out{right:-7px;top:50%;margin-top:-6px;cursor:crosshair}',
      '.pg-port--out:hover{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-brand-primary)}',
      '.pg-port--in{left:-7px;top:50%;margin-top:-6px;pointer-events:none}',
      '.pg-warn{position:absolute;top:-6px;right:-6px;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-state-warn-primary);color:var(--dsw-alias-bg-base);font-size:10px;line-height:14px;text-align:center;font-weight:700}',
      '.pg-marquee{position:absolute;border:1px solid var(--dsw-alias-brand-primary);background:var(--dsw-alias-interactive-bg-hover);pointer-events:none;border-radius:2px}',
      '.pg-empty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-secondary);font-size:13px;pointer-events:none;text-align:center;padding:24px}',
      /* The empty canvas is the one screen with nothing to click, so its one
         button has to take pointer events while the overlay underneath must not
         eat a drag that starts in the middle of the board. */
      '.pg-empty-inner{display:flex;flex-direction:column;align-items:center;gap:10px;pointer-events:auto;max-width:340px}',
      '.pg-empty-inner span{line-height:1.5}',
      /* The overflow hint. Bottom-LEFT deliberately: the legend owns the
       * bottom-right corner, and two floating chips in one corner is a
       * collision waiting for the first small window. */
      '.pg-clipped{position:absolute;left:12px;bottom:10px;display:inline-flex;align-items:center;gap:6px;',
      'height:24px;padding:0 9px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:6px;',
      'background:var(--dsw-alias-bg-layer-1);color:var(--pg-text-dim);font-size:11px;',
      'cursor:pointer;white-space:nowrap}',
      '.pg-clipped:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}',
      '.pg-clipped:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      /* On a narrow window the legend grows to most of the canvas width, and the
       * two chips met in the middle: measured at 390px they overlapped by
       * 2169px². Rather than shrink either one, the hint moves to the top-left,
       * which the fit leaves empty (cards start at the 56px padding). */
      '@media (max-width:560px){.pg-clipped{top:8px;bottom:auto}}',
      '.pg-legend{position:absolute;right:12px;bottom:10px;border:0.5px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);border-radius:8px;padding:6px 8px;font-size:11px;color:var(--dsw-alias-label-secondary);max-width:240px}',
      '.pg-legend-head{display:flex;align-items:center;gap:2px}',
      '.pg-legend-title{font-weight:600;color:var(--dsw-alias-label-primary);font-size:11px}',
      '.pg-legend-grip{cursor:grab;user-select:none;touch-action:none;padding:0 2px 0 0;',
      'border:0;background:transparent;font:inherit;font-weight:600;color:inherit;text-align:left;',
      'min-height:24px}',
      '.pg-legend-grip:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover);border-radius:4px}',
      '.pg-legend-grip:active{cursor:grabbing}',
      '.pg-legend-grip:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      /* The fold and the close sit at the far right of the head, not beside the
       * word: measured, they ended at x=774 in a panel whose right edge is
       * x=888, so 114px of empty space pushed them into the middle where they
       * read as part of the title. Both move together, so the 26px between
       * their centres is unchanged. */
      '.pg-legend-toggle{flex:none;width:24px;height:24px;display:inline-flex;align-items:center;',
      'justify-content:center;margin-left:auto;padding:0;border:0;border-radius:4px;background:transparent;',
      'cursor:pointer;color:var(--pg-text-dim);font-size:12px;line-height:1}',
      '.pg-legend-toggle:hover{background:var(--dsw-alias-interactive-bg-hover);',
      'color:var(--dsw-alias-label-primary)}',
      '.pg-legend-toggle:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.pg-legend-tab{position:absolute;right:12px;bottom:10px;height:24px;padding:0 9px;',
      'border:0.5px solid var(--dsw-alias-border-l2);border-radius:6px;cursor:pointer;',
      'background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-tertiary);font-size:11px}',
      '.pg-legend-tab:hover{color:var(--dsw-alias-label-primary);',
      'background:var(--dsw-alias-interactive-bg-hover)}',
      '.pg-legend-tab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.pg-legend-rows{display:grid;grid-template-columns:auto 1fr;gap:3px 8px;margin-top:4px}',
      '.pg-legend-swatch{width:14px;height:10px;border-radius:2px;border:1px solid var(--dsw-alias-border-l2);align-self:center}',
      '.pg-legend-swatch--current{border-color:var(--dsw-alias-brand-primary)}',
      '.pg-legend-swatch--done{border-color:var(--dsw-alias-state-success-primary)}',
      '.pg-legend-swatch--failed{border-color:var(--dsw-alias-state-error-primary);border-style:dashed}',
      '.pg-legend-swatch--skipped{border-style:dashed;border-color:var(--dsw-alias-label-caption)}',
      '.pg-legend-swatch--taken{border:none;height:2px;background:var(--dsw-alias-brand-primary)}',
      '.pg-legend-swatch--untaken{border:none;height:2px;background:var(--dsw-alias-border-l2)}',
      '.pg-legend-swatch--edgefailed{border:none;height:2px;background:repeating-linear-gradient(90deg,var(--dsw-alias-state-error-primary) 0 3px,transparent 3px 6px)}',
      '.pg-legend-foot{margin-top:6px;color:var(--pg-text-dimmer);line-height:1.35}',
      '.pg-legend-keys{margin-top:5px;padding-top:5px;border-top:0.5px solid var(--dsw-alias-border-l1);'
        + 'color:var(--pg-text-dim);line-height:1.5;display:flex;flex-wrap:wrap;gap:3px 6px}',
      /* One chip per pair, so a line break can only fall between pairs. The
       * string used to be a single text node in a 240px panel, and it wrapped
       * inside one: "+ −" ended a line and "zoom" began the next. */
      '.pg-legend-key{font-family:inherit;white-space:nowrap}',
      '.pg-legend-key:not(:last-child)::after{content:" ·";color:var(--pg-text-dimmer)}',
      '.pg-side{flex:none;width:336px;border-left:0.5px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);overflow:auto}',
      '.pg-side-empty{padding:16px;color:var(--dsw-alias-label-tertiary);font-size:12px}',
      /* Narrow windows. Nothing here was responsive: the side pane was a hard
       * 336px and the canvas took whatever was left, so the fit bottomed out at
       * its 55% legibility floor and the tail of a long plan sat behind the
       * pane. Measured on the same seven-card plan: 1600px showed all of it,
       * 1440px hid one card, 1280px two, 1024px four, and at 390px the pane
       * filled the dialog and the viewport measured 0px wide. Two answers, in
       * this order: give the canvas back some of the pane's width, then, when
       * there is no width left to give, stack the pane under the canvas. */
      '@media (max-width:1380px){.pg-side{width:300px}}',
      '@media (max-width:1100px){.pg-side{width:264px}}',
      '@media (max-width:960px){',
      '.pg-body{flex-direction:column}',
      /* Stacked, the pane is where you work, so it gets more of the height than
       * the picture above it. At 44% the sheet was 169px of a 434px pane on a
       * 700px window: measured, the instruction box and every control below it
       * sat under the fold, so the pane opened on its own title and nothing to
       * press. 60% (capped at 420px) brings the box into view and still leaves
       * the canvas 120px or more. */
      /* The last field shares its line with the one button left in the row.
       * The reserve that was meant to do that had been sized for the 51px
       * `Close` and was still `calc(100% - 62px)` when the read line's button
       * became a 69px `Edit goal`: 698 + 8 + 69 = 775 inside a 736px row, so
       * the row wrapped anyway and measured 95px at 760 and 960 with the
       * button alone on a third line. The read line's value is a `<span>` that
       * can take a zero basis and let flexbox subtract the button; the edit
       * row's inputs are sized by their own content (`field-sizing`) and keep
       * the reserve that already fits a 51px button — a zero basis took that
       * box from 100% of its sentence to 92% at 760. Measured after: 67px at
       * 760 and 960 on the read line, 73px and full-width inputs on the edit
       * row, 39px from 1024 up on both.
       * Below 560 the sentence is the point: sharing takes a line off the goal
       * (the value wraps to three for a 93px row at 390 against two for 113px)
       * and saves nothing at 360, so the button keeps its own line there. */
      /* Both fields are edits now, so the second one shares the row instead
       * of sitting beside a button that is no longer there. */
      /* A basis, not zero: at 390 the second field asked for the remainder and
       * got 176px, so its input drew 96px of a sentence — because `Done` sits
       * on the same line and takes its width first. With a 240px basis the
       * field shares the line while a field's width is there to share, and
       * wraps to its own line when it is not. */
      '.pg-frame-field:last-of-type{flex:1 1 240px}',
      '.pg-frame>.pg-btn{margin-left:auto}',
      /* The cap was a fraction of the body, so the pane could land a few dozen
       * pixels short of its own content and turn into a scrolling column: at
       * 900x860 it measured 382px for 408px of step, with the connect picker
       * cut in half at the fold. The cap now says what it means — the canvas
       * keeps 200px, the pane takes the rest up to 420 — so the pane either
       * fits its step or the canvas keeps a floor worth having. Below 620px of
       * body the old fraction is the tighter bound and still wins. */
      '.pg-side{flex:0 0 auto;width:auto;max-height:min(calc(100% - 200px),420px);border-left:0;',
      'border-top:0.5px solid var(--dsw-alias-border-l1)}',
      '.pg-frame{flex-wrap:wrap}',
      /* The two fields shared the row equally, so a narrow window divided the
       * little width there was between them and the button kept all of its
       * label. Measured at 390px: each field got 107px, the start input 79px
       * (14% of the value it holds) and the expected-result input 28px — one
       * and a half characters of the sentence that says what the run must
       * produce, beside a 131px "Draft start and result". At 760px it was
       * still 38%. Below 960px there is no width left to share, so each field
       * takes the whole row and the label stops costing three quarters of it. */
      '.pg-frame-field{flex:1 1 100%}',
      '.pg-legend{max-width:200px}',
      '}',
      /* Below 560px there is no room for a full title and a provenance line,
       * and the bar used to wrap wherever the next item did not fit — always
       * the last one. Measured at 449 it was 81px with `Refresh` alone on the
       * second row, and at 390 selecting a step added `Delete` and pushed it
       * there again. A row holding one button costs 36px of canvas and reads
       * as a mistake, so on a phone the groups dissolve, the revision steps
       * out, and the title gives ground (keeping its full name in `title`)
       * before any button wraps alone. */
      /* Measured across routes: with a step selected the row holds everything at
       * 386px, but a running plan's status chip is wider than the review chip and
       * wrapped the row at 400 and 420 while the review route stayed on one line.
       * A fixed breakpoint cannot know how wide a chip it is not drawing will be,
       * so below 560 the bar stops wrapping at all and the actions keep their
       * width. The plan name is the part that gives ground -- but it used to go
       * first, and `title` is not a touch affordance, which this file says two
       * rules above. Measured at 390 in the state that most needs a name, a run
       * waiting on a human gate, `.pg-bar-title` was 15x19 against 145px of
       * content: one character and an ellipsis. Two things were taking the room:
       * the spacer, which is decorative and had a share of the free space, and
       * the saved/unsaved line, a fact the `Save` button already carries by
       * existing. The spacer no longer grows, the name takes what is going, and
       * the save state leaves the screen with the other things a phone reads
       * elsewhere. Measured after: 390 blocked 72px, 390 review the whole 145px,
       * 449 blocked 131px, and 1280 unchanged. */
      '@media (max-width:560px){',
      '.pg-group,.pg-group--end{display:contents}',
      '.pg-frame-field,.pg-frame-field:last-of-type{flex:1 1 100%}',
      '.pg-bar-rev{display:none}',
      '.pg-bar-lead{min-width:0;flex:1 1 0}',
      '.pg-bar-meta{display:none}',
      '.pg-bar-gap{display:none}',
      /* The spacer between the name and the actions exists to push the two
       * groups apart when there is room to push them apart. On a phone there
       * is no room, and the span still took a share of the free space: at 360
       * it painted 80px while the name was cut from 145 to 80, so the bar was
       * spending more width on an empty element than on the plan it names.
       * Measured after it left: 360 the whole 145px, 390 unchanged. */
      '.pg-bar-title{max-width:none;flex:0 1 auto;min-width:0}',
      /* The waiting chip is a pointer affordance twice over: its `title` names
       * the step, which no touch screen shows, and its words repeat what the
       * primary beside it already says (`Continue the run`). Measured after it
       * shipped, it also did not fit: at 360 the chip painted 18..111 and the
       * action group started at 72, at 390 the same 18..111 against 86 — the
       * badge sat on top of `Add step`. At 449 the lead had 72px for a 93px
       * chip, so the collision begins below 415, which a breakpoint cannot
       * express. Below 560 the chip leaves the screen with the other things a
       * phone cannot press. */
      '.pg-bar-lead .pg-chip{display:none}',
      /* The one state this row cannot hold. The discard question brings a
       * `Cancel` and a 166px `Discard changes and reload` beside `Save` and
       * `Refresh`; measured at 390 the row reached 563px against a 390px
       * viewport, so the question and its own answer sat off screen. It is
       * transient, so it takes a second row instead of a press nobody can
       * reach. */
      '.pg-bar:has([data-pg="refresh-confirm"]){flex-wrap:wrap}',
      /* At 360 the four actions plus the mode and save state are 379px wide
       * against a 360px screen, so one row cannot hold them. The row wraps
       * there instead of scrolling sideways, where the last 19px of `Save` sat
       * outside the window. */
      '@media (max-width:360px){.pg-bar{flex-wrap:wrap}}',
      /* Measured at 390 with a step added: the row reached 393px against a
       * 390px viewport, and the page scrolled sideways by 3px. The revision is
       * the first fact to give ground -- the review band prints the same number
       * and the save state beside it is the one a person acts on. */
      '.pg-bar{gap:6px;padding-left:10px;padding-right:10px}',
      '.pg-bar-rev{display:none}',
      '}',
      /* At 360 the one-row check pins the bar at 45px and the name keeps what
       * is left of it. One pixel wider and the name can take the free space
       * back: same mechanism, the floor is the narrowest phone this project
       * measures. */
      '@media (min-width:361px) and (max-width:560px){.pg-bar-lead{flex:1 1 auto}}',
      /* No keyboard, no key line. Measured at 560, 449, 390 and 360: the folded
       * panel was 218x82 because it was carrying a 200px paragraph of chords,
       * 44px of height and 135px of width over a canvas that is 341px tall at
       * 360. The panel is an 83x38 pill below 560 and unchanged at 1280, and
       * the swatch rows still open from it: what a touch screen can use is
       * kept, and what it cannot press goes.
       *
       * The overflow menu had the same leak: its four rows carried a column of
       * chords (Ctrl+Z, Ctrl+Shift+Z, 0, L) 206px wide on a phone that has no
       * key to press, and round 38 measured them still printed at 390. The
       * rule is one selector list because the reason is one reason. The item
       * labels stay, and `aria-keyshortcuts` still names each key to a screen
       * reader on a device that has one. */
      /* On a phone the panel is a pill and there is no keyboard: the chords
       * and the drag sentence are both prose about input devices the screen
       * does not have, so both leave rather than turning the pill into a
       * paragraph. The swatch rows still open from it. */
      '@media (max-width:560px){.pg-legend-keys,.pg-legend-foot,.pg-menu-key{display:none}}',
      /* A finger is not a pointer. Measured at 390x844 every control on this
       * surface rendered 28px tall and the two icon buttons 24px: 7mm and 6mm
       * of glass for a thumb that needs 9. 420 is a phone, not every narrow
       * window: at 449x700 a 36px button costs the pane 22px of body and the
       * canvas its floor. */
      /* The chrome only: the pane's foot carries a `.pg-btn` too, and it already
       * sits at its max-height with the canvas on its floor. The icon buttons took
       * their width from their padding and measured 26px, and the off-screen hint
       * 24px tall, so the query catches both. */
      '@media (max-width:420px){.pg-bar .pg-btn,.pg-review .pg-btn{min-height:36px;min-width:36px}.pg-clipped{min-height:32px}.pg-legend-toggle{width:32px;height:32px}',
      '.pg-legend-grip{min-height:32px}.pg-frame-input,.pg-review-input{min-height:32px}}',
      /* And the menu's zoom row goes the same way. It is a desktop precision
       * tool: two 15% steps and a percentage readout. A phone zooms by pinching
       * the canvas it is looking at, and `Fit to view` — still in the same
       * menu — is the way back out. Keeping the row cost 28px of a 159px menu
       * that opens over the plan, to offer two buttons whose effect the finger
       * already has. Measured below 560: the menu is 131px and the four
       * actions above the line are unchanged. */
      /* The band's three parts as the window narrows. Measured at 920 and 760:
       * the sentence and the note box shared one line and the two answers sat
       * alone on the next, right-aligned, 366px of empty row to their left. Under
       * 560 the answers were 98 and 67px pills pushed right, hiding the hole
       * behind a stretched input. Below 940 the sentence takes its own line so
       * the answers sit beside the box they answer; below 560 the box and the
       * answers each take the full width, 180px each at 390 instead of a pair
       * of pills at the right edge. 960 and up is unchanged: 47px, one line. */
      '@media (max-width:940px){.pg-review-text{flex:1 1 100%}}',
      '@media (max-width:560px){',
      /* The box shares its row with the question it answers, so the label costs
         the band no height: measured at 449 the band was 149px with the question
         on a line of its own and 129px this way, and the box still takes 310 of
         the 425px it has. */
      '.pg-review-input{flex:1 1 180px}',
      '.pg-review-actions{flex:1 1 100%;margin-left:0}',
      '.pg-review-actions .pg-btn{flex:1 1 0}',
      '}',
      /* A phone gets one surface at a time. Measured at 390 on the step route
       * with a card picked: the split view left the canvas 166px tall and the
       * pane 252px with its own scrollbar inside it, so the plan was a peek and
       * the step was a peephole. Below 560 the pane is a sheet over the body
       * instead of a column under it: the canvas keeps its full 419px when the
       * sheet opens, and the sheet gets that height to read the step in. */
      /* The sheet is not only for phones. A window can be 900px wide and 800px
       * tall, which is a laptop with the browser at half height: measured there,
       * the stacked split gave the canvas 229px and the pane 346px with 63px of
       * its own content under the fold, and at 760x700 it was 189 and 286 with
       * 123px hidden. Two halves that are both too small is not a split — the
       * sheet gives the canvas its full 575px back the moment the step closes
       * and the step the whole 575px while it is open. The query is the union
       * of "a phone" and "the band that stacks, on a window too short to stack
       * in": at 900x900 the split still fits the pane without scrolling and
       * stays exactly as it was. */
      '@media (max-width:560px),(max-width:960px) and (max-height:830px){',
      /* The step, above the plan, not on top of it. This used to be an overlay:
       * the sheet took the whole body, so at 390x844 a 409px step hid all
       * 676px of canvas — 267px of the sheet was empty background, and the
       * plan underneath was invisible and `inert` so the keyboard could not
       * wander into it either. Letting the sheet end at its content and fit the
       * plan into the strip was built and measured, and could not ship: a
       * half-covered canvas leaves controls visible that `inert` forbids the
       * keyboard to reach. So the sheet stops being an overlay. It is a sibling
       * that takes what its content needs (capped so the canvas keeps 120px),
       * the canvas keeps the rest, nothing is covered, nothing is inert, and
       * the existing pan-the-selected-card effect now has a real strip to pan
       * into because the viewport is that strip. */
      '.pg-body{flex-direction:column}',
      '.pg-side{order:-1;flex:0 0 auto;width:auto;max-height:calc(100% - 120px);',
      'border-left:0;border-bottom:0.5px solid var(--dsw-alias-border-l1)}',
      '.pg-viewport{flex:1 1 auto;min-height:120px}',
      /* The legend moves out of the plan's way in this layout. It parks in the
       * bottom-right corner of the canvas, and the strip under the sheet is
       * short: measured at 390x844 after the sheet stopped covering, the
       * selected card landed at 747..820 and the folded pill sat at 790..830 on
       * top of it. The `Part of this plan is off screen` chip already moves to
       * the top-left here for the same reason, so the pill takes the top-right
       * and the two share the row the plan does not use. */
      '.pg-legend,.pg-legend-tab{top:8px;bottom:auto;right:10px}',
      /* A 900px-wide sheet would set a paragraph 900px wide, which is 130
       * characters on one line: the text keeps a column and the sheet keeps
       * the rest. */
      '.pg-insp{max-width:560px;margin:0 auto}',
      '.pg-insp-now{position:sticky;top:0;z-index:2;',
      'background:var(--dsw-alias-bg-layer-1)}',
      /* The way out of the sheet has to stay where the thumb left it. At 360
       * the sheet is 341px for 409px of step, so the first scroll took the
       * identity row and its close button off the top: measured after one
       * page of scrolling, the button sat at y=-46 in a sheet starting at
       * y=299. The row pins to the top of the sheet instead, so the step can
       * be read to the bottom with the way out still on screen. */
      '}',
      '.pg-zoom{font-size:11px;color:var(--dsw-alias-label-caption);min-width:34px;text-align:center}'
    ].join('\n');

    /* ------------------------------------------------------------------ */
    /* presentational pieces                                              */
    /* ------------------------------------------------------------------ */

    function Legend(props) {
      const t = props.t;
      const place = props.place;
      const nodeRows = [
        ['pending', t('nodeState.pending')],
        ['current', t('nodeState.current')],
        ['done', t('nodeState.done')],
        ['failed', t('nodeState.failed')],
        ['skipped', t('nodeState.skipped')]
      ];
      const edgeRows = [
        ['taken', t('editor.takenPath')],
        ['untaken', t('editor.untakenPath')],
        /* Not `nodeState.failed`: the legend already lists that word for a node
         * two rows above, and two rows reading "Failed" in one legend leaves a
         * reader guessing which one a dashed red line means. */
        ['edgefailed', t('editor.edgeFailed')]
      ];
      /* The swatch dictionary is reference material, not a control, and it
       * was the heaviest thing on the canvas: measured in a 482px-tall
       * viewport, seven rows plus the edge sentence took 179px of the panel
       * while the plan underneath had barely 300. It folds away now.
       *
       * What does NOT fold is the key line. That one is a set of affordances
       * somebody has to be able to find, and putting it behind a disclosure
       * triangle would have undone the point of printing it. */
      const open = props.open !== false;
      if (place && place.hidden) {
        /* Still reachable when hidden, otherwise "hide" would be a one-way
         * door for anyone who forgets the label is the way back. */
        return h(
          'button',
          {
            type: 'button',
            className: 'pg-legend-tab',
            'data-pg': 'legend-show',
            onClick: () => props.onShow(),
            title: t('action.showLegend'),
            'aria-label': t('action.showLegend')
          },
          t('editor.legend')
        );
      }
      const placed = place && Number.isFinite(place.x) && Number.isFinite(place.y);
      return h(
        'div',
        {
          className: 'pg-legend',
          style: placed ? { right: 'auto', bottom: 'auto', left: place.x, top: place.y } : undefined
        },
        h(
          'div',
          { className: 'pg-legend-head' },
          h(
            'button',
            {
              type: 'button',
              className: 'pg-legend-title pg-legend-grip',
              'data-pg': 'legend-grip',
              title: t('action.moveLegend'),
              'aria-label': t('action.moveLegend'),
              'aria-keyshortcuts': 'ArrowLeft ArrowRight ArrowUp ArrowDown',
              onPointerDown: (event) => props.onDragStart(event),
              /* Dragging the panel was the one thing in the editor with no
               * keyboard path: measured, `legend-grip` was the only element
               * carrying a data-pg hook that no Tab could reach. Hiding the
               * legend (a real button) answers "get it off my plan", but not
               * "put it somewhere else", so the panel could only be moved by a
               * gesture. The grip is a button now and the arrows nudge it. */
              onKeyDown: (event) => {
                const step = event.shiftKey ? 40 : 8;
                const moves = {
                  ArrowLeft: [-step, 0],
                  ArrowRight: [step, 0],
                  ArrowUp: [0, -step],
                  ArrowDown: [0, step]
                };
                const move = moves[event.key];
                if (!move) return;
                event.preventDefault();
                event.stopPropagation();
                props.onNudge(move[0], move[1]);
              }
            },
            t('editor.legend')
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'pg-legend-toggle',
              'data-pg': 'legend-toggle',
              'aria-expanded': open ? 'true' : 'false',
              onClick: () => props.onToggle(),
              title: open ? t('action.foldLegend') : t('action.unfoldLegend'),
              'aria-label': open ? t('action.foldLegend') : t('action.unfoldLegend')
            },
            open ? '\u25be' : '\u25b8'
          ),
          /* No cross here. Hiding the panel is a view action, and the panel is
           * folded by default: the cross only existed while the rows did, so
           * getting rid of a folded bar cost two presses and the first one made
           * it bigger -- a press that looks like it shrinks a thing and grows
           * it instead. Hide and show now live in the overflow menu, beside the
           * other view actions, and the strip keeps one control plus its grip.
           * Measured: the folded bar is two controls either way, and the way
           * out of it is now spelled with a verb instead of an unlabelled x. */
        ),
        open
          ? h(
              'div',
              { className: 'pg-legend-rows' },
              nodeRows.concat(edgeRows).map((row) =>
                h(
                  'div',
                  { key: row[0], style: { display: 'contents' } },
                  h('span', { className: 'pg-legend-swatch pg-legend-swatch--' + row[0] }),
                  h('span', null, row[1])
                )
              )
            )
          : null,
        /* The drag sentence stays out of the fold. It was folded with the
         * rows when the legend first closed, which hid the one place the
         * canvas says that a wire can be drawn at all — the affordance became
         * a secret for readers who did not happen to open the legend. */
        h('div', { className: 'pg-legend-foot' }, t('editor.edgeHint')),
        h(
          'div',
          {
            className: 'pg-legend-keys',
            /* The line is deliberately short so it stays readable at 11px;
             * the full sentence — Escape, the arrow keys, Ctrl+S — is what the
             * title carries for anyone who wants the whole list. Screen-reader
             * users do not need it: each control announces its own key through
             * aria-keyshortcuts, which is more precise than a paragraph. */
            title: t('editor.keyboard'),
          },
          String(t('editor.keysFoot'))
            .split(' · ')
            .map(function (part, index) {
              return h('span', { className: 'pg-legend-key', key: index }, part);
            })
        )
      );
    }

    function NodeCard(props) {
      const node = props.node;
      const t = props.t;
      const branches = props.branches || [];
      const size = nodeSize(node);
      /* One badge when a lone node is both the entry and the exit, which is
         what a one-step plan looks like. Two chips reading "Start" and "Finish"
         on a 216px card would push the node id out entirely. */
      const both = props.isStart && props.isEnd;
      return h(
        'div',
        {
          className: cx('pg-node', 'pg-node--' + props.state, 'pg-node--kind-' + node.kind, props.selected && 'is-selected'),
          style: { left: node.position.x, top: node.position.y, width: size.w, height: size.h },
          id: 'pg-opt-' + node.id,
          role: 'option',
          'aria-selected': props.selected ? 'true' : 'false',
          /* A bare title threw away the two things the card paints that carry
             meaning: its kind, and where the run has got to. Measured in the
             accessibility tree, the option read "Check the rig, not the app"
             and nothing else — a screen reader could not tell a task from a
             human gate, or a finished step from one the run never reached.
             The id stays out: it is an internal handle, and on screen it is
             already the least prominent thing on the card. */
          'aria-label': t('editor.stepName', {
            kind: t('nodeKind.' + node.kind),
            title: node.title || node.id,
            state: t('nodeState.' + props.state)
          }),
          'data-node-id': node.id,
          onPointerDown: props.onPointerDown,
          onDoubleClick: props.onDoubleClick,
          /* Retyping a step is a right-click, and nothing on screen says so
             once the pane stopped carrying the sentence. Measured: the card
             announced its kind, title and state and no affordance at all, so
             a screen reader never heard that the menu existed. The hint sits
             on the card the menu would act on, not on the pane the reader
             has to guess their way into. */
          title: t('editor.rightClickHint')
        },
        h(
          'div',
          { className: 'pg-node-head' },
          h('span', { className: 'pg-node-kind' }, t('nodeKind.' + node.kind)),
          /* Where the run begins and ends is derived from the edges, never
           * stored — so a badge follows a rewiring without anything saved. */
          props.isStart
            ? h(
                'span',
                { className: both ? 'pg-node-start pg-node-end' : 'pg-node-start' },
                t(both ? 'editor.startAndEndBadge' : 'editor.startBadge')
              )
            : null,
          props.isEnd && !both
            ? h('span', { className: 'pg-node-end' }, t('editor.endBadge'))
            : null,

        ),
        h('div', { className: 'pg-node-title' }, node.title || node.id),
        node.kind === 'decide' && branches.length
          ? h(
              'div',
              { className: 'pg-node-branches' },
              branches.slice(0, 3).map((branch) =>
                h('span', { key: branch, className: 'pg-branch', title: branch }, branch)
              )
            )
          : null,
        h(
          'div',
          { className: 'pg-node-foot' },
          h('span', { className: 'pg-dot' }),
          h('span', null, t('nodeState.' + props.state)),
          /* The id moved down here when the head row had to fit a second
           * badge: kind + "Start" + "Finish" + id overran 216px on the widest
           * kind. It is an internal handle, so it belongs beside the run state
           * rather than competing with the labels a reader scans. */
          h('span', { className: 'pg-node-id', title: node.id }, node.id)
        ),
        props.violation ? h('span', { className: 'pg-warn', title: t('editor.outsideAllowlist') }, '!') : null,
        h('span', { className: 'pg-port pg-port--in', 'aria-hidden': 'true' }),
        h('span', {
          className: 'pg-port pg-port--out',
          'aria-hidden': 'true',
          title: t('editor.port'),
          onPointerDown: props.onPortPointerDown
        })
      );
    }

    function edgeLabelText(edge, t) {
      if (edge.kind === 'option') return edge.label || t('edgeKind.option');
      if (edge.kind === 'predicate') {
        const condition = edge.condition;
        if (!condition) return t('edgeKind.predicate');
        if (condition.tier === 'judged') return condition.text || t('condition.judged');
        return (condition.check === 'path_missing' ? t('condition.fileAbsent') : t('condition.filePresent')) + ': ' + (condition.path || '');
      }
      return '';
    }

    /* An edge's label cannot live inside the edge's own group. Each edge is a
     * later-painting sibling of the one before it, so a label drawn by edge n is
     * struck through by the line of edge n+1 — measured on release-gate: "the VDI
     * host" (plate at 400,484) crossed by edges 2 and 6, "ship without a smoke"
     * (687,484) by edge 6, and "dumb" by edge 2 on the palette graph. The plate
     * is what makes a label readable over a line, and a plate only works if
     * everything that could cross it is painted first. So labels are drawn in a
     * second pass, in a group of their own, nested inside the same transformed
     * world group — appended to the outer <svg> they would lose the translate
     * and scale and land off the page. */
    function edgeLabelNode(edge, geometry, t) {
      const label = edgeLabelText(edge, t);
      if (!label) return null;
      const width = Math.min(220, label.length * 6.6 + 12);
      return h(
        'g',
        { className: 'pg-edge-label-group' },
        h('rect', {
          className: 'pg-edge-label-bg',
          x: geometry.label.x - width / 2,
          y: geometry.label.y - 9,
          width: width,
          height: 18,
          rx: 4
        }),
        h(
          'text',
          { className: 'pg-edge-label', x: geometry.label.x, y: geometry.label.y },
          label.length > 32 ? label.slice(0, 31) + '…' : label
        )
      );
    }

    /* The right-click menu. Same shape as the overflow menu on purpose: one
       kind of popup behaviour in the whole editor, not two. It closes itself on
       any choice, because every row here is a choice, not a setting. */
    function CtxMenu(props) {
      const menu = props.menu;
      if (!menu) return null;
      const t = props.t;
      const items = props.items;
      return h(
        'div',
        {
          className: 'pg-ctx',
          role: 'menu',
          ref: props.menuRef,
          'aria-label': t(menu.nodeId ? 'editor.changeKind' : 'editor.addHere'),
          style: { left: menu.x, top: menu.y },
          onPointerDown: (event) => {
            /* The viewport press that dismisses the menu also starts a pan;
               a press INSIDE the menu is not a press on the background. */
            event.stopPropagation();
          }
        },
        h('div', { className: 'pg-ctx-head' }, t(menu.nodeId ? 'editor.changeKind' : 'editor.addHere')),
        items.map((item) =>
          h(
            'button',
            {
              key: item.key,
              type: 'button',
              role: 'menuitemradio',
              className: cx('pg-ctx-item', item.on && 'is-on'),
              'data-pg': 'ctx-' + item.kind,
              'aria-checked': item.on ? 'true' : 'false',
              onClick: () => props.onPick(item.kind)
            },
            h('span', { className: cx('pg-ctx-mark', 'pg-ctx-mark--' + item.kind) }),
            h('span', null, item.label),
            item.on ? h('span', { className: 'pg-ctx-check' }, '\u2713') : null
          )
        )
      );
    }

    /* What a screen reader hears for a connection. A connection has no text of
     * its own on the canvas — it is a line between two cards — so the only way
     * to name it is to read back the two things a person uses to tell one from
     * another: where it goes from and to, and (for the edges that carry one)
     * the label painted on the line. Two connections leaving one decision node
     * are indistinguishable without the label. */
    function edgeOptionName(edge, t, fromTitle, toTitle) {
      const kind = t('edgeKind.' + edge.kind);
      const label = edgeLabelText(edge, t);
      return label
        ? t('editor.edgeNameLabel', { kind: kind, label: label, from: fromTitle, to: toTitle })
        : t('editor.edgeName', { kind: kind, from: fromTitle, to: toTitle });
    }

    function EdgeShape(props) {
      const edge = props.edge;
      const geometry = props.geometry;
      if (!geometry) return null;
      return h(
        'g',
        {
          className: cx('pg-edge', 'pg-edge--' + props.state, props.selected && 'pg-edge--selected'),
          /* A connection is a thing you can select, edit and delete, and it
             was reachable with a pointer only: the arrow keys walked the steps
             and this group carried no role at all, so a screen reader heard
             seven steps and no connections. Measured in the accessibility tree
             before this line existed: six options and no edge anywhere. The
             group is proud of being an option now, and `aria-owns` on the
             listbox is what exposes it — the edges are painted in a sibling
             <svg>, so there is no child relation for a reader to walk. */
          id: 'pg-opt-' + edge.id,
          role: 'option',
          'aria-selected': props.selected ? 'true' : 'false',
          'aria-label': props.label
        },
        h('path', { className: 'pg-edge-line', d: geometry.d }),
        h('path', { className: 'pg-edge-arrow', d: geometry.arrow }),
        h('path', {
          className: 'pg-edge-hit',
          d: geometry.d,
          onPointerDown: props.onPointerDown,
          'aria-hidden': 'true'
        })
      );
    }

    /* ------------------------------------------------------------------ */
    /* the editor                                                         */
    /* ------------------------------------------------------------------ */

    /* The framing belongs to the plan, not to a node, so it is read and written
     * as `meta.start` / `meta.expectedResult`. Absent means absent: no empty
     * strings are carried around, because validation would refuse nothing but a
     * blank label in the toolbar would claim a start that does not exist. */
    function framingOf(graph) {
      const meta = graph && graph.meta && typeof graph.meta === 'object' ? graph.meta : {};
      return {
        start: typeof meta.start === 'string' ? meta.start : '',
        expectedResult: typeof meta.expectedResult === 'string' ? meta.expectedResult : ''
      };
    }

    function Canvas(props) {
      const t = props.t;
      const Inspector = props.Inspector;

      const [doc, setDoc] = useState(() => normaliseDoc(props.graph));
      const [sel, setSel] = useState({ kind: 'node', ids: [], primary: null });
      const [view, setView] = useState({ tx: 48, ty: 48, k: 1 });
      const [history, setHistory] = useState({ past: [], future: [] });
      const [dirty, setDirty] = useState(false);
      /* A box in the pane can hold text the document does not have yet. Two
       * things must not drop it: Approve/Keep planning (they send the
       * document) and leaving the editor (the frame asks before it closes).
       * The pane reports each box with its text, so the canvas can hold the
       * text across a remount AND tell the frame there is something to lose.
       * Measured before this: the same text died on the pane's cross, on a
       * selection change and on the overlay's close, silently. */
      const [drafts, setDrafts] = useState({});
      const markDraft = useCallback((id, dirty, text) => {
        setDrafts((previous) => {
          const held = previous[id];
          if (!dirty && held === undefined) return previous;
          if (dirty && held !== undefined && held.text === text) return previous;
          const next = Object.assign({}, previous);
          if (dirty) next[id] = { text: String(text === undefined || text === null ? '' : text) };
          else delete next[id];
          return next;
        });
      }, []);
      const paneDirty = Object.keys(drafts).length > 0;
      const [marquee, setMarquee] = useState(null);
      const [draft, setDraft] = useState(null);
      const [notice, setNotice] = useState(null);
      /* Refresh throws away the working copy and re-reads the file, so on a
       * dirty document it is a destructive control and asks once. Measured
       * before this existed: adding a step and pressing the arrows-looking
       * button beside Save dropped it with no word — eight nodes became seven,
       * the banner stayed empty, and nothing was recorded on the host, because
       * the loss happened before any request. */
      const [confirmRefresh, setConfirmRefresh] = useState(false);
      /* The right-click menu: where it opened, and what it opened ON. A plan
       * is built by pointing at the place the step belongs, so the menu both
       * creates a step there and, over an existing one, retypes it. Held in
       * view state for the same reason the overflow menu is: opening a menu
       * must not dirty the document. */
      const [ctxMenu, setCtxMenu] = useState(null);
      /* The overflow menu is view state too, and it is declared HERE rather
         than next to the toolbar it controls: the key handler's dependency
         array is evaluated above that point, so a list declared beside the
         toolbar would be read before it exists. */
      const [moreMenu, setMoreMenu] = useState(false);
      /* The one thing the host has always accepted and no surface has ever
       * sent: a sentence explaining WHY a plan is being kept in review.
       * `lib/panel.js` reject() already turns it into
       * `plan-graph: ... and said: <note>` and injects it for the model, so a
       * rejection without a note is a rejection the model cannot act on. */
      const [reviewNote, setReviewNote] = useState('');
      /* Approve ignored the box beside it. The box asks "What should
       * change?" and `reject` is the call that carries an answer, so a
       * sentence typed here and then approved was neither sent nor mentioned:
       * measured, the band closed over the sentence and the plan ran. One
       * press now asks, because the person did type something and the cheaper
       * reading of that is "I meant to send this". */
      const [approveAsked, setApproveAsked] = useState(false);
      /* WHICH host call is outstanding, not merely whether one is.
       * `busy` used to be a boolean, so every control that waited on the host
       * greyed out together and none of them said why. Measured with the
       * approve call replaced by a promise that never settles: 1.5s in, and
       * still at 10.5s, `approve` and `keep-planning` were both `disabled` and
       * both still read "Approve" and "Keep planning" — the only difference
       * between a stuck app and a working one was a grey the reader had to
       * notice. `Saving…` had existed for `save` the whole time; the two
       * buttons that decide a run's fate never got the same sentence. */
      const [busy, setBusy] = useState(false);
      const [busyCall, setBusyCall] = useState('');
      /* How long the current host call has been outstanding. A host that
       * answers in the usual 20ms must never see a notice flash, so the
       * sentence only appears once the wait stops looking like a round trip.
       * Measured with the approve call replaced by a promise that never
       * settles: without this the screen was identical at 1.5s and 10.5s —
       * grey buttons and no sentence — which is indistinguishable from a
       * frozen tab, and the reader's only options were to guess or reload. */
      const [waitSeconds, setWaitSeconds] = useState(0);
      const [panning, setPanning] = useState(false);
      const [focusToken, setFocusToken] = useState(0);
      /* The legend is a reading aid, so where it sits is the reader's business.
       * It is a VIEW preference, not part of the plan, so it is stored in the
       * browser rather than in the graph: moving it must not dirty the document
       * or create a revision. `null` means the default corner. */
      const [legend, setLegend] = useState(readLegendPlace);
      /* Folded state is a view preference, not a stored place, so it lives in
       * React and starts folded. Where the panel sits and whether it exists at
       * all are already persisted; how much of a reference sheet is showing is
       * not worth a storage key, and a folded default is the one that gives
       * the plan its room back. */
      const [legendOpen, setLegendOpen] = useState(false);
      /* The framing is committed on blur, like every other text field here, so
       * one sentence is one undo step. While it is being typed it lives here;
       * once committed it lives in `doc.meta` like any other plan data. */
      const [framing, setFraming] = useState(() => framingOf(props.graph));
      /* A refusal and a success both land in this line, so it carries its own
       * kind. It used to be a bare string rendered with one class, and both
       * outcomes painted the same grey: measured, a stale-revision refusal and
       * "Applied. Undo reverts it." both came out rgb(129,133,140), while the
       * banner forty pixels below distinguished its two states by colour. */
      const [framingNote, setFramingNote] = useState(null);
      const [framingBusy, setFramingBusy] = useState(false);
      /* The goal form is not chrome. A plan that already states where it starts
       * and what it must produce does not need to be asked again on every
       * screen: measured at 1280 the row held two full-width fields and a
       * button across 58px of the top of the canvas, on the review view and the
       * running one alike. It now shows when there is no goal to read, or when
       * someone asks for it, and it closes itself once a goal exists. */
      const [framingOpen, setFramingOpen] = useState(() => {
        const saved = framingOf(props.graph);
        return !(saved.start && saved.expectedResult);
      });
      const framingAliveRef = useRef(true);
      /* How many framing fields currently hold the caret. While at least one
       * does, the draft wins and the graph must not overwrite what is being
       * typed; when the caret leaves, the graph wins again. */
      const framingFocusRef = useRef(0);
      /* A press that reveals a control should put the caret in it, and a
       * press that removes one should hand it back. These record what the
       * next render owes the keyboard; measured at 1280x800, `Edit goal`
       * left the caret on the `Done` button beside two empty fields, and
       * hiding the legend left it on `<body>` with the pill now the only
       * way to bring it back. */
      const frameFocusRef = useRef(false);
      const frameStartRef = useRef(null);
      const legendFocusRef = useRef(null);

      const rootRef = useRef(null);
      const viewportRef = useRef(null);
      /* Keep planning empties the box and disables itself in the same
       * render, and a disabled button cannot hold focus, so the browser
       * dropped the caret on `<body>`: measured, a keyboard user answered a
       * review and landed outside the editor. The box is the place the next
       * sentence goes, so the press hands focus to it. */
      const reviewInputRef = useRef(null);
      /* The overflow menu claims `role="menu"`, which is a promise a screen
       * reader repeats and a keyboard user relies on. Nothing kept a handle on
       * it, so there was no way to put focus inside it when it opened and no way
       * to walk it — the claim was the only part that existed. */
      const menuRef = useRef(null);
      const menuButtonRef = useRef(null);
      /* The right-click menu makes the same `role="menu"` promise and had the
       * same hole, one layer worse: it could not be OPENED by a keyboard at
       * all. Measured — Shift+F10 and the ContextMenu key both left the menu
       * closed, because the only thing that ever opened it was a pointer
       * event, and once a pointer had opened it focus stayed on the canvas so
       * the arrows steered the graph behind it. Right-click is the only way to
       * put a step at a chosen place, so a keyboard user had no way to do
       * that at all. */
      const ctxRef = useRef(null);
      const docRef = useRef(doc);
      const selRef = useRef(sel);
      const viewRef = useRef(view);
      const historyRef = useRef(history);
      const spaceRef = useRef(false);
      const mountedRef = useRef(true);
      const dirtyRef = useRef(false);
      /* The frame owns the armed-close flag; the key handler reads it through a
       * ref so the effect that attaches the handler does not have to re-run
       * every time the flag flips. Same reason `docRef` exists. */
      const closeArmedRef = useRef(false);

      docRef.current = doc;
      selRef.current = sel;
      viewRef.current = view;
      historyRef.current = history;
      dirtyRef.current = dirty;
      closeArmedRef.current = props.closeArmed === true;

      /* The cross that closes the dialog lives in the frame (client.js), which
       * is a different component in a different file and cannot see this flag.
       * One-way, one line: the canvas states the fact and the frame decides
       * what to do about it. Guarded because harnesses mount the canvas alone. */
      useEffect(() => {
        /* The frame's "you have unsaved changes" rule is about the WORKING
         * COPY, and a box in the pane holding text the document does not have
         * is part of it. Without `paneDirty` the overlay's cross closed on one
         * press and dropped the sentence. */
        if (typeof props.onDirtyChange === 'function') props.onDirtyChange(dirty || paneDirty);
      }, [dirty, paneDirty, props.onDirtyChange]);

      /* The overflow menu is a `role="menu"`, so it has to behave like one:
       * opening it puts focus on the first item that is enabled, Escape closes
       * it and hands focus back to the button that opened it, and an outside
       * click closes it. Without this the role was decoration — a screen reader
       * announced a menu whose items a keyboard could not reach at all, because
       * nothing moved focus into it when it appeared. */
      useEffect(() => {
        if (!moreMenu) return;
        const menu = menuRef.current;
        if (!menu) return;
        const items = () => Array.prototype.slice.call(menu.querySelectorAll('[role="menuitem"]:not([disabled])'));
        const first = items()[0];
        if (first) first.focus({ preventScroll: true });
        /* `pointerdown`, not `mousedown`. The canvas handles presses with
         * pointer events and calls preventDefault() on a plain background
         * press, which suppresses the compatibility mouse events that would
         * otherwise follow -- so a listener on `mousedown` never fires for
         * exactly the press a person would make to dismiss this menu. Listening
         * for the pointer event also means a pen or a touch closes it. */
        const onDown = (event) => {
          if (menu.contains(event.target) || (menuButtonRef.current && menuButtonRef.current.contains(event.target))) return;
          setMoreMenu(false);
        };
        const move = (step) => {
          const list = items();
          if (!list.length) return;
          const at = list.indexOf(document.activeElement);
          const next = at < 0 ? 0 : (at + step + list.length) % list.length;
          list[next].focus({ preventScroll: true });
        };
        const onKey = (event) => {
          /* The menu's own keys, stopped here so they do not reach the canvas
           * root at all: this listener is on `document` in the capture phase,
           * which runs before the event can bubble anywhere near it. */
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            event.stopPropagation();
            move(event.key === 'ArrowDown' ? 1 : -1);
            return;
          }
          if (event.key === 'Home' || event.key === 'End') {
            event.preventDefault();
            event.stopPropagation();
            const list = items();
            const target = event.key === 'Home' ? list[0] : list[list.length - 1];
            if (target) target.focus({ preventScroll: true });
            return;
          }
          if (event.key !== 'Escape') return;
          /* Escape belongs to the menu while it is open. The canvas handler
           * already refuses to close the editor over an open menu; this stops
           * the event before it gets the chance to be ambiguous. */
          event.preventDefault();
          event.stopPropagation();
          setMoreMenu(false);
          const button = menuButtonRef.current;
          if (button) button.focus({ preventScroll: true });
        };
        document.addEventListener('pointerdown', onDown, true);
        document.addEventListener('keydown', onKey, true);
        return () => {
          document.removeEventListener('pointerdown', onDown, true);
          document.removeEventListener('keydown', onKey, true);
        };
      }, [moreMenu]);

      /* -------- mount: take focus, hand it back on the way out -------- */

      useEffect(() => {
        const previous = typeof document !== 'undefined' ? document.activeElement : null;
        const root = rootRef.current;
        if (root && typeof root.focus === 'function') {
          try {
            root.focus({ preventScroll: true });
          } catch (error) {
            /* focus is a nicety */
          }
        }
        framingAliveRef.current = true;
        return () => {
          mountedRef.current = false;
          /* a model reply that lands after this pane is gone must not set state */
          framingAliveRef.current = false;
          if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
            try {
              previous.focus({ preventScroll: true });
            } catch (error) {
              /* ignore */
            }
          }
        };
      }, []);

      /* -------- the framing follows the document --------------------- */

      /* Two surfaces edit these two strings (this row and the inspector's empty
       * pane), so neither can own the value: `doc.meta` does, and the draft here
       * is only what is on screen. Without this the two would drift the moment
       * either one committed. */
      const framingStart = doc.meta && typeof doc.meta.start === 'string' ? doc.meta.start : '';
      const framingExpected =
        doc.meta && typeof doc.meta.expectedResult === 'string' ? doc.meta.expectedResult : '';

      useEffect(() => {
        if (framingFocusRef.current > 0) return;
        setFraming((current) =>
          current.start === framingStart && current.expectedResult === framingExpected
            ? current
            : { start: framingStart, expectedResult: framingExpected }
        );
      }, [framingStart, framingExpected]);

      /* Opening the two fields is a request to type in them, so the caret goes
       * to the first one. Only on a press: a plan that opens with the fields
       * already showing must not steal the caret at load. */
      useEffect(() => {
        if (!frameFocusRef.current) return;
        frameFocusRef.current = false;
        if (framingOpen && frameStartRef.current) {
          frameStartRef.current.focus({ preventScroll: true });
        }
      }, [framingOpen]);

      /* -------- a reload from the host replaces the working copy ------- */

      useEffect(() => {
        const next = normaliseDoc(props.graph);
        docRef.current = next;
        setDoc(next);
        const empty = { past: [], future: [] };
        historyRef.current = empty;
        setHistory(empty);
        setDirty(false);
        /* A success notice survives the reload it caused. `approve` resolves,
         * the overlay re-reads the plan, and this effect runs a moment later —
         * wiping the confirmation before it could be read. A refusal still
         * clears, because the reload is the thing that answers it. */
        setNotice((current) => (current && current.kind === 'ok' ? current : null));
        setSel({ kind: 'node', ids: [], primary: null });
        /* The framing is text the user may be halfway through rewriting, but a
         * host reload means the file on disk is now the truth, so the draft
         * follows it rather than editing the plan it can no longer see. */
        setFraming(framingOf(next));
        setFramingNote(null);
      }, [props.reloadToken]);

      /* -------- history -------- */

      const pushHistory = useCallback((previous) => {
        const current = historyRef.current;
        const next = { past: current.past.concat([previous]).slice(-60), future: [] };
        historyRef.current = next;
        setHistory(next);
      }, []);

      const applyLive = useCallback((mutator) => {
        const previous = docRef.current;
        const base = Object.assign({}, previous, {
          nodes: previous.nodes.slice(),
          edges: previous.edges.slice()
        });
        const next = mutator(base);
        if (!next) return;
        docRef.current = next;
        setDoc(next);
      }, []);

      /* A confirmation armed for a document that is no longer dirty would
       * fire on the next innocent press, so it disarms with the dirtiness. */
      useEffect(() => {
        if (!dirty) setConfirmRefresh(false);
      }, [dirty]);

      const commit = useCallback(
        (mutator) => {
          const previous = docRef.current;
          const base = Object.assign({}, previous, {
            nodes: previous.nodes.slice(),
            edges: previous.edges.slice()
          });
          const next = mutator(base);
          if (!next) return;
          pushHistory(previous);
          docRef.current = next;
          setDoc(next);
          setDirty(true);
        },
        [pushHistory]
      );

      const undo = useCallback(() => {
        const current = historyRef.current;
        if (!current.past.length) return;
        const previous = current.past[current.past.length - 1];
        const next = {
          past: current.past.slice(0, -1),
          future: [docRef.current].concat(current.future).slice(0, 60)
        };
        historyRef.current = next;
        setHistory(next);
        docRef.current = previous;
        setDoc(previous);
        setDirty(true);
      }, []);

      const redo = useCallback(() => {
        const current = historyRef.current;
        if (!current.future.length) return;
        const nextDoc = current.future[0];
        const next = {
          past: current.past.concat([docRef.current]).slice(-60),
          future: current.future.slice(1)
        };
        historyRef.current = next;
        setHistory(next);
        docRef.current = nextDoc;
        setDoc(nextDoc);
        setDirty(true);
      }, []);

      /* -------- selection -------- */

      const setSelection = useCallback((next) => {
        selRef.current = next;
        setSel(next);
      }, []);

      /* A problem in the banner names the step it is about, so pressing that
         line should land there. Selecting the step opens the pane, and the
         token puts the caret in the pane's first field — on a step with no
         instruction, that is the instruction box. */
      const focusNode = useCallback((id) => {
        if (!id) return;
        setSel({ kind: 'node', ids: [id], primary: id });
        selRef.current = { kind: 'node', ids: [id], primary: id };
        setFocusToken((value) => value + 1);
      }, []);

      /* The arrows walk the steps, then the connections between them. Before
         this they walked the steps only, which left a connection reachable by
         pointer alone — no keyboard route to select it, change its kind, or
         delete it. Steps come first because that is the order a plan is read
         in, and the wrap still goes round: the last connection steps back to
         the first step. */
      const cycleSelection = useCallback(
        (step) => {
          const doc = docRef.current;
          const nodes = doc.nodes;
          const edges = doc.edges;
          const order = [];
          for (let i = 0; i < nodes.length; i += 1) order.push({ kind: 'node', id: nodes[i].id });
          for (let i = 0; i < edges.length; i += 1) order.push({ kind: 'edge', id: edges[i].id });
          if (!order.length) return;
          const current = selRef.current;
          const index = current.primary
            ? order.findIndex((entry) => entry.id === current.primary)
            : -1;
          const nextIndex = (((index + step) % order.length) + order.length) % order.length;
          const next = order[nextIndex];
          setSelection({ kind: next.kind, ids: [next.id], primary: next.id });
        },
        [setSelection]
      );

      /* -------- view -------- */

      /* The legend is an overlay parked in the bottom-right corner. Fitting to
       * the whole viewport therefore drags the last row of cards underneath it,
       * which is how the demo showed edges running out under the legend. When
       * the legend sits in that corner we reserve its height as a bottom inset.
       * A legend the reader has dragged somewhere is their placement, so it is
       * left alone; a hidden one reserves nothing. */
      const legendInset = useCallback((box) => {
        const root = rootRef.current;
        if (!root || typeof root.querySelector !== 'function') return 0;
        const element = root.querySelector('.pg-legend') || root.querySelector('.pg-legend-tab');
        if (!element || typeof element.getBoundingClientRect !== 'function') return 0;
        const legend = element.getBoundingClientRect();
        if (!legend.height) return 0;
        const homeCorner =
          box.right - legend.right < 24 && box.bottom - legend.bottom < 24;
        if (!homeCorner) return 0;
        return Math.min(legend.height + 18, box.height * 0.5);
      }, []);

      const fitToView = useCallback((force) => {
        const viewport = viewportRef.current;
        const nodes = docRef.current.nodes;
        if (!viewport) return;
        const box = viewport.getBoundingClientRect();
        if (!box.width || !box.height) return;
        if (!nodes.length) {
          setView({ tx: 48, ty: 48, k: 1 });
          return;
        }
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        nodes.forEach((node) => {
          const size = nodeSize(node);
          minX = Math.min(minX, node.position.x);
          minY = Math.min(minY, node.position.y);
          maxX = Math.max(maxX, node.position.x + size.w);
          maxY = Math.max(maxY, node.position.y + size.h);
        });
        const pad = 56;
        /* The legend is an overlay in the bottom-right corner. Reserving its
         * height unconditionally is wrong: measured on a real 1926x1047 panel, a
         * seven-node chain is ~1590x440 and the legend is nowhere near it, yet
         * the reservation still pushed the graph 145px down from the top and
         * left 382px of blank panel underneath — which reads as "a strip of
         * cards near the top", not as a plan. So the inset is a two-pass
         * correction: fit to the whole panel first, and pay for the legend only
         * if the fitted graph would actually run into its corner. */
        const legend = legendInset(box);
        const fit = (inset) => {
          const usableW = Math.max(120, box.width - pad * 2);
          const usableH = Math.max(120, box.height - pad * 2 - inset);
          const raw = Math.min(usableW / Math.max(1, maxX - minX), usableH / Math.max(1, maxY - minY));
          /* Fitting may shrink a big plan, never enlarge a small one: 100% is
           * the honest size of a card, and blowing a two-node plan up to 250%
           * reads as a mistake. The result still lands inside ZOOM_MIN..ZOOM_MAX.
           *
           * It also has a floor, and the floor is about legibility rather than
           * arithmetic. A seven-step chain is ~2.5k wide; fitting that into a
           * 1.1k panel honestly gives 41%, and 41% is a graph you cannot read —
           * the "fit" produced a thumbnail. Below FIT_MIN the view stops
           * shrinking and the graph simply overflows, which is the correct
           * trade: a reader can pan a legible graph, and cannot zoom a thumbnail
           * by eye. */
          /* The floor is about legibility, and a reader who asks for the rest
           * of the plan has already chosen to trade legibility for seeing it.
           * `force` is that request — it drops the floor to the hard zoom
           * minimum. Without it, this button was a no-op in exactly the case it
           * exists for: the plan was already fitted to the floor, so fitting
           * again produced the same view and the promise ("fit the rest") was
           * never kept. */
          const floor = force ? ZOOM_MIN : Math.max(ZOOM_MIN, FIT_MIN);
          const ceiling = Math.min(ZOOM_MAX, 1);
          const k = clamp(raw, Math.min(floor, ceiling), ceiling);
          const bw = (maxX - minX) * k;
          const bh = (maxY - minY) * k;
          /* Centring only applies when the scaled graph actually fits. Once the
           * floor stops the scale, the graph is WIDER than the panel, and
           * centring a too-wide graph puts its first column off the left edge —
           * which is where the leftmost node and its in-port disappeared to.
           * In that case anchor the top-left with the same padding the fit would
           * have left, so a reader starts at the beginning of the plan. */
          const overflowX = bw > usableW;
          const overflowY = bh > usableH;
          return {
            k: k,
            bw: bw,
            bh: bh,
            tx: overflowX ? pad - minX * k : (box.width - bw) / 2 - minX * k,
            ty: overflowY ? pad - minY * k : (box.height - inset - bh) / 2 - minY * k
          };
        };
        const plain = fit(0);
        /* Two-pass: does the plain placement reach into the legend's band? The
         * legend only matters for a plan wide enough to arrive at that corner,
         * so half the panel width is the honest threshold rather than "always". */
        const reachesCorner =
          legend > 0 && plain.bw > box.width * 0.4 && box.top + plain.ty + plain.bh > box.bottom - legend;
        const view = reachesCorner ? fit(legend) : plain;
        setView({ k: view.k, tx: view.tx, ty: view.ty });
      }, [legendInset]);

      /* The viewport is not its final size when the editor mounts: the side
       * panel mounts beside it, so the first measurement is too wide and any
       * fit computed from it lands in the wrong place. Rather than guess a
       * delay, watch the element: the fit runs on the first measured size and
       * again whenever the panel, the window or the layout changes it. Once the
       * reader pans or zooms, auto-fitting stops — a view they chose outranks a
       * view we would choose. */
      const userMovedRef = useRef(false);

      useEffect(() => {
        const viewport = viewportRef.current;
        if (!viewport || !docRef.current.nodes.length) return undefined;
        const autoFit = () => {
          if (userMovedRef.current) return;
          if (!docRef.current.nodes.length) return;
          fitToView();
        };
        autoFit();
        /* Settle once more after the first paint: the panel's own width is
         * decided in the same frame as the canvas, and one measurement taken
         * mid-layout is how a fit lands off-centre.
         *
         * Then watch the WINDOW, not the viewport. Watching the viewport meant
         * any change to its width re-fitted the whole plan — and the pane now
         * mounts when a card is picked, so clicking a card shrank the plan
         * under the pointer (measured: scale 0.7228 -> 0.55 on the first
         * click, which moved a dragged card nowhere on screen). A person
         * resizing the window is asking for a new fit; a person selecting a
         * node is not. */
        let frame = 0;
        if (typeof window.requestAnimationFrame === 'function') {
          frame = window.requestAnimationFrame(() => {
            frame = window.requestAnimationFrame(autoFit);
          });
        }
        const onResize = () => autoFit();
        window.addEventListener('resize', onResize);
        return () => {
          if (frame && typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(frame);
          window.removeEventListener('resize', onResize);
        };
      }, [props.reloadToken, fitToView]);

      const fitFromButton = useCallback(() => {
        userMovedRef.current = false;
        fitToView();
      }, [fitToView]);

      /* The hint's own action. It exists to show what is off screen, so it
       * fits past the legibility floor; if even that leaves cards outside, the
       * hint stays and keeps telling the truth. */
      const showEverything = useCallback(() => {
        userMovedRef.current = true;
        fitToView(true);
      }, [fitToView]);

      /* Does the plan, at the scale on screen, reach past the viewport?
       *
       * This exists because "fit" has a legibility floor (`FIT_MIN`), and below
       * roughly 1300px of window that floor is reached before the plan fits:
       * measured on the seven-card fixture, a 1280px window put one card
       * outside a canvas with no scrollbar to hint at it, and a 1024px window
       * put three. A reader cannot tell "that is the whole plan" from "the rest
       * is over there", and the missing part is exactly where a plan ends.
       *
       * Recomputed from the live box rather than stored in the fit, because the
       * window can be resized and the reader can zoom: either changes the
       * answer without re-running a fit. */
      const [clipped, setClipped] = useState(false);
      useEffect(() => {
        const viewport = viewportRef.current;
        if (!viewport) return undefined;
        const measure = () => {
          const nodes = docRef.current.nodes;
          const box = viewport.getBoundingClientRect();
          if (!nodes.length || !box.width || !box.height) {
            setClipped(false);
            return;
          }
          let minX = Infinity;
          let minY = Infinity;
          let maxX = -Infinity;
          let maxY = -Infinity;
          nodes.forEach((node) => {
            const size = nodeSize(node);
            minX = Math.min(minX, node.position.x);
            minY = Math.min(minY, node.position.y);
            maxX = Math.max(maxX, node.position.x + size.w);
            maxY = Math.max(maxY, node.position.y + size.h);
          });
          const k = viewRef.current.k;
          const left = viewRef.current.tx + minX * k;
          const top = viewRef.current.ty + minY * k;
          const right = viewRef.current.tx + maxX * k;
          const bottom = viewRef.current.ty + maxY * k;
          /* One pixel of slack: a plan that ends exactly on the edge is not
           * clipped, and sub-pixel rounding must not claim otherwise. */
          setClipped(
            left < -1 || top < -1 || right > box.width + 1 || bottom > box.height + 1
          );
        };
        measure();
        if (typeof ResizeObserver !== 'function') return undefined;
        const observer = new ResizeObserver(measure);
        observer.observe(viewport);
        return () => observer.disconnect();
      }, [view, props.reloadToken, doc.nodes.length]);

      /* Panning to keep the step the reader just picked in front of them.
       *
       * Picking a step opens the side pane, and the pane takes 336px out of the
       * viewport in the same frame - so the card that was clicked can end up
       * underneath it. Measured on the step route: the selected card spanned
       * 1155..1324 in a 1263px viewport, 61px of it behind the pane, and on the
       * release-gate fixture 23px. The plan's last card was entirely behind it in
       * both. A person who clicks a step means to look at that step, so the view
       * moves - translate only, never rescale, and only by the distance needed.
       *
       * Deliberately not a re-fit: shrinking the plan because a pane opened moved
       * a dragged card nowhere on screen (measured twice in this file's history:
       * scale 0.7228 -> 0.55 on the first click). Cards that stay off screen keep
       * the honest `Part of this plan is off screen` hint, which is the hint's
       * whole job. */
      useEffect(() => {
        const viewport = viewportRef.current;
        if (!viewport) return;
        /* The stacked layout puts the sheet ABOVE the canvas instead of beside
         * it, so the viewport box this effect reads is already just the strip
         * the plan is allowed to use — the same arithmetic that clears a
         * sidebar on a laptop clears a sheet on a phone. It used to bail here
         * because the sheet covered the canvas and there was no strip to pan
         * into; there is one now, and the card a person picked is the one thing
         * that should not be hidden. */
        if (sel.kind !== 'node' || !sel.primary) return;
        const node = docRef.current.nodes.filter((item) => item.id === sel.primary)[0];
        if (!node) return;
        const box = viewport.getBoundingClientRect();
        if (!box.width || !box.height) return;
        const size = nodeSize(node);
        const current = viewRef.current;
        const left = current.tx + node.position.x * current.k;
        const top = current.ty + node.position.y * current.k;
        const right = left + size.w * current.k;
        const bottom = top + size.h * current.k;
        const margin = 24;
        let dx = 0;
        let dy = 0;
        if (left < margin) dx = margin - left;
        else if (right > box.width - margin) dx = box.width - margin - right;
        if (top < margin) dy = margin - top;
        else if (bottom > box.height - margin) dy = box.height - margin - bottom;
        if (!dx && !dy) return;
        setView({ k: current.k, tx: current.tx + dx, ty: current.ty + dy });
      }, [sel]);

      const zoomBy = useCallback((factor) => {
        const viewport = viewportRef.current;
        if (!viewport) return;
        userMovedRef.current = true;
        const box = viewport.getBoundingClientRect();
        const current = viewRef.current;
        const k = clamp(current.k * factor, ZOOM_MIN, ZOOM_MAX);
        const cx0 = box.width / 2;
        const cy0 = box.height / 2;
        setView({
          k: k,
          tx: cx0 - (cx0 - current.tx) * (k / current.k),
          ty: cy0 - (cy0 - current.ty) * (k / current.k)
        });
      }, []);

      useEffect(() => {
        const element = viewportRef.current;
        if (!element) return undefined;
        const onWheel = (event) => {
          event.preventDefault();
          userMovedRef.current = true;
          const box = element.getBoundingClientRect();
          const current = viewRef.current;
          if (event.shiftKey && !event.ctrlKey && !event.metaKey) {
            setView({ tx: current.tx - event.deltaY, ty: current.ty, k: current.k });
            return;
          }
          const factor = Math.exp(-event.deltaY * 0.0015);
          const k = clamp(current.k * factor, ZOOM_MIN, ZOOM_MAX);
          const px = event.clientX - box.left;
          const py = event.clientY - box.top;
          setView({
            k: k,
            tx: px - (px - current.tx) * (k / current.k),
            ty: py - (py - current.ty) * (k / current.k)
          });
        };
        element.addEventListener('wheel', onWheel, { passive: false });
        return () => element.removeEventListener('wheel', onWheel);
      }, []);

      /* Two fingers mean pinch, the gesture a phone user reaches for and the
       * one this canvas never answered. Measured at 390 with the touch
       * emulator: a two-finger gesture started the pan session a second time
       * and the plan crawled sideways while the distance between the fingers
       * was ignored. A pan is one pointer; two pointers are a scale, anchored
       * on the point between them so the plan does not slide away from the
       * fingers that are holding it. */
      useEffect(() => {
        const element = viewportRef.current;
        if (!element) return undefined;
        const pointers = new Map();
        let pinch = null;
        const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
        const middle = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
        const local = (event) => {
          const box = element.getBoundingClientRect();
          return { x: event.clientX - box.left, y: event.clientY - box.top };
        };
        const onDown = (event) => {
          if (event.pointerType === 'mouse') return;
          pointers.set(event.pointerId, local(event));
          if (pointers.size !== 2) return;
          const pair = Array.from(pointers.values());
          const view = viewRef.current;
          const mid = middle(pair[0], pair[1]);
          pinch = {
            d: Math.max(gap(pair[0], pair[1]), 1),
            view: view,
            world: { x: (mid.x - view.tx) / view.k, y: (mid.y - view.ty) / view.k }
          };
          userMovedRef.current = true;
        };
        const onMove = (event) => {
          if (!pointers.has(event.pointerId)) return;
          pointers.set(event.pointerId, local(event));
          if (!pinch || pointers.size < 2) return;
          const pair = Array.from(pointers.values());
          const mid = middle(pair[0], pair[1]);
          const k = clamp(pinch.view.k * (gap(pair[0], pair[1]) / pinch.d), ZOOM_MIN, ZOOM_MAX);
          /* The pan session listens on the window; stopping the press here is
           * what keeps it from moving the plan a second time. */
          event.preventDefault();
          event.stopPropagation();
          setView({ k: k, tx: mid.x - pinch.world.x * k, ty: mid.y - pinch.world.y * k });
        };
        const onUp = (event) => {
          pointers.delete(event.pointerId);
          if (pointers.size < 2) pinch = null;
        };
        element.addEventListener('pointerdown', onDown, true);
        element.addEventListener('pointermove', onMove, true);
        element.addEventListener('pointerup', onUp, true);
        element.addEventListener('pointercancel', onUp, true);
        return () => {
          element.removeEventListener('pointerdown', onDown, true);
          element.removeEventListener('pointermove', onMove, true);
          element.removeEventListener('pointerup', onUp, true);
          element.removeEventListener('pointercancel', onUp, true);
        };
      }, []);

      useEffect(() => {
        const isTyping = (target) =>
          Boolean(target) &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable === true);
        const onKeyDown = (event) => {
          if ((event.code === 'Space' || event.key === ' ') && !isTyping(event.target)) {
            spaceRef.current = true;
          }
        };
        const onKeyUp = () => {
          spaceRef.current = false;
        };
        window.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('keyup', onKeyUp, true);
        return () => {
          window.removeEventListener('keydown', onKeyDown, true);
          window.removeEventListener('keyup', onKeyUp, true);
        };
      }, []);

      /* -------- pointer sessions -------- */

      const startSession = useCallback((spec) => {
        const move = (event) => {
          try {
            spec.move(event);
          } catch (error) {
            /* a failed move must not tear the editor down */
          }
        };
        const finish = (event) => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', finish);
          window.removeEventListener('pointercancel', finish);
          try {
            if (spec.end) spec.end(event);
          } catch (error) {
            /* ignore */
          }
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', finish);
        window.addEventListener('pointercancel', finish);
      }, []);

      const localPoint = useCallback((event) => {
        const viewport = viewportRef.current;
        if (!viewport) return { x: 0, y: 0 };
        const box = viewport.getBoundingClientRect();
        return { x: event.clientX - box.left, y: event.clientY - box.top };
      }, []);

      const worldPoint = useCallback(
        (event) => viewToWorld(localPoint(event), viewRef.current),
        [localPoint]
      );

      const hitTest = useCallback((point) => {
        const nodes = docRef.current.nodes;
        for (let i = nodes.length - 1; i >= 0; i -= 1) {
          const node = nodes[i];
          const size = nodeSize(node);
          if (
            point.x >= node.position.x &&
            point.x <= node.position.x + size.w &&
            point.y >= node.position.y &&
            point.y <= node.position.y + size.h
          ) {
            return node;
          }
        }
        return null;
      }, []);

      const beginNodeDrag = useCallback(
        (event, node) => {
          if (event.button !== 0) return;
          event.stopPropagation();
          const current = selRef.current;
          const already = current.kind === 'node' && current.ids.indexOf(node.id) >= 0;
          let ids;
          if (event.shiftKey) {
            ids = already ? current.ids.filter((id) => id !== node.id) : current.ids.concat([node.id]);
          } else {
            ids = already ? current.ids : [node.id];
          }
          setSelection({ kind: 'node', ids: ids, primary: node.id });
          if (ids.indexOf(node.id) < 0) return;
          const origin = { x: event.clientX, y: event.clientY };
          const scale = viewRef.current.k || 1;
          const origins = new Map();
          ids.forEach((id) => {
            const target = nodeById(docRef.current, id);
            if (target) origins.set(id, { x: target.position.x, y: target.position.y });
          });
          let moved = false;
          startSession({
            move: (moveEvent) => {
              const dx = (moveEvent.clientX - origin.x) / scale;
              const dy = (moveEvent.clientY - origin.y) / scale;
              if (!moved && Math.abs(dx) * scale < 3 && Math.abs(dy) * scale < 3) return;
              if (!moved) {
                moved = true;
                pushHistory(docRef.current);
              }
              applyLive((previous) =>
                Object.assign({}, previous, {
                  nodes: previous.nodes.map((candidate) => {
                    const start = origins.get(candidate.id);
                    if (!start) return candidate;
                    return Object.assign({}, candidate, {
                      position: {
                        x: clamp(Math.round(start.x + dx), MIN, MAX),
                        y: clamp(Math.round(start.y + dy), MIN, MAX)
                      }
                    });
                  })
                })
              );
            },
            end: () => {
              if (moved) setDirty(true);
            }
          });
        },
        [applyLive, pushHistory, setSelection, startSession]
      );

      /* -------- the legend: drag anywhere, hide, come back -------- */

      /** Keep the panel reachable: it may leave the viewport only by a sliver. */
      const settleLegend = useCallback((x, y) => {
        const viewport = viewportRef.current;
        const box = viewport && typeof viewport.getBoundingClientRect === 'function'
          ? viewport.getBoundingClientRect()
          : { width: 800, height: 600 };
        return clampLegendPlace(x, y, box);
      }, []);

      const moveLegend = useCallback(
        (event) => {
          if (event.button !== 0 && event.pointerType === 'mouse') return;
          event.preventDefault();
          event.stopPropagation();
          const viewport = viewportRef.current;
          if (!viewport || typeof viewport.getBoundingClientRect !== 'function') return;
          const box = viewport.getBoundingClientRect();
          /* measure the whole panel, not the grip that was grabbed */
          const panel = event.currentTarget && typeof event.currentTarget.closest === 'function'
            ? event.currentTarget.closest('.pg-legend')
            : null;
          const size = panel && typeof panel.getBoundingClientRect === 'function'
            ? panel.getBoundingClientRect()
            : { width: 200, height: 120 };
          const grabX = event.clientX - box.left;
          const grabY = event.clientY - box.top;
          /* where the panel's top-left sits relative to the pointer at the
           * moment of grabbing, so it moves with the cursor instead of
           * snapping its corner to it */
          const base = legend && !legend.hidden
            ? { x: legend.x, y: legend.y }
            : {
                x: Math.max(0, Math.round(box.width - size.width - 12)),
                y: Math.max(0, Math.round(box.height - size.height - 10))
              };
          const shiftX = base.x - grabX;
          const shiftY = base.y - grabY;
          const start = { x: event.clientX, y: event.clientY };
          let moved = false;
          startSession({
            move: (moveEvent) => {
              const dx = moveEvent.clientX - start.x;
              const dy = moveEvent.clientY - start.y;
              if (!moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
              moved = true;
              const next = settleLegend(
                moveEvent.clientX - box.left + shiftX,
                moveEvent.clientY - box.top + shiftY
              );
              setLegend({ x: next.x, y: next.y, hidden: false });
            },
            end: () => {
              if (!moved) return;
              setLegend((current) => {
                if (!current || current.hidden) return current;
                writeLegendPlace(current);
                return current;
              });
            }
          });
        },
        [legend, settleLegend, startSession]
      );

      /* The same move the drag makes, one arrow press at a time. It settles
       * through `settleLegend`, so a nudge cannot push the panel past the
       * viewport edge, and it writes the place the same way the drag does, so
       * the position survives a reload whichever way it was chosen. */
      const nudgeLegend = useCallback(
        (dx, dy) => {
          const viewport = viewportRef.current;
          if (!viewport || typeof viewport.getBoundingClientRect !== 'function') return;
          const box = viewport.getBoundingClientRect();
          setLegend((current) => {
            const visible = current && !current.hidden ? current : null;
            /* The panel, not the grip: a nudge keeps the whole box on screen. */
            const panel = viewport.querySelector ? viewport.querySelector('.pg-legend') : null;
            const size = panel && typeof panel.getBoundingClientRect === 'function'
              ? panel.getBoundingClientRect()
              : { width: 200, height: 120 };
            const base = visible
              ? { x: visible.x, y: visible.y }
              : {
                  x: Math.max(0, Math.round(box.width - size.width - 12)),
                  y: Math.max(0, Math.round(box.height - size.height - 10))
                };
            const next = settleLegend(base.x + dx, base.y + dy);
            const placed = { x: next.x, y: next.y, hidden: false };
            writeLegendPlace(placed);
            return placed;
          });
        },
        [settleLegend]
      );

      const hideLegend = useCallback(() => {
        legendFocusRef.current = 'show';
        setLegend((current) => {
          /* keep a real position if there is one; `null` records "never
           * placed", so showing it again returns to the default corner */
          const next = {
            x: current && Number.isFinite(current.x) ? current.x : null,
            y: current && Number.isFinite(current.y) ? current.y : null,
            hidden: true
          };
          writeLegendPlace(next);
          return next;
        });
      }, []);

      const showLegend = useCallback(() => {
        legendFocusRef.current = 'panel';
        setLegend((current) => {
          const next = current ? { x: current.x, y: current.y, hidden: false } : null;
          writeLegendPlace(next);
          return next;
        });
      }, []);

      /* Hiding the legend takes away the only way to bring it back, and the
       * pill that replaces it is a different element, so the press has to hand
       * focus over by name once the render has swapped them. */
      useEffect(() => {
        const want = legendFocusRef.current;
        if (!want) return;
        legendFocusRef.current = null;
        const root = rootRef.current;
        if (!root) return;
        const target = root.querySelector(
          want === 'show' ? '[data-pg="legend-show"]' : '[data-pg="legend-toggle"]'
        );
        if (target) target.focus({ preventScroll: true });
      }, [legend]);

      /* A window that shrinks must not strand a placed legend past the new
       * edge, where it would be unusable until the window grew again.
       *
       * Bound once and read through a ref: depending on `legend` would tear
       * down and re-add the listener on every pointer move of a drag. */
      const legendRef = useRef(legend);
      useEffect(() => {
        legendRef.current = legend;
      }, [legend]);
      useEffect(() => {
        const settle = () => {
          const current = legendRef.current;
          if (!current || current.hidden || !Number.isFinite(current.x)) return;
          const viewport = viewportRef.current;
          if (!viewport || typeof viewport.getBoundingClientRect !== 'function') return;
          const next = clampLegendPlace(current.x, current.y, viewport.getBoundingClientRect());
          if (next.x === current.x && next.y === current.y) return;
          setLegend({ x: next.x, y: next.y, hidden: false });
          writeLegendPlace({ x: next.x, y: next.y, hidden: false });
        };
        settle();
        if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
        window.addEventListener('resize', settle);
        return () => window.removeEventListener('resize', settle);
      }, []);

      /* One owner for "there is now a connection from A to B".
       *
       * Only the pointer could do this, and nothing else could: a keyboard
       * user, or anyone who finds dragging between two 12px dots unreliable,
       * had no way to connect two steps at all. The pane asks for this same
       * function now, so a connection made by pointing and one made by
       * choosing cannot pick different defaults or different ids. Returns the
       * new edge, or null when that pair cannot be connected.
       */
      const connect = useCallback(
        (fromId, toId) => {
          const previous = docRef.current;
          const fromNode = nodeById(previous, fromId);
          const toNode = nodeById(previous, toId);
          if (!fromNode || !toNode) return null;
          if (previous.edges.length >= MAX_EDGES) {
            setNotice({ kind: 'error', code: 'PLAN_GRAPH_TOO_MANY_EDGES', count: MAX_EDGES });
            return null;
          }
          const kind = defaultEdgeKind(previous, fromNode);
          if (toId === fromId && kind !== 'always') return null;
          const duplicate = previous.edges.some(
            (edge) => edge.from === fromId && edge.to === toId && edge.kind === kind
          );
          if (duplicate) return null;
          const edge = { id: nextEdgeId(previous), from: fromId, to: toId, kind: kind };
          if (kind === 'predicate') edge.condition = { tier: 'judged', text: '' };
          if (kind === 'option') {
            const count = previous.edges.filter(
              (item) => item.from === fromId && item.kind === 'option'
            ).length;
            edge.label = t('edgeKind.option') + ' ' + (count + 1);
          }
          commit((base) =>
            Object.assign({}, base, { edges: base.edges.concat([cloneEdge(edge)]) })
          );
          setSelection({ kind: 'edge', ids: [edge.id], primary: edge.id });
          return edge;
        },
        [commit, setSelection, t]
      );

      const beginEdgeDraft = useCallback(
        (event, node) => {
          if (event.button !== 0) return;
          event.stopPropagation();
          event.preventDefault();
          const start = worldPoint(event);
          setDraft({ from: node.id, x: start.x, y: start.y });
          startSession({
            move: (moveEvent) => {
              const point = worldPoint(moveEvent);
              setDraft({ from: node.id, x: point.x, y: point.y });
            },
            end: (endEvent) => {
              setDraft(null);
              const target = hitTest(worldPoint(endEvent));
              if (!target) return;
              connect(node.id, target.id);
            }
          });
        },
        [connect, hitTest, startSession, worldPoint]
      );

      const onBackgroundPointerDown = useCallback(
        (event) => {
          if (event.button === 2) return;
          /* Any press on the background dismisses the menu it may have opened:
             the menu is a question about a POINT, and the person has moved on. */
          setCtxMenu(null);
          const start = localPoint(event);
          /* A plain drag on the background PANS. It used to start a marquee,
             which meant the graph never moved on the gesture every diagram
             tool uses for exactly that, and people had to know about Alt or a
             held space bar before they could look around their own plan.
             Shift is now the marquee: selecting is the deliberate act, moving
             the view is not. Middle-drag, Alt-drag and space-drag stay as
             well, so nobody who learned the old way is stranded. */
          const pan =
            event.button === 1 ||
            event.altKey ||
            spaceRef.current ||
            (event.button === 0 && !event.shiftKey);
          if (pan) {
            event.preventDefault();
            userMovedRef.current = true;
            const base = Object.assign({}, viewRef.current);
            setPanning(true);
            /* A press that never travels is a CLICK, and a click on the
               background has always cleared the selection. Panning took that
               gesture over, so the deselect has to ride along with it —
               otherwise the inspector stays open on a node the person is no
               longer pointing at and there is no way to close it. */
            let travelled = false;
            startSession({
              move: (moveEvent) => {
                const dx = moveEvent.clientX - event.clientX;
                const dy = moveEvent.clientY - event.clientY;
                if (!travelled && Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
                travelled = true;
                setView({ tx: base.tx + dx, ty: base.ty + dy, k: base.k });
              },
              end: () => {
                setPanning(false);
                if (!travelled) setSelection({ kind: 'node', ids: [], primary: null });
              }
            });
            return;
          }
          const additive = true;
          const baseIds = selRef.current.kind === 'node' ? selRef.current.ids.slice() : [];
          setMarquee({ x: start.x, y: start.y, w: 0, h: 0 });
          startSession({
            move: (moveEvent) => {
              const point = localPoint(moveEvent);
              setMarquee({
                x: Math.min(start.x, point.x),
                y: Math.min(start.y, point.y),
                w: Math.abs(point.x - start.x),
                h: Math.abs(point.y - start.y)
              });
            },
            end: (endEvent) => {
              setMarquee(null);
              const point = localPoint(endEvent);
              const screenBox = {
                x: Math.min(start.x, point.x),
                y: Math.min(start.y, point.y),
                w: Math.abs(point.x - start.x),
                h: Math.abs(point.y - start.y)
              };
              const view2 = viewRef.current;
              const topLeft = viewToWorld({ x: screenBox.x, y: screenBox.y }, view2);
              const box = {
                x: topLeft.x,
                y: topLeft.y,
                w: screenBox.w / view2.k,
                h: screenBox.h / view2.k
              };
              const hits = docRef.current.nodes
                .filter((node) => rectsOverlap(box, nodeRect(node)))
                .map((node) => node.id);
              const ids = additive ? unique(baseIds.concat(hits)) : hits;
              setSelection({ kind: 'node', ids: ids, primary: ids.length === 1 ? ids[0] : null });
            }
          });
        },
        [localPoint, setSelection, startSession]
      );

      /* -------- mutations -------- */

      /**
       * Right-click builds the plan where the pointer already is.
       *
       * Before this the only way to add a step was a toolbar button that put a
       * task in the middle of the screen and left the person to drag it, and
       * the only way to change a step's kind was two disclosure clicks into the
       * inspector. Both are the same question - "what kind of step goes here
       * instead?" - so both are answered from one menu, at the target.
       */
      const onContextMenu = useCallback(
        (event) => {
          event.preventDefault();
          event.stopPropagation();
          const point = worldPoint(event);
          const node = hitTest(point);
          const local = localPoint(event);
          setCtxMenu({
            x: local.x,
            y: local.y,
            world: point,
            nodeId: node ? node.id : null,
            nodeKind: node ? node.kind : null
          });
        },
        [hitTest, localPoint, worldPoint]
      );

      const closeCtxMenu = useCallback(() => setCtxMenu(null), []);

      /* A menu that opens without taking the caret is a menu the keyboard
       * cannot use: measured before this, the arrows after a right-click moved
       * the selection BEHIND the open menu, and Escape closed the whole thing
       * from a distance. So opening moves the caret to the first item, the
       * arrows walk the items, and closing puts the caret back on the canvas
       * where it was. */
      useEffect(() => {
        if (!ctxMenu) return undefined;
        const focusFirst = () => {
          const menu = ctxRef.current;
          if (!menu) return;
          const first = menu.querySelector('[role="menuitemradio"]:not([disabled])');
          if (first) first.focus({ preventScroll: true });
        };
        focusFirst();
        /* The menu is positioned from a press, so it can land partly off the
           right or bottom edge. Nudging it back inside is cheap and stops a
           menu opened at the edge from being unreadable. */
        const menu = ctxRef.current;
        if (menu) {
          const box = menu.getBoundingClientRect();
          const overX = box.right - window.innerWidth;
          const overY = box.bottom - window.innerHeight;
          if (overX > 0) menu.style.left = Math.max(0, menu.offsetLeft) - overX - 6 + 'px';
          if (overY > 0) menu.style.top = Math.max(0, menu.offsetTop) - overY - 6 + 'px';
        }

        const onDown = (event) => {
          const menu = ctxRef.current;
          if (menu && menu.contains(event.target)) return;
          setCtxMenu(null);
        };
        const onKey = (event) => {
          const menu = ctxRef.current;
          if (!menu) return;
          const items = Array.prototype.slice.call(
            menu.querySelectorAll('[role="menuitemradio"]:not([disabled])')
          );
          if (!items.length) return;
          const here = items.indexOf(document.activeElement);
          const go = (to) => {
            event.preventDefault();
            event.stopPropagation();
            items[(to + items.length) % items.length].focus({ preventScroll: true });
          };
          if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
            go(here < 0 ? 0 : here + 1);
            return;
          }
          if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
            go(here < 0 ? -1 : here - 1);
            return;
          }
          if (event.key === 'Home') return go(0);
          if (event.key === 'End') return go(-1);
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            setCtxMenu(null);
            const root = rootRef.current;
            if (root) root.focus({ preventScroll: true });
            return;
          }
          if (event.key === 'Tab') {
            /* A menu is not a room to get lost in; Tab out of it dismisses it
               rather than walking off into a menu nobody can see. */
            setCtxMenu(null);
          }
        };
        document.addEventListener('pointerdown', onDown, true);
        document.addEventListener('keydown', onKey, true);
        return () => {
          document.removeEventListener('pointerdown', onDown, true);
          document.removeEventListener('keydown', onKey, true);
        };
      }, [ctxMenu]);

      /**
       * The keyboard's way into the same menu, at the step the caret is on.
       *
       * A pointer says where it wants the menu by being there; a caret has to
       * be asked. The selected step answers that question, and when nothing is
       * selected the middle of the visible canvas does — the same place the
       * toolbar button drops a new step, so both entries agree.
       */
      const openCtxMenuFromCaret = useCallback(() => {
        const box = viewportRef.current ? viewportRef.current.getBoundingClientRect() : null;
        const selected = selRef.current.primary
          ? (docRef.current.nodes || []).filter((node) => node.id === selRef.current.primary)[0]
          : null;
        let local = { x: box ? box.width / 2 : 0, y: box ? box.height / 2 : 0 };
        if (selected && selected.position) {
          const v = viewRef.current;
          local = {
            x: selected.position.x * v.k + v.tx,
            y: selected.position.y * v.k + v.ty
          };
        }
        setCtxMenu({
          x: local.x,
          y: local.y,
          world: viewToWorld(local, viewRef.current),
          nodeId: selected ? selected.id : null,
          nodeKind: selected ? selected.kind : null
        });
      }, []);

      const ctxItems = useCallback((menu) => ctxMenuItems(menu, t), [t]);

      /**
       * One step, of a stated kind, centred on a point in WORLD space. The
       * toolbar button and the right-click menu both come through here, so a
       * new step is built one way: a person should never be able to reach a
       * kind from one entry point and not the other.
       */
      const createNodeAt = useCallback(
        (world, kind) => {
          const previous = docRef.current;
          /* Measured at 80 steps: the press did nothing at all — no step, no
           * sentence, and the button stayed enabled, so the only reading was
           * that the editor had stopped working. The server refuses the same
           * graph with `too_many_nodes`, which means the person would have
           * found out only by saving. The ceiling is stated where it is hit. */
          if (previous.nodes.length >= MAX_NODES) {
            setNotice({ kind: 'error', code: 'PLAN_GRAPH_TOO_MANY_NODES', count: MAX_NODES });
            return;
          }
          const want = NODE_KINDS.indexOf(kind) >= 0 ? kind : 'task';
          const center = world || { x: 120, y: 120 };
          /* The default name is not the kind: the kind is already a chip on
           * the card and the id is derived from this name, so naming a step
           * after its kind made a fresh card say "Task" three times and left
           * every new step looking like a duplicate of the last. */
          const title = nextNodeTitle(previous, t('editor.newStep'));
          const id = nextNodeId(previous, title, want);
          const node = {
            id: id,
            kind: want,
            title: title,
            instruction: '',
            acceptance: null,
            tools: null,
            position: freeSpot(previous.nodes, {
              x: clamp(Math.round(center.x - NODE_W / 2), MIN, MAX),
              y: clamp(Math.round(center.y - NODE_H / 2), MIN, MAX)
            }),
            note: null
          };
          commit((base) => Object.assign({}, base, { nodes: base.nodes.concat([node]) }));
          setSelection({ kind: 'node', ids: [node.id], primary: node.id });
          setFocusToken((value) => value + 1);
        },
        [commit, setSelection, t]
      );

      const addNode = useCallback(() => {
        const viewport = viewportRef.current;
        let center = { x: 120, y: 120 };
        if (viewport) {
          const box = viewport.getBoundingClientRect();
          center = viewToWorld({ x: box.width / 2, y: box.height / 2 }, viewRef.current);
        }
        createNodeAt(center, 'task');
      }, [createNodeAt, viewToWorld]);

      /**
       * Turn one step into another kind without losing its wiring.
       *
       * A decision's branches are only legal ON a decision, and every other
       * kind may hold at most one success/failure/always edge — so the two
       * directions need different repairs:
       *
       *   * leaving a decision: each branch keeps its label as the TEXT of a
       *     judged predicate, which is what "take this edge when the check
       *     named here holds" means. Nothing is dropped and nothing refuses.
       *   * becoming a decision: a decision with fewer than two branches is
       *     not a decision, so this is the one change that is refused, with a
       *     sentence that says what to add first.
       */
      const changeKind = useCallback(
        (id, kind) => {
          const previous = docRef.current;
          if (NODE_KINDS.indexOf(kind) < 0) return;
          const node = previous.nodes.find((entry) => entry.id === id);
          if (!node || node.kind === kind) return;
          const exits = previous.edges.filter((edge) => edge.from === id);
          if (kind === 'decide' && exits.length < 2) {
            setNotice({ code: 'PLAN_GRAPH_DECIDE_NEEDS_BRANCHES' });
            return;
          }
          commit((base) =>
            Object.assign({}, base, {
              nodes: base.nodes.map((entry) =>
                entry.id === id ? cloneNode(Object.assign({}, entry, { kind })) : entry
              ),
              edges:
                node.kind === 'decide'
                  ? base.edges.map((edge) => {
                      if (edge.from !== id || edge.kind !== 'option') return edge;
                      const label = typeof edge.label === 'string' ? edge.label.trim() : '';
                      const next = Object.assign({}, edge, {
                        kind: 'predicate',
                        condition: { tier: 'judged', text: label }
                      });
                      delete next.label;
                      return cloneEdge(next);
                    })
                  : base.edges
            })
          );
        },
        [commit]
      );

      const deleteSelection = useCallback(() => {
        const current = selRef.current;
        if (!current.ids.length) return;
        if (current.kind === 'edge') {
          const ids = current.ids.slice();
          commit((base) =>
            Object.assign({}, base, { edges: base.edges.filter((edge) => ids.indexOf(edge.id) < 0) })
          );
        } else {
          const ids = current.ids.slice();
          commit((base) =>
            Object.assign({}, base, {
              nodes: base.nodes.filter((node) => ids.indexOf(node.id) < 0),
              edges: base.edges.filter(
                (edge) => ids.indexOf(edge.from) < 0 && ids.indexOf(edge.to) < 0
              )
            })
          );
        }
        setSelection({ kind: 'node', ids: [], primary: null });
        /* A deleted step cannot come back, so the text held for it must not
         * outlive it: a draft with no pane to reopen would keep the band
         * telling the reader to save a step that no longer exists. */
        if (current.kind !== 'edge') {
          const gone = current.ids.map((id) => 'pg-node-' + id + '-');
          setDrafts((previous) => {
            let changed = false;
            const next = {};
            Object.keys(previous).forEach((key) => {
              if (gone.some((prefix) => key.indexOf(prefix) === 0)) changed = true;
              else next[key] = previous[key];
            });
            return changed ? next : previous;
          });
        }
        /* Delete takes its own button away with the selection, and focus went
         * with it: measured, a keyboard delete left the caret on `<body>`, so
         * the next arrow key scrolled the page instead of moving between
         * steps. The canvas is where the work is and it is focusable, so the
         * press puts the caret back in it. */
        if (rootRef.current) rootRef.current.focus({ preventScroll: true });
      }, [commit, rootRef, setSelection, setDrafts]);

      const updateNode = useCallback(
        (id, patch) => {
          commit((base) =>
            Object.assign({}, base, {
              nodes: base.nodes.map((node) =>
                node.id === id ? cloneNode(Object.assign({}, node, patch)) : node
              )
            })
          );
        },
        [commit]
      );

      /**
       * The plan's own framing. `meta` is a frozen key set on the host, so the
       * patch is merged here rather than replaced — dropping `enforcement`
       * would silently turn an advisory plan into an enforcing one.
       */
      const updateMeta = useCallback(
        (patch) => {
          commit((base) => {
            const meta = Object.assign({}, base.meta || {});
            Object.keys(patch).forEach((key) => {
              const value = patch[key];
              if (value === null || value === undefined || value === '') delete meta[key];
              else meta[key] = value;
            });
            return Object.assign({}, base, { meta: meta });
          });
        },
        [commit]
      );

      /* Committing on blur, not on every keystroke: a sentence should be one
       * undo step, and a revision per character would make Save meaningless. */
      const commitFraming = useCallback(
        (patch) => {
          const next = Object.assign({}, framing, patch);
          setFraming(next);
          /* Clicking in and out of a field without typing must not mark the plan
           * dirty: that would demand a save for a no-op and, mid-run, would hit
           * the save lock for nothing. */
          if (next.start === framingStart && next.expectedResult === framingExpected) return;
          updateMeta({ start: next.start, expectedResult: next.expectedResult });
        },
        [framing, framingStart, framingExpected, updateMeta]
      );

      const draftFraming = useCallback(() => {
        if (framingBusy) return;
        if (typeof props.onFrame !== 'function') {
          setFramingNote({ kind: 'error', message: t('error.PLAN_GRAPH_NO_MODEL') });
          return;
        }
        setFramingBusy(true);
        setFramingNote(null);
        Promise.resolve()
          .then(() =>
            props.onFrame({
              title: doc.title || '',
              /* An explicit goal when one is half-written, so the model is
               * steered by what the person already said rather than inventing
               * a fresh goal in its place. */
              goal: [framing.start, framing.expectedResult].filter(Boolean).join('\n'),
              start: framing.start,
              expectedResult: framing.expectedResult
            })
          )
          .then((result) => {
            if (!framingAliveRef.current) return;
            const got = result && result.framing ? result.framing : null;
            if (!got) {
              setFramingNote({ kind: 'error', message: t('error.PLAN_GRAPH_NO_MODEL') });
              return;
            }
            setFraming({ start: got.start, expectedResult: got.expectedResult });
            updateMeta({ start: got.start, expectedResult: got.expectedResult });
            setFramingNote({ kind: 'ok', message: t('editor.phraseApplied') });
            /* The row was only ever here to get a goal written down; it is
             * written down now, so it steps out of the way and says so where
             * the row cannot take the sentence with it. */
            setFramingOpen(false);
            setNotice({ kind: 'ok', message: t('editor.phraseApplied') });
          })
          .catch((error) => {
            if (!framingAliveRef.current) return;
            setFramingNote({ kind: 'error', message: refusalText(error, t) });
          })
          .then(() => {
            if (framingAliveRef.current) setFramingBusy(false);
          });
      }, [framingBusy, framing, doc.title, props.onFrame, updateMeta, t]);

      const updateEdge = useCallback(
        (id, patch) => {
          commit((base) =>
            Object.assign({}, base, {
              edges: base.edges.map((edge) =>
                edge.id === id ? cloneEdge(Object.assign({}, edge, patch)) : edge
              )
            })
          );
        },
        [commit]
      );

      const runAutoLayout = useCallback(() => {
        commit((base) => autoLayout(base));
        window.requestAnimationFrame(() => fitToView());
      }, [commit, fitToView]);

      /* -------- host round trips -------- */

      const reportError = useCallback((error) => {
        if (!mountedRef.current) return;
        const code = error && typeof error.code === 'string' ? error.code : null;
        setNotice({
          kind: 'error',
          code: code,
          message: error && error.message ? String(error.message) : '',
          details: error && error.details ? error.details : null
        });
      }, []);

      /* A decision the host accepted. Both buttons used to resolve with no
       * repaint at all, so the review bar stayed over a graph that had already
       * started running, and the only way to find out was to reload. */
      const announce = useCallback((result) => {
        if (!mountedRef.current) return;
        const message = result && result.message ? String(result.message) : '';
        if (!message) return;
        setNotice({ kind: 'ok', message: message });
      }, []);

      /* Tick once a second while a call is outstanding, so the wait can be
       * reported rather than merely felt. The interval is cleared in the
       * effect's own cleanup, which is the only place it can be: `runBusy` is
       * a callback and has no unmount of its own. */
      useEffect(() => {
        if (!busy) {
          if (waitSeconds !== 0) setWaitSeconds(0);
          return undefined;
        }
        const started = Date.now();
        const timer = setInterval(() => {
          if (!mountedRef.current) return;
          setWaitSeconds(Math.round((Date.now() - started) / 1000));
        }, 1000);
        return () => clearInterval(timer);
      }, [busy]);

      /* Run one host call and name it while it is outstanding, so the control
       * that started it can say what it is waiting for. Written as a wrapper
       * rather than four more setBusy pairs because the four callers differ
       * only in which string they hand it. */
      const runBusy = useCallback(async (name, work) => {
        setBusyCall(name);
        setBusy(true);
        try {
          return await work();
        } finally {
          if (mountedRef.current) {
            setBusy(false);
            setBusyCall('');
          }
        }
      }, []);

      const save = useCallback(async () => {
        if (busy) return;
        const problems = validateGraph(docRef.current);
        if (problems.length) {
          setNotice({ kind: 'error', code: 'PLAN_GRAPH_INVALID', count: problems.length, problems: problems });
          return;
        }
        setNotice(null);
        try {
          await runBusy('save', async () => {
            const result = await props.onSave(cloneDoc(docRef.current));
            const next = Object.assign({}, docRef.current, {
              id: result && result.graphId ? result.graphId : docRef.current.id,
              revision:
                result && Number.isFinite(result.revision) ? result.revision : docRef.current.revision
            });
            docRef.current = next;
            if (mountedRef.current) {
              setDoc(next);
              setDirty(false);
            }
          });
        } catch (error) {
          reportError(error);
        }
      }, [busy, props.onSave, reportError, runBusy]);

      /* Leaving the document replaces the working copy wholesale, so the two
       * presses are: the first says what is about to go, the second goes.
       * Mirrors the plan index's row delete, which has the same shape for the
       * same reason — there is no undo for a reload. */
      const refresh = useCallback(() => {
        if (busy) return;
        /* A reload replaces the working copy, and a box in the pane holding
         * text the document does not have is part of it. Refused with the
         * sentence the decision buttons use, rather than silently. */
        if (paneDirty) {
          setNotice({ kind: 'wait', message: t('editor.paneDirty') });
          return;
        }
        if (!dirtyRef.current) {
          setConfirmRefresh(false);
          if (typeof props.onRefresh === 'function') props.onRefresh();
          return;
        }
        if (!confirmRefresh) {
          setConfirmRefresh(true);
          return;
        }
        setConfirmRefresh(false);
        if (typeof props.onRefresh === 'function') props.onRefresh();
      }, [busy, confirmRefresh, paneDirty, props.onRefresh, setNotice, t]);

      /* The refresh button, built here so the armed pair can wrap together.
       * Measured at 390: with the two buttons as siblings the row broke between
       * them, so `Cancel` sat at the end of the first line and the question it
       * answers started the second. */
      const refreshButton = h(
        'button',
        {
          type: 'button',
          className: cx('pg-btn', confirmRefresh ? 'pg-btn--danger' : ''),
          'data-pg': confirmRefresh ? 'refresh-confirm' : 'refresh',
          onClick: refresh,
          disabled: busy,
          title: confirmRefresh ? t('action.discardChanges') : t('action.refresh'),
          'aria-label': confirmRefresh ? t('action.discardChanges') : t('action.refresh')
        },
        confirmRefresh ? t('action.discardChanges') : t('action.refresh')
      );

      /* Approve is the one press whose answer starts a run, so it cannot be
       * the one press that skips the check. Measured before this line existed:
       * press Add node, and the document grows a step with no instruction. Save
       * on that document answers "The plan has 2 problem(s). Fix them, then save
       * or approve it." and sends nothing. Approve on the *same* document sent
       * all 7 nodes to `onApprove` and painted "Approved." — the editor told a
       * person their plan was accepted while its own banner still said it was
       * not savable.
       *
       * `onApprove` saves before it approves (see `client.js`), so the host
       * would refuse it and the refusal would arrive as a raw error instead of
       * the bulleted list the same defect produces on the Save path. Checking
       * here means both presses say the same thing about the same document. */
      const approve = useCallback(async () => {
        if (busy) return;
        /* A sentence in the box means "something should change", and Approve
         * is the press that says nothing should. Asking once costs a press in
         * the rare case and names the contradiction; approving straight through
         * cost the sentence and said nothing. */
        if (reviewNote.trim() && !approveAsked) {
          setApproveAsked(true);
          return;
        }
        setApproveAsked(false);
        const problems = validateGraph(docRef.current);
        if (problems.length) {
          setNotice({ kind: 'error', code: 'PLAN_GRAPH_INVALID', count: problems.length, problems: problems });
          return;
        }
        setNotice(null);
        try {
          await runBusy('approve', async () => {
            const result = await props.onApprove(cloneDoc(docRef.current));
            announce(result);
          });
        } catch (error) {
          reportError(error);
        }
      }, [announce, approveAsked, busy, props.onApprove, reportError, reviewNote, runBusy]);

      const reject = useCallback(async () => {
        if (busy) return;
        setNotice(null);
        try {
          await runBusy('reject', async () => {
            const result = await props.onReject(reviewNote.trim());
            announce(result);
            /* The note is delivered now, so leaving it in the box means the
             * next review opens pre-filled with the previous round's feedback
             * and a single Enter sends it again. */
            if (mountedRef.current) {
              setReviewNote('');
              if (reviewInputRef.current) reviewInputRef.current.focus({ preventScroll: true });
            }
          });
        } catch (error) {
          reportError(error);
        }
      }, [announce, busy, props.onReject, reportError, reviewNote, runBusy]);

      /* -------- keyboard -------- */

      const onKeyDown = useCallback(
        (event) => {
          const target = event.target;
          const typing =
            Boolean(target) &&
            (target.tagName === 'INPUT' ||
              target.tagName === 'TEXTAREA' ||
              target.tagName === 'SELECT' ||
              target.isContentEditable === true);
          /* A control that carries its own Enter has to keep it. This handler
           * is a prop on the root, so a key pressed on a focused button
           * bubbles here too — and the Enter branch below preventDefaults
           * unconditionally, which meant every button in the toolbar and the
           * pane was dead to Enter. Measured with real key events: Enter on
           * `add-node` left the node count at 6 and fired no click at all,
           * while Space on the same button added the node; Enter on
           * `expand-toggle` and on the overflow button did nothing. The menu
           * items only worked because the `[role="menu"]` guard returns before
           * this branch. Space was never ours, which is why the defect hid
           * behind it. */
          const interactive =
            Boolean(target) &&
            typeof target.closest === 'function' &&
            Boolean(
              target.closest(
                'button, a[href], summary, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="tab"]'
              )
            );
          const mod = event.metaKey || event.ctrlKey;
          if (mod && !typing && (event.key === 'z' || event.key === 'Z')) {
            event.preventDefault();
            if (event.shiftKey) redo();
            else undo();
            return;
          }
          if (mod && !typing && (event.key === 'y' || event.key === 'Y')) {
            event.preventDefault();
            redo();
            return;
          }
          if (mod && (event.key === 's' || event.key === 'S')) {
            event.preventDefault();
            save();
            return;
          }
          /* Escape is the one key a text field cannot keep. It leaves the field
           * first, and only then does the next Escape mean "close the editor".
           * This has to sit ABOVE the typing guard: that guard exists so that
           * typing an "n" into an instruction does not add a step, and Escape
           * is not typing. Below the guard, the blur branch was unreachable —
           * measured in a real browser, Escape with the caret in a box did
           * nothing at all, and every shortcut stayed dead until the person
           * clicked somewhere else.
           *
           * Blur alone is not enough, and this is the second half of the same
           * defect: `blur()` hands focus to the document body, which is OUTSIDE
           * this root, so the root's keydown handler stops receiving keys. The
           * first Escape left a reader with a field they had left and a canvas
           * that no longer answered any shortcut — measured live, Ctrl+Z after
           * Escape did nothing. Taking focus back to the root is what makes
           * "leave the field" mean "and now the canvas is yours again". */
          if (event.key === 'Escape' && typing) {
            event.preventDefault();
            event.stopPropagation();
            if (target && typeof target.blur === 'function') target.blur();
            const root = rootRef.current;
            if (root && typeof root.focus === 'function') {
              try {
                root.focus();
              } catch (error) {
                /* focus is a nicety, never a failure */
              }
            }
            return;
          }
          if (typing) return;
          /* Arrow keys cycle the selection. Tab used to do this, and it was a
           * keyboard trap: the canvas root is the only tabbable thing inside
           * the dialog, so with the caret on it, Tab re-selected the next card
           * and focus never moved — measured, forty presses, focus on the root
           * frame every time, and the eight controls after it in DOM order were
           * reachable only by Shift+Tab, in reverse and blind. A canvas is a
           * grid; the arrows move through it, and Tab means Tab again. */
          /* A caret inside a menu belongs to the menu. This handler is a prop
           * on the canvas root, so the key reaches it only after bubbling out
           * of the menu; the overflow menu's own handler already stops the
           * arrows, which is why this guard is the second line and not the
           * first. It is here because the first line belongs to one menu:
           * anything else that announces `role="menu"` inherits this canvas's
           * arrow keys unless the canvas declines them. Measured before the
           * menu had a handler of its own: ArrowDown in the open menu moved
           * the selection behind it. */
          if (target && target.closest && target.closest('[role="menu"]')) return;
          /* The keyboard's ContextMenu gesture. Both spellings exist and mean
           * the same thing — Shift+F10 on every desktop, and a dedicated key
           * on some keyboards — and neither had ever opened the menu, because
           * only a pointer could. */
          if (
            !typing &&
            ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu')
          ) {
            event.preventDefault();
            openCtxMenuFromCaret();
            return;
          }
          if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
            if (!docRef.current.nodes.length) return;
            event.preventDefault();
            cycleSelection(1);
            return;
          }
          if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
            if (!docRef.current.nodes.length) return;
            event.preventDefault();
            cycleSelection(-1);
            return;
          }
          if ((event.key === 'n' || event.key === 'N') && !mod && !event.altKey) {
            event.preventDefault();
            addNode();
            return;
          }
          if ((event.key === 'l' || event.key === 'L') && !mod && !event.altKey) {
            event.preventDefault();
            runAutoLayout();
            return;
          }
          if (event.key === 'Enter' && !interactive) {
            event.preventDefault();
            if (!selRef.current.primary) cycleSelection(1);
            setFocusToken((value) => value + 1);
            return;
          }
          if (event.key === 'Delete' || event.key === 'Backspace') {
            event.preventDefault();
            deleteSelection();
            return;
          }
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            /* A menu over the canvas swallows the first Escape: closing the
             * whole editor because a person meant "close that menu" is a
             * destructive reading of an ambiguous key. */
            if (ctxMenu) {
              setCtxMenu(null);
              return;
            }
            if (moreMenu) {
              setMoreMenu(false);
              return;
            }
            /* An armed discard is also a thing to back out of, and it is the
             * most destructive of the three: closing the editor instead would
             * both throw away the plan and look like the confirmation worked. */
            if (confirmRefresh) {
              setConfirmRefresh(false);
              return;
            }
            /* Escape asks the same door the cross does, and it never discards:
             * on a clean document it leaves, and on a dirty one the door shows
             * the warning instead. Pressing it again takes the warning back —
             * an armed close is a question, and Escape is how people answer
             * "no". Letting it confirm would make the shortcut for backing out
             * the shortcut for losing work. */
            if (closeArmedRef.current && typeof props.onDisarmClose === 'function') {
              props.onDisarmClose();
              return;
            }
            /* Escape closes the panel the caret is in; the canvas underneath is
             * not what is being put down. The pane takes 300px out of a 1280px
             * canvas, and a pointer could already give that back by pressing the
             * empty background — measured, a keyboard that opened a step with
             * Enter had no way back except leaving the editor, which is the
             * wrong reading of the key. Only from inside the pane, and only once
             * a field being typed into has let go: that branch is above and
             * blurs first, so a draft survives the first press. */
            if (
              selRef.current.primary &&
              event.target &&
              typeof event.target.closest === 'function' &&
              event.target.closest('.pg-side')
            ) {
              setSelection({ kind: 'node', ids: [], primary: null });
              return;
            }
            props.onClose();
            return;
          }
          if (event.key === '+' || event.key === '=') {
            event.preventDefault();
            zoomBy(1.15);
            return;
          }
          if (event.key === '-' || event.key === '_') {
            event.preventDefault();
            zoomBy(1 / 1.15);
            return;
          }
          if (event.key === '0') {
            event.preventDefault();
            fitFromButton();
          }
        },
        [
          addNode,
          confirmRefresh,
          ctxMenu,
          cycleSelection,
          deleteSelection,
          fitFromButton,
          moreMenu,
          props,
          redo,
          runAutoLayout,
          save,
          undo,
          zoomBy
        ]
      );

      /* -------- derived -------- */

      const nodeStates = useMemo(() => deriveNodeStates(doc), [doc]);
      const edgeStates = useMemo(() => deriveEdgeStates(doc), [doc]);
      /* The entry point is derived from the edges on every render, so the badge
       * on the node and the `meta.start` line can never disagree with the
       * wiring the user is looking at. */
      const startId = useMemo(() => startNodeId(doc), [doc]);
      /* Every place the plan can finish. A set, because a fork may leave more
       * than one leaf behind and the canvas has to say so on each of them. */
      const endIds = useMemo(() => endNodeIds(doc), [doc]);
      const flagged = useMemo(() => violationNodes(doc), [doc]);
      const nodeMap = useMemo(() => {
        const map = new Map();
        doc.nodes.forEach((node) => map.set(node.id, node));
        return map;
      }, [doc.nodes]);

      /* Edges that share both endpoints draw on top of each other and their
       * labels print in the same place. Group them once per document so the
       * geometry can bow them apart; `parallelOf` then answers "which of the
       * group am I, out of how many" for any single edge. */
      const parallelGroups = useMemo(() => {
        const groups = new Map();
        doc.edges.forEach((edge) => {
          const key = edge.from + '\u0000' + edge.to;
          const list = groups.get(key);
          if (list) list.push(edge.id);
          else groups.set(key, [edge.id]);
        });
        return groups;
      }, [doc.edges]);

      const parallelOf = useCallback(
        (edge) => {
          const list = parallelGroups.get(edge.from + '\u0000' + edge.to) || [];
          const index = list.indexOf(edge.id);
          return { index: index < 0 ? 0 : index, count: list.length };
        },
        [parallelGroups]
      );

      const selectionNode =
        sel.kind === 'node' && sel.primary ? nodeMap.get(sel.primary) || null : null;
      const selectionEdge = sel.kind === 'edge' && sel.primary ? edgeById(doc, sel.primary) : null;
      /* Every other step, and whether this one already points at it. The pane
       * turns this into a list, so connecting two steps does not require a
       * drag between two 12px dots. */
      const connectTargets = useMemo(() => {
        if (!selectionNode) return [];
        const outgoing = (Array.isArray(doc.edges) ? doc.edges : []).filter(
          (edge) => edge.from === selectionNode.id
        );
        return (Array.isArray(doc.nodes) ? doc.nodes : [])
          .filter((candidate) => candidate.id !== selectionNode.id)
          .map((candidate) => ({
            id: candidate.id,
            title: candidate.title || candidate.id,
            kind: candidate.kind,
            linked: outgoing.some((edge) => edge.to === candidate.id)
          }));
      }, [doc, selectionNode]);

      /* The wires that already touch this step, both directions. The pane could
       * add a connection and never list one: seeing or changing an existing one
       * meant finding a 1.5px line on the canvas. Each row here is that line as
       * a press, so the pane and the canvas agree about what is attached. */
      const wiresFor = useMemo(() => {
        if (!selectionNode) return { from: [], to: [] };
        const edges = Array.isArray(doc.edges) ? doc.edges : [];
        const titleOf = (id) => {
          const found = nodeMap.get(id);
          return found ? found.title || found.id : id;
        };
        return {
          from: edges
            .filter((edge) => edge.to === selectionNode.id)
            .map((edge) => ({
              id: edge.id,
              kind: edge.kind,
              label: edge.label || null,
              title: titleOf(edge.from)
            })),
          to: edges
            .filter((edge) => edge.from === selectionNode.id)
            .map((edge) => ({
              id: edge.id,
              kind: edge.kind,
              label: edge.label || null,
              title: titleOf(edge.to)
            }))
        };
      }, [doc, selectionNode, nodeMap]);

      const branchesFor = useCallback(
        (node) =>
          doc.edges
            .filter((edge) => edge.from === node.id && edge.kind === 'option')
            .map((edge) => edge.label || t('edgeKind.option')),
        [doc.edges, t]
      );

      const gridStyle = useMemo(() => {
        const size = GRID * view.k;
        return {
          backgroundImage:
            'linear-gradient(to right, var(--dsw-alias-border-l1) 1px, transparent 1px),' +
            'linear-gradient(to bottom, var(--dsw-alias-border-l1) 1px, transparent 1px)',
          backgroundSize: size + 'px ' + size + 'px',
          backgroundPosition: view.tx + 'px ' + view.ty + 'px',
          opacity: 0.5
        };
      }, [view]);

      const runStatus = doc.run && typeof doc.run.status === 'string' ? doc.run.status : 'review';

      /* A run that has a cursor has started, and a plan sent back before its
       * first step has not. The band said "the run has not started" whenever a
       * goal was stated, which is true only before step one: a run holding at
       * step four already disproves it with its own cursor. Read here, next to
       * the status, so the sentence and the graph cannot disagree. */
      const runStarted = !!(doc.run && typeof doc.run.cursor === 'string' && doc.run.cursor);
      /* A plan with no stated goal cannot be reviewed: there is nothing to
       * approve and nothing to send back with a sentence. Measured on the
       * first screen a person meets, the band read "Waiting for your
       * decision" over a plan holding one placeholder step, the note box
       * invited a line that no action could use, and Approve was the
       * loudest enabled control on the screen. */
      const goalStated = ['start', 'expectedResult'].every((key) => {
        const value = doc.meta && doc.meta[key];
        return typeof value === 'string' && value.trim() !== '';
      });
      /* Drafting reads the steps, so a plan whose only instruction is still the
       * seed sentence has nothing to draft from. Measured on a brand-new plan:
       * the button sat beside two empty fields, over the placeholder the host
       * itself wrote, and the only thing a press could do was fail. */
      const seeded = t('editor.newStepInstruction');
      const draftable = doc.nodes.some((node) => {
        const instruction = String((node && node.instruction) || '').trim();
        return instruction && instruction !== seeded;
      });
      const inReview = runStatus === 'review';
      /* Keep planning hands the host the sentence in the box and nothing else,
       * so an empty box used to send an empty answer. It was fixed by disabling
       * the button, which fixed the write and created a worse one: a disabled
       * button is not in the tab order, so the sentence explaining why could be
       * read by nobody on a keyboard -- measured, Tab from the note box went
       * straight to Approve and the `title` was never announced. */
      const keepBlocked = busy || paneDirty || !reviewNote.trim();
      /* The node the run is standing on, and whether that node is a person's
       * decision rather than the model's next move. Derived from the graph the
       * user is looking at, not from a separate state read, so the control can
       * never appear for a graph that is not on screen. */
      const cursorNode = doc.run && doc.run.cursor ? nodeMap.get(doc.run.cursor) || null : null;
      const onGate = runStatus === 'running' || runStatus === 'blocked';
      const waitingOnHuman = onGate && cursorNode !== null && cursorNode.kind === 'human';
      /* A host refusal arrives as `{code, message, details}` from `reportError`,
       * while a local validation failure arrives as `{code, count, problems}`.
       * Reading only `notice.count` meant the host's INVALID painted
       * "The graph was not saved: 0 problems." above a message that said
       * "2 problem(s)" — a banner arguing with itself. The count is taken from
       * whichever producer supplied it, and only then defaulted. */
      const noticeProblems = Array.isArray(notice && notice.problems)
        ? notice.problems
        : notice && notice.details && Array.isArray(notice.details.problems)
          ? notice.details.problems
          : null;
      /* This was the fourth hand-rolled spelling of the same sentence: its own
       * key, its own count, and a `{revision}` that fell back to `doc.revision`
       * — the number on screen, which for a stale-revision refusal is exactly
       * the one that is out of date. A `notice` already carries `code`,
       * `details`, `count` and `message`, which is everything `refusalText`
       * reads, so the banner asks the helper like every other surface does. */
      /* A success notice carries `message` and no code: the host already wrote
       * the sentence ("Approved. The run starts at node ..."), and there is
       * nothing to fill in. A refusal goes through the helper. */
      const noticeText = notice
        ? notice.kind === 'ok' || notice.kind === 'wait'
          ? String(notice.message || '')
          : notice.code
            ? refusalText(notice, t)
            : t('error.generic')
        : '';

      /* The canvas is one focus stop and the arrow keys move between steps,
         which makes it a composite widget: without aria-activedescendant a
         screen reader has no way to know the arrows did anything. Measured in
         the accessibility tree before this line existed, the group was
         `focusable=true focused=true` with no activedescendant and no live
         region, so every arrow press was silent. The id points at the card,
         which is a child of this group. */
      const activeId =
        sel.kind === 'node' && sel.primary && nodeMap.get(sel.primary)
          ? 'pg-opt-' + sel.primary
          : sel.kind === 'edge' && sel.primary && edgeById(doc, sel.primary)
            ? 'pg-opt-' + sel.primary
            : null;

      /* Every option the listbox owns, steps and connections together. The
         edges are drawn in a sibling <svg>, so they are not children of the
         listbox and a reader would never reach them; `aria-owns` is the only
         relation that spans the two. */
      const ownedIds = doc.nodes
        .map((node) => 'pg-opt-' + node.id)
        .concat(doc.edges.map((edge) => 'pg-opt-' + edge.id))
        .join(' ');

      return h(
        'div',
        {
          className: 'pg-root',
          ref: rootRef,
          /* The canvas root is one focus stop and its shortcuts live on it.
           * It used to drop to -1 while a sheet covered it, because a caret
           * with nothing to see under it is worse than no stop at all; the
           * sheet no longer covers anything (it is a sibling above the canvas),
           * so the root is always tabbable and the shortcuts always reachable. */
          tabIndex: 0,
          role: 'group',
          'aria-label': t('editor.canvas'),
          'aria-activedescendant': activeId || undefined,
          onKeyDown: onKeyDown
        },
        h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
        /* A plan waiting for a decision says so first, takes the sentence that
         * explains why it was sent back, and offers the two answers to it. It
         * is one row on purpose: the question, the reason and the answer are
         * read together or not at all. */
        runStatus === 'review'
          ? h(
              'div',
              { className: 'pg-review' },
              h(
                'div',
                { className: 'pg-review-text' },
                h('span', { className: 'pg-review-title' }, t('review.title')),
                h(
                  'span',
                  { className: 'pg-review-pending' },
                  /* A decision is only offered once the row that asks for the
                   * goal is closed, so the sentence that explains the decision
                   * waits with it: with the row open there is a `Done` in sight
                   * and nothing to decide yet. */
                  goalStated && framingOpen
                    ? null
                    : goalStated
                      ? t(runStarted ? 'review.pendingMid' : 'review.pending')
                      : t('review.noGoal')
                )
              ),
              goalStated && !framingOpen &&
                h('span', { className: 'pg-review-ask' }, t('review.feedbackLabel')),
              goalStated && !framingOpen &&
                h('input', {
                type: 'text',
                className: 'pg-review-input',
                'data-pg': 'review-note',
                ref: reviewInputRef,
                value: reviewNote,
                maxLength: 280,
                placeholder: t('review.feedbackPlaceholder'),
                'aria-label': t('review.feedbackLabel'),
                onChange: (event) => {
                  setReviewNote(event.target.value);
                  setApproveAsked(false);
                },
                onKeyDown: (event) => {
                  if (event.key !== 'Enter' || busy) return;
                  /* Enter in an empty box used to send `reject ""`: measured,
                   * a press on a focused box with nothing typed answered the
                   * host with an empty reason and sent the plan back with
                   * nothing to act on. The box's own placeholder says what it
                   * is for, and pressing Keep planning is still a deliberate
                   * way to reject without a note, so the keystroke asks for a
                   * line instead of spending the decision. */
                  if (!reviewNote.trim()) return;
                  event.preventDefault();
                  reject();
                }
              }),
              /* A band that asks for a decision the plan cannot support
                 offers the field instead: with the goal row closed there is
                 nothing else on this screen that says where a goal goes. */
              !goalStated && !framingOpen
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'pg-btn',
                      'data-pg': 'review-set-goal',
                      onClick: () => setFramingOpen(true)
                    },
                    t('action.goal')
                  )
                : null,
              /* The decision sits beside the sentence that explains it. Both
                 buttons used to live at the far end of the toolbar, two rows
                 below this box: measured at 1280 the note box ended at x=1268
                 of the row while `approve` began at x=1172 of the NEXT row, so
                 answering a review meant crossing the window to press a button
                 that answered a sentence typed somewhere else. */
              h(
                'div',
                { className: 'pg-review-actions' },
                goalStated && !framingOpen &&
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'pg-btn',
                    'data-pg': 'keep-planning',
                    onClick: (event) => {
                      if (!keepBlocked) {
                        reject();
                        return;
                      }
                      /* It stays pressable so it stays reachable, and a press
                       * is answered with the step that is missing: the pane's
                       * unsaved box is a different place from this one, so it
                       * says so instead of moving the caret here. */
                      event.preventDefault();
                      if (paneDirty) {
                        setNotice({ kind: 'wait', message: t('editor.paneDirty') });
                        return;
                      }
                      if (reviewInputRef.current) reviewInputRef.current.focus({ preventScroll: true });
                    },
                    disabled: busy,
                    'aria-disabled': keepBlocked ? 'true' : undefined,
                    /* The reason travels with the control, not only in its
                     * `title`: `aria-disabled` keeps it in the tab order, so a
                     * keyboard reaches the button and hears the sentence. */
                    title: paneDirty
                      ? t('editor.paneDirty')
                      : reviewNote.trim()
                        ? undefined
                        : t('review.noteRequired')
                  },
                  busyCall === 'reject' ? t('action.keeping') : t('action.keepPlanning')
                ),
                goalStated && !framingOpen &&
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'pg-btn pg-btn--primary',
                    'data-pg': 'approve',
                    /* The same shape Keep planning already had. `disabled` took
                     * the button out of the tab order, so the only copy of the
                     * reason was a `title` a keyboard never hears: measured, a
                     * press with an unsaved box in the pane left Approve
                     * greyed out and silent. It stays in the tab order now and
                     * answers a press with the step that is missing. */
                    onClick: (event) => {
                      if (paneDirty) {
                        event.preventDefault();
                        setNotice({ kind: 'wait', message: t('editor.paneDirty') });
                        return;
                      }
                      approve();
                    },
                    disabled: busy,
                    'aria-disabled': paneDirty ? 'true' : undefined,
                    title: paneDirty
                      ? t('editor.paneDirty')
                      : approveAsked
                        ? t('review.noteUnsent')
                        : undefined
                  },
                  busyCall === 'approve'
                    ? t('action.approving')
                    : approveAsked
                      ? t('action.approveAnyway')
                      : t('action.approve')
                )
              )
            )
          : null,
        /* The framing: where this plan starts and what it must produce.
         * Above the toolbar because it describes the whole plan, and always
         * present because a plan with no stated start is the thing this
         * editor exists to make visible. */
        /* The goal is an edit, not a billboard. This row used to print the
         * plan's start and expected result across the top of the canvas on
         * every screen, under two labels and beside a button: measured at 1280
         * on the review route it was a 39px band whose whole content was
         * sentences the plan itself is made of, and the plan's first step says
         * the same thing one band lower. It now renders only while someone is
         * changing the goal -- opened from the overflow menu, or by itself on a
         * plan that has no goal to read yet. At rest the editor spends nothing
         * on repeating the plan back to the person who wrote it. */
        framingOpen
          ? h(
            'div',
            { className: 'pg-frame' },
            h(
              'label',
              { className: 'pg-frame-field' },
              h('span', { className: 'pg-frame-label' }, t('editor.startField')),
              h('input', {
                className: 'pg-frame-input',
                'data-pg': 'frame-start',
                ref: frameStartRef,
                type: 'text',
                value: framing.start,
                placeholder: t('editor.startHint'),
                maxLength: 400,
                'aria-label': t('editor.startField'),
                onChange: (event) => setFraming(Object.assign({}, framing, { start: event.target.value })),
                onFocus: () => {
                  framingFocusRef.current += 1;
                },
                onBlur: () => {
                  framingFocusRef.current = Math.max(0, framingFocusRef.current - 1);
                  commitFraming({});
                },
                onKeyDown: (event) => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                }
              })
            ),
            h(
              'label',
              { className: 'pg-frame-field' },
              h('span', { className: 'pg-frame-label' }, t('editor.expectedResult')),
              h('input', {
                className: 'pg-frame-input',
                'data-pg': 'frame-expected',
                type: 'text',
                value: framing.expectedResult,
                placeholder: t('editor.expectedResultHint'),
                maxLength: 400,
                'aria-label': t('editor.expectedResult'),
                onChange: (event) =>
                  setFraming(Object.assign({}, framing, { expectedResult: event.target.value })),
                onFocus: () => {
                  framingFocusRef.current += 1;
                },
                onBlur: () => {
                  framingFocusRef.current = Math.max(0, framingFocusRef.current - 1);
                  commitFraming({});
                },
                onKeyDown: (event) => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                }
              })
            ),
            framingOpen && draftable && props.onFrame
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'pg-btn pg-frame-draft',
                    /* Its own hook, distinct from the inspector's `frame-run`: the
                     * two buttons look identical and do different things. This one
                     * drafts from what the row above is showing; the inspector's
                     * drafts from what the document has committed. */
                    'data-pg': 'frame-draft',
                    onClick: draftFraming,
                    disabled: framingBusy,
                    title: t('action.framing')
                  },
                  framingBusy ? t('editor.phraseWorking') : t('action.framing')
                )
              : null,
            h(
              'button',
              {
                type: 'button',
                className: 'pg-btn',
                'data-pg': 'frame-close',
                /* This press ends the edit, and the row leaves with it. The
                 * word it carries used to be `Close`, 12px from the end of a
                 * row that belongs to the plan, one line above a toolbar that
                 * holds the plan: the word every window uses for "put this
                 * away", attached to a press that only ends an edit. `Done`
                 * says what it does and nothing it does not.
                 *
                 * The other half of the old ternary, `frame-open`, was dead: the
                 * row renders only while the edit is open, so the button could
                 * never be painted in its closed state. tests/controls.mjs
                 * reported it as a control nothing presses; it was a control
                 * nothing can. */
                'aria-label': t('action.done'),
                title: t('action.done'),
                onClick: () => setFramingOpen(false)
              },
              t('action.done')
            ),
            framingNote
              ? h(
                  'span',
                  {
                    className: cx(
                      'pg-frame-note',
                      framingNote.kind === 'ok' ? 'pg-frame-note--ok' : 'pg-frame-note--error'
                    ),
                    role: 'status'
                  },
                  framingNote.message
                )
              : null
            )
          : null,
        h(
          'header',
          { className: 'pg-bar' },
          /* identity: what this is, and what state it is in */
          h(
            'div',
            { className: 'pg-bar-lead' },
            /* Narrow bars truncate this to keep the actions on one line, so the
             * full name stays a hover (or long-press) away. */
            h(
              'span',
              { className: 'pg-bar-title', title: doc.title || t('editor.title') },
              doc.title || t('editor.title')
            ),
            /* The mode used to be a bordered chip on this line, at the same
               weight as the run status beside it. Measured at 1280 it held 54px
               of the lead and never changed: the loudest thing in the row was
               the fact that nothing had happened. It is a setting, not an
               event, so it moved down into the provenance line where it still
               reads at every width, and the run status is now the only badge
               here. */
            /* Every state but review is stated only here, so the chip stays.
               In review it would be the second `In review` on the same screen
               forty pixels apart: the band above already opens with the words,
               over the sentence that explains them, and a chip repeating a
               heading it sits under is decoration. */
            /* A run standing on a human gate is `running` in the data, but it
               cannot move until a person says so — and the bar offers a primary
               that reads `Continue the run` two hundred pixels to the right. Two
               answers to "is this moving?" on one line, measured at 1280 on
               `graph=release-gate`: chip `Running`, primary `Continue the run`.
               The chip says what the person has to do; the button says what
               pressing it does. */
            runStatus === 'review'
              ? null
              : waitingOnHuman
                ? h(
                    'span',
                    { className: 'pg-chip pg-chip--waiting', title: t('card.gated', { node: cursorNode.title || cursorNode.id }) },
                    t('editor.waitingOnYou')
                  )
                : h('span', { className: 'pg-chip pg-chip--' + runStatus }, t('runStatus.' + runStatus))
          ),
          /* provenance, deliberately quieter than the identity above */
          h(
            'span',
            { className: 'pg-bar-meta' },
            /* The mode, the revision, and the one fact that is not the
             * default. The node and edge counts were dropped from here
             * because the legend and the overlay both already state them.
             * `Saved` was dropped because it is the resting state: the line
             * says `Unsaved changes` when there is something to save and is
             * silent when there is not, which is the same rule the bar's
             * buttons follow. `advisory` is tinted because it is the mode
             * where a gate warns instead of denying. */
            /* Each fact is its own span so a narrow bar can drop one without
             * leaving a separator behind: the dots are painted between
             * siblings in CSS, not typed into the text. */
            props.mode
              ? h(
                  'span',
                  {
                    className: cx('pg-bar-mode', props.mode === 'advisory' && 'pg-bar-mode--advisory'),
                    /* `Enforce` and `Advisory` are one word each for two
                     * different promises about what a gate does, and a word is
                     * not enough to tell them apart. The sentence is the
                     * tooltip so the bar does not grow a second line to say it. */
                    title: t(props.mode === 'advisory' ? 'mode.advisoryHint' : 'mode.enforceHint')
                  },
                  t('mode.' + props.mode)
                )
              : null,
            /* A plan starts on revision 1, so the first draft saying so is a
             * number nobody can act on. From the second revision it is the
             * fact that says the plan was reworked. */
            doc.revision > 1
              ? h('span', { className: 'pg-bar-rev' }, t('editor.revision', { revision: doc.revision }))
              : null,
            dirty ? h('span', { className: 'pg-bar-dirty' }, t('editor.dirty')) : null
          ),
          h('span', { className: 'pg-bar-gap' }),
          /* The bar keeps only what a person reaches for while looking at the
             plan: add, delete, fit, and the commit actions. Undo/redo, layout
             and zoom moved into one overflow menu — every one of them already
             has a keyboard shortcut, so nothing lost its only way in. */
          h(
            'div',
            { className: 'pg-group' },
            /* An empty plan already offers this one action in the middle of
               the canvas, where the person is looking. Measured on the empty
               route, the bar repeated it 400px up the window, so the plan that
               has nothing on it showed the same button twice. The bar keeps its
               copy from the first step on. */
            doc.nodes.length
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'pg-btn',
                    'data-pg': 'add-node',
                    onClick: addNode,
                    'aria-keyshortcuts': 'N',
                    /* At the ceiling the button says so before it is pressed,
                     * and still answers a press with the reason. `aria-disabled`
                     * rather than `disabled`, so the control keeps its place in
                     * the tab ring and can be asked why. */
                    'aria-disabled': doc.nodes.length >= MAX_NODES ? 'true' : undefined,
                    title: doc.nodes.length >= MAX_NODES ? t('error.PLAN_GRAPH_TOO_MANY_NODES', { count: MAX_NODES }) : undefined
                  },
                  t('action.addNode')
                )
              : null,
            /* Delete is not in this row, and the reason is a measurement:
             * gated on a selection it changed the width of a group anchored
             * to the right edge, so selecting a step slid Add step 60px left
             * and left Delete standing in the pixels Add step had just
             * occupied. The row now keeps its geometry and Delete sits at the
             * end of the view actions in the menu, where a row of text can
             * say what it removes. The Delete key is unchanged. */
            h(
              'button',
              {
                type: 'button',
                className: cx('pg-btn', 'pg-btn--icon', moreMenu && 'is-on'),
                'data-pg': 'more',
                ref: menuButtonRef,
                onClick: () => setMoreMenu(!moreMenu),
                title: t('action.more'),
                'aria-label': t('action.more'),
                'aria-expanded': moreMenu,
                'aria-haspopup': 'menu'
              },
              '\u22ef'
            ),
            /* An armed discard had exactly one way out: Escape, which is a
             * key nobody is told about. The arm is a question, so it carries
             * its own answer beside it, and the two travel inside one box: a
             * row that breaks between a question and its own answer is two
             * buttons that look unrelated. It exists only while the question
             * is open, so it costs nothing at rest. */
            confirmRefresh
              ? h(
                  'span',
                  { className: 'pg-armed' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'pg-btn',
                      'data-pg': 'refresh-cancel',
                      onClick: () => setConfirmRefresh(false),
                      disabled: busy
                    },
                    t('action.cancel')
                  ),
                  refreshButton
                )
              : refreshButton,
            moreMenu
              ? h(
                  'div',
                  { className: 'pg-menu', role: 'menu', ref: menuRef, 'aria-label': t('action.more') },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'pg-menu-item',
                      'data-pg': 'undo',
                      'aria-keyshortcuts': 'Control+Z',
                      role: 'menuitem',
                      onClick: () => {
                        setMoreMenu(false);
                        undo();
                      },
                      disabled: !history.past.length
                    },
                    t('action.undo'),
                    h('span', { className: 'pg-menu-key' }, 'Ctrl+Z')
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'pg-menu-item',
                      'data-pg': 'redo',
                      'aria-keyshortcuts': 'Control+Shift+Z',
                      role: 'menuitem',
                      onClick: () => {
                        setMoreMenu(false);
                        redo();
                      },
                      disabled: !history.future.length
                    },
                    t('action.redo'),
                    h('span', { className: 'pg-menu-key' }, 'Ctrl+Shift+Z')
                  ),
                  h('div', { className: 'pg-menu-sep' }),
                  /* The goal row is an edit now, not a band: it is not on the
                   * canvas at rest, so this is the only way back to the two
                   * sentences for a plan that already states them. */
                  !framingOpen
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'pg-menu-item',
                          'data-pg': 'goal-edit',
                          role: 'menuitem',
                          onClick: () => {
                            setMoreMenu(false);
                            /* The same request the old row button made: a press
                             * that opens the fields is a request to type in
                             * them, and the effect that moves the caret only
                             * fires on a press. */
                            frameFocusRef.current = true;
                            setFramingOpen(true);
                          }
                        },
                        t('action.goal')
                      )
                    : null,
                  /* Two groups, not one list: what changes the plan and what
                   * changes the view of it. The first one holds `Edit goal`
                   * and, when a step is selected, `Delete`; the second is
                   * everything below this line. */
                  h('div', { className: 'pg-menu-sep' }),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'pg-menu-item',
                      'data-pg': 'auto-layout',
                      'aria-keyshortcuts': 'L',
                      role: 'menuitem',
                      onClick: () => {
                        setMoreMenu(false);
                        runAutoLayout();
                      }
                    },
                    t('action.autoLayout'),
                    h('span', { className: 'pg-menu-key' }, 'L')
                  ),
                  /* Fit belongs with the other view actions, not beside Add
                   * node. It has always had `0`, so nothing lost its only way
                   * in, and the bar stopped offering two buttons of equal
                   * weight for one thing a person does occasionally. */
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'pg-menu-item',
                      'data-pg': 'fit',
                      'aria-keyshortcuts': '0',
                      role: 'menuitem',
                      onClick: () => {
                        setMoreMenu(false);
                        fitFromButton();
                      }
                    },
                    t('action.fitToView'),
                    h('span', { className: 'pg-menu-key' }, '0')
                  ),
                  /* Both steps carry `role="menuitem"`: a control inside
                     `role="menu"` with no item role is one the menu's own arrow
                     walk steps over — measured, the menu painted eight buttons
                     and reported six. */
                  h(
                    'div',
                    { className: 'pg-menu-row' },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'pg-menu-step',
                        'data-pg': 'zoom-out',
                        role: 'menuitem',
                        'aria-keyshortcuts': '-',
                        onClick: () => zoomBy(1 / 1.15),
                        title: t('action.zoomOut'),
                        'aria-label': t('action.zoomOut')
                      },
                      '\u2212'
                    ),
                    h('span', { className: 'pg-menu-zoom' }, Math.round(view.k * 100) + '%'),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'pg-menu-step',
                        'data-pg': 'zoom-in',
                        role: 'menuitem',
                        'aria-keyshortcuts': '+',
                        onClick: () => zoomBy(1.15),
                        title: t('action.zoomIn'),
                        'aria-label': t('action.zoomIn')
                      },
                      '+'
                    )
                  ),
                  h(
                    'button',
                    {
                      className: 'pg-menu-item',
                      'data-pg': 'legend-visibility',
                      role: 'menuitem',
                      onClick: () => {
                        setMoreMenu(false);
                        if (legend && legend.hidden) showLegend();
                        else hideLegend();
                      }
                    },
                    legend && legend.hidden ? t('action.showLegend') : t('action.hideLegend')
                  ),
                  sel.ids.length ? h('div', { className: 'pg-menu-sep' }) : null,
                  /* What the bar lost, the menu keeps: one verb, one row, and
                   * only while there is a step to remove. Last on purpose --
                   * it is the only row here that changes the plan instead of
                   * the view of it. */
                  sel.ids.length
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'pg-menu-item',
                          'data-pg': 'delete',
                          'aria-keyshortcuts': 'Delete Backspace',
                          role: 'menuitem',
                          onClick: () => {
                            setMoreMenu(false);
                            deleteSelection();
                          }
                        },
                        t('action.deleteStep'),
                        h('span', { className: 'pg-menu-key' }, 'Del')
                      )
                    : null
                )
              : null
          ),
          /* commit: what changes the stored graph, last so the eye lands on it
             after reading the state above. A review decision is not here: it
             belongs to the sentence that explains it, in the row above. */
          h(
            'div',
            { className: 'pg-group pg-group--end' },
            /* The one control that has to exist outside the toolbar's usual
               shape: a run standing on a human node cannot move until a person
               says so, and before this the only way to say so lived in a strip
               under the chat. `approve` already sends the cursor node when the
               run is live, which is exactly the release the host performs. */
            waitingOnHuman
              ? h(
                  'button',
                  { type: 'button', className: 'pg-btn pg-btn--primary', 'data-pg': 'release-gate', onClick: approve, disabled: busy },
                  busyCall === 'approve' ? t('action.approving') : t('action.releaseGate')
                )
              : null,
            /* Only offered while there is something to save. A primary
             * button greyed out for the whole life of a clean plan was the
             * loudest thing in the bar and the least useful; `Ctrl+S` saves
             * from anywhere, and the button arrives the moment the plan
             * differs from the file. */
            busy || dirty
              ? h(
                  'button',
                  {
                    type: 'button',
                    /* One primary action per screen. In review the bar already
                     * carries `Approve`, and approving sends the document the
                     * page holds, so saving is not on that path: measured on a
                     * dirty review route, two filled buttons sat 45px apart and
                     * competed for the same press. Save keeps its weight when it
                     * is the only thing to do. */
                    className: inReview ? 'pg-btn' : 'pg-btn pg-btn--primary',
                    'data-pg': 'save',
                    onClick: save,
                    disabled: busy,
                    'aria-keyshortcuts': 'Control+S'
                  },
                  busyCall === 'save' ? t('action.saving') : t('action.save')
                )
              : null,
          )
        ),
        h(
          'div',
          { className: 'pg-body' },
          h(
            'div',
            {
              className: cx('pg-viewport', panning && 'is-panning'),
              ref: viewportRef,
              onPointerDown: onBackgroundPointerDown,
              onContextMenu: onContextMenu
            },
            /* Notices used to sit in the flow between the toolbar and the
             * canvas, so the moment an action produced one every card moved
             * down by its height. Measured on a refused save: `.pg-body` went
             * from top 84 to 153 and stayed there, which puts the next click
             * 69px above the step the user aimed at. A notice is a report
             * about an action, not part of the layout, so it now floats over
             * the top of the canvas and the graph stays where it was left.
             *
             * The role follows what the sentence is for: `alert` interrupts
             * for a problem (a refused save is the one case the user must
             * act on), `status` waits its turn for a result. Until this the
             * error banner had no live role at all, so a refused save was
             * silent to anything reading the page aloud. */
            waitSeconds >= 4 || notice
              ? h(
                  'div',
                  { className: 'pg-notices' },
                  waitSeconds >= 4
                    ? h(
                        'div',
                        { className: 'pg-banner pg-banner--wait', role: 'status' },
                        h('div', null, t('editor.waiting', { seconds: waitSeconds }))
                      )
                    : null,
                  notice
                    ? h(
                        'div',
                        {
                          className: cx(
                            'pg-banner',
                            notice.kind === 'ok'
                              ? 'pg-banner--ok'
                              : notice.kind === 'wait'
                                ? 'pg-banner--wait'
                                : 'pg-banner--error'
                          ),
                          role:
                            notice.kind === 'ok' || notice.kind === 'wait' ? 'status' : 'alert'
                        },
                        h(
                          'div',
                          null,
                          h('div', null, noticeText),
                          noticeProblems !== null && noticeProblems.length
                            ? h(
                                'ul',
                                { className: 'pg-banner-list' },
                                noticeProblems
                                  .slice(0, BANNER_PROBLEMS)
                                  .map((problem, index) =>
                                    h(
                                      'li',
                                      { key: 'problem-' + index },
                                      problem && problem.nodeId
                                        ? h(
                                            'button',
                                            {
                                              type: 'button',
                                              className: 'pg-banner-jump',
                                              'data-pg': 'problem-jump',
                                              'data-node-id': problem.nodeId,
                                              onClick: () => focusNode(problem.nodeId)
                                            },
                                            problemLabel(problem)
                                          )
                                        : problemLabel(problem)
                                    )
                                  )
                                  .concat(
                                    noticeProblems.length > BANNER_PROBLEMS
                                      ? [
                                          h(
                                            'li',
                                            { key: 'problem-more', className: 'pg-meta' },
                                            t('editor.moreProblems', {
                                              count: noticeProblems.length - BANNER_PROBLEMS
                                            })
                                          )
                                        ]
                                      : []
                                  )
                              )
                            : null,
                          notice.message && notice.message !== noticeText
                            ? h('div', { className: 'pg-meta' }, notice.message)
                            : null
                        ),
                        /* A refusal used to be persistent with no way to put
                         * it down: the only thing that cleared it was another
                         * action, and the action the sentence asks for is a
                         * fix, not another action. */
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'pg-banner-close',
                            'data-pg': 'notice-dismiss',
                            'aria-label': t('action.dismissNotice'),
                            onClick: () => setNotice(null)
                          },
                          '\u00d7'
                        )
                      )
                    : null
                )
              : null,
            h('div', { className: 'pg-grid', style: gridStyle }),
            h(
              'svg',
              { className: 'pg-edges' },
              h(
                'g',
                { transform: 'translate(' + view.tx + ' ' + view.ty + ') scale(' + view.k + ')' },
                doc.edges.map((edge) => {
                  const geometry = edgeGeometry(
                    nodeMap.get(edge.from),
                    nodeMap.get(edge.to),
                    parallelOf(edge)
                  );
                  if (!geometry) return null;
                  const fromNode = nodeMap.get(edge.from);
                  const toNode = nodeMap.get(edge.to);
                  return h(EdgeShape, {
                    key: edge.id,
                    edge: edge,
                    geometry: geometry,
                    state: edgeStates.get(edge.id) || 'untaken',
                    selected: sel.kind === 'edge' && sel.ids.indexOf(edge.id) >= 0,
                    t: t,
                    label: edgeOptionName(
                      edge,
                      t,
                      (fromNode && (fromNode.title || fromNode.id)) || edge.from,
                      (toNode && (toNode.title || toNode.id)) || edge.to
                    ),
                    onPointerDown: (event) => {
                      event.stopPropagation();
                      setSelection({ kind: 'edge', ids: [edge.id], primary: edge.id });
                    }
                  });
                }),
                draft
                  ? (function drawDraft() {
                      const fromNode = nodeMap.get(draft.from);
                      if (!fromNode) return null;
                      const p = outPort(fromNode);
                      const reach = Math.max(56, Math.abs(draft.x - p.x) * 0.45);
                      const d =
                        'M ' + p.x + ' ' + p.y +
                        ' C ' + (p.x + reach) + ' ' + p.y +
                        ' ' + (draft.x - reach) + ' ' + draft.y +
                        ' ' + draft.x + ' ' + draft.y;
                      return h(
                        'g',
                        { className: 'pg-edge pg-edge--draft' },
                        h('path', { className: 'pg-edge-line', d: d })
                      );
                    })()
                  : null
              )
            ),
            h(
              'div',
              {
                className: 'pg-world',
                role: 'listbox',
                /* A listbox with no name is announced as "list box" and
                   nothing else, so a reader landing on it cannot tell this
                   from any other list on the page. Measured in the
                   accessibility tree: `listbox name=""`, seven options. The
                   name says what the list holds and how many, which is the
                   only description the widget itself can honestly give. */
                'aria-label': t('editor.canvasList', {
                  steps: doc.nodes.length,
                  edges: doc.edges.length
                }),
                'aria-multiselectable': 'true',
                /* The connections are painted in a sibling <svg>, not inside
                   this listbox, so nothing in the tree says they belong to it
                   and a reader walking the list never reaches them. `aria-owns`
                   is the only relation that spans the two containers. Without
                   it the fix above is invisible to everybody who is not using
                   a pointer: the groups are options, and no list admits them. */
                'aria-owns': ownedIds || undefined,
                /* `--pg-scale` is what lets a grab area be written in screen
                   pixels inside a scaled world; see `.pg-port--out::after`. */
                style: {
                  transform: 'translate(' + view.tx + 'px, ' + view.ty + 'px) scale(' + view.k + ')',
                  '--pg-scale': String(view.k)
                }
              },
              doc.nodes.map((node) =>
                h(NodeCard, {
                  key: node.id,
                  node: node,
                  t: t,
                  isStart: node.id === startId,
                  isEnd: endIds.has(node.id),
                  state: nodeStates.get(node.id) || 'pending',
                  selected: sel.kind === 'node' && sel.ids.indexOf(node.id) >= 0,
                  violation: flagged.has(node.id),
                  branches: node.kind === 'decide' ? branchesFor(node) : null,
                  onPointerDown: (event) => beginNodeDrag(event, node),
                  onDoubleClick: (event) => {
                    event.stopPropagation();
                    setSelection({ kind: 'node', ids: [node.id], primary: node.id });
                    setFocusToken((value) => value + 1);
                  },
                  onPortPointerDown: (event) => beginEdgeDraft(event, node)
                })
              )
            ),
            /* The labels live in their own <svg> above the cards, not in the
               wire layer, because the wire layer is a sibling that paints
               BEFORE `.pg-world`: every plate whose midpoint landed under a
               card was covered by it. Measured on release-gate-review, the
               "ship without a smoke" plate sat 100% under the gate card — the
               predicate that sends the run back was invisible.
               Only the LABELS are lifted. The wires stay below on purpose: a
               wire is a long thin line, and drawn over a card it would strike
               through the title it connects. The plates share this layer's
               transform, so no label moves: `tests/parallel-edges.mjs` pins the
               lone-edge label to the exact midpoint and the two-edge pair to
               20px apart, and both still hold.
               The cost is honest and small: a plate over a card now hides the
               letters underneath it. Measured as real ink, not box area, that
               is 7.4 x 2.0px of one title's corner. */
            h(
              'svg',
              { className: 'pg-edge-labels', 'aria-hidden': 'true' },
              h(
                'g',
                { transform: 'translate(' + view.tx + ' ' + view.ty + ') scale(' + view.k + ')' },
                doc.edges.map((edge) => {
                  const geometry = edgeGeometry(
                    nodeMap.get(edge.from),
                    nodeMap.get(edge.to),
                    parallelOf(edge)
                  );
                  if (!geometry) return null;
                  return h(
                    'g',
                    { key: 'label-' + edge.id },
                    edgeLabelNode(edge, geometry, t)
                  );
                })
              )
            ),
            marquee
              ? h('div', {
                  className: 'pg-marquee',
                  style: { left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }
                })
              : null,
            /* A plan reaches this with its last step deleted, and the sentence
             * named a button at the far end of the bar. The button sits in the
             * middle of the empty canvas now: the one thing to do, where the
             * person is already looking. */
            doc.nodes.length
              ? null
              : h(
                  'div',
                  { className: 'pg-empty' },
                  h(
                    'div',
                    { className: 'pg-empty-inner' },
                    h('span', null, t('editor.emptyGraph')),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'pg-btn pg-btn--primary',
                        'data-pg': 'empty-add',
                        onClick: addNode
                      },
                      t('action.addNode')
                    )
                  )
                ),
            /* A plan wider than the canvas says so, and offers the one action
             * that shows the rest. Without it "fit" looks broken in a small
             * window: it stops at a legible scale and the plan keeps going
             * under the edge with nothing to say it does. */
            clipped && doc.nodes.length
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'pg-clipped',
                    'data-pg': 'clipped',
                    onClick: showEverything,
                    title: t('action.fitToView')
                  },
                  t('editor.clipped')
                )
              : null,
            h(CtxMenu, {
              menu: ctxMenu,
              menuRef: ctxRef,
              t: t,
              items: ctxItems(ctxMenu),
              onPick: (kind) => {
                const menu = ctxMenu;
                closeCtxMenu();
                if (!menu) return;
                if (menu.nodeId) changeKind(menu.nodeId, kind);
                else createNodeAt(menu.world, kind);
              }
            }),
            h(Legend, {
              t: t,
              place: legend,
              open: legendOpen,
              onToggle: () => setLegendOpen((value) => !value),
              onDragStart: moveLegend,
              onNudge: nudgeLegend,
              onHide: hideLegend,
              onShow: showLegend
            })
          ),
          /*
           * The pane exists when there is something in it. With nothing
           * selected it used to paint a 336px column of `bg-layer-1` holding
           * one grey line, "Select a node to edit it." — measured at 1280px,
           * that is 23% of the window spent on a sentence that describes the
           * pane rather than the plan, beside a canvas that was fitting five
           * cards where six fit. A hint about a pane is worth half a second on
           * an empty canvas; it is not worth a quarter of every screen. The
           * canvas is the whole surface until something is picked, and clicking
           * a card is how you pick it.
           */
          selectionNode || selectionEdge
            ? h(
                'aside',
                { className: 'pg-side' },
                Inspector
                  ? h(Inspector, {
                      t: t,
                      node: selectionNode,
                      edge: selectionEdge,
                      nodeState: selectionNode ? nodeStates.get(selectionNode.id) || 'pending' : null,
                      focusToken: focusToken,
                      connectTargets: connectTargets,
                      canConnect: doc.edges.length < MAX_EDGES,
                      edgeLimit: MAX_EDGES,
                      wires: selectionNode ? wiresFor : null,
                      onSelectEdge: (id) => setSelection({ kind: 'edge', ids: [id], primary: id }),
                      onConnect: (fromId, toId) => connect(fromId, toId),
                      onUpdateNode: updateNode,
                      onChangeKind: changeKind,
                      onUpdateEdge: updateEdge,
                      onDelete: deleteSelection,
                      onExpand: props.onExpand,
                      onFrame: props.onFrame,
                      /* The cross is the one exit that throws the box away on
                       * purpose. With text in it, it says so instead: Revert and
                       * Submit are both one press away, and the pane's own
                       * cross should not be the one control that discards
                       * silently. */
                      onDismiss: () => {
                        if (paneDirty) {
                          setNotice({ kind: 'wait', message: t('editor.paneDirty') });
                          return;
                        }
                        setSelection({ kind: 'node', ids: [], primary: null });
                      },
                      onDirty: markDraft,
                      drafts: drafts
                    })
                  : null
              )
            : null
        )
      );
    }

    return {
      NAME: 'plan-graph.canvas',
      CSS: CSS,
      Canvas: Canvas,
      NODE_W: NODE_W,
      NODE_H: NODE_H,
      CtxMenu: CtxMenu,
      ctxMenuItems: ctxMenuItems,
      normaliseDoc: normaliseDoc,
      cloneDoc: cloneDoc,
      deriveNodeStates: deriveNodeStates,
      deriveEdgeStates: deriveEdgeStates,
      edgeGeometry: edgeGeometry,
      autoLayout: autoLayout,
      validateGraph: validateGraph,
      startNodeId: startNodeId,
      endNodeIds: endNodeIds,
      nextNodeId: nextNodeId,
      nextNodeTitle: nextNodeTitle,
      slugifyTitle: slugifyTitle,
      nextEdgeId: nextEdgeId,
      defaultEdgeKind: defaultEdgeKind,
      clampLegendPlace: clampLegendPlace,
      readLegendPlace: readLegendPlace,
      writeLegendPlace: writeLegendPlace,
      LEGEND_KEY: LEGEND_KEY
    };
  }
});
