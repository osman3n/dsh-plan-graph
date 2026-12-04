#!/usr/bin/env node
/**
 * Graphy Planner demo driver: one command, one repeatable proof.
 *
 *   node scripts/demo.mjs              regenerate every screenshot
 *   node scripts/demo.mjs --keep       keep the shots that already pass
 *   node scripts/demo.mjs --self-test  prove the self-check has teeth
 *   node scripts/demo.mjs --only=canvas,node
 *
 * What it does, in order:
 *   1. Copies `client.canvas.js`, `client.inspector.js` and `client.locale.js`
 *      from the plugin root into `.demo/`, byte for byte, plus the React 18 UMD
 *      builds. Nothing is transpiled, bundled or edited: the page under test is
 *      the shipped file.
 *   2. Serves `.demo/` on a fixed port.
 *   3. Drives headless Chrome over the DevTools protocol — no Playwright, no
 *      Puppeteer, no npm install. Node 24 has a global WebSocket, and that is
 *      the only browser-automation dependency this needs.
 *   4. Walks every route, asserts the page booted, runs the in-page self-check,
 *      captures a PNG and decodes it to prove it is not blank.
 *   5. Exits non-zero on: `__DEMO_ERROR__`, an uncaught exception or console
 *      error, a failed self-check, a blank or truncated PNG, or a route whose
 *      assertion count dropped.
 *
 * There is no dependency on a running DSH GUI: the harness fakes exactly three
 * things (`__ModuleLoader__`, the panel bridge and `localStorage`), and the
 * fixture supplies the rest as data.
 */

import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const DEMO = join(ROOT, '.demo')
const SHOTS = join(ROOT, 'docs', 'screenshots')
const PORT = 8781
const ORIGIN = `http://127.0.0.1:${PORT}`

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

const red = (text) => process.stdout.isTTY ? `\u001b[31m${text}\u001b[0m` : text
const green = (text) => process.stdout.isTTY ? `\u001b[32m${text}\u001b[0m` : text
const dim = (text) => process.stdout.isTTY ? `\u001b[2m${text}\u001b[0m` : text
const bold = (text) => process.stdout.isTTY ? `\u001b[1m${text}\u001b[0m` : text

function fail(message) {
  throw new Error(message)
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.css': 'text/css; charset=utf-8'
}

/* ------------------------------------------------------------------ */
/* 1. copy the shipped files into .demo                               */
/* ------------------------------------------------------------------ */

const CHUNKS = ['client.canvas.js', 'client.inspector.js', 'client.locale.js']

const REACT_CANDIDATES = [
  join(DEMO, 'node_modules'),
  join(ROOT, 'node_modules')
]

function findReact(pkg, file) {
  for (const base of REACT_CANDIDATES) {
    const candidate = join(base, pkg, 'umd', file)
    if (existsSync(candidate)) return candidate
  }
  return null
}

function copySources() {
  const copied = []
  for (const chunk of CHUNKS) {
    const from = join(ROOT, chunk)
    if (!existsSync(from)) fail(`missing plugin chunk ${chunk} next to package.json`)
    const to = join(DEMO, chunk)
    /* A byte copy, not a rewrite: the demo must run the file that ships. */
    writeFileSync(to, readFileSync(from))
    copied.push({ file: chunk, bytes: statSync(from).size })
  }

  const react = findReact('react', 'react.development.js')
  const reactDom = findReact('react-dom', 'react-dom.development.js')
  if (!react || !reactDom) {
    fail(
      'React 18 UMD not found. The demo needs react@18 and react-dom@18 unpacked at\n' +
      `  ${REACT_CANDIDATES.join('\n  ')}\n` +
      'Install them into the plugin once with:  npm i --no-save react@18 react-dom@18\n' +
      '(the plugin itself stays dependency-free: `package.json` is unchanged and\n' +
      '`node_modules/` is gitignored).'
    )
  }
  writeFileSync(join(DEMO, 'react.development.js'), readFileSync(react))
  writeFileSync(join(DEMO, 'react-dom.development.js'), readFileSync(reactDom))
  copied.push({ file: 'react.development.js', bytes: statSync(react).size, from: react })
  copied.push({ file: 'react-dom.development.js', bytes: statSync(reactDom).size, from: reactDom })
  return copied
}

/* ------------------------------------------------------------------ */
/* 2. serve .demo                                                     */
/* ------------------------------------------------------------------ */

async function startServer() {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, ORIGIN)
    const pathname = decodeURIComponent(url.pathname)
    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
    const target = normalize(join(DEMO, relative))
    if (!target.startsWith(DEMO + sep) && target !== DEMO) {
      response.writeHead(403).end('forbidden')
      return
    }
    try {
      const info = await stat(target)
      if (!info.isFile()) throw new Error('not a file')
      const body = await readFile(target)
      response.writeHead(200, {
        'content-type': MIME[extname(target)] || 'application/octet-stream',
        'content-length': body.length,
        'cache-control': 'no-store'
      })
      response.end(body)
    } catch (error) {
      response.writeHead(404, { 'content-type': 'text/plain' }).end('not found: ' + relative)
    }
  })
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(PORT, '127.0.0.1', resolveListen)
  })
  return server
}

/* ------------------------------------------------------------------ */
/* 3. a minimal DevTools-protocol client                              */
/* ------------------------------------------------------------------ */

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean)
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  fail('no Chrome or Edge found. Set CHROME_PATH to a Chromium-based browser binary.')
}

class Cdp {
  constructor(socket) {
    this.socket = socket
    this.nextId = 1
    this.pending = new Map()
    this.listeners = []
    socket.addEventListener('message', (event) => {
      let message
      try {
        message = JSON.parse(event.data)
      } catch (error) {
        return
      }
      if (message.id !== undefined) {
        const entry = this.pending.get(message.id)
        if (!entry) return
        this.pending.delete(message.id)
        if (message.error) entry.reject(new Error(message.error.message + ' (' + message.error.code + ')'))
        else entry.resolve(message.result)
        return
      }
      this.listeners.forEach((listener) => listener(message))
    })
    socket.addEventListener('close', () => {
      this.pending.forEach((entry) => entry.reject(new Error('devtools socket closed')))
      this.pending.clear()
    })
  }

  static async connect(url) {
    const socket = new WebSocket(url)
    await new Promise((resolveOpen, rejectOpen) => {
      socket.addEventListener('open', resolveOpen, { once: true })
      socket.addEventListener('error', () => rejectOpen(new Error('devtools websocket failed: ' + url)), { once: true })
    })
    return new Cdp(socket)
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++
    const payload = { id, method, params }
    if (sessionId) payload.sessionId = sessionId
    return new Promise((resolveSend, rejectSend) => {
      this.pending.set(id, { resolve: resolveSend, reject: rejectSend })
      this.socket.send(JSON.stringify(payload))
    })
  }

  on(listener) {
    this.listeners.push(listener)
  }

  close() {
    try {
      this.socket.close()
    } catch (error) {
      /* already gone */
    }
  }
}

async function launchChrome() {
  const binary = findChrome()
  const userDataDir = join(tmpdir(), 'plan-graph-demo-' + process.pid + '-' + Date.now())
  mkdirSync(userDataDir, { recursive: true })
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--mute-audio',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-sync',
    '--disable-features=Translate,MediaRouter',
    '--remote-debugging-port=0',
    '--user-data-dir=' + userDataDir,
    'about:blank'
  ]
  const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', (chunk) => {
    stderr += String(chunk)
  })

  /* Chrome writes the port it actually bound into DevToolsActivePort; reading
   * it beats guessing a free port and racing another process for it. */
  const activePortFile = join(userDataDir, 'DevToolsActivePort')
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    if (existsSync(activePortFile)) {
      const text = readFileSync(activePortFile, 'utf8').trim()
      const port = Number(text.split('\n')[0])
      if (Number.isFinite(port) && port > 0) {
        return { child, port, userDataDir, stderr: () => stderr, binary }
      }
    }
    if (child.exitCode !== null) {
      fail('chrome exited before it was ready (code ' + child.exitCode + ')\n' + stderr.slice(-800))
    }
    await new Promise((r) => setTimeout(r, 60))
  }
  fail('chrome did not report a DevTools port within 20s\n' + stderr.slice(-800))
}

async function openPage(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`)
  const targets = await response.json()
  const page = targets.find((target) => target.type === 'page')
  if (!page) fail('chrome reported no page target')
  return Cdp.connect(page.webSocketDebuggerUrl)
}

/* ------------------------------------------------------------------ */
/* 4. PNG decoding, so "not blank" is a measurement                   */
/* ------------------------------------------------------------------ */

function decodePng(buffer) {
  if (buffer.length < 8 || buffer.readUInt32BE(0) !== 0x89504e47) fail('not a PNG')
  let offset = 8
  let header = null
  const idat = []
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString('ascii', offset + 4, offset + 8)
    const data = buffer.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      header = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        depth: data[8],
        colorType: data[9],
        interlace: data[12]
      }
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') {
      break
    }
    offset += 12 + length
  }
  if (!header) fail('PNG has no IHDR')
  if (header.depth !== 8) fail('PNG bit depth ' + header.depth + ' is not supported by this check')
  if (header.interlace !== 0) fail('interlaced PNG is not supported by this check')
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[header.colorType]
  if (!channels) fail('PNG colour type ' + header.colorType + ' is not supported by this check')

  const raw = inflateSync(Buffer.concat(idat))
  const width = header.width
  const height = header.height
  const stride = width * channels
  const pixels = Buffer.alloc(stride * height)
  let position = 0
  let previous = Buffer.alloc(stride)
  for (let y = 0; y < height; y += 1) {
    const filter = raw[position]
    position += 1
    const line = raw.subarray(position, position + stride)
    position += stride
    const out = pixels.subarray(y * stride, (y + 1) * stride)
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? out[x - channels] : 0
      const b = previous[x]
      const c = x >= channels ? previous[x - channels] : 0
      const value = line[x]
      let restored
      switch (filter) {
        case 0:
          restored = value
          break
        case 1:
          restored = value + a
          break
        case 2:
          restored = value + b
          break
        case 3:
          restored = value + ((a + b) >> 1)
          break
        case 4: {
          const p = a + b - c
          const pa = Math.abs(p - a)
          const pb = Math.abs(p - b)
          const pc = Math.abs(p - c)
          const predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
          restored = value + predictor
          break
        }
        default:
          fail('PNG row ' + y + ' has unknown filter ' + filter)
      }
      out[x] = restored & 0xff
    }
    previous = out
  }
  return { width, height, channels, pixels }
}

function analyse(image) {
  const { width, height, channels, pixels } = image
  const counts = new Map()
  const stepX = Math.max(1, Math.floor(width / 420))
  const stepY = Math.max(1, Math.floor(height / 420))
  let samples = 0
  let nonWhite = 0
  for (let y = 0; y < height; y += stepY) {
    for (let x = 0; x < width; x += stepX) {
      const index = (y * width + x) * channels
      const r = pixels[index]
      const g = channels === 1 ? r : pixels[index + 1]
      const b = channels === 1 ? r : pixels[index + 2]
      const key = (r << 16) | (g << 8) | b
      counts.set(key, (counts.get(key) || 0) + 1)
      samples += 1
      if (r < 250 || g < 250 || b < 250) nonWhite += 1
    }
  }
  let dominantKey = 0
  let dominant = 0
  counts.forEach((value, key) => {
    if (value > dominant) {
      dominant = value
      dominantKey = key
    }
  })
  return {
    width,
    height,
    colors: counts.size,
    sampleCount: samples,
    dominantShare: dominant / samples,
    dominantColor: '#' + dominantKey.toString(16).padStart(6, '0'),
    inkShare: nonWhite / samples
  }
}

function assertNotBlank(name, image) {
  const stats = analyse(image)
  if (image.width < 200 || image.height < 120) {
    fail(`${name}: screenshot is ${image.width}x${image.height}, which is too small to be a page`)
  }
  if (stats.colors < 4) {
    fail(`${name}: only ${stats.colors} distinct colours — the page rendered nothing`)
  }
  if (stats.dominantShare > 0.995) {
    fail(`${name}: ${(stats.dominantShare * 100).toFixed(2)}% of the image is ${stats.dominantColor}` +
      ' — the page rendered a blank field')
  }
  if (stats.inkShare < 0.004) {
    fail(`${name}: only ${(stats.inkShare * 100).toFixed(2)}% of pixels are not white` +
      ' — the page rendered almost nothing')
  }
  return stats
}

/* ------------------------------------------------------------------ */
/* 5. driving one route                                               */
/* ------------------------------------------------------------------ */

async function waitForBoot(cdp, label, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  let last = ''
  while (Date.now() < deadline) {
    const result = await cdp.send('Runtime.evaluate', {
      expression: `(function(){ if (window.__DEMO_ERROR__) return 'error';
        if (window.__DEMO_READY__ === true) return 'ready';
        var r = document.querySelector('#report'); return 'waiting' })()`,
      returnByValue: true
    })
    last = String(result.result.value)
    if (last === 'ready') return
    if (last === 'error') {
      const detail = await cdp.send('Runtime.evaluate', {
        expression: 'String(window.__DEMO_ERROR__)',
        returnByValue: true
      })
      fail(`${label}: the page threw during boot\n${detail.result.value}`)
    }
    await new Promise((r) => setTimeout(r, 80))
  }
  fail(`${label}: the page never reached __DEMO_READY__ (last state: ${last})`)
}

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
        text: document.querySelector('#report') ? document.querySelector('#report').textContent : '',
        cards: document.querySelectorAll('.pg-world > .pg-node').length,
        edges: document.querySelectorAll('svg .pg-edge').length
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
        if (info.cards === 0) {
          problems.push(`${route.name}: no cards painted`)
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
            problems.push(`${route.name}: self-check failed (${(info.failedIds || []).join(', ')})`)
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
    console.log(red(bold(`demo FAILED — ${problems.length} problem(s)`)))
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
