#!/usr/bin/env node
// Captures the market/README screenshots from the offline preview harness.
//
// The harness (scripts/preview/board-preview.html) loads the real client.js
// and renders the real GoalBoard component against a scripted fake host and a
// sample v2 plan file. No DSH process, network access, or browser automation
// library is needed: any Chromium-based browser (Chrome, Edge, Chromium) is
// driven headless through its built-in --screenshot flag.
//
// Usage:  node scripts/capture-screenshots.mjs
// Override the browser with CHROME_PATH=/path/to/chrome
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, statSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const preview = join(root, 'scripts', 'preview', 'board-preview.html')
const outDir = join(root, 'docs', 'screenshots')
mkdirSync(outDir, { recursive: true })

const candidates = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean)

const browser = candidates.find((candidate) => existsSync(candidate))
if (!browser) {
  console.error('No Chrome/Edge/Chromium binary found. Set CHROME_PATH to a Chromium-based browser.')
  process.exit(1)
}
if (!existsSync(preview)) {
  console.error('Preview harness missing: ' + preview)
  process.exit(1)
}

const shots = [
  { file: 'goal-board-en.png', lang: 'en', variant: 'active' },
  { file: 'goal-board-draft-en.png', lang: 'en', variant: 'draft' },
  { file: 'goal-board-zh-CN.png', lang: 'zh', variant: 'active' },
  { file: 'goal-board-draft-zh-CN.png', lang: 'zh', variant: 'draft' },
  { file: 'goal-board-zh-TW.png', lang: 'zh-Hant', variant: 'active' },
  { file: 'goal-board-draft-zh-TW.png', lang: 'zh-Hant', variant: 'draft' },
  { file: 'goal-flow-research-en.png', lang: 'en', variant: 'research' },
  { file: 'goal-flow-launch-en.png', lang: 'en', variant: 'launch' },
  { file: 'goal-flow-research-zh-CN.png', lang: 'zh', variant: 'research' },
  { file: 'goal-flow-launch-zh-CN.png', lang: 'zh', variant: 'launch' },
  { file: 'goal-flow-research-zh-TW.png', lang: 'zh-Hant', variant: 'research' },
  { file: 'goal-flow-launch-zh-TW.png', lang: 'zh-Hant', variant: 'launch' },
  { file: 'goal-flow-research-dark-en.png', lang: 'en', variant: 'research', theme: 'dark' },
  { file: 'goal-flow-launch-dark-en.png', lang: 'en', variant: 'launch', theme: 'dark' },
  { file: 'goal-flow-loop-en.png', lang: 'en', variant: 'loop' },
  { file: 'goal-flow-loop-zh-CN.png', lang: 'zh', variant: 'loop' },
  { file: 'goal-flow-loop-zh-TW.png', lang: 'zh-Hant', variant: 'loop' },
  { file: 'goal-flow-loop-dark-en.png', lang: 'en', variant: 'loop', theme: 'dark' },
]

const baseUrl = pathToFileURL(preview).href
let failed = 0
for (const shot of shots) {
  const target = join(outDir, shot.file)
  const profile = join(tmpdir(), 'graphy-shot-' + shot.file.replace(/\W+/g, '-') + '-' + process.pid)
  rmSync(profile, { recursive: true, force: true })
  const url = baseUrl + '?lang=' + encodeURIComponent(shot.lang) + '&variant=' + encodeURIComponent(shot.variant) + '&theme=' + encodeURIComponent(shot.theme || 'light')
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--user-data-dir=' + profile,
    '--window-size=1440,900',
    '--force-device-scale-factor=1',
    '--virtual-time-budget=6000',
    '--screenshot=' + target,
    url,
  ]
  const run = spawnSync(browser, args, { cwd: root, encoding: 'utf8', timeout: 120000, windowsHide: true })
  rmSync(profile, { recursive: true, force: true })
  const ok = run.status === 0 && existsSync(target) && statSync(target).size > 10000
  if (!ok) {
    failed += 1
    console.error('FAILED ' + shot.file + ' (exit ' + run.status + '): ' + String(run.stderr || '').slice(-600))
    continue
  }
  const head = readFileSync(target).subarray(1, 4).toString('latin1')
  if (head !== 'PNG') {
    failed += 1
    console.error('FAILED ' + shot.file + ': output is not a PNG')
    continue
  }
  console.log('wrote docs/screenshots/' + shot.file + ' (' + statSync(target).size + ' bytes, lang=' + shot.lang + ', variant=' + shot.variant + ', theme=' + (shot.theme || 'light') + ')')
}
if (failed > 0) {
  console.error(failed + ' screenshot(s) failed')
  process.exit(1)
}
console.log('OK — ' + shots.length + ' screenshots in docs/screenshots')
