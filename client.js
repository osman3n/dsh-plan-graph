/**
 * Graphy Planner — the package entry for the browser half.
 *
 * This is the ONLY `__ModuleLoader__.load` entry for the package. The other
 * files (`client.locale.js`, `client.canvas.js`, `client.inspector.js`,
 * `client.surfaces.js`) are package-local chunks beside it: each registers
 * itself with `chunk: 'client.<name>.js'` and is fetched through
 * `require.async('./client.<name>.js')`. The loader resolves a chunk only for a
 * relative `./` specifier whose file name matches `client.*.js`, so they sit at
 * the package root and nothing here needs a build step or a second dependency.
 *
 * What this file owns, and the chunks do not:
 *   • the dictionaries — `locale.register` is called exactly once, from here;
 *   • the panel bridge — `ctx.remote.$mount` of the seven `plangraph` methods,
 *     memoized, plus one `callRemote` that unwraps the gateway envelope;
 *   • the editor overlay — a `shell.overlay` entry, id `plan-graph.canvas`,
 *     order 120, that renders nothing while closed and a full-frame editor
 *     after `/graphy open`, the Plan tab's inline body, or `api.open`;
 *   • the Plan tab — a `conversation.view` entry, id `plan-graph`, order 35,
 *     which renders the same editor inline between Fleet and Statistics;
 *   • the switch — a `conversation.input.right` entry, id `plan-graph.launch`,
 *     order 40, which arms and disarms the mode and opens nothing;
 *   • the turn card (`conversation.chat.turnTail`) — the entry hands
 *     `client.surfaces.js` its `api` object and the chunk registers it itself.
 *     There is no longer a row under the chat.
 *
 * The overlay is not a route. Opening it never navigates, never remounts the
 * conversation, and never touches the composer: it is one more entry in the
 * host's additive overlay layer, and Escape closes it and puts focus back where
 * it was. While closed the entry returns `null`, so the layer stays click-
 * through and the app underneath is exactly as usable as before.
 *
 * Colours are `--dsw-alias-*` tokens only and every visible string is a key from
 * `locale/en.json` / `locale/zh.json`, so the editor follows the host theme and
 * language without a reload.
 */

window.__ModuleLoader__.load({
  id: '@osman3n/dsh-plan-graph',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback } = React;

    /* `react-dom` is seeded by the shipped client bundle (the document and
     * sidebar previews portal their own dialogs), but a host that seeds only
     * `react` must still get a working, if un-portalled, overlay — so the
     * import is optional and the fallback renders in place. */
    let ReactDOM = null;
    try {
      ReactDOM = require('react-dom');
    } catch (error) {
      ReactDOM = null;
    }
    const createPortal = ReactDOM && typeof ReactDOM.createPortal === 'function' ? ReactDOM.createPortal : null;

    const PACKAGE = '@osman3n/dsh-plan-graph';
    const NS = '@osman3n/dsh-plan-graph.canvas';
    const OVERLAY_SLOT = 'shell.overlay';
    const OVERLAY_ID = 'plan-graph.canvas';
    const OVERLAY_ORDER = 120;
    /* `discard`, not `remove`: the gateway installs each name as an accessor on
     * a service that already defines `remove`, so that name throws at mount. */
    const METHODS = ['list', 'load', 'save', 'submit', 'approve', 'reject', 'state', 'expand', 'frame', 'discard', 'glance'];
    const SERVICE_KEY = 'planGraphCanvas';
    /** The always-available launcher, beside the model selector. */
    const LAUNCH_SLOT = 'conversation.input.right';
    const LAUNCH_ID = 'plan-graph.launch';
    const LAUNCH_ORDER = 40;
    /** The Plan tab in the conversation view strip, beside Context/Fleet/Stats. */
    const VIEW_SLOT = 'conversation.view';
    const VIEW_ID = 'plan-graph';
    const VIEW_ORDER = 35;
    /* The literal the host's projection folds on. It is not a configuration key:
     * a session projection cannot read plugin config, so the command name has to
     * be the same string in both halves. */
    const COMMAND_NAME = 'graphy';

    /* ------------------------------------------------------------------ */
    /* logging                                                            */
    /* ------------------------------------------------------------------ */

    /** Never throws: a console that rejects `warn` must not blank a slot. */
    function warn(message, error) {
      try {
        if (typeof console === 'undefined' || !console) return;
        if (typeof console.warn === 'function') console.warn('[plan-graph] ' + message, error);
      } catch (ignored) {
        /* nothing left to do */
      }
    }

    /* ------------------------------------------------------------------ */
    /* values                                                             */
    /* ------------------------------------------------------------------ */

    function str(value) {
      return typeof value === 'string' ? value : '';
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

    function num(value) {
      return typeof value === 'number' && isFinite(value) ? value : 0;
    }

    function isObject(value) {
      return value !== null && typeof value === 'object' && !Array.isArray(value);
    }

    /** `{count}` substitution, matching the client locale service. */
    function fill(template, values) {
      if (typeof template !== 'string') return '';
      if (!isObject(values)) return template;
      return template.replace(/\{([a-z][a-z0-9_]*)\}/gi, function (match, name) {
        const value = values[name];
        return value === null || value === undefined ? match : String(value);
      });
    }

    /**
     * The panel answers `{ ok: true, message, ...payload }` or
     * `{ ok: false, code, message, details }` inside the gateway envelope.
     * A refusal is a successful call, so both shapes are normal values here.
     */
    function unwrap(value) {
      if (!isObject(value)) return {};
      return value;
    }

    /** Turn a host refusal into the Error the editor's banner understands. */
    function refusal(value) {
      const payload = unwrap(value);
      if (payload.ok !== false) return null;
      const code = str(payload.code);
      const error = new Error(str(payload.message) || code || 'the plan graph call was refused');
      if (code) error.code = code;
      if (isObject(payload.details)) error.details = payload.details;
      return error;
    }

    function makeError(code, message, details) {
      const error = new Error(message || code);
      if (code) error.code = code;
      if (isObject(details)) error.details = details;
      return error;
    }

    function modeOf(payload) {
      const value = unwrap(payload);
      return value.mode === 'advisory' ? 'advisory' : 'enforce';
    }

    /**
     * A blank plan, valid against `lib/graph.js`'s own rules: one task node at a
     * known position, no edges, a title inside `LENGTHS.graphTitle`, and an
     * instruction long enough to clear `LENGTHS.instruction`'s minimum of 1.
     *
     * One node with zero edges is a legal graph on purpose — `validateGraph`
     * refuses an EMPTY node list but not an unconnected one, so a plan can start
     * as a single thought and grow. Every field here is a value the host will
     * accept, so "New plan" cannot fail validation for being empty.
     */
    function blankDraft(title, stepTitle, instruction) {
      return {
        title: str(title) || 'Untitled plan',
        nodes: [
          {
            id: 'start',
            kind: 'task',
            title: str(stepTitle) || 'First step',
            instruction: str(instruction) || 'Describe what happens in this step.',
            position: { x: 96, y: 96 }
          }
        ],
        edges: []
      };
    }

    /* ------------------------------------------------------------------ */
    /* the remote contribution                                            */
    /* ------------------------------------------------------------------ */

    const identity = (value) => value;
    const strictSchema = { parse: identity };
    const codec = (typeSymbol) => ({ mode: 'strict', typeSymbol, create: () => strictSchema });
    const PAYLOAD = {
      name: 'payload',
      wire: 'payload',
      source: 'json',
      acceptsUndefined: true,
      codec: codec(PACKAGE + '#plangraph/payload')
    };

    /* The same seven descriptors the host registers in `lib/panel.js`. The
     * gateway only requires a strict parameter codec; the endpoint id is what
     * routes the call to the host face. */
    const CONTRIBUTION = {
      package: PACKAGE,
      descriptors: METHODS.map(function (method) {
        return {
          id: PACKAGE + '#plangraph/' + method,
          service: 'plangraph',
          namespace: 'plangraph',
          method: method,
          invocation: { kind: 'direct' },
          parameters: [PAYLOAD],
          result: codec(PACKAGE + '#plangraph/' + method + '/result')
        };
      })
    };

    /* ------------------------------------------------------------------ */
    /* the overlay store                                                  */
    /* ------------------------------------------------------------------ */

    /**
     * One tiny observable so `apply`, the surfaces chunk and the overlay agree
     * on whether the editor is open and on which graph. It holds attachment
     * only, never progress: the graph file stays the single source of truth.
     */
    function createStore() {
      const listeners = new Set();
      let state = { open: false, graphId: '', nonce: 0 };

      function emit() {
        listeners.forEach(function (listener) {
          try {
            listener();
          } catch (error) {
            warn('overlay listener failed', error);
          }
        });
      }

      return {
        get: function () {
          return state;
        },
        subscribe: function (listener) {
          if (typeof listener !== 'function') return function () {};
          listeners.add(listener);
          return function () {
            listeners.delete(listener);
          };
        },
        open: function (graphId) {
          state = {
            open: true,
            graphId: typeof graphId === 'string' ? graphId : '',
            nonce: state.nonce + 1
          };
          emit();
        },
        close: function () {
          if (!state.open) return;
          state = { open: false, graphId: state.graphId, nonce: state.nonce + 1 };
          emit();
        },
        toggle: function (graphId) {
          if (state.open) this.close();
          else this.open(graphId);
        }
      };
    }

    /* ------------------------------------------------------------------ */
    /* styles                                                             */
    /* ------------------------------------------------------------------ */

    const CSS = [
      /* The scrim and the dialog are portalled to `document.body`. The docked
         composer is a containing block for fixed positioning, so an overlay
         rendered inside it is trapped in the composer's stacking context — that
         is what made this panel paint under the rest of the chrome. The portal
         is the fix, not a bigger z-index. */
      '.pgx-scrim{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;',
      'justify-content:center;padding:clamp(8px,2vw,20px);pointer-events:auto;background:rgba(15,17,21,0.34)}',
      /* The margin is proportional, not fixed: at 1600px a 88px margin keeps
         the dialog reading as a layer, but measured at 360 the same 88px left a
         272px dialog inside 40px of scrim padding, so the canvas lost 72px and
         the plan name it draws shrank to nothing. clamp() gives the wide window
         its margin and the phone its width, with no breakpoint to get wrong. */
      /* As wide as the window allows, not a fixed 1200px. The canvas inside
         has to fit a whole plan at a legible scale, and 1200px of dialogue for
         a 1600px window spent the difference on a scrim: a seven-card plan
         needed 2248px and the fit bottomed out at its 55% floor, which put the
         last two cards behind the side pane. 40px of margin keeps the dialog
         reading as a layer rather than a takeover. */
      '.pgx-dialog{--pg-text-dim:color-mix(in srgb,var(--dsw-alias-label-tertiary) 60%,var(--dsw-alias-label-primary));--pg-text-dimmer:color-mix(in srgb,var(--dsw-alias-label-caption) 60%,var(--dsw-alias-label-primary));display:flex;flex-direction:column;width:min(1520px,calc(100vw - clamp(16px,5.5vw,88px)));',
      'height:min(920px,calc(100vh - clamp(16px,4.5vw,72px)));',
      'min-width:0;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;overflow:hidden;',
      'background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);',
      'font-size:13px;line-height:1.45}',
      /* The dialog is as tall as the window because the canvas needs a definite
         height to fit a plan into. The index and the empty and error notes do
         not: measured on the picker with two plans, the dialog was 730px tall
         for 190px of content, so 506px of it was blank below the buttons. A
         list sizes to its list; only a canvas takes the room. */
      '.pgx-dialog--compact{height:auto;max-height:min(920px,calc(100vh - clamp(16px,4.5vw,72px)));',
      /* And only as wide as its content: the shell is 1520px because the
         canvas has to hold a seven-card plan, but a 760px list of plans was
         centred inside it with 377px of empty panel on each side at 1600px,
         and a note saying there are no plans had the same. 792px is the list's
         own 760 maximum plus the 16px of scroll padding on each side, so the
         panel hugs its list and still gives way on a narrow window. */
      'width:min(792px,calc(100vw - clamp(16px,5.5vw,88px)))}',

      '.pgx-panel{position:relative;flex:1 1 auto;min-height:0;display:flex}',

      /* Inline mode: the same editor, mounted inside a conversation view
         instead of a portalled dialog. No scrim, no fixed positioning — the
         view strip already owns the space. `min-height` is a floor so a parent
         that does not stretch its body cannot collapse the editor to nothing. */
      /* The same two tuned colours the canvas declares, repeated here because
           the inline tab's head is not inside .pg-root and would inherit
           nothing. Both files must agree; tests/contrast.mjs measures the
           painted text, so a divergence fails there rather than waiting for
           someone to notice. */
      '.pgx-embed{--pg-text-dim:color-mix(in srgb,var(--dsw-alias-label-tertiary) 60%,var(--dsw-alias-label-primary));--pg-text-dimmer:color-mix(in srgb,var(--dsw-alias-label-caption) 60%,var(--dsw-alias-label-primary));display:flex;flex-direction:column;flex:1 1 auto;min-height:320px;width:100%;',
      'height:100%;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);',
      'font-size:13px;line-height:1.45}',

      /* The composer leaves the screen while the plan holds the view tab. The
         marker class is set by the INLINE frame only — the overlay never sets
         it — so the input comes straight back the moment the user leaves this
         tab, and a plugin can never leave the conversation mute by accident. */
      'body.pg-view-open [data-composer-seat]{display:none}',

      '.pgx-head{display:flex;align-items:center;gap:10px;padding:10px 14px;flex:none;',
      'border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base)}',
      '.pgx-head-title{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.pgx-head-sub{font-size:11px;color:var(--pg-text-dim);margin-left:auto;',
      'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:45%}',
      '.pgx-head-close{flex:none;display:inline-flex;align-items:center;justify-content:center;',
      'width:24px;height:24px;padding:0;border:0;border-radius:6px;background:transparent;',
      'color:var(--dsw-alias-label-secondary);font-size:15px;line-height:1;cursor:pointer}',
      '.pgx-head-close:hover{background:var(--dsw-alias-interactive-bg-hover);',
      'color:var(--dsw-alias-label-primary)}',
      '.pgx-head-close:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);',
      'outline-offset:1px}',
      /* Armed: the cross becomes a labelled, red button. A cross that simply
         stayed a cross would leave the warning to a tooltip nobody reads. */
      '.pgx-head-close.is-armed{width:auto;padding:0 9px;gap:5px;font-size:11px;',
      'color:var(--dsw-alias-state-error-primary);border:1px solid var(--dsw-alias-state-error-primary)}',
      /* A finger is not a pointer: measured at 390x844 this cross rendered
       * 24x24. The armed label keeps its width, since a word does not fit
       * in a square. */
      '@media (max-width:420px){.pgx-head-close{width:32px;height:32px}',
      '.pgx-head-close.is-armed{width:auto}}',

      '.pgx-scroll{flex:1 1 auto;min-height:0;overflow:auto;padding:16px}',
      '.pgx-center{display:flex;flex-direction:column;align-items:center;justify-content:center;',
      'gap:10px;padding:32px;text-align:center;color:var(--dsw-alias-label-secondary)}',
      '.pgx-note{font-size:13px;color:var(--dsw-alias-label-secondary);margin:0}',
      '.pgx-error{font-size:13px;color:var(--dsw-alias-state-error-primary);margin:0}',
      '.pgx-detail{font-size:11px;color:var(--pg-text-dim);margin:0;',
      'max-width:640px;word-break:break-word}',

      '.pgx-list{display:flex;flex-direction:column;gap:8px;max-width:760px;margin:0 auto;width:100%}',
      /* border-box, because the row is width:100% inside a 760px list and its
         own 11px of padding plus 1px of border made it 784px: 24px wider than
         the list, and 24px past the edge of the panel at every width below
         900, which spent 8px of real horizontal scroll on nothing. */
      '.pgx-row{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;text-align:left;',
      'padding:9px 11px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;',
      'background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit}',
      '.pgx-row:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      /* The row is a container now, not a button: the delete control cannot be
         nested inside the thing that opens the row. Only the opening half
         carries the pointer and the press feedback. */
      '.pgx-row-open{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 auto;',
      'text-align:left;padding:0;border:0;background:none;font:inherit;cursor:pointer;',
      'color:var(--dsw-alias-label-primary)}',
      /* The same glyph a dialog puts in its corner to close it. In a list of
         plans that glyph is a deletion, and the only thing that said so was
         the accessible name. It is a word now, at the size of the other small
         controls, and the armed step still differs by its border and its
         longer sentence rather than by being the only word in the row. */
      '.pgx-row-del{flex:none;min-width:24px;height:24px;padding:0 8px;border:1px solid transparent;',
      'border-radius:6px;background:transparent;color:var(--pg-text-dim);',
      'font:inherit;font-size:11px;line-height:1;cursor:pointer}',
      '.pgx-row-del:hover{color:var(--dsw-alias-state-error-primary);',
      'background:var(--dsw-alias-interactive-bg-hover)}',
      /* The armed step is unmistakable: a fill and a word, not a red glyph. */
      '.pgx-row-del--armed{font-size:11px;font-weight:600;padding:0 8px;',
      'color:var(--dsw-alias-state-error-primary);',
      'border-color:var(--dsw-alias-state-error-primary)}',
      '.pgx-row-cancel{flex:none;align-self:center;box-sizing:border-box;min-height:24px;height:24px;padding:0 8px;line-height:1;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:transparent;color:var(--pg-text-dim);font:inherit;font-size:11px;cursor:pointer}',
      '.pgx-row-cancel:hover{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l3)}',
      '.pgx-row-cancel:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.pgx-row-title{font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;',
      'white-space:nowrap}',
      '.pgx-row-sub{font-size:11px;color:var(--pg-text-dim)}',
      '.pgx-note--error{color:var(--dsw-alias-state-error-primary);text-align:center}',

      '.pgx-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:center}',
      /* In the index the buttons come after the rows: 8px is the gap between
         rows, so without their own separation New plan reads as part of the
         last plan. The note's actions are centred inside .pgx-center, which is
         not a .pgx-scroll, so this stays off them. */
      '.pgx-scroll>.pgx-actions{margin-top:14px}',
      '.pgx-btn{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 10px;',
      'border-radius:6px;border:0.5px solid var(--dsw-alias-border-l2);',
      'background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);',
      'font-size:12px;cursor:pointer;white-space:nowrap}',
      '.pgx-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.pgx-btn:active{background:var(--dsw-alias-interactive-bg-active)}',
      '.pgx-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.pgx-btn--primary{background:var(--dsw-alias-brand-primary);',
      'border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);font-weight:600}',
      '.pgx-btn--primary:hover{background:var(--dsw-alias-label-primary);',
      'border-color:var(--dsw-alias-label-primary)}',
      '.pgx-btn:disabled{cursor:default;opacity:0.55}',

      '.pgx-chip{display:inline-flex;align-items:center;height:18px;padding:0 7px;border-radius:5px;',
      'font-size:11px;border:1px solid var(--dsw-alias-border-l2);',
      'color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-base)}',
      '.pgx-chip--review{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}',
      '.pgx-chip--running{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}',
      /* A state colour is a fill, not an 11px text colour. Measured raw on this
         chip: `blocked` came out 2.15:1 on white, `completed` 2.28:1, and the
         `failed`/`aborted` red landed on exactly 4.5:1 -- the floor, no margin.
         Mixed 60 percent toward the primary label the way the canvas's kind dots
         and its Start/Finish badges already are, they read 4.95, 5.18 and 8.94:1
         on white, and 11.24, 10.71 and 8.66:1 on the dark surface. */
      '.pgx-chip--blocked{color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 60%,var(--dsw-alias-label-primary));',
      'border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 60%,var(--dsw-alias-label-primary))}',
      '.pgx-chip--failed,.pgx-chip--aborted{color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 60%,var(--dsw-alias-label-primary));',
      'border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 60%,var(--dsw-alias-label-primary))}',
      '.pgx-chip--completed{color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 60%,var(--dsw-alias-label-primary));',
      'border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 60%,var(--dsw-alias-label-primary))}'
    ].join('');

    /* ------------------------------------------------------------------ */
    /* the overlay component                                              */
    /* ------------------------------------------------------------------ */

    /**
     * Built inside `apply` so it closes over the translator, the store and the
     * panel bridge. Every read of `props`, of a chunk export and of `document`
     * is guarded: a throwing component blanks its slot entry.
     */
    function makeOverlay(deps) {
      const store = deps.store;
      const t = deps.t;
      const bridge = deps.bridge;
      /* Optional: a view body subscribes so the tab keeps up with the host
       * without polling. Absent in older callers and in probes. */
      const subscribe = typeof deps.subscribe === 'function' ? deps.subscribe : null;

      function useOverlayState() {
        const [state, setState] = useState(function () {
          return store.get();
        });
        useEffect(
          function () {
            return store.subscribe(function () {
              setState(store.get());
            });
          },
          []
        );
        return state;
      }

      function Chip(props) {
        const status = str(props.status);
        if (!status) return null;
        return h(
          'span',
          { className: 'pgx-chip pgx-chip--' + status },
          t('runStatus.' + status)
        );
      }

      /** `document.body` when a portal is possible, else `null` (render in place). */
      function portalTarget() {        if (!createPortal) return null;
        try {
          return typeof document !== 'undefined' && document && document.body ? document.body : null;
        } catch (error) {
          return null;
        }
      }

      function Frame(props) {
        /* One chrome, two homes. In the overlay the frame is a dialog on a
           scrim, portalled to the body. In a conversation view it is a plain
           block that fills the tab, with no close control — the tab itself is
           the way out, and a second affordance would be a lie. */
        const inline = props.inline === true;

        /* Focus never leaves the dialog while it is up.
         *
         * `aria-modal="true"` is a promise to assistive technology that the
         * rest of the page is inert. It was not true: measured on the open
         * overlay, nine presses of Tab put focus on `document.body`, one past
         * the last control, and a tenth walked into the demo page behind the
         * scrim. A dialog that says it traps focus and does not is worse than
         * one that never claimed to.
         *
         * The inline tab gets no trap: it is a page, not a modal, and Tab has
         * to be able to leave it. */
        const dialogRef = useRef(null);

        useEffect(
          function () {
            if (inline) return undefined;
            const node = dialogRef.current;
            if (!node) return undefined;

            const FOCUSABLE =
              'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

            const onKeyDown = function (event) {
              if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return;
              const all = Array.prototype.filter.call(node.querySelectorAll(FOCUSABLE), function (element) {
                return element.offsetWidth > 0 || element.offsetHeight > 0 || element === document.activeElement;
              });
              if (all.length === 0) return;
              const first = all[0];
              const last = all[all.length - 1];
              const active = document.activeElement;
              /* Wrap at both ends. Anything already outside the dialog — the
                 body, a node the canvas put focus on after unmounting — is
                 pulled back in, so a single Tab is never a leak. */
              const inside = node.contains(active);
              if (!inside) {
                event.preventDefault();
                first.focus();
                return;
              }
              if (active === last && !event.shiftKey) {
                event.preventDefault();
                first.focus();
              } else if (active === first && event.shiftKey) {
                event.preventDefault();
                last.focus();
              }
            };

            node.addEventListener('keydown', onKeyDown, true);
            return function () {
              node.removeEventListener('keydown', onKeyDown, true);
            };
          },
          [inline]
        );

        /* Marking the body, not styling the composer from here: the dock's own
           classes are hashed, and the one stable hook is `data-composer-seat`.
           The hook runs for both homes and only the inline one sets the class,
           so the input is hidden in the tab and untouched in the overlay. A
           teardown always removes it — a class left behind would mute the
           conversation for good. */
        useEffect(
          function () {
            const body = typeof document !== 'undefined' ? document.body : null;
            if (!body || !body.classList || !inline) return function () {};
            body.classList.add('pg-view-open');
            return function () {
              body.classList.remove('pg-view-open');
            };
          },
          [inline]
        );

        /* Unsaved work makes the cross destructive, so it asks once — the same
           two-step the row delete and Refresh already use. The dirty flag is
           owned by the canvas and reaches here through `props.dirty`; this
           frame has no other way to know. */
        const dirty = props.dirty === true;
        const armed = dirty && props.closeArmed === true;
        /* The inline tab keeps its promise — no second affordance while there
           is nothing to ask — but a plan with unsaved changes is exactly the
           case where a second way out has to exist: Escape inside the editor
           used to leave the tab and drop them. Measured: eight cards, one
           Escape, `openView` called, and coming back painted the seven the file
           still had. The button appears only while the question is open, which
           is the same rule the overlay's cross follows. */
        const closable = !inline || armed;
        /* A tab cannot be closed, only left, and the label has to say which one
           the press will do. */
        const discardLabel = t(inline ? 'action.discardAndLeave' : 'action.discardAndClose');

        const head = h(
          'div',
          { className: 'pgx-head' },
          h('span', { className: 'pgx-head-title' }, t('mode.title')),
          /* The run status used to sit here as well as in the canvas bar 83px
             below, so an overlay printed `Running` twice in two bands. The
             heading's own rule -- say something the screen does not already
             say -- already applied to the subtitle for exactly this reason; the
             chip was the same duplication in a different shape. A plan's state
             belongs beside the plan, and the bar prints it there for every
             status but review, where the review band states it. */
          h('span', { className: 'pgx-head-sub' }, props.subtitle || ''),
          closable
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'pgx-head-close' + (armed ? ' is-armed' : ''),
                  'data-pg': armed ? 'overlay-close-confirm' : 'overlay-close',
                  title: armed ? discardLabel : t('action.close'),
                  'aria-label': armed ? discardLabel : t('action.close'),
                  onClick: props.onClose
                },
                armed ? discardLabel : '\u00d7'
              )
            : null
        );

        if (inline) {
          return h(
            'div',
            { className: 'pgx-embed', role: 'region', 'aria-label': t('editor.canvas') },
            h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
            head,
            h('div', { className: 'pgx-panel' }, props.children)
          );
        }

        const dialog = h(
          'div',
          {
            ref: dialogRef,
            className: 'pgx-dialog' + (props.compact === true ? ' pgx-dialog--compact' : ''),
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': t('editor.canvas'),
            onClick: function (event) {
              event.stopPropagation();
            }
          },
          head,
          h('div', { className: 'pgx-panel' }, props.children)
        );

        const scrim = h(
          'div',
          {
            className: 'pgx-scrim',
            onClick: function (event) {
              /* A click on the scrim itself, never on the dialog it contains. */
              if (event.target === event.currentTarget) props.onClose();
            }
          },
          h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
          dialog
        );

        const target = portalTarget();
        return target ? createPortal(scrim, target) : scrim;
      }

      function Note(props) {
        return h(
          'div',
          { className: 'pgx-center' },
          h('p', { className: 'pgx-note' }, props.text),
          props.detail ? h('p', { className: 'pgx-detail' }, props.detail) : null,
          props.error ? h('p', { className: 'pgx-error' }, props.error) : null,
          h(
            'div',
            { className: 'pgx-actions' },
            props.onPrimary
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'pgx-btn pgx-btn--primary',
                    'data-pg': 'note-primary',
                    disabled: props.busy === true,
                    onClick: props.onPrimary
                  },
                  props.primaryLabel || t('action.newPlan')
                )
              : null,
            props.onRetry
              ? h(
                  'button',
                  { type: 'button', className: 'pgx-btn', 'data-pg': 'note-retry', onClick: props.onRetry },
                  t('action.retry')
                )
              : null,
            h(
              'button',
              { type: 'button', className: 'pgx-btn', 'data-pg': 'note-close', onClick: props.onClose },
              t('action.close')
            )
          )
        );
      }

      function Index(props) {
        const graphs = Array.isArray(props.graphs) ? props.graphs : [];
        /* Escape is handled one level up, by the shell that owns the dialog:
         * it closes the index, and the arm dies with it. This component only
         * offers the second answer to the question, so the list can stay. */
        return h(
          'div',
          { className: 'pgx-scroll' },
          h(
            'div',
            { className: 'pgx-list' },
            graphs.map(function (graph, index) {
              const id = str(graph && graph.id);
              const title = str(graph && graph.title) || id;
              const revision = num(graph && graph.revision);
              const nodes = num(graph && graph.nodeCount);
              const edges = num(graph && graph.edgeCount);
              /* One step is "1 step", not "1 steps". The dictionary carries the
               * singular beside the plural and the count picks between them;
               * the separator is the pair's own string so a language that does
               * not join counts with a comma can say so there. */
              const stepLabel = t(nodes === 1 ? 'editor.stepCountOne' : 'editor.stepCount', { count: nodes });
              const edgeLabel = t(edges === 1 ? 'editor.connectionCountOne' : 'editor.connectionCount', { count: edges });
              return h(
                'div',
                { key: id || 'graph-' + index, className: 'pgx-row' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'pgx-row-main pgx-row-open',
                    'data-pg': 'row-open',
                    onClick: function () {
                      if (id) store.open(id);
                    }
                  },
                  h('span', { className: 'pgx-row-title' }, title),
                  h(
                    'span',
                    { className: 'pgx-row-sub' },
                    t('editor.revision', { revision: revision }) +
                      ' · ' +
                      t('editor.countPair', { steps: stepLabel, edges: edgeLabel })
                  )
                ),
                h(Chip, { status: str(graph && graph.lastStatus) }),
                /* A record can be removed, not just opened. Two steps, because
                   there is no undo: the row arms, and the same control asks
                   once more before the file goes. Anything else would make a
                   mis-click destroy a plan with no way back. */
                h(
                  'button',
                  {
                    type: 'button',
                    className:
                      'pgx-row-del' + (props.removing === id ? ' pgx-row-del--armed' : ''),
                    'data-pg': 'row-del',
                    /* Named, because the list holds one of these per plan and
                     * a screen reader reading "Delete, button" twice in a row
                     * cannot tell which plan it is about to remove. The verb is
                     * still the dictionary's; the plan's name is the row's. */
                    'aria-label':
                      (props.removing === id ? t('action.confirmDelete') : t('action.delete')) + ': ' + title,
                    title: (props.removing === id ? t('action.confirmDelete') : t('action.delete')) + ': ' + title,
                    disabled: props.busy === true || (id !== '' && props.deleting === id),
                    onClick: function () {
                      if (id) props.onRemove(id);
                    }
                  },
                  props.removing === id ? t('action.confirmDelete') : t('action.delete')
                ),
                /* The armed row is a question, and a question needs both
                 * answers. Escape and this button put the arm down; the other
                 * one removes the plan. */
                props.removing === id
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'pgx-row-cancel',
                        'data-pg': 'row-del-cancel',
                        onClick: function () {
                          if (props.onCancelRemove) props.onCancelRemove();
                        }
                      },
                      t('action.cancel')
                    )
                  : null
              );
            })
          ),
          h(
            'div',
            { className: 'pgx-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'pgx-btn pgx-btn--primary',
                'data-pg': 'index-new',
                disabled: props.busy === true,
                onClick: props.onPrimary
              },
              t('action.newPlan')
            ),
            props.onRefresh
              ? h(
                  'button',
                  { type: 'button', className: 'pgx-btn', 'data-pg': 'index-refresh', onClick: props.onRefresh },
                  t('action.refresh')
                )
              : null
          ),
          /* A refusal from a delete (the run is live, the file is already gone)
             is a sentence, not a dialog — the list stays where it was. */
          props.error
            ? h('p', { className: 'pgx-note pgx-note--error', role: 'status' }, props.error)
            : null
        );
      }

      return function Editor(props) {
        const state = useOverlayState();
        /* Two homes for one editor. As an overlay it is gated on `store.open`;
           as a conversation view the tab itself IS the gate, so it renders
           unconditionally and follows whatever the session is attached to. */
        const inline = props && props.inline === true;
        const open = inline || state.open === true;
        /* The two homes resolve the graph differently and must not share one.
           The overlay is a window onto a graph somebody POINTED AT (the turn
           card's Open, a listed row), so it follows the store. The tab is a
           view of THIS chat, and a chat is attached to its own plan — reading
           the store there would show whichever plan was opened last, usually
           in another conversation. An empty id makes the host resolve the
           session's own attachment. */
        const graphId = inline ? '' : str(state.graphId);
        const sessionId = str(props && props.sessionId);

        const [chunks, setChunks] = useState({ canvas: null, inspector: null, loading: false, error: null });
        const [chunkAttempt, setChunkAttempt] = useState(0);
        const [creating, setCreating] = useState(false);
        const [createError, setCreateError] = useState('');
        const [view, setView] = useState({
          status: 'idle',
          graph: null,
          graphs: [],
          dir: '',
          mode: 'enforce',
          token: 0,
          error: null
        });
        const [nonce, setNonce] = useState(0);
        /* Delete is two-step: `removing` holds the id that has been armed by a
           first press, `deleting` the one in flight. One at a time, so a second
           row cannot be armed while the first is being written. */
        const [removing, setRemoving] = useState('');
        const onCancelRemove = useCallback(function () {
          setRemoving('');
        }, []);
        const [deleting, setDeleting] = useState('');
        const openerRef = useRef(null);
        const revisionRef = useRef(0);
        /* The working copy's dirtiness is owned by the canvas (it is the only
           thing that knows what an edit is); the close button lives up here in
           the frame. One boolean crosses the boundary, upward. */
        const [dirty, setDirty] = useState(false);
        const [closeArmed, setCloseArmed] = useState(false);

        /* The tab must notice a plan being submitted, approved or advanced, and
           the panel pushes that through `subscribe` — but the push carries no
           graph id, and this component has no store to compare against. So a
           push simply re-reads: `nonce` is already a dependency of the read
           effect, and a re-read is the cheap, honest response to "something
           changed". Nothing is polled; the push only happens when the host
           actually moved. */
        useEffect(
          function () {
            if (!inline || typeof subscribe !== 'function') return undefined;
            return subscribe(function () {
              setNonce(function (value) {
                return value + 1;
              });
            });
          },
          [inline, subscribe]
        );

        /* -- dictionaries: registered once by `apply`, bound for rendering -- */

        /* -- chunks: loaded on the first open, never at registration time -- */

        /* `chunkAttempt` is the only thing that may restart this effect. The
         * effect writes `setChunks`, so `chunks` must never appear in its own
         * dependency list: that would change a dependency, run the cleanup,
         * and drop the very result the effect is waiting for. */
        useEffect(
          function () {
            if (!open) return undefined;
            if (chunks.canvas) return undefined;
            let alive = true;
            setChunks({ canvas: null, inspector: null, loading: true, error: null });
            Promise.all([deps.loadChunk('canvas'), deps.loadChunk('inspector')]).then(
              function (loaded) {
                if (!alive) return;
                setChunks({ canvas: loaded[0], inspector: loaded[1], loading: false, error: null });
              },
              function (error) {
                if (!alive) return;
                setChunks({ canvas: null, inspector: null, loading: false, error: error });
                warn('the editor chunks did not load', error);
              }
            );
            return function () {
              alive = false;
            };
          },
          [open, chunkAttempt]
        );

        /* -- the graph: read from the panel, never from disk ---------------- */

        useEffect(
          function () {
            if (!open) return undefined;
            let alive = true;
            setView(function (before) {
              /* A re-read of a plan that is already on screen must not blank the
               * canvas. It did: every refresh flipped the overlay to the
               * "Loading…" line, which unmounts the editor and takes its state
               * with it — including the confirmation that an approval had gone
               * through, wiped a few milliseconds after it was written. */
              if (before.status === 'ready' && before.graph) {
                return Object.assign({}, before, { error: null });
              }
              return Object.assign({}, before, { status: 'loading', error: null });
            });
            bridge
              .loadView(graphId, sessionId)
              .then(function (next) {
                if (!alive) return;
                revisionRef.current = next.graph ? num(next.graph.revision) : 0;
                setView({
                  status: next.status,
                  graph: next.graph || null,
                  graphs: next.graphs || [],
                  dir: next.dir || '',
                  mode: next.mode || 'enforce',
                  token: next.token || 0,
                  error: null
                });
              })
              .catch(function (error) {
                if (!alive) return;
                setView(function (before) {
                  return Object.assign({}, before, { status: 'error', error: error });
                });
              });
            return function () {
              alive = false;
            };
          },
          [open, graphId, nonce, bridge, sessionId]
        );

        /* -- focus: remember what had it, put it back on close -------------- */

        useEffect(
          function () {
            if (!open) return undefined;
            if (typeof document !== 'undefined') {
              openerRef.current = document.activeElement || null;
            }
            return function () {
              const opener = openerRef.current;
              openerRef.current = null;
              if (!opener || typeof opener.focus !== 'function') return;
              try {
                if (typeof document !== 'undefined' && !document.contains(opener)) return;
                opener.focus({ preventScroll: true });
              } catch (error) {
                try {
                  opener.focus();
                } catch (ignored) {
                  /* the opener is gone; nothing to restore */
                }
              }
            };
          },
          [open]
        );

        /* -- Escape while the canvas chunk is not on screen yet ------------- */

        const canvasReady = Boolean(chunks.canvas && view.status === 'ready');
        useEffect(
          function () {
            if (!open || canvasReady) return undefined;
            function onKeyDown(event) {
              if (event.key !== 'Escape') return;
              event.preventDefault();
              event.stopPropagation();
              store.close();
            }
            window.addEventListener('keydown', onKeyDown, true);
            return function () {
              window.removeEventListener('keydown', onKeyDown, true);
            };
          },
          [open, canvasReady]
        );

        /* -- the actions the editor calls back into ------------------------ */

        const onSave = useCallback(
          function (doc) {
            const current = doc && typeof doc === 'object' ? doc : {};
            const id = str(current.id) || str(view.graph && view.graph.id);
            return bridge.save(id, revisionRef.current, current, sessionId).then(function (result) {
              revisionRef.current = num(result && result.revision);
              setView(function (before) {
                return Object.assign({}, before, {
                  graph: Object.assign({}, before.graph || {}, {
                    id: result && result.graphId ? result.graphId : id,
                    revision: revisionRef.current
                  }),
                  token: before.token
                });
              });
              bridge.notify(sessionId);
              return {
                graphId: result && result.graphId ? result.graphId : id,
                revision: revisionRef.current
              };
            });
          },
          [bridge, sessionId, view.graph]
        );

        const onApprove = useCallback(
          function (doc) {
            const current = doc && typeof doc === 'object' ? doc : {};
            const id = str(current.id) || str(view.graph && view.graph.id);
            const run = current.run && typeof current.run === 'object' ? current.run : null;
            const status = str(run && run.status);
            const cursor = str(run && run.cursor);
            /* Save first: the approved graph must be the one on screen, and a
             * stale editor would otherwise approve a graph the user is not
             * looking at. */
            return bridge.save(id, revisionRef.current, current, sessionId).then(function (saved) {
              revisionRef.current = num(saved && saved.revision);
              const payload = { graphId: id, baseRevision: revisionRef.current };
              if (status === 'running' || status === 'blocked') payload.node = cursor || undefined;
              return bridge.approve(payload, sessionId);
            }).then(function (result) {
              bridge.notify(sessionId);
              setNonce(function (value) {
                return value + 1;
              });
              /* The host writes a sentence for every decision ("Approved. The
               * run starts at node \"build\"."). This used to be dropped, so
               * pressing Approve repainted nothing and the review bar stayed
               * over a graph the host had already accepted. */
              return { message: str(result && result.message) };
            });
          },
          [bridge, sessionId, view.graph]
        );

        const onReject = useCallback(
          function (note) {
            const id = str(view.graph && view.graph.id);
            return bridge.reject({ graphId: id, baseRevision: revisionRef.current, note: str(note) || undefined }, sessionId).then(function (result) {
              bridge.notify(sessionId);
              setNonce(function (value) {
                return value + 1;
              });
              /* Same reason as `onApprove`: the host answers "Kept in review."
               * and this threw it away. */
              return { message: str(result && result.message) };
            });
          },
          [bridge, sessionId, view.graph]
        );

        const onRefresh = useCallback(function () {
          setNonce(function (value) {
            return value + 1;
          });
          bridge.notify(sessionId);
        }, [bridge, sessionId]);

        /* Delete a recorded graph. The first press arms the row and the second
         * removes it; that is the only confirmation step, so it has to be real
         * (a row you already armed cannot silently re-arm a different row). */
        const onRemove = useCallback(
          function (graphId) {
            const id = str(graphId);
            if (!id) return undefined;
            if (removing !== id) {
              setRemoving(id);
              return undefined;
            }
            setDeleting(id);
            return bridge.discard(id, sessionId).then(
              function () {
                setDeleting('');
                setRemoving('');
                setNonce(function (value) {
                  return value + 1;
                });
                bridge.notify(sessionId);
              },
              function (error) {
                /* A graph deleted on disk between paint and press, or one whose
                   run started in the meantime, is a normal refusal: surface it
                   and leave the list alone. */
                setDeleting('');
                setRemoving('');
                setCreateError(str(error && error.message) || t('error.generic'));
                setNonce(function (value) {
                  return value + 1;
                });
              }
            );
          },
          [bridge, sessionId, removing, t]
        );

        /* The one path that creates a graph: a valid blank draft goes straight
         * through `submit`, which allocates the id and lands the new graph in
         * review. Then the editor adopts it by id, so it opens on it. */
        const onCreate = useCallback(
          function () {
            /* The seed is text the person will read and edit, so it comes
             * from the dictionary rather than being English in every locale. */
            return bridge.submit(
              blankDraft(t('editor.untitledPlan'), t('editor.newStep'), t('editor.newStepInstruction')),
              sessionId
            ).then(function (result) {
              const graphId = str(result && result.graphId);
              revisionRef.current = num(result && result.revision);
              /* A tab cannot open itself through the store, so it adopts the
                 new graph by re-reading the attachment instead. */
              if (graphId && !inline) store.open(graphId);
              else
                setNonce(function (value) {
                  return value + 1;
                });
              bridge.notify(sessionId);
              return result;
            });
          },
          [bridge, sessionId, inline, t]
        );

        /* Closing means different things per home. The dialog closes; a tab
           cannot, so its Close button returns to the conversation instead —
           and the canvas is told that is what it is. */
        const onClose = useCallback(function () {
          /* One rule for both homes: leaving with unsaved changes asks first.
             The inline branch used to leave on the first press, so Escape in
             the Plan tab dropped the working copy with no word — the same loss
             the dialog's cross had, one surface over. A tab cannot be closed,
             but it can be left, and leaving costs the same thing. */
          if (dirty && !closeArmed) {
            setCloseArmed(true);
            return;
          }
          if (inline) {
            setCloseArmed(false);
            if (typeof props.onLeave === 'function') props.onLeave();
            return;
          }
          /* Closing a dialog is a window control: people press it to get it out
             of the way, not to answer a question about their work. On a dirty
             document the first press arms and the second leaves, so the only
             thing a single press can cost is a second press. */
          setCloseArmed(false);
          store.close();
        }, [closeArmed, dirty, inline, props.onLeave]);

        /* Clean is not a state a warning can survive: once there is nothing to
           lose, an armed cross would be a button that lies about the document. */
        useEffect(
          function () {
            if (!dirty) setCloseArmed(false);
          },
          [dirty]
        );

        /* Busy + failure state belongs to the button the user pressed, so the
         * raw create stays pure and this wrapper owns the UI consequences. */
        const createNewPlan = useCallback(function () {
          setCreating(true);
          setCreateError('');
          return onCreate().then(
            function (result) {
              setCreating(false);
              return result;
            },
            function (error) {
              setCreating(false);
              const code = str(error && error.code);
              setCreateError(refusalText(error, t));
              return null;
            }
          );
        }, [onCreate, t]);

        /* -- render ------------------------------------------------------- */

        if (!open) return null;

        const Canvas = chunks.canvas && typeof chunks.canvas.Canvas === 'function' ? chunks.canvas.Canvas : null;
        const Inspector =
          chunks.inspector && typeof chunks.inspector.Inspector === 'function' ? chunks.inspector.Inspector : null;
        let body = null;
        if (chunks.error) {
          body = h(Note, {
            text: t('error.generic'),
            detail: chunks.error && chunks.error.message ? String(chunks.error.message) : '',
            onRetry: function () {
              setChunks({ canvas: null, inspector: null, loading: false, error: null });
              setChunkAttempt(function (attempt) {
                return attempt + 1;
              });
            },
            onClose: onClose
          });
        } else if (!chunks.canvas || !chunks.inspector || !Canvas || !Inspector) {
          body = h(
            'div',
            { className: 'pgx-center' },
            h('p', { className: 'pgx-note' }, t('loading.graph'))
          );
        } else if (view.status === 'error') {
          const error = view.error;
          const code = str(error && error.code);
          /* `count` comes from the refusal's details, not from a literal. The
           * first version passed `count: 0` here, so a host refusal that named
           * two problems was printed as "0 problems" — the one number in the
           * sentence was the one number it never read. */
          /* No retry here. Measured on `?view=launcher&launcher=error`, the
           * note offered `Try again` and pressing it reissued the same `state`
           * and `load` and painted the same two sentences back: the refusal is
           * that the file is gone, so reading it again cannot answer anything
           * else, and a button that repeats an answer is a button that lies
           * about being useful. The other two notes keep their retry, because
           * there it can succeed -- a chunk that failed to load can load, and a
           * list that came back empty can fill up. */
          body = h(Note, {
            text: refusalText(error, t),
            detail: error && error.message ? String(error.message) : '',
            onClose: onClose
          });
        } else if (view.status === 'pick') {
          body = h(Index, {
            graphs: view.graphs,
            onClose: onClose,
            onPrimary: createNewPlan,
            onRefresh: onRefresh,
            onRemove: onRemove,
            onCancelRemove: onCancelRemove,
            removing: removing,
            deleting: deleting,
            error: createError,
            busy: creating
          });
        } else if (view.status === 'empty') {
          body = h(Note, {
            text: t('empty.noGraphs'),
            detail: t('empty.noGraphsBody'),
            error: createError,
            onRetry: onRefresh,
            onPrimary: createNewPlan,
            primaryLabel: t('action.newPlan'),
            busy: creating,
            onClose: onClose
          });
        } else if (view.status === 'ready' && view.graph) {
          body = h(Canvas, {
            graph: view.graph,
            reloadToken: view.token,
            t: t,
            mode: view.mode,
            Inspector: Inspector,
            onSave: onSave,
            onApprove: onApprove,
            onReject: onReject,
            onRefresh: onRefresh,
            onClose: onClose,
            onDirtyChange: setDirty,
            closeArmed: closeArmed,
            onDisarmClose: function () {
              setCloseArmed(false);
            },
            /* The two model calls the editor may make. Handed in as functions
             * rather than a service so the canvas keeps no reference to the
             * gateway and a probe can pass a stub. */
            onExpand: function (payload) {
              return bridge.expand(payload, sessionId);
            },
            onFrame: function (payload) {
              return bridge.frame(payload, sessionId);
            }
          });
        } else {
          body = h(
            'div',
            { className: 'pgx-center' },
            h('p', { className: 'pgx-note' }, t('loading.graph'))
          );
        }

        return h(
          Frame,
          {
            /* The heading has to say something the screen does not already
               say. It said the plan's own title, which the canvas prints 39px
               lower in `.pg-bar-title`, and read `Release the console gate` /
               `Release the console gate` on the same screen. What only the
               heading can say is where this plan lives on disk. */
            subtitle: view.dir,
            inline: inline,
            onClose: onClose,
            dirty: dirty,
            closeArmed: closeArmed,
            /* Only a canvas has to be given a height. A list of plans on disk
               and a note saying there are none are both as tall as what they
               hold, and a dialog that fills the window to show two rows is the
               same defect as a button that cannot act: it claims room it has
               no use for. */
            compact: view.status !== 'ready'
          },
          body
        );
      };
    }

    /* ------------------------------------------------------------------ */
    /* the launcher                                                       */
    /* ------------------------------------------------------------------ */

    /**
     * The switch that turns Graphy Planner on and off for this session.
     *
     * It is NOT the strip: the strip (`client.surfaces.js`) stays silent until
     * the mode is armed, on purpose, so it never takes composer width for
     * something the user has not asked for. This control is always present, so
     * it never returns null.
     *
     * It is also not a door. Pressing it arms or disarms and stops there; the
     * editor is reached from the Plan tab or `/graphy open`. One control, one
     * meaning — an earlier version opened the editor from here and the user had
     * to say so.
     */
    function makeLauncher(deps) {
      const t = deps.t;

      const LAUNCH_CSS = [
        '.pgl-wrap{display:contents}',
        '.pgl{display:inline-flex;align-items:center;justify-content:center;height:26px;',
        'padding:0 9px;gap:6px;border:1px solid var(--dsw-alias-border-l2);border-radius:7px;',
        'background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;',
        'line-height:1;cursor:pointer;white-space:nowrap}',
        '.pgl:hover{background:var(--dsw-alias-interactive-bg-hover);',
        'color:var(--dsw-alias-label-primary)}',
        '.pgl:active{background:var(--dsw-alias-interactive-bg-active)}',
        '.pgl:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',

        /* Armed is a STATE, not a decoration: the control reads as a switch,
           so the whole pill turns green — border, text and dot together —
           rather than a 6px dot carrying the entire message. */
        '.pgl.is-armed{border-color:var(--dsw-alias-state-success-primary);',
        'color:var(--dsw-alias-state-success-primary);',
        'background:var(--dsw-static-green-500-a08)}',
        '.pgl.is-armed:hover{background:var(--dsw-static-green-500-a12)}',
        '.pgl__mark{flex:none;width:6px;height:6px;border-radius:50%;',
        'background:var(--dsw-alias-label-caption)}',
        '.pgl.is-armed .pgl__mark{background:var(--dsw-alias-state-success-primary)}',
        '.pgl[aria-pressed="true"]:disabled{opacity:0.6;cursor:default}'
      ].join('');

      return function Launcher(props) {
        const project = props && typeof props.useProjection === 'function' ? props.useProjection('plangraph') : null;
        const armed = !!(project && project.active === true);
        const attached = project && typeof project.graphId === 'string' ? project.graphId : '';
        const seenRef = useRef(null);
        /* The glance answers asynchronously; a reply that lands after unmount
         * must not raise a dialog over a conversation it no longer belongs to. */
        const aliveRef = useRef(true);
        useEffect(function () {
          aliveRef.current = true;
          return function () {
            aliveRef.current = false;
          };
        }, []);

        /* A plan that arrives while the switch is on should SHOW UP, not wait to
         * be found. When the projection reports a graph this component has not
         * seen before, the editor opens on it. Two rules keep that from being a
         * nuisance: the first graph seen after mount is only remembered, never
         * popped (otherwise every page load would open a dialog), and a push
         * that touches the same graph does not re-open it.
         *
         * The Plan tab cannot be selected from here — the conversation's view
         * state is a module-local store the platform never exposes — so the
         * overlay is the only surface a plugin can raise on its own. */
        useEffect(function () {
          if (!armed || !attached) return;
          if (seenRef.current === null) {
            seenRef.current = attached;
            return;
          }
          if (seenRef.current === attached) return;
          seenRef.current = attached;
          /* A plan that ARRIVES should show up — but only when it is actually
           * waiting for the person. Popping the editor for a run that is merely
           * executing, or for one that finished minutes ago and was reopened,
           * would turn the one moment worth interrupting into a nuisance people
           * learn to dismiss. The status is not in the projection, so ask the
           * host; if it cannot answer, fall back to the old behaviour rather
           * than never interrupting at all. */
          if (typeof deps.glance !== 'function') {
            if (typeof deps.reveal === 'function') deps.reveal(attached);
            return;
          }
          const wanted = attached;
          Promise.resolve(deps.glance(wanted, props && props.sessionId)).then(function (answer) {
            if (aliveRef.current !== true) return;
            const status = answer && typeof answer.status === 'string' ? answer.status : null;
            if (status === null) {
              /* Unreadable: the graph is on screen in the tab anyway, and a
               * missed interruption is cheaper than a wrong one. */
              if (typeof deps.reveal === 'function') deps.reveal(wanted);
              return;
            }
            if (status !== 'review' && status !== 'blocked') return;
            if (typeof deps.reveal === 'function') deps.reveal(wanted);
          });
        }, [armed, attached]);
        /* The label states which way the switch points, so the control is not
         * a mystery pill you have to click to understand. */
        let name = t('mode.title');
        try {
          name = t('action.openPlanner');
        } catch (error) {
          /* keep the mode title */
        }
        let stateWord = armed ? t('mode.armed') : t('mode.unarmed');
        if (stateWord === 'mode.armed' || stateWord === 'mode.unarmed') stateWord = armed ? 'On' : 'Off';
        const label = name + ' — ' + stateWord;
        /* This is a SWITCH, not a door. Pressing it arms or disarms the mode and
         * nothing else: the editor lives in the Plan tab and in /graphy open.
         * Opening a dialog from here would make the switch look like a button
         * that means two things, which is how it was first built and why the
         * user had to correct it. */
        const flip = function () {
          if (deps.busy && deps.busy()) return;
          if (typeof deps.toggle !== 'function') return;
          /* A throw inside a click handler is invisible: React does not paint
           * it, the button looks alive, and the person pressing it reads that
           * as "this does nothing". That is exactly how the dotted-namespace bug
           * presented. So the handler never throws outward — a failure is a
           * warning in the host log and a switch that stays where it was. */
          try {
            deps.toggle(armed, props && props.sessionId);
          } catch (error) {
            warn('the switch could not move', error);
          }
        };
        /* A `<style>` cannot live inside a `<button>` — the parser hoists it out
         * and the button loses a child, so the sheet is a sibling in a
         * display:contents wrapper that adds no box to the composer row. */
        return h(
          'span',
          { className: 'pgl-wrap' },
          h('style', { dangerouslySetInnerHTML: { __html: LAUNCH_CSS } }),
          h(
            'button',
            {
              type: 'button',
              className: 'pgl' + (armed ? ' is-armed' : ''),
              'data-pg': 'launcher-switch',
              title: label,
              'aria-label': label,
              'aria-pressed': armed ? 'true' : 'false',
              onClick: flip
            },
            h('span', { className: 'pgl__mark', 'aria-hidden': 'true' }),
            h('span', { className: 'pgl__text' }, name)
          )
        );
      };
    }

    /* ------------------------------------------------------------------ */
    /* the plugin                                                         */
    /* ------------------------------------------------------------------ */

    return {
      /* `remote` is NOT optional here. cordis resolves a declared service by
       * isolate key, so an undeclared `remote` is not "absent at runtime" — it
       * makes every read throw `cannot get property "remote" without inject`,
       * which is exactly how the switch and the whole panel bridge went dead
       * while every harness passed (the harness fakes `ctx`, not cordis).
       * `remote.commands` rides on `remote`, so one entry covers the switch. */
      /* `remote.commands` is deliberately NOT declared here.
       *
       * Declaring it would make the namespace a hard dependency of the WHOLE
       * browser half: cordis withholds `apply` until every declared service is
       * committed, so a host that has not mounted the commands namespace would
       * lose the overlay, the Plan tab and the canvas too — all to protect one
       * switch. Measured, not assumed: with the declaration in place and no
       * commands namespace, the launcher was never registered at all.
       *
       * `ctx.get('remote.commands')` resolves the dotted key WITHOUT a
       * declaration, so the switch keeps working and nothing else pays for it. */
      inject: ['slots', 'locale', 'remote'],
      apply(ctx) {
        /* Lookups are guarded: a service that is not answering yet must not
         * stop the overlay from registering, and must not throw out of apply. */
        function lookup(key) {
          try {
            if (ctx && typeof ctx.get === 'function') {
              const found = ctx.get(key);
              if (found) return found;
            }
          } catch (ignored) {
            /* not every container answers `get` */
          }
          /* The property fallback must sit inside its own try/catch even with
           * `remote` declared in `inject`: `remote.plangraph` is not a service
           * key at all, and cordis throws for any property it does not know.
           * Outside the guard, one unknown key took the whole caller down. */
          try {
            return ctx ? ctx[key] : undefined;
          } catch (ignored) {
            return undefined;
          }
        }

        const store = createStore();
        const listeners = new Set();
        let localeChunk = null;
        let bound = null;
        let surfacesChunk = null;
        let chunks = {};
        let mounted = null;
        let active = true;

        if (typeof ctx.effect === 'function') {
          ctx.effect(function () {
            return function () {
              active = false;
              listeners.clear();
            };
          }, 'plan-graph: overlay lifetime');
        }

        /** A raw dictionary lookup, for the window before `bind` answers. */
        function t(key, params) {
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
            const table = localeChunk && isObject(localeChunk.EN) ? localeChunk.EN : {};
            text = Object.prototype.hasOwnProperty.call(table, key) ? table[key] : key;
            if (typeof text === 'string') text = fill(text, params);
          }
          return typeof text === 'string' ? text : String(key);
        }

        /* -------- chunks -------- */

        const loading = {};

        function loadChunk(name) {
          const file = './client.' + name + '.js';
          if (chunks[name]) return Promise.resolve(chunks[name]);
          if (loading[name]) return loading[name];
          const promise = Promise.resolve()
            .then(function () {
              return require.async(file);
            })
            .then(
              function (mod) {
                chunks[name] = mod;
                delete loading[name];
                return mod;
              },
              function (error) {
                delete loading[name];
                throw error;
              }
            );
          loading[name] = promise;
          return promise;
        }

        /* -------- the panel bridge -------- */

        function mountRemote() {
          if (mounted) return mounted;
          const remote = lookup('remote');
          if (!remote || typeof remote.$mount !== 'function') {
            mounted = Promise.reject(
              makeError('', 'the client api gateway is unavailable; the plan graph panel is offline')
            );
            /* A rejected promise nobody awaited yet would surface as an
             * unhandled rejection: mark it handled, the next call still sees it. */
            mounted.catch(function () {});
            return mounted;
          }
          mounted = Promise.resolve()
            .then(function () {
              return remote.$mount(CONTRIBUTION);
            })
            .then(function (disposer) {
              if (typeof disposer === 'function' && typeof ctx.effect === 'function') {
                try {
                  ctx.effect(function () {
                    return disposer;
                  }, 'plan-graph: remote contribution');
                } catch (error) {
                  warn('ctx.effect failed for the remote contribution', error);
                }
              }
              return disposer;
            });
          mounted.catch(function () {});
          return mounted;
        }

        /**
         * One call, one shape. The gateway answers `{ ok: true, value }` where
         * `value` is the host envelope, or `{ ok: false, error }` for a carrier
         * failure. A host refusal arrives inside `value` with `ok: false`, which
         * is a normal outcome and becomes an Error carrying `code`/`details`.
         */
        function callRemote(method, payload) {
          return mountRemote()
            .then(function () {
              const remote = lookup('remote.plangraph');
              if (!remote || typeof remote[method] !== 'function') {
                throw makeError('', 'remote plangraph.' + method + ' is unavailable');
              }
              return remote[method](payload && typeof payload === 'object' ? payload : {});
            })
            .then(function (result) {
              if (isObject(result) && result.ok === false) {
                const failure = isObject(result.error) ? result.error : {};
                throw makeError(str(failure.code), str(failure.message), failure.details);
              }
              const value = isObject(result) && 'value' in result ? result.value : result;
              const refused = refusal(value);
              if (refused) throw refused;
              return unwrap(value);
            });
        }

        function withSession(payload, sessionId) {
          const next = Object.assign({}, isObject(payload) ? payload : {});
          const id = str(sessionId);
          if (id) next.sessionId = id;
          return next;
        }

        /* -------- push channel for the surfaces -------- */

        let lastState = null;

        function notify(sessionId) {
          if (!active) return;
          const id = str(sessionId);
          callRemote('state', withSession({}, id)).then(
            function (payload) {
              lastState = payload;
              listeners.forEach(function (listener) {
                try {
                  listener(payload);
                } catch (error) {
                  warn('surface subscriber failed', error);
                }
              });
            },
            function (error) {
              warn('state push failed', error);
            }
          );
        }

        const bridge = {
          loadView(graphId, sessionId) {
            const id = str(graphId);
            return callRemote('state', withSession(id ? { graphId: id } : {}, sessionId)).then(
              function (statePayload) {
                let target = id;
                if (!target && statePayload.attached === true && str(statePayload.graphId)) {
                  target = str(statePayload.graphId);
                }
                if (!target) {
                  return callRemote('list', withSession({}, sessionId)).then(function (listing) {
                    const graphs = Array.isArray(listing.graphs) ? listing.graphs : [];
                    return {
                      status: graphs.length ? 'pick' : 'empty',
                      graphs: graphs,
                      dir: str(listing.dir),
                      mode: modeOf(statePayload),
                      token: 0
                    };
                  });
                }
                return callRemote('load', withSession({ graphId: target }, sessionId)).then(function (loaded) {
                  const graph = isObject(loaded.graph) ? loaded.graph : null;
                  if (!graph) {
                    throw makeError(
                      'PLAN_GRAPH_NOT_FOUND',
                      'No plan graph "' + target + '" in ' + str(loaded.dir) + '. Nothing was changed.',
                      { graphId: target, dir: str(loaded.dir) }
                    );
                  }
                  return {
                    status: 'ready',
                    graph: graph,
                    graphs: [],
                    dir: str(loaded.dir),
                    mode: modeOf(statePayload),
                    token: Date.now()
                  };
                });
              },
              function (error) {
                /* A graph that vanished answers NOT_FOUND; that is a state the
                 * overlay paints, not a crash. */
                if (str(error && error.code)) throw error;
                throw error;
              }
            );
          },

          save(graphId, baseRevision, doc, sessionId) {
            const id = str(graphId);
            if (!id) throw makeError('PLAN_GRAPH_NOT_FOUND', 'this graph has no id yet; submit it first');
            return callRemote(
              'save',
              withSession({ graphId: id, baseRevision: num(baseRevision), graph: doc }, sessionId)
            );
          },

          /** Land a brand-new draft: the only way a graph starts with no file. */
          submit(doc, sessionId) {
            return callRemote('submit', withSession({ graph: doc }, sessionId));
          },

          /** One small model call: a rough note becomes a node's three fields. */
          expand(payload, sessionId) {
            return callRemote('expand', withSession(payload, sessionId));
          },

          /** One small model call: a rough goal becomes the plan's framing. */
          frame(payload, sessionId) {
            return callRemote('frame', withSession(payload, sessionId));
          },

          approve(payload, sessionId) {
            return callRemote('approve', withSession(payload, sessionId));
          },

          /** Delete a recorded graph. No undo; the caller confirms first. */
          discard(graphId, sessionId) {
            const id = str(graphId);
            if (!id) throw makeError('PLAN_GRAPH_NOT_FOUND', 'this graph has no id; there is nothing to delete');
            return callRemote('discard', withSession({ graphId: id }, sessionId));
          },

          reject(payload, sessionId) {
            return callRemote('reject', withSession(payload, sessionId));
          },

          state(payload, sessionId) {
            return callRemote('state', withSession(payload, sessionId)).then(
              function (value) {
                return value;
              },
              function (error) {
                /* `details` travels with the refusal. Dropping it here is
                 * harmless for the seventeen lines that are plain sentences and
                 * fatal for the two that take values — the problem count and the
                 * stale-revision pair — because a surface with no `details` has
                 * nothing to fill and can only fall back to the raw message.
                 * Both of these envelopes used to drop it, which put a template
                 * in front of a reader on the turn card. */
                return {
                  ok: false,
                  code: str(error && error.code),
                  message: str(error && error.message),
                  details: isObject(error && error.details) ? error.details : null
                };
              }
            );
          },

          load(payload, sessionId) {
            return callRemote('load', withSession(payload, sessionId));
          },

          notify: notify
        };

        /* -------- dictionaries: registered once, from here -------- */

        loadChunk('locale').then(
          function (mod) {
            localeChunk = mod;
            if (!active) return;
            const service = lookup('locale');
            if (!service || typeof service.register !== 'function') {
              warn('the client locale service is unavailable; the editor shows English keys');
              return;
            }
            try {
              if (typeof ctx.effect === 'function') {
                ctx.effect(function () {
                  return service.register(mod.NS || NS, mod.DICTS);
                }, 'plan-graph: dictionaries');
              } else {
                service.register(mod.NS || NS, mod.DICTS);
              }
            } catch (error) {
              /* A duplicate registration throws. The dictionaries are already
               * in place from an earlier load, so the overlay still paints. */
              warn('locale registration failed', error);
            }
            try {
              if (typeof service.bind === 'function') {
                const candidate = service.bind(mod.NS || NS);
                if (typeof candidate === 'function') bound = candidate;
              }
            } catch (error) {
              warn('locale.bind failed', error);
            }
          },
          function (error) {
            warn('client.locale.js did not load', error);
          }
        );

        /* -------- the overlay entry -------- */

        const Overlay = makeOverlay({
          store: store,
          t: t,
          bridge: bridge,
          loadChunk: loadChunk,
          /* The panel pushes "something moved" to every listener; the tab
           * re-reads on a push. Taken off the same Set `api.subscribe`
           * exposes, so there is one channel, not two. */
          subscribe: function (listener) {
            if (typeof listener !== 'function') return function () {};
            listeners.add(listener);
            return function () {
              listeners.delete(listener);
            };
          }
        });

        const slots = lookup('slots');
        if (slots && typeof slots.inject === 'function' && typeof slots.register === 'function') {
          try {
            slots.inject(OVERLAY_SLOT, function () {
              return slots.register(
                {
                  name: OVERLAY_SLOT,
                  id: OVERLAY_ID,
                  order: OVERLAY_ORDER,
                  locale: NS,
                  label: function () {
                    return t('mode.title');
                  }
                },
                Overlay
              );
            });
          } catch (error) {
            warn('could not register the overlay slot entry', error);
          }
        } else {
          warn('the slots service is unavailable; the editor overlay is not registered');
        }

        /* -------- the launcher, beside the model selector -------- */

        /* Arming is a COMMAND, not a panel call. `/graphy` and `/graphy off` are
         * the same two paths a person types, and the host's session-event watcher
         * already turns them into the projection that paints this switch — so the
         * button cannot drift from the command it claims to be.
         *
         * The namespace is its own service key. `@deepseek-ai/dsh-api-gateway`
         * installs each mounted namespace as `remote.<namespace>` through
         * `createNamespace`, which runs `ownerCtx.plugin({ name: 'remote.commands',
         * apply })` — so the service is registered under the DOTTED key and never
         * becomes a property of the gateway object.
         *
         * The old code read `remote.commands` as a PROPERTY of the gateway. That
         * read throws `cannot get property "remote.commands" without inject`, the
         * throw escaped the click handler, React swallowed it, and the switch did
         * nothing at all while still looking alive. Session logs settled it: over
         * 258 recorded `command/run` events the shipped `plan` chip appeared 4
         * times and `graphy` never appeared once — the click never reached the
         * host.
         *
         * `ctx.get('remote.commands')` resolves the dotted key WITHOUT declaring
         * it, which is why the namespace is not in `inject`. The property read is
         * kept only as a guarded fallback for a host that ever changes its shape. */
        function commandsService() {
          const candidates = ['remote.commands', 'remote'];
          for (let index = 0; index < candidates.length; index += 1) {
            let found;
            try {
              found = typeof lookup === 'function' ? lookup(candidates[index]) : undefined;
            } catch (ignored) {
              found = undefined;
            }
            if (found && typeof found.execute === 'function') return found;
            /* The gateway object itself carries no `.commands` property, and
             * asking for one throws for the same reason. Guarded, because a
             * switch that cannot find the service must warn, not explode. */
            try {
              const nested = found ? found.commands : undefined;
              if (nested && typeof nested.execute === 'function') return nested;
            } catch (ignored) {
              /* expected: the namespace is not a gateway property */
            }
          }
          return undefined;
        }

        let flipping = false;
        function toggleMode(armed, sessionId) {
          const id = str(sessionId);
          if (!id || flipping) return Promise.resolve(false);
          const commands = commandsService();
          if (!commands) {
            warn('the command service is unavailable; the switch cannot move');
            return Promise.resolve(false);
          }
          flipping = true;
          const line = armed ? '/' + COMMAND_NAME + ' off' : '/' + COMMAND_NAME;
          return Promise.resolve()
            .then(function () {
              return commands.execute(id, line, []);
            })
            .then(function (result) {
              if (isObject(result) && result.ok === false) {
                const failure = isObject(result.error) ? result.error : {};
                warn('could not move the switch', str(failure.message) || str(failure.code));
                return false;
              }
              return true;
            })
            .catch(function (error) {
              warn('could not move the switch', error);
              return false;
            })
            .then(function (moved) {
              flipping = false;
              return moved;
            });
        }

        const Launcher = makeLauncher({
          t: t,
          toggle: toggleMode,
          /* Status is not in the session projection (lib/projection.js: it
           * carries attachment only), so "is this plan waiting for me" can only
           * be answered by the host. This is that read — one file, no cursor. */
          glance: function (graphId, sessionId) {
            const payload = str(graphId) ? { graphId: str(graphId) } : {};
            return callRemote('glance', withSession(payload, sessionId)).catch(function (error) {
              warn('glance failed', error);
              return null;
            });
          },
          /* The overlay is the one surface this plugin may raise by itself, so a
           * newly attached plan is shown there. It opens on the graph the host
           * named and the tab keeps following on its own. */
          reveal: function (graphId) {
            const id = str(graphId);
            if (!id) return;
            const now = store.get();
            if (now.open === true && str(now.graphId) === id) return;
            store.open(id);
          },
          busy: function () {
            return flipping;
          }
        });
        if (slots && typeof slots.inject === 'function' && typeof slots.register === 'function') {
          try {
            slots.inject(LAUNCH_SLOT, function () {
              return slots.register(
                {
                  name: LAUNCH_SLOT,
                  id: LAUNCH_ID,
                  order: LAUNCH_ORDER,
                  locale: NS,
                  label: function () {
                    return t('mode.title');
                  }
                },
                Launcher
              );
            });
          } catch (error) {
            warn('could not register the launcher slot entry', error);
          }
        }

        /* -------- the Plan tab, beside Context / Fleet / Statistics -------- */

        /* A view body gets `openView`, which is how it hands the user back to
           the conversation when they press the editor's Close. It is a plain
           wrapper, not a second editor: the same component that the overlay
           renders, told to lay itself out inline. */
        function PlanView(props) {
          const openView = props && typeof props.openView === 'function' ? props.openView : null;
          return h(Overlay, {
            sessionId: props && props.sessionId,
            inline: true,
            onLeave: function () {
              if (openView) openView('chat', '');
            }
          });
        }

        if (slots && typeof slots.inject === 'function' && typeof slots.register === 'function') {
          try {
            slots.inject(VIEW_SLOT, function () {
              return slots.register(
                {
                  name: VIEW_SLOT,
                  id: VIEW_ID,
                  order: VIEW_ORDER,
                  locale: NS,
                  label: function () {
                    return t('mode.title');
                  }
                },
                PlanView
              );
            });
          } catch (error) {
            warn('could not register the plan view tab', error);
          }
        }

        /* -------- the surfaces, and the handle they share -------- */

        function noteTurn(turn, record) {
          if (surfacesChunk && typeof surfacesChunk.noteTurn === 'function') {
            try {
              return surfacesChunk.noteTurn(turn, record);
            } catch (error) {
              warn('noteTurn failed', error);
            }
          }
          return false;
        }

        const api = {
          t: t,
          open: function (graphId) {
            store.open(str(graphId));
          },
          close: function () {
            store.close();
          },
          state: function (payload) {
            return bridge.state(payload);
          },
          load: function (payload) {
            return bridge.load(payload).then(
              function (value) {
                return value;
              },
              function (error) {
                /* `details` travels with the refusal. Dropping it here is
                 * harmless for the seventeen lines that are plain sentences and
                 * fatal for the two that take values — the problem count and the
                 * stale-revision pair — because a surface with no `details` has
                 * nothing to fill and can only fall back to the raw message.
                 * Both of these envelopes used to drop it, which put a template
                 * in front of a reader on the turn card. */
                return {
                  ok: false,
                  code: str(error && error.code),
                  message: str(error && error.message),
                  details: isObject(error && error.details) ? error.details : null
                };
              }
            );
          },
          approve: function (payload) {
            return bridge.approve(payload);
          },
          discard: function (payload) {
            const id = str(payload && payload.graphId);
            return bridge.discard(id, str(payload && payload.sessionId));
          },
          reject: function (payload) {
            return bridge.reject(payload);
          },
          subscribe: function (listener) {
            if (typeof listener !== 'function') return function () {};
            listeners.add(listener);
            return function () {
              listeners.delete(listener);
            };
          },
          noteTurn: noteTurn
        };

        loadChunk('surfaces').then(
          function (mod) {
            surfacesChunk = mod;
            if (!active) return;
            if (!mod || typeof mod.registerSurfaces !== 'function') {
              warn('client.surfaces.js has no registerSurfaces export');
              return;
            }
            try {
              mod.registerSurfaces(ctx, api);
              notify('');
            } catch (error) {
              warn('registerSurfaces failed', error);
            }
          },
          function (error) {
            warn('client.surfaces.js did not load', error);
          }
        );

        /* A handle for anything that needs to open the editor without a slot
         * prop — the `/graphy open` command path, a future surface, a test.
         * Guarded: a name clash must not stop the overlay from existing. */
        try {
          if (typeof ctx.provide === 'function') {
            ctx.provide(SERVICE_KEY, {
              open: api.open,
              close: api.close,
              openGraph: function () {
                return store.get().graphId;
              },
              isOpen: function () {
                return store.get().open;
              },
              state: api.state,
              noteTurn: noteTurn
            });
          }
        } catch (error) {
          warn('could not provide the ' + SERVICE_KEY + ' handle', error);
        }

        return function () {
          active = false;
          listeners.clear();
        };
      }
    };
  }
});
