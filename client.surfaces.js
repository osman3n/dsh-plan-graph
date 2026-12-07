/**
 * Graphy Planner — the two small always-visible surfaces.
 *
 * A package-local lazy chunk (see `client.js`). `client.js` loads it with
 * `require.async('./client.surfaces.js')` and calls `registerSurfaces(ctx, api)`
 * once inside `apply`. It is not a package entry: `client.js` is the only entry,
 * and this file registers itself the way the client module loader requires, with
 * one `__ModuleLoader__.load` call carrying the package id and the `chunk` name.
 *
 * What it contributes, and nothing else:
 *   conversation.chat.turnTail   one compact card, `id: 'plan-graph.turn'`, for a
 *                                turn that submitted or advanced a graph: title,
 *                                current node, how many nodes are done. It
 *                                returns `null` for every other turn, which is
 *                                the documented way an entry declines to render.
 *
 * It used to also register a row under the chat (`conversation.composer.dock`,
 * `id: 'plan-graph.strip'`, order 40) carrying the mode state, the review
 * buttons and the human-gate release. That row was removed on request; the
 * gate release moved into the canvas toolbar, and every other control it
 * offered already existed in the Plan tab's editor.
 *
 * `api` (owned by `client.js`):
 *   open(graphId)   open the canvas overlay on that graph (null = the index).
 *   close()         close the overlay; the strip never needs it (the overlay owns
 *                   Escape), it is accepted for symmetry with the canvas.
 *   state(payload)  the panel's cheap read — `{ attached, graphId, title,
 *                   status, cursor, cursorKind, seq, revision, mode, nodeCount }`,
 *                   plus `missing: true` when the graph file is gone. May be sync
 *                   or a promise, and may arrive as the `{ ok, ...payload }`
 *                   envelope; both are normalised here. `cursorKind` is additive
 *                   (protocol §16): absent or unrecognised means "unknown", which
 *                   means no gate control — never a guess.
 *   subscribe(fn)   optional push channel. `fn` receives the same shape as
 *                   `state()` whenever the host side changes; returns an
 *                   unsubscribe function.
 *
 * Optional extensions, probed and none required:
 *   approve(payload) / reject(payload)  wire the review row straight to the
 *                   panel (both take `{ graphId, baseRevision }`). Without them
 *                   Approve and Keep planning open the overlay, where the review
 *                   panel takes the decision — a fallback, not an error.
 *   load(payload)   used only to turn a cursor node id into its title; without
 *                   it the strip shows the node id, which is still honest.
 *   turns           a Map, object or function of per-turn records, if `client.js`
 *                   prefers to keep them instead of calling `noteTurn`.
 *
 * Per-turn records. A turn card only receives `{ turn, seq, openFile }`, so the
 * entry says what happened: `noteTurn(turn, record)` with
 *   record = { kind: 'submitted' | 'edited' | 'advanced' | 'gated',
 *              graphId, title, node, done, total, session }
 * `turn` is `props.turn` (a number, a string, or a TurnLocation — normalised
 * here). Records are capped at 200, oldest evicted.
 *
 * Locale. Every visible string is a key from `locale/en.json` / `locale/zh.json`
 * and their mirror in `client.locale.js`, under the namespace
 * `@osman3n/dsh-plan-graph.canvas`. This file never calls `locale.register`:
 * `client.js` owns that registration and a second one throws. It binds the
 * namespace and falls back to an English mirror only while the namespace is not
 * registered yet, so a slot can never paint a raw key.
 *
 * Styling. `--dsw-alias-*` tokens only, class prefix `pgs-` (the canvas chunk
 * owns `pg-`). Styles travel inside the component tree; nothing here writes to
 * `document.head`, `document.body`, or any global.
 */

window.__ModuleLoader__.load({
  id: '@osman3n/dsh-plan-graph',
  chunk: 'client.surfaces.js',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const NAME = '@osman3n/dsh-plan-graph.surfaces';
    const NS = '@osman3n/dsh-plan-graph.canvas';
    const CARD_SLOT = 'conversation.chat.turnTail';
    const CARD_ID = 'plan-graph.turn';
    const CARD_ORDER = 30;
    const PROJECTION_KEY = 'plangraph';
    const MAX_TURNS = 200;

    /** Run statuses whose cursor is live on the graph. */
    const LIVE_STATUS = { running: true, blocked: true };
    /**
     * Node kinds `state` may report as `cursorKind` (protocol §16, additive).
     * `human` is the only kind the user releases; anything else — including a
     * host that predates the field — offers no control at all. Absence must
     * never be read as "assume a gate": a guessed control would show on every
     * node and fail with PLAN_GRAPH_HUMAN_GATE on all but the human ones.
     */
    const KNOWN_KIND = {
      task: true,
      check: true,
      decide: true,
      delegate: true,
      human: true,
    };
    /** Statuses the strip can name out loud. */
    const KNOWN_STATUS = {
      review: true,
      running: true,
      blocked: true,
      completed: true,
      failed: true,
      aborted: true,
    };
    /** Turn-card kinds; anything else is ignored rather than guessed. */
    const CARD_KINDS = { submitted: true, edited: true, advanced: true, gated: true, blocked: true };
    /** Turn-card headline per kind; `gated` and `blocked` name the node they stopped at. */
    const CARD_HEADLINE = {
      submitted: 'card.submitted',
      edited: 'card.edited',
      advanced: 'card.advanced',
      /* A gated turn did not advance — it stopped and is waiting for a person.
       * Borrowing `card.advanced` made one card say "Advanced the plan graph"
       * and, two lines later, "Waiting at the human gate", which is the card
       * arguing with itself. */
      gated: 'card.gatedHeadline',
      /* Blocked is the other way a turn ends without advancing: the run is
       * still open, and nothing may move it until a person acts. Same reason as
       * `gated` — a card that claims progress while the run is stuck is a card
       * arguing with itself. */
      blocked: 'card.blockedHeadline',
    };

    /** The detail line that names the node a turn stopped at, per kind. */
    const CARD_DETAIL = { gated: 'card.gated', blocked: 'card.blocked' };

    /**
     * The key this file owns in `turn.data`. The Node Definition below publishes
     * under it and the card reads it back, so the two cannot drift apart.
     */
    const LOCATION_KIND = 'plan-graph-turn';

    /**
     * English mirror of the keys this file paints, used only while the canvas
     * locale namespace has not been registered yet (the key would otherwise be
     * echoed back). Identical to `locale/en.json`; keep the two in sync.
     */
    const MIRROR = {
      'mode.title': 'Graphy Planner',
      'mode.enforce': 'Enforce',
      'mode.advisory': 'Advisory',
      'card.nodeCount': '{count} nodes',
      'action.approve': 'Approve',
      'action.keepPlanning': 'Keep planning',
      'action.releaseGate': 'Continue the run',
      'action.open': 'Open',
      'action.retry': 'Try again',
      'runStatus.review': 'In review',
      'runStatus.running': 'Running',
      'runStatus.blocked': 'Blocked',
      'runStatus.completed': 'Completed',
      'runStatus.failed': 'Failed',
      'runStatus.aborted': 'Aborted',
      'nodeState.done': 'Done',
      'card.submitted': 'Submitted a plan graph',
      'card.edited': 'Edited the plan graph',
      'card.advanced': 'Advanced the plan graph',
      'card.advancedTo': 'Moved to {node}',
      'card.gatedHeadline': 'Paused the plan graph',
      'card.gated': 'Waiting at the human gate: {node}',
      'card.blockedHeadline': 'Stopped the plan graph',
      'card.blocked': 'Blocked at {node}',
      'error.PLAN_GRAPH_NOT_FOUND': 'That plan graph no longer exists on disk.',
      'error.generic': 'Something went wrong.',
    };

    const CSS = [
      '.pgs-strip{display:flex;align-items:center;gap:6px;min-width:0;max-width:100%;',
      'font-size:12px;line-height:20px;color:var(--dsw-alias-label-secondary);}',
      '.pgs-strip__mark{flex:none;width:6px;height:6px;border-radius:50%;',
      'background:var(--dsw-alias-label-caption);}',
      '.pgs-strip__mark--live{background:var(--dsw-alias-brand-primary);}',
      '.pgs-strip__mark--warn{background:var(--dsw-alias-state-warn-primary);}',
      '.pgs-strip__mark--ok{background:var(--dsw-alias-state-success-primary);}',
      '.pgs-strip__mark--bad{background:var(--dsw-alias-state-error-primary);}',
      '.pgs-strip__title{flex:none;color:var(--dsw-alias-label-primary);font-weight:500;',
      'white-space:nowrap;}',
      '.pgs-strip__mode{flex:none;padding:0 6px;border:0.5px solid var(--dsw-alias-border-l2);',
      'border-radius:999px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);',
      'white-space:nowrap;}',
      '.pgs-strip__sep{flex:none;width:1px;height:12px;background:var(--dsw-alias-border-l2);}',
      '.pgs-strip__text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.pgs-strip__strong{min-width:0;max-width:220px;overflow:hidden;text-overflow:ellipsis;',
      'white-space:nowrap;color:var(--dsw-alias-label-primary);font-weight:500;}',
      '.pgs-strip__dim{flex:none;color:var(--dsw-alias-label-tertiary);white-space:nowrap;}',
      '.pgs-strip__error{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;',
      'color:var(--dsw-alias-state-error-primary);}',
      '.pgs-btn{appearance:none;font:inherit;font-size:12px;line-height:18px;height:22px;',
      'padding:0 8px;border-radius:6px;border:0.5px solid var(--dsw-alias-border-l2);',
      'background:transparent;color:var(--dsw-alias-label-primary);cursor:pointer;',
      'white-space:nowrap;}',
      '.pgs-btn:hover{background:var(--dsw-alias-interactive-bg-hover);}',
      '.pgs-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}',
      '.pgs-btn[disabled]{opacity:0.45;cursor:default;}',
      '.pgs-btn--primary{background:var(--dsw-alias-brand-primary);border-color:transparent;',
      'color:var(--dsw-alias-bg-base);}',
      '.pgs-card{display:flex;flex-direction:column;gap:6px;max-width:460px;padding:10px 12px;',
      'border:0.5px solid var(--dsw-alias-border-l2);border-radius:8px;',
      'background:var(--dsw-alias-bg-layer-1);font-size:12px;line-height:18px;',
      'color:var(--dsw-alias-label-secondary);}',
      '.pgs-card__head{display:flex;align-items:center;gap:6px;min-width:0;}',
      '.pgs-card__badge{flex:none;font-weight:500;color:var(--dsw-alias-label-primary);}',
      '.pgs-card__kind{flex:none;color:var(--dsw-alias-label-tertiary);}',
      '.pgs-card__title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;',
      'color:var(--dsw-alias-label-primary);font-weight:500;}',
      '.pgs-card__meta{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;}',
      '.pgs-card__foot{display:flex;align-items:center;gap:8px;}',
    ].join('');

    /* ------------------------------------------------------------------ */
    /* small helpers                                                      */
    /* ------------------------------------------------------------------ */

    function warn(message, error) {
      try {
        if (typeof console === 'undefined' || !console) return;
        if (typeof console.warn !== 'function') return;
        if (error === undefined) console.warn('[plan-graph] ' + message);
        else console.warn('[plan-graph] ' + message, error);
      } catch (ignored) {
        /* a broken console must never break a slot */
      }
    }

    function cx() {
      const parts = [];
      for (let i = 0; i < arguments.length; i += 1) {
        const value = arguments[i];
        if (typeof value === 'string' && value) parts.push(value);
        else if (value && typeof value === 'object') {
          const keys = Object.keys(value);
          for (let k = 0; k < keys.length; k += 1) if (value[keys[k]]) parts.push(keys[k]);
        }
      }
      return parts.join(' ');
    }

    function str(value) {
      return typeof value === 'string' ? value : '';
    }

    function num(value) {
      return typeof value === 'number' && isFinite(value) ? value : 0;
    }

    function own(object, key) {
      return !!object && Object.prototype.hasOwnProperty.call(object, key);
    }

    /** `{name}` substitution, matching the locale service. */
    function fill(template, params) {
      if (typeof template !== 'string') return '';
      if (!params) return template;
      return template.replace(/\{(\w+)\}/g, function (match, name) {
        return own(params, name) ? String(params[name]) : match;
      });
    }

    /** Resolve a service whether it arrives as a property or through `ctx.get`. */
    function lookup(ctx, key) {
      try {
        if (ctx && typeof ctx.get === 'function') {
          const found = ctx.get(key);
          if (found) return found;
        }
      } catch (ignored) {
        /* not every container answers `get` */
      }
      return ctx ? ctx[key] : undefined;
    }

    /* ------------------------------------------------------------------ */
    /* locale                                                             */
    /* ------------------------------------------------------------------ */

    /**
     * Bind the canvas namespace once. Never registers: `client.js` registers it
     * from `client.locale.js`, and a duplicate registration throws.
     */
    function bindTranslator(ctx, api) {
      if (api && typeof api.t === 'function') return api.t;
      const locale = lookup(ctx, 'locale');
      if (!locale || typeof locale.bind !== 'function') return null;
      try {
        const bound = locale.bind(NS);
        return typeof bound === 'function' ? bound : null;
      } catch (error) {
        warn('locale.bind failed', error);
        return null;
      }
    }

    /**
     * Translate one key. A translator that echoes the key back means the
     * namespace is not registered yet, so the English mirror answers instead of
     * painting a raw key into the turn card.
     */
    function translate(bound, key, params) {
      let text;
      if (typeof bound === 'function') {
        try {
          text = bound(key, params);
        } catch (error) {
          warn('translate failed: ' + key, error);
          text = undefined;
        }
      }
      if (typeof text !== 'string' || text === '' || text === key) {
        text = own(MIRROR, key) ? MIRROR[key] : key;
      }
      return fill(text, params);
    }

    /* ------------------------------------------------------------------ */
    /* state normalisation                                                */
    /* ------------------------------------------------------------------ */

    const NO_SLICE = { data: null, error: null, busy: false };

    /**
     * The panel answers `{ ok: true, message, ...payload }` or
     * `{ ok: false, code, message, details }`. Accept either, a bare payload, or
     * nothing at all, and turn it into one flat shape the surfaces can trust.
     */
    function readState(raw) {
      if (!raw || typeof raw !== 'object') return { data: null, error: null } ;
      if (raw.ok === false) {
        return { data: null, error: { code: str(raw.code), message: str(raw.message) } };
      }
      const source = raw.payload && typeof raw.payload === 'object' ? raw.payload : raw;
      const status = str(source.status);
      return {
        error: null,
        data: {
          attached: source.attached === true,
          missing: source.missing === true,
          graphId: str(source.graphId),
          title: str(source.title),
          status: own(KNOWN_STATUS, status) ? status : '',
          cursor: str(source.cursor),
          /* Additive in protocol §16: absent or unrecognised means "unknown",
             which the strip renders as no gate control — never as a gate. */
          cursorKind: own(KNOWN_KIND, str(source.cursorKind)) ? str(source.cursorKind) : '',
          seq: num(source.seq),
          revision: num(source.revision),
          nodeCount: num(source.nodeCount),
          mode: source.mode === 'enforce' || source.mode === 'advisory' ? source.mode : '',
        },
      };
    }

    function readFailure(error) {
      if (!error) return { code: '', message: '' };
      if (typeof error === 'object') {
        return { code: str(error.code), message: str(error.message) };
      }
      return { code: '', message: String(error) };
    }

    /* ------------------------------------------------------------------ */
    /* per-turn keys                                                      */
    /* ------------------------------------------------------------------ */

    /** `props.turn` is a TurnLocation; accept a primitive or any location shape. */
    function turnKey(turn) {
      if (turn === null || turn === undefined) return '';
      if (typeof turn === 'number') return isFinite(turn) ? String(turn) : '';
      if (typeof turn === 'string') return turn;
      if (typeof turn !== 'object') return '';
      const fields = ['index', 'turn', 'number', 'seq', 'id', 'key'];
      for (let i = 0; i < fields.length; i += 1) {
        const value = turn[fields[i]];
        if (typeof value === 'number' && isFinite(value)) return String(value);
        if (typeof value === 'string' && value) return value;
      }
      return '';
    }

    /** Keep only the fields the card paints; drop everything else. */
    function readTurnRecord(record) {
      if (!record || typeof record !== 'object') return null;
      const kind = str(record.kind);
      if (!own(CARD_KINDS, kind)) return null;
      /* Identity is optional here on purpose. A record says what happened; the
         session projection says which graph it happened to. §10's advance
         result names no graph at all, so an advance record would never have
         survived a stricter check — and the card, which can read the
         projection, is the place that knows how to finish the sentence. */
      const graphId = str(record.graphId);
      const title = str(record.title);
      const done = record.done;
      const total = record.total;
      return {
        kind: kind,
        session: str(record.session),
        graphId: graphId,
        title: title,
        node: str(record.node),
        done: typeof done === 'number' && isFinite(done) && done >= 0 ? done : -1,
        total: typeof total === 'number' && isFinite(total) && total >= 0 ? total : -1,
      };
    }

    /* ------------------------------------------------------------------ */
    /* store                                                              */
    /* ------------------------------------------------------------------ */

    /**
     * One subscription feeds both surfaces. State is sliced per session, because
     * the dock and the turn tail are session-scoped and a page can show more
     * than one session; the snapshot object is replaced on every change so
     * `useSyncExternalStore` re-renders without tearing.
     */
    function createStore() {
      const listeners = new Set();
      const turns = new Map();
      const titles = new Map();
      let version = 0;
      let snapshot = { version: 0, slices: new Map() };

      function emit() {
        version += 1;
        snapshot = { version: version, slices: new Map(snapshot.slices) };
        listeners.forEach(function (listener) {
          try {
            listener();
          } catch (error) {
            warn('listener failed', error);
          }
        });
      }

      function patch(session, changes) {
        const key = str(session);
        const before = snapshot.slices.get(key) || NO_SLICE;
        const next = Object.assign({}, before, changes);
        if (next.data === before.data && next.error === before.error && next.busy === before.busy) return;
        snapshot.slices.set(key, next);
        emit();
      }

      return {
        getSnapshot: function () {
          return snapshot;
        },
        slice: function (session) {
          return snapshot.slices.get(str(session)) || NO_SLICE;
        },
        subscribe: function (listener) {
          if (typeof listener !== 'function') return function () {};
          listeners.add(listener);
          return function () {
            listeners.delete(listener);
          };
        },
        setState: function (raw, session) {
          const next = readState(raw);
          patch(session, { data: next.data, error: next.error, busy: false });
        },
        setFailure: function (error, session) {
          const failure = readFailure(error);
          if (!failure.code && !failure.message) return;
          patch(session, { data: null, error: failure, busy: false });
        },
        clearError: function (session) {
          if ((snapshot.slices.get(str(session)) || NO_SLICE).error) patch(session, { error: null });
        },
        setBusy: function (busy, session) {
          if ((snapshot.slices.get(str(session)) || NO_SLICE).busy !== !!busy) patch(session, { busy: !!busy });
        },
        /**
         * Fold a decision envelope into the cached state without a re-read.
         * Returns true when the decision landed, false when the host refused.
         *
         * Re-applying a refusal after a successful re-read is safe and is what
         * the callers do: the error path only patches `{ error, busy: false }`
         * and never touches `data`, so the fresh state survives and the message
         * the user has not read yet stays on screen.
         */
        applyDecision: function (raw, session) {
          const key = str(session);
          const before = snapshot.slices.get(key) || NO_SLICE;
          if (!raw || typeof raw !== 'object') {
            patch(session, { busy: false });
            return false;
          }
          if (raw.ok === false) {
            patch(session, { error: readFailure(raw), busy: false });
            return false;
          }
          const data = before.data || {};
          const status = str(raw.status);
          const cursor = str(raw.cursor) || data.cursor || '';
          /* The envelope names the new cursor but not its kind. If the cursor
             actually moved (a gate release, a start, an advance), the cached kind
             belongs to the OLD node: drop it so the strip offers no gate control
             until the refresh that follows resolves the new node. A stale kind is
             the same class of bug as a missing one — a control that fires
             PLAN_GRAPH_HUMAN_GATE on a node that is not a gate. */
          const kind = cursor === data.cursor ? data.cursorKind || '' : '';
          patch(session, {
            error: null,
            busy: false,
            data: Object.assign({}, data, {
              attached: true,
              status: own(KNOWN_STATUS, status) ? status : data.status || '',
              cursor: cursor,
              cursorKind: kind,
              revision: num(raw.revision) || data.revision || 0,
            }),
          });
          return true;
        },
        setTurn: function (turn, record) {
          const base = turnKey(turn);
          if (!base) return false;
          const clean = readTurnRecord(record);
          if (!clean) return false;
          turns.set(clean.session ? clean.session + '/' + base : base, clean);
          while (turns.size > MAX_TURNS) {
            const oldest = turns.keys().next();
            if (oldest.done) break;
            turns.delete(oldest.value);
          }
          emit();
          return true;
        },
        getTurn: function (turn, session) {
          const base = turnKey(turn);
          if (!base) return null;
          const key = str(session);
          if (key && turns.has(key + '/' + base)) return turns.get(key + '/' + base);
          return turns.has(base) ? turns.get(base) : null;
        },
        setTitle: function (key, title) {
          if (!key || !title || titles.get(key) === title) return;
          titles.set(key, title);
          emit();
        },
        getTitle: function (key) {
          return key && titles.has(key) ? titles.get(key) : '';
        },
        hasTitle: function (key) {
          return !!key && titles.has(key);
        },
      };
    }

    const EMPTY_STORE = {
      getSnapshot: function () {
        return { version: 0, slices: new Map() };
      },
      slice: function () {
        return NO_SLICE;
      },
      subscribe: function () {
        return function () {};
      },
      getTurn: function () {
        return null;
      },
      getTitle: function () {
        return '';
      },
      hasTitle: function () {
        return false;
      },
    };

    /* ------------------------------------------------------------------ */
    /* the surface: one per registerSurfaces call                         */
    /* ------------------------------------------------------------------ */

    let current = null;

    function titleKey(graphId, revision, nodeId) {
      return graphId + '@' + revision + '#' + nodeId;
    }

    function createSurface(ctx, api) {
      const bound = bindTranslator(ctx, api);
      const store = createStore();
      const disposers = [];
      const titlesInFlight = new Set();
      const inflight = new Map();
      let disposed = false;

      function t(key, params) {
        return translate(bound, key, params);
      }

      /** An error code becomes its dictionary line; otherwise the raw message. */
      function tError(error) {
        const code = error && typeof error === 'object' ? str(error.code) : '';
        if (code) {
          const key = 'error.' + code;
          const text = t(key);
          if (text !== key) return text;
        }
        if (error && typeof error.message === 'string' && error.message) return error.message;
        return t('error.generic');
      }

      function openGraph(graphId) {
        try {
          if (typeof api.open === 'function') {
            api.open(graphId || null);
            return true;
          }
        } catch (error) {
          warn('open failed', error);
        }
        return false;
      }

      /**
       * The cheap read. Never throws: a rejection becomes strip error state, so a
       * host hiccup paints a line instead of blanking the composer.
       */
      function refresh(payload, force, session) {
        if (typeof api.state !== 'function') return Promise.resolve(null);
        const request = payload && typeof payload === 'object' ? payload : {};
        const key = str(session) + '|' + (request.graphId ? 'g:' + request.graphId : 'all');
        const running = inflight.get(key);
        if (running && !force) return running;
        const promise = Promise.resolve()
          .then(function () {
            return api.state(request);
          })
          .then(
            function (raw) {
              if (!disposed) store.setState(raw, session);
              return raw;
            },
            function (error) {
              if (!disposed) store.setFailure(error, session);
              return null;
            },
          )
          .then(function (raw) {
            inflight.delete(key);
            return raw;
          });
        inflight.set(key, promise);
        return promise;
      }

      /**
       * Approve / Keep planning. With `api.approve` / `api.reject` wired this is
       * the whole decision; without them the overlay owns it, so the strip opens
       * the overlay rather than failing.
       */
      function decide(kind, session) {
        const slice = store.slice(session);
        const data = slice.data;
        if (!data || !data.graphId || data.status !== 'review' || slice.busy) return Promise.resolve(null);
        const handler = kind === 'approve' ? api.approve : api.reject;
        if (typeof handler !== 'function') {
          openGraph(data.graphId);
          return Promise.resolve(null);
        }
        const payload = { graphId: data.graphId, baseRevision: data.revision };
        store.setBusy(true, session);
        return Promise.resolve()
          .then(function () {
            return handler(payload);
          })
          .then(
            function (raw) {
              if (disposed) return null;
              const refused = !!raw && typeof raw === 'object' && raw.ok === false;
              store.applyDecision(raw, session);
              return refresh({ graphId: data.graphId }, true, session).then(function () {
                /* A successful re-read must not erase a refusal the user has not
                   read yet: the data resyncs, the explanation stays on screen. */
                if (!disposed && refused) store.applyDecision(raw, session);
                return raw;
              });
            },
            function (error) {
              if (!disposed) store.setFailure(error, session);
              return null;
            },
          )
          .then(function (raw) {
            if (!disposed) store.setBusy(false, session);
            return raw;
          });
      }

      /**
       * Release a human gate: the one user-reachable control that lets a run
       * standing on a `human` node continue (protocol §12, `releaseHumanGate`).
       *
       * This is the SAME host call as the review approval — `approve` branches to
       * gate release when `run.status` is running and the cursor is a human node —
       * so there is one code path in the panel, not two. `node` names the gate the
       * user is looking at, so a cursor that moved underneath them is refused with
       * PLAN_GRAPH_LOCKED instead of being released blindly.
       *
       * A release can legitimately fail (stale revision, a cursor that is no longer
       * human, a missing graph). Those envelopes are painted exactly like a failed
       * review decision, because swallowing them would recreate the dead end this
       * control exists to remove.
       */
      function releaseGate(session) {
        const slice = store.slice(session);
        const data = slice.data;
        if (!data || !data.graphId || !own(LIVE_STATUS, data.status) || slice.busy) return Promise.resolve(null);
        if (data.cursorKind !== 'human' || !data.cursor) return Promise.resolve(null);
        const handler = api.approve;
        if (typeof handler !== 'function') {
          openGraph(data.graphId);
          return Promise.resolve(null);
        }
        const payload = { graphId: data.graphId, baseRevision: data.revision, node: data.cursor };
        store.setBusy(true, session);
        return Promise.resolve()
          .then(function () {
            return handler(payload);
          })
          .then(
            function (raw) {
              if (disposed) return null;
              const refused = !!raw && typeof raw === 'object' && raw.ok === false;
              store.applyDecision(raw, session);
              return refresh({ graphId: data.graphId }, true, session).then(function () {
                /* A successful re-read must not erase a refusal the user has not
                   read yet: the data resyncs, the explanation stays on screen. */
                if (!disposed && refused) store.applyDecision(raw, session);
                return raw;
              });
            },
            function (error) {
              if (!disposed) store.setFailure(error, session);
              return null;
            },
          )
          .then(function (raw) {
            if (!disposed) store.setBusy(false, session);
            return raw;
          });
      }

      /**
       * Resolve a cursor node id into its title, once per (graph, revision).
       * Without `api.load` the strip keeps showing the id, which is honest.
       */
      function resolveTitle(graphId, revision, nodeId) {
        if (!graphId || !nodeId || typeof api.load !== 'function' || disposed) return;
        const key = titleKey(graphId, revision, nodeId);
        if (store.hasTitle(key) || titlesInFlight.has(key)) return;
        titlesInFlight.add(key);
        Promise.resolve()
          .then(function () {
            return api.load({ graphId: graphId });
          })
          .then(
            function (raw) {
              if (disposed || !raw || raw.ok === false) return;
              const graph = raw.graph && typeof raw.graph === 'object' ? raw.graph : null;
              if (!graph || !Array.isArray(graph.nodes)) return;
              const at = num(graph.revision) || num(revision);
              graph.nodes.forEach(function (node) {
                if (!node || typeof node !== 'object') return;
                const id = str(node.id);
                const title = str(node.title);
                if (id && title) store.setTitle(titleKey(graphId, at, id), title);
              });
            },
            function (error) {
              warn('load failed while resolving node titles', error);
            },
          )
          .then(function () {
            titlesInFlight.delete(key);
          });
      }

      /** A record fed by `client.js` through `api.turns`, if it provides one. */
      function readExternalTurn(turn, session) {
        const source = api.turns;
        if (!source) return null;
        const base = turnKey(turn);
        if (!base) return null;
        const keys = str(session) ? [str(session) + '/' + base, base] : [base];
        try {
          for (let i = 0; i < keys.length; i += 1) {
            const key = keys[i];
            let raw = null;
            if (typeof source === 'function') raw = source(key);
            else if (typeof source.get === 'function') raw = source.get(key);
            else if (typeof source === 'object') raw = source[key];
            const clean = readTurnRecord(raw);
            if (clean) return clean;
          }
        } catch (error) {
          warn('api.turns failed', error);
        }
        return null;
      }

      function lookupTurn(turn, session) {
        return store.getTurn(turn, session) || readExternalTurn(turn, session);
      }

      function noteTurn(turn, record) {
        if (disposed) return false;
        return store.setTurn(turn, record);
      }

      function registerEntry(slot, options, Component) {
        const slots = lookup(ctx, 'slots');
        if (!slots) {
          warn('slot service unavailable, skipping ' + slot);
          return;
        }
        function register() {
          try {
            return slots.register(options, Component);
          } catch (error) {
            warn('register failed for ' + slot, error);
            return null;
          }
        }
        function keep(handle) {
          if (typeof handle === 'function') disposers.push(handle);
          else if (handle && typeof handle.dispose === 'function') {
            disposers.push(function () {
              handle.dispose();
            });
          }
        }
        try {
          /* The deferred form: ordering between packages never matters. */
          if (typeof slots.inject === 'function') keep(slots.inject(slot, register));
          else keep(register());
        } catch (error) {
          warn('inject failed for ' + slot, error);
        }
      }

      /**
       * Teach the conversation engine how to fold a turn that touched a graph.
       * Deliberately guarded rather than declared in `inject`: this is the one
       * service whose absence must not cost the reader the editor as well, and
       * a declared dependency that never commits withholds the whole browser
       * half of the plugin.
       */
      function registerDefinition() {
        const conversation = lookup(ctx, 'uiConversation');
        if (!conversation) {
          warn('uiConversation unavailable; the turn card has no feeder');
          return;
        }
        const events = conversation.events;
        if (!events || typeof events.register !== 'function') {
          warn('uiConversation.events.register unavailable; the turn card has no feeder');
          return;
        }
        try {
          const off = events.register(turnDefinition());
          if (typeof off === 'function') disposers.push(off);
          else if (off && typeof off.dispose === 'function') {
            disposers.push(function () {
              off.dispose();
            });
          }
        } catch (error) {
          warn('turn definition registration failed', error);
        }
      }

      function label() {
        return t('mode.title');
      }

      function install() {
        /* The composer strip used to be registered here. It is gone: the user
           asked for the row under the chat to disappear, and the Plan tab now
           carries the same review and gate controls inside the editor. The only
           thing the strip uniquely owned — releasing a human gate — moved into
           the canvas toolbar, which is where the run is. Its slot id, order and
           component were deleted with it. */
        registerEntry(
          CARD_SLOT,
          { name: CARD_SLOT, id: CARD_ID, order: CARD_ORDER, locale: NS, label: label },
          PlanGraphTurnCard,
        );
        registerDefinition();
        if (typeof api.subscribe === 'function') {
          try {
            const off = api.subscribe(function (raw) {
              const slices = snapshotSessions();
              if (!slices.length) store.setState(raw, '');
              for (let i = 0; i < slices.length; i += 1) store.setState(raw, slices[i]);
            });
            if (typeof off === 'function') disposers.push(off);
          } catch (error) {
            warn('subscribe failed', error);
          }
        }
      }

      /** Sessions this surface has already read, so a push updates each of them. */
      function snapshotSessions() {
        const seen = [];
        store.getSnapshot().slices.forEach(function (value, key) {
          if (key) seen.push(key);
        });
        return seen;
      }

      function dispose() {
        if (disposed) return;
        disposed = true;
        while (disposers.length) {
          const off = disposers.pop();
          try {
            off();
          } catch (error) {
            warn('dispose failed', error);
          }
        }
        if (current === surface) current = null;
      }

      const surface = {
        NAME: NAME,
        NS: NS,
        store: store,
        t: t,
        tError: tError,
        install: install,
        dispose: dispose,
        refresh: refresh,
        decide: decide,
        releaseGate: releaseGate,
        openGraph: openGraph,
        resolveTitle: resolveTitle,
        noteTurn: noteTurn,
        lookupTurn: lookupTurn,
      };
      Object.defineProperty(surface, 'disposed', {
        enumerable: true,
        get: function () {
          return disposed;
        },
      });
      return surface;
    }

    /* ------------------------------------------------------------------ */
    /* hooks                                                              */
    /* ------------------------------------------------------------------ */

    const HAS_SYNC_STORE = typeof React.useSyncExternalStore === 'function';

    function useSnapshot(store) {
      if (HAS_SYNC_STORE) {
        return React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
      }
      const [snapshot, setSnapshot] = React.useState(store.getSnapshot);
      React.useEffect(
        function () {
          return store.subscribe(function () {
            setSnapshot(store.getSnapshot());
          });
        },
        [store],
      );
      return snapshot;
    }

    /**
     * The `plangraph` projection carries `{ active, graphId, touch }` — the only
     * session-level signal that the mode is armed. The hook is optional in a
     * slot entry, so it is probed; the probe is constant for a host build.
     */
    function useGraphProjection(props) {
      const hook = props && typeof props.useProjection === 'function' ? props.useProjection : null;
      if (!hook) return null;
      let value;
      try {
        value = hook(PROJECTION_KEY);
      } catch (error) {
        warn('useProjection failed', error);
        return null;
      }
      return value && typeof value === 'object' ? value : null;
    }

    function useRefresh(surface, session, graphId, touch) {
      React.useEffect(
        function () {
          if (!surface) return;
          surface.refresh(graphId ? { graphId: graphId } : {}, false, session);
        },
        [surface, session, graphId, touch],
      );
    }

    function useResolveTitle(surface, graphId, revision, nodeId) {
      React.useEffect(
        function () {
          if (!surface) return;
          surface.resolveTitle(graphId, revision, nodeId);
        },
        [surface, graphId, revision, nodeId],
      );
    }

    /* ------------------------------------------------------------------ */
    /* pieces                                                             */
    /* ------------------------------------------------------------------ */

    function button(label, onClick, options) {
      const opts = options || {};
      return h(
        'button',
        {
          type: 'button',
          /* Named for the driver: this is the only control the turn card
           * draws, and it was the one surface with no hook at all. */
          'data-pg': opts.hook,
          className: cx('pgs-btn', opts.primary && 'pgs-btn--primary'),
          disabled: opts.disabled === true,
          title: opts.title,
          onClick: function (event) {
            try {
              if (event && typeof event.preventDefault === 'function') event.preventDefault();
              if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
            } catch (ignored) {
              /* a synthetic event without those methods is still clickable */
            }
            try {
              onClick();
            } catch (error) {
              warn('click handler failed', error);
            }
          },
        },
        label,
      );
    }

    function dotClass(slice) {
      if (slice.error) return 'pgs-strip__mark pgs-strip__mark--bad';
      const status = slice.data ? slice.data.status : '';
      if (status === 'review' || status === 'blocked') return 'pgs-strip__mark pgs-strip__mark--warn';
      if (status === 'failed' || status === 'aborted') return 'pgs-strip__mark pgs-strip__mark--bad';
      if (status === 'completed') return 'pgs-strip__mark pgs-strip__mark--ok';
      if (status === 'running') return 'pgs-strip__mark pgs-strip__mark--live';
      return 'pgs-strip__mark';
    }

    /** `Done 3 / 7` — the digits are data, the words come from the dictionary. */
    function progressText(t, done, total) {
      if (done < 0 && total < 0) return '';
      if (done < 0) return t('card.nodeCount', { count: total });
      if (total < 0) return t('nodeState.done') + ' ' + done;
      return t('nodeState.done') + ' ' + done + ' / ' + total;
    }

    function fallbackT(key, params) {
      return translate(null, key, params);
    }

    /* ------------------------------------------------------------------ */
    /* the per-turn card                                                  */
    /* ------------------------------------------------------------------ */

    function PlanGraphTurnCard(props) {
      const surface = current;
      const store = surface ? surface.store : EMPTY_STORE;
      const snapshot = useSnapshot(store);
      const t = surface ? surface.t : fallbackT;
      const session = props && typeof props.sessionId === 'string' ? props.sessionId : '';
      const key = turnKey(props ? props.turn : null);
      const record =
        recordFromTurn(props ? props.turn : null) ||
        (surface ? surface.lookupTurn(props ? props.turn : null, session) : null);
      const slice = snapshot.slices.get(session) || NO_SLICE;
      const known = slice.data;
      /* §10's advance result carries no graph id, so an advance record can
         arrive without one. The session's own projection already knows which
         graph is attached, and it is the same source the strip reads, so the
         card finishes the sentence from it instead of offering an Open that
         opens nothing. */
      const graphId = (record ? record.graphId : '') || (known ? known.graphId : '');
      const title = (record ? record.title : '') || (known ? known.title : '');

      useRefresh(surface, session, graphId, 0);

      if (!surface || !record || !key) return null;
      /* Nothing names a graph: not the record, not the session. A card with a
         headline and no subject is a card about nothing, so it stays away. */
      if (!graphId && !title) return null;

      const headline = t(CARD_HEADLINE[record.kind] || 'card.advanced');
      const detail = record.node
        ? t(CARD_DETAIL[record.kind] || 'card.advancedTo', { node: record.node })
        : '';
      const progress = progressText(t, record.done, record.total);

      const meta = [];
      if (detail) meta.push(h('span', { key: 'detail', className: 'pgs-card__kind' }, detail));
      if (progress) meta.push(h('span', { key: 'progress', className: 'pgs-card__kind' }, progress));
      if (slice.error) {
        meta.push(
          h(
            'span',
            { key: 'error', className: 'pgs-strip__error', title: slice.error.message || '' },
            surface.tError(slice.error),
          ),
        );
      }

      return h(
        'div',
        { className: 'pgs-card', 'data-plan-graph-turn': key, role: 'group', 'aria-label': t('mode.title') },
        h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
        h(
          'div',
          { className: 'pgs-card__head' },
          h('span', { key: 'mark', className: dotClass(slice), 'aria-hidden': 'true' }),
          h('span', { key: 'badge', className: 'pgs-card__badge' }, t('mode.title')),
          h('span', { key: 'kind', className: 'pgs-card__kind' }, headline),
        ),
        title || graphId
          ? h('div', { className: 'pgs-card__title', title: title || graphId }, title || graphId)
          : null,
        meta.length ? h('div', { className: 'pgs-card__meta' }, meta) : null,
        h(
          'div',
          { className: 'pgs-card__foot' },
          button(
            t('action.open'),
            function () {
              surface.openGraph(graphId);
            },
            { hook: 'card-open' },
          ),
        ),
      );
    }

    /* ------------------------------------------------------------------ */
    /* entry point                                                        */
    /* ------------------------------------------------------------------ */

    /**
     * The record a turn's card paints, lifted out of `turn.data`.
     *
     * This is the only channel the card reads first. Everything below it in
     * `lookupTurn` is the old store, kept because tests and an embedding host
     * can still push a record in by hand.
     */
    function recordFromTurn(turn) {
      if (!turn || typeof turn !== 'object') return null;
      const data = turn.data;
      if (!data || typeof data.get !== 'function') return null;
      try {
        return readTurnRecord(data.get(LOCATION_KIND));
      } catch (error) {
        return null;
      }
    }

    /**
     * The Node Definition that carries a turn's record to its card.
     *
     * The card used to depend on `noteTurn` alone, and nothing in the product
     * ever called it: the store stayed empty, the card returned null, and the
     * one surface that lives in the conversation could never appear while the
     * README promised it. The shipped schedule plugin shows the shape that
     * works: a Definition folds the session's own events, `tool/result` carries
     * the JSON the tool persisted through `presentationMeta`, and `turn.data`
     * hands it to the card. Nothing has to survive a reload in memory, because
     * the events do.
     *
     * There is no `target` and no `buildViewNode`: this publishes business
     * values only, never a view of its own. A state-only Definition must
     * declare neither, and the registry refuses one without the other.
     */
    function turnDefinition() {
      return {
        kind: LOCATION_KIND,
        match: function (event) {
          if (!event || typeof event !== 'object') return null;
          const data = event.data;
          if (!data || typeof data !== 'object') return null;
          if (typeof data.turn !== 'number' || !isFinite(data.turn)) return null;
          if (event.type === 'turn/start') return { id: String(data.turn), role: 'start' };
          /* Only a settled result can carry the record, and `meta` is opaque to
             the core: the producing tool owns its shape, and the marker is what
             says so. A result without one belongs to some other tool. */
          if (event.type === 'tool/result' && data.meta && typeof data.meta === 'object') {
            return { id: String(data.turn), role: 'update' };
          }
          return null;
        },
        start: function (context, match) {
          return { turn: match.event.data.turn, record: null };
        },
        update: function (context, match) {
          const state = context.state;
          if (!state) return state;
          const event = match && match.event;
          if (!event || event.type !== 'tool/result') return state;
          /* `meta` is optional on `tool/result` and the shape inside it is the
             tool's business, so every level is checked before it is read. A
             Definition that trusts the event shape throws on the first tool
             that settles without one, and takes the whole turn's card with it. */
          const data = event.data;
          if (!data || typeof data !== 'object') return state;
          const meta = data.meta;
          if (!meta || typeof meta !== 'object') return state;
          const record = readTurnRecord(meta.planGraph);
          if (!record) return state;
          return { turn: state.turn, record: record };
        },
        /* Same object for unchanged state: the assembler skips rebuilding a
           location whose data it has already seen, and a fresh one every time
           would make every following turn re-render for nothing. */
        buildLocationData: function (context, scope, previous) {
          const state = context.state;
          if (scope !== 'turn' || !state || !state.record) return null;
          if (
            previous &&
            previous.kind === 'turn' &&
            previous.turn === state.turn &&
            previous.key === LOCATION_KIND &&
            previous.value === state.record
          ) {
            return previous;
          }
          return { kind: 'turn', turn: state.turn, key: LOCATION_KIND, value: state.record };
        },
      };
    }

    /**
     * Called once by `client.js` inside `apply`. Registers both entries through
     * the deferred form, so ordering between packages never matters, and returns
     * the surface; its `dispose` tears both registrations and the push
     * subscription down.
     */
    function registerSurfaces(ctx, api) {
      const container = ctx && typeof ctx === 'object' ? ctx : {};
      const bridge = api && typeof api === 'object' ? api : {};
      if (current) {
        try {
          current.dispose();
        } catch (error) {
          warn('the previous surface did not dispose cleanly', error);
        }
        current = null;
      }
      const surface = createSurface(container, bridge);
      current = surface;
      surface.install();
      if (typeof container.effect === 'function') {
        try {
          container.effect(function () {
            return function () {
              surface.dispose();
            };
          });
        } catch (error) {
          warn('ctx.effect failed', error);
        }
      }
      return surface;
    }

    /**
     * Record what one turn did to the graph so its card can paint. `turn` is the
     * `props.turn` value from `conversation.chat.turnTail`.
     */
    function noteTurn(turn, record) {
      if (!current) return false;
      return current.noteTurn(turn, record);
    }

    return {
      NAME: NAME,
      NS: NS,
      CARD_ID: CARD_ID,
      registerSurfaces: registerSurfaces,
      noteTurn: noteTurn,
      turnKey: turnKey,
    };
  },
});
