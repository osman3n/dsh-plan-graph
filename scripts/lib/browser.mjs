/**
 * Browser plumbing shared by the two drivers: `scripts/demo.mjs` captures the
 * screenshots, `scripts/clickthrough.mjs` operates the controls.
 *
 * It was lifted out of demo.mjs verbatim when the second driver arrived. The
 * reason is not tidiness: a second copy of a DevTools client is a second place
 * for the "wait for the page to settle" rule to be wrong, and the two drivers
 * would then disagree about what counts as a rendered page.
 *
 * Nothing here knows what a step looks like. It launches Chrome, speaks the
 * DevTools protocol, decodes a PNG and measures it, and waits for a page to
 * announce it is ready.
 */
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'

const HERE = dirname(fileURLToPath(import.meta.url))
export const ROOT = resolve(HERE, '..', '..')
export const DEMO = join(ROOT, '.demo')
export const SHOTS = join(ROOT, 'docs', 'screenshots')
export const PORT = 8781
export const ORIGIN = `http://127.0.0.1:${PORT}`

export const red = (text) => process.stdout.isTTY ? `\u001b[31m${text}\u001b[0m` : text
export const green = (text) => process.stdout.isTTY ? `\u001b[32m${text}\u001b[0m` : text
export const dim = (text) => process.stdout.isTTY ? `\u001b[2m${text}\u001b[0m` : text
export const bold = (text) => process.stdout.isTTY ? `\u001b[1m${text}\u001b[0m` : text

export function fail(message) {
  throw new Error(message)
}

export const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.css': 'text/css; charset=utf-8'
}

/* ------------------------------------------------------------------ */
/* 1. copy the shipped files into .demo                               */
/* ------------------------------------------------------------------ */

/* `client.js` is the plugin entry and `client.surfaces.js` is the chunk it
 * loads itself; both are copied so the harness can boot the real entry rather
 * than only the two components it renders. */
export const CHUNKS = [
  'client.canvas.js',
  'client.inspector.js',
  'client.locale.js',
  'client.js',
  'client.surfaces.js'
]

export const REACT_CANDIDATES = [
  join(DEMO, 'node_modules'),
  join(ROOT, 'node_modules')
]

export function findReact(pkg, file) {
  for (const base of REACT_CANDIDATES) {
    const candidate = join(base, pkg, 'umd', file)
    if (existsSync(candidate)) return candidate
  }
  return null
}

export function copySources() {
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

export async function startServer() {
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

export function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/opt/google/chrome/chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium'
  ].filter(Boolean)
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  fail('no Chrome or Edge found. Set CHROME_PATH to a Chromium-based browser binary.')
}

export class Cdp {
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

export async function launchChrome() {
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
    /* An escape hatch, not a default. A container that runs as root needs
     * --no-sandbox to start Chrome at all, and adding that flag everywhere
     * would trade a real local security boundary for convenience nobody asked
     * for. So the flags stay as they are and CHROME_FLAGS can add to them. */
    ...String(process.env.CHROME_FLAGS || '')
      .split(/\s+/)
      .filter(Boolean),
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
      /* Windows hands back EBUSY while Chrome is still writing this file, and a
       * locked read is not a reason to lose the whole run: the port is simply
       * not ready, so try again on the next turn. Measured on this machine: one
       * `launchChrome` in ten crashed the driver before this retry existed. */
      let text = ''
      try {
        text = readFileSync(activePortFile, 'utf8').trim()
      } catch (error) {
        text = ''
      }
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

export async function openPage(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`)
  const targets = await response.json()
  const page = targets.find((target) => target.type === 'page')
  if (!page) fail('chrome reported no page target')
  return Cdp.connect(page.webSocketDebuggerUrl)
}

/* ------------------------------------------------------------------ */
/* 4. PNG decoding, so "not blank" is a measurement                   */
/* ------------------------------------------------------------------ */

export function decodePng(buffer) {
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

export function analyse(image) {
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

export function assertNotBlank(name, image) {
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

/* ------------------------------------------------------------------ */
/* 6. read the page's own request log                                 */
/* ------------------------------------------------------------------ */

/**
 * Build the error list a driver reports for one page load.
 *
 * Two kinds of noise hide a broken page. `Network.loadingFailed` carries a
 * `requestId` and NO URL, so a reporter that logs it verbatim names nothing —
 * and `Network.responseReceived` names every request, including the favicon
 * the demo server has never served, which would drown a real 404.
 *
 * Pure on purpose: the reporter is the part of the harness that has to be
 * right when everything else is broken, so it is tested against recorded CDP
 * events rather than only exercised live.
 */
export function requestProblems(events, options) {
  const ignore = (options && options.ignore) || /\/favicon\.ico$/
  const urls = new Map()
  const problems = []
  for (const event of events) {
    const method = event.method
    const params = event.params || {}
    if (method === 'Network.requestWillBeSent') {
      urls.set(params.requestId, params.request && params.request.url)
      continue
    }
    if (method === 'Network.loadingFailed') {
      const type = String(params.type || '')
      if (type !== 'Script' && type !== 'Stylesheet' && type !== 'Document') continue
      /* A cancelled load is what a navigation does to its predecessor's
         requests; it says nothing about whether the page works. */
      if (params.canceled) continue
      const url = urls.get(params.requestId) || '(unknown request)'
      problems.push('request: ' + type + ' never loaded (' + params.errorText + '): ' + url)
      continue
    }
    if (method === 'Network.responseReceived') {
      const response = params.response || {}
      if (!response.status || response.status < 400) continue
      if (ignore.test(response.url || '')) continue
      problems.push('request: ' + response.status + ' ' + String(params.type || '') + ' ' + response.url)
    }
  }
  return problems
}

export async function waitForBoot(cdp, label, timeoutMs = 20000) {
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

