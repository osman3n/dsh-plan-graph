#!/usr/bin/env node
/**
 * Screenshot driver: one command, one repeatable proof of what the plugin
 * looks like.
 *
 *   node scripts/demo.mjs                    regenerate every screenshot
 *   node scripts/demo.mjs --keep             keep the shots that already pass
 *   node scripts/demo.mjs --self-test        prove the self-check has teeth
 *   node scripts/demo.mjs --only=canvas,node one route at a time
 *
 * What it does, in order:
 *   1. Copies `client.canvas.js`, `client.inspector.js` and `client.locale.js`
 *      from the plugin root into `.demo/`, byte for byte, plus the React 18 UMD
 *      builds. Nothing is transpiled, bundled or edited: the page under test is
 *      the shipped file.
 *   2. Serves `.demo/` on a fixed port.
 *   3. Drives headless Chrome over the DevTools protocol.
 *   4. Walks every route, asserts the page booted, runs the in-page self-check,
 *      captures a PNG and decodes it to prove it is not blank.
 *   5. Exits non-zero on: `__DEMO_ERROR__`, an uncaught exception or console
 *      error, a failed self-check, a blank or truncated PNG, or a route whose
 *      assertion count dropped.
 *
 * The browser plumbing is in ./lib/browser.mjs, shared with ./clickthrough.mjs,
 * which operates the controls this file only photographs.
 */

import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  DEMO,
  ORIGIN,
  SHOTS,
  assertNotBlank,
  bold,
  copySources,
  decodePng,
  dim,
  fail,
  green,
  launchChrome,
  openPage,
  red,
  startServer,
  waitForBoot
} from './lib/browser.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))

/* ------------------------------------------------------------------ */
/* the routes: one screenshot each, named for what it proves          */
/* ------------------------------------------------------------------ */

const ROUTES = [
  {
    name: '01-canvas-running.png',
    title: 'the running plan, fitted on first paint',
    query: 'view=canvas&graph=monkey-testing',
    viewport: { width: 1600, height: 900 },
    /* defect 1 (nothing cut), defect 2 (done/current/skipped together),
     * defect 3 (fitted, nothing under the legend) are all visible here. */
    why: 'defects 1, 2 and 3 in one frame'
  },
  {
    name: '01b-canvas-review.png',
    title: 'a plan proposed and waiting for a decision',
    query: 'view=canvas&graph=release-gate-review',
    viewport: { width: 1600, height: 900 },
    /* This is the screen plan mode exists to produce: the graph the agent
     * proposed, its stated start and expected result, and the one field that
     * turns "keep planning" into something the model can act on. */
    why: 'the review state, with the feedback field'
  },
  {
    name: '02-node-pane.png',
    title: 'the inspector pane for one node',
    query: 'view=node&graph=monkey-testing&node=triage',
    viewport: { width: 1600, height: 900 },
    why: 'the real Inspector, selected through a real pointer event'
  },
  {
    name: '03-palette-kinds.png',
    title: 'one of every node kind in a row',
    query: 'view=palette&graph=palette&layout=raw',
    viewport: { width: 1600, height: 700 },
    why: 'a shape regression is obvious in one image'
  },
  {
    name: '04-canvas-gate.png',
    title: 'a run parked on a human gate, with a failed branch',
    query: 'view=canvas&graph=release-gate',
    viewport: { width: 1600, height: 900 },
    why: 'the gate control and a dashed failed edge'
  },
  {
    name: '05-selfcheck-canvas.png',
    title: 'the self-check reading, running plan',
    query: 'view=check&route=canvas&graph=monkey-testing',
    viewport: { width: 1600, height: 900 },
    fullPage: true,
    why: 'PASS/FAIL printed under the very page it judged'
  },
  {
    name: '06-selfcheck-gate.png',
    title: 'the self-check reading, gate plan',
    query: 'view=check&route=canvas&graph=release-gate',
    viewport: { width: 1600, height: 900 },
    fullPage: true,
    why: 'the same assertions against the other fixture'
  },
  {
    /* The entry, not the two components: this is the overlay the app actually
     * opens, with the plan index behind it, so a screenshot exists of the screen
     * a person meets before they have ever opened the canvas. */
    name: '08-overlay-entry.png',
    title: 'the editor overlay, opened on the attached plan',
    query: 'view=launcher&launcher=overlay',
    viewport: { width: 1600, height: 900 },
    why: 'the shipped entry, not just the canvas component'
  },
  {
    /* The index is the other half of the entry: what a person sees when the
     * session has plans on disk but none attached. */
    name: '09-overlay-index.png',
    title: 'the plan index, with nothing attached yet',
    query: 'view=launcher&launcher=pick',
    viewport: { width: 1600, height: 900 },
    /* Not a canvas: the index is a list, so `cards` would honestly read 0. The
     * route names what it does paint and that is what gets counted. */
    expect: '.pgx-row',
    why: 'opening a stored plan, deleting one, starting a new one'
  },
  {
    /* The pill is the one control that lives outside every panel. */
    name: '10-launcher-pill.png',
    title: 'the switch beside the composer, armed',
    query: 'view=launcher&launcher=pill',
    viewport: { width: 900, height: 220 },
    expect: '[data-pg="launcher-switch"]',
    why: 'the on/off affordance on its own'
  },
  {
    /* The narrow window, caught on purpose. This is the size where a seven-card
     * plan cannot be shown at the 55% legibility floor, so the editor stops
     * pretending it can: the pane gives width back and the hint in the corner
     * says the plan continues past the edge. A screenshot is the only way to
     * check that the hint is readable and does not collide with the legend.
     *
     * The size is 1000px, not 1280px, and that number is a measurement of the
     * plan rather than of an empty pane: while a 336px side column was mounted
     * on every screen, the same plan stopped fitting at 1280px. With the pane
     * mounted only when something is selected, the canvas owns the window and
     * the 55% floor holds until 1000px. */
    name: '11-narrow-window.png',
    title: 'a 1000px window, where the plan does not fit',
    query: 'view=launcher&launcher=overlay',
    viewport: { width: 1000, height: 760 },
    expect: '[data-pg="clipped"]',
    why: 'the narrow case says what it cannot show, instead of hiding it'
  },
  {
    /* The one surface that lands in the conversation instead of a panel, so it
     * is the one whose typography and spacing are judged at chat scale, beside
     * real messages. A paused run is the harder case: the card has to say it
     * stopped without reading as a failure. */
    name: '12-turn-card.png',
    title: 'the card a paused run leaves in the conversation',
    query: 'view=launcher&launcher=card&card=gate',
    viewport: { width: 760, height: 260 },
    expect: '.pgs-card',
    why: 'a gate is a pause, and the card has to say so in the chat'
  },
  {
    /* Every other screenshot in this directory is light, so the dark palette
     * was the one reading nobody had ever taken: the tokens are the host's, and
     * a plugin that names them instead of hardcoding colours should follow the
     * theme for free — but "should" is not a screenshot. The same fixture as
     * 01, so the two images are a pair to compare rather than two separate
     * pictures. */
    name: '13-canvas-dark.png',
    title: 'the same plan in the dark palette',
    query: 'view=canvas&graph=monkey-testing&theme=dark',
    viewport: { width: 1600, height: 900 },
    why: 'the dark half of the theme claim, beside 01-canvas-running.png'
  },
  {
    /* The palette sheet is the only place kind distinctness is asserted, so it
     * needs its own reading — otherwise a restyle that collapsed two kinds
     * would only be caught by whichever other route happened to render them. */
    name: '07-selfcheck-palette.png',
    title: 'the self-check reading, node palette',
    query: 'view=check&route=palette&graph=palette&layout=raw',
    viewport: { width: 1600, height: 700 },
    fullPage: true,
    why: 'kinds stay distinguishable, specimen row stays level'
  }
]

/* The self-check must fail when a defect is reintroduced, or it is decoration.
 * Each entry injects one defect into the demo page only — the plugin file on
 * disk is never touched — and asserts that the check turns red.
 *
 * `mustFail` is the assertion the injection is AIMED at. Some injections also
 * redden neighbours, and that collateral is real rather than sloppy: two cards
 * stacked on top of each other genuinely do obscure each other's glyphs, so
 * `clip.ink` failing there is the check reporting a true second symptom, not
 * double-counting. The driver prints every red id with collateral marked `*`,
 * so a reader can see which check was aimed at and which merely noticed. */
const INJECTIONS = [
  {
    id: 'clip',
    what: 'defect 1: clip-path back on the card itself',
    query: 'check=1&graph=monkey-testing',
    mustFail: ['clip.ink', 'clip.ports']
  },
  {
    id: 'truncate',
    what: 'defect 1b: the title box shorter than one line of its text',
    query: 'check=1&graph=monkey-testing',
    mustFail: ['clip.truncation']
  },
  {
    id: 'state',
    what: 'defect 2: run.states and run.cursor taken away, path left alone',
    query: 'check=1&graph=monkey-testing',
    /* both go red by construction: starving the fixture of the weaker layers
     * is what a fixture written only from `run.path` looks like, and it loses
     * the `report` node and the `e6` edge together. */
    mustFail: ['state.nodes', 'state.edges']
  },
  {
    id: 'noscale',
    what: 'defect 3: the world pinned to 30%, as if fit never ran',
    query: 'check=1&graph=monkey-testing',
    /* `fit.anchor` also fails: at 30% the graph is narrower than the panel, so
     * the centred rule applies and a top-left-pinned view is not centred. */
    mustFail: ['fit.scale']
  },
  {
    id: 'overlap',
    what: 'defect 3b: two cards stacked, the loop node dropped on the start',
    query: 'check=1&graph=monkey-testing',
    mustFail: ['layout.overlap']
  },
  {
    id: 'squash',
    what: 'defect 3c: the graph at a legal scale but pinned top-left, not centred',
    query: 'check=1&graph=monkey-testing',
    mustFail: ['fit.anchor']
  },
  {
    /* This one guards t2's own newest assertion rather than a defect from d1:
     * an assertion nothing can break is decoration, so `palette.distinct` gets
     * the same treatment as the three defects it sits beside. */
    id: 'samekind',
    what: 'all five kinds flattened to one silhouette',
    query: 'check=1&graph=palette&layout=raw&route=palette',
    mustFail: ['palette.distinct']
  }
]

/* ------------------------------------------------------------------ */
/* small utilities                                                    */
/* ------------------------------------------------------------------ */

async function captureRoute(cdp, route) {
  const errors = []
  const listener = (message) => {
    if (message.method === 'Runtime.exceptionThrown') {
      const detail = message.params.exceptionDetails
      errors.push('exception: ' + (detail.exception && detail.exception.description ? detail.exception.description : detail.text))
    } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      errors.push('console.error: ' + message.params.args.map((arg) => arg.value ?? arg.description ?? '').join(' '))
    }
  }
  cdp.on(listener)

  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: route.viewport.width,
    height: route.viewport.height,
    deviceScaleFactor: 1,
    mobile: false
  })

  const url = `${ORIGIN}/index.html?${route.query}`
  await cdp.send('Page.navigate', { url })
  await waitForBoot(cdp, route.name)

  /* The report is only present on the check routes; wait for it so a route
   * that forgot to run the check cannot quietly produce a clean picture. */
  const wantsCheck = /(^|&)check=1(&|$)/.test(route.query) || /(^|&)view=check(&|$)/.test(route.query)
  if (wantsCheck) {
    const deadline = Date.now() + 8000
    let ready = false
    while (Date.now() < deadline) {
      const probe = await cdp.send('Runtime.evaluate', {
        expression: 'Boolean(window.__DEMO_CHECK__)',
        returnByValue: true
      })
      if (probe.result.value === true) {
        ready = true
        break
      }
      await new Promise((r) => setTimeout(r, 60))
    }
    if (!ready) fail(`${route.name}: the page never produced window.__DEMO_CHECK__`)
  }

  /* Let the ResizeObserver's second fit land and the fonts settle before the
   * capture, so the picture is the page's final layout and not a frame of it. */
  await new Promise((r) => setTimeout(r, 260))

  let clip
  if (route.fullPage) {
    const metrics = await cdp.send('Page.getLayoutMetrics')
    const size = metrics.cssContentSize || metrics.contentSize
    clip = { x: 0, y: 0, width: Math.ceil(size.width), height: Math.ceil(size.height), scale: 1 }
  }

  const shot = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: Boolean(route.fullPage),
    ...(clip ? { clip } : {})
  })

  const check = await cdp.send('Runtime.evaluate', {
    expression: `(function(){
      var report = window.__DEMO_CHECK__ || null;
      return JSON.stringify({
        hasCheck: Boolean(report),
        pass: report ? report.pass : null,
        failed: report ? report.failed : null,
        total: report ? report.total : null,
        skipped: report ? report.skipped : null,
        failedIds: report ? report.checks.filter(function(c){return c.status==='fail'}).map(function(c){return c.id}) : [],
        /* The id alone says WHICH assertion turned red and nothing about what
         * it measured. In CI that is the whole difference between "clip.truncation
         * failed" and "the title on node X needs 214px and gets 198" -- and the
         * first version of this driver shipped only the id, so a Linux font
         * metric produced a red build nobody could act on. */
        failedDetails: report ? report.checks.filter(function(c){return c.status==='fail'}).map(function(c){return c.id + ': ' + c.detail}) : [],
        text: document.querySelector('#report') ? document.querySelector('#report').textContent : '',
        cards: document.querySelectorAll('.pg-world > .pg-node').length,
        edges: document.querySelectorAll('svg .pg-edge').length,
        expect: document.querySelectorAll(${JSON.stringify(route.expect || '.pg-world > .pg-node')}).length
      });
    })()`,
    returnByValue: true
  })

  cdp.listeners = cdp.listeners.filter((entry) => entry !== listener)
  return { buffer: Buffer.from(shot.data, 'base64'), info: JSON.parse(check.result.value), errors }
}

/* ------------------------------------------------------------------ */
/* 6. the run                                                         */
/* ------------------------------------------------------------------ */

async function main() {
  const argv = process.argv.slice(2)
  const selfTest = argv.includes('--self-test')
  /* `--only` matches the file stem, not just the exact name: `--only=canvas`
   * was accepted by the flag parser, selected zero routes, and the driver then
   * printed "PASSED — 0 routes". A filter that matches nothing is a typo, and
   * reporting it as a green run is the worst possible answer. */
  function selectedByOnly(route, filters) {
    const stem = route.name.replace(/\.png$/, '')
    return filters.some((entry) => entry === route.name || entry === stem || stem.includes(entry))
  }

  const onlyArg = argv.find((entry) => entry.startsWith('--only='))
  const only = onlyArg ? onlyArg.slice('--only='.length).split(',').map((s) => s.trim()).filter(Boolean) : null

  if (!existsSync(DEMO)) mkdirSync(DEMO, { recursive: true })
  if (!existsSync(SHOTS)) mkdirSync(SHOTS, { recursive: true })

  console.log(bold('plan-graph demo'))
  const copied = copySources()
  copied.forEach((entry) => {
    console.log(dim(`  copied ${entry.file} (${entry.bytes} B)`))
  })

  const server = await startServer()
  console.log(dim(`  serving ${DEMO} on ${ORIGIN}`))

  const chrome = await launchChrome()
  console.log(dim(`  ${chrome.binary} (devtools on ${chrome.port})`))

  const cdp = await openPage(chrome.port)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Network.enable')

  const results = []
  const problems = []
  const logLines = []

  try {
    if (selfTest) {
      for (const injection of INJECTIONS) {
        const route = {
          name: 'self-test/' + injection.id,
          query: injection.query + '&inject=' + injection.id,
          viewport: { width: 1600, height: 900 }
        }
        const outcome = await captureRoute(cdp, route)
        const failedIds = outcome.info.failedIds || []
        const missing = injection.mustFail.filter((id) => failedIds.indexOf(id) < 0)
        const ok = outcome.info.pass === false && missing.length === 0
        results.push({ name: route.name, ok, failedIds })
        const extra = failedIds.filter((id) => injection.mustFail.indexOf(id) < 0)
        console.log(
          (ok ? green('  PASS ') : red('  FAIL ')) +
          ('self-test ' + injection.id).padEnd(28) +
          dim(injection.what) +
          (ok ? '' : red(' — expected ' + injection.mustFail.join(', ') + ' to fail; red: ' + (failedIds.join(', ') || 'none')))
        )
        /* Which assertions went red is the evidence that the injection is
         * surgical: a defect that reddens six checks cannot show which check
         * is actually guarding anything. Printed on every line so a reader can
         * check that claim instead of trusting the comment. */
        const marked = failedIds.map((id) =>
          injection.mustFail.indexOf(id) >= 0 ? id : id + '*'
        )
        console.log(dim(`         red: ${marked.join(', ') || '(none)'}` +
          (extra.length ? `   (* = collateral: the defect disturbs more than one property)` : '')))
        if (!ok) problems.push('self-test ' + injection.id + ' did not turn the check red')
      }
    } else {
      for (const route of ROUTES) {
        if (only && !selectedByOnly(route, only)) continue
        const outcome = await captureRoute(cdp, route)
        const info = outcome.info

        if (outcome.errors.length) {
          problems.push(`${route.name}: ${outcome.errors[0]}`)
        }
        /* A route that is not a canvas says what it does paint, and that is
         * what must be on screen: "no cards" would be a true statement about the
         * plan index and a useless one. */
        if (info.expect === 0) {
          problems.push(`${route.name}: nothing painted for ${route.expect || 'the canvas'}`)
        }

        const image = decodePng(outcome.buffer)
        let stats = null
        try {
          stats = assertNotBlank(route.name, image)
        } catch (error) {
          problems.push(error.message)
        }

        const target = join(SHOTS, route.name)
        writeFileSync(target, outcome.buffer)

        if (info.hasCheck) {
          logLines.push('--- ' + route.name + ' ---')
          logLines.push(info.text.trim())
          logLines.push('')
          if (!info.pass) {
            problems.push(`${route.name}: self-check failed (${(info.failedIds || []).join(', ')})` +
            ((info.failedDetails || []).length ? ' — ' + info.failedDetails.join('; ') : ''))
            /* Printed as well as collected: the summary line stays short, and a
             * reader of CI output still gets the measurement that went red. */
            for (const detail of info.failedDetails || []) {
              console.log(red('         red: ' + detail))
            }
          }
        }

        results.push({ name: route.name, ok: true, info, stats })
        const summary = info.hasCheck
          ? (info.pass ? green('check PASS') : red('check FAIL')) +
            dim(`  ${info.total}/${info.total + info.failed} assertions`)
          : dim(`${info.cards} cards, ${info.edges} edges`)
        console.log(
          (problems.some((p) => p.startsWith(route.name + ':')) ? red('  FAIL ') : green('  PASS ')) +
          route.name.padEnd(30) +
          dim(route.title) + dim('  ') + summary
        )
        if (stats) {
          console.log(dim(`         ${image.width}x${image.height}, ${stats.colors} colours, ` +
            `${(stats.inkShare * 100).toFixed(1)}% ink, dominant ${(stats.dominantShare * 100).toFixed(1)}%`))
        }
      }
    }
  } finally {
    cdp.close()
    chrome.child.kill()
    server.close()
    try {
      rmSync(chrome.userDataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 120 })
    } catch (error) {
      /* a locked temp dir is not a demo failure */
    }
  }

  if (logLines.length) {
    writeFileSync(join(SHOTS, 'self-check.txt'), logLines.join('\n'))
    console.log(dim(`  wrote ${join(SHOTS, 'self-check.txt')}`))
  }

  const failed = results.filter((entry) => !entry.ok).length
  console.log('')
  if (problems.length) {
    console.log(red(bold(`demo FAILED — ${problems.length} ${problems.length === 1 ? 'problem' : 'problems'}`)))
    problems.forEach((problem) => console.log(red('  - ' + problem)))
    process.exitCode = 1
    return
  }
  console.log(green(bold(
    selfTest
      ? `self-test PASSED — all ${results.length} reintroduced defects turned the check red`
      : results.length === 0
        ? 'demo FAILED — --only matched no route'
        : `demo PASSED — ${results.length} routes, every screenshot decoded and non-blank`
  )))
  /* A green message with a zero status code is not a green run, and a red
   * message with a zero status code is worse: CI reads the code. */
  if (results.length === 0) process.exit(1)
}

main().catch((error) => {
  console.error(red('demo crashed: ' + (error && error.stack ? error.stack : String(error))))
  process.exitCode = 1
})
