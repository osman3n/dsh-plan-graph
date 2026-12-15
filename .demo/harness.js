/**
 * Demo harness: renders the REAL Graphy Planner chunks in a real browser.
 *
 * This file is not shipped and not part of the plugin. It exists so a
 * screenshot can show the plugin's own components rather than a drawing of
 * them: the same `client.canvas.js`, `client.inspector.js` and `client.locale.js`
 * the loader serves into the app.
 *
 * Three things are faked, and only three:
 *   1. `window.__ModuleLoader__` — the browser's chunk registry. The plugin
 *      calls it once per file; here it stores the factory and hands the module
 *      back to `require`.
 *   2. The panel bridge. In the app that is a Typert gateway over the host's
 *      `plangraph` service; here it answers from a fixture. The component
 *      cannot tell the difference, which is the point: every pixel below comes
 *      from the plugin's own render path.
 *   3. `localStorage` — the legend position is a view preference the canvas
 *      persists. Each route starts from the default corner so a screenshot is
 *      reproducible; the driver passes `?legend=hidden` to prove the hidden
 *      tab renders too.
 *
 * Nothing here knows what a node looks like. There is no class name from the
 * plugin in this file except the three module names, and no drawing code at
 * all: the routes below differ only in WHICH fixture and WHICH props go into
 * `mod.Canvas`.
 *
 * Routes
 *   ?view=canvas   (default) the whole editor, graph fitted
 *   ?view=node     the editor with one node selected, so the real Inspector
 *                  paints in `aside.pg-side`; `?node=<id>` picks the node
 *   ?view=palette  one of every node kind in a row — the shape-regression sheet
 *   ?view=launcher the plugin ENTRY (`client.js`), booted through its own
 *                  `apply`: the overlay, the plan index, or the launcher pill
 *   ?view=check    any of the above plus the self-check panel underneath
 *
 * Query parameters
 *   view=canvas|node|palette|launcher|check
 *   graph=<fixture id>        monkey-testing | release-gate | palette
 *   node=<node id>            which node the node view selects
 *   layout=auto|raw           auto (default) runs the product's own autoLayout
 *   check=1                   run the self-check on any view
 *   legend=shown|hidden       legend corner state
 *   launcher=overlay|pick|empty|error|pill|view
 *                             which branch the fake host answers with
 *   armed=0|1                 whether the session is already switched on
 */

const CHUNKS = {}
const registry = {}

window.__ModuleLoader__ = {
  load(registration) {
    registry[registration.chunk || registration.id] = registration
    return registration
  }
}

/** Resolve a chunk by the same `./client.<name>.js` spec the plugin uses. */
function requireAsync(spec) {
  const file = String(spec).replace(/^\.\//, '')
  if (CHUNKS[file]) return Promise.resolve(CHUNKS[file])
  const reg = registry[file]
  if (!reg) return Promise.reject(new Error('no chunk registered as ' + file))
  const mod = reg.factory(requireSync)
  CHUNKS[file] = mod
  return Promise.resolve(mod)
}

/** The plugin asks only for react and react-dom; both are on the page. */
function requireSync(specifier) {
  if (specifier === 'react') return window.React
  if (specifier === 'react-dom') return window.ReactDOM
  throw new Error('harness require: unexpected module ' + specifier)
}
requireAsync.async = requireAsync
window.require = requireSync
requireSync.async = requireAsync

/* ------------------------------------------------------------------ */
/* the theme: the app's own token values, copied verbatim              */
/* ------------------------------------------------------------------ */

/**
 * Extracted from `@deepseek-ai/dsh-client-ui-theme`. The plugin only names
 * `--dsw-*` tokens, so painting them with the host's real values is what makes
 * the screenshot honest: change a token here and the plugin really does look
 * different, because the plugin never picks a colour of its own.
 */
const THEME_LIGHT = `
--dsw-alias-bg-base:#fff;
--dsw-alias-bg-layer-1:#fff;
--dsw-alias-bg-layer-2:#fff;
--dsw-alias-bg-overlay:#e9ecf2;
--dsw-alias-border-l1:#0000000a;
--dsw-alias-border-l2:#0000001a;
--dsw-alias-border-l3:#0000001f;
--dsw-alias-brand-primary:#0f1115;
--dsw-alias-label-primary:#0f1115;
--dsw-alias-label-secondary:#61666b;
--dsw-alias-label-tertiary:#81858c;
--dsw-alias-label-caption:#adb2b8;
--dsw-alias-state-error-primary:#ec1313;
--dsw-alias-state-idle-primary:#d4d4d4;
--dsw-alias-state-success-primary:#22c55e;
--dsw-alias-state-warn-primary:#f59e0b;
--dsw-alias-interactive-bg-hover:#2631480f;
--dsw-alias-interactive-bg-active:#2631481a;
--dsw-alias-button-info-fill:#4176e6;
--dsw-specific-sidebar-fill:#f9fafb;
--dsw-static-green-500-a08:#22c55e14;
--dsw-static-green-500-a12:#22c55e1f;
`

/**
 * The same tokens with the host's dark values, under the same selector the host
 * uses (`body[data-ds-dark-theme]`). Copied from the shipped
 * `@deepseek-ai/dsh-client-ui-theme` stylesheet, resolving each alias to the
 * static value it points at, because this harness paints no static palette of
 * its own.
 *
 * This exists because `docs/verification.md` lists "confirm the editor reads
 * correctly in both light and dark theme" as unproven, and every screenshot
 * this repository has ever taken was light. A token-only stylesheet is exactly
 * the kind of thing that *should* survive a palette swap, but "should" is what
 * the check is for.
 */
const THEME_DARK = `
--dsw-alias-bg-base:#151517;
--dsw-alias-bg-layer-1:#232324;
--dsw-alias-bg-layer-2:#2c2c2e;
--dsw-alias-bg-overlay:#61666b;
--dsw-alias-border-l1:#ffffff0f;
--dsw-alias-border-l2:#ffffff1f;
--dsw-alias-border-l3:#ffffff29;
--dsw-alias-brand-primary:#f9fafb;
--dsw-alias-label-primary:#f9fafb;
--dsw-alias-label-secondary:#cfd3d6;
--dsw-alias-label-tertiary:#adb2b8;
--dsw-alias-label-caption:#81858c;
--dsw-alias-state-error-primary:#f25a5a;
--dsw-alias-state-idle-primary:#545557;
--dsw-alias-state-success-primary:#22c55e;
--dsw-alias-state-warn-primary:#f59e0b;
--dsw-alias-interactive-bg-hover:#ffffff14;
--dsw-alias-interactive-bg-active:#ffffff24;
--dsw-alias-button-info-fill:#7aaaff;
--dsw-specific-sidebar-fill:#1b1b1c;
--dsw-static-green-500-a08:#22c55e14;
--dsw-static-green-500-a12:#22c55e1f;
`


/* ------------------------------------------------------------------ */
/* boot                                                               */
/* ------------------------------------------------------------------ */

/* The chunks register themselves when their `<script>` runs, which is AFTER
 * this file. So boot waits for the one chunk the page needs. */
;(async function boot() {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (registry['client.canvas.js']) break
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  if (!registry['client.canvas.js']) {
    throw new Error('no chunk registered as client.canvas.js — did the copy step run?')
  }

  const params = new URLSearchParams(location.search)
  const fixtureId = params.get('graph') || 'monkey-testing'
  const view = params.get('view') || 'canvas'
  const theme = params.get('theme') === 'dark' ? 'dark' : 'light'
  const wantCheck = params.get('check') === '1' || view === 'check'
  const route = view === 'check' ? params.get('route') || 'canvas' : view
  const FIXTURES = window.__DEMO_FIXTURES__
  if (!FIXTURES) throw new Error('fixtures.js did not load: window.__DEMO_FIXTURES__ is undefined')
  const raw = FIXTURES[fixtureId]
  if (!raw) {
    throw new Error('unknown fixture "' + fixtureId + '" — known: ' + Object.keys(FIXTURES).join(', '))
  }

  /* A screenshot has to be reproducible, so the legend starts in its home
   * corner on every route instead of inheriting whatever a previous run left
   * behind. The hidden variant is a different fixture-independent view.
   *
   * `keeplegend=1` is the opt-out, and it exists because one click-through
   * check is ABOUT the legend remembering where it was put: clearing the store
   * before that load would test the harness rather than the product. */
  const legendMode = params.get('legend') === 'hidden' ? 'hidden' : 'shown'
  const keepLegend = params.get('keeplegend') === '1'
  try {
    if (keepLegend) {
      /* leave whatever a previous drag stored */
    } else if (legendMode === 'hidden') {
      window.localStorage.setItem('dsh.plan-graph.legend', JSON.stringify({ hidden: true }))
    } else {
      window.localStorage.removeItem('dsh.plan-graph.legend')
    }
  } catch (error) {
    /* localStorage can be unavailable under file://; the default corner is fine */
  }

  /* `?theme=dark` swaps the palette through the host's own selector. The body
   * carries it, matching the real stylesheet, so this is the same cascade the
   * app uses rather than a class the plugin has to know about.
   *
   * The page background comes from the token rather than a literal `#fff`,
   * which is what makes the swap visible at all: with the literal, the cards
   * would turn dark and sit on white. */
  if (theme === 'dark') {
    document.body.setAttribute('data-ds-dark-theme', '')
    document.documentElement.style.colorScheme = 'dark'
  }

  const style = document.createElement('style')
  style.textContent =
    ':root{' + THEME_LIGHT + '}' +
    'body[data-ds-dark-theme]{' + THEME_DARK + '}' +
    `html,body{margin:0;height:100%;background:var(--dsw-alias-bg-base);
      font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
    #stage{position:relative;height:100vh}
    #report{position:relative;padding:14px 18px;border-top:2px solid #0f1115;
      font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
      white-space:pre-wrap;background:#fbfbfc;color:#0f1115}
    #report.is-pass{border-top-color:#22c55e}
    #report.is-fail{border-top-color:#ec1313}
    /* height:auto collapsed #stage to 0px, so .pg-viewport measured
     * 1141x0 and the self-check honestly reported every card and port as
     * outside the viewport. The product was fine; the harness had removed
     * the height it was measuring against. */
    body.with-report{overflow:auto}
    body.with-report #stage{height:100vh;position:relative}
  `
  document.head.appendChild(style)

  await requireAsync('./client.locale.js')
  const mod = await requireAsync('./client.canvas.js')
  const insp = await requireAsync('./client.inspector.js')

  /* The product's own layout engine runs over the fixture, rather than
   * trusting hand-written coordinates. Two reasons: a fixture with hand-placed
   * nodes proves nothing about whether auto-layout works, and hand coordinates
   * go stale the moment a node kind changes size — which is exactly what
   * happened when the diamond grew to fit its own title. `?layout=raw` keeps
   * the authored positions for the palette sheet, where the authored positions
   * ARE the drawing.
   *
   * This has to sit AFTER `mod` is resolved: putting it above the declaration
   * throws `ReferenceError: Cannot access 'mod' before initialization`, because
   * a `const` in the same scope is in its temporal dead zone until its line
   * runs. The first version of this code did exactly that, and the whole page
   * rendered one line of text — which is why the self-check asserts
   * `__DEMO_READY__` and a card count instead of just trusting the exit code. */
  let graph = params.get('layout') === 'raw' ? raw : mod.autoLayout(raw)

  /* Deliberate regressions, for `scripts/demo.mjs --self-test`.
   *
   * Each one re-creates a defect the fix removed, and the driver asserts the
   * self-check turns RED. Without this the check could rot into a list of
   * assertions that agree with whatever the page happens to do — the classic
   * way a visual test becomes decoration.
   *
   * Everything here lives in the DEMO PAGE. The plugin file on disk is copied
   * byte for byte and never touched, so an injected defect cannot leak into
   * the shipped component or into a committed screenshot. */
  const inject = params.get('inject')
  const injectedCss = []
  if (inject === 'clip') {
    /* the original defect: the silhouette cut out of the card element itself,
     * so its text and its absolutely-positioned ports are clipped too. */
    injectedCss.push(
      '.pg-node--kind-decide{clip-path:polygon(50% 0,100% 50%,50% 100%,0 50%);' +
      'padding:8px 26px!important}',
      '.pg-node--kind-delegate{clip-path:polygon(11% 0,100% 0,89% 100%,0 100%);' +
      'padding:8px 24px!important}',
      '.pg-node--kind-decide::before,.pg-node--kind-delegate::before{' +
      'clip-path:none!important}',
      '.pg-node--kind-decide::after,.pg-node--kind-delegate::after{display:none!important}'
    )
  } else if (inject === 'truncate') {
    /* The decide title happens to fit on one line at its new width, so clamping
     * it to one line truncates nothing and the check is right to stay green —
     * my first version of this injection did exactly that and proved nothing.
     * A box shorter than a single line cuts a real glyph line whatever the
     * text, which is the honest version of the defect. */
    injectedCss.push(
      '.pg-node .pg-node-title{max-height:10px!important;overflow:hidden!important;' +
      'display:block!important;-webkit-line-clamp:unset!important}'
    )
  } else if (inject === 'state') {
    /* the renderer is fine; the FIXTURE is starved of the two weaker layers,
     * which is exactly the fixture bug the demo shipped with. */
    graph = JSON.parse(JSON.stringify(graph))
    graph.run = Object.assign({}, graph.run, { states: {}, edges: {}, cursor: null })
  } else if (inject === 'noscale') {
    injectedCss.push('.pg-world{transform:scale(0.3)!important;transform-origin:0 0!important}')
  } else if (inject === 'overlap') {
    graph = JSON.parse(JSON.stringify(graph))
    const first = graph.nodes[0]
    graph.nodes.forEach((node) => {
      if (node.id === 'loop') node.position = { x: first.position.x, y: first.position.y }
    })
  } else if (inject === 'samekind') {
    /* Kinds stop looking different from each other: same silhouette, same
     * border treatment, same kind mark. This is the defect `palette.distinct`
     * exists to catch, and without a way to produce it that assertion would
     * only ever be able to pass — which is the same as not having it. */
    injectedCss.push(
      '.pg-node{border-radius:10px!important;--pg-kind-mark:var(--dsw-alias-label-caption)!important}',
      '.pg-node--kind-check{border-left-width:1px!important;border-right-width:1px!important;' +
      'border-left-style:solid!important;border-right-style:solid!important}',
      '.pg-node--kind-human{border-radius:10px!important}'
    )
  } else if (inject === 'squash') {
    /* The third defect, reduced to exactly its anchoring symptom: the scale is
     * legal (it sits on the 0.55 floor, so `fit.scale` stays green) and the
     * whole graph is on screen (so `fit.origin` and `fit.visible` stay green),
     * but the view is not CENTRED — it is pinned to the top-left with no
     * padding, which is what "centred a too-wide graph" degenerated into.
     *
     * A surgical injection matters: one that reddens four checks at once
     * cannot show which check is doing the work. My first attempt translated
     * the world by -260px and reddened `clip.ports`, `fit.origin` and
     * `fit.visible` as well; it proved the suite was broken, not that
     * `fit.anchor` was working. This version reddens `fit.anchor` alone. */
    injectedCss.push('.pg-world{transform:scale(0.55)!important;transform-origin:0 0!important}')
  }

  /* Applied AFTER the plugin's own `<style>` element, which the Canvas renders
   * inside its root. That element is mounted later, so a plain rule here would
   * lose the cascade; every injected rule ends in `!important` for the same
   * reason. The injection is also re-applied after render, below, because the
   * Canvas mounts its stylesheet on the first commit. */
  function applyInjectedCss() {
    if (!injectedCss.length) return
    let tag = document.getElementById('demo-injected')
    if (!tag) {
      tag = document.createElement('style')
      tag.id = 'demo-injected'
      document.head.appendChild(tag)
    }
    tag.textContent = injectedCss.join('\n')
  }

  const localeMod = CHUNKS['client.locale.js'] || {}
  const DICTS = localeMod.DICTS || {}
  const t = function (key, values) {
    const table = DICTS.en || {}
    let text = Object.prototype.hasOwnProperty.call(table, key) ? table[key] : key
    if (values && typeof text === 'string') {
      Object.keys(values).forEach(function (name) {
        text = text.split('{' + name + '}').join(String(values[name]))
      })
    }
    return text
  }

  const stage = document.createElement('div')
  stage.id = 'stage'
  document.body.appendChild(stage)

  const root = ReactDOM.createRoot(stage)

  /* Every callback the Canvas can fire lands here.
   *
   * The screenshots prove what the product LOOKS like; they never press
   * anything, so until `scripts/clickthrough.mjs` arrived no button had been
   * operated even once. A click that repaints is not the same as a click that
   * reached the host, and only a recorded call can tell them apart: "Save did
   * something" is unprovable from pixels, "Save called onSave with this graph"
   * is not. */
  const calls = []
  window.__DEMO_CALLS__ = calls
  function record(name, payload) {
    calls.push({ name: name, payload: payload, at: Date.now() })
  }

  const common = {
    graph: graph,
    t: t,
    mode: 'enforce',
    Inspector: insp.Inspector,
    onSave: (doc) => {
      record('save', doc)
      /* `?hang=save` makes this call never settle, which is what a host call
       * that is stuck, disconnected or waiting on a lock does. The point is to
       * measure what the bar does while that promise is outstanding. */
      if (params.get('hang') === 'save') return new Promise(function () {})
      return Promise.resolve({ graphId: doc.id, revision: doc.revision + 1 })
    },
    /* The host answers a decision with a sentence, and the canvas shows it.
     * Both of these used to resolve with `{}`, which is also what the client
     * threw away, so neither end could show that anything had happened. */
    onApprove: (doc) => {
      record('approve', doc)
      if (params.get('hang') === 'approve') return new Promise(function () {})
      const cursor = doc && doc.run ? String(doc.run.cursor || '') : ''
      return Promise.resolve({ message: cursor ? 'Approved. The run starts at node "' + cursor + '".' : 'Approved.' })
    },
    onReject: (note) => {
      record('reject', note)
      return Promise.resolve({ message: 'Kept in review.' })
    },
    onRefresh: () => record('refresh'),
    onClose: () => record('close'),
    /* The AI call is replaced, never performed: a click-through run must not
     * depend on a model being reachable, and the parser already has its own
     * test. What this proves is that pressing the button reaches the host with
     * the phrase the person typed. */
    onExpand: (input) => {
      record('expand', input)
      return Promise.resolve({
        ok: true,
        node: { instruction: 'Instruction written by the stub for ' + String(input.phrase || '').slice(0, 40) }
      })
    },
    onFrame: (input) => {
      record('frame', input)
      /* The same refusal the entry route can produce, for the canvas route:
       * `?refuse=revision` makes this call fail the way a stale revision does.
       * The note beside the button has to carry the number, not the template
       * it was written in. */
      if (params.get('refuse') === 'revision') {
        /* A REJECTION, not a resolved `{ok:false}`: the real prop is
         * `client.js`'s `callRemote`, which turns the host's envelope into a
         * thrown error before the canvas ever sees it. A stub that resolved
         * instead would send the refusal down the success branch and the catch
         * under test would never run.
         *
         * The details are `stale(baseRevision, revision)`'s own bag, from
         * `lib/panel.js`: `baseRevision` is the one that went out of date and
         * `revision` is where the file is now. An earlier version of this stub
         * sent `{revision: 4, current: 9}`, which no host call produces, so the
         * note was measuring a shape the app never sees. */
        const refusal = new Error('Revision 4 is no longer current; the graph is at revision 9.');
        refusal.code = 'PLAN_GRAPH_STALE_REVISION';
        refusal.details = { baseRevision: 4, revision: 9 };
        return Promise.reject(refusal)
      }
      return Promise.resolve({ ok: true, framing: { title: input.title, start: input.start, expectedResult: input.expectedResult } })
    }
  }

  /* ------------------------------------------------------------------ */
  /* the plugin entry, booted the way the app boots it                   */
  /* ------------------------------------------------------------------ */

  /* The launcher pill, the plan index and the editor overlay live in
   * `client.js` — not in the two components the other routes render. Until this
   * block existed, the 18 buttons in that file had never been pressed: a
   * screenshot of a pill proves it is painted, not that pressing it switches
   * anything on.
   *
   * So the entry is booted for real, through its own `apply`. Four things are
   * faked and nothing else: `ctx` (service lookup, effects, provision),
   * `slots` (registration), `remote` (the gateway and its mounted `plangraph`
   * namespace) and `useProjection` (the host's push channel). Every component,
   * every handler and every piece of markup below is the shipped one. */
  async function bootEntry() {
    const registrations = {}
    const provided = {}
    const hostCalls = []
    window.__DEMO_HOST_CALLS__ = hostCalls
    function recordHost(method, payload) {
      hostCalls.push({ method: method, payload: payload, at: Date.now() })
    }

    /* `?launcher=` picks which answer the host would give, because each one
     * paints a different branch of the overlay and only some of them can be
     * reached by pressing something. */
    const mode = params.get('launcher') || 'overlay'
    /* A switch for refusals, kept beside `mode` because both choose what the
     * stubbed host answers. */
    const refuse = params.get('refuse') || ''
    const armed = params.get('armed') !== '0'

    const pickGraphs = [
      { id: 'monkey-testing', title: 'Monkey test the CEC release', revision: 3, nodeCount: 7, edgeCount: 8, lastStatus: 'running' },
      { id: 'release-gate', title: 'Release the console gate', revision: 7, nodeCount: 6, edgeCount: 7, lastStatus: 'blocked' }
    ]

    /* The fixture the canvas would edit, stamped the way a stored graph is. */
    const stored = JSON.parse(JSON.stringify(graph))
    stored.id = 'monkey-testing'
    stored.revision = 3

    /* Approving a plan moves its run out of review, and the next read must say
     * so. A stub that kept answering `review` would let the client leave the
     * review bar standing over a run that had already started — which is the
     * defect this fixture is here to expose, not to hide. */
    let runStatus = stored.run && stored.run.status ? String(stored.run.status) : 'review'
    /* The graph `submit` just made. Without this the fixture answered a load
     * of `submitted-plan` with `stored` — the seven-step fixture — so pressing
     * `New plan` opened somebody else's plan while the check that covers the
     * press only asserted a canvas had appeared. */
    let submitted = null

    /* The turn card is the fourth surface that paints a refusal, and the only
     * one with no route of its own until now. Its strip is fed by a cheap state
     * read, so the way to make it paint an error is to fail that read.
     *
     * The envelope carries a `details` bag on purpose. The two dictionary lines
     * that take values — the problem count and the stale-revision pair — can
     * only be filled from `details`, and a stub that sent a bare code and
     * message would let a surface that drops `details` look correct. */
    const cardBroken = mode === 'card' && params.get('card') === 'broken'

    const plangraph = {
      state(payload) {
        recordHost('state', payload)
        if (cardBroken) {
          /* The gateway's failed envelope nests under `error`; a flat
           * `{ok:false, code, message}` reaches `callRemote` as an empty failure
           * and paints the generic line instead of this one. Same shape as the
           * `load` stub above, for the same reason. */
          return {
            ok: false,
            error: {
              code: 'PLAN_GRAPH_INVALID',
              /* The host writes this sentence in all four of its own builders
               * (`lib/graph.js`, `lib/panel.js`, `lib/tools.js`, and the
               * contract in `docs/protocol.md`). It used to read "The graph was
               * not saved: 2 problem(s)." — true of Save and false of Approve,
               * which reaches the same check. This stub said `problems` before
               * that, which is the wording the client used to carry, so the
               * fixture and the screen were wrong in the same direction and
               * neither showed it. Two problems now read "2 problems"; one
               * reads "1 problem. Fix it" (see tests/plural-forms.mjs). */
              message: 'The plan has 2 problems. Fix them, then save or approve it.',
              details: {
                problems: [
                  { path: '/nodes/0/title', code: 'missing', detail: 'needs a title' },
                  { path: '/edges/1', code: 'unknown_endpoint', detail: 'no such node' }
                ]
              }
            }
          }
        }
        if (mode === 'pick' || mode === 'empty') {
          return { ok: true, attached: false, mode: 'enforce', open: true }
        }
        return { ok: true, graphId: 'monkey-testing', attached: true, mode: 'enforce', open: true }
      },
      list(payload) {
        recordHost('list', payload)
        return { ok: true, dir: '/demo/plans', graphs: mode === 'empty' ? [] : pickGraphs }
      },
      load(payload) {
        recordHost('load', payload)
        if (mode === 'error') {
          /* The gateway's own envelope: a failed call nests under `error`, while
           * a successful one is flat. `callRemote` reads both, and only this
           * shape carries the code through to the banner.
           *
           * The code here used to be `PLAN_GRAPH_INVALID` with
           * `details: { count: 2 }`, which the real host never produces for a
           * load — `load` can only answer `PLAN_GRAPH_NOT_FOUND` or
           * `PLAN_GRAPH_NO_SESSION`, and `notFound` carries `{graphId, dir}`,
           * not a count. The stub was inventing a refusal the host cannot send,
           * so the "2 problems" assertion was testing the fixture. */
          return {
            ok: false,
            error: {
              code: 'PLAN_GRAPH_NOT_FOUND',
              message: 'No plan graph "deleted-elsewhere" in /demo/plans. Nothing was changed.',
              details: { graphId: 'deleted-elsewhere', dir: '/demo/plans' }
            }
          }
        }
        const known = payload && payload.graphId === 'submitted-plan' && submitted
        const answer = JSON.parse(JSON.stringify(known ? submitted : stored))
        if (answer.run && typeof answer.run === 'object') answer.run.status = runStatus
        return { ok: true, dir: '/demo/plans', graph: answer }
      },
      save(payload) {
        recordHost('save', payload)
        return { ok: true, graphId: payload.graphId, revision: Number(payload.baseRevision || 0) + 1 }
      },
      submit(payload) {
        recordHost('submit', payload)
        const graph = payload && payload.graph ? JSON.parse(JSON.stringify(payload.graph)) : null
        if (graph) {
          graph.id = 'submitted-plan'
          graph.revision = 1
          submitted = graph
        }
        return { ok: true, graphId: 'submitted-plan', revision: 1 }
      },
      /* `lib/panel.js` answers a decision with a sentence, through its `ok()`
       * helper. Returning a bare `{ ok: true }` here would let the client drop
       * the message and still look correct, which is exactly the defect this
       * fixture exists to catch. */
      approve(payload) {
        recordHost('approve', payload)
        if (payload && payload.node) {
          runStatus = 'running'
          return { ok: true, message: 'Gate released.', status: 'running', cursor: payload.node }
        }
        const start = String((stored.nodes[0] || {}).id || 'start')
        runStatus = 'running'
        return { ok: true, message: 'Approved. The run starts at node "' + start + '".', status: 'running', cursor: start }
      },
      reject(payload) {
        recordHost('reject', payload)
        return { ok: true, message: 'Kept in review.', reviewRounds: 2 }
      },
      discard(payload) {
        recordHost('discard', payload)
        return { ok: true }
      },
      expand(payload) {
        recordHost('expand', payload)
        return { ok: true, node: { instruction: 'Instruction written by the stub for ' + String(payload.phrase || '').slice(0, 40) } }
      },
      frame(payload) {
        recordHost('frame', payload)
        /* `?launcher=refuse` makes this call fail the way a stale revision
         * does, so the sentence the person sees is measured rather than
         * assumed. The details are the host's own bag: the locale entry is
         * written against `{revision}`, and a client that forgets to fill it
         * paints the braces. */
        if (refuse === 'revision') {
          return {
            ok: false,
            error: {
              code: 'PLAN_GRAPH_STALE_REVISION',
              message: 'Revision 4 is no longer current; the graph is at revision 9.',
              details: { baseRevision: 4, revision: 9 }
            }
          }
        }
        return { ok: true, framing: { title: payload.title, start: payload.start, expectedResult: payload.expectedResult } }
      },
      glance(payload) {
        recordHost('glance', payload)
        return { ok: true, graphId: 'monkey-testing', status: 'review' }
      }
    }

    const locale = {
      register() {
        return function () {}
      },
      /* Answering null keeps `t` on the chunk's own EN table, which is the same
       * table the screenshots are painted from. */
      bind() {
        return null
      }
    }

    const slots = {
      inject(name, factory) {
        if (typeof factory !== 'function') return
        registrations[name] = factory()
      },
      register(options, Component) {
        return { options: options, Component: Component }
      }
    }

    const remote = {
      $mount(contribution) {
        recordHost('mount', Array.isArray(contribution && contribution.descriptors) ? contribution.descriptors.length : 0)
        return function () {}
      },
      plangraph: plangraph,
      commands: {
        execute(id, command, args) {
          recordHost('command', { id: id, command: command, args: args })
          return Promise.resolve({ ok: true })
        }
      }
    }

    /* Dotted keys resolve, because the entry reads `remote.plangraph` through
     * `ctx.get` — a gateway namespace is never a property of the gateway. */
    const services = { slots: slots, locale: locale, remote: remote }
    function resolve(key) {
      const parts = String(key).split('.')
      let value = services[parts[0]]
      for (let i = 1; i < parts.length && value !== null && value !== undefined; i += 1) {
        value = value[parts[i]]
      }
      return value
    }

    const ctx = {
      get: resolve,
      provide(key, value) {
        provided[key] = value
      },
      effect(fn) {
        if (typeof fn !== 'function') return
        const dispose = fn()
        return typeof dispose === 'function' ? dispose : function () {}
      }
    }

    /* `client.js` is the one chunk that registers WITHOUT a `chunk` key — it is
     * the entry, loaded by the app rather than fetched by the plugin — so its
     * registry key is the package id rather than a file name. */
    const registration = registry['client.js'] || registry['@osman3n/dsh-plan-graph']
    if (!registration) throw new Error('no chunk registered as client.js — did the copy step run?')
    const plugin = registration.factory(requireSync)
    if (!plugin || typeof plugin.apply !== 'function') {
      throw new Error('client.js did not export an apply function')
    }
    plugin.apply(ctx)

    /* The plan index, the overlay and the pill are three entries in three
     * slots; which one is mounted is the whole question at this route. */
    const slot = mode === 'pill'
      ? 'conversation.input.right'
      : mode === 'view'
        ? 'conversation.view'
        : mode === 'card'
          ? 'conversation.chat.turnTail'
          : 'shell.overlay'
    /* The overlay, the pill and the tab register synchronously inside
     * `apply`; the turn card does not — it lives in `client.surfaces.js`, which
     * `apply` loads with a promise. Waiting for the slot is the difference
     * between booting the entry and racing it. */
    for (let attempt = 0; attempt < 150; attempt += 1) {
      if (registrations[slot]) break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    const entry = registrations[slot]
    if (!entry || typeof entry.Component !== 'function') {
      throw new Error('the entry registered nothing in "' + slot + '" — registered: ' + Object.keys(registrations).join(', '))
    }

    /* Opening the overlay is the host's move, made through the service the
     * entry provides. Reach it the way the app does, not by poking the store. */
    const serviceKey = Object.keys(provided)[0]
    const service = serviceKey ? provided[serviceKey] : null

    /* The card declines to render without a recorded turn, and the record
     * reaches the surface through the service's own `noteTurn` — call it the
     * way `client.js` does, after the surface exists. */
    if (mode === 'card' && service && typeof service.noteTurn === 'function') {
      service.noteTurn(12, {
        kind: params.get('card') === 'gate' ? 'gated' : 'advanced',
        graphId: 'monkey-testing',
        title: 'Monkey test the CEC release',
        node: params.get('card') === 'gate' ? 'Acknowledge the gate' : 'Triage what came back',
        done: 3,
        total: 7,
        session: 'demo-session'
      })
    }

    const projection = { active: armed, graphId: armed ? 'monkey-testing' : '' }
    const props = {
      sessionId: 'demo-session',
      useProjection: function () {
        return projection
      }
    }
    if (mode === 'card') props.turn = 12
    if (mode === 'view') {
      props.openView = function (...args) {
        recordHost('openView', args)
      }
    }

    return {
      Component: entry.Component,
      props: props,
      hostCalls: hostCalls,
      open: function () {
        if (service && typeof service.open === 'function') service.open('')
        return serviceKey
      },
      armed: armed,
      mode: mode,
      /* The handle the plugin provides. A check can ask it what the store now
       * holds, which is the only observable consequence of a control that
       * opens the editor without a mounted overlay. */
      service: service
    }
  }

  const nodeId = params.get('node') || (graph.nodes[0] && graph.nodes[0].id)

  if (route === 'node') {
    /* Not a separate component: the SAME Canvas, rendered with no selection,
     * then clicked on one card. The Inspector in the aside is the product's,
     * and this is the only way to see it without reimplementing the pane.
     * The click is issued as a real pointer event so `beginNodeDrag` runs. */
    root.render(React.createElement(mod.Canvas, common))
    applyInjectedCss()
    await settle(220)
    const card = stage.querySelector('.pg-node[data-node-id="' + nodeId + '"]')
    if (!card) throw new Error('node view: no card for "' + nodeId + '"')
    const r = card.getBoundingClientRect()
    const opts = { bubbles: true, cancelable: true, button: 0, pointerId: 1, isPrimary: true, clientX: r.left + 12, clientY: r.top + 12 }
    card.dispatchEvent(new PointerEvent('pointerdown', opts))
    window.dispatchEvent(new PointerEvent('pointerup', opts))
    applyInjectedCss()
    await settle(160)
  } else if (route === 'palette' || route === 'canvas') {
    root.render(React.createElement(mod.Canvas, common))
    /* autoFit runs synchronously on mount and again from the ResizeObserver,
     * which lands a frame later; give the viewport two frames to settle before
     * anything measures it. */
    applyInjectedCss()
    await settle(240)
    applyInjectedCss()
    await settle(60)
  } else if (route === 'launcher') {
    /* `client.js` is the last `<script>` on the page, so it may not have
     * registered by the time the chunk this boot waited for did. Its registry
     * key is the package id, because the entry registers without a `chunk`. */
    for (let attempt = 0; attempt < 150; attempt += 1) {
      if (registry['client.js'] || registry['@osman3n/dsh-plan-graph']) break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    const entry = await bootEntry()
    root.render(React.createElement(entry.Component, entry.props))
    applyInjectedCss()
    await settle(200)
    /* The overlay starts closed — that is what the store is for, and the host
     * opens it. Press it open through the service the plugin provides, which is
     * the same call the app makes. */
    if (entry.mode !== 'pill' && entry.mode !== 'view' && entry.mode !== 'card') {
      entry.open()
      await settle(280)
    }
    /* A driver has to be able to close the overlay and open it again, because
     * "does the working copy survive a close" is a question only a reopen can
     * answer. Nothing on screen offers that door on purpose. */
    window.__DEMO_OPEN__ = entry.open
    window.__DEMO_SERVICE__ = entry.service
    applyInjectedCss()
    await settle(80)
  } else {
    throw new Error('unknown view "' + view + '"')
  }

  window.__DEMO_READY__ = true

  if (wantCheck) {
    document.body.classList.add('with-report')
    const report = window.__demoSelfCheck({ view: route, fixture: raw, t: t })
    const pre = document.createElement('pre')
    pre.id = 'report'
    pre.className = report.pass ? 'is-pass' : 'is-fail'
    pre.textContent = window.__demoSelfCheckFormat(report)
    document.body.appendChild(pre)
    window.__DEMO_CHECK__ = report
  }
})().catch(function (error) {
  document.body.textContent = 'demo failed: ' + (error && error.stack ? error.stack : String(error))
  window.__DEMO_ERROR__ = String(error && error.stack ? error.stack : error)
})

function settle(ms) {
  return new Promise(function (resolve) {
    window.requestAnimationFrame(function () {
      window.setTimeout(resolve, ms)
    })
  })
}
